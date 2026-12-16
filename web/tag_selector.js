import { app } from "../../scripts/app.js";
import {
  formatTagStates,
  hasBlankLineGroups,
  normalizeTagKey,
  parseTagStates,
  stripTagToken,
} from "./tag_parser.js";

const STYLESHEET_ID = "comfyui-tag-selector-styles";
const CSS_URL = new URL("./tag_selector.css", import.meta.url).href;
const MIN_WIDGET_HEIGHT = 160;
const DRAG_THRESHOLD_PX = 5;

function ensureStylesheet() {
  if (typeof document === "undefined") {
    return;
  }
  if (document.getElementById(STYLESHEET_ID)) {
    return;
  }
  const link = document.createElement("link");
  link.id = STYLESHEET_ID;
  link.rel = "stylesheet";
  link.href = CSS_URL;
  document.head.appendChild(link);
}

const STRINGS = {
  placeholderEmpty: "+ add tag…",
  placeholderMore: "+ tag…",
  rawPlaceholder: "Separate tags with commas; prefix '~' for disabled tags",
  toggleRawTitle: "Toggle between inline pills and raw text mode (✎)",
  removeTagTitle: (tag) => `Remove '${tag}'`,
  activePillTitle: (tag) =>
    `Active tag: ${tag}\nClick: disable (~) • Double-click: edit • Drag or Alt+Arrows: reorder`,
  inactivePillTitle: (tag) =>
    `Disabled tag (~${tag}): excluded from active_tags\nClick: enable • Double-click: edit • Drag or Alt+Arrows: reorder`,
  counts: (active, total) => `${active}/${total} active`,
  btnEnableAll: "All",
  btnEnableAllTitle: "Enable all tags",
  btnDisableAll: "None",
  btnDisableAllTitle: "Disable all tags (~)",
  btnCopyActive: "Copy",
  btnCopyActiveTitle: "Copy active tags",
  btnClearAll: "Clear",
  btnClearAllTitle: "Clear all tags",
  menuEnableAll: "Enable all tags",
  menuDisableAll: "Disable all tags",
  menuRemoveInactive: "Remove disabled tags",
  menuCopyActive: "Copy active tags",
  menuClearAll: "Clear all",
  menuRawMode: "Raw text mode",
  announcedMove: (tag, pos, total) => `Moved ${tag} to position ${pos} of ${total}`,
  announcedCancel: "Reorder cancelled",
};

function getStrings() {
  return STRINGS;
}

function measureTextWidth(text, referenceEl) {
  if (typeof document === "undefined") {
    return String(text || "").length * 7;
  }
  const canvas = measureTextWidth._canvas || (measureTextWidth._canvas = document.createElement("canvas"));
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    return String(text || "").length * 7;
  }
  const style = referenceEl ? window.getComputedStyle(referenceEl) : null;
  const font = style
    ? `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
    : "11px system-ui, sans-serif";
  ctx.font = font;
  return ctx.measureText(String(text || "")).width;
}

function prefersReducedMotion() {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function moveNodeBefore(container, node, referenceNode) {
  if (typeof container.moveBefore === "function") {
    container.moveBefore(node, referenceNode ?? null);
  } else if (referenceNode) {
    referenceNode.before(node);
  } else {
    container.append(node);
  }
}

function attachWheelZoomHandler(targetEl) {
  if (!targetEl) {
    return;
  }
  targetEl.addEventListener(
    "wheel",
    (event) => {
      if (event.ctrlKey) {
        app?.canvas?.processMouseWheel?.(event);
        return;
      }
      const canScroll = targetEl.scrollHeight > targetEl.clientHeight + 1;
      if (canScroll) {
        const atTop = targetEl.scrollTop <= 0 && event.deltaY < 0;
        const atBottom =
          targetEl.scrollTop + targetEl.clientHeight >= targetEl.scrollHeight - 1 && event.deltaY > 0;
        if (!atTop && !atBottom) {
          event.stopPropagation();
          return;
        }
      }
      app?.canvas?.processMouseWheel?.(event);
    },
    { passive: true },
  );
}

function mountContextMenu(clientX, clientY, entries, onCloseCallback) {
  const menu = document.createElement("div");
  menu.className = "ts-context-menu";
  menu.setAttribute("role", "menu");

  let closed = false;
  let onOutside = null;
  let onEscape = null;

  const cleanup = () => {
    if (closed) {
      return;
    }
    closed = true;
    window.removeEventListener("pointerdown", onOutside, true);
    window.removeEventListener("keydown", onEscape, true);
    menu.remove();
    onCloseCallback?.();
  };

  for (const entry of entries) {
    if (entry.separator) {
      const sep = document.createElement("div");
      sep.className = "ts-context-menu-sep";
      menu.appendChild(sep);
      continue;
    }
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "ts-context-menu-item";
    btn.setAttribute("role", "menuitem");
    btn.disabled = Boolean(entry.disabled);

    const textSpan = document.createElement("span");
    textSpan.textContent = entry.label;
    btn.appendChild(textSpan);

    if (entry.checked !== undefined && entry.checked !== null) {
      const mark = document.createElement("span");
      mark.textContent = entry.checked ? "✓" : "";
      btn.appendChild(mark);
    }

    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      cleanup();
      entry.onClick?.();
    });
    menu.appendChild(btn);
  }

  document.body.appendChild(menu);

  const rect = menu.getBoundingClientRect();
  const maxX = Math.max(8, window.innerWidth - rect.width - 8);
  const maxY = Math.max(8, window.innerHeight - rect.height - 8);
  menu.style.left = `${Math.min(clientX, maxX)}px`;
  menu.style.top = `${Math.min(clientY, maxY)}px`;

  onOutside = (evt) => {
    if (!menu.contains(evt.target)) {
      cleanup();
    }
  };
  onEscape = (evt) => {
    if (evt.key === "Escape") {
      cleanup();
    }
  };

  window.addEventListener("pointerdown", onOutside, true);
  window.addEventListener("keydown", onEscape, true);

  return cleanup;
}

function forwardMiddleMouseToCanvas(container) {
  if (!container) {
    return;
  }
  container.addEventListener("pointerdown", (event) => {
    if (event.button === 1) {
      app?.canvas?.processMouseDown?.(event);
    }
  });
  container.addEventListener("pointermove", (event) => {
    if ((event.buttons & 4) === 4) {
      app?.canvas?.processMouseMove?.(event);
    }
  });
  container.addEventListener("pointerup", (event) => {
    if (event.button === 1) {
      app?.canvas?.processMouseUp?.(event);
    }
  });
}

function createToolbarButton(label, title, extraClass = "") {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = extraClass ? `ts-toolbar-btn ${extraClass}` : "ts-toolbar-btn";
  btn.textContent = label;
  btn.title = title;
  btn.setAttribute("aria-label", title);
  btn.addEventListener("pointerdown", (e) => e.stopPropagation());
  btn.addEventListener("keydown", (e) => e.stopPropagation());
  btn.addEventListener("keyup", (e) => e.stopPropagation());
  return btn;
}

function createTagSelectorWidget(node, inputName, inputData) {
  ensureStylesheet();
  const strings = getStrings();

  const root = document.createElement("div");
  root.className = "ts-widget-root";
  root.dataset.captureWheel = "true";
  root.style.setProperty("--comfy-widget-min-height", `${MIN_WIDGET_HEIGHT}px`);

  const mainRow = document.createElement("div");
  mainRow.className = "ts-main-row";

  const scrollArea = document.createElement("div");
  scrollArea.className = "ts-scroll-area";

  const chipsContainer = document.createElement("div");
  chipsContainer.className = "ts-chips-container";
  chipsContainer.setAttribute("role", "list");

  const dropIndicator = document.createElement("div");
  dropIndicator.className = "ts-drop-indicator";
  chipsContainer.appendChild(dropIndicator);

  const quickInput = document.createElement("input");
  quickInput.type = "text";
  quickInput.className = "ts-quick-input";
  quickInput.spellcheck = false;
  quickInput.autocomplete = "off";
  quickInput.placeholder = strings.placeholderEmpty;
  chipsContainer.appendChild(quickInput);

  scrollArea.appendChild(chipsContainer);

  const rawEdit = document.createElement("textarea");
  rawEdit.className = "ts-raw-edit";
  rawEdit.spellcheck = false;
  rawEdit.placeholder = strings.rawPlaceholder;

  const modeToggle = document.createElement("button");
  modeToggle.type = "button";
  modeToggle.className = "ts-mode-toggle";
  modeToggle.textContent = "✎";
  modeToggle.title = strings.toggleRawTitle;
  modeToggle.setAttribute("aria-label", strings.toggleRawTitle);
  modeToggle.setAttribute("aria-pressed", "false");

  mainRow.appendChild(scrollArea);
  mainRow.appendChild(rawEdit);
  mainRow.appendChild(modeToggle);

  const footer = document.createElement("div");
  footer.className = "ts-footer";

  const countsLabel = document.createElement("span");
  countsLabel.className = "ts-footer-counts";

  const footerActions = document.createElement("div");
  footerActions.className = "ts-footer-actions";

  const btnEnableAll = createToolbarButton(strings.btnEnableAll, strings.btnEnableAllTitle);
  const btnDisableAll = createToolbarButton(strings.btnDisableAll, strings.btnDisableAllTitle);
  const btnCopyActive = createToolbarButton(strings.btnCopyActive, strings.btnCopyActiveTitle);
  const btnClearAll = createToolbarButton(
    strings.btnClearAll,
    strings.btnClearAllTitle,
    "ts-toolbar-btn--danger",
  );

  footerActions.appendChild(btnEnableAll);
  footerActions.appendChild(btnDisableAll);
  footerActions.appendChild(btnCopyActive);
  footerActions.appendChild(btnClearAll);

  footer.appendChild(countsLabel);
  footer.appendChild(footerActions);

  const liveRegion = document.createElement("div");
  liveRegion.className = "ts-sr-only";
  liveRegion.setAttribute("aria-live", "polite");

  root.appendChild(mainRow);
  root.appendChild(footer);
  root.appendChild(liveRegion);

  let rawMode = false;
  let pills = []; // Array<{ el, labelEl, editEl, removeBtn, tag, active, group, editing }>
  let syncing = false;
  let lastSerialized = "";
  let activeMenu = null;
  let activeDrag = null;
  let liveTimer = null;
  let copyFeedbackTimer = null;

  const isPreserveGroupsEnabled = () => {
    const w = node?.widgets?.find((item) => item?.name === "preserve_groups");
    return Boolean(w?.value);
  };

  const getDeduplicateEnabled = () => {
    const w = node?.widgets?.find((item) => item?.name === "deduplicate");
    return w ? Boolean(w.value) : true;
  };

  const announce = (msg) => {
    if (liveTimer) {
      clearTimeout(liveTimer);
    }
    liveRegion.textContent = "";
    liveTimer = setTimeout(() => {
      liveRegion.textContent = msg;
    }, 50);
  };

  const closeContextMenu = () => {
    if (activeMenu) {
      activeMenu.cleanup();
      activeMenu = null;
    }
  };

  const combinedItems = () => {
    const items = pills.map((p) => ({
      tag: p.tag,
      active: p.active,
      group: p.group,
    }));
    const dedupe = getDeduplicateEnabled();
    const seen = new Set(items.map((it) => normalizeTagKey(it.tag)));
    const pending = quickInput.value;
    if (pending && pending.trim()) {
      const targetGroup = pills.length > 0 ? Math.max(...pills.map((p) => p.group)) : 0;
      for (const parsed of parseTagStates(pending, { preserveGroups: false, deduplicate: dedupe })) {
        const key = normalizeTagKey(parsed.tag);
        if (dedupe && seen.has(key)) {
          continue;
        }
        seen.add(key);
        items.push({ tag: parsed.tag, active: parsed.active, group: targetGroup });
      }
    }
    return items;
  };

  const formatCurrentRaw = () => {
    if (rawMode) {
      return rawEdit.value.trim();
    }
    const items = combinedItems();
    const preserveGroups = isPreserveGroupsEnabled() || pills.some((p) => p.group > 0);
    return formatTagStates(items, {
      includeInactive: true,
      separator: ", ",
      preserveGroups,
    });
  };

  const getStateFlags = () => {
    if (rawMode) {
      const rawItems = parseTagStates(rawEdit.value, {
        preserveGroups: isPreserveGroupsEnabled(),
        deduplicate: getDeduplicateEnabled(),
      });
      const hasActive = rawItems.some((it) => it.active);
      const hasInactive = rawItems.some((it) => !it.active);
      const hasAny = Boolean(rawEdit.value.trim());
      return {
        totalCount: rawItems.length,
        activeCount: rawItems.filter((it) => it.active).length,
        hasActive,
        hasInactive,
        hasAny,
      };
    }
    const activeCount = pills.filter((p) => p.active).length;
    const hasInactive = pills.some((p) => !p.active);
    const hasAny = pills.length > 0 || Boolean(quickInput.value.trim()) || Boolean(rawEdit.value.trim());
    return {
      totalCount: pills.length,
      activeCount,
      hasActive: activeCount > 0,
      hasInactive,
      hasAny,
    };
  };

  const updateFooterAndInput = () => {
    const { totalCount, activeCount, hasActive, hasInactive, hasAny } = getStateFlags();
    countsLabel.textContent = strings.counts(activeCount, totalCount);

    btnEnableAll.disabled = rawMode || !hasInactive;
    btnDisableAll.disabled = rawMode || !hasActive;
    btnCopyActive.disabled = !hasActive;
    btnClearAll.disabled = !hasAny;

    quickInput.placeholder = pills.length === 0 ? strings.placeholderEmpty : strings.placeholderMore;
    const textForMeasure = quickInput.value || quickInput.placeholder;
    const availW = Math.max(56, (scrollArea.clientWidth || 240) - 16);
    const measured = Math.ceil(measureTextWidth(textForMeasure, quickInput)) + 20;
    const minW = quickInput.value ? 58 : pills.length === 0 ? Math.min(availW, Math.max(100, measured)) : 56;
    const width = Math.max(minW, Math.min(availW, measured));
    quickInput.style.width = `${width}px`;
  };

  const notifyValueChange = () => {
    const next = formatCurrentRaw();
    if (!rawMode && !syncing) {
      rawEdit.value = next;
    }
    updateFooterAndInput();
    if (next !== lastSerialized) {
      lastSerialized = next;
      if (typeof widget.callback === "function") {
        widget.callback(next);
      }
      node?.setDirtyCanvas?.(true, false);
    }
  };

  const applyPillVisualState = (pill) => {
    pill.el.setAttribute("data-active", pill.active ? "true" : "false");
    pill.el.setAttribute("aria-pressed", pill.active ? "true" : "false");
    pill.el.title = pill.active ? strings.activePillTitle(pill.tag) : strings.inactivePillTitle(pill.tag);
    pill.removeBtn.title = strings.removeTagTitle(pill.tag);
    pill.removeBtn.setAttribute("aria-label", strings.removeTagTitle(pill.tag));
  };

  const removePill = (pill, { focusNext = false } = {}) => {
    const idx = pills.indexOf(pill);
    if (idx === -1) {
      return;
    }
    pills.splice(idx, 1);
    pill.el.remove();
    if (focusNext) {
      const target = pills[idx] || pills[idx - 1];
      if (target) {
        target.el.focus({ preventScroll: true });
      } else {
        quickInput.focus({ preventScroll: true });
      }
    }
    notifyValueChange();
  };

  const mergeOrCommitPillEdit = (pill, rawText) => {
    if (!pill.editing) {
      return;
    }
    pill.editing = false;
    pill.editEl.style.display = "none";
    pill.labelEl.style.display = "";
    pill.removeBtn.style.display = "";

    const { tag: clean, active: tokActive } = stripTagToken(rawText);
    if (!clean) {
      removePill(pill);
      return;
    }
    if (!tokActive && pill.active) {
      pill.active = false;
    }
    if (clean !== pill.tag) {
      pill.tag = clean;
      pill.labelEl.textContent = clean;
      if (getDeduplicateEnabled()) {
        const normNew = normalizeTagKey(clean);
        for (const other of [...pills]) {
          if (other !== pill && normalizeTagKey(other.tag) === normNew) {
            if (other.active && !pill.active) {
              pill.active = true;
            }
            const oIdx = pills.indexOf(other);
            if (oIdx !== -1) {
              pills.splice(oIdx, 1);
            }
            other.el.remove();
          }
        }
      }
    }
    applyPillVisualState(pill);
    notifyValueChange();
  };

  const cancelPillEdit = (pill) => {
    if (!pill.editing) {
      return;
    }
    pill.editing = false;
    pill.editEl.value = pill.tag;
    pill.editEl.style.display = "none";
    pill.labelEl.style.display = "";
    pill.removeBtn.style.display = "";
  };

  const startPillEdit = (pill) => {
    if (pill.editing) {
      return;
    }
    pill.editing = true;
    const width = Math.max(68, Math.min(240, Math.ceil(measureTextWidth(pill.tag, pill.editEl)) + 22));
    pill.editEl.style.width = `${width}px`;
    pill.editEl.value = pill.tag;
    pill.labelEl.style.display = "none";
    pill.removeBtn.style.display = "none";
    pill.editEl.style.display = "inline-block";
    pill.editEl.focus();
    pill.editEl.select();
  };

  const flipReorderDOM = (pill, insertIdx, announcement) => {
    const oldIdx = pills.indexOf(pill);
    if (oldIdx === -1) {
      return false;
    }
    const clampedTarget = Math.max(0, Math.min(insertIdx, pills.length));
    let finalIdx = clampedTarget > oldIdx ? clampedTarget - 1 : clampedTarget;
    finalIdx = Math.max(0, Math.min(finalIdx, pills.length - 1));
    if (finalIdx === oldIdx) {
      return false;
    }

    const reducedMotion = prefersReducedMotion();
    const oldRects = new Map();
    if (!reducedMotion) {
      for (const p of pills) {
        p.el.getAnimations?.().forEach((a) => a.finish());
        oldRects.set(p, p.el.getBoundingClientRect());
      }
    }

    pills.splice(oldIdx, 1);
    pills.splice(finalIdx, 0, pill);

    if ((isPreserveGroupsEnabled() || pills.some((p) => p.group > 0)) && pills.length > 1) {
      const neighbor = finalIdx > 0 ? pills[finalIdx - 1] : pills[1];
      pill.group = neighbor.group;
    }

    const nextSibling = pills[finalIdx + 1]?.el || quickInput;
    moveNodeBefore(chipsContainer, pill.el, nextSibling);

    if (!reducedMotion) {
      const containerRect = chipsContainer.getBoundingClientRect();
      const scaleX = containerRect.width / Math.max(1, chipsContainer.offsetWidth);
      const scaleY = containerRect.height / Math.max(1, chipsContainer.offsetHeight);
      for (const p of pills) {
        const before = oldRects.get(p);
        const after = p.el.getBoundingClientRect();
        if (!before) {
          continue;
        }
        const dx = (before.left - after.left) / (scaleX || 1);
        const dy = (before.top - after.top) / (scaleY || 1);
        if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) {
          p.el.animate(
            [
              { transform: `translate(${dx}px, ${dy}px)` },
              { transform: "translate(0px, 0px)" },
            ],
            { duration: 150, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" },
          );
        }
      }
    }

    notifyValueChange();
    if (announcement) {
      announce(announcement(pill.tag, finalIdx + 1, pills.length));
    }
    return true;
  };

  const computeDropTarget = (localX, localY, draggedPill) => {
    if (pills.length === 0) {
      return { targetIdx: 0, indicator: null };
    }

    const rowMatches = [];
    pills.forEach((p, idx) => {
      const top = p.el.offsetTop;
      const bottom = top + p.el.offsetHeight;
      if (localY >= top - 5 && localY <= bottom + 5) {
        rowMatches.push({ idx, p });
      }
    });

    let targetIdx;
    if (rowMatches.length > 0) {
      targetIdx = rowMatches[rowMatches.length - 1].idx + 1;
      for (const { idx, p } of rowMatches) {
        const centerX = p.el.offsetLeft + p.el.offsetWidth / 2;
        if (localX < centerX) {
          targetIdx = idx;
          break;
        }
      }
    } else if (localY < pills[0].el.offsetTop) {
      targetIdx = 0;
    } else if (localY > pills[pills.length - 1].el.offsetTop + pills[pills.length - 1].el.offsetHeight) {
      targetIdx = pills.length;
    } else {
      targetIdx = pills.length;
      for (let idx = 0; idx < pills.length; idx += 1) {
        const p = pills[idx];
        const centerY = p.el.offsetTop + p.el.offsetHeight / 2;
        if (localY < centerY) {
          targetIdx = idx;
          break;
        }
      }
    }

    const oldIdx = pills.indexOf(draggedPill);
    if (targetIdx === oldIdx || targetIdx === oldIdx + 1) {
      return { targetIdx, indicator: null };
    }

    let indLeft;
    let indTop;
    let indHeight;
    if (targetIdx >= pills.length) {
      const last = pills[pills.length - 1].el;
      indLeft = last.offsetLeft + last.offsetWidth + 2;
      indTop = last.offsetTop;
      indHeight = Math.max(18, last.offsetHeight);
    } else {
      const ref = pills[targetIdx].el;
      indLeft = Math.max(0, ref.offsetLeft - 4);
      indTop = ref.offsetTop;
      indHeight = Math.max(18, ref.offsetHeight);
    }

    return {
      targetIdx,
      indicator: { left: indLeft, top: indTop, height: indHeight },
    };
  };

  const showDropIndicator = (ind) => {
    if (!ind) {
      dropIndicator.style.display = "none";
      return;
    }
    dropIndicator.style.left = `${ind.left}px`;
    dropIndicator.style.top = `${ind.top}px`;
    dropIndicator.style.height = `${ind.height}px`;
    dropIndicator.style.display = "block";
  };

  const createPill = (tag, active, group = 0) => {
    const el = document.createElement("div");
    el.className = "ts-pill";
    el.setAttribute("role", "listitem");
    el.tabIndex = 0;

    const labelEl = document.createElement("span");
    labelEl.className = "ts-pill-label";
    labelEl.textContent = tag;

    const editEl = document.createElement("input");
    editEl.type = "text";
    editEl.className = "ts-pill-editor";
    editEl.style.display = "none";
    editEl.spellcheck = false;
    editEl.autocomplete = "off";

    const removeBtn = document.createElement("button");
    removeBtn.type = "button";
    removeBtn.className = "ts-pill-remove";
    removeBtn.textContent = "×";
    removeBtn.tabIndex = -1;

    el.appendChild(labelEl);
    el.appendChild(editEl);
    el.appendChild(removeBtn);

    const pill = {
      el,
      labelEl,
      editEl,
      removeBtn,
      tag,
      active: Boolean(active),
      group: Number(group) || 0,
      editing: false,
      lastPressTs: 0,
      preClickActive: Boolean(active),
      ignoreNextClick: false,
    };

    applyPillVisualState(pill);

    removeBtn.addEventListener("pointerdown", (e) => {
      e.stopPropagation();
    });
    removeBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      removePill(pill);
    });

    editEl.addEventListener("pointerdown", (e) => e.stopPropagation());
    editEl.addEventListener("click", (e) => e.stopPropagation());
    editEl.addEventListener("dblclick", (e) => e.stopPropagation());
    editEl.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Escape") {
        e.preventDefault();
        cancelPillEdit(pill);
        el.focus({ preventScroll: true });
      } else if (e.key === "Enter") {
        e.preventDefault();
        mergeOrCommitPillEdit(pill, editEl.value);
      }
    });
    editEl.addEventListener("keyup", (e) => e.stopPropagation());
    editEl.addEventListener("blur", () => {
      if (pill.editing) {
        mergeOrCommitPillEdit(pill, editEl.value);
      }
    });

    el.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || pill.editing || e.target === removeBtn || activeDrag) {
        return;
      }
      e.stopPropagation();

      const now = performance.now();
      if (now - pill.lastPressTs > 400) {
        pill.preClickActive = pill.active;
        pill.lastPressTs = now;
      }

      const pointerId = e.pointerId;
      const startClientX = e.clientX;
      const startClientY = e.clientY;
      const startScrollTop = scrollArea.scrollTop;
      let lastClientX = startClientX;
      let lastClientY = startClientY;
      let dragging = false;
      let currentTargetIdx = pills.indexOf(pill);
      let rafId = null;
      let lastFrameTime = 0;

      const updateDragVisuals = () => {
        const containerRect = chipsContainer.getBoundingClientRect();
        const scaleX = containerRect.width / Math.max(1, chipsContainer.offsetWidth) || 1;
        const scaleY = containerRect.height / Math.max(1, chipsContainer.offsetHeight) || 1;

        const dx = (lastClientX - startClientX) / scaleX;
        const dy = (lastClientY - startClientY) / scaleY + (scrollArea.scrollTop - startScrollTop);
        el.style.translate = `${dx}px ${dy}px`;

        const localX = (lastClientX - containerRect.left) / scaleX;
        const localY = (lastClientY - containerRect.top) / scaleY;
        const { targetIdx, indicator } = computeDropTarget(localX, localY, pill);
        currentTargetIdx = targetIdx;
        showDropIndicator(indicator);
      };

      const stepAutoScroll = (timestamp) => {
        if (!dragging) {
          rafId = null;
          return;
        }
        const dt = lastFrameTime ? Math.min(64, timestamp - lastFrameTime) : 16;
        lastFrameTime = timestamp;

        const sRect = scrollArea.getBoundingClientRect();
        const edgeZone = Math.min(28, sRect.height / 3);
        let deltaScroll = 0;
        if (lastClientY < sRect.top + edgeZone) {
          const depth = Math.min(60, sRect.top + edgeZone - lastClientY);
          deltaScroll = -(depth / edgeZone) * (dt * 0.35);
        } else if (lastClientY > sRect.bottom - edgeZone) {
          const depth = Math.min(60, lastClientY - (sRect.bottom - edgeZone));
          deltaScroll = (depth / edgeZone) * (dt * 0.35);
        }

        if (deltaScroll !== 0 && scrollArea.scrollHeight > scrollArea.clientHeight) {
          const prevScroll = scrollArea.scrollTop;
          scrollArea.scrollTop += deltaScroll;
          if (scrollArea.scrollTop !== prevScroll) {
            updateDragVisuals();
          }
        }
        rafId = requestAnimationFrame(stepAutoScroll);
      };

      const cleanupDrag = ({ cancelled = false } = {}) => {
        if (rafId) {
          cancelAnimationFrame(rafId);
          rafId = null;
        }
        window.removeEventListener("pointermove", onPointerMove, true);
        window.removeEventListener("pointerup", onPointerUp, true);
        window.removeEventListener("pointercancel", onPointerCancel, true);
        window.removeEventListener("keydown", onDragKeyDown, true);
        el.removeEventListener("lostpointercapture", onLostCapture);

        if (dragging) {
          try {
            if (el.hasPointerCapture?.(pointerId)) {
              el.releasePointerCapture(pointerId);
            }
          } catch {
            // Ignore release errors
          }
          el.classList.remove("ts-dragging");
          root.classList.remove("ts-is-dragging");
          el.style.translate = "";
          showDropIndicator(null);
          pill.ignoreNextClick = true;
          setTimeout(() => {
            pill.ignoreNextClick = false;
          }, 50);

          if (cancelled) {
            el.scrollIntoView({ block: "nearest", inline: "nearest" });
            announce(strings.announcedCancel);
          }
        }
        activeDrag = null;
      };

      const onPointerMove = (moveEvt) => {
        if (moveEvt.pointerId !== pointerId) {
          return;
        }
        lastClientX = moveEvt.clientX;
        lastClientY = moveEvt.clientY;
        const dist = Math.abs(lastClientX - startClientX) + Math.abs(lastClientY - startClientY);
        if (!dragging) {
          if (dist < DRAG_THRESHOLD_PX) {
            return;
          }
          dragging = true;
          activeDrag = cleanupDrag;
          el.classList.add("ts-dragging");
          root.classList.add("ts-is-dragging");
          try {
            el.setPointerCapture?.(pointerId);
          } catch {
            // Ignore if synthetic event
          }
          lastFrameTime = 0;
          rafId = requestAnimationFrame(stepAutoScroll);
        }
        updateDragVisuals();
      };

      const onPointerUp = (upEvt) => {
        if (upEvt.pointerId !== pointerId) {
          return;
        }
        const wasDragging = dragging;
        const dropIdx = currentTargetIdx;
        cleanupDrag({ cancelled: false });
        if (wasDragging) {
          flipReorderDOM(pill, dropIdx, strings.announcedMove);
          el.scrollIntoView({ block: "nearest", inline: "nearest" });
        }
      };

      const onPointerCancel = (cancelEvt) => {
        if (cancelEvt.pointerId !== pointerId) {
          return;
        }
        cleanupDrag({ cancelled: true });
      };

      const onLostCapture = () => {
        if (dragging) {
          cleanupDrag({ cancelled: true });
        }
      };

      const onDragKeyDown = (keyEvt) => {
        if (keyEvt.key === "Escape" && dragging) {
          keyEvt.preventDefault();
          keyEvt.stopPropagation();
          cleanupDrag({ cancelled: true });
        }
      };

      window.addEventListener("pointermove", onPointerMove, true);
      window.addEventListener("pointerup", onPointerUp, true);
      window.addEventListener("pointercancel", onPointerCancel, true);
      window.addEventListener("keydown", onDragKeyDown, true);
      el.addEventListener("lostpointercapture", onLostCapture);
    });

    el.addEventListener("click", (e) => {
      if (pill.editing || e.target === removeBtn) {
        return;
      }
      e.stopPropagation();
      if (pill.ignoreNextClick) {
        pill.ignoreNextClick = false;
        return;
      }
      pill.active = !pill.active;
      applyPillVisualState(pill);
      notifyValueChange();
    });

    el.addEventListener("dblclick", (e) => {
      if (pill.editing || e.target === removeBtn) {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      if (pill.active !== pill.preClickActive) {
        pill.active = pill.preClickActive;
        applyPillVisualState(pill);
        notifyValueChange();
      }
      startPillEdit(pill);
    });

    el.addEventListener("keydown", (e) => {
      if (pill.editing) {
        return;
      }
      e.stopPropagation();
      if (e.key === " " || e.key === "Enter") {
        e.preventDefault();
        pill.active = !pill.active;
        applyPillVisualState(pill);
        notifyValueChange();
      } else if (e.key === "F2") {
        e.preventDefault();
        startPillEdit(pill);
      } else if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        removePill(pill, { focusNext: true });
      } else if (e.altKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
        e.preventDefault();
        const curIdx = pills.indexOf(pill);
        const nextIdx = e.key === "ArrowLeft" ? curIdx - 1 : curIdx + 2;
        if (flipReorderDOM(pill, nextIdx, strings.announcedMove)) {
          el.scrollIntoView({ block: "nearest", inline: "nearest" });
          el.focus({ preventScroll: true });
        }
      }
    });

    el.addEventListener("keyup", (e) => e.stopPropagation());

    chipsContainer.insertBefore(el, quickInput);
    pills.push(pill);
    return pill;
  };

  const clearPillsDOM = () => {
    for (const p of pills) {
      p.el.remove();
    }
    pills = [];
  };

  const setAllPillsActive = (targetActive) => {
    if (rawMode) {
      return;
    }
    let changed = false;
    for (const p of pills) {
      if (p.active !== targetActive) {
        p.active = targetActive;
        applyPillVisualState(p);
        changed = true;
      }
    }
    if (changed) {
      notifyValueChange();
    }
  };

  const removeInactivePills = () => {
    if (rawMode) {
      return;
    }
    let changed = false;
    for (const p of [...pills]) {
      if (!p.active) {
        const idx = pills.indexOf(p);
        if (idx !== -1) {
          pills.splice(idx, 1);
        }
        p.el.remove();
        changed = true;
      }
    }
    if (changed) {
      notifyValueChange();
    }
  };

  const copyActiveTags = async () => {
    const activeStr = formatTagStates(
      rawMode ? parseTagStates(rawEdit.value, { preserveGroups: isPreserveGroupsEnabled() }) : combinedItems(),
      { includeInactive: false, separator: ", ", preserveGroups: isPreserveGroupsEnabled() },
    );
    try {
      await navigator.clipboard?.writeText?.(activeStr);
      if (copyFeedbackTimer) {
        clearTimeout(copyFeedbackTimer);
      }
      btnCopyActive.textContent = "✓";
      copyFeedbackTimer = setTimeout(() => {
        copyFeedbackTimer = null;
        btnCopyActive.textContent = strings.btnCopyActive;
      }, 1000);
    } catch {
      // Clipboard permission may be restricted in non-HTTPS contexts
    }
  };

  const clearAllTags = () => {
    quickInput.value = "";
    rawEdit.value = "";
    clearPillsDOM();
    notifyValueChange();
    if (rawMode) {
      rawEdit.focus();
    } else {
      quickInput.focus();
    }
  };

  const rebuildPillsFromText = (rawText) => {
    clearPillsDOM();
    const preserveGroups = isPreserveGroupsEnabled() || hasBlankLineGroups(rawText);
    const dedupe = getDeduplicateEnabled();
    const parsed = parseTagStates(rawText, { preserveGroups, deduplicate: dedupe });
    for (const item of parsed) {
      createPill(item.tag, item.active, item.group);
    }
    updateFooterAndInput();
  };

  const addRawTokens = (rawTokens, { emit = true } = {}) => {
    const dedupe = getDeduplicateEnabled();
    const parsed = parseTagStates(rawTokens, { preserveGroups: false, deduplicate: dedupe });
    if (parsed.length === 0) {
      return false;
    }

    const existing = new Map();
    for (const p of pills) {
      existing.set(normalizeTagKey(p.tag), p);
    }

    const preserveGroups = isPreserveGroupsEnabled() || pills.some((p) => p.group > 0);
    const targetGroup = preserveGroups && pills.length > 0 ? Math.max(...pills.map((p) => p.group)) : 0;
    let changed = false;

    for (const item of parsed) {
      const key = normalizeTagKey(item.tag);
      if (dedupe && existing.has(key)) {
        const pill = existing.get(key);
        if (item.active && !pill.active) {
          pill.active = true;
          applyPillVisualState(pill);
          changed = true;
        }
        continue;
      }
      const created = createPill(item.tag, item.active, targetGroup);
      if (dedupe) {
        existing.set(key, created);
      }
      changed = true;
    }

    if (changed) {
      updateFooterAndInput();
      if (emit) {
        notifyValueChange();
      }
    }
    return changed;
  };

  const flushQuickInput = () => {
    if (rawMode) {
      return false;
    }
    const pending = quickInput.value;
    if (!pending.trim()) {
      if (pending) {
        quickInput.value = "";
        updateFooterAndInput();
      }
      return false;
    }
    quickInput.value = "";
    const added = addRawTokens(pending, { emit: true });
    updateFooterAndInput();
    quickInput.scrollIntoView({ block: "nearest", inline: "nearest" });
    return added;
  };

  quickInput.addEventListener("input", () => {
    if (rawMode) {
      return;
    }
    const val = quickInput.value;
    if (!val.includes(",") && !val.includes("\n")) {
      notifyValueChange();
      quickInput.scrollIntoView({ block: "nearest", inline: "nearest" });
      return;
    }

    const splitAt = Math.max(val.lastIndexOf(","), val.lastIndexOf("\n"));
    const toCommit = val.slice(0, splitAt);
    const remainder = val.slice(splitAt + 1).replace(/^\s+/, "");
    quickInput.value = remainder;
    if (toCommit.trim()) {
      addRawTokens(toCommit, { emit: false });
    }
    notifyValueChange();
    quickInput.scrollIntoView({ block: "nearest", inline: "nearest" });
  });

  quickInput.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Enter") {
      e.preventDefault();
      flushQuickInput();
    } else if (e.key === "Backspace" && !quickInput.value && pills.length > 0) {
      e.preventDefault();
      removePill(pills[pills.length - 1]);
    }
  });

  quickInput.addEventListener("keyup", (e) => e.stopPropagation());
  quickInput.addEventListener("pointerdown", (e) => e.stopPropagation());

  rawEdit.addEventListener("input", () => {
    if (!rawMode || syncing) {
      return;
    }
    notifyValueChange();
  });
  rawEdit.addEventListener("keydown", (e) => e.stopPropagation());
  rawEdit.addEventListener("keyup", (e) => e.stopPropagation());
  rawEdit.addEventListener("pointerdown", (e) => e.stopPropagation());

  const setRawMode = (enabled) => {
    const next = Boolean(enabled);
    if (next === rawMode) {
      return;
    }
    if (next) {
      flushQuickInput();
      rawEdit.value = formatCurrentRaw();
      rawMode = true;
      scrollArea.style.display = "none";
      rawEdit.style.display = "block";
      modeToggle.setAttribute("aria-pressed", "true");
      updateFooterAndInput();
      rawEdit.focus();
    } else {
      syncing = true;
      try {
        quickInput.value = "";
        rebuildPillsFromText(rawEdit.value);
      } finally {
        syncing = false;
      }
      rawMode = false;
      rawEdit.style.display = "none";
      scrollArea.style.display = "block";
      modeToggle.setAttribute("aria-pressed", "false");
      notifyValueChange();
      quickInput.focus();
    }
  };

  modeToggle.addEventListener("pointerdown", (e) => e.stopPropagation());
  modeToggle.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    setRawMode(!rawMode);
  });

  btnEnableAll.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    setAllPillsActive(true);
  });
  btnDisableAll.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    setAllPillsActive(false);
  });
  btnCopyActive.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    copyActiveTags();
  });
  btnClearAll.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    clearAllTags();
  });

  scrollArea.addEventListener("pointerdown", (e) => {
    if (e.button === 0 && !rawMode && (e.target === scrollArea || e.target === chipsContainer)) {
      e.stopPropagation();
      requestAnimationFrame(() => quickInput.focus());
    }
  });

  attachWheelZoomHandler(scrollArea);
  attachWheelZoomHandler(rawEdit);
  forwardMiddleMouseToCanvas(root);

  const openContextMenu = (clientX, clientY) => {
    closeContextMenu();
    const { hasActive, hasInactive, hasAny } = getStateFlags();

    const cleanup = mountContextMenu(
      clientX,
      clientY,
      [
        {
          label: strings.menuEnableAll,
          disabled: rawMode || !hasInactive,
          onClick: () => setAllPillsActive(true),
        },
        {
          label: strings.menuDisableAll,
          disabled: rawMode || !hasActive,
          onClick: () => setAllPillsActive(false),
        },
        {
          label: strings.menuRemoveInactive,
          disabled: rawMode || !hasInactive,
          onClick: removeInactivePills,
        },
        {
          label: strings.menuCopyActive,
          disabled: !hasActive,
          onClick: copyActiveTags,
        },
        {
          label: strings.menuClearAll,
          disabled: !hasAny,
          onClick: clearAllTags,
        },
        { separator: true },
        {
          label: strings.menuRawMode,
          checked: rawMode,
          onClick: () => setRawMode(!rawMode),
        },
      ],
      () => {
        activeMenu = null;
      },
    );
    activeMenu = { cleanup };
  };

  root.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    e.stopPropagation();
    openContextMenu(e.clientX, e.clientY);
  });

  const setValue = (value) => {
    const raw = typeof value === "string" ? value : value == null ? "" : String(value);
    syncing = true;
    try {
      quickInput.value = "";
      rebuildPillsFromText(raw);
      const formatted = formatTagStates(
        pills.map((p) => ({ tag: p.tag, active: p.active, group: p.group })),
        {
          includeInactive: true,
          separator: ", ",
          preserveGroups: isPreserveGroupsEnabled() || hasBlankLineGroups(raw),
        },
      );
      rawEdit.value = formatted;
      lastSerialized = formatted;
    } finally {
      syncing = false;
    }
    updateFooterAndInput();
  };

  const widget = node.addDOMWidget(inputName, "TAG_SELECTOR_WIDGET", root, {
    getValue: () => formatCurrentRaw(),
    setValue,
    getMinHeight: () => MIN_WIDGET_HEIGHT,
    hideOnZoom: false,
    selectOn: ["click", "focus"],
    hideInPanel: true,
  });

  widget.serializeValue = () => formatCurrentRaw();

  const resizeObserver = typeof ResizeObserver === "function"
    ? new ResizeObserver(() => updateFooterAndInput())
    : null;
  resizeObserver?.observe(root);

  const baseOnRemove = typeof widget.onRemove === "function" ? widget.onRemove.bind(widget) : null;
  widget.onRemove = () => {
    closeContextMenu();
    if (activeDrag) {
      activeDrag({ cancelled: true });
    }
    if (liveTimer) {
      clearTimeout(liveTimer);
      liveTimer = null;
    }
    if (copyFeedbackTimer) {
      clearTimeout(copyFeedbackTimer);
      copyFeedbackTimer = null;
    }
    resizeObserver?.disconnect();
    baseOnRemove?.();
  };

  const initialDefault = inputData?.default ?? "";
  if (initialDefault) {
    setValue(initialDefault);
  } else {
    updateFooterAndInput();
  }

  return {
    widget,
    minWidth: 340,
    minHeight: 165,
  };
}

app.registerExtension({
  name: "ComfyUI.TagSelector",

  getCustomWidgets() {
    return {
      TAG_SELECTOR_WIDGET(node, inputName, inputData) {
        return createTagSelectorWidget(node, inputName, inputData);
      },
    };
  },
});
