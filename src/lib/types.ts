export type Ingredient = {
  id: string;
  name: string;
  stockG: number;
  minG: number;
};

export type RecipeIngredient = { id: string; grams: number };

export type Recipe = {
  id: string;
  name: string;
  /** Unidades que salen de una tanda. */
  yieldUnits: number;
  unitName: string;
  ovenC: number;
  ovenMin: number;
  storage: { container: string; unitsPerContainer: number };
  ingredients: RecipeIngredient[];
  steps: string[];
};

export type ScaleReading = {
  deviceId: string;
  grams: number;
  at: string;
};
