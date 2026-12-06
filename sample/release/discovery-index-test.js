import Config from "../../src/js/core/Config.js";
import TrackDiscoveryEntry, {
    DATE_SOURCES
} from "../../src/js/models/TrackDiscoveryEntry.js";
import GeometryCacheRepository from "../../src/js/services/GeometryCacheRepository.js";
import GPXGeometryLoader from "../../src/js/services/GPXGeometryLoader.js";
import GPXParser from "../../src/js/services/GPXParser.js";
import LibraryDiscoveryIndexService from "../../src/js/services/LibraryDiscoveryIndexService.js";
import TrackSummaryBuilder, {
    resolveTrackDisplayDate
} from "../../src/js/services/TrackSummaryBuilder.js";

const output = document.getElementById("result");
let assertions = 0;

function assert(condition, message) {
    assertions += 1;
    if (!condition) throw new Error(message);
}

class MemoryAdapter {
    constructor() {
        this.values = new Map();
        this.failRead = false;
        this.failWrite = false;
    }

    async get(key) {
        if (this.failRead) throw new Error("read failed");
        return this.values.get(key) || null;
    }

    async set(key, value) {
        if (this.failWrite) throw new Error("write failed");
        this.values.set(key, structuredClone(value));
    }

    async delete(key) {
        this.values.delete(key);
    }
}

function file(name, { size = 100, lastModified = Date.UTC(2026, 7, 3) } = {}) {
    return { name, size, lastModified, async text() { return "<gpx />"; } };
}

function handle(sourceFile) {
    return {
        kind: "file",
        name: sourceFile.name,
        async getFile() { return sourceFile; }
    };
}

function sourceResolver(initialEntries = []) {
    const sources = new Map();
    const resolver = {
        replace(entries) {
            sources.clear();
            entries.forEach(({ path, relativePath = path, fileHandle }) =>
                sources.set(relativePath, fileHandle));
        },
        bind(path, fileHandle) { sources.set(path, fileHandle); },
        resolve(path) {
            const actualFileHandle = sources.get(path);

            return actualFileHandle
                ? { status: "ready", relativePath: path, actualFileHandle }
                : { status: "unavailable", relativePath: path, reason: "missing" };
        }
    };

    resolver.replace(initialEntries);
    return resolver;
}

function point(latitude, longitude, { time = null, elevation = null } = {}) {
    return { latitude, longitude, time, elevation };
}

function parsed({ metadataName = "Metadata Name", metadataTime = null } = {}) {
    return {
        metadata: { name: metadataName, time: metadataTime },
        tracks: [{
            name: "Morning Ride",
            segments: [{
                points: [
                    point(0, 0, {
                        time: "2026-08-02T01:00:00Z",
                        elevation: 10
                    }),
                    point(0, 1, {
                        time: "2026-08-02T02:00:00Z",
                        elevation: 30
                    })
                ]
            }, {
                points: [point(10, 10, {
                    time: "2026-08-02T00:30:00Z",
                    elevation: 20
                })]
            }]
        }, {
            name: "Morning Ride",
            segments: [{ points: [point(20, 20)] }]
        }],
        waypoints: [],
        warnings: []
    };
}

function testSummaryBuilder() {
    const builder = new TrackSummaryBuilder();
    const sourceFile = file("ride_20260804.gpx", {
        size: 4321,
        lastModified: Date.UTC(2026, 7, 3, 12)
    });
    const result = parsed({ metadataTime: "2026-08-01T23:00:00Z" });
    const summary = builder.build("deep/ride_20260804.gpx", sourceFile, result);

    assert(summary instanceof TrackDiscoveryEntry, "summary model missing");
    assert(Object.isFrozen(summary), "summary is mutable");
    assert(Object.isFrozen(summary.trackNames), "trackNames are mutable");
    assert(summary.relativePath === "deep/ride_20260804.gpx", "relativePath");
    assert(summary.folderPath === "deep", "folderPath");
    assert(summary.originalFileName === sourceFile.name, "originalFileName");
    assert(summary.displayName === "Metadata Name", "metadata displayName");
    assert(summary.trackNames.length === 1 && summary.trackNames[0] === "Morning Ride",
        "track name dedupe");
    assert(summary.dateSource === DATE_SOURCES.METADATA, "metadata date priority");
    assert(summary.resolvedDate.toISOString() === "2026-08-01T23:00:00.000Z",
        "metadata date value");
    assert(summary.pointCount === 4, "point count");
    assert(summary.startTime.toISOString() === "2026-08-02T00:30:00.000Z",
        "start time");
    assert(summary.endTime.toISOString() === "2026-08-02T02:00:00.000Z",
        "end time");
    assert(summary.duration === 5400000, "duration");
    assert(summary.distance > 111000 && summary.distance < 111300,
        "Segment distance or boundary calculation");
    assert(summary.elevationMin === 10 && summary.elevationMax === 30,
        "elevation range");
    assert(summary.fileSize === 4321, "fileSize");
    assert(summary.lastModified === sourceFile.lastModified, "lastModified");
    assert(summary.metadataComplete,
        "parsed GPX summary was not marked metadata-complete");

    const pointDate = builder.build(
        "point.gpx",
        file("point.gpx"),
        parsed({ metadataTime: "invalid" })
    );
    assert(pointDate.dateSource === DATE_SOURCES.TRACK_POINT,
        "TrackPoint fallback missing");
    assert(pointDate.resolvedDate.toISOString() === "2026-08-02T01:00:00.000Z",
        "first valid TrackPoint document order changed");

    const invalidCalendarMetadata = builder.build(
        "invalid-calendar.gpx",
        file("invalid-calendar.gpx"),
        parsed({ metadataTime: "2026-02-31T00:00:00Z" })
    );
    assert(invalidCalendarMetadata.dateSource === DATE_SOURCES.TRACK_POINT,
        "invalid metadata calendar date accepted");

    const noTracks = { metadata: { name: null, time: null }, tracks: [], waypoints: [] };
    const modified = builder.build("modified.gpx", file("modified.gpx"), noTracks);
    assert(modified.dateSource === DATE_SOURCES.FILE_MODIFIED,
        "File.lastModified fallback missing");
    assert(modified.displayName === "modified.gpx", "filename display fallback");
    assert(modified.duration === null && modified.startTime === null,
        "missing time did not remain null");
    assert(modified.elevationMin === null && modified.elevationMax === null,
        "missing elevation did not remain null");
    assert(modified.metadataComplete,
        "parsed empty GPX was not marked metadata-complete");

    const unavailable = builder.build(
        "unavailable.gpx",
        { name: "unavailable.gpx" },
        null
    );
    assert(!unavailable.metadataComplete,
        "unparsed fallback was incorrectly marked metadata-complete");

    const brokenNames = parsed({ metadataName: "���" });
    brokenNames.tracks.forEach(track => { track.name = "Broken � name"; });
    const brokenNameSummary = builder.build(
        "msx/2022-01-02_12-39_Sun_reduce.gpx",
        file("2022-01-02_12-39_Sun_reduce.gpx"),
        brokenNames
    );
    assert(
        brokenNameSummary.displayName === "2022-01-02_12-39_Sun_reduce.gpx",
        "replacement character name outranked relative filename"
    );
    assert(brokenNameSummary.trackNames.length === 0,
        "broken Track name entered Discovery Index");

    const mixedNames = parsed({ metadataName: "Invalid � metadata" });
    mixedNames.tracks[0].name = "���";
    mixedNames.tracks[1].name = "正常なTrack";
    const mixedNameSummary = builder.build(
        "mixed.gpx",
        file("mixed.gpx"),
        mixedNames
    );
    assert(mixedNameSummary.displayName === "正常なTrack",
        "valid Track name did not outrank filename fallback");
    assert(mixedNameSummary.trackNames.length === 1 &&
        mixedNameSummary.trackNames[0] === "正常なTrack",
        "invalid and valid Track names were not separated");

    const filename = builder.build(
        "ride_20260804.gpx",
        file("ride_20260804.gpx", { lastModified: Number.NaN }),
        noTracks
    );
    assert(filename.dateSource === DATE_SOURCES.FILE_NAME, "filename fallback missing");
    assert(filename.resolvedDate.getFullYear() === 2026 &&
        filename.resolvedDate.getMonth() === 7 &&
        filename.resolvedDate.getDate() === 4, "filename date value");

    const historicalNames = new Map([
        ["2026_09_05.gpx", "2026-09-05"],
        ["2022_11_17-11_trip.gpx", "2022-11-17"],
        ["2022_11_25-11_trip.gpx", "2022-11-25"],
        ["2022_12_04-02_trip.gpx", "2022-12-04"],
        ["2022_12_04-03_trip.gpx", "2022-12-04"],
        ["2022_12_04-04_trip.gpx", "2022-12-04"],
        ["2022_12_04-05_trip.gpx", "2022-12-04"],
        ["2022_12_04-06_trip.gpx", "2022-12-04"]
    ]);

    historicalNames.forEach((expected, name) => {
        const historical = builder.build(name, file(name), noTracks);
        const localDate = [
            historical.resolvedDate.getFullYear(),
            String(historical.resolvedDate.getMonth() + 1).padStart(2, "0"),
            String(historical.resolvedDate.getDate()).padStart(2, "0")
        ].join("-");

        assert(historical.dateSource === DATE_SOURCES.FILE_NAME &&
            localDate === expected,
        `historical filename date resolution failed: ${name} -> ${localDate}`);
    });

    const parsedHistorical = builder.build(
        "2022_12_04-06_trip.gpx",
        file("2022_12_04-06_trip.gpx"),
        {
            metadata: { name: null, time: null },
            tracks: [{ segments: [{ points: [{
                latitude: 35,
                longitude: 135,
                time: "2022-12-06T06:00:00Z"
            }] }] }],
            waypoints: []
        }
    );
    assert(parsedHistorical.dateSource === DATE_SOURCES.TRACK_POINT &&
        parsedHistorical.resolvedDate.toISOString() ===
            "2022-12-06T06:00:00.000Z",
    "parsed Track start did not supersede the filename-derived date");

    const invalidFilename = builder.build(
        "ride_20260231.gpx",
        file("ride_20260231.gpx", { lastModified: Number.NaN }),
        noTracks
    );
    assert(invalidFilename.dateSource === DATE_SOURCES.UNKNOWN,
        "invalid filename date accepted");
    assert(invalidFilename.resolvedDate === null, "Unknown Date has a value");

    const restored = TrackDiscoveryEntry.fromRecord(summary.toRecord());
    assert(restored?.resolvedDate instanceof Date, "cache record date not restored");
    assert(restored?.distance === summary.distance, "cache record metric changed");
    assert(TrackDiscoveryEntry.fromRecord({}) === null, "invalid cache summary accepted");
}

async function testSharedLoaderAndCache() {
    const adapter = new MemoryAdapter();
    const repository = new GeometryCacheRepository(Config.geometryCache, { adapter });
    const sourceFile = file("shared.gpx");
    let parseCalls = 0;
    let textCalls = 0;
    let decodeCalls = 0;
    sourceFile.text = async () => { textCalls += 1; return "<gpx />"; };
    const fileLoader = {
        getFile(fileHandle) { return fileHandle.getFile(); },
        async decode(fileValue) {
            decodeCalls += 1;
            return fileValue.text();
        }
    };
    const parser = {
        parse() { parseCalls += 1; return parsed({ metadataTime: null }); }
    };
    const loader = new GPXGeometryLoader({ parser, repository, fileLoader });
    loader.setLibraryNamespace("discovery-library");

    const resultPromise = loader.load("folder/shared.gpx", handle(sourceFile));
    const summaryPromise = loader.loadSummary("folder/shared.gpx", handle(sourceFile));
    const [result, summary] = await Promise.all([resultPromise, summaryPromise]);

    assert(result.tracks.length === 2, "display result missing");
    assert(summary.relativePath === "folder/shared.gpx", "summary missing");
    assert(parseCalls === 1 && textCalls === 1, "display/index duplicate parse");
    assert(decodeCalls === 1, "shared loader bypassed GPX decode path");
    assert(loader.getStats().deduplicated === 1, "shared inflight not recorded");
    assert(adapter.values.size === 1, "cache write duplicated");

    const stored = [...adapter.values.values()][0];
    assert(stored.cacheSchemaVersion === 4, "discovery cache schema");
    assert(stored.geometry.tracks[0].segments[0].points[0].time ===
        Date.parse("2026-08-02T01:00:00Z"),
    "drawing cache omitted Track Point time");
    assert(stored.textDecoderSchemaVersion === 1,
        "discovery cache decoder schema");
    assert(stored.summary.pointCount === 4, "compact summary not cached");
    assert(!JSON.stringify(stored).includes("<gpx"), "GPX XML cached");
    assert(!JSON.stringify(stored).includes("leaflet"), "Leaflet state cached");

    const warmParser = { parse() { throw new Error("warm cache parsed XML"); } };
    const warmLoader = new GPXGeometryLoader({ parser: warmParser, repository });
    warmLoader.setLibraryNamespace("discovery-library");
    const warmSummary = await warmLoader.loadSummary(
        "folder/shared.gpx",
        handle(sourceFile)
    );
    assert(warmSummary.pointCount === 4, "warm summary cache miss");
    assert(warmLoader.getStats().hits === 1, "warm cache hit not counted");

    const key = JSON.stringify(["discovery-library", "folder/shared.gpx"]);
    adapter.values.get(key).summary = { broken: true };
    const reparsed = await loader.loadSummary("folder/shared.gpx", handle(sourceFile));
    assert(reparsed.pointCount === 4, "corrupt summary did not fallback");
    assert(parseCalls === 2, "corrupt summary did not reparse exactly once");

    await loader.loadSummary("folder/other.gpx", handle(sourceFile));
    const otherKey = JSON.stringify(["discovery-library", "folder/other.gpx"]);
    adapter.values.get(key).summary.displayName = "Broken � name";
    adapter.values.get(key).summary.trackNames = ["���"];
    let brokenNameParses = 0;
    const brokenNameResult = parsed({ metadataName: "���" });
    brokenNameResult.tracks.forEach(track => { track.name = "���"; });
    const brokenNameLoader = new GPXGeometryLoader({
        parser: {
            parse() {
                brokenNameParses += 1;
                return brokenNameResult;
            }
        },
        repository,
        fileLoader
    });
    brokenNameLoader.setLibraryNamespace("discovery-library");
    const repairedName = await brokenNameLoader.loadSummary(
        "folder/shared.gpx",
        handle(sourceFile)
    );
    assert(repairedName.displayName === "shared.gpx",
        "broken cached name did not fallback to filename");
    assert(brokenNameParses === 1,
        "broken cached name did not reparse exactly once");
    assert(adapter.values.has(otherKey),
        "unrelated cache entry was cleared");
    assert(adapter.values.get(key).summary.displayName === "shared.gpx",
        "repaired summary was not cached");

    adapter.failRead = true;
    const fallback = await loader.loadSummary("read-failure.gpx", handle(sourceFile));
    adapter.failRead = false;
    assert(fallback.relativePath === "read-failure.gpx", "read failure stopped fallback");

    adapter.failWrite = true;
    const quota = await loader.loadSummary("quota.gpx", handle(sourceFile));
    adapter.failWrite = false;
    assert(quota.pointCount === 4, "quota failure stopped summary");
    assert(loader.getStats().writeFailures === 1, "quota failure not counted");
}

async function testLazyIndex() {
    const builder = new TrackSummaryBuilder();
    let loadCalls = 0;
    let namespace = null;
    let active = 0;
    let maxActive = 0;
    const loader = {
        setLibraryNamespace(value) { namespace = value; },
        async loadSummary(path, fileHandle) {
            loadCalls += 1;
            active += 1;
            maxActive = Math.max(maxActive, active);
            await Promise.resolve();
            active -= 1;
            if (path === "broken.gpx") throw new Error("broken GPX");
            return builder.build(path, await fileHandle.getFile(), parsed());
        }
    };
    const sources = [
        { path: "b.gpx", fileHandle: handle(file("b.gpx")) },
        { path: "a.gpx", fileHandle: handle(file("a.gpx")) },
        { path: "a.gpx", fileHandle: handle(file("duplicate.gpx")) },
        { path: "broken.gpx", fileHandle: handle(file("broken.gpx")) }
    ];
    const resolver = sourceResolver(sources);
    const index = new LibraryDiscoveryIndexService({
        loader, concurrency: 2, sourceResolver: resolver
    });

    index.setLibrary({ namespace: "lazy", fileEntries: sources, generation: 4 });
    assert(index.getStatus() === "idle", "index did not remain lazy");
    assert(loadCalls === 0 && index.getEntries().length === 0,
        "setLibrary started index build");
    assert(namespace === "lazy", "Library namespace not applied");

    const progress = [];
    const firstBuild = index.build({
        onProgress: value => progress.push(value),
        isCurrent: generation => generation === 4
    });
    const duplicateBuild = index.build();
    assert(firstBuild === duplicateBuild, "duplicate build did not share promise");
    const entries = await firstBuild;

    assert(index.getStatus() === "ready", "index did not become ready");
    assert(entries.length === 3, "one entry per unique GPX not enforced");
    assert(entries.map(entry => entry.relativePath).join(",") ===
        "a.gpx,b.gpx,broken.gpx", "index path order unstable");
    assert(index.getEntry("broken.gpx").status === "error",
        "invalid GPX fallback entry missing");
    assert(index.getFailures().size === 1, "partial failure not recorded");
    assert(progress.at(-1).completed === 3, "progress did not complete");
    assert(maxActive <= 2, "index concurrency exceeded limit");
    assert(loadCalls === 3, "duplicate path was loaded");

    await index.build();
    assert(loadCalls === 3, "ready index rebuilt unexpectedly");
}

async function testGenerationGuard() {
    const builder = new TrackSummaryBuilder();
    const releases = [];
    const loader = {
        setLibraryNamespace() {},
        loadSummary(path, fileHandle) {
            return new Promise(resolve => releases.push(async () => {
                resolve(builder.build(path, await fileHandle.getFile(), parsed()));
            }));
        }
    };
    const resolver = sourceResolver();
    const index = new LibraryDiscoveryIndexService({
        loader, sourceResolver: resolver
    });

    const oldEntries = [
        { path: "old.gpx", fileHandle: handle(file("old.gpx")) }
    ];
    resolver.replace(oldEntries);
    index.setLibrary({
        namespace: "old",
        generation: 1,
        fileEntries: oldEntries
    });
    const oldBuild = index.build({ isCurrent: generation => generation === 1 });
    const newEntries = [
        { path: "new.gpx", fileHandle: handle(file("new.gpx")) }
    ];
    resolver.replace(newEntries);
    index.setLibrary({
        namespace: "new",
        generation: 2,
        fileEntries: newEntries
    });
    await releases.shift()();
    await oldBuild;
    assert(index.getEntry("old.gpx") === null, "stale Library result applied");
    assert(index.getStatus() === "idle", "new Library status changed by stale build");

    const newBuild = index.build({ isCurrent: generation => generation === 2 });
    await releases.shift()();
    await newBuild;
    assert(index.getEntry("new.gpx") !== null, "new Library result missing");
}

async function testLargeWarmIndexContract() {
    const builder = new TrackSummaryBuilder();
    const cachedResult = parsed({ metadataTime: "2026-08-01T00:00:00Z" });
    let calls = 0;
    const loader = {
        setLibraryNamespace() {},
        async loadSummary(path, fileHandle) {
            calls += 1;
            return builder.build(path, await fileHandle.getFile(), cachedResult);
        }
    };
    const fileEntries = Array.from({ length: 806 }, (_, itemIndex) => {
        const name = `track-${String(itemIndex).padStart(4, "0")}.gpx`;
        return { path: `bulk/${name}`, fileHandle: handle(file(name)) };
    });
    const index = new LibraryDiscoveryIndexService({
        loader,
        concurrency: 2,
        sourceResolver: sourceResolver(fileEntries)
    });

    index.setLibrary({
        namespace: "warm-806",
        generation: 1,
        fileEntries
    });
    assert(calls === 0, "806 entry configuration was not lazy");
    const entries = await index.build();
    assert(entries.length === 806, "806 entry index incomplete");
    assert(calls === 806, "806 entry index duplicated or skipped load");
    assert(new Set(entries.map(entry => entry.relativePath)).size === 806,
        "806 entry index contains duplicate paths");
}

async function testPartialWarmIndexContract() {
    const builder = new TrackSummaryBuilder();
    const fileEntries = ["cached.gpx", "added.gpx"].map(path => ({
        path,
        fileHandle: handle(file(path))
    }));
    const cached = builder.build(
        "cached.gpx",
        file("cached.gpx"),
        parsed({ metadataTime: "2026-08-01T00:00:00Z" })
    );
    const stale = builder.build(
        "removed.gpx",
        file("removed.gpx"),
        parsed({ metadataTime: "2020-01-01T00:00:00Z" })
    );
    let calls = 0;
    const index = new LibraryDiscoveryIndexService({
        loader: {
            setLibraryNamespace() {},
            async loadSummary(path, fileHandle) {
                calls += 1;
                return builder.build(path, await fileHandle.getFile(), parsed());
            }
        },
        sourceResolver: sourceResolver(fileEntries)
    });

    index.setLibrary({
        namespace: "partial-warm",
        generation: 1,
        fileEntries,
        cachedEntries: [cached, stale]
    });
    assert(index.getStatus() === "idle",
        "partial warm index was incorrectly treated as complete");
    const entries = await index.build();
    assert(calls === 1, "partial warm index did not load only the added Track");
    assert(entries.map(entry => entry.relativePath).join(",") ===
        "added.gpx,cached.gpx",
    "partial warm index retained a removed Track or omitted an added Track");
}

function testLazyOrderingMetadata() {
    let loads = 0;
    const index = new LibraryDiscoveryIndexService({
        loader: {
            setLibraryNamespace() {},
            async loadSummary() { loads += 1; return null; }
        }
    });
    const fileEntries = [
        "trips/2022_12_04.gpx",
        "trips/2022_12_06.gpx",
        "trips/2022_12_05.gpx",
        "trips/undated.gpx"
    ].map(path => ({
        path,
        fileHandle: { name: path.split("/").pop() }
    }));

    index.setLibrary({
        namespace: "ordering-fallback",
        generation: 1,
        fileEntries
    });
    const entries = index.getOrderingEntries();

    assert(loads === 0 && index.getStatus() === "idle",
        "ordering metadata eagerly loaded GPX content");
    assert(entries.length === 4,
        "ordering metadata omitted a canonical relativePath");
    assert(entries.find(entry =>
        entry.relativePath.endsWith("2022_12_06.gpx")
    )?.dateSource === DATE_SOURCES.FILE_NAME,
    "ordering metadata did not reuse the filename date resolver");
    assert(entries.find(entry =>
        entry.relativePath.endsWith("undated.gpx")
    )?.resolvedDate === null,
    "undated ordering fallback invented a date");
}

async function testTargetedEntryReplacement() {
    const releases = [];
    const loader = {
        setLibraryNamespace() {},
        loadSummary(path, fileHandle) {
            return new Promise(resolve => releases.push(() => resolve({
                relativePath: path,
                displayName: fileHandle.marker,
                resolvedDate: null
            })));
        }
    };
    const oldHandle = { kind: "file", marker: "old", async getFile() {} };
    const newHandle = { kind: "file", marker: "edited", async getFile() {} };
    const resolver = sourceResolver([{
        path: "same.gpx", fileHandle: oldHandle
    }]);
    const index = new LibraryDiscoveryIndexService({
        loader, sourceResolver: resolver
    });

    index.setLibrary({
        namespace: "replace",
        generation: 1,
        fileEntries: [{ path: "same.gpx", fileHandle: oldHandle }]
    });
    const stale = index.loadEntry("same.gpx");
    resolver.bind("same.gpx", newHandle);
    assert(index.replaceFileEntry({
        relativePath: "same.gpx",
        fileHandle: newHandle
    }), "same-path Discovery source was not replaceable");
    const current = index.loadEntry("same.gpx");

    releases.shift()();
    assert(await stale === null, "stale pre-save summary was applied");
    releases.shift()();
    assert((await current).displayName === "edited",
        "edited same-path summary was not applied");
    assert(index.getEntries().length === 1,
        "same-path refresh created a duplicate Discovery entry");
}

async function testIncompleteGeometrySummaryRepair() {
    const sourceFile = new File([
        '<gpx version="1.1"><metadata><time>2025-04-15T01:00:00Z</time></metadata>' +
        '<trk><trkseg><trkpt lat="35" lon="135"/></trkseg></trk></gpx>'
    ], "log.gpx", { lastModified: 123 });
    const parser = new GPXParser();
    const repository = new GeometryCacheRepository(Config.geometryCache, { adapter: new MemoryAdapter() });
    const legacySummary = new TrackSummaryBuilder().build("log.gpx", sourceFile, null);
    assert(await repository.set("legacy-dates", "log.gpx", sourceFile,
        parser.parse(await sourceFile.text(), sourceFile.name), legacySummary),
    "legacy summary fixture was not stored in production Geometry Cache");
    let parses = 0;
    let writes = 0;
    const fileHandle = { kind: "file", name: sourceFile.name,
        async getFile() { return sourceFile; },
        createWritable() { writes += 1; throw new Error("Unexpected GPX write"); } };
    const loader = new GPXGeometryLoader({ repository, parser: {
        parse(...args) { parses += 1; return parser.parse(...args); }
    } });
    loader.setLibraryNamespace("legacy-dates");
    await loader.load("log.gpx", fileHandle);
    assert(parses === 0 && loader.getStats().hits === 1,
        "legacy drawing geometry stopped being reusable before metadata was requested");
    const first = loader.loadSummary("log.gpx", fileHandle);
    const second = loader.loadSummary("log.gpx", fileHandle);
    const [summary, duplicate] = await Promise.all([first, second]);
    assert(summary === duplicate && parses === 1 && summary.metadataComplete &&
        summary.dateSource === DATE_SOURCES.METADATA &&
        summary.resolvedDate.toISOString() === "2025-04-15T01:00:00.000Z",
    "incomplete drawing-cache metadata overrode the GPX date or parsed twice");
    const saved = await repository.getWithSummary("legacy-dates", "log.gpx", sourceFile);
    assert(saved.summary.metadataComplete && saved.summary.resolvedDate.getFullYear() === 2025,
        "repaired dates were not retained in the regenerable cache");
    await loader.loadSummary("log.gpx", fileHandle);
    assert(parses === 1 && writes === 0,
        "reopening complete metadata reparsed GPX or wrote the source file");
}

function testRestoredDisplayDateFallbacks() {
    const dateKey = date => date ? [date.getFullYear(),
        String(date.getMonth() + 1).padStart(2, "0"),
        String(date.getDate()).padStart(2, "0")].join("-") : null;
    const restoreCases = [
        [{ originalFileName: "2026_12_05.gpx" }, null, "2026-12-05"],
        [{ originalFileName: "20261011-081431.gpx" }, null, "2026-10-11"],
        [{ originalFileName: "2022_1229-2022_1230.gpx" }, null, "2022-12-29"],
        [{ originalFileName: "2011_01_30-02_03.gpx" }, null, "2011-01-30"],
        [{ originalFileName: "undated.gpx" }, "trips/2026_12_06.gpx", "2026-12-06"],
        [{ resolvedDate: Date.parse("2026-11-01T01:00:00Z") }, null, "2026-11-01"],
        [{ resolvedDate: "2026-11-02T01:00:00Z" }, null, "2026-11-02"],
        [{ startTime: new Date("2026-11-03T01:00:00Z") }, null, "2026-11-03"],
        [{ lastModified: Date.parse("2026-11-04T01:00:00Z") }, null, "2026-11-04"],
        [{ originalFileName: "2026_02_30.gpx", resolvedDate: "2026-02-30T00:00:00Z" }, null, null],
        [{ originalFileName: "unknown.gpx", resolvedDate: null, startTime: null }, null, null],
        [null, null, null]
    ];
    restoreCases.forEach(([value, path, expected]) => {
        assert(dateKey(resolveTrackDisplayDate(value, path)) === expected,
            `restored date fallback failed: ${JSON.stringify(value)}`);
    });
    const preferred = {
        originalFileName: "2026_12_05.gpx",
        resolvedDate: new Date("2026-11-05T01:00:00Z"),
        dateSource: DATE_SOURCES.METADATA,
        lastModified: Date.parse("2026-12-06T01:00:00Z")
    };
    const originalTime = preferred.resolvedDate.getTime();
    assert(dateKey(resolveTrackDisplayDate(preferred)) === "2026-11-05" &&
        preferred.resolvedDate.getTime() === originalTime,
    "date fallback overwrote confirmed GPX metadata");
    assert(dateKey(resolveTrackDisplayDate({ ...preferred,
        dateSource: DATE_SOURCES.FILE_MODIFIED })) === "2026-12-05",
    "file-modified fallback overrode an available filename date");
    const builder = new TrackSummaryBuilder();
    assert(dateKey(builder.build("2022_1229-2022_1230.gpx",
        file("2022_1229-2022_1230.gpx"), {}).resolvedDate) === "2022-12-29",
    "compact month/day filename was not recognized by the shared summary builder");
    assert(dateKey(builder.build("trips/2026_12_06.gpx",
        file("unknown.gpx"), {}).resolvedDate) === "2026-12-06",
    "canonical path filename was not used when the file name lacked a date");
}

async function testTargetedIncompleteEntryHydration() {
    const path = "trips/2026_12_05.gpx";
    const sourceFile = new File([
        '<gpx version="1.1"><metadata><time>2026-12-04T01:00:00Z</time></metadata>' +
        '<trk><trkseg><trkpt lat="35" lon="135"/></trkseg></trk></gpx>'
    ], "2026_12_05.gpx", { lastModified: 123 });
    let reads = 0, writes = 0, parses = 0, permissionPrompts = 0;
    const actualHandle = { kind: "file", name: sourceFile.name,
        async getFile() { reads += 1; return sourceFile; },
        createWritable() { writes += 1; throw new Error("Unexpected GPX write"); } };
    const parser = new GPXParser();
    const repository = new GeometryCacheRepository(Config.geometryCache, { adapter: new MemoryAdapter() });
    const loader = new GPXGeometryLoader({ repository, parser: {
        parse(...args) { parses += 1; return parser.parse(...args); }
    } });
    const sources = sourceResolver([{ path, fileHandle: actualHandle }]);
    const index = new LibraryDiscoveryIndexService({ loader, sourceResolver: sources });
    const cached = new TrackDiscoveryEntry({ relativePath: path,
        originalFileName: sourceFile.name, displayName: sourceFile.name,
        resolvedDate: null, metadataComplete: false });
    const context = { namespace: "mobile-date-target", generation: 1,
        fileEntries: [{ path, fileHandle: actualHandle }], cachedEntries: [cached] };
    index.setLibrary(context);
    assert(await index.loadEntry(path) === cached && reads === 0,
        "default cached-entry lookup started an automatic GPX read");
    const [first, duplicate] = await Promise.all([
        index.loadEntry(path, { refreshIncomplete: true }),
        index.loadEntry(path, { refreshIncomplete: true })
    ]);
    assert(first === duplicate && reads === 1 && parses === 1,
        "targeted metadata hydration read/parsed GPX more than once");
    assert(first.metadataComplete && first.dateSource === DATE_SOURCES.METADATA &&
        first.resolvedDate.toISOString() === "2026-12-04T01:00:00.000Z",
    "actual GPX metadata did not replace the incomplete cached entry");
    await index.loadEntry(path, { refreshIncomplete: true });
    assert(reads === 1 && writes === 0 && index.getStatus() === "ready",
        "complete metadata was re-read, written to GPX, or triggered a full index build");
    index.setLibrary({ ...context, generation: 2 });
    sources.replace([]);
    assert(await index.loadEntry(path, { refreshIncomplete: true }) === cached && reads === 1,
        "missing actual source was read or replaced a usable cached entry");
    sources.bind(path, { kind: "file", name: sourceFile.name,
        async getFile() { throw new DOMException("Read access expired", "NotAllowedError"); },
        requestPermission() { permissionPrompts += 1; throw new Error("Unexpected permission prompt"); }
    });
    index.setLibrary({ ...context, generation: 3 });
    const failed = await index.loadEntry(path, { refreshIncomplete: true });
    assert(failed.status === "error" && failed.dateSource === DATE_SOURCES.FILE_NAME &&
        failed.resolvedDate.getDate() === 5 && permissionPrompts === 0 && writes === 0,
    "expired GPX access lost the filename fallback or requested permission/wrote GPX");
}

try {
    assert(Config.version === "1.11.0", "Config version is 1.11.0");
    testRestoredDisplayDateFallbacks();
    await testTargetedIncompleteEntryHydration();
    await testIncompleteGeometrySummaryRepair();
    assert(Config.geometryCache.cacheSchemaVersion === 4,
        "Geometry/discovery cache schema not updated");
    assert(Config.geometryCache.textDecoderSchemaVersion === 1,
        "Geometry/discovery decoder schema missing");
    testSummaryBuilder();
    await testSharedLoaderAndCache();
    await testLazyIndex();
    await testGenerationGuard();
    await testTargetedEntryReplacement();
    await testLargeWarmIndexContract();
    await testPartialWarmIndexContract();
    testLazyOrderingMetadata();
    output.textContent = `PASS: ${assertions} assertions`;
} catch (error) {
    output.textContent = `FAIL after ${assertions} assertions\n${error.stack}`;
    throw error;
}
