import Config from "../../src/js/core/Config.js";
import EventBus from "../../src/js/core/EventBus.js";
import LibraryTrackCatalog from "../../src/js/core/LibraryTrackCatalog.js";
import RoadHistoryCoordinator from "../../src/js/core/RoadHistoryCoordinator.js";
import { DATE_SOURCES } from "../../src/js/models/TrackDiscoveryEntry.js";
import { compareRoadHistoryEntries, nearestRoadMatch, roadHistoryEntry } from "../../src/js/services/RoadHistoryMatch.js";
import DisplayState from "../../src/js/state/DisplayState.js";
import MapView from "../../src/js/ui/MapView.js";
import RoadHistoryPanel from "../../src/js/ui/RoadHistoryPanel.js";
import TrackEditingPanel from "../../src/js/ui/TrackEditingPanel.js";

const output = document.getElementById("result");
let assertions = 0;
function assert(condition, message) {
    assertions += 1;
    if (!condition) throw new Error(message);
}
const line = (...segments) => ({
    tracks: [{ segments: segments.map(segment => ({ points: segment.map(([latitude, longitude]) =>
        ({ latitude, longitude })) })) }],
    waypoints: []
});
const point = L.latLng(35, 135);
const nearby = line([[35.00015, 134.998], [35.00015, 135.002]]);
const distant = line([[35.001, 134.998], [35.001, 135.002]]);

function testSearchMath() {
    const distance = nearestRoadMatch(nearby, point)?.distance;
    assert(distance > 16 && distance < 18, "failed to match middle of a line far from its vertices");
    assert(nearestRoadMatch(distant, point) === null, "distant road reported as nearby");
    assert(nearestRoadMatch(line(
        [[35, 134.997], [35, 134.999]], [[35, 135.001], [35, 135.003]]
    ), point) === null, "a nonexistent line joined two separate GPX sections");
    assert(nearestRoadMatch(line([[35, 134], [35, 136]]), point) === null,
        "a long GPS jump was treated as a driven road");
    assert(nearestRoadMatch(line([[35, 179.999], [35, -179.999]]), { lat: 35, lng: 180 })?.distance < 0.01,
        "nearby road across the antimeridian was lost");
    const known = roadHistoryEntry("CRF250RALLY/2026/route.gpx", { distance: 6 }, { dateSource: DATE_SOURCES.FILE_NAME,
        resolvedDate: new Date(2026, 4, 11), displayName: "峠" });
    const unknown = roadHistoryEntry("foo.gpx", { distance: 1 }, {
        dateSource: DATE_SOURCES.FILE_MODIFIED, resolvedDate: new Date(2026, 5, 11)
    });
    assert(known.vehicle === "CRF250RALLY" && known.name === "峠" && known.date &&
        unknown.vehicle.startsWith("車両不明") && unknown.date === null &&
        compareRoadHistoryEntries(known, unknown) < 0,
    "vehicle label, original name, date fallback or ordering was incorrect");
    const timed = line([[35, 134.9998], [35, 135.001]]);
    const logged = Date.parse("2026-06-12T06:00:00Z");
    timed.tracks[0].segments[0].points[0].time = logged;
    const row = roadHistoryEntry("tour/long.gpx", nearestRoadMatch(timed, point), {
        startTime: new Date(2026, 5, 10)
    });
    assert(row.date?.getTime() === logged && row.dateLabel.includes("付近"),
        "nearby recorded time was overwritten by the multi-day Track start time");
}

async function until(predicate) {
    for (let attempt = 0; attempt < 200 && !predicate(); attempt += 1) {
        await new Promise(resolve => setTimeout(resolve, 10));
    }
    if (!predicate()) throw new Error("Timed out waiting for road history");
}

async function testMode() {
    const eventBus = new EventBus();
    const displayState = new DisplayState();
    const catalog = new LibraryTrackCatalog();
    const map = new MapView(Config, eventBus);
    document.getElementById("host").append(map.element);
    map.setBaseMap("none");
    map.initialize();
    assert(map.map, "Leaflet map startup failed");
    map.map.setView(point, 16);
    const editor = new TrackEditingPanel();
    editor.attach(map.element);
    const view = new RoadHistoryPanel();
    const reads = [];
    const [older, newer, outlier, unreadable, undated] = [
        "CRF/古い.gpx", "ZRX/新しい.gpx", "遠い.gpx", "読めない.gpx", "ルート直下.gpx"
    ];
    const fixtures = new Map([
        [older, { result: nearby, summary: { startTime: new Date(2025, 5, 10) } }],
        [newer, { result: nearby, summary: { startTime: new Date(2026, 5, 20) } }],
        [outlier, { result: distant }], [undated, { result: nearby }]
    ]);
    let hold = null, open = 0, maxOpen = 0;
    const coordinator = new RoadHistoryCoordinator({
        eventBus, displayState, mapView: map, catalog, host: editor, view,
        loader: { async loadForHistory(path) {
            reads.push(path);
            maxOpen = Math.max(maxOpen, ++open);
            try {
                if (hold) await hold;
                if (path === unreadable) throw new Error("Unreadable");
                return fixtures.get(path);
            } finally { open -= 1; }
        } }
    });
    let backgrounds = 0, tracks = 0;
    const selections = [];
    eventBus.on("map:background-clicked", () => backgrounds++);
    eventBus.on("map:track-clicked", () => tracks++);
    eventBus.on("gpx:selection-requested", entry => selections.push(entry));
    assert(editor.element.hidden && view.element.hidden && reads.length === 0,
        "road history started before the Library was opened");
    catalog.replaceFromCompleteScan("local:road", [older, newer, outlier, unreadable, undated].map(relativePath => ({
        relativePath, fileHandle: { kind: "file", getFile() { throw new Error("Unexpected direct read"); } }
    })));
    eventBus.emit("library:source-changed");
    map.displayGPX(older, nearby);
    if (matchMedia("(max-width: 768px), (max-height: 500px) and (pointer: coarse)").matches) {
        assert(view.element.hidden && editor.element.getClientRects().length === 0 &&
            !coordinator.toggle(), "desktop road search leaked into mobile layout");
        map.map.fire("click", { latlng: point });
        assert(backgrounds === 1 && !reads.length, "mobile road search intercepted ordinary clicks");
        map.map.remove();
        return;
    }
    assert(!editor.element.hidden && editor.editButton.hidden && !view.element.hidden &&
        view.element.closest(".track-editor") === editor.element,
    "road lookup required a writable Library or selected Track");
    map.map.fire("click", { latlng: point });
    assert(backgrounds === 1 && !reads.length, "normal map click started a history lookup");
    view.toggle.click();
    assert(map.element.classList.contains("is-road-history-picking") &&
        view.toggle.getAttribute("aria-pressed") === "true" && !reads.length,
    "enabling the picker started work or failed to show active state");
    map.map.fire("click", { latlng: point });
    await until(() => !coordinator.running);
    const buttons = [...view.list.querySelectorAll("button")];
    assert(backgrounds === 1 && buttons.map(button => button.dataset.historyPath).join("|") ===
        [newer, older, undated].join("|"), "picking cleared selection or results ignored date order/visibility");
    assert(view.list.textContent.includes("ZRX") && view.list.textContent.includes("CRF") &&
        view.list.textContent.includes("記録開始") && view.list.textContent.includes("日付不明") &&
        view.status.textContent.includes("読み込めなかった1件"), "missing date, vehicle or coverage disclosure");
    buttons[0].click();
    assert(selections[0]?.path === newer && selections[0]?.source === "search" &&
        !displayState.getDisplay(newer), "result click changed the GPX checkbox or skipped canonical selection");
    assert(map.map.hasLayer(coordinator.marker), "search location was not marked");

    let release;
    hold = new Promise(resolve => { release = resolve; });
    const before = reads.length;
    const visible = map.layerManager.layers.get(older).segments[0].mainLayer;
    visible.fire("click", { latlng: L.latLng(35.00015, 135) });
    await until(() => reads.length > before);
    map.map.fire("click", { latlng: L.latLng(36, 135) });
    hold = null;
    release();
    await until(() => !coordinator.running);
    assert(tracks === 0 && backgrounds === 1 && maxOpen === 1 &&
        !view.list.childElementCount && view.status.textContent.includes("ありません"),
    "Track line click used normal selection, stale search won, or concurrent searches overlapped");
    view.toggle.click();
    visible.fire("click", { latlng: point });
    map.map.fire("click", { latlng: point });
    assert(tracks === 1 && backgrounds === 2 && !coordinator.marker &&
        !map.element.classList.contains("is-road-history-picking"),
    "closing road picker did not restore ordinary map and Track click behavior");
    const counted = reads.length;
    view.toggle.click();
    map.setSelectionInteractionEnabled(false);
    map.map.fire("click", { latlng: point });
    assert(reads.length === counted && !coordinator.running, "picker replaced editing click guard");
    map.setSelectionInteractionEnabled(true);
    catalog.clear();
    eventBus.emit("library:source-changed");
    assert(!coordinator.active && editor.element.hidden && view.element.hidden,
        "switching away from a Library retained stale road results or picker");
    map.map.remove();
}

try {
    testSearchMath();
    await testMode();
    output.textContent = `PASS: ${assertions} assertions`;
} catch (error) {
    output.textContent = `FAIL after ${assertions} assertions\n${error.stack}`;
    throw error;
}
