import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/mp";
import { sesionDelServidor } from "@/lib/restaurante";
import { ARRIENDO, calcularArriendo, fechaChile, limiteVencimiento } from "@/lib/arriendo";

// GET: estado del arriendo diario (cualquier usuario con sesión: la cajera debe ver el aviso).
// Solo lectura. Los pagos se registran como gastos con categoria 'arriendo'.
export async function GET(req: Request) {
  const s = sesionDelServidor(req);
  if (!s) return NextResponse.json({ ok: false, error: "Sin sesión" }, { status: 401 });
  const { data, error } = await supabaseAdmin()
    .from("gastos")
    .select("monto, created_at")
    .eq("empresa_id", s.empresa_id)
    .eq("categoria", "arriendo")
    .gte("created_at", ARRIENDO.desde + "T03:00:00Z");
  if (error) return NextResponse.json({ ok: false, error: "No se pudo leer" }, { status: 500 });
  const pagos = (data ?? []).map((g: any) => ({ monto: Number(g.monto), fecha: fechaChile(new Date(g.created_at)) }));
  const estado = calcularArriendo(pagos, fechaChile(), limiteVencimiento());
  return NextResponse.json({ ok: true, ...estado }, { headers: { "Cache-Control": "no-store" } });
}
