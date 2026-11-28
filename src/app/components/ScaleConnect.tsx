"use client";

import { useEffect, useRef, useState } from "react";

// Web Serial (Chrome / Edge). Tipos mínimos: no vienen en el lib DOM de TS.
type SerialPortLike = {
  open(o: { baudRate: number }): Promise<void>;
  close(): Promise<void>;
  readable: ReadableStream<Uint8Array> | null;
  writable: WritableStream<Uint8Array> | null;
};
type SerialLike = { requestPort(): Promise<SerialPortLike> };

/**
 * Estado de la báscula y conexión por USB.
 * - WiFi: el ESP32 manda solo a /api/scale; aquí se ve si llegó algo hace poco.
 * - USB (plan B si falla el WiFi): Chrome lee el puerto serie, toma las líneas
 *   "W:<gramos>" del firmware y las manda a /api/scale.
 */
export function ScaleConnect({ lastAt, deviceId }: { lastAt: string | null; deviceId: string }) {
  const [now, setNow] = useState<number | null>(null); // se fija al montar (no en el prerender)
  const [usb, setUsb] = useState<"off" | "connecting" | "on">("off");
  const [msg, setMsg] = useState<string | null>(null);
  const portRef = useRef<SerialPortLike | null>(null);
  const readerRef = useRef<ReadableStreamDefaultReader<Uint8Array> | null>(null);

  useEffect(() => {
    const tickNow = () => setNow(Date.now());
    const first = setTimeout(tickNow, 0);
    const id = setInterval(tickNow, 2000);
    return () => {
      clearTimeout(first);
      clearInterval(id);
    };
  }, []);

  const ageS = lastAt && now !== null ? Math.round((now - new Date(lastAt).getTime()) / 1000) : null;
  const online = usb === "on" || (ageS !== null && ageS < 45);

  const post = (grams: number) =>
    fetch("/api/scale", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ deviceId, grams }),
    }).catch(() => {});

  const connectUsb = async () => {
    const serial = (navigator as unknown as { serial?: SerialLike }).serial;
    if (!serial) {
      setMsg("La conexión por USB solo funciona en Google Chrome. Por WiFi la báscula se conecta sola.");
      return;
    }
    setMsg(null);
    setUsb("connecting");
    try {
      const port = await serial.requestPort();
      await port.open({ baudRate: 115200 });
      portRef.current = port;
      setUsb("on");
      const reader = port.readable!.getReader();
      readerRef.current = reader;
      const decoder = new TextDecoder();
      let buffer = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          const m = line.trim().match(/^W:(-?\d+(?:\.\d+)?)$/);
          if (m) post(Number(m[1]));
        }
      }
    } catch (err) {
      const name = err instanceof DOMException ? err.name : "";
      if (name !== "NotFoundError") setMsg("No se pudo abrir la báscula por USB. Revisa el cable y que nada más use el puerto.");
    } finally {
      readerRef.current?.releaseLock();
      readerRef.current = null;
      await portRef.current?.close().catch(() => {});
      portRef.current = null;
      setUsb("off");
    }
  };

  const disconnect = () => readerRef.current?.cancel();

  const tare = async () => {
    const w = portRef.current?.writable?.getWriter();
    if (!w) return;
    await w.write(new TextEncoder().encode("t\n"));
    w.releaseLock();
  };

  return (
    <div className="flex flex-wrap items-center gap-3 rounded-[2rem] border-2 border-azulejo bg-white px-5 py-3">
      <span className="font-display text-lg font-bold">
        {online ? (
          <span className="text-salvia-profunda">● Báscula conectada{usb === "on" ? " por USB" : ""}</span>
        ) : (
          <span>○ Báscula sin señal</span>
        )}
      </span>
      {!online && ageS !== null && <span className="text-base">último peso hace {formatAge(ageS)}</span>}
      <div className="ml-auto flex gap-2">
        {usb === "on" ? (
          <>
            <button onClick={tare} className="rounded-full border-2 border-azulejo px-4 py-2 font-bold">
              Tarar
            </button>
            <button onClick={disconnect} className="rounded-full px-4 py-2 font-bold text-salvia-profunda">
              Desconectar
            </button>
          </>
        ) : (
          <button
            onClick={connectUsb}
            disabled={usb === "connecting"}
            className="rounded-full bg-madera px-5 py-2 font-bold disabled:opacity-60"
          >
            {usb === "connecting" ? "Conectando…" : "Conectar báscula por USB"}
          </button>
        )}
      </div>
      {msg && <p className="w-full font-bold">⚠ {msg}</p>}
    </div>
  );
}

function formatAge(s: number) {
  if (s < 90) return `${s} s`;
  if (s < 5400) return `${Math.round(s / 60)} min`;
  return `${Math.round(s / 3600)} h`;
}
