import { RecipeInput } from "@/lib/schemas";
import { errorResponse, getStore } from "@/lib/store";

/** Recetas activas con sus ingredientes en orden de pesado. */
export async function GET() {
  try {
    return Response.json(await getStore().listRecipes());
  } catch (err) {
    return errorResponse(err);
  }
}

/** Crea una receta. */
export async function POST(req: Request) {
  const parsed = RecipeInput.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Body inválido", issues: parsed.error.issues }, { status: 400 });
  try {
    return Response.json(await getStore().saveRecipe(parsed.data), { status: 201 });
  } catch (err) {
    return errorResponse(err);
  }
}
