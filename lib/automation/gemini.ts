import "server-only";
import type { ZodType } from "zod";

// Free-tier model; override with AUTOMATION_GEMINI_MODEL if Google renames/retires it.
const DEFAULT_MODEL = "gemini-2.5-flash";

/** One JSON-mode Gemini call, validated against `schema`. Throws on any failure. */
export async function geminiJson<T>(system: string, user: string, schema: ZodType<T>): Promise<T> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error("GEMINI_API_KEY belum diset");
  const model = process.env.AUTOMATION_GEMINI_MODEL || DEFAULT_MODEL;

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
