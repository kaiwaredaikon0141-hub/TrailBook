const PAGE_SIZE = 24;
const dateOnly = new Intl.DateTimeFormat("ja-JP", { dateStyle: "medium" });
const recorded = new Intl.DateTimeFormat("ja-JP", { dateStyle: "medium", timeStyle: "short" });

/** Compact desktop list; no GPX, map or Library state ownership. */
export default class RoadHistoryPanel {
    constructor() {
        this.element = document.createElement("div");
        this.element.className = "editor-road-history";
        this.element.innerHTML = `
            <button type="button" class="road-history-toggle" aria-pressed="false">走行履歴を探す</button>
            <p class="road-history-status" role="status" hidden></p>
            <ol class="road-history-results" aria-label="近くを走ったTrack" hidden></ol>
            <button type="button" class="road-history-more" hidden>さらに表示</button>`;
        this.toggle = this.element.querySelector(".road-history-toggle");
        this.status = this.element.querySelector(".road-history-status");
        this.list = this.element.querySelector(".road-history-results");
        this.more = this.element.querySelector(".road-history-more");
        this.entries = [];
        this.toggle.addEventListener("click", () => this.onToggle?.());
        this.more.addEventListener("click", () => this.#appendPage());
        this.list.addEventListener("click", event => {
            const button = event.target.closest("button[data-history-path]");
            if (button) this.onSelect?.(button.dataset.historyPath);
        });
    }

    setActive(active) {
        this.toggle.setAttribute("aria-pressed", String(active));
        this.toggle.textContent = active ? "走行履歴の検索を終了" : "走行履歴を探す";
    }

    setMessage(message) {
        this.status.textContent = message;
        this.status.hidden = !message;
    }

    setEntries(entries) {
        this.entries = entries;
        this.list.replaceChildren();
        this.list.hidden = !entries.length;
        this.#appendPage();
    }

    #appendPage() {
        const from = this.list.childElementCount;
        for (const entry of this.entries.slice(from, from + PAGE_SIZE)) {
            const row = document.createElement("li");
            const button = document.createElement("button");
            button.type = "button";
            button.dataset.historyPath = entry.path;
            button.title = entry.path;
            const date = entry.date ? (entry.dateLabel ? recorded : dateOnly).format(entry.date) : "日付不明";
            button.textContent = entry.name;
            const context = document.createElement("small");
            context.textContent = `${entry.dateLabel}${date} · ${entry.vehicle} · 約${Math.round(entry.distance)} m`;
            button.append(context);
            row.append(button);
            this.list.append(row);
        }
        this.more.hidden = this.list.childElementCount >= this.entries.length;
        if (!this.more.hidden) this.more.textContent = `さらに表示（残り${this.entries.length - this.list.childElementCount}件）`;
    }
}
