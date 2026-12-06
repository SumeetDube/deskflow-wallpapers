import GDesktopEnums from 'gi://GDesktopEnums';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';

import * as Background from 'resource:///org/gnome/shell/ui/background.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as Workspace from 'resource:///org/gnome/shell/ui/workspace.js';
import * as WorkspaceAnimation from 'resource:///org/gnome/shell/ui/workspaceAnimation.js';

const BACKGROUND_SCHEMA = 'org.gnome.desktop.background';

// Stored on each BackgroundManager we take over: the Meta.Workspace it shows.
const TARGET = Symbol('wallspace-target');
// TARGET value meaning "whichever workspace is active".
const ACTIVE = Symbol('wallspace-active');

/**
 * Gives every workspace its own native GNOME background.
 *
 * GNOME draws every background through a BackgroundManager, and normally they
 * all share one Background object: the system wallpaper. This class hands each
 * manager the Background of the workspace it belongs to:
 *
 *   desktop (Main.layoutManager)     -> the active workspace
 *   Overview workspace cards         -> that card's workspace
 *   workspace-switch slide animation -> each sliding workspace
 *
 * These are the same objects GNOME uses for the system wallpaper, so we get
 * GNOME's own rounded corners, scaling and 1-second cross-fade, and images are
 * loaded asynchronously and shared through GNOME's texture cache.
 *
 * `resolver` is the extension. It must provide:
 *   getUriForWorkspace(metaWorkspace) -> string | null (null = system wallpaper)
 */
export class WorkspaceBackgrounds {
    constructor(resolver) {
        this._resolver = resolver;
        this._bgSettings = new Gio.Settings({schema_id: BACKGROUND_SCHEMA});
        this._backgrounds = new Map(); // "monitor:uri" -> Background
        this._managers = new Set();    // Overview / animation managers we adopted
        this._waits = new Set();       // pending 'loaded' handlers: {background, id}
        this._originals = [];          // patched methods, restored in disable()
        this._preloadQueue = [];
        this._preloadWait = null;
        this._preloadSourceId = 0;
        this._refreshSourceId = 0;
        this._BackgroundClass = null;
    }

    enable() {
        this._BackgroundClass = findBackgroundClass();
        if (!this._BackgroundClass) {
            console.error('Wallspace: could not find GNOME\'s Background class; per-workspace wallpapers are off.');
            return;
        }
        this._patchBackgroundManager();
        this._patchOverviewCards();
        this._patchSwitchAnimation();
        this._adoptExistingCards();
        this.refresh();
    }

    disable() {
        for (const {proto, name, original} of this._originals.reverse())
            proto[name] = original;
        this._originals = [];

        for (const id of [this._preloadSourceId, this._refreshSourceId]) {
            if (id)
                GLib.source_remove(id);
        }
        this._preloadSourceId = 0;
        this._refreshSourceId = 0;
        this._preloadQueue = [];
        this._preloadWait = null;

        for (const {background, id} of this._waits)
            background.disconnect(id);
        this._waits.clear();

        // Hand every background back to the system wallpaper.
        for (const manager of this._liveManagers()) {
            this._dropPending(manager);
            manager.backgroundActor.content.background =
                manager._backgroundSource.getBackground(manager._monitorIndex);
            delete manager[TARGET];
        }
        this._managers.clear();

        for (const background of this._backgrounds.values()) {
            background.disconnect(background._wallspaceChangedId);
            background.destroy();
        }
        this._backgrounds.clear();
        this._BackgroundClass = null;
    }

    /** Re-check every background. Changed ones cross-fade unless `animate` is false. */
    refresh({animate = true} = {}) {
        for (const manager of this._liveManagers())
            this._apply(manager, animate);
    }

    /** Point everything that follows the active workspace at the new one. */
    onActiveWorkspaceChanged() {
        for (const manager of this._liveManagers()) {
            if (this._targetOf(manager) !== ACTIVE)
                continue;
            // While switching, a monitor's desktop is hidden behind the slide
            // animation (or the Overview), so swap it instantly: it's already
            // right when it's revealed. Other monitors get a cross-fade.
            const hidden = this._isDesktop(manager) && monitorHasWorkspaces(manager._monitorIndex);
            this._apply(manager, !hidden);
        }
    }

    /** Load wallpapers ahead of time, one after another, so switching never waits. */
    preload(uris) {
        this._preloadQueue = [...new Set(uris)].filter(Boolean);
        const waiting = this._preloadWait && this._waits.has(this._preloadWait);
        if (!waiting && !this._preloadSourceId)
            this._preloadNext();
    }

    // ---- Choosing and applying backgrounds ----

    _apply(manager, animate) {
        if (!isLive(manager))
            return;
        const target = this._targetBackground(manager);
        if (!target)
            return;

        const pending = manager._newBackgroundActor;
        if (pending?.content.background === target)
            return; // already on its way in

        if (!target.isLoaded) {
            // Never show a half-loaded image: wait for it, then try again.
            this._whenLoaded(target, () => this._apply(manager, animate));
            return;
        }

        this._dropPending(manager); // superseded by this change
        if (manager.backgroundActor.content.background === target)
            return;

        if (animate)
            manager._updateBackgroundActor(); // GNOME's own 1 s cross-fade
        else
            manager.backgroundActor.content.background = target;
    }

    // The Background a manager should show, or null if it isn't ours to change.
    _targetBackground(manager) {
        const workspace = this._workspaceOf(manager);
        if (!workspace)
            return null;
        const uri = this._resolver.getUriForWorkspace(workspace);
        return (uri && this._getBackground(uri, manager._monitorIndex)) ||
            manager._backgroundSource.getBackground(manager._monitorIndex);
    }

    _targetOf(manager) {
        return manager[TARGET] ?? (this._isDesktop(manager) ? ACTIVE : undefined);
    }

    _workspaceOf(manager) {
        const target = this._targetOf(manager);
        if (target === undefined)
            return null;
        const workspaceManager = global.workspace_manager;
        if (target === ACTIVE)
            return workspaceManager.get_active_workspace();
        // An Overview card can briefly outlive its removed workspace.
        for (let i = 0; i < workspaceManager.get_n_workspaces(); i++) {
            if (workspaceManager.get_workspace_by_index(i) === target)
                return target;
        }
        return null;
    }

    _isDesktop(manager) {
        return manager._container === Main.layoutManager._backgroundGroup;
    }

    _liveManagers() {
        const managers = (Main.layoutManager._bgManagers ?? []).filter(isLive);
        for (const manager of this._managers) {
            if (isLive(manager))
                managers.push(manager);
            else
                this._managers.delete(manager);
        }
        return managers;
    }

    _adopt(manager, workspace) {
        if (!manager)
            return;
        manager[TARGET] = workspace ?? ACTIVE;
        this._managers.add(manager);
        this._apply(manager, false);
    }

    _dropPending(manager) {
        if (manager._newBackgroundActor) {
            manager._newBackgroundActor.destroy();
            manager._newBackgroundActor = null;
        }
    }

    // ---- Background objects ----

    _getBackground(uri, monitorIndex) {
        const style = this._bgSettings.get_enum('picture-options');
        if (style === GDesktopEnums.BackgroundStyle.NONE)
            return null;

        const file = Gio.File.new_for_commandline_arg(uri);
        // Slideshow XML can differ per monitor; plain images are shared.
        if (!file.get_basename()?.endsWith('.xml'))
            monitorIndex = 0;

        const key = `${monitorIndex}:${file.get_uri()}`;
        let background = this._backgrounds.get(key);
        if (background)
            return background;
        if (!file.query_exists(null))
            return null;

        background = new this._BackgroundClass({
            monitorIndex,
            layoutManager: Main.layoutManager,
            settings: this._bgSettings,
            file,
            style,
        });
        // Fired when the background settings, the colour scheme or the file change.
        background._wallspaceChangedId = background.connect('bg-changed', () => {
            background.disconnect(background._wallspaceChangedId);
            this._backgrounds.delete(key);
            for (const wait of this._waits) {
                if (wait.background === background) {
                    background.disconnect(wait.id);
                    this._waits.delete(wait);
                }
            }
            background.destroy();
            this._queueRefresh();
        });
        this._backgrounds.set(key, background);
        return background;
    }

    _whenLoaded(background, callback) {
        const wait = {background, id: 0};
        wait.id = background.connect('loaded', () => {
            background.disconnect(wait.id);
            this._waits.delete(wait);
            callback();
        });
        this._waits.add(wait);
        return wait;
    }

    _preloadNext() {
        this._preloadSourceId = 0;
        this._preloadWait = null;
        while (this._preloadQueue.length > 0) {
            const background = this._getBackground(this._preloadQueue.shift(), 0);
            if (!background || background.isLoaded)
                continue;
            // Start the next image only after this one is in, so decoding
            // (which briefly blocks the shell) doesn't pile up.
            this._preloadWait = this._whenLoaded(background, () => {
                this._preloadSourceId = GLib.idle_add(GLib.PRIORITY_LOW, () => {
                    this._preloadNext();
                    return GLib.SOURCE_REMOVE;
                });
            });
            return;
        }
    }

    _queueRefresh() {
        if (this._refreshSourceId)
            return;
        this._refreshSourceId = GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
            this._refreshSourceId = 0;
            this.refresh();
            return GLib.SOURCE_REMOVE;
        });
    }

    // ---- GNOME Shell patches ----

    // Replace proto[name], remembering the original so disable() can restore it.
    // Does nothing if this GNOME version doesn't have the method.
    _override(proto, name, makeReplacement) {
        const original = proto?.[name];
        if (typeof original !== 'function')
            return;
        this._originals.push({proto, name, original});
        proto[name] = makeReplacement(original);
    }

    _patchBackgroundManager() {
        const self = this;

        // Every background actor GNOME creates gets its workspace's wallpaper,
        // including ones it recreates on its own (e.g. after a settings change).
        this._override(Background.BackgroundManager.prototype, '_createBackgroundActor', original => function () {
            const actor = original.call(this);
            try {
                const target = self._targetBackground(this);
                if (target && target !== actor.content.background) {
                    if (target.isLoaded)
                        actor.content.background = target;
                    else
                        self._whenLoaded(target, () => self._apply(this, true));
                }
            } catch (e) {
                console.error('Wallspace: failed to set workspace background:', e);
            }
            return actor;
        });

        // Overview cards and slide groups add the new actor on top of the old
        // one, which hides GNOME's fade-out. Put it underneath so they cross-fade.
        this._override(Background.BackgroundManager.prototype, '_swapBackgroundActor', original => function () {
            if (self._managers.has(this) && this._newBackgroundActor)
                this._container.set_child_below_sibling(this._newBackgroundActor, null);
            original.call(this);
        });
    }

    // Overview: each workspace card shows its own workspace's wallpaper.
    _patchOverviewCards() {
        const self = this;
        this._override(Workspace.Workspace.prototype, '_init', original => function (metaWorkspace, ...args) {
            original.call(this, metaWorkspace, ...args);
            try {
                // metaWorkspace is null for secondary monitors that don't have workspaces.
                self._adopt(this._background?._bgManager, metaWorkspace);
            } catch (e) {
                console.error('Wallspace: overview patch failed:', e);
            }
        });
    }

    // GNOME builds the Overview cards at startup, before extensions are
    // enabled, so the patch above never sees those. Find and adopt them.
    _adoptExistingCards() {
        const visit = actor => {
            if (actor instanceof Workspace.Workspace)
                this._adopt(actor._background?._bgManager, actor.metaWorkspace);
            for (const child of actor.get_children())
                visit(child);
        };
        visit(Main.layoutManager.overviewGroup);
    }

    // Switch animation: each sliding workspace carries its own wallpaper.
    _patchSwitchAnimation() {
        const self = this;
        this._override(WorkspaceAnimation.WorkspaceBackground?.prototype, '_createBackground', original => function () {
            original.call(this);
            try {
                self._adopt(this._bgManager, this._workspace);
            } catch (e) {
                console.error('Wallspace: animation patch failed:', e);
            }
        });
    }
}

function isLive(manager) {
    return Boolean(manager?._backgroundSource && manager.backgroundActor);
}

function monitorHasWorkspaces(monitorIndex) {
    return !Meta.prefs_get_workspaces_only_on_primary() ||
        monitorIndex === Main.layoutManager.primaryIndex;
}

// GNOME doesn't export its Background class, so take it from an existing background.
function findBackgroundClass() {
    const isBackground = b => b && 'isLoaded' in b;

    const desktop = Main.layoutManager._bgManagers?.[0]?.backgroundActor?.content?.background;
    if (isBackground(desktop))
        return desktop.constructor;

    // No desktop background yet: make a throwaway manager to get one.
    let container = null;
    let manager = null;
    try {
        container = new Meta.BackgroundGroup();
        manager = new Background.BackgroundManager({container, monitorIndex: 0, controlPosition: false});
        const background = manager.backgroundActor.content.background;
        return isBackground(background) ? background.constructor : null;
    } catch (e) {
        console.error('Wallspace: failed to create a background:', e);
        return null;
    } finally {
        manager?.destroy();
        container?.destroy();
    }
}
