// Layer 1b: "mutation-lite". A suite that stays green after the code is
// deliberately broken proves little, and that is exactly the weakness of tests
// written by the same model call as the code (docs/AUDIT.md §2). We flip a few
// operators in the source and run the real sandbox: the fraction the tests
// catch is the signal.
//
// Text-level mutation across five languages is crude, so mutants are only
// generated from space-delimited operators outside strings and comments, and
// any mutant that fails to build (no tests ran) is discarded, not counted.
import { runTests } from "../test-runner.js"
import type { Language, TranslationDependencies } from "../types.js"

export type Mutant = { code: string; description: string }

const RULES: Array<{ pattern: RegExp; replacement: string; label: string }> = [
  { pattern: / == /g, replacement: " != ", label: "== to !=" },
  { pattern: / === /g, replacement: " !== ", label: "=== to !==" },
  { pattern: / != /g, replacement: " == ", label: "!= to ==" },
  { pattern: / < /g, replacement: " <= ", label: "< to <=" },
  { pattern: / > /g, replacement: " >= ", label: "> to >=" },
  { pattern: / <= /g, replacement: " < ", label: "<= to <" },
  { pattern: / >= /g, replacement: " > ", label: ">= to >" },
  { pattern: / \+ /g, replacement: " - ", label: "+ to -" },
  { pattern: / - /g, replacement: " + ", label: "- to +" },
  { pattern: / \* /g, replacement: " / ", label: "* to /" },
  { pattern: / && /g, replacement: " || ", label: "&& to ||" },
  { pattern: / \|\| /g, replacement: " && ", label: "|| to &&" },
  { pattern: /\btrue\b/g, replacement: "false", label: "true to false" },
  { pattern: /\bfalse\b/g, replacement: "true", label: "false to true" },
]

// Replace string literals and comments with same-length filler so rules cannot
// match inside them, while offsets still line up with the original text.
export function maskNonCode(code: string): string {
  return code.replace(
    /\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`/g,
    (m) => m.replace(/[^\n]/g, "\u0000")
  )
}

// Deterministic for a given (code, limit): the same asset always draws the same
// mutants, so re-scoring is reproducible.
export function generateMutants(code: string, limit: number): Mutant[] {
  const masked = maskNonCode(code)
  const candidates: Array<Mutant & { key: number }> = []

  for (const rule of RULES) {
    for (const match of masked.matchAll(rule.pattern)) {
      const at = match.index!
      const line = masked.slice(0, at).split("\n").length
      candidates.push({
        key: hash(`${rule.label}:${at}`),
        code: code.slice(0, at) + rule.replacement + code.slice(at + match[0].length),
        description: `line ${line}: ${rule.label}`,
      })
    }
  }

  return candidates
    .sort((a, b) => a.key - b.key)
    .slice(0, limit)
    .map(({ code: mutated, description }) => ({ code: mutated, description }))
}

function hash(text: string): number {
  let h = 2166136261
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619)
  return h >>> 0
}

export type MutationResult = { score: number; killed: number; survived: number; invalid: number }

// Returns null when too few mutants were valid to say anything.
export async function runMutationScore(input: {
  language: Language
  code: string
  tests: string
  dependencies?: TranslationDependencies
  samples: number
  run?: typeof runTests
}): Promise<MutationResult | null> {
  const run = input.run ?? runTests
  let killed = 0
  let survived = 0
  let invalid = 0

  for (const mutant of generateMutants(input.code, input.samples)) {
    const result = await run({
      language: input.language,
      code: mutant.code,
      tests: input.tests,
      dependencies: input.dependencies,
    })

    if (!result.testsTotal) invalid++ // did not build or no report: not evidence either way
    else if (result.status === "failed") killed++
    else survived++
  }

  const valid = killed + survived
  if (valid < 2) return null
  return { score: killed / valid, killed, survived, invalid }
}
