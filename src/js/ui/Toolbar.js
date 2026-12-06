import { iconMarkup } from "./UIIcons.js";

export default class Toolbar {

    constructor(version) {

        this.version = version;

        this.element = this.create();

        this.pickFolderButton =
            this.element.querySelector("#pick-folder");
        this.directoryInput =
            this.element.querySelector("#pick-folder-directory");

        this.sidebarToggleButton =
            this.element.querySelector("#toggle-sidebar");

        this.folderPickerState = {
            disabled: false,
            descriptionId: "",
            disabledReason: ""
        };
        this.folderPickerMode = "directory-handle";
        this.directoryAction = null;
        this.directoryInput.addEventListener("change", () => {
            const files = Array.from(this.directoryInput.files || []);

            this.directoryInput.value = "";
            if (files.length > 0) this.directoryAction?.(files);
        });
        this.mobileLayout = false;

    }

    create() {

        const header = document.createElement("header");

        header.className = "toolbar";

        header.innerHTML = `
            <div class="toolbar-title">
                <span class="toolbar-brand-mark">${iconMarkup("compass")}</span>
                <span>TrailBook</span>
            </div>

            <div class="toolbar-actions">
                <button id="toggle-sidebar" type="button" aria-pressed="true">
                    サイドバー
                </button>
                <button id="pick-folder" type="button">
                    ${iconMarkup("folder")} 端末からライブラリを開く
                </button>
                <input id="pick-folder-directory" class="folder-directory-input"
                    type="file" webkitdirectory multiple hidden
                    aria-label="端末からライブラリを開く">
            </div>

            <div class="toolbar-version">
                ${this.version}
            </div>
        `;

        return header;

    }

    setFolderPickerState({ disabled, descriptionId, disabledReason = "" }) {

        this.folderPickerState = {
            disabled,
            descriptionId,
            disabledReason
        };

        this.#applyFolderPickerState(this.folderPickerState);
    }

    setFolderPickerMode(mode) {

        this.folderPickerMode = mode === "file-list"
            ? "file-list"
            : "directory-handle";
        this.#applyFolderPickerState(this.folderPickerState);
    }

    setDirectoryAction(action) {

        this.directoryAction = typeof action === "function" ? action : null;
    }

    setFolderPickerBusy(busy) {

        if (!busy) {
            this.#applyFolderPickerState(this.folderPickerState);
            return;
        }

        this.#applyFolderPickerState({
            ...this.folderPickerState,
            disabled: true,
            disabledReason: "Library設定を保存中です"
        });
    }

    setSidebarOpen(open) {

        this.sidebarToggleButton.setAttribute("aria-pressed", String(open));
        this.sidebarToggleButton.title = this.mobileLayout
            ? "ライブラリ"
            : open
                ? "サイドバーを閉じます"
                : "サイドバーを開きます";
    }

    setMobileLayout(mobile) {

        this.mobileLayout = Boolean(mobile);

        if (!this.mobileLayout) {
            this.sidebarToggleButton.innerHTML = `${iconMarkup("sidebar")}サイドバー`;
            this.sidebarToggleButton.setAttribute("aria-label", "サイドバー");
            return;
        }

        this.sidebarToggleButton.innerHTML = iconMarkup("folder", "mobile-library-icon");
        this.sidebarToggleButton.setAttribute("aria-label", "ライブラリ");
        this.sidebarToggleButton.title = "ライブラリ";
    }

    #applyFolderPickerState({ disabled, descriptionId, disabledReason }) {

        this.pickFolderButton.disabled = disabled;
        this.directoryInput.disabled = disabled;
        this.pickFolderButton.hidden = this.folderPickerMode === "file-list";
        this.directoryInput.hidden = this.folderPickerMode !== "file-list";

        if (descriptionId) {
            this.pickFolderButton.setAttribute("aria-describedby", descriptionId);
            this.directoryInput.setAttribute("aria-describedby", descriptionId);
        }

        if (disabled) {
            this.pickFolderButton.setAttribute("aria-disabled", "true");
            this.pickFolderButton.title = disabledReason;
            this.directoryInput.setAttribute("aria-disabled", "true");
            this.directoryInput.title = disabledReason;
            return;
        }

        this.pickFolderButton.removeAttribute("aria-disabled");
        this.pickFolderButton.removeAttribute("title");
        this.directoryInput.removeAttribute("aria-disabled");
        this.directoryInput.removeAttribute("title");
    }

}
