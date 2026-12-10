"""
Values the insight code may touch while the user's program is paused. Only the built-in data
types qualify: reading, comparing or printing them never runs the user's own code, whereas a
user class can hook ==, repr() or even attribute access.
"""

import reprlib

# Stands for a value the evaluator could not or would not compute.
UNKNOWN = object()

# Built-in types whose operations are pure as long as everything inside them is too.
SAFE_TYPES = frozenset({
    int, float, complex, bool, str, bytes, type(None),
    list, tuple, dict, set, frozenset, range,
    type({}.keys()), type({}.values()), type({}.items()),
})
# Containers a check has to look inside.
CONTAINER_TYPES = (
    list, tuple, dict, set, frozenset,
    type({}.keys()), type({}.values()), type({}.items()),
)
# Items looked at before a container counts as too big to check; keeps every step quick.
DEEP_CHECK_BUDGET = 500
# Longest value shown on a chip; longer ones end in "…" so the line stays readable.
MAX_REPR_CHARS = 32
# Ints past about 18 digits show their length, as a chip has no room for every digit
# (and str() refuses ints past 4,300 digits).
MAX_INT_BITS = 60
# Decimal digits per bit: log10(2).
DIGITS_PER_BIT = 0.30103

# Built-in repr() with small limits.
SHORT_REPR = reprlib.Repr()
SHORT_REPR.maxlevel = 2
SHORT_REPR.maxlist = 5
SHORT_REPR.maxtuple = 5
SHORT_REPR.maxset = 5
SHORT_REPR.maxfrozenset = 5
SHORT_REPR.maxdict = 4
SHORT_REPR.maxstring = 26
SHORT_REPR.maxother = 26


def isShallowSafe(value: object) -> bool:
    """
    Whether a value is itself one of the built-in data types (its items are not checked).

    Parameters:
        Mandatory:
            - value (object): Any value from the user's program.
    Returns:
        bool: True for int, str, list, dict and the other SAFE_TYPES.
    """

    return type(value) in SAFE_TYPES


def isDeepSafe(value: object) -> bool:
    """
    Whether a value and everything inside it are built-in data, so that ==, sorted() or
    str() on it cannot run user code. Containers past DEEP_CHECK_BUDGET items count as unsafe.

    Parameters:
        Mandatory:
            - value (object): Any value from the user's program.
    Returns:
        bool: True when every item, at every level, is built-in data.
    """

    pending = [value]
    budget = DEEP_CHECK_BUDGET

    while pending:
        current = pending.pop()
        if type(current) not in SAFE_TYPES:
            return False
        if not isinstance(current, CONTAINER_TYPES):
            continue
        budget -= len(current)
        if budget < 0:
            return False
        if isinstance(current, dict):
            pending.extend(current.keys())
            pending.extend(current.values())
        else:
            pending.extend(current)

    return True


def shortRepr(value: object) -> str | None:
    """
    The value as Python would print it, cut to fit on a chip. A container too big to check
    shows its size instead of its items.

    Parameters:
        Mandatory:
            - value (object): A value from the user's program.
    Returns:
        str | None: e.g. "'r'", "[1, 2, 5]", "list (900 items)"; None for other types.
    """

    if not isDeepSafe(value):
        if isShallowSafe(value) and isinstance(value, CONTAINER_TYPES):
            return f"{type(value).__name__} ({len(value)} items)"
        return None
    if type(value) is int and value.bit_length() > MAX_INT_BITS:
        return f"int ({int(value.bit_length() * DIGITS_PER_BIT) + 1} digits)"

    try:
        text = SHORT_REPR.repr(value)
    except ValueError:
        # An int past 4,300 digits inside a container.
        return None
    if len(text) > MAX_REPR_CHARS:
        return text[:MAX_REPR_CHARS - 1] + "…"
    return text


def valueKind(value: object) -> str:
    """
    A coarse type name the page colours chips by.

    Parameters:
        Mandatory:
            - value (object): A built-in value.
    Returns:
        str: "bool", "num", "str", "none" or "obj".
    """

    if type(value) is bool:
        return "bool"
    if type(value) in (int, float, complex):
        return "num"
    if type(value) is str:
        return "str"
    if value is None:
        return "none"
    return "obj"
