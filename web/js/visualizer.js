// HTML + SVG Call Stack & Heap Memory Visualizer for OPTMentor traces.
// Renders Global + active/zombie stack frames, topological heap columns,
// changed-variable highlights, and smooth interactive SVG pointer arrows.

import { h, clear } from "./dom.js";

// The empty preview's picture: a frame row pointing at a list object, the same idea as the logo.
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

let portCounter = 0;

/**
 * Create a reusable Memory Visualizer mounted inside containerEl.
 *
 * Parameters:
 *     Mandatory:
 *         - containerEl (HTMLElement): Host container for the memory graph.
 * Returns:
 *     object: { renderStep(step, prevStep, options), refreshArrows(), destroy() }.
 *     renderStep's options.flashChanges lights up the values that changed since prevStep.
 */
export function createMemoryVisualizer(containerEl) {
  const canvas = h("div", { class: "viz-canvas", tabindex: "0", "aria-label": "Memory visualization" });
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("class", "viz-arrows");
  svg.setAttribute("aria-hidden", "true");

  const columns = h("div", { class: "viz-columns" });
  canvas.append(svg, columns);
  clear(containerEl).append(canvas);

  let resizeObserver = null;
  let pendingFrame = 0;
  let hotHeapId = null;

  const scheduleArrows = () => {
    if (canvas.closest(".studio-split.is-resizing")) {
      return;
    }
    if (pendingFrame) {
      cancelAnimationFrame(pendingFrame);
    }
    pendingFrame = requestAnimationFrame(() => {
      pendingFrame = 0;
      drawPointerArrows(canvas, svg, columns, hotHeapId);
    });
  };

  if (typeof ResizeObserver !== "undefined") {
    resizeObserver = new ResizeObserver(scheduleArrows);
    resizeObserver.observe(canvas);
    resizeObserver.observe(columns);
  }

  canvas.addEventListener("pointerover", (event) => {
    const port = event.target.closest("[data-ref-target]");
    const card = event.target.closest("[data-obj-id]");
    let nextId = null;
    if (port) {
      nextId = port.dataset.refTarget;
    } else if (card) {
      nextId = card.dataset.objId;
    }
    if (nextId !== hotHeapId) {
      hotHeapId = nextId;
      applyHotState(columns, svg, hotHeapId);
    }
  });

  canvas.addEventListener("pointerleave", () => {
    if (hotHeapId !== null) {
      hotHeapId = null;
      applyHotState(columns, svg, null);
    }
  });

  return {
    renderStep(step, prevStep = null, options = {}) {
      hotHeapId = null;
      canvas.classList.toggle("is-empty", !step);
      canvas.classList.toggle("is-stepping", options.flashChanges === true);
      renderStepContents(columns, step, prevStep, options);
      if (!step || options.showArrows === false) {
        clear(svg);
        svg.style.display = "none";
        svg.setAttribute("width", "0");
        svg.setAttribute("height", "0");
      } else {
        svg.style.display = "";
        scheduleArrows();
      }
    },
    refreshArrows() {
      scheduleArrows();
    },
    destroy() {
      if (pendingFrame) {
        cancelAnimationFrame(pendingFrame);
      }
      if (resizeObserver) {
        resizeObserver.disconnect();
      }
    },
  };
}

/**
 * Render frames and topological heap columns for a single trace step.
 *
 * Parameters:
 *     Mandatory:
 *         - columnsEl (HTMLElement): Container element holding frame and heap columns.
 *         - step (object | null): Current execution step snapshot, or null for empty state.
 *         - prevStep (object | null): Previous step snapshot used to highlight changed values.
 *         - options (object): Rendering flags ({ compactMode, emptyState }).
 */
function renderStepContents(columnsEl, step, prevStep, options) {
  clear(columnsEl);
  portCounter = 0;

  if (!step) {
    columnsEl.append(renderEmptyState(options.emptyState || {}));
    return;
  }

  const showInline = Boolean(options.compactMode);
  const framesCol = h("div", { class: "viz-col" }, h("div", { class: "viz-col-head" }, "Frames"));

  const prevGlobals = {};
  if (prevStep && prevStep.globals) {
    Object.assign(prevGlobals, prevStep.globals);
  }

  const globalFrame = renderFrameCard({
    title: "Global frame",
    isGlobal: true,
    badge: "",
    isActive: (!step.stack_to_render || step.stack_to_render.length === 0),
    isZombie: false,
    varNames: step.ordered_globals || [],
    varValues: step.globals || {},
    prevValues: prevGlobals,
    heap: step.heap || {},
    compactMode: showInline,
  });
  framesCol.append(globalFrame);

  const prevFramesById = new Map();
  if (prevStep && Array.isArray(prevStep.stack_to_render)) {
    for (const eachPrevFrame of prevStep.stack_to_render) {
      prevFramesById.set(eachPrevFrame.frame_id, eachPrevFrame.encoded_locals || {});
    }
  }

  const stackFrames = step.stack_to_render || [];
  for (const eachFrame of stackFrames) {
    let badge = "";
    if (eachFrame.is_zombie) {
      badge = "closure";
    }

    const prevLocals = prevFramesById.get(eachFrame.frame_id) || {};
    const frameCard = renderFrameCard({
      title: eachFrame.func_name,
      isGlobal: false,
      badge,
      isActive: Boolean(eachFrame.is_highlighted),
      isZombie: Boolean(eachFrame.is_zombie),
      varNames: eachFrame.ordered_varnames || [],
      varValues: eachFrame.encoded_locals || {},
      prevValues: prevLocals,
      heap: step.heap || {},
      compactMode: showInline,
    });
    // A call made by this step: app.css grows its frame in while the trace is being stepped.
    if (prevStep && !prevFramesById.has(eachFrame.frame_id)) {
      frameCard.classList.add("is-new");
    }
    framesCol.append(frameCard);
  }

  columnsEl.append(framesCol);

  if (showInline) {
    return;
  }

  const heap = step.heap || {};
  const levels = computeHeapLevels(step, heap);
  if (levels.length === 0) {
    return;
  }

  let prevHeap = null;
  if (prevStep && prevStep.heap) {
    prevHeap = prevStep.heap;
  }

  for (let colIndex = 0; colIndex < levels.length; colIndex += 1) {
    const idsInCol = levels[colIndex];
    let heading = "Objects";
    if (colIndex > 0) {
      heading = `Nested (${colIndex})`;
    }
    const colEl = h("div", { class: "viz-col" }, h("div", { class: "viz-col-head" }, heading));
    for (const eachId of idsInCol) {
      const record = heap[eachId];
      if (!record) {
        continue;
      }
      const heapCard = renderHeapCard(String(eachId), record);
      // An object this step created, such as a new list: it grows in like a new frame.
      if (prevHeap && !Object.hasOwn(prevHeap, eachId)) {
        heapCard.classList.add("is-new");
      }
      colEl.append(heapCard);
    }
    columnsEl.append(colEl);
  }
}

/**
 * Render the empty preview: a small memory diagram, the next step, and the useful shortcuts.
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

/**
 * Render one frame card: the global frame or a function call frame.
 *
 * Parameters:
 *     Mandatory:
 *         - frame (object): { title, isGlobal, badge, isActive, isZombie, varNames, varValues,
 *           prevValues, heap, compactMode }.
 * Returns:
 *     HTMLElement: The frame card.
 */
function renderFrameCard({ title, isGlobal, badge, isActive, isZombie, varNames, varValues, prevValues, heap, compactMode }) {
  let cardClass = "frame-card";
  if (isActive) {
    cardClass += " is-active";
  }
  if (isZombie) {
    cardClass += " is-zombie";
  }

  const titleNodes = [];
  if (isActive) {
    titleNodes.push(h("span", { class: "frame-active-dot", "aria-hidden": "true" }));
  }
  if (isGlobal) {
    titleNodes.push(h("span", {}, title));
  } else {
    titleNodes.push(h("code", {}, title));
  }

  let countText = `${varNames.length} variables`;
  if (varNames.length === 1) {
    countText = "1 variable";
  }
  const meta = h("span", { class: "frame-head-meta" });
  if (badge) {
    meta.append(h("span", { class: "frame-badge" }, badge));
  }
  if (varNames.length > 0) {
    meta.append(h("span", { class: "frame-count" }, countText));
  }

  const head = h("div", { class: "frame-head" }, h("span", { class: "frame-head-title" }, titleNodes), meta);

  const rows = h("div", { class: "frame-rows" });
  const namesToShow = [];
  for (const eachName of varNames) {
    namesToShow.push(eachName);
  }
  if (Object.prototype.hasOwnProperty.call(varValues, "__return__") && !namesToShow.includes("__return__")) {
    namesToShow.push("__return__");
  }

  if (namesToShow.length === 0) {
    rows.append(h("div", { class: "heap-empty" }, "No variables yet"));
  } else {
    for (const eachName of namesToShow) {
      const encodedVal = varValues[eachName];
      const prevVal = prevValues[eachName];
      const changed = !valuesEqual(encodedVal, prevVal);
      let rowClass = "var-row";
      if (changed) {
        rowClass += " is-changed";
      }
      if (eachName === "__return__") {
        rowClass += " var-return";
      }

      let displayLabel = eachName;
      if (eachName === "__return__") {
        displayLabel = "Return value";
      }

      rows.append(
        h("div", { class: rowClass },
          h("span", { class: "var-name" }, displayLabel),
          renderValueNode(encodedVal, heap, compactMode)),
      );
    }
  }

  let ariaCurrent = null;
  if (isActive) {
    ariaCurrent = "true";
  }
  return h("section", { class: cardClass, "aria-current": ariaCurrent }, head, rows);
}

/**
 * Render an encoded primitive or heap reference token.
 *
 * Parameters:
 *     Mandatory:
 *         - encoded (any): Encoded trace value or ['REF', id] tuple.
 *         - heap (object | null): Heap map from the current trace step.
 *         - compactMode (boolean): Render heap targets inline when true.
 * Returns:
 *     HTMLElement: Rendered value chip or reference port.
 */
function renderValueNode(encoded, heap, compactMode) {
  if (Array.isArray(encoded)) {
    const tag = encoded[0];
    if (tag === "REF") {
      const targetId = String(encoded[1]);
      if (compactMode && heap && heap[targetId]) {
        return h("span", { class: "var-val" }, formatCompactHeapValue(heap[targetId], heap, new Set([targetId])));
      }
      portCounter += 1;
      const portId = `port-${portCounter}`;
      return h("span", {
        class: "ref-port",
        "data-ref-from": portId,
        "data-ref-target": targetId,
        title: `Object #${targetId}`,
      }, h("span", { class: "ref-dot" }));
    }
    if (tag === "SPECIAL_FLOAT") {
      return h("span", { class: "var-val var-val-num" }, String(encoded[1]));
    }
    if (tag === "IMPORTED_FAUX_PRIMITIVE") {
      return h("span", { class: "var-val muted" }, String(encoded[1]));
    }
  }

  if (encoded === null) {
    return h("span", { class: "var-val var-val-kw" }, "None");
  }
  if (typeof encoded === "boolean") {
    if (encoded) {
      return h("span", { class: "var-val var-val-kw" }, "True");
    }
    return h("span", { class: "var-val var-val-kw" }, "False");
  }
  if (typeof encoded === "number") {
    return h("span", { class: "var-val var-val-num" }, String(encoded));
  }
  if (typeof encoded === "string") {
    return h("span", { class: "var-val var-val-str" }, JSON.stringify(encoded));
  }

  return h("span", { class: "var-val" }, String(encoded));
}

/**
 * Format a compact inline preview string when Compact Mode is enabled.
 *
 * Parameters:
 *     Mandatory:
 *         - record (Array): Encoded heap object record ([kind, ...]).
 *         - heap (object): Heap map from the current trace step.
 *         - seenIds (Set<string>): Cycle-detection set of visited heap IDs.
 * Returns:
 *     string: Inline preview representation.
 */
function formatCompactHeapValue(record, heap, seenIds) {
  if (!Array.isArray(record) || record.length === 0) {
    return "?";
  }
  const kind = record[0];
  if (kind === "LIST" || kind === "TUPLE" || kind === "SET") {
    const items = [];
    for (let index = 1; index < record.length; index += 1) {
      if (index > 8) {
        items.push("...");
        break;
      }
      items.push(formatCompactToken(record[index], heap, seenIds));
    }
    if (kind === "LIST") {
      return `[${items.join(", ")}]`;
    }
    if (kind === "TUPLE") {
      if (items.length === 1) {
        return `(${items[0]},)`;
      }
      return `(${items.join(", ")})`;
    }
    if (items.length === 0) {
      return "set()";
    }
    return `{${items.join(", ")}}`;
  }
  if (kind === "DICT") {
    const pairs = [];
    for (let index = 1; index < record.length; index += 1) {
      if (index > 6) {
        pairs.push("...");
        break;
      }
      const pair = record[index];
      pairs.push(`${formatCompactToken(pair[0], heap, seenIds)}: ${formatCompactToken(pair[1], heap, seenIds)}`);
    }
    return `{${pairs.join(", ")}}`;
  }
  if (kind === "FUNCTION") {
    return `fn ${record[1]}`;
  }
  if (kind === "INSTANCE_PPRINT") {
    return String(record[2]);
  }
  if (kind === "INSTANCE") {
    return `${record[1]}()`;
  }
  if (kind === "CLASS") {
    return `class ${record[1]}`;
  }
  if (kind === "HEAP_PRIMITIVE") {
    return formatCompactToken(record[2], heap, seenIds);
  }
  return String(record[1] || kind);
}

/**
 * Format one encoded value token for inline compact display.
 *
 * Parameters:
 *     Mandatory:
 *         - token (any): Encoded value token or reference tuple.
 *         - heap (object): Heap map from the current trace step.
 *         - seenIds (Set<string>): Cycle-detection set of visited heap IDs.
 * Returns:
 *     string: Formatted inline string.
 */
function formatCompactToken(token, heap, seenIds) {
  if (Array.isArray(token)) {
    if (token[0] === "REF") {
      const targetId = String(token[1]);
      if (seenIds.has(targetId)) {
        return `<ref #${targetId}>`;
      }
      if (heap[targetId]) {
        const nextSeen = new Set(seenIds);
        nextSeen.add(targetId);
        return formatCompactHeapValue(heap[targetId], heap, nextSeen);
      }
      return `#${targetId}`;
    }
    if (token[0] === "SPECIAL_FLOAT" || token[0] === "IMPORTED_FAUX_PRIMITIVE") {
      return String(token[1]);
    }
  }
  if (token === null) {
    return "None";
  }
  if (token === true) {
    return "True";
  }
  if (token === false) {
    return "False";
  }
  if (typeof token === "string") {
    return JSON.stringify(token);
  }
  return String(token);
}

/**
 * Render one heap object card (LIST, TUPLE, SET, DICT, INSTANCE, CLASS, FUNCTION, GENERATOR, etc.).
 *
 * Parameters:
 *     Mandatory:
 *         - objId (string): Heap object identifier.
 *         - record (Array): Encoded heap object record.
 * Returns:
 *     HTMLElement: Rendered heap object card element.
 */
function renderHeapCard(objId, record) {
  const kind = record[0];
  let titleText = String(kind);
  if (kind === "LIST") {
    titleText = "list";
  } else if (kind === "TUPLE") {
    titleText = "tuple";
  } else if (kind === "SET") {
    titleText = "set";
  } else if (kind === "DICT") {
    titleText = "dict";
  } else if (kind === "FUNCTION") {
    titleText = "function";
  } else if (kind === "CLASS") {
    titleText = `class ${record[1]}`;
    if (Array.isArray(record[2]) && record[2].length > 0) {
      titleText += `(${record[2].join(", ")})`;
    }
  } else if (kind === "INSTANCE" || kind === "INSTANCE_PPRINT") {
    titleText = `${record[1]} instance`;
  } else if (kind === "GENERATOR") {
    titleText = "generator";
  } else if (kind === "HEAP_PRIMITIVE") {
    titleText = String(record[1]);
  }

  const card = h("article", { class: "heap-card", "data-obj-id": objId },
    h("div", { class: "heap-head" },
      h("span", {}, titleText),
      h("span", { class: "num" }, `#${objId}`)));

  if (kind === "LIST" || kind === "TUPLE" || kind === "SET") {
    if (record.length <= 1) {
      card.append(h("div", { class: "heap-empty" }, "empty"));
      return card;
    }
    const seq = h("div", { class: "heap-seq" });
    for (let index = 1; index < record.length; index += 1) {
      const cell = h("div", { class: "heap-cell" });
      if (kind !== "SET") {
        cell.append(h("span", { class: "heap-idx num" }, String(index - 1)));
      }
      cell.append(renderValueNode(record[index], null, false));
      seq.append(cell);
    }
    card.append(seq);
    return card;
  }

  if (kind === "DICT") {
    if (record.length <= 1) {
      card.append(h("div", { class: "heap-empty" }, "empty"));
      return card;
    }
    const kv = h("div", { class: "heap-kv" });
    for (let index = 1; index < record.length; index += 1) {
      const pair = record[index];
      kv.append(
        h("div", { class: "heap-kv-row" },
          h("span", { class: "heap-key" }, renderValueNode(pair[0], null, false)),
          h("span", { class: "heap-val" }, renderValueNode(pair[1], null, false))),
      );
    }
    card.append(kv);
    return card;
  }

  if (kind === "FUNCTION") {
    card.append(h("div", { class: "heap-fn-body" }, String(record[1])));
    if (Array.isArray(record[3]) && record[3].length > 0) {
      const kv = h("div", { class: "heap-kv" });
      for (const eachDefault of record[3]) {
        kv.append(
          h("div", { class: "heap-kv-row" },
            h("span", { class: "heap-key" }, `${eachDefault[0]}=`),
            h("span", { class: "heap-val" }, renderValueNode(eachDefault[1], null, false))),
        );
      }
      card.append(kv);
    }
    return card;
  }

  if (kind === "INSTANCE" || kind === "INSTANCE_PPRINT" || kind === "CLASS") {
    let startIndex = 2;
    if (kind === "INSTANCE_PPRINT") {
      card.append(h("div", { class: "heap-pprint" }, String(record[2])));
      startIndex = 3;
    } else if (kind === "CLASS") {
      startIndex = 3;
    }
    if (record.length <= startIndex) {
      if (kind !== "INSTANCE_PPRINT") {
        card.append(h("div", { class: "heap-empty" }, "no attributes"));
      }
      return card;
    }
    const kv = h("div", { class: "heap-kv" });
    for (let index = startIndex; index < record.length; index += 1) {
      const pair = record[index];
      kv.append(
        h("div", { class: "heap-kv-row" },
          h("span", { class: "heap-key" }, formatAttrKey(pair[0])),
          h("span", { class: "heap-val" }, renderValueNode(pair[1], null, false))),
      );
    }
    card.append(kv);
    return card;
  }

  if (kind === "HEAP_PRIMITIVE") {
    card.append(h("div", { class: "heap-pprint" }, renderValueNode(record[2], null, false)));
    return card;
  }

  card.append(h("div", { class: "heap-pprint" }, String(record[1] || "")));
  return card;
}

/**
 * Format an encoded attribute key cleanly without extra quotes when it is a string.
 *
 * Parameters:
 *     Mandatory:
 *         - token (any): Encoded dictionary or attribute key token.
 * Returns:
 *     string: Clean display label for the attribute key.
 */
function formatAttrKey(token) {
  if (typeof token === "string") {
    return token;
  }
  return String(token);
}

/**
 * Assign heap object IDs to breadth-first columns starting from Global and Stack frames.
 *
 * Parameters:
 *     Mandatory:
 *         - step (object): Trace step snapshot.
 *         - heap (object): Heap object mapping keyed by string ID.
 * Returns:
 *     Array<Array<string>>: Ordered breadth-first heap ID columns.
 */
function computeHeapLevels(step, heap) {
  const visited = new Set();
  const levels = [];
  let frontier = [];

  const collectRefsFromValue = (val, targetList) => {
    if (Array.isArray(val) && val[0] === "REF") {
      const refId = String(val[1]);
      if (heap[refId] && !visited.has(refId)) {
        visited.add(refId);
        targetList.push(refId);
      }
    }
  };

  for (const eachName of (step.ordered_globals || [])) {
    collectRefsFromValue((step.globals || {})[eachName], frontier);
  }
  for (const eachFrame of (step.stack_to_render || [])) {
    const locals = eachFrame.encoded_locals || {};
    for (const eachVar of (eachFrame.ordered_varnames || [])) {
      collectRefsFromValue(locals[eachVar], frontier);
    }
    if (Object.prototype.hasOwnProperty.call(locals, "__return__")) {
      collectRefsFromValue(locals.__return__, frontier);
    }
  }

  while (frontier.length > 0) {
    levels.push(frontier);
    const nextFrontier = [];
    for (const eachId of frontier) {
      const record = heap[eachId];
      if (!record) {
        continue;
      }
      collectChildRefs(record, nextFrontier, heap, visited);
    }
    frontier = nextFrontier;
  }

  const orphans = [];
  for (const eachId of Object.keys(heap)) {
    if (!visited.has(eachId)) {
      visited.add(eachId);
      orphans.push(eachId);
    }
  }
  if (orphans.length > 0) {
    if (levels.length === 0) {
      levels.push(orphans);
    } else {
      levels[0].push(...orphans);
    }
  }

  return levels;
}

/**
 * Collect child object IDs referenced inside a heap record.
 *
 * Parameters:
 *     Mandatory:
 *         - record (Array): Source heap object record.
 *         - targetList (Array<string>): Destination list for newly discovered IDs.
 *         - heap (object): Heap object mapping keyed by string ID.
 *         - visited (Set<string>): Already-queued heap object IDs.
 */
function collectChildRefs(record, targetList, heap, visited) {
  const pushIfRef = (val) => {
    if (Array.isArray(val) && val[0] === "REF") {
      const refId = String(val[1]);
      if (heap[refId] && !visited.has(refId)) {
        visited.add(refId);
        targetList.push(refId);
      }
    }
  };

  const kind = record[0];
  if (kind === "LIST" || kind === "TUPLE" || kind === "SET") {
    for (let index = 1; index < record.length; index += 1) {
      pushIfRef(record[index]);
    }
    return;
  }
  if (kind === "DICT") {
    for (let index = 1; index < record.length; index += 1) {
      pushIfRef(record[index][0]);
      pushIfRef(record[index][1]);
    }
    return;
  }
  if (kind === "FUNCTION") {
    if (Array.isArray(record[3])) {
      for (const eachPair of record[3]) {
        pushIfRef(eachPair[1]);
      }
    }
    return;
  }
  if (kind === "INSTANCE" || kind === "INSTANCE_PPRINT" || kind === "CLASS") {
    let startIndex = 2;
    if (kind === "INSTANCE_PPRINT" || kind === "CLASS") {
      startIndex = 3;
    }
    for (let index = startIndex; index < record.length; index += 1) {
      pushIfRef(record[index][0]);
      pushIfRef(record[index][1]);
    }
  }
}

/**
 * Draw crisp SVG cubic Bezier arrows from every reference port to its target heap card.
 *
 * Parameters:
 *     Mandatory:
 *         - canvas (HTMLElement): Outer scrollable visualizer canvas.
 *         - svg (SVGElement): Overlay SVG arrow layer.
 *         - columnsEl (HTMLElement): Container holding frame and heap columns.
 *         - hotHeapId (string | null): Currently highlighted target heap object ID.
 */
function drawPointerArrows(canvas, svg, columnsEl, hotHeapId) {
  while (svg.firstChild) {
    svg.firstChild.remove();
  }
  if (canvas.classList.contains("is-empty")) {
    return;
  }

  // Sized from the diagram, never from the canvas: a layer as big as the canvas adds scrollbars,
  // they shrink the canvas, the layer shrinks, they go, and the Frames pane flickers for ever.
  // The diagram ends inside the canvas padding, so this layer can never make a scrollbar.
  const width = columnsEl.offsetLeft + columnsEl.offsetWidth;
  const height = columnsEl.offsetTop + columnsEl.offsetHeight;
  svg.setAttribute("width", String(width));
  svg.setAttribute("height", String(height));
  svg.setAttribute("viewBox", `0 0 ${width} ${height}`);

  const defs = document.createElementNS("http://www.w3.org/2000/svg", "defs");
  defs.append(createMarker("opt-arrow", "var(--accent-line)"));
  defs.append(createMarker("opt-arrow-hot", "var(--yellow-edge)"));
  svg.append(defs);

  const canvasRect = canvas.getBoundingClientRect();
  const scrollX = canvas.scrollLeft;
  const scrollY = canvas.scrollTop;

  const cardsById = new Map();
  for (const eachCard of columnsEl.querySelectorAll("[data-obj-id]")) {
    cardsById.set(eachCard.dataset.objId, eachCard);
  }

  for (const eachPort of columnsEl.querySelectorAll("[data-ref-target]")) {
    const targetId = eachPort.dataset.refTarget;
    const targetCard = cardsById.get(targetId);
    if (!targetCard) {
      continue;
    }

    const portRect = eachPort.getBoundingClientRect();
    const cardRect = targetCard.getBoundingClientRect();
    const startX = portRect.left + portRect.width / 2 - canvasRect.left + scrollX;
    const startY = portRect.top + portRect.height / 2 - canvasRect.top + scrollY;

    let endX = cardRect.left - canvasRect.left + scrollX - 2;
    let endY = Math.min(
      cardRect.bottom - 10,
      Math.max(cardRect.top + 14, portRect.top + portRect.height / 2),
    ) - canvasRect.top + scrollY;

    let pathD = "";
    const ownerCard = eachPort.closest("[data-obj-id]");
    if (ownerCard && ownerCard.dataset.objId === targetId) {
      endX = cardRect.right - canvasRect.left + scrollX - 10;
      endY = cardRect.top - canvasRect.top + scrollY - 2;
      pathD = `M ${startX} ${startY} C ${startX + 44} ${startY + 26}, ${endX + 36} ${endY - 34}, ${endX} ${endY}`;
    } else if (endX >= startX + 12) {
      const dx = Math.max(24, (endX - startX) * 0.48);
      pathD = `M ${startX} ${startY} C ${startX + dx} ${startY}, ${endX - dx} ${endY}, ${endX} ${endY}`;
    } else {
      endX = cardRect.right - canvasRect.left + scrollX + 2;
      const loopOffset = 34;
      pathD = `M ${startX} ${startY} C ${startX + loopOffset} ${startY - 24}, ${endX + loopOffset} ${endY - 24}, ${endX} ${endY}`;
    }

    const pathEl = document.createElementNS("http://www.w3.org/2000/svg", "path");
    pathEl.setAttribute("d", pathD);
    pathEl.setAttribute("class", "viz-arrow-path");
    pathEl.dataset.targetId = targetId;
    pathEl.setAttribute("marker-end", "url(#opt-arrow)");
    svg.append(pathEl);
  }

  applyHotState(columnsEl, svg, hotHeapId);
}

/**
 * Create an SVG arrowhead marker definition.
 *
 * Parameters:
 *     Mandatory:
 *         - markerId (string): Unique SVG marker element ID.
 *         - fillColor (string): CSS color or variable for the arrowhead polygon.
 * Returns:
 *     SVGMarkerElement: Configured SVG marker element.
 */
function createMarker(markerId, fillColor) {
  const marker = document.createElementNS("http://www.w3.org/2000/svg", "marker");
  marker.setAttribute("id", markerId);
  marker.setAttribute("viewBox", "0 0 10 10");
  marker.setAttribute("refX", "8");
  marker.setAttribute("refY", "5");
  marker.setAttribute("markerWidth", "6");
  marker.setAttribute("markerHeight", "6");
  marker.setAttribute("orient", "auto-start-reverse");

  const poly = document.createElementNS("http://www.w3.org/2000/svg", "path");
  poly.setAttribute("d", "M 1 1.5 L 8.5 5 L 1 8.5 z");
  poly.setAttribute("fill", fillColor);
  marker.append(poly);
  return marker;
}

/**
 * Highlight connected heap card and arrows when hovering/focusing a reference.
 *
 * Parameters:
 *     Mandatory:
 *         - columnsEl (HTMLElement): Container holding frame and heap columns.
 *         - svg (SVGElement): Overlay SVG arrow layer.
 *         - hotHeapId (string | null): Target heap object ID, or null to clear highlight.
 */
function applyHotState(columnsEl, svg, hotHeapId) {
  for (const eachCard of columnsEl.querySelectorAll("[data-obj-id]")) {
    eachCard.classList.toggle("is-hot", hotHeapId !== null && eachCard.dataset.objId === hotHeapId);
  }
  for (const eachPath of svg.querySelectorAll(".viz-arrow-path")) {
    if (hotHeapId === null) {
      eachPath.classList.remove("is-hot", "is-dim");
      eachPath.setAttribute("marker-end", "url(#opt-arrow)");
    } else if (eachPath.dataset.targetId === hotHeapId) {
      eachPath.classList.add("is-hot");
      eachPath.classList.remove("is-dim");
      eachPath.setAttribute("marker-end", "url(#opt-arrow-hot)");
    } else {
      eachPath.classList.remove("is-hot");
      eachPath.classList.add("is-dim");
      eachPath.setAttribute("marker-end", "url(#opt-arrow)");
    }
  }
}

/**
 * Deeply compare two encoded trace values to detect variable changes between steps.
 *
 * Parameters:
 *     Mandatory:
 *         - firstVal (any): Value from the current trace step.
 *         - secondVal (any): Value from the previous trace step.
 * Returns:
 *     boolean: True when the serialized trace values are identical.
 */
function valuesEqual(firstVal, secondVal) {
  if (firstVal === secondVal) {
    return true;
  }
  if (firstVal === undefined || secondVal === undefined) {
    return false;
  }
  return JSON.stringify(firstVal) === JSON.stringify(secondVal);
}
