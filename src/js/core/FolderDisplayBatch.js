function clock() {

    return globalThis.performance?.now?.() ?? Date.now();
}

const pendingUnavailableRollbacks = new WeakMap();

export function queueUnavailableFolderRollback(app, path) {

    let pending = pendingUnavailableRollbacks.get(app);

    if (!pending) {
        pending = { requests: new Map(), timerId: null };
        pendingUnavailableRollbacks.set(app, pending);
    }
    const display = app.displayState.getDisplay(path);
    if (!display) return;
    pending.requests.set(path, {
        display,
        fileHandle: display.fileHandle,
        requestId: display.requestId,
        generation: app.displayState.getLibraryGeneration()
    });
    if (pending.timerId !== null) return;
    pending.timerId = globalThis.setTimeout(() => {
        const paths = [...pending.requests].flatMap(([candidate, request]) => {
            const current = app.displayState.getDisplay(candidate);
            return current === request.display && current.fileHandle === request.fileHandle &&
                current.state === "loading" && app.displayState.isCurrentRequest(
                    candidate, request.requestId, request.generation
                ) ? [candidate] : [];
        });

        pending.requests.clear();
        pending.timerId = null;
        const batch = app.displayState.prepareDisplayBatch(paths, false);

        if (batch.paths.length === 0) return;
        app.treeView.setDisplayBatch(batch.paths.map(candidate =>
            app.displayState.getDisplay(candidate)));
        app.updateDisplayStatus();
        if (app.displayState.libraryRootHandle?.provisional === true) {
            app.statusBar?.showDisplayNeedsLibrary?.();
        }
    }, 0);
}

/** Applies a Folder/Date visibility request without replaying the single-Track path. */
export function applyFolderDisplayBatch(app, {
    fileEntries = [],
    checked,
    exclusive = false,
    preserveMapView = true,
    preserveSelection = false,
    descendantEnumerationMs = 0
} = {}) {

    const startedAt = clock();
    const entries = new Map(fileEntries.map(entry => [entry.path, entry]));

    entries.forEach(({ path, fileHandle }) => {
        if (!app.displayState.getDisplay(path)) {
            app.displayState.registerFile(path, fileHandle, app.getColor(path));
        }
    });
    const batch = app.displayState.prepareDisplayBatch(entries.keys(), checked, { exclusive });

    if (batch.paths.length === 0) return Object.freeze({
        trackCount: entries.size,
        changedTrackCount: 0,
        displayNotificationCount: 0,
        treeRefreshCount: 0,
        dateSyncCount: 0,
        searchSyncCount: 0,
        snapshotScheduleCount: 0,
        mapUpdateRequestCount: 0,
        geometryLoadRequestCount: 0,
        descendantEnumerationMs,
        totalMs: clock() - startedAt
    });

    app.treeView.setDisplayBatch(batch.paths.map(path =>
        app.displayState.getDisplay(path)));
    let mapUpdateRequestCount = 0;
    let geometryLoadRequestCount = 0;

    batch.paths.forEach(path => {
        const display = app.displayState.getDisplay(path);

        if (display.checked) {
            const fileHandle = entries.get(path)?.fileHandle || display.fileHandle;
            if (display.state === "loaded") mapUpdateRequestCount += 1;
            else geometryLoadRequestCount += 1;
            app.startDisplay(path, fileHandle, {
                refocus: false,
                rollbackUnavailable: !batch.previousChecked.get(path),
                prepared: true,
                batch: true
            });
        } else {
            mapUpdateRequestCount += 1;
            app.stopDisplay(path, {
                refocus: false, preserveSelection, prepared: true, batch: true,
                requestId: batch.previousRequestIds.get(path)
            });
        }
    });
    if (!preserveMapView) app.scheduleRefocus();
    app.updateDisplayStatus();

    return Object.freeze({
        trackCount: entries.size,
        changedTrackCount: batch.paths.length,
        displayNotificationCount: 1,
        treeRefreshCount: 1,
        dateSyncCount: 1,
        searchSyncCount: 1,
        snapshotScheduleCount: 1,
        mapUpdateRequestCount,
        geometryLoadRequestCount,
        descendantEnumerationMs,
        totalMs: clock() - startedAt
    });
}
