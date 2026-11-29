"use client";

import Image from "next/image";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ChatEntry, ChatSource, Ingredient, Recipe, Unit } from "@/lib/types";
import { ScaleConnect } from "./components/ScaleConnect";
import { Sidebar } from "./components/Sidebar";
import { recordUntilSilence, unlockAudio } from "./voice-client";

type Msg = { role: "user" | "assistant"; content: string; source?: ChatSource };
type State = {
  mode: "supabase" | "memory";
  reading: { grams: number; at: string } | null;
  ingredients: Ingredient[];
  recipes: Recipe[];
  /** Conversación guardada (web + báscula). persisted=false: falta la tabla y el chat vive solo en esta pestaña. */
  chat?: { persisted: boolean; messages: ChatEntry[] };
};
type Face = "idle" | "listening" | "thinking" | "talking" | "weighing" | "done";
type Guide = { recipeId: string; step: number; baseline: number };

// Web Speech API: Chrome la expone como webkitSpeechRecognition.
type Recognition = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error: string }) => void) | null;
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
const fmt = (n: number) => (Math.round(n * 10) / 10).toLocaleString("es-MX");
const UNIT_WORD: Record<Unit, string> = { g: "gramos", ml: "mililitros", pza: "piezas" };
const say = (qty: number, unit: Unit, name: string) => `${fmt(qty)} ${UNIT_WORD[unit]} de ${name}`;

export default function Mise() {
  const [state, setState] = useState<State | null>(null);
  // Chat local: lo que se usa si la conversación no se guarda en el servidor.
  const [messages, setMessages] = useState<Msg[]>([]);
  // Con historial en el servidor: la pregunta que se acaba de mandar desde la web, hasta que llega guardada.
  const [pending, setPending] = useState<Msg | null>(null);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState<"listening" | "thinking" | "talking" | null>(null);
  const [voiceOn, setVoiceOn] = useState(true);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [guide, setGuide] = useState<Guide | null>(null);
  const [doneFlash, setDoneFlash] = useState(false);
  const [weighing, setWeighing] = useState(false);
  const recRef = useRef<Recognition | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const lastAt = useRef<string | null>(null);
  const announced = useRef<string | null>(null);
  const weighTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // Voz del servidor (Groq + ElevenLabs) si hay llaves; si no, la del navegador.
  const [voiceCfg, setVoiceCfg] = useState({ stt: false, tts: false });
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const stopRecording = useRef<(() => void) | null>(null);

  useEffect(() => {
    fetch("/api/voice/config")
      .then((r) => r.json())
      .then(setVoiceCfg)
      .catch(() => {});
  }, []);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch(`/api/state?deviceId=${DEVICE}`, { cache: "no-store" });
      if (!res.ok) return;
      const s: State = await res.json();
      setState(s);
      const at = s.reading?.at ?? null;
      if (lastAt.current && at && at !== lastAt.current) {
        setWeighing(true);
        clearTimeout(weighTimer.current);
        weighTimer.current = setTimeout(() => setWeighing(false), 2500);
      }
      lastAt.current = at;
    } catch {}
  }, []);

  // Peso, recetas e inventario en vivo.
  useEffect(() => {
    // Primera carga + sondeo cada segundo; setState ocurre al resolver el fetch.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    refresh();
    const id = setInterval(refresh, 1000);
    return () => clearInterval(id);
  }, [refresh]);

  // Con llaves: en Chromium scrollIntoView regresa una Promise, y si el efecto
  // la regresa React truena al limpiarlo ("destroy is not a function").
  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [messages, state?.chat?.messages.length, pending]);

  // Lo que se pinta: lo guardado en el servidor (incluye lo que se le dijo a la báscula),
  // o el chat local si la tabla chat_messages todavía no existe.
  const persisted = state?.chat?.persisted ?? false;
  const saved = state?.chat?.messages;
  const shown: Msg[] = useMemo(
    () => (persisted ? [...(saved ?? []), ...(pending ? [pending] : [])] : messages),
    [persisted, saved, pending, messages],
  );

  const speakBrowser = useCallback((text: string) => {
    if (!("speechSynthesis" in window)) return setBusy(null);
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "es-MX";
    u.onend = () => setBusy((b) => (b === "talking" ? null : b));
    setBusy("talking");
    speechSynthesis.cancel();
    speechSynthesis.speak(u);
  }, []);

  const speak = useCallback(
    async (text: string) => {
      if (!voiceOn) return setBusy(null);
      if (!voiceCfg.tts) return speakBrowser(text);
      setBusy("talking");
      try {
        const res = await fetch("/api/speak", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ text }),
        });
        if (!res.ok) throw new Error("tts");
        const url = URL.createObjectURL(await res.blob());
        const audio = (audioRef.current ??= new Audio());
        audio.pause();
        audio.src = url;
        audio.onended = () => {
          URL.revokeObjectURL(url);
          setBusy((b) => (b === "talking" ? null : b));
        };
        await audio.play();
      } catch {
        speakBrowser(text);
      }
    },
    [voiceOn, voiceCfg.tts, speakBrowser],
  );

  const send = useCallback(
    async (text: string) => {
      const content = text.trim();
      if (!content) return;
      // El contexto para la SI es lo que se ve en pantalla, incluida la plática con la báscula.
      const history: Msg[] = shown.map(({ role, content }) => ({ role, content }));
      const question: Msg = { role: "user", content, source: "web" };
      const next: Msg[] = [...history, question];
      if (persisted) setPending(question);
      else setMessages(next);
      setInput("");
      setVoiceError(null);
      setBusy("thinking");
      try {
        const res = await fetch("/api/chat", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            messages: next.slice(-20).map(({ role, content }) => ({ role, content })),
            deviceId: DEVICE,
            source: "web",
          }),
        });
        const data = await res.json();
        const reply: string = data.text ?? data.error ?? "No te entendí.";
        if (persisted) {
          await refresh(); // ya trae la pregunta y la respuesta guardadas
          setPending(null);
        } else {
          setMessages([...next, { role: "assistant", content: reply }]);
        }
        speak(reply);
        if (!persisted) refresh();
      } catch {
        setPending(null);
        setMessages([...next, { role: "assistant", content: "Se cayó la conexión." }]);
        setBusy(null);
      }
    },
    [shown, persisted, speak, refresh],
  );

  const listen = async () => {
    if (busy === "listening") {
      stopRecording.current?.();
      return recRef.current?.stop();
    }
    setVoiceError(null);
    // Desbloquea el audio con este clic (Safari no deja reproducir sin gesto).
    unlockAudio((audioRef.current ??= new Audio()));
    if ("speechSynthesis" in window) speechSynthesis.cancel();

    if (voiceCfg.stt) {
      // Mismo flujo que el ESP32: grabar → Whisper (Groq) → Claude → voz.
      setBusy("listening");
      const { done, stop } = recordUntilSilence();
      stopRecording.current = stop;
      try {
        const blob = await done;
        stopRecording.current = null;
        setBusy("thinking");
        setInput("Transcribiendo…");
        const form = new FormData();
        form.append("audio", blob);
        const res = await fetch("/api/transcribe", { method: "POST", body: form });
        const data = await res.json();
        setInput("");
        if (!res.ok) throw new Error(data.error);
        if (!data.text) {
          setBusy(null);
          return setVoiceError("No te escuché. Pícale a Hablar y di tu pregunta en voz alta.");
        }
        send(data.text);
      } catch (err) {
        stopRecording.current = null;
        setBusy(null);
        setInput("");
        const name = err instanceof DOMException ? err.name : "";
        setVoiceError(
          name === "NotAllowedError"
            ? VOICE_ERRORS["not-allowed"]
            : name === "NotFoundError"
              ? VOICE_ERRORS["audio-capture"]
              : "No pude transcribir el audio. Intenta otra vez o escribe tu pregunta.",
        );
      }
      return;
    }

    const rec = makeRecognition();
    if (!rec) return setVoiceError(VOICE_ERRORS.unsupported);
    // Escucha continua: muestra en vivo lo que entiende y manda la pregunta
    // tras 1.5 s de silencio (Safari corta muy pronto en modo no continuo).
    let text = "";
    let failed = false;
    let silence: ReturnType<typeof setTimeout> | undefined;
    const maxTimer = setTimeout(() => rec.stop(), 15000);
    rec.lang = "es-MX";
    rec.continuous = true;
    rec.interimResults = true;
    rec.onresult = (e) => {
      text = Array.from(e.results, (r) => r[0].transcript).join(" ").replace(/\s+/g, " ").trim();
      setInput(text);
      clearTimeout(silence);
      silence = setTimeout(() => rec.stop(), 1500);
    };
    rec.onerror = (e) => {
      if (e.error === "no-speech" || e.error === "aborted") return; // lo resuelve onend
      failed = true;
      setVoiceError(VOICE_ERRORS[e.error] ?? `Falló el micrófono (${e.error}). Escribe tu pregunta.`);
    };
    rec.onend = () => {
      clearTimeout(silence);
      clearTimeout(maxTimer);
      setBusy((b) => (b === "listening" ? null : b));
      if (text) send(text);
      else if (!failed) setVoiceError(VOICE_ERRORS["no-speech"]);
    };
    recRef.current = rec;
    speechSynthesis.cancel();
    setBusy("listening");
    try {
      rec.start();
    } catch {
      setBusy(null);
      setVoiceError(VOICE_ERRORS.unsupported);
    }
  };

  // ---------- modo guiado: un ingrediente a la vez contra la báscula ----------
  const grams = state?.reading?.grams ?? 0;
  const recipe = guide ? state?.recipes.find((r) => r.id === guide.recipeId) : undefined;
  const ing = recipe && guide ? recipe.ingredients[guide.step] : undefined;
  const counted = ing?.unit === "pza"; // las piezas se cuentan, no se pesan
  const current = guide ? Math.max(0, grams - guide.baseline) : 0;
  const target = ing?.quantity ?? 0;
  const reached = !!ing && !counted && current >= target * 0.97;
  const over = !!ing && !counted && current > target * 1.05;

  const announceStep = (r: Recipe, step: number) => {
    const n = r.ingredients[step];
    return `Paso ${step + 1} de ${r.ingredients.length}: ${say(n.quantity, n.unit, n.name)}.`;
  };

  const startGuide = (r: Recipe) => {
    if (!r.ingredients.length) return;
    setGuide({ recipeId: r.id, step: 0, baseline: grams });
    announced.current = null;
    speak(`${r.name}. ${announceStep(r, 0)}`);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const nextStep = () => {
    if (!guide || !recipe) return;
    const step = guide.step + 1;
    if (step >= recipe.ingredients.length) {
      setGuide(null);
      speak(
        `Listo, ya está todo para ${recipe.name}.` +
          (recipe.ovenTempC ? ` Horno a ${recipe.ovenTempC} grados por ${recipe.ovenMinutes ?? "los"} minutos.` : ""),
      );
      return;
    }
    setGuide({ ...guide, step, baseline: grams });
    announced.current = null;
    speak(announceStep(recipe, step));
  };

  // Anuncia una sola vez cuando se llega a la cantidad (o cuando se pasa).
  useEffect(() => {
    if (!guide || !ing || !recipe || counted) return;
    const key = `${guide.recipeId}:${guide.step}`;
    if (over && announced.current !== `${key}:over`) {
      announced.current = `${key}:over`;
      speak(`Llevas ${fmt(current)} ${UNIT_WORD[ing.unit]}, te pasaste por ${fmt(current - target)}.`);
    } else if (reached && !over && announced.current !== key && announced.current !== `${key}:over`) {
      announced.current = key;
       
      setDoneFlash(true);
      setTimeout(() => setDoneFlash(false), 2500);
      const n = recipe.ingredients[guide.step + 1];
      speak(
        `Listo: ${say(current, ing.unit, ing.name)}.` +
          (n ? ` Luego va ${n.name}: ${fmt(n.quantity)} ${UNIT_WORD[n.unit]}.` : " Era el último."),
      );
    }
  }, [reached, over, counted, current, target, guide, ing, recipe, speak]);

  const face: Face = busy ?? (doneFlash || (guide && reached && !over) ? "done" : weighing ? "weighing" : "idle");

  return (
    <main className="mx-auto grid w-full max-w-6xl gap-6 p-5 lg:grid-cols-[1fr_360px] lg:p-8">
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
                {counted ? (
                  <>
                    <div className="font-display text-7xl font-extrabold leading-tight">
                      {fmt(target)} <span className="text-4xl">pza</span>
                    </div>
                    <div className="font-display text-lg font-bold text-salvia-profunda">
                      Se cuenta, no se pesa. Agrégalo y dale Siguiente.
                    </div>
                  </>
                ) : (
                  <>
                    <div className="font-display text-6xl font-extrabold tabular-nums leading-tight sm:text-7xl">
                      {fmt(current)}{" "}
                      <span className="text-4xl">
                        / {fmt(target)} {ing.unit}
                      </span>
                    </div>
                    <div className="mt-2 h-4 w-full overflow-hidden rounded-full bg-azulejo">
                      <div
                        className={`h-full rounded-full transition-all ${over ? "bg-grafito" : "bg-madera"}`}
                        style={{ width: `${Math.min(100, (current / target) * 100)}%` }}
                      />
                    </div>
                    <div className="mt-2 font-display text-lg font-bold">
                      {over ? (
                        <span>⚠ Te pasaste por {fmt(current - target)} {ing.unit}</span>
                      ) : reached ? (
                        <span className="text-salvia-profunda">✓ ¡Listo!</span>
                      ) : (
                        <span className="text-salvia-profunda">
                          Faltan {fmt(target - current)} {ing.unit}
                        </span>
                      )}
                    </div>
                  </>
                )}
                <div className="mt-4 flex flex-wrap justify-center gap-2 sm:justify-start">
                  <button onClick={nextStep} className="rounded-full bg-salvia-profunda px-6 py-3 font-bold text-lino">
                    {guide.step + 1 === recipe.ingredients.length ? "Terminar" : "Siguiente"}
                  </button>
                  {!counted && (
                    <button
                      onClick={() => setGuide({ ...guide, baseline: grams })}
                      className="rounded-full border-2 border-azulejo px-5 py-3 font-bold"
                    >
                      Tarar
                    </button>
                  )}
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

        <ScaleConnect lastAt={state?.reading?.at ?? null} deviceId={DEVICE} />

        {/* Conversación */}
        <div className="flex min-h-80 flex-col rounded-[2rem] border-2 border-azulejo bg-white">
          <div className="max-h-[28rem] flex-1 space-y-3 overflow-y-auto p-5">
            {shown.length === 0 && (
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
            {shown.map((m, i) => (
              <div key={i} className={m.role === "user" ? "text-right" : ""}>
                {m.source === "bascula" && m.role === "user" && (
                  <div className="mb-1 text-sm font-bold text-salvia-profunda">🎙 dicho a la báscula</div>
                )}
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
            {voiceError && (
              <div role="alert" className="rounded-2xl bg-madera px-4 py-3 font-bold">
                ⚠ {voiceError}
              </div>
            )}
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

      <div className="space-y-3">
        <Sidebar
          recipes={state?.recipes ?? []}
          ingredients={state?.ingredients ?? []}
          deviceId={DEVICE}
          onWeigh={startGuide}
          onChanged={refresh}
        />
        {state?.mode === "memory" && (
          <p className="px-2 text-base">Modo demo: datos de ejemplo en memoria, se reinician al redeploy.</p>
        )}
      </div>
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

const VOICE_ERRORS: Record<string, string> = {
  unsupported: "Este navegador no reconoce voz. Abre Mise en Google Chrome o Safari, o escribe tu pregunta.",
  network:
    "El reconocimiento de voz de este navegador no funciona (pasa en Arc, Brave, Dia y otros). Abre Mise en Google Chrome o Safari.",
  "not-allowed": "Mise no tiene permiso del micrófono. Dale permiso en el candado de la barra de direcciones.",
  "service-not-allowed": "Este navegador bloquea el reconocimiento de voz. Abre Mise en Google Chrome o Safari.",
  "audio-capture": "No encuentro micrófono. Revisa que esté conectado.",
  "no-speech":
    "No te escuché. En Safari activa el Dictado (Ajustes del Sistema → Teclado → Dictado) y da permiso al micrófono; si sigue igual, usa Google Chrome.",
  aborted: "Se canceló la escucha. Inténtalo otra vez.",
  "language-not-supported": "Este navegador no reconoce español. Abre Mise en Google Chrome.",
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
