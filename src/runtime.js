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
      const evaluated =
        (mode !== "firstMatch" || hits.length === 0) && !matchedTables.has(rule.table)
      const matched = evaluated ? when(facts) : null
      if (matched && rule.table) matchedTables.add(rule.table)
      const step = { ...meta, matched, won: false }
      steps.push(step)
      if (matched) hits.push({ rule, step })
    }
    if (fallback) {
      const { then, ...meta } = fallback
      const step = { ...meta, matched: !hits.length, won: false }
      steps.push(step)
      if (!hits.length) hits.push({ rule: fallback, step })
    }
    // Stable ordering makes source order the tie-break for overlapping predicates.
    if (mode === "highestPriority") hits.sort((a, b) => b.rule.priority - a.rule.priority)
    const winners = mode === "allMatches" ? hits : hits.slice(0, 1)
    // Direct callers can reuse a label. Mark the row that supplied each outcome.
    for (const { step } of winners) step.won = true
    const values = winners.map(({ rule }) => rule.then(facts))
    return {
      outcome: mode === "allMatches" ? values : values[0],
      trace: {
        name,
        mode,
        facts,
        steps,
        priority: winners[0]?.rule.priority ?? null,
        ...(clock ? { timestamp: clock.currentTimeMillis() } : {}),
      },
    }
  }
  return { name, fields, mode, decide, run: (input, clock) => Effect.sync(() => decide(input, clock)) }
}
