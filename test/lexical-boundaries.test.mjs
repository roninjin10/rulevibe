import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { lower } from "../src/lower.mjs";

const fileName = "examples/card-combat.rule";
const example = readFileSync(new URL("../" + fileName, import.meta.url), "utf8");

function compile(prefix) {
  const source = prefix + "\n" + example;
  const { code, diagnostics } = lower({ source, fileName });
  assert.deepEqual(diagnostics, [], prefix);
  assert.notEqual(code, source, "No declarations lowered after " + prefix);
  assert.ok(code.includes(prefix), "Changed ordinary code in " + prefix);
  return code;
}

// Keep line and column offsets identical, even for compilers that insert
// source locations into the generated code. Compare the entire expansion.
function check(prefix) {
  const control = prefix.replace(/[^\r\n]/g, " ");
  const actual = compile(prefix);
  assert.equal(actual.replace(prefix, control), compile(control), prefix);
}

test("division and non-null assertions leave the next declaration visible", () => {
  for (const expression of [
    "o.value", "o.in", "o?.return", "o.if(1)", "o?.if(1)", "o.value!",
    "(o.value)!", "o.value!!", "o.value++",
  ]) {
    check("function half(o) { return " + expression + " / 2 } // half");
  }
});

test("braces in regular expressions cannot hide a top-level declaration", () => {
  for (const prefix of [
    "const re = /{/.test(x);",
    "const re = !/{/.test(x);",
    "if (enabled(x)) /{/.test(x);",
    "while (running) /{/.test(x);",
    "for (const row of rows) /{/.test(row);",
    "if (x) f(); else /{/.test(x);",
    "do /{/.test(x); while (active);",
    "export default /{/.test(x);",
    "if /* test */ (ready) /* then */ /[{]/.test(x);",
  ]) {
    check(prefix);
  }
});

test("of separates loop bindings but also works as an ordinary name", () => {
  for (const prefix of [
    "function half(of) { return of / 2 } // half",
    "function half(o) { return o.of / 2 } // half",
    "function half(o) { return o?.of / 2 } // half",
    "for (const x of of / 2) f(x); // half",
    "for (const x of o.of / 2) f(x); // half",
    "for (const of of /{/.exec(s)) f(of);",
    "for (const { x } of /{/.exec(s)) f(x);",
    "async function f() { for await (const x of /{/.exec(s)) g(x); }",
    "for (const x of /{/.exec(s)) f(x);",
  ]) {
    check(prefix);
  }
});

test("a regex after a block leaves the following declarations visible", () => {
  for (const prefix of [
    "{} /{id/.test(text);",
    "if (ok) { run(); } /{id/.test(text);",
    "switch (value) {} /{id/.test(text);",
    "try {} catch {} /{id/.test(text);",
    "function f() {} /{id/.test(text);",
    "const hits = [.../{id/.exec(text) ?? []];",
  ]) check(prefix);
});

test("a slash after a value still divides, including after a generic assertion", () => {
  for (const prefix of [
    "const n = {} / 2; // object",
    "const n = function() {} / 2; // expression",
    "function f(x) { return x as Unit<T> / 2 } // ratio",
    "function f(x) { return x as A<B<C>> / 2 } // nested",
    "const above = value > /{id/.test(text);",
  ]) check(prefix);
});
