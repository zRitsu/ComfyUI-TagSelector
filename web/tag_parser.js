/**
 * Pure ES-module tag parsing, state management, and formatting for ComfyUI-TagSelector.
 * Mirrors tag_parser.py with zero external dependencies or side effects.
 */

export const INACTIVE_TAG_PREFIX = "~";
export const DEFAULT_TAB_NAME = "Tags";
export const TAB_HEADER_RE = /^\s*<<<TAB(\*?):(.*)>>>\s*$/;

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
 * Strip whitespace and any leading '~' inactive marker, returning { tag, active }.
 * @param {string} token
 * @returns {{ tag: string, active: boolean }}
 */
export function stripTagToken(token) {
  const raw = String(token ?? "").trim();
  if (raw.startsWith(INACTIVE_TAG_PREFIX)) {
    const clean = raw.replace(/^~+/, "").trim();
    return { tag: clean, active: false };
  }
  return { tag: raw, active: true };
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
 * @returns {{ name: string, tags: Array<{ tag: string, active: boolean }> } | null}
 */
export function parseGroupToken(cleanTag, options = {}) {
  const deduplicate = options.deduplicate !== undefined ? Boolean(options.deduplicate) : true;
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
    const { tag: subClean, active: subActive } = stripTagToken(part);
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
    subTags.push({ tag: subClean, active: Boolean(subActive) });
  }

  if (subTags.length === 0) {
    return null;
  }
  return { name, tags: subTags };
}

/**
 * Format a tag group back to '<<tag1, ~tag2>>' or '<<Name:: tag1, ~tag2>>' (prefixed with '~' if inactive).
 * @param {string} name
 * @param {Array<{ tag: string, active?: boolean }>} subTags
 * @param {{ active?: boolean }} [options]
 * @returns {string}
 */
export function formatGroupToken(name, subTags, options = {}) {
  const active = options.active !== undefined ? Boolean(options.active) : true;
  const tokens = [];
  for (const sub of subTags || []) {
    const tag = String(sub?.tag ?? "").trim();
    if (!tag) {
      continue;
    }
    tokens.push(sub.active !== false ? tag : `${INACTIVE_TAG_PREFIX}${tag}`);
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
  return active ? wrapped : `${INACTIVE_TAG_PREFIX}${wrapped}`;
}

/**
 * Expand any group items into flat [{ tag, active, group }] entries.
 * @param {Array<object>} items
 * @returns {Array<{ tag: string, active: boolean, group: number }>}
 */
export function expandTagItems(items) {
  const expanded = [];
  for (const item of items || []) {
    const gIdx = Number(item?.group ?? 0) || 0;
    if (item?.isGroup) {
      const outerActive = item.active !== false;
      for (const sub of item.tags || []) {
        const tag = String(sub?.tag ?? "").trim();
        if (!tag) {
          continue;
        }
        expanded.push({
          tag,
          active: outerActive && sub.active !== false,
          group: gIdx,
        });
      }
    } else {
      const tag = String(item?.tag ?? "").trim();
      if (tag) {
        expanded.push({
          tag,
          active: item.active !== false,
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
 * Parse CSV/newline text or an array into [{ tag, active, group }].
 * @param {string|Array} value
 * @param {{ preserveGroups?: boolean, deduplicate?: boolean }} [options]
 * @returns {Array<{ tag: string, active: boolean, group: number }>}
 */
export function parseTagStates(value, options = {}) {
  const preserveGroups = Boolean(options.preserveGroups);
  const deduplicate = options.deduplicate !== undefined ? Boolean(options.deduplicate) : true;

  if (!value) {
    return [];
  }

  const out = [];
  const seen = new Set();

  const addItem = (tag, active, group, groupMeta = null) => {
    if (!tag && !groupMeta) {
      return;
    }
    const parsedGroup = groupMeta !== null ? groupMeta : parseGroupToken(tag, { deduplicate });
    if (parsedGroup !== null) {
      const canonical = formatGroupToken(parsedGroup.name, parsedGroup.tags, { active: true });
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
        active: Boolean(active),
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
    out.push({ tag, active: Boolean(active), group: Number(group) || 0 });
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
          addItem(item.tag, item.active, gIdx);
        }
      });
    } else {
      for (const item of parseBlockTokens(text)) {
        addItem(item.tag, item.active, 0);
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
            const { tag: subClean, active: subTokActive } = stripTagToken(sub?.tag ?? sub?.name ?? "");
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
            const subActive = (sub?.active !== undefined ? Boolean(sub.active) : subTokActive) && subTokActive;
            subTags.push({ tag: subClean, active: subActive });
          }
          if (subTags.length > 0) {
            const group = preserveGroups ? Number(entry.group ?? 0) || 0 : 0;
            addItem("", entry.active !== false, group, {
              name: sanitizeGroupName(entry.name ?? ""),
              tags: subTags,
            });
          }
          continue;
        }
        const { tag, active: tokActive } = stripTagToken(entry.tag ?? entry.name ?? "");
        const active = (entry.active !== undefined ? Boolean(entry.active) : tokActive) && tokActive;
        const group = preserveGroups ? Number(entry.group ?? 0) || 0 : 0;
        addItem(tag, active, group);
      } else {
        for (const sub of parseTagStates(String(entry ?? ""), { preserveGroups, deduplicate: false })) {
          addItem(sub.tag, sub.active, preserveGroups ? sub.group : 0, sub.isGroup ? { name: sub.name, tags: sub.tags } : null);
        }
      }
    }
  }

  return out;
}

/**
 * Format tag items back to comma-separated text, preserving '~' and optional '\n\n' groups.
 * @param {Array<{ tag: string, active: boolean, group?: number }>} items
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
    if (item?.isGroup) {
      if (includeInactive) {
        const tok = formatGroupToken(item.name ?? "", item.tags ?? [], {
          active: item.active !== false,
        });
        return tok ? [tok] : [];
      }
      if (item.active === false) {
        return [];
      }
      const out = [];
      for (const sub of item.tags || []) {
        const tag = String(sub?.tag ?? "").trim();
        if (tag && sub.active !== false) {
          out.push(tag);
        }
      }
      return out;
    }

    const tag = String(item?.tag ?? "").trim();
    if (!tag) {
      return [];
    }
    if (item.active !== false) {
      return [tag];
    }
    if (includeInactive) {
      return [`${INACTIVE_TAG_PREFIX}${tag}`];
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
  const deduplicate = options.deduplicate !== undefined ? Boolean(options.deduplicate) : true;

  if (!value) {
    return { tabs: [{ name: DEFAULT_TAB_NAME, items: [] }], activeIndex: 0 };
  }

  if (typeof value !== "string" || !hasTabSections(value)) {
    const items = parseTagStates(value, { preserveGroups, deduplicate });
    return { tabs: [{ name: DEFAULT_TAB_NAME, items }], activeIndex: 0 };
  }

  const sections = [];
  let leadingLines = [];
  let current = null;
  let activeIndex = null;

  for (const line of value.split(/\r?\n/)) {
    const match = TAB_HEADER_RE.exec(line);
    if (match) {
      if (!current && leadingLines.some((ln) => ln.trim())) {
        sections.push({ name: DEFAULT_TAB_NAME, lines: leadingLines });
        leadingLines = [];
      }
      const tabNum = sections.length + 1;
      const tabName = sanitizeTabName(match[2], `Tab ${tabNum}`);
      current = { name: tabName, lines: [] };
      sections.push(current);
      if (match[1] === "*" && activeIndex === null) {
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
    return { tabs: [{ name: DEFAULT_TAB_NAME, items }], activeIndex: 0 };
  }

  const tabs = sections.map((sec) => ({
    name: sec.name,
    items: parseTagStates(sec.lines.join("\n"), { preserveGroups, deduplicate }),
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

  if (tabs.length === 1 && sanitizeTabName(tabs[0]?.name ?? "") === DEFAULT_TAB_NAME) {
    return formatTagStates(tabs[0]?.items ?? [], {
      includeInactive,
      separator,
      preserveGroups,
    });
  }

  const lines = [];
  tabs.forEach((tab, idx) => {
    const name = sanitizeTabName(tab?.name ?? "", `Tab ${idx + 1}`);
    const marker = idx === activeIndex ? "*" : "";
    lines.push(`<<<TAB${marker}:${name}>>>`);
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
  const deduplicate = options.deduplicate !== undefined ? Boolean(options.deduplicate) : true;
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
    return {
      ...parsed[0],
      group,
      tags: (parsed[0].tags || []).map((sub) => ({ tag: sub.tag, active: sub.active !== false })),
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
    subTags.push({ tag: clean, active: item.active !== false });
  }

  if (subTags.length === 0) {
    return null;
  }

  return {
    tag: formatGroupToken("", subTags, { active: true }),
    active: true,
    group,
    isGroup: true,
    name: "",
    tags: subTags,
  };
}

/**
 * Parse text into span records preserving exact character offsets for in-place toggling.
 * Skips <<<TAB:...>>> header lines and lone '~' tokens while typing.
 * @param {string} text
 * @returns {Array<{ tag: string, active: boolean, start: number, end: number, tagStart: number, raw: string, isGroup?: boolean, name?: string, tags?: Array<{ tag: string, active: boolean }> }>}
 */
export function parseTagSpans(text) {
  const source = String(text ?? "");
  if (!source.trim()) {
    return [];
  }

  const spans = [];
  let lineStart = 0;

  while (lineStart <= source.length) {
    const nlIdx = source.indexOf("\n", lineStart);
    const rawLineEnd = nlIdx === -1 ? source.length : nlIdx;
    const lineEnd = rawLineEnd > lineStart && source[rawLineEnd - 1] === "\r" ? rawLineEnd - 1 : rawLineEnd;
    const line = source.slice(lineStart, lineEnd);

    if (line.trim() && !TAB_HEADER_RE.test(line)) {
      const paired = pairedBracketIndices(line);
      const { openers: angleOpeners, closers: angleClosers } = pairedDoubleAngleIndices(line);

      const segments = [];
      let segStart = 0;
      let depth = 0;
      let escaped = false;
      let i = 0;

      while (i < line.length) {
        const ch = line[i];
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
        if (ch === "," && depth === 0) {
          segments.push([segStart, i]);
          segStart = i + 1;
        }
        i += 1;
      }
      segments.push([segStart, line.length]);

      for (const [rawStart, rawEnd] of segments) {
        let trimStart = rawStart;
        let trimEnd = rawEnd;
        while (trimStart < trimEnd && /\s/.test(line[trimStart])) {
          trimStart += 1;
        }
        while (trimEnd > trimStart && /\s/.test(line[trimEnd - 1])) {
          trimEnd -= 1;
        }
        if (trimStart >= trimEnd) {
          continue;
        }

        const raw = line.slice(trimStart, trimEnd);
        let active = true;
        let clean = raw;
        let prefixLen = 0;

        if (raw.startsWith(INACTIVE_TAG_PREFIX)) {
          const match = /^~+\s*/.exec(raw);
          prefixLen = match ? match[0].length : 1;
          clean = raw.slice(prefixLen).trim();
          if (!clean) {
            continue;
          }
          active = false;
        }

        const span = {
          tag: clean,
          active,
          start: lineStart + trimStart,
          end: lineStart + trimEnd,
          tagStart: lineStart + trimStart + prefixLen,
          raw,
        };

        const parsedGroup = parseGroupToken(clean, { deduplicate: false });
        if (parsedGroup !== null) {
          const canonical = formatGroupToken(parsedGroup.name, parsedGroup.tags, { active: true });
          if (!canonical) {
            continue;
          }
          span.tag = canonical;
          span.isGroup = true;
          span.name = parsedGroup.name;
          span.tags = parsedGroup.tags;
        }

        spans.push(span);
      }
    }

    if (nlIdx === -1) {
      break;
    }
    lineStart = nlIdx + 1;
  }

  return spans;
}

/**
 * Build read-only pill entries from raw text, optionally deduplicating case- and underscore-insensitively.
 * When deduplicating, the first occurrence sets active/metadata while all matching spans are collected.
 * @param {string} text
 * @param {{ deduplicate?: boolean }} [options]
 * @returns {Array<{ tag: string, active: boolean, spans: Array<object>, isGroup?: boolean, name?: string, tags?: Array<{ tag: string, active: boolean }> }>}
 */
export function buildReadonlyTagEntries(text, options = {}) {
  const deduplicate = options.deduplicate !== undefined ? Boolean(options.deduplicate) : true;
  const spans = parseTagSpans(text);
  if (spans.length === 0) {
    return [];
  }

  if (!deduplicate) {
    return spans.map((span) => {
      const entry = {
        tag: span.tag,
        active: span.active,
        spans: [span],
      };
      if (span.isGroup) {
        entry.isGroup = true;
        entry.name = span.name;
        entry.tags = span.tags;
      }
      return entry;
    });
  }

  const entries = [];
  const byKey = new Map();

  for (const span of spans) {
    const key = normalizeTagKey(span.tag);
    if (byKey.has(key)) {
      byKey.get(key).spans.push(span);
      continue;
    }
    const entry = {
      tag: span.tag,
      active: span.active,
      spans: [span],
    };
    if (span.isGroup) {
      entry.isGroup = true;
      entry.name = span.name;
      entry.tags = span.tags;
    }
    byKey.set(key, entry);
    entries.push(entry);
  }

  return entries;
}

/**
 * Toggle only the specified tag spans in text to targetActive while preserving surrounding text verbatim.
 * @param {string} text
 * @param {Array<{ active: boolean, start: number, tagStart: number }>} spans
 * @param {boolean} targetActive
 * @returns {string}
 */
export function toggleTagSpansInText(text, spans, targetActive) {
  const source = String(text ?? "");
  if (!Array.isArray(spans) || spans.length === 0) {
    return source;
  }

  const wantActive = Boolean(targetActive);
  const sorted = [...spans].sort((a, b) => b.start - a.start);
  let out = source;
  let lastStart = Infinity;

  for (const span of sorted) {
    if (!span || span.start >= lastStart || span.start < 0 || span.start > out.length) {
      continue;
    }
    lastStart = span.start;

    if (wantActive) {
      if (!span.active && span.tagStart > span.start && span.tagStart <= out.length) {
        out = out.slice(0, span.start) + out.slice(span.tagStart);
      }
    } else if (span.active) {
      out = out.slice(0, span.start) + INACTIVE_TAG_PREFIX + out.slice(span.start);
    }
  }

  return out;
}

/**
 * Parse serialized override tokens from disabled_tags into ordered tokens plus lookup sets.
 * Tokens prefixed with '+' force-enable an upstream '~tag'; plain or '~' tokens force-disable.
 * @param {string} disabledTags
 * @returns {{ tokens: Array<{ key: string, tag: string, mode: "disable"|"enable" }>, disabledKeys: Set<string>, enabledKeys: Set<string> }}
 */
export function parseDisabledOverrides(disabledTags) {
  const raw = String(disabledTags ?? "");
  const tokens = [];
  const idxByKey = new Map();
  const disabledKeys = new Set();
  const enabledKeys = new Set();

  if (!raw.trim()) {
    return { tokens, disabledKeys, enabledKeys };
  }

  for (const line of raw.split(/\r?\n/)) {
    for (const part of splitTopLevelCommas(line)) {
      const trimmed = String(part ?? "").trim();
      if (!trimmed) {
        continue;
      }
      let mode = "disable";
      let clean = "";
      if (trimmed.startsWith("+")) {
        clean = trimmed.replace(/^\++/, "").trim();
        mode = "enable";
      } else {
        clean = stripTagToken(trimmed).tag;
      }
      if (!clean) {
        continue;
      }
      const key = normalizeTagKey(clean);
      const entry = { key, tag: clean, mode };
      if (idxByKey.has(key)) {
        tokens[idxByKey.get(key)] = entry;
      } else {
        idxByKey.set(key, tokens.length);
        tokens.push(entry);
      }
      if (mode === "enable") {
        enabledKeys.add(key);
        disabledKeys.delete(key);
      } else {
        disabledKeys.add(key);
        enabledKeys.delete(key);
      }
    }
  }

  return { tokens, disabledKeys, enabledKeys };
}

/**
 * Format override token records back into a comma-separated override string.
 * @param {Array<{ tag: string, mode: "disable"|"enable" }>} tokens
 * @returns {string}
 */
export function formatDisabledOverrides(tokens) {
  if (!Array.isArray(tokens) || tokens.length === 0) {
    return "";
  }
  const out = [];
  for (const tok of tokens) {
    const clean = String(tok?.tag ?? "").trim();
    if (!clean) {
      continue;
    }
    out.push(tok.mode === "enable" ? `+${clean}` : clean);
  }
  return out.join(", ");
}

/**
 * Build effective read-only pill entries by combining source text with disabled_tags overrides.
 * @param {string} sourceText
 * @param {string} disabledTags
 * @param {{ deduplicate?: boolean }} [options]
 * @returns {Array<{ tag: string, key: string, sourceActive: boolean, active: boolean, spans: Array<object>, isGroup?: boolean, name?: string, tags?: Array<{ tag: string, active: boolean }> }>}
 */
export function buildEffectiveReadonlyEntries(sourceText, disabledTags, options = {}) {
  const entries = buildReadonlyTagEntries(sourceText, options);
  const { disabledKeys, enabledKeys } = parseDisabledOverrides(disabledTags);

  return entries.map((entry) => {
    const key = normalizeTagKey(entry.tag);
    const sourceActive = Boolean(entry.active);
    let active = sourceActive;
    if (disabledKeys.has(key)) {
      active = false;
    } else if (enabledKeys.has(key)) {
      active = true;
    }
    return {
      ...entry,
      key,
      sourceActive,
      active,
    };
  });
}

/**
 * Return updated disabled_tags string after toggling a single entry to targetActive.
 * @param {string} disabledTags
 * @param {{ key?: string, tag: string, sourceActive: boolean }} entry
 * @param {boolean} targetActive
 * @returns {string}
 */
export function toggleOverrideForEntry(disabledTags, entry, targetActive) {
  if (!entry || !entry.tag) {
    return String(disabledTags ?? "");
  }
  const key = entry.key || normalizeTagKey(entry.tag);
  const wantActive = Boolean(targetActive);
  const { tokens } = parseDisabledOverrides(disabledTags);
  const nextTokens = tokens.filter((tok) => tok.key !== key);

  if (wantActive !== Boolean(entry.sourceActive)) {
    nextTokens.push({
      key,
      tag: entry.tag,
      mode: wantActive ? "enable" : "disable",
    });
  }

  return formatDisabledOverrides(nextTokens);
}

/**
 * Return updated disabled_tags string after setting all entries to targetActive.
 * @param {string} disabledTags
 * @param {Array<{ key?: string, tag: string, sourceActive: boolean }>} entries
 * @param {boolean} targetActive
 * @returns {string}
 */
export function setAllOverridesForEntries(disabledTags, entries, targetActive) {
  const wantActive = Boolean(targetActive);
  const { tokens } = parseDisabledOverrides(disabledTags);
  const entryKeys = new Set();

  for (const entry of entries || []) {
    if (entry?.tag) {
      entryKeys.add(entry.key || normalizeTagKey(entry.tag));
    }
  }

  const nextTokens = tokens.filter((tok) => {
    if (entryKeys.has(tok.key)) {
      return false;
    }
    if (wantActive && tok.mode === "disable") {
      return false;
    }
    if (!wantActive && tok.mode === "enable") {
      return false;
    }
    return true;
  });

  const seen = new Set();
  for (const entry of entries || []) {
    if (!entry?.tag) {
      continue;
    }
    const key = entry.key || normalizeTagKey(entry.tag);
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    if (wantActive !== Boolean(entry.sourceActive)) {
      nextTokens.push({
        key,
        tag: entry.tag,
        mode: wantActive ? "enable" : "disable",
      });
    }
  }

  return formatDisabledOverrides(nextTokens);
}
