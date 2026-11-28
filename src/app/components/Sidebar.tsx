"use client";

import { useState } from "react";
import type { Ingredient, Recipe, Unit } from "@/lib/types";
import { RecipeEditor } from "./RecipeEditor";

const fmt = (n: number) => (Math.round(n * 100) / 100).toLocaleString("es-MX");
const field = "rounded-2xl border-2 border-azulejo bg-lino px-3 py-2 outline-none focus:border-salvia";

export function Sidebar({
  recipes,
  ingredients,
  deviceId,
  onWeigh,
  onChanged,
}: {
  recipes: Recipe[];
  ingredients: Ingredient[];
  deviceId: string;
  onWeigh: (r: Recipe) => void;
  onChanged: () => void;
}) {
  const [tab, setTab] = useState<"recetas" | "insumos">("recetas");
  const [editing, setEditing] = useState<Recipe | "new" | null>(null);

  return (
    <aside className="flex flex-col gap-4 rounded-[2rem] border-2 border-azulejo bg-white p-5">
      <div role="tablist" className="grid grid-cols-2 gap-1 rounded-full bg-azulejo p-1">
        {(["recetas", "insumos"] as const).map((t) => (
          <button
            key={t}
            role="tab"
            aria-selected={tab === t}
            onClick={() => setTab(t)}
            className={`rounded-full py-2 font-display text-lg font-bold capitalize ${
              tab === t ? "bg-white text-salvia-profunda" : ""
            }`}
          >
            {t}
          </button>
        ))}
      </div>

      {tab === "recetas" ? (
        <>
          <button
            onClick={() => setEditing("new")}
            className="rounded-full bg-salvia-profunda py-3 font-display text-lg font-bold text-lino"
          >
            + Nueva receta
          </button>
          <ul className="space-y-2">
            {recipes.map((r) => (
              <li key={r.id} className="rounded-2xl bg-lino p-3">
                <div className="font-semibold leading-tight">{r.name}</div>
                <div className="text-base">
                  {fmt(r.yieldQty)} {r.yieldUnit}
                  {r.ovenTempC ? ` · ${r.ovenTempC} °C · ${r.ovenMinutes ?? "?"} min` : ""}
                </div>
                <div className="text-base">{r.ingredients.length} ingredientes</div>
                <div className="mt-2 flex gap-2">
                  <button onClick={() => onWeigh(r)} className="rounded-full bg-madera px-4 py-1.5 font-bold">
                    Pesar
                  </button>
                  <button
                    onClick={() => setEditing(r)}
                    className="rounded-full border-2 border-azulejo bg-white px-4 py-1.5 font-bold"
                  >
                    Editar
                  </button>
                </div>
              </li>
            ))}
            {recipes.length === 0 && <li>Todavía no hay recetas. Crea la primera.</li>}
          </ul>
        </>
      ) : (
        <Insumos ingredients={ingredients} deviceId={deviceId} onChanged={onChanged} />
      )}

      {editing && (
        <RecipeEditor
          recipe={editing === "new" ? null : editing}
          ingredients={ingredients}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            onChanged();
          }}
        />
      )}
    </aside>
  );
}

function Insumos({
  ingredients,
  deviceId,
  onChanged,
}: {
  ingredients: Ingredient[];
  deviceId: string;
  onChanged: () => void;
}) {
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ name: "", unit: "g" as Unit, stockQty: "", minStock: "" });
  const [msg, setMsg] = useState<string | null>(null);

  const post = async (url: string, body: unknown) => {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, data };
  };

  const create = async () => {
    if (!form.name.trim()) return setMsg("Ponle nombre al insumo.");
    const { ok, data } = await post("/api/ingredients", {
      name: form.name,
      unit: form.unit,
      stockQty: Number(form.stockQty || 0),
      minStock: Number(form.minStock || 0),
    });
    if (!ok) return setMsg(data.error ?? "No se pudo crear");
    setMsg(`✓ ${data.name} agregado`);
    setForm({ name: "", unit: "g", stockQty: "", minStock: "" });
    setAdding(false);
    onChanged();
  };

  const fromScale = async (ing: Ingredient) => {
    const { ok, data } = await post("/api/movements", {
      ingredientId: ing.id,
      type: "entrada",
      fromScale: true,
      deviceId,
    });
    if (!ok) return setMsg(data.error ?? "No se pudo registrar");
    setMsg(`✓ Entrada de ${fmt(data.quantity)} ${ing.unit} de ${ing.name}`);
    onChanged();
  };

  return (
    <>
      {adding ? (
        <div className="space-y-2 rounded-2xl border-2 border-azulejo p-3">
          <input
            className={`${field} w-full`}
            placeholder="Nombre"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            aria-label="Nombre del insumo"
          />
          <div className="grid grid-cols-3 gap-2">
            <select
              className={field}
              value={form.unit}
              onChange={(e) => setForm({ ...form, unit: e.target.value as Unit })}
              aria-label="Unidad"
            >
              <option value="g">g</option>
              <option value="ml">ml</option>
              <option value="pza">pza</option>
            </select>
            <input
              className={field}
              type="number"
              placeholder="Hay"
              value={form.stockQty}
              onChange={(e) => setForm({ ...form, stockQty: e.target.value })}
              aria-label="Cantidad actual"
            />
            <input
              className={field}
              type="number"
              placeholder="Mínimo"
              value={form.minStock}
              onChange={(e) => setForm({ ...form, minStock: e.target.value })}
              aria-label="Mínimo"
            />
          </div>
          <div className="flex gap-2">
            <button onClick={create} className="rounded-full bg-salvia-profunda px-4 py-2 font-bold text-lino">
              Agregar
            </button>
            <button onClick={() => setAdding(false)} className="px-3 font-bold">
              Cancelar
            </button>
          </div>
        </div>
      ) : (
        <button
          onClick={() => setAdding(true)}
          className="rounded-full bg-salvia-profunda py-3 font-display text-lg font-bold text-lino"
        >
          + Nuevo insumo
        </button>
      )}
      {msg && <p className="font-bold text-salvia-profunda">{msg}</p>}
      <ul className="space-y-2">
        {ingredients.map((i) => {
          const low = i.stockQty < i.minStock;
          return (
            <li key={i.id} className="rounded-2xl bg-lino p-3">
              <div className="flex justify-between gap-2">
                <span className="font-semibold">{i.name}</span>
                <span className="tabular-nums">
                  {fmt(i.stockQty)} {i.unit}
                </span>
              </div>
              <div className="mt-1 flex items-center justify-between gap-2 text-base">
                <span>
                  {low ? <span className="rounded-full bg-madera px-2 font-bold">⚠ bajo</span> : "mín."}{" "}
                  {fmt(i.minStock)} {i.unit}
                </span>
                {i.unit !== "pza" && (
                  <button onClick={() => fromScale(i)} className="rounded-full border-2 border-azulejo bg-white px-3 py-1 font-bold">
                    + Pesar entrada
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </>
  );
}
