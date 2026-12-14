const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
    DEFAULT_MANIFEST_FILENAME,
    getKnownRepos,
    parseGitHubRepoInput,
    validateManifest,
    hasLicenseNotice,
    isUpdateAvailable
} = require('../main-process/converterCatalog');

const {
    loadManifest,
    checkKnownRepoUpdates,
    recordItemBuild
} = require('../main-process/converterManager');

describe('Story Converter Catalog & Manifest Loading', function () {
    describe('parseGitHubRepoInput', function () {
        it('parses owner/repo shorthand', function () {
            assert.deepStrictEqual(parseGitHubRepoInput('fnf/eenk-stories-lone-wolf'), {
                type: 'github',
                repo: 'fnf/eenk-stories-lone-wolf',
                ref: null,
                manifestPath: DEFAULT_MANIFEST_FILENAME
            });
        });

        it('parses owner/repo@branch and owner/repo#tag', function () {
            assert.deepStrictEqual(parseGitHubRepoInput('fnf/eenk-stories-lone-wolf@dev'), {
                type: 'github',
                repo: 'fnf/eenk-stories-lone-wolf',
                ref: 'dev',
                manifestPath: DEFAULT_MANIFEST_FILENAME
            });
            assert.deepStrictEqual(parseGitHubRepoInput('fnf/eenk-stories-lone-wolf#v1.2.0'), {
                type: 'github',
                repo: 'fnf/eenk-stories-lone-wolf',
                ref: 'v1.2.0',
                manifestPath: DEFAULT_MANIFEST_FILENAME
            });
        });

        it('parses full github.com and raw.githubusercontent.com URLs', function () {
            assert.deepStrictEqual(parseGitHubRepoInput('https://github.com/fnf/eenk-stories-lone-wolf.git/'), {
                type: 'github',
                repo: 'fnf/eenk-stories-lone-wolf',
                ref: null,
                manifestPath: DEFAULT_MANIFEST_FILENAME
            });
            assert.deepStrictEqual(parseGitHubRepoInput('https://github.com/fnf/eenk-stories-lone-wolf/tree/feature/book04'), {
                type: 'github',
                repo: 'fnf/eenk-stories-lone-wolf',
                ref: 'feature/book04',
                manifestPath: DEFAULT_MANIFEST_FILENAME
            });
            assert.deepStrictEqual(parseGitHubRepoInput('https://github.com/fnf/eenk-stories-lone-wolf/blob/main/custom.json'), {
                type: 'github',
                repo: 'fnf/eenk-stories-lone-wolf',
                ref: 'main',
                manifestPath: 'custom.json'
            });
            assert.deepStrictEqual(parseGitHubRepoInput('https://raw.githubusercontent.com/fnf/eenk-stories-lone-wolf/main/eenk-converter.json'), {
                type: 'github',
                repo: 'fnf/eenk-stories-lone-wolf',
                ref: 'main',
                manifestPath: 'eenk-converter.json'
            });
        });

        it('rejects invalid repositories, non-GitHub hosts, and path traversal', function () {
            assert.throws(() => parseGitHubRepoInput(''), /Please enter/);
            assert.throws(() => parseGitHubRepoInput('not-a-repo'), /Invalid GitHub repository/);
            assert.throws(() => parseGitHubRepoInput('https://example.com/owner/repo'), /Only github\.com/);
            assert.throws(() => parseGitHubRepoInput('owner/repo@../evil'), /Invalid Git branch/);
            assert.throws(() => parseGitHubRepoInput('https://raw.githubusercontent.com/a/b/main/../secret.json'), /Raw GitHub URL must point to a manifest file/);
            assert.throws(() => parseGitHubRepoInput('https://raw.githubusercontent.com/a/b/main/..%2Fsecret.json'), /Invalid manifest path/);
        });
    });

    describe('validateManifest', function () {
        const baseManifest = {
            schemaVersion: 1,
            id: 'sample-converter',
            name: 'Sample Converter',
            notes: ['Line one.', 'Line two.'],
            runtime: {
                entrypoint: 'build.py',
                args: ['--id', '{item.id}'],
                packages: ['beautifulsoup4']
            },
            items: [
                {
                    id: '01',
                    title: 'Story One',
                    lastUpdateTime: '2026-11-29T12:00:00Z',
                    notes: 'Fixed typo in chapter 3.',
                    outputInk: 'out/story01.ink',
                    outputName: 'story01'
                }
            ]
        };

        it('accepts repo-hosted manifest without source, licenseNotice, or downloads', function () {
            const valid = validateManifest(baseManifest);
            assert.strictEqual(valid.id, 'sample-converter');
            assert.strictEqual(valid.notes, 'Line one.\nLine two.');
            assert.strictEqual(valid.runtime.type, 'pyodide');
            assert.deepStrictEqual(valid.runtime.packages, ['beautifulsoup4']);
            assert.strictEqual(hasLicenseNotice(valid), false);
            assert.strictEqual(valid.items[0].lastUpdateTime, '2026-11-29T12:00:00Z');
            assert.strictEqual(valid.items[0].notes, 'Fixed typo in chapter 3.');
            assert.strictEqual(valid.items[0].downloads, undefined);
        });

        it('accepts optional licenseNotice and detects hasLicenseNotice', function () {
            const valid = validateManifest({
                ...baseManifest,
                licenseNotice: {
                    title: 'Custom License',
                    summary: 'Personal use only.',
                    url: 'https://example.org/license'
                }
            });
            assert.strictEqual(hasLicenseNotice(valid), true);
            assert.strictEqual(valid.licenseNotice.title, 'Custom License');
        });

        it('rejects unsafe outputName, duplicate item ids, or missing required fields', function () {
            assert.throws(() => validateManifest(baseManifest, { requireSource: true }), /missing a "source"/);
            assert.throws(() => validateManifest({
                ...baseManifest,
                items: [{ ...baseManifest.items[0], outputName: '../escape' }]
            }), /safe "outputName"/);
            assert.throws(() => validateManifest({
                ...baseManifest,
                items: [baseManifest.items[0], baseManifest.items[0]]
            }), /Duplicate item id/);
            assert.throws(() => validateManifest({
                ...baseManifest,
                items: [{ ...baseManifest.items[0], downloads: [{ url: 'file:///etc/passwd', dest: 'x' }] }]
            }), /http\(s\) "url"/);
        });
    });

    describe('isUpdateAvailable', function () {
        it('compares ISO timestamps and date strings accurately', function () {
            assert.strictEqual(isUpdateAvailable(null, null), false);
            assert.strictEqual(isUpdateAvailable('2026-11-29T12:00:00Z', null), true);
            assert.strictEqual(isUpdateAvailable('2026-11-29T12:00:00Z', '2026-11-20T00:00:00Z'), true);
            assert.strictEqual(isUpdateAvailable('2026-11-29T12:00:00Z', '2026-11-29T12:00:00Z'), false);
            assert.strictEqual(isUpdateAvailable('2026-11-20', '2026-11-29'), false);
            assert.strictEqual(isUpdateAvailable('2026-11-29', '2026-11-20'), true);
        });
    });

    describe('loadManifest & checkKnownRepoUpdates', function () {
        let tmpDir;
        let historyPath;

        beforeEach(function () {
            tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'eenky-conv-test-'));
            historyPath = path.join(tmpDir, 'converter-history.json');
        });

        afterEach(function () {
            try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
        });

        it('loads remote manifest from GitHub and computes update status against build history', async function () {
            const remoteManifest = {
                schemaVersion: 1,
                id: 'lone-wolf-project-aon',
                name: 'Lone Wolf (Project Aon)',
                notes: 'Converter note',
                runtime: { type: 'pyodide', entrypoint: 'tools/build.py' },
                items: [
                    {
                        id: '01',
                        title: 'Book 1',
                        lastUpdateTime: '2026-11-20T00:00:00Z',
                        outputInk: 'b1.ink',
                        outputName: 'lw01'
                    },
                    {
                        id: '02',
                        title: 'Book 2',
                        lastUpdateTime: '2026-11-29T12:00:00Z',
                        notes: 'Bug fix release',
                        outputInk: 'b2.ink',
                        outputName: 'lw02'
                    }
                ]
            };

            recordItemBuild('lone-wolf-project-aon', { id: '01', lastUpdateTime: '2026-11-20T00:00:00Z' }, { mode: 'eenk' }, historyPath);
            recordItemBuild('lone-wolf-project-aon', { id: '02', lastUpdateTime: '2026-11-25T00:00:00Z' }, { mode: 'eenk' }, historyPath);

            const mockFetch = async (url) => {
                assert.strictEqual(url, 'https://raw.githubusercontent.com/fnf/eenk-stories-lone-wolf/main/eenk-converter.json');
                return {
                    ok: true,
                    status: 200,
                    text: async () => JSON.stringify(remoteManifest)
                };
            };

            const res = await loadManifest({ type: 'known', id: 'lone-wolf-project-aon' }, { fetchImpl: mockFetch, historyPath });
            assert.strictEqual(res.ok, true);
            assert.strictEqual(res.source.repo, 'fnf/eenk-stories-lone-wolf');
            assert.strictEqual(res.source.ref, 'main');
            assert.strictEqual(res.itemStatuses['01'].built, true);
            assert.strictEqual(res.itemStatuses['01'].updateAvailable, false);
            assert.strictEqual(res.itemStatuses['02'].built, true);
            assert.strictEqual(res.itemStatuses['02'].updateAvailable, true);

            const updates = await checkKnownRepoUpdates({ fetchImpl: mockFetch, historyPath });
            assert.deepStrictEqual(updates['lone-wolf-project-aon'], {
                hasUpdates: true,
                updatedItemIds: ['02']
            });
        });

        it('rejects cleanly on 404 for both known and custom repos', async function () {
            const mock404 = async () => ({ ok: false, status: 404, statusText: 'Not Found', text: async () => '' });

            await assert.rejects(
                () => loadManifest({ type: 'known', id: 'lone-wolf-project-aon' }, { fetchImpl: mock404, historyPath }),
                /Could not find eenk-converter\.json in fnf\/eenk-stories-lone-wolf/
            );

            await assert.rejects(
                () => loadManifest({ type: 'github', input: 'someone/unknown-repo' }, { fetchImpl: mock404, historyPath }),
                /Could not find eenk-converter\.json in someone\/unknown-repo/
            );
        });

        it('tries main then master when branch is omitted on a custom GitHub repo', async function () {
            const seenUrls = [];
            const mockFetch = async (url) => {
                seenUrls.push(url);
                if (url.includes('/main/')) {
                    return { ok: false, status: 404, statusText: 'Not Found', text: async () => '' };
                }
                return {
                    ok: true,
                    status: 200,
                    text: async () => JSON.stringify({
                        schemaVersion: 1,
                        id: 'legacy-master-repo',
                        name: 'Legacy Master Repo',
                        runtime: { entrypoint: 'build.py' },
                        items: [{ id: '1', title: 'Story', outputInk: 's.ink', outputName: 'story' }]
                    })
                };
            };

            const res = await loadManifest({ type: 'github', input: 'alice/legacy-repo' }, { fetchImpl: mockFetch, historyPath });
            assert.strictEqual(res.source.ref, 'master');
            assert.strictEqual(seenUrls.length, 2);
            assert.ok(seenUrls[0].includes('/main/'));
            assert.ok(seenUrls[1].includes('/master/'));
        });

        it('loads eenk-converter.json from a local converter folder', async function () {
            const localRepoDir = path.join(tmpDir, 'my-local-converter');
            fs.mkdirSync(localRepoDir, { recursive: true });
            fs.writeFileSync(path.join(localRepoDir, 'eenk-converter.json'), JSON.stringify({
                schemaVersion: 1,
                id: 'local-test',
                name: 'Local Test Converter',
                runtime: { entrypoint: 'run.py' },
                items: [{ id: 'a', title: 'Book A', outputInk: 'a.ink', outputName: 'book_a' }]
            }), 'utf8');

            const res = await loadManifest({ type: 'local', path: localRepoDir }, { historyPath });
            assert.strictEqual(res.ok, true);
            assert.strictEqual(res.source.type, 'local');
            assert.strictEqual(res.source.path, path.resolve(localRepoDir));
            assert.strictEqual(res.manifest.name, 'Local Test Converter');
        });

        it('exposes known repos registry', function () {
            const repos = getKnownRepos();
            assert.ok(Array.isArray(repos) && repos.length >= 3);
            assert.strictEqual(repos[0].id, 'lone-wolf-project-aon');
            assert.strictEqual(repos[1].id, 'grey-star-the-wizard-project-aon');
            assert.strictEqual(repos[1].source.repo, 'fnf/eenk-stories-grey-star-the-wizard');
            assert.strictEqual(repos[2].id, 'freeway-warrior-project-aon');
            assert.strictEqual(repos[2].source.repo, 'fnf/eenk-stories-freeway-warrior');
        });
    });
});
