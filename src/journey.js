/**
 * Where Santa is and what he is doing. Pure functions, no browser needed.
 * Times are timestamps in milliseconds.
 */
const RAD = Math.PI / 180;
const MINUTE = 60000;
const HOUR = 60 * MINUTE;
const EARTH_RADIUS_KM = 6371;

/** Angle between two places, in radians (haversine) */
function angleBetween(a, b) {
    const h = Math.sin((b.lat - a.lat) * RAD / 2) ** 2
        + Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.sin((b.lng - a.lng) * RAD / 2) ** 2;
    return 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}

function inYear(time, year) {
    const d = new Date(time);
    return Date.UTC(year, d.getUTCMonth(), d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds());
}

/** Add the family's town to the route, at the point where Santa passes closest */
function addTown(stops, town) {
    const gap = (stop) => angleBetween(stop, town);

    // Already (almost) on the route: use that stop
    const nearest = stops.slice(1, -1).reduce((a, b) => (gap(b) < gap(a) ? b : a));
    if (gap(nearest) < 0.004) { // about 15 miles
        nearest.city = town.name;
        nearest.lat = town.lat;
        nearest.lng = town.lng;
        return nearest;
    }

    let best = 1;
    let shortest = Infinity;
    for (let i = 1; i < stops.length - 2; i++) {
        const detour = gap(stops[i]) + gap(stops[i + 1]) - angleBetween(stops[i], stops[i + 1]);
        if (detour < shortest) {
            shortest = detour;
            best = i;
        }
    }
    const before = stops[best];
    const after = stops[best + 1];
    const passing = before.departure + (after.arrival - before.departure) * gap(before) / (gap(before) + gap(after));
    const stop = {
        city: town.name, lat: town.lat, lng: town.lng,
        arrival: passing, departure: passing,
        presents: before.presents + Math.round((after.presents - before.presents) * 0.1)
    };
    stops.splice(best + 1, 0, stop);
    return stop;
}

/**
 * Find the wanted "HH:MM" (on this computer's clock) during the journey.
 * @returns {number|null} null when it isn't a time at which Santa is flying
 */
function findArrival(arrivalTime, takeoff, landing) {
    const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(String(arrivalTime).trim());
    if (!match) return null;
    for (let day = 0; day <= 2; day++) {
        const d = new Date(takeoff);
        const time = new Date(d.getFullYear(), d.getMonth(), d.getDate() + day, Number(match[1]), Number(match[2])).getTime();
        if (time >= takeoff + HOUR && time <= landing - HOUR) return time;
    }
    return null;
}

/**
 * Work out the whole journey for one year.
 * @param {Array} rows - [city, lat, lng, arrival, departure, presents] from route.json
 * @param {object} options - year, town ({name, lat, lng} or null), arrivalTime ("HH:MM" or null), visitMinutes
 * @returns {object} stops, home (the town's stop or null), takeoff, landing, warning (text or null)
 */
export function planJourney(rows, { year, town = null, arrivalTime = null, visitMinutes = 3 }) {
    const stops = rows.map(([city, lat, lng, arrival, departure, presents]) => {
        const start = inYear(arrival, year);
        return { city, lat, lng, arrival: start, departure: Math.max(start, inYear(departure, year)), presents };
    }).sort((a, b) => a.arrival - b.arrival);
    const takeoff = stops[0].departure;
    const landing = stops.at(-1).arrival;
    let warning = null;
    let home = null;

    if (town) {
        home = addTown(stops, town);
        const { arrival: oldArrival, departure: oldDeparture } = home;
        let arrival = oldArrival;
        if (arrivalTime) {
            const wanted = findArrival(arrivalTime, takeoff, landing);
            if (wanted === null) {
                warning = `arrivalTime "${arrivalTime}" is not usable. Use "HH:MM", at least an hour after takeoff and before landing.`;
            } else {
                arrival = wanted;
            }
        }
        const visit = Number(visitMinutes) > 0 ? Number(visitMinutes) : 3;
        const departure = Math.min(arrival + visit * MINUTE, landing - 30 * MINUTE);

        // Takeoff and landing stay fixed. Stretch or squeeze the stops on each side of the visit to fit.
        const move = (time) => (time <= oldArrival
            ? takeoff + (time - takeoff) * (arrival - takeoff) / (oldArrival - takeoff)
            : departure + (time - oldDeparture) * (landing - departure) / (landing - oldDeparture));
        for (const stop of stops) {
            if (stop === home) continue;
            stop.arrival = move(stop.arrival);
            stop.departure = Math.max(stop.arrival, move(stop.departure));
        }
        home.arrival = arrival;
        home.departure = departure;
    }

    return { stops, home, takeoff, landing, warning };
}

/**
 * What Santa is doing at a given time.
 * @returns {object} phase ("waiting", "delivering", "flying" or "landed"), leg (index
 *   of the last stop, -1 before takeoff), progress (0..1 towards the next stop),
 *   presents delivered, kmh, share of the trip done (0..1)
 */
export function santaAt({ stops, takeoff, landing }, time) {
    if (time < takeoff) return { phase: "waiting", leg: -1, progress: 0, presents: 0, kmh: 0, share: 0 };

    let left = 0;
    let right = stops.length - 1;
    while (left < right) {
        const middle = Math.ceil((left + right) / 2);
        if (stops[middle].arrival <= time) left = middle; else right = middle - 1;
    }
    const stop = stops[left];
    const next = stops[left + 1];
    const result = { phase: "landed", leg: left, progress: 0, presents: stop.presents, kmh: 0, share: Math.min(1, (time - takeoff) / (landing - takeoff)) };
    if (!next) return result;

    if (time < stop.departure) {
        // Presents are only handed out here, while he is stopped
        const before = left > 0 ? stops[left - 1].presents : 0;
        const done = (time - stop.arrival) / (stop.departure - stop.arrival);
        return { ...result, phase: "delivering", presents: Math.floor(before + (stop.presents - before) * done) };
    }
    // Speed up after takeoff, slow down before the next stop. The speed shown is
    // the slope of the same curve, so it always matches how he moves on the globe.
    const flight = next.arrival - stop.departure;
    const t = (time - stop.departure) / flight;
    const average = angleBetween(stop, next) * EARTH_RADIUS_KM / (flight / HOUR);
    return {
        ...result,
        phase: "flying",
        progress: t * t * (3 - 2 * t),
        kmh: average * 6 * t * (1 - t)
    };
}

/**
 * When each checklist job is finished: evenly spread between two times of day
 * (this computer's clock) on the last evening before takeoff, while children
 * are awake to see it. The last two are left for the final hour before takeoff.
 * A job can also say how many hours before takeoff it is done.
 * @param {Array<string|object>} checklist - "job" or { job, hours }
 * @param {string} from - "HH:MM" when the first job begins
 * @param {string} until - "HH:MM" when the last evening job is done
 * @returns {object} start (when the first job begins) and jobs [{ job, due }] in order
 */
export function planChecklist(checklist, takeoff, from = "15:00", until = "20:00") {
    const clock = (text, fallback) => {
        const match = /^(\d{1,2}):(\d{2})$/.exec(text);
        return match && match[1] < 24 && match[2] < 60 ? [Number(match[1]), Number(match[2])] : fallback;
    };
    const lastBefore = (time, [hour, minute]) => {
        const date = new Date(time);
        date.setHours(hour, minute, 0, 0);
        if (date.getTime() >= time) date.setDate(date.getDate() - 1);
        return date.getTime();
    };
    const end = lastBefore(takeoff, clock(until, [20, 0]));
    const start = lastBefore(end, clock(from, [15, 0]));

    const items = checklist.map((item) => (typeof item === "string" ? { job: item } : item));
    const isFixed = (item) => Number.isFinite(item.hours);
    const spread = items.filter((item) => !isFixed(item));
    const evening = Math.max(0, spread.length - 2);
    const dueAt = (index) => {
        if (index < evening) return start + (end - start) * (index + 1) / evening;
        return index === spread.length - 1 ? takeoff - 5 * MINUTE : Math.max(end + 5 * MINUTE, takeoff - HOUR);
    };
    const jobs = items.map((item) => ({
        job: item.job,
        due: isFixed(item) ? takeoff - item.hours * HOUR : dueAt(spread.indexOf(item))
    })).sort((a, b) => a.due - b.due);
    return { start: spread.length ? start : -Infinity, jobs };
}

/** Which of the configured messages to show */
export function messageAt({ home }, status, time, closeMinutes) {
    if (status.phase === "landed") return "landed";
    if (!home) return "noTown";
    const wait = home.arrival - time;
    if (wait <= 0) return time < home.departure ? "here" : "visited";
    if (wait < closeMinutes * MINUTE) return "close";
    if (wait < 3 * HOUR) return "soon";
    return wait < 8 * HOUR ? "evening" : "far";
}
