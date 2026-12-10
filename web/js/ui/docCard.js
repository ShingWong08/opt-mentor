// The Quick Documentation card (Ctrl+Q): a name's signature and docstring, or why there is
// none. Keeps the .doc-popup class name, which the event log reads.

import { h, icon } from "../dom.js";

/**
 * Create the documentation card. It is not in the page until the caller adds card.el.
 *
 * Parameters:
 *     Mandatory:
 *         - onClose (Function): Called when its close button is pressed.
 * Returns:
 *     object: { el, showLoading, showSymbol, showNotFound }.
 */
export function createDocCard(onClose) {
  const signature = h("span", { class: "doc-sig" });
  const kind = h("span", { class: "doc-kind" });
  // Read out when it changes from "Looking up" to the answer.
  const body = h("pre", { class: "doc-body", "aria-live": "polite" });
  const el = h("div", { class: "doc-popup", role: "dialog", "aria-label": "Documentation" },
    h("div", { class: "doc-popup-head" },
      h("div", { class: "doc-title" }, signature, kind),
      h("button", {
        type: "button",
        class: "btn btn-sm btn-icon",
        "aria-label": "Close documentation (Esc)",
        title: "Close (Esc)",
        // Keep focus in the code, where Esc and typing also close the card.
        onpointerdown: (event) => event.preventDefault(),
        onclick: onClose,
      }, icon("close", 15))),
    body);

  const show = (state, signatureText, kindText, bodyText) => {
    el.dataset.state = state;
    signature.textContent = signatureText;
    kind.textContent = kindText;
    kind.hidden = !kindText;
    body.textContent = bodyText;
  };

  return {
    el,
    // Shown at once, so Ctrl+Q always answers even while the lookup runs.
    showLoading(word) {
      show("loading", word || "…", "", "Looking up documentation…");
    },
    // symbol: { name, kind, signature, doc } from the Python analysis.
    showSymbol(symbol) {
      el.setAttribute("aria-label", `Documentation for ${symbol.name}`);
      show("found", symbol.signature || symbol.name, symbol.kind || "", symbol.doc || "No docstring.");
    },
    showNotFound(word) {
      if (!word) {
        show("empty", "No name here", "", "Put the caret on a name, or inside a call's brackets, then press Ctrl+Q.");
        return;
      }
      show("empty", word, "", `No documentation found for ${word}.`);
    },
  };
}
