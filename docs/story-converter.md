# Story Converter & Manifest Specification

eenky's **Story Converter** wizard lets users convert compatible interactive-fiction and gamebook repositories into ready-to-play `.eenk` packages (or portable `.ink` projects) locally on their own machine — without installing Python or build toolchains.

Converter repositories declare their build pipeline via a single `eenk-converter.json` manifest at the repository root.

---

## How It Works

1. **Source selection**: Users pick a built-in known repository, enter any GitHub repository (`owner/repo`, `owner/repo@branch`, or a GitHub URL), or — in **Advanced** mode — select a local folder on disk.
2. **Manifest loading**: eenky fetches `eenk-converter.json` from the chosen source (trying `main` then `master` if no branch/ref is specified), validates it, and checks each item's optional `lastUpdateTime` against local build history.
3. **Optional license step**: If the manifest defines `licenseNotice`, users review and accept the terms before proceeding. If omitted, this step is skipped.
4. **Sandboxed conversion**:
   - eenky downloads the converter scripts and any item `downloads` into an ephemeral temporary directory.
   - The converter entrypoint runs inside an embedded **Pyodide (WebAssembly Python)** worker with only `/work` and `/materials` mounted.
   - Output is exported either as a compiled `.eenk` package or as a self-contained `.ink` project folder (with external `../` includes copied locally and rewritten).
   - All temporary scripts, downloaded source materials, and intermediate build files are **deleted automatically** on completion, failure, or cancellation. Only lightweight build-timestamp metadata (`converter-history.json`) is stored locally for update checks.

---

## Manifest Format (`eenk-converter.json`)

Place `eenk-converter.json` at the root of your converter repository.

> [!TIP]
> You can add `"$schema": "https://raw.githubusercontent.com/t0mg/eenky/master/docs/eenk-converter.schema.json"` at the top of your manifest to enable autocomplete and validation in editors like VS Code.

### Example

```json
{
  "$schema": "https://raw.githubusercontent.com/t0mg/eenky/master/docs/eenk-converter.schema.json",
  "schemaVersion": 1,
  "id": "lone-wolf-project-aon",
  "name": "Lone Wolf (Project Aon)",
  "description": "Playable Ink ports of Joe Dever's Lone Wolf gamebooks from Project Aon.",
  "author": "fnf (port) / Joe Dever (original)",
  "homepage": "https://github.com/fnf/eenk-stories-lone-wolf",
  "notes": "Rebuilding a book after an update produces a new Ink binary; existing in-progress saves on device will need to restart from the beginning.",
  "licenseNotice": {
    "title": "Project Aon License (2019-12-02)",
    "summary": "Book text and illustrations are downloaded directly from projectaon.org onto your computer and converted locally. For personal, non-commercial use only — do not redistribute compiled .eenk or .ink files.",
    "url": "https://www.projectaon.org/en/Main/License"
  },
  "runtime": {
    "type": "pyodide",
    "entrypoint": "tools/build.py",
    "args": ["--book", "{item.id}", "--skip-compile", "--skip-qa"],
    "env": {
      "LONEWOLF_MATERIALS": "{materialsDir}"
    }
  },
  "items": [
    {
      "id": "01",
      "title": "Book 1: Flight from the Dark",
      "lastUpdateTime": "2026-11-29T00:00:00Z",
      "notes": "Initial release.",
      "outputInk": "book01/build/full/book01_full.ink",
      "outputName": "lonewolf01",
      "downloads": [
        {
          "url": "https://www.projectaon.org/en/epub/lw/01fftd.epub",
          "dest": "01 - Flight from the Dark/01fftd.epub"
        },
        {
          "url": "https://www.projectaon.org/en/xhtml/lw/01fftd/01fftd.zip",
          "dest": "01 - Flight from the Dark/01fftd.xhtml.zip",
          "extractTo": "01 - Flight from the Dark/xhtml"
        }
      ]
    }
  ]
}
```

---

### Top-Level Fields

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `schemaVersion` | `1` | No (default `1`) | Manifest schema version. Must be `1`. |
| `id` | `string` | **Yes** | Stable unique identifier for the converter (used as the key for local build history and update tracking). |
| `name` | `string` | **Yes** | Human-readable converter name shown in the wizard. |
| `description` | `string` | No | Short summary of the converter project. |
| `author` | `string` | No | Converter and/or original work attribution. |
| `homepage` | `string` | No | Project homepage or repository URL. |
| `notes` | `string \| string[]` | No | Converter-wide notes shown above the book list (e.g. caveats, save-compatibility notes). Arrays of strings are joined with newlines. |
| `licenseNotice` | `object` | No | Optional license prompt shown before book selection. Omit if no license acknowledgement is needed. |
| `runtime` | `object` | **Yes** | Execution configuration for the converter script. |
| `items` | `object[]` | **Yes** | Non-empty list of convertible books/stories. |

> [!NOTE]
> **Do not hardcode `source` in a repo-hosted `eenk-converter.json`.** eenky automatically infers the repository and branch (or local folder) from where the manifest was loaded, so forks, feature branches, and local checkouts work without editing the manifest.

---

### `licenseNotice` (optional)

When present, the wizard displays a dedicated **License** step requiring explicit confirmation before continuing. At least `title` or `summary` must be non-empty.

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `title` | `string` | Conditional | Heading for the license step (defaults to `"License"` if only `summary` is set). |
| `summary` | `string` | Conditional | Plain-text summary of the license terms. |
| `url` | `string` | No | `http://` or `https://` link to the full license text (opens in the system browser). |

---

### `runtime`

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `type` | `"pyodide"` | No (default `"pyodide"`) | Sandbox runtime type. Currently only `"pyodide"` is supported. |
| `entrypoint` | `string` | **Yes** | Path to the Python entrypoint script relative to the repository root (e.g. `"tools/build.py"`). |
| `args` | `string[]` | No | CLI arguments passed to `entrypoint`. Supports `{item.id}` substitution. |
| `env` | `Record<string, string>` | No | Environment variables injected during execution. Supports `{materialsDir}` (`/materials`) and `{workDir}` (`/work`) placeholders. |
| `packages` | `string[]` | No | Optional Pyodide package names loaded via `pyodide.loadPackage(...)` before execution. |

---

### `items[]`

Each entry represents a selectable book or story in the wizard.

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `id` | `string` | **Yes** | Unique item identifier within the manifest (substituted for `{item.id}` in `runtime.args`). |
| `title` | `string` | **Yes** | Display title shown in the **Select Books** step. |
| `outputInk` | `string` | **Yes** | Relative path inside `/work` to the main `.ink` file produced by the converter script. |
| `outputName` | `string` | **Yes** | Safe output base name (`[A-Za-z0-9._-]+`, no path separators). Produces `<outputName>.eenk` or `<outputName>/<outputName>.ink`. |
| `lastUpdateTime` | `string` | No | Optional ISO-8601 date (`"2026-11-29"`) or UTC timestamp (`"2026-11-29T12:00:00Z"`) indicating when this item was last updated. Used by eenky to highlight updated books and pre-select them for rebuilding. |
| `notes` | `string \| string[]` | No | Per-book notes shown directly beneath the book title (e.g. recent fixes or known issues). |
| `downloads` | `object[]` | No | External source files to download into `/materials` before running the converter. Omit if all inputs are already inside the repository. |

### `items[].downloads[]` (optional)

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `url` | `string` | **Yes** | `http://` or `https://` URL to fetch. |
| `dest` | `string` | **Yes** | Relative destination path inside `/materials`. Path traversal (`..`) is rejected. |
| `extractTo` | `string` | No | If set, extracts the downloaded ZIP archive into this relative directory inside `/materials`. |

---

## Update Tracking (`lastUpdateTime`)

Whenever a user successfully exports an item, eenky records its `lastUpdateTime` (alongside the build timestamp) in `userData/converter-history.json`.

The next time the manifest is loaded:
- Items whose `lastUpdateTime` is newer than the last built timestamp display an **Update available** badge and are pre-selected by default.
- Previously built items with no newer `lastUpdateTime` display a **Built** badge.
- Known repositories with previously built books are also checked in the background on Step 1 so an **Update available** badge appears directly on the repository card.

---

## Pyodide Sandbox Notes

Keep the following constraints in mind when authoring converter scripts for eenky:

- **Filesystem mounts**: Only `/work` (an isolated copy of your repository, excluding `.git`, `Materials`, `build`, `ingest_output`, and `__pycache__`) and `/materials` (downloaded item files) are accessible. Current working directory is `/work`.
- **Standard library & packages**: Prefer pure-Python scripts using the standard library. If you need third-party libraries bundled with Pyodide (such as `beautifulsoup4`, `lxml`, or `pillow`), list them in `runtime.packages`.
- **Subprocess orchestration**: Pyodide cannot spawn OS child processes, so eenky shims `subprocess.run` in-process via `runpy.run_path` for Python script invocations (`[sys.executable, script, ...]`). Avoid shelling out to native binaries; let eenky handle Ink compilation (`inklecate` → `inkcpp_cl` → `.eenk`).
- **Assets**: Any `.png`, `.jpg`, `.jpeg`, or `.ink` files placed alongside `outputInk` (as well as `INCLUDE`d files) are automatically picked up during `.eenk` compilation and portable Ink project export.

---

## Testing Locally & Submitting to Known Repositories

1. Open **Story Converter** in eenky.
2. Enable the **Advanced** toggle in the bottom-left sidebar.
3. Choose your local repository directory under **Local Project** and click **Next →** to inspect or tweak the loaded `eenk-converter.json` in the **Manifest Config** step before running.
4. Once your repository is public on GitHub with `eenk-converter.json` at the root, anyone can load it directly via **Custom Repository** (`owner/repo`).
5. To have your converter listed under the built-in known repositories, open a PR adding an entry to `KNOWN_REPOS` in [`app/main-process/converterCatalog.js`](../app/main-process/converterCatalog.js).
