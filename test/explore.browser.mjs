import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { spawnSync } from "node:child_process"

const plans = `  table Plans on (plan) {
    ("a") priority 1 => Access.Allow() reason "Plan a."
    ("b") priority 1 => Access.Deny() reason "Plan b."
  }`
const vips = `  table Vips on (vip) {
    (true) priority 2 => Access.Allow() reason "VIP."
    (false) priority 0 => Access.Deny() reason "Standard."
  }`
const policies = {
  "a skipped table": `  mode firstMatch
  rule Vip priority 1 when x.vip => Access.Allow() reason "VIP."
${plans}`,
  "two matched tables": `  mode highestPriority
${plans}
${vips}`,
}

for (const [name, rules] of Object.entries(policies))
  test("explore accepts " + name, () => {
    const root = process.cwd()
    const dir = fs.mkdtempSync(path.join(root, ".rulevibe-explore-"))
    try {
      fs.writeFileSync(
        path.join(dir, "policy.rule"),
        `fact Account { plan: "a" | "b"; vip: boolean }
outcome Access { Allow; Deny }
ruleset Entitlement(x: Account) -> Access {
${rules}
}
scenario "VIP account" {
  given {plan:"a", vip:true}
  expect Access.Allow()
}
`,
      )
      const r = spawnSync(process.execPath, [path.join(root, "bin/rulevibe.mjs"), "explore", "policy.rule"], {
        cwd: dir,
        encoding: "utf8", timeout: 30000,
      })
      assert.equal(r.status, 0, r.stdout + r.stderr)
      assert.ok(fs.existsSync(path.join(dir, "docs/evidence/policy.png")))
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
