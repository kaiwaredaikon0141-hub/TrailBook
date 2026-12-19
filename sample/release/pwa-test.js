import {
    cleanupLocalTrailBookServiceWorker,
    isLocalDevelopmentLocation,
    isServiceWorkerLocationAllowed,
    registerTrailBookServiceWorker
} from "../../src/js/services/PWAServiceWorker.js";
import Config from "../../src/js/core/Config.js";
import {
    createBuildInfoElement,
    getBuildIdentifier,
    getDevelopmentBuildIdentifier,
    getServiceWorkerStatus,
    resolveBuildInfoElements,
    updateBuildInfoElement
} from "../../src/js/ui/BuildInfoView.js";
import LibraryDiagnosticsPanel from "../../src/js/ui/LibraryDiagnosticsPanel.js";
import { iconMarkup } from "../../src/js/ui/UIIcons.js";

const output = document.getElementById("result");
let assertions = 0;

function assert(condition, message) {
    assertions += 1;
    if (!condition) throw new Error(message);
}

function testLibraryDiagnosticsPanel() {

    const panel = new LibraryDiagnosticsPanel();
    const build = createBuildInfoElement({
        config: Config,
        runtimeBuild: { commit: "431fb68cbe81145f" },
        locationObject: { hostname: "example.github.io" }
    });
    const previous = document.createElement("small");
    const fastRestore = document.createElement("details");
    const refresh = document.createElement("details");

    previous.className = "previous-library-status";
    previous.textContent = "Previous Library: saved / prompt";
    fastRestore.className = "fast-restore-diagnostic";
    fastRestore.innerHTML =
        "<summary>Fast Restore</summary><pre>snapshot: found</pre>";
    refresh.className = "library-refresh-diagnostic";
    refresh.innerHTML =
        "<summary>Library Refresh</summary><pre>permission: prompt</pre>";
    panel.appendBuildInfo(build);
    panel.attachPreviousLibrary(previous);
    panel.attachFastRestore(fastRestore);
    panel.attachLibraryRefresh(refresh);

    assert(!panel.disclosure.open,
        "Library diagnostics are not initially collapsed");
    assert(panel.element.textContent.includes("About / Diagnostics") &&
        panel.element.textContent.includes("Build / Runtime") &&
        panel.element.textContent.includes("Previous Library") &&
        panel.element.textContent.includes("snapshot: found") &&
        panel.element.textContent.includes("permission: prompt"),
    "Library diagnostics did not collect the existing diagnostic content");
    assert(fastRestore.open && refresh.open,
        "Library diagnostic subsections are hidden after disclosure opens");
}

function waitForActivation(registration) {

    if (registration.active) return Promise.resolve();

    const worker = registration.installing || registration.waiting;

    if (!worker) return Promise.reject(new Error("Service Worker missing"));

    return new Promise((resolve, reject) => {
        const timeout = setTimeout(
            () => reject(new Error("Service Worker activation timeout")),
            30000
        );
        worker.addEventListener("statechange", () => {
            if (worker.state === "activated") {
                clearTimeout(timeout);
                resolve();
            }
            if (worker.state === "redundant") {
                clearTimeout(timeout);
                reject(new Error("Service Worker became redundant"));
            }
        });
    });
}

async function testManifestAndAssets() {

    const manifestUrl = new URL("../../src/manifest.webmanifest", location.href);
    const manifest = await fetch(manifestUrl).then(response => response.json());

    assert(manifest.name === "TrailBook", "manifest name");
    assert(manifest.short_name === "TrailBook", "manifest short name");
    assert(manifest.start_url === "./", "start_url is not relative");
    assert(manifest.scope === "./", "scope is not relative");
    assert(manifest.display === "standalone", "standalone display missing");
    assert(manifest.orientation === "any", "orientation changed");
    assert(manifest.icons.length === 4, "PWA icon count");
    assert(manifest.icons.every(icon => !icon.src.startsWith("/")),
        "absolute manifest icon URL");
    assert(manifest.id === "./", "icon refresh changed installed app identity");
    assert(manifest.icons.every(icon =>
        new URL(icon.src, manifestUrl).searchParams.get("v") === "compass-1"),
    "icon URLs did not change for installed-app update detection");
    assert(manifest.theme_color === "#203e56", "launcher theme differs from the brand mark");
    const faviconUrl = new URL("../../src/favicon.svg?v=compass-1", location.href);
    const favicon = new DOMParser().parseFromString(
        await fetch(faviconUrl).then(response => response.text()), "image/svg+xml"
    );
    const uiIcon = document.createElement("div");
    uiIcon.innerHTML = iconMarkup("compass");
    assert(favicon.querySelector("path").getAttribute("d") ===
        uiIcon.querySelector("path").getAttribute("d"),
    "launcher and in-app compass needles differ");
    assert(["cx", "cy", "r"].every(attribute =>
        favicon.querySelector("circle").getAttribute(attribute) ===
        uiIcon.querySelector("circle").getAttribute(attribute)),
    "launcher and in-app compass circles differ");
    assert(favicon.querySelector("rect").getAttribute("fill") === manifest.theme_color,
        "favicon background differs from the launcher theme");

    const icon192 = await fetch(new URL(
        `../../src/${manifest.icons[0].src}`, location.href
    )).then(response => response.blob()).then(createImageBitmap);
    const icon512 = await fetch(new URL(
        `../../src/${manifest.icons[1].src}`, location.href
    )).then(response => response.blob()).then(createImageBitmap);

    assert(icon192.width === 192 && icon192.height === 192, "192 icon size");
    assert(icon512.width === 512 && icon512.height === 512, "512 icon size");
    icon192.close();
    icon512.close();
    assert(new Set(manifest.icons.map(icon => icon.src)).size === 4,
        "normal and maskable icons must use separate assets");
    for (const purpose of ["any", "maskable"]) {
        for (const size of [192, 512]) {
            const icon = manifest.icons.find(item =>
                item.purpose === purpose && item.sizes === `${size}x${size}`);
            assert(icon?.type === "image/png", `${purpose} ${size} missing`);
            const response = await fetch(new URL(icon.src, manifestUrl));
            assert(response.ok, `missing icon asset: ${icon.src}`);
            const bitmap = await createImageBitmap(await response.blob());
            assert(bitmap.width === size && bitmap.height === size,
                `incorrect dimensions: ${icon.src}`);
            const canvas = document.createElement("canvas");
            canvas.width = canvas.height = size;
            const context = canvas.getContext("2d");
            context.drawImage(bitmap, 0, 0);
            const pixels = context.getImageData(0, 0, size, size).data;
            const isWhite = (x, y) => {
                const offset = (Math.round(y) * size + Math.round(x)) * 4;
                return pixels[offset] >= 240 && pixels[offset + 1] >= 240 &&
                    pixels[offset + 2] >= 240 && pixels[offset + 3] === 255;
            };
            assert(isWhite(size / 2, size * 7 / 32) &&
                isWhite(size * 19.5 / 32, size * 12.5 / 32),
            `PNG does not render the compass circle and needle: ${icon.src}`);
            assert(pixels[3] === (purpose === "maskable" ? 255 : 0),
                `incorrect normal/maskable corner transparency: ${icon.src}`);
            if (purpose === "maskable") {
                let opaque = true, safe = true;
                for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
                    const offset = (y * size + x) * 4;
                    opaque &&= pixels[offset + 3] === 255;
                    if (Math.hypot(x + 0.5 - size / 2, y + 0.5 - size / 2) > size * 0.4) {
                        safe &&= pixels[offset] === 32 && pixels[offset + 1] === 62 && pixels[offset + 2] === 86;
                    }
                }
                assert(opaque, "maskable icon has transparent pixels");
                assert(safe, "maskable artwork extends outside the safe circle");
            }
            bitmap.close();
        }
    }

    const index = await fetch(new URL("../../src/index.html", location.href))
        .then(response => response.text());
    assert(index.includes('href="manifest.webmanifest"'), "manifest link missing");
    assert(index.includes('name="theme-color"'), "theme color missing");
    const indexDocument = new DOMParser().parseFromString(index, "text/html");
    assert(indexDocument.querySelector('meta[name="theme-color"]').content === manifest.theme_color,
        "browser theme color differs from the launcher theme");
    assert(indexDocument.querySelector('link[rel="icon"]').getAttribute("href") ===
        "favicon.svg?v=compass-1", "favicon still uses the old icon URL");
    assert(indexDocument.querySelector('link[rel="apple-touch-icon"]').getAttribute("href") ===
        manifest.icons.find(icon => icon.purpose === "maskable" && icon.sizes === "192x192").src,
    "Apple touch icon must use the current opaque, full-bleed compass icon");
    assert(index.includes('src="trailbook.build.js"'), "build runtime missing");
    assert(
        index.indexOf('src="trailbook.build.js"') <
        index.indexOf('src="js/main.js"'),
        "build runtime loads after application"
    );
    assert(index.includes(
        'src="vendor/protomaps-leaflet/protomaps-leaflet.js"'
    ) && index.indexOf('src="vendor/protomaps-leaflet/protomaps-leaflet.js"') <
        index.indexOf('src="js/main.js"'),
    "local vector renderer is missing or loads after the application");
    assert(!index.includes('href="/'), "root-absolute index asset URL");
    assert(index.includes('id = "trailbook-development-build-info"') &&
        index.includes("getDevelopmentBuildIdentifier") &&
        index.includes("dev-checking...") &&
        index.includes("SW: disabled"),
    "localhost bootstrap build diagnostic missing");

    const buildSource = await fetch(new URL(
        "../../src/trailbook.build.js", location.href
    )).then(response => response.text());
    assert(buildSource.includes('commit: "local"'), "localhost build fallback");
    assert(!buildSource.includes("development:"),
        "fixed localhost development build stamp retained");
    assert(!buildSource.includes(Config.version), "version duplicated in build runtime");

    assert(getBuildIdentifier({ commit: "431FB68Cbe81145f" }) === "431fb68c",
        "short build identifier");
    assert(getBuildIdentifier({ commit: "local" }) === "local",
        "invalid build did not use local fallback");
    const buildInfo = createBuildInfoElement({
        config: Config,
        runtimeBuild: { commit: "431fb68cbe81145f" },
        locationObject: { hostname: "example.github.io" }
    });
    assert(buildInfo.textContent ===
        `TrailBook v${Config.version} · 431fb68c · SW: checking`,
        "version / build display");
    updateBuildInfoElement(buildInfo, {
        config: Config,
        runtimeBuild: { commit: "431fb68cbe81145f" },
        locationObject: { hostname: "example.github.io" },
        serviceWorkerStatus: "active"
    });
    assert(buildInfo.textContent.endsWith("SW: active"),
        "Pages Service Worker status display");

    const localBuildInfo = createBuildInfoElement({
        config: Config,
        runtimeBuild: { commit: "local" },
        locationObject: { hostname: "localhost" }
    });
    assert(localBuildInfo.textContent ===
        `TrailBook v${Config.version} · local · dev-checking... · SW: disabled`,
        "localhost checking build display");

    const sourceBodies = new Map([
        ["http://localhost/src/js/main.js", 'import "./feature.js";'],
        ["http://localhost/src/js/feature.js", "export const value = 1;"],
        ["http://localhost/src/index.html", "<html>TrailBook</html>"]
    ]);
    const fetchOptions = [];
    const fetchFunction = async (url, options) => {
        fetchOptions.push(options);
        return {
            ok: sourceBodies.has(url),
            text: async () => sourceBodies.get(url)
        };
    };
    const fingerprintOptions = {
        locationObject: { hostname: "localhost" },
        fetchFunction,
        cryptoObject: globalThis.crypto,
        moduleEntryUrl: "http://localhost/src/js/main.js",
        sourceUrls: ["http://localhost/src/index.html"]
    };
    const firstFingerprint = await getDevelopmentBuildIdentifier(
        fingerprintOptions
    );
    const repeatedFingerprint = await getDevelopmentBuildIdentifier(
        fingerprintOptions
    );

    assert(/^dev-[0-9a-f]{8}$/.test(firstFingerprint),
        "localhost source fingerprint format");
    assert(firstFingerprint === repeatedFingerprint,
        "same source bytes changed fingerprint");
    sourceBodies.set(
        "http://localhost/src/js/feature.js",
        "export const value = 2;"
    );
    const changedFingerprint = await getDevelopmentBuildIdentifier(
        fingerprintOptions
    );
    assert(changedFingerprint !== firstFingerprint,
        "changed imported module did not change fingerprint");
    assert(fetchOptions.every(options => options.cache === "no-store"),
        "development fingerprint fetch used browser cache");

    const compactBuildInfo = createBuildInfoElement({
        config: Config,
        runtimeBuild: { commit: "local" },
        locationObject: { hostname: "localhost" },
        compact: true
    });
    await resolveBuildInfoElements([localBuildInfo, compactBuildInfo], {
        config: Config,
        runtimeBuild: { commit: "local" },
        locationObject: { hostname: "localhost" },
        serviceWorkerRegistration: null,
        developmentBuildIdentifier: changedFingerprint
    });
    assert(localBuildInfo.textContent.includes(changedFingerprint) &&
        localBuildInfo.textContent.endsWith("SW: disabled"),
        "resolved localhost build diagnostics");
    assert(compactBuildInfo.textContent.startsWith(`v${Config.version}`) &&
        compactBuildInfo.textContent.includes(changedFingerprint),
        "compact localhost build diagnostics");
    const mapBuildInfo = createBuildInfoElement({
        config: Config,
        runtimeBuild: { commit: "stale-build-metadata" },
        runtimeBuildIdentifier: "431fb68c",
        locationObject: { hostname: "example.github.io" },
        compact: true,
        mapIndicator: true
    });

    assert(mapBuildInfo.textContent === `v${Config.version} \u00b7 431fb68c` &&
        mapBuildInfo.classList.contains("map-build-indicator") &&
        !mapBuildInfo.textContent.includes("SW:"),
    "Map build indicator does not use the production runtime module marker");
    const localMapBuildInfo = createBuildInfoElement({
        config: Config,
        runtimeBuild: { commit: "local" },
        runtimeBuildIdentifier: "local",
        locationObject: { hostname: "localhost" },
        compact: true,
        mapIndicator: true
    });

    await resolveBuildInfoElements([localMapBuildInfo], {
        config: Config,
        runtimeBuild: { commit: "local" },
        runtimeBuildIdentifier: "local",
        locationObject: { hostname: "localhost" },
        serviceWorkerRegistration: null,
        developmentBuildIdentifier: changedFingerprint
    });
    assert(localMapBuildInfo.textContent ===
        `v${Config.version} \u00b7 ${changedFingerprint}`,
    "localhost Map build indicator did not use the source fingerprint");

    const mainSource = await fetch(new URL(
        "../../src/js/main.js", location.href
    )).then(response => response.text());
    assert(!mainSource.includes("TrackDayNightModeControl"),
        "omitted day/night controls were wired into production startup");
    assert(mainSource.includes("trailbook-development-build-info") &&
        mainSource.includes("new LibraryDiagnosticsPanel") &&
        mainSource.includes("libraryDiagnostics.appendBuildInfo") &&
        mainSource.includes("libraryDiagnostics.attachPreviousLibrary") &&
        mainSource.includes("libraryDiagnostics.attachFastRestore") &&
        mainSource.includes("libraryDiagnostics.attachLibraryRefresh") &&
        mainSource.includes("new LibraryMaintenancePanel") &&
        mainSource.includes("libraryMaintenance.attachViewStateControls") &&
        mainSource.includes("new AppUpdateCoordinator") &&
        mainSource.includes("appUpdateCoordinator.attach()") &&
        mainSource.includes("libraryMaintenance.element") &&
        mainSource.includes("libraryDiagnostics.element") &&
        !mainSource.includes("document.body.append(developmentBuildInfo)"),
    "Library diagnostics are not collected at the bottom of the sidebar");
    const maintenanceSource = await fetch(new URL(
        "../../src/js/ui/LibraryMaintenancePanel.js", location.href
    )).then(response => response.text());
    assert(maintenanceSource.includes("<summary>Maintenance</summary>") &&
        maintenanceSource.includes("表示状態だけをリセット") &&
        maintenanceSource.includes("Libraryキャッシュをリセット") &&
        maintenanceSource.includes("LibraryCacheResetDialog"),
    "collapsed Maintenance actions are not separated from diagnostics");
    assert(mainSource.includes("mapBuildInfo") &&
        mainSource.includes("mapIndicator: true") &&
        mainSource.includes("statusBar.attachBuildInfo(mapBuildInfo)") &&
        mainSource.includes("statusBar.attachElevationPanel(app.mapView.element)") &&
        !/["'][0-9a-f]{8}["']/.test(mainSource),
    "Map build indicator is missing or hard-codes a commit");
    assert(mainSource.includes("new TrackSourceResolver") &&
        mainSource.includes("setSourceResolver(trackSourceResolver)"),
    "production GPX module graph did not install the Catalog source resolver");
    const discoverySource = await fetch(new URL(
        "../../src/js/services/LibraryDiscoveryIndexService.js",
        location.href
    )).then(response => response.text());
    assert(!discoverySource.includes("fileHandle?.getFile?.()") &&
        !/source\.fileHandle\s*\)/.test(discoverySource),
    "Discovery retained a legacy FileHandle GPX source fallback");

    const themeSource = await fetch(new URL(
        "../../src/css/theme.css", location.href
    )).then(response => response.text());
    assert(themeSource.includes(
        ".library-diagnostics-panel .trailbook-development-build-info"
    ) && themeSource.includes("position:static"),
    "localhost build detail is not contained by Library diagnostics");
    assert(themeSource.includes(".map-build-indicator") &&
        themeSource.includes("pointer-events:none") &&
        themeSource.includes(".statusbar .map-build-indicator") &&
        themeSource.includes(".current-elevation-panel:not([hidden])") &&
        themeSource.includes("top:calc(var(--mobile-driving-top) + 8px)") &&
        themeSource.includes("var(--mobile-tracking-control-width) + 8px") &&
        themeSource.includes("env(safe-area-inset-bottom)"),
    "footer build indicator and independent mobile elevation panel are missing");

    const workflow = await fetch(new URL(
        "../../.github/workflows/pages.yml", location.href
    )).then(response => response.text());
    assert(workflow.includes('Path("_site/trailbook.build.js")'),
        "Pages artifact build runtime generation missing");
    assert(workflow.includes('Object.freeze({commit:'),
        "Pages build marker is incompatible with deployed update clients");
    assert(workflow.includes('os.environ.get("GITHUB_SHA"'),
        "Pages build does not use commit SHA");
    assert(workflow.includes('"__TRAILBOOK_BUILD_ID__"'),
        "Pages Service Worker build replacement missing");
    assert(workflow.includes('Path("_site/js/runtime/RuntimeBuild.js")') &&
        workflow.includes('"__TRAILBOOK_RUNTIME_BUILD_ID__"'),
        "Pages runtime module build replacement missing");

    const workerSource = await fetch(new URL(
        "../../src/service-worker.js", location.href
    )).then(response => response.text());
    const deployedWorker = workerSource.replace(
        "__TRAILBOOK_BUILD_ID__",
        "431fb68c"
    );
    const nextWorker = workerSource.replace(
        "__TRAILBOOK_BUILD_ID__",
        "9abcdef0"
    );
    assert(workerSource.includes('"./trailbook.build.js"'),
        "build runtime not in app shell");
    assert(deployedWorker.includes('APP_SHELL_BUILD_ID = "431fb68c"'),
        "deploy build does not update Service Worker source");
    assert(!deployedWorker.includes('APP_SHELL_CACHE_PREFIX}v1'),
        "fixed app shell cache version retained");
    assert(deployedWorker.includes('APP_SHELL_BUILD_ID = "431fb68c"') &&
        nextWorker.includes('APP_SHELL_BUILD_ID = "9abcdef0"') &&
        workerSource.includes("`${APP_SHELL_CACHE_PREFIX}${"),
        "same application version did not retain commit-specific cache identity");
    assert(workerSource.includes('searchParams.set("trailbook-build"') &&
        workerSource.includes('fetch(buildFetchUrl(url), { cache: "reload" })'),
        "new app shell does not bypass old HTTP/module cache by build ID");
    assert(workerSource.includes("MODULE_FETCH_CONCURRENCY = 12") &&
        workerSource.includes("Promise.all(batch.map(async moduleUrl") &&
        workerSource.includes("batch.length < MODULE_FETCH_CONCURRENCY"),
    "app shell module graph is not fetched with bounded concurrency");
    assert(workerSource.includes(
        '"./vendor/protomaps-leaflet/protomaps-leaflet.js"'
    ), "local vector renderer is not in the app shell");
    assert(workerSource.includes("assertBuildMarker") &&
        workerSource.includes("Runtime module") &&
        workerSource.includes("Build metadata"),
        "mixed build metadata/runtime module is not rejected during install");
    assert(workerSource.includes('event.data?.type === "SKIP_WAITING"') &&
        workerSource.includes("event.waitUntil(self.skipWaiting())"),
    "explicit Service Worker activation message is missing");
    assert(workerSource.includes("self.clients.claim()"),
        "activated Service Worker no longer claims its scope");
    assert(!workerSource.includes("self.location.hostname"),
        "localhost-only fetch branch remains in production worker");
    assert(workerSource.indexOf("const cached = await cache.match(request)") <
        workerSource.indexOf("return await fetch(request)"),
    "production app shell is no longer cache-first");
    assert(!workerSource.includes("indexedDB") &&
        !workerSource.includes("DisplaySnapshot") &&
        !workerSource.includes("PreviousLibrary"),
        "app-shell update touches persistent Viewer data");

    const runtimeSource = await fetch(new URL(
        "../../src/js/runtime/RuntimeBuild.js", location.href
    )).then(response => response.text());
    const deployedRuntime = runtimeSource.replace(
        "__TRAILBOOK_RUNTIME_BUILD_ID__",
        "431fb68c"
    );

    assert(deployedRuntime.includes('DEPLOYED_BUILD_ID = "431fb68c"'),
        "production runtime module marker was not generated");
    assert(deployedWorker.includes('APP_SHELL_BUILD_ID = "431fb68c"') &&
        deployedRuntime.includes('DEPLOYED_BUILD_ID = "431fb68c"') &&
        getBuildIdentifier({ commit: "431fb68c" }) === "431fb68c",
        "BuildInfo, Service Worker, and runtime module use different builds");

    const mobileCss = await fetch(new URL(
        "../../src/css/theme.css", location.href
    )).then(response => response.text());
    assert(
        mobileCss.includes(".leaflet-top.leaflet-left .leaflet-control-zoom") &&
        mobileCss.includes(".leaflet-control-zoom a") &&
        mobileCss.includes("height:60px") &&
        mobileCss.includes("line-height:60px"),
        "Pages source does not contain the large horizontal mobile zoom row"
    );
}

async function testRegistrationContract() {

    assert(getServiceWorkerStatus({ waiting: {} }, {}) === "waiting",
        "waiting Service Worker was reported active");
    assert(getServiceWorkerStatus({ installing: {} }, {}) === "installing",
        "installing Service Worker was reported active");
    assert(getServiceWorkerStatus({ active: {} }, {}) === "active",
        "active Service Worker was not reported active");
    const lifecycleListeners = {};
    const lifecycleRegistration = {
        active: {},
        addEventListener(name, listener) {
            lifecycleListeners[name] = listener;
        }
    };
    const lifecycleInfo = createBuildInfoElement({
        config: Config,
        runtimeBuild: { commit: "431fb68c" },
        locationObject: { hostname: "example.github.io" }
    });

    await resolveBuildInfoElements([lifecycleInfo], {
        config: Config,
        runtimeBuild: { commit: "431fb68c" },
        locationObject: { hostname: "example.github.io" },
        serviceWorkerRegistration: lifecycleRegistration,
        navigatorObject: { serviceWorker: {} }
    });
    assert(lifecycleInfo.textContent.endsWith("SW: active"),
        "active lifecycle status was not rendered");
    lifecycleRegistration.waiting = {};
    lifecycleListeners.updatefound();
    assert(lifecycleInfo.textContent.endsWith("SW: waiting"),
        "waiting lifecycle did not replace the active status");

    assert(isLocalDevelopmentLocation({ hostname: "localhost" }),
        "localhost not detected as development");
    assert(isLocalDevelopmentLocation({ hostname: "127.0.0.1" }),
        "127.0.0.1 not detected as development");
    assert(isLocalDevelopmentLocation({ hostname: "[::1]" }),
        "IPv6 localhost not detected as development");
    assert(!isLocalDevelopmentLocation({ hostname: "example.github.io" }),
        "Pages origin detected as local development");
    assert(isServiceWorkerLocationAllowed(
        { hostname: "example.github.io" }, true
    ), "HTTPS secure context rejected");
    assert(!isServiceWorkerLocationAllowed(
        { hostname: "localhost" }, true
    ), "localhost Service Worker registration accepted");
    assert(!isServiceWorkerLocationAllowed(
        { hostname: "192.168.1.10" }, false
    ), "insecure LAN origin accepted");

    const calls = [];
    const registration = { scope: "test" };
    const result = await registerTrailBookServiceWorker({
        navigatorObject: {
            serviceWorker: {
                register(url, options) {
                    calls.push({ url, options });
                    return Promise.resolve(registration);
                }
            }
        },
        locationObject: {
            hostname: "example.github.io",
            href: "https://example.github.io/TrailBook/index.html"
        },
        secureContext: true
    });

    assert(result === registration, "registration result lost");
    assert(calls.length === 1, "registration count");
    assert(calls[0].url === "./service-worker.js", "registration URL not relative");
    assert(calls[0].options.scope === "./", "registration scope not relative");
    assert(calls[0].options.updateViaCache === "none",
        "Service Worker update check can reuse an old HTTP-cached script");

    const warnings = [];
    const failed = await registerTrailBookServiceWorker({
        navigatorObject: {
            serviceWorker: {
                register() { return Promise.reject(new Error("blocked")); }
            }
        },
        locationObject: {
            hostname: "example.github.io",
            href: "https://example.github.io/TrailBook/index.html"
        },
        secureContext: true,
        consoleObject: { warn(...args) { warnings.push(args); } }
    });

    assert(failed === null, "registration failure escaped");
    assert(warnings.length === 1, "registration failure not reported once");
    assert(await registerTrailBookServiceWorker({
        navigatorObject: {},
        locationObject: { hostname: "example.github.io" },
        secureContext: true
    }) === null, "unsupported browser rejected Viewer startup");

    let localRegisterCalls = 0;
    let targetUnregisterCalls = 0;
    let unrelatedUnregisterCalls = 0;
    const deletedCaches = [];
    const localNavigator = {
        serviceWorker: {
            register() {
                localRegisterCalls += 1;
                return Promise.resolve({});
            },
            getRegistrations() {
                return Promise.resolve([
                    {
                        scope: "http://localhost:8000/src/",
                        unregister() {
                            targetUnregisterCalls += 1;
                            return Promise.resolve(true);
                        }
                    },
                    {
                        scope: "http://localhost:8000/other/",
                        unregister() {
                            unrelatedUnregisterCalls += 1;
                            return Promise.resolve(true);
                        }
                    }
                ]);
            }
        }
    };
    const localCaches = {
        keys() {
            return Promise.resolve([
                "trailbook-app-shell-old",
                "trailbook-app-shell-local",
                "unrelated-cache"
            ]);
        },
        delete(name) {
            deletedCaches.push(name);
            return Promise.resolve(true);
        }
    };
    const localLocation = {
        hostname: "localhost",
        href: "http://localhost:8000/src/index.html"
    };
    const localResult = await registerTrailBookServiceWorker({
        navigatorObject: localNavigator,
        locationObject: localLocation,
        secureContext: true,
        cacheStorage: localCaches
    });

    assert(localResult === null, "localhost registration did not stop");
    assert(localRegisterCalls === 0, "localhost registered a new worker");
    assert(targetUnregisterCalls === 1,
        "current TrailBook scope worker not unregistered");
    assert(unrelatedUnregisterCalls === 0,
        "unrelated Service Worker was unregistered");
    assert(deletedCaches.length === 2 &&
        deletedCaches.every(name => name.startsWith("trailbook-app-shell-")),
    "TrailBook cache cleanup scope changed");
    assert(!deletedCaches.includes("unrelated-cache"),
        "unrelated cache was deleted");

    let nonLocalTouched = false;
    const nonLocalCleanup = await cleanupLocalTrailBookServiceWorker({
        navigatorObject: {
            serviceWorker: {
                getRegistrations() {
                    nonLocalTouched = true;
                    return Promise.resolve([]);
                }
            }
        },
        locationObject: {
            hostname: "example.github.io",
            href: "https://example.github.io/TrailBook/"
        },
        cacheStorage: {
            keys() {
                nonLocalTouched = true;
                return Promise.resolve([]);
            }
        }
    });
    assert(nonLocalCleanup === false && !nonLocalTouched,
        "production origin entered local cleanup");
}

async function testServiceWorkerCache() {

    if (!("serviceWorker" in navigator) || !("caches" in globalThis)) {
        throw new Error("Service Worker test requires localhost support");
    }

    const scopeUrl = new URL("../../src/", location.href);
    const registrations = await navigator.serviceWorker.getRegistrations();
    await Promise.all(registrations
        .filter(registration => registration.scope === scopeUrl.href)
        .map(registration => registration.unregister()));

    for (const cacheName of await caches.keys()) {
        if (cacheName.startsWith("trailbook-app-shell-")) {
            await caches.delete(cacheName);
        }
    }

    const oldCache = await caches.open("trailbook-app-shell-obsolete");
    await oldCache.put(scopeUrl, new Response("old"));
    const unrelatedCache = await caches.open("trailbook-unrelated-test");
    await unrelatedCache.put(scopeUrl, new Response("keep"));

    const workerUrl = new URL(
        `../../src/service-worker.js?unit=${Date.now()}`,
        location.href
    );
    const registration = await navigator.serviceWorker.register(workerUrl, {
        scope: scopeUrl.pathname
    });
    await waitForActivation(registration);

    const cacheNames = await caches.keys();
    assert(!cacheNames.includes("trailbook-app-shell-obsolete"),
        "old TrailBook cache not removed");
    assert(cacheNames.includes("trailbook-unrelated-test"),
        "unrelated cache was removed");
    assert(cacheNames.includes("trailbook-app-shell-local"),
        "versioned app shell cache missing");

    const cache = await caches.open("trailbook-app-shell-local");
    const required = [
        "index.html",
        "manifest.webmanifest",
        "trailbook.build.js",
        "css/base.css",
        "css/layout.css",
        "css/theme.css",
        "vendor/leaflet/leaflet.css",
        "vendor/leaflet/leaflet.js",
        "vendor/protomaps-leaflet/protomaps-leaflet.js",
        "favicon.svg?v=compass-1",
        "icons/trailbook-192.png?v=compass-1",
        "icons/trailbook-512.png?v=compass-1",
        "icons/trailbook-maskable-192.png?v=compass-1",
        "icons/trailbook-maskable-512.png?v=compass-1",
        "js/main.js"
    ];

    for (const path of required) {
        assert(await cache.match(new URL(path, scopeUrl)), `not precached: ${path}`);
    }

    const cachedRequests = await cache.keys();
    const cachedModules = cachedRequests.filter(request =>
        new URL(request.url).pathname.includes("/js/") &&
        new URL(request.url).pathname.endsWith(".js")
    );
    assert(cachedModules.length === 170,
        `production module graph not precached: ${cachedModules.length}`);
    assert(!cachedRequests.some(request => request.url.endsWith(".gpx")),
        "GPX entered app shell cache");
    assert(!cachedRequests.some(request => request.url.includes("/data/municipalities/")),
        "optional municipality boundaries were eagerly precached");
    assert(!cachedRequests.some(request => request.url.includes("googleapis.com")),
        "Google API response entered app shell cache");
    assert(!cachedRequests.some(request => request.url.includes("tile.openstreetmap.org")),
        "map tile entered app shell cache");
    assert(!cachedRequests.some(request => request.url.includes(
        "trailbook.local-config.js"
    )), "runtime Google config entered app shell cache");

    const cachedIndex = await cache.match(new URL("index.html", scopeUrl));
    const cachedMain = await cache.match(new URL("js/main.js", scopeUrl));
    const cachedLeaflet = await cache.match(new URL(
        "vendor/leaflet/leaflet.js", scopeUrl
    ));
    const cachedVectorRenderer = await cache.match(new URL(
        "vendor/protomaps-leaflet/protomaps-leaflet.js", scopeUrl
    ));
    assert(cachedIndex?.ok, "offline index unavailable");
    assert(cachedMain?.ok, "offline production JS unavailable");
    assert(cachedLeaflet?.ok, "offline vendor asset unavailable");
    assert(cachedVectorRenderer?.ok,
        "offline vector renderer vendor asset unavailable");

    await registration.unregister();
    await caches.delete("trailbook-app-shell-local");
    await caches.delete("trailbook-unrelated-test");
}

try {
    testLibraryDiagnosticsPanel();
    await testManifestAndAssets();
    await testRegistrationContract();
    await testServiceWorkerCache();
    output.textContent = `PASS: ${assertions} assertions`;
} catch (error) {
    output.textContent = `FAIL after ${assertions} assertions\n${error.stack}`;
    throw error;
}
