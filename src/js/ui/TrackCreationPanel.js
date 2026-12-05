/** PC-only new Track controls; no filesystem or routing ownership. */
export default class TrackCreationPanel {
    constructor() {
        this.element = document.createElement("details");
        this.element.className = "track-creation-panel";
        this.element.hidden = true;
        this.element.innerHTML = `
            <summary>Trackを新規作成</summary>
            <p>地図を順にクリックして出発地・経由点・到着地を指定します（自動車向け道路経路）。</p>
            <label>Track名 <input class="creation-name" maxlength="80" required></label>
            <label>走行日 <input class="creation-date" type="date" required></label>
            <label>保存先Folder <select class="creation-folder"></select></label>
            <p>「経路を計算」で指定地点をFOSSGISへ送信します。実測時刻・速度は記録しません。</p>
            <div class="creation-actions">
                <button type="button" data-create="start">地図で指定開始</button>
                <button type="button" data-create="undo">最後の地点を戻す</button>
                <button type="button" data-create="calculate">経路を計算</button>
                <button type="button" data-create="save">新規GPXを保存</button>
                <button type="button" data-create="cancel">作成終了</button>
            </div>
            <p class="creation-status" role="status" aria-live="polite"></p>
            <p>経路: <a href="https://routing.openstreetmap.de/about.html" target="_blank" rel="noopener">FOSSGIS / OSRM</a> ·
                © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a> ·
                <a href="https://www.openstreetmap.org/fixthemap" target="_blank" rel="noopener">地図を修正</a></p>`;
        this.name = this.element.querySelector(".creation-name");
        this.date = this.element.querySelector(".creation-date");
        this.folder = this.element.querySelector(".creation-folder");
        this.status = this.element.querySelector(".creation-status");
        this.buttons = new Map([...this.element.querySelectorAll("[data-create]")]
            .map(button => [button.dataset.create, button]));
        this.element.addEventListener("click", event => {
            const action = event.target.closest("[data-create]")?.dataset.create;
            if (action) this.onAction?.(action);
        });
    }

    setFolders(folders) {
        const previous = this.folder.value;
        this.folder.replaceChildren(...folders.map(({ path, label }) => {
            const option = document.createElement("option");
            option.value = path;
            option.textContent = label;
            return option;
        }));
        if (folders.some(folder => folder.path === previous)) this.folder.value = previous;
    }

    show({ available, active, busy, count, ready, message, visible = available || active }) {
        this.element.hidden = !visible;
        this.buttons.get("start").disabled = !available || active || busy;
        this.buttons.get("undo").disabled = !active || busy || !count;
        this.buttons.get("calculate").disabled = !active || busy || count < 2;
        this.buttons.get("save").disabled = !active || busy || !ready;
        this.buttons.get("cancel").disabled = !active || busy;
        [this.name, this.date, this.folder].forEach(input => { input.disabled = busy; });
        this.status.textContent = message ?? `${count}地点を指定済み`;
    }
}
