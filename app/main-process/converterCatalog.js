/**
 * converterCatalog.js
 * Hardcoded v1 catalog of Story Converter recipes.
 *
 * Uses a self-contained manifest schema (schemaVersion: 1) so that later
 * this local array can be replaced by loading a remote/pasted repository
 * manifest (`eenk-converter.json`) without changing converterManager.js.
 */

const CONVERTER_CATALOG = [
    {
        schemaVersion: 1,
        id: 'lone-wolf-project-aon',
        name: 'Lone Wolf (Project Aon)',
        description: 'Playable Ink ports of Joe Dever\'s Lone Wolf gamebooks from Project Aon.',
        author: 'fnf (port) / Joe Dever (original)',
        homepage: 'https://github.com/fnf/eenk-stories-lone-wolf',
        source: {
            type: 'github',
            repo: 'fnf/eenk-stories-lone-wolf',
            ref: 'main'
        },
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
];

function getCatalog() {
    return CONVERTER_CATALOG;
}

function findRecipe(recipeId) {
    return CONVERTER_CATALOG.find(r => r.id === recipeId) || null;
}

function findItem(recipe, itemId) {
    if (!recipe || !Array.isArray(recipe.items)) return null;
    return recipe.items.find(i => i.id === itemId) || null;
}

module.exports = { getCatalog, findRecipe, findItem };
