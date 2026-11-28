"use client";

/**
 * Graba del micrófono hasta que la persona deja de hablar (1.5 s de silencio
 * después de haber hablado), hasta `stop()` o hasta 15 s. Funciona en Chrome
 * y Safari: el audio se transcribe en el servidor con Whisper (Groq).
 */
export function recordUntilSilence(): { done: Promise<Blob>; stop: () => void } {
  let stopFn = () => {};
  const done = new Promise<Blob>(async (resolve, reject) => {
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (err) {
      return reject(err);
    }
    const mime = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"].find((t) => MediaRecorder.isTypeSupported(t));
    const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    const chunks: Blob[] = [];
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);

    // Detección de silencio con el nivel del micrófono.
    const ctx = new AudioContext();
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    ctx.createMediaStreamSource(stream).connect(analyser);
    const buf = new Float32Array(analyser.fftSize);
    let spoke = false;
    let quietSince = performance.now();
    const started = performance.now();
    const tick = setInterval(() => {
      analyser.getFloatTimeDomainData(buf);
      let sum = 0;
      for (const v of buf) sum += v * v;
      const rms = Math.sqrt(sum / buf.length);
      const now = performance.now();
      if (rms > 0.02) {
        spoke = true;
        quietSince = now;
      }
      if ((spoke && now - quietSince > 1500) || now - started > 15000) stop();
    }, 100);

    const stop = () => {
      clearInterval(tick);
      if (rec.state !== "inactive") rec.stop();
    };
    stopFn = stop;

    rec.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      ctx.close();
      resolve(new Blob(chunks, { type: rec.mimeType || "audio/webm" }));
    };
    rec.start(250);
  });
  return { done, stop: () => stopFn() };
}

/** Safari solo deja reproducir audio si se inició con un clic: esto "desbloquea" el elemento. */
export function unlockAudio(audio: HTMLAudioElement) {
  audio.src = "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=";
  audio.play().catch(() => {});
}
