import LibraryDiscoveryIndexService from "../services/LibraryDiscoveryIndexService.js";
import DateTreeBuilder from "../services/DateTreeBuilder.js";
import DiscoveryFilterService from "../services/DiscoveryFilterService.js";
import DateTreeView from "../ui/DateTreeView.js";
import FolderTreeFilterProjection from "../ui/FolderTreeFilterProjection.js";
import TrackInfoCoordinator from "./TrackInfoCoordinator.js";
import MobileTrackDatePopover from "../ui/MobileTrackDatePopover.js";
import { iconMarkup } from "../ui/UIIcons.js";

const MOBILE_QUERY =
    "(max-width: 768px), (max-height: 500px) and (pointer: coarse)";

/**
 * Coordinates lazy Discovery Index construction and Folder / Date projection.
 */
export default class TrackDiscoveryCoordinator {

    constructor({
        eventBus,
        loader,
        displayState,
        modeStore,
        mobileMedia = globalThis.matchMedia?.(MOBILE_QUERY) ?? null
    }) {

        this.eventBus = eventBus;
        this.displayState = displayState;
        this.modeStore = modeStore;
        this.index = new LibraryDiscoveryIndexService({ loader, concurrency: 2 });
        this.builder = new DateTreeBuilder();
        this.filterService = new DiscoveryFilterService();
        this.dateTree = new DateTreeView(eventBus);
        this.trackInfo = new TrackInfoCoordinator({ index: this.index });
        this.mobileTrackDate = new MobileTrackDatePopover();
        this.mobileMedia = mobileMedia;
        this.selectedPath = null;
        this.mobileTrackDateRequestId = 0;
        this.mode = modeStore.getMode();
        this.available = false;
        this.generation = 0;
        this.libraryId = null;
        this.isCurrent = () => false;
        this.fileHandles = new Map();
        this.pendingDisplayPaths = new Set();
        this.displaySyncScheduled = false;
        this.folderTree = null;
        this.treeView = null;
        this.folderFilter = null;
        this.searchView = null;
        this.activeFilter = this.filterService.normalize();
        this.filteredEntries = [];
        this.sidebarShell = null;
        this.controls = this.#createControls();
        this.displayActions = this.#createDisplayActions();
        this.#updateControls();
        this.displayState.subscribe(({ path, paths }) =>
            this.#scheduleDisplaySync(path, paths));
        this.mobileMedia?.addEventListener?.("change", () => {
            this.mobileTrackDateRequestId += 1;
            this.mobileTrackDate.hide();
            void this.#projectSelectedTrackInfo();
        });
    }

    attach({
        folderTree,
        treeView = null,
        searchView = null,
        mapContainer = null
    }) {

        this.folderTree = folderTree;
        this.treeView = treeView;
        this.searchView = searchView;
        this.folderFilter = new FolderTreeFilterProjection(folderTree);
        const sidebar = folderTree.closest(".sidebar") || folderTree.parentElement;
        const shell = document.createElement("div");
        const fixed = document.createElement("div");

        shell.className = "sidebar-shell";
        fixed.className = "sidebar-fixed-controls";
        sidebar.classList.add("sidebar");
        sidebar.parentNode?.insertBefore(shell, sidebar);
        [...sidebar.children]
            .filter(child => child !== folderTree)
            .forEach(child => fixed.append(child));
        fixed.append(this.controls);
        sidebar.append(this.displayActions, folderTree, this.dateTree.element);
        shell.append(fixed, sidebar, this.trackInfo.element);
        if (mapContainer) this.mobileTrackDate.attach(mapContainer);
        this.sidebarShell = shell;
        this.#applyMode();

        return shell;
    }

    bindEvents() {

        this.eventBus.on("selection:changed", ({ path }) => {
            this.selectedPath = path || null;
            this.dateTree.setSelectedPath(path, {
                reveal: this.mode === "date"
            });
            this.mobileTrackDateRequestId += 1;
            this.mobileTrackDate.hide();
            void this.#projectSelectedTrackInfo().then(() => {
                this.#syncTrackOrder();
            });
        });
        this.eventBus.on("map:track-clicked", ({ path, point }) => {
            void this.#showMobileTrackDate(path, point);
        });
        this.eventBus.on("map:background-clicked", () => {
            this.mobileTrackDateRequestId += 1;
            this.mobileTrackDate.hide();
        });
        this.eventBus.on("map:clear-requested", () => {
            this.mobileTrackDateRequestId += 1;
            this.mobileTrackDate.hide();
        });
        this.eventBus.on("driving-mode:changed", ({ active } = {}) => {
            if (active) {
                this.mobileTrackDateRequestId += 1;
                this.mobileTrackDate.hide();
            }
        });
        this.eventBus.on("discovery:index-cancel-requested", () => {
            this.index.cancel();
            this.dateTree.showCancelled();
        });
        this.eventBus.on("discovery:year-only-requested", ({ year } = {}) => {
            if (!this.available || this.mode !== "date" || !this.isCurrent() ||
                !Number.isInteger(year) || this.index.getStatus() !== "ready") return;
            const fileEntries = this.index.getEntries()
                .filter(entry => entry.resolvedDate instanceof Date &&
                    Number.isFinite(entry.resolvedDate.getTime()) &&
                    entry.resolvedDate.getFullYear() === year)
                .map(entry => ({ path: entry.relativePath,
                    fileHandle: this.fileHandles.get(entry.relativePath) }))
                .filter(entry => entry.fileHandle);
            this.#applyVisibility(fileEntries, {
                path: `year:${year}`, checked: true, exclusive: true
            });
        });
        this.eventBus.on("discovery:all-display-requested", ({ checked } = {}) => {
            if (!this.available || !this.isCurrent() ||
                typeof checked !== "boolean") return;
            const fileEntries = [...this.fileHandles].map(([path, fileHandle]) => ({ path, fileHandle }));
            this.#applyVisibility(fileEntries, { path: "", checked });
        });
        this.eventBus.on("search:filter-changed", ({ filter }) => {
            void this.#setFilter(filter, { persist: true });
        });
        this.eventBus.on("search:results-refresh-requested", () => {
            this.#showFilterResults();
        });
    }

    setSourceResolver(resolver) {

        this.index.setSourceResolver(resolver);
    }

    setLibrary({ namespace, libraryId, fileEntries, generation, isCurrent }) {

        const previousEntries = this.index.getEntries();
        const currentPaths = new Set(fileEntries.map(entry => entry.path));
        const cachedEntries = this.libraryId === libraryId &&
            previousEntries.length > 0
            ? previousEntries.filter(entry =>
                currentPaths.has(entry.relativePath) && entry.metadataComplete)
            : null;
        this.available = true;
        this.generation = generation;
        this.libraryId = libraryId;
        this.isCurrent = isCurrent;
        this.selectedPath = null;
        this.mobileTrackDateRequestId += 1;
        this.mobileTrackDate.hide();
        this.fileHandles = new Map(
            fileEntries.map(({ path, fileHandle }) => [path, fileHandle])
        );
        this.index.setLibrary({
            namespace,
            fileEntries,
            cachedEntries,
            generation
        });
        this.#syncTrackOrder();
        this.trackInfo.setLibrary({ generation, isCurrent });
        this.activeFilter = this.filterService.normalize(
            this.modeStore.setActiveLibrary(libraryId)
        );
        this.searchView?.setFilter(this.activeFilter);
        this.dateTree.setAvailable(true);
        this.#updateControls();
        this.#applyMode();

        if (this.mode === "date" || this.filterService.isActive(this.activeFilter)) {
            void this.#buildIndex();
        } else {
            void this.#enrichTrackOrder();
        }
    }

    setProvisionalLibrary({
        namespace,
        libraryId,
        fileEntries,
        entries,
        mode,
        filter,
        expandedDateIds = []
    }) {

        this.available = true;
        this.generation += 1;
        this.libraryId = libraryId;
        this.isCurrent = () => true;
        this.selectedPath = null;
        this.mobileTrackDateRequestId += 1;
        this.mobileTrackDate.hide();
        this.fileHandles = new Map(
            fileEntries.map(({ path, fileHandle }) => [path, fileHandle])
        );
        this.index.setLibrary({
            namespace,
            fileEntries,
            cachedEntries: entries,
            generation: this.generation
        });
        this.trackInfo.setLibrary({
            generation: this.generation,
            isCurrent: this.isCurrent
        });
        this.mode = mode === "date" ? "date" : "folder";
        this.modeStore.setMode(this.mode);
        this.activeFilter = this.filterService.normalize(filter);
        this.modeStore.setActiveLibrary(libraryId);
        this.searchView?.setFilter(this.activeFilter);
        this.dateTree.expandedIds = new Set(expandedDateIds);
        this.dateTree.setAvailable(true);
        this.#updateControls();
        this.#applyMode();
        this.#applyFilter(entries);
    }

    getSnapshotState() {

        return {
            entries: this.index.getEntries(),
            mode: this.mode,
            filter: this.activeFilter,
            expandedDateIds: [...this.dateTree.expandedIds]
        };
    }

    reconcileLibrary({ namespace, fileEntries, entries }) {

        if (!this.available) return false;
        this.mobileTrackDateRequestId += 1;
        this.mobileTrackDate.hide();
        this.fileHandles = new Map(
            fileEntries.map(({ path, fileHandle }) => [path, fileHandle])
        );
        this.index.setLibrary({
            namespace,
            fileEntries,
            cachedEntries: entries,
            generation: this.generation
        });
        const incomplete = this.index.invalidateIncompleteActualEntries();
        this.#updateDisplayActions();
        this.trackInfo.setLibrary({
            generation: this.generation,
            isCurrent: this.isCurrent
        });
        this.#applyFilter(entries);
        if (incomplete > 0 && (this.mode === "date" ||
            this.filterService.isActive(this.activeFilter))) {
            void this.#buildIndex();
        }
        return true;
    }

    clearLibrary() {

        this.available = false;
        this.generation += 1;
        this.libraryId = null;
        this.isCurrent = () => false;
        this.selectedPath = null;
        this.mobileTrackDateRequestId += 1;
        this.mobileTrackDate.hide();
        this.fileHandles.clear();
        this.index.clear();
        this.treeView?.setTrackOrderEntries([]);
        this.folderFilter?.clear();
        this.filteredEntries = [];
        this.activeFilter = this.filterService.normalize();
        this.modeStore.setActiveLibrary(null);
        this.searchView?.setFilter(this.activeFilter);
        this.trackInfo.clearLibrary();
        this.dateTree.setAvailable(false);
        this.#updateControls();
        this.#applyMode();
    }

    async addFileEntry({ path, fileHandle } = {}) {

        if (
            !this.available || !path || !fileHandle ||
            this.fileHandles.has(path) ||
            !this.index.addFileEntry({ relativePath: path, fileHandle })
        ) {
            return false;
        }

        this.fileHandles.set(path, fileHandle);
        this.#updateDisplayActions();
        this.#syncTrackOrder();

        if (this.index.getStatus() === "ready") {
            await this.index.loadEntry(path, {
                isCurrent: generation =>
                    generation === this.generation && this.isCurrent()
            });

            if (!this.isCurrent()) return false;
            this.#applyFilter();
        }

        return true;
    }

    async refreshFileEntry({ path, fileHandle } = {}) {

        const hadLoadedEntry = Boolean(this.index.getEntry(path));

        if (
            !this.available || !path || !fileHandle ||
            !this.fileHandles.has(path) ||
            !this.index.replaceFileEntry({ relativePath: path, fileHandle })
        ) {
            return false;
        }

        this.fileHandles.set(path, fileHandle);
        this.#syncTrackOrder();
        const status = this.index.getStatus();

        if (hadLoadedEntry || status === "ready" || status === "building") {
            const entry = await this.index.loadEntry(path, {
                isCurrent: generation =>
                    generation === this.generation && this.isCurrent()
            });

            if (!entry || !this.isCurrent()) return false;
            this.#syncTrackOrder();
            if (this.index.getStatus() === "ready") this.#applyFilter();
            await this.trackInfo.setSelectedPath(this.trackInfo.selectedPath);
        }

        return true;
    }

    async renameFileEntry({ sourcePath, targetPath, fileHandle } = {}) {

        if (
            !this.available || !sourcePath || !targetPath || !fileHandle ||
            !this.fileHandles.has(sourcePath) || this.fileHandles.has(targetPath)
        ) return false;

        const shouldReload = this.index.renameFileEntry({
            sourcePath,
            targetPath,
            fileHandle
        });

        this.fileHandles.delete(sourcePath);
        this.fileHandles.set(targetPath, fileHandle);
        this.#syncTrackOrder();

        if (shouldReload || this.index.getStatus() === "ready") {
            const entry = await this.index.loadEntry(targetPath, {
                isCurrent: generation =>
                    generation === this.generation && this.isCurrent()
            });

            if (!entry || !this.isCurrent()) return false;
            this.#syncTrackOrder();
            if (this.index.getStatus() === "ready") this.#applyFilter();
        }

        return true;
    }

    getMode() {

        return this.mode;
    }

    getEntries() {

        return this.index.getEntries();
    }

    async ensureEntries() {

        if (!this.available) return [];

        await this.#buildIndex({ force: true });
        return this.index.getEntries();
    }

    setMode(mode) {

        if (!this.available || (mode !== "folder" && mode !== "date")) {
            return false;
        }

        this.mode = mode;
        this.modeStore.setMode(mode);
        this.#updateControls();
        this.#applyMode();

        if (mode === "date") {
            this.dateTree.revealSelectedPath();
            void this.#buildIndex();
        }

        return true;
    }

    async #buildIndex({ force = false } = {}) {

        if (
            !this.available ||
            (!force && this.mode !== "date" &&
                !this.filterService.isActive(this.activeFilter))
        ) {
            return;
        }

        this.index.invalidateIncompleteActualEntries();
        if (this.index.getStatus() === "ready") {
            this.#applyFilter();
            return;
        }

        const generation = this.generation;

        this.dateTree.showBuilding({
            completed: 0,
            total: this.fileHandles.size
        });
        this.searchView?.showFilterBuilding(this.activeFilter, {
            completed: 0,
            total: this.fileHandles.size
        });

        try {
            const entries = await this.index.build({
                isCurrent: candidate => (
                    candidate === generation && this.isCurrent()
                ),
                onProgress: progress => {
                    if (generation === this.generation && this.isCurrent()) {
                        this.dateTree.showBuilding(progress);
                        this.searchView?.showFilterBuilding(
                            this.activeFilter,
                            progress
                        );
                    }
                }
            });

            if (
                generation !== this.generation ||
                !this.isCurrent() ||
                this.index.getStatus() !== "ready"
            ) {
                return;
            }

            this.#applyFilter(entries);
        } catch {
            if (generation === this.generation && this.isCurrent()) {
                this.dateTree.showError();
            }
        }
    }

    async #enrichTrackOrder() {

        if (!this.available || this.index.getStatus() === "ready") return;
        const generation = this.generation;

        try {
            await this.index.build({
                isCurrent: candidate => (
                    candidate === generation && this.isCurrent()
                )
            });
            if (
                generation === this.generation &&
                this.isCurrent() &&
                this.index.getStatus() === "ready"
            ) {
                this.#syncTrackOrder();
            }
        } catch {
            // Folder mode keeps filename ordering when metadata is unavailable.
        }
    }

    #projectSelectedTrackInfo() {

        return this.trackInfo.setSelectedPath(
            this.mobileMedia?.matches ? null : this.selectedPath
        );
    }

    async #showMobileTrackDate(path, point) {

        const requestId = ++this.mobileTrackDateRequestId;

        if (
            !this.mobileMedia?.matches ||
            !path ||
            this.selectedPath !== path ||
            globalThis.document?.body?.classList.contains("is-driving-mode")
        ) {
            this.mobileTrackDate.hide();
            return false;
        }

        const generation = this.generation;
        let entry = this.index.getEntry(path);

        if (!entry || entry.metadataComplete === false) {
            this.mobileTrackDate.show(entry, point, path);
            try {
                entry = await this.index.loadEntry(path, {
                    refreshIncomplete: true,
                    isCurrent: candidate => (
                        candidate === generation && this.isCurrent()
                    )
                }) || entry;
            } catch {
                // Keep the read-only date fallback if the actual GPX is unavailable.
            }
        }

        if (
            requestId !== this.mobileTrackDateRequestId ||
            generation !== this.generation ||
            !this.isCurrent() ||
            !this.mobileMedia?.matches ||
            this.selectedPath !== path
        ) {
            return false;
        }

        return this.mobileTrackDate.show(entry, point, path);
    }

    #applyVisibility(fileEntries, options) {

        if (fileEntries.length === 0) return;
        this.eventBus.emit("folder:display-toggled", {
            ...options, fileEntries, source: `${this.mode}-tree`, preserveMapView: true,
            preserveSelection: true, displayStateBatch: true
        });
    }

    #showEntries(entries) {

        this.dateTree.showTree(this.builder.build(entries), {
            fileHandles: this.fileHandles,
            getDisplay: path => this.displayState.getDisplay(path)
        });
    }

    async #setFilter(filter, { persist = false } = {}) {

        this.activeFilter = this.filterService.normalize(filter);
        if (persist) this.modeStore.setFilter(this.activeFilter);

        if (!this.filterService.isActive(this.activeFilter)) {
            this.folderFilter?.clear();
            this.filteredEntries = [];
            this.searchView?.showFilterResults(
                { totalCount: 0, results: [] },
                this.activeFilter
            );
            if (this.index.getStatus() === "ready") {
                this.#showEntries(this.index.getEntries());
            }
            return;
        }

        await this.#buildIndex();
    }

    #applyFilter(entries = this.index.getEntries()) {

        this.#syncTrackOrder();

        const active = this.filterService.isActive(this.activeFilter);
        const result = active
            ? this.filterService.filter(entries, this.activeFilter)
            : { entries, totalCount: entries.length, results: [] };

        this.filteredEntries = result.entries;
        this.folderFilter?.setMatchingPaths(
            active ? result.entries.map(entry => entry.relativePath) : null
        );
        this.#showEntries(result.entries);
        this.#showFilterResults(result);
    }

    #syncTrackOrder() {

        return this.treeView?.setTrackOrderEntries(
            this.index.getOrderingEntries()
        ) ?? false;
    }

    #showFilterResults(result = null) {

        if (!this.searchView || !this.filterService.isActive(this.activeFilter)) {
            return;
        }

        const filtered = result || this.filterService.filter(
            this.index.getEntries(),
            this.activeFilter
        );
        const results = filtered.results.map(entry => {
            const display = this.displayState.getDisplay(entry.relativePath);

            return {
                kind: "file",
                path: entry.relativePath,
                name: entry.displayName,
                checked: Boolean(display?.checked),
                state: display?.state || "idle",
                color: display?.color || null
            };
        });

        this.searchView.showFilterResults({
            totalCount: filtered.totalCount,
            results
        }, this.activeFilter);
    }

    #scheduleDisplaySync(path, paths = []) {

        if (path === null && paths.length === 0) {
            this.pendingDisplayPaths.clear();
            this.pendingDisplayPaths.add(null);
        } else if (paths.length > 0 && !this.pendingDisplayPaths.has(null)) {
            paths.forEach(candidate => this.pendingDisplayPaths.add(candidate));
        } else if (!this.pendingDisplayPaths.has(null)) {
            this.pendingDisplayPaths.add(path);
        }

        if (this.displaySyncScheduled) return;

        this.displaySyncScheduled = true;
        queueMicrotask(() => {
            const paths = [...this.pendingDisplayPaths];

            this.pendingDisplayPaths.clear();
            this.displaySyncScheduled = false;
            this.dateTree.syncDisplays(paths.includes(null) ? null : paths);
            this.#showFilterResults();
        });
    }

    #createControls() {

        const group = document.createElement("div");

        group.className = "discovery-mode-switch";
        group.setAttribute("role", "group");
        group.setAttribute("aria-label", "Library表示");
        group.innerHTML = `
            <button type="button" data-discovery-mode="folder">${iconMarkup("folder")} Folder</button>
            <button type="button" data-discovery-mode="date">${iconMarkup("calendar")} Date</button>
        `;
        group.addEventListener("click", event => {
            const button = event.target.closest("[data-discovery-mode]");

            if (button) {
                this.setMode(button.dataset.discoveryMode);
            }
        });

        return group;
    }

    #updateControls() {

        this.controls.querySelectorAll("[data-discovery-mode]").forEach(button => {
            const selected = button.dataset.discoveryMode === this.mode;

            button.disabled = !this.available;
            button.setAttribute("aria-pressed", String(selected));
        });
    }

    #createDisplayActions() {
        const actions = document.createElement("div");
        actions.className = "tree-display-actions";
        actions.hidden = true;
        actions.setAttribute("role", "group");
        actions.setAttribute("aria-label", "全トラックの地図表示");
        for (const [checked, label] of [[true, "全オン"], [false, "全オフ"]]) {
            const button = document.createElement("button");
            button.type = "button";
            button.dataset.displayAll = checked ? "on" : "off";
            button.textContent = label;
            button.title = `ライブラリ内の全トラックを${checked ? "表示" : "非表示"}`;
            button.addEventListener("click", () => {
                if (!actions.hidden) this.eventBus.emit("discovery:all-display-requested", { checked });
            });
            actions.append(button);
        }
        return actions;
    }

    #updateDisplayActions() {
        this.displayActions.hidden = !this.available || this.fileHandles.size === 0;
    }

    #applyMode() {

        this.#updateDisplayActions();

        if (!this.folderTree) {
            return;
        }

        const showDate = this.available && this.mode === "date";

        this.folderTree.hidden = showDate;
        this.dateTree.element.hidden = !showDate;
    }
}
