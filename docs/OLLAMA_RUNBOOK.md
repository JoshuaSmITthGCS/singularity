# Runbook — Self-hosting the translation model with Ollama

The worker (`worker/src/llm.ts`) talks to any OpenAI-compatible
`/chat/completions` endpoint. This runbook covers the self-hosted path: Ollama
serving a small open-weight DeepSeek model. For DeepSeek's hosted API, skip to
[§7](#7-alternative-hosted-deepseek-api).

> **Scope.** Translation and auto-tagging both go through this endpoint. A bad
> translation never reaches buyers (the Docker gate rejects it), but a weak or
> misconfigured model shows up as a low pass rate. §6 shows how to measure that.

---

## 1. Hardware

| Setup | Fits | Notes |
| --- | --- | --- |
| GPU, 12 GB+ VRAM | `deepseek-coder-v2:16b` (4-bit, ~9 GB weights) + context | Recommended. Seconds to tens of seconds per variant. |
| Apple Silicon, 16 GB+ unified | Same | Works well; shares RAM with the OS. |
| CPU only, 16 GB+ RAM | Same, slowly | Expect minutes per variant. Fine for testing, painful for a queue. |
| Smaller box | `deepseek-r1:7b` / `deepseek-r1:8b` distills | Weaker at code translation. Emit `<think>` blocks (stripped by the worker). |

`deepseek-coder-v2:16b` is a mixture-of-experts model, so it generates much
faster than its size suggests, but all weights must still be resident in memory.
Context (KV cache) costs extra memory on top of the weights — see §3.

Check current model sizes and tags at <https://ollama.com/library> before
pulling; tags and sizes change.

## 2. Install and start

```bash
# Linux (installs and starts a systemd service)
curl -fsSL https://ollama.com/install.sh | sh

# macOS: install the app from https://ollama.com/download, or `brew install ollama`

ollama pull deepseek-coder-v2:16b
```

Linux: the installer registers `ollama.service` listening on `127.0.0.1:11434`.
macOS app / `ollama serve` does the same. Confirm:

```bash
curl -s http://localhost:11434/api/tags | head -c 300
```

## 3. Raise the context window (do this — it is the #1 failure)

Ollama's default context window is small (a few thousand tokens by default,
depending on version). A prompt longer than the window is **silently
truncated**, so the model translates half a file and the Docker tests fail for
reasons that look like model quality. The OpenAI-compatible endpoint cannot set
`num_ctx` per request, so bake it into a derived model.

Sizing: the publish limits are 80k chars of code + 80k chars of tests
(`src/lib/constants.ts`) ≈ 40–50k input tokens, and the output is roughly the
same size again. Typical assets are far smaller.

```bash
mkdir -p ~/ollama && cat > ~/ollama/Modelfile <<'EOF'
FROM deepseek-coder-v2:16b
PARAMETER num_ctx 32768
PARAMETER temperature 0.2
EOF

ollama create singularity-translator -f ~/ollama/Modelfile
```

- **32768** covers most assets. For maximum-size assets raise to **65536+**, at
  the cost of more VRAM/RAM for the KV cache. If memory is tight, lower it and
  accept that large assets will fail.
- Keep `LLM_MAX_TOKENS` (default 16000) comfortably below
  `num_ctx − input tokens`. With `num_ctx=32768` the default is a sensible cap.
- On recent Ollama versions you can alternatively set a server-wide default with
  `OLLAMA_CONTEXT_LENGTH=32768` in the service environment. The Modelfile route
  works on all versions and is explicit, so prefer it.

## 4. Point the worker at it

In `.env.local` (local) or `/etc/singularity-worker.env` (VM):

```bash
LLM_BASE_URL=http://localhost:11434/v1
LLM_MODEL=singularity-translator
LLM_MAX_TOKENS=16000
LLM_TIMEOUT_MS=600000
# LLM_API_KEY is not needed for a local Ollama.
```

Then `pnpm worker`.

**Where the worker runs matters:**

| Worker location | `LLM_BASE_URL` |
| --- | --- |
| Same machine as Ollama | `http://localhost:11434/v1` |
| Worker in Docker, Ollama on the host | `http://host.docker.internal:11434/v1` (Linux: add `--add-host=host.docker.internal:host-gateway`) |
| Worker on another VM | URL of the Ollama host — see the security note below |
| GitHub Actions runner (`.github/workflows/worker.yml`) | **Cannot reach a local Ollama.** Use §7, or a tunnel to your own box |

**Security.** Ollama has no authentication. Never bind it to `0.0.0.0` on a
public interface. For a remote worker, put it behind a private network
(Tailscale/WireGuard) or a reverse proxy that enforces a bearer token, and set
`LLM_API_KEY` to match — the worker sends it as `Authorization: Bearer`.

## 5. Smoke tests

**Endpoint and JSON mode:**

```bash
curl -s http://localhost:11434/v1/chat/completions \
  -H 'Content-Type: application/json' \
  -d '{
    "model": "singularity-translator",
    "messages": [{"role":"user","content":"Return a JSON object with key ok set to true."}],
    "response_format": {"type": "json_object"}
  }'
```

Expect `choices[0].message.content` to be `{"ok": true}`. The first call is slow
while the model loads into memory.

**Context is actually applied:** run `ollama ps` while a request is in flight and
check the `CONTEXT` column shows your `num_ctx`.

**End to end:** publish a small TypeScript asset in demo-off mode, start
`pnpm worker`, and watch the log. Each non-source language should move
`queued → testing → passed|failed`.

## 6. Measure quality before relying on it

Run 5–10 representative assets (include at least one physics/engine one) and
record, per target language, how many variants pass. Pull the counts from
Supabase:

```sql
select a.title, v.language, v.status, v.tests_passed, v.tests_total
from asset_variants v join assets a on a.id = v.asset_id
order by a.title, v.language;
```

What to expect and what to do:

| Symptom | Likely cause | Fix |
| --- | --- | --- |
| Many failures with `invalid JSON after 2 attempts` | Model ignoring JSON mode, or output truncated | Raise `num_ctx`/`LLM_MAX_TOKENS`; try a larger model |
| Failures only on large assets | Context truncation | §3 |
| `asset too large for the configured model` | Output hit `LLM_MAX_TOKENS` | Raise it, within the context budget |
| C++ and C# fail far more than JS/TS | Model weak at engine-aware adaptation | Expected for small models; try a larger DeepSeek model or the hosted API |
| `LLM request failed (404)` | Model name wrong or not pulled | `ollama list`; match `LLM_MODEL` exactly |
| `fetch failed` / `ECONNREFUSED` | Ollama not running or wrong host | `systemctl status ollama`; see §4 table |
| Timeouts | Slow CPU inference | Raise `LLM_TIMEOUT_MS`, lower `WORKER_CONCURRENCY` |

Concurrency: Ollama queues requests per model by default, so
`WORKER_CONCURRENCY=3` mostly queues LLM calls while the Docker test stages run
in parallel. On a single small GPU, leave it at 1–3; more only helps if Ollama
is configured for parallel requests (`OLLAMA_NUM_PARALLEL`), which multiplies
KV-cache memory.

## 7. Alternative: hosted DeepSeek API

No hardware, works from GitHub Actions:

```bash
LLM_BASE_URL=https://api.deepseek.com/v1
LLM_MODEL=deepseek-chat
LLM_API_KEY=<key from the DeepSeek platform>   # secret — env only, never commit
```

Confirm the model names and context limits in DeepSeek's current API docs; they
change. For Actions, add `LLM_BASE_URL`, `LLM_MODEL` and `LLM_API_KEY` as repo
secrets (see `.github/workflows/worker.yml`).

Note this sends asset source code to a third party. Publishers' code is private
until purchase (CLAUDE.md §7), so check that your terms of service and privacy
policy allow it before enabling this in production. Self-hosting avoids the issue.

## 8. Operations

- **Upgrade the model:** `ollama pull deepseek-coder-v2:16b`, then re-run
  `ollama create singularity-translator -f ~/ollama/Modelfile` to rebuild the
  derived model on the new weights.
- **Logs:** `journalctl -u ollama -f` (Linux).
- **Keep the model warm:** Ollama unloads idle models after ~5 minutes, so the
  next variant pays a load delay. Set `OLLAMA_KEEP_ALIVE=24h` in the service
  environment (`systemctl edit ollama`) if the worker is intermittent.
- **Swap models:** change `LLM_MODEL` only. No code change is needed for any
  OpenAI-compatible model, but re-run §6 — pass rates differ by model.
