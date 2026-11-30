const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { JSDOM } = require('jsdom');

const publicDeviceManagerDir = path.join(__dirname, '../renderer/public/device-manager');
const submoduleDeviceManagerDir = path.join(__dirname, '../../eenk/tools/device-manager');
const deviceManagerDir = fs.existsSync(path.join(publicDeviceManagerDir, 'serial-protocol.js'))
    ? publicDeviceManagerDir
    : submoduleDeviceManagerDir;

function loadSerialProtocol(dir) {
    const code = fs.readFileSync(path.join(dir, 'serial-protocol.js'), 'utf8');
    const mod = { exports: {} };
    const ctx = vm.createContext({
        module: mod,
        exports: mod.exports,
        console,
        TextEncoder,
        TextDecoder,
        Uint8Array,
        Uint32Array,
        DataView,
        setTimeout,
        clearTimeout,
        Date,
        Number,
        parseInt,
        Promise,
        Error,
    });
    vm.runInContext(code, ctx);
    return mod.exports;
}

const { EenkSerialProtocol, crc32_le } = loadSerialProtocol(deviceManagerDir);

/**
 * In-memory Web Serial mock port backed by a faithful SerialFileServer simulator
 * supporting both protocol v1 (128 B chunks) and protocol v2 (up to 2048 B chunks,
 * per-chunk CRC, ABORT, atomic temp-file commit).
 */
class MockSerialDevice {
    constructor(options = {}) {
        this.protocolVersion = options.protocolVersion ?? 2;
        this.maxChunkSize = options.maxChunkSize ?? (this.protocolVersion >= 2 ? 2048 : 128);
        this.bootDelaySyncs = options.bootDelaySyncs ?? 0;
        this.bootLogLines = options.bootLogLines ?? [];
        this.corruptChunkOnce = options.corruptChunkOnce ?? null; // chunk index (0-based)
        this.failUploadOnceAtChunk = options.failUploadOnceAtChunk ?? null; // sends ERR IO_ERROR once
        this.dropAckOnceAtChunk = options.dropAckOnceAtChunk ?? null; // silently stalls once
        this.alwaysFailPath = options.alwaysFailPath ?? null;
        this.noSpace = options.noSpace ?? false;
        this.badEchoCrc = options.badEchoCrc ?? false;
        this.corruptVerifySizeFor = options.corruptVerifySizeFor ?? null;

        this.files = new Map(); // path -> Uint8Array
        this.dirs = new Set(['/', '/stories', '/books', '/.eenk_saves']);
        this.syncAttemptsSeen = 0;
        this.uploadAttempts = new Map();
        this.chunkRetriesObserved = 0;

        this._rxBuf = new Uint8Array(0);
        this._mode = 'idle'; // 'idle' | 'cmd' | 'upload_line' | 'upload_bytes' | 'upload_end'
        this._uploadState = null;

        this._txController = null;
        this._closed = false;
        this._encoder = new TextEncoder();
        this._decoder = new TextDecoder();
    }

    createPort() {
        const self = this;
        const readable = new ReadableStream({
            start(controller) {
                self._txController = controller;
            },
            cancel() {
                self._closed = true;
            }
        });

        const writable = new WritableStream({
            write(chunk) {
                if (self._closed) throw new Error('Port closed');
                self._onHostBytes(chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk));
            }
        });

        return {
            readable,
            writable,
            open: async () => { this._closed = false; },
            close: async () => {
                this._closed = true;
                try { this._txController?.close(); } catch (_) { }
            }
        };
    }

    _sendLine(line) {
        if (this._closed || !this._txController) return;
        // Split across small packets (like USB FS 64-byte packets) to exercise chunked framing
        const bytes = this._encoder.encode(line + '\n');
        const mid = Math.max(1, Math.floor(bytes.length / 2));
        this._txController.enqueue(bytes.slice(0, mid));
        if (mid < bytes.length) {
            this._txController.enqueue(bytes.slice(mid));
        }
    }

    _onHostBytes(chunk) {
        const merged = new Uint8Array(this._rxBuf.length + chunk.length);
        merged.set(this._rxBuf, 0);
        merged.set(chunk, this._rxBuf.length);
        this._rxBuf = merged;
        this._processRx();
    }

    _consumeLine() {
        const idx = this._rxBuf.indexOf(10);
        if (idx === -1) return null;
        let line = this._decoder.decode(this._rxBuf.subarray(0, idx));
        if (line.endsWith('\r')) line = line.slice(0, -1);
        this._rxBuf = this._rxBuf.slice(idx + 1);
        return line;
    }

    _processRx() {
        while (true) {
            if (this._mode === 'upload_bytes') {
                const st = this._uploadState;
                if (this._rxBuf.length < st.expectedChunkSize) return;
                const payload = this._rxBuf.slice(0, st.expectedChunkSize);
                this._rxBuf = this._rxBuf.slice(st.expectedChunkSize);

                const chunkIdx = st.chunkIndex;

                // Simulate dropped ACK (stall) once
                if (this.dropAckOnceAtChunk !== null && chunkIdx === this.dropAckOnceAtChunk) {
                    this.dropAckOnceAtChunk = null;
                    this._mode = 'upload_line';
                    return; // No ACK sent; host will timeout & resync
                }

                // Simulate mid-upload IO error once
                if (this.failUploadOnceAtChunk !== null && chunkIdx === this.failUploadOnceAtChunk) {
                    this.failUploadOnceAtChunk = null;
                    this._sendLine('ERR IO_ERROR Disk write failed');
                    this._uploadState = null;
                    this._mode = 'cmd';
                    continue;
                }

                // Simulate single-byte USB corruption once
                let effectivePayload = payload;
                if (this.corruptChunkOnce !== null && chunkIdx === this.corruptChunkOnce) {
                    this.corruptChunkOnce = null;
                    effectivePayload = payload.slice();
                    effectivePayload[0] ^= 0xFF;
                }

                if (st.expectedChunkCrc !== null) {
                    const actualChunkCrc = crc32_le(0, effectivePayload) >>> 0;
                    if (actualChunkCrc !== st.expectedChunkCrc) {
                        this.chunkRetriesObserved++;
                        this._sendLine(
                            `ERR CHUNK_CRC ${st.expectedChunkCrc.toString(16).padStart(8, '0')} ${actualChunkCrc.toString(16).padStart(8, '0')}`
                        );
                        this._mode = 'upload_line';
                        continue;
                    }
                }

                st.chunks.push(effectivePayload);
                st.received += effectivePayload.length;
                st.runningCrc = crc32_le(st.runningCrc, effectivePayload) >>> 0;
                st.chunkIndex++;

                this._sendLine(`OK CHUNK ${st.received}`);
                this._mode = st.received >= st.totalSize ? 'upload_end' : 'upload_line';
                continue;
            }

            const line = this._consumeLine();
            if (line === null) return;

            if (this._mode === 'idle') {
                if (line.endsWith('EENK_SYNC')) {
                    this.syncAttemptsSeen++;
                    if (this.syncAttemptsSeen <= this.bootDelaySyncs) {
                        for (const log of this.bootLogLines) {
                            this._sendLine(log);
                        }
                        continue;
                    }
                    if (this.protocolVersion >= 2) {
                        this._sendLine(`OK EENK 2 1000000000 v0.2.7 ${this.maxChunkSize}`);
                    } else {
                        this._sendLine('OK EENK 1 1000000000 v0.2.0');
                    }
                    this._mode = 'cmd';
                }
                continue;
            }

            if (this._mode === 'upload_line') {
                if (line === '') continue;
                if (line === 'ABORT') {
                    this._uploadState = null;
                    this._mode = 'cmd';
                    if (this.protocolVersion >= 2) {
                        this._sendLine('OK ABORT');
                    } else {
                        this._sendLine('ERR INVALID_CMD Expected CHUNK <size>');
                    }
                    continue;
                }
                const parts = line.split(' ');
                if (parts[0] !== 'CHUNK' || parts.length < 2) {
                    this._sendLine('ERR INVALID_CMD Expected CHUNK <size>');
                    this._uploadState = null;
                    this._mode = 'cmd';
                    continue;
                }
                const sz = parseInt(parts[1], 10);
                const crc = parts.length >= 3 ? (parseInt(parts[2], 16) >>> 0) : null;
                this._uploadState.expectedChunkSize = sz;
                this._uploadState.expectedChunkCrc = crc;
                this._mode = 'upload_bytes';
                continue;
            }

            if (this._mode === 'upload_end') {
                if (line === '') continue;
                if (line === 'ABORT') {
                    this._uploadState = null;
                    this._mode = 'cmd';
                    this._sendLine(this.protocolVersion >= 2 ? 'OK ABORT' : 'ERR INVALID_CMD Expected END');
                    continue;
                }
                const parts = line.split(' ');
                const expectedCrc = parseInt(parts[1], 16) >>> 0;
                const st = this._uploadState;
                this._uploadState = null;
                this._mode = 'cmd';

                if (st.runningCrc !== expectedCrc) {
                    this._sendLine(`ERR CRC_MISMATCH ${expectedCrc.toString(16).padStart(8, '0')} ${st.runningCrc.toString(16).padStart(8, '0')}`);
                    continue;
                }

                const full = new Uint8Array(st.totalSize);
                let off = 0;
                for (const c of st.chunks) {
                    full.set(c, off);
                    off += c.length;
                }
                this.files.set(st.path, full);
                const outCrc = this.badEchoCrc ? ((st.runningCrc ^ 1) >>> 0) : st.runningCrc;
                this._sendLine(`OK UPLOAD ${outCrc.toString(16).padStart(8, '0')}`);
                continue;
            }

            // Command mode
            if (line === '') continue;
            const sp = line.indexOf(' ');
            const cmd = sp === -1 ? line : line.slice(0, sp);
            const args = sp === -1 ? '' : line.slice(sp + 1);

            if (cmd === 'DISCONNECT') {
                this._sendLine('OK BYE');
                this._mode = 'idle';
            } else if (cmd === 'EENK_SYNC') {
                this._sendLine('OK 1000000000');
            } else if (cmd === 'ABORT') {
                this._sendLine(this.protocolVersion >= 2 ? 'OK ABORT' : 'ERR INVALID_CMD ABORT');
            } else if (cmd === 'INFO') {
                this._sendLine('OK INFO 15000000000 500000000 14500000000');
            } else if (cmd === 'MKDIR') {
                this.dirs.add(args);
                this._sendLine('OK MKDIR');
            } else if (cmd === 'DELETE') {
                const deleted = this.files.delete(args) || this.dirs.delete(args);
                for (const k of Array.from(this.files.keys())) {
                    if (k.startsWith(args + '/')) this.files.delete(k);
                }
                for (const d of Array.from(this.dirs)) {
                    if (d.startsWith(args + '/')) this.dirs.delete(d);
                }
                this._sendLine(deleted ? 'OK DELETE' : 'ERR_NOT_FOUND File does not exist');
            } else if (cmd === 'LIST') {
                if (!this.dirs.has(args)) {
                    this._sendLine(`ERR NOT_FOUND ${args}`);
                    continue;
                }
                const prefix = args === '/' ? '/' : args + '/';
                const seenDirs = new Set();
                for (const d of this.dirs) {
                    if (d.startsWith(prefix)) {
                        const rest = d.slice(prefix.length);
                        if (rest && !rest.includes('/')) {
                            seenDirs.add(rest);
                            this._sendLine(`FILE D 0 ${rest}`);
                        }
                    }
                }
                for (const [fPath, data] of this.files.entries()) {
                    if (fPath.startsWith(prefix)) {
                        const rest = fPath.slice(prefix.length);
                        if (rest && !rest.includes('/')) {
                            const reportedSize = (this.corruptVerifySizeFor === fPath)
                                ? Math.max(0, data.length - 10)
                                : data.length;
                            this._sendLine(`FILE F ${reportedSize} ${rest}`);
                        }
                    }
                }
                this._sendLine('END');
            } else if (cmd === 'UPLOAD') {
                const lastSp = args.lastIndexOf(' ');
                const filePath = args.slice(0, lastSp);
                const totalSize = parseInt(args.slice(lastSp + 1), 10);
                this.uploadAttempts.set(filePath, (this.uploadAttempts.get(filePath) || 0) + 1);

                if (this.noSpace) {
                    this._sendLine('ERR_NOSPACE Not enough storage space');
                    continue;
                }
                if (this.alwaysFailPath && filePath === this.alwaysFailPath) {
                    this._sendLine('ERR IO_ERROR Simulated permanent write error');
                    continue;
                }
                const parent = filePath.slice(0, filePath.lastIndexOf('/')) || '/';
                this.dirs.add(parent);
                this._uploadState = {
                    path: filePath,
                    totalSize,
                    received: 0,
                    runningCrc: 0,
                    chunks: [],
                    chunkIndex: 0,
                    expectedChunkSize: 0,
                    expectedChunkCrc: null,
                };
                this._sendLine('OK READY');
                this._mode = totalSize === 0 ? 'upload_end' : 'upload_line';
            } else {
                this._sendLine(`ERR INVALID_CMD ${cmd}`);
            }
        }
    }
}

function makePatternBuffer(size, seed = 17) {
    const out = new Uint8Array(size);
    let x = seed >>> 0;
    for (let i = 0; i < size; i++) {
        x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
        out[i] = (x >>> 24) & 0xFF;
    }
    return out;
}

function makeFakeStoryBin(title, payloadSize = 4096) {
    const buf = makePatternBuffer(128 + payloadSize, title.length + 1);
    buf.fill(0, 0, 128);
    const enc = new TextEncoder();
    buf.set(enc.encode('eenk'), 0);
    const view = new DataView(buf.buffer);
    view.setUint16(4, 1, true); // version 1
    const titleBytes = enc.encode(title).subarray(0, 63);
    buf.set(titleBytes, 8);
    const authorBytes = enc.encode('Test Author').subarray(0, 31);
    buf.set(authorBytes, 72);
    view.setUint32(104, 1700000000, true);
    return buf;
}

describe('EenkSerialProtocol reliability & recovery', function () {
    this.timeout(15000);

    it('connects cleanly through boot log spam and delayed boot without zombie reader desync', async function () {
        const device = new MockSerialDevice({
            protocolVersion: 2,
            maxChunkSize: 2048,
            bootDelaySyncs: 2,
            bootLogLines: [
                '=== eenk Interactive Fiction Runtime ===',
                '[SDMMC] SD_MMC mounted successfully at /sdcard (1-bit)',
                '[Boot] MENU: SD mounted OK.'
            ]
        });
        const proto = new EenkSerialProtocol();
        const info = await proto.connect(device.createPort());

        assert.strictEqual(info.version, '2');
        assert.strictEqual(info.maxChunkSize, 2048);

        // Immediately issue several commands — a zombie reader would steal lines here
        const sd = await proto.getInfo();
        assert.strictEqual(sd.total, 15000000000);
        const stories = await proto.listFiles('/stories');
        assert.strictEqual(stories.length, 0);

        await proto.disconnect();
        assert.strictEqual(device._mode, 'idle', 'DISCONNECT must be transmitted so device exits command mode');
    });

    it('transfers a 750 KB file byte-for-byte on protocol v2 (2048 B chunks)', async function () {
        const device = new MockSerialDevice({ protocolVersion: 2, maxChunkSize: 2048 });
        const proto = new EenkSerialProtocol();
        await proto.connect(device.createPort());

        const data = makePatternBuffer(750 * 1024, 42);
        let lastTransferred = 0;
        await proto.uploadFile('/stories/lone_wolf_1/story.media', data, (done, total) => {
            assert.strictEqual(total, data.length);
            lastTransferred = done;
        });

        assert.strictEqual(lastTransferred, data.length);
        const stored = device.files.get('/stories/lone_wolf_1/story.media');
        assert.ok(stored, 'file stored on device');
        assert.strictEqual(Buffer.compare(Buffer.from(stored), Buffer.from(data)), 0);

        await proto.disconnect();
    });

    it('transfers a 200 KB file byte-for-byte on legacy protocol v1 (128 B chunks)', async function () {
        const device = new MockSerialDevice({ protocolVersion: 1 });
        const proto = new EenkSerialProtocol();
        const res = await proto.connect(device.createPort());
        assert.strictEqual(res.maxChunkSize, 128);

        const data = makePatternBuffer(200 * 1024, 99);
        await proto.uploadFile('/stories/legacy_story/story.bin', data);

        const stored = device.files.get('/stories/legacy_story/story.bin');
        assert.ok(stored);
        assert.strictEqual(Buffer.compare(Buffer.from(stored), Buffer.from(data)), 0);

        await proto.disconnect();
    });

    it('recovers instantly from a corrupted chunk on v2 via per-chunk CRC retry', async function () {
        const device = new MockSerialDevice({
            protocolVersion: 2,
            maxChunkSize: 1024,
            corruptChunkOnce: 5,
        });
        const proto = new EenkSerialProtocol();
        await proto.connect(device.createPort());

        const data = makePatternBuffer(32 * 1024, 7);
        await proto.uploadFile('/stories/corrupt_test/story.bin', data);

        assert.strictEqual(device.chunkRetriesObserved, 1);
        assert.strictEqual(device.uploadAttempts.get('/stories/corrupt_test/story.bin'), 1, 'should not need whole-file restart');
        const stored = device.files.get('/stories/corrupt_test/story.bin');
        assert.strictEqual(Buffer.compare(Buffer.from(stored), Buffer.from(data)), 0);

        await proto.disconnect();
    });

    it('recovers from a mid-upload IO error via resync and automatic file retry (v1 & v2)', async function () {
        for (const ver of [1, 2]) {
            const device = new MockSerialDevice({
                protocolVersion: ver,
                failUploadOnceAtChunk: 3,
            });
            const proto = new EenkSerialProtocol();
            await proto.connect(device.createPort());

            const data = makePatternBuffer(16 * 1024, 13 + ver);
            await proto.uploadFile('/stories/retry_test/story.bin', data);

            assert.strictEqual(device.uploadAttempts.get('/stories/retry_test/story.bin'), 2);
            const stored = device.files.get('/stories/retry_test/story.bin');
            assert.strictEqual(Buffer.compare(Buffer.from(stored), Buffer.from(data)), 0);

            await proto.disconnect();
        }
    });

    it('fails immediately on non-retryable ERR_NOSPACE without retrying', async function () {
        const device = new MockSerialDevice({ protocolVersion: 2, noSpace: true });
        const proto = new EenkSerialProtocol();
        await proto.connect(device.createPort());

        const data = makePatternBuffer(4096, 3);
        let caught = null;
        try {
            await proto.uploadFile('/stories/full/story.bin', data);
        } catch (err) {
            caught = err;
        }
        assert.ok(caught, 'expected upload to throw');
        assert.ok(caught.message.includes('ERR_NOSPACE'));
        assert.strictEqual(device.uploadAttempts.get('/stories/full/story.bin'), 1);

        await proto.disconnect();
    });

    it('rejects upload when device echoes mismatched final CRC', async function () {
        const device = new MockSerialDevice({ protocolVersion: 2, badEchoCrc: true });
        const proto = new EenkSerialProtocol();
        await proto.connect(device.createPort());

        const data = makePatternBuffer(4096, 5);
        let caught = null;
        try {
            await proto.uploadFile('/stories/bad_crc/story.bin', data, null, { maxRetries: 0 });
        } catch (err) {
            caught = err;
        }
        assert.ok(caught, 'expected CRC mismatch error');
        assert.ok(caught.message.includes('CRC mismatch'));

        await proto.disconnect();
    });

    it('recovers from a dropped ACK timeout mid-upload via ABORT + resync (v1 & v2)', async function () {
        for (const ver of [1, 2]) {
            const device = new MockSerialDevice({
                protocolVersion: ver,
                dropAckOnceAtChunk: 2,
            });
            const proto = new EenkSerialProtocol();
            await proto.connect(device.createPort());

            const data = makePatternBuffer(16 * 1024, 55 + ver);
            await proto.uploadFile('/stories/timeout_test/story.bin', data, null, { readTimeoutMs: 120 });

            assert.strictEqual(device.uploadAttempts.get('/stories/timeout_test/story.bin'), 2);
            const stored = device.files.get('/stories/timeout_test/story.bin');
            assert.strictEqual(Buffer.compare(Buffer.from(stored), Buffer.from(data)), 0);

            await proto.disconnect();
        }
    });

    it('handles spaces in EPUB paths cleanly', async function () {
        const device = new MockSerialDevice({ protocolVersion: 2 });
        const proto = new EenkSerialProtocol();
        await proto.connect(device.createPort());

        const data = makePatternBuffer(8192, 11);
        await proto.uploadFile('/books/The Lone Wolf Omnibus.epub', data);
        const stored = device.files.get('/books/The Lone Wolf Omnibus.epub');
        assert.ok(stored);
        assert.strictEqual(Buffer.compare(Buffer.from(stored), Buffer.from(data)), 0);

        await proto.disconnect();
    });
});

describe('Device Manager upload failure reporting & verification', function () {
    this.timeout(15000);

    function createDeviceManagerHarness(device) {
        const htmlPath = path.join(deviceManagerDir, 'index.html');
        const dmJsPath = path.join(deviceManagerDir, 'device-manager.js');
        const zipJsPath = path.join(deviceManagerDir, 'zip-unpacker.js');
        const serialJsPath = path.join(deviceManagerDir, 'serial-protocol.js');

        const html = fs.readFileSync(htmlPath, 'utf8');
        const dom = new JSDOM(html, { url: 'http://localhost/device-manager/index.html', runScripts: 'outside-only' });
        const win = dom.window;

        // Stub canvas 2D context for 1-bit cover preview
        win.HTMLCanvasElement.prototype.getContext = () => ({
            createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
            putImageData: () => { },
        });
        win.TextEncoder = TextEncoder;
        win.TextDecoder = TextDecoder;
        win.DecompressionStream = DecompressionStream;
        win.URL.createObjectURL = () => 'blob:mock';
        win.URL.revokeObjectURL = () => { };
        win.navigator.serial = {
            requestPort: async () => device.createPort(),
        };

        const ctx = dom.getInternalVMContext();
        vm.runInContext(fs.readFileSync(serialJsPath, 'utf8'), ctx);
        vm.runInContext(fs.readFileSync(zipJsPath, 'utf8'), ctx);
        vm.runInContext(fs.readFileSync(dmJsPath, 'utf8'), ctx);

        return { dom, win, ctx };
    }

    it('never shows uploadSuccess and cleans up partial folder when story.media fails during preloaded upload', async function () {
        const device = new MockSerialDevice({
            protocolVersion: 2,
            alwaysFailPath: '/stories/lone_wolf_2_fire_on_the_water/story.media',
        });
        const { win, ctx } = createDeviceManagerHarness(device);

        await vm.runInContext('connect()', ctx);

        const binData = makeFakeStoryBin('Lone Wolf 2: Fire on the Water', 4096);
        const mediaData = makePatternBuffer(4096, 88);

        win._testBin = binData;
        win._testMedia = mediaData;
        await vm.runInContext(`
            setState({
                preloadedStory: {
                    title: 'Lone Wolf 2: Fire on the Water',
                    author: 'Joe Dever',
                    compileTime: 1700000000,
                    fontName: '',
                    folderName: 'lone_wolf_2_fire_on_the_water',
                    binData: window._testBin,
                    binName: 'lonewolf02.bin',
                    sidecars: [{ name: 'lonewolf02.media', data: window._testMedia }],
                    coverBitmap: null,
                    coverImgUrl: null,
                    rawBlobUrl: null,
                    sourceFileName: 'lonewolf02.eenk'
                }
            });
            executePreloadedUpload();
        `, ctx);

        const state = vm.runInContext('state', ctx);
        assert.strictEqual(state.uploadSuccess, null, 'MUST NOT show Installed! success card when media failed');
        assert.ok(state.error && state.error.includes('lonewolf02.media'), `expected detailed error naming failed file, got: ${state.error}`);
        assert.ok(state.preloadedStory !== null, 'preloaded story card should remain open so user can retry');
        assert.strictEqual(device.files.has('/stories/lone_wolf_2_fire_on_the_water/story.bin'), false, 'partial new folder should be cleaned up');
        assert.strictEqual(device.dirs.has('/stories/lone_wolf_2_fire_on_the_water'), false, 'partial empty directory should be cleaned up');

        await vm.runInContext('disconnect()', ctx);
    });

    it('detects and reports post-upload size mismatch via LIST verification', async function () {
        const device = new MockSerialDevice({
            protocolVersion: 2,
            corruptVerifySizeFor: '/stories/verify_story/story.bin',
        });
        const { win, ctx } = createDeviceManagerHarness(device);

        await vm.runInContext('connect()', ctx);

        win._testBin = makeFakeStoryBin('Verify Story', 2048);
        const res = await vm.runInContext(`
            executeUpload({ name: 'verify.bin' }, window._testBin, [])
        `, ctx);

        assert.strictEqual(res.ok, false);
        assert.ok(res.error.includes('size mismatch'), `expected size mismatch error, got: ${res.error}`);
        const state = vm.runInContext('state', ctx);
        assert.strictEqual(state.uploadSuccess, null);

        await vm.runInContext('disconnect()', ctx);
    });

    it('uploads multiple .eenk packages in a batch and reports partial failures accurately', async function () {
        // Minimal STORE-only ZIP builder for test .eenk packages
        function makeStoredZip(entries) {
            const parts = [];
            const central = [];
            let offset = 0;
            const enc = new TextEncoder();
            for (const { name, data } of entries) {
                const nameBytes = enc.encode(name);
                const crc = crc32_le(0, data) >>> 0;
                const local = new Uint8Array(30 + nameBytes.length);
                const lv = new DataView(local.buffer);
                lv.setUint32(0, 0x04034B50, true);
                lv.setUint16(4, 20, true);
                lv.setUint16(8, 0, true); // STORE
                lv.setUint32(14, crc, true);
                lv.setUint32(18, data.length, true);
                lv.setUint32(22, data.length, true);
                lv.setUint16(26, nameBytes.length, true);
                local.set(nameBytes, 30);
                parts.push(local, data);

                const cd = new Uint8Array(46 + nameBytes.length);
                const cv = new DataView(cd.buffer);
                cv.setUint32(0, 0x02014B50, true);
                cv.setUint16(4, 20, true);
                cv.setUint16(6, 20, true);
                cv.setUint16(10, 0, true);
                cv.setUint32(16, crc, true);
                cv.setUint32(20, data.length, true);
                cv.setUint32(24, data.length, true);
                cv.setUint16(28, nameBytes.length, true);
                cv.setUint32(42, offset, true);
                cd.set(nameBytes, 46);
                central.push(cd);

                offset += local.length + data.length;
            }
            const cdOffset = offset;
            const cdSize = central.reduce((s, c) => s + c.length, 0);
            const eocd = new Uint8Array(22);
            const ev = new DataView(eocd.buffer);
            ev.setUint32(0, 0x06054B50, true);
            ev.setUint16(8, entries.length, true);
            ev.setUint16(10, entries.length, true);
            ev.setUint32(12, cdSize, true);
            ev.setUint32(16, cdOffset, true);

            const totalLen = offset + cdSize + 22;
            const out = new Uint8Array(totalLen);
            let p = 0;
            for (const part of [...parts, ...central, eocd]) {
                out.set(part, p);
                p += part.length;
            }
            return out;
        }

        const device = new MockSerialDevice({
            protocolVersion: 2,
            alwaysFailPath: '/stories/batch_book_2/story.media',
        });
        const { win, ctx } = createDeviceManagerHarness(device);
        await vm.runInContext('connect()', ctx);

        const mkPkgFile = (fileName, title) => {
            const zip = makeStoredZip([
                { name: 'story.bin', data: makeFakeStoryBin(title, 2048) },
                { name: 'story.media', data: makePatternBuffer(2048, title.length) },
            ]);
            return {
                name: fileName,
                arrayBuffer: async () => zip.buffer.slice(zip.byteOffset, zip.byteOffset + zip.byteLength),
            };
        };

        win._testPkgs = [
            mkPkgFile('book1.eenk', 'Batch Book 1'),
            mkPkgFile('book2.eenk', 'Batch Book 2'),
            mkPkgFile('book3.eenk', 'Batch Book 3'),
        ];

        await vm.runInContext('executeBatchPackages(window._testPkgs)', ctx);

        const state = vm.runInContext('state', ctx);
        assert.strictEqual(state.uploadSuccess, null, 'partial batch failure must NOT show success card');
        assert.ok(state.error && state.error.includes('Uploaded 2/3 stories'), `unexpected error: ${state.error}`);
        assert.ok(state.error.includes('Batch Book 2'), `error should name failed book: ${state.error}`);
        assert.strictEqual(device.files.has('/stories/batch_book_1/story.bin'), true);
        assert.strictEqual(device.files.has('/stories/batch_book_1/story.media'), true);
        assert.strictEqual(device.files.has('/stories/batch_book_2/story.bin'), false, 'failed book 2 should be cleaned up');
        assert.strictEqual(device.files.has('/stories/batch_book_3/story.bin'), true);
        assert.strictEqual(device.files.has('/stories/batch_book_3/story.media'), true);

        await vm.runInContext('disconnect()', ctx);
    });
});
