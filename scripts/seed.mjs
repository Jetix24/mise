// Carga src/data/seed.json en Supabase. Uso: pnpm seed
// Requiere SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY en .env.local
import { createClient } from "@supabase/supabase-js";
import seed from "../src/data/seed.json" with { type: "json" };

process.loadEnvFile?.(".env.local");
const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error("Faltan SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY en .env.local");
  process.exit(1);
}

const db = createClient(url, key, { auth: { persistSession: false } });

const { error: e1 } = await db.from("ingredients").upsert(
  seed.ingredients.map((i) => ({ id: i.id, name: i.name, stock_g: i.stockG, min_g: i.minG })),
);
if (e1) throw e1;

const { error: e2 } = await db.from("recipes").upsert(seed.recipes.map((r) => ({ id: r.id, data: r })));
if (e2) throw e2;

console.log(`Listo: ${seed.ingredients.length} insumos, ${seed.recipes.length} recetas.`);
