/**
 * converterCatalog.js
 * Known Story Converter repositories, manifest schema validation (eenk-converter.json),
 * GitHub source URL parsing, and per-item update comparison helpers.
 *
 * Converter manifests (`eenk-converter.json`) live inside each converter repository.
 * This module keeps only lightweight pointers to known/featured repositories, plus a
 * fallback manifest for the built-in Lone Wolf repo until `eenk-converter.json` is
 * merged upstream.
 */

const DEFAULT_MANIFEST_FILENAME = 'eenk-converter.json';

const KNOWN_REPOS = [
    {
        id: 'lone-wolf-project-aon',
        name: 'Lone Wolf (Project Aon)',
        description: "Playable Ink ports of Joe Dever's Lone Wolf gamebooks from Project Aon.",
        author: 'fnf (port) / Joe Dever (original)',
        homepage: 'https://github.com/fnf/eenk-stories-lone-wolf',
        source: {
            type: 'github',
            repo: 'fnf/eenk-stories-lone-wolf',
            ref: 'main',
            manifestPath: DEFAULT_MANIFEST_FILENAME
        }
    }
];

/**
 * Fallback manifest used ONLY if a known repository does not yet host
 * `eenk-converter.json` on its default branch (HTTP 404).
 */
const FALLBACK_MANIFESTS = {
    'lone-wolf-project-aon': {
        schemaVersion: 1,
        id: 'lone-wolf-project-aon',
        name: 'Lone Wolf (Project Aon)',
        description: "Playable Ink ports of Joe Dever's Lone Wolf gamebooks from Project Aon.",
        author: 'fnf (port) / Joe Dever (original)',
        homepage: 'https://github.com/fnf/eenk-stories-lone-wolf',
        notes: 'Rebuilding a book after an update produces a new Ink binary; existing in-progress saves on device will need to restart from the beginning.',
        licenseNotice: {
            title: 'Project Aon License (2019-12-02)',
            summary: 'Book text and illustrations are downloaded directly from projectaon.org onto your computer and converted locally. For personal, non-commercial use only — do not redistribute compiled .eenk or .ink files.',
            url: 'https://www.projectaon.org/en/Main/License'
        },
        runtime: {
            type: 'pyodide',
            entrypoint: 'tools/build.py',
            args: ['--book', '{item.id}', '--skip-compile', '--skip-qa'],
            env: {
                LONEWOLF_MATERIALS: '{materialsDir}'
            }
        },
        items: [
            {
                id: '01',
                title: 'Book 1: Flight from the Dark',
                outputInk: 'book01/build/full/book01_full.ink',
                outputName: 'lonewolf01',
                downloads: [
                    {
                        url: 'https://www.projectaon.org/en/epub/lw/01fftd.epub',
                        dest: '01 - Flight from the Dark/01fftd.epub'
                    },
                    {
                        url: 'https://www.projectaon.org/en/xhtml/lw/01fftd/01fftd.zip',
                        dest: '01 - Flight from the Dark/01fftd.xhtml.zip',
                        extractTo: '01 - Flight from the Dark/xhtml'
                    }
                ]
            },
            {
                id: '02',
                title: 'Book 2: Fire on the Water',
                outputInk: 'book02/build/full/book02_full.ink',
                outputName: 'lonewolf02',
                downloads: [
                    {
                        url: 'https://www.projectaon.org/en/epub/lw/02fotw.epub',
                        dest: '02 - Fire on the Water/02fotw.epub'
                    },
                    {
                        url: 'https://www.projectaon.org/en/xhtml/lw/02fotw/02fotw.zip',
                        dest: '02 - Fire on the Water/02fotw.xhtml.zip',
                        extractTo: '02 - Fire on the Water/xhtml'
                    }
                ]
            },
            {
                id: '03',
                title: 'Book 3: The Caverns of Kalte',
                outputInk: 'book03/build/full/book03_full.ink',
                outputName: 'lonewolf03',
                downloads: [
                    {
                        url: 'https://www.projectaon.org/en/epub/lw/03tcok.epub',
                        dest: '03 - The Caverns of Kalte/03tcok.epub'
                    },
                    {
                        url: 'https://www.projectaon.org/en/xhtml/lw/03tcok/03tcok.zip',
                        dest: '03 - The Caverns of Kalte/03tcok.xhtml.zip',
                        extractTo: '03 - The Caverns of Kalte/xhtml'
                    }
                ]
            }
        ]
    }
};

const REPO_SLUG_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const SAFE_REF_RE = /^[A-Za-z0-9._\/-]+$/;
const SAFE_OUTPUT_NAME_RE = /^[A-Za-z0-9._-]+$/;

function deepClone(obj) {
    return obj ? JSON.parse(JSON.stringify(obj)) : obj;
}

function getKnownRepos() {
    return deepClone(KNOWN_REPOS);
}

function findKnownRepo(idOrRepo) {
    if (!idOrRepo || typeof idOrRepo !== 'string') return null;
    const needle = idOrRepo.trim().toLowerCase();
    const match = KNOWN_REPOS.find(
        (r) => r.id.toLowerCase() === needle || r.source.repo.toLowerCase() === needle
    );
    return match ? deepClone(match) : null;
}

function getFallbackManifest(idOrRepo) {
    const known = findKnownRepo(idOrRepo);
    if (!known) return null;
    const fallback = FALLBACK_MANIFESTS[known.id];
    return fallback ? deepClone(fallback) : null;
}

/**
 * Normalizes optional `notes` field (string or string[]) into a trimmed string.
 */
function normalizeNotes(notes) {
    if (notes === undefined || notes === null) return '';
    if (typeof notes === 'string') return notes.trim();
    if (Array.isArray(notes)) {
        return notes
            .map((line) => (typeof line === 'string' ? line.trim() : ''))
            .filter(Boolean)
            .join('\n');
    }
    throw new Error('"notes" must be a string or an array of strings.');
}

/**
 * Checks whether a manifest defines a non-empty licenseNotice.
 */
function hasLicenseNotice(manifest) {
    const notice = manifest && manifest.licenseNotice;
    if (!notice || typeof notice !== 'object') return false;
    return Boolean((notice.summary && String(notice.summary).trim()) || (notice.title && String(notice.title).trim()));
}

/**
 * Parses flexible GitHub repository input into a normalized GitHub source object.
 * Accepted formats:
 *   - owner/repo
 *   - owner/repo@branch  or  owner/repo#branch
 *   - https://github.com/owner/repo[.git][/]
 *   - https://github.com/owner/repo/tree/branch
 *   - https://github.com/owner/repo/blob/branch/path/to/eenk-converter.json
 *   - https://raw.githubusercontent.com/owner/repo/branch/path/to/eenk-converter.json
 */
function parseGitHubRepoInput(rawInput) {
    if (!rawInput || typeof rawInput !== 'string') {
        throw new Error('Please enter a GitHub repository (e.g. owner/repo or https://github.com/owner/repo).');
    }
    const trimmed = rawInput.trim();
    if (!trimmed) {
        throw new Error('Please enter a GitHub repository (e.g. owner/repo or https://github.com/owner/repo).');
    }

    let repo = '';
    let ref = null;
    let manifestPath = DEFAULT_MANIFEST_FILENAME;

    if (/^https?:\/\//i.test(trimmed)) {
        let parsedUrl;
        try {
            parsedUrl = new URL(trimmed);
        } catch (_) {
            throw new Error('Invalid GitHub URL.');
        }

        const host = parsedUrl.hostname.toLowerCase();
        const parts = parsedUrl.pathname.replace(/^\/+|\/+$/g, '').split('/').filter(Boolean);

        if (host === 'github.com' || host === 'www.github.com') {
            if (parts.length < 2) {
                throw new Error('GitHub URL must include owner and repository name.');
            }
            const owner = parts[0];
            const repoName = parts[1].replace(/\.git$/i, '');
            repo = `${owner}/${repoName}`;

            if (parts.length >= 4 && parts[2] === 'tree') {
                ref = decodeURIComponent(parts.slice(3).join('/'));
            } else if (parts.length >= 5 && parts[2] === 'blob') {
                ref = decodeURIComponent(parts[3]);
                manifestPath = decodeURIComponent(parts.slice(4).join('/'));
            } else if (parts.length > 2) {
                throw new Error('Unsupported GitHub URL path. Use https://github.com/owner/repo or /tree/branch.');
            }
        } else if (host === 'raw.githubusercontent.com') {
            if (parts.length < 4) {
                throw new Error('Raw GitHub URL must point to a manifest file.');
            }
            repo = `${parts[0]}/${parts[1]}`;
            ref = decodeURIComponent(parts[2]);
            manifestPath = decodeURIComponent(parts.slice(3).join('/'));
        } else {
            throw new Error('Only github.com and raw.githubusercontent.com URLs are supported.');
        }
    } else {
        let slugPart = trimmed.replace(/^github\.com\//i, '').replace(/\/+$/, '');
        const refMatch = slugPart.match(/^([^@#]+)[@#](.+)$/);
        if (refMatch) {
            slugPart = refMatch[1].trim();
            ref = refMatch[2].trim();
        }
        slugPart = slugPart.replace(/\.git$/i, '');
        repo = slugPart;
    }

    if (!REPO_SLUG_RE.test(repo)) {
        throw new Error(`Invalid GitHub repository "${repo}". Expected "owner/repo".`);
    }

    if (ref !== null) {
        if (!ref || !SAFE_REF_RE.test(ref) || ref.includes('..') || ref.startsWith('/') || ref.endsWith('/')) {
            throw new Error(`Invalid Git branch or ref: "${ref}".`);
        }
    }

    manifestPath = manifestPath.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!manifestPath || manifestPath.split('/').includes('..')) {
        throw new Error(`Invalid manifest path: "${manifestPath}".`);
    }

    return {
        type: 'github',
        repo,
        ref,
        manifestPath
    };
}

/**
 * Validates and normalizes an `eenk-converter.json` manifest object.
 * `source` is optional inside repo-hosted manifests unless `options.requireSource` is true.
 */
function validateManifest(manifest, options = {}) {
    const { requireSource = false } = options;

    if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
        throw new Error('Manifest must be a JSON object.');
    }

    if (manifest.schemaVersion !== undefined && manifest.schemaVersion !== 1) {
        throw new Error(`Unsupported schemaVersion "${manifest.schemaVersion}". Expected 1.`);
    }

    if (!manifest.id || typeof manifest.id !== 'string' || !manifest.id.trim()) {
        throw new Error('Manifest requires a non-empty "id" string.');
    }

    if (!manifest.name || typeof manifest.name !== 'string' || !manifest.name.trim()) {
        throw new Error('Manifest requires a non-empty "name" string.');
    }

    if (manifest.source !== undefined && manifest.source !== null) {
        if (typeof manifest.source !== 'object' || Array.isArray(manifest.source)) {
            throw new Error('"source" must be an object.');
        }
        if (!['github', 'local'].includes(manifest.source.type)) {
            throw new Error('"source.type" must be "github" or "local".');
        }
        if (manifest.source.type === 'github') {
            if (!manifest.source.repo || !REPO_SLUG_RE.test(String(manifest.source.repo).trim())) {
                throw new Error('"source.repo" must be a valid "owner/repo" string.');
            }
        }
        if (manifest.source.type === 'local' && (!manifest.source.path || typeof manifest.source.path !== 'string')) {
            throw new Error('"source.path" is required for local source.');
        }
    } else if (requireSource) {
        throw new Error('Recipe is missing a "source" definition.');
    }

    let normalizedLicense = null;
    if (manifest.licenseNotice !== undefined && manifest.licenseNotice !== null) {
        if (typeof manifest.licenseNotice !== 'object' || Array.isArray(manifest.licenseNotice)) {
            throw new Error('"licenseNotice" must be an object when provided.');
        }
        const title = manifest.licenseNotice.title ? String(manifest.licenseNotice.title).trim() : '';
        const summary = manifest.licenseNotice.summary ? String(manifest.licenseNotice.summary).trim() : '';
        const url = manifest.licenseNotice.url ? String(manifest.licenseNotice.url).trim() : '';
        if (!title && !summary) {
            throw new Error('"licenseNotice" must include at least "summary" or "title".');
        }
        if (url && !/^https?:\/\//i.test(url)) {
            throw new Error('"licenseNotice.url" must be an http(s) URL.');
        }
        normalizedLicense = {
            ...(title ? { title } : {}),
            ...(summary ? { summary } : {}),
            ...(url ? { url } : {})
        };
    }

    if (!manifest.runtime || typeof manifest.runtime !== 'object' || Array.isArray(manifest.runtime)) {
        throw new Error('Manifest requires a "runtime" object.');
    }
    const runtimeType = manifest.runtime.type || 'pyodide';
    if (runtimeType !== 'pyodide') {
        throw new Error(`Unsupported runtime type "${runtimeType}". Only "pyodide" is supported.`);
    }
    if (!manifest.runtime.entrypoint || typeof manifest.runtime.entrypoint !== 'string' || !manifest.runtime.entrypoint.trim()) {
        throw new Error('Manifest requires "runtime.entrypoint".');
    }
    if (manifest.runtime.args !== undefined && !Array.isArray(manifest.runtime.args)) {
        throw new Error('"runtime.args" must be an array.');
    }
    if (manifest.runtime.env !== undefined && (typeof manifest.runtime.env !== 'object' || Array.isArray(manifest.runtime.env) || manifest.runtime.env === null)) {
        throw new Error('"runtime.env" must be an object.');
    }
    if (manifest.runtime.packages !== undefined) {
        if (!Array.isArray(manifest.runtime.packages) || manifest.runtime.packages.some((p) => typeof p !== 'string' || !p.trim())) {
            throw new Error('"runtime.packages" must be an array of non-empty package names.');
        }
    }

    if (!Array.isArray(manifest.items) || manifest.items.length === 0) {
        throw new Error('Manifest must define at least one item in "items".');
    }

    const seenItemIds = new Set();
    const normalizedItems = manifest.items.map((item, idx) => {
        if (!item || typeof item !== 'object' || Array.isArray(item)) {
            throw new Error(`Item #${idx + 1} must be an object.`);
        }
        if (!item.id || typeof item.id !== 'string' || !item.id.trim()) {
            throw new Error(`Item #${idx + 1} requires a non-empty "id".`);
        }
        if (seenItemIds.has(item.id)) {
            throw new Error(`Duplicate item id "${item.id}".`);
        }
        seenItemIds.add(item.id);

        if (!item.title || typeof item.title !== 'string' || !item.title.trim()) {
            throw new Error(`Item "${item.id}" requires a non-empty "title".`);
        }
        if (!item.outputInk || typeof item.outputInk !== 'string' || !item.outputInk.trim()) {
            throw new Error(`Item "${item.id}" requires "outputInk".`);
        }
        if (!item.outputName || typeof item.outputName !== 'string' || !SAFE_OUTPUT_NAME_RE.test(item.outputName.trim())) {
            throw new Error(`Item "${item.id}" requires a safe "outputName" (letters, numbers, ".", "_", "-").`);
        }

        let itemNotes = '';
        try {
            itemNotes = normalizeNotes(item.notes);
        } catch (err) {
            throw new Error(`Item "${item.id}": ${err.message}`);
        }

        let lastUpdateTime = undefined;
        if (item.lastUpdateTime !== undefined && item.lastUpdateTime !== null && item.lastUpdateTime !== '') {
            if (typeof item.lastUpdateTime !== 'string') {
                throw new Error(`Item "${item.id}": "lastUpdateTime" must be a string.`);
            }
            lastUpdateTime = item.lastUpdateTime.trim();
        }

        let downloads = [];
        if (item.downloads !== undefined && item.downloads !== null) {
            if (!Array.isArray(item.downloads)) {
                throw new Error(`Item "${item.id}": "downloads" must be an array.`);
            }
            downloads = item.downloads.map((dl, dlIdx) => {
                if (!dl || typeof dl !== 'object') {
                    throw new Error(`Item "${item.id}" download #${dlIdx + 1} must be an object.`);
                }
                if (!dl.url || typeof dl.url !== 'string' || !/^https?:\/\//i.test(dl.url.trim())) {
                    throw new Error(`Item "${item.id}" download #${dlIdx + 1} requires an http(s) "url".`);
                }
                if (!dl.dest || typeof dl.dest !== 'string' || !dl.dest.trim()) {
                    throw new Error(`Item "${item.id}" download #${dlIdx + 1} requires "dest".`);
                }
                return {
                    url: dl.url.trim(),
                    dest: dl.dest.trim(),
                    ...(dl.extractTo ? { extractTo: String(dl.extractTo).trim() } : {})
                };
            });
        }

        return {
            id: item.id.trim(),
            title: item.title.trim(),
            ...(lastUpdateTime ? { lastUpdateTime } : {}),
            ...(itemNotes ? { notes: itemNotes } : {}),
            outputInk: item.outputInk.trim(),
            outputName: item.outputName.trim(),
            ...(downloads.length > 0 ? { downloads } : {})
        };
    });

    const notes = normalizeNotes(manifest.notes);

    const normalized = {
        schemaVersion: 1,
        id: manifest.id.trim(),
        name: manifest.name.trim(),
        ...(manifest.description ? { description: String(manifest.description).trim() } : {}),
        ...(manifest.author ? { author: String(manifest.author).trim() } : {}),
        ...(manifest.homepage ? { homepage: String(manifest.homepage).trim() } : {}),
        ...(notes ? { notes } : {}),
        ...(manifest.source ? { source: deepClone(manifest.source) } : {}),
        ...(normalizedLicense ? { licenseNotice: normalizedLicense } : {}),
        runtime: {
            type: runtimeType,
            entrypoint: manifest.runtime.entrypoint.trim(),
            args: (manifest.runtime.args || []).map(String),
            env: manifest.runtime.env ? { ...manifest.runtime.env } : {},
            ...(manifest.runtime.packages && manifest.runtime.packages.length > 0
                ? { packages: manifest.runtime.packages.map((p) => p.trim()) }
                : {})
        },
        items: normalizedItems
    };

    return normalized;
}

/**
 * Compares a manifest item's `lastUpdateTime` with the timestamp recorded when the
 * user last built that item.
 */
function isUpdateAvailable(itemLastUpdateTime, builtUpdateTime) {
    if (!itemLastUpdateTime || typeof itemLastUpdateTime !== 'string') return false;
    const remoteTrimmed = itemLastUpdateTime.trim();
    if (!remoteTrimmed) return false;

    if (!builtUpdateTime || typeof builtUpdateTime !== 'string' || !builtUpdateTime.trim()) {
        return true;
    }

    const builtTrimmed = builtUpdateTime.trim();
    const remoteMs = Date.parse(remoteTrimmed);
    const builtMs = Date.parse(builtTrimmed);

    if (!Number.isNaN(remoteMs) && !Number.isNaN(builtMs)) {
        return remoteMs > builtMs;
    }

    return remoteTrimmed !== builtTrimmed;
}

function findItem(recipe, itemId) {
    if (!recipe || !Array.isArray(recipe.items)) return null;
    return recipe.items.find((i) => i.id === itemId) || null;
}

// Backwards-compatible alias for legacy callers/tests
function getCatalog() {
    return KNOWN_REPOS.map((repo) => {
        const fb = getFallbackManifest(repo.id);
        return fb ? { ...fb, source: deepClone(repo.source) } : deepClone(repo);
    });
}

function findRecipe(recipeId) {
    const fb = getFallbackManifest(recipeId);
    const known = findKnownRepo(recipeId);
    if (fb && known) {
        return { ...fb, source: deepClone(known.source) };
    }
    return null;
}

module.exports = {
    DEFAULT_MANIFEST_FILENAME,
    getKnownRepos,
    findKnownRepo,
    getFallbackManifest,
    parseGitHubRepoInput,
    validateManifest,
    hasLicenseNotice,
    isUpdateAvailable,
    findItem,
    getCatalog,
    findRecipe
};
