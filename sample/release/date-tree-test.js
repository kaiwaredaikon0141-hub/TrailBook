import EventBus from "../../src/js/core/EventBus.js";
import App from "../../src/js/core/App.js";
import { applyFolderDisplayBatch } from "../../src/js/core/FolderDisplayBatch.js";
import {
    loadTrackDisplayGeometry, settleUnavailableTrackDisplay
} from "../../src/js/core/TrackDisplaySourceBoundary.js";
import TrackDiscoveryCoordinator from "../../src/js/core/TrackDiscoveryCoordinator.js";
import TrackDiscoveryEntry, {
    DATE_SOURCES
} from "../../src/js/models/TrackDiscoveryEntry.js";
import DateTreeBuilder from "../../src/js/services/DateTreeBuilder.js";
import GPXGeometryLoader from "../../src/js/services/GPXGeometryLoader.js";
import GPXParser from "../../src/js/services/GPXParser.js";
import DiscoveryViewStateStore from "../../src/js/services/DiscoveryViewStateStore.js";
import DisplayState from "../../src/js/state/DisplayState.js";
import DateTreeView from "../../src/js/ui/DateTreeView.js";
import TrackTreeOrder from "../../src/js/services/TrackTreeOrder.js";
import { applyTreeDisplayBatch } from "../../src/js/ui/TreeDisplayBatch.js";

const output = document.getElementById("result");
let assertions = 0;

function assert(condition, message) {
    assertions += 1;
    if (!condition) throw new Error(message);
}

function entry(path, date, displayName = path) {
    return new TrackDiscoveryEntry({
        relativePath: path,
        folderPath: path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "",
        originalFileName: path.split("/").pop(),
        displayName,
        resolvedDate: date,
        dateSource: date ? DATE_SOURCES.METADATA : DATE_SOURCES.UNKNOWN,
        metadataComplete: true
    });
}

function memoryStorage(initial = null) {
    let value = initial;
    return {
        getItem() { return value; },
        setItem(_key, next) { value = next; },
        value() { return value; }
    };
}

function flush() {
    return new Promise(resolve => setTimeout(resolve, 0));
}

function testBuilder() {
    const builder = new DateTreeBuilder();
    const groups = builder.build([
        entry("old.gpx", new Date(2025, 0, 2, 10), "Old"),
        entry("same-b.gpx", new Date(2026, 7, 8, 12), "Beta"),
        entry("same-a.gpx", new Date(2026, 7, 8, 12), "Alpha"),
        entry("new.gpx", new Date(2026, 7, 8, 18), "New"),
        entry("previous-day.gpx", new Date(2026, 7, 7, 23), "Previous Day"),
        entry("cross-month.gpx", new Date(2026, 6, 31, 23), "Cross Month"),
        entry("unknown.gpx", null, "Unknown")
    ]);

    assert(Object.isFrozen(groups), "root groups are mutable");
    assert(groups.map(group => group.label).join(",") === "2026年,2025年,Unknown Date",
        "year or Unknown ordering");
    assert(groups[0].children[0].label === "8月", "month label");
    assert(groups[0].children[0].children.every(item => item.relativePath),
        "day group was generated");
    const tracks = groups[0].children[0].children;
    assert(tracks.map(item => item.displayName).join(",") === "New,Alpha,Beta,Previous Day",
        "resolvedDate/displayName stable ordering");
    assert(groups[0].children[1].label === "7月" &&
        groups[0].children[1].children[0].displayName === "Cross Month",
        "resolvedDate start month grouping");
    assert(tracks[0] === groups[0].children[0].children[0],
        "entries were copied instead of referenced");
    assert(groups.at(-1).kind === "unknown" &&
        groups.at(-1).children[0].relativePath === "unknown.gpx",
        "Unknown Date behavior changed");
}

function testModeStore() {
    const storage = memoryStorage();
    const store = new DiscoveryViewStateStore({ storage });
    assert(store.getMode() === "folder", "default mode");
    assert(store.setMode("date"), "date mode not stored");
    assert(JSON.parse(storage.value()).mode === "date", "stored mode value");
    assert(!store.setMode("invalid"), "invalid mode accepted");
    const restored = new DiscoveryViewStateStore({ storage });
    assert(restored.getMode() === "date", "mode not restored");
    const invalid = new DiscoveryViewStateStore({
        storage: memoryStorage('{"version":99,"mode":"date"}')
    });
    assert(invalid.getMode() === "folder", "unknown schema accepted");
}

function testLargeLazyProjection() {
    const entries = Array.from({ length: 806 }, (_, index) => entry(
        `bulk/track-${index}.gpx`,
        new Date(2024 + (index % 3), index % 12, (index % 28) + 1, index % 24),
        `Track ${index}`
    ));
    const view = new DateTreeView(new EventBus());
    const groups = new DateTreeBuilder().build(entries);
    view.showTree(groups, {
        fileHandles: new Map(),
        getDisplay: () => null
    });
    assert(groups.length === 3, "806 entries were not grouped by year");
    assert(view.root.querySelectorAll(".date-tree-track-row").length === 0,
        "806 Track rows were eagerly rendered");
}

function testView() {
    const eventBus = new EventBus();
    const view = new DateTreeView(eventBus);
    const displayState = new DisplayState();
    const fileHandle = { name: "new.gpx" };
    const items = [
        entry("new.gpx", new Date(2026, 7, 8, 18), "New"),
        entry("other.gpx", new Date(2025, 0, 2), "Other")
    ];
    const groups = new DateTreeBuilder().build(items);
    let selected = null;
    let toggled = null;
    eventBus.on("gpx:selection-requested", value => { selected = value; });
    eventBus.on("gpx:display-toggled", value => { toggled = value; });
    displayState.setLibrary({});
    displayState.registerFile("new.gpx", fileHandle, "#000000");
    displayState.registerFile("other.gpx", { name: "other.gpx" }, "#000000");
    view.showTree(groups, {
        fileHandles: new Map([["new.gpx", fileHandle]]),
        getDisplay: path => displayState.getDisplay(path)
    });

    assert(view.root.children.length === 2, "top-level group rendering");
    assert(view.root.querySelectorAll(".date-tree-track-row").length === 0,
        "initial DOM eagerly rendered Tracks");
    view.root.querySelector(".date-tree-group-row").click();
    assert(view.root.querySelectorAll(".date-tree-track-row").length === 0,
        "year expansion eagerly rendered Tracks");
    view.root.querySelector(".date-tree-group-row[aria-expanded='true'] + ul .date-tree-group-row").click();
    const trackRow = view.root.querySelector(".date-tree-track-row");
    assert(trackRow, "month expansion did not render Tracks");
    const colorIndicator = trackRow.querySelector(".date-tree-color-indicator");
    assert(colorIndicator.style.backgroundColor &&
        colorIndicator.getAttribute("aria-label").includes("#000000"),
    "Date Track resolved color indicator missing");
    assert(view.root.querySelectorAll(".date-tree-track-row").length === 1,
        "unexpanded months rendered Tracks");
    assert(![...view.root.querySelectorAll(".date-tree-group-row")]
        .some(row => /日$/.test(row.querySelector(".date-tree-label")?.textContent || "")),
        "Date Tree rendered a day node");
    trackRow.click();
    assert(selected?.path === "new.gpx" && selected.source === "tree" && selected.refocus,
        "selection event contract");
    const checkbox = trackRow.querySelector("input");
    checkbox.checked = true;
    checkbox.dispatchEvent(new Event("change", { bubbles: true }));
    assert(toggled?.path === "new.gpx" && toggled.fileHandle === fileHandle && toggled.checked,
        "display toggle event contract");
    const spaceEvent = new KeyboardEvent("keydown", {
        key: " ",
        code: "Space",
        bubbles: true,
        cancelable: true
    });
    trackRow.dispatchEvent(spaceEvent);
    assert(
        toggled?.checked === false,
        `Track row Space did not toggle display: key=${spaceEvent.key}, code=${spaceEvent.code}, prevented=${spaceEvent.defaultPrevented}, checked=${checkbox.checked}`
    );
    selected = null;
    trackRow.dispatchEvent(new KeyboardEvent("keydown", {
        key: "Enter",
        bubbles: true,
        cancelable: true
    }));
    assert(selected?.path === "new.gpx", "Track row Enter did not select");
    assert(trackRow.getAttribute("role") === "treeitem", "Track ARIA role");
    displayState.setChecked("new.gpx", true);
    view.syncDisplay("new.gpx");
    assert(checkbox.checked, "DisplayState checked not projected");
    view.setSelectedPath("new.gpx");
    assert(trackRow.getAttribute("aria-current") === "true", "selection ARIA");
    view.setSelectedPath(null);
    assert(!trackRow.hasAttribute("aria-current"), "selection clear");
    const yearRow = view.root.querySelector(".date-tree-group-row");

    yearRow.click();
    assert(yearRow.getAttribute("aria-expanded") === "false",
        "test setup did not collapse selected year");
    const checkedBeforeReveal = displayState.getCheckedPaths().join(",");

    view.setSelectedPath("new.gpx", { reveal: true });
    const revealedMonth = yearRow.nextElementSibling.querySelector(
        ".date-tree-group-row"
    );
    const revealedTrack = view.renderedTrackRows.get("new.gpx");

    assert(yearRow.getAttribute("aria-expanded") === "true" &&
        revealedMonth.getAttribute("aria-expanded") === "true",
    "selection reveal did not expand year/month");
    assert(revealedTrack?.getAttribute("aria-current") === "true",
        "revealed Date Track was not selected");
    assert(displayState.getCheckedPaths().join(",") === checkedBeforeReveal,
        "Date selection reveal changed visibility");
}

function testGroupBulk() {
    const eventBus = new EventBus();
    const displayState = new DisplayState();
    const view = new DateTreeView(eventBus);
    const items = [
        entry("bulk/a.gpx", new Date(2026, 7, 8, 12), "A"),
        entry("bulk/b.gpx", new Date(2026, 7, 8, 11), "B"),
        entry("bulk/c.gpx", new Date(2026, 6, 1, 10), "C")
    ];
    const handles = new Map(items.map(item => [
        item.relativePath,
        { name: item.originalFileName }
    ]));
    let bulk = null;
    let bulkEvents = 0;
    let selections = 0;

    eventBus.on("folder:display-toggled", value => {
        bulk = value;
        bulkEvents += 1;
    });
    eventBus.on("gpx:selection-requested", () => { selections += 1; });
    displayState.setLibrary({});
    items.forEach(item => displayState.registerFile(
        item.relativePath,
        handles.get(item.relativePath),
        "#000000"
    ));
    view.showTree(new DateTreeBuilder().build(items), {
        fileHandles: handles,
        getDisplay: path => displayState.getDisplay(path)
    });

    const checkbox = view.root.querySelector(".date-tree-group-checkbox");
    assert(!checkbox.checked && !checkbox.indeterminate,
        "empty group state is not unchecked");
    displayState.setChecked("bulk/a.gpx", true);
    view.syncDisplay("bulk/a.gpx");
    assert(!checkbox.checked && checkbox.indeterminate,
        "partial group state is not indeterminate");
    displayState.setChecked("bulk/b.gpx", true);
    displayState.setChecked("bulk/c.gpx", true);
    view.syncDisplay("bulk/b.gpx");
    view.syncDisplay("bulk/c.gpx");
    assert(checkbox.checked && !checkbox.indeterminate,
        "complete group state is not checked");
    assert(view.root.querySelectorAll(".date-tree-track-row").length === 0,
        "group state required expanded Track DOM");
    checkbox.checked = false;
    checkbox.dispatchEvent(new Event("change", { bubbles: true }));
    assert(
        bulk?.checked === false &&
        bulk.source === "date-tree" &&
        bulk.preserveMapView === true &&
        bulk.preserveSelection === true,
        "Date group did not use bulk display event");
    assert(bulkEvents === 1, "Date group emitted per-Track bulk events");
    assert(bulk?.fileEntries.length === 3,
        "collapsed descendants missing from bulk event");
    assert(selections === 0, "Date group bulk changed selection");
    displayState.prepareDisplayBatch(items.map(item => item.relativePath), false);
    view.syncDisplays(items.map(item => item.relativePath));
    assert(!checkbox.checked && !checkbox.indeterminate,
        "Date batch did not refresh its group aggregate once");
}

function testMapPreservationContract() {
    const app = new App();
    const fileHandle = { name: "preserve.gpx" };
    let startOptions = null;
    let stopOptions = null;

    app.treeView = { setDisplayChecked() {} };
    app.displayState.registerFile("preserve.gpx", fileHandle, "#000000");
    app.startDisplay = (_path, _handle, options) => { startOptions = options; };
    app.stopDisplay = (_path, options) => { stopOptions = options; };
    app.handleDisplayToggled({
        path: "preserve.gpx",
        fileHandle,
        checked: true,
        preserveMapView: true
    });
    assert(startOptions?.refocus === false,
        "Date bulk ON did not suppress Map refocus");
    app.handleDisplayToggled({
        path: "preserve.gpx",
        fileHandle,
        checked: false,
        preserveMapView: true,
        preserveSelection: true
    });
    assert(stopOptions?.refocus === false,
        "Date bulk OFF did not suppress Map refocus");
    assert(stopOptions?.preserveSelection === true,
        "Date bulk OFF did not preserve selection contract");

    const keepApp = new App();
    keepApp.treeView = {
        setDisplayChecked() {},
        setDisplayIdle() {}
    };
    keepApp.mapView = { removeGPX() {} };
    keepApp.scheduleSearchRefresh = () => {};
    keepApp.updateDisplayStatus = () => {};
    keepApp.displayState.registerFile("selected.gpx", fileHandle, "#000000");
    keepApp.displayState.setChecked("selected.gpx", true);
    keepApp.selectionState.select("selected.gpx", "tree");
    keepApp.stopDisplay("selected.gpx", {
        refocus: false,
        preserveSelection: true
    });
    assert(keepApp.selectionState.isSelected("selected.gpx"),
        "Date bulk OFF cleared selected Track");
}

function testFolderDisplayBatchScale() {

    const timings = [];

    for (const count of [10, 100, 500, 1123]) {
        const displayState = new DisplayState();
        const files = Array.from({ length: count }, (_, index) => ({
            path: `bulk/folder-${count}/track-${index}.gpx`,
            fileHandle: { name: `track-${index}.gpx` }
        }));
        let notifications = 0;
        let treeRefreshes = 0;
        let starts = 0;
        let stops = 0;
        let statusUpdates = 0;
        let searchUpdates = 0;
        let refocuses = 0;

        displayState.setLibrary({ name: "Bulk" });
        files.forEach(({ path, fileHandle }) =>
            displayState.registerFile(path, fileHandle, "#123456"));
        const cachedCount = Math.min(5, count);
        files.slice(0, cachedCount).forEach(({ path }) =>
            displayState.setCachedResult(path, { points: [] }));
        displayState.subscribe(change => {
            notifications += 1;
            assert(change.change === "display-batch" &&
                change.paths.length === count,
            `${count} Track batch notification was not atomic`);
        });
        const app = {
            displayState,
            getColor: () => "#123456",
            treeView: {
                setDisplayBatch(displays) {
                    treeRefreshes += 1;
                    assert(displays.length === count,
                        `${count} Track Tree batch was incomplete`);
                }
            },
            startDisplay(_path, _handle, options) {
                starts += 1;
                assert(options.prepared && options.batch,
                    "Folder ON replayed the single-Track mutation path");
            },
            stopDisplay(_path, options) {
                stops += 1;
                assert(options.prepared && options.batch,
                    "Folder OFF replayed the single-Track mutation path");
            },
            scheduleRefocus() { refocuses += 1; },
            updateDisplayStatus() { statusUpdates += 1; },
            scheduleSearchRefresh() { searchUpdates += 1; }
        };
        const on = applyFolderDisplayBatch(app, {
            fileEntries: files,
            checked: true
        });
        const off = applyFolderDisplayBatch(app, {
            fileEntries: files,
            checked: false
        });

        assert(notifications === 2 && treeRefreshes === 2,
            `${count} Track Folder toggle amplified notifications or Tree refresh`);
        assert(starts === count && stops === count,
            `${count} Track Map delta requests were incomplete`);
        assert(statusUpdates === 2 && searchUpdates === 0 && refocuses === 0,
            `${count} Track Folder toggle changed the Map view`);
        assert(on.displayNotificationCount === 1 &&
            on.snapshotScheduleCount === 1 &&
            on.geometryLoadRequestCount === count - cachedCount &&
            on.mapUpdateRequestCount === cachedCount,
        `${count} Track Folder ON diagnostic was not bounded`);
        assert(off.displayNotificationCount === 1 &&
            off.snapshotScheduleCount === 1 &&
            off.geometryLoadRequestCount === 0,
        `${count} Track Folder OFF reloaded geometry`);
        assert(files.every(({ path }) => {
            const display = displayState.getDisplay(path);

            return !display.checked && display.state === "idle" && !display.error;
        }), `${count} Track Folder OFF final state mismatch`);
        timings.push(`${count}:${on.totalMs.toFixed(2)}/${off.totalMs.toFixed(2)}ms`);
    }
    console.info(`Folder toggle ON/OFF ${timings.join(", ")}`);
}

function testTreeDisplayBatchScale() {

    const count = 1123;
    const displays = Array.from({ length: count }, (_, index) => ({
        path: `bulk/track-${index}.gpx`,
        checked: true,
        state: "loading",
        error: null,
        color: "#123456"
    }));
    let fileRefreshes = 0;
    let folderRefreshes = 0;
    const tree = {
        nodeMetadata: new Map(displays.map(display => [display.path, {
            kind: "file",
            parentPath: "bulk",
            checked: false,
            state: "idle",
            error: null,
            color: null
        }])),
        refreshFileRow() { fileRefreshes += 1; },
        refreshFolderRow() { folderRefreshes += 1; },
        parentPath(path) { return path === "bulk" ? "" : undefined; }
    };

    assert(applyTreeDisplayBatch(tree, displays) === count,
        "Tree display batch omitted Tracks");
    assert(fileRefreshes === count && folderRefreshes === 2,
        "Tree display batch recalculated Folder aggregates per Track");
}

async function testProvisionalFolderBatchRollback() {

    const displayState = new DisplayState();
    const paths = Array.from({ length: 100 }, (_, index) =>
        `provisional/track-${index}.gpx`);
    let notifications = 0;
    let treeRefreshes = 0;
    let statusUpdates = 0;
    let searchUpdates = 0;

    displayState.setLibrary({ name: "Provisional" });
    paths.forEach(path => displayState.registerFile(
        path,
        { name: path, provisional: true },
        "#123456"
    ));
    displayState.prepareDisplayBatch(paths, true);
    displayState.subscribe(() => { notifications += 1; });
    const app = {
        displayState,
        treeView: { setDisplayBatch() { treeRefreshes += 1; } },
        updateDisplayStatus() { statusUpdates += 1; },
        scheduleSearchRefresh() { searchUpdates += 1; }
    };

    paths.forEach(path => settleUnavailableTrackDisplay(app, path, {
        status: "unavailable",
        relativePath: path,
        reason: "provisional-only"
    }, { rollbackRequested: true, batchRequested: true }));
    await new Promise(resolve => setTimeout(resolve, 0));
    assert(notifications === 1 && treeRefreshes === 1 &&
        statusUpdates === 1 && searchUpdates === 0,
    "provisional-only Folder rollback was amplified per Track");
    assert(paths.every(path => {
        const display = displayState.getDisplay(path);

        return !display.checked && display.state === "idle" && !display.error;
    }), "provisional-only Folder rollback created an error state");

    const [path] = paths;
    const unavailable = { status: "unavailable", relativePath: path, reason: "provisional-only" };
    const queueRollback = () => settleUnavailableTrackDisplay(app, path, unavailable, {
        rollbackRequested: true, batchRequested: true
    });
    displayState.prepareDisplayBatch([path], true);
    queueRollback();
    displayState.prepareDisplayBatch([path], false);
    displayState.prepareDisplayBatch([path], true);
    await flush();
    assert(displayState.getDisplay(path).checked,
        "a delayed rollback overwrote a newer off/on request");

    queueRollback();
    displayState.setLibrary({ name: "Different Library" });
    displayState.registerFile(path, { name: path }, "#123456");
    displayState.prepareDisplayBatch([path], true);
    await flush();
    assert(displayState.getDisplay(path).checked,
        "a delayed rollback affected the same path in a different Library");

    queueRollback();
    const priorId = displayState.getDisplay(path).requestId;
    displayState.clearDisplays();
    displayState.prepareDisplayBatch([path], true);
    await flush();
    assert(displayState.getDisplay(path).checked && displayState.getDisplay(path).requestId > priorId,
        "clear followed by on recycled a request ID or lost the newer request");
}

async function testProvisionalDisplayCacheScope() {
    const path = "saved.gpx";
    const displayState = new DisplayState();
    const availableResult = { tracks: ["verified cache"] };
    const actualResult = { tracks: ["actual"] };
    const missingResult = { status: "unavailable", relativePath: path, reason: "missing" };
    let namespace = "local:current";
    let resolved = missingResult;
    let resultFromCache = availableResult;
    const lookups = [];
    displayState.setLibrary({ provisional: true });
    const app = {
        displayState,
        gpxGeometryLoader: {
            async load() { return resolved; },
            repository: { async getDisplaySnapshot(...args) {
                lookups.push(args);
                return resultFromCache ? { result: resultFromCache } : null;
            } }
        },
        librarySnapshotService: {
            hasProvisionalPath: candidate => !!namespace && candidate === path,
            getRefreshContext: () => ({ libraryIdentity: namespace })
        }
    };
    assert(await loadTrackDisplayGeometry(app, path) === availableResult &&
        lookups.length === 1 && lookups[0].join("/") === `local:current/${path}`,
    "provisional rendering looked outside the active Library cache key");
    assert(await loadTrackDisplayGeometry(app, "different.gpx") === missingResult &&
        lookups.length === 1, "a path absent from Fast Restore read cached geometry");
    resolved = actualResult;
    assert(await loadTrackDisplayGeometry(app, path) === actualResult &&
        lookups.length === 1, "cached geometry took priority over an actual GPX");
    resolved = missingResult;
    resultFromCache = null;
    assert(await loadTrackDisplayGeometry(app, path) === missingResult &&
        lookups.length === 2, "a cache miss pretended to load an unavailable GPX");
    namespace = null;
    assert(await loadTrackDisplayGeometry(app, path) === missingResult &&
        lookups.length === 2, "a confirmed Library read unverified cached geometry");
}

async function testCoordinator() {
    const eventBus = new EventBus();
    const displayState = new DisplayState();
    const storage = memoryStorage();
    const modeStore = new DiscoveryViewStateStore({ storage });
    let loads = 0;
    const summaries = new Map([
        ["a.gpx", entry("a.gpx", new Date(2026, 0, 1), "A")],
        ["b.gpx", entry("b.gpx", null, "B")]
    ]);
    const loader = {
        setLibraryNamespace() {},
        async loadSummary(path) { loads += 1; return summaries.get(path); }
    };
    const coordinator = new TrackDiscoveryCoordinator({
        eventBus,
        loader,
        displayState,
        modeStore
    });
    const folderTree = document.querySelector("#sidebar .tree-root");
    const sidebarShell = coordinator.attach({ folderTree });
    coordinator.bindEvents();
    assert(sidebarShell.matches(".sidebar-shell"), "sidebar shell missing");
    assert(folderTree.closest(".sidebar") !== null,
        "Folder Tree left the independent scroll region");
    assert(!coordinator.trackInfo.element.closest(".sidebar"),
        "Track Info was placed inside the Track list scroll region");
    assert(sidebarShell.lastElementChild === coordinator.trackInfo.element,
        "Track Info is not fixed at the sidebar bottom");
    const handles = ["a.gpx", "b.gpx"].map(path => ({
        path,
        fileHandle: { name: path }
    }));

    coordinator.setSourceResolver({
        resolve: path => ({
            status: "ready",
            relativePath: path,
            actualFileHandle: handles.find(entry => entry.path === path)
                ?.fileHandle
        })
    });
    displayState.setLibrary({});
    handles.forEach(({ path, fileHandle }) =>
        displayState.registerFile(path, fileHandle, "#000000")
    );
    coordinator.setLibrary({
        namespace: "date-tree-test",
        fileEntries: handles,
        generation: 1,
        isCurrent: () => true
    });
    await flush();
    await flush();
    assert(loads === 2,
        "Folder mode did not enrich Track ordering metadata once");
    assert(!folderTree.hidden, "Folder Tree hidden before Date mode");
    coordinator.setMode("date");
    await flush();
    await flush();
    assert(loads === 2,
        "Date mode did not reuse Folder ordering metadata");
    assert(folderTree.hidden && !coordinator.dateTree.element.hidden,
        "Folder/Date projection switch");
    assert(coordinator.dateTree.root.children.length === 2,
        "Date and Unknown groups missing");
    const checkedBeforeSelection = displayState.getCheckedPaths().join(",");

    eventBus.emit("selection:changed", { path: "a.gpx", source: "map" });
    const yearRow = coordinator.dateTree.root.querySelector(
        ".date-tree-group-row"
    );
    const monthRow = yearRow.nextElementSibling.querySelector(
        ".date-tree-group-row"
    );
    const trackRow = coordinator.dateTree.root.querySelector(
        ".date-tree-track-row"
    );

    assert(yearRow.getAttribute("aria-expanded") === "true" &&
        monthRow.getAttribute("aria-expanded") === "true",
    "Map selection did not reveal collapsed Date year/month");
    assert(trackRow.getAttribute("aria-current") === "true",
        "Map selection did not select the Date Track row");
    assert(displayState.getCheckedPaths().join(",") === checkedBeforeSelection,
        "Map selection changed Date visibility");
    displayState.setChecked("a.gpx", true);
    await flush();
    assert(trackRow.querySelector("input").checked,
        "DisplayState subscription did not synchronize Date Tree");
    displayState.setColor("a.gpx", "#ABCDEF");
    await flush();
    assert(trackRow.querySelector(".date-tree-color-indicator")
        .getAttribute("aria-label").includes("#ABCDEF"),
    "resolved Track color did not synchronize to Date Tree");
    eventBus.emit("selection:changed", { path: "a.gpx", source: "map" });
    assert(trackRow.getAttribute("aria-current") === "true",
        "SelectionState event did not synchronize Date Tree");
    await flush();
    assert(
        coordinator.trackInfo.view.element.querySelector(
            '[data-track-info-field="displayName"]'
        ).textContent === "A",
        "SelectionState event did not synchronize Track Info"
    );
    assert(loads === 2, "Track Info duplicated a prepared summary load");
    const checkedBeforeSwitch = displayState.getCheckedPaths().join(",");
    coordinator.setMode("folder");
    assert(!folderTree.hidden && coordinator.dateTree.element.hidden,
        "Date/Folder projection switch");
    assert(displayState.getCheckedPaths().join(",") === checkedBeforeSwitch,
        "Tree switch changed visibility");
    assert(modeStore.getMode() === "folder", "mode state not synchronized");
    coordinator.setMode("date");
    await flush();
    assert(coordinator.dateTree.renderedTrackRows.get("a.gpx")
        ?.getAttribute("aria-current") === "true",
    "Folder/Date switch did not restore current Date selection");
    coordinator.clearLibrary();
    assert(loads === 2 && !folderTree.hidden, "Library clear rebuilt or hid Folder Tree");
}

async function testFolderOrderingMetadataFlow() {
    const eventBus = new EventBus();
    const displayState = new DisplayState();
    const modeStore = new DiscoveryViewStateStore({ storage: memoryStorage() });
    const order = new TrackTreeOrder();
    const paths = [
        "trips/2022_12_04.gpx",
        "trips/2022_12_06.gpx",
        "trips/2022_12_05.gpx",
        "trips/recent.gpx"
    ];
    let orderedPaths = [];
    let loads = 0;
    const handles = paths.map(path => ({
        path,
        fileHandle: { name: path.split("/").pop() }
    }));
    const actualDates = new Map([
        [paths[0], "2022-12-04T01:00:00Z"],
        [paths[1], "2022-12-06T01:00:00Z"],
        [paths[2], "2022-12-05T01:00:00Z"],
        [paths[3], "2026-09-05T01:00:00Z"]
    ]);
    const coordinator = new TrackDiscoveryCoordinator({
        eventBus,
        displayState,
        modeStore,
        loader: {
            setLibraryNamespace() {},
            async loadSummary(path) {
                loads += 1;
                const date = new Date(actualDates.get(path));
                return new TrackDiscoveryEntry({
                    relativePath: path,
                    folderPath: "trips",
                    originalFileName: path.split("/").pop(),
                    displayName: path,
                    resolvedDate: date,
                    dateSource: DATE_SOURCES.TRACK_POINT,
                    startTime: date,
                    metadataComplete: true
                });
            }
        }
    });
    const sidebar = document.createElement("div");
    const folderTree = document.createElement("ul");
    const treeView = {
        setTrackOrderEntries(entries) {
            order.setEntries(entries);
            orderedPaths = [...paths].sort((first, second) =>
                order.compare(first, second));
            return true;
        }
    };

    sidebar.className = "sidebar";
    folderTree.className = "tree-root";
    sidebar.append(folderTree);
    document.body.append(sidebar);
    coordinator.attach({ folderTree, treeView });
    coordinator.bindEvents();
    coordinator.setSourceResolver({
        resolve: path => ({
            status: "ready",
            relativePath: path,
            actualFileHandle: handles.find(entry => entry.path === path)
                ?.fileHandle
        })
    });
    coordinator.setLibrary({
        namespace: "folder-ordering",
        libraryId: "root-name:Ordering",
        fileEntries: handles,
        generation: 1,
        isCurrent: () => true
    });

    assert(orderedPaths.join(",") === [
        "trips/2022_12_06.gpx",
        "trips/2022_12_05.gpx",
        "trips/2022_12_04.gpx",
        "trips/recent.gpx"
    ].join(","),
    "resolved-date-only Tracks were not newest-first before GPX metadata load");

    for (let attempt = 0; attempt < 10 && loads < paths.length; attempt += 1) {
        await flush();
    }
    assert(loads === paths.length,
        "Folder mode did not enrich every Track ordering entry");
    assert(orderedPaths.join(",") === [
        "trips/recent.gpx",
        "trips/2022_12_06.gpx",
        "trips/2022_12_05.gpx",
        "trips/2022_12_04.gpx"
    ].join(","),
    "Folder tree did not re-sort after complete metadata enrichment");
    sidebar.closest(".sidebar-shell")?.remove();
}

async function testOldCachedMetadataSelfHeals() {
    const eventBus = new EventBus();
    const displayState = new DisplayState();
    const modeStore = new DiscoveryViewStateStore({ storage: memoryStorage() });
    const order = new TrackTreeOrder();
    const paths = [
        "trips/2026_09_23.gpx",
        "trips/2026_09_22.gpx",
        "trips/2026_09_21.gpx",
        "trips/2026_09_05.gpx",
        "trips/2022_11_17-11_trip.gpx",
        "trips/2022_11_25-11_trip.gpx",
        "trips/2022_12_04-02_trip.gpx",
        "trips/2022_12_04-03_trip.gpx",
        "trips/2022_12_04-04_trip.gpx",
        "trips/2022_12_04-05_trip.gpx",
        "trips/2022_12_04-06_trip.gpx"
    ];
    const authoritativeDates = new Map(paths.map(path => {
        const fileName = path.split("/").pop();
        const match = fileName.match(/^(\d{4})_(\d{2})_(\d{2})(?:-(\d{2}))?/);
        const day = fileName.startsWith("2022_12_04-")
            ? Number(match[4])
            : Number(match[3]);

        return [path, new Date(Date.UTC(
            Number(match[1]), Number(match[2]) - 1, day, 1
        ))];
    }));
    const newPaths = new Set(paths.slice(0, 4));
    const cachedEntries = paths.map(path => new TrackDiscoveryEntry({
        relativePath: path,
        folderPath: "trips",
        originalFileName: path.split("/").pop(),
        displayName: path,
        resolvedDate: newPaths.has(path)
            ? authoritativeDates.get(path)
            : new Date("2026-01-01T00:00:00Z"),
        dateSource: newPaths.has(path)
            ? DATE_SOURCES.TRACK_POINT
            : DATE_SOURCES.FILE_MODIFIED,
        startTime: newPaths.has(path) ? authoritativeDates.get(path) : null,
        metadataComplete: newPaths.has(path)
    }));
    let orderedPaths = [];
    const loadedPaths = [];
    const treeView = {
        setTrackOrderEntries(entries) {
            order.setEntries(entries);
            orderedPaths = [...paths].sort((first, second) =>
                order.compare(first, second));
            return true;
        }
    };
    const coordinator = new TrackDiscoveryCoordinator({
        eventBus,
        displayState,
        modeStore,
        loader: {
            setLibraryNamespace() {},
            async loadSummary(path) {
                loadedPaths.push(path);
                const date = authoritativeDates.get(path);

                return new TrackDiscoveryEntry({
                    relativePath: path,
                    folderPath: "trips",
                    originalFileName: path.split("/").pop(),
                    displayName: path,
                    resolvedDate: date,
                    dateSource: DATE_SOURCES.TRACK_POINT,
                    startTime: date,
                    metadataComplete: true
                });
            }
        }
    });
    const sidebar = document.createElement("div");
    const folderTree = document.createElement("ul");
    const fileEntries = paths.map(path => ({
        path,
        fileHandle: { name: path.split("/").pop() }
    }));

    sidebar.className = "sidebar";
    folderTree.className = "tree-root";
    sidebar.append(folderTree);
    document.body.append(sidebar);
    coordinator.attach({ folderTree, treeView });
    coordinator.setSourceResolver({
        resolve: path => ({
            status: "ready",
            relativePath: path,
            actualFileHandle: fileEntries.find(entry => entry.path === path)
                ?.fileHandle
        })
    });
    coordinator.setProvisionalLibrary({
        namespace: "same-library",
        libraryId: "root-name:Same",
        fileEntries,
        entries: cachedEntries,
        mode: "folder",
        filter: {}
    });
    coordinator.setLibrary({
        namespace: "same-library",
        libraryId: "root-name:Same",
        fileEntries,
        generation: 2,
        isCurrent: () => true
    });

    for (let attempt = 0; attempt < 20 && loadedPaths.length < 7; attempt += 1) {
        await flush();
    }
    assert(loadedPaths.length === 7 &&
        loadedPaths.every(path => !newPaths.has(path)),
    "metadata migration did not target only incomplete old cache records");
    const expected = [...paths].sort((first, second) =>
        authoritativeDates.get(second) - authoritativeDates.get(first));

    assert(orderedPaths.join(",") === expected.join(","),
        "old cached and new Tracks did not converge to newest-first order");
    sidebar.remove();
}

async function testReconciledIncompleteDates() {
    for (const dateAlreadyOpen of [false, true]) {
        let actual = false;
        let reads = 0;
        let writes = 0;
        const pathsRead = [];
        const fileEntries = Array.from({ length: 1127 }, (_, index) => {
            const name = `log-${index}.gpx`;
            const path = `trips/${name}`;
            return { path, fileHandle: {
                name, kind: "file",
                async getFile() {
                    reads += 1;
                    pathsRead.push(path);
                    return new File([
                        '<gpx version="1.1"><metadata><time>2025-04-15T01:00:00Z</time></metadata>' +
                        '<trk><trkseg><trkpt lat="35" lon="135"/></trkseg></trk></gpx>'
                    ], name, { lastModified: 123 });
                },
                createWritable() { writes += 1; throw new Error("Unexpected GPX write"); }
            } };
        });
        const cachedEntries = fileEntries.map(({ path, fileHandle }, index) => new TrackDiscoveryEntry({
            relativePath: path, folderPath: "trips", originalFileName: fileHandle.name,
            displayName: fileHandle.name, metadataComplete: index === 0,
            resolvedDate: index === 0 ? new Date("2026-09-01T00:00:00Z") : null
        }));
        const loader = new GPXGeometryLoader({
            parser: new GPXParser(),
            repository: { async getWithSummary() { return null; }, async set() { return true; } }
        });
        const coordinator = new TrackDiscoveryCoordinator({
            eventBus: new EventBus(), displayState: new DisplayState(), loader,
            modeStore: new DiscoveryViewStateStore({ storage: memoryStorage() })
        });
        const handles = new Map(fileEntries.map(({ path, fileHandle }) => [path, fileHandle]));
        coordinator.setSourceResolver({ resolve(path) {
            return actual
                ? { status: "ready", relativePath: path, actualFileHandle: handles.get(path) }
                : { status: "unavailable", relativePath: path, reason: "provisional-only" };
        } });
        coordinator.setProvisionalLibrary({ namespace: "date-repair", libraryId: "root-name:DateRepair",
            fileEntries, entries: cachedEntries, mode: "folder", filter: {} });
        if (dateAlreadyOpen) coordinator.setMode("date");
        await flush();
        assert(reads === 0 && coordinator.index.getEntries().length === 1127,
            "provisional Date restore attempted GPX access or lost cached entries");
        actual = true;
        coordinator.reconcileLibrary({ namespace: "date-repair", fileEntries, entries: cachedEntries });
        if (!dateAlreadyOpen) {
            assert(reads === 0, "Folder reconciliation eagerly read incomplete GPX metadata");
            coordinator.setMode("date");
        }
        await coordinator.index.build();
        await flush();
        const entries = coordinator.index.getEntries();
        assert(reads === 1126 && !pathsRead.includes(fileEntries[0].path),
            "Date repair did not target only the 1126 incomplete cached entries");
        assert(entries.length === 1127 && entries.every(value => value.metadataComplete) &&
            entries.every(value => value.resolvedDate instanceof Date),
            "actual GPX dates did not replace Unknown Date placeholders");
        assert(coordinator.dateTree.groups.every(group => group.kind !== "unknown") &&
            coordinator.dateTree.groups.map(group => group.label).join(",") === "2026年,2025年",
            "Date groups did not converge after actual filesystem reconciliation");
        coordinator.setMode("folder");
        coordinator.setMode("date");
        await flush();
        assert(reads === 1126, "complete Date metadata was read again when reopening Date");
        assert(writes === 0, "Date repair wrote GPX files");
        const unknown = new TrackDiscoveryEntry({ relativePath: "undated.gpx",
            originalFileName: "undated.gpx", displayName: "Undated", metadataComplete: true });
        const newFiles = [...fileEntries, { path: unknown.relativePath, fileHandle: { name: "undated.gpx" } }];
        coordinator.reconcileLibrary({ namespace: "date-repair", fileEntries: newFiles,
            entries: [...entries, unknown] });
        assert(reads === 1126 && coordinator.dateTree.groups.at(-1)?.kind === "unknown" &&
            coordinator.dateTree.groups.at(-1).children.length === 1,
            "genuine complete-but-undated GPX was reloaded or given an invented date");
        coordinator.clearLibrary();
    }
}

try {
    testBuilder();
    testModeStore();
    testLargeLazyProjection();
    testView();
    testGroupBulk();
    testMapPreservationContract();
    testFolderDisplayBatchScale();
    testTreeDisplayBatchScale();
    await testProvisionalFolderBatchRollback();
    await testProvisionalDisplayCacheScope();
    await testCoordinator();
    await testFolderOrderingMetadataFlow();
    await testOldCachedMetadataSelfHeals();
    await testReconciledIncompleteDates();
    output.textContent = `PASS: ${assertions} assertions`;
} catch (error) {
    output.textContent = `FAIL after ${assertions} assertions: ${error.stack || error}`;
}
