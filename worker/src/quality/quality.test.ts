import { describe, expect, it } from "vitest"
import { generateMutants, maskNonCode, runMutationScore } from "./mutation.js"
import { computeLayeredQuality, type QualityInput } from "./score.js"
import { computeStaticMetrics, hygieneScore } from "./static-metrics.js"
import { rubricToUnit } from "./judge.js"

const tidy = `// Clamp helper
export function clamp(v: number, lo: number, hi: number): number {
  if (v < lo) return lo
  if (v > hi) return hi
  return v
}
`
const tests = `expect(clamp(5, 0, 3)).toBe(3)\nexpect(clamp(-1, 0, 3)).toBe(0)\nexpect(clamp(2, 0, 3)).toBe(2)\n`
const metrics = computeStaticMetrics(tidy, tests, "typescript")
const base: QualityInput = { sourceTestsTotal: 10, variantsPassed: 5, variantsTotal: 5, metrics, mutationScore: null, judgeUnit: null }

describe("static metrics", () => {
  it("rewards small documented functions and punishes a sprawling one", () => {
    const sprawl = "function big() {\n" + "  if (a && b) { x() }\n".repeat(300) + "}\n"
    const bad = computeStaticMetrics(sprawl + "// TODO\n// TODO\n", "", "typescript")
    expect(hygieneScore(metrics)).toBeGreaterThan(hygieneScore(bad))
  })
  it("saturates comment padding", () => {
    const padded = computeStaticMetrics("// c\n".repeat(500) + tidy, tests, "typescript")
    expect(hygieneScore(padded)).toBeLessThanOrEqual(1)
  })
})

describe("mutation", () => {
  it("does not mutate inside strings or comments", () => {
    const code = 'const s = "a < b" // x < y\nconst ok = i < n\n'
    expect(maskNonCode(code)).not.toContain("a < b")
    const mutants = generateMutants(code, 10)
    expect(mutants).toHaveLength(1)
    expect(mutants[0].code).toContain('"a < b" // x < y')
    expect(mutants[0].code).toContain("i <= n")
  })
  it("is deterministic and respects the limit", () => {
    expect(generateMutants(tidy, 2)).toEqual(generateMutants(tidy, 2))
    expect(generateMutants(tidy, 1)).toHaveLength(1)
  })
  it("scores killed vs survived and discards mutants that do not build", async () => {
    const results = [
      { status: "failed", testsTotal: 3, testsPassed: 1, testsFailed: 2, output: "" }, // killed
      { status: "passed", testsTotal: 3, testsPassed: 3, testsFailed: 0, output: "" }, // survived
      { status: "failed", testsTotal: null, testsPassed: null, testsFailed: null, output: "" }, // build error
      { status: "failed", testsTotal: 3, testsPassed: 0, testsFailed: 3, output: "" }, // killed
    ] as const
    let i = 0
    const out = await runMutationScore({
      language: "typescript",
      code: "a < b; c + d; e == f; g && h",
      tests: "",
      samples: 4,
      run: async () => results[i++] as never,
    })
    expect(out).toMatchObject({ killed: 2, survived: 1, invalid: 1 })
    expect(out!.score).toBeCloseTo(2 / 3)
  })
  it("returns null when too few mutants are valid", async () => {
    const out = await runMutationScore({
      language: "typescript", code: "a < b", tests: "", samples: 3,
      run: async () => ({ status: "failed", testsTotal: null, testsPassed: null, testsFailed: null, output: "" }),
    })
    expect(out).toBeNull()
  })
})

describe("computeLayeredQuality", () => {
  it("stays inside 0-5 and never drops below the verified base", () => {
    const worst = computeLayeredQuality({ ...base, sourceTestsTotal: null, variantsPassed: 0, mutationScore: 0, judgeUnit: 0, metrics: computeStaticMetrics("", "", "typescript") })
    const best = computeLayeredQuality({ ...base, sourceTestsTotal: 500, mutationScore: 1, judgeUnit: 1, metrics: { ...metrics, commentRatio: 0.2, assertionsPerKloc: 100, branchesPerFunction: 1, longestFunctionLines: 5, todoCount: 0 } })
    expect(worst.score).toBeGreaterThanOrEqual(2)
    expect(best.score).toBeLessThanOrEqual(5)
    expect(best.score).toBeCloseTo(5, 1)
  })
  it("a weak suite that survives mutation scores below a strong one", () => {
    const weak = computeLayeredQuality({ ...base, mutationScore: 0.1 })
    const strong = computeLayeredQuality({ ...base, mutationScore: 0.9 })
    expect(strong.score).toBeGreaterThan(weak.score)
  })
  it("caps the judge's influence at 30% of the pool", () => {
    const lo = computeLayeredQuality({ ...base, judgeUnit: 0 }).score
    const hi = computeLayeredQuality({ ...base, judgeUnit: 1 }).score
    expect(hi - lo).toBeLessThanOrEqual(3 * 0.3 + 0.01)
    expect(hi).toBeGreaterThan(lo)
  })
  it("does not penalize missing optional signals", () => {
    const off = computeLayeredQuality(base)
    expect(off.signals.mutation).toBeNull()
    expect(off.weights).toEqual({ deterministic: 1, judge: 0 })
    expect(off.score).toBeGreaterThan(2)
  })
  it("reports per-signal points that add up to the pool earned", () => {
    for (const extras of [{}, { mutationScore: 0.5 }, { mutationScore: 0.5, judgeUnit: 0.8 }]) {
      const q = computeLayeredQuality({ ...base, ...extras })
      const c = Object.values(q.contributions)
      const maxSum = c.reduce((n, x) => n + x.max, 0)
      const earnedSum = c.reduce((n, x) => n + x.earned, 0)
      expect(maxSum).toBeCloseTo(3, 1)
      expect(2 + earnedSum).toBeCloseTo(q.score, 1)
    }
    expect(computeLayeredQuality(base).contributions.mutation).toEqual({ earned: 0, max: 0 })
  })
  it("saturates test-count padding", () => {
    expect(computeLayeredQuality({ ...base, sourceTestsTotal: 20 }).score).toBe(computeLayeredQuality({ ...base, sourceTestsTotal: 900 }).score)
  })
})

describe("judge rubric", () => {
  it("maps 1-5 onto 0-1", () => {
    const r = (n: number) => ({ readability: n, api_design: n, error_handling: n, test_quality: n, reusability: n, rationale: "" })
    expect(rubricToUnit(r(1))).toBe(0)
    expect(rubricToUnit(r(3))).toBe(0.5)
    expect(rubricToUnit(r(5))).toBe(1)
  })
})
