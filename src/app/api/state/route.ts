import { getStore } from "@/lib/store";

/** Todo lo que pinta la pantalla: peso, inventario y recetas. */
export async function GET(req: Request) {
  const deviceId = new URL(req.url).searchParams.get("deviceId") ?? "demo";
  const store = getStore();
  const [reading, ingredients, recipes] = await Promise.all([
    store.latestReading(deviceId),
    store.listIngredients(),
    store.listRecipes(),
  ]);
  return Response.json({
    mode: store.mode,
    reading,
    ingredients,
    recipes: recipes.map((r) => ({
      id: r.id,
      name: r.name,
      ovenC: r.ovenC,
      ovenMin: r.ovenMin,
      ingredients: r.ingredients.map((i) => ({
        id: i.id,
        name: ingredients.find((x) => x.id === i.id)?.name ?? i.id,
        grams: i.grams,
      })),
    })),
  });
}
