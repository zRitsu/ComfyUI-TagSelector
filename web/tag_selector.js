import { app } from "../../scripts/app.js";
import {
  DEFAULT_TAB_NAME,
  buildEffectiveReadonlyEntries,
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
  sanitizeGroupName,
  sanitizeTabName,
  setAllOverridesForEntries,
  stripTagToken,
  toggleOverrideForEntry,
} from "./tag_parser.js";
import {
  COLOR_FIELDS,
  RANDOM_TAB_COLOR_SETTING_ID,
  THEME_PRESETS,
  applyGlobalColor,
  applyNodeColors,
  applyTabColors,
  createColorSettingRenderer,
  normalizeHexColor,
  pickRandomTabColor,
  resolveEffectiveColors,
  sanitizeNodeColors,
  sanitizeTabColorsList,
} from "./tag_theme.js";

const STYLESHEET_ID = "comfyui-tag-selector-styles";
const CSS_URL = new URL("./tag_selector.css?v=3", import.meta.url).href;
const MIN_WIDGET_HEIGHT = 160;
const MIN_TEXT_WIDGET_HEIGHT = 120;
const DRAG_THRESHOLD_PX = 5;
const RESERVED_TAB_INPUT_NAMES = new Set([
  "clip",
  "tags",
  "text",
  "disabled_tags",
  "prefix",
  "suffix",
  "separator",
  "preserve_groups",
  "deduplicate",
  "tab_output_mode",
  "auto_tab_inputs",
]);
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
    const dedupe = dedupeWidget ? Boolean(dedupeWidget.value) : true;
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

    if (originSlot === rawSlot) {
      return {
        text: formatTagStates(items, { includeInactive: true, preserveGroups: preserve }),
        widget: tagsWidget,
        node: originNode,
        writable: false,
      };
    }
    if (originSlot === inactiveSlot) {
      const inactive = items.filter((it) => it.active === false).map((it) => ({ ...it, active: true }));
      return {
        text: formatTagStates(inactive, { includeInactive: false, preserveGroups: preserve }),
        widget: tagsWidget,
        node: originNode,
        writable: false,
      };
    }
    if (originSlot === activeSlot) {
      const active = items.filter((it) => it.active !== false);
      return {
        text: formatTagStates(active, { includeInactive: false, preserveGroups: preserve }),
        widget: tagsWidget,
        node: originNode,
        writable: false,
      };
    }
    return null;
  }

  if (cls === "TagSelectorText" || cls === "TagSelectorTextCLIPTextEncode") {
    const upstreamTextInp = originNode.inputs?.find((inp) => inp?.name === "text");
    if (upstreamTextInp?.link != null) {
      return null;
    }
    const textW = originNode.widgets?.find((w) => w?.name === "text");
    const disabledW = originNode.widgets?.find((w) => w?.name === "disabled_tags");
    if (!textW) {
      return null;
    }
    const effective = expandTagItems(
      buildEffectiveReadonlyEntries(String(textW.value ?? ""), String(disabledW?.value ?? "")),
    );
    const isClip = cls === "TagSelectorTextCLIPTextEncode";
    const activeSlot = isClip ? 1 : 0;
    const inactiveSlot = isClip ? 2 : 1;
    const rawSlot = isClip ? -1 : 2;

    if (originSlot === rawSlot) {
      return {
        text: formatTagStates(effective, { includeInactive: true }),
        widget: textW,
        node: originNode,
        writable: false,
      };
    }
    if (originSlot === inactiveSlot) {
      const inactive = effective.filter((it) => !it.active).map((it) => ({ ...it, active: true }));
      return {
        text: formatTagStates(inactive, { includeInactive: false }),
        widget: textW,
        node: originNode,
        writable: false,
      };
    }
    if (originSlot === activeSlot) {
      const active = effective.filter((it) => it.active);
      return {
        text: formatTagStates(active, { includeInactive: false }),
        widget: textW,
        node: originNode,
        writable: false,
      };
    }
    return null;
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
  rawPlaceholder: "Separate tags with commas; prefix '~' for disabled tags",
  toggleRawTitle: "Toggle between inline pills and raw text mode (✎)",
  customizeColorsTitle: "Customize font and tag switch colors",
  addTabLabel: "+",
  addTabTitle: "Add tag tab",
  removeTabTitle: (name) => `Delete tab '${name}'`,
  tabTooltip: (name) => `${name}\nClick: switch • Double-click or F2: rename • Drag or Alt+Arrows: reorder`,
  removeTagTitle: (tag) => `Remove '${tag}'`,
  activePillTitle: (tag) =>
    `Active tag: ${tag}\nClick: disable (~) • Double-click: edit • Drag or Alt+Arrows: reorder`,
  inactivePillTitle: (tag) =>
    `Disabled tag (~${tag}): excluded from active_tags\nClick: enable • Double-click: edit • Drag or Alt+Arrows: reorder`,
  groupPillTitle: (label, activeSub, totalSub, active) =>
    `Tag group (${active ? "on" : "off"}): ${label} (${activeSub}/${totalSub})\nClick: toggle group • Click ⋯ or double-click: edit sub-tags • Drag or Alt+Arrows: reorder`,
  groupMoreTitle: "Edit tags inside group (⋯)",
  countsSingle: (active, total) => `${active}/${total} active`,
  countsAllTabs: (curActive, curTotal, allActive, allTotal) => `${curActive}/${curTotal} · ${allActive}/${allTotal} all`,
  countsActiveTabOnly: (curActive, curTotal) => `${curActive}/${curTotal} (tab only)`,
  btnEnableAll: "All",
  btnEnableAllTitle: "Enable all tags in current tab",
  btnDisableAll: "None",
  btnDisableAllTitle: "Disable all tags (~) in current tab",
  btnCopyActive: "Copy",
  btnCopyActiveTitle: "Copy active tags",
  btnPasteGroup: "Paste Grp",
  btnPasteGroupTitle: "Paste clipboard tags as a new tag group",
  btnClearAll: "Clear",
  btnClearAllTitle: "Clear tags in current tab",
  menuEnableAll: "Enable all tags",
  menuDisableAll: "Disable all tags",
  menuRemoveInactive: "Remove disabled tags",
  menuCopyActive: "Copy active tags",
  menuClearAll: "Clear current tab",
  menuNewTab: "New tab",
  menuNewGroup: "New tag group",
  menuPasteGroup: "Paste as tag group",
  menuConvertToGroup: "Convert to tag group",
  groupMenuEdit: "Edit tags in group…",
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
  tabMenuColors: "Tab colors…",
  tabMenuRandomizeColor: "Randomize tab color",
  tabMenuEnableAll: "Enable all in tab",
  tabMenuDisableAll: "Disable all in tab",
  tabMenuMoveLeft: "Move left",
  tabMenuMoveRight: "Move right",
  tabMenuDelete: "Delete tab",
  announcedMove: (tag, pos, total) => `Moved ${tag} to position ${pos} of ${total}`,
  announcedTabMove: (name, pos, total) => `Moved tab ${name} to position ${pos} of ${total}`,
  announcedCancel: "Reorder cancelled",
  readonlyEmptyHint: "Type tags above — read-only toggles appear here",
  readonlyConnectedEmptyHint: "Connected — run workflow to load tags from input",
  readonlyLinkedBadge: "Linked",
  readonlyLinkedBadgeTitle: "Reading tags from connected text input",
  readonlyActivePillTitle: (tag) => `Active tag: ${tag}\nClick to disable (~)`,
  readonlyInactivePillTitle: (tag) => `Disabled tag (~${tag}): excluded from active_tags\nClick to enable`,
  readonlyGroupPillTitle: (label, activeSub, totalSub, active) =>
    `Tag group (${active ? "on" : "off"}): ${label} (${activeSub}/${totalSub})\nClick to toggle group`,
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

  footerActions.appendChild(btnEnableAll);
  footerActions.appendChild(btnDisableAll);
  footerActions.appendChild(btnCopyActive);
  footerActions.appendChild(btnPasteGroup);
  footerActions.appendChild(btnClearAll);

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
  let tabs = [{ id: nextTabId(), name: DEFAULT_TAB_NAME, items: [], colors: null, inputName: null }];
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
    const list = tabs.map((tab) => (tab.inputName ? { name: tab.inputName } : null));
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

  const applyIncomingTextToTab = (tab, incomingText) => {
    if (!tab) {
      return;
    }
    const text = String(incomingText ?? "");
    const preserveGroups = isPreserveGroupsEnabled() || hasBlankLineGroups(text);
    const dedupe = getDeduplicateEnabled();
    const parsedItems = parseTagStates(text, { preserveGroups, deduplicate: dedupe });
    tab.items = parsedItems;

    const tabIdx = tabs.indexOf(tab);
    if (tabIdx === -1) {
      return;
    }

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
    if (!tab || syncing || syncingFromUpstream || writingBackToUpstream) {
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
        findNodeInputForTab(tab);
      } else if (tab.inputName) {
        findNodeInputForTab(tab);
      }
    });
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
      syncUpstreamWatcherForTab(tab, { pullInitial: true });
    }
    renderTabBar();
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
      syncAllTabInputWatchers({ pullInitial: true });
    } else {
      for (const tab of tabs) {
        if (tab.inputName && !isTabInputConnected(tab)) {
          removeTabNodeInput(tab);
        }
      }
    }
    syncTabInputsToProperties();
    renderTabBar();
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
    return w ? Boolean(w.value) : true;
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
    if (p.isGroup) {
      const cleanSubs = (p.subTags || [])
        .filter((sub) => String(sub?.tag ?? "").trim())
        .map((sub) => ({ tag: String(sub.tag).trim(), active: sub.active !== false }));
      if (cleanSubs.length === 0) {
        return null;
      }
      const canonical = formatGroupToken(p.groupName, cleanSubs, { active: true });
      return {
        tag: canonical,
        active: p.active,
        group: p.group,
        isGroup: true,
        name: sanitizeGroupName(p.groupName),
        tags: cleanSubs,
      };
    }
    return {
      tag: p.tag,
      active: p.active,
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
    const curActive = expandedLive.filter((it) => it.active !== false).length;
    const hasActive = curActive > 0;
    const hasInactive = expandedLive.some((it) => it.active === false) || liveItems.some((it) => it.active === false);
    const hasAny = rawMode
      ? Boolean(rawEdit.value.trim())
      : pills.length > 0 || Boolean(quickInput.value.trim()) || Boolean(rawEdit.value.trim());

    const snapshot = getTabSnapshotList();
    const dedupe = getDeduplicateEnabled();
    const seenAll = new Set();
    let allTotal = 0;
    let allActive = 0;
    for (const tab of snapshot) {
      for (const item of expandTagItems(tab.items)) {
        const key = normalizeTagKey(item.tag);
        if (dedupe && seenAll.has(key)) {
          continue;
        }
        seenAll.add(key);
        allTotal += 1;
        if (item.active !== false) {
          allActive += 1;
        }
      }
    }

    return {
      totalCount: curTotal,
      activeCount: curActive,
      allTotal,
      allActive,
      hasActive,
      hasInactive,
      hasAny,
      hasAnyAcrossTabs: allTotal > 0,
    };
  };

  const updateTabCountBadges = () => {
    const snapshot = getTabSnapshotList();
    tabElements.forEach((tabEl, idx) => {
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
      allTotal,
      allActive,
      hasActive,
      hasInactive,
      hasAny,
      hasAnyAcrossTabs,
    } = getStateFlags();
    const mode = getTabOutputMode();
    if (tabs.length <= 1) {
      countsLabel.textContent = strings.countsSingle(activeCount, totalCount);
    } else if (mode === "active_tab") {
      countsLabel.textContent = strings.countsActiveTabOnly(activeCount, totalCount);
    } else {
      countsLabel.textContent = strings.countsAllTabs(activeCount, totalCount, allActive, allTotal);
    }

    btnEnableAll.disabled = rawMode || !hasInactive;
    btnDisableAll.disabled = rawMode || !hasActive;
    btnCopyActive.disabled = mode === "active_tab" ? !hasActive : allActive === 0;
    btnClearAll.disabled = !hasAny;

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
    if (pill.isGroup) {
      const subs = pill.subTags || [];
      const activeSub = subs.filter((s) => s.active !== false).length;
      const totalSub = subs.length;
      const displayLabel = getGroupDisplayLabel(pill);
      pill.tag = formatGroupToken(pill.groupName, subs, { active: true }) || "";
      pill.labelEl.textContent = displayLabel;
      if (pill.countEl) {
        pill.countEl.textContent = `${activeSub}/${totalSub}`;
      }
      pill.el.setAttribute("data-active", pill.active ? "true" : "false");
      pill.el.setAttribute("aria-pressed", pill.active ? "true" : "false");
      pill.el.title = strings.groupPillTitle(displayLabel, activeSub, totalSub, pill.active);
      pill.removeBtn.title = strings.removeTagTitle(displayLabel);
      pill.removeBtn.setAttribute("aria-label", strings.removeTagTitle(displayLabel));
      return;
    }
    pill.el.setAttribute("data-active", pill.active ? "true" : "false");
    pill.el.setAttribute("aria-pressed", pill.active ? "true" : "false");
    pill.el.title = pill.active ? strings.activePillTitle(pill.tag) : strings.inactivePillTitle(pill.tag);
    pill.removeBtn.title = strings.removeTagTitle(pill.tag);
    pill.removeBtn.setAttribute("aria-label", strings.removeTagTitle(pill.tag));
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

    const { tag: clean, active: tokActive } = stripTagToken(rawText);
    if (!clean) {
      removePill(pill);
      return;
    }
    if (!tokActive && pill.active) {
      pill.active = false;
    }
    if (clean !== pill.tag) {
      pill.tag = clean;
      pill.labelEl.textContent = clean;
      if (getDeduplicateEnabled()) {
        const normNew = normalizeTagKey(clean);
        for (const other of [...pills]) {
          if (other !== pill && normalizeTagKey(other.tag) === normNew) {
            if (other.active && !pill.active) {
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
    const initialActive = isItemObj ? tagOrItem.active !== false : Boolean(active);
    const initialGroup = isItemObj ? Number(tagOrItem.group ?? 0) || 0 : Number(group) || 0;
    const initialGroupName = isGroup ? sanitizeGroupName(tagOrItem.name ?? "") : "";
    const initialSubTags = isGroup
      ? (tagOrItem.tags || [])
          .filter((s) => String(s?.tag ?? "").trim())
          .map((s) => ({ tag: String(s.tag).trim(), active: s.active !== false }))
      : [];

    const el = document.createElement("div");
    el.className = isGroup ? "ts-pill ts-pill--group" : "ts-pill";
    el.setAttribute("role", "listitem");
    el.tabIndex = 0;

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
      group: initialGroup,
      editing: false,
      lastPressTs: 0,
      preClickActive: initialActive,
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
        pill.preClickActive = pill.active;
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
      e.stopPropagation();
      if (pill.ignoreNextClick) {
        pill.ignoreNextClick = false;
        return;
      }
      pill.active = !pill.active;
      applyPillVisualState(pill);
      notifyValueChange();
    });

    el.addEventListener("dblclick", (e) => {
      if (pill.editing || e.target === removeBtn || e.target === moreBtn) {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      if (pill.active !== pill.preClickActive) {
        pill.active = pill.preClickActive;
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
        pill.active = !pill.active;
        applyPillVisualState(pill);
        notifyValueChange();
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
      const created = createPill(clean, pill.active && sub.active !== false, pill.group, {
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
    const groupItem = {
      tag: formatGroupToken("", [{ tag: pill.tag, active: pill.active }]),
      active: true,
      group: pill.group,
      isGroup: true,
      name: "",
      tags: [{ tag: pill.tag, active: pill.active }],
    };
    const groupPill = createPill(groupItem, true, pill.group, { insertBeforeNode: nextSibling });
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
      group: targetGroup,
      isGroup: true,
      name: "",
      tags: [],
    };
    const groupPill = createPill(emptyGroupItem, true, targetGroup);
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
      const activeSub = subs.filter((s) => s.active !== false).length;
      const totalSub = subs.length;
      const displayLabel = pill.groupName || (subs.length > 0 ? subs.map((s) => s.tag).join(", ") : "New tag group");
      if (!editingTitle) {
        titleEl.textContent = displayLabel;
      }
      countSpan.textContent = `${activeSub}/${totalSub} active`;
      enableGroupBtn.style.display = pill.active ? "none" : "inline-flex";
      btnGroupAll.disabled = subs.every((s) => s.active !== false);
      btnGroupNone.disabled = subs.every((s) => s.active === false);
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
        subEl.setAttribute("data-active", sub.active !== false ? "true" : "false");
        subEl.setAttribute("aria-pressed", sub.active !== false ? "true" : "false");
        subEl.tabIndex = 0;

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

        subEl.appendChild(subLabel);
        subEl.appendChild(subEdit);
        subEl.appendChild(subRemove);

        let isSubEditing = false;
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
          const { tag: clean, active: tokActive } = stripTagToken(rawVal);
          if (!clean) {
            pill.subTags.splice(sIdx, 1);
            if (pill.subTags.length === 0) {
              cleanup({ restoreFocus: false });
              removePill(pill);
              return;
            }
          } else {
            if (!tokActive && sub.active !== false) {
              sub.active = false;
            }
            sub.tag = clean;
            if (getDeduplicateEnabled()) {
              const normNew = normalizeTagKey(clean);
              for (let j = pill.subTags.length - 1; j >= 0; j -= 1) {
                if (j !== sIdx && normalizeTagKey(pill.subTags[j].tag) === normNew) {
                  if (pill.subTags[j].active !== false) {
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

        subEl.addEventListener("pointerdown", (e) => e.stopPropagation());
        subEl.addEventListener("click", (e) => {
          if (isSubEditing || e.target === subRemove) {
            return;
          }
          e.stopPropagation();
          sub.active = sub.active === false;
          subEl.setAttribute("data-active", sub.active ? "true" : "false");
          subEl.setAttribute("aria-pressed", sub.active ? "true" : "false");
          applyPillVisualState(pill);
          refreshGroupHeader();
          notifyValueChange();
        });
        subEl.addEventListener("dblclick", (e) => {
          if (isSubEditing || e.target === subRemove) {
            return;
          }
          e.preventDefault();
          e.stopPropagation();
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
            sub.active = sub.active === false;
            subEl.setAttribute("data-active", sub.active ? "true" : "false");
            subEl.setAttribute("aria-pressed", sub.active ? "true" : "false");
            applyPillVisualState(pill);
            refreshGroupHeader();
            notifyValueChange();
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
        if (dedupe && existing.has(key)) {
          const prev = existing.get(key);
          if (item.active && prev.active === false) {
            prev.active = true;
            changed = true;
          }
          continue;
        }
        const entry = { tag: item.tag, active: item.active !== false };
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
      let changed = !pill.active;
      pill.active = true;
      for (const s of pill.subTags) {
        if (s.active === false) {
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
        if (s.active !== false) {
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
      if (p.active !== targetActive) {
        p.active = targetActive;
        changed = true;
      }
      if (targetActive && p.isGroup) {
        for (const sub of p.subTags || []) {
          if (sub.active === false) {
            sub.active = true;
            changed = true;
          }
        }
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
      if (!p.active) {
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

  const copyActiveTags = async () => {
    const mode = getTabOutputMode();
    const snapshot = getTabSnapshotList();
    const selectedTabs = mode === "active_tab" ? [snapshot[selectedTabIndex]] : snapshot;
    const preserveGroups = isPreserveGroupsEnabled();
    const dedupe = getDeduplicateEnabled();
    const seen = new Set();
    const activeItems = [];
    selectedTabs.forEach((tab, tabIdx) => {
      for (const item of expandTagItems(tab?.items ?? [])) {
        if (item.active === false) {
          continue;
        }
        const key = normalizeTagKey(item.tag);
        if (dedupe && seen.has(key)) {
          continue;
        }
        seen.add(key);
        const group = preserveGroups ? tabIdx * 10000 + (Number(item.group) || 0) : 0;
        activeItems.push({ tag: item.tag, active: true, group });
      }
    });
    const activeStr = formatTagStates(activeItems, {
      includeInactive: false,
      separator: ", ",
      preserveGroups,
    });
    try {
      await navigator.clipboard?.writeText?.(activeStr);
      if (copyFeedbackTimer) {
        clearTimeout(copyFeedbackTimer);
      }
      btnCopyActive.textContent = "✓";
      copyFeedbackTimer = setTimeout(() => {
        copyFeedbackTimer = null;
        btnCopyActive.textContent = strings.btnCopyActive;
      }, 1000);
    } catch {
      // Clipboard permission may be restricted in non-HTTPS contexts
    }
  };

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
      const token = formatGroupToken(groupItem.name, groupItem.tags, { active: groupItem.active });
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
        if (groupItem.active && !existingPill.active) {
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
      items: source.items.map((it) => ({ ...it })),
      colors: source.colors ? { ...source.colors } : null,
      inputName: null,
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
    const tabEl = tabElements[idx];
    if (!tab || !tabEl) {
      return;
    }
    const dotEl = tabEl.querySelector(".ts-tab-dot");
    const labelEl = tabEl.querySelector(".ts-tab-label");
    const countEl = tabEl.querySelector(".ts-tab-count");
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
    editEl.style.width = `${Math.max(48, Math.min(140, Math.ceil(measureTextWidth(tab.name, tabEl)) + 18))}px`;

    if (dotEl) {
      dotEl.style.display = "none";
    }
    labelEl.style.display = "none";
    if (countEl) {
      countEl.style.display = "none";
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
      labelEl.style.display = "";
      if (countEl) {
        countEl.style.display = "";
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
    const created = { id: nextTabId(), name: candidate, items: [], colors: initialColors, inputName: null };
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
    const tab = tabs[idx];
    if (!tab) {
      return;
    }
    const isCurrent = idx === selectedTabIndex;
    const currentItems = isCurrent ? getLiveActiveTabItems() : tab.items;
    const hasInactive = currentItems.some((it) => it.active === false);
    const hasActive = currentItems.some((it) => it.active !== false);

    const setTabItemsActive = (targetActive) => {
      if (isCurrent) {
        if (rawMode) {
          const updated = currentItems.map((it) => ({ ...it, active: targetActive }));
          tabs[idx].items = updated;
          rawEdit.value = formatTabRawEditorText(updated, {
            preserveGroups: isPreserveGroupsEnabled(),
          });
          notifyValueChange();
        } else {
          setAllPillsActive(targetActive);
        }
      } else {
        tab.items = tab.items.map((it) => ({ ...it, active: targetActive }));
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

  function renderTabBar({ focusTabIndex = null } = {}) {
    tablist.innerHTML = "";
    tabElements = [];
    const snapshot = getTabSnapshotList();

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

      if (tab.inputName && findNodeInputForTab(tab)) {
        const linked = isTabInputConnected(tab);
        const linkBadge = document.createElement("span");
        linkBadge.className = linked
          ? "ts-tab-link-badge ts-tab-link-badge--connected"
          : "ts-tab-link-badge";
        linkBadge.textContent = "⇄";
        linkBadge.title = `Node input: ${tab.inputName}${linked ? " (connected)" : ""}`;
        linkBadge.setAttribute("aria-hidden", "true");
        tabEl.appendChild(linkBadge);
      }

      const countEl = document.createElement("span");
      countEl.className = "ts-tab-count";
      const items = snapshot[idx]?.items ?? [];
      const activeCount = items.filter((it) => it.active !== false).length;
      countEl.textContent = items.length > 0 ? `${activeCount}/${items.length}` : "0";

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
        if (e.target && e.target.classList?.contains("ts-tab-close")) {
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
        if (e.target && e.target.classList?.contains("ts-tab-close")) {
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
      if (dedupe && existing.has(key)) {
        const pill = existing.get(key);
        if (item.active && !pill.active) {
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

  btnColors.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    openColorPopover();
  });

  tablist.addEventListener(
    "wheel",
    (event) => {
      if (event.ctrlKey) {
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
    const { hasActive, hasInactive, hasAny, allActive } = getStateFlags();
    const outputMode = getTabOutputMode();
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
        label: strings.menuCopyActive,
        disabled: outputMode === "active_tab" ? !hasActive : allActive === 0,
        onClick: copyActiveTags,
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
    if (pill.isGroup) {
      const subs = pill.subTags || [];
      const hasInactiveSub = !pill.active || subs.some((s) => s.active === false);
      const hasActiveSub = subs.some((s) => s.active !== false);
      const cleanup = mountContextMenu(
        clientX,
        clientY,
        [
          {
            label: strings.groupMenuEdit,
            onClick: () => openGroupPopover(pill),
          },
          {
            label: strings.groupMenuEnableAll,
            disabled: !hasInactiveSub,
            onClick: () => {
              pill.active = true;
              for (const s of subs) {
                s.active = true;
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
                s.active = false;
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

    const cleanup = mountContextMenu(
      clientX,
      clientY,
      [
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
      }));
      if (tabs.length === 0) {
        tabs = [{ id: nextTabId(), name: DEFAULT_TAB_NAME, items: [], colors: null, inputName: null }];
      }
      selectedTabIndex = Math.max(0, Math.min(parsed.activeIndex || 0, tabs.length - 1));
      hydrateTabColorsFromProperties();
      hydrateTabInputsFromProperties();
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
      hydrateTabInputsFromProperties();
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
      const res = origOnConfigure ? origOnConfigure(info) : undefined;
      applyNodeColors(root, node?.properties?.ts_colors);
      hydrateTabColorsFromProperties();
      hydrateTabInputsFromProperties();
      hookOutputModeWidget();
      hookAutoTabInputsWidget();
      if (getAutoTabInputsEnabled()) {
        for (const tab of tabs) {
          ensureTabNodeInput(tab);
        }
      }
      applyActiveTabTheme();
      renderTabBar();
      syncAllTabInputWatchers({ pullInitial: false });
      updateFooterAndInput();
      return res;
    };

    const origOnGraphConfigured =
      typeof node.onGraphConfigured === "function" ? node.onGraphConfigured.bind(node) : null;
    node.onGraphConfigured = function (...args) {
      const res = origOnGraphConfigured ? origOnGraphConfigured(...args) : undefined;
      hydrateTabInputsFromProperties();
      hookAutoTabInputsWidget();
      syncAllTabInputWatchers({ pullInitial: false });
      renderTabBar();
      return res;
    };

    const origOnConnectionsChange =
      typeof node.onConnectionsChange === "function" ? node.onConnectionsChange.bind(node) : null;
    node.onConnectionsChange = function (...args) {
      const res = origOnConnectionsChange ? origOnConnectionsChange(...args) : undefined;
      syncAllTabInputWatchers({ pullInitial: true });
      renderTabBar();
      if (typeof requestAnimationFrame === "function") {
        requestAnimationFrame(() => {
          syncAllTabInputWatchers({ pullInitial: true });
          renderTabBar();
        });
      }
      return res;
    };

    const origGetExtraMenuOptions =
      typeof node.getExtraMenuOptions === "function" ? node.getExtraMenuOptions.bind(node) : null;
    node.getExtraMenuOptions = function (canvas, options) {
      const res = origGetExtraMenuOptions ? origGetExtraMenuOptions(canvas, options) : undefined;
      if (Array.isArray(options)) {
        options.push(null, {
          content: `${getAutoTabInputsEnabled() ? "✓ " : ""}${strings.menuAutoTabInputs}`,
          callback: () => setAutoTabInputsEnabled(!getAutoTabInputsEnabled()),
        });
      }
      return res;
    };

    const origOnExecuted = typeof node.onExecuted === "function" ? node.onExecuted.bind(node) : null;
    node.onExecuted = function (message, ...rest) {
      const res = origOnExecuted ? origOnExecuted(message, ...rest) : undefined;
      const payload = Array.isArray(message?.tab_inputs) ? message.tab_inputs[0] : null;
      if (payload && typeof payload === "object") {
        for (const tab of tabs) {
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
    applyActiveTabTheme();
    renderTabBar();
    syncAllTabInputWatchers({ pullInitial: false });
    updateFooterAndInput();
  }

  return {
    widget,
    minWidth: 340,
    minHeight: 165,
  };
}

function createTagSelectorTextWidget(node, inputName, inputData) {
  ensureStylesheet();
  const strings = getStrings();

  const root = document.createElement("div");
  root.className = "ts-widget-root ts-readonly-widget-root";
  root.dataset.captureWheel = "true";
  root.style.setProperty("--comfy-widget-min-height", `${MIN_TEXT_WIDGET_HEIGHT}px`);

  const pillsPane = document.createElement("div");
  pillsPane.className = "ts-readonly-pills-pane";

  const pillsContainer = document.createElement("div");
  pillsContainer.className = "ts-chips-container ts-readonly-chips";
  pillsContainer.setAttribute("role", "group");
  pillsContainer.setAttribute("aria-label", "Read-only tag toggles");
  pillsPane.appendChild(pillsContainer);

  const footer = document.createElement("div");
  footer.className = "ts-footer";

  const footerLeft = document.createElement("div");
  footerLeft.className = "ts-footer-left";

  const countsLabel = document.createElement("span");
  countsLabel.className = "ts-footer-counts";

  const linkedBadge = document.createElement("span");
  linkedBadge.className = "ts-linked-badge";
  linkedBadge.textContent = strings.readonlyLinkedBadge;
  linkedBadge.title = strings.readonlyLinkedBadgeTitle;
  linkedBadge.style.display = "none";

  footerLeft.appendChild(countsLabel);
  footerLeft.appendChild(linkedBadge);

  const footerActions = document.createElement("div");
  footerActions.className = "ts-footer-actions";

  const btnEnableAll = createToolbarButton(strings.btnEnableAll, "Enable all tags");
  const btnDisableAll = createToolbarButton(strings.btnDisableAll, "Disable all tags (~)");
  const btnCopyActive = createToolbarButton(strings.btnCopyActive, strings.btnCopyActiveTitle);
  const btnColors = createColorButton(strings.customizeColorsTitle);

  footerActions.appendChild(btnEnableAll);
  footerActions.appendChild(btnDisableAll);
  footerActions.appendChild(btnCopyActive);
  footerActions.appendChild(btnColors);

  footer.appendChild(footerLeft);
  footer.appendChild(footerActions);

  root.appendChild(pillsPane);
  root.appendChild(footer);

  let disabledValue = "";
  let executedSourceText = String(node?.properties?.ts_last_source_text ?? "");
  let currentEntries = [];
  let lastRenderedSig = null;
  let lastSerialized = "";
  let activeMenu = null;
  let colorPopoverCleanup = null;
  let copyFeedbackTimer = null;
  let textInputListenerCleanup = null;
  let watchedTextInputEl = null;
  let wrappedTextCb = null;
  let wrappedDedupeCb = null;
  let upstreamWatcherCleanup = null;
  let watchedUpstreamWidget = null;

  const getTextWidget = () => node?.widgets?.find((item) => item?.name === "text") ?? null;

  const getDeduplicateEnabled = () => {
    const w = node?.widgets?.find((item) => item?.name === "deduplicate");
    return w ? Boolean(w.value) : true;
  };

  const isPreserveGroupsEnabled = () => {
    const w = node?.widgets?.find((item) => item?.name === "preserve_groups");
    return Boolean(w?.value);
  };

  const getTextInputLinkId = () => {
    const inp = node?.inputs?.find((item) => item?.name === "text" || item?.widget?.name === "text");
    return inp?.link ?? null;
  };

  const resolveGraphLink = (linkId) => {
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
  };

  const resolveGraphNodeById = (id) => {
    const graph = node?.graph || app?.graph;
    if (!graph) {
      return null;
    }
    if (typeof graph.getNodeById === "function") {
      return graph.getNodeById(id) ?? null;
    }
    return graph._nodes?.find((item) => item?.id === id) ?? null;
  };

  const isSimpleStringWidget = (w) => {
    if (!w || typeof w.value !== "string") {
      return false;
    }
    const wType = String(w.type ?? "").toLowerCase();
    if (wType === "text" || wType === "customtext" || wType === "string") {
      return true;
    }
    const tag = w.inputEl?.tagName;
    return tag === "TEXTAREA" || tag === "INPUT";
  };

  const readTagSelectorStaticOutput = (originNode, originSlot) => {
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
      const dedupe = dedupeWidget ? Boolean(dedupeWidget.value) : true;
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

      if (originSlot === rawSlot) {
        return { text: formatTagStates(items, { includeInactive: true, preserveGroups: preserve }), widget: tagsWidget };
      }
      if (originSlot === inactiveSlot) {
        const inactive = items.filter((it) => it.active === false).map((it) => ({ ...it, active: true }));
        return { text: formatTagStates(inactive, { includeInactive: false, preserveGroups: preserve }), widget: tagsWidget };
      }
      if (originSlot === activeSlot) {
        const active = items.filter((it) => it.active !== false);
        return { text: formatTagStates(active, { includeInactive: false, preserveGroups: preserve }), widget: tagsWidget };
      }
      return null;
    }

    if (cls === "TagSelectorText" || cls === "TagSelectorTextCLIPTextEncode") {
      const upstreamTextInp = originNode.inputs?.find((inp) => inp?.name === "text");
      if (upstreamTextInp?.link != null) {
        return null;
      }
      const textW = originNode.widgets?.find((w) => w?.name === "text");
      const disabledW = originNode.widgets?.find((w) => w?.name === "disabled_tags");
      if (!textW) {
        return null;
      }
      const effective = expandTagItems(
        buildEffectiveReadonlyEntries(String(textW.value ?? ""), String(disabledW?.value ?? "")),
      );
      const isClip = cls === "TagSelectorTextCLIPTextEncode";
      const activeSlot = isClip ? 1 : 0;
      const inactiveSlot = isClip ? 2 : 1;
      const rawSlot = isClip ? -1 : 2;

      if (originSlot === rawSlot) {
        return { text: formatTagStates(effective, { includeInactive: true }), widget: textW };
      }
      if (originSlot === inactiveSlot) {
        const inactive = effective.filter((it) => !it.active).map((it) => ({ ...it, active: true }));
        return { text: formatTagStates(inactive, { includeInactive: false }), widget: textW };
      }
      if (originSlot === activeSlot) {
        const active = effective.filter((it) => it.active);
        return { text: formatTagStates(active, { includeInactive: false }), widget: textW };
      }
      return null;
    }

    return null;
  };

  const tryReadStaticUpstreamText = () => {
    let linkId = getTextInputLinkId();
    const visited = new Set();
    let hops = 0;

    while (linkId != null && hops < 10) {
      hops += 1;
      if (visited.has(linkId)) {
        return null;
      }
      visited.add(linkId);

      const link = resolveGraphLink(linkId);
      if (!link) {
        return null;
      }
      const originNode = resolveGraphNodeById(link.origin_id);
      if (!originNode) {
        return null;
      }
      const originCls = String(originNode.comfyClass ?? originNode.type ?? "");
      if (originCls === "Reroute") {
        linkId = originNode.inputs?.[0]?.link ?? null;
        continue;
      }

      const tagSelectorResult = readTagSelectorStaticOutput(originNode, Number(link.origin_slot ?? 0));
      if (tagSelectorResult !== null) {
        return tagSelectorResult;
      }

      const hasAnyConnectedInput = (originNode.inputs || []).some((inp) => inp?.link != null);
      if (originCls === "PrimitiveNode") {
        const strWidget = (originNode.widgets || []).find((w) => typeof w?.value === "string");
        if (strWidget) {
          return { text: String(strWidget.value ?? ""), widget: strWidget };
        }
        return null;
      }

      if (!hasAnyConnectedInput) {
        const stringWidgets = (originNode.widgets || []).filter(isSimpleStringWidget);
        if (stringWidgets.length === 1) {
          return { text: String(stringWidgets[0].value ?? ""), widget: stringWidgets[0] };
        }
      }

      return null;
    }

    return null;
  };

  const clearUpstreamWatcher = () => {
    if (upstreamWatcherCleanup) {
      upstreamWatcherCleanup();
      upstreamWatcherCleanup = null;
    }
    watchedUpstreamWidget = null;
  };

  const syncUpstreamWatcher = (upstreamWidget) => {
    if (!upstreamWidget) {
      clearUpstreamWatcher();
      return;
    }
    if (watchedUpstreamWidget === upstreamWidget) {
      return;
    }
    clearUpstreamWatcher();
    watchedUpstreamWidget = upstreamWidget;

    const cleanups = [];
    const origCb = typeof upstreamWidget.callback === "function" ? upstreamWidget.callback : null;
    const wrappedCb = function (val, ...rest) {
      const res = origCb ? origCb.call(this, val, ...rest) : undefined;
      renderReadonlyPills();
      return res;
    };
    upstreamWidget.callback = wrappedCb;
    cleanups.push(() => {
      if (upstreamWidget.callback === wrappedCb) {
        upstreamWidget.callback = origCb;
      }
    });

    const el = upstreamWidget.inputEl;
    if (el && typeof el.addEventListener === "function") {
      const onInput = () => renderReadonlyPills();
      el.addEventListener("input", onInput);
      cleanups.push(() => el.removeEventListener("input", onInput));
    }

    upstreamWatcherCleanup = () => {
      for (const fn of cleanups) {
        fn();
      }
    };
  };

  const resolveSourceState = () => {
    const isLinked = getTextInputLinkId() != null;
    if (!isLinked) {
      clearUpstreamWatcher();
      return {
        isLinked: false,
        sourceText: String(getTextWidget()?.value ?? ""),
      };
    }

    const staticUpstream = tryReadStaticUpstreamText();
    if (staticUpstream !== null) {
      syncUpstreamWatcher(staticUpstream.widget ?? null);
      return {
        isLinked: true,
        sourceText: staticUpstream.text,
      };
    }

    clearUpstreamWatcher();
    return {
      isLinked: true,
      sourceText: executedSourceText,
    };
  };

  const closeContextMenu = () => {
    if (activeMenu) {
      activeMenu.cleanup();
      activeMenu = null;
    }
  };

  const closeColorPopover = ({ restoreFocus = false } = {}) => {
    if (colorPopoverCleanup) {
      colorPopoverCleanup({ restoreFocus });
    }
  };

  const buildEntrySignature = (entries, isLinked) => {
    const header = isLinked ? "L1" : "L0";
    const body = entries
      .map((entry) => {
        if (entry.isGroup) {
          const subs = entry.tags || [];
          const activeSub = subs.filter((s) => s.active !== false).length;
          return `G:${entry.active ? 1 : 0}:${entry.tag}:${activeSub}/${subs.length}`;
        }
        return `T:${entry.active ? 1 : 0}:${entry.tag}`;
      })
      .join("\x00");
    return `${header}|${body}`;
  };

  const getExpandedStats = (entries) => {
    const expanded = expandTagItems(entries);
    const totalCount = expanded.length;
    const activeCount = expanded.filter((it) => it.active !== false).length;
    return { totalCount, activeCount };
  };

  const updateFooter = (isLinked) => {
    const { totalCount, activeCount } = getExpandedStats(currentEntries);
    const hasAnyActiveEntry = currentEntries.some((entry) => entry.active);
    const hasAnyInactiveEntry = currentEntries.some((entry) => !entry.active);

    countsLabel.textContent = strings.countsSingle(activeCount, totalCount);
    linkedBadge.style.display = isLinked ? "inline-flex" : "none";
    btnEnableAll.disabled = !hasAnyInactiveEntry;
    btnDisableAll.disabled = !hasAnyActiveEntry;
    btnCopyActive.disabled = activeCount === 0;
  };

  const notifyValueChange = () => {
    if (disabledValue !== lastSerialized) {
      lastSerialized = disabledValue;
      if (typeof widget.callback === "function") {
        widget.callback(disabledValue);
      }
      node?.setDirtyCanvas?.(true, false);
    }
  };

  const getGroupDisplayLabel = (entry) => {
    if (entry.name) {
      return entry.name;
    }
    const names = (entry.tags || []).map((s) => s.tag).filter(Boolean);
    return names.length > 0 ? names.join(", ") : "empty group";
  };

  const renderReadonlyPills = ({ focusIndex = null } = {}) => {
    const { isLinked, sourceText } = resolveSourceState();
    const dedupe = getDeduplicateEnabled();
    currentEntries = buildEffectiveReadonlyEntries(sourceText, disabledValue, { deduplicate: dedupe });
    const sig = buildEntrySignature(currentEntries, isLinked);

    if (sig === lastRenderedSig && focusIndex === null) {
      updateFooter(isLinked);
      return;
    }
    lastRenderedSig = sig;

    const fragment = document.createDocumentFragment();
    if (currentEntries.length === 0) {
      const empty = document.createElement("span");
      empty.className = "ts-readonly-empty";
      empty.textContent = isLinked ? strings.readonlyConnectedEmptyHint : strings.readonlyEmptyHint;
      fragment.appendChild(empty);
      pillsContainer.replaceChildren(fragment);
      updateFooter(isLinked);
      return;
    }

    const buttons = [];
    currentEntries.forEach((entry, idx) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = entry.isGroup
        ? "ts-pill ts-pill--group ts-pill--readonly"
        : "ts-pill ts-pill--readonly";
      btn.setAttribute("data-active", entry.active ? "true" : "false");
      btn.setAttribute("aria-pressed", entry.active ? "true" : "false");

      const labelEl = document.createElement("span");
      labelEl.className = "ts-pill-label";

      if (entry.isGroup) {
        const subs = entry.tags || [];
        const activeSub = subs.filter((s) => s.active !== false).length;
        const displayLabel = getGroupDisplayLabel(entry);
        labelEl.textContent = displayLabel;

        const countEl = document.createElement("span");
        countEl.className = "ts-pill-group-count";
        countEl.textContent = `${activeSub}/${subs.length}`;

        btn.title = strings.readonlyGroupPillTitle(displayLabel, activeSub, subs.length, entry.active);
        btn.appendChild(labelEl);
        btn.appendChild(countEl);
      } else {
        labelEl.textContent = entry.tag;
        btn.title = entry.active
          ? strings.readonlyActivePillTitle(entry.tag)
          : strings.readonlyInactivePillTitle(entry.tag);
        btn.appendChild(labelEl);
      }

      btn.addEventListener("pointerdown", (e) => {
        if (e.button === 0) {
          e.stopPropagation();
        }
      });
      btn.addEventListener("keydown", (e) => e.stopPropagation());
      btn.addEventListener("keyup", (e) => e.stopPropagation());
      btn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        const latest = currentEntries[idx];
        if (!latest) {
          return;
        }
        const nextDisabled = toggleOverrideForEntry(disabledValue, latest, !latest.active);
        if (nextDisabled === disabledValue) {
          return;
        }
        disabledValue = nextDisabled;
        const isKeyboardClick = e.detail === 0;
        renderReadonlyPills({ focusIndex: isKeyboardClick ? idx : null });
        notifyValueChange();
      });

      fragment.appendChild(btn);
      buttons.push(btn);
    });

    pillsContainer.replaceChildren(fragment);
    updateFooter(isLinked);

    if (focusIndex !== null && buttons[focusIndex]) {
      buttons[focusIndex].focus({ preventScroll: true });
    }
  };

  const setAllTagsActive = (targetActive) => {
    if (currentEntries.length === 0) {
      return;
    }
    const nextDisabled = setAllOverridesForEntries(disabledValue, currentEntries, targetActive);
    if (nextDisabled === disabledValue) {
      return;
    }
    disabledValue = nextDisabled;
    renderReadonlyPills();
    notifyValueChange();
  };

  const copyActiveTags = async () => {
    const preserveGroups = isPreserveGroupsEnabled();
    const dedupe = getDeduplicateEnabled();
    const { sourceText } = resolveSourceState();
    const parsedTabs = parseTabbedTags(sourceText, {
      preserveGroups,
      deduplicate: dedupe,
    });
    const activeByKey = new Map();
    for (const entry of currentEntries) {
      activeByKey.set(entry.key, entry.active);
    }

    const activeItems = [];
    const seen = new Set();
    for (const tab of parsedTabs.tabs) {
      const overriddenItems = (tab.items || []).map((item) => {
        const key = normalizeTagKey(item.tag);
        if (activeByKey.has(key)) {
          return { ...item, active: activeByKey.get(key) };
        }
        return item;
      });
      for (const item of expandTagItems(overriddenItems)) {
        if (item.active === false) {
          continue;
        }
        const key = normalizeTagKey(item.tag);
        if (dedupe && seen.has(key)) {
          continue;
        }
        seen.add(key);
        activeItems.push({
          tag: item.tag,
          active: true,
          group: preserveGroups ? Number(item.group) || 0 : 0,
        });
      }
    }

    const activeStr = formatTagStates(activeItems, {
      includeInactive: false,
      separator: ", ",
      preserveGroups,
    });
    try {
      await navigator.clipboard?.writeText?.(activeStr);
      if (copyFeedbackTimer) {
        clearTimeout(copyFeedbackTimer);
      }
      btnCopyActive.textContent = "Copied!";
      copyFeedbackTimer = setTimeout(() => {
        btnCopyActive.textContent = strings.btnCopyActive;
      }, 1100);
    } catch {
      // Clipboard API unavailable in restricted contexts
    }
  };

  const openColorPopover = () => {
    if (colorPopoverCleanup) {
      closeColorPopover({ restoreFocus: true });
      return;
    }
    closeContextMenu();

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

    const presetsRow = document.createElement("div");
    presetsRow.className = "ts-color-presets";
    presetsRow.setAttribute("role", "group");
    presetsRow.setAttribute("aria-label", "Color presets");

    const presetButtons = [];
    const inputByKey = new Map();
    const hexByKey = new Map();

    const getEffective = () =>
      resolveEffectiveColors(node?.properties?.ts_colors, getGlobalColors());

    const syncPopoverControls = () => {
      const effective = getEffective();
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

    const updateNodeColors = (patch) => {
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
        updateNodeColors({ activeBg: preset.activeBg, activeText: preset.activeText });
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
      const current = getEffective();
      const picked = pickRandomTabColor(current.activeBg ? [current.activeBg] : []);
      updateNodeColors(picked);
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
          updateNodeColors({ [field.key]: hex });
        }
      });
      input.addEventListener("change", () => {
        const hex = normalizeHexColor(input.value);
        if (hex) {
          updateNodeColors({ [field.key]: hex });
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

    const popFooter = document.createElement("div");
    popFooter.className = "ts-color-popover-footer";

    const btnReset = createToolbarButton("Reset to global", "Clear node color overrides");
    const btnPromote = createToolbarButton("Save as global", "Apply these colors to all Tag Selector nodes");

    btnReset.addEventListener("click", (e) => {
      e.stopPropagation();
      if (node?.properties) {
        delete node.properties.ts_colors;
      }
      applyNodeColors(root, null);
      syncPopoverControls();
      node?.setDirtyCanvas?.(true, false);
    });

    btnPromote.addEventListener("click", (e) => {
      e.stopPropagation();
      const effective = getEffective();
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

  btnEnableAll.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    setAllTagsActive(true);
  });
  btnDisableAll.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    setAllTagsActive(false);
  });
  btnCopyActive.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    copyActiveTags();
  });
  btnColors.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    openColorPopover();
  });

  pillsPane.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    e.stopPropagation();
    closeContextMenu();
    const { totalCount, activeCount } = getExpandedStats(currentEntries);
    const hasActive = currentEntries.some((entry) => entry.active);
    const hasInactive = currentEntries.some((entry) => !entry.active);
    const cleanup = mountContextMenu(
      e.clientX,
      e.clientY,
      [
        {
          label: strings.menuEnableAll,
          disabled: totalCount === 0 || !hasInactive,
          onClick: () => setAllTagsActive(true),
        },
        {
          label: strings.menuDisableAll,
          disabled: totalCount === 0 || !hasActive,
          onClick: () => setAllTagsActive(false),
        },
        {
          label: strings.menuCopyActive,
          disabled: activeCount === 0,
          onClick: copyActiveTags,
        },
        { separator: true },
        {
          label: strings.menuCustomizeColors,
          onClick: openColorPopover,
        },
      ],
      () => {
        activeMenu = null;
      },
    );
    activeMenu = { cleanup };
  });

  attachWheelZoomHandler(pillsPane);
  forwardMiddleMouseToCanvas(root);

  const hookSiblingWidgets = () => {
    const textW = getTextWidget();
    if (textW) {
      if (textW.callback !== wrappedTextCb) {
        const origCb = typeof textW.callback === "function" ? textW.callback : null;
        wrappedTextCb = function (val, ...rest) {
          const res = origCb ? origCb.call(this, val, ...rest) : undefined;
          renderReadonlyPills();
          return res;
        };
        textW.callback = wrappedTextCb;
      }
      if (textW.inputEl && textW.inputEl !== watchedTextInputEl) {
        textInputListenerCleanup?.();
        const el = textW.inputEl;
        watchedTextInputEl = el;
        const onInput = () => renderReadonlyPills();
        el.addEventListener("input", onInput);
        textInputListenerCleanup = () => {
          el.removeEventListener("input", onInput);
          if (watchedTextInputEl === el) {
            watchedTextInputEl = null;
          }
        };
      }
    }

    const dedupeW = node?.widgets?.find((item) => item?.name === "deduplicate");
    if (dedupeW && dedupeW.callback !== wrappedDedupeCb) {
      const origCb = typeof dedupeW.callback === "function" ? dedupeW.callback : null;
      wrappedDedupeCb = function (val, ...rest) {
        const res = origCb ? origCb.call(this, val, ...rest) : undefined;
        renderReadonlyPills();
        return res;
      };
      dedupeW.callback = wrappedDedupeCb;
    }
  };

  const setValue = (value) => {
    const raw = typeof value === "string" ? value : value == null ? "" : String(value);
    disabledValue = raw;
    lastSerialized = raw;
    lastRenderedSig = null;
    hookSiblingWidgets();
    renderReadonlyPills();
  };

  const widget = node.addDOMWidget(inputName, "TAG_SELECTOR_TEXT_WIDGET", root, {
    getValue: () => disabledValue,
    setValue,
    getMinHeight: () => MIN_TEXT_WIDGET_HEIGHT,
    hideOnZoom: false,
    selectOn: ["click", "focus"],
    hideInPanel: true,
  });

  widget.serializeValue = () => disabledValue;

  const origTriggerDraw = typeof widget.triggerDraw === "function" ? widget.triggerDraw.bind(widget) : null;
  widget.triggerDraw = (...args) => {
    const res = origTriggerDraw ? origTriggerDraw(...args) : undefined;
    hookSiblingWidgets();
    renderReadonlyPills();
    return res;
  };

  applyNodeColors(root, node?.properties?.ts_colors);
  if (typeof requestAnimationFrame === "function") {
    requestAnimationFrame(() => {
      hookSiblingWidgets();
      renderReadonlyPills();
    });
  }

  if (node && !node._tsTextHooksInstalled) {
    node._tsTextHooksInstalled = true;

    const origOnConfigure = typeof node.onConfigure === "function" ? node.onConfigure : null;
    node.onConfigure = function (info) {
      const res = origOnConfigure ? origOnConfigure.call(this, info) : undefined;
      executedSourceText = String(node?.properties?.ts_last_source_text ?? "");
      applyNodeColors(root, node?.properties?.ts_colors);
      hookSiblingWidgets();
      lastRenderedSig = null;
      renderReadonlyPills();
      return res;
    };

    const origOnGraphConfigured =
      typeof node.onGraphConfigured === "function" ? node.onGraphConfigured : null;
    node.onGraphConfigured = function (...args) {
      const res = origOnGraphConfigured ? origOnGraphConfigured.apply(this, args) : undefined;
      hookSiblingWidgets();
      lastRenderedSig = null;
      renderReadonlyPills();
      return res;
    };

    const origOnConnectionsChange =
      typeof node.onConnectionsChange === "function" ? node.onConnectionsChange : null;
    node.onConnectionsChange = function (...args) {
      const res = origOnConnectionsChange ? origOnConnectionsChange.apply(this, args) : undefined;
      lastRenderedSig = null;
      renderReadonlyPills();
      return res;
    };

    const origOnExecuted = typeof node.onExecuted === "function" ? node.onExecuted : null;
    node.onExecuted = function (message, ...rest) {
      const res = origOnExecuted ? origOnExecuted.call(this, message, ...rest) : undefined;
      if (Array.isArray(message?.source_text)) {
        executedSourceText = String(message.source_text[0] ?? "");
        if (!node.properties || typeof node.properties !== "object") {
          node.properties = {};
        }
        node.properties.ts_last_source_text = executedSourceText;
        lastRenderedSig = null;
        renderReadonlyPills();
      }
      return res;
    };
  }

  const baseOnRemove = typeof widget.onRemove === "function" ? widget.onRemove.bind(widget) : null;
  widget.onRemove = () => {
    closeContextMenu();
    closeColorPopover({ restoreFocus: false });
    clearUpstreamWatcher();
    if (textInputListenerCleanup) {
      textInputListenerCleanup();
      textInputListenerCleanup = null;
    }
    if (copyFeedbackTimer) {
      clearTimeout(copyFeedbackTimer);
      copyFeedbackTimer = null;
    }
    baseOnRemove?.();
  };

  const initialDefault = inputData?.default ?? "";
  setValue(initialDefault);

  return {
    widget,
    minWidth: 340,
    minHeight: 130,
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
      TAG_SELECTOR_TEXT_WIDGET(node, inputName, inputData) {
        return createTagSelectorTextWidget(node, inputName, inputData);
      },
    };
  },
});
