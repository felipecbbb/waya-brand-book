/* Página ficha.html: formulario + contrato por enlace (sin cuenta ni pago). */
import { renderFichaPublica, valoresFicha } from '/lib/ficha-reserva.js';

const el = document.getElementById('ficha-reserva');
const aviso = (msg) => {
  let t = document.querySelector('.cart-toast');
  if (!t) { t = document.createElement('div'); t.className = 'cart-toast'; document.body.appendChild(t); }
  t.textContent = msg; t.classList.add('show');
  clearTimeout(t._timer); t._timer = setTimeout(() => t.classList.remove('show'), 3500);
};

// ?lang=en|de en el enlace, para mandarlo ya en el idioma del cliente.
const pedido = new URLSearchParams(location.search).get('lang');
if (['es', 'en', 'de'].includes(pedido)) {
  try { localStorage.setItem('siteLanguage', pedido); } catch {}
  // Que la cabecera y el pie también salgan en ese idioma.
  if (typeof window.setLanguage === 'function') window.setLanguage(pedido);
}

// Cambiar idioma desde el selector de la ficha: lo cambia en toda la web
// (cabecera incluida) vía i18n.js, que dispara wayaLanguageChange.
function cambiarIdioma(l) {
  if (typeof window.setLanguage === 'function') window.setLanguage(l);
  else { try { localStorage.setItem('siteLanguage', l); } catch {} pintar(); }
}

// Se repinta conservando lo ya escrito.
function pintar() {
  if (el.querySelector('.fr-done')) return;
  renderFichaPublica(el, { aviso, valores: valoresFicha(el), onIdioma: cambiarIdioma });
}
pintar();
document.addEventListener('wayaLanguageChange', pintar);
