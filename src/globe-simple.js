/**
 * The same globe drawn on a plain canvas by the processor, for screens without
 * WebGL. MagicMirror's own window has the graphics chip turned off by default.
 *
 * To keep it smooth on a Raspberry Pi, the light on the map is worked out ahead
 * of time, a strip at a time, so drawing the globe is only looking up colors.
 */
import { createCamera, pathPoints, santaPoints, sunAt, toVector, STEPS, TRAIL } from "./globe-basics.js";

const DETAIL = [380, 300, 230]; // width of the earth drawing, stretched to fit; lower when it is slow
const SLOW = 28; // milliseconds per drawing before going down a step
const MAP_WIDTH = 1024;
const MAP_HEIGHT = 512;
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
        canvas.width = MAP_WIDTH;
        canvas.height = MAP_HEIGHT;
        const context = canvas.getContext("2d", { willReadFrequently: true });
        context.drawImage(image, 0, 0, MAP_WIDTH, MAP_HEIGHT);
        done(context.getImageData(0, 0, MAP_WIDTH, MAP_HEIGHT).data);
    };
    image.src = url;
}

/** The world map with the current daylight, city lights and aurora on it */
function createLitMap(day, night) {
    const count = MAP_WIDTH * MAP_HEIGHT;
    const colors = new Uint32Array(count); // blue, green, red, and how sunlit it is on top
    const dark = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
        const r = TO_LINEAR[day[i * 4]];
        const g = TO_LINEAR[day[i * 4 + 1]];
        const b = TO_LINEAR[day[i * 4 + 2]];
        const lamp = TO_LINEAR[night[i * 4]];
        const sea = smooth(0.02, 0.12, b - r);
        const lamps = smooth(0.03, 0.3, lamp) * 4;
        dark[i * 3] = r * (0.34 - 0.14 * sea) + lamp * lamps;
        dark[i * 3 + 1] = g * (0.42 - 0.12 * sea) + TO_LINEAR[night[i * 4 + 1]] * 0.76 * lamps;
        dark[i * 3 + 2] = b * (0.6 - 0.18 * sea) + TO_LINEAR[night[i * 4 + 2]] * 0.45 * lamps;
    }
    const angles = new Float32Array(MAP_WIDTH).map((_, x) => (x + 0.5) / MAP_WIDTH * 2 * Math.PI);
    const sines = angles.map(Math.sin);
    const cosines = angles.map(Math.cos);

    function lightRow(row, sun, f) {
        const lat = (0.5 - (row + 0.5) / MAP_HEIGHT) * Math.PI;
        const y = Math.sin(lat);
        const around = Math.cos(lat);
        const degrees = lat * 57.2958;
        const aurora = degrees > 55 && degrees < 79;
        for (let column = 0; column < MAP_WIDTH; column++) {
            const i = row * MAP_WIDTH + column;
            const s = (sines[column] * sun.z - cosines[column] * sun.x) * around + y * sun.y;
            const lit = smooth(-0.12, 0.3, s);
            let r = dark[i * 3];
            let g = dark[i * 3 + 1];
            let b = dark[i * 3 + 2];
            if (lit > 0) {
                const light = 0.55 + 0.7 * Math.max(s, 0);
                r += (TO_LINEAR[day[i * 4]] * light - r) * lit;
                g += (TO_LINEAR[day[i * 4 + 1]] * light - g) * lit;
                b += (TO_LINEAR[day[i * 4 + 2]] * light - b) * lit;
            }
            if (aurora && lit < 1) {
                const a = Math.PI - angles[column];
                const wave = Math.sin(a * 3 + f.clock * 0.1) * 2.4 + Math.sin(a * 7 - f.clock * 0.17) * 1.2;
                const band = Math.exp(-(((degrees - 67 - wave) / 2.6) ** 2));
                const rays = 0.6 + 0.4 * Math.sin(a * 60 + Math.sin(a * 9 + f.clock * 0.3) * 4);
                const glow = band * rays * f.aurora * (1 - lit) * 0.7;
                r += 0.05 * glow;
                g += 0.62 * glow;
                b += 0.34 * glow;
            }
            colors[i] = ((lit * 255) << 24) | (screen(b) << 16) | (screen(g) << 8) | screen(r);
        }
    }

    let next = 0;
    let before = null;
    return {
        colors,
        /** Relight a strip of the map: a small one normally, all of it when the sun jumped */
        update(f) {
            const sun = sunAt(f.time);
            const moved = before ? sun.angleTo(before) * 57.2958 : 180;
            before = sun;
            const rows = Math.min(MAP_HEIGHT, Math.ceil(24 + moved * 400));
            for (let i = 0; i < rows; i++) {
                lightRow(next, sun, f);
                next = (next + 1) % MAP_HEIGHT;
            }
        }
    };
}

// Which row of the map a height on the globe is in
const ROWS = new Uint32Array(8193).map((_, i) => Math.min(MAP_HEIGHT - 1, ((0.5 - Math.asin(i / 4096 - 1) / Math.PI) * MAP_HEIGHT) | 0) * MAP_WIDTH);

/** Math.atan2 to within 0.001 degrees, but quicker */
function angleOf(y, x) {
    const ax = Math.abs(x);
    const ay = Math.abs(y);
    const q = ax > ay ? ay / ax : ax / (ay || 1);
    const s = q * q;
    let a = q * (0.999866 + s * (-0.3302995 + s * (0.180141 + s * (-0.085133 + s * 0.0208351))));
    if (ay >= ax) a = Math.PI / 2 - a;
    if (x < 0) a = Math.PI - a;
    return y < 0 ? -a : a;
}

export function createSimpleGlobe(canvas, stops, images) {
    const context = canvas.getContext("2d");
    const { camera, view, glide, aim, project } = createCamera();
    let map = null;
    let day = null;
    let night = null;
    const loaded = () => { if (day && night) map = createLitMap(day, night); };
    loadPixels(images.day, (pixels) => { day = pixels; loaded(); });
    loadPixels(images.night, (pixels) => { night = pixels; loaded(); });

    const path = new Float32Array(pathPoints(stops));
    const dots = new Float32Array(stops.flatMap((stop) => toVector(stop.lat, stop.lng, 1.006).toArray()));

    const surface = document.createElement("canvas");
    const surfaceContext = surface.getContext("2d");
    const air = document.createElement("canvas"); // the blue glow, drawn once
    let size = 0;
    let detail = 0;
    let picture;
    let pixels;
    let hits;

    /** Where each pixel's line of sight meets the globe, as seen by the camera */
    function measure() {
        const n = surface.width = surface.height = Math.max(1, Math.min(DETAIL[detail], canvas.width));
        picture = surfaceContext.createImageData(n, n);
        pixels = new Uint32Array(picture.data.buffer);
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
                found.push(y * n + x, px, py, pz, (1 - Math.min(1, Math.max(0, facing))) ** 3);
            }
        }
        hits = new Float32Array(found);
    }

    function resize() {
        if (canvas.clientWidth === size) return;
        size = canvas.clientWidth;
        canvas.width = canvas.height = Math.min(900, Math.round(size * Math.min(2, window.devicePixelRatio)));
        measure();

        const n = air.width = air.height = canvas.width;
        const glow = air.getContext("2d");
        const middle = n / 2;
        const radius = middle / Math.tan(14 * Math.PI / 180) / Math.sqrt(DISTANCE * DISTANCE - 1);
        const gradient = glow.createRadialGradient(middle, middle, radius * 0.97, middle, middle, middle);
        gradient.addColorStop(0, "rgba(70, 135, 255, 0.75)");
        gradient.addColorStop(0.35, "rgba(50, 110, 240, 0.25)");
        gradient.addColorStop(1, "rgba(40, 90, 220, 0)");
        glow.fillStyle = gradient;
        glow.fillRect(0, 0, n, n);
        glow.fillStyle = "#07142e";
        glow.beginPath();
        glow.arc(middle, middle, radius, 0, 2 * Math.PI);
        glow.fill();
    }

    function paintEarth() {
        const m = camera.matrixWorld.elements;
        const { colors } = map;
        const turn = MAP_WIDTH / (2 * Math.PI);
        for (let i = 0; i < hits.length; i += 5) {
            const px = hits[i + 1];
            const py = hits[i + 2];
            const pz = hits[i + 3];
            const x = m[0] * px + m[4] * py + m[8] * pz;
            const y = m[1] * px + m[5] * py + m[9] * pz;
            const z = m[2] * px + m[6] * py + m[10] * pz;

            // Blend the two nearest colors sideways, so a slow turn doesn't flicker
            const across = angleOf(z, -x) * turn + 2 * MAP_WIDTH - 0.5;
            const column = across | 0;
            const blend = ((across - column) * 128) | 0;
            const row = ROWS[((y + 1) * 4096) | 0];
            const a = colors[row + (column & (MAP_WIDTH - 1))];
            const b = colors[row + ((column + 1) & (MAP_WIDTH - 1))];
            const redBlue = (((a & 0xff00ff) * (128 - blend) + (b & 0xff00ff) * blend) >> 7) & 0xff00ff;
            const green = (((a >> 8 & 0xff) * (128 - blend) + (b >> 8 & 0xff) * blend) >> 7) & 0xff;

            const rim = hits[i + 4];
            if (rim < 0.004) {
                pixels[hits[i]] = 0xff000000 | redBlue | (green << 8);
                continue;
            }
            const edge = rim * (0.35 + 0.00255 * (a >>> 24));
            pixels[hits[i]] = 0xff000000
                | (screen(TO_LINEAR[redBlue >> 16] + 0.85 * edge) << 16)
                | (screen(TO_LINEAR[green] + 0.42 * edge) << 8)
                | screen(TO_LINEAR[redBlue & 0xff] + 0.16 * edge);
        }
        surfaceContext.putImageData(picture, 0, 0);
    }

    // Quick version of project() for the many points of the path and stops
    const spot = { x: 0, y: 0, visible: false };
    const matrix = camera.matrixWorldInverse.clone();
    function locate(x, y, z) {
        const m = matrix.elements;
        const w = m[3] * x + m[7] * y + m[11] * z + m[15];
        spot.x = ((m[0] * x + m[4] * y + m[8] * z + m[12]) / w + 1) / 2 * size;
        spot.y = (1 - (m[1] * x + m[5] * y + m[9] * z + m[13]) / w) / 2 * size;
        const { position } = camera;
        spot.visible = x * position.x + y * position.y + z * position.z - (x * x + y * y + z * z) > 0.14;
        return spot;
    }

    /** One stroke through the path points from..to, then on to Santa if he is given */
    function strokePath(from, to, santa) {
        context.beginPath();
        let drawing = false;
        let lastX = 0;
        let lastY = 0;
        const end = santa ? to + 1 : to;
        for (let i = from; i <= end; i++) {
            const p = i > to ? locate(santa.x, santa.y, santa.z) : locate(path[i * 3], path[i * 3 + 1], path[i * 3 + 2]);
            if (!p.visible) {
                drawing = false;
            } else if (!drawing) {
                context.moveTo(p.x, p.y);
                drawing = true;
                lastX = p.x;
                lastY = p.y;
            } else if (i === end || Math.abs(p.x - lastX) + Math.abs(p.y - lastY) > 1.5) {
                context.lineTo(p.x, p.y);
                lastX = p.x;
                lastY = p.y;
            }
        }
        context.stroke();
    }

    function drawDots(from, to, radius, color) {
        context.fillStyle = color;
        context.beginPath();
        for (let i = from; i < to; i++) {
            const p = locate(dots[i * 3], dots[i * 3 + 1], dots[i * 3 + 2]);
            if (!p.visible) continue;
            context.moveTo(p.x + radius, p.y);
            context.arc(p.x, p.y, radius, 0, 2 * Math.PI);
        }
        context.fill();
    }

    function draw(f, santa) {
        const scale = canvas.width / size;
        matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
        context.setTransform(scale, 0, 0, scale, 0, 0);
        context.clearRect(0, 0, size, size);
        context.drawImage(air, 0, 0, size, size);
        if (map) {
            map.update(f);
            paintEarth();
            context.drawImage(surface, 0, 0, size, size);
        }

        const progress = f.leg < 0 ? 0 : f.leg + f.t;
        const last = Math.floor(progress * STEPS);
        context.lineCap = context.lineJoin = "round";
        if (progress > 0) {
            context.lineWidth = 1.1;
            context.strokeStyle = "rgba(228, 188, 118, 0.6)";
            for (let i = 0; i < last; i += 240) strokePath(i, Math.min(last, i + 240));
            // The newest part gets brighter towards Santa
            const first = Math.max(0, last - TRAIL);
            context.lineWidth = 3;
            for (let i = first; i <= last; i += 5) {
                const end = Math.min(last, i + 5);
                const heat = ((end - first + 1) / (last - first + 1)) ** 1.6;
                context.strokeStyle = `rgb(${122 + 133 * heat}, ${74 + 152 * heat}, ${18 + 150 * heat})`;
                strokePath(i, end, end === last ? santa : null);
            }
        }
        drawDots(f.leg + 1, stops.length, 1.1, "rgba(225, 236, 255, 0.4)");
        drawDots(0, f.leg + 1, 1.8, "#ffeecb");
    }

    let result = null;
    let drawnAt = -Infinity;
    let restUntil = 0;
    let drawnView = { lat: 0, lng: 0 };
    let drawnLeg = null;
    let cost = 0;
    let timed = 0;

    /** Moving less than a quarter of a pixel is not worth a new drawing */
    function hasMoved(f, santa) {
        if (f.leg !== drawnLeg) return true;
        const turned = Math.hypot(view.lat - drawnView.lat, view.lng - drawnView.lng) * Math.PI / 180 * size * 0.42;
        const now = project(santa, size);
        return turned > 0.25 || Math.hypot(now.x - result.santa.x, now.y - result.santa.y) > 0.25;
    }

    return {
        project: (point) => project(point, size),
        view,
        dispose() {},
        /** Same as the WebGL globe's render. Between drawings everything stays put, so the sleigh and globe move together. */
        render(f) {
            const { santa, ahead } = santaPoints(stops, f.leg, f.t);
            glide(f.target, santa, f.ease);
            const start = performance.now();
            const resized = canvas.clientWidth !== size;
            if (result && !resized && (start < restUntil || (start - drawnAt < 1000 && !hasMoved(f, santa)))) return result;

            resize();
            aim();
            if (size > 0) draw(f, santa);
            result = { santa: project(santa, size), ahead: project(ahead, size) };
            drawnAt = start;
            drawnView = { ...view };
            drawnLeg = f.leg;

            // Leave the processor free at least half of the time, and draw less detail if it can't keep up
            const took = performance.now() - start;
            restUntil = start + took * 2;
            if (map && ++timed > 5) {
                cost = cost ? cost * 0.9 + took * 0.1 : took;
                if (timed > 25 && cost > SLOW && detail < DETAIL.length - 1) {
                    detail++;
                    measure();
                    cost = timed = 0;
                }
            }
            return result;
        }
    };
}
