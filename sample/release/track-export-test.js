import EventBus from "../../src/js/core/EventBus.js";
import LibraryTrackCatalog from "../../src/js/core/LibraryTrackCatalog.js";
import TrackExportController from "../../src/js/core/TrackExportController.js";
import TrackSourceResolver from "../../src/js/core/TrackSourceResolver.js";
import StoredZipWriter, { isExportableGpxPath } from "../../src/js/services/StoredZipWriter.js";
import DisplayState from "../../src/js/state/DisplayState.js";
import FolderColorState from "../../src/js/state/FolderColorState.js";
import SelectionState from "../../src/js/state/SelectionState.js";
import TrackInfoView from "../../src/js/ui/TrackInfoView.js";
import TrackToolsPanel from "../../src/js/ui/TrackToolsPanel.js";

const output = document.querySelector("#result");
let assertions = 0;
function assert(condition, message) {
    assertions += 1;
    if (!condition) throw new Error(message);
}
async function waitFor(predicate) {
    const start = performance.now();
    while (!predicate()) {
        if (performance.now() - start > 5000) throw new Error("Timed out waiting for export");
        await new Promise(resolve => setTimeout(resolve, 10));
    }
}
const identity = "local:export";
const paths = ["ロードスター/2026_12_01.gpx", "別フォルダ/2026_12_01.gpx", "2009.gpx"];
const text = [
    '<gpx version="1.1"><trk><name>簡略化済み</name><trkseg><trkpt lat="35" lon="135"><ele>7</ele><time>2026-12-01T02:03:04Z</time></trkpt></trkseg></trk></gpx>\r\n',
    "123456789",
    "<gpx><trk><name>unchecked</name></trk></gpx>"
];

function createHarness({ pickFile = null, read, isBlocked = () => false, sourcePaths = paths,
    resolveTrackColor } = {}) {
    const eventBus = new EventBus();
    const selectionState = new SelectionState();
    const displayState = new DisplayState();
    const catalog = new LibraryTrackCatalog();
    const trackInfo = new TrackInfoView();
    const saved = [];
    const reads = [];
    const files = sourcePaths.map((path, index) => new File([text[index]], path.split("/").at(-1)));
    const entries = sourcePaths.map((path, index) => ({
        relativePath: path,
        fileHandle: { kind: "file", async getFile() {
            reads.push(path);
            return read ? read(files[index], index) : files[index];
        } }
    }));
    catalog.replaceFromCompleteScan(identity, entries);
    for (const [index, entry] of entries.entries()) {
        displayState.registerFile(entry.relativePath, entry.fileHandle, "#333333");
        displayState.setChecked(entry.relativePath, index !== 2);
    }
    const controller = new TrackExportController({
        eventBus, selectionState, displayState, catalog, trackInfo, isBlocked, pickFile, resolveTrackColor,
        sourceResolver: new TrackSourceResolver({ catalog, getLibraryIdentity: () => identity }),
        saveDownload: (blob, filename) => saved.push({ blob, filename })
    });
    const host = document.querySelector(".library-sidebar-footer");
    const trackTools = new TrackToolsPanel();
    host.replaceChildren(trackTools.element);
    document.querySelector(".sidebar").replaceChildren(trackInfo.element);
    controller.attach(trackTools.content);
    function select(path) {
        selectionState.select(path);
        trackInfo.showEntry({ displayName: path });
        eventBus.emit("selection:changed", { path });
    }
    return { controller, catalog, trackInfo, trackTools, displayState, saved, reads, select };
}

async function readStoredZip(blob) {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const view = new DataView(bytes.buffer);
    const u16 = index => view.getUint16(index, true);
    const u32 = index => view.getUint32(index, true);
    const decode = (from, size) => new TextDecoder().decode(bytes.subarray(from, from + size));
    const eocd = bytes.length - 22;
    assert(u32(eocd) === 0x06054b50 && u32(eocd + 12) + u32(eocd + 16) === eocd,
        "ZIP central directory boundary is invalid");
    let cursor = u32(eocd + 16);
    const entries = [];
    for (let index = 0; index < u16(eocd + 10); index += 1) {
        const nameSize = u16(cursor + 28);
        const size = u32(cursor + 24);
        const offset = u32(cursor + 42);
        const crc = u32(cursor + 16);
        const path = decode(cursor + 46, nameSize);
        assert(u32(cursor) === 0x02014b50 && u32(offset) === 0x04034b50 &&
            u16(cursor + 8) === 2048 && u16(offset + 6) === 2048 &&
            u16(cursor + 10) === 0 && u32(cursor + 20) === size &&
            u32(offset + 18) === size && u32(offset + 14) === crc &&
            decode(offset + 30, u16(offset + 26)) === path, "ZIP entry headers are incompatible");
        entries.push({ path, data: decode(offset + 30 + nameSize, size), crc });
        cursor += 46 + nameSize;
    }
    assert(cursor === eocd, "ZIP central directory parsed to wrong end");
    return entries;
}

async function testExports() {
    const fixture = createHarness();
    const { controller, saved, reads, select, trackInfo, trackTools } = fixture;
    const { panel } = controller;
    assert(reads.length === 0 && saved.length === 0 && trackInfo.exportButton.disabled,
        "attaching export read files or enabled Export with no selection");
    select(paths[0]);
    assert(!trackInfo.exportButton.disabled && !panel.selectedButton.disabled, "GPX shortcut disabled");
    trackInfo.exportButton.click();
    await waitFor(() => saved.length === 1 && !controller.job);
    assert(saved[0].filename === "2026_12_01.gpx" && await saved[0].blob.text() === text[0],
        "single export changed the saved filename or bytes");
    assert(reads.join() === paths[0] && trackInfo.exportStatus.textContent.includes("1件"),
        "single export consumed unrelated data or failed to report success");

    const disclosure = panel.element.querySelector("details");
    assert(!disclosure.open && panel.scope.value === "checked",
        "export footer should start collapsed with the checked scope");
    trackTools.element.open = true;
    disclosure.querySelector("summary").click();
    assert(disclosure.open, "export footer did not open");
    panel.zipButton.click();
    await waitFor(() => saved.length === 2 && !controller.job);
    assert(saved[1].blob.type === "application/zip" && saved[1].filename.endsWith("-checked.zip"),
        "checked export did not download a ZIP");
    const checked = await readStoredZip(saved[1].blob);
    assert(checked.map(entry => entry.path).join("|") === paths.slice(0, 2).join("|") &&
        checked.every((entry, index) => entry.data === text[index]),
    "ZIP lost duplicate basenames, folders or raw GPX bytes");
    assert(checked[1].crc === 0xcbf43926, "CRC-32 did not match the standard test vector");
    assert(await controller.exportZip("all"), "full library export failed");
    const all = await readStoredZip(saved[2].blob);
    assert(all.length === 3 && all[2].path === paths[2] && all[2].data === text[2],
        "full export did not include the unchecked Track");
    // Expose only this synthetic archive so a separate tool can verify compatibility.
    window.archiveForVerification = saved[2].blob;

    if (matchMedia("(max-width: 768px), (max-height: 500px) and (pointer: coarse)").matches) {
        panel.zipButton.scrollIntoView({ block: "center" });
        const box = panel.zipButton.getBoundingClientRect();
        assert(box.height >= 44 && box.width <= innerWidth, "mobile ZIP action is clipped or too small");
        assert(document.elementFromPoint(box.x + box.width / 2,
            box.y + box.height / 2) === panel.zipButton, "mobile ZIP action is covered");
    }
}

function trackPoint(lat, lon, time, ele) {
    return `<trkpt lat="${lat}" lon="${lon}">${ele === null ? "" : `<ele>${ele}</ele>`}
        ${time === null ? "" : `<time>${time}</time>`}</trkpt>`;
}

function gpx(name, ...segments) {
    return `<gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1">
        <trk>${name ? `<name>${name}</name>` : ""}${segments.map(points =>
            `<trkseg>${points.join("")}</trkseg>`).join("")}</trk></gpx>`;
}

async function inspectGdb(blob) {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const view = new DataView(bytes.buffer);
    const u32 = offset => view.getUint32(offset, true);
    const f64 = offset => view.getFloat64(offset, true);
    const decoder = new TextDecoder("shift_jis", { fatal: true });
    const textAt = (offset, size) => decoder.decode(bytes.slice(offset, offset + size));
    assert(textAt(0, 10) === "KASHMIRGD2" && u32(131) === 202 && u32(135) === 307,
        "Kashmir GDB header doesn't match proven format");
    const folders = new Map([[3, ""]]);
    let pos = 175;
    for (let index = 0; index < u32(171); index += 1) {
        const parent = folders.get(u32(pos + 4));
        assert(parent !== undefined, "GDB child folder precedes its parent");
        folders.set(u32(pos), parent + "/" + textAt(pos + 9, bytes[pos + 8]));
        pos += 29 + bytes[pos + 8];
    }
    const count = u32(pos);
    const tracks = [];
    pos += 4;
    for (let index = 0; index < count; index += 1) {
        const h = pos + u32(pos);
        const track = {
            name: textAt(pos + 4, h - pos - 5),
            path: folders.get(u32(h + 26)),
            rgb: bytes.slice(h + 14, h + 17),
            points: []
        };
        const pointCount = u32(h + 8);
        assert(u32(h + 18) === 2 && u32(h) === 901001 && track.path,
            "Track fields aren't in the position expected by the native importer");
        pos = h + 30;
        for (let point = 0; point < pointCount; point += 1) {
            const start = pos + 4 + u32(pos);
            const time = u32(start + 53);
            assert(u32(start + 40) + 32400 === time, "native GDB clock fields disagree");
            track.points.push([f64(start), f64(start + 8), f64(start + 16), time]);
            pos = start + 80;
        }
        tracks.push(track);
    }
    assert(pos === bytes.length, "bytes after the last GDB track or truncated data");
    return tracks;
}

async function testGdbExport() {
    const time = "2026-12-18T12:01:01+09:00";
    const point = (n, ele = 0, at = time) => trackPoint(35 + n, 135 + n, at, ele);
    // 3 and 1 point segments catch the earlier count/layout mismatch.
    const sources = [
        gpx("試験Track A", [point(0, 123.25), point(1), point(2, -1.5)], [point(3)]),
        gpx("", [point(4)]),
        gpx("ライブラリ全件", [point(5, 12)])
    ];
    let fileType;
    const h = createHarness({
        async pickFile(options) {
            fileType = options.types[0];
            return null;
        },
        read: (file, index) => new File([sources[index]], file.name)
    });
    h.trackTools.element.open = true;
    h.controller.panel.element.querySelector("details").open = true;
    h.controller.panel.gdbButton.click();
    await waitFor(() => !h.controller.job);
    assert(fileType?.accept?.["application/octet-stream"]?.[0] === ".gdb",
        "GDB button did not use a GDB-only destination");
    assert(h.saved.length === 1 && h.saved[0].filename.endsWith("-checked.gdb"),
        "GDB button did not download the checked Tracks");
    const tracks = await inspectGdb(h.saved[0].blob);
    assert(tracks.map(track => track.name).join("|") === "試験Track A|試験Track A(1)|2026_12_01",
        "segment separation, original Track name, or source filename fallback was lost");
    assert(tracks.map(track => track.path).join("|") ===
        "/TrailBook/ロードスター|/TrailBook/ロードスター|/TrailBook/別フォルダ",
    "GDB Track folder references broke the hierarchy");
    assert(tracks.map(track => track.points.length).join() === "3,1,1",
        "GDB point counts dropped or joined segments");
    assert(tracks.every(track => track.rgb.join() === "0,64,128"),
        "GDB caller without color no longer gets the original default blue");
    assert(tracks[0].points.every((item, index) =>
        item[0] === 35 + index && item[1] === 135 + index &&
        item[2] === [123.25, 0, -1.5][index] && item[3] === Date.parse(time) / 1000
    ), "coordinates, zero elevation, or offset timestamp changed in GDB");
    assert(await h.controller.exportGdb("all"), "GDB full-library export failed");
    assert((await inspectGdb(h.saved[1].blob)).at(-1).name === "ライブラリ全件",
        "GDB full-library export left out an unchecked Track");
    sources[1] = gpx("位置不正", [trackPoint(91, 135, null, null)]);
    assert(!await h.controller.exportGdb("checked") && h.saved.length === 2 &&
        h.controller.panel.status.textContent.includes(paths[1]) &&
        h.controller.panel.status.textContent.includes("位置が不正"),
    "GDB extrapolated invalid coordinates or silently published an incomplete file");
    assert(await h.controller.exportZip("checked") && h.saved[2].filename.endsWith("-checked.zip"),
        "GDB restrictions broke the original GPX/ZIP output");
    h.select(paths[2]);
    h.controller.panel.scope.value = "selected";
    h.controller.panel.gdbButton.click();
    await waitFor(() => !h.controller.job);
    const selected = h.saved[3];
    assert(selected?.filename.endsWith("-selected.gdb") &&
        (await inspectGdb(selected.blob)).map(track => track.name).join() === "ライブラリ全件",
    "GDB selected scope included other Tracks or omitted an unchecked selected Track");

    sources[1] = gpx("日付があるファイル", [point(0, null, null), point(1, 0, "")]);
    sources[2] = gpx("時刻・標高の補完", [
        point(0, null, null), point(1, 0), point(2, 12.75, "2026-02-30T01:00:00Z"),
        point(3, "invalid", "not-a-time"), point(4, -1.5, "2026-12-18T12:01:31+09:00"),
        point(5, "", "")
    ], [point(6, 0, null), point(7, 0, "2200-01-01T00:00:00Z")]);
    assert(await h.controller.exportGdb("all"), "missing or invalid time/elevation blocked full GDB export");
    const [, , dated, mixed, undated] = await inspectGdb(h.saved[4].blob);
    const seconds = Date.parse(time) / 1000;
    const datedStart = Date.parse("2026-12-01T00:00:00+09:00") / 1000;
    const undatedStart = Date.parse("2000-01-01T00:00:00+09:00") / 1000;
    assert(dated.points.map(values => values[3]).join() === [datedStart, datedStart + 1].join(),
        "all missing times lost the GPX filename date or did not advance");
    assert(mixed.points.map(values => values[3] - seconds).join() === "-1,0,10,20,30,31",
        "time gap filling moved real timestamps or did not handle leading/middle/trailing gaps");
    assert(mixed.points.map(values => values[2]).join() === "0,0,12.75,0,-1.5,0",
        "missing/invalid elevations were not filled with zero, or measured values were replaced");
    assert(undated.points.map(values => values[3]).join() === [undatedStart, undatedStart + 1].join(),
        "undated segment failed to use a deterministic valid time or kept an out-of-range time");
    assert(h.controller.panel.status.textContent.includes("時刻が未記録・無効の8点") &&
        h.controller.panel.status.textContent.includes("標高が未記録・無効の4点") &&
        h.controller.panel.status.textContent.includes("仮の0 m"),
    "GDB did not report the correct substituted point counts");
    assert(await h.controller.exportZip("selected") &&
        (await readStoredZip(h.saved[5].blob))[0].data === sources[2],
    "GDB fallbacks altered the GPX content carried by ZIP");
}

async function testGdbTrackColors() {
    const sourcePaths = ["赤/子フォルダ/同名.gpx", "青/同名.gpx", "自動.gpx"];
    const folderColors = new FolderColorState({ autoPalette: ["#12A47C"] });
    folderColors.setActiveLibrary(identity, ["赤", "赤/子フォルダ", "青"], {
        "赤": "#ff0000", "青": "#0000FF"
    });
    const point = (n, m) => trackPoint(34.72 + n * 0.01, 135.48 + m * 0.01, "2026-12-18T01:00:00Z", 40);
    const sources = [gpx("赤", [point(0, 0), point(0, 1)], [point(1, 0), point(1, 1)]),
        gpx("青", [point(2, 0), point(2, 1)]), gpx("自動", [point(3, 0), point(3, 1)])];
    const colorPaths = [];
    const h = createHarness({ sourcePaths,
        resolveTrackColor(path) {
            colorPaths.push(path);
            return folderColors.resolveTrackColor(path);
        },
        read: (file, index) => new File([sources[index]], file.name)
    });
    h.select(sourcePaths[1]);
    assert(await h.controller.exportGdb("all"), "GDB export failed with Folder colors");
    const tracks = await inspectGdb(h.saved[0].blob);
    assert(tracks.map(track => track.name).join() === "赤,赤(1),青,自動" &&
        tracks.map(track => track.rgb.join()).join("|") === "255,0,0|255,0,0|0,0,255|18,164,124",
    "GDB did not preserve inherited, explicit and automatic RGB for all segments and unchecked Tracks");
    assert(colorPaths.join("|") === sourcePaths.join("|"),
        "GDB color resolution did not use canonical paths or repeated lookups for individual segments");
    assert(await h.controller.exportZip("all") && await h.controller.exportSelected(),
        "GDB color support broke ZIP or single GPX export");
    assert(colorPaths.length === sourcePaths.length &&
        (await readStoredZip(h.saved[1].blob)).every((entry, index) => entry.data === sources[index]) &&
        await h.saved[2].blob.text() === sources[1], "GPX or ZIP read or embedded GDB-only colors");
    // A synthetic archive with distinct short tracks for native color verification.
    window.gdbColorProof = h.saved[0].blob;
}

async function testGdbNameFallback() {
    const longFolder = "峠".repeat(150);
    const longTrack = "道".repeat(120) + "🚲" + "道".repeat(20);
    const sourcePaths = [
        "ロードスター🐱/2023_08_19-01.gpx",
        "ロードスター🐱/無名🚲.gpx",
        `${longFolder}/2026_12_18.gpx`
    ];
    const point = trackPoint(35, 135, "2026-12-18T01:00:00Z", 40);
    const sources = [
        gpx("走行🐱テスト", [point]), gpx("", [point]), gpx(longTrack, [point], [point])
    ];
    const h = createHarness({ sourcePaths, read: (file, index) => new File([sources[index]], file.name) });
    assert(await h.controller.exportGdb("all"), "unsupported or long name blocked the full GDB export");
    const [named, fromFile, first, second] = await inspectGdb(h.saved[0].blob);
    assert(named.name === "走行[U+1F431]テスト" && fromFile.name === "無名[U+1F6B2]",
        "unsupported characters were not escaped, or representable text was altered");
    assert(named.path === "/TrailBook/ロードスター[U+1F431]" && fromFile.path === named.path,
        "a shared folder with an unsupported name was lost or duplicated");
    assert(first.path === `/TrailBook/${"峠".repeat(125)}...` && second.path === first.path,
        "folder name did not truncate at a complete multibyte character");
    assert(first.name === "道".repeat(120) + "[U+1F6B2]道..." &&
        second.name === "道".repeat(120) + "...(1)",
    "long Track name split an escape or lost the segment suffix");
    assert(h.controller.panel.status.textContent.includes("6件の名前を調整"),
        "export did not disclose the number of adjusted names");
    assert(await h.controller.exportZip("all"), "GDB name fallback broke the ZIP export");
    const zip = await readStoredZip(h.saved[1].blob);
    assert(zip.every(({ path, data }, index) => path === sourcePaths[index] && data === sources[index]),
        "GDB name fallback changed original paths or GPX content exported by ZIP");
}

async function testGuardsAndStreaming() {
    const pending = [];
    let pickCalls = 0;
    let closed = 0;
    let aborted = 0;
    let blocked = false;
    let onWrite = () => {};
    const pickFile = async options => {
        pickCalls += 1;
        assert(options.types[0].accept["application/zip"][0] === ".zip",
            "ZIP picker allows an unrelated default file type");
        return { name: options.suggestedName, async createWritable() {
            return {
                async write(bytes) { pending.push(bytes); onWrite(); },
                async close() { closed += 1; },
                async abort() { aborted += 1; pending.length = 0; }
            };
        } };
    };
    const harness = createHarness({ pickFile, isBlocked: () => blocked,
        read: (file, index) => {
            if (index === 2) throw new DOMException("Test failure", "NotReadableError");
            return file;
        } });
    const { controller, saved, reads, catalog, displayState } = harness;
    const transfer = controller.exportZip("checked");
    assert(pickCalls === 1 && reads.length === 0,
        "ZIP picker was deferred until after an input-side await");
    assert(!await controller.exportZip("checked") && pickCalls === 1, "concurrent ZIP started");
    assert(await transfer && closed === 1 && aborted === 0 && saved.length === 0,
        "native stream did not close exactly once");
    assert((await readStoredZip(new Blob(pending))).length === 2, "disk ZIP was invalid");
    onWrite = () => controller.cancel();
    assert(!await controller.exportZip("checked") && closed === 1 && aborted === 1 &&
        controller.panel.status.textContent.includes("中止"), "cancel published a partial ZIP");
    onWrite = () => {};
    assert(!await controller.exportZip("all") && closed === 1 && aborted === 2 &&
        controller.panel.status.textContent.includes(paths[2]), "read failure published an incomplete ZIP");
    onWrite = () => displayState.setLibrary(null);
    assert(!await controller.exportZip("all") && closed === 1 && aborted === 3 &&
        controller.panel.status.textContent.includes("切り替わった"), "library switch mixed export sources");
    onWrite = () => {};
    blocked = true;
    assert(!await controller.exportZip("all") && pickCalls === 4, "export read a draft during editing");
    blocked = false;
    catalog.replaceProvisional(identity, paths.map(relativePath => ({ relativePath })));
    assert(!await controller.exportZip("all") && pickCalls === 4 &&
        controller.panel.status.textContent.includes("3件"),
    "cache-only Tracks were exported or failed silently");
}

async function testZipLimits() {
    for (const unsafe of ["../x.gpx", "C:/x.gpx", "/x.gpx", "a\\b.gpx", "a//b.gpx",
        "a/../b.gpx", "a/.. /b.gpx", "trailbook.json", "a:b.gpx"]) {
        assert(!isExportableGpxPath(unsafe), `unsafe ZIP entry allowed: ${unsafe}`);
    }
    let writes = 0;
    const writer = new StoredZipWriter({ write: () => { writes += 1; }, maxBytes: 120 });
    let failed = false;
    try { await writer.add("x.gpx", new File([new Uint8Array(30)], "x.gpx")); }
    catch { failed = true; }
    assert(failed && writes === 0, "size limit was enforced after writing a partial GPX");
    const sizes = [];
    const big = new File([new Uint8Array(600 * 1024)], "big.gpx");
    const trackedFile = {
        size: big.size,
        lastModified: big.lastModified,
        slice(start, end) {
            sizes.push(end - start);
            return big.slice(start, end);
        }
    };
    await new StoredZipWriter({ write: () => {} }).add("big.gpx", trackedFile);
    assert(sizes.length === 6 && Math.max(...sizes) <= 256 * 1024,
        "streamed export buffered the full GPX");
    let lastByte = 0;
    const changedFile = { size: 1, slice: () => new Blob([new Uint8Array([lastByte++])]) };
    failed = false;
    try { await new StoredZipWriter({ write: () => {} }).add("changed.gpx", changedFile); }
    catch { failed = true; }
    assert(failed, "a file changing during export produced a ZIP with a mismatched CRC");
}

try {
    await testExports();
    await testGdbExport();
    await testGdbTrackColors();
    await testGdbNameFallback();
    await testGuardsAndStreaming();
    await testZipLimits();
    output.textContent = `PASS: ${assertions} assertions`;
} catch (error) {
    output.textContent = `FAIL after ${assertions} assertions\n${error.stack || error}`;
    throw error;
}
