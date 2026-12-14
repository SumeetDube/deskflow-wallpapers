import {getExcluded, getFolders, scanImages} from './wallpaperFolders.js';

/**
 * Keeps one random wallpaper per workspace, picked from the wallpaper folders
 * (minus the images unticked on the Images tab).
 *
 * Wallpapers are tracked per Meta.Workspace object, not per index. With
 * dynamic workspaces this means:
 *   - a new workspace always gets a fresh wallpaper,
 *   - a removed workspace's wallpaper is forgotten,
 *   - the remaining workspaces keep theirs even when their index shifts.
 */
export class RandomWallpapers {
    constructor(settings) {
        this._settings = settings;
        this._assigned = new Map(); // Meta.Workspace -> wallpaper URI
        this._scanned = null;       // cached folder scan, null = not scanned yet
        this._load();
    }

    destroy() {
        this._assigned.clear();
        this._scanned = null;
        this._settings = null;
    }

    get enabled() {
        return this._settings.get_boolean('random-enabled');
    }

    /**
     * Wallpaper for the workspace at `wsIndex`, or null when random mode is off.
     * A workspace seen for the first time gets a wallpaper on the spot, so
     * shell code that asks before our workspace-added handler runs still
     * gets the right image.
     */
    getUri(wsIndex) {
        if (!this.enabled)
            return null;
        const workspace = global.workspace_manager.get_workspace_by_index(wsIndex);
        if (!workspace)
            return null;

        if (!this._assigned.has(workspace)) {
            const uri = this._pick();
            if (!uri)
                return null;
            this._assigned.set(workspace, uri);
            this._save();
        }
        return this._assigned.get(workspace);
    }

    /**
     * Call after workspaces are added, removed or reordered.
     * Returns true if any workspace got a new wallpaper.
     */
    sync() {
        if (!this.enabled)
            return false;

        const workspaces = this._workspaces();
        const live = new Set(workspaces);
        for (const workspace of [...this._assigned.keys()]) {
            if (!live.has(workspace))
                this._assigned.delete(workspace);
        }

        let added = false;
        for (const workspace of workspaces) {
            if (this._assigned.has(workspace))
                continue;
            const uri = this._pick();
            if (!uri)
                break;
            this._assigned.set(workspace, uri);
            added = true;
        }

        this._save();
        return added;
    }

    /**
     * Rescan the folders and give every workspace a new wallpaper.
     * Returns false (and changes nothing) if there are no usable images.
     */
    shuffle() {
        if (!this.enabled)
            return false;
        this._scanned = null;
        if (this._getFiles().length === 0)
            return false;
        this._assigned.clear();
        this.sync();
        return true;
    }

    /**
     * Call after images are ticked or unticked on the Images tab. Only
     * workspaces showing an image that is no longer allowed get a new one.
     * Returns true if any workspace changed.
     */
    applyExclusions() {
        if (!this.enabled)
            return false;
        const allowed = new Set(this._getFiles());
        let changed = false;
        for (const [workspace, uri] of this._assigned) {
            if (!allowed.has(uri)) {
                this._assigned.delete(workspace);
                changed = true;
            }
        }
        if (changed)
            this.sync(); // refill with allowed images (none left: system wallpaper)
        this._save();
        return changed;
    }

    // Prefer an image no other workspace is using; repeat only when the
    // directory has fewer images than there are workspaces.
    _pick() {
        const files = this._getFiles();
        if (files.length === 0)
            return null;
        const used = new Set(this._assigned.values());
        const unused = files.filter(f => !used.has(f));
        const pool = unused.length > 0 ? unused : files;
        return pool[Math.floor(Math.random() * pool.length)];
    }

    // Images that may be picked: everything in the folders except unticked ones.
    _getFiles() {
        if (this._scanned === null) {
            this._scanned = scanImages(getFolders(this._settings),
                this._settings.get_boolean('recursive-scan'));
        }
        const excluded = getExcluded(this._settings);
        return this._scanned.filter(uri => !excluded.has(uri));
    }

    _workspaces() {
        const manager = global.workspace_manager;
        const list = [];
        for (let i = 0; i < manager.get_n_workspaces(); i++)
            list.push(manager.get_workspace_by_index(i));
        return list;
    }

    // Saved as an array in workspace order, so assignments survive a shell
    // restart or a screen lock (GNOME disables extensions while locked).
    _load() {
        let saved = [];
        try {
            saved = JSON.parse(this._settings.get_string('random-map')) ?? [];
        } catch (e) { }
        this._workspaces().forEach((workspace, i) => {
            if (saved[i])
                this._assigned.set(workspace, saved[i]);
        });
    }

    _save() {
        const list = this._workspaces().map(w => this._assigned.get(w) ?? '');
        this._settings.set_string('random-map', JSON.stringify(list));
    }
}
