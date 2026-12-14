# Wallspace

A GNOME Shell extension that gives every workspace its own wallpaper.

Pick a wallpaper for each workspace, or point Wallspace at one or more folders
and let it give every workspace a random image. It works with dynamic workspaces: when a new
workspace appears, it gets a fresh image from the folder.

## Supported versions

| GNOME Shell | Status |
|---|---|
| 51 | Tested (Wayland) |
| 46, 47, 48, 49, 50 | Supported (`shell-version` in `metadata.json`) |

GNOME 45 and older are not supported. They use a different extension format.

## Features

- **A wallpaper per workspace.** It shows on the desktop, on the Overview
  workspace cards, and during the workspace-switch slide. Each workspace slides in
  with its own image.
- **Random wallpapers from your folders.** Add as many folders as you like, and
  include their subfolders if you want. On the Images tab, untick any image
  you don't want used. New workspaces get
  an image that isn't already in use. When workspaces are removed or reordered,
  the rest keep their images.
- **Shuffle** when you want, on a timer, or on every login and unlock.
- **Transition effects** when a wallpaper changes:

  | Effect | Description |
  |---|---|
  | Cross-fade | The old wallpaper fades out over the new one |
  | Fade through black | The old wallpaper fades to black, then the new one fades in |
  | Zoom out | The old wallpaper shrinks away as it fades |
  | Blur | The old wallpaper blurs out as it fades |
  | Slide | The new wallpaper pushes the old one out to the left |
  | Wipe | The new wallpaper is revealed from left to right |
  | Angled wipe | A soft-edged diagonal wipe |
  | Blinds | Stripes open one after another, horizontal or vertical (picked each time) |
  | Clock sweep | The new wallpaper sweeps in like a clock hand going round |
  | Pixel dissolve | The new wallpaper appears in random blocks |
  | Pixelate | The old wallpaper breaks into big pixels, then sharpens into the new one |
  | Circle reveal* | The new wallpaper grows as a soft-edged circle |
  | Square reveal* | The same, as a square |
  | Diamond reveal* | The same, as a diamond |
  | Wave reveal* | A growing circle with a rippling edge |
  | Iris close* | The old wallpaper shrinks into a closing circle |
  | Random | A different effect each time, from the effects you tick |

  \* These start from the point set in **Reveal Starts From**: the top-left
  corner, the centre of the screen, the mouse pointer, or a random corner.

  Duration: 200–5000 ms. The effects follow GNOME's *Reduce Animation* setting.
  Switching workspaces always uses GNOME's own slide.
- **Panel menu** to shuffle now or open the settings. You can hide it.
- **Leaves your system wallpaper alone.** `org.gnome.desktop.background` is never
  written. Disable the extension and your normal wallpaper is back.

## Install

You need `gnome-extensions` (part of GNOME Shell) and `python3`.

```sh
git clone <this repo> wallspace
cd wallspace
./scripts/install.sh
```

On **Wayland**, log out and back in. GNOME Shell only loads new extension code at
login. Then enable the extension if it isn't enabled already:

```sh
gnome-extensions enable wallspace@sumeet
```

To uninstall:

```sh
gnome-extensions uninstall wallspace@sumeet
```

## Usage

Open the settings from the panel menu ("Wallpaper Settings…"), the Extensions
app, or with `gnome-extensions prefs wallspace@sumeet`. The window has three tabs:

- **Wallpapers.** A banner shows the current wallpaper. Below it:
  - Random wallpapers: on/off, include subfolders, the shuffle timer, shuffle
    on unlock, and Shuffle Now.
  - Wallpaper Folders: the folders random mode picks from (Add Folder… or
    remove).
  - A wallpaper for each workspace.
- **Images.** Every image in your folders as a thumbnail, grouped by folder.
  Click a thumbnail, or its checkbox, to tick or untick it. Use All and None
  for a folder, or Select All and Select None for everything. Random mode only
  uses ticked images. New images you add to a folder are ticked automatically.
  Rescan picks up new files. Thumbnails are shared with Files through the
  standard thumbnail cache.
- **Transitions.** Choose the mode: **One Effect** (always the same) or
  **Random Mix** (a different one each time). Below that are where the reveals
  start, the duration, and one list of all effects. In One Effect mode you pick
  one with a radio button. In Random Mix mode you tick the effects to mix
  (Select All or Select None). Each row has a ▶ button that shuffles once with
  that effect so you can see it on your desktop. Preview needs random
  wallpapers on.
- **Advanced.** Show or hide the panel indicator.

### Which wallpaper a workspace shows

The first match wins (see `getUri()` in `src/extension.js`):

1. The random wallpaper, if random mode is on
2. The wallpaper picked for that workspace in the settings
3. The `default-wallpaper` setting
4. The normal system wallpaper

## Settings keys

Schema `org.gnome.shell.extensions.wallspace`. These keys are the only link
between the settings window and the extension.

| Key | Type | Default | Meaning |
|---|---|---|---|
| `random-enabled` | b | `false` | Use random wallpapers from a folder |
| `wallpaper-directories` | as | `[]` | Folder URIs for random wallpapers |
| `excluded-wallpapers` | as | `[]` | Image URIs unticked on the Images tab |
| `wallpaper-directory` | s | `""` | Old single folder. Used only until the folder list has been set; copied into it when Settings opens |
| `recursive-scan` | b | `false` | Include subfolders (up to 5 levels deep) |
| `change-interval` | i | `0` | Shuffle every N minutes; 0 means never |
| `shuffle-on-unlock` | b | `false` | Shuffle at login and unlock |
| `wallpapers-map` | s | `"{}"` | JSON `{workspaceIndex: uri}` of manual picks |
| `default-wallpaper` | s | `""` | Fallback for workspaces with no pick |
| `transition-effect` | s | `"fade"` | `fade`, `dip`, `zoom`, `blur`, `slide`, `wipe`, `angled`, `blinds`, `clock`, `dissolve`, `pixelate`, `circle`, `square`, `diamond`, `wave`, `iris`, `random` |
| `random-effects` | as | `[]` | Effects Random picks from; empty means all |
| `preview-effect` | s | — | Internal: set by the ▶ buttons to shuffle once with one effect |
| `reveal-origin` | s | `"top-left"` | `top-left`, `center`, `cursor`, `random-corner` |
| `transition-duration` | i | `1000` | Milliseconds, 200–5000 |
| `show-indicator` | b | `true` | Show the panel menu |
| `workspace-count` | i | — | Internal: written by the extension for the settings window |
| `random-map` | s | — | Internal: the current random pick for each workspace |
| `shuffle-trigger` | i | — | Internal: changed by "Shuffle Now" |

Example:

```sh
gsettings --schemadir ~/.local/share/gnome-shell/extensions/wallspace@sumeet/schemas \
  set org.gnome.shell.extensions.wallspace transition-effect circle
```

## Project layout

```
src/                         Everything that ships in the extension
├── metadata.json            Name, UUID, supported GNOME versions
├── extension.js             Entry point: lifecycle, events, which wallpaper goes where
├── prefs.js                 Settings window (Wallpapers, Transitions, Images, Advanced tabs)
├── lib/
│   ├── workspaceBackgrounds.js  Draws each workspace's wallpaper: desktop, Overview cards, switch animation
│   ├── transitions.js       Transition effects, including the mask shader for the shape effects
│   ├── effects.js           Effect names, shared with the settings window
│   ├── randomWallpapers.js  Picks and remembers a random wallpaper for each workspace
│   ├── wallpaperFolders.js  Folder list, unticked images, and folder scanning (shared with prefs.js)
│   ├── thumbnails.js        Thumbnails for the Images tab (prefs.js only)
│   └── indicator.js         Top-panel menu
└── schemas/                 GSettings keys
scripts/
├── pack.sh                  Build dist/wallspace@sumeet.shell-extension.zip
└── install.sh               Build, install and enable for the current user
```

### How it works

`workspaceBackgrounds.js` hooks GNOME's own `BackgroundManager`. Each background
it draws (on the desktop, in the Overview and in the switch animation) belongs to
a workspace and shows that workspace's wallpaper. It uses GNOME's own
`Background` objects, so images are decoded once, cached, and preloaded one at a
time. All the hooks are removed in `disable()`.

`extension.js` and `prefs.js` run in separate processes and talk only through
GSettings.

To add a transition effect:

1. Add a function to `SETUP` in `src/lib/transitions.js`. Mask-based effects
   are a new `mode` in the shader plus `reveal('name')`.
2. Add its name to `src/lib/effects.js`.
3. Add a `<choice>` for it in the schema.

## Development

```sh
./scripts/pack.sh      # build the zip into dist/
./scripts/install.sh   # build, install, enable
journalctl -f -o cat /usr/bin/gnome-shell   # watch the shell log
```

On Wayland, log out and back in after each install to load the new code. The
settings window runs in its own process and picks up changes the next time you
open it.
