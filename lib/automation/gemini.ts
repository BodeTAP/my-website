import "server-only";
import { z, type ZodType } from "zod";
import { getConfig } from "@/lib/runtimeConfig";

// Free-tier model; override with AUTOMATION_GEMINI_MODEL if Google renames/retires it.
const DEFAULT_MODEL = "gemini-3.5-flash-lite";

/** One JSON-mode Gemini call, validated against `schema`. Throws on any failure. */
export async function geminiJson<T>(system: string, user: string, schema: ZodType<T>): Promise<T> {
  const key = await getConfig("gemini_api_key");
  if (!key) throw new Error("Gemini API key belum diisi (Admin → Pengaturan → Automation)");
  const model = (await getConfig("automation_gemini_model")) || DEFAULT_MODEL;

  const body = JSON.stringify({
    systemInstruction: { parts: [{ text: system }] },
    contents: [{ role: "user", parts: [{ text: user }] }],
    // The JSON schema makes Gemini respect enums/nullability instead of inventing values that fail validation.
    generationConfig: { responseMimeType: "application/json", responseJsonSchema: z.toJSONSchema(schema), temperature: 0.7 },
  });
  let res: Response;
  // Free tier often returns 429/503 under load; retry with backoff before giving up.
  for (let attempt = 0; ; attempt++) {
    res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body,
      signal: AbortSignal.timeout(25_000),
    });
    if ((res.status !== 429 && res.status !== 503) || attempt >= 3) break;
    await new Promise((r) => setTimeout(r, 3_000 * 2 ** attempt));
  }
  if (!res.ok) throw new Error(`Gemini ${res.status}: ${(await res.text()).slice(0, 200)}`);

  const data = (await res.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
  const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) throw new Error("Gemini mengembalikan respons kosong");
  return schema.parse(JSON.parse(text));
}
