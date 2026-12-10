// A bar between two stacked panes (the line card above, Variables below): drag it to resize,
// drag it to the bottom or double-click it to fold Variables to its header, and use the arrow
// keys to nudge it or Enter to fold.

import { h } from "../dom.js";

const STORAGE_KEY = "optmentor_steps_variables_split";
// Share of the free height the line card starts with: a line's working needs a few rows, and
// the variables, which grow with the program, get the rest.
const DEFAULT_RATIO = 0.45;
// Neither pane shrinks below this by dragging; folding is the way to hide Variables.
const MIN_PANE_PX = 64;
// How far one arrow key press moves the bar, as a share of the free height.
const KEY_STEP = 0.04;

/**
 * Read the saved split.
 *
 * Returns:
 *     { ratio: number, isFolded: boolean }: The saved state or the default.
 */
function loadState() {
  const fallback = { ratio: DEFAULT_RATIO, isFolded: false };
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (saved && typeof saved.ratio === "number") {
      return { ratio: saved.ratio, isFolded: saved.isFolded === true };
    }
  } catch (error) {
    return fallback;
  }
  return fallback;
}

/**
 * Wire a splitter bar between two panes.
 *
 * Parameters:
 *     Mandatory:
 *         - options.container (HTMLElement): Flex column that holds topPane, bar and bottomPane.
 *         - options.topPane (HTMLElement): The upper pane.
 *         - options.bottomPane (HTMLElement): The lower pane, the one that folds.
 * Returns:
 *     { bar: HTMLElement }: The bar to put between the panes.
 */
export function createPaneSplitter(options) {
  const { container, topPane, bottomPane } = options;
  const state = loadState();

  const bar = h("div", {
    class: "pane-splitter",
    role: "separator",
    "aria-orientation": "horizontal",
    "aria-label": "Resize the line card and variables",
    tabindex: "0",
  }, h("span", { class: "ps-grip" }));

  /**
   * Remember the split for the next visit.
   */
  function save() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  }

  /**
   * Size the panes, and fold or unfold Variables, to match the state.
   */
  function apply() {
    bottomPane.classList.toggle("is-collapsed", state.isFolded);
    // Grow factors of 1 or more hand out all the free height, so when Variables is folded the
    // line card takes the rest (factors under 1 would leave a gap).
    topPane.style.flex = `${state.ratio * 100} 1 0`;
    bottomPane.style.flex = `${(1 - state.ratio) * 100} 1 0`;
    bar.setAttribute("aria-valuenow", String(Math.round(state.ratio * 100)));
  }

  /**
   * Fold Variables to its header, or unfold it.
   */
  function toggleFold() {
    state.isFolded = !state.isFolded;
    save();
    apply();
  }

  bar.addEventListener("dblclick", toggleFold);

  // Pressing alone changes nothing, so the two presses of a double click leave the fold alone.
  bar.addEventListener("pointerdown", (event) => {
    event.preventDefault();
    bar.setPointerCapture(event.pointerId);
    bar.classList.add("is-dragging");
    container.classList.add("is-resizing");
  });

  bar.addEventListener("pointermove", (event) => {
    if (!bar.hasPointerCapture(event.pointerId)) {
      return;
    }
    const box = container.getBoundingClientRect();
    const free = box.height - bar.offsetHeight;
    if (free <= MIN_PANE_PX * 2) {
      return;
    }
    const wanted = event.clientY - box.top - bar.offsetHeight / 2;
    // Dragging past the Variables pane's minimum folds it to its header.
    state.isFolded = wanted > free - MIN_PANE_PX / 2;
    if (!state.isFolded) {
      state.ratio = Math.min(Math.max(wanted, MIN_PANE_PX), free - MIN_PANE_PX) / free;
    }
    apply();
  });

  /**
   * Finish a drag and save where it ended.
   *
   * Parameters:
   *     Mandatory:
   *         - event (PointerEvent): The pointerup or pointercancel.
   */
  function endDrag(event) {
    if (!bar.hasPointerCapture(event.pointerId)) {
      return;
    }
    bar.releasePointerCapture(event.pointerId);
    bar.classList.remove("is-dragging");
    container.classList.remove("is-resizing");
    save();
  }
  bar.addEventListener("pointerup", endDrag);
  bar.addEventListener("pointercancel", endDrag);

  bar.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      toggleFold();
      return;
    }
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") {
      return;
    }
    event.preventDefault();
    let direction = KEY_STEP;
    if (event.key === "ArrowUp") {
      direction = -KEY_STEP;
    }
    state.isFolded = false;
    state.ratio = Math.min(0.9, Math.max(0.1, state.ratio + direction));
    save();
    apply();
  });

  apply();
  return { bar };
}
