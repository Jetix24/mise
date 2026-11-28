import { z } from "zod";
import { getStore } from "@/lib/store";

const Reading = z.object({
  deviceId: z.string().min(1).max(64).default("demo"),
  grams: z.number().finite().min(-100).max(50_000),
});

/**
 * La báscula (ESP32) manda aquí cada peso nuevo.
 * Si DEVICE_TOKEN está definido, exige el header `x-device-token`.
 */
export async function POST(req: Request) {
  const token = process.env.DEVICE_TOKEN;
  if (token && req.headers.get("x-device-token") !== token) {
    return Response.json({ error: "Token de dispositivo inválido" }, { status: 401 });
  }
  const parsed = Reading.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return Response.json({ error: "Body inválido", issues: parsed.error.issues }, { status: 400 });
  }
  const { deviceId, grams } = parsed.data;
  const reading = await getStore().addReading(deviceId, Math.round(grams * 10) / 10);
  return Response.json(reading, { status: 201 });
}

/** Último peso: GET /api/scale?deviceId=demo */
export async function GET(req: Request) {
  const deviceId = new URL(req.url).searchParams.get("deviceId") ?? "demo";
  const reading = await getStore().latestReading(deviceId);
  return Response.json(reading ?? { deviceId, grams: null, at: null });
}
