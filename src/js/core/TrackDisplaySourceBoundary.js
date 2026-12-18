import { isTrackSourceUnavailable } from "./TrackSourceResolver.js";
import { queueUnavailableFolderRollback } from "./FolderDisplayBatch.js";

/** Allows drawing verified cached geometry while the actual Library reconnects. */
export async function loadTrackDisplayGeometry(app, path) {
    const { librarySnapshotService: snapshot, gpxGeometryLoader: loader, displayState } = app;
    const generation = displayState.getLibraryGeneration();
    const getCacheNamespace = () => displayState.libraryRootHandle?.provisional === true &&
        snapshot?.hasProvisionalPath(path) ? snapshot.getRefreshContext().libraryIdentity : null;
    const namespace = getCacheNamespace();
    if (!namespace) return loader.load(path);
    const result = await loader.load(path);
    if (!isTrackSourceUnavailable(result) || generation !== displayState.getLibraryGeneration()) {
        return result;
    }
    if (namespace !== getCacheNamespace()) return loader.load(path);
    const cached = await loader.repository.getDisplaySnapshot(namespace, path);
    if (generation !== displayState.getLibraryGeneration()) return result;
    if (namespace !== getCacheNamespace()) return loader.load(path);
    return cached?.result ?? result;
}

/** Settles a Viewer request that has no actual Catalog source without an error. */
export function settleUnavailableTrackDisplay(
    app,
    path,
    result,
    { rollbackRequested = false, batchRequested = false } = {}
) {

    if (!isTrackSourceUnavailable(result)) return false;
    if (!rollbackRequested) return true;
    if (batchRequested) {
        queueUnavailableFolderRollback(app, path);
        return true;
    }
    app.displayState.setChecked(path, false);
    app.displayState.setIdle(path);
    app.treeView.setDisplayIdle(path);
    app.treeView.setDisplayChecked(path, false);
    app.updateDisplayStatus();
    if (app.displayState.libraryRootHandle?.provisional === true) {
        app.statusBar?.showDisplayNeedsLibrary?.();
    }
    app.scheduleSearchRefresh();
    return true;
}
