# The RuleVibe language

A `.rule` module is VibeLang with contextual declarations. The compiler copies ordinary lines, including Vibe services, brands, data, functions and imports. Keep a declaration header on a fresh top-level line. A rule, table row or clause occupies one physical line. Use ordinary local functions for longer expressions. Use double-quoted JSON strings for titles and reasons. A trailing semicolon is optional.

## Grammar

```text
module    ::= (vibe-line | fact | outcome | ruleset | scenario | property)*
fact      ::= "export"? "fact" Name "{" schema-fields "}"
outcome   ::= "export"? "outcome" Name "{" data-variants "}"
ruleset   ::= "export"? "ruleset" Name "(" id ":" Fact ")" "->" Outcome "{"
              "mode" ("firstMatch" | "highestPriority" | "allMatches")
              (rule | table)* fallback? "}"
rule      ::= "rule" Name "priority" integer "when" expression "=>" expression "reason" string
fallback  ::= "fallback" "=>" expression "reason" string
table     ::= "table" Name "on" "(" field ("," field)* ")" "{" row+ "}"
row       ::= "(" cell ("," cell)* ")" ("priority" integer)? "=>" expression "reason" string
cell      ::= boolean | string | "_"
scenario  ::= "scenario" string "{" "given" object "expect" expression "}"
property  ::= "property" string "{" "forall" "(" id ":" Fact ")" "assert" expression "}"
```

Place the mode on the header or the following line. Give each closing brace its own line in rulesets and tables. Scenarios and properties fit on one line or use one line per clause and a separate closing brace. Put nested arrows in parentheses in guards. Names are ordinary simple identifiers. The generated module reserves `__rvDefine`, `__scenarioN` and `__propertyN`.

## Data and execution

```rule
fact Order { seats: int where 1..100000; annual: boolean }
outcome Access { Enabled { seats: number }; Upgrade }

ruleset Entitlement(x: Order) -> Access {
  mode firstMatch
  rule ProLimit priority 10 when x.seats > 500 => Access.Upgrade() reason "Pro includes up to 500 seats."
  fallback => Access.Enabled({seats:x.seats}) reason "Within plan limits."
}
scenario "First excess seat" {
  given {seats:501, annual:true}
  expect Access.Upgrade()
}
property "No over-allocation" {
  forall (x: Order)
  assert x.seats <= 500 || Entitlement.decide(x).outcome._tag === "Upgrade"
}
```

Facts lower to exported Vibe `schema` declarations. Declare the schema first. Use semicolons or newlines between fields. A bounded `int where 1..100000` has inclusive endpoints. The engine decodes inputs with Effect Schema and freezes the top-level decoded record. Invalid input fails before rules run. The browser derives controls from bounded integers, booleans and literal string unions. Use flat records of these types for full form and table support. Ordinary Vibe schema types remain available, but arbitrary nested values need a custom editor. Add a Vibe `brand` for a separately named nominal type when identity matters.

Outcomes become exported Vibe `data` declarations. Construct variants with `Access.Upgrade()` and `Access.Enabled({seats: 10})`. Every guard must produce a boolean and every body the declared outcome. A consumer can pattern match on `_tag`. An omitted variant without a default causes EK4701.

From JavaScript after building the example above, run the engine with a fixed logical clock if an audit needs time.

```js
import { Effect } from "effect"
import { Entitlement } from "./dist/access.rule.js"

const input = { seats: 501, annual: true }
const clock = { currentTimeMillis: () => 172800000 }
const decision = await Effect.runPromise(Entitlement.run(input, clock))
console.log(decision.outcome, decision.trace)
```

`run` returns a cold Effect 4 computation. Invalid facts produce a defect on execution. `decide(input, clock?)` is synchronous and expects schema-valid facts. Both call the same evaluator. The clock is optional and explicitly supplied. Omitting it omits the timestamp entirely. Supply a fixed value for repeatable audit times. The trace stores facts, ruleset name, mode, winning priority and source-ordered steps with line, guard, priority, reason, match and selection flags. Replay uses facts against the currently loaded policy. Keep the policy revision with your audit records.

| Mode | Evaluation | Outcome |
| --- | --- | --- |
| `firstMatch` | Stop testing after the first hit. Later guards have `matched: null`. | Single variant |
| `highestPriority` | Check every guard. Larger integer wins. Source order breaks ties among distinct overlapping guards. | Single variant |
| `allMatches` | Apply every matching rule in declaration order, independently against the same facts. | Ordered array, possibly empty |

After a table row matches, later rows in that table have `matched: null` and do not count as evaluated. Only selected bodies execute. A fallback runs only if there are no hits. Its priority is zero. In array mode the summary priority belongs to the first selected event. Each event has its own priority in the trace.

## Tables

A table contributes rows to its enclosing engine. Here is a complete fragment for a fact with `plan: "pro" | "enterprise"` and `annual: boolean`.

```rule
  table AccessGrid on (plan, annual) {
    ("enterprise", true) priority 30 => Access.Enabled({seats:x.seats}) reason "Annual enterprise contract."
    ("enterprise", false) priority 20 => Access.Upgrade() reason "Commitment required."
    ("pro", _) priority 10 => Access.Enabled({seats:x.seats}) reason "Either term qualifies."
  }
```

The checker expands up to 4,096 combinations per table, subtracts covered tuples in order and reports missing or fully covered rows. The first matching row owns its tuple even in priority mode. A wildcard captures only the remaining tuples. An omitted row priority is zero. Other rules can override a matching row in priority mode. Use distinct table names within an engine.

## Checks and boundaries

| Code | Meaning |
| --- | --- |
| RV1001 | Missing single-decision fallback without a literal true rule or complete table, or an uncovered table tuple |
| RV1002 | Repeated rule name, identical tokenized guard at equal priority, or repeated table row |
| RV1003 | Unreachable rule after a terminal first match, clause after fallback, or shadowed or invalid row |
| RV1004 | Ambient access detected in a guard, body or referenced helper |
| RV1005 | Malformed declaration, invalid bounds, priority or table domain |

The analyzer checks structural conflicts. It does not solve arbitrary predicate equivalence. Encode finite alternatives as a table for exhaustive coverage. A static pass rejects known ambient sources including `Date.now`, `Math.random`, clock services and platform globals. It traces local helpers and rejects direct imported dependencies and mutable module captures in rule expressions. This conservative analysis can reject benign names. Arbitrary Vibe modules are executable trusted code. Reflection, custom getters, hidden state or indirect side effects in host code are outside the guarantee. Keep helpers pure, avoid mutation and feed external observations through facts. Never run an untrusted spec as a security sandbox.

## Testing, fuzzing and replay

A scenario targets the nearest preceding engine. The generated descriptor checks both input and expectation types. The CLI runs the Effect and deeply compares the complete outcome. A property names its own fact schema and can refer to any engine. It becomes an `Experimental.Fuzz.run` campaign with `vibe.experimental: ["builtins"]`. A boolean false, failure or defect can be a finding. Only a Passed report succeeds. Use fixed execution budgets for reproducibility.

```sh
node bin/rulevibe.mjs fuzz examples/saas-pricing.rule --runs=5000 --seed=42
node bin/rulevibe.mjs fuzz test/fixtures/bad-stacking.rule
# Append the reported --replay=fuzz1:... to the second command.
```

Preserve the schema, token and dependencies together. A changed generator can yield ReplayMismatch. Use `--property="full title"` to isolate a campaign. The browser JSON replays a single decision, while a fuzz token reconstructs a generated property failure.

## Compiler interface

```js
import { lower } from "rulevibe/lower"
const { code, diagnostics, segments } = lower({fileName:"access.rule", source})
```

This is the synchronous, pure [VIP-84 proposal](https://github.com/smithersai/vibelang/blob/vibe/docs/design/vips/0084-project-file-types.md) interface. Each copied expression segment records one-based source and lowered spans with equal lengths. Line N remains line N. The CLI remaps columns inside segments and uses column 1 for generated scaffolding. Treat any diagnostic as a failed translation.

VibeLang 0.0.16 requires a CLI adapter. Run from the root of a writable ESM project. The adapter exclusively creates temporary `*.rule.vibe` files beside inputs to preserve relative imports, invokes the pinned compiler and cleans them up. `check` uses `--noEmit`. Emitting commands put JS and `.d.vibe.ts` sidecars under `dist/` mirroring source directories. `build` and `explore` also bundle a single offline HTML per input through esbuild. `explore` launches Chromium and writes screenshots in `docs/evidence/`. Set `CHROMIUM_PATH` to select an existing binary. Use `prompt` to print the agent guide.

## Tested diagnostic

<!-- smithers:examples -->
- Two rules cannot have identical guards at the same priority. The compiler reports `RV1002`. [Test](https://github.com/roninjin10/rulevibe/blob/main/test/docs.test.mjs#L23)
<!-- tests 1c5e3c0eed729bc6664189d16e8b4e57b5a45deb7a4d50ba8778e1095f0962e4 -->
<!-- /smithers:examples -->
