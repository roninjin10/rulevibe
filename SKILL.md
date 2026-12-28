---
name: rulevibe
description: Author and verify deterministic .rule specs, decision tables, executable scenarios, traces and VibeLang fuzz properties with RuleVibe.
---

# RuleVibe

Start with the closest example in `examples/`. Read `docs/language.md` for grammar and trust boundaries. Use a trusted Node 26.15.1 ESM project with the locked packages installed. From this checkout, use `node bin/rulevibe.mjs`. An installed package exposes `rulevibe`.

1. Declare a bounded fact before its ruleset. Represent money as integer minor units. Put time, dice rolls and external lookups in explicit input facts.
2. Enumerate outcomes with `outcome`. Consume them with exhaustive Vibe `match`. Use pure local functions for arithmetic.
3. Choose `firstMatch` for a short circuit, `highestPriority` for competing policies, or `allMatches` for ordered events. Write one rule per line. Give each a stable name, priority and a specific reason. Include a fallback for single decisions.
4. For a finite matrix, list exact rows before wildcards. Keep explanatory overrides at higher priorities. Test both the matching row and the final decision.
5. Place scenarios immediately after their engine. Test both sides of each threshold. Expect the full tagged value or ordered event list. Add a property about the actual engine output, using an independent calculation where possible.
6. Run `check`, `test`, `fuzz`, then `build` against the edited files. Inspect `lower` at the reported source line if a type error is unclear. Fix the source and keep the guard checks enabled.
7. Preserve a failing seed and replay token. Replay with `--property="exact title" --replay=fuzz1:…` on the same schema. Add a regression scenario at the shrunk boundary and rerun the full campaign after fixing the policy.
8. Run `explore` with Playwright Chromium installed. Open the standalone HTML in `dist/`, verify the changed winner and save evidence. Review replay facts for sensitive information before sharing.

For compiler edits run `npm run verify`. For changes to the example domains also run `npm run build && node test/exhaustive.mjs`. Keep the deliberately failing stacking fixture intact. Report execution counts separately from exhaustive checks.

## Tested diagnostic

<!-- smithers:examples -->
- Two rules cannot have identical guards at the same priority. The compiler reports `RV1002`. [Test](https://github.com/roninjin10/rulevibe/blob/main/test/docs.test.mjs#L23)
<!-- tests 1c5e3c0eed729bc6664189d16e8b4e57b5a45deb7a4d50ba8778e1095f0962e4 -->
<!-- /smithers:examples -->
