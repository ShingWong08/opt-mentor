// Saved Python scripts Library page: search, open, import .py, export .py, or delete.

import { h, clear, icon, toast, modal, downloadText, fmtRelativeTime } from "../dom.js";
import { listSnippets, saveSnippet, deleteSnippet, getEngineStatus } from "../engine.js";

/**
 * Render the Saved Scripts Library page inside mainElement.
 *
 * Parameters:
 *     Mandatory:
 *         - mainElement (HTMLElement): Main content container.
 */
export async function libraryPage(mainElement) {
  let snippets = [];
  let query = "";

  const searchInput = h("input", {
    type: "search",
    placeholder: "Search saved scripts...",
    "aria-label": "Search saved scripts",
    style: { maxWidth: "320px" },
    oninput: () => {
      query = searchInput.value.trim().toLowerCase();
      renderList();
    },
  });

  const fileInput = h("input", {
    type: "file",
    accept: ".py,text/x-python,text/plain",
    hidden: true,
    onchange: async () => {
      const file = fileInput.files && fileInput.files[0];
      if (!file) {
        return;
      }
      try {
        const text = await file.text();
        await saveSnippet({
          title: file.name || "imported.py",
          code: text,
          rawInputs: [],
          testCases: [],
        });
        toast(`Imported ${file.name}`);
        await reloadSnippets();
      } catch (error) {
        toast(error.message, { isError: true });
      } finally {
        fileInput.value = "";
      }
    },
  });

  const listHost = h("div", { class: "library-list" });
  const countLabel = h("span", { class: "muted small num" }, "");

  const status = getEngineStatus();
  let storageNote = "Saved in browser storage on this device.";
  if (status.localAvailable) {
    storageNote = "Stored in your local SQLite library and synced across devices on LAN.";
  }

  const inner = h("div", { class: "main-inner" },
    h("div", { class: "page-header" },
      h("div", { class: "page-title" },
        h("h1", {}, "Saved Scripts"),
        h("p", { class: "page-lead" }, storageNote)),
      h("div", { class: "header-actions" },
        fileInput,
        h("button", {
          type: "button",
          class: "btn",
          onclick: () => fileInput.click(),
        }, icon("upload", 16), "Import .py"),
        h("a", { class: "btn btn-primary", href: "#/" }, icon("code", 16), "Open Studio"))),
    h("div", { class: "filter-bar" }, searchInput, countLabel),
    listHost);

  clear(mainElement).append(inner);

  /**
   * Filter and render saved script rows inside listHost.
   */
  function renderList() {
    clear(listHost);
    const matches = [];
    for (const eachItem of snippets) {
      if (!query || eachItem.title.toLowerCase().includes(query) || eachItem.code.toLowerCase().includes(query)) {
        matches.push(eachItem);
      }
    }

    countLabel.textContent = `${matches.length} scripts`;

    if (matches.length === 0) {
      let emptyMsg = "No saved scripts yet. In the Studio, Ctrl+S keeps the current tab here.";
      if (query) {
        emptyMsg = "No scripts match that search.";
      }
      listHost.append(
        h("div", { class: "empty-state" },
          h("p", {}, emptyMsg),
          h("a", { class: "btn btn-primary btn-sm", href: "#/" }, "Go to Studio")),
      );
      return;
    }

    for (const eachItem of matches) {
      const lineCount = eachItem.code.split("\n").length;
      const metaText = `${lineCount} lines · Updated ${fmtRelativeTime(eachItem.updatedAt)}`;

      const row = h("article", { class: "library-row" },
        h("div", { class: "library-main" },
          h("a", {
            class: "library-title",
            href: `#/?snippet=${encodeURIComponent(eachItem.id)}`,
          }, eachItem.title),
          h("span", { class: "library-meta" }, metaText)),
        h("div", { class: "btn-row" },
          h("a", {
            class: "btn btn-tonal btn-sm",
            href: `#/?snippet=${encodeURIComponent(eachItem.id)}&run=1`,
          }, "Open", icon("arrowRight", 16)),
          h("button", {
            type: "button",
            class: "btn btn-sm btn-icon",
            "aria-label": `Download ${eachItem.title}`,
            onclick: () => {
              let filename = eachItem.title;
              if (!filename.endsWith(".py")) {
                filename += ".py";
              }
              downloadText(filename, eachItem.code);
            },
          }, icon("download", 16)),
          h("button", {
            type: "button",
            class: "btn btn-danger btn-sm btn-icon",
            "aria-label": `Delete ${eachItem.title}`,
            onclick: async () => {
              const confirmed = await modal({
                title: "Delete saved script",
                body: h("p", {}, `Delete "${eachItem.title}" from your library?`),
                actions: [
                  { label: "Cancel", value: false },
                  { label: "Delete", value: true, danger: true },
                ],
              });
              if (!confirmed) {
                return;
              }
              try {
                await deleteSnippet(eachItem.id);
                toast(`Deleted ${eachItem.title}`);
                await reloadSnippets();
              } catch (error) {
                toast(error.message, { isError: true });
              }
            },
          }, icon("trash", 16))));

      listHost.append(row);
    }
  }

  /**
   * Fetch the latest saved scripts from storage and re-render the list.
   */
  async function reloadSnippets() {
    try {
      snippets = await listSnippets();
    } catch (error) {
      toast(error.message, { isError: true });
      snippets = [];
    }
    renderList();
  }

  await reloadSnippets();
}
