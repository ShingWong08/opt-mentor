"""
Size checks made before a call or operator that could build something huge: list(range(10**9)),
"x" * 10**9 and 10 ** 10**9 would each stall the tracer for minutes.
"""

import builtins
import math

from .safeValues import isDeepSafe

# Most items a call may build or walk; past this the value is not worth a chip.
MAX_BUILT_ITEMS = 10_000
# Largest number a size-like argument may have, e.g. "x".center(n) or math.factorial(n).
MAX_SIZE_ARGUMENT = 10_000
# String methods whose result grows with a number argument.
WIDTH_METHODS = frozenset({"zfill", "center", "ljust", "rjust"})


def isCallSmall(function: object, args: list, receiver: object = None) -> bool:
    """
    Whether a call is cheap enough to make now: the arguments are plain data and nothing it
    walks or builds is past MAX_BUILT_ITEMS.

    Parameters:
        Mandatory:
            - function (object): The function or bound method.
            - args (list): Positional and keyword argument values.
        Optional:
            - receiver (object): The value before the dot for a method.
        Default:
            - receiver: None
    Returns:
        bool: True when the call may be made.
    """

    for eachArg in args:
        if not isDeepSafe(eachArg):
            return False
        if type(eachArg) is range and len(eachArg) > MAX_BUILT_ITEMS:
            return False
    if receiver is not None and not isDeepSafe(receiver):
        return False

    methodName = getattr(function, "__name__", "")
    if function in (builtins.pow, math.pow) and len(args) >= 2:
        return isPowerSmall(args[0], args[1])
    if function in (math.factorial, math.comb, math.perm) or methodName in WIDTH_METHODS:
        return isSizeArgumentSmall(args)
    if methodName == "replace" and len(args) >= 2 and type(receiver) is str:
        return len(receiver) * max(1, len(str(args[1]))) <= MAX_BUILT_ITEMS * 10
    return True


def isSizeArgumentSmall(args: list) -> bool:
    """
    Whether every int argument is at most MAX_SIZE_ARGUMENT.

    Parameters:
        Mandatory:
            - args (list): Argument values.
    Returns:
        bool: True when no argument asks for something huge.
    """

    for eachArg in args:
        if type(eachArg) is int and abs(eachArg) > MAX_SIZE_ARGUMENT:
            return False
    return True


def isPowerSmall(base: object, exponent: object) -> bool:
    """
    Whether base ** exponent stays a reasonable size.

    Parameters:
        Mandatory:
            - base (object): Left operand.
            - exponent (object): Right operand.
    Returns:
        bool: True when the result has at most about MAX_SIZE_ARGUMENT bits.
    """

    if type(base) is not int or type(exponent) is not int:
        return True
    if exponent <= 1 or base in (-1, 0, 1):
        return True
    return base.bit_length() * exponent <= MAX_SIZE_ARGUMENT
