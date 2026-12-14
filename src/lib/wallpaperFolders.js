import Gio from 'gi://Gio';

// Folders and image lists for random wallpapers. Shared by extension.js and
// prefs.js, so it only uses Gio (no GNOME Shell or GTK imports).

const MAX_SCAN_DEPTH = 5;

/** Folder URIs to pick random wallpapers from. */
export function getFolders(settings) {
    // Older versions stored a single folder in 'wallpaper-directory'. It is
    // used only until the folder list has been set (even to empty), and is
    // left in place so an older version still running keeps working.
    if (settings.get_user_value('wallpaper-directories') !== null)
        return settings.get_strv('wallpaper-directories').filter(Boolean);
    const legacy = settings.get_string('wallpaper-directory');
    return legacy ? [legacy] : [];
}

/** Images the user unticked on the Images tab. */
export function getExcluded(settings) {
    return new Set(settings.get_strv('excluded-wallpapers'));
}

/**
 * Every image URI in `folders` (and their subfolders when `recursive`),
 * sorted by path, without duplicates.
 */
export function scanImages(folders, recursive) {
    const found = new Set();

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
                    found.add(child.get_uri());
                }
            }
        } catch (e) {
            console.error(`Wallspace: failed to scan ${folder.get_uri()}:`, e);
        } finally {
            try {
                children?.close(null);
            } catch (e) { }
        }
    };

    for (const uri of folders)
        walk(Gio.File.new_for_commandline_arg(uri), 0); // URI or plain path
    return [...found].sort();
}
