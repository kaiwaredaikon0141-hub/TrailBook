import TrackHistoryComparison, {
    selectedTrackDate, wasDrivenEarlier
} from "../services/TrackHistoryComparison.js";

const MOBILE_QUERY = "(max-width: 768px), (max-height: 500px) and (pointer: coarse)";
const BATCH_SIZE = 8;
const CANCELLED = Symbol("cancelled");
const yieldToUI = () => new Promise(resolve => setTimeout(resolve, 0));

/** On-demand desktop overlay; it has no persistent settings or map selection of its own. */
export default class TrackHistoryCoordinator {
    constructor({ eventBus, view, selectionState, displayState, mapView, catalog, loader,
        leaflet = globalThis.L, isBusy = () => false,
        mobileMedia = globalThis.matchMedia?.(MOBILE_QUERY), yieldTask = yieldToUI }) {
        Object.assign(this, { view, selectionState, displayState, mapView, catalog, loader,
            leaflet, isBusy, mobileMedia, yieldTask });
        this.job = null;
        this.active = false;
        this.message = "";
        view.setHistoryToggleHandler(() => void this.toggle());
        for (const name of ["selection:changed", "library:source-changed",
            "library:provisional-state-changed", "map:clear-requested", "library:track-history-invalidated"]) {
            eventBus.on(name, () => this.clear());
        }
        displayState.subscribe(({ path, paths } = {}) => {
            const selected = selectionState.getSelectedPath();
            if ((path && path !== selected) || (paths && !paths.includes(selected))) return;
            this.refresh();
        });
        mobileMedia?.addEventListener?.("change", () => this.clear());
        this.refresh();
    }

    available() {
        const path = this.selectionState.getSelectedPath();
        return !this.mobileMedia?.matches &&
            path && this.catalog.libraryIdentity &&
            this.catalog.get(this.catalog.libraryIdentity, path)?.actualFileHandle &&
            this.displayState.getDisplay(path)?.checked && this.mapView.hasDisplay(path);
    }

    refresh() {
        if ((this.job || this.active) && !this.available()) this.clear();
        else this.render();
    }

    render() {
        this.view.setHistoryPresentation({
            available: Boolean(this.available()),
            desktop: !this.mobileMedia?.matches,
            active: this.active,
            busy: Boolean(this.job),
            message: this.message
        });
    }

    clear(message = "") {
        this.job = null;
        this.active = false;
        this.removeOverlay?.();
        this.removeOverlay = null;
        this.message = message;
        this.render();
    }

    async toggle() {
        if (this.job || this.active) {
            this.clear(this.job ? "比較を中止しました。" : "");
            return false;
        }
        if (!this.available()) return false;
        if (this.isBusy()) {
            this.clear("Trackの編集やLibraryの更新を終えてから比較してください。");
            return false;
        }
        const path = this.selectionState.getSelectedPath();
        const identity = this.catalog.libraryIdentity;
        const generation = this.displayState.getLibraryGeneration();
        const job = {};
        this.job = job;
        const check = () => {
            if (this.job !== job || !this.available() || this.isBusy() ||
                this.catalog.libraryIdentity !== identity ||
                this.displayState.getLibraryGeneration() !== generation ||
                this.selectionState.getSelectedPath() !== path) throw CANCELLED;
        };
        try {
            this.message = "過去のTrackと比較する準備中…";
            this.render();
            await this.yieldTask();
            check();
            const current = await this.loader.loadForHistory(path);
            check();
            if (!current?.result) {
                this.message = "選択TrackのGPXを読み込めませんでした。";
                return false;
            }
            const date = selectedTrackDate(current.summary);
            if (!date) {
                this.message = "選択Trackの走行日が分からないため比較できません。";
                return false;
            }
            const comparison = new TrackHistoryComparison(current.result, check);
            if (!comparison.sampleCount) {
                this.message = "選択Trackに比較できる区間がありません。";
                return false;
            }
            const paths = this.catalog.paths(identity).filter(candidate => candidate !== path);
            let compared = 0, skipped = 0;
            for (const [index, candidate] of paths.entries()) {
                if (index % BATCH_SIZE === 0) {
                    this.message = `過去のTrackと比較中… ${index} / ${paths.length} 件を確認`;
                    this.render();
                    await this.yieldTask();
                    check();
                }
                let historical;
                try {
                    historical = await this.loader.loadForHistory(candidate);
                } catch {
                    // Another file may be missing or unreadable; report coverage rather than guessing.
                }
                check();
                const earlier = wasDrivenEarlier(historical?.summary, date);
                if (earlier === true && comparison.compare(historical.result, check)) compared += 1;
                else if (earlier !== false) skipped += 1;
            }
            const note = skipped ? `（日付不明・読み込み不可など ${skipped} 件は比較外）` : "";
            if (!compared) {
                this.message = `比較できる過去のTrackがありません。${note}`;
                return false;
            }
            const { lines, newMeters, gaps } = comparison.result();
            check();
            if (lines.length) {
                const style = { interactive: false, opacity: 1, bubblingMouseEvents: false };
                const group = this.leaflet.layerGroup([
                    this.leaflet.polyline(lines, { ...style, color: "#432012", weight: 8 }),
                    this.leaflet.polyline(lines, { ...style, color: "#ff9200", weight: 5 })
                ]);
                this.removeOverlay = this.mapView.addTrackOverlay(path, group);
                if (!this.removeOverlay) throw CANCELLED;
            }
            this.active = true;
            const distance = newMeters < 1000 ? `${Math.ceil(newMeters)} m` : `${(newMeters / 1000).toFixed(1)} km`;
            this.message = `初走行の目安：${lines.length ? `約 ${distance}（オレンジ）` : "一致しない区間なし"}。過去 ${compared} 件と比較。${note}` +
                (gaps ? " 点の間隔が大きい区間は集計外です。" : "");
            return true;
        } catch (error) {
            if (this.job === job) this.message = error === CANCELLED ? "" :
                `初走行区間を比較できませんでした。${error?.message || ""}`;
            return false;
        } finally {
            if (this.job === job) {
                this.job = null;
                this.render();
            }
        }
    }
}
