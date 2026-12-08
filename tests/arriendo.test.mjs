import test from "node:test";
import assert from "node:assert/strict";
import { calcularArriendo, fechaChile } from "../lib/arriendo.ts";

const cfg = { cuotaDiaria: 30000, desde: "2026-12-05" };

test("primer día sin pagos: debe 1 cuota", () => {
  const e = calcularArriendo([], "2026-12-05", cfg);
  assert.equal(e.dias, 1); assert.equal(e.pendiente, 30000); assert.equal(e.alDia, false);
});
test("dos pagos al día 8: debe 2 días", () => {
  const e = calcularArriendo([{ monto: 30000, fecha: "2026-12-05" }, { monto: 30000, fecha: "2026-12-06" }], "2026-12-08", cfg);
  assert.equal(e.dias, 4); assert.equal(e.pendiente, 60000); assert.equal(e.diasPendientes, 2);
});
test("pagos completos: al día", () => {
  const p = ["05", "06", "07", "08"].map(d => ({ monto: 30000, fecha: "2026-12-" + d }));
  const e = calcularArriendo(p, "2026-12-08", cfg);
  assert.equal(e.alDia, true); assert.equal(e.pendiente, 0); assert.equal(e.ultimoPago, "2026-12-08");
});
test("cruza fin de mes", () => {
  assert.equal(calcularArriendo([], "2027-01-01", cfg).dias, 28);
});
test("fecha Chile: 02:00 UTC es el día anterior", () => {
  assert.equal(fechaChile(new Date("2026-12-08T02:00:00Z")), "2026-12-07");
});
