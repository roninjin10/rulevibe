// Generated rulesets checked against a declarative oracle, with guard calls observed directly.
import test from "node:test"
import assert from "node:assert/strict"
import { Effect, Schema } from "effect"
import { define } from "../src/runtime.js"

const replaySeed = process.env.TRACE_SEED
const seeds =
  replaySeed === undefined ? Array.from({ length: 200 }, (_, i) => i + 1) : [Number(replaySeed)]

// mulberry32: each ruleset depends only on its own seed, so one seed replays alone.
function generator(seed) {
  let state = seed
  return (n) => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * n)
  }
}

// Closed intervals on a small domain overlap often, and a full sweep visits both sides of every edge.
function generate(seed) {
  const int = generator(seed)
  const rows = Array.from({ length: 2 + int(6) }, (_, i) => {
    const lo = int(9)
    const table = [undefined, "A", "B"][int(3)]
    return { name: "R" + i, priority: int(3), table, lo, hi: lo + int(4) }
  })
  // The highest priority and an arbitrary position must not let the fallback preempt a match.
  return { rows, fallback: { name: "Fallback", priority: 99 }, position: int(rows.length + 1) }
}

function expectedDecision({ rows, fallback }, mode, x) {
  const contains = (row) => row.lo <= x && x <= row.hi
  const skipped = (row, i) =>
    rows
      .slice(0, i)
      .some((r) => contains(r) && (mode === "firstMatch" || (r.table && r.table === row.table)))
  const matched = rows.map((row, i) => (skipped(row, i) ? null : contains(row)))
  const hits = rows.filter((_, i) => matched[i])
  const top = Math.max(...hits.map((row) => row.priority))
  const selected = {
    firstMatch: hits.slice(0, 1),
    highestPriority: hits.filter((row) => row.priority === top).slice(0, 1),
    allMatches: hits,
  }[mode]
  const winners = hits.length ? selected : [fallback]
  const values = winners.map((row) => row.name + "@" + x)
  const steps = rows.map((row, i) => ({ ...row, matched: matched[i], won: winners.includes(row) }))
  steps.push({ ...fallback, matched: !hits.length, won: !hits.length })
  return {
    outcome: mode === "allMatches" ? values : values[0],
    trace: { name: "Generated", mode, facts: x, steps, priority: winners[0].priority },
    calls: [
      ...rows.filter((_, i) => matched[i] !== null).map((row) => "when " + row.name),
      ...winners.map((row) => "then " + row.name),
    ],
    situations: {
      fallback: !hits.length,
      "skipped overlap": rows.some((row, i) => matched[i] === null && contains(row)),
      "several hits": hits.length > 1,
      "priority tie": hits.filter((row) => row.priority === top).length > 1,
    },
  }
}

for (const [mode, required] of Object.entries({
  firstMatch: ["fallback", "skipped overlap"],
  highestPriority: ["fallback", "skipped overlap", "several hits", "priority tie"],
  allMatches: ["fallback", "skipped overlap", "several hits"],
})) {
  test(mode + " traces agree with observed guard calls across generated overlaps", () => {
    const seen = new Set()
    for (const seed of seeds) {
      const ruleset = generate(seed)
      let calls = []
      const rules = ruleset.rows.map((row) => ({
        ...row,
        when: (x) => {
          calls.push("when " + row.name)
          return row.lo <= x && x <= row.hi
        },
      }))
      rules.splice(ruleset.position, 0, { ...ruleset.fallback })
      for (const rule of rules)
        rule.then = (x) => {
          calls.push("then " + rule.name)
          return rule.name + "@" + x
        }
      // One definition serves the whole sweep, so state leaking between decisions also fails.
      const engine = define("Generated", Schema.Number, [], mode, rules)
      for (let x = -1; x <= 12; x++) {
        calls = []
        const { situations, ...expected } = expectedDecision(ruleset, mode, x)
        try {
          assert.deepEqual({ ...engine.decide(x), calls }, expected)
        } catch (cause) {
          const command = `TRACE_SEED=${seed} node --test test/trace.test.mjs`
          const detail = JSON.stringify({ mode, x, ...ruleset })
          throw new Error(`Replay: ${command}\n${detail}`, { cause })
        }
        for (const [name, present] of Object.entries(situations)) if (present) seen.add(name)
      }
    }
    // Guard against a generator change that quietly stops producing the interesting cases.
    if (replaySeed === undefined)
      for (const name of required) assert.ok(seen.has(name), `${mode} never generated: ${name}`)
  })
}

test("an empty decision runs lazily and timestamps each evaluation", () => {
  const engine = define("Empty", Schema.Number, [], "highestPriority", [])
  const task = engine.run(12, { currentTimeMillis: Date.now })
  const before = Date.now()
  const result = Effect.runSync(task)
  const again = Effect.runSync(task)
  assert.ok(before <= result.trace.timestamp && result.trace.timestamp <= again.trace.timestamp)
  assert.ok(again.trace.timestamp <= Date.now())
  assert.notEqual(result.trace, again.trace)
  assert.equal(result.outcome, undefined)
  assert.equal(result.trace.priority, null)
  assert.deepEqual(result.trace.steps, [])
})
