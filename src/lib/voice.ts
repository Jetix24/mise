import "server-only";

/**
 * Voz del lado del servidor, el mismo flujo que el ESP32:
 * audio → texto con Whisper en Groq, texto → audio con ElevenLabs.
 * Si falta la llave, la app web usa la voz del navegador.
 */
export const voiceConfig = () => ({
  stt: !!process.env.GROQ_API_KEY,
  tts: !!(process.env.ELEVENLABS_API_KEY && process.env.ELEVENLABS_VOICE_ID),
});

export async function transcribe(audio: Blob, filename: string): Promise<string> {
  const key = process.env.GROQ_API_KEY;
  if (!key) throw new Error("Falta GROQ_API_KEY");
  const form = new FormData();
  form.append("file", audio, filename);
  form.append("model", process.env.GROQ_STT_MODEL ?? "whisper-large-v3-turbo");
  form.append("language", "es");
  form.append("response_format", "json");
  const res = await fetch("https://api.groq.com/openai/v1/audio/transcriptions", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}` },
    body: form,
  });
  if (!res.ok) throw new Error(`Groq ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const data = (await res.json()) as { text?: string };
  return (data.text ?? "").trim();
}

/** `mp3` para el navegador; `pcm_16000` (PCM 16 bits, 16 kHz, mono) para la bocina del ESP32. */
export type AudioFormat = "mp3" | "pcm_16000";

export async function synthesize(text: string, format: AudioFormat = "mp3"): Promise<ArrayBuffer> {
  const key = process.env.ELEVENLABS_API_KEY;
  const voice = process.env.ELEVENLABS_VOICE_ID;
  if (!key || !voice) throw new Error("Faltan ELEVENLABS_API_KEY / ELEVENLABS_VOICE_ID");
  const outputFormat = format === "mp3" ? "mp3_44100_128" : "pcm_16000";
  const res = await fetch(
    `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voice)}?output_format=${outputFormat}`,
    {
      method: "POST",
      headers: { "xi-api-key": key, "content-type": "application/json", accept: "audio/mpeg" },
      body: JSON.stringify({
        text,
        model_id: process.env.ELEVENLABS_MODEL_ID ?? "eleven_flash_v2_5",
      }),
    },
  );
  if (!res.ok) throw new Error(`ElevenLabs ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return res.arrayBuffer();
}

export function extFor(mime: string) {
  if (mime.includes("webm")) return "webm";
  if (mime.includes("mp4") || mime.includes("m4a") || mime.includes("aac")) return "mp4";
  if (mime.includes("ogg")) return "ogg";
  if (mime.includes("mpeg") || mime.includes("mp3")) return "mp3";
  return "wav";
}
