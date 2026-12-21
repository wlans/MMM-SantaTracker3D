/** Geometry and camera shared by the WebGL globe and the plain canvas globe */
import * as THREE from "three";

const RAD = Math.PI / 180;
export const STEPS = 12; // points per hop
export const TRAIL = 90; // points in the bright part of the trail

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

/** Santa's whole path as [x, y, z, x, y, z, ...] */
export function pathPoints(stops) {
    const path = [];
    for (let i = 0; i < stops.length - 1; i++) {
        for (let s = 0; s < STEPS; s++) path.push(...hop(stops[i], stops[i + 1], s / STEPS).toArray());
    }
    path.push(...toVector(stops.at(-1).lat, stops.at(-1).lng, 1.008).toArray());
    return path;
}

/** Real sun position, so night falls where it is really night */
export function sunAt(time) {
    const date = new Date(time);
    return toVector(-23.4, (12 - date.getUTCHours() - date.getUTCMinutes() / 60) * 15);
}

export function santaPoints(stops, leg, t) {
    const from = stops[Math.max(0, leg)];
    const to = stops[Math.min(stops.length - 1, Math.max(0, leg) + 1)];
    return { santa: hop(from, to, t), ahead: hop(from, to, Math.min(1, t + 0.05)) };
}

/** A camera that glides after Santa, or towards a given view */
export function createCamera() {
    const camera = new THREE.PerspectiveCamera(28, 1, 0.1, 20);
    const view = { lat: 48, lng: 150 };
    return {
        camera,
        view,
        glide(target, santa, ease) {
            const place = toLatLng(santa);
            const goal = target || { lat: place.lat * 0.62 + 8, lng: place.lng + 6 };
            view.lat += (goal.lat - view.lat) * ease;
            view.lng += ((((goal.lng - view.lng) % 360) + 540) % 360 - 180) * ease;
        },
        aim() {
            camera.position.copy(toVector(view.lat, view.lng, 4.85));
            camera.lookAt(0, 0, 0);
            camera.updateMatrixWorld();
        },
        /** Screen position of a point, and whether it is on the near side */
        project(point, size) {
            const facing = point.clone().normalize().dot(camera.position.clone().sub(point).normalize());
            const p = point.clone().project(camera);
            return { x: (p.x + 1) / 2 * size, y: (1 - p.y) / 2 * size, visible: facing > 0.03 };
        }
    };
}
