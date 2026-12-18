"""ComfyUI node definitions for ComfyUI-TagSelector."""

from __future__ import annotations

from typing import Any

from .tag_parser import process_tag_selector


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
    return {
        "required": required,
        "optional": optional,
    }


def _shared_text_input_types(*, with_clip: bool) -> dict[str, Any]:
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
            "widgetType": "TAG_SELECTOR_TEXT_WIDGET",
            "tooltip": (
                "Text-first tag selector. Type or paste tags separated by commas; "
                "read-only tag pills appear below for quick enable/disable (~tag) toggling."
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
    ) -> tuple[str, str, str]:
        return process_tag_selector(
            tags,
            prefix=prefix,
            suffix=suffix,
            separator=separator,
            preserve_groups=preserve_groups,
            deduplicate=deduplicate,
            tab_output_mode=tab_output_mode,
        )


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
    ) -> tuple[Any, str, str]:
        if clip is None:
            raise RuntimeError(
                "ERROR: clip input is invalid: None\n\n"
                "If the clip is from a checkpoint loader node your checkpoint does not "
                "contain a valid clip or text encoder model."
            )

        active_tags, inactive_tags, _ = process_tag_selector(
            tags,
            prefix=prefix,
            suffix=suffix,
            separator=separator,
            preserve_groups=preserve_groups,
            deduplicate=deduplicate,
            tab_output_mode=tab_output_mode,
        )
        tokens = clip.tokenize(active_tags)
        return (clip.encode_from_tokens_scheduled(tokens), active_tags, inactive_tags)


class TagSelectorTextNode:
    """Text-first tag selector with live read-only toggleable tag pills below the editor."""

    CATEGORY = "Tag Selector"
    DESCRIPTION = (
        "Text-first tag selector. Type or paste tags freely in the text box above "
        "and enable/disable (~) them via read-only tag pills below."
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
        tags: str = "",
        prefix: str = "",
        suffix: str = "",
        separator: str = ", ",
        preserve_groups: bool = False,
        deduplicate: bool = True,
    ) -> tuple[str, str, str]:
        return process_tag_selector(
            tags,
            prefix=prefix,
            suffix=suffix,
            separator=separator,
            preserve_groups=preserve_groups,
            deduplicate=deduplicate,
        )


class TagSelectorTextCLIPTextEncode:
    """Text-first tag selector with read-only toggleable pills that encodes active tags into CLIP conditioning."""

    CATEGORY = "Tag Selector"
    DESCRIPTION = (
        "Text-first tag selector with read-only toggleable tag pills that directly "
        "encodes active tags into CLIP conditioning."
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
        tags: str = "",
        prefix: str = "",
        suffix: str = "",
        separator: str = ", ",
        preserve_groups: bool = False,
        deduplicate: bool = True,
    ) -> tuple[Any, str, str]:
        if clip is None:
            raise RuntimeError(
                "ERROR: clip input is invalid: None\n\n"
                "If the clip is from a checkpoint loader node your checkpoint does not "
                "contain a valid clip or text encoder model."
            )

        active_tags, inactive_tags, _ = process_tag_selector(
            tags,
            prefix=prefix,
            suffix=suffix,
            separator=separator,
            preserve_groups=preserve_groups,
            deduplicate=deduplicate,
        )
        tokens = clip.tokenize(active_tags)
        return (clip.encode_from_tokens_scheduled(tokens), active_tags, inactive_tags)
