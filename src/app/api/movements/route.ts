import { MovementInput } from "@/lib/schemas";
import { errorResponse, getStore } from "@/lib/store";

/**
 * Registra un movimiento de inventario. Con `fromScale: true` toma la cantidad
 * del último peso de la báscula (solo para insumos en g o ml).
 */
export async function POST(req: Request) {
  const parsed = MovementInput.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Body inválido", issues: parsed.error.issues }, { status: 400 });
  const m = parsed.data;
  const store = getStore();
  try {
    let quantity = m.quantity ?? 0;
    if (m.fromScale) {
      const ing = (await store.listIngredients()).find((i) => i.id === m.ingredientId);
      if (!ing) return Response.json({ error: "Insumo no encontrado" }, { status: 404 });
      if (ing.unit === "pza") return Response.json({ error: "Este insumo se cuenta por pieza, no se pesa" }, { status: 400 });
      const reading = await store.latestReading(m.deviceId);
      if (!reading || reading.grams <= 0) return Response.json({ error: "No hay peso en la báscula" }, { status: 409 });
      quantity = reading.grams;
    }
    const ingredient = await store.recordMovement({
      ingredientId: m.ingredientId,
      type: m.type,
      quantity,
      recipeId: m.recipeId,
      source: m.fromScale ? "bascula" : m.source,
    });
    return Response.json({ ingredient, quantity }, { status: 201 });
  } catch (err) {
    return errorResponse(err);
  }
}
