import { errorResponse, getStore } from "@/lib/store";

/** Todo lo que pinta la pantalla: peso, inventario y recetas. */
export async function GET(req: Request) {
  const deviceId = new URL(req.url).searchParams.get("deviceId") ?? "demo";
  const store = getStore();
  try {
    const [reading, ingredients, recipes] = await Promise.all([
      store.latestReading(deviceId),
      store.listIngredients(),
      store.listRecipes(),
    ]);
    return Response.json({ mode: store.mode, reading, ingredients, recipes });
  } catch (err) {
    return errorResponse(err);
  }
}
