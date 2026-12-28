/* ============================================================
   Waya Surf Camp — pack de surf + alojamiento en Playa del Hombre.
   ------------------------------------------------------------
   Todo el año, por solicitud (sin pago online): el cliente elige pack y
   habitación, ve el precio total por persona y manda la solicitud a
   solicitud-surfcamp.php, que recalcula el precio y avisa a la escuela.
   Datos en vivo (panel → Waya Surf Camp y → Alojamiento):
     stay_packs, accommodations (stay_offer) + accommodation_rooms (price_per_night).
   Migración: supabase/migrations/0041_waya_surf_camp.sql
   ============================================================ */
import { supabase } from '/lib/supabase.js';

const WHATSAPP = '34636562448';

function lang() {
  try { const l = (localStorage.getItem('siteLanguage') || 'es').slice(0, 2); return ['es', 'en', 'de'].includes(l) ? l : 'es'; } catch { return 'es'; }
}

const UI = {
  es: {
    kicker: 'Playa del Hombre · Todo el año', title: 'Waya Surf Camp',
    sub: 'Tu pack de surf y tu alojamiento, juntos. Elige, mira el precio total y te lo confirmamos.',
    s1: 'Elige tu pack de surf', s1sub: 'Precios por persona. Todos incluyen de regalo 1 clase de teoría del surf.',
    s2: 'Elige dónde dormir', s2sub: 'Precios por persona. El total se calcula con las noches de tu pack.',
    s3: 'Tus datos', days: 'días', lessons: 'clases de 2 h', gift: '+ 1 clase de teoría de regalo',
    gear: 'Material libre: tabla y neopreno durante toda tu estancia, también fuera de las clases.',
    longTitle: '¿Más de 7 noches?', longText: 'Escríbenos y te preparamos un precio a medida.', longCta: 'Escríbenos por WhatsApp',
    longMsg: '¡Hola! Me interesa el Waya Surf Camp para una estancia de más de 7 noches. ¿Me preparáis un precio?',
    noStay: 'Solo el pack, sin alojamiento', noStaySub: 'Ya tengo dónde dormir',
    perNight: '/noche', nights: 'noches', night: 'noche', persons: 'personas', person: 'persona', capacity: 'Para',
    choose: 'Elegir', chosen: 'Elegida', pickPackFirst: 'Elige primero un pack para ver el precio de tu estancia.',
    summary: 'Tu Waya Surf Camp', pack: 'Pack', stay: 'Alojamiento', perPerson: 'Total por persona',
    total: 'Total', none: '—', arrival: 'Fecha de llegada', people: 'Nº de personas', level: 'Nivel de surf',
    levelAny: 'No lo sé', levelOpt: 'Nivel', name: 'Nombre y apellidos', email: 'Email', phone: 'Teléfono (con prefijo)',
    notes: 'Comentarios (opcional)', notesPh: 'Dudas, alergias, si venís en pareja…', send: 'Enviar solicitud',
    sending: 'Enviando…', noPay: 'No pagas nada ahora: revisamos disponibilidad y te confirmamos.',
    levels: 'Ver niveles', missing: 'Falta: ', fail: 'No se pudo enviar: ', doubleNote: 'Precio por persona compartiendo habitación.',
    okTitle: '¡Solicitud enviada!', okText: 'Te hemos mandado un email con el resumen. Revisamos disponibilidad y te confirmamos en breve.',
    empty: 'Muy pronto abriremos el Waya Surf Camp. Escríbenos y te contamos.', departure: 'salida',
    photo: 'Foto', prev: 'Anterior', next: 'Siguiente',
    kind: { villa: 'Villa', casa: 'Casa', apartamento: 'Apartamento', bungalow: 'Bungalows', camping: 'Camping', hostel: 'Hostel', hotel: 'Hotel', otro: 'Alojamiento' },
  },
  en: {
    kicker: 'Playa del Hombre · All year round', title: 'Waya Surf Camp',
    sub: 'Your surf pack and your stay, together. Choose, see the total price and we confirm it.',
    s1: 'Choose your surf pack', s1sub: 'Prices per person. All include a free surf theory lesson.',
    s2: 'Choose where to sleep', s2sub: 'Prices per person. The total uses the nights of your pack.',
    s3: 'Your details', days: 'days', lessons: 'two-hour lessons', gift: '+ 1 free surf theory lesson',
    gear: 'Free gear: board and wetsuit for your whole stay, also outside lessons.',
    longTitle: 'More than 7 nights?', longText: "Message us and we'll put together a custom price.", longCta: 'Message us on WhatsApp',
    longMsg: "Hi! I'm interested in the Waya Surf Camp for a stay of more than 7 nights. Could you send me a price?",
    noStay: 'Just the pack, no accommodation', noStaySub: 'I already have a place to stay',
    perNight: '/night', nights: 'nights', night: 'night', persons: 'people', person: 'person', capacity: 'For',
    choose: 'Choose', chosen: 'Selected', pickPackFirst: 'Choose a pack first to see the price of your stay.',
    summary: 'Your Waya Surf Camp', pack: 'Pack', stay: 'Accommodation', perPerson: 'Total per person',
    total: 'Total', none: '—', arrival: 'Arrival date', people: 'Number of people', level: 'Surf level',
    levelAny: "I don't know", levelOpt: 'Level', name: 'Full name', email: 'Email', phone: 'Phone (with country code)',
    notes: 'Comments (optional)', notesPh: 'Questions, allergies, coming as a couple…', send: 'Send request',
    sending: 'Sending…', noPay: "You don't pay anything now: we check availability and confirm.",
    levels: 'See levels', missing: 'Missing: ', fail: 'Could not send: ', doubleNote: 'Price per person sharing the room.',
    okTitle: 'Request sent!', okText: "We've emailed you a summary. We'll check availability and confirm shortly.",
    empty: "We're opening the Waya Surf Camp very soon. Message us and we'll tell you more.", departure: 'departure',
    photo: 'Photo', prev: 'Previous', next: 'Next',
    kind: { villa: 'Villa', casa: 'House', apartamento: 'Apartment', bungalow: 'Bungalows', camping: 'Camping', hostel: 'Hostel', hotel: 'Hotel', otro: 'Accommodation' },
  },
  de: {
    kicker: 'Playa del Hombre · Das ganze Jahr', title: 'Waya Surf Camp',
    sub: 'Dein Surfpaket und deine Unterkunft zusammen. Wähle, sieh den Gesamtpreis und wir bestätigen.',
    s1: 'Wähle dein Surfpaket', s1sub: 'Preise pro Person. Alle inklusive einer kostenlosen Surf-Theoriestunde.',
    s2: 'Wähle deine Unterkunft', s2sub: 'Preise pro Person. Der Gesamtpreis richtet sich nach den Nächten deines Pakets.',
    s3: 'Deine Daten', days: 'Tage', lessons: 'Kurse à 2 Std.', gift: '+ 1 Theoriestunde gratis',
    gear: 'Freies Material: Board und Neoprenanzug während des ganzen Aufenthalts, auch außerhalb der Kurse.',
    longTitle: 'Mehr als 7 Nächte?', longText: 'Schreib uns und wir machen dir einen individuellen Preis.', longCta: 'Schreib uns auf WhatsApp',
    longMsg: 'Hallo! Ich interessiere mich für das Waya Surf Camp für mehr als 7 Nächte. Könnt ihr mir einen Preis machen?',
    noStay: 'Nur das Paket, ohne Unterkunft', noStaySub: 'Ich habe schon eine Unterkunft',
    perNight: '/Nacht', nights: 'Nächte', night: 'Nacht', persons: 'Personen', person: 'Person', capacity: 'Für',
    choose: 'Wählen', chosen: 'Gewählt', pickPackFirst: 'Wähle zuerst ein Paket, um den Preis deines Aufenthalts zu sehen.',
    summary: 'Dein Waya Surf Camp', pack: 'Paket', stay: 'Unterkunft', perPerson: 'Gesamt pro Person',
    total: 'Gesamt', none: '—', arrival: 'Anreisedatum', people: 'Anzahl Personen', level: 'Surflevel',
    levelAny: 'Weiß ich nicht', levelOpt: 'Level', name: 'Vor- und Nachname', email: 'E-Mail', phone: 'Telefon (mit Vorwahl)',
    notes: 'Kommentare (optional)', notesPh: 'Fragen, Allergien, ob ihr als Paar kommt…', send: 'Anfrage senden',
    sending: 'Wird gesendet…', noPay: 'Du zahlst jetzt nichts: wir prüfen die Verfügbarkeit und bestätigen.',
    levels: 'Level ansehen', missing: 'Es fehlt: ', fail: 'Konnte nicht gesendet werden: ', doubleNote: 'Preis pro Person bei geteiltem Zimmer.',
    okTitle: 'Anfrage gesendet!', okText: 'Wir haben dir eine Zusammenfassung gemailt. Wir prüfen die Verfügbarkeit und bestätigen in Kürze.',
    empty: 'Das Waya Surf Camp startet sehr bald. Schreib uns und wir erzählen dir mehr.', departure: 'Abreise',
    photo: 'Foto', prev: 'Zurück', next: 'Weiter',
    kind: { villa: 'Villa', casa: 'Haus', apartamento: 'Apartment', bungalow: 'Bungalows', camping: 'Camping', hostel: 'Hostel', hotel: 'Hotel', otro: 'Unterkunft' },
  },
};
const t = (k) => UI[lang()][k] ?? UI.es[k];
const esc = (s) => s == null ? '' : String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const eur = (n) => `${Number(n).toLocaleString('es-ES', { minimumFractionDigits: Number(n) % 1 ? 2 : 0, maximumFractionDigits: 2 })} €`;
const tr = (obj, campo) => { const l = lang(); return (l !== 'es' && obj?.i18n?.[l]?.[campo]) || obj?.[campo]; };
const waUrl = (msg) => `https://wa.me/${WHATSAPP}?text=${encodeURIComponent(msg)}`;

const root = document.getElementById('wsc-root');
const state = { packs: [], accs: [], packId: null, roomId: null, sinAloj: false, enviado: false, form: {} };

async function cargar() {
  const [p, a] = await Promise.all([
    supabase.from('stay_packs').select('*').eq('active', true).order('sort_order').order('nights'),
    supabase.from('accommodations').select('*, accommodation_rooms(*)').eq('stay_offer', true).eq('active', true).order('sort_order').order('name'),
  ]);
  if (p.error) console.warn('stay_packs:', p.error.message);
  if (a.error) console.warn('accommodations:', a.error.message);
  state.packs = p.data || [];
  state.accs = (a.data || []).map(x => ({
    ...x,
    rooms: (x.accommodation_rooms || []).filter(r => r.active && r.price_per_night != null)
      .sort((m, n) => (m.sort_order - n.sort_order) || m.name.localeCompare(n.name)),
  })).filter(x => x.rooms.length);
}

const pack = () => state.packs.find(p => p.id === state.packId) || null;
function habitacion() {
  for (const a of state.accs) { const r = a.rooms.find(x => x.id === state.roomId); if (r) return { a, r }; }
  return null;
}
function precios() {
  const p = pack(); const h = habitacion();
  const noches = p?.nights || 0;
  const estancia = h && p ? Number(h.r.price_per_night) * noches : 0;
  const porPersona = p ? Number(p.price) + estancia : 0;
  const personas = Math.max(1, Number(state.form.personas) || 1);
  return { p, h, noches, estancia, porPersona, personas, total: porPersona * personas };
}

/* ---------- Pintar ---------- */
function galeria(a) {
  const fotos = (a.photos || []).filter(Boolean);
  if (!fotos.length) return '';
  return `<div class="wsc-gallery" data-gallery>
    <div class="wsc-gallery-track">${fotos.map((f, i) => `<img src="${esc(f)}" alt="${esc(a.name)} · ${t('photo')} ${i + 1}" loading="lazy">`).join('')}</div>
    ${fotos.length > 1 ? `<button type="button" class="wsc-gal-btn prev" aria-label="${t('prev')}">‹</button><button type="button" class="wsc-gal-btn next" aria-label="${t('next')}">›</button>
    <span class="wsc-gal-count">1 / ${fotos.length}</span>` : ''}
  </div>`;
}

function pintar() {
  if (state.enviado) return;
  if (!state.packs.length) {
    root.innerHTML = `<section class="wsc-wrap"><div class="wsc-empty"><p>${t('empty')}</p>
      <a class="btn btn-primary" href="${waUrl(t('longMsg'))}" target="_blank" rel="noopener">${t('longCta')}</a></div></section>`;
    return;
  }
  const pr = precios();
  const noches = pr.noches;
  root.innerHTML = `
  <section class="wsc-wrap">
    <div class="wsc-main">
      <div class="wsc-step">
        <h2><span>1</span>${t('s1')}</h2>
        <p class="wsc-step-sub">${t('s1sub')}</p>
        <div class="wsc-packs">
          ${state.packs.map(p => `
            <button type="button" class="wsc-pack ${state.packId === p.id ? 'is-on' : ''}" data-pack="${p.id}" aria-pressed="${state.packId === p.id}">
              <span class="wsc-pack-days">${p.nights} ${t('days')}</span>
              <strong class="wsc-pack-name">${esc(tr(p, 'name'))}</strong>
              <span class="wsc-pack-inc">${esc(tr(p, 'includes') || `${p.lessons} ${t('lessons')}`)}</span>
              <span class="wsc-pack-gift">${t('gift')}</span>
              <span class="wsc-pack-price">${eur(p.price)}</span>
            </button>`).join('')}
          <a class="wsc-pack wsc-pack--long" href="${waUrl(t('longMsg'))}" target="_blank" rel="noopener">
            <span class="wsc-pack-days">+7 ${t('nights')}</span>
            <strong class="wsc-pack-name">${t('longTitle')}</strong>
            <span class="wsc-pack-inc">${t('longText')}</span>
            <span class="wsc-pack-wa">${t('longCta')} →</span>
          </a>
        </div>
        <p class="wsc-gear">${t('gear')}</p>
      </div>

      ${state.accs.length ? `
      <div class="wsc-step">
        <h2><span>2</span>${t('s2')}</h2>
        <p class="wsc-step-sub">${pr.p ? t('s2sub') : t('pickPackFirst')}</p>
        <div class="wsc-accs">
          ${state.accs.map(a => `
            <article class="wsc-acc">
              ${galeria(a)}
              <div class="wsc-acc-body">
                <span class="wsc-acc-kind">${esc(t('kind')[a.kind] || a.kind)}${a.location ? ` · ${esc(a.location)}` : ''}</span>
                <h3>${esc(a.name)}</h3>
                ${tr(a, 'description') ? `<p>${esc(tr(a, 'description'))}</p>` : ''}
                <div class="wsc-rooms">
                  ${a.rooms.map(r => {
                    const on = state.roomId === r.id;
                    return `<button type="button" class="wsc-room ${on ? 'is-on' : ''}" data-room="${r.id}" aria-pressed="${on}">
                      <span class="wsc-room-main">
                        <strong>${esc(r.name)}</strong>
                        <small>${t('capacity')} ${r.beds} ${r.beds === 1 ? t('person') : t('persons')}${r.beds > 1 ? ` · ${t('doubleNote')}` : ''}</small>
                      </span>
                      <span class="wsc-room-price">
                        <b>${eur(r.price_per_night)}<small>${t('perNight')}</small></b>
                        ${noches ? `<small>${noches} ${t('nights')}: ${eur(Number(r.price_per_night) * noches)}</small>` : ''}
                      </span>
                    </button>`;
                  }).join('')}
                </div>
              </div>
            </article>`).join('')}
          <button type="button" class="wsc-room wsc-room--none ${state.sinAloj ? 'is-on' : ''}" data-room="" aria-pressed="${state.sinAloj}">
            <span class="wsc-room-main"><strong>${t('noStay')}</strong><small>${t('noStaySub')}</small></span>
          </button>
        </div>
      </div>` : ''}

      <div class="wsc-step">
        <h2><span>${state.accs.length ? 3 : 2}</span>${t('s3')}</h2>
        <form class="wsc-form" id="wsc-form" novalidate>
          <div class="wsc-row">
            <label>${t('arrival')}<input type="date" name="llegada" min="${new Date().toISOString().slice(0, 10)}" value="${esc(state.form.llegada || '')}" required></label>
            <label>${t('people')}<input type="number" name="personas" min="1" max="30" value="${esc(state.form.personas || 1)}" required></label>
          </div>
          <label><span>${t('level')} · <a href="/niveles.html" target="_blank" rel="noopener">${t('levels')}</a></span>
            <select name="nivel">
              <option value="">${t('levelAny')}</option>
              ${[0, 1, 2, 3, 4, 5].map(n => `<option value="${t('levelOpt')} ${n}" ${state.form.nivel === `${t('levelOpt')} ${n}` ? 'selected' : ''}>${t('levelOpt')} ${n}</option>`).join('')}
            </select>
          </label>
          <label>${t('name')}<input type="text" name="nombre" autocomplete="name" value="${esc(state.form.nombre || '')}" required></label>
          <div class="wsc-row">
            <label>${t('email')}<input type="email" name="email" autocomplete="email" value="${esc(state.form.email || '')}" required></label>
            <label>${t('phone')}<input type="tel" name="telefono" autocomplete="tel" placeholder="+34 …" value="${esc(state.form.telefono || '')}" required></label>
          </div>
          <label>${t('notes')}<textarea name="notas" rows="3" placeholder="${t('notesPh')}">${esc(state.form.notas || '')}</textarea></label>
          <input type="text" name="web" tabindex="-1" autocomplete="off" aria-hidden="true" class="wsc-hp">
        </form>
      </div>
    </div>

    <aside class="wsc-aside">
      <div class="wsc-summary">
        <h3>${t('summary')}</h3>
        <ul>
          <li><span>${t('pack')}</span><strong>${pr.p ? `${esc(tr(pr.p, 'name'))} · ${eur(pr.p.price)}` : t('none')}</strong></li>
          ${state.accs.length ? `<li><span>${t('stay')}</span><strong>${pr.h ? `${esc(pr.h.r.name)}${pr.p ? ` · ${eur(pr.estancia)}` : ''}` : state.sinAloj ? t('noStay') : t('none')}</strong></li>` : ''}
          ${pr.h && pr.p ? `<li class="wsc-sum-detail"><span></span><small>${noches} ${noches === 1 ? t('night') : t('nights')} × ${eur(pr.h.r.price_per_night)} · ${esc(pr.h.a.name)}</small></li>` : ''}
        </ul>
        <div class="wsc-sum-pp"><span>${t('perPerson')}</span><strong>${pr.p ? eur(pr.porPersona) : t('none')}</strong></div>
        ${pr.p && pr.personas > 1 ? `<div class="wsc-sum-total"><span>${t('total')} · ${pr.personas} ${t('persons')}</span><strong>${eur(pr.total)}</strong></div>` : ''}
        <button type="button" class="btn btn-primary wsc-send" id="wsc-send">${t('send')}</button>
        <p class="wsc-nopay">${t('noPay')}</p>
      </div>
    </aside>
  </section>`;
  conectar();
}

function avisar(msg) {
  let el = document.querySelector('.cart-toast');
  if (!el) { el = document.createElement('div'); el.className = 'cart-toast'; document.body.appendChild(el); }
  el.textContent = msg; el.classList.add('show');
  clearTimeout(el._timer); el._timer = setTimeout(() => el.classList.remove('show'), 3500);
}

function leerForm() {
  const f = root.querySelector('#wsc-form');
  if (f) state.form = Object.fromEntries(new FormData(f));
}

function conectar() {
  root.querySelectorAll('[data-pack]').forEach(b => b.addEventListener('click', () => {
    leerForm(); state.packId = b.dataset.pack; pintar();
  }));
  root.querySelectorAll('[data-room]').forEach(b => b.addEventListener('click', () => {
    leerForm();
    state.roomId = b.dataset.room || null;
    state.sinAloj = !b.dataset.room;
    pintar();
  }));
  root.querySelector('[name="personas"]')?.addEventListener('input', () => { leerForm(); actualizarTotal(); });
  root.querySelectorAll('[data-gallery]').forEach(g => {
    const track = g.querySelector('.wsc-gallery-track');
    const n = track.children.length; let i = 0;
    const ir = (d) => { i = (i + d + n) % n; track.style.transform = `translateX(-${i * 100}%)`; const c = g.querySelector('.wsc-gal-count'); if (c) c.textContent = `${i + 1} / ${n}`; };
    g.querySelector('.prev')?.addEventListener('click', () => ir(-1));
    g.querySelector('.next')?.addEventListener('click', () => ir(1));
  });
  root.querySelector('#wsc-send')?.addEventListener('click', enviar);
}

// Cambiar nº de personas no repinta (no se pierde el foco): solo el total.
function actualizarTotal() {
  const pr = precios();
  const box = root.querySelector('.wsc-summary');
  if (!box || !pr.p) return;
  let tot = box.querySelector('.wsc-sum-total');
  if (pr.personas > 1) {
    if (!tot) { box.querySelector('.wsc-sum-pp').insertAdjacentHTML('afterend', '<div class="wsc-sum-total"><span></span><strong></strong></div>'); tot = box.querySelector('.wsc-sum-total'); }
    tot.querySelector('span').textContent = `${t('total')} · ${pr.personas} ${t('persons')}`;
    tot.querySelector('strong').textContent = eur(pr.total);
  } else tot?.remove();
}

async function enviar(e) {
  leerForm();
  const f = state.form;
  const falta = !state.packId ? t('pack')
    : (state.accs.length && !state.roomId && !state.sinAloj) ? t('stay')
    : !f.llegada ? t('arrival') : !(Number(f.personas) >= 1) ? t('people')
    : !(f.nombre || '').trim() ? t('name') : !/^\S+@\S+\.\S+$/.test(f.email || '') ? t('email')
    : (String(f.telefono || '').replace(/\D/g, '').length < 6) ? t('phone') : null;
  if (falta) { avisar(t('missing') + falta.replace(/\s*\(.*\)$/, '')); return; }

  const btn = e.currentTarget;
  btn.disabled = true; btn.textContent = t('sending');
  try {
    const res = await fetch('/solicitud-surfcamp.php', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...f, pack: state.packId, habitacion: state.roomId || '', idioma: lang() }),
    });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(out.error || `Error ${res.status}`);
  } catch (err) {
    avisar(t('fail') + err.message);
    btn.disabled = false; btn.textContent = t('send');
    return;
  }
  state.enviado = true;
  root.innerHTML = `<section class="wsc-wrap wsc-wrap--done"><div class="wsc-done">
    <h2>${t('okTitle')}</h2><p>${t('okText')}</p>
    <a class="btn btn-primary" href="/">Waya Surf School</a></div></section>`;
  root.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function pintarHero() {
  document.querySelectorAll('[data-wsc]').forEach(el => { el.textContent = t(el.dataset.wsc); });
}

(async function init() {
  if (!root) return;
  pintarHero();
  root.innerHTML = '<div class="sc-loading"><span class="sc-spinner"></span></div>';
  await cargar();
  // Con un solo pack o una sola habitación, ya preseleccionado.
  if (state.packs.length === 1) state.packId = state.packs[0].id;
  pintar();
})();

document.addEventListener('wayaLanguageChange', () => { leerForm(); pintarHero(); pintar(); });
