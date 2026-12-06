// Safe, token-aware pure-JavaScript Python document formatter (Ctrl+Shift+F).
// Formats whitespace, indentation tabs, commas, operators, and inline comments
// without corrupting string literals, triple-quoted strings, or # comments.

const STRING_PREFIX_RE = /^(?:[furbFURB]{1,2})?(?:"""|'''|"|')/;
const WORD_CHAR_RE = /[A-Za-z0-9_]/;
const THREE_CHAR_ASSIGN = ["<<=", ">>=", "**=", "//="];
const TWO_CHAR_SPACED = ["==", "!=", "<=", ">=", "+=", "-=", "*=", "/=", "%=", "&=", "|=", "^=", "@=", ":=", "**", "//", "<<", ">>"];

/**
 * Format a Python source string cleanly according to PEP 8 whitespace rules.
 *
 * Parameters:
 *     Mandatory:
 *         - source (string): Raw Python source code.
 *     Optional:
 *         - tabSize (number): Spaces per tab when normalizing indentation.
 *     Default:
 *         - tabSize: 4
 * Returns:
 *     string: Formatted Python source code.
 */
export function formatPythonCode(source, tabSize = 4) {
  const normalized = String(source || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  if (!normalized.trim()) {
    return "";
  }

  const lines = normalized.split("\n");
  const hadTrailingNewline = normalized.endsWith("\n");
  const indentUnit = " ".repeat(tabSize);
  const formattedLines = [];

  let activeQuote = null;
  let activeIsRaw = false;
  let blankRun = 0;

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx += 1) {
    const rawLine = lines[lineIdx];

    if (activeQuote !== null) {
      formattedLines.push(rawLine);
      blankRun = 0;
      const scanState = scanThroughMultiline(rawLine, activeQuote, activeIsRaw);
      activeQuote = scanState.quote;
      activeIsRaw = scanState.isRaw;
      continue;
    }

    const indentNormalized = replaceLeadingTabs(rawLine, indentUnit).replace(/[ \t]+$/g, "");
    if (!indentNormalized) {
      blankRun += 1;
      if (blankRun <= 2) {
        formattedLines.push("");
      }
      continue;
    }

    blankRun = 0;
    const lineResult = formatSingleCodeLine(indentNormalized);
    formattedLines.push(lineResult.line);
    activeQuote = lineResult.openQuote;
    activeIsRaw = lineResult.openIsRaw;
  }

  while (formattedLines.length > 0 && formattedLines[formattedLines.length - 1] === "") {
    formattedLines.pop();
  }

  const joined = formattedLines.join("\n");
  if (hadTrailingNewline && joined.length > 0) {
    return `${joined}\n`;
  }
  return joined;
}

/**
 * Replace leading tab characters on a line with spaces.
 *
 * Parameters:
 *     Mandatory:
 *         - line (string): Source line text.
 *         - indentUnit (string): Spaces per tab stop.
 * Returns:
 *     string: Line with leading tabs expanded to spaces.
 */
function replaceLeadingTabs(line, indentUnit) {
  let index = 0;
  let prefix = "";
  while (index < line.length && (line[index] === " " || line[index] === "\t")) {
    if (line[index] === "\t") {
      prefix += indentUnit;
    } else {
      prefix += " ";
    }
    index += 1;
  }
  return prefix + line.slice(index);
}

/**
 * Advance through a continuation line inside an open triple-quoted string.
 *
 * Parameters:
 *     Mandatory:
 *         - line (string): Current source line.
 *         - quote (string): Closing triple-quote delimiter ("'''" or '"""').
 *         - isRaw (boolean): Whether the open string literal is raw.
 * Returns:
 *     object: Remaining open string state { quote, isRaw }.
 */
function scanThroughMultiline(line, quote, isRaw) {
  let cursor = 0;
  while (cursor < line.length) {
    if (!isRaw && line[cursor] === "\\") {
      cursor += 2;
      continue;
    }
    if (line.startsWith(quote, cursor)) {
      return { quote: null, isRaw: false };
    }
    cursor += 1;
  }
  return { quote, isRaw };
}

/**
 * Format one code line outside a previously opened multiline string.
 * Preserves leading indentation, strings, comments, keyword arg '=', and unary signs.
 *
 * Parameters:
 *     Mandatory:
 *         - line (string): Normalized source line without trailing newline.
 * Returns:
 *     object: Formatted text and trailing multiline state { text, quote, isRaw }.
 */
function formatSingleCodeLine(line) {
  let indentEnd = 0;
  while (indentEnd < line.length && line[indentEnd] === " ") {
    indentEnd += 1;
  }

  const indent = line.slice(0, indentEnd);
  let out = "";
  let cursor = indentEnd;
  let bracketDepth = 0;
  let prevSignificantChar = "";
  let openQuote = null;
  let openIsRaw = false;

  const appendSpacedOp = (opText) => {
    out = out.replace(/ +$/g, "");
    if (out.length > 0 && !out.endsWith("(") && !out.endsWith("[") && !out.endsWith("{")) {
      out += " ";
    }
    out += opText;
    while (cursor < line.length && line[cursor] === " ") {
      cursor += 1;
    }
    if (cursor < line.length && line[cursor] !== "\n" && line[cursor] !== "#" && !")]},".includes(line[cursor])) {
      out += " ";
    }
    prevSignificantChar = opText[opText.length - 1];
  };

  while (cursor < line.length) {
    const ch = line[cursor];

    if (ch === "#") {
      out = out.replace(/ +$/g, "");
      if (out.length > 0) {
        out += "  ";
      }
      out += line.slice(cursor);
      cursor = line.length;
      break;
    }

    const strMatch = line.slice(cursor).match(STRING_PREFIX_RE);
    if (strMatch) {
      const fullPrefix = strMatch[0];
      let quote = '"';
      if (fullPrefix.endsWith("'''")) {
        quote = "'''";
      } else if (fullPrefix.endsWith('"""')) {
        quote = '"""';
      } else if (fullPrefix.endsWith("'")) {
        quote = "'";
      }
      const prefixLetters = fullPrefix.slice(0, fullPrefix.length - quote.length).toLowerCase();
      const isRaw = prefixLetters.includes("r");

      let scan = cursor + fullPrefix.length;
      let closed = false;
      while (scan < line.length) {
        if (!isRaw && line[scan] === "\\") {
          scan += 2;
          continue;
        }
        if (line.startsWith(quote, scan)) {
          scan += quote.length;
          closed = true;
          break;
        }
        scan += 1;
      }

      if (!closed && quote.length === 3) {
        openQuote = quote;
        openIsRaw = isRaw;
        scan = line.length;
      }

      out += line.slice(cursor, scan);
      cursor = scan;
      prevSignificantChar = quote[0];
      continue;
    }

    if (ch === " ") {
      let spaceEnd = cursor + 1;
      while (spaceEnd < line.length && line[spaceEnd] === " ") {
        spaceEnd += 1;
      }
      if (!out.endsWith(" ") && out.length > 0) {
        const nextChar = line[spaceEnd] || "";
        if (nextChar !== "," && nextChar !== ":" && !")]}" .includes(nextChar)) {
          out += " ";
        }
      }
      cursor = spaceEnd;
      continue;
    }

    if (ch === "(" || ch === "[" || ch === "{") {
      bracketDepth += 1;
      if (out.endsWith(" ") && prevSignificantChar === "(") {
        out = out.slice(0, -1);
      }
      out += ch;
      cursor += 1;
      while (cursor < line.length && line[cursor] === " ") {
        cursor += 1;
      }
      prevSignificantChar = ch;
      continue;
    }

    if (ch === ")" || ch === "]" || ch === "}") {
      bracketDepth = Math.max(0, bracketDepth - 1);
      out = out.replace(/ +$/g, "");
      out += ch;
      cursor += 1;
      prevSignificantChar = ch;
      continue;
    }

    if (ch === ",") {
      out = out.replace(/ +$/g, "");
      out += ",";
      cursor += 1;
      while (cursor < line.length && line[cursor] === " ") {
        cursor += 1;
      }
      if (cursor < line.length && line[cursor] !== "#" && !")]}" .includes(line[cursor])) {
        out += " ";
      }
      prevSignificantChar = ",";
      continue;
    }

    let matchedThree = "";
    for (const eachThree of THREE_CHAR_ASSIGN) {
      if (line.startsWith(eachThree, cursor)) {
        matchedThree = eachThree;
        break;
      }
    }
    if (matchedThree) {
      cursor += 3;
      appendSpacedOp(matchedThree);
      continue;
    }

    let matchedTwo = "";
    for (const eachTwo of TWO_CHAR_SPACED) {
      if (line.startsWith(eachTwo, cursor)) {
        matchedTwo = eachTwo;
        break;
      }
    }
    if (matchedTwo) {
      if (matchedTwo === "**" && (prevSignificantChar === "" || prevSignificantChar === "(" || prevSignificantChar === ",")) {
        out += "**";
        cursor += 2;
        prevSignificantChar = "*";
        continue;
      }
      cursor += 2;
      appendSpacedOp(matchedTwo);
      continue;
    }

    if (ch === "=") {
      cursor += 1;
      if (bracketDepth === 0) {
        appendSpacedOp("=");
      } else {
        out = out.replace(/ +$/g, "");
        out += "=";
        while (cursor < line.length && line[cursor] === " ") {
          cursor += 1;
        }
        prevSignificantChar = "=";
      }
      continue;
    }

    if (ch === "+" || ch === "-" || ch === "*" || ch === "/" || ch === "%" || ch === "<" || ch === ">" || ch === "&" || ch === "|" || ch === "^") {
      const isUnaryOrUnpack = (ch === "+" || ch === "-" || ch === "*") && (
        prevSignificantChar === ""
        || "(=[,:{+-*/%<>!&|^~".includes(prevSignificantChar)
      );
      if (!isUnaryOrUnpack && (prevSignificantChar === ")" || prevSignificantChar === "]" || WORD_CHAR_RE.test(prevSignificantChar) || prevSignificantChar === "'" || prevSignificantChar === '"')) {
        cursor += 1;
        appendSpacedOp(ch);
        continue;
      }
    }

    out += ch;
    cursor += 1;
    prevSignificantChar = ch;
  }

  return {
    line: indent + out.replace(/ +$/g, ""),
    openQuote,
    openIsRaw,
  };
}
