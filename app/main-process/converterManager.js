/**
 * converterManager.js
 * Orchestrates gamebook / story conversion pipelines using an ephemeral temporary
 * directory that is ALWAYS deleted on completion, failure, or cancellation:
 *   1. Download fresh converter scripts from the recipe repository (GitHub zip)
 *   2. Download & extract source materials for selected books into the temp dir
 *   3. Run conversion runtime (Pyodide WASM worker) in an isolated temp workspace
 *   4. Export either:
 *        - 'eenk': compile via eenkCompiler.compileEenk() and write ONLY the .eenk
 *                  package into the user's destination folder
 *        - 'ink':  export a self-contained, portable Ink project folder with external
 *                  includes copied locally and INCLUDE paths rewritten
 *   5. Delete all temporary downloaded sources, scripts, and intermediate artifacts
 *      so no copyrighted raw material or build clutter remains on disk.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { Worker } = require('worker_threads');
const { app, ipcMain, dialog, shell } = require('electron');
const { compileEenk } = require('./eenkCompiler');
const { getCatalog, findRecipe, findItem } = require('./converterCatalog');

let pyodideWorker = null;
let activeAbortController = null;
let activeJobId = 0;

// ── Paths & Utilities ────────────────────────────────────────────────────────

function getWorkerScriptPath() {
    const raw = path.join(__dirname, 'pyodideWorker.js');
    // When packaged inside app.asar, worker_threads needs the unpacked path
    return raw.replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
}

function assertInsideDir(rootDir, targetPath, label = 'path') {
    const resolvedRoot = path.resolve(rootDir);
    const resolvedTarget = path.resolve(targetPath);
    if (resolvedTarget !== resolvedRoot && !resolvedTarget.startsWith(resolvedRoot + path.sep)) {
        throw new Error(`Refusing to write ${label} outside target directory: ${targetPath}`);
    }
    return resolvedTarget;
}

/**
 * Pure Node.js ZIP extractor using built-in zlib (supports STORE + DEFLATE).
 * Reads the Central Directory so ZIPs with streaming data descriptors work reliably.
 */
function extractZipBuffer(buf, destDir, options = {}) {
    const { stripTopDir = false } = options;
    fs.mkdirSync(destDir, { recursive: true });

    let eocdOffset = -1;
    const minEocd = Math.max(0, buf.length - 65557);
    for (let i = buf.length - 22; i >= minEocd; i--) {
        if (buf.readUInt32LE(i) === 0x06054b50) {
            eocdOffset = i;
            break;
        }
    }
    if (eocdOffset === -1) {
        throw new Error('Invalid ZIP archive: EOCD signature not found');
    }

    const totalEntries = buf.readUInt16LE(eocdOffset + 10);
    const centralDirOffset = buf.readUInt32LE(eocdOffset + 16);

    let cdPos = centralDirOffset;
    let extractedCount = 0;

    for (let idx = 0; idx < totalEntries; idx++) {
        if (buf.readUInt32LE(cdPos) !== 0x02014b50) {
            throw new Error('Invalid ZIP archive: corrupt central directory header');
        }
        const compMethod = buf.readUInt16LE(cdPos + 10);
        const compSize = buf.readUInt32LE(cdPos + 20);
        const nameLen = buf.readUInt16LE(cdPos + 28);
        const extraLen = buf.readUInt16LE(cdPos + 30);
        const commentLen = buf.readUInt16LE(cdPos + 32);
        const localHeaderOffset = buf.readUInt32LE(cdPos + 42);

        let entryName = buf.toString('utf8', cdPos + 46, cdPos + 46 + nameLen).replace(/\\/g, '/');
        cdPos += 46 + nameLen + extraLen + commentLen;

        if (stripTopDir) {
            const firstSlash = entryName.indexOf('/');
            if (firstSlash === -1) continue;
            entryName = entryName.slice(firstSlash + 1);
            if (!entryName) continue;
        }

        const outPath = assertInsideDir(destDir, path.join(destDir, entryName), 'ZIP entry');

        if (entryName.endsWith('/')) {
            fs.mkdirSync(outPath, { recursive: true });
            continue;
        }

        if (buf.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
            throw new Error(`Invalid ZIP archive: corrupt local header for ${entryName}`);
        }
        const localNameLen = buf.readUInt16LE(localHeaderOffset + 26);
        const localExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
        const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
        const compressedData = buf.subarray(dataStart, dataStart + compSize);

        let fileData;
        if (compMethod === 0) {
            fileData = compressedData;
        } else if (compMethod === 8) {
            fileData = zlib.inflateRawSync(compressedData);
        } else {
            throw new Error(`Unsupported ZIP compression method ${compMethod} for ${entryName}`);
        }

        fs.mkdirSync(path.dirname(outPath), { recursive: true });
        fs.writeFileSync(outPath, fileData);
        extractedCount++;
    }

    return extractedCount;
}

function copyDirRecursive(src, dst, skipNames = new Set()) {
    fs.mkdirSync(dst, { recursive: true });
    for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
        if (skipNames.has(entry.name)) continue;
        const sp = path.join(src, entry.name);
        const dp = path.join(dst, entry.name);
        if (entry.isDirectory()) {
            copyDirRecursive(sp, dp, skipNames);
        } else {
            fs.copyFileSync(sp, dp);
        }
    }
}

async function downloadFile(url, destPath, onProgress, signal) {
    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    const tmpPath = destPath + '.tmp';

    let lastErr = null;
    for (let attempt = 1; attempt <= 3; attempt++) {
        if (signal && signal.aborted) {
            throw new Error('Cancelled');
        }
        try {
            const resp = await fetch(url, { redirect: 'follow', signal });
            if (!resp.ok) {
                throw new Error(`HTTP ${resp.status} ${resp.statusText} for ${url}`);
            }
            const totalBytes = Number(resp.headers.get('content-length') || 0);
            const chunks = [];
            let received = 0;

            if (resp.body && typeof resp.body.getReader === 'function') {
                const reader = resp.body.getReader();
                while (true) {
                    const { done, value } = await reader.read();
                    if (done) break;
                    chunks.push(Buffer.from(value));
                    received += value.byteLength;
                    if (onProgress && totalBytes > 0) {
                        onProgress(received, totalBytes);
                    }
                }
            } else {
                const ab = await resp.arrayBuffer();
                chunks.push(Buffer.from(ab));
                received = ab.byteLength;
            }

            const fullBuf = Buffer.concat(chunks);
            fs.writeFileSync(tmpPath, fullBuf);
            fs.renameSync(tmpPath, destPath);
            return fullBuf;
        } catch (err) {
            try { fs.rmSync(tmpPath, { force: true }); } catch (_) {}
            if (err.name === 'AbortError' || (signal && signal.aborted)) {
                throw new Error('Cancelled');
            }
            lastErr = err;
            if (attempt < 3) {
                await new Promise(r => setTimeout(r, 1000 * attempt));
            }
        }
    }
    throw lastErr;
}

// ── Pyodide Worker Management ────────────────────────────────────────────────

function ensureWorker() {
    if (pyodideWorker) return pyodideWorker;
    pyodideWorker = new Worker(getWorkerScriptPath());
    pyodideWorker.on('exit', () => {
        pyodideWorker = null;
    });
    return pyodideWorker;
}

function shutdownWorker() {
    if (pyodideWorker) {
        try { pyodideWorker.terminate(); } catch (_) {}
        pyodideWorker = null;
    }
}

function runInPyodide({ workDir, materialsDir, entrypoint, args, env, onLog, signal }) {
    return new Promise((resolve, reject) => {
        if (signal && signal.aborted) {
            return reject(new Error('Cancelled'));
        }
        const worker = ensureWorker();
        const id = ++activeJobId;

        const cleanup = () => {
            worker.off('message', onMessage);
            worker.off('error', onError);
            if (signal) signal.removeEventListener('abort', onAbort);
        };

        const onAbort = () => {
            cleanup();
            shutdownWorker();
            reject(new Error('Cancelled'));
        };

        const onMessage = (msg) => {
            if (!msg || msg.id !== id) return;
            if (msg.type === 'log') {
                if (onLog) onLog(msg.text);
            } else if (msg.type === 'done') {
                cleanup();
                if (msg.exitCode === 0) resolve();
                else reject(new Error(`Converter script exited with code ${msg.exitCode}`));
            } else if (msg.type === 'error') {
                cleanup();
                reject(new Error(msg.error || 'Pyodide execution failed'));
            }
        };

        const onError = (err) => {
            cleanup();
            shutdownWorker();
            reject(err);
        };

        worker.on('message', onMessage);
        worker.on('error', onError);
        if (signal) signal.addEventListener('abort', onAbort, { once: true });

        worker.postMessage({ type: 'run', id, workDir, materialsDir, entrypoint, args, env });
    });
}

// ── Ephemeral Repo & Materials Fetching ──────────────────────────────────────

async function fetchRecipeRepo(recipe, repoDir, emitLog, signal) {
    if (recipe.source.type === 'local') {
        const localPath = recipe.source.path;
        if (!localPath || !fs.existsSync(localPath)) {
            throw new Error(`Local converter path not found: ${localPath || '(empty)'}`);
        }
        emitLog(`Using local converter scripts from ${localPath}`);
        return localPath;
    }

    if (recipe.source.type === 'github') {
        const ref = recipe.source.ref || 'main';
        const url = `https://github.com/${recipe.source.repo}/archive/refs/heads/${ref}.zip`;
        emitLog(`Downloading latest converter scripts from ${recipe.source.repo} (${ref})...`);

        const zipPath = `${repoDir}.zip`;
        const zipBuf = await downloadFile(url, zipPath, null, signal);
        extractZipBuffer(zipBuf, repoDir, { stripTopDir: true });
        try { fs.rmSync(zipPath, { force: true }); } catch (_) {}
        emitLog(`Converter scripts ready.`);
        return repoDir;
    }

    throw new Error(`Unsupported recipe source type: ${recipe.source.type}`);
}

async function fetchItemMaterials(item, materialsDir, emitLog, emitSubProgress, signal) {
    fs.mkdirSync(materialsDir, { recursive: true });

    const downloads = item.downloads || [];
    for (let i = 0; i < downloads.length; i++) {
        const dl = downloads[i];
        const destPath = assertInsideDir(materialsDir, path.join(materialsDir, dl.dest), 'download');

        emitLog(`Downloading ${path.basename(destPath)}...`);
        await downloadFile(dl.url, destPath, (received, total) => {
            if (emitSubProgress) emitSubProgress(i, downloads.length, received / total);
        }, signal);

        if (dl.extractTo) {
            const extractDir = assertInsideDir(materialsDir, path.join(materialsDir, dl.extractTo), 'extract target');
            emitLog(`Extracting ${path.basename(destPath)}...`);
            const zipBuf = fs.readFileSync(destPath);
            extractZipBuffer(zipBuf, extractDir, { stripTopDir: false });
        }
    }

    return materialsDir;
}

// ── Portable Ink Project Exporter ────────────────────────────────────────────

/**
 * Exports a generated Ink project into a standalone directory with zero parent
 * (`../`) include escapes so it can be opened directly in eenky from anywhere.
 */
function exportPortableInkProject(srcMainInkPath, destProjectDir, options = {}) {
    const { outputName = null } = options;
    const srcDir = path.dirname(path.resolve(srcMainInkPath));
    const finalMainName = (outputName ? `${outputName}.ink` : path.basename(srcMainInkPath));

    fs.mkdirSync(destProjectDir, { recursive: true });

    const mainBasename = path.basename(srcMainInkPath);
    const assetExts = new Set(['.png', '.jpg', '.jpeg', '.ink']);
    for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
        if (!entry.isFile()) continue;
        const ext = path.extname(entry.name).toLowerCase();
        if (!assetExts.has(ext)) continue;
        if (entry.name === mainBasename) continue;
        fs.copyFileSync(path.join(srcDir, entry.name), path.join(destProjectDir, entry.name));
    }

    const copiedExternal = new Map();

    function rewriteAndCopyInk(absSrcPath, absDestPath) {
        let content = fs.readFileSync(absSrcPath, 'utf8');
        const fileDir = path.dirname(absSrcPath);
        const destFileDir = path.dirname(absDestPath);

        content = content.replace(/^([ \t]*INCLUDE[ \t]+)([^\r\n]+)$/gm, (fullMatch, prefix, rawTarget) => {
            const trimmed = rawTarget.trim();
            const resolvedTarget = path.resolve(fileDir, trimmed);
            if (!fs.existsSync(resolvedTarget)) {
                return fullMatch;
            }

            const relFromSrcDir = path.relative(srcDir, resolvedTarget);
            const isExternal = relFromSrcDir.startsWith('..') || path.isAbsolute(relFromSrcDir);

            let localDestPath;
            if (!isExternal) {
                localDestPath = path.join(destProjectDir, relFromSrcDir);
                if (!copiedExternal.has(resolvedTarget)) {
                    copiedExternal.set(resolvedTarget, localDestPath);
                    fs.mkdirSync(path.dirname(localDestPath), { recursive: true });
                    rewriteAndCopyInk(resolvedTarget, localDestPath);
                }
            } else {
                if (copiedExternal.has(resolvedTarget)) {
                    localDestPath = copiedExternal.get(resolvedTarget);
                } else {
                    const cleanSubPath = trimmed.replace(/\\/g, '/').replace(/^(\.\.\/)+/, '');
                    localDestPath = assertInsideDir(destProjectDir, path.join(destProjectDir, 'includes', cleanSubPath), 'include');
                    copiedExternal.set(resolvedTarget, localDestPath);
                    fs.mkdirSync(path.dirname(localDestPath), { recursive: true });
                    rewriteAndCopyInk(resolvedTarget, localDestPath);
                }
            }

            const newRel = path.relative(destFileDir, localDestPath).replace(/\\/g, '/');
            return `${prefix}${newRel}`;
        });

        fs.writeFileSync(absDestPath, content, 'utf8');
    }

    const finalMainPath = path.join(destProjectDir, finalMainName);
    rewriteAndCopyInk(path.resolve(srcMainInkPath), finalMainPath);
    return finalMainPath;
}

// ── Main Conversion Entrypoint ───────────────────────────────────────────────

function validateRecipe(recipe) {
    if (!recipe || typeof recipe !== 'object') {
        throw new Error('Invalid converter recipe configuration.');
    }
    if (!recipe.source || typeof recipe.source !== 'object') {
        throw new Error('Recipe is missing a "source" definition.');
    }
    if (!recipe.runtime || typeof recipe.runtime !== 'object' || !recipe.runtime.entrypoint) {
        throw new Error('Recipe is missing a "runtime.entrypoint" definition.');
    }
    if (!Array.isArray(recipe.items) || recipe.items.length === 0) {
        throw new Error('Recipe must define at least one item in "items".');
    }
    return recipe;
}

async function runConversion(params, emitProgress, internalOverrides = null) {
    const {
        recipeId,
        recipeOverride = null,
        itemIds = [],
        exportMode = 'eenk', // 'eenk' | 'ink'
        destinationDir
    } = params || {};

    const recipe = recipeOverride
        ? validateRecipe(recipeOverride)
        : findRecipe(recipeId);
    if (!recipe) throw new Error(`Unknown converter recipe: ${recipeId}`);
    if (!Array.isArray(itemIds) || itemIds.length === 0) {
        throw new Error('Select at least one book to convert.');
    }
    if (!destinationDir || !fs.existsSync(destinationDir)) {
        throw new Error('Please choose a valid destination folder.');
    }

    if (activeAbortController) {
        activeAbortController.abort();
    }
    const abortController = new AbortController();
    activeAbortController = abortController;
    const signal = abortController.signal;

    const emit = (payload) => {
        if (emitProgress) emitProgress(payload);
    };

    // Single ephemeral temp directory for the entire run; always deleted in finally
    const runTempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'eenky-converter-'));
    const results = [];

    try {
        // Stage 1: Freshly download converter scripts into ephemeral temp dir
        emit({ stage: 'repo', percent: 5, status: `Downloading converter scripts...` });
        let repoSourceDir;
        if (internalOverrides && internalOverrides.repoDir) {
            repoSourceDir = internalOverrides.repoDir;
        } else {
            repoSourceDir = await fetchRecipeRepo(
                recipe,
                path.join(runTempDir, 'repo'),
                (line) => emit({ log: line }),
                signal
            );
        }

        const totalItems = itemIds.length;

        for (let idx = 0; idx < totalItems; idx++) {
            if (signal.aborted) throw new Error('Cancelled');

            const itemId = itemIds[idx];
            const item = findItem(recipe, itemId);
            if (!item) throw new Error(`Unknown item '${itemId}' in recipe '${recipe.id}'`);

            const itemBasePct = 10 + Math.floor((idx / totalItems) * 85);
            const itemSpanPct = Math.floor(85 / totalItems);
            const label = `[${idx + 1}/${totalItems}] ${item.title}`;

            const itemTempDir = path.join(runTempDir, `item-${item.outputName}`);
            const materialsDir = (internalOverrides && internalOverrides.materialsDir)
                ? internalOverrides.materialsDir
                : path.join(itemTempDir, 'materials');
            const workDir = path.join(itemTempDir, 'work');
            const compileDir = path.join(itemTempDir, 'compile');

            try {
                // Stage 2: Download fresh source materials into ephemeral temp dir
                emit({
                    stage: 'download',
                    percent: itemBasePct,
                    status: `${label}: Downloading source files...`
                });
                if (!internalOverrides || !internalOverrides.materialsDir) {
                    await fetchItemMaterials(
                        item,
                        materialsDir,
                        (line) => emit({ log: line }),
                        (dlIdx, dlCount, frac) => {
                            const dlPct = itemBasePct + Math.floor(((dlIdx + frac) / Math.max(1, dlCount)) * (itemSpanPct * 0.35));
                            emit({ stage: 'download', percent: dlPct });
                        },
                        signal
                    );
                }

                // Stage 3: Copy scripts to isolated workspace and run Pyodide
                emit({
                    stage: 'convert',
                    percent: itemBasePct + Math.floor(itemSpanPct * 0.4),
                    status: `${label}: Converting to Ink...`
                });

                copyDirRecursive(repoSourceDir, workDir, new Set(['.git', 'Materials', 'build', 'ingest_output', '__pycache__']));

                const runtimeArgs = (recipe.runtime.args || []).map(a =>
                    String(a).replace(/\{item\.id\}/g, item.id)
                );

                if (recipe.runtime.type === 'pyodide') {
                    await runInPyodide({
                        workDir,
                        materialsDir,
                        entrypoint: recipe.runtime.entrypoint,
                        args: runtimeArgs,
                        env: recipe.runtime.env || {},
                        onLog: (line) => emit({ log: line }),
                        signal
                    });
                } else {
                    throw new Error(`Unsupported converter runtime: ${recipe.runtime.type}`);
                }

                if (signal.aborted) throw new Error('Cancelled');

                const generatedInkPath = path.join(workDir, item.outputInk);
                if (!fs.existsSync(generatedInkPath)) {
                    throw new Error(`Expected generated Ink file not found: ${item.outputInk}`);
                }

                // Stage 4: Export either .eenk or portable Ink project
                if (exportMode === 'eenk') {
                    emit({
                        stage: 'compile',
                        percent: itemBasePct + Math.floor(itemSpanPct * 0.72),
                        status: `${label}: Compiling .eenk package...`
                    });

                    fs.mkdirSync(compileDir, { recursive: true });
                    const compileRes = await compileEenk(
                        generatedInkPath,
                        (line) => emit({ log: line }),
                        {
                            outputDir: compileDir,
                            outputBaseName: item.outputName
                        }
                    );

                    if (!compileRes.eenkPackageFile || !fs.existsSync(compileRes.eenkPackageFile)) {
                        throw new Error(`Failed to produce .eenk package for ${item.title}`);
                    }

                    const finalEenkPath = path.join(destinationDir, `${item.outputName}.eenk`);
                    fs.copyFileSync(compileRes.eenkPackageFile, finalEenkPath);

                    emit({ log: `✔ Exported ${finalEenkPath}` });
                    results.push({
                        id: item.id,
                        title: item.title,
                        mode: 'eenk',
                        outputPath: finalEenkPath,
                        sizeBytes: fs.statSync(finalEenkPath).size
                    });
                } else {
                    emit({
                        stage: 'export',
                        percent: itemBasePct + Math.floor(itemSpanPct * 0.75),
                        status: `${label}: Exporting Ink project...`
                    });

                    const projectDir = path.join(destinationDir, item.outputName);
                    const finalInkPath = exportPortableInkProject(generatedInkPath, projectDir, {
                        outputName: item.outputName
                    });

                    emit({ log: `✔ Exported Ink project to ${projectDir}` });
                    results.push({
                        id: item.id,
                        title: item.title,
                        mode: 'ink',
                        outputPath: finalInkPath,
                        projectDir
                    });
                }
            } finally {
                // Clean up each book's temporary files immediately after export
                try { fs.rmSync(itemTempDir, { recursive: true, force: true }); } catch (_) {}
            }
        }

        emit({ stage: 'done', percent: 100, status: 'Conversion complete!' });
        return { ok: true, exportMode, destinationDir, results };
    } finally {
        if (activeAbortController === abortController) {
            activeAbortController = null;
        }
        // Always delete all temporary scripts, copyrighted downloads, and intermediate artifacts
        try { fs.rmSync(runTempDir, { recursive: true, force: true }); } catch (_) {}
        // Also remove any legacy persistent cache dir in userData if present
        try {
            if (app && typeof app.getPath === 'function') {
                const legacyCache = path.join(app.getPath('userData'), 'converters');
                if (fs.existsSync(legacyCache)) {
                    fs.rmSync(legacyCache, { recursive: true, force: true });
                }
            }
        } catch (_) {}
    }
}

// ── IPC Registration ─────────────────────────────────────────────────────────

function registerConverterIpc() {
    ipcMain.handle('converter:get-catalog', async () => {
        return getCatalog();
    });

    ipcMain.handle('converter:select-folder', async () => {
        const res = await dialog.showOpenDialog({
            title: 'Select Destination Folder',
            properties: ['openDirectory', 'createDirectory']
        });
        if (res.canceled || !res.filePaths || res.filePaths.length === 0) {
            return null;
        }
        return res.filePaths[0];
    });

    ipcMain.handle('converter:run', async (event, params) => {
        try {
            const safeParams = {
                recipeId: params?.recipeId,
                recipeOverride: params?.recipeOverride || null,
                itemIds: params?.itemIds,
                exportMode: params?.exportMode,
                destinationDir: params?.destinationDir
            };
            return await runConversion(safeParams, (payload) => {
                if (!event.sender.isDestroyed()) {
                    event.sender.send('converter:progress', payload);
                }
            });
        } catch (err) {
            return {
                ok: false,
                cancelled: err.message === 'Cancelled',
                error: err.message || String(err)
            };
        }
    });

    ipcMain.handle('converter:cancel', async () => {
        if (activeAbortController) {
            activeAbortController.abort();
            return { ok: true };
        }
        return { ok: false };
    });

    ipcMain.handle('converter:reveal-path', async (event, targetPath) => {
        if (targetPath && fs.existsSync(targetPath)) {
            shell.showItemInFolder(targetPath);
            return true;
        }
        return false;
    });
}

module.exports = {
    registerConverterIpc,
    runConversion,
    extractZipBuffer,
    exportPortableInkProject,
    shutdownWorker
};
