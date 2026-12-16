-- INSEGURA: reabre los datos a cualquiera con la llave pública. Solo si el negocio no puede operar, y volver a cerrar después.
begin;
grant all on public.ventas, public.gastos, public.aperturas_caja, public.cierres_caja, public.propinas, public.recetas,
  public.stock_compras, public.stock_insumos, public.stock_movimientos to anon, authenticated;
create policy allow_all on public.ventas for all using (true) with check (true);
create policy allow_all on public.gastos for all using (true) with check (true);
create policy allow_all on public.aperturas_caja for all using (true) with check (true);
create policy allow_all on public.cierres_caja for all using (true) with check (true);
create policy propinas_insert on public.propinas for insert with check (true);
create policy propinas_publica_select on public.propinas for select using (true);
create policy allow_all_recetas on public.recetas for all using (true) with check (true);
create policy "allow all stock_compras" on public.stock_compras for all using (true) with check (true);
create policy "allow all stock_insumos" on public.stock_insumos for all using (true) with check (true);
create policy "allow all stock_movimientos" on public.stock_movimientos for all using (true) with check (true);
grant insert, update, delete, truncate on public.productos, public.categorias, public.empresas to anon;
grant execute on function public.verificar_login_admin(text, text), public.verificar_pin_garzon(text) to anon, authenticated;
commit;
