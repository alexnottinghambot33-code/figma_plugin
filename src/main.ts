import { parseCopyMarkdown, type CopyFile, type CopySection } from './copy-parser';

// ══════════════════════════════════════════════
// STORAGE LAYER (Figma blocks localStorage in data: URLs)
// Uses in-memory cache + syncs to figma.clientStorage via messages
// ══════════════════════════════════════════════
const _storageCache: Record<string, string | null> = {};
let _storageReady = false;
const _storageReadyCallbacks: (() => void)[] = [];

const storage = {
  getItem(key: string): string | null {
    return _storageCache[key] ?? null;
  },
  setItem(key: string, value: string): void {
    _storageCache[key] = value;
    parent.postMessage({ pluginMessage: { type: 'storage-set', key, value } }, '*');
  },
  removeItem(key: string): void {
    delete _storageCache[key];
    parent.postMessage({ pluginMessage: { type: 'storage-remove', key } }, '*');
  }
};

// Request all stored data on init (plugin.ts also sends on startup)
parent.postMessage({ pluginMessage: { type: 'storage-get-all' } }, '*');

// Called after storage data arrives from plugin
function initFromStorage() {
  try {
    // Settings
    settingsSaveFilename.value = storage.getItem(SAVE_FILENAME_KEY) || 'generated-copy.md';
    const al = storage.getItem('settings-autoload') === 'true';
    settingsAutoload.checked = al;
  } catch (e) { console.error('initFromStorage: settings error', e); }

  try {
    // Restore copy tab state
    const sn = storage.getItem('copy-narrative');
    if (sn) narrativeSelect.value = sn;
    const st = storage.getItem('copy-variants-text');
    const sf = storage.getItem('copy-variants-filename');
    if (st && sf) processContent(st, sf);
    const sv = storage.getItem('copy-variants-template');
    if (sv) templateType.value = sv;
  } catch (e) { console.error('initFromStorage: copy tab error', e); }

  // Refresh all lists — each wrapped so one failure doesn't block others
  try { narRenderList(); } catch (e) { console.error('initFromStorage: narRenderList error', e); }
  try { tbRenderSaved(); } catch (e) { console.error('initFromStorage: tbRenderSaved error', e); }
  try { genRenderSaved(); } catch (e) { console.error('initFromStorage: genRenderSaved error', e); }
  try { refreshAllNarrativeDropdowns(); } catch (e) { console.error('initFromStorage: refreshAllNarrativeDropdowns error', e); }
  try { genRefreshNarratives(); } catch (e) { console.error('initFromStorage: genRefreshNarratives error', e); }
  try { genRestoreFormState(); } catch (e) { console.error('initFromStorage: genRestoreFormState error', e); }
}

// ══════════════════════════════════════════════
// TAB SWITCHING
// ══════════════════════════════════════════════
const tabBtnCopy = document.getElementById('tab-btn-copy') as HTMLButtonElement;
const tabBtnBuild = document.getElementById('tab-btn-build') as HTMLButtonElement;
const tabBtnNarratives = document.getElementById('tab-btn-narratives') as HTMLButtonElement;
const tabBtnGenerate = document.getElementById('tab-btn-generate') as HTMLButtonElement;
const tabBtnImages = document.getElementById('tab-btn-images') as HTMLButtonElement;
const tabBtnExport = document.getElementById('tab-btn-export') as HTMLButtonElement;
const tabCopy = document.getElementById('tab-copy') as HTMLDivElement;
const tabBuild = document.getElementById('tab-build') as HTMLDivElement;
const tabNarratives = document.getElementById('tab-narratives') as HTMLDivElement;
const tabGenerate = document.getElementById('tab-generate') as HTMLDivElement;
const tabImages = document.getElementById('tab-images') as HTMLDivElement;
const tabExport = document.getElementById('tab-export') as HTMLDivElement;

type TabName = 'narratives' | 'generate' | 'build' | 'copy' | 'images' | 'export';
const allTabs: { btn: HTMLButtonElement; div: HTMLDivElement; name: TabName }[] = [
  { btn: tabBtnNarratives, div: tabNarratives, name: 'narratives' },
  { btn: tabBtnGenerate, div: tabGenerate, name: 'generate' },
  { btn: tabBtnBuild, div: tabBuild, name: 'build' },
  { btn: tabBtnCopy, div: tabCopy, name: 'copy' },
  { btn: tabBtnImages, div: tabImages, name: 'images' },
  { btn: tabBtnExport, div: tabExport, name: 'export' },
];

function switchTab(tab: TabName) {
  for (const t of allTabs) {
    t.btn.classList.toggle('active', t.name === tab);
    t.div.classList.toggle('hidden', t.name !== tab);
  }
  if (tab === 'copy') {
    sendMessage({ type: 'scan-all-frames' });
  }
}
for (const t of allTabs) {
  t.btn.addEventListener('click', () => switchTab(t.name));
}

// ══════════════════════════════════════════════
// SETTINGS
// ══════════════════════════════════════════════

const SETTINGS_KEYS = [
  'narrative-builder-narratives',
  'template-builder-templates',
  'gen-copy-templates',
  'gen-form-state',
  'copy-variants-text',
  'copy-variants-filename',
  'copy-variants-template',
  'copy-narrative',
  'settings-save-filename',
];

// ── Collapse toggle ──
const collapseToggle = document.getElementById('collapse-toggle') as HTMLSpanElement;
let pluginCollapsed = false;
collapseToggle.addEventListener('click', () => {
  pluginCollapsed = !pluginCollapsed;
  const bar = document.querySelector('.settings-bar') as HTMLElement;
  let el = bar.nextElementSibling as HTMLElement | null;
  while (el) {
    if (el.tagName === 'SCRIPT') { el = el.nextElementSibling as HTMLElement | null; continue; }
    el.style.display = pluginCollapsed ? 'none' : '';
    el = el.nextElementSibling as HTMLElement | null;
  }
  collapseToggle.textContent = pluginCollapsed ? '▶ Ad Creator' : 'Ad Creator';
  // Resize the Figma plugin window
  sendMessage({ type: 'resize-ui', width: 380, height: pluginCollapsed ? 36 : 750 });
});

const settingsBtn = document.getElementById('settings-btn') as HTMLButtonElement;
const settingsDialog = document.getElementById('settings-dialog') as HTMLDivElement;
const settingsClose = document.getElementById('settings-close') as HTMLButtonElement;

  document.body.style.overflow = pluginCollapsed ? 'hidden' : '';

const settingsLoad = document.getElementById('settings-load') as HTMLButtonElement;
const settingsSave = document.getElementById('settings-save') as HTMLButtonElement;
const settingsFileInput = document.getElementById('settings-file-input') as HTMLInputElement;
const settingsAutoload = document.getElementById('settings-autoload') as HTMLInputElement;
const settingsInfo = document.getElementById('settings-info') as HTMLDivElement;
const settingsStats = document.getElementById('settings-stats') as HTMLDivElement;
const settingsStatusEl = document.getElementById('settings-status') as HTMLDivElement;
const settingsSaveFilename = document.getElementById('settings-save-filename') as HTMLInputElement;

// ── Default save filename ──
const SAVE_FILENAME_KEY = 'settings-save-filename';
// Value set in initFromStorage()
settingsSaveFilename.addEventListener('input', () => {
  storage.setItem(SAVE_FILENAME_KEY, settingsSaveFilename.value);
});

function getDefaultFilename(): string {
  return settingsSaveFilename.value || 'generated-copy.md';
}

// Helper: download a text file
function downloadFile(filename: string, content: string, mimeType = 'text/markdown') {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
}

function settingsShowStatus(msg: string, isError = false) {
  settingsStatusEl.textContent = msg;
  settingsStatusEl.style.color = isError ? '#ff6b6b' : '#0D99FF';
  setTimeout(() => { settingsStatusEl.textContent = ''; }, 4000);
}

function settingsUpdateStats() {
  let narCount = 0, tmplCount = 0, copyTmplCount = 0;
  try { narCount = JSON.parse(storage.getItem('narrative-builder-narratives') || '[]').length; } catch {}
  try { tmplCount = JSON.parse(storage.getItem('template-builder-templates') || '[]').length; } catch {}
  try { copyTmplCount = JSON.parse(storage.getItem('gen-copy-templates') || '[]').length; } catch {}
  settingsStats.textContent = `${narCount} narrative(s), ${tmplCount} board template(s), ${copyTmplCount} copy template(s)`;
  settingsInfo.style.display = (narCount > 0 || tmplCount > 0 || copyTmplCount > 0) ? 'block' : 'none';
}

function settingsExportData(): Record<string, any> {
  const data: Record<string, any> = { _version: 1, _exportedAt: new Date().toISOString() };
  for (const key of SETTINGS_KEYS) {
    const val = storage.getItem(key);
    if (val !== null && val !== undefined && val !== '') {
      try { data[key] = JSON.parse(val); } catch { data[key] = val; }
    }
  }
  console.log('[Ad Creator] Settings export keys:', Object.keys(data).filter(k => !k.startsWith('_')));
  return data;
}

async function settingsImportData(data: Record<string, any>): Promise<number> {
  let count = 0;
  for (const key of SETTINGS_KEYS) {
    if (key in data) {
      const val = data[key];
      storage.setItem(key, typeof val === 'string' ? val : JSON.stringify(val));
      count++;
    }
  }
  // Wait for clientStorage writes to flush (messages are async to plugin.ts)
  await new Promise(r => setTimeout(r, 500));
  return count;
}

settingsBtn.addEventListener('click', () => {
  settingsUpdateStats();
  settingsDialog.classList.remove('hidden');
});

settingsClose.addEventListener('click', () => {
  settingsDialog.classList.add('hidden');
});

settingsDialog.addEventListener('click', (e) => {
  if (e.target === settingsDialog) settingsDialog.classList.add('hidden');
});

// Save settings to file
settingsSave.addEventListener('click', async () => {
  const data = settingsExportData();
  const json = JSON.stringify(data, null, 2);
  const filename = 'ad-creator-settings.json';

  try {
    if ('showSaveFilePicker' in window) {
      const handle = await (window as any).showSaveFilePicker({
        suggestedName: filename,
        types: [{ description: 'JSON', accept: { 'application/json': ['.json'] } }],
      });
      const writable = await handle.createWritable();
      await writable.write(json);
      await writable.close();
      settingsShowStatus('Settings saved ✓');
      return;
    }
  } catch (e: any) {
    if (e.name === 'AbortError') return;
  }
  // Download fallback
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
  settingsShowStatus('Settings downloaded');
});

// Load settings from file
settingsLoad.addEventListener('click', () => settingsFileInput.click());

settingsFileInput.addEventListener('change', () => {
  const file = settingsFileInput.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = async () => {
    try {
      const data = JSON.parse(reader.result as string);
      if (typeof data !== 'object' || data === null) throw new Error('Invalid format');
      const count = await settingsImportData(data);
      settingsShowStatus(`Settings loaded (${count} keys) ✓ — reloading…`);
      settingsUpdateStats();
      // Re-init from cache immediately (no reload needed, avoids race condition)
      try { initFromStorage(); } catch (e) { console.error('initFromStorage error after import:', e); }
      settingsDialog.classList.add('hidden');
    } catch (e: any) {
      settingsShowStatus(`Invalid file: ${e.message}`, true);
    }
  };
  reader.readAsText(file);
  settingsFileInput.value = '';
});

// Autoload checkbox
// autoload set in initFromStorage()
settingsAutoload.addEventListener('change', () => {
  storage.setItem('settings-autoload', String(settingsAutoload.checked));
});

// ══════════════════════════════════════════════
// SHARED
// ══════════════════════════════════════════════
function sendMessage(msg: any) {
  parent.postMessage({ pluginMessage: msg }, '*');
}

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// ══════════════════════════════════════════════
// COPY TAB
// ══════════════════════════════════════════════

// ── Types ──
interface ZoneInfo { name: string; type: string; }
interface NarrativeMapping { label: string; zoneType: string; }
interface NarrativePreset { name: string; components: NarrativeMapping[]; }

// ── Narrative presets ──
const NARRATIVE_PRESETS: NarrativePreset[] = [
  {
    name: 'Problem → Solution → Proof → CTA',
    components: [
      { label: 'problem', zoneType: 'headline' },
      { label: 'solution', zoneType: 'subtext' },
      { label: 'proof', zoneType: 'body' },
      { label: 'cta', zoneType: 'cta' },
    ]
  },
  {
    name: 'Feature → Benefit → CTA',
    components: [
      { label: 'feature', zoneType: 'headline' },
      { label: 'benefit', zoneType: 'subtext' },
      { label: 'cta', zoneType: 'cta' },
    ]
  },
  {
    name: 'Insight → Benefit → Proof → Technology → CTA',
    components: [
      { label: 'insight', zoneType: 'headline' },
      { label: 'benefit', zoneType: 'subtext' },
      { label: 'proof', zoneType: 'body' },
      { label: 'technology', zoneType: 'body' },
      { label: 'cta', zoneType: 'cta' },
    ]
  },
  {
    name: 'Pillar → Insight → Benefit → Proof Point → Technology → CTA',
    components: [
      { label: 'pillar', zoneType: 'headline' },
      { label: 'insight', zoneType: 'subtext' },
      { label: 'benefit', zoneType: 'body' },
      { label: 'proof point', zoneType: 'body' },
      { label: 'technology', zoneType: 'body' },
      { label: 'cta', zoneType: 'cta' },
    ]
  },
];

// ── User narratives from localStorage ──
const NAR_STORAGE_KEY = 'narrative-builder-narratives';
interface UserNarrative {
  id: string; name: string;
  components: { id: string; label: string; zoneType: string; required: boolean; order: number; promptHint: string; maxCharacters: number; }[];
  createdAt: string; updatedAt: string;
}
function loadUserNarratives(): UserNarrative[] {
  try { return JSON.parse(storage.getItem(NAR_STORAGE_KEY) || '[]'); } catch { return []; }
}
function saveUserNarratives(narrs: UserNarrative[]) {
  storage.setItem(NAR_STORAGE_KEY, JSON.stringify(narrs));
}

function refreshAllNarrativeDropdowns() {
  const userNarrs = loadUserNarratives();

  // Copy tab dropdown — user narratives only
  narrativeSelect.querySelectorAll('.nar-custom-opt, .nar-custom-sep').forEach(el => el.remove());
  if (userNarrs.length > 0) {
    userNarrs.forEach((n, i) => {
      const opt = document.createElement('option');
      opt.value = `user-${i}`;
      opt.textContent = n.name;
      opt.className = 'nar-custom-opt';
      narrativeSelect.appendChild(opt);
    });
  }

  // Build tab dropdown — user narratives only
  tbNarrativeSelect.querySelectorAll('.nar-custom-opt, .nar-custom-sep').forEach(el => el.remove());
  if (userNarrs.length > 0) {
    userNarrs.forEach((n, i) => {
      const opt = document.createElement('option');
      opt.value = `user-${i}`;
      opt.textContent = n.name;
      opt.className = 'nar-custom-opt';
      tbNarrativeSelect.appendChild(opt);
    });
  }
}

// ── State ──
let copyFile: CopyFile | null = null;
let selectedSectionIndex = 0;
let selectedVariantIndex = 0;
let detectedZones: ZoneInfo[] = [];
let selectedFrameName = '';
let editorVisible = false;
let activeNarrative: NarrativePreset | null = null;
let allBoardZones: { name: string; zones: ZoneInfo[] }[] = [];
let zoneBoardMap: Record<string, number> = {};

// ── Copy template presets ──
const COPY_TEMPLATES: Record<string, string> = {
  "social-story": `--- Variant A ---\n# headline\nYour headline here\n# subtext\nSupporting message\n# cta\nShop Now\n\n--- Variant B ---\n# headline\nAlternative headline\n# subtext\nDifferent angle\n# cta\nLearn More`,
  "social-feed": `--- Variant A ---\n# headline\nYour headline here\n# body\nEngaging body copy.\n# cta\nDiscover More\n\n--- Variant B ---\n# headline\nAlternative headline\n# body\nDifferent body copy.\n# cta\nShop Now`,
  "display-banner": `--- Variant A ---\n# headline\nBold headline\n# subtext\nValue proposition\n# cta\nClick Here\n# legal\nTerms apply\n\n--- Variant B ---\n# headline\nAlt headline\n# subtext\nDifferent value prop\n# cta\nLearn More\n# legal\nTerms apply`,
  "print-ad": `--- Variant A ---\n# headline\nHero statement\n# subtext\nSupporting narrative\n# body\nLonger form body copy for print.\n# cta\nVisit brand.com\n\n--- Variant B ---\n# headline\nAlternative hero\n# subtext\nDifferent narrative\n# body\nAlt body copy.\n# cta\nDiscover at brand.com`,
  "edm": `--- Variant A ---\n# headline\nEmail subject / hero\n# subtext\nPreview text\n# body\nEmail body copy.\n# cta\nShop the Collection\n\n--- Variant B ---\n# headline\nAlt subject\n# subtext\nDifferent preview\n# body\nAlt email body.\n# cta\nExplore Now`,
  "pos": `--- Variant A ---\n# headline\nAttention grabber\n# product-name\nProduct Name\n# price\n$XX.XX\n# subtext\nKey selling point\n\n--- Variant B ---\n# headline\nDifferent hook\n# product-name\nProduct Name\n# price\n$XX.XX\n# subtext\nAlt selling point`,
};

// ── Elements ──
const narrativeSelect = document.getElementById('narrative-select') as HTMLSelectElement;
const narrativeMappingEl = document.getElementById('narrative-mapping') as HTMLDivElement;
const openFileBtn = document.getElementById('open-file-btn') as HTMLButtonElement;
const toggleEditorBtn = document.getElementById('toggle-editor-btn') as HTMLButtonElement;
const editorPanel = document.getElementById('editor-panel') as HTMLDivElement;
const fileInput = document.getElementById('file-input') as HTMLInputElement;
const templateType = document.getElementById('template-type') as HTMLSelectElement;
const templatePresetRow = document.getElementById('template-preset-row') as HTMLDivElement;
const textarea = document.getElementById('variants-input') as HTMLTextAreaElement;
const saveFileBtn = document.getElementById('save-file-btn') as HTMLButtonElement;
let loadedFileHandle: FileSystemFileHandle | null = null;
let lastSavedText = '';
const treeContainer = document.getElementById('tree-container') as HTMLDivElement;
const fileTitle = document.getElementById('file-title') as HTMLSpanElement;
const copyTree = document.getElementById('copy-tree') as HTMLDivElement;
const sectionSelect = document.getElementById('section-select') as HTMLSelectElement;
const variantSelect = document.getElementById('variant-select') as HTMLSelectElement;
const zonePreview = document.getElementById('zone-preview') as HTMLDivElement;
const applyVariantBtn = document.getElementById('apply-variant') as HTMLButtonElement;
const applyScopeSelect = document.getElementById('apply-scope') as HTMLSelectElement;
const useSectionHeaderBtn = document.getElementById('use-section-header') as HTMLButtonElement;
const statusEl = document.getElementById('status') as HTMLDivElement;
const frameInfo = document.getElementById('frame-info') as HTMLDivElement;
const variantControls = document.getElementById('variant-controls') as HTMLDivElement;

// ── Helpers ──
function showStatus(msg: string, isError = false) {
  statusEl.textContent = msg;
  statusEl.style.color = isError ? '#ff6b6b' : '#0D99FF';
  setTimeout(() => { statusEl.textContent = ''; }, 4000);
}

function remapZones(zones: Record<string, string>): Record<string, string> {
  // No remapping — keep original copy keys as zone names.
  // Copy key "insight" matches Penpot zone "#insight" directly.
  return zones;
}

function getCurrentSection(): CopySection | null {
  return copyFile?.sections[selectedSectionIndex] ?? null;
}

function getCurrentVariantZones(): Record<string, string> {
  const section = getCurrentSection();
  if (!section) return {};
  const option = section.options[selectedVariantIndex];
  return option?.block.components ?? {};
}

// ── Render collapsible tree ──
function renderTree() {
  console.log('[Ad Creator] renderTree:', copyFile?.sections.length, 'sections');
  if (!copyFile || copyFile.sections.length === 0) {
    treeContainer.classList.add('hidden');
    return;
  }
  treeContainer.classList.remove('hidden');
  fileTitle.textContent = copyFile.title || copyFile.filename;

  let html = '';
  copyFile.sections.forEach((section, si) => {
    html += `<div class="tree-section">`;
    html += `<div class="tree-header" data-section="${si}">`;
    html += `<span class="tree-toggle">▶</span>`;
    html += `<span class="tree-name">${esc(section.name)}</span>`;
    html += `<span class="tree-count">(${section.options.length})</span>`;
    html += `</div>`;
    html += `<div class="tree-children hidden" id="tree-sec-${si}">`;
    section.options.forEach((opt, oi) => {
      html += `<div class="tree-section">`;
      html += `<div class="tree-header" data-section="${si}" data-variant="${oi}">`;
      html += `<span class="tree-toggle">▶</span>`;
      html += `<span class="tree-name">${esc(opt.label)}</span>`;
      html += `<span class="tree-count">(${Object.keys(opt.block.components).length})</span>`;
      html += `</div>`;
      html += `<div class="tree-children hidden" id="tree-var-${si}-${oi}">`;
      for (const [k, v] of Object.entries(opt.block.components)) {
        const truncated = v.length > 50 ? v.slice(0, 50) + '…' : v;
        const mappedZone = activeNarrative
          ? activeNarrative.components.find(c => c.label === k.toLowerCase())?.zoneType
          : null;
        const label = mappedZone ? `${esc(k)} → #${mappedZone}` : esc(k);
        html += `<div class="tree-leaf"><span class="key">${label}:</span> ${esc(truncated)}</div>`;
      }
      html += `</div></div>`;
    });
    html += `</div></div>`;
  });
  copyTree.innerHTML = html;

  copyTree.querySelectorAll('.tree-header').forEach(el => {
    el.addEventListener('click', () => {
      const si = el.getAttribute('data-section')!;
      const vi = el.getAttribute('data-variant');
      const targetId = vi != null ? `tree-var-${si}-${vi}` : `tree-sec-${si}`;
      const target = document.getElementById(targetId);
      const toggle = el.querySelector('.tree-toggle') as HTMLSpanElement;
      if (target) {
        const isHidden = target.classList.toggle('hidden');
        toggle.textContent = isHidden ? '▶' : '▼';
      }
    });
  });

  // Auto-expand first section so the update is visually obvious
  const firstSec = document.getElementById('tree-sec-0');
  if (firstSec) {
    firstSec.classList.remove('hidden');
    const firstHeader = copyTree.querySelector('.tree-header[data-section="0"]');
    const toggle = firstHeader?.querySelector('.tree-toggle');
    if (toggle) toggle.textContent = '▼';
  }
}

// ── Render selectors ──
function renderSelectors() {
  if (!copyFile || copyFile.sections.length === 0) {
    variantControls.classList.add('hidden');
    return;
  }
  variantControls.classList.remove('hidden');

  sectionSelect.innerHTML = '';
  copyFile.sections.forEach((s, i) => {
    const opt = document.createElement('option');
    opt.value = String(i);
    opt.textContent = s.name;
    sectionSelect.appendChild(opt);
  });
  sectionSelect.value = String(selectedSectionIndex);
  renderVariantSelect();
}

function renderVariantSelect() {
  const section = getCurrentSection();
  if (!section) return;
  variantSelect.innerHTML = '';
  section.options.forEach((o, i) => {
    const opt = document.createElement('option');
    opt.value = String(i);
    opt.textContent = o.label;
    variantSelect.appendChild(opt);
  });
  variantSelect.value = String(selectedVariantIndex);
  renderZonePreview();
}

function renderZonePreview() {
  const rawZones = getCurrentVariantZones();
  const zones = remapZones(rawZones);
  if (Object.keys(zones).length === 0) {
    zonePreview.innerHTML = '<span class="muted">No zones in this variant</span>';
    return;
  }

  zonePreview.innerHTML = '';

  const boardCount = allBoardZones.length;

  console.log('[Ad Creator] renderZonePreview: copy keys:', Object.keys(zones).map(k => `"${k}" → "${normalizeKey(k)}"`).join(', '));
  console.log('[Ad Creator] renderZonePreview: board zones:', allBoardZones.flatMap(b => b.zones).map(z => `"${z.name}" → "${normalizeKey(z.name)}"`).join(', '));

  for (const [zone, text] of Object.entries(zones)) {
    const matchingBoards = allBoardZones
      .map((b, i) => ({ idx: i, match: b.zones.some(z => normalizeKey(z.name) === normalizeKey(zone)) }))
      .filter(b => b.match);
    const icon = matchingBoards.length > 0 ? '✅' : '⬜';
    const boardHint = matchingBoards.length > 1 ? ` (×${matchingBoards.length})` : '';
    const truncated = text.length > 35 ? text.slice(0, 35) + '…' : text;
    const label = `#${esc(zone)}${boardHint}`;

    const row = document.createElement('div');
    row.className = 'zone-row';

    if (boardCount > 1) {
      const sel = document.createElement('select');
      sel.className = 'zone-board-sel';
      const autoOpt = document.createElement('option');
      autoOpt.value = 'auto';
      autoOpt.textContent = 'Auto';
      sel.appendChild(autoOpt);
      for (let i = 0; i < boardCount; i++) {
        const o = document.createElement('option');
        o.value = String(i);
        o.textContent = `B${i + 1}`;
        sel.appendChild(o);
      }
      const current = zoneBoardMap[normalizeKey(zone)];
      sel.value = current !== undefined ? String(current) : 'auto';
      sel.addEventListener('change', () => {
        if (sel.value === 'auto') {
          delete zoneBoardMap[normalizeKey(zone)];
        } else {
          zoneBoardMap[normalizeKey(zone)] = parseInt(sel.value);
        }
      });
      row.appendChild(sel);
    }

    const labelSpan = document.createElement('span');
    labelSpan.className = 'zone-label';
    labelSpan.innerHTML = `${icon} ${label}`;
    row.appendChild(labelSpan);

    const textSpan = document.createElement('span');
    textSpan.className = 'zone-text';
    textSpan.textContent = truncated;
    row.appendChild(textSpan);

    zonePreview.appendChild(row);
  }

  const zonesLower = Object.fromEntries(Object.entries(zones).map(([k, v]) => [k.toLowerCase(), v]));
  if (allBoardZones.length > 0) {
    const allDetected = allBoardZones.flatMap(b => b.zones);
    const unmapped = allDetected.filter(z => !zonesLower[z.name.toLowerCase()]);
    const unique = [...new Set(unmapped.map(z => z.name))];
    if (unique.length > 0) {
      const warn = document.createElement('div');
      warn.className = 'unmapped';
      warn.textContent = `⚠ Unmapped zones: ${unique.map(z => '#' + z).join(', ')}`;
      zonePreview.appendChild(warn);
    }
  }
}

function processContent(text: string, filename: string) {
  console.log('[Ad Creator] processContent:', filename, text.length, 'chars');
  copyFile = parseCopyMarkdown(text, filename);
  console.log('[Ad Creator] parsed:', copyFile.sections.length, 'sections', copyFile.sections.map(s => `${s.name}(${s.options.length})`).join(', '));
  if (copyFile.sections.length === 0) {
    showStatus('No structured content found. Check file format.', true);
    return;
  }
  selectedSectionIndex = 0;
  selectedVariantIndex = 0;
  storage.setItem('copy-variants-text', text);
  storage.setItem('copy-variants-filename', filename);
  // Hide template presets when a real file is loaded
  templatePresetRow.style.display = 'none';
  renderTree();
  renderSelectors();
  sendMessage({ type: 'scan-all-frames' }); // refresh board zones for matching
  const totalVariants = copyFile.sections.reduce((sum, s) => sum + s.options.length, 0);
  showStatus(`Loaded ${filename} — ${copyFile.sections.length} section(s), ${totalVariants} variant(s)`);
}

function getAllVariants(): { zones: Record<string, string> }[] {
  if (!copyFile) return [];
  const all: { zones: Record<string, string> }[] = [];
  for (const section of copyFile.sections) {
    for (const option of section.options) {
      all.push({ zones: option.block.components });
    }
  }
  return all;
}

// ── Event Listeners ──
openFileBtn.addEventListener('click', () => {
  fileInput.click();
});

toggleEditorBtn.addEventListener('click', () => {
  editorVisible = !editorVisible;
  editorPanel.classList.toggle('hidden', !editorVisible);
  toggleEditorBtn.textContent = editorVisible ? '✏️ Hide' : '✏️ Editor';
  // Show presets only if no file is loaded
  if (editorVisible && !copyFile) {
    templatePresetRow.style.display = '';
  }
});

fileInput.addEventListener('change', () => {
  const file = fileInput.files?.[0];
  console.log('[Ad Creator] fileInput change:', file?.name, file?.size);
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    const text = reader.result as string;
    console.log('[Ad Creator] file read complete:', file.name, text.length, 'chars');
    textarea.value = text;
    lastSavedText = text;
    loadedFileHandle = null;
    saveFileBtn.disabled = true;
    processContent(text, file.name);
    fileInput.value = ''; // reset so same file can be re-selected
  };
  reader.onerror = () => {
    console.error('[Ad Creator] file read error:', reader.error);
    showStatus('Failed to read file', true);
    fileInput.value = '';
  };
  reader.readAsText(file);
});

templateType.addEventListener('change', () => {
  const val = templateType.value;
  if (val && COPY_TEMPLATES[val]) {
    textarea.value = COPY_TEMPLATES[val];
    storage.setItem('copy-variants-template', val);
    processContent(textarea.value, `${val}-template.md`);
  }
});

let parseTimer: ReturnType<typeof setTimeout> | null = null;
textarea.addEventListener('input', () => {
  if (parseTimer) clearTimeout(parseTimer);
  parseTimer = setTimeout(() => {
    const text = textarea.value;
    if (text.trim()) {
      const filename = copyFile?.filename || 'edited-content.md';
      processContent(text, filename);
    }
    saveFileBtn.disabled = text === lastSavedText;
  }, 500);
});

saveFileBtn.addEventListener('click', async () => {
  const text = textarea.value;
  if (!text.trim()) return;
  try {
    if (loadedFileHandle) {
      const writable = await loadedFileHandle.createWritable();
      await writable.write(text);
      await writable.close();
      lastSavedText = text;
      saveFileBtn.disabled = true;
      showStatus('Saved ✓');
      return;
    }
    const filename = copyFile?.filename || 'copy-variants.md';
    const blob = new Blob([text], { type: 'text/markdown' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
    lastSavedText = text;
    saveFileBtn.disabled = true;
    showStatus(`Downloaded ${filename}`);
  } catch (e: any) {
    showStatus(`Save failed: ${e.message}`, true);
  }
});

sectionSelect.addEventListener('change', () => {
  selectedSectionIndex = parseInt(sectionSelect.value, 10);
  selectedVariantIndex = 0;
  renderVariantSelect();
});

variantSelect.addEventListener('change', () => {
  selectedVariantIndex = parseInt(variantSelect.value, 10);
  renderZonePreview();
});

function normalizeKey(s: string): string {
  return s.toLowerCase().replace(/[-_\s]+/g, ' ').trim();
}

function mapZonesToDetected(zones: Record<string, string>): Record<string, string> {
  const mapped: Record<string, string> = {};
  for (const [key, text] of Object.entries(zones)) {
    const keyNorm = normalizeKey(key);
    // Try matching against detected zones from all boards
    const allDetected = allBoardZones.flatMap(b => b.zones);
    const match = allDetected.find(z => normalizeKey(z.name) === keyNorm);
    mapped[match ? match.name : key] = text;
  }
  return mapped;
}

applyVariantBtn.addEventListener('click', () => {
  const zones = remapZones(getCurrentVariantZones());
  if (Object.keys(zones).length === 0) { showStatus('No zones to apply', true); return; }

  const mappedZones = mapZonesToDetected(zones);
  const scope = applyScopeSelect.value; // 'all' or 'selected'

  if (allBoardZones.length <= 1 && scope === 'all') {
    sendMessage({ type: 'apply-variant', data: { zones: mappedZones } });
    return;
  }

  if (scope === 'selected') {
    // Apply only to the currently selected frame(s) in Figma
    sendMessage({ type: 'apply-variant', data: { zones: mappedZones } });
    return;
  }

  // scope === 'all': apply to all matching boards on the page
  const boardAssignments: Record<number, Record<string, string>> = {};
  for (const [zone, text] of Object.entries(mappedZones)) {
    const manualBoard = zoneBoardMap[normalizeKey(zone)];
    if (manualBoard !== undefined) {
      if (!boardAssignments[manualBoard]) boardAssignments[manualBoard] = {};
      boardAssignments[manualBoard][zone] = text;
    } else {
      // Auto: populate on ALL boards that have this zone
      let placed = false;
      allBoardZones.forEach((b, i) => {
        if (b.zones.some(z => normalizeKey(z.name) === normalizeKey(zone))) {
          if (!boardAssignments[i]) boardAssignments[i] = {};
          boardAssignments[i][zone] = text;
          placed = true;
        }
      });
      if (!placed) {
        if (!boardAssignments[0]) boardAssignments[0] = {};
        boardAssignments[0][zone] = text;
      }
    }
  }

  sendMessage({ type: 'apply-multi-board', data: { boardAssignments } });
});

// Section header → first copy field
useSectionHeaderBtn.addEventListener('click', () => {
  const section = getCurrentSection();
  if (!section) { showStatus('No section selected', true); return; }
  const option = section.options[selectedVariantIndex];
  if (!option) { showStatus('No variant selected', true); return; }

  const keys = Object.keys(option.block.components);
  if (keys.length === 0) { showStatus('No fields in this variant', true); return; }

  // Replace the first component's text with the section name
  option.block.components[keys[0]] = section.name;
  renderZonePreview();
  renderTree();
  showStatus(`Set "${keys[0]}" → "${section.name}"`);
});

// ── Narrative selector setup ──
narrativeSelect.addEventListener('change', () => {
  const val = narrativeSelect.value;
  if (val === '') {
    activeNarrative = null;
    narrativeMappingEl.classList.add('hidden');
    narrativeMappingEl.innerHTML = '';
  } else if (val.startsWith('user-')) {
    const idx = parseInt(val.replace('user-', ''), 10);
    const userNarrs = loadUserNarratives();
    const n = userNarrs[idx];
    if (n) {
      activeNarrative = { name: n.name, components: n.components.map(c => ({ label: c.label.toLowerCase(), zoneType: c.zoneType })) };
      narrativeMappingEl.classList.remove('hidden');
      narrativeMappingEl.innerHTML = activeNarrative.components
        .map(c => `<span style="color:#0D99FF">${c.label}</span> → #${c.zoneType}`)
        .join(' · ');
    }
  }
  storage.setItem('copy-narrative', val);
  renderTree();
  renderZonePreview();
});

// Copy state restored in initFromStorage()

setTimeout(() => sendMessage({ type: 'scan-all-frames' }), 500);

// ══════════════════════════════════════════════
// BUILD TAB
// ══════════════════════════════════════════════

interface TBZoneEntry { zoneType: string; label: string; board: number; }
interface TBSavedTemplate {
  id: string; name: string; assetType: string;
  width: number; height: number; boardCount: number;
  zones: TBZoneEntry[]; narrativePreset: string; createdAt: string;
}

const TB_ZONE_TYPES = [
  "headline", "subtext", "body", "cta", "image", "logo", "logo-reversed",
  "legal", "price", "product-name", "background", "divider", "shape",
  "badge", "line", "product-series", "model-description", "feature-icons",
];

const TB_SIZE_PRESETS: Record<string, Array<{ label: string; w: number; h: number }>> = {
  story:  [{ label: "1080 × 1920", w: 1080, h: 1920 }],
  static: [
    { label: "1080 × 1080", w: 1080, h: 1080 },
    { label: "1200 × 628", w: 1200, h: 628 },
    { label: "300 × 250", w: 300, h: 250 },
    { label: "728 × 90", w: 728, h: 90 },
    { label: "160 × 600", w: 160, h: 600 },
  ],
  print: [
    { label: "A4 (2480 × 3508)", w: 2480, h: 3508 },
    { label: "A5 (1748 × 2480)", w: 1748, h: 2480 },
  ],
  pos: [
    { label: "600 × 900", w: 600, h: 900 },
    { label: "300 × 400", w: 300, h: 400 },
  ],
  edm: [{ label: "600 × 1200", w: 600, h: 1200 }],
};

const TB_NARRATIVE_PRESETS: Record<string, TBZoneEntry[]> = {
  pspc: [
    { zoneType: "headline", label: "problem", board: 1 },
    { zoneType: "subtext", label: "solution", board: 1 },
    { zoneType: "body", label: "proof", board: 1 },
    { zoneType: "cta", label: "cta", board: 1 },
  ],
  fbc: [
    { zoneType: "headline", label: "feature", board: 1 },
    { zoneType: "subtext", label: "benefit", board: 1 },
    { zoneType: "cta", label: "cta", board: 1 },
  ],
  ibptc: [
    { zoneType: "headline", label: "insight", board: 1 },
    { zoneType: "subtext", label: "benefit", board: 1 },
    { zoneType: "body", label: "proof", board: 1 },
    { zoneType: "body", label: "technology", board: 1 },
    { zoneType: "cta", label: "cta", board: 1 },
  ],
  pibptc: [
    { zoneType: "headline", label: "pillar", board: 1 },
    { zoneType: "subtext", label: "insight", board: 1 },
    { zoneType: "body", label: "benefit", board: 1 },
    { zoneType: "body", label: "proof point", board: 1 },
    { zoneType: "body", label: "technology", board: 1 },
    { zoneType: "cta", label: "cta", board: 1 },
  ],
};

// ── Elements ──
const tbNameInput = document.getElementById("tb-template-name") as HTMLInputElement;
const tbAssetType = document.getElementById("tb-asset-type") as HTMLSelectElement;
const tbBoardSizeSelect = document.getElementById("tb-board-size") as HTMLSelectElement;
const tbCustomSizeDiv = document.getElementById("tb-custom-size") as HTMLDivElement;
const tbCustomW = document.getElementById("tb-custom-w") as HTMLInputElement;
const tbCustomH = document.getElementById("tb-custom-h") as HTMLInputElement;
const tbBoardCountRange = document.getElementById("tb-board-count-range") as HTMLInputElement;
const tbBoardCountInput = document.getElementById("tb-board-count") as HTMLInputElement;
const tbNarrativeSelect = document.getElementById("tb-narrative") as HTMLSelectElement;
const tbZonesList = document.getElementById("tb-zones-list") as HTMLDivElement;
const tbAddZoneBtn = document.getElementById("tb-add-zone") as HTMLButtonElement;
const tbBuildBtn = document.getElementById("tb-build-btn") as HTMLButtonElement;
const tbSavedToggle = document.getElementById("tb-saved-toggle") as HTMLDivElement;
const tbSavedList = document.getElementById("tb-saved-list") as HTMLDivElement;
const tbStatusEl = document.getElementById("tb-status") as HTMLDivElement;

// ── State ──
let tbZones: TBZoneEntry[] = [];
let tbEditingId: string | null = null; // when editing a saved template

function tbShowStatus(msg: string, isError = false) {
  tbStatusEl.textContent = msg;
  tbStatusEl.style.color = isError ? "#ff6b6b" : "#0D99FF";
  setTimeout(() => { tbStatusEl.textContent = ""; }, 4000);
}

function tbRandomId(): string {
  return Math.random().toString(36).slice(2, 14);
}

function tbGetSize(): { w: number; h: number } {
  if (tbBoardSizeSelect.value === "custom") {
    return { w: parseInt(tbCustomW.value) || 1080, h: parseInt(tbCustomH.value) || 1080 };
  }
  const presets = TB_SIZE_PRESETS[tbAssetType.value] || [];
  const idx = parseInt(tbBoardSizeSelect.value);
  const p = presets[idx];
  return p ? { w: p.w, h: p.h } : { w: 1080, h: 1080 };
}

function tbPopulateSizes() {
  const presets = TB_SIZE_PRESETS[tbAssetType.value] || [];
  tbBoardSizeSelect.innerHTML = "";
  presets.forEach((p, i) => {
    const o = document.createElement("option");
    o.value = String(i);
    o.textContent = p.label;
    tbBoardSizeSelect.appendChild(o);
  });
  const customOpt = document.createElement("option");
  customOpt.value = "custom";
  customOpt.textContent = "Custom";
  tbBoardSizeSelect.appendChild(customOpt);
  tbBoardSizeSelect.value = "0";
  tbCustomSizeDiv.classList.remove("visible");
}

tbAssetType.addEventListener("change", tbPopulateSizes);
tbBoardSizeSelect.addEventListener("change", () => {
  tbCustomSizeDiv.classList.toggle("visible", tbBoardSizeSelect.value === "custom");
});
tbPopulateSizes();

tbBoardCountRange.addEventListener("input", () => { tbBoardCountInput.value = tbBoardCountRange.value; });
tbBoardCountInput.addEventListener("input", () => { tbBoardCountRange.value = tbBoardCountInput.value; });

tbNarrativeSelect.addEventListener("change", () => {
  const val = tbNarrativeSelect.value;
  if (val && TB_NARRATIVE_PRESETS[val]) {
    tbZones = TB_NARRATIVE_PRESETS[val].map(z => ({ ...z }));
  } else if (val.startsWith('user-')) {
    const idx = parseInt(val.replace('user-', ''), 10);
    const userNarrs = loadUserNarratives();
    const n = userNarrs[idx];
    if (n) {
      tbZones = n.components.map(c => ({ zoneType: c.zoneType, label: c.label.toLowerCase(), board: 1 }));
    }
  }
  tbRenderZones();
});

function tbGetBoardCount(): number {
  return parseInt(tbBoardCountInput.value) || 1;
}

function tbRenderZones() {
  tbZonesList.innerHTML = "";
  const bc = tbGetBoardCount();
  tbZones.forEach((zone, i) => {
    if (zone.board < 1) zone.board = 1;
    if (zone.board > bc) zone.board = bc;

    const item = document.createElement("div");
    item.className = "tb-zone-item";

    const boardSel = document.createElement("select");
    boardSel.style.cssText = "width:55px;flex:none;margin-bottom:0;";
    for (let b = 1; b <= bc; b++) {
      const o = document.createElement("option");
      o.value = String(b);
      o.textContent = `B${b}`;
      if (b === zone.board) o.selected = true;
      boardSel.appendChild(o);
    }
    boardSel.addEventListener("change", () => { tbZones[i].board = parseInt(boardSel.value); });

    const sel = document.createElement("select");
    TB_ZONE_TYPES.forEach(zt => {
      const o = document.createElement("option");
      o.value = zt; o.textContent = zt;
      if (zt === zone.zoneType) o.selected = true;
      sel.appendChild(o);
    });
    sel.addEventListener("change", () => {
      tbZones[i].zoneType = sel.value;
      if (labelInput.value === tbZones[i].label || !labelInput.value) {
        tbZones[i].label = sel.value;
        labelInput.value = sel.value;
      }
    });

    const labelInput = document.createElement("input");
    labelInput.type = "text";
    labelInput.value = zone.label;
    labelInput.placeholder = "label";
    labelInput.addEventListener("input", () => { tbZones[i].label = labelInput.value; });

    const removeBtn = document.createElement("button");
    removeBtn.className = "btn-remove";
    removeBtn.textContent = "×";
    removeBtn.addEventListener("click", () => { tbZones.splice(i, 1); tbRenderZones(); });

    item.appendChild(boardSel);
    item.appendChild(sel);
    item.appendChild(labelInput);
    item.appendChild(removeBtn);
    tbZonesList.appendChild(item);
  });
}

tbBoardCountRange.addEventListener("input", () => { tbRenderZones(); });
tbBoardCountInput.addEventListener("input", () => { tbRenderZones(); });

tbAddZoneBtn.addEventListener("click", () => {
  tbZones.push({ zoneType: "headline", label: "headline", board: 1 });
  tbRenderZones();
});

tbRenderZones();

// ── Build ──
const tbBuildChoice = document.getElementById("tb-build-choice") as HTMLDivElement;
const tbBuildCurrentBtn = document.getElementById("tb-build-current") as HTMLButtonElement;
const tbBuildNewBtn = document.getElementById("tb-build-new") as HTMLButtonElement;
const tbBuildCancelBtn = document.getElementById("tb-build-cancel") as HTMLButtonElement;

function tbGetBuildData() {
  const size = tbGetSize();
  const count = parseInt(tbBoardCountInput.value) || 1;
  let name = tbNameInput.value || "New Template";
  if (!name.endsWith("_tmp")) name = name + "_tmp";
  return {
    name,
    width: size.w,
    height: size.h,
    boardCount: count,
    zones: tbZones.map(z => ({ zoneType: z.zoneType, label: z.label, board: z.board })),
  };
}

function tbCheckDuplicateName(name: string): string {
  const saved = tbLoadTemplates();
  const exists = saved.some(t => t.name === name);
  if (!exists) return name;
  const newName = prompt(`A template named "${name}" already exists. Enter a new name:`, name);
  if (!newName) return "";
  return newName.endsWith("_tmp") ? newName : newName + "_tmp";
}

function tbSaveAfterBuild(data: any) {
  const assetLabel = tbAssetType.options[tbAssetType.selectedIndex].textContent || "";
  const narrativeLabel = tbNarrativeSelect.options[tbNarrativeSelect.selectedIndex].textContent || "Manual";
  const saved = tbLoadTemplates();

  if (tbEditingId) {
    // Update existing template
    const idx = saved.findIndex(t => t.id === tbEditingId);
    if (idx >= 0) {
      saved[idx] = { ...saved[idx], name: data.name, assetType: assetLabel, width: data.width, height: data.height, boardCount: data.boardCount, zones: data.zones, narrativePreset: narrativeLabel };
      tbSaveTemplates(saved);
      tbRenderSaved();
      tbEditingId = null;
      tbShowStatus("Template updated");
      return;
    }
  }

  const name = tbCheckDuplicateName(data.name);
  if (!name) { tbShowStatus("Save cancelled", true); return; }
  data.name = name;
  saved.push({
    id: tbRandomId(),
    name,
    assetType: assetLabel,
    width: data.width,
    height: data.height,
    boardCount: data.boardCount,
    zones: data.zones,
    narrativePreset: narrativeLabel,
    createdAt: new Date().toISOString(),
  });
  tbSaveTemplates(saved);
  tbRenderSaved();
  tbEditingId = null;
}

function tbLoadIntoForm(t: TBSavedTemplate) {
  tbEditingId = t.id;
  // Name (strip _tmp suffix for editing)
  tbNameInput.value = t.name.replace(/_tmp$/, '');
  // Size — try to match a preset, else use custom
  const presets = TB_SIZE_PRESETS[tbAssetType.value] || [];
  const presetIdx = presets.findIndex(p => p.w === t.width && p.h === t.height);
  if (presetIdx >= 0) {
    tbBoardSizeSelect.value = String(presetIdx);
    tbCustomSizeDiv.classList.remove("visible");
  } else {
    tbBoardSizeSelect.value = "custom";
    tbCustomSizeDiv.classList.add("visible");
    tbCustomW.value = String(t.width);
    tbCustomH.value = String(t.height);
  }
  // Board count
  tbBoardCountRange.value = String(t.boardCount);
  tbBoardCountInput.value = String(t.boardCount);
  // Zones
  tbZones = t.zones.map(z => ({ ...z }));
  tbRenderZones();
  tbShowStatus(`Editing "${t.name}" — modify and build to save`);
  // Scroll to top of Build tab
  document.getElementById("tab-build")?.scrollTo(0, 0);
}

tbBuildBtn.addEventListener("click", () => {
  tbBuildChoice.classList.remove("hidden");
  tbBuildBtn.classList.add("hidden");
});

tbBuildCancelBtn.addEventListener("click", () => {
  tbBuildChoice.classList.add("hidden");
  tbBuildBtn.classList.remove("hidden");
});

tbBuildCurrentBtn.addEventListener("click", () => {
  const data = tbGetBuildData();
  sendMessage({ type: "build-template", data: { ...data, target: "current" } });
  tbShowStatus("Building in current file...");
  tbSaveAfterBuild(data);
  tbBuildChoice.classList.add("hidden");
  tbBuildBtn.classList.remove("hidden");
});

tbBuildNewBtn.addEventListener("click", () => {
  const data = tbGetBuildData();
  sendMessage({ type: "build-template", data: { ...data, target: "new" } });
  tbShowStatus("Creating new file...");
  tbSaveAfterBuild(data);
  tbBuildChoice.classList.add("hidden");
  tbBuildBtn.classList.remove("hidden");
});

// ── Saved Templates ──
const TB_STORAGE_KEY = "template-builder-templates";

function tbLoadTemplates(): TBSavedTemplate[] {
  try { return JSON.parse(storage.getItem(TB_STORAGE_KEY) || "[]"); }
  catch { return []; }
}

function tbSaveTemplates(t: TBSavedTemplate[]) {
  storage.setItem(TB_STORAGE_KEY, JSON.stringify(t));
}

let tbSavedVisible = true;
tbSavedList.classList.remove("hidden");
tbSavedToggle.textContent = "▼ Saved Templates";
tbSavedToggle.addEventListener("click", () => {
  tbSavedVisible = !tbSavedVisible;
  tbSavedList.classList.toggle("hidden", !tbSavedVisible);
  tbSavedToggle.textContent = (tbSavedVisible ? "▼" : "▶") + " Saved Templates";
});

function tbRenderSaved() {
  const templates = tbLoadTemplates();
  if (templates.length === 0) {
    tbSavedList.innerHTML = '<div style="font-size:11px;color:#666;padding:4px">No saved templates</div>';
    return;
  }
  tbSavedList.innerHTML = "";
  templates.forEach((t) => {
    const item = document.createElement("div");
    item.className = "saved-item";
    item.innerHTML = `
      <div class="info">
        <div class="name">${esc(t.name)}</div>
        <div class="meta">${t.width}×${t.height} · ${t.zones.length} zones · ${t.boardCount} board(s)</div>
      </div>
      <div class="actions"></div>
    `;
    const actions = item.querySelector(".actions")!;

    const useBtn = document.createElement("button");
    useBtn.className = "btn-secondary btn-sm";
    useBtn.textContent = "Use ▾";
    useBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const existing = item.querySelector(".use-menu");
      if (existing) { existing.remove(); return; }
      const menu = document.createElement("div");
      menu.className = "use-menu";
      menu.style.cssText = "display:flex;gap:4px;margin-top:4px;";
      const curBtn = document.createElement("button");
      curBtn.className = "btn-secondary btn-sm";
      curBtn.textContent = "Current File";
      curBtn.addEventListener("click", () => {
        sendMessage({
          type: "use-template",
          data: { name: t.name, width: t.width, height: t.height, boardCount: t.boardCount, zones: t.zones, target: "current" },
        });
        tbShowStatus("Adding to current file...");
        menu.remove();
      });
      const newBtn = document.createElement("button");
      newBtn.className = "btn-secondary btn-sm";
      newBtn.textContent = "New Page";
      newBtn.addEventListener("click", () => {
        sendMessage({
          type: "use-template",
          data: { name: t.name, width: t.width, height: t.height, boardCount: t.boardCount, zones: t.zones, target: "new" },
        });
        tbShowStatus("Creating new page...");
        menu.remove();
      });
      menu.appendChild(curBtn);
      menu.appendChild(newBtn);
      item.appendChild(menu);
    });

    const delBtn = document.createElement("button");
    delBtn.className = "btn-danger btn-sm";
    delBtn.textContent = "Del";
    delBtn.addEventListener("click", () => {
      const saved = tbLoadTemplates().filter(s => s.id !== t.id);
      tbSaveTemplates(saved);
      tbRenderSaved();
      tbShowStatus("Template deleted");
    });

    const editBtn = document.createElement("button");
    editBtn.className = "btn-secondary btn-sm";
    editBtn.textContent = "Edit";
    editBtn.addEventListener("click", () => { tbLoadIntoForm(t); });

    actions.appendChild(editBtn);
    actions.appendChild(useBtn);
    actions.appendChild(delBtn);
    tbSavedList.appendChild(item);
  });
}

tbRenderSaved();

// ══════════════════════════════════════════════
// NARRATIVES TAB
// ══════════════════════════════════════════════

const NAR_ZONE_TYPES = [
  "headline", "subtext", "body", "cta", "image", "logo", "legal", "price", "product-name", "background"
];

interface NarPresetDef {
  name: string; desc: string;
  components: { label: string; zoneType: string; required: boolean; maxCharacters: number; promptHint: string; }[];
}

const NAR_PRESETS: NarPresetDef[] = [
  {
    name: 'Problem → Solution → Proof → CTA', desc: 'Classic problem-solving narrative',
    components: [
      { label: 'Problem', zoneType: 'headline', required: true, maxCharacters: 40, promptHint: 'State the problem or pain point' },
      { label: 'Solution', zoneType: 'subtext', required: true, maxCharacters: 80, promptHint: 'Present the solution' },
      { label: 'Proof', zoneType: 'body', required: true, maxCharacters: 200, promptHint: 'Provide evidence or social proof' },
      { label: 'CTA', zoneType: 'cta', required: true, maxCharacters: 25, promptHint: 'Call to action' },
    ]
  },
  {
    name: 'Feature → Benefit → CTA', desc: 'Simple feature-led narrative',
    components: [
      { label: 'Feature', zoneType: 'headline', required: true, maxCharacters: 40, promptHint: 'Highlight the key feature' },
      { label: 'Benefit', zoneType: 'subtext', required: true, maxCharacters: 80, promptHint: 'Explain the benefit' },
      { label: 'CTA', zoneType: 'cta', required: true, maxCharacters: 25, promptHint: 'Call to action' },
    ]
  },
  {
    name: 'Insight → Benefit → Proof → Technology → CTA', desc: 'F&P-style deep narrative',
    components: [
      { label: 'Insight', zoneType: 'headline', required: true, maxCharacters: 40, promptHint: 'Human insight or observation' },
      { label: 'Benefit', zoneType: 'subtext', required: true, maxCharacters: 80, promptHint: 'What this means for the user' },
      { label: 'Proof', zoneType: 'body', required: true, maxCharacters: 200, promptHint: 'Evidence or proof point' },
      { label: 'Technology', zoneType: 'body', required: false, maxCharacters: 150, promptHint: 'The technology that enables this' },
      { label: 'CTA', zoneType: 'cta', required: true, maxCharacters: 25, promptHint: 'Call to action' },
    ]
  },
  {
    name: 'Pillar → Insight → Benefit → Proof Point → Technology → CTA', desc: 'Extended brand pillar narrative',
    components: [
      { label: 'Pillar', zoneType: 'headline', required: true, maxCharacters: 40, promptHint: 'Brand pillar or theme' },
      { label: 'Insight', zoneType: 'subtext', required: true, maxCharacters: 80, promptHint: 'Human insight' },
      { label: 'Benefit', zoneType: 'body', required: true, maxCharacters: 200, promptHint: 'User benefit' },
      { label: 'Proof Point', zoneType: 'body', required: true, maxCharacters: 200, promptHint: 'Evidence' },
      { label: 'Technology', zoneType: 'body', required: false, maxCharacters: 150, promptHint: 'Enabling technology' },
      { label: 'CTA', zoneType: 'cta', required: true, maxCharacters: 25, promptHint: 'Call to action' },
    ]
  },
];

const narNewBtn = document.getElementById('nar-new-btn') as HTMLButtonElement;
const narPresetsDiv = document.getElementById('nar-presets') as HTMLDivElement;
const narEditor = document.getElementById('nar-editor') as HTMLDivElement;
const narNameInput = document.getElementById('nar-name') as HTMLInputElement;
const narCompList = document.getElementById('nar-comp-list') as HTMLDivElement;
const narAddComp = document.getElementById('nar-add-comp') as HTMLButtonElement;
const narSaveBtn = document.getElementById('nar-save') as HTMLButtonElement;
const narCancelBtn = document.getElementById('nar-cancel') as HTMLButtonElement;
const narListDiv = document.getElementById('nar-list') as HTMLDivElement;
const narStatusEl = document.getElementById('nar-status') as HTMLDivElement;

interface NarEditComp { id: string; label: string; zoneType: string; required: boolean; order: number; promptHint: string; maxCharacters: number; }
let narEditComps: NarEditComp[] = [];
let narEditingId: string | null = null; // null = new

function narUuid(): string { try { return crypto.randomUUID(); } catch { return Math.random().toString(36).slice(2) + Date.now().toString(36); } }

function narShowStatus(msg: string, isError = false) {
  narStatusEl.textContent = msg;
  narStatusEl.style.color = isError ? '#ff6b6b' : '#0D99FF';
  setTimeout(() => { narStatusEl.textContent = ''; }, 4000);
}

narNewBtn.addEventListener('click', () => {
  narEditingId = null;
  narNameInput.value = '';
  narEditComps = [{ id: narUuid(), label: 'Headline', zoneType: 'headline', required: true, order: 1, promptHint: '', maxCharacters: 40 }];
  narShowEditor();
});

function narShowEditor() {
  narEditor.classList.remove('hidden');
  narRenderComps();
}

function narHideEditor() {
  narEditor.classList.add('hidden');
}

function narRenderComps() {
  narCompList.innerHTML = '';
  narEditComps.forEach((comp, i) => {
    comp.order = i + 1;
    const row = document.createElement('div');
    row.className = 'nar-comp-row';

    // Reorder buttons
    const upBtn = document.createElement('button');
    upBtn.className = 'nar-reorder'; upBtn.textContent = '↑'; upBtn.disabled = i === 0;
    upBtn.addEventListener('click', () => { [narEditComps[i - 1], narEditComps[i]] = [narEditComps[i], narEditComps[i - 1]]; narRenderComps(); });

    const downBtn = document.createElement('button');
    downBtn.className = 'nar-reorder'; downBtn.textContent = '↓'; downBtn.disabled = i === narEditComps.length - 1;
    downBtn.addEventListener('click', () => { [narEditComps[i], narEditComps[i + 1]] = [narEditComps[i + 1], narEditComps[i]]; narRenderComps(); });

    const orderSpan = document.createElement('span');
    orderSpan.className = 'nar-order'; orderSpan.textContent = String(i + 1);

    const labelInput = document.createElement('input');
    labelInput.type = 'text'; labelInput.className = 'nar-label-input'; labelInput.value = comp.label;
    labelInput.addEventListener('input', () => { narEditComps[i].label = labelInput.value; });

    const zoneSel = document.createElement('select');
    zoneSel.className = 'nar-zone-sel';
    NAR_ZONE_TYPES.forEach(zt => {
      const o = document.createElement('option'); o.value = zt; o.textContent = zt;
      if (zt === comp.zoneType) o.selected = true;
      zoneSel.appendChild(o);
    });
    zoneSel.addEventListener('change', () => { narEditComps[i].zoneType = zoneSel.value; });

    const maxInput = document.createElement('input');
    maxInput.type = 'number'; maxInput.className = 'nar-max-input'; maxInput.value = String(comp.maxCharacters); maxInput.min = '1'; maxInput.placeholder = 'Max';
    maxInput.addEventListener('input', () => { narEditComps[i].maxCharacters = parseInt(maxInput.value) || 0; });

    const reqLabel = document.createElement('label');
    reqLabel.className = 'nar-req-label';
    const reqCb = document.createElement('input');
    reqCb.type = 'checkbox'; reqCb.checked = comp.required;
    reqCb.addEventListener('change', () => { narEditComps[i].required = reqCb.checked; });
    reqLabel.appendChild(reqCb);
    reqLabel.appendChild(document.createTextNode('Req'));

    const removeBtn = document.createElement('button');
    removeBtn.className = 'btn-remove'; removeBtn.textContent = '×'; removeBtn.style.cssText = 'background:none;color:#888;font-size:14px;padding:2px 6px;min-width:24px;cursor:pointer;border:none;';
    removeBtn.addEventListener('click', () => { narEditComps.splice(i, 1); narRenderComps(); });

    const hintInput = document.createElement('input');
    hintInput.type = 'text'; hintInput.className = 'nar-hint-input'; hintInput.value = comp.promptHint; hintInput.placeholder = 'AI prompt hint...';
    hintInput.addEventListener('input', () => { narEditComps[i].promptHint = hintInput.value; });

    row.appendChild(upBtn); row.appendChild(downBtn); row.appendChild(orderSpan);
    row.appendChild(labelInput); row.appendChild(zoneSel); row.appendChild(maxInput);
    row.appendChild(reqLabel); row.appendChild(removeBtn);
    row.appendChild(hintInput);
    narCompList.appendChild(row);
  });
}

narAddComp.addEventListener('click', () => {
  narEditComps.push({ id: narUuid(), label: '', zoneType: 'headline', required: true, order: narEditComps.length + 1, promptHint: '', maxCharacters: 40 });
  narRenderComps();
});

narCancelBtn.addEventListener('click', narHideEditor);

narSaveBtn.addEventListener('click', () => {
  const name = narNameInput.value.trim();
  if (!name) { narShowStatus('Name required', true); return; }
  if (narEditComps.length === 0) { narShowStatus('Add at least one component', true); return; }

  const narrs = loadUserNarratives();
  const now = new Date().toISOString();

  if (narEditingId) {
    const idx = narrs.findIndex(n => n.id === narEditingId);
    if (idx >= 0) {
      narrs[idx].name = name;
      narrs[idx].components = narEditComps.map((c, i) => ({ ...c, order: i + 1 }));
      narrs[idx].updatedAt = now;
    }
  } else {
    narrs.push({
      id: narUuid(), name, components: narEditComps.map((c, i) => ({ ...c, order: i + 1 })),
      createdAt: now, updatedAt: now,
    });
  }

  saveUserNarratives(narrs);
  narHideEditor();
  narRenderList();
  refreshAllNarrativeDropdowns();
  narShowStatus(`Saved "${name}"`);
});

function narRenderList() {
  const narrs = loadUserNarratives();
  if (narrs.length === 0) {
    narListDiv.innerHTML = '<div style="font-size:11px;color:#666;padding:8px 0">No saved narratives</div>';
    return;
  }
  narListDiv.innerHTML = '';
  narrs.forEach(n => {
    const card = document.createElement('div');
    card.className = 'nar-card';
    const header = document.createElement('div');
    header.className = 'nar-card-header';
    header.innerHTML = `<span class="nar-card-name">${esc(n.name)}</span>`;
    const actions = document.createElement('div');
    actions.className = 'nar-card-actions';
    const editBtn = document.createElement('button'); editBtn.textContent = '✎';
    editBtn.addEventListener('click', () => {
      narEditingId = n.id;
      narNameInput.value = n.name;
      narEditComps = n.components.map(c => ({ ...c }));
      narShowEditor();
    });
    const delBtn = document.createElement('button'); delBtn.textContent = '×';
    delBtn.addEventListener('click', () => {
      const narrs = loadUserNarratives().filter(x => x.id !== n.id);
      saveUserNarratives(narrs);
      narRenderList();
      refreshAllNarrativeDropdowns();
      narShowStatus('Deleted');
    });
    actions.appendChild(editBtn); actions.appendChild(delBtn);
    header.appendChild(actions);
    card.appendChild(header);

    const badges = document.createElement('div');
    badges.className = 'nar-badges';
    n.components.forEach(c => {
      const badge = document.createElement('span');
      badge.className = 'nar-badge';
      badge.innerHTML = `${esc(c.label)} <span class="nar-arrow">→</span> ${esc(c.zoneType)}`;
      badges.appendChild(badge);
    });
    card.appendChild(badges);
    narListDiv.appendChild(card);
  });
}

narRenderList();
refreshAllNarrativeDropdowns();

// ══════════════════════════════════════════════
// GENERATE TAB
// ══════════════════════════════════════════════

// ── Elements ──
const genConfigName = document.getElementById('gen-config-name') as HTMLInputElement;
const genNarrativeSelect = document.getElementById('gen-narrative') as HTMLSelectElement;
const genPillarsList = document.getElementById('gen-pillars-list') as HTMLDivElement;
const genPillarInput = document.getElementById('gen-pillar-input') as HTMLInputElement;
const genAddPillarBtn = document.getElementById('gen-add-pillar') as HTMLButtonElement;
const genVariantCount = document.getElementById('gen-variant-count') as HTMLInputElement;
const genOutputDiv = document.getElementById('gen-output') as HTMLDivElement;
const genOutputText = document.getElementById('gen-output-text') as HTMLTextAreaElement;
const genStatusEl = document.getElementById('gen-status') as HTMLDivElement;
const genSavedToggle = document.getElementById('gen-saved-toggle') as HTMLDivElement;
const genSavedList = document.getElementById('gen-saved-list') as HTMLDivElement;
const genSaveConfigBtn = document.getElementById('gen-save-config-btn') as HTMLButtonElement;
const genUpdateConfigBtn = document.getElementById('gen-update-config-btn') as HTMLButtonElement;
const genCancelEditBtn = document.getElementById('gen-cancel-edit-btn') as HTMLButtonElement;
const genEditActions = document.getElementById('gen-edit-actions') as HTMLDivElement;

// ── State ──
let genPillars: string[] = [];
let genEditingId: string | null = null;

// ── Saved copy templates ──
const GEN_COPY_TEMPLATES_KEY = 'gen-copy-templates';

interface GenCopyTemplate {
  id: string;
  name: string;
  narrativeId: string;
  pillars: string[];
  variantsPerPillar: number;
  createdAt: string;
}

function genLoadCopyTemplates(): GenCopyTemplate[] {
  try { return JSON.parse(storage.getItem(GEN_COPY_TEMPLATES_KEY) || '[]'); } catch { return []; }
}

function genSaveCopyTemplates(templates: GenCopyTemplate[]) {
  storage.setItem(GEN_COPY_TEMPLATES_KEY, JSON.stringify(templates));
}

let genSavedVisible = true;
genSavedList.classList.remove('hidden');
genSavedToggle.textContent = '▼ Saved Copy Templates';
genSavedToggle.addEventListener('click', () => {
  genSavedVisible = !genSavedVisible;
  genSavedList.classList.toggle('hidden', !genSavedVisible);
  genSavedToggle.textContent = (genSavedVisible ? '▼' : '▶') + ' Saved Copy Templates';
});

function genLoadIntoForm(t: GenCopyTemplate) {
  genEditingId = t.id;
  genConfigName.value = t.name;
  genNarrativeSelect.value = t.narrativeId;
  genNarrativeSelect.dispatchEvent(new Event('change'));
  genPillars = [...t.pillars];
  genRenderPillars();
  genVariantCount.value = String(t.variantsPerPillar);
  genShowEditMode(true);
  genShowStatus(`Editing "${t.name}" — change pillars/narrative/variants then click Update`);
  document.getElementById('tab-generate')?.scrollTo(0, 0);
}

function genClearEditMode() {
  genEditingId = null;
  genShowEditMode(false);
}

function genRenderSaved() {
  const templates = genLoadCopyTemplates();
  if (templates.length === 0) {
    genSavedList.innerHTML = '<div style="font-size:11px;color:#666;padding:4px">No saved copy templates</div>';
    return;
  }
  genSavedList.innerHTML = '';
  templates.forEach(t => {
    const item = document.createElement('div');
    item.className = 'saved-item';
    item.innerHTML = `
      <div class="info">
        <div class="name">${esc(t.name)}</div>
        <div class="meta">${t.pillars.length} pillar(s) · ${t.variantsPerPillar} variant(s)</div>
      </div>
      <div class="actions"></div>
    `;
    const actions = item.querySelector('.actions')!;

    const editBtn = document.createElement('button');
    editBtn.className = 'btn-secondary btn-sm';
    editBtn.textContent = 'Edit';
    editBtn.addEventListener('click', () => { genLoadIntoForm(t); });

    const useBtn = document.createElement('button');
    useBtn.className = 'btn-secondary btn-sm';
    useBtn.textContent = 'Use';
    useBtn.addEventListener('click', () => {
      genLoadIntoForm(t);
      genClearEditMode(); // just load, don't track as edit
      genShowStatus(`Loaded "${t.name}"`);
    });

    const delBtn = document.createElement('button');
    delBtn.className = 'btn-danger btn-sm';
    delBtn.textContent = 'Del';
    delBtn.addEventListener('click', () => {
      const saved = genLoadCopyTemplates().filter(x => x.id !== t.id);
      genSaveCopyTemplates(saved);
      genRenderSaved();
      genShowStatus('Template deleted');
    });

    actions.appendChild(editBtn);
    actions.appendChild(useBtn);
    actions.appendChild(delBtn);
    genSavedList.appendChild(item);
  });
}

genRenderSaved();

// ── Helpers ──
function genShowStatus(msg: string, isError = false) {
  genStatusEl.textContent = msg;
  genStatusEl.style.color = isError ? '#ff6b6b' : '#0D99FF';
  setTimeout(() => { genStatusEl.textContent = ''; }, 5000);
}

function genShowEditMode(editing: boolean) {
  genEditActions.style.display = editing ? 'flex' : 'none';
  genSaveConfigBtn.style.display = editing ? 'none' : '';
}

// ── Narrative dropdown (user narratives only) ──
function genRefreshNarratives() {
  genNarrativeSelect.innerHTML = '<option value="">— Select narrative —</option>';
  const userNarrs = loadUserNarratives();
  userNarrs.forEach((n, i) => {
    const o = document.createElement('option');
    o.value = `user-${i}`;
    o.textContent = n.name;
    genNarrativeSelect.appendChild(o);
  });
}
genRefreshNarratives();

function genGetNarrativeLabels(): string[] {
  const val = genNarrativeSelect.value;
  if (!val) return [];
  if (val.startsWith('preset-')) {
    const idx = parseInt(val.replace('preset-', ''), 10);
    return NARRATIVE_PRESETS[idx]?.components.map(c => c.label) ?? [];
  }
  if (val.startsWith('user-')) {
    const idx = parseInt(val.replace('user-', ''), 10);
    const narrs = loadUserNarratives();
    return narrs[idx]?.components.map(c => c.label) ?? [];
  }
  return [];
}

// ── Pillars ──
const GEN_FORM_STATE_KEY = 'gen-form-state';

function genSaveFormState() {
  const state = {
    name: genConfigName.value,
    narrativeId: genNarrativeSelect.value,
    pillars: [...genPillars],
    variantsPerPillar: parseInt(genVariantCount.value) || 3,
  };
  storage.setItem(GEN_FORM_STATE_KEY, JSON.stringify(state));
}

function genRestoreFormState() {
  try {
    const raw = storage.getItem(GEN_FORM_STATE_KEY);
    if (!raw) return;
    const state = JSON.parse(raw);
    if (state.name) genConfigName.value = state.name;
    if (state.narrativeId) genNarrativeSelect.value = state.narrativeId;
    if (Array.isArray(state.pillars)) genPillars = state.pillars;
    if (state.variantsPerPillar) genVariantCount.value = String(state.variantsPerPillar);
    genRenderPillars();
  } catch {}
}

function genRenderPillars() {
  genPillarsList.innerHTML = '';
  genPillars.forEach((p, i) => {
    const item = document.createElement('div');
    item.className = 'gen-pillar-item';
    const span = document.createElement('span');
    span.textContent = p;
    const btn = document.createElement('button');
    btn.textContent = '×';
    btn.addEventListener('click', () => { genPillars.splice(i, 1); genRenderPillars(); genSaveFormState(); });
    item.appendChild(span);
    item.appendChild(btn);
    genPillarsList.appendChild(item);
  });
}

genAddPillarBtn.addEventListener('click', () => {
  const val = genPillarInput.value.trim();
  if (val) { genPillars.push(val); genPillarInput.value = ''; genRenderPillars(); genSaveFormState(); }
});
genPillarInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') genAddPillarBtn.click();
});
genConfigName.addEventListener('input', () => { genSaveFormState(); });
genNarrativeSelect.addEventListener('change', () => { genSaveFormState(); });
genVariantCount.addEventListener('input', () => { genSaveFormState(); });

// ── Generate blank template ──
document.getElementById('gen-template-btn')!.addEventListener('click', () => {
  if (genPillars.length === 0) { genShowStatus('Add at least one pillar', true); return; }
  const labels = genGetNarrativeLabels();
  if (labels.length === 0) { genShowStatus('Select a narrative', true); return; }
  const variants = parseInt(genVariantCount.value) || 3;

  let md = '';
  for (const pillar of genPillars) {
    md += `# ${pillar}\n\n`;
    for (let v = 1; v <= variants; v++) {
      md += `## Variant ${v}\n\n`;
      for (const label of labels) {
        md += `### ${label}\n[write your ${label.toLowerCase()} here]\n\n`;
      }
    }
    md += `---\n\n`;
  }

  genOutputText.value = md.trim();
  genOutputDiv.classList.remove('hidden');
  genShowStatus('Blank template generated');
});

// ── Save Setup (new config) ──
genSaveConfigBtn.addEventListener('click', () => {
  if (!genConfigName.value.trim()) { genShowStatus('Enter a template name', true); genConfigName.focus(); return; }
  if (genPillars.length === 0) { genShowStatus('Add at least one pillar', true); return; }
  if (!genNarrativeSelect.value) { genShowStatus('Select a narrative', true); return; }
  const name = genConfigName.value.trim();
  const templates = genLoadCopyTemplates();
  templates.push({
    id: Math.random().toString(36).slice(2, 14),
    name,
    narrativeId: genNarrativeSelect.value,
    pillars: [...genPillars],
    variantsPerPillar: parseInt(genVariantCount.value) || 3,
    createdAt: new Date().toISOString(),
  });
  genSaveCopyTemplates(templates);
  genRenderSaved();
  genSaveFormState();
  genShowStatus(`Saved "${name}" ✓`);
});

// ── Update Template (edit existing config) ──
genUpdateConfigBtn.addEventListener('click', () => {
  if (!genEditingId) return;
  if (!genConfigName.value.trim()) { genShowStatus('Enter a template name', true); genConfigName.focus(); return; }
  if (genPillars.length === 0) { genShowStatus('Add at least one pillar', true); return; }
  const templates = genLoadCopyTemplates();
  const idx = templates.findIndex(t => t.id === genEditingId);
  if (idx < 0) { genShowStatus('Template not found', true); genClearEditMode(); return; }
  const newName = genConfigName.value.trim();
  templates[idx] = {
    ...templates[idx],
    name: newName,
    narrativeId: genNarrativeSelect.value,
    pillars: [...genPillars],
    variantsPerPillar: parseInt(genVariantCount.value) || 3,
  };
  genSaveCopyTemplates(templates);
  genRenderSaved();
  genSaveFormState();
  genShowStatus(`Updated "${newName}" ✓`);
  genClearEditMode();
});

// ── Cancel Edit ──
genCancelEditBtn.addEventListener('click', () => {
  genClearEditMode();
  genShowStatus('Edit cancelled');
});

// ── Download generated output ──
document.getElementById('gen-save-btn')!.addEventListener('click', () => {
  const text = genOutputText.value;
  if (!text) return;
  downloadFile(getDefaultFilename(), text);
  genShowStatus(`Downloaded as ${getDefaultFilename()}`);
});

// Refresh generate narratives when narratives tab saves
narSaveBtn.addEventListener('click', () => { setTimeout(genRefreshNarratives, 100); });

// ══════════════════════════════════════════════
// IMAGES TAB
// ══════════════════════════════════════════════

const imgAddBtn = document.getElementById('img-add-btn') as HTMLButtonElement;
const imgFolderBtn = document.getElementById('img-folder-btn') as HTMLButtonElement;
const imgFileInput = document.getElementById('img-file-input') as HTMLInputElement;
const imgFolderInput = document.getElementById('img-folder-input') as HTMLInputElement;
const imgFolderName = document.getElementById('img-folder-name') as HTMLDivElement;
const imgGallery = document.getElementById('img-gallery') as HTMLDivElement;
const imgBoardSelect = document.getElementById('img-board-select') as HTMLSelectElement;
const imgFillBtn = document.getElementById('img-fill-btn') as HTMLButtonElement;
const imgStatusEl = document.getElementById('img-status') as HTMLDivElement;

interface ImageEntry { name: string; dataUrl: string; }
let imgEntries: ImageEntry[] = [];
let imgSelectedIndex = -1;

function imgShowStatus(msg: string, isError = false) {
  imgStatusEl.textContent = msg;
  imgStatusEl.style.color = isError ? '#ff6b6b' : '#0D99FF';
  setTimeout(() => { imgStatusEl.textContent = ''; }, 4000);
}

function imgUpdateBoardSelect() {
  const current = imgBoardSelect.value;
  imgBoardSelect.innerHTML = '<option value="selected">Selected Board</option>';
  allBoardZones.forEach((b, i) => {
    const o = document.createElement('option');
    o.value = String(i);
    o.textContent = b.name;
    imgBoardSelect.appendChild(o);
  });
  imgBoardSelect.value = current;
}

function imgRender() {
  imgGallery.innerHTML = '';
  imgEntries.forEach((entry, i) => {
    const thumb = document.createElement('div');
    thumb.className = 'img-thumb' + (i === imgSelectedIndex ? ' selected' : '');
    thumb.addEventListener('click', () => {
      imgSelectedIndex = i;
      const entry = imgEntries[i];
      const boardVal = imgBoardSelect.value;
      if (boardVal === 'selected') {
        sendMessage({ type: 'fill-image', data: { name: entry.name, dataUrl: entry.dataUrl } });
      } else {
        sendMessage({ type: 'fill-image', data: { name: entry.name, dataUrl: entry.dataUrl, boardIndex: parseInt(boardVal) } });
      }
      imgShowStatus(`Placing "${entry.name}"…`);
      imgRender();
    });

    const img = document.createElement('img');
    img.src = entry.dataUrl;
    thumb.appendChild(img);

    const removeBtn = document.createElement('button');
    removeBtn.className = 'img-remove';
    removeBtn.textContent = '×';
    removeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      imgEntries.splice(i, 1);
      if (imgSelectedIndex >= imgEntries.length) imgSelectedIndex = -1;
      imgFillBtn.disabled = imgSelectedIndex < 0;
      imgRender();
    });
    thumb.appendChild(removeBtn);

    const nameEl = document.createElement('div');
    nameEl.className = 'img-name';
    nameEl.textContent = entry.name;
    thumb.appendChild(nameEl);

    imgGallery.appendChild(thumb);
  });
}

function imgLoadFiles(files: FileList | File[]) {
  const imageFiles = Array.from(files).filter(f => f.type.startsWith('image/'));
  if (imageFiles.length === 0) { imgShowStatus('No images found', true); return; }
  let loaded = 0;
  for (const file of imageFiles) {
    const reader = new FileReader();
    reader.onload = () => {
      imgEntries.push({ name: file.name, dataUrl: reader.result as string });
      loaded++;
      if (loaded === imageFiles.length) {
        imgRender();
        imgShowStatus(`Added ${imageFiles.length} image(s)`);
      }
    };
    reader.readAsDataURL(file);
  }
}

imgAddBtn.addEventListener('click', () => imgFileInput.click());
imgFolderBtn.addEventListener('click', () => imgFolderInput.click());

imgFileInput.addEventListener('change', () => {
  if (imgFileInput.files) imgLoadFiles(imgFileInput.files);
  imgFileInput.value = '';
});

imgFolderInput.addEventListener('change', () => {
  if (imgFolderInput.files && imgFolderInput.files.length > 0) {
    // Extract folder name from path
    const path = imgFolderInput.files[0].webkitRelativePath || '';
    const folderName = path.split('/')[0] || 'folder';
    imgFolderName.textContent = `📁 ${folderName} (${imgFolderInput.files.length} files)`;
    imgEntries = []; // replace with folder contents
    imgSelectedIndex = -1;
    imgLoadFiles(imgFolderInput.files);
  }
  imgFolderInput.value = '';
});

imgFillBtn.addEventListener('click', () => {
  if (imgSelectedIndex < 0 || !imgEntries[imgSelectedIndex]) return;
  const entry = imgEntries[imgSelectedIndex];
  const boardVal = imgBoardSelect.value;
  if (boardVal === 'selected') {
    sendMessage({ type: 'fill-image', data: { name: entry.name, dataUrl: entry.dataUrl } });
  } else {
    sendMessage({ type: 'fill-image', data: { name: entry.name, dataUrl: entry.dataUrl, boardIndex: parseInt(boardVal) } });
  }
  imgShowStatus('Placing image on board…');
});

// ══════════════════════════════════════════════
// EXPORT TAB
// ══════════════════════════════════════════════

const exportScanBtn = document.getElementById('export-scan-btn') as HTMLButtonElement;
const exportScanStatus = document.getElementById('export-scan-status') as HTMLDivElement;
const exportPagesContainer = document.getElementById('export-pages-container') as HTMLDivElement;
const exportPagesList = document.getElementById('export-pages-list') as HTMLDivElement;
const exportSelectAll = document.getElementById('export-select-all') as HTMLButtonElement;
const exportDeselectAll = document.getElementById('export-deselect-all') as HTMLButtonElement;
const exportPreviewContainer = document.getElementById('export-preview-container') as HTMLDivElement;
const exportPreviewGrid = document.getElementById('export-preview-grid') as HTMLDivElement;
const exportSettings = document.getElementById('export-settings') as HTMLDivElement;
const exportFormat = document.getElementById('export-format') as HTMLSelectElement;
const exportScaleRow = document.getElementById('export-scale-row') as HTMLDivElement;
const exportScale = document.getElementById('export-scale') as HTMLSelectElement;
const exportQualityRow = document.getElementById('export-quality-row') as HTMLDivElement;
const exportQuality = document.getElementById('export-quality') as HTMLInputElement;
const exportQualityVal = document.getElementById('export-quality-val') as HTMLSpanElement;
const exportFilenamePattern = document.getElementById('export-filename-pattern') as HTMLInputElement;
const exportFilenamePreview = document.getElementById('export-filename-preview') as HTMLDivElement;
const exportAction = document.getElementById('export-action') as HTMLDivElement;
const exportBtn = document.getElementById('export-btn') as HTMLButtonElement;
const exportProgressContainer = document.getElementById('export-progress-container') as HTMLDivElement;
const exportProgressText = document.getElementById('export-progress-text') as HTMLDivElement;
const exportProgressBar = document.getElementById('export-progress-bar') as HTMLDivElement;
const exportStatusEl = document.getElementById('export-status') as HTMLDivElement;

interface ExportPage { name: string; id: string; frames: { name: string; id: string; width: number; height: number }[] }
interface ExportSelectedBoard { pageId: string; pageName: string; frameId: string; frameName: string; width: number; height: number }

let exportPages: ExportPage[] = [];
let exportSelectedBoards: Set<string> = new Set(); // frameIds
let exportPreviews: Map<string, string> = new Map(); // frameId -> dataUrl
let exportExporting = false;
let exportQueue: ExportSelectedBoard[] = [];
let exportResults: { filename: string; bytes: Uint8Array }[] = [];
let exportCurrentIdx = 0;

function exportShowStatus(msg: string, isError = false) {
  exportStatusEl.textContent = msg;
  exportStatusEl.style.color = isError ? '#ff6b6b' : '#0D99FF';
  setTimeout(() => { exportStatusEl.textContent = ''; }, 5000);
}

function exportCleanFilename(s: string): string {
  return s.replace(/[^a-z0-9\-_.]/gi, '-').replace(/-+/g, '-').toLowerCase();
}

function exportBuildFilename(pageName: string, boardName: string): string {
  const pattern = exportFilenamePattern.value || '{page}-{board}-{scale}x';
  const scale = exportScale.value;
  const fmt = exportFormat.value.toLowerCase();
  const ext = fmt === 'jpg' ? 'jpg' : fmt;
  const name = pattern
    .replace('{page}', pageName)
    .replace('{board}', boardName)
    .replace('{scale}', scale);
  return exportCleanFilename(name) + '.' + ext;
}

function exportUpdateFilenamePreview() {
  const example = exportBuildFilename('my-page', 'hero-board');
  exportFilenamePreview.textContent = `Example: ${example}`;
}

function exportGetSelectedBoards(): ExportSelectedBoard[] {
  const boards: ExportSelectedBoard[] = [];
  for (const page of exportPages) {
    for (const frame of page.frames) {
      if (exportSelectedBoards.has(frame.id)) {
        boards.push({ pageId: page.id, pageName: page.name, frameId: frame.id, frameName: frame.name, width: frame.width, height: frame.height });
      }
    }
  }
  return boards;
}

function exportUpdateUI() {
  const selected = exportGetSelectedBoards();
  const hasSelection = selected.length > 0;
  exportSettings.classList.toggle('hidden', !hasSelection);
  exportAction.classList.toggle('hidden', !hasSelection);
  exportBtn.textContent = `Export ${selected.length} Board${selected.length !== 1 ? 's' : ''}`;

  // Request previews for selected boards
  for (const board of selected) {
    if (!exportPreviews.has(board.frameId)) {
      sendMessage({ type: 'export-preview', nodeId: board.frameId });
    }
  }

  // Show preview grid
  if (hasSelection) {
    exportPreviewContainer.classList.remove('hidden');
    exportPreviewGrid.innerHTML = '';
    for (const board of selected) {
      const thumb = document.createElement('div');
      thumb.className = 'export-thumb';
      const dataUrl = exportPreviews.get(board.frameId);
      if (dataUrl) {
        const img = document.createElement('img');
        img.src = dataUrl;
        thumb.appendChild(img);
      } else {
        thumb.style.display = 'flex';
        thumb.style.alignItems = 'center';
        thumb.style.justifyContent = 'center';
        thumb.innerHTML = '<span style="color:#666;font-size:10px">Loading…</span>';
      }
      const nameEl = document.createElement('div');
      nameEl.className = 'export-thumb-name';
      nameEl.textContent = board.frameName;
      thumb.appendChild(nameEl);
      exportPreviewGrid.appendChild(thumb);
    }
  } else {
    exportPreviewContainer.classList.add('hidden');
  }

  exportUpdateFilenamePreview();
}

function exportRenderPages() {
  exportPagesList.innerHTML = '';
  if (exportPages.length === 0) {
    exportPagesList.innerHTML = '<div style="font-size:11px;color:#666">No pages found</div>';
    return;
  }
  exportPagesContainer.classList.remove('hidden');

  for (const page of exportPages) {
    const group = document.createElement('div');
    group.className = 'export-page-group';

    const header = document.createElement('div');
    header.className = 'export-page-header';
    const toggle = document.createElement('span');
    toggle.textContent = '▼';
    toggle.style.cssText = 'color:#666;font-size:10px;width:12px;text-align:center';
    const pageName = document.createElement('span');
    pageName.style.fontWeight = '600';
    pageName.textContent = page.name;
    const count = document.createElement('span');
    count.style.cssText = 'color:#666;font-size:11px';
    count.textContent = `(${page.frames.length} frames)`;
    header.appendChild(toggle);
    header.appendChild(pageName);
    header.appendChild(count);

    const frameList = document.createElement('div');
    frameList.className = 'export-frame-list';

    for (const frame of page.frames) {
      const item = document.createElement('div');
      item.className = 'export-frame-item';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = exportSelectedBoards.has(frame.id);
      cb.addEventListener('change', () => {
        if (cb.checked) exportSelectedBoards.add(frame.id);
        else exportSelectedBoards.delete(frame.id);
        exportUpdateUI();
      });
      const label = document.createElement('span');
      label.textContent = frame.name;
      const dims = document.createElement('span');
      dims.className = 'export-frame-dims';
      dims.textContent = `${frame.width}×${frame.height}`;
      item.appendChild(cb);
      item.appendChild(label);
      item.appendChild(dims);
      frameList.appendChild(item);
    }

    header.addEventListener('click', () => {
      const hidden = frameList.style.display === 'none';
      frameList.style.display = hidden ? '' : 'none';
      toggle.textContent = hidden ? '▼' : '▶';
    });

    group.appendChild(header);
    group.appendChild(frameList);
    exportPagesList.appendChild(group);
  }
}

exportScanBtn.addEventListener('click', () => {
  exportScanStatus.textContent = 'Scanning…';
  sendMessage({ type: 'scan-pages' });
});

exportSelectAll.addEventListener('click', () => {
  for (const page of exportPages) {
    for (const frame of page.frames) exportSelectedBoards.add(frame.id);
  }
  exportRenderPages();
  exportUpdateUI();
});

exportDeselectAll.addEventListener('click', () => {
  exportSelectedBoards.clear();
  exportRenderPages();
  exportUpdateUI();
});

exportFormat.addEventListener('change', () => {
  const fmt = exportFormat.value;
  exportScaleRow.style.display = (fmt === 'PNG' || fmt === 'JPG') ? '' : 'none';
  exportQualityRow.classList.toggle('hidden', fmt !== 'JPG');
  exportUpdateFilenamePreview();
});

exportScale.addEventListener('change', exportUpdateFilenamePreview);
exportFilenamePattern.addEventListener('input', exportUpdateFilenamePreview);
exportQuality.addEventListener('input', () => {
  exportQualityVal.textContent = exportQuality.value;
});

function exportDownloadBlob(filename: string, bytes: Uint8Array, mimeType: string) {
  const blob = new Blob([bytes], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
}

function exportGetMime(): string {
  const fmt = exportFormat.value;
  if (fmt === 'JPG') return 'image/jpeg';
  if (fmt === 'PNG') return 'image/png';
  if (fmt === 'SVG') return 'image/svg+xml';
  if (fmt === 'PDF') return 'application/pdf';
  return 'application/octet-stream';
}

exportBtn.addEventListener('click', () => {
  const boards = exportGetSelectedBoards();
  if (boards.length === 0) { exportShowStatus('No boards selected', true); return; }
  exportExporting = true;
  exportQueue = boards;
  exportResults = [];
  exportCurrentIdx = 0;
  exportBtn.disabled = true;
  exportProgressContainer.classList.remove('hidden');
  exportNextBoard();
});

function exportNextBoard() {
  if (exportCurrentIdx >= exportQueue.length) {
    exportFinish();
    return;
  }
  const board = exportQueue[exportCurrentIdx];
  const scale = parseInt(exportScale.value) || 1;
  const filename = exportBuildFilename(board.pageName, board.frameName);
  exportProgressText.textContent = `Exporting ${exportCurrentIdx + 1}/${exportQueue.length}…`;
  exportProgressBar.style.width = `${((exportCurrentIdx) / exportQueue.length) * 100}%`;

  sendMessage({
    type: 'export-board',
    nodeId: board.frameId,
    format: exportFormat.value,
    scale,
    filename,
  });
}

function exportFinish() {
  exportProgressBar.style.width = '100%';
  exportProgressText.textContent = 'Done!';
  exportExporting = false;
  exportBtn.disabled = false;

  const mime = exportGetMime();

  if (exportResults.length === 1) {
    exportDownloadBlob(exportResults[0].filename, exportResults[0].bytes, mime);
    exportShowStatus('✅ Exported 1 board');
  } else {
    // Download individually with delays
    let i = 0;
    function downloadNext() {
      if (i >= exportResults.length) {
        exportShowStatus(`✅ Exported ${exportResults.length} boards`);
        return;
      }
      exportDownloadBlob(exportResults[i].filename, exportResults[i].bytes, mime);
      i++;
      setTimeout(downloadNext, 150);
    }
    downloadNext();
  }

  setTimeout(() => {
    exportProgressContainer.classList.add('hidden');
  }, 2000);
}

// ══════════════════════════════════════════════
// SHARED MESSAGE HANDLER
// ══════════════════════════════════════════════
window.addEventListener('message', (event) => {
  const msg = event.data?.pluginMessage;
  if (!msg || !msg.type) return;

  // Storage init response
  if (msg.type === 'storage-get-all-result') {
    const data = msg.data as Record<string, string>;
    for (const [k, v] of Object.entries(data)) {
      _storageCache[k] = v;
    }
    _storageReady = true;
    // Re-init anything that depends on stored data
    try { initFromStorage(); } catch(e) { console.error('initFromStorage error:', e); }
    return;
  }

  // Copy tab messages
  if (msg.type === 'scan-result') {
    if (msg.data.error) { showStatus(msg.data.error, true); return; }
    selectedFrameName = msg.data.frameName;
    detectedZones = msg.data.zones;
    frameInfo.innerHTML = `<strong>${esc(selectedFrameName)}</strong> — ${detectedZones.length} zone(s)`;
    renderZonePreview();
  }

  if (msg.type === 'selection-changed') {
    if (!msg.data) {
      frameInfo.innerHTML = '<span class="muted">No board selected — click a frame in Figma</span>';
      detectedZones = [];
      selectedFrameName = '';
      renderZonePreview();
      return;
    }
    if (msg.data.frameName !== undefined) {
      selectedFrameName = msg.data.frameName;
      detectedZones = msg.data.zones;
      frameInfo.innerHTML = `<strong>${esc(selectedFrameName)}</strong> — ${detectedZones.length} zone(s)`;
      sendMessage({ type: 'scan-all-frames' });
      renderZonePreview();
    }
  }

  if (msg.type === 'scan-all-result') {
    if (msg.data.error) { showStatus('Scan error: ' + msg.data.error, true); return; }
    allBoardZones = msg.data.frames || [];
    console.log('[Ad Creator] scan-all-result:', allBoardZones.length, 'boards', allBoardZones.map(b => `${b.name}(${b.zones.length} zones: ${b.zones.map(z => z.name).join(',')})`).join(' | '));
    if (allBoardZones.length > 0) {
      const totalZ = allBoardZones.reduce((s, b) => s + b.zones.length, 0);
      frameInfo.innerHTML = `<strong>${allBoardZones.length} board(s)</strong> on page — ${totalZ} zone(s) total`;
    }
    imgUpdateBoardSelect();
    renderZonePreview();
  }

  if (msg.type === 'apply-multi-board-result') {
    if (msg.data.error) { showStatus(msg.data.error, true); return; }
    showStatus(`✅ Applied ${msg.data.totalApplied} zones across ${msg.data.boardsUpdated} board(s)`);
  }

  if (msg.type === 'apply-result') {
    if (msg.data.error) { showStatus(msg.data.error, true); return; }
    const errSuffix = msg.data.errors ? ` (⚠ ${msg.data.errors.length} failed: ${msg.data.errors[0]})` : '';
    showStatus(`✅ Applied ${msg.data.applied}/${msg.data.total} zones${errSuffix}`, msg.data.errors?.length > 0);
  }

  if (msg.type === 'apply-all-result') {
    if (msg.data.error) { showStatus(msg.data.error, true); return; }
    showStatus(`✅ Applied to ${msg.data.framesProcessed} boards (${msg.data.totalApplied} zones)`);
  }

  // Build tab messages
  if (msg.type === 'build-result') {
    if (msg.data.error) {
      tbShowStatus(`Error: ${msg.data.error}`, true);
    } else {
      const lib = msg.data.componentsCreated > 0 ? ` · ${msg.data.componentsCreated} added to library` : '';
      const page = msg.data.isNewFile ? ' (new page)' : '';
      tbShowStatus(`✅ ${msg.data.frameCount} board(s), ${msg.data.zoneCount} zones${lib}${page}`);
    }
  }

  if (msg.type === 'fill-image-result') {
    if (msg.data.error) { imgShowStatus(msg.data.error, true); return; }
    imgShowStatus('✅ Image placed');
  }

  if (msg.type === 'plugin-error') {
    const errMsg = msg.data?.error || 'Unknown plugin error';
    console.error('[Ad Creator plugin error]', errMsg);
    showStatus(`❌ Plugin error: ${errMsg}`, true);
  }

  if (msg.type === 'theme') {
    document.body.setAttribute('data-theme', msg.data);
  }

  // Export tab messages
  if (msg.type === 'scan-pages-result') {
    exportPages = msg.data.pages || [];
    exportSelectedBoards.clear();
    exportPreviews.clear();
    exportScanStatus.textContent = `Found ${exportPages.length} page(s), ${exportPages.reduce((s: number, p: ExportPage) => s + p.frames.length, 0)} frame(s)`;
    exportRenderPages();
    exportUpdateUI();
  }

  if (msg.type === 'export-preview-result') {
    exportPreviews.set(msg.data.nodeId, msg.data.dataUrl);
    exportUpdateUI();
  }

  if (msg.type === 'export-board-result') {
    if (msg.data.error) {
      exportShowStatus(`Warning: ${msg.data.filename} failed — ${msg.data.error}`, true);
    } else {
      const bytes = new Uint8Array(msg.data.bytes);
      exportResults.push({ filename: msg.data.filename, bytes });
    }
    exportCurrentIdx++;
    exportNextBoard();
  }
});

// Figma doesn't expose theme events — skip theme URL handling
