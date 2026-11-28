import { IngredientPatch } from "@/lib/schemas";
import { errorResponse, getStore } from "@/lib/store";

/** Edita nombre, unidad, mínimo o costo. El stock cambia solo con /api/movements. */
export async function PATCH(req: Request, ctx: RouteContext<"/api/ingredients/[id]">) {
  const { id } = await ctx.params;
  const parsed = IngredientPatch.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Body inválido", issues: parsed.error.issues }, { status: 400 });
  try {
    return Response.json(await getStore().updateIngredient(id, parsed.data));
  } catch (err) {
    return errorResponse(err);
  }
}
