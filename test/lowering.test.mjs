import test from "node:test"
import assert from "node:assert/strict"
import { lower } from "../src/lower.mjs"

const compile = (source) => lower({ fileName: "test.rule", source })
const policy = (guard) => `fact Order { code: string; annual: boolean }
outcome Access { Allow; Deny }
ruleset Entitlement(x: Order) -> Access {
  mode firstMatch
  rule First priority 10 when ${guard} => Access.Allow() reason "Matched."
  fallback => Access.Deny() reason "Otherwise."
}
`

for (const line of [
  String.raw`const OPEN = /\(/`,
  String.raw`const EQUAL = /=\{/`,
  "const QUOTES = /[\"'`]/",
  "const half = (n: number) => (n / (2)) / 1",
  "const first = (a: number[]) => (a[0]! / (2)) / 1",
])
  test("declarations lower after " + line, () => {
    const { code, diagnostics } = compile(line + "\n" + policy("x.annual"))
    assert.deepEqual(diagnostics, [])
    assert.equal(code.split("\n")[0], line)
    assert.match(code, /export schema Order/)
    assert.match(code, /__rvDefine</)
  })

test("regex brackets stay opaque inside guards", () => {
  for (const guard of [String.raw`/\(/.test(x.code)`, "!/[)]/.test(x.code)"]) {
    const { code, diagnostics } = compile(policy(guard))
    assert.deepEqual(diagnostics, [])
    assert.ok(code.includes("boolean => (" + guard + ")"))
  }
})

test("string literals keep their field delimiters", () => {
  const fields = [`ratio: "1:1" | "16:9"`, `pair: "a;b" | 'c:d'`]
  for (const body of [" " + fields.join("; ") + " ", "\n" + fields.join("\n") + "\n"]) {
    const { code, diagnostics } = compile(`fact Image {${body}}
outcome Crop { Square; Wide }
ruleset Choose(x: Image) -> Crop {
  mode highestPriority
  table Shapes on (ratio, pair) {
    ("1:1", _) => Crop.Square() reason "Square."
    ("16:9", "a;b") => Crop.Wide() reason "Wide, first pair."
    ("16:9", "c:d") => Crop.Wide() reason "Wide, second pair."
  }
}
`)
    assert.deepEqual(diagnostics, [])
    assert.ok(
      code.includes('[{"name":"ratio","values":["1:1","16:9"]},{"name":"pair","values":["a;b","c:d"]}]'),
    )
  }
})

test("a shadowing local cannot hide an ambient helper", () => {
  const helper = "function roll() { return Math.random() > 0.5 }"
  const other = "function other() { const roll = 1; return roll }"
  for (const prefix of [helper + "\n" + other, other + "\n" + helper]) {
    const { diagnostics } = compile(prefix + "\n" + policy("roll()"))
    assert.deepEqual(
      diagnostics.map((d) => d.code),
      ["RV1004"],
    )
  }
})

test("ambient locals in unrelated scopes do not taint a pure module helper", () => {
  const helper = "const roll = () => true"
  const other = "function other() { const roll = Math.random(); return roll }"
  for (const prefix of [helper + "\n" + other, other + "\n" + helper])
    assert.deepEqual(compile(prefix + "\n" + policy("roll()")).diagnostics, [])
})
