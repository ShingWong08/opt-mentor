// The card in the Steps view: the line about to run, worked out row by row into the values
// Python gets. Under the rows: the rounds of a comprehension or of all() and any(), the item a
// for line picked, which way an if or while went, what the line printed, and what a def, call
// or return did. A failing line boxes the part that failed, then says why and what to try.

import { h, clear, icon } from "../dom.js";
import { createErrorDetails } from "./errorDetails.js";
import {
  buildNextCallCaption, buildNote, buildPrinted, buildRoundTables, buildSkipCaption,
} from "./lineNotes.js";
import { buildBranchCaption, buildLoopView } from "./loopStrip.js";
import { buildWorkedRows, playRows, shouldPlay } from "./workedRows.js";

// Error names for cards that have no Python exception behind them.
const ERROR_TITLES = { StepLimit: "Too many steps" };
// A Python name on its own: what a for loop goes through has to be one to be found in memory.
const NAME_PATTERN = /^[\p{L}_][\p{L}\p{N}_]*$/u;

/**
 * Create the card renderer.
 *
 * Parameters:
 *     Mandatory:
 *         - host (HTMLElement): The element the card lives in.
 *         - callbacks (object): { jumpToLine(line), showReads(parts, isLive), clearReads() }:
 *           jumpToLine moves the editor to a line; showReads is told which parts of the line
 *           get their values, row by row as they appear (isLive) or all at once, so the
 *           variables they come from can light up; clearReads comes before each playing.
 * Returns:
 *     { render(step, lineText, options), replay(), clear() }: render draws the card for a step,
 *     options.animate plays the working (pass it when the user steps, not when the trace
 *     refreshes while typing) and options.nextStep lets it point ahead into a call; replay
 *     plays the card shown again from its first row; clear empties the card.
 */
export function createLineCard(host, callbacks) {
  const details = createErrorDetails(callbacks);
  let stopRows = () => {};
  // Shows the working of the card on screen; null while the card is empty.
  let playCard = null;

  /**
   * Stop the working that is playing and empty the card.
   */
  function empty() {
    stopRows();
    playCard = null;
    clear(host);
  }

  /**
   * Play the working of the card on screen again from its first row, as its Replay button does.
   */
  function replay() {
    if (playCard) {
      playCard(true);
    }
  }

  /**
   * Draw the card for one step.
   *
   * Parameters:
   *     Mandatory:
   *         - step (object): The trace step, with its line, parts, loop, branch and error.
   *         - lineText (string | undefined): The source of the step's line.
   *         - options (object): { animate, nextStep }: animate plays the working row by row
   *           when true; nextStep is the step after this one, undefined at the last.
   */
  function render(step, lineText, options) {
    empty();
    if (!step.line || lineText === undefined) {
      return;
    }

    const error = step.error;
    const parts = [...(step.parts || [])];
    if (error && error.span) {
      parts.push({ start: error.span[0], end: error.span[1], text: error.type, kind: "fault" });
    }
    const worked = buildWorkedRows(lineText, parts, step.augmented, step.loop);

    let titleText = `Line ${step.line}`;
    let cardClass = "lc-card";
    if (error) {
      const name = ERROR_TITLES[error.type] || error.type;
      titleText = `${name} on line ${step.line}`;
      // An error an except clause catches is part of the plan, not a failure.
      if (step.caught) {
        cardClass += " is-caught";
      } else {
        cardClass += " is-error";
      }
    }
    const header = h("div", { class: "lc-head" }, h("span", { class: "lc-title" }, titleText));
    const card = h("div", { class: cardClass }, header, worked.element,
      buildRoundTables(step.tables, lineText),
      buildLoopView(step.loop),
      buildBranchCaption(step.branch),
      buildSkipCaption(step.parts),
      buildPrinted(step.printed),
      buildNote(step.note, callbacks.jumpToLine),
      buildNextCallCaption(step, options.nextStep));
    if (error) {
      card.append(details.render(step, error));
    }
    host.append(card);

    /**
     * Show the working: row by row when wanted and possible, otherwise all at once.
     *
     * Parameters:
     *     Mandatory:
     *         - wantsMotion (boolean): Whether the caller asks for the rows to play.
     */
    function play(wantsMotion) {
      stopRows();
      const isPlaying = shouldPlay(worked.rows, wantsMotion);
      card.classList.remove("is-settled");
      card.classList.toggle("is-playing", isPlaying);
      callbacks.clearReads();
      // The strip under a for line shows its item at once, so the item lights up at once too.
      callbacks.showReads(loopReads(step.loop), false);
      stopRows = playRows(worked.rows, worked.slotsByRow, isPlaying,
        (index) => callbacks.showReads(worked.partsByRow[index], isPlaying),
        () => card.classList.add("is-settled"));
    }

    if (worked.rows.length > 1) {
      header.append(h("button", {
        type: "button",
        class: "btn btn-sm btn-icon lc-replay",
        "aria-label": "Replay how this line is worked out",
        title: "Replay",
        onclick: replay,
      }, icon("refresh", 14)));
    }
    playCard = play;
    play(options.animate);
  }

  return { render, replay, clear: empty };
}

/**
 * The item a for line picks, as a read of the variable it goes through.
 *
 * Parameters:
 *     Mandatory:
 *         - loop (object | undefined): The step's "loop" record from the tracer.
 * Returns:
 *     object[]: [{ name, key }] with the item's position; [] when the loop has ended or goes
 *     through something other than a variable, such as range(n).
 */
function loopReads(loop) {
  if (!loop || loop.done || !NAME_PATTERN.test(loop.source)) {
    return [];
  }
  return [{ name: loop.source, key: loop.count - 1 }];
}
