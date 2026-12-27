import test from "node:test"
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { Effect, Schema } from "effect"
import { lower } from "../src/lower.mjs"
import { define } from "../src/runtime.js"

const fixture = (name) => "test/fixtures/bad-" + name + ".rule"
const source = (file) => readFileSync(file, "utf8")
const compile = (source) => lower({ fileName: "test.rule", source })
function failure(...args) {
  const r = spawnSync(process.execPath, ["bin/rulevibe.mjs", ...args], { encoding: "utf8" })
  assert.equal(r.status, 1, r.stdout + r.stderr)
  return r.stdout + r.stderr
}
for (const [name, n] of Object.entries({
  fallback: 1,
  duplicate: 2,
  conflict: 2,
  unreachable: 3,
  ambient: 4,
  coverage: 1,
  shadow: 3,
})) {
  test(name + " reports RV100" + n, () => {
    const { diagnostics } = compile(source(fixture(name)))
    assert.ok(diagnostics.some((d) => d.code === "RV100" + n && d.line > 3))
    if (name === "ambient")
      assert.deepEqual(
        diagnostics.map((d) => d.line),
        [5, 6],
      )
  })
}
test("source coordinates survive both compilers", () => {
  const out = failure("check", fixture("type"), fixture("match"))
  assert.match(out, /bad-type.rule:5:33: error TS2339/)
  assert.match(out, /bad-match.rule:8:\d+: error EK4701/)
})
test("segments copy exact text, even on CRLF", () => {
  const input = source("examples/saas-pricing.rule").replaceAll("\n", "\r\n")
  const a = compile(input)
  assert.deepEqual(a, compile(input))
  assert.equal(input.split("\n").length, a.code.split("\n").length)
  const slice = (str, p) => str.split("\n")[p.line - 1].slice(p.column - 1, p.column - 1 + p.length)
  assert.ok(a.segments.length > 20)
  for (const s of a.segments) assert.equal(slice(input, s.source), slice(a.code, s.lowered))
})
test("Vibe names, literals and comments are contextual", () => {
  const v =
    "const rule = (fact: number) => fact\n/*\nfact Fake { n: int }\n*/\nconst table = `hello\noutcome Fake { No }\n`\nexport effect function scenario() { return rule(1) }"
  assert.equal(compile(v).code, v)
})
test("ambient access through local helpers is rejected", () => {
  const s =
    "function wobble() { return Math.random() > 0 }\n" +
    source(fixture("type")).replace("x.flga", "wobble()")
  assert.equal(compile(s).diagnostics[0].code, "RV1004")
})
test("firstMatch skips later guards, records explicit time and rejects invalid input", () => {
  const row = {
    name: "First",
    when: (x) => x.ok,
    then: () => 1,
    priority: 2,
    reason: "ok",
    guard: "ok",
    line: 1,
  }
  const e = define("Demo", Schema.Struct({ ok: Schema.Boolean }), [], "firstMatch", [
    row,
    { ...row, name: "Second", when: () => assert.fail("evaluated after winner") },
  ])
  const a = Effect.runSync(e.run({ ok: true }, { currentTimeMillis: () => 1234 }))
  assert.equal(a.trace.timestamp, 1234)
  assert.equal(a.trace.steps[1].matched, null)
  assert.equal(a.outcome, 1)
  assert.deepEqual(e.decide({ ok: true }), Effect.runSync(e.run({ ok: true })))
  assert.throws(() => Effect.runSync(e.run({ ok: 1 })))
})
test("the pricing loophole shrinks and replays against the same schema", () => {
  const report = failure("fuzz", fixture("stacking"))
  assert.match(report, /ReturnedFalse.*"seats":501,.*shrinks [1-9]/)
  const token = report.match(/--replay=fuzz1:\S+/)[0]
  const again = failure("fuzz", fixture("stacking"), token)
  assert.match(again, /Falsified.*Replay/)
  assert.match(again, /"seats":501,/)
})

test("wildcard rows only claim combinations left by earlier rows", () => {
  const r = { then: () => 1, when: () => true, table: "A", name: "Exact", priority: 1 }
  const e = define("Demo", Schema.Boolean, [], "highestPriority", [
    r,
    { ...r, name: "Rest", priority: 9, then: () => 2 },
  ])
  const { outcome, trace } = e.decide(true)
  assert.equal(outcome, 1)
  assert.deepEqual(trace.steps.map((s) => s.matched), [true, null])
  assert.equal(trace.steps.filter((s) => s.matched !== null).length, 1)
})
test("aliases, mutable captures and computed random access are rejected", () => {
  for (const [prefix, guard] of [
    ["const m = Math", "m.random() > 0"],
    ["let flag = false", "flag"],
    ["let { enabled } = config", "enabled"],
    ["let { options: [, { enabled: active }] } = config", "active"],
    ['import { flip } from "./external.js"', "flip()"],
    ["", 'Math["ran"+"dom"]() > 0'],
  ]) {
    const a = compile(prefix + "\n" + source(fixture("type")).replace("x.flga", guard))
    assert.equal(a.diagnostics[0]?.code, "RV1004", guard)
  }
})
test("multiple clauses preserve their own source lines", () => {
  const a = compile(
    source(fixture("type")).replace("x.flga", "x.flag") +
      '\nscenario "Simple" {\n given {flag:true}\n expect ResultCode.Yes()\n}\nproperty "Truth" {\n forall (x: Input)\n assert x.flag || !x.flag\n}',
  )
  assert.deepEqual(a.diagnostics, [])
  assert.match(a.code, /given: \{flag:true\},\n expected: ResultCode.Yes/)
  assert.match(
    a.code,
    /Experimental.Fuzz.run\(Input,.*\n assert|Experimental.Fuzz.run\(Input,.*\n x.flag/,
  )
})

test("passthrough lines and short literals map to the original tokens", () => {
  const s = "const fact = true\n" + source(fixture("type")).replace("x.flga", "true")
  const lowered = compile(s)
  assert.ok(lowered.segments.some((t) => t.source.line === 1 && t.source.length === 17))
  const guard = lowered.segments.find((t) => t.source.line === 6 && t.source.length === 4)
  assert.equal(guard.source.column, s.split("\n")[5].indexOf("true") + 1)
  assert.equal(guard.lowered.column, lowered.code.split("\n")[5].indexOf("true") + 1)
})

test("allMatches preserves rule order and uses fallback when no rule matches", () => {
  const e = define("Demo", Schema.Number, [], "allMatches", [
    { name: "Positive", priority: 1, when: (x) => x > 0, then: () => "positive" },
    { name: "AtLeastTwo", priority: 9, when: (x) => x >= 2, then: () => "at least two" },
    { name: "Fallback", priority: 0, then: () => "fallback" },
  ])
  assert.deepEqual(e.decide(2).outcome, ["positive", "at least two"])
  assert.deepEqual(e.decide(0).outcome, ["fallback"])
})

test("highestPriority breaks ties between overlapping guards in source order", () => {
  const positive = { name: "Positive", priority: 5, when: (x) => x > 0, then: () => "positive" }
  const even = { name: "Even", priority: 5, when: (x) => x % 2 === 0, then: () => "even" }
  const fallback = { name: "Fallback", priority: 0, then: () => "fallback" }
  for (const [first, second] of [[positive, even], [even, positive]]) {
    const decision = define("Demo", Schema.Number, [], "highestPriority", [first, second, fallback]).decide(2)
    assert.equal(decision.outcome, first.then())
    assert.deepEqual(decision.trace.steps.map((step) => step.won), [true, false, false])
  }
})

test("direct definitions mark the selected row even when labels repeat", () => {
  const rules = [
    { name: "Same", priority: 1, when: (x) => x >= 1, then: () => "first" },
    { name: "Same", priority: 2, when: (x) => x >= 2, then: () => "second" },
    { name: "Same", priority: 0, then: () => "fallback" },
  ]
  for (const [mode, input, outcome, won] of [
    ["highestPriority", 2, "second", [false, true, false]],
    ["firstMatch", 2, "first", [true, false, false]],
    ["allMatches", 2, ["first", "second"], [true, true, false]],
    ["allMatches", 0, ["fallback"], [false, false, true]],
  ]) {
    const decision = define("Demo", Schema.Number, [], mode, rules).decide(input)
    assert.deepEqual(decision.outcome, outcome)
    assert.deepEqual(decision.trace.steps.map((step) => step.won), won)
  }
})

test("the scenario CLI distinguishes missed, winning and skipped table rows", () => {
  const r = spawnSync(process.execPath, ["bin/rulevibe.mjs", "test", "examples/underwriting.rule"], {
    encoding: "utf8",
    timeout: 30000,
  })
  assert.equal(r.status, 0, r.stderr)
  const clinical = r.stdout.split("· Clinical review ")[1]?.split(/\r?\nexamples\//)[0]
  assert.ok(clinical, r.stdout)
  assert.match(clinical, /"_tag":"Referred"/)
  const rows = [...clinical.matchAll(/^\s*(\w+) Controls · (\w+) \/ (true|false)/gm)]
  assert.deepEqual(rows.map((row) => row.slice(1)), [
    ["MISS", "retail", "true"],
    ["MISS", "retail", "false"],
    ["WIN", "health", "true"],
    ["SKIP", "health", "false"],
    ["SKIP", "finance", "true"],
    ["SKIP", "finance", "false"],
  ])
})

test("lower emits diagnostics for each invalid module without printing partial code", () => {
  const r = spawnSync(process.execPath, [
    "bin/rulevibe.mjs", "lower", "examples/underwriting.rule", fixture("ambient"), fixture("duplicate"),
  ], { encoding: "utf8" })
  assert.equal(r.status, 1)
  assert.equal(r.stdout, "")
  assert.match(r.stderr, /bad-ambient\.rule:5 RV1004/)
  assert.match(r.stderr, /bad-ambient\.rule:6 RV1004/)
  assert.match(r.stderr, /bad-duplicate\.rule:\d+ RV1002/)
})
