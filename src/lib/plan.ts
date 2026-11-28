import type { Ingredient, Recipe } from "./types.ts";

export type OrderLine = { recipeId: string; units: number };

export type BatchPlan = {
  recipeId: string;
  recipe: string;
  unitsRequested: number;
  /** Una tanda no se divide: siempre se redondea hacia arriba. */
  batches: number;
  unitsProduced: number;
  leftoverUnits: number;
  ovenC: number;
  ovenMin: number;
  containers: { container: string; count: number };
};

export type IngredientTotal = {
  id: string;
  name: string;
  neededG: number;
  stockG: number;
  missingG: number;
};

export type ProductionPlan = {
  batches: BatchPlan[];
  /** Orden sugerido de horneado: de menor a mayor temperatura, para no esperar a que baje el horno. */
  ovenOrder: string[];
  ingredients: IngredientTotal[];
  canProduce: boolean;
};

/**
 * Junta varios pedidos en un solo plan: cuántas tandas de cada receta,
 * cuánto de cada insumo en total, qué falta y cuántos recipientes se ocupan.
 * La receta se multiplica por tandas completas, nunca por un factor fraccionario.
 */
export function planProduction(
  orders: OrderLine[],
  recipes: Recipe[],
  ingredients: Ingredient[],
): ProductionPlan {
  const recipeById = new Map(recipes.map((r) => [r.id, r]));
  const ingredientById = new Map(ingredients.map((i) => [i.id, i]));

  // Pedidos repetidos de la misma receta se suman antes de calcular tandas.
  const unitsByRecipe = new Map<string, number>();
  for (const o of orders) {
    if (!recipeById.has(o.recipeId)) {
      throw new Error(`Receta desconocida: ${o.recipeId}`);
    }
    if (!(o.units > 0)) continue;
    unitsByRecipe.set(o.recipeId, (unitsByRecipe.get(o.recipeId) ?? 0) + o.units);
  }

  const needed = new Map<string, number>();
  const batches: BatchPlan[] = [];

  for (const [recipeId, units] of unitsByRecipe) {
    const r = recipeById.get(recipeId)!;
    const n = Math.ceil(units / r.yieldUnits);
    const produced = n * r.yieldUnits;
    for (const ing of r.ingredients) {
      needed.set(ing.id, (needed.get(ing.id) ?? 0) + ing.grams * n);
    }
    batches.push({
      recipeId,
      recipe: r.name,
      unitsRequested: units,
      batches: n,
      unitsProduced: produced,
      leftoverUnits: produced - units,
      ovenC: r.ovenC,
      ovenMin: r.ovenMin,
      containers: {
        container: r.storage.container,
        count: Math.ceil(produced / r.storage.unitsPerContainer),
      },
    });
  }

  const totals: IngredientTotal[] = [...needed].map(([id, neededG]) => {
    const ing = ingredientById.get(id);
    const stockG = ing?.stockG ?? 0;
    return {
      id,
      name: ing?.name ?? id,
      neededG,
      stockG,
      missingG: Math.max(0, neededG - stockG),
    };
  });

  const ovenOrder = [...batches]
    .sort((a, b) => a.ovenC - b.ovenC)
    .map((b) => `${b.recipe} (${b.batches} tanda${b.batches === 1 ? "" : "s"} a ${b.ovenC} °C, ${b.ovenMin} min)`);

  return {
    batches,
    ovenOrder,
    ingredients: totals,
    canProduce: totals.every((t) => t.missingG === 0),
  };
}

/** Cuántas unidades de cada receta alcanzan con el inventario actual. */
export function maxUnitsFromStock(recipe: Recipe, ingredients: Ingredient[]): number {
  const stock = new Map(ingredients.map((i) => [i.id, i.stockG]));
  let maxBatches = Infinity;
  for (const ing of recipe.ingredients) {
    maxBatches = Math.min(maxBatches, Math.floor((stock.get(ing.id) ?? 0) / ing.grams));
  }
  return Number.isFinite(maxBatches) ? maxBatches * recipe.yieldUnits : 0;
}
