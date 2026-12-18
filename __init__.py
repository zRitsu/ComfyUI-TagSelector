"""ComfyUI-TagSelector: Interactive pill-based tag selector custom node."""

from .nodes import (
    TagSelectorCLIPTextEncode,
    TagSelectorNode,
    TagSelectorTextCLIPTextEncode,
    TagSelectorTextNode,
)

NODE_CLASS_MAPPINGS = {
    "TagSelector": TagSelectorNode,
    "TagSelectorCLIPTextEncode": TagSelectorCLIPTextEncode,
    "TagSelectorText": TagSelectorTextNode,
    "TagSelectorTextCLIPTextEncode": TagSelectorTextCLIPTextEncode,
}

NODE_DISPLAY_NAME_MAPPINGS = {
    "TagSelector": "Tag Selector",
    "TagSelectorCLIPTextEncode": "Tag Selector (CLIP Encode)",
    "TagSelectorText": "Tag Selector (Text)",
    "TagSelectorTextCLIPTextEncode": "Tag Selector (Text + CLIP Encode)",
}

WEB_DIRECTORY = "./web"

__all__ = [
    "NODE_CLASS_MAPPINGS",
    "NODE_DISPLAY_NAME_MAPPINGS",
    "WEB_DIRECTORY",
]
