import EventBus from "../../src/js/core/EventBus.js";
import TrackTimeFilterController from
    "../../src/js/core/TrackTimeFilterController.js";

const output = document.getElementById("result");
let assertions = 0;

function assert(condition, message) {

    assertions += 1;
    if (!condition) throw new Error(message);
}

function entry(path, value) {

    return {
        relativePath: path,
        startTime: value ? new Date(value) : null,
        resolvedDate: value ? new Date(value) : null
    };
}

class DisplayStateFake {

    subscribe(listener) {

        this.listener = listener;
        return () => {};
    }
}

class MapViewFake {

    constructor(paths) {

        this.paths = paths;
        this.visibility = new Map();
        this.clearCount = 0;
    }

    getDisplayedPaths() {

        return this.paths;
    }

    setTrackTimeVisible(path, visible) {

        this.visibility.set(path, visible);
    }

    clearTrackTimeVisibility() {

        this.clearCount += 1;
    }
}

async function run() {

    const eventBus = new EventBus();
    const mapView = new MapViewFake([
        "early.gpx", "middle.gpx", "late.gpx", "unknown.gpx"
    ]);
    let builds = 0;
    const discoveryCoordinator = {
        async ensureEntries() {
            builds += 1;
            return [
                entry("early.gpx", "2026-01-01T10:00:00"),
                entry("middle.gpx", "2026-01-02T10:00:00"),
                entry("late.gpx", "2026-01-03T10:00:00"),
                entry("unknown.gpx", null)
            ];
        }
    };
    const controller = new TrackTimeFilterController({
        discoveryCoordinator,
        displayState: new DisplayStateFake(),
        eventBus,
        mapView,
        mobileMedia: { matches: false, addEventListener() {} }
    });

    controller.attach(document.body);
    assert(!controller.view.element.hidden,
        "desktop time range control is not available");
    assert(await controller.setEnabled(true) && builds === 1,
        "time range did not build the Discovery Index once");
    assert(mapView.visibility.get("early.gpx") &&
        mapView.visibility.get("middle.gpx") &&
        mapView.visibility.get("late.gpx") &&
        mapView.visibility.get("unknown.gpx") === false,
    "full time range did not hide only the unknown-date Track");

    controller.view.startInput.value = "1";
    controller.view.startInput.dispatchEvent(new Event("input"));
    controller.view.endInput.value = "1";
    controller.view.endInput.dispatchEvent(new Event("input"));
    assert(mapView.visibility.get("early.gpx") === false &&
        mapView.visibility.get("middle.gpx") === true &&
        mapView.visibility.get("late.gpx") === false,
    "time range did not restrict Track presentation to its selected day");

    await controller.setEnabled(false);
    assert(mapView.clearCount === 1,
        "disabling the time range did not restore normal Track presentation");
    eventBus.emit("library:source-changed");
    assert(mapView.clearCount === 2,
        "library change did not clear transient time presentation");
    assert(!/displayState\.set|localStorage|trailbook\.json/.test(
        await fetch("../../src/js/core/TrackTimeFilterController.js")
            .then(response => response.text())
    ), "time range filter persisted or changed display truth");
}

try {
    await run();
    output.textContent = `PASS: ${assertions} assertions`;
} catch (error) {
    output.textContent = `FAIL: ${error.stack || error}`;
    throw error;
}
