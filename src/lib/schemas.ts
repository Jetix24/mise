import { z } from "zod";

const unit = z.enum(["g", "ml", "pza"]);
const optText = z
  .string()
  .trim()
  .max(200)
  .nullish()
  .transform((v) => (v ? v : null));
const optInt = z.number().int().positive().nullish().transform((v) => v ?? null);

export const RecipeInput = z.object({
  name: z.string().trim().min(1).max(120),
  category: optText,
  yieldQty: z.number().positive(),
  yieldUnit: z.string().trim().min(1).max(40),
  ovenTempC: optInt,
  ovenMinutes: optInt,
  container: optText,
  unitsPerContainer: optInt,
  steps: z.array(z.string().trim().min(1).max(500)).max(40).default([]),
  notes: z.string().trim().max(2000).nullish().transform((v) => (v ? v : null)),
  /** En orden de pesado. */
  ingredients: z
    .array(z.object({ ingredientId: z.string().min(1), quantity: z.number().positive() }))
    .min(1)
    .max(40)
    .refine((xs) => new Set(xs.map((x) => x.ingredientId)).size === xs.length, "Un insumo aparece dos veces"),
});
export type RecipeInput = z.infer<typeof RecipeInput>;

export const IngredientInput = z.object({
  name: z.string().trim().min(1).max(120),
  unit: unit.default("g"),
  stockQty: z.number().min(0).default(0),
  minStock: z.number().min(0).default(0),
  costPerUnit: z.number().min(0).nullish().transform((v) => v ?? null),
});
export type IngredientInput = z.infer<typeof IngredientInput>;

export const IngredientPatch = z
  .object({
    name: z.string().trim().min(1).max(120),
    unit,
    minStock: z.number().min(0),
    costPerUnit: z.number().min(0).nullable(),
  })
  .partial();
export type IngredientPatch = z.infer<typeof IngredientPatch>;

export const MovementInput = z
  .object({
    ingredientId: z.string().min(1),
    /** entrada suma, uso y merma restan, ajuste fija el stock a `quantity`. */
    type: z.enum(["entrada", "uso", "merma", "ajuste"]),
    quantity: z.number().min(0).optional(),
    /** Toma la cantidad del último peso de la báscula. */
    fromScale: z.boolean().default(false),
    deviceId: z.string().max(64).default("demo"),
    recipeId: z.string().nullish(),
    source: z.enum(["bascula", "manual", "si"]).default("manual"),
  })
  .refine((m) => m.fromScale || m.quantity !== undefined, "Falta quantity o fromScale");
export type MovementInput = z.infer<typeof MovementInput>;
