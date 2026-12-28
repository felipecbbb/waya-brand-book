/* ============================================================
   Alojamiento — dónde duerme la gente de cada Surf Camp
   ------------------------------------------------------------
   Tres vistas:
     · Ocupación   — por camp: quién duerme en cada habitación, quién está
                     sin cama, asignar / mover / quitar, y qué alojamientos
                     ofrece ese camp.
     · Alojamientos — alta y edición de alojamientos y sus habitaciones.
     · Calendario  — ocupación por noches de cada habitación en un mes.
   Las reglas (capacidad por noches solapadas, una cama por reserva,
   asignación al pagar, liberar al cancelar) las garantiza la BD:
   supabase/migrations/0040_alojamiento_camps.sql. Aquí solo se pinta y se pide.
   Port de WavePanel adaptado a Waya: aquí cada reserva es UNA plaza.
   Nada de arrastrar: todo con botones y selects (se usa en iPad/móvil).
   ============================================================ */
import { supabase } from '/lib/supabase.js';
import { showToast, openModal, closeModal, formatDate } from '../modules/ui.js';
import { resizeImage, uploadAll } from '../modules/images.js';

const esc = (s) => s == null ? '' : String(s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const KIND_LABELS = {
  villa: 'Villa', casa: 'Casa', apartamento: 'Apartamento', bungalow: 'Bungalows', camping: 'Camping',
  hostel: 'Hostel', hotel: 'Hotel', otro: 'Otro',
};
const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

function isSchemaMissing(error) {
  if (!error) return false;
  if (['42P01', '42703', 'PGRST205', 'PGRST204', 'PGRST202'].includes(error.code || '')) return true;
  return /does not exist|schema cache|could not find/i.test(error.message || '');
}

// Mensajes de la BD (los raise exception del trigger) ya vienen en castellano
function dbError(err) {
  const msg = (err && (err.message || err.details)) || 'Error desconocido';
  return msg.replace(/^.*?ERROR:\s*/i, '');
}

function campRange(c) {
  if (!c?.date_start) return '';
  return `${formatDate(c.date_start)} — ${formatDate(c.date_end || c.date_start)}`;
}

function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export async function renderAlojamientos(container) {
  // Estado de la sección (se conserva al cambiar de pestaña)
  let tab = 'ocupacion';
  let camps = [];
  let accs = [];            // alojamientos con .rooms
  // Deep-link desde la ficha del camp («Ver quién duerme dónde»)
  let campId = window.__alojCampId || null;
  window.__alojCampId = null;
  let calMonth = (() => { const d = new Date(); return { y: d.getFullYear(), m: d.getMonth() }; })();

  async function loadBase() {
    const [cRes, aRes] = await Promise.all([
      supabase.from('surf_camps').select('id, title, date_start, date_end, max_spots, spots_taken, status').order('date_start'),
      supabase.from('accommodations').select('*, accommodation_rooms(*)').order('sort_order').order('name'),
    ]);
    if (cRes.error) throw cRes.error;
    if (aRes.error) throw aRes.error;
    camps = cRes.data || [];
    accs = (aRes.data || []).map(a => ({
      ...a,
      rooms: (a.accommodation_rooms || []).slice().sort((x, y) => (x.sort_order - y.sort_order) || x.name.localeCompare(y.name)),
    }));
    if (!campId || !camps.some(c => c.id === campId)) {
      const t = todayStr();
      const next = camps.find(c => (c.date_end || c.date_start) >= t);
      campId = (next || camps[camps.length - 1] || {}).id || null;
    }
  }

  function shell(inner) {
    container.innerHTML = `
      <div class="al-tabs" role="tablist">
        <button class="al-tab ${tab === 'ocupacion' ? 'active' : ''}" data-tab="ocupacion">Ocupación</button>
        <button class="al-tab ${tab === 'alojamientos' ? 'active' : ''}" data-tab="alojamientos">Alojamientos</button>
        <button class="al-tab ${tab === 'calendario' ? 'active' : ''}" data-tab="calendario">Calendario</button>
      </div>
      <div id="al-body">${inner}</div>`;
    container.querySelectorAll('.al-tab').forEach(b => b.addEventListener('click', () => {
      tab = b.dataset.tab; render(false);
    }));
  }

  async function render(reload = true) {
    if (reload) {
      container.innerHTML = '<div class="admin-loading">Cargando alojamiento…</div>';
      try { await loadBase(); } catch (err) {
        container.innerHTML = isSchemaMissing(err)
          ? `<div class="admin-empty"><p><strong>Falta instalar el módulo de alojamiento.</strong><br>Ejecuta <code>supabase/migrations/0040_alojamiento_camps.sql</code> en el SQL Editor de Supabase y recarga.</p></div>`
          : `<div class="admin-empty"><p>Error al cargar: ${esc(dbError(err))}</p></div>`;
        return;
      }
    }
    if (tab === 'alojamientos') return paintCatalog();
    if (tab === 'calendario') return paintCalendar();
    return paintOccupancy();
  }

  /* ================= OCUPACIÓN ================= */
  async function paintOccupancy() {
    if (!camps.length) { shell('<div class="admin-empty"><p>No hay surf camps todavía. Crea uno en <a href="#camps">Surf Camps</a>.</p></div>'); return; }
    const camp = camps.find(c => c.id === campId);
    shell('<div class="admin-loading">Cargando ocupación…</div>');

    const [linkRes, availRes, asgRes, bkRes] = await Promise.all([
      supabase.from('camp_accommodations').select('accommodation_id').eq('camp_id', campId),
      supabase.rpc('camp_room_availability', { p_camp_id: campId }),
      supabase.from('room_assignments').select('*').eq('camp_id', campId).order('created_at'),
      supabase.from('bookings').select('id, user_id, guest_name, guest_phone, status, requested_room_id')
        .eq('camp_id', campId).in('status', ['deposit_paid', 'fully_paid']),
    ]);
    const firstErr = linkRes.error || availRes.error || asgRes.error || bkRes.error;
    if (firstErr) { document.getElementById('al-body').innerHTML = `<div class="admin-empty"><p>Error: ${esc(dbError(firstErr))}</p></div>`; return; }

    const linked = new Set((linkRes.data || []).map(r => r.accommodation_id));
    const avail = {}; (availRes.data || []).forEach(r => { avail[r.room_id] = r; });
    const asg = asgRes.data || [];
    const bookings = bkRes.data || [];

    // Nombres de los clientes con cuenta (sin join: profiles va aparte, como en api.js)
    const uids = [...new Set(bookings.map(b => b.user_id).filter(Boolean))];
    const profiles = {};
    if (uids.length) {
      const { data } = await supabase.from('profiles').select('id, full_name, last_name, phone').in('id', uids);
      (data || []).forEach(p => { profiles[p.id] = p; });
    }
    const bookingName = (b) => {
      const p = profiles[b.user_id];
      const n = p ? `${p.full_name || ''} ${p.last_name || ''}`.trim() : '';
      return n || b.guest_name || 'Cliente';
    };

    // Plazas sin cama: en Waya cada reserva es una plaza → una cama
    const usedByBooking = {};
    asg.forEach(a => { if (a.booking_id) usedByBooking[a.booking_id] = (usedByBooking[a.booking_id] || 0) + 1; });
    const unassigned = bookings
      .map(b => ({ b, missing: Math.max(1 - (usedByBooking[b.id] || 0), 0) }))
      .filter(x => x.missing > 0);

    const roomById = {};
    accs.forEach(a => a.rooms.forEach(r => { roomById[r.id] = { ...r, acc: a }; }));
    const linkedAccs = accs.filter(a => linked.has(a.id));
    const freeRooms = linkedAccs.flatMap(a => a.rooms.filter(r => r.active && (avail[r.id]?.free || 0) > 0).map(r => ({ r, a })));

    const sold = bookings.length;
    const withBed = asg.filter(a => a.booking_id).length;
    const totalFree = linkedAccs.reduce((s, a) => s + a.rooms.reduce((t, r) => t + (avail[r.id]?.free || 0), 0), 0);
    const missingTotal = unassigned.reduce((s, x) => s + x.missing, 0);

    const roomOptions = (excludeRoom) => freeRooms
      .filter(x => x.r.id !== excludeRoom)
      .map(x => `<option value="${x.r.id}">${esc(x.a.name)} · ${esc(x.r.name)} (${avail[x.r.id].free} libre${avail[x.r.id].free === 1 ? '' : 's'})</option>`).join('');

    const body = `
      <div class="al-bar">
        <label class="al-camp-pick">
          <span>Surf Camp</span>
          <select id="al-camp" class="act-form-input">
            ${camps.map(c => `<option value="${c.id}" ${c.id === campId ? 'selected' : ''}>${esc(c.title)} · ${esc(campRange(c))}</option>`).join('')}
          </select>
        </label>
        <div class="al-stats">
          <div class="al-stat"><strong>${sold}</strong>plazas vendidas</div>
          <div class="al-stat"><strong>${withBed}</strong>con cama</div>
          <div class="al-stat ${missingTotal ? 'warn' : ''}"><strong>${missingTotal}</strong>sin asignar</div>
          <div class="al-stat"><strong>${totalFree}</strong>camas libres</div>
        </div>
      </div>

      <div class="al-card">
        <div class="al-card-head">
          <h3>Alojamientos de este camp</h3>
          <span class="al-muted">Marca dónde puede dormir la gente de ${esc(camp?.title || 'este camp')}. Solo estos se ofrecen al reservar.</span>
        </div>
        ${accs.length ? `<div class="al-links">
          ${accs.map(a => `<label class="al-link ${linked.has(a.id) ? 'on' : ''}">
            <input type="checkbox" class="al-link-cb" value="${a.id}" ${linked.has(a.id) ? 'checked' : ''}>
            <span>${esc(a.name)}</span><small>${esc(KIND_LABELS[a.kind] || a.kind)} · ${a.rooms.reduce((s, r) => s + r.beds, 0)} camas</small>
          </label>`).join('')}
        </div>` : `<p class="al-muted">Aún no hay alojamientos. Créalos en la pestaña <a href="#" class="al-go-cat">Alojamientos</a>.</p>`}
      </div>

      ${unassigned.length ? `
      <div class="al-card al-unassigned">
        <div class="al-card-head"><h3>Sin cama asignada</h3><span class="al-muted">Reservas pagadas a las que les falta habitación.</span></div>
        <ul class="al-people">
          ${unassigned.map(({ b, missing }) => {
            const want = b.requested_room_id && roomById[b.requested_room_id];
            return `<li class="al-person">
              <div class="al-person-main">
                <strong>${esc(bookingName(b))}</strong>
                <span class="al-muted">Sin cama${want ? ` · pidió <em>${esc(want.acc.name)} · ${esc(want.name)}</em> (estaba llena)` : ''}</span>
              </div>
              ${freeRooms.length
                ? `<select class="act-form-input al-assign" data-booking="${b.id}" data-name="${esc(bookingName(b))}" data-missing="${missing}">
                     <option value="">Asignar a…</option>${roomOptions(null)}
                   </select>`
                : `<span class="al-muted">No quedan camas libres</span>`}
            </li>`;
          }).join('')}
        </ul>
      </div>` : ''}

      ${linkedAccs.length ? linkedAccs.map(a => `
        <div class="al-card">
          <div class="al-card-head">
            <h3>${esc(a.name)}</h3>
            <span class="al-muted">${esc(KIND_LABELS[a.kind] || a.kind)}${a.location ? ' · ' + esc(a.location) : ''}</span>
          </div>
          <div class="al-rooms">
            ${a.rooms.filter(r => r.active).map(r => {
              const here = asg.filter(x => x.room_id === r.id);
              const av = avail[r.id] || { taken: here.length, free: Math.max(r.beds - here.length, 0) };
              const otherCamps = av.taken - here.length;   // camas que ocupa otro camp en fechas solapadas
              const pct = Math.min(100, Math.round((av.taken / r.beds) * 100));
              return `<div class="al-room ${av.free === 0 ? 'full' : ''}">
                <div class="al-room-head">
                  <div><strong>${esc(r.name)}</strong><span class="al-muted">${r.room_type === 'privada' ? 'Privada' : 'Compartida'}${supLabel(r.price_supplement) ? ' · ' + supLabel(r.price_supplement) : ''}</span></div>
                  <span class="al-count">${av.taken}/${r.beds}</span>
                </div>
                <div class="al-meter"><span style="width:${pct}%"></span></div>
                <ul class="al-beds">
                  ${here.map(x => `<li class="al-bed">
                    <span class="al-bed-name">${esc(x.guest_name || 'Sin nombre')}${x.booking_id ? '' : ' <small class="al-tag">sin reserva</small>'}</span>
                    <span class="al-bed-actions">
                      ${freeRooms.some(fr => fr.r.id !== r.id) ? `<select class="al-move" data-id="${x.id}" title="Mover a otra habitación"><option value="">Mover…</option>${roomOptions(r.id)}</select>` : ''}
                      <button class="al-remove" data-id="${x.id}" title="Quitar de esta habitación">Quitar</button>
                    </span>
                  </li>`).join('')}
                  ${otherCamps > 0 ? `<li class="al-bed other"><span class="al-muted">${otherCamps} cama${otherCamps === 1 ? '' : 's'} ocupada${otherCamps === 1 ? '' : 's'} por otro camp en esas fechas</span></li>` : ''}
                  ${Array.from({ length: av.free }).map(() => `<li class="al-bed empty"><span>Cama libre</span></li>`).join('')}
                </ul>
                ${av.free > 0 ? `<button class="al-add-guest" data-room="${r.id}">+ Persona sin reserva</button>` : ''}
              </div>`;
            }).join('') || '<p class="al-muted">Este alojamiento no tiene habitaciones activas.</p>'}
          </div>
        </div>`).join('') : (accs.length ? '<div class="admin-empty"><p>Marca arriba qué alojamientos ofrece este camp.</p></div>' : '')}
    `;
    document.getElementById('al-body').innerHTML = body;
    const root = document.getElementById('al-body');

    root.querySelector('#al-camp')?.addEventListener('change', (e) => { campId = e.target.value; paintOccupancy(); });
    root.querySelector('.al-go-cat')?.addEventListener('click', (e) => { e.preventDefault(); tab = 'alojamientos'; render(false); });

    root.querySelectorAll('.al-link-cb').forEach(cb => cb.addEventListener('change', async () => {
      cb.disabled = true;
      const accId = cb.value;
      const res = cb.checked
        ? await supabase.from('camp_accommodations').insert({ camp_id: campId, accommodation_id: accId })
        : await supabase.from('camp_accommodations').delete().eq('camp_id', campId).eq('accommodation_id', accId);
      if (res.error) { showToast('Error: ' + dbError(res.error), 'error'); cb.checked = !cb.checked; cb.disabled = false; return; }
      if (!cb.checked && asg.some(x => roomById[x.room_id]?.acc.id === accId)) {
        showToast('Ojo: quedan personas asignadas en ese alojamiento. Muévelas o quítalas.', 'error');
      }
      paintOccupancy();
    }));

    // Asignar la cama de una reserva a una habitación
    root.querySelectorAll('.al-assign').forEach(sel => sel.addEventListener('change', async () => {
      const roomId = sel.value; if (!roomId) return;
      sel.disabled = true;
      const { error } = await supabase.from('room_assignments').insert({
        room_id: roomId, camp_id: campId, booking_id: sel.dataset.booking, guest_name: sel.dataset.name,
      });
      if (error) { showToast(dbError(error), 'error'); sel.disabled = false; sel.value = ''; return; }
      showToast('Asignado', 'success');
      paintOccupancy();
    }));

    root.querySelectorAll('.al-move').forEach(sel => sel.addEventListener('change', async () => {
      if (!sel.value) return;
      sel.disabled = true;
      const { error } = await supabase.from('room_assignments').update({ room_id: sel.value }).eq('id', sel.dataset.id);
      if (error) { showToast(dbError(error), 'error'); sel.disabled = false; sel.value = ''; return; }
      showToast('Movido', 'success');
      paintOccupancy();
    }));

    root.querySelectorAll('.al-remove').forEach(btn => btn.addEventListener('click', async () => {
      btn.disabled = true;
      const { error } = await supabase.from('room_assignments').delete().eq('id', btn.dataset.id);
      if (error) { showToast(dbError(error), 'error'); btn.disabled = false; return; }
      showToast('Quitado de la habitación', 'success');
      paintOccupancy();
    }));

    root.querySelectorAll('.al-add-guest').forEach(btn => btn.addEventListener('click', () => {
      const room = roomById[btn.dataset.room];
      openModal('Persona sin reserva', `
        <div class="trip-form">
          <p style="font-size:.85rem;color:var(--color-muted);margin:0">Monitores, staff o alguien que aún no tiene reserva. Ocupa una cama de <strong>${esc(room.acc.name)} · ${esc(room.name)}</strong> durante el camp.</p>
          <label>Nombre</label><input type="text" id="al-guest-name" placeholder="Ej.: Monitor — Lucas" />
          <label>Nota (opcional)</label><input type="text" id="al-guest-note" />
          <button class="btn red" id="al-guest-save" style="margin-top:12px">Añadir</button>
        </div>`);
      document.getElementById('al-guest-save').addEventListener('click', async (e) => {
        const name = document.getElementById('al-guest-name').value.trim();
        if (!name) { showToast('Escribe un nombre', 'error'); return; }
        e.currentTarget.disabled = true;
        const { error } = await supabase.from('room_assignments').insert({
          room_id: room.id, camp_id: campId, guest_name: name,
          notes: document.getElementById('al-guest-note').value.trim() || null,
        });
        if (error) { showToast(dbError(error), 'error'); e.currentTarget.disabled = false; return; }
        closeModal(); showToast('Añadido', 'success'); paintOccupancy();
      });
    }));
  }

  /* ================= ALOJAMIENTOS (catálogo) ================= */
  function paintCatalog() {
    shell(`
      <div class="al-bar">
        <p class="al-muted" style="margin:0">Cada alojamiento tiene sus habitaciones (o bungalows, o carpas) con un número de camas. Luego, en cada surf camp, eliges cuáles ofrece.</p>
        <button class="btn red" id="al-new">+ Nuevo alojamiento</button>
      </div>
      ${accs.length ? `<div class="al-cat-grid">${accs.map(a => `
        <div class="al-card al-cat ${a.active ? '' : 'off'}">
          ${(a.photos?.[0] || a.image_url) ? `<img class="al-cat-img" src="${esc(a.photos?.[0] || a.image_url)}" alt="">` : ''}
          <div class="al-card-head">
            <h3>${esc(a.name)} ${a.active ? '' : '<small class="al-tag">desactivado</small>'}${a.stay_offer ? ' <small class="al-tag al-tag--stay">Waya Surf Camp</small>' : ''}</h3>
            <span class="al-muted">${esc(KIND_LABELS[a.kind] || a.kind)}${a.location ? ' · ' + esc(a.location) : ''}</span>
          </div>
          <ul class="al-cat-rooms">
            ${a.rooms.map(r => `<li class="${r.active ? '' : 'off'}"><span>${esc(r.name)}</span><span>${r.beds} plaza${r.beds === 1 ? '' : 's'}${r.room_type === 'privada' ? ' · privada' : ''}${r.price_per_night != null ? ` · ${Number(r.price_per_night).toLocaleString('es-ES')} €/noche` : ''}${supLabel(r.price_supplement) ? ' · ' + supLabel(r.price_supplement) : ''}</span></li>`).join('') || '<li class="al-muted">Sin habitaciones</li>'}
          </ul>
          <div class="al-cat-foot">
            <strong>${a.rooms.filter(r => r.active).reduce((s, r) => s + r.beds, 0)} camas</strong>
            <button class="btn line al-edit" data-id="${a.id}">Editar</button>
          </div>
        </div>`).join('')}</div>`
      : '<div class="admin-empty"><p>Todavía no hay alojamientos. Crea el primero: una villa, unos bungalows, una zona de acampada…</p></div>'}
    `);
    container.querySelector('#al-new').addEventListener('click', () => openAccEditor(null));
    container.querySelectorAll('.al-edit').forEach(b => b.addEventListener('click', () => openAccEditor(accs.find(a => a.id === b.dataset.id))));
  }

  // Suplemento por persona: «+60 €», «−80 €» o vacío si es 0
  const supLabel = (v) => {
    const n = Number(v) || 0;
    if (!n) return '';
    return `${n > 0 ? '+' : '−'}${Math.abs(n).toLocaleString('es-ES')} €/persona`;
  };

  // Sube una foto al Storage (mismo bucket que productos y camps) y devuelve su URL.
  async function subirFoto(file, nombre) {
    const opt = await resizeImage(file);
    const slug = (nombre || 'alojamiento').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/gi, '-').toLowerCase() || 'alojamiento';
    const path = `alojamientos/${slug}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`;
    const { data, error } = await supabase.storage.from('activity-photos').upload(path, opt, { cacheControl: '3600', upsert: false });
    if (error) throw error;
    return supabase.storage.from('activity-photos').getPublicUrl(data.path).data.publicUrl;
  }

  function openAccEditor(acc) {
    const isNew = !acc;
    const a = acc || { name: '', kind: 'casa', location: '', description: '', notes: '', photos: [], i18n: {}, active: true, stay_offer: true, rooms: [] };
    let fotos = [...(a.photos || [])];
    if (!fotos.length && a.image_url) fotos = [a.image_url];
    const trd = (l) => esc(a.i18n?.[l]?.description || '');
    const field = (label, html, hint = '') => `<div class="act-form-field"><label class="act-form-label">${label}</label>${html}${hint ? `<small class="al-hint">${hint}</small>` : ''}</div>`;

    const roomRow = (r) => `
      <div class="al-room-card" data-id="${r.id || ''}">
        <button type="button" class="ncl-fam-remove al-r-del" title="Quitar habitación">✕</button>
        <div class="cli-form-row" style="grid-template-columns:1fr">
          ${field('Nombre', `<input type="text" class="act-form-input al-r-name" placeholder="Privada individual, Dormitorio 1, Bungalow 2…" value="${esc(r.name || '')}">`)}
        </div>
        <div class="al-room-grid">
          ${field('Capacidad', `<input type="number" class="act-form-input al-r-beds" min="1" max="200" placeholder="Ej: 2" value="${esc(r.beds || '')}">`, 'personas / camas')}
          ${field('Tipo', `<select class="act-form-input al-r-type">
              <option value="privada" ${r.room_type === 'privada' || !r.id ? 'selected' : ''}>Privada</option>
              <option value="compartida" ${r.room_type === 'compartida' && r.id ? 'selected' : ''}>Compartida</option>
            </select>`)}
          ${field('€ / noche', `<input type="number" class="act-form-input al-r-night" min="0" step="0.5" placeholder="Ej: 30" value="${r.price_per_night != null ? esc(r.price_per_night) : ''}">`, 'por persona · Waya Surf Camp (vacío = no se ofrece)')}
          ${field('Suplemento', `<input type="number" class="act-form-input al-r-sup" step="1" placeholder="0" value="${Number(r.price_supplement) ? esc(r.price_supplement) : ''}">`, '± € por persona · surfcamps con fechas')}
        </div>
      </div>`;

    openModal(isNew ? 'Nuevo alojamiento' : 'Editar alojamiento', `
      <div class="ncl-form al-editor">
        <div class="ncl-card">
          <h3 class="ncl-card-title">Datos</h3>
          <div class="cli-form-row">
            ${field('Nombre*', `<input type="text" class="act-form-input" id="al-f-name" value="${esc(a.name)}" placeholder="Casa de Marisol">`)}
            ${field('Tipo', `<select class="act-form-input" id="al-f-kind">${Object.entries(KIND_LABELS).map(([k, v]) => `<option value="${k}" ${a.kind === k ? 'selected' : ''}>${v}</option>`).join('')}</select>`)}
          </div>
          <div class="cli-form-row" style="grid-template-columns:1fr">
            ${field('Ubicación', `<input type="text" class="act-form-input" id="al-f-loc" value="${esc(a.location)}" placeholder="Playa del Hombre, Telde">`)}
          </div>
          <div class="cli-form-row" style="grid-template-columns:1fr">
            ${field('Descripción corta', `<textarea class="act-form-input al-textarea" id="al-f-desc" rows="3" placeholder="La ve el cliente en la tarjeta del alojamiento">${esc(a.description)}</textarea>`)}
          </div>
          <div class="cli-form-row">
            ${field('Descripción en inglés', `<textarea class="act-form-input al-textarea" id="al-f-desc-en" rows="3" placeholder="Si se deja vacía, sale en español">${trd('en')}</textarea>`)}
            ${field('Descripción en alemán', `<textarea class="act-form-input al-textarea" id="al-f-desc-de" rows="3" placeholder="Si se deja vacía, sale en español">${trd('de')}</textarea>`)}
          </div>
          <div class="cli-form-row" style="grid-template-columns:1fr">
            ${field('Notas internas', `<textarea class="act-form-input al-textarea" id="al-f-notes" rows="2" placeholder="Código de la puerta, contacto del dueño… (no lo ve el cliente)">${esc(a.notes)}</textarea>`)}
          </div>
        </div>

        <div class="ncl-card">
          <div class="ncl-card-title-row"><h3 class="ncl-card-title">Fotos</h3><span class="ncl-card-hint">La primera es la portada</span></div>
          <div class="al-photos" id="al-photos"></div>
          <label class="btn ghost ncl-add-fam al-photo-add">+ Subir fotos<input type="file" id="al-f-files" accept="image/*" multiple hidden></label>
        </div>

        <div class="ncl-card">
          <h3 class="ncl-card-title">Dónde se ofrece</h3>
          <label class="al-check"><input type="checkbox" id="al-f-stay" ${a.stay_offer ? 'checked' : ''}><span><strong>Waya Surf Camp</strong> · pack de surf + alojamiento, todo el año (usa el precio por noche)</span></label>
          <label class="al-check"><input type="checkbox" id="al-f-active" ${a.active ? 'checked' : ''}><span><strong>Activo</strong> · si lo desactivas no se ofrece en ningún sitio</span></label>
        </div>

        <div class="ncl-card">
          <div class="ncl-card-title-row"><h3 class="ncl-card-title">Habitaciones</h3><span class="ncl-card-hint">Una por habitación, bungalow o carpa</span></div>
          <div id="al-room-rows" style="margin-top:10px">${a.rooms.map(roomRow).join('')}</div>
          <button type="button" class="btn ghost ncl-add-fam" id="al-room-add">+ Añadir habitación</button>
        </div>

        <div class="al-editor-foot">
          ${isNew ? '' : '<button type="button" class="btn al-danger" id="al-f-delete">Eliminar alojamiento</button>'}
          <button type="button" class="btn red" id="al-f-save">${isNew ? 'Crear alojamiento' : 'Guardar cambios'}</button>
        </div>
      </div>`);

    // ---- Fotos ----
    const photosEl = document.getElementById('al-photos');
    const pintarFotos = () => {
      photosEl.innerHTML = fotos.length ? fotos.map((u, i) => `
        <div class="al-photo">
          <img src="${esc(u)}" alt="">
          ${i === 0 ? '<span class="al-photo-cover">Portada</span>' : `<button type="button" class="al-photo-first" data-i="${i}" title="Poner de portada">★</button>`}
          <button type="button" class="al-photo-del" data-i="${i}" title="Quitar foto">✕</button>
        </div>`).join('') : '<p class="al-muted" style="margin:0 0 10px">Aún no hay fotos.</p>';
      photosEl.querySelectorAll('.al-photo-del').forEach(b => b.addEventListener('click', () => { fotos.splice(Number(b.dataset.i), 1); pintarFotos(); }));
      photosEl.querySelectorAll('.al-photo-first').forEach(b => b.addEventListener('click', () => { const [f] = fotos.splice(Number(b.dataset.i), 1); fotos.unshift(f); pintarFotos(); }));
    };
    pintarFotos();
    document.getElementById('al-f-files').addEventListener('change', async (e) => {
      const files = [...e.target.files]; e.target.value = '';
      if (!files.length) return;
      showToast(`Subiendo ${files.length} foto${files.length > 1 ? 's' : ''}…`, 'info');
      const urls = await uploadAll(files, (f) => subirFoto(f, document.getElementById('al-f-name').value || a.name));
      const ok = urls.filter(Boolean);
      fotos.push(...ok);
      pintarFotos();
      showToast(ok.length === files.length ? 'Fotos subidas · recuerda guardar' : `Subidas ${ok.length} de ${files.length}`, ok.length === files.length ? 'success' : 'error');
    });

    // ---- Habitaciones ----
    const rowsEl = document.getElementById('al-room-rows');
    const wireRow = (row) => row.querySelector('.al-r-del').addEventListener('click', () => {
      if (row.dataset.id && !confirm('¿Quitar esta habitación? Si hay gente asignada en ella, se borran sus asignaciones.')) return;
      row.remove();
    });
    rowsEl.querySelectorAll('.al-room-card').forEach(wireRow);
    if (isNew) { rowsEl.insertAdjacentHTML('beforeend', roomRow({})); wireRow(rowsEl.lastElementChild); }
    document.getElementById('al-room-add').addEventListener('click', () => {
      rowsEl.insertAdjacentHTML('beforeend', roomRow({}));
      wireRow(rowsEl.lastElementChild);
      rowsEl.lastElementChild.querySelector('.al-r-name').focus();
    });

    document.getElementById('al-f-delete')?.addEventListener('click', async () => {
      if (!confirm(`¿Eliminar «${a.name}» con todas sus habitaciones y asignaciones? No se puede deshacer.`)) return;
      const { error } = await supabase.from('accommodations').delete().eq('id', a.id);
      if (error) { showToast(dbError(error), 'error'); return; }
      closeModal(); showToast('Alojamiento eliminado', 'success'); render();
    });

    document.getElementById('al-f-save').addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      const name = document.getElementById('al-f-name').value.trim();
      if (!name) { showToast('Ponle un nombre', 'error'); return; }
      const num = (v) => v === '' || v == null ? null : Number(v);
      const rows = [...rowsEl.querySelectorAll('.al-room-card')].map((row, i) => ({
        id: row.dataset.id || null,
        name: row.querySelector('.al-r-name').value.trim(),
        beds: parseInt(row.querySelector('.al-r-beds').value, 10),
        room_type: row.querySelector('.al-r-type').value,
        price_per_night: num(row.querySelector('.al-r-night').value),
        price_supplement: Number(row.querySelector('.al-r-sup').value) || 0,
        sort_order: i + 1,
      })).filter(r => r.name || r.beds);
      const bad = rows.find(r => !r.name || !Number.isInteger(r.beds) || r.beds < 1);
      if (bad) { showToast('Cada habitación necesita nombre y capacidad (mínimo 1)', 'error'); return; }
      const stay = document.getElementById('al-f-stay').checked;
      if (stay && !rows.some(r => r.price_per_night != null)) {
        showToast('Para ofrecerlo en Waya Surf Camp pon el precio por noche de al menos una habitación', 'error'); return;
      }

      btn.disabled = true; btn.textContent = 'Guardando…';
      try {
        const payload = {
          name, kind: document.getElementById('al-f-kind').value,
          location: document.getElementById('al-f-loc').value.trim() || null,
          description: document.getElementById('al-f-desc').value.trim() || null,
          notes: document.getElementById('al-f-notes').value.trim() || null,
          photos: fotos,
          image_url: fotos[0] || null,
          i18n: {
            ...(a.i18n || {}),
            en: { ...(a.i18n?.en || {}), description: document.getElementById('al-f-desc-en').value.trim() },
            de: { ...(a.i18n?.de || {}), description: document.getElementById('al-f-desc-de').value.trim() },
          },
          stay_offer: stay,
          active: document.getElementById('al-f-active').checked,
          updated_at: new Date().toISOString(),
        };
        let accId = a.id;
        if (isNew) {
          payload.sort_order = accs.length + 1;
          const { data, error } = await supabase.from('accommodations').insert(payload).select('id').single();
          if (error) throw error;
          accId = data.id;
        } else {
          const { error } = await supabase.from('accommodations').update(payload).eq('id', accId);
          if (error) throw error;
        }
        const keep = new Set(rows.filter(r => r.id).map(r => r.id));
        const removed = (a.rooms || []).filter(r => !keep.has(r.id)).map(r => r.id);
        if (removed.length) {
          const { error } = await supabase.from('accommodation_rooms').delete().in('id', removed);
          if (error) throw error;
        }
        const campos = (r) => ({ name: r.name, beds: r.beds, room_type: r.room_type, price_per_night: r.price_per_night, price_supplement: r.price_supplement, sort_order: r.sort_order });
        for (const r of rows.filter(x => x.id)) {
          const { error } = await supabase.from('accommodation_rooms').update(campos(r)).eq('id', r.id);
          if (error) throw error;
        }
        const fresh = rows.filter(x => !x.id).map(r => ({ accommodation_id: accId, ...campos(r) }));
        if (fresh.length) {
          const { error } = await supabase.from('accommodation_rooms').insert(fresh);
          if (error) throw error;
        }
        closeModal();
        showToast(isNew ? 'Alojamiento creado' : 'Alojamiento guardado', 'success');
        render();
      } catch (err) {
        showToast('Error: ' + dbError(err), 'error');
        btn.disabled = false; btn.textContent = isNew ? 'Crear alojamiento' : 'Guardar cambios';
      }
    });
  }

  /* ================= CALENDARIO ================= */
  async function paintCalendar() {
    const { y, m } = calMonth;
    const days = new Date(y, m + 1, 0).getDate();
    const pad = (n) => String(n).padStart(2, '0');
    const dayStr = (d) => `${y}-${pad(m + 1)}-${pad(d)}`;
    const monthStart = dayStr(1);
    const monthEnd = `${m === 11 ? y + 1 : y}-${pad(m === 11 ? 1 : m + 2)}-01`;

    shell('<div class="admin-loading">Cargando calendario…</div>');
    // Camps que tocan el mes y sus asignaciones
    const monthCamps = camps.filter(c => c.date_start < monthEnd && (c.date_end || c.date_start) >= monthStart);
    let asg = [];
    if (monthCamps.length) {
      const { data, error } = await supabase.from('room_assignments').select('room_id, camp_id').in('camp_id', monthCamps.map(c => c.id));
      if (error) { document.getElementById('al-body').innerHTML = `<div class="admin-empty"><p>Error: ${esc(dbError(error))}</p></div>`; return; }
      asg = data || [];
    }
    const campById = {}; monthCamps.forEach(c => { campById[c.id] = c; });
    // Ocupación por habitación y noche (noche d = del día d al d+1; el día de salida no cuenta)
    const occ = {};
    asg.forEach(x => {
      const c = campById[x.camp_id]; if (!c) return;
      const end = c.date_end && c.date_end > c.date_start ? c.date_end : null;
      for (let d = 1; d <= days; d++) {
        const ds = dayStr(d);
        if (ds >= c.date_start && (end ? ds < end : ds === c.date_start)) {
          const k = x.room_id + '|' + d; occ[k] = (occ[k] || 0) + 1;
        }
      }
    });
    const todayS = todayStr();
    const dow = ['D', 'L', 'M', 'X', 'J', 'V', 'S'];
    const head = Array.from({ length: days }, (_, i) => {
      const d = i + 1; const wd = new Date(y, m, d).getDay();
      return `<th class="${wd === 0 || wd === 6 ? 'we' : ''} ${dayStr(d) === todayS ? 'today' : ''}"><small>${dow[wd]}</small>${d}</th>`;
    }).join('');
    const campRow = monthCamps.length ? `<tr class="al-cal-camps"><th>Camps</th>${Array.from({ length: days }, (_, i) => {
      const ds = dayStr(i + 1);
      const here = monthCamps.filter(c => ds >= c.date_start && ds <= (c.date_end || c.date_start));
      return `<td>${here.length ? `<span class="al-cal-camp" title="${esc(here.map(c => c.title).join(' · '))}"></span>` : ''}</td>`;
    }).join('')}</tr>` : '';

    const activeAccs = accs.filter(a => a.active && a.rooms.some(r => r.active));
    const body = `
      <div class="al-bar">
        <div class="al-cal-nav">
          <button class="btn line" id="al-cal-prev" aria-label="Mes anterior">‹</button>
          <strong>${MONTHS[m].charAt(0).toUpperCase() + MONTHS[m].slice(1)} ${y}</strong>
          <button class="btn line" id="al-cal-next" aria-label="Mes siguiente">›</button>
        </div>
        <div class="al-legend"><span class="l0"></span>Libre <span class="l1"></span>Parcial <span class="l2"></span>Completa</div>
      </div>
      ${monthCamps.length ? `<p class="al-muted" style="margin:0 0 10px">Camps este mes: ${monthCamps.map(c => `<strong>${esc(c.title)}</strong> (${esc(campRange(c))})`).join(' · ')}</p>` : '<p class="al-muted" style="margin:0 0 10px">No hay camps este mes.</p>'}
      ${activeAccs.length ? `<div class="al-cal-wrap"><table class="al-cal">
        <thead><tr><th class="al-cal-room">Habitación</th>${head}</tr>${campRow}</thead>
        <tbody>
          ${activeAccs.map(a => `
            <tr class="al-cal-acc"><th colspan="${days + 1}">${esc(a.name)}</th></tr>
            ${a.rooms.filter(r => r.active).map(r => `<tr>
              <th class="al-cal-room">${esc(r.name)} <small>${r.beds}</small></th>
              ${Array.from({ length: days }, (_, i) => {
                const n = occ[r.id + '|' + (i + 1)] || 0;
                const lvl = n === 0 ? 0 : (n >= r.beds ? 2 : 1);
                return `<td class="lv${lvl}" title="${esc(r.name)} · ${i + 1} ${MONTHS[m]}: ${n}/${r.beds}">${n || ''}</td>`;
              }).join('')}
            </tr>`).join('')}`).join('')}
        </tbody></table></div>`
      : '<div class="admin-empty"><p>Crea un alojamiento con habitaciones para ver su calendario.</p></div>'}
    `;
    document.getElementById('al-body').innerHTML = body;
    document.getElementById('al-cal-prev').addEventListener('click', () => {
      calMonth = calMonth.m === 0 ? { y: calMonth.y - 1, m: 11 } : { y: calMonth.y, m: calMonth.m - 1 }; paintCalendar();
    });
    document.getElementById('al-cal-next').addEventListener('click', () => {
      calMonth = calMonth.m === 11 ? { y: calMonth.y + 1, m: 0 } : { y: calMonth.y, m: calMonth.m + 1 }; paintCalendar();
    });
  }

  // Al abrir: si hay un camp que empieza este mes o después, el calendario arranca en su mes
  await render();
  const c = camps.find(x => x.id === campId);
  if (c?.date_start) { const d = new Date(c.date_start + 'T00:00:00'); calMonth = { y: d.getFullYear(), m: d.getMonth() }; }
}
