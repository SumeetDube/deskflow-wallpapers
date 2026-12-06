import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

const IMAGE_MIME_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'];

// Show a file URI as a plain path.
const displayPath = uri => uri.replace('file://', '');

/*
 * Settings window. It only reads and writes GSettings keys;
 * extension.js reacts to the changes.
 *
 * Sections, top to bottom:
 *   Random Wallpapers  -> _buildRandomGroup
 *   Workspaces         -> _buildWorkspacesGroup (one row per workspace)
 *   Advanced           -> _buildAdvancedGroup
 */
export default class WallspacePreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();

        window.set_default_size(700, 600);
        window.set_title('Wallspace Settings');

        const page = new Adw.PreferencesPage();
        page.add(this._buildRandomGroup(settings));
        page.add(this._buildWorkspacesGroup(settings, window));
        page.add(this._buildAdvancedGroup(settings));
        window.add(page);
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
        const group = new Adw.PreferencesGroup({title: 'Advanced'});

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
