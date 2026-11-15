import { z } from "zod"
import { workerConfig } from "./config.js"

// Provider-neutral JSON completion over the OpenAI-compatible chat API. Ollama,
// vLLM, llama.cpp server, and DeepSeek's hosted API all speak it, so swapping the
// open-weight model or its host is an env change, not a code change.
//
// Small open models have no schema-constrained decoding like the Messages API,
// so we ask for JSON mode, embed the JSON Schema in the prompt, validate with
// Zod, and feed the validation error back for one repair attempt.

type ChatMessage = { role: "system" | "user" | "assistant"; content: string }

type ChatResponse = {
  choices?: { message?: { content?: string | null }; finish_reason?: string }[]
}

const MAX_ATTEMPTS = 2

export async function completeJson<T extends z.ZodType>(options: {
  system: string
  user: string
  schema: T
  maxTokens?: number
}): Promise<z.infer<T>> {
  const jsonSchema = JSON.stringify(z.toJSONSchema(options.schema))

  const messages: ChatMessage[] = [
    {
      role: "system",
      content: [
        options.system,
        "",
        "Respond with a single JSON object and nothing else — no markdown fences, no commentary.",
        `The object must validate against this JSON Schema: ${jsonSchema}`,
      ].join("\n"),
    },
    { role: "user", content: options.user },
  ]

  let lastError = "unknown error"

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const raw = await chat(messages, options.maxTokens ?? workerConfig.llmMaxTokens)

    try {
      return options.schema.parse(JSON.parse(extractJson(raw))) as z.infer<T>
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error)
      messages.push(
        { role: "assistant", content: raw },
        {
          role: "user",
          content: `That response was invalid: ${lastError.slice(0, 1500)}\nReturn the corrected JSON object only.`,
        },
      )
    }
  }

  throw new Error(`LLM returned invalid JSON after ${MAX_ATTEMPTS} attempts: ${lastError.slice(0, 300)}`)
}

async function chat(messages: ChatMessage[], maxTokens: number): Promise<string> {
  const headers: Record<string, string> = { "Content-Type": "application/json" }
  if (workerConfig.llmApiKey) headers.Authorization = `Bearer ${workerConfig.llmApiKey}`

  const response = await fetch(`${workerConfig.llmBaseUrl}/chat/completions`, {
    method: "POST",
    headers,
    signal: AbortSignal.timeout(workerConfig.llmTimeoutMs),
    body: JSON.stringify({
      model: workerConfig.llmModel,
      messages,
      max_tokens: maxTokens,
      temperature: 0.2,
      response_format: { type: "json_object" },
    }),
  })

  if (!response.ok) {
    // Truncate: provider bodies can echo request content.
    throw new Error(`LLM request failed (${response.status}): ${(await response.text()).slice(0, 300)}`)
  }

  const body = (await response.json()) as ChatResponse
  const choice = body.choices?.[0]

  if (choice?.finish_reason === "length") {
    throw new Error("LLM output hit max_tokens before completing — asset too large for the configured model")
  }

  const content = choice?.message?.content
  if (!content) throw new Error("LLM response contained no text output")

  return content
}

// Reasoning-distilled models (R1 family) emit <think> blocks, and some servers
// ignore JSON mode and wrap output in fences. Strip both, then slice to the
// outermost object as a last resort.
function extractJson(raw: string) {
  const text = raw
    .replace(/<think>[\s\S]*?<\/think>/g, "")
    .replace(/^\s*```(?:json)?\s*/i, "")
    .replace(/\s*```\s*$/, "")
    .trim()

  const start = text.indexOf("{")
  const end = text.lastIndexOf("}")
  return start >= 0 && end > start ? text.slice(start, end + 1) : text
}
