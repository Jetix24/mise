import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import raw from "@/data/seed.json";
import type { IngredientInput, IngredientPatch, RecipeInput } from "./schemas";
import { buildSeed } from "./seed";
import type { ChatEntry, ChatSource, Ingredient, MovementSource, MovementType, Recipe, ScaleReading, Unit } from "./types";

/**
 * Acceso a datos. Con SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY usa Supabase;
 * sin ellas usa memoria con el seed (sirve para correr local o para que un
 * agente lo pruebe sin configurar nada; en Vercel la memoria no se comparte
 * entre instancias, así que en producción va Supabase).
 */
export interface Store {
  mode: "supabase" | "memory";
  listRecipes(): Promise<Recipe[]>;
  getRecipe(id: string): Promise<Recipe | null>;
  /** Crea (sin id) o reemplaza una receta completa, ingredientes incluidos. */
  saveRecipe(input: RecipeInput, id?: string): Promise<Recipe>;
  /** Archivar en vez de borrar: el historial de movimientos la puede referenciar. */
  archiveRecipe(id: string): Promise<void>;
  listIngredients(): Promise<Ingredient[]>;
  createIngredient(input: IngredientInput): Promise<Ingredient>;
  updateIngredient(id: string, patch: IngredientPatch): Promise<Ingredient>;
  recordMovement(m: {
    ingredientId: string;
    type: MovementType;
    quantity: number;
    recipeId?: string | null;
    source: MovementSource;
  }): Promise<Ingredient>;
  addReading(deviceId: string, grams: number): Promise<ScaleReading>;
  latestReading(deviceId: string): Promise<ScaleReading | null>;
  /** Guarda mensajes de la conversación (web y báscula). Si la tabla no existe, no hace nada. */
  addChat(deviceId: string, entries: { role: ChatEntry["role"]; content: string; source: ChatSource }[]): Promise<void>;
  /** Últimos mensajes, del más viejo al más nuevo. persisted=false si la tabla chat_messages no existe todavía. */
  listChat(deviceId: string, limit?: number): Promise<{ persisted: boolean; messages: ChatEntry[] }>;
}

/** Error con status HTTP para que las rutas lo devuelvan tal cual. */
export class StoreError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

function nextStock(current: number, type: MovementType, quantity: number) {
  if (type === "ajuste") return quantity;
  return Math.max(0, current + (type === "entrada" ? quantity : -quantity));
}

// ---------- memoria ----------

type Mem = { ingredients: Ingredient[]; recipes: Recipe[]; readings: ScaleReading[]; chat: (ChatEntry & { deviceId: string })[] };
const g = globalThis as unknown as { __miseMem?: Mem };

function mem(): Mem {
  g.__miseMem ??= { ...buildSeed(raw), readings: [], chat: [] };
  return g.__miseMem;
}

const memoryStore: Store = {
  mode: "memory",
  async listRecipes() {
    return mem().recipes.filter((r) => r.active).sort((a, b) => a.name.localeCompare(b.name));
  },
  async getRecipe(id) {
    return mem().recipes.find((r) => r.id === id) ?? null;
  },
  async saveRecipe(input, id) {
    const m = mem();
    const dup = m.recipes.find((r) => r.active && r.id !== id && r.name.toLowerCase() === input.name.toLowerCase());
    if (dup) throw new StoreError(409, `Ya existe una receta llamada "${input.name}"`);
    const ingredients = input.ingredients.map((ri, position) => {
      const ing = m.ingredients.find((i) => i.id === ri.ingredientId);
      if (!ing) throw new StoreError(400, `Insumo desconocido: ${ri.ingredientId}`);
      return { ingredientId: ing.id, name: ing.name, unit: ing.unit, quantity: ri.quantity, position };
    });
    const { ingredients: _drop, ...fields } = input;
    void _drop;
    const recipe: Recipe = { ...fields, id: id ?? crypto.randomUUID(), active: true, ingredients };
    const idx = m.recipes.findIndex((r) => r.id === id);
    if (id && idx === -1) throw new StoreError(404, "Receta no encontrada");
    if (idx === -1) m.recipes.push(recipe);
    else m.recipes[idx] = recipe;
    return recipe;
  },
  async archiveRecipe(id) {
    const r = mem().recipes.find((x) => x.id === id);
    if (!r) throw new StoreError(404, "Receta no encontrada");
    r.active = false;
  },
  async listIngredients() {
    return [...mem().ingredients].sort((a, b) => a.name.localeCompare(b.name));
  },
  async createIngredient(input) {
    const m = mem();
    if (m.ingredients.some((i) => i.name.toLowerCase() === input.name.toLowerCase())) {
      throw new StoreError(409, `Ya existe un insumo llamado "${input.name}"`);
    }
    const ing: Ingredient = { id: crypto.randomUUID(), ...input };
    m.ingredients.push(ing);
    return ing;
  },
  async updateIngredient(id, patch) {
    const ing = mem().ingredients.find((i) => i.id === id);
    if (!ing) throw new StoreError(404, "Insumo no encontrado");
    Object.assign(ing, patch);
    for (const r of mem().recipes) {
      for (const ri of r.ingredients) if (ri.ingredientId === id) Object.assign(ri, { name: ing.name, unit: ing.unit });
    }
    return ing;
  },
  async recordMovement({ ingredientId, type, quantity }) {
    const ing = mem().ingredients.find((i) => i.id === ingredientId);
    if (!ing) throw new StoreError(404, "Insumo no encontrado");
    ing.stockQty = nextStock(ing.stockQty, type, quantity);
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
    return mem().readings.filter((r) => r.deviceId === deviceId).at(-1) ?? null;
  },
  async addChat(deviceId, entries) {
    const list = mem().chat;
    for (const e of entries) list.push({ ...e, deviceId, id: crypto.randomUUID(), at: new Date().toISOString() });
    if (list.length > 500) list.splice(0, list.length - 500);
  },
  async listChat(deviceId, limit = 50) {
    const messages = mem()
      .chat.filter((m) => m.deviceId === deviceId)
      .slice(-limit)
      .map(({ deviceId: _d, ...m }) => (void _d, m));
    return { persisted: true, messages };
  },
};

/** La tabla chat_messages todavía no existe (falta correr supabase/chat_messages.sql). */
const missingTable = (error: { code?: string }) => error.code === "42P01" || error.code === "PGRST205";

// ---------- supabase ----------

type IngredientRow = {
  id: string;
  name: string;
  unit: Unit;
  stock_qty: number;
  min_stock: number;
  cost_per_unit: number | null;
};
type RecipeRow = {
  id: string;
  name: string;
  category: string | null;
  yield_qty: number;
  yield_unit: string;
  oven_temp_c: number | null;
  oven_minutes: number | null;
  container: string | null;
  units_per_container: number | null;
  steps: string[];
  notes: string | null;
  active: boolean;
  recipe_ingredients: {
    ingredient_id: string;
    quantity: number;
    position: number;
    ingredients: { name: string; unit: Unit } | null;
  }[];
};

const RECIPE_SELECT =
  "*, recipe_ingredients(ingredient_id, quantity, position, ingredients(name, unit))";

const toIngredient = (r: IngredientRow): Ingredient => ({
  id: r.id,
  name: r.name,
  unit: r.unit,
  stockQty: Number(r.stock_qty),
  minStock: Number(r.min_stock),
  costPerUnit: r.cost_per_unit === null ? null : Number(r.cost_per_unit),
});

const toRecipe = (r: RecipeRow): Recipe => ({
  id: r.id,
  name: r.name,
  category: r.category,
  yieldQty: Number(r.yield_qty),
  yieldUnit: r.yield_unit,
  ovenTempC: r.oven_temp_c,
  ovenMinutes: r.oven_minutes,
  container: r.container,
  unitsPerContainer: r.units_per_container,
  steps: r.steps ?? [],
  notes: r.notes,
  active: r.active,
  ingredients: [...r.recipe_ingredients]
    .sort((a, b) => a.position - b.position)
    .map((ri) => ({
      ingredientId: ri.ingredient_id,
      name: ri.ingredients?.name ?? "?",
      unit: ri.ingredients?.unit ?? "g",
      quantity: Number(ri.quantity),
      position: ri.position,
    })),
});

function fail(error: { code?: string; message: string }, what: string): never {
  if (error.code === "23505") throw new StoreError(409, `Ya existe ${what} con ese nombre`);
  if (error.code === "PGRST116") throw new StoreError(404, `No se encontró ${what}`);
  if (error.code === "22P02") throw new StoreError(400, "Id inválido");
  throw new StoreError(500, error.message);
}

function supabaseStore(db: SupabaseClient): Store {
  const store: Store = {
    mode: "supabase",
    async listRecipes() {
      const { data, error } = await db.from("recipes").select(RECIPE_SELECT).eq("active", true).order("name");
      if (error) fail(error, "la receta");
      return (data as RecipeRow[]).map(toRecipe);
    },
    async getRecipe(id) {
      const { data, error } = await db.from("recipes").select(RECIPE_SELECT).eq("id", id).maybeSingle();
      if (error) fail(error, "la receta");
      return data ? toRecipe(data as RecipeRow) : null;
    },
    async saveRecipe(input, id) {
      const ids = input.ingredients.map((i) => i.ingredientId);
      const { data: ings, error: e0 } = await db.from("ingredients").select("id, unit").in("id", ids);
      if (e0) fail(e0, "el insumo");
      const unitById = new Map((ings as { id: string; unit: Unit }[]).map((i) => [i.id, i.unit]));
      const missing = ids.find((x) => !unitById.has(x));
      if (missing) throw new StoreError(400, `Insumo desconocido: ${missing}`);

      const row = {
        name: input.name,
        category: input.category,
        yield_qty: input.yieldQty,
        yield_unit: input.yieldUnit,
        oven_temp_c: input.ovenTempC,
        oven_minutes: input.ovenMinutes,
        container: input.container,
        units_per_container: input.unitsPerContainer,
        steps: input.steps,
        notes: input.notes,
        active: true,
      };
      const q = id ? db.from("recipes").update(row).eq("id", id) : db.from("recipes").insert(row);
      const { data: saved, error: e1 } = await q.select("id").single();
      if (e1) fail(e1, "una receta");
      const recipeId = (saved as { id: string }).id;

      // Reemplaza los ingredientes completos (no es transaccional; suficiente para el demo).
      const { error: e2 } = await db.from("recipe_ingredients").delete().eq("recipe_id", recipeId);
      if (e2) fail(e2, "la receta");
      const { error: e3 } = await db.from("recipe_ingredients").insert(
        input.ingredients.map((ri, position) => ({
          recipe_id: recipeId,
          ingredient_id: ri.ingredientId,
          quantity: ri.quantity,
          unit: unitById.get(ri.ingredientId),
          position,
        })),
      );
      if (e3) fail(e3, "la receta");
      return (await store.getRecipe(recipeId))!;
    },
    async archiveRecipe(id) {
      const { data, error } = await db.from("recipes").update({ active: false }).eq("id", id).select("id");
      if (error) fail(error, "la receta");
      if (!data?.length) throw new StoreError(404, "Receta no encontrada");
    },
    async listIngredients() {
      const { data, error } = await db.from("ingredients").select("*").order("name");
      if (error) fail(error, "el insumo");
      return (data as IngredientRow[]).map(toIngredient);
    },
    async createIngredient(input) {
      const { data, error } = await db
        .from("ingredients")
        .insert({
          name: input.name,
          unit: input.unit,
          stock_qty: input.stockQty,
          min_stock: input.minStock,
          cost_per_unit: input.costPerUnit,
        })
        .select()
        .single();
      if (error) fail(error, "un insumo");
      return toIngredient(data as IngredientRow);
    },
    async updateIngredient(id, patch) {
      const row: Record<string, unknown> = { updated_at: new Date().toISOString() };
      if (patch.name !== undefined) row.name = patch.name;
      if (patch.unit !== undefined) row.unit = patch.unit;
      if (patch.minStock !== undefined) row.min_stock = patch.minStock;
      if (patch.costPerUnit !== undefined) row.cost_per_unit = patch.costPerUnit;
      const { data, error } = await db.from("ingredients").update(row).eq("id", id).select().single();
      if (error) fail(error, "el insumo");
      if (patch.unit !== undefined) {
        await db.from("recipe_ingredients").update({ unit: patch.unit }).eq("ingredient_id", id);
      }
      return toIngredient(data as IngredientRow);
    },
    async recordMovement({ ingredientId, type, quantity, recipeId, source }) {
      const { data: cur, error: e1 } = await db.from("ingredients").select("*").eq("id", ingredientId).single();
      if (e1) fail(e1, "el insumo");
      const before = Number((cur as IngredientRow).stock_qty);
      const after = nextStock(before, type, quantity);
      const { data, error } = await db
        .from("ingredients")
        .update({ stock_qty: after, updated_at: new Date().toISOString() })
        .eq("id", ingredientId)
        .select()
        .single();
      if (error) fail(error, "el insumo");
      await db.from("inventory_movements").insert({
        ingredient_id: ingredientId,
        type,
        quantity: after - before,
        recipe_id: recipeId ?? null,
        source,
      });
      return toIngredient(data as IngredientRow);
    },
    async addReading(deviceId, grams) {
      const { data, error } = await db
        .from("scale_readings")
        .insert({ device_id: deviceId, grams })
        .select()
        .single();
      if (error) fail(error, "la lectura");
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
      if (error) fail(error, "la lectura");
      return data ? { deviceId, grams: Number(data.grams), at: data.created_at } : null;
    },
    async addChat(deviceId, entries) {
      if (!entries.length) return;
      const { error } = await db
        .from("chat_messages")
        .insert(entries.map((e) => ({ device_id: deviceId, role: e.role, content: e.content, source: e.source })));
      if (error && !missingTable(error)) fail(error, "el mensaje");
    },
    async listChat(deviceId, limit = 50) {
      const { data, error } = await db
        .from("chat_messages")
        .select("id, role, content, source, created_at")
        .eq("device_id", deviceId)
        .order("id", { ascending: false })
        .limit(limit);
      if (error) {
        if (missingTable(error)) return { persisted: false, messages: [] };
        fail(error, "el chat");
      }
      const rows = data as { id: number; role: ChatEntry["role"]; content: string; source: ChatSource; created_at: string }[];
      return {
        persisted: true,
        messages: rows
          .reverse()
          .map((r) => ({ id: String(r.id), role: r.role, content: r.content, source: r.source, at: r.created_at })),
      };
    },
  };
  return store;
}

let cached: Store | undefined;

export function getStore(): Store {
  if (cached) return cached;
  const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  cached = url && key ? supabaseStore(createClient(url, key, { auth: { persistSession: false } })) : memoryStore;
  return cached;
}

const STOP = new Set(["de", "del", "la", "el", "los", "las", "con", "y", "a", "al", "en"]);
const normName = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().trim();
/** "brownies" ≈ "brownie", "galletas" ≈ "galleta", "pasteles" ≈ "pastel". */
const stem = (w: string) => (w.length > 3 ? w.replace(/s$/, "").replace(/e$/, "") : w);
const tokens = (s: string) =>
  normName(s)
    .split(/[^a-z0-9ñ]+/)
    .filter((w) => w && !STOP.has(w))
    .map(stem);

/** Busca por id o por nombre, sin acentos ni mayúsculas y tolerando plurales. */
export function findByName<T extends { id: string; name: string }>(items: T[], query: string): T | undefined {
  const q = normName(query);
  const direct =
    items.find((i) => i.id === query || normName(i.name) === q) ??
    items.find((i) => normName(i.name).includes(q));
  if (direct) return direct;

  // Por palabras: el que comparta más palabras con la búsqueda (en los dos sentidos).
  const qt = tokens(query);
  if (!qt.length) return undefined;
  let best: T | undefined;
  let bestScore = 0;
  for (const i of items) {
    const nt = new Set(tokens(i.name));
    const hit = qt.filter((w) => nt.has(w)).length;
    if (!hit) continue;
    const score = hit / qt.length + hit / Math.max(nt.size, 1);
    if (score > bestScore) {
      bestScore = score;
      best = i;
    }
  }
  return bestScore >= 1 ? best : undefined;
}

/** Convierte un error en respuesta HTTP. */
export function errorResponse(err: unknown) {
  if (err instanceof StoreError) return Response.json({ error: err.message }, { status: err.status });
  console.error(err);
  return Response.json({ error: "Error interno" }, { status: 500 });
}
