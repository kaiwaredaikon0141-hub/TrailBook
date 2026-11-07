/** Controls one device-local day/night Track presentation setting. */
export default class TrackDayNightModeControl {

    constructor(mapView, settingsStore = null) {

        this.mapView = mapView;
        this.settingsStore = settingsStore;
        this.buttons = [];
    }

    attach() {

        this.mapView.setTrackDayNightEnabled(
            this.settingsStore?.getTrackDayNightEnabled() ?? false
        );

        [
            this.mapView.element.querySelector(".map-toolbar"),
            this.mapView.sidebarDisplayControls
        ].forEach(target => this.#addButton(target));
    }

    #addButton(target) {

        if (!target) return;

        const button = document.createElement("button");
        button.className = "track-day-night-toggle";
        button.type = "button";
        button.textContent = "昼夜表示";
        button.addEventListener("click", () => {
            const enabled = !this.mapView.getTrackDayNightEnabled();
            this.mapView.setTrackDayNightEnabled(enabled);
            this.settingsStore?.setTrackDayNightEnabled(enabled);
            this.#sync();
        });
        target.append(button);
        this.buttons.push(button);
        this.#sync();
    }

    #sync() {

        const enabled = this.mapView.getTrackDayNightEnabled();

        this.buttons.forEach(button => {
            button.setAttribute("aria-pressed", String(enabled));
            button.setAttribute(
                "aria-label",
                `Trackの昼夜表示: ${enabled ? "オン" : "オフ"}`
            );
            button.title = enabled
                ? "Trackの昼夜表示をオフ"
                : "Trackの昼夜表示をオン";
        });
    }
}
