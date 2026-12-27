# ComfyUI-TagSelector

An interactive, pill-based tag selector custom node pack for **ComfyUI**. Type comma-separated tags directly into the widget or wire upstream `STRING` nodes into automatic per-tab inputs with live bidirectional sync, toggle individual tags on or off with a single click (`~disabled`), send tags directly to a dedicated negative prompt output with `Ctrl + Click` (`!negative`, configurable modifier & colors), rename tags inline, reorder them via drag-and-drop or keyboard shortcuts, organize with tabs and expandable groups, and optionally encode directly with CLIP.

## Demo

https://github.com/user-attachments/assets/71fd86c7-66cb-4209-bbbf-1df32e75b4cb

## Screenshots

| Combo Box, Searchable Dropdown & Auto Tab Inputs | CLIP Encode & Manual Fetch (`↻`) Tab Input |
| :---: | :---: |
| ![Tag Selector in default combo box mode with searchable tab dropdown and pills](docs/screenshots/tag-selector-tabs.png) | ![Tag Selector (CLIP Encode) connected to Text (Multiline) with manual fetch badge](docs/screenshots/tag-selector-clip.png) |

| Expandable Tag Group (`⋯`) & Tabs Mode | Per-Tab Color Customization |
| :---: | :---: |
| ![Tag Group popover showing individual sub-tag switches in classic Tabs mode](docs/screenshots/tag-selector-group.png) | ![Per-tab and node color customization popover on emerald Outfit tab](docs/screenshots/tag-selector-colors.png) |

## Features

- **Interactive Pill UI**: Clickable tag pills act as toggles (`active` vs `~disabled`), preserving disabled tags across saves without deleting them.
- **Per-Tab Node Text Inputs, Auto-Sync & Manual Fetch**: With **`auto_tab_inputs`** enabled by default under *Advanced inputs*, every tab automatically exposes a matching `STRING` input socket (creating/renaming/removing sockets as tabs change, and togglable per tab via right-click → *Node text input*). By default tabs use **Auto-sync (`⇄`)** for live bidirectional sync and execution-time overlay: connecting an empty editable text node automatically fills it with the tab's current tags, connecting a populated node to an empty tab pulls its text in, and if both sides already contain different text a prompt lets you **Keep Tag Selector**, **Use connected node**, **Merge both**, or **Keep separate** (switching that tab to Manual Fetch). You can switch any tab to **Manual Fetch (`↻`)** via right-click → *Auto-sync with node input* to pull tags on demand — instantly from editable/static nodes (such as `Text (Multiline)`, `PrimitiveNode`, or another `TagSelector`, including through `Reroute`), or via on-demand ComfyUI **partial execution** for computed/dynamic upstream nodes (using the internal `TagSelectorFetchSink` helper so only that branch executes) — while **preserving any locally disabled (`~`) tag states**.
- **Negative Prompt Tags (`!tag`)**: Hold **`Ctrl`** and click any tag pill (or press `Ctrl + Space` / `Ctrl + Enter`, or use right-click → *Move to negative prompt (!)*) to route it directly into dedicated `negative_tags` (and `negative_conditioning` on the CLIP Encode node) outputs with its own background fill, outline, and `−` badge. The modifier key (`Ctrl`, `Shift`, or `Alt`) is configurable under *ComfyUI Settings → Tag Selector → Interaction → Negative tag click modifier*, and the background/text/outline colors are customizable globally, per-node, and per-tab.
- **Custom Colors (Global, Per-Node & Per-Tab)**: Customize active/disabled/negative tag switch background, font, and negative outline colors plus general widget text color globally in ComfyUI Settings (`Tag Selector → Appearance`), as a per-node default, or individually per tab (with presets, color dots on tabs, and an optional **Random color on new tabs** toggle).
- **Tag Tabs & Display Modes**: Organize tags across multiple tabs (create with `+`, click to switch, double-click or `F2` to rename inline, drag or `Alt + ←` / `Alt + →` to reorder, duplicate/delete via right-click or `×`). Defaults to **Combo box** (compact dropdown selector flanked by `‹` / `›` previous/next buttons, with search filter when 6+ tabs exist), and can be switched to **Tabs** (scrollable single row) using the header view-mode button, right-click menu, or ComfyUI Settings (`Tag Selector → Appearance → Tab bar display mode`).
- **Flexible Tab Output Mode**: Combine active tags from all tabs by default (`tab_output_mode = "all_tabs"`), or switch to `"active_tab"` to output only the currently selected tab.
- **Inline Entry & Paste**: Type into `+ add tag…` and press `,` or `Enter` to turn text into pills—or paste a full comma/newline-separated tag list at once.
- **Single-Click Toggle & Inline Rename**: Click any pill to toggle it active/inactive, or double-click (or press `F2`) to edit the tag text inline without changing its active state.
- **Drag-and-Drop & Keyboard Reordering**: Drag pills into any position with a live insertion marker and smooth animation, or use `Alt + ←` / `Alt + →` while focused.
- **Quick-Action Footer Bar**: Built-in **All**, **None**, **Copy**, **Paste Grp**, **Clear**, **⇄ Sync**, and **Del Tab** buttons plus live active/total tag counts.
- **Raw Text Mode (`✎`)**: Switch seamlessly between pill view and a plain-text editor at any time.
- **Negative Prompt Routing**: Disabled (`~`) tags are output separately via `inactive_tags` (with the `~` prefix stripped), while negative (`!`) tags are routed to the dedicated `negative_tags` output (with the `!` prefix stripped) — and `negative_conditioning` on `Tag Selector (CLIP Encode)` — keeping disabled and negative tags completely separate.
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
| `<tab_name>` | `STRING` | No *(dynamic)* | Automatically added input socket for each tab when `auto_tab_inputs` is enabled (or toggled per tab). Supports live bidirectional sync with editable upstream text nodes and execution-time sync with computed nodes. |
| `separator` | `STRING` | No *(advanced)* | Separator used to join output tags (default: `", "`). |
| `preserve_groups` | `BOOLEAN` | No *(advanced)* | Preserve blank-line (`\n\n`) tag groups in the output (default: `False`). |
| `deduplicate` | `BOOLEAN` | No *(advanced)* | Deduplicate tags (case- and underscore-insensitive), preserving order (default: `False`). |
| `tab_output_mode` | `COMBO` | No *(advanced)* | Combine tags across all tabs (`all_tabs`, default) or output only the active tab (`active_tab`). |
| `auto_tab_inputs` | `BOOLEAN` | No *(advanced)* | Automatically add a `STRING` node input matching each tab's name with bidirectional text sync (default: `True`). |

| Output | Type | Description |
| :--- | :--- | :--- |
| `active_tags` | `STRING` | Enabled tags only (excluding `~`-prefixed and `!`-prefixed tags). |
| `inactive_tags` | `STRING` | Disabled (`~`) tags with the `~` prefix stripped. |
| `all_tags_raw` | `STRING` | Full raw tag state preserving `~` and `!` markers. |
| `negative_tags` | `STRING` | Negative (`!`) tags with the `!` prefix stripped. |

### 2. `Tag Selector (CLIP Encode)` (`TagSelectorCLIPTextEncode`)

Encodes `active_tags` and `negative_tags` directly into separate ComfyUI `CONDITIONING` outputs using the connected `CLIP` model.

| Input | Type | Required | Description |
| :--- | :--- | :---: | :--- |
| `clip` | `CLIP` | Yes | CLIP model used to tokenize and encode `active_tags`. |
| `tags` | `STRING` | Yes | Interactive pill-based tag selector widget. |
| `<tab_name>` | `STRING` | No *(dynamic)* | Automatically added input socket for each tab when `auto_tab_inputs` is enabled (or toggled per tab). Supports live bidirectional sync with editable upstream text nodes and execution-time sync with computed nodes. |
| `separator` | `STRING` | No *(advanced)* | Separator used to join tags before encoding (default: `", "`). |
| `preserve_groups` | `BOOLEAN` | No *(advanced)* | Preserve blank-line (`\n\n`) tag groups (default: `False`). |
| `deduplicate` | `BOOLEAN` | No *(advanced)* | Deduplicate tags (case- and underscore-insensitive), preserving order (default: `False`). |
| `tab_output_mode` | `COMBO` | No *(advanced)* | Combine tags across all tabs (`all_tabs`, default) or output only the active tab (`active_tab`). |
| `auto_tab_inputs` | `BOOLEAN` | No *(advanced)* | Automatically add a `STRING` node input matching each tab's name with bidirectional text sync (default: `True`). |

| Output | Type | Description |
| :--- | :--- | :--- |
| `CONDITIONING` | `CONDITIONING` | CLIP conditioning encoded from `active_tags`. |
| `active_tags` | `STRING` | Enabled tags only. |
| `inactive_tags` | `STRING` | Disabled (`~`) tags with the `~` prefix stripped. |
| `negative_conditioning` | `CONDITIONING` | CLIP conditioning encoded from `negative_tags`. |
| `negative_tags` | `STRING` | Negative (`!`) tags with the `!` prefix stripped. |

## Controls & Shortcuts

| Action | Control |
| :--- | :--- |
| **Add tag(s)** | Type in `+ add tag…` and press `,`, `Enter`, or paste comma/newline-separated text |
| **Toggle active / disabled (`~`)** | Single-click a pill (or press `Space` / `Enter` on a focused pill) |
| **Toggle negative (`!`)** | `Ctrl + Click` a pill (default; `Cmd + Click` on macOS, or `Shift` / `Alt` via Settings → *Tag Selector → Interaction*), or `Ctrl + Space` / `Ctrl + Enter` on a focused pill |
| **Rename tag inline** | Double-click a pill (or press `F2` on a focused pill); `Enter` saves, `Esc` cancels |
| **Reorder pills** | Drag and drop a pill, or press `Alt + ←` / `Alt + →` on a focused pill |
| **Remove tag** | Click `×` on a pill, press `Delete` / `Backspace` on a focused pill, or press `Backspace` in an empty input |
| **Quick actions** | Footer buttons: **All**, **None**, **Copy**, **Paste Grp**, **Clear**, **⇄ Sync**, **Del Tab** |
| **Tabs** | Click `+` to add a tab; double-click or `F2` to rename; drag or `Alt + ←` / `Alt + →` to reorder; right-click for tab menu |
| **Per-tab node inputs** | Enabled by default via **`auto_tab_inputs`** under *Advanced inputs*; toggle individually via right-click on a tab → *Node text input*. Tabs default to **Auto-sync (`⇄`)** for live bidirectional sync: wiring an empty text node fills it from the tab, wiring a populated node into an empty tab pulls its tags, and differing non-empty sides prompt how to reconcile (*Keep Tag Selector*, *Use connected node*, *Merge both*, or *Keep separate*). Toggle right-click → *Auto-sync with node input* to switch a tab to **Manual Fetch (`↻`)** (clicking `↻` pulls tags on demand while preserving `~disabled` states) |
| **Tag groups (`<<...>>`)** | Click the group pill to toggle the whole group; click `⋯` (or double-click / `F2`) to open the popover and toggle/edit/add/**Paste** sub-tags, rename the group, or **Ungroup**; click **Paste Grp** (or right-click → *Paste as tag group*) to create a group straight from clipboard; right-click any pill → *Convert to tag group* |
| **Tab display mode** | Click the view-mode icon in the top-right (visible with 2+ tabs or non-default mode) to toggle between **Tabs** and **Combo box**, right-click → *Tab view: …*, or set the global default in ComfyUI Settings → *Tag Selector* → *Appearance* → *Tab bar display mode*. In **Combo box** mode, use the `‹` / `›` arrow buttons or scroll the mouse wheel over the header to step tabs, click the combo trigger to open the searchable quick-jump list (filter shown at 6+ tabs), and use `↓`/`↑`/`Enter`/`Esc` for keyboard navigation |
| **Customize colors** | Click the palette icon in the top-right (switch between *Tab* and *Node default* scope, randomize, or toggle *Random color on new tabs*), right-click a tab → *Tab colors…*, or open ComfyUI Settings → *Tag Selector* → *Appearance* (global) |
| **Raw text mode** | Click `✎` in the top-right corner |
| **Context menu** | Right-click anywhere inside the widget (*Enable all*, *Disable all*, *Remove disabled*, *Copy active*, *Clear current tab*, *New tag group*, *Paste as tag group*, *New tab*, *Auto-add node input per tab*, *Output mode*, *Tab view: Tabs / Combo box*, *Customize colors…*, *Raw text mode*) |

## Tag Syntax & Parsing Behavior

- **Disabled tags (`~`)**: Any tag prefixed with `~` (e.g., `~horns`) is kept visible as a grey pill and preserved in `all_tags_raw`, excluded from `active_tags` and `negative_tags`, and emitted without `~` in `inactive_tags`.
- **Negative tags (`!`)**: Any tag prefixed with `!` (e.g., `!bad hands`) is displayed with a dedicated background, outline, and `−` badge, preserved in `all_tags_raw`, excluded from `active_tags` and `inactive_tags`, and emitted without `!` in `negative_tags` (and encoded into `negative_conditioning` on the CLIP Encode node). Inside groups, you can mark individual sub-tags (`<<good, !bad, ~off>>`) or an entire group (`!<<bad hands, extra fingers>>`).
- **Tag groups (`<<...>>`)**: Wrap related tags in `<<tag1, tag2>>` (or named `<<Group Name:: tag1, ~tag2, !tag3>>`, outer-disabled `~<<...>>`, or outer-negative `!<<...>>`). Groups render as a single pill with an `active/total` badge and `⋯` popover button, while node outputs (`active_tags`, `inactive_tags`, `all_tags_raw`, `negative_tags`) expand into flat tags without `<< >>` wrappers.
- **Weights & brackets**: Commas inside balanced unescaped `(...)` and `[...]`—such as `(red eyes, glowing:1.2)` or `[scarf, belt:0.5]`—are treated as part of a single tag.
- **Escaped delimiters & emoticons**: Escaped parentheses (`character \(series\)`) and stray emoticons (`:)`, `:(`) do not break tag splitting.
- **Deduplication**: Disabled by default (`deduplicate = False`). When enabled, matches tags case- and underscore-insensitively (`yellow_eyes` matches `YELLOW EYES`) while preserving the first occurrence.

## Acknowledgments

- The expandable tag-group pill (`active/total` counter and `⋯` sub-tag popover) was inspired by the trigger-word group UI in [ComfyUI-Lora-Manager](https://github.com/willmiao/ComfyUI-Lora-Manager) by **willmiao**.

## License

MIT
