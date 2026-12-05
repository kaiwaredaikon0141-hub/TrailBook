import TrackTimeRangeControl from "../ui/TrackTimeRangeControl.js";

const MOBILE_QUERY =
    "(max-width: 768px), (max-height: 500px) and (pointer: coarse)";

function localDay(value) {

    if (!(value instanceof Date) || !Number.isFinite(value.getTime())) {
        return null;
    }
    return new Date(value.getFullYear(), value.getMonth(), value.getDate())
        .getTime();
}

function entryDay(entry) {

    return localDay(entry?.startTime) ?? localDay(entry?.resolvedDate);
}

/**
 * Applies a temporary, desktop-only time range to already selected Track
 * presentation. Display state and Library data remain untouched.
 */
export default class TrackTimeFilterController {

    constructor({
        discoveryCoordinator,
        displayState,
        eventBus,
        mapView,
        view = new TrackTimeRangeControl(),
        mobileMedia = globalThis.matchMedia?.(MOBILE_QUERY) ?? null
    }) {

        this.discoveryCoordinator = discoveryCoordinator;
        this.displayState = displayState;
        this.eventBus = eventBus;
        this.mapView = mapView;
        this.view = view;
        this.mobileMedia = mobileMedia;
        this.entries = [];
        this.enabled = false;
        this.requestId = 0;
    }

    attach(container) {

        this.view.attach(container);
        this.view.onEnabledChange = enabled => void this.setEnabled(enabled);
        this.view.onRangeChange = () => this.#apply();
        this.eventBus.on("library:source-changed", () => this.clear());
        this.displayState.subscribe(() => this.#apply());
        this.mobileMedia?.addEventListener?.("change", () => this.#syncLayout());
        this.#syncLayout();
    }

    async setEnabled(enabled) {

        if (enabled !== true) {
            this.requestId += 1;
            this.enabled = false;
            this.mapView.clearTrackTimeVisibility();
            this.view.setEnabled(false);
            this.view.setBusy(false);
            this.view.setStatus("");
            return false;
        }

        const requestId = ++this.requestId;
        this.view.setBusy(true);

        try {
            const entries = await this.discoveryCoordinator.ensureEntries();

            if (requestId !== this.requestId) return false;

            this.entries = entries.filter(entry => entryDay(entry) !== null);
            const days = this.entries.map(entryDay);
            this.view.setDays(days);
            this.enabled = this.entries.length > 0;
            this.view.setEnabled(this.enabled);
            this.view.setStatus(this.enabled
                ? "日時未記録の Track は範囲指定中は非表示です。"
                : "日時を確認できる Track がありません。");
            this.#apply();
            return this.enabled;
        } catch {
            if (requestId === this.requestId) {
                this.enabled = false;
                this.view.setEnabled(false);
                this.view.setStatus("日時情報を読み込めませんでした。");
            }
            return false;
        } finally {
            if (requestId === this.requestId) this.view.setBusy(false);
        }
    }

    clear() {

        this.requestId += 1;
        this.entries = [];
        this.enabled = false;
        this.mapView.clearTrackTimeVisibility();
        this.view.setDays([]);
        this.view.setEnabled(false);
        this.view.setBusy(false);
        this.view.setStatus("");
    }

    #syncLayout() {

        const desktop = !this.mobileMedia?.matches;
        this.view.setAvailable(desktop);
        if (!desktop && this.enabled) void this.setEnabled(false);
    }

    #apply() {

        if (!this.enabled) return;

        const range = this.view.getRange();
        if (!range) return;

        const byPath = new Map(this.entries.map(entry => [
            entry.relativePath,
            entryDay(entry)
        ]));

        this.mapView.getDisplayedPaths().forEach(path => {
            const day = byPath.get(path);
            this.mapView.setTrackTimeVisible(
                path,
                day !== undefined && day >= range.start && day <= range.end
            );
        });
    }
}
