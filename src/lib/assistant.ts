import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { miseTools } from "./tools";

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

// La báscula dice la respuesta con ElevenLabs desde el ESP32: cada carácter gasta créditos
// y la persona está parada frente a ella con las manos ocupadas.
const FROM_SCALE = `

Esta pregunta llegó por voz a la báscula. Contesta en UNA sola frase corta, de menos de 25 palabras.
Si te piden un mensaje de WhatsApp, di que ya lo dejaste en la pantalla y escríbelo completo después de esa frase.`;

export type ChatMessage = { role: "user" | "assistant"; content: string };

/** Le pregunta a la SI con las herramientas de Mise y devuelve el texto de la respuesta. */
export async function ask(messages: ChatMessage[], deviceId: string, source: "web" | "bascula" = "web"): Promise<string> {
  const final = await client.beta.messages.toolRunner({
    model: "claude-opus-5-5",
    max_tokens: 4000,
    system: source === "bascula" ? SYSTEM + FROM_SCALE : SYSTEM,
    tools: miseTools(deviceId),
    messages,
    max_iterations: 8,
    // Respuesta rápida para voz.
    output_config: { effort: "low" },
    // Si el modelo declina por un filtro de seguridad, el API reintenta en otro modelo.
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
  });
  if (final.stop_reason === "refusal") return "Perdón, eso no lo puedo contestar.";
  const text = final.content
    .filter((b) => b.type === "text")
    .map((b) => b.text)
    .join(" ")
    .trim();
  return text || "Listo.";
}

export { Anthropic };
