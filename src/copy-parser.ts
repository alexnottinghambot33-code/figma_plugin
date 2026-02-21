// Structured copy file parser — ported from asset-builder v1
// Auto-detects 3 formats: generated, narrative, legacy

export interface CopyBlock {
  headline: string;
  subtext: string;
  components: Record<string, string>;
}

export interface CopySection {
  name: string;
  options: { label: string; block: CopyBlock }[];
}

export interface CopyFile {
  filename: string;
  title: string;
  sections: CopySection[];
}

function detectFormat(lines: string[]): 'generated' | 'narrative' | 'legacy' {
  let h1Count = 0, h2Count = 0, h3Count = 0, blockquoteKeys = 0, boldKeys = 0;
  for (const line of lines) {
    if (line.startsWith('# ') && !line.startsWith('## ')) h1Count++;
    if (line.startsWith('## ') && !line.startsWith('### ')) h2Count++;
    if (line.startsWith('### ') && !line.startsWith('#### ')) h3Count++;
    if (/^>\s*\*\*.+?:\*\*/.test(line)) blockquoteKeys++;
    else if (/^\*\*.+?:\*\*\s*.+/.test(line)) boldKeys++;
  }
  if (h1Count >= 2 && h2Count >= 1 && h3Count >= 1 && blockquoteKeys === 0 && boldKeys === 0) return 'generated';
  if (h2Count >= 1 && h3Count >= 1 && boldKeys >= 2) return 'narrative';
  return 'legacy';
}

function parseGeneratedFormat(lines: string[], filename: string): CopyFile {
  const sections: CopySection[] = [];
  let currentSection: CopySection | null = null;
  let currentVariantLabel: string | null = null;
  let currentComponentKey: string | null = null;
  let currentComponentText: string[] = [];
  let currentComponents: Record<string, string> = {};

  function flushComponent() {
    if (currentComponentKey && currentComponentText.length > 0) {
      const text = currentComponentText.join('\n').trim();
      if (text && !text.startsWith('[')) currentComponents[currentComponentKey] = text;
    }
    currentComponentKey = null;
    currentComponentText = [];
  }
  function flushVariant() {
    flushComponent();
    if (currentSection && Object.keys(currentComponents).length > 0) {
      const label = currentVariantLabel || `Variant ${currentSection.options.length + 1}`;
      const keys = Object.keys(currentComponents);
      currentSection.options.push({
        label,
        block: { headline: currentComponents[keys[0]] || '', subtext: keys.length > 1 ? currentComponents[keys[1]] : '', components: { ...currentComponents } },
      });
    }
    currentComponents = {};
    currentVariantLabel = null;
  }
  function flushSection() {
    flushVariant();
    if (currentSection && currentSection.options.length > 0) sections.push(currentSection);
  }

  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    if (/^# (?!#)/.test(line)) {
      const heading = line.replace(/^# /, '').trim();
      if (heading.includes('Copy Template')) continue;
      flushSection();
      currentSection = { name: heading, options: [] };
      continue;
    }
    if (/^## (?!#)/.test(line)) { flushVariant(); currentVariantLabel = line.replace(/^## /, '').trim(); continue; }
    if (/^### (?!#)/.test(line)) { flushComponent(); currentComponentKey = line.replace(/^### /, '').trim(); continue; }
    if (line.startsWith('>') || line === '---') continue;
    if (currentComponentKey !== null) currentComponentText.push(line);
  }
  flushSection();
  return { filename, title: filename, sections };
}

function parseNarrativeFormat(lines: string[], filename: string): CopyFile {
  const titleLine = lines.find(l => /^# (?!#)/.test(l));
  const title = titleLine ? titleLine.replace(/^# /, '').trim() : filename;
  const sections: CopySection[] = [];
  let currentSection: CopySection | null = null;
  let currentVariantLabel: string | null = null;
  let currentComponents: Record<string, string> = {};
  let currentKey: string | null = null;
  let currentValue: string[] = [];

  function flushKey() {
    if (currentKey && currentValue.length > 0) currentComponents[currentKey] = currentValue.join(' ').trim();
    currentKey = null; currentValue = [];
  }
  function flushVariant() {
    flushKey();
    if (currentSection && Object.keys(currentComponents).length > 0) {
      const label = currentVariantLabel || `Variant ${currentSection.options.length + 1}`;
      const keys = Object.keys(currentComponents);
      const headline = currentComponents['Insight'] || currentComponents['Headline'] || (keys.length > 0 ? currentComponents[keys[0]] : '');
      const subtext = currentComponents['Benefit'] || currentComponents['Subtext'] || currentComponents['Outcome'] || (keys.length > 1 ? currentComponents[keys[1]] : '');
      currentSection.options.push({ label, block: { headline, subtext, components: { ...currentComponents } } });
    }
    currentComponents = {}; currentVariantLabel = null;
  }
  function flushSection() {
    flushVariant();
    if (currentSection && currentSection.options.length > 0) sections.push(currentSection);
  }

  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    if (/^## (?!#)/.test(line)) { flushSection(); currentSection = { name: line.replace(/^## /, '').trim(), options: [] }; continue; }
    if (/^### (?!#)/.test(line)) { flushVariant(); currentVariantLabel = line.replace(/^### /, '').trim(); continue; }
    if (/^# (?!#)/.test(line) || line.startsWith('>') || line === '---') continue;
    const boldMatch = line.match(/^\*\*(.+?):\*\*\s*(.*)/);
    if (boldMatch && currentSection) { flushKey(); currentKey = boldMatch[1].trim(); if (boldMatch[2].trim()) currentValue.push(boldMatch[2].trim()); continue; }
    if (currentKey && line.trim()) currentValue.push(line.trim());
  }
  flushSection();
  return { filename, title, sections };
}

function parseLegacyFormat(lines: string[], filename: string): CopyFile {
  const title = lines.find(l => l.startsWith('# '))?.replace(/^# /, '').trim() || filename;
  const sections: CopySection[] = [];
  let currentSection: CopySection | null = null;
  let currentOptionLabel: string | null = null;
  let currentComponents: Record<string, string> = {};

  function flushOption() {
    if (currentSection && Object.keys(currentComponents).length > 0) {
      const label = currentOptionLabel || `Option ${currentSection.options.length + 1}`;
      const keys = Object.keys(currentComponents);
      const headline = currentComponents['Insight'] || currentComponents['Technology'] || (keys.length > 0 ? currentComponents[keys[0]] : '');
      const subtext = currentComponents['Benefit'] || currentComponents['Outcome'] || (keys.length > 1 ? currentComponents[keys[1]] : '');
      currentSection.options.push({ label, block: { headline, subtext, components: { ...currentComponents } } });
      currentComponents = {};
    }
  }
  function flushSection() {
    flushOption();
    if (currentSection && currentSection.options.length > 0) sections.push(currentSection);
  }

  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    if (line.startsWith('### ')) { flushSection(); currentSection = { name: line.replace(/^### /, '').trim(), options: [] }; currentOptionLabel = null; currentComponents = {}; continue; }
    if (line.startsWith('#### ')) { flushOption(); currentOptionLabel = line.replace(/^#### /, '').trim(); continue; }
    const match = line.match(/^>\s*\*\*(.+?):\*\*\s*(.+)/);
    if (match && currentSection) { currentComponents[match[1].trim()] = match[2].trim(); continue; }
  }
  flushSection();
  return { filename, title, sections };
}

// Also support the simple --- Variant A --- / # zone format as "simple" format
function parseSimpleFormat(text: string): { name: string; zones: Record<string, string> }[] | null {
  const parts = text.split(/^---\s*(.*?)\s*---$/gm);
  const result: { name: string; zones: Record<string, string> }[] = [];
  for (let i = 1; i < parts.length; i += 2) {
    const name = parts[i]?.trim();
    const content = parts[i + 1];
    if (!name || !content) continue;
    const zones: Record<string, string> = {};
    const zoneMatches = content.split(/^#\s+(\S+)\s*$/gm);
    for (let j = 1; j < zoneMatches.length; j += 2) {
      const zoneName = zoneMatches[j]?.trim();
      const zoneText = zoneMatches[j + 1]?.trim();
      if (zoneName && zoneText) zones[zoneName] = zoneText;
    }
    if (Object.keys(zones).length > 0) result.push({ name, zones });
  }
  return result.length > 0 ? result : null;
}

/** Normalise component keys to match Penpot zone names (lowercase, spaces preserved) */
function normaliseComponents(components: Record<string, string>): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(components)) {
    const normalised = key.toLowerCase().replace(/\s+/g, ' ').trim();
    result[normalised] = value;
  }
  return result;
}

/** Post-process a CopyFile to normalise all component keys */
function normaliseFile(file: CopyFile): CopyFile {
  for (const section of file.sections) {
    for (const option of section.options) {
      option.block.components = normaliseComponents(option.block.components);
    }
  }
  return file;
}

export function parseCopyMarkdown(content: string, filename: string): CopyFile {
  // Try simple format first (--- Variant A --- / # zone)
  const simple = parseSimpleFormat(content);
  if (simple) {
    return {
      filename,
      title: filename,
      sections: [{
        name: 'Variants',
        options: simple.map(v => ({
          label: v.name,
          block: {
            headline: Object.values(v.zones)[0] || '',
            subtext: Object.values(v.zones)[1] || '',
            components: v.zones,
          }
        }))
      }]
    };
  }

  const lines = content.split('\n');
  const format = detectFormat(lines);
  if (format === 'generated') return normaliseFile(parseGeneratedFormat(lines, filename));
  if (format === 'narrative') return normaliseFile(parseNarrativeFormat(lines, filename));
  return normaliseFile(parseLegacyFormat(lines, filename));
}
