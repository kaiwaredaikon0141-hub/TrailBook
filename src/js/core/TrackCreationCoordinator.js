import TrackRouteService from "../services/TrackRouteService.js";
import TrackCreationService from "../services/TrackCreationService.js";
import TrackCreationPanel from "../ui/TrackCreationPanel.js";

const MOBILE_QUERY = "(max-width: 768px), (max-height: 500px) and (pointer: coarse)";

/** Explicit PC workflow, separate from existing Track editing and source truth. */
export default class TrackCreationCoordinator {
    constructor({ mapView, eventBus, getLibrary, getFolders, onCreated,
        isExternalBusy = () => false, setBusy = () => {},
        getReconnectHandle = () => null, prepareLibrary = async () => false,
        subscribeAvailabilityChanges = () => {},
        routing = new TrackRouteService(), storage = new TrackCreationService(),
        panel = new TrackCreationPanel(), mobileMedia = matchMedia(MOBILE_QUERY) }) {
        Object.assign(this, { mapView, eventBus, getLibrary, getFolders, onCreated,
            isExternalBusy, setBusy, routing, storage, panel, mobileMedia,
            getReconnectHandle, prepareLibrary, subscribeAvailabilityChanges });
        this.active = false;
        this.busy = false;
        this.points = [];
        this.route = null;
        this.requestId = 0;
    }

    attach(container) {
        container.append(this.panel.element);
        this.panel.onAction = action => {
            if (action === "start") this.start();
            if (action === "cancel") this.cancel();
            if (action === "undo" && !this.busy) {
                this.points.pop();
                this.#changed();
            }
            if (action === "calculate") void this.calculate();
            if (action === "save") void this.save();
        };
        this.mapView.map.getContainer().addEventListener("click", event => {
            if (!this.active || this.mobileMedia.matches ||
                event.target.closest?.(".leaflet-control")) return;
            // Capture before existing Track hit targets, which deliberately do
            // not bubble their Leaflet click events to the map.
            event.stopImmediatePropagation();
            event.preventDefault();
            if (this.busy || this.points.length >= 25 ||
                this.mapView.map.dragging?.moved() || this.mapView.map.boxZoom?.moved()) return;
            const point = this.mapView.map.mouseEventToLatLng(event);
            this.points.push({ lat: point.lat, lng: point.lng });
            this.#changed();
        }, true);
        this.eventBus.on("library:source-changed", () => {
            if (this.active && this.library !== this.getLibrary() && !this.saving) this.cancel();
            this.refresh();
        });
        this.eventBus.on("library:provisional-state-changed", () => this.refresh());
        this.subscribeAvailabilityChanges(() => this.refresh());
        this.mobileMedia.addEventListener("change", () => {
            if (this.mobileMedia.matches && !this.saving) this.cancel();
            this.refresh();
        });
        this.refresh();
    }

    isBusy() { return this.active || this.busy; }

    refresh(message) {
        const library = this.getLibrary();
        const writable = !(library?.capabilities?.readOnly ?? library?.readOnly);
        const connected = Boolean(library?.rootFolder?.handle?.getFileHandle);
        const reconnectable = Boolean(this.getReconnectHandle()?.getFileHandle);
        const available = !this.mobileMedia.matches && writable && (connected || reconnectable);
        if (!this.active) this.panel.setFolders(available ? this.getFolders() : []);
        this.panel.show({ available, active: this.active, busy: this.busy,
            visible: !this.mobileMedia.matches,
            count: this.points.length, ready: Boolean(this.route),
            message: message ?? (!available
                ? "新規作成には書き込み可能なLibraryを開いてください。"
                : !connected ? "開始時に前回のLibraryへ再接続します。" : undefined) });
    }

    async start() {
        if (this.mobileMedia.matches || this.active || this.busy) return false;
        if (this.isExternalBusy()) {
            this.refresh("Track編集やLibrary更新を終了してから新規作成を開始してください。");
            return false;
        }
        let library = this.getLibrary();
        if (!library?.rootFolder?.handle?.getFileHandle &&
            this.getReconnectHandle()?.getFileHandle &&
            !(library?.capabilities?.readOnly ?? library?.readOnly)) {
            const request = ++this.requestId;
            this.busy = true;
            this.setBusy(true);
            this.refresh("前回のLibraryへ再接続中…");
            try {
                await this.prepareLibrary();
            } catch (error) {
                this.refresh(`再接続できませんでした: ${error.message}`);
                return false;
            } finally {
                this.busy = false;
                this.setBusy(false);
                this.refresh(this.panel.status.textContent);
            }
            if (request !== this.requestId || this.mobileMedia.matches) return false;
            library = this.getLibrary();
            if (!library?.rootFolder?.handle?.getFileHandle) {
                this.refresh("Libraryへ再接続できませんでした。「ライブラリを変更」からFolderを開いてください。");
                return false;
            }
        }
        if (this.mobileMedia.matches || this.active ||
            !library?.rootFolder?.handle?.getFileHandle ||
            (library.capabilities?.readOnly ?? library.readOnly)) return false;
        this.library = library;
        this.panel.setFolders(this.getFolders());
        this.active = true;
        this.points = [];
        this.route = null;
        this.layers = L.layerGroup().addTo(this.mapView.map);
        this.attribution = 'Routing: <a href="https://routing.openstreetmap.de/about.html">FOSSGIS / OSRM</a> · ' +
            '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a> · ' +
            '<a href="https://www.openstreetmap.org/fixthemap">地図を修正</a>';
        this.mapView.map.attributionControl?.addAttribution(this.attribution);
        this.wasSelectionEnabled = this.mapView.selectionInteractionEnabled;
        this.mapView.setSelectionInteractionEnabled(false);
        this.setBusy(true);
        this.panel.element.open = true;
        this.refresh("地図をクリックして通った場所を順に指定してください（最大25地点）。");
        return true;
    }

    cancel() {
        if (this.saving) return false;
        this.abort?.abort();
        this.requestId += 1;
        this.busy = false;
        this.layers?.remove();
        this.layers = null;
        if (this.active) {
            this.mapView.map.attributionControl?.removeAttribution(this.attribution);
            this.mapView.setSelectionInteractionEnabled(this.wasSelectionEnabled !== false);
            this.setBusy(false);
        }
        this.active = false;
        this.points = [];
        this.route = null;
        this.refresh();
        return true;
    }

    #changed() {
        this.route = null;
        this.#draw();
        this.refresh("経由点を変更しました。「経路を計算」で道路に沿う経路を確認してください。");
    }

    #draw() {
        this.layers.clearLayers();
        this.points.forEach((point, index) => L.circleMarker(point, {
            radius: 6, color: "#fff", fillColor: "#2563eb", fillOpacity: 1,
            interactive: false
        }).bindTooltip(String(index + 1)).addTo(this.layers));
        if (this.points.length > 1) L.polyline(this.route || this.points, {
            color: "#f97316", weight: 5, opacity: 0.9,
            dashArray: this.route ? null : "6 6", interactive: false
        }).addTo(this.layers);
    }

    async calculate() {
        if (!this.active || this.busy || this.mobileMedia.matches) return false;
        const request = ++this.requestId;
        this.abort = new AbortController();
        this.busy = true;
        this.route = null;
        this.#draw();
        this.refresh("道路経路を計算中…");
        try {
            const route = await this.routing.calculate(this.points, { signal: this.abort.signal });
            if (request !== this.requestId || this.library !== this.getLibrary()) return false;
            this.route = route;
            this.#draw();
            this.refresh("経路を確認し、Track名・走行日・保存先Folderを指定して保存してください。");
            return true;
        } catch (error) {
            if (request === this.requestId) this.refresh(`経路を計算できませんでした: ${error.message}`);
            return false;
        } finally {
            if (request === this.requestId) {
                this.busy = false;
                this.panel.show({ available: true, active: this.active, busy: false,
                    count: this.points.length, ready: Boolean(this.route),
                    message: this.panel.status.textContent });
            }
        }
    }

    async save() {
        if (!this.active || this.busy || !this.route || this.mobileMedia.matches ||
            this.library !== this.getLibrary()) return false;
        this.busy = this.saving = true;
        this.refresh("新しいGPXを保存・検証中…");
        let saved;
        try {
            saved = await this.storage.save({
                rootHandle: this.library.rootFolder.handle,
                folderPath: this.panel.folder.value,
                name: this.panel.name.value,
                rideDate: this.panel.date.value,
                points: this.route,
                isCurrent: () => this.library === this.getLibrary()
            });
            if (this.library !== this.getLibrary()) throw new Error("Library changed after save");
            await this.onCreated(saved);
            this.saving = false;
            this.cancel();
            this.refresh(`保存しました: ${saved.fileName}`);
            return true;
        } catch (error) {
            if (saved) {
                this.saving = false;
                this.cancel();
                this.refresh(`GPXは保存済みです: ${saved.fileName}。Libraryの「更新を確認」を実行してください。`);
            } else this.refresh(`保存できませんでした: ${error.message}`);
            return false;
        } finally {
            this.busy = this.saving = false;
            this.refresh(this.panel.status.textContent);
        }
    }
}
