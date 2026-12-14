import App from "../../src/js/core/App.js";
import Folder from "../../src/js/models/Folder.js";
import Library from "../../src/js/models/Library.js";
import LibraryMaintenancePanel from "../../src/js/ui/LibraryMaintenancePanel.js";
import LibraryDiagnosticsPanel from "../../src/js/ui/LibraryDiagnosticsPanel.js";
import OfflineMapsPanel from "../../src/js/ui/OfflineMapsPanel.js";
import TrackCreationPanel from "../../src/js/ui/TrackCreationPanel.js";
import TrackExportPanel from "../../src/js/ui/TrackExportPanel.js";
import TrackToolsPanel from "../../src/js/ui/TrackToolsPanel.js";
import { iconMarkup } from "../../src/js/ui/UIIcons.js";

const output = document.getElementById("result");
let assertions = 0;
function assert(condition, message) {
    assertions += 1;
    if (!condition) throw new Error(message);
}
const frame = () => new Promise(resolve => requestAnimationFrame(resolve));

function assertSelectedTrackStyle(row, before, mode) {
    const style = getComputedStyle(row);
    const after = row.getBoundingClientRect();
    assert(row.getAttribute("aria-selected") === "true", `${mode}: selection ARIA lost`);
    assert(style.backgroundColor === "rgb(234, 241, 255)" &&
        style.color === "rgb(23, 72, 155)" && style.borderRadius === "8px" &&
        style.boxShadow === "rgb(175, 200, 243) 0px 0px 0px 1px inset",
    `${mode}: selected row does not use the rounded full-row highlight`);
    assert(["x", "y", "width", "height"].every(key => after[key] === before[key]),
        `${mode}: selection moved or resized the row`);
}

async function run() {
    // Real components and layout, without initialization, file access or map requests.
    const app = new App();
    app.createComponents();
    app.createLayout();
    const shell = app.workspace.querySelector(".sidebar-shell");
    const footer = document.createElement("div");
    footer.className = "library-sidebar-footer";
    const maintenance = new LibraryMaintenancePanel(app.eventBus);
    const diagnostics = new LibraryDiagnosticsPanel();
    maintenance.attachViewStateControls(app.viewStateControls);
    diagnostics.attachPreviousLibrary(app.libraryAccessPanel.previousLibraryStatus);
    diagnostics.attachSharedSettings(app.librarySettingsPanel);
    diagnostics.attachLibraryRefresh(app.libraryAccessPanel.libraryRefreshDiagnostic);
    diagnostics.attachFastRestore(app.displaySnapshotCoordinator.diagnosticElement);
    const tools = new TrackToolsPanel();
    const exportPanel = new TrackExportPanel();
    const offline = new OfflineMapsPanel();
    const creation = new TrackCreationPanel();
    creation.show({ available: true, count: 0 });
    tools.content.append(exportPanel.element, offline.element, creation.element);
    footer.append(tools.element, maintenance.element, diagnostics.element);
    shell.append(footer);
    shell.querySelector(".sidebar-fixed-controls").append(
        app.mapView.sidebarDisplayControls
    );
    app.librarySettingsPanel.setAvailable(true);
    app.libraryAccessPanel.showInitial();
    app.searchView.setAvailable(true);
    app.trackDiscoveryCoordinator.available = true;
    app.trackDiscoveryCoordinator.controls.querySelectorAll("button")
        .forEach(button => { button.disabled = false; });

    const root = new Folder("GPXLog", { name: "GPXLog", kind: "directory" });
    root.gpxFiles = ["2026_12_06.gpx", "2026_11_23.gpx"].map(name => ({
        kind: "file", name,
        getFile() { throw new Error("UI must not read GPX files"); }
    }));
    await app.treeView.render(new Library("GPXLog", root, 1, 2));
    app.libraryAccessPanel.hide();
    const mobile = matchMedia(
        "(max-width:768px), (max-height:500px) and (pointer:coarse)"
    ).matches;
    app.viewStateControls.setSidebarOpen(true, { allowMobileOpen: true });
    await frame();
    await new Promise(resolve => setTimeout(resolve, 200));
    assert(shell.getBoundingClientRect().left >= 0,
        "sidebar did not open for visual verification");

    for (const name of ["compass", "folder", "sidebar", "close", "map", "contrast",
        "driving", "location", "calendar"]) {
        const host = document.createElement("div");
        host.innerHTML = iconMarkup(name);
        const svg = host.querySelector("svg");
        assert(svg?.getAttribute("viewBox") === "0 0 24 24", `${name}: icon grid`);
        assert(svg.getAttribute("aria-hidden") === "true" &&
            svg.getAttribute("focusable") === "false", `${name}: decorative icon`);
        assert(!host.querySelector("image, use, script"), `${name}: external dependency`);
    }
    assert(getComputedStyle(document.body).fontFamily.includes("Yu Gothic UI"),
        "Japanese UI font stack missing");
    assert(!document.querySelector('link[href*="fonts.googleapis"]'),
        "UI requires an external font service");
    assert(app.toolbar.element.querySelector(".toolbar-brand-mark .tb-icon"),
        "original compass mark missing");
    assert(app.toolbar.sidebarToggleButton.getAttribute("aria-label"),
        "Library action lost its accessible name");
    assert(getComputedStyle(app.toolbar.sidebarToggleButton.querySelector("svg"))
        .pointerEvents === "none", "decorative icon intercepts input");

    const row = app.treeView.fileNodes.get("2026_12_06.gpx");
    const checkbox = row.querySelector("input");
    assert(!row.querySelector(".tree-icon") &&
        checkbox.nextElementSibling.classList.contains("tree-color-indicator"),
    "GPX row contains a redundant file icon or lost its color indicator");
    assert(app.treeView.folderNodes.get("").querySelector(".tree-icon"),
        "removing the file icon also removed the Folder expand indicator");
    let changes = 0;
    app.eventBus.on("gpx:display-toggled", () => { changes += 1; });
    checkbox.click();
    assert(checkbox.checked && changes === 1, "native checkbox ON no longer works");
    checkbox.click();
    assert(!checkbox.checked && changes === 2, "native checkbox OFF no longer works");
    const folderRowRect = row.getBoundingClientRect();
    app.treeView.setSelectedPath("2026_12_06.gpx");
    assertSelectedTrackStyle(row, folderRowRect, "Folder (unchecked)");
    app.treeView.setDisplayLoaded("2026_12_06.gpx", "#2563eb");
    app.treeView.setDisplayChecked("2026_12_06.gpx", true);
    assert(checkbox.checked, "selection styling changed the Folder checkbox");
    assertSelectedTrackStyle(row, folderRowRect, "Folder (checked)");
    app.treeView.setDisplayError("2026_11_23.gpx");
    assert(getComputedStyle(app.treeView.fileNodes.get("2026_11_23.gpx")).color ===
        "rgb(180, 35, 24)", "error state lost its distinct presentation");

    const dateTree = app.trackDiscoveryCoordinator.dateTree;
    const samplePath = "2026_12_06.gpx";
    const sampleTrack = { relativePath: samplePath, displayName: "2026_12_06" };
    dateTree.element.hidden = false;
    dateTree.showTree([{ id: "2026-12", kind: "month", label: "12月",
        children: [sampleTrack] }], {
        fileHandles: new Map(),
        getDisplay: () => ({ checked: true, color: "#2563eb" })
    });
    dateTree.root.querySelector(".date-tree-group-row").click();
    const dateRow = dateTree.renderedTrackRows.get(samplePath);
    const dateRowRect = dateRow.getBoundingClientRect();
    dateTree.setSelectedPath(samplePath);
    assertSelectedTrackStyle(dateRow, dateRowRect, "Date");
    assert(dateRow.querySelector("input").checked, "selection styling changed the Date checkbox");
    dateTree.element.hidden = true;

    const modeButtons = [...app.trackDiscoveryCoordinator.controls.children];
    assert(modeButtons.every(button => button.querySelector(".tb-icon")),
        "Folder/Date navigation icons missing");
    assert(Math.abs(modeButtons[0].getBoundingClientRect().width -
        modeButtons[1].getBoundingClientRect().width) < 1, "unequal navigation tabs");
    const sharedSettings = app.librarySettingsPanel;
    const sharedSettingsSummary = sharedSettings.disclosure.querySelector("summary");
    sharedSettings.render({ source: "shared-json" });
    assert(diagnostics.disclosure.contains(sharedSettings.element) &&
        !shell.querySelector(".sidebar-fixed-controls").contains(sharedSettings.element),
    "shared settings is not in Diagnostics or still occupies primary sidebar space");
    assert(!diagnostics.disclosure.open &&
        !sharedSettingsSummary.checkVisibility(),
    "shared settings is visible with Diagnostics closed");
    diagnostics.disclosure.open = true;
    assert(sharedSettings.status.textContent === "Shared settings: Loaded" &&
        sharedSettingsSummary.checkVisibility(),
    "opening Diagnostics did not reveal the shared settings status");
    let reloads = 0;
    app.eventBus.on("library-settings:reload-requested", () => { reloads += 1; });
    sharedSettingsSummary.click();
    sharedSettings.reloadButton.click();
    assert(sharedSettings.disclosure.open && reloads === 1,
        "shared settings reload was lost after relocation");
    sharedSettings.disclosure.open = false;
    diagnostics.disclosure.open = false;
    sharedSettings.openConflict();
    const cancelConflict = document.querySelector(".settings-conflict-cancel");
    const cancelRect = cancelConflict.getBoundingClientRect();
    assert(sharedSettings.isConflictOpen() && document.activeElement === cancelConflict &&
        document.elementFromPoint(cancelRect.x + cancelRect.width / 2,
            cancelRect.y + cancelRect.height / 2) === cancelConflict &&
        !diagnostics.disclosure.open,
    "conflict recovery is inaccessible with Diagnostics closed");
    cancelConflict.click();
    assert(!sharedSettings.isConflictOpen(), "conflict recovery could not be dismissed");
    const offlineSummary = offline.disclosure.querySelector("summary");
    const toolsSummary = tools.element.querySelector("summary");
    const exportDisclosure = exportPanel.element.querySelector("details");
    const exportSummary = exportDisclosure.querySelector("summary");
    const creationSummary = creation.element.querySelector("summary");
    assert(tools.element.parentElement === footer &&
        tools.element.nextElementSibling === maintenance.element &&
        (shell.querySelector(".sidebar").compareDocumentPosition(tools.element) &
            Node.DOCUMENT_POSITION_FOLLOWING),
    "Track Tools is not a lower utility before Maintenance");
    assert(!tools.element.open && [exportSummary, offlineSummary, creationSummary]
        .every(summary => !summary.checkVisibility()),
    "collapsed Track Tools did not hide its grouped entries");
    toolsSummary.scrollIntoView({ block: "center" });
    toolsSummary.click();
    assert(tools.element.open && exportSummary.checkVisibility() && offlineSummary.checkVisibility() &&
        creationSummary.checkVisibility() === !mobile,
    "opening Track Tools did not preserve desktop/mobile action availability");
    exportSummary.click();
    assert(exportDisclosure.open && !offline.disclosure.open && !creation.element.open,
        "opening Export also expanded other Track Tools entries");
    if (!mobile) {
        creationSummary.click();
        assert(creation.element.open && !creation.buttons.get("start").disabled,
            "desktop Track Creation is inaccessible inside Track Tools");
        creation.element.open = false;
    }
    offlineSummary.scrollIntoView({ block: "center" });
    const summaryRect = offlineSummary.getBoundingClientRect();
    assert(document.elementFromPoint(summaryRect.x + summaryRect.width / 2,
        summaryRect.y + summaryRect.height / 2) === offlineSummary,
    "collapsed Offline Maps entry cannot be reached");
    offlineSummary.click();
    offline.packageFileInput.scrollIntoView({ block: "center" });
    const importRect = offline.packageFileInput.getBoundingClientRect();
    assert(offline.disclosure.open && getComputedStyle(shell).overflowY === "auto" &&
        document.elementFromPoint(importRect.x + importRect.width / 2,
            importRect.y + importRect.height / 2) === offline.packageFileInput,
    "opened lower panel cannot be scrolled to the native PMTiles import input");
    assert(!mobile || getComputedStyle(shell.querySelector(".sidebar")).overflowY === "visible",
        "moving Offline Maps introduced a second mobile scroll area");
    toolsSummary.click();
    assert(!tools.element.open && offline.disclosure.open && exportDisclosure.open &&
        !offlineSummary.checkVisibility() && !exportSummary.checkVisibility(),
    "closing Track Tools did not hide open child panels");
    offline.disclosure.open = exportDisclosure.open = false;
    shell.scrollTop = 0;
    const summaries = [maintenance.disclosure, diagnostics.disclosure,
        tools.element];
    for (const disclosure of summaries) {
        assert(!disclosure.open, "utility section expanded by redesign");
        disclosure.querySelector("summary").click();
        assert(disclosure.open, "utility disclosure cannot open");
        disclosure.querySelector("summary").click();
        assert(!disclosure.open, "utility disclosure cannot close");
    }
    assert(shell.scrollWidth <= shell.clientWidth + 1, "sidebar clips horizontally");
    assert(getComputedStyle(shell).backdropFilter === "none", "costly sidebar blur added");
    if (mobile) {
        assert(getComputedStyle(app.toolbar.element.querySelector(".toolbar-title"))
            .display === "none", "brand intrudes on the mobile map");
        assert(app.toolbar.sidebarToggleButton.getBoundingClientRect().width === 48,
            "mobile Library control changed footprint");
        assert(row.getBoundingClientRect().height >= 44, "Tree touch target shrank");
        assert(shell.querySelector(".sidebar").clientHeight >= 44,
            "mobile controls leave no usable Tree area");
        const close = app.viewStateControls.sidebarCloseButton;
        const closeRect = close.getBoundingClientRect();
        assert(document.elementFromPoint(closeRect.x + closeRect.width / 2,
            closeRect.y + closeRect.height / 2) === close,
        "sidebar title or decoration intercepts the close action");
        assert(summaries.every(disclosure =>
            disclosure.querySelector("summary").getBoundingClientRect().height >= 44),
        "utility touch target shrank");
        const shortScreen = matchMedia("(max-height:500px) and (pointer:coarse)").matches;
        assert(getComputedStyle(shell).overflowY === (shortScreen ? "auto" : "hidden") &&
            getComputedStyle(shell.querySelector(".sidebar")).overflowY ===
                (shortScreen ? "visible" : "auto"),
        "responsive single-scroll Library contract changed");
        if (shortScreen) {
            assert(shell.scrollHeight > shell.clientHeight,
                "short Library cannot scroll past its controls");
            row.scrollIntoView({ block: "center" });
            const rect = checkbox.getBoundingClientRect();
            assert(document.elementFromPoint(rect.x + rect.width / 2,
                rect.y + rect.height / 2) === checkbox,
            "landscape Tree checkbox is not reachable by scrolling");
            shell.scrollTop = 0;
        }
    } else {
        app.toolbar.setFolderPickerMode("file-list");
        assert(app.toolbar.pickFolderButton.hidden,
            "FileList mode reveals the directory-handle action");
        app.toolbar.setFolderPickerMode("directory-handle");
        assert(!app.toolbar.pickFolderButton.hidden,
            "directory-handle action was not restored");
        const actionProbe = document.createElement("button");
        app.toolbar.element.querySelector(".toolbar-actions").append(actionProbe);
        actionProbe.hidden = true;
        assert(getComputedStyle(actionProbe).display === "none",
            "new button styling overrides hidden controls");
        actionProbe.hidden = false;
        assert(getComputedStyle(actionProbe).display !== "none",
            "visible toolbar action disappeared");
        actionProbe.remove();
        assert(row.getBoundingClientRect().height >= 32, "desktop Tree density regressed");
    }
    output.textContent = `PASS: ${assertions} assertions`;
}

try { await run(); }
catch (error) {
    output.textContent = `FAIL after ${assertions} assertions: ${error.stack || error}`;
    throw error;
}
