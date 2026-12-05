import { validateRoutePoints } from "./TrackRouteService.js";
import { isReservedLibraryFolderName } from "./LibraryReservedFolderPolicy.js";

function xml(value) {
    return String(value).replace(/[&<>"']/g, character => ({
        "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;"
    })[character]);
}

/** Creates only a new GPX under the chosen Library root; never edits a source. */
export default class TrackCreationService {
    async save({ rootHandle, folderPath = "", name, rideDate, points, isCurrent = () => true }) {
        const geometry = validateRoutePoints(points);
        const title = String(name || "").trim();
        if (!title || title.length > 80 || /[<>:"/\\|?*\x00-\x1f]/.test(title) || /[. ]$/.test(title)) {
            throw new Error("Track名を80文字以内で入力してください。ファイル名に使えない文字は使用できません。");
        }
        if (!/^\d{4}-\d{2}-\d{2}$/.test(rideDate) ||
            !Number.isFinite(Date.parse(rideDate)) ||
            new Date(rideDate).toISOString().slice(0, 10) !== rideDate) {
            throw new Error("有効な走行日を指定してください。");
        }
        const parts = folderPath ? folderPath.split("/") : [];
        if (parts.some(part => !part || part === "." || part === ".." ||
            part.includes("\\") || isReservedLibraryFolderName(part))) {
            throw new Error("保存先Folderが不正です。");
        }
        if (!rootHandle?.getFileHandle || !rootHandle?.getDirectoryHandle) {
            throw new Error("書き込み可能なLibraryを開いてください。");
        }
        let permission = await rootHandle.queryPermission({ mode: "readwrite" });
        if (permission !== "granted") permission = await rootHandle.requestPermission({ mode: "readwrite" });
        if (permission !== "granted") throw new Error("保存先への書き込みが許可されませんでした。");
        let folder = rootHandle;
        for (const part of parts) folder = await folder.getDirectoryHandle(part);
        const fileName = `${rideDate.replaceAll("-", "_")}_${title}.gpx`;
        try {
            await folder.getFileHandle(fileName);
            throw new Error("同名のGPXがあります。Track名を変更してください。");
        } catch (error) {
            if (error.name !== "NotFoundError") throw error;
        }
        if (!isCurrent()) throw new Error("Libraryが変更されたため保存を中止しました。");
        // The filename records a date, not an invented observation timestamp.
        const content = `<?xml version="1.0" encoding="UTF-8"?>\n` +
            `<gpx xmlns="http://www.topografix.com/GPX/1/1" version="1.1" creator="TrailBook">` +
            `<metadata><name>${xml(title)}</name><desc>${xml(`走行日: ${rideDate} / 手動復元した道路経路（実測ログではありません）`)}</desc>` +
            `<copyright author="OpenStreetMap contributors"><license>https://opendatacommons.org/licenses/odbl/1-0/</license></copyright>` +
            `<link href="https://routing.openstreetmap.de/"><text>Routing: FOSSGIS / OSRM</text></link></metadata>` +
            `<trk><name>${xml(title)}</name><trkseg>` +
            geometry.map(point => `<trkpt lat="${point.lat}" lon="${point.lng}"/>`).join("") +
            `</trkseg></trk></gpx>\n`;
        const handle = await folder.getFileHandle(fileName, { create: true });
        if ((await handle.getFile()).size !== 0 || !isCurrent()) {
            throw new Error("保存先が変更されました。既存ファイルには書き込みません。");
        }
        let writable;
        try {
            writable = await handle.createWritable();
            await writable.write(content);
            await writable.close();
        } catch (error) {
            await writable?.abort?.().catch(() => {});
            throw error;
        }
        if (await (await handle.getFile()).text() !== content) {
            throw new Error("作成したGPXの検証に失敗しました。保存先を確認してください。");
        }
        return { path: [...parts, fileName].join("/"), fileHandle: handle, fileName };
    }
}
