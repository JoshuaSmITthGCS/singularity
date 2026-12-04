// Layered quality score (TRD §7.4). Replaces the two-signal heuristic.
//
//   gate     source variant verified green                       (caller)
//   base     2.0 points for passing the gate
//   pool     3.0 points split across the signals below
//     deterministic (70% of the pool when a judge is present, 100% otherwise)
//       suite depth    0.35   log-scaled test count
//       portability    0.35   share of sibling languages that passed
//       mutation       0.20   share of injected faults the tests caught (optional)
//       hygiene        0.10   complexity / function size / docs / assertion density
//     judge          30% cap, rubric LLM (optional)
//
// Missing optional signals are dropped and the rest renormalized, so an asset
// is never penalized for infrastructure that was switched off. The 0-5 range
// and the $3.50 price ceiling are unchanged.
import { hygieneScore, type StaticMetrics } from "./static-metrics.js"

const BASE = 2.0
const POOL = 3.0
const JUDGE_WEIGHT = 0.3
const SUITE_DEPTH_SATURATION = 20

const DETERMINISTIC_WEIGHTS = { depth: 0.35, portability: 0.35, mutation: 0.2, hygiene: 0.1 } as const

export type QualityInput = {
  sourceTestsTotal: number | null
  variantsPassed: number
  variantsTotal: number
  metrics: StaticMetrics
  mutationScore: number | null // 0-1, null when not run / inconclusive
  judgeUnit: number | null // 0-1, null when no judge
}

export type QualityBreakdown = {
  version: 2
  score: number
  signals: {
    depth: number
    portability: number
    mutation: number | null
    hygiene: number
    judge: number | null
  }
  weights: { deterministic: number; judge: number }
  // Points each signal contributed out of the 3.0 pool, with the most it could
  // have contributed. max is 0 for a signal that was not measured, so the page
  // can say "not measured" instead of showing a misleading zero.
  contributions: Record<"depth" | "portability" | "mutation" | "hygiene" | "judge", { earned: number; max: number }>
}

const clamp01 = (n: number) => (Number.isNaN(n) ? 0 : Math.min(1, Math.max(0, n)))

export function computeLayeredQuality(input: QualityInput): QualityBreakdown {
  const depth =
    input.sourceTestsTotal && input.sourceTestsTotal > 0
      ? clamp01(Math.log2(1 + input.sourceTestsTotal) / Math.log2(1 + SUITE_DEPTH_SATURATION))
      : 0
  const portability = input.variantsTotal > 0 ? clamp01(input.variantsPassed / input.variantsTotal) : 0
  const mutation = input.mutationScore === null ? null : clamp01(input.mutationScore)
  const hygiene = hygieneScore(input.metrics)
  const judge = input.judgeUnit === null ? null : clamp01(input.judgeUnit)

  const parts: Array<[number, number]> = [
    [DETERMINISTIC_WEIGHTS.depth, depth],
    [DETERMINISTIC_WEIGHTS.portability, portability],
    [DETERMINISTIC_WEIGHTS.hygiene, hygiene],
  ]
  if (mutation !== null) parts.push([DETERMINISTIC_WEIGHTS.mutation, mutation])
  const weightSum = parts.reduce((n, [w]) => n + w, 0)
  const deterministic = parts.reduce((n, [w, v]) => n + w * v, 0) / weightSum

  const judgeWeight = judge === null ? 0 : JUDGE_WEIGHT
  const detShare = (1 - judgeWeight) * POOL
  const contribution = (weight: number | null, value: number | null) => {
    const max = weight === null || value === null ? 0 : round2((weight / weightSum) * detShare)
    return { earned: value === null ? 0 : round2(max * value), max }
  }
  const blended = (1 - judgeWeight) * deterministic + judgeWeight * (judge ?? 0)
  const score = Math.round((BASE + POOL * blended) * 100) / 100

  return {
    version: 2,
    score: Math.min(5, score),
    signals: { depth, portability, mutation, hygiene, judge },
    weights: { deterministic: 1 - judgeWeight, judge: judgeWeight },
    contributions: {
      depth: contribution(DETERMINISTIC_WEIGHTS.depth, depth),
      portability: contribution(DETERMINISTIC_WEIGHTS.portability, portability),
      mutation: contribution(mutation === null ? null : DETERMINISTIC_WEIGHTS.mutation, mutation),
      hygiene: contribution(DETERMINISTIC_WEIGHTS.hygiene, hygiene),
      judge: {
        max: judge === null ? 0 : round2(judgeWeight * POOL),
        earned: judge === null ? 0 : round2(judgeWeight * POOL * judge),
      },
    },
  }
}

const round2 = (n: number) => Math.round(n * 100) / 100
