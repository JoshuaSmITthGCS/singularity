// Head-to-head translation eval. For every model x asset x target language:
// translate, run the real Docker sandbox, record pass/fail, tokens, latency,
// and cost. Needs Docker + the runner images (pnpm build:images) but no
// Supabase. The sandbox verdict is the metric, so results mean the same thing
// as production verification.
//
//   tsx src/eval/run-eval.ts --models src/eval/models.json \
//     [--languages javascript,java,csharp,cpp] [--assets eval-jump] \
//     [--concurrency 2] [--out eval-results]
//
// Prices in models.json are USD per million tokens (check each host's pricing
// page; the example values are placeholders).
import fs from "node:fs/promises"
import path from "node:path"
import { createLlmClient } from "../llm.js"
import { runTests } from "../test-runner.js"
import { translateWithClient } from "../translation-core.js"
import type { Language } from "../types.js"
import { EVAL_ASSETS } from "./fixtures.js"

type ModelSpec = {
  name: string
  baseUrl: string
  model: string
  apiKeyEnv: string
  jsonMode?: "json_schema" | "json_object" | "none"
  priceInPerM: number
  priceOutPerM: number
}

type Row = {
  model: string
  asset: string
  language: Language
  passed: boolean
  testsPassed: number | null
  testsTotal: number | null
  costUsd: number
  seconds: number
  error?: string
}

const ALL_TARGETS: Language[] = ["javascript", "java", "csharp", "cpp"]

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 ? process.argv[i + 1] : undefined
}

async function main() {
  const modelsPath = arg("models")
  if (!modelsPath) throw new Error("--models <file.json> is required (see src/eval/models.example.json)")
  const specs = JSON.parse(await fs.readFile(modelsPath, "utf8")) as ModelSpec[]
  const languages = (arg("languages")?.split(",") ?? ALL_TARGETS) as Language[]
  const assetFilter = arg("assets")?.split(",")
  const assets = EVAL_ASSETS.filter((a) => !assetFilter || assetFilter.includes(a.id))
  const concurrency = Number(arg("concurrency") ?? 2)
  const outDir = arg("out") ?? "eval-results"

  const jobs: Array<() => Promise<Row>> = []
  for (const spec of specs) {
    const apiKey = process.env[spec.apiKeyEnv]
    if (!apiKey) {
      console.warn(`Skipping ${spec.name}: ${spec.apiKeyEnv} is not set`)
      continue
    }
    const client = createLlmClient({
      provider: "openai",
      model: spec.model,
      apiKey,
      baseUrl: spec.baseUrl,
      jsonMode: spec.jsonMode,
    })
    for (const asset of assets) {
      for (const language of languages) {
        jobs.push(async () => {
          const started = Date.now()
          const row: Row = {
            model: spec.name,
            asset: asset.id,
            language,
            passed: false,
            testsPassed: null,
            testsTotal: null,
            costUsd: 0,
            seconds: 0,
          }
          try {
            const { result, usage } = await translateWithClient(client, asset, language)
            row.costUsd = (usage.inputTokens * spec.priceInPerM + usage.outputTokens * spec.priceOutPerM) / 1e6
            const test = await runTests({
              language,
              code: result.translated_code,
              tests: result.translated_tests,
              dependencies: result.dependencies,
            })
            row.passed = test.status === "passed"
            row.testsPassed = test.testsPassed
            row.testsTotal = test.testsTotal
          } catch (error) {
            row.error = error instanceof Error ? error.message.slice(0, 300) : "unknown error"
          }
          row.seconds = (Date.now() - started) / 1000
          console.log(`${row.passed ? "PASS" : "FAIL"} ${row.model} ${row.asset} -> ${row.language}${row.error ? ` (${row.error})` : ""}`)
          return row
        })
      }
    }
  }

  const rows: Row[] = []
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(concurrency, jobs.length) }, async () => {
      while (next < jobs.length) rows.push(await jobs[next++]())
    })
  )

  await fs.mkdir(outDir, { recursive: true })
  await fs.writeFile(path.join(outDir, "rows.json"), JSON.stringify(rows, null, 2))
  const report = summarize(rows)
  await fs.writeFile(path.join(outDir, "summary.md"), report)
  console.log("\n" + report)
}

function summarize(rows: Row[]): string {
  const models = [...new Set(rows.map((r) => r.model))]
  const out: string[] = ["| Model | Pass rate | Cost / passing variant | Avg latency | Errors |", "|---|---|---|---|---|"]
  for (const m of models) {
    const mine = rows.filter((r) => r.model === m)
    const passed = mine.filter((r) => r.passed)
    const cost = mine.reduce((n, r) => n + r.costUsd, 0)
    out.push(
      `| ${m} | ${passed.length}/${mine.length} (${((100 * passed.length) / mine.length).toFixed(0)}%) | ` +
        `${passed.length ? "$" + (cost / passed.length).toFixed(4) : "n/a"} | ` +
        `${(mine.reduce((n, r) => n + r.seconds, 0) / mine.length).toFixed(1)}s | ${mine.filter((r) => r.error).length} |`
    )
  }
  out.push("", "Pass rate by target language:", "", `| Model | ${ALL_TARGETS.join(" | ")} |`, `|---|${ALL_TARGETS.map(() => "---").join("|")}|`)
  for (const m of models) {
    const cells = ALL_TARGETS.map((l) => {
      const rs = rows.filter((r) => r.model === m && r.language === l)
      return rs.length ? `${rs.filter((r) => r.passed).length}/${rs.length}` : "-"
    })
    out.push(`| ${m} | ${cells.join(" | ")} |`)
  }
  return out.join("\n") + "\n"
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
