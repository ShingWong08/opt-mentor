// The quick-key bar for phones: Python's symbols one tap away, above the on-screen keyboard.

import { h } from "../dom.js";
import { indentOrOutdent } from "../features/pythonKeys/lineEdits.js";
import { replaceSelection } from "../utils/textareaEdits.js";
import { redo, undo } from "./undoRedo.js";

const QUICK_KEYS = [
  { label: "Tab", title: "Indent", action: "tab", word: true },
  { label: "Out", title: "Outdent", action: "outdent", word: true },
  { label: ":", insert: ":" },
  { label: "()", insert: "()", cursorOffset: -1 },
  { label: "[]", insert: "[]", cursorOffset: -1 },
  { label: "{}", insert: "{}", cursorOffset: -1 },
  { label: '""', insert: '""', cursorOffset: -1 },
  { label: "''", insert: "''", cursorOffset: -1 },
  { label: "=", insert: " = " },
  { label: "_", insert: "_" },
  { label: "#", insert: "# " },
  { label: ".", insert: "." },
  { label: ",", insert: ", " },
  { label: "+", insert: " + " },
  { label: "-", insert: " - " },
  { label: "*", insert: "*" },
  { label: "/", insert: "/" },
  { label: "==", insert: " == " },
  { label: "!=", insert: " != " },
  { label: "Undo", title: "Undo", action: "undo", word: true },
  { label: "Redo", title: "Redo", action: "redo", word: true },
];
// The bar rises only when this much of the window is covered: an on-screen keyboard.
const KEYBOARD_MIN_HEIGHT = 80;

/**
 * Create the quick-key bar.
 *
 * Parameters:
 *     Mandatory:
 *         - editor (object): The editor state.
 * Returns:
 *     HTMLElement: The bar.
 */
export function createMobileKeybar(editor) {
  const { textarea } = editor;
  const actions = {
    tab: () => indentOrOutdent(textarea, false),
    outdent: () => indentOrOutdent(textarea, true),
    undo: () => undo(editor),
    redo: () => redo(editor),
  };
  const bar = h("div", { class: "mobile-keybar", role: "toolbar", "aria-label": "Python quick keys" });

  for (const eachKey of QUICK_KEYS) {
    let className = "keycap";
    if (eachKey.word) {
      className = "keycap keycap-word";
    }
    bar.append(h("button", {
      type: "button",
      class: className,
      "aria-label": eachKey.title || eachKey.label,
      onpointerdown: (event) => {
        // Keep the keyboard up: focus stays in the code.
        event.preventDefault();
        if (eachKey.action) {
          actions[eachKey.action]();
          return;
        }
        replaceSelection(textarea, eachKey.insert);
        if (eachKey.cursorOffset) {
          const caret = textarea.selectionStart + eachKey.cursorOffset;
          textarea.setSelectionRange(caret, caret);
        }
      },
    }, eachKey.label));
  }
  return bar;
}

/**
 * Keep the bar just above the on-screen keyboard while the code has focus.
 *
 * Parameters:
 *     Mandatory:
 *         - bar (HTMLElement): From createMobileKeybar.
 *         - textarea (HTMLTextAreaElement): The editor's textarea.
 * Returns:
 *     Function: Stops following the keyboard, for destroy().
 */
export function followOnScreenKeyboard(bar, textarea) {
  const viewport = window.visualViewport;
  if (!viewport) {
    return () => {};
  }
  const sync = () => {
    const hiddenHeight = Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop);
    bar.style.transform = "";
    if (hiddenHeight > KEYBOARD_MIN_HEIGHT && document.activeElement === textarea) {
      bar.style.transform = `translateY(-${hiddenHeight}px)`;
    }
  };
  viewport.addEventListener("resize", sync);
  viewport.addEventListener("scroll", sync);
  return () => {
    viewport.removeEventListener("resize", sync);
    viewport.removeEventListener("scroll", sync);
  };
}
