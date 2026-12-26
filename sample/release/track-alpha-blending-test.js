import Config from "../../src/js/core/Config.js";
import App from "../../src/js/core/App.js";
import TrackStyleService from "../../src/js/services/TrackStyleService.js";

const output = document.getElementById("result");
let assertions = 0;

function assert(condition, message) {
    assertions += 1;
    if (!condition) throw new Error(message);
}

function run() {
    const service = new TrackStyleService(Config.map.trackStyle);
    const desktop = new TrackStyleService(Config.map.trackStyle, { desktop: true });
    const color = "#3366CC";

    for (const [zoomLevel, weight] of [[8, 1.5], [9, 2], [12, 3], [15, 4]]) {
        const style = service.getNormalStyle({ color, zoomLevel });
        assert(style.color === color, `normal color changed at zoom ${zoomLevel}`);
        assert(style.weight === weight, `normal weight changed at zoom ${zoomLevel}`);
        assert(style.opacity === 0.55, `normal opacity changed at zoom ${zoomLevel}`);
        const desktopStyle = desktop.getNormalStyle({ color, zoomLevel });
        assert(desktopStyle.opacity === 0.8 && desktopStyle.color === style.color &&
            desktopStyle.weight === style.weight,
        `desktop style did not preserve color and weight at zoom ${zoomLevel}`);
    }

    const selected = service.getSelectedMainStyle({ color, zoomLevel: 12 });
    assert(selected.color === color, "selected color changed");
    assert(selected.weight === 6, "selected weight changed");
    assert(selected.opacity === 1, "selected opacity is not opaque");

    const outline = service.getSelectedOutlineStyle({ color, zoomLevel: 12 });
    assert(outline.weight === 8, "outline weight changed");
    assert(outline.opacity === 0.95, "outline opacity changed");
    assert(outline.interactive === false, "outline became interactive");

    const fallback = new TrackStyleService({}).getNormalStyle({
        color,
        zoomLevel: 8
    });
    assert(fallback.opacity === 0.55, "normal fallback opacity is inconsistent");
    assert(new TrackStyleService({ lineOpacity: 0.6, desktopLineOpacity: 2 },
        { desktop: true }).getNormalStyle().opacity === 0.6,
    "invalid desktop opacity did not fall back to normal opacity");
    assert(desktop.getSelectedMainStyle({ color, zoomLevel: 12 }).opacity === 1 &&
        desktop.getSelectedOutlineStyle({ color, zoomLevel: 12 }).opacity === 0.95,
    "desktop opacity override changed selection highlight");

    const app = new App();
    app.mapView = { getZoom: () => 12 };
    const mobile = innerWidth <= 768 || matchMedia("(pointer: coarse)").matches;
    assert(app.createTrackStyle(color).opacity === (mobile ? 0.55 : 0.8),
        "app did not select the correct opacity for this device");

    output.textContent = `Pass: ${assertions} assertions`;
}

try {
    run();
} catch (error) {
    output.textContent = `Fail after ${assertions} assertions: ${error.message}`;
    throw error;
}
