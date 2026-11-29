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
      <!-- STEP 0 (Advanced): Catalog Config -->
      <div class="step-panel" :class="{ active: currentStepKey === 'config' }" role="region" aria-labelledby="step-config-heading">
        <span class="step-heading" id="step-config-heading">Catalog Config</span>

        <textarea
          v-model="configText"
          class="config-editor"
          spellcheck="false"
          aria-label="Catalog configuration JSON"
        ></textarea>

        <p v-if="configError" class="config-error" role="alert">{{ configError }}</p>

        <div class="nav-btns">
          <button type="button" class="btn btn-ghost" @click="resetConfig">Reset</button>
          <button type="button" class="btn btn-primary" :disabled="Boolean(configError)" @click="applyConfigAndNext">
            Next →
          </button>
        </div>
      </div>

      <!-- STEP 1: License -->
      <div class="step-panel" :class="{ active: currentStepKey === 'license' }" role="region" aria-labelledby="step1-heading">
        <span class="step-heading" id="step1-heading">{{ selectedRecipe?.licenseNotice?.title || 'License' }}</span>

        <div class="critical-warning" role="alert">
          <div class="warning-title">
            <span class="material-symbols-outlined warning-icon">warning</span>
            Personal Use Only
          </div>
          <p>
            {{ selectedRecipe?.licenseNotice?.summary || 'Source files are downloaded and converted locally for personal use only.' }}
            <template v-if="selectedRecipe?.licenseNotice?.url">
              <a href="#" @click.prevent="openExternal(selectedRecipe.licenseNotice.url)">Full license</a>.
            </template>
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
          <button v-if="advancedMode" type="button" class="btn btn-ghost" @click="currentStepKey = 'config'">← Back</button>
          <button type="button" class="btn btn-primary" :disabled="!licenseAccepted || !selectedRecipe" @click="currentStepKey = 'books'">
            Next →
          </button>
        </div>
      </div>

      <!-- STEP 2: Books -->
      <div class="step-panel" :class="{ active: currentStepKey === 'books' }" role="region" aria-labelledby="step2-heading">
        <span class="step-heading" id="step2-heading">Select Books</span>

        <div class="selection-grid one-col" role="group" aria-label="Select books">
          <button
            v-for="item in (selectedRecipe?.items || [])"
            :key="item.id"
            type="button"
            class="select-card book-select-card"
            :class="{ selected: selectedItemIds.includes(item.id) }"
            :aria-pressed="selectedItemIds.includes(item.id)"
            @click="toggleBook(item.id)"
          >
            <span class="material-symbols-outlined book-check-icon">
              {{ selectedItemIds.includes(item.id) ? 'check_box' : 'check_box_outline_blank' }}
            </span>
            <span class="card-title">{{ item.title }}</span>
          </button>
        </div>

        <div class="nav-btns">
          <button type="button" class="btn btn-ghost" @click="currentStepKey = 'license'">← Back</button>
          <button type="button" class="btn btn-primary" :disabled="selectedItemIds.length === 0" @click="currentStepKey = 'output'">
            Next →
          </button>
        </div>
      </div>

      <!-- STEP 3: Output -->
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

      <!-- STEP 4: Convert -->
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

const defaultCatalog = ref([]);
const customRecipe = ref(null);
const advancedMode = ref(false);
const configText = ref('');

const selectedItemIds = ref([]);
const licenseAccepted = ref(false);

const currentStepKey = ref('license'); // 'config' | 'license' | 'books' | 'output' | 'convert'
const exportMode = ref('eenk'); // 'eenk' | 'ink'
const destinationDir = ref('');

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

const visibleSteps = computed(() => {
  const base = [
    { key: 'license', label: 'License' },
    { key: 'books', label: 'Books' },
    { key: 'output', label: 'Output' },
    { key: 'convert', label: 'Convert' }
  ];
  return advancedMode.value ? [{ key: 'config', label: 'Config' }, ...base] : base;
});

const currentStepIndex = computed(() =>
  visibleSteps.value.findIndex(s => s.key === currentStepKey.value)
);

function isStepDone(idx, key) {
  if (key === 'convert' && showSuccessModal.value) return true;
  return idx < currentStepIndex.value;
}

const defaultRecipe = computed(() => defaultCatalog.value[0] || null);
const selectedRecipe = computed(() => customRecipe.value || defaultRecipe.value);

const parsedConfig = computed(() => {
  if (!configText.value.trim()) {
    return { recipe: null, error: 'Config JSON cannot be empty.' };
  }
  try {
    const parsed = JSON.parse(configText.value);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { recipe: null, error: 'Config must be a JSON object.' };
    }
    if (!parsed.source || !['github', 'local'].includes(parsed.source.type)) {
      return { recipe: null, error: '"source.type" must be "github" or "local".' };
    }
    if (parsed.source.type === 'github' && !parsed.source.repo) {
      return { recipe: null, error: '"source.repo" is required for github source.' };
    }
    if (parsed.source.type === 'local' && !parsed.source.path) {
      return { recipe: null, error: '"source.path" is required for local source.' };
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
    }
    return { recipe: parsed, error: '' };
  } catch (err) {
    return { recipe: null, error: `Invalid JSON: ${err.message}` };
  }
});

const configError = computed(() => parsedConfig.value.error);

function syncSelectedItems(recipe) {
  const validIds = new Set((recipe?.items || []).map(i => i.id));
  const kept = selectedItemIds.value.filter(id => validIds.has(id));
  if (kept.length > 0) {
    selectedItemIds.value = kept;
  } else if (recipe?.items?.length > 0) {
    selectedItemIds.value = [recipe.items[0].id];
  } else {
    selectedItemIds.value = [];
  }
}

function toggleAdvancedMode(enabled) {
  if (isBuilding.value) return;
  advancedMode.value = enabled;
  if (enabled) {
    if (!configText.value && selectedRecipe.value) {
      configText.value = JSON.stringify(selectedRecipe.value, null, 2);
    }
    currentStepKey.value = 'config';
  } else {
    customRecipe.value = null;
    if (defaultRecipe.value) {
      configText.value = JSON.stringify(defaultRecipe.value, null, 2);
      syncSelectedItems(defaultRecipe.value);
    }
    if (currentStepKey.value === 'config') {
      currentStepKey.value = 'license';
    }
  }
}

function resetConfig() {
  if (defaultRecipe.value) {
    configText.value = JSON.stringify(defaultRecipe.value, null, 2);
    customRecipe.value = null;
    syncSelectedItems(defaultRecipe.value);
  }
}

function applyConfigAndNext() {
  if (parsedConfig.value.error || !parsedConfig.value.recipe) return;
  customRecipe.value = parsedConfig.value.recipe;
  syncSelectedItems(customRecipe.value);
  currentStepKey.value = 'license';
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

  if (window.api?.converter?.getCatalog) {
    defaultCatalog.value = await window.api.converter.getCatalog();
    if (defaultRecipe.value) {
      configText.value = JSON.stringify(defaultRecipe.value, null, 2);
      syncSelectedItems(defaultRecipe.value);
    }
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
  const folder = await window.api.converter.selectFolder();
  if (folder) {
    destinationDir.value = folder;
  }
}

async function startBuild() {
  if (!selectedRecipe.value || !destinationDir.value) return;
  currentStepKey.value = 'convert';
  isBuilding.value = true;
  buildError.value = '';
  buildCancelled.value = false;
  buildPercent.value = 2;
  buildStatus.value = 'Starting…';
  logs.value = [];
  buildResults.value = [];
  showSuccessModal.value = false;

  const orderedIds = selectedRecipe.value.items
    .map(i => i.id)
    .filter(id => selectedItemIds.value.includes(id));

  const payload = {
    recipeId: selectedRecipe.value.id,
    itemIds: orderedIds,
    exportMode: exportMode.value,
    destinationDir: destinationDir.value
  };
  if (advancedMode.value && customRecipe.value) {
    payload.recipeOverride = JSON.parse(JSON.stringify(customRecipe.value));
  }

  const res = await window.api.converter.run(payload);

  isBuilding.value = false;

  if (res && res.ok) {
    buildPercent.value = 100;
    buildStatus.value = 'Done';
    buildResults.value = res.results || [];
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
/* Keep log readable in both light and dark themes */
.flash-log {
  background: #111111;
  color: #E4E4E4;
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
  height: 320px;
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

.book-select-card {
  flex-direction: row;
  align-items: center;
  gap: 0.75rem;
  text-align: left;
}

.book-check-icon {
  font-size: 1.25rem;
  color: var(--color-accent);
  flex-shrink: 0;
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
