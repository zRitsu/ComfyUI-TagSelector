/**
 * Pure theme and color customization module for ComfyUI-TagSelector.
 * Zero external imports so it can be unit-tested directly in Node.js.
 */

export const DEFAULT_THEME_COLORS = {
  activeBg: "#1d4ed8",
  activeText: "#ffffff",
  inactiveBg: "#2a2e38",
  inactiveText: "#94a3b8",
  negativeBg: "#7f1d1d",
  negativeText: "#ffffff",
  negativeBorder: "#f87171",
  text: "#e2e8f0",
};

export const RANDOM_TAB_COLOR_SETTING_ID = "TagSelector.Colors.RandomTabColor";

export const NEGATIVE_CLICK_MODIFIER_SETTING_ID = "TagSelector.Interaction.NegativeModifier";
export const DEFAULT_NEGATIVE_CLICK_MODIFIER = "ctrl";
export const NEGATIVE_CLICK_MODIFIERS = ["ctrl", "shift", "alt"];

/**
 * Normalize a negative click modifier string to "ctrl" | "shift" | "alt", or null if invalid.
 * @param {unknown} value
 * @returns {"ctrl"|"shift"|"alt"|null}
 */
export function normalizeNegativeClickModifier(value) {
  if (typeof value !== "string") {
    return null;
  }
  const normalized = value.trim().toLowerCase();
  return NEGATIVE_CLICK_MODIFIERS.includes(normalized) ? normalized : null;
}

/**
 * Return human-readable label for a negative click modifier.
 * @param {unknown} modifier
 * @returns {string}
 */
export function getNegativeModifierLabel(modifier) {
  const norm = normalizeNegativeClickModifier(modifier) ?? DEFAULT_NEGATIVE_CLICK_MODIFIER;
  if (norm === "shift") {
    return "Shift";
  }
  if (norm === "alt") {
    return "Alt";
  }
  return "Ctrl";
}

/**
 * Check whether the configured negative-tag modifier key is pressed on an event.
 * "ctrl" also matches Cmd (metaKey) on macOS.
 * @param {MouseEvent|KeyboardEvent|PointerEvent|null|undefined} event
 * @param {unknown} modifier
 * @returns {boolean}
 */
export function isNegativeModifierPressed(event, modifier) {
  if (!event) {
    return false;
  }
  const norm = normalizeNegativeClickModifier(modifier) ?? DEFAULT_NEGATIVE_CLICK_MODIFIER;
  if (norm === "shift") {
    return Boolean(event.shiftKey);
  }
  if (norm === "alt") {
    return Boolean(event.altKey);
  }
  return Boolean(event.ctrlKey || event.metaKey);
}

export const TAB_DISPLAY_MODE_SETTING_ID = "TagSelector.Tabs.DisplayMode";
export const DEFAULT_TAB_DISPLAY_MODE = "combo";
export const TAB_DISPLAY_MODES = ["tabs", "combo"];

/**
 * Normalize a tab display mode string to "tabs" | "combo", or null if invalid.
 * Maps legacy "paginated" values to "combo".
 * @param {unknown} value
 * @returns {"tabs"|"combo"|null}
 */
export function normalizeTabDisplayMode(value) {
  if (typeof value !== "string") {
    return null;
  }
  const normalized = value.trim().toLowerCase();
  if (normalized === "paginated") {
    return "combo";
  }
  return TAB_DISPLAY_MODES.includes(normalized) ? normalized : null;
}

/**
 * Resolve effective tab display mode with precedence: node > global > default.
 * @param {unknown} nodeMode
 * @param {unknown} globalMode
 * @returns {"tabs"|"combo"}
 */
export function resolveEffectiveTabDisplayMode(nodeMode, globalMode) {
  return (
    normalizeTabDisplayMode(nodeMode) ??
    normalizeTabDisplayMode(globalMode) ??
    DEFAULT_TAB_DISPLAY_MODE
  );
}

/**
 * Toggle tab display mode: tabs <-> combo.
 * @param {unknown} currentMode
 * @returns {"tabs"|"combo"}
 */
export function nextTabDisplayMode(currentMode) {
  const normalized = normalizeTabDisplayMode(currentMode) ?? DEFAULT_TAB_DISPLAY_MODE;
  const idx = TAB_DISPLAY_MODES.indexOf(normalized);
  return TAB_DISPLAY_MODES[(idx + 1) % TAB_DISPLAY_MODES.length];
}

export const COLOR_FIELDS = [
  {
    key: "activeBg",
    settingId: "TagSelector.Colors.ActiveBg",
    globalVar: "--ts-global-pill-active-bg",
    nodeVar: "--ts-node-pill-active-bg",
    tabVar: "--ts-tab-pill-active-bg",
    label: "Active tag / switch color",
    tooltip: "Background fill of active clickable tag pills and active tab indicator.",
    defaultValue: DEFAULT_THEME_COLORS.activeBg,
  },
  {
    key: "activeText",
    settingId: "TagSelector.Colors.ActiveText",
    globalVar: "--ts-global-pill-active-text",
    nodeVar: "--ts-node-pill-active-text",
    tabVar: "--ts-tab-pill-active-text",
    label: "Active tag font color",
    tooltip: "Text color of active clickable tag pills.",
    defaultValue: DEFAULT_THEME_COLORS.activeText,
  },
  {
    key: "inactiveBg",
    settingId: "TagSelector.Colors.InactiveBg",
    globalVar: "--ts-global-pill-inactive-bg",
    nodeVar: "--ts-node-pill-inactive-bg",
    tabVar: "--ts-tab-pill-inactive-bg",
    label: "Disabled tag / switch color",
    tooltip: "Background fill of disabled (~) tag pills.",
    defaultValue: DEFAULT_THEME_COLORS.inactiveBg,
  },
  {
    key: "inactiveText",
    settingId: "TagSelector.Colors.InactiveText",
    globalVar: "--ts-global-pill-inactive-text",
    nodeVar: "--ts-node-pill-inactive-text",
    tabVar: "--ts-tab-pill-inactive-text",
    label: "Disabled tag font color",
    tooltip: "Text color of disabled (~) tag pills.",
    defaultValue: DEFAULT_THEME_COLORS.inactiveText,
  },
  {
    key: "negativeBg",
    settingId: "TagSelector.Colors.NegativeBg",
    globalVar: "--ts-global-pill-negative-bg",
    nodeVar: "--ts-node-pill-negative-bg",
    tabVar: "--ts-tab-pill-negative-bg",
    label: "Negative tag / switch color",
    tooltip: "Background fill of negative (!) tag pills.",
    defaultValue: DEFAULT_THEME_COLORS.negativeBg,
  },
  {
    key: "negativeText",
    settingId: "TagSelector.Colors.NegativeText",
    globalVar: "--ts-global-pill-negative-text",
    nodeVar: "--ts-node-pill-negative-text",
    tabVar: "--ts-tab-pill-negative-text",
    label: "Negative tag font color",
    tooltip: "Text color of negative (!) tag pills.",
    defaultValue: DEFAULT_THEME_COLORS.negativeText,
  },
  {
    key: "negativeBorder",
    settingId: "TagSelector.Colors.NegativeBorder",
    globalVar: "--ts-global-pill-negative-border",
    nodeVar: "--ts-node-pill-negative-border",
    tabVar: "--ts-tab-pill-negative-border",
    label: "Negative tag outline color",
    tooltip: "Outline / border color of negative (!) tag pills.",
    defaultValue: DEFAULT_THEME_COLORS.negativeBorder,
  },
  {
    key: "text",
    settingId: "TagSelector.Colors.Text",
    globalVar: "--ts-global-text",
    nodeVar: "--ts-node-text",
    tabVar: "--ts-tab-text",
    label: "General font color",
    tooltip: "Font color for tag input, raw text mode, and selected tab labels.",
    defaultValue: DEFAULT_THEME_COLORS.text,
  },
];

export const THEME_PRESETS = [
  { name: "Blue", activeBg: "#1d4ed8", activeText: "#ffffff" },
  { name: "Emerald", activeBg: "#047857", activeText: "#ffffff" },
  { name: "Violet", activeBg: "#6d28d9", activeText: "#ffffff" },
  { name: "Rose", activeBg: "#be123c", activeText: "#ffffff" },
  { name: "Amber", activeBg: "#b45309", activeText: "#ffffff" },
  { name: "Teal", activeBg: "#0f766e", activeText: "#ffffff" },
];

export const RANDOM_TAB_PALETTE = [
  { name: "Blue", activeBg: "#1d4ed8", activeText: "#ffffff" },
  { name: "Emerald", activeBg: "#047857", activeText: "#ffffff" },
  { name: "Violet", activeBg: "#6d28d9", activeText: "#ffffff" },
  { name: "Rose", activeBg: "#be123c", activeText: "#ffffff" },
  { name: "Amber", activeBg: "#b45309", activeText: "#ffffff" },
  { name: "Teal", activeBg: "#0f766e", activeText: "#ffffff" },
  { name: "Indigo", activeBg: "#4338ca", activeText: "#ffffff" },
  { name: "Crimson", activeBg: "#b91c1c", activeText: "#ffffff" },
  { name: "Cyan", activeBg: "#0e7490", activeText: "#ffffff" },
  { name: "Fuchsia", activeBg: "#a21caf", activeText: "#ffffff" },
  { name: "Forest", activeBg: "#15803d", activeText: "#ffffff" },
  { name: "Slate", activeBg: "#475569", activeText: "#ffffff" },
];

const FIELD_BY_KEY = new Map(COLOR_FIELDS.map((field) => [field.key, field]));

/**
 * Normalize a hex color string (#rgb, #rrggbb, rgb, rrggbb) to lowercase #rrggbb, or null if invalid.
 * Handles ComfyUI settings storing hex colors without a leading '#'.
 * @param {unknown} value
 * @returns {string|null}
 */
export function normalizeHexColor(value) {
  if (typeof value !== "string") {
    return null;
  }
  const raw = value.trim().toLowerCase();
  if (!raw) {
    return null;
  }
  const withHash = raw.startsWith("#") ? raw : `#${raw}`;
  if (!/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/.test(withHash)) {
    return null;
  }
  if (withHash.length === 4) {
    return `#${withHash[1]}${withHash[1]}${withHash[2]}${withHash[2]}${withHash[3]}${withHash[3]}`;
  }
  return withHash;
}

/**
 * Sanitize a per-node color override object, keeping only valid keys with normalized #rrggbb values.
 * @param {unknown} raw
 * @returns {Record<string, string>}
 */
export function sanitizeNodeColors(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {};
  }
  const clean = {};
  for (const field of COLOR_FIELDS) {
    const normalized = normalizeHexColor(raw[field.key]);
    if (normalized) {
      clean[field.key] = normalized;
    }
  }
  return clean;
}

/**
 * Apply or clear a global CSS custom property on the document root (or provided style object).
 * @param {string} key
 * @param {unknown} value
 * @param {CSSStyleDeclaration|null} [targetStyle]
 * @returns {string|null}
 */
export function applyGlobalColor(
  key,
  value,
  targetStyle = typeof document !== "undefined" ? document.documentElement?.style : null,
) {
  const field = FIELD_BY_KEY.get(key);
  if (!field || !targetStyle) {
    return null;
  }
  const normalized = normalizeHexColor(value);
  if (!normalized || normalized === field.defaultValue) {
    targetStyle.removeProperty(field.globalVar);
    return null;
  }
  targetStyle.setProperty(field.globalVar, normalized);
  return normalized;
}

/**
 * Apply or clear per-node or per-tab CSS custom properties on a widget root element.
 * @param {HTMLElement|null} rootEl
 * @param {unknown} colors
 * @param {"nodeVar"|"tabVar"} varKey
 * @returns {Record<string, string>}
 */
function applyScopedColors(rootEl, colors, varKey) {
  const clean = sanitizeNodeColors(colors);
  const style = rootEl?.style;
  if (!style) {
    return clean;
  }
  for (const field of COLOR_FIELDS) {
    if (clean[field.key]) {
      style.setProperty(field[varKey], clean[field.key]);
    } else {
      style.removeProperty(field[varKey]);
    }
  }
  return clean;
}

/**
 * Apply or clear per-node CSS custom properties on a widget root element.
 * @param {HTMLElement|null} rootEl
 * @param {unknown} nodeColors
 * @returns {Record<string, string>}
 */
export function applyNodeColors(rootEl, nodeColors) {
  return applyScopedColors(rootEl, nodeColors, "nodeVar");
}

/**
 * Apply or clear per-tab CSS custom properties on a widget root element.
 * @param {HTMLElement|null} rootEl
 * @param {unknown} tabColors
 * @returns {Record<string, string>}
 */
export function applyTabColors(rootEl, tabColors) {
  return applyScopedColors(rootEl, tabColors, "tabVar");
}

/**
 * Sanitize an array of per-tab color override maps, preserving null placeholders.
 * @param {unknown} rawList
 * @returns {Array<Record<string, string>|null>}
 */
export function sanitizeTabColorsList(rawList) {
  if (!Array.isArray(rawList)) {
    return [];
  }
  return rawList.map((entry) => {
    const clean = sanitizeNodeColors(entry);
    return Object.keys(clean).length > 0 ? clean : null;
  });
}

/**
 * Pick a random high-contrast tab color from RANDOM_TAB_PALETTE, avoiding usedColors when possible.
 * @param {string[]} [usedColors]
 * @param {() => number} [rng]
 * @returns {{ activeBg: string, activeText: string }}
 */
export function pickRandomTabColor(usedColors = [], rng = Math.random) {
  const used = new Set(
    (Array.isArray(usedColors) ? usedColors : [])
      .map((c) => normalizeHexColor(c))
      .filter(Boolean),
  );
  const available = RANDOM_TAB_PALETTE.filter((entry) => !used.has(entry.activeBg));
  const pool = available.length > 0 ? available : RANDOM_TAB_PALETTE;
  const r = Math.max(0, Math.min(0.999999, Number(rng?.()) || 0));
  const chosen = pool[Math.floor(r * pool.length)] || RANDOM_TAB_PALETTE[0];
  return { activeBg: chosen.activeBg, activeText: chosen.activeText };
}

/**
 * Resolve effective color map with precedence: tab > node > global > default.
 * @param {unknown} nodeColors
 * @param {unknown} globalColors
 * @param {unknown} [tabColors]
 * @returns {Record<string, string>}
 */
export function resolveEffectiveColors(nodeColors, globalColors, tabColors = null) {
  const cleanTab = sanitizeNodeColors(tabColors);
  const cleanNode = sanitizeNodeColors(nodeColors);
  const cleanGlobal = sanitizeNodeColors(globalColors);
  const resolved = {};
  for (const field of COLOR_FIELDS) {
    resolved[field.key] =
      cleanTab[field.key] ?? cleanNode[field.key] ?? cleanGlobal[field.key] ?? field.defaultValue;
  }
  return resolved;
}

/**
 * Stateless ComfyUI setting renderer: color swatch input + hex readout + reset button.
 * Commits via `setter` only on `change` so ComfyUI does not re-render mid-drag,
 * while calling `onLivePreview` on `input` for immediate visual feedback.
 * @param {string} defaultHex
 * @param {(hex: string) => void} [onLivePreview]
 * @returns {(name: string, setter: (value: string) => void, value: unknown) => HTMLElement}
 */
export function createColorSettingRenderer(defaultHex, onLivePreview) {
  const normalizedDefault = normalizeHexColor(defaultHex) ?? "#000000";

  return function renderColorSetting(name, setter, value) {
    const current = normalizeHexColor(value) ?? normalizedDefault;

    const row = document.createElement("div");
    row.className = "ts-setting-color-row";
    row.setAttribute("role", "group");
    row.setAttribute("aria-label", name || "Color");

    const input = document.createElement("input");
    input.type = "color";
    input.className = "ts-setting-color-input";
    input.value = current;
    input.title = name || "Color";
    input.setAttribute("aria-label", name || "Color");

    const hexLabel = document.createElement("span");
    hexLabel.className = "ts-setting-color-hex";
    hexLabel.textContent = current;

    const resetBtn = document.createElement("button");
    resetBtn.type = "button";
    resetBtn.className = "ts-setting-color-reset";
    resetBtn.textContent = "↺";
    resetBtn.title = `Reset to default (${normalizedDefault})`;
    resetBtn.setAttribute("aria-label", `Reset ${name || "color"} to default`);
    resetBtn.disabled = current === normalizedDefault;

    input.addEventListener("input", () => {
      const next = normalizeHexColor(input.value) ?? normalizedDefault;
      hexLabel.textContent = next;
      resetBtn.disabled = next === normalizedDefault;
      onLivePreview?.(next);
    });

    input.addEventListener("change", () => {
      const next = normalizeHexColor(input.value) ?? normalizedDefault;
      hexLabel.textContent = next;
      resetBtn.disabled = next === normalizedDefault;
      setter?.(next);
    });

    resetBtn.addEventListener("click", () => {
      input.value = normalizedDefault;
      hexLabel.textContent = normalizedDefault;
      resetBtn.disabled = true;
      onLivePreview?.(normalizedDefault);
      setter?.(normalizedDefault);
    });

    row.appendChild(input);
    row.appendChild(hexLabel);
    row.appendChild(resetBtn);
    return row;
  };
}
