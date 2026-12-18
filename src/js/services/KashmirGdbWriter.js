import GPXLoader from "./GPXLoader.js";
import { resolveTrackDisplayDate } from "./TrackSummaryBuilder.js";

const MAX_BYTES = 256 * 1024 * 1024;
const MAX_SOURCE_BYTES = 32 * 1024 * 1024;
const MAX_NAME_BYTES = 254;
const WGS84_CODE = 901001;
const DEFAULT_TRACK_RGB = [0, 0x40, 0x80];
const CLOCK_OFFSET = 9 * 60 * 60;
const MAX_TIMESTAMP = 0xffffffff;
const DEFAULT_TIMESTAMP = Date.parse("2000-01-01T00:00:00+09:00") / 1000;
const NO_AUXILIARY_VALUE = -9999.9;
// The fixed 131-byte envelope shared by the native and verified proof files.
const FILE_HEADER = Uint8Array.from((
    "4b4153484d49524744322082b182cc837483408343838b82cd836f83438369838a89bb" +
    "82b582dc82b582bd2e8365834c8358836782c595d28f5782b582bd82a28fea8d8782cd" +
    "2c504f542c54524b2c575054208c608eae82d682cc2c8f9182ab8f6f82b5815e93c7" +
    "82dd8d9e82dd8b40945c82f082a88e6782a282ad82be82b382a22e"
).match(/../g), value => Number.parseInt(value, 16));

let windowsJapanese;

function encodeName(name, suffix = "") {
    if (!windowsJapanese) {
        const decoder = new TextDecoder("shift_jis", { fatal: true });
        windowsJapanese = new Map();
        const index = (...bytes) => {
            try {
                const text = decoder.decode(Uint8Array.from(bytes));
                if (text && !windowsJapanese.has(text)) windowsJapanese.set(text, bytes);
            } catch { /* Invalid byte pair. */ }
        };
        for (let byte = 0x20; byte <= 0x7e; byte += 1) index(byte);
        for (let byte = 0xa1; byte <= 0xdf; byte += 1) index(byte);
        for (let lead = 0x81; lead <= 0xfc; lead += 1) {
            if (lead > 0x9f && lead < 0xe0) continue;
            for (let trail = 0x40; trail <= 0xfc; trail += 1) {
                if (trail !== 0x7f) index(lead, trail);
            }
        }
    }
    const ascii = text => Array.from(text, char => char.charCodeAt(0));
    const suffixBytes = ascii(suffix);
    const limit = MAX_NAME_BYTES - suffixBytes.length;
    const parts = [];
    let length = 0;
    let adapted = false;
    let truncated = false;
    for (const char of name) {
        let value = windowsJapanese.get(char);
        if (!value) {
            // Keep unsupported characters distinguishable without writing non-CP932 bytes.
            value = ascii(`[U+${char.codePointAt(0).toString(16).toUpperCase().padStart(4, "0")}]`);
            adapted = true;
        }
        if (length + value.length > limit) {
            truncated = adapted = true;
            break;
        }
        parts.push(value);
        length += value.length;
    }
    if (truncated) {
        const ellipsis = ascii("...");
        // Only trim complete encoded characters, including complete fallback tokens.
        while (length + ellipsis.length > limit) length -= parts.pop().length;
        parts.push(ellipsis);
    }
    return { bytes: Uint8Array.from([...parts.flat(), ...suffixBytes]), adapted };
}

class BinaryRecord {
    constructor(length) {
        this.bytes = new Uint8Array(length);
        this.view = new DataView(this.bytes.buffer);
        this.offset = 0;
    }
    block(bytes) { this.bytes.set(bytes, this.offset); this.offset += bytes.length; }
    u32(value) { this.view.setUint32(this.offset, value, true); this.offset += 4; }
    double(value) { this.view.setFloat64(this.offset, value, true); this.offset += 8; }
    zero(bytes) { this.offset += bytes; }
    date(seconds) { this.u32(seconds); this.block([1, 0]); }
    finish() {
        if (this.offset !== this.bytes.length) throw new Error("GDBレコード長が一致しません。");
        return this.bytes;
    }
}

function coordinates(point) {
    const latitude = point.getAttribute("lat")?.trim();
    const longitude = point.getAttribute("lon")?.trim();
    if (!latitude || !longitude || !Number.isFinite(Number(latitude)) ||
        !Number.isFinite(Number(longitude)) || Math.abs(Number(latitude)) > 90 ||
        Math.abs(Number(longitude)) > 180) {
        throw new Error("位置が不正なTrackPointがあります。個別GPXの出力を使用してください。");
    }
    return [Number(latitude), Number(longitude)];
}

function pointValue(point, tag) {
    return [...point.children].find(node => node.localName === tag)?.textContent.trim();
}

function pointTime(point) {
    const time = pointValue(point, "time");
    if (!time) return null;
    const iso = /^(\d{4})-(\d\d)-(\d\d)T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.exec(time);
    const seconds = iso ? Math.floor(Date.parse(time) / 1000) : NaN;
    const calendarDay = iso && new Date(Date.UTC(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3])));
    return Number.isFinite(seconds) && seconds >= CLOCK_OFFSET && seconds <= MAX_TIMESTAMP &&
        calendarDay.getUTCMonth() === Number(iso[2]) - 1 && calendarDay.getUTCDate() === Number(iso[3])
        ? seconds : null;
}

function fallbackTime(basename) {
    const date = resolveTrackDisplayDate(null, basename);
    if (!date) return DEFAULT_TIMESTAMP;
    // Read the filename's calendar date as midnight in the GDB's Japan convention.
    const seconds = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 1000 - CLOCK_OFFSET;
    return seconds >= CLOCK_OFFSET && seconds <= MAX_TIMESTAMP ? seconds : DEFAULT_TIMESTAMP;
}

function fillPointTimes(points, fallback, check) {
    const times = new Uint32Array(points.length);
    let left = -1;
    let substitutedTimeCount = 0;
    for (let right = 0; right < points.length; right += 1) {
        if (right % 256 === 0) check();
        const seconds = pointTime(points[right]);
        if (seconds === null) continue;
        for (let index = left + 1; index < right; index += 1) {
            if (index % 256 === 0) check();
            times[index] = left < 0 ? Math.max(CLOCK_OFFSET, seconds - (right - index))
                : Math.round(times[left] + (seconds - times[left]) * (index - left) / (right - left));
        }
        substitutedTimeCount += right - left - 1;
        times[right] = seconds;
        left = right;
    }
    for (let index = left + 1; index < times.length; index += 1) {
        if (index % 256 === 0) check();
        times[index] = Math.min(MAX_TIMESTAMP, left < 0 ? fallback + index : times[left] + index - left);
        substitutedTimeCount += 1;
    }
    return { times, substitutedTimeCount };
}

function folderRecord(id, parentId, bytes) {
    const record = new BinaryRecord(29 + bytes.length);
    record.u32(id);
    record.u32(parentId);
    record.block([bytes.length]);
    record.block(bytes);
    record.u32(1);
    record.zero(16);
    return record.finish();
}

function trackByteLength(pointCount, nameLength) {
    // Each point has an 80-byte body, a length field, and the label "No. N".
    let length = 35 + nameLength;
    for (let first = 1, digits = 1; first <= pointCount; first *= 10, digits += 1) {
        length += (Math.min(first * 10 - 1, pointCount) - first + 1) * (88 + digits);
    }
    return length;
}

function trackRgb(color) {
    return typeof color === "string" && /^#[0-9a-f]{6}$/i.test(color)
        ? [1, 3, 5].map(index => Number.parseInt(color.slice(index, index + 2), 16))
        : DEFAULT_TRACK_RGB;
}

function trackRecord(name, folderId, points, size, fallback, rgb, check) {
    const { times, substitutedTimeCount } = fillPointTimes(points, fallback, check);
    const record = new BinaryRecord(size);
    record.u32(name.length + 5);
    record.block(name);
    record.zero(1);
    record.u32(WGS84_CODE);
    record.u32(1); // visible
    record.u32(points.length);
    // Only change the Track-level RGB bytes; leave the other native fields intact.
    record.block([0, 1, ...rgb, 0]);
    record.u32(2);
    record.u32(1);
    record.u32(folderId);
    const encoder = new TextEncoder();
    let missingElevationCount = 0;
    points.forEach((point, index) => {
        if (index % 256 === 0) check();
        const [lat, lon] = coordinates(point);
        const rawElevation = pointValue(point, "ele");
        const elevation = rawElevation ? Number(rawElevation) : NaN;
        const seconds = times[index];
        const label = encoder.encode(`No. ${index + 1}`);
        record.u32(label.length);
        record.block(label);
        record.double(lat);
        record.double(lon);
        // Native GDB stores a numeric altitude; use 0 m for unusable values only.
        const hasElevation = Number.isFinite(elevation);
        if (!hasElevation) missingElevationCount += 1;
        record.double(hasElevation ? elevation : 0);
        record.double(NO_AUXILIARY_VALUE);
        record.double(NO_AUXILIARY_VALUE);
        // Reproduce both clocks in the native record, using its Japan convention.
        record.date(seconds - CLOCK_OFFSET);
        record.u32(WGS84_CODE);
        record.block([0, 0, 1]);
        record.date(seconds);
        record.block([0x40, 0x80]);
        record.zero(19);
    });
    return { bytes: record.finish(), missingElevationCount, substitutedTimeCount };
}

/** Tracks-only KASHMIRGD2 export derived from native files and native readback. */
export default class KashmirGdbWriter {
    constructor({ write, check = () => {}, maxBytes = MAX_BYTES, rootName = "TrailBook" }) {
        this.write = write;
        this.check = check;
        this.maxBytes = Math.min(maxBytes, MAX_BYTES);
        this.rootName = rootName;
        this.loader = new GPXLoader();
        this.folders = new Map();
        this.tracks = [];
        this.missingElevationCount = 0;
        this.substitutedTimeCount = 0;
        this.adaptedNameCount = 0;
        this.bytes = FILE_HEADER.length + 48;
    }

    async add(path, file, color) {
        if (file.size > MAX_SOURCE_BYTES) {
            throw new Error("このGPXはGDB変換の上限を超えます。個別GPXの出力を使用してください。");
        }
        this.check();
        const xml = await this.loader.decode(file);
        this.check();
        if (xml.includes("\uFFFD") || /<!DOCTYPE/i.test(xml)) {
            throw new Error("元のGPXを正確に読み込めません。個別GPXの出力を使用してください。");
        }
        const doc = new DOMParser().parseFromString(xml, "application/xml");
        const root = doc.documentElement;
        if (root?.localName !== "gpx" || doc.getElementsByTagName("parsererror").length) {
            throw new Error("GPXを解析できません。個別GPXの出力を使用してください。");
        }
        const children = (element, type) => [...element.children].filter(node => node.localName === type);
        const tracks = children(root, "trk");
        if (!tracks.length) throw new Error("Trackが含まれていません。");
        const parts = path.split("/");
        const basename = parts.pop().replace(/\.gpx$/i, "");
        const fallback = fallbackTime(basename);
        const rgb = trackRgb(color);
        const folder = this.#ensureFolder(parts);
        for (const track of tracks) {
            const segments = children(track, "trkseg");
            if (!segments.length) throw new Error("区間を含まないTrackがあります。");
            const name = children(track, "name")[0]?.textContent.trim() || basename;
            for (const [index, segment] of segments.entries()) {
                this.check();
                const points = children(segment, "trkpt");
                if (!points.length) throw new Error("ポイントを含まない区間があります。");
                const { bytes: nameBytes, adapted } = encodeName(name, index ? `(${index})` : "");
                const size = trackByteLength(points.length, nameBytes.length);
                this.#reserve(size);
                const record = trackRecord(nameBytes, folder, points, size, fallback, rgb, this.check);
                this.tracks.push(record.bytes);
                this.missingElevationCount += record.missingElevationCount;
                this.substitutedTimeCount += record.substitutedTimeCount;
                if (adapted) this.adaptedNameCount += 1;
            }
        }
    }

    async finish() {
        const header = new BinaryRecord(FILE_HEADER.length + 44);
        header.block(FILE_HEADER);
        header.u32(202);
        header.u32(307);
        header.zero(32);
        header.u32(this.folders.size);
        await this.write(header.finish());
        for (const { record } of this.folders.values()) {
            this.check();
            await this.write(record);
        }
        const count = new BinaryRecord(4);
        count.u32(this.tracks.length);
        await this.write(count.finish());
        for (const record of this.tracks) {
            this.check();
            await this.write(record);
        }
        return {
            missingElevationCount: this.missingElevationCount,
            substitutedTimeCount: this.substitutedTimeCount,
            adaptedNameCount: this.adaptedNameCount
        };
    }

    #ensureFolder(parts) {
        let parent = 3; // native Track root
        let key = "";
        for (const name of [this.rootName, ...parts]) {
            key += "/" + name;
            if (!this.folders.has(key)) {
                const id = 256 + this.folders.size;
                const { bytes, adapted } = encodeName(name);
                const record = folderRecord(id, parent, bytes);
                this.#reserve(record.length);
                this.folders.set(key, { id, record });
                if (adapted) this.adaptedNameCount += 1;
            }
            parent = this.folders.get(key).id;
        }
        return parent;
    }

    #reserve(size) {
        if (this.bytes + size > this.maxBytes) {
            throw new Error("GDBの上限を超えます。対象を絞って再試行してください。");
        }
        this.bytes += size;
    }
}
