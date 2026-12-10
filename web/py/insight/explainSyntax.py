"""
Plain explanations for code that does not compile, including the full-width punctuation a Chinese
keyboard types by accident (，：（）).
"""

import re

# Full-width characters that look like punctuation but are not valid Python, with the half-width
# character the student meant.
FULL_WIDTH = {
    "，": ",", "：": ":", "（": "(", "）": ")", "；": ";", "。": ".", "＝": "=",
    "！": "!", "＋": "+", "－": "-", "＊": "*", "／": "/", "［": "[", "］": "]",
    "｛": "{", "｝": "}", "“": '"', "”": '"', "‘": "'", "’": "'", "＜": "<", "＞": ">",
}
INVALID_CHARACTER_RE = re.compile(r"invalid character '(.)'")
# (text found in the message, why, hint), checked in order.
MESSAGE_HELP = (
    ("expected ':'", "A `:` is missing at the end of this line.",
     "Lines starting with `if`, `elif`, `else`, `for`, `while`, `def` and `class` end with a colon."),
    ("was never closed", "A bracket opened here is never closed.",
     "Add the matching `)`, `]` or `}`."),
    ("unterminated string", "A quote was opened but not closed on this line.",
     "Add the closing quote, using the same kind as the opening one."),
    ("expected an indented block", "A line ending in `:` needs an indented line below it.",
     "Indent the next line by 4 spaces, or write `pass` if it should do nothing."),
    ("unindent does not match", "This line's indentation doesn't match any line above it.",
     "Use the same number of spaces as the block you are returning to."),
    ("unexpected indent", "This line is indented, but nothing above it opens a block.",
     "Remove the extra spaces at the start."),
    ("Maybe you meant '=='", "A single `=` stores a value; it doesn't compare.",
     "To compare, write `==`."),
    ("Missing parentheses", "print is a function and needs brackets.",
     "Write `print(...)`."),
)


def explainSyntaxError(error: SyntaxError) -> dict:
    """
    Explain a compile error and mark where it is.

    Parameters:
        Mandatory:
            - error (SyntaxError): What compile() raised.
    Returns:
        dict: {"type", "span", "why", "hint", "origin"} like the runtime error cards; "span" is
        (start, end) in characters on the error line, or None.
    """

    message = error.msg or ""
    span = None
    if error.offset:
        start = error.offset - 1
        end = start + 1
        if getattr(error, "end_offset", None) and error.end_lineno == error.lineno:
            end = max(end, error.end_offset - 1)
        span = [start, end]

    result = {
        "type": type(error).__name__,
        "span": span,
        "why": message,
        "hint": "Check this line and the line above for a missing or extra symbol.",
        "origin": None,
    }

    found = INVALID_CHARACTER_RE.search(message)
    if found:
        half = FULL_WIDTH.get(found.group(1))
        result["why"] = f"`{found.group(1)}` is a full-width character, which Python can't read."
        result["hint"] = "Switch the keyboard to English and type the normal symbol again."
        if half is not None:
            result["hint"] = f"Type `{half}` (half-width) instead. Switch the keyboard to English."
        return result

    for eachText, why, hint in MESSAGE_HELP:
        if eachText in message:
            result["why"] = why
            result["hint"] = hint
            break
    return result
