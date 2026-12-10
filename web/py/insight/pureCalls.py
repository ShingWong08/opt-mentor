"""
The built-in functions and methods the evaluator may call ahead of the line. Each one only
reads its arguments and builds a new value, so calling it early changes nothing.
"""

import builtins
import math

from .safeValues import UNKNOWN, isShallowSafe
from .sizeGuards import isCallSmall

SAFE_FUNCTIONS = frozenset({
    builtins.len, builtins.abs, builtins.round, builtins.int, builtins.float, builtins.str,
    builtins.bool, builtins.ord, builtins.chr, builtins.range, builtins.divmod, builtins.pow,
    builtins.isinstance, builtins.repr, builtins.hex, builtins.bin, builtins.oct,
    builtins.sum, builtins.min, builtins.max, builtins.sorted, builtins.list, builtins.tuple,
    builtins.set, builtins.frozenset, builtins.dict, builtins.any, builtins.all,
    math.sqrt, math.isqrt, math.floor, math.ceil, math.trunc, math.fabs, math.gcd, math.lcm,
    math.log, math.log2, math.log10, math.exp, math.pow, math.sin, math.cos, math.tan,
    math.asin, math.acos, math.atan, math.atan2, math.degrees, math.radians, math.hypot,
    math.isclose, math.isfinite, math.isinf, math.isnan, math.copysign, math.fmod,
    math.remainder, math.dist, math.comb, math.perm, math.factorial, math.prod, math.fsum,
})
MATH_CONSTANTS = frozenset({"pi", "e", "tau", "inf", "nan"})
# Methods by receiver type; the others change the value or are rarely used.
PURE_METHODS = {
    str: frozenset({
        "upper", "lower", "strip", "lstrip", "rstrip", "split", "rsplit", "splitlines",
        "startswith", "endswith", "find", "rfind", "index", "rindex", "count", "isdigit",
        "isalpha", "isalnum", "isspace", "isupper", "islower", "isnumeric", "isdecimal",
        "istitle", "isidentifier", "title", "capitalize", "swapcase", "casefold", "join",
        "replace", "partition", "rpartition", "removeprefix", "removesuffix", "zfill",
        "center", "ljust", "rjust",
    }),
    list: frozenset({"index", "count", "copy"}),
    tuple: frozenset({"index", "count"}),
    dict: frozenset({"get", "keys", "values", "items", "copy"}),
    set: frozenset({
        "union", "intersection", "difference", "symmetric_difference", "issubset",
        "issuperset", "isdisjoint", "copy",
    }),
    int: frozenset({"bit_length", "is_integer"}),
    float: frozenset({"is_integer"}),
}
# Errors a pure call raises on bad arguments; the line will raise them itself when it runs.
CALL_ERRORS = (TypeError, ValueError, ZeroDivisionError, OverflowError, IndexError, KeyError)


def findPureFunction(funcValue: object) -> object | None:
    """
    The function itself when it is an allowed built-in or math function.

    Parameters:
        Mandatory:
            - funcValue (object): What the call's name refers to, e.g. len.
    Returns:
        object | None: The function, or None when calling it could run user code or change state.
    """

    try:
        if funcValue in SAFE_FUNCTIONS:
            return funcValue
    except TypeError:
        # An unhashable value such as a list.
        return None
    return None


def findPureMethod(receiver: object, methodName: str) -> object | None:
    """
    The bound method when it is allowed on that built-in type.

    Parameters:
        Mandatory:
            - receiver (object): The value before the dot, e.g. "abc".
            - methodName (str): e.g. "isdigit".
    Returns:
        object | None: The bound method, or None.
    """

    allowedNames = PURE_METHODS.get(type(receiver))
    if allowedNames is None or methodName not in allowedNames:
        return None
    return getattr(receiver, methodName, None)


def callPure(function: object, args: list, keywords: dict, receiver: object) -> object:
    """
    Call an allowed function when every argument is known and the call is small.

    Parameters:
        Mandatory:
            - function (object): From findPureFunction or findPureMethod.
            - args (list): Positional values; UNKNOWN where not known.
            - keywords (dict): Keyword values by name.
            - receiver (object): The value before the dot, or None.
    Returns:
        object: The result, or UNKNOWN.
    """

    allValues = args + list(keywords.values())
    if None in keywords:
        # A **mapping unpacked into the call.
        return UNKNOWN
    for eachValue in allValues:
        # "is", not "in": "in" would call == on the user's objects.
        if eachValue is UNKNOWN:
            return UNKNOWN
    if not isArgumentShapeOk(function, args) and not isCallSmall(function, allValues, receiver):
        return UNKNOWN

    try:
        return function(*args, **keywords)
    except CALL_ERRORS:
        return UNKNOWN


def isArgumentShapeOk(function: object, args: list) -> bool:
    """
    The two calls that are fine on any object: len() of a built-in container (it never looks
    at the items) and isinstance() against plain classes.

    Parameters:
        Mandatory:
            - function (object): The function.
            - args (list): Positional values.
    Returns:
        bool: True for those two calls with suitable arguments.
    """

    if function is builtins.len and len(args) == 1:
        return isShallowSafe(args[0])
    if function is not builtins.isinstance or len(args) != 2:
        return False

    classes = args[1]
    if type(classes) is not tuple:
        classes = (classes,)
    for eachClass in classes:
        if type(eachClass) is not type:
            return False
    return True


def isMathModule(value: object) -> bool:
    """
    Whether a value is the math module, whose functions and constants are allowed.

    Parameters:
        Mandatory:
            - value (object): What a name refers to.
    Returns:
        bool: True for the math module.
    """

    return value is math
