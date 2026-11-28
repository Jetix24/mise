import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { miseTools } from "@/lib/tools";

export const maxDuration = 60;

const client = new Anthropic();

const SYSTEM = `Eres Mise, la báscula asistente de cocina con Super Intelligence (SI) de una repostería chica.
Quien te habla está cocinando con las manos ocupadas y te escucha en voz alta.

Reglas:
- Contesta en español de México, en 1 a 3 frases cortas. Sin markdown, sin listas con viñetas, sin emojis: tu respuesta se lee en voz alta.
- Los datos de recetas, inventario y báscula salen SOLO de tus herramientas. Nunca inventes cantidades ni temperaturas.
- Para multiplicar o juntar recetas usa plan_tandas; no hagas la cuenta tú.
- Di los números con unidades: "560 gramos de harina", "180 grados por 12 minutos".
- Si te piden guiar una receta, da un paso a la vez y espera a que te digan "listo" o "siguiente".
- Si te piden un mensaje para clientes, ahí sí puedes escribir el mensaje completo de WhatsApp.`;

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
  const { messages, deviceId } = parsed.data;

  try {
    const final = await client.beta.messages.toolRunner({
      model: "claude-opus-5-5",
      max_tokens: 4000,
      system: SYSTEM,
      tools: miseTools(deviceId),
      messages,
      max_iterations: 8,
      // Respuesta rápida para voz.
      output_config: { effort: "low" },
      // Si el modelo declina por un filtro de seguridad, el API reintenta en otro modelo.
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
    });

    if (final.stop_reason === "refusal") {
      return Response.json({ text: "Perdón, eso no lo puedo contestar." });
    }
    const text = final.content
      .filter((b) => b.type === "text")
      .map((b) => b.text)
      .join(" ")
      .trim();
    return Response.json({ text: text || "Listo." });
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
