-- 17 · Nadie puede leer ni cambiar datos del negocio con la llave pública. El POS usa solo la llave de servidor (no se ve afectada).
-- Queda en solo lectura pública: productos disponibles, categorias y empresas (carta y pantalla de ingreso).
-- Reversión de emergencia (INSEGURA): 17_cerrar_escritura_publica_REVERSION.sql
begin;
drop policy if exists allow_all on public.ventas;
drop policy if exists allow_all on public.gastos;
drop policy if exists allow_all on public.aperturas_caja;
drop policy if exists allow_all on public.cierres_caja;
drop policy if exists propinas_insert on public.propinas;
drop policy if exists propinas_publica_select on public.propinas;
drop policy if exists allow_all_recetas on public.recetas;
drop policy if exists "allow all stock_compras" on public.stock_compras;
drop policy if exists "allow all stock_insumos" on public.stock_insumos;
drop policy if exists "allow all stock_movimientos" on public.stock_movimientos;
revoke all on public.ventas, public.gastos, public.aperturas_caja, public.cierres_caja, public.propinas, public.recetas,
  public.stock_compras, public.stock_insumos, public.stock_movimientos from public, anon, authenticated;
revoke insert, update, delete, truncate on public.productos, public.categorias, public.empresas from anon;
-- Ingreso: solo el servidor (que limita los intentos) puede comprobar un PIN.
revoke execute on function public.verificar_login_admin(text, text) from public, anon, authenticated;
revoke execute on function public.verificar_pin_garzon(text) from public, anon, authenticated;
grant execute on function public.verificar_login_admin(text, text) to service_role;
grant execute on function public.verificar_pin_garzon(text) to service_role;
commit;
