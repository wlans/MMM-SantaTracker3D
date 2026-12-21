import { createGlobe as createWebglGlobe } from "./globe.js";
import { createSimpleGlobe } from "./globe-simple.js";

export { toVector } from "./globe-basics.js";
export { planJourney, planChecklist, santaAt, messageAt } from "./journey.js";

/**
 * Draw the globe with WebGL when there is a graphics chip to use, otherwise
 * with the plain canvas version.
 * @param {HTMLElement} holder - the canvas is added as its first child
 * @param {Array<object>} stops - from planJourney
 * @param {object} images - URLs of the day and night textures
 * @param {string} kind - "auto", "webgl" or "simple"
 */
export function createGlobe(holder, stops, images, kind = "auto") {
    const newCanvas = () => {
        holder.querySelector("canvas")?.remove();
        const canvas = document.createElement("canvas");
        holder.prepend(canvas);
        return canvas;
    };
    const simple = () => Object.assign(createSimpleGlobe(newCanvas(), stops, images), { kind: "simple" });
    if (kind === "simple") return simple();

    let globe;
    try {
        const canvas = newCanvas();
        globe = Object.assign(createWebglGlobe(canvas, stops, images), { kind: "webgl", lost: false });
        canvas.addEventListener("webglcontextlost", () => { globe.lost = true; });
        return globe;
    } catch {
        return simple();
    }
}
