import type { Ingredient, Recipe, Unit } from "./types.ts";

type RawSeed = {
  ingredients: { id: string; name: string; unit: string; stockQty: number; minStock: number }[];
  recipes: {
    id: string;
    name: string;
    category?: string;
    yieldQty: number;
    yieldUnit: string;
    ovenTempC?: number;
    ovenMinutes?: number;
    container?: string;
    unitsPerContainer?: number;
    steps: string[];
    ingredients: { ingredientId: string; quantity: number }[];
  }[];
};

/** Convierte seed.json a los tipos de la app (el orden de los ingredientes es el orden de pesado). */
export function buildSeed(raw: RawSeed): { ingredients: Ingredient[]; recipes: Recipe[] } {
  const ingredients: Ingredient[] = raw.ingredients.map((i) => ({
    id: i.id,
    name: i.name,
    unit: i.unit as Unit,
    stockQty: i.stockQty,
    minStock: i.minStock,
    costPerUnit: null,
  }));
  const byId = new Map(ingredients.map((i) => [i.id, i]));
  const recipes: Recipe[] = raw.recipes.map((r) => ({
    id: r.id,
    name: r.name,
    category: r.category ?? null,
    yieldQty: r.yieldQty,
    yieldUnit: r.yieldUnit,
    ovenTempC: r.ovenTempC ?? null,
    ovenMinutes: r.ovenMinutes ?? null,
    container: r.container ?? null,
    unitsPerContainer: r.unitsPerContainer ?? null,
    steps: r.steps,
    notes: null,
    active: true,
    ingredients: r.ingredients.map((ri, position) => {
      const ing = byId.get(ri.ingredientId);
      if (!ing) throw new Error(`Seed: insumo desconocido ${ri.ingredientId}`);
      return { ingredientId: ing.id, name: ing.name, unit: ing.unit, quantity: ri.quantity, position };
    }),
  }));
  return { ingredients, recipes };
}
