// What the card says besides the worked rows: the rounds of a comprehension or of all() and
// any(), what the line printed, which code never ran, and what a def, call or return did.

import { h } from "../dom.js";
import { highlightPython } from "../lexer.js";
import { withInlineCode } from "./errorDetails.js";

// Rounds shown at each end of a long table; the ones between wait behind a button.
const EDGE_ROUNDS = 3;
// What a falsy condition prints as, so a round it filtered out can be dimmed.
const FALSY_TEXTS = new Set(["False", "None", "0", "0.0", "''", "[]", "()", "{}", "set()"]);

/**
 * A value set like code in a small well, the same as on the worked rows.
 *
 * Parameters:
 *     Mandatory:
 *         - text (string): The value as Python prints it.
 * Returns:
 *     HTMLElement: The chip.
 */
function valueChip(text) {
  return h("span", { class: "lc-val", html: highlightPython(text) });
}

/**
 * A sentence of the card: plain words, `code`, value chips and links to lines.
 *
 * Parameters:
 *     Mandatory:
 *         - pieces ((string | object)[]): Text with `code` marks, { value } for a chip, or
 *           { line, text } for a link to that line.
 *     Optional:
 *         - jumpToLine (function | null): Moves the editor to a line; needed for links.
 *     Default:
 *         - jumpToLine: null
 * Returns:
 *     HTMLElement: The sentence, shown once the working above it has played.
 */
function sentence(pieces, jumpToLine = null) {
  const element = h("p", { class: "lc-caption lc-after" });
  for (const eachPiece of pieces) {
    if (typeof eachPiece === "string") {
      element.append(...withInlineCode(eachPiece));
    } else if (eachPiece.value !== undefined) {
      element.append(valueChip(eachPiece.value));
    } else {
      element.append(h("button", {
        type: "button",
        class: "lc-line-link",
        title: `Show line ${eachPiece.line} in the editor`,
        onclick: () => jumpToLine(eachPiece.line),
      }, eachPiece.text));
    }
  }
  return element;
}

/**
 * The rounds of each comprehension or generator the line ran, as tables: the item each loop
 * picked, what each condition gave, and the value each round made.
 *
 * Parameters:
 *     Mandatory:
 *         - tables (object[] | undefined): The step's "tables" from the tracer.
 *         - lineText (string): The line as written, to name each table.
 * Returns:
 *     HTMLElement | null: The tables, or null when the line has none.
 */
export function buildRoundTables(tables, lineText) {
  if (!tables || tables.length === 0) {
    return null;
  }

  const view = h("div", { class: "lc-rounds lc-after" });
  for (const eachTable of tables) {
    const element = buildRoundTable(eachTable, lineText.slice(eachTable.start, eachTable.end));
    view.append(element);
    let caption = consumerCaption(eachTable);
    if (!caption && element.querySelector("tr.is-dropped")) {
      caption = sentence(["Faded rounds are left out because their `if` gives `False`."]);
    }
    if (caption) {
      view.append(caption);
    }
  }
  return view;
}

/**
 * One table of rounds. A long one shows its first and last rounds, with a button between them
 * for the rest, so the start and the outcome are both in view.
 *
 * Parameters:
 *     Mandatory:
 *         - table (object): { start, end, columns, roles, rows, more, consumer, stop }.
 *         - source (string): The comprehension or generator as written, to name the table.
 * Returns:
 *     HTMLElement: The table.
 */
function buildRoundTable(table, source) {
  // The headings are code too, left plain so they read as labels above the values.
  const head = h("tr", {});
  for (const eachColumn of table.columns) {
    head.append(h("th", { scope: "col" }, eachColumn));
  }

  const body = h("tbody", {});
  const hiddenRows = [];
  const rowCount = table.rows.length;
  for (const [index, eachCells] of table.rows.entries()) {
    const row = buildRound(table, eachCells, index);
    const isMiddle = index >= EDGE_ROUNDS && index < rowCount - EDGE_ROUNDS;
    if (rowCount > EDGE_ROUNDS * 2 + 1 && isMiddle) {
      row.hidden = true;
      hiddenRows.push(row);
    }
    body.append(row);
  }

  if (hiddenRows.length > 0) {
    const gap = h("tr", { class: "lc-round-gap" });
    const button = h("button", {
      type: "button",
      class: "lc-more",
      onclick: () => {
        for (const eachRow of hiddenRows) {
          eachRow.hidden = false;
        }
        gap.remove();
      },
    }, `Show ${hiddenRows.length} more rounds`);
    gap.append(h("td", { colspan: String(table.columns.length) }, button));
    hiddenRows[0].before(gap);
  }
  if (table.more > 0) {
    body.append(h("tr", { class: "lc-round-gap" },
      h("td", { colspan: String(table.columns.length) }, `…and ${table.more} more, not shown`)));
  }

  return h("table", { class: "lc-table", "aria-label": `Rounds of ${source}` },
    h("thead", {}, head), body);
}

/**
 * One round of a table. A round a condition filtered out is dimmed; the round where all() or
 * any() made up its mind is ringed.
 *
 * Parameters:
 *     Mandatory:
 *         - table (object): The table the round belongs to.
 *         - cells ((string | null)[]): Its values; null for one never worked out.
 *         - index (number): Its place in the table.
 * Returns:
 *     HTMLElement: The table row.
 */
function buildRound(table, cells, index) {
  const row = h("tr", {});
  for (const [column, eachCell] of cells.entries()) {
    if (eachCell === null) {
      row.append(h("td", { class: "is-empty", "aria-label": "not worked out" }, "–"));
      continue;
    }
    if (table.roles[column] === "test" && FALSY_TEXTS.has(eachCell)) {
      row.classList.add("is-dropped");
    }
    row.append(h("td", { html: highlightPython(eachCell) }));
  }
  if (index === table.stop) {
    row.classList.add("is-stop");
  }
  return row;
}

/**
 * Say how all() or any() used the values in its table.
 *
 * Parameters:
 *     Mandatory:
 *         - table (object): A table with "consumer", and "stop" when it stopped early.
 * Returns:
 *     HTMLElement | null: The sentence, or null for a table no all() or any() reads.
 */
function consumerCaption(table) {
  const isStopped = table.stop !== undefined;
  if (table.consumer === "all" && isStopped) {
    return sentence(["`all()` stops at the first false value, so it gives ", { value: "False" }, "."]);
  }
  if (table.consumer === "all") {
    return sentence(["Every value is true, so `all()` gives ", { value: "True" }, "."]);
  }
  if (table.consumer === "any" && isStopped) {
    return sentence(["`any()` stops at the first true value, so it gives ", { value: "True" }, "."]);
  }
  if (table.consumer === "any") {
    return sentence(["No value is true, so `any()` gives ", { value: "False" }, "."]);
  }
  return null;
}

/**
 * What the line printed, the way the Output tab shows it.
 *
 * Parameters:
 *     Mandatory:
 *         - printed (string | undefined): The step's "printed" text.
 * Returns:
 *     HTMLElement | null: The output, or null when the line printed nothing.
 */
export function buildPrinted(printed) {
  if (!printed) {
    return null;
  }

  const text = printed.replace(/\n$/, "");
  if (text === "") {
    return sentence(["Prints an empty line."]);
  }
  return h("div", { class: "lc-printed lc-after" },
    h("span", { class: "lc-printed-label" }, "Prints"),
    h("pre", { class: "lc-printed-text" }, text));
}

/**
 * Say that the dimmed code never ran, when the line has any.
 *
 * Parameters:
 *     Mandatory:
 *         - parts (object[] | undefined): The step's parts.
 * Returns:
 *     HTMLElement | null: The sentence, or null when everything on the line ran.
 */
export function buildSkipCaption(parts) {
  for (const eachPart of parts || []) {
    if (eachPart.skipped) {
      return sentence(["Crossed-out code didn't run: Python already had the answer."]);
    }
  }
  return null;
}

/**
 * What a def line, a call or a return did, in one sentence.
 *
 * Parameters:
 *     Mandatory:
 *         - note (object | undefined): The step's "note" from the tracer.
 *         - jumpToLine (function): Moves the editor to a line.
 * Returns:
 *     HTMLElement | null: The sentence, or null when the step has no note.
 */
export function buildNote(note, jumpToLine) {
  if (!note) {
    return null;
  }

  const name = `\`${note.name}\``;
  switch (note.kind) {
    case "define":
      if (note.what === "class") {
        return sentence([`Defines the class ${name}.`], jumpToLine);
      }
      return sentence([`Defines ${name}. Its body runs only when it is called.`], jumpToLine);
    case "call":
      return sentence(callPieces(note), jumpToLine);
    case "resume":
      return sentence([`${name} carries on after its last \`yield\`.`], jumpToLine);
    case "classBody":
      return sentence([`Python runs the body of class ${name} to set up its methods.`], jumpToLine);
    case "classDone":
      return sentence([`The class ${name} is ready.`], jumpToLine);
    case "return":
    case "yield":
      return sentence(handBackPieces(note), jumpToLine);
    case "leave":
      return sentence([`${name} stops here because of the error.`], jumpToLine);
    case "end":
      return sentence(["The program has finished."], jumpToLine);
    default:
      return null;
  }
}

/**
 * The sentence for a call: which line called the function, and what each parameter got when
 * the def line above can't show it in place (a parameter on a line of its own).
 *
 * Parameters:
 *     Mandatory:
 *         - note (object): { name, arguments: [{ name, text, isPlaced }], fromLine }.
 * Returns:
 *     (string | object)[]: The sentence's pieces.
 */
function callPieces(note) {
  const pieces = [];
  if (note.fromLine) {
    pieces.push({ line: note.fromLine, text: `Line ${note.fromLine}` }, ` calls \`${note.name}\``);
  } else {
    pieces.push(`\`${note.name}\` starts`);
  }
  let joint = " with ";
  for (const eachArgument of note.arguments) {
    if (eachArgument.isPlaced) {
      continue;
    }
    pieces.push(`${joint}\`${eachArgument.name}\` = `, { value: eachArgument.text });
    joint = ", ";
  }
  pieces.push(".");
  return pieces;
}

/**
 * The sentence for a return or a yield: the value, and the line it goes back to.
 *
 * Parameters:
 *     Mandatory:
 *         - note (object): { kind, name, text, toLine }.
 * Returns:
 *     (string | object)[]: The sentence's pieces.
 */
function handBackPieces(note) {
  let verb = "returns";
  if (note.kind === "yield") {
    verb = "yields";
  }
  const pieces = [`\`${note.name}\` ${verb} `, { value: note.text }];
  if (note.toLine) {
    pieces.push(" to ", { line: note.toLine, text: `line ${note.toLine}` });
  }
  if (note.kind === "yield") {
    pieces.push(" and pauses here");
  }
  pieces.push(".");
  return pieces;
}

/**
 * Point ahead when the next steps run a function this line calls, since the line's values
 * above already show what it gives back.
 *
 * Parameters:
 *     Mandatory:
 *         - step (object): The step on the card.
 *         - nextStep (object | undefined): The step after it.
 * Returns:
 *     HTMLElement | null: The sentence, or null when the next step is not such a call.
 */
export function buildNextCallCaption(step, nextStep) {
  if (step.event !== "step_line" || !nextStep || nextStep.event !== "call") {
    return null;
  }
  const note = nextStep.note;
  if (!note || note.kind !== "call" || note.fromLine !== step.line) {
    return null;
  }
  return sentence([`Next, Python goes inside \`${note.name}\`.`]);
}
