/**
 * Pure ES-module tag parsing, state management, and formatting for ComfyUI-TagSelector.
 * Mirrors tag_parser.py with zero external dependencies or side effects.
 */

export const INACTIVE_TAG_PREFIX = "~";
export const NEGATIVE_TAG_PREFIX = "!";
export const TAG_STATES = ["active", "inactive", "negative"];
export const DEFAULT_TAB_NAME = "Tags";
export const TAB_HEADER_RE = /^\s*<<<TAB([*!@]*):(.*)>>>\s*$/;

/**
 * Resolve 'active' | 'inactive' | 'negative' from a tag item or state string.
 * @param {unknown} itemOrState
 * @param {"active"|"inactive"|"negative"} [fallback]
 * @returns {"active"|"inactive"|"negative"}
 */
export function resolveTagState(itemOrState, fallback = "active") {
  if (typeof itemOrState === "string") {
    const raw = itemOrState.trim().toLowerCase();
    return TAG_STATES.includes(raw) ? raw : fallback;
  }
  if (itemOrState && typeof itemOrState === "object") {
    if (typeof itemOrState.state === "string") {
      const norm = itemOrState.state.trim().toLowerCase();
      if (TAG_STATES.includes(norm)) {
        return norm;
      }
    }
    if (itemOrState.negative) {
      return "negative";
    }
    if (itemOrState.active !== undefined && itemOrState.active !== null) {
      return itemOrState.active ? "active" : "inactive";
    }
  }
  return fallback;
}

/**
 * Sanitize a tab name for safe header serialization.
 * @param {string} name
 * @param {string} [fallback]
 * @returns {string}
 */
export function sanitizeTabName(name, fallback = DEFAULT_TAB_NAME) {
  const cleaned = String(name ?? "")
    .replace(/[\r\n]/g, " ")
    .replace(/<<<|>>>/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned || fallback;
}

/**
 * Return true if any line in text is a serialized tab header.
 * @param {string} text
 * @returns {boolean}
 */
export function hasTabSections(text) {
  const lines = String(text ?? "").split(/\r?\n/);
  for (const line of lines) {
    if (TAB_HEADER_RE.test(line)) {
      return true;
    }
  }
  return false;
}

/**
 * Normalize a tag key for case- and underscore-insensitive deduplication.
 * @param {string} tag
 * @returns {string}
 */
export function normalizeTagKey(tag) {
  return String(tag ?? "").trim().toLowerCase().replace(/_/g, " ");
}

/**
 * Strip whitespace and any leading '~' / '!' marker, returning { tag, active, state }.
 * @param {string} token
 * @returns {{ tag: string, active: boolean, state: "active"|"inactive"|"negative" }}
 */
export function stripTagToken(token) {
  const raw = String(token ?? "").trim();
  if (raw.startsWith(INACTIVE_TAG_PREFIX)) {
    const clean = raw.replace(/^~+/, "").trim();
    return { tag: clean, active: false, state: "inactive" };
  }
  if (raw.startsWith(NEGATIVE_TAG_PREFIX)) {
    const clean = raw.replace(/^!+/, "").trim();
    return { tag: clean, active: false, state: "negative" };
  }
  return { tag: raw, active: true, state: "active" };
}

/**
 * Sanitize an optional tag group name for safe serialization.
 * @param {string} name
 * @returns {string}
 */
export function sanitizeGroupName(name) {
  return String(name ?? "")
    .replace(/[\r\n]/g, " ")
    .replace(/<<|>>|::|,/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Return { openers: Map<number, number>, closers: Map<number, number> } for balanced unescaped '<<' and '>>'.
 * @param {string} text
 * @returns {{ openers: Map<number, number>, closers: Map<number, number> }}
 */
function pairedDoubleAngleIndices(text) {
  const stack = [];
  const openers = new Map();
  const closers = new Map();
  let escaped = false;
  let i = 0;

  while (i < text.length) {
    const ch = text[i];
    if (escaped) {
      escaped = false;
      i += 1;
      continue;
    }
    if (ch === "\\") {
      escaped = true;
      i += 1;
      continue;
    }
    if (text.slice(i, i + 2) === "<<") {
      stack.push(i);
      i += 2;
      continue;
    }
    if (text.slice(i, i + 2) === ">>") {
      if (stack.length > 0) {
        const opener = stack.pop();
        openers.set(opener, i);
        closers.set(i, opener);
      }
      i += 2;
      continue;
    }
    i += 1;
  }

  return { openers, closers };
}

/**
 * Return a Set of character indices belonging to balanced, unescaped (...) and [...] pairs.
 * Stray/unbalanced emoticons like ":)" or ":(" are not added so they never swallow commas.
 * @param {string} text
 * @returns {Set<number>}
 */
function pairedBracketIndices(text) {
  const stacks = { "(": [], "[": [] };
  const paired = new Set();
  let escaped = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === "\\") {
      escaped = true;
      continue;
    }
    if (ch === "(" || ch === "[") {
      stacks[ch].push(i);
    } else if (ch === ")") {
      if (stacks["("].length > 0) {
        const opener = stacks["("].pop();
        paired.add(opener);
        paired.add(i);
      }
    } else if (ch === "]") {
      if (stacks["["].length > 0) {
        const opener = stacks["["].pop();
        paired.add(opener);
        paired.add(i);
      }
    }
  }

  return paired;
}

/**
 * Split text on commas outside balanced unescaped (...), [...], and <<...>>.
 * @param {string} text
 * @returns {string[]}
 */
export function splitTopLevelCommas(text) {
  const raw = String(text ?? "");
  if (!raw.trim()) {
    return [];
  }

  const paired = pairedBracketIndices(raw);
  const { openers: angleOpeners, closers: angleClosers } = pairedDoubleAngleIndices(raw);
  const parts = [];
  let buf = "";
  let depth = 0;
  let escaped = false;
  let i = 0;

  while (i < raw.length) {
    const ch = raw[i];
    if (escaped) {
      buf += ch;
      escaped = false;
      i += 1;
      continue;
    }
    if (ch === "\\") {
      buf += ch;
      escaped = true;
      i += 1;
      continue;
    }
    if (angleOpeners.has(i)) {
      depth += 1;
      buf += "<<";
      i += 2;
      continue;
    }
    if (angleClosers.has(i)) {
      depth = Math.max(0, depth - 1);
      buf += ">>";
      i += 2;
      continue;
    }
    if (paired.has(i)) {
      if (ch === "(" || ch === "[") {
        depth += 1;
      } else if (ch === ")" || ch === "]") {
        depth = Math.max(0, depth - 1);
      }
      buf += ch;
      i += 1;
      continue;
    }
    if (ch === "," && depth === 0) {
      const trimmed = buf.trim();
      if (trimmed) {
        parts.push(trimmed);
      }
      buf = "";
      i += 1;
      continue;
    }
    buf += ch;
    i += 1;
  }

  const tail = buf.trim();
  if (tail) {
    parts.push(tail);
  }
  return parts;
}

/**
 * Find the last top-level ',' or '\n' index outside open (...), [...], or <<...>> while typing.
 * @param {string} text
 * @returns {number}
 */
export function findLastTopLevelDelimiter(text) {
  const raw = String(text ?? "");
  let parenDepth = 0;
  let bracketDepth = 0;
  let angleDepth = 0;
  let escaped = false;
  let lastIdx = -1;
  let i = 0;

  while (i < raw.length) {
    const ch = raw[i];
    if (escaped) {
      escaped = false;
      i += 1;
      continue;
    }
    if (ch === "\\") {
      escaped = true;
      i += 1;
      continue;
    }
    if (raw.slice(i, i + 2) === "<<") {
      angleDepth += 1;
      i += 2;
      continue;
    }
    if (raw.slice(i, i + 2) === ">>") {
      angleDepth = Math.max(0, angleDepth - 1);
      i += 2;
      continue;
    }
    if (ch === "(") {
      parenDepth += 1;
    } else if (ch === ")") {
      parenDepth = Math.max(0, parenDepth - 1);
    } else if (ch === "[") {
      bracketDepth += 1;
    } else if (ch === "]") {
      bracketDepth = Math.max(0, bracketDepth - 1);
    } else if ((ch === "," || ch === "\n") && parenDepth === 0 && bracketDepth === 0 && angleDepth === 0) {
      lastIdx = i;
    }
    i += 1;
  }

  return lastIdx;
}

function findGroupNameSeparator(inner) {
  const paired = pairedBracketIndices(inner);
  const { openers: angleOpeners, closers: angleClosers } = pairedDoubleAngleIndices(inner);
  let depth = 0;
  let escaped = false;
  let i = 0;

  while (i < inner.length) {
    const ch = inner[i];
    if (escaped) {
      escaped = false;
      i += 1;
      continue;
    }
    if (ch === "\\") {
      escaped = true;
      i += 1;
      continue;
    }
    if (angleOpeners.has(i)) {
      depth += 1;
      i += 2;
      continue;
    }
    if (angleClosers.has(i)) {
      depth = Math.max(0, depth - 1);
      i += 2;
      continue;
    }
    if (paired.has(i)) {
      if (ch === "(" || ch === "[") {
        depth += 1;
      } else if (ch === ")" || ch === "]") {
        depth = Math.max(0, depth - 1);
      }
      i += 1;
      continue;
    }
    if (depth === 0) {
      if (ch === ",") {
        return -1;
      }
      if (inner.slice(i, i + 2) === "::") {
        return i;
      }
    }
    i += 1;
  }
  return -1;
}

/**
 * Parse a balanced '<<...>>' group token into { name, tags }, or null.
 * @param {string} cleanTag
 * @param {{ deduplicate?: boolean }} [options]
 * @returns {{ name: string, tags: Array<{ tag: string, active: boolean, state: "active"|"inactive"|"negative" }> } | null}
 */
export function parseGroupToken(cleanTag, options = {}) {
  const deduplicate = Boolean(options.deduplicate);
  const raw = String(cleanTag ?? "").trim();
  if (!raw.startsWith("<<") || !raw.endsWith(">>")) {
    return null;
  }
  const { openers } = pairedDoubleAngleIndices(raw);
  if (openers.get(0) !== raw.length - 2) {
    return null;
  }

  const inner = raw.slice(2, -2).trim();
  if (!inner) {
    return null;
  }

  let name = "";
  let body = inner;
  const sepIdx = findGroupNameSeparator(inner);
  if (sepIdx !== -1) {
    const candidate = inner.slice(0, sepIdx).trim();
    const rest = inner.slice(sepIdx + 2).trim();
    if (
      candidate &&
      !candidate.includes("<") &&
      !candidate.includes(">") &&
      !/^-?\d+(?:\.\d+)?$/.test(candidate) &&
      rest
    ) {
      name = sanitizeGroupName(candidate);
      body = rest;
    }
  }

  const subTags = [];
  const seen = new Set();
  for (const part of splitTopLevelCommas(body)) {
    const { tag: subClean, state: subState } = stripTagToken(part);
    if (!subClean) {
      continue;
    }
    if (deduplicate) {
      const key = normalizeTagKey(subClean);
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
    }
    subTags.push({ tag: subClean, active: subState === "active", state: subState });
  }

  if (subTags.length === 0) {
    return null;
  }
  return { name, tags: subTags };
}

/**
 * Format a tag group back to '<<tag1, ~tag2, !tag3>>' or '<<Name:: ...>>' (prefixed with '~'/'!' if non-active).
 * @param {string} name
 * @param {Array<{ tag: string, active?: boolean, state?: string }>} subTags
 * @param {{ active?: boolean, state?: string }} [options]
 * @returns {string}
 */
export function formatGroupToken(name, subTags, options = {}) {
  const outerState = TAG_STATES.includes(options.state)
    ? options.state
    : options.active !== undefined
      ? (options.active ? "active" : "inactive")
      : "active";
  const tokens = [];
  for (const sub of subTags || []) {
    const tag = String(sub?.tag ?? "").trim();
    if (!tag) {
      continue;
    }
    const subState = resolveTagState(sub);
    if (subState === "inactive") {
      tokens.push(`${INACTIVE_TAG_PREFIX}${tag}`);
    } else if (subState === "negative") {
      tokens.push(`${NEGATIVE_TAG_PREFIX}${tag}`);
    } else {
      tokens.push(tag);
    }
  }
  if (tokens.length === 0) {
    return "";
  }
  let body = tokens.join(", ");
  const cleanName = sanitizeGroupName(name);
  if (cleanName) {
    body = `${cleanName}:: ${body}`;
  }
  const wrapped = `<<${body}>>`;
  if (outerState === "inactive") {
    return `${INACTIVE_TAG_PREFIX}${wrapped}`;
  }
  if (outerState === "negative") {
    return `${NEGATIVE_TAG_PREFIX}${wrapped}`;
  }
  return wrapped;
}

/**
 * Expand any group items into flat [{ tag, active, state, group }] entries.
 * @param {Array<object>} items
 * @returns {Array<{ tag: string, active: boolean, state: "active"|"inactive"|"negative", group: number }>}
 */
export function expandTagItems(items) {
  const expanded = [];
  for (const item of items || []) {
    const gIdx = Number(item?.group ?? 0) || 0;
    if (item?.isGroup) {
      const outerState = resolveTagState(item);
      for (const sub of item.tags || []) {
        const tag = String(sub?.tag ?? "").trim();
        if (!tag) {
          continue;
        }
        let effState;
        if (outerState === "inactive") {
          effState = "inactive";
        } else if (outerState === "negative") {
          effState = resolveTagState(sub) === "inactive" ? "inactive" : "negative";
        } else {
          effState = resolveTagState(sub);
        }
        expanded.push({
          tag,
          active: effState === "active",
          state: effState,
          group: gIdx,
        });
      }
    } else {
      const tag = String(item?.tag ?? "").trim();
      if (tag) {
        const effState = resolveTagState(item);
        expanded.push({
          tag,
          active: effState === "active",
          state: effState,
          group: gIdx,
        });
      }
    }
  }
  return expanded;
}

/**
 * Check whether raw text contains blank-line (\n\n) separated groups.
 * @param {string} text
 * @returns {boolean}
 */
export function hasBlankLineGroups(text) {
  return /\r?\n\s*\r?\n/.test(String(text ?? "").trim());
}

/**
 * Parse a single block across lines and top-level commas.
 * @param {string} block
 * @returns {Array<{ tag: string, active: boolean }>}
 */
function parseBlockTokens(block) {
  const tokens = [];
  const lines = String(block ?? "").split(/\r?\n/);
  for (const line of lines) {
    for (const part of splitTopLevelCommas(line)) {
      const parsed = stripTagToken(part);
      if (parsed.tag) {
        tokens.push(parsed);
      }
    }
  }
  return tokens;
}

/**
 * Parse CSV/newline text or an array into [{ tag, active, state, group }].
 * @param {string|Array} value
 * @param {{ preserveGroups?: boolean, deduplicate?: boolean }} [options]
 * @returns {Array<{ tag: string, active: boolean, state: "active"|"inactive"|"negative", group: number }>}
 */
export function parseTagStates(value, options = {}) {
  const preserveGroups = Boolean(options.preserveGroups);
  const deduplicate = Boolean(options.deduplicate);

  if (!value) {
    return [];
  }

  const out = [];
  const seen = new Set();

  const addItem = (tag, state, group, groupMeta = null) => {
    if (!tag && !groupMeta) {
      return;
    }
    const effState = TAG_STATES.includes(state) ? state : "active";
    const parsedGroup = groupMeta !== null ? groupMeta : parseGroupToken(tag, { deduplicate });
    if (parsedGroup !== null) {
      const canonical = formatGroupToken(parsedGroup.name, parsedGroup.tags, { state: "active" });
      if (!canonical) {
        return;
      }
      if (deduplicate) {
        const key = normalizeTagKey(canonical);
        if (seen.has(key)) {
          return;
        }
        seen.add(key);
      }
      out.push({
        tag: canonical,
        active: effState === "active",
        state: effState,
        group: Number(group) || 0,
        isGroup: true,
        name: parsedGroup.name,
        tags: parsedGroup.tags,
      });
      return;
    }

    if (deduplicate) {
      const key = normalizeTagKey(tag);
      if (seen.has(key)) {
        return;
      }
      seen.add(key);
    }
    out.push({ tag, active: effState === "active", state: effState, group: Number(group) || 0 });
  };

  if (typeof value === "string") {
    const text = value.trim();
    if (!text) {
      return [];
    }
    if (preserveGroups) {
      const blocks = text.split(/\r?\n\s*\r?\n/);
      blocks.forEach((block, gIdx) => {
        for (const item of parseBlockTokens(block)) {
          addItem(item.tag, item.state, gIdx);
        }
      });
    } else {
      for (const item of parseBlockTokens(text)) {
        addItem(item.tag, item.state, 0);
      }
    }
    return out;
  }

  if (Array.isArray(value)) {
    for (const entry of value) {
      if (entry && typeof entry === "object") {
        if (entry.isGroup && Array.isArray(entry.tags)) {
          const subTags = [];
          const subSeen = new Set();
          for (const sub of entry.tags) {
            const { tag: subClean, state: subTokState } = stripTagToken(sub?.tag ?? sub?.name ?? "");
            if (!subClean) {
              continue;
            }
            if (deduplicate) {
              const skey = normalizeTagKey(subClean);
              if (subSeen.has(skey)) {
                continue;
              }
              subSeen.add(skey);
            }
            const subState = subTokState !== "active" ? subTokState : resolveTagState(sub, "active");
            subTags.push({ tag: subClean, active: subState === "active", state: subState });
          }
          if (subTags.length > 0) {
            const group = preserveGroups ? Number(entry.group ?? 0) || 0 : 0;
            const outerState = resolveTagState(entry, "active");
            addItem("", outerState, group, {
              name: sanitizeGroupName(entry.name ?? ""),
              tags: subTags,
            });
          }
          continue;
        }
        const { tag, state: tokState } = stripTagToken(entry.tag ?? entry.name ?? "");
        const effState = tokState !== "active" ? tokState : resolveTagState(entry, "active");
        const group = preserveGroups ? Number(entry.group ?? 0) || 0 : 0;
        addItem(tag, effState, group);
      } else {
        for (const sub of parseTagStates(String(entry ?? ""), { preserveGroups, deduplicate: false })) {
          addItem(sub.tag, sub.state, preserveGroups ? sub.group : 0, sub.isGroup ? { name: sub.name, tags: sub.tags } : null);
        }
      }
    }
  }

  return out;
}

/**
 * Format tag items back to comma-separated text, preserving '~', '!' and optional '\n\n' groups.
 * @param {Array<{ tag: string, active?: boolean, state?: string, group?: number }>} items
 * @param {{ includeInactive?: boolean, separator?: string, preserveGroups?: boolean }} [options]
 * @returns {string}
 */
export function formatTagStates(items, options = {}) {
  if (!Array.isArray(items) || items.length === 0) {
    return "";
  }

  const includeInactive = options.includeInactive !== undefined ? Boolean(options.includeInactive) : true;
  const separator = options.separator !== undefined && options.separator !== null ? String(options.separator) : ", ";
  const preserveGroups = Boolean(options.preserveGroups);

  const itemTokens = (item) => {
    const itemState = resolveTagState(item);
    if (item?.isGroup) {
      if (includeInactive) {
        const tok = formatGroupToken(item.name ?? "", item.tags ?? [], {
          state: itemState,
        });
        return tok ? [tok] : [];
      }
      if (itemState !== "active") {
        return [];
      }
      const out = [];
      for (const sub of item.tags || []) {
        const tag = String(sub?.tag ?? "").trim();
        if (tag && resolveTagState(sub) === "active") {
          out.push(tag);
        }
      }
      return out;
    }

    const tag = String(item?.tag ?? "").trim();
    if (!tag) {
      return [];
    }
    if (itemState === "active") {
      return [tag];
    }
    if (includeInactive) {
      const prefix = itemState === "negative" ? NEGATIVE_TAG_PREFIX : INACTIVE_TAG_PREFIX;
      return [`${prefix}${tag}`];
    }
    return [];
  };

  if (!preserveGroups) {
    const tokens = [];
    for (const item of items) {
      tokens.push(...itemTokens(item));
    }
    return tokens.join(separator);
  }

  const groups = new Map();
  for (const item of items) {
    const itemToks = itemTokens(item);
    if (itemToks.length === 0) {
      continue;
    }
    const gIdx = Number(item.group ?? 0) || 0;
    if (!groups.has(gIdx)) {
      groups.set(gIdx, []);
    }
    groups.get(gIdx).push(...itemToks);
  }

  const blocks = [];
  for (const groupTokens of groups.values()) {
    if (groupTokens.length > 0) {
      blocks.push(groupTokens.join(separator));
    }
  }
  return blocks.join("\n\n");
}

/**
 * Parse plain or <<<TAB:name>>>-sectioned tags into { tabs, activeIndex }.
 * @param {string|Array} value
 * @param {{ preserveGroups?: boolean, deduplicate?: boolean }} [options]
 * @returns {{ tabs: Array<{ name: string, items: Array<{ tag: string, active: boolean, group: number }> }>, activeIndex: number }}
 */
export function parseTabbedTags(value, options = {}) {
  const preserveGroups = Boolean(options.preserveGroups);
  const deduplicate = Boolean(options.deduplicate);

  if (!value) {
    return { tabs: [{ name: DEFAULT_TAB_NAME, items: [], autoSync: true }], activeIndex: 0 };
  }

  if (typeof value !== "string" || !hasTabSections(value)) {
    const items = parseTagStates(value, { preserveGroups, deduplicate });
    return { tabs: [{ name: DEFAULT_TAB_NAME, items, autoSync: true }], activeIndex: 0 };
  }

  const sections = [];
  let leadingLines = [];
  let current = null;
  let activeIndex = null;

  for (const line of value.split(/\r?\n/)) {
    const match = TAB_HEADER_RE.exec(line);
    if (match) {
      if (!current && leadingLines.some((ln) => ln.trim())) {
        sections.push({ name: DEFAULT_TAB_NAME, lines: leadingLines, autoSync: true });
        leadingLines = [];
      }
      const tabNum = sections.length + 1;
      const flags = match[1] || "";
      const tabName = sanitizeTabName(match[2], `Tab ${tabNum}`);
      current = { name: tabName, lines: [], autoSync: !flags.includes("!") };
      sections.push(current);
      if (flags.includes("*") && activeIndex === null) {
        activeIndex = sections.length - 1;
      }
    } else if (!current) {
      leadingLines.push(line);
    } else {
      current.lines.push(line);
    }
  }

  if (sections.length === 0) {
    const items = parseTagStates(value, { preserveGroups, deduplicate });
    return { tabs: [{ name: DEFAULT_TAB_NAME, items, autoSync: true }], activeIndex: 0 };
  }

  const tabs = sections.map((sec) => ({
    name: sec.name,
    items: parseTagStates(sec.lines.join("\n"), { preserveGroups, deduplicate }),
    autoSync: sec.autoSync !== false,
  }));

  const resolvedActive =
    activeIndex === null ? 0 : Math.max(0, Math.min(activeIndex, tabs.length - 1));
  return { tabs, activeIndex: resolvedActive };
}

/**
 * Format tabbed tag items into serialized text, preserving backward compatibility for single default tab.
 * @param {Array<{ name: string, items: Array<{ tag: string, active: boolean, group?: number }> }>} tabs
 * @param {{ activeIndex?: number, includeInactive?: boolean, separator?: string, preserveGroups?: boolean }} [options]
 * @returns {string}
 */
export function formatTabbedTags(tabs, options = {}) {
  if (!Array.isArray(tabs) || tabs.length === 0) {
    return "";
  }

  const activeIndex = Math.max(0, Math.min(Number(options.activeIndex ?? 0) || 0, tabs.length - 1));
  const includeInactive = options.includeInactive !== undefined ? Boolean(options.includeInactive) : true;
  const separator = options.separator !== undefined && options.separator !== null ? String(options.separator) : ", ";
  const preserveGroups = Boolean(options.preserveGroups);

  if (
    tabs.length === 1 &&
    sanitizeTabName(tabs[0]?.name ?? "") === DEFAULT_TAB_NAME &&
    tabs[0]?.autoSync !== false
  ) {
    return formatTagStates(tabs[0]?.items ?? [], {
      includeInactive,
      separator,
      preserveGroups,
    });
  }

  const lines = [];
  tabs.forEach((tab, idx) => {
    const name = sanitizeTabName(tab?.name ?? "", `Tab ${idx + 1}`);
    const flags = (idx === activeIndex ? "*" : "") + (tab?.autoSync === false ? "!" : "");
    lines.push(`<<<TAB${flags}:${name}>>>`);
    const body = formatTagStates(tab?.items ?? [], {
      includeInactive,
      separator,
      preserveGroups,
    });
    if (body) {
      lines.push(body);
    }
  });
  return lines.join("\n");
}

/**
 * Build a single tag-group item from arbitrary pasted text (comma/newline/tabbed or a single <<...>> group).
 * @param {string} rawText
 * @param {{ deduplicate?: boolean, group?: number }} [options]
 * @returns {{ tag: string, active: boolean, group: number, isGroup: true, name: string, tags: Array<{ tag: string, active: boolean }> } | null}
 */
export function buildGroupItemFromText(rawText, options = {}) {
  const text = String(rawText ?? "").trim();
  if (!text) {
    return null;
  }
  const deduplicate = Boolean(options.deduplicate);
  const group = Number(options.group ?? 0) || 0;

  let parsed;
  if (hasTabSections(text)) {
    const tabbed = parseTabbedTags(text, { preserveGroups: false, deduplicate });
    parsed = tabbed.tabs.flatMap((t) => t.items || []);
  } else {
    parsed = parseTagStates(text, { preserveGroups: false, deduplicate });
  }

  if (parsed.length === 0) {
    return null;
  }

  if (parsed.length === 1 && parsed[0].isGroup) {
    const outerState = resolveTagState(parsed[0]);
    return {
      ...parsed[0],
      active: outerState === "active",
      state: outerState,
      group,
      tags: (parsed[0].tags || []).map((sub) => {
        const subState = resolveTagState(sub);
        return { tag: sub.tag, active: subState === "active", state: subState };
      }),
    };
  }

  const expanded = expandTagItems(parsed);
  const subTags = [];
  const seen = new Set();
  for (const item of expanded) {
    const clean = String(item?.tag ?? "").trim();
    if (!clean) {
      continue;
    }
    if (deduplicate) {
      const key = normalizeTagKey(clean);
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
    }
    const subState = resolveTagState(item);
    subTags.push({ tag: clean, active: subState === "active", state: subState });
  }

  if (subTags.length === 0) {
    return null;
  }

  return {
    tag: formatGroupToken("", subTags, { state: "active" }),
    active: true,
    state: "active",
    group,
    isGroup: true,
    name: "",
    tags: subTags,
  };
}

/**
 * Merge disabled (~) and negative (!) states from previousItems onto incomingItems so manual fetches
 * preserve locally toggled tags, groups, and group sub-tags.
 * @param {Array<object>} incomingItems
 * @param {Array<object>} previousItems
 * @returns {Array<object>}
 */
export function preserveDisabledTagStates(incomingItems, previousItems) {
  if (!Array.isArray(incomingItems) || incomingItems.length === 0) {
    return [];
  }
  if (!Array.isArray(previousItems) || previousItems.length === 0) {
    return incomingItems;
  }

  const stateByFlatKey = new Map();
  for (const flat of expandTagItems(previousItems)) {
    const st = resolveTagState(flat);
    if (st !== "active") {
      stateByFlatKey.set(normalizeTagKey(flat.tag), st);
    }
  }

  const groupStateByKey = new Map();
  const groupStateByName = new Map();
  for (const prev of previousItems) {
    if (!prev?.isGroup) {
      continue;
    }
    const st = resolveTagState(prev);
    if (st !== "active") {
      groupStateByKey.set(normalizeTagKey(prev.tag), st);
      const normName = normalizeTagKey(prev.name);
      if (normName) {
        groupStateByName.set(normName, st);
      }
    }
  }

  if (
    stateByFlatKey.size === 0 &&
    groupStateByKey.size === 0 &&
    groupStateByName.size === 0
  ) {
    return incomingItems;
  }

  return incomingItems.map((item) => {
    if (!item) {
      return item;
    }
    if (item.isGroup) {
      const nextSubTags = (item.tags || []).map((sub) => {
        const subState = resolveTagState(sub);
        if (subState === "active") {
          const preserved = stateByFlatKey.get(normalizeTagKey(sub.tag));
          if (preserved) {
            return { ...sub, active: false, state: preserved };
          }
        }
        return { ...sub, active: subState === "active", state: subState };
      });
      const normGroupKey = normalizeTagKey(item.tag);
      const normGroupName = normalizeTagKey(item.name);
      const curState = resolveTagState(item);
      const nextState =
        curState !== "active"
          ? curState
          : groupStateByKey.get(normGroupKey) ??
            (normGroupName ? groupStateByName.get(normGroupName) : null) ??
            "active";
      const canonical = formatGroupToken(item.name ?? "", nextSubTags, { state: "active" });
      return {
        ...item,
        tag: canonical || item.tag,
        active: nextState === "active",
        state: nextState,
        tags: nextSubTags,
      };
    }
    const curState = resolveTagState(item);
    if (curState === "active") {
      const preserved = stateByFlatKey.get(normalizeTagKey(item.tag));
      if (preserved) {
        return { ...item, active: false, state: preserved };
      }
    }
    return item;
  });
}
