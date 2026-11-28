import { connection } from "next/server";
import { voiceConfig } from "@/lib/voice";

/** Le dice a la app web si puede usar Groq (stt) y ElevenLabs (tts) o la voz del navegador. */
export async function GET() {
  await connection(); // se evalúa en cada petición: las llaves pueden cambiar sin rebuild
  return Response.json(voiceConfig());
}
