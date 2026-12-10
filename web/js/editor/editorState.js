// The one object every editor module works on: its elements, options and changing state.

/**
 * Create an editor's state.
 *
 * Parameters:
 *     Mandatory:
 *         - dom (object): Elements from buildEditorDom.
 *         - readOnly (boolean): The code cannot be changed.
 *         - options (object): { onChange, onRun, onComplete, onInspect, onBreakpointsChange },
 *           each a function or null.
 * Returns:
 *     object: The state; createPythonEditor adds findBar, completion and quickDoc to it.
 */
export function createEditorState(dom, readOnly, options) {
  return {
    ...dom,
    readOnly,
    options,
    // Measures text widths with the code font (editor/measure.js).
    measureCanvas: document.createElement("canvas"),

    // Gutter markers, as 1-based lines; null for none.
    breakpoints: new Set(),
    curStepLine: null,
    prevStepLine: null,
    errorLine: null,
    // Rows drawn so far, and the --indent last written to each, so unchanged rows are skipped.
    lastRenderedLineCount: -1,
    renderedIndents: [],

    // VS Code style carets: null while the textarea's own caret is the only one, else every
    // caret as { anchor, head, goalCol }, the primary first (features/multiCursor/cursorModel.js).
    cursors: null,
    // The text the carets were placed in; a different text means someone else edited it.
    cursorsValue: "",
    // The column selection being made, as { fromLine, fromCol, toLine, toCol } (columnSelect.js).
    columnSelect: null,
    isColumnDragging: false,
    // An Alt or middle-button press until it moves or ends: { point, offset, isMiddle }.
    press: null,
    isApplyingMultiEdit: false,
    // The text and carets when an IME composition began over several carets.
    compositionBase: null,
    // The last copy from several carets, so pasting it back gives each caret its own piece.
    multiClipboard: null,

    // Undo history (historyState.js); currentState is set once the textarea holds the text.
    undoStack: [],
    redoStack: [],
    currentState: null,
    lastEditKind: "",
    lastEditTime: 0,
    // Until this time a line break the browser adds after a smart Enter is dropped.
    enterSuppressUntil: 0,

    findBar: null,
    completion: null,
    quickDoc: null,
  };
}

/**
 * Close the suggestion list and the documentation card, and cancel their lookups.
 *
 * Parameters:
 *     Mandatory:
 *         - editor (object): The editor state.
 */
export function closePopups(editor) {
  editor.completion.close();
  editor.quickDoc.close();
}
