import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import GObject from 'gi://GObject';
import Shell from 'gi://Shell';
import St from 'gi://St';

const ZOOM_OUT_SCALE = 0.85;
const BLUR_RADIUS = 40;

// Sizes in logical pixels (multiplied by the display scale).
const FEATHER = 80;       // soft edge of the reveals
const WAVE_AMPLITUDE = 40; // how far the wave reveal's edge ripples
const DISSOLVE_CELL = 12; // block size of the pixel dissolve
const PIXELATE_MAX = 64;  // largest block size of the pixelate effect

/*
 * Mask shader used by the shape effects. For each pixel it works out `keep`
 * (1 = show this actor, 0 = hide it) from the effect's mode and progress.
 * Mode 8 (pixelate) instead redraws the actor in big blocks.
 */
const MODES = {
    circle: 0, square: 1, diamond: 2, wave: 3,
    clock: 4, angled: 5, blinds: 6, dissolve: 7, pixelate: 8,
};

const MASK_DECLARATIONS = `
uniform float progress;
uniform float mode;
uniform vec2 size;
uniform vec2 origin;
uniform float feather;
uniform float amplitude;
uniform float vertical;
uniform float cell;
`;

const MASK_CODE = `
vec2 p = cogl_tex_coord_in[0].xy * size;
float keep = 1.0;

if (mode < 3.5) {
    // Shape growing from origin: circle, square, diamond, wavy circle.
    vec2 q = abs(p - origin);
    vec2 m = max(origin, size - origin); // reach of the farthest corner
    float d;
    float far;
    if (mode < 0.5) {
        d = length(q);
        far = length(m);
    } else if (mode < 1.5) {
        d = max(q.x, q.y);
        far = max(m.x, m.y);
    } else if (mode < 2.5) {
        d = (q.x + q.y) * 0.70710678;
        far = (m.x + m.y) * 0.70710678;
    } else {
        vec2 v = p - origin;
        d = length(v) + amplitude * sin(atan(v.y, v.x) * 16.0 + progress * 14.0);
        far = length(m) + amplitude;
    }
    float soft = mode > 2.5 ? feather * 0.3 : feather; // crisper edge so the ripples show
    float r = progress * (far + soft);
    keep = 1.0 - smoothstep(r - soft, r, d);
} else if (mode < 4.5) {
    // Clock hand sweeping round from 12 o'clock.
    vec2 v = p - size * 0.5;
    float a = atan(v.x, -v.y) / 6.2831853;
    if (a < 0.0)
        a += 1.0;
    float r = progress * 1.02;
    keep = 1.0 - smoothstep(r - 0.02, r, a);
} else if (mode < 5.5) {
    // Tilted line moving left to right.
    vec2 n = normalize(vec2(1.0, 0.4));
    float r = progress * (dot(size, n) + feather);
    keep = 1.0 - smoothstep(r - feather, r, dot(p, n));
} else if (mode < 6.5) {
    // Blinds: ten stripes, each opening a little after the one before.
    float count = 10.0;
    float coord = vertical > 0.5 ? p.x : p.y;
    float h = (vertical > 0.5 ? size.x : size.y) / count;
    float index = floor(coord / h);
    float local = coord - index * h;
    float lp = clamp((progress - index / count * 0.5) / 0.5, 0.0, 1.0);
    float soft = min(feather * 0.25, h * 0.3);
    float r = lp * (h + soft);
    keep = 1.0 - smoothstep(r - soft, r, local);
} else if (mode < 7.5) {
    // Dissolve: blocks appear in random order.
    vec2 c = floor(p / cell);
    float n = fract(sin(dot(c, vec2(12.9898, 78.233))) * 43758.5453);
    keep = clamp((progress * 1.25 - n) / 0.25, 0.0, 1.0);
} else if (cell > 1.0) {
    // Pixelate: draw each block with the colour at its centre.
    vec2 uv = min((floor(p / cell) + 0.5) * cell / size, vec2(1.0));
    cogl_color_out = texture2D(cogl_sampler0, uv) * cogl_color_in;
}

cogl_color_out *= keep;
`;

// Newer GNOME versions use Clutter.ShaderEffect with a snippet; older ones have
// Shell.GLSLEffect. Created on first use, once per session.
let ShapeMask = null;
function getShapeMaskClass() {
    if (ShapeMask)
        return ShapeMask;

    if (Shell.GLSLEffect) {
        ShapeMask = GObject.registerClass(
        class WallspaceShapeMaskLegacy extends Shell.GLSLEffect {
            vfunc_build_pipeline() {
                this.add_glsl_snippet(Shell.SnippetHook.FRAGMENT, MASK_DECLARATIONS, MASK_CODE, false);
            }

            setUniform(name, values) {
                this.set_uniform_float(this.get_uniform_location(name), values.length, values);
            }
        });
    } else {
        ShapeMask = GObject.registerClass(
        class WallspaceShapeMask extends Clutter.ShaderEffect {
            vfunc_get_static_snippet() {
                return Cogl.Snippet.new(Cogl.SnippetHook.FRAGMENT, MASK_DECLARATIONS, MASK_CODE);
            }

            setUniform(name, values) {
                this.set_uniform_float(name, values.length, values);
            }
        });
    }
    return ShapeMask;
}

// Add the mask to `actor` in the given mode. Returns set(progress, extra uniforms).
function addMask(actor, effect, {width, height, origin, vertical}) {
    const MaskClass = getShapeMaskClass();
    const mask = new MaskClass({name: 'wallspace-reveal'});
    actor.add_effect(mask);

    const {scaleFactor} = St.ThemeContext.get_for_stage(global.stage);
    mask.setUniform('mode', [MODES[effect]]);
    mask.setUniform('size', [width, height]);
    mask.setUniform('origin', origin);
    mask.setUniform('feather', [FEATHER * scaleFactor]);
    mask.setUniform('amplitude', [WAVE_AMPLITUDE * scaleFactor]);
    mask.setUniform('vertical', [vertical ? 1 : 0]);
    mask.setUniform('cell', [DISSOLVE_CELL * scaleFactor]);

    return (progress, uniforms = {}) => {
        mask.setUniform('progress', [progress]);
        for (const [name, value] of Object.entries(uniforms))
            mask.setUniform(name, [value]);
        actor.queue_redraw();
    };
}

// New wallpaper appears through the mask (shape, sweep, blinds, dissolve...).
function reveal(effect) {
    return ctx => {
        ctx.container.set_child_above_sibling(ctx.newActor, ctx.oldActor);
        const set = addMask(ctx.newActor, effect, ctx);
        return p => set(p);
    };
}

/*
 * Each effect arranges the two background actors and returns a function that
 * draws one frame for progress p (0 -> 1, already eased). The old actor is
 * destroyed at the end; the new one is reset to normal.
 *
 * Effects stay inside the actor's own area (no spilling onto other monitors),
 * so movement is done with clipping rather than by moving actors off-screen.
 */
const SETUP = {
    // Old wallpaper fades out on top of the new one.
    fade({oldActor, newActor, container}) {
        container.set_child_above_sibling(oldActor, newActor);
        return p => {
            oldActor.opacity = 255 * (1 - p);
        };
    },

    // Old fades to black, then the new one fades in.
    dip({oldActor, newActor, container}) {
        container.set_child_above_sibling(newActor, oldActor);
        return p => {
            oldActor.opacity = 255 * Math.max(0, 1 - 2 * p);
            newActor.opacity = 255 * Math.max(0, 2 * p - 1);
        };
    },

    // Old wallpaper shrinks away and fades, revealing the new one behind it.
    zoom({oldActor, newActor, container}) {
        container.set_child_above_sibling(oldActor, newActor);
        oldActor.set_pivot_point(0.5, 0.5);
        return p => {
            const scale = 1 - (1 - ZOOM_OUT_SCALE) * p;
            oldActor.set_scale(scale, scale);
            oldActor.opacity = 255 * (1 - p);
        };
    },

    // Old wallpaper blurs out and fades, revealing the new one.
    blur({oldActor, newActor, container}) {
        container.set_child_above_sibling(oldActor, newActor);
        const effect = new Shell.BlurEffect({radius: 0});
        oldActor.add_effect(effect);
        return p => {
            effect.radius = BLUR_RADIUS * p;
            oldActor.opacity = 255 * Math.min(1, 2 * (1 - p));
        };
    },

    // New wallpaper pushes the old one out to the left.
    slide({oldActor, newActor, width, height}) {
        return p => {
            const shift = width * p;
            oldActor.translation_x = -shift;
            oldActor.set_clip(shift, 0, width - shift, height);
            newActor.translation_x = width - shift;
            newActor.set_clip(0, 0, shift, height);
        };
    },

    // New wallpaper is revealed from left to right.
    wipe({oldActor, newActor, container, width, height}) {
        container.set_child_above_sibling(newActor, oldActor);
        return p => {
            newActor.set_clip(0, 0, width * p, height);
        };
    },

    // Soft-edged diagonal wipe.
    angled: reveal('angled'),
    // Stripes open one after another (horizontal or vertical, chosen per change).
    blinds: reveal('blinds'),
    // Sweeps round the centre like a clock hand.
    clock: reveal('clock'),
    // New wallpaper appears in random blocks.
    dissolve: reveal('dissolve'),

    // Old wallpaper breaks into big pixels and fades into the new one,
    // which sharpens back up.
    pixelate(ctx) {
        const {oldActor, newActor, container} = ctx;
        container.set_child_above_sibling(oldActor, newActor);
        const {scaleFactor} = St.ThemeContext.get_for_stage(global.stage);
        const max = PIXELATE_MAX * scaleFactor;
        const setOld = addMask(oldActor, 'pixelate', ctx);
        const setNew = addMask(newActor, 'pixelate', ctx);
        const clamp = x => Math.min(1, Math.max(0, x));
        return p => {
            setOld(p, {cell: 1 + (max - 1) * clamp(p / 0.5)});
            oldActor.opacity = 255 * (1 - clamp((p - 0.35) / 0.3));
            setNew(p, {cell: 1 + (max - 1) * (1 - clamp((p - 0.4) / 0.6))});
        };
    },

    // New wallpaper grows from the reveal origin as a soft-edged circle...
    circle: reveal('circle'),
    // ...as a square...
    square: reveal('square'),
    // ...as a diamond...
    diamond: reveal('diamond'),
    // ...or as a circle with a rippling edge.
    wave: reveal('wave'),

    // Old wallpaper shrinks into a closing circle around the reveal origin.
    iris(ctx) {
        ctx.container.set_child_above_sibling(ctx.oldActor, ctx.newActor);
        const set = addMask(ctx.oldActor, 'circle', ctx);
        return p => set(1 - p);
    },
};

/**
 * Animate from `oldActor` to `newActor` (siblings inside `container`).
 * `transition` is {effect, duration, origin, vertical} from getTransition().
 * Returns {finish()} to end it early, or null if it finished immediately.
 */
export function runTransition(transition, oldActor, newActor, container) {
    const {effect} = transition;
    const settings = St.Settings.get();
    const duration = transition.duration * settings.slow_down_factor;

    const setup = SETUP[effect] ?? SETUP.fade;
    // Nothing to see (hidden Overview card, animations off): just swap.
    if (!settings.enable_animations || duration <= 0 || !newActor.mapped) {
        oldActor.destroy();
        return null;
    }

    // The new actor may not be laid out yet; the old one is, at the same size.
    const width = oldActor.width || newActor.width;
    const height = oldActor.height || newActor.height;
    const ctx = {
        oldActor,
        newActor,
        container,
        width,
        height,
        origin: originPoint(transition.origin, oldActor, width, height),
        vertical: !!transition.vertical,
    };
    let frame;
    try {
        frame = setup(ctx);
    } catch (e) {
        // e.g. a shader this GNOME version can't build: fall back to a cross-fade.
        console.error(`Wallspace: '${effect}' transition failed, using cross-fade:`, e);
        resetActor(oldActor);
        resetActor(newActor);
        frame = SETUP.fade(ctx);
    }

    const timeline = new Clutter.Timeline({
        actor: newActor,
        duration,
        progress_mode: Clutter.AnimationMode.EASE_IN_OUT_CUBIC,
    });

    const run = {finish: null, onDone: null};
    let done = false;
    let destroyId = 0;

    run.finish = (newActorDestroyed = false) => {
        if (done)
            return;
        done = true;
        timeline.stop();
        if (!newActorDestroyed) {
            newActor.disconnect(destroyId);
            resetActor(newActor);
        }
        oldActor.destroy();
        run.onDone?.();
    };

    frame(0);
    timeline.connect('new-frame', () => frame(timeline.get_progress()));
    timeline.connect('completed', () => run.finish());
    destroyId = newActor.connect('destroy', () => run.finish(true));
    timeline.start();
    return run;
}

// Reveal origin in the actor's own coordinates.
function originPoint(origin, actor, width, height) {
    switch (origin) {
    case 'center':
        return [width / 2, height / 2];
    case 'top-right':
        return [width, 0];
    case 'bottom-left':
        return [0, height];
    case 'bottom-right':
        return [width, height];
    case 'cursor': {
        const [x, y] = global.get_pointer();
        const [ok, localX, localY] = actor.transform_stage_point(x, y);
        if (ok) {
            return [
                Math.min(width, Math.max(0, localX)),
                Math.min(height, Math.max(0, localY)),
            ];
        }
        return [width / 2, height / 2];
    }
    default:
        return [0, 0];
    }
}

function resetActor(actor) {
    const mask = actor.get_effect('wallspace-reveal');
    if (mask)
        actor.remove_effect(mask);
    actor.opacity = 255;
    actor.set_scale(1, 1);
    actor.translation_x = 0;
    actor.remove_clip();
}
