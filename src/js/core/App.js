import Config from "./Config.js";
import EventBus from "./EventBus.js";
import FolderScanner from "../services/FolderScanner.js";
import GPXLoader from "../services/GPXLoader.js";
import GPXParser from "../services/GPXParser.js";
import GPXDisplayQueue from "../services/GPXDisplayQueue.js";
import GeometryCacheRepository from "../services/GeometryCacheRepository.js";
import GPXGeometryLoader from "../services/GPXGeometryLoader.js";
import TrackStyleService from "../services/TrackStyleService.js";
import DisplaySettingsStore from "../services/DisplaySettingsStore.js";
import LastKnownFolderPresentationCache from "../services/LastKnownFolderPresentationCache.js";
import ViewStateStore from "../services/ViewStateStore.js";
import PreviousLibraryStore from "../services/PreviousLibraryStore.js";
import DisplaySnapshotStore from "../services/DisplaySnapshotStore.js";
import LibrarySnapshotService from "../services/LibrarySnapshotService.js";
import DiscoveryViewStateStore from "../services/DiscoveryViewStateStore.js";
import LibrarySettingsCoordinator from "./LibrarySettingsCoordinator.js";
import ViewStateCoordinator from "./ViewStateCoordinator.js";
import PreviousLibraryCoordinator from "./PreviousLibraryCoordinator.js";
import DisplaySnapshotCoordinator from "./DisplaySnapshotCoordinator.js";
import TrackDiscoveryCoordinator from "./TrackDiscoveryCoordinator.js";
import LibraryTrackCatalogCoordinator from "./LibraryTrackCatalogCoordinator.js";
import TrackColorMapProjection from "./TrackColorMapProjection.js";
import { applyFolderDisplayBatch } from "./FolderDisplayBatch.js";
import { loadTrackDisplayGeometry, settleUnavailableTrackDisplay } from "./TrackDisplaySourceBoundary.js";
import DisplayState from "../state/DisplayState.js";
import SelectionState from "../state/SelectionState.js";
import FolderColorState from "../state/FolderColorState.js";
import { folderPathFromFilePath } from "../utils/PathUtils.js";
import Toolbar from "../ui/Toolbar.js";
import TreeView from "../ui/TreeView.js";
import FolderColorControl from "../ui/FolderColorControl.js";
import FolderColorDialog from "../ui/FolderColorDialog.js";
import SearchView from "../ui/SearchView.js";
import StatusBar from "../ui/StatusBar.js";
import LibraryAccessPanel from "../ui/LibraryAccessPanel.js";
import LibrarySettingsPanel from "../ui/LibrarySettingsPanel.js";
import ViewStateControls from "../ui/ViewStateControls.js";
import MapView from "../ui/MapView.js";

const MOBILE_TRACK_STYLE_QUERY = "(max-width: 768px), (pointer: coarse)";

/**
 * TrailBook application coordinator.
 */
export default class App {

    #refocusTimer = null;
    #searchRefreshTimer = null;
    #displayOptions = {
        showWaypoints: false
    };
    constructor() {

        this.config = Config;
        this.eventBus = new EventBus();
        this.toolbar = null;
        this.treeView = null;
        this.searchView = null;
        this.statusBar = null;
        this.libraryAccessPanel = null;
        this.librarySettingsPanel = null;
        this.mapView = null;
        this.folderColorControl = null;
        this.folderColorDialog = null;
        this.folderScanner = new FolderScanner();
        this.gpxGeometryLoader = new GPXGeometryLoader({
            parser: new GPXParser(),
            fileLoader: new GPXLoader(),
            repository: new GeometryCacheRepository(
                this.config.geometryCache
            )
        });
        this.trackStyleService = new TrackStyleService(
            this.config.map.trackStyle,
            { desktop: globalThis.matchMedia?.(MOBILE_TRACK_STYLE_QUERY).matches === false }
        );
        this.displaySettingsStore = new DisplaySettingsStore(
            this.config.uiSettings
        );
        this.folderPresentationCache = new LastKnownFolderPresentationCache(this.config.folderPresentationCache);
        this.viewStateStore = new ViewStateStore(this.config.viewState);
        this.previousLibraryStore = new PreviousLibraryStore(
            this.config.previousLibrary
        );
        this.displaySnapshotStore = new DisplaySnapshotStore(
            this.config.displaySnapshot
        );
        this.discoveryViewStateStore = new DiscoveryViewStateStore(
            this.config.discoveryView
        );
        this.folderColorState = new FolderColorState({
            store: this.displaySettingsStore,
            fallbackColor: this.config.map.trackStyle.lineColor,
            autoPalette: this.config.map.displayPalette
        });
        this.librarySettingsCoordinator = new LibrarySettingsCoordinator({
            config: this.config.sharedLibrarySettings,
            displaySettingsStore: this.displaySettingsStore,
            folderColorState: this.folderColorState,
            folderPresentationCache: this.folderPresentationCache,
            setSaveInteraction: busy => this.toolbar?.setFolderPickerBusy(busy),
            applyFolderColorChange: path => this.applyFolderColorChange(path)
        });
        this.displayState = new DisplayState();
        this.libraryTrackCatalogCoordinator = new LibraryTrackCatalogCoordinator();
        this.selectionState = new SelectionState();
        this.displayQueue = new GPXDisplayQueue(2);
        this.trackDiscoveryCoordinator = new TrackDiscoveryCoordinator({
            eventBus: this.eventBus,
            loader: this.gpxGeometryLoader,
            displayState: this.displayState,
            modeStore: this.discoveryViewStateStore
        });
        this.currentTrackZoomBucket = this.trackStyleService.getZoomBucket(
            this.config.map.initialZoom
        ).name;
        this.workspace = null;
        this.currentLibrary = null;
        this.currentLibraryId = null;
    }

    initialize() {

        this.createComponents();
        this.createLayout();
        this.bindEvents();
        void this.displaySnapshotCoordinator.initialize()
            .finally(() => {
                this.displaySnapshotCoordinator.beginPhaseB();
                return this.previousLibraryCoordinator.initialize();
            });
    }

    createComponents() {

        this.toolbar = new Toolbar(this.config.version);
        this.treeView = new TreeView(this.eventBus);
        this.searchView = new SearchView(this.eventBus);
        this.statusBar = new StatusBar();
        this.libraryAccessPanel = new LibraryAccessPanel();
        this.librarySettingsPanel = new LibrarySettingsPanel(this.eventBus);
        this.librarySettingsCoordinator.setPanel(this.librarySettingsPanel);
        this.mapView = new MapView(this.config, this.eventBus);
        this.mapView.setMapDisplayMode(
            this.displaySettingsStore.getMapMode()
        );
        this.folderColorControl = new FolderColorControl(
            this.treeView, this.eventBus, this.displayState,
            path => this.getColor(path), path => this.folderColorState.resolveAutoColor(path)
        );
        this.trackColorMapProjection = new TrackColorMapProjection({
            displayState: this.displayState,
            mapView: this.mapView,
            getStyles: color => ({
                normalStyle: this.createTrackStyle(color),
                ...this.createSelectionStyles(color)
            })
        });
        this.folderColorDialog = new FolderColorDialog(
            this.eventBus,
            this.config.map.trackStyle.lineColor
        );
        this.viewStateControls = new ViewStateControls(this.eventBus, {
            sidebarDefaultWidth: this.config.viewState.sidebarDefaultWidth,
            sidebarMinWidth: this.config.viewState.sidebarMinWidth,
            sidebarMaxWidth: this.config.viewState.sidebarMaxWidth,
            sidebarKeyboardStep: this.config.viewState.sidebarKeyboardStep,
            trackInfoDefaultHeight: this.config.viewState.trackInfoDefaultHeight,
            trackInfoMinHeight: this.config.viewState.trackInfoMinHeight,
            trackInfoMaxHeight: this.config.viewState.trackInfoMaxHeight,
            trackListMinHeight: this.config.viewState.trackListMinHeight,
            trackInfoKeyboardStep: this.config.viewState.trackInfoKeyboardStep
        });
    }

    createLayout() {

        const app = document.getElementById("app");

        this.workspace = document.createElement("main");
        this.workspace.className = "workspace";

        this.treeView.element.querySelector("h3").after(
            this.libraryAccessPanel.element,
            this.viewStateControls.element,
            this.searchView.element
        );
        const sidebar = this.trackDiscoveryCoordinator.attach({
            folderTree: this.treeView.element.querySelector(".tree-root"),
            treeView: this.treeView,
            searchView: this.searchView, mapContainer: this.mapView.element
        });
        this.librarySnapshotService = new LibrarySnapshotService({
            treeView: this.treeView, discoveryCoordinator: this.trackDiscoveryCoordinator, trackCatalogCoordinator: this.libraryTrackCatalogCoordinator, getLastKnownFolderPresentations: identity => this.folderPresentationCache.get(identity), applyProvisionalFolderPresentations: presentations => this.folderColorControl.setProvisionalPresentations(presentations),
            displayState: this.displayState, searchView: this.searchView, accessPanel: this.libraryAccessPanel, eventBus: this.eventBus, mapView: this.mapView, selectionState: this.selectionState, getColor: path => this.getColor(path), statusBar: this.statusBar
        });
        this.workspace.append(sidebar, this.mapView.element);
        this.viewStateControls.attach({
            toolbar: this.toolbar,
            workspace: this.workspace,
            sidebar
        });
        this.viewStateCoordinator = new ViewStateCoordinator({
            eventBus: this.eventBus,
            store: this.viewStateStore,
            mapView: this.mapView,
            controls: this.viewStateControls,
            displayState: this.displayState,
            displayQueue: this.displayQueue,
            selectionState: this.selectionState,
            resetPresentation: () => this.resetViewPresentation(),
            debounceMs: this.config.viewState.debounceMs
        });
        this.displaySnapshotCoordinator = new DisplaySnapshotCoordinator({
            eventBus: this.eventBus,
            store: this.displaySnapshotStore,
            repository: this.gpxGeometryLoader.repository,
            mapView: this.mapView,
            controls: this.viewStateControls,
            displayState: this.displayState,
            selectionState: this.selectionState,
            getTrackStyle: color => this.createTrackStyle(color),
            getSelectionStyles: color => this.createSelectionStyles(color),
            captureLibrarySnapshot: ({ libraryIdentity }) => this.librarySnapshotService
                .capture({ libraryIdentity, rootName: this.currentLibrary?.name }),
            restoreLibrarySnapshot: (state, context) => this.librarySnapshotService
                .restore(state, context),
            getLibraryRestoreDiagnostic: () => this.librarySnapshotService.getLastRestoreDiagnostic(),
            markLibraryReady: () => this.librarySnapshotService.markReady(),
            getProvisionalMapState: libraryId => this.viewStateCoordinator.getLibraryMapState(libraryId),
            restoreProvisionalViewState: context => this.viewStateCoordinator.restoreLibrary(context), debounceMs: this.config.displaySnapshot.debounceMs,
            diagnosticRoot: sidebar
        });
        this.previousLibraryCoordinator = new PreviousLibraryCoordinator({
            store: this.previousLibraryStore,
            scanner: this.folderScanner,
            toolbar: this.toolbar,
            accessPanel: this.libraryAccessPanel,
            statusBar: this.statusBar,
            canSwitchLibrary: () =>
                this.librarySettingsCoordinator.prepareLibrarySwitch(),
            flushViewState: () => this.viewStateCoordinator.flush(),
            beforeLoad: () => {
                this.displaySnapshotCoordinator.beginPhaseB();
                if (!this.displaySnapshotCoordinator?.hasInstantRestore()) {
                    this.clearSelection("library-switch");
                }
                if (!this.librarySnapshotService.isProvisional()) this.trackDiscoveryCoordinator.clearLibrary();
            },
            applyLibrary: (library, context) => this.handleLibraryLoaded(library, context),
            getCurrentLibrary: () => this.currentLibrary, hasUsableLibrary: () => Boolean(this.currentLibrary) || this.librarySnapshotService.isProvisional()
        });

        app.replaceChildren(
            this.toolbar.element,
            this.workspace,
            this.statusBar.element,
            this.folderColorDialog.element
        );
    }

    bindEvents() {

        this.eventBus.on(
            "folder:open-requested",
            () => void this.previousLibraryCoordinator.openManual()
        );

        this.eventBus.on("gpx:selection-requested", data => {
            this.handleSelectionRequest(data);
        });

        this.eventBus.on("selection:changed", data => {
            this.handleSelectionChanged(data);
        });

        this.eventBus.on("gpx:display-toggled", data => {
            this.handleDisplayToggled(data);
        });

        this.eventBus.on("folder:display-toggled", data => {
            this.handleFolderDisplayToggled(data);
        });

        this.eventBus.on("folder:color-edit-requested", data => {
            this.handleFolderColorEditRequested(data);
        });

        this.eventBus.on("folder:color-change-requested", data => {
            this.handleFolderColorChangeRequested(data);
        });

        this.eventBus.on("folder:color-default-requested", data => {
            this.handleFolderColorDefaultRequested(data);
        });

        this.librarySettingsCoordinator.bindEvents(this.eventBus);

        this.eventBus.on("search:result-activated", ({ path }) => {
            this.treeView.activateSearchResult(path);
        });

        this.eventBus.on("search:gpx-display-toggled", data => {
            this.treeView.toggleSearchResultDisplay(
                data.path,
                data.checked
            );
        });

        this.eventBus.on("map:clear-requested", () => this.clearPresentation());

        this.eventBus.on("map:track-clicked", ({ path }) => {
            this.handleSelectionRequest({
                path,
                source: "map",
                refocus: false
            });
        });

        this.eventBus.on("map:background-clicked", () => {
            this.clearSelection("background");
        });

        this.eventBus.on("map:zoom-ended", data => {
            this.handleMapZoomEnded(data);
        });

        this.eventBus.on("map:waypoint-visibility-toggled", ({ visible }) => {
            this.setWaypointVisibility(visible);
        });

        this.eventBus.on("map:display-mode-changed", ({ mode }) => {
            this.setMapDisplayMode(mode);
        });

        this.eventBus.on("map:display-failed", ({ error }) => {
            console.error("Map display failed.", error);
            this.mapView.showError();
            this.statusBar.showMapError();
        });

        this.toolbar.pickFolderButton.addEventListener(
            "click",
            () => this.eventBus.emit("folder:open-requested")
        );

        this.mapView.initialize();
        this.trackDiscoveryCoordinator.bindEvents();
    }

    async handleLibraryLoaded(
        library,
        { generation, isCurrent, cacheNamespace = null }
    ) {

        if (!isCurrent()) {
            return false;
        }
        const persistent = library.capabilities?.persistent !== false;
        const sharedSettingsWritable = library.capabilities
            ?.sharedSettingsWritable ?? !library.readOnly;
        const persistenceChange = this.displaySnapshotCoordinator?.setPersistenceEnabled?.(persistent, { clear: !persistent });
        if (!persistent) await persistenceChange;
        const settingsLoad = await this.librarySettingsCoordinator.load(
            library.rootFolder.handle, { generation, isCurrent,
                sharedSettingsWritable, presentationCacheEnabled: persistent }
        );
        if (!settingsLoad) {
            return false;
        }
        const preserveCached = this.librarySnapshotService
            .isProvisionalFor(cacheNamespace);
        if (!preserveCached) this.clearSelection("library-switch");
        this.displayQueue.clear();
        clearTimeout(this.#searchRefreshTimer);
        if (!preserveCached) {
            this.searchView.setAvailable(false);
            this.mapView.clear();
            this.mapView.resetView({ silent: true });
        }
        this.gpxGeometryLoader.setLibraryNamespace(cacheNamespace);
        this.displayState.setLibrary(library.rootFolder.handle);
        await this.treeView.render(library, { preserveNavigation: preserveCached });
        if (preserveCached) this.treeView.setSelectedPath(this.selectionState.getSelectedPath(), { reveal: false });
        if (!isCurrent()) return false;
        this.libraryTrackCatalogCoordinator.replaceFromCompleteScan(cacheNamespace, this.treeView.getFileEntries());
        this.searchView.setAvailable(true);
        this.currentLibrary = library;
        this.eventBus.emit("library:source-changed", { library });
        this.currentLibraryId = this.displaySettingsStore.setActiveLibrary(
            library.identityName || library.name
        );
        this.folderColorControl?.setEditable?.(sharedSettingsWritable);
        this.libraryAccessPanel.setFileListSession?.(!persistent);
        const folderPaths = this.treeView.getSearchSourceEntries()
            .filter(entry => entry.kind === "folder")
            .map(entry => entry.path);
        if (!this.librarySettingsCoordinator.applyLoad(settingsLoad, {
            libraryId: this.currentLibraryId,
            folderPaths
        })) {
            return false;
        }
        this.updateFolderColorPresentation();
        this.treeView.getFileEntries().forEach(({ path, fileHandle }) => {
            this.displayState.registerFile(
                path,
                fileHandle,
                this.getColor(path)
            );
        });
        this.statusBar.showLibraryLoaded(library);
        if (library.gpxFileCount === 0) {
            this.libraryAccessPanel.showEmpty(library.name);
        } else {
            this.libraryAccessPanel.hide();
        }
        this.trackDiscoveryCoordinator.setLibrary({
            namespace: cacheNamespace,
            libraryId: this.currentLibraryId,
            fileEntries: this.treeView.getFileEntries(),
            generation,
            isCurrent
        });
        this.displaySnapshotCoordinator?.setLibraryContext({
            libraryIdentity: this.currentLibraryId,
            cacheNamespace
        });
        await this.displaySnapshotCoordinator?.commitLibrarySwitch?.();
        if (!isCurrent()) return false;
        void this.viewStateCoordinator.restoreLibrary({
            libraryId: this.currentLibraryId,
            libraryName: library.name,
            generation,
            isCurrent,
            persistent
        }).then(restored => {
            this.librarySnapshotService.reconcileActual();
            this.trackColorMapProjection.converge(path => this.getColor(path));
            return this.displaySnapshotCoordinator?.completePhaseB({ restored });
        });
        return true;
    }

    scheduleSearchRefresh() {

        clearTimeout(this.#searchRefreshTimer);
        this.#searchRefreshTimer = setTimeout(() => {
            this.eventBus.emit("search:results-refresh-requested");
        }, 0);
    }

    handleSelectionRequest({ path, source = "system", refocus = false } = {}) {

        if (
            !["tree", "search", "map"].includes(source) ||
            !this.treeView.hasFile(path)
        ) {
            return false;
        }

        const display = this.displayState.getDisplay(path);
        const shouldRefocus = source !== "map" && refocus;

        if (
            source === "map" &&
            (!display?.checked ||
                display.state !== "loaded" ||
                !this.mapView.hasDisplay(path))
        ) {
            return false;
        }

        if (this.selectionState.isSelected(path)) {
            if (shouldRefocus && this.mapView.hasDisplay(path)) {
                this.mapView.refocusGPX(path);
            }
            return false;
        }

        const change = this.selectionState.select(path, source);

        if (!change) {
            return false;
        }

        this.eventBus.emit("selection:changed", {
            path: change.selectedPath,
            previousPath: change.previousPath,
            reason: change.source
        });

        if (shouldRefocus && this.mapView.hasDisplay(path)) {
            this.mapView.refocusGPX(path);
        }

        return true;
    }

    handleSelectionChanged({ path, reason }) {

        const revealFromMap = reason === "map" && path !== null;
        this.treeView.setSelectedPath(path, {
            reveal: revealFromMap,
            scroll: revealFromMap,
            moveFocus: false
        });
        this.searchView.setSelectedPath(path);
        this.mapView.clearSelectionHighlight();

        if (path) {
            this.applySelectionHighlight(path);
        }
    }

    clearSelection(reason = "clear") {

        const change = this.selectionState.clear("system");

        if (!change) {
            return false;
        }

        this.eventBus.emit("selection:changed", {
            path: null,
            previousPath: change.previousPath,
            reason
        });

        return true;
    }

    handleDisplayToggled({
        path,
        fileHandle,
        checked,
        preserveMapView = true,
        preserveSelection = false
    }) {
        const display = this.displayState.getDisplay(path);
        const rollbackUnavailable = checked && !display?.checked;
        if (!display) {
            this.displayState.registerFile(path, fileHandle, this.getColor(path));
        }

        this.displayState.setChecked(path, checked);
        this.treeView.setDisplayChecked(path, checked);

        if (!checked) {
            this.stopDisplay(path, {
                refocus: !preserveMapView,
                preserveSelection
            });
            return;
        }

        this.startDisplay(path, fileHandle, { refocus: !preserveMapView, rollbackUnavailable });
    }

    handleFolderDisplayToggled(data) {

        this.lastFolderDisplayDiagnostic = applyFolderDisplayBatch(this, data);
        return this.lastFolderDisplayDiagnostic;
    }

    startDisplay(path, fileHandle, {
        refocus = true, rollbackUnavailable = false,
        prepared = false, batch = false
    } = {}) {

        const display = this.displayState.getDisplay(path);
        const cachedResult = this.displayState.getCachedResult(path);
        const color = display.color;

        if (cachedResult) {
            if (!prepared) {
                this.displayState.setLoaded(path, cachedResult);
                this.treeView.setDisplayLoaded(path, color);
            }
            this.mapView.displayGPX(
                path,
                cachedResult,
                this.createTrackStyle(color),
                { showWaypoints: this.#displayOptions.showWaypoints }
            );
            this.applySelectionHighlight(path);
            if (refocus) this.scheduleRefocus();
            if (!batch) {
                this.updateDisplayStatus();
                this.scheduleSearchRefresh();
            }
            return;
        }

        const requestId = prepared
            ? display.requestId
            : this.displayState.nextRequestId(path);
        const generation = this.displayState.getLibraryGeneration();

        if (!prepared) {
            this.displayState.setChecked(path, true);
            this.displayState.setLoading(path, requestId);
            this.treeView.setDisplayLoading(path);
        }
        if (!batch) {
            this.updateDisplayStatus();
            this.scheduleSearchRefresh();
        }

        this.displayQueue.enqueue({
            path,
            fileHandle,
            generation,
            requestId,
            run: () => loadTrackDisplayGeometry(this, path),
            onSuccess: result => this.handleDisplayParsed(
                path,
                result,
                generation,
                requestId,
                { refocus, rollbackUnavailable, batch }
            ),
            onFailure: error => this.handleDisplayFailed(
                path,
                error,
                generation,
                requestId
            )
        });
    }

    handleDisplayParsed(
        path,
        result,
        generation,
        requestId,
        { refocus = true, rollbackUnavailable = false, batch = false } = {}
    ) {

        const display = this.displayState.getDisplay(path);

        if (
            generation !== this.displayState.getLibraryGeneration() ||
            !display ||
            display.requestId !== requestId
        ) {
            return;
        }

        if (settleUnavailableTrackDisplay(this, path, result, {
            rollbackRequested: rollbackUnavailable,
            batchRequested: batch
        })) return;

        this.displayState.setCachedResult(path, result);

        if (!display.checked) {
            this.displayState.setIdle(path);
            this.treeView.setDisplayIdle(path);
            this.scheduleSearchRefresh();
            return;
        }

        this.displayState.setLoaded(path, result);
        this.treeView.setDisplayLoaded(path, display.color);
        this.mapView.displayGPX(
            path,
            result,
            this.createTrackStyle(display.color),
            { showWaypoints: this.#displayOptions.showWaypoints }
        );
        this.applySelectionHighlight(path);
        if (refocus) this.scheduleRefocus();
        this.updateDisplayStatus();
        this.scheduleSearchRefresh();
    }

    handleDisplayFailed(path, error, generation, requestId) {

        const display = this.displayState.getDisplay(path);

        if (
            generation !== this.displayState.getLibraryGeneration() ||
            !display ||
            display.requestId !== requestId ||
            !display.checked
        ) {
            return;
        }

        console.error(
            `Failed to display GPX: ${display.fileHandle.name}`,
            error
        );
        if (this.selectionState.isSelected(path)) {
            this.clearSelection("parse-failure");
        }
        this.displayState.setError(path, error);
        this.treeView.setDisplayError(path);
        this.updateDisplayStatus();
        this.statusBar.showDisplayError(display.fileHandle.name);
        this.scheduleSearchRefresh();
    }

    stopDisplay(
        path,
        {
            refocus = true, preserveSelection = false,
            prepared = false, batch = false, requestId = null
        } = {}
    ) {

        const display = this.displayState.getDisplay(path);

        if (!display) {
            return;
        }

        if (!preserveSelection && this.selectionState.isSelected(path)) {
            this.clearSelection("hidden");
        }

        this.displayQueue.invalidate(path, requestId ?? display.requestId);
        if (!prepared) this.displayState.invalidateRequest(path);
        this.mapView.removeGPX(path);
        if (!prepared) {
            this.treeView.setDisplayChecked(path, false);
            if (display.state !== "error") this.treeView.setDisplayIdle(path);
        }

        if (refocus) this.scheduleRefocus();
        if (!batch) {
            this.updateDisplayStatus();
            this.scheduleSearchRefresh();
        }
    }

    clearPresentation() {

        this.clearSelection("clear");
        this.displayQueue.clear();
        this.displayState.clearDisplays();
        this.mapView.clear();
        this.mapView.resetView();
        this.treeView.clearDisplayStates();
        this.scheduleRefocus();
        this.updateDisplayStatus();
        this.scheduleSearchRefresh();
    }

    resetViewPresentation() {

        this.clearPresentation();
        this.treeView.setDisplayBatch(this.displayState.getDisplays());
        [...this.treeView.expandedPaths]
            .filter(Boolean)
            .sort((a, b) => b.length - a.length)
            .forEach(path => {
                this.treeView.collapseFolder(path);
                this.eventBus.emit("tree:folder-expansion-changed", {
                    path, expanded: false
                });
            });
        this.searchView.setFilter({}, { emit: true });
    }

    setWaypointVisibility(visible) {

        this.#displayOptions.showWaypoints = visible;

        this.displayState.getDisplays().forEach(display => {
            if (!display.checked || display.state !== "loaded") {
                return;
            }

            const result = this.displayState.getCachedResult(display.path);

            if (!result) {
                return;
            }

            try {
                if (visible) {
                    this.mapView.addWaypoints(display.path, result);
                } else {
                    this.mapView.removeWaypoints(display.path);
                }
            } catch (error) {
                console.error(
                    `Failed to update Waypoints: ${display.fileHandle.name}`,
                    error
                );
            }
        });
    }

    updateDisplayStatus() {

        let displayedCount = 0;
        let loadingCount = 0;

        this.displayState.getDisplays().forEach(display => {
            if (display.checked && display.state === "loaded") {
                displayedCount += 1;
            }

            if (display.checked && display.state === "loading") {
                loadingCount += 1;
            }
        });

        this.statusBar.showDisplaySummary(displayedCount, loadingCount);
    }

    scheduleRefocus() {
        if (this.viewStateCoordinator.isRestoring()) {
            return;
        }

        clearTimeout(this.#refocusTimer);

        this.#refocusTimer = setTimeout(() => {
            if (this.displayState.getDisplays().size === 0) {
                this.mapView.resetView();
                return;
            }

            this.mapView.refocus();
        }, 250);
    }

    setMapDisplayMode(mode) {

        this.displaySettingsStore.setMapMode(mode);

        return this.mapView.setMapDisplayMode(
            this.displaySettingsStore.getMapMode()
        );
    }

    handleFolderColorEditRequested({
        folderPath,
        folderName,
        origin
    } = {}) {

        if (!this.folderColorState.hasFolderPath(folderPath)) {
            return false;
        }

        this.folderColorDialog.open({
            folderPath,
            folderName,
            ...this.folderColorState.getFolderPresentation(folderPath),
            origin
        });

        return true;
    }

    handleFolderColorChangeRequested({ folderPath, color } = {}) {

        if (!this.folderColorState.setExplicitColor(folderPath, color)) {
            return false;
        }

        this.applyFolderColorChange(folderPath);
        this.librarySettingsCoordinator.markDirty();

        return true;
    }

    handleFolderColorDefaultRequested({ folderPath } = {}) {

        if (!this.folderColorState.removeExplicitColor(folderPath)) {
            return false;
        }

        this.applyFolderColorChange(folderPath);
        this.librarySettingsCoordinator.markDirty();

        return true;
    }

    applyFolderColorChange(folderPath) {

        const affectedFolders = new Set(
            this.folderColorState.getAffectedFolderPaths(folderPath)
        );
        let updatedTracks = 0;

        this.displayState.getDisplays().forEach(display => {
            const displayFolderPath = folderPathFromFilePath(display.path);

            if (!affectedFolders.has(displayFolderPath)) {
                return;
            }

            const color = this.folderColorState.resolveTrackColor(
                display.path,
                displayFolderPath
            );

            if (display.color === color) {
                return;
            }

            if (this.displayState.setColor(display.path, color)) {
                updatedTracks += 1;
            }
        });

        this.updateFolderColorPresentation();

        return updatedTracks;
    }

    updateFolderColorPresentation() {

        this.folderColorControl.setPersistenceStatus(
            this.displaySettingsStore.getStatus().persistence
        );
        this.folderColorControl.setPresentations(
            this.folderColorState.getFolderPresentations()
        );
    }

    getColor(path) {

        return this.folderColorState.resolveTrackColor(path);
    }

    createTrackStyle(color) {

        return this.trackStyleService.getNormalStyle({
            color,
            zoomLevel: this.mapView.getZoom()
        });
    }

    createSelectionStyles(color, zoomLevel = this.mapView.getZoom()) {

        return {
            selectedMainStyle: this.trackStyleService.getSelectedMainStyle({
                color,
                zoomLevel
            }),
            selectedOutlineStyle: this.trackStyleService.getSelectedOutlineStyle({
                color,
                zoomLevel
            })
        };
    }

    applySelectionHighlight(path) {

        const display = this.displayState.getDisplay(path);

        if (
            !this.selectionState.isSelected(path) ||
            !display?.checked ||
            display.state !== "loaded" ||
            !this.mapView.hasDisplay(path)
        ) {
            return false;
        }

        const styles = this.createSelectionStyles(display.color);

        return this.mapView.setSelectedPath(
            path,
            styles.selectedMainStyle,
            styles.selectedOutlineStyle
        );
    }

    handleMapZoomEnded({ zoom } = {}) {

        const bucket = this.trackStyleService.getZoomBucket(zoom);

        if (bucket.name === this.currentTrackZoomBucket) {
            return;
        }

        this.currentTrackZoomBucket = bucket.name;
        const selectedDisplay = this.displayState.getDisplay(
            this.selectionState.getSelectedPath()
        );
        const selectionStyles = this.createSelectionStyles(
            selectedDisplay?.color,
            zoom
        );

        this.mapView.updateTrackStyles({
            normalWeight: bucket.weight,
            selectedMainWeight: selectionStyles.selectedMainStyle.weight,
            outlineWeight: selectionStyles.selectedOutlineStyle.weight
        });
    }
}
