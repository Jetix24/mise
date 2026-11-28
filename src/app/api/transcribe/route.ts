import { extFor, transcribe, voiceConfig } from "@/lib/voice";

export const maxDuration = 30;

/** Audio del navegador (form-data "audio") → texto con Whisper en Groq. */
export async function POST(req: Request) {
  if (!voiceConfig().stt) return Response.json({ error: "Falta GROQ_API_KEY" }, { status: 503 });
  const form = await req.formData().catch(() => null);
  const audio = form?.get("audio");
  if (!(audio instanceof Blob) || audio.size === 0) {
    return Response.json({ error: "Falta el audio" }, { status: 400 });
  }
  if (audio.size > 10_000_000) return Response.json({ error: "Audio muy largo" }, { status: 413 });
  try {
    const text = await transcribe(audio, `voz.${extFor(audio.type)}`);
    return Response.json({ text });
  } catch (err) {
    console.error(err);
    return Response.json({ error: "No se pudo transcribir" }, { status: 502 });
  }
}
