"""
Help text for Python keywords (for, while, with ...), from the help() topics Python ships.
"""

import re

from .signatures import trimDocstring

# A help topic opens with its title underlined by "*" characters.
UNDERLINE_RE = re.compile(r"^[*=\-]{3,}$")


def describeKeyword(word: str) -> dict:
    """
    Describe a keyword for the documentation card.

    Parameters:
        Mandatory:
            - word (str): A Python keyword, e.g. "for".
    Returns:
        dict: {name, kind, signature, doc}; doc is "" when Python has no topic for it (True).
    """

    return {"name": word, "kind": "keyword", "signature": word, "doc": readKeywordTopic(word)}


def readKeywordTopic(word: str) -> str:
    """
    Read the help() topic of a keyword, without its title.

    Parameters:
        Mandatory:
            - word (str): A Python keyword.
    Returns:
        str: The topic text cut to the card's length, or "" when there is none.
    """

    # Imported here: pydoc pulls in many modules, and only Ctrl+Q on a keyword needs it.
    try:
        import pydoc
        from pydoc_data import topics
    except ImportError:
        return ""

    entry = pydoc.Helper.keywords.get(word, "")
    topicName = entry
    if isinstance(entry, tuple):
        topicName = entry[0]
    lines = topics.topics.get(topicName, "").splitlines()
    if len(lines) > 1 and UNDERLINE_RE.match(lines[1]):
        lines = lines[2:]

    return trimDocstring("\n".join(lines))
