import GLib from 'gi://GLib';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

import {CORNERS, EFFECTS, RANDOM} from './lib/effects.js';
import {WallpaperIndicator} from './lib/indicator.js';
import {RandomWallpapers} from './lib/randomWallpapers.js';
import {WorkspaceBackgrounds} from './lib/workspaceBackgrounds.js';

/*
 * How it fits together:
 *
 *   switch workspace         -> _onActiveWorkspaceChanged -> WorkspaceBackgrounds
 *   add/remove/reorder space -> _onWorkspacesChanged -> RandomWallpapers.sync()
 *   setting changed in prefs -> handlers in _connectSettings()
 *
 *   getUri(index) decides which wallpaper a workspace shows.
 *   lib/workspaceBackgrounds.js draws it on the desktop, in the Overview
 *   and during the workspace-switch animation.
 */
export default class WallspaceExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._shuffleTimerId = 0;
        this._indicator = null;
        this._lastEffect = null;
        this._previewEffect = null;

        this._random = new RandomWallpapers(this._settings);
        // GNOME disables extensions on lock and re-enables them on unlock,
        // so enable() is where the login/unlock event lands.
        if (this._settings.get_boolean('shuffle-on-unlock'))
            this._random.shuffle();

        this._backgrounds = new WorkspaceBackgrounds(this);
        this._backgrounds.enable();

        global.workspace_manager.connectObject(
            'notify::n-workspaces', () => this._onWorkspacesChanged(),
            'workspaces-reordered', () => this._onWorkspacesChanged(),
            'active-workspace-changed', () => this._onActiveWorkspaceChanged(),
            this);
        this._connectSettings();

        this._onWorkspacesChanged();
        this._updateIndicatorVisibility();
        this._restartShuffleTimer();
    }

    disable() {
        global.workspace_manager.disconnectObject(this);
        this._settings.disconnectObject(this);

        if (this._shuffleTimerId) {
            GLib.source_remove(this._shuffleTimerId);
            this._shuffleTimerId = 0;
        }

        this._indicator?.destroy();
        this._indicator = null;

        this._backgrounds.disable();
        this._backgrounds = null;

        this._random.destroy();
        this._random = null;

        this._settings = null;
    }

    /**
     * Wallpaper for a workspace, first match wins:
     * random (if enabled) -> per-workspace choice -> default -> null (system wallpaper).
     */
    getUri(wsIndex) {
        return this._random?.getUri(wsIndex) ||
            this._wallpapersMap()[wsIndex] ||
            this._settings.get_string('default-wallpaper') ||
            null;
    }

    /** Used by WorkspaceBackgrounds. */
    getUriForWorkspace(metaWorkspace) {
        return this.getUri(metaWorkspace.index());
    }

    /**
     * Used by WorkspaceBackgrounds: how the next wallpaper change animates.
     * "Random" picks from the effects ticked in Settings (all if none),
     * avoiding the one used last time. Random choices (corner, blinds
     * direction) are made here so every monitor and Overview card matches.
     */
    getTransition() {
        let effect = this._previewEffect ?? this._settings.get_string('transition-effect');
        if (effect === RANDOM) {
            const ticked = this._settings.get_strv('random-effects').filter(e => e in EFFECTS);
            const pool = ticked.length ? ticked : Object.keys(EFFECTS);
            const fresh = pool.filter(e => e !== this._lastEffect);
            const choices = fresh.length ? fresh : pool;
            effect = choices[Math.floor(Math.random() * choices.length)];
        }
        this._lastEffect = effect;

        let origin = this._settings.get_string('reveal-origin');
        if (origin === 'random-corner')
            origin = CORNERS[Math.floor(Math.random() * CORNERS.length)];

        return {
            effect,
            duration: this._settings.get_int('transition-duration'),
            origin,
            vertical: Math.random() < 0.5,
        };
    }

    /** Give every workspace a new random wallpaper. */
    shuffle() {
        if (this._random.shuffle())
            this._refreshAllBackgrounds();
    }

    /** Shuffle once using a specific effect (the ▶ buttons in Settings). */
    _preview() {
        const effect = this._settings.get_string('preview-effect').split('@')[0];
        if (!(effect in EFFECTS))
            return;
        this._previewEffect = effect;
        try {
            this.shuffle();
        } finally {
            this._previewEffect = null;
        }
    }

    // ---- Event handlers ----

    _connectSettings() {
        const onRandomSettingsChanged = () => {
            this._random.shuffle();
            this._refreshAllBackgrounds();
            this._restartShuffleTimer();
        };

        this._settings.connectObject(
            'changed::show-indicator', () => this._updateIndicatorVisibility(),
            'changed::wallpapers-map', () => this._refreshAllBackgrounds(),
            'changed::default-wallpaper', () => this._refreshAllBackgrounds(),
            'changed::random-enabled', onRandomSettingsChanged,
            'changed::wallpaper-directory', onRandomSettingsChanged,
            'changed::wallpaper-directories', onRandomSettingsChanged,
            'changed::excluded-wallpapers', () => {
                if (this._random.applyExclusions())
                    this._refreshAllBackgrounds();
            },
            'changed::recursive-scan', onRandomSettingsChanged,
            'changed::change-interval', () => this._restartShuffleTimer(),
            'changed::shuffle-trigger', () => this.shuffle(), // "Shuffle Now" in prefs
            'changed::preview-effect', () => this._preview(),
            this);
    }

    _onWorkspacesChanged() {
        // prefs.js shows one row per workspace based on this.
        this._settings.set_int('workspace-count', global.workspace_manager.get_n_workspaces());
        this._random.sync();
        // Per-workspace choices are stored by number, so removing a workspace
        // can change what later ones show; unchanged backgrounds are left alone.
        this._refreshAllBackgrounds();
        this._indicator?.update();
    }

    _onActiveWorkspaceChanged() {
        this._backgrounds.onActiveWorkspaceChanged();
        this._indicator?.update();
    }

    // Cross-fade any background whose wallpaper changed, then load the rest
    // in the background so later switches are instant.
    _refreshAllBackgrounds() {
        this._backgrounds.refresh();
        const count = global.workspace_manager.get_n_workspaces();
        const uris = [];
        for (let i = 0; i < count; i++)
            uris.push(this.getUri(i));
        this._backgrounds.preload(uris);
    }

    _wallpapersMap() {
        try {
            return JSON.parse(this._settings.get_string('wallpapers-map')) ?? {};
        } catch (e) {
            return {};
        }
    }

    // ---- Timer and panel indicator ----

    _restartShuffleTimer() {
        if (this._shuffleTimerId) {
            GLib.source_remove(this._shuffleTimerId);
            this._shuffleTimerId = 0;
        }
        const minutes = this._settings.get_int('change-interval');
        if (minutes <= 0 || !this._random.enabled)
            return;
        this._shuffleTimerId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, minutes * 60, () => {
            this.shuffle();
            return GLib.SOURCE_CONTINUE;
        });
    }

    _updateIndicatorVisibility() {
        const show = this._settings.get_boolean('show-indicator');
        if (show && !this._indicator) {
            this._indicator = new WallpaperIndicator(this.metadata.name, {
                onShuffle: () => this.shuffle(),
                onOpenSettings: () => this.openPreferences(),
            });
            Main.panel.addToStatusArea(this.uuid, this._indicator);
        } else if (!show && this._indicator) {
            this._indicator.destroy();
            this._indicator = null;
        }
    }
}
