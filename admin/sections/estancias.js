/* ============================================================
   Waya Surf Camp — pack de surf + alojamiento, todo el año
   ------------------------------------------------------------
   Pestañas:
     · Solicitudes — las que llegan desde waya-surf-camp.html
                     (solicitud-surfcamp.php). Se confirman o descartan;
                     no hay pago online.
     · Packs       — Starter / Progress / Full Week: nombre, días, clases,
                     qué incluye y precio por persona (con EN/DE).
   Los alojamientos y su precio por noche se editan en → Alojamiento.
   Migración: supabase/migrations/0041_waya_surf_camp.sql
   ============================================================ */
import { supabase } from '/lib/supabase.js';
import { showToast, openModal, closeModal, formatDate } from '../modules/ui.js';

const esc = (s) => s == null ? '' : String(s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const eur = (n) => `${Number(n || 0).toLocaleString('es-ES', { minimumFractionDigits: Number(n) % 1 ? 2 : 0, maximumFractionDigits: 2 })} €`;
const ESTADOS = { pendiente: 'Pendiente', confirmada: 'Confirmada', descartada: 'Descartada' };

function isSchemaMissing(error) {
  if (!error) return false;
  if (['42P01', '42703', 'PGRST205', 'PGRST204'].includes(error.code || '')) return true;
  return /does not exist|schema cache|could not find/i.test(error.message || '');
}
const FALTA = '<div class="admin-empty"><p><strong>Falta actualizar la base de datos.</strong><br>Ejecuta <code>supabase/migrations/0041_waya_surf_camp.sql</code> en el SQL Editor de Supabase y recarga.</p></div>';

function fechaSalida(llegada, noches) {
  if (!llegada) return '';
  const d = new Date(llegada + 'T12:00:00'); d.setDate(d.getDate() + (noches || 0));
  return d.toISOString().slice(0, 10);
}

export async function renderEstancias(container) {
  let tab = 'solicitudes';
  let filtro = 'pendiente';

  function shell(inner) {
    container.innerHTML = `
      <div class="al-tabs" role="tablist">
        <button class="al-tab ${tab === 'solicitudes' ? 'active' : ''}" data-tab="solicitudes">Solicitudes</button>
        <button class="al-tab ${tab === 'packs' ? 'active' : ''}" data-tab="packs">Packs</button>
      </div>
      <div id="es-body">${inner}</div>`;
    container.querySelectorAll('.al-tab').forEach(b => b.addEventListener('click', () => { tab = b.dataset.tab; render(); }));
  }

  async function render() {
    shell('<div class="admin-loading">Cargando…</div>');
    if (tab === 'packs') return pintarPacks();
    return pintarSolicitudes();
  }

  /* ================= SOLICITUDES ================= */
  async function pintarSolicitudes() {
    const body = document.getElementById('es-body');
    const { data, error } = await supabase.from('stay_requests').select('*').order('created_at', { ascending: false });
    if (error) { body.innerHTML = isSchemaMissing(error) ? FALTA : `<div class="admin-empty"><p>Error: ${esc(error.message)}</p></div>`; return; }
    const filas = data || [];
    const n = (k) => filas.filter(f => f.status === k).length;
    const vis = filtro === 'todas' ? filas : filas.filter(f => f.status === filtro);
    const chip = (k, l, c) => `<button class="cli-filter-btn ${filtro === k ? 'active' : ''}" data-f="${k}">${l} <small>(${c})</small></button>`;

    body.innerHTML = `
      <div class="al-bar">
        <p class="al-muted" style="margin:0">Solicitudes de <a href="/waya-surf-camp.html" target="_blank" rel="noopener">wayasurf.com/waya-surf-camp.html</a>. Sin pago online: revisa disponibilidad, escribe al cliente y márcala como confirmada.</p>
      </div>
      <div class="cli-filters">${chip('pendiente', 'Pendientes', n('pendiente'))}${chip('confirmada', 'Confirmadas', n('confirmada'))}${chip('descartada', 'Descartadas', n('descartada'))}${chip('todas', 'Todas', filas.length)}</div>
      ${vis.length ? `<div class="es-list">${vis.map(f => {
        const wa = `https://wa.me/${String(f.phone || '').replace(/\D/g, '')}`;
        return `<article class="al-card es-req es-req--${f.status}">
          <div class="es-req-head">
            <div>
              <strong class="es-req-name">${esc(f.full_name)}</strong>
              <span class="al-muted">Recibida el ${formatDate(f.created_at)}</span>
            </div>
            <span class="es-badge es-badge--${f.status}">${ESTADOS[f.status] || f.status}</span>
          </div>
          <div class="es-req-grid">
            <div><span class="es-k">Pack</span><span>${esc(f.pack_name || '—')} · ${f.nights || '?'} noches</span></div>
            <div><span class="es-k">Alojamiento</span><span>${f.room_name ? `${esc(f.accommodation_name)} · ${esc(f.room_name)}` : 'Sin alojamiento'}</span></div>
            <div><span class="es-k">Fechas</span><span>${formatDate(f.arrival_date)} → ${formatDate(fechaSalida(f.arrival_date, f.nights))}</span></div>
            <div><span class="es-k">Personas · nivel</span><span>${f.people} · ${esc(f.level || 'no lo sabe')}</span></div>
            <div><span class="es-k">Precio</span><span>${eur(f.price_per_person)} /persona · <strong>${eur(f.total)}</strong></span></div>
            <div><span class="es-k">Contacto</span><span><a href="mailto:${esc(f.email)}">${esc(f.email)}</a> · ${esc(f.phone || '')}</span></div>
          </div>
          ${f.notes ? `<p class="es-notes">«${esc(f.notes)}»</p>` : ''}
          <div class="act-form-field" style="margin:12px 0 0">
            <label class="act-form-label">Notas internas</label>
            <textarea class="act-form-input es-admin-notes" data-id="${f.id}" rows="2" placeholder="Solo las ves tú">${esc(f.admin_notes || '')}</textarea>
          </div>
          <div class="es-actions">
            ${f.phone ? `<a class="btn line" href="${wa}" target="_blank" rel="noopener">WhatsApp</a>` : ''}
            ${f.status !== 'confirmada' ? `<button class="btn red es-set" data-id="${f.id}" data-s="confirmada">Confirmar</button>` : ''}
            ${f.status !== 'pendiente' ? `<button class="btn ghost es-set" data-id="${f.id}" data-s="pendiente">Volver a pendiente</button>` : ''}
            ${f.status !== 'descartada' ? `<button class="btn ghost es-set" data-id="${f.id}" data-s="descartada">Descartar</button>` : ''}
          </div>
        </article>`;
      }).join('')}</div>` : `<div class="admin-empty"><p>${filtro === 'pendiente' ? 'No hay solicitudes pendientes.' : 'No hay solicitudes en esta vista.'}</p></div>`}`;

    body.querySelectorAll('[data-f]').forEach(b => b.addEventListener('click', () => { filtro = b.dataset.f; pintarSolicitudes(); }));
    body.querySelectorAll('.es-set').forEach(b => b.addEventListener('click', async () => {
      b.disabled = true;
      const { error: e } = await supabase.from('stay_requests').update({ status: b.dataset.s }).eq('id', b.dataset.id);
      if (e) { showToast('Error: ' + e.message, 'error'); b.disabled = false; return; }
      showToast(`Solicitud ${ESTADOS[b.dataset.s].toLowerCase()}`, 'success');
      pintarSolicitudes();
    }));
    body.querySelectorAll('.es-admin-notes').forEach(t => t.addEventListener('change', async () => {
      const { error: e } = await supabase.from('stay_requests').update({ admin_notes: t.value.trim() || null }).eq('id', t.dataset.id);
      showToast(e ? 'Error: ' + e.message : 'Nota guardada', e ? 'error' : 'success');
    }));
  }

  /* ================= PACKS ================= */
  async function pintarPacks() {
    const body = document.getElementById('es-body');
    const { data, error } = await supabase.from('stay_packs').select('*').order('sort_order').order('nights');
    if (error) { body.innerHTML = isSchemaMissing(error) ? FALTA : `<div class="admin-empty"><p>Error: ${esc(error.message)}</p></div>`; return; }
    const packs = data || [];
    body.innerHTML = `
      <div class="al-bar">
        <p class="al-muted" style="margin:0">Precios por persona. Los días del pack son también las noches de alojamiento: el precio de la habitación se multiplica por ellos. Todos incluyen 1 clase de teoría de regalo.</p>
        <button class="btn red" id="es-new">+ Nuevo pack</button>
      </div>
      ${packs.length ? `<div class="al-cat-grid">${packs.map(p => `
        <div class="al-card al-cat ${p.active ? '' : 'off'}">
          <div class="al-card-head">
            <h3>${esc(p.name)} ${p.active ? '' : '<small class="al-tag">oculto</small>'}</h3>
            <span class="al-muted">${p.nights} días · ${p.lessons} clases</span>
          </div>
          <p class="al-muted" style="margin:0 0 12px">${esc(p.includes || '')}</p>
          <div class="al-cat-foot"><strong>${eur(p.price)}</strong><button class="btn line es-edit" data-id="${p.id}">Editar</button></div>
        </div>`).join('')}</div>` : '<div class="admin-empty"><p>No hay packs. Crea el primero.</p></div>'}`;
    body.querySelector('#es-new').addEventListener('click', () => editarPack(null, packs.length));
    body.querySelectorAll('.es-edit').forEach(b => b.addEventListener('click', () => editarPack(packs.find(p => p.id === b.dataset.id), packs.length)));
  }

  function editarPack(pack, total) {
    const isNew = !pack;
    const p = pack || { name: '', nights: 3, lessons: 3, includes: '', price: '', active: true, i18n: {} };
    const field = (label, html, hint = '') => `<div class="act-form-field"><label class="act-form-label">${label}</label>${html}${hint ? `<small class="al-hint">${hint}</small>` : ''}</div>`;
    const tr = (l, k) => esc(p.i18n?.[l]?.[k] || '');
    openModal(isNew ? 'Nuevo pack' : 'Editar pack', `
      <div class="ncl-form al-editor">
        <div class="ncl-card">
          <div class="cli-form-row">
            ${field('Nombre*', `<input type="text" class="act-form-input" id="ep-name" value="${esc(p.name)}" placeholder="Full Week">`)}
            ${field('Precio por persona (€)*', `<input type="number" class="act-form-input" id="ep-price" min="0" step="1" value="${esc(p.price)}">`)}
          </div>
          <div class="cli-form-row">
            ${field('Días / noches*', `<input type="number" class="act-form-input" id="ep-nights" min="1" max="30" value="${esc(p.nights)}">`, 'multiplica el precio por noche')}
            ${field('Clases*', `<input type="number" class="act-form-input" id="ep-lessons" min="0" max="60" value="${esc(p.lessons)}">`, 'de 2 h')}
          </div>
          <div class="cli-form-row" style="grid-template-columns:1fr">
            ${field('Qué incluye', `<input type="text" class="act-form-input" id="ep-inc" value="${esc(p.includes)}" placeholder="6 clases de 2 h + material libre 7 días">`)}
          </div>
          <div class="cli-form-row">
            ${field('Qué incluye (inglés)', `<input type="text" class="act-form-input" id="ep-inc-en" value="${tr('en', 'includes')}" placeholder="Vacío = español">`)}
            ${field('Qué incluye (alemán)', `<input type="text" class="act-form-input" id="ep-inc-de" value="${tr('de', 'includes')}" placeholder="Vacío = español">`)}
          </div>
          <label class="al-check"><input type="checkbox" id="ep-active" ${p.active ? 'checked' : ''}><span><strong>Visible</strong> en la web</span></label>
        </div>
        <div class="al-editor-foot">
          ${isNew ? '' : '<button type="button" class="btn al-danger" id="ep-del">Eliminar pack</button>'}
          <button type="button" class="btn red" id="ep-save">${isNew ? 'Crear pack' : 'Guardar cambios'}</button>
        </div>
      </div>`);

    document.getElementById('ep-del')?.addEventListener('click', async () => {
      if (!confirm(`¿Eliminar el pack «${p.name}»? Las solicitudes ya recibidas lo conservan por nombre.`)) return;
      const { error } = await supabase.from('stay_packs').delete().eq('id', p.id);
      if (error) { showToast('Error: ' + error.message, 'error'); return; }
      closeModal(); showToast('Pack eliminado', 'success'); render();
    });
    document.getElementById('ep-save').addEventListener('click', async (e) => {
      const v = (id) => document.getElementById(id).value.trim();
      const payload = {
        name: v('ep-name'), price: Number(v('ep-price')), nights: parseInt(v('ep-nights'), 10), lessons: parseInt(v('ep-lessons'), 10),
        includes: v('ep-inc') || null, active: document.getElementById('ep-active').checked,
        i18n: { ...(p.i18n || {}), en: { ...(p.i18n?.en || {}), includes: v('ep-inc-en') }, de: { ...(p.i18n?.de || {}), includes: v('ep-inc-de') } },
        updated_at: new Date().toISOString(),
      };
      if (!payload.name) { showToast('Ponle un nombre', 'error'); return; }
      if (!(payload.price >= 0) || v('ep-price') === '') { showToast('Pon el precio por persona', 'error'); return; }
      if (!(payload.nights >= 1)) { showToast('Los días tienen que ser 1 o más', 'error'); return; }
      if (!(payload.lessons >= 0)) { showToast('Indica el número de clases', 'error'); return; }
      e.currentTarget.disabled = true;
      const res = isNew
        ? await supabase.from('stay_packs').insert({ ...payload, sort_order: total + 1 })
        : await supabase.from('stay_packs').update(payload).eq('id', p.id);
      if (res.error) { showToast('Error: ' + res.error.message, 'error'); e.currentTarget.disabled = false; return; }
      closeModal(); showToast(isNew ? 'Pack creado' : 'Pack guardado', 'success'); render();
    });
  }

  await render();
}
