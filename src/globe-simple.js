/**
 * The same globe drawn on a plain canvas by the processor, for screens without
 * WebGL. MagicMirror's own window has the graphics chip turned off by default.
 * It looks the same but is a little softer, and redraws a few times per second.
 */
import { createCamera, pathPoints, santaPoints, sunAt, toVector, STEPS, TRAIL } from "./globe-basics.js";

const MAX_PIXELS = 380; // width of the drawing, stretched to fit
const REDRAW_EVERY = 150; // milliseconds
const DISTANCE = 4.85;

// The colors are mixed in linear light, like the WebGL version does
const TO_LINEAR = new Float32Array(256).map((_, i) => {
    const c = i / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
});
const TO_SCREEN = new Uint8ClampedArray(1025).map((_, i) => {
    const c = i / 1024;
    return 255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);
});
const screen = (c) => TO_SCREEN[c <= 0 ? 0 : c >= 1 ? 1024 : (c * 1024) | 0];
const smooth = (low, high, x) => {
    const t = Math.min(1, Math.max(0, (x - low) / (high - low)));
    return t * t * (3 - 2 * t);
};

function loadPixels(url, done) {
    const image = new Image();
    image.onload = () => {
        const canvas = document.createElement("canvas");
        canvas.width = 1024;
        canvas.height = 512;
        const context = canvas.getContext("2d", { willReadFrequently: true });
        context.drawImage(image, 0, 0, 1024, 512);
        done(context.getImageData(0, 0, 1024, 512).data);
    };
    image.src = url;
}

export function createSimpleGlobe(canvas, stops, images) {
    const context = canvas.getContext("2d");
    const { camera, view, glide, aim, project } = createCamera();
    let day = null;
    let night = null;
    loadPixels(images.day, (pixels) => { day = pixels; });
    loadPixels(images.night, (pixels) => { night = pixels; });

    const flat = pathPoints(stops);
    const path = [];
    for (let i = 0; i < flat.length; i += 3) path.push(toVector(0, 0).fromArray(flat, i));
    const dots = stops.map((stop) => toVector(stop.lat, stop.lng, 1.006));

    // Where each pixel's line of sight meets the globe, as seen by the camera
    const surface = document.createElement("canvas");
    const surfaceContext = surface.getContext("2d");
    let size = 0;
    let picture;
    let hits;
    function resize() {
        if (canvas.clientWidth === size) return;
        size = canvas.clientWidth;
        const ratio = Math.min(2, window.devicePixelRatio);
        canvas.width = canvas.height = Math.round(size * ratio);
        const n = surface.width = surface.height = Math.max(1, Math.min(MAX_PIXELS, canvas.width));
        picture = surfaceContext.createImageData(n, n);
        const slope = Math.tan(14 * Math.PI / 180);
        const found = [];
        for (let y = 0; y < n; y++) {
            for (let x = 0; x < n; x++) {
                const dx = ((x + 0.5) / n * 2 - 1) * slope;
                const dy = (1 - (y + 0.5) / n * 2) * slope;
                const a = dx * dx + dy * dy + 1;
                const inside = DISTANCE * DISTANCE - a * (DISTANCE * DISTANCE - 1);
                if (inside <= 0) continue;
                const s = (DISTANCE - Math.sqrt(inside)) / a;
                const px = dx * s;
                const py = dy * s;
                const pz = DISTANCE - s;
                // How squarely we look at this spot, for the blue rim
                const facing = (DISTANCE * pz - 1) / Math.hypot(px, py, DISTANCE - pz);
                found.push((y * n + x) * 4, px, py, pz, (1 - Math.min(1, Math.max(0, facing))) ** 3);
            }
        }
        hits = new Float32Array(found);
    }

    function paintEarth(f) {
        const m = camera.matrixWorld.elements;
        const sun = sunAt(f.time);
        const out = picture.data;
        for (let i = 0; i < hits.length; i += 5) {
            const px = hits[i + 1];
            const py = hits[i + 2];
            const pz = hits[i + 3];
            const rim = hits[i + 4];
            const x = m[0] * px + m[4] * py + m[8] * pz;
            const y = m[1] * px + m[5] * py + m[9] * pz;
            const z = m[2] * px + m[6] * py + m[10] * pz;

            const u = Math.atan2(z, -x) / (2 * Math.PI) + 1;
            const lat = Math.asin(y > 1 ? 1 : y < -1 ? -1 : y);
            const row = Math.min(511, ((0.5 - lat / Math.PI) * 512) | 0);
            const t = (row * 1024 + (((u % 1) * 1024) | 0)) * 4;
            const dr = TO_LINEAR[day[t]];
            const dg = TO_LINEAR[day[t + 1]];
            const db = TO_LINEAR[day[t + 2]];
            const nr = TO_LINEAR[night[t]];

            const s = x * sun.x + y * sun.y + z * sun.z;
            const lit = smooth(-0.12, 0.3, s);
            const light = 0.55 + 0.7 * Math.max(s, 0);
            const sea = smooth(0.02, 0.12, db - dr);
            const lamps = smooth(0.03, 0.3, nr) * 4;
            let r = dr * (0.34 - 0.14 * sea) + nr * lamps;
            let g = dg * (0.42 - 0.12 * sea) + TO_LINEAR[night[t + 1]] * 0.76 * lamps;
            let b = db * (0.6 - 0.18 * sea) + TO_LINEAR[night[t + 2]] * 0.45 * lamps;
            r += (dr * light - r) * lit;
            g += (dg * light - g) * lit;
            b += (db * light - b) * lit;

            if (y > 0.82 && y < 0.98 && lit < 1) {
                const a = Math.atan2(z, x);
                const wave = Math.sin(a * 3 + f.clock * 0.1) * 2.4 + Math.sin(a * 7 - f.clock * 0.17) * 1.2;
                const band = Math.exp(-(((lat * 57.2958 - 67 - wave) / 2.6) ** 2));
                const rays = 0.6 + 0.4 * Math.sin(a * 60 + Math.sin(a * 9 + f.clock * 0.3) * 4);
                const glow = band * rays * f.aurora * (1 - lit) * 0.7;
                r += 0.05 * glow;
                g += 0.62 * glow;
                b += 0.34 * glow;
            }
            const edge = rim * (0.35 + 0.65 * lit);
            const p = hits[i];
            out[p] = screen(r + 0.16 * edge);
            out[p + 1] = screen(g + 0.42 * edge);
            out[p + 2] = screen(b + 0.85 * edge);
            out[p + 3] = 255;
        }
        surfaceContext.putImageData(picture, 0, 0);
    }

    function line(points, from, to, width, colorAt) {
        context.lineWidth = width;
        for (let i = from; i < to; i++) {
            const a = points[i];
            const b = points[i + 1];
            if (!a.visible || !b.visible) continue;
            context.strokeStyle = colorAt(i);
            context.beginPath();
            context.moveTo(a.x, a.y);
            context.lineTo(b.x, b.y);
            context.stroke();
        }
    }

    function draw(f, santa) {
        const scale = canvas.width / size;
        context.setTransform(scale, 0, 0, scale, 0, 0);
        context.clearRect(0, 0, size, size);

        const middle = size / 2;
        const radius = middle / Math.tan(14 * Math.PI / 180) / Math.sqrt(DISTANCE * DISTANCE - 1);
        const air = context.createRadialGradient(middle, middle, radius * 0.97, middle, middle, middle);
        air.addColorStop(0, "rgba(70, 135, 255, 0.75)");
        air.addColorStop(0.35, "rgba(50, 110, 240, 0.25)");
        air.addColorStop(1, "rgba(40, 90, 220, 0)");
        context.fillStyle = air;
        context.fillRect(0, 0, size, size);

        if (day && night) {
            paintEarth(f);
            context.imageSmoothingQuality = "high";
            context.drawImage(surface, 0, 0, size, size);
        } else {
            context.fillStyle = "#07142e";
            context.beginPath();
            context.arc(middle, middle, radius, 0, 2 * Math.PI);
            context.fill();
        }

        const progress = f.leg < 0 ? 0 : f.leg + f.t;
        const last = Math.floor(progress * STEPS);
        context.lineCap = "round";
        if (progress > 0) {
            const flown = path.slice(0, last + 1).map((point) => project(point, size));
            line(flown, 0, last, 1.1, () => "rgba(228, 188, 118, 0.5)");
            const trail = [...flown.slice(Math.max(0, last - TRAIL)), project(santa, size)];
            line(trail, 0, trail.length - 1, 3, (i) => {
                const heat = ((i + 1) / trail.length) ** 1.6;
                return `rgb(${122 + 133 * heat}, ${74 + 152 * heat}, ${18 + 150 * heat})`;
            });
        }
        dots.forEach((dot, i) => {
            const point = project(dot, size);
            if (!point.visible) return;
            const done = i <= f.leg;
            context.fillStyle = done ? "#ffeecb" : "rgba(225, 236, 255, 0.4)";
            context.beginPath();
            context.arc(point.x, point.y, done ? 1.8 : 1.1, 0, 2 * Math.PI);
            context.fill();
        });
    }

    let drawn = -Infinity;
    return {
        project: (point) => project(point, size),
        view,
        dispose() {},
        /** Same as the WebGL globe's render */
        render(f) {
            const { santa, ahead } = santaPoints(stops, f.leg, f.t);
            glide(f.target, santa, f.ease);
            const now = performance.now();
            if (now - drawn >= REDRAW_EVERY || canvas.clientWidth !== size) {
                resize();
                if (size > 0) {
                    aim();
                    draw(f, santa);
                }
                // Leave the processor free at least two thirds of the time
                drawn = performance.now() + Math.max(0, (performance.now() - now) * 3 - REDRAW_EVERY);
            }
            return { santa: project(santa, size), ahead: project(ahead, size) };
        }
    };
}
