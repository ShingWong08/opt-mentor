"""
LineEvaluator's indexing and displays: a[i], a[1:3], [x, y], {k: v}.
"""

import ast

from .safeValues import UNKNOWN, isDeepSafe, isShallowSafe


class DataVisitors:
    """
    Mixed into LineEvaluator; each visitX method takes one node and returns its value or UNKNOWN.
    """

    def visitSubscript(self, node: ast.Subscript) -> object:
        """
        Indexing or slicing built-in data, such as nums[i] or word[1:3].

        Parameters:
            Mandatory:
                - node (ast.Subscript): The subscript.
        Returns:
            object: The item or slice, or UNKNOWN when it can't be taken safely.
        """

        container = self.visit(node.value)
        index = self.visit(node.slice)
        if container is UNKNOWN or index is UNKNOWN or not isShallowSafe(container):
            return UNKNOWN
        if type(index) is not slice and not isDeepSafe(index):
            return UNKNOWN

        try:
            return container[index]
        except (IndexError, KeyError, TypeError, ValueError):
            return UNKNOWN

    def visitSlice(self, node: ast.Slice) -> object:
        """
        The 1:3 or ::2 inside a subscript.

        Parameters:
            Mandatory:
                - node (ast.Slice): The slice.
        Returns:
            object: A slice object, or UNKNOWN when a bound is not an int.
        """

        bounds = []
        for eachNode in (node.lower, node.upper, node.step):
            bound = None
            if eachNode is not None:
                bound = self.visit(eachNode)
            if bound is not None and type(bound) is not int:
                return UNKNOWN
            bounds.append(bound)
        return slice(*bounds)

    def visitList(self, node: ast.List) -> object:
        """
        A list display such as [a, b + 1].

        Parameters:
            Mandatory:
                - node (ast.List): The display.
        Returns:
            object: The list, or UNKNOWN.
        """

        return self.buildItems(node.elts, list)

    def visitTuple(self, node: ast.Tuple) -> object:
        """
        A tuple display such as (a, b + 1).

        Parameters:
            Mandatory:
                - node (ast.Tuple): The display.
        Returns:
            object: The tuple, or UNKNOWN.
        """

        return self.buildItems(node.elts, tuple)

    def visitSet(self, node: ast.Set) -> object:
        """
        A set display such as {a, b + 1}.

        Parameters:
            Mandatory:
                - node (ast.Set): The display.
        Returns:
            object: The set, or UNKNOWN.
        """

        return self.buildItems(node.elts, set)

    def buildItems(self, nodes: list[ast.expr], containerType: type) -> object:
        """
        A list, tuple or set display such as [a, b + 1].

        Parameters:
            Mandatory:
                - nodes (list[ast.expr]): The items.
                - containerType (type): list, tuple or set.
        Returns:
            object: The container, or UNKNOWN.
        """

        items = []
        isKnown = True
        for eachNode in nodes:
            item = self.visit(eachNode)
            if item is UNKNOWN:
                isKnown = False
            items.append(item)
        if not isKnown:
            return UNKNOWN

        try:
            return containerType(items)
        except TypeError:
            # An unhashable item in a set.
            return UNKNOWN

    def visitDict(self, node: ast.Dict) -> object:
        """
        A dict display such as {"name": name}.

        Parameters:
            Mandatory:
                - node (ast.Dict): The display.
        Returns:
            object: The dict, or UNKNOWN when a key or value is not known or ** unpacks into it.
        """

        result = {}
        for eachKeyNode, eachValueNode in zip(node.keys, node.values):
            if eachKeyNode is None:
                # A **mapping unpacked into the display.
                return UNKNOWN
            key = self.visit(eachKeyNode)
            value = self.visit(eachValueNode)
            if key is UNKNOWN or value is UNKNOWN or not isDeepSafe(key):
                return UNKNOWN
            try:
                result[key] = value
            except TypeError:
                # An unhashable key such as a list.
                return UNKNOWN
        return result
