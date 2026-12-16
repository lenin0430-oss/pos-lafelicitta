import { randomUUID } from "crypto";
import { esGestor, type Rol } from "./roles";

// Comprobantes de pago adjuntos a gastos (migración 15). Admin o encargado: subir, listar, buscar y ver.
// Los archivos viven en el bucket PRIVADO "comprobantes"; se muestran con enlaces firmados de corta duración.
// Adjuntar NO modifica el gasto (sirve también para turnos cerrados).

type Db = { from: (t: string) => any; storage: { from: (b: string) => any } };
type Ses = { rol: Rol; empresa_id: string; nombre: string };
export type Resp = { status: number; body: Record<string, unknown> };

export const BUCKET = "comprobantes";
export const MAX_BYTES = 5 * 1024 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EXT: Record<string, string> = {
  "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/heic": "heic", "image/heif": "heif", "application/pdf": "pdf",
};
const SELECT = "id, gasto_id, numero_operacion, monto, fecha_pago, nota, nombre_archivo, tipo_mime, subido_por, created_at";

const no = (status: number, error: string): Resp => ({ status, body: { ok: false, error } });
export const soloGestor = (s: Ses | null): Resp | null =>
  !s ? no(401, "Sin sesión") : !esGestor(s.rol) ? no(403, "Solo el administrador o encargado puede ver o subir comprobantes") : null;

// Tipo real del archivo por sus primeros bytes (no se confía en el nombre ni en lo que diga el navegador).
export function tipoPorFirma(b: Uint8Array): string | null {
  const s = (i: number, n: number) => Array.from(b.slice(i, i + n)).map((c) => String.fromCharCode(c)).join("");
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length >= 8 && b[0] === 0x89 && s(1, 3) === "PNG") return "image/png";
  if (b.length >= 5 && s(0, 5) === "%PDF-") return "application/pdf";
  if (b.length >= 12 && s(0, 4) === "RIFF" && s(8, 4) === "WEBP") return "image/webp";
  if (b.length >= 12 && s(4, 4) === "ftyp") {
    const marca = s(8, 4);
    if (["heic", "heix", "hevc", "hevx"].includes(marca)) return "image/heic";
    if (["mif1", "msf1", "heif"].includes(marca)) return "image/heif";
  }
  return null;
}

export type DatosComprobante = { gasto_id: string; numero_operacion: string | null; monto: number | null; fecha_pago: string | null; nota: string | null };
export function validarDatosComprobante(c: Record<string, unknown>): { ok: true; valor: DatosComprobante } | { ok: false; error: string } {
  const txt = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const gasto_id = txt(c.gasto_id);
  if (!UUID.test(gasto_id)) return { ok: false, error: "Gasto inválido" };
  const op = txt(c.numero_operacion).replace(/^#/, "");
  if (op && !/^[A-Za-z0-9-]{1,40}$/.test(op)) return { ok: false, error: "Número de operación inválido (solo letras, números y guiones)" };
  const m = txt(c.monto);
  const monto = m ? Number(m) : null;
  if (monto !== null && (!Number.isInteger(monto) || monto <= 0 || monto > 100_000_000)) return { ok: false, error: "Monto inválido" };
  const f = txt(c.fecha_pago);
  if (f && (!/^\d{4}-\d{2}-\d{2}$/.test(f) || isNaN(Date.parse(f + "T00:00:00Z")))) return { ok: false, error: "Fecha inválida" };
  const nota = txt(c.nota).slice(0, 300);
  return { ok: true, valor: { gasto_id, numero_operacion: op || null, monto, fecha_pago: f || null, nota: nota || null } };
}

export async function subirComprobante(db: Db, s: Ses, datos: Record<string, unknown>, archivo: { bytes: Uint8Array; nombre: string } | null): Promise<Resp> {
  const v = validarDatosComprobante(datos);
  if (!v.ok) return no(400, v.error);
  if (!archivo || archivo.bytes.length === 0) return no(400, "Falta el archivo del comprobante");
  if (archivo.bytes.length > MAX_BYTES) return no(413, "El archivo supera 5 MB");
  const tipo = tipoPorFirma(archivo.bytes);
  if (!tipo) return no(415, "Solo se aceptan fotos (JPG, PNG, WEBP, HEIC) o PDF");

  const { data: gasto, error: eg } = await db.from("gastos").select("id").eq("id", v.valor.gasto_id).eq("empresa_id", s.empresa_id).maybeSingle();
  if (eg) return no(500, "No se pudo verificar el gasto");
  if (!gasto) return no(404, "El gasto no existe");

  const path = `${s.empresa_id}/${v.valor.gasto_id}/${randomUUID()}.${EXT[tipo]}`;
  const up = await db.storage.from(BUCKET).upload(path, archivo.bytes, { contentType: tipo, upsert: false });
  if (up.error) return no(500, "No se pudo guardar el archivo");

  const { data, error } = await db.from("comprobantes_gasto").insert({
    empresa_id: s.empresa_id, gasto_id: v.valor.gasto_id, storage_path: path, nombre_archivo: archivo.nombre.slice(0, 120) || null,
    tipo_mime: tipo, bytes: archivo.bytes.length, numero_operacion: v.valor.numero_operacion, monto: v.valor.monto,
    fecha_pago: v.valor.fecha_pago, nota: v.valor.nota, subido_por: s.nombre,
  }).select(SELECT).single();
  if (error) {
    await db.storage.from(BUCKET).remove([path]);
    return no(500, "No se pudo registrar el comprobante");
  }
  return { status: 200, body: { ok: true, comprobante: data } };
}

// Comprobantes de una lista de gastos (para marcar 📎 en la lista).
export async function comprobantesDeGastos(db: Db, s: Ses, ids: string[]): Promise<Resp> {
  const limpios = ids.filter((i) => UUID.test(i)).slice(0, 300);
  if (limpios.length === 0) return { status: 200, body: { ok: true, comprobantes: [] } };
  const { data, error } = await db.from("comprobantes_gasto").select(SELECT).eq("empresa_id", s.empresa_id).in("gasto_id", limpios).order("created_at");
  if (error) return no(500, "No se pudieron leer los comprobantes");
  return { status: 200, body: { ok: true, comprobantes: data ?? [] } };
}

// Búsqueda en todas las fechas: número de operación, nota o descripción del gasto (ej. "Renata", "194042702952").
export async function buscarComprobantes(db: Db, s: Ses, q: string): Promise<Resp> {
  const t = q.replace(/[^0-9A-Za-zÁÉÍÓÚÜÑáéíóúüñ\s#-]/g, " ").replace(/#/g, "").trim().slice(0, 60);
  if (t.length < 2) return no(400, "Escribe al menos 2 letras o números");
  const patron = `%${t}%`;
  const { data: gastos, error: e1 } = await db.from("gastos").select("id").eq("empresa_id", s.empresa_id).ilike("descripcion", patron).limit(300);
  if (e1) return no(500, "No se pudo buscar");
  const ids = (gastos ?? []).map((g: any) => g.id);
  const filtros = [`numero_operacion.ilike.${patron}`, `nota.ilike.${patron}`];
  if (ids.length) filtros.push(`gasto_id.in.(${ids.join(",")})`);
  const { data, error } = await db.from("comprobantes_gasto")
    .select(SELECT + ", gasto:gastos(descripcion, monto, categoria, created_at)")
    .eq("empresa_id", s.empresa_id).or(filtros.join(",")).order("created_at", { ascending: false }).limit(100);
  if (error) return no(500, "No se pudo buscar");
  return { status: 200, body: { ok: true, comprobantes: data ?? [] } };
}

// Enlace firmado de 2 minutos para ver/descargar un comprobante.
export async function enlaceComprobante(db: Db, s: Ses, id: string): Promise<Resp> {
  if (!UUID.test(id)) return no(400, "Comprobante inválido");
  const { data, error } = await db.from("comprobantes_gasto").select("storage_path, nombre_archivo").eq("id", id).eq("empresa_id", s.empresa_id).maybeSingle();
  if (error) return no(500, "No se pudo leer el comprobante");
  if (!data) return no(404, "El comprobante no existe");
  const f = await db.storage.from(BUCKET).createSignedUrl(data.storage_path, 120);
  if (f.error || !f.data?.signedUrl) return no(500, "No se pudo abrir el archivo");
  return { status: 200, body: { ok: true, url: f.data.signedUrl, nombre: data.nombre_archivo } };
}
