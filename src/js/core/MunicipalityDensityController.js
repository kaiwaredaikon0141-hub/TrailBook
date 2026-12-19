import MunicipalityDensityService, { trackBounds } from "../services/MunicipalityDensityService.js";

const MOBILE_QUERY = "(max-width: 768px), (max-height: 500px) and (pointer: coarse)";
const PANE = "municipalityDensityPane";
const CANCELLED = Symbol("cancelled");
const formatDistance = new Intl.NumberFormat("ja-JP", { maximumFractionDigits: 1 });
const STEPS = [
    [0, "#fcd34d", 0.25, "10 km未満"],
    [10, "#f59e0b", 0.34, "10–50 km"],
    [50, "#ea580c", 0.43, "50–200 km"],
    [200, "#b91c1c", 0.53, "200–1,000 km"],
    [1000, "#7f1d1d", 0.64, "1,000 km以上"]
];

export function municipalityDensityStyle(meters) {
    const [, color, fillOpacity] = STEPS.findLast(([km]) => meters >= km * 1000) ?? STEPS[0];
    return { color, fillColor: color, opacity: 0.8, fillOpacity, weight: 1, interactive: false };
}

/** Aggregates only the current Track presentation; never reads or writes original GPX files. */
export default class MunicipalityDensityController {
    constructor({ mapView, eventBus, service = new MunicipalityDensityService(),
        leaflet = globalThis.L, mobileMedia = globalThis.matchMedia?.(MOBILE_QUERY),
        yieldTask = () => new Promise(resolve => setTimeout(resolve, 0)) }) {
        Object.assign(this, { mapView, eventBus, service, leaflet, mobileMedia, yieldTask });
        this.revision = 0;
        this.boundsCache = new WeakMap();
        this.totalsCache = new WeakMap();
        this.element = document.createElement("section");
        this.element.className = "municipality-density";
        this.element.innerHTML = `
            <label><input type="checkbox"> 市町村別の走行密度</label>
            <div class="municipality-density-details" hidden>
                <p class="municipality-density-status" role="status"></p>
                <p>表示中のTrackの累計走行距離（概算）</p>
                <ul class="municipality-density-legend"></ul>
                <a href="https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-N03-2026.html"
                   target="_blank" rel="noopener noreferrer">境界：国土数値情報（2026年・加工）</a>
            </div>`;
        this.input = this.element.querySelector("input");
        this.details = this.element.querySelector(".municipality-density-details");
        this.status = this.element.querySelector(".municipality-density-status");
        const legend = this.element.querySelector(".municipality-density-legend");
        for (const [, color, , label] of STEPS) {
            const item = document.createElement("li");
            const swatch = document.createElement("span");
            swatch.style.backgroundColor = color;
            swatch.setAttribute("aria-hidden", "true");
            item.append(swatch, label);
            legend.append(item);
        }
    }

    attach(container) {
        container?.append(this.element);
        this.input.addEventListener("change", () => {
            if (!this.enabled()) this.clear();
            else {
                this.details.hidden = false;
                this.schedule();
            }
        });
        this.eventBus.on("map:track-presentation-changed", () => this.schedule());
        this.eventBus.on("library:source-changed", () => this.clear());
        this.mobileMedia?.addEventListener?.("change", () => this.syncLayout());
        this.syncLayout();
    }

    syncLayout() {
        const mobile = Boolean(this.mobileMedia?.matches);
        this.input.disabled = this.element.hidden = mobile;
        if (mobile) this.clear();
    }

    enabled() {
        return this.input.checked && !this.mobileMedia?.matches;
    }

    clear() {
        this.revision += 1;
        clearTimeout(this.timer);
        this.input.checked = false;
        this.details.hidden = true;
        this.status.textContent = "";
        this.removeOverlay();
    }

    schedule() {
        if (!this.enabled()) return;
        const revision = ++this.revision;
        clearTimeout(this.timer);
        this.stopHover?.();
        this.status.textContent = "表示中のTrackを集計中…";
        this.timer = setTimeout(() => void this.update(revision), 120);
    }

    async update(revision) {
        const current = () => this.enabled() && this.revision === revision;
        let lastYield = performance.now();
        const checkpoint = async () => {
            if (performance.now() - lastYield >= 12) {
                await this.yieldTask();
                lastYield = performance.now();
            }
            if (!current()) throw CANCELLED;
        };
        try {
            await checkpoint();
            const tracks = this.mapView.getVisibleTrackSegments();
            if (!tracks.length) {
                this.removeOverlay();
                this.status.textContent = "表示中のTrackがありません。";
                return;
            }
            const bounds = [];
            for (const segments of tracks) {
                if (!this.boundsCache.has(segments)) this.boundsCache.set(segments, trackBounds(segments));
                bounds.push(this.boundsCache.get(segments));
                await checkpoint();
            }
            const failed = await this.service.prepare(bounds, checkpoint);
            const totals = new Map();
            for (const segments of tracks) {
                let distances = this.totalsCache.get(segments);
                if (!distances) {
                    distances = await this.service.measure(segments, checkpoint);
                    if (!failed) this.totalsCache.set(segments, distances);
                }
                for (const [code, meters] of distances) {
                    totals.set(code, (totals.get(code) ?? 0) + meters);
                }
                await checkpoint();
            }
            this.render(totals);
            this.status.textContent = (totals.size ? `${totals.size} 市町村を表示` : "集計できる走行区間がありません。") +
                (failed ? `（境界を読み込めなかった ${failed} 都道府県は集計外。再度オンにすると再試行します）` : "");
        } catch (error) {
            if (current() && error !== CANCELLED) {
                this.removeOverlay();
                this.status.textContent = "市町村別の集計ができませんでした。通信を確認して再度オンにしてください。";
            }
        }
    }

    render(totals) {
        this.overlay?.remove();
        this.overlay = null;
        if (!totals.size) {
            this.removeOverlay();
            return;
        }
        const map = this.mapView.map;
        if (!map) return;
        const pane = map.getPane(PANE) ?? map.createPane(PANE);
        pane.style.zIndex = "350";
        pane.style.pointerEvents = "none";
        this.renderer ??= this.leaflet.canvas({ pane: PANE });
        this.overlay = this.leaflet.geoJSON(
            [...totals.keys()].map(code => this.service.features.get(code)), {
                pane: PANE, renderer: this.renderer, interactive: false,
                style: feature => municipalityDensityStyle(totals.get(feature.properties.code))
            }
        ).addTo(map);
        this.attachHover(map, totals);
    }

    attachHover(map, totals) {
        this.stopHover?.();
        const container = map.getContainer();
        const accepts = code => totals.has(code);
        let frame = null, latest = null, polygon = null, tooltip = null;
        const hide = () => {
            if (frame !== null) cancelAnimationFrame(frame);
            frame = latest = polygon = null;
            tooltip?.remove();
        };
        const update = () => {
            frame = null;
            const position = map.mouseEventToLatLng(latest);
            const lng = map.wrapLatLng(position).lng;
            const previousCode = polygon?.code;
            polygon = this.service.locate(lng, position.lat, polygon, accepts);
            const feature = polygon && this.service.features.get(polygon.code);
            if (!feature) {
                tooltip?.remove();
                return;
            }
            tooltip ??= this.leaflet.tooltip({
                direction: "top", offset: [0, -8], interactive: false, className: "municipality-density-tooltip"
            });
            if (previousCode !== polygon.code) {
                const content = document.createElement("div");
                const name = document.createElement("strong");
                name.textContent = [feature.properties.prefecture, feature.properties.name].filter(Boolean).join(" ");
                const meters = totals.get(polygon.code);
                const distance = meters >= 1000
                    ? `${formatDistance.format(meters / 1000)} km` : `${formatDistance.format(Math.round(meters))} m`;
                content.append(name, document.createElement("br"), `累計走行距離：約 ${distance}`);
                tooltip.setContent(content);
            }
            tooltip.setLatLng(position);
            if (!map.hasLayer(tooltip)) tooltip.addTo(map);
        };
        const move = event => {
            if (event.pointerType !== "mouse" || event.buttons || event.target.closest?.(".leaflet-control")) {
                hide();
                return;
            }
            latest = event;
            frame ??= requestAnimationFrame(update);
        };
        this.stopHover = () => {
            hide();
            container.removeEventListener("pointermove", move);
            container.removeEventListener("pointerleave", hide);
            map.off("movestart", hide);
            map.off("unload", this.stopHover);
            this.stopHover = null;
        };
        container.addEventListener("pointermove", move, { passive: true });
        container.addEventListener("pointerleave", hide);
        map.on("movestart", hide);
        map.on("unload", this.stopHover);
    }

    removeOverlay() {
        this.stopHover?.();
        this.overlay?.remove();
        this.renderer?.remove();
        this.overlay = this.renderer = null;
    }
}
