import assert from "node:assert/strict"
import test from "node:test"
import { Cause, Effect, Exit, Schema } from "effect"
import { define } from "../src/runtime.js"

const account = Schema.Struct({ active: Schema.Boolean, seats: Schema.Number })

test("replaying one Effect decodes fresh facts and preserves earlier audit records", () => {
  const seen = []
  const observe = (read) => (facts) => {
    assert.ok(Object.isFrozen(facts))
    seen.push(facts)
    return read(facts)
  }
  let ticks = 0
  const clock = { currentTimeMillis: () => ticks++ }
  const engine = define("Allocate", account, [], "allMatches", [
    {
      name: "Active",
      priority: -2,
      when: observe((facts) => facts.active),
      then: observe((facts) => facts.seats),
    },
    {
      name: "Extra",
      priority: 7,
      when: observe((facts) => facts.seats > 1),
      then: observe((facts) => facts.seats - 1),
    },
  ])
  const input = { active: false, seats: 1 }
  const task = engine.run(input, clock)
  assert.deepEqual(seen, [])
  assert.equal(ticks, 0)

  Object.assign(input, { active: true, seats: 3 })
  const first = Effect.runSync(task)
  assert.deepEqual(first.outcome, [3, 2])
  assert.equal(first.trace.priority, -2)
  assert.equal(first.trace.timestamp, 0)
  assert.equal(seen.length, 4)
  for (const facts of seen) assert.equal(facts, first.trace.facts)

  seen.length = 0
  Object.assign(input, { active: false, seats: 1 })
  const second = Effect.runSync(task)
  assert.deepEqual(second.outcome, [])
  assert.equal(second.trace.priority, null)
  assert.equal(second.trace.timestamp, 1)
  assert.equal(ticks, 2)
  assert.equal(seen.length, 2)
  for (const facts of seen) assert.equal(facts, second.trace.facts)
  assert.deepEqual(second.trace.facts, input)
  assert.deepEqual(first.trace.facts, { active: true, seats: 3 })
  assert.deepEqual(
    first.trace.steps.map((step) => step.won),
    [true, true],
  )
  assert.deepEqual(
    second.trace.steps.map((step) => step.won),
    [false, false],
  )
})

test("invalid facts fail before guards, fallback bodies or audit clocks run", () => {
  const calls = []
  const clock = { currentTimeMillis: () => calls.push("clock") }
  const engine = define("Validate", account, [], "firstMatch", [
    {
      name: "Active",
      priority: 1,
      when: (facts) => {
        calls.push("guard")
        return facts.active
      },
      then: () => calls.push("active"),
    },
    { name: "Fallback", priority: 0, then: () => calls.push("fallback") },
  ])
  for (const input of [{ active: true }, { active: false, seats: "1" }, null]) {
    assert.throws(() => engine.decide(input, clock))
    const exit = Effect.runSyncExit(engine.run(input, clock))
    assert.ok(Exit.isFailure(exit) && Cause.hasDies(exit.cause))
    assert.deepEqual(calls, [])
  }
  engine.decide({ active: false, seats: 1 }, clock)
  assert.deepEqual(calls, ["guard", "fallback", "clock"])
})
