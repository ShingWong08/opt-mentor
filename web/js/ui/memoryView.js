// The Variables view under the line card: what Python remembers at this step. Each function
// call is a small table of its variables, the running call first and Global last; a call that
// is waiting says where it stopped and what for, and a finished one a closure keeps says why
// it is still there. Lists are numbered boxes like the loop strip on the card; dicts and
// objects are tables of their own. A value the line reads is marked as the card works it out,
// and one the line before changed is tinted yellow and says what it changed from.

import { h } from "../dom.js";
import { highlightPython } from "../lexer.js";

// The empty view's picture: a frame row pointing at a list object, the same idea as the logo.
const EMPTY_ART_SVG = `<svg class="viz-empty-art" viewBox="0 0 184 76" aria-hidden="true">
  <rect class="art-card" x="1.5" y="6" width="78" height="64" rx="10"/>
  <path class="art-rule" d="M1.5 22.5h78M1.5 46h78"/>
  <rect class="art-text" x="12" y="12" width="34" height="4.5" rx="2.25"/>
  <rect class="art-text" x="12" y="31.75" width="24" height="4.5" rx="2.25"/>
  <rect class="art-text" x="12" y="55.75" width="30" height="4.5" rx="2.25"/>
  <rect class="art-value" x="54" y="55.75" width="16" height="4.5" rx="2.25"/>
  <circle class="art-origin" cx="66" cy="34" r="3.6"/>
  <path class="art-link" d="M70.5 34C88 34 92 26 110 26M105.5 21.5L110.5 26L105.5 30.5"/>
  <rect class="art-card" x="114" y="10" width="68" height="32" rx="9"/>
  <path class="art-rule" d="M136.7 10v32M159.3 10v32"/>
  <rect class="art-value" x="120.3" y="23.75" width="10" height="4.5" rx="2.25"/>
  <rect class="art-value" x="143" y="23.75" width="10" height="4.5" rx="2.25"/>
  <rect class="art-value" x="165.7" y="23.75" width="10" height="4.5" rx="2.25"/>
</svg>`;

// Containers inside containers are drawn this many levels deep; deeper ones are written on one
// line, as Python prints them, so a long chain of objects stays inside the pane.
const MAX_DEPTH = 3;
// Items written out when a container is put on one line; the rest become "…".
const MAX_INLINE_ITEMS = 5;
// One-line containers inside one-line containers stop at this depth, which also ends cycles.
const MAX_INLINE_DEPTH = 2;
// Longest "was …" note: room for a short list, never a second line.
const MAX_NOTE_CHARS = 32;
// The tracer sends at most 120 items of a container, then this text in place of the rest.
const TRUNCATED_MARK = "... (truncated)";
// The escapes Python's repr() writes in a str.
const STRING_ESCAPES = new Map([["\\", "\\\\"], ["\n", "\\n"], ["\r", "\\r"], ["\t", "\\t"]]);
// Python's spelling of the floats JSON cannot carry.
const SPECIAL_FLOATS = new Map([["Infinity", "inf"], ["-Infinity", "-inf"], ["NaN", "nan"]]);
// Objects drawn once, by the first variable that holds them; every other holder says which
// one that is ("same list as numbers"), so a shared list is plain to see.
const SHARED_KINDS = new Map([
  ["LIST", "list"],
  ["TUPLE", "tuple"],
  ["SET", "set"],
  ["DICT", "dict"],
  ["INSTANCE", "object"],
  ["INSTANCE_PPRINT", "object"],
]);
// Where the items of each kind of heap record start, and how they are labelled.
const ITEM_LAYOUTS = new Map([
  ["LIST", { start: 1, label: "index" }],
  ["TUPLE", { start: 1, label: "index" }],
  ["SET", { start: 1, label: "index" }],
  ["DICT", { start: 1, label: "key" }],
  ["INSTANCE", { start: 2, label: "attr" }],
  ["INSTANCE_PPRINT", { start: 3, label: "attr" }],
]);
// What an empty container looks like in Python.
const EMPTY_TEXTS = new Map([["LIST", "[]"], ["TUPLE", "()"], ["SET", "set()"], ["DICT", "{}"]]);
// What the note on an item that was not there before calls it, by how its container labels
// items, so the words teach the name of the thing: a dict's key, an object's attribute.
const NEW_ITEM_WORDS = new Map([["index", "new item"], ["key", "new key"], ["attr", "new attribute"]]);

/**
 * Create the Variables view in a pane: a head that says what the colours mean, and the frames.
 *
 * Parameters:
 *     Mandatory:
 *         - pane (HTMLElement): The pane to fill.
 *         - callbacks (object): { jumpToLine(line) } moves the editor to a line, for the line a
 *           waiting call stopped at.
 * Returns:
 *     { render(step, prevStep), showEmpty(emptyState), markReads(parts, isLive), clearReads() }:
 *     render draws a step and tints what changed since prevStep (null for none); showEmpty
 *     draws the hint for a tab with nothing traced; markReads lights up what the given parts of
 *     the line read, and isLive also ripples them, as the card works them out; clearReads puts
 *     every light out.
 */
export function createMemoryView(pane, callbacks) {
  const legend = h("span", { class: "mem-legend" },
    h("span", { class: "mem-legend-item is-read" }, "used by this line"),
    h("span", { class: "mem-legend-item is-changed" }, "just changed"));
  const body = h("div", { class: "viz-pane-body mem-view", tabindex: "0", "aria-label": "Variables" });
  pane.append(h("div", { class: "viz-pane-head mem-head" }, h("span", {}, "Variables"), legend), body);

  // Where each variable and drawn item is, for markReads; null while the hint is shown.
  let places = null;
  const litElements = new Set();

  /**
   * Draw a step's variables.
   *
   * Parameters:
   *     Mandatory:
   *         - step (object): The trace step.
   *         - prevStep (object | null): The step before it; null when there is none.
   */
  function render(step, prevStep) {
    clearReads();
    const drawing = drawStep(step, prevStep, callbacks.jumpToLine);
    places = drawing.places;
    legend.hidden = false;
    body.classList.remove("is-empty");
    body.replaceChildren(drawing.element);
  }

  /**
   * Show what to do while the tab has nothing traced.
   *
   * Parameters:
   *     Mandatory:
   *         - emptyState (object): { tabTitle, liveMode, customKeymap, onResumeLive }.
   */
  function showEmpty(emptyState) {
    clearReads();
    places = null;
    legend.hidden = true;
    body.classList.add("is-empty");
    body.replaceChildren(renderEmptyState(emptyState));
  }

  /**
   * Put out every variable and item lit by markReads.
   */
  function clearReads() {
    for (const eachElement of litElements) {
      eachElement.classList.remove("is-read");
    }
    litElements.clear();
  }

  /**
   * Light up the variables and items some parts of the line read.
   *
   * Parameters:
   *     Mandatory:
   *         - parts (object[]): Line parts; those with a name were read from a variable.
   *         - isLive (boolean): The card is working these parts out now, so each one ripples
   *           and is scrolled into view.
   */
  function markReads(parts, isLive) {
    if (places === null) {
      return;
    }
    for (const eachPart of parts) {
      const found = findReads(places, eachPart);
      for (const eachElement of found.elements) {
        eachElement.classList.add("is-read");
        litElements.add(eachElement);
      }
      if (isLive && found.focus !== null) {
        ripple(found.focus);
      }
    }
  }

  return { render, showEmpty, markReads, clearReads };
}

/**
 * Draw a step's frames, the running call first.
 *
 * Parameters:
 *     Mandatory:
 *         - step (object): The trace step.
 *         - prevStep (object | null): The step before it; null when there is none.
 *         - jumpToLine (function): Moves the editor to a line.
 * Returns:
 *     { element: HTMLElement, places: object }: The frames, and where each variable and item
 *     is drawn (see findReads).
 */
function drawStep(step, prevStep, jumpToLine) {
  const frames = listFrames(step);
  const drawing = {
    heap: step.heap || {},
    jumpToLine,
    // The step before, for what changed; null when there is none.
    prevHeap: null,
    prevFrames: null,
    // Heap id -> the items that object had in the step before (see previousItems).
    prevItems: new Map(),
    places: {
      runningKey: frames[0].key,
      // "frameKey:name" -> { entry, value, heapId } for each variable.
      variables: new Map(),
      // Heap id -> { element, items, path, frame } for each object drawn in full.
      objects: new Map(),
      // Heap id -> the rows and "same list as" notes of every other place holding it.
      holders: new Map(),
    },
  };
  if (prevStep) {
    drawing.prevHeap = prevStep.heap || {};
    drawing.prevFrames = new Map();
    for (const eachFrame of listFrames(prevStep)) {
      drawing.prevFrames.set(eachFrame.key, eachFrame);
    }
  }

  const element = h("div", { class: "mem-frames" });
  for (const eachFrame of frames) {
    element.append(drawFrame(eachFrame, drawing));
  }
  return { element, places: drawing.places };
}

/**
 * A step's frames in the order a learner reads them: the running call, the calls waiting for
 * it (innermost first), finished calls a closure keeps, then Global.
 *
 * Parameters:
 *     Mandatory:
 *         - step (object): The trace step.
 * Returns:
 *     object[]: { key, id, title, status, isRunning, isGenerator, line, waitsFor, names, values }
 *     for each frame. status is "running", "waiting" or "finished", or "" for Global while
 *     nothing else runs; waitsFor is the frame a waiting one waits for, the one drawn above it.
 */
function listFrames(step) {
  const calls = [];
  const finished = [];
  for (const eachFrame of (step.stack_to_render || []).toReversed()) {
    const frame = {
      key: `f${eachFrame.frame_id}`,
      id: eachFrame.frame_id,
      title: eachFrame.func_name,
      status: "",
      isRunning: Boolean(eachFrame.is_highlighted),
      isGenerator: Boolean(eachFrame.is_generator),
      line: eachFrame.line,
      waitsFor: null,
      names: eachFrame.ordered_varnames || [],
      values: eachFrame.encoded_locals || {},
    };
    if (eachFrame.is_zombie) {
      frame.status = "finished";
      finished.push(frame);
    } else {
      calls.push(frame);
    }
  }

  const global = {
    key: "global",
    id: null,
    title: "Global",
    status: "",
    isRunning: calls.length === 0,
    isGenerator: false,
    line: step.module_line,
    waitsFor: null,
    names: step.ordered_globals || [],
    values: step.globals || {},
  };
  // Each call waits for the one it called, the next one in; Global waits for the outermost.
  // Only a call in progress needs the words; at the top level, Global plainly is what runs.
  let inner = null;
  for (const eachFrame of calls) {
    eachFrame.status = "running";
    if (!eachFrame.isRunning) {
      eachFrame.status = "waiting";
      eachFrame.waitsFor = inner;
    }
    inner = eachFrame;
  }
  if (inner !== null) {
    global.status = "waiting";
    global.waitsFor = inner;
  }
  return [...calls, ...finished, global];
}

/**
 * One frame: its name and what it is doing, then its variables as a table of names and values.
 *
 * Parameters:
 *     Mandatory:
 *         - frame (object): From listFrames.
 *         - drawing (object): The step being drawn (see drawStep).
 * Returns:
 *     HTMLElement: The frame.
 */
function drawFrame(frame, drawing) {
  let title = h("code", {}, frame.title);
  if (frame.key === "global") {
    title = h("span", {}, frame.title);
  }
  const head = h("h3", { class: "mem-frame-head" }, title);
  const status = drawStatus(frame, drawing.jumpToLine);
  if (status !== null) {
    head.append(status);
  }

  let frameClass = "mem-frame";
  if (frame.isRunning) {
    frameClass += " is-running";
  } else if (frame.status === "finished") {
    frameClass += " is-finished";
  }
  const section = h("section", { class: frameClass }, head);
  if (frame.status === "finished") {
    section.append(h("p", { class: "mem-frame-note" }, ...keptNote(frame, drawing.heap)));
  }

  const names = [...frame.names];
  if (Object.hasOwn(frame.values, "__return__") && !names.includes("__return__")) {
    names.push("__return__");
  }
  if (names.length === 0) {
    section.append(h("p", { class: "mem-none" }, "No variables yet"));
    return section;
  }

  let prevFrame;
  if (drawing.prevFrames !== null) {
    prevFrame = drawing.prevFrames.get(frame.key);
  }
  const table = h("div", { class: "mem-table" });
  for (const eachName of names) {
    table.append(drawVariable(eachName, frame, prevFrame, drawing));
  }
  section.append(table);
  return section;
}

/**
 * What a call is doing, in plain words: "running now"; for one that waits, the line it stopped
 * at and what it waits for; "finished" for one a closure keeps.
 *
 * Parameters:
 *     Mandatory:
 *         - frame (object): From listFrames.
 *         - jumpToLine (function): Moves the editor to a line, for the line a call stopped at.
 * Returns:
 *     HTMLElement | null: The status, or null for Global while nothing else runs.
 */
function drawStatus(frame, jumpToLine) {
  if (frame.status === "running") {
    return h("span", { class: "mem-frame-status is-running" }, "running now");
  }
  if (frame.status === "finished") {
    return h("span", { class: "mem-frame-status" }, "finished");
  }
  if (frame.status !== "waiting") {
    return null;
  }

  const status = h("span", { class: "mem-frame-status" }, "paused");
  if (frame.line) {
    status.append(" at ", h("button", {
      type: "button",
      class: "lc-line-link",
      title: `Show line ${frame.line} in the editor`,
      onclick: () => jumpToLine(frame.line),
    }, `line ${frame.line}`));
  }
  const inner = frame.waitsFor;
  if (inner === null) {
    return status;
  }

  // The same name twice is a call to itself: "the fact call above" says which one it waits for.
  if (inner.title === frame.title) {
    status.append(" until the ", h("code", {}, inner.title), " call above ");
  } else {
    status.append(" until ", h("code", {}, inner.title), " ");
  }
  // A generator hands a value back at each yield without finishing.
  let ending = "finishes";
  if (inner.isGenerator) {
    ending = "yields a value";
  }
  status.append(ending);
  return status;
}

/**
 * Why a finished call is still shown: a function made inside it can still use its variables.
 *
 * Parameters:
 *     Mandatory:
 *         - frame (object): A finished frame from listFrames.
 *         - heap (object): The step's heap; each function there names the call it was made in.
 * Returns:
 *     (string | HTMLElement)[]: The note's pieces: "q was made inside p, so it can still use
 *     these variables."
 */
function keptNote(frame, heap) {
  const makers = [];
  for (const eachRecord of Object.values(heap)) {
    if (eachRecord[0] !== "FUNCTION" || eachRecord[2] !== frame.id) {
      continue;
    }
    // The record names the function with its parameters, "q(a, b)"; the note needs only "q".
    const name = eachRecord[1].split("(")[0];
    if (!makers.includes(name)) {
      makers.push(name);
    }
  }

  const caller = h("code", {}, frame.title);
  if (makers.length === 0) {
    return ["A function made inside ", caller, " can still use these variables."];
  }
  const pieces = [];
  for (const [index, eachName] of makers.entries()) {
    if (index > 0 && index === makers.length - 1) {
      pieces.push(" and ");
    } else if (index > 0) {
      pieces.push(", ");
    }
    pieces.push(h("code", {}, eachName));
  }
  if (makers.length === 1) {
    pieces.push(" was made inside ", caller, ", so it can still use these variables.");
  } else {
    pieces.push(" were made inside ", caller, ", so they can still use these variables.");
  }
  return pieces;
}

/**
 * One variable: its name and its value, tinted with what it changed from when the line before
 * changed it.
 *
 * Parameters:
 *     Mandatory:
 *         - name (string): The variable's name; "__return__" is the value a call returns.
 *         - frame (object): The frame it belongs to.
 *         - prevFrame (object | undefined): The same frame in the step before, if it was there.
 *         - drawing (object): The step being drawn.
 * Returns:
 *     HTMLElement: The row (its children sit in the frame's grid).
 */
function drawVariable(name, frame, prevFrame, drawing) {
  const encoded = frame.values[name];
  let label = h("code", { class: "mem-key" }, name);
  // A call that just started has nothing but new variables: the tint says so without a note on
  // every row. The value a call gives back is named by its label, so it gets none either.
  let newWords = "new variable";
  if (prevFrame === undefined) {
    newWords = "";
  }
  if (name === "__return__") {
    let returnWord = "returns";
    if (frame.status === "finished") {
      returnWord = "returned";
    }
    label = h("span", { class: "mem-key is-return" }, returnWord);
    newWords = "";
  }
  const value = drawValue(encoded, drawing, { frame, path: name, depth: 0 });
  const valueBox = h("div", { class: "mem-value" }, value.element);
  const entry = h("div", { class: "mem-entry" }, label, valueBox);

  if (drawing.prevFrames !== null) {
    let change = { isNew: true };
    if (prevFrame !== undefined && Object.hasOwn(prevFrame.values, name)) {
      change = compareValues(prevFrame.values[name], encoded, drawing.prevHeap);
    }
    showChange(value.element, valueBox, change, newWords);
  }

  drawing.places.variables.set(`${frame.key}:${name}`, { entry, value: value.element, heapId: value.heapId });
  if (value.heapId !== null) {
    addPlace(drawing.places.holders, value.heapId, entry);
  }
  return entry;
}

/**
 * Draw one value: a chip for a number, string or the like, boxes for a list, a table for a dict
 * or an object, and a note for a function or class.
 *
 * Parameters:
 *     Mandatory:
 *         - encoded (any): The value as the tracer sent it.
 *         - drawing (object): The step being drawn.
 *         - place (object): { frame, path, depth }: the frame it is in, how to name it
 *           ("arr", "grid[0]", "node.next") and how deep in other containers it sits.
 * Returns:
 *     { element: HTMLElement, heapId: number | null }: The drawing, and the object it shows.
 */
function drawValue(encoded, drawing, place) {
  if (!isReference(encoded)) {
    return { element: drawPlain(encoded), heapId: null };
  }

  const heapId = encoded[1];
  const record = drawing.heap[heapId];
  if (record === undefined) {
    return { element: drawChip("…"), heapId: null };
  }
  if (!SHARED_KINDS.has(record[0])) {
    return { element: drawSimple(record), heapId: null };
  }

  const drawn = drawing.places.objects.get(heapId);
  if (drawn !== undefined) {
    const alias = drawAlias(record[0], drawn, place);
    addPlace(drawing.places.holders, heapId, alias);
    return { element: alias, heapId };
  }
  if (place.depth >= MAX_DEPTH) {
    return { element: drawChip(oneLine(encoded, drawing.heap)), heapId: null };
  }

  // Kept before its items are drawn, so an object that holds itself says so instead of looping.
  const object = { element: null, items: new Map(), path: place.path, frame: place.frame };
  drawing.places.objects.set(heapId, object);
  object.element = drawObject(record, heapId, drawing, place, object);
  return { element: object.element, heapId };
}

/**
 * A value that needs no heap record: a number, string, bool, None, or a note for an imported one.
 *
 * Parameters:
 *     Mandatory:
 *         - encoded (any): The value as the tracer sent it.
 * Returns:
 *     HTMLElement: A chip, or a note for a value from another module.
 */
function drawPlain(encoded) {
  if (Array.isArray(encoded) && encoded[0] === "IMPORTED_FAUX_PRIMITIVE") {
    return h("span", { class: "mem-note" }, String(encoded[1]));
  }
  return drawChip(pythonText(encoded));
}

/**
 * A value on the heap that is drawn on its own each time: a function, class, generator, module,
 * or a number the tracer put on the heap.
 *
 * Parameters:
 *     Mandatory:
 *         - record (any[]): Its heap record.
 * Returns:
 *     HTMLElement: A chip or a note.
 */
function drawSimple(record) {
  switch (record[0]) {
    case "HEAP_PRIMITIVE":
      return drawChip(pythonText(record[2]));
    case "FUNCTION":
      return h("span", { class: "mem-note" }, "function ", h("code", {}, record[1]));
    case "CLASS":
      return h("span", { class: "mem-note" }, "class ", h("code", {}, classTitle(record)));
    case "module":
      return h("span", { class: "mem-note" }, "module ", h("code", {}, record[1]));
    case "GENERATOR":
      return h("span", { class: "mem-note" }, record[1]);
    default:
      return drawChip(String(record[1]));
  }
}

/**
 * A container or object drawn in full: boxes for a list, tuple or set of plain values, and a
 * table of keys (or positions, or attributes) and values otherwise.
 *
 * Parameters:
 *     Mandatory:
 *         - record (any[]): Its heap record.
 *         - heapId (number): Its id, for what changed since the step before.
 *         - drawing (object): The step being drawn.
 *         - place (object): Where it sits (see drawValue).
 *         - object (object): Its entry in drawing.places.objects; its items are filled in here.
 * Returns:
 *     HTMLElement: The drawing.
 */
function drawObject(record, heapId, drawing, place, object) {
  const kind = record[0];
  const items = itemsOf(record, drawing.heap);
  if (items.entries.length === 0 && EMPTY_TEXTS.has(kind)) {
    return drawChip(EMPTY_TEXTS.get(kind));
  }
  // A set's items have no positions to show in a table, so it always gets boxes.
  const isRow = ITEM_LAYOUTS.get(kind).label === "index" && isFlat(items.entries, drawing.heap);
  if (kind === "SET" || isRow) {
    return drawCells(kind, items, heapId, drawing, object);
  }
  return drawTable(record, items, heapId, drawing, place, object);
}

/**
 * A list, tuple or set of plain values as a row of boxes, each with its position above it, as
 * the strip under a for line draws them.
 *
 * Parameters:
 *     Mandatory:
 *         - kind (string): "LIST", "TUPLE" or "SET".
 *         - items (object): From itemsOf.
 *         - heapId (number): The container's id.
 *         - drawing (object): The step being drawn.
 *         - object (object): The container's entry in drawing.places.objects.
 * Returns:
 *     HTMLElement: The strip; a tuple or set says which it is after the boxes.
 */
function drawCells(kind, items, heapId, drawing, object) {
  const cells = h("ol", { class: "lc-cells" });
  for (const eachItem of items.entries) {
    const cell = h("li", { class: "lc-cell" });
    // A set has no positions; its items only get an order to be drawn in.
    if (kind !== "SET") {
      cell.append(h("span", { class: "lc-cell-idx" }, eachItem.label));
    }
    cell.append(h("span", { class: "lc-cell-val", html: highlightPython(oneLine(eachItem.encoded, drawing.heap)) }));
    const change = itemChange(drawing, heapId, eachItem);
    if (change !== null) {
      cell.classList.add("is-changed");
      cell.title = changeText(change);
    }
    object.items.set(eachItem.key, [cell]);
    cells.append(cell);
  }
  if (items.isTruncated) {
    cells.append(h("li", { class: "lc-cell is-gap", "aria-hidden": "true" }, "…"));
  }

  const strip = h("div", { class: "mem-strip" }, cells);
  if (kind !== "LIST") {
    strip.append(h("span", { class: "mem-type" }, SHARED_KINDS.get(kind)));
  }
  return strip;
}

/**
 * A dict, an object, or a list that holds other containers, as a table: each key, attribute or
 * position, then its value drawn the same way a variable's is.
 *
 * Parameters:
 *     Mandatory:
 *         - record (any[]): The heap record.
 *         - items (object): From itemsOf.
 *         - heapId (number): Its id.
 *         - drawing (object): The step being drawn.
 *         - place (object): Where it sits (see drawValue).
 *         - object (object): Its entry in drawing.places.objects.
 * Returns:
 *     HTMLElement: The boxed table, titled with the class name for an object.
 */
function drawTable(record, items, heapId, drawing, place, object) {
  const layout = ITEM_LAYOUTS.get(record[0]);
  const table = h("div", { class: "mem-table is-boxed" });
  if (layout.label === "attr") {
    table.append(h("span", { class: "mem-table-title" }, h("code", {}, record[1]), " object"));
  } else if (record[0] !== "LIST") {
    table.append(h("span", { class: "mem-table-title" }, SHARED_KINDS.get(record[0])));
  }
  if (items.entries.length === 0) {
    table.append(h("p", { class: "mem-none" }, "No attributes"));
  }

  for (const eachItem of items.entries) {
    let label = h("code", { class: "mem-key", html: highlightPython(eachItem.label) });
    let path = `${place.path}[${eachItem.label}]`;
    if (layout.label === "index") {
      label = h("span", { class: "mem-key is-index" }, eachItem.label);
    } else if (layout.label === "attr") {
      label = h("code", { class: "mem-key" }, eachItem.label);
      path = `${place.path}.${eachItem.label}`;
    }

    const value = drawValue(eachItem.encoded, drawing, { frame: place.frame, path, depth: place.depth + 1 });
    const valueBox = h("div", { class: "mem-value" }, value.element);
    showChange(value.element, valueBox, itemChange(drawing, heapId, eachItem), NEW_ITEM_WORDS.get(layout.label));
    const entry = h("div", { class: "mem-entry" }, label, valueBox);
    object.items.set(eachItem.key, [value.element, entry]);
    table.append(entry);
  }
  if (items.isTruncated) {
    table.append(h("p", { class: "mem-none" }, "…"));
  }
  return table;
}

/**
 * The note in place of an object drawn elsewhere: "same list as arr".
 *
 * Parameters:
 *     Mandatory:
 *         - kind (string): The object's heap record kind.
 *         - drawn (object): Where it is drawn: { path, frame }.
 *         - place (object): Where the note goes.
 * Returns:
 *     HTMLElement: The note; it names the frame too when the object is drawn in another one.
 */
function drawAlias(kind, drawn, place) {
  let target = drawn.path;
  if (drawn.frame.key !== place.frame.key) {
    target += ` in ${drawn.frame.title}`;
  }
  const kindName = SHARED_KINDS.get(kind);
  return h("span", { class: "mem-alias", title: `The same ${kindName} as ${target}, not a copy.` },
    `same ${kindName} as `, h("code", {}, target));
}

/**
 * A value set like code in a small well, as the line card sets its values.
 *
 * Parameters:
 *     Mandatory:
 *         - text (string): The value as Python prints it.
 * Returns:
 *     HTMLElement: The chip.
 */
function drawChip(text) {
  return h("span", { class: "lc-val", html: highlightPython(text) });
}

/**
 * Light up a value the line before changed and say what it changed from, or that it is new.
 *
 * Parameters:
 *     Mandatory:
 *         - element (HTMLElement): The value's drawing.
 *         - valueBox (HTMLElement): Where the note goes, after the value.
 *         - change (object | null): From compareValues or itemChange; null when unchanged.
 *         - newWords (string): The note for a value that was not there, e.g. "new key"; empty
 *           for none.
 */
function showChange(element, valueBox, change, newWords) {
  if (change === null) {
    return;
  }
  element.classList.add("is-changed");
  if (change.isNew) {
    if (newWords) {
      valueBox.append(h("span", { class: "mem-change" }, newWords));
    }
    return;
  }
  valueBox.append(h("span", { class: "mem-change" }, "changed from ",
    h("code", { html: highlightPython(change.before) })));
}

/**
 * What changed about a value between two steps.
 *
 * Parameters:
 *     Mandatory:
 *         - before (any): The value in the step before, as the tracer sent it.
 *         - after (any): The value now.
 *         - prevHeap (object): The heap of the step before, to write the old value out.
 * Returns:
 *     object | null: { before } with the old value as Python prints it; null when it is the same
 *     value (an object that is the same one but changed inside shows that in its items).
 */
function compareValues(before, after, prevHeap) {
  if (JSON.stringify(before) === JSON.stringify(after)) {
    return null;
  }
  let text = oneLine(before, prevHeap);
  if (text.length > MAX_NOTE_CHARS) {
    text = `${text.slice(0, MAX_NOTE_CHARS - 1)}…`;
  }
  return { before: text };
}

/**
 * What changed about one item of a container since the step before.
 *
 * Parameters:
 *     Mandatory:
 *         - drawing (object): The step being drawn.
 *         - heapId (number): The container's id.
 *         - item (object): The item, from itemsOf.
 * Returns:
 *     object | null: { isNew } for an item that was not there, { before } for one that was
 *     different, null when unchanged or when there is nothing to compare with.
 */
function itemChange(drawing, heapId, item) {
  if (drawing.prevHeap === null) {
    return null;
  }
  const before = previousItems(drawing, heapId);
  if (before === null) {
    return null;
  }
  if (!before.has(item.key)) {
    return { isNew: true };
  }
  return compareValues(before.get(item.key), item.encoded, drawing.prevHeap);
}

/**
 * The items an object had in the step before, worked out once per object.
 *
 * Parameters:
 *     Mandatory:
 *         - drawing (object): The step being drawn.
 *         - heapId (number): The object's id; the tracer keeps an object's id from step to step.
 * Returns:
 *     Map | null: Item key -> its value then; null for an object that is new, or a set (its
 *     items have no places to compare).
 */
function previousItems(drawing, heapId) {
  if (drawing.prevItems.has(heapId)) {
    return drawing.prevItems.get(heapId);
  }

  let before = null;
  const record = drawing.prevHeap[heapId];
  if (record !== undefined && record[0] !== "SET" && record[0] === drawing.heap[heapId][0]) {
    before = new Map();
    for (const eachItem of itemsOf(record, drawing.prevHeap).entries) {
      before.set(eachItem.key, eachItem.encoded);
    }
  }
  drawing.prevItems.set(heapId, before);
  return before;
}

/**
 * A container's or object's items, each with a key to find it by and the label to show.
 *
 * Parameters:
 *     Mandatory:
 *         - record (any[]): A heap record of a SHARED_KINDS kind.
 *         - heap (object): The heap it belongs to, for keys that are tuples.
 * Returns:
 *     { entries: object[], isTruncated: boolean }: Each entry { key, label, encoded }: the key
 *     is the position, dict key or attribute as JSON (as line parts name them), the label as
 *     Python writes it. isTruncated says the tracer left items out.
 */
function itemsOf(record, heap) {
  const layout = ITEM_LAYOUTS.get(record[0]);
  const items = { entries: [], isTruncated: false };
  for (const [offset, eachItem] of record.slice(layout.start).entries()) {
    if (layout.label === "index") {
      if (eachItem === TRUNCATED_MARK) {
        items.isTruncated = true;
        continue;
      }
      items.entries.push({ key: String(offset), label: String(offset), encoded: eachItem });
      continue;
    }

    const [itemKey, itemValue] = eachItem;
    if (itemValue === TRUNCATED_MARK) {
      items.isTruncated = true;
      continue;
    }
    let label = String(itemKey);
    if (layout.label === "key") {
      label = oneLine(itemKey, heap);
    }
    items.entries.push({ key: JSON.stringify(itemKey), label, encoded: itemValue });
  }
  return items;
}

/**
 * Whether every item can sit in a box: none is a container or object of its own.
 *
 * Parameters:
 *     Mandatory:
 *         - entries (object[]): Items from itemsOf.
 *         - heap (object): The step's heap.
 * Returns:
 *     boolean: True when the items can be drawn as a row of boxes.
 */
function isFlat(entries, heap) {
  for (const eachItem of entries) {
    if (!isReference(eachItem.encoded)) {
      continue;
    }
    const record = heap[eachItem.encoded[1]];
    if (record !== undefined && SHARED_KINDS.has(record[0])) {
      return false;
    }
  }
  return true;
}

/**
 * A value on one line, as Python would print it, with long containers cut short.
 *
 * Parameters:
 *     Mandatory:
 *         - encoded (any): The value as the tracer sent it.
 *         - heap (object): The heap it belongs to.
 *     Optional:
 *         - depth (number): How deep in other one-line containers it is.
 *     Default:
 *         - depth: 0
 * Returns:
 *     string: e.g. "[3, 1, 2]", "{'a': 1}", "Node(next=None, val=2)".
 */
function oneLine(encoded, heap, depth = 0) {
  if (!isReference(encoded)) {
    return pythonText(encoded);
  }
  const record = heap[encoded[1]];
  if (record === undefined) {
    return "…";
  }

  switch (record[0]) {
    case "HEAP_PRIMITIVE":
      return pythonText(record[2]);
    case "INSTANCE_PPRINT":
      return String(record[2]);
    case "FUNCTION":
      return `function ${record[1]}`;
    case "CLASS":
      return `class ${classTitle(record)}`;
    case "module":
      return `module ${record[1]}`;
    default:
      break;
  }
  if (!ITEM_LAYOUTS.has(record[0])) {
    return String(record[1]);
  }

  const items = itemsOf(record, heap);
  if (items.entries.length === 0 && EMPTY_TEXTS.has(record[0])) {
    return EMPTY_TEXTS.get(record[0]);
  }
  const texts = [];
  if (depth >= MAX_INLINE_DEPTH) {
    texts.push("…");
  } else {
    for (const eachItem of items.entries.slice(0, MAX_INLINE_ITEMS)) {
      texts.push(inlineItem(record[0], eachItem, heap, depth));
    }
    if (items.entries.length > MAX_INLINE_ITEMS || items.isTruncated) {
      texts.push("…");
    }
  }

  const inside = texts.join(", ");
  switch (record[0]) {
    case "LIST":
      return `[${inside}]`;
    case "TUPLE":
      if (items.entries.length === 1) {
        return `(${inside},)`;
      }
      return `(${inside})`;
    case "SET":
    case "DICT":
      return `{${inside}}`;
    default:
      return `${record[1]}(${inside})`;
  }
}

/**
 * One item of a container written on one line.
 *
 * Parameters:
 *     Mandatory:
 *         - kind (string): The container's kind.
 *         - item (object): The item, from itemsOf.
 *         - heap (object): The heap it belongs to.
 *         - depth (number): How deep the container is.
 * Returns:
 *     string: "3" in a list, "'a': 1" in a dict, "val=2" in an object.
 */
function inlineItem(kind, item, heap, depth) {
  const text = oneLine(item.encoded, heap, depth + 1);
  const layout = ITEM_LAYOUTS.get(kind);
  if (layout.label === "key") {
    return `${item.label}: ${text}`;
  }
  if (layout.label === "attr") {
    return `${item.label}=${text}`;
  }
  return text;
}

/**
 * A class's name with the classes it is built on, as written in its class line.
 *
 * Parameters:
 *     Mandatory:
 *         - record (any[]): A CLASS heap record: ["CLASS", name, baseNames, ...].
 * Returns:
 *     string: e.g. "Dog(Animal)", or "Node" with no bases.
 */
function classTitle(record) {
  const bases = record[2] || [];
  if (bases.length === 0) {
    return record[1];
  }
  return `${record[1]}(${bases.join(", ")})`;
}

/**
 * A plain value as Python prints it.
 *
 * Parameters:
 *     Mandatory:
 *         - encoded (any): null, a bool, number or string, or a tagged ["SPECIAL_FLOAT", text].
 * Returns:
 *     string: e.g. "None", "True", "3.5", "'hi'", "inf".
 */
function pythonText(encoded) {
  if (encoded === null) {
    return "None";
  }
  if (encoded === true) {
    return "True";
  }
  if (encoded === false) {
    return "False";
  }
  if (typeof encoded === "string") {
    return pythonString(encoded);
  }
  if (Array.isArray(encoded)) {
    return SPECIAL_FLOATS.get(encoded[1]) || String(encoded[1]);
  }
  return String(encoded);
}

/**
 * A str written the way Python's repr() writes it: in single quotes unless it holds one and no
 * double quote, with backslashes and line breaks escaped.
 *
 * Parameters:
 *     Mandatory:
 *         - text (string): The string's characters.
 * Returns:
 *     string: e.g. "'hi'", "\"it's\"", "'a\\nb'".
 */
function pythonString(text) {
  let quote = "'";
  if (text.includes("'") && !text.includes("\"")) {
    quote = "\"";
  }

  let body = "";
  for (const eachChar of text) {
    if (STRING_ESCAPES.has(eachChar)) {
      body += STRING_ESCAPES.get(eachChar);
    } else if (eachChar === quote) {
      body += `\\${quote}`;
    } else {
      body += eachChar;
    }
  }
  return `${quote}${body}${quote}`;
}

/**
 * The words for a change, for a box too small to hold them (they go in its tooltip).
 *
 * Parameters:
 *     Mandatory:
 *         - change (object): { isNew } or { before }.
 * Returns:
 *     string: "new item" or "changed from 34".
 */
function changeText(change) {
  if (change.isNew) {
    return "new item";
  }
  return `changed from ${change.before}`;
}

/**
 * Whether a value is a pointer to a heap record.
 *
 * Parameters:
 *     Mandatory:
 *         - encoded (any): A value as the tracer sent it.
 * Returns:
 *     boolean: True for ["REF", id].
 */
function isReference(encoded) {
  return Array.isArray(encoded) && encoded[0] === "REF";
}

/**
 * Add an element to the list kept for a heap id.
 *
 * Parameters:
 *     Mandatory:
 *         - placesById (Map): Heap id -> elements.
 *         - heapId (number): The object's id.
 *         - element (HTMLElement): A row or note that shows the object.
 */
function addPlace(placesById, heapId, element) {
  if (!placesById.has(heapId)) {
    placesById.set(heapId, []);
  }
  placesById.get(heapId).push(element);
}

/**
 * What to light for one part of the line: the variable's row, then the item it reads, or its
 * whole value when it reads no single item. Every other place holding the same object lights
 * with it, so a list shared by two names shows as one.
 *
 * Parameters:
 *     Mandatory:
 *         - places (object): From drawStep.
 *         - part (object): A line part: { name, key } when read from a variable.
 * Returns:
 *     { elements: HTMLElement[], focus: HTMLElement | null }: What to light, and the box the
 *     value came from (null when the part reads no variable shown here).
 */
function findReads(places, part) {
  const found = { elements: [], focus: null };
  if (!part.name) {
    return found;
  }
  // Python looks a name up in the running call first, then in Global.
  let variable = places.variables.get(`${places.runningKey}:${part.name}`);
  if (variable === undefined) {
    variable = places.variables.get(`global:${part.name}`);
  }
  if (variable === undefined) {
    return found;
  }

  found.elements.push(variable.entry);
  found.focus = variable.value;
  if (variable.heapId === null) {
    found.elements.push(variable.value);
    return found;
  }

  const object = places.objects.get(variable.heapId);
  let item;
  if (object !== undefined && Object.hasOwn(part, "key")) {
    item = object.items.get(JSON.stringify(part.key));
  }
  if (item !== undefined) {
    found.focus = item[0];
    found.elements.push(...item);
  } else if (object !== undefined) {
    found.focus = object.element;
    found.elements.push(object.element);
  } else {
    found.elements.push(variable.value);
  }
  found.elements.push(...(places.holders.get(variable.heapId) || []));
  return found;
}

/**
 * Ripple out from the box a value came from, and bring it into view, as the card shows it.
 *
 * Parameters:
 *     Mandatory:
 *         - element (HTMLElement): The chip, box or table.
 */
function ripple(element) {
  element.scrollIntoView({ block: "nearest", inline: "nearest" });
  element.classList.remove("is-rippling");
  // Reading its size makes the browser drop the old ripple, so the class starts a new one.
  element.getBoundingClientRect();
  element.classList.add("is-rippling");
}

/**
 * Render the empty view: a small memory diagram, the next step, and the useful shortcuts.
 *
 * Parameters:
 *     Mandatory:
 *         - emptyState (object): { tabTitle, liveMode, customKeymap, onResumeLive }.
 * Returns:
 *     HTMLElement: The empty-state block.
 */
function renderEmptyState({ tabTitle = "1.py", liveMode = true, customKeymap = true, onResumeLive = null }) {
  let refreshKey = "Ctrl+Enter";
  if (customKeymap) {
    refreshKey = "Ctrl+R";
  }

  const fileChip = h("code", { class: "viz-empty-file" }, tabTitle);
  const actions = h("div", { class: "viz-empty-actions" });
  const keys = h("ul", { class: "viz-empty-keys", "aria-label": "Shortcuts" },
    h("li", {}, h("kbd", { class: "kbd" }, refreshKey), "Refresh preview"));
  if (customKeymap) {
    keys.append(h("li", {}, h("kbd", { class: "kbd" }, "Ctrl+`"), "Themes"));
  }

  let heading = "Live preview ready";
  let description = ["Type Python in ", fileChip, " — Live mode visualizes automatically."];
  if (liveMode) {
    actions.append(h("a", { class: "btn btn-tonal", href: "#/examples" }, "Browse examples"));
  } else {
    heading = "Live preview paused";
    description = ["Type Python in ", fileChip, " and press ", h("kbd", { class: "kbd" }, refreshKey), " to update the preview."];
    if (onResumeLive) {
      actions.append(h("button", { type: "button", class: "btn btn-tonal", onclick: onResumeLive }, "Resume live preview"));
    }
    actions.append(h("a", { class: "btn", href: "#/examples" }, "Browse examples"));
  }

  return h("div", { class: "viz-empty" },
    h("div", { html: EMPTY_ART_SVG }),
    h("h3", {}, heading),
    h("p", { class: "viz-empty-desc" }, description),
    actions,
    keys);
}
