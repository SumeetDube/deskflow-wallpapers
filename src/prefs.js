import Adw from 'gi://Adw';
import Gdk from 'gi://Gdk';
import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import {EFFECTS, ORIGIN_EFFECTS, ORIGINS, RANDOM} from './lib/effects.js';

const IMAGE_MIME_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'];

// Show a file URI as a plain path.
const displayPath = uri => uri.replace('file://', '');

const BANNER_CSS = `
.wallspace-banner {
    border-radius: 12px;
    min-height: 180px;
    background-image: linear-gradient(135deg, @accent_bg_color, #1e1e2e);
}
.wallspace-banner-shade {
    background-image: linear-gradient(to top, alpha(black, 0.7), alpha(black, 0.15) 55%, transparent);
}
.wallspace-banner-title {
    color: white;
    font-size: 24pt;
    font-weight: 800;
}
.wallspace-banner-subtitle {
    color: alpha(white, 0.85);
}
`;

/*
 * Settings window. It only reads and writes GSettings keys;
 * extension.js reacts to the changes.
 *
 * Pages (tabs at the top of the window):
 *   Wallpapers   -> banner, _buildRandomGroup, _buildWorkspacesGroup
 *   Transitions  -> _buildTransitionsGroup, _buildRandomEffectsGroup
 *   Advanced     -> _buildAdvancedGroup
 */
export default class WallspacePreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();

        window.set_default_size(720, 760);
        window.set_title('Wallspace');
        this._loadCss(window);

        const wallpapers = new Adw.PreferencesPage({
            name: 'wallpapers',
            title: 'Wallpapers',
            icon_name: 'preferences-desktop-wallpaper-symbolic',
        });
        wallpapers.add(this._buildBanner(settings, window));
        wallpapers.add(this._buildRandomGroup(settings));
        wallpapers.add(this._buildWorkspacesGroup(settings, window));
        window.add(wallpapers);

        const transitions = new Adw.PreferencesPage({
            name: 'transitions',
            title: 'Transitions',
            icon_name: 'media-playlist-shuffle-symbolic',
        });
        transitions.add(this._buildTransitionsGroup(settings, window));
        transitions.add(this._buildRandomEffectsGroup(settings, window));
        window.add(transitions);

        const advanced = new Adw.PreferencesPage({
            name: 'advanced',
            title: 'Advanced',
            icon_name: 'emblem-system-symbolic',
        });
        advanced.add(this._buildAdvancedGroup(settings));
        window.add(advanced);
    }

    _loadCss(window) {
        const provider = new Gtk.CssProvider();
        if (provider.load_from_string)
            provider.load_from_string(BANNER_CSS);
        else
            provider.load_from_data(BANNER_CSS, -1);
        const display = Gdk.Display.get_default();
        Gtk.StyleContext.add_provider_for_display(display, provider,
            Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION);
        window.connect('close-request', () => {
            Gtk.StyleContext.remove_provider_for_display(display, provider);
            return false;
        });
    }

    // Header showing workspace 1's current wallpaper, updated on every shuffle.
    _buildBanner(settings, window) {
        const picture = new Gtk.Picture({
            content_fit: Gtk.ContentFit.COVER,
            can_shrink: true,
            hexpand: true,
        });
        const shade = new Gtk.Box({css_classes: ['wallspace-banner-shade']});

        const text = new Gtk.Box({
            orientation: Gtk.Orientation.VERTICAL,
            halign: Gtk.Align.START,
            valign: Gtk.Align.END,
            margin_start: 22,
            margin_bottom: 18,
        });
        text.append(new Gtk.Label({label: 'Wallspace', xalign: 0, css_classes: ['wallspace-banner-title']}));
        const subtitle = new Gtk.Label({xalign: 0, css_classes: ['wallspace-banner-subtitle']});
        text.append(subtitle);

        const overlay = new Gtk.Overlay({
            child: picture,
            overflow: Gtk.Overflow.HIDDEN,
            css_classes: ['wallspace-banner'],
        });
        overlay.add_overlay(shade);
        overlay.add_overlay(text);

        const update = () => {
            const uri = currentWallpaper(settings);
            const name = uri ? Gio.File.new_for_uri(uri).get_basename() : null;
            subtitle.label = name
                ? `A different wallpaper for every workspace  ·  Workspace 1: ${name}`
                : 'A different wallpaper for every workspace';
            picture.paintable = uri ? loadPreview(uri) : null;
        };
        update();

        const ids = ['random-map', 'wallpapers-map', 'random-enabled', 'default-wallpaper']
            .map(key => settings.connect(`changed::${key}`, update));
        window.connect('close-request', () => {
            ids.forEach(id => settings.disconnect(id));
            return false;
        });

        const group = new Adw.PreferencesGroup();
        group.add(overlay);
        return group;
    }

    _buildRandomGroup(settings) {
        const group = new Adw.PreferencesGroup({
            title: 'Random Wallpapers',
            description: 'Pick a random image from a directory for each workspace. ' +
                'New workspaces get a new image automatically. ' +
                'Overrides the per-workspace choices below while enabled.',
        });

        const enableRow = new Adw.SwitchRow({title: 'Enable Random Wallpapers'});
        settings.bind('random-enabled', enableRow, 'active', Gio.SettingsBindFlags.DEFAULT);
        group.add(enableRow);

        const dirLabel = () => {
            const dir = settings.get_string('wallpaper-directory');
            return dir ? displayPath(dir) : 'Not set';
        };
        const dirRow = new Adw.ActionRow({title: 'Wallpaper Directory', subtitle: dirLabel()});
        dirRow.add_suffix(this._iconButton('folder-open-symbolic', 'Select Directory', () => {
            const dialog = new Gtk.FileDialog({title: 'Select wallpaper directory'});
            dialog.select_folder(dirRow.get_root(), null, (source, result) => {
                try {
                    const folder = source.select_folder_finish(result);
                    if (folder) {
                        settings.set_string('wallpaper-directory', folder.get_uri());
                        dirRow.set_subtitle(dirLabel());
                    }
                } catch (e) {
                    // Dialog cancelled.
                }
            });
        }));
        group.add(dirRow);

        const recursiveRow = new Adw.SwitchRow({title: 'Include Subdirectories'});
        settings.bind('recursive-scan', recursiveRow, 'active', Gio.SettingsBindFlags.DEFAULT);
        group.add(recursiveRow);

        const intervalRow = new Adw.SpinRow({
            title: 'Change Every (minutes)',
            subtitle: 'Reshuffle wallpapers on a timer. 0 = never',
            adjustment: new Gtk.Adjustment({lower: 0, upper: 1440, step_increment: 1, page_increment: 10}),
        });
        settings.bind('change-interval', intervalRow, 'value', Gio.SettingsBindFlags.DEFAULT);
        group.add(intervalRow);

        const unlockRow = new Adw.SwitchRow({
            title: 'Shuffle on Unlock / Login',
            subtitle: 'Pick new wallpapers each time the session starts or the screen is unlocked',
        });
        settings.bind('shuffle-on-unlock', unlockRow, 'active', Gio.SettingsBindFlags.DEFAULT);
        group.add(unlockRow);

        // The extension runs in another process; bumping this counter tells it to shuffle.
        const shuffleRow = new Adw.ActionRow({title: 'Shuffle Now'});
        const shuffleButton = this._iconButton('media-playlist-shuffle-symbolic', 'Shuffle Now', () => {
            const n = settings.get_int('shuffle-trigger');
            settings.set_int('shuffle-trigger', (n + 1) % 1000000);
        });
        shuffleRow.add_suffix(shuffleButton);
        shuffleRow.set_activatable_widget(shuffleButton);
        group.add(shuffleRow);

        // Grey out the options while random mode is off.
        for (const row of [dirRow, recursiveRow, intervalRow, unlockRow, shuffleRow])
            settings.bind('random-enabled', row, 'sensitive', Gio.SettingsBindFlags.GET);

        return group;
    }

    _buildTransitionsGroup(settings, window) {
        const group = new Adw.PreferencesGroup({
            title: 'Transitions',
            description: 'How the wallpaper animates when it changes (shuffle, timer, new picks). ' +
                'Switching workspaces keeps GNOME\'s slide.',
        });

        // Dropdown: every effect, then Random.
        const ids = [...Object.keys(EFFECTS), RANDOM];
        const labels = [...Object.values(EFFECTS), 'Random'];
        const effectRow = new Adw.ComboRow({
            title: 'Effect',
            model: Gtk.StringList.new(labels),
        });
        const syncFromSettings = () => {
            const index = ids.indexOf(settings.get_string('transition-effect'));
            effectRow.selected = Math.max(0, index);
        };
        syncFromSettings();
        effectRow.connect('notify::selected', () => {
            const id = ids[effectRow.selected];
            if (id && id !== settings.get_string('transition-effect'))
                settings.set_string('transition-effect', id);
        });
        const handlerId = settings.connect('changed::transition-effect', syncFromSettings);
        window.connect('close-request', () => {
            settings.disconnect(handlerId);
            return false;
        });
        group.add(effectRow);

        // Where the shape reveals start; only shown for effects that use it.
        const originIds = Object.keys(ORIGINS);
        const originRow = new Adw.ComboRow({
            title: 'Reveal Starts From',
            subtitle: 'For circle, square, diamond, wave and iris',
            model: Gtk.StringList.new(Object.values(ORIGINS)),
        });
        const syncOrigin = () => {
            originRow.selected = Math.max(0, originIds.indexOf(settings.get_string('reveal-origin')));
            const effect = settings.get_string('transition-effect');
            originRow.visible = effect === RANDOM || ORIGIN_EFFECTS.includes(effect);
        };
        syncOrigin();
        originRow.connect('notify::selected', () => {
            const id = originIds[originRow.selected];
            if (id && id !== settings.get_string('reveal-origin'))
                settings.set_string('reveal-origin', id);
        });
        const originHandlers = ['reveal-origin', 'transition-effect']
            .map(key => settings.connect(`changed::${key}`, syncOrigin));
        window.connect('close-request', () => {
            originHandlers.forEach(id => settings.disconnect(id));
            return false;
        });
        group.add(originRow);

        const durationRow = new Adw.SpinRow({
            title: 'Duration (ms)',
            adjustment: new Gtk.Adjustment({lower: 200, upper: 5000, step_increment: 100, page_increment: 500}),
        });
        settings.bind('transition-duration', durationRow, 'value', Gio.SettingsBindFlags.DEFAULT);
        group.add(durationRow);

        // Shuffle once to see the effect (needs random wallpapers on).
        const previewRow = new Adw.ActionRow({
            title: 'Preview',
            subtitle: 'Shuffle the wallpapers now to see the effect',
        });
        const previewButton = this._iconButton('media-playback-start-symbolic', 'Preview', () => {
            const n = settings.get_int('shuffle-trigger');
            settings.set_int('shuffle-trigger', (n + 1) % 1000000);
        });
        previewRow.add_suffix(previewButton);
        previewRow.set_activatable_widget(previewButton);
        settings.bind('random-enabled', previewRow, 'sensitive', Gio.SettingsBindFlags.GET);
        group.add(previewRow);

        return group;
    }

    // Which effects "Random" picks from; only shown while Random is selected.
    // Stored as a list in 'random-effects'; an empty list means all of them.
    _buildRandomEffectsGroup(settings, window) {
        const group = new Adw.PreferencesGroup({
            title: 'Effects for Random',
            description: 'Random picks a different one of these each time.',
        });
        const allButton = new Gtk.Button({
            label: 'Select All',
            valign: Gtk.Align.CENTER,
            css_classes: ['flat'],
        });
        allButton.connect('clicked', () => settings.set_strv('random-effects', []));
        group.set_header_suffix(allButton);

        const ids = Object.keys(EFFECTS);
        const ticked = () => {
            const saved = settings.get_strv('random-effects').filter(id => id in EFFECTS);
            return saved.length ? saved : ids;
        };

        let syncing = false;
        const rows = ids.map(id => {
            const row = new Adw.SwitchRow({title: EFFECTS[id]});
            row.connect('notify::active', () => {
                if (syncing)
                    return;
                const on = ids.filter((other, i) => rows[i].active);
                if (on.length === 0) {
                    row.active = true; // keep at least one
                    return;
                }
                settings.set_strv('random-effects', on.length === ids.length ? [] : on);
            });
            group.add(row);
            return row;
        });

        const sync = () => {
            syncing = true;
            const on = ticked();
            rows.forEach((row, i) => (row.active = on.includes(ids[i])));
            syncing = false;
            group.visible = settings.get_string('transition-effect') === RANDOM;
        };
        sync();
        const handlers = ['random-effects', 'transition-effect']
            .map(key => settings.connect(`changed::${key}`, sync));
        window.connect('close-request', () => {
            handlers.forEach(id => settings.disconnect(id));
            return false;
        });
        return group;
    }

    _buildWorkspacesGroup(settings, window) {
        const group = new Adw.PreferencesGroup({
            title: 'Workspaces',
            description: 'Set individual wallpapers for each detected workspace.',
        });

        let rows = [];
        const rebuild = () => {
            for (const row of rows)
                group.remove(row);
            rows = [];

            const map = this._readMap(settings);
            const count = settings.get_int('workspace-count');
            for (let i = 0; i < count; i++) {
                const row = this._buildWorkspaceRow(settings, i, map[i]);
                group.add(row);
                rows.push(row);
            }
        };
        rebuild();

        // The extension updates workspace-count as workspaces come and go.
        const handlerId = settings.connect('changed::workspace-count', rebuild);
        window.connect('close-request', () => {
            settings.disconnect(handlerId);
            return false;
        });

        return group;
    }

    _buildWorkspaceRow(settings, index, uri) {
        const row = new Adw.ActionRow({
            title: `Workspace ${index + 1}`,
            subtitle: uri ? displayPath(uri) : 'Default',
        });

        row.add_suffix(this._iconButton('document-open-symbolic', 'Select Wallpaper',
            () => this._chooseWallpaper(settings, index, row)));

        row.add_suffix(this._iconButton('edit-clear-symbolic', 'Reset Wallpaper', () => {
            const map = this._readMap(settings);
            delete map[index];
            settings.set_string('wallpapers-map', JSON.stringify(map));
            row.set_subtitle('Default');
        }));

        return row;
    }

    _buildAdvancedGroup(settings) {
        const group = new Adw.PreferencesGroup({title: 'Top Panel'});

        const indicatorRow = new Adw.SwitchRow({
            title: 'Panel Indicator',
            subtitle: 'Show quick access menu in the GNOME top panel',
        });
        settings.bind('show-indicator', indicatorRow, 'active', Gio.SettingsBindFlags.DEFAULT);
        group.add(indicatorRow);

        return group;
    }

    _chooseWallpaper(settings, index, row) {
        const filter = new Gtk.FileFilter();
        filter.set_name('Images');
        for (const type of IMAGE_MIME_TYPES)
            filter.add_mime_type(type);
        const filters = Gio.ListStore.new(Gtk.FileFilter);
        filters.append(filter);

        const dialog = new Gtk.FileDialog({title: `Select wallpaper for Workspace ${index + 1}`});
        dialog.set_filters(filters);
        dialog.open(row.get_root(), null, (source, result) => {
            try {
                const file = source.open_finish(result);
                if (!file)
                    return;
                const uri = file.get_uri();
                const map = this._readMap(settings);
                map[index] = uri;
                settings.set_string('wallpapers-map', JSON.stringify(map));
                row.set_subtitle(displayPath(uri));
            } catch (e) {
                // Dialog cancelled.
            }
        });
    }

    _iconButton(iconName, tooltip, onClicked) {
        const button = new Gtk.Button({
            icon_name: iconName,
            tooltip_text: tooltip,
            valign: Gtk.Align.CENTER,
            css_classes: ['flat'],
        });
        button.connect('clicked', onClicked);
        return button;
    }

    // wallpapers-map: JSON object of workspace index -> wallpaper URI.
    _readMap(settings) {
        try {
            return JSON.parse(settings.get_string('wallpapers-map')) ?? {};
        } catch (e) {
            return {};
        }
    }
}

// Wallpaper shown on workspace 1: same order as getUri() in extension.js,
// ending with the system wallpaper.
function currentWallpaper(settings) {
    const first = key => {
        try {
            const value = JSON.parse(settings.get_string(key));
            return (Array.isArray(value) ? value[0] : value?.[0]) || null;
        } catch (e) {
            return null;
        }
    };
    const uri = (settings.get_boolean('random-enabled') && first('random-map')) ||
        first('wallpapers-map') ||
        settings.get_string('default-wallpaper');
    if (uri)
        return uri;

    const background = new Gio.Settings({schema_id: 'org.gnome.desktop.background'});
    const dark = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'})
        .get_string('color-scheme') === 'prefer-dark';
    return background.get_string(dark ? 'picture-uri-dark' : 'picture-uri') || null;
}

// A banner-sized copy of the image (wallpapers can be 6K; no need to load all of it).
function loadPreview(uri) {
    try {
        const path = Gio.File.new_for_uri(uri).get_path();
        const pixbuf = GdkPixbuf.Pixbuf.new_from_file_at_scale(path, 1400, -1, true);
        return Gdk.Texture.new_for_pixbuf(pixbuf);
    } catch (e) {
        return null; // missing or unsupported file: the gradient background shows instead
    }
}
