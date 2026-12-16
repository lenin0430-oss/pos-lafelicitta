import test from "node:test";
import assert from "node:assert/strict";
import { tipoPorFirma, validarDatosComprobante, soloGestor, subirComprobante } from "../lib/comprobantesServidor.ts";

const G = "0a183093-70f7-4c7e-8883-2f3056df5ec8";

test("tipo de archivo por sus bytes, no por el nombre", () => {
  assert.equal(tipoPorFirma(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])), "image/jpeg");
  assert.equal(tipoPorFirma(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), "image/png");
  assert.equal(tipoPorFirma(new TextEncoder().encode("%PDF-1.7 ...")), "application/pdf");
  assert.equal(tipoPorFirma(new TextEncoder().encode("<html><script>")), null);
});

test("datos del comprobante", () => {
  const r = validarDatosComprobante({ gasto_id: G, numero_operacion: "#194042702952", monto: "30000", fecha_pago: "2026-12-08" });
  assert.equal(r.ok, true);
  assert.equal(r.valor.numero_operacion, "194042702952");
  assert.equal(r.valor.monto, 30000);
  assert.equal(validarDatosComprobante({ gasto_id: "x" }).ok, false);
  assert.equal(validarDatosComprobante({ gasto_id: G, numero_operacion: "1; drop" }).ok, false);
  assert.equal(validarDatosComprobante({ gasto_id: G, monto: "-5" }).ok, false);
  assert.equal(validarDatosComprobante({ gasto_id: G, fecha_pago: "08/12/2026" }).ok, false);
});

test("solo el administrador", () => {
  assert.equal(soloGestor(null).status, 401);
  assert.equal(soloGestor({ rol: "garzon", empresa_id: "e", nombre: "Caja" }).status, 403);
  assert.equal(soloGestor({ rol: "admin", empresa_id: "e", nombre: "Admin" }), null);
});

test("rechaza archivos que no son imagen ni PDF, sin tocar la base", async () => {
  let tocado = false;
  const db = { from: () => { tocado = true; return {}; }, storage: { from: () => { tocado = true; return {}; } } };
  const r = await subirComprobante(db, { rol: "admin", empresa_id: "e", nombre: "Admin" }, { gasto_id: G }, { bytes: new TextEncoder().encode("hola"), nombre: "x.jpg" });
  assert.equal(r.status, 415);
  assert.equal(tocado, false);
});
