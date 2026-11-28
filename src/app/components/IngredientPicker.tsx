"use client";

import { useId, useState } from "react";
import type { Ingredient, Unit } from "@/lib/types";

const norm = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .trim();

/**
 * Buscador de insumos: escribes, filtra, y si no existe lo creas ahí mismo
 * escogiendo la unidad. Teclado: ↑ ↓ para moverte, Enter para escoger, Esc para cerrar.
 */
export function IngredientPicker({
  pool,
  value,
  onChange,
  onCreate,
  label,
}: {
  pool: Ingredient[];
  value: string;
  onChange: (id: string) => void;
  onCreate: (name: string, unit: Unit) => Promise<Ingredient | null>;
  label: string;
}) {
  const listId = useId();
  const selected = pool.find((i) => i.id === value);
  const [query, setQuery] = useState<string | null>(null); // null = mostrando el seleccionado
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [creating, setCreating] = useState<string | null>(null);

  const text = query ?? selected?.name ?? "";
  const q = norm(query ?? "");
  const matches = (q ? pool.filter((i) => norm(i.name).includes(q)) : pool).slice(0, 8);
  const exact = pool.some((i) => norm(i.name) === q);
  const canCreate = q.length > 0 && !exact;
  const options = matches.length + (canCreate ? 1 : 0);

  const pick = (ing: Ingredient) => {
    onChange(ing.id);
    setQuery(null);
    setOpen(false);
    setCreating(null);
  };

  const create = async (unit: Unit) => {
    if (!creating) return;
    const ing = await onCreate(creating, unit);
    if (ing) pick(ing);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setOpen(true);
      setActive((a) => Math.min(options - 1, a + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(0, a - 1));
    } else if (e.key === "Enter" && open) {
      e.preventDefault();
      if (active < matches.length) pick(matches[active]);
      else if (canCreate) setCreating(query!.trim());
    } else if (e.key === "Escape") {
      setOpen(false);
      setCreating(null);
      setQuery(null);
    }
  };

  return (
    <div className="relative min-w-0 flex-1">
      <input
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-label={label}
        className="w-full rounded-2xl border-2 border-azulejo bg-lino px-3 py-2 outline-none placeholder:text-salvia-profunda focus:border-salvia"
        placeholder="Escribe un insumo…"
        value={text}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
          setActive(0);
          setCreating(null);
        }}
        onFocus={(e) => {
          setOpen(true);
          e.target.select();
        }}
        onBlur={() => {
          // Si escribió el nombre exacto, lo toma; si no, regresa al que estaba.
          const hit = pool.find((i) => norm(i.name) === q);
          if (query !== null && hit) onChange(hit.id);
          setQuery(null);
          setOpen(false);
          setCreating(null);
        }}
        onKeyDown={onKeyDown}
      />

      {open && (
        <ul
          id={listId}
          role="listbox"
          className="absolute z-50 mt-1 max-h-72 w-full min-w-64 overflow-y-auto rounded-2xl border-2 border-azulejo bg-white p-1 shadow-lg"
          onMouseDown={(e) => e.preventDefault()} // que el clic no cierre por el blur
        >
          {matches.map((ing, i) => (
            <li
              key={ing.id}
              role="option"
              aria-selected={i === active}
              onClick={() => pick(ing)}
              onMouseEnter={() => setActive(i)}
              className={`flex cursor-pointer justify-between rounded-xl px-3 py-2 ${
                i === active ? "bg-azulejo" : ""
              }`}
            >
              <span>{ing.name}</span>
              <span>{ing.unit}</span>
            </li>
          ))}

          {canCreate && !creating && (
            <li
              role="option"
              aria-selected={active === matches.length}
              onClick={() => setCreating(query!.trim())}
              onMouseEnter={() => setActive(matches.length)}
              className={`cursor-pointer rounded-xl px-3 py-2 font-bold text-salvia-profunda ${
                active === matches.length ? "bg-azulejo" : ""
              }`}
            >
              + Crear «{query!.trim()}»
            </li>
          )}

          {creating && (
            <li className="rounded-xl bg-lino px-3 py-2">
              <div className="font-bold">¿Cómo se mide «{creating}»?</div>
              <div className="mt-2 flex gap-2">
                {(
                  [
                    ["g", "gramos"],
                    ["ml", "mililitros"],
                    ["pza", "piezas"],
                  ] as const
                ).map(([u, word]) => (
                  <button
                    key={u}
                    type="button"
                    onClick={() => create(u)}
                    className="rounded-full bg-salvia-profunda px-3 py-1 font-bold text-lino"
                  >
                    {word}
                  </button>
                ))}
              </div>
            </li>
          )}

          {matches.length === 0 && !canCreate && <li className="px-3 py-2">Escribe para buscar.</li>}
        </ul>
      )}
    </div>
  );
}
