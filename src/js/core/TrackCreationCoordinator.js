import TrackRouteService, { MAX_ROUTE_POINTS } from "../services/TrackRouteService.js";
import TrackCreationService from "../services/TrackCreationService.js";
import TrackCreationPanel from "../ui/TrackCreationPanel.js";

const MOBILE_QUERY = "(max-width: 768px), (max-height: 500px) and (pointer: coarse)";
const DRAG_THRESHOLD = 4;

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
        this.pointEdits = [];
        this.legTargets = new WeakMap();
        this.route = null;
        this.requestId = 0;
    }

    attach(panelContainer) {
        panelContainer.append(this.panel.element);
        this.panel.onAction = action => {
            if (action === "start") this.start();
            if (action === "cancel") this.cancel();
            if (action === "undo" && this.active && !this.busy && !this.drag && this.pointEdits.length) {
                const index = this.pointEdits.pop();
                this.points.splice(index, 1);
                this.#changed("直前に追加した地点を取り消しました。「経路を計算」で更新できます。");
            }
            if (action === "calculate") void this.calculate();
            if (action === "save") void this.save();
        };
        const map = this.mapView.map;
        const container = map.getContainer();
        container.addEventListener("mousedown", event => {
            this.ignoreDragClick = false;
            const leg = this.legTargets.get(event.target);
            if (!this.active || this.busy || !leg || event.button !== 0 ||
                this.mobileMedia.matches || event.shiftKey || event.ctrlKey ||
                event.altKey || event.metaKey) return;
            event.stopImmediatePropagation();
            event.preventDefault();
            if (this.#canAddPoint()) this.#startLegDrag(event, leg.index, container);
        }, true);
        container.addEventListener("click", event => {
            if (!this.active || this.mobileMedia.matches ||
                event.target.closest?.(".leaflet-control")) return;
            // Capture before existing Track hit targets, which deliberately do
            // not bubble their Leaflet click events to the map.
            event.stopImmediatePropagation();
            event.preventDefault();
            if (this.ignoreDragClick) {
                this.ignoreDragClick = false;
                return;
            }
            if (this.busy || this.drag || map.boxZoom?.moved()) return;
            const leg = this.legTargets.get(event.target);
            if (!leg && map.dragging?.moved()) return;
            if (leg) {
                const nearest = leg.layer.closestLayerPoint(map.mouseEventToLayerPoint(event));
                if (nearest) this.#addPoint(map.layerPointToLatLng(nearest), leg.index + 1);
            } else {
                this.#addPoint(map.mouseEventToLatLng(event));
            }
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
        this.pointEdits = [];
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
        this.refresh(`地図をクリックして通った場所を順に指定してください（最大${MAX_ROUTE_POINTS}地点）。`);
        return true;
    }

    cancel() {
        if (this.saving) return false;
        this.#stopLegDrag();
        this.ignoreDragClick = false;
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
        this.pointEdits = [];
        this.route = null;
        this.legTargets = new WeakMap();
        this.refresh();
        return true;
    }

    #canAddPoint() {
        if (this.points.length < MAX_ROUTE_POINTS) return true;
        this.refresh(`始点・終点を含め${MAX_ROUTE_POINTS}地点まで指定できます。`);
        return false;
    }

    #addPoint({ lat, lng }, index = this.points.length) {
        if (!this.#canAddPoint()) return;
        const middle = index < this.points.length;
        this.points.splice(index, 0, { lat, lng });
        this.pointEdits.push(index);
        this.#changed(middle
            ? `経由点 ${index} を追加しました。「経路を計算」でこの地点を通る経路に更新できます。`
            : "地点を追加しました。「経路を計算」で道路に沿う経路を確認してください。");
    }

    #startLegDrag(event, legIndex, container) {
        this.#stopLegDrag();
        const abort = new AbortController();
        const drag = { abort, marker: null, container };
        this.drag = drag;
        const doc = container.ownerDocument;
        const options = { capture: true, signal: abort.signal };
        const map = this.mapView.map;
        doc.addEventListener("mousemove", move => {
            if (!drag.marker && Math.hypot(move.clientX - event.clientX,
                move.clientY - event.clientY) < DRAG_THRESHOLD) return;
            const point = map.mouseEventToLatLng(move);
            if (drag.marker) drag.marker.setLatLng(point);
            else {
                container.classList.add("track-creation-dragging");
                drag.marker = L.circleMarker(point, { radius: 8, color: "#fff",
                    fillColor: "#2563eb", fillOpacity: 1, interactive: false }).addTo(this.layers);
            }
        }, options);
        doc.addEventListener("mouseup", up => {
            this.#stopLegDrag();
            if (!drag.marker) return;
            // The browser may dispatch a click on the map after a successful drop.
            this.ignoreDragClick = true;
            if (container.contains(up.target) && !up.target.closest?.(".leaflet-control")) {
                this.#addPoint(map.mouseEventToLatLng(up), legIndex + 1);
            }
        }, options);
        doc.defaultView.addEventListener("blur", () => this.#stopLegDrag(), options);
    }

    #stopLegDrag() {
        if (!this.drag) return;
        const { abort, marker, container } = this.drag;
        this.drag = null;
        abort.abort();
        if (marker) this.layers?.removeLayer(marker);
        container.classList.remove("track-creation-dragging");
    }

    #changed(message) {
        this.route = null;
        this.#draw();
        this.refresh(message);
    }

    #draw() {
        this.layers.clearLayers();
        this.legTargets = new WeakMap();
        if (this.points.length > 1) L.polyline(this.route?.points || this.points, {
            color: "#f97316", weight: 5, opacity: 0.9,
            dashArray: this.route ? null : "6 6", interactive: false
        }).addTo(this.layers);
        const legs = this.route?.legs ?? this.points.slice(1).map((point, index) =>
            [this.points[index], point]);
        legs.forEach((points, index) => {
            if (points.length < 2) return;
            const layer = L.polyline(points, { weight: 14, opacity: 0,
                className: "track-creation-leg", bubblingMouseEvents: false });
            layer.addTo(this.layers);
            const target = layer.getElement?.();
            if (target) this.legTargets.set(target, { index, layer });
        });
        this.points.forEach((point, index) => {
            const start = index === 0;
            const end = !start && index === this.points.length - 1;
            L.circleMarker(point, { radius: 6, color: "#fff", fillOpacity: 1,
                fillColor: start ? "#15803d" : end ? "#b91c1c" : "#2563eb",
                interactive: false
            }).addTo(this.layers);
        });
    }

    async calculate() {
        if (!this.active || this.busy || this.drag || this.points.length < 2 ||
            this.mobileMedia.matches) return false;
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
            this.refresh(route.legs.some(leg => leg.length > 1)
                ? "経路を確認してください。修正するにはオレンジの経路線を通りたい道へドラッグします。"
                : "経路を計算しました。この結果の線からは経由点を挿入できません。");
            return true;
        } catch (error) {
            if (request === this.requestId) this.refresh(`経路を計算できませんでした: ${error.message}`);
            return false;
        } finally {
            if (request === this.requestId) {
                this.busy = false;
                this.refresh(this.panel.status.textContent);
            }
        }
    }

    async save() {
        if (!this.active || this.busy || this.drag || !this.route || this.mobileMedia.matches ||
            this.library !== this.getLibrary()) return false;
        this.busy = this.saving = true;
        this.refresh("新しいGPXを保存・検証中…");
        let saved;
        try {
            saved = await this.storage.save({
                rootHandle: this.library.rootFolder.handle,
                folderPath: this.panel.folder.value,
                rideDate: this.panel.date.value,
                points: this.route.points,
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
