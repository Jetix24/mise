import type { Ingredient, Recipe, Unit } from "./types.ts";

export type OrderLine = { recipeId: string; units: number };

export type BatchPlan = {
  recipeId: string;
  recipe: string;
  unitsRequested: number;
  /** Una tanda no se divide: siempre se redondea hacia arriba. */
  batches: number;
  unitsProduced: number;
  leftoverUnits: number;
  ovenTempC: number | null;
  ovenMinutes: number | null;
  containers: { container: string; count: number } | null;
};

export type IngredientTotal = {
  id: string;
  name: string;
  unit: Unit;
  needed: number;
  stock: number;
  missing: number;
};

export type ProductionPlan = {
  batches: BatchPlan[];
  /** Orden sugerido de horneado: de menor a mayor temperatura, para no esperar a que baje el horno. */
  ovenOrder: string[];
  ingredients: IngredientTotal[];
  canProduce: boolean;
};

const round = (n: number) => Math.round(n * 100) / 100;

/**
 * Junta varios pedidos en un solo plan: cuántas tandas de cada receta,
 * cuánto de cada insumo en total, qué falta y cuántos recipientes se ocupan.
 * La receta se multiplica por tandas completas, nunca por un factor fraccionario.
 */
export function planProduction(orders: OrderLine[], recipes: Recipe[], ingredients: Ingredient[]): ProductionPlan {
  const recipeById = new Map(recipes.map((r) => [r.id, r]));
  const ingredientById = new Map(ingredients.map((i) => [i.id, i]));

  // Pedidos repetidos de la misma receta se suman antes de calcular tandas.
  const unitsByRecipe = new Map<string, number>();
  for (const o of orders) {
    if (!recipeById.has(o.recipeId)) throw new Error(`Receta desconocida: ${o.recipeId}`);
    if (!(o.units > 0)) continue;
    unitsByRecipe.set(o.recipeId, (unitsByRecipe.get(o.recipeId) ?? 0) + o.units);
  }

  const needed = new Map<string, number>();
  const batches: BatchPlan[] = [];

  for (const [recipeId, units] of unitsByRecipe) {
    const r = recipeById.get(recipeId)!;
    const n = Math.ceil(units / r.yieldQty);
    const produced = n * r.yieldQty;
    for (const ing of r.ingredients) {
      needed.set(ing.ingredientId, (needed.get(ing.ingredientId) ?? 0) + ing.quantity * n);
    }
    batches.push({
      recipeId,
      recipe: r.name,
      unitsRequested: units,
      batches: n,
      unitsProduced: produced,
      leftoverUnits: produced - units,
      ovenTempC: r.ovenTempC,
      ovenMinutes: r.ovenMinutes,
      containers:
        r.container && r.unitsPerContainer
          ? { container: r.container, count: Math.ceil(produced / r.unitsPerContainer) }
          : null,
    });
  }

  const totals: IngredientTotal[] = [...needed].map(([id, qty]) => {
    const ing = ingredientById.get(id);
    const stock = ing?.stockQty ?? 0;
    return {
      id,
      name: ing?.name ?? id,
      unit: ing?.unit ?? "g",
      needed: round(qty),
      stock,
      missing: round(Math.max(0, qty - stock)),
    };
  });

  const ovenOrder = [...batches]
    .sort((a, b) => (a.ovenTempC ?? Infinity) - (b.ovenTempC ?? Infinity))
    .map((b) => {
      const tandas = `${b.batches} tanda${b.batches === 1 ? "" : "s"}`;
      return b.ovenTempC ? `${b.recipe} (${tandas} a ${b.ovenTempC} °C, ${b.ovenMinutes ?? "?"} min)` : `${b.recipe} (${tandas}, sin horno)`;
    });

  return { batches, ovenOrder, ingredients: totals, canProduce: totals.every((t) => t.missing === 0) };
}

/** Cuántas piezas de una receta alcanzan con el inventario actual. */
export function maxUnitsFromStock(recipe: Recipe, ingredients: Ingredient[]): number {
  const stock = new Map(ingredients.map((i) => [i.id, i.stockQty]));
  let maxBatches = Infinity;
  for (const ing of recipe.ingredients) {
    maxBatches = Math.min(maxBatches, Math.floor((stock.get(ing.ingredientId) ?? 0) / ing.quantity));
  }
  return Number.isFinite(maxBatches) ? maxBatches * recipe.yieldQty : 0;
}
