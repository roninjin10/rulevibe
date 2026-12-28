# RuleVibe

[![CI](https://github.com/roninjin10/rulevibe/actions/workflows/ci.yml/badge.svg)](https://github.com/roninjin10/rulevibe/actions/workflows/ci.yml)

Write a decision once. Run the same rules in an Effect service, a property campaign and an offline browser inspector. Each decision records the inputs, evaluated conditions, winning rules, priorities, source lines and reasons.

**Try it without a toolchain.** Save an HTML file and open it locally. Choose a scenario, change a fact, then expand **Replay JSON** to rerun a saved decision.

| Download the Explorer | Try this | Source |
| --- | --- | --- |
| [SaaS pricing](https://github.com/roninjin10/rulevibe/raw/refs/heads/main/docs/explorers/saas-pricing.html) | Switch 750 seats from Enterprise to Pro. See the seat cap outrank the discounts. | [Pricing](examples/saas-pricing.rule) |
| [Cyber underwriting](https://github.com/roninjin10/rulevibe/raw/refs/heads/main/docs/explorers/underwriting.html) | Turn off MFA for a financial firm. Follow the highlighted table row and the override. | [Underwriting](examples/underwriting.rule) |
| [Tactical combat](https://github.com/roninjin10/rulevibe/raw/refs/heads/main/docs/explorers/card-combat.html) | Set HP to 1. Lethal damage prevents the counter and records overkill. | [Combat](examples/card-combat.rule) |

![Pricing decision and trace](docs/evidence/saas-pricing.png)

## Your first policy

Save as `access.rule` in this checkout. Ordinary VibeLang expressions, helper functions and exhaustive matches work alongside domain declarations.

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

With Node 26.15.1 and npm, run these commands from the project root.

```sh
npm ci
node bin/rulevibe.mjs lower access.rule
node bin/rulevibe.mjs check access.rule
node bin/rulevibe.mjs test access.rule
node bin/rulevibe.mjs fuzz access.rule
node bin/rulevibe.mjs build access.rule
# Open dist/access.html or import dist/access.rule.js
```

## Finding a real pricing loophole

An annual order above 500 seats earns 35 percentage points. A nonprofit gets 25 more and a startup gets 20. Each credit looks reasonable in isolation. Combining them gives an 80% discount against a 60% ceiling.

```sh
node bin/rulevibe.mjs fuzz test/fixtures/bad-stacking.rule
```

The [deliberately broken policy](test/fixtures/bad-stacking.rule) exits with status 1. VibeLang 0.0.16 produced this finding on seed 17.

```text
Falsified No stacking above 60% · 6 executions · seed 17 Findings
ReturnedFalse initial {"seats":9665,"annual":true,"nonprofit":true,"startup":true} → {"seats":501,"annual":true,"nonprofit":true,"startup":true} shrinks 8
--replay=fuzz1:WzE2LDMsZmFsc2UsMjMzODU3MjUzNCwiTEc4NjJYVFB2UmdicnppbWQxWUpNcnZlNGVNIiwzMTYwMzY5NDE1LCIiLFsxLDAsMCwwLDIsMSwwLDJdLCJSZXR1cm5lZEZhbHNlIl0
```

Append the last line to the command to replay. The [fixed policy](examples/saas-pricing.rule) caps each marginal rate. It charges the lower price only on seats in the new band, so crossing a threshold cannot reduce the invoice for previous seats.

## Verification

```sh
npm run check && npm run build
npm run verify && npm test && npm run fuzz
node test/exhaustive.mjs
npx playwright install --with-deps --only-shell chromium
npm run explore
```

CI runs 11 exact scenarios and five seeded campaigns of 2,000 executions each. The independent finite-domain test visits all 2,400,000 account combinations and all 33,000 cyber applications. It checks price increments, plan access, prohibited risks and unique table matches. The combat properties use sampled inputs. A passing campaign alone cannot establish a universal theorem.

Playwright opens the bundles offline, edits controls, checks outcomes, reruns JSON, tests mobile width and rejects console or page errors. The workflow publishes HTML and PNG artifacts.

![Underwriting matrix and priority trace](docs/evidence/underwriting.png)
![All combat phases in source order](docs/evidence/card-combat.png)

Read the [language reference](docs/language.md) and [agent guide](SKILL.md). The example policies are fictional. MIT licensed.

## Tested diagnostic

<!-- smithers:examples -->
- Two rules cannot have identical guards at the same priority. The compiler reports `RV1002`. [Test](https://github.com/roninjin10/rulevibe/blob/main/test/docs.test.mjs#L23)
<!-- tests 1c5e3c0eed729bc6664189d16e8b4e57b5a45deb7a4d50ba8778e1095f0962e4 -->
<!-- /smithers:examples -->

[Refresh this example](https://github.com/smithersai/action/blob/40d0826e9f0fab38e189aa64ab8fa6a25af23303/docs/README.md) after changing the test.

## Lowering benchmark

From a checkout with Node 26.15.1, run `npm ci --ignore-scripts` once, then
`npm run --silent bench`. Each sample calls `lower()` from `rulevibe/lower` on
3 checked-in examples. The benchmark reads the files before timing and
doesn't run the generated programs.

Run `npm run --silent bench -- --check` for one pass without warmups or timing
samples. Both commands verify the output digest and reject two rules named Check
(RV1002 at 6). The JSON names the failing input in `rejected`. A missing or
unexpected diagnostic stops the run.

The full benchmark reports import plus the first pass (`firstMs` and `firstCpuMs`),
then 31 whole-corpus wall times after 15 warmups, with median and p95 in
milliseconds. Compare runs on the same machine and Node version with matching
input and output hashes. Every pass checks the generated output outside the
timer. If it changes intentionally, review the code and source mappings before
updating the expected digest in [the benchmark](bench/lower.mjs).
