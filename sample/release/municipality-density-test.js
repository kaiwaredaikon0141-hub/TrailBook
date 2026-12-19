import Config from "../../src/js/core/Config.js";
import EventBus from "../../src/js/core/EventBus.js";
import MunicipalityDensityController, {
    municipalityDensityStyle
} from "../../src/js/core/MunicipalityDensityController.js";
import MunicipalityDensityService, {
    fetchBoundaryFile, trackBounds
} from "../../src/js/services/MunicipalityDensityService.js";
import MapView from "../../src/js/ui/MapView.js";
import TrackTimeRangeControl from "../../src/js/ui/TrackTimeRangeControl.js";

const output = document.getElementById("result");
let assertions = 0;
function assert(condition, message) {
    assertions += 1;
    if (!condition) throw new Error(message);
}
const rectangle = (west, south, east, north) =>
    [[west, south], [east, south], [east, north], [west, north], [west, south]];
const feature = (code, ...rings) => ({
    type: "Feature", properties: { code, prefecture: "試験県", name: code === "01001" ? "西市" : "東市" },
    geometry: { type: "Polygon", coordinates: rings }
});
const segments = (...lines) => lines.map(line => ({
    points: line.map(([longitude, latitude]) => ({ longitude, latitude }))
}));
const geometry = (...lines) => ({ tracks: [{ segments: segments(...lines) }], waypoints: [] });
const west = rectangle(135, 35, 135.01, 35.01);
const east = rectangle(135.01, 35, 135.02, 35.01);
const hole = rectangle(135.002, 35.002, 135.004, 35.004);
const a = feature("01001", west, hole);
const b = feature("02001", east);

function makeService() {
    const files = [];
    const service = new MunicipalityDensityService({ loadFile: async name => {
        files.push(name);
        if (name === "index.json") return { prefectures: [
            { id: "01", bounds: [135, 35, 135.01, 35.01] },
            { id: "02", bounds: [135.01, 35, 135.02, 35.01] },
            { id: "03", bounds: [139, 35, 140, 36] }
        ] };
        if (name === "01.json.gz") return { features: [a] };
        if (name === "02.json.gz") return { features: [b] };
        throw new Error("Unexpected boundary request");
    } });
    return { service, files };
}

async function until(predicate) {
    for (let i = 0; i < 250 && !predicate(); i += 1) {
        await new Promise(resolve => setTimeout(resolve, 10));
    }
    if (!predicate()) throw new Error("Timed out waiting for density overlay");
}

async function testMath() {
    const { service, files } = makeService();
    const crossing = segments([[135.0055, 35.006], [135.0145, 35.006]]);
    assert(await service.prepare([trackBounds(crossing)]) === 0 &&
        files.join(",") === "index.json,01.json.gz,02.json.gz",
    "boundary loading did not stay within crossed prefectures");
    const split = await service.measure(crossing);
    const westMeters = split.get("01001"), eastMeters = split.get("02001");
    assert(westMeters > 400 && eastMeters > 400 && Math.abs(westMeters - eastMeters) < 2,
        "crossing mileage was not split across municipalities");
    const twice = await service.measure([...crossing, ...crossing]);
    assert(Math.abs(twice.get("01001") - 2 * westMeters) < 0.01,
        "repeated trips were deduplicated rather than summed");
    assert(!service.locate(135.003, 35.003) && service.locate(135.006, 35.006).code === "01001",
        "municipality holes or interior lookup failed");
    assert((await service.measure(segments(
        [[134, 35.006], [136, 35.006]], [[135.006, 35.006]], [[135.013, 35.006]]
    ))).size === 0, "a GPS jump or disconnected segment was counted as a completed road");
    assert(municipalityDensityStyle(900).fillOpacity < municipalityDensityStyle(210000).fillOpacity &&
        !municipalityDensityStyle(900).interactive, "more mileage was not darker or blocked GPX input");
}

async function testPublishedData() {
    const root = new URL("../../src/data/municipalities/n03-2026/", location.href);
    const requested = [];
    const service = new MunicipalityDensityService({ loadFile: name => {
        requested.push(name);
        return fetchBoundaryFile(new URL(name, root));
    } });
    const manifest = await fetchBoundaryFile(new URL("index.json", root));
    assert(manifest.referenceDate === "2026-01-01" && manifest.prefectures.length === 47 &&
        new Set(manifest.prefectures.map(area => area.id)).size === 47, "national manifest was incomplete");
    const trip = segments([[135.5018, 34.6937], [135.5028, 34.6937]]);
    assert(await service.prepare([trackBounds(trip)]) === 0 &&
        (await service.measure(trip)).get("27100") > 80,
    "real bundled Osaka boundary failed to decode or classify a route");
    assert(requested.includes("27.json.gz") && !requested.includes("01.json.gz"),
        "bundled data loaded a distant prefecture");
}

async function testViewer() {
    const bus = new EventBus();
    const map = new MapView(Config, bus);
    document.getElementById("map-host").append(map.element);
    const parent = document.getElementById("tools");
    const time = new TrackTimeRangeControl();
    time.attach(parent);
    map.setBaseMap("none");
    map.initialize();
    map.map.setView([35.006, 135.01], 14);
    const { service, files } = makeService();
    const controller = new MunicipalityDensityController({ eventBus: bus, mapView: map, service });
    controller.attach(parent);
    assert(time.element.nextElementSibling === controller.element && !files.length && !controller.input.checked,
        "checkbox was misplaced or optional boundary data was fetched on startup");
    if (matchMedia("(max-width: 768px), (max-height: 500px) and (pointer: coarse)").matches) {
        assert(controller.element.hidden && controller.input.disabled &&
            getComputedStyle(controller.element).display === "none", "desktop mode leaked to mobile");
        map.map.remove();
        return;
    }
    const left = geometry([[135.005, 35.006], [135.009, 35.006]]);
    const right = geometry([[135.011, 35.006], [135.015, 35.006]]);
    map.displayGPX("left.gpx", left);
    assert(!files.length && !controller.overlay, "ordinary rendering started municipality analysis");
    controller.input.click();
    await until(() => controller.overlay);
    const codes = () => controller.overlay?.getLayers().map(layer => layer.feature.properties.code).join(",");
    assert(codes() === "01001" && !files.includes("02.json.gz") &&
        map.map.getPane("municipalityDensityPane").style.pointerEvents === "none",
    "overlay counted an undisplayed track or could intercept existing track clicks");
    const mapContainer = map.map.getContainer();
    // Leaflet detaches a closed Tooltip on its fade timer, after making it invisible.
    const tip = () => [...mapContainer.querySelectorAll(".municipality-density-tooltip")]
        .find(element => getComputedStyle(element).opacity !== "0");
    const hover = (lat, lng, options = {}) => {
        const rect = mapContainer.getBoundingClientRect();
        const point = map.map.latLngToContainerPoint([lat, lng]);
        const event = new PointerEvent("pointermove", {
            bubbles: true, cancelable: true, pointerType: "mouse",
            clientX: rect.left + point.x, clientY: rect.top + point.y, ...options
        });
        mapContainer.dispatchEvent(event);
        return event;
    };
    assert(!hover(35.006, 135.007).defaultPrevented, "hover intercepted an ordinary map event");
    await until(() => tip());
    assert(tip().textContent.includes("試験県 西市") &&
        tip().textContent.includes("累計走行距離：約 364 m") &&
        getComputedStyle(tip()).pointerEvents === "none",
    "hover did not show the active municipality and mileage, or can intercept track clicks");
    hover(35.003, 135.003);
    await until(() => !tip());
    hover(35.006, 135.007, { buttons: 1 });
    await new Promise(resolve => requestAnimationFrame(resolve));
    assert(!tip(), "dragging the map showed a municipality tooltip");
    map.displayGPX("second-left.gpx", left);
    await until(() => controller.status.textContent === "1 市町村を表示");
    hover(35.006, 135.007);
    await until(() => tip()?.textContent.includes("729 m"));
    mapContainer.dispatchEvent(new PointerEvent("pointerleave", { pointerType: "mouse" }));
    assert(!tip(), "exiting the map kept the tooltip visible");
    map.removeGPX("second-left.gpx");
    map.displayGPX("right.gpx", right);
    await until(() => codes()?.includes("02001"));
    hover(35.006, 135.013);
    await until(() => tip()?.textContent.includes("試験県 東市"));
    map.setTrackTimeVisible("left.gpx", false);
    await until(() => codes() === "02001");
    hover(35.006, 135.007);
    await new Promise(resolve => requestAnimationFrame(resolve));
    assert(!tip() && map.getDisplayedPaths().join() === "left.gpx,right.gpx",
        "density mode modified map Track visibility instead of following the time filter");
    map.clearTrackTimeVisibility();
    await until(() => codes()?.includes("01001") && codes()?.includes("02001"));
    assert(files.join(",") === "index.json,01.json.gz,02.json.gz" &&
        map.map.getZoom() === 14 && map.map.getCenter().equals([35.006, 135.01]),
    "filtering downloaded an already cached file or changed map position");
    map.removeGPX("right.gpx");
    await until(() => codes() === "01001");
    hover(35.006, 135.007);
    await until(() => tip());
    controller.input.click();
    hover(35.006, 135.007);
    await new Promise(resolve => requestAnimationFrame(resolve));
    assert(!tip() && !controller.overlay && !controller.renderer && controller.details.hidden &&
        map.hasDisplay("left.gpx"), "disabling density did not clean its overlay without touching GPX");
    controller.input.click();
    bus.emit("library:source-changed");
    await new Promise(resolve => setTimeout(resolve, 200));
    assert(!controller.input.checked && !controller.overlay,
        "switching Library retained an old density job");
    map.map.remove();
}

try {
    await testMath();
    await testPublishedData();
    await testViewer();
    output.textContent = `PASS: ${assertions} assertions`;
} catch (error) {
    output.textContent = `FAIL after ${assertions} assertions\n${error.stack}`;
    throw error;
}
