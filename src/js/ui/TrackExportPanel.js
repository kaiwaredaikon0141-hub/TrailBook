export default class TrackExportPanel {
    constructor() {
        this.element = document.createElement("section");
        this.element.innerHTML = `
            <details class="track-tools-disclosure track-export-disclosure">
                <summary class="track-tools-summary">Trackのエクスポート</summary>
                <div class="track-export-content">
                    <button type="button" data-export="selected" disabled>選択TrackをGPXで保存</button>
                    <label>一括出力の範囲
                        <select aria-label="一括出力の範囲">
                            <option value="checked">チェック中のTrack</option>
                            <option value="all">ライブラリ全件</option>
                        </select>
                    </label>
                    <button type="button" data-export="zip">個別GPXをZIPで保存</button>
                    <button type="button" data-export="cancel" hidden>中止</button>
                    <progress aria-label="エクスポートの進み具合" hidden></progress>
                    <p role="status"></p>
                </div>
            </details>
        `;
        this.scope = this.element.querySelector("select");
        this.selectedButton = this.element.querySelector('[data-export="selected"]');
        this.zipButton = this.element.querySelector('[data-export="zip"]');
        this.cancelButton = this.element.querySelector('[data-export="cancel"]');
        this.progress = this.element.querySelector("progress");
        this.status = this.element.querySelector('[role="status"]');
    }

    bind({ selected, zip, cancel }) {
        this.selectedButton.addEventListener("click", selected);
        this.zipButton.addEventListener("click", () => zip(this.scope.value));
        this.cancelButton.addEventListener("click", cancel);
    }

    render({ message, total, completed, busy, canSelect, canCancel }) {
        this.selectedButton.disabled = busy || !canSelect;
        this.scope.disabled = this.zipButton.disabled = busy;
        this.cancelButton.hidden = !canCancel;
        this.progress.hidden = !busy || total < 2;
        this.progress.max = total || 1;
        this.progress.value = completed;
        this.status.textContent = message;
    }
}
