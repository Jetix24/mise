"use client";

import Image from "next/image";
import { useCallback, useEffect, useRef, useState } from "react";

type Msg = { role: "user" | "assistant"; content: string };
type Ingredient = { id: string; name: string; stockG: number; minG: number };
type RecipeLite = {
  id: string;
  name: string;
  ovenC: number;
  ovenMin: number;
  ingredients: { id: string; name: string; grams: number }[];
};
type State = {
  mode: "supabase" | "memory";
  reading: { grams: number; at: string } | null;
  ingredients: Ingredient[];
  recipes: RecipeLite[];
};
type Face = "idle" | "listening" | "thinking" | "talking" | "weighing" | "done";
type Guide = { recipeId: string; step: number; baseline: number };

// Web Speech API: Chrome la expone como webkitSpeechRecognition.
type Recognition = {
  lang: string;
  interimResults: boolean;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
  start(): void;
  stop(): void;
};
function makeRecognition(): Recognition | null {
  const w = window as unknown as {
    SpeechRecognition?: new () => Recognition;
    webkitSpeechRecognition?: new () => Recognition;
  };
  const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
  return Ctor ? new Ctor() : null;
}

const DEVICE = "demo";
const fmt = (g: number) => Math.round(g).toLocaleString("es-MX");

export default function Mise() {
  const [state, setState] = useState<State | null>(null);
  const [messages, setMessages] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState<"listening" | "thinking" | "talking" | null>(null);
  const [voiceOn, setVoiceOn] = useState(true);
  const [guide, setGuide] = useState<Guide | null>(null);
  const [doneFlash, setDoneFlash] = useState(false);
  const [weighing, setWeighing] = useState(false);
  const recRef = useRef<Recognition | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const lastAt = useRef<string | null>(null);
  const announced = useRef<string | null>(null);

  // Peso e inventario en vivo.
  useEffect(() => {
    let alive = true;
    let weighTimer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      try {
        const res = await fetch(`/api/state?deviceId=${DEVICE}`, { cache: "no-store" });
        if (!res.ok || !alive) return;
        const s: State = await res.json();
        setState(s);
        const at = s.reading?.at ?? null;
        if (lastAt.current && at && at !== lastAt.current) {
          setWeighing(true);
          clearTimeout(weighTimer);
          weighTimer = setTimeout(() => setWeighing(false), 2500);
        }
        lastAt.current = at;
      } catch {}
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => {
      alive = false;
      clearInterval(id);
      clearTimeout(weighTimer);
    };
  }, []);

  useEffect(() => endRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" }), [messages]);

  const speak = useCallback(
    (text: string) => {
      if (!voiceOn || !("speechSynthesis" in window)) return setBusy(null);
      const u = new SpeechSynthesisUtterance(text);
      u.lang = "es-MX";
      u.onend = () => setBusy((b) => (b === "talking" ? null : b));
      setBusy("talking");
      speechSynthesis.cancel();
      speechSynthesis.speak(u);
    },
    [voiceOn],
  );

  const send = useCallback(
    async (text: string) => {
      const content = text.trim();
      if (!content) return;
      const next: Msg[] = [...messages, { role: "user", content }];
      setMessages(next);
      setInput("");
      setBusy("thinking");
      try {
        const res = await fetch("/api/chat", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ messages: next.slice(-20), deviceId: DEVICE }),
        });
        const data = await res.json();
        const reply: string = data.text ?? data.error ?? "No te entendí.";
        setMessages([...next, { role: "assistant", content: reply }]);
        speak(reply);
      } catch {
        setMessages([...next, { role: "assistant", content: "Se cayó la conexión." }]);
        setBusy(null);
      }
    },
    [messages, speak],
  );

  const listen = () => {
    if (busy === "listening") return recRef.current?.stop();
    const rec = makeRecognition();
    if (!rec) return alert("Este navegador no tiene reconocimiento de voz. Usa Chrome.");
    rec.lang = "es-MX";
    rec.interimResults = false;
    rec.onresult = (e) => send(e.results[0][0].transcript);
    rec.onend = () => setBusy((b) => (b === "listening" ? null : b));
    rec.onerror = () => setBusy(null);
    recRef.current = rec;
    speechSynthesis.cancel();
    setBusy("listening");
    rec.start();
  };

  // ---------- modo guiado: un ingrediente a la vez contra la báscula ----------
  const grams = state?.reading?.grams ?? 0;
  const recipe = guide ? state?.recipes.find((r) => r.id === guide.recipeId) : undefined;
  const ing = recipe && guide ? recipe.ingredients[guide.step] : undefined;
  const current = guide ? Math.max(0, grams - guide.baseline) : 0;
  const target = ing?.grams ?? 0;
  const reached = !!ing && current >= target * 0.97;
  const over = !!ing && current > target * 1.05;

  const startGuide = (r: RecipeLite) => {
    setGuide({ recipeId: r.id, step: 0, baseline: grams });
    announced.current = null;
    const first = r.ingredients[0];
    speak(`${r.name}. Paso 1 de ${r.ingredients.length}: ${fmt(first.grams)} gramos de ${first.name}.`);
  };

  const nextStep = () => {
    if (!guide || !recipe) return;
    const step = guide.step + 1;
    if (step >= recipe.ingredients.length) {
      setGuide(null);
      speak(`Listo, ya pesaste todo para ${recipe.name}. Horno a ${recipe.ovenC} grados por ${recipe.ovenMin} minutos.`);
      return;
    }
    setGuide({ ...guide, step, baseline: grams });
    announced.current = null;
    const n = recipe.ingredients[step];
    speak(`Paso ${step + 1} de ${recipe.ingredients.length}: ${fmt(n.grams)} gramos de ${n.name}.`);
  };

  // Anuncia una sola vez cuando se llega a la cantidad (o cuando se pasa).
  useEffect(() => {
    if (!guide || !ing || !recipe) return;
    const key = `${guide.recipeId}:${guide.step}`;
    if (over && announced.current !== `${key}:over`) {
      announced.current = `${key}:over`;
      speak(`Llevas ${fmt(current)} gramos, te pasaste por ${fmt(current - target)}.`);
    } else if (reached && !over && announced.current !== key && announced.current !== `${key}:over`) {
      announced.current = key;
      setDoneFlash(true);
      setTimeout(() => setDoneFlash(false), 2500);
      const n = recipe.ingredients[guide.step + 1];
      speak(
        `Listo: ${fmt(current)} gramos de ${ing.name}.` +
          (n ? ` Luego va ${n.name}: ${fmt(n.grams)} gramos.` : " Era el último."),
      );
    }
  }, [reached, over, current, target, guide, ing, recipe, speak]);

  const face: Face = busy ?? (doneFlash || (guide && reached && !over) ? "done" : weighing ? "weighing" : "idle");

  return (
    <main className="mx-auto grid w-full max-w-6xl gap-6 p-5 lg:grid-cols-[1fr_340px] lg:p-8">
      <section className="flex flex-col gap-6">
        <header className="flex flex-wrap items-end justify-between gap-2">
          <Image src="/brand/logo.svg" alt="mise" width={148} height={100} priority />
          <p className="font-display text-xl font-semibold text-salvia-profunda">
            Tu báscula que se sabe la receta · con Super Intelligence
          </p>
        </header>

        {/* Báscula */}
        <div className="flex flex-col items-center gap-6 rounded-[2rem] border-2 border-azulejo bg-white p-6 sm:flex-row sm:p-8">
          <Monito face={face} />
          <div className="flex-1 text-center sm:text-left">
            {ing && recipe && guide ? (
              <>
                <div className="font-display text-sm font-bold uppercase tracking-widest text-salvia-profunda">
                  Paso {guide.step + 1} de {recipe.ingredients.length} · {recipe.name}
                </div>
                <div className="text-xl">{ing.name}</div>
                <div className="font-display text-6xl font-extrabold tabular-nums leading-tight sm:text-7xl">
                  {fmt(current)} <span className="text-4xl">/ {fmt(target)} g</span>
                </div>
                <div className="mt-2 h-4 w-full overflow-hidden rounded-full bg-azulejo">
                  <div
                    className={`h-full rounded-full transition-all ${over ? "bg-grafito" : "bg-madera"}`}
                    style={{ width: `${Math.min(100, (current / target) * 100)}%` }}
                  />
                </div>
                <div className="mt-2 font-display text-lg font-bold">
                  {over ? (
                    <span>⚠ Te pasaste por {fmt(current - target)} g</span>
                  ) : reached ? (
                    <span className="text-salvia-profunda">✓ ¡Listo!</span>
                  ) : (
                    <span className="text-salvia-profunda">Faltan {fmt(target - current)} g</span>
                  )}
                </div>
                <div className="mt-4 flex flex-wrap gap-2">
                  <button onClick={nextStep} className="rounded-full bg-salvia-profunda px-6 py-3 font-bold text-lino">
                    {guide.step + 1 === recipe.ingredients.length ? "Terminar" : "Siguiente"}
                  </button>
                  <button
                    onClick={() => setGuide({ ...guide, baseline: grams })}
                    className="rounded-full border-2 border-azulejo px-5 py-3 font-bold"
                  >
                    Tarar
                  </button>
                  <button onClick={() => setGuide(null)} className="rounded-full px-5 py-3 font-bold text-salvia-profunda">
                    Salir
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className="font-display text-sm font-bold uppercase tracking-widest text-salvia-profunda">
                  En la báscula
                </div>
                <div className="font-display text-7xl font-extrabold tabular-nums leading-tight">
                  {state?.reading ? `${fmt(grams)} g` : "— g"}
                </div>
                <div className="font-display text-lg font-bold text-salvia-profunda">{FACE_LABEL[face]}</div>
              </>
            )}
          </div>
        </div>

        {/* Conversación */}
        <div className="flex min-h-80 flex-col rounded-[2rem] border-2 border-azulejo bg-white">
          <div className="max-h-[28rem] flex-1 space-y-3 overflow-y-auto p-5">
            {messages.length === 0 && (
              <div className="space-y-2">
                <p className="font-display font-bold text-salvia-profunda">Pregúntale a Mise:</p>
                {EXAMPLES.map((ex) => (
                  <button
                    key={ex}
                    onClick={() => send(ex)}
                    className="block w-full rounded-2xl border-2 border-azulejo bg-lino px-4 py-3 text-left hover:border-salvia"
                  >
                    “{ex}”
                  </button>
                ))}
              </div>
            )}
            {messages.map((m, i) => (
              <div key={i} className={m.role === "user" ? "text-right" : ""}>
                <span
                  className={`inline-block max-w-[85%] whitespace-pre-wrap rounded-2xl px-4 py-3 text-left ${
                    m.role === "user" ? "bg-salvia-profunda text-lino" : "bg-lino"
                  }`}
                >
                  {m.content}
                </span>
              </div>
            ))}
            {busy === "thinking" && <div className="text-salvia-profunda">Mise está pensando…</div>}
            <div ref={endRef} />
          </div>
          <form
            className="flex flex-wrap items-center gap-2 border-t-2 border-azulejo p-3"
            onSubmit={(e) => {
              e.preventDefault();
              send(input);
            }}
          >
            <button
              type="button"
              onClick={listen}
              className={`rounded-full px-6 py-3 font-display text-lg font-bold text-lino ${
                busy === "listening" ? "bg-madera-oscura" : "bg-salvia-profunda"
              }`}
            >
              {busy === "listening" ? "● Escuchando…" : "🎙 Hablar"}
            </button>
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="o escribe tu pregunta"
              className="min-w-40 flex-1 rounded-full border-2 border-azulejo bg-lino px-4 py-3 outline-none placeholder:text-salvia-profunda focus:border-salvia"
            />
            <label className="flex items-center gap-2 px-2">
              <input type="checkbox" checked={voiceOn} onChange={(e) => setVoiceOn(e.target.checked)} />
              Voz
            </label>
          </form>
        </div>
      </section>

      <aside className="space-y-6">
        <div className="rounded-[2rem] border-2 border-azulejo bg-white p-5">
          <h2 className="mb-3 font-display text-xl font-bold text-salvia-profunda">Recetas</h2>
          <ul className="space-y-2">
            {state?.recipes.map((r) => (
              <li key={r.id} className="flex items-center justify-between gap-2 rounded-2xl bg-lino px-3 py-2">
                <div>
                  <div className="font-semibold leading-tight">{r.name}</div>
                  <div className="text-base">
                    {r.ovenC} °C · {r.ovenMin} min
                  </div>
                </div>
                <button
                  onClick={() => startGuide(r)}
                  className="shrink-0 rounded-full bg-madera px-4 py-2 font-bold text-grafito"
                >
                  Pesar
                </button>
              </li>
            ))}
          </ul>
        </div>
        <div className="rounded-[2rem] border-2 border-azulejo bg-white p-5">
          <h2 className="mb-3 font-display text-xl font-bold text-salvia-profunda">Inventario</h2>
          <ul className="space-y-1">
            {state?.ingredients.map((i) => {
              const low = i.stockG < i.minG;
              return (
                <li key={i.id} className="flex justify-between gap-2">
                  <span className={low ? "font-bold" : ""}>
                    {i.name}
                    {low && <span className="ml-2 rounded-full bg-madera px-2 text-sm">⚠ bajo</span>}
                  </span>
                  <span className="tabular-nums">{fmt(i.stockG)} g</span>
                </li>
              );
            })}
          </ul>
        </div>
        {state?.mode === "memory" && <p className="text-base">Modo demo: datos de ejemplo en memoria.</p>}
      </aside>
    </main>
  );
}

const FACE_LABEL: Record<Face, string> = {
  idle: "Lista para pesar",
  listening: "Te escucho…",
  thinking: "Pensando…",
  talking: "Hablando…",
  weighing: "Pesando…",
  done: "✓ ¡Listo!",
};

const EXAMPLES = [
  "Tengo pedido de 30 galletas y 20 brownies, ¿cuánto preparo?",
  "¿A qué temperatura van los cupcakes?",
  "Registra lo que está en la báscula como harina que acaba de llegar",
  "¿Qué me conviene ofrecer esta semana? Escríbeme el mensaje de WhatsApp",
];

/** El isotipo de la marca, con los ojitos según el estado. */
function Monito({ face }: { face: Face }) {
  const ink = "#2C3330";
  const lino = "#F7F5F0";
  const dy = face === "weighing" ? 45 : face === "thinking" ? -35 : 0;
  const dx = face === "thinking" ? 30 : 0;
  const ry = face === "listening" ? 72 : 62;

  return (
    <svg
      viewBox="150 150 700 710"
      className={`h-44 w-44 shrink-0 ${face === "talking" ? "monito-talking" : ""}`}
      role="img"
      aria-label={`Mise: ${FACE_LABEL[face]}`}
    >
      <rect x="250" y="170" width="500" height="70" rx="35" fill="#C9A77C" />
      <rect x="470" y="235" width="60" height="50" fill="#C9A77C" />
      <rect x="170" y="280" width="660" height="560" rx="150" fill="#8FAA9C" />
      <rect x="260" y="370" width="480" height="300" rx="90" fill={lino} />
      {face === "done" ? (
        <g fill="none" stroke={ink} strokeWidth="30" strokeLinecap="round">
          <path d="M360 545 Q410 470 460 545" />
          <path d="M540 545 Q590 470 640 545" />
        </g>
      ) : (
        <g className={face === "idle" ? "eye-blink" : ""}>
          <ellipse cx={410 + dx} cy={520 + dy} rx="42" ry={ry} fill={ink} />
          <ellipse cx={590 + dx} cy={520 + dy} rx="42" ry={ry} fill={ink} />
          <circle cx={424 + dx} cy={494 + dy} r="13" fill={lino} />
          <circle cx={604 + dx} cy={494 + dy} r="13" fill={lino} />
        </g>
      )}
    </svg>
  );
}
