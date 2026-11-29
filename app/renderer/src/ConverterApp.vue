<template>
  <div class="flasher-shell">
    <!-- Sidebar stepper -->
    <aside class="flasher-sidebar" aria-label="Converter steps">
      <div
        v-for="(s, idx) in visibleSteps"
        :key="s.key"
        class="step-indicator"
        :class="{ active: currentStepKey === s.key, done: isStepDone(idx, s.key) }"
      >
        <div class="step-dot">{{ isStepDone(idx, s.key) ? '✓' : idx + 1 }}</div>
        <div class="step-label">
          <strong>{{ s.label }}</strong>
        </div>
      </div>

      <label class="advanced-toggle" :class="{ disabled: isBuilding }">
        <input
          type="checkbox"
          :checked="advancedMode"
          :disabled="isBuilding"
          @change="toggleAdvancedMode($event.target.checked)"
        />
        <span>Advanced</span>
      </label>
    </aside>

    <!-- Main content area -->
    <main class="flasher-main">
      <!-- STEP 1: Source -->
      <div class="step-panel" :class="{ active: currentStepKey === 'source' }" role="region" aria-labelledby="step-source-heading">
        <span class="step-heading" id="step-source-heading">Select Conversion Project</span>

        <div v-if="knownRepos.length > 0" class="source-section">
          <div class="selection-grid one-col" role="radiogroup" aria-label="Known converter repositories">
            <button
              v-for="repo in knownRepos"
              :key="repo.id"
              type="button"
              class="select-card repo-select-card"
              :class="{ selected: sourceMode === 'known' && selectedKnownRepoId === repo.id }"
              role="radio"
              :aria-checked="sourceMode === 'known' && selectedKnownRepoId === repo.id"
              :data-repo-id="repo.id"
              @click="selectKnownRepo(repo.id)"
            >
              <div class="repo-card-header">
                <span class="card-title">{{ repo.name }}</span>
                <span
                  v-if="repoUpdates[repo.id]?.hasUpdates"
                  class="status-badge status-update"
                >
                  Update available
                </span>
              </div>
              <span v-if="repo.description" class="card-desc">{{ repo.description }}</span>
            </button>
          </div>
        </div>

        <div class="source-section">
          <div
            class="source-input-box"
            :class="{ selected: sourceMode === 'github' }"
            @click="activateGitHubMode"
          >
            <div class="repo-card-header">
              <label class="source-section-label" for="github-repo-input">Custom Repository</label>
            </div>
            <input
              id="github-repo-input"
              v-model="githubRepoInput"
              type="text"
              class="dest-input"
              placeholder="owner/repo or https://github.com/owner/repo"
              autocomplete="off"
              spellcheck="false"
              @focus="activateGitHubMode"
              @input="onGitHubInput"
              @keydown.enter.prevent="loadSourceAndNext"
            />
          </div>
        </div>

        <div v-if="advancedMode" class="source-section">
          <div
            class="source-input-box"
            :class="{ selected: sourceMode === 'local' }"
          >
            <div class="version-row">
              <div class="repo-card-header">
                <label class="source-section-label" for="local-folder-input">Local Project</label>
              </div>
              <input
                id="local-folder-input"
                type="text"
                class="dest-input"
                :value="localFolderPath"
                readonly
                placeholder="Choose folder containing eenk-converter.json…"
                @click="pickLocalSourceFolder"
              />
              <button type="button" class="btn btn-secondary" data-action="browse-local" @click="pickLocalSourceFolder">
                <span class="material-symbols-outlined">folder_open</span>
                Browse…
              </button>
            </div>
          </div>
        </div>

        <p v-if="sourceError" class="config-error" role="alert">{{ sourceError }}</p>

        <div class="nav-btns">
          <button
            type="button"
            class="btn btn-primary"
            :disabled="isLoadingManifest || !canLoadSource"
            @click="loadSourceAndNext"
          >
            {{ isLoadingManifest ? 'Loading…' : 'Next →' }}
          </button>
        </div>
      </div>

      <!-- STEP 1.5 (Advanced): Manifest Config -->
      <div class="step-panel" :class="{ active: currentStepKey === 'config' }" role="region" aria-labelledby="step-config-heading">
        <span class="step-heading" id="step-config-heading">
          <span>Manifest Config</span>
          <span v-if="sourceSummaryLabel" class="heading-meta">{{ sourceSummaryLabel }}</span>
        </span>

        <textarea
          v-model="configText"
          class="config-editor"
          spellcheck="false"
          aria-label="Manifest configuration JSON"
        ></textarea>

        <p v-if="configError" class="config-error" role="alert">{{ configError }}</p>

        <div class="nav-btns">
          <div class="nav-btns-left">
            <button type="button" class="btn btn-ghost" @click="currentStepKey = 'source'">← Back</button>
            <button type="button" class="btn btn-ghost" @click="resetConfig">Reset</button>
          </div>
          <button type="button" class="btn btn-primary" :disabled="Boolean(configError)" @click="applyConfigAndNext">
            Next →
          </button>
        </div>
      </div>

      <!-- STEP 2 (Optional): License -->
      <div class="step-panel" :class="{ active: currentStepKey === 'license' }" role="region" aria-labelledby="step1-heading">
        <span class="step-heading" id="step1-heading">{{ activeRecipe?.licenseNotice?.title || 'License' }}</span>

        <div class="critical-warning" role="alert">
          <div class="warning-title">
            <span class="material-symbols-outlined warning-icon">warning</span>
            License Notice
          </div>
          <p v-if="activeRecipe?.licenseNotice?.summary">
            {{ activeRecipe.licenseNotice.summary }}
            <template v-if="activeRecipe?.licenseNotice?.url">
              <a href="#" @click.prevent="openExternal(activeRecipe.licenseNotice.url)">Full license</a>.
            </template>
          </p>
          <p v-else-if="activeRecipe?.licenseNotice?.url">
            <a href="#" @click.prevent="openExternal(activeRecipe.licenseNotice.url)">Read full license</a>.
          </p>
          <p>
            <em>Temporary downloads are deleted automatically when done.</em>
          </p>
        </div>

        <div class="confirm-checkbox-row">
          <input type="checkbox" id="license-confirm" v-model="licenseAccepted" aria-required="true" />
          <label for="license-confirm">I agree to the license terms.</label>
        </div>

        <div class="nav-btns">
          <button type="button" class="btn btn-ghost" @click="goBackFromLicense">← Back</button>
          <button type="button" class="btn btn-primary" :disabled="!licenseAccepted || !activeRecipe" @click="currentStepKey = 'books'">
            Next →
          </button>
        </div>
      </div>

      <!-- STEP 3: Books -->
      <div class="step-panel" :class="{ active: currentStepKey === 'books' }" role="region" aria-labelledby="step2-heading">
        <span class="step-heading" id="step2-heading">
          <span>Select Books</span>
          <span v-if="activeRecipe?.name" class="heading-meta">{{ activeRecipe.name }}</span>
        </span>

        <div v-if="activeRecipe?.notes" class="converter-notes" role="note">
          <span class="material-symbols-outlined notes-icon">info</span>
          <div class="notes-text">{{ activeRecipe.notes }}</div>
        </div>

        <div class="selection-grid one-col" role="group" aria-label="Select books">
          <button
            v-for="item in (activeRecipe?.items || [])"
            :key="item.id"
            type="button"
            class="select-card book-select-card"
            :class="{ selected: selectedItemIds.includes(item.id) }"
            :aria-pressed="selectedItemIds.includes(item.id)"
            :data-item-id="item.id"
            @click="toggleBook(item.id)"
          >
            <span class="material-symbols-outlined book-check-icon">
              {{ selectedItemIds.includes(item.id) ? 'check_box' : 'check_box_outline_blank' }}
            </span>
            <div class="book-card-body">
              <div class="book-card-header">
                <span class="card-title">{{ item.title }}</span>
                <div class="book-badges">
                  <span
                    v-if="itemStatuses[item.id]?.updateAvailable"
                    class="status-badge status-update"
                  >
                    Update available
                  </span>
                  <span
                    v-else-if="itemStatuses[item.id]?.built"
                    class="status-badge status-built"
                  >
                    Built
                  </span>
                  <span v-if="item.lastUpdateTime" class="book-date">
                    {{ formatUpdateDate(item.lastUpdateTime) }}
                  </span>
                </div>
              </div>
              <span v-if="item.notes" class="book-notes">{{ item.notes }}</span>
            </div>
          </button>
        </div>

        <div class="nav-btns">
          <button type="button" class="btn btn-ghost" @click="goBackFromBooks">← Back</button>
          <button type="button" class="btn btn-primary" :disabled="selectedItemIds.length === 0" @click="currentStepKey = 'output'">
            Next →
          </button>
        </div>
      </div>

      <!-- STEP 4: Output -->
      <div class="step-panel" :class="{ active: currentStepKey === 'output' }" role="region" aria-labelledby="step3-heading">
        <span class="step-heading" id="step3-heading">Output</span>

        <div class="selection-grid two-col" role="radiogroup" aria-label="Export format">
          <button
            type="button"
            class="select-card"
            :class="{ selected: exportMode === 'eenk' }"
            role="radio"
            :aria-checked="exportMode === 'eenk'"
            data-mode="eenk"
            @click="exportMode = 'eenk'"
          >
            <span class="material-symbols-outlined card-icon">inventory_2</span>
            <div>
              <span class="card-title">eenk Package</span>
              <span class="card-desc" style="display:block;margin-top:0.35rem;">
                For direct transfer to device
              </span>
            </div>
          </button>

          <button
            type="button"
            class="select-card"
            :class="{ selected: exportMode === 'ink' }"
            role="radio"
            :aria-checked="exportMode === 'ink'"
            data-mode="ink"
            @click="exportMode = 'ink'"
          >
            <span class="material-symbols-outlined card-icon">edit_document</span>
            <div>
              <span class="card-title">Ink Project</span>
              <span class="card-desc" style="display:block;margin-top:0.35rem;">
                Editable Ink source files
              </span>
            </div>
          </button>
        </div>

        <div class="version-row">
          <label for="dest-folder-input">Folder:</label>
          <input
            id="dest-folder-input"
            type="text"
            class="dest-input"
            :value="destinationDir"
            readonly
            placeholder="Choose destination folder…"
          />
          <button type="button" class="btn btn-secondary" @click="pickFolder">
            <span class="material-symbols-outlined">folder_open</span>
            Browse…
          </button>
        </div>

        <div class="nav-btns">
          <button type="button" class="btn btn-ghost" @click="currentStepKey = 'books'">← Back</button>
          <button type="button" class="btn btn-primary" :disabled="!destinationDir" @click="startBuild">
            <span class="material-symbols-outlined">bolt</span>
            Convert
          </button>
        </div>
      </div>

      <!-- STEP 5: Convert -->
      <div class="step-panel" :class="{ active: currentStepKey === 'convert' }" role="region" aria-labelledby="step4-heading">
        <span class="step-heading" id="step4-heading">Convert</span>

        <div class="progress-section" aria-live="polite">
          <div class="progress-label">
            <span>{{ buildStatus }}</span>
            <span style="float:right;font-variant-numeric:tabular-nums;">{{ buildPercent }}%</span>
          </div>
          <div class="progress-bar-wrap" role="progressbar" :aria-valuenow="buildPercent" aria-valuemin="0" aria-valuemax="100">
            <div
              class="progress-bar-fill"
              :class="{ complete: buildPercent === 100 && !buildError }"
              :style="{ width: buildPercent + '%' }"
            ></div>
          </div>
          <pre ref="logContainer" class="flash-log" aria-label="Conversion output log">{{ logs.join('\n') || 'Starting…' }}</pre>
        </div>

        <div v-if="buildError" class="critical-warning" role="alert">
          <div class="warning-title">
            <span class="material-symbols-outlined warning-icon">error</span>
            {{ buildCancelled ? 'Cancelled' : 'Conversion Failed' }}
          </div>
          <p>{{ buildError }}</p>
        </div>

        <div class="nav-btns">
          <template v-if="isBuilding">
            <button type="button" class="btn btn-ghost" @click="cancelBuild">Cancel</button>
          </template>
          <template v-else-if="buildError">
            <button type="button" class="btn btn-ghost" @click="currentStepKey = 'output'">← Back</button>
            <button type="button" class="btn btn-primary" @click="startBuild">Retry</button>
          </template>
        </div>
      </div>
    </main>

    <!-- Minimal Success Modal -->
    <div v-if="showSuccessModal" class="success-overlay" role="dialog" aria-modal="true">
      <div class="success-modal">
        <div class="success-heading">
          <span class="material-symbols-outlined success-icon">check_circle</span>
          <h3>Done</h3>
        </div>
        <p class="success-text">
          Saved {{ buildResults.length }}
          {{ exportMode === 'eenk'
            ? (buildResults.length === 1 ? '.eenk package' : '.eenk packages')
            : (buildResults.length === 1 ? 'Ink project' : 'Ink projects') }}
          to
          <a href="#" @click.prevent="revealPath(buildResults[0]?.outputPath || destinationDir)">{{ destinationDir }}</a>.
        </p>

        <div class="success-actions">
          <button type="button" class="btn btn-ghost" @click="closeWindow">Dismiss</button>
          <button
            v-if="exportMode === 'eenk'"
            type="button"
            class="btn btn-primary"
            @click="openDeviceManagerAndClose"
          >
            <span class="material-symbols-outlined">usb</span>
            Open Device Manager
          </button>
          <button
            v-else-if="buildResults.length > 0"
            type="button"
            class="btn btn-primary"
            @click="openInkProject(buildResults[0].outputPath)"
          >
            <span class="material-symbols-outlined">edit_document</span>
            Open Ink Project
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, computed, onMounted, onUnmounted, nextTick } from 'vue';

// Step 1: Source selection state
const knownRepos = ref([]);
const repoUpdates = ref({});
const sourceMode = ref('known'); // 'known' | 'github' | 'local'
const selectedKnownRepoId = ref('');
const githubRepoInput = ref('');
const localFolderPath = ref('');
const isLoadingManifest = ref(false);
const sourceError = ref('');

// Loaded / customized manifest state
const loadedManifest = ref(null);
const loadedSource = ref(null);
const itemStatuses = ref({});
const customManifest = ref(null);
const advancedMode = ref(false);
const configText = ref('');

// Wizard state
const selectedItemIds = ref([]);
const licenseAccepted = ref(false);
const currentStepKey = ref('source'); // 'source' | 'config' | 'license' | 'books' | 'output' | 'convert'
const exportMode = ref('eenk'); // 'eenk' | 'ink'
const destinationDir = ref('');

// Conversion progress state
const isBuilding = ref(false);
const buildStatus = ref('');
const buildPercent = ref(0);
const buildError = ref('');
const buildCancelled = ref(false);
const logs = ref([]);
const logContainer = ref(null);

const showSuccessModal = ref(false);
const buildResults = ref([]);

let unsubscribeProgress = null;

function hasLicenseNotice(recipe) {
  const notice = recipe && recipe.licenseNotice;
  if (!notice || typeof notice !== 'object') return false;
  return Boolean((notice.summary && String(notice.summary).trim()) || (notice.title && String(notice.title).trim()));
}

const activeRecipe = computed(() => customManifest.value || loadedManifest.value);
const activeHasLicense = computed(() => hasLicenseNotice(activeRecipe.value));

const visibleSteps = computed(() => {
  const steps = [{ key: 'source', label: 'Source' }];
  if (advancedMode.value) {
    steps.push({ key: 'config', label: 'Config' });
  }
  if (!activeRecipe.value || activeHasLicense.value) {
    steps.push({ key: 'license', label: 'License' });
  }
  steps.push(
    { key: 'books', label: 'Books' },
    { key: 'output', label: 'Output' },
    { key: 'convert', label: 'Convert' }
  );
  return steps;
});

const currentStepIndex = computed(() =>
  visibleSteps.value.findIndex(s => s.key === currentStepKey.value)
);

function isStepDone(idx, key) {
  if (key === 'convert' && showSuccessModal.value) return true;
  return idx < currentStepIndex.value;
}

const canLoadSource = computed(() => {
  if (sourceMode.value === 'known') {
    return Boolean(selectedKnownRepoId.value);
  }
  if (sourceMode.value === 'github') {
    return Boolean(githubRepoInput.value.trim());
  }
  if (sourceMode.value === 'local') {
    return Boolean(localFolderPath.value.trim());
  }
  return false;
});

const sourceSummaryLabel = computed(() => {
  const src = activeRecipe.value?.source || loadedSource.value;
  if (!src) return '';
  if (src.type === 'github') {
    return src.ref ? `${src.repo} @ ${src.ref}` : src.repo;
  }
  if (src.type === 'local') {
    return src.path;
  }
  return '';
});

function normalizeNotesClient(notes) {
  if (notes === undefined || notes === null) return '';
  if (typeof notes === 'string') return notes.trim();
  if (Array.isArray(notes)) {
    return notes.filter(l => typeof l === 'string' && l.trim()).map(l => l.trim()).join('\n');
  }
  return null;
}

const parsedConfig = computed(() => {
  if (!configText.value.trim()) {
    return { recipe: null, error: 'Manifest JSON cannot be empty.' };
  }
  try {
    const parsed = JSON.parse(configText.value);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { recipe: null, error: 'Manifest must be a JSON object.' };
    }
    if (parsed.schemaVersion !== undefined && parsed.schemaVersion !== 1) {
      return { recipe: null, error: '"schemaVersion" must be 1.' };
    }
    if (!parsed.id || typeof parsed.id !== 'string' || !parsed.id.trim()) {
      return { recipe: null, error: '"id" is required.' };
    }
    if (!parsed.name || typeof parsed.name !== 'string' || !parsed.name.trim()) {
      return { recipe: null, error: '"name" is required.' };
    }
    if (parsed.source !== undefined && parsed.source !== null) {
      if (!['github', 'local'].includes(parsed.source.type)) {
        return { recipe: null, error: '"source.type" must be "github" or "local".' };
      }
      if (parsed.source.type === 'github' && !parsed.source.repo) {
        return { recipe: null, error: '"source.repo" is required for github source.' };
      }
      if (parsed.source.type === 'local' && !parsed.source.path) {
        return { recipe: null, error: '"source.path" is required for local source.' };
      }
    } else if (!loadedSource.value) {
      return { recipe: null, error: 'Missing "source" (load from Step 1 or add a "source" object).' };
    }
    if (parsed.licenseNotice !== undefined && parsed.licenseNotice !== null) {
      if (typeof parsed.licenseNotice !== 'object' || Array.isArray(parsed.licenseNotice)) {
        return { recipe: null, error: '"licenseNotice" must be an object when provided.' };
      }
      if (!parsed.licenseNotice.summary && !parsed.licenseNotice.title) {
        return { recipe: null, error: '"licenseNotice" requires at least "summary" or "title".' };
      }
    }
    if (normalizeNotesClient(parsed.notes) === null) {
      return { recipe: null, error: '"notes" must be a string or an array of strings.' };
    }
    if (!parsed.runtime || !parsed.runtime.entrypoint) {
      return { recipe: null, error: '"runtime.entrypoint" is required.' };
    }
    if (!Array.isArray(parsed.items) || parsed.items.length === 0) {
      return { recipe: null, error: '"items" must be a non-empty array.' };
    }
    for (const item of parsed.items) {
      if (!item || !item.id || !item.title || !item.outputInk || !item.outputName) {
        return { recipe: null, error: 'Each item requires "id", "title", "outputInk", and "outputName".' };
      }
      if (normalizeNotesClient(item.notes) === null) {
        return { recipe: null, error: `Item "${item.id}": "notes" must be a string or array of strings.` };
      }
    }
    const normalized = {
      ...parsed,
      ...(normalizeNotesClient(parsed.notes) ? { notes: normalizeNotesClient(parsed.notes) } : {}),
      items: parsed.items.map(item => ({
        ...item,
        ...(normalizeNotesClient(item.notes) ? { notes: normalizeNotesClient(item.notes) } : {})
      }))
    };
    return { recipe: normalized, error: '' };
  } catch (err) {
    return { recipe: null, error: `Invalid JSON: ${err.message}` };
  }
});

const configError = computed(() => parsedConfig.value.error);

function formatUpdateDate(raw) {
  if (!raw || typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  const isoDateMatch = trimmed.match(/^(\d{4}-\d{2}-\d{2})/);
  return isoDateMatch ? isoDateMatch[1] : trimmed;
}

function selectDefaultItems(recipe, statuses = {}) {
  const items = recipe?.items || [];
  if (items.length === 0) {
    selectedItemIds.value = [];
    return;
  }
  const updatedIds = items.filter(i => statuses[i.id]?.updateAvailable).map(i => i.id);
  if (updatedIds.length > 0) {
    selectedItemIds.value = updatedIds;
  } else {
    selectedItemIds.value = [items[0].id];
  }
}

function syncSelectedItems(recipe) {
  const validIds = new Set((recipe?.items || []).map(i => i.id));
  const kept = selectedItemIds.value.filter(id => validIds.has(id));
  if (kept.length > 0) {
    selectedItemIds.value = kept;
  } else {
    selectDefaultItems(recipe, itemStatuses.value);
  }
}

function selectKnownRepo(repoId) {
  sourceMode.value = 'known';
  selectedKnownRepoId.value = repoId;
  sourceError.value = '';
}

function activateGitHubMode() {
  sourceMode.value = 'github';
  sourceError.value = '';
}

function onGitHubInput() {
  sourceMode.value = 'github';
  sourceError.value = '';
}

async function pickLocalSourceFolder() {
  if (!window.api?.converter?.selectFolder) return;
  const folder = await window.api.converter.selectFolder({
    title: 'Select Local Converter Folder',
    existingOnly: true
  });
  if (folder) {
    localFolderPath.value = folder;
    sourceMode.value = 'local';
    sourceError.value = '';
  }
}

function buildSourceInput() {
  if (sourceMode.value === 'known') {
    return { type: 'known', id: selectedKnownRepoId.value };
  }
  if (sourceMode.value === 'github') {
    return { type: 'github', input: githubRepoInput.value.trim() };
  }
  if (sourceMode.value === 'local') {
    return { type: 'local', path: localFolderPath.value.trim() };
  }
  return null;
}

async function loadSourceAndNext() {
  if (isLoadingManifest.value || !canLoadSource.value) return;
  const sourceInput = buildSourceInput();
  if (!sourceInput || !window.api?.converter?.loadManifest) return;

  isLoadingManifest.value = true;
  sourceError.value = '';

  try {
    const res = await window.api.converter.loadManifest(sourceInput);
    if (!res || !res.ok || !res.manifest) {
      sourceError.value = res?.error || 'Failed to load converter manifest.';
      return;
    }

    loadedManifest.value = res.manifest;
    loadedSource.value = res.source || null;
    itemStatuses.value = res.itemStatuses || {};
    customManifest.value = null;
    licenseAccepted.value = false;
    configText.value = JSON.stringify(res.manifest, null, 2);
    selectDefaultItems(res.manifest, itemStatuses.value);

    if (advancedMode.value) {
      currentStepKey.value = 'config';
    } else if (hasLicenseNotice(res.manifest)) {
      currentStepKey.value = 'license';
    } else {
      currentStepKey.value = 'books';
    }
  } catch (err) {
    sourceError.value = err?.message || String(err);
  } finally {
    isLoadingManifest.value = false;
  }
}

function toggleAdvancedMode(enabled) {
  if (isBuilding.value) return;
  advancedMode.value = enabled;
  if (enabled) {
    if (loadedManifest.value) {
      if (!configText.value) {
        configText.value = JSON.stringify(activeRecipe.value, null, 2);
      }
      if (currentStepKey.value !== 'source') {
        currentStepKey.value = 'config';
      }
    }
  } else {
    customManifest.value = null;
    if (sourceMode.value === 'local') {
      sourceMode.value = knownRepos.value.length > 0 ? 'known' : 'github';
    }
    if (loadedManifest.value) {
      configText.value = JSON.stringify(loadedManifest.value, null, 2);
      syncSelectedItems(loadedManifest.value);
    }
    if (currentStepKey.value === 'config') {
      if (loadedManifest.value) {
        currentStepKey.value = hasLicenseNotice(loadedManifest.value) ? 'license' : 'books';
      } else {
        currentStepKey.value = 'source';
      }
    }
  }
}

function resetConfig() {
  if (loadedManifest.value) {
    configText.value = JSON.stringify(loadedManifest.value, null, 2);
    customManifest.value = null;
    syncSelectedItems(loadedManifest.value);
  }
}

function applyConfigAndNext() {
  if (parsedConfig.value.error || !parsedConfig.value.recipe) return;
  const prevLicense = JSON.stringify(activeRecipe.value?.licenseNotice || null);
  const nextLicense = JSON.stringify(parsedConfig.value.recipe.licenseNotice || null);
  customManifest.value = parsedConfig.value.recipe;
  if (prevLicense !== nextLicense) {
    licenseAccepted.value = false;
  }
  syncSelectedItems(customManifest.value);
  currentStepKey.value = hasLicenseNotice(customManifest.value) ? 'license' : 'books';
}

function goBackFromLicense() {
  currentStepKey.value = advancedMode.value ? 'config' : 'source';
}

function goBackFromBooks() {
  if (activeHasLicense.value) {
    currentStepKey.value = 'license';
  } else if (advancedMode.value) {
    currentStepKey.value = 'config';
  } else {
    currentStepKey.value = 'source';
  }
}

function applyTheme(nextTheme) {
  let resolved = nextTheme;
  if (!resolved || resolved === 'system' || resolved === 'os') {
    resolved = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  document.body.classList.add('electron-embed');
  document.body.classList.remove('theme-dark', 'theme-light', 'dark', 'light');
  document.body.classList.add(`theme-${resolved}`);
}

onMounted(async () => {
  applyTheme('system');

  if (window.api?.receive) {
    window.api.receive('change-theme', (newTheme) => applyTheme(newTheme));
  }
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', (e) => {
    applyTheme(e.matches ? 'dark' : 'light');
  });

  if (window.api?.converter?.getKnownRepos) {
    const res = await window.api.converter.getKnownRepos();
    const repos = Array.isArray(res) ? res : (res?.repos || []);
    knownRepos.value = repos;
    if (repos.length > 0) {
      selectedKnownRepoId.value = repos[0].id;
      sourceMode.value = 'known';
    } else {
      sourceMode.value = 'github';
    }
  }

  if (window.api?.converter?.checkUpdates) {
    window.api.converter.checkUpdates()
      .then((updates) => {
        if (updates && typeof updates === 'object') {
          repoUpdates.value = updates;
        }
      })
      .catch(() => {});
  }

  if (window.api?.converter?.onProgress) {
    unsubscribeProgress = window.api.converter.onProgress((payload) => {
      if (!payload) return;
      if (payload.status) buildStatus.value = payload.status;
      if (typeof payload.percent === 'number') buildPercent.value = payload.percent;
      if (payload.log) {
        logs.value.push(payload.log);
        nextTick(() => {
          if (logContainer.value) {
            logContainer.value.scrollTop = logContainer.value.scrollHeight;
          }
        });
      }
    });
  }
});

onUnmounted(() => {
  if (unsubscribeProgress) unsubscribeProgress();
});

function toggleBook(id) {
  const idx = selectedItemIds.value.indexOf(id);
  if (idx >= 0) {
    selectedItemIds.value.splice(idx, 1);
  } else {
    selectedItemIds.value.push(id);
  }
}

async function pickFolder() {
  if (!window.api?.converter?.selectFolder) return;
  const folder = await window.api.converter.selectFolder({
    title: 'Select Destination Folder'
  });
  if (folder) {
    destinationDir.value = folder;
  }
}

async function startBuild() {
  if (!activeRecipe.value || !destinationDir.value) return;
  currentStepKey.value = 'convert';
  isBuilding.value = true;
  buildError.value = '';
  buildCancelled.value = false;
  buildPercent.value = 2;
  buildStatus.value = 'Starting…';
  logs.value = [];
  buildResults.value = [];
  showSuccessModal.value = false;

  const orderedIds = activeRecipe.value.items
    .map(i => i.id)
    .filter(id => selectedItemIds.value.includes(id));

  const resolvedSource = activeRecipe.value.source || loadedSource.value || null;
  const payload = {
    recipeId: activeRecipe.value.id,
    manifest: JSON.parse(JSON.stringify(activeRecipe.value)),
    source: resolvedSource ? JSON.parse(JSON.stringify(resolvedSource)) : null,
    itemIds: orderedIds,
    exportMode: exportMode.value,
    destinationDir: destinationDir.value
  };
  if (advancedMode.value && customManifest.value) {
    payload.recipeOverride = JSON.parse(JSON.stringify(customManifest.value));
  }

  const res = await window.api.converter.run(payload);

  isBuilding.value = false;

  if (res && res.ok) {
    buildPercent.value = 100;
    buildStatus.value = 'Done';
    buildResults.value = res.results || [];
    for (const r of buildResults.value) {
      itemStatuses.value = {
        ...itemStatuses.value,
        [r.id]: {
          built: true,
          updateAvailable: false,
          builtAt: new Date().toISOString()
        }
      };
    }
    showSuccessModal.value = true;
  } else {
    buildCancelled.value = Boolean(res?.cancelled);
    buildError.value = res?.error || 'Unknown error occurred.';
    buildStatus.value = buildCancelled.value ? 'Cancelled' : 'Failed';
  }
}

async function cancelBuild() {
  if (window.api?.converter?.cancel) {
    buildStatus.value = 'Cancelling…';
    await window.api.converter.cancel();
  }
}

function openExternal(url) {
  if (url && window.api?.openExternal) {
    window.api.openExternal(url);
  }
}

function revealPath(targetPath) {
  if (targetPath && window.api?.converter?.revealPath) {
    window.api.converter.revealPath(targetPath);
  }
}

async function openDeviceManagerAndClose() {
  if (window.api?.invoke) {
    await window.api.invoke('eenk:open-device-management');
    await window.api.invoke('eenk:close-story-converter');
  }
}

async function openInkProject(inkPath) {
  if (inkPath && window.api?.invoke) {
    await window.api.invoke('eenk:open-project', inkPath);
    await window.api.invoke('eenk:close-story-converter');
  }
}

async function closeWindow() {
  if (isBuilding.value) {
    await cancelBuild();
  }
  if (window.api?.invoke) {
    await window.api.invoke('eenk:close-story-converter');
  } else {
    window.close();
  }
}
</script>

<style scoped>
.flasher-shell {
  flex: 1;
  min-height: 0;
  height: 100%;
}

.flasher-sidebar,
.flasher-main {
  min-height: 0;
}

/* Keep log readable in both light and dark themes */
.flash-log {
  background: #111111;
  color: #E4E4E4;
}

.heading-meta {
  font-size: 0.72rem;
  font-weight: 600;
  opacity: 0.78;
  text-transform: none;
  letter-spacing: 0;
  align-self: center;
  max-width: 55%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.source-section {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}

.source-section-label {
  font-family: var(--font-heading);
  font-size: 0.76rem;
  font-weight: 800;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  opacity: 0.75;
}

.repo-select-card {
  text-align: left;
  gap: 0.35rem;
}

.repo-card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  width: 100%;
}

.source-input-box {
  border: var(--border);
  background: var(--color-bg);
  padding: 0.85rem 1rem;
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  transition: border-color 0.1s, box-shadow 0.1s;
}

.source-input-box.selected {
  border-color: var(--color-accent);
  box-shadow: var(--shadow-hard-accent, 4px 4px 0 var(--color-accent));
  background: var(--color-accent-light);
}

.source-hint {
  font-size: 0.76rem;
  opacity: 0.78;
  line-height: 1.4;
}

.source-hint code {
  font-family: 'Courier New', Courier, monospace;
  font-size: 0.74rem;
}

.converter-notes {
  border: var(--border);
  background: var(--color-bg);
  box-shadow: var(--shadow-hard-sm);
  padding: 0.85rem 1rem;
  display: flex;
  align-items: flex-start;
  gap: 0.65rem;
}

.notes-icon {
  font-size: 1.15rem;
  color: var(--color-accent);
  flex-shrink: 0;
  margin-top: 0.05rem;
}

.notes-text {
  font-size: 0.84rem;
  line-height: 1.5;
  white-space: pre-line;
  user-select: text;
  -webkit-user-select: text;
}

.advanced-toggle {
  margin-top: auto;
  display: inline-flex;
  align-items: center;
  gap: 0.45rem;
  padding: 0.35rem 0.5rem;
  background: var(--color-bg);
  border: var(--border);
  font-family: var(--font-heading);
  font-size: 0.72rem;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--color-fg);
  cursor: pointer;
  align-self: flex-start;
}

.advanced-toggle.disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.advanced-toggle input {
  accent-color: var(--color-accent);
  cursor: inherit;
}

.config-editor {
  width: 100%;
  height: 300px;
  padding: 0.75rem;
  border: var(--border);
  background: #111111;
  color: #E4E4E4;
  font-family: 'Courier New', Courier, monospace;
  font-size: 0.78rem;
  line-height: 1.45;
  resize: vertical;
  user-select: text;
  -webkit-user-select: text;
  box-sizing: border-box;
}

.config-error {
  margin: 0;
  color: var(--color-accent);
  font-size: 0.82rem;
  font-weight: 600;
}

.nav-btns-left {
  display: flex;
  gap: 0.5rem;
}

.book-select-card {
  flex-direction: row;
  align-items: flex-start;
  gap: 0.75rem;
  text-align: left;
}

.book-check-icon {
  font-size: 1.25rem;
  color: var(--color-accent);
  flex-shrink: 0;
  margin-top: 0.05rem;
}

.book-card-body {
  display: flex;
  flex-direction: column;
  gap: 0.3rem;
  flex: 1;
  min-width: 0;
}

.book-card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.6rem;
  flex-wrap: wrap;
}

.book-badges {
  display: inline-flex;
  align-items: center;
  gap: 0.45rem;
  flex-shrink: 0;
}

.status-badge {
  font-family: var(--font-heading);
  font-size: 0.66rem;
  font-weight: 800;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  padding: 0.15rem 0.45rem;
  border: 1px solid currentColor;
}

.status-update {
  background: var(--color-accent);
  color: #FFF;
  border-color: var(--color-accent);
}

.status-built {
  background: var(--color-bg);
  color: var(--color-fg);
  opacity: 0.75;
}

.book-date {
  font-family: 'Courier New', Courier, monospace;
  font-size: 0.72rem;
  opacity: 0.68;
}

.book-notes {
  font-size: 0.8rem;
  line-height: 1.45;
  opacity: 0.85;
  white-space: pre-line;
}

.dest-input {
  border: var(--border);
  background: var(--color-bg);
  color: var(--color-fg);
  font-family: var(--font-body);
  font-size: 0.85rem;
  padding: 0.55rem 0.75rem;
  flex: 1;
  min-width: 180px;
  box-shadow: var(--shadow-hard-sm);
  user-select: text;
  -webkit-user-select: text;
}

.success-overlay {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.6);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 1.5rem;
  z-index: 100;
}

.success-modal {
  width: 100%;
  max-width: 440px;
  background: var(--color-bg);
  color: var(--color-fg);
  border: var(--border);
  box-shadow: var(--shadow-hard);
  padding: 1.5rem;
  display: flex;
  flex-direction: column;
  gap: 1rem;
}

.success-heading {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}

.success-heading h3 {
  margin: 0;
  font-family: var(--font-heading);
  font-size: 1.05rem;
  font-weight: 800;
  text-transform: uppercase;
  letter-spacing: 0.03em;
}

.success-icon {
  font-size: 1.5rem;
  color: var(--color-accent);
}

.success-text {
  margin: 0;
  font-size: 0.9rem;
  line-height: 1.5;
  word-break: break-word;
}

.success-actions {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 0.75rem;
  margin-top: 0.25rem;
}
</style>
