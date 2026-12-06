import TrackInfoCoordinator from "../../src/js/core/TrackInfoCoordinator.js";
import TrackDiscoveryEntry, {
    DATE_SOURCES
} from "../../src/js/models/TrackDiscoveryEntry.js";
import LibraryDiscoveryIndexService from "../../src/js/services/LibraryDiscoveryIndexService.js";
import GPXLoader from "../../src/js/services/GPXLoader.js";
import GPXParser from "../../src/js/services/GPXParser.js";
import TrackSummaryBuilder from "../../src/js/services/TrackSummaryBuilder.js";
import TrackInfoView from "../../src/js/ui/TrackInfoView.js";
import MobileTrackDatePopover, {
    formatMobileTrackDate
} from "../../src/js/ui/MobileTrackDatePopover.js";
import TrackDiscoveryCoordinator from "../../src/js/core/TrackDiscoveryCoordinator.js";
import EventBus from "../../src/js/core/EventBus.js";

const output = document.getElementById("result");
let assertions = 0;

function assert(condition, message) {
    assertions += 1;
    if (!condition) throw new Error(message);
}

function entry(path = "trips/sample.gpx", overrides = {}) {
    return new TrackDiscoveryEntry({
        relativePath: path,
        folderPath: "trips",
        originalFileName: "sample.gpx",
        displayName: "Morning Ride",
        resolvedDate: new Date("2026-08-08T01:02:03Z"),
        dateSource: DATE_SOURCES.METADATA,
        pointCount: 1234,
        startTime: new Date("2026-08-08T01:02:03Z"),
        endTime: new Date("2026-08-08T02:03:04Z"),
        duration: 3661000,
        distance: 12345,
        elevationMin: 12.34,
        elevationMax: 456.78,
        fileSize: 10,
        lastModified: 20,
        ...overrides
    });
}

function field(view, name) {
    return view.element.querySelector(
        `[data-track-info-field="${name}"]`
    ).textContent;
}

function deferred() {
    let resolve;
    const promise = new Promise(next => { resolve = next; });
    return { promise, resolve };
}

function joinBytes(...parts) {
    const length = parts.reduce((total, part) => total + part.length, 0);
    const result = new Uint8Array(length);
    let offset = 0;

    parts.forEach(part => {
        result.set(part, offset);
        offset += part.length;
    });
    return result;
}

function encodeUTF16LE(value) {
    const bytes = new Uint8Array(value.length * 2);

    for (let index = 0; index < value.length; index += 1) {
        const code = value.charCodeAt(index);

        bytes[index * 2] = code & 0xff;
        bytes[index * 2 + 1] = code >> 8;
    }
    return bytes;
}

async function testGPXDecoding() {
    const loader = new GPXLoader();
    const parser = new GPXParser();
    const encoder = new TextEncoder();
    const suffix = encoder.encode(
        "</name><trkseg><trkpt lat=\"35\" lon=\"135\"/>" +
        "</trkseg></trk></gpx>"
    );
    const shiftJisName = new Uint8Array([0x83, 0x65, 0x83, 0x58, 0x83, 0x67]);
    const createFile = bytes => ({
        name: "encoded.gpx",
        size: bytes.length,
        lastModified: 1,
        async arrayBuffer() {
            return bytes.buffer.slice(
                bytes.byteOffset,
                bytes.byteOffset + bytes.byteLength
            );
        }
    });
    const shiftJisBytes = joinBytes(
        encoder.encode(
            "<?xml version=\"1.0\" encoding=\"Windows-31J\"?>" +
            "<gpx version=\"1.1\"><trk><name>"
        ),
        shiftJisName,
        suffix
    );
    const shiftJisText = await loader.decode(createFile(shiftJisBytes));
    const shiftJisResult = parser.parse(shiftJisText, "encoded.gpx");

    assert(shiftJisResult.tracks[0].name === "テスト",
        "Windows-31J Track name was not decoded");
    const summary = new TrackSummaryBuilder().build(
        "encoded.gpx",
        createFile(shiftJisBytes),
        shiftJisResult
    );
    assert(summary.displayName === "テスト",
        "decoded Track name did not reach Discovery summary");

    const replacementXml = encoder.encode(
        "<gpx version=\"1.1\"><trk><name>Broken � name</name>" +
        "<trkseg><trkpt lat=\"35\" lon=\"135\"/></trkseg></trk></gpx>"
    );
    const replacementText = await loader.decode(createFile(replacementXml));
    const replacementResult = parser.parse(
        replacementText,
        "2022-01-02_12-39_Sun_reduce.gpx"
    );
    assert(replacementResult.tracks[0].name.includes("�"),
        "Parser path did not preserve the decoded replacement character");
    const replacementSummary = new TrackSummaryBuilder().build(
        "msx/2022-01-02_12-39_Sun_reduce.gpx",
        {
            ...createFile(replacementXml),
            name: "2022-01-02_12-39_Sun_reduce.gpx"
        },
        replacementResult
    );
    assert(
        replacementSummary.displayName === "2022-01-02_12-39_Sun_reduce.gpx",
        "broken Parser Track name did not fallback to relative filename"
    );
    assert(replacementSummary.trackNames.length === 0,
        "broken Parser Track name remained searchable");

    const utf8Xml = encoder.encode(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>" +
        "<gpx version=\"1.1\"><trk><name>朝練" +
        "</name><trkseg><trkpt lat=\"35\" lon=\"135\"/>" +
        "</trkseg></trk></gpx>"
    );
    const utf8Bom = joinBytes(new Uint8Array([0xef, 0xbb, 0xbf]), utf8Xml);

    assert((await loader.decode(createFile(utf8Bom))).includes("朝練"),
        "UTF-8 BOM Track name was not decoded");

    const utf16Bom = joinBytes(
        new Uint8Array([0xff, 0xfe]),
        encodeUTF16LE(
            "<?xml version=\"1.0\" encoding=\"UTF-16\"?>" +
            "<gpx version=\"1.1\"><trk><name>朝練</name></trk></gpx>"
        )
    );
    assert((await loader.decode(createFile(utf16Bom))).includes("朝練"),
        "UTF-16 BOM Track name was not decoded");

    const implicitShiftJis = joinBytes(
        encoder.encode("<gpx version=\"1.1\"><trk><name>"),
        shiftJisName,
        suffix
    );
    assert((await loader.decode(createFile(implicitShiftJis))).includes("テスト"),
        "invalid UTF-8 did not use safe Shift_JIS fallback");

    const unsupported = encoder.encode(
        "<?xml version=\"1.0\" encoding=\"unsupported\"?>" +
        "<gpx version=\"1.1\"><trk><name>朝練</name></trk></gpx>"
    );
    assert((await loader.decode(createFile(unsupported))).includes("朝練"),
        "unsupported declaration did not preserve UTF-8 fallback");
}

function testView() {
    const view = new TrackInfoView();
    const list = view.element.querySelector(".track-info-list");
    const shell = document.createElement("div");
    const fixed = document.createElement("div");
    const trackList = document.createElement("div");
    const resizeHandle = document.createElement("div");
    const footer = document.createElement("div");
    const mobileLayout = matchMedia(
        "(max-width: 768px), (max-height: 500px) and (pointer: coarse)"
    ).matches;

    shell.className = "sidebar-shell";
    fixed.className = "sidebar-fixed-controls";
    trackList.className = "sidebar";
    resizeHandle.className = "track-info-resize-handle";
    footer.className = "library-sidebar-footer";
    shell.style.height = "500px";
    shell.style.width = "300px";
    shell.append(fixed, trackList, resizeHandle, view.element, footer);
    document.body.append(shell);

    assert(view.element.matches("section.track-info"), "Track Info section missing");
    assert(view.state.getAttribute("aria-live") === "polite", "live status missing");
    assert(view.editButton.disabled, "Edit action is enabled without a Track");
    assert(field(view, "displayName") === "—", "empty state value");
    assert(getComputedStyle(list).display === "none",
        "empty Track Info still reserves its detail list");
    if (mobileLayout) {
        assert(getComputedStyle(view.element).display === "none",
            "empty mobile Track Info remains visible");
    } else {
        assert(getComputedStyle(resizeHandle).display === "none" &&
            view.element.getBoundingClientRect().height > 0 &&
            view.element.getBoundingClientRect().height < 80,
        "empty Track Info did not collapse to a concise area");
    }

    view.showLoading();
    assert(view.state.textContent.includes("読み込み中"), "loading state missing");
    assert(getComputedStyle(list).display === "grid",
        "selected/loading Track Info details remain compacted");
    if (mobileLayout) {
        assert(getComputedStyle(view.element).display === "none",
            "selected mobile Track Info opened instead of compact date UI");
    } else {
        assert(getComputedStyle(resizeHandle).display !== "none" &&
            view.element.getBoundingClientRect().height >= 120,
        "selected Track Info did not restore its normal resizable area");
    }

    view.showEntry(entry());
    let editCalls = 0;
    view.setEditHandler(() => { editCalls += 1; });
    view.setEditPresentation(true);
    view.editButton.click();
    assert(editCalls === 1 && !view.editButton.disabled,
        "selected Track does not expose the direct Edit action");
    assert(field(view, "displayName") === "Morning Ride", "display name");
    assert(field(view, "folderPath") === "trips", "folder path");
    assert(field(view, "resolvedDate") !== "—", "resolved date");
    assert(field(view, "dateSource") === "GPX metadata", "date source");
    assert(field(view, "distance").includes("12.35 km"), "distance format");
    assert(field(view, "pointCount").replace(/\D/g, "") === "1234", "point count");
    assert(field(view, "startTime") !== "—", "start time");
    assert(field(view, "endTime") !== "—", "end time");
    assert(field(view, "duration") === "1時間 1分 1秒", "duration format");
    assert(field(view, "elevationMin").includes("12.3 m"), "minimum elevation");
    assert(field(view, "elevationMax").includes("456.8 m"), "maximum elevation");

    view.showEntry(entry("root.gpx", {
        folderPath: "",
        resolvedDate: null,
        dateSource: DATE_SOURCES.UNKNOWN,
        startTime: null,
        endTime: null,
        duration: null,
        elevationMin: null,
        elevationMax: null
    }));
    assert(field(view, "folderPath") === "Library root", "root Folder label");
    assert(field(view, "resolvedDate") === "—", "unknown date fallback");
    assert(field(view, "duration") === "—", "missing duration fallback");
    assert(field(view, "elevationMin") === "—", "missing elevation fallback");

    view.showEntry(entry("broken.gpx", { status: "error" }));
    assert(view.state.textContent.includes("取得できません"), "error state missing");
    assert(field(view, "displayName") === "Morning Ride", "known error name hidden");
    assert(field(view, "distance") === "—", "failed summary metrics shown");

    view.showUnavailable();
    assert(view.editButton.disabled, "Edit action survived unavailable state");
    assert(field(view, "displayName") === "—" &&
        getComputedStyle(list).display === "none",
    "unavailable Track Info state not cleared or compacted");
    shell.remove();
}

async function testMobileTrackDatePresentation() {

    const mobileLayout = matchMedia(
        "(max-width: 768px), (max-height: 500px) and (pointer: coarse)"
    ).matches;

    assert(formatMobileTrackDate(new Date("2026-08-08T01:02:03Z")) ===
        "2026/08/08", "mobile Track date format changed");
    assert(formatMobileTrackDate(null) === "日付不明",
        "mobile unknown Track date fallback changed");

    if (!mobileLayout) return;

    const mapContainer = document.createElement("section");
    const directPopover = new MobileTrackDatePopover();

    mapContainer.style.cssText =
        "position:relative;width:320px;height:200px;overflow:hidden";
    document.body.append(mapContainer);
    directPopover.attach(mapContainer);

    const points = [
        { x: 0, y: 0 },
        { x: 320, y: 0 },
        { x: 0, y: 200 },
        { x: 320, y: 200 }
    ];

    for (const point of points) {
        assert(directPopover.show(entry(), point, "edge.gpx"),
            "edge Track date was not shown");
        const containerRect = mapContainer.getBoundingClientRect();
        const popoverRect = directPopover.element.getBoundingClientRect();

        assert(popoverRect.left >= containerRect.left &&
            popoverRect.right <= containerRect.right &&
            popoverRect.top >= containerRect.top &&
            popoverRect.bottom <= containerRect.bottom - 35,
        `mobile Track date escaped the map at ${point.x},${point.y}`);
    }
    assert(getComputedStyle(directPopover.element).pointerEvents === "none",
        "mobile Track date consumes map pointer events");
    assert(mapContainer.querySelectorAll(".mobile-track-date-popover").length === 1,
        "multiple mobile Track date bubbles accumulated");
    directPopover.hide();
    assert(directPopover.element.hidden,
        "mobile Track date did not dismiss");
    mapContainer.remove();

    const eventBus = new EventBus();
    const media = {
        matches: true,
        addEventListener() {}
    };
    const displayState = {
        subscribe() {},
        getDisplay() { return null; }
    };
    const modeStore = {
        getMode() { return "folder"; },
        setMode() {},
        setActiveLibrary() {},
        setFilter() {}
    };
    const coordinator = new TrackDiscoveryCoordinator({
        eventBus,
        loader: {
            setLibraryNamespace() {},
            loadSummary() { return Promise.resolve(null); }
        },
        displayState,
        modeStore,
        mobileMedia: media
    });
    const entries = new Map([
        ["first.gpx", entry("first.gpx")],
        ["second.gpx", entry("second.gpx", {
            resolvedDate: new Date("2026-09-21T00:00:00Z")
        })],
        ["unknown.gpx", entry("unknown.gpx", {
            resolvedDate: null, startTime: null, endTime: null,
            lastModified: null, dateSource: DATE_SOURCES.UNKNOWN
        })]
    ]);
    const index = {
        getEntry(path) { return entries.get(path) || null; },
        loadEntry(path) { return Promise.resolve(entries.get(path) || null); },
        getOrderingEntries() { return []; },
        clear() {}
    };
    const fixture = document.createElement("div");
    const sidebar = document.createElement("div");
    const folderTree = document.createElement("ul");
    const map = document.createElement("section");

    sidebar.className = "sidebar";
    map.style.cssText =
        "position:relative;width:320px;height:200px;overflow:hidden";
    sidebar.append(folderTree);
    fixture.append(sidebar, map);
    document.body.append(fixture);
    coordinator.index = index;
    coordinator.trackInfo.index = index;
    coordinator.available = true;
    coordinator.generation = 1;
    coordinator.isCurrent = () => true;
    coordinator.attach({ folderTree, mapContainer: map });
    coordinator.bindEvents();

    eventBus.emit("selection:changed", { path: "first.gpx", reason: "map" });
    eventBus.emit("map:track-clicked", {
        path: "first.gpx", point: { x: 160, y: 100 }
    });
    await Promise.resolve();
    assert(coordinator.trackInfo.element.classList.contains("has-track-info") ===
        false, "mobile map Track tap populated the full Track Info panel");
    assert(coordinator.mobileTrackDate.element.textContent === "2026/08/08",
        "mobile map Track tap did not show the resolved Track date only");

    const popover = coordinator.mobileTrackDate.element;

    eventBus.emit("selection:changed", { path: "second.gpx", reason: "map" });
    eventBus.emit("map:track-clicked", {
        path: "second.gpx", point: { x: 310, y: 10 }
    });
    await Promise.resolve();
    assert(coordinator.mobileTrackDate.element === popover &&
        popover.textContent === "2026/09/21",
    "second Track tap did not move/update the same date popover");

    eventBus.emit("map:background-clicked");
    assert(popover.hidden, "empty map tap did not dismiss Track date");
    eventBus.emit("selection:changed", { path: "unknown.gpx", reason: "map" });
    eventBus.emit("map:track-clicked", {
        path: "unknown.gpx", point: { x: 80, y: 80 }
    });
    await Promise.resolve();
    assert(popover.textContent === "日付不明",
        "unknown resolved Track date did not use its fallback");

    eventBus.emit("map:clear-requested");
    assert(popover.hidden, "clear display retained the mobile Track date");
    eventBus.emit("map:track-clicked", {
        path: "unknown.gpx", point: { x: 80, y: 80 }
    });
    await Promise.resolve();
    eventBus.emit("driving-mode:changed", { active: true });
    assert(popover.hidden, "Driving Mode retained the mobile Track date");

    eventBus.emit("selection:changed", { path: "first.gpx", reason: "tree" });
    await Promise.resolve();
    assert(popover.hidden,
        "tree selection fabricated a mobile map Track date position");
    eventBus.emit("map:track-clicked", {
        path: "first.gpx", point: { x: 100, y: 100 }
    });
    await Promise.resolve();
    coordinator.clearLibrary();
    assert(popover.hidden, "Library clear retained the mobile Track date");
    fixture.remove();
}

async function testIndexEntryLoad() {
    let loadCount = 0;
    const summary = entry();
    const loader = {
        setLibraryNamespace() {},
        async loadSummary() { loadCount += 1; return summary; }
    };
    const sourceResolver = {
        resolve: path => ({
            status: "ready",
            relativePath: path,
            actualFileHandle: { kind: "file", async getFile() {} }
        })
    };
    const index = new LibraryDiscoveryIndexService({
        loader, sourceResolver
    });

    index.setLibrary({
        generation: 1,
        fileEntries: [{ path: summary.relativePath, fileHandle: {} }]
    });
    const [first, second] = await Promise.all([
        index.loadEntry(summary.relativePath),
        index.loadEntry(summary.relativePath)
    ]);
    assert(first === summary && second === summary, "entry load result");
    assert(loadCount === 1, "entry load was not deduplicated");
    assert(index.getEntry(summary.relativePath) === summary, "entry not indexed");
    assert(index.getStatus() === "idle", "single entry load started full build");
    assert(await index.loadEntry("missing.gpx") === null, "stale path not ignored");

    const wait = deferred();
    const staleIndex = new LibraryDiscoveryIndexService({
        loader: {
            setLibraryNamespace() {},
            loadSummary() { return wait.promise; }
        },
        sourceResolver
    });
    staleIndex.setLibrary({
        generation: 1,
        fileEntries: [{ path: summary.relativePath, fileHandle: {} }]
    });
    const staleLoad = staleIndex.loadEntry(summary.relativePath);
    staleIndex.setLibrary({ generation: 2, fileEntries: [] });
    wait.resolve(summary);
    assert(await staleLoad === null, "old Library summary was projected");
    assert(staleIndex.getEntries().length === 0, "stale entry mixed into new Library");
}

async function testMobileCachedDateRecovery() {
    const eventBus = new EventBus();
    const loads = [];
    const ready = new Set();
    const paths = [
        "trips/2026_12_05.gpx", "trips/2022_1229-2022_1230.gpx",
        "trips/point-only.gpx", "trips/modified-only.gpx",
        "trips/2026_02_30.gpx", "trips/unknown.gpx",
        "trips/canonical_20261206.gpx", "trips/2026_12_07.gpx"
    ];
    const handles = new Map(paths.map(path => [path, {
        kind: "file", name: path.split("/").pop(), provisional: true,
        async getFile() { throw new Error("provisional GPX must not be read"); }
    }]));
    const entries = paths.map(path => entry(path, {
        originalFileName: path.split("/").pop(),
        resolvedDate: null, startTime: null, endTime: null,
        lastModified: null, dateSource: DATE_SOURCES.UNKNOWN,
        metadataComplete: false
    }));
    entries[2] = entry(paths[2], {
        resolvedDate: null, startTime: new Date("2026-10-03T01:00:00Z"),
        dateSource: DATE_SOURCES.UNKNOWN, lastModified: null
    });
    entries[3] = entry(paths[3], {
        resolvedDate: null, startTime: null,
        dateSource: DATE_SOURCES.UNKNOWN,
        lastModified: new Date("2026-10-04T01:00:00Z").getTime()
    });
    entries[6] = entry(paths[6], {
        originalFileName: "unavailable.gpx", resolvedDate: null,
        startTime: null, lastModified: null, dateSource: DATE_SOURCES.UNKNOWN
    });
    entries[7] = entry(paths[7], {
        originalFileName: "2026_12_07.gpx", metadataComplete: true,
        resolvedDate: new Date("2026-11-15T01:00:00Z")
    });
    const actualSummary = entry(paths[0], {
        originalFileName: "2026_12_05.gpx", metadataComplete: true,
        resolvedDate: new Date("2026-12-04T01:00:00Z")
    });
    const wait = deferred();
    const staleWait = deferred();
    const coordinator = new TrackDiscoveryCoordinator({
        eventBus,
        loader: {
            setLibraryNamespace() {},
            loadSummary(path) {
                loads.push(path);
                return path === paths[0] ? wait.promise : staleWait.promise;
            }
        },
        displayState: { subscribe() {}, getDisplay() { return null; } },
        modeStore: {
            getMode() { return "folder"; }, setMode() {},
            setActiveLibrary() {}, setFilter() {}
        },
        mobileMedia: { matches: true, addEventListener() {} }
    });
    coordinator.setSourceResolver({
        resolve(path) {
            return ready.has(path)
                ? { status: "ready", relativePath: path,
                    actualFileHandle: { kind: "file", name: handles.get(path).name,
                        async getFile() { throw new Error("summary test stub only"); } } }
                : { status: "unavailable", reason: "provisional-only", relativePath: path };
        }
    });
    const fixture = document.createElement("div");
    const sidebar = document.createElement("aside");
    const tree = document.createElement("ul");
    const map = document.createElement("section");
    sidebar.className = "sidebar";
    sidebar.append(tree);
    map.style.cssText = "position:relative;width:320px;height:200px";
    fixture.append(sidebar, map);
    document.body.append(fixture);
    coordinator.attach({ folderTree: tree, mapContainer: map });
    coordinator.bindEvents();
    coordinator.setProvisionalLibrary({
        namespace: "mobile-date-recovery", libraryId: "mobile-date-recovery",
        fileEntries: paths.map(path => ({ path, fileHandle: handles.get(path) })),
        entries, mode: "folder", filter: {}
    });
    const tap = path => {
        eventBus.emit("selection:changed", { path, reason: "map" });
        eventBus.emit("map:track-clicked", { path, point: { x: 160, y: 100 } });
    };
    const settle = () => new Promise(resolve => setTimeout(resolve, 0));
    const popover = coordinator.mobileTrackDate.element;
    for (const [index, expected] of [
        [0, "2026/12/05"], [1, "2022/12/29"], [2, "2026/10/03"],
        [3, "2026/10/04"], [4, "日付不明"], [5, "日付不明"],
        [6, "2026/12/06"], [7, "2026/11/15"]
    ]) {
        tap(paths[index]);
        await settle();
        assert(popover.textContent === expected,
            `cached mobile date did not resolve ${paths[index]}: ${popover.textContent}`);
    }
    assert(loads.length === 0, "provisional date fallback read GPX content");
    assert(coordinator.index.getEntry(paths[0]).resolvedDate === null,
        "presentation fallback mutated the incomplete cached summary");
    ready.add(paths[0]);
    tap(paths[0]);
    await settle();
    assert(popover.textContent === "2026/12/05",
        "date fallback disappeared while the actual summary was loading");
    assert(loads.length === 1 && loads[0] === paths[0],
        "selected incomplete date did not load exactly one actual summary");
    wait.resolve(actualSummary);
    await settle();
    assert(popover.textContent === "2026/12/04" &&
        coordinator.index.getEntry(paths[0]) === actualSummary,
    "actual GPX date did not replace the provisional filename fallback");
    tap(paths[0]);
    await settle();
    assert(loads.length === 1, "complete selected summary was unnecessarily reloaded");
    ready.add(paths[6]);
    tap(paths[6]);
    await settle();
    assert(popover.textContent === "2026/12/06" && loads.length === 2,
        "another incomplete Track was not resolved independently");
    tap(paths[7]);
    staleWait.resolve(entry(paths[6], {
        metadataComplete: true, resolvedDate: new Date("2026-12-01T01:00:00Z")
    }));
    await settle();
    assert(popover.dataset.trackPath === paths[7] && popover.textContent === "2026/11/15",
        "stale date hydration replaced the newly selected Track");
    fixture.remove();
}

async function testCoordinator() {
    const first = entry("first.gpx");
    const second = entry("second.gpx", { displayName: "Second" });
    const wait = deferred();
    const calls = [];
    const view = {
        element: document.createElement("section"),
        showEmpty() { calls.push("empty"); },
        showLoading() { calls.push("loading"); },
        showUnavailable() { calls.push("unavailable"); },
        showEntry(value) { calls.push(`entry:${value.displayName}`); }
    };
    const entries = new Map([[second.relativePath, second]]);
    const index = {
        getEntry(path) { return entries.get(path) || null; },
        loadEntry(path) {
            if (path === first.relativePath) return wait.promise;
            if (path === "failure.gpx") return Promise.reject(new Error("failed"));
            return Promise.resolve(null);
        }
    };
    const coordinator = new TrackInfoCoordinator({ index, view });

    coordinator.setLibrary({ generation: 1, isCurrent: () => true });
    const staleRequest = coordinator.setSelectedPath(first.relativePath);
    assert(calls.at(-1) === "loading", "selection did not show loading immediately");
    assert(await coordinator.setSelectedPath(second.relativePath), "cached entry failed");
    assert(calls.at(-1) === "entry:Second", "cached entry not shown immediately");
    wait.resolve(first);
    assert(await staleRequest === false, "stale selection request committed");
    assert(calls.at(-1) === "entry:Second", "stale selection replaced current info");

    assert(!await coordinator.setSelectedPath("stale.gpx"), "missing path accepted");
    assert(calls.at(-1) === "unavailable", "missing path state");
    assert(!await coordinator.setSelectedPath("failure.gpx"), "load failure accepted");
    assert(calls.at(-1) === "unavailable", "failure state");
    assert(!await coordinator.setSelectedPath(null), "empty selection accepted");
    assert(calls.at(-1) === "empty", "selection clear did not show empty state");
    coordinator.clearLibrary();
    assert(calls.at(-1) === "empty", "Library clear did not clear Track Info");
    assert(!await coordinator.setSelectedPath(second.relativePath),
        "stale selection after Library clear was accepted");
    assert(calls.at(-1) === "unavailable",
        "stale selection after Library clear was displayed");
}

try {
    await testMobileCachedDateRecovery();
    testView();
    await testMobileTrackDatePresentation();
    await testGPXDecoding();
    await testIndexEntryLoad();
    await testCoordinator();
    output.textContent = `PASS: ${assertions} assertions`;
} catch (error) {
    output.textContent = `FAIL after ${assertions} assertions: ${error.stack || error}`;
}
