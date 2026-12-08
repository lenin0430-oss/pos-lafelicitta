// Control del arriendo del local: se paga una cuota diaria fija desde una fecha de inicio.
// Los pagos son gastos con categoria = 'arriendo' (por transferencia: afecto_caja = false).
// Cálculo puro (sin base de datos) para poder probarlo.

export const ARRIENDO = {
  cuotaDiaria: 30000,
  desde: "2026-12-05", // primer día que se paga (hora de Chile)
} as const;

const DIA = 86400000;

// La cuota del día D se transfiere después del cierre: vence a las 12:00 (Chile) del día D+1.
export const HORAS_GRACIA = 12;

// Fecha YYYY-MM-DD en hora de Chile.
export function fechaChile(d: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Santiago", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

const diasEntre = (a: string, b: string) => Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / DIA);

export type EstadoArriendo = {
  cuota: number;
  desde: string;
  hoy: string;
  dias: number;          // cuotas ya vencidas (días anteriores pasado el plazo)
  esperado: number;      // dias * cuota
  pagado: number;        // suma de pagos registrados
  pendiente: number;     // lo que falta para estar al día (incluye hoy)
  diasPendientes: number;
  alDia: boolean;
  ultimoPago: string | null;
};

// Último día cuya cuota ya venció, expresado como "límite": vencen los días D con D < limite.
export function limiteVencimiento(ahora: Date = new Date()): string {
  return fechaChile(new Date(ahora.getTime() - HORAS_GRACIA * 3600000));
}

export function calcularArriendo(pagos: { monto: number; fecha: string }[], hoy: string, limite: string, cfg = ARRIENDO): EstadoArriendo {
  const dias = limite <= cfg.desde ? 0 : diasEntre(cfg.desde, limite);
  const esperado = dias * cfg.cuotaDiaria;
  const pagado = pagos.reduce((s, p) => s + (Number(p.monto) || 0), 0);
  const pendiente = Math.max(0, esperado - pagado);
  const ultimo = pagos.map(p => p.fecha).sort().at(-1) ?? null;
  return {
    cuota: cfg.cuotaDiaria, desde: cfg.desde, hoy, dias, esperado, pagado, pendiente,
    diasPendientes: Math.ceil(pendiente / cfg.cuotaDiaria),
    alDia: pendiente === 0, ultimoPago: ultimo,
  };
}
