import * as THREE from "three";
import { Line2 } from "three/addons/lines/Line2.js";
import { LineGeometry } from "three/addons/lines/LineGeometry.js";
import { LineMaterial } from "three/addons/lines/LineMaterial.js";

const RAD = Math.PI / 180;
const STEPS = 12; // points per hop
const TRAIL = 90; // points in the bright part of the trail

export function toVector(lat, lng, radius = 1) {
    const phi = (90 - lat) * RAD;
    const theta = (lng + 180) * RAD;
    return new THREE.Vector3(-radius * Math.sin(phi) * Math.cos(theta), radius * Math.cos(phi), radius * Math.sin(phi) * Math.sin(theta));
}

function toLatLng(v) {
    const n = v.clone().normalize();
    return { lat: Math.asin(n.y) / RAD, lng: Math.atan2(n.z, -n.x) / RAD - 180 };
}

/** Great-circle hop between two stops, lifted off the ground in the middle */
function hop(from, to, t) {
    const a = toVector(from.lat, from.lng);
    const b = toVector(to.lat, to.lng);
    const angle = a.angleTo(b);
    const point = angle < 1e-5 ? a : a.multiplyScalar(Math.sin((1 - t) * angle)).add(b.multiplyScalar(Math.sin(t * angle))).normalize();
    return point.multiplyScalar(1.008 + Math.sin(Math.PI * t) * Math.min(0.09, angle * 0.12));
}

/**
 * @param {HTMLCanvasElement} canvas
 * @param {Array<object>} stops - from planJourney
 * @param {object} images - URLs of the day and night textures
 */
export function createGlobe(canvas, stops, images) {
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    renderer.setClearColor(0x000000, 0);
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(28, 1, 0.1, 20);
    const loader = new THREE.TextureLoader();
    const texture = (url) => {
        const map = loader.load(url);
        map.colorSpace = THREE.SRGBColorSpace;
        map.anisotropy = 8;
        return map;
    };

    const earth = new THREE.ShaderMaterial({
        uniforms: {
            day: { value: texture(images.day) }, night: { value: texture(images.night) },
            sun: { value: new THREE.Vector3(1, 0, 0) }, aurora: { value: 1 }, time: { value: 0 }
        },
        vertexShader: `
            varying vec2 vUv; varying vec3 vN; varying vec3 vView;
            void main() {
                vUv = uv; vN = normalize(position);
                vView = normalize(cameraPosition - position);
                gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
            }`,
        fragmentShader: `
            uniform sampler2D day, night; uniform vec3 sun; uniform float aurora, time;
            varying vec2 vUv; varying vec3 vN; varying vec3 vView;
            void main() {
                vec3 d = texture2D(day, vUv).rgb;
                vec3 n = texture2D(night, vUv).rgb;
                float s = dot(vN, sun);
                float lit = smoothstep(-0.12, 0.3, s);
                float lamps = smoothstep(0.03, 0.3, n.r);
                float sea = smoothstep(0.02, 0.12, d.b - d.r);
                vec3 dark = d * mix(vec3(0.34, 0.42, 0.6), vec3(0.2, 0.3, 0.42), sea) + n * vec3(1.0, 0.76, 0.45) * lamps * 4.0;
                vec3 col = mix(dark, d * (0.55 + 0.7 * max(s, 0.0)), lit);
                float lat = asin(clamp(vN.y, -1.0, 1.0)) * 57.2958;
                float a = atan(vN.z, vN.x);
                float wave = sin(a * 3.0 + time * 0.10) * 2.4 + sin(a * 7.0 - time * 0.17) * 1.2;
                float band = exp(-pow((lat - 67.0 - wave) / 2.6, 2.0));
                float rays = 0.6 + 0.4 * sin(a * 60.0 + sin(a * 9.0 + time * 0.3) * 4.0);
                col += vec3(0.05, 0.62, 0.34) * band * rays * aurora * (1.0 - lit) * 0.7;
                float rim = pow(1.0 - max(dot(vN, vView), 0.0), 3.0);
                col += vec3(0.16, 0.42, 0.85) * rim * (0.35 + 0.65 * lit);
                gl_FragColor = vec4(col, 1.0);
                #include <colorspace_fragment>
            }`
    });
    scene.add(new THREE.Mesh(new THREE.SphereGeometry(1, 96, 64), earth));

    const air = new THREE.ShaderMaterial({
        side: THREE.BackSide, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
        vertexShader: `varying vec3 vN; varying vec3 vView;
            void main() { vN = normalize(position); vView = normalize(cameraPosition - position);
                gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
        fragmentShader: `varying vec3 vN; varying vec3 vView;
            void main() { float g = pow(clamp(-dot(vN, vView) * 1.75, 0.0, 1.0), 3.2);
                gl_FragColor = vec4(vec3(0.2, 0.48, 1.0) * g, g * 0.7); }`
    });
    scene.add(new THREE.Mesh(new THREE.SphereGeometry(1.16, 64, 48), air));

    // Every stop is a dot: faint while still to come, warm once visited
    const dots = new THREE.ShaderMaterial({
        uniforms: { reached: { value: -1 }, scale: { value: 1 } },
        transparent: true, depthWrite: false,
        vertexShader: `attribute float order; uniform float reached, scale; varying float vDone;
            void main() { vDone = step(order, reached);
                gl_PointSize = mix(2.2, 3.6, vDone) * scale;
                gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
        fragmentShader: `varying float vDone;
            void main() { float r = length(gl_PointCoord - 0.5); if (r > 0.5) discard;
                gl_FragColor = mix(vec4(0.75, 0.85, 1.0, 0.4), vec4(1.0, 0.86, 0.6, 1.0), vDone); }`
    });
    const dotGeometry = new THREE.BufferGeometry();
    dotGeometry.setAttribute("position", new THREE.Float32BufferAttribute(stops.flatMap((s) => toVector(s.lat, s.lng, 1.006).toArray()), 3));
    dotGeometry.setAttribute("order", new THREE.Float32BufferAttribute(stops.map((_, i) => i), 1));
    scene.add(new THREE.Points(dotGeometry, dots));

    const path = [];
    for (let i = 0; i < stops.length - 1; i++) {
        for (let s = 0; s < STEPS; s++) path.push(...hop(stops[i], stops[i + 1], s / STEPS).toArray());
    }
    path.push(...toVector(stops.at(-1).lat, stops.at(-1).lng, 1.008).toArray());

    const oldTrail = new Line2(new LineGeometry().setPositions(path), new LineMaterial({ color: 0xc8842e, linewidth: 1.1, transparent: true, opacity: 0.5 }));
    const trailMaterial = new LineMaterial({ vertexColors: true, linewidth: 3 });
    const newTrail = new Line2(new LineGeometry(), trailMaterial);
    newTrail.frustumCulled = oldTrail.frustumCulled = false;
    scene.add(oldTrail, newTrail);

    const cool = new THREE.Color(0x7a4a12);
    const hot = new THREE.Color(0xffe2a8);
    let drawn = -1;
    function setTrail(progress, santa) {
        // In real time Santa moves slowly, so most frames can keep the same trail
        if (Math.abs(progress - drawn) < 0.004) return;
        drawn = progress;
        const last = Math.floor(progress * STEPS);
        oldTrail.visible = last > 0;
        oldTrail.geometry.instanceCount = last;
        newTrail.visible = progress > 0;
        if (!newTrail.visible) return;
        const first = Math.max(0, last - TRAIL);
        const points = [...path.slice(first * 3, (last + 1) * 3), ...santa.toArray()];
        const count = points.length / 3;
        const colors = [];
        for (let i = 0; i < count; i++) {
            const heat = Math.pow(i / (count - 1), 1.6);
            colors.push(...cool.clone().lerp(hot, heat).toArray());
        }
        newTrail.geometry.dispose();
        newTrail.geometry = new LineGeometry().setPositions(points).setColors(colors);
    }

    let size = 0;
    function resize() {
        if (canvas.clientWidth === size) return;
        size = canvas.clientWidth;
        const ratio = Math.min(2, window.devicePixelRatio);
        renderer.setPixelRatio(ratio);
        renderer.setSize(size, size, false);
        dots.uniforms.scale.value = ratio;
    }

    const view = { lat: 48, lng: 150 };
    const santa = new THREE.Vector3();

    /** Screen position of a point, and whether it is on the near side */
    function project(point) {
        const facing = point.clone().normalize().dot(camera.position.clone().sub(point).normalize());
        const p = point.clone().project(camera);
        return { x: (p.x + 1) / 2 * size, y: (1 - p.y) / 2 * size, visible: facing > 0.03 };
    }

    return {
        project,
        view,
        dispose() {
            for (const map of [earth.uniforms.day.value, earth.uniforms.night.value]) map.dispose();
            renderer.dispose();
            renderer.forceContextLoss();
        },
        /**
         * @param {object} f - time (ms), leg (stop index), t (0..1 along the hop),
         *   target view, ease (0..1), aurora (0..1), clock (seconds, for shimmer)
         */
        render(f) {
            resize();
            const from = stops[Math.max(0, f.leg)];
            const to = stops[Math.min(stops.length - 1, Math.max(0, f.leg) + 1)];
            santa.copy(hop(from, to, f.t));
            dots.uniforms.reached.value = f.leg;
            setTrail(f.leg < 0 ? 0 : f.leg + f.t, santa);

            // Real sun position, so night falls where it is really night
            const date = new Date(f.time);
            const hours = date.getUTCHours() + date.getUTCMinutes() / 60;
            earth.uniforms.sun.value.copy(toVector(-23.4, (12 - hours) * 15));
            earth.uniforms.aurora.value = f.aurora;
            earth.uniforms.time.value = f.clock;

            const target = f.target || (() => { const p = toLatLng(santa); return { lat: p.lat * 0.62 + 8, lng: p.lng + 6 }; })();
            view.lat += (target.lat - view.lat) * f.ease;
            view.lng += ((((target.lng - view.lng) % 360) + 540) % 360 - 180) * f.ease;
            camera.position.copy(toVector(view.lat, view.lng, 4.85));
            camera.lookAt(0, 0, 0);
            camera.updateMatrixWorld();
            renderer.render(scene, camera);

            const ahead = hop(from, to, Math.min(1, f.t + 0.05));
            return { santa: project(santa), ahead: project(ahead) };
        }
    };
}
