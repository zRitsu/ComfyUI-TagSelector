"""ComfyUI node definitions for ComfyUI-TagSelector."""

from __future__ import annotations

from typing import Any

from .tag_parser import process_tag_selector, process_tag_selector_text


class _FlexibleOptionalInputType(dict):
    """Dict subclass allowing dynamic per-tab STRING inputs in ComfyUI validation."""

    def __init__(self, base: dict[str, Any], dynamic_spec: tuple[Any, ...]):
        super().__init__(base)
        self._dynamic_spec = dynamic_spec

    def __contains__(self, key: object) -> bool:
        return True

    def __getitem__(self, key: str) -> Any:
        if super().__contains__(key):
            return super().__getitem__(key)
        return self._dynamic_spec


def _extract_tab_inputs(kwargs: dict[str, Any]) -> dict[str, str]:
    """Extract dynamic per-tab STRING input values from node kwargs."""
    return {
        str(k): str(v)
        for k, v in kwargs.items()
        if v is not None
    }


def _common_optional_inputs() -> dict[str, Any]:
    return {
        "prefix": (
            "STRING",
            {
                "forceInput": True,
                "tooltip": "Optional tags/text prepended before active tags.",
            },
        ),
        "suffix": (
            "STRING",
            {
                "forceInput": True,
                "tooltip": "Optional tags/text appended after active tags.",
            },
        ),
        "separator": (
            "STRING",
            {
                "default": ", ",
                "advanced": True,
                "tooltip": "Separator used to join output tags.",
            },
        ),
        "preserve_groups": (
            "BOOLEAN",
            {
                "default": False,
                "advanced": True,
                "tooltip": "Preserve blank-line (\\n\\n) tag groups in the output.",
            },
        ),
        "deduplicate": (
            "BOOLEAN",
            {
                "default": True,
                "advanced": True,
                "tooltip": "Deduplicate tags (case- and underscore-insensitive), preserving order.",
            },
        ),
    }


def _shared_input_types(*, with_clip: bool) -> dict[str, Any]:
    required: dict[str, Any] = {}
    if with_clip:
        required["clip"] = (
            "CLIP",
            {"tooltip": "The CLIP model used for encoding the active tags."},
        )
    required["tags"] = (
        "STRING",
        {
            "default": "",
            "multiline": True,
            "widgetType": "TAG_SELECTOR_WIDGET",
            "tooltip": (
                "Interactive tag selector. Type tags separated by commas, click pills "
                "to disable/enable (~tag), double-click to edit, drag to reorder, "
                "organize with tabs, customize colors, or click ✎ for raw text."
            ),
        },
    )
    optional = _common_optional_inputs()
    optional["tab_output_mode"] = (
        ["all_tabs", "active_tab"],
        {
            "default": "all_tabs",
            "advanced": True,
            "tooltip": "Combine active tags from all tabs ('all_tabs') or output only the selected tab ('active_tab').",
        },
    )
    optional["auto_tab_inputs"] = (
        "BOOLEAN",
        {
            "default": True,
            "advanced": True,
            "tooltip": "Automatically add a STRING node input matching each tab's name with bidirectional text sync.",
        },
    )
    return {
        "required": required,
        "optional": _FlexibleOptionalInputType(
            optional,
            ("STRING", {"forceInput": True}),
        ),
    }


def _shared_text_input_types(*, with_clip: bool) -> dict[str, Any]:
    required: dict[str, Any] = {}
    if with_clip:
        required["clip"] = (
            "CLIP",
            {"tooltip": "The CLIP model used for encoding the active tags."},
        )
    required["text"] = (
        "STRING",
        {
            "default": "",
            "multiline": True,
            "tooltip": (
                "Text/tags source. Type tags directly here, or connect any upstream "
                "STRING output to populate the read-only tag toggles below."
            ),
        },
    )
    required["disabled_tags"] = (
        "STRING",
        {
            "default": "",
            "multiline": False,
            "socketless": True,
            "widgetType": "TAG_SELECTOR_TEXT_WIDGET",
            "tooltip": (
                "Read-only tag toggles derived from the text input above. "
                "Click pills to enable/disable tags without modifying the source text."
            ),
        },
    )
    return {
        "required": required,
        "optional": _common_optional_inputs(),
    }


class TagSelectorNode:
    """Interactive pill-based tag selector outputting active, inactive, and raw tag strings."""

    CATEGORY = "Tag Selector"
    DESCRIPTION = (
        "Interactive pill-based tag selector. Click pills to toggle (~disabled), "
        "double-click to rename, drag to reorder, or toggle raw text mode (✎)."
    )
    SEARCH_ALIASES = ["tags", "tag selector", "prompt", "pills", "toggle tags", "danbooru"]

    @classmethod
    def INPUT_TYPES(cls):
        return _shared_input_types(with_clip=False)

    RETURN_TYPES = ("STRING", "STRING", "STRING")
    RETURN_NAMES = ("active_tags", "inactive_tags", "all_tags_raw")
    OUTPUT_TOOLTIPS = (
        "Active tags only (excluding ~disabled tags), with optional prefix/suffix.",
        "Disabled (~) tags without the ~ prefix (useful for negative prompts).",
        "Full raw tag state preserving ~ markers.",
    )
    FUNCTION = "select_tags"

    def select_tags(
        self,
        tags: str = "",
        prefix: str = "",
        suffix: str = "",
        separator: str = ", ",
        preserve_groups: bool = False,
        deduplicate: bool = True,
        tab_output_mode: str = "all_tabs",
        auto_tab_inputs: bool = True,
        **kwargs: Any,
    ) -> tuple[str, str, str] | dict[str, Any]:
        tab_inputs = _extract_tab_inputs(kwargs)
        result = process_tag_selector(
            tags,
            prefix=prefix,
            suffix=suffix,
            separator=separator,
            preserve_groups=preserve_groups,
            deduplicate=deduplicate,
            tab_output_mode=tab_output_mode,
            tab_inputs=tab_inputs or None,
        )
        if tab_inputs:
            return {"ui": {"tab_inputs": [tab_inputs]}, "result": result}
        return result


class TagSelectorCLIPTextEncode:
    """Interactive pill-based tag selector that directly encodes active tags into CLIP conditioning."""

    CATEGORY = "Tag Selector"
    DESCRIPTION = (
        "Interactive pill-based tag selector that directly encodes active tags into "
        "CLIP conditioning."
    )
    SEARCH_ALIASES = ["tags", "tag selector", "clip", "prompt", "encode", "danbooru"]

    @classmethod
    def INPUT_TYPES(cls):
        return _shared_input_types(with_clip=True)

    RETURN_TYPES = ("CONDITIONING", "STRING", "STRING")
    RETURN_NAMES = ("CONDITIONING", "active_tags", "inactive_tags")
    OUTPUT_TOOLTIPS = (
        "CLIP conditioning encoded from the active tags.",
        "Active tags only (excluding ~disabled tags), with optional prefix/suffix.",
        "Disabled (~) tags without the ~ prefix (useful for negative prompts).",
    )
    FUNCTION = "encode"

    def encode(
        self,
        clip: Any,
        tags: str = "",
        prefix: str = "",
        suffix: str = "",
        separator: str = ", ",
        preserve_groups: bool = False,
        deduplicate: bool = True,
        tab_output_mode: str = "all_tabs",
        auto_tab_inputs: bool = True,
        **kwargs: Any,
    ) -> tuple[Any, str, str] | dict[str, Any]:
        if clip is None:
            raise RuntimeError(
                "ERROR: clip input is invalid: None\n\n"
                "If the clip is from a checkpoint loader node your checkpoint does not "
                "contain a valid clip or text encoder model."
            )

        tab_inputs = _extract_tab_inputs(kwargs)
        active_tags, inactive_tags, _ = process_tag_selector(
            tags,
            prefix=prefix,
            suffix=suffix,
            separator=separator,
            preserve_groups=preserve_groups,
            deduplicate=deduplicate,
            tab_output_mode=tab_output_mode,
            tab_inputs=tab_inputs or None,
        )
        tokens = clip.tokenize(active_tags)
        result = (clip.encode_from_tokens_scheduled(tokens), active_tags, inactive_tags)
        if tab_inputs:
            return {"ui": {"tab_inputs": [tab_inputs]}, "result": result}
        return result


class TagSelectorTextNode:
    """Text-first tag selector with connectable text input and read-only toggleable pills."""

    CATEGORY = "Tag Selector"
    DESCRIPTION = (
        "Text-first tag selector. Type tags directly or connect another STRING node "
        "into 'text', then enable/disable tags via the read-only pills below."
    )
    SEARCH_ALIASES = [
        "tags",
        "tag selector",
        "text",
        "prompt",
        "pills",
        "toggle tags",
        "read only",
        "danbooru",
    ]

    @classmethod
    def INPUT_TYPES(cls):
        return _shared_text_input_types(with_clip=False)

    RETURN_TYPES = ("STRING", "STRING", "STRING")
    RETURN_NAMES = ("active_tags", "inactive_tags", "all_tags_raw")
    OUTPUT_TOOLTIPS = (
        "Active tags only (excluding ~disabled tags), with optional prefix/suffix.",
        "Disabled (~) tags without the ~ prefix (useful for negative prompts).",
        "Full raw tag state preserving ~ markers.",
    )
    FUNCTION = "select_tags"

    def select_tags(
        self,
        text: str = "",
        disabled_tags: str = "",
        prefix: str = "",
        suffix: str = "",
        separator: str = ", ",
        preserve_groups: bool = False,
        deduplicate: bool = True,
    ) -> dict[str, Any]:
        active_tags, inactive_tags, all_tags_raw = process_tag_selector_text(
            text,
            disabled_tags=disabled_tags,
            prefix=prefix,
            suffix=suffix,
            separator=separator,
            preserve_groups=preserve_groups,
            deduplicate=deduplicate,
        )
        return {
            "ui": {"source_text": [str(text or "")]},
            "result": (active_tags, inactive_tags, all_tags_raw),
        }


class TagSelectorTextCLIPTextEncode:
    """Text-first tag selector (type or connect a STRING source) that encodes active tags into CLIP conditioning."""

    CATEGORY = "Tag Selector"
    DESCRIPTION = (
        "Text-first tag selector (type or connect a STRING source) with read-only "
        "tag toggles that directly encodes active tags into CLIP conditioning."
    )
    SEARCH_ALIASES = [
        "tags",
        "tag selector",
        "text",
        "clip",
        "prompt",
        "encode",
        "toggle tags",
        "read only",
        "danbooru",
    ]

    @classmethod
    def INPUT_TYPES(cls):
        return _shared_text_input_types(with_clip=True)

    RETURN_TYPES = ("CONDITIONING", "STRING", "STRING")
    RETURN_NAMES = ("CONDITIONING", "active_tags", "inactive_tags")
    OUTPUT_TOOLTIPS = (
        "CLIP conditioning encoded from the active tags.",
        "Active tags only (excluding ~disabled tags), with optional prefix/suffix.",
        "Disabled (~) tags without the ~ prefix (useful for negative prompts).",
    )
    FUNCTION = "encode"

    def encode(
        self,
        clip: Any,
        text: str = "",
        disabled_tags: str = "",
        prefix: str = "",
        suffix: str = "",
        separator: str = ", ",
        preserve_groups: bool = False,
        deduplicate: bool = True,
    ) -> dict[str, Any]:
        if clip is None:
            raise RuntimeError(
                "ERROR: clip input is invalid: None\n\n"
                "If the clip is from a checkpoint loader node your checkpoint does not "
                "contain a valid clip or text encoder model."
            )

        active_tags, inactive_tags, _ = process_tag_selector_text(
            text,
            disabled_tags=disabled_tags,
            prefix=prefix,
            suffix=suffix,
            separator=separator,
            preserve_groups=preserve_groups,
            deduplicate=deduplicate,
        )
        tokens = clip.tokenize(active_tags)
        return {
            "ui": {"source_text": [str(text or "")]},
            "result": (clip.encode_from_tokens_scheduled(tokens), active_tags, inactive_tags),
        }
