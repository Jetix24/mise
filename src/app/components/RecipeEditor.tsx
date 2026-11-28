"use client";

import { useState } from "react";
import type { Ingredient, Recipe, Unit } from "@/lib/types";
import { ConfirmDialog } from "./ConfirmDialog";
import { IngredientPicker } from "./IngredientPicker";

type Row = { ingredientId: string; quantity: string };

const box = "rounded-2xl border-2 border-azulejo bg-lino px-3 py-2 outline-none placeholder:text-salvia-profunda focus:border-salvia";
const field = `w-full ${box}`;
const label = "block font-display font-bold text-salvia-profunda";

/** Panel lateral para crear o editar una receta. */
export function RecipeEditor({
  recipe,
  ingredients,
  onClose,
  onSaved,
}: {
  recipe: Recipe | null;
  ingredients: Ingredient[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState(recipe?.name ?? "");
  const [category, setCategory] = useState(recipe?.category ?? "");
  const [yieldQty, setYieldQty] = useState(recipe ? String(recipe.yieldQty) : "");
  const [yieldUnit, setYieldUnit] = useState(recipe?.yieldUnit ?? "piezas");
  const [ovenTempC, setOvenTempC] = useState(recipe?.ovenTempC ? String(recipe.ovenTempC) : "");
  const [ovenMinutes, setOvenMinutes] = useState(recipe?.ovenMinutes ? String(recipe.ovenMinutes) : "");
  const [container, setContainer] = useState(recipe?.container ?? "");
  const [unitsPerContainer, setUnitsPerContainer] = useState(
    recipe?.unitsPerContainer ? String(recipe.unitsPerContainer) : "",
  );
  const [steps, setSteps] = useState(recipe?.steps.join("\n") ?? "");
  const [rows, setRows] = useState<Row[]>(
    recipe?.ingredients.map((i) => ({ ingredientId: i.ingredientId, quantity: String(i.quantity) })) ?? [
      { ingredientId: "", quantity: "" },
    ],
  );
  const [pool, setPool] = useState(ingredients);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmArchive, setConfirmArchive] = useState(false);

  const unitOf = (id: string) => pool.find((i) => i.id === id)?.unit ?? "";
  const num = (s: string) => (s.trim() === "" ? null : Number(s));

  const setRow = (i: number, patch: Partial<Row>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const move = (i: number, d: -1 | 1) => {
    const j = i + d;
    if (j < 0 || j >= rows.length) return;
    const next = [...rows];
    [next[i], next[j]] = [next[j], next[i]];
    setRows(next);
  };

  const createIngredient = async (ingName: string, unit: Unit): Promise<Ingredient | null> => {
    setError(null);
    const res = await fetch("/api/ingredients", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: ingName, unit }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(data.error ?? "No se pudo crear el insumo");
      return null;
    }
    setPool((p) => [...p, data]);
    return data as Ingredient;
  };

  const save = async () => {
    setError(null);
    const body = {
      name,
      category,
      yieldQty: num(yieldQty),
      yieldUnit,
      ovenTempC: num(ovenTempC),
      ovenMinutes: num(ovenMinutes),
      container,
      unitsPerContainer: num(unitsPerContainer),
      steps: steps.split("\n").map((s) => s.trim()).filter(Boolean),
      ingredients: rows
        .filter((r) => r.ingredientId && r.quantity)
        .map((r) => ({ ingredientId: r.ingredientId, quantity: Number(r.quantity) })),
    };
    if (!name.trim()) return setError("Ponle nombre a la receta.");
    if (!body.yieldQty) return setError("Di cuántas piezas salen por tanda.");
    if (!body.ingredients.length) return setError("Agrega al menos un ingrediente con cantidad.");
    setSaving(true);
    const res = await fetch(recipe ? `/api/recipes/${recipe.id}` : "/api/recipes", {
      method: recipe ? "PUT" : "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    setSaving(false);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      return setError(data.error ?? "No se pudo guardar");
    }
    onSaved();
  };

  const archive = async () => {
    if (!recipe) return;
    const res = await fetch(`/api/recipes/${recipe.id}`, { method: "DELETE" });
    if (!res.ok) return setError("No se pudo archivar");
    onSaved();
  };

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-grafito/30" onClick={onClose}>
      <aside
        className="flex h-full w-full max-w-lg flex-col bg-lino shadow-2xl"
        onClick={(e) => e.stopPropagation()}
        aria-label={recipe ? "Editar receta" : "Nueva receta"}
      >
        <header className="flex items-center justify-between border-b-2 border-azulejo bg-white px-6 py-4">
          <h2 className="font-display text-2xl font-bold">{recipe ? "Editar receta" : "Nueva receta"}</h2>
          <button onClick={onClose} className="rounded-full px-3 py-1 text-2xl" aria-label="Cerrar">
            ×
          </button>
        </header>

        <div className="flex-1 space-y-5 overflow-y-auto p-6">
          <div>
            <label className={label} htmlFor="r-name">Nombre</label>
            <input id="r-name" className={field} value={name} onChange={(e) => setName(e.target.value)} placeholder="Ej. Brownies" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={label} htmlFor="r-yield">Rinde por tanda</label>
              <input id="r-yield" type="number" min="1" className={field} value={yieldQty} onChange={(e) => setYieldQty(e.target.value)} />
            </div>
            <div>
              <label className={label} htmlFor="r-yunit">¿Qué sale?</label>
              <input id="r-yunit" className={field} value={yieldUnit} onChange={(e) => setYieldUnit(e.target.value)} placeholder="Ej. galletas" />
            </div>
            <div>
              <label className={label} htmlFor="r-temp">Horno (°C)</label>
              <input id="r-temp" type="number" className={field} value={ovenTempC} onChange={(e) => setOvenTempC(e.target.value)} />
            </div>
            <div>
              <label className={label} htmlFor="r-min">Minutos</label>
              <input id="r-min" type="number" className={field} value={ovenMinutes} onChange={(e) => setOvenMinutes(e.target.value)} />
            </div>
            <div>
              <label className={label} htmlFor="r-cont">Se guarda en</label>
              <input id="r-cont" className={field} value={container} onChange={(e) => setContainer(e.target.value)} placeholder="Ej. Tupper 1 L" />
            </div>
            <div>
              <label className={label} htmlFor="r-upc">Piezas por recipiente</label>
              <input id="r-upc" type="number" className={field} value={unitsPerContainer} onChange={(e) => setUnitsPerContainer(e.target.value)} />
            </div>
          </div>
          <div>
            <label className={label} htmlFor="r-cat">Categoría</label>
            <input id="r-cat" className={field} value={category} onChange={(e) => setCategory(e.target.value)} placeholder="Ej. Galletas" />
          </div>

          <div>
            <div className={label}>Ingredientes, en el orden en que se pesan</div>
            <ul className="mt-2 space-y-2">
              {rows.map((r, i) => (
                <li key={i} className="flex items-center gap-2">
                  <span className="w-6 text-right font-display font-bold text-salvia-profunda">{i + 1}</span>
                  <IngredientPicker
                    pool={pool}
                    value={r.ingredientId}
                    onChange={(id) => setRow(i, { ingredientId: id })}
                    onCreate={createIngredient}
                    label={`Insumo ${i + 1}`}
                  />
                  <input
                    type="number"
                    min="0"
                    step="any"
                    className={`${box} w-24 shrink-0`}
                    value={r.quantity}
                    onChange={(e) => setRow(i, { quantity: e.target.value })}
                    aria-label={`Cantidad ${i + 1}`}
                  />
                  <span className="w-8 shrink-0">{unitOf(r.ingredientId)}</span>
                  <div className="flex flex-col">
                    <button onClick={() => move(i, -1)} aria-label="Subir" className="leading-none">▲</button>
                    <button onClick={() => move(i, 1)} aria-label="Bajar" className="leading-none">▼</button>
                  </div>
                  <button onClick={() => setRows(rows.filter((_, j) => j !== i))} aria-label="Quitar" className="px-1 text-xl">
                    ×
                  </button>
                </li>
              ))}
            </ul>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                onClick={() => setRows([...rows, { ingredientId: "", quantity: "" }])}
                className="rounded-full border-2 border-azulejo bg-white px-4 py-2 font-bold"
              >
                + Ingrediente
              </button>
              <span className="self-center text-base">
                Escribe para buscar; si no existe, te deja crearlo.
              </span>
            </div>
          </div>

          <div>
            <label className={label} htmlFor="r-steps">Pasos (uno por línea)</label>
            <textarea id="r-steps" rows={6} className={field} value={steps} onChange={(e) => setSteps(e.target.value)} />
          </div>

          {error && <p className="rounded-2xl bg-madera px-4 py-3 font-bold">⚠ {error}</p>}
        </div>

        <footer className="flex items-center justify-between gap-2 border-t-2 border-azulejo bg-white px-6 py-4">
          {recipe ? (
            <button onClick={() => setConfirmArchive(true)} className="rounded-full px-4 py-2 font-bold">
              Archivar
            </button>
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            <button onClick={onClose} className="rounded-full border-2 border-azulejo px-5 py-2 font-bold">
              Cancelar
            </button>
            <button
              onClick={save}
              disabled={saving}
              className="rounded-full bg-salvia-profunda px-6 py-2 font-bold text-lino disabled:opacity-60"
            >
              {saving ? "Guardando…" : "Guardar"}
            </button>
          </div>
        </footer>
      </aside>

      {confirmArchive && recipe && (
        <ConfirmDialog
          title={`¿Archivar ${recipe.name}?`}
          body="Deja de aparecer en la lista y en lo que la SI sugiere. El historial se conserva."
          confirmLabel="Archivar"
          onConfirm={archive}
          onCancel={() => setConfirmArchive(false)}
        />
      )}
    </div>
  );
}
