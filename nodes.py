"""ComfyUI node definitions for ComfyUI-TagSelector."""

from __future__ import annotations

from typing import Any

from .tag_parser import process_tag_selector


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
                "default": False,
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
                "to disable/enable (~tag), Ctrl+click (configurable) to mark as negative (!tag), "
                "double-click to edit, drag to reorder, organize with tabs, customize colors, "
                "or click ✎ for raw text."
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


class TagSelectorNode:
    """Interactive pill-based tag selector outputting active, inactive, raw, and negative tag strings."""

    CATEGORY = "Tag Selector"
    DESCRIPTION = (
        "Interactive pill-based tag selector. Click pills to toggle (~disabled), "
        "Ctrl+click (configurable) to mark as negative (!negative), "
        "double-click to rename, drag to reorder, or toggle raw text mode (✎)."
    )
    SEARCH_ALIASES = ["tags", "tag selector", "prompt", "pills", "toggle tags", "danbooru", "negative"]

    @classmethod
    def INPUT_TYPES(cls):
        return _shared_input_types(with_clip=False)

    RETURN_TYPES = ("STRING", "STRING", "STRING", "STRING")
    RETURN_NAMES = ("active_tags", "inactive_tags", "all_tags_raw", "negative_tags")
    OUTPUT_TOOLTIPS = (
        "Active tags only (excluding ~disabled and !negative tags).",
        "Disabled (~) tags without the ~ prefix.",
        "Full raw tag state preserving ~ and ! markers.",
        "Negative (!) tags without the ! prefix (dedicated negative prompt output).",
    )
    FUNCTION = "select_tags"

    def select_tags(
        self,
        tags: str = "",
        separator: str = ", ",
        preserve_groups: bool = False,
        deduplicate: bool = False,
        tab_output_mode: str = "all_tabs",
        auto_tab_inputs: bool = True,
        **kwargs: Any,
    ) -> tuple[str, str, str, str] | dict[str, Any]:
        tab_inputs = _extract_tab_inputs(kwargs)
        result = process_tag_selector(
            tags,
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
    """Interactive pill-based tag selector that directly encodes active and negative tags into CLIP conditioning."""

    CATEGORY = "Tag Selector"
    DESCRIPTION = (
        "Interactive pill-based tag selector that directly encodes active and negative (!) tags into "
        "separate CLIP conditioning outputs."
    )
    SEARCH_ALIASES = ["tags", "tag selector", "clip", "prompt", "encode", "danbooru", "negative"]

    @classmethod
    def INPUT_TYPES(cls):
        return _shared_input_types(with_clip=True)

    RETURN_TYPES = ("CONDITIONING", "STRING", "STRING", "CONDITIONING", "STRING")
    RETURN_NAMES = ("CONDITIONING", "active_tags", "inactive_tags", "negative_conditioning", "negative_tags")
    OUTPUT_TOOLTIPS = (
        "CLIP conditioning encoded from the active tags.",
        "Active tags only (excluding ~disabled and !negative tags).",
        "Disabled (~) tags without the ~ prefix.",
        "CLIP conditioning encoded from the negative (!) tags.",
        "Negative (!) tags without the ! prefix.",
    )
    FUNCTION = "encode"

    def encode(
        self,
        clip: Any,
        tags: str = "",
        separator: str = ", ",
        preserve_groups: bool = False,
        deduplicate: bool = False,
        tab_output_mode: str = "all_tabs",
        auto_tab_inputs: bool = True,
        **kwargs: Any,
    ) -> tuple[Any, str, str, Any, str] | dict[str, Any]:
        if clip is None:
            raise RuntimeError(
                "ERROR: clip input is invalid: None\n\n"
                "If the clip is from a checkpoint loader node your checkpoint does not "
                "contain a valid clip or text encoder model."
            )

        tab_inputs = _extract_tab_inputs(kwargs)
        active_tags, inactive_tags, _, negative_tags = process_tag_selector(
            tags,
            separator=separator,
            preserve_groups=preserve_groups,
            deduplicate=deduplicate,
            tab_output_mode=tab_output_mode,
            tab_inputs=tab_inputs or None,
        )
        pos_tokens = clip.tokenize(active_tags)
        pos_cond = clip.encode_from_tokens_scheduled(pos_tokens)
        neg_tokens = clip.tokenize(negative_tags)
        neg_cond = clip.encode_from_tokens_scheduled(neg_tokens)
        result = (pos_cond, active_tags, inactive_tags, neg_cond, negative_tags)
        if tab_inputs:
            return {"ui": {"tab_inputs": [tab_inputs]}, "result": result}
        return result


class _AnyType(str):
    """Wildcard ComfyUI type matching any upstream socket."""

    def __ne__(self, __value: object) -> bool:
        return False


_ANY_TYPE = _AnyType("*")


class TagSelectorFetchSink:
    """Internal hidden output node used by manual per-tab fetch via partial execution."""

    CATEGORY = "Tag Selector/_internal"
    DEPRECATED = True
    OUTPUT_NODE = True
    RETURN_TYPES = ()
    FUNCTION = "fetch"

    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {
                "value": (_ANY_TYPE, {"forceInput": True}),
                "fetch_id": ("STRING", {"default": ""}),
            },
        }

    @classmethod
    def IS_CHANGED(cls, value: Any = None, fetch_id: str = "") -> str:
        return str(fetch_id)

    def fetch(self, value: Any = None, fetch_id: str = "") -> dict[str, Any]:
        if value is None:
            text = ""
        elif isinstance(value, (list, tuple)):
            text = ", ".join(str(item) for item in value if item is not None)
        else:
            text = str(value)
        return {"ui": {"fetched_text": [text]}}
