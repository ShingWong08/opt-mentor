// A line worked out the way a teacher does it on the board: each row is the line again with
// one more layer of parts swapped for the values Python gets, innermost first, until only the
// result is left. Code that never ran (the right side of an `and` that is already False) is
// dimmed, x += y ends with x = old + y, then x = new, and a for line ends with the item it
// picked in place of its loop variables.
//   if arr[j] > arr[j + 1]:
//   if arr[2] > arr[2 + 1]:
//   if 22 > arr[3]:
//   if 22 > 25:
//   if False:

import { h, REDUCED_MOTION, EASE_OUT } from "../dom.js";
import { highlightPython } from "../lexer.js";

// The line as written stays alone this long, so the eye takes it in before it changes.
const HOLD_MS = 500;
// A new row fades in as a copy of the row above, settling down into its place...
const DROP_MS = 300;
// ...then its new parts shrink into their values, slowly enough to follow.
const FOLD_MS = 480;
// Even speed for a shape that moves within the card (no sudden start).
const EASE_IN_OUT = "cubic-bezier(0.65, 0, 0.35, 1)";
// From one row to the next: a short line gets time to read each row, a long one shares a
// budget. The gap never drops below one drop and fold, so a row is done before the next comes.
const MAX_ROW_GAP_MS = 1100;
const MIN_ROW_GAP_MS = 800;
const ROWS_BUDGET_MS = 3200;

/**
 * Highlighted code text.
 *
 * Parameters:
 *     Mandatory:
 *         - text (string): A piece of the line, or a value as Python prints it.
 * Returns:
 *     HTMLElement: A span with the editor's syntax colours.
 */
function codeText(text) {
  return h("span", { html: highlightPython(text) });
}

/**
 * Build the rows for a line: the line as written, then one row per layer of parts, then for
 * x += y the two rows that spell it out.
 *
 * Parameters:
 *     Mandatory:
 *         - lineText (string): The line as written; a statement over several lines comes as
 *           its lines joined with "\n".
 *         - parts (object[]): { start, end, text, kind } in evaluation order, plus an optional
 *           "fault" part around the failing expression and { start, end, skipped } for code
 *           that never ran; start and end count characters in lineText.
 *         - augmented (object | undefined): { target, operator, before, value, isLiteral,
 *           after } for an x += y line.
 *         - loop (object | undefined): A for line's { done, targetParts: [{ start, end,
 *           text, name }] }; a round that picked an item ends with a row where the item
 *           stands in place of the loop variables: for (0, 'apple') in ...
 * Returns:
 *     { element: HTMLElement, rows: HTMLElement[], slotsByRow: HTMLElement[][],
 *     partsByRow: object[][] }: The list of rows, the rows in order, and the slots each row
 *     folds with the parts they hold (none in the first row).
 */
export function buildWorkedRows(lineText, parts, augmented, loop) {
  const shown = dedentLines(lineText);
  const text = shown.text;
  const roots = buildTree(text, parts, shown.toShown);

  let deepest = -1;
  for (const eachRoot of roots) {
    deepest = Math.max(deepest, eachRoot.height);
  }

  // The item goes into the loop variables once what the loop goes through is worked out.
  if (loop && !loop.done && loop.targetParts && loop.targetParts.length > 0) {
    deepest += 1;
    for (const eachPart of loop.targetParts) {
      roots.push({ ...eachPart, start: shown.toShown(eachPart.start), end: shown.toShown(eachPart.end),
        kind: "target", children: [], height: deepest });
    }
    roots.sort(compareParts);
  }

  let rowsClass = "lc-rows";
  if (text.includes("\n")) {
    rowsClass += " is-multiline";
  }
  const worked = { element: h("ol", { class: rowsClass }), rows: [], slotsByRow: [], partsByRow: [] };
  // Stage -1 is the line as written; stage n swaps in the parts n layers deep.
  for (let stage = -1; stage <= deepest; stage += 1) {
    const row = { stage, isLast: stage === deepest, slots: [], parts: [] };
    addRow(worked, renderStretch(text, roots, 0, text.length, row), row.slots, row.parts);
  }

  if (augmented) {
    let operand = codeText(augmented.value);
    if (!augmented.isLiteral) {
      operand = valueChip(augmented.value, false, augmented.value);
    }
    // The target's old value is read from the variable, so it lights up below.
    addRow(worked, [codeText(`${augmented.target} = `),
      valueChip(augmented.before, true, `${augmented.target} was ${augmented.before}`),
      codeText(` ${augmented.operator} `), operand], [], [{ name: augmented.target }]);
    addRow(worked, [codeText(`${augmented.target} = `),
      valueChip(augmented.after, true, `${augmented.target} is now ${augmented.after}`)], [], []);
  }
  return worked;
}

/**
 * The line without its indentation, and each later line of a statement over several lines
 * without the same amount, so the lines keep their shape against the first.
 *
 * Parameters:
 *     Mandatory:
 *         - lineText (string): One line, or a statement's lines joined with "\n".
 * Returns:
 *     { text: string, toShown: function }: The text to show, and a function that turns a
 *     character index in lineText into one in text.
 */
function dedentLines(lineText) {
  const lines = lineText.split("\n");
  const lead = lines[0].length - lines[0].trimStart().length;
  const shownLines = [];
  // Per line: where it starts in lineText and in text, and how much indentation it lost.
  const places = [];
  let offset = 0;
  let shownOffset = 0;
  for (const eachLine of lines) {
    let cut = 0;
    while (cut < lead && cut < eachLine.length && (eachLine[cut] === " " || eachLine[cut] === "\t")) {
      cut += 1;
    }
    const shownLine = eachLine.slice(cut).trimEnd();
    places.push({ offset, shownOffset, cut, length: shownLine.length });
    shownLines.push(shownLine);
    offset += eachLine.length + 1;
    shownOffset += shownLine.length + 1;
  }

  const toShown = (index) => {
    let place = places[0];
    for (const eachPlace of places) {
      if (eachPlace.offset <= index) {
        place = eachPlace;
      }
    }
    const column = Math.min(Math.max(0, index - place.offset - place.cut), place.length);
    return place.shownOffset + column;
  };
  return { text: shownLines.join("\n"), toShown };
}

/**
 * Add a row to the rows being built.
 *
 * Parameters:
 *     Mandatory:
 *         - worked (object): { element, rows, slotsByRow, partsByRow } being built.
 *         - pieces (Node[]): The row's code text, values and slots.
 *         - slots (HTMLElement[]): The slots the row folds.
 *         - parts (object[]): The parts it works out, for the variables to light up.
 */
function addRow(worked, pieces, slots, parts) {
  const rowElement = h("li", { class: "lc-row" }, ...pieces);
  worked.element.append(rowElement);
  worked.rows.push(rowElement);
  worked.slotsByRow.push(slots);
  worked.partsByRow.push(parts);
}

/**
 * Nest the parts: an outer expression holds the parts inside it.
 *
 * Parameters:
 *     Mandatory:
 *         - text (string): The line without its indentation.
 *         - parts (object[]): The parts, with columns on the full line.
 *         - toShown (function): Turns a column on the full line into one in text.
 * Returns:
 *     object[]: The outermost parts, each { start, end, text, kind, children, height }.
 */
function buildTree(text, parts, toShown) {
  const nodes = [];
  for (const eachPart of parts) {
    const start = toShown(eachPart.start);
    const end = toShown(eachPart.end);
    if (end > text.length || start >= end) {
      continue;
    }
    nodes.push({ ...eachPart, start, end, children: [], height: 0 });
  }
  nodes.sort(compareParts);

  const roots = [];
  const enclosing = [];
  for (const eachNode of nodes) {
    while (enclosing.length > 0 && enclosing.at(-1).end <= eachNode.start) {
      enclosing.pop();
    }
    const parent = enclosing.at(-1);
    if (parent === undefined) {
      roots.push(eachNode);
    } else if (eachNode.end <= parent.end) {
      parent.children.push(eachNode);
    } else {
      // Crosses the edge of the part around it, which a Python expression never does.
      continue;
    }
    enclosing.push(eachNode);
  }

  for (const eachRoot of roots) {
    measureHeight(eachRoot);
  }
  return roots;
}

/**
 * Order parts by where they start, outer before inner. The failing part goes outside a value
 * part over the same text, so the error box wraps the value.
 *
 * Parameters:
 *     Mandatory:
 *         - first (object): A part.
 *         - second (object): Another part.
 * Returns:
 *     number: Negative when first comes first.
 */
function compareParts(first, second) {
  if (first.start !== second.start) {
    return first.start - second.start;
  }
  if (first.end !== second.end) {
    return second.end - first.end;
  }
  if (first.kind === "fault") {
    return -1;
  }
  if (second.kind === "fault") {
    return 1;
  }
  return 0;
}

/**
 * Which row swaps a part for its value: 0 when nothing inside it has a value, one more than its
 * deepest inner part otherwise. The failing part is a box and a skipped part a dimmed stretch,
 * not values, so they take no row.
 *
 * Parameters:
 *     Mandatory:
 *         - node (object): A part with its children; its height is set here.
 * Returns:
 *     number: The part's height.
 */
function measureHeight(node) {
  let deepest = -1;
  for (const eachChild of node.children) {
    deepest = Math.max(deepest, measureHeight(eachChild));
  }
  node.height = deepest + 1;
  if (node.kind === "fault" || node.skipped) {
    node.height = deepest;
  }
  return node.height;
}

/**
 * One stretch of a row: the code between the parts, and each part as this row shows it.
 *
 * Parameters:
 *     Mandatory:
 *         - text (string): The line without its indentation.
 *         - nodes (object[]): The parts in the stretch, in order.
 *         - from (number): Start of the stretch.
 *         - to (number): End of the stretch.
 *         - row (object): { stage, isLast, slots, parts } for the row being built.
 * Returns:
 *     Node[]: Code text, values and slots, in order.
 */
function renderStretch(text, nodes, from, to, row) {
  const pieces = [];
  let cursor = from;
  for (const eachNode of nodes) {
    if (eachNode.start > cursor) {
      pieces.push(codeText(text.slice(cursor, eachNode.start)));
    }
    pieces.push(renderPart(text, eachNode, row));
    cursor = eachNode.end;
  }
  if (cursor < to) {
    pieces.push(codeText(text.slice(cursor, to)));
  }
  return pieces;
}

/**
 * A part as one row shows it: its value when an earlier row worked it out, a slot that folds
 * into its value when this row does, and still code when a later row will. The failing part is
 * boxed in the last row only, once everything inside it is worked out; code that never ran is
 * dimmed in every row after the line as written.
 *
 * Parameters:
 *     Mandatory:
 *         - text (string): The line without its indentation.
 *         - node (object): The part.
 *         - row (object): { stage, isLast, slots, parts }; the slots this row folds, and their
 *           parts, are collected here.
 * Returns:
 *     HTMLElement: The part's piece of the row.
 */
function renderPart(text, node, row) {
  const source = text.slice(node.start, node.end);
  if (node.skipped) {
    if (row.stage < 0) {
      return codeText(source);
    }
    return h("span", { class: "lc-skip", title: `${source} didn't run` }, codeText(source));
  }

  const isFault = node.kind === "fault";
  if (!isFault && node.height < row.stage) {
    return valueChip(node.text, false, `${source} is ${node.text}`);
  }

  const inner = renderStretch(text, node.children, node.start, node.end, row);
  if (isFault && row.isLast) {
    return h("span", { class: "lc-fault" }, ...inner);
  }
  if (isFault || node.height > row.stage) {
    return h("span", {}, ...inner);
  }

  const slot = h("span", { class: "lc-slot" },
    h("span", { class: "lc-src" }, ...inner), valueChip(node.text, true, `${source} is ${node.text}`));
  row.slots.push(slot);
  row.parts.push(node);
  return slot;
}

/**
 * A value in place of the code it came from, set like code in a small well.
 *
 * Parameters:
 *     Mandatory:
 *         - valueText (string): The value as Python prints it.
 *         - isNew (boolean): This row works it out, so it is tinted for the eye to follow.
 *         - title (string): What the value stands for, e.g. "n % d is 1".
 * Returns:
 *     HTMLElement: The value.
 */
function valueChip(valueText, isNew, title) {
  let chipClass = "lc-val";
  if (isNew) {
    chipClass += " is-new";
  }
  return h("span", { class: chipClass, title }, codeText(valueText));
}

/**
 * Whether the rows should play as motion, or the card should just show them worked out.
 *
 * Parameters:
 *     Mandatory:
 *         - rows (HTMLElement[]): The line's rows.
 *         - wantsMotion (boolean): The user stepped onto this line or pressed Replay.
 * Returns:
 *     boolean: True when there is working to show and motion is allowed.
 */
export function shouldPlay(rows, wantsMotion) {
  return wantsMotion && rows.length > 1 && !REDUCED_MOTION.matches;
}

/**
 * Show the working: row by row as motion, or all of it at once.
 *
 * Parameters:
 *     Mandatory:
 *         - rows (HTMLElement[]): The rows, in order.
 *         - slotsByRow (HTMLElement[][]): The slots each row folds.
 *         - isPlaying (boolean): Play it as motion.
 *         - onFold (function): Called with a row's index as its values appear; for every row
 *           in order, at once, when the working is not played.
 *         - onSettled (function): Called once the last row has folded.
 * Returns:
 *     function: Stops the rows still to come.
 */
export function playRows(rows, slotsByRow, isPlaying, onFold, onSettled) {
  // Replay can come in the middle of a row.
  for (const eachRow of rows) {
    for (const eachMotion of eachRow.getAnimations({ subtree: true })) {
      eachMotion.cancel();
    }
  }

  for (const [index, eachRow] of rows.entries()) {
    // A row to come keeps its place, so nothing under the card moves while it plays.
    eachRow.classList.toggle("is-pending", isPlaying && index > 0);
    for (const eachSlot of slotsByRow[index]) {
      eachSlot.classList.toggle("is-folded", !isPlaying);
    }
  }
  if (!isPlaying) {
    for (let index = 1; index < rows.length; index += 1) {
      onFold(index);
    }
    onSettled();
    return () => {};
  }

  const workingRows = rows.length - 1;
  const gap = Math.min(MAX_ROW_GAP_MS, Math.max(MIN_ROW_GAP_MS, ROWS_BUDGET_MS / workingRows));
  const timers = [];
  for (let index = 1; index < rows.length; index += 1) {
    const startsAt = HOLD_MS + (index - 1) * gap;
    timers.push(setTimeout(() => dropRow(rows[index]), startsAt));
    timers.push(setTimeout(() => {
      foldRow(slotsByRow[index]);
      onFold(index);
    }, startsAt + DROP_MS));
  }
  timers.push(setTimeout(onSettled, HOLD_MS + (workingRows - 1) * gap + DROP_MS + FOLD_MS));

  return () => {
    for (const eachTimer of timers) {
      clearTimeout(eachTimer);
    }
  };
}

/**
 * Show a row, still a copy of the row above: it fades in while settling down a short way, so
 * its text never lies over the row above's.
 *
 * Parameters:
 *     Mandatory:
 *         - row (HTMLElement): The row to show.
 */
function dropRow(row) {
  row.classList.remove("is-pending");
  row.animate(
    [{ opacity: 0, transform: "translateY(-0.5em)" }, { opacity: 1, transform: "none" }],
    { duration: DROP_MS, easing: EASE_OUT },
  );
}

/**
 * Fold a row's slots together: each one's width goes from its code's to its value's, so the
 * rest of the row slides instead of jumping. The fade of the code and the value is in app.css.
 *
 * Parameters:
 *     Mandatory:
 *         - slots (HTMLElement[]): The row's slots.
 */
function foldRow(slots) {
  // All widths are read before and after one class change, so the row is laid out once each way.
  const fromWidths = [];
  for (const eachSlot of slots) {
    fromWidths.push(eachSlot.getBoundingClientRect().width);
  }
  for (const eachSlot of slots) {
    eachSlot.classList.add("is-folded", "is-folding");
  }
  const toWidths = [];
  for (const eachSlot of slots) {
    toWidths.push(eachSlot.getBoundingClientRect().width);
  }

  for (const [index, eachSlot] of slots.entries()) {
    const motion = eachSlot.animate(
      [{ width: `${fromWidths[index]}px` }, { width: `${toWidths[index]}px` }],
      { duration: FOLD_MS, easing: EASE_IN_OUT },
    );
    motion.onfinish = () => eachSlot.classList.remove("is-folding");
    motion.oncancel = () => eachSlot.classList.remove("is-folding");
  }
}
