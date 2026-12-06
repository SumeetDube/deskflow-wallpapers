// Transition effects for wallpaper changes, shared by extension.js and prefs.js.
// The keys are the values stored in the 'transition-effect' setting.
// (No imports here: prefs.js runs outside GNOME Shell and can't load Clutter.)

export const EFFECTS = {
    fade: 'Cross-fade',
    dip: 'Fade through black',
    zoom: 'Zoom out',
    blur: 'Blur',
    slide: 'Slide',
    wipe: 'Wipe',
    angled: 'Angled wipe',
    blinds: 'Blinds',
    clock: 'Clock sweep',
    dissolve: 'Pixel dissolve',
    pixelate: 'Pixelate',
    circle: 'Circle reveal',
    square: 'Square reveal',
    diamond: 'Diamond reveal',
    wave: 'Wave reveal',
    iris: 'Iris close',
};

// Extra setting value: pick a different effect each time.
export const RANDOM = 'random';

// Effects that grow from (or close into) the point set by 'reveal-origin'.
export const ORIGIN_EFFECTS = ['circle', 'square', 'diamond', 'wave', 'iris'];

// Values of the 'reveal-origin' setting.
export const ORIGINS = {
    'top-left': 'Top-left corner',
    'center': 'Centre of the screen',
    'cursor': 'Mouse pointer',
    'random-corner': 'Random corner',
};

export const CORNERS = ['top-left', 'top-right', 'bottom-left', 'bottom-right'];
