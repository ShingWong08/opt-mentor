// Pointer, focus and scroll events: clicks and column gestures, Ctrl+click to a definition,
// popups that close on a click elsewhere or follow the caret on scroll.

import { goToDefinition } from "../features/goToDefinition.js";
import { endColumnPress, moveColumnPress, startColumnPress } from "../features/multiCursor/columnDrag.js";
import { keepPrimaryCursor } from "../features/multiCursor/cursorSync.js";
import { renderCursors } from "../features/multiCursor/renderCursors.js";
import { closePopups } from "./editorState.js";
import { rememberSelection } from "./historyState.js";
import { refreshAll } from "./render.js";
import { syncScroll } from "./scrolling.js";

const ARROW_KEYS = new Set(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"]);

/**
 * Listen for pointer, focus and scroll events.
 *
 * Parameters:
 *     Mandatory:
 *         - editor (object): The editor state.
 * Returns:
 *     Function: Removes the listeners on window and document, for destroy().
 */
export function installViewEvents(editor) {
  const { textarea, editorBox } = editor;

  textarea.addEventListener("pointerdown", (event) => {
    closePopups(editor);
    if (startColumnPress(editor, event)) {
      return;
    }
    // A plain click puts the one caret where it lands; Shift+click grows the primary's selection.
    if (editor.cursors) {
      keepPrimaryCursor(editor);
    }
    editor.columnSelect = null;
  });
  // The middle button selects a column, so it must not start the browser's autoscroll.
  textarea.addEventListener("mousedown", (event) => {
    if (event.button === 1) {
      event.preventDefault();
    }
  });
  textarea.addEventListener("click", (event) => {
    rememberSelection(editor);
    refreshAll(editor);
    // Ctrl+click (Cmd+click on a Mac) goes to the definition, as in PyCharm and VS Code.
    if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey) {
      goToDefinition(editor, textarea.selectionStart);
    }
  });
  textarea.addEventListener("scroll", () => {
    syncScroll(editor);
    editor.completion.reposition();
    editor.quickDoc.reposition();
  });
  textarea.addEventListener("keyup", (event) => {
    if (event.key === "Enter") {
      editor.enterSuppressUntil = 0;
    }
    if (ARROW_KEYS.has(event.key)) {
      refreshAll(editor);
    }
  });
  textarea.addEventListener("focus", () => {
    editorBox.classList.add("focus");
    refreshAll(editor);
  });
  textarea.addEventListener("blur", () => {
    editor.enterSuppressUntil = 0;
    editor.completion.close();
    editorBox.classList.remove("focus");
    refreshAll(editor);
  });

  const onPointerMove = (event) => moveColumnPress(editor, event);
  const onPointerUp = () => endColumnPress(editor);
  // A click anywhere but in a popup closes it; the card's text stays selectable.
  const onDocumentPointerDown = (event) => {
    if (!editor.completion.contains(event.target)) {
      editor.completion.close();
    }
    if (!editor.quickDoc.contains(event.target)) {
      editor.quickDoc.close();
    }
  };
  window.addEventListener("pointermove", onPointerMove);
  window.addEventListener("pointerup", onPointerUp);
  window.addEventListener("pointercancel", onPointerUp);
  document.addEventListener("pointerdown", onDocumentPointerDown);

  let resizeObserver = null;
  if (typeof ResizeObserver !== "undefined") {
    resizeObserver = new ResizeObserver(() => {
      if (editor.cursors) {
        renderCursors(editor);
      }
      editor.completion.reposition();
      editor.quickDoc.reposition();
    });
    resizeObserver.observe(editorBox);
  }

  return () => {
    window.removeEventListener("pointermove", onPointerMove);
    window.removeEventListener("pointerup", onPointerUp);
    window.removeEventListener("pointercancel", onPointerUp);
    document.removeEventListener("pointerdown", onDocumentPointerDown);
    if (resizeObserver) {
      resizeObserver.disconnect();
    }
  };
}
