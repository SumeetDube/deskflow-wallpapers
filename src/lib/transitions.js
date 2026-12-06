import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import GObject from 'gi://GObject';
import Shell from 'gi://Shell';
import St from 'gi://St';

const ZOOM_OUT_SCALE = 0.85;
const BLUR_RADIUS = 40;
const REVEAL_FEATHER = 80; // soft edge of the circle/square/diamond, in pixels

// Shape mask for the "reveal" effects: keeps only the part of the actor inside
// a shape growing from the top-left corner, with a soft edge.
const SHAPES = {circle: 0, square: 1, diamond: 2};

const MASK_DECLARATIONS = `
uniform float progress;
uniform vec2 size;
uniform float shape;
uniform float feather;
`;

const MASK_CODE = `
vec2 p = cogl_tex_coord_in[0].xy * size;
float d;
float far;
if (shape < 0.5) {
    d = length(p);
    far = length(size);
} else if (shape < 1.5) {
    d = max(p.x, p.y);
    far = max(size.x, size.y);
} else {
    d = (p.x + p.y) * 0.70710678;
    far = (size.x + size.y) * 0.70710678;
}
float r = progress * (far + feather);
cogl_color_out *= 1.0 - smoothstep(r - feather, r, d);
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

// New wallpaper grows out of the top-left corner in the given shape.
function reveal(shape) {
    return ({oldActor, newActor, container, width, height}) => {
        container.set_child_above_sibling(newActor, oldActor);
        const MaskClass = getShapeMaskClass();
        const mask = new MaskClass({name: 'wallspace-reveal'});
        newActor.add_effect(mask);
        const {scaleFactor} = St.ThemeContext.get_for_stage(global.stage);
        mask.setUniform('size', [width, height]);
        mask.setUniform('shape', [SHAPES[shape]]);
        mask.setUniform('feather', [REVEAL_FEATHER * scaleFactor]);
        return p => {
            mask.setUniform('progress', [p]);
            newActor.queue_redraw();
        };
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

    // New wallpaper grows from the top-left corner as a soft-edged bubble...
    circle: reveal('circle'),
    // ...as a square...
    square: reveal('square'),
    // ...or as a diamond.
    diamond: reveal('diamond'),
};

/**
 * Animate from `oldActor` to `newActor` (siblings inside `container`).
 * Returns {finish()} to end it early, or null if it finished immediately.
 */
export function runTransition(effect, oldActor, newActor, container, duration) {
    const settings = St.Settings.get();
    duration *= settings.slow_down_factor;

    const setup = SETUP[effect] ?? SETUP.fade;
    // Nothing to see (hidden Overview card, animations off): just swap.
    if (!settings.enable_animations || duration <= 0 || !newActor.mapped) {
        oldActor.destroy();
        return null;
    }

    // The new actor may not be laid out yet; the old one is, at the same size.
    const ctx = {
        oldActor,
        newActor,
        container,
        width: oldActor.width || newActor.width,
        height: oldActor.height || newActor.height,
    };
    let frame;
    try {
        frame = setup(ctx);
    } catch (e) {
        // e.g. a shader this GNOME version can't build: fall back to a cross-fade.
        console.error(`Wallspace: '${effect}' transition failed, using cross-fade:`, e);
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

function resetActor(actor) {
    const mask = actor.get_effect('wallspace-reveal');
    if (mask)
        actor.remove_effect(mask);
    actor.opacity = 255;
    actor.set_scale(1, 1);
    actor.translation_x = 0;
    actor.remove_clip();
}
