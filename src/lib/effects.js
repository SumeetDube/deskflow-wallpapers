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

// One-line descriptions shown in the settings window.
export const DESCRIPTIONS = {
    fade: 'The old wallpaper fades out over the new one',
    dip: 'Fades to black, then the new wallpaper fades in',
    zoom: 'The old wallpaper shrinks away as it fades',
    blur: 'The old wallpaper blurs out as it fades',
    slide: 'The new wallpaper pushes the old one out to the left',
    wipe: 'The new wallpaper is revealed from left to right',
    angled: 'A soft-edged diagonal wipe',
    blinds: 'Stripes open one after another',
    clock: 'Sweeps in like a clock hand going round',
    dissolve: 'The new wallpaper appears in random blocks',
    pixelate: 'Breaks into big pixels, then sharpens into the new one',
    circle: 'Grows as a soft-edged circle',
    square: 'Grows as a soft-edged square',
    diamond: 'Grows as a soft-edged diamond',
    wave: 'Grows as a circle with a rippling edge',
    iris: 'The old wallpaper shrinks into a closing circle',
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
