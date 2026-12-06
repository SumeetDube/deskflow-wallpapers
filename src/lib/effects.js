// Transition effects for wallpaper changes, shared by extension.js and prefs.js.
// The keys are the values stored in the 'transition-effect' setting.
// (No imports here: prefs.js runs outside GNOME Shell and can't load Clutter.)

export const EFFECTS = {
    fade: 'Cross-fade',
    dip: 'Fade through black',
    zoom: 'Zoom out',
    slide: 'Slide',
    wipe: 'Wipe',
    blur: 'Blur',
    circle: 'Circle reveal (from corner)',
    square: 'Square reveal (from corner)',
    diamond: 'Diamond reveal (from corner)',
};

// Extra setting value: pick a different effect each time.
export const RANDOM = 'random';
