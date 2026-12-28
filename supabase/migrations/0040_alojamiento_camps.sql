-- ============================================================
-- 0040_alojamiento_camps.sql
-- Alojamiento para Surf Camps (port de WavePanel, INSTALAR-8 + INSTALAR-10),
-- adaptado a Waya: schema public y UNA reserva = UNA plaza (bookings no tiene
-- num_spots), así que cada reserva ocupa una cama.
--
--   accommodations        un sitio donde se duerme (villa, casa, bungalows…)
--   accommodation_rooms   sus habitaciones, con N camas y suplemento por persona
--   camp_accommodations   qué alojamientos ofrece cada surf camp
--   room_assignments      una fila = una persona en una habitación durante un camp
--   bookings.requested_room_id  habitación que eligió el cliente en la web
--
-- Reglas que garantiza la BD:
--   · Una habitación nunca tiene más personas que camas en ninguna noche,
--     contando todos los camps cuyas fechas se solapan.
--   · Una reserva ocupa como mucho una cama.
--   · Al pagar, si pidió habitación, se le asigna sola; al cancelar se libera.
--   · El suplemento de la habitación se suma al total del camp (no a la señal).
-- También: lista de espera de surfcamps legible por el staff (panel).
--
-- calcular_importe_carrito parte de 0039 y confirmar_pago_sumup de 0036 (sus
-- versiones más recientes); solo cambia el bloque 'camp'.
-- Repetible: se puede ejecutar más de una vez.
-- ============================================================

-- 1) Tablas ------------------------------------------------------------------
create table if not exists public.accommodations (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  kind        text not null default 'casa'
                check (kind in ('villa','casa','apartamento','bungalow','camping','hostel','hotel','otro')),
  location    text,
  description text,            -- la ve el cliente al reservar
  notes       text,            -- internas (código de la puerta, contacto…)
  image_url   text,
  i18n        jsonb not null default '{}'::jsonb,   -- {en:{description}, de:{…}}
  active      boolean not null default true,
  sort_order  int not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create table if not exists public.accommodation_rooms (
  id               uuid primary key default gen_random_uuid(),
  accommodation_id uuid not null references public.accommodations(id) on delete cascade,
  name             text not null,
  beds             int not null check (beds between 1 and 200),
  room_type        text not null default 'compartida' check (room_type in ('compartida','privada')),
  price_supplement numeric(10,2) not null default 0,
  notes            text,
  active           boolean not null default true,
  sort_order       int not null default 0,
  created_at       timestamptz not null default now()
);
alter table public.accommodation_rooms add column if not exists price_supplement numeric(10,2) not null default 0;
create index if not exists accommodation_rooms_acc_idx on public.accommodation_rooms (accommodation_id);

create table if not exists public.camp_accommodations (
  camp_id          uuid not null references public.surf_camps(id) on delete cascade,
  accommodation_id uuid not null references public.accommodations(id) on delete cascade,
  created_at       timestamptz not null default now(),
  primary key (camp_id, accommodation_id)
);

create table if not exists public.room_assignments (
  id          uuid primary key default gen_random_uuid(),
  room_id     uuid not null references public.accommodation_rooms(id) on delete cascade,
  camp_id     uuid not null references public.surf_camps(id) on delete cascade,
  booking_id  uuid references public.bookings(id) on delete cascade,
  guest_name  text,
  notes       text,
  created_at  timestamptz not null default now()
);
create index if not exists room_assignments_room_idx on public.room_assignments (room_id);
create index if not exists room_assignments_camp_idx on public.room_assignments (camp_id);
create index if not exists room_assignments_booking_idx on public.room_assignments (booking_id);

alter table public.bookings
  add column if not exists requested_room_id uuid references public.accommodation_rooms(id) on delete set null;

-- 2) Capacidad: nunca más personas que camas en ninguna noche ----------------
create or replace function public.room_assignment_guard()
returns trigger language plpgsql security definer
set search_path = public as $$
declare
  v_beds int; v_start date; v_end date; v_used int; v_camp uuid;
begin
  select beds into v_beds from public.accommodation_rooms where id = new.room_id for update;
  if v_beds is null then raise exception 'La habitación no existe'; end if;

  if not exists (
    select 1 from public.accommodation_rooms r
    join public.camp_accommodations ca on ca.accommodation_id = r.accommodation_id
    where r.id = new.room_id and ca.camp_id = new.camp_id
  ) then
    raise exception 'Ese alojamiento no está asignado a este surf camp';
  end if;

  select date_start, coalesce(date_end, date_start + 1) into v_start, v_end
  from public.surf_camps where id = new.camp_id;

  select count(*) into v_used
  from public.room_assignments a
  join public.surf_camps c on c.id = a.camp_id
  where a.room_id = new.room_id and a.id <> new.id
    and c.date_start < v_end and v_start < coalesce(c.date_end, c.date_start + 1);
  if v_used >= v_beds then
    raise exception 'Habitación completa: % de % camas ocupadas esas noches', v_used, v_beds;
  end if;

  if new.booking_id is not null then
    select camp_id into v_camp from public.bookings where id = new.booking_id;
    if v_camp is distinct from new.camp_id then raise exception 'La reserva es de otro surf camp'; end if;
    if exists (select 1 from public.room_assignments where booking_id = new.booking_id and id <> new.id) then
      raise exception 'Esta reserva ya tiene cama asignada';
    end if;
  end if;
  return new;
end $$;

drop trigger if exists room_assignment_guard on public.room_assignments;
create trigger room_assignment_guard
  before insert or update of room_id, camp_id, booking_id on public.room_assignments
  for each row execute function public.room_assignment_guard();

-- 3) Reserva pagada con habitación pedida → su cama; cancelada → liberar -----
create or replace function public.booking_room_sync()
returns trigger language plpgsql security definer
set search_path = public as $$
declare v_name text;
begin
  if new.status in ('cancelled','refunded') then
    delete from public.room_assignments where booking_id = new.id;
    return new;
  end if;
  if new.status in ('deposit_paid','fully_paid') and new.requested_room_id is not null
     and not exists (select 1 from public.room_assignments where booking_id = new.id) then
    select nullif(trim(coalesce(p.full_name,'') || ' ' || coalesce(p.last_name,'')), '')
      into v_name from public.profiles p where p.id = new.user_id;
    begin
      insert into public.room_assignments (room_id, camp_id, booking_id, guest_name)
      values (new.requested_room_id, new.camp_id, new.id, coalesce(v_name, new.guest_name, 'Cliente'));
    exception when others then
      null;   -- sin sitio: queda «sin cama» en Alojamiento → Ocupación
    end;
  end if;
  return new;
end $$;

drop trigger if exists booking_room_sync on public.bookings;
create trigger booking_room_sync
  after insert or update of status, requested_room_id on public.bookings
  for each row execute function public.booking_room_sync();

revoke execute on function public.room_assignment_guard() from anon, authenticated, public;
revoke execute on function public.booking_room_sync() from anon, authenticated, public;

-- 4) Disponibilidad pública (sin datos personales) ---------------------------
drop function if exists public.camp_room_availability(uuid);
create function public.camp_room_availability(p_camp_id uuid)
returns table (
  accommodation_id uuid, accommodation_name text, accommodation_kind text,
  accommodation_location text, accommodation_description text, accommodation_image text,
  accommodation_i18n jsonb,
  room_id uuid, room_name text, room_type text, beds int, taken int, free int,
  price_supplement numeric
)
language sql stable security definer set search_path = public as $$
  with c as (
    select id, date_start, coalesce(date_end, date_start + 1) as date_end
    from public.surf_camps where id = p_camp_id
  )
  select a.id, a.name, a.kind, a.location, a.description, a.image_url, a.i18n,
         r.id, r.name, r.room_type, r.beds,
         coalesce(u.n, 0)::int,
         greatest(r.beds - coalesce(u.n, 0), 0)::int,
         r.price_supplement
  from c
  join public.camp_accommodations ca on ca.camp_id = c.id
  join public.accommodations a on a.id = ca.accommodation_id and a.active
  join public.accommodation_rooms r on r.accommodation_id = a.id and r.active
  left join lateral (
    select count(*) n
    from public.room_assignments x
    join public.surf_camps oc on oc.id = x.camp_id
    where x.room_id = r.id
      and oc.date_start < c.date_end and c.date_start < coalesce(oc.date_end, oc.date_start + 1)
  ) u on true
  order by a.sort_order, a.name, r.sort_order, r.name
$$;
grant execute on function public.camp_room_availability(uuid) to anon, authenticated;

-- 5) RLS ----------------------------------------------------------------------
-- Catálogo de lectura pública (la web ofrece la elección); quién duerme dónde, solo staff.
alter table public.accommodations      enable row level security;
alter table public.accommodation_rooms enable row level security;
alter table public.camp_accommodations enable row level security;
alter table public.room_assignments    enable row level security;

drop policy if exists "Public read accommodations" on public.accommodations;
create policy "Public read accommodations" on public.accommodations for select using (true);
drop policy if exists "Staff manage accommodations" on public.accommodations;
create policy "Staff manage accommodations" on public.accommodations for all
  using (public.enc_can(array['alojamientos','camps'])) with check (public.enc_can(array['alojamientos','camps']));

drop policy if exists "Public read rooms" on public.accommodation_rooms;
create policy "Public read rooms" on public.accommodation_rooms for select using (true);
drop policy if exists "Staff manage rooms" on public.accommodation_rooms;
create policy "Staff manage rooms" on public.accommodation_rooms for all
  using (public.enc_can(array['alojamientos','camps'])) with check (public.enc_can(array['alojamientos','camps']));

drop policy if exists "Public read camp accommodations" on public.camp_accommodations;
create policy "Public read camp accommodations" on public.camp_accommodations for select using (true);
drop policy if exists "Staff manage camp accommodations" on public.camp_accommodations;
create policy "Staff manage camp accommodations" on public.camp_accommodations for all
  using (public.enc_can(array['alojamientos','camps'])) with check (public.enc_can(array['alojamientos','camps']));

drop policy if exists "Staff manage room assignments" on public.room_assignments;
create policy "Staff manage room assignments" on public.room_assignments for all
  using (public.enc_can(array['alojamientos','camps','reservas']))
  with check (public.enc_can(array['alojamientos','camps','reservas']));

grant select on public.accommodations, public.accommodation_rooms, public.camp_accommodations to anon;
grant all on public.accommodations, public.accommodation_rooms, public.camp_accommodations, public.room_assignments
  to authenticated, service_role;

-- 6) Lista de espera de surfcamps: el panel la consulta y marca avisados -----
alter table public.surfcamp_waitlist add column if not exists notified_at timestamptz;
alter table public.surfcamp_waitlist add column if not exists notes text;
alter table public.surfcamp_waitlist enable row level security;
drop policy if exists "Staff manage surfcamp waitlist" on public.surfcamp_waitlist;
create policy "Staff manage surfcamp waitlist" on public.surfcamp_waitlist for all
  using (public.enc_can(array['lista-espera','camps'])) with check (public.enc_can(array['lista-espera','camps']));
-- La web sigue pudiendo apuntarse (insert anónimo), sin leer la lista.
drop policy if exists "Anyone joins surfcamp waitlist" on public.surfcamp_waitlist;
create policy "Anyone joins surfcamp waitlist" on public.surfcamp_waitlist for insert to anon, authenticated
  with check (true);

-- 7) Carrito y confirmación del pago: el bloque 'camp' lleva la habitación ----
create or replace function public.calcular_importe_carrito(p_items jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_item     jsonb;
  v_tipo     text;
  v_id       uuid;
  v_qty      int;
  v_precio   numeric(10,2);
  v_total    numeric(10,2) := 0;
  v_dur      text;
  v_out      jsonb := '[]'::jsonb;
  v_camp     public.surf_camps%rowtype;
  v_eq       public.rental_equipment%rowtype;
  v_ctype    text;
  v_sess     int;
  v_act      text;
  v_room     uuid;
  v_sup      numeric(10,2);
  v_free     int;
begin
  for v_item in select * from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) loop
    v_tipo := v_item->>'type';
    v_qty  := greatest(coalesce(nullif(v_item->>'quantity','')::int, 1), 1);

    if v_tipo = 'camp' then
      v_id := nullif(v_item->'metadata'->>'campId','')::uuid;
      select * into v_camp from public.surf_camps where id = v_id;
      if not found then raise exception 'Surfcamp no encontrado'; end if;
      if v_camp.status = 'closed' or v_camp.sold_out then
        raise exception 'El surfcamp "%" ya no admite reservas', v_camp.title;
      end if;
      v_precio := coalesce(v_camp.deposit, 0);
      if v_precio <= 0 then
        raise exception 'El surfcamp "%" no tiene señal configurada', v_camp.title;
      end if;
      -- Alojamiento (0040): habitación elegida al reservar. Solo vale si es de
      -- un alojamiento de ESTE camp y le queda cama esas noches. Su suplemento
      -- va al total del camp; la señal no cambia.
      v_room := nullif(v_item->'metadata'->>'roomId','')::uuid;
      v_sup  := 0;
      if v_room is not null then
        select r.free, r.price_supplement into v_free, v_sup
          from public.camp_room_availability(v_id) r where r.room_id = v_room;
        if not found then raise exception 'Esa habitación no está disponible en este surfcamp'; end if;
        if coalesce(v_free, 0) < 1 then raise exception 'Esa habitación ya está completa. Elige otra.'; end if;
        v_sup := coalesce(v_sup, 0);
      end if;
      v_out := v_out || jsonb_build_object(
        'type','camp','campId',v_id,'qty',1,
        'unit',v_precio,'subtotal',v_precio,
        'total_amount', greatest(coalesce(v_camp.price, v_precio) + v_sup, v_precio),
        'roomId', v_room,
        'name', v_camp.title);
      v_total := v_total + v_precio;

    elsif v_tipo = 'rental' then
      if not public.alquileres_activos() then
        raise exception 'Los alquileres no están disponibles en este momento';
      end if;
      v_id  := nullif(v_item->'metadata'->>'equipmentId','')::uuid;
      v_dur := nullif(v_item->'metadata'->>'duration','');
      select * into v_eq from public.rental_equipment where id = v_id;
      if not found then raise exception 'Material de alquiler no encontrado'; end if;
      if v_dur is null then raise exception 'Falta la duración del alquiler'; end if;
      v_precio := nullif(v_eq.pricing->>v_dur, '')::numeric;
      if v_precio is null or v_precio <= 0 then
        raise exception 'No hay precio para "%" con duración %', v_eq.name, v_dur;
      end if;
      v_out := v_out || jsonb_build_object(
        'type','rental','equipmentId',v_id,'qty',v_qty,'duration',v_dur,
        'unit',v_precio,'subtotal',v_precio * v_qty,
        'dateStart', nullif(v_item->'metadata'->>'dateStart',''),
        'dateEnd',   nullif(v_item->'metadata'->>'dateEnd',''),
        'size',      nullif(v_item->'metadata'->>'size',''),
        'name', v_eq.name);
      v_total := v_total + v_precio * v_qty;

    elsif v_tipo = 'pack' then
      -- Pack de clases: el precio lo fija activity_packs por (tipo, sesiones).
      v_ctype := nullif(v_item->'metadata'->>'classType','');
      v_sess  := nullif(v_item->'metadata'->>'sessions','')::int;
      if v_ctype is null or v_sess is null or v_sess < 1 then
        raise exception 'Pack de clases incompleto';
      end if;

      select p.price, a.nombre into v_precio, v_act
        from public.activity_packs p
        join public.activities a on a.id = p.activity_id
       where a.type_key = v_ctype
         and p.sessions = v_sess
         and p.public is true
       order by p.sort_order
       limit 1;

      if v_precio is null then
        raise exception 'No hay pack publicado de % con % sesiones', v_ctype, v_sess;
      end if;

      v_out := v_out || jsonb_build_object(
        'type','pack','classType',v_ctype,'sessions',v_sess,'qty',1,
        'unit',v_precio,'subtotal',v_precio,
        -- Las clases elegidas se arrastran para inscribirlas tras el cobro.
        'bookings', coalesce(v_item->'metadata'->'bookings', '[]'::jsonb),
        'name', coalesce(v_act, 'Pack de clases') || ' · ' || v_sess ||
                case when v_sess > 1 then ' sesiones' else ' sesión' end);
      v_total := v_total + v_precio;

    else
      raise exception 'Tipo de artículo no admitido: %', coalesce(v_tipo,'(vacío)');
    end if;
  end loop;

  if v_total <= 0 then raise exception 'El carrito está vacío'; end if;
  return jsonb_build_object('total', v_total, 'items', v_out);
end;
$$;

create or replace function public.confirmar_pago_sumup(p_referencia uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_row     public.pending_checkouts%rowtype;
  v_key     text;
  v_resp    extensions.http_response;
  v_json    jsonb;
  v_estado  text;
  v_item    jsonb;
  v_creadas int := 0;
begin
  select * into v_row from public.pending_checkouts where id = p_referencia;
  if not found then raise exception 'Checkout no encontrado'; end if;

  if v_row.status = 'paid' then
    return jsonb_build_object('ok', true, 'ya_procesado', true, 'importe', v_row.amount);
  end if;

  select valor into v_key from public.app_secrets where clave = 'sumup_api_key';
  if coalesce(v_key,'') = '' then raise exception 'Falta la clave de SumUp'; end if;

  select * into v_resp from extensions.http((
    'GET',
    'https://api.sumup.com/v0.1/checkouts/' || v_row.sumup_checkout_id,
    array[extensions.http_header('Authorization', 'Bearer ' || v_key)],
    NULL, NULL
  )::extensions.http_request);

  if v_resp.status <> 200 then
    raise exception 'SumUp devolvió % al consultar el checkout', v_resp.status;
  end if;

  v_json   := v_resp.content::jsonb;
  v_estado := upper(coalesce(v_json->>'status',''));
  update public.pending_checkouts set sumup_status = v_estado where id = v_row.id;

  if v_estado <> 'PAID' then
    if v_estado = 'FAILED' then
      update public.pending_checkouts set status = 'failed' where id = v_row.id;
    end if;
    return jsonb_build_object('ok', false, 'estado', v_estado);
  end if;

  for v_item in select * from jsonb_array_elements(v_row.items) loop
    if v_item->>'type' = 'camp' then
      -- requested_room_id (0040): el trigger booking_room_sync le da la cama.
      insert into public.bookings
        (user_id, camp_id, status, deposit_amount, total_amount, payment_method, requested_room_id)
      values
        (v_row.user_id, (v_item->>'campId')::uuid, 'deposit_paid',
         (v_item->>'subtotal')::numeric, (v_item->>'total_amount')::numeric, 'sumup',
         nullif(v_item->>'roomId','')::uuid);
      v_creadas := v_creadas + 1;

    elsif v_item->>'type' = 'rental' then
      insert into public.equipment_reservations
        (equipment_id, user_id, date_start, date_end, duration_key,
         quantity, status, total_amount, deposit_paid)
      values
        ((v_item->>'equipmentId')::uuid, v_row.user_id,
         coalesce((v_item->>'dateStart')::date, current_date),
         coalesce((v_item->>'dateEnd')::date, current_date),
         coalesce(v_item->>'duration','1d'),
         coalesce((v_item->>'qty')::int, 1),
         'confirmed',
         (v_item->>'subtotal')::numeric,
         (v_item->>'subtotal')::numeric);
      v_creadas := v_creadas + 1;

    elsif v_item->>'type' = 'pack' then
      perform public.crear_pack_pagado(
        v_row.user_id,
        v_item->>'classType',
        (v_item->>'sessions')::int,
        v_item->'bookings',
        (v_item->>'subtotal')::numeric);
      v_creadas := v_creadas + 1;
    end if;
  end loop;

  insert into public.payments
    (reservation_type, reference_id, amount, payment_method, channel, concept)
  values
    ('booking', v_row.id, v_row.amount, 'online', 'web',
     'Pago SumUp ' || coalesce(v_row.sumup_checkout_id,''));

  update public.pending_checkouts set status = 'paid', paid_at = now() where id = v_row.id;

  return jsonb_build_object('ok', true, 'reservas_creadas', v_creadas, 'importe', v_row.amount);
end;
$$;
revoke all on function public.confirmar_pago_sumup(uuid) from public, anon, authenticated;

notify pgrst, 'reload schema';
