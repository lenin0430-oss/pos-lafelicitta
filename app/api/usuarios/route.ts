import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/mp";
import { sesionDelServidor } from "@/lib/restaurante";
import { accionUsuario, listarUsuarios } from "@/lib/usuariosServidor";

const H = { "Cache-Control": "no-store" };
// Usuarios de PIN del negocio de la sesión. Solo el dueño (admin).
export async function GET(req: Request) {
  const s = sesionDelServidor(req);
  if (!s) return NextResponse.json({ ok: false, error: "Sin sesión" }, { status: 401 });
  const r = await listarUsuarios(supabaseAdmin(), s);
  return NextResponse.json(r.body, { status: r.status, headers: H });
}
export async function POST(req: Request) {
  const s = sesionDelServidor(req);
  if (!s) return NextResponse.json({ ok: false, error: "Sin sesión" }, { status: 401 });
  if (!(req.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) return NextResponse.json({ ok: false, error: "Se requiere application/json" }, { status: 415 });
  const sf = req.headers.get("sec-fetch-site");
  if (sf && !["same-origin", "same-site", "none"].includes(sf)) return NextResponse.json({ ok: false, error: "Origen no permitido" }, { status: 403 });
  const r = await accionUsuario(supabaseAdmin(), s, await req.json().catch(() => null));
  return NextResponse.json(r.body, { status: r.status, headers: H });
}
