const DATA_ROOT = new URL("../../data/municipalities/n03-2026/", import.meta.url);
const CELL = 0.125;
const METERS_PER_DEGREE = 111195;
const SAMPLE_METERS = 150;
const MAX_EDGE_METERS = 5000;
const FETCH_BATCH = 4;

const valid = p => Number.isFinite(p?.longitude) && Math.abs(p.longitude) <= 180 &&
    Number.isFinite(p.latitude) && Math.abs(p.latitude) <= 90;
const key = (x, y) => `${x}:${y}`;
const cell = value => Math.floor(value / CELL);
const contains = (box, x, y) => x >= box[0] && x <= box[2] && y >= box[1] && y <= box[3];
const overlaps = (a, b) => a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];
const emptyBounds = () => [Infinity, Infinity, -Infinity, -Infinity];

function extend(box, x, y) {
    box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y);
    box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], y);
}

export function trackBounds(segments) {
    const box = emptyBounds();
    for (const { points } of segments) {
        for (const p of points) if (valid(p)) extend(box, p.longitude, p.latitude);
    }
    return box;
}

function inRing(x, y, ring) {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [xi, yi] = ring[i], [xj, yj] = ring[j];
        if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
}

function inPolygon(x, y, polygon) {
    if (!contains(polygon.bounds, x, y) || !inRing(x, y, polygon.rings[0])) return false;
    for (let i = 1; i < polygon.rings.length; i += 1) {
        if (inRing(x, y, polygon.rings[i])) return false;
    }
    return true;
}

export async function fetchBoundaryFile(url, fetchAsset = globalThis.fetch) {
    const response = await fetchAsset(url);
    if (!response.ok) throw new Error(`Boundary data HTTP ${response.status}`);
    if (!url.pathname.endsWith(".gz")) return response.json();
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) {
        // If a server sets Content-Encoding, the browser may already have decoded it.
        return JSON.parse(new TextDecoder().decode(bytes));
    }
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
    return new Response(stream).json();
}

/** Indexes only the required prefectures, and keeps immutable GPX input untouched. */
export default class MunicipalityDensityService {
    constructor({ loadFile = name => fetchBoundaryFile(new URL(name, DATA_ROOT)) } = {}) {
        this.loadFile = loadFile;
        this.files = new Map();
        this.features = new Map();
        this.grid = new Map();
    }

    async prepare(bounds, checkpoint = async () => {}) {
        const index = await this.load("index.json", data => {
            if (!Array.isArray(data?.prefectures) || !data.prefectures.length ||
                !data.prefectures.every(item => typeof item.id === "string" && /^\d{2}$/.test(item.id) &&
                    item.bounds?.length === 4 && item.bounds.every(Number.isFinite))) {
                throw new Error("Invalid boundary index");
            }
            return data.prefectures;
        });
        await checkpoint();
        const required = index.filter(item => bounds.some(box => overlaps(box, item.bounds)));
        let failed = 0;
        for (let i = 0; i < required.length; i += FETCH_BATCH) {
            const batch = await Promise.allSettled(required.slice(i, i + FETCH_BATCH).map(({ id }) =>
                this.load(`${id}.json.gz`, data => this.addFeatures(data))));
            failed += batch.filter(result => result.status === "rejected").length;
            await checkpoint();
        }
        return failed;
    }

    load(name, decode) {
        if (!this.files.has(name)) {
            this.files.set(name, Promise.resolve().then(() => this.loadFile(name)).then(decode).catch(error => {
                this.files.delete(name);
                throw error;
            }));
        }
        return this.files.get(name);
    }

    addFeatures(data) {
        if (!Array.isArray(data?.features) || !data.features.length) throw new Error("Invalid boundary data");
        const features = data.features;
        // Validate before publishing to the index so a failed request can be retried.
        if (!features.every(feature => feature?.properties?.code &&
            ["Polygon", "MultiPolygon"].includes(feature.geometry?.type) &&
            Array.isArray(feature.geometry.coordinates))) throw new Error("Invalid municipality feature");
        for (const feature of features) {
            const { code } = feature.properties;
            this.features.set(code, feature);
            const { type, coordinates } = feature.geometry;
            for (const rings of type === "Polygon" ? [coordinates] : coordinates) {
                const bounds = emptyBounds();
                for (const [x, y] of rings[0]) extend(bounds, x, y);
                const polygon = { bounds, rings, code };
                for (let x = cell(bounds[0]); x <= cell(bounds[2]); x += 1) {
                    for (let y = cell(bounds[1]); y <= cell(bounds[3]); y += 1) {
                        const id = key(x, y);
                        if (!this.grid.has(id)) this.grid.set(id, []);
                        this.grid.get(id).push(polygon);
                    }
                }
            }
        }
    }

    locate(x, y, previous, accept = null) {
        if (previous && (!accept || accept(previous.code)) && inPolygon(x, y, previous)) return previous;
        return this.grid.get(key(cell(x), cell(y)))?.find(polygon =>
            (!accept || accept(polygon.code)) && inPolygon(x, y, polygon)) ?? null;
    }

    async measure(segments, checkpoint = async () => {}) {
        const totals = new Map();
        let edges = 0;
        for (const { points } of segments) {
            let previous = null, polygon = null;
            for (const point of points) {
                if ((edges++ & 2047) === 0) await checkpoint();
                if (!valid(point)) {
                    previous = polygon = null;
                    continue;
                }
                if (previous) {
                    const dx = point.longitude - previous.longitude;
                    const dy = point.latitude - previous.latitude;
                    const latitude = (previous.latitude + point.latitude) / 2;
                    const length = METERS_PER_DEGREE * Math.hypot(dy, dx * Math.cos(latitude * Math.PI / 180));
                    if (length > 0 && length <= MAX_EDGE_METERS) {
                        const steps = Math.ceil(length / SAMPLE_METERS);
                        for (let i = 0; i < steps; i += 1) {
                            const t = (i + 0.5) / steps;
                            polygon = this.locate(previous.longitude + dx * t, previous.latitude + dy * t, polygon);
                            if (polygon) totals.set(polygon.code, (totals.get(polygon.code) ?? 0) + length / steps);
                        }
                    }
                }
                previous = point;
            }
        }
        return totals;
    }
}
