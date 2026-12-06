#!/usr/bin/env node
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { spawnSync } from "node:child_process"
import { deepStrictEqual } from "node:assert"
import { Effect } from "effect"
import { lower } from "../src/lower.mjs"

const [command, ...args] = process.argv.slice(2)
const root = fileURLToPath(new URL("../", import.meta.url))
const files = args.filter((s) => !s.startsWith("--")).map((s) => path.relative(".", s))
const option = (key) => args.find((a) => a.startsWith("--" + key + "="))?.slice(key.length + 3)
const read = (p) => fs.readFileSync(p, "utf8")
const log = console.log

function mapDiagnostic(output, modules) {
  return output.replace(/^(.+?\.rule)\.vibe\((\d+),(\d+)\)/gm, (whole, file, l, c) => {
    const m = modules.find((m) => path.resolve(m.file) === path.resolve(file))
    const s = m?.segments.find(
      ({ lowered: t }) => t.line === +l && t.column <= +c && +c < t.column + t.length,
    )
    return file + ":" + l + ":" + (s ? s.source.column + (+c - s.lowered.column) : 1)
  })
}

function compile(modules) {
  const tmp = fs.mkdtempSync(".rulevibe-"),
    cleanup = []
  try {
    for (const { file, code } of modules) {
      const p = file + ".vibe"
      fs.writeFileSync(p, code, { flag: "wx" })
      cleanup.push(p)
    }
    const config = path.join(tmp, "tsconfig.json")
    fs.writeFileSync(
      config,
      JSON.stringify({
        compilerOptions: {
          target: "ES2023",
          module: "NodeNext",
          strict: true,
          skipLibCheck: true,
          declaration: false,
          noEmitOnError: true,
          rootDir: "..",
          outDir: "../dist",
        },
        vibe: { experimental: ["builtins"], sidecarDir: "./sidecars" },
        files: files.map((f) => "../" + f + ".vibe"),
      }),
    )
    const exe = fileURLToPath(import.meta.resolve("vibelang/package.json"))
    const bin = JSON.parse(read(exe)).bin.vibe
    const r = spawnSync(
      path.resolve(path.dirname(exe), bin),
      ["-p", config, "--pretty", "false", ...(command === "check" ? ["--noEmit"] : [])],
      { encoding: "utf8", maxBuffer: 16e6 },
    )
    if (r.error) throw r.error
    const output = mapDiagnostic(r.stdout + r.stderr, modules)
    if (output) console.error(output.trimEnd())
    if (r.status !== 0) throw Error("Vibe check failed")
    if (command !== "check")
      for (const file of files)
        fs.copyFileSync(path.join(tmp, "sidecars", file + ".d.vibe.ts"), "dist/" + file + ".d.vibe.ts")
  } finally {
    for (const p of cleanup) fs.rmSync(p, { force: true })
    fs.rmSync(tmp, { recursive: true, force: true })
  }
}

async function main() {
  if (command === "prompt") return log(read(root + "SKILL.md"))
  if (!["lower", "check", "build", "test", "fuzz", "explore"].includes(command) || !files.length) {
    log(
      "rulevibe lower|check|build|test|fuzz|explore FILE.rule ... [--seed=17 --runs=2000 --replay=fuzz1:... --property=name]\nrulevibe prompt",
    )
    if (command && !["help", "--help"].includes(command)) process.exitCode = 2
    return
  }
  const modules = files.map((file) => {
    if (!file.endsWith(".rule") || file.startsWith("../"))
      throw Error("Use .rule files under the project root")
    return { file, ...lower({ fileName: file, source: read(file) }) }
  })
  for (const m of modules)
    for (const d of m.diagnostics) {
      console.error(m.file + ":" + d.line + " " + d.code + " " + d.message)
      process.exitCode = 1
    }
  if (process.exitCode) return
  if (command === "lower") return modules.forEach((m) => process.stdout.write(m.code))
  compile(modules)
  if (command === "check") return log("Checked", files.join(", "))
  let count = 0
  for (const file of files) {
    const js = path.resolve("dist", file + ".js")
    if (command === "build" || command === "explore") {
      const { bundle } = await import("../src/bundle.mjs")
      log(await bundle(js, file, command === "explore"))
      continue
    }
    const entries = Object.entries(await import(pathToFileURL(js)))
    for (const [key, item] of entries) {
      if (command === "test" && key.startsWith("__scenario")) {
        const { outcome, trace } = await Effect.runPromise(item.engine.run(item.given))
        log(file, "·", item.name, JSON.stringify(outcome))
        for (const s of trace.steps)
          log(
            " ",
            s.won ? "WIN" : s.matched === null ? "SKIP" : s.matched ? "HIT" : "MISS",
            s.name,
            "·",
            s.reason,
          )
        deepStrictEqual(
          outcome,
          item.expected,
          item.name + " " + JSON.stringify({ outcome, expected: item.expected }),
        )
        count++
      }
      if (
        command === "fuzz" &&
        key.startsWith("__property") &&
        (!option("property") || option("property") === item.name)
      ) {
        const seed = Number(option("seed") ?? 17),
          runs = Number(option("runs") ?? 2000)
        if (!Number.isSafeInteger(seed) || !Number.isSafeInteger(runs) || runs < 1)
          throw Error("Invalid seed or runs")
        const report = await Effect.runPromise(item.run(seed, runs, option("replay")))
        log(
          report._tag,
          item.name,
          "·",
          report.stats.executions,
          "executions · seed",
          report.stats.seed,
          report.stats.stoppedBy,
        )
        if (report._tag !== "Passed") {
          for (const f of report.findings ?? [])
            log(
              f.signature,
              "initial",
              JSON.stringify(f.initialInput),
              "→",
              JSON.stringify(f.input),
              "shrinks",
              f.shrinks,
              "\n--replay=" + f.replay,
            )
          process.exitCode = 1
        }
        count++
      }
    }
  }
  if (["test", "fuzz"].includes(command) && !count) throw Error("No matching scenarios or properties")
}
main().catch((e) => {
  console.error(e.message)
  process.exitCode = 1
})
