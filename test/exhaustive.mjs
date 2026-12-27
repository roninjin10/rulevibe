// Independent finite-domain oracles over the actual compiled decisions.
import assert from "node:assert/strict"
import { Pricing } from "../dist/examples/saas-pricing.rule.js"
import { Underwriting } from "../dist/examples/underwriting.rule.js"

const bool = [false, true]
let quotes = 0,
  applications = 0
for (const plan of ["enterprise", "pro"])
  for (const term of ["monthly", "annual", "biennial"])
    for (const nonprofit of bool)
      for (const startup of bool) {
        let previous = 0
        for (let seats = 1; seats <= 100000; seats++) {
          const input = { plan, term, nonprofit, startup, seats }
          const { outcome: o, trace } = Pricing.decide(input)
          if (plan === "pro" && seats === 500) {
            assert.ok(Object.isFrozen(trace.facts))
            assert.equal(trace.facts.seats, 500)
          }
          quotes++
          if (plan === "pro" && seats > 500) {
            assert.equal(o._tag, "Upgrade")
            continue
          }
          assert.equal(o._tag, "Quote")
          assert.equal(o.sso, plan === "enterprise")
          const unit = plan === "enterprise" ? 3000 : 1500
          const delta = o.monthlyCents - previous
          if (
            !(Number.isSafeInteger(delta) && delta >= unit * 0.4 && delta <= unit && o.discount <= 60)
          ) {
            assert.fail(JSON.stringify({ input, o, previous }))
          }
          previous = o.monthlyCents
        }
      }
for (const sector of ["retail", "health", "finance"])
  for (const mfa of bool)
    for (const backups of bool)
      for (let claims = 0; claims <= 10; claims++)
        for (let revenueM = 1; revenueM <= 250; revenueM++) {
          const input = { sector, mfa, backups, claims, revenueM }
          const { outcome, trace } = Underwriting.decide(input)
          applications++
          assert.equal(trace.steps.filter((s) => s.table && s.matched).length, 1)
          if (claims >= 4 || (!mfa && (sector !== "retail" || !backups)))
            assert.equal(outcome._tag, "Declined")
          if (outcome._tag === "Approved")
            assert.ok(mfa && backups && revenueM <= 100 && sector !== "health")
        }
console.log("Verified every account and application:", quotes, applications)
