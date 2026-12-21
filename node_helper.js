/**
 * Looks up a town's coordinates, so they don't have to be in the config.
 * Each town is looked up once and remembered in town-cache.json.
 * Also remembers when a test run began, so refreshing the page doesn't restart it.
 */
const NodeHelper = require("node_helper");
const fs = require("fs");
const path = require("path");

const CACHE_FILE = path.join(__dirname, "town-cache.json");

module.exports = NodeHelper.create({
    start: function () {
        this.lookups = new Map();
        this.testRuns = new Map();
    },

    socketNotificationReceived: async function (notification, payload) {
        if (notification === "GET_TEST_CLOCK") {
            const { identifier } = payload;
            if (!this.testRuns.has(identifier)) this.testRuns.set(identifier, Date.now());
            this.sendSocketNotification("TEST_CLOCK", { identifier, elapsed: Date.now() - this.testRuns.get(identifier) });
            return;
        }
        if (notification !== "FIND_TOWN") return;
        const { town } = payload;
        // Several screens or instances may ask at the same time: share one lookup
        if (!this.lookups.has(town)) this.lookups.set(town, this.findTown(town));
        try {
            this.sendSocketNotification("TOWN_FOUND", { town, ...(await this.lookups.get(town)) });
        } catch (error) {
            this.lookups.delete(town);
            console.error(`${this.name}: could not look up "${town}": ${error.message}`);
            this.sendSocketNotification("TOWN_NOT_FOUND", { town, error: error.message });
        }
    },

    readCache: function () {
        try {
            return JSON.parse(fs.readFileSync(CACHE_FILE, "utf8"));
        } catch {
            return {};
        }
    },

    findTown: async function (town) {
        const cached = this.readCache()[town];
        if (cached) return cached;

        const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q=${encodeURIComponent(town)}`;
        const response = await fetch(url, {
            headers: { "User-Agent": "MMM-SantaTracker3D (MagicMirror module)" },
            signal: AbortSignal.timeout(15000)
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const [place] = await response.json();
        if (!place) throw new Error("no such place");

        const found = { lat: Number(place.lat), lon: Number(place.lon) };
        try {
            fs.writeFileSync(CACHE_FILE, JSON.stringify({ ...this.readCache(), [town]: found }, null, 2));
        } catch (error) {
            console.warn(`${this.name}: could not save town-cache.json: ${error.message}`);
        }
        return found;
    }
});
