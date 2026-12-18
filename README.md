# ComfyUI-TagSelector

An interactive, pill-based tag selector custom node pack for **ComfyUI**. Type comma-separated tags directly into the widget, toggle individual tags on or off with a single click (`~disabled`), rename tags inline, reorder them via drag-and-drop or keyboard shortcuts, and optionally encode directly with CLIP.

## Screenshots

| Tabs & Tag Pills | Text-First Split Mode |
| :---: | :---: |
| ![Tag Selector with tabs and pills](docs/screenshots/tag-selector-tabs.png) | ![Tag Selector (Text) with multiline editor and read-only toggleable pills](docs/screenshots/tag-selector-text.png) |

| Expandable Tag Group (`⋯`) | Per-Tab Color Customization |
| :---: | :---: |
| ![Tag Group popover showing individual sub-tag switches](docs/screenshots/tag-selector-group.png) | ![Per-tab and node color customization popover](docs/screenshots/tag-selector-colors.png) |

## Features

- **Interactive Pill UI**: Clickable tag pills act as toggles (`active` vs `~disabled`), preserving disabled tags across saves without deleting them.
- **Text-First Split Mode (`Tag Selector (Text)`)**: Dedicated nodes with a standard connectable multiline `text` input on top (type tags directly or wire any upstream `STRING` node into `text`) and live read-only toggleable tag pills on the bottom—toggle tags on/off with one click without editing or deleting the source text.
- **Custom Colors (Global, Per-Node & Per-Tab)**: Customize active/disabled tag switch background and font colors plus general widget text color globally in ComfyUI Settings (`Tag Selector → Appearance`), as a per-node default, or individually per tab (with presets, color dots on tabs, and an optional **Random color on new tabs** toggle).
- **Tag Tabs**: Organize tags across multiple tabs in a single-row tab bar (create with `+`, click to switch, double-click or `F2` to rename inline, drag or `Alt + ←` / `Alt + →` to reorder, duplicate/delete via right-click or `×`).
- **Flexible Tab Output Mode**: Combine active tags from all tabs by default (`tab_output_mode = "all_tabs"`), or switch to `"active_tab"` to output only the currently selected tab.
- **Inline Entry & Paste**: Type into `+ add tag…` and press `,` or `Enter` to turn text into pills—or paste a full comma/newline-separated tag list at once.
- **Single-Click Toggle & Inline Rename**: Click any pill to toggle it active/inactive, or double-click (or press `F2`) to edit the tag text inline without changing its active state.
- **Drag-and-Drop & Keyboard Reordering**: Drag pills into any position with a live insertion marker and smooth animation, or use `Alt + ←` / `Alt + →` while focused.
- **Quick-Action Footer Bar**: Built-in **All**, **None**, **Copy**, and **Clear** buttons plus live active/total tag counts.
- **Raw Text Mode (`✎`)**: Switch seamlessly between pill view and a plain-text editor at any time.
- **Negative Prompt Routing**: Disabled (`~`) tags are output separately via `inactive_tags` (with the `~` prefix stripped), making it easy to feed temporarily disabled tags into a negative prompt if desired.
- **ComfyUI-Safe Parsing**: Correctly splits only top-level commas, preserving weighted expressions like `(red eyes, glowing:1.2)` and `[scarf, belt:0.5]`, escaped parentheses like `character \(series\)`, and emoticons like `:)` or `:(`.
- **Zero Python Dependencies**: Pure Python standard library backend + vanilla ES modules frontend.

## Installation

1. Clone this repository into your `ComfyUI/custom_nodes` directory:

   ```bash
   cd ComfyUI/custom_nodes
   git clone https://github.com/zRitsu/ComfyUI-TagSelector.git
   ```

2. Restart ComfyUI (and hard-refresh the browser with `Ctrl + Shift + R` if upgrading).

No extra `pip` packages are required.

## Included Nodes

All nodes appear under the **`Tag Selector`** category in the node menu.

### 1. `Tag Selector` (`TagSelector`)

Interactive pill-based tag editor with string outputs for flexible prompt pipelines.

| Input | Type | Required | Description |
| :--- | :--- | :---: | :--- |
| `tags` | `STRING` | Yes | Interactive pill-based tag selector widget (also supports raw text mode). |
| `prefix` | `STRING` | No | Optional tags or text prepended before `active_tags`. |
| `suffix` | `STRING` | No | Optional tags or text appended after `active_tags`. |
| `separator` | `STRING` | No *(advanced)* | Separator used to join output tags (default: `", "`). |
| `preserve_groups` | `BOOLEAN` | No *(advanced)* | Preserve blank-line (`\n\n`) tag groups in the output (default: `False`). |
| `deduplicate` | `BOOLEAN` | No *(advanced)* | Deduplicate tags (case- and underscore-insensitive), preserving order (default: `True`). |
| `tab_output_mode` | `COMBO` | No *(advanced)* | Combine tags across all tabs (`all_tabs`, default) or output only the active tab (`active_tab`). |

| Output | Type | Description |
| :--- | :--- | :--- |
| `active_tags` | `STRING` | Enabled tags only (excluding `~`-prefixed tags), combined with `prefix` and `suffix`. |
| `inactive_tags` | `STRING` | Disabled (`~`) tags with the `~` prefix stripped. |

### 3. `Tag Selector (Text)` (`TagSelectorText`)

Text-first mode with a connectable multiline `text` input on top and live read-only toggleable tag pills directly underneath (`disabled_tags`). Type or paste tags directly into `text`, or connect any upstream `STRING` source (such as a primitive, prompt generator, or tagger node) into `text`—then click the read-only pills below to toggle tags active or disabled without modifying the source text.

| Input | Type | Required | Description |
| :--- | :--- | :---: | :--- |
| `text` | `STRING` | Yes | Multiline text/tags source (editable directly or connectable from any upstream `STRING` output). |
| `disabled_tags` | `STRING` | Yes | Read-only toggleable tag pills widget storing per-tag overrides (e.g., `horns` to disable, `+horns` to force-enable an upstream `~horns`). |
| `prefix` | `STRING` | No | Optional tags or text prepended before `active_tags`. |
| `suffix` | `STRING` | No | Optional tags or text appended after `active_tags`. |
| `separator` | `STRING` | No *(advanced)* | Separator used to join output tags (default: `", "`). |
| `preserve_groups` | `BOOLEAN` | No *(advanced)* | Preserve blank-line (`\n\n`) tag groups in the output (default: `False`). |
| `deduplicate` | `BOOLEAN` | No *(advanced)* | Deduplicate tags (case- and underscore-insensitive), preserving order (default: `True`). |

| Output | Type | Description |
| :--- | :--- | :--- |
| `active_tags` | `STRING` | Enabled tags only (excluding `~` and disabled overrides), combined with `prefix` and `suffix`. |
| `inactive_tags` | `STRING` | Disabled tags without the `~` prefix (useful for negative prompts). |
| `all_tags_raw` | `STRING` | Full raw tag string preserving `~` markers (and `\n\n` groups when `preserve_groups` is enabled). |

### 4. `Tag Selector (Text + CLIP Encode)` (`TagSelectorTextCLIPTextEncode`)

Text-first mode (type directly or connect an upstream `STRING` source to `text`) with read-only toggleable pills that directly encodes `active_tags` into ComfyUI `CONDITIONING` using the connected `CLIP` model.

| Input | Type | Required | Description |
| :--- | :--- | :---: | :--- |
| `clip` | `CLIP` | Yes | CLIP model used to tokenize and encode `active_tags`. |
| `text` | `STRING` | Yes | Multiline text/tags source (editable directly or connectable from any upstream `STRING` output). |
| `disabled_tags` | `STRING` | Yes | Read-only toggleable tag pills widget storing per-tag overrides. |
| `prefix` | `STRING` | No | Optional tags or text prepended before `active_tags`. |
| `suffix` | `STRING` | No | Optional tags or text appended after `active_tags`. |
| `separator` | `STRING` | No *(advanced)* | Separator used to join tags before encoding (default: `", "`). |
| `preserve_groups` | `BOOLEAN` | No *(advanced)* | Preserve blank-line (`\n\n`) tag groups (default: `False`). |
| `deduplicate` | `BOOLEAN` | No *(advanced)* | Deduplicate tags (case- and underscore-insensitive), preserving order (default: `True`). |

| Output | Type | Description |
| :--- | :--- | :--- |
| `CONDITIONING` | `CONDITIONING` | CLIP conditioning encoded from `active_tags`. |
| `active_tags` | `STRING` | Enabled tags only, combined with `prefix` and `suffix`. |
| `inactive_tags` | `STRING` | Disabled (`~`) tags with the `~` prefix stripped. |
| `all_tags_raw` | `STRING` | Full raw tag string preserving `~` markers (and `\n\n` groups when `preserve_groups` is enabled). |

### 2. `Tag Selector (CLIP Encode)` (`TagSelectorCLIPTextEncode`)

Encodes `active_tags` directly into ComfyUI `CONDITIONING` using the connected `CLIP` model.

| Input | Type | Required | Description |
| :--- | :--- | :---: | :--- |
| `clip` | `CLIP` | Yes | CLIP model used to tokenize and encode `active_tags`. |
| `tags` | `STRING` | Yes | Interactive pill-based tag selector widget. |
| `prefix` | `STRING` | No | Optional tags or text prepended before `active_tags`. |
| `suffix` | `STRING` | No | Optional tags or text appended after `active_tags`. |
| `separator` | `STRING` | No *(advanced)* | Separator used to join tags before encoding (default: `", "`). |
| `preserve_groups` | `BOOLEAN` | No *(advanced)* | Preserve blank-line (`\n\n`) tag groups (default: `False`). |
| `deduplicate` | `BOOLEAN` | No *(advanced)* | Deduplicate tags (case- and underscore-insensitive), preserving order (default: `True`). |
| `tab_output_mode` | `COMBO` | No *(advanced)* | Combine tags across all tabs (`all_tabs`, default) or output only the active tab (`active_tab`). |

| Output | Type | Description |
| :--- | :--- | :--- |
| `CONDITIONING` | `CONDITIONING` | CLIP conditioning encoded from `active_tags`. |
| `active_tags` | `STRING` | Enabled tags only, combined with `prefix` and `suffix`. |
| `inactive_tags` | `STRING` | Disabled (`~`) tags with the `~` prefix stripped. |

### 3. `Tag Selector (Text)` (`TagSelectorText`)

Text-first mode with a connectable multiline `text` input on top and live read-only toggleable tag pills directly underneath (`disabled_tags`). Type or paste tags directly into `text`, or connect any upstream `STRING` source (such as a primitive, prompt generator, or tagger node) into `text`—then click the read-only pills below to toggle tags active or disabled without modifying the source text.

| Input | Type | Required | Description |
| :--- | :--- | :---: | :--- |
| `text` | `STRING` | Yes | Multiline text/tags source (editable directly or connectable from any upstream `STRING` output). |
| `disabled_tags` | `STRING` | Yes | Read-only toggleable tag pills widget storing per-tag overrides (e.g., `horns` to disable, `+horns` to force-enable an upstream `~horns`). |
| `prefix` | `STRING` | No | Optional tags or text prepended before `active_tags`. |
| `suffix` | `STRING` | No | Optional tags or text appended after `active_tags`. |
| `separator` | `STRING` | No *(advanced)* | Separator used to join output tags (default: `", "`). |
| `preserve_groups` | `BOOLEAN` | No *(advanced)* | Preserve blank-line (`\n\n`) tag groups in the output (default: `False`). |
| `deduplicate` | `BOOLEAN` | No *(advanced)* | Deduplicate tags (case- and underscore-insensitive), preserving order (default: `True`). |

| Output | Type | Description |
| :--- | :--- | :--- |
| `active_tags` | `STRING` | Enabled tags only (excluding `~` and disabled overrides), combined with `prefix` and `suffix`. |
| `inactive_tags` | `STRING` | Disabled tags without the `~` prefix (useful for negative prompts). |
| `all_tags_raw` | `STRING` | Full raw tag string preserving `~` markers (and `\n\n` groups when `preserve_groups` is enabled). |

### 4. `Tag Selector (Text + CLIP Encode)` (`TagSelectorTextCLIPTextEncode`)

Text-first mode (type directly or connect an upstream `STRING` source to `text`) with read-only toggleable pills that directly encodes `active_tags` into ComfyUI `CONDITIONING` using the connected `CLIP` model.

| Input | Type | Required | Description |
| :--- | :--- | :---: | :--- |
| `clip` | `CLIP` | Yes | CLIP model used to tokenize and encode `active_tags`. |
| `text` | `STRING` | Yes | Multiline text/tags source (editable directly or connectable from any upstream `STRING` output). |
| `disabled_tags` | `STRING` | Yes | Read-only toggleable tag pills widget storing per-tag overrides. |
| `prefix` | `STRING` | No | Optional tags or text prepended before `active_tags`. |
| `suffix` | `STRING` | No | Optional tags or text appended after `active_tags`. |
| `separator` | `STRING` | No *(advanced)* | Separator used to join tags before encoding (default: `", "`). |
| `preserve_groups` | `BOOLEAN` | No *(advanced)* | Preserve blank-line (`\n\n`) tag groups (default: `False`). |
| `deduplicate` | `BOOLEAN` | No *(advanced)* | Deduplicate tags (case- and underscore-insensitive), preserving order (default: `True`). |

| Output | Type | Description |
| :--- | :--- | :--- |
| `CONDITIONING` | `CONDITIONING` | CLIP conditioning encoded from `active_tags`. |
| `active_tags` | `STRING` | Enabled tags only, combined with `prefix` and `suffix`. |
| `inactive_tags` | `STRING` | Disabled (`~`) tags with the `~` prefix stripped. |

## Controls & Shortcuts

| Action | Control |
| :--- | :--- |
| **Add tag(s)** | Type in `+ add tag…` and press `,`, `Enter`, or paste comma/newline-separated text |
| **Toggle active / disabled (`~`)** | Single-click a pill (or press `Space` / `Enter` on a focused pill) |
| **Rename tag inline** | Double-click a pill (or press `F2` on a focused pill); `Enter` saves, `Esc` cancels |
| **Reorder pills** | Drag and drop a pill, or press `Alt + ←` / `Alt + →` on a focused pill |
| **Remove tag** | Click `×` on a pill, press `Delete` / `Backspace` on a focused pill, or press `Backspace` in an empty input |
| **Quick actions** | Footer buttons: **All**, **None**, **Copy**, **Paste Grp**, **Clear** |
| **Tabs** | Click `+` to add a tab; double-click or `F2` to rename; drag or `Alt + ←` / `Alt + →` to reorder; right-click for tab menu |
| **Tag groups (`<<...>>`)** | Click the group pill to toggle the whole group; click `⋯` (or double-click / `F2`) to open the popover and toggle/edit/add/**Paste** sub-tags, rename the group, or **Ungroup**; click **Paste Grp** (or right-click → *Paste as tag group*) to create a group straight from clipboard; right-click any pill → *Convert to tag group* |
| **Customize colors** | Click the palette icon in the top-right (switch between *Tab* and *Node default* scope, randomize, or toggle *Random color on new tabs*), right-click a tab → *Tab colors…*, or open ComfyUI Settings → *Tag Selector* → *Appearance* (global) |
| **Raw text mode** | Click `✎` in the top-right corner |
| **Context menu** | Right-click anywhere inside the widget (*Enable all*, *Disable all*, *Remove disabled*, *Copy active*, *Clear current tab*, *New tag group*, *Paste as tag group*, *New tab*, *Output mode*, *Customize colors…*, *Raw text mode*) |

## Tag Syntax & Parsing Behavior

- **Disabled tags (`~`)**: Any tag prefixed with `~` (e.g., `~horns`) is kept visible as a grey pill and preserved in `all_tags_raw`, excluded from `active_tags`, and emitted without `~` in `inactive_tags`.
- **Tag groups (`<<...>>`)**: Wrap related tags in `<<tag1, tag2>>` (or named `<<Group Name:: tag1, ~tag2>>`, or outer-disabled `~<<...>>`). Groups render as a single pill with an `active/total` badge and `⋯` popover button, while node outputs (`active_tags`, `inactive_tags`, `all_tags_raw`) expand into flat tags without `<< >>` wrappers.
- **Weights & brackets**: Commas inside balanced unescaped `(...)` and `[...]`—such as `(red eyes, glowing:1.2)` or `[scarf, belt:0.5]`—are treated as part of a single tag.
- **Escaped delimiters & emoticons**: Escaped parentheses (`character \(series\)`) and stray emoticons (`:)`, `:(`) do not break tag splitting.
- **Deduplication**: Enabled by default (`deduplicate = True`), matching tags case- and underscore-insensitively (`yellow_eyes` matches `YELLOW EYES`) while preserving the first occurrence.

## Development & Tests

Run the Python and JavaScript unit test suites from the repository root:

```bash
python -m unittest discover -s tests -v
node --test tests/test_frontend.mjs
```

## Acknowledgments

- The expandable tag-group pill (`active/total` counter and `⋯` sub-tag popover) was inspired by the trigger-word group UI in [ComfyUI-Lora-Manager](https://github.com/willmiao/ComfyUI-Lora-Manager) by **willmiao**.

## License

MIT
