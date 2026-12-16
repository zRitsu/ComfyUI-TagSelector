"""Pure-Python tag parsing, state management, and formatting for ComfyUI-TagSelector."""

from __future__ import annotations

import re
from typing import Iterable

INACTIVE_TAG_PREFIX = "~"


def normalize_tag_key(tag: str) -> str:
    """Normalize a tag key for case- and underscore-insensitive deduplication."""
    return str(tag or "").strip().lower().replace("_", " ")


def strip_tag_token(token: str) -> tuple[str, bool]:
    """Strip whitespace and any leading '~' inactive marker, returning (clean_tag, is_active)."""
    raw = str(token or "").strip()
    if raw.startswith(INACTIVE_TAG_PREFIX):
        return raw.lstrip(INACTIVE_TAG_PREFIX).strip(), False
    return raw, True


def _paired_bracket_indices(text: str) -> set[int]:
    """Return character indices of balanced, unescaped '(' / ')' and '[' / ']' pairs."""
    pairs = {"(": ")", "[": "]"}
    stacks: dict[str, list[int]] = {"(": [], "[": []}
    paired: set[int] = set()
    escaped = False

    for idx, ch in enumerate(text):
        if escaped:
            escaped = False
            continue
        if ch == "\\":
            escaped = True
            continue
        if ch in pairs:
            stacks[ch].append(idx)
        elif ch == ")":
            if stacks["("]:
                opener = stacks["("].pop()
                paired.add(opener)
                paired.add(idx)
        elif ch == "]":
            if stacks["["]:
                opener = stacks["["].pop()
                paired.add(opener)
                paired.add(idx)

    return paired


def split_top_level_commas(text: str) -> list[str]:
    """Split ``text`` on commas outside balanced unescaped ``(...)`` and ``[...]``."""
    raw = str(text or "")
    if not raw.strip():
        return []

    paired = _paired_bracket_indices(raw)
    parts: list[str] = []
    buf: list[str] = []
    depth = 0
    escaped = False

    for idx, ch in enumerate(raw):
        if escaped:
            buf.append(ch)
            escaped = False
            continue
        if ch == "\\":
            buf.append(ch)
            escaped = True
            continue
        if idx in paired:
            if ch in ("(", "["):
                depth += 1
            elif ch in (")", "]"):
                depth = max(0, depth - 1)
            buf.append(ch)
            continue
        if ch == "," and depth == 0:
            item = "".join(buf).strip()
            if item:
                parts.append(item)
            buf.clear()
            continue
        buf.append(ch)

    tail = "".join(buf).strip()
    if tail:
        parts.append(tail)
    return parts


def _parse_block_tokens(block: str) -> list[tuple[str, bool]]:
    """Split a single group block across newlines and top-level commas."""
    tokens: list[tuple[str, bool]] = []
    for line in str(block or "").splitlines():
        for part in split_top_level_commas(line):
            clean, active = strip_tag_token(part)
            if clean:
                tokens.append((clean, active))
    return tokens


def parse_tag_states(
    value,
    *,
    preserve_groups: bool = False,
    deduplicate: bool = True,
) -> list[dict]:
    """Parse CSV/newline text or an iterable into [{'tag': str, 'active': bool, 'group': int}]."""
    if not value:
        return []

    out: list[dict] = []
    seen: set[str] = set()

    def _add_item(clean: str, active: bool, group: int) -> None:
        if not clean:
            return
        if deduplicate:
            key = normalize_tag_key(clean)
            if key in seen:
                return
            seen.add(key)
        out.append({"tag": clean, "active": bool(active), "group": int(group)})

    if isinstance(value, str):
        text = value.strip()
        if not text:
            return []
        if preserve_groups:
            blocks = re.split(r"\n\s*\n", text)
            for g_idx, block in enumerate(blocks):
                for clean, active in _parse_block_tokens(block):
                    _add_item(clean, active, g_idx)
        else:
            for clean, active in _parse_block_tokens(text):
                _add_item(clean, active, 0)
        return out

    raw_entries: Iterable = value if isinstance(value, (list, tuple, set)) else [value]
    for entry in raw_entries:
        if isinstance(entry, dict):
            clean, tok_active = strip_tag_token(entry.get("tag") or entry.get("name") or "")
            active = bool(entry.get("active", tok_active)) and tok_active
            group = int(entry.get("group", 0) or 0) if preserve_groups else 0
            _add_item(clean, active, group)
        elif isinstance(entry, (tuple, list)) and len(entry) >= 2:
            clean, tok_active = strip_tag_token(str(entry[0] or ""))
            active = bool(entry[1]) and tok_active
            group = int(entry[2]) if (preserve_groups and len(entry) >= 3) else 0
            _add_item(clean, active, group)
        else:
            for sub in parse_tag_states(
                str(entry or ""),
                preserve_groups=preserve_groups,
                deduplicate=False,
            ):
                _add_item(sub["tag"], sub["active"], sub["group"] if preserve_groups else 0)

    return out


def format_tag_states(
    items,
    *,
    include_inactive: bool = True,
    separator: str = ", ",
    preserve_groups: bool = False,
) -> str:
    """Format tag state items into string output, optionally preserving '~' and '\\n\\n' groups."""
    if not items:
        return ""

    sep = ", " if separator is None else str(separator)

    if not preserve_groups:
        tokens: list[str] = []
        for item in items:
            tag = str(item.get("tag") or "").strip()
            if not tag:
                continue
            if item.get("active", True):
                tokens.append(tag)
            elif include_inactive:
                tokens.append(f"{INACTIVE_TAG_PREFIX}{tag}")
        return sep.join(tokens)

    groups: dict[int, list[str]] = {}
    order: list[int] = []
    for item in items:
        tag = str(item.get("tag") or "").strip()
        if not tag:
            continue
        if item.get("active", True):
            token = tag
        elif include_inactive:
            token = f"{INACTIVE_TAG_PREFIX}{tag}"
        else:
            continue
        g_idx = int(item.get("group", 0) or 0)
        if g_idx not in groups:
            groups[g_idx] = []
            order.append(g_idx)
        groups[g_idx].append(token)

    blocks = [sep.join(groups[g_idx]) for g_idx in order if groups[g_idx]]
    return "\n\n".join(blocks)


def process_tag_selector(
    tags: str = "",
    *,
    prefix: str = "",
    suffix: str = "",
    separator: str = ", ",
    preserve_groups: bool = False,
    deduplicate: bool = True,
) -> tuple[str, str, str]:
    """Process tag selector raw text and optional prefix/suffix into (active, inactive, raw)."""
    sep = ", " if separator is None else str(separator)
    tag_items = parse_tag_states(
        tags or "",
        preserve_groups=preserve_groups,
        deduplicate=deduplicate,
    )

    combined_active: list[dict] = []
    seen_active: set[str] = set()

    def _append_active(items: list[dict], group_offset: int | None = None) -> None:
        for item in items:
            if not item.get("active", True):
                continue
            key = normalize_tag_key(item["tag"])
            if deduplicate and key in seen_active:
                continue
            seen_active.add(key)
            group = group_offset if group_offset is not None else int(item.get("group", 0) or 0)
            combined_active.append({"tag": item["tag"], "active": True, "group": group})

    if prefix and str(prefix).strip():
        prefix_items = parse_tag_states(
            str(prefix),
            preserve_groups=preserve_groups,
            deduplicate=deduplicate,
        )
        if preserve_groups:
            _append_active(
                [{"tag": it["tag"], "active": it["active"], "group": -1000 + it["group"]} for it in prefix_items]
            )
        else:
            _append_active(prefix_items, group_offset=0)

    _append_active(tag_items)

    max_group = max((it["group"] for it in combined_active), default=0)
    if suffix and str(suffix).strip():
        suffix_items = parse_tag_states(
            str(suffix),
            preserve_groups=preserve_groups,
            deduplicate=deduplicate,
        )
        if preserve_groups:
            base = max_group + 1000
            _append_active(
                [{"tag": it["tag"], "active": it["active"], "group": base + it["group"]} for it in suffix_items]
            )
        else:
            _append_active(suffix_items, group_offset=0)

    active_tags = format_tag_states(
        combined_active,
        include_inactive=False,
        separator=sep,
        preserve_groups=preserve_groups,
    )

    inactive_items = [
        {"tag": it["tag"], "active": True, "group": it["group"]}
        for it in tag_items
        if not it.get("active", True)
    ]
    inactive_tags = format_tag_states(
        inactive_items,
        include_inactive=False,
        separator=sep,
        preserve_groups=preserve_groups,
    )

    all_tags_raw = format_tag_states(
        tag_items,
        include_inactive=True,
        separator=", ",
        preserve_groups=preserve_groups,
    )

    return active_tags, inactive_tags, all_tags_raw
