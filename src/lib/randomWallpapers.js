import Gio from 'gi://Gio';

const MAX_SCAN_DEPTH = 5;

/**
 * Keeps one random wallpaper per workspace, picked from the wallpaper directory.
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
        this._files = null;         // cached directory scan, null = not scanned yet
        this._load();
    }

    destroy() {
        this._assigned.clear();
        this._files = null;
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
     * Rescan the directory and give every workspace a new wallpaper.
     * Returns false (and changes nothing) if the directory has no images.
     */
    shuffle() {
        if (!this.enabled)
            return false;
        this._files = null;
        if (this._getFiles().length === 0)
            return false;
        this._assigned.clear();
        this.sync();
        return true;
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

    _getFiles() {
        if (this._files === null)
            this._files = this._scanDirectory();
        return this._files;
    }

    _scanDirectory() {
        const dir = this._settings.get_string('wallpaper-directory');
        if (!dir)
            return [];
        const recursive = this._settings.get_boolean('recursive-scan');
        const files = [];

        const walk = (folder, depth) => {
            let children = null;
            try {
                children = folder.enumerate_children(
                    'standard::name,standard::type,standard::content-type',
                    Gio.FileQueryInfoFlags.NONE, null);
                let info;
                while ((info = children.next_file(null)) !== null) {
                    const child = folder.get_child(info.get_name());
                    if (info.get_file_type() === Gio.FileType.DIRECTORY) {
                        if (recursive && depth < MAX_SCAN_DEPTH)
                            walk(child, depth + 1);
                    } else if ((info.get_content_type() ?? '').startsWith('image/')) {
                        files.push(child.get_uri());
                    }
                }
            } catch (e) {
                console.error('Wallspace: failed to scan wallpaper directory:', e);
            } finally {
                try {
                    children?.close(null);
                } catch (e) { }
            }
        };

        walk(Gio.File.new_for_commandline_arg(dir), 0);
        return files;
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
