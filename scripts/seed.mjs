// Carga src/data/seed.json en Supabase. Uso: pnpm seed
// Requiere SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY en .env.local
// Hace upsert por nombre: no duplica si se corre dos veces.
import { createClient } from "@supabase/supabase-js";
import seed from "../src/data/seed.json" with { type: "json" };

for (const f of [".env.local", ".env"]) {
  try {
    process.loadEnvFile(f);
  } catch {}
}
const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error("Faltan SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY en .env o .env.local");
  process.exit(1);
}

const db = createClient(url, key, { auth: { persistSession: false } });
const check = (error, what) => {
  if (error) {
    console.error(`Error en ${what}:`, error.message);
    process.exit(1);
  }
};

const { data: ings, error: e1 } = await db
  .from("ingredients")
  .upsert(
    seed.ingredients.map((i) => ({
      name: i.name,
      unit: i.unit,
      stock_qty: i.stockQty,
      min_stock: i.minStock,
    })),
    { onConflict: "name" },
  )
  .select("id, name, unit");
check(e1, "insumos");
const bySeedId = new Map(seed.ingredients.map((i) => [i.id, ings.find((x) => x.name === i.name)]));

for (const r of seed.recipes) {
  const { data: rec, error: e2 } = await db
    .from("recipes")
    .upsert(
      {
        name: r.name,
        category: r.category ?? null,
        yield_qty: r.yieldQty,
        yield_unit: r.yieldUnit,
        oven_temp_c: r.ovenTempC ?? null,
        oven_minutes: r.ovenMinutes ?? null,
        container: r.container ?? null,
        units_per_container: r.unitsPerContainer ?? null,
        steps: r.steps,
        active: true,
      },
      { onConflict: "name" },
    )
    .select("id")
    .single();
  check(e2, `receta ${r.name}`);

  check((await db.from("recipe_ingredients").delete().eq("recipe_id", rec.id)).error, `ingredientes de ${r.name}`);
  const { error: e3 } = await db.from("recipe_ingredients").insert(
    r.ingredients.map((ri, position) => {
      const ing = bySeedId.get(ri.ingredientId);
      return { recipe_id: rec.id, ingredient_id: ing.id, quantity: ri.quantity, unit: ing.unit, position };
    }),
  );
  check(e3, `ingredientes de ${r.name}`);
}

console.log(`Listo: ${seed.ingredients.length} insumos, ${seed.recipes.length} recetas.`);
