const MAX_BYTES = 0xfffffffe;
const MAX_FILES = 0xfffe;
const CHUNK_SIZE = 256 * 1024;
const UTF8_FLAG = 1 << 11;
const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, index) => {
    let crc = index;
    for (let bit = 0; bit < 8; bit += 1) {
        crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
    }
    return crc;
});

function updateCrc(crc, bytes) {
    for (let index = 0; index < bytes.length; index += 1) {
        crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ bytes[index]) & 255];
    }
    return crc;
}

export function isExportableGpxPath(path) {
    return typeof path === "string" && /\.gpx$/i.test(path) &&
        !/[\\<>:"|?*\x00-\x1f]/.test(path) &&
        path.split("/").every(part => part && !/[. ]$/.test(part));
}

function record(length, signature, populate, suffix) {
    const bytes = new Uint8Array(length + (suffix?.length || 0));
    const view = new DataView(bytes.buffer);
    const short = (offset, value) => view.setUint16(offset, value, true);
    const long = (offset, value) => view.setUint32(offset, value, true);
    long(0, signature);
    populate(short, long);
    if (suffix) bytes.set(suffix, length);
    return bytes;
}

function timestamp(file) {
    const date = new Date(file.lastModified);
    const year = date.getFullYear();
    if (!(year >= 1980 && year <= 2107)) return { date: 33, time: 0 };
    return {
        date: ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
        time: (date.getHours() << 11) | (date.getMinutes() << 5) |
            (date.getSeconds() >> 1)
    };
}

/** UTF-8 ZIP32, with each GPX stored byte-for-byte and no compression. */
export default class StoredZipWriter {
    constructor({ write, check = () => {}, maxBytes = MAX_BYTES }) {
        this.write = write;
        this.check = check;
        this.maxBytes = Math.min(maxBytes, MAX_BYTES);
        this.bytes = 0;
        this.directoryBytes = 0;
        this.directory = [];
        this.paths = new Set();
        this.finished = false;
    }

    async add(path, file) {
        if (this.finished || !isExportableGpxPath(path) || this.paths.has(path)) {
            throw new Error("安全なGPXファイル名として出力できません。");
        }
        const name = new TextEncoder().encode(path);
        const size = file.size;
        const centralSize = 46 + name.length;
        if (
            !Number.isSafeInteger(size) || size < 0 ||
            name.length > 0xffff || this.directory.length >= MAX_FILES ||
            this.bytes + 30 + name.length + size + this.directoryBytes +
                centralSize + 22 > this.maxBytes
        ) {
            throw new Error("ZIPの上限を超えます。対象を絞って再試行してください。");
        }
        const offset = this.bytes;
        const stamp = timestamp(file);
        let crc = 0xffffffff;
        // Put the CRC in the local header, so readers need no data descriptor
        // for these uncompressed entries. Both passes use the same File.
        for await (const chunk of this.#chunks(file)) {
            crc = updateCrc(crc, chunk);
        }
        crc = (crc ^ 0xffffffff) >>> 0;
        const fields = (shift, short, long) => {
            short(4 + shift, 20);
            short(6 + shift, UTF8_FLAG);
            short(10 + shift, stamp.time);
            short(12 + shift, stamp.date);
            long(14 + shift, crc);
            long(18 + shift, size);
            long(22 + shift, size);
            short(26 + shift, name.length);
        };
        await this.#write(record(30, 0x04034b50, (short, long) => {
            fields(0, short, long);
        }, name));
        let writtenCrc = 0xffffffff;
        for await (const chunk of this.#chunks(file)) {
            writtenCrc = updateCrc(writtenCrc, chunk);
            await this.#write(chunk);
        }
        if (((writtenCrc ^ 0xffffffff) >>> 0) !== crc) {
            throw new Error("出力中にGPXの内容が変わったため中止しました。");
        }
        this.directory.push(record(46, 0x02014b50, (short, long) => {
            short(4, 20);
            fields(2, short, long);
            long(42, offset);
        }, name));
        this.directoryBytes += centralSize;
        this.paths.add(path);
    }

    async finish() {
        if (this.finished) throw new Error("ZIPの出力はすでに完了しています。");
        this.finished = true;
        const start = this.bytes;
        for (const header of this.directory) await this.#write(header);
        await this.#write(record(22, 0x06054b50, (short, long) => {
            short(8, this.directory.length);
            short(10, this.directory.length);
            long(12, this.directoryBytes);
            long(16, start);
        }));
    }

    async *#chunks(file) {
        for (let offset = 0; offset < file.size; offset += CHUNK_SIZE) {
            this.check();
            const size = Math.min(CHUNK_SIZE, file.size - offset);
            const chunk = new Uint8Array(await file.slice(offset, offset + size).arrayBuffer());
            this.check();
            if (chunk.length !== size) throw new Error("書き出し中にGPXを読み取れませんでした。");
            yield chunk;
        }
    }

    async #write(bytes) {
        this.check();
        await this.write(bytes);
        this.bytes += bytes.length;
    }
}
