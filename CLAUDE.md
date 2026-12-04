# Singularity — AI-Verified Multi-Language Code Marketplace

> **For Claude / contributors:** This file is the single source of truth for how
> the codebase is laid out and how it behaves. It overrides assumptions from
> training data. If you change architecture, update this file in the same PR.

---

## 1. What this is (in one paragraph)

**Singularity** is a marketplace for **game-development code assets**. A developer
publishes a piece of source code + its tests **once**, in any one of five
supported languages. The platform uses an LLM to **translate** that asset into
the other languages, **runs the translated tests in a Docker sandbox**, and only
lists variants that **actually pass**. Buyers browse the marketplace, see a
green/yellow/red verification badge per language, and purchase a variant in the
language/engine they actually use — delivered as a GitHub PR or a direct
download. Payments and payouts run through **Whop**; the developer keeps the
majority of each sale.

The differentiator is **verified translation**: buyers never receive code that
hasn't been compiled and tested in the target language first.

---

## 2. Supported languages & engines

The language matrix is **game-dev oriented** (defined in `src/lib/constants.ts`):

| Language     | Primary engines / runtimes                        |
| ------------ | ------------------------------------------------- |
| `typescript` | Node.js, Phaser, Babylon.js, Three.js             |
| `javascript` | Node.js, Phaser, PixiJS, web                       |
| `java`       | libGDX, jMonkeyEngine, Minecraft mods, Android     |
| `csharp`     | Unity, Godot, MonoGame, .NET                       |
| `cpp`        | Unreal Engine, custom/native engines               |

Because the audience is game developers, translation is **physics- and
engine-aware**: the worker converts coordinate systems, unit scales, gravity
constants, naming conventions, and engine API calls between targets (see §6.3
of the TRD and `worker/src/translator.ts`).

> **Note:** There is **no Python** in this codebase. Earlier drafts of the docs
> mentioned Python/Stripe/GPT — those are stale. The real stack is below.

---

## 3. Technology stack (actual)

**Frontend & API** — Next.js 15.5 (App Router, Turbopack), React 19, TypeScript
(strict), Tailwind CSS 4, shadcn-style primitives in `src/components/ui`,
`lucide-react` icons. Validation with **Zod 4**. Type is Newsreader (editorial
display), Archivo (UI), JetBrains Mono (data/code), loaded via `next/font`.

**Database & Auth** — Supabase (Postgres + Auth + Row-Level Security). GitHub
OAuth as the auth provider. Generated types in `src/types/database.ts`.

**AI translation** — provider-agnostic (`worker/src/llm.ts`). `TRANSLATION_PROVIDER=openai`
targets any OpenAI-compatible endpoint (Together, Fireworks, OpenRouter, DeepSeek,
vLLM) with `TRANSLATION_BASE_URL` / `TRANSLATION_MODEL` / `TRANSLATION_API_KEY`;
unset keeps Anthropic (`ANTHROPIC_MODEL`). Output is Zod-validated with one repair
retry. Rules + schema live in `worker/src/translation-core.ts`. Compare models with
`pnpm --filter @singularity/worker eval -- --models src/eval/models.json` (runs the
real Docker sandbox; see `worker/src/eval/`). Auto-tagging still uses Anthropic.

**Test execution** — Docker sandboxes, one image per language
(`worker/docker/*.Dockerfile`), driven by `dockerode`. Two-stage: install
(network on, tight limits) → test (network off, read-only fs).

**Payments** — **Whop** ("Whop for Platforms" / connected accounts). Developers
connect a child company under the platform parent company; buyers check out via
Whop; webhooks confirm payment and trigger delivery; payouts go to the developer.

**Background worker** — long-running Node process (`worker/`), run with `tsx`,
polls the DB for translation jobs using `FOR UPDATE SKIP LOCKED`.

---

## 4. Demo mode vs. real backend

The app **boots with zero external services** by default. `src/lib/demo-mode.ts`:

```ts
isDemoMode() === true  // unless NEXT_PUBLIC_REAL_BACKEND="true" AND SINGULARITY_REAL_BACKEND="true"
```

- **Demo mode (default):** all API routes and pages serve seeded fixtures from
  `src/lib/demo-data.ts`. Publish/purchase are simulated. No Supabase, Whop,
  GitHub, Anthropic, or Docker required. This is what runs on a fresh clone.
- **Real backend:** set both `NEXT_PUBLIC_REAL_BACKEND=true` and
  `SINGULARITY_REAL_BACKEND=true`, supply the env vars, and the same routes hit
  Supabase / Whop / GitHub / the worker.

**When editing any API route or data-loading function, handle the demo branch
first, then the real branch.** Every route in `src/app/api/**` follows this
pattern — keep it consistent.

---

## 5. Repository layout

```
singularity/
├── src/
│   ├── app/                              # Next.js App Router
│   │   ├── page.tsx                      # Landing page
│   │   ├── marketplace/                  # Browse grid + [assetId] detail
│   │   ├── publish/                      # Publish wizard page
│   │   ├── pilot-demo/                   # Enterprise pilot walkthrough (demo-only, client state)
│   │   ├── dashboard/                    # Developer dashboard
│   │   ├── procurements/                 # Purchase history + [id] delivery view
│   │   ├── auth/callback/                # Supabase OAuth callback
│   │   ├── .well-known/security.txt/     # RFC 9116 disclosure (TRD §11.4)
│   │   └── api/
│   │       ├── assets/                   # POST create, [id] read/update
│   │       ├── procurements/             # POST purchase + inline delivery
│   │       ├── search/                   # GET structured + free-text search
│   │       ├── client/env-config/        # GET/PUT client environment config
│   │       ├── github/                   # repos, files, install
│   │       ├── whop/                      # connect, payouts
│   │       ├── webhooks/                 # github, whop
│   │       ├── health/                   # liveness probe (TRD §2.1)
│   │       └── ready/                    # readiness probe (TRD §2.1)
│   │
│   ├── components/                       # React components
│   │   ├── ui/                           # primitives (button, input, select, ...)
│   │   ├── AppShell, SideNav             # app shell + persistent nav rail
│   │   ├── PageHeader                    # PageHeader / Page / Panel / EmptyState
│   │   ├── Verification                  # VerificationMatrix + VerificationStrip
│   │   ├── QualityBreakdown              # per-signal quality score panel (asset page)
│   │   ├── AssetCard, SearchResultCard   # marketplace list rows
│   │   ├── LanguageBadge, ProcurementStatus
│   │   ├── PublishForm                   # publish wizard (source→catalog→pricing→verify)
│   │   ├── PurchaseForm
│   │   ├── PilotDemo                     # component → simulation → expert decision walkthrough
│   │   ├── MarketplaceSearch             # search/filter UI
│   │   ├── WhopConnectButton, WhopPayoutsButton, GitHubInstallButton
│   │   └── AuthButton, ServiceNotice
│   │
│   ├── lib/
│   │   ├── supabase/                     # client / server / admin / middleware
│   │   ├── github/                       # app auth + octokit client
│   │   ├── whop/                         # client, config, webhook verification
│   │   ├── marketplace/                  # queries.ts (listings) + search.ts (filters)
│   │   ├── procurements/                 # delivery logic (PR / download), revenue split
│   │   ├── taxonomy.ts                   # TagSchema controlled vocabulary (TRD §4.5)
│   │   ├── pricing.ts                    # unit-economics pricing formula (TRD §7.4)
│   │   ├── quality.ts                    # zod parse + labels for assets.quality_breakdown
│   │   ├── pilot-demo.ts                 # toy layout model, decision-record helpers (pure)
│   │   ├── pilot-demo-fixtures.ts        # server-only fixtures + provenance hashing
│   │   ├── validation.ts                 # all Zod schemas
│   │   ├── api.ts                        # dataResponse / errorResponse envelopes (TRD §8.2)
│   │   ├── constants.ts                  # languages, splits, limits
│   │   ├── demo-mode.ts, demo-data.ts    # demo toggle + fixtures
│   │   └── env-validation.ts             # required env-var checks
│   │
│   └── types/database.ts                 # Supabase row/insert/view types
│
├── worker/
│   ├── src/
│   │   ├── index.ts                      # main poll→translate→test→publish loop
│   │   ├── claim.ts                      # SKIP LOCKED job claiming
│   │   ├── translator.ts                 # Claude translation + engine adaptation rules
│   │   ├── test-runner.ts                # Docker two-stage execution
│   │   ├── pricing.ts                    # worker-side mirror of pricing formula
│   │   ├── db.ts, config.ts, types.ts
│   └── docker/                           # node / typescript / java / csharp / cpp Dockerfiles
│
├── supabase/
│   ├── migrations/                       # ordered SQL migrations (see §7)
│   ├── config.toml
│   └── seed.sql
│
├── README.md                             # quick start
├── INVESTOR.md                           # business model + PRD/tech overview
└── CLAUDE.md                             # this file
```

---

## 6. End-to-end flows

### 6.1 Publish
1. Developer opens `/publish` (`PublishForm`). Steps: **Source → Catalog →
   Pricing → Verify**.
   - Source: paste code+tests, or pick a connected GitHub repo's files.
   - Catalog: title, descriptions, summary, freeform keyword tags.
   - **Pricing: developer picks a _complexity tier_, not a price.** Price is
     computed by the formula (§8); the form shows the estimate live.
2. `POST /api/assets` validates with `createAssetSchema`, computes the initial
   price (`computeAssetPriceCents`), hashes the source (`content_hash`), inserts
   the `assets` row (`status: 'verifying'`), writes a v1 `asset_tags` record
   (`source: 'developer'`), and inserts one `asset_variants` row per language
   (`status: 'queued'`).

### 6.2 Translate & verify (worker)
`worker/src/index.ts` loops:
1. `claimNextVariant()` claims a queued variant with `SKIP LOCKED`.
2. Loads the parent asset.
3. If the variant language **==** the source language, reuse code/tests as-is;
   otherwise call `translateVariant()` (Claude) to translate code + tests and
   produce an `adaptation_log`, PR notes, confidence, and dependency manifests.
4. `runTests()` executes in the language's Docker image (install stage →
   network-off test stage). Result → variant `status: passed | failed` + counts.
5. After **every** variant completes, the worker re-scores the asset: once the
   source-language variant has passed it computes a `quality_score` from suite
   depth and cross-language portability, reprices via the formula, and (only on
   the transition out of `verifying`) flips the asset to `published` and runs
   auto-tagging. Portability rises as sibling variants pass, so an asset that
   translates cleanly earns its way up.

### 6.3 Marketplace, search, purchase
- `/marketplace` lists `published` assets (`lib/marketplace/queries.ts`).
- `GET /api/search` (`lib/marketplace/search.ts`) does structured filtering
  (genre/purpose/actions/engine/complexity/language) + light free-text over the
  `marketplace_search` view, returning 5–10 results and an `expanded` fallback
  set when strict matches are thin.
- `/marketplace/[assetId]` shows the summary; code stays hidden. The buy button
  is enabled only for `passed` variants.
- `POST /api/procurements` validates the variant is `passed`, creates the
  procurement in `awaiting_payment`, and returns a Whop checkout URL. Delivery
  happens **after** payment: `POST /api/webhooks/whop` verifies the signature,
  marks the procurement `paid`, and calls `fulfillProcurement()`
  (`lib/procurements/fulfill.ts`), which delivers, records the payment row, and
  settles earnings atomically via the `record_procurement_settlement` RPC.

### 6.4 Delivery
- **GitHub PR:** opens a PR in the buyer's repo with translated code+tests and
  adaptation notes in the body.
- **Download:** RLS grants the buyer read access; the procurement page renders
  the code for copy/download.

---

## 7. Database schema (high level)

Migrations in `supabase/migrations/` (apply in filename order):

| Migration | Adds |
| --- | --- |
| `20260101000000_initial_schema` | `profiles`, `repos`, `assets`, `asset_variants`, `procurements`, `payments`, `set_updated_at()` trigger fn |
| `20260101000001_rls_policies` | RLS + `marketplace_assets` / `marketplace_variants` public views |
| `20260526… / 20260527…` | language matrix → adds Java, then C#/C++ |
| `20260529… (x2)` | Whop payments + connected accounts |
| `20260530000000_trd_alignment` | `asset_tags` (versioned structured tags), `client_env_configs`, `marketplace_search` view; `singularity_uid`/`onchain_address` on profiles; `content_hash`/`blockchain_uid`/`quality_score`/`complexity` on assets |

**Key tables:**
- `profiles` — user + GitHub metadata, earnings, `singularity_uid` (immutable
  per-user anchor), optional `onchain_address`, Whop company id.
- `assets` — source/tests (private), public summary/descriptions, `complexity`,
  `quality_score`, `content_hash`, `price_cents`, `status`.
- `asset_variants` — one per language; translated code/tests, `adaptation_log`,
  test counts, `status`, worker claim fields.
- `asset_tags` — **versioned** structured tags (`genre`, `purpose`, `actions`,
  `keywords`, `compatible_engines`, `complexity`) with `source`
  (`developer`/`llm_v1`/`admin`) and `confidence_score`.
- `client_env_configs` — per-user native environment (primary/secondary
  languages, target engine, unit system, naming convention, repo/branch,
  pr_mode) — the instruction set for translation/delivery.
- `procurements` / `payments` — purchase records + earnings bookkeeping.

**Privacy patterns:** source code is visible only to the developer, the buyer
after a delivered procurement, and the worker (service role). Public access is
always through the `marketplace_*` views, which omit code.

---

## 8. Pricing & revenue (where the money logic lives)

- **Price is computed, never user-set** (`src/lib/pricing.ts`, mirrored in
  `worker/src/pricing.ts`):
  `price = BASE × complexity_multiplier + quality_score × quality_bonus`.
  Base `$0.50`; multipliers low/med/high = `1.0 / 2.5 / 5.0`; quality bonus
  `$0.20`/point on a 0–5 scale. Initial price uses complexity only; the worker
  adds the quality bonus after verification.
  `quality_score` is layered (`worker/src/quality/`, breakdown stored in
  `assets.quality_breakdown`): `2.0` verified base + a `3.0` pool split across
  deterministic signals (suite depth, cross-language portability, optional
  mutation score from `MUTATION_SAMPLES` injected faults, static hygiene) and an
  optional rubric LLM judge (`QUALITY_JUDGE_*`) capped at 30% of the pool.
  Missing optional signals are dropped and the rest renormalized. Mutation and
  judge run once when the source variant verifies and are cached. The
  breakdown (numbers only) is exposed on `marketplace_assets` and rendered by
  `QualityBreakdown` on `/marketplace/[assetId]`; bars use neutral ink, never
  the `pass`/`fail` status colors.
  **Note:** the formula ceiling is `$3.50` per asset. See `docs/AUDIT.md` §3 —
  this is a business decision that has not been revisited, not a settled number.
- **Revenue split (`src/lib/constants.ts`):** developer **70%**, platform
  **25%**, referral reserve **5%** (`DEVELOPER_SHARE_RATE` etc.). Applied in
  `lib/procurements` and `computeRevenueSplitCents`.

---

## 9. API conventions

- **Responses** always use the envelopes in `src/lib/api.ts`:
  - success → `{ data, error: null }`
  - error → `{ data: null, error: "<message>", error_detail: { code, message, request_id, documentation_url } }`
  - `error` stays a plain string for backward compat; `error_detail` is the
    structured TRD §8.2 form. 401s set `WWW-Authenticate`.
- **Validation:** every request body/query is parsed with a Zod schema from
  `src/lib/validation.ts`. Never trust raw input.
- **Never leak** stack traces, DB error internals, or secrets in responses.

---

## 10. Local development

```bash
corepack enable
pnpm install

# Fastest path — demo mode, no services:
pnpm dev                      # http://localhost:3000

# Real backend:
cp .env.local.example .env.local   # fill in Supabase / Whop / GitHub / Anthropic
# set NEXT_PUBLIC_REAL_BACKEND=true and SINGULARITY_REAL_BACKEND=true
supabase start && supabase db reset
pnpm run worker:build-images       # build the 5 Docker test images
pnpm dev                           # terminal 1
pnpm worker                        # terminal 2 (translation worker)
```

**Checks before pushing:**
```bash
pnpm lint
pnpm exec tsc --noEmit
```

---

## 11. Design system (`src/app/globals.css`)

The interface argues the product's claim: nothing ships to a buyer until it has
compiled and passed its tests in their language. So the verification run is the
primary object on any surface describing an asset, not a decorative badge.

- **Status color is load-bearing.** `--pass` / `--run` / `--fail` encode
  verification state. Never reach for them for emphasis, and never signal state
  with any other color.
- **Render the evidence.** `asset_variants` carries `tests_passed` /
  `tests_total` / `status`. Surfaces that describe an asset use
  `VerificationMatrix` (full panel) or `VerificationStrip` (inline), which show
  real counts and the actual pipeline phase — never a generic spinner.
- **Cascade layers matter.** Element resets go in `@layer base`, helper classes
  (`.display`, `.mono`, `.tag`, `.tabular`) in `@layer components`. Unlayered
  rules beat *every* layered Tailwind utility — a bare `a { color: inherit }`
  silently kills `text-white` on a button. Only the focus rules are
  deliberately unlayered, so nothing can override them.
- **Focus rings.** One global `:focus-visible` rule owns the indicator; do not
  add per-component rings. To change the ring on a dark surface or a variant,
  re-point `--focus-ring` (`.surface-dark`, or
  `[--focus-ring:var(--fail)]`). Any ring must clear 3:1 against what sits
  behind it (WCAG 2.2 §1.4.11), and every ink step clears 4.5:1 on `--surface`,
  `--canvas` and `--sunken`.
- **Verify contrast in a browser, not by eye.** Composite color and backdrop to
  sRGB so `oklab()` and alpha resolve correctly.

---

## 12. Code style & conventions

- TypeScript strict; **no semicolons**; functional React components.
- Server Components by default; add `"use client"` only when needed.
- Comments in active voice, sparing, explaining *why*. Reference TRD sections
  (e.g. `§7.4`) when a rule comes from the spec.
- Keep the **demo-mode branch first** in every route/loader.
- Tailwind for styling; reuse `components/ui` primitives and the
  `PageHeader` / `Page` / `Panel` layout components so routes share one
  masthead grammar. Use design tokens (`ink`, `rule`, `surface`, `sunken`,
  `accent`, `pass`/`run`/`fail`) — never raw hex in a component.
- Commit style: `feat:`, `fix:`, `docs:`, `refactor:`, `test:`, `chore:`.

---

## 13. Operational endpoints

- `GET /api/health` — liveness (process up).
- `GET /api/ready` — readiness (required config present; 503 if not).
- `GET /.well-known/security.txt` — vulnerability disclosure contact.

---

## 14. Status & deferred work

**Implemented (MVP):** publish (paste + GitHub), LLM auto-tagging (`llm_v1` tag
versions, `worker/src/tagger.ts`), Claude translation with
engine-aware adaptation, Docker verification across all five languages,
marketplace with verification badges, structured TagSchema + filtered search,
formula pricing, client env config, GitHub PR + download delivery, Whop
payments/connected accounts/payouts, developer earnings, demo mode.

**Deferred (described in the TRD, intentionally not built at MVP scale):**
on-chain/blockchain contracts (only the data anchors exist), gVisor sandboxing,
ElasticSearch + semantic re-ranking (search is Postgres array-overlap today),
Kubernetes/microservice split. See `INVESTOR.md` for the rationale and roadmap.

**Known gaps:** see `docs/AUDIT.md`. The two that affect how you should read the
product: translated tests are produced in the same model call as the translated
code, so a passing variant demonstrates self-consistency rather than preserved
semantics (§2); and the price ceiling is `$3.50` (§3). Both are open decisions.

---

**Last updated:** 2026-08-23 · **Version:** 1.1 (MVP)
