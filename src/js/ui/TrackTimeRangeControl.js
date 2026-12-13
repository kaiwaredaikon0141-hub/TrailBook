function formatDay(day) {

    return new Intl.DateTimeFormat("ja-JP", {
        year: "numeric",
        month: "short",
        day: "numeric"
    }).format(new Date(day));
}

/**
 * Desktop-only presentation for a non-persistent Track date range filter.
 */
export default class TrackTimeRangeControl {

    constructor() {

        this.element = this.#create();
        this.enabledInput = this.element.querySelector(".track-time-enabled");
        this.startInput = this.element.querySelector(".track-time-start");
        this.endInput = this.element.querySelector(".track-time-end");
        this.startLabel = this.element.querySelector(".track-time-start-label");
        this.endLabel = this.element.querySelector(".track-time-end-label");
        this.status = this.element.querySelector(".track-time-status");
        this.days = [];
        this.available = false;
        this.#bind();
        this.setAvailable(false);
    }

    attach(container) {

        container?.append(this.element);
    }

    setAvailable(available) {

        this.available = available === true;
        this.enabledInput.disabled = !this.available;
        this.element.hidden = !this.available;
    }

    setDays(days) {

        const nextDays = [...new Set(days)]
            .filter(day => Number.isFinite(day))
            .sort((first, second) => first - second);
        if (nextDays.length === this.days.length &&
            nextDays.every((day, index) => day === this.days[index])) return;
        this.days = nextDays;
        const maximum = Math.max(0, this.days.length - 1);

        [this.startInput, this.endInput].forEach(input => {
            input.min = "0";
            input.max = String(maximum);
            input.value = input === this.endInput ? String(maximum) : "0";
            input.disabled = !this.enabledInput.checked || maximum === 0;
        });
        this.#syncLabels();
    }

    setEnabled(enabled) {

        this.enabledInput.checked = enabled === true;
        const disabled = !this.enabledInput.checked || this.days.length < 2;
        this.startInput.disabled = disabled;
        this.endInput.disabled = disabled;
        this.#syncLabels();
    }

    setBusy(busy) {

        this.enabledInput.disabled = busy || !this.available;
        this.status.textContent = busy ? "日時情報を確認中…" : "";
    }

    setStatus(message = "") {

        this.status.textContent = message;
    }

    getRange() {

        if (this.days.length === 0) return null;

        let startIndex = Number(this.startInput.value);
        let endIndex = Number(this.endInput.value);

        if (startIndex > endIndex) [startIndex, endIndex] = [endIndex, startIndex];
        return {
            start: this.days[startIndex],
            end: this.days[endIndex]
        };
    }

    #bind() {

        this.enabledInput.addEventListener("change", () => {
            this.onEnabledChange?.(this.enabledInput.checked);
        });
        [this.startInput, this.endInput].forEach(input => {
            input.addEventListener("input", () => {
                if (Number(this.startInput.value) > Number(this.endInput.value)) {
                    if (input === this.startInput) {
                        this.endInput.value = this.startInput.value;
                    } else {
                        this.startInput.value = this.endInput.value;
                    }
                }
                this.#syncLabels();
                this.onRangeChange?.(this.getRange());
            });
        });
    }

    #syncLabels() {

        const range = this.getRange();
        this.startLabel.textContent = range ? formatDay(range.start) : "—";
        this.endLabel.textContent = range ? formatDay(range.end) : "—";
    }

    #create() {

        const section = document.createElement("section");

        section.className = "track-time-range";
        section.innerHTML = `
            <label class="track-time-toggle">
                <input class="track-time-enabled" type="checkbox">
                時間軸で表示を絞る
            </label>
            <div class="track-time-inputs">
                <label>開始 <output class="track-time-start-label">—</output>
                    <input class="track-time-start" type="range" step="1" disabled></label>
                <label>終了 <output class="track-time-end-label">—</output>
                    <input class="track-time-end" type="range" step="1" disabled></label>
            </div>
            <p class="track-time-status" role="status" aria-live="polite"></p>
        `;
        return section;
    }
}
