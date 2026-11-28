import { ask } from "@/lib/assistant";
import { extFor, synthesize, transcribe, voiceConfig, type AudioFormat } from "@/lib/voice";

export const maxDuration = 60;

/**
 * Todo el turno de voz en una sola llamada, para el ESP32:
 *   POST /api/voice?deviceId=demo&format=pcm_16000
 *   Content-Type: audio/wav   (cuerpo = el WAV grabado)
 * Responde el audio de Mise (pcm_16000 = PCM 16 bits 16 kHz mono, o mp3)
 * y en headers lo que entendió y lo que contestó:
 *   X-Transcript, X-Reply   (URL-encoded)
 * Las llaves de Groq, Claude y ElevenLabs se quedan en el servidor.
 */
export async function POST(req: Request) {
  const token = process.env.DEVICE_TOKEN;
  if (token && req.headers.get("x-device-token") !== token) {
    return Response.json({ error: "Token de dispositivo inválido" }, { status: 401 });
  }
  const cfg = voiceConfig();
  if (!cfg.stt || !cfg.tts || !process.env.ANTHROPIC_API_KEY) {
    return Response.json({ error: "Faltan llaves de voz en el servidor", ...cfg }, { status: 503 });
  }
  const url = new URL(req.url);
  const deviceId = url.searchParams.get("deviceId") ?? "demo";
  const format: AudioFormat = url.searchParams.get("format") === "mp3" ? "mp3" : "pcm_16000";

  const mime = req.headers.get("content-type") ?? "audio/wav";
  const body = await req.arrayBuffer();
  if (body.byteLength === 0) return Response.json({ error: "Falta el audio" }, { status: 400 });
  if (body.byteLength > 10_000_000) return Response.json({ error: "Audio muy largo" }, { status: 413 });

  try {
    const transcript = await transcribe(new Blob([body], { type: mime }), `voz.${extFor(mime)}`);
    const reply = transcript
      ? await ask([{ role: "user", content: transcript }], deviceId)
      : "No te escuché, ¿me lo repites?";
    const audio = await synthesize(reply, format);
    return new Response(audio, {
      headers: {
        "content-type": format === "mp3" ? "audio/mpeg" : "audio/L16; rate=16000; channels=1",
        "x-transcript": encodeURIComponent(transcript),
        "x-reply": encodeURIComponent(reply),
        "cache-control": "no-store",
      },
    });
  } catch (err) {
    console.error(err);
    return Response.json({ error: "Falló el turno de voz" }, { status: 502 });
  }
}
