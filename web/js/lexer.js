// Full Python 3.12+ state-machine syntax highlighter and bracket matcher.
// Handles f-string interpolation recursively, raw/byte/triple strings, escapes,
// decorators, numbers, dunder names, built-in exceptions, operators, and #break.

const CONTROL_KEYWORDS = new Set([
  "if", "elif", "else", "for", "while", "break", "continue",
  "return", "yield", "try", "except", "finally", "raise", "with", "as",
  "match", "case", "assert",
]);

const OTHER_KEYWORDS = new Set([
  "and", "or", "not", "in", "is", "lambda", "def", "class",
  "import", "from", "global", "nonlocal", "pass", "del", "async", "await",
]);

const CONSTANTS = new Set([
  "True", "False", "None", "Ellipsis", "NotImplemented",
]);

const SELF_NAMES = new Set(["self", "cls"]);

const BUILTIN_FUNCTIONS = new Set([
  "abs", "aiter", "all", "anext", "any", "ascii", "bin", "bool", "breakpoint",
  "bytearray", "bytes", "callable", "chr", "classmethod", "compile", "complex",
  "delattr", "dict", "dir", "divmod", "enumerate", "eval", "exec", "filter",
  "float", "format", "frozenset", "getattr", "globals", "hasattr", "hash",
  "help", "hex", "id", "input", "int", "isinstance", "issubclass", "iter",
  "len", "list", "locals", "map", "max", "memoryview", "min", "next", "object",
  "oct", "open", "ord", "pow", "print", "property", "range", "repr",
  "reversed", "round", "set", "setattr", "slice", "sorted", "staticmethod",
  "str", "sum", "super", "tuple", "type", "vars", "zip", "__import__",
]);

const BUILTIN_EXCEPTIONS = new Set([
  "BaseException", "Exception", "ArithmeticError", "AssertionError",
  "AttributeError", "BlockingIOError", "BrokenPipeError", "BufferError",
  "BytesWarning", "ChildProcessError", "ConnectionAbortedError",
  "ConnectionError", "ConnectionRefusedError", "ConnectionResetError",
  "DeprecationWarning", "EOFError", "EncodingWarning", "EnvironmentError",
  "FileExistsError", "FileNotFoundError", "FloatingPointError",
  "FutureWarning", "GeneratorExit", "IOError", "ImportError",
  "ImportWarning", "IndentationError", "IndexError", "InterruptedError",
  "IsADirectoryError", "KeyError", "KeyboardInterrupt", "LookupError",
  "MemoryError", "ModuleNotFoundError", "NameError", "NotADirectoryError",
  "NotImplementedError", "OSError", "OverflowError", "PendingDeprecationWarning",
  "PermissionError", "ProcessLookupError", "RecursionError",
  "ReferenceError", "ResourceWarning", "RuntimeError", "RuntimeWarning",
  "StopAsyncIteration", "StopIteration", "SyntaxError", "SyntaxWarning",
  "SystemError", "SystemExit", "TabError", "TimeoutError", "TypeError",
  "UnboundLocalError", "UnicodeDecodeError", "UnicodeEncodeError",
  "UnicodeError", "UnicodeTranslateError", "UnicodeWarning", "UserWarning",
  "ValueError", "Warning", "ZeroDivisionError",
]);

const STRING_PREFIX_RE = /^[rRbBuUfF]{1,2}/;
const IDENT_START_RE = /[A-Za-z_]/;
const IDENT_CHAR_RE = /[A-Za-z0-9_]/;
const DIGIT_RE = /[0-9]/;
const HEX_DIGIT_RE = /[0-9a-fA-F_]/;
const OCT_DIGIT_RE = /[0-7_]/;
const BIN_DIGIT_RE = /[01_]/;
const OPEN_BRACKETS = new Set(["(", "[", "{"]);
const CLOSE_BRACKETS = new Set([")", "]", "}"]);
const BRACKET_PAIRS = {
  "(": ")",
  "[": "]",
  "{": "}",
  ")": "(",
  "]": "[",
  "}": "{",
};

/**
 * Escape HTML special characters for safe span rendering.
 *
 * Parameters:
 *     Mandatory:
 *         - text (string): Raw Python source slice.
 * Returns:
 *     string: HTML-escaped string.
 */
export function escapeHtml(text) {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/**
 * Wrap raw text in a token span when className is present, escaping HTML safely.
 *
 * Parameters:
 *     Mandatory:
 *         - text (string): Token slice.
 *         - className (string): CSS class name or empty string for plain text.
 * Returns:
 *     string: HTML string.
 */
function wrapToken(text, className) {
  if (!text) {
    return "";
  }
  const escaped = escapeHtml(text);
  if (!className) {
    return escaped;
  }
  return `<span class="${className}">${escaped}</span>`;
}

/**
 * Highlight Python 3.12+ source code into HTML spans using a full state-machine lexer.
 *
 * Parameters:
 *     Mandatory:
 *         - code (string): Python source text.
 *     Optional:
 *         - options (object): { padNewline (boolean), allowUnclosedStrings (boolean) }.
 *     Default:
 *         - padNewline: false
 *         - allowUnclosedStrings: true
 * Returns:
 *     string: Highlighted HTML markup.
 */
export function highlightPython(code, { padNewline = false, allowUnclosedStrings = true } = {}) {
  const source = String(code || "");
  const result = tokenizeRange(source, 0, source.length, {
    allowUnclosedStrings,
    stopAtClosingBrace: false,
  });

  if (padNewline) {
    return result.html + "\n ";
  }
  return result.html;
}

/**
 * Split highlighted Python code into an array of per-line HTML strings.
 * Useful for per-line rendering in the visualizer context strip or code previews.
 *
 * Parameters:
 *     Mandatory:
 *         - code (string): Python source text.
 * Returns:
 *     string[]: Array of HTML strings, one per line.
 */
export function highlightPythonLines(code) {
  const lines = String(code || "").split("\n");
  const rendered = [];
  for (const eachLine of lines) {
    rendered.push(highlightPython(eachLine, { padNewline: false, allowUnclosedStrings: false }));
  }
  return rendered;
}

/**
 * Find the matching bracket offset for the character at or immediately before cursorOffset.
 * Ignores brackets inside strings and comments.
 *
 * Parameters:
 *     Mandatory:
 *         - code (string): Python source text.
 *         - cursorOffset (number): 0-based selection caret offset.
 * Returns:
 *     object | null: { openIndex, closeIndex } or null if no match applies.
 */
export function findMatchingBracket(code, cursorOffset) {
  const source = String(code || "");
  if (!source) {
    return null;
  }

  let probeIndex = -1;
  if (cursorOffset > 0 && isBracket(source[cursorOffset - 1])) {
    probeIndex = cursorOffset - 1;
  } else if (cursorOffset < source.length && isBracket(source[cursorOffset])) {
    probeIndex = cursorOffset;
  }

  if (probeIndex === -1) {
    return null;
  }

  const positions = collectCodeBracketPositions(source);
  const targetChar = source[probeIndex];
  const partnerChar = BRACKET_PAIRS[targetChar];

  if (!positions.has(probeIndex)) {
    return null;
  }

  if (OPEN_BRACKETS.has(targetChar)) {
    let depth = 0;
    for (let index = probeIndex; index < source.length; index += 1) {
      if (!positions.has(index)) {
        continue;
      }
      const current = source[index];
      if (current === targetChar) {
        depth += 1;
      } else if (current === partnerChar) {
        depth -= 1;
        if (depth === 0) {
          return { openIndex: probeIndex, closeIndex: index };
        }
      }
    }
    return null;
  }

  let depth = 0;
  for (let index = probeIndex; index >= 0; index -= 1) {
    if (!positions.has(index)) {
      continue;
    }
    const current = source[index];
    if (current === targetChar) {
      depth += 1;
    } else if (current === partnerChar) {
      depth -= 1;
      if (depth === 0) {
        return { openIndex: index, closeIndex: probeIndex };
      }
    }
  }

  return null;
}

/**
 * Check whether a single character is one of ()[]{}.
 *
 * Parameters:
 *     Mandatory:
 *         - ch (string): Character to check.
 * Returns:
 *     boolean: True when ch is an opening or closing bracket.
 */
function isBracket(ch) {
  return OPEN_BRACKETS.has(ch) || CLOSE_BRACKETS.has(ch);
}

/**
 * Collect string offsets of brackets that sit in real code (outside strings and comments).
 *
 * Parameters:
 *     Mandatory:
 *         - source (string): Python source code.
 * Returns:
 *     Set<number>: Indices of active code brackets.
 */
function collectCodeBracketPositions(source) {
  const positions = new Set();
  let cursor = 0;

  while (cursor < source.length) {
    const ch = source[cursor];

    if (ch === "#") {
      while (cursor < source.length && source[cursor] !== "\n") {
        cursor += 1;
      }
      continue;
    }

    const stringMeta = matchStringPrefix(source, cursor);
    if (stringMeta !== null) {
      cursor = skipStringLiteral(source, stringMeta.quoteStart, stringMeta.quote);
      continue;
    }

    if (isBracket(ch)) {
      positions.add(cursor);
    }
    cursor += 1;
  }

  return positions;
}

/**
 * Skip past a string literal starting at quoteStart when scanning code brackets.
 *
 * Parameters:
 *     Mandatory:
 *         - source (string): Source text.
 *         - quoteStart (number): Index of opening quote character.
 *         - quote (string): Quote delimiter ("'", '"', "'''", '"""').
 * Returns:
 *     number: Index immediately after the closing quote (or source.length).
 */
function skipStringLiteral(source, quoteStart, quote) {
  let cursor = quoteStart + quote.length;
  const isTriple = quote.length === 3;

  while (cursor < source.length) {
    const ch = source[cursor];
    if (ch === "\\") {
      cursor += 2;
      continue;
    }
    if (!isTriple && ch === "\n") {
      return cursor + 1;
    }
    if (source.startsWith(quote, cursor)) {
      return cursor + quote.length;
    }
    cursor += 1;
  }

  return source.length;
}

/**
 * Tokenize Python source from startIndex up to endIndex (or a closing f-string brace).
 *
 * Parameters:
 *     Mandatory:
 *         - source (string): Full Python source code.
 *         - startIndex (number): Start offset.
 *         - endIndex (number): Exclusive end offset.
 *     Optional:
 *         - options (object): { allowUnclosedStrings, stopAtClosingBrace }.
 * Returns:
 *     object: { html (string), nextIndex (number), stoppedChar (string) }.
 */
function tokenizeRange(source, startIndex, endIndex, { allowUnclosedStrings, stopAtClosingBrace }) {
  let html = "";
  let cursor = startIndex;
  let previousWord = "";
  let afterDot = false;
  let braceDepth = 0;

  while (cursor < endIndex) {
    const ch = source[cursor];

    if (stopAtClosingBrace && braceDepth === 0 && (ch === "}" || ch === ":" || ch === "!")) {
      if (ch === "!" && cursor + 1 < endIndex && "rsa".includes(source[cursor + 1])) {
        return { html, nextIndex: cursor, stoppedChar: ch };
      }
      if (ch === "}" || ch === ":") {
        return { html, nextIndex: cursor, stoppedChar: ch };
      }
    }

    if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n") {
      let wsEnd = cursor + 1;
      while (wsEnd < endIndex) {
        const nextWs = source[wsEnd];
        if (nextWs !== " " && nextWs !== "\t" && nextWs !== "\r" && nextWs !== "\n") {
          break;
        }
        wsEnd += 1;
      }
      html += source.slice(cursor, wsEnd);
      cursor = wsEnd;
      continue;
    }

    if (ch === "#") {
      let commentEnd = source.indexOf("\n", cursor);
      if (commentEnd === -1 || commentEnd > endIndex) {
        commentEnd = endIndex;
      }
      const commentText = source.slice(cursor, commentEnd);
      let commentClass = "tok-com";
      if (/^#\s*break\b/.test(commentText)) {
        commentClass = "tok-break";
      }
      html += wrapToken(commentText, commentClass);
      cursor = commentEnd;
      previousWord = "";
      afterDot = false;
      continue;
    }

    const stringMeta = matchStringPrefix(source, cursor);
    if (stringMeta !== null) {
      const strResult = tokenizeString(source, cursor, endIndex, stringMeta, allowUnclosedStrings);
      html += strResult.html;
      cursor = strResult.nextIndex;
      previousWord = "";
      afterDot = false;
      continue;
    }

    if (ch === "@") {
      let decEnd = cursor + 1;
      if (decEnd < endIndex && IDENT_START_RE.test(source[decEnd])) {
        while (decEnd < endIndex && (IDENT_CHAR_RE.test(source[decEnd]) || source[decEnd] === ".")) {
          decEnd += 1;
        }
        html += wrapToken(source.slice(cursor, decEnd), "tok-dec");
        cursor = decEnd;
        previousWord = "";
        afterDot = false;
        continue;
      }
    }

    if (DIGIT_RE.test(ch) || (ch === "." && cursor + 1 < endIndex && DIGIT_RE.test(source[cursor + 1]))) {
      const numEnd = scanNumberLiteral(source, cursor, endIndex);
      html += wrapToken(source.slice(cursor, numEnd), "tok-num");
      cursor = numEnd;
      previousWord = "";
      afterDot = false;
      continue;
    }

    if (IDENT_START_RE.test(ch)) {
      let identEnd = cursor + 1;
      while (identEnd < endIndex && IDENT_CHAR_RE.test(source[identEnd])) {
        identEnd += 1;
      }
      const word = source.slice(cursor, identEnd);
      let nextNonSpace = identEnd;
      while (nextNonSpace < endIndex && (source[nextNonSpace] === " " || source[nextNonSpace] === "\t")) {
        nextNonSpace += 1;
      }
      const isCall = nextNonSpace < endIndex && source[nextNonSpace] === "(";
      const tokenClass = classifyIdentifier(word, previousWord, afterDot, isCall);
      html += wrapToken(word, tokenClass);
      previousWord = word;
      afterDot = false;
      cursor = identEnd;
      continue;
    }

    if (stopAtClosingBrace) {
      if (ch === "(" || ch === "[" || ch === "{") {
        braceDepth += 1;
      } else if (ch === ")" || ch === "]" || ch === "}") {
        braceDepth = Math.max(0, braceDepth - 1);
      }
    }

    if (ch === ".") {
      if (source.startsWith("...", cursor)) {
        html += wrapToken("...", "tok-const");
        cursor += 3;
      } else {
        html += wrapToken(".", "tok-punc");
        cursor += 1;
      }
      afterDot = true;
      previousWord = "";
      continue;
    }

    const opLen = matchOperatorLength(source, cursor, endIndex);
    if (opLen > 0) {
      html += wrapToken(source.slice(cursor, cursor + opLen), "tok-op");
      cursor += opLen;
      previousWord = "";
      afterDot = false;
      continue;
    }

    if ("()[]{},:;".includes(ch)) {
      html += wrapToken(ch, "tok-punc");
    } else {
      html += escapeHtml(ch);
    }
    cursor += 1;
    previousWord = "";
    afterDot = false;
  }

  return { html, nextIndex: cursor, stoppedChar: "" };
}

/**
 * Classify a Python identifier token based on syntax context and built-in tables.
 *
 * Parameters:
 *     Mandatory:
 *         - word (string): Identifier text.
 *         - previousWord (string): Immediately preceding identifier in code.
 *         - afterDot (boolean): Whether preceded directly by '.'.
 *         - isCall (boolean): Whether followed by '('.
 * Returns:
 *     string: CSS class name or empty string.
 */
function classifyIdentifier(word, previousWord, afterDot, isCall) {
  if (!afterDot) {
    if (previousWord === "def") {
      return "tok-def";
    }
    if (previousWord === "class") {
      return "tok-cls";
    }
    if (CONSTANTS.has(word)) {
      return "tok-const";
    }
    if (CONTROL_KEYWORDS.has(word)) {
      return "tok-ctrl";
    }
    if (OTHER_KEYWORDS.has(word)) {
      return "tok-kw";
    }
    if (SELF_NAMES.has(word)) {
      return "tok-self";
    }
    if (BUILTIN_EXCEPTIONS.has(word)) {
      return "tok-exc";
    }
    if (word.startsWith("__") && word.endsWith("__") && word.length > 4) {
      return "tok-dunder";
    }
    if (BUILTIN_FUNCTIONS.has(word)) {
      return "tok-bi";
    }
    if (isCall) {
      return "tok-fn";
    }
    return "";
  }

  if (isCall) {
    return "tok-fn";
  }
  return "tok-prop";
}

/**
 * Detect whether a string literal (with optional r/f/b/u prefix) begins at cursor.
 *
 * Parameters:
 *     Mandatory:
 *         - source (string): Python source code.
 *         - cursor (number): Current scan index.
 * Returns:
 *     object | null: { prefix, quote, quoteStart, isRaw, isFString } or null.
 */
function matchStringPrefix(source, cursor) {
  let prefix = "";
  const slice = source.slice(cursor, cursor + 3);
  const prefixMatch = slice.match(STRING_PREFIX_RE);
  let quoteStart = cursor;

  if (prefixMatch !== null) {
    const candidate = prefixMatch[0];
    const nextChar = source[cursor + candidate.length];
    if (nextChar === "'" || nextChar === '"') {
      prefix = candidate;
      quoteStart = cursor + candidate.length;
    } else {
      return null;
    }
  } else if (source[cursor] !== "'" && source[cursor] !== '"') {
    return null;
  }

  const quoteChar = source[quoteStart];
  let quote = quoteChar;
  if (source.startsWith(quoteChar.repeat(3), quoteStart)) {
    quote = quoteChar.repeat(3);
  }

  const lowerPrefix = prefix.toLowerCase();
  return {
    prefix,
    quote,
    quoteStart,
    isRaw: lowerPrefix.includes("r"),
    isFString: lowerPrefix.includes("f"),
  };
}

/**
 * Tokenize a Python string literal, including escapes and nested f-string expressions.
 *
 * Parameters:
 *     Mandatory:
 *         - source (string): Full Python source code.
 *         - startIndex (number): Start index including any string prefix.
 *         - endIndex (number): Exclusive boundary.
 *         - meta (object): Result of matchStringPrefix.
 *         - allowUnclosed (boolean): Whether unclosed single-line strings stay highlighted.
 * Returns:
 *     object: { html (string), nextIndex (number) }.
 */
function tokenizeString(source, startIndex, endIndex, meta, allowUnclosed) {
  const isTriple = meta.quote.length === 3;
  let cursor = meta.quoteStart + meta.quote.length;
  let out = wrapToken(meta.prefix + meta.quote, "tok-str");
  let chunkStart = cursor;

  while (cursor < endIndex) {
    const ch = source[cursor];

    if (!isTriple && ch === "\n") {
      out += wrapToken(source.slice(chunkStart, cursor), "tok-str");
      if (!allowUnclosed) {
        return { html: out, nextIndex: cursor };
      }
      return { html: out + "\n", nextIndex: cursor + 1 };
    }

    if (source.startsWith(meta.quote, cursor)) {
      out += wrapToken(source.slice(chunkStart, cursor + meta.quote.length), "tok-str");
      return { html: out, nextIndex: cursor + meta.quote.length };
    }

    if (ch === "\\") {
      if (meta.isRaw) {
        if (cursor + 1 < endIndex) {
          cursor += 2;
        } else {
          cursor += 1;
        }
        continue;
      }

      out += wrapToken(source.slice(chunkStart, cursor), "tok-str");
      const escEnd = scanEscapeSequence(source, cursor, endIndex);
      out += wrapToken(source.slice(cursor, escEnd), "tok-esc");
      cursor = escEnd;
      chunkStart = cursor;
      continue;
    }

    if (meta.isFString && (ch === "{" || ch === "}")) {
      if (ch === "{" && cursor + 1 < endIndex && source[cursor + 1] === "{") {
        out += wrapToken(source.slice(chunkStart, cursor), "tok-str");
        out += wrapToken("{{", "tok-esc");
        cursor += 2;
        chunkStart = cursor;
        continue;
      }
      if (ch === "}" && cursor + 1 < endIndex && source[cursor + 1] === "}") {
        out += wrapToken(source.slice(chunkStart, cursor), "tok-str");
        out += wrapToken("}}", "tok-esc");
        cursor += 2;
        chunkStart = cursor;
        continue;
      }
      if (ch === "{") {
        out += wrapToken(source.slice(chunkStart, cursor), "tok-str");
        out += wrapToken("{", "tok-brace");
        cursor += 1;

        const exprResult = tokenizeRange(source, cursor, endIndex, {
          allowUnclosedStrings: allowUnclosed,
          stopAtClosingBrace: true,
        });
        out += exprResult.html;
        cursor = exprResult.nextIndex;

        if (cursor < endIndex && source[cursor] === "!") {
          const convEnd = Math.min(endIndex, cursor + 2);
          out += wrapToken(source.slice(cursor, convEnd), "tok-fmt");
          cursor = convEnd;
        }

        if (cursor < endIndex && source[cursor] === ":") {
          const fmtStart = cursor;
          cursor += 1;
          while (cursor < endIndex && source[cursor] !== "}") {
            if (!isTriple && source[cursor] === "\n") {
              break;
            }
            cursor += 1;
          }
          out += wrapToken(source.slice(fmtStart, cursor), "tok-fmt");
        }

        if (cursor < endIndex && source[cursor] === "}") {
          out += wrapToken("}", "tok-brace");
          cursor += 1;
        }
        chunkStart = cursor;
        continue;
      }
    }

    cursor += 1;
  }

  out += wrapToken(source.slice(chunkStart, endIndex), "tok-str");
  return { html: out, nextIndex: endIndex };
}

/**
 * Scan one backslash escape sequence inside a non-raw Python string.
 *
 * Parameters:
 *     Mandatory:
 *         - source (string): Python source text.
 *         - backslashIndex (number): Index of '\'.
 *         - endIndex (number): Exclusive boundary.
 * Returns:
 *     number: Exclusive end index of the escape token.
 */
function scanEscapeSequence(source, backslashIndex, endIndex) {
  if (backslashIndex + 1 >= endIndex) {
    return endIndex;
  }
  const nextChar = source[backslashIndex + 1];
  if (nextChar === "x") {
    return Math.min(endIndex, backslashIndex + 4);
  }
  if (nextChar === "u") {
    return Math.min(endIndex, backslashIndex + 6);
  }
  if (nextChar === "U") {
    return Math.min(endIndex, backslashIndex + 10);
  }
  if (nextChar === "N" && source[backslashIndex + 2] === "{") {
    const closeBrace = source.indexOf("}", backslashIndex + 3);
    if (closeBrace !== -1 && closeBrace < endIndex) {
      return closeBrace + 1;
    }
  }
  return backslashIndex + 2;
}

/**
 * Scan a Python integer, float, hex, octal, binary, scientific, or complex literal.
 *
 * Parameters:
 *     Mandatory:
 *         - source (string): Python source text.
 *         - startIndex (number): Start offset.
 *         - endIndex (number): Exclusive boundary.
 * Returns:
 *     number: Exclusive end index of the number literal.
 */
function scanNumberLiteral(source, startIndex, endIndex) {
  let cursor = startIndex;
  if (source[cursor] === "0" && cursor + 1 < endIndex) {
    const baseChar = source[cursor + 1].toLowerCase();
    if (baseChar === "x") {
      cursor += 2;
      while (cursor < endIndex && HEX_DIGIT_RE.test(source[cursor])) {
        cursor += 1;
      }
      return cursor;
    }
    if (baseChar === "o") {
      cursor += 2;
      while (cursor < endIndex && OCT_DIGIT_RE.test(source[cursor])) {
        cursor += 1;
      }
      return cursor;
    }
    if (baseChar === "b") {
      cursor += 2;
      while (cursor < endIndex && BIN_DIGIT_RE.test(source[cursor])) {
        cursor += 1;
      }
      return cursor;
    }
  }

  while (cursor < endIndex && (DIGIT_RE.test(source[cursor]) || source[cursor] === "_")) {
    cursor += 1;
  }

  if (cursor < endIndex && source[cursor] === "." && !(cursor + 1 < endIndex && source[cursor + 1] === ".")) {
    cursor += 1;
    while (cursor < endIndex && (DIGIT_RE.test(source[cursor]) || source[cursor] === "_")) {
      cursor += 1;
    }
  }

  if (cursor < endIndex && (source[cursor] === "e" || source[cursor] === "E")) {
    const expNext = source[cursor + 1];
    if (
      (expNext && DIGIT_RE.test(expNext))
      || ((expNext === "+" || expNext === "-") && cursor + 2 < endIndex && DIGIT_RE.test(source[cursor + 2]))
    ) {
      cursor += 1;
      if (source[cursor] === "+" || source[cursor] === "-") {
        cursor += 1;
      }
      while (cursor < endIndex && (DIGIT_RE.test(source[cursor]) || source[cursor] === "_")) {
        cursor += 1;
      }
    }
  }

  if (cursor < endIndex && (source[cursor] === "j" || source[cursor] === "J")) {
    cursor += 1;
  }

  return cursor;
}

/**
 * Match multi-character or single-character Python operators at cursor.
 *
 * Parameters:
 *     Mandatory:
 *         - source (string): Python source text.
 *         - cursor (number): Current index.
 *         - endIndex (number): Exclusive boundary.
 * Returns:
 *     number: Operator length (0 if not an operator).
 */
function matchOperatorLength(source, cursor, endIndex) {
  const threeCharOps = ["<<=", ">>=", "**=", "//="];
  for (const eachOp of threeCharOps) {
    if (cursor + 3 <= endIndex && source.startsWith(eachOp, cursor)) {
      return 3;
    }
  }

  const twoCharOps = [
    "==", "!=", "<=", ">=", ":=", "->", "**", "//", "<<", ">>",
    "+=", "-=", "*=", "/=", "%=", "&=", "|=", "^=", "@=",
  ];
  for (const eachOp of twoCharOps) {
    if (cursor + 2 <= endIndex && source.startsWith(eachOp, cursor)) {
      return 2;
    }
  }

  if ("+-*/%&|^~<>=".includes(source[cursor])) {
    return 1;
  }

  return 0;
}
