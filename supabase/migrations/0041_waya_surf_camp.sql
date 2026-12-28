-- ============================================================
-- 0041_waya_surf_camp.sql
-- «Waya Surf Camp»: paquetes de surf + alojamiento en Playa del Hombre todo
-- el año (petición de Víctor, 28-12-2026). No son los surfcamps con fechas
-- (surf_camps): aquí el cliente elige un pack y un alojamiento, ve el precio
-- total por persona y manda una SOLICITUD. Sin pago online: Víctor confirma.
--
--   stay_packs            packs de surf (Starter 3 días, Progress 5, Full Week 7)
--   accommodations        (de 0040) + fotos y «ofrecer en Waya Surf Camp»
--   accommodation_rooms   (de 0040) + precio por persona y noche
--   stay_requests         solicitudes que llegan desde la web
--
-- Precio por persona = pack + precio_noche × noches del pack.
-- Las solicitudes las inserta solicitud-surfcamp.php (service role), que
-- recalcula el precio desde aquí: el navegador no lo decide.
-- Repetible.
-- ============================================================

-- 1) Alojamientos: fotos, precio por noche y visibilidad ---------------------
alter table public.accommodations
  add column if not exists photos     text[] not null default '{}',
  add column if not exists stay_offer boolean not null default false;
comment on column public.accommodations.stay_offer is 'Se ofrece en la página Waya Surf Camp (packs + alojamiento)';

alter table public.accommodation_rooms
  add column if not exists price_per_night numeric(10,2);
comment on column public.accommodation_rooms.price_per_night is 'Precio por persona y noche en Waya Surf Camp (null = no se ofrece ahí)';

-- 2) Packs de surf ------------------------------------------------------------
create table if not exists public.stay_packs (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,                 -- «Starter»
  nights      int not null check (nights between 1 and 30),   -- días = noches de alojamiento
  lessons     int not null check (lessons between 0 and 60),
  includes    text,                          -- «3 clases de 2 h + material libre 3 días»
  price       numeric(10,2) not null check (price >= 0),       -- por persona
  i18n        jsonb not null default '{}'::jsonb,              -- {en:{name,includes}, de:{…}}
  active      boolean not null default true,
  sort_order  int not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- 3) Solicitudes --------------------------------------------------------------
create table if not exists public.stay_requests (
  id                 uuid primary key default gen_random_uuid(),
  created_at         timestamptz not null default now(),
  status             text not null default 'pendiente'
                       check (status in ('pendiente','confirmada','descartada')),
  pack_id            uuid references public.stay_packs(id) on delete set null,
  pack_name          text,
  nights             int,
  accommodation_id   uuid references public.accommodations(id) on delete set null,
  accommodation_name text,
  room_id            uuid references public.accommodation_rooms(id) on delete set null,
  room_name          text,
  arrival_date       date,
  people             int not null default 1 check (people between 1 and 30),
  level              text,
  full_name          text not null,
  email              text not null,
  phone              text,
  notes              text,
  lang               text,
  price_pack         numeric(10,2),
  price_stay         numeric(10,2),
  price_per_person   numeric(10,2),
  total              numeric(10,2),
  user_id            uuid references public.profiles(id) on delete set null,
  admin_notes        text,
  ip                 text
);
create index if not exists stay_requests_created_idx on public.stay_requests (created_at desc);
create index if not exists stay_requests_status_idx on public.stay_requests (status);

-- 4) RLS ----------------------------------------------------------------------
alter table public.stay_packs    enable row level security;
alter table public.stay_requests enable row level security;

drop policy if exists "Public read stay packs" on public.stay_packs;
create policy "Public read stay packs" on public.stay_packs for select using (true);
drop policy if exists "Staff manage stay packs" on public.stay_packs;
create policy "Staff manage stay packs" on public.stay_packs for all
  using (public.enc_can(array['estancias','camps'])) with check (public.enc_can(array['estancias','camps']));

-- Solicitudes: datos personales → solo staff. La web no inserta directamente.
drop policy if exists "Staff manage stay requests" on public.stay_requests;
create policy "Staff manage stay requests" on public.stay_requests for all
  using (public.enc_can(array['estancias','camps','reservas']))
  with check (public.enc_can(array['estancias','camps','reservas']));

grant select on public.stay_packs to anon;
grant all on public.stay_packs, public.stay_requests to authenticated, service_role;

-- 5) Datos iniciales (solo si no existen) -------------------------------------
insert into public.stay_packs (name, nights, lessons, includes, price, sort_order, i18n)
select * from (values
  ('Starter',   3, 3, '3 clases de 2 h + material libre 3 días', 135::numeric, 1,
   '{"en":{"includes":"3 two-hour lessons + free gear for 3 days"},"de":{"includes":"3 Kurse à 2 Std. + freies Material für 3 Tage"}}'::jsonb),
  ('Progress',  5, 5, '5 clases de 2 h + material libre 5 días', 215::numeric, 2,
   '{"en":{"includes":"5 two-hour lessons + free gear for 5 days"},"de":{"includes":"5 Kurse à 2 Std. + freies Material für 5 Tage"}}'::jsonb),
  ('Full Week', 7, 6, '6 clases de 2 h + material libre 7 días', 245::numeric, 3,
   '{"en":{"includes":"6 two-hour lessons + free gear for 7 days"},"de":{"includes":"6 Kurse à 2 Std. + freies Material für 7 Tage"}}'::jsonb)
) v(name, nights, lessons, includes, price, sort_order, i18n)
where not exists (select 1 from public.stay_packs);

do $$
declare v_acc uuid;
begin
  if exists (select 1 from public.accommodations where name = 'Casa de Marisol') then return; end if;
  insert into public.accommodations (name, kind, location, description, stay_offer, sort_order, i18n)
  values ('Casa de Marisol', 'casa', 'Playa del Hombre, Telde',
          'Casa familiar a pocos minutos de la playa. Habitaciones privadas, ambiente tranquilo y todo lo necesario para descansar entre sesión y sesión.',
          true, 1,
          '{"en":{"description":"Family home a few minutes from the beach. Private rooms, a quiet atmosphere and everything you need to rest between sessions."},"de":{"description":"Familienhaus wenige Minuten vom Strand. Privatzimmer, ruhige Atmosphäre und alles, was du zum Erholen zwischen den Sessions brauchst."}}'::jsonb)
  returning id into v_acc;
  insert into public.accommodation_rooms (accommodation_id, name, beds, room_type, price_per_night, sort_order) values
    (v_acc, 'Privada individual', 1, 'privada', 30.00, 1),
    (v_acc, 'Privada doble (2 personas)', 2, 'privada', 27.50, 2);
end $$;

notify pgrst, 'reload schema';
