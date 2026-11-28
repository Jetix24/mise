import "server-only";
import { betaZodTool } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { maxUnitsFromStock, planProduction } from "./plan";
import { findByName, getStore } from "./store";

/**
 * Las herramientas que la Super Intelligence de Mise puede usar.
 * Se definen una vez aquí: /api/chat se las pasa a Claude, y un /api/mcp
 * futuro puede publicar estas mismas.
 */
export function miseTools(deviceId: string) {
  const store = getStore();

  const listarRecetas = betaZodTool({
    name: "listar_recetas",
    description: "Lista todas las recetas guardadas con su rendimiento por tanda, temperatura y tiempo de horno.",
    inputSchema: z.object({}),
    run: async () => {
      const recipes = await store.listRecipes();
      return JSON.stringify(
        recipes.map((r) => ({
          id: r.id,
          nombre: r.name,
          rinde: `${r.yieldUnits} ${r.unitName} por tanda`,
          horno: `${r.ovenC} °C, ${r.ovenMin} min`,
        })),
      );
    },
  });

  const buscarReceta = betaZodTool({
    name: "buscar_receta",
    description:
      "Devuelve una receta completa: ingredientes en gramos por tanda, pasos, temperatura, tiempo de horno y recipiente para guardar. Úsala antes de contestar cualquier duda de una receta.",
    inputSchema: z.object({
      receta: z.string().describe("Nombre o id de la receta, p. ej. 'brownies'"),
    }),
    run: async ({ receta }) => {
      const [recipes, ingredients] = await Promise.all([store.listRecipes(), store.listIngredients()]);
      const r = findByName(recipes, receta);
      if (!r) return `No hay receta que coincida con "${receta}". Recetas: ${recipes.map((x) => x.name).join(", ")}.`;
      const name = (id: string) => ingredients.find((i) => i.id === id)?.name ?? id;
      return JSON.stringify({
        ...r,
        ingredients: r.ingredients.map((i) => ({ insumo: name(i.id), gramos: i.grams })),
      });
    },
  });

  const planTandas = betaZodTool({
    name: "plan_tandas",
    description:
      "Junta varios pedidos o recetas en un plan de producción: tandas completas por receta, total de cada insumo, lo que falta contra el inventario, sobrante, recipientes y orden de horneado. Úsala siempre que haya que multiplicar o juntar recetas; no hagas la cuenta tú.",
    inputSchema: z.object({
      pedidos: z
        .array(
          z.object({
            receta: z.string().describe("Nombre o id de la receta"),
            unidades: z.number().positive().describe("Cuántas piezas se necesitan"),
          }),
        )
        .min(1),
    }),
    run: async ({ pedidos }) => {
      const [recipes, ingredients] = await Promise.all([store.listRecipes(), store.listIngredients()]);
      const orders = [];
      for (const p of pedidos) {
        const r = findByName(recipes, p.receta);
        if (!r) return `No hay receta que coincida con "${p.receta}".`;
        orders.push({ recipeId: r.id, units: p.unidades });
      }
      return JSON.stringify(planProduction(orders, recipes, ingredients));
    },
  });

  const leerBascula = betaZodTool({
    name: "leer_bascula",
    description: "Lee el último peso que mandó la báscula, en gramos, y hace cuánto llegó.",
    inputSchema: z.object({}),
    run: async () => {
      const r = await store.latestReading(deviceId);
      if (!r) return "La báscula no ha mandado ningún peso todavía.";
      const seconds = Math.round((Date.now() - new Date(r.at).getTime()) / 1000);
      return JSON.stringify({ gramos: r.grams, haceSegundos: seconds });
    },
  });

  const verInventario = betaZodTool({
    name: "ver_inventario",
    description: "Inventario actual de insumos en gramos, marcando los que están por debajo del mínimo.",
    inputSchema: z.object({}),
    run: async () => {
      const ingredients = await store.listIngredients();
      return JSON.stringify(
        ingredients.map((i) => ({ insumo: i.name, gramos: i.stockG, bajo: i.stockG < i.minG })),
      );
    },
  });

  const registrarMovimiento = betaZodTool({
    name: "registrar_movimiento",
    description:
      "Registra en el inventario un insumo pesado. 'entrada' suma (llegó del súper), 'uso' resta (se usó en una receta). Si no se dan gramos, usa el último peso de la báscula. Confirma con la persona antes si no queda claro qué insumo es.",
    inputSchema: z.object({
      insumo: z.string().describe("Nombre o id del insumo, p. ej. 'harina'"),
      tipo: z.enum(["entrada", "uso"]),
      gramos: z.number().positive().optional().describe("Si se omite, se toma de la báscula"),
    }),
    run: async ({ insumo, tipo, gramos }) => {
      const ingredients = await store.listIngredients();
      const ing = findByName(ingredients, insumo);
      if (!ing) return `No hay insumo que coincida con "${insumo}". Insumos: ${ingredients.map((i) => i.name).join(", ")}.`;
      let g = gramos;
      if (g === undefined) {
        const r = await store.latestReading(deviceId);
        if (!r || r.grams <= 0) return "No hay un peso en la báscula para registrar.";
        g = r.grams;
      }
      const updated = await store.adjustStock(ing.id, tipo === "entrada" ? g : -g, tipo);
      return JSON.stringify({ insumo: updated.name, movimiento: `${tipo} de ${g} g`, stockNuevoG: updated.stockG });
    },
  });

  const sugerirOferta = betaZodTool({
    name: "sugerir_oferta",
    description:
      "Datos para decidir qué vender esta semana: cuántas piezas de cada receta alcanzan con el inventario y qué insumos están bajos. Con esto propón qué ofrecer y redacta el mensaje de WhatsApp para clientes.",
    inputSchema: z.object({}),
    run: async () => {
      const [recipes, ingredients] = await Promise.all([store.listRecipes(), store.listIngredients()]);
      return JSON.stringify({
        alcanzaPara: recipes
          .map((r) => ({ receta: r.name, piezas: maxUnitsFromStock(r, ingredients), unidad: r.unitName }))
          .sort((a, b) => b.piezas - a.piezas),
        insumosBajos: ingredients.filter((i) => i.stockG < i.minG).map((i) => i.name),
      });
    },
  });

  return [listarRecetas, buscarReceta, planTandas, leerBascula, verInventario, registrarMovimiento, sugerirOferta];
}
