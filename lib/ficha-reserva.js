/* ============================================================
   Formulario de reserva + contrato DESPUÉS del pago.

   La escuela prefiere que reservar sea rápido (sin preguntas antes de
   pagar): el calendario guarda aquí qué se reserva y, al volver de la
   pasarela, pago-ok.html muestra el formulario (lib/booking-form.js) con
   el contrato (lib/contrato.js) para rellenar y firmar.
   Si el cliente lo deja a medias, Mi cuenta le avisa hasta que lo envíe.
   ============================================================ */
import { supabase } from '/lib/supabase.js';
import { CONTRACT_VERSION, contractHtml, contractText, representativeHtml } from '/lib/contrato.js';
import { bookingFormHtml, wireBookingForm, readBookingForm, missingRequired, answersList, formText } from '/lib/booking-form.js';

const KEY = 'waya_ficha_pendiente';
const CADUCA_MS = 30 * 24 * 3600 * 1000;

const UI = {
  es: { title: 'Último paso: tu ficha de reserva', sub: 'Rellena tus datos y firma el contrato. Es obligatorio para hacer la clase.',
        send: 'Enviar y firmar', sending: 'Enviando…', accept: 'Marca la casilla para aceptar el contrato',
        sign: 'Firma escribiendo en «Firmado por»: nombre completo - DNI - fecha', fail: 'No se pudo enviar: ',
        doneTitle: '¡Todo listo!', doneText: 'Hemos recibido tu ficha y el contrato firmado. Te llega una copia por email. ¡Nos vemos en el agua! 🤙',
        banner: 'Te falta rellenar la ficha de tu reserva y firmar el contrato.', bannerCta: 'Rellenar ahora',
        signTitle: 'Último paso: firma el contrato', signSub: 'Ya tenemos tus datos de tu primera reserva. Para esta solo tienes que leer y firmar el contrato.',
        signSend: 'Firmar contrato', signDone: 'Hemos recibido el contrato firmado. Te llega una copia por email. ¡Nos vemos en el agua! 🤙',
        bannerSign: 'Te falta firmar el contrato de tu reserva.', bannerSignCta: 'Firmar ahora' },
  en: { title: 'Last step: your booking form', sub: 'Fill in your details and sign the contract. It is required to take the lesson.',
        send: 'Send and sign', sending: 'Sending…', accept: 'Tick the box to accept the contract',
        sign: 'Sign by typing in “Signed by”: full name - ID - date', fail: 'Could not send: ',
        doneTitle: 'All set!', doneText: 'We have received your form and signed contract. A copy is on its way to your email. See you in the water! 🤙',
        banner: 'You still need to fill in your booking form and sign the contract.', bannerCta: 'Fill it in now',
        signTitle: 'Last step: sign the contract', signSub: 'We already have your details from your first booking. For this one you only need to read and sign the contract.',
        signSend: 'Sign contract', signDone: 'We have received your signed contract. A copy is on its way to your email. See you in the water! 🤙',
        bannerSign: 'You still need to sign the contract for your booking.', bannerSignCta: 'Sign now' },
  de: { title: 'Letzter Schritt: dein Buchungsformular', sub: 'Fülle deine Daten aus und unterschreibe den Vertrag. Das ist Pflicht für den Kurs.',
        send: 'Senden und unterschreiben', sending: 'Wird gesendet…', accept: 'Hake das Kästchen an, um den Vertrag zu akzeptieren',
        sign: 'Unterschreibe im Feld „Unterzeichnet von“: Name - Ausweis - Datum', fail: 'Konnte nicht gesendet werden: ',
        doneTitle: 'Alles erledigt!', doneText: 'Wir haben dein Formular und den unterschriebenen Vertrag erhalten. Eine Kopie kommt per E-Mail. Wir sehen uns im Wasser! 🤙',
        banner: 'Du musst noch dein Buchungsformular ausfüllen und den Vertrag unterschreiben.', bannerCta: 'Jetzt ausfüllen',
        signTitle: 'Letzter Schritt: Vertrag unterschreiben', signSub: 'Deine Daten haben wir schon von deiner ersten Buchung. Diesmal musst du nur den Vertrag lesen und unterschreiben.',
        signSend: 'Vertrag unterschreiben', signDone: 'Wir haben deinen unterschriebenen Vertrag erhalten. Eine Kopie kommt per E-Mail. Wir sehen uns im Wasser! 🤙',
        bannerSign: 'Du musst noch den Vertrag für deine Buchung unterschreiben.', bannerSignCta: 'Jetzt unterschreiben' },
};
export function lang() {
  try { const l = (localStorage.getItem('siteLanguage') || 'es').slice(0, 2); return UI[l] ? l : 'es'; } catch { return 'es'; }
}
const u = (k) => UI[lang()][k];
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/* ---------- Reserva pendiente de ficha (localStorage) ---------- */
export function guardarFichaPendiente(ctx) {
  try { localStorage.setItem(KEY, JSON.stringify({ ...ctx, creada: Date.now(), pagada: false })); } catch {}
}
export function leerFichaPendiente() {
  try {
    const c = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (!c || Date.now() - c.creada > CADUCA_MS) return null;
    return c;
  } catch { return null; }
}
/** El cobro se confirmó: a partir de aquí la ficha es obligatoria. */
export function marcarFichaPagada() {
  const c = leerFichaPendiente();
  if (c) try { localStorage.setItem(KEY, JSON.stringify({ ...c, pagada: true })); } catch {}
}
export function borrarFichaPendiente() { try { localStorage.removeItem(KEY); } catch {} }

/* ---------- Valores que ya se saben ---------- */
function fichaInicial(ctx) {
  const ord = [...(ctx.bookings || [])].sort((a, b) => (a.date + a.time_start).localeCompare(b.date + b.time_start));
  const loc = { es: 'es-ES', en: 'en-GB', de: 'de-DE' }[lang()];
  const tipo = { privada: 'private', semiprivada: 'semiprivate', grupal: 'group', residente: 'group', kids: 'group' }[ctx.classType] || '';
  return {
    lesson_date: ord[0]?.date || '',
    lessons_dates: ord.length > 1 ? ord.map(b => new Date(b.date + 'T12:00:00').toLocaleDateString(loc, { day: 'numeric', month: 'long' })).join(', ') : '',
    lesson_time: ord[0]?.time_start?.slice(0, 5) || '',
    lesson_type: tipo,
    found: [],
  };
}

async function rellenarDesdePerfil(form) {
  const { data: { session } } = await supabase.auth.getSession();
  const user = session?.user;
  if (!user) return;
  let p = null;
  try { ({ data: p } = await supabase.from('profiles').select('full_name,last_name,phone,birth_date').eq('id', user.id).maybeSingle()); } catch {}
  const poner = (k, v) => { const el = form.querySelector(`[name="bf-${k}"]`); if (el && !el.value && v) el.value = v; };
  poner('name', p?.full_name);
  poner('surname', p?.last_name);
  poner('phone', p?.phone);
  poner('email', user.email);
  if (p?.birth_date) {
    const b = new Date(p.birth_date), n = new Date();
    let edad = n.getFullYear() - b.getFullYear();
    if (n < new Date(n.getFullYear(), b.getMonth(), b.getDate())) edad--;
    if (edad > 0) poner('age', String(edad));
  }
}

/* ---------- ¿Ya entregó la ficha completa alguna vez? ----------
   La primera compra pide el formulario entero + contrato. firmar-contrato.php
   apunta entonces en la cuenta (app_metadata.waya_ficha) que ya lo tenemos;
   desde ahí, cada compra nueva (bono o clase suelta) solo pide la firma. */
const FICHA_CACHE = 'waya_ficha_completa';
export async function tieneFichaCompleta() {
  try {
    const { data: { user } } = await supabase.auth.getUser();   // fresco, no el JWT cacheado
    if (!user) return false;
    const si = !!user.app_metadata?.waya_ficha;
    try { si ? localStorage.setItem(FICHA_CACHE, user.id) : localStorage.removeItem(FICHA_CACHE); } catch {}
    return si;
  } catch { return false; }
}

/* ---------- Pintar y enviar ---------- */
export async function renderFichaReserva(container, ctx, opts = {}) {
  const soloFirma = opts.forzarCompleta ? false : await tieneFichaCompleta();
  return soloFirma ? renderSoloFirma(container, ctx, opts) : renderCompleta(container, ctx, opts);
}

function bloqueFirma(L) {
  const ft = formText(L);
  return `
        <section class="bf-sec">
          <div class="cp-contract-text" tabindex="0">${contractHtml(L)}</div>
          <div class="bf-q" data-q="accept">
            <label class="bf-label">${ft.signAccept} <span class="bf-req">*</span></label>
            <label class="cp-contract-accept"><input type="checkbox" id="fr-accept"><span>${contractText(L).accept}</span></label>
          </div>
          <div class="bf-q" data-q="signed">
            <label class="bf-label">${ft.signBy} <span class="bf-req">*</span></label>
            <input class="bf-input" type="text" id="fr-signed">
          </div>
        </section>
        <section class="bf-sec">${representativeHtml(L)}</section>`;
}

function marcador(form) {
  return (key) => {
    const q = form.querySelector(`[data-q="${key}"]`);
    if (!q) return;
    q.classList.add('bf-q--error');
    q.scrollIntoView({ behavior: 'smooth', block: 'center' });
    q.querySelector('input, textarea')?.focus({ preventScroll: true });
    setTimeout(() => q.classList.remove('bf-q--error'), 2500);
  };
}

function datosReserva(ctx) {
  return {
    tipo: ctx.classType, clases: ctx.sessions, total: ctx.fullPrice,
    fechas: (ctx.bookings || []).map(b => ({ fecha: b.date, hora: b.time_start?.slice(0, 5), asistente: b.attendee })),
  };
}

async function enviar(cuerpo) {
  const { data: { session } } = await supabase.auth.getSession();
  const res = await fetch('/firmar-contrato.php', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session?.access_token || ''}` },
    body: JSON.stringify(cuerpo),
  });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(out.error || `Error ${res.status}`); e.codigo = out.codigo; throw e; }
  return out;
}

function pintarHecho(container, L, texto) {
  borrarFichaPendiente();
  container.innerHTML = `<div class="fr fr-done"><h2 class="fr-title">${u('doneTitle')}</h2><p class="fr-sub">${texto}</p>
      <a class="btn btn-primary" href="/mi-cuenta/#reservas">${esc({ es: 'Ver mis reservas', en: 'See my bookings', de: 'Meine Buchungen' }[L])}</a></div>`;
  container.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

/* Compras siguientes: solo el contrato y la firma. */
function renderSoloFirma(container, ctx, opts) {
  const { aviso = (m) => alert(m) } = opts;
  const L = lang();
  container.innerHTML = `
    <div class="fr">
      <h2 class="fr-title">${u('signTitle')}</h2>
      <p class="fr-sub">${u('signSub')}</p>
      <div class="bf">${bloqueFirma(L)}</div>
      <button class="btn btn-primary fr-send" id="fr-send">${u('signSend')}</button>
    </div>`;
  const form = container.querySelector('.fr');
  const marcar = marcador(form);

  form.querySelector('#fr-send').onclick = async (e) => {
    const acepta = form.querySelector('#fr-accept').checked;
    const firmado = form.querySelector('#fr-signed').value.trim();
    if (!acepta) { aviso(u('accept')); marcar('accept'); return; }
    if (firmado.length < 5) { aviso(u('sign')); marcar('signed'); return; }
    const btn = e.currentTarget;
    btn.disabled = true; btn.textContent = u('sending');
    try {
      await enviar({ modo: 'firma', acepta, firmado, version: CONTRACT_VERSION, idioma: L, contrato_html: contractHtml(L), reserva: datosReserva(ctx) });
    } catch (err) {
      // El servidor no encuentra ficha previa: se pide la completa.
      if (err.codigo === 'sin_ficha') return renderCompleta(container, ctx, opts);
      aviso(u('fail') + err.message);
      btn.disabled = false; btn.textContent = u('signSend');
      return;
    }
    pintarHecho(container, L, u('signDone'));
  };
}

/* Primera compra: formulario completo + contrato. */
function renderCompleta(container, ctx, { aviso = (m) => alert(m) } = {}) {
  const L = lang();
  const ft = formText(L);
  container.innerHTML = `
    <div class="fr">
      <h2 class="fr-title">${u('title')}</h2>
      <p class="fr-sub">${u('sub')}</p>
      ${bookingFormHtml(L, fichaInicial(ctx), bloqueFirma(L))}
      <button class="btn btn-primary fr-send" id="fr-send">${u('send')}</button>
    </div>`;

  const form = container.querySelector('.fr');
  wireBookingForm(form);
  rellenarDesdePerfil(form);
  const marcar = marcador(form);

  form.querySelector('#fr-send').onclick = async (e) => {
    const ficha = readBookingForm(form);
    const acepta = form.querySelector('#fr-accept').checked;
    const firmado = form.querySelector('#fr-signed').value.trim();
    const falta = missingRequired(L, ficha);
    if (falta) { aviso(ft.requiredField + falta.label); marcar(falta.key); return; }
    if (!acepta) { aviso(u('accept')); marcar('accept'); return; }
    if (firmado.length < 5) { aviso(u('sign')); marcar('signed'); return; }

    const btn = e.currentTarget;
    btn.disabled = true; btn.textContent = u('sending');
    try {
      await enviar({
        modo: 'completo', acepta, firmado,
        nombre: `${ficha.name} ${ficha.surname}`.trim(), documento: ficha.id_passport,
        respuestas: answersList(L, ficha), ficha,
        version: CONTRACT_VERSION, idioma: L, contrato_html: contractHtml(L),
        reserva: datosReserva(ctx),
      });
    } catch (err) {
      aviso(u('fail') + err.message);
      btn.disabled = false; btn.textContent = u('send');
      return;
    }
    // Que la sesión recoja el app_metadata.waya_ficha recién guardado.
    supabase.auth.refreshSession().catch(() => {});
    pintarHecho(container, L, u('doneText'));
  };
}

/* ---------- Ficha por ENLACE (ficha.html) ----------
   Sin cuenta ni pago: la escuela manda el enlace por WhatsApp cuando reserva a
   mano. ficha-publica.php crea o completa al cliente en el panel → Clientes. */
const UI_ENLACE = {
  es: { title: 'Ficha de reserva', sub: 'Rellena tus datos y firma el contrato antes de tu clase. Solo te lo pedimos una vez.',
        done: 'Hemos recibido tu ficha y el contrato firmado. Te llega una copia por email. ¡Nos vemos en el agua! 🤙' },
  en: { title: 'Booking form', sub: 'Fill in your details and sign the contract before your lesson. We only ask once.',
        done: 'We have received your form and signed contract. A copy is on its way to your email. See you in the water! 🤙' },
  de: { title: 'Buchungsformular', sub: 'Fülle deine Daten aus und unterschreibe den Vertrag vor deinem Kurs. Wir fragen nur einmal.',
        done: 'Wir haben dein Formular und den unterschriebenen Vertrag erhalten. Eine Kopie kommt per E-Mail. Wir sehen uns im Wasser! 🤙' },
};
export function renderFichaPublica(container, { aviso = (m) => alert(m), valores = null, onIdioma = null } = {}) {
  const L = lang();
  const ft = formText(L);
  const ue = UI_ENLACE[L];
  const idiomas = [['es', 'Español'], ['en', 'English'], ['de', 'Deutsch']];
  container.innerHTML = `
    <div class="fr">
      <div class="fr-langs" role="group" aria-label="Idioma / Language / Sprache">
        ${idiomas.map(([c, n]) => `<button type="button" class="fr-lang${c === L ? ' is-active' : ''}" data-lang="${c}" aria-pressed="${c === L}">${n}</button>`).join('')}
      </div>
      <h1 class="fr-title">${ue.title}</h1>
      <p class="fr-sub">${ue.sub}</p>
      ${bookingFormHtml(L, valores || { found: [] }, bloqueFirma(L))}
      <input type="text" name="web" id="fr-web" tabindex="-1" autocomplete="off" aria-hidden="true"
             style="position:absolute;left:-9999px;width:1px;height:1px;opacity:0">
      <button class="btn btn-primary fr-send" id="fr-send">${u('send')}</button>
    </div>`;
  const form = container.querySelector('.fr');
  wireBookingForm(form);
  const marcar = marcador(form);
  if (valores?._firmado) form.querySelector('#fr-signed').value = valores._firmado;
  form.querySelectorAll('.fr-lang').forEach(b => b.addEventListener('click', () => {
    if (b.dataset.lang !== L) onIdioma?.(b.dataset.lang);
  }));

  form.querySelector('#fr-send').onclick = async (e) => {
    const ficha = readBookingForm(form);
    const acepta = form.querySelector('#fr-accept').checked;
    const firmado = form.querySelector('#fr-signed').value.trim();
    const falta = missingRequired(L, ficha);
    if (falta) { aviso(ft.requiredField + falta.label); marcar(falta.key); return; }
    if (!acepta) { aviso(u('accept')); marcar('accept'); return; }
    if (firmado.length < 5) { aviso(u('sign')); marcar('signed'); return; }

    const btn = e.currentTarget;
    btn.disabled = true; btn.textContent = u('sending');
    try {
      const res = await fetch('/ficha-publica.php', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          acepta, firmado, ficha, web: form.querySelector('#fr-web').value,
          respuestas: answersList(L, ficha),
          version: CONTRACT_VERSION, idioma: L, contrato_html: contractHtml(L),
        }),
      });
      const out = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(out.error || `Error ${res.status}`);
    } catch (err) {
      aviso(u('fail') + err.message);
      btn.disabled = false; btn.textContent = u('send');
      return;
    }
    container.innerHTML = `<div class="fr fr-done"><h2 class="fr-title">${u('doneTitle')}</h2><p class="fr-sub">${ue.done}</p>
      <a class="btn btn-primary" href="/">${esc({ es: 'Ir a la web', en: 'Go to the website', de: 'Zur Website' }[L])}</a></div>`;
    container.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
}

/** Aviso para Mi cuenta si hay una reserva pagada sin ficha. */
/** Lo escrito en la ficha pública, para no perderlo al cambiar de idioma. */
export function valoresFicha(container) {
  const form = container.querySelector('.fr');
  if (!form || !form.querySelector('.bf')) return null;
  return { ...readBookingForm(form), _firmado: form.querySelector('#fr-signed')?.value || '' };
}

export function bannerFichaPendienteHtml() {
  const c = leerFichaPendiente();
  if (!c?.pagada) return '';
  // Si ya entregó la ficha alguna vez, solo le falta firmar (caché de tieneFichaCompleta).
  let firma = false;
  try { firma = !!localStorage.getItem(FICHA_CACHE); } catch {}
  return `<div class="fr-banner"><span>⚠️ ${u(firma ? 'bannerSign' : 'banner')}</span><a class="btn btn-primary" href="/pago-ok.html?ficha=1">${u(firma ? 'bannerSignCta' : 'bannerCta')}</a></div>`;
}
