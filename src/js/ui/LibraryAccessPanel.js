const PANEL_ID = "library-access-status";

/**
 * Presents persistent Library access guidance without blocking interaction.
 */
export default class LibraryAccessPanel {

    constructor() {

        this.element = this.#create();
        this.primaryContent = this.element.querySelector(
            ".library-access-primary"
        );
        this.previousLibraryButton = this.element.querySelector(
            ".previous-library-open"
        );
        this.previousLibraryStatus = this.element.querySelector(
            ".previous-library-status"
        );
        this.manualLibraryButtons = [
            ...this.element.querySelectorAll(".manual-library-open")
        ];
        this.manualDirectoryInputs = [
            ...this.element.querySelectorAll(".manual-library-directory")
        ];
        this.manualLibraryButton = this.element.querySelector(
            ".manual-library-open"
        );
        this.manualDirectoryInput = this.element.querySelector(
            ".manual-library-directory"
        );
        this.manualDirectoryControl = this.element.querySelector(
            ".manual-library-directory-control"
        );
        this.libraryChange = this.element.querySelector(".library-change");
        this.libraryChangeContainer = this.element.querySelector(
            ".library-change-options"
        );
        this.libraryRefreshButton = this.element.querySelector(
            ".library-refresh-action"
        );
        this.libraryRefreshGuidance = this.element.querySelector(".library-refresh-guidance");
        this.libraryRefreshDiagnostic = this.element.querySelector(
            ".library-refresh-diagnostic"
        );
        this.libraryRefreshDiagnostic.open =
            globalThis.matchMedia?.("(max-width:768px)").matches !== true;
        this.libraryRefreshHydrationOutput = this.element.querySelector(
            ".library-refresh-hydration-source"
        );
        this.previousLibraryAction = null;
        this.manualLibraryAction = null;
        this.libraryRefreshAction = null;
        this.folderPickerMode = "directory-handle";
        this.fileListSession = false;
        this.manualActionVisible = false;
        this.provisionalLibrary = false;
        this.libraryRefreshState = Object.freeze({
            runtimeBuildId: null, runtimeMarkerSource: "missing",
            permission: "unknown", hasHandle: false, libraryState: "none",
            canManualRefresh: false,
            cachedCount: null, scannedCount: null,
            addedCount: null, recoveredCount: null,
            removedCount: null, modifiedCount: null,
            reason: "none", result: "idle", pathDifferences: Object.freeze([])
        });
        this.libraryRefreshFeedbackTimer = null;
        this.previousLibraryButton.addEventListener("click", () => {
            this.previousLibraryAction?.();
        });
        this.manualLibraryButtons.forEach(button => {
            button.addEventListener("click", () => {
                this.manualLibraryAction?.();
            });
        });
        this.manualDirectoryInputs.forEach(input => {
            input.addEventListener("change", () => {
                const files = Array.from(input.files || []);

                input.value = "";
                if (files.length > 0) this.manualLibraryAction?.(files);
            });
        });
        this.libraryRefreshButton.addEventListener("click", () => {
            this.libraryRefreshAction?.();
        });
        this.libraryChange.addEventListener("toggle", () => {
            this.#renderLibraryRefreshState();
        });
    }

    get descriptionId() {

        return PANEL_ID;
    }

    bindDisplayActions(eventBus) {

        this.element.querySelector(".waypoint-toggle input").addEventListener(
            "change", event => eventBus.emit("map:waypoint-visibility-toggled",
                { visible: event.target.checked })
        );
        this.element.querySelector(".map-clear").addEventListener(
            "click", () => eventBus.emit("map:clear-requested")
        );
    }

    showChangeOptions() {

        if (this.libraryChange.hidden || this.element.hidden) return;

        this.libraryChange.open = true;
        const control = !this.libraryRefreshButton.hidden &&
            !this.libraryRefreshButton.disabled
            ? this.libraryRefreshButton
            : this.folderPickerMode === "file-list"
                ? this.manualDirectoryInput : this.manualLibraryButton;
        if (control.disabled) this.libraryChange.querySelector("summary").focus();
        else control.focus();
    }

    showInitial() {

        this.#show(
            "端末からライブラリを開く",
            "GPXを含むFolderを選択します。",
            "info",
            "manual"
        );
    }

    showInsecureContext() {

        this.#show(
            "安全な接続が必要です",
            "このページは安全な接続で開かれていません。HTTPS、" +
            "http://localhost、http://127.0.0.1で開いてください。" +
            "file://や通常のLAN内HTTP IPでは利用できません。",
            "error",
            "manual"
        );
    }

    showUnsupportedBrowser() {

        this.#show(
            "Folder選択を利用できません",
            "このbrowserではFolder選択APIを利用できません。" +
            "Windows版ChromeまたはEdge desktopを推奨します。" +
            "Mobileでは必要APIが利用できる端末だけ実機試験できます。" +
            "代替のFolder選択方式はRelease 1.0では実装していません。",
            "error",
            "manual"
        );
    }

    showUnverifiedMobile() {

        this.#show(
            "未検証のMobile環境です",
            "Folder選択APIを利用できるため実機試験を続行できます。" +
            "この端末は正式対応環境ではなく、合格するまでbest effort対応にも含めません。",
            "info",
            "manual"
        );
    }

    showFileListFallback() {

        this.#show(
            "端末からライブラリを開く",
            "この端末ではフォルダを選択して、読み取り専用で利用できます。再起動後は再選択が必要です。",
            "info",
            "manual"
        );
    }

    showLoading(folderName) {

        this.#show(
            "ライブラリを読み込み中",
            `${folderName}を確認しています。`,
            "info",
            "none"
        );
    }

    showPreviousLibrary(folderName, permission = "prompt") {

        if (this.provisionalLibrary) {
            this.hide();
            return;
        }

        const denied = permission === "denied";

        this.#show(
            "ライブラリを開く",
            denied
                ? "前回のライブラリを自動で開けませんでした。" +
                    "端末から利用するフォルダを選択してください。"
                : "端末から利用するフォルダを選択してください。",
            denied ? "error" : "info",
            "manual"
        );
    }

    setPreviousLibraryAction(action) {

        this.previousLibraryAction = action;
    }

    setManualLibraryAction(action) {

        this.manualLibraryAction = action;
    }

    setFolderPickerMode(mode) {

        this.folderPickerMode = mode === "file-list"
            ? "file-list"
            : "directory-handle";
        this.#syncManualActions();
        this.#renderLibraryRefreshState();
    }

    setFileListSession(active) {

        this.fileListSession = Boolean(active);
        this.#renderLibraryRefreshState();
    }

    setLibraryRefreshAction(action) {

        this.libraryRefreshAction = action;
        this.#renderLibraryRefreshState();
    }

    setLibraryRefreshState(state = {}) {

        this.libraryRefreshState = state;
        this.#renderLibraryRefreshState();
    }

    setLibraryRefreshRuntimeBuild({
        runtimeBuildId = null,
        runtimeMarkerSource = "missing"
    } = {}) {

        this.libraryRefreshState = Object.freeze({
            ...this.libraryRefreshState,
            runtimeBuildId,
            runtimeMarkerSource
        });
        this.#renderLibraryRefreshState();
    }

    setLibraryRefreshHydrationDiagnostic(diagnostic) {

        const value = candidate => candidate ?? "-";
        const yesNo = candidate => candidate === null || candidate === undefined
            ? "-"
            : candidate ? "yes" : "no";
        const text = [
            "Previous Refresh Context",
            `getter called: ${yesNo(diagnostic.previous.getterCalled)}`,
            `initialized: ${yesNo(diagnostic.previous.initialized)}`,
            `initialization stage: ${value(diagnostic.previous.initializationStage)}`,
            `hasHandle: ${yesNo(diagnostic.previous.hasHandle)}`,
            `permission: ${value(diagnostic.previous.permission)}`,
            `handle type: ${value(diagnostic.previous.handleType)}`,
            `status: ${value(diagnostic.previous.status)}`,
            "",
            "Snapshot Refresh Context",
            `getter called: ${yesNo(diagnostic.snapshot.getterCalled)}`,
            `provisional: ${yesNo(diagnostic.snapshot.provisional)}`,
            `cachedCount: ${value(diagnostic.snapshot.cachedCount)}`,
            `libraryIdentity: ${value(diagnostic.snapshot.libraryIdentity)}`,
            "",
            "Coordinator Hydration",
            `runtime module: ${diagnostic.coordinator.runtimeBuildId}`,
            `hydrate called count: ${diagnostic.coordinator.hydrateCallCount}`,
            `last hydrate reason: ${diagnostic.coordinator.reason}`,
            `resulting permission: ${diagnostic.coordinator.permission}`,
            `resulting hasHandle: ${yesNo(diagnostic.coordinator.hasHandle)}`,
            `resulting libraryState: ${diagnostic.coordinator.libraryState}`,
            `resulting cachedCount: ${value(diagnostic.coordinator.cachedCount)}`
        ].join("\n");

        if (this.libraryRefreshHydrationOutput.textContent !== text) {
            this.libraryRefreshHydrationOutput.textContent = text;
        }
    }

    setFolderPickerState({ disabled, descriptionId, disabledReason = "" }) {

        this.manualLibraryButtons.forEach(button => {
            button.disabled = disabled;
            if (descriptionId) {
                button.setAttribute("aria-describedby", descriptionId);
            }
            button.title = disabled ? disabledReason : "";
        });
        this.manualDirectoryInputs.forEach(input => {
            input.disabled = disabled;
            if (descriptionId) input.setAttribute("aria-describedby", descriptionId);
            input.title = disabled ? disabledReason : "";
        });
    }

    setPreviousLibraryStatus(status) {

        const allowed = new Set([
            "saved / granted",
            "saved / prompt",
            "saved / denied",
            "no persistent handle",
            "invalid",
            "unsupported",
            "session-only"
        ]);
        const normalized = allowed.has(status)
            ? status
            : "no persistent handle";

        this.previousLibraryStatus.textContent =
            `Previous Library: ${normalized}`;
    }

    setProvisionalLibrary(active) {

        this.provisionalLibrary = Boolean(active);
        if (this.provisionalLibrary) this.hide();
    }

    showPermissionFailure() {

        this.#show(
            "Folderを開けませんでした",
            "Folderへのアクセスを許可して、もう一度" +
            "「端末からライブラリを開く」を押してください。" +
            "現在のLibraryがある場合、その内容は維持されています。",
            "error",
            "manual"
        );
    }

    showLoadFailure() {

        this.#show(
            "ライブラリを開けませんでした",
            "Folderを読み取れませんでした。内容とアクセス権を確認して、もう一度お試しください。" +
            "現在のLibraryがある場合、その内容は維持されています。",
            "error",
            "manual"
        );
    }

    showEmpty(libraryName) {

        const provisional = this.provisionalLibrary;
        this.provisionalLibrary = false;
        this.#show(
            `${libraryName}: GPX 0件`,
            "このFolderにはGPXファイルがありません。別のLibraryへ切り替えることができます。",
            "info",
            "manual"
        );
        this.provisionalLibrary = provisional;
    }

    hide() {

        this.element.classList.add("is-compact");
        this.primaryContent.hidden = true;
        this.previousLibraryButton.hidden = true;
        this.manualActionVisible = true;
        this.#syncManualActions();
        this.libraryChange.hidden = false;
        this.libraryChange.open = false;
        this.element.hidden = false;
    }

    #create() {

        const section = document.createElement("section");

        section.id = PANEL_ID;
        section.className = "library-access-panel";
        section.setAttribute("role", "status");
        section.setAttribute("aria-live", "polite");
        section.setAttribute("aria-atomic", "true");
        section.innerHTML = `
            <div class="library-access-primary">
                <h4 class="library-access-title"></h4>
                <p class="library-access-message"></p>
                <button class="previous-library-open" type="button" hidden>
                    前回のライブラリを開く
                </button>
            </div>
            <details class="library-change" hidden>
                <summary>ライブラリを変更</summary>
                <div class="library-change-options">
                    <button class="manual-library-open"
                        type="button">
                        端末からライブラリを開く
                    </button>
                    <div class="manual-library-directory-control" hidden>
                        <input class="manual-library-directory"
                            type="file" webkitdirectory multiple
                            aria-label="端末からライブラリを開く">
                        <span class="manual-library-directory-label"
                            aria-hidden="true">
                            端末からライブラリを開く
                        </span>
                    </div>
                    <p class="library-device-description">
                        端末・Files・Google Driveなど
                    </p>
                    <button class="library-refresh-action" type="button" hidden>
                        更新を確認
                    </button>
                    <p class="library-device-description library-refresh-guidance"
                        id="library-refresh-guidance" hidden>
                        実フォルダに未接続です。「更新を確認」で元のGPXフォルダを再選択してください。
                    </p>
                    <div class="library-display-actions">
                        <label class="waypoint-toggle">
                            <input type="checkbox" aria-label="Waypointを表示">
                            <span>Waypoint</span>
                        </label>
                        <button class="map-clear" type="button">表示をクリア</button>
                    </div>
                </div>
            </details>
            <small class="previous-library-status">
                Previous Library: no persistent handle
            </small>
            <details class="fast-restore-diagnostic library-refresh-diagnostic">
                <summary>Library Refresh</summary>
                <pre></pre>
                <pre class="library-refresh-hydration-source"></pre>
            </details>
        `;

        return section;
    }

    #show(title, message, state = "info", action = "none") {

        if (this.provisionalLibrary) {
            this.hide();
            return;
        }

        this.element.classList.remove("is-compact");
        this.primaryContent.hidden = false;
        this.previousLibraryButton.hidden = true;
        const canChangeLibrary = ["manual", "previous"].includes(action);

        this.manualActionVisible = canChangeLibrary;
        this.#syncManualActions();
        this.libraryChange.hidden = !canChangeLibrary;
        this.libraryChange.open = false;
        this.element.dataset.state = state;
        this.element.querySelector(".library-access-title").textContent = title;
        this.element.querySelector(".library-access-message").textContent = message;
        this.element.hidden = false;
    }

    #renderLibraryRefreshState() {

        const state = this.libraryRefreshState;
        const manualResult = state.reason === "manual-refresh";
        const running = manualResult && state.result === "checking";
        const success = manualResult && ["success", "reconnected"].includes(state.result);
        const failureResults = new Set([
            "permission-denied", "no-handle", "not-ready",
            "stale-context", "snapshot-pending", "failure"
        ]);
        const failure = manualResult && failureResults.has(state.result);
        const changedCount = Number(state.addedCount || 0) +
            Number(state.recoveredCount || 0);

        const fileListRefresh = this.folderPickerMode === "file-list" &&
            this.fileListSession;

        this.libraryRefreshButton.hidden = fileListRefresh ||
            (state.canManualRefresh !== true && !running && !success && !failure);
        this.libraryRefreshButton.disabled = running;
        this.libraryRefreshGuidance.hidden = !state.requiresFolderSelection || fileListRefresh;
        if (!this.libraryRefreshGuidance.hidden) {
            this.libraryRefreshButton.setAttribute("aria-describedby", "library-refresh-guidance");
        } else {
            this.libraryRefreshButton.removeAttribute("aria-describedby");
        }
        this.libraryRefreshButton.textContent = running
            ? "確認中…"
            : success
                ? state.result === "reconnected"
                    ? "再接続完了"
                    : changedCount > 0
                    ? `更新完了（+${changedCount}件）`
                    : "更新完了（変更なし）"
                : failure
                    ? "更新失敗"
                    : "更新を確認";
        if (success || failure) {
            clearTimeout(this.libraryRefreshFeedbackTimer);
            this.libraryRefreshFeedbackTimer = setTimeout(() => {
                this.libraryRefreshFeedbackTimer = null;
                this.libraryRefreshButton.textContent = "更新を確認";
                this.libraryRefreshButton.hidden =
                    (this.folderPickerMode === "file-list" &&
                        this.fileListSession) ||
                    this.libraryRefreshState.canManualRefresh !== true;
            }, 2500);
        } else if (running) {
            clearTimeout(this.libraryRefreshFeedbackTimer);
            this.libraryRefreshFeedbackTimer = null;
        }
        const output = this.libraryRefreshDiagnostic?.querySelector("pre");

        if (!output) return;
        const value = key => state[key] ?? "-";
        const performance = state.performance;
        const perfValue = key => performance?.[key] ?? "-";
        const milliseconds = key => Number.isFinite(performance?.[key])
            ? `${performance[key].toFixed(1)} ms`
            : "-";
        const text = [
            `runtime module: ${value("runtimeBuildId")}`,
            `runtime marker source: ${value("runtimeMarkerSource")}`,
            `permission: ${value("permission")}`,
            `handle: ${state.hasHandle ? "yes" : "no"}`,
            `cached: ${value("cachedCount")}`,
            `scanned: ${value("scannedCount")}`,
            `added: ${value("addedCount")}`,
            `recovered: ${value("recoveredCount")}`,
            `removed: ${value("removedCount")}`,
            `modified: ${value("modifiedCount")}`,
            `reason: ${value("reason")}`,
            `result: ${value("result")}`,
            `library: ${value("libraryState")}`,
            `manual refresh: ${state.canManualRefresh ? "yes" : "no"}`,
            ...(state.enumerationDiagnostic ? [
                "",
                "Directory Enumeration",
                `root: ${state.enumerationDiagnostic.rootHandleName || "-"}`,
                `kind: ${state.enumerationDiagnostic.rootHandleKind || "-"}`,
                `permission: ${state.enumerationDiagnostic.permission || "-"}`,
                `started: ${state.enumerationDiagnostic.enumerationStartedAt || "-"}`,
                `finished: ${state.enumerationDiagnostic.enumerationFinishedAt || "-"}`,
                `GPX count: ${state.enumerationDiagnostic.gpxCount ?? "-"}`,
                `total files: ${state.enumerationDiagnostic.totalFileCount ?? "-"}`,
                `total directories: ${state.enumerationDiagnostic.totalDirectoryCount ?? "-"}`,
                `source: ${state.enumerationDiagnostic.handleSource || "-"}`,
                `origin: ${state.enumerationDiagnostic.handleOrigin || "-"}`,
                `same as saved handle: ${state.enumerationDiagnostic.sameAsSavedHandle ? "yes" : "no"}`,
                `actual paths: ${state.enumerationDiagnostic.actualPathCount ?? "-"}`,
                `known paths: ${state.enumerationDiagnostic.knownPathCount ?? "-"}`,
                `Tree paths: ${state.enumerationDiagnostic.treePathCount ?? "-"}`,
                `Snapshot paths: ${state.enumerationDiagnostic.snapshotPathCount ?? "-"}`,
                "GPX tail (up to 10):",
                ...(state.enumerationDiagnostic.gpxTailPaths?.length
                    ? state.enumerationDiagnostic.gpxTailPaths.map(path =>
                        `  ${path}`
                    )
                    : ["  -"]),
                "New/missing candidates (up to 10):",
                ...(state.enumerationDiagnostic.candidatePaths?.length
                    ? state.enumerationDiagnostic.candidatePaths.map(item =>
                        `  ${item.path} [known:${item.known ? "yes" : "no"} Tree:${item.tree ? "yes" : "no"} Snapshot:${item.snapshot === null ? "-" : item.snapshot ? "yes" : "no"}]`
                    )
                    : ["  -"])
            ] : []),
            ...(state.pathDifferences?.length ? [
                "",
                "Refresh Path Differences (up to 10)",
                ...state.pathDifferences.flatMap(item => [
                    `relativePath: ${item.path}`,
                    `  cached/provisional: ${item.cachedProvisional ? "yes" : "no"}`,
                    `  actual enumeration: ${item.actualFound ? "found" : "missing"}`,
                    `  diff classification: ${item.classification}`,
                    `  Tree / DisplayState / Discovery: ${item.treeExists ? "exists" : "missing"} / ${item.displayExists ? "exists" : "missing"} / ${item.discoveryExists ? "exists" : "missing"}`,
                    `  Snapshot after commit: ${item.snapshotExists ? "exists" : "missing"}`,
                    `  refresh context / snapshot commit: ${item.refreshContext} / ${item.snapshotCommit}`
                ])
            ] : []),
            ...(state.entryTrace ? [
                "",
                "Refresh Entry Trace",
                `relativePath: ${state.entryTrace.path}`,
                `classification: ${state.entryTrace.classification}`,
                `scanned: ${state.entryTrace.scanned ? "yes" : "no"}`,
                `reconcile input: ${state.entryTrace.reconcileInput ? "yes" : "no"}`,
                `runtime Library: ${state.entryTrace.runtimeLibrary ? "yes" : "no"}`,
                `Tree metadata: ${state.entryTrace.treeMetadata ? "yes" : "no"}`,
                `rendered DOM: ${state.entryTrace.renderedDom ? "yes" : "no"}`,
                `discovery status: ${state.entryTrace.discoveryStatus || "-"}`,
                `DisplayState.state: ${state.entryTrace.displayState || "-"}`,
                `DisplayState.error.name: ${state.entryTrace.errorName || "none"}`,
                `DisplayState.error.message: ${state.entryTrace.errorMessage || "-"}`,
                `checked: ${state.entryTrace.checked ? "yes" : "no"}`,
                `visibility: ${state.entryTrace.visibility ? "yes" : "no"}`,
                `Track color: ${state.entryTrace.trackColor || "-"}`,
                `Folder resolved color: ${state.entryTrace.folderResolvedColor || "-"}`,
                `Tree metadata color: ${state.entryTrace.treeColor || "-"}`,
                `Folder DOM swatch: ${state.entryTrace.folderDomColor || "-"}`,
                `Track DOM swatch: ${state.entryTrace.trackDomColor || "-"}`,
                `FileHandle kind: ${state.entryTrace.fileHandleKind || "-"}`,
                `FileHandle provisional / actual: ${state.entryTrace.fileHandleProvisional ? "yes" : "no"} / ${state.entryTrace.fileHandleActual ? "yes" : "no"}`,
                `permission: ${state.entryTrace.permissionState || "-"}`,
                `resolver result: ${state.entryTrace.resolverResult || "-"}`,
                `getFile result: ${state.entryTrace.getFileResult || "-"}`,
                `getFile error: ${state.entryTrace.getFileErrorName || "none"} / ${state.entryTrace.getFileErrorMessage || "-"}`,
                `checkbox last stage: ${state.entryTrace.checkboxStage || "-"}`,
                "checkbox trace:",
                ...(state.entryTrace.checkboxTrace || []).map(step =>
                    `  → ${step}`
                )
            ] : []),
            "",
            "Refresh Perf",
            `mode: ${perfValue("mode")}`,
            `total: ${milliseconds("totalMs")}`,
            `enumeration: ${milliseconds("enumerationMs")}`,
            `diff: ${milliseconds("diffMs")}`,
            `validation: ${milliseconds("validationMs")}`,
            `added processing: ${milliseconds("addedProcessingMs")}`,
            `modified processing: ${milliseconds("modifiedProcessingMs")}`,
            `reconcile: ${milliseconds("reconcileMs")}`,
            `snapshot update: ${milliseconds("snapshotUpdateMs")}`,
            `entries: ${perfValue("directoryEntryCount")}`,
            `GPX candidates: ${perfValue("gpxCandidateCount")}`,
            `cached lookups: ${perfValue("cachedPathLookupCount")}`,
            `scanned: ${perfValue("scannedCount")}`,
            `unchanged: ${perfValue("unchangedCount")}`,
            `added: ${perfValue("addedCount")}`,
            `removed: ${perfValue("removedCount")}`,
            `modified: ${perfValue("modifiedCount")}`,
            `getFile: ${perfValue("getFileCount")}`,
            `getFile existing/new: ${perfValue(
                "existingGetFileCount"
            )} / ${perfValue("addedGetFileCount")}`,
            `metadata validation existing/new: ${perfValue(
                "existingMetadataValidationCount"
            )} / ${perfValue("addedMetadataValidationCount")}`,
            `body reads: ${perfValue("bodyReadCount")}`,
            `parse: ${perfValue("parseCount")}`,
            `metadata: ${perfValue("metadataExtractionCount")}`,
            `cache lookup: ${perfValue("cacheLookupCount")}`,
            `geometry: ${perfValue("geometryGenerationCount")}`,
            `delegated visible reloads: ${perfValue(
                "delegatedVisibleReloadCount"
            )}`
        ].join("\n");

        if (output.textContent !== text) output.textContent = text;
    }

    #syncManualActions() {

        const fallback = this.folderPickerMode === "file-list";

        this.manualLibraryButton.hidden = fallback || !this.manualActionVisible;
        this.manualDirectoryControl.hidden = !fallback ||
            !this.manualActionVisible;
        this.manualDirectoryInput.hidden = !fallback ||
            !this.manualActionVisible;
    }
}
