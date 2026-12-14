import Adw from 'gi://Adw';
import Gdk from 'gi://Gdk';
import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import {DESCRIPTIONS, EFFECTS, ORIGIN_EFFECTS, ORIGINS, RANDOM} from './lib/effects.js';
import {loadThumbnail} from './lib/thumbnails.js';
import {getExcluded, getFolders, scanImages} from './lib/wallpaperFolders.js';

const IMAGE_MIME_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'];

// Show a file URI (or an old-style plain path) as a plain path.
const displayPath = uri => Gio.File.new_for_commandline_arg(uri).get_path() ?? uri;

const THUMB_WIDTH = 160;
const THUMB_HEIGHT = 90;
const THUMB_LOADS_AT_ONCE = 3;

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
.wallspace-thumb {
    border-radius: 8px;
    background-color: alpha(currentColor, 0.08);
}
.wallspace-thumb-off picture {
    opacity: 0.35;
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
 *   Wallpapers   -> banner, _buildRandomGroup, _buildFoldersGroup, _buildWorkspacesGroup
 *   Images       -> _buildImagesPage (tick which images random mode may use)
 *   Transitions  -> _buildTransitionsGroup (mode, origin, duration), _buildEffectsGroup
 *   Advanced     -> _buildAdvancedGroup
 */
export default class WallspacePreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();

        window.set_default_size(720, 760);
        window.set_title('Wallspace');
        this._loadCss(window);
        migrateFolderSetting(settings);

        const wallpapers = new Adw.PreferencesPage({
            name: 'wallpapers',
            title: 'Wallpapers',
            icon_name: 'preferences-desktop-wallpaper-symbolic',
        });
        wallpapers.add(this._buildBanner(settings, window));
        wallpapers.add(this._buildRandomGroup(settings));
        wallpapers.add(this._buildFoldersGroup(settings, window));
        wallpapers.add(this._buildWorkspacesGroup(settings, window));
        window.add(wallpapers);

        const transitions = new Adw.PreferencesPage({
            name: 'transitions',
            title: 'Transitions',
            icon_name: 'media-playlist-shuffle-symbolic',
        });
        transitions.add(this._buildTransitionsGroup(settings, window));
        transitions.add(this._buildEffectsGroup(settings, window));
        window.add(transitions);

        window.add(this._buildImagesPage(settings, window));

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
            description: 'Pick a random image from your wallpaper folders for each workspace. ' +
                'New workspaces get a new image automatically. ' +
                'Overrides the per-workspace choices below while enabled.',
        });

        const enableRow = new Adw.SwitchRow({title: 'Enable Random Wallpapers'});
        settings.bind('random-enabled', enableRow, 'active', Gio.SettingsBindFlags.DEFAULT);
        group.add(enableRow);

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
        for (const row of [recursiveRow, intervalRow, unlockRow, shuffleRow])
            settings.bind('random-enabled', row, 'sensitive', Gio.SettingsBindFlags.GET);

        return group;
    }

    // List of folders random mode picks from, with Add and Remove.
    _buildFoldersGroup(settings, window) {
        const group = new Adw.PreferencesGroup({
            title: 'Wallpaper Folders',
            description: 'Random mode picks from all of these. Choose individual images on the Images tab.',
        });
        settings.bind('random-enabled', group, 'sensitive', Gio.SettingsBindFlags.GET);

        const addButton = new Gtk.Button({
            child: new Adw.ButtonContent({icon_name: 'list-add-symbolic', label: 'Add Folder…'}),
            valign: Gtk.Align.CENTER,
            css_classes: ['flat'],
        });
        addButton.connect('clicked', () => {
            const dialog = new Gtk.FileDialog({title: 'Add wallpaper folders'});
            const add = files => {
                const folders = getFolders(settings);
                for (const file of files) {
                    if (!folders.includes(file.get_uri()))
                        folders.push(file.get_uri());
                }
                settings.set_strv('wallpaper-directories', folders);
            };
            // GTK 4.10+ can pick several folders at once.
            if (dialog.select_multiple_folders) {
                dialog.select_multiple_folders(window, null, (source, result) => {
                    try {
                        const list = source.select_multiple_folders_finish(result);
                        const files = [];
                        for (let i = 0; i < list.get_n_items(); i++)
                            files.push(list.get_item(i));
                        add(files);
                    } catch (e) {
                        // Dialog cancelled.
                    }
                });
            } else {
                dialog.select_folder(window, null, (source, result) => {
                    try {
                        add([source.select_folder_finish(result)]);
                    } catch (e) {
                        // Dialog cancelled.
                    }
                });
            }
        });
        group.set_header_suffix(addButton);

        let rows = [];
        const rebuild = () => {
            rows.forEach(row => group.remove(row));
            rows = [];
            const folders = getFolders(settings);
            if (folders.length === 0) {
                rows.push(new Adw.ActionRow({
                    title: 'No folders yet',
                    subtitle: 'Use Add Folder… to choose where your wallpapers are',
                }));
            }
            for (const uri of folders) {
                const file = Gio.File.new_for_commandline_arg(uri);
                const row = new Adw.ActionRow({
                    title: file.get_basename() ?? uri,
                    subtitle: displayPath(uri),
                });
                row.add_prefix(new Gtk.Image({icon_name: 'folder-symbolic'}));
                row.add_suffix(this._iconButton('user-trash-symbolic', 'Remove Folder', () => {
                    settings.set_strv('wallpaper-directories',
                        getFolders(settings).filter(other => other !== uri));
                }));
                rows.push(row);
            }
            rows.forEach(row => group.add(row));
        };
        rebuild();

        const handler = settings.connect('changed::wallpaper-directories', rebuild);
        window.connect('close-request', () => {
            settings.disconnect(handler);
            return false;
        });
        return group;
    }

    // Images tab: every image in the folders as a thumbnail with a check box.
    // Unticked images are saved in 'excluded-wallpapers'; new images are
    // ticked automatically because only exclusions are stored.
    _buildImagesPage(settings, window) {
        const page = new Adw.PreferencesPage({
            name: 'images',
            title: 'Images',
            icon_name: 'image-x-generic-symbolic',
        });

        // Summary: count, Select All / None, Rescan.
        const summary = new Adw.PreferencesGroup({
            title: 'Images for Random Wallpapers',
            description: 'Untick images you don\'t want on your workspaces. ' +
                'Click a thumbnail to toggle it. New images in your folders are ticked automatically.',
        });
        const header = new Gtk.Box({spacing: 6, valign: Gtk.Align.CENTER});
        const noneButton = new Gtk.Button({label: 'Select None', css_classes: ['flat']});
        const allButton = new Gtk.Button({label: 'Select All', css_classes: ['flat']});
        header.append(noneButton);
        header.append(allButton);
        summary.set_header_suffix(header);
        const countRow = new Adw.ActionRow({title: 'Images in use'});
        summary.add(countRow);
        page.add(summary);

        let cards = [];           // {uri, check, card, picture}
        let folderGroups = [];
        let cancellable = null;
        let syncing = false;

        // Write the unticked images, keeping exclusions for images that are
        // not in the current scan (e.g. a folder that is offline right now).
        const save = () => {
            const shown = new Set(cards.map(c => c.uri));
            const excluded = [...getExcluded(settings)].filter(uri => !shown.has(uri));
            for (const {uri, check} of cards) {
                if (!check.active)
                    excluded.push(uri);
            }
            settings.set_strv('excluded-wallpapers', excluded);
        };

        const updateCount = () => {
            const on = cards.filter(c => c.check.active).length;
            countRow.subtitle = cards.length === 0
                ? 'No images found. Add a folder on the Wallpapers tab.'
                : `${on} of ${cards.length} ticked` +
                  (on === 0 ? '. With none ticked, workspaces use the normal wallpaper.' : '');
            for (const c of cards) {
                if (c.check.active)
                    c.card.remove_css_class('wallspace-thumb-off');
                else
                    c.card.add_css_class('wallspace-thumb-off');
            }
        };

        const setAll = (list, active) => {
            syncing = true;
            list.forEach(c => (c.check.active = active));
            syncing = false;
            save();
            updateCount();
        };
        allButton.connect('clicked', () => setAll(cards, true));
        noneButton.connect('clicked', () => setAll(cards, false));

        const makeCard = uri => {
            const picture = new Gtk.Picture({
                content_fit: Gtk.ContentFit.COVER,
                width_request: THUMB_WIDTH,
                height_request: THUMB_HEIGHT,
            });
            const check = new Gtk.CheckButton({
                halign: Gtk.Align.END,
                valign: Gtk.Align.START,
                margin_top: 4,
                margin_end: 4,
            });
            const card = new Gtk.Overlay({
                child: picture,
                overflow: Gtk.Overflow.HIDDEN,
                css_classes: ['wallspace-thumb'],
                tooltip_text: Gio.File.new_for_uri(uri).get_basename(),
            });
            card.add_overlay(check);
            check.connect('toggled', () => {
                if (syncing)
                    return;
                save();
                updateCount();
            });
            return {uri, check, card, picture};
        };

        // Load thumbnails a few at a time, in display order.
        const loadThumbnails = (list, token) => {
            const queue = [...list];
            const next = async () => {
                const item = queue.shift();
                if (!item || token.is_cancelled())
                    return;
                const texture = await loadThumbnail(item.uri, THUMB_WIDTH, THUMB_HEIGHT, token);
                if (token.is_cancelled())
                    return;
                if (texture)
                    item.picture.paintable = texture;
                else
                    item.card.tooltip_text += ' (no preview)';
                next();
            };
            for (let i = 0; i < THUMB_LOADS_AT_ONCE; i++)
                next();
        };

        const rebuild = () => {
            cancellable?.cancel();
            cancellable = new Gio.Cancellable();
            folderGroups.forEach(group => page.remove(group));
            folderGroups = [];

            const images = scanImages(getFolders(settings), settings.get_boolean('recursive-scan'));
            const excluded = getExcluded(settings);
            cards = images.map(makeCard);

            // One group per folder the images are in (the scan is sorted by path).
            const byFolder = new Map();
            for (const c of cards) {
                const parent = Gio.File.new_for_uri(c.uri).get_parent();
                const key = parent.get_uri();
                if (!byFolder.has(key))
                    byFolder.set(key, {parent, cards: []});
                byFolder.get(key).cards.push(c);
            }

            syncing = true;
            for (const {parent, cards: folderCards} of byFolder.values()) {
                const group = new Adw.PreferencesGroup({
                    title: parent.get_basename(),
                    description: `${parent.get_path()}  ·  ${folderCards.length} images`,
                });
                const buttons = new Gtk.Box({spacing: 6, valign: Gtk.Align.CENTER});
                const none = new Gtk.Button({label: 'None', css_classes: ['flat']});
                const all = new Gtk.Button({label: 'All', css_classes: ['flat']});
                none.connect('clicked', () => setAll(folderCards, false));
                all.connect('clicked', () => setAll(folderCards, true));
                buttons.append(none);
                buttons.append(all);
                group.set_header_suffix(buttons);

                const grid = new Gtk.FlowBox({
                    selection_mode: Gtk.SelectionMode.NONE,
                    homogeneous: true,
                    min_children_per_line: 2,
                    max_children_per_line: 8,
                    column_spacing: 8,
                    row_spacing: 8,
                });
                for (const c of folderCards) {
                    c.check.active = !excluded.has(c.uri);
                    grid.append(c.card);
                }
                // Clicking a thumbnail toggles it.
                grid.connect('child-activated', (box, child) => {
                    const c = folderCards.find(f => f.card === child.get_child());
                    if (c)
                        c.check.active = !c.check.active;
                });
                group.add(grid);
                page.add(group);
                folderGroups.push(group);
            }
            syncing = false;
            updateCount();
            loadThumbnails(cards, cancellable);
        };

        countRow.add_suffix(this._iconButton('view-refresh-symbolic', 'Rescan Folders', rebuild));
        rebuild();

        // Follow changes made elsewhere (folders added, Include Subdirectories).
        const handlers = ['wallpaper-directories', 'recursive-scan']
            .map(key => settings.connect(`changed::${key}`, rebuild));
        settings.bind('random-enabled', page, 'sensitive', Gio.SettingsBindFlags.GET);
        window.connect('close-request', () => {
            cancellable?.cancel();
            handlers.forEach(id => settings.disconnect(id));
            return false;
        });
        return page;
    }

    // Mode (one effect / random mix), where reveals start, and duration.
    // The effect itself is chosen in the list below (_buildEffectsGroup).
    _buildTransitionsGroup(settings, window) {
        const group = new Adw.PreferencesGroup({
            title: 'Transitions',
            description: 'How the wallpaper animates when it changes (shuffle, timer, new picks). ' +
                'Switching workspaces keeps GNOME\'s slide.',
        });

        // Two linked toggle buttons: "One Effect" | "Random Mix".
        const single = new Gtk.ToggleButton({label: 'One Effect'});
        const mix = new Gtk.ToggleButton({label: 'Random Mix', group: single});
        const toggles = new Gtk.Box({valign: Gtk.Align.CENTER, css_classes: ['linked']});
        toggles.append(single);
        toggles.append(mix);
        const modeRow = new Adw.ActionRow({title: 'Mode'});
        modeRow.add_suffix(toggles);
        group.add(modeRow);

        const syncMode = () => {
            const random = settings.get_string('transition-effect') === RANDOM;
            modeRow.subtitle = random
                ? 'A different ticked effect each time'
                : 'Always the selected effect';
            if (mix.active !== random)
                (random ? mix : single).active = true;
        };
        mix.connect('toggled', () => {
            const current = settings.get_string('transition-effect');
            if (mix.active && current !== RANDOM) {
                settings.set_string('transition-effect', RANDOM);
            } else if (!mix.active && current === RANDOM) {
                // Back to one effect: the first ticked one.
                const ticked = settings.get_strv('random-effects').filter(id => id in EFFECTS);
                settings.set_string('transition-effect', ticked[0] ?? 'fade');
            }
        });

        // Where the shape reveals start; only shown when an effect uses it.
        const originIds = Object.keys(ORIGINS);
        const originRow = new Adw.ComboRow({
            title: 'Reveal Starts From',
            subtitle: 'For circle, square, diamond, wave and iris',
            model: Gtk.StringList.new(Object.values(ORIGINS)),
        });
        originRow.connect('notify::selected', () => {
            const id = originIds[originRow.selected];
            if (id && id !== settings.get_string('reveal-origin'))
                settings.set_string('reveal-origin', id);
        });
        group.add(originRow);

        const syncOrigin = () => {
            originRow.selected = Math.max(0, originIds.indexOf(settings.get_string('reveal-origin')));
            const effect = settings.get_string('transition-effect');
            const used = effect === RANDOM
                ? usedRandomEffects(settings)
                : [effect];
            originRow.visible = used.some(id => ORIGIN_EFFECTS.includes(id));
        };

        const durationRow = new Adw.SpinRow({
            title: 'Duration (ms)',
            adjustment: new Gtk.Adjustment({lower: 200, upper: 5000, step_increment: 100, page_increment: 500}),
        });
        settings.bind('transition-duration', durationRow, 'value', Gio.SettingsBindFlags.DEFAULT);
        group.add(durationRow);

        const sync = () => {
            syncMode();
            syncOrigin();
        };
        sync();
        const handlers = ['transition-effect', 'random-effects', 'reveal-origin']
            .map(key => settings.connect(`changed::${key}`, sync));
        window.connect('close-request', () => {
            handlers.forEach(id => settings.disconnect(id));
            return false;
        });
        return group;
    }

    // Every effect in one list. One Effect mode: radio buttons (pick one).
    // Random Mix mode: check boxes (tick several; Random picks among them,
    // stored in 'random-effects', where an empty list means all).
    // ▶ on each row shuffles once with that effect so you can see it.
    _buildEffectsGroup(settings, window) {
        const group = new Adw.PreferencesGroup({title: 'Effects'});

        const header = new Gtk.Box({spacing: 6, valign: Gtk.Align.CENTER});
        const allButton = new Gtk.Button({label: 'Select All', css_classes: ['flat']});
        allButton.connect('clicked', () => settings.set_strv('random-effects', []));
        const noneButton = new Gtk.Button({label: 'Select None', css_classes: ['flat']});
        header.append(noneButton);
        header.append(allButton);
        group.set_header_suffix(header);

        const ids = Object.keys(EFFECTS);
        let syncing = false;
        let firstRadio = null;

        const rows = ids.map(id => {
            const row = new Adw.ActionRow({title: EFFECTS[id], subtitle: DESCRIPTIONS[id]});

            const radio = new Gtk.CheckButton({valign: Gtk.Align.CENTER, group: firstRadio});
            firstRadio ??= radio;
            radio.connect('toggled', () => {
                if (!syncing && radio.active)
                    settings.set_string('transition-effect', id);
            });

            const check = new Gtk.CheckButton({valign: Gtk.Align.CENTER});
            check.connect('toggled', () => {
                if (syncing)
                    return;
                const on = ids.filter((other, i) => rows[i].check.active);
                if (on.length === 0) {
                    check.active = true; // keep at least one
                    return;
                }
                settings.set_strv('random-effects', on.length === ids.length ? [] : on);
            });

            row.add_prefix(radio);
            row.add_prefix(check);

            const play = this._iconButton('media-playback-start-symbolic', `Preview ${EFFECTS[id]}`, () => {
                settings.set_string('preview-effect', `${id}@${Date.now()}`);
            });
            settings.bind('random-enabled', play, 'sensitive', Gio.SettingsBindFlags.GET);
            row.add_suffix(play);

            group.add(row);
            return {row, radio, check};
        });

        // "Select None" leaves just the first effect ticked (at least one is needed).
        noneButton.connect('clicked', () => settings.set_strv('random-effects', [ids[0]]));

        const sync = () => {
            syncing = true;
            const effect = settings.get_string('transition-effect');
            const random = effect === RANDOM;
            const ticked = usedRandomEffects(settings);
            for (const [i, {row, radio, check}] of rows.entries()) {
                radio.visible = !random;
                check.visible = random;
                radio.active = !random && ids[i] === effect;
                check.active = ticked.includes(ids[i]);
                row.set_activatable_widget(random ? check : radio);
            }
            header.visible = random;

            const hint = settings.get_boolean('random-enabled')
                ? 'Press ▶ to try an effect on your desktop.'
                : 'Turn on Random Wallpapers (Wallpapers tab) to preview effects with ▶.';
            group.description = random
                ? `Tick the effects to mix. ${hint}`
                : `Pick the effect to use. ${hint}`;
            syncing = false;
        };
        sync();
        const handlers = ['transition-effect', 'random-effects', 'random-enabled']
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

// Effects Random picks from: the ticked ones, or all if none are saved.
function usedRandomEffects(settings) {
    const ticked = settings.get_strv('random-effects').filter(id => id in EFFECTS);
    return ticked.length ? ticked : Object.keys(EFFECTS);
}

// Older versions stored one folder in 'wallpaper-directory'; copy it into the
// list. The old key is kept so the extension keeps working until the user logs
// out and the new version loads (getFolders ignores it once the list is set).
function migrateFolderSetting(settings) {
    const legacy = settings.get_string('wallpaper-directory');
    if (!legacy || settings.get_user_value('wallpaper-directories') !== null)
        return;
    const uri = Gio.File.new_for_commandline_arg(legacy).get_uri();
    settings.set_strv('wallpaper-directories', [uri]);
}
