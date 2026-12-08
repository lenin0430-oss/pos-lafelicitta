import test from "node:test";
import assert from "node:assert/strict";
import { calcularArriendo, fechaChile, limiteVencimiento } from "../lib/arriendo.ts";

const cfg = { cuotaDiaria: 30000, desde: "2026-12-05" };
const p = (...d) => d.map(x => ({ monto: 30000, fecha: x }));

test("primer día: nada vencido aún", () => {
  const e = calcularArriendo([], "2026-12-05", "2026-12-05", cfg);
  assert.equal(e.dias, 0); assert.equal(e.alDia, true);
});
test("08/12 10:57: pagadas 05,06,07 -> al día", () => {
  const lim = limiteVencimiento(new Date("2026-12-08T13:57:00Z"));
  assert.equal(lim, "2026-12-07");
  const e = calcularArriendo(p("2026-12-06", "2026-12-06", "2026-12-08"), "2026-12-08", lim, cfg);
  assert.equal(e.alDia, true);
});
test("09/12 a las 13:00 sin pagar la del 08 -> atrasado 1 día", () => {
  const lim = limiteVencimiento(new Date("2026-12-09T16:00:00Z"));
  const e = calcularArriendo(p("2026-12-06", "2026-12-06", "2026-12-08"), "2026-12-09", lim, cfg);
  assert.equal(e.dias, 4); assert.equal(e.pendiente, 30000); assert.equal(e.diasPendientes, 1);
});
test("09/12 a las 01:00 (cierre de madrugada) aún no marca atraso", () => {
  const lim = limiteVencimiento(new Date("2026-12-09T04:00:00Z"));
  const e = calcularArriendo(p("2026-12-06", "2026-12-06", "2026-12-08"), "2026-12-09", lim, cfg);
  assert.equal(e.alDia, true);
});
test("fecha Chile: 02:00 UTC es el día anterior", () => {
  assert.equal(fechaChile(new Date("2026-12-08T02:00:00Z")), "2026-12-07");
});
