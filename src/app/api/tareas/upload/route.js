import crypto from "node:crypto";
import { uploadFile } from "@/lib/tareas/store";
import { denyIfNoSession } from "@/lib/tareas/auth";

export const dynamic = "force-dynamic";
const PREFIX = "froit-tareas";
const MAX = 4 * 1024 * 1024;

/** Sube una imagen pegada en la descripción de una tarea a Cloudflare R2 y devuelve su URL pública. */
export async function POST(req) {
  const denied = await denyIfNoSession(req);
  if (denied) return denied;
  try {
    const file = (await req.formData()).get("file");
    if (!file || !String(file.type).startsWith("image/")) return Response.json({ error: "Archivo inválido" }, { status: 400 });
    if (file.size > MAX) return Response.json({ error: "La imagen supera 4 MB" }, { status: 413 });
    const ext = file.type.split("/")[1]?.replace(/[^a-z0-9]/gi, "") || "png";
    const key = `${PREFIX}/${new Date().toISOString().slice(0, 7)}/${crypto.randomUUID()}.${ext}`;
    const url = await uploadFile(key, await file.arrayBuffer(), file.type);
    return Response.json({ url });
  } catch (e) {
    return Response.json({ error: e.message }, { status: 500 });
  }
}
