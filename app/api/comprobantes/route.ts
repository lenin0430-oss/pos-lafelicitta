import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/mp";
import { sesionDelServidor } from "@/lib/restaurante";
import { MAX_BYTES, buscarComprobantes, comprobantesDeGastos, enlaceComprobante, soloGestor, subirComprobante } from "@/lib/comprobantesServidor";

const H = { "Cache-Control": "no-store" };
const json = (r: { status: number; body: Record<string, unknown> }) => NextResponse.json(r.body, { status: r.status, headers: H });

// GET ?gastos=id1,id2 → comprobantes de esos gastos
// GET ?q=texto        → búsqueda (n.º de operación, nota o descripción del gasto), todas las fechas
// GET ?ver=id         → enlace firmado (2 min) para ver o descargar
// Administrador o encargado.
export async function GET(req: Request) {
  const s = sesionDelServidor(req);
  const neg = soloGestor(s);
  if (neg) return json(neg);
  const u = new URL(req.url);
  const db = supabaseAdmin();
  const ver = u.searchParams.get("ver");
  if (ver) return json(await enlaceComprobante(db, s!, ver));
  const q = u.searchParams.get("q");
  if (q !== null) return json(await buscarComprobantes(db, s!, q));
  return json(await comprobantesDeGastos(db, s!, (u.searchParams.get("gastos") ?? "").split(",")));
}

// POST multipart/form-data { archivo, gasto_id, numero_operacion?, monto?, fecha_pago?, nota? } — administrador o encargado.
export async function POST(req: Request) {
  const s = sesionDelServidor(req);
  const neg = soloGestor(s);
  if (neg) return json(neg);
  const sf = req.headers.get("sec-fetch-site");
  if (sf && !["same-origin", "same-site", "none"].includes(sf)) return json({ status: 403, body: { ok: false, error: "Origen no permitido" } });
  if (!(req.headers.get("content-type") ?? "").toLowerCase().startsWith("multipart/form-data")) return json({ status: 415, body: { ok: false, error: "Se requiere multipart/form-data" } });
  const largo = Number(req.headers.get("content-length") ?? 0);
  if (largo > MAX_BYTES + 64 * 1024) return json({ status: 413, body: { ok: false, error: "El archivo supera 5 MB" } });
  const form = await req.formData().catch(() => null);
  if (!form) return json({ status: 400, body: { ok: false, error: "Solicitud inválida" } });
  const f = form.get("archivo");
  const archivo = f && typeof f !== "string" ? { bytes: new Uint8Array(await f.arrayBuffer()), nombre: f.name ?? "" } : null;
  const datos: Record<string, unknown> = {};
  for (const k of ["gasto_id", "numero_operacion", "monto", "fecha_pago", "nota"]) datos[k] = form.get(k) ?? "";
  return json(await subirComprobante(supabaseAdmin(), s!, datos, archivo));
}
