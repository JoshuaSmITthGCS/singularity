import { z } from "zod"

// Mirrors worker/src/quality/score.ts (QualityBreakdown). The column is jsonb,
// so parse it instead of trusting a cast: a malformed or older row should hide
// the panel's detail rather than crash the asset page.
const contribution = z.object({ earned: z.number(), max: z.number() })

const breakdownSchema = z.object({
  version: z.literal(2),
  score: z.number(),
  signals: z.object({
    depth: z.number(),
    portability: z.number(),
    mutation: z.number().nullable(),
    hygiene: z.number(),
    judge: z.number().nullable(),
  }),
  contributions: z.object({
    depth: contribution,
    portability: contribution,
    mutation: contribution,
    hygiene: contribution,
    judge: contribution,
  }),
})

export type QualityBreakdown = z.infer<typeof breakdownSchema>
export type QualitySignal = keyof QualityBreakdown["signals"]

export function parseQualityBreakdown(value: unknown): QualityBreakdown | null {
  const parsed = breakdownSchema.safeParse(value)
  return parsed.success ? parsed.data : null
}

// What each signal measures, in buyer terms. `off` explains an unmeasured one.
export const QUALITY_SIGNALS: Array<{
  key: QualitySignal
  label: string
  what: string
  off: string
}> = [
  {
    key: "depth",
    label: "Test depth",
    what: "How many tests back the original. Gains flatten after about 20 tests.",
    off: "",
  },
  {
    key: "portability",
    label: "Portability",
    what: "Share of the five languages where the translated tests also passed.",
    off: "",
  },
  {
    key: "mutation",
    label: "Fault detection",
    what: "Share of deliberately injected bugs the tests caught. High means the tests actually check behavior.",
    off: "Not measured for this asset.",
  },
  {
    key: "hygiene",
    label: "Code hygiene",
    what: "Function size, branching, documentation, and assertion density.",
    off: "",
  },
  {
    key: "judge",
    label: "Reviewer rubric",
    what: "An AI reviewer's grade on readability, API design, error handling, and test quality. Weighs at most 30% of the variable score.",
    off: "Not measured for this asset.",
  },
]
