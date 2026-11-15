import { z } from "zod"
import { completeJson } from "./llm.js"
import { ACTIONS, ENGINES, GENRES, PURPOSES } from "./taxonomy.js"
import { supabase } from "./db.js"
import type { Asset } from "./types.js"

// Phase 1 (deferred TRD work, now implemented): the LLM auto-tagging pass.
// Runs once, right after an asset's source-language variant first passes and
// the asset flips to `published`. Produces a versioned `llm_v1` asset_tags
// row that fills in whatever structured fields the developer left empty —
// it never overwrites a developer-provided value.

const tagResultSchema = z.object({
  genre: z.array(z.enum(GENRES)).max(8),
  purpose: z.array(z.enum(PURPOSES)).max(12),
  actions: z.array(z.enum(ACTIONS)).max(12),
  compatible_engines: z.array(z.enum(ENGINES)).max(8),
  keywords: z.array(z.string().trim().min(1).max(40)).max(20),
  confidence: z.number().min(0).max(1),
})

type TagRow = {
  version: number
  source: string
  genre: string[]
  purpose: string[]
  actions: string[]
  keywords: string[]
  compatible_engines: string[]
}

const TAGGER_RULES = [
  "You classify game-development source code into a controlled vocabulary for a code marketplace's search index.",
  "Pick only values from the provided enums — never invent new ones. Leave an array empty if nothing clearly applies.",
  "keywords are freeform (lowercase, short, no punctuation) and may include terms outside the controlled vocabulary.",
  "confidence is your overall confidence (0-1) in this classification given the code and description.",
].join("\n")

export async function generateAutoTags(asset: Asset): Promise<z.infer<typeof tagResultSchema> | null> {
  const userContent = [
    `Title: ${asset.title}`,
    `Source language: ${asset.source_language}`,
    "Classify this asset.",
    "",
    "Source code:",
    asset.source_code,
    "",
    "Tests:",
    asset.test_code,
  ].join("\n\n")

  return completeJson({ system: TAGGER_RULES, user: userContent, schema: tagResultSchema, maxTokens: 2000 })
}

// Insert a new `llm_v1` asset_tags version. Developer-provided fields (from
// the highest existing version) win; the LLM only fills fields the developer
// left empty. Never overwrites the developer's row.
export async function persistAutoTags(assetId: string, generated: z.infer<typeof tagResultSchema>) {
  const { data: existing, error } = await supabase
    .from("asset_tags")
    .select("version, source, genre, purpose, actions, keywords, compatible_engines")
    .eq("asset_id", assetId)
    .order("version", { ascending: false })
    .limit(1)

  if (error) throw error

  const latest = (existing?.[0] ?? null) as TagRow | null
  const nextVersion = (latest?.version ?? 0) + 1

  const merged = {
    genre: fillIfEmpty(latest?.genre, generated.genre),
    purpose: fillIfEmpty(latest?.purpose, generated.purpose),
    actions: fillIfEmpty(latest?.actions, generated.actions),
    compatible_engines: fillIfEmpty(latest?.compatible_engines, generated.compatible_engines),
    keywords: fillIfEmpty(latest?.keywords, generated.keywords),
  }

  await supabase
    .from("asset_tags")
    .insert({
      asset_id: assetId,
      version: nextVersion,
      source: "llm_v1",
      confidence_score: generated.confidence,
      ...merged,
    })
    .throwOnError()
}

function fillIfEmpty(developerValue: string[] | undefined, llmValue: string[]) {
  return developerValue && developerValue.length > 0 ? developerValue : llmValue
}
