import http from "node:http"
import { describe, expect, it } from "vitest"
import { z } from "zod"
import { createLlmClient, extractJson } from "./llm.js"

describe("llm", () => {
  it("extractJson strips fences and prose", () => {
    expect(extractJson('Sure!\n```json\n{"a":1}\n```')).toBe('{"a":1}')
    expect(extractJson('here {"a":1} done')).toBe('{"a":1}')
  })

  it("openai client repairs invalid output once", async () => {
    let calls = 0
    const server = http.createServer((req, res) => {
      req.resume()
      req.on("end", () => {
        calls++
        const content = calls === 1 ? "not json" : '```json\n{"ok": true}\n```'
        res.setHeader("content-type", "application/json")
        res.end(JSON.stringify({ choices: [{ message: { content }, finish_reason: "stop" }], usage: { prompt_tokens: 10, completion_tokens: 5 } }))
      })
    })
    await new Promise<void>((r) => server.listen(0, r))
    const port = (server.address() as { port: number }).port
    const client = createLlmClient({ provider: "openai", model: "m", apiKey: "k", baseUrl: `http://127.0.0.1:${port}/v1` })
    const { data, usage } = await client.completeJson({ system: "s", user: "u", schema: z.object({ ok: z.boolean() }), maxTokens: 100 })
    server.close()
    expect(data.ok).toBe(true)
    expect(calls).toBe(2)
    expect(usage).toEqual({ inputTokens: 20, outputTokens: 10 })
  })
})
