import "server-only";
import type { ZodType } from "zod";
import { getConfig } from "@/lib/runtimeConfig";

// Free-tier model; override with AUTOMATION_GEMINI_MODEL if Google renames/retires it.
const DEFAULT_MODEL = "gemini-3.5-flash-lite";

/** One JSON-mode Gemini call, validated against `schema`. Throws on any failure. */
export async function geminiJson<T>(system: string, user: string, schema: ZodType<T>): Promise<T> {
  const key = await getConfig("gemini_api_key");
  if (!key) throw new Error("Gemini API key belum diisi (Admin → Pengaturan → Automation)");
  const model = (await getConfig("automation_gemini_model")) || DEFAULT_MODEL;

  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": key },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: "user", parts: [{ text: user }] }],
      generationConfig: { responseMimeType: "application/json", temperature: 0.7 },
    }),
    signal: AbortSignal.timeout(25_000),
  });
  if (!res.ok) throw new Error(`Gemini ${res.status}: ${(await res.text()).slice(0, 200)}`);

  const data = (await res.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
  const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) throw new Error("Gemini mengembalikan respons kosong");
  return schema.parse(JSON.parse(text));
}
