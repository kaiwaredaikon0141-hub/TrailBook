import RoadHistoryPanel from "../ui/RoadHistoryPanel.js";
import {
    ROAD_HISTORY_RADIUS, compareRoadHistoryEntries, nearestRoadMatch, roadHistoryEntry
} from "../services/RoadHistoryMatch.js";

const MOBILE_QUERY = "(max-width: 768px), (max-height: 500px) and (pointer: coarse)";
const BATCH_SIZE = 8;
const CANCELLED = Symbol("cancelled");
const yieldToUI = () => new Promise(resolve => setTimeout(resolve, 0));

/** An explicit desktop picking mode. At most one GPX load is in flight per controller. */
export default class RoadHistoryCoordinator {
    constructor({ eventBus, mapView, displayState, catalog, loader, host, isBusy = () => false,
        leaflet = globalThis.L, mobileMedia = globalThis.matchMedia?.(MOBILE_QUERY),
        view = new RoadHistoryPanel(), yieldTask = yieldToUI }) {
        Object.assign(this, { eventBus, mapView, displayState, catalog, loader, host,
            isBusy, leaflet, mobileMedia, view, yieldTask });
        this.active = false;
        this.available = false;
        this.request = null;
        this.running = false;
        host.attachRoadHistory(view.element);
        view.onToggle = () => this.toggle();
        view.onSelect = path => {
            // Select through the existing viewer path; leave its display checkbox alone.
            const id = this.catalog.libraryIdentity;
            if (this.active && id && this.catalog.has(id, path)) {
                this.eventBus.emit("gpx:selection-requested", { path, source: "search" });
            }
        };
        for (const name of ["library:source-changed", "library:provisional-state-changed",
            "library:track-history-invalidated"]) {
            eventBus.on(name, () => this.refresh());
        }
        eventBus.on("map:clear-requested", () => this.clear());
        mobileMedia?.addEventListener?.("change", () => this.refresh());
        this.refresh();
    }

    refresh() {
        const id = this.catalog.libraryIdentity;
        this.available = Boolean(!this.mobileMedia?.matches && this.mapView.map &&
            id && this.catalog.entries(id).some(entry => entry.actualFileHandle));
        this.host.setRoadHistoryVisible(this.available);
        this.clear();
    }

    clear() {
        this.active = false;
        this.request = null;
        this.marker?.remove();
        this.marker = null;
        this.mapView.setRoadHistoryPickHandler(null);
        this.view.setActive(false);
        this.view.setMessage("");
        this.view.setEntries([]);
    }

    toggle() {
        if (this.active) {
            this.clear();
            return false;
        }
        if (!this.available || this.mobileMedia?.matches) return false;
        if (this.isBusy()) {
            this.view.setMessage("Trackの編集やLibraryの更新を終えてから検索してください。");
            return false;
        }
        this.active = true;
        this.view.setActive(true);
        this.view.setMessage("調べたい道を地図上でクリックしてください。");
        this.mapView.setRoadHistoryPickHandler(point => this.pick(point));
        return true;
    }

    pick(point) {
        if (!this.active || this.mobileMedia?.matches ||
            !Number.isFinite(point?.lat) || !Number.isFinite(point.lng) ||
            Math.abs(point.lat) > 90) return false;
        if (this.isBusy()) {
            this.view.setMessage("Trackの編集やLibraryの更新を終えてから検索してください。");
            return true;
        }
        const lat = point.lat;
        const lng = ((point.lng + 180) % 360 + 360) % 360 - 180;
        const identity = this.catalog.libraryIdentity;
        if (!identity) return false;
        this.view.setEntries([]);
        this.view.setMessage("近くを走ったTrackを検索中…");
        this.marker?.remove();
        this.marker = this.leaflet.circleMarker(point, {
            radius: 7, color: "#271659", weight: 2, fillColor: "#c4b5fd",
            fillOpacity: 0.95, interactive: false
        }).addTo(this.mapView.map);
        this.request = { identity, generation: this.displayState.getLibraryGeneration(), point: { lat, lng } };
        if (!this.running) void this.#drain();
        return true;
    }

    async #drain() {
        this.running = true;
        try {
            while (this.request) {
                const job = this.request;
                await this.#search(job);
                if (this.request === job) this.request = null;
            }
        } finally {
            this.running = false;
        }
    }

    async #search(job) {
        const check = () => {
            if (this.request !== job || !this.active || this.mobileMedia?.matches ||
                this.isBusy() || this.catalog.libraryIdentity !== job.identity ||
                this.displayState.getLibraryGeneration() !== job.generation) throw CANCELLED;
        };
        try {
            const paths = this.catalog.paths(job.identity);
            const matches = [];
            let skipped = 0;
            for (const [index, path] of paths.entries()) {
                if (index % BATCH_SIZE === 0) {
                    this.view.setMessage(`近くを走ったTrackを検索中… ${index} / ${paths.length} 件を確認`);
                    await this.yieldTask();
                    check();
                }
                let bundle;
                try {
                    bundle = await this.loader.loadForHistory(path);
                } catch {
                    // Unreadable sources must not prevent the rest of the search.
                }
                check();
                if (!bundle?.result) {
                    skipped += 1;
                    continue;
                }
                const matched = nearestRoadMatch(bundle.result, job.point);
                if (matched) matches.push(roadHistoryEntry(path, matched, bundle.summary));
            }
            check();
            matches.sort(compareRoadHistoryEntries);
            this.view.setEntries(matches);
            const message = skipped && skipped === paths.length ? "検索できるTrackを読み込めませんでした。" : matches.length
                ? `付近の走行履歴：${matches.length}件（約${ROAD_HISTORY_RADIUS} m以内）`
                : `約${ROAD_HISTORY_RADIUS} m以内に該当するTrackはありません。`;
            this.view.setMessage(message + (skipped ? ` 読み込めなかった${skipped}件は検索外です。` : ""));
        } catch (error) {
            if (this.request === job) this.view.setMessage(error === CANCELLED
                ? "検索を中止しました。地図をクリックして再検索できます。"
                : "走行履歴を検索できませんでした。");
        }
    }
}
