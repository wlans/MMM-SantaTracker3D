const test = require("node:test");
const assert = require("node:assert/strict");
const rows = require("../route.json");

const load = () => import("../src/journey.js");
const HOUR = 3600000;
const towns = [
    { name: "Denver", lat: 39.74, lng: -104.99 },
    { name: "London", lat: 51.5, lng: -0.12 },
    { name: "Sydney", lat: -33.87, lng: 151.21 },
    { name: "Suva", lat: -18.14, lng: 178.44 }
];

function checkOrder({ stops }) {
    for (let i = 1; i < stops.length; i++) {
        assert.ok(stops[i].arrival > stops[i - 1].departure, `${stops[i].city} overlaps ${stops[i - 1].city}`);
        assert.ok(stops[i].presents >= stops[i - 1].presents);
    }
}

test("every town gets a stop of the right length, takeoff and landing never move", async () => {
    const { planJourney } = await load();
    const plain = planJourney(rows, { year: 2026 });
    checkOrder(plain);
    assert.equal(plain.home, null);
    for (const town of towns) {
        const plan = planJourney(rows, { year: 2026, town, visitMinutes: 3 });
        checkOrder(plan);
        assert.equal(plan.home.departure - plan.home.arrival, 3 * 60000);
        assert.equal(plan.takeoff, plain.takeoff);
        assert.equal(plan.landing, plain.landing);
        assert.equal(plan.stops.at(-1).presents, plain.stops.at(-1).presents);
    }
});

test("arrivalTime is met to the minute for every hour he is flying", async () => {
    const { planJourney } = await load();
    let usable = 0;
    for (const town of towns) {
        for (let hour = 0; hour < 24; hour++) {
            const arrivalTime = `${String(hour).padStart(2, "0")}:30`;
            const plan = planJourney(rows, { year: 2026, town, arrivalTime });
            if (plan.warning) continue;
            usable++;
            checkOrder(plan);
            const at = new Date(plan.home.arrival);
            assert.equal(at.getHours(), hour);
            assert.equal(at.getMinutes(), 30);
        }
    }
    assert.ok(usable >= 4 * 22);
});

test("a bad arrivalTime is reported and ignored", async () => {
    const { planJourney } = await load();
    const normal = planJourney(rows, { year: 2026, town: towns[0] });
    for (const arrivalTime of ["25:00", "late", "9pm"]) {
        const plan = planJourney(rows, { year: 2026, town: towns[0], arrivalTime });
        assert.match(plan.warning, /not usable/);
        assert.equal(plan.home.arrival, normal.home.arrival);
    }
});

test("presents only change while he is stopped", async () => {
    const { planJourney, santaAt } = await load();
    const plan = planJourney(rows, { year: 2026, town: towns[0], arrivalTime: "23:00" });
    let last = santaAt(plan, plan.takeoff);
    for (let time = plan.takeoff; time <= plan.landing; time += 5000) {
        const status = santaAt(plan, time);
        assert.ok(status.presents >= last.presents);
        if (status.phase === "flying") {
            assert.equal(status.presents, plan.stops[status.leg].presents);
            assert.ok(status.kmh >= 0 && Number.isFinite(status.kmh));
        } else {
            assert.equal(status.kmh, 0);
        }
        last = status;
    }
    assert.equal(santaAt(plan, plan.takeoff - 1).phase, "waiting");
    assert.equal(santaAt(plan, plan.landing + HOUR).phase, "landed");
    assert.equal(santaAt(plan, plan.landing).share, 1);
});

test("he speeds up, slows down, and the speed matches how far he moves", async () => {
    const { planJourney, santaAt } = await load();
    const plan = planJourney(rows, { year: 2026, town: towns[0], arrivalTime: "23:00" });
    for (let i = 0; i < plan.stops.length - 1; i++) {
        const start = plan.stops[i].departure;
        const flight = plan.stops[i + 1].arrival - start;
        const speeds = [0, 0.1, 0.3, 0.5, 0.7, 0.9, 0.999].map((t) => santaAt(plan, start + flight * t).kmh);
        assert.ok(speeds[0] < speeds[3] * 0.01 && speeds[6] < speeds[3] * 0.01);
        assert.ok(speeds[1] < speeds[2] && speeds[2] < speeds[3] && speeds[3] > speeds[4] && speeds[4] > speeds[5]);

        // Adding up speed over the flight gives the whole distance, and any part of it matches progress
        const steps = 1000;
        let total = 0;
        let half = 0;
        for (let s = 0; s < steps; s++) {
            total += santaAt(plan, start + flight * (s + 0.5) / steps).kmh;
            if (s === 299) half = total;
        }
        assert.ok(Math.abs(half / total - santaAt(plan, start + flight * 0.3).progress) < 0.001);
        assert.ok(Math.abs(total / steps - speeds[3] / 1.5) < speeds[3] * 0.001);
    }
});

test("messages follow the visit", async () => {
    const { planJourney, santaAt, messageAt } = await load();
    const plan = planJourney(rows, { year: 2026, town: towns[0], arrivalTime: "23:00" });
    const at = (offset) => messageAt(plan, santaAt(plan, plan.home.arrival + offset), plan.home.arrival + offset, 45);
    assert.equal(at(-10 * HOUR), "far");
    assert.equal(at(-5 * HOUR), "evening");
    assert.equal(at(-1 * HOUR), "soon");
    assert.equal(at(-0.5 * HOUR), "close");
    assert.equal(at(1000), "here");
    assert.equal(at(4 * 60000), "visited");
    assert.equal(messageAt(plan, santaAt(plan, plan.landing), plan.landing, 45), "landed");
});

test("the checklist is checked off between the chosen times on the evening before takeoff", async () => {
    const { planChecklist, planJourney } = await load();
    const { takeoff } = planJourney(rows, { year: 2026 });
    const names = ["a", "b", "c", "d", "e", "f", "g"];
    const { start, jobs } = planChecklist(names, takeoff);
    assert.equal(new Date(start).getHours(), 15);
    assert.deepEqual(jobs.map(({ job }) => job), names);
    assert.deepEqual(jobs.slice(0, 5).map(({ due }) => new Date(due).getHours()), [16, 17, 18, 19, 20]);
    assert.ok(takeoff - jobs[4].due <= 24 * HOUR);
    assert.equal(jobs[5].due, Math.max(jobs[4].due + 5 * 60000, takeoff - HOUR));
    assert.equal(jobs[6].due, takeoff - 5 * 60000);

    const custom = planChecklist(names, takeoff, "09:30", "18:00");
    assert.equal(custom.jobs[4].due - custom.start, 8.5 * HOUR);
    assert.equal(planChecklist(names, takeoff, "nope", "99:00").start, start);

    const mixed = planChecklist(["a", { job: "early", hours: 72 }], takeoff);
    assert.equal(mixed.jobs[0].job, "early");
    assert.equal(planChecklist([], takeoff).jobs.length, 0);
});
