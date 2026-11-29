export type Unit = "g" | "ml" | "pza";
export const UNITS: Unit[] = ["g", "ml", "pza"];

export type Ingredient = {
  id: string;
  name: string;
  unit: Unit;
  stockQty: number;
  minStock: number;
  costPerUnit: number | null;
};

export type RecipeIngredient = {
  ingredientId: string;
  /** Nombre y unidad del insumo, resueltos al leer. */
  name: string;
  unit: Unit;
  /** Cantidad por tanda, en la unidad del insumo. */
  quantity: number;
  /** Orden en que se pesa (0 = primero). */
  position: number;
};

export type Recipe = {
  id: string;
  name: string;
  category: string | null;
  /** Piezas que salen de una tanda. */
  yieldQty: number;
  yieldUnit: string;
  ovenTempC: number | null;
  ovenMinutes: number | null;
  container: string | null;
  unitsPerContainer: number | null;
  steps: string[];
  notes: string | null;
  active: boolean;
  ingredients: RecipeIngredient[];
};

export type MovementType = "entrada" | "uso" | "merma" | "ajuste";
export type MovementSource = "bascula" | "manual" | "si";

/** De dónde vino la pregunta: la web o la báscula (ESP32, "oye Mis"). */
export type ChatSource = "web" | "bascula";

/** Un mensaje guardado de la conversación con Mise. */
export type ChatEntry = {
  id: string;
  role: "user" | "assistant";
  content: string;
  source: ChatSource;
  at: string;
};

export type ScaleReading = {
  deviceId: string;
  grams: number;
  at: string;
};
