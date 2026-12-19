import { DATE_SOURCES } from "../models/TrackDiscoveryEntry.js";

export const ROAD_HISTORY_RADIUS = 35;
const METERS_PER_DEGREE = 111195;
const MAX_EDGE_SQUARED = 3000 ** 2;
const MAX_TIME_POINT_DISTANCE_SQUARED = 100 ** 2;

/** Distance to the actual GPX line, not just its recorded vertices. */
export function nearestRoadMatch(result, { lat, lng }) {
    const scale = METERS_PER_DEGREE * Math.max(0.01, Math.cos(lat * Math.PI / 180));
    const radius = ROAD_HISTORY_RADIUS;
    let minimum = radius ** 2, match = null;
    for (const track of result?.tracks ?? []) {
        for (const { points } of track.segments) {
            let previous = null, previousPoint = null;
            for (const point of points) {
                if (!Number.isFinite(point.latitude) || !Number.isFinite(point.longitude) ||
                    Math.abs(point.latitude) > 90 || Math.abs(point.longitude) > 180) {
                    previous = null;
                    continue;
                }
                let offset = point.longitude - lng;
                if (offset > 180) offset -= 360;
                if (offset < -180) offset += 360;
                const current = [offset * scale, (point.latitude - lat) * METERS_PER_DEGREE];
                if (previous) {
                    const [px, py] = previous, [x, y] = current;
                    if (Math.max(px, x) >= -radius && Math.min(px, x) <= radius &&
                        Math.max(py, y) >= -radius && Math.min(py, y) <= radius) {
                        const dx = x - px, dy = y - py;
                        const squaredLength = dx * dx + dy * dy;
                        // Do not treat jumps across gaps as driven sections.
                        if (squaredLength > 0 && squaredLength <= MAX_EDGE_SQUARED) {
                            const t = Math.max(0, Math.min(1, -(px * dx + py * dy) / squaredLength));
                            const distance = (px + t * dx) ** 2 + (py + t * dy) ** 2;
                            if (distance <= minimum) {
                                const left = px ** 2 + py ** 2, right = x ** 2 + y ** 2;
                                const nearbyPoint = left <= right ? previousPoint : point;
                                const date = Math.min(left, right) <= MAX_TIME_POINT_DISTANCE_SQUARED
                                    ? pointDate(nearbyPoint.time) : null;
                                if (!match || distance < minimum || (date && !match.date)) {
                                    minimum = distance;
                                    match = { distance: Math.sqrt(distance), date };
                                }
                            }
                        }
                    }
                }
                previous = current;
                previousPoint = point;
            }
        }
    }
    return match;
}

function pointDate(value) {
    const timestamp = typeof value === "number" ? value :
        typeof value === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d/.test(value)
            ? Date.parse(value) : NaN;
    const date = new Date(timestamp);
    return Number.isFinite(date.getTime()) ? date : null;
}

export function roadHistoryEntry(path, match, summary) {
    const parts = path.split("/");
    const name = summary?.displayName || parts.at(-1);
    const vehicle = parts.length > 1 ? parts[0] : "車両不明（Library直下）";
    const validDate = date => date instanceof Date && Number.isFinite(date.getTime());
    const started = validDate(summary?.startTime);
    const date = match.date || (started ? summary.startTime :
        [DATE_SOURCES.METADATA, DATE_SOURCES.FILE_NAME, DATE_SOURCES.TRACK_POINT].includes(summary?.dateSource) &&
        validDate(summary?.resolvedDate) ? summary.resolvedDate : null);
    const dateLabel = match.date ? "付近の記録 " : started ? "記録開始 " : "";
    return { path, name, vehicle, distance: match.distance, date, dateLabel };
}

export function compareRoadHistoryEntries(a, b) {
    return (b.date?.getTime() ?? -Infinity) - (a.date?.getTime() ?? -Infinity) ||
        a.distance - b.distance || a.path.localeCompare(b.path, "ja");
}
