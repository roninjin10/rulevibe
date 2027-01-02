import assert from "node:assert/strict"
import test from "node:test"
import { isDeepStrictEqual } from "node:util"
import { lower } from "../src/lower.mjs"

// Number the four inputs in table order, deliberately reversing the fact fields.
// Each pattern's denotation is explicit, independent of the compiler's cell parser.
const inputs = [
  [false, "a,b"],
  [false, "true"],
  [true, "a,b"],
  [true, "true"],
]
const patterns = [
  ['(false, "a,b")', [0]],
  ['(false, "true")', [1]],
  ['(true, "a,b")', [2]],
  ['(true, "true")', [3]],
  ["(false, _)", [0, 1]],
  ["(true, _)", [2, 3]],
  ['(_, "a,b")', [0, 2]],
  ['(_, "true")', [1, 3]],
  ["(_, _)", [0, 1, 2, 3]],
]

function compile(fields, columns, rows, { mode = "highestPriority", after = [] } = {}) {
  const source = [
    `fact Input { ${fields} }`,
    "outcome Result { Yes; No }",
    "ruleset Decide(x: Input) -> Result {",
    `  mode ${mode}`,
    `  table Grid on (${columns}) {`,
    ...rows.map((row, i) => `    ${row} priority ${i} => Result.Yes() reason "Hit."`),
    "  }",
    ...after,
    "}",
  ].join("\n")
  return lower({ fileName: "grid.rule", source }).diagnostics
}

test("a literal underscore and wildcard remain distinct in either column", () => {
  for (const quote of ['"', "'"]) {
    const literal = quote + "_" + quote
    for (const first of [true, false]) {
      const columns = first ? "label, flag" : "flag, label"
      const row = first ? "(" + literal + ", _)" : "(_, " + literal + ")"
      const fields = 'label: "_" | "other"; flag: boolean'
      assert.deepEqual(compile(fields, columns, [row, "(_, _)"]), [])
      const repeated = compile(fields, columns, [row, row, "(_, _)"])
      assert.deepEqual(
        repeated.map(({ code, line }) => [code, line]),
        [
          ["RV1002", 7],
          ["RV1003", 7],
          ["RV1002", 7],
        ],
      )
    }
  }
})

test("the row separator inside a literal cannot merge distinct cell boundaries", () => {
  const fields = 'a: "x / y" | "x"; b: "z" | "y / z"'
  const rows = ['("x / y", "z")', '("x", "y / z")', "(_, _)"]
  assert.deepEqual(compile(fields, "a, b", rows), [])
})

function* tables(prefix = []) {
  for (const pattern of patterns) {
    const rows = [...prefix, pattern]
    yield rows
    if (rows.length < 4) yield* tables(rows)
  }
}

function uncoveredTuple({ message }) {
  const start = message.indexOf("[")
  assert.notEqual(start, -1, message)
  return JSON.parse(message.slice(start))
}

test("diagnostics agree with the first matching row for every one- to four-row grid", () => {
  let checked = 0
  for (const rows of tables()) {
    // A tuple belongs to its first matching row, even when a later row has higher priority.
    const owners = inputs.map((_, id) => rows.findIndex(([, ids]) => ids.includes(id)))
    const expected = new Set()
    for (const [i, row] of rows.entries()) {
      if (rows.indexOf(row) !== i) expected.add(`RV1002@${6 + i}`)
      if (!owners.includes(i)) expected.add(`RV1003@${6 + i}`)
    }
    const end = 6 + rows.length
    if (owners.includes(-1)) {
      expected.add(`RV1001@${end}`) // Incomplete table.
      expected.add(`RV1001@${end + 1}`) // No other rule or fallback makes the engine total.
    }
    const cells = rows.map(([pattern]) => pattern)
    const diagnostics = compile('plan: "a,b" | "true"; enabled: boolean', "enabled, plan", cells)
    // Repeating a row can also repeat its generated name. Compare codes per line.
    const actual = new Set(diagnostics.map(({ code, line }) => `${code}@${line}`))
    assert.deepEqual(actual, expected, cells.join(" → "))
    if (owners.includes(-1)) {
      const witness = uncoveredTuple(diagnostics.find((d) => d.line === end))
      const missing = inputs.filter((_, i) => owners[i] === -1)
      assert.ok(
        missing.some((tuple) => isDeepStrictEqual(tuple, witness)),
        JSON.stringify({ cells, witness, missing }),
      )
    }
    checked++
  }
  assert.equal(checked, 7380) // 9 + 9² + 9³ + 9⁴, including repeated patterns.
})

test("only firstMatch makes a rule after a complete table unreachable", () => {
  const after = ['  rule Override priority 10 when x.enabled => Result.No() reason "Override."']
  for (const mode of ["firstMatch", "highestPriority", "allMatches"]) {
    const diagnostics = compile("enabled: boolean", "enabled", ["(false)", "(_)"], { mode, after })
    assert.deepEqual(
      diagnostics.map(({ code, line }) => [code, line]),
      mode === "firstMatch" ? [["RV1003", 9]] : [],
      mode,
    )
  }
})

test("the table budget admits 4,096 combinations and rejects 4,097 even for a wildcard", () => {
  const literals = (n) => Array.from({ length: n }, (_, i) => `"v${i}"`).join(" | ")
  const grid = (a, b) => compile(`a: ${literals(a)}; b: ${literals(b)}`, "a, b", ["(_, _)"])
  assert.deepEqual(grid(16, 256), [])
  assert.deepEqual(
    grid(17, 241).map(({ code, line }) => [code, line]),
    [["RV1005", 5]],
  )
})

test("at the limit a single uncovered tuple still needs a row", () => {
  const columns = Array.from({ length: 12 }, (_, i) => "flag" + i)
  const fields = columns.map((name) => name + ": boolean").join("; ")
  // Each row covers the inputs with a false bit at one position. Only all-true survives.
  const rows = columns.map(
    (name) => "(" + columns.map((column) => (column === name ? "false" : "_")).join(", ") + ")",
  )
  const open = compile(fields, columns.join(", "), rows)
  assert.deepEqual(
    open.map(({ code, line }) => [code, line]),
    [
      ["RV1001", 18],
      ["RV1001", 19],
    ],
  )
  assert.deepEqual(uncoveredTuple(open[0]), Array(12).fill(true))
  const last = "(" + Array(12).fill("true").join(", ") + ")"
  assert.deepEqual(compile(fields, columns.join(", "), [...rows, last]), [])
})
