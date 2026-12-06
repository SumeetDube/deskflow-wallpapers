# Wallspace

GNOME Shell extension (GNOME 46–51) that gives every workspace its own wallpaper.
Works with dynamic workspaces: in random mode, each new workspace gets a fresh
image from your wallpaper directory.

## Layout

```
src/                         Everything that ships in the extension
├── metadata.json            Name, UUID, supported GNOME versions
├── extension.js             Entry point: lifecycle, events, applying wallpapers
├── prefs.js                 Settings window: Wallpapers (banner + choices), Transitions, Advanced
├── lib/
│   ├── randomWallpapers.js  Picks and remembers a random wallpaper per workspace
│   ├── workspaceBackgrounds.js  Draws each workspace's wallpaper: desktop, Overview cards, switch animation
│   ├── transitions.js       Transition effects (fade, slide, wipe, blur...) for wallpaper changes
│   ├── effects.js           List of effect names, shared with the settings window
│   └── indicator.js         Top-panel menu
└── schemas/                 GSettings keys (the only link between prefs.js and extension.js)
scripts/
├── pack.sh                  Build dist/<uuid>.shell-extension.zip
└── install.sh               Build, install and enable for the current user
```

## Which wallpaper a workspace shows

`getUri()` in `src/extension.js`, first match wins:

1. Random wallpaper, if random mode is on
2. The wallpaper picked for that workspace in Settings
3. `default-wallpaper` setting
4. The normal system wallpaper

## Development

```sh
./scripts/install.sh   # build + install
```

On Wayland, log out and back in to load changes. To watch the log:

```sh
journalctl -f -o cat /usr/bin/gnome-shell
```
