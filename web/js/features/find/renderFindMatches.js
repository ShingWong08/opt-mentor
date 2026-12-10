// Highlights behind the code for the find matches in view.

import { createLineBlock, readBlockMetrics } from "../../editor/blockLayer.js";

/**
 * Draw the find matches in view, the selected one stronger. A match across lines gets one
 * block per line, plus one cell for each line break it takes in.
 *
 * Parameters:
 *     Mandatory:
 *         - editor (object): The editor state.
 */
export function renderFindMatches(editor) {
  const { findBar, findLayer } = editor;
  if (!findBar || findBar.mode === "") {
    findLayer.replaceChildren();
    return;
  }
  const found = findBar.refresh();
  if (found.starts.length === 0) {
    findLayer.replaceChildren();
    return;
  }

  const lines = editor.textarea.value.split("\n");
  const metrics = readBlockMetrics(editor);
  const frag = document.createDocumentFragment();
  // Matches and lines both run in text order, so one forward walk finds each match's line.
  let lineIndex = 0;
  let lineStart = 0;

  for (const [matchIndex, matchStart] of found.starts.entries()) {
    while (lineStart + lines[lineIndex].length < matchStart) {
      lineStart += lines[lineIndex].length + 1;
      lineIndex += 1;
    }
    if (lineIndex > metrics.lastVisibleLine) {
      break;
    }
    let className = "find-match";
    if (matchIndex === found.activeIndex) {
      className = "find-match is-active";
    }

    const matchEnd = matchStart + found.length;
    let segmentLine = lineIndex;
    let segmentLineStart = lineStart;
    let segmentStart = matchStart;
    while (segmentStart < matchEnd) {
      const lineText = lines[segmentLine];
      const lineEnd = segmentLineStart + lineText.length;
      if (segmentLine >= metrics.firstVisibleLine && segmentLine <= metrics.lastVisibleLine) {
        let breakWidth = 0;
        if (matchEnd > lineEnd) {
          breakWidth = metrics.charWidth;
        }
        const startIndex = segmentStart - segmentLineStart;
        const endIndex = Math.min(matchEnd, lineEnd) - segmentLineStart;
        frag.append(createLineBlock(editor, metrics, className, segmentLine, lineText, startIndex, endIndex, breakWidth));
      }
      segmentLine += 1;
      segmentLineStart = lineEnd + 1;
      segmentStart = segmentLineStart;
    }
  }

  findLayer.replaceChildren(frag);
}
