// What happens around the line, in plain view: under a for line, the items it walks through
// with the current one lit and named; under an if or while, which way it went.

import { h } from "../dom.js";
import { highlightPython } from "../lexer.js";
import { withInlineCode } from "./errorDetails.js";

/**
 * The strip of items a for loop goes through, and a sentence when there is no strip or the
 * loop has ended.
 *
 * Parameters:
 *     Mandatory:
 *         - loop (object | undefined): The step's "loop" record from the tracer.
 * Returns:
 *     HTMLElement | null: The view, or null for steps that are not a for line.
 */
export function buildLoopView(loop) {
  if (!loop) {
    return null;
  }

  // The strip shows at once, since the item picked is what a for line is about; its sentence
  // waits for the working above it like the other captions.
  const view = h("div", { class: "lc-loop" });
  if (loop.items) {
    view.append(buildStrip(loop));
  }

  // The rows above already put the values into the line, item included; only where the loop
  // goes next is left to say, as under a while.
  let sentence = "";
  if (loop.done && loop.count === 0) {
    sentence = "There are no items, so the loop body doesn't run.";
  } else if (loop.done) {
    sentence = "Every item has been used, so the loop ends.";
  }
  if (sentence) {
    view.append(h("p", { class: "lc-caption lc-after" }, ...withInlineCode(sentence)));
  }
  return view;
}

/**
 * The items as cells with their positions; the current one is lit with the loop variable's
 * name under it, and the ones the loop has already used are dimmed.
 *
 * Parameters:
 *     Mandatory:
 *         - loop (object): { name, source, items, start, length, count, done, showPositions }.
 * Returns:
 *     HTMLElement: The strip.
 */
function buildStrip(loop) {
  const currentIndex = loop.count - 1;
  const cells = h("ol", { class: "lc-cells" });
  if (loop.start > 0) {
    cells.append(h("li", { class: "lc-cell is-gap", "aria-hidden": "true" }, "…"));
  }

  for (const [offset, eachItem] of loop.items.entries()) {
    const index = loop.start + offset;
    const cell = h("li", { class: "lc-cell" });
    if (loop.showPositions) {
      cell.append(h("span", { class: "lc-cell-idx" }, String(index)));
    }
    cell.append(h("span", { class: "lc-cell-val", html: highlightPython(eachItem) }));
    if (!loop.done && index === currentIndex) {
      cell.classList.add("is-current");
      cell.setAttribute("aria-current", "true");
      cell.append(h("span", { class: "lc-cell-name" }, loop.name));
    } else if (!loop.done && index < currentIndex) {
      cell.classList.add("is-past");
    }
    cells.append(cell);
  }

  if (loop.start + loop.items.length < loop.length) {
    cells.append(h("li", { class: "lc-cell is-gap", "aria-hidden": "true" }, "…"));
  }

  let stripClass = "lc-strip";
  if (loop.done) {
    stripClass += " is-done";
  }
  return h("div", { class: stripClass, "aria-label": `Items of ${loop.source}` }, cells);
}

/**
 * Say which way an if or while went, and what that means for the code under it.
 *
 * Parameters:
 *     Mandatory:
 *         - branch (object | undefined): { kind: "if" | "while", taken: boolean }.
 * Returns:
 *     HTMLElement | null: The sentence, or null for other lines.
 */
export function buildBranchCaption(branch) {
  if (!branch) {
    return null;
  }

  let sentence = "The condition is False, so the indented block is skipped.";
  if (branch.kind === "if" && branch.taken) {
    sentence = "The condition is True, so the indented block runs.";
  } else if (branch.kind === "while" && branch.taken) {
    sentence = "The condition is True, so the loop body runs.";
  } else if (branch.kind === "while") {
    sentence = "The condition is False, so the loop stops.";
  }
  return h("p", { class: "lc-caption lc-after" }, sentence);
}
