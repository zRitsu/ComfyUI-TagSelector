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

    def test_tab_name_sanitization_and_detection(self):
        self.assertEqual(tag_parser.sanitize_tab_name("  Character\n  Tags <<<1>>>  "), "Character Tags 1")
        self.assertEqual(tag_parser.sanitize_tab_name("   \n  ", "Fallback"), "Fallback")
        self.assertFalse(tag_parser.has_tab_sections("1girl, blue eyes"))
        self.assertTrue(tag_parser.has_tab_sections("<<<TAB:Character>>>\n1girl"))

    def test_parse_and_format_tabbed_tags_round_trip(self):
        plain = "1girl, ~horns, blue eyes"
        parsed_plain = tag_parser.parse_tabbed_tags(plain)
        self.assertEqual(parsed_plain["active_index"], 0)
        self.assertEqual(len(parsed_plain["tabs"]), 1)
        self.assertEqual(parsed_plain["tabs"][0]["name"], "Tags")
        self.assertEqual(
            tag_parser.format_tabbed_tags(parsed_plain["tabs"], active_index=0),
            plain,
        )

        renamed_single = [{"name": "Outfit", "items": [{"tag": "dress", "active": True, "group": 0}]}]
        self.assertEqual(
            tag_parser.format_tabbed_tags(renamed_single, active_index=0),
            "<<<TAB*:Outfit>>>\ndress",
        )

        multi = (
            "<<<TAB:Character>>>\n"
            "1girl, ~horns\n\n"
            "blue eyes\n"
            "<<<TAB*:Outfit>>>\n"
            "dress, ~hat\n"
            "<<<TAB:Empty>>>"
        )
        parsed_multi = tag_parser.parse_tabbed_tags(multi, preserve_groups=True)
        self.assertEqual(parsed_multi["active_index"], 1)
        self.assertEqual([t["name"] for t in parsed_multi["tabs"]], ["Character", "Outfit", "Empty"])
        self.assertEqual(len(parsed_multi["tabs"][2]["items"]), 0)
        self.assertEqual(
            tag_parser.format_tabbed_tags(
                parsed_multi["tabs"],
                active_index=parsed_multi["active_index"],
                preserve_groups=True,
            ),
            multi,
        )

    def test_parse_tabbed_tags_edge_cases(self):
        leading = "solo\n<<<TAB:Scene>>>\noutdoors"
        parsed_leading = tag_parser.parse_tabbed_tags(leading)
        self.assertEqual([t["name"] for t in parsed_leading["tabs"]], ["Tags", "Scene"])
        self.assertEqual(parsed_leading["active_index"], 0)

        multi_star = "<<<TAB:First>>>\na\n<<<TAB*:Second>>>\nb\n<<<TAB*:Third>>>\nc"
        parsed_multi_star = tag_parser.parse_tabbed_tags(multi_star)
        self.assertEqual(parsed_multi_star["active_index"], 1)

        no_star = "<<<TAB:First>>>\na\n<<<TAB:Second>>>\nb"
        self.assertEqual(tag_parser.parse_tabbed_tags(no_star)["active_index"], 0)

    def test_process_tag_selector_tab_output_modes(self):
        tabbed = (
            "<<<TAB:Character>>>\n"
            "1girl, ~horns, blue eyes\n"
            "<<<TAB*:Outfit>>>\n"
            "dress, BLUE_EYES, ~hat"
        )
        active_all, inactive_all, raw_all = tag_parser.process_tag_selector(
            tabbed,
            prefix="masterpiece",
            suffix="best quality",
            tab_output_mode="all_tabs",
        )
        self.assertEqual(active_all, "masterpiece, 1girl, blue eyes, dress, best quality")
        self.assertEqual(inactive_all, "horns, hat")
        self.assertEqual(raw_all, "1girl, ~horns, blue eyes, dress, ~hat")
        self.assertNotIn("<<<TAB", raw_all)

        active_no_dedupe, _, _ = tag_parser.process_tag_selector(
            tabbed,
            deduplicate=False,
            tab_output_mode="all_tabs",
        )
        self.assertEqual(active_no_dedupe, "1girl, blue eyes, dress, BLUE_EYES")

        active_groups, _, raw_groups = tag_parser.process_tag_selector(
            tabbed,
            preserve_groups=True,
            tab_output_mode="all_tabs",
        )
        self.assertEqual(active_groups, "1girl, blue eyes\n\ndress")
        self.assertEqual(raw_groups, "1girl, ~horns, blue eyes\n\ndress, ~hat")

        active_only, inactive_only, raw_only = tag_parser.process_tag_selector(
            tabbed,
            prefix="masterpiece",
            tab_output_mode="active_tab",
        )
        self.assertEqual(active_only, "masterpiece, dress, BLUE_EYES")
        self.assertEqual(inactive_only, "hat")
        self.assertEqual(raw_only, "dress, BLUE_EYES, ~hat")

    def test_split_top_level_commas_handles_double_angle_groups_and_lora(self):
        self.assertEqual(
            tag_parser.split_top_level_commas(
                "1girl, <<sayaka maizono, (blue eyes, bangs:1.1), ~hairclip>>, <lora:test:1>, <<unbalanced"
            ),
            [
                "1girl",
                "<<sayaka maizono, (blue eyes, bangs:1.1), ~hairclip>>",
                "<lora:test:1>",
                "<<unbalanced",
            ],
        )

    def test_parse_and_format_tag_groups_round_trip(self):
        raw = "1girl, <<sayaka maizono, ~hairclip, blue eyes>>, ~<<Outfit:: dress, ~hat>>"
        parsed = tag_parser.parse_tag_states(raw)
        self.assertEqual(len(parsed), 3)
        self.assertFalse(parsed[0].get("is_group", False))
        self.assertTrue(parsed[1]["is_group"])
        self.assertEqual(parsed[1]["name"], "")
        self.assertTrue(parsed[1]["active"])
        self.assertEqual(
            parsed[1]["tags"],
            [
                {"tag": "sayaka maizono", "active": True},
                {"tag": "hairclip", "active": False},
                {"tag": "blue eyes", "active": True},
            ],
        )
        self.assertTrue(parsed[2]["is_group"])
        self.assertEqual(parsed[2]["name"], "Outfit")
        self.assertFalse(parsed[2]["active"])
        self.assertEqual(
            tag_parser.format_tag_states(parsed, include_inactive=True),
            raw,
        )
        self.assertEqual(
            tag_parser.format_tag_states(parsed, include_inactive=False),
            "1girl, sayaka maizono, blue eyes",
        )

    def test_process_tag_selector_expands_tag_groups_cleanly(self):
        raw = "1girl, <<Sayaka:: sayaka maizono, ~hairclip, blue eyes>>, ~<<Outfit:: dress, ~hat>>"
        active, inactive, all_raw = tag_parser.process_tag_selector(
            raw,
            prefix="masterpiece",
            suffix="best quality",
        )
        self.assertEqual(active, "masterpiece, 1girl, sayaka maizono, blue eyes, best quality")
        self.assertEqual(inactive, "hairclip, dress, hat")
        self.assertEqual(all_raw, "1girl, sayaka maizono, ~hairclip, blue eyes, ~dress, ~hat")
        self.assertNotIn("<<", active)
        self.assertNotIn("<<", inactive)
        self.assertNotIn("<<", all_raw)

        tabbed_groups = (
            "<<<TAB:Character>>>\n"
            "<<Sayaka:: sayaka maizono, ~hairclip>>\n"
            "<<<TAB*:Scene>>>\n"
            "<<Outdoors:: park, ~rain>>"
        )
        a_all, i_all, _ = tag_parser.process_tag_selector(
            tabbed_groups,
            preserve_groups=True,
            tab_output_mode="all_tabs",
        )
        self.assertEqual(a_all, "sayaka maizono\n\npark")
        self.assertEqual(i_all, "hairclip\n\nrain")

        a_tab, i_tab, _ = tag_parser.process_tag_selector(
            tabbed_groups,
            tab_output_mode="active_tab",
        )
        self.assertEqual(a_tab, "park")
        self.assertEqual(i_tab, "rain")


class TagSelectorNodesTests(unittest.TestCase):
    def test_exports(self):
        self.assertEqual(
            sorted(pkg.NODE_CLASS_MAPPINGS.keys()),
            [
                "TagSelector",
                "TagSelectorCLIPTextEncode",
                "TagSelectorText",
                "TagSelectorTextCLIPTextEncode",
            ],
        )
        self.assertEqual(pkg.NODE_DISPLAY_NAME_MAPPINGS["TagSelector"], "Tag Selector")
        self.assertEqual(
            pkg.NODE_DISPLAY_NAME_MAPPINGS["TagSelectorCLIPTextEncode"],
            "Tag Selector (CLIP Encode)",
        )
        self.assertEqual(pkg.NODE_DISPLAY_NAME_MAPPINGS["TagSelectorText"], "Tag Selector (Text)")
        self.assertEqual(
            pkg.NODE_DISPLAY_NAME_MAPPINGS["TagSelectorTextCLIPTextEncode"],
            "Tag Selector (Text + CLIP Encode)",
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

    def test_tab_output_mode_input_type_and_execution(self):
        for cls in (nodes_mod.TagSelectorNode, nodes_mod.TagSelectorCLIPTextEncode):
            opt = cls.INPUT_TYPES()["optional"]
            self.assertIn("tab_output_mode", opt)
            self.assertEqual(opt["tab_output_mode"][0], ["all_tabs", "active_tab"])
            self.assertEqual(opt["tab_output_mode"][1]["default"], "all_tabs")
            self.assertTrue(opt["tab_output_mode"][1]["advanced"])

        tabbed = "<<<TAB:Char>>>\n1girl, ~horns\n<<<TAB*:Style>>>\nanime, ~sketch"
        node = nodes_mod.TagSelectorNode()
        a1, i1, _ = node.select_tags(tags=tabbed, tab_output_mode="all_tabs")
        self.assertEqual(a1, "1girl, anime")
        self.assertEqual(i1, "horns, sketch")

        a2, i2, _ = node.select_tags(tags=tabbed, tab_output_mode="active_tab")
        self.assertEqual(a2, "anime")
        self.assertEqual(i2, "sketch")

        class FakeClip:
            def tokenize(self, text):
                return ["TOK", text]

            def encode_from_tokens_scheduled(self, tokens):
                return ("COND", tokens)

        clip_node = nodes_mod.TagSelectorCLIPTextEncode()
        cond, ca, ci = clip_node.encode(clip=FakeClip(), tags=tabbed, tab_output_mode="active_tab")
        self.assertEqual(cond, ("COND", ["TOK", "anime"]))
        self.assertEqual(ca, "anime")
        self.assertEqual(ci, "sketch")

    def test_parse_and_apply_disabled_overrides_and_process_tag_selector_text(self):
        disabled, enabled = tag_parser.parse_disabled_overrides("horns, ~wings, +red_eyes, +horns, -ignored")
        self.assertEqual(disabled, {"wings", "-ignored"})
        self.assertEqual(enabled, {"red eyes", "horns"})

        active, inactive, raw = tag_parser.process_tag_selector_text(
            "1girl, ~horns, blue_eyes, BLUE EYES\n\nscarf, ~wings, <<Outfit:: dress, ~hat>>",
            disabled_tags="blue eyes, +horns, <<Outfit:: dress, ~hat>>",
            prefix="masterpiece",
            suffix="best quality",
            separator=" | ",
            preserve_groups=True,
            deduplicate=True,
        )
        self.assertEqual(active, "masterpiece\n\n1girl | horns\n\nscarf\n\nbest quality")
        self.assertEqual(inactive, "blue_eyes\n\nwings | dress | hat")
        self.assertEqual(raw, "1girl, horns, ~blue_eyes\n\nscarf, ~wings, ~dress, ~hat")

    def test_tag_selector_text_node_input_types_and_execution(self):
        for cls in (nodes_mod.TagSelectorTextNode, nodes_mod.TagSelectorTextCLIPTextEncode):
            info = cls.INPUT_TYPES()
            self.assertEqual(info["required"]["text"][0], "STRING")
            self.assertTrue(info["required"]["text"][1]["multiline"])
            self.assertFalse(info["required"]["text"][1].get("socketless", False))
            self.assertEqual(info["required"]["disabled_tags"][1]["widgetType"], "TAG_SELECTOR_TEXT_WIDGET")
            self.assertTrue(info["required"]["disabled_tags"][1]["socketless"])
            self.assertNotIn("tab_output_mode", info["optional"])

        node = nodes_mod.TagSelectorTextNode()
        out = node.select_tags(
            text="1girl, ~horns, blue_eyes, BLUE EYES\n\nscarf, ~wings",
            disabled_tags="blue eyes, +horns",
            prefix="masterpiece",
            suffix="best quality",
            separator=" | ",
            preserve_groups=True,
            deduplicate=True,
        )
        self.assertEqual(
            out["ui"],
            {"source_text": ["1girl, ~horns, blue_eyes, BLUE EYES\n\nscarf, ~wings"]},
        )
        active, inactive, raw = out["result"]
        self.assertEqual(active, "masterpiece\n\n1girl | horns\n\nscarf\n\nbest quality")
        self.assertEqual(inactive, "blue_eyes\n\nwings")
        self.assertEqual(raw, "1girl, horns, ~blue_eyes\n\nscarf, ~wings")

        out_no_dedupe = node.select_tags(
            text="1girl, 1girl",
            disabled_tags="",
            deduplicate=False,
        )
        self.assertEqual(out_no_dedupe["result"][0], "1girl, 1girl")

    def test_tag_selector_text_clip_encode_node(self):
        node = nodes_mod.TagSelectorTextCLIPTextEncode()
        with self.assertRaises(RuntimeError):
            node.encode(clip=None, text="1girl")

        class FakeClip:
            def __init__(self):
                self.tokenized_text = None

            def tokenize(self, text):
                self.tokenized_text = text
                return ["TOK", text]

            def encode_from_tokens_scheduled(self, tokens):
                return ("COND", tokens)

        fake_clip = FakeClip()
        out = node.encode(
            clip=fake_clip,
            text="1girl, ~horns, blue eyes, glasses",
            disabled_tags="glasses, +horns",
            prefix="masterpiece",
            suffix="best quality",
        )
        self.assertEqual(out["ui"], {"source_text": ["1girl, ~horns, blue eyes, glasses"]})
        cond, active, inactive = out["result"]
        self.assertEqual(fake_clip.tokenized_text, "masterpiece, 1girl, horns, blue eyes, best quality")
        self.assertEqual(cond, ("COND", ["TOK", "masterpiece, 1girl, horns, blue eyes, best quality"]))
        self.assertEqual(active, "masterpiece, 1girl, horns, blue eyes, best quality")
        self.assertEqual(inactive, "glasses")


if __name__ == "__main__":
    unittest.main()
