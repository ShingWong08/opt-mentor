// Curated Python Examples gallery: topic filters, code previews, and one action per card
// that opens the example in the live preview.

import { h, clear, icon } from "../dom.js";
import { highlightPython } from "../lexer.js";
import { CURATED_EXAMPLES, EXAMPLE_TOPICS } from "../examples.js";

/**
 * Render the Examples gallery page inside mainElement.
 *
 * Parameters:
 *     Mandatory:
 *         - mainElement (HTMLElement): Main content container.
 *     Optional:
 *         - initialTopic (string): Optional topic filter from URL query.
 *     Default:
 *         - initialTopic: "All"
 */
export function examplesPage(mainElement, initialTopic = "All") {
  let selectedTopic = "All";
  if (EXAMPLE_TOPICS.includes(initialTopic)) {
    selectedTopic = initialTopic;
  }

  const filterBar = h("div", { class: "filter-bar" });
  const pillsHost = h("div", { class: "filter-pills", role: "group", "aria-label": "Filter by topic" });
  const countLabel = h("span", { class: "muted small num" }, "");
  filterBar.append(pillsHost, countLabel);

  const grid = h("div", { class: "examples-grid" });

  const renderCards = () => {
    clear(pillsHost);
    for (const eachTopic of EXAMPLE_TOPICS) {
      pillsHost.append(
        h("button", {
          type: "button",
          class: "filter-pill",
          "aria-pressed": String(eachTopic === selectedTopic),
          onclick: () => {
            selectedTopic = eachTopic;
            renderCards();
          },
        }, eachTopic),
      );
    }

    clear(grid);
    const matching = [];
    for (const eachExample of CURATED_EXAMPLES) {
      if (selectedTopic === "All" || eachExample.topic === selectedTopic) {
        matching.push(eachExample);
      }
    }

    countLabel.textContent = `${matching.length} examples`;

    for (const eachExample of matching) {
      const previewLines = eachExample.code.trimEnd().split("\n").slice(0, 7).join("\n");
      const highlighted = highlightPython(previewLines, { padNewline: false, allowUnclosedStrings: false });

      const card = h("article", { class: "example-card" },
        h("div", { class: "example-head" },
          h("h2", {}, eachExample.name),
          h("span", { class: "example-topic" }, eachExample.topic)),
        h("p", { class: "example-desc" }, eachExample.description),
        h("pre", { class: "code-preview" }, h("code", { html: highlighted })),
        h("div", { class: "card-actions" },
          h("a", {
            class: "btn btn-tonal btn-sm",
            href: `#/?example=${encodeURIComponent(eachExample.id)}&run=1`,
          }, "Open live preview", icon("arrowRight", 16))));
      grid.append(card);
    }
  };

  const inner = h("div", { class: "main-inner" },
    h("div", { class: "page-header" },
      h("div", { class: "page-title" },
        h("h1", {}, "Python Examples"),
        h("p", { class: "page-lead" }, "Step through recursion, aliasing, linked structures, closures, and test assertions.")),
      h("div", { class: "header-actions" },
        h("a", { class: "btn", href: "#/" }, "Back to Studio"))),
    filterBar,
    grid);

  clear(mainElement).append(inner);
  renderCards();
}
