import test from "node:test";
import assert from "node:assert/strict";
import { esGestor, rolDeSesion } from "../lib/roles.ts";
import { planificar } from "../lib/datosAutorizados.ts";
import { gastoRequiereAprobacion } from "../lib/reglasNegocio.ts";
import { soloGestor } from "../lib/comprobantesServidor.ts";
import { accionTurno, historialTurnos, vistaTurno } from "../lib/turnosServidor.ts";
import { accionPrestamo } from "../lib/prestamosServidor.ts";
import { accionUsuario, listarUsuarios, validarPin } from "../lib/usuariosServidor.ts";

const E = "382de687-99e1-4303-bbac-783561f663f0", ID = "0a183093-70f7-4c7e-8883-2f3056df5ec8";
const enc = { rol: "encargado", empresa_id: E, nombre: "Encargada" }, caja = { ...enc, rol: "garzon" }, adm = { ...enc, rol: "admin" };

// Base falsa: aplica filtros eq/in de verdad.
function crearDb(filas) {
  const escritos = [];
  return { escritos, filas, rpc: async (fn) => ({ data: fn.startsWith("turno") ? { ok: true } : null, error: null }), from: (t) => {
    const f = []; let op = "select", val;
    const run = () => {
      const base = t === "usuarios" ? filas : [];
      const r = base.filter((x) => f.every((g) => g(x)));
      if (op === "insert") { escritos.push([t, "insert", val]); if (t === "usuarios") filas.push({ id: "nuevo", ...val }); }
      if (op === "update") { escritos.push([t, "update", val]); r.forEach((x) => Object.assign(x, val)); }
      return { data: r, error: null };
    };
    const q = { select: () => q, order: () => q, limit: () => q, insert: (v) => { op = "insert"; val = v; return q; }, update: (v) => { op = "update"; val = v; return q; },
      eq: (c, v) => { f.push((x) => x[c] === v); return q; }, in: (c, v) => { f.push((x) => v.includes(x[c])); return q; },
      maybeSingle: async () => ({ data: run().data[0] ?? null, error: null }), then: (a, b) => Promise.resolve(run()).then(a, b) };
    return q;
  } };
}
const sol = (tabla, ...pasos) => ({ tabla, pasos: pasos.map(([m, ...a]) => ({ m, a })) });

test("rol de la base a rol de sesión: lo desconocido queda con el mínimo", () => {
  assert.equal(rolDeSesion("encargado"), "encargado"); assert.equal(rolDeSesion("admin"), "admin");
  for (const r of ["admin_empresa", "dueño", "", null, undefined]) assert.equal(rolDeSesion(r), "garzon");
  assert.equal(esGestor("garzon"), false);
});

test("encargada: gastos grandes sin PIN, comprobantes y cierre; la caja no", async () => {
  assert.equal(gastoRequiereAprobacion("encargado", 60000), false); assert.equal(gastoRequiereAprobacion("garzon", 60000), true);
  assert.equal(soloGestor(enc), null); assert.equal(soloGestor(caja).status, 403);
  assert.notEqual((await accionTurno(crearDb([]), enc, { accion: "cerrar", turno_id: ID })).status, 403);
  assert.equal((await accionTurno(crearDb([]), caja, { accion: "cerrar", turno_id: ID })).status, 403);
  assert.equal((await historialTurnos(crearDb([]), enc)).status, 200); assert.equal((await historialTurnos(crearDb([]), caja)).status, 403);
  assert.ok("esperado" in vistaTurno({ turno: {}, esperado: {} }, "encargado")); assert.ok(!("esperado" in vistaTurno({ turno: {}, esperado: {} }, "garzon")));
});

test("encargada cambia precios y agrega productos, pero NO borra, NO corrige pagos, NO maneja préstamos ni usuarios", async () => {
  for (const t of ["ventas", "gastos", "propinas"]) assert.equal(planificar(enc, sol(t, ["delete"], ["eq", "id", ID])).status, 403, t);
  assert.equal(planificar(enc, sol("productos", ["update", { precio: 1000 }], ["eq", "id", ID])).ok, true);
  assert.equal(planificar(enc, sol("productos", ["insert", { nombre: "Nuevo", precio: 1000 }])).ok, true);
  assert.equal(planificar(enc, sol("productos", ["delete"], ["eq", "id", ID])).status, 403);
  assert.equal(planificar(caja, sol("productos", ["update", { precio: 1000 }], ["eq", "id", ID])).status, 403);
  assert.equal(planificar(enc, sol("ventas", ["update", { metodo_pago: "Efectivo" }], ["eq", "id", ID])).status, 403);
  assert.equal(planificar(enc, sol("usuarios", ["select", "*"])).status, 403);
  assert.equal(planificar(enc, sol("ventas", ["select", "*"])).ok, true);
  assert.equal((await accionPrestamo(crearDb([]), enc, { accion: "crear" })).status, 403);
  for (const s of [enc, caja]) { assert.equal((await listarUsuarios(crearDb([]), s)).status, 403); assert.equal((await accionUsuario(crearDb([]), s, { accion: "crear", nombre: "Otra", rol: "encargado", pin: "7391" })).status, 403); }
});

test("usuarios: el PIN no se devuelve, no se repite y debe ser razonable", async () => {
  const db = crearDb([{ id: ID, empresa_id: E, nombre: "Adriana", rol: "encargado", activo: true, pin: null }, { id: "x", empresa_id: "otra", nombre: "Z", rol: "garzon", activo: true, pin: "7391" }]);
  const l = await listarUsuarios(db, adm);
  assert.deepEqual(l.body.usuarios, [{ id: ID, nombre: "Adriana", rol: "encargado", activo: true, tiene_pin: false }]);
  assert.equal((await accionUsuario(db, adm, { accion: "pin", id: ID, pin: "7391" })).status, 409);
  assert.equal((await accionUsuario(db, adm, { accion: "pin", id: ID, pin: "8264" })).status, 200);
  assert.equal(db.filas[0].pin, "8264");
  assert.ok(!JSON.stringify((await listarUsuarios(db, adm)).body).includes("8264"));
  assert.ok(!JSON.stringify(db.escritos.filter((e) => e[0] === "eventos_seguridad")).includes("8264"));
  for (const p of ["0000", "1234", "12", "12345", "abcd", 8264]) assert.ok(validarPin(p), String(p));
  assert.equal((await accionUsuario(db, adm, { accion: "crear", nombre: "Nueva", rol: "admin", pin: "8265" })).status, 400);
  assert.equal((await accionUsuario(db, adm, { accion: "crear", nombre: "adriana", rol: "garzon", pin: "8265" })).status, 409);
});

test("usuarios: no se tocan administradores ni usuarios de otro negocio", async () => {
  const db = crearDb([{ id: ID, empresa_id: E, nombre: "Admin", rol: "admin", activo: true, pin: "9" }]);
  assert.equal((await accionUsuario(db, adm, { accion: "pin", id: ID, pin: "8264" })).status, 404);
  const db2 = crearDb([{ id: ID, empresa_id: "otra", nombre: "Z", rol: "garzon", activo: true, pin: "9" }]);
  assert.equal((await accionUsuario(db2, adm, { accion: "activar", id: ID, activo: false })).status, 404);
  assert.equal(db2.filas[0].activo, true);
});

test("el dueño cambia su PIN solo con el actual correcto", async () => {
  const db = crearDb([{ id: ID, empresa_id: E, nombre: "Encargada", rol: "admin", activo: true, pin: "4455" }]);
  assert.equal((await accionUsuario(db, adm, { accion: "mi_pin", actual: "1111", pin: "739126" })).status, 401);
  assert.equal((await accionUsuario(db, adm, { accion: "mi_pin", actual: "4455", pin: "123456" })).status, 400);
  assert.equal((await accionUsuario(db, enc, { accion: "mi_pin", actual: "4455", pin: "739126" })).status, 403);
  assert.equal((await accionUsuario(db, adm, { accion: "mi_pin", actual: "4455", pin: "739126" })).status, 200);
  assert.equal(db.filas[0].pin, "739126");
});
