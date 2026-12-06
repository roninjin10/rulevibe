import { Effect, Schema } from "effect"

// One implementation for the browser, scenarios, campaigns and application code.
export function define(name, schema, fields, mode, rules) {
  const decode = Schema.decodeUnknownSync(schema)
  function decide(input, clock) {
    const facts = Object.freeze(decode(input))
    const steps = []
    const hits = []
    const matchedTables = new Set()
    let fallback
    for (const rule of rules) {
      const { when, then, ...meta } = rule
      if (!when) {
        fallback = rule
        continue
      }
      const evaluated = mode !== "firstMatch" || hits.length === 0
      const matched = evaluated ? !matchedTables.has(rule.table) && when(facts) : null
      if (matched && rule.table) matchedTables.add(rule.table)
      if (matched) hits.push(rule)
      steps.push({ ...meta, matched, won: false })
    }
    if (fallback) {
      const { then, ...meta } = fallback
      steps.push({ ...meta, matched: !hits.length, won: false })
      if (!hits.length) hits.push(fallback)
    }
    // Stable ordering makes source order the tie-break for overlapping predicates.
    if (mode === "highestPriority") hits.sort((a, b) => b.priority - a.priority)
    const winners = mode === "allMatches" ? hits : hits.slice(0, 1)
    for (const step of steps) step.won = winners.some((r) => r.name === step.name)
    const values = winners.map((r) => r.then(facts))
    return {
      outcome: mode === "allMatches" ? values : values[0],
      trace: {
        name,
        mode,
        facts,
        steps,
        priority: winners[0]?.priority ?? null,
        ...(clock ? { timestamp: clock.currentTimeMillis() } : {}),
      },
    }
  }
  return { name, fields, mode, decide, run: (input, clock) => Effect.sync(() => decide(input, clock)) }
}
