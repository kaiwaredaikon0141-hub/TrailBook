import { DATE_SOURCES } from "../models/TrackDiscoveryEntry.js";

const EMPTY_VALUE = "—";
const DATE_SOURCE_LABELS = Object.freeze({
    [DATE_SOURCES.METADATA]: "GPX metadata",
    [DATE_SOURCES.TRACK_POINT]: "最初のTrackPoint",
    [DATE_SOURCES.FILE_MODIFIED]: "ファイル更新日時",
    [DATE_SOURCES.FILE_NAME]: "ファイル名",
    [DATE_SOURCES.UNKNOWN]: EMPTY_VALUE
});

/**
 * Read-only presentation of one selected Discovery Index entry.
 */
export default class TrackInfoView {

    constructor() {

        this.element = this.#create();
        this.state = this.element.querySelector(".track-info-state");
        this.fields = new Map(
            [...this.element.querySelectorAll("[data-track-info-field]")]
                .map(node => [node.dataset.trackInfoField, node])
        );
        this.focusButton = this.element.querySelector(".track-info-focus");
        this.editButton = this.element.querySelector(".track-info-edit");
        this.exportButton = this.element.querySelector(".track-info-export");
        this.exportStatus = this.element.querySelector(".track-info-export-status");
        this.historyButton = this.element.querySelector(".track-info-history");
        this.historyStatus = this.element.querySelector(".track-info-history-status");
        this.focusButton.addEventListener("click", () => this.onFocusToggle?.());
        this.editButton.addEventListener("click", () => this.onEdit?.());
        this.exportButton.addEventListener("click", () => this.onExport?.());
        this.historyButton.addEventListener("click", () => this.onHistoryToggle?.());
        this.showEmpty();
    }

    setFocusToggleHandler(handler) {
        this.onFocusToggle = handler;
    }

    setEditHandler(handler) {

        this.onEdit = handler;
    }

    setEditPresentation(available) {

        this.editButton.disabled = !available;
    }

    setExportHandler(handler) {
        this.onExport = handler;
        this.exportButton.hidden = !handler;
    }

    setExportEnabled(enabled) {
        this.exportButton.disabled = !enabled;
    }

    setExportStatus(message) {
        this.exportStatus.textContent = message;
        this.exportStatus.hidden = !message;
    }

    setFocusPresentation(available, active) {
        this.focusButton.disabled = !available;
        this.focusButton.setAttribute("aria-pressed", String(active));
        this.focusButton.textContent = active
            ? "全Track表示へ戻す" : "選択Trackに集中";
    }

    setHistoryToggleHandler(handler) {
        this.onHistoryToggle = handler;
    }

    setHistoryPresentation({ available, desktop, active, busy, message }) {
        this.historyButton.hidden = !desktop;
        this.historyButton.disabled = !available;
        this.historyButton.setAttribute("aria-pressed", String(active || busy));
        this.historyButton.textContent = busy ? "比較を中止" : active ? "比較表示を終了" : "初走行区間";
        this.historyStatus.textContent = message;
        this.historyStatus.hidden = !desktop || !message;
    }

    showEmpty() {

        this.element.classList.remove("has-track-info", "is-mobile-dismissed");
        this.state.textContent = "Trackを選択すると情報を表示します。";
        this.setFocusPresentation(false, false);
        this.setEditPresentation(false);
        this.#setAllEmpty();
    }

    showLoading() {

        this.element.classList.add("has-track-info");
        this.element.classList.remove("is-mobile-dismissed");
        this.state.textContent = "Track情報を読み込み中…";
        this.#setAllEmpty();
    }

    showUnavailable() {

        this.element.classList.remove("has-track-info", "is-mobile-dismissed");
        this.state.textContent = "このTrackの情報を表示できません。";
        this.setFocusPresentation(false, false);
        this.setEditPresentation(false);
        this.#setAllEmpty();
    }

    showEntry(entry) {

        if (!entry || typeof entry !== "object") {
            this.showUnavailable();
            return;
        }

        const complete = entry.status === "ready";

        this.element.classList.add("has-track-info");
        this.element.classList.remove("is-mobile-dismissed");
        this.state.textContent = complete
            ? "選択中のTrack情報"
            : "一部の情報を取得できませんでした。";
        this.#set("displayName", entry.displayName);
        this.#set("folderPath", entry.folderPath || "Library root");
        this.#set("resolvedDate", this.#formatDate(entry.resolvedDate));
        this.#set("dateSource", DATE_SOURCE_LABELS[entry.dateSource]);
        this.#set("distance", complete
            ? this.#formatDistance(entry.distance)
            : EMPTY_VALUE);
        this.#set("pointCount", complete
            ? this.#formatCount(entry.pointCount)
            : EMPTY_VALUE);
        this.#set("startTime", complete
            ? this.#formatDate(entry.startTime)
            : EMPTY_VALUE);
        this.#set("endTime", complete
            ? this.#formatDate(entry.endTime)
            : EMPTY_VALUE);
        this.#set("duration", complete
            ? this.#formatDuration(entry.duration)
            : EMPTY_VALUE);
        this.#set("elevationMin", complete
            ? this.#formatElevation(entry.elevationMin)
            : EMPTY_VALUE);
        this.#set("elevationMax", complete
            ? this.#formatElevation(entry.elevationMax)
            : EMPTY_VALUE);
    }

    #create() {

        const section = document.createElement("section");

        section.className = "track-info";
        section.setAttribute("aria-labelledby", "track-info-title");
        section.innerHTML = `
            <div class="track-info-heading">
                <h4 id="track-info-title" class="track-info-title">Track Info</h4>
                <button class="track-info-close" type="button"
                    aria-label="Track Infoを閉じる">×</button>
            </div>
            <p class="track-info-state" aria-live="polite"></p>
            <button class="track-info-focus" type="button"
                aria-pressed="false" disabled>選択Trackに集中</button>
            <button class="track-info-edit" type="button" disabled>編集</button>
            <button class="track-info-export" type="button" disabled hidden>GPXを出力</button>
            <button class="track-info-history" type="button"
                aria-pressed="false" disabled hidden>初走行区間</button>
            <p class="track-info-export-status" role="status" hidden></p>
            <p class="track-info-history-status" role="status" hidden></p>
            <dl class="track-info-list">
                <dt>名前</dt><dd data-track-info-field="displayName"></dd>
                <dt>Folder</dt><dd data-track-info-field="folderPath"></dd>
                <dt>記録日時</dt><dd data-track-info-field="resolvedDate"></dd>
                <dt>日付Source</dt><dd data-track-info-field="dateSource"></dd>
                <dt>距離</dt><dd data-track-info-field="distance"></dd>
                <dt>Point数</dt><dd data-track-info-field="pointCount"></dd>
                <dt>開始</dt><dd data-track-info-field="startTime"></dd>
                <dt>終了</dt><dd data-track-info-field="endTime"></dd>
                <dt>所要時間</dt><dd data-track-info-field="duration"></dd>
                <dt>最低標高</dt><dd data-track-info-field="elevationMin"></dd>
                <dt>最高標高</dt><dd data-track-info-field="elevationMax"></dd>
            </dl>
        `;
        section.querySelector(".track-info-close").addEventListener(
            "click",
            () => section.classList.add("is-mobile-dismissed")
        );

        return section;
    }

    #setAllEmpty() {

        this.fields.forEach(node => {
            node.textContent = EMPTY_VALUE;
        });
    }

    #set(field, value) {

        const node = this.fields.get(field);

        if (node) {
            node.textContent = value === null || value === undefined || value === ""
                ? EMPTY_VALUE
                : String(value);
        }
    }

    #formatDate(value) {

        if (!(value instanceof Date) || !Number.isFinite(value.getTime())) {
            return EMPTY_VALUE;
        }

        return new Intl.DateTimeFormat("ja-JP", {
            dateStyle: "medium",
            timeStyle: "medium"
        }).format(value);
    }

    #formatDistance(value) {

        if (!Number.isFinite(value) || value < 0) return EMPTY_VALUE;

        if (value < 1000) {
            return `${Math.round(value).toLocaleString("ja-JP")} m`;
        }

        return `${(value / 1000).toLocaleString("ja-JP", {
            minimumFractionDigits: 1,
            maximumFractionDigits: 2
        })} km`;
    }

    #formatCount(value) {

        return Number.isInteger(value) && value >= 0
            ? value.toLocaleString("ja-JP")
            : EMPTY_VALUE;
    }

    #formatDuration(value) {

        if (!Number.isFinite(value) || value < 0) return EMPTY_VALUE;

        const totalSeconds = Math.round(value / 1000);
        const hours = Math.floor(totalSeconds / 3600);
        const minutes = Math.floor((totalSeconds % 3600) / 60);
        const seconds = totalSeconds % 60;
        const parts = [];

        if (hours) parts.push(`${hours}時間`);
        if (minutes) parts.push(`${minutes}分`);
        if (seconds || parts.length === 0) parts.push(`${seconds}秒`);

        return parts.join(" ");
    }

    #formatElevation(value) {

        return Number.isFinite(value)
            ? `${value.toLocaleString("ja-JP", {
                maximumFractionDigits: 1
            })} m`
            : EMPTY_VALUE;
    }
}
