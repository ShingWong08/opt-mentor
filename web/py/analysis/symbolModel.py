"""
The symbol tables static analysis builds from one file.
"""

from dataclasses import dataclass, field


@dataclass(slots=True)
class FunctionInfo:
    """A def in the file: its signature as written and its docstring."""

    name: str
    signature: str
    doc: str


@dataclass(slots=True)
class ClassInfo:
    """A class in the file, and what its instances can reach."""

    name: str
    signature: str
    doc: str
    # Base classes as written, e.g. ["Animal", "list"].
    bases: list[str] = field(default_factory = list)
    methods: dict[str, FunctionInfo] = field(default_factory = dict)
    # Class and instance attributes (self.name = ...) with their type name, "" when unknown.
    attributes: dict[str, str] = field(default_factory = dict)


@dataclass(slots=True)
class Scope:
    """A module, class, function or lambda body and the names bound in it."""

    kind: str
    startLine: int
    endLine: int
    # Name -> kind: "function", "class", "module", "variable" or "param".
    names: dict[str, str] = field(default_factory = dict)
    # For a method: its class, and the parameter that holds the instance (usually "self").
    className: str = ""
    selfName: str = ""


@dataclass(slots=True)
class Symbols:
    """Everything known about one file's names."""

    # Every def, methods included, by name.
    functions: dict[str, FunctionInfo] = field(default_factory = dict)
    classes: dict[str, ClassInfo] = field(default_factory = dict)
    # Local name -> module: "import numpy as np" gives {"np": "numpy"}.
    modules: dict[str, str] = field(default_factory = dict)
    # Local name -> "module.name": "from math import sqrt" gives {"sqrt": "math.sqrt"}.
    importedNames: dict[str, str] = field(default_factory = dict)
    # Variable -> type name: a builtin ("list"), a class in the file ("Dog") or "module.Class".
    varTypes: dict[str, str] = field(default_factory = dict)
    # Variable -> the type of its items: words = ["a", "b"] gives {"words": "str"}.
    elementTypes: dict[str, str] = field(default_factory = dict)
    # Outer scopes before the scopes inside them.
    scopes: list[Scope] = field(default_factory = list)
