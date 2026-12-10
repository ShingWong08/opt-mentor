// The words under a failing line: why it failed, what to try, and where to look.

import { h } from "../dom.js";

/**
 * Turn `code` marks in an explanation into <code> elements.
 *
 * Parameters:
 *     Mandatory:
 *         - text (string): e.g. "`n` is 0, and dividing by 0 is impossible."
 * Returns:
 *     (string | HTMLElement)[]: Plain text and code elements, in order.
 */
export function withInlineCode(text) {
  const nodes = [];
  const pieces = text.split("`");
  for (const [index, eachPiece] of pieces.entries()) {
    if (eachPiece === "") {
      continue;
    }
    if (index % 2 === 1) {
      nodes.push(h("code", { class: "lc-inline" }, eachPiece));
    } else {
      nodes.push(eachPiece);
    }
  }
  return nodes;
}

/**
 * Create the renderer for the part of the error card below the code line.
 *
 * Parameters:
 *     Mandatory:
 *         - callbacks (object): { jumpToLine(line) } moves the editor to a line.
 * Returns:
 *     { render(step, error) }: builds the element for one error.
 */
export function createErrorDetails(callbacks) {
  /**
   * Build the why, the try and the jump buttons for one error. An error an except clause
   * catches says where the program carries on instead of what to try.
   *
   * Parameters:
   *     Mandatory:
   *         - step (object): The failing step; Jump to line goes to its line, and "caught"
   *           names the except clause that catches it.
   *         - error (object): { why, hint, origin } from the tracer's error card.
   * Returns:
   *     HTMLElement: The details, shown once the working above has played.
   */
  function render(step, error) {
    if (step.caught) {
      return h("div", { class: "lc-details lc-after" },
        h("p", { class: "lc-why" }, h("b", {}, "Why"), " ", ...withInlineCode(error.why)),
        h("p", { class: "lc-caught" }, "The ", h("code", { class: "lc-inline" }, "except"),
          " on ", h("button", {
            type: "button",
            class: "lc-line-link",
            title: `Show line ${step.caught.line} in the editor`,
            onclick: () => callbacks.jumpToLine(step.caught.line),
          }, `line ${step.caught.line}`),
          " catches it, so the program carries on there."));
    }

    const body = h("div", { class: "lc-details lc-after", role: "alert" });
    body.append(h("p", { class: "lc-why" }, h("b", {}, "Why"), " ", ...withInlineCode(error.why)));
    if (error.hint) {
      body.append(h("p", { class: "lc-hint" }, h("b", {}, "Try"), " ", ...withInlineCode(error.hint)));
    }

    const actions = h("div", { class: "lc-actions" });
    actions.append(h("button", {
      type: "button",
      class: "btn btn-sm",
      onclick: () => callbacks.jumpToLine(step.line),
    }, "Jump to line"));

    if (error.origin) {
      actions.append(h("button", {
        type: "button",
        class: "btn btn-sm",
        onclick: () => callbacks.jumpToLine(error.origin.line),
      }, `Started in ${error.origin.func}(), line ${error.origin.line}`));
    }
    body.append(actions);
    return body;
  }

  return { render };
}
