-- 16 · (APLICADA 16/12/2026) Cierra el acceso público a usuarios (PIN, roles). El POS usa solo la llave de servidor.
-- Reversión de emergencia (INSEGURA): alter table public.usuarios disable row level security; grant all on public.usuarios to anon, authenticated;
alter table public.usuarios enable row level security;
revoke all on table public.usuarios from public, anon, authenticated;
grant select (id, nombre, email, rol, empresa_id, activo) on public.usuarios to authenticated;
