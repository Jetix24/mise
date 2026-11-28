import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import seed from "@/data/seed.json";
import type { Ingredient, Recipe, ScaleReading } from "./types";

/**
 * Acceso a datos. Con SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY usa Supabase;
 * sin ellas usa memoria con el seed (sirve para correr local o para que un
 * agente lo pruebe sin configurar nada; en Vercel la memoria no se comparte
 * entre instancias, así que en producción va Supabase).
 */
export interface Store {
  mode: "supabase" | "memory";
  listRecipes(): Promise<Recipe[]>;
  listIngredients(): Promise<Ingredient[]>;
  /** Suma (entrada) o resta (uso) gramos del inventario. Devuelve el stock nuevo. */
  adjustStock(ingredientId: string, deltaG: number, reason: string): Promise<Ingredient>;
  addReading(deviceId: string, grams: number): Promise<ScaleReading>;
  latestReading(deviceId: string): Promise<ScaleReading | null>;
}

// ---------- memoria ----------

type Mem = { ingredients: Ingredient[]; readings: ScaleReading[] };
const g = globalThis as unknown as { __miseMem?: Mem };

function mem(): Mem {
  g.__miseMem ??= {
    ingredients: structuredClone(seed.ingredients as Ingredient[]),
    readings: [],
  };
  return g.__miseMem;
}

const memoryStore: Store = {
  mode: "memory",
  async listRecipes() {
    return seed.recipes as Recipe[];
  },
  async listIngredients() {
    return mem().ingredients;
  },
  async adjustStock(ingredientId, deltaG) {
    const ing = mem().ingredients.find((i) => i.id === ingredientId);
    if (!ing) throw new Error(`Insumo desconocido: ${ingredientId}`);
    ing.stockG = Math.max(0, ing.stockG + deltaG);
    return ing;
  },
  async addReading(deviceId, grams) {
    const r = { deviceId, grams, at: new Date().toISOString() };
    const list = mem().readings;
    list.push(r);
    if (list.length > 200) list.shift();
    return r;
  },
  async latestReading(deviceId) {
    const list = mem().readings.filter((r) => r.deviceId === deviceId);
    return list.at(-1) ?? null;
  },
};

// ---------- supabase ----------

function supabaseStore(db: SupabaseClient): Store {
  const toIngredient = (row: { id: string; name: string; stock_g: number; min_g: number }): Ingredient => ({
    id: row.id,
    name: row.name,
    stockG: Number(row.stock_g),
    minG: Number(row.min_g),
  });

  return {
    mode: "supabase",
    async listRecipes() {
      const { data, error } = await db.from("recipes").select("data").order("id");
      if (error) throw error;
      return data.map((r) => r.data as Recipe);
    },
    async listIngredients() {
      const { data, error } = await db.from("ingredients").select("*").order("name");
      if (error) throw error;
      return data.map(toIngredient);
    },
    async adjustStock(ingredientId, deltaG, reason) {
      const { data: cur, error: e1 } = await db
        .from("ingredients")
        .select("*")
        .eq("id", ingredientId)
        .single();
      if (e1) throw new Error(`Insumo desconocido: ${ingredientId}`);
      const stock = Math.max(0, Number(cur.stock_g) + deltaG);
      const { data, error } = await db
        .from("ingredients")
        .update({ stock_g: stock })
        .eq("id", ingredientId)
        .select()
        .single();
      if (error) throw error;
      await db.from("movements").insert({ ingredient_id: ingredientId, delta_g: deltaG, reason });
      return toIngredient(data);
    },
    async addReading(deviceId, grams) {
      const { data, error } = await db
        .from("scale_readings")
        .insert({ device_id: deviceId, grams })
        .select()
        .single();
      if (error) throw error;
      return { deviceId, grams: Number(data.grams), at: data.created_at };
    },
    async latestReading(deviceId) {
      const { data, error } = await db
        .from("scale_readings")
        .select("*")
        .eq("device_id", deviceId)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw error;
      return data ? { deviceId, grams: Number(data.grams), at: data.created_at } : null;
    },
  };
}

let cached: Store | undefined;

export function getStore(): Store {
  if (cached) return cached;
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  cached = url && key ? supabaseStore(createClient(url, key, { auth: { persistSession: false } })) : memoryStore;
  return cached;
}

/** Busca un insumo por id o por nombre, sin acentos ni mayúsculas. */
export function findByName<T extends { id: string; name: string }>(items: T[], query: string): T | undefined {
  const norm = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().trim();
  const q = norm(query);
  return (
    items.find((i) => i.id === q || norm(i.name) === q) ??
    items.find((i) => norm(i.name).includes(q) || q.includes(norm(i.name)))
  );
}
