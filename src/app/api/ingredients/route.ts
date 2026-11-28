import { IngredientInput } from "@/lib/schemas";
import { errorResponse, getStore } from "@/lib/store";

export async function GET() {
  try {
    return Response.json(await getStore().listIngredients());
  } catch (err) {
    return errorResponse(err);
  }
}

export async function POST(req: Request) {
  const parsed = IngredientInput.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Body inválido", issues: parsed.error.issues }, { status: 400 });
  try {
    return Response.json(await getStore().createIngredient(parsed.data), { status: 201 });
  } catch (err) {
    return errorResponse(err);
  }
}
