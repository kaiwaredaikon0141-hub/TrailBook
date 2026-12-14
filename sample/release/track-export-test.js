import EventBus from "../../src/js/core/EventBus.js";
import LibraryTrackCatalog from "../../src/js/core/LibraryTrackCatalog.js";
import TrackExportController from "../../src/js/core/TrackExportController.js";
import TrackSourceResolver from "../../src/js/core/TrackSourceResolver.js";
import StoredZipWriter, { isExportableGpxPath } from "../../src/js/services/StoredZipWriter.js";
import DisplayState from "../../src/js/state/DisplayState.js";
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

function createHarness({ pickZip = null, read, isBlocked = () => false } = {}) {
    const eventBus = new EventBus();
    const selectionState = new SelectionState();
    const displayState = new DisplayState();
    const catalog = new LibraryTrackCatalog();
    const trackInfo = new TrackInfoView();
    const saved = [];
    const reads = [];
    const files = paths.map((path, index) => new File([text[index]], path.split("/").at(-1)));
    const entries = paths.map((path, index) => ({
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
        eventBus, selectionState, displayState, catalog, trackInfo, isBlocked, pickZip,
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

async function testGuardsAndStreaming() {
    const pending = [];
    let pickCalls = 0;
    let closed = 0;
    let aborted = 0;
    let blocked = false;
    let onWrite = () => {};
    const pickZip = async options => {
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
    const harness = createHarness({ pickZip, isBlocked: () => blocked,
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
    await testGuardsAndStreaming();
    await testZipLimits();
    output.textContent = `PASS: ${assertions} assertions`;
} catch (error) {
    output.textContent = `FAIL after ${assertions} assertions\n${error.stack || error}`;
    throw error;
}
