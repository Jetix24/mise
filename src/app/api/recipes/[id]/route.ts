import { RecipeInput } from "@/lib/schemas";
import { errorResponse, getStore } from "@/lib/store";

export async function GET(_req: Request, ctx: RouteContext<"/api/recipes/[id]">) {
  const { id } = await ctx.params;
  try {
    const recipe = await getStore().getRecipe(id);
    return recipe ? Response.json(recipe) : Response.json({ error: "Receta no encontrada" }, { status: 404 });
  } catch (err) {
    return errorResponse(err);
  }
}

/** Reemplaza la receta completa, ingredientes incluidos. */
export async function PUT(req: Request, ctx: RouteContext<"/api/recipes/[id]">) {
  const { id } = await ctx.params;
  const parsed = RecipeInput.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Body inválido", issues: parsed.error.issues }, { status: 400 });
  try {
    return Response.json(await getStore().saveRecipe(parsed.data, id));
  } catch (err) {
    return errorResponse(err);
  }
}

/** Archiva la receta (no se borra: el historial la puede referenciar). */
export async function DELETE(_req: Request, ctx: RouteContext<"/api/recipes/[id]">) {
  const { id } = await ctx.params;
  try {
    await getStore().archiveRecipe(id);
    return new Response(null, { status: 204 });
  } catch (err) {
    return errorResponse(err);
  }
}
