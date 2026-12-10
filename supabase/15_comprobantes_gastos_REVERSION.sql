-- Reversión de 15. PIERDE los registros de comprobantes. Los archivos del bucket hay que borrarlos antes
-- desde el panel de Storage (Supabase no permite borrar un bucket con archivos).
begin;
drop table if exists public.comprobantes_gasto;
delete from storage.buckets where id = 'comprobantes';
commit;
