import { z } from "zod";
import { synthesize, voiceConfig } from "@/lib/voice";

export const maxDuration = 30;

const Body = z.object({ text: z.string().trim().min(1).max(2000) });

/** Texto → audio MP3 con ElevenLabs. */
export async function POST(req: Request) {
  if (!voiceConfig().tts) return Response.json({ error: "Falta ElevenLabs" }, { status: 503 });
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Body inválido" }, { status: 400 });
  try {
    const audio = await synthesize(parsed.data.text, "mp3");
    return new Response(audio, { headers: { "content-type": "audio/mpeg", "cache-control": "no-store" } });
  } catch (err) {
    console.error(err);
    return Response.json({ error: "No se pudo generar la voz" }, { status: 502 });
  }
}
