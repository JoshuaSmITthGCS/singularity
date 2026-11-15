import path from "node:path"
import { config as loadEnv } from "dotenv"

loadEnv({ path: path.resolve(process.cwd(), "../.env.local") })
loadEnv()

export const workerConfig = {
  supabaseUrl: requireEnv("NEXT_PUBLIC_SUPABASE_URL"),
  serviceRoleKey: requireEnv("SUPABASE_SERVICE_ROLE_KEY"),
  // Any OpenAI-compatible endpoint serving an open-weight model. Defaults target
  // a local Ollama daemon running a small DeepSeek coder model; point
  // LLM_BASE_URL at vLLM or https://api.deepseek.com/v1 (with LLM_API_KEY) to
  // change host. The key is optional because self-hosted servers need none.
  llmBaseUrl: (process.env.LLM_BASE_URL || "http://localhost:11434/v1").replace(/\/+$/, ""),
  llmModel: process.env.LLM_MODEL || "deepseek-coder-v2:16b",
  llmApiKey: process.env.LLM_API_KEY || undefined,
  // Output ceiling per call. Small models have far smaller context windows than
  // the old 64k; raise it only if the served model's window allows.
  llmMaxTokens: Number(process.env.LLM_MAX_TOKENS || 16000),
  // Local inference on a CPU/small GPU is slow; allow long generations.
  llmTimeoutMs: Number(process.env.LLM_TIMEOUT_MS || 600000),
  workerId: process.env.WORKER_ID || "worker-local-1",
  pollIntervalMs: Number(process.env.WORKER_POLL_INTERVAL_MS || 5000),
  claimTimeoutMinutes: Number(process.env.WORKER_CLAIM_TIMEOUT_MINUTES || 10),
  // How many variants to translate+test at once. Each slot runs its own claim
  // loop, so up to this many asset_variants rows (e.g. every non-source
  // language of one asset) get their LLM call and Docker run in parallel
  // instead of queued behind each other. Each slot can briefly need ~1 CPU +
  // 512MB during the Docker test stage (test-runner.ts), so size this to the
  // host, not just the language count -- 3 is a safe default for a modest
  // 2-4GB VM; a beefier host (or LANGUAGES.length, currently 5) can go higher.
  concurrency: Number(process.env.WORKER_CONCURRENCY || 3),
  // For scheduled/CI-style runners (no persistent host to poll from): drain
  // whatever's queued right now, then exit cleanly instead of polling forever.
  exitWhenIdle: process.env.WORKER_EXIT_WHEN_IDLE === "true",
}

function requireEnv(name: string) {
  const value = process.env[name]

  if (!value) {
    throw new Error(`${name} is required`)
  }

  return value
}
