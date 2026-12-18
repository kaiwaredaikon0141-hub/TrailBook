import StoredZipWriter, { isExportableGpxPath } from "../services/StoredZipWriter.js";
import KashmirGdbWriter from "../services/KashmirGdbWriter.js";
import TrackExportPanel from "../ui/TrackExportPanel.js";

const BROWSER_EXPORT_LIMIT = 256 * 1024 * 1024;
const FORMATS = {
    zip: { label: "ZIP", suffix: ".zip", mime: "application/zip", Writer: StoredZipWriter },
    gdb: { label: "GDB", suffix: ".gdb", mime: "application/octet-stream", Writer: KashmirGdbWriter }
};

function download(blob, filename) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.append(link);
    try {
        link.click();
    } finally {
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 30000);
    }
}

function localDate() {
    const date = new Date();
    return [
        date.getFullYear(),
        String(date.getMonth() + 1).padStart(2, "0"),
        String(date.getDate()).padStart(2, "0")
    ].join("-");
}

/** Exports only saved, readable GPXs bound to the active Library catalog. */
export default class TrackExportController {
    constructor({
        eventBus, selectionState, displayState, catalog, sourceResolver, trackInfo,
        resolveTrackColor = () => null, isBlocked = () => false, panel = new TrackExportPanel(),
        saveDownload = download,
        pickFile = globalThis.showSaveFilePicker?.bind(globalThis)
    }) {
        Object.assign(this, {
            eventBus, selectionState, displayState, catalog, sourceResolver,
            trackInfo, resolveTrackColor, isBlocked, panel, saveDownload, pickFile
        });
        this.job = null;
        this.message = "";
    }

    attach(parent, before = null) {
        parent.insertBefore(this.panel.element, before);
        this.panel.bind({
            selected: () => void this.exportSelected(),
            zip: scope => void this.exportZip(scope),
            gdb: scope => void this.exportGdb(scope),
            cancel: () => this.cancel()
        });
        this.trackInfo.setExportHandler(() => void this.exportSelected({ fromInfo: true }));
        this.eventBus.on("selection:changed", () => {
            this.trackInfo.setExportStatus("");
            this.#render();
        });
        this.#render();
    }

    exportSelected({ fromInfo = false } = {}) {
        const path = this.selectionState.getSelectedPath();
        return this.#run(path ? [path] : [], { fromInfo });
    }

    exportZip(scope) {
        return this.#exportArchive(scope, FORMATS.zip);
    }

    exportGdb(scope) {
        return this.#exportArchive(scope, FORMATS.gdb);
    }

    #exportArchive(scope, format) {
        if (!["checked", "selected", "all"].includes(scope)) return Promise.resolve(false);
        const identity = this.catalog.libraryIdentity;
        let paths = this.displayState.getCheckedPaths();
        if (scope === "all") paths = identity ? this.catalog.paths(identity) : [];
        if (scope === "selected") {
            const selected = this.selectionState.getSelectedPath();
            paths = selected ? [selected] : [];
        }
        const filename = `TrailBook-${localDate()}-${scope}${format.suffix}`;
        return this.#run(paths, { filename, format });
    }

    cancel() {
        if (this.job?.canCancel) this.job.abort.abort();
    }

    async #run(paths, { filename, format, fromInfo = false }) {
        if (this.job) return false;
        const identity = this.catalog.libraryIdentity;
        const blocked = this.isBlocked();
        if (blocked || !identity || !paths.length) {
            this.#message(blocked ? "Trackの編集中は保存または終了してから出力してください。"
                : !paths.length && identity ? "出力するTrackがありません。"
                    : "元のGPXを読み込める状態にしてから出力してください。", fromInfo);
            return false;
        }
        const sources = [];
        const unavailable = [];
        for (const path of new Set(paths)) {
            const resolved = this.sourceResolver.resolve(path);
            const entry = resolved?.status === "ready" && isExportableGpxPath(resolved.relativePath)
                ? resolved : null;
            if (entry) sources.push(entry);
            else unavailable.push(path);
        }
        if (unavailable.length) {
            const names = unavailable.slice(0, 4).join("、");
            const more = unavailable.length > 4 ? " ほか" : "";
            this.#message(`出力できないGPX: ${unavailable.length}件（${names}${more}）。` +
                "「更新を確認」などで元フォルダへの接続を確認してください。", fromInfo);
            return false;
        }

        const generation = this.displayState.getLibraryGeneration();
        const job = { abort: new AbortController(), total: sources.length,
            completed: 0, canCancel: Boolean(filename) };
        this.job = job;
        const check = () => {
            job.abort.signal.throwIfAborted();
            if (this.catalog.libraryIdentity !== identity ||
                this.displayState.getLibraryGeneration() !== generation) {
                throw new Error("ライブラリが切り替わったため中止しました。");
            }
            if (this.isBlocked()) throw new Error("Trackの編集が始まったため中止しました。");
        };
        this.#message("GPXの出力を準備中…", fromInfo);
        let sink;
        let result;
        try {
            if (!filename) {
                const entry = sources[0];
                const file = await this.#read(entry, check);
                this.saveDownload(file, entry.relativePath.split("/").at(-1));
            } else {
                const colors = format === FORMATS.gdb
                    ? sources.map(entry => this.resolveTrackColor(entry.relativePath))
                    : null;
                // The picker must be initiated directly in the export click.
                sink = await this.#openSink(filename, format, check);
                check();
                const writer = new format.Writer({ write: sink.write, check,
                    maxBytes: sink.maxBytes });
                for (const [index, entry] of sources.entries()) {
                    this.#message(`${format.label}を作成中: ${job.completed}/${job.total}件 · ${entry.relativePath}`);
                    const file = await this.#read(entry, check);
                    try {
                        if (colors) await writer.add(entry.relativePath, file, colors[index]);
                        else await writer.add(entry.relativePath, file);
                    } catch (error) {
                        check();
                        throw new Error(`${entry.relativePath}: ${error.message}`);
                    }
                    job.completed += 1;
                }
                this.#message(`${format.label}を作成中: ${job.completed}/${job.total}件`);
                result = await writer.finish();
                check();
                job.canCancel = false;
                this.#render();
                await sink.finish();
            }
            const note = [
                result?.substitutedTimeCount && ` 時刻が未記録・無効の${result.substitutedTimeCount}点に仮の時刻を入れました。`,
                result?.missingElevationCount && ` 標高が未記録・無効の${result.missingElevationCount}点は仮の0 mで出力しました。`,
                result?.adaptedNameCount && ` GDBの文字・長さ制限に合わせて${result.adaptedNameCount}件の名前を調整しました。`
            ].filter(Boolean).join("");
            this.#message(`${sources.length}件のエクスポートを完了しました。${note}`, fromInfo);
            return true;
        } catch (error) {
            try { await sink?.abort(); } catch { /* A failed stream may be closed. */ }
            this.#message(job.abort.signal.aborted || error?.name === "AbortError"
                ? "エクスポートを中止しました。"
                : `エクスポートできませんでした。 ${error?.message || ""}`, fromInfo);
            return false;
        } finally {
            this.job = null;
            this.#render();
        }
    }

    async #read(entry, check) {
        check();
        let file;
        try {
            file = await entry.actualFileHandle.getFile();
            if (!file || typeof file.slice !== "function") throw new Error("No File");
        } catch {
            throw new Error(`元のGPXを読み取れません: ${entry.relativePath}`);
        }
        check();
        return file;
    }

    async #openSink(filename, format, check) {
        if (this.pickFile) {
            let handle;
            try {
                handle = await this.pickFile({
                    suggestedName: filename,
                    excludeAcceptAllOption: true,
                    types: [{
                        description: format.label, accept: { [format.mime]: [format.suffix] }
                    }]
                });
            } catch (error) {
                if (!["SecurityError", "NotSupportedError"].includes(error?.name)) throw error;
            }
            check();
            if (handle) {
                if (!handle.name?.toLowerCase().endsWith(format.suffix)) {
                    throw new Error(`${format.label}ファイルを保存先に指定してください。`);
                }
                const stream = await handle.createWritable();
                return {
                    write: bytes => stream.write(bytes),
                    finish: () => stream.close(),
                    abort: () => stream.abort()
                };
            }
        }
        const chunks = [];
        return {
            maxBytes: BROWSER_EXPORT_LIMIT,
            write: bytes => { chunks.push(bytes); },
            finish: () => this.saveDownload(new Blob(chunks, { type: format.mime }), filename),
            abort: () => { chunks.length = 0; }
        };
    }

    #message(message, fromInfo = false) {
        this.message = message;
        if (fromInfo) this.trackInfo.setExportStatus(message);
        this.#render();
    }

    #render() {
        const canSelect = Boolean(this.selectionState.getSelectedPath());
        this.trackInfo.setExportEnabled(!this.job && canSelect);
        this.panel.render({
            message: this.message,
            total: this.job?.total ?? 0,
            completed: this.job?.completed ?? 0,
            busy: Boolean(this.job),
            canSelect,
            canCancel: Boolean(this.job?.canCancel)
        });
    }
}
