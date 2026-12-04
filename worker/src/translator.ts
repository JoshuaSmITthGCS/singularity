import { createTranslationClient } from "./config.js"
import { reuseSourceVariant, translateWithClient } from "./translation-core.js"
import type { Asset, Language, TranslationResult } from "./types.js"

let client: ReturnType<typeof createTranslationClient> | undefined

// Translates with whichever provider/model the TRANSLATION_* env vars select.
export async function translateVariant(asset: Asset, targetLanguage: Language): Promise<TranslationResult> {
  if (targetLanguage === asset.source_language) return reuseSourceVariant(asset)
  client ??= createTranslationClient()
  return (await translateWithClient(client, asset, targetLanguage)).result
}
