const ENDPOINT = "https://routing.openstreetmap.de/routed-car/route/v1/driving/";

export function validateRoutePoints(points) {
    if (!Array.isArray(points) || points.length < 2 || points.some(point =>
        !Number.isFinite(point.lat) || !Number.isFinite(point.lng) ||
        Math.abs(point.lat) > 90 || Math.abs(point.lng) > 180)) {
        throw new Error("有効な地点を2つ以上指定してください。");
    }
    return points.map(({ lat, lng }) => ({ lat, lng }));
}

/** Explicit, rate-limited car routing. No startup requests or paid fallback. */
export default class TrackRouteService {
    constructor({ fetchFunction = globalThis.fetch, now = () => Date.now() } = {}) {
        this.fetch = (...args) => fetchFunction(...args);
        this.now = now;
        this.lastRequest = -Infinity;
        this.active = false;
    }

    async calculate(points, { signal } = {}) {
        const waypoints = validateRoutePoints(points);
        signal?.throwIfAborted();
        if (waypoints.length > 25) throw new Error("経由点は25地点までです。");
        if (this.active || this.now() - this.lastRequest < 1100) {
            throw new Error("少し待ってから再度計算してください。");
        }
        this.active = true;
        this.lastRequest = this.now();
        const controller = new AbortController();
        const abort = () => controller.abort(signal.reason);
        signal?.addEventListener("abort", abort, { once: true });
        const timeout = setTimeout(() => controller.abort(), 20000);
        try {
            const coordinates = waypoints.map(point => `${point.lng},${point.lat}`).join(";");
            const response = await this.fetch(
                `${ENDPOINT}${coordinates}?overview=full&geometries=geojson&steps=false`,
                { signal: controller.signal, referrerPolicy: "strict-origin-when-cross-origin" }
            );
            if (!response.ok) throw new Error(`経路検索エラー: HTTP ${response.status}`);
            const data = await response.json();
            const route = data.routes?.[0];
            if (data.code !== "Ok" || route?.geometry?.type !== "LineString") {
                throw new Error("指定した地点間の道路経路が見つかりません。");
            }
            return validateRoutePoints(route.geometry.coordinates.map(([lng, lat]) => ({ lat, lng })));
        } finally {
            clearTimeout(timeout);
            signal?.removeEventListener("abort", abort);
            this.active = false;
        }
    }
}
