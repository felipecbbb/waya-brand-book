/* ============================================================
   Lista de espera — gente que pidió aviso de próximos Surfcamps
   ------------------------------------------------------------
   Se apuntan desde /surfcamps.html (tabla surfcamp_waitlist) cuando no
   hay ediciones abiertas o la edición está «próximamente». Aquí se
   consultan, se marcan como avisados, se copian los emails para mandar
   el aviso y se exportan a CSV.
   Acceso: admin + encargado con la sección 'lista-espera' o 'camps'
   (policy de supabase/migrations/0040_alojamiento_camps.sql).
   ============================================================ */
import { supabase } from '/lib/supabase.js';
import { showToast, formatDate } from '../modules/ui.js';

const esc = (s) => s == null ? '' : String(s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function isSchemaMissing(error) {
  if (!error) return false;
  if (['42P01', '42703', 'PGRST205', 'PGRST204'].includes(error.code || '')) return true;
  return /does not exist|schema cache|could not find/i.test(error.message || '');
}

export async function renderListaEspera(container) {
  let filtro = 'pendientes';   // pendientes | avisados | todos
  let filas = [];

  async function cargar() {
    container.innerHTML = '<div class="admin-loading">Cargando lista de espera…</div>';
    const { data, error } = await supabase.from('surfcamp_waitlist').select('*').order('created_at', { ascending: false });
    if (error) {
      container.innerHTML = isSchemaMissing(error)
        ? '<div class="admin-empty"><p><strong>Falta actualizar la base de datos.</strong><br>Ejecuta <code>supabase/migrations/0040_alojamiento_camps.sql</code> en el SQL Editor de Supabase y recarga.</p></div>'
        : `<div class="admin-empty"><p>Error al cargar: ${esc(error.message)}</p></div>`;
      return;
    }
    filas = data || [];
    pintar();
  }

  function pintar() {
    const pend = filas.filter(f => !f.notified_at);
    const vis = filtro === 'pendientes' ? pend : filtro === 'avisados' ? filas.filter(f => f.notified_at) : filas;
    const chip = (k, l, n) => `<button class="cli-filter-btn ${filtro === k ? 'active' : ''}" data-f="${k}">${l} <small>(${n})</small></button>`;
    container.innerHTML = `
      <div class="admin-toolbar" style="flex-wrap:wrap;gap:8px">
        <p class="al-muted" style="margin:0;flex:1 1 320px">Emails que pidieron aviso desde la página de Surfcamps. Cuando abras una edición, copia los pendientes, mándales el aviso y márcalos como avisados.</p>
        <button class="btn red" id="le-copy" ${pend.length ? '' : 'disabled'}>Copiar emails pendientes</button>
        <button class="btn ghost" id="le-csv" ${filas.length ? '' : 'disabled'}>Exportar CSV</button>
      </div>
      <div class="cli-filters">${chip('pendientes', 'Pendientes', pend.length)}${chip('avisados', 'Avisados', filas.length - pend.length)}${chip('todos', 'Todos', filas.length)}</div>
      ${vis.length ? `
      <div class="al-card">
        <ul class="al-people">
          ${vis.map(f => `<li class="al-person">
            <div class="al-person-main">
              <strong><a href="mailto:${esc(f.email)}">${esc(f.email)}</a></strong>
              <span class="al-muted">Se apuntó el ${formatDate(f.created_at)}${f.notified_at ? ` · avisado el ${formatDate(f.notified_at)}` : ''}</span>
            </div>
            <span style="display:flex;gap:6px">
              <button class="btn line le-toggle" data-id="${f.id}" data-on="${f.notified_at ? '1' : ''}">${f.notified_at ? 'Marcar pendiente' : 'Marcar avisado'}</button>
              <button class="al-remove le-del" data-id="${f.id}" title="Borrar de la lista">Borrar</button>
            </span>
          </li>`).join('')}
        </ul>
      </div>` : `<div class="admin-empty"><p>${filtro === 'pendientes' ? 'No hay nadie pendiente de aviso.' : 'No hay nadie en esta vista.'}</p></div>`}`;

    container.querySelectorAll('[data-f]').forEach(b => b.addEventListener('click', () => { filtro = b.dataset.f; pintar(); }));

    container.querySelector('#le-copy')?.addEventListener('click', async () => {
      const txt = pend.map(f => f.email).join(', ');
      try { await navigator.clipboard.writeText(txt); showToast(`${pend.length} email(s) copiados: pégalos en CCO`, 'success'); }
      catch { showToast(txt, 'info'); }
    });

    container.querySelector('#le-csv')?.addEventListener('click', () => {
      const csv = 'email,apuntado,avisado\n' + filas.map(f =>
        [f.email, f.created_at?.slice(0, 10) || '', f.notified_at?.slice(0, 10) || ''].map(v => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
      a.download = `lista-espera-surfcamps-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click(); URL.revokeObjectURL(a.href);
    });

    container.querySelectorAll('.le-toggle').forEach(b => b.addEventListener('click', async () => {
      b.disabled = true;
      const notified_at = b.dataset.on ? null : new Date().toISOString();
      const { error } = await supabase.from('surfcamp_waitlist').update({ notified_at }).eq('id', b.dataset.id);
      if (error) { showToast('Error: ' + error.message, 'error'); b.disabled = false; return; }
      const f = filas.find(x => String(x.id) === b.dataset.id); if (f) f.notified_at = notified_at;
      pintar();
    }));

    container.querySelectorAll('.le-del').forEach(b => b.addEventListener('click', async () => {
      const f = filas.find(x => String(x.id) === b.dataset.id);
      if (!confirm(`¿Borrar ${f?.email || 'este email'} de la lista de espera?`)) return;
      b.disabled = true;
      const { error } = await supabase.from('surfcamp_waitlist').delete().eq('id', b.dataset.id);
      if (error) { showToast('Error: ' + error.message, 'error'); b.disabled = false; return; }
      filas = filas.filter(x => String(x.id) !== b.dataset.id);
      showToast('Borrado', 'success'); pintar();
    }));
  }

  await cargar();
}
