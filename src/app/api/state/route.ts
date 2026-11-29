import { errorResponse, getStore } from "@/lib/store";

/** Todo lo que pinta la pantalla: peso, inventario, recetas y la conversación (web + báscula). */
export async function GET(req: Request) {
  const deviceId = new URL(req.url).searchParams.get("deviceId") ?? "demo";
  const store = getStore();
  try {
    const [reading, ingredients, recipes, chat] = await Promise.all([
      store.latestReading(deviceId),
      store.listIngredients(),
      store.listRecipes(),
      store.listChat(deviceId),
    ]);
    return Response.json({ mode: store.mode, reading, ingredients, recipes, chat });
  } catch (err) {
    return errorResponse(err);
  }
}
