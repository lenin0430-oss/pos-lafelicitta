// Usuarios del negocio (solo el dueño). El PIN nunca se devuelve al navegador ni se registra en la bitácora.
// Aquí solo se manejan «encargado» y «garzon»: las cuentas de administrador no se crean ni se tocan desde el POS.
import { randomUUID } from "crypto";
import { POLITICAS, evento, registrarFallo, segundosBloqueado } from "./limiteLogin";
import type { Rol } from "./roles";

type Db = { from: (t: string) => any; rpc: (fn: string, args: Record<string, unknown>) => any };
type Ses = { rol: Rol; empresa_id: string; nombre: string };
export type RespU = { status: number; body: Record<string, unknown> };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ROLES = ["encargado", "garzon"];
const FACILES = new Set(["1234", "4321", "0123", "2580", "1212", "2026", "2025"]);
const no = (status: number, error: string): RespU => ({ status, body: { ok: false, error } });
const guardia = (s: Ses): RespU | null => (s.rol === "admin" ? null : no(403, "Solo el dueño maneja los usuarios"));

export function validarPin(p: unknown): string | null {
  if (typeof p !== "string" || !/^\d{4}$/.test(p)) return "El PIN debe tener 4 números";
  if (/^(\d)\1{3}$/.test(p) || FACILES.has(p)) return "Ese PIN es muy fácil de adivinar: elige otro";
  return null;
}
const limpiarNombre = (v: unknown) => (typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 60) : "");

// El ingreso por PIN no pide negocio, así que el PIN no puede repetirse entre usuarios de PIN (de ningún negocio).
async function pinOcupado(db: Db, pin: string, salvo?: string): Promise<boolean | null> {
  const { data, error } = await db.from("usuarios").select("id,rol").eq("pin", pin).limit(50);
  if (error) return null;
  return (data ?? []).some((u: any) => u.id !== salvo && u.rol !== "admin" && u.rol !== "admin_empresa");
}

export async function listarUsuarios(db: Db, s: Ses): Promise<RespU> {
  const g = guardia(s); if (g) return g;
  const { data, error } = await db.from("usuarios").select("id,nombre,rol,activo,pin").eq("empresa_id", s.empresa_id).in("rol", ROLES).order("nombre");
  if (error) return no(500, "No se pudieron leer los usuarios");
  return { status: 200, body: { ok: true, usuarios: (data ?? []).map((u: any) => ({ id: u.id, nombre: u.nombre, rol: u.rol, activo: u.activo !== false, tiene_pin: !!u.pin })) } };
}

// POST { accion: "crear", nombre, rol, pin } | { accion: "pin", id, pin } | { accion: "activar", id, activo }
//      { accion: "mi_pin", actual, pin } → el dueño cambia SU PIN demostrando el actual (límite de intentos persistente).
export async function accionUsuario(db: Db, s: Ses, b: any): Promise<RespU> {
  const g = guardia(s); if (g) return g;
  if (!b || typeof b !== "object" || Array.isArray(b)) return no(400, "Solicitud inválida");

  if (b.accion === "crear") {
    const nombre = limpiarNombre(b.nombre);
    if (nombre.length < 2) return no(400, "Escribe el nombre");
    if (!ROLES.includes(b.rol)) return no(400, "Elige el tipo de usuario");
    const mal = validarPin(b.pin); if (mal) return no(400, mal);
    const ya = await db.from("usuarios").select("id,nombre").eq("empresa_id", s.empresa_id).limit(200);
    if (ya.error) return no(500, "No se pudo verificar el nombre");
    if ((ya.data ?? []).some((u: any) => String(u.nombre ?? "").toLowerCase() === nombre.toLowerCase())) return no(409, "Ya existe un usuario con ese nombre");
    const oc = await pinOcupado(db, b.pin);
    if (oc === null) return no(500, "No se pudo verificar el PIN");
    if (oc) return no(409, "Ese PIN no está disponible: elige otro");
    // email es obligatorio en la tabla y estos usuarios entran solo con PIN: se guarda uno interno que no existe.
    const { error } = await db.from("usuarios").insert({ empresa_id: s.empresa_id, nombre, rol: b.rol, email: `pin-${randomUUID()}@usuario.invalid`, pin: b.pin, activo: true });
    if (error) return no(500, "No se pudo crear el usuario");
    await evento(db, { tipo: "usuario_crear", resultado: "ok", empresa_id: s.empresa_id, actor: s.nombre });
    return { status: 200, body: { ok: true } };
  }

  if (b.accion === "mi_pin") {
    if (typeof b.actual !== "string" || !b.actual || b.actual.length > 64) return no(400, "Escribe tu PIN actual");
    if (typeof b.pin !== "string" || !/^\d{6,8}$/.test(b.pin)) return no(400, "Tu PIN nuevo debe tener de 6 a 8 números");
    if (/^(\d)\1+$/.test(b.pin) || "01234567890".includes(b.pin) || "09876543210".includes(b.pin)) return no(400, "Ese PIN es muy fácil de adivinar: elige otro");
    if (b.pin === b.actual) return no(400, "El PIN nuevo debe ser distinto del actual");
    const clave = `mi-pin:${s.empresa_id}:${s.nombre}`;
    if (await segundosBloqueado(db, [clave])) return no(429, "Demasiados intentos. Espera unos minutos.");
    const a = await db.from("usuarios").select("id,pin,pin_hash").eq("empresa_id", s.empresa_id).eq("rol", "admin").eq("nombre", s.nombre).limit(5);
    if (a.error) return no(500, "No se pudo leer tu usuario");
    const yo = (a.data ?? []).filter((u: any) => u.pin === b.actual);
    if (yo.length !== 1) { await registrarFallo(db, [{ clave, politica: POLITICAS.pinAdminGasto }]); return no(401, "Tu PIN actual no es correcto"); }
    const g2 = await db.from("usuarios").update({ pin: b.pin, pin_hash: null }).eq("id", yo[0].id).eq("empresa_id", s.empresa_id);
    if (g2.error) return no(500, "No se pudo guardar");
    await evento(db, { tipo: "usuario_mi_pin", resultado: "ok", empresa_id: s.empresa_id, actor: s.nombre });
    return { status: 200, body: { ok: true } };
  }

  if (typeof b.id !== "string" || !UUID.test(b.id)) return no(400, "Usuario inválido");
  const u = await db.from("usuarios").select("id,pin_hash").eq("id", b.id).eq("empresa_id", s.empresa_id).in("rol", ROLES).maybeSingle();
  if (u.error) return no(500, "No se pudo leer el usuario");
  if (!u.data) return no(404, "El usuario no existe");

  let cambios: Record<string, unknown>;
  if (b.accion === "pin") {
    const mal = validarPin(b.pin); if (mal) return no(400, mal);
    const oc = await pinOcupado(db, b.pin, b.id);
    if (oc === null) return no(500, "No se pudo verificar el PIN");
    if (oc) return no(409, "Ese PIN no está disponible: elige otro");
    cambios = { pin: b.pin, pin_hash: null };  // un hash anterior dejaría vivo el PIN viejo
  } else if (b.accion === "activar") {
    if (typeof b.activo !== "boolean") return no(400, "Solicitud inválida");
    cambios = { activo: b.activo };
  } else return no(400, "Acción no válida");

  const { error } = await db.from("usuarios").update(cambios).eq("id", b.id).eq("empresa_id", s.empresa_id).in("rol", ROLES);
  if (error) return no(500, "No se pudo guardar");
  await evento(db, { tipo: b.accion === "pin" ? "usuario_pin" : b.activo ? "usuario_activar" : "usuario_desactivar", resultado: "ok", empresa_id: s.empresa_id, actor: s.nombre });
  return { status: 200, body: { ok: true } };
}
