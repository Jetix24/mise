import { z } from "zod";
import { Anthropic, ask } from "@/lib/assistant";
import { getStore } from "@/lib/store";

export const maxDuration = 60;

const Body = z.object({
  messages: z
    .array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().min(1).max(4000) }))
    .min(1)
    .max(40),
  deviceId: z.string().max(64).default("demo"),
  /** "bascula" = la pregunta llegó por voz a la báscula ("oye Mis"). */
  source: z.enum(["web", "bascula"]).default("web"),
});

export async function POST(req: Request) {
  if (!process.env.ANTHROPIC_API_KEY) {
    return Response.json({ error: "Falta ANTHROPIC_API_KEY en el servidor." }, { status: 503 });
  }
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return Response.json({ error: "Body inválido", issues: parsed.error.issues }, { status: 400 });
  }
  const { messages, deviceId, source } = parsed.data;
  try {
    const text = await ask(messages, deviceId, source);
    // Guarda solo el turno nuevo (la pregunta y su respuesta) para el historial de la app.
    // Si falla el guardado, la respuesta igual sale.
    const question = messages.at(-1)!;
    await getStore()
      .addChat(deviceId, [
        { role: "user", content: question.content, source },
        { role: "assistant", content: text, source },
      ])
      .catch((err) => console.error("No se guardó el chat", err));
    return Response.json({ text });
  } catch (err) {
    if (err instanceof Anthropic.RateLimitError) {
      return Response.json({ error: "Muchas peticiones, intenta en unos segundos." }, { status: 429 });
    }
    if (err instanceof Anthropic.APIError) {
      console.error("Claude API error", err.status, err.message);
      return Response.json({ error: "Error hablando con la SI." }, { status: 502 });
    }
    console.error(err);
    return Response.json({ error: "Error interno." }, { status: 500 });
  }
}
