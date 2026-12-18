import App from "../../src/js/core/App.js";
import Config from "../../src/js/core/Config.js";
import TrackSourceResolver from "../../src/js/core/TrackSourceResolver.js";
import Folder from "../../src/js/models/Folder.js";
import Library from "../../src/js/models/Library.js";
import DisplaySnapshotStore from "../../src/js/services/DisplaySnapshotStore.js";
import TrackSummaryBuilder from "../../src/js/services/TrackSummaryBuilder.js";

const output = document.getElementById("result");
const SESSION_QUERY = new URLSearchParams(location.search).has("session");
const LIBRARY_NAME = "Desktop State Production";
const NAMESPACE = "local:desktop-state-production";
const TRACKS = ["a.gpx", "b.gpx", "c.gpx"];
let assertions = 0;

function assert(condition, message) {
    assertions += 1;
    if (!condition) throw new Error(message);
}

function waitFor(predicate, message, timeout = 5000) {
    const startedAt = performance.now();
    return new Promise((resolve, reject) => {
        const poll = () => {
            if (predicate()) return resolve();
            if (performance.now() - startedAt > timeout) {
                return reject(new Error(message));
            }
            setTimeout(poll, 10);
        };
        poll();
    });
}

function geometry(offset) {
    return {
        metadata: null,
        tracks: [{
            segments: [{ points: [
                { latitude: 34.5 + offset, longitude: 135.5 + offset },
                { latitude: 34.6 + offset, longitude: 135.6 + offset }
            ] }]
        }],
        waypoints: [],
        warnings: []
    };
}

function createLibraryFixture() {
    const rootHandle = { kind: "directory", name: LIBRARY_NAME };
    const root = new Folder(LIBRARY_NAME, rootHandle);
    const files = TRACKS.map((name, index) => {
        const file = new File([
            `<?xml version="1.0"?><gpx><trk><trkseg><trkpt lat="${34.5 + index}" lon="${135.5 + index}"/></trkseg></trk></gpx>`
        ], name, { type: "application/gpx+xml", lastModified: 1700000000000 + index });
        return {
            kind: "file",
            name,
            provisional: false,
            async getFile() { return file; },
            file,
            result: geometry(index / 10)
        };
    });

    root.gpxFiles.push(...files);
    return {
        library: new Library(LIBRARY_NAME, root, 1, files.length),
        files
    };
}

async function createSession({ actual = false } = {}) {
    document.body.innerHTML = '<main id="app"></main><pre id="session-result"></pre>';
    const sessionResult = document.getElementById("session-result");
    const app = new App();
    const appliedMapViews = [];
    const resolver = new TrackSourceResolver({
        catalog: app.libraryTrackCatalogCoordinator.catalog,
        getLibraryIdentity: () => app.gpxGeometryLoader.namespace
    });

    app.getColor = () => "#8f8300";
    app.librarySettingsCoordinator.load = async () => ({ source: "none" });
    app.librarySettingsCoordinator.applyLoad = () => true;
    app.initialize();
    app.gpxGeometryLoader.setSourceResolver(resolver);
    app.trackDiscoveryCoordinator.setSourceResolver(resolver);
    const setViewState = app.mapView.setViewState.bind(app.mapView);

    app.mapView.setViewState = (state, options) => {
        appliedMapViews.push({ ...state });
        return setViewState(state, options);
    };
    await waitFor(
        () => app.displaySnapshotCoordinator.getStatus().restoreState === "phaseB",
        "startup did not reach Fast Restore phase B"
    );
    const checkbox = path => app.treeView.fileNodes.get(path)
        ?.querySelector(".gpx-display-toggle");
    const snapshot = () => ({
        libraryId: app.viewStateCoordinator.getStatus().activeLibraryId,
        checked: TRACKS.filter(path => checkbox(path)?.checked),
        runtimeChecked: app.displayState.getCheckedPaths(),
        map: app.mapView.getViewState(),
        persisted: JSON.parse(localStorage.getItem("trailbook.viewState") ||
            '{"libraries":{}}')
    });
    const phases = {
        provisional: app.librarySnapshotService.isProvisional()
            ? snapshot()
            : null,
        actual: null
    };

    if (actual) {
        const fixture = createLibraryFixture();
        await app.handleLibraryLoaded(fixture.library, {
            generation: 1,
            isCurrent: () => true,
            cacheNamespace: NAMESPACE
        });
        try {
            await waitFor(
                () => app.displaySnapshotCoordinator.getStatus().restoreState === "ready",
                "actual Library did not become ready"
            );
        } catch (error) {
            throw new Error(`${error.message}: ${JSON.stringify({
                snapshot: app.displaySnapshotCoordinator.getStatus(),
                viewState: app.viewStateCoordinator.getStatus(),
                displayGeneration: app.displayState.getLibraryGeneration(),
                displays: [...app.displayState.getDisplays()].map(
                    ([path, value]) => ({
                        path,
                        checked: value.checked,
                        state: value.state
                    })
                ),
                queue: {
                    active: app.displayQueue.getActiveCount(),
                    queued: app.displayQueue.getQueuedCount()
                }
            })}`);
        }
        phases.actual = snapshot();
        const builder = new TrackSummaryBuilder();

        for (const [index, handle] of fixture.files.entries()) {
            const summary = builder.build(handle.name, handle.file, handle.result);
            await app.gpxGeometryLoader.repository.set(
                NAMESPACE,
                handle.name,
                handle.file,
                handle.result,
                summary
            );
            app.displayState.setCachedResult(handle.name, handle.result);
        }
    } else {
        await waitFor(
            () => app.librarySnapshotService.isProvisional(),
            "Display Snapshot did not restore a provisional Library"
        );
        await waitFor(
            () => !app.viewStateCoordinator.isRestoring(),
            "provisional View State restore did not settle"
        );
    }

    const setChecked = async (path, checked) => {
        const input = checkbox(path);
        if (!input) throw new Error(`missing production checkbox: ${path}`);
        input.checked = checked;
        input.dispatchEvent(new Event("change", { bubbles: true }));
        await waitFor(
            () => app.displayState.getDisplay(path)?.checked === checked,
            `runtime checkbox did not become ${checked}: ${path}`
        );
    };
    const setMap = async value => {
        app.mapView.map.setView([value.lat, value.lng], value.zoom, {
            animate: false
        });
        await waitFor(() => {
            const current = app.mapView.getViewState();
            return current.lat === value.lat && current.lng === value.lng &&
                current.zoom === value.zoom;
        }, "Leaflet map did not reach requested state");
    };
    const saveAndClose = async () => {
        app.viewStateCoordinator.flush();
        await app.displaySnapshotCoordinator.flush("production-path-test");
        dispatchEvent(new PageTransitionEvent("pagehide"));
        await Promise.resolve();
        return snapshot();
    };

    return {
        app, checkbox, setChecked, setMap, snapshot, saveAndClose,
        phases, appliedMapViews
    };
}

async function runChild() {
    const actual = new URLSearchParams(location.search).get("actual") === "1";
    window.productionSession = await createSession({ actual });
    document.getElementById("session-result").textContent = "READY";
}

function openSession(actual = false) {
    const iframe = document.createElement("iframe");
    iframe.src = `desktop-state-production-test.html?session=1&actual=${actual ? 1 : 0}&t=${Date.now()}`;
    document.getElementById("session-host").append(iframe);
    return waitFor(
        () => iframe.contentWindow?.productionSession,
        "production App session did not initialize"
    ).then(() => iframe);
}

async function closeSession(iframe) {
    const state = await iframe.contentWindow.productionSession.saveAndClose();
    iframe.remove();
    return state;
}

async function replaceSnapshotMap(map) {
    const store = new DisplaySnapshotStore(Config.displaySnapshot);
    const snapshot = await store.load();

    if (!snapshot || !await store.save({ ...snapshot, map })) {
        throw new Error("failed to create the stale Display Snapshot fixture");
    }
}

function sameMap(actual, expected) {
    return Math.abs(actual?.lat - expected.lat) < 0.001 &&
        Math.abs(actual?.lng - expected.lng) < 0.001 &&
        actual?.zoom === expected.zoom;
}

async function runParent() {
    localStorage.removeItem("trailbook.viewState");
    await new Promise(resolve => {
        const request = indexedDB.deleteDatabase("trailbook.displaySnapshot");
        request.onsuccess = request.onerror = request.onblocked = () => resolve();
    });
    await new Promise(resolve => {
        const request = indexedDB.deleteDatabase("trailbook.geometryCache");
        request.onsuccess = request.onerror = request.onblocked = () => resolve();
    });
    const positions = [
        { lat: 34.11, lng: 135.11, zoom: 11 },
        { lat: 35.22, lng: 136.22, zoom: 12 },
        { lat: 36.33, lng: 137.33, zoom: 13 }
    ];

    let frame = await openSession(true);
    let session = frame.contentWindow.productionSession;
    await session.setChecked("a.gpx", true);
    await session.setChecked("c.gpx", true);
    await session.setMap(positions[0]);
    const beforeToggle = session.app.mapView.getViewState();
    await session.setChecked("c.gpx", false);
    await new Promise(resolve => setTimeout(resolve, 300));
    let afterToggle = session.app.mapView.getViewState();
    assert(sameMap(afterToggle, beforeToggle),
        `Track checkbox OFF moved the production Leaflet map: ${JSON.stringify({ beforeToggle, afterToggle })}`);
    await session.setChecked("c.gpx", true);
    await new Promise(resolve => setTimeout(resolve, 300));
    afterToggle = session.app.mapView.getViewState();
    assert(sameMap(afterToggle, beforeToggle),
        `Track checkbox ON moved the production Leaflet map: ${JSON.stringify({ beforeToggle, afterToggle })}`);
    const first = await session.saveAndClose();
    const libraryId = first.libraryId;
    frame.remove();

    frame = await openSession(true);
    session = frame.contentWindow.productionSession;
    let state = session.snapshot();
    assert(state.libraryId === libraryId,
        `Library identity changed A->B: ${libraryId} -> ${state.libraryId}`);
    assert(state.checked.join(",") === "a.gpx,c.gpx",
        `Session 1 checkbox state did not reach actual DOM: ${JSON.stringify({
            provisional: session.phases.provisional,
            actual: session.phases.actual,
            final: state
        })}`);
    assert(sameMap(state.map, positions[0]),
        `A map state not restored: ${JSON.stringify(state.map)}`);
    await session.setChecked("a.gpx", false);
    await session.setChecked("b.gpx", true);
    await session.setChecked("c.gpx", false);
    await session.setMap(positions[1]);
    const savedB = await closeSession(frame);
    assert(savedB.persisted.libraries[libraryId]?.visibleTracks?.join(",") ===
        "b.gpx",
    `B visibleTracks were not persisted: ${JSON.stringify(savedB.persisted)}`);
    await replaceSnapshotMap(positions[0]);

    frame = await openSession(true);
    session = frame.contentWindow.productionSession;
    state = session.snapshot();
    assert(state.libraryId === libraryId,
        `Library identity changed B->C: ${libraryId} -> ${state.libraryId}`);
    assert(session.appliedMapViews.every(value => !sameMap(value, positions[0])),
        `stale Display Snapshot map was visibly applied: ${JSON.stringify(
            session.appliedMapViews
        )}`);
    assert(state.checked.join(",") === "b.gpx",
        `Session 2 checkbox state did not reach actual DOM: ${JSON.stringify({
            provisional: session.phases.provisional,
            actual: session.phases.actual,
            final: state
        })}`);
    assert(sameMap(state.map, positions[1]),
        `B map state not restored: ${JSON.stringify(state.map)}`);
    await session.setChecked("b.gpx", false);
    await session.setMap(positions[2]);
    const savedC = await closeSession(frame);
    assert(savedC.persisted.libraries[libraryId]?.visibleTracks?.length === 0,
        `C visibleTracks were not persisted: ${JSON.stringify(savedC.persisted)}`);

    frame = await openSession(true);
    session = frame.contentWindow.productionSession;
    state = session.snapshot();
    assert(state.libraryId === libraryId,
        `Library identity changed C->D: ${libraryId} -> ${state.libraryId}`);
    assert(state.checked.length === 0,
        `C checkbox state did not reach reconstructed DOM: ${state.checked}`);
    assert(sameMap(state.map, positions[2]),
        `C map state not restored: ${JSON.stringify(state.map)}`);
    frame.remove();

    frame = await openSession(false);
    session = frame.contentWindow.productionSession;
    const { app } = session;
    const discovery = app.trackDiscoveryCoordinator;
    discovery.setMode("date");
    const dateToggle = mode => discovery.displayActions.querySelector(
        `[data-display-all="${mode}"]`
    ).click();
    assert(app.librarySnapshotService.isProvisional() && !app.currentLibrary &&
        !app.displayState.getCachedResult("b.gpx"),
    "test did not start with an unchecked Track and only persistent geometry");
    dateToggle("off");
    dateToggle("on");
    await app.displayQueue.whenIdle();
    await new Promise(resolve => setTimeout(resolve, 20));
    assert(app.displayState.getCheckedPaths().length === TRACKS.length &&
        TRACKS.every(path => app.mapView.hasDisplay(path)),
    `Date all-on silently lost cached GPXs: ${JSON.stringify(session.snapshot())}`);
    dateToggle("off");
    assert(app.displayState.getCheckedPaths().length === 0 &&
        TRACKS.every(path => !app.mapView.hasDisplay(path)),
    "Date all-off did not clear the newly restored displays");
    dateToggle("on");
    await app.displayQueue.whenIdle();
    discovery.dateTree.setSelectedPath("b.gpx", { reveal: true });
    const checkbox = discovery.dateTree.renderedTrackRows.get("b.gpx")
        ?.querySelector(".date-tree-checkbox");
    assert(checkbox?.checked && sameMap(app.mapView.getViewState(), positions[2]),
        "Date all-on did not refresh checkboxes or moved the map");
    checkbox.click();
    await Promise.resolve();
    assert(!checkbox.checked && !app.mapView.hasDisplay("b.gpx"),
        "Date checkbox did not turn a cached Track off after all-on");
    checkbox.click();
    await app.displayQueue.whenIdle();
    assert(checkbox.checked && app.mapView.hasDisplay("b.gpx"),
        "Date checkbox did not turn a cached Track back on");
    frame.remove();
}

try {
    if (SESSION_QUERY) {
        await runChild();
    } else {
        await runParent();
        output.textContent = `PASS: ${assertions} assertions`;
    }
} catch (error) {
    (document.getElementById("session-result") || output).textContent =
        `FAIL after ${assertions} assertions\n${error.stack || error}`;
    throw error;
}
