import TrackRouteService, { MAX_ROUTE_POINTS } from "../../src/js/services/TrackRouteService.js";
import TrackCreationService from "../../src/js/services/TrackCreationService.js";
import TrackCreationCoordinator from "../../src/js/core/TrackCreationCoordinator.js";
import GPXParser from "../../src/js/services/GPXParser.js";
import TrackSummaryBuilder from "../../src/js/services/TrackSummaryBuilder.js";
import EventBus from "../../src/js/core/EventBus.js";

const output = document.getElementById("result");
let assertions = 0;
function assert(value, message) { assertions++; if (!value) throw new Error(message); }
async function rejects(action, message) {
    let rejected = false;
    try { await action(); } catch { rejected = true; }
    assert(rejected, message);
}
const points = [{ lat: 35, lng: 135 }, { lat: 35.01, lng: 135.01 }];
const routeFrom = (values, legs = values.slice(1).map((point, index) =>
    [values[index], point])) => ({ points: [...values], legs });
class Directory {
    constructor() { this.files = new Map(); this.folders = new Map(); this.permission = "granted"; this.requests = 0; this.writes = 0; }
    async queryPermission() { return this.permission; }
    async requestPermission() { this.requests++; return this.permission; }
    async getDirectoryHandle(name) {
        if (!this.folders.has(name)) throw new DOMException("missing", "NotFoundError");
        return this.folders.get(name);
    }
    async getFileHandle(name, options = {}) {
        if (!this.files.has(name)) {
            if (!options.create) throw new DOMException("missing", "NotFoundError");
            let content = "";
            const owner = this;
            this.files.set(name, { name,
                async getFile() { return new File([content], name); },
                async createWritable() { return {
                    async write(value) { owner.writes++; content = value; },
                    async close() {}, async abort() {}
                }; }
            });
        }
        return this.files.get(name);
    }
}
async function testRouting() {
    let requests = 0;
    let time = 10000;
    let url, options;
    const geometry = (...coordinates) => ({ type: "LineString", coordinates });
    const start = [135, 35], via = [135.02, 35.005], end = [135.01, 35.01];
    const turn = [135.025, 35.004];
    let responseRoute = { geometry: geometry(start, end) };
    const routing = new TrackRouteService({ now: () => time,
        fetchFunction: async function (next, settings) {
            assert(this === undefined, "fetch called with a service receiver instead of browser context");
            requests++; url = next; options = settings;
            return { ok: true, json: async () => ({ code: "Ok", routes: [responseRoute] }) };
        }
    });
    assert(requests === 0, "routing constructor fetched");
    const signal = new AbortController().signal;
    const route = await routing.calculate(points, { signal });
    assert(route.points.length === 2 && route.legs[0] === route.points, "single leg route geometry");
    assert(url.startsWith("https://routing.openstreetmap.de/routed-car/") &&
        url.includes("135,35;135.01,35.01") && new URL(url).searchParams.get("steps") === "true" &&
        options.signal instanceof AbortSignal &&
        !options.signal.aborted,
    "route provider, coordinates, or cancellation contract");
    await rejects(() => routing.calculate(points), "request rate limit missing");
    assert(requests === 1, "rate rejected request fetched");
    time += 1200;
    await rejects(() => routing.calculate([{ lat: 100, lng: 0 }, points[0]]), "invalid geometry accepted");
    assert(requests === 1, "invalid route fetched");
    await rejects(() => routing.calculate(Array(MAX_ROUTE_POINTS + 1).fill(points[0])),
        "route exceeded waypoint limit");
    assert(requests === 1, "out-of-limit route fetched");
    responseRoute = { geometry: geometry(start, turn, via, end), legs: [
        { steps: [{ geometry: geometry(start, turn) }, { geometry: geometry(turn, via) }] },
        { steps: [{ geometry: geometry(via, end) }] }
    ] };
    const editedRoute = await routing.calculate([points[0], { lat: via[1], lng: via[0] }, points[1]]);
    assert(url.includes("135,35;135.02,35.005;135.01,35.01") && editedRoute.points.length === 4 &&
        editedRoute.legs.length === 2 && editedRoute.legs[0].length === 3 &&
        editedRoute.legs[0][1].lng === turn[0] && editedRoute.legs[1][0].lng === via[0],
    "ordered waypoints or per-leg road geometry lost");
    await rejects(() => new TrackRouteService({ fetchFunction: async () => ({ ok: false, status: 429 }) })
        .calculate(points), "HTTP error hidden");
    await rejects(() => new TrackRouteService({ fetchFunction: async () => ({ ok: true,
        json: async () => ({ code: "NoRoute" }) }) }).calculate(points), "no route hidden");
    const cancellation = new AbortController();
    const pending = new TrackRouteService({ fetchFunction: (_url, { signal }) =>
        new Promise((_resolve, reject) => signal.addEventListener("abort", () =>
            reject(new DOMException("cancelled", "AbortError")), { once: true })) });
    const request = pending.calculate(points, { signal: cancellation.signal });
    cancellation.abort();
    await rejects(() => request, "routing cancellation did not reach fetch");
    assert(!pending.active, "cancelled request left routing locked");
}
async function testStorage() {
    const root = new Directory();
    const folder = new Directory();
    root.folders.set("Trips", folder);
    const service = new TrackCreationService();
    const input = { rootHandle: root, folderPath: "Trips",
        rideDate: "2026-10-03", points };
    assert(root.files.size === 0 && folder.files.size === 0, "storage autostart");
    const saved = await service.save(input);
    assert(saved.path === "Trips/2026_10_03.gpx", "canonical relativePath/date filename");
    assert(root.files.size === 0 && folder.files.size === 1, "wrong destination folder");
    const file = await saved.fileHandle.getFile();
    const xml = await file.text();
    const doc = new DOMParser().parseFromString(xml, "application/xml");
    assert(!doc.querySelector("parsererror") && doc.querySelector("name").textContent === "2026_10_03",
        "automatic GPX/Track name");
    assert(doc.querySelectorAll("trkpt").length === 2 && !doc.querySelector("time"),
        "route geometry or fabricated timestamp");
    assert(doc.querySelector("desc").textContent.includes(input.rideDate), "ride date not recorded");
    const parsed = new GPXParser().parse(xml, file.name);
    const summary = new TrackSummaryBuilder().build(saved.path, file, parsed);
    assert(summary.resolvedDate?.getFullYear() === 2026 &&
        summary.resolvedDate?.getMonth() === 9 && summary.resolvedDate?.getDate() === 3 &&
        summary.startTime === null && summary.endTime === null,
    "ride date is not indexed independently of point times");
    const second = await service.save(input);
    const third = await service.save(input);
    assert(second.fileName === "2026_10_03-02.gpx" && third.fileName === "2026_10_03-03.gpx",
        "date filename collisions did not use the existing -02/-03 convention");
    assert(new DOMParser().parseFromString(await (await second.fileHandle.getFile()).text(),
        "application/xml").querySelector("trk > name").textContent === "2026_10_03-02",
    "Track name differs from its collision-resolved GPX filename");
    assert(folder.writes === 3 && await (await saved.fileHandle.getFile()).text() === xml,
        "collision changed original bytes");
    for (const folderPath of ["../Trips", "TrailBook_Backup", "Trips//bad"]) {
        await rejects(() => service.save({ ...input, folderPath }), "unsafe folder accepted");
    }
    await rejects(() => service.save({ ...input, rideDate: "2026-02-30" }), "invalid date accepted");
    await rejects(() => service.save({ ...input, isCurrent: () => false }), "stale Library wrote");
    root.permission = "denied";
    await rejects(() => service.save(input), "denied permission wrote");
    assert(folder.writes === 3 && root.requests === 1, "permission failure wrote or auto-requested permission");
    root.permission = "granted";
    const brokenFolder = new Directory(); root.folders.set("Broken", brokenFolder);
    const create = brokenFolder.getFileHandle.bind(brokenFolder);
    brokenFolder.getFileHandle = async (...args) => {
        const handle = await create(...args);
        handle.createWritable = async () => ({ async write() { throw new Error("disk full"); },
            async close() {}, async abort() {} });
        return handle;
    };
    await rejects(() => service.save({ ...input, folderPath: "Broken" }), "storage failure reported success");
}
async function testWorkflow() {
    const previousL = globalThis.L;
    const rendered = [];
    globalThis.L = {
        layerGroup: () => ({ addTo() { return this; }, clearLayers() {}, remove() {} }),
        circleMarker: () => ({ bindTooltip() { return this; }, addTo() {} }),
        polyline: values => ({ addTo() { rendered.push(values); } })
    };
    try {
        let library = { rootFolder: { handle: new Directory() } };
        const media = new EventTarget(); media.matches = false;
        const bus = new EventBus();
        let fetches = 0, writes = 0, updates = 0;
        const container = document.createElement("div");
        const track = document.createElement("div");
        container.append(track);
        let trackClicks = 0;
        track.addEventListener("click", () => { trackClicks++; });
        const click = event => {
            const input = new MouseEvent("click", { bubbles: true, cancelable: true });
            input.latlng = event.latlng;
            track.dispatchEvent(input);
        };
        const mapView = { map: { getContainer: () => container,
                mouseEventToLatLng: event => event.latlng },
            selectionInteractionEnabled: true,
            setSelectionInteractionEnabled(value) { this.selectionInteractionEnabled = value; } };
        const controller = new TrackCreationCoordinator({ mapView, eventBus: bus,
            getLibrary: () => library, getFolders: () => [{ path: "Trips", label: "Trips" }],
            mobileMedia: media, routing: { async calculate(values) { fetches++; return routeFrom(values); } },
            storage: { async save(input) { writes++; assert(input.folderPath === "Trips", "UI folder lost");
                assert(Array.isArray(input.points) && input.points.length === 2, "GPX geometry changed");
                return { fileName: "new.gpx" }; } }, onCreated: async () => { updates++; } });
        controller.attach(document.body);
        assert(!controller.panel.element.querySelector(".creation-name"),
            "new Track still requires a manual filename");
        controller.panel.date.value = "2026-10-03";
        controller.panel.date.dispatchEvent(new Event("input"));
        assert(controller.panel.fileName.textContent === "2026_10_03.gpx",
            "ride date did not update the automatic filename preview");
        assert(fetches === 0 && writes === 0, "workflow startup side effects");
        assert(await controller.start() && !mapView.selectionInteractionEnabled, "creation mode did not lock selection");
        click({ latlng: points[0] }); click({ latlng: points[1] });
        assert(fetches === 0 && rendered.length > 0 && trackClicks === 0,
            "map clicks fetched, failed to preview, or leaked to existing Track selection");
        assert(await controller.calculate() && fetches === 1, "explicit routing failed");
        controller.panel.onAction("undo");
        assert(!controller.route && !await controller.save() && writes === 0,
            "stale route saved after waypoint edit");
        click({ latlng: points[1] });
        await controller.calculate();
        assert(await controller.save() && writes === 1 && updates === 1 && !controller.active &&
            mapView.selectionInteractionEnabled, "save did not update Library/exit mode");
        media.matches = true; media.dispatchEvent(new Event("change"));
        assert(!await controller.start() && !await controller.calculate() && controller.panel.element.hidden,
            "mobile creation/routing was not blocked");
        media.matches = false; media.dispatchEvent(new Event("change"));
        await controller.start();
        library = { rootFolder: { handle: new Directory() } };
        bus.emit("library:source-changed");
        assert(!controller.active, "Library switch did not discard draft");
        let resolve;
        controller.routing = { calculate: () => new Promise(done => { resolve = done; }) };
        await controller.start(); click({ latlng: points[0] }); click({ latlng: points[1] });
        const pending = controller.calculate();
        controller.cancel();
        resolve(routeFrom(points));
        assert(!await pending && !controller.route && !controller.active,
            "stale async route completion revived a cancelled draft");
        controller.panel.element.remove();
    } finally { globalThis.L = previousL; }
}
async function testRealMap() {
    const element = document.createElement("div");
    element.style.cssText = "width:500px;height:400px";
    document.body.append(element);
    const map = L.map(element, { zoomControl: false }).setView([35, 135], 12);
    const overlay = L.polyline([[35, 135], [35.01, 135.01]], {
        bubblingMouseEvents: false
    }).addTo(map);
    let selected = 0;
    const queries = [];
    const bend = { lat: 35.03, lng: 135.005 };
    let saved;
    overlay.on("click", () => { selected++; });
    const library = { rootFolder: { handle: new Directory() } };
    const controller = new TrackCreationCoordinator({ mapView: { map,
        selectionInteractionEnabled: true, setSelectionInteractionEnabled() {} },
        eventBus: new EventBus(), getLibrary: () => library,
        getFolders: () => [{ path: "", label: "Library直下" }],
        onCreated: async result => { saved = result; },
        mobileMedia: { matches: false, addEventListener() {} },
        routing: { async calculate(values) {
            queries.push([...values]);
            return values.length === 2 ? routeFrom([values[0], bend, values[1]],
                [[values[0], bend, values[1]]]) : routeFrom(values);
        } } });
    controller.attach(document.body);
    await controller.start();
    const rect = element.getBoundingClientRect();
    const mouse = (type, point, target, buttons = type === "mousedown" || type === "mousemove" ? 1 : 0) => {
        const pixel = map.latLngToContainerPoint(point);
        (target || document.elementFromPoint(rect.left + pixel.x, rect.top + pixel.y))
            .dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true,
                buttons, clientX: rect.left + pixel.x, clientY: rect.top + pixel.y }));
    };
    const legPaths = () => element.querySelectorAll(".track-creation-leg");
    const close = (actual, expected) => map.distance(actual, expected) < 30;
    for (const point of points) mouse("click", point, overlay.getElement());
    assert(controller.points.length === 2 && selected === 0,
        "real Leaflet Track hit target blocked route waypoints or changed selection");
    assert(await controller.calculate() && map.hasLayer(overlay) && controller.mapView.map === map,
        "route creation replaced the Map or GPX overlay");
    assert(legPaths().length === 1, "calculated route did not expose an editable leg");
    const viewCenter = map.getCenter();
    const [start, end] = controller.points;
    const drop = { lat: 34.98, lng: 135.006 };
    mouse("mousedown", bend);
    mouse("mousemove", drop);
    assert(element.classList.contains("track-creation-dragging") && controller.points.length === 2,
        "dragging the actual road did not start an insertion preview");
    mouse("mouseup", drop);
    mouse("click", drop, element); // Browsers can emit a click at the map after dragging.
    assert(controller.points.length === 3 && controller.points[0] === start &&
        controller.points[2] === end && close(controller.points[1], drop),
        "route drop changed its endpoints, placed the waypoint incorrectly, or added it twice");
    assert(viewCenter.equals(map.getCenter()) && !element.classList.contains("track-creation-dragging") &&
        queries.length === 1 && !controller.route && controller.panel.buttons.get("save").disabled,
    "drag moved the map, routed implicitly, or left the old route savable");
    const firstVia = controller.points[1];
    assert(await controller.calculate() && queries[1][1] === firstVia && legPaths().length === 2,
        "recalculation did not route through the inserted waypoint in order");
    const secondLegPoint = { lat: (firstVia.lat + end.lat) / 2, lng: (firstVia.lng + end.lng) / 2 };
    mouse("mousedown", secondLegPoint, legPaths()[1]);
    mouse("mouseup", secondLegPoint, legPaths()[1]);
    mouse("click", secondLegPoint, legPaths()[1]);
    assert(controller.points.length === 4 && controller.points[1] === firstVia &&
        close(controller.points[2], secondLegPoint) && controller.points[3] === end && queries.length === 2,
    "click on a later leg did not insert in that leg, or implicitly recalculated");
    controller.panel.buttons.get("undo").click();
    assert(controller.points.length === 3 && controller.points[1] === firstVia &&
        controller.points[2] === end, "undo removed the destination or an earlier waypoint");
    mouse("mousedown", secondLegPoint, legPaths()[1]);
    mouse("mousemove", drop);
    const group = controller.layers;
    controller.cancel();
    mouse("mouseup", drop, element);
    assert(!map.hasLayer(group) && map.hasLayer(overlay) && !controller.points.length &&
        !element.classList.contains("track-creation-dragging"),
    "cancel removed existing Track or leaked drag listeners or draft");

    await controller.start();
    for (const point of points) mouse("click", point, overlay.getElement());
    await controller.calculate();
    mouse("mousedown", bend);
    mouse("mousemove", drop);
    mouse("mouseup", drop);
    const savedVia = controller.points[1];
    controller.panel.date.value = "2026-10-03";
    assert(await controller.calculate() && await controller.save(), "edited route could not be saved");
    const xml = await (await saved.fileHandle.getFile()).text();
    const gpxPoints = new DOMParser().parseFromString(xml, "application/xml").querySelectorAll("trkpt");
    assert(gpxPoints.length === 3 &&
        close({ lat: +gpxPoints[1].getAttribute("lat"), lng: +gpxPoints[1].getAttribute("lon") }, savedVia),
    "saved GPX did not include the inserted via point");
    controller.panel.element.remove();
    map.remove(); element.remove();
}

async function testRestoredLibraryAvailability() {
    const element = document.createElement("div");
    element.style.cssText = "width:500px;height:400px";
    document.body.append(element);
    const map = L.map(element).setView([35, 135], 12);
    let library = null, savedHandle = null, notify, reconnects = 0;
    const realHandle = new Directory();
    const controller = new TrackCreationCoordinator({
        mapView: { map, setSelectionInteractionEnabled() {} }, eventBus: new EventBus(),
        getLibrary: () => library, getFolders: () => [{ path: "", label: "Library直下" }],
        onCreated: async () => {}, mobileMedia: { matches: false, addEventListener() {} },
        getReconnectHandle: () => savedHandle,
        subscribeAvailabilityChanges: callback => { notify = callback; },
        prepareLibrary: async () => { reconnects++; library = { rootFolder: { handle: realHandle } }; }
    });
    controller.attach(document.body);
    assert(!controller.panel.element.hidden && controller.panel.buttons.get("start").disabled,
        "PC new Track entry disappeared before Library reconnection");
    assert(reconnects === 0 && realHandle.requests === 0,
        "startup reconnected or prompted without a user action");
    savedHandle = realHandle;
    notify();
    assert(!controller.panel.buttons.get("start").disabled,
        "persisted handle hydration did not update creation availability");
    assert(await controller.start() && reconnects === 1 && controller.library === library,
        "explicit Start did not reconnect the restored Library before drawing");
    controller.cancel();
    library = { rootFolder: { handle: realHandle }, readOnly: true };
    controller.refresh();
    assert(!controller.panel.element.hidden && controller.panel.buttons.get("start").disabled &&
        !await controller.start(), "read-only Library bypassed the creation guard");
    library = null;
    controller.prepareLibrary = async () => false;
    assert(!await controller.start() && !controller.active && !controller.busy,
        "failed reconnection started a cached-only editing session");
    assert(!controller.panel.buttons.get("start").disabled,
        "failed reconnection left Start permanently disabled");
    controller.panel.element.remove();
    map.remove(); element.remove();
}

try {
    await testRouting(); await testStorage(); await testWorkflow();
    await testRealMap();
    await testRestoredLibraryAvailability();
    output.textContent = `PASS: ${assertions} assertions`;
} catch (error) {
    output.textContent = `FAIL after ${assertions} assertions\n${error.stack}`;
    throw error;
}
