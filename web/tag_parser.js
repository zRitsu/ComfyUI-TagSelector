/**
 * Pure ES-module tag parsing, state management, and formatting for ComfyUI-TagSelector.
 * Mirrors tag_parser.py with zero external dependencies or side effects.
 */

export const INACTIVE_TAG_PREFIX = "~";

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
 * Split text on commas outside balanced unescaped (...) and [...].
 * @param {string} text
 * @returns {string[]}
 */
export function splitTopLevelCommas(text) {
  const raw = String(text ?? "");
  if (!raw.trim()) {
    return [];
  }

  const paired = pairedBracketIndices(raw);
  const parts = [];
  let buf = "";
  let depth = 0;
  let escaped = false;

  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (escaped) {
      buf += ch;
      escaped = false;
      continue;
    }
    if (ch === "\\") {
      buf += ch;
      escaped = true;
      continue;
    }
    if (paired.has(i)) {
      if (ch === "(" || ch === "[") {
        depth += 1;
      } else if (ch === ")" || ch === "]") {
        depth = Math.max(0, depth - 1);
      }
      buf += ch;
      continue;
    }
    if (ch === "," && depth === 0) {
      const trimmed = buf.trim();
      if (trimmed) {
        parts.push(trimmed);
      }
      buf = "";
      continue;
    }
    buf += ch;
  }

  const tail = buf.trim();
  if (tail) {
    parts.push(tail);
  }
  return parts;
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

  const addItem = (tag, active, group) => {
    if (!tag) {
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
        const { tag, active: tokActive } = stripTagToken(entry.tag ?? entry.name ?? "");
        const active = (entry.active !== undefined ? Boolean(entry.active) : tokActive) && tokActive;
        const group = preserveGroups ? Number(entry.group ?? 0) || 0 : 0;
        addItem(tag, active, group);
      } else {
        for (const sub of parseTagStates(String(entry ?? ""), { preserveGroups, deduplicate: false })) {
          addItem(sub.tag, sub.active, preserveGroups ? sub.group : 0);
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

  if (!preserveGroups) {
    const tokens = [];
    for (const item of items) {
      const tag = String(item?.tag ?? "").trim();
      if (!tag) {
        continue;
      }
      if (item.active !== false) {
        tokens.push(tag);
      } else if (includeInactive) {
        tokens.push(`${INACTIVE_TAG_PREFIX}${tag}`);
      }
    }
    return tokens.join(separator);
  }

  const groups = new Map();
  for (const item of items) {
    const tag = String(item?.tag ?? "").trim();
    if (!tag) {
      continue;
    }
    let token;
    if (item.active !== false) {
      token = tag;
    } else if (includeInactive) {
      token = `${INACTIVE_TAG_PREFIX}${tag}`;
    } else {
      continue;
    }
    const gIdx = Number(item.group ?? 0) || 0;
    if (!groups.has(gIdx)) {
      groups.set(gIdx, []);
    }
    groups.get(gIdx).push(token);
  }

  const blocks = [];
  for (const groupTokens of groups.values()) {
    if (groupTokens.length > 0) {
      blocks.push(groupTokens.join(separator));
    }
  }
  return blocks.join("\n\n");
}
