import { z } from "zod"
import type { LlmClient, LlmUsage } from "./llm.js"
import type { Asset, Language, TranslationResult } from "./types.js"

export const translationSchema = z.object({
  translated_code: z.string(),
  translated_tests: z.string(),
  adaptation_log: z.string(),
  notes_for_pr: z.string(),
  confidence: z.enum(["high", "medium", "low"]),
  dependencies: z
    .object({
      package_json: z.string().optional(),
      pom_xml: z.string().optional(),
      csproj: z.string().optional(),
      cmake: z.string().optional(),
    })
    .optional(),
  physics_context: z
    .object({
      detected_engine: z.string().optional(),
      gravity_constant: z.number().optional(),
      unit_scale: z.string().optional(),
      coordinate_system: z.string().optional(),
    })
    .optional(),
})

// Static translation-rules preamble. This is byte-identical on every call, so it
// lives in the system prompt with a cache_control breakpoint — the per-asset code
// (which varies every request) goes in the user turn after it. That makes the
// rules a cacheable prefix: we pay the write once and read it cheaply thereafter.
export const TRANSLATION_RULES = [
  "You adapt game-development code faithfully between TypeScript, JavaScript, Java, C#, and C++.",
  "Preserve algorithmic behavior, edge cases, and test intent. Adapt idioms, imports, assertions, and test-runner conventions for the target language.",
  "",
  "PHYSICS ENGINE TRANSLATION RULES:",
  "- Unity (C#): Y-up coordinate system, gravity -9.81 m/s², 1 unit = 1 meter",
  "- Unreal (C++): Z-up coordinate system, gravity -980 cm/s², 1 unit = 1 cm",
  "- When translating Unity → Unreal: Convert Y→Z for vertical, multiply distances by 100 (m→cm), multiply gravity by 100",
  "- When translating Unreal → Unity: Convert Z→Y for vertical, divide by 100 (cm→m), divide gravity by 100",
  "- Preserve jump heights, velocities, and physics behavior by scaling appropriately",
  "- Detect physics context from imports (UnityEngine, CharacterController, Rigidbody vs UCharacterMovementComponent, FVector)",
  "",
  "ENVIRONMENT ADAPTATION RULES (apply when applicable, at the AST level — never via string substitution):",
  "- Unit system: convert hardcoded numeric values tied to units to the target unit system (e.g. 60.0 mph → 96.56 km/h, 150.0 lbs → 68.04 kg). Preserve relative behavior.",
  "- Naming convention: convert function/variable/class/module names to the target language's idiomatic convention (snake_case ↔ camelCase ↔ PascalCase).",
  "- Standard library substitution: map stdlib usage to idiomatic target equivalents (e.g. Python datetime.now() → JS new Date()).",
  "- Error handling paradigm: adapt to the target's idiom (Python try/except → Go explicit error returns → Rust Result<T,E>; in JS/TS use try/catch; in C# use exceptions).",
  "- Type system: add explicit type annotations or runtime checks when going dynamic→static (untyped dict → typed Record/struct) and relax appropriately static→dynamic.",
  "- Async/concurrency: map async patterns to the target's model (asyncio → async/await; threading → the target's threading/task model).",
  "- Game engine API mapping: map engine-specific calls to a documented equivalent when one exists (e.g. Unity Transform.Translate() → Godot Node3D.translate()).",
  "Record every adaptation applied (unit conversions, naming changes, engine/API mappings) in adaptation_log so it can surface in the delivery PR.",
  "",
  "If non-stdlib dependencies are needed:",
  "- JavaScript/TypeScript: include dependencies.package_json",
  "- Java: include dependencies.pom_xml",
  "- C#: include dependencies.csproj",
  "- C++: include dependencies.cmake",
  "",
  "For C#: Use Unity-style conventions (PascalCase, Rigidbody, Vector3).",
  "For C++: Use Unreal-style conventions (PascalCase classes, FVector, UCharacterMovementComponent, UCLASS/UPROPERTY macros).",
  "For Java: prefer a public class name that matches the source file convention and JUnit 5 tests.",
  "",
  "If physics code is detected, include physics_context with:",
  "- detected_engine: 'unity' | 'unreal' | 'godot' | 'custom'",
  "- gravity_constant: numeric value in source units",
  "- unit_scale: 'meters' | 'centimeters'",
  "- coordinate_system: 'y-up' | 'z-up'",
  "",
  "Keep adaptation_log and notes_for_pr concise enough to include in a pull request body.",
].join("\n")

export function reuseSourceVariant(asset: Asset): TranslationResult {
  return {
    translated_code: asset.source_code,
    translated_tests: asset.test_code,
    adaptation_log: "Source-language variant reused without adaptation.",
    notes_for_pr: "This variant is the original source language.",
    confidence: "high",
  }
}

export type TranslationOutcome = { result: TranslationResult; usage: LlmUsage }

export async function translateWithClient(
  client: LlmClient,
  asset: Asset,
  targetLanguage: Language
): Promise<TranslationOutcome> {
  if (targetLanguage === asset.source_language) {
    return { result: reuseSourceVariant(asset), usage: { inputTokens: 0, outputTokens: 0 } }
  }

  const userContent = [
    `Asset title: ${asset.title}`,
    `Source language: ${asset.source_language}`,
    `Target language: ${targetLanguage}`,
    "Adapt the source and tests into the target language as a self-contained variant, following the rules above.",
    "",
    "Source code:",
    asset.source_code,
    "",
    "Tests:",
    asset.test_code,
  ].join("\n\n")

  // 80k chars of code + 80k of tests (the publish caps in src/lib/constants.ts)
  // is ~40k output tokens, so keep a ceiling above that.
  const { data, usage } = await client.completeJson({
    system: TRANSLATION_RULES,
    user: userContent,
    schema: translationSchema,
    maxTokens: 64000,
  })
  return { result: data, usage }
}
