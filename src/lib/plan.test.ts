import { test } from "node:test";
import assert from "node:assert/strict";
import raw from "../data/seed.json" with { type: "json" };
import { maxUnitsFromStock, planProduction } from "./plan.ts";
import { buildSeed } from "./seed.ts";

const { recipes, ingredients } = buildSeed(raw);

test("redondea a tandas completas y reporta sobrante", () => {
  // Galletas: 24 por tanda. 30 galletas = 2 tandas, sobran 18.
  const plan = planProduction([{ recipeId: "galletas-chispas", units: 30 }], recipes, ingredients);
  const b = plan.batches[0];
  assert.equal(b.batches, 2);
  assert.equal(b.unitsProduced, 48);
  assert.equal(b.leftoverUnits, 18);
  assert.deepEqual(b.containers, { container: "Tupper 2 L", count: 4 }); // 48 / 12 por tupper
});

test("suma insumos de varias recetas, cada uno en su unidad", () => {
  const plan = planProduction(
    [
      { recipeId: "galletas-chispas", units: 24 }, // 1 tanda: 280 g harina, 2 huevos
      { recipeId: "brownies", units: 16 }, // 1 tanda: 100 g harina, 3 huevos
    ],
    recipes,
    ingredients,
  );
  const harina = plan.ingredients.find((i) => i.id === "harina")!;
  assert.equal(harina.needed, 380);
  assert.equal(harina.unit, "g");
  const huevo = plan.ingredients.find((i) => i.id === "huevo")!;
  assert.equal(huevo.needed, 5);
  assert.equal(huevo.unit, "pza");
});

test("junta pedidos repetidos de la misma receta", () => {
  const plan = planProduction(
    [
      { recipeId: "brownies", units: 10 },
      { recipeId: "brownies", units: 10 },
    ],
    recipes,
    ingredients,
  );
  assert.equal(plan.batches.length, 1);
  assert.equal(plan.batches[0].batches, 2); // 20 brownies, 16 por tanda
});

test("detecta faltantes", () => {
  // 10 tandas de brownies = 2000 g de chocolate; hay 800.
  const plan = planProduction([{ recipeId: "brownies", units: 160 }], recipes, ingredients);
  const choco = plan.ingredients.find((i) => i.id === "chocolate")!;
  assert.equal(choco.missing, 1200);
  assert.equal(plan.canProduce, false);
});

test("ordena el horno de menor a mayor temperatura", () => {
  const plan = planProduction(
    [
      { recipeId: "galletas-chispas", units: 24 }, // 180 °C
      { recipeId: "cheesecake", units: 12 }, // 160 °C
    ],
    recipes,
    ingredients,
  );
  assert.match(plan.ovenOrder[0], /Cheesecake/);
});

test("calcula cuánto alcanza con el inventario", () => {
  // Brownies: el chocolate limita (800 / 200 = 4 tandas = 64).
  const brownies = recipes.find((r) => r.id === "brownies")!;
  assert.equal(maxUnitsFromStock(brownies, ingredients), 64);
});

test("rechaza recetas desconocidas", () => {
  assert.throws(() => planProduction([{ recipeId: "nope", units: 1 }], recipes, ingredients));
});
