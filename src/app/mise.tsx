"use client";

import { useCallback, useEffect, useRef, useState } from "react";

type Msg = { role: "user" | "assistant"; content: string };
type Ingredient = { id: string; name: string; stockG: number; minG: number };
type State = {
  mode: "supabase" | "memory";
  reading: { grams: number; at: string } | null;
  ingredients: Ingredient[];
  recipes: { id: string; name: string; ovenC: number; ovenMin: number }[];
};
type Face = "idle" | "listening" | "thinking" | "talking";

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
  const w = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
  const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
  return Ctor ? new Ctor() : null;
}

const DEVICE = "demo";

export default function Mise() {
  const [state, setState] = useState<State | null>(null);
  const [messages, setMessages] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [face, setFace] = useState<Face>("idle");
  const [voiceOn, setVoiceOn] = useState(true);
  const recRef = useRef<Recognition | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  // Peso e inventario en vivo.
  useEffect(() => {
    let alive = true;
    const tick = async () => {
      try {
        const res = await fetch(`/api/state?deviceId=${DEVICE}`, { cache: "no-store" });
        if (res.ok && alive) setState(await res.json());
      } catch {}
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, []);

  useEffect(() => endRef.current?.scrollIntoView({ behavior: "smooth" }), [messages]);

  const speak = useCallback(
    (text: string) => {
      if (!voiceOn || !("speechSynthesis" in window)) return setFace("idle");
      const u = new SpeechSynthesisUtterance(text);
      u.lang = "es-MX";
      u.onend = () => setFace("idle");
      setFace("talking");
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
      setFace("thinking");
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
        setFace("idle");
      }
    },
    [messages, speak],
  );

  const listen = () => {
    if (face === "listening") return recRef.current?.stop();
    const rec = makeRecognition();
    if (!rec) return alert("Este navegador no tiene reconocimiento de voz. Usa Chrome.");
    rec.lang = "es-MX";
    rec.interimResults = false;
    rec.onresult = (e) => send(e.results[0][0].transcript);
    rec.onend = () => setFace((f) => (f === "listening" ? "idle" : f));
    rec.onerror = () => setFace("idle");
    recRef.current = rec;
    speechSynthesis.cancel();
    setFace("listening");
    rec.start();
  };

  const grams = state?.reading?.grams;

  return (
    <main className="mx-auto grid w-full max-w-6xl gap-6 p-6 lg:grid-cols-[1fr_360px]">
      <section className="flex flex-col gap-6">
        <header className="flex items-baseline justify-between">
          <h1 className="text-3xl font-semibold tracking-tight">Mise</h1>
          <span className="text-sm text-stone-500">báscula asistente con Super Intelligence</span>
        </header>

        <div className="flex items-center gap-8 rounded-3xl bg-stone-900 p-8 text-stone-50">
          <Eyes face={face} />
          <div>
            <div className="text-sm uppercase tracking-widest text-stone-400">En la báscula</div>
            <div className="text-6xl font-semibold tabular-nums">
              {grams == null ? "—" : `${grams.toLocaleString("es-MX")} g`}
            </div>
            <div className="mt-1 text-sm text-stone-400">{FACE_LABEL[face]}</div>
          </div>
        </div>

        <div className="flex min-h-80 flex-col rounded-3xl border border-stone-200 bg-white">
          <div className="flex-1 space-y-3 overflow-y-auto p-5">
            {messages.length === 0 && (
              <div className="space-y-2 text-stone-500">
                <p>Prueba con:</p>
                {EXAMPLES.map((ex) => (
                  <button key={ex} onClick={() => send(ex)} className="block text-left text-stone-700 underline-offset-4 hover:underline">
                    “{ex}”
                  </button>
                ))}
              </div>
            )}
            {messages.map((m, i) => (
              <div key={i} className={m.role === "user" ? "text-right" : ""}>
                <span
                  className={`inline-block max-w-[85%] whitespace-pre-wrap rounded-2xl px-4 py-2 ${
                    m.role === "user" ? "bg-amber-100" : "bg-stone-100"
                  }`}
                >
                  {m.content}
                </span>
              </div>
            ))}
            <div ref={endRef} />
          </div>
          <form
            className="flex gap-2 border-t border-stone-200 p-3"
            onSubmit={(e) => {
              e.preventDefault();
              send(input);
            }}
          >
            <button
              type="button"
              onClick={listen}
              className={`rounded-full px-5 py-3 font-medium text-white ${face === "listening" ? "bg-red-600" : "bg-stone-900"}`}
            >
              {face === "listening" ? "Escuchando…" : "Hablar"}
            </button>
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="o escribe tu pregunta"
              className="flex-1 rounded-full border border-stone-300 px-4"
            />
            <label className="flex items-center gap-1 text-sm text-stone-500">
              <input type="checkbox" checked={voiceOn} onChange={(e) => setVoiceOn(e.target.checked)} />
              voz
            </label>
          </form>
        </div>
      </section>

      <aside className="space-y-4">
        <div className="rounded-3xl border border-stone-200 bg-white p-5">
          <h2 className="mb-3 font-semibold">Inventario</h2>
          <ul className="space-y-1 text-sm">
            {state?.ingredients.map((i) => (
              <li key={i.id} className="flex justify-between">
                <span className={i.stockG < i.minG ? "text-red-600" : ""}>{i.name}</span>
                <span className="tabular-nums">{i.stockG.toLocaleString("es-MX")} g</span>
              </li>
            ))}
          </ul>
        </div>
        <div className="rounded-3xl border border-stone-200 bg-white p-5">
          <h2 className="mb-3 font-semibold">Recetas</h2>
          <ul className="space-y-1 text-sm">
            {state?.recipes.map((r) => (
              <li key={r.id} className="flex justify-between">
                <span>{r.name}</span>
                <span className="text-stone-500">
                  {r.ovenC} °C · {r.ovenMin} min
                </span>
              </li>
            ))}
          </ul>
        </div>
        {state?.mode === "memory" && (
          <p className="text-xs text-stone-500">Modo demo: datos en memoria (sin Supabase).</p>
        )}
      </aside>
    </main>
  );
}

const FACE_LABEL: Record<Face, string> = {
  idle: "Lista",
  listening: "Te escucho…",
  thinking: "Pensando…",
  talking: "Hablando…",
};

const EXAMPLES = [
  "Tengo pedido de 30 galletas y 20 brownies, ¿cuánto preparo?",
  "¿A qué temperatura van los cupcakes?",
  "Registra lo que está en la báscula como harina que acaba de llegar",
  "¿Qué me conviene ofrecer esta semana? Escríbeme el mensaje de WhatsApp",
];

function Eyes({ face }: { face: Face }) {
  const h = face === "thinking" ? "h-6" : face === "listening" ? "h-20" : "h-16";
  const eye = `w-12 ${h} rounded-full bg-amber-300 transition-all duration-200 ${face === "idle" ? "animate-blink" : ""} ${
    face === "talking" ? "animate-pulse" : ""
  }`;
  return (
    <div className="flex h-28 w-40 shrink-0 items-center justify-center gap-5 rounded-[2rem] bg-stone-800">
      <div className={eye} />
      <div className={eye} />
    </div>
  );
}
