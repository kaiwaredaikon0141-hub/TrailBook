import App from "../../src/js/core/App.js";
import { applyFolderDisplayBatch } from "../../src/js/core/FolderDisplayBatch.js";
import DisplayState from "../../src/js/state/DisplayState.js";
import Folder from "../../src/js/models/Folder.js";
import Library from "../../src/js/models/Library.js";
import TrackDiscoveryEntry, { DATE_SOURCES } from "../../src/js/models/TrackDiscoveryEntry.js";
import ViewStateStore from "../../src/js/services/ViewStateStore.js";
import DiscoveryViewStateStore from "../../src/js/services/DiscoveryViewStateStore.js";

const output = document.getElementById("result");
let assertions = 0;
function assert(condition, message) {
    assertions += 1;
    if (!condition) throw new Error(message);
}
const flush = () => new Promise(resolve => setTimeout(resolve, 0));
const storage = () => {
    const values = new Map();
    return { getItem: key => values.get(key) ?? null,
        setItem: (key, value) => values.set(key, value) };
};
const samePaths = (first, second) => [...first].sort().join("|") === [...second].sort().join("|");

function testExclusiveBatch() {
    const state = new DisplayState();
    state.setLibrary({ name: "batch" });
    ["a.gpx", "b.gpx", "unknown.gpx"].forEach(path => state.registerFile(path, { name: path }, "#123456"));
    state.prepareDisplayBatch(["a.gpx", "b.gpx", "unknown.gpx"], true);
    const generation = state.getLibraryGeneration();
    const aRequest = state.getDisplay("a.gpx").requestId;
    const bRequest = state.getDisplay("b.gpx").requestId;
    let publications = 0;
    state.subscribe(change => {
        publications += 1;
        assert(change.change === "display-batch" && samePaths(state.getCheckedPaths(), ["a.gpx"]),
            "subscriber observed a partially applied exclusive selection");
    });
    const result = state.prepareDisplayBatch(["a.gpx"], true, { exclusive: true });
    assert(publications === 1 && result.paths.length === 2, "exclusive change was not one atomic publication");
    assert(state.isCurrentRequest("a.gpx", aRequest, generation), "in-progress target was unnecessarily restarted");
    assert(!state.isCurrentRequest("b.gpx", bRequest, generation), "old off-year geometry completion is still current");
    assert(state.prepareDisplayBatch([], true, { exclusive: true }).paths.length === 0 &&
        state.prepareDisplayBatch(["missing.gpx"], true, { exclusive: true }).paths.length === 0 &&
        state.prepareDisplayBatch(["a.gpx"], false, { exclusive: true }).paths.length === 0 &&
        publications === 1, "invalid exclusive request cleared an existing display");
}

function testExclusiveBatchScale() {
    const state = new DisplayState();
    const files = Array.from({ length: 1123 }, (_, index) => ({
        path: `bulk/${index}.gpx`, fileHandle: { name: `${index}.gpx` }
    }));
    state.restoreSnapshotLibrary({ name: "large" }, files,
        files.map(file => ({ path: file.path, result: { tracks: [] } })));
    let publications = 0, treeUpdates = 0, starts = 0, stops = 0, refocuses = 0;
    state.subscribe(() => { publications += 1; });
    const app = {
        displayState: state, getColor: () => "#123456",
        treeView: { setDisplayBatch() { treeUpdates += 1; } },
        startDisplay(_path, _handle, options) { starts += 1; assert(!options.refocus && options.prepared, "year ON refocused the map"); },
        stopDisplay(_path, options) { stops += 1; assert(!options.refocus && options.prepared, "year OFF refocused the map"); },
        scheduleRefocus() { refocuses += 1; }, updateDisplayStatus() {}
    };
    const selected = files.slice(0, 47);
    const first = applyFolderDisplayBatch(app, { fileEntries: selected, checked: true, exclusive: true });
    assert(samePaths(state.getCheckedPaths(), selected.map(file => file.path)), "1123-Track selection retained off-year Tracks");
    assert(publications === 1 && treeUpdates === 1 && stops === 1076 && starts === 0 && refocuses === 0,
        "large year-only action amplified notifications, reloaded visible targets, or changed the map");
    assert(first.geometryLoadRequestCount === 0, "warm year-only selection loaded GPX geometry");
    const again = applyFolderDisplayBatch(app, { fileEntries: selected, checked: true, exclusive: true });
    assert(again.changedTrackCount === 0 && publications === 1 && treeUpdates === 1,
        "same year action was not idempotent");
}

async function testProductionYearAction() {
    let fileReads = 0, fileWrites = 0;
    const app = new App();
    app.viewStateStore = new ViewStateStore({ ...app.config.viewState, storage: storage() });
    app.viewStateStore.setBaseMap("none");
    app.trackDiscoveryCoordinator.modeStore = new DiscoveryViewStateStore({ storage: storage() });
    app.createComponents();
    app.createLayout();
    app.mapView.setBaseMap("none");
    app.bindEvents();
    assert(app.mapView.map instanceof L.Map, "test is not using the real Leaflet map");
    const originalMap = app.mapView.map;
    const root = new Folder("Year tracks", { name: "Year tracks", kind: "directory" });
    const folders = new Map(["Mixed", "Other", "Empty"].map(name => [name, new Folder(name, { name, kind: "directory" })]));
    root.folders.push(...folders.values());
    const child = new Folder("Child", { name: "Child", kind: "directory" });
    folders.get("Mixed").folders.push(child);
    folders.set("Mixed/Child", child);
    const dates = [
        ["Mixed/a.gpx", new Date(2026, 0, 5), "A first"],
        ["Mixed/Child/b.gpx", new Date(2026, 8, 8), "B second"],
        ["Mixed/c.gpx", new Date(2025, 3, 6), "C third"],
        ["Other/d.gpx", new Date(2025, 10, 1), "D fourth"],
        ["Other/unknown.gpx", null, "Unknown"],
        ["Other/future.gpx", new Date(2106, 0, 1), "Future"]
    ];
    const entries = dates.map(([relativePath, resolvedDate, displayName]) => new TrackDiscoveryEntry({
        relativePath, originalFileName: relativePath.split("/").pop(), displayName,
        resolvedDate, dateSource: resolvedDate ? DATE_SOURCES.TRACK_POINT : DATE_SOURCES.UNKNOWN,
        metadataComplete: true
    }));
    const files = entries.map(entry => {
        const handle = { kind: "file", name: entry.originalFileName,
            getFile() { fileReads += 1; throw new Error("warm year selection must not read GPX"); },
            createWritable() { fileWrites += 1; throw new Error("year selection must not write GPX"); } };
        folders.get(entry.relativePath.slice(0, entry.relativePath.lastIndexOf("/"))).gpxFiles.push(handle);
        return { path: entry.relativePath, fileHandle: handle };
    });
    await app.treeView.render(new Library(root.name, root, 5, files.length));
    app.displayState.setLibrary(root.handle);
    files.forEach(({ path, fileHandle }, index) => {
        app.displayState.registerFile(path, fileHandle, "#2563eb");
        app.displayState.setCachedResult(path, { metadata: null, waypoints: [], warnings: [],
            tracks: [{ name: path, segments: [{ points: [
                { latitude: 35 + index * .01, longitude: 135 },
                { latitude: 35 + index * .01, longitude: 135.01 }
            ] }] }] });
    });
    const coordinator = app.trackDiscoveryCoordinator;
    coordinator.setProvisionalLibrary({ namespace: "year-only-test", libraryId: "root-name:year-only-test",
        fileEntries: files, entries, mode: "date", filter: {} });
    await app.viewStateCoordinator.restoreLibrary({ libraryId: "root-name:year-only-test", libraryName: root.name,
        generation: app.displayState.getLibraryGeneration(), isCurrent: () => true });
    app.viewStateControls.setSidebarOpen(true, { allowMobileOpen: true });
    app.handleFolderDisplayToggled({ fileEntries: files, checked: true });
    await new Promise(resolve => setTimeout(resolve, 200));
    const view = app.mapView.getViewState();
    const dateTree = coordinator.dateTree;
    const buttonFor = year => dateTree.root.querySelector(`[data-date-node-id="year:${year}"] .date-tree-year-only`);
    assert(dateTree.root.querySelectorAll(".date-tree-year-only").length === 3,
        "year-only actions are missing or appear on Unknown Date");
    assert(dateTree.renderedTrackRows.size === 0, "new actions eagerly rendered all Track rows");
    assert(files.every(file => app.mapView.hasDisplay(file.path)), "initial map fixture is incomplete");
    const button = buttonFor(2026);
    assert(button?.textContent === "Only" && button.getAttribute("aria-label") === "2026年だけを地図に表示",
        "year action has the wrong label or no specific accessible name");
    button.scrollIntoView({ block: "center" });
    await flush();
    const rect = button.getBoundingClientRect();
    assert(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2) === button,
        "year action is covered or clipped");
    const mobile = matchMedia("(max-width:768px), (max-height:500px) and (pointer:coarse)").matches;
    assert(rect.height >= (mobile ? 44 : 24), "year action has an undersized touch/click target");
    assert(dateTree.root.scrollWidth <= dateTree.root.clientWidth + 1, "year actions create horizontal clipping");
    let notifications = 0;
    app.displayState.subscribe(() => { notifications += 1; });
    button.click();
    await flush();
    const year2026 = ["Mixed/a.gpx", "Mixed/Child/b.gpx"];
    const year2025 = ["Mixed/c.gpx", "Other/d.gpx"];
    const verify = expected => {
        assert(samePaths(app.displayState.getCheckedPaths(), expected), "exclusive year check state mismatch");
        assert(files.every(file => app.mapView.hasDisplay(file.path) === expected.includes(file.path)),
            "Leaflet basemap/Track layers disagree with year checkboxes");
        assert(files.every(file => app.treeView.isDisplayChecked(file.path) === expected.includes(file.path)),
            "Folder projection disagrees with year checkboxes");
        assert(app.mapView.map === originalMap && JSON.stringify(app.mapView.getViewState()) === JSON.stringify(view),
            "year action replaced the map or changed its center/zoom");
        assert(fileReads === 0 && fileWrites === 0, "year action read/wrote original GPX unnecessarily");
    };
    verify(year2026);
    assert(notifications === 1, "year action did not publish exactly one display batch");
    assert(dateTree.root.querySelector('[data-date-node-id="year:2026"]').getAttribute("aria-expanded") === "false" &&
        dateTree.renderedTrackRows.size === 0, "year button toggled expansion or materialized Track rows");
    assert(app.treeView.folderNodes.get("Mixed").querySelector("input").indeterminate,
        "mixed-year Folder aggregate did not update");
    assert(button.closest("[role=treeitem]").querySelector("input").checked &&
        !buttonFor(2025).closest("[role=treeitem]").querySelector("input").checked,
    "Date year aggregates did not synchronize");
    assert(app.viewStateCoordinator.flush() && samePaths(
        app.viewStateStore.getLibraryState("root-name:year-only-test").visibleTracks, year2026),
    "year-only selection is not retained by the existing view-state persistence");
    button.click();
    await flush();
    assert(notifications === 1, "clicking the same year again repeated the display mutations");
    button.focus();
    const space = new KeyboardEvent("keydown", { key: " ", code: "Space", bubbles: true, cancelable: true });
    button.dispatchEvent(space);
    assert(!space.defaultPrevented && notifications === 1, "Tree keyboard handler intercepted native button activation");
    buttonFor(2025).click();
    await flush();
    verify(year2025);
    assert(notifications === 2, "switching to another year did not remain atomic");
    app.eventBus.emit("search:filter-changed", { filter: { query: "A first", from: "", to: "" } });
    await flush();
    await flush();
    assert(dateTree.root.querySelector(".date-tree-count").textContent === "1", "search fixture did not filter the year");
    buttonFor(2026).click();
    await flush();
    verify(year2026);
    assert(notifications === 3, "filtered year action did not include hidden same-year Tracks atomically");
    const allOn = coordinator.displayActions.querySelector('[data-display-all="on"]');
    const allOff = coordinator.displayActions.querySelector('[data-display-all="off"]');
    assert(allOn?.textContent === "全オン" && allOff?.textContent === "全オフ",
        "Date-wide controls are missing or mislabeled");
    for (const action of [allOn, allOff]) {
        action.scrollIntoView({ block: "center" });
        await flush();
        const bounds = action.getBoundingClientRect();
        assert(bounds.height >= (mobile ? 44 : 28) &&
            document.elementFromPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2) === action,
        "Date-wide action is clipped, covered, or too small");
    }
    allOn.click();
    await flush();
    verify(files.map(file => file.path));
    assert(notifications === 4, "all-on failed to restore all years and Unknown Date in one batch");
    allOn.click();
    assert(notifications === 4, "repeated all-on changed the display again");
    allOff.click();
    await flush();
    verify([]);
    assert(notifications === 5, "all-off with active search did not hide the entire Library in one batch");
    allOff.click();
    assert(notifications === 5, "repeated all-off changed the display again");
    assert(app.viewStateCoordinator.flush() &&
        app.viewStateStore.getLibraryState("root-name:year-only-test").visibleTracks.length === 0,
    "all-off state was not saved");
    buttonFor(2026).click();
    await flush();
    verify(year2026);
    assert(notifications === 6, "year action failed after all Tracks were switched off");
    app.eventBus.emit("search:filter-changed", { filter: { query: "not-in-library", from: "", to: "" } });
    await flush();
    assert(dateTree.root.hidden && !coordinator.displayActions.hidden,
        "a search with no matches hid the Library-wide controls");
    allOn.click();
    await flush();
    verify(files.map(file => file.path));
    assert(dateTree.root.hidden && notifications === 7, "all-on changed the current search or failed with no matches");
    for (const year of [1900, "2026", NaN]) app.eventBus.emit("discovery:year-only-requested", { year });
    assert(notifications === 7, "invalid/missing year changed existing visibility");
    coordinator.index.status = "building";
    app.eventBus.emit("discovery:year-only-requested", { year: 2025 });
    assert(notifications === 7, "incomplete index changed the visible year");
    coordinator.index.status = "ready";
    coordinator.setMode("folder");
    app.eventBus.emit("discovery:year-only-requested", { year: 2025 });
    assert(notifications === 7 && !coordinator.displayActions.hidden && dateTree.element.hidden,
        "Folder did not retain the shared controls or accepted a stale year action");
    app.eventBus.emit("search:filter-changed", { filter: { query: "A first", from: "", to: "" } });
    await flush();
    const folderRow = path => app.treeView.folderNodes.get(path);
    const only = folderRow("Mixed").querySelector(".folder-tree-only");
    assert(only?.textContent === "Only" && only.getAttribute("aria-label").includes("Mixed"),
        "Folder-only action is missing or has no accessible name");
    assert(!folderRow("").querySelector(".folder-tree-only") &&
        folderRow("Empty").querySelector(".folder-tree-only").disabled,
    "root duplicated the all-on action or an empty folder can hide the Library");
    only.scrollIntoView({ block: "center" });
    await flush();
    const onlyBounds = only.getBoundingClientRect();
    assert(onlyBounds.height >= (mobile ? 44 : 24) &&
        document.elementFromPoint(onlyBounds.x + onlyBounds.width / 2, onlyBounds.y + onlyBounds.height / 2) === only,
    "Folder-only action is clipped, covered, or too small");
    only.focus();
    const enter = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    only.dispatchEvent(enter);
    assert(!enter.defaultPrevented, "Folder Tree captured native button keyboard activation");
    only.click();
    await flush();
    verify([...year2026, "Mixed/c.gpx"]);
    assert(notifications === 8 && folderRow("Mixed").querySelector("input").checked &&
        folderRow("Mixed").getAttribute("aria-expanded") === "false",
    "Folder-only action did not apply one batch or expanded the collapsed folder");
    allOn.click();
    await flush();
    verify(files.map(file => file.path));
    assert(notifications === 9 && folderRow("").querySelector("input").checked,
        "Folder all-on did not restore the entire Library");
    allOff.click();
    await flush();
    verify([]);
    assert(notifications === 10 && !folderRow("").querySelector("input").checked,
        "Folder all-off did not remove the entire Library");
    coordinator.setMode("date");
    await flush();
    assert([...dateTree.root.querySelectorAll(".date-tree-group-checkbox")].every(box => !box.checked && !box.indeterminate),
        "Date checkboxes disagreed after Folder all-off");
    coordinator.clearLibrary();
    app.eventBus.emit("discovery:year-only-requested", { year: 2025 });
    allOn.click();
    assert(coordinator.displayActions.hidden && notifications === 10,
        "old Library Date actions remained available or changed current state");
    app.mapView.map.remove();
}

try {
    testExclusiveBatch();
    testExclusiveBatchScale();
    await testProductionYearAction();
    output.textContent = `PASS: ${assertions} assertions`;
} catch (error) {
    output.textContent = `FAIL after ${assertions} assertions: ${error.stack || error}`;
    throw error;
}
