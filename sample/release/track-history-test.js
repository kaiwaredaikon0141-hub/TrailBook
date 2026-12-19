import Config from "../../src/js/core/Config.js";
import EventBus from "../../src/js/core/EventBus.js";
import LibraryTrackCatalog from "../../src/js/core/LibraryTrackCatalog.js";
import TrackHistoryCoordinator from "../../src/js/core/TrackHistoryCoordinator.js";
import TrackSourceResolver from "../../src/js/core/TrackSourceResolver.js";
import LayerManager from "../../src/js/map/LayerManager.js";
import { DATE_SOURCES } from "../../src/js/models/TrackDiscoveryEntry.js";
import GPXGeometryLoader from "../../src/js/services/GPXGeometryLoader.js";
import GPXParser from "../../src/js/services/GPXParser.js";
import TrackHistoryComparison, {
    selectedTrackDate, wasDrivenEarlier
} from "../../src/js/services/TrackHistoryComparison.js";
import DisplayState from "../../src/js/state/DisplayState.js";
import SelectionState from "../../src/js/state/SelectionState.js";
import MapView from "../../src/js/ui/MapView.js";
import TrackEditingPanel from "../../src/js/ui/TrackEditingPanel.js";
import TrackInfoView from "../../src/js/ui/TrackInfoView.js";

const output = document.getElementById("result");
let assertions = 0;
function assert(condition, message) {
    assertions += 1;
    if (!condition) throw new Error(message);
}

const geometry = (...segments) => ({ tracks: [{ segments: segments.map(segment => ({
    points: segment.map(([latitude, longitude]) => ({ latitude, longitude }))
})) }], waypoints: [] });
const selected = geometry([[35, 135], [35, 135.006]]);
const oldRoute = [[35.00005, 135.003], [35.00005, 135]];
const crossing = [[34.999, 135.005], [35.001, 135.005]];
const newerRoute = [[35, 135], [35, 135.006]];

function testComparison() {
    const comparison = new TrackHistoryComparison(selected);
    assert(comparison.compare(geometry(oldRoute, crossing)), "historical line was unusable");
    const result = comparison.result();
    assert(result.newMeters > 235 && result.newMeters < 275 &&
        result.totalMeters > 545 && result.totalMeters < 550,
    "reverse-direction overlap, close GPS shift or distance was wrong");
    assert(result.lines.length === 1 && result.lines[0].at(-1)[1] > 135.0059,
        "perpendicular crossing broke the highlighted line");
    const farParallel = new TrackHistoryComparison(selected);
    farParallel.compare(geometry([[35.0005, 135], [35.0005, 135.006]]));
    assert(farParallel.result().newMeters === farParallel.result().totalMeters,
        "a distant parallel road counted as the same route");
    farParallel.compare(selected);
    assert(!farParallel.result().lines.length && farParallel.result().newMeters === 0,
        "a fully driven route still shows a new section");
    const segmented = new TrackHistoryComparison(geometry(
        [[35, 135], [35, 135.001]], [[35, 135.005], [35, 135.006]]
    ));
    assert(segmented.result().lines.length === 2 && segmented.result().totalMeters < 185,
        "a GPX segment boundary was joined");
    const gap = new TrackHistoryComparison(geometry([[35, 135], [35, 137], [35, 137.001]]));
    assert(gap.result().gaps === 1 && gap.result().totalMeters < 95 &&
        gap.result().lines.length === 1, "GPS jump invented a straight road");
    const dateline = new TrackHistoryComparison(geometry([[35, 179.999], [35, -179.999]]));
    assert(dateline.result().totalMeters > 175 && dateline.result().totalMeters < 185,
        "antimeridian turned a short segment into a long gap");

    const target = selectedTrackDate({ startTime: new Date(2026, 5, 12, 12) });
    assert(wasDrivenEarlier({ endTime: new Date(2026, 5, 12, 11) }, target) === true,
        "certain older Track on the same day was excluded");
    assert(wasDrivenEarlier({ endTime: new Date(2026, 5, 12, 13) }, target) === false,
        "newer or overlapping Track was considered historical");
    assert(wasDrivenEarlier({ dateSource: DATE_SOURCES.FILE_NAME,
        resolvedDate: new Date(2026, 5, 12) }, target) === null,
    "a same-day filename date invented a recording order");
    assert(wasDrivenEarlier({ dateSource: DATE_SOURCES.FILE_NAME,
        resolvedDate: new Date(2026, 5, 11) }, target) === true,
    "a dated older filename was not a usable date source");
    assert(selectedTrackDate({ dateSource: DATE_SOURCES.FILE_MODIFIED,
        resolvedDate: new Date(2026, 5, 11) }) === null, "file modified time became a ride date");
}

function testMatchGapSmoothing() {
    const toPoint = meters => [35, 135 + meters / (111195 * Math.cos(35 * Math.PI / 180))];
    const segment = (...meters) => meters.map(toPoint);
    const road = geometry(segment(0, 400));
    const short = new TrackHistoryComparison(road);
    short.compare(geometry(segment(0, 140), segment(220, 400)));
    assert(short.result().newMeters === 0 && short.result().lines.length === 0,
        "short unmatched gap between driven portions still highlighted");
    const long = new TrackHistoryComparison(road);
    long.compare(geometry(segment(0, 140), segment(280, 400)));
    assert(long.result().newMeters >= 80 && long.result().lines.length === 1,
        "genuinely unmatched stretch was smoothed away");
    const ends = new TrackHistoryComparison(road);
    ends.compare(geometry(segment(60, 340)));
    assert(ends.result().newMeters > 45 && ends.result().lines.length === 2,
        "short open-ended sections were smoothed away");
    const segments = new TrackHistoryComparison(geometry(segment(0, 200), segment(200, 400)));
    segments.compare(geometry(segment(0, 145), segment(255, 400)));
    assert(segments.result().lines.length === 2,
        "short unmatched sections were merged across a GPX segment boundary");
    const gaps = new TrackHistoryComparison(geometry(segment(0, 200, 6000, 400, 600)));
    gaps.compare(geometry(segment(0, 145), segment(455, 600)));
    assert(gaps.result().gaps === 2 && gaps.result().lines.length === 2,
        "short unmatched sections were smoothed across skipped GPS jumps");
}

async function until(predicate) {
    for (let attempt = 0; attempt < 300 && !predicate(); attempt += 1) {
        await new Promise(resolve => setTimeout(resolve, 10));
    }
    if (!predicate()) throw new Error("Timed out waiting for history UI");
}

async function testViewer() {
    const makeFile = (name, coords, day) => new File([
        `<gpx><trk><trkseg>${coords.map(([lat, lon]) =>
            `<trkpt lat="${lat}" lon="${lon}">${day ? `<time>${day}T12:00:00Z</time>` : ""}</trkpt>`
        ).join("")}</trkseg></trk></gpx>`
    ], name);
    const files = [
        makeFile("current.gpx", newerRoute, "2026-06-12"),
        makeFile("old.gpx", oldRoute, "2025-06-12"),
        makeFile("future.gpx", newerRoute, "2026-06-13"),
        makeFile("undated.gpx", newerRoute),
        makeFile("cloud.gpx", newerRoute)
    ];
    const [currentPath, oldPath, futurePath, , cloudPath] = files.map(file => file.name);
    const read = [];
    const entries = files.map(file => ({
        relativePath: file.name,
        fileHandle: { kind: "file", name: file.name,
            ...(file.name === cloudPath ? { driveEntry: { size: file.size, modifiedTime: "2024-01-01" } } : {}),
            async getFile() { read.push(file.name); return file; }
        }
    }));
    const identity = "local:history";
    const catalog = new LibraryTrackCatalog();
    catalog.replaceFromCompleteScan(identity, entries);
    const loader = new GPXGeometryLoader({
        parser: new GPXParser(), repository: { getWithSummary: async () => null, set: async () => true }
    });
    loader.setLibraryNamespace(identity);
    loader.setSourceResolver(new TrackSourceResolver({ catalog, getLibraryIdentity: () => loader.namespace }));
    const eventBus = new EventBus(), displayState = new DisplayState(), selectionState = new SelectionState();
    const mapView = new MapView(Config, eventBus);
    const map = L.map(document.getElementById("map")).setView([35, 135], 14);
    mapView.layerManager = new LayerManager(map, Config.map);
    const view = new TrackEditingPanel();
    view.attach(map.getContainer());
    const info = new TrackInfoView();
    document.body.append(info.element);
    let blocker = null;
    const coordinator = new TrackHistoryCoordinator({
        eventBus, view, selectionState, displayState, mapView, catalog,
        loader: { loadForHistory: async path => {
            if (blocker && path === oldPath) await blocker;
            return loader.loadForHistory(path);
        } }
    });
    const select = path => {
        selectionState.select(path);
        eventBus.emit("selection:changed", { path });
        info.showEntry({ status: "ready", displayName: path });
    };
    assert(view.historyButton.disabled && read.length === 0, "startup performed a comparison");
    for (const path of [currentPath, futurePath]) {
        displayState.registerFile(path, {}, "#777777");
        displayState.setChecked(path, true);
        displayState.setLoaded(path, selected);
        mapView.layerManager.displayGPX(path, selected);
    }
    select(currentPath);
    assert(read.length === 0, "selecting a Track started background history scans");
    if (matchMedia("(max-width: 768px), (max-height: 500px) and (pointer: coarse)").matches) {
        assert(view.historyButton.hidden && view.historyButton.disabled &&
            getComputedStyle(view.historyButton).display === "none" &&
            !await coordinator.toggle() && read.length === 0, "mobile could run desktop history");
        map.remove();
        return;
    }
    assert(!view.historyButton.hidden && !view.historyButton.disabled, "desktop control is unavailable");
    assert(!view.element.hidden && view.editButton.hidden &&
        view.historyButton.closest(".track-editor") === view.element &&
        !info.element.querySelector(".track-info-focus, .track-info-history"),
    "map actions require write access, or remain duplicated in Track Info");
    const center = map.getCenter(), zoom = map.getZoom();
    const group = mapView.layerManager.layers.get(currentPath).trackLayerGroup;
    view.historyButton.click();
    assert(view.historyButton.textContent === "比較を中止", "busy state is not cancellable");
    await until(() => !coordinator.job);
    assert(coordinator.active && view.historyStatus.textContent.includes("過去 1 件") &&
        view.historyStatus.textContent.includes("2 件は比較外"),
    "excluded dates and unavailable cache were not reported accurately");
    assert(read.includes(oldPath) && !read.includes(cloudPath), "unchecked history missing or Drive downloaded");
    const overlay = group.getLayers().at(-1);
    assert(map.hasLayer(overlay) && overlay.getLayers().length === 2 &&
        overlay.getLayers().every(line => !line.options.interactive) &&
        overlay.getLayers()[1].getLatLngs()[0].at(-1).lng > 135.0059,
    "real Leaflet overlay did not preserve the unvisited tail or intercept-free interaction");
    assert(map.getZoom() === zoom && map.getCenter().equals(center) &&
        selectionState.getSelectedPath() === currentPath && !displayState.getDisplay(oldPath),
    "analysis changed viewport, selection or visibility");
    mapView.setTrackTimeVisible(currentPath, false);
    assert(!map.hasLayer(overlay), "history overlay escaped time filter");
    mapView.clearTrackTimeVisibility();
    assert(map.hasLayer(overlay), "history overlay did not return with selected Track");
    select(futurePath);
    assert(!map.hasLayer(overlay) && !coordinator.active, "switching selection left old highlight");

    select(currentPath);
    let release;
    blocker = new Promise(resolve => { release = resolve; });
    const cancelled = coordinator.toggle();
    view.historyButton.click();
    release();
    assert(!await cancelled && !coordinator.active && group.getLayers().length === 1,
        "cancelled work published a stale overlay");
    assert(await coordinator.toggle(), "comparison could not restart after cancellation");
    eventBus.emit("library:track-history-invalidated");
    assert(!coordinator.active && !coordinator.job && group.getLayers().length === 1,
        "Library mutation left highlight active");
    map.remove();
}

async function testLoaderLibraryBoundary() {
    let release;
    const pending = new Promise(resolve => { release = resolve; });
    const fileHandle = { kind: "file", name: "x.gpx", async getFile() { return pending; } };
    const cacheReads = [], cacheWrites = [];
    const loader = new GPXGeometryLoader({
        parser: new GPXParser(),
        repository: {
            async getWithSummary(namespace) { cacheReads.push(namespace); return null; },
            async set(namespace) { cacheWrites.push(namespace); return true; }
        }
    });
    loader.setLibraryNamespace("old");
    loader.setSourceResolver({ resolve: () => ({ status: "ready", relativePath: "x.gpx", actualFileHandle: fileHandle }) });
    const comparison = loader.loadForHistory("x.gpx");
    loader.setLibraryNamespace("new");
    release(new File(["<gpx><trk><trkseg><trkpt lat='35' lon='135'/></trkseg></trk></gpx>"], "x.gpx"));
    assert(await comparison === null && !cacheReads.length && !cacheWrites.length,
        "an in-flight analysis read or populated the replacement Library's cache");
}

try {
    testComparison();
    testMatchGapSmoothing();
    await testViewer();
    await testLoaderLibraryBoundary();
    output.textContent = `PASS: ${assertions} assertions`;
} catch (error) {
    output.textContent = `FAIL after ${assertions} assertions\n${error.stack}`;
    throw error;
}
