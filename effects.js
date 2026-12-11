'use strict';
/* Efectos visuales: parallax, ondas al tocar, anillo de toque, partículas,
   números animados, vibración (iPhone con iOS 18+) e indicador de pestañas. */
(function () {
  const root = document.documentElement;
  const reducir = matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ---------- Parallax: publica el desplazamiento en --sy ---------- */
  let pendiente = false;
  function alDesplazar() {
    if (pendiente) return;
    pendiente = true;
    requestAnimationFrame(() => {
      const y = Math.max(0, window.scrollY);
      root.style.setProperty('--sy', y.toFixed(1));
      root.style.setProperty('--compacto', Math.min(1, y / 70).toFixed(3));
      pendiente = false;
    });
  }
  if (!reducir) window.addEventListener('scroll', alDesplazar, { passive: true });
  alDesplazar();

  /* ---------- Aparición de tarjetas al entrar en pantalla ---------- */
  const io = 'IntersectionObserver' in window ? new IntersectionObserver(entradas => {
    entradas.forEach(e => { if (e.isIntersecting) { e.target.classList.add('visible'); io.unobserve(e.target); } });
  }, { rootMargin: '0px 0px -8% 0px' }) : null;
  function revelar(contenedor) {
    if (!io || reducir) return;
    (contenedor || document).querySelectorAll('.card, .stats, .totales-fijos').forEach(el => {
      if (el.classList.contains('visible')) return;
      el.classList.add('revelar');
      io.observe(el);
    });
  }

  /* ---------- Vibración háptica ----------
     Safari no soporta navigator.vibrate; en iOS 18+ un interruptor nativo
     (<input type=checkbox switch>) produce un toque háptico al activarse. */
  let interruptor = null;
  function vibrar() {
    if (navigator.vibrate) { navigator.vibrate(12); return; }
    try {
      if (!interruptor) {
        const lbl = document.createElement('label');
        lbl.setAttribute('aria-hidden', 'true');
        lbl.style.cssText = 'position:fixed;left:-100px;top:0;opacity:0;pointer-events:none';
        interruptor = document.createElement('input');
        interruptor.type = 'checkbox';
        interruptor.setAttribute('switch', '');
        interruptor.tabIndex = -1;
        lbl.appendChild(interruptor);
        document.body.appendChild(lbl);
      }
      interruptor.parentElement.click();
    } catch { /* sin vibración */ }
  }

  /* ---------- Onda dentro del elemento tocado ---------- */
  const TOCABLES = '.btn, .btn-pago, .btn-tema, .item, .fab, .tabs button, .flecha, .mini.ingreso, .seg span, .sync-pill, .rapidos button';
  document.addEventListener('pointerdown', e => {
    if (reducir) return;
    const el = e.target.closest(TOCABLES);
    if (el) {
      const r = el.getBoundingClientRect();
      const d = Math.max(r.width, r.height) * 2.2;
      const o = document.createElement('span');
      o.className = 'onda';
      o.style.setProperty('--d', d + 'px');
      o.style.setProperty('--x', (e.clientX - r.left) + 'px');
      o.style.setProperty('--y', (e.clientY - r.top) + 'px');
      el.appendChild(o);
      o.addEventListener('animationend', () => o.remove());
    }
    // Anillo en el punto exacto del toque (en toda la pantalla, menos al escribir)
    if (!e.target.closest('input, textarea')) {
      const t = document.createElement('span');
      t.className = 'tap';
      t.style.left = e.clientX + 'px';
      t.style.top = e.clientY + 'px';
      document.getElementById('taps').appendChild(t);
      t.addEventListener('animationend', () => t.remove());
    }
  }, { passive: true });

  /* ---------- Explosión de partículas ---------- */
  const COLORES = ['#7c3aed', '#db2777', '#f97316', '#06b6d4', '#22c55e', '#facc15'];
  function explosion(x, y, n = 22) {
    if (reducir) return;
    for (let i = 0; i < n; i++) {
      const p = document.createElement('span');
      p.className = 'chispa' + (i % 4 === 0 ? ' moneda' : '');
      const ang = Math.random() * Math.PI * 2;
      const dist = 60 + Math.random() * 110;
      p.style.setProperty('--x', x + 'px');
      p.style.setProperty('--y', y + 'px');
      p.style.setProperty('--dx', Math.cos(ang) * dist + 'px');
      p.style.setProperty('--dy', Math.sin(ang) * dist - 40 + 'px');
      p.style.setProperty('--r', (Math.random() * 720 - 360) + 'deg');
      p.style.setProperty('--c', COLORES[i % COLORES.length]);
      p.style.animationDelay = Math.random() * 60 + 'ms';
      document.body.appendChild(p);
      p.addEventListener('animationend', () => p.remove());
    }
  }
  function explosionEn(el) {
    const r = (el || document.body).getBoundingClientRect();
    explosion(r.left + r.width / 2, r.top + r.height / 2);
  }

  /* ---------- Números que cuentan hasta su valor ---------- */
  function contar(el, valor, formato) {
    const desde = Number(el.dataset.v ?? 0);
    el.dataset.v = valor;
    if (reducir || desde === valor || document.hidden) { el.textContent = formato(valor); return; }
    const t0 = performance.now(), dur = 700;
    cancelAnimationFrame(el._raf);
    const paso = t => {
      const k = Math.min(1, (t - t0) / dur);
      const e = 1 - Math.pow(1 - k, 4);
      el.textContent = formato(Math.round(desde + (valor - desde) * e));
      if (k < 1) el._raf = requestAnimationFrame(paso);
    };
    el._raf = requestAnimationFrame(paso);
  }

  /* ---------- Indicador deslizante de pestañas ---------- */
  function moverIndicador() {
    const tabs = document.getElementById('tabs');
    const act = tabs && tabs.querySelector('button.activa');
    const ind = document.getElementById('indicador');
    if (!act || !ind) return;
    ind.style.width = act.offsetWidth + 'px';
    ind.style.transform = `translateX(${act.offsetLeft}px)`;
  }
  window.addEventListener('resize', moverIndicador);

  /* ---------- Sacudir un campo con error ---------- */
  function sacudir(el) {
    el.classList.remove('sacudir'); void el.offsetWidth; el.classList.add('sacudir');
    el.addEventListener('animationend', () => el.classList.remove('sacudir'), { once: true });
  }

  /* ---------- Cursor (PC): luz que sigue al mouse y brillo sobre lo que tocas ----------
     Solo en dispositivos con mouse; en el teléfono no hace nada. */
  const BRILLA = '.btn, .btn-pago, .btn-tema, .item, .fab, .flecha, .mini.ingreso, .seg span, .sync-pill, .rapidos button, .card, .hero-card, .totales-fijos > div, .tabs';
  if (!reducir && matchMedia('(hover: hover) and (pointer: fine)').matches) {
    root.classList.add('con-mouse');
    const foco = document.createElement('div');
    foco.className = 'foco';
    foco.setAttribute('aria-hidden', 'true');
    const halo = document.createElement('div');
    halo.className = 'halo-cursor';
    document.body.append(foco);
    document.querySelector('.fondo')?.append(halo);
    let x = innerWidth / 2, y = innerHeight / 3, tx = x, ty = y, raf = 0, actual = null;
    const paso = () => {
      // El halo de fondo va un poco atrasado: se siente como una luz que flota.
      x += (tx - x) * .18; y += (ty - y) * .18;
      foco.style.transform = `translate3d(${tx}px, ${ty}px, 0)`;
      halo.style.transform = `translate3d(${x}px, ${y}px, 0)`;
      raf = Math.abs(tx - x) + Math.abs(ty - y) > .5 ? requestAnimationFrame(paso) : 0;
    };
    document.addEventListener('pointermove', e => {
      if (e.pointerType !== 'mouse') return;
      tx = e.clientX; ty = e.clientY;
      root.classList.add('cursor-dentro');
      if (!raf) raf = requestAnimationFrame(paso);
      const el = e.target.closest(BRILLA);
      if (el !== actual) { if (actual) actual.classList.remove('iluminado'); actual = el; }
      if (el) {
        if (!el.querySelector(':scope > .brillo')) {
          const b = document.createElement('span');
          b.className = 'brillo'; b.setAttribute('aria-hidden', 'true');
          el.appendChild(b);
        }
        const r = el.getBoundingClientRect();
        el.style.setProperty('--mx', (e.clientX - r.left) + 'px');
        el.style.setProperty('--my', (e.clientY - r.top) + 'px');
        el.classList.add('iluminado');
      }
    }, { passive: true });
    document.documentElement.addEventListener('mouseleave', () => {
      root.classList.remove('cursor-dentro');
      if (actual) { actual.classList.remove('iluminado'); actual = null; }
    });
  }

  window.efectos = { vibrar, explosion, explosionEn, contar, moverIndicador, revelar, sacudir, reducir };
})();
