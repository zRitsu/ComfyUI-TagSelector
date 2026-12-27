import { app } from "../../scripts/app.js";
import { api } from "../../scripts/api.js";
import {
  DEFAULT_TAB_NAME,
  buildGroupItemFromText,
  expandTagItems,
  findLastTopLevelDelimiter,
  formatGroupToken,
  formatTabbedTags,
  formatTagStates,
  hasBlankLineGroups,
  normalizeTagKey,
  parseTabbedTags,
  parseTagStates,
  preserveDisabledTagStates,
  resolveTagState,
  sanitizeGroupName,
  sanitizeTabName,
  stripTagToken,
} from "./tag_parser.js";
import {
  COLOR_FIELDS,
  DEFAULT_NEGATIVE_CLICK_MODIFIER,
  DEFAULT_TAB_DISPLAY_MODE,
  NEGATIVE_CLICK_MODIFIER_SETTING_ID,
  RANDOM_TAB_COLOR_SETTING_ID,
  TAB_DISPLAY_MODE_SETTING_ID,
  THEME_PRESETS,
  applyGlobalColor,
  applyNodeColors,
  applyTabColors,
  createColorSettingRenderer,
  getNegativeModifierLabel,
  isNegativeModifierPressed,
  nextTabDisplayMode,
  normalizeHexColor,
  normalizeNegativeClickModifier,
  normalizeTabDisplayMode,
  pickRandomTabColor,
  resolveEffectiveColors,
  resolveEffectiveTabDisplayMode,
  sanitizeNodeColors,
  sanitizeTabColorsList,
} from "./tag_theme.js";

const STYLESHEET_ID = "comfyui-tag-selector-styles";
const CSS_URL = new URL("./tag_selector.css?v=11", import.meta.url).href;
const MIN_WIDGET_HEIGHT = 160;
const DRAG_THRESHOLD_PX = 5;
const RESERVED_TAB_INPUT_NAMES = new Set([
  "clip",
  "tags",
  "separator",
  "preserve_groups",
  "deduplicate",
  "tab_output_mode",
  "auto_tab_inputs",
]);
const ADVANCED_WIDGET_NAMES = new Set([
  "separator",
  "preserve_groups",
  "deduplicate",
  "tab_output_mode",
  "auto_tab_inputs",
]);
const LEGACY_REMOVED_INPUT_NAMES = new Set(["prefix", "suffix"]);
let tabUidCounter = 0;

function nextTabId() {
  tabUidCounter += 1;
  return `ts-tab-${tabUidCounter}`;
}

function resolveGraphLinkForNode(node, linkId) {
  if (linkId == null) {
    return null;
  }
  const graph = node?.graph || app?.graph;
  const links = graph?.links;
  if (!links) {
    return null;
  }
  if (links instanceof Map) {
    return links.get(linkId) ?? null;
  }
  return links[linkId] ?? null;
}

function resolveGraphNodeByIdForNode(node, id) {
  const graph = node?.graph || app?.graph;
  if (!graph) {
    return null;
  }
  if (typeof graph.getNodeById === "function") {
    return graph.getNodeById(id) ?? null;
  }
  return graph._nodes?.find((item) => item?.id === id) ?? null;
}

function getWidgetInputElement(w) {
  if (!w) {
    return null;
  }
  const direct = w.inputEl;
  if (direct && (direct.tagName === "TEXTAREA" || direct.tagName === "INPUT")) {
    return direct;
  }
  const rootEl = w.element;
  if (rootEl && typeof rootEl.querySelector === "function") {
    return rootEl.querySelector("textarea, input[type='text'], input:not([type])");
  }
  return null;
}

function isEditableStringWidget(w) {
  if (!w || typeof w.value !== "string") {
    return false;
  }
  const wType = String(w.type ?? "").toLowerCase();
  if (wType === "text" || wType === "customtext" || wType === "string" || wType === "multiline") {
    return true;
  }
  return getWidgetInputElement(w) !== null;
}

function readTagSelectorStaticOutputShared(originNode, originSlot) {
  const cls = String(originNode?.comfyClass ?? originNode?.type ?? "");
  if (cls === "TagSelector" || cls === "TagSelectorCLIPTextEncode") {
    const tagsWidget = originNode.widgets?.find((w) => w?.name === "tags");
    if (!tagsWidget) {
      return null;
    }
    const rawTags = String(tagsWidget.value ?? "");
    const modeWidget = originNode.widgets?.find((w) => w?.name === "tab_output_mode");
    const preserveWidget = originNode.widgets?.find((w) => w?.name === "preserve_groups");
    const dedupeWidget = originNode.widgets?.find((w) => w?.name === "deduplicate");
    const preserve = Boolean(preserveWidget?.value);
    const dedupe = dedupeWidget ? Boolean(dedupeWidget.value) : false;
    const parsed = parseTabbedTags(rawTags, { preserveGroups: preserve, deduplicate: dedupe });
    const selectedTabs =
      modeWidget?.value === "active_tab"
        ? [parsed.tabs[parsed.activeIndex] ?? { items: [] }]
        : parsed.tabs;
    const items = selectedTabs.flatMap((t) => expandTagItems(t.items || []));
    const isClip = cls === "TagSelectorCLIPTextEncode";
    const activeSlot = isClip ? 1 : 0;
    const inactiveSlot = isClip ? 2 : 1;
    const rawSlot = isClip ? -1 : 2;
    const negativeSlot = isClip ? 4 : 3;

    if (originSlot === rawSlot) {
      return {
        text: formatTagStates(items, { includeInactive: true, preserveGroups: preserve }),
        widget: tagsWidget,
        node: originNode,
        writable: false,
      };
    }
    if (originSlot === inactiveSlot) {
      const inactive = items
        .filter((it) => resolveTagState(it) === "inactive")
        .map((it) => ({ ...it, active: true, state: "active" }));
      return {
        text: formatTagStates(inactive, { includeInactive: false, preserveGroups: preserve }),
        widget: tagsWidget,
        node: originNode,
        writable: false,
      };
    }
    if (originSlot === negativeSlot) {
      const negative = items
        .filter((it) => resolveTagState(it) === "negative")
        .map((it) => ({ ...it, active: true, state: "active" }));
      return {
        text: formatTagStates(negative, { includeInactive: false, preserveGroups: preserve }),
        widget: tagsWidget,
        node: originNode,
        writable: false,
      };
    }
    if (originSlot === activeSlot) {
      const active = items.filter((it) => resolveTagState(it) === "active");
      return {
        text: formatTagStates(active, { includeInactive: false, preserveGroups: preserve }),
        widget: tagsWidget,
        node: originNode,
        writable: false,
      };
    }
    return null;
  }

  return null;
}

function collectAncestorSubgraph(fullPrompt, rootNodeId) {
  const pruned = {};
  const queue = [String(rootNodeId)];
  const visited = new Set();

  while (queue.length > 0) {
    const curId = queue.pop();
    if (visited.has(curId)) {
      continue;
    }
    const def = fullPrompt?.[curId];
    if (!def || typeof def !== "object") {
      continue;
    }
    visited.add(curId);
    pruned[curId] = def;

    const inputs = def.inputs;
    if (!inputs || typeof inputs !== "object") {
      continue;
    }
    for (const val of Object.values(inputs)) {
      if (
        Array.isArray(val) &&
        val.length === 2 &&
        (typeof val[0] === "string" || typeof val[0] === "number") &&
        typeof val[1] === "number"
      ) {
        const depId = String(val[0]);
        if (!visited.has(depId)) {
          queue.push(depId);
        }
      }
    }
  }
  return pruned;
}

function resolveDirectOriginLink(node, initialLinkId) {
  let linkId = initialLinkId;
  const visited = new Set();
  let hops = 0;

  while (linkId != null && hops < 20) {
    hops += 1;
    if (visited.has(linkId)) {
      return null;
    }
    visited.add(linkId);

    const link = resolveGraphLinkForNode(node, linkId);
    if (!link) {
      return null;
    }
    const originNode = resolveGraphNodeByIdForNode(node, link.origin_id);
    if (!originNode) {
      return null;
    }
    const originCls = String(originNode.comfyClass ?? originNode.type ?? "");
    if (originCls === "Reroute") {
      linkId = originNode.inputs?.[0]?.link ?? null;
      continue;
    }
    return [String(link.origin_id), Number(link.origin_slot ?? 0)];
  }
  return null;
}

const PREFERRED_TEXT_WIDGET_NAMES = new Set(["text", "string", "value", "prompt"]);

function resolveStaticUpstreamTextForLink(node, initialLinkId) {
  let linkId = initialLinkId;
  const visited = new Set();
  let hops = 0;

  while (linkId != null && hops < 10) {
    hops += 1;
    if (visited.has(linkId)) {
      return null;
    }
    visited.add(linkId);

    const link = resolveGraphLinkForNode(node, linkId);
    if (!link) {
      return null;
    }
    const originNode = resolveGraphNodeByIdForNode(node, link.origin_id);
    if (!originNode) {
      return null;
    }
    const originCls = String(originNode.comfyClass ?? originNode.type ?? "");
    if (originCls === "Reroute") {
      linkId = originNode.inputs?.[0]?.link ?? null;
      continue;
    }

    const tagSelectorResult = readTagSelectorStaticOutputShared(originNode, Number(link.origin_slot ?? 0));
    if (tagSelectorResult !== null) {
      return tagSelectorResult;
    }

    if (originCls === "PrimitiveNode") {
      const strWidget = (originNode.widgets || []).find((w) => typeof w?.value === "string");
      if (strWidget) {
        return { text: String(strWidget.value ?? ""), widget: strWidget, node: originNode, writable: true };
      }
      return null;
    }

    const hasAnyConnectedInput = (originNode.inputs || []).some((inp) => inp?.link != null);
    if (!hasAnyConnectedInput) {
      const stringWidgets = (originNode.widgets || []).filter(isEditableStringWidget);
      if (stringWidgets.length === 1) {
        return { text: String(stringWidgets[0].value ?? ""), widget: stringWidgets[0], node: originNode, writable: true };
      }
      if (stringWidgets.length > 1) {
        const preferred = stringWidgets.filter((w) =>
          PREFERRED_TEXT_WIDGET_NAMES.has(String(w?.name ?? "").toLowerCase()),
        );
        if (preferred.length === 1) {
          return { text: String(preferred[0].value ?? ""), widget: preferred[0], node: originNode, writable: true };
        }
      }
    }

    return null;
  }

  return null;
}

function getSettingValue(id) {
  if (typeof app?.extensionManager?.setting?.get === "function") {
    try {
      return app.extensionManager.setting.get(id);
    } catch {
      // Fallback below
    }
  }
  return app?.ui?.settings?.getSettingValue?.(id);
}

function setSettingValue(id, value) {
  if (typeof app?.extensionManager?.setting?.set === "function") {
    try {
      const result = app.extensionManager.setting.set(id, value);
      if (result && typeof result.catch === "function") {
        result.catch(() => {});
      }
      return;
    } catch {
      // Fallback below
    }
  }
  app?.ui?.settings?.setSettingValue?.(id, value);
}

function getGlobalColors() {
  const out = {};
  for (const field of COLOR_FIELDS) {
    const val = normalizeHexColor(getSettingValue(field.settingId));
    out[field.key] = val ?? field.defaultValue;
  }
  return out;
}

function setGlobalColors(colors) {
  for (const field of COLOR_FIELDS) {
    const val = normalizeHexColor(colors?.[field.key]) ?? field.defaultValue;
    applyGlobalColor(field.key, val);
    setSettingValue(field.settingId, val);
  }
}

function getRandomTabColorEnabled() {
  return Boolean(getSettingValue(RANDOM_TAB_COLOR_SETTING_ID));
}

function setRandomTabColorEnabled(enabled) {
  setSettingValue(RANDOM_TAB_COLOR_SETTING_ID, Boolean(enabled));
}

const displayModeListeners = new Set();

function getGlobalTabDisplayMode() {
  return normalizeTabDisplayMode(getSettingValue(TAB_DISPLAY_MODE_SETTING_ID)) ?? DEFAULT_TAB_DISPLAY_MODE;
}

function notifyDisplayModeListeners() {
  for (const listener of displayModeListeners) {
    try {
      listener();
    } catch {
      // Ignore listener errors
    }
  }
}

const negativeModifierListeners = new Set();

function getNegativeClickModifier() {
  return (
    normalizeNegativeClickModifier(getSettingValue(NEGATIVE_CLICK_MODIFIER_SETTING_ID)) ??
    DEFAULT_NEGATIVE_CLICK_MODIFIER
  );
}

function notifyNegativeModifierListeners() {
  for (const listener of negativeModifierListeners) {
    try {
      listener();
    } catch {
      // Ignore listener errors
    }
  }
}

function createTabViewIcon(mode) {
  const svgNS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(svgNS, "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("width", "13");
  svg.setAttribute("height", "13");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.4");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");

  const add = (tag, attrs) => {
    const el = document.createElementNS(svgNS, tag);
    for (const [k, v] of Object.entries(attrs)) {
      el.setAttribute(k, String(v));
    }
    svg.appendChild(el);
  };

  if (mode === "combo") {
    // Compact dropdown / combo box icon
    add("rect", { x: 2, y: 4, width: 12, height: 8, rx: 1.6 });
    add("path", { d: "M4.5 8h4" });
    add("path", { d: "M10.2 7.2 11.4 8.6 12.6 7.2" });
  } else {
    // Scrollable tabs strip icon
    add("rect", { x: 1.8, y: 4.5, width: 4, height: 7, rx: 1 });
    add("rect", { x: 6.2, y: 4.5, width: 4, height: 7, rx: 1 });
    add("rect", { x: 10.6, y: 4.5, width: 3.6, height: 7, rx: 1 });
  }
  return svg;
}

function createChevronIcon() {
  const svgNS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(svgNS, "svg");
  svg.classList.add("ts-tab-combo-chevron");
  svg.setAttribute("viewBox", "0 0 12 12");
  svg.setAttribute("width", "11");
  svg.setAttribute("height", "11");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.6");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  const path = document.createElementNS(svgNS, "path");
  path.setAttribute("d", "M2.5 4.25 6 7.75 9.5 4.25");
  svg.appendChild(path);
  return svg;
}

function createPaletteIcon() {
  const svgNS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(svgNS, "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("width", "13");
  svg.setAttribute("height", "13");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("fill", "currentColor");
  const path = document.createElementNS(svgNS, "path");
  path.setAttribute(
    "d",
    "M8 1.5a6.5 6.5 0 0 0-6.5 6.5c0 2.9 2.2 4.5 4.2 4.5.9 0 1.4-.5 1.4-1.2 0-.4-.2-.8-.2-1.1 0-.6.5-1 1.1-1h1.5a3 3 0 0 0 3-3C12.5 3.3 10.6 1.5 8 1.5ZM4.5 7.5a1 1 0 1 1 0-2 1 1 0 0 1 0 2Zm2-2.5a1 1 0 1 1 0-2 1 1 0 0 1 0 2Zm3 0a1 1 0 1 1 0-2 1 1 0 0 1 0 2Zm1.8 2.5a1 1 0 1 1 0-2 1 1 0 0 1 0 2Z",
  );
  svg.appendChild(path);
  return svg;
}

function ensureStylesheet() {
  if (typeof document === "undefined") {
    return;
  }
  if (document.getElementById(STYLESHEET_ID)) {
    return;
  }
  const link = document.createElement("link");
  link.id = STYLESHEET_ID;
  link.rel = "stylesheet";
  link.href = CSS_URL;
  document.head.appendChild(link);
}

const STRINGS = {
  placeholderEmpty: "+ add tag…",
  placeholderMore: "+ tag…",
  rawPlaceholder: "Separate tags with commas; '~' = disabled, '!' = negative",
  toggleRawTitle: "Toggle between inline pills and raw text mode (✎)",
  customizeColorsTitle: "Customize font and tag switch colors",
  addTabLabel: "+",
  addTabTitle: "Add tag tab",
  removeTabTitle: (name) => `Delete tab '${name}'`,
  tabTooltip: (name) => `${name}\nClick: switch • Double-click or F2: rename • Drag or Alt+Arrows: reorder`,
  removeTagTitle: (tag) => `Remove '${tag}'`,
  activePillTitle: (tag, modLabel = "Ctrl") =>
    `Active tag: ${tag}\nClick: disable (~) • ${modLabel}+Click: negative (!) • Double-click: edit • Drag or Alt+Arrows: reorder`,
  inactivePillTitle: (tag, modLabel = "Ctrl") =>
    `Disabled tag (~${tag}): excluded from outputs\nClick: enable • ${modLabel}+Click: negative (!) • Double-click: edit • Drag or Alt+Arrows: reorder`,
  negativePillTitle: (tag, modLabel = "Ctrl") =>
    `Negative tag (!${tag}): sent to negative_tags\nClick: disable (~) • ${modLabel}+Click: positive • Double-click: edit • Drag or Alt+Arrows: reorder`,
  groupPillTitle: (label, activeSub, negSub, totalSub, state, modLabel = "Ctrl") => {
    const stateLabel = state === "negative" ? "negative" : state === "inactive" ? "off" : "on";
    const summary = negSub > 0 ? `${activeSub}/${totalSub}, ${negSub} neg` : `${activeSub}/${totalSub}`;
    return `Tag group (${stateLabel}): ${label} (${summary})\nClick: toggle group • ${modLabel}+Click: negative (!) • Click ⋯ or double-click: edit sub-tags • Drag or Alt+Arrows: reorder`;
  },
  groupMoreTitle: "Edit tags inside group (⋯)",
  countsSingle: (active, total, neg = 0) =>
    neg > 0 ? `${active}/${total} active · ${neg} neg` : `${active}/${total} active`,
  countsAllTabs: (curActive, curTotal, allActive, allTotal, curNeg = 0, allNeg = 0) => {
    if (curNeg > 0 || allNeg > 0) {
      return `${curActive}/${curTotal} (−${curNeg}) · ${allActive}/${allTotal} (−${allNeg}) all`;
    }
    return `${curActive}/${curTotal} · ${allActive}/${allTotal} all`;
  },
  countsActiveTabOnly: (curActive, curTotal, curNeg = 0) =>
    curNeg > 0 ? `${curActive}/${curTotal} (−${curNeg}) (tab only)` : `${curActive}/${curTotal} (tab only)`,
  btnEnableAll: "All",
  btnEnableAllTitle: "Enable all disabled tags in current tab",
  btnDisableAll: "None",
  btnDisableAllTitle: "Disable all active tags (~) in current tab",
  btnCopyActive: "Copy",
  btnCopyActiveTitle: "Copy active tags",
  btnPasteGroup: "Paste Grp",
  btnPasteGroupTitle: "Paste clipboard tags as a new tag group",
  btnClearAll: "Clear",
  btnClearAllTitle: "Clear tags in current tab",
  btnAutoSync: "⇄ Sync",
  btnAutoSyncOnTitle: (name, connected) =>
    `Auto-sync for '${name}': ON${connected ? " (connected)" : ""}\nClick to switch to Manual Fetch`,
  btnAutoSyncOffTitle: (name) =>
    `Auto-sync for '${name}': OFF (Manual Fetch)\nClick to enable Auto-sync`,
  btnAutoSyncNoInputTitle: "Enable 'Node text input' on this tab to use Auto-sync",
  btnDeleteTab: "Del Tab",
  btnDeleteTabTitle: (name) => `Delete current tab '${name}'`,
  btnDeleteTabDisabledTitle: "Cannot delete the only tab",
  menuEnableAll: "Enable all tags",
  menuDisableAll: "Disable all tags",
  menuRemoveInactive: "Remove disabled tags",
  menuRemoveNegative: "Remove negative tags",
  menuCopyActive: "Copy active tags",
  menuCopyNegative: "Copy negative tags",
  menuClearAll: "Clear current tab",
  menuNewTab: "New tab",
  menuNewGroup: "New tag group",
  menuPasteGroup: "Paste as tag group",
  menuConvertToGroup: "Convert to tag group",
  pillMenuSetNegative: "Move to negative prompt (!)",
  pillMenuSetPositive: "Move to positive (active)",
  groupMenuEdit: "Edit tags in group…",
  groupMenuSetNegative: "Set group as negative (!)",
  groupMenuSetPositive: "Set group as positive",
  groupMenuEnableAll: "Enable all in group",
  groupMenuDisableAll: "Disable all in group",
  groupMenuUngroup: "Ungroup to tags",
  groupMenuRemove: "Remove group",
  menuOutputAllTabs: "Output: All tabs (combined)",
  menuOutputActiveTab: "Output: Active tab only",
  menuAutoTabInputs: "Auto-add node input per tab",
  menuCustomizeColors: "Customize colors…",
  menuRawMode: "Raw text mode",
  tabMenuRename: "Rename tab",
  tabMenuDuplicate: "Duplicate tab",
  tabMenuLinkInput: "Node text input",
  tabMenuFetchInput: "Fetch from origin node",
  tabMenuAutoSyncInput: "Auto-sync with node input",
  menuFetchActiveTabInput: "Fetch current tab from origin",
  menuAutoSyncActiveTabInput: "Auto-sync current tab input",
  announcedFetchSuccess: (name) => `Fetched tags into ${name}`,
  announcedFetchError: (msg) => `Fetch failed: ${msg}`,
  announcedAutoFillUpstream: (nodeTitle, tabName) => `Filled ${nodeTitle} from ${tabName}`,
  syncConflictTitle: (tabName) => `Sync conflict — "${tabName}"`,
  syncConflictSubtitle: (nodeTitle) =>
    `Both this tab and "${nodeTitle}" already contain text. Choose how to sync them:`,
  syncConflictTabLabel: (tabName) => `Tag Selector (${tabName})`,
  syncConflictNodeLabel: (nodeTitle) => `Connected node (${nodeTitle})`,
  syncConflictEmpty: "(empty)",
  syncConflictBtnKeepTab: "Keep Tag Selector",
  syncConflictBtnKeepTabTitle: "Overwrite the connected node with this tab's tags",
  syncConflictBtnUseNode: "Use connected node",
  syncConflictBtnUseNodeTitle: "Overwrite this tab with the connected node's text",
  syncConflictBtnMerge: "Merge both",
  syncConflictBtnMergeTitle: "Combine both tag lists into this tab and the connected node",
  syncConflictBtnSeparate: "Keep separate",
  syncConflictBtnSeparateTitle: "Leave both unchanged and switch this tab to Manual Fetch",
  syncConflictClose: "Close",
  tabMenuColors: "Tab colors…",
  tabMenuRandomizeColor: "Randomize tab color",
  tabMenuEnableAll: "Enable all in tab",
  tabMenuDisableAll: "Disable all in tab",
  tabMenuMoveLeft: "Move left",
  tabMenuMoveRight: "Move right",
  tabMenuDelete: "Delete tab",
  tabViewButtonTitle: (mode) => {
    const label = mode === "combo" ? "Combo box" : "Tabs";
    const nextLabel = mode === "combo" ? "Tabs" : "Combo box";
    return `Tab display: ${label} (click to switch to ${nextLabel})`;
  },
  tabPrevTitle: "Previous tab",
  tabNextTitle: "Next tab",
  tabComboTitle: (name, idx, total) => `${name} (${idx}/${total})\nClick: choose tab • Double-click or F2: rename • Wheel or ←/→: switch • Alt+Arrows: reorder`,
  tabPickerLabel: "Switch tab",
  tabPickerSearchPlaceholder: "Filter tabs…",
  tabPickerEmpty: "No matching tabs",
  tabPickerCount: (n) => `${n} ${n === 1 ? "tab" : "tabs"}`,
  tabPickerNewTab: "+ New tab",
  menuTabViewTabs: "Tab view: Tabs",
  menuTabViewCombo: "Tab view: Combo box",
  announcedMove: (tag, pos, total) => `Moved ${tag} to position ${pos} of ${total}`,
  announcedTabMove: (name, pos, total) => `Moved tab ${name} to position ${pos} of ${total}`,
  announcedCancel: "Reorder cancelled",
};

function getStrings() {
  return STRINGS;
}

function measureTextWidth(text, referenceEl) {
  if (typeof document === "undefined") {
    return String(text || "").length * 7;
  }
  const canvas = measureTextWidth._canvas || (measureTextWidth._canvas = document.createElement("canvas"));
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    return String(text || "").length * 7;
  }
  const style = referenceEl ? window.getComputedStyle(referenceEl) : null;
  const font = style
    ? `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
    : "11px system-ui, sans-serif";
  ctx.font = font;
  return ctx.measureText(String(text || "")).width;
}

function prefersReducedMotion() {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function moveNodeBefore(container, node, referenceNode) {
  if (typeof container.moveBefore === "function") {
    container.moveBefore(node, referenceNode ?? null);
  } else if (referenceNode) {
    referenceNode.before(node);
  } else {
    container.append(node);
  }
}

function attachWheelZoomHandler(targetEl) {
  if (!targetEl) {
    return;
  }
  targetEl.addEventListener(
    "wheel",
    (event) => {
      if (event.ctrlKey) {
        app?.canvas?.processMouseWheel?.(event);
        return;
      }
      const canScroll = targetEl.scrollHeight > targetEl.clientHeight + 1;
      if (canScroll) {
        const atTop = targetEl.scrollTop <= 0 && event.deltaY < 0;
        const atBottom =
          targetEl.scrollTop + targetEl.clientHeight >= targetEl.scrollHeight - 1 && event.deltaY > 0;
        if (!atTop && !atBottom) {
          event.stopPropagation();
          return;
        }
      }
      app?.canvas?.processMouseWheel?.(event);
    },
    { passive: true },
  );
}

function mountContextMenu(clientX, clientY, entries, onCloseCallback) {
  const menu = document.createElement("div");
  menu.className = "ts-context-menu";
  menu.setAttribute("role", "menu");

  let closed = false;
  let onOutside = null;
  let onEscape = null;

  const cleanup = () => {
    if (closed) {
      return;
    }
    closed = true;
    window.removeEventListener("pointerdown", onOutside, true);
    window.removeEventListener("keydown", onEscape, true);
    menu.remove();
    onCloseCallback?.();
  };

  for (const entry of entries) {
    if (entry.separator) {
      const sep = document.createElement("div");
      sep.className = "ts-context-menu-sep";
      menu.appendChild(sep);
      continue;
    }
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "ts-context-menu-item";
    btn.setAttribute("role", "menuitem");
    btn.disabled = Boolean(entry.disabled);

    const textSpan = document.createElement("span");
    textSpan.textContent = entry.label;
    btn.appendChild(textSpan);

    if (entry.checked !== undefined && entry.checked !== null) {
      const mark = document.createElement("span");
      mark.textContent = entry.checked ? "✓" : "";
      btn.appendChild(mark);
    }

    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      cleanup();
      entry.onClick?.();
    });
    menu.appendChild(btn);
  }

  document.body.appendChild(menu);

  const rect = menu.getBoundingClientRect();
  const maxX = Math.max(8, window.innerWidth - rect.width - 8);
  const maxY = Math.max(8, window.innerHeight - rect.height - 8);
  menu.style.left = `${Math.min(clientX, maxX)}px`;
  menu.style.top = `${Math.min(clientY, maxY)}px`;

  onOutside = (evt) => {
    if (!menu.contains(evt.target)) {
      cleanup();
    }
  };
  onEscape = (evt) => {
    if (evt.key === "Escape") {
      cleanup();
    }
  };

  window.addEventListener("pointerdown", onOutside, true);
  window.addEventListener("keydown", onEscape, true);

  return cleanup;
}

function forwardMiddleMouseToCanvas(container) {
  if (!container) {
    return;
  }
  container.addEventListener("pointerdown", (event) => {
    if (event.button === 1) {
      app?.canvas?.processMouseDown?.(event);
    }
  });
  container.addEventListener("pointermove", (event) => {
    if ((event.buttons & 4) === 4) {
      app?.canvas?.processMouseMove?.(event);
    }
  });
  container.addEventListener("pointerup", (event) => {
    if (event.button === 1) {
      app?.canvas?.processMouseUp?.(event);
    }
  });
}

function createColorButton(title) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "ts-color-btn";
  btn.title = title;
  btn.setAttribute("aria-label", title);
  btn.setAttribute("aria-haspopup", "dialog");
  btn.setAttribute("aria-expanded", "false");
  btn.appendChild(createPaletteIcon());
  btn.addEventListener("pointerdown", (e) => e.stopPropagation());
  btn.addEventListener("keydown", (e) => e.stopPropagation());
  btn.addEventListener("keyup", (e) => e.stopPropagation());
  return btn;
}

function createToolbarButton(label, title, extraClass = "") {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = extraClass ? `ts-toolbar-btn ${extraClass}` : "ts-toolbar-btn";
  btn.textContent = label;
  btn.title = title;
  btn.setAttribute("aria-label", title);
  btn.addEventListener("pointerdown", (e) => e.stopPropagation());
  btn.addEventListener("keydown", (e) => e.stopPropagation());
  btn.addEventListener("keyup", (e) => e.stopPropagation());
  return btn;
}

function createTagSelectorWidget(node, inputName, inputData) {
  ensureStylesheet();
  const strings = getStrings();

  const root = document.createElement("div");
  root.className = "ts-widget-root";
  root.dataset.captureWheel = "true";
  root.style.setProperty("--comfy-widget-min-height", `${MIN_WIDGET_HEIGHT}px`);

  const headerBar = document.createElement("div");
  headerBar.className = "ts-header-bar";

  const tablistWrap = document.createElement("div");
  tablistWrap.className = "ts-tablist-wrap";

  const tablist = document.createElement("div");
  tablist.className = "ts-tablist";
  tablist.setAttribute("role", "tablist");
  tablist.setAttribute("aria-label", "Tag tabs");

  const btnAddTab = document.createElement("button");
  btnAddTab.type = "button";
  btnAddTab.className = "ts-tab-add";
  btnAddTab.textContent = strings.addTabLabel;
  btnAddTab.title = strings.addTabTitle;
  btnAddTab.setAttribute("aria-label", strings.addTabTitle);
  btnAddTab.addEventListener("pointerdown", (e) => e.stopPropagation());
  btnAddTab.addEventListener("keydown", (e) => e.stopPropagation());
  btnAddTab.addEventListener("keyup", (e) => e.stopPropagation());

  tablistWrap.appendChild(tablist);
  tablistWrap.appendChild(btnAddTab);

  const headerActions = document.createElement("div");
  headerActions.className = "ts-header-actions";

  const btnTabView = document.createElement("button");
  btnTabView.type = "button";
  btnTabView.className = "ts-tab-view-btn";
  btnTabView.title = strings.tabViewButtonTitle(DEFAULT_TAB_DISPLAY_MODE);
  btnTabView.setAttribute("aria-label", btnTabView.title);
  btnTabView.appendChild(createTabViewIcon(DEFAULT_TAB_DISPLAY_MODE));
  btnTabView.addEventListener("pointerdown", (e) => e.stopPropagation());
  btnTabView.addEventListener("keydown", (e) => e.stopPropagation());
  btnTabView.addEventListener("keyup", (e) => e.stopPropagation());

  const btnColors = createColorButton(strings.customizeColorsTitle);

  const modeToggle = document.createElement("button");
  modeToggle.type = "button";
  modeToggle.className = "ts-mode-toggle";
  modeToggle.textContent = "✎";
  modeToggle.title = strings.toggleRawTitle;
  modeToggle.setAttribute("aria-label", strings.toggleRawTitle);
  modeToggle.setAttribute("aria-pressed", "false");
  modeToggle.addEventListener("pointerdown", (e) => e.stopPropagation());
  modeToggle.addEventListener("keydown", (e) => e.stopPropagation());
  modeToggle.addEventListener("keyup", (e) => e.stopPropagation());

  headerActions.appendChild(btnTabView);
  headerActions.appendChild(btnColors);
  headerActions.appendChild(modeToggle);

  headerBar.appendChild(tablistWrap);
  headerBar.appendChild(headerActions);

  const mainRow = document.createElement("div");
  mainRow.className = "ts-main-row";

  const scrollArea = document.createElement("div");
  scrollArea.className = "ts-scroll-area";
  scrollArea.setAttribute("role", "tabpanel");

  const chipsContainer = document.createElement("div");
  chipsContainer.className = "ts-chips-container";
  chipsContainer.setAttribute("role", "list");

  const dropIndicator = document.createElement("div");
  dropIndicator.className = "ts-drop-indicator";
  chipsContainer.appendChild(dropIndicator);

  const quickInput = document.createElement("input");
  quickInput.type = "text";
  quickInput.className = "ts-quick-input";
  quickInput.spellcheck = false;
  quickInput.autocomplete = "off";
  quickInput.placeholder = strings.placeholderEmpty;
  chipsContainer.appendChild(quickInput);

  scrollArea.appendChild(chipsContainer);

  const rawEdit = document.createElement("textarea");
  rawEdit.className = "ts-raw-edit";
  rawEdit.spellcheck = false;
  rawEdit.placeholder = strings.rawPlaceholder;

  mainRow.appendChild(scrollArea);
  mainRow.appendChild(rawEdit);

  const footer = document.createElement("div");
  footer.className = "ts-footer";

  const countsLabel = document.createElement("span");
  countsLabel.className = "ts-footer-counts";

  const footerActions = document.createElement("div");
  footerActions.className = "ts-footer-actions";

  const btnEnableAll = createToolbarButton(strings.btnEnableAll, strings.btnEnableAllTitle);
  const btnDisableAll = createToolbarButton(strings.btnDisableAll, strings.btnDisableAllTitle);
  const btnCopyActive = createToolbarButton(strings.btnCopyActive, strings.btnCopyActiveTitle);
  const btnPasteGroup = createToolbarButton(strings.btnPasteGroup, strings.btnPasteGroupTitle);
  const btnClearAll = createToolbarButton(
    strings.btnClearAll,
    strings.btnClearAllTitle,
    "ts-toolbar-btn--danger",
  );
  const footerSep = document.createElement("span");
  footerSep.className = "ts-footer-sep";
  footerSep.setAttribute("aria-hidden", "true");
  const btnAutoSync = createToolbarButton(
    strings.btnAutoSync,
    strings.btnAutoSyncOnTitle(DEFAULT_TAB_NAME, false),
    "ts-toolbar-btn--sync",
  );
  btnAutoSync.setAttribute("aria-pressed", "true");
  const btnDeleteTab = createToolbarButton(
    strings.btnDeleteTab,
    strings.btnDeleteTabDisabledTitle,
    "ts-toolbar-btn--danger",
  );

  footerActions.appendChild(btnEnableAll);
  footerActions.appendChild(btnDisableAll);
  footerActions.appendChild(btnCopyActive);
  footerActions.appendChild(btnPasteGroup);
  footerActions.appendChild(btnClearAll);
  footerActions.appendChild(footerSep);
  footerActions.appendChild(btnAutoSync);
  footerActions.appendChild(btnDeleteTab);

  footer.appendChild(countsLabel);
  footer.appendChild(footerActions);

  const liveRegion = document.createElement("div");
  liveRegion.className = "ts-sr-only";
  liveRegion.setAttribute("aria-live", "polite");

  root.appendChild(headerBar);
  root.appendChild(mainRow);
  root.appendChild(footer);
  root.appendChild(liveRegion);

  let rawMode = false;
  let tabs = [{ id: nextTabId(), name: DEFAULT_TAB_NAME, items: [], colors: null, inputName: null, autoSync: true, fetchState: "idle", fetchError: null }];
  let selectedTabIndex = 0;
  let tabElements = [];
  let pills = []; // Array<{ el, labelEl, editEl, removeBtn, tag, active, group, editing }>
  let syncing = false;
  let syncingFromUpstream = false;
  let writingBackToUpstream = false;
  let lastSerialized = "";
  let activeMenu = null;
  let activeDrag = null;
  let activeTabDrag = null;
  let liveTimer = null;
  let copyFeedbackTimer = null;
  let pasteFeedbackTimer = null;
  let tabOverflowObserver = null;
  let colorPopoverCleanup = null;
  let groupPopoverCleanup = null;
  let tabPickerCleanup = null;
  let activeConflictDialog = null;
  let nodeConfiguring = false;
  let reconcileRafId = null;
  let conflictDialogUidCounter = 0;
  let tabWheelLockUntil = 0;
  let fetchUidCounter = 0;
  const fetchFeedbackTimers = new Map();
  const activeFetchCleanups = new Set();
  const reconciledLinkIds = new Map();
  const pendingReconcileTabIds = new Set();
  const tabInputWatchers = new Map(); // tab.id -> { tab, widget, el, readCurrentText, lastObservedText, cleanup }
  let tabInputPollTimer = null;

  const getAutoTabInputsWidget = () =>
    node?.widgets?.find((item) => item?.name === "auto_tab_inputs") ?? null;

  const getAutoTabInputsEnabled = () => {
    const w = getAutoTabInputsWidget();
    if (w) {
      return Boolean(w.value);
    }
    if (typeof node?.properties?.ts_tab_inputs_enabled === "boolean") {
      return node.properties.ts_tab_inputs_enabled;
    }
    return true;
  };

  const ensureTabInputPollTimer = () => {
    if (tabInputWatchers.size === 0) {
      if (tabInputPollTimer !== null) {
        clearInterval(tabInputPollTimer);
        tabInputPollTimer = null;
      }
      return;
    }
    if (tabInputPollTimer !== null) {
      return;
    }
    tabInputPollTimer = setInterval(() => {
      if (writingBackToUpstream || syncing) {
        return;
      }
      for (const entry of tabInputWatchers.values()) {
        const currentText = entry.readCurrentText();
        if (currentText !== entry.lastObservedText) {
          entry.lastObservedText = currentText;
          applyIncomingTextToTab(entry.tab, currentText);
        }
      }
    }, 250);
  };

  const makeUniqueTabInputName = (rawName, ownerTabId = null) => {
    const base = sanitizeTabName(rawName, DEFAULT_TAB_NAME);
    const takenLower = new Set();
    for (const t of tabs) {
      if (t.id !== ownerTabId && t.inputName) {
        takenLower.add(t.inputName.toLowerCase());
      }
    }
    for (const inp of node?.inputs || []) {
      if (!inp?._tsIsTabInput && inp?.name) {
        takenLower.add(String(inp.name).toLowerCase());
      }
    }
    // Keep case-sensitive check against reserved backend input names so "Tags" stays "Tags",
    // while an exact lowercase collision like "tags" becomes "tags_tab".
    let candidate = base;
    if (RESERVED_TAB_INPUT_NAMES.has(candidate)) {
      candidate = `${base}_tab`;
    } else if (takenLower.has(candidate.toLowerCase())) {
      // Allow casing-only match with a reserved name if no other tab/non-reserved input owns it
      const collidesWithOtherTabOrCustomInput = (() => {
        for (const t of tabs) {
          if (t.id !== ownerTabId && t.inputName && t.inputName.toLowerCase() === candidate.toLowerCase()) {
            return true;
          }
        }
        for (const inp of node?.inputs || []) {
          if (
            !inp?._tsIsTabInput &&
            inp?.name &&
            !RESERVED_TAB_INPUT_NAMES.has(String(inp.name)) &&
            String(inp.name).toLowerCase() === candidate.toLowerCase()
          ) {
            return true;
          }
        }
        return false;
      })();
      if (collidesWithOtherTabOrCustomInput) {
        candidate = `${base}_2`;
      }
    }
    let suffix = candidate.endsWith("_tab") ? 2 : 3;
    const isTaken = (name) => {
      if (RESERVED_TAB_INPUT_NAMES.has(name)) {
        return true;
      }
      const low = name.toLowerCase();
      for (const t of tabs) {
        if (t.id !== ownerTabId && t.inputName && t.inputName.toLowerCase() === low) {
          return true;
        }
      }
      for (const inp of node?.inputs || []) {
        if (
          !inp?._tsIsTabInput &&
          inp?.name &&
          !RESERVED_TAB_INPUT_NAMES.has(String(inp.name)) &&
          String(inp.name).toLowerCase() === low
        ) {
          return true;
        }
      }
      return false;
    };
    const rootCandidate = RESERVED_TAB_INPUT_NAMES.has(base) ? `${base}_tab` : base;
    while (isTaken(candidate)) {
      candidate = `${rootCandidate}_${suffix}`;
      suffix += 1;
    }
    return candidate;
  };

  const findNodeInputIndexForTab = (tab) => {
    if (!node?.inputs || !tab) {
      return -1;
    }
    const byId = node.inputs.findIndex((inp) => inp && inp._tsTabId === tab.id);
    if (byId !== -1) {
      return byId;
    }
    if (tab.inputName) {
      const byName = node.inputs.findIndex(
        (inp) => inp && !RESERVED_TAB_INPUT_NAMES.has(String(inp.name ?? "")) && inp.name === tab.inputName,
      );
      if (byName !== -1) {
        node.inputs[byName]._tsTabId = tab.id;
        node.inputs[byName]._tsIsTabInput = true;
        return byName;
      }
    }
    return -1;
  };

  const findNodeInputForTab = (tab) => {
    const idx = findNodeInputIndexForTab(tab);
    return idx === -1 ? null : node.inputs[idx];
  };

  const isTabInputConnected = (tab) => {
    const inp = findNodeInputForTab(tab);
    return inp?.link != null;
  };

  const syncTabInputsToProperties = () => {
    if (!node) {
      return;
    }
    const list = tabs.map((tab) =>
      tab.inputName
        ? { name: tab.inputName, autoSync: Boolean(tab.autoSync), manualOnly: !tab.autoSync }
        : null,
    );
    const hasAny = list.some((entry) => entry !== null);
    const hasEnabledFlag = typeof node?.properties?.ts_tab_inputs_enabled === "boolean";
    if (!node.properties || typeof node.properties !== "object") {
      if (!hasAny && !hasEnabledFlag) {
        return;
      }
      node.properties = {};
    }
    if (hasAny) {
      node.properties.ts_tab_inputs = list;
    } else {
      delete node.properties.ts_tab_inputs;
    }
  };

  const clearTabInputWatcher = (tabId) => {
    const entry = tabInputWatchers.get(tabId);
    if (entry) {
      entry.cleanup?.();
      tabInputWatchers.delete(tabId);
    }
    ensureTabInputPollTimer();
  };

  const clearAllTabInputWatchers = () => {
    for (const tabId of Array.from(tabInputWatchers.keys())) {
      const entry = tabInputWatchers.get(tabId);
      entry?.cleanup?.();
      tabInputWatchers.delete(tabId);
    }
    ensureTabInputPollTimer();
  };

  const applyIncomingTextToTab = (
    tab,
    incomingText,
    { preserveDisabled = false, manualFetch = false } = {},
  ) => {
    if (!tab) {
      return;
    }
    if (!manualFetch && !tab.autoSync) {
      return;
    }
    const tabIdx = tabs.indexOf(tab);
    if (tabIdx === -1) {
      return;
    }

    const text = String(incomingText ?? "");
    const preserveGroups = isPreserveGroupsEnabled() || hasBlankLineGroups(text);
    const dedupe = getDeduplicateEnabled();
    let parsedItems = parseTagStates(text, { preserveGroups, deduplicate: dedupe });
    if (preserveDisabled) {
      const previousItems = tabIdx === selectedTabIndex ? getLiveActiveTabItems() : tab.items;
      parsedItems = preserveDisabledTagStates(parsedItems, previousItems);
    }
    tab.items = parsedItems;

    const prevSyncing = syncingFromUpstream;
    syncingFromUpstream = true;
    try {
      if (tabIdx === selectedTabIndex) {
        quickInput.value = "";
        const activeEl = typeof document !== "undefined" ? document.activeElement : null;
        const isEditingPill = activeEl && chipsContainer.contains(activeEl) && activeEl !== quickInput;
        if (!isEditingPill) {
          loadTabIntoUI(selectedTabIndex);
        }
      }
      renderTabBar();
      notifyValueChange({ fromUpstream: true });
    } finally {
      syncingFromUpstream = prevSyncing;
    }
  };

  const syncUpstreamWatcherForTab = (tab, { pullInitial = false } = {}) => {
    if (!tab) {
      return;
    }
    if (!tab.autoSync) {
      clearTabInputWatcher(tab.id);
      return;
    }
    const inp = findNodeInputForTab(tab);
    if (!inp || inp.link == null) {
      clearTabInputWatcher(tab.id);
      return;
    }
    const upstream = resolveStaticUpstreamTextForLink(node, inp.link);
    if (!upstream || !upstream.widget) {
      clearTabInputWatcher(tab.id);
      return;
    }
    const existing = tabInputWatchers.get(tab.id);
    const el = getWidgetInputElement(upstream.widget);
    const readCurrentText = () => {
      if (!upstream.writable) {
        const latestInp = findNodeInputForTab(tab);
        if (latestInp?.link != null) {
          const resolved = resolveStaticUpstreamTextForLink(node, latestInp.link);
          if (resolved) {
            return String(resolved.text ?? "");
          }
        }
      }
      if (el && "value" in el) {
        return String(el.value ?? "");
      }
      return String(upstream.widget.value ?? "");
    };

    if (existing && existing.widget === upstream.widget && existing.el === el) {
      if (pullInitial) {
        const latest = readCurrentText();
        existing.lastObservedText = latest;
        applyIncomingTextToTab(tab, latest);
      }
      return;
    }
    clearTabInputWatcher(tab.id);

    const targetWidget = upstream.widget;
    const cleanups = [];
    const entry = {
      tab,
      widget: targetWidget,
      el,
      readCurrentText,
      lastObservedText: readCurrentText(),
      cleanup: () => {
        for (const fn of cleanups) {
          fn();
        }
      },
    };

    const onUpstreamChanged = () => {
      if (writingBackToUpstream) {
        return;
      }
      const nextText = entry.readCurrentText();
      if (nextText === entry.lastObservedText) {
        return;
      }
      entry.lastObservedText = nextText;
      applyIncomingTextToTab(tab, nextText);
    };

    const origCb = typeof targetWidget.callback === "function" ? targetWidget.callback : null;
    const wrappedCb = function (val, ...rest) {
      const res = origCb ? origCb.call(this, val, ...rest) : undefined;
      onUpstreamChanged();
      return res;
    };
    targetWidget.callback = wrappedCb;
    cleanups.push(() => {
      if (targetWidget.callback === wrappedCb) {
        targetWidget.callback = origCb;
      }
    });

    if (el && typeof el.addEventListener === "function") {
      const onDomChange = () => onUpstreamChanged();
      el.addEventListener("input", onDomChange);
      el.addEventListener("change", onDomChange);
      cleanups.push(() => {
        el.removeEventListener("input", onDomChange);
        el.removeEventListener("change", onDomChange);
      });
    }

    tabInputWatchers.set(tab.id, entry);
    ensureTabInputPollTimer();

    if (pullInitial) {
      applyIncomingTextToTab(tab, entry.lastObservedText);
    }
  };

  const syncAllTabInputWatchers = ({ pullInitial = false } = {}) => {
    const validIds = new Set(tabs.map((t) => t.id));
    for (const tabId of Array.from(tabInputWatchers.keys())) {
      if (!validIds.has(tabId)) {
        clearTabInputWatcher(tabId);
      }
    }
    for (const tab of tabs) {
      syncUpstreamWatcherForTab(tab, { pullInitial });
    }
  };

  const writeTabBackToUpstream = (tab) => {
    if (!tab || !tab.autoSync || syncing || syncingFromUpstream || writingBackToUpstream) {
      return;
    }
    const inp = findNodeInputForTab(tab);
    if (!inp || inp.link == null) {
      return;
    }
    const upstream = resolveStaticUpstreamTextForLink(node, inp.link);
    if (!upstream || !upstream.writable || !upstream.widget) {
      return;
    }
    const items = tabs[selectedTabIndex] === tab ? getLiveActiveTabItems() : tab.items;
    const preserveGroups =
      isPreserveGroupsEnabled() || items.some((it) => (Number(it.group) || 0) > 0);
    const formatted = formatTagStates(items, {
      includeInactive: true,
      separator: ", ",
      preserveGroups,
    });
    const targetWidget = upstream.widget;
    const el = getWidgetInputElement(targetWidget);
    const watcherEntry = tabInputWatchers.get(tab.id);
    const currentValue = el && "value" in el ? String(el.value ?? "") : String(targetWidget.value ?? "");
    if (currentValue === formatted && String(targetWidget.value ?? "") === formatted) {
      if (watcherEntry) {
        watcherEntry.lastObservedText = formatted;
      }
      return;
    }
    writingBackToUpstream = true;
    try {
      if (watcherEntry) {
        watcherEntry.lastObservedText = formatted;
      }
      targetWidget.value = formatted;
      if (el && "value" in el && el.value !== formatted) {
        el.value = formatted;
        if (typeof Event === "function" && typeof el.dispatchEvent === "function") {
          el.dispatchEvent(new Event("input", { bubbles: true }));
          el.dispatchEvent(new Event("change", { bubbles: true }));
        }
      }
      if (typeof targetWidget.callback === "function") {
        targetWidget.callback(formatted, app?.canvas, upstream.node);
      }
      if (watcherEntry) {
        watcherEntry.lastObservedText = formatted;
      }
      upstream.node?.setDirtyCanvas?.(true, true);
      node?.graph?.setDirtyCanvas?.(true, false);
    } finally {
      writingBackToUpstream = false;
    }
  };

  const ensureTabNodeInput = (tab) => {
    if (!node || !tab || typeof node.addInput !== "function") {
      return null;
    }
    const desired = makeUniqueTabInputName(tab.name, tab.id);
    const existing = findNodeInputForTab(tab);
    if (existing) {
      existing.name = desired;
      existing.label = desired;
      existing.type = "STRING";
      existing._tsTabId = tab.id;
      existing._tsIsTabInput = true;
      tab.inputName = desired;
      syncTabInputsToProperties();
      node?.setDirtyCanvas?.(true, true);
      node?.graph?.setDirtyCanvas?.(true, true);
      return existing;
    }
    node.addInput(desired, "STRING");
    const created = node.inputs?.[node.inputs.length - 1] ?? null;
    if (created) {
      created._tsTabId = tab.id;
      created._tsIsTabInput = true;
      created.label = desired;
      tab.inputName = desired;
    }
    syncTabInputsToProperties();
    if (typeof node.computeSize === "function" && typeof node.setSize === "function" && Array.isArray(node.size)) {
      const minSize = node.computeSize();
      const nextW = Math.max(Number(node.size[0]) || 0, Number(minSize?.[0]) || 0);
      const nextH = Math.max(Number(node.size[1]) || 0, Number(minSize?.[1]) || 0);
      node.setSize([nextW, nextH]);
    }
    node?.setDirtyCanvas?.(true, true);
    node?.graph?.setDirtyCanvas?.(true, true);
    return created;
  };

  const removeTabNodeInput = (tab) => {
    if (!node || !tab) {
      return;
    }
    clearTabInputWatcher(tab.id);
    const idx = findNodeInputIndexForTab(tab);
    if (idx !== -1 && typeof node.removeInput === "function") {
      node.removeInput(idx);
    }
    tab.inputName = null;
    tab.autoSync = true;
    tab.fetchState = "idle";
    tab.fetchError = null;
    reconciledLinkIds.delete(tab.id);
    pendingReconcileTabIds.delete(tab.id);
    syncTabInputsToProperties();
    node?.setDirtyCanvas?.(true, true);
  };

  const hydrateTabInputsFromProperties = () => {
    const saved = Array.isArray(node?.properties?.ts_tab_inputs)
      ? node.properties.ts_tab_inputs
      : [];
    tabs.forEach((tab, idx) => {
      const entry = saved[idx];
      if (entry && typeof entry.name === "string" && entry.name.trim()) {
        tab.inputName = entry.name.trim();
        if (entry.manualOnly === true || entry.locked === true) {
          tab.autoSync = false;
        }
        findNodeInputForTab(tab);
      } else if (tab.inputName) {
        findNodeInputForTab(tab);
      }
    });
  };

  const removeLegacyInputs = () => {
    if (!node?.inputs || typeof node.removeInput !== "function") {
      return;
    }
    let removed = false;
    for (let i = node.inputs.length - 1; i >= 0; i -= 1) {
      const inp = node.inputs[i];
      if (!inp || !LEGACY_REMOVED_INPUT_NAMES.has(String(inp.name ?? ""))) {
        continue;
      }
      if (inp._tsIsTabInput || inp._tsTabId || tabs.some((t) => t.inputName === inp.name)) {
        continue;
      }
      node.removeInput(i);
      removed = true;
    }
    if (removed) {
      node?.setDirtyCanvas?.(true, true);
      node?.graph?.setDirtyCanvas?.(true, true);
    }
  };

  const setTabFetchFeedback = (tab, state, { error = null, resetMs = 0 } = {}) => {
    if (!tab) {
      return;
    }
    const prevTimer = fetchFeedbackTimers.get(tab.id);
    if (prevTimer) {
      clearTimeout(prevTimer);
      fetchFeedbackTimers.delete(tab.id);
    }
    tab.fetchState = state;
    tab.fetchError = error;
    renderTabBar();
    if (resetMs > 0) {
      const timer = setTimeout(() => {
        fetchFeedbackTimers.delete(tab.id);
        tab.fetchState = "idle";
        tab.fetchError = null;
        renderTabBar();
      }, resetMs);
      fetchFeedbackTimers.set(tab.id, timer);
    }
  };

  const isGraphConfiguring = () =>
    Boolean(app?.configuringGraph || node?.graph?._configuring || nodeConfiguring);

  const snapshotKnownTabLinks = () => {
    for (const tab of tabs) {
      const inp = findNodeInputForTab(tab);
      if (inp?.link != null) {
        reconciledLinkIds.set(tab.id, inp.link);
      } else {
        reconciledLinkIds.delete(tab.id);
      }
    }
  };

  const formatTabTextForUpstream = (tab) => {
    const items = tabs[selectedTabIndex] === tab ? getLiveActiveTabItems() : tab.items;
    const preserveGroups =
      isPreserveGroupsEnabled() || items.some((it) => (Number(it.group) || 0) > 0);
    return formatTagStates(items, {
      includeInactive: true,
      separator: ", ",
      preserveGroups,
    });
  };

  const readUpstreamText = (upstream) => {
    if (!upstream) {
      return "";
    }
    if (!upstream.writable) {
      return String(upstream.text ?? "");
    }
    const el = getWidgetInputElement(upstream.widget);
    if (el && "value" in el) {
      return String(el.value ?? "");
    }
    return String(upstream.widget?.value ?? "");
  };

  const getOriginNodeTitle = (originNode) =>
    String(originNode?.title || originNode?.comfyClass || originNode?.type || "Connected node");

  const closeActiveConflictDialog = () => {
    if (activeConflictDialog) {
      const dlg = activeConflictDialog;
      activeConflictDialog = null;
      if (dlg.open && typeof dlg.close === "function") {
        dlg.close("cancel");
      } else {
        dlg.remove();
      }
    }
  };

  const openSyncConflictDialog = ({ tabName, originTitle, tabText, upstreamText, writable }) =>
    new Promise((resolve) => {
      if (typeof document === "undefined" || typeof document.createElement !== "function") {
        resolve("manual");
        return;
      }
      closeActiveConflictDialog();

      conflictDialogUidCounter += 1;
      const titleId = `ts-sync-dialog-title-${conflictDialogUidCounter}`;

      const dialog = document.createElement("dialog");
      dialog.className = "ts-sync-dialog";
      dialog.setAttribute("closedby", "any");
      dialog.setAttribute("aria-labelledby", titleId);

      const form = document.createElement("form");
      form.method = "dialog";
      form.className = "ts-sync-dialog-form";

      const header = document.createElement("div");
      header.className = "ts-sync-dialog-header";

      const title = document.createElement("h1");
      title.id = titleId;
      title.className = "ts-sync-dialog-title";
      title.textContent = strings.syncConflictTitle(tabName);

      const closeBtn = document.createElement("button");
      closeBtn.type = "submit";
      closeBtn.value = "cancel";
      closeBtn.className = "ts-sync-dialog-close";
      closeBtn.setAttribute("aria-label", strings.syncConflictClose);
      closeBtn.textContent = "×";

      header.appendChild(title);
      header.appendChild(closeBtn);
      form.appendChild(header);

      const subtitle = document.createElement("p");
      subtitle.className = "ts-sync-dialog-subtitle";
      subtitle.textContent = strings.syncConflictSubtitle(originTitle);
      form.appendChild(subtitle);

      const previews = document.createElement("div");
      previews.className = "ts-sync-dialog-previews";

      const makePreviewCard = (labelText, rawText) => {
        const card = document.createElement("div");
        card.className = "ts-sync-dialog-card";

        const cardHeader = document.createElement("div");
        cardHeader.className = "ts-sync-dialog-card-header";

        const labelEl = document.createElement("span");
        labelEl.className = "ts-sync-dialog-card-label";
        labelEl.textContent = labelText;

        const count = expandTagItems(
          parseTagStates(rawText, {
            preserveGroups: isPreserveGroupsEnabled() || hasBlankLineGroups(rawText),
            deduplicate: getDeduplicateEnabled(),
          }),
        ).length;
        const countEl = document.createElement("span");
        countEl.className = "ts-sync-dialog-card-count";
        countEl.textContent = `${count} ${count === 1 ? "tag" : "tags"}`;

        cardHeader.appendChild(labelEl);
        cardHeader.appendChild(countEl);

        const bodyEl = document.createElement("div");
        bodyEl.className = "ts-sync-dialog-card-body";
        const trimmed = String(rawText ?? "").trim();
        if (trimmed) {
          bodyEl.textContent = trimmed;
        } else {
          bodyEl.classList.add("ts-sync-dialog-card-body--empty");
          bodyEl.textContent = strings.syncConflictEmpty;
        }

        card.appendChild(cardHeader);
        card.appendChild(bodyEl);
        return card;
      };

      previews.appendChild(makePreviewCard(strings.syncConflictTabLabel(tabName), tabText));
      previews.appendChild(makePreviewCard(strings.syncConflictNodeLabel(originTitle), upstreamText));
      form.appendChild(previews);

      const actions = document.createElement("div");
      actions.className = "ts-sync-dialog-actions";

      const makeActionBtn = (value, label, titleText, extraClass = "", autoFocus = false) => {
        const btn = document.createElement("button");
        btn.type = "submit";
        btn.value = value;
        btn.className = extraClass ? `ts-sync-dialog-btn ${extraClass}` : "ts-sync-dialog-btn";
        btn.textContent = label;
        btn.title = titleText;
        if (autoFocus) {
          btn.autofocus = true;
        }
        return btn;
      };

      if (writable) {
        actions.appendChild(
          makeActionBtn(
            "push",
            strings.syncConflictBtnKeepTab,
            strings.syncConflictBtnKeepTabTitle,
            "ts-sync-dialog-btn--primary",
          ),
        );
        actions.appendChild(
          makeActionBtn(
            "pull",
            strings.syncConflictBtnUseNode,
            strings.syncConflictBtnUseNodeTitle,
          ),
        );
        actions.appendChild(
          makeActionBtn(
            "merge",
            strings.syncConflictBtnMerge,
            strings.syncConflictBtnMergeTitle,
          ),
        );
        actions.appendChild(
          makeActionBtn(
            "manual",
            strings.syncConflictBtnSeparate,
            strings.syncConflictBtnSeparateTitle,
            "ts-sync-dialog-btn--subtle",
            true,
          ),
        );
      } else {
        actions.appendChild(
          makeActionBtn(
            "pull",
            strings.syncConflictBtnUseNode,
            strings.syncConflictBtnUseNodeTitle,
            "ts-sync-dialog-btn--primary",
          ),
        );
        actions.appendChild(
          makeActionBtn(
            "manual",
            strings.syncConflictBtnSeparate,
            strings.syncConflictBtnSeparateTitle,
            "ts-sync-dialog-btn--subtle",
            true,
          ),
        );
      }

      form.appendChild(actions);
      dialog.appendChild(form);

      // Keep canvas shortcuts from reacting while dialog is focused, without blocking native Escape.
      dialog.addEventListener("pointerdown", (e) => e.stopPropagation());
      dialog.addEventListener("keydown", (e) => {
        if (e.key !== "Escape") {
          e.stopPropagation();
        }
      });
      dialog.addEventListener("keyup", (e) => {
        if (e.key !== "Escape") {
          e.stopPropagation();
        }
      });

      // Fallback light-dismiss for browsers without <dialog closedby="any">
      if (typeof HTMLDialogElement !== "undefined" && !("closedBy" in HTMLDialogElement.prototype)) {
        const outside = (e) => {
          const r = dialog.getBoundingClientRect();
          return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
        };
        let pressedOutside = false;
        dialog.addEventListener("pointerdown", (e) => {
          pressedOutside = outside(e);
        });
        dialog.addEventListener("pointerup", (e) => {
          if (pressedOutside && outside(e)) {
            dialog.close();
          }
        });
      }

      dialog.addEventListener(
        "close",
        () => {
          const choice = dialog.returnValue || "manual";
          dialog.returnValue = "";
          if (activeConflictDialog === dialog) {
            activeConflictDialog = null;
          }
          dialog.remove();
          resolve(choice);
        },
        { once: true },
      );

      activeConflictDialog = dialog;
      document.body.appendChild(dialog);
      dialog.showModal();
    });

  const reconcileTabConnection = async (tab) => {
    if (!tab || !tab.autoSync) {
      if (tab) {
        clearTabInputWatcher(tab.id);
      }
      return;
    }
    const inp = findNodeInputForTab(tab);
    if (!inp || inp.link == null) {
      clearTabInputWatcher(tab.id);
      return;
    }
    const linkId = inp.link;
    const upstream = resolveStaticUpstreamTextForLink(node, linkId);
    if (!upstream || !upstream.widget) {
      clearTabInputWatcher(tab.id);
      return;
    }

    const upstreamText = readUpstreamText(upstream);
    const tabText = formatTabTextForUpstream(tab);
    const preserveGroups =
      isPreserveGroupsEnabled() ||
      hasBlankLineGroups(upstreamText) ||
      (tabs[selectedTabIndex] === tab ? getLiveActiveTabItems() : tab.items).some(
        (it) => (Number(it.group) || 0) > 0,
      );
    const dedupe = getDeduplicateEnabled();
    const normalizedUpstream = formatTagStates(
      parseTagStates(upstreamText, { preserveGroups, deduplicate: dedupe }),
      { includeInactive: true, separator: ", ", preserveGroups },
    );

    if (normalizedUpstream === tabText) {
      syncUpstreamWatcherForTab(tab, { pullInitial: false });
      return;
    }

    if (tabText.trim() && !upstreamText.trim() && upstream.writable) {
      syncUpstreamWatcherForTab(tab, { pullInitial: false });
      writeTabBackToUpstream(tab);
      announce(strings.announcedAutoFillUpstream(getOriginNodeTitle(upstream.node), tab.name));
      return;
    }

    if (!tabText.trim() && upstreamText.trim()) {
      syncUpstreamWatcherForTab(tab, { pullInitial: true });
      return;
    }

    clearTabInputWatcher(tab.id);
    const choice = await openSyncConflictDialog({
      tabName: tab.name,
      originTitle: getOriginNodeTitle(upstream.node),
      tabText,
      upstreamText,
      writable: Boolean(upstream.writable),
    });

    if (!tabs.includes(tab) || findNodeInputForTab(tab)?.link !== linkId || !tab.autoSync) {
      return;
    }

    if (choice === "push" && upstream.writable) {
      syncUpstreamWatcherForTab(tab, { pullInitial: false });
      writeTabBackToUpstream(tab);
    } else if (choice === "pull") {
      syncUpstreamWatcherForTab(tab, { pullInitial: true });
    } else if (choice === "merge" && upstream.writable) {
      const currentItems = tabs[selectedTabIndex] === tab ? getLiveActiveTabItems() : tab.items;
      const existingKeys = new Set(currentItems.map((it) => normalizeTagKey(it.tag)));
      const incomingItems = parseTagStates(upstreamText, { preserveGroups, deduplicate: dedupe });
      const mergedItems = [...currentItems];
      for (const item of incomingItems) {
        const key = normalizeTagKey(item.tag);
        if (existingKeys.has(key)) {
          continue;
        }
        existingKeys.add(key);
        mergedItems.push(item);
      }
      tab.items = mergedItems;
      const prevSyncing = syncingFromUpstream;
      syncingFromUpstream = true;
      try {
        if (tabs[selectedTabIndex] === tab) {
          quickInput.value = "";
          loadTabIntoUI(selectedTabIndex);
        }
        renderTabBar();
        notifyValueChange({ fromUpstream: true });
      } finally {
        syncingFromUpstream = prevSyncing;
      }
      syncUpstreamWatcherForTab(tab, { pullInitial: false });
      writeTabBackToUpstream(tab);
    } else {
      tab.autoSync = false;
      clearTabInputWatcher(tab.id);
      syncTabInputsToProperties();
      notifyValueChange({ fromUpstream: true });
    }
    renderTabBar();
    updateFooterAndInput();
  };

  const toggleTabAutoSync = (idx) => {
    const tab = tabs[idx];
    if (!tab || !tab.inputName || !findNodeInputForTab(tab)) {
      return;
    }
    tab.autoSync = !tab.autoSync;
    if (tab.autoSync) {
      const inp = findNodeInputForTab(tab);
      if (inp?.link != null) {
        reconciledLinkIds.set(tab.id, inp.link);
      }
      syncTabInputsToProperties();
      renderTabBar();
      notifyValueChange({ fromUpstream: true });
      reconcileTabConnection(tab);
      return;
    }
    clearTabInputWatcher(tab.id);
    syncTabInputsToProperties();
    renderTabBar();
    notifyValueChange({ fromUpstream: true });
  };

  const fetchTabFromUpstream = async (idx) => {
    const tab = tabs[idx];
    if (!tab || !tab.inputName) {
      return false;
    }
    const inp = findNodeInputForTab(tab);
    if (!inp || inp.link == null) {
      return false;
    }
    if (tab.fetchState === "fetching") {
      return false;
    }

    // Fast path: read static/editable upstream widget or TagSelector output directly
    const staticUpstream = resolveStaticUpstreamTextForLink(node, inp.link);
    if (staticUpstream && staticUpstream.widget) {
      const el = getWidgetInputElement(staticUpstream.widget);
      const text = staticUpstream.writable
        ? el && "value" in el
          ? String(el.value ?? "")
          : String(staticUpstream.widget.value ?? "")
        : String(staticUpstream.text ?? "");
      applyIncomingTextToTab(tab, text, { preserveDisabled: true, manualFetch: true });
      const watcher = tabInputWatchers.get(tab.id);
      if (watcher) {
        watcher.lastObservedText = text;
      }
      setTabFetchFeedback(tab, "done", { resetMs: 900 });
      announce(strings.announcedFetchSuccess(tab.name));
      return true;
    }

    // Dynamic path: run ComfyUI partial execution targeting only this origin branch + hidden sink
    setTabFetchFeedback(tab, "fetching");

    let removeListeners = null;
    try {
      const graphExport = await app.graphToPrompt();
      const fullPrompt = graphExport?.output;
      if (!fullPrompt || typeof fullPrompt !== "object") {
        throw new Error("Could not export workflow graph");
      }

      const selfDef = fullPrompt[String(node.id)];
      let originRef = selfDef?.inputs?.[tab.inputName];
      if (originRef === undefined && inp.name) {
        originRef = selfDef?.inputs?.[inp.name];
      }

      // If graphToPrompt resolved the input directly to a literal string, apply immediately
      if (typeof originRef === "string") {
        applyIncomingTextToTab(tab, originRef, { preserveDisabled: true, manualFetch: true });
        setTabFetchFeedback(tab, "done", { resetMs: 900 });
        announce(strings.announcedFetchSuccess(tab.name));
        return true;
      }

      let originLink = null;
      if (
        Array.isArray(originRef) &&
        originRef.length === 2 &&
        (typeof originRef[0] === "string" || typeof originRef[0] === "number") &&
        typeof originRef[1] === "number"
      ) {
        originLink = [String(originRef[0]), Number(originRef[1])];
      } else {
        originLink = resolveDirectOriginLink(node, inp.link);
      }

      if (!originLink) {
        throw new Error("Could not resolve origin node link");
      }

      const [originNodeId, originSlot] = originLink;
      const prunedPrompt = collectAncestorSubgraph(fullPrompt, originNodeId);
      if (!prunedPrompt[originNodeId]) {
        throw new Error("Origin node is unavailable (muted, bypassed, or missing)");
      }

      fetchUidCounter += 1;
      const fetchNonce = `${Date.now()}-${fetchUidCounter}-${Math.random().toString(36).slice(2, 8)}`;
      const sinkId = `__ts_fetch_sink_${node.id}_${fetchUidCounter}`;
      prunedPrompt[sinkId] = {
        class_type: "TagSelectorFetchSink",
        inputs: {
          value: [originNodeId, originSlot],
          fetch_id: fetchNonce,
        },
      };

      const fetchedText = await new Promise((resolve, reject) => {
        let settled = false;
        let expectedPromptId = null;
        let timeoutId = null;

        const finish = (fn, arg) => {
          if (settled) {
            return;
          }
          settled = true;
          if (timeoutId) {
            clearTimeout(timeoutId);
            timeoutId = null;
          }
          cleanupListeners();
          fn(arg);
        };

        const onExecuted = (evt) => {
          const detail = evt?.detail;
          if (!detail || detail.node !== sinkId) {
            return;
          }
          if (expectedPromptId && detail.prompt_id && detail.prompt_id !== expectedPromptId) {
            return;
          }
          const arr = detail.output?.fetched_text;
          const text = Array.isArray(arr) ? String(arr[0] ?? "") : "";
          finish(resolve, text);
        };

        const onExecutionError = (evt) => {
          const detail = evt?.detail;
          if (!detail) {
            return;
          }
          const matchesPrompt = expectedPromptId && detail.prompt_id === expectedPromptId;
          const matchesSink = detail.node_id === sinkId || detail.node === sinkId;
          if (!matchesPrompt && !matchesSink) {
            return;
          }
          const msg = detail.exception_message || detail.message || "Origin node execution failed";
          finish(reject, new Error(String(msg)));
        };

        const onExecutionInterrupted = (evt) => {
          const detail = evt?.detail;
          if (expectedPromptId && detail?.prompt_id && detail.prompt_id !== expectedPromptId) {
            return;
          }
          finish(reject, new Error("Fetch interrupted"));
        };

        const cleanupListeners = () => {
          api?.removeEventListener?.("executed", onExecuted);
          api?.removeEventListener?.("execution_error", onExecutionError);
          api?.removeEventListener?.("execution_interrupted", onExecutionInterrupted);
          activeFetchCleanups.delete(abortCleanup);
        };

        const abortCleanup = () => {
          finish(reject, new Error("Cancelled"));
        };

        removeListeners = abortCleanup;
        activeFetchCleanups.add(abortCleanup);

        // Register listeners BEFORE /prompt so fast cached executions cannot race ahead
        api.addEventListener("executed", onExecuted);
        api.addEventListener("execution_error", onExecutionError);
        api.addEventListener("execution_interrupted", onExecutionInterrupted);

        timeoutId = setTimeout(() => {
          finish(reject, new Error("Timed out waiting for origin node"));
        }, 60000);

        api
          .fetchApi("/prompt", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              client_id: api.clientId,
              prompt: prunedPrompt,
              partial_execution_targets: [sinkId],
              extra_data: {},
            }),
          })
          .then(async (resp) => {
            const payload = await resp.json().catch(() => ({}));
            if (!resp.ok || payload?.error) {
              const errType = payload?.error?.type;
              if (errType === "missing_node_type") {
                throw new Error("Restart ComfyUI once to enable fetching computed nodes");
              }
              const errMsg =
                payload?.error?.message ||
                payload?.error?.details ||
                `HTTP ${resp.status} queuing partial fetch`;
              throw new Error(String(errMsg));
            }
            expectedPromptId = payload?.prompt_id ?? null;
          })
          .catch((err) => {
            finish(reject, err instanceof Error ? err : new Error(String(err)));
          });
      });

      applyIncomingTextToTab(tab, fetchedText, { preserveDisabled: true, manualFetch: true });
      setTabFetchFeedback(tab, "done", { resetMs: 900 });
      announce(strings.announcedFetchSuccess(tab.name));
      return true;
    } catch (err) {
      if (removeListeners) {
        activeFetchCleanups.delete(removeListeners);
      }
      const message = err instanceof Error ? err.message : String(err);
      if (message !== "Cancelled") {
        console.warn("[ComfyUI-TagSelector] Manual fetch failed:", message);
        setTabFetchFeedback(tab, "error", { error: message, resetMs: 2500 });
        announce(strings.announcedFetchError(message));
      }
      return false;
    }
  };

  const toggleTabNodeInput = (idx) => {
    const tab = tabs[idx];
    if (!tab) {
      return;
    }
    if (tab.inputName && findNodeInputForTab(tab)) {
      removeTabNodeInput(tab);
    } else {
      ensureTabNodeInput(tab);
      syncUpstreamWatcherForTab(tab, { pullInitial: false });
    }
    renderTabBar();
    updateFooterAndInput();
  };

  const applyAutoTabInputsState = (enabled) => {
    if (!node) {
      return;
    }
    const next = Boolean(enabled);
    if (!node.properties || typeof node.properties !== "object") {
      node.properties = {};
    }
    node.properties.ts_tab_inputs_enabled = next;
    if (next) {
      for (const tab of tabs) {
        ensureTabNodeInput(tab);
      }
      syncAllTabInputWatchers({ pullInitial: false });
    } else {
      for (const tab of tabs) {
        if (tab.inputName && !isTabInputConnected(tab)) {
          removeTabNodeInput(tab);
        }
      }
    }
    syncTabInputsToProperties();
    renderTabBar();
    updateFooterAndInput();
    node?.setDirtyCanvas?.(true, true);
  };

  const setAutoTabInputsEnabled = (enabled) => {
    const next = Boolean(enabled);
    const w = getAutoTabInputsWidget();
    if (w && Boolean(w.value) !== next) {
      w.value = next;
    }
    applyAutoTabInputsState(next);
  };

  const hookAutoTabInputsWidget = () => {
    const w = getAutoTabInputsWidget();
    if (!w || w._tsHooked) {
      return;
    }
    w._tsHooked = true;
    const origCb = typeof w.callback === "function" ? w.callback.bind(w) : null;
    w.callback = (val, ...rest) => {
      const res = origCb ? origCb(val, ...rest) : undefined;
      applyAutoTabInputsState(Boolean(val));
      return res;
    };
  };

  const hookAdvancedWidgetOutlines = () => {
    for (const w of node?.widgets || []) {
      if (!w || !ADVANCED_WIDGET_NAMES.has(w.name) || w._tsOutlinePatched) {
        continue;
      }
      w._tsOutlinePatched = true;
      if (typeof w.getOutlineColor === "function") {
        w.getOutlineColor = () => globalThis?.LiteGraph?.WIDGET_OUTLINE_COLOR || "#666";
      }
    }
  };

  const closeGroupPopover = ({ restoreFocus = false } = {}) => {
    if (groupPopoverCleanup) {
      groupPopoverCleanup({ restoreFocus });
    }
  };

  const applyActiveTabTheme = () => {
    applyTabColors(root, tabs[selectedTabIndex]?.colors ?? null);
  };

  const hydrateTabColorsFromProperties = () => {
    const list = sanitizeTabColorsList(node?.properties?.ts_tab_colors);
    tabs.forEach((tab, idx) => {
      tab.colors = list[idx] ?? null;
    });
  };

  const syncTabColorsToProperties = () => {
    const list = tabs.map((tab) => {
      const clean = sanitizeNodeColors(tab.colors);
      return Object.keys(clean).length > 0 ? clean : null;
    });
    const hasAny = list.some((entry) => entry !== null);
    if (!node) {
      return;
    }
    if (!node.properties || typeof node.properties !== "object") {
      if (!hasAny) {
        return;
      }
      node.properties = {};
    }
    if (hasAny) {
      node.properties.ts_tab_colors = list;
    } else {
      delete node.properties.ts_tab_colors;
    }
  };

  const getTabOutputMode = () => {
    const w = node?.widgets?.find((item) => item?.name === "tab_output_mode");
    return w?.value === "active_tab" ? "active_tab" : "all_tabs";
  };

  const setTabOutputMode = (mode) => {
    const w = node?.widgets?.find((item) => item?.name === "tab_output_mode");
    if (!w) {
      return;
    }
    const next = mode === "active_tab" ? "active_tab" : "all_tabs";
    if (w.value !== next) {
      w.value = next;
      w.callback?.(next);
      node?.setDirtyCanvas?.(true, false);
    }
    updateFooterAndInput();
  };

  const hookOutputModeWidget = () => {
    const w = node?.widgets?.find((item) => item?.name === "tab_output_mode");
    if (!w || w._tsHooked) {
      return;
    }
    w._tsHooked = true;
    const origCb = typeof w.callback === "function" ? w.callback.bind(w) : null;
    w.callback = (val, ...rest) => {
      const res = origCb ? origCb(val, ...rest) : undefined;
      updateFooterAndInput();
      return res;
    };
  };

  const isPreserveGroupsEnabled = () => {
    const w = node?.widgets?.find((item) => item?.name === "preserve_groups");
    return Boolean(w?.value);
  };

  const getDeduplicateEnabled = () => {
    const w = node?.widgets?.find((item) => item?.name === "deduplicate");
    return w ? Boolean(w.value) : false;
  };

  const announce = (msg) => {
    if (liveTimer) {
      clearTimeout(liveTimer);
    }
    liveRegion.textContent = "";
    liveTimer = setTimeout(() => {
      liveRegion.textContent = msg;
    }, 50);
  };

  const closeContextMenu = () => {
    if (activeMenu) {
      activeMenu.cleanup();
      activeMenu = null;
    }
  };

  const pillToItem = (p) => {
    const state = resolveTagState(p);
    if (p.isGroup) {
      const cleanSubs = (p.subTags || [])
        .filter((sub) => String(sub?.tag ?? "").trim())
        .map((sub) => {
          const subState = resolveTagState(sub);
          return {
            tag: String(sub.tag).trim(),
            active: subState === "active",
            state: subState,
          };
        });
      if (cleanSubs.length === 0) {
        return null;
      }
      const canonical = formatGroupToken(p.groupName, cleanSubs, { state: "active" });
      return {
        tag: canonical,
        active: state === "active",
        state,
        group: p.group,
        isGroup: true,
        name: sanitizeGroupName(p.groupName),
        tags: cleanSubs,
      };
    }
    return {
      tag: p.tag,
      active: state === "active",
      state,
      group: p.group,
    };
  };

  const combinedItems = () => {
    const items = [];
    for (const p of pills) {
      const item = pillToItem(p);
      if (item) {
        items.push(item);
      }
    }
    const dedupe = getDeduplicateEnabled();
    const seen = new Set(items.map((it) => normalizeTagKey(it.tag)));
    const pending = quickInput.value;
    if (pending && pending.trim()) {
      const targetGroup = pills.length > 0 ? Math.max(...pills.map((p) => p.group)) : 0;
      for (const parsed of parseTagStates(pending, { preserveGroups: false, deduplicate: dedupe })) {
        const key = normalizeTagKey(parsed.tag);
        if (dedupe && seen.has(key)) {
          continue;
        }
        seen.add(key);
        items.push({ ...parsed, group: targetGroup });
      }
    }
    return items;
  };

  const getLiveActiveTabItems = () => {
    if (rawMode) {
      return parseTagStates(rawEdit.value, {
        preserveGroups: isPreserveGroupsEnabled() || hasBlankLineGroups(rawEdit.value),
        deduplicate: getDeduplicateEnabled(),
      });
    }
    return combinedItems();
  };

  const syncActiveTabFromUI = () => {
    if (!tabs[selectedTabIndex]) {
      return;
    }
    tabs[selectedTabIndex].items = getLiveActiveTabItems();
  };

  const getTabSnapshotList = () => {
    const liveItems = getLiveActiveTabItems();
    return tabs.map((tab, idx) => ({
      name: tab.name,
      items: idx === selectedTabIndex ? liveItems : tab.items,
      autoSync: Boolean(tab.autoSync),
    }));
  };

  const formatCurrentRaw = () => {
    const snapshot = getTabSnapshotList();
    const preserveGroups =
      isPreserveGroupsEnabled() ||
      snapshot.some((t) => t.items.some((it) => (Number(it.group) || 0) > 0));
    return formatTabbedTags(snapshot, {
      activeIndex: selectedTabIndex,
      includeInactive: true,
      separator: ", ",
      preserveGroups,
    });
  };

  const getStateFlags = () => {
    const liveItems = getLiveActiveTabItems();
    const expandedLive = expandTagItems(liveItems);
    const curTotal = expandedLive.length;
    const curActive = expandedLive.filter((it) => resolveTagState(it) === "active").length;
    const curNeg = expandedLive.filter((it) => resolveTagState(it) === "negative").length;
    const hasActive = curActive > 0;
    const hasNegative =
      curNeg > 0 || liveItems.some((it) => resolveTagState(it) === "negative");
    const hasInactive =
      expandedLive.some((it) => resolveTagState(it) === "inactive") ||
      liveItems.some((it) => resolveTagState(it) === "inactive");
    const hasAny = rawMode
      ? Boolean(rawEdit.value.trim())
      : pills.length > 0 || Boolean(quickInput.value.trim()) || Boolean(rawEdit.value.trim());

    const snapshot = getTabSnapshotList();
    const dedupe = getDeduplicateEnabled();
    const seenAll = new Set();
    let allTotal = 0;
    let allActive = 0;
    let allNeg = 0;
    for (const tab of snapshot) {
      for (const item of expandTagItems(tab.items)) {
        const key = normalizeTagKey(item.tag);
        if (dedupe && seenAll.has(key)) {
          continue;
        }
        seenAll.add(key);
        allTotal += 1;
        const st = resolveTagState(item);
        if (st === "active") {
          allActive += 1;
        } else if (st === "negative") {
          allNeg += 1;
        }
      }
    }

    return {
      totalCount: curTotal,
      activeCount: curActive,
      negCount: curNeg,
      allTotal,
      allActive,
      allNeg,
      hasActive,
      hasInactive,
      hasNegative,
      hasAny,
      hasAnyAcrossTabs: allTotal > 0,
    };
  };

  const closeTabPicker = ({ restoreFocus = false } = {}) => {
    if (tabPickerCleanup) {
      tabPickerCleanup({ restoreFocus });
    }
  };

  const getEffectiveTabDisplayMode = () =>
    resolveEffectiveTabDisplayMode(node?.properties?.ts_tab_display_mode, getGlobalTabDisplayMode());

  const updateTabViewButton = (mode = getEffectiveTabDisplayMode()) => {
    const label = strings.tabViewButtonTitle(mode);
    btnTabView.title = label;
    btnTabView.setAttribute("aria-label", label);
    btnTabView.dataset.mode = mode;
    btnTabView.setAttribute("data-active-mode", mode !== DEFAULT_TAB_DISPLAY_MODE ? "true" : "false");
    btnTabView.style.display = tabs.length > 1 || mode !== DEFAULT_TAB_DISPLAY_MODE ? "" : "none";
    btnTabView.textContent = "";
    btnTabView.appendChild(createTabViewIcon(mode));
  };

  const setNodeTabDisplayMode = (mode) => {
    const clean = normalizeTabDisplayMode(mode) ?? DEFAULT_TAB_DISPLAY_MODE;
    const globalMode = getGlobalTabDisplayMode();
    if (node) {
      if (clean === globalMode) {
        if (node.properties && typeof node.properties === "object") {
          delete node.properties.ts_tab_display_mode;
        }
      } else {
        if (!node.properties || typeof node.properties !== "object") {
          node.properties = {};
        }
        node.properties.ts_tab_display_mode = clean;
      }
    }
    closeTabPicker({ restoreFocus: false });
    renderTabBar();
    node?.setDirtyCanvas?.(true, false);
  };

  const onGlobalDisplayModeChange = () => {
    if (!normalizeTabDisplayMode(node?.properties?.ts_tab_display_mode)) {
      closeTabPicker({ restoreFocus: false });
      renderTabBar();
    }
  };
  displayModeListeners.add(onGlobalDisplayModeChange);

  const onNegativeModifierChange = () => {
    for (const p of pills) {
      applyPillVisualState(p);
    }
  };
  negativeModifierListeners.add(onNegativeModifierChange);

  const updateTabCountBadges = () => {
    const snapshot = getTabSnapshotList();
    tabElements.forEach((tabEl, idx) => {
      if (!tabEl) {
        return;
      }
      const countEl = tabEl.querySelector(".ts-tab-count");
      const expanded = expandTagItems(snapshot[idx]?.items ?? []);
      if (countEl) {
        const active = expanded.filter((it) => it.active !== false).length;
        countEl.textContent = expanded.length > 0 ? `${active}/${expanded.length}` : "0";
      }
    });
  };

  const updateFooterAndInput = () => {
    const {
      totalCount,
      activeCount,
      negCount,
      allTotal,
      allActive,
      allNeg,
      hasActive,
      hasInactive,
      hasAny,
      hasAnyAcrossTabs,
    } = getStateFlags();
    const mode = getTabOutputMode();
    if (tabs.length <= 1) {
      countsLabel.textContent = strings.countsSingle(activeCount, totalCount, negCount);
    } else if (mode === "active_tab") {
      countsLabel.textContent = strings.countsActiveTabOnly(activeCount, totalCount, negCount);
    } else {
      countsLabel.textContent = strings.countsAllTabs(
        activeCount,
        totalCount,
        allActive,
        allTotal,
        negCount,
        allNeg,
      );
    }

    btnEnableAll.disabled = rawMode || !hasInactive;
    btnDisableAll.disabled = rawMode || !hasActive;
    btnCopyActive.disabled = mode === "active_tab" ? !hasActive : allActive === 0;
    btnClearAll.disabled = !hasAny;

    const activeTab = tabs[selectedTabIndex] ?? null;
    const hasTabInput = Boolean(activeTab && activeTab.inputName && findNodeInputForTab(activeTab));
    const autoSyncOn = Boolean(activeTab?.autoSync);
    const linked = hasTabInput && isTabInputConnected(activeTab);

    btnAutoSync.disabled = !hasTabInput;
    btnAutoSync.setAttribute("aria-pressed", hasTabInput && autoSyncOn ? "true" : "false");
    btnAutoSync.dataset.connected = linked ? "true" : "false";
    const syncTitle = !hasTabInput
      ? strings.btnAutoSyncNoInputTitle
      : autoSyncOn
        ? strings.btnAutoSyncOnTitle(activeTab.name, linked)
        : strings.btnAutoSyncOffTitle(activeTab.name);
    btnAutoSync.title = syncTitle;
    btnAutoSync.setAttribute("aria-label", syncTitle);

    const canDeleteTab = tabs.length > 1;
    btnDeleteTab.disabled = !canDeleteTab;
    const delTitle = canDeleteTab && activeTab
      ? strings.btnDeleteTabTitle(activeTab.name)
      : strings.btnDeleteTabDisabledTitle;
    btnDeleteTab.title = delTitle;
    btnDeleteTab.setAttribute("aria-label", delTitle);

    updateTabCountBadges();

    quickInput.placeholder = pills.length === 0 ? strings.placeholderEmpty : strings.placeholderMore;
    const textForMeasure = quickInput.value || quickInput.placeholder;
    const availW = Math.max(56, (scrollArea.clientWidth || 240) - 16);
    const measured = Math.ceil(measureTextWidth(textForMeasure, quickInput)) + 20;
    const minW = quickInput.value ? 58 : pills.length === 0 ? Math.min(availW, Math.max(100, measured)) : 56;
    const width = Math.max(minW, Math.min(availW, measured));
    quickInput.style.width = `${width}px`;
    return { hasAnyAcrossTabs };
  };

  const formatTabRawEditorText = (items, { preserveGroups = false } = {}) => {
    const text = formatTagStates(items, {
      includeInactive: true,
      separator: ", ",
      preserveGroups,
    });
    return text ? `${text}, ` : "";
  };

  const notifyValueChange = ({ fromUpstream = false } = {}) => {
    const next = formatCurrentRaw();
    if (!rawMode && !syncing) {
      rawEdit.value = formatTabRawEditorText(getLiveActiveTabItems(), {
        preserveGroups: isPreserveGroupsEnabled() || pills.some((p) => p.group > 0),
      });
    }
    updateFooterAndInput();
    if (!fromUpstream && !syncing && !syncingFromUpstream) {
      const activeTab = tabs[selectedTabIndex];
      if (activeTab && activeTab.inputName) {
        writeTabBackToUpstream(activeTab);
      }
    }
    if (next !== lastSerialized) {
      lastSerialized = next;
      if (typeof widget.callback === "function") {
        widget.callback(next);
      }
      node?.setDirtyCanvas?.(true, false);
    }
  };

  const getGroupDisplayLabel = (pill) => {
    if (pill.groupName) {
      return pill.groupName;
    }
    const names = (pill.subTags || []).map((s) => s.tag).filter(Boolean);
    return names.length > 0 ? names.join(", ") : "empty group";
  };

  const applyPillVisualState = (pill) => {
    const state = resolveTagState(pill);
    pill.state = state;
    pill.active = state === "active";
    const modLabel = getNegativeModifierLabel(getNegativeClickModifier());
    const ariaPressed = state === "active" ? "true" : state === "negative" ? "mixed" : "false";

    if (pill.isGroup) {
      const subs = pill.subTags || [];
      const activeSub = subs.filter((s) => resolveTagState(s) === "active").length;
      const negSub = subs.filter((s) => resolveTagState(s) === "negative").length;
      const totalSub = subs.length;
      const displayLabel = getGroupDisplayLabel(pill);
      pill.tag = formatGroupToken(pill.groupName, subs, { state: "active" }) || "";
      pill.labelEl.textContent = displayLabel;
      if (pill.countEl) {
        pill.countEl.textContent =
          negSub > 0 && state === "active"
            ? `${activeSub}/${totalSub} · −${negSub}`
            : `${activeSub}/${totalSub}`;
      }
      pill.el.setAttribute("data-state", state);
      pill.el.setAttribute("data-active", state === "active" ? "true" : "false");
      pill.el.setAttribute("aria-pressed", ariaPressed);
      pill.el.title = strings.groupPillTitle(displayLabel, activeSub, negSub, totalSub, state, modLabel);
      pill.removeBtn.title = strings.removeTagTitle(displayLabel);
      pill.removeBtn.setAttribute("aria-label", strings.removeTagTitle(displayLabel));
      return;
    }
    pill.el.setAttribute("data-state", state);
    pill.el.setAttribute("data-active", state === "active" ? "true" : "false");
    pill.el.setAttribute("aria-pressed", ariaPressed);
    if (state === "negative") {
      pill.el.title = strings.negativePillTitle(pill.tag, modLabel);
    } else if (state === "inactive") {
      pill.el.title = strings.inactivePillTitle(pill.tag, modLabel);
    } else {
      pill.el.title = strings.activePillTitle(pill.tag, modLabel);
    }
    pill.removeBtn.title = strings.removeTagTitle(pill.tag);
    pill.removeBtn.setAttribute("aria-label", strings.removeTagTitle(pill.tag));
  };

  const togglePillClick = (pill, event) => {
    const curState = resolveTagState(pill);
    if (isNegativeModifierPressed(event, getNegativeClickModifier())) {
      pill.state = curState === "negative" ? "active" : "negative";
    } else {
      pill.state = curState === "inactive" ? "active" : "inactive";
    }
    pill.active = pill.state === "active";
    applyPillVisualState(pill);
    notifyValueChange();
  };

  const removePill = (pill, { focusNext = false } = {}) => {
    if (pill.isGroup && groupPopoverCleanup?.targetPill === pill) {
      closeGroupPopover({ restoreFocus: false });
    }
    const idx = pills.indexOf(pill);
    if (idx === -1) {
      return;
    }
    pills.splice(idx, 1);
    pill.el.remove();
    if (focusNext) {
      const target = pills[idx] || pills[idx - 1];
      if (target) {
        target.el.focus({ preventScroll: true });
      } else {
        quickInput.focus({ preventScroll: true });
      }
    }
    notifyValueChange();
  };

  const mergeOrCommitPillEdit = (pill, rawText) => {
    if (!pill.editing) {
      return;
    }
    pill.editing = false;
    pill.editEl.style.display = "none";
    pill.labelEl.style.display = "";
    pill.removeBtn.style.display = "";

    const { tag: clean, state: tokState } = stripTagToken(rawText);
    if (!clean) {
      removePill(pill);
      return;
    }
    if (tokState !== "active") {
      pill.state = tokState;
      pill.active = false;
    }
    if (clean !== pill.tag) {
      pill.tag = clean;
      pill.labelEl.textContent = clean;
      if (getDeduplicateEnabled()) {
        const normNew = normalizeTagKey(clean);
        for (const other of [...pills]) {
          if (other !== pill && normalizeTagKey(other.tag) === normNew) {
            if (resolveTagState(other) === "active" && resolveTagState(pill) !== "active") {
              pill.state = "active";
              pill.active = true;
            }
            const oIdx = pills.indexOf(other);
            if (oIdx !== -1) {
              pills.splice(oIdx, 1);
            }
            other.el.remove();
          }
        }
      }
    }
    applyPillVisualState(pill);
    notifyValueChange();
  };

  const cancelPillEdit = (pill) => {
    if (!pill.editing) {
      return;
    }
    pill.editing = false;
    pill.editEl.value = pill.tag;
    pill.editEl.style.display = "none";
    pill.labelEl.style.display = "";
    pill.removeBtn.style.display = "";
  };

  const startPillEdit = (pill) => {
    if (pill.editing) {
      return;
    }
    pill.editing = true;
    const width = Math.max(68, Math.min(240, Math.ceil(measureTextWidth(pill.tag, pill.editEl)) + 22));
    pill.editEl.style.width = `${width}px`;
    pill.editEl.value = pill.tag;
    pill.labelEl.style.display = "none";
    pill.removeBtn.style.display = "none";
    pill.editEl.style.display = "inline-block";
    pill.editEl.focus();
    pill.editEl.select();
  };

  const flipReorderDOM = (pill, insertIdx, announcement) => {
    const oldIdx = pills.indexOf(pill);
    if (oldIdx === -1) {
      return false;
    }
    const clampedTarget = Math.max(0, Math.min(insertIdx, pills.length));
    let finalIdx = clampedTarget > oldIdx ? clampedTarget - 1 : clampedTarget;
    finalIdx = Math.max(0, Math.min(finalIdx, pills.length - 1));
    if (finalIdx === oldIdx) {
      return false;
    }

    const reducedMotion = prefersReducedMotion();
    const oldRects = new Map();
    if (!reducedMotion) {
      for (const p of pills) {
        p.el.getAnimations?.().forEach((a) => a.finish());
        oldRects.set(p, p.el.getBoundingClientRect());
      }
    }

    pills.splice(oldIdx, 1);
    pills.splice(finalIdx, 0, pill);

    if ((isPreserveGroupsEnabled() || pills.some((p) => p.group > 0)) && pills.length > 1) {
      const neighbor = finalIdx > 0 ? pills[finalIdx - 1] : pills[1];
      pill.group = neighbor.group;
    }

    const nextSibling = pills[finalIdx + 1]?.el || quickInput;
    moveNodeBefore(chipsContainer, pill.el, nextSibling);

    if (!reducedMotion) {
      const containerRect = chipsContainer.getBoundingClientRect();
      const scaleX = containerRect.width / Math.max(1, chipsContainer.offsetWidth);
      const scaleY = containerRect.height / Math.max(1, chipsContainer.offsetHeight);
      for (const p of pills) {
        const before = oldRects.get(p);
        const after = p.el.getBoundingClientRect();
        if (!before) {
          continue;
        }
        const dx = (before.left - after.left) / (scaleX || 1);
        const dy = (before.top - after.top) / (scaleY || 1);
        if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) {
          p.el.animate(
            [
              { transform: `translate(${dx}px, ${dy}px)` },
              { transform: "translate(0px, 0px)" },
            ],
            { duration: 150, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" },
          );
        }
      }
    }

    notifyValueChange();
    if (announcement) {
      announce(announcement(pill.tag, finalIdx + 1, pills.length));
    }
    return true;
  };

  const computeDropTarget = (localX, localY, draggedPill) => {
    if (pills.length === 0) {
      return { targetIdx: 0, indicator: null };
    }

    const rowMatches = [];
    pills.forEach((p, idx) => {
      const top = p.el.offsetTop;
      const bottom = top + p.el.offsetHeight;
      if (localY >= top - 5 && localY <= bottom + 5) {
        rowMatches.push({ idx, p });
      }
    });

    let targetIdx;
    if (rowMatches.length > 0) {
      targetIdx = rowMatches[rowMatches.length - 1].idx + 1;
      for (const { idx, p } of rowMatches) {
        const centerX = p.el.offsetLeft + p.el.offsetWidth / 2;
        if (localX < centerX) {
          targetIdx = idx;
          break;
        }
      }
    } else if (localY < pills[0].el.offsetTop) {
      targetIdx = 0;
    } else if (localY > pills[pills.length - 1].el.offsetTop + pills[pills.length - 1].el.offsetHeight) {
      targetIdx = pills.length;
    } else {
      targetIdx = pills.length;
      for (let idx = 0; idx < pills.length; idx += 1) {
        const p = pills[idx];
        const centerY = p.el.offsetTop + p.el.offsetHeight / 2;
        if (localY < centerY) {
          targetIdx = idx;
          break;
        }
      }
    }

    const oldIdx = pills.indexOf(draggedPill);
    if (targetIdx === oldIdx || targetIdx === oldIdx + 1) {
      return { targetIdx, indicator: null };
    }

    let indLeft;
    let indTop;
    let indHeight;
    if (targetIdx >= pills.length) {
      const last = pills[pills.length - 1].el;
      indLeft = last.offsetLeft + last.offsetWidth + 2;
      indTop = last.offsetTop;
      indHeight = Math.max(18, last.offsetHeight);
    } else {
      const ref = pills[targetIdx].el;
      indLeft = Math.max(0, ref.offsetLeft - 4);
      indTop = ref.offsetTop;
      indHeight = Math.max(18, ref.offsetHeight);
    }

    return {
      targetIdx,
      indicator: { left: indLeft, top: indTop, height: indHeight },
    };
  };

  const showDropIndicator = (ind) => {
    if (!ind) {
      dropIndicator.style.display = "none";
      return;
    }
    dropIndicator.style.left = `${ind.left}px`;
    dropIndicator.style.top = `${ind.top}px`;
    dropIndicator.style.height = `${ind.height}px`;
    dropIndicator.style.display = "block";
  };

  const createPill = (tagOrItem, active = true, group = 0, { insertBeforeNode = quickInput } = {}) => {
    const isItemObj = tagOrItem && typeof tagOrItem === "object";
    const isGroup = Boolean(isItemObj && tagOrItem.isGroup);
    const initialTag = isItemObj ? String(tagOrItem.tag ?? "") : String(tagOrItem ?? "");
    const initialState = isItemObj
      ? resolveTagState(tagOrItem, "active")
      : typeof active === "string"
        ? resolveTagState(active, "active")
        : active
          ? "active"
          : "inactive";
    const initialActive = initialState === "active";
    const initialGroup = isItemObj ? Number(tagOrItem.group ?? 0) || 0 : Number(group) || 0;
    const initialGroupName = isGroup ? sanitizeGroupName(tagOrItem.name ?? "") : "";
    const initialSubTags = isGroup
      ? (tagOrItem.tags || [])
          .filter((s) => String(s?.tag ?? "").trim())
          .map((s) => {
            const subState = resolveTagState(s, "active");
            return { tag: String(s.tag).trim(), active: subState === "active", state: subState };
          })
      : [];

    const el = document.createElement("div");
    el.className = isGroup ? "ts-pill ts-pill--group" : "ts-pill";
    el.setAttribute("role", "listitem");
    el.tabIndex = 0;

    const negBadgeEl = document.createElement("span");
    negBadgeEl.className = "ts-pill-neg-badge";
    negBadgeEl.textContent = "−";
    negBadgeEl.setAttribute("aria-hidden", "true");

    const labelEl = document.createElement("span");
    labelEl.className = "ts-pill-label";
    if (!isGroup) {
      labelEl.textContent = initialTag;
    }

    const editEl = document.createElement("input");
    editEl.type = "text";
    editEl.className = "ts-pill-editor";
    editEl.style.display = "none";
    editEl.spellcheck = false;
    editEl.autocomplete = "off";

    let countEl = null;
    let moreBtn = null;
    if (isGroup) {
      countEl = document.createElement("span");
      countEl.className = "ts-pill-group-count";

      moreBtn = document.createElement("button");
      moreBtn.type = "button";
      moreBtn.className = "ts-pill-group-more";
      moreBtn.textContent = "⋯";
      moreBtn.title = strings.groupMoreTitle;
      moreBtn.setAttribute("aria-label", strings.groupMoreTitle);
      moreBtn.setAttribute("aria-haspopup", "dialog");
      moreBtn.setAttribute("aria-expanded", "false");
      moreBtn.tabIndex = -1;
    }

    const removeBtn = document.createElement("button");
    removeBtn.type = "button";
    removeBtn.className = "ts-pill-remove";
    removeBtn.textContent = "×";
    removeBtn.tabIndex = -1;

    el.appendChild(negBadgeEl);
    el.appendChild(labelEl);
    if (!isGroup) {
      el.appendChild(editEl);
    } else {
      el.appendChild(countEl);
      el.appendChild(moreBtn);
    }
    el.appendChild(removeBtn);

    const pill = {
      el,
      negBadgeEl,
      labelEl,
      editEl,
      countEl,
      moreBtn,
      removeBtn,
      isGroup,
      groupName: initialGroupName,
      subTags: initialSubTags,
      tag: initialTag,
      active: initialActive,
      state: initialState,
      group: initialGroup,
      editing: false,
      lastPressTs: 0,
      preClickState: initialState,
      ignoreNextClick: false,
    };

    applyPillVisualState(pill);

    if (moreBtn) {
      moreBtn.addEventListener("pointerdown", (e) => {
        e.stopPropagation();
      });
      moreBtn.addEventListener("dblclick", (e) => {
        e.stopPropagation();
      });
      moreBtn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        openGroupPopover(pill);
      });
    }

    removeBtn.addEventListener("pointerdown", (e) => {
      e.stopPropagation();
    });
    removeBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      removePill(pill);
    });

    if (!isGroup) {
      editEl.addEventListener("pointerdown", (e) => e.stopPropagation());
      editEl.addEventListener("click", (e) => e.stopPropagation());
      editEl.addEventListener("dblclick", (e) => e.stopPropagation());
      editEl.addEventListener("keydown", (e) => {
        e.stopPropagation();
        if (e.key === "Escape") {
          e.preventDefault();
          cancelPillEdit(pill);
          el.focus({ preventScroll: true });
        } else if (e.key === "Enter") {
          e.preventDefault();
          mergeOrCommitPillEdit(pill, editEl.value);
        }
      });
      editEl.addEventListener("keyup", (e) => e.stopPropagation());
      editEl.addEventListener("blur", () => {
        if (pill.editing) {
          mergeOrCommitPillEdit(pill, editEl.value);
        }
      });
    }

    el.addEventListener("pointerdown", (e) => {
      if (
        e.button !== 0 ||
        pill.editing ||
        e.target === removeBtn ||
        e.target === moreBtn ||
        activeDrag
      ) {
        return;
      }
      e.stopPropagation();

      const now = performance.now();
      if (now - pill.lastPressTs > 400) {
        pill.preClickState = resolveTagState(pill);
        pill.lastPressTs = now;
      }

      const pointerId = e.pointerId;
      const startClientX = e.clientX;
      const startClientY = e.clientY;
      const startScrollTop = scrollArea.scrollTop;
      let lastClientX = startClientX;
      let lastClientY = startClientY;
      let dragging = false;
      let currentTargetIdx = pills.indexOf(pill);
      let rafId = null;
      let lastFrameTime = 0;

      const updateDragVisuals = () => {
        const containerRect = chipsContainer.getBoundingClientRect();
        const scaleX = containerRect.width / Math.max(1, chipsContainer.offsetWidth) || 1;
        const scaleY = containerRect.height / Math.max(1, chipsContainer.offsetHeight) || 1;

        const dx = (lastClientX - startClientX) / scaleX;
        const dy = (lastClientY - startClientY) / scaleY + (scrollArea.scrollTop - startScrollTop);
        el.style.translate = `${dx}px ${dy}px`;

        const localX = (lastClientX - containerRect.left) / scaleX;
        const localY = (lastClientY - containerRect.top) / scaleY;
        const { targetIdx, indicator } = computeDropTarget(localX, localY, pill);
        currentTargetIdx = targetIdx;
        showDropIndicator(indicator);
      };

      const stepAutoScroll = (timestamp) => {
        if (!dragging) {
          rafId = null;
          return;
        }
        const dt = lastFrameTime ? Math.min(64, timestamp - lastFrameTime) : 16;
        lastFrameTime = timestamp;

        const sRect = scrollArea.getBoundingClientRect();
        const edgeZone = Math.min(28, sRect.height / 3);
        let deltaScroll = 0;
        if (lastClientY < sRect.top + edgeZone) {
          const depth = Math.min(60, sRect.top + edgeZone - lastClientY);
          deltaScroll = -(depth / edgeZone) * (dt * 0.35);
        } else if (lastClientY > sRect.bottom - edgeZone) {
          const depth = Math.min(60, lastClientY - (sRect.bottom - edgeZone));
          deltaScroll = (depth / edgeZone) * (dt * 0.35);
        }

        if (deltaScroll !== 0 && scrollArea.scrollHeight > scrollArea.clientHeight) {
          const prevScroll = scrollArea.scrollTop;
          scrollArea.scrollTop += deltaScroll;
          if (scrollArea.scrollTop !== prevScroll) {
            updateDragVisuals();
          }
        }
        rafId = requestAnimationFrame(stepAutoScroll);
      };

      const cleanupDrag = ({ cancelled = false } = {}) => {
        if (rafId) {
          cancelAnimationFrame(rafId);
          rafId = null;
        }
        window.removeEventListener("pointermove", onPointerMove, true);
        window.removeEventListener("pointerup", onPointerUp, true);
        window.removeEventListener("pointercancel", onPointerCancel, true);
        window.removeEventListener("keydown", onDragKeyDown, true);
        el.removeEventListener("lostpointercapture", onLostCapture);

        if (dragging) {
          try {
            if (el.hasPointerCapture?.(pointerId)) {
              el.releasePointerCapture(pointerId);
            }
          } catch {
            // Ignore release errors
          }
          el.classList.remove("ts-dragging");
          root.classList.remove("ts-is-dragging");
          el.style.translate = "";
          showDropIndicator(null);
          pill.ignoreNextClick = true;
          setTimeout(() => {
            pill.ignoreNextClick = false;
          }, 50);

          if (cancelled) {
            el.scrollIntoView({ block: "nearest", inline: "nearest" });
            announce(strings.announcedCancel);
          }
        }
        activeDrag = null;
      };

      const onPointerMove = (moveEvt) => {
        if (moveEvt.pointerId !== pointerId) {
          return;
        }
        lastClientX = moveEvt.clientX;
        lastClientY = moveEvt.clientY;
        const dist = Math.abs(lastClientX - startClientX) + Math.abs(lastClientY - startClientY);
        if (!dragging) {
          if (dist < DRAG_THRESHOLD_PX) {
            return;
          }
          dragging = true;
          activeDrag = cleanupDrag;
          el.classList.add("ts-dragging");
          root.classList.add("ts-is-dragging");
          try {
            el.setPointerCapture?.(pointerId);
          } catch {
            // Ignore if synthetic event
          }
          lastFrameTime = 0;
          rafId = requestAnimationFrame(stepAutoScroll);
        }
        updateDragVisuals();
      };

      const onPointerUp = (upEvt) => {
        if (upEvt.pointerId !== pointerId) {
          return;
        }
        const wasDragging = dragging;
        const dropIdx = currentTargetIdx;
        cleanupDrag({ cancelled: false });
        if (wasDragging) {
          flipReorderDOM(pill, dropIdx, strings.announcedMove);
          el.scrollIntoView({ block: "nearest", inline: "nearest" });
        }
      };

      const onPointerCancel = (cancelEvt) => {
        if (cancelEvt.pointerId !== pointerId) {
          return;
        }
        cleanupDrag({ cancelled: true });
      };

      const onLostCapture = () => {
        if (dragging) {
          cleanupDrag({ cancelled: true });
        }
      };

      const onDragKeyDown = (keyEvt) => {
        if (keyEvt.key === "Escape" && dragging) {
          keyEvt.preventDefault();
          keyEvt.stopPropagation();
          cleanupDrag({ cancelled: true });
        }
      };

      window.addEventListener("pointermove", onPointerMove, true);
      window.addEventListener("pointerup", onPointerUp, true);
      window.addEventListener("pointercancel", onPointerCancel, true);
      window.addEventListener("keydown", onDragKeyDown, true);
      el.addEventListener("lostpointercapture", onLostCapture);
    });

    el.addEventListener("click", (e) => {
      if (pill.editing || e.target === removeBtn || e.target === moreBtn) {
        return;
      }
      if (isNegativeModifierPressed(e, getNegativeClickModifier())) {
        e.preventDefault();
      }
      e.stopPropagation();
      if (pill.ignoreNextClick) {
        pill.ignoreNextClick = false;
        return;
      }
      togglePillClick(pill, e);
    });

    el.addEventListener("dblclick", (e) => {
      if (pill.editing || e.target === removeBtn || e.target === moreBtn) {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      if (resolveTagState(pill) !== pill.preClickState) {
        pill.state = pill.preClickState;
        pill.active = pill.state === "active";
        applyPillVisualState(pill);
        notifyValueChange();
      }
      if (pill.isGroup) {
        openGroupPopover(pill);
      } else {
        startPillEdit(pill);
      }
    });

    el.addEventListener("keydown", (e) => {
      if (pill.editing) {
        return;
      }
      e.stopPropagation();
      if (e.key === " " || e.key === "Enter") {
        e.preventDefault();
        togglePillClick(pill, e);
      } else if (e.key === "F2") {
        e.preventDefault();
        if (pill.isGroup) {
          openGroupPopover(pill);
        } else {
          startPillEdit(pill);
        }
      } else if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        removePill(pill, { focusNext: true });
      } else if (e.altKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
        e.preventDefault();
        const curIdx = pills.indexOf(pill);
        const nextIdx = e.key === "ArrowLeft" ? curIdx - 1 : curIdx + 2;
        if (flipReorderDOM(pill, nextIdx, strings.announcedMove)) {
          el.scrollIntoView({ block: "nearest", inline: "nearest" });
          el.focus({ preventScroll: true });
        }
      }
    });

    el.addEventListener("keyup", (e) => e.stopPropagation());
    el.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      e.stopPropagation();
      openPillContextMenu(e.clientX, e.clientY, pill);
    });

    if (insertBeforeNode) {
      chipsContainer.insertBefore(el, insertBeforeNode);
    } else {
      chipsContainer.insertBefore(el, quickInput);
    }
    pills.push(pill);
    return pill;
  };

  const ungroupPill = (pill) => {
    if (!pill || !pill.isGroup) {
      return;
    }
    if (groupPopoverCleanup?.targetPill === pill) {
      closeGroupPopover({ restoreFocus: false });
    }
    const idx = pills.indexOf(pill);
    if (idx === -1) {
      return;
    }
    const nextSibling = pills[idx + 1]?.el || quickInput;
    const dedupe = getDeduplicateEnabled();
    const seen = new Set();
    if (dedupe) {
      for (const other of pills) {
        if (other !== pill && !other.isGroup) {
          seen.add(normalizeTagKey(other.tag));
        }
      }
    }

    const replacementPills = [];
    const outerState = resolveTagState(pill);
    for (const sub of pill.subTags || []) {
      const clean = String(sub?.tag ?? "").trim();
      if (!clean) {
        continue;
      }
      const key = normalizeTagKey(clean);
      if (dedupe && seen.has(key)) {
        continue;
      }
      if (dedupe) {
        seen.add(key);
      }
      let effState;
      if (outerState === "inactive") {
        effState = "inactive";
      } else if (outerState === "negative") {
        effState = resolveTagState(sub) === "inactive" ? "inactive" : "negative";
      } else {
        effState = resolveTagState(sub);
      }
      const created = createPill(clean, effState, pill.group, {
        insertBeforeNode: nextSibling,
      });
      pills.pop();
      replacementPills.push(created);
    }

    pills.splice(idx, 1, ...replacementPills);
    pill.el.remove();
    notifyValueChange();
  };

  const convertPillToGroup = (pill) => {
    if (!pill || pill.isGroup) {
      return;
    }
    const idx = pills.indexOf(pill);
    if (idx === -1) {
      return;
    }
    const nextSibling = pills[idx + 1]?.el || quickInput;
    const st = resolveTagState(pill);
    const subTags = [{ tag: pill.tag, active: st === "active", state: st }];
    const groupItem = {
      tag: formatGroupToken("", subTags, { state: "active" }),
      active: true,
      state: "active",
      group: pill.group,
      isGroup: true,
      name: "",
      tags: subTags,
    };
    const groupPill = createPill(groupItem, "active", pill.group, { insertBeforeNode: nextSibling });
    pills.pop();
    pills.splice(idx, 1, groupPill);
    pill.el.remove();
    notifyValueChange();
    openGroupPopover(groupPill, { focusInput: true });
  };

  const createNewGroupPill = () => {
    if (rawMode) {
      return;
    }
    const preserveGroups = isPreserveGroupsEnabled() || pills.some((p) => p.group > 0);
    const targetGroup = preserveGroups && pills.length > 0 ? Math.max(...pills.map((p) => p.group)) : 0;
    const emptyGroupItem = {
      tag: "",
      active: true,
      state: "active",
      group: targetGroup,
      isGroup: true,
      name: "",
      tags: [],
    };
    const groupPill = createPill(emptyGroupItem, "active", targetGroup);
    updateFooterAndInput();
    openGroupPopover(groupPill, { focusInput: true });
  };

  function openGroupPopover(pill, { focusInput = false } = {}) {
    if (!pill || !pill.isGroup) {
      return;
    }
    if (groupPopoverCleanup?.targetPill === pill) {
      closeGroupPopover({ restoreFocus: true });
      return;
    }
    closeContextMenu();
    closeColorPopover({ restoreFocus: false });
    closeTabPicker({ restoreFocus: false });
    closeGroupPopover({ restoreFocus: false });

    const popover = document.createElement("div");
    popover.className = "ts-group-popover";
    popover.setAttribute("role", "dialog");
    popover.setAttribute("aria-label", "Edit tag group");

    const effectiveColors = resolveEffectiveColors(
      node?.properties?.ts_colors,
      getGlobalColors(),
      tabs[selectedTabIndex]?.colors,
    );
    popover.style.setProperty("--ts-pill-active-bg", effectiveColors.activeBg);
    popover.style.setProperty("--ts-pill-active-text", effectiveColors.activeText);
    popover.style.setProperty("--ts-pill-inactive-bg", effectiveColors.inactiveBg);
    popover.style.setProperty("--ts-pill-inactive-text", effectiveColors.inactiveText);
    popover.style.setProperty("--ts-pill-negative-bg", effectiveColors.negativeBg);
    popover.style.setProperty("--ts-pill-negative-text", effectiveColors.negativeText);
    popover.style.setProperty("--ts-pill-negative-border", effectiveColors.negativeBorder);
    popover.style.setProperty("--ts-text", effectiveColors.text);

    const supportsPopover =
      typeof HTMLElement !== "undefined" && Object.hasOwn(HTMLElement.prototype, "popover");
    if (supportsPopover) {
      popover.setAttribute("popover", "manual");
    }

    const header = document.createElement("div");
    header.className = "ts-group-popover-header";

    const titleEl = document.createElement("span");
    titleEl.className = "ts-group-popover-title";
    titleEl.title = "Click to rename group";

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "ts-color-popover-close";
    closeBtn.textContent = "×";
    closeBtn.title = "Close";
    closeBtn.setAttribute("aria-label", "Close group editor");

    header.appendChild(titleEl);
    header.appendChild(closeBtn);
    popover.appendChild(header);

    const subHeader = document.createElement("div");
    subHeader.className = "ts-group-popover-sub";

    const countSpan = document.createElement("span");
    const enableGroupBtn = document.createElement("button");
    enableGroupBtn.type = "button";
    enableGroupBtn.className = "ts-group-popover-enable-link";
    enableGroupBtn.textContent = "Group off — enable";
    enableGroupBtn.addEventListener("pointerdown", (e) => e.stopPropagation());
    enableGroupBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      pill.state = "active";
      pill.active = true;
      applyPillVisualState(pill);
      refreshGroupHeader();
      notifyValueChange();
    });

    subHeader.appendChild(countSpan);
    subHeader.appendChild(enableGroupBtn);
    popover.appendChild(subHeader);

    const pillsWrap = document.createElement("div");
    pillsWrap.className = "ts-group-popover-pills";
    pillsWrap.setAttribute("role", "list");

    const subInput = document.createElement("input");
    subInput.type = "text";
    subInput.className = "ts-quick-input";
    subInput.spellcheck = false;
    subInput.autocomplete = "off";
    subInput.placeholder = strings.placeholderEmpty;
    pillsWrap.appendChild(subInput);
    popover.appendChild(pillsWrap);

    const popFooter = document.createElement("div");
    popFooter.className = "ts-group-popover-footer";

    const footerLeft = document.createElement("div");
    footerLeft.className = "ts-group-popover-footer-left";
    const btnGroupAll = createToolbarButton("All", "Enable all tags in group");
    const btnGroupNone = createToolbarButton("None", "Disable all tags in group");
    const btnGroupPaste = createToolbarButton("Paste", "Paste clipboard tags into this group");
    footerLeft.appendChild(btnGroupAll);
    footerLeft.appendChild(btnGroupNone);
    footerLeft.appendChild(btnGroupPaste);

    const btnUngroup = createToolbarButton("Ungroup", "Flatten group into individual tags");
    popFooter.appendChild(footerLeft);
    popFooter.appendChild(btnUngroup);
    popover.appendChild(popFooter);

    let editingTitle = false;
    const refreshGroupHeader = () => {
      const subs = pill.subTags || [];
      const activeSub = subs.filter((s) => resolveTagState(s) === "active").length;
      const negSub = subs.filter((s) => resolveTagState(s) === "negative").length;
      const totalSub = subs.length;
      const groupState = resolveTagState(pill);
      const displayLabel = pill.groupName || (subs.length > 0 ? subs.map((s) => s.tag).join(", ") : "New tag group");
      if (!editingTitle) {
        titleEl.textContent = displayLabel;
      }
      countSpan.textContent =
        negSub > 0 ? `${activeSub}/${totalSub} active · ${negSub} neg` : `${activeSub}/${totalSub} active`;
      if (groupState === "inactive") {
        enableGroupBtn.textContent = "Group off — enable";
        enableGroupBtn.style.display = "inline-flex";
      } else if (groupState === "negative") {
        enableGroupBtn.textContent = "Group negative — set positive";
        enableGroupBtn.style.display = "inline-flex";
      } else {
        enableGroupBtn.style.display = "none";
      }
      btnGroupAll.disabled = groupState === "active" && subs.every((s) => resolveTagState(s) !== "inactive");
      btnGroupNone.disabled = subs.every((s) => resolveTagState(s) !== "active");
      btnUngroup.disabled = totalSub === 0;
      subInput.placeholder = totalSub === 0 ? strings.placeholderEmpty : strings.placeholderMore;
      const textForMeasure = subInput.value || subInput.placeholder;
      const measured = Math.ceil(measureTextWidth(textForMeasure, subInput)) + 20;
      subInput.style.width = `${Math.max(58, Math.min(220, measured))}px`;
    };

    const startTitleEdit = () => {
      if (editingTitle) {
        return;
      }
      editingTitle = true;
      const input = document.createElement("input");
      input.type = "text";
      input.className = "ts-group-popover-title-input";
      input.placeholder = "Group name (optional)…";
      input.value = pill.groupName || "";
      titleEl.style.display = "none";
      header.insertBefore(input, closeBtn);

      let done = false;
      const finishTitle = (commit) => {
        if (done) {
          return;
        }
        done = true;
        editingTitle = false;
        const nextName = sanitizeGroupName(input.value);
        input.remove();
        titleEl.style.display = "";
        if (commit && nextName !== pill.groupName) {
          pill.groupName = nextName;
          applyPillVisualState(pill);
          notifyValueChange();
        }
        refreshGroupHeader();
      };

      input.addEventListener("pointerdown", (e) => e.stopPropagation());
      input.addEventListener("click", (e) => e.stopPropagation());
      input.addEventListener("dblclick", (e) => e.stopPropagation());
      input.addEventListener("keyup", (e) => e.stopPropagation());
      input.addEventListener("keydown", (e) => {
        e.stopPropagation();
        if (e.key === "Escape") {
          e.preventDefault();
          finishTitle(false);
        } else if (e.key === "Enter") {
          e.preventDefault();
          finishTitle(true);
        }
      });
      input.addEventListener("blur", () => finishTitle(true));
      input.focus();
      input.select();
    };

    titleEl.addEventListener("pointerdown", (e) => e.stopPropagation());
    titleEl.addEventListener("click", (e) => {
      e.stopPropagation();
      startTitleEdit();
    });

    const renderSubPills = () => {
      for (const child of [...pillsWrap.children]) {
        if (child !== subInput) {
          child.remove();
        }
      }

      pill.subTags.forEach((sub, sIdx) => {
        const subEl = document.createElement("div");
        subEl.className = "ts-pill";
        subEl.setAttribute("role", "listitem");
        subEl.tabIndex = 0;

        const subNegBadge = document.createElement("span");
        subNegBadge.className = "ts-pill-neg-badge";
        subNegBadge.textContent = "−";
        subNegBadge.setAttribute("aria-hidden", "true");

        const subLabel = document.createElement("span");
        subLabel.className = "ts-pill-label";
        subLabel.textContent = sub.tag;

        const subEdit = document.createElement("input");
        subEdit.type = "text";
        subEdit.className = "ts-pill-editor";
        subEdit.style.display = "none";
        subEdit.spellcheck = false;
        subEdit.autocomplete = "off";

        const subRemove = document.createElement("button");
        subRemove.type = "button";
        subRemove.className = "ts-pill-remove";
        subRemove.textContent = "×";
        subRemove.tabIndex = -1;
        subRemove.title = strings.removeTagTitle(sub.tag);
        subRemove.setAttribute("aria-label", strings.removeTagTitle(sub.tag));

        subEl.appendChild(subNegBadge);
        subEl.appendChild(subLabel);
        subEl.appendChild(subEdit);
        subEl.appendChild(subRemove);

        const applySubVisual = () => {
          const st = resolveTagState(sub);
          sub.state = st;
          sub.active = st === "active";
          const modLabel = getNegativeModifierLabel(getNegativeClickModifier());
          subEl.setAttribute("data-state", st);
          subEl.setAttribute("data-active", st === "active" ? "true" : "false");
          subEl.setAttribute("aria-pressed", st === "active" ? "true" : st === "negative" ? "mixed" : "false");
          subEl.title =
            st === "negative"
              ? strings.negativePillTitle(sub.tag, modLabel)
              : st === "inactive"
                ? strings.inactivePillTitle(sub.tag, modLabel)
                : strings.activePillTitle(sub.tag, modLabel);
        };
        applySubVisual();

        let isSubEditing = false;
        let subLastPressTs = 0;
        let subPreClickState = resolveTagState(sub);
        const finishSubEdit = (commit) => {
          if (!isSubEditing) {
            return;
          }
          isSubEditing = false;
          const rawVal = subEdit.value;
          subEdit.style.display = "none";
          subLabel.style.display = "";
          subRemove.style.display = "";
          if (!commit) {
            return;
          }
          const { tag: clean, state: tokState } = stripTagToken(rawVal);
          if (!clean) {
            pill.subTags.splice(sIdx, 1);
            if (pill.subTags.length === 0) {
              cleanup({ restoreFocus: false });
              removePill(pill);
              return;
            }
          } else {
            if (tokState !== "active") {
              sub.state = tokState;
              sub.active = false;
            }
            sub.tag = clean;
            if (getDeduplicateEnabled()) {
              const normNew = normalizeTagKey(clean);
              for (let j = pill.subTags.length - 1; j >= 0; j -= 1) {
                if (j !== sIdx && normalizeTagKey(pill.subTags[j].tag) === normNew) {
                  if (resolveTagState(pill.subTags[j]) === "active") {
                    sub.state = "active";
                    sub.active = true;
                  }
                  pill.subTags.splice(j, 1);
                }
              }
            }
          }
          applyPillVisualState(pill);
          renderSubPills();
          refreshGroupHeader();
          notifyValueChange();
        };

        const beginSubEdit = () => {
          if (isSubEditing) {
            return;
          }
          isSubEditing = true;
          const width = Math.max(68, Math.min(220, Math.ceil(measureTextWidth(sub.tag, subEdit)) + 22));
          subEdit.style.width = `${width}px`;
          subEdit.value = sub.tag;
          subLabel.style.display = "none";
          subRemove.style.display = "none";
          subEdit.style.display = "inline-block";
          subEdit.focus();
          subEdit.select();
        };

        const toggleSubClick = (evt) => {
          const curState = resolveTagState(sub);
          if (isNegativeModifierPressed(evt, getNegativeClickModifier())) {
            sub.state = curState === "negative" ? "active" : "negative";
          } else {
            sub.state = curState === "inactive" ? "active" : "inactive";
          }
          sub.active = sub.state === "active";
          applySubVisual();
          applyPillVisualState(pill);
          refreshGroupHeader();
          notifyValueChange();
        };

        subEdit.addEventListener("pointerdown", (e) => e.stopPropagation());
        subEdit.addEventListener("click", (e) => e.stopPropagation());
        subEdit.addEventListener("dblclick", (e) => e.stopPropagation());
        subEdit.addEventListener("keyup", (e) => e.stopPropagation());
        subEdit.addEventListener("keydown", (e) => {
          e.stopPropagation();
          if (e.key === "Escape") {
            e.preventDefault();
            finishSubEdit(false);
            subEl.focus({ preventScroll: true });
          } else if (e.key === "Enter") {
            e.preventDefault();
            finishSubEdit(true);
          }
        });
        subEdit.addEventListener("blur", () => finishSubEdit(true));

        subRemove.addEventListener("pointerdown", (e) => e.stopPropagation());
        subRemove.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          pill.subTags.splice(sIdx, 1);
          if (pill.subTags.length === 0) {
            cleanup({ restoreFocus: false });
            removePill(pill);
            return;
          }
          applyPillVisualState(pill);
          renderSubPills();
          refreshGroupHeader();
          notifyValueChange();
        });

        subEl.addEventListener("pointerdown", (e) => {
          e.stopPropagation();
          const now = performance.now();
          if (now - subLastPressTs > 400) {
            subPreClickState = resolveTagState(sub);
            subLastPressTs = now;
          }
        });
        subEl.addEventListener("click", (e) => {
          if (isSubEditing || e.target === subRemove) {
            return;
          }
          if (isNegativeModifierPressed(e, getNegativeClickModifier())) {
            e.preventDefault();
          }
          e.stopPropagation();
          toggleSubClick(e);
        });
        subEl.addEventListener("dblclick", (e) => {
          if (isSubEditing || e.target === subRemove) {
            return;
          }
          e.preventDefault();
          e.stopPropagation();
          if (resolveTagState(sub) !== subPreClickState) {
            sub.state = subPreClickState;
            sub.active = sub.state === "active";
            applySubVisual();
            applyPillVisualState(pill);
            refreshGroupHeader();
            notifyValueChange();
          }
          beginSubEdit();
        });
        subEl.addEventListener("keyup", (e) => e.stopPropagation());
        subEl.addEventListener("keydown", (e) => {
          if (isSubEditing) {
            return;
          }
          e.stopPropagation();
          if (e.key === " " || e.key === "Enter") {
            e.preventDefault();
            toggleSubClick(e);
          } else if (e.key === "F2") {
            e.preventDefault();
            beginSubEdit();
          } else if (e.key === "Delete" || e.key === "Backspace") {
            e.preventDefault();
            pill.subTags.splice(sIdx, 1);
            if (pill.subTags.length === 0) {
              cleanup({ restoreFocus: false });
              removePill(pill, { focusNext: true });
              return;
            }
            applyPillVisualState(pill);
            renderSubPills();
            refreshGroupHeader();
            notifyValueChange();
          }
        });

        pillsWrap.insertBefore(subEl, subInput);
      });

      refreshGroupHeader();
    };

    const addSubTokens = (rawTokens) => {
      const dedupe = getDeduplicateEnabled();
      const parsed = parseTagStates(rawTokens, { preserveGroups: false, deduplicate: dedupe });
      const flat = expandTagItems(parsed);
      if (flat.length === 0) {
        return false;
      }
      const existing = new Map();
      for (const s of pill.subTags) {
        existing.set(normalizeTagKey(s.tag), s);
      }
      let changed = false;
      for (const item of flat) {
        const key = normalizeTagKey(item.tag);
        const itemState = resolveTagState(item);
        if (dedupe && existing.has(key)) {
          const prev = existing.get(key);
          if (itemState === "active" && resolveTagState(prev) === "inactive") {
            prev.state = "active";
            prev.active = true;
            changed = true;
          }
          continue;
        }
        const entry = { tag: item.tag, active: itemState === "active", state: itemState };
        pill.subTags.push(entry);
        if (dedupe) {
          existing.set(key, entry);
        }
        changed = true;
      }
      if (changed) {
        applyPillVisualState(pill);
        renderSubPills();
        notifyValueChange();
      }
      return changed;
    };

    subInput.addEventListener("pointerdown", (e) => e.stopPropagation());
    subInput.addEventListener("keyup", (e) => e.stopPropagation());
    subInput.addEventListener("input", () => {
      const val = subInput.value;
      const splitAt = findLastTopLevelDelimiter(val);
      if (splitAt === -1) {
        refreshGroupHeader();
        return;
      }
      const toCommit = val.slice(0, splitAt);
      const remainder = val.slice(splitAt + 1).replace(/^\s+/, "");
      subInput.value = remainder;
      if (toCommit.trim()) {
        addSubTokens(toCommit);
      }
      refreshGroupHeader();
    });
    subInput.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter") {
        e.preventDefault();
        const pending = subInput.value;
        subInput.value = "";
        if (pending.trim()) {
          addSubTokens(pending);
        }
        refreshGroupHeader();
      } else if (e.key === "Backspace" && !subInput.value && pill.subTags.length > 0) {
        e.preventDefault();
        pill.subTags.pop();
        if (pill.subTags.length === 0) {
          cleanup({ restoreFocus: false });
          removePill(pill);
          return;
        }
        applyPillVisualState(pill);
        renderSubPills();
        notifyValueChange();
      }
    });

    btnGroupAll.addEventListener("click", (e) => {
      e.stopPropagation();
      let changed = false;
      if (resolveTagState(pill) === "inactive") {
        pill.state = "active";
        pill.active = true;
        changed = true;
      }
      for (const s of pill.subTags) {
        if (resolveTagState(s) === "inactive") {
          s.state = "active";
          s.active = true;
          changed = true;
        }
      }
      if (changed) {
        applyPillVisualState(pill);
        renderSubPills();
        notifyValueChange();
      }
    });

    btnGroupNone.addEventListener("click", (e) => {
      e.stopPropagation();
      let changed = false;
      for (const s of pill.subTags) {
        if (resolveTagState(s) === "active") {
          s.state = "inactive";
          s.active = false;
          changed = true;
        }
      }
      if (changed) {
        applyPillVisualState(pill);
        renderSubPills();
        notifyValueChange();
      }
    });

    let groupPasteTimer = null;
    btnGroupPaste.addEventListener("click", async (e) => {
      e.stopPropagation();
      let clipText = "";
      try {
        clipText = (await navigator.clipboard?.readText?.()) || "";
      } catch {
        clipText = "";
      }
      if (!clipText.trim()) {
        subInput.focus({ preventScroll: true });
        return;
      }
      const added = addSubTokens(clipText);
      if (added) {
        if (groupPasteTimer) {
          clearTimeout(groupPasteTimer);
        }
        btnGroupPaste.textContent = "✓";
        groupPasteTimer = setTimeout(() => {
          groupPasteTimer = null;
          btnGroupPaste.textContent = "Paste";
        }, 1000);
      }
      refreshGroupHeader();
    });

    btnUngroup.addEventListener("click", (e) => {
      e.stopPropagation();
      ungroupPill(pill);
    });

    renderSubPills();
    document.body.appendChild(popover);

    let usedNativePopover = false;
    if (supportsPopover) {
      try {
        popover.showPopover();
        usedNativePopover = true;
      } catch {
        usedNativePopover = false;
      }
    }
    if (!usedNativePopover) {
      popover.classList.add("ts-group-popover--open");
    }

    const anchorEl = pill.moreBtn || pill.el;
    const anchorRect = pill.el.getBoundingClientRect();
    const popRect = popover.getBoundingClientRect();
    const left = Math.max(8, Math.min(anchorRect.left, window.innerWidth - popRect.width - 8));
    let top = anchorRect.bottom + 6;
    if (top + popRect.height > window.innerHeight - 8) {
      top = Math.max(8, anchorRect.top - popRect.height - 6);
    }
    popover.style.left = `${left}px`;
    popover.style.top = `${top}px`;

    pill.moreBtn?.setAttribute("aria-expanded", "true");

    let closed = false;
    const onOutsidePointer = (evt) => {
      if (!popover.contains(evt.target) && !pill.el.contains(evt.target)) {
        cleanup({ restoreFocus: false });
      }
    };
    const onEscape = (evt) => {
      if (evt.key === "Escape") {
        evt.preventDefault();
        evt.stopPropagation();
        cleanup({ restoreFocus: true });
      }
    };

    const cleanup = ({ restoreFocus = false } = {}) => {
      if (closed) {
        return;
      }
      closed = true;
      window.removeEventListener("pointerdown", onOutsidePointer, true);
      window.removeEventListener("keydown", onEscape, true);
      if (subInput.value.trim()) {
        addSubTokens(subInput.value);
        subInput.value = "";
      }
      if (groupPasteTimer) {
        clearTimeout(groupPasteTimer);
        groupPasteTimer = null;
      }
      if (usedNativePopover) {
        try {
          if (popover.matches(":popover-open")) {
            popover.hidePopover();
          }
        } catch {
          // Ignore
        }
      }
      popover.classList.remove("ts-group-popover--open");
      popover.remove();
      pill.moreBtn?.setAttribute("aria-expanded", "false");
      groupPopoverCleanup = null;
      if (pill.subTags.length === 0 && pills.includes(pill)) {
        removePill(pill);
        return;
      }
      if (restoreFocus) {
        anchorEl.focus({ preventScroll: true });
      }
    };
    cleanup.targetPill = pill;

    closeBtn.addEventListener("pointerdown", (e) => e.stopPropagation());
    closeBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      cleanup({ restoreFocus: true });
    });

    window.addEventListener("pointerdown", onOutsidePointer, true);
    window.addEventListener("keydown", onEscape, true);
    groupPopoverCleanup = cleanup;

    if (focusInput) {
      subInput.focus({ preventScroll: true });
    }
  }

  const clearPillsDOM = () => {
    for (const p of pills) {
      p.el.remove();
    }
    pills = [];
  };

  const setAllPillsActive = (targetActive) => {
    if (rawMode) {
      return;
    }
    let changed = false;
    for (const p of pills) {
      const curState = resolveTagState(p);
      if (targetActive) {
        if (curState === "inactive") {
          p.state = "active";
          p.active = true;
          changed = true;
        }
        if (p.isGroup && curState !== "negative") {
          for (const sub of p.subTags || []) {
            if (resolveTagState(sub) === "inactive") {
              sub.state = "active";
              sub.active = true;
              changed = true;
            }
          }
        }
      } else if (curState === "active") {
        p.state = "inactive";
        p.active = false;
        changed = true;
      }
      applyPillVisualState(p);
    }
    if (changed) {
      notifyValueChange();
    }
  };

  const removeInactivePills = () => {
    if (rawMode) {
      return;
    }
    let changed = false;
    for (const p of [...pills]) {
      if (resolveTagState(p) === "inactive") {
        const idx = pills.indexOf(p);
        if (idx !== -1) {
          pills.splice(idx, 1);
        }
        p.el.remove();
        changed = true;
      }
    }
    if (changed) {
      notifyValueChange();
    }
  };

  const removeNegativePills = () => {
    if (rawMode) {
      return;
    }
    let changed = false;
    for (const p of [...pills]) {
      if (resolveTagState(p) === "negative") {
        const idx = pills.indexOf(p);
        if (idx !== -1) {
          pills.splice(idx, 1);
        }
        p.el.remove();
        changed = true;
      }
    }
    if (changed) {
      notifyValueChange();
    }
  };

  const copyTagsByState = async (targetState) => {
    const mode = getTabOutputMode();
    const snapshot = getTabSnapshotList();
    const selectedTabs = mode === "active_tab" ? [snapshot[selectedTabIndex]] : snapshot;
    const preserveGroups = isPreserveGroupsEnabled();
    const dedupe = getDeduplicateEnabled();
    const seen = new Set();
    const matchedItems = [];
    selectedTabs.forEach((tab, tabIdx) => {
      for (const item of expandTagItems(tab?.items ?? [])) {
        if (resolveTagState(item) !== targetState) {
          continue;
        }
        const key = normalizeTagKey(item.tag);
        if (dedupe && seen.has(key)) {
          continue;
        }
        seen.add(key);
        const group = preserveGroups ? tabIdx * 10000 + (Number(item.group) || 0) : 0;
        matchedItems.push({ tag: item.tag, active: true, state: "active", group });
      }
    });
    const outputStr = formatTagStates(matchedItems, {
      includeInactive: false,
      separator: ", ",
      preserveGroups,
    });
    try {
      await navigator.clipboard?.writeText?.(outputStr);
      if (targetState === "active") {
        if (copyFeedbackTimer) {
          clearTimeout(copyFeedbackTimer);
        }
        btnCopyActive.textContent = "✓";
        copyFeedbackTimer = setTimeout(() => {
          copyFeedbackTimer = null;
          btnCopyActive.textContent = strings.btnCopyActive;
        }, 1000);
      }
    } catch {
      // Clipboard permission may be restricted in non-HTTPS contexts
    }
  };

  const copyActiveTags = () => copyTagsByState("active");
  const copyNegativeTags = () => copyTagsByState("negative");

  const pasteClipboardAsGroup = async () => {
    let clipText = "";
    try {
      clipText = (await navigator.clipboard?.readText?.()) || "";
    } catch {
      clipText = "";
    }

    if (!clipText.trim()) {
      if (!rawMode) {
        createNewGroupPill();
      } else {
        rawEdit.focus();
      }
      return;
    }

    const dedupe = getDeduplicateEnabled();
    const preserveGroups = isPreserveGroupsEnabled() || pills.some((p) => p.group > 0);
    const targetGroup = preserveGroups && pills.length > 0 ? Math.max(...pills.map((p) => p.group)) : 0;
    const groupItem = buildGroupItemFromText(clipText, { deduplicate: dedupe, group: targetGroup });
    if (!groupItem) {
      if (!rawMode) {
        createNewGroupPill();
      }
      return;
    }

    if (rawMode) {
      const token = formatGroupToken(groupItem.name, groupItem.tags, { state: resolveTagState(groupItem) });
      const existing = rawEdit.value.trim();
      if (!existing) {
        rawEdit.value = `${token}, `;
      } else {
        const cleaned = existing.replace(/,\s*$/, "");
        rawEdit.value = `${cleaned}, ${token}, `;
      }
      notifyValueChange();
      rawEdit.focus();
    } else {
      if (quickInput.value.trim()) {
        flushQuickInput();
      }
      const key = normalizeTagKey(groupItem.tag);
      const existingPill = dedupe
        ? pills.find((p) => normalizeTagKey(p.tag) === key)
        : null;
      if (existingPill) {
        const incomingState = resolveTagState(groupItem);
        if (incomingState === "active" && resolveTagState(existingPill) === "inactive") {
          existingPill.state = "active";
          existingPill.active = true;
          applyPillVisualState(existingPill);
        }
        existingPill.el.scrollIntoView({ block: "nearest", inline: "nearest" });
      } else {
        const created = createPill(groupItem);
        created.el.scrollIntoView({ block: "nearest", inline: "nearest" });
      }
      notifyValueChange();
    }

    if (pasteFeedbackTimer) {
      clearTimeout(pasteFeedbackTimer);
    }
    btnPasteGroup.textContent = "✓";
    pasteFeedbackTimer = setTimeout(() => {
      pasteFeedbackTimer = null;
      btnPasteGroup.textContent = strings.btnPasteGroup;
    }, 1000);
  };

  const clearAllTags = () => {
    closeGroupPopover({ restoreFocus: false });
    quickInput.value = "";
    rawEdit.value = "";
    clearPillsDOM();
    if (tabs[selectedTabIndex]) {
      tabs[selectedTabIndex].items = [];
    }
    notifyValueChange();
    if (rawMode) {
      rawEdit.focus();
    } else {
      quickInput.focus();
    }
  };

  const rebuildPillsFromItems = (items) => {
    clearPillsDOM();
    for (const item of items || []) {
      createPill(item, item.active !== false, item.group ?? 0);
    }
    updateFooterAndInput();
  };

  const rebuildPillsFromText = (rawText) => {
    const preserveGroups = isPreserveGroupsEnabled() || hasBlankLineGroups(rawText);
    const dedupe = getDeduplicateEnabled();
    const parsed = parseTagStates(rawText, { preserveGroups, deduplicate: dedupe });
    rebuildPillsFromItems(parsed);
  };

  const refreshTabOverflowObserver = () => {
    if (tabOverflowObserver) {
      tabOverflowObserver.disconnect();
      tabOverflowObserver = null;
    }
    if (getEffectiveTabDisplayMode() !== "tabs") {
      tablist.classList.remove("ts-more-start", "ts-more-end");
      return;
    }
    if (
      typeof CSS !== "undefined" &&
      typeof CSS.supports === "function" &&
      CSS.supports("animation-timeline", "scroll()")
    ) {
      tablist.classList.remove("ts-more-start", "ts-more-end");
      return;
    }
    if (typeof IntersectionObserver !== "function" || tabElements.length === 0) {
      tablist.classList.remove("ts-more-start", "ts-more-end");
      return;
    }
    const first = tabElements[0];
    const last = tabElements[tabElements.length - 1];
    tabOverflowObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const overflowed = entry.intersectionRatio < 1;
          if (entry.target === first) {
            tablist.classList.toggle("ts-more-start", overflowed);
          }
          if (entry.target === last) {
            tablist.classList.toggle("ts-more-end", overflowed);
          }
        }
      },
      { root: tablist, threshold: 1, rootMargin: "1px" },
    );
    tabOverflowObserver.observe(first);
    if (last !== first) {
      tabOverflowObserver.observe(last);
    } else {
      tablist.classList.remove("ts-more-end");
    }
  };

  const loadTabIntoUI = (idx) => {
    const tab = tabs[idx];
    if (!tab) {
      return;
    }
    const items = tab.items || [];
    const preserveGroups = isPreserveGroupsEnabled() || items.some((it) => (Number(it.group) || 0) > 0);
    quickInput.value = "";
    rebuildPillsFromItems(items);
    rawEdit.value = formatTabRawEditorText(items, { preserveGroups });
  };

  const selectTab = (idx, { focusTab = false, emit = true } = {}) => {
    const nextIdx = Math.max(0, Math.min(idx, tabs.length - 1));
    if (nextIdx === selectedTabIndex) {
      if (focusTab && tabElements[nextIdx]) {
        tabElements[nextIdx].focus({ preventScroll: true });
      }
      return;
    }
    closeGroupPopover({ restoreFocus: false });
    closeTabPicker({ restoreFocus: false });
    syncActiveTabFromUI();
    selectedTabIndex = nextIdx;
    applyActiveTabTheme();
    loadTabIntoUI(selectedTabIndex);
    renderTabBar({ focusTabIndex: focusTab ? selectedTabIndex : null });
    updateFooterAndInput();
    if (emit && !syncing) {
      notifyValueChange();
    }
    if (rawMode) {
      rawEdit.focus();
    }
  };

  const renameTab = (idx, newName) => {
    const tab = tabs[idx];
    if (!tab) {
      return;
    }
    const clean = sanitizeTabName(newName, "");
    if (!clean || clean === tab.name) {
      return;
    }
    tab.name = clean;
    if (tab.inputName && findNodeInputForTab(tab)) {
      ensureTabNodeInput(tab);
    } else if (getAutoTabInputsEnabled()) {
      ensureTabNodeInput(tab);
    }
    renderTabBar();
    notifyValueChange();
  };

  const moveTab = (fromIdx, toIdx, { focusMoved = true } = {}) => {
    if (fromIdx < 0 || fromIdx >= tabs.length) {
      return false;
    }
    const clampedTarget = Math.max(0, Math.min(toIdx, tabs.length));
    let finalIdx = clampedTarget > fromIdx ? clampedTarget - 1 : clampedTarget;
    finalIdx = Math.max(0, Math.min(finalIdx, tabs.length - 1));
    if (finalIdx === fromIdx) {
      return false;
    }
    syncActiveTabFromUI();
    const selectedTabObj = tabs[selectedTabIndex];
    const [moved] = tabs.splice(fromIdx, 1);
    tabs.splice(finalIdx, 0, moved);
    selectedTabIndex = tabs.indexOf(selectedTabObj);
    syncTabColorsToProperties();
    syncTabInputsToProperties();
    applyActiveTabTheme();
    renderTabBar({ focusTabIndex: focusMoved ? finalIdx : null });
    notifyValueChange();
    announce(strings.announcedTabMove(moved.name, finalIdx + 1, tabs.length));
    return true;
  };

  const duplicateTab = (idx) => {
    if (!tabs[idx]) {
      return;
    }
    syncActiveTabFromUI();
    const source = tabs[idx];
    const copyName = sanitizeTabName(`${source.name} (copy)`, "Tab copy");
    const cloned = {
      id: nextTabId(),
      name: copyName,
      items: source.items.map((it) => ({
        ...it,
        ...(it.isGroup && Array.isArray(it.tags)
          ? { tags: it.tags.map((sub) => ({ ...sub })) }
          : {}),
      })),
      colors: source.colors ? { ...source.colors } : null,
      inputName: null,
      autoSync: Boolean(source.autoSync),
      fetchState: "idle",
      fetchError: null,
    };
    tabs.splice(idx + 1, 0, cloned);
    selectedTabIndex = idx + 1;
    if (getAutoTabInputsEnabled() || source.inputName) {
      ensureTabNodeInput(cloned);
    }
    syncTabColorsToProperties();
    syncTabInputsToProperties();
    applyActiveTabTheme();
    loadTabIntoUI(selectedTabIndex);
    renderTabBar();
    notifyValueChange();
  };

  const deleteTab = (idx, { focusRemaining = false } = {}) => {
    if (tabs.length <= 1 || idx < 0 || idx >= tabs.length) {
      return;
    }
    syncActiveTabFromUI();
    const [removed] = tabs.splice(idx, 1);
    if (removed) {
      removeTabNodeInput(removed);
    }
    if (selectedTabIndex >= tabs.length) {
      selectedTabIndex = tabs.length - 1;
    } else if (idx < selectedTabIndex) {
      selectedTabIndex -= 1;
    } else if (idx === selectedTabIndex) {
      selectedTabIndex = Math.min(idx, tabs.length - 1);
    }
    syncTabColorsToProperties();
    syncTabInputsToProperties();
    applyActiveTabTheme();
    loadTabIntoUI(selectedTabIndex);
    renderTabBar({ focusTabIndex: focusRemaining ? selectedTabIndex : null });
    notifyValueChange();
  };

  const startTabRename = (idx, { focusQuickInputOnCommit = false } = {}) => {
    const tab = tabs[idx];
    if (!tab) {
      return;
    }
    if (!tabElements[idx]) {
      selectTab(idx, { focusTab: false, emit: true });
    }
    const tabEl = tabElements[idx];
    if (!tabEl) {
      return;
    }
    const dotEl = tabEl.querySelector(".ts-tab-dot");
    const linkBadgeEl = tabEl.querySelector(".ts-tab-link-badge");
    const labelEl = tabEl.querySelector(".ts-tab-label");
    const countEl = tabEl.querySelector(".ts-tab-count");
    const posEl = tabEl.querySelector(".ts-tab-combo-pos");
    const chevronEl = tabEl.querySelector(".ts-tab-combo-chevron");
    const closeBtn = tabEl.querySelector(".ts-tab-close");
    if (!labelEl || tabEl.dataset.editing === "true") {
      return;
    }
    tabEl.dataset.editing = "true";

    const editEl = document.createElement("input");
    editEl.type = "text";
    editEl.className = "ts-tab-editor";
    editEl.spellcheck = false;
    editEl.autocomplete = "off";
    editEl.value = tab.name;
    editEl.style.width = `${Math.max(48, Math.min(160, Math.ceil(measureTextWidth(tab.name, tabEl)) + 18))}px`;

    if (dotEl) {
      dotEl.style.display = "none";
    }
    if (linkBadgeEl) {
      linkBadgeEl.style.display = "none";
    }
    labelEl.style.display = "none";
    if (countEl) {
      countEl.style.display = "none";
    }
    if (posEl) {
      posEl.style.display = "none";
    }
    if (chevronEl) {
      chevronEl.style.display = "none";
    }
    if (closeBtn) {
      closeBtn.style.display = "none";
    }
    tabEl.insertBefore(editEl, labelEl);

    let finished = false;
    const finish = (commit, returnFocusToInput) => {
      if (finished) {
        return;
      }
      finished = true;
      tabEl.dataset.editing = "false";
      const candidate = editEl.value;
      editEl.remove();
      if (dotEl) {
        dotEl.style.display = "";
      }
      if (linkBadgeEl) {
        linkBadgeEl.style.display = "";
      }
      labelEl.style.display = "";
      if (countEl) {
        countEl.style.display = "";
      }
      if (posEl) {
        posEl.style.display = "";
      }
      if (chevronEl) {
        chevronEl.style.display = "";
      }
      if (closeBtn) {
        closeBtn.style.display = "";
      }
      if (commit) {
        renameTab(idx, candidate);
      }
      if (returnFocusToInput && !rawMode) {
        quickInput.focus({ preventScroll: true });
      }
    };

    editEl.addEventListener("pointerdown", (e) => e.stopPropagation());
    editEl.addEventListener("click", (e) => e.stopPropagation());
    editEl.addEventListener("dblclick", (e) => e.stopPropagation());
    editEl.addEventListener("keyup", (e) => e.stopPropagation());
    editEl.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Escape") {
        e.preventDefault();
        finish(false, false);
        tabElements[idx]?.focus({ preventScroll: true });
      } else if (e.key === "Enter") {
        e.preventDefault();
        finish(true, focusQuickInputOnCommit);
        if (!focusQuickInputOnCommit) {
          tabElements[idx]?.focus({ preventScroll: true });
        }
      }
    });
    editEl.addEventListener("blur", () => finish(true, false));

    editEl.focus();
    editEl.select();
  };

  const addTab = ({ focusRename = true } = {}) => {
    syncActiveTabFromUI();
    const existingNames = new Set(tabs.map((t) => t.name.toLowerCase()));
    let num = tabs.length + 1;
    let candidate = `Tab ${num}`;
    while (existingNames.has(candidate.toLowerCase())) {
      num += 1;
      candidate = `Tab ${num}`;
    }
    let initialColors = null;
    if (getRandomTabColorEnabled()) {
      const used = tabs.map((t) => t.colors?.activeBg).filter(Boolean);
      initialColors = pickRandomTabColor(used);
    }
    const created = { id: nextTabId(), name: candidate, items: [], colors: initialColors, inputName: null, autoSync: true, fetchState: "idle", fetchError: null };
    tabs.push(created);
    selectedTabIndex = tabs.length - 1;
    if (getAutoTabInputsEnabled()) {
      ensureTabNodeInput(created);
    }
    syncTabColorsToProperties();
    syncTabInputsToProperties();
    applyActiveTabTheme();
    loadTabIntoUI(selectedTabIndex);
    renderTabBar();
    notifyValueChange();
    if (focusRename) {
      startTabRename(selectedTabIndex, { focusQuickInputOnCommit: true });
    }
  };

  const randomizeTabColor = (idx) => {
    const tab = tabs[idx];
    if (!tab) {
      return;
    }
    const currentBg = tab.colors?.activeBg;
    const used = currentBg ? [currentBg] : [];
    const picked = pickRandomTabColor(used);
    tab.colors = sanitizeNodeColors({ ...(tab.colors || {}), ...picked });
    syncTabColorsToProperties();
    applyActiveTabTheme();
    renderTabBar();
    node?.setDirtyCanvas?.(true, false);
  };

  const openTabContextMenu = (clientX, clientY, idx) => {
    closeContextMenu();
    closeTabPicker({ restoreFocus: false });
    const tab = tabs[idx];
    if (!tab) {
      return;
    }
    const isCurrent = idx === selectedTabIndex;
    const currentItems = isCurrent ? getLiveActiveTabItems() : tab.items;
    const hasInactive = currentItems.some((it) => resolveTagState(it) === "inactive");
    const hasActive = currentItems.some((it) => resolveTagState(it) === "active");

    const mapItemsState = (items, targetActive) =>
      items.map((it) => {
        const curState = resolveTagState(it);
        if (targetActive && curState === "inactive") {
          return { ...it, active: true, state: "active" };
        }
        if (!targetActive && curState === "active") {
          return { ...it, active: false, state: "inactive" };
        }
        return { ...it, active: curState === "active", state: curState };
      });

    const setTabItemsActive = (targetActive) => {
      if (isCurrent) {
        if (rawMode) {
          const updated = mapItemsState(currentItems, targetActive);
          tabs[idx].items = updated;
          rawEdit.value = formatTabRawEditorText(updated, {
            preserveGroups: isPreserveGroupsEnabled(),
          });
          notifyValueChange();
        } else {
          setAllPillsActive(targetActive);
        }
      } else {
        tab.items = mapItemsState(tab.items, targetActive);
        renderTabBar();
        notifyValueChange();
      }
    };

    const cleanup = mountContextMenu(
      clientX,
      clientY,
      [
        {
          label: strings.tabMenuRename,
          onClick: () => startTabRename(idx),
        },
        {
          label: strings.tabMenuDuplicate,
          onClick: () => duplicateTab(idx),
        },
        {
          label: strings.tabMenuLinkInput,
          checked: Boolean(tab.inputName && findNodeInputForTab(tab)),
          onClick: () => toggleTabNodeInput(idx),
        },
        {
          label: strings.tabMenuFetchInput,
          disabled: !isTabInputConnected(tab) || tab.fetchState === "fetching",
          onClick: () => fetchTabFromUpstream(idx),
        },
        {
          label: strings.tabMenuAutoSyncInput,
          checked: Boolean(tab.autoSync),
          disabled: !(tab.inputName && findNodeInputForTab(tab)),
          onClick: () => toggleTabAutoSync(idx),
        },
        {
          label: strings.tabMenuColors,
          onClick: () => openColorPopover({ initialScope: "tab", targetTabIndex: idx }),
        },
        {
          label: strings.tabMenuRandomizeColor,
          onClick: () => randomizeTabColor(idx),
        },
        { separator: true },
        {
          label: strings.tabMenuEnableAll,
          disabled: !hasInactive,
          onClick: () => setTabItemsActive(true),
        },
        {
          label: strings.tabMenuDisableAll,
          disabled: !hasActive,
          onClick: () => setTabItemsActive(false),
        },
        { separator: true },
        {
          label: strings.tabMenuMoveLeft,
          disabled: idx <= 0,
          onClick: () => moveTab(idx, idx - 1, { focusMoved: false }),
        },
        {
          label: strings.tabMenuMoveRight,
          disabled: idx >= tabs.length - 1,
          onClick: () => moveTab(idx, idx + 2, { focusMoved: false }),
        },
        {
          label: strings.tabMenuDelete,
          disabled: tabs.length <= 1,
          onClick: () => deleteTab(idx),
        },
      ],
      () => {
        activeMenu = null;
      },
    );
    activeMenu = { cleanup };
  };

  const createTabLinkBadge = (tab, idx, extraClass = "", useButton = false) => {
    if (!tab.inputName || !findNodeInputForTab(tab)) {
      return null;
    }
    const linked = isTabInputConnected(tab);
    const autoSync = Boolean(tab.autoSync);
    const fetchState = tab.fetchState || "idle";
    const badge = document.createElement(useButton ? "button" : "span");
    if (useButton) {
      badge.type = "button";
    } else {
      badge.setAttribute("role", "button");
      badge.tabIndex = -1;
    }
    const baseClass = extraClass ? `ts-tab-link-badge ${extraClass}` : "ts-tab-link-badge";

    if (fetchState === "fetching") {
      badge.className = `${baseClass} ts-tab-link-badge--fetching`;
      badge.textContent = "↻";
      badge.title = `Fetching from '${tab.inputName}'…`;
      badge.setAttribute("aria-label", badge.title);
      badge.setAttribute("aria-busy", "true");
    } else if (fetchState === "done") {
      badge.className = `${baseClass} ts-tab-link-badge--done`;
      badge.textContent = "✓";
      badge.title = `Fetched from '${tab.inputName}'`;
      badge.setAttribute("aria-label", badge.title);
    } else if (fetchState === "error") {
      badge.className = `${baseClass} ts-tab-link-badge--error`;
      badge.textContent = "!";
      badge.title = tab.fetchError ? `Fetch failed: ${tab.fetchError}` : `Fetch failed from '${tab.inputName}'`;
      badge.setAttribute("aria-label", badge.title);
    } else if (autoSync) {
      badge.className = linked
        ? `${baseClass} ts-tab-link-badge--connected`
        : baseClass;
      badge.textContent = "⇄";
      badge.title = linked
        ? `Auto-sync: ${tab.inputName} (connected) — Click to fetch now`
        : `Auto-sync: ${tab.inputName} (not connected)`;
      badge.setAttribute("aria-label", badge.title);
    } else if (linked) {
      badge.className = `${baseClass} ts-tab-link-badge--connected`;
      badge.textContent = "↻";
      badge.title = `Fetch tags from '${tab.inputName}' (preserves ~disabled tags)`;
      badge.setAttribute("aria-label", badge.title);
    } else {
      badge.className = `${baseClass} ts-tab-link-badge--manual`;
      badge.textContent = "↻";
      badge.title = `Node input '${tab.inputName}' (not connected)`;
      badge.setAttribute("aria-label", badge.title);
    }

    badge.addEventListener("pointerdown", (e) => e.stopPropagation());
    badge.addEventListener("dblclick", (e) => e.stopPropagation());
    badge.addEventListener("keydown", (e) => e.stopPropagation());
    badge.addEventListener("keyup", (e) => e.stopPropagation());
    badge.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (linked) {
        fetchTabFromUpstream(idx);
      }
    });
    return badge;
  };

  function openTabPicker(anchorEl, { triggerBtn = anchorEl, shellEl = null, keyboardOpen = false } = {}) {
    if (tabPickerCleanup?.triggerBtn === triggerBtn) {
      closeTabPicker({ restoreFocus: true });
      return;
    }
    closeContextMenu();
    closeColorPopover({ restoreFocus: false });
    closeGroupPopover({ restoreFocus: false });
    closeTabPicker({ restoreFocus: false });

    const popover = document.createElement("div");
    popover.className = "ts-tab-picker-popover";
    popover.setAttribute("role", "dialog");
    popover.setAttribute("aria-label", strings.tabPickerLabel);

    const supportsPopover =
      typeof HTMLElement !== "undefined" && Object.hasOwn(HTMLElement.prototype, "popover");
    if (supportsPopover) {
      popover.setAttribute("popover", "manual");
    }

    const showSearch = tabs.length >= 6;
    let searchInput = null;
    if (showSearch) {
      searchInput = document.createElement("input");
      searchInput.type = "search";
      searchInput.className = "ts-tab-picker-search";
      searchInput.placeholder = strings.tabPickerSearchPlaceholder;
      searchInput.setAttribute("aria-label", strings.tabPickerSearchPlaceholder);
      searchInput.spellcheck = false;
      searchInput.autocomplete = "off";
      searchInput.addEventListener("pointerdown", (e) => e.stopPropagation());
      searchInput.addEventListener("keyup", (e) => e.stopPropagation());
      popover.appendChild(searchInput);
    }

    const listEl = document.createElement("div");
    listEl.className = "ts-tab-picker-list";
    listEl.setAttribute("role", "listbox");
    listEl.setAttribute("aria-label", strings.tabPickerLabel);
    popover.appendChild(listEl);

    const footerEl = document.createElement("div");
    footerEl.className = "ts-tab-picker-footer";

    const totalEl = document.createElement("span");
    totalEl.textContent = strings.tabPickerCount(tabs.length);

    const btnNewTab = createToolbarButton(strings.tabPickerNewTab, strings.addTabTitle);
    btnNewTab.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      cleanup({ restoreFocus: false });
      addTab({ focusRename: true });
    });

    footerEl.appendChild(totalEl);
    footerEl.appendChild(btnNewTab);
    popover.appendChild(footerEl);

    const snapshot = getTabSnapshotList();
    let optionButtons = [];

    const positionPopover = () => {
      const aRect = anchorEl.getBoundingClientRect();
      const targetWidth = Math.max(210, Math.min(320, Math.round(aRect.width)));
      popover.style.width = `${targetWidth}px`;
      const pRect = popover.getBoundingClientRect();
      const left = Math.max(8, Math.min(aRect.left, window.innerWidth - pRect.width - 8));
      let top = aRect.bottom + 4;
      if (top + pRect.height > window.innerHeight - 8 && aRect.top - pRect.height - 4 >= 8) {
        top = aRect.top - pRect.height - 4;
      } else if (top + pRect.height > window.innerHeight - 8) {
        top = Math.max(8, window.innerHeight - pRect.height - 8);
      }
      popover.style.left = `${left}px`;
      popover.style.top = `${top}px`;
    };

    const renderOptions = (filterText = "") => {
      listEl.innerHTML = "";
      optionButtons = [];
      const query = String(filterText || "").trim().toLowerCase();
      let matched = 0;

      tabs.forEach((tab, idx) => {
        if (query && !tab.name.toLowerCase().includes(query)) {
          return;
        }
        matched += 1;
        const isSelected = idx === selectedTabIndex;
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "ts-tab-picker-item";
        btn.setAttribute("role", "option");
        btn.setAttribute("aria-selected", isSelected ? "true" : "false");
        btn.dataset.tabIndex = String(idx);

        if (tab.colors?.activeBg) {
          btn.style.setProperty("--ts-tab-accent", tab.colors.activeBg);
          const dot = document.createElement("span");
          dot.className = "ts-tab-dot";
          dot.setAttribute("aria-hidden", "true");
          btn.appendChild(dot);
        }

        const nameEl = document.createElement("span");
        nameEl.className = "ts-tab-picker-name";
        nameEl.textContent = tab.name;
        btn.appendChild(nameEl);

        if (tab.inputName && findNodeInputForTab(tab)) {
          const linked = isTabInputConnected(tab);
          const autoSync = Boolean(tab.autoSync);
          const badge = document.createElement("span");
          badge.setAttribute("aria-hidden", "true");
          if (autoSync) {
            badge.className = linked
              ? "ts-tab-picker-badge ts-tab-picker-badge--connected"
              : "ts-tab-picker-badge";
            badge.textContent = "⇄";
          } else {
            badge.className = linked
              ? "ts-tab-picker-badge ts-tab-picker-badge--connected"
              : "ts-tab-picker-badge ts-tab-picker-badge--manual";
            badge.textContent = "↻";
          }
          btn.appendChild(badge);
        }

        const expanded = expandTagItems(snapshot[idx]?.items ?? []);
        const activeCount = expanded.filter((it) => it.active !== false).length;
        const countEl = document.createElement("span");
        countEl.className = "ts-tab-picker-count";
        countEl.textContent = expanded.length > 0 ? `${activeCount}/${expanded.length}` : "0";
        btn.appendChild(countEl);

        btn.addEventListener("pointerdown", (e) => e.stopPropagation());
        btn.addEventListener("keyup", (e) => e.stopPropagation());
        btn.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          cleanup({ restoreFocus: false });
          selectTab(idx, { focusTab: true });
        });
        btn.addEventListener("contextmenu", (e) => {
          e.preventDefault();
          e.stopPropagation();
          openTabContextMenu(e.clientX, e.clientY, idx);
        });
        btn.addEventListener("keydown", (e) => {
          e.stopPropagation();
          if (e.key === "ArrowDown") {
            e.preventDefault();
            const cur = optionButtons.indexOf(btn);
            const next = optionButtons[(cur + 1) % optionButtons.length];
            next?.focus({ preventScroll: false });
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            const cur = optionButtons.indexOf(btn);
            if (cur === 0 && searchInput) {
              searchInput.focus({ preventScroll: true });
            } else {
              const prev = optionButtons[(cur - 1 + optionButtons.length) % optionButtons.length];
              prev?.focus({ preventScroll: false });
            }
          } else if (e.key === "Home") {
            e.preventDefault();
            optionButtons[0]?.focus({ preventScroll: false });
          } else if (e.key === "End") {
            e.preventDefault();
            optionButtons[optionButtons.length - 1]?.focus({ preventScroll: false });
          } else if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            cleanup({ restoreFocus: false });
            selectTab(idx, { focusTab: true });
          }
        });

        listEl.appendChild(btn);
        optionButtons.push(btn);
      });

      if (matched === 0) {
        const empty = document.createElement("div");
        empty.className = "ts-tab-picker-empty";
        empty.textContent = strings.tabPickerEmpty;
        listEl.appendChild(empty);
      }
    };

    if (searchInput) {
      searchInput.addEventListener("input", () => {
        renderOptions(searchInput.value);
        positionPopover();
      });
      searchInput.addEventListener("keydown", (e) => {
        e.stopPropagation();
        if (e.key === "ArrowDown") {
          e.preventDefault();
          optionButtons[0]?.focus({ preventScroll: false });
        } else if (e.key === "ArrowUp") {
          e.preventDefault();
          optionButtons[optionButtons.length - 1]?.focus({ preventScroll: false });
        } else if (e.key === "Enter" && optionButtons.length > 0) {
          e.preventDefault();
          const targetIdx = Number(optionButtons[0].dataset.tabIndex);
          if (Number.isInteger(targetIdx)) {
            cleanup({ restoreFocus: false });
            selectTab(targetIdx, { focusTab: true });
          }
        }
      });
    }

    renderOptions("");
    document.body.appendChild(popover);

    let usedNativePopover = false;
    if (supportsPopover) {
      try {
        popover.showPopover();
        usedNativePopover = true;
      } catch {
        usedNativePopover = false;
      }
    }
    if (!usedNativePopover) {
      popover.classList.add("ts-tab-picker-popover--open");
    }

    positionPopover();
    triggerBtn?.setAttribute("aria-expanded", "true");
    shellEl?.setAttribute("data-open", "true");

    const selectedOpt = optionButtons.find((b) => b.getAttribute("aria-selected") === "true");
    selectedOpt?.scrollIntoView({ block: "nearest" });

    let closed = false;
    const onOutsidePointer = (evt) => {
      if (
        !popover.contains(evt.target) &&
        !triggerBtn?.contains(evt.target) &&
        !shellEl?.contains(evt.target)
      ) {
        cleanup({ restoreFocus: false });
      }
    };
    const onEscape = (evt) => {
      if (evt.key === "Escape") {
        evt.preventDefault();
        evt.stopPropagation();
        cleanup({ restoreFocus: true });
      }
    };
    const onWindowResize = () => {
      positionPopover();
    };

    const cleanup = ({ restoreFocus = false } = {}) => {
      if (closed) {
        return;
      }
      closed = true;
      window.removeEventListener("pointerdown", onOutsidePointer, true);
      window.removeEventListener("keydown", onEscape, true);
      window.removeEventListener("resize", onWindowResize);
      if (usedNativePopover) {
        try {
          if (popover.matches(":popover-open")) {
            popover.hidePopover();
          }
        } catch {
          // Ignore
        }
      }
      popover.classList.remove("ts-tab-picker-popover--open");
      popover.remove();
      triggerBtn?.setAttribute("aria-expanded", "false");
      shellEl?.removeAttribute("data-open");
      tabPickerCleanup = null;
      if (restoreFocus && triggerBtn && typeof triggerBtn.focus === "function") {
        triggerBtn.focus({ preventScroll: true });
      }
    };
    cleanup.triggerBtn = triggerBtn;

    window.addEventListener("pointerdown", onOutsidePointer, true);
    window.addEventListener("keydown", onEscape, true);
    window.addEventListener("resize", onWindowResize);
    tabPickerCleanup = cleanup;

    if (searchInput) {
      searchInput.focus({ preventScroll: true });
    } else if (keyboardOpen) {
      (selectedOpt || optionButtons[0])?.focus({ preventScroll: false });
    }
  }

  function renderTabBar({ focusTabIndex = null } = {}) {
    const mode = getEffectiveTabDisplayMode();
    tablistWrap.dataset.tabMode = mode;
    updateTabViewButton(mode);

    tablist.innerHTML = "";
    tabElements = [];
    // Clear previous mode-specific sibling controls while preserving tablist and btnAddTab
    for (const child of [...tablistWrap.children]) {
      if (child !== tablist && child !== btnAddTab) {
        child.remove();
      }
    }

    const snapshot = getTabSnapshotList();

    if (mode === "combo") {
      tablist.style.display = "none";
      tablist.removeAttribute("role");

      const btnPrev = document.createElement("button");
      btnPrev.type = "button";
      btnPrev.className = "ts-tab-nav-btn";
      btnPrev.textContent = "‹";
      btnPrev.title = strings.tabPrevTitle;
      btnPrev.setAttribute("aria-label", strings.tabPrevTitle);
      btnPrev.disabled = tabs.length <= 1;
      btnPrev.addEventListener("pointerdown", (e) => e.stopPropagation());
      btnPrev.addEventListener("keydown", (e) => e.stopPropagation());
      btnPrev.addEventListener("keyup", (e) => e.stopPropagation());
      btnPrev.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (tabs.length > 1) {
          selectTab((selectedTabIndex - 1 + tabs.length) % tabs.length, { focusTab: false });
        }
      });

      const tab = tabs[selectedTabIndex];
      const comboShell = document.createElement("div");
      comboShell.className = "ts-tab-combo-shell";
      if (tab.colors?.activeBg) {
        comboShell.style.setProperty("--ts-tab-accent", tab.colors.activeBg);
      }

      const linkBtn = createTabLinkBadge(tab, selectedTabIndex, "ts-tab-combo-link", true);
      if (linkBtn) {
        comboShell.appendChild(linkBtn);
      }

      const trigger = document.createElement("button");
      trigger.type = "button";
      trigger.id = tab.id;
      trigger.className = "ts-tab-combo-trigger";
      trigger.setAttribute("role", "combobox");
      trigger.setAttribute("aria-haspopup", "listbox");
      trigger.setAttribute("aria-expanded", "false");
      trigger.setAttribute("aria-label", `${strings.tabPickerLabel}: ${tab.name}`);
      trigger.title = strings.tabComboTitle(tab.name, selectedTabIndex + 1, tabs.length);

      if (tab.colors?.activeBg) {
        const dotEl = document.createElement("span");
        dotEl.className = "ts-tab-dot";
        dotEl.setAttribute("aria-hidden", "true");
        trigger.appendChild(dotEl);
      }

      const labelEl = document.createElement("span");
      labelEl.className = "ts-tab-label";
      labelEl.textContent = tab.name;
      trigger.appendChild(labelEl);

      const countEl = document.createElement("span");
      countEl.className = "ts-tab-count";
      const expanded = expandTagItems(snapshot[selectedTabIndex]?.items ?? []);
      const activeCount = expanded.filter((it) => it.active !== false).length;
      countEl.textContent = expanded.length > 0 ? `${activeCount}/${expanded.length}` : "0";
      trigger.appendChild(countEl);

      if (tabs.length > 1) {
        const posEl = document.createElement("span");
        posEl.className = "ts-tab-combo-pos";
        posEl.textContent = `${selectedTabIndex + 1}/${tabs.length}`;
        trigger.appendChild(posEl);
      }

      trigger.appendChild(createChevronIcon());

      trigger.addEventListener("pointerdown", (e) => {
        if (trigger.dataset.editing !== "true") {
          e.stopPropagation();
        }
      });
      trigger.addEventListener("click", (e) => {
        if (trigger.dataset.editing === "true") {
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        openTabPicker(comboShell, { triggerBtn: trigger, shellEl: comboShell, keyboardOpen: e.detail === 0 });
      });
      trigger.addEventListener("dblclick", (e) => {
        e.preventDefault();
        e.stopPropagation();
        closeTabPicker({ restoreFocus: false });
        startTabRename(selectedTabIndex);
      });
      trigger.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        e.stopPropagation();
        openTabContextMenu(e.clientX, e.clientY, selectedTabIndex);
      });
      trigger.addEventListener("keydown", (e) => {
        if (trigger.dataset.editing === "true") {
          return;
        }
        e.stopPropagation();
        if (e.altKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
          e.preventDefault();
          const target = e.key === "ArrowLeft" ? selectedTabIndex - 1 : selectedTabIndex + 2;
          moveTab(selectedTabIndex, target, { focusMoved: true });
        } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          openTabPicker(comboShell, { triggerBtn: trigger, shellEl: comboShell, keyboardOpen: true });
        } else if (e.key === "ArrowLeft") {
          e.preventDefault();
          selectTab((selectedTabIndex - 1 + tabs.length) % tabs.length, { focusTab: true });
        } else if (e.key === "ArrowRight") {
          e.preventDefault();
          selectTab((selectedTabIndex + 1) % tabs.length, { focusTab: true });
        } else if (e.key === "Home") {
          e.preventDefault();
          selectTab(0, { focusTab: true });
        } else if (e.key === "End") {
          e.preventDefault();
          selectTab(tabs.length - 1, { focusTab: true });
        } else if (e.key === "F2") {
          e.preventDefault();
          startTabRename(selectedTabIndex);
        } else if (e.key === "Delete" && tabs.length > 1) {
          e.preventDefault();
          deleteTab(selectedTabIndex, { focusRemaining: true });
        }
      });
      trigger.addEventListener("keyup", (e) => e.stopPropagation());

      const btnNext = document.createElement("button");
      btnNext.type = "button";
      btnNext.className = "ts-tab-nav-btn";
      btnNext.textContent = "›";
      btnNext.title = strings.tabNextTitle;
      btnNext.setAttribute("aria-label", strings.tabNextTitle);
      btnNext.disabled = tabs.length <= 1;
      btnNext.addEventListener("pointerdown", (e) => e.stopPropagation());
      btnNext.addEventListener("keydown", (e) => e.stopPropagation());
      btnNext.addEventListener("keyup", (e) => e.stopPropagation());
      btnNext.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (tabs.length > 1) {
          selectTab((selectedTabIndex + 1) % tabs.length, { focusTab: false });
        }
      });

      comboShell.appendChild(trigger);
      tablistWrap.insertBefore(btnPrev, btnAddTab);
      tablistWrap.insertBefore(comboShell, btnAddTab);
      tablistWrap.insertBefore(btnNext, btnAddTab);
      tabElements[selectedTabIndex] = trigger;

      scrollArea.setAttribute("aria-labelledby", trigger.id);
      if (focusTabIndex !== null && tabElements[focusTabIndex]) {
        tabElements[focusTabIndex].focus({ preventScroll: true });
      }
      refreshTabOverflowObserver();
      return;
    }

    tablist.style.display = "";
    tablist.setAttribute("role", "tablist");

    tabs.forEach((tab, idx) => {
      const isSelected = idx === selectedTabIndex;
      const tabEl = document.createElement("button");
      tabEl.type = "button";
      tabEl.id = tab.id;
      tabEl.className = "ts-tab";
      tabEl.setAttribute("role", "tab");
      tabEl.setAttribute("aria-selected", isSelected ? "true" : "false");
      tabEl.tabIndex = isSelected ? 0 : -1;
      tabEl.title = strings.tabTooltip(tab.name);

      if (tab.colors?.activeBg) {
        tabEl.style.setProperty("--ts-tab-accent", tab.colors.activeBg);
        const dotEl = document.createElement("span");
        dotEl.className = "ts-tab-dot";
        dotEl.setAttribute("aria-hidden", "true");
        tabEl.appendChild(dotEl);
      }

      const labelEl = document.createElement("span");
      labelEl.className = "ts-tab-label";
      labelEl.textContent = tab.name;

      const linkBadge = createTabLinkBadge(tab, idx);
      if (linkBadge) {
        tabEl.appendChild(linkBadge);
      }

      const countEl = document.createElement("span");
      countEl.className = "ts-tab-count";
      const expanded = expandTagItems(snapshot[idx]?.items ?? []);
      const activeCount = expanded.filter((it) => it.active !== false).length;
      countEl.textContent = expanded.length > 0 ? `${activeCount}/${expanded.length}` : "0";

      tabEl.appendChild(labelEl);
      tabEl.appendChild(countEl);

      if (tabs.length > 1) {
        const closeBtn = document.createElement("span");
        closeBtn.className = "ts-tab-close";
        closeBtn.setAttribute("role", "button");
        closeBtn.setAttribute("aria-label", strings.removeTabTitle(tab.name));
        closeBtn.title = strings.removeTabTitle(tab.name);
        closeBtn.textContent = "×";
        closeBtn.addEventListener("pointerdown", (e) => e.stopPropagation());
        closeBtn.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          deleteTab(idx);
        });
        tabEl.appendChild(closeBtn);
      }

      let ignoreClickAfterDrag = false;

      tabEl.addEventListener("pointerdown", (e) => {
        if (e.button !== 0 || tabEl.dataset.editing === "true" || activeTabDrag) {
          return;
        }
        if (
          e.target &&
          (e.target.classList?.contains("ts-tab-close") || e.target.classList?.contains("ts-tab-link-badge"))
        ) {
          return;
        }
        e.stopPropagation();

        if (tabs.length <= 1) {
          return;
        }

        const pointerId = e.pointerId;
        const startX = e.clientX;
        const startY = e.clientY;
        let dragging = false;
        let dropTargetIdx = idx;

        const clearDropClasses = () => {
          for (const el of tabElements) {
            el.classList.remove("ts-tab-drop-before", "ts-tab-drop-after");
          }
        };

        const cleanupTabDrag = ({ cancelled = false } = {}) => {
          window.removeEventListener("pointermove", onMove, true);
          window.removeEventListener("pointerup", onUp, true);
          window.removeEventListener("pointercancel", onCancel, true);
          window.removeEventListener("keydown", onDragEsc, true);
          tabEl.removeEventListener("lostpointercapture", onLost);
          clearDropClasses();
          tabEl.classList.remove("ts-tab-dragging");
          if (dragging) {
            try {
              if (tabEl.hasPointerCapture?.(pointerId)) {
                tabEl.releasePointerCapture(pointerId);
              }
            } catch {
              // Ignore
            }
            ignoreClickAfterDrag = true;
            setTimeout(() => {
              ignoreClickAfterDrag = false;
            }, 50);
            if (cancelled) {
              announce(strings.announcedCancel);
            }
          }
          activeTabDrag = null;
        };

        const onMove = (moveEvt) => {
          if (moveEvt.pointerId !== pointerId) {
            return;
          }
          const dist = Math.abs(moveEvt.clientX - startX) + Math.abs(moveEvt.clientY - startY);
          if (!dragging) {
            if (dist < DRAG_THRESHOLD_PX) {
              return;
            }
            dragging = true;
            activeTabDrag = cleanupTabDrag;
            tabEl.classList.add("ts-tab-dragging");
            try {
              tabEl.setPointerCapture?.(pointerId);
            } catch {
              // Ignore
            }
          }

          clearDropClasses();
          dropTargetIdx = tabs.length;
          for (let i = 0; i < tabElements.length; i += 1) {
            const rect = tabElements[i].getBoundingClientRect();
            const midX = rect.left + rect.width / 2;
            if (moveEvt.clientX < midX) {
              dropTargetIdx = i;
              break;
            }
          }
          if (dropTargetIdx !== idx && dropTargetIdx !== idx + 1) {
            if (dropTargetIdx >= tabElements.length) {
              tabElements[tabElements.length - 1]?.classList.add("ts-tab-drop-after");
            } else {
              tabElements[dropTargetIdx]?.classList.add("ts-tab-drop-before");
            }
          }
        };

        const onUp = (upEvt) => {
          if (upEvt.pointerId !== pointerId) {
            return;
          }
          const wasDragging = dragging;
          const target = dropTargetIdx;
          cleanupTabDrag({ cancelled: false });
          if (wasDragging) {
            moveTab(idx, target, { focusMoved: false });
          }
        };

        const onCancel = (cancelEvt) => {
          if (cancelEvt.pointerId !== pointerId) {
            return;
          }
          cleanupTabDrag({ cancelled: true });
        };

        const onLost = () => {
          if (dragging) {
            cleanupTabDrag({ cancelled: true });
          }
        };

        const onDragEsc = (keyEvt) => {
          if (keyEvt.key === "Escape" && dragging) {
            keyEvt.preventDefault();
            keyEvt.stopPropagation();
            cleanupTabDrag({ cancelled: true });
          }
        };

        window.addEventListener("pointermove", onMove, true);
        window.addEventListener("pointerup", onUp, true);
        window.addEventListener("pointercancel", onCancel, true);
        window.addEventListener("keydown", onDragEsc, true);
        tabEl.addEventListener("lostpointercapture", onLost);
      });

      tabEl.addEventListener("click", (e) => {
        if (tabEl.dataset.editing === "true") {
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        if (ignoreClickAfterDrag) {
          ignoreClickAfterDrag = false;
          return;
        }
        selectTab(idx);
      });

      tabEl.addEventListener("dblclick", (e) => {
        if (
          e.target &&
          (e.target.classList?.contains("ts-tab-close") || e.target.classList?.contains("ts-tab-link-badge"))
        ) {
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        startTabRename(idx);
      });

      tabEl.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        e.stopPropagation();
        openTabContextMenu(e.clientX, e.clientY, idx);
      });

      tabEl.addEventListener("keydown", (e) => {
        if (tabEl.dataset.editing === "true") {
          return;
        }
        e.stopPropagation();
        if (e.altKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
          e.preventDefault();
          const target = e.key === "ArrowLeft" ? idx - 1 : idx + 2;
          moveTab(idx, target, { focusMoved: true });
        } else if (e.key === "ArrowLeft") {
          e.preventDefault();
          selectTab((idx - 1 + tabs.length) % tabs.length, { focusTab: true });
        } else if (e.key === "ArrowRight") {
          e.preventDefault();
          selectTab((idx + 1) % tabs.length, { focusTab: true });
        } else if (e.key === "Home") {
          e.preventDefault();
          selectTab(0, { focusTab: true });
        } else if (e.key === "End") {
          e.preventDefault();
          selectTab(tabs.length - 1, { focusTab: true });
        } else if (e.key === "F2") {
          e.preventDefault();
          startTabRename(idx);
        } else if (e.key === "Delete" && tabs.length > 1) {
          e.preventDefault();
          deleteTab(idx, { focusRemaining: true });
        }
      });

      tabEl.addEventListener("keyup", (e) => e.stopPropagation());

      tablist.appendChild(tabEl);
      tabElements.push(tabEl);
    });

    const selectedEl = tabElements[selectedTabIndex];
    if (selectedEl) {
      scrollArea.setAttribute("aria-labelledby", selectedEl.id);
      selectedEl.scrollIntoView({ block: "nearest", inline: "nearest" });
      if (focusTabIndex !== null && tabElements[focusTabIndex]) {
        tabElements[focusTabIndex].focus({ preventScroll: true });
      }
    }
    refreshTabOverflowObserver();
  }

  const addRawTokens = (rawTokens, { emit = true } = {}) => {
    const dedupe = getDeduplicateEnabled();
    const parsed = parseTagStates(rawTokens, { preserveGroups: false, deduplicate: dedupe });
    if (parsed.length === 0) {
      return false;
    }

    const existing = new Map();
    for (const p of pills) {
      existing.set(normalizeTagKey(p.tag), p);
    }

    const preserveGroups = isPreserveGroupsEnabled() || pills.some((p) => p.group > 0);
    const targetGroup = preserveGroups && pills.length > 0 ? Math.max(...pills.map((p) => p.group)) : 0;
    let changed = false;

    for (const item of parsed) {
      const key = normalizeTagKey(item.tag);
      const itemState = resolveTagState(item);
      if (dedupe && existing.has(key)) {
        const pill = existing.get(key);
        if (itemState === "active" && resolveTagState(pill) === "inactive") {
          pill.state = "active";
          pill.active = true;
          applyPillVisualState(pill);
          changed = true;
        }
        continue;
      }
      const created = createPill({ ...item, group: targetGroup });
      if (dedupe) {
        existing.set(key, created);
      }
      changed = true;
    }

    if (changed) {
      updateFooterAndInput();
      if (emit) {
        notifyValueChange();
      }
    }
    return changed;
  };

  const flushQuickInput = () => {
    if (rawMode) {
      return false;
    }
    const pending = quickInput.value;
    if (!pending.trim()) {
      if (pending) {
        quickInput.value = "";
        updateFooterAndInput();
      }
      return false;
    }
    quickInput.value = "";
    const added = addRawTokens(pending, { emit: true });
    updateFooterAndInput();
    quickInput.scrollIntoView({ block: "nearest", inline: "nearest" });
    return added;
  };

  quickInput.addEventListener("input", () => {
    if (rawMode) {
      return;
    }
    const val = quickInput.value;
    const splitAt = findLastTopLevelDelimiter(val);
    if (splitAt === -1) {
      notifyValueChange();
      quickInput.scrollIntoView({ block: "nearest", inline: "nearest" });
      return;
    }

    const toCommit = val.slice(0, splitAt);
    const remainder = val.slice(splitAt + 1).replace(/^\s+/, "");
    quickInput.value = remainder;
    if (toCommit.trim()) {
      addRawTokens(toCommit, { emit: false });
    }
    notifyValueChange();
    quickInput.scrollIntoView({ block: "nearest", inline: "nearest" });
  });

  quickInput.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Enter") {
      e.preventDefault();
      flushQuickInput();
    } else if (e.key === "Backspace" && !quickInput.value && pills.length > 0) {
      e.preventDefault();
      removePill(pills[pills.length - 1]);
    }
  });

  quickInput.addEventListener("keyup", (e) => e.stopPropagation());
  quickInput.addEventListener("pointerdown", (e) => e.stopPropagation());

  rawEdit.addEventListener("input", () => {
    if (!rawMode || syncing) {
      return;
    }
    notifyValueChange();
  });
  rawEdit.addEventListener("keydown", (e) => e.stopPropagation());
  rawEdit.addEventListener("keyup", (e) => e.stopPropagation());
  rawEdit.addEventListener("pointerdown", (e) => e.stopPropagation());

  const setRawMode = (enabled) => {
    const next = Boolean(enabled);
    if (next === rawMode) {
      return;
    }
    if (next) {
      closeGroupPopover({ restoreFocus: false });
      flushQuickInput();
      syncActiveTabFromUI();
      const activeItems = tabs[selectedTabIndex]?.items ?? [];
      const preserveGroups =
        isPreserveGroupsEnabled() || activeItems.some((it) => (Number(it.group) || 0) > 0);
      rawEdit.value = formatTabRawEditorText(activeItems, { preserveGroups });
      rawMode = true;
      scrollArea.style.display = "none";
      rawEdit.style.display = "block";
      modeToggle.setAttribute("aria-pressed", "true");
      updateFooterAndInput();
      rawEdit.focus();
    } else {
      syncing = true;
      try {
        quickInput.value = "";
        rebuildPillsFromText(rawEdit.value);
        syncActiveTabFromUI();
      } finally {
        syncing = false;
      }
      rawMode = false;
      rawEdit.style.display = "none";
      scrollArea.style.display = "block";
      modeToggle.setAttribute("aria-pressed", "false");
      notifyValueChange();
      quickInput.focus();
    }
  };

  const closeColorPopover = ({ restoreFocus = false } = {}) => {
    if (colorPopoverCleanup) {
      colorPopoverCleanup({ restoreFocus });
    }
  };

  const openColorPopover = ({ initialScope = "tab", targetTabIndex = null } = {}) => {
    if (colorPopoverCleanup) {
      closeColorPopover({ restoreFocus: true });
      return;
    }
    closeContextMenu();
    closeTabPicker({ restoreFocus: false });
    closeGroupPopover({ restoreFocus: false });

    const tabIdx = Math.max(
      0,
      Math.min(targetTabIndex ?? selectedTabIndex, Math.max(0, tabs.length - 1)),
    );
    let scope = initialScope === "node" ? "node" : "tab";

    const popover = document.createElement("div");
    popover.className = "ts-color-popover";
    popover.setAttribute("role", "dialog");
    popover.setAttribute("aria-label", strings.customizeColorsTitle);

    const supportsPopover =
      typeof HTMLElement !== "undefined" && Object.hasOwn(HTMLElement.prototype, "popover");
    if (supportsPopover) {
      popover.setAttribute("popover", "manual");
    }

    const header = document.createElement("div");
    header.className = "ts-color-popover-header";

    const titleSpan = document.createElement("span");
    titleSpan.textContent = "Tag & Switch Colors";

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "ts-color-popover-close";
    closeBtn.textContent = "×";
    closeBtn.title = "Close";
    closeBtn.setAttribute("aria-label", "Close color settings");

    header.appendChild(titleSpan);
    header.appendChild(closeBtn);
    popover.appendChild(header);

    const scopeBar = document.createElement("div");
    scopeBar.className = "ts-color-scope";
    scopeBar.setAttribute("role", "group");
    scopeBar.setAttribute("aria-label", "Color scope");

    const tabScopeLabel = `Tab: ${tabs[tabIdx]?.name ?? DEFAULT_TAB_NAME}`;
    const btnScopeTab = document.createElement("button");
    btnScopeTab.type = "button";
    btnScopeTab.className = "ts-color-scope-btn";
    btnScopeTab.textContent = tabScopeLabel;
    btnScopeTab.title = tabScopeLabel;

    const btnScopeNode = document.createElement("button");
    btnScopeNode.type = "button";
    btnScopeNode.className = "ts-color-scope-btn";
    btnScopeNode.textContent = "Node default";
    btnScopeNode.title = "Default colors for tabs in this node without dedicated colors";

    scopeBar.appendChild(btnScopeTab);
    scopeBar.appendChild(btnScopeNode);
    popover.appendChild(scopeBar);

    const presetsRow = document.createElement("div");
    presetsRow.className = "ts-color-presets";
    presetsRow.setAttribute("role", "group");
    presetsRow.setAttribute("aria-label", "Color presets");

    const presetButtons = [];
    const inputByKey = new Map();
    const hexByKey = new Map();

    const getEffectiveForScope = () => {
      const globalColors = getGlobalColors();
      const nodeColors = node?.properties?.ts_colors;
      if (scope === "tab") {
        return resolveEffectiveColors(nodeColors, globalColors, tabs[tabIdx]?.colors);
      }
      return resolveEffectiveColors(nodeColors, globalColors);
    };

    const btnReset = createToolbarButton("Reset tab", "Clear this tab's dedicated colors");
    const btnPromote = createToolbarButton("Set as node default", "Apply these colors as node default");

    const syncPopoverControls = () => {
      btnScopeTab.setAttribute("aria-pressed", scope === "tab" ? "true" : "false");
      btnScopeNode.setAttribute("aria-pressed", scope === "node" ? "true" : "false");

      if (scope === "tab") {
        btnReset.textContent = "Reset tab";
        btnReset.title = "Clear this tab's dedicated colors";
        btnPromote.textContent = "Set as node default";
        btnPromote.title = "Use this tab's colors as the node default";
      } else {
        btnReset.textContent = "Reset to global";
        btnReset.title = "Clear node color overrides";
        btnPromote.textContent = "Save as global";
        btnPromote.title = "Apply these colors to all Tag Selector nodes";
      }

      const effective = getEffectiveForScope();
      for (const field of COLOR_FIELDS) {
        const val = effective[field.key];
        const inp = inputByKey.get(field.key);
        const hexEl = hexByKey.get(field.key);
        if (inp) {
          inp.value = val;
        }
        if (hexEl) {
          hexEl.textContent = val;
        }
      }
      presetButtons.forEach(({ btn, preset }) => {
        const matches =
          effective.activeBg === preset.activeBg && effective.activeText === preset.activeText;
        btn.setAttribute("aria-pressed", matches ? "true" : "false");
      });
    };

    const updateScopedColors = (patch) => {
      if (scope === "tab") {
        const targetTab = tabs[tabIdx];
        if (!targetTab) {
          return;
        }
        const next = sanitizeNodeColors({ ...(targetTab.colors || {}), ...patch });
        targetTab.colors = Object.keys(next).length > 0 ? next : null;
        syncTabColorsToProperties();
        applyActiveTabTheme();
        renderTabBar();
        syncPopoverControls();
        node?.setDirtyCanvas?.(true, false);
        return;
      }

      if (!node.properties || typeof node.properties !== "object") {
        node.properties = {};
      }
      const next = sanitizeNodeColors({ ...(node.properties.ts_colors || {}), ...patch });
      if (Object.keys(next).length > 0) {
        node.properties.ts_colors = next;
      } else {
        delete node.properties.ts_colors;
      }
      applyNodeColors(root, next);
      syncPopoverControls();
      node?.setDirtyCanvas?.(true, false);
    };

    btnScopeTab.addEventListener("pointerdown", (e) => e.stopPropagation());
    btnScopeTab.addEventListener("click", (e) => {
      e.stopPropagation();
      scope = "tab";
      syncPopoverControls();
    });

    btnScopeNode.addEventListener("pointerdown", (e) => e.stopPropagation());
    btnScopeNode.addEventListener("click", (e) => {
      e.stopPropagation();
      scope = "node";
      syncPopoverControls();
    });

    for (const preset of THEME_PRESETS) {
      const swatch = document.createElement("button");
      swatch.type = "button";
      swatch.className = "ts-color-preset-swatch";
      swatch.title = preset.name;
      swatch.setAttribute("aria-label", `${preset.name} preset`);
      swatch.style.backgroundColor = preset.activeBg;
      swatch.addEventListener("pointerdown", (e) => e.stopPropagation());
      swatch.addEventListener("click", (e) => {
        e.stopPropagation();
        updateScopedColors({ activeBg: preset.activeBg, activeText: preset.activeText });
      });
      presetsRow.appendChild(swatch);
      presetButtons.push({ btn: swatch, preset });
    }

    const randomBtn = document.createElement("button");
    randomBtn.type = "button";
    randomBtn.className = "ts-color-random-btn";
    randomBtn.textContent = "🎲";
    randomBtn.title = "Pick random color";
    randomBtn.setAttribute("aria-label", "Pick random color");
    randomBtn.addEventListener("pointerdown", (e) => e.stopPropagation());
    randomBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const current = getEffectiveForScope();
      const picked = pickRandomTabColor(current.activeBg ? [current.activeBg] : []);
      updateScopedColors(picked);
    });
    presetsRow.appendChild(randomBtn);

    popover.appendChild(presetsRow);

    const rowsEl = document.createElement("div");
    rowsEl.className = "ts-color-rows";

    for (const field of COLOR_FIELDS) {
      const row = document.createElement("label");
      row.className = "ts-color-row";

      const labelText = document.createElement("span");
      labelText.className = "ts-color-row-label";
      labelText.textContent = field.label;

      const control = document.createElement("span");
      control.className = "ts-color-row-control";

      const input = document.createElement("input");
      input.type = "color";
      input.className = "ts-color-input";
      input.setAttribute("aria-label", field.label);

      const hexSpan = document.createElement("span");
      hexSpan.className = "ts-color-hex";

      input.addEventListener("pointerdown", (e) => e.stopPropagation());
      input.addEventListener("input", () => {
        const hex = normalizeHexColor(input.value);
        if (hex) {
          updateScopedColors({ [field.key]: hex });
        }
      });
      input.addEventListener("change", () => {
        const hex = normalizeHexColor(input.value);
        if (hex) {
          updateScopedColors({ [field.key]: hex });
        }
      });

      control.appendChild(input);
      control.appendChild(hexSpan);
      row.appendChild(labelText);
      row.appendChild(control);
      rowsEl.appendChild(row);

      inputByKey.set(field.key, input);
      hexByKey.set(field.key, hexSpan);
    }
    popover.appendChild(rowsEl);

    const randomRow = document.createElement("label");
    randomRow.className = "ts-color-checkbox-row";
    const randomCheckbox = document.createElement("input");
    randomCheckbox.type = "checkbox";
    randomCheckbox.checked = getRandomTabColorEnabled();
    randomCheckbox.addEventListener("pointerdown", (e) => e.stopPropagation());
    randomCheckbox.addEventListener("change", () => {
      setRandomTabColorEnabled(randomCheckbox.checked);
    });
    const randomLabelText = document.createElement("span");
    randomLabelText.textContent = "Random color on new tabs";
    randomRow.appendChild(randomCheckbox);
    randomRow.appendChild(randomLabelText);
    popover.appendChild(randomRow);

    const popFooter = document.createElement("div");
    popFooter.className = "ts-color-popover-footer";

    btnReset.addEventListener("click", (e) => {
      e.stopPropagation();
      if (scope === "tab") {
        if (tabs[tabIdx]) {
          tabs[tabIdx].colors = null;
        }
        syncTabColorsToProperties();
        applyActiveTabTheme();
        renderTabBar();
        syncPopoverControls();
        node?.setDirtyCanvas?.(true, false);
        return;
      }
      if (node?.properties) {
        delete node.properties.ts_colors;
      }
      applyNodeColors(root, null);
      syncPopoverControls();
      node?.setDirtyCanvas?.(true, false);
    });

    btnPromote.addEventListener("click", (e) => {
      e.stopPropagation();
      if (scope === "tab") {
        const effective = getEffectiveForScope();
        if (!node.properties || typeof node.properties !== "object") {
          node.properties = {};
        }
        node.properties.ts_colors = sanitizeNodeColors(effective);
        if (tabs[tabIdx]) {
          tabs[tabIdx].colors = null;
        }
        syncTabColorsToProperties();
        applyNodeColors(root, node.properties.ts_colors);
        applyActiveTabTheme();
        renderTabBar();
        syncPopoverControls();
        node?.setDirtyCanvas?.(true, false);
        return;
      }
      const effective = getEffectiveForScope();
      setGlobalColors(effective);
      if (node?.properties) {
        delete node.properties.ts_colors;
      }
      applyNodeColors(root, null);
      syncPopoverControls();
      node?.setDirtyCanvas?.(true, false);
    });

    popFooter.appendChild(btnReset);
    popFooter.appendChild(btnPromote);
    popover.appendChild(popFooter);

    syncPopoverControls();
    document.body.appendChild(popover);

    let usedNativePopover = false;
    if (supportsPopover) {
      try {
        popover.showPopover();
        usedNativePopover = true;
      } catch {
        usedNativePopover = false;
      }
    }
    if (!usedNativePopover) {
      popover.classList.add("ts-color-popover--open");
    }

    const anchorRect = btnColors.getBoundingClientRect();
    const popRect = popover.getBoundingClientRect();
    const left = Math.max(8, Math.min(anchorRect.right - popRect.width, window.innerWidth - popRect.width - 8));
    let top = anchorRect.bottom + 6;
    if (top + popRect.height > window.innerHeight - 8) {
      top = Math.max(8, anchorRect.top - popRect.height - 6);
    }
    popover.style.left = `${left}px`;
    popover.style.top = `${top}px`;

    btnColors.setAttribute("aria-expanded", "true");

    let closed = false;
    const onOutsidePointer = (evt) => {
      if (!popover.contains(evt.target) && !btnColors.contains(evt.target)) {
        cleanup({ restoreFocus: false });
      }
    };
    const onEscape = (evt) => {
      if (evt.key === "Escape") {
        evt.preventDefault();
        evt.stopPropagation();
        cleanup({ restoreFocus: true });
      }
    };

    const cleanup = ({ restoreFocus = false } = {}) => {
      if (closed) {
        return;
      }
      closed = true;
      window.removeEventListener("pointerdown", onOutsidePointer, true);
      window.removeEventListener("keydown", onEscape, true);
      if (usedNativePopover) {
        try {
          if (popover.matches(":popover-open")) {
            popover.hidePopover();
          }
        } catch {
          // Ignore
        }
      }
      popover.classList.remove("ts-color-popover--open");
      popover.remove();
      btnColors.setAttribute("aria-expanded", "false");
      colorPopoverCleanup = null;
      if (restoreFocus) {
        btnColors.focus({ preventScroll: true });
      }
    };

    closeBtn.addEventListener("pointerdown", (e) => e.stopPropagation());
    closeBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      cleanup({ restoreFocus: true });
    });

    window.addEventListener("pointerdown", onOutsidePointer, true);
    window.addEventListener("keydown", onEscape, true);
    colorPopoverCleanup = cleanup;
  };

  btnAddTab.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    addTab({ focusRename: true });
  });

  btnTabView.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    setNodeTabDisplayMode(nextTabDisplayMode(getEffectiveTabDisplayMode()));
  });

  btnColors.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    openColorPopover();
  });

  tablistWrap.addEventListener(
    "wheel",
    (event) => {
      if (event.ctrlKey) {
        app?.canvas?.processMouseWheel?.(event);
        return;
      }
      const mode = getEffectiveTabDisplayMode();
      if (mode !== "tabs") {
        if (tabs.length > 1) {
          const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
          if (delta !== 0) {
            event.stopPropagation();
            const now = performance.now();
            if (now >= tabWheelLockUntil) {
              tabWheelLockUntil = now + 90;
              const step = delta > 0 ? 1 : -1;
              selectTab((selectedTabIndex + step + tabs.length) % tabs.length, { focusTab: false });
            }
            return;
          }
        }
        app?.canvas?.processMouseWheel?.(event);
        return;
      }
      if (tablist.scrollWidth > tablist.clientWidth + 1) {
        const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
        if (delta !== 0) {
          tablist.scrollLeft += delta;
          event.stopPropagation();
          return;
        }
      }
      app?.canvas?.processMouseWheel?.(event);
    },
    { passive: true },
  );

  modeToggle.addEventListener("pointerdown", (e) => e.stopPropagation());
  modeToggle.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    setRawMode(!rawMode);
  });

  btnEnableAll.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    setAllPillsActive(true);
  });
  btnDisableAll.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    setAllPillsActive(false);
  });
  btnCopyActive.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    copyActiveTags();
  });
  btnPasteGroup.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    pasteClipboardAsGroup();
  });
  btnClearAll.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    clearAllTags();
  });
  btnAutoSync.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    toggleTabAutoSync(selectedTabIndex);
  });
  btnDeleteTab.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    deleteTab(selectedTabIndex, { focusRemaining: true });
  });

  scrollArea.addEventListener("pointerdown", (e) => {
    if (e.button === 0 && !rawMode && (e.target === scrollArea || e.target === chipsContainer)) {
      e.stopPropagation();
      requestAnimationFrame(() => quickInput.focus());
    }
  });

  attachWheelZoomHandler(scrollArea);
  attachWheelZoomHandler(rawEdit);
  forwardMiddleMouseToCanvas(root);

  const buildRootContextMenuEntries = () => {
    const { hasActive, hasInactive, hasNegative, hasAny, allActive, allNeg } = getStateFlags();
    const outputMode = getTabOutputMode();
    const displayMode = getEffectiveTabDisplayMode();
    return [
      {
        label: strings.menuEnableAll,
        disabled: rawMode || !hasInactive,
        onClick: () => setAllPillsActive(true),
      },
      {
        label: strings.menuDisableAll,
        disabled: rawMode || !hasActive,
        onClick: () => setAllPillsActive(false),
      },
      {
        label: strings.menuRemoveInactive,
        disabled: rawMode || !hasInactive,
        onClick: removeInactivePills,
      },
      {
        label: strings.menuRemoveNegative,
        disabled: rawMode || !hasNegative,
        onClick: removeNegativePills,
      },
      {
        label: strings.menuCopyActive,
        disabled: outputMode === "active_tab" ? !hasActive : allActive === 0,
        onClick: copyActiveTags,
      },
      {
        label: strings.menuCopyNegative,
        disabled: outputMode === "active_tab" ? !hasNegative : allNeg === 0,
        onClick: copyNegativeTags,
      },
      {
        label: strings.menuClearAll,
        disabled: !hasAny,
        onClick: clearAllTags,
      },
      { separator: true },
      {
        label: strings.menuNewGroup,
        disabled: rawMode,
        onClick: createNewGroupPill,
      },
      {
        label: strings.menuPasteGroup,
        onClick: pasteClipboardAsGroup,
      },
      {
        label: strings.menuNewTab,
        onClick: () => addTab({ focusRename: true }),
      },
      {
        label: strings.menuAutoTabInputs,
        checked: getAutoTabInputsEnabled(),
        onClick: () => setAutoTabInputsEnabled(!getAutoTabInputsEnabled()),
      },
      {
        label: strings.menuFetchActiveTabInput,
        disabled:
          !tabs[selectedTabIndex] ||
          !isTabInputConnected(tabs[selectedTabIndex]) ||
          tabs[selectedTabIndex].fetchState === "fetching",
        onClick: () => fetchTabFromUpstream(selectedTabIndex),
      },
      {
        label: strings.menuAutoSyncActiveTabInput,
        checked: Boolean(tabs[selectedTabIndex]?.autoSync),
        disabled: !(tabs[selectedTabIndex]?.inputName && findNodeInputForTab(tabs[selectedTabIndex])),
        onClick: () => toggleTabAutoSync(selectedTabIndex),
      },
      {
        label: strings.menuOutputAllTabs,
        checked: outputMode === "all_tabs",
        onClick: () => setTabOutputMode("all_tabs"),
      },
      {
        label: strings.menuOutputActiveTab,
        checked: outputMode === "active_tab",
        onClick: () => setTabOutputMode("active_tab"),
      },
      { separator: true },
      {
        label: strings.menuTabViewTabs,
        checked: displayMode === "tabs",
        onClick: () => setNodeTabDisplayMode("tabs"),
      },
      {
        label: strings.menuTabViewCombo,
        checked: displayMode === "combo",
        onClick: () => setNodeTabDisplayMode("combo"),
      },
      { separator: true },
      {
        label: strings.menuCustomizeColors,
        onClick: () => openColorPopover(),
      },
      {
        label: strings.menuRawMode,
        checked: rawMode,
        onClick: () => setRawMode(!rawMode),
      },
    ];
  };

  function openPillContextMenu(clientX, clientY, pill) {
    closeContextMenu();
    closeTabPicker({ restoreFocus: false });
    if (pill.isGroup) {
      const subs = pill.subTags || [];
      const groupState = resolveTagState(pill);
      const hasInactiveSub = groupState !== "active" || subs.some((s) => resolveTagState(s) === "inactive");
      const hasActiveSub = subs.some((s) => resolveTagState(s) === "active");
      const cleanup = mountContextMenu(
        clientX,
        clientY,
        [
          {
            label: strings.groupMenuEdit,
            onClick: () => openGroupPopover(pill),
          },
          {
            label:
              groupState === "negative"
                ? strings.groupMenuSetPositive
                : strings.groupMenuSetNegative,
            onClick: () => {
              pill.state = groupState === "negative" ? "active" : "negative";
              pill.active = pill.state === "active";
              applyPillVisualState(pill);
              notifyValueChange();
            },
          },
          {
            label: strings.groupMenuEnableAll,
            disabled: !hasInactiveSub,
            onClick: () => {
              pill.state = "active";
              pill.active = true;
              for (const s of subs) {
                if (resolveTagState(s) === "inactive") {
                  s.state = "active";
                  s.active = true;
                }
              }
              applyPillVisualState(pill);
              notifyValueChange();
            },
          },
          {
            label: strings.groupMenuDisableAll,
            disabled: !hasActiveSub,
            onClick: () => {
              for (const s of subs) {
                if (resolveTagState(s) === "active") {
                  s.state = "inactive";
                  s.active = false;
                }
              }
              applyPillVisualState(pill);
              notifyValueChange();
            },
          },
          {
            label: strings.groupMenuUngroup,
            disabled: subs.length === 0,
            onClick: () => ungroupPill(pill),
          },
          { separator: true },
          {
            label: strings.groupMenuRemove,
            onClick: () => removePill(pill),
          },
        ],
        () => {
          activeMenu = null;
        },
      );
      activeMenu = { cleanup };
      return;
    }

    const pillState = resolveTagState(pill);
    const cleanup = mountContextMenu(
      clientX,
      clientY,
      [
        {
          label:
            pillState === "negative"
              ? strings.pillMenuSetPositive
              : strings.pillMenuSetNegative,
          onClick: () => {
            pill.state = pillState === "negative" ? "active" : "negative";
            pill.active = pill.state === "active";
            applyPillVisualState(pill);
            notifyValueChange();
          },
        },
        {
          label: strings.menuConvertToGroup,
          onClick: () => convertPillToGroup(pill),
        },
        { separator: true },
        ...buildRootContextMenuEntries(),
      ],
      () => {
        activeMenu = null;
      },
    );
    activeMenu = { cleanup };
  }

  const openContextMenu = (clientX, clientY) => {
    closeContextMenu();
    closeTabPicker({ restoreFocus: false });
    const cleanup = mountContextMenu(
      clientX,
      clientY,
      buildRootContextMenuEntries(),
      () => {
        activeMenu = null;
      },
    );
    activeMenu = { cleanup };
  };

  root.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    e.stopPropagation();
    openContextMenu(e.clientX, e.clientY);
  });

  const setValue = (value) => {
    closeTabPicker({ restoreFocus: false });
    const raw = typeof value === "string" ? value : value == null ? "" : String(value);
    syncing = true;
    try {
      quickInput.value = "";
      const preserveGroups = isPreserveGroupsEnabled() || hasBlankLineGroups(raw);
      const dedupe = getDeduplicateEnabled();
      const parsed = parseTabbedTags(raw, { preserveGroups, deduplicate: dedupe });
      tabs = parsed.tabs.map((tab) => ({
        id: nextTabId(),
        name: sanitizeTabName(tab.name, DEFAULT_TAB_NAME),
        items: tab.items || [],
        colors: null,
        inputName: null,
        autoSync: tab.autoSync !== false,
        fetchState: "idle",
        fetchError: null,
      }));
      if (tabs.length === 0) {
        tabs = [{ id: nextTabId(), name: DEFAULT_TAB_NAME, items: [], colors: null, inputName: null, autoSync: true, fetchState: "idle", fetchError: null }];
      }
      selectedTabIndex = Math.max(0, Math.min(parsed.activeIndex || 0, tabs.length - 1));
      hydrateTabColorsFromProperties();
      hydrateTabInputsFromProperties();
      snapshotKnownTabLinks();
      applyActiveTabTheme();
      loadTabIntoUI(selectedTabIndex);
      renderTabBar();
      syncAllTabInputWatchers({ pullInitial: false });
      lastSerialized = formatCurrentRaw();
    } finally {
      syncing = false;
    }
    updateFooterAndInput();
  };

  const widget = node.addDOMWidget(inputName, "TAG_SELECTOR_WIDGET", root, {
    getValue: () => formatCurrentRaw(),
    setValue,
    getMinHeight: () => MIN_WIDGET_HEIGHT,
    hideOnZoom: false,
    selectOn: ["click", "focus"],
    hideInPanel: true,
  });

  widget.serializeValue = () => formatCurrentRaw();

  applyNodeColors(root, node?.properties?.ts_colors);
  if (typeof requestAnimationFrame === "function") {
    requestAnimationFrame(() => {
      hookOutputModeWidget();
      hookAutoTabInputsWidget();
      hookAdvancedWidgetOutlines();
      hydrateTabInputsFromProperties();
      removeLegacyInputs();
      if (getAutoTabInputsEnabled()) {
        for (const tab of tabs) {
          ensureTabNodeInput(tab);
        }
      }
      syncAllTabInputWatchers({ pullInitial: false });
      renderTabBar();
    });
  }

  if (node && !node._tsConfigureHooked) {
    node._tsConfigureHooked = true;
    const origOnConfigure = typeof node.onConfigure === "function" ? node.onConfigure.bind(node) : null;
    node.onConfigure = function (info) {
      nodeConfiguring = true;
      const res = origOnConfigure ? origOnConfigure(info) : undefined;
      applyNodeColors(root, node?.properties?.ts_colors);
      hydrateTabColorsFromProperties();
      hydrateTabInputsFromProperties();
      hookOutputModeWidget();
      hookAutoTabInputsWidget();
      hookAdvancedWidgetOutlines();
      if (getAutoTabInputsEnabled()) {
        for (const tab of tabs) {
          ensureTabNodeInput(tab);
        }
      }
      snapshotKnownTabLinks();
      applyActiveTabTheme();
      renderTabBar();
      syncAllTabInputWatchers({ pullInitial: false });
      updateFooterAndInput();
      if (typeof requestAnimationFrame === "function") {
        requestAnimationFrame(() => {
          removeLegacyInputs();
          snapshotKnownTabLinks();
          syncAllTabInputWatchers({ pullInitial: false });
          renderTabBar();
        });
      }
      setTimeout(() => {
        nodeConfiguring = false;
      }, 0);
      return res;
    };

    const origOnGraphConfigured =
      typeof node.onGraphConfigured === "function" ? node.onGraphConfigured.bind(node) : null;
    node.onGraphConfigured = function (...args) {
      const res = origOnGraphConfigured ? origOnGraphConfigured(...args) : undefined;
      nodeConfiguring = false;
      hydrateTabInputsFromProperties();
      removeLegacyInputs();
      hookAutoTabInputsWidget();
      hookAdvancedWidgetOutlines();
      snapshotKnownTabLinks();
      syncAllTabInputWatchers({ pullInitial: false });
      renderTabBar();
      return res;
    };

    const flushPendingReconciliations = () => {
      reconcileRafId = null;
      if (pendingReconcileTabIds.size === 0) {
        return;
      }
      const queuedIds = Array.from(pendingReconcileTabIds);
      pendingReconcileTabIds.clear();
      for (const tabId of queuedIds) {
        const tab = tabs.find((t) => t.id === tabId);
        if (!tab) {
          continue;
        }
        const inp = findNodeInputForTab(tab);
        if (inp?.link == null) {
          reconciledLinkIds.delete(tab.id);
          clearTabInputWatcher(tab.id);
          continue;
        }
        if (reconciledLinkIds.get(tab.id) === inp.link) {
          continue;
        }
        const link = resolveGraphLinkForNode(node, inp.link);
        const originNode = link ? resolveGraphNodeByIdForNode(node, link.origin_id) : null;
        const originCls = String(originNode?.comfyClass ?? originNode?.type ?? "");
        const upstream = resolveStaticUpstreamTextForLink(node, inp.link);
        if (!upstream && originCls === "PrimitiveNode") {
          continue;
        }
        reconciledLinkIds.set(tab.id, inp.link);
        reconcileTabConnection(tab);
      }
      renderTabBar();
      updateFooterAndInput();
    };

    const origOnConnectionsChange =
      typeof node.onConnectionsChange === "function" ? node.onConnectionsChange.bind(node) : null;
    node.onConnectionsChange = function (type, slotIndex, isConnected, linkInfo, ioSlot, ...rest) {
      const res = origOnConnectionsChange
        ? origOnConnectionsChange(type, slotIndex, isConnected, linkInfo, ioSlot, ...rest)
        : undefined;
      if (type === 1) {
        const matchingTab = tabs.find((t) => findNodeInputIndexForTab(t) === slotIndex) ?? null;
        if (matchingTab) {
          if (isConnected && !isGraphConfiguring()) {
            pendingReconcileTabIds.add(matchingTab.id);
            if (reconcileRafId === null && typeof requestAnimationFrame === "function") {
              reconcileRafId = requestAnimationFrame(flushPendingReconciliations);
            }
          } else if (!isConnected) {
            reconciledLinkIds.delete(matchingTab.id);
            pendingReconcileTabIds.delete(matchingTab.id);
            clearTabInputWatcher(matchingTab.id);
          }
        }
      }
      for (const tab of tabs) {
        if (!pendingReconcileTabIds.has(tab.id)) {
          syncUpstreamWatcherForTab(tab, { pullInitial: false });
        }
      }
      renderTabBar();
      updateFooterAndInput();
      return res;
    };

    const origGetExtraMenuOptions =
      typeof node.getExtraMenuOptions === "function" ? node.getExtraMenuOptions.bind(node) : null;
    node.getExtraMenuOptions = function (canvas, options) {
      const res = origGetExtraMenuOptions ? origGetExtraMenuOptions(canvas, options) : undefined;
      if (Array.isArray(options)) {
        const displayMode = getEffectiveTabDisplayMode();
        options.push(
          null,
          {
            content: `${getAutoTabInputsEnabled() ? "✓ " : ""}${strings.menuAutoTabInputs}`,
            callback: () => setAutoTabInputsEnabled(!getAutoTabInputsEnabled()),
          },
          null,
          {
            content: `${displayMode === "tabs" ? "✓ " : ""}${strings.menuTabViewTabs}`,
            callback: () => setNodeTabDisplayMode("tabs"),
          },
          {
            content: `${displayMode === "combo" ? "✓ " : ""}${strings.menuTabViewCombo}`,
            callback: () => setNodeTabDisplayMode("combo"),
          },
        );
      }
      return res;
    };

    const origOnExecuted = typeof node.onExecuted === "function" ? node.onExecuted.bind(node) : null;
    node.onExecuted = function (message, ...rest) {
      const res = origOnExecuted ? origOnExecuted(message, ...rest) : undefined;
      const payload = Array.isArray(message?.tab_inputs) ? message.tab_inputs[0] : null;
      if (payload && typeof payload === "object") {
        for (const tab of tabs) {
          if (!tab.autoSync) {
            continue;
          }
          const inp = findNodeInputForTab(tab);
          if (!inp || inp.link == null) {
            continue;
          }
          // Skip static writable inputs that are already live-synced
          if (resolveStaticUpstreamTextForLink(node, inp.link)) {
            continue;
          }
          const incoming =
            payload[tab.inputName] !== undefined
              ? payload[tab.inputName]
              : payload[tab.name];
          if (incoming !== undefined && incoming !== null) {
            applyIncomingTextToTab(tab, String(incoming));
          }
        }
      }
      return res;
    };
  }

  const resizeObserver = typeof ResizeObserver === "function"
    ? new ResizeObserver(() => {
      updateFooterAndInput();
      refreshTabOverflowObserver();
    })
    : null;
  resizeObserver?.observe(root);

  const baseOnRemove = typeof widget.onRemove === "function" ? widget.onRemove.bind(widget) : null;
  widget.onRemove = () => {
    closeContextMenu();
    closeColorPopover({ restoreFocus: false });
    closeGroupPopover({ restoreFocus: false });
    closeTabPicker({ restoreFocus: false });
    closeActiveConflictDialog();
    if (reconcileRafId !== null && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(reconcileRafId);
      reconcileRafId = null;
    }
    pendingReconcileTabIds.clear();
    reconciledLinkIds.clear();
    displayModeListeners.delete(onGlobalDisplayModeChange);
    negativeModifierListeners.delete(onNegativeModifierChange);
    for (const timer of fetchFeedbackTimers.values()) {
      clearTimeout(timer);
    }
    fetchFeedbackTimers.clear();
    for (const cancel of Array.from(activeFetchCleanups)) {
      cancel();
    }
    activeFetchCleanups.clear();
    clearAllTabInputWatchers();
    if (activeDrag) {
      activeDrag({ cancelled: true });
    }
    if (activeTabDrag) {
      activeTabDrag({ cancelled: true });
    }
    if (liveTimer) {
      clearTimeout(liveTimer);
      liveTimer = null;
    }
    if (copyFeedbackTimer) {
      clearTimeout(copyFeedbackTimer);
      copyFeedbackTimer = null;
    }
    if (pasteFeedbackTimer) {
      clearTimeout(pasteFeedbackTimer);
      pasteFeedbackTimer = null;
    }
    tabOverflowObserver?.disconnect();
    resizeObserver?.disconnect();
    baseOnRemove?.();
  };

  const initialDefault = inputData?.default ?? "";
  if (initialDefault) {
    setValue(initialDefault);
  } else {
    hydrateTabColorsFromProperties();
    hydrateTabInputsFromProperties();
    snapshotKnownTabLinks();
    applyActiveTabTheme();
    renderTabBar();
    syncAllTabInputWatchers({ pullInitial: false });
    updateFooterAndInput();
  }

  return {
    widget,
    minWidth: 440,
    minHeight: 165,
  };
}

app.registerExtension({
  name: "ComfyUI.TagSelector",

  settings: [
    ...COLOR_FIELDS.map((field) => ({
      id: field.settingId,
      name: field.label,
      type: createColorSettingRenderer(field.defaultValue, (hex) => applyGlobalColor(field.key, hex)),
      defaultValue: field.defaultValue,
      tooltip: field.tooltip,
      category: ["Tag Selector", "Appearance", field.label],
      onChange: (value) => applyGlobalColor(field.key, value),
    })),
    {
      id: RANDOM_TAB_COLOR_SETTING_ID,
      name: "Random color on new tabs",
      type: "boolean",
      defaultValue: false,
      tooltip: "Automatically assign a distinct high-contrast switch color whenever a new tag tab is created.",
      category: ["Tag Selector", "Appearance", "Random color on new tabs"],
    },
    {
      id: TAB_DISPLAY_MODE_SETTING_ID,
      name: "Tab bar display mode",
      type: "combo",
      defaultValue: DEFAULT_TAB_DISPLAY_MODE,
      options: [
        { value: "combo", text: "Combo box (‹ dropdown ›)" },
        { value: "tabs", text: "Tabs (scrollable row)" },
      ],
      tooltip: "Default tab navigation layout for Tag Selector nodes. Can also be overridden per node.",
      category: ["Tag Selector", "Appearance", "Tab bar display mode"],
      onChange: () => notifyDisplayModeListeners(),
    },
    {
      id: NEGATIVE_CLICK_MODIFIER_SETTING_ID,
      name: "Negative tag click modifier",
      type: "combo",
      defaultValue: DEFAULT_NEGATIVE_CLICK_MODIFIER,
      options: [
        { value: "ctrl", text: "Ctrl + Click (Cmd + Click on macOS)" },
        { value: "shift", text: "Shift + Click" },
        { value: "alt", text: "Alt + Click" },
      ],
      tooltip: "Modifier key held while clicking a tag pill (or pressing Space/Enter) to toggle it as a negative (!) tag.",
      category: ["Tag Selector", "Interaction", "Negative tag click modifier"],
      onChange: () => notifyNegativeModifierListeners(),
    },
  ],

  setup() {
    for (const field of COLOR_FIELDS) {
      applyGlobalColor(field.key, getSettingValue(field.settingId));
    }
  },

  getCustomWidgets() {
    return {
      TAG_SELECTOR_WIDGET(node, inputName, inputData) {
        return createTagSelectorWidget(node, inputName, inputData);
      },
    };
  },
});
