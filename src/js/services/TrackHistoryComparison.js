import { DATE_SOURCES } from "../models/TrackDiscoveryEntry.js";

const METERS_PER_DEGREE = 111195;
const MATCH_DISTANCE = 24;
const SAMPLE_LENGTH = 20;
const MAX_MATCH_GAP_METERS = 50;
const CELL_SIZE = 48;
const MAX_EDGE_METERS = 3000;
const MAX_SAMPLES = 100000;
const MIN_DIRECTION_AGREEMENT = Math.cos(35 * Math.PI / 180);

function time(value) {
    return value instanceof Date && Number.isFinite(value.getTime()) ? value.getTime() : null;
}

function knownDate(summary, field) {
    const recorded = time(summary?.[field]);
    if (recorded !== null) return { value: recorded, dayOnly: false };
    if (![DATE_SOURCES.METADATA, DATE_SOURCES.FILE_NAME].includes(summary?.dateSource)) return null;
    const date = time(summary.resolvedDate);
    return date === null ? null : { value: date, dayOnly: true };
}

export function selectedTrackDate(summary) {
    return knownDate(summary, "startTime");
}

export function wasDrivenEarlier(summary, selectedDate) {
    const previous = knownDate(summary, "endTime");
    if (!previous) return null;
    if (previous.dayOnly || selectedDate.dayOnly) {
        const day = ({ value }) => new Date(value).setHours(0, 0, 0, 0);
        if (day(previous) === day(selectedDate)) return null;
        return day(previous) < day(selectedDate);
    }
    return previous.value < selectedDate.value;
}

const key = (x, y) => `${x}:${y}`;
const cell = x => Math.floor(x / CELL_SIZE);
const valid = point => Number.isFinite(point?.latitude) && Math.abs(point.latitude) <= 90 &&
    Number.isFinite(point.longitude) && Math.abs(point.longitude) <= 180;
const wrap = value => ((value + 180) % 360 + 360) % 360 - 180;

function* segments(result) {
    for (const track of result?.tracks ?? []) {
        for (const segment of track.segments) yield segment.points;
    }
}

/** Only indexes samples from the selected Track; historical GPXs are streamed one at a time. */
export default class TrackHistoryComparison {
    constructor(selected, check = () => {}) {
        this.runs = [];
        this.grid = new Map();
        this.bounds = [Infinity, Infinity, -Infinity, -Infinity];
        this.sampleCount = 0;
        this.gaps = 0;
        for (const points of segments(selected)) {
            this.origin = points.find(valid);
            if (this.origin) break;
        }
        if (!this.origin) return;
        this.xScale = METERS_PER_DEGREE *
            Math.max(0.01, Math.cos(this.origin.latitude * Math.PI / 180));

        for (const points of segments(selected)) {
            let run = [];
            for (const { from, to, length } of this.edges(points, check)) {
                if (length > MAX_EDGE_METERS) {
                    this.gaps += 1;
                    run = [];
                } else if (length > 0) {
                    if (!run.length) this.runs.push(run);
                    this.addSamples(run, from, to, length);
                }
            }
        }
    }

    *edges(points, check) {
        let from = null;
        for (let index = 0; index < points.length; index += 1) {
            if (index % 512 === 0) check();
            const point = points[index];
            const to = valid(point) ? {
                x: wrap(point.longitude - this.origin.longitude) * this.xScale,
                y: (point.latitude - this.origin.latitude) * METERS_PER_DEGREE
            } : null;
            if (from && to) yield { from, to, length: Math.hypot(to.x - from.x, to.y - from.y) };
            else if (from || index > 0) yield { length: Infinity };
            from = to;
        }
    }

    addSamples(run, from, to, length) {
        const count = Math.ceil(length / SAMPLE_LENGTH);
        const ux = (to.x - from.x) / length, uy = (to.y - from.y) / length;
        for (let i = 0; i < count; i += 1) {
            if (++this.sampleCount > MAX_SAMPLES) {
                throw new Error("区間が多すぎます。短いTrackを選択してください。");
            }
            const x = from.x + (to.x - from.x) * (i + 0.5) / count;
            const y = from.y + (to.y - from.y) * (i + 0.5) / count;
            const sample = { x, y, ux, uy, length: length / count, covered: false };
            run.push(sample);
            const id = key(cell(x), cell(y));
            if (!this.grid.has(id)) this.grid.set(id, []);
            this.grid.get(id).push(sample);
            const b = this.bounds;
            b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y);
            b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y);
        }
    }

    compare(history, check = () => {}) {
        let usable = false;
        for (const points of segments(history)) {
            for (const { from, to, length } of this.edges(points, check)) {
                if (length <= 0 || length > MAX_EDGE_METERS) continue;
                usable = true;
                if (Math.max(from.x, to.x) < this.bounds[0] - MATCH_DISTANCE ||
                    Math.min(from.x, to.x) > this.bounds[2] + MATCH_DISTANCE ||
                    Math.max(from.y, to.y) < this.bounds[1] - MATCH_DISTANCE ||
                    Math.min(from.y, to.y) > this.bounds[3] + MATCH_DISTANCE) continue;
                this.matchEdge(from, to, length);
            }
        }
        return usable;
    }

    matchEdge(from, to, length) {
        const ux = (to.x - from.x) / length, uy = (to.y - from.y) / length;
        const steps = Math.ceil(length / CELL_SIZE);
        for (let i = 0; i < steps; i += 1) {
            const x = from.x + ux * length * i / steps;
            const y = from.y + uy * length * i / steps;
            const endX = x + ux * length / steps, endY = y + uy * length / steps;
            for (let cx = cell(Math.min(x, endX) - MATCH_DISTANCE);
                cx <= cell(Math.max(x, endX) + MATCH_DISTANCE); cx += 1) {
                for (let cy = cell(Math.min(y, endY) - MATCH_DISTANCE);
                    cy <= cell(Math.max(y, endY) + MATCH_DISTANCE); cy += 1) {
                    for (const sample of this.grid.get(key(cx, cy)) ?? []) {
                        if (sample.covered ||
                            Math.abs(sample.ux * ux + sample.uy * uy) < MIN_DIRECTION_AGREEMENT) continue;
                        const dx = sample.x - from.x, dy = sample.y - from.y;
                        const along = Math.max(0, Math.min(length, dx * ux + dy * uy));
                        if ((dx - along * ux) ** 2 + (dy - along * uy) ** 2 <= MATCH_DISTANCE ** 2) {
                            sample.covered = true;
                        }
                    }
                }
            }
        }
    }

    result() {
        let totalMeters = 0, newMeters = 0;
        const lines = [];
        const toLatLng = (x, y) => [this.origin.latitude + y / METERS_PER_DEGREE,
            this.origin.longitude + x / this.xScale];
        for (const run of this.runs) {
            for (let i = 0; i < run.length;) {
                if (run[i].covered) {
                    totalMeters += run[i++].length;
                    continue;
                }
                const start = i;
                let meters = 0;
                while (i < run.length && !run[i].covered) meters += run[i++].length;
                totalMeters += meters;
                // Suppress brief match dropouts only between two known portions of
                // the same continuous run. Keep longer gaps and unbounded tails.
                if (start > 0 && i < run.length && meters <= MAX_MATCH_GAP_METERS) continue;
                newMeters += meters;
                const first = run[start];
                const line = [toLatLng(first.x - first.ux * first.length / 2,
                    first.y - first.uy * first.length / 2)];
                for (let j = start; j < i; j += 1) {
                    const { x, y, ux, uy, length } = run[j];
                    line.push(toLatLng(x + ux * length / 2, y + uy * length / 2));
                }
                lines.push(line);
            }
        }
        return { lines, totalMeters, newMeters, gaps: this.gaps };
    }
}
