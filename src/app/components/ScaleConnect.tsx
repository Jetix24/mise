"use client";

import { useEffect, useState } from "react";

/**
 * Conexión de la báscula por WiFi. El ESP32 manda solo su peso a /api/scale
 * (y un latido cada 20 s); aquí se ve si llegó algo hace poco.
 * "Conectar báscula" espera hasta 60 s a que llegue el primer peso.
 */
export function ScaleConnect({ lastAt, deviceId }: { lastAt: string | null; deviceId: string }) {
  const [now, setNow] = useState<number | null>(null); // se fija al montar (no en el prerender)
  const [searchingSince, setSearchingSince] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const tickNow = () => setNow(Date.now());
    const first = setTimeout(tickNow, 0);
    const id = setInterval(tickNow, 1000);
    return () => {
      clearTimeout(first);
      clearInterval(id);
    };
  }, []);

  const lastMs = lastAt ? new Date(lastAt).getTime() : null;
  const ageS = lastMs !== null && now !== null ? Math.round((now - lastMs) / 1000) : null;
  const online = ageS !== null && ageS < 45;

  // Mientras busca: termina al llegar un peso nuevo o a los 60 s.
  const found = searchingSince !== null && lastMs !== null && lastMs >= searchingSince - 2000;
  const timedOut = searchingSince !== null && now !== null && now - searchingSince > 60_000;
  const searching = searchingSince !== null && !found && !timedOut;

  useEffect(() => {
    if (searchingSince === null || !(found || timedOut)) return;
    const t = setTimeout(() => {
      setFailed(timedOut && !found);
      setSearchingSince(null);
    }, 0);
    return () => clearTimeout(t);
  }, [searchingSince, found, timedOut]);

  const connect = () => {
    setFailed(false);
    setSearchingSince(Date.now());
  };

  return (
    <div className="flex flex-wrap items-center gap-3 rounded-[2rem] border-2 border-azulejo bg-white px-5 py-3">
      <span className="font-display text-lg font-bold">
        {online ? (
          <span className="text-salvia-profunda">● Báscula conectada por WiFi</span>
        ) : searching ? (
          <span className="text-madera-oscura">◌ Buscando báscula…</span>
        ) : (
          <span>○ Báscula sin señal</span>
        )}
      </span>
      {online && ageS !== null && <span className="text-base">último peso hace {formatAge(ageS)}</span>}
      {!online && !searching && ageS !== null && (
        <span className="text-base">último peso hace {formatAge(ageS)}</span>
      )}

      {!online && (
        <button
          onClick={connect}
          disabled={searching}
          className="ml-auto rounded-full bg-madera px-5 py-2 font-bold disabled:opacity-60"
        >
          {searching ? "Esperando señal…" : "Conectar báscula"}
        </button>
      )}

      {searching && (
        <p className="w-full text-base">
          Prende la báscula. Se conecta sola por WiFi a esta app como dispositivo «{deviceId}». En cuanto mande el
          primer peso aparece aquí.
        </p>
      )}
      {failed && !online && (
        <p className="w-full font-bold">
          ⚠ No llegó señal. Revisa que la báscula esté prendida, que el WiFi sea de 2.4 GHz y que tenga el firmware de
          Mise con este dispositivo («{deviceId}»).
        </p>
      )}
    </div>
  );
}

function formatAge(s: number) {
  if (s < 90) return `${Math.max(0, s)} s`;
  if (s < 5400) return `${Math.round(s / 60)} min`;
  return `${Math.round(s / 3600)} h`;
}
