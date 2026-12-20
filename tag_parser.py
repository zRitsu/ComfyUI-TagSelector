"""Pure-Python tag parsing, state management, and formatting for ComfyUI-TagSelector."""

from __future__ import annotations

import re
from typing import Iterable

INACTIVE_TAG_PREFIX = "~"
DEFAULT_TAB_NAME = "Tags"
TAB_HEADER_RE = re.compile(r"^\s*<<<TAB(\*?):(.*)>>>\s*$")


def sanitize_tab_name(name: str, fallback: str = DEFAULT_TAB_NAME) -> str:
    """Sanitize a tab name for safe header serialization."""
    cleaned = str(name or "").replace("\r", " ").replace("\n", " ")
    cleaned = cleaned.replace("<<<", "").replace(">>>", "")
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return cleaned or fallback


def has_tab_sections(text: str) -> bool:
    """Return True if any line in ``text`` is a serialized tab header."""
    for line in str(text or "").splitlines():
        if TAB_HEADER_RE.match(line):
            return True
    return False


def normalize_tag_key(tag: str) -> str:
    """Normalize a tag key for case- and underscore-insensitive deduplication."""
    return str(tag or "").strip().lower().replace("_", " ")


def strip_tag_token(token: str) -> tuple[str, bool]:
    """Strip whitespace and any leading '~' inactive marker, returning (clean_tag, is_active)."""
    raw = str(token or "").strip()
    if raw.startswith(INACTIVE_TAG_PREFIX):
        return raw.lstrip(INACTIVE_TAG_PREFIX).strip(), False
    return raw, True


def sanitize_group_name(name: str) -> str:
    """Sanitize an optional tag group name for safe serialization."""
    cleaned = str(name or "").replace("\r", " ").replace("\n", " ")
    cleaned = cleaned.replace("<<", "").replace(">>", "").replace("::", " ").replace(",", " ")
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return cleaned


def _paired_double_angle_indices(text: str) -> tuple[dict[int, int], dict[int, int]]:
    """Return (opener_to_closer, closer_to_opener) index maps for balanced unescaped '<<' and '>>'."""
    stack: list[int] = []
    openers: dict[int, int] = {}
    closers: dict[int, int] = {}
    escaped = False
    idx = 0
    length = len(text)

    while idx < length:
        ch = text[idx]
        if escaped:
            escaped = False
            idx += 1
            continue
        if ch == "\\":
            escaped = True
            idx += 1
            continue
        if text[idx : idx + 2] == "<<":
            stack.append(idx)
            idx += 2
            continue
        if text[idx : idx + 2] == ">>":
            if stack:
                opener = stack.pop()
                openers[opener] = idx
                closers[idx] = opener
            idx += 2
            continue
        idx += 1

    return openers, closers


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
    """Split ``text`` on commas outside balanced unescaped ``(...)``, ``[...]``, and ``<<...>>``."""
    raw = str(text or "")
    if not raw.strip():
        return []

    paired = _paired_bracket_indices(raw)
    angle_openers, angle_closers = _paired_double_angle_indices(raw)
    parts: list[str] = []
    buf: list[str] = []
    depth = 0
    escaped = False
    idx = 0
    length = len(raw)

    while idx < length:
        ch = raw[idx]
        if escaped:
            buf.append(ch)
            escaped = False
            idx += 1
            continue
        if ch == "\\":
            buf.append(ch)
            escaped = True
            idx += 1
            continue
        if idx in angle_openers:
            depth += 1
            buf.append("<<")
            idx += 2
            continue
        if idx in angle_closers:
            depth = max(0, depth - 1)
            buf.append(">>")
            idx += 2
            continue
        if idx in paired:
            if ch in ("(", "["):
                depth += 1
            elif ch in (")", "]"):
                depth = max(0, depth - 1)
            buf.append(ch)
            idx += 1
            continue
        if ch == "," and depth == 0:
            item = "".join(buf).strip()
            if item:
                parts.append(item)
            buf.clear()
            idx += 1
            continue
        buf.append(ch)
        idx += 1

    tail = "".join(buf).strip()
    if tail:
        parts.append(tail)
    return parts


def _find_group_name_separator(inner: str) -> int:
    """Return index of '::' at top level before any top-level comma, or -1."""
    paired = _paired_bracket_indices(inner)
    angle_openers, angle_closers = _paired_double_angle_indices(inner)
    depth = 0
    escaped = False
    idx = 0
    length = len(inner)

    while idx < length:
        ch = inner[idx]
        if escaped:
            escaped = False
            idx += 1
            continue
        if ch == "\\":
            escaped = True
            idx += 1
            continue
        if idx in angle_openers:
            depth += 1
            idx += 2
            continue
        if idx in angle_closers:
            depth = max(0, depth - 1)
            idx += 2
            continue
        if idx in paired:
            if ch in ("(", "["):
                depth += 1
            elif ch in (")", "]"):
                depth = max(0, depth - 1)
            idx += 1
            continue
        if depth == 0:
            if ch == ",":
                return -1
            if inner[idx : idx + 2] == "::":
                return idx
        idx += 1
    return -1


def parse_group_token(clean_tag: str, *, deduplicate: bool = True) -> dict | None:
    """Parse a balanced '<<...>>' group token into {'name': str, 'tags': [{'tag': str, 'active': bool}]}, or None."""
    raw = str(clean_tag or "").strip()
    if not (raw.startswith("<<") and raw.endswith(">>")):
        return None
    openers, _ = _paired_double_angle_indices(raw)
    if openers.get(0) != len(raw) - 2:
        return None

    inner = raw[2:-2].strip()
    if not inner:
        return None

    name = ""
    body = inner
    sep_idx = _find_group_name_separator(inner)
    if sep_idx != -1:
        candidate = inner[:sep_idx].strip()
        rest = inner[sep_idx + 2 :].strip()
        if (
            candidate
            and "<" not in candidate
            and ">" not in candidate
            and not re.fullmatch(r"-?\d+(?:\.\d+)?", candidate)
            and rest
        ):
            name = sanitize_group_name(candidate)
            body = rest

    sub_tags: list[dict] = []
    seen: set[str] = set()
    for part in split_top_level_commas(body):
        sub_clean, sub_active = strip_tag_token(part)
        if not sub_clean:
            continue
        if deduplicate:
            key = normalize_tag_key(sub_clean)
            if key in seen:
                continue
            seen.add(key)
        sub_tags.append({"tag": sub_clean, "active": bool(sub_active)})

    if not sub_tags:
        return None
    return {"name": name, "tags": sub_tags}


def format_group_token(name: str, sub_tags, *, active: bool = True) -> str:
    """Format a tag group back to '<<tag1, ~tag2>>' or '<<Name:: tag1, ~tag2>>' (with leading '~' if inactive)."""
    tokens: list[str] = []
    for sub in sub_tags or []:
        tag = str(sub.get("tag") or "").strip()
        if not tag:
            continue
        if sub.get("active", True):
            tokens.append(tag)
        else:
            tokens.append(f"{INACTIVE_TAG_PREFIX}{tag}")
    if not tokens:
        return ""
    body = ", ".join(tokens)
    clean_name = sanitize_group_name(name)
    if clean_name:
        body = f"{clean_name}:: {body}"
    wrapped = f"<<{body}>>"
    return wrapped if active else f"{INACTIVE_TAG_PREFIX}{wrapped}"


def expand_tag_items(items) -> list[dict]:
    """Expand any group items into flat [{'tag': str, 'active': bool, 'group': int}] entries."""
    expanded: list[dict] = []
    for item in items or []:
        g_idx = int(item.get("group", 0) or 0)
        if item.get("is_group"):
            outer_active = bool(item.get("active", True))
            for sub in item.get("tags", []):
                tag = str(sub.get("tag") or "").strip()
                if not tag:
                    continue
                expanded.append(
                    {
                        "tag": tag,
                        "active": outer_active and bool(sub.get("active", True)),
                        "group": g_idx,
                    }
                )
        else:
            tag = str(item.get("tag") or "").strip()
            if tag:
                expanded.append(
                    {
                        "tag": tag,
                        "active": bool(item.get("active", True)),
                        "group": g_idx,
                    }
                )
    return expanded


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

    def _add_item(clean: str, active: bool, group: int, group_meta: dict | None = None) -> None:
        if not clean and not group_meta:
            return
        parsed_group = group_meta if group_meta is not None else parse_group_token(clean, deduplicate=deduplicate)
        if parsed_group is not None:
            canonical = format_group_token(parsed_group["name"], parsed_group["tags"], active=True)
            if not canonical:
                return
            if deduplicate:
                key = normalize_tag_key(canonical)
                if key in seen:
                    return
                seen.add(key)
            out.append(
                {
                    "tag": canonical,
                    "active": bool(active),
                    "group": int(group),
                    "is_group": True,
                    "name": parsed_group["name"],
                    "tags": parsed_group["tags"],
                }
            )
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
            if entry.get("is_group") and isinstance(entry.get("tags"), list):
                sub_tags = []
                sub_seen: set[str] = set()
                for sub in entry["tags"]:
                    sub_clean, sub_tok_active = strip_tag_token(sub.get("tag") or sub.get("name") or "")
                    if not sub_clean:
                        continue
                    if deduplicate:
                        skey = normalize_tag_key(sub_clean)
                        if skey in sub_seen:
                            continue
                        sub_seen.add(skey)
                    sub_active = bool(sub.get("active", sub_tok_active)) and sub_tok_active
                    sub_tags.append({"tag": sub_clean, "active": sub_active})
                if sub_tags:
                    group = int(entry.get("group", 0) or 0) if preserve_groups else 0
                    _add_item(
                        "",
                        bool(entry.get("active", True)),
                        group,
                        {"name": sanitize_group_name(entry.get("name", "")), "tags": sub_tags},
                    )
                continue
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

    def _item_tokens(item: dict) -> list[str]:
        if item.get("is_group"):
            if include_inactive:
                tok = format_group_token(
                    item.get("name", ""),
                    item.get("tags", []),
                    active=bool(item.get("active", True)),
                )
                return [tok] if tok else []
            if not item.get("active", True):
                return []
            return [
                str(sub.get("tag") or "").strip()
                for sub in item.get("tags", [])
                if str(sub.get("tag") or "").strip() and sub.get("active", True)
            ]

        tag = str(item.get("tag") or "").strip()
        if not tag:
            return []
        if item.get("active", True):
            return [tag]
        if include_inactive:
            return [f"{INACTIVE_TAG_PREFIX}{tag}"]
        return []

    if not preserve_groups:
        tokens: list[str] = []
        for item in items:
            tokens.extend(_item_tokens(item))
        return sep.join(tokens)

    groups: dict[int, list[str]] = {}
    order: list[int] = []
    for item in items:
        item_toks = _item_tokens(item)
        if not item_toks:
            continue
        g_idx = int(item.get("group", 0) or 0)
        if g_idx not in groups:
            groups[g_idx] = []
            order.append(g_idx)
        groups[g_idx].extend(item_toks)

    blocks = [sep.join(groups[g_idx]) for g_idx in order if groups[g_idx]]
    return "\n\n".join(blocks)


def parse_tabbed_tags(
    value,
    *,
    preserve_groups: bool = False,
    deduplicate: bool = True,
) -> dict:
    """Parse plain or <<<TAB:name>>>-sectioned tags into {'tabs': [...], 'active_index': int}."""
    if not value:
        return {"tabs": [{"name": DEFAULT_TAB_NAME, "items": []}], "active_index": 0}

    if not isinstance(value, str) or not has_tab_sections(value):
        items = parse_tag_states(
            value,
            preserve_groups=preserve_groups,
            deduplicate=deduplicate,
        )
        return {"tabs": [{"name": DEFAULT_TAB_NAME, "items": items}], "active_index": 0}

    sections: list[dict] = []
    leading_lines: list[str] = []
    current: dict | None = None
    active_index: int | None = None

    for line in value.splitlines():
        match = TAB_HEADER_RE.match(line)
        if match:
            if current is None and any(ln.strip() for ln in leading_lines):
                sections.append({"name": DEFAULT_TAB_NAME, "lines": leading_lines})
                leading_lines = []
            tab_num = len(sections) + 1
            tab_name = sanitize_tab_name(match.group(2), f"Tab {tab_num}")
            current = {"name": tab_name, "lines": []}
            sections.append(current)
            if match.group(1) == "*" and active_index is None:
                active_index = len(sections) - 1
        elif current is None:
            leading_lines.append(line)
        else:
            current["lines"].append(line)

    if not sections:
        items = parse_tag_states(
            value,
            preserve_groups=preserve_groups,
            deduplicate=deduplicate,
        )
        return {"tabs": [{"name": DEFAULT_TAB_NAME, "items": items}], "active_index": 0}

    tabs = [
        {
            "name": sec["name"],
            "items": parse_tag_states(
                "\n".join(sec["lines"]),
                preserve_groups=preserve_groups,
                deduplicate=deduplicate,
            ),
        }
        for sec in sections
    ]
    resolved_active = 0 if active_index is None else max(0, min(active_index, len(tabs) - 1))
    return {"tabs": tabs, "active_index": resolved_active}


def format_tabbed_tags(
    tabs,
    *,
    active_index: int = 0,
    include_inactive: bool = True,
    separator: str = ", ",
    preserve_groups: bool = False,
) -> str:
    """Format tabbed tag items into serialized text, preserving backward compatibility for single default tab."""
    if not tabs:
        return ""

    clamped_active = max(0, min(int(active_index or 0), len(tabs) - 1))
    if len(tabs) == 1 and sanitize_tab_name(tabs[0].get("name", "")) == DEFAULT_TAB_NAME:
        return format_tag_states(
            tabs[0].get("items", []),
            include_inactive=include_inactive,
            separator=separator,
            preserve_groups=preserve_groups,
        )

    lines: list[str] = []
    for idx, tab in enumerate(tabs):
        name = sanitize_tab_name(tab.get("name", ""), f"Tab {idx + 1}")
        marker = "*" if idx == clamped_active else ""
        lines.append(f"<<<TAB{marker}:{name}>>>")
        body = format_tag_states(
            tab.get("items", []),
            include_inactive=include_inactive,
            separator=separator,
            preserve_groups=preserve_groups,
        )
        if body:
            lines.append(body)
    return "\n".join(lines)


def parse_disabled_overrides(disabled_tags: str) -> tuple[set[str], set[str]]:
    """Parse override tokens into (force_disabled_keys, force_enabled_keys)."""
    force_disabled: set[str] = set()
    force_enabled: set[str] = set()
    raw_text = str(disabled_tags or "")
    if not raw_text.strip():
        return force_disabled, force_enabled

    for line in raw_text.splitlines():
        for part in split_top_level_commas(line):
            token = str(part or "").strip()
            if not token:
                continue
            if token.startswith("+"):
                clean = token.lstrip("+").strip()
                if clean:
                    key = normalize_tag_key(clean)
                    force_enabled.add(key)
                    force_disabled.discard(key)
            else:
                clean, _ = strip_tag_token(token)
                if clean:
                    key = normalize_tag_key(clean)
                    force_disabled.add(key)
                    force_enabled.discard(key)

    return force_disabled, force_enabled


def apply_disabled_overrides(items: list[dict], disabled_tags: str) -> list[dict]:
    """Return a shallow copy of ``items`` with active flags overridden by ``disabled_tags``."""
    force_disabled, force_enabled = parse_disabled_overrides(disabled_tags)
    if not force_disabled and not force_enabled:
        return [dict(item) for item in (items or [])]

    updated: list[dict] = []
    for item in items or []:
        copy_item = dict(item)
        key = normalize_tag_key(copy_item.get("tag", ""))
        if key in force_disabled:
            copy_item["active"] = False
        elif key in force_enabled:
            copy_item["active"] = True
        updated.append(copy_item)
    return updated


def _process_selected_tabs(
    selected_tabs: list[dict],
    *,
    prefix: str = "",
    suffix: str = "",
    separator: str = ", ",
    preserve_groups: bool = False,
    deduplicate: bool = True,
) -> tuple[str, str, str]:
    """Expand and format selected tabs plus optional prefix/suffix into (active, inactive, raw)."""
    sep = ", " if separator is None else str(separator)

    tag_items: list[dict] = []
    seen_tags: set[str] = set()
    for tab_idx, tab in enumerate(selected_tabs):
        for item in expand_tag_items(tab.get("items", [])):
            key = normalize_tag_key(item["tag"])
            if deduplicate and key in seen_tags:
                continue
            seen_tags.add(key)
            group = tab_idx * 10000 + int(item.get("group", 0) or 0) if preserve_groups else 0
            tag_items.append({"tag": item["tag"], "active": bool(item.get("active", True)), "group": group})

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


def _resolve_tab_input_value(tab_name: str, tab_inputs: dict[str, str] | None) -> str | None:
    """Look up an incoming dynamic tab input string matching ``tab_name``."""
    if not tab_inputs:
        return None
    if tab_name in tab_inputs and tab_inputs[tab_name] is not None:
        return str(tab_inputs[tab_name])
    sanitized = sanitize_tab_name(tab_name, "")
    if sanitized and sanitized in tab_inputs and tab_inputs[sanitized] is not None:
        return str(tab_inputs[sanitized])
    lowered = sanitized.lower()
    for key, val in tab_inputs.items():
        if val is not None and sanitize_tab_name(key, "").lower() == lowered:
            return str(val)
    fallback_keys = {f"{lowered}_tab", f"{lowered}_input"} if lowered else set()
    if fallback_keys:
        for key, val in tab_inputs.items():
            if val is not None and sanitize_tab_name(key, "").lower() in fallback_keys:
                return str(val)
    return None


def apply_tab_inputs(
    parsed_tabs: dict,
    tab_inputs: dict[str, str] | None,
    *,
    preserve_groups: bool = False,
    deduplicate: bool = True,
) -> dict[str, str]:
    """Overlay incoming dynamic per-tab STRING inputs onto ``parsed_tabs`` in place."""
    if not tab_inputs:
        return {}
    applied: dict[str, str] = {}
    for tab in parsed_tabs.get("tabs", []):
        name = tab.get("name", DEFAULT_TAB_NAME)
        val = _resolve_tab_input_value(name, tab_inputs)
        if val is None:
            continue
        tab["items"] = parse_tag_states(
            val,
            preserve_groups=preserve_groups,
            deduplicate=deduplicate,
        )
        applied[name] = val
    return applied


def process_tag_selector(
    tags: str = "",
    *,
    prefix: str = "",
    suffix: str = "",
    separator: str = ", ",
    preserve_groups: bool = False,
    deduplicate: bool = True,
    tab_output_mode: str = "all_tabs",
    tab_inputs: dict[str, str] | None = None,
) -> tuple[str, str, str]:
    """Process tag selector raw text and optional prefix/suffix into (active, inactive, raw)."""
    parsed_tabs = parse_tabbed_tags(
        tags or "",
        preserve_groups=preserve_groups,
        deduplicate=deduplicate,
    )
    if tab_inputs:
        apply_tab_inputs(
            parsed_tabs,
            tab_inputs,
            preserve_groups=preserve_groups,
            deduplicate=deduplicate,
        )
    selected_tabs = (
        [parsed_tabs["tabs"][parsed_tabs["active_index"]]]
        if tab_output_mode == "active_tab"
        else parsed_tabs["tabs"]
    )
    return _process_selected_tabs(
        selected_tabs,
        prefix=prefix,
        suffix=suffix,
        separator=separator,
        preserve_groups=preserve_groups,
        deduplicate=deduplicate,
    )


def process_tag_selector_text(
    text: str = "",
    *,
    disabled_tags: str = "",
    prefix: str = "",
    suffix: str = "",
    separator: str = ", ",
    preserve_groups: bool = False,
    deduplicate: bool = True,
) -> tuple[str, str, str]:
    """Process source text and read-only override tokens into (active, inactive, raw)."""
    parsed_tabs = parse_tabbed_tags(
        text or "",
        preserve_groups=preserve_groups,
        deduplicate=deduplicate,
    )
    selected_tabs = [
        {
            "name": tab.get("name", DEFAULT_TAB_NAME),
            "items": apply_disabled_overrides(tab.get("items", []), disabled_tags),
        }
        for tab in parsed_tabs["tabs"]
    ]
    return _process_selected_tabs(
        selected_tabs,
        prefix=prefix,
        suffix=suffix,
        separator=separator,
        preserve_groups=preserve_groups,
        deduplicate=deduplicate,
    )
