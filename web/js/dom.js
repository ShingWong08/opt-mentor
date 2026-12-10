// Shared DOM utilities, crisp SVG icon library, toasts, accessible modals, and the quick pick.

const TOAST_MS = 3000;
// PageUp / PageDown in a quick pick jump this many rows, about one visible screen of the list.
const QUICK_PICK_PAGE_ROWS = 8;
// Read live, so turning on reduced motion in the OS applies without a reload.
export const REDUCED_MOTION = window.matchMedia("(prefers-reduced-motion: reduce)");
// --ease-out in app.css, for motion run from script: a fast start that settles without overshoot.
export const EASE_OUT = "cubic-bezier(0.22, 1, 0.36, 1)";
// A selection pill's slide to the option just chosen; long enough to follow, short enough not to wait for.
const GLIDE_MS = 280;

const ICON_PATHS = {
  play: '<path d="M4.2 2.4L13.4 8l-9.2 5.6z"/>',
  pause: '<rect x="3.5" y="2.5" width="3.3" height="11" rx="0.9"/><rect x="9.2" y="2.5" width="3.3" height="11" rx="0.9"/>',
  stepFirst: '<path d="M3.2 2.8v10.4M13 2.8L6.2 8l6.8 5.2z"/>',
  stepPrev: '<path d="M10.8 2.8L5.2 8l5.6 5.2"/>',
  stepNext: '<path d="M5.2 2.8L10.8 8l-5.6 5.2"/>',
  stepLast: '<path d="M12.8 2.8v10.4M3 2.8L9.8 8 3 13.2z"/>',
  breakpoint: '<circle cx="8" cy="8" r="4.6" fill="currentColor" stroke="none"/>',
  nextBreakpoint: '<path d="M2.6 2.8L8.4 8l-5.8 5.2z"/><circle cx="12.2" cy="8" r="2.3"/>',
  check: '<circle cx="8" cy="8" r="6.4"/><path d="M5 8.2l2.1 2.1 4.1-4.3"/>',
  cross: '<circle cx="8" cy="8" r="6.4"/><path d="M5.6 5.6l4.8 4.8M10.4 5.6l-4.8 4.8"/>',
  close: '<path d="M3.5 3.5l9 9M12.5 3.5l-9 9"/>',
  plus: '<path d="M8 2.4v11.2M2.4 8h11.2"/>',
  minus: '<path d="M2.4 8h11.2"/>',
  trash: '<path d="M2.5 4.2h11M6 4.2V2.4h4v1.8M4 4.2l.7 9.6h6.6l.7-9.6"/>',
  copy: '<rect x="5.2" y="5.2" width="8.6" height="8.6" rx="1.6"/><path d="M10.6 5.2V3.5a1.3 1.3 0 0 0-1.3-1.3H3.5a1.3 1.3 0 0 0-1.3 1.3v5.8a1.3 1.3 0 0 0 1.3 1.3h1.7"/>',
  share: '<circle cx="12.2" cy="3.6" r="1.9"/><circle cx="3.8" cy="8" r="1.9"/><circle cx="12.2" cy="12.4" r="1.9"/><path d="M5.5 7.1l5-2.6M5.5 8.9l5 2.6"/>',
  save: '<path d="M2.5 2.5a1 1 0 0 1 1-1h7.6l2.4 2.4v9.6a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1z"/><path d="M5 1.5v4h5.5V1.5M4.8 14.5v-4.6h6.4v4.6"/>',
  folder: '<path d="M2 4a1 1 0 0 1 1-1h3.4l1.4 1.6H13a1 1 0 0 1 1 1V12a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1z"/>',
  download: '<path d="M8 2.2v8.4M4.4 7.4L8 11l3.6-3.6M2.5 13.8h11"/>',
  upload: '<path d="M8 10.8V2.4M4.4 5.8L8 2.2l3.6 3.6M2.5 13.8h11"/>',
  search: '<circle cx="6.8" cy="6.8" r="4.8"/><path d="M10.4 10.4l3.8 3.8"/>',
  settings: '<circle cx="8" cy="8" r="2.3"/><path d="M8 1.8v1.7M8 12.5v1.7M1.8 8h1.7M12.5 8h1.7M3.6 3.6l1.2 1.2M11.2 11.2l1.2 1.2M3.6 12.4l1.2-1.2M11.2 4.8l1.2-1.2"/>',
  bolt: '<path d="M9.2 1.6L3.4 9h4.3l-1 5.4L12.6 7H8.3z"/>',
  cpu: '<rect x="3.8" y="3.8" width="8.4" height="8.4" rx="1.3"/><path d="M6 1.8v2M10 1.8v2M6 12.2v2M10 12.2v2M1.8 6h2M1.8 10h2M12.2 6h2M12.2 10h2"/>',
  chevron: '<path d="M3.6 5.6L8 10l4.4-4.4"/>',
  arrowRight: '<path d="M2.5 8h11M9 3.6L13.5 8 9 12.4"/>',
  undo: '<path d="M3.6 6.4h6.6a3.6 3.6 0 1 1 0 7.2H7.4M6.4 3.6L3.6 6.4l2.8 2.8"/>',
  redo: '<path d="M12.4 6.4H5.8a3.6 3.6 0 1 0 0 7.2h2.8M9.6 3.6l2.8 2.8-2.8 2.8"/>',
  terminal: '<rect x="1.5" y="2.2" width="13" height="11.6" rx="2"/><path d="M4.5 6.2l2.4 2-2.4 2M8.4 10.2h3.1"/>',
  layers: '<path d="M8 1.8l6.5 3.5L8 8.8 1.5 5.3zM1.5 8.5L8 12l6.5-3.5M1.5 11.4L8 14.8l6.5-3.4"/>',
  steps: '<path d="M1.8 13.6h3.6v-3.4h3.6V6.8h3.6V3.4h1.6"/>',
  flask: '<path d="M5.5 1.8h5M6.6 1.8v3.8L2.8 12a1.4 1.4 0 0 0 1.2 2.1h8a1.4 1.4 0 0 0 1.2-2.1L9.4 5.6V1.8M4.6 10.2h6.8"/>',
  code: '<path d="M5.2 4.2L1.6 8l3.6 3.8M10.8 4.2L14.4 8l-3.6 3.8M9.3 2.8l-2.6 10.4"/>',
  stop: '<rect x="3.5" y="3.5" width="9" height="9" rx="1.6" fill="currentColor" stroke="none"/>',
  refresh: '<path d="M13.6 4.4A5.8 5.8 0 1 0 13.8 9.7M13.6 1.7v3h-3"/>',
  up: '<path d="M3.6 10.2L8 5.8l4.4 4.4"/>',
  down: '<path d="M3.6 5.8L8 10.2l4.4-4.4"/>',
  more: '<circle cx="3" cy="8" r="1.35" fill="currentColor" stroke="none"/><circle cx="8" cy="8" r="1.35" fill="currentColor" stroke="none"/><circle cx="13" cy="8" r="1.35" fill="currentColor" stroke="none"/>',
  edit: '<path d="M11.2 2.2l2.6 2.6-8.2 8.2-3.2.6.6-3.2z"/>',
  keyboard: '<rect x="1.5" y="3.4" width="13" height="9.2" rx="1.8"/><path d="M4.2 6.6h1M7.5 6.6h1M10.8 6.6h1M4.4 9.8h7.2"/>',
  sliders: '<path d="M2 4h12M2 8h12M2 12h12"/><circle cx="5.8" cy="4" r="1.6" fill="var(--surface)"/><circle cx="10.4" cy="8" r="1.6" fill="var(--surface)"/><circle cx="6.6" cy="12" r="1.6" fill="var(--surface)"/>',
  format: '<path d="M2 3.2h12M2 6.4h8.2M2 9.6h12M2 12.8h9.2"/>',
  openFile: '<path d="M2 4.2a1 1 0 0 1 1-1h3.5l1.3 1.4H13a1 1 0 0 1 1 1V7M2 4.2v8.2a1 1 0 0 0 1 1h10l1.4-5.8H4z"/>',
  folderOpen: '<path d="M2 12.5V3.8a1 1 0 0 1 1-1h3.2l1.4 1.5H12a1 1 0 0 1 1 1v1.4"/><path d="M2 12.5l1.8-4.8a1 1 0 0 1 .9-.7h9a.6.6 0 0 1 .6.8l-1.6 4.5a1 1 0 0 1-.9.7H3a1 1 0 0 1-1-.5z"/>',
  history: '<path d="M2.4 8a5.6 5.6 0 1 0 1.6-4"/><path d="M2.2 2.2v3h3"/><path d="M8 4.8V8l2.2 1.5"/>',
  previewRight: '<rect x="1.6" y="2.6" width="12.8" height="10.8" rx="1.6"/><path d="M8.8 2.6v10.8"/><rect x="9.8" y="3.6" width="3.6" height="8.8" rx=".7" fill="currentColor" stroke="none" opacity=".45"/>',
  previewLeft: '<rect x="1.6" y="2.6" width="12.8" height="10.8" rx="1.6"/><path d="M7.2 2.6v10.8"/><rect x="2.6" y="3.6" width="3.6" height="8.8" rx=".7" fill="currentColor" stroke="none" opacity=".45"/>',
  previewBelow: '<rect x="1.6" y="2.6" width="12.8" height="10.8" rx="1.6"/><path d="M1.6 8.8h12.8"/><rect x="2.6" y="9.8" width="10.8" height="2.6" rx=".7" fill="currentColor" stroke="none" opacity=".45"/>',
  previewAbove: '<rect x="1.6" y="2.6" width="12.8" height="10.8" rx="1.6"/><path d="M1.6 7.2h12.8"/><rect x="2.6" y="3.6" width="10.8" height="2.6" rx=".7" fill="currentColor" stroke="none" opacity=".45"/>',
  palette: '<circle cx="8" cy="8" r="6"/><circle cx="6" cy="6" r="1.1" fill="currentColor" stroke="none"/><circle cx="10" cy="6" r="1.1" fill="currentColor" stroke="none"/><circle cx="5.8" cy="9.6" r="1.1" fill="currentColor" stroke="none"/><circle cx="10.4" cy="9.8" r="1.3" fill="currentColor" stroke="none"/>',
};

let toastTimer = null;
let closeActiveQuickPick = null;

/**
 * Create a DOM element with attributes, event listeners, styles, and children.
 *
 * Parameters:
 *     Mandatory:
 *         - tag (string): HTML tag name.
 *     Optional:
 *         - attrs (object): Element attributes, event handlers ("on..."), or "class"/"html"/"text".
 *         - ...children (any): Nested nodes, strings, numbers, or arrays.
 * Returns:
 *     HTMLElement: Constructed DOM node.
 */
export function h(tag, attrs, ...children) {
  const element = document.createElement(tag);
  const entries = Object.entries(attrs || {});

  for (const [name, value] of entries) {
    if (value === null || value === undefined || value === false) {
      continue;
    }

    if (name === "class") {
      element.className = value;
    } else if (name === "html") {
      element.innerHTML = value;
    } else if (name === "text") {
      element.textContent = value;
    } else if (name.startsWith("on") && typeof value === "function") {
      element.addEventListener(name.slice(2), value);
    } else if (name === "style" && typeof value === "object") {
      Object.assign(element.style, value);
    } else if (value === true) {
      element.setAttribute(name, "");
    } else {
      element.setAttribute(name, String(value));
    }
  }

  append(element, children);
  return element;
}

/**
 * Append flattened children to a parent element, skipping nullish and false values.
 *
 * Parameters:
 *     Mandatory:
 *         - element (Element): Parent DOM node.
 *         - children (Array): Child nodes or primitives.
 * Returns:
 *     Element: The parent element.
 */
export function append(element, children) {
  const flatChildren = children.flat(Infinity);
  for (const eachChild of flatChildren) {
    if (eachChild === null || eachChild === undefined || eachChild === false) {
      continue;
    }

    if (eachChild instanceof Node) {
      element.append(eachChild);
    } else {
      element.append(document.createTextNode(String(eachChild)));
    }
  }

  return element;
}

/**
 * Remove all child nodes from a DOM element.
 *
 * Parameters:
 *     Mandatory:
 *         - element (Element): Target element.
 * Returns:
 *     Element: The emptied element.
 */
export function clear(element) {
  element.replaceChildren();
  return element;
}

/**
 * Build a crisp 1.5px-stroke inline SVG icon hidden from assistive technology.
 *
 * Parameters:
 *     Mandatory:
 *         - name (string): Key in ICON_PATHS.
 *     Optional:
 *         - size (number): Pixel width and height.
 *         - extraClass (string): Additional CSS class names.
 *     Default:
 *         - size: 16
 *         - extraClass: ""
 * Returns:
 *     HTMLSpanElement: Wrapper span holding the SVG.
 */
export function icon(name, size = 16, extraClass = "") {
  const holder = document.createElement("span");
  holder.className = `icon ${extraClass}`.trim();
  holder.setAttribute("aria-hidden", "true");
  const pathMarkup = ICON_PATHS[name] || "";
  holder.innerHTML = `<svg width="${size}" height="${size}" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round">${pathMarkup}</svg>`;
  return holder;
}

/**
 * Remove an element after its exit animation. Adds .is-leaving, whose rules in app.css play the
 * exit and stop the element taking clicks at once, then removes it when the exit has finished.
 * Looping animations inside it (a spinner) are not waited for.
 *
 * Parameters:
 *     Mandatory:
 *         - element (Element): The popup, dialog or toast to remove.
 */
export function removeWithExit(element) {
  if (element.classList.contains("is-leaving")) {
    return;
  }

  element.classList.add("is-leaving");
  const endings = [];
  for (const eachAnimation of element.getAnimations({ subtree: true })) {
    if (eachAnimation.effect.getTiming().iterations !== Infinity) {
      endings.push(eachAnimation.finished);
    }
  }
  // allSettled: an exit cut short (its element removed by someone else) still ends here.
  Promise.allSettled(endings).then(() => element.remove());
}

/**
 * Apply a DOM change as a View Transition, so parts with a view-transition-name in app.css
 * glide to their new places. Applies it directly when the browser has no View Transitions
 * or the user asked for reduced motion.
 *
 * Parameters:
 *     Mandatory:
 *         - change (Function): Synchronous DOM update.
 */
export function withViewTransition(change) {
  if (!document.startViewTransition || REDUCED_MOTION.matches) {
    change();
    return;
  }

  document.startViewTransition(change);
}

/**
 * Slide a segmented control's selection pill from the option that had it to the one that has it
 * now, so the eye follows the choice. The pill is each option's ::before in app.css, shown on the
 * selected option only; this plays it from the old option's place and width to its own.
 * Layout offsets, not bounding boxes, so an option still shrinking from its press does not skew it.
 *
 * Parameters:
 *     Mandatory:
 *         - fromEl (Element | null): The option selected before, or null when there was none.
 *         - toEl (Element): The option selected now, a sibling of fromEl.
 */
export function glideSelection(fromEl, toEl) {
  if (!fromEl || fromEl === toEl || REDUCED_MOTION.matches) {
    return;
  }
  // A control in a hidden panel has no size, and nothing to see.
  if (fromEl.offsetWidth === 0 || toEl.offsetWidth === 0) {
    return;
  }

  const shiftX = fromEl.offsetLeft - toEl.offsetLeft;
  const widthRatio = fromEl.offsetWidth / toEl.offsetWidth;
  toEl.animate(
    [{ transform: `translateX(${shiftX}px) scaleX(${widthRatio})` }, { transform: "none" }],
    { duration: GLIDE_MS, easing: EASE_OUT, pseudoElement: "::before" },
  );
}

/**
 * Show a transient notification pill under the header; errors stay until dismissed.
 *
 * Parameters:
 *     Mandatory:
 *         - message (string): Human-readable status or error message.
 *     Optional:
 *         - options (object): { isError (boolean) }.
 *     Default:
 *         - isError: false
 */
export function toast(message, { isError = false } = {}) {
  for (const eachToast of document.querySelectorAll(".toast")) {
    removeWithExit(eachToast);
  }

  clearTimeout(toastTimer);
  const toastEl = h("div", { class: "toast", role: "status" }, h("span", { class: "toast-text" }, message));

  if (isError) {
    toastEl.classList.add("toast-error");
    toastEl.setAttribute("role", "alert");
    toastEl.prepend(icon("cross", 17));
    toastEl.append(
      h("button", {
        type: "button",
        class: "toast-close",
        "aria-label": "Dismiss message",
        onclick: () => removeWithExit(toastEl),
      }, icon("close", 15)),
    );
  } else {
    toastTimer = setTimeout(() => removeWithExit(toastEl), TOAST_MS);
  }

  document.body.append(toastEl);
}

/**
 * Display an accessible modal dialog and resolve with the chosen action value.
 *
 * Parameters:
 *     Mandatory:
 *         - options (object): { title (string), body (string | Node), actions (Array), wide (boolean) }.
 *           wide makes the dialog up to 900px instead of 520px, for reference tables.
 * Returns:
 *     Promise<any>: Action value or null if dismissed.
 */
export function modal({ title, body, actions, wide = false }) {
  return new Promise((resolve) => {
    const root = document.getElementById("modal-root");
    const previousFocus = document.activeElement;
    let actionSpecs = actions;

    if (!actionSpecs) {
      actionSpecs = [{ label: "Close", value: true, primary: true }];
    }

    const close = (value) => {
      document.removeEventListener("keydown", onKeyDown);
      removeWithExit(backdrop);
      if (previousFocus && previousFocus.focus) {
        previousFocus.focus();
      }
      resolve(value);
    };

    const onKeyDown = (event) => {
      if (event.key === "Escape") {
        close(null);
      }
    };

    const buttonNodes = [];
    let initialFocus = null;

    for (const eachSpec of actionSpecs) {
      let buttonClass = "btn";
      if (eachSpec.primary) {
        buttonClass = "btn btn-primary";
      } else if (eachSpec.danger) {
        buttonClass = "btn btn-danger";
      }

      const btn = h("button", {
        type: "button",
        class: buttonClass,
        onclick: () => close(eachSpec.value),
      }, eachSpec.label);
      buttonNodes.push(btn);

      if (eachSpec.primary) {
        initialFocus = btn;
      }
    }

    let dialogClass = "modal";
    if (wide) {
      dialogClass = "modal modal-wide";
    }

    const dialog = h("div", {
      class: dialogClass,
      role: "dialog",
      "aria-modal": "true",
      "aria-labelledby": "modal-title",
    },
    h("div", { class: "modal-header" },
      h("h2", { id: "modal-title" }, title),
      h("button", {
        type: "button",
        class: "close",
        "aria-label": "Close dialog",
        onclick: () => close(null),
      }, icon("close", 18))),
    h("div", { class: "modal-body" }, body),
    h("div", { class: "modal-footer" }, buttonNodes));

    const backdrop = h("div", {
      class: "modal-backdrop",
      onclick: (event) => {
        if (event.target === backdrop) {
          close(null);
        }
      },
    }, dialog);

    clear(root).append(backdrop);
    document.addEventListener("keydown", onKeyDown);

    if (!initialFocus) {
      initialFocus = buttonNodes[0];
    }
    if (initialFocus) {
      initialFocus.focus();
    }
  });
}

/**
 * Show a VS Code style quick pick: a filter box above a keyboard-driven list.
 * Arrow keys move the highlight and call onActiveChange (used for live theme previews),
 * Enter accepts, Escape or a click outside dismisses. Only one quick pick is open at a time.
 *
 * Parameters:
 *     Mandatory:
 *         - options (object):
 *             - items (Array | Function): Items, or (query) => items for results computed per keystroke.
 *               Each item: { id, label, detail?, group?, leading? (Node), mono? (label in the code font) }.
 *     Optional:
 *             - placeholder (string): Hint text in the filter box.
 *             - activeId (string | null): Item highlighted when the pick opens.
 *             - onActiveChange (Function | null): Called with the item the keyboard highlights.
 *             - emptyText (string | Function): Shown when nothing matches, or (query) => text.
 *     Default:
 *         - placeholder: "", activeId: null, onActiveChange: null, emptyText: "No matches"
 * Returns:
 *     Promise<object | null>: The accepted item, or null when dismissed.
 */
export function quickPick({
  items,

  placeholder = "",
  activeId = null,
  onActiveChange = null,
  emptyText = "No matches",
}) {
  dismissQuickPick();

  return new Promise((resolve) => {
    const previousFocus = document.activeElement;
    let visibleItems = [];
    let activeIndex = 0;

    const input = h("input", {
      type: "text",
      class: "quick-pick-input",
      placeholder,
      role: "combobox",
      "aria-label": placeholder || "Quick pick",
      "aria-expanded": "true",
      "aria-controls": "quick-pick-list",
      autocomplete: "off",
      spellcheck: "false",
    });
    const list = h("div", { class: "quick-pick-list", id: "quick-pick-list", role: "listbox" });
    const panel = h("div", { class: "quick-pick", role: "dialog", "aria-label": placeholder || "Quick pick" }, input, list);
    const backdrop = h("div", {
      class: "quick-pick-backdrop",
      onpointerdown: (event) => {
        if (event.target === backdrop) {
          finish(null);
        }
      },
    }, panel);

    /**
     * Tear down the quick-pick overlay, restore focus, and resolve the promise.
     *
     * Parameters:
     *     Mandatory:
     *         - selectedItem (object | null): Chosen option entry, or null when cancelled.
     */
    function finish(selectedItem) {
      closeActiveQuickPick = null;
      removeWithExit(backdrop);
      if (previousFocus && previousFocus.focus) {
        previousFocus.focus();
      }
      resolve(selectedItem);
    }

    /**
     * Filter the quick-pick items according to the current search input.
     *
     * Returns:
     *     Array<object>: Filtered or computed option descriptors.
     */
    function collectItems() {
      const query = input.value.trim();
      if (typeof items === "function") {
        return items(query);
      }
      if (!query) {
        return items;
      }

      const needle = query.toLowerCase();
      const matches = [];
      for (const eachItem of items) {
        const haystack = `${eachItem.label} ${eachItem.detail || ""} ${eachItem.group || ""}`.toLowerCase();
        if (haystack.includes(needle)) {
          matches.push(eachItem);
        }
      }
      return matches;
    }

    /**
     * Rebuild the visible quick-pick list rows or empty state inside the popup.
     */
    function renderList() {
      visibleItems = collectItems();
      clear(list);
      input.removeAttribute("aria-activedescendant");

      if (visibleItems.length === 0) {
        let message = emptyText;
        if (typeof emptyText === "function") {
          message = emptyText(input.value.trim());
        }
        list.append(h("div", { class: "quick-pick-empty" }, message));
        return;
      }

      let lastGroup = null;
      for (const [index, eachItem] of visibleItems.entries()) {
        if (eachItem.group && eachItem.group !== lastGroup) {
          list.append(h("div", { class: "quick-pick-group", role: "presentation" }, eachItem.group));
        }
        lastGroup = eachItem.group || null;

        let detailNode = null;
        if (eachItem.detail) {
          detailNode = h("span", { class: "quick-pick-detail" }, eachItem.detail);
        }
        let labelClass = "quick-pick-label";
        if (eachItem.mono) {
          labelClass = "quick-pick-label is-mono";
        }
        list.append(h("div", {
          class: "quick-pick-item",
          id: `quick-pick-item-${index}`,
          role: "option",
          "aria-selected": "false",
          onpointerdown: (event) => event.preventDefault(),
          onclick: () => finish(eachItem),
        }, eachItem.leading || null, h("span", { class: labelClass }, eachItem.label), detailNode));
      }
    }

    /**
     * Move highlight and aria-activedescendant to the item at nextIndex.
     *
     * Parameters:
     *     Mandatory:
     *         - nextIndex (number): Target option index (wrapped around list length).
     *         - shouldNotify (boolean): Invoke onActiveChange callback when true.
     */
    function setActive(nextIndex, shouldNotify) {
      if (visibleItems.length === 0) {
        return;
      }

      activeIndex = (nextIndex + visibleItems.length) % visibleItems.length;
      for (const eachOption of list.querySelectorAll(".quick-pick-item")) {
        eachOption.setAttribute("aria-selected", "false");
      }
      const activeOption = document.getElementById(`quick-pick-item-${activeIndex}`);
      activeOption.setAttribute("aria-selected", "true");
      activeOption.scrollIntoView({ block: "nearest" });
      input.setAttribute("aria-activedescendant", activeOption.id);

      if (shouldNotify && onActiveChange) {
        onActiveChange(visibleItems[activeIndex]);
      }
    }

    input.addEventListener("input", () => {
      renderList();
      setActive(0, true);
    });

    input.addEventListener("keydown", (event) => {
      const lastIndex = visibleItems.length - 1;
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setActive(activeIndex + 1, true);
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        setActive(activeIndex - 1, true);
      } else if (event.key === "PageDown") {
        event.preventDefault();
        setActive(Math.min(lastIndex, activeIndex + QUICK_PICK_PAGE_ROWS), true);
      } else if (event.key === "PageUp") {
        event.preventDefault();
        setActive(Math.max(0, activeIndex - QUICK_PICK_PAGE_ROWS), true);
      } else if (event.key === "Enter") {
        event.preventDefault();
        if (visibleItems.length > 0) {
          finish(visibleItems[activeIndex]);
        }
      } else if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        finish(null);
      } else if (event.key === "Tab") {
        event.preventDefault();
      }
    });

    document.body.append(backdrop);
    closeActiveQuickPick = () => finish(null);
    renderList();

    let startIndex = 0;
    for (const [index, eachItem] of visibleItems.entries()) {
      if (eachItem.id === activeId) {
        startIndex = index;
        break;
      }
    }
    setActive(startIndex, false);
    input.focus();
  });
}

/**
 * Close the open quick pick, if any, as if the user pressed Escape.
 *
 * Returns:
 *     boolean: True when a quick pick was open.
 */
export function dismissQuickPick() {
  if (!closeActiveQuickPick) {
    return false;
  }

  closeActiveQuickPick();
  return true;
}

/**
 * Copy plain text to the clipboard using Clipboard API with execCommand fallback.
 *
 * Parameters:
 *     Mandatory:
 *         - text (string): Text to copy.
 * Returns:
 *     Promise<void>
 */
export async function copyToClipboard(text) {
  if (navigator.clipboard && window.isSecureContext) {
    await navigator.clipboard.writeText(text);
    return;
  }

  const tempArea = document.createElement("textarea");
  tempArea.value = text;
  tempArea.style.position = "fixed";
  tempArea.style.top = "-9999px";
  document.body.append(tempArea);
  tempArea.select();
  const ok = document.execCommand("copy");
  tempArea.remove();
  if (!ok) {
    throw new Error("Copy failed.");
  }
}

/**
 * Download text as a UTF-8 file in the browser.
 *
 * Parameters:
 *     Mandatory:
 *         - filename (string): Suggested file name, e.g. "factorial.py".
 *         - text (string): File contents.
 */
export function downloadText(filename, text) {
  const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
  const link = h("a", { href: URL.createObjectURL(blob), download: filename });
  document.body.append(link);
  link.click();
  setTimeout(() => {
    URL.revokeObjectURL(link.href);
    link.remove();
  }, 500);
}

/**
 * Format a Unix epoch seconds timestamp into a concise relative string.
 *
 * Parameters:
 *     Mandatory:
 *         - seconds (number): Unix timestamp in seconds.
 * Returns:
 *     string: Relative label such as "Just now", "5m ago", or "2d ago".
 */
export function fmtRelativeTime(seconds) {
  if (!seconds) {
    return "";
  }

  const diffSeconds = Math.max(0, Math.floor(Date.now() / 1000 - seconds));
  if (diffSeconds < 60) {
    return "Just now";
  }
  const minutes = Math.floor(diffSeconds / 60);
  if (minutes < 60) {
    return `${minutes}m ago`;
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return `${hours}h ago`;
  }
  const days = Math.floor(hours / 24);
  if (days < 30) {
    return `${days}d ago`;
  }

  const date = new Date(seconds * 1000);
  return date.toLocaleDateString();
}
