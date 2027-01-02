import { ts } from "./typescript.cjs"
const json = JSON.stringify

const K = ts.SyntaxKind
const operandKeywords = new Set([
  K.ThisKeyword,
  K.SuperKeyword,
  K.TrueKeyword,
  K.FalseKeyword,
  K.NullKeyword,
])

// A slash divides after a complete operand and starts a regex anywhere else.
function endsOperand(k, word, prev, operand, lineBreak) {
  if (k >= K.Identifier) {
    if (prev === K.DotToken || prev === K.QuestionDotToken) return true
    // Rule guards and property assertions follow contextual keywords.
    if (prev === K.NumericLiteral && word === "when") return false
    if (prev === K.CloseParenToken && word === "assert") return false
    return k < K.FirstReservedWord || k > K.LastReservedWord || operandKeywords.has(k)
  }
  if (k >= K.FirstLiteralToken && k <= K.LastLiteralToken) return true
  if ([K.TemplateTail, K.CloseParenToken, K.CloseBracketToken, K.CloseBraceToken].includes(k)) return true
  // Postfix operators stay on the line of their operand.
  if ([K.ExclamationToken, K.PlusPlusToken, K.MinusMinusToken].includes(k)) return operand && !lineBreak
  return false
}

const controlKeywords = new Set([K.IfKeyword, K.ForKeyword, K.WhileKeyword, K.WithKeyword])

// A slash after } can start a statement or divide an object. After >
// it can follow a comparison or a type assertion. Ask the TypeScript
// parser once per source, and only if we encounter an ambiguous slash.
function regexOffsets(source) {
  const file = ts.createSourceFile("input.ts", source, ts.ScriptTarget.Latest)
  const offsets = new Set()
  const pending = [file]
  while (pending.length) {
    const node = pending.pop()
    if (ts.isRegularExpressionLiteral(node)) offsets.add(node.getStart(file))
    else ts.forEachChild(node, (child) => {
      pending.push(child)
    })
  }
  return offsets
}

// Token boundaries keep comments, templates and punctuation in expressions opaque.
function tokens(source) {
  let regexes
  const s = ts.createScanner(ts.ScriptTarget.Latest, true, ts.LanguageVariant.Standard, source)
  const result = []
  const templates = []
  // One entry per open parenthesis: the control keyword or Unknown.
  const parens = []
  let depth = 0
  let operand = false,
    header = K.Unknown,
    prev = K.Unknown
  for (let k; (k = s.scan()) !== ts.SyntaxKind.EndOfFileToken; ) {
    if (k === ts.SyntaxKind.CloseBraceToken && templates.at(-1) === depth) {
      k = s.reScanTemplateToken(false)
      if (k === ts.SyntaxKind.TemplateTail) templates.pop()
    } else if (k === ts.SyntaxKind.TemplateHead) templates.push(depth)
    else if (k === K.SlashToken || k === K.SlashEqualsToken) {
      const ambiguous = prev === K.CloseBraceToken || prev === K.GreaterThanToken
      const startsRegex = ambiguous
        ? (regexes ??= regexOffsets(source)).has(s.getTokenPos())
        : !operand
      if (startsRegex) k = s.reScanSlashToken()
    }
    const word = s.getTokenText()
    if (["}", ")", "]"].includes(word)) depth--
    result.push({ word, depth, at: s.getTokenPos(), end: s.getTextPos(), value: s.getTokenValue() })
    if (["{", "(", "["].includes(word)) depth++
    // Only the separator of a for-of loop starts its iterable expression.
    const separator = k === K.OfKeyword && parens.at(-1) === K.ForKeyword &&
      operand && prev !== K.DotToken && prev !== K.QuestionDotToken &&
      ![K.ConstKeyword, K.LetKeyword, K.VarKeyword].includes(prev)
    operand = !separator && endsOperand(k, word, prev, operand, s.hasPrecedingLineBreak())
    if (k === K.OpenParenToken) parens.push(header)
    // A statement follows a control header, so a slash there starts a regex.
    else if (k === K.CloseParenToken && parens.pop()) operand = false
    // Property names such as o.if are operands; "for await (" keeps its header.
    if (header !== K.ForKeyword || k !== K.AwaitKeyword)
      header = !operand && controlKeywords.has(k) ? k : K.Unknown
    prev = k
  }
  return result
}

function fields(body, error) {
  // Only separators outside literals and nested schemas divide fields.
  const parts = []
  let start = 0,
    end = 0
  for (const t of tokens(body)) {
    if (!t.depth && (t.word === ";" || body.slice(end, t.at).includes("\n"))) {
      if (end > start) parts.push(body.slice(start, end))
      start = t.word === ";" ? t.end : t.at
    }
    end = t.end
  }
  if (end > start) parts.push(body.slice(start, end))
  return parts.map((part) => {
    const colon = part.indexOf(":")
    const name = (colon < 0 ? part : part.slice(0, colon)).trim()
    const type = colon < 0 ? "" : part.slice(colon + 1).trim()
    const bounds = /^int\s+where\s+(-?\d+)\.\.(-?\d+)$/.exec(type)
    if (bounds) {
      const min = Number(bounds[1]),
        max = Number(bounds[2])
      if (min > max || ![min, max].every(Number.isSafeInteger))
        error("RV1005", "Invalid range for " + name)
      return { name, min, max }
    }
    if (type === "boolean") return { name, values: [false, true] }
    const alternatives = tokens(type)
    if (
      alternatives.length &&
      alternatives.every((t, i) => (i % 2 ? t.word === "|" : /^["']/.test(t.word)))
    )
      return { name, values: alternatives.filter((_, i) => !(i % 2)).map((t) => t.value) }
    return { name }
  })
}

function findAmbient(expr) {
  const bad =
    /^(Atomics|SharedArrayBuffer|WebAssembly|Reflect|Proxy|performance|toLocaleString|localeCompare|setImmediate|queueMicrotask|Worker|WebSocket|XMLHttpRequest|localStorage|sessionStorage|Date|performance|crypto|process|globalThis|window|document|fetch|require|import|eval|Function|Random|Clock|console|setTimeout|setInterval|constructor|Intl|Deno|Bun|navigator|location|random|randomUUID|now|currentTimeMillis)$/
  const items = tokens(expr)
  return items.some(({ word, value }, i) => {
    const token = word.includes("\\u") ? value : word
    if (token === "Math" && items[i + 1]?.word !== ".") return true
    if (["++", "--", "+=", "-=", "*=", "/=", "||=", "&&=", "??="].includes(word)) return true
    if (word === "=" && items[i - 1]?.word !== ">" && !["const", "let"].includes(items[i - 2]?.word))
      return true
    if (word === "[" && items[i - 1]?.word === ".") return true
    return bad.test(token) || (items[i - 1]?.word === "[" && bad.test(value))
  })
}

export function lower({ source, fileName }) {
  const lines = source.split("\n")
  const code = [...lines],
    diagnostics = [],
    segments = []
  const facts = new Map()
  const byLine = lines.map(() => [])
  let offset = 0,
    index = 0
  for (const t of tokens(source)) {
    while (offset + lines[index].length < t.at) offset += lines[index++].length + 1
    byLine[index].push({ ...t, at: t.at - offset, end: t.end - offset })
  }
  let engine,
    table,
    imported = false,
    last,
    fact,
    body = []
  const helpers = new Map(),
    external = new Set()
  let block
  // Treat imported implementations and module-level mutable variables as opaque.
  // Their initializers can read a clock before any guard executes.
  // Follow local helper calls and aliases even when the function occurs after its rule.
  const module = ts.createSourceFile(fileName + ".ts", source, ts.ScriptTarget.Latest, true)
  function collectMutable(name) {
    if (ts.isIdentifier(name)) external.add(name.text)
    else for (const element of name.elements)
      if (ts.isBindingElement(element)) collectMutable(element.name)
  }
  function collect(n) {
    if (ts.isImportDeclaration(n)) {
      const clause = n.importClause,
        bindings = clause?.namedBindings
      if (clause?.name) external.add(clause.name.text)
      if (bindings && ts.isNamespaceImport(bindings)) external.add(bindings.name.text)
      else if (bindings) for (const b of bindings.elements) external.add(b.name.text)
    }
    if (
      ts.isVariableStatement(n) &&
      ts.isSourceFile(n.parent) &&
      !(n.declarationList.flags & ts.NodeFlags.Const)
    )
      for (const d of n.declarationList.declarations) collectMutable(d.name)
    if (
      // A local in another function cannot replace a module-level helper.
      ((ts.isFunctionDeclaration(n) && ts.isSourceFile(n.parent)) ||
        (ts.isVariableDeclaration(n) && ts.isVariableStatement(n.parent.parent) &&
          ts.isSourceFile(n.parent.parent.parent))) &&
      n.name &&
      ts.isIdentifier(n.name)
    )
      helpers.set(
        n.name.text,
        ts.isVariableDeclaration(n) ? (n.initializer?.getText(module) ?? "") : n.getText(module),
      )
    ts.forEachChild(n, collect)
  }
  collect(module)
  function unsafe(expr, seen = new Set()) {
    if (findAmbient(expr) || tokens(expr).some((t) => external.has(t.word))) return true
    for (const { word } of tokens(expr))
      if (helpers.has(word) && !seen.has(word)) {
        seen.add(word)
        if (unsafe(helpers.get(word), seen)) return true
      }
    return false
  }
  for (const [i, raw] of lines.entries()) {
    const line = i + 1,
      list = byLine[i]
    if (!list.length) continue
    const first = list[0],
      end = list.at(-1).end
    const text = raw.slice(first.at, end).trim().replace(/;$/, "").trim()
    const error = (code, message) => diagnostics.push({ code, line, message })
    function emit(value, ...copies) {
      code[i] = raw.slice(0, first.at) + value + raw.slice(end)
      let from = first.at,
        to = first.at
      for (const piece of copies) {
        const a = raw.indexOf(piece, from),
          b = code[i].indexOf(piece, to)
        if (a < 0 || b < 0 || !piece) continue
        segments.push({
          source: { line, column: a + 1, length: piece.length },
          lowered: { line, column: b + 1, length: piece.length },
        })
        from = a + piece.length
        to = b + piece.length
      }
    }
    let m
    if (block) {
      if (text === "}") {
        if (block.phase !== 2) error("RV1005", "Incomplete " + block.kind)
        emit(block.kind === "scenario" ? scenarioEnd() : "), {seed, executions, replay}) };")
        block = undefined
      } else if (block.kind === "scenario" && block.phase === 0 && (m = /^given\s+(.+)$/.exec(text))) {
        emit("given: " + m[1] + ",", m[1])
        block.phase++
      } else if (block.kind === "scenario" && block.phase === 1 && (m = /^expect\s+(.+)$/.exec(text))) {
        emit("expected: " + m[1], m[1])
        block.phase++
      } else if (
        block.kind === "property" &&
        block.phase === 0 &&
        (m = /^forall\s*\((\w+)\s*:\s*(\w+)\)$/.exec(text))
      ) {
        emit(
          "run: (seed:number, executions:number, replay?:string) => Experimental.Fuzz.run(" +
            m[2] +
            ", (" +
            m[1] +
            ": " +
            m[2] +
            "): boolean => (",
          m[1],
          m[2],
        )
        block.phase++
      } else if (block.kind === "property" && block.phase === 1 && (m = /^assert\s+(.+)$/.exec(text))) {
        emit(m[1], m[1])
        block.phase++
      } else error("RV1005", "Unexpected " + block.kind + " clause")
      continue
    }
    function scenarioEnd() {
      return (
        " } satisfies { name:string; engine:typeof " +
        last +
        "; given:Parameters<typeof " +
        last +
        ".decide>[0]; expected:ReturnType<typeof " +
        last +
        ".decide>['outcome'] };"
      )
    }
    if (fact) {
      if (text === "}") {
        facts.set(fact, fields(body.join("\n"), error))
        fact = undefined
      } else body.push(text)
      continue
    }
    if (!engine) {
      if (first.depth !== 0) continue
      if ((m = /^(?:export\s+)?(fact|outcome)\s+(\w+)\s*(\{.*)$/.exec(text))) {
        const [, kind, name, rest] = m
        emit("export " + (kind === "fact" ? "schema" : "data") + " " + name + " " + rest, name, rest)
        if (kind === "fact") {
          if (rest.endsWith("}")) facts.set(name, fields(rest.slice(1, -1), error))
          else {
            fact = name
            body = [rest.slice(1)]
          }
        }
      } else if (
        (m = /^(?:export\s+)?ruleset\s+(\w+)\s*\(\s*(\w+)\s*:\s*(\w+)\s*\)\s*->\s*(\w+)\s*\{(.*)$/.exec(
          text,
        ))
      ) {
        const [, name, arg, type, out, tail] = m
        engine = {
          name,
          arg,
          type,
          out,
          tables: new Set(),
          fields: facts.get(type) ?? [],
          names: new Set(),
          guards: new Set(),
        }
        last = name
        const prefix = imported ? "" : 'import { define as __rvDefine } from "rulevibe/runtime"; '
        imported = true
        emit(
          prefix +
            "export const " +
            name +
            " = __rvDefine<" +
            type +
            ", " +
            out +
            ", " +
            json(tail.trim().replace(/^mode\s+|;$/g, "") || "firstMatch") +
            ">(" +
            json(name) +
            ", " +
            type +
            ", " +
            json(engine.fields) +
            ",",
          name,
          type,
          out,
        )
        engine.header = i
        if (tail.trim()) mode(tail.trim().replace(/;$/, ""), true)
      } else if ((m = /^(scenario|property)\s+("(?:[^"\\]|\\.)*")\s*\{$/.exec(text))) {
        block = { kind: m[1], phase: 0 }
        if (!last && m[1] === "scenario") error("RV1005", "A scenario follows its ruleset")
        emit(
          "export const __" +
            m[1] +
            line +
            " = { name: " +
            m[2] +
            ", " +
            (m[1] === "scenario" ? "engine: " + last + "," : ""),
          m[2],
        )
      } else if (
        (m = /^scenario\s+("(?:[^"\\]|\\.)*")\s*\{\s*given\s+(.+)\s+expect\s+(.+)\s*\}$/.exec(text))
      ) {
        const [, title, given, expect] = m
        if (!last) error("RV1005", "A scenario follows its ruleset")
        emit(
          "export const __scenario" +
            line +
            " = { name: " +
            title +
            ", engine: " +
            last +
            ", given: " +
            given +
            ", expected: " +
            expect.trim() +
            scenarioEnd(),
          title,
          given,
          expect.trim(),
        )
      } else if (
        (m =
          /^property\s+("(?:[^"\\]|\\.)*")\s*\{\s*forall\s*\((\w+)\s*:\s*(\w+)\)\s+assert\s+(.+)\s*\}$/.exec(
            text,
          ))
      ) {
        const [, title, arg, type, assertion] = m
        emit(
          "export const __property" +
            line +
            " = { name: " +
            title +
            ", run: (seed:number, executions:number, replay?:string) => Experimental.Fuzz.run(" +
            type +
            ", (" +
            arg +
            ": " +
            type +
            "): boolean => (" +
            assertion.trim() +
            "), {seed, executions, replay}) };",
          title,
          arg,
          type,
          assertion.trim(),
        )
      } else if (/^(?:export\s+)?(?:scenario|property|ruleset|table)\s+["'\w]/.test(text))
        error("RV1005", "Invalid declaration")
      continue
    }
    function mode(value, inline = false) {
      const match = /^mode\s+(firstMatch|allMatches|highestPriority)$/.exec(value)
      if (!match || engine.mode) return error("RV1005", "Expected one mode before any rules")
      engine.mode = match[1]
      const suffix = json(engine.mode) + ", ["
      if (inline) code[i] = code[i].replace(/,\s*(?=\/\/|$)/, ", " + suffix)
      else {
        code[engine.header] = code[engine.header].replace(
          ', "firstMatch">(',
          ", " + json(engine.mode) + ">(",
        )
        emit(suffix)
      }
    }
    if (text.startsWith("mode ")) {
      mode(text)
      continue
    }
    if (!engine.mode) {
      error("RV1005", "Declare mode before rules")
      continue
    }
    if (text === "}") {
      if (table) {
        if (table.remaining.length)
          error("RV1001", "Uncovered " + table.name + " row " + json(table.remaining[0]))
        else engine.total = true
        table = undefined
        emit("")
      } else {
        if (!engine.fallback && engine.mode !== "allMatches" && !engine.total)
          error("RV1001", engine.name + " needs a fallback")
        engine = undefined
        emit("]);")
      }
      continue
    }
    if ((m = /^table\s+(\w+)\s+on\s*\(([^)]+)\)\s*\{$/.exec(text)) && !table) {
      if (engine.tables.has(m[1])) error("RV1002", "Duplicate table name " + m[1])
      engine.tables.add(m[1])
      const columns = m[2].split(",").map((x) => x.trim())
      if (new Set(columns).size !== columns.length) error("RV1005", "Duplicate column")
      let remaining = [[]]
      for (const c of columns) {
        const values = engine.fields.find((f) => f.name === c)?.values
        if (!values || remaining.length * values.length > 4096) {
          error("RV1005", "Expected finite table column within 4096 combinations: " + c)
          break
        }
        remaining = remaining.flatMap((a) => values.map((v) => [...a, v]))
      }
      table = { columns, remaining, name: m[1], seen: new Set() }
      emit("")
      continue
    }
    const fallback = text.startsWith("fallback ")
    const arrow = list.find((t) => t.depth === first.depth && t.word === "=>")
    const reason = list.findLast((t) => t.depth === first.depth && t.word === "reason")
    if (!arrow || !reason || reason.at < arrow.end) {
      error("RV1005", 'Expected => expression reason "text"')
      continue
    }
    const head = raw.slice(first.at, arrow.at).trim(),
      expr = raw.slice(arrow.end, reason.at).trim()
    const why = raw.slice(reason.end, end).trim().replace(/;$/, "")
    let label
    try {
      label = JSON.parse(why)
      if (typeof label !== "string") throw Error()
    } catch {
      error("RV1005", "Expected quoted reason")
      continue
    }
    let name = "Fallback",
      priority = 0,
      guard = "otherwise",
      shown
    if (engine.fallback || (engine.total && engine.mode === "firstMatch" && !fallback))
      error("RV1003", "Unreachable after terminal rule")
    if (table) {
      m = /^\((.+)\)\s*(?:priority\s+(-?\d+))?$/.exec(head)
      if (!m) {
        error("RV1005", "Expected (values) priority N")
        continue
      }
      const parts = tokens(m[1])
      if (
        parts.some((t, i) =>
          i % 2 ? t.word !== "," : !/^["']/.test(t.word) && !["true", "false", "_"].includes(t.word),
        )
      ) {
        error("RV1005", "Expected literal table cells or _")
        continue
      }
      const cells = parts
        .filter((_, i) => !(i % 2))
        .map((t) => (/^["']/.test(t.word) ? json(t.value) : t.word))
      const key = cells.join(",")
      if (table.seen.has(key)) error("RV1002", "Duplicate table row")
      table.seen.add(key)
      const before = table.remaining.length
      table.remaining = table.remaining.filter(
        (row) => !row.every((v, j) => cells[j] === "_" || cells[j] === json(v)),
      )
      if (cells.length !== table.columns.length || before === table.remaining.length)
        error("RV1003", "Shadowed or invalid table row")
      // Keep literal quotes when removing them would hide a wildcard or cell boundary.
      const labels = cells.map((cell) =>
        cell === '"_"' || cell.includes(" /") || cell.includes("/ ") || cell.includes('\\"')
          ? cell
          : cell.replaceAll('"', ""),
      )
      name = table.name + " · " + labels.join(" / ")
      priority = Number(m[2] ?? 0)
      guard = cells
        .map((v, j) => (v === "_" ? "true" : engine.arg + "." + table.columns[j] + " === " + v))
        .join(" && ")
      shown = head
    } else if (fallback && head === "fallback") engine.fallback = true
    else {
      m = /^rule\s+(\w+)\s+priority\s+(-?\d+)\s+when\s+(.+)$/.exec(head)
      if (!m) {
        error("RV1005", "Expected rule Name priority N when condition")
        continue
      }
      name = m[1]
      priority = Number(m[2])
      guard = m[3]
      if (guard === "true") engine.total = true
    }
    if (!Number.isSafeInteger(priority)) error("RV1005", "Priority must be a safe integer")
    const terms = tokens(guard)
    while (
      terms[0]?.word === "(" &&
      terms.at(-1)?.word === ")" &&
      terms.slice(1, -1).every((t) => t.depth > 0)
    ) {
      terms.shift()
      terms.pop()
    }
    const key = priority + ":" + json(terms.map((t) => t.word))
    if (engine.names.has(name) || engine.guards.has(key))
      error("RV1002", "Duplicate name or identical guard at priority " + priority)
    engine.names.add(name)
    engine.guards.add(key)
    if (unsafe(guard) || unsafe(expr)) error("RV1004", "Ambient state in " + name)
    const meta = { name, priority, reason: label, line, guard: shown ?? guard, table: table?.name }
    const when = fallback ? "" : "when: (" + engine.arg + "): boolean => (" + guard + "), "
    emit(
      "{ " +
        when +
        "then: (" +
        engine.arg +
        "): " +
        engine.out +
        " => (" +
        expr +
        "), ..." +
        json(meta) +
        " },",
    )
    // Short expressions such as "x" or "true" can also occur in the header.
    // Anchor them at the grammar delimiters, never the first text match.
    function expressionSegment(piece, from, to) {
      const a = raw.indexOf(piece, from),
        b = code[i].indexOf(piece, to)
      if (piece && a >= 0 && b >= 0)
        segments.push({
          source: { line, column: a + 1, length: piece.length },
          lowered: { line, column: b + 1, length: piece.length },
        })
    }
    if (!fallback && !table)
      expressionSegment(guard, raw.indexOf("when") + 4, code[i].indexOf("boolean => (") + 12)
    expressionSegment(
      expr,
      arrow.end,
      code[i].indexOf("then: (", first.at + 2 + when.length) +
        ("then: (" + engine.arg + "): " + engine.out + " => (").length,
    )
    expressionSegment(why, reason.end, code[i].lastIndexOf("...{"))
  }
  if (engine || fact || block)
    diagnostics.push({ line: lines.length, code: "RV1005", message: "Unclosed declaration" })
  for (const [i, raw] of lines.entries()) {
    if (raw && raw === code[i]) {
      const span = { line: i + 1, column: 1, length: raw.length }
      segments.push({ source: span, lowered: { ...span } })
    }
  }
  segments.sort((a, b) => a.lowered.line - b.lowered.line || a.lowered.column - b.lowered.column)
  return { code: code.join("\n"), diagnostics, segments }
}
