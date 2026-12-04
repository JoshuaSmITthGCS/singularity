// Provider-agnostic JSON completion. The worker only needs "give me JSON that
// matches this schema", so the abstraction is that one call. Two wire formats
// cover every host we care about:
//   - "openai": any OpenAI-compatible /chat/completions endpoint (Together,
//     Fireworks, OpenRouter, DeepSeek, Mistral, vLLM, Ollama, ...)
//   - "anthropic": the Messages API, kept for A/B baselines
import Anthropic from "@anthropic-ai/sdk"
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod"
import { z } from "zod"

export type LlmUsage = { inputTokens: number; outputTokens: number }

export type LlmClient = {
  readonly provider: string
  readonly model: string
  completeJson<T extends z.ZodType>(args: {
    system: string
    user: string
    schema: T
    maxTokens: number
  }): Promise<{ data: z.infer<T>; usage: LlmUsage }>
}

export type LlmOptions = {
  provider: "openai" | "anthropic"
  model: string
  apiKey: string
  // Required for "openai"; e.g. https://api.together.xyz/v1
  baseUrl?: string
  // "json_schema" (strict, preferred), "json_object" (schema pasted into the
  // prompt), or "none" for hosts that support neither.
  jsonMode?: "json_schema" | "json_object" | "none"
  timeoutMs?: number
}

export function createLlmClient(options: LlmOptions): LlmClient {
  return options.provider === "anthropic" ? anthropicClient(options) : openAiClient(options)
}

function openAiClient(options: LlmOptions): LlmClient {
  if (!options.baseUrl) throw new Error("baseUrl is required for the openai-compatible provider")
  const baseUrl = options.baseUrl.replace(/\/+$/, "")
  const jsonMode = options.jsonMode ?? "json_schema"

  return {
    provider: "openai",
    model: options.model,
    async completeJson({ system, user, schema, maxTokens }) {
      const jsonSchema = z.toJSONSchema(schema)
      const fallbackHint =
        jsonMode === "json_schema"
          ? ""
          : `\n\nRespond with a single JSON object (no prose, no code fences) matching this JSON Schema:\n${JSON.stringify(jsonSchema)}`

      let lastError: unknown
      let messages: Array<{ role: string; content: string }> = [
        { role: "system", content: system + fallbackHint },
        { role: "user", content: user },
      ]
      const usage: LlmUsage = { inputTokens: 0, outputTokens: 0 }

      // One repair attempt: open models occasionally emit invalid JSON or miss
      // a field; feeding the error back fixes most of those.
      for (let attempt = 0; attempt < 2; attempt++) {
        const body: Record<string, unknown> = {
          model: options.model,
          messages,
          max_tokens: maxTokens,
          temperature: 0.2,
        }
        if (jsonMode === "json_schema") {
          body.response_format = {
            type: "json_schema",
            json_schema: { name: "result", strict: true, schema: jsonSchema },
          }
        } else if (jsonMode === "json_object") {
          body.response_format = { type: "json_object" }
        }

        const response = await fetch(`${baseUrl}/chat/completions`, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${options.apiKey}` },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(options.timeoutMs ?? 600_000),
        })

        if (!response.ok) {
          // Status only: response bodies from some hosts echo request content.
          throw new Error(`LLM request failed (${response.status} ${response.statusText})`)
        }

        const payload = (await response.json()) as {
          choices?: Array<{ message?: { content?: string }; finish_reason?: string }>
          usage?: { prompt_tokens?: number; completion_tokens?: number }
        }
        usage.inputTokens += payload.usage?.prompt_tokens ?? 0
        usage.outputTokens += payload.usage?.completion_tokens ?? 0

        const choice = payload.choices?.[0]
        if (choice?.finish_reason === "length") {
          throw new Error("LLM output hit max_tokens before completing — asset too large")
        }

        const text = choice?.message?.content ?? ""
        try {
          return { data: schema.parse(JSON.parse(extractJson(text))), usage }
        } catch (error) {
          lastError = error
          messages = [
            ...messages,
            { role: "assistant", content: text },
            {
              role: "user",
              content: `That response was invalid: ${error instanceof Error ? error.message.slice(0, 500) : "parse error"}. Return the complete corrected JSON object only.`,
            },
          ]
        }
      }
      throw new Error(`LLM returned invalid JSON after retry: ${lastError instanceof Error ? lastError.message.slice(0, 300) : "unknown"}`)
    },
  }
}

// Strip code fences and any leading/trailing prose some models add around JSON.
export function extractJson(text: string): string {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/)
  const candidate = (fenced ? fenced[1] : text).trim()
  const start = candidate.indexOf("{")
  const end = candidate.lastIndexOf("}")
  return start >= 0 && end > start ? candidate.slice(start, end + 1) : candidate
}

function anthropicClient(options: LlmOptions): LlmClient {
  const client = new Anthropic({ apiKey: options.apiKey })
  return {
    provider: "anthropic",
    model: options.model,
    async completeJson({ system, user, schema, maxTokens }) {
      const message = await client.messages
        .stream({
          model: options.model,
          max_tokens: maxTokens,
          thinking: { type: "adaptive" },
          output_config: { effort: "medium", format: zodOutputFormat(schema) },
          system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
          messages: [{ role: "user", content: user }],
        })
        .finalMessage()

      if (message.stop_reason === "max_tokens") {
        throw new Error("LLM output hit max_tokens before completing — asset too large")
      }
      const block = message.content.find((b) => b.type === "text")
      if (!block || block.type !== "text") throw new Error("LLM response contained no text output")
      return {
        data: schema.parse(JSON.parse(block.text)),
        usage: { inputTokens: message.usage.input_tokens, outputTokens: message.usage.output_tokens },
      }
    },
  }
}
