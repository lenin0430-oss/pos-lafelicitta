// Roles del POS. Único lugar donde se define qué es cada uno.
//   admin     : dueño. Todo (usuarios, precios, reportes, préstamos, Mercado Pago, borrar ventas y gastos).
//   encargado : lleva el local en el día a día: caja, cocina, turnos completos (abrir, contar, cerrar), gastos de cualquier monto,
//               comprobantes, devoluciones y descuentos de consumo. NO borra, NO cambia precios ni medios de pago, NO ve reportes ni usuarios.
//   garzon    : caja y cocina; el cierre lo confirma un gestor y los gastos grandes piden PIN.
export type Rol = "admin" | "encargado" | "garzon";
export const esGestor = (rol: unknown): boolean => rol === "admin" || rol === "encargado";
// Rol guardado en la base → rol de la sesión. Cualquier valor desconocido queda con el permiso mínimo.
export const rolDeSesion = (rol: unknown): Rol => (rol === "admin" || rol === "encargado" ? rol : "garzon");
