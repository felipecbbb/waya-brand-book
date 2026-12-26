/* ============================================================
   home-v2.js — movimiento del rediseño de la home
   · palabra rotativa del hero
   · índice de planes que cambia la foto del escenario
   · tira de fotos que se desliza con el scroll
   · apertura circular de surfcamps ligada al scroll
   Respeta prefers-reduced-motion (todo queda estático y legible).
   ============================================================ */
(function () {
  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function clamp(v, a, b) { return Math.min(b, Math.max(a, v)); }

  /* ---------- Palabra rotativa ---------- */
  function initRotator() {
    var words = Array.prototype.slice.call(document.querySelectorAll('.wh-rotator-word'));
    if (words.length < 2 || reduce) return;
    var i = 0;
    setInterval(function () {
      var cur = words[i];
      i = (i + 1) % words.length;
      cur.classList.remove('is-active');
      cur.classList.add('is-leaving');
      words[i].classList.add('is-active');
      setTimeout(function () { cur.classList.remove('is-leaving'); }, 600);
    }, 2400);
  }

  /* ---------- Índice → escenario ---------- */
  function initIndex() {
    var list = document.querySelector('[data-index]');
    var img = document.querySelector('[data-index-img]');
    if (!list || !img) return;
    var links = Array.prototype.slice.call(list.querySelectorAll('a[data-img]'));
    // precarga para que el cambio sea instantáneo
    links.forEach(function (a) { var p = new Image(); p.src = a.getAttribute('data-img'); });
    var current = img.getAttribute('src');
    function show(a) {
      links.forEach(function (l) { l.classList.toggle('is-active', l === a); });
      var src = a.getAttribute('data-img');
      if (src === current) return;
      current = src;
      if (reduce) { img.src = src; return; }
      img.classList.add('is-fading');
      setTimeout(function () { img.src = src; img.classList.remove('is-fading'); }, 220);
    }
    links.forEach(function (a) {
      a.addEventListener('mouseenter', function () { show(a); });
      a.addEventListener('focus', function () { show(a); });
    });
  }

  /* ---------- Scroll: tira de fotos + apertura ---------- */
  function initScroll() {
    if (reduce) return;
    var film = document.querySelector('[data-film]');
    var ap = document.querySelector('[data-aperture]');
    var media = ap && ap.querySelector('[data-aperture-media]');
    var copy = ap && ap.querySelector('[data-aperture-copy]');
    var ticking = false;

    function update() {
      ticking = false;
      var vh = window.innerHeight;

      if (film) {
        var r = film.getBoundingClientRect();
        if (r.bottom > -100 && r.top < vh + 100) {
          var p = (vh - r.top) / (vh + r.height);           // 0..1 mientras cruza
          var max = Math.max(0, film.scrollWidth - window.innerWidth);
          film.style.transform = 'translate3d(' + (-p * max * 0.9) + 'px,0,0)';
        }
      }

      if (ap && media) {
        var a = ap.getBoundingClientRect();
        var total = a.height - vh;
        var q = clamp(-a.top / (total || 1), 0, 1);          // 0..1 durante el tramo fijo
        var radius = 17 + Math.pow(q, 1.4) * 58;             // 17% → 75% (cubre la pantalla)
        media.style.setProperty('--r', radius.toFixed(2) + '%');
        media.style.setProperty('--shade', clamp((q - 0.55) / 0.3, 0, 1).toFixed(2));
        if (copy) copy.classList.toggle('is-in', q > 0.72);
      }
    }

    window.addEventListener('scroll', function () {
      if (!ticking) { window.requestAnimationFrame(update); ticking = true; }
    }, { passive: true });
    window.addEventListener('resize', update);
    update();
  }

  function init() { initRotator(); initIndex(); initScroll(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
