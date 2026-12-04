// Layer 1a: cheap, deterministic, language-agnostic hygiene signals computed
// from source text alone. These are proxies, so every one saturates: padding a
// file with comments or tests past the knee stops paying.
import type { Language } from "../types.js"

export type StaticMetrics = {
  codeLines: number
  testLines: number
  // Branch points per function, a cyclomatic-complexity proxy.
  branchesPerFunction: number
  longestFunctionLines: number
  commentRatio: number
  assertionsPerKloc: number
  todoCount: number
}

const LINE_COMMENT: Record<Language, RegExp> = {
  javascript: /^\s*\/\//,
  typescript: /^\s*\/\//,
  java: /^\s*(\/\/|\*|\/\*)/,
  csharp: /^\s*(\/\/|\*|\/\*)/,
  cpp: /^\s*(\/\/|\*|\/\*)/,
}

const FUNCTION_START =
  /^\s*(?:export\s+)?(?:public\s+|private\s+|protected\s+|static\s+|async\s+|virtual\s+|override\s+|inline\s+|final\s+)*(?:function\s+\w+|[\w<>\[\],:.*&\s]+?\s+\w+\s*\([^;]*\)\s*(?:const\s*)?(?:\{|=>)|\w+\s*=\s*(?:async\s*)?\([^)]*\)\s*=>)/
const BRANCH = /\b(if|else\s+if|for|foreach|while|case|catch)\b|&&|\|\||\?[^?.]/g
const ASSERTION = /\b(expect|assert\w*|Assert\.\w+|EXPECT_\w+|ASSERT_\w+|should)\b/g

export function computeStaticMetrics(code: string, tests: string, language: Language): StaticMetrics {
  const codeLinesAll = code.split("\n")
  const nonBlank = codeLinesAll.filter((l) => l.trim().length > 0)
  const comments = nonBlank.filter((l) => LINE_COMMENT[language].test(l))
  const codeOnly = nonBlank.filter((l) => !LINE_COMMENT[language].test(l))

  const functions = splitFunctions(codeOnly)
  const branches = (codeOnly.join("\n").match(BRANCH) ?? []).length
  const testLines = tests.split("\n").filter((l) => l.trim().length > 0).length
  const assertions = (tests.match(ASSERTION) ?? []).length

  return {
    codeLines: codeOnly.length,
    testLines,
    branchesPerFunction: functions.length ? branches / functions.length : branches,
    longestFunctionLines: functions.reduce((max, f) => Math.max(max, f), 0),
    commentRatio: nonBlank.length ? comments.length / nonBlank.length : 0,
    assertionsPerKloc: codeOnly.length ? (assertions / codeOnly.length) * 1000 : 0,
    todoCount: (code.match(/\b(TODO|FIXME|HACK|XXX)\b/g) ?? []).length,
  }
}

// Line counts per function, found by brace matching from each function header.
// Approximate on purpose: exact parsing needs five grammars, and the score only
// needs to separate "one 400-line method" from "small focused functions".
function splitFunctions(lines: string[]): number[] {
  const sizes: number[] = []
  for (let i = 0; i < lines.length; i++) {
    if (!FUNCTION_START.test(lines[i])) continue
    let depth = 0
    let opened = false
    let j = i
    for (; j < lines.length; j++) {
      for (const ch of lines[j]) {
        if (ch === "{") {
          depth++
          opened = true
        } else if (ch === "}") depth--
      }
      if (opened && depth <= 0) break
    }
    if (opened) sizes.push(j - i + 1)
  }
  return sizes
}

const clamp01 = (n: number) => Math.min(1, Math.max(0, n))

// 0–1. Four equally weighted sub-scores, each with a knee so gaming one dial
// cannot carry the total.
export function hygieneScore(m: StaticMetrics): number {
  // Simple functions: 1.0 at <=4 branches/function, 0 at >=15.
  const simplicity = clamp01(1 - (m.branchesPerFunction - 4) / 11)
  // Focused functions: 1.0 at <=40 lines, 0 at >=200.
  const focus = clamp01(1 - (m.longestFunctionLines - 40) / 160)
  // Documentation: saturates at 12% comment lines; unlike depth, more is not better.
  const docs = clamp01(m.commentRatio / 0.12)
  // Test assertion density: saturates at 40 per 1000 code lines.
  const density = clamp01(m.assertionsPerKloc / 40)
  const todoPenalty = Math.min(0.2, m.todoCount * 0.05)

  return clamp01((simplicity + focus + docs + density) / 4 - todoPenalty)
}
