import EventBus from "../../src/js/core/EventBus.js";
import Config from "../../src/js/core/Config.js";
import PreviousLibraryCoordinator from "../../src/js/core/PreviousLibraryCoordinator.js";
import TrackEditingCoordinator from "../../src/js/core/TrackEditingCoordinator.js";
import EditingPreviewLayerManager, {
    AFTER_POINT_STYLE,
    AFTER_STYLE,
    BEFORE_POINT_STYLE,
    BEFORE_STYLE,
    POINT_EDIT_TARGET_STYLE,
    TRANSLATION_TARGET_STYLE
} from "../../src/js/map/EditingPreviewLayerManager.js";
import LayerManager from "../../src/js/map/LayerManager.js";
import TrackSimplificationService from "../../src/js/services/TrackSimplificationService.js";
import SelectedTrackFileResolver from "../../src/js/services/SelectedTrackFileResolver.js";
import SelectionState from "../../src/js/state/SelectionState.js";
import LibraryAccessPanel from "../../src/js/ui/LibraryAccessPanel.js";
import TrackEditingInteractionGuard from "../../src/js/ui/TrackEditingInteractionGuard.js";
import TrackEditingPanel from "../../src/js/ui/TrackEditingPanel.js";
import TrackInfoView from "../../src/js/ui/TrackInfoView.js";
import MapView from "../../src/js/ui/MapView.js";

const output = document.getElementById("result");
let assertions = 0;

function assert(condition, message) {
    assertions += 1;
    if (!condition) throw new Error(message);
}

function point(latitude, longitude, time = null) {
    return Object.freeze({ latitude, longitude, time });
}

function createSource() {
    return Object.freeze({
        canSerialize: true,
        sourceFileName: "trip.gpx",
        tracks: Object.freeze([Object.freeze({
            segments: Object.freeze([
                Object.freeze({
                    points: Object.freeze([
                        point(35, 135, "2026-08-01T00:00:00Z"),
                        point(35, 135.001, "2026-08-01T00:01:00Z"),
                        point(35, 135.002)
                    ])
                }),
                Object.freeze({
                    points: Object.freeze([
                        point(36, 136),
                        point(Number.NaN, 136.001),
                        point(36, 136.002)
                    ])
                })
            ])
        })])
    });
}

function createDenseSource(pointCount = 24) {
    return Object.freeze({
        canSerialize: true,
        sourceFileName: "dense.gpx",
        tracks: Object.freeze([Object.freeze({
            segments: Object.freeze([Object.freeze({
                points: Object.freeze(Array.from(
                    { length: pointCount },
                    (_, index) => point(35, 135 + index * 0.00001)
                ))
            })])
        })])
    });
}

class PanelFake {

    constructor() {
        this.handlers = new Map();
        this.status = { dataset: {} };
        this.mode = "both";
        this.pointMode = "off";
        this.translationMode = false;
        this.tolerance = 10;
        this.calls = [];
    }

    on(action, handler) { this.handlers.set(action, handler); }
    attach(container) { this.container = container; }
    setSelectedTrack(path) {
        this.selectedPath = path;
        this.editDisabled = !path || this.editingAvailable === false;
    }
    setEditingAvailable(value) {
        this.editingAvailable = Boolean(value);
        this.setSelectedTrack(this.selectedPath);
    }
    setSourceWritable(value) { this.sourceWritable = Boolean(value); }
    getTolerance() { return this.tolerance; }
    getMode() { return this.mode; }
    setMode(value) { this.mode = value; }
    setModeDisabled(value) { this.modeDisabled = value; }
    isModeDisabled() { return Boolean(this.modeDisabled); }
    getPointMode() { return this.pointMode; }
    getTranslationMode() { return this.translationMode; }
    setTranslationMode(value) { this.translationMode = Boolean(value); }
    getPointAddMode() { return false; }
    setPointAddMode(value) { this.pointAddMode = value; }
    showLoading(path) { this.calls.push(["loading", path]); }
    showReady(value) { this.calls.push(["ready", value]); }
    showPreviewing(value) { this.calls.push(["previewing", value]); }
    showPreview(value) { this.calls.push(["preview", value]); }
    showApplied(value) { this.calls.push(["applied", value]); }
    showError(value) { this.calls.push(["error", value]); }
    showTrimPreview(message = "", pending = false) { this.trim = { message, pending }; }
    configureSave(value) { this.saveConfig = value; }
    configureDateCorrection(value) { this.dateConfig = value; }
    configureTranslation(value) { this.translation = value; }
    configurePointEditing(value) { this.pointEditing = value; }
    showDateError(value) { this.calls.push(["date-error", value]); }
    showDateMessage(value) { this.calls.push(["date-message", value]); }
    setSaveEnabled(value) { this.saveEnabled = value; }
    showSaving(value) { this.calls.push(["saving", value]); }
    showSaveSuccess(value) { this.calls.push(["saved", value]); }
    showSaveError(value) { this.calls.push(["save-error", value]); }
    showSaveCancelled() { this.calls.push(["save-cancelled"]); }
    getSaveButton() { return {}; }
    setHistoryState(value) { this.history = value; }
    showInactive() { this.calls.push(["inactive"]); }
    showDraft(path) { this.draftPath = path; this.calls.push(["draft", path]); }
    clearDraft() { this.draftPath = null; }
    focusEditButton() { this.focused = true; }
    emit(action, value) { this.handlers.get(action)?.(value); }
}

class PreviewLayersFake {

    constructor() {
        this.calls = [];
    }

    setSource(source) { this.calls.push(["source", source]); }
    setCandidate(source, masks, translation, pointEdits, deleted, added) {
        this.calls.push([
            "candidate", source, masks, translation, pointEdits, deleted, added
        ]);
    }
    setTranslationPreviewHandler(handler) { this.translationHandler = handler; }
    setTranslationCommitHandler(handler) { this.translationCommitHandler = handler; }
    setPointSelectionHandler(handler) { this.pointSelectionHandler = handler; }
    setPointEditHandler(handler) { this.pointEditHandler = handler; }
    setPointAddHandler(handler) { this.pointAddHandler = handler; }
    setPointDeleteHandler(handler) { this.pointDeleteHandler = handler; }
    setTranslationMode(value) {
        this.translationMode = Boolean(value);
        this.calls.push(["translation-mode", value]);
    }
    setPointEditingMode(value) {
        this.pointEditingMode = value;
        this.calls.push(["point-editing-mode", value]);
    }
    setPointAddMode(value) { this.pointAddMode = value; }
    clearPointSelection() {
        this.pointSelection = null;
        this.pointSelectionHandler?.(null);
    }
    setMode(mode) { this.mode = mode; this.calls.push(["mode", mode]); }
    setPointMode(mode) { this.calls.push(["point-mode", mode]); }
    clear() { this.calls.push(["clear"]); }
}

class InteractionGuardFake {

    constructor() { this.states = []; }
    setLocked(value) { this.states.push(value); }
}

class MapViewFake {

    constructor() { this.suppression = []; }
    setEditingTargetSuppressed(path, suppressed) {
        this.suppression.push([path, suppressed]);
    }
}

class SaveDialogFake {

    attach() { throw new Error("Save must not attach a confirmation dialog"); }
    async confirm() { throw new Error("Save must not request confirmation"); }
}

async function testCoordinatorLifecycle() {
    const eventBus = new EventBus();
    const selectionState = new SelectionState();
    const panel = new PanelFake();
    const previewLayers = new PreviewLayersFake();
    const interactionGuard = new InteractionGuardFake();
    const source = createSource();
    const mapView = new MapViewFake();
    let loadCount = 0;
    const saveBusy = [];
    const saved = [];
    const refreshed = [];
    const actualEntry = {
        path: "trip.gpx",
        parentPath: "",
        parentFolderHandle: {},
        fileHandle: { name: "trip.gpx", async createWritable() {} }
    };

    selectionState.select("trip.gpx", "system");

    const coordinator = new TrackEditingCoordinator({
        eventBus,
        selectionState,
        mapView,
        getLibraryToken: () => "library-a",
        getFileEntry: path => path === "trip.gpx"
            ? {
                path,
                fileHandle: { name: "trip.gpx", provisional: true }
            }
            : null,
        resolveEditableEntry: async path => path === "trip.gpx"
            ? actualEntry
            : null,
        getAvailabilityContext: () => ({
            directoryHandle: {}, permission: "granted"
        }),
        sourceLoader: {
            async load(handle, path) {
                loadCount += 1;
                assert(handle.name === "trip.gpx", "wrong FileHandle loaded");
                assert(path === "trip.gpx", "wrong relative path loaded");
                return source;
            }
        },
        simplification: new TrackSimplificationService(),
        dateCorrection: {
            getFirstTrackPointTime() { return new Date("2026-08-08T00:00:00Z"); },
            createDateFileName() { return null; },
            isDateFileName() { return false; },
            calculateOffset(_source, value) {
                assert(value === "2026-09-10", "wrong date correction input");
                return 33 * 24 * 60 * 60 * 1000;
            }
        },
        saveService: {
            async inspectBackup() { return { exists: false }; },
            async save(request) {
                saved.push(request);
                return {
                    fileName: "trip.gpx",
                    fileHandle: { name: "trip.gpx" },
                    source,
                    relativePath: "trip.gpx",
                    backupCreated: true
                };
            }
        },
        saveDialog: new SaveDialogFake(),
        refreshEditedFile: async value => {
            refreshed.push(value);
            return true;
        },
        setSaveBusy: value => saveBusy.push(value),
        panel,
        previewLayers,
        interactionGuard,
        previewDebounceMs: 0
    });

    coordinator.attach({});
    assert(panel.selectedPath === "trip.gpx", "selected Track not projected");
    assert(await coordinator.start(), "explicit Edit did not start session");
    assert(loadCount === 1, "source was loaded more than once");
    assert(interactionGuard.states.join() === "true",
        "selection was not locked while editing");
    assert(mapView.suppression[0].join() === "trip.gpx,true",
        "normal source Track was not suppressed during preview");
    assert(coordinator.session?.isActive, "editing session is not active");
    assert(previewLayers.calls.some(([name]) => name === "source"),
        "Before source layer was not created");
    assert(previewLayers.calls.some(([name]) => name === "candidate"),
        "After preview layer was not created");
    assert(panel.calls.some(([name]) => name === "preview"),
        "initial async preview was not shown");
    assert(panel.calls.some(([name]) => name === "previewing"),
        "preview progress was not shown");

    const simplificationPreview = coordinator.session.getPreview();
    const candidateCountBeforePointEditing = previewLayers.calls.filter(
        ([name]) => name === "candidate"
    ).length;

    assert(previewLayers.calls.some(call =>
        call[0] === "point-editing-mode" && call[1] === true),
    "Point Editing was not active immediately after entering the Editor");
    assert(previewLayers.calls.some(call =>
        call[0] === "translation-mode" && call[1] === false) &&
        panel.translationMode === false,
    "Track move mode did not default OFF when entering the Editor");
    assert(coordinator.session.getPreview() === simplificationPreview &&
        previewLayers.calls.filter(([name]) => name === "candidate").length ===
            candidateCountBeforePointEditing,
    "direct editing activation changed the simplification preview geometry");

    assert(coordinator.applySimplification(), "Apply did not update working mask");
    assert(coordinator.session.historyLength === 1,
        "Apply did not create exactly one command");
    panel.emit("translation-mode", true);
    assert(panel.translationMode === true &&
        previewLayers.translationMode === true &&
        panel.pointEditing?.enabled === false &&
        previewLayers.pointAddMode === false,
    "Track move mode did not exclusively enable the translation layer");
    previewLayers.translationHandler({
        latitudeDelta: 0.1,
        longitudeDelta: 0.2,
        northMeters: 11132,
        eastMeters: 18200
    });
    const historyBeforeTranslation = coordinator.session.historyLength;

    assert(previewLayers.translationCommitHandler(),
        "translation drag completion was not accepted");
    assert(coordinator.session.getTranslation().latitudeDelta === 0.1,
        "translation was not stored in the Session");
    assert(coordinator.session.historyLength === historyBeforeTranslation + 1,
        "one translation drag did not create exactly one history command");
    assert(coordinator.done(), "Done rejected translated draft");
    assert(panel.translationMode === false &&
        previewLayers.translationMode === false,
    "Done did not reset Track move mode OFF");
    assert(await coordinator.start(), "translated draft could not resume");
    const resumedPreview = coordinator.session.getPreview();
    assert(resumedPreview?.toleranceMeters === 10 &&
        resumedPreview.metrics.sourcePointCount === 6 &&
        resumedPreview.metrics.retainedPointCount === 5 &&
        panel.calls.at(-1)[0] === "preview",
    "reopening an edit did not automatically show the 10 m preview");
    assert(coordinator.session.historyLength === historyBeforeTranslation + 1 &&
        loadCount === 1 && saved.length === 0,
    "resuming the preview applied it, reloaded the source, or saved a GPX");
    assert(panel.translationMode === false &&
        previewLayers.translationMode === false &&
        panel.pointEditing?.enabled === true,
    "resumed editing session did not default Track move mode OFF");
    assert(coordinator.session.getTranslation().longitudeDelta === 0.2,
        "Done/resume lost Track translation");
    assert(coordinator.undo(), "Undo failed");
    assert(coordinator.session.canRedo, "Undo did not enable Redo");
    assert(coordinator.redo(), "Redo failed");
    assert(coordinator.session.canUndo, "Redo did not restore Undo state");
    assert(await coordinator.applyDate("2026-09-10"),
        "date correction did not enter the editing history");
    assert(coordinator.session.getTimeOffsetMs() === 33 * 24 * 60 * 60 * 1000,
        "date correction offset was not stored in the Session");
    assert(panel.mode === "both" && !panel.modeDisabled &&
        previewLayers.pointEditingMode === true,
    "direct Point Editing changed or locked the Map preview controls");
    panel.emit("point-add-mode", true);
    assert(previewLayers.pointAddMode === true,
        "point add mode did not propagate from Panel to Preview Layer");
    previewLayers.pointSelectionHandler({
        trackIndex: 0,
        segmentIndex: 0,
        pointIndex: 1
    });
    assert(panel.pointEditing?.selected?.pointIndex === 1,
        "point selection was not projected to the Editor panel");
    assert(panel.pointEditing?.pointTime === "2026-08-01T00:01:00Z",
        "point selection did not project the source GPX time to the Editor panel");
    assert(previewLayers.pointEditHandler(
        { trackIndex: 0, segmentIndex: 0, pointIndex: 1 },
        { latitude: 35.4, longitude: 135.6 }
    ), "point drag was not committed through the Coordinator");
    assert(coordinator.session.getPointEdits()[0].latitude === 35.3 &&
        coordinator.session.getPointEdits()[0].longitude === 135.4,
    "displayed point coordinate was not converted before translation");
    const addedPoint = previewLayers.pointAddHandler({
        trackIndex: 0,
        segmentIndex: 0,
        insertionPosition: 0.5,
        latitude: 35.25,
        longitude: 135.35
    });
    assert(addedPoint?.addedPointId &&
        coordinator.session.getAddedPoints().length === 1,
    "point add was not committed through the Coordinator");
    assert(previewLayers.pointAddMode === true &&
        panel.pointEditing?.addMode === true,
    "preview refresh cleared the Coordinator-owned point add mode");
    assert(previewLayers.pointDeleteHandler(addedPoint) &&
        coordinator.session.getAddedPoints().length === 0,
    "context-menu Delete did not use the Coordinator Delete command");
    assert(coordinator.undo() && coordinator.session.getAddedPoints().length === 1,
        "context-menu Delete Undo failed");
    panel.emit("point-add-mode", false);
    assert(previewLayers.pointAddMode === false,
        "point add mode OFF did not propagate to Preview Layer");
    panel.tolerance = 20;
    assert(coordinator.done(), "Done rejected point-edit draft");
    assert(await coordinator.start(), "point-edit draft could not resume");
    assert(coordinator.session.getPreview()?.toleranceMeters === 20,
        "resumed preview did not use the current tolerance");
    assert(previewLayers.calls.filter(call =>
        call[0] === "point-editing-mode" && call[1] === true).length >= 2,
    "resumed draft did not reactivate direct Point Editing");
    assert(panel.translationMode === false,
        "new point-editing session enabled Track movement");
    assert(coordinator.session.getPointEdits().length === 1,
        "Done/resume lost point edit state");
    assert(coordinator.session.getAddedPoints().length === 1,
        "Done/resume lost added point state");
    previewLayers.pointSelection = {
        trackIndex: 0,
        segmentIndex: 0,
        pointIndex: 0
    };
    previewLayers.pointSelectionHandler(previewLayers.pointSelection);
    panel.emit("point-delete");
    assert(coordinator.session.getDeletedPoints()[0]?.pointIndex === 0,
        "point delete was not committed through the Coordinator");

    const saveResult = await coordinator.save();
    assert(saveResult?.refreshSucceeded,
        "verified in-place Save was not refreshed into the Library");
    assert(saved.length === 1 && refreshed.length === 1,
        "Save or Library refresh ran more than once");
    assert(saved[0].timeOffsetMs === 33 * 24 * 60 * 60 * 1000,
        "Save did not receive the Session date offset");
    assert(saved[0].translation.latitudeDelta === 0.1 &&
        saved[0].translation.longitudeDelta === 0.2,
    "Save did not receive the Session Track translation");
    assert(saved[0].pointEdits.length === 1 &&
        saved[0].pointEdits[0].pointIndex === 1,
    "Save did not receive source-indexed point edits");
    assert(saved[0].addedPoints.length === 1 &&
        saved[0].deletedPoints[0].pointIndex === 0,
    "Save did not receive point add/delete state");
    assert(saveBusy.join() === "true,false",
        "Save busy state was not bounded to the operation");
    assert(coordinator.session === null && coordinator.draft?.session.isActive,
        "successful Save did not finish the active Editor session");
    assert(panel.draftPath === "trip.gpx", "Save completion did not identify draft");
    assert(mapView.suppression.at(-1).join() === "trip.gpx,false",
        "Save completion did not restore normal Track presentation");
    assert(await coordinator.start(), "saved draft could not be reopened");
    assert(coordinator.session && !coordinator.session.isDirty,
        "successful Save did not rebase the resumed session to edited source");
    assert(coordinator.session.getPreview()?.toleranceMeters === 20 && saved.length === 1,
        "resuming after Save did not recalculate, or unexpectedly saved again");

    panel.emit("mode", "before");
    assert(previewLayers.calls.some(call =>
        call[0] === "mode" && call[1] === "before"),
    "Before mode was not forwarded");

    panel.emit("point-mode", "after");
    assert(previewLayers.calls.some(call =>
        call[0] === "point-mode" && call[1] === "after"),
    "After point mode was not forwarded");

    panel.emit("translation-mode", true);
    assert(panel.translationMode && previewLayers.translationMode,
        "Track move mode could not be enabled before Cancel");
    assert(coordinator.cancel(), "Cancel did not close editing session");
    assert(coordinator.session === null, "Cancel retained session");
    assert(coordinator.draft === null, "Cancel retained the Done draft");
    assert(!panel.translationMode && !previewLayers.translationMode,
        "Cancel did not reset Track move mode OFF");
    assert(interactionGuard.states.join() ===
        "true,false,true,false,true,false,true,false",
        "Done / resume / Cancel interaction lock lifecycle is incorrect");
    assert(previewLayers.calls.at(-1)[0] === "clear",
        "Cancel did not remove preview layers");
    assert(panel.focused, "Cancel did not restore Editor focus");
}

async function testSelectionAndSourceGuards() {
    const eventBus = new EventBus();
    const selectionState = new SelectionState();
    const panel = new PanelFake();
    const previewLayers = new PreviewLayersFake();
    const interactionGuard = new InteractionGuardFake();
    const mapView = new MapViewFake();
    const coordinator = new TrackEditingCoordinator({
        eventBus,
        selectionState,
        mapView,
        getFileEntry: () => null,
        sourceLoader: { async load() { throw new Error("unexpected load"); } },
        panel,
        previewLayers,
        interactionGuard
    });

    coordinator.attach({});
    assert(!await coordinator.start(), "Edit started without selection");
    assert(interactionGuard.states.length === 0,
        "missing selection changed interaction state");

    selectionState.select("missing.gpx", "system");
    eventBus.emit("selection:changed", { path: "missing.gpx" });
    assert(panel.selectedPath === "missing.gpx",
        "selection change was not projected to Edit action");
    assert(!await coordinator.start(), "Edit started without FileHandle");
    eventBus.emit("library:provisional-state-changed", { provisional: true });
    await Promise.resolve();
    assert(panel.editingAvailable === false && panel.editDisabled,
        "missing selected source did not disable Desktop editing");
    eventBus.emit("library:provisional-state-changed", { provisional: false });
    await Promise.resolve();
    assert(panel.editingAvailable === false && panel.editDisabled,
        "whole-Library readiness enabled editing without a selected source");
}

async function testPreviewAbort() {
    const eventBus = new EventBus();
    const selectionState = new SelectionState();
    const panel = new PanelFake();
    const source = createSource();
    const mapView = new MapViewFake();
    const signals = [];
    let call = 0;
    let resolvePending = null;
    const service = {
        async createPreview(candidate, tolerance, options) {
            call += 1;
            signals.push(options.signal);
            if (call === 1) {
                return new TrackSimplificationService().createPreview(
                    candidate,
                    tolerance,
                    options
                );
            }
            return new Promise(resolve => { resolvePending = resolve; });
        }
    };

    selectionState.select("trip.gpx", "system");
    const coordinator = new TrackEditingCoordinator({
        eventBus,
        selectionState,
        mapView,
        getFileEntry: () => ({
            parentFolderHandle: {},
            fileHandle: { async createWritable() {} }
        }),
        getAvailabilityContext: () => ({
            directoryHandle: {}, permission: "granted"
        }),
        sourceLoader: { async load() { return source; } },
        simplification: service,
        panel,
        previewLayers: new PreviewLayersFake(),
        interactionGuard: new InteractionGuardFake(),
        previewDebounceMs: 1000
    });

    coordinator.attach({});
    await coordinator.start();
    const pending = coordinator.requestPreview(20);
    await Promise.resolve();
    coordinator.schedulePreview(30);
    assert(signals[1].aborted, "new preview did not abort prior request");
    coordinator.cancel({ restoreFocus: false });
    resolvePending?.(null);
    await pending;
    assert(coordinator.session === null, "stale preview revived cancelled session");
}

async function testSelectedTrackFileResolver() {
    const calls = [];
    const fileHandle = {
        kind: "file",
        name: "day.gpx",
        async createWritable() {}
    };
    const nested = {
        kind: "directory",
        async getDirectoryHandle(name, options) {
            calls.push(["directory", name, options.create]);
            return this;
        },
        async getFileHandle(name, options) {
            calls.push(["file", name, options.create]);
            return fileHandle;
        }
    };
    const resolved = await new SelectedTrackFileResolver().resolve(
        nested,
        "folder/sub/day.gpx"
    );

    assert(resolved.fileHandle === fileHandle &&
        resolved.parentFolderHandle === nested,
    "selected Track did not resolve to its actual writable handles");
    assert(calls.map(call => call.slice(0, 2).join(":" )).join(",") ===
        "directory:folder,directory:sub,file:day.gpx",
    "selected Track resolution did not traverse only its relative path");
    assert(calls.every(call => call[2] === false),
        "selected Track resolution attempted to create filesystem entries");
    assert(await new SelectedTrackFileResolver().resolve(nested, "../day.gpx") ===
        null,
    "selected Track resolution accepted parent traversal");

    const unicode = await new SelectedTrackFileResolver().resolve(
        nested,
        "プジョー106\\2009_04_29-05_08.gpx"
    );
    assert(unicode?.fileHandle === fileHandle,
        "selected Track resolver did not normalize a Windows-style path");
}

async function testAvailabilityGeneration() {
    const eventBus = new EventBus();
    const selectionState = new SelectionState();
    const panel = new PanelFake();
    const pending = [];
    let notifyAvailabilityChange = null;
    const actualEntry = {
        path: "trip.gpx",
        parentFolderHandle: {},
        fileHandle: { async createWritable() {} }
    };

    selectionState.select("trip.gpx", "system");
    const coordinator = new TrackEditingCoordinator({
        eventBus,
        selectionState,
        mapView: new MapViewFake(),
        getFileEntry: () => null,
        getAvailabilityContext: () => ({
            mobile: false,
            libraryProvisional: true,
            phaseBStatus: "started",
            directoryHandle: { kind: "directory", name: "Library" },
            directoryHandleSource: "previous-library",
            permission: "granted",
            treeEntryPath: "trip.gpx",
            treeSelectedPath: "trip.gpx"
        }),
        resolveEditableEntry: () => new Promise(resolve => pending.push(resolve)),
        subscribeAvailabilityChanges: listener => {
            notifyAvailabilityChange = listener;
            return () => { notifyAvailabilityChange = null; };
        },
        panel,
        previewLayers: new PreviewLayersFake(),
        interactionGuard: new InteractionGuardFake(),
        saveDialog: new SaveDialogFake()
    });

    coordinator.attach({});
    assert(pending.length === 1,
        "startup availability evaluation did not start the resolver");
    notifyAvailabilityChange({ permission: "granted", hasHandle: true });
    assert(pending.length === 2,
        "permission change did not create a new evaluation generation");
    pending[1](actualEntry);
    await Promise.resolve();
    await Promise.resolve();
    assert(panel.editingAvailable && !panel.editDisabled,
        "latest successful generation did not enable editing");
    pending[0](null);
    await Promise.resolve();
    await Promise.resolve();
    assert(panel.editingAvailable && !panel.editDisabled,
        "stale resolver completion overwrote the latest Panel state");
    await new Promise(resolve => setTimeout(resolve, 5000));
    assert(panel.editingAvailable && !panel.editDisabled,
        "editing availability did not remain stable for five seconds");
}

async function testPermissionAvailabilityPropagation() {
    const eventBus = new EventBus();
    const selectionState = new SelectionState();
    const panel = new PanelFake();
    let permission = "unknown";
    let directoryHandle = null;
    let notifyAvailabilityChange = null;
    const resolvedRoots = [];
    const actualEntry = {
        path: "trip.gpx",
        parentFolderHandle: {},
        fileHandle: { async createWritable() {} }
    };

    selectionState.select("trip.gpx", "system");
    const coordinator = new TrackEditingCoordinator({
        eventBus,
        selectionState,
        mapView: new MapViewFake(),
        getFileEntry: () => null,
        getAvailabilityContext: () => ({
            mobile: false,
            libraryProvisional: true,
            phaseBStatus: "started",
            directoryHandle,
            directoryHandleSource: "previous-library",
            permission,
            treeEntryPath: "trip.gpx",
            treeSelectedPath: "trip.gpx"
        }),
        resolveEditableEntry: async (_path, root) => {
            resolvedRoots.push(root);
            return actualEntry;
        },
        subscribeAvailabilityChanges: listener => {
            notifyAvailabilityChange = listener;
            return () => { notifyAvailabilityChange = null; };
        },
        panel,
        previewLayers: new PreviewLayersFake(),
        interactionGuard: new InteractionGuardFake(),
        saveDialog: new SaveDialogFake()
    });

    coordinator.attach({});
    await Promise.resolve();
    assert(!panel.editingAvailable,
        "startup without permission/Handle enabled editing");
    directoryHandle = { kind: "directory", name: "Library A" };
    permission = "granted";
    notifyAvailabilityChange({ permission, hasHandle: true });
    await Promise.resolve();
    await Promise.resolve();
    assert(panel.editingAvailable && !panel.editDisabled,
    "permission/Handle notification did not enable the selected actual Track");
    assert(resolvedRoots.at(-1) === directoryHandle,
        "permission-triggered evaluation did not use the notified DirectoryHandle");

    permission = "prompt";
    notifyAvailabilityChange({ permission, hasHandle: true });
    await Promise.resolve();
    assert(!panel.editingAvailable,
    "prompt permission did not disable editing");
    permission = "denied";
    notifyAvailabilityChange({ permission, hasHandle: true });
    await Promise.resolve();
    assert(!panel.editingAvailable,
    "denied permission did not disable editing");
    permission = "granted";
    directoryHandle = null;
    notifyAvailabilityChange({ permission, hasHandle: false });
    await Promise.resolve();
    assert(!panel.editingAvailable,
    "granted permission without a DirectoryHandle enabled editing");
    const reopenedHandle = { kind: "directory", name: "Library B" };

    directoryHandle = reopenedHandle;
    notifyAvailabilityChange({ permission, hasHandle: true });
    await Promise.resolve();
    await Promise.resolve();
    assert(panel.editingAvailable && resolvedRoots.at(-1) === reopenedHandle,
        "late/reopened DirectoryHandle did not re-evaluate the selected Track");
    selectionState.clear("system");
    eventBus.emit("selection:changed", { path: null });
    await Promise.resolve();
    assert(!panel.editingAvailable,
    "permission notification enabled editing without a selected Track");
}

async function testCurrentPermissionHydration() {
    const eventBus = new EventBus();
    const selectionState = new SelectionState();
    const panel = new PanelFake();
    const handle = { kind: "directory", name: "Library" };
    const actualEntry = {
        path: "trip.gpx",
        parentFolderHandle: handle,
        fileHandle: { async createWritable() {} }
    };
    let listener = null;

    selectionState.select("trip.gpx", "system");
    const coordinator = new TrackEditingCoordinator({
        eventBus,
        selectionState,
        mapView: new MapViewFake(),
        getFileEntry: () => null,
        getAvailabilityContext: () => ({
            mobile: false,
            libraryProvisional: true,
            phaseBStatus: "started",
            directoryHandle: handle,
            directoryHandleSource: "previous-library",
            permission: "granted",
            treeEntryPath: "trip.gpx",
            treeSelectedPath: "trip.gpx"
        }),
        resolveEditableEntry: async () => actualEntry,
        subscribeAvailabilityChanges: callback => {
            listener = callback;
            callback({
                permission: "granted",
                hasHandle: true,
                handle,
                status: "saved / granted"
            }, { reason: "hydrated" });
            return () => { listener = null; };
        },
        panel,
        previewLayers: new PreviewLayersFake(),
        interactionGuard: new InteractionGuardFake(),
        saveDialog: new SaveDialogFake()
    });

    coordinator.attach({});
    await Promise.resolve();
    await Promise.resolve();
    assert(panel.editingAvailable && !panel.editDisabled,
        "Previous-first initialization did not enable the selected Track");
    listener({ permission: "granted", hasHandle: true, handle }, {
        reason: "changed"
    });
    listener({ permission: "granted", hasHandle: true, handle }, {
        reason: "changed"
    });
    await Promise.resolve();
    await Promise.resolve();
    assert(panel.editingAvailable && !panel.editDisabled,
        "duplicate current-state notifications corrupted availability");

    const laterSelection = new SelectionState();
    const laterPanel = new PanelFake();
    const laterEventBus = new EventBus();
    const laterCoordinator = new TrackEditingCoordinator({
        eventBus: laterEventBus,
        selectionState: laterSelection,
        mapView: new MapViewFake(),
        getFileEntry: () => null,
        getAvailabilityContext: () => ({
            mobile: false,
            directoryHandle: handle,
            directoryHandleSource: "previous-library",
            permission: "granted"
        }),
        resolveEditableEntry: async () => actualEntry,
        subscribeAvailabilityChanges: callback => {
            callback({ permission: "granted", hasHandle: true, handle }, {
                reason: "hydrated"
            });
            return () => {};
        },
        panel: laterPanel,
        previewLayers: new PreviewLayersFake(),
        interactionGuard: new InteractionGuardFake(),
        saveDialog: new SaveDialogFake()
    });

    laterCoordinator.attach({});
    await Promise.resolve();
    assert(!laterPanel.editingAvailable,
        "hydrated permission enabled editing without a selection");
    laterSelection.select("trip.gpx", "system");
    laterEventBus.emit("selection:changed", { path: "trip.gpx" });
    await Promise.resolve();
    await Promise.resolve();
    assert(laterPanel.editingAvailable && !laterPanel.editDisabled,
        "Track selected after permission hydration did not enable editing");
}

async function testRestoredEditorVisibility() {
    const eventBus = new EventBus();
    const selectionState = new SelectionState();
    const panel = new TrackEditingPanel();
    const trackInfo = new TrackInfoView();
    const libraryAccess = new LibraryAccessPanel();
    libraryAccess.setProvisionalLibrary(true);
    const container = document.createElement("div");
    const path = "trip.gpx";
    let library = null;
    let resolves = 0;
    let reads = 0;
    let start;
    let notifyPermissions;
    let directoryHandle = null;
    let permission = "unknown";
    let actualPermission = "prompt";
    let permissionQueries = 0;
    let permissionRequests = 0;
    let mobile = false;
    const fileHandle = { kind: "file", name: path, async createWritable() {
        throw new Error("Showing the editor must not write GPX");
    } };
    const handle = {
        kind: "directory",
        async queryPermission() { permissionQueries += 1; return actualPermission; },
        async requestPermission() {
            permissionRequests += 1;
            return actualPermission;
        },
        async getDirectoryHandle() { throw new Error("unexpected directory lookup"); },
        async getFileHandle(name) {
            resolves += 1;
            return name === path ? fileHandle : null;
        }
    };
    const resolver = new SelectedTrackFileResolver();
    const coordinator = new TrackEditingCoordinator({
        eventBus, selectionState, mapView: new MapViewFake(), panel,
        getFileEntry: () => null,
        getLibraryToken: () => library,
        getAvailabilityContext: () => ({
            mobile, provisional: library === null, directoryHandle, permission
        }),
        queryDirectoryPermission: directory => directory.queryPermission({ mode: "read" }),
        showLibraryAccess: () => libraryAccess.showChangeOptions(),
        resolveEditableEntry: (selectedPath, directory) => resolver.resolve(directory, selectedPath),
        subscribeAvailabilityChanges: listener => { notifyPermissions = listener; },
        setEditAvailability: available => trackInfo.setEditPresentation(available),
        sourceLoader: { async load() { reads += 1; return createSource(); } },
        saveService: { async inspectBackup() { return { exists: false }; } },
        previewLayers: new PreviewLayersFake(), interactionGuard: new InteractionGuardFake()
    });
    container.append(trackInfo.element, libraryAccess.element);
    document.body.append(container);
    coordinator.attach(container);
    trackInfo.setEditHandler(() => { start = coordinator.start(); });
    const select = async selectedPath => {
        const change = selectedPath ? selectionState.select(selectedPath, "map")
            : selectionState.clear("map");
        if (change) eventBus.emit("selection:changed", { path: change.selectedPath });
        await new Promise(resolve => setTimeout(resolve, 0));
    };

    assert(panel.element.hidden && trackInfo.editButton.disabled,
        "restored Library exposed the Editor before selecting a file");
    await select(path);
    const guidance = panel.element.querySelector(".editor-library-access");
    const accessButton = panel.element.querySelector("[data-editor-action='library-access']");
    assert(!panel.element.hidden && !guidance.hidden && panel.body.hidden,
        "cached selection without a previous handle hid the Editor access guidance");
    assert(panel.editButton.disabled && trackInfo.editButton.disabled &&
        permissionQueries === 0 && resolves === 0 && reads === 0,
        "cached selection without a previous handle attempted to open a GPX");
    accessButton.click();
    assert(libraryAccess.libraryChange.open &&
        document.activeElement === libraryAccess.manualLibraryButton,
        "Editor did not open and focus the existing folder selector");
    libraryAccess.libraryChange.open = false;
    libraryAccess.setLibraryRefreshState({ canManualRefresh: true });
    directoryHandle = handle;
    permission = "prompt";
    notifyPermissions();
    await new Promise(resolve => setTimeout(resolve, 0));
    assert(!panel.element.hidden && !guidance.hidden && panel.editButton.disabled &&
        resolves === 0,
        "prompt permission hid the Editor or tried to use the handle");
    accessButton.click();
    assert(libraryAccess.libraryChange.open &&
        document.activeElement === libraryAccess.libraryRefreshButton,
        "Editor did not focus the existing refresh action with a previous handle");
    // The browser can grant the saved handle without a new persistence event.
    actualPermission = "granted";
    await select(null);
    await select(path);
    assert(!trackInfo.editButton.disabled && !panel.editButton.disabled,
        "a stale prompt status blocked editing despite a granted browser handle");
    assert(guidance.hidden, "permission recovery left obsolete Editor access guidance visible");
    assert(!panel.element.hidden && panel.element.getClientRects().length > 0 &&
        panel.body.hidden && reads === 0,
    "a restored writable Track enabled Edit but left the Editor hidden or read GPX on selection");
    trackInfo.editButton.click();
    assert(await start && !panel.element.hidden && !panel.body.hidden && reads === 1,
        "Track Info Edit did not open the visible Editor during restore");
    coordinator.cancel({ restoreFocus: false });
    permission = "granted";
    notifyPermissions();
    await new Promise(resolve => setTimeout(resolve, 0));
    assert(!panel.element.hidden, "same-source permission update hid the restored Editor");
    library = { capabilities: { readOnly: false }, rootFolder: { handle } };
    // Saving a Previous Library record is not required to edit the open Folder.
    permission = "unknown";
    await select(null);
    await select(path);
    assert(!panel.editButton.disabled && guidance.hidden,
        "the open writable Folder required successful Previous Library persistence");
    // A saved granted status must not let a revoked browser handle through.
    permission = "granted";
    actualPermission = "denied";
    const beforeDenied = resolves;
    await select(null);
    await select(path);
    assert(panel.editButton.disabled && !guidance.hidden && resolves === beforeDenied,
        "stale granted status bypassed browser permission denial");
    library = null;
    actualPermission = "granted";
    await select("missing.gpx");
    assert(!panel.element.hidden && !guidance.hidden && panel.editButton.disabled &&
        trackInfo.editButton.disabled && reads === 1,
        "missing restored Track did not give guidance or allowed editing");
    mobile = true;
    await select(path);
    assert(panel.element.hidden && trackInfo.editButton.disabled,
        "mobile displayed restored Editor access guidance");
    mobile = false;
    library = { capabilities: { readOnly: true } };
    const beforeReadOnly = resolves;
    await select(null);
    await select(path);
    assert(panel.element.hidden && trackInfo.editButton.disabled && resolves === beforeReadOnly &&
        !await coordinator.start(), "read-only Library reused a previous writable handle");
    assert(permissionQueries > 0 && permissionRequests === 0,
        "checking editor availability prompted for permission instead of querying it");
    container.remove();
}

async function testPreviousLibraryAvailabilityNotification() {
    let permission = "prompt";
    const handle = {
        kind: "directory",
        name: "Library",
        async queryPermission() { return permission; },
        async requestPermission() {
            permission = "granted";
            return permission;
        }
    };
    const states = [];
    const noOp = () => {};
    const previous = new PreviousLibraryCoordinator({
        store: {
            async load() { return handle; },
            getStatus() { return "ready"; },
            async resolveCacheNamespace() { return "local:test"; }
        },
        scanner: { async scan(root) { return { rootFolder: { handle: root } }; } },
        toolbar: { setFolderPickerState: noOp },
        accessPanel: {
            setPreviousLibraryAction: noOp,
            setManualLibraryAction: noOp,
            setPreviousLibraryStatus: noOp,
            setFolderPickerState: noOp,
            showInitial: noOp,
            showPreviousLibrary: noOp,
            showLoading: noOp,
            hide: noOp
        },
        statusBar: {
            showInitial: noOp,
            showLibraryLoading: noOp,
            showError: noOp
        },
        canSwitchLibrary: () => true,
        flushViewState: noOp,
        beforeLoad: noOp,
        applyLibrary: async () => true,
        getCurrentLibrary: () => null,
        getSupport: () => ({ available: true, isMobile: false })
    });
    const unsubscribe = previous.subscribePersistenceStatus(
        (state, context) => states.push({ state, context })
    );

    assert(states.length === 0,
        "default pre-initialization state caused a duplicate hydration");
    await previous.initialize();
    assert(states.at(-1).context.reason === "changed" &&
        states.at(-1).state.permission === "prompt" &&
        states.at(-1).state.hasHandle &&
        states.at(-1).state.handle === handle,
    "Previous Library prompt/Handle state was not published to subscribers");
    const hydratedStates = [];
    const unsubscribeHydrated = previous.subscribePersistenceStatus(
        (state, context) => hydratedStates.push({ state, context })
    );

    assert(hydratedStates.length === 1 &&
        hydratedStates[0].context.reason === "hydrated" &&
        hydratedStates[0].state.permission === "prompt" &&
        hydratedStates[0].state.handle === handle,
    "subscriber registered after initialization did not receive current state");
    await previous.openPrevious();
    assert(states.at(-1).state.permission === "granted" &&
        states.at(-1).state.hasHandle,
    "Previous Library granted state was not published to subscribers");
    const count = states.length;

    unsubscribe();
    unsubscribeHydrated();
    await previous.openPrevious();
    assert(states.length === count,
        "Previous Library availability subscriber could not be removed");
}

function createLeafletFakes() {
    const createdLines = [];
    const displayed = new Set();
    const panes = new Map();
    let draggingEnabled = true;
    const map = {
        getPane: name => panes.get(name) || null,
        createPane(name) {
            const pane = { style: {} };
            panes.set(name, pane);
            return pane;
        },
        hasLayer: group => displayed.has(group),
        getCenter: () => ({ lat: 35, lng: 135 }),
        getZoom: () => 10,
        project: value => ({ x: value.lng * 100, y: -value.lat * 100 }),
        unproject: value => ({ lat: -value.y / 100, lng: value.x / 100 }),
        mouseEventToContainerPoint: event => ({
            x: event.clientX,
            y: event.clientY
        }),
        dragging: {
            enabled: () => draggingEnabled,
            disable: () => { draggingEnabled = false; },
            enable: () => { draggingEnabled = true; }
        }
    };

    globalThis.L = {
        canvas(options = {}) { return { kind: "canvas", options }; },
        layerGroup() {
            return {
                layers: [],
                addTo() { displayed.add(this); return this; },
                remove() { displayed.delete(this); }
            };
        },
        polyline(latLngs, options) {
            const line = {
                latLngs,
                options,
                handlers: {},
                on(name, handler) { this.handlers[name] = handler; return this; },
                setStyle(style) { Object.assign(this.options, style); },
                bringToFront() { this.broughtToFront = true; },
                addTo(group) { group.layers.push(this); return this; }
            };
            createdLines.push(line);
            return line;
        },
        circleMarker(latLng, options) {
            const pointLayer = {
                latLng,
                options,
                isPoint: true,
                handlers: {},
                on(name, handler) { this.handlers[name] = handler; return this; },
                setLatLng(value) { this.latLng = value; return this; },
                addTo(target) {
                    if (target.layers) target.layers.push(this);
                    else displayed.add(this);
                    return this;
                },
                remove() { displayed.delete(this); }
            };
            createdLines.push(pointLayer);
            return pointLayer;
        }
    };

    return { map, createdLines, displayed, panes };
}

function testNormalTrackSuppression() {
    const { map, displayed } = createLeafletFakes();
    const clickedPaths = [];
    const manager = new LayerManager(map, {
        trackStyle: {
            selectedWeightOffset: 3,
            outlineWeightOffset: 2
        }
    }, {
        onTrackClick(path) { clickedPaths.push(path); }
    });
    const result = {
        tracks: [{ segments: [{ points: [point(35, 135), point(35, 136)] }] }],
        waypoints: []
    };

    manager.setTrackPresentationVisible("trip.gpx", false);
    manager.displayGPX("trip.gpx", result, {
        color: "#123456",
        weight: 2,
        opacity: 0.55
    });
    assert(displayed.size === 0,
        "late normal Track display bypassed editing suppression");
    manager.setSelectedPath(
        "trip.gpx",
        { color: "#123456", weight: 5, opacity: 1 },
        { color: "#ffffff", weight: 7, opacity: 0.95 }
    );
    assert(displayed.size === 0,
        "selection outline bypassed editing suppression");
    assert(manager.setTrackPresentationVisible("trip.gpx", true),
        "normal Track presentation could not be restored");
    assert(displayed.size === 2,
        "normal Track and outline were not restored together");
    const mainLayer = manager.layers.get("trip.gpx").segments[0].mainLayer;
    assert(mainLayer.options.interactive === true,
        "restored normal Track is not interactive");
    assert(typeof mainLayer.handlers.click === "function",
        "restored normal Track lost its click listener");
    mainLayer.handlers.click({ originalEvent: {} });
    assert(clickedPaths.at(-1) === "trip.gpx",
        "restored normal Track click did not reach selection callback");
    assert(manager.setTrackTimeVisible("trip.gpx", false),
        "time range could not temporarily hide a displayed Track");
    assert(displayed.size === 0,
        "time range left normal Track or outline visible");
    manager.setTrackPresentationVisible("trip.gpx", true);
    assert(displayed.size === 0,
        "editing visibility overrode the active time range");
    assert(manager.setTrackTimeVisible("trip.gpx", true) && displayed.size === 2,
        "time range did not restore normal Track and outline together");
    assert(manager.setTrackPresentationVisible("trip.gpx", false),
        "normal Track presentation could not be hidden again");
    assert(displayed.size === 0,
        "normal Track or outline remained visible in After mode");
}

function testPreviewLayers() {
    const { map, createdLines, displayed, panes } = createLeafletFakes();
    const manager = new EditingPreviewLayerManager(map);
    const source = createSource();
    const masks = [[[true, false, true], [true, true, true]]];

    manager.setSource(source);
    manager.setCandidate(source, masks);
    assert(displayed.size === 2, "Both mode did not display two LayerGroups");
    assert(createdLines.some(line => line.options.dashArray === "8 6"),
        "Before layer is not visually distinct");
    assert(createdLines.some(line => line.options.color === AFTER_STYLE.color),
        "After layer style was not applied");
    assert(createdLines.every(line => line.options.interactive === false),
        "preview Polyline became interactive");
    assert(createdLines.every(line => line.options.bubblingMouseEvents === false),
        "preview Polyline bubbles selection clicks");
    assert(BEFORE_STYLE.color !== AFTER_STYLE.color,
        "Before and After styles are indistinguishable");
    assert(panes.get("trailbook-edit-before").style.zIndex === "620",
        "Before pane z-index is incorrect");
    assert(panes.get("trailbook-edit-after").style.zIndex === "630",
        "After pane z-index is incorrect");
    assert([...panes.values()].every(
        pane => pane.style.pointerEvents === "none"
    ), "editing preview pane can intercept normal Map pointer events");
    assert(manager.pointRenderer.options.pane ===
        "trailbook-edit-after-points",
    "point preview renderer was attached to an interactive Map pane");
    assert(manager.setMode("after"), "After mode was rejected");
    assert(displayed.size === 1, "After mode left Before visible");
    assert(!manager.setMode("invalid"), "invalid preview mode was accepted");
    manager.clear();
    assert(displayed.size === 0, "preview clear left layers on Map");
    assert(createdLines.filter(line => !line.isPoint).every(line =>
        line.latLngs.every(
        ([latitude, longitude]) =>
            Number.isFinite(latitude) && Number.isFinite(longitude)
    )), "invalid coordinate reached Leaflet line");

    manager.setSource(source);
    manager.setCandidate(source, masks);
    assert(manager.setPointMode("before"), "Before point mode was rejected");
    const beforePoints = createdLines.filter(line =>
        line.isPoint && line.options.fillColor === "#ffffff");
    assert(beforePoints.length === 5,
        "Before point mode did not show all valid source points");
    assert(manager.setPointMode("after"), "After point mode was rejected");
    const afterPoints = createdLines.filter(line =>
        line.isPoint && line.options.fillColor === "#f97316");
    assert(afterPoints.length === 4,
        "After point mode did not show retained valid points only");
    assert(BEFORE_POINT_STYLE.radius === 4,
        "Before point marker radius is not the accepted visible size");
    assert(AFTER_POINT_STYLE.radius === 5.5,
        "After point marker radius is not the accepted visible size");
    assert(AFTER_POINT_STYLE.radius > BEFORE_POINT_STYLE.radius,
        "After points are not larger than Before points");
    assert(beforePoints.every(layer =>
        layer.options.radius === BEFORE_POINT_STYLE.radius),
    "Before point marker did not receive the shared style radius");
    assert(afterPoints.every(layer =>
        layer.options.radius === AFTER_POINT_STYLE.radius),
    "After point marker did not receive the shared style radius");
    assert(afterPoints.every(layer => layer.options.renderer.kind === "canvas"),
        "point preview does not share Canvas renderer");
    assert(!manager.setPointMode("invalid"), "invalid point mode was accepted");
    let translated = null;
    let translationCommits = 0;

    manager.setTranslationPreviewHandler(value => { translated = value; });
    manager.setTranslationCommitHandler(() => { translationCommits += 1; });
    let editedPoint = null;

    manager.setPointEditHandler((identity, coordinate) => {
        editedPoint = { identity, coordinate };
        return true;
    });
    assert(manager.setPointEditingMode(true), "direct Point Editing mode rejected");
    assert(!manager.translationMode &&
        panes.get("trailbook-edit-after").style.pointerEvents === "none" &&
        map.dragging.enabled(),
    "point editing enabled Track movement or blocked normal Map pan");
    assert(!createdLines.findLast(line =>
        !line.isPoint && line.options.interactive),
    "Track line stayed interactive while Track move mode was OFF");
    const offModePointTarget = createdLines.findLast(line =>
        line.isPoint && line.options.className === "track-edit-point-target");

    offModePointTarget.handlers.mousedown({
        originalEvent: {
            clientX: 10,
            clientY: 10,
            preventDefault() {},
            stopPropagation() {}
        }
    });
    document.dispatchEvent(new MouseEvent("mousemove", {
        clientX: 20,
        clientY: 20
    }));
    document.dispatchEvent(new MouseEvent("mouseup"));
    assert(editedPoint?.coordinate && translated === null &&
        translationCommits === 0 && map.dragging.enabled(),
    "point drag did not work independently while Track move mode was OFF");
    assert(manager.setTranslationMode(true), "Track translation mode rejected");
    assert(manager.pointEditingMode && !manager.pointSelection &&
        !manager.pointEditLayerGroup &&
        panes.get("trailbook-edit-point-targets").style.pointerEvents === "none",
    "Track move mode left point interaction or selection active");
    assert(map.dragging.enabled(),
        "enabling direct Track movement disabled normal map background panning");
    assert(panes.get("trailbook-edit-after").style.pointerEvents === "auto",
        "translation mode did not enable After Track hit testing");
    const draggable = createdLines.findLast(line =>
        !line.isPoint && line.options.interactive);

    assert(typeof draggable?.handlers.mousedown === "function",
        "interactive After Track has no drag handler");
    assert(draggable.options.weight === TRANSLATION_TARGET_STYLE.weight &&
        draggable.options.opacity === 0 &&
        draggable.options.weight > AFTER_STYLE.weight,
    "Track movement did not use the wider invisible hit corridor");
    draggable.handlers.mousedown({
        originalEvent: {
            clientX: 10,
            clientY: 10,
            preventDefault() {},
            stopPropagation() {}
        }
    });
    assert(!map.dragging.enabled(),
        "Track line drag did not temporarily suppress map panning");
    document.dispatchEvent(new MouseEvent("mousemove", {
        clientX: 12,
        clientY: 12
    }));
    document.dispatchEvent(new MouseEvent("mouseup"));
    assert(translationCommits === 0 && translated === null,
        "negligible Track line movement created a translation");
    assert(map.dragging.enabled(),
        "no-op Track line gesture did not restore map panning");
    draggable.handlers.mousedown({
        originalEvent: {
            clientX: 10,
            clientY: 10,
            preventDefault() {},
            stopPropagation() {}
        }
    });
    document.dispatchEvent(new MouseEvent("mousemove", {
        clientX: 110,
        clientY: -40
    }));
    document.dispatchEvent(new MouseEvent("mouseup"));
    assert(translated?.latitudeDelta === 0.5 &&
        translated?.longitudeDelta === 1,
    "drag did not use project/unproject translation");
    assert(translationCommits === 1,
        "one Track line drag did not emit one completed translation");
    assert(map.dragging.enabled(),
        "completed Track line drag did not restore map panning");
    const cancellable = createdLines.findLast(line =>
        !line.isPoint && line.options.interactive);

    cancellable.handlers.mousedown({
        originalEvent: {
            clientX: 10,
            clientY: 10,
            preventDefault() {},
            stopPropagation() {}
        }
    });
    document.dispatchEvent(new PointerEvent("pointercancel"));
    assert(map.dragging.enabled() && translationCommits === 1,
        "cancelled Track drag did not restore Map pan without a commit");
    manager.setTranslationMode(false);
    const restoredPointTarget = createdLines.findLast(line =>
        line.isPoint && line.options.className === "track-edit-point-target");

    assert(panes.get("trailbook-edit-after").style.pointerEvents === "none" &&
        manager.pointEditingMode &&
        restoredPointTarget.options.radius === POINT_EDIT_TARGET_STYLE.radius,
    "translation mode left the Track interactive or changed point editing");
    manager.clear();
    assert(displayed.size === 0, "point preview clear left layers on Map");
}

function testDenseTrackMoveExclusivity() {
    const { map, createdLines, panes } = createLeafletFakes();
    const manager = new EditingPreviewLayerManager(map);
    const source = createDenseSource();
    const masks = [[source.tracks[0].segments[0].points.map(() => true)]];
    let pointEdits = 0;
    let translationCommits = 0;

    manager.setSource(source);
    manager.setCandidate(source, masks);
    manager.setPointEditingMode(true);
    manager.setPointEditHandler(() => { pointEdits += 1; return true; });
    manager.setTranslationCommitHandler(() => { translationCommits += 1; });
    manager.selectPoint({ trackIndex: 0, segmentIndex: 0, pointIndex: 12 });
    const stalePointTarget = createdLines.findLast(line =>
        line.isPoint && line.options.className === "track-edit-point-target");

    assert(manager.pointSelection && manager.pointEditLayerGroup,
        "dense Track fixture did not start with point interaction active");

    manager.setTranslationMode(true);
    assert(!manager.pointSelection && !manager.pointEditLayerGroup &&
        panes.get("trailbook-edit-point-targets").style.pointerEvents === "none",
    "dense point targets remained active in Track move mode");
    stalePointTarget.handlers.mousedown({
        originalEvent: {
            clientX: 10,
            clientY: 10,
            preventDefault() {},
            stopPropagation() {}
        }
    });
    assert(!manager.pointSelection && map.dragging.enabled(),
        "detached dense point handler could still intercept Track move mode");
    const target = createdLines.findLast(line =>
        !line.isPoint && line.options.interactive);
    const visibleLine = createdLines.findLast(line =>
        !line.isPoint && !line.options.interactive &&
        line.options.color === AFTER_STYLE.color);

    assert(target?.latLngs === visibleLine?.latLngs &&
        target.latLngs.length === 24,
    "Track hit corridor did not share the dense Track geometry");
    target.handlers.mousedown({
        originalEvent: {
            clientX: 10,
            clientY: 10,
            preventDefault() {},
            stopPropagation() {}
        }
    });
    document.dispatchEvent(new MouseEvent("mousemove", {
        clientX: 110,
        clientY: -40
    }));
    document.dispatchEvent(new MouseEvent("mouseup"));
    const translatedPoints = manager.afterGeometry[0].latLngs;

    assert(translatedPoints.every(([latitude, longitude], index) =>
        Math.abs(latitude - (35.5)) < 1e-9 &&
        Math.abs(longitude - (136 + index * 0.00001)) < 1e-9
    ) && translationCommits === 1 && pointEdits === 0,
    "dense Track drag did not translate all points uniformly and exclusively");
    manager.setTranslationMode(false);
    const restoredTarget = createdLines.findLast(line =>
        line.isPoint && line.options.className === "track-edit-point-target");

    assert(manager.pointEditLayerGroup &&
        panes.get("trailbook-edit-point-targets").style.pointerEvents === "auto" &&
        typeof restoredTarget?.handlers.mousedown === "function",
    "point interaction was not restored after leaving Track move mode");
    manager.clear();
}

function testPanelAccessibility() {
    const panel = new TrackEditingPanel();
    const host = document.createElement("div");
    let editCount = 0;
    let saveCount = 0;
    let appliedDate = null;
    let translationMode = null;

    panel.on("edit", () => { editCount += 1; });
    panel.on("save", () => { saveCount += 1; });
    panel.on("date-apply", value => { appliedDate = value; });
    panel.on("translation-mode", value => { translationMode = value; });
    panel.attach(host);
    const simplificationGroup = panel.element.querySelector(
        ".editor-simplification"
    );
    const pointEditingGroup = panel.element.querySelector(
        ".editor-point-editing"
    );
    const translationGroup = panel.element.querySelector(
        ".editor-translation"
    );

    assert(simplificationGroup?.querySelector(".editor-tolerance") &&
        simplificationGroup.querySelector(".editor-preview-modes") &&
        simplificationGroup.querySelector(".editor-point-modes") &&
        simplificationGroup.querySelector(".editor-metrics") &&
        simplificationGroup.querySelector("[data-editor-action='apply']"),
    "simplification controls are not grouped together");
    assert(panel.element.querySelectorAll("[data-editor-action='apply']").length === 1 &&
        !panel.element.querySelector(".editor-actions [data-editor-action='apply']"),
    "simplification Apply is duplicated or remains in the generic footer");
    assert(!panel.element.querySelector(".editor-point-editing-mode") &&
        panel.element.querySelector(".editor-translation-mode"),
    "point-edit checkbox remains or Track move mode is missing");
    assert(!pointEditingGroup &&
        !panel.element.querySelector(".editor-point-editing-status"),
    "redundant point editing panel or selection status remains");
    const selectedPointTime = panel.element.querySelector(
        ".editor-selected-point-time"
    );
    panel.configurePointEditing({
        enabled: true,
        selected: { trackIndex: 0, segmentIndex: 0, pointIndex: 1 },
        pointTime: "2026-08-01T00:01:00Z"
    });
    assert(!selectedPointTime.hidden &&
        selectedPointTime.textContent.includes("2026-08-01T00:01:00Z"),
    "selected point time is not visible verbatim in the Editor");
    panel.configurePointEditing({
        enabled: true,
        selected: { trackIndex: 0, segmentIndex: 0, pointIndex: 2 },
        pointTime: null
    });
    assert(selectedPointTime.textContent.includes("未記録"),
        "missing selected point time is not identified");
    panel.configurePointEditing();
    assert(selectedPointTime.hidden,
        "cleared point selection left its time visible");
    assert(simplificationGroup.compareDocumentPosition(translationGroup) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    "Track translation no longer follows simplification");
    assert(panel.element.textContent.includes("簡略化ポイント表示"),
        "simplification point preview label is unclear");
    panel.setSelectedTrack("trip.gpx");
    assert(!panel.editButton.disabled, "selected Track did not enable Edit");
    panel.setEditingAvailable(false);
    assert(panel.editButton.disabled,
        "provisional cached Library did not disable editing");
    panel.setEditingAvailable(true);
    assert(!panel.editButton.disabled,
        "actual Library readiness did not re-enable editing");
    panel.editButton.click();
    assert(editCount === 1, "keyboard-capable native Edit button not wired");
    panel.showLoading("trip.gpx");
    assert(!panel.actionButtons.get("cancel").disabled,
        "Cancel unavailable during source load");
    panel.showReady();
    assert(!panel.toleranceInput.disabled, "tolerance stayed disabled");
    panel.configureSave({ canSerialize: true });
    assert(panel.backupStatus.textContent.includes("TrailBook_Backup"),
        "first-save Backup policy was not shown");
    panel.configureDateCorrection({
        sourceStartTime: new Date(2026, 7, 8, 12, 34, 56),
        timeOffsetMs: 0
    });
    assert(panel.dateInput.value === "2026-08-08" &&
        !panel.actionButtons.get("date-apply").disabled,
        "valid Track time did not enable date correction");
    panel.dateInput.value = "2026-09-10";
    panel.actionButtons.get("date-apply").click();
    assert(appliedDate === "2026-09-10",
        "date correction action did not emit the input value");
    panel.configureDateCorrection({ sourceStartTime: null });
    assert(panel.actionButtons.get("date-apply").disabled &&
        panel.dateStatus.textContent.includes("修正できません"),
        "missing Track time did not disable date correction");
    panel.showPreview({
        sourcePointCount: 3,
        retainedPointCount: 2,
        reductionRatio: 1 / 3,
        sourceDistanceMeters: 200,
        simplifiedDistanceMeters: 190,
        distanceDifferenceMeters: -10,
        maxDeviationMeters: 4
    });
    assert(!panel.actionButtons.get("apply").disabled,
        "completed preview did not enable Apply");
    assert(panel.status.dataset.state === "warning" &&
        panel.status.textContent.includes("保存するにはApply") &&
        panel.status.textContent.includes("ポイントを編集すると"),
    "unapplied simplification preview was not explained before point editing");
    assert(panel.element.querySelector(".editor-save-scope")?.textContent
        .includes("未適用の簡略化Previewは含みません"),
    "Save controls do not explain which working result is persisted");
    panel.configureTranslation({ northMeters: 0, eastMeters: 0 });
    assert(!panel.actionButtons.get("apply").disabled,
        "translation feedback changed simplification Apply availability");
    assert(!panel.getTranslationMode(),
        "Track move mode did not default OFF");
    panel.translationMode.checked = true;
    panel.translationMode.dispatchEvent(new Event("change", { bubbles: true }));
    assert(translationMode === true,
        "Track move mode checkbox did not emit its state");
    panel.setTranslationMode(false);
    assert(!panel.getTranslationMode(),
        "Track move mode presentation did not reset OFF");
    panel.setMode("after");
    panel.setModeDisabled(true);
    assert(panel.getMode() === "after" && panel.isModeDisabled(),
        "actual preview radio DOM did not reflect Point Editing After mode");
    panel.setModeDisabled(false);
    assert(["point-selection-clear", "point-add-mode", "point-delete"]
        .every(action => !panel.actionButtons.has(action)),
    "removed point editing buttons are still present");
    panel.configureTranslation({
        northMeters: -12.3,
        eastMeters: 45.6,
        pending: true
    });
    assert(panel.translationNorth.textContent.includes("南") &&
        panel.translationEast.textContent.includes("東"),
    "translation amount/status was not presented");
    assert(panel.status.getAttribute("role") === "status",
        "Editor status lacks status role");
    assert(panel.status.getAttribute("aria-live") === "polite",
        "Editor status is not announced politely");
    assert(panel.progress.getAttribute("aria-label") === "Preview progress",
        "Editor progress has no accessible name");
    assert(panel.metrics.get("points").textContent.includes("3"),
        "point metrics were not displayed");
    assert(panel.metrics.get("reduction").textContent === "33.3%",
        "reduction metric format is incorrect");
    assert(panel.actionButtons.get("done").textContent.includes("編集終了"),
        "Done and Cancel semantics are not labeled distinctly");
    assert(panel.actionButtons.get("cancel").textContent.includes("破棄"),
        "Cancel does not state that it discards the draft");
    panel.showDraft("trip.gpx");
    assert(!panel.editButton.disabled,
        "Done draft left the Edit button disabled");
    assert(panel.editButton.textContent === "編集を再開",
        "Done draft does not expose the resume action");
    panel.showReady({ path: "trip.gpx" });
    assert(!panel.body.hidden && panel.target.textContent === "trip.gpx",
        "resumed Editor did not restore the Track path");
    panel.setSaveEnabled(true);
    assert(!panel.actionButtons.get("save").disabled,
        "Save button did not become available for a dirty serializable session");
    panel.actionButtons.get("save").click();
    assert(saveCount === 1, "Save did not emit the explicit action");
    panel.showSaving("trip.gpx", { backupExists: false });
    assert(panel.actionButtons.get("save").disabled &&
        panel.actionButtons.get("cancel").disabled,
    "saving did not suppress duplicate Save and lifecycle actions");
    panel.showSaveError("collision");
    assert(!panel.actionButtons.get("save").disabled,
        "Save failure did not keep the working draft retryable");
}

function testInteractionGuard() {
    const selectionStates = [];
    const root = document.createElement("div");
    const guard = new TrackEditingInteractionGuard({
        setSelectionInteractionEnabled(value) {
            selectionStates.push(value);
        }
    }, root);

    assert(guard.setLocked(true) === true,
        "editing guard did not report active state");
    assert(guard.locked, "editing guard active state was not retained");
    assert(root.inert, "selection root was not made inert");
    assert(root.classList.contains("is-editing-locked"),
        "selection root has no locked presentation");
    assert(root.hasAttribute("inert"),
        "selection root inert attribute was not applied");
    assert(root.getAttribute("aria-disabled") === "true",
        "selection lock is not exposed to accessibility APIs");
    assert(selectionStates.at(-1) === false,
        "Map selection remained enabled while editing");
    assert(guard.setLocked(false) === false,
        "editing guard did not report inactive state after Done");
    assert(!guard.locked, "editing guard remained active after Done");
    assert(!root.inert, "selection root remained inert after Cancel");
    assert(!root.classList.contains("is-editing-locked"),
        "locked presentation remained after Cancel");
    assert(!root.hasAttribute("inert"),
        "selection root inert attribute remained after Done / Cancel");
    assert(!root.hasAttribute("aria-disabled"),
        "selection root accessibility lock remained after Done / Cancel");
    assert(root.style.cursor === "" && root.style.pointerEvents === "",
        "editing guard left cursor or pointer style behind");
    assert(selectionStates.at(-1) === true,
        "Map selection was not restored after Cancel");
}

function testMapSelectionInteractionLifecycle() {
    const eventBus = new EventBus();
    const mapView = new MapView(Config, eventBus);
    let backgroundClicks = 0;

    eventBus.on("map:background-clicked", () => { backgroundClicks += 1; });
    assert(mapView.setSelectionInteractionEnabled(false) === false,
        "Map selection lock did not report disabled state");
    mapView.handleMapClick();
    assert(backgroundClicks === 0,
        "Map background selection fired while editing");
    assert(mapView.setSelectionInteractionEnabled(true) === true,
        "Map selection unlock did not report enabled state");
    mapView.handleMapClick();
    assert(backgroundClicks === 1,
        "Map background selection did not recover after Done");
}

async function testSourceCapabilityPresentation() {
    const eventBus = new EventBus();
    const selectionState = new SelectionState();
    const panel = new PanelFake();
    let library = null;
    const coordinator = new TrackEditingCoordinator({
        eventBus,
        selectionState,
        mapView: new MapViewFake(),
        getLibraryToken: () => library,
        getFileEntry: () => null,
        panel,
        previewLayers: new PreviewLayersFake(),
        interactionGuard: new InteractionGuardFake(),
        saveDialog: new SaveDialogFake()
    });

    coordinator.attach({});
    await Promise.resolve();
    assert(panel.sourceWritable === false,
        "Editor was visible with no active Library");
    library = { readOnly: true, capabilities: { readOnly: true } };
    eventBus.emit("library:source-changed", { library });
    await Promise.resolve();
    assert(panel.sourceWritable === false,
        "read-only Library exposed the Editor");
    library = { readOnly: false, capabilities: { readOnly: false } };
    eventBus.emit("library:source-changed", { library });
    await Promise.resolve();
    assert(panel.sourceWritable === true,
        "writable Library did not expose the Editor");
    library = null;
    eventBus.emit("library:source-changed", { library });
    await Promise.resolve();
    assert(panel.sourceWritable === false,
        "Editor remained visible after Library detach");
}

async function testTrimWorkflow() {
    const source = createDenseSource();
    const panel = new PanelFake();
    const previewLayers = new PreviewLayersFake();
    const selectionState = new SelectionState();
    selectionState.select("trip.gpx", "system");
    const entry = { fileHandle: { async createWritable() {} }, parentFolderHandle: {} };
    const coordinator = new TrackEditingCoordinator({
        eventBus: new EventBus(), selectionState, mapView: new MapViewFake(),
        getFileEntry: () => entry, getLibraryToken: () => "trim-library",
        getAvailabilityContext: () => ({ directoryHandle: {}, permission: "granted" }),
        sourceLoader: { async load() { return source; } },
        panel, previewLayers, interactionGuard: new InteractionGuardFake()
    });
    coordinator.attach({});
    assert(await coordinator.start(), "trim editor did not start");
    previewLayers.pointSelection = { trackIndex: 0, segmentIndex: 0, pointIndex: 10 };
    const history = coordinator.session.historyLength;
    panel.emit("trim-before");
    assert(panel.trim.pending && coordinator.session.getDeletedPoints().length === 0 &&
        coordinator.session.historyLength === history,
    "trim preview applied changes before confirmation");
    assert(previewLayers.calls.at(-2)[0] === "candidate" && !panel.saveEnabled,
        "trim preview did not render or left Save enabled");
    panel.emit("trim-cancel");
    assert(!panel.trim.pending && !coordinator.session.isDirty,
        "trim cancel changed working state");
    panel.emit("trim-after");
    panel.emit("trim-apply");
    assert(coordinator.session.getDeletedPoints().length === 13 && panel.saveEnabled,
        "trim apply did not commit the previewed suffix");
    assert(coordinator.undo() && coordinator.session.getDeletedPoints().length === 0,
        "trim could not be undone in one operation");
    coordinator.cancel();
}

async function run() {
    await testTrimWorkflow();
    await testCoordinatorLifecycle();
    await testSelectionAndSourceGuards();
    await testPreviewAbort();
    await testSelectedTrackFileResolver();
    await testAvailabilityGeneration();
    await testPermissionAvailabilityPropagation();
    await testCurrentPermissionHydration();
    await testRestoredEditorVisibility();
    await testPreviousLibraryAvailabilityNotification();
    testPreviewLayers();
    testDenseTrackMoveExclusivity();
    testNormalTrackSuppression();
    testPanelAccessibility();
    testInteractionGuard();
    testMapSelectionInteractionLifecycle();
    await testSourceCapabilityPresentation();
    output.textContent = `PASS: ${assertions} assertions`;
}

run().catch(error => {
    output.textContent = `FAIL after ${assertions} assertions\n${error.stack}`;
    throw error;
});
