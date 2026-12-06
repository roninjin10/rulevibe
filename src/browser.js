import { Effect } from "effect"

const $ = (id) => document.getElementById(id)
const pretty = (key) =>
  ({ sso: "SSO", mfa: "MFA", hp: "HP", enemyHp: "Enemy HP", revenueM: "Revenue ($M)" })[key] ??
  key.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^./, (c) => c.toUpperCase())
function el(tag, text, cls) {
  const node = document.createElement(tag)
  if (text != null) node.textContent = text
  if (cls) node.className = cls
  return node
}
function options(select, values) {
  select.replaceChildren(...values.map((v, i) => new Option(v, i)))
}
export function mount(mod, file) {
  const exports = Object.entries(mod)
  const engines = exports
    .map(([, item]) => item)
    .filter(
      (v) => Array.isArray(v?.fields) && typeof v?.decide === "function" && typeof v.name === "string",
    )
  if (!engines.length) {
    $("title").textContent = "No rulesets in " + file
    return
  }
  const scenarios = exports.filter(([k]) => k.startsWith("__scenario")).map(([, v]) => v)
  let engine, facts, cases
  $("file").textContent = file
  options(
    $("engine"),
    engines.map((e) => e.name),
  )
  $("engine").hidden = engines.length === 1
  function load() {
    engine = engines[+$("engine").value]
    cases = scenarios.filter((c) => c.engine === engine)
    $("title").textContent = pretty(engine.name)
    $("mode").textContent = pretty(engine.mode)
    options($("scenario"), [...cases.map((c) => c.name), "Custom facts"])
    reset()
  }
  function reset() {
    $("scenario").value = 0
    setFacts(
      cases[0]?.given ??
        Object.fromEntries(engine.fields.map((f) => [f.name, f.values?.[0] ?? f.min ?? ""])),
    )
  }
  function setFacts(input) {
    facts = { ...input }
    $("fields").replaceChildren()
    for (const f of engine.fields) {
      const key = f.name,
        value = facts[key]
      const box = el("div", null, "field")
      const label = el("label", pretty(key))
      label.htmlFor = "field-" + key
      box.append(label)
      const control = el(f.values ? "select" : "input")
      control.id = label.htmlFor
      const change = (v) => {
        facts[key] = v
        $("scenario").value = cases.length
        render()
      }
      if (f.values) {
        options(
          control,
          f.values.map((v) => (typeof v === "boolean" ? (v ? "Yes" : "No") : pretty(v))),
        )
        control.value = f.values.indexOf(value)
        control.oninput = () => change(f.values[+control.value])
      } else if (f.min != null) {
        const range = el("input")
        range.type = "range"
        range.setAttribute("aria-label", pretty(key) + " slider")
        control.type = "number"
        for (const n of [range, control]) Object.assign(n, { min: f.min, max: f.max, value })
        range.oninput = () => {
          control.value = range.value
          change(+range.value)
        }
        control.oninput = () => {
          range.value = control.value
          change(control.valueAsNumber)
        }
        box.append(range)
      } else {
        control.value = value
        control.oninput = () => change(typeof value === "number" ? +control.value : control.value)
      }
      box.append(control)
      $("fields").append(box)
    }
    render()
  }
  function render() {
    $("error").textContent = ""
    $("result").replaceChildren()
    $("steps").replaceChildren()
    $("matrix").replaceChildren()
    $("table").hidden = true
    $("json").value = ""
    try {
      const decision = Effect.runSync(engine.run(facts))
      const { outcome, trace } = decision
      const steps = trace.steps
      const wins = steps.filter((s) => s.won)
      $("winner").textContent = wins.length === 1 ? wins[0].name : wins.length + " events"
      $("count").textContent =
        steps.filter((s) => s.matched !== null).length + " evaluated  /  " + wins.length + " selected"
      $("json").value = JSON.stringify(decision, null, 2)
      for (const { _tag, ...data } of [outcome].flat()) {
        const block = el("div", null, "item")
        block.append(el("strong", _tag))
        for (const [k, v] of Object.entries(data)) {
          const field = el("span", (k === "monthlyCents" ? "Monthly price" : pretty(k)) + " ")
          const formatted =
            k === "monthlyCents"
              ? "$" + (v / 100).toLocaleString("en-US", { minimumFractionDigits: 2 })
              : k === "discount"
                ? v + "%"
                : typeof v === "number"
                  ? v.toLocaleString("en-US")
                  : typeof v === "object"
                    ? JSON.stringify(v)
                    : String(v)
          field.append(el("b", formatted))
          block.append(field)
        }
        $("result").append(block)
      }
      for (const [i, s] of steps.entries()) {
        const row = el("div", null, "step " + (s.won ? "won" : s.matched ? "hit" : ""))
        const body = el("div")
        body.append(
          el("strong", pretty(s.name)),
          el("p", s.reason),
          el("code", s.guard + "  ·  L" + s.line),
        )
        row.append(
          el("small", String(i + 1).padStart(2, "0")),
          body,
          el("small", "P" + s.priority),
          el(
            "span",
            s.won ? "Selected" : s.matched ? "Matched" : s.matched === null ? "Skipped" : "Miss",
            "state",
          ),
        )
        $("steps").append(row)
        if (s.table) {
          $("table").hidden = false
          const cell = el("div", s.name, s.matched ? "active" : "")
          cell.append(el("small", s.matched ? "✓" : "L" + s.line))
          $("matrix").append(cell)
        }
      }
    } catch {
      $("winner").textContent = "Invalid facts"
      $("count").textContent = ""
      $("error").textContent = "Check the fact values and bounds before running this decision."
    }
  }
  $("engine").onchange = load
  $("reset").onclick = reset
  $("scenario").onchange = () => {
    const c = cases[+$("scenario").value]
    if (c) setFacts(c.given)
  }
  $("replay").onclick = () => {
    try {
      const { trace } = JSON.parse($("json").value)
      if (trace.name !== engine.name) throw Error()
      Effect.runSync(engine.run(trace.facts))
      setFacts(trace.facts)
      $("scenario").value = cases.length
    } catch {
      $("error").textContent = "Replay requires valid trace facts for " + engine.name
    }
  }
  load()
}
