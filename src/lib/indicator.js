import GObject from 'gi://GObject';
import St from 'gi://St';

import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

/** Top-panel button with a small menu: current workspace, Shuffle, Settings. */
export const WallpaperIndicator = GObject.registerClass(
class WallpaperIndicator extends PanelMenu.Button {
    _init(name, {onShuffle, onOpenSettings}) {
        super._init(0.0, name, false);

        this.add_child(new St.Icon({
            icon_name: 'preferences-desktop-wallpaper-symbolic',
            style_class: 'system-status-icon',
        }));

        this._header = new PopupMenu.PopupMenuItem('', {reactive: false});
        this._header.label.add_style_class_name('bold');
        this.menu.addMenuItem(this._header);
        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        this.menu.addAction('Shuffle Wallpapers Now', onShuffle);
        this.menu.addAction('Wallpaper Settings...', onOpenSettings);

        this.update();
    }

    /** Refresh the "Workspace N of M" header. */
    update() {
        const manager = global.workspace_manager;
        const active = manager.get_active_workspace_index() + 1;
        this._header.label.text = `Workspace ${active} of ${manager.get_n_workspaces()}`;
    }
});
