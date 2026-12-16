"""Unit tests for ComfyUI-TagSelector tag parsing, node execution, and exports."""

import importlib.util
from pathlib import Path
import sys
import unittest

PACKAGE_DIR = Path(__file__).resolve().parent.parent


def _load_package():
    pkg_name = "comfyui_tag_selector_pkg"
    if pkg_name in sys.modules:
        return sys.modules[pkg_name]
    spec = importlib.util.spec_from_file_location(
        pkg_name,
        PACKAGE_DIR / "__init__.py",
        submodule_search_locations=[str(PACKAGE_DIR)],
    )
    module = importlib.util.module_from_spec(spec)
    sys.modules[pkg_name] = module
    spec.loader.exec_module(module)
    return module


pkg = _load_package()
tag_parser = importlib.import_module("comfyui_tag_selector_pkg.tag_parser")
nodes_mod = importlib.import_module("comfyui_tag_selector_pkg.nodes")


class TagParserTests(unittest.TestCase):
    def test_split_top_level_commas_handles_weights_escapes_and_emoticons(self):
        self.assertEqual(
            tag_parser.split_top_level_commas("1girl, (red eyes, glowing:1.2), [scarf, belt:0.5]"),
            ["1girl", "(red eyes, glowing:1.2)", "[scarf, belt:0.5]"],
        )
        self.assertEqual(
            tag_parser.split_top_level_commas(r"character \(series\), 1boy, :), solo, :("),
            [r"character \(series\)", "1boy", ":)", "solo", ":("],
        )

    def test_parse_and_format_tag_states_with_inactive_and_dedupe(self):
        raw = "1boy, ~horns, yellow_eyes, YELLOW EYES, ~Red Hair, short hair"
        parsed = tag_parser.parse_tag_states(raw)
        self.assertEqual(
            parsed,
            [
                {"tag": "1boy", "active": True, "group": 0},
                {"tag": "horns", "active": False, "group": 0},
                {"tag": "yellow_eyes", "active": True, "group": 0},
                {"tag": "Red Hair", "active": False, "group": 0},
                {"tag": "short hair", "active": True, "group": 0},
            ],
        )
        self.assertEqual(
            tag_parser.format_tag_states(parsed, include_inactive=True),
            "1boy, ~horns, yellow_eyes, ~Red Hair, short hair",
        )
        self.assertEqual(
            tag_parser.format_tag_states(parsed, include_inactive=False),
            "1boy, yellow_eyes, short hair",
        )

    def test_preserve_groups_round_trip(self):
        raw = "1boy, horns\n\nscarf, ~wings, armor"
        parsed = tag_parser.parse_tag_states(raw, preserve_groups=True)
        self.assertEqual(
            parsed,
            [
                {"tag": "1boy", "active": True, "group": 0},
                {"tag": "horns", "active": True, "group": 0},
                {"tag": "scarf", "active": True, "group": 1},
                {"tag": "wings", "active": False, "group": 1},
                {"tag": "armor", "active": True, "group": 1},
            ],
        )
        self.assertEqual(
            tag_parser.format_tag_states(parsed, include_inactive=True, preserve_groups=True),
            "1boy, horns\n\nscarf, ~wings, armor",
        )
        self.assertEqual(
            tag_parser.format_tag_states(parsed, include_inactive=False, preserve_groups=True),
            "1boy, horns\n\nscarf, armor",
        )

    def test_process_tag_selector_prefix_suffix_and_separator(self):
        active, inactive, raw = tag_parser.process_tag_selector(
            "1boy, ~horns, red hair, ~wings",
            prefix="masterpiece, ~lowres, 1boy",
            suffix="best quality, red_hair",
            separator=" | ",
        )
        self.assertEqual(active, "masterpiece | 1boy | red hair | best quality")
        self.assertEqual(inactive, "horns | wings")
        self.assertEqual(raw, "1boy, ~horns, red hair, ~wings")

    def test_process_tag_selector_without_dedupe(self):
        active, _, _ = tag_parser.process_tag_selector(
            "1boy, 1boy",
            deduplicate=False,
        )
        self.assertEqual(active, "1boy, 1boy")


class TagSelectorNodesTests(unittest.TestCase):
    def test_exports(self):
        self.assertEqual(
            sorted(pkg.NODE_CLASS_MAPPINGS.keys()),
            ["TagSelector", "TagSelectorCLIPTextEncode"],
        )
        self.assertEqual(pkg.NODE_DISPLAY_NAME_MAPPINGS["TagSelector"], "Tag Selector")
        self.assertEqual(
            pkg.NODE_DISPLAY_NAME_MAPPINGS["TagSelectorCLIPTextEncode"],
            "Tag Selector (CLIP Encode)",
        )
        self.assertEqual(pkg.WEB_DIRECTORY, "./web")

    def test_tag_selector_node_execution(self):
        node = nodes_mod.TagSelectorNode()
        active, inactive, raw = node.select_tags(
            tags="1boy, ~horns, yellow eyes",
            prefix="masterpiece",
            suffix="best quality",
        )
        self.assertEqual(active, "masterpiece, 1boy, yellow eyes, best quality")
        self.assertEqual(inactive, "horns")
        self.assertEqual(raw, "1boy, ~horns, yellow eyes")

    def test_clip_encode_node_requires_clip_and_encodes_active_tags(self):
        node = nodes_mod.TagSelectorCLIPTextEncode()
        with self.assertRaises(RuntimeError):
            node.encode(clip=None, tags="1boy")

        class FakeClip:
            def __init__(self):
                self.tokenized_text = None

            def tokenize(self, text):
                self.tokenized_text = text
                return ["TOK", text]

            def encode_from_tokens_scheduled(self, tokens):
                return ("COND", tokens)

        fake_clip = FakeClip()
        cond, active, inactive = node.encode(
            clip=fake_clip,
            tags="1boy, ~horns, red hair",
            prefix="masterpiece",
        )
        self.assertEqual(fake_clip.tokenized_text, "masterpiece, 1boy, red hair")
        self.assertEqual(cond, ("COND", ["TOK", "masterpiece, 1boy, red hair"]))
        self.assertEqual(active, "masterpiece, 1boy, red hair")
        self.assertEqual(inactive, "horns")


if __name__ == "__main__":
    unittest.main()
