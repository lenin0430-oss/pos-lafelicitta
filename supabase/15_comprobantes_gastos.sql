-- 15 · Comprobantes de pago adjuntos a los gastos (foto o PDF de la transferencia).
-- Tabla aparte: adjuntar un comprobante NO modifica el gasto, así que también sirve para gastos de turnos cerrados.
-- Archivos en el bucket PRIVADO "comprobantes". Sin políticas para anon/authenticated: solo el servidor (service role)
-- lee y escribe, y la API exige sesión de administrador. Se ven con enlaces firmados de corta duración.
begin;

create table if not exists public.comprobantes_gasto (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null,
  gasto_id uuid references public.gastos(id) on delete set null,  -- si se borra el gasto, el comprobante se conserva como evidencia
  storage_path text not null unique,
  nombre_archivo text,
  tipo_mime text,
  bytes integer,
  numero_operacion text,
  monto integer check (monto is null or monto > 0),
  fecha_pago date,
  nota text,
  subido_por text,
  created_at timestamptz not null default now()
);
alter table public.comprobantes_gasto enable row level security;
revoke all on public.comprobantes_gasto from anon, authenticated;
create index if not exists comprobantes_gasto_gasto_idx on public.comprobantes_gasto (gasto_id);
create index if not exists comprobantes_gasto_empresa_idx on public.comprobantes_gasto (empresa_id, created_at desc);
create index if not exists comprobantes_gasto_operacion_idx on public.comprobantes_gasto (empresa_id, numero_operacion);

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('comprobantes', 'comprobantes', false, 5242880,
        array['image/jpeg','image/png','image/webp','image/heic','image/heif','application/pdf'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

commit;
