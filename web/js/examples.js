// Curated Python examples demonstrating recursion, aliasing, OOP, closures, and test debugging.

export const EXAMPLE_TOPICS = ["All", "Basics", "Recursion", "Data Structures", "OOP", "Testing"];

export const CURATED_EXAMPLES = [
  {
    id: "factorial",
    title: "factorial.py",
    name: "Recursive Factorial",
    topic: "Recursion",
    description: "Watch stack frames unroll as factorial(4) recurses and returns each product.",
    code: `def factorial(n):
    if n <= 1:
        return 1
    return n * factorial(n - 1)


result = factorial(4)
print(f"4! = {result}")
`,
    rawInputs: [],
    testCases: [],
  },
  {
    id: "aliasing",
    title: "aliasing.py",
    name: "List Aliasing vs Copy",
    topic: "Data Structures",
    description: "See how two variables point to the exact same heap list while slice copy creates a second object.",
    code: `original = [10, 20, 30]
alias = original
cloned = original[:]

alias.append(40)
cloned[0] = 99

print("original:", original)
print("cloned:", cloned)
`,
    rawInputs: [],
    testCases: [],
  },
  {
    id: "linked-list",
    title: "linked_list.py",
    name: "Reverse a Linked List",
    topic: "OOP",
    description: "Trace Node object references as prev, curr, and nxt rewire links in place.",
    code: `class Node:
    def __init__(self, value, nxt=None):
        self.value = value
        self.next = nxt


head = Node("A", Node("B", Node("C")))
prev = None
curr = head

while curr is not None:
    nxt = curr.next
    curr.next = prev
    prev = curr
    curr = nxt

head = prev
`,
    rawInputs: [],
    testCases: [],
  },
  {
    id: "closures",
    title: "closure.py",
    name: "Closures & Enclosing Scope",
    topic: "Recursion",
    description: "Observe how make_counter keeps its enclosing frame alive as a closure parent.",
    code: `def make_counter(start):
    count = start

    def increment(step=1):
        nonlocal count
        count += step
        return count

    return increment


counter = make_counter(10)
print(counter())
print(counter(5))
`,
    rawInputs: [],
    testCases: [],
  },
  {
    id: "word-freq",
    title: "word_freq.py",
    name: "Dictionary Frequency Counter",
    topic: "Data Structures",
    description: "Step through dictionary mutations while tallying words from a sentence.",
    code: `sentence = "python traces python memory step by step"
counts = {}

for word in sentence.split():
    counts[word] = counts.get(word, 0) + 1

top_word = max(counts, key=counts.get)
print(f"Most frequent: {top_word} ({counts[top_word]}x)")
`,
    rawInputs: [],
    testCases: [],
  },
  {
    id: "insertion-sort",
    title: "insertion_sort.py",
    name: "Insertion Sort In-Place",
    topic: "Basics",
    description: "Inspect index swaps and partial sorted prefixes during insertion sort.",
    code: `def insertion_sort(items):
    for index in range(1, len(items)):
        key = items[index]
        pos = index - 1
        while pos >= 0 and items[pos] > key:
            items[pos + 1] = items[pos]
            pos -= 1
        items[pos + 1] = key


numbers = [7, 3, 5, 2, 6]
insertion_sort(numbers)
print(numbers)
`,
    rawInputs: [],
    testCases: [],
  },
  {
    id: "generator",
    title: "fibonacci_gen.py",
    name: "Fibonacci Generator",
    topic: "Basics",
    description: "Inspect a suspended generator object yielding Fibonacci numbers lazily.",
    code: `def fibonacci(limit):
    first, second = 0, 1
    for _ in range(limit):
        yield first
        first, second = second, first + second


seq = fibonacci(6)
collected = list(seq)
print(collected)
`,
    rawInputs: [],
    testCases: [],
  },
  {
    id: "interactive-input",
    title: "greeting_input.py",
    name: "Interactive input() Flow",
    topic: "Basics",
    description: "Demonstrates queued and interactive input() prompts during execution.",
    code: `name = input("Your name: ")
year = int(input("Birth year: "))
age = 2026 - year
print(f"Hello, {name}! Around {age} years old.")
`,
    rawInputs: ["Ada", "2004"],
    testCases: [],
  },
  {
    id: "test-debug",
    title: "is_even_bug.py",
    name: "Bug Hunt with Test Cases",
    topic: "Testing",
    description: "Pre-loaded with 3 test assertions; visualize the failing test to spot the bug.",
    code: `def is_even(n):
    # Bug: fails for 0 and negative even integers!
    return n % 2 == 0 and n > 0
`,
    rawInputs: [],
    testCases: [
      "assert is_even(4) is True\nprint('4 passed')",
      "assert is_even(7) is False\nprint('7 passed')",
      "assert is_even(0) is True, '0 should be even!'",
    ],
  },
];

/**
 * Find a curated example by its ID, returning the default factorial example if missing.
 *
 * Parameters:
 *     Mandatory:
 *         - exampleId (string): Example identifier slug.
 * Returns:
 *     object: Example definition object.
 */
export function findExampleById(exampleId) {
  for (const eachExample of CURATED_EXAMPLES) {
    if (eachExample.id === exampleId) {
      return eachExample;
    }
  }
  return CURATED_EXAMPLES[0];
}
