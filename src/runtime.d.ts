import type { Effect, Schema } from "effect"
export type Mode = "firstMatch" | "highestPriority" | "allMatches"
export type Clock = { currentTimeMillis(): number }
type Field = { name: string; min?: number; max?: number; values?: readonly (string | boolean)[] }
type Meta = {
  name: string
  priority: number
  reason: string
  line: number
  guard: string
  table?: string
}
type Row<F, D> = Meta & { when?: (facts: F) => boolean; then: (facts: F) => D }
export type Decision<F, D> = {
  outcome: D
  trace: {
    name: string
    mode: Mode
    facts: F
    steps: (Meta & { matched: boolean | null; won: boolean })[]
    priority: number | null
    timestamp?: number
  }
}
export interface Engine<F, D> {
  readonly name: string
  readonly mode: Mode
  readonly fields: readonly Field[]
  /** @throws {never} */
  decide(input: F, clock?: Clock): Decision<F, D>
  run(input: F, clock?: Clock): Effect.Effect<Decision<F, D>>
}
/** @throws {never} */
export function define<F, D, M extends Mode>(
  name: string,
  schema: Schema.Codec<F>,
  fields: Field[],
  mode: M,
  rows: Row<F, D>[],
): Engine<F, M extends "allMatches" ? D[] : D>
