/* global Module, Log, SantaTracker3D */

Module.register("MMM-SantaTracker3D", {
    requiresVersion: "2.15.0",

    defaults: {
        names: [], // who the messages are for, e.g. ["Holly", "Nick"]
        town: "", // e.g. "Denver, CO"
        lat: null, // leave out lat and lon to have the town looked up once
        lon: null,
        arrivalTime: null, // "HH:MM" on the mirror's clock, or null for when the route gets there
        visitMinutes: 3, // how long he stays in your town
        speedUnits: "mph", // "mph", "km/h" or "both"
        closeMinutes: 45, // when the "close" message takes over

        width: 800, // of the whole module in pixels: text and globe shrink and grow with it
        globe: "auto", // "auto", or "simple" to never use the graphics chip
        align: "center", // "left", "center" or "right"
        layout: "wide", // "wide": text beside the globe, "tall": text below it
        fps: 30,

        presentsPerCookie: 24,
        presentsPerMilk: 60,

        // Checked off between these times on the last evening before takeoff, with the last two in the final hour
        checklistStart: "15:00",
        checklistEnd: "20:00",
        checklist: [
            "Read 2 billion letters",
            "Check the list twice",
            "{names}: nice list",
            "Untangle the lights",
            "Try on the big pants",
            "Check the jet engine",
            "Bribe the reindeer with carrots",
            "Test Rudolph's nose",
            "One last bathroom break"
        ],

        // [small line, big line, note]. {names}, {town} and {hours} are filled in.
        messages: {},

        testMode: false, // pretend it is Christmas Eve and fast-forward through it, over and over
        testSpeed: 120, // how fast: 60 is a minute per second, 600 is ten minutes per second
        testStart: null // skip ahead to "takeoff", "arrival" or "landing", or to a time like "2026-12-24T22:00"
    },

    defaultMessages: {
        far: ["Santa reaches {town} in", "About {hours}", "He has a lot of stops to make first."],
        evening: ["Santa reaches {town} in", "About {hours}", "Time to put the cookies out."], // under 8 hours
        soon: ["Santa reaches {town} in", "About {hours}", "He only stops when everyone is asleep."], // under 3 hours
        close: ["Santa is near {town}", "Very close!", "{names}, into bed, eyes shut!"],
        here: ["{town}", "Santa is here!", "Shh... stay in bed, {names}."],
        visited: ["{town}", "Santa was here", "He came while you were sleeping. No peeking until morning, {names}!"],
        landed: ["Back at the North Pole", "Home safe", "Merry Christmas, {names}!"],
        noTown: ["It's Christmas Eve", "Santa is flying", "Keep an eye on the sky, {names}!"]
    },

    getScripts: function () {
        return [this.file("dist/santa-globe.js")];
    },

    getStyles: function () {
        return [this.file("MMM-SantaTracker3D.css")];
    },

    start: function () {
        this.messages = { ...this.defaultMessages, ...this.config.messages };
        this.names = [].concat(this.config.names || []).filter(Boolean);
        this.nameText = new Intl.ListFormat("en").format(this.names) || "everyone";
        this.town = null;
        this.rows = null;
        this.journey = null;
        this.globe = null;
        this.wrapper = null;
        this.frameRequest = null;

        this.testClock = null;
        this.testBegan = null; // when the test run began, kept by node_helper so a page refresh doesn't restart it
        if (this.config.testMode) this.sendSocketNotification("GET_TEST_CLOCK", { identifier: this.identifier });

        this.loadRoute();
        this.findTown();
    },

    loadRoute: async function () {
        try {
            const response = await fetch(this.file("route.json"));
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            this.rows = await response.json();
            this.refresh();
        } catch (error) {
            Log.error(`${this.name}: could not load route.json:`, error);
        }
    },

    findTown: function () {
        const { town, lat, lon } = this.config;
        const isSet = (value) => value !== null && value !== "" && Number.isFinite(Number(value));
        if (isSet(lat) && isSet(lon)) {
            this.town = { name: town || "your house", lat: Number(lat), lng: Number(lon) };
        } else if (town) {
            this.sendSocketNotification("FIND_TOWN", { town });
        }
    },

    socketNotificationReceived: function (notification, payload) {
        if (notification === "TEST_CLOCK") {
            if (payload.identifier !== this.identifier || this.testBegan !== null) return;
            this.testBegan = Date.now() - payload.elapsed;
            this.refresh();
            return;
        }
        if (payload.town !== this.config.town || this.town) return;
        if (notification === "TOWN_FOUND") {
            this.town = { name: payload.town, lat: payload.lat, lng: payload.lon };
            this.refresh();
        } else if (notification === "TOWN_NOT_FOUND") {
            Log.error(`${this.name}: could not find "${payload.town}" (${payload.error}). Set lat and lon in the config instead.`);
        }
    },

    notificationReceived: function (notification) {
        if (notification === "DOM_OBJECTS_CREATED") {
            this.domReady = true;
            this.refresh();
        }
    },

    suspend: function () {
        cancelAnimationFrame(this.frameRequest);
        this.frameRequest = null;
    },

    resume: function () {
        this.startDrawing();
    },

    now: function () {
        if (!this.testClock) return Date.now();
        // Wraps around, so the journey plays again after it ends
        const { start, length } = this.testClock;
        return start + ((Date.now() - this.testBegan) * this.testSpeed()) % length;
    },

    testSpeed: function () {
        return Number(this.config.testSpeed) > 0 ? Number(this.config.testSpeed) : 120;
    },

    /** The date in testStart, or null when it is one of the names */
    testDate: function () {
        if (!this.config.testMode || !this.config.testStart) return null;
        const time = new Date(this.config.testStart).getTime();
        return Number.isFinite(time) ? time : null;
    },

    /** Set the pretend clock's range: from the start of Christmas Eve, or about 15 seconds before the moment in testStart, to 15 seconds after landing */
    setTestClock: function () {
        const { takeoff, landing, home } = this.journey;
        const moments = { takeoff, landing, arrival: home ? home.arrival : takeoff };
        let start = this.testDate();
        if (start === null) {
            const { testStart } = this.config;
            if (testStart && moments[testStart]) {
                start = moments[testStart] - 15000 * this.testSpeed();
            } else {
                if (testStart) Log.error(`${this.name}: testStart "${testStart}" is not valid, starting on Christmas Eve`);
                start = new Date(takeoff).setHours(0, 0, 0, 0);
            }
        }
        this.testClock = { start, length: Math.max(landing, start) + 15000 * this.testSpeed() - start };
    },

    // ---- Page ----

    getDom: function () {
        if (this.wrapper) return this.wrapper;
        const wrapper = document.createElement("div");
        const { width, layout, align } = this.config;
        wrapper.className = `santa3d santa3d-${layout === "tall" ? "tall" : "wide"}`;
        if (align === "left" || align === "right") wrapper.classList.add(`santa3d-${align}`);
        // Laid out at one size, then scaled as a whole
        const designWidth = layout === "tall" ? 460 : 960;
        wrapper.style.width = `${designWidth}px`;
        wrapper.style.zoom = (parseFloat(width) > 0 ? parseFloat(width) : 800) / designWidth;
        wrapper.innerHTML = `
            <div class="stage">
                <div class="pin village" data-part="village"><span>Santa's Village</span></div>
                <div class="pin" data-part="home"><span data-part="homeName"></span></div>
                <p class="test" data-part="test" hidden></p>
                <img class="sleigh" data-part="sleigh" src="${this.file("images/sleigh.svg")}" alt="">
            </div>
            <div class="panel" data-part="preflight">
                <p class="lead">Santa takes off in</p>
                <p class="count" data-part="countdown"></p>
                <p data-part="takeoff"></p>
                <p class="checklist-title" data-part="checklistTitle"></p>
                <ul data-part="checklist"></ul>
            </div>
            <div class="panel" data-part="flight">
                <p class="lead" data-part="label"></p>
                <p class="count words" data-part="headline"></p>
                <p class="note" data-part="note"></p>
                <div class="facts">
                    <p class="where" data-part="where"></p>
                    <p data-part="next"></p>
                    <p class="stat"><span><i>🛷</i>Santa's speed</span><strong data-part="speed"></strong></p>
                    <p class="stat"><span><i>🎁</i>Presents delivered</span><strong data-part="presents"></strong></p>
                    <p class="stat"><span><i>🍪</i>Cookies eaten</span><strong data-part="cookies"></strong></p>
                    <p class="stat"><span><i>🥛</i>Glasses of milk</span><strong data-part="milk"></strong></p>
                    <p class="stat"><span><i>🌎</i>Trip complete</span><strong data-part="share"></strong></p>
                    <div class="track"><div data-part="bar"></div></div>
                </div>
            </div>`;
        this.parts = {};
        wrapper.querySelectorAll("[data-part]").forEach((element) => { this.parts[element.dataset.part] = element; });
        this.parts.preflight.hidden = true;
        this.parts.flight.hidden = true;
        this.wrapper = wrapper;
        return wrapper;
    },

    setText: function (part, text) {
        if (this.parts[part].textContent !== text) this.parts[part].textContent = text;
    },

    /** Only for our own markup: anything from the config goes through setText */
    setHtml: function (part, html) {
        const element = this.parts[part];
        if (element.dataset.html !== html) {
            element.dataset.html = html;
            element.innerHTML = html;
        }
    },

    fill: function (text, hours) {
        const values = {
            names: this.nameText,
            town: this.town ? this.town.name : "",
            hours: hours === 1 ? "1 hour" : `${hours} hours`
        };
        const filled = String(text).replace(/\{(names|town|hours)\}/g, (_, key) => values[key]);
        return filled.charAt(0).toUpperCase() + filled.slice(1);
    },

    // ---- Journey ----

    /** Plan the journey and draw the globe, once everything needed has arrived */
    refresh: function () {
        if (!this.domReady || !this.rows) return;
        if (this.config.testMode && this.testBegan === null) return;
        this.year = new Date(this.testDate() || Date.now()).getUTCFullYear();
        this.journey = SantaTracker3D.planJourney(this.rows, {
            year: this.year,
            town: this.town,
            arrivalTime: this.config.arrivalTime,
            visitMinutes: this.config.visitMinutes
        });
        if (this.config.testMode) this.setTestClock();
        this.parts.test.hidden = !this.config.testMode;
        if (this.journey.warning) Log.error(`${this.name}: ${this.journey.warning}`);

        if (this.globe) this.globe.dispose();
        this.globe = this.makeGlobe(this.config.globe);

        const village = this.journey.stops[0];
        this.villagePoint = SantaTracker3D.toVector(village.lat, village.lng, 1.006);
        this.homePoint = this.town ? SantaTracker3D.toVector(this.town.lat, this.town.lng, 1.006) : null;
        this.setText("homeName", this.town ? this.town.name : "");
        this.startDrawing();
    },

    makeGlobe: function (kind) {
        const globe = SantaTracker3D.createGlobe(this.wrapper.querySelector(".stage"), this.journey.stops, {
            day: this.file("images/earth-day.jpg"),
            night: this.file("images/earth-night.jpg")
        }, kind);
        this.wrapper.classList.toggle("santa3d-simple", globe.kind === "simple");
        Log.info(`${this.name}: drawing the globe ${globe.kind === "webgl" ? "with WebGL" : "without WebGL"}`);
        return globe;
    },

    startDrawing: function () {
        cancelAnimationFrame(this.frameRequest);
        if (!this.journey || this.hidden) return;
        const wait = 1000 / this.config.fps - 2;
        let previous = 0;
        const loop = (now) => {
            this.frameRequest = requestAnimationFrame(loop);
            if (now - previous < wait) return;
            const elapsed = Math.min(200, now - previous);
            previous = now;
            this.draw(now, elapsed);
        };
        this.frameRequest = requestAnimationFrame(loop);
    },

    draw: function (now, elapsed) {
        if (this.config.testMode) {
            const day = new Date(this.now()).toLocaleDateString("en", { month: "short", day: "numeric" });
            this.setText("test", `Test mode, ${this.testSpeed()}x speed: ${day}, ${this.clockTime(this.now())}`);
        }
        const time = this.now();
        if (!this.config.testMode && new Date(time).getUTCFullYear() !== this.year) {
            this.refresh();
            return;
        }
        const status = SantaTracker3D.santaAt(this.journey, time);
        const waiting = status.phase === "waiting";
        this.parts.preflight.hidden = !waiting;
        this.parts.flight.hidden = waiting;
        if (waiting) this.showPreflight(time); else this.showFlight(time, status);
        // The graphics chip can give up while running: carry on without it
        if (this.globe.lost) this.globe = this.makeGlobe("simple");

        const resting = waiting || status.phase === "landed";
        const points = this.globe.render({
            time,
            leg: status.leg,
            t: status.progress,
            target: resting ? { lat: 50, lng: this.globe.view.lng + 1.2 } : null,
            ease: 1 - Math.exp(-elapsed / 700),
            aurora: resting ? 1 : 0.5,
            clock: now / 1000
        });
        this.place("sleigh", points.santa, !resting);
        if (Math.abs(points.ahead.x - points.santa.x) > 0.3) {
            this.parts.sleigh.classList.toggle("east", points.ahead.x > points.santa.x);
        }
        this.place("village", this.globe.project(this.villagePoint), resting);
        if (this.homePoint) this.place("home", this.globe.project(this.homePoint), true);
    },

    place: function (part, point, shown) {
        const { style } = this.parts[part];
        style.translate = `${point.x}px ${point.y}px`;
        style.opacity = shown && point.visible ? 1 : 0;
    },

    // ---- Text ----

    clockTime: function (time) {
        const hour12 = typeof config !== "undefined" && config.timeFormat === 24 ? false : true;
        return new Date(time).toLocaleTimeString("en", { hour: "numeric", minute: "2-digit", hour12 });
    },

    dueText: function (due, time) {
        const far = due - time > 6 * 24 * 3600000;
        const day = new Date(due).toLocaleDateString("en", far ? { month: "short", day: "numeric" } : { weekday: "short" });
        return far ? day : `${day} ${this.clockTime(due)}`;
    },

    showPreflight: function (time) {
        const { takeoff } = this.journey;
        // Rounded up, so the last minute shows "1m"
        const minutes = Math.ceil((takeoff - time) / 60000);
        const pad = (n) => String(n).padStart(2, "0");
        const d = Math.floor(minutes / 1440);
        const h = Math.floor(minutes / 60) % 24;
        const m = minutes % 60;
        const unit = (n, u) => `<span>${n}<i>${u}</i></span>`;
        this.setHtml("countdown",
            (d ? unit(d, "d") : "") + (d || h ? unit(d ? pad(h) : h, "h") : "") + unit(d || h ? pad(m) : m, "m"));
        const date = new Date(takeoff).toLocaleDateString("en", { weekday: "long", month: "long", day: "numeric" });
        this.setText("takeoff", `${date}, ${this.clockTime(takeoff)}`);

        const { start, jobs } = SantaTracker3D.planChecklist(this.config.checklist, takeoff, this.config.checklistStart, this.config.checklistEnd);
        const started = time >= start;
        const next = jobs.findIndex(({ due }) => time < due);
        const current = next === -1 ? jobs.length : next;
        const left = jobs.length - current;
        this.setText("checklistTitle", !started ? `Santa's checklist starts ${this.dueText(start, time)}`
            : left ? `Santa's checklist, ${left} to go` : "All checked. Cleared for takeoff!");
        const key = `${this.year}/${started}/${current}/${Math.floor(time / 3600000)}`;
        if (key === this.checklistKey) return;
        this.checklistKey = key;
        this.parts.checklist.replaceChildren(...jobs.map(({ job, due }, i) => {
            const state = i < current ? "done" : started && i === current ? "doing" : "todo";
            const row = document.createElement("li");
            row.className = state;
            row.innerHTML = `<b>${state === "done" ? '<svg viewBox="0 0 20 20"><path d="M3.5 10.5l4.500 4.500L17 4.500"/></svg>' : ""}</b><span></span><em></em>`;
            row.querySelector("span").textContent = this.fill(job);
            row.querySelector("em").textContent = state === "done" ? "" : state === "doing" ? "Working on it" : this.dueText(due, time);
            return row;
        }));
    },

    showFlight: function (time, status) {
        const { stops, home } = this.journey;
        const stop = stops[status.leg];
        const next = stops[status.leg + 1];

        // Whole hours only, so the kids never see an exact arrival time
        const kind = SantaTracker3D.messageAt(this.journey, status, time, this.config.closeMinutes);
        const hours = home ? Math.max(1, Math.round((home.arrival - time) / 3600000)) : 0;
        const [label, headline, note] = this.messages[kind].map((text) => this.fill(text, hours));
        this.setText("label", label);
        this.setText("headline", headline);
        this.setText("note", note);
        this.parts.flight.classList.toggle("near", kind === "close" || kind === "here");

        this.setText("where", { delivering: "Delivering in ", flying: "Just left ", landed: "" }[status.phase] + stop.city);
        this.setText("next", next ? `Next stop: ${next.city}` : "The reindeer are asleep");
        const count = (n) => Math.floor(n).toLocaleString("en");
        this.setText("presents", count(status.presents));
        this.setText("cookies", count(status.presents / this.config.presentsPerCookie));
        this.setText("milk", count(status.presents / this.config.presentsPerMilk));
        this.setHtml("speed", { delivering: "Stopped for cookies", landed: "Parked" }[status.phase] || this.speedHtml(status.kmh));
        this.setText("share", `${Math.floor(status.share * 100)}%`);
        this.parts.bar.style.transform = `scaleX(${status.share})`;
    },

    speedHtml: function (kmh) {
        const show = (value, unit) => `${(Math.round(value / 10) * 10).toLocaleString("en")} ${unit}`;
        const mph = show(kmh / 1.609344, "mph");
        if (this.config.speedUnits === "both") return `${mph}<small>${show(kmh, "km/h")}</small>`;
        return this.config.speedUnits === "km/h" ? show(kmh, "km/h") : mph;
    }
});
