import Gdk from 'gi://Gdk';
import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

// Thumbnails for the settings window's Images tab (prefs.js only: uses GDK).
//
// Uses the shared freedesktop.org thumbnail cache (~/.cache/thumbnails/large),
// so thumbnails made by Files or other apps are reused, and ones made here
// are available to them. Images are decoded off the main thread.

const SIZE = 256; // "large" thumbnails fit in 256x256

const cacheDir = () => GLib.build_filenamev([GLib.get_user_cache_dir(), 'thumbnails', 'large']);
const cachePath = uri =>
    GLib.build_filenamev([cacheDir(), `${GLib.compute_checksum_for_string(GLib.ChecksumType.MD5, uri, -1)}.png`]);

/**
 * Load a thumbnail for the image at `uri`, cropped to fill exactly
 * `width` x `height` (so a grid of them lines up). Resolves to a
 * Gdk.Texture, or null if the image can't be read.
 */
export async function loadThumbnail(uri, width, height, cancellable) {
    const file = Gio.File.new_for_uri(uri);
    let mtime;
    try {
        const info = await queryInfo(file, cancellable);
        mtime = String(info.get_attribute_uint64('time::modified'));
    } catch (e) {
        return null;
    }

    // A cached thumbnail is valid if it was made from this version of the file.
    try {
        const cached = GdkPixbuf.Pixbuf.new_from_file(cachePath(uri));
        if (cached.get_option('tEXt::Thumb::MTime') === mtime)
            return Gdk.Texture.new_for_pixbuf(cover(cached, width, height));
    } catch (e) {
        // Not cached yet.
    }

    let pixbuf;
    try {
        const stream = await readFile(file, cancellable);
        pixbuf = await decodeScaled(stream, cancellable);
        stream.close(null);
        pixbuf = pixbuf.apply_embedded_orientation() ?? pixbuf;
    } catch (e) {
        return null; // unreadable or unsupported format
    }

    saveToCache(pixbuf, uri, mtime);
    return Gdk.Texture.new_for_pixbuf(cover(pixbuf, width, height));
}

// Scale to fill width x height and crop the overflow from the middle.
function cover(pixbuf, width, height) {
    const scale = Math.max(width / pixbuf.width, height / pixbuf.height);
    const w = Math.max(width, Math.ceil(pixbuf.width * scale));
    const h = Math.max(height, Math.ceil(pixbuf.height * scale));
    const scaled = pixbuf.scale_simple(w, h, GdkPixbuf.InterpType.BILINEAR);
    return scaled.new_subpixbuf(Math.floor((w - width) / 2), Math.floor((h - height) / 2), width, height).copy();
}

function queryInfo(file, cancellable) {
    return new Promise((resolve, reject) => {
        file.query_info_async('time::modified', Gio.FileQueryInfoFlags.NONE,
            GLib.PRIORITY_DEFAULT, cancellable, (source, result) => {
                try {
                    resolve(source.query_info_finish(result));
                } catch (e) {
                    reject(e);
                }
            });
    });
}

function readFile(file, cancellable) {
    return new Promise((resolve, reject) => {
        file.read_async(GLib.PRIORITY_DEFAULT, cancellable, (source, result) => {
            try {
                resolve(source.read_finish(result));
            } catch (e) {
                reject(e);
            }
        });
    });
}

function decodeScaled(stream, cancellable) {
    return new Promise((resolve, reject) => {
        GdkPixbuf.Pixbuf.new_from_stream_at_scale_async(stream, SIZE, SIZE, true, cancellable,
            (source, result) => {
                try {
                    resolve(GdkPixbuf.Pixbuf.new_from_stream_finish(result));
                } catch (e) {
                    reject(e);
                }
            });
    });
}

// Write the thumbnail the way the spec asks: private dir, temp file, rename.
function saveToCache(pixbuf, uri, mtime) {
    const path = cachePath(uri);
    const temp = Gio.File.new_for_path(`${path}.wallspace-${GLib.random_int()}`);
    try {
        GLib.mkdir_with_parents(cacheDir(), 0o700);
        pixbuf.savev(temp.get_path(), 'png',
            ['tEXt::Thumb::URI', 'tEXt::Thumb::MTime', 'tEXt::Software'],
            [uri, mtime, 'Wallspace']);
        temp.set_attribute_uint32('unix::mode', 0o600, Gio.FileQueryInfoFlags.NONE, null);
        temp.move(Gio.File.new_for_path(path), Gio.FileCopyFlags.OVERWRITE, null, null);
    } catch (e) {
        // A missing cache only means slower loading next time.
        try {
            temp.delete(null);
        } catch (e2) { }
    }
}
