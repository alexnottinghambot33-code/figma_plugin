// Ad Creator — Figma plugin sandbox (ported from Penpot)

figma.showUI(__html__, { width: 380, height: 750 });

// ══════════════════════════════════════════════
// CLIENT STORAGE (replaces localStorage for Figma)
// ══════════════════════════════════════════════
const STORAGE_KEYS = [
  'narrative-builder-narratives',
  'template-builder-templates',
  'gen-copy-templates',
  'gen-form-state',
  'copy-variants-text',
  'copy-variants-filename',
  'copy-variants-template',
  'copy-narrative',
  'settings-save-filename',
  'settings-autoload',
];

async function sendAllStorageToUI() {
  const data: Record<string, string> = {};
  for (const key of STORAGE_KEYS) {
    const val = await figma.clientStorage.getAsync(key);
    if (val !== undefined && val !== null) {
      data[key] = typeof val === 'string' ? val : JSON.stringify(val);
    }
  }
  figma.ui.postMessage({ type: 'storage-get-all-result', data });
}

// Send storage data to UI on startup
sendAllStorageToUI();

// ══════════════════════════════════════════════
// SHARED UTILITIES
// ══════════════════════════════════════════════

function getTextZones(node: SceneNode): Array<{ name: string; type: string }> {
  const zones: Array<{ name: string; type: string }> = [];
  function walk(n: SceneNode) {
    if (n.name?.startsWith("#") && n.type === "TEXT") {
      zones.push({ name: normalizeZoneName(n.name.slice(1)), type: "text" });
    }
    if ("children" in n) {
      for (const child of (n as ChildrenMixin).children) {
        walk(child);
      }
    }
  }
  walk(node);
  return zones;
}

function normalizeZoneName(name: string): string {
  return name.toLowerCase().replace(/[-_\s]+/g, ' ').trim();
}

function hexToRgb(hex: string): RGB {
  hex = hex.replace('#', '');
  if (hex.length === 3) hex = hex[0]+hex[0]+hex[1]+hex[1]+hex[2]+hex[2];
  return {
    r: parseInt(hex.slice(0, 2), 16) / 255,
    g: parseInt(hex.slice(2, 4), 16) / 255,
    b: parseInt(hex.slice(4, 6), 16) / 255,
  };
}

async function loadAllFonts(textNode: TextNode): Promise<{ fontName: FontName; fontSize: number }> {
  let fontName: FontName = { family: "Inter", style: "Regular" };
  let fontSize = 14;

  const len = textNode.characters.length;
  if (len === 0) {
    // Empty node — try node-level fontName property
    try {
      const nodeFontName = textNode.fontName;
      if (nodeFontName !== figma.mixed) {
        fontName = nodeFontName;
        await figma.loadFontAsync(fontName);
        return { fontName, fontSize };
      }
    } catch (_) {}
    await figma.loadFontAsync(fontName);
    return { fontName, fontSize };
  }

  // Load ALL unique fonts used in the text node (required by Figma before setting characters)
  const seen = new Set<string>();
  for (let i = 0; i < len; i++) {
    try {
      const f = textNode.getRangeFontName(i, i + 1);
      if (f !== figma.mixed) {
        const key = `${(f as FontName).family}::${(f as FontName).style}`;
        if (!seen.has(key)) {
          seen.add(key);
          await figma.loadFontAsync(f as FontName);
          if (i === 0) fontName = f as FontName; // Use first char's font as default
        }
      }
    } catch (_) {}
  }

  // Get font size from first character
  try {
    const s = textNode.getRangeFontSize(0, 1);
    if (s !== figma.mixed) fontSize = s as number;
  } catch (_) {}

  // Fallback: ensure at least Inter is loaded
  if (seen.size === 0) {
    await figma.loadFontAsync(fontName);
  }

  return { fontName, fontSize };
}

async function setTextInShape(node: SceneNode, zoneName: string, text: string): Promise<boolean> {
  let found = false;
  const targetNorm = normalizeZoneName(zoneName);

  async function walk(n: SceneNode) {
    const shapeName = n.name?.startsWith('#') ? normalizeZoneName(n.name.slice(1)) : '';
    if (shapeName === targetNorm && n.type === "TEXT") {
      const textNode = n as TextNode;

      const { fontName, fontSize } = await loadAllFonts(textNode);
      textNode.characters = text;

      if (text.length > 0) {
        try {
          textNode.setRangeFontSize(0, text.length, fontSize);
          textNode.setRangeFontName(0, text.length, fontName);
        } catch (_) {}
      }

      found = true;
    }
    if ("children" in n) {
      for (const child of (n as ChildrenMixin).children) {
        await walk(child);
      }
    }
  }
  await walk(node);
  return found;
}

// ══════════════════════════════════════════════
// TEMPLATE BUILDER
// ══════════════════════════════════════════════

const TEXT_ZONE_TYPES = new Set([
  "headline", "subtext", "body", "cta", "legal", "price",
  "product-name", "product-series", "model-description", "feature-icons",
]);

async function createBoardWithZones(
  name: string, width: number, height: number,
  zones: Array<{ zoneType: string; label: string }>,
  boardIndex: number, boardCount: number,
  targetPage?: PageNode
): Promise<{ board: FrameNode; zoneCount: number }> {
  const board = figma.createFrame();
  // Ensure board is on the correct page
  if (targetPage) {
    targetPage.appendChild(board);
  }
  board.name = boardCount > 1 ? `${name} — Board ${boardIndex + 1}` : name;
  board.x = boardIndex * (width + 100);
  board.y = 0;
  board.resize(width, height);
  board.fills = [{ type: 'SOLID', color: { r: 1, g: 1, b: 1 } }];

  const margin = 40;
  let yOffset = margin;
  const innerW = width - margin * 2;
  let zoneCount = 0;

  for (const zone of zones) {
    const isText = TEXT_ZONE_TYPES.has(zone.zoneType);
    const layerName = `#${zone.label}`;

    if (isText) {
      const h = zone.zoneType === "body" ? 100 : 60;
      const fontSize =
        zone.zoneType === "headline" ? 32 :
        zone.zoneType === "subtext" ? 20 :
        zone.zoneType === "cta" ? 18 :
        zone.zoneType === "legal" ? 10 : 14;

      await figma.loadFontAsync({ family: "Inter", style: "Regular" });
      const text = figma.createText();
      text.name = layerName;
      text.characters = `#${zone.label}`;
      text.resize(innerW, h);
      try {
        text.setRangeFontSize(0, text.characters.length, fontSize);
      } catch (_) {}
      board.appendChild(text);
      text.x = margin;
      text.y = yOffset;
      yOffset += h + 16;
      zoneCount++;
    } else {
      const rect = figma.createRectangle();
      rect.name = layerName;

      let rw = innerW, rh = 200;
      if (zone.zoneType === "background") { rw = width; rh = height; }
      else if (zone.zoneType === "logo" || zone.zoneType === "logo-reversed") { rw = 120; rh = 60; }
      else if (zone.zoneType === "badge") { rw = 80; rh = 80; }
      else if (zone.zoneType === "divider" || zone.zoneType === "line") { rw = innerW; rh = 2; }
      else if (zone.zoneType === "shape") { rw = 100; rh = 100; }

      rect.resize(rw, rh);
      rect.fills = [{ type: 'SOLID', color: hexToRgb("#E0E0E0") }];
      board.appendChild(rect);
      if (zone.zoneType === "background") {
        rect.x = 0;
        rect.y = 0;
      } else {
        rect.x = margin;
        rect.y = yOffset;
        yOffset += rh + 16;
      }
      zoneCount++;
    }
  }

  return { board, zoneCount };
}

async function buildTemplate(data: {
  name: string;
  width: number;
  height: number;
  boardCount: number;
  zones: Array<{ zoneType: string; label: string; board?: number }>;
  target?: "current" | "new";
}) {
  const { name, width, height, boardCount, zones, target } = data;
  console.log('[Ad Creator] buildTemplate', { name, width, height, boardCount, zoneCount: zones.length, target });

  let targetPage: PageNode = figma.currentPage;
  if (target === "new") {
    targetPage = figma.createPage();
    targetPage.name = name;
    figma.currentPage = targetPage;
  }

  const boardZones: Record<number, typeof zones> = {};
  for (const zone of zones) {
    const b = zone.board || 1;
    if (!boardZones[b]) boardZones[b] = [];
    boardZones[b].push(zone);
  }

  const createdBoards: FrameNode[] = [];
  let totalZones = 0;

  for (let i = 0; i < boardCount; i++) {
    const zonesForBoard = boardZones[i + 1] || [];
    const { board, zoneCount } = await createBoardWithZones(name, width, height, zonesForBoard, i, boardCount, targetPage);
    createdBoards.push(board);
    totalZones += zoneCount;
  }

  let componentsCreated = 0;

  // Select and zoom to created boards
  if (createdBoards.length > 0) {
    figma.currentPage.selection = createdBoards;
    figma.viewport.scrollAndZoomIntoView(createdBoards);
  }

  figma.ui.postMessage({
    type: "build-result",
    data: {
      success: true,
      frameCount: boardCount,
      zoneCount: totalZones,
      componentsCreated,
      isNewFile: target === "new",
    },
  });
}

// ══════════════════════════════════════════════
// MESSAGE HANDLER
// ══════════════════════════════════════════════

const BOARD_TYPES = new Set(["FRAME"]);

function getAllFrames(): SceneNode[] {
  let frames: SceneNode[] = [];
  const page = figma.currentPage;
  if (page && page.children && page.children.length > 0) {
    frames = page.children.filter((s) => BOARD_TYPES.has(s.type));
  }
  if (frames.length === 0) {
    const selection = figma.currentPage.selection;
    if (selection && selection.length > 0) {
      const parent = selection[0].parent;
      if (parent && "children" in parent) {
        frames = (parent as ChildrenMixin).children.filter((s) => BOARD_TYPES.has(s.type));
      }
    }
  }
  return frames.sort((a, b) => (a.x ?? 0) - (b.x ?? 0));
}

figma.ui.onmessage = async (message: any) => {
  try {
  if (!message || !message.type) return;

  // Storage operations
  if (message.type === "storage-set") {
    await figma.clientStorage.setAsync(message.key, message.value);
    return;
  }
  if (message.type === "storage-remove") {
    await figma.clientStorage.setAsync(message.key, undefined);
    return;
  }
  if (message.type === "storage-get-all") {
    await sendAllStorageToUI();
    return;
  }

  if (message.type === "resize-ui") {
    figma.ui.resize(message.width || 380, message.height || 750);
    return;
  }

  if (message.type === "scan-frame") {
    const selection = figma.currentPage.selection;
    if (!selection || selection.length === 0) {
      figma.ui.postMessage({ type: "scan-result", data: { error: "No frame selected" } });
      return;
    }
    const frame = selection[0];
    const zones = getTextZones(frame);
    figma.ui.postMessage({
      type: "scan-result",
      data: { frameName: frame.name, zones },
    });
  }

  if (message.type === "apply-variant") {
    const { zones } = message.data as { zones: Record<string, string> };
    let frame: SceneNode | null = null;
    const selection = figma.currentPage.selection;
    if (selection && selection.length > 0) {
      frame = selection[0];
    } else {
      const page = figma.currentPage;
      const frames = page.children.filter((s) => BOARD_TYPES.has(s.type));
      if (frames.length > 0) frame = frames[0];
    }
    if (!frame) {
      figma.ui.postMessage({ type: "apply-result", data: { error: "No board found — select a frame or add one to the page" } });
      return;
    }
    let applied = 0;
    const errors: string[] = [];
    for (const [zone, text] of Object.entries(zones)) {
      try {
        if (await setTextInShape(frame, zone, text)) applied++;
      } catch (e: any) {
        errors.push(`#${zone}: ${e.message || e}`);
      }
    }
    figma.ui.postMessage({
      type: "apply-result",
      data: { applied, total: Object.keys(zones).length, errors: errors.length > 0 ? errors : undefined },
    });
  }

  if (message.type === "scan-all-frames") {
    try {
      let frames: SceneNode[] = [];
      const page = figma.currentPage;
      if (page && page.children && page.children.length > 0) {
        frames = page.children.filter((s) => BOARD_TYPES.has(s.type));
      }
      if (frames.length === 0) {
        const selection = figma.currentPage.selection;
        if (selection && selection.length > 0) {
          const parent = selection[0].parent;
          if (parent && "children" in parent) {
            frames = (parent as ChildrenMixin).children.filter((s) => BOARD_TYPES.has(s.type));
          }
        }
      }
      frames.sort((a, b) => (a.x ?? 0) - (b.x ?? 0));
      const result = frames.map((f) => ({
        name: f.name,
        zones: getTextZones(f),
      }));
      figma.ui.postMessage({ type: "scan-all-result", data: { frames: result } });
    } catch (e: any) {
      figma.ui.postMessage({ type: "scan-all-result", data: { error: e.message } });
    }
  }

  if (message.type === "apply-multi-board") {
    const { boardAssignments } = message.data as {
      boardAssignments: Record<number, Record<string, string>>;
    };
    const frames = getAllFrames();
    if (frames.length === 0) {
      figma.ui.postMessage({ type: "apply-multi-board-result", data: { error: "No boards found" } });
      return;
    }

    let totalApplied = 0;
    let boardsUpdated = 0;

    for (const [boardIdxStr, zones] of Object.entries(boardAssignments)) {
      const boardIdx = parseInt(boardIdxStr);
      if (boardIdx < 0 || boardIdx >= frames.length) continue;
      const frame = frames[boardIdx];
      let applied = 0;
      for (const [zone, text] of Object.entries(zones)) {
        try {
          if (await setTextInShape(frame, zone, text)) applied++;
        } catch (e: any) {
          console.error(`[Ad Creator] zone #${zone} on board ${boardIdx}: ${e.message}`);
        }
      }
      if (applied > 0) boardsUpdated++;
      totalApplied += applied;
    }

    figma.ui.postMessage({
      type: "apply-multi-board-result",
      data: { totalApplied, boardsUpdated },
    });
  }

  if (message.type === "apply-all-sequential" || message.type === "apply-all") {
    const { variants } = message.data as {
      variants: Array<{ zones: Record<string, string> }>;
    };
    const frames = getAllFrames();
    if (frames.length === 0) {
      figma.ui.postMessage({ type: "apply-all-result", data: { error: "No boards found on page" } });
      return;
    }

    let totalApplied = 0;
    const count = Math.min(frames.length, variants.length);
    for (let i = 0; i < count; i++) {
      figma.currentPage.selection = [frames[i]];
      for (const [zone, text] of Object.entries(variants[i].zones)) {
        if (await setTextInShape(frames[i], zone, text)) totalApplied++;
      }
    }
    figma.ui.postMessage({
      type: "apply-all-result",
      data: { framesProcessed: count, totalApplied },
    });
  }

  if (message.type === "build-template" || message.type === "use-template") {
    try {
      await buildTemplate(message.data);
    } catch (e: any) {
      figma.ui.postMessage({
        type: "build-result",
        data: { error: e.message || String(e) },
      });
    }
  }

  // ── Export tab handlers ──
  if (message.type === "scan-pages") {
    const pages = figma.root.children.map(page => ({
      name: page.name,
      id: page.id,
      frames: page.children
        .filter(n => n.type === "FRAME")
        .map(f => ({ name: f.name, id: f.id, width: Math.round(f.width), height: Math.round(f.height) }))
    }));
    figma.ui.postMessage({ type: "scan-pages-result", data: { pages } });
  }

  if (message.type === "export-preview") {
    // Search across all pages
    let node: BaseNode | null = null;
    for (const page of figma.root.children) {
      node = page.findOne(n => n.id === message.nodeId);
      if (node) break;
    }
    if (node && "exportAsync" in node) {
      try {
        const bytes = await (node as FrameNode).exportAsync({ format: 'PNG', constraint: { type: 'SCALE', value: 0.15 } });
        const base64 = figma.base64Encode(bytes);
        figma.ui.postMessage({ type: "export-preview-result", data: { nodeId: message.nodeId, dataUrl: 'data:image/png;base64,' + base64 } });
      } catch (e: any) {
        console.error('[Ad Creator] preview error:', e.message);
      }
    }
  }

  if (message.type === "export-board") {
    // Search across all pages
    let node: BaseNode | null = null;
    for (const page of figma.root.children) {
      node = page.findOne(n => n.id === message.nodeId);
      if (node) break;
    }
    if (node && "exportAsync" in node) {
      try {
        const settings: ExportSettings = { format: message.format };
        if (message.format === 'PNG' || message.format === 'JPG') {
          settings.constraint = { type: 'SCALE', value: message.scale || 1 };
        }
        const bytes = await (node as FrameNode).exportAsync(settings);
        figma.ui.postMessage({
          type: "export-board-result",
          data: { nodeId: message.nodeId, bytes: Array.from(bytes), filename: message.filename }
        });
      } catch (e: any) {
        console.error('[Ad Creator] export error:', e.message);
        figma.ui.postMessage({
          type: "export-board-result",
          data: { nodeId: message.nodeId, bytes: [], filename: message.filename, error: e.message }
        });
      }
    } else {
      // Node not found — send empty result so export continues
      figma.ui.postMessage({
        type: "export-board-result",
        data: { nodeId: message.nodeId, bytes: [], filename: message.filename, error: "Node not found" }
      });
    }
  }

  if (message.type === "fill-image") {
    try {
      let target: SceneNode | null = null;
      const boardIndex = message.data.boardIndex;
      if (boardIndex !== undefined && boardIndex !== null) {
        const frames = getAllFrames();
        if (boardIndex >= 0 && boardIndex < frames.length) {
          target = frames[boardIndex];
        }
      }
      if (!target) {
        const selection = figma.currentPage.selection;
        if (!selection || selection.length === 0) {
          figma.ui.postMessage({ type: "fill-image-result", data: { error: "No board selected" } });
          return;
        }
        target = selection[0];
      }
      const dataUrl: string = message.data.dataUrl;

      // Convert data URL to Uint8Array
      const match = dataUrl.match(/^data:(image\/[^;]+);base64,(.+)$/);
      if (!match) {
        figma.ui.postMessage({ type: "fill-image-result", data: { error: "Invalid image data" } });
        return;
      }
      const raw = figma.base64Decode(match[2]);

      const image = figma.createImage(raw);

      // Create a rectangle inside the board with the image as fill
      const rect = figma.createRectangle();
      rect.name = message.data.name?.replace(/\.[^.]+$/, '') || 'image';

      const boardW = "width" in target ? (target as FrameNode).width : 1080;
      const boardH = "height" in target ? (target as FrameNode).height : 1080;

      // Fill the board
      rect.resize(boardW, boardH);
      rect.x = 0;
      rect.y = 0;
      rect.fills = [{
        type: 'IMAGE',
        imageHash: image.hash,
        scaleMode: 'FILL',
      }];

      if ("appendChild" in target) {
        (target as FrameNode).appendChild(rect);
      }

      figma.ui.postMessage({ type: "fill-image-result", data: { success: true } });
    } catch (e: any) {
      figma.ui.postMessage({ type: "fill-image-result", data: { error: e.message || String(e) } });
    }
  }
  } catch (e: any) {
    console.error('[Ad Creator plugin error]', e.message, e.stack);
    figma.ui.postMessage({ type: 'plugin-error', data: { error: e.message } });
  }
};

// ══════════════════════════════════════════════
// EVENTS
// ══════════════════════════════════════════════

figma.on("selectionchange", () => {
  const selection = figma.currentPage.selection;
  if (selection && selection.length > 0) {
    const zones = getTextZones(selection[0]);
    figma.ui.postMessage({
      type: "selection-changed",
      data: { frameName: selection[0].name, zones },
    });
  } else {
    figma.ui.postMessage({ type: "selection-changed", data: null });
  }
});

// Figma doesn't have themechange — skipped
