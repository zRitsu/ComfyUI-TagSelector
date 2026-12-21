"""ComfyUI-TagSelector: Interactive pill-based tag selector custom node."""

from .nodes import (
    TagSelectorCLIPTextEncode,
    TagSelectorFetchSink,
    TagSelectorNode,
)

NODE_CLASS_MAPPINGS = {
    "TagSelector": TagSelectorNode,
    "TagSelectorCLIPTextEncode": TagSelectorCLIPTextEncode,
    "TagSelectorFetchSink": TagSelectorFetchSink,
}

NODE_DISPLAY_NAME_MAPPINGS = {
    "TagSelector": "Tag Selector",
    "TagSelectorCLIPTextEncode": "Tag Selector (CLIP Encode)",
}

WEB_DIRECTORY = "./web"

__all__ = [
    "NODE_CLASS_MAPPINGS",
    "NODE_DISPLAY_NAME_MAPPINGS",
    "WEB_DIRECTORY",
]
