import { z } from "zod";
import { Anthropic, ask } from "@/lib/assistant";

export const maxDuration = 60;

const Body = z.object({
  messages: z
    .array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().min(1).max(4000) }))
    .min(1)
    .max(40),
  deviceId: z.string().max(64).default("demo"),
});

export async function POST(req: Request) {
  if (!process.env.ANTHROPIC_API_KEY) {
    return Response.json({ error: "Falta ANTHROPIC_API_KEY en el servidor." }, { status: 503 });
  }
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return Response.json({ error: "Body inválido", issues: parsed.error.issues }, { status: 400 });
  }
  try {
    return Response.json({ text: await ask(parsed.data.messages, parsed.data.deviceId) });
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
