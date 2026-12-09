'use strict';
/* Mi gastación — app web instalable (PWA).
   Datos: localStorage (fuente local) + sincronización opcional con Google Sheets vía Apps Script. */

const DATA_KEY = 'gq_data_v1';
const CFG_KEY = 'gq_cfg_v1';
const COLECCIONES = ['gastos', 'ingresos', 'fijos'];
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const DIAS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];

const fmtCOP = new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', minimumFractionDigits: 0, maximumFractionDigits: 0 });
const fmtNum = new Intl.NumberFormat('es-CO', { maximumFractionDigits: 0 });
const cop = n => fmtCOP.format(Math.round(n || 0));
const $ = s => document.querySelector(s);

/* ---------------- Fechas y quincenas ---------------- */
const pad = n => String(n).padStart(2, '0');
const hoyStr = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const diasMes = (y, m) => new Date(y, m, 0).getDate(); // m: 1-12

function periodoDe(fecha) {
  const [y, m, d] = fecha.split('-').map(Number);
  return `${y}-${pad(m)}-Q${d <= 15 ? 1 : 2}`;
}
function parseP(p) {
  const r = /^(\d{4})-(\d{2})-Q([12])$/.exec(p);
  return { y: +r[1], m: +r[2], q: +r[3] };
}
function rango(p) {
  const { y, m, q } = parseP(p);
  const dIni = q === 1 ? 1 : 16, dFin = q === 1 ? 15 : diasMes(y, m);
  return { y, m, q, dIni, dFin, ini: `${y}-${pad(m)}-${pad(dIni)}`, fin: `${y}-${pad(m)}-${pad(dFin)}` };
}
function moverP(p, delta) {
  const { y, m, q } = parseP(p);
  const idx = (y * 12 + (m - 1)) * 2 + (q - 1) + delta;
  const mi = Math.floor(idx / 2);
  return `${Math.floor(mi / 12)}-${pad((mi % 12) + 1)}-Q${(idx % 2) + 1}`;
}
const etiqueta = p => { const r = rango(p); return `${r.dIni}–${r.dFin} ${MESES[r.m - 1]} ${r.y}`; };
const corta = p => { const r = rango(p); return `${r.q === 1 ? '1ª' : '2ª'} ${MESES[r.m - 1]}`; };
function diaLargo(fecha) {
  const [y, m, d] = fecha.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  const h = hoyStr();
  if (fecha === h) return 'Hoy';
  const ayer = new Date(); ayer.setDate(ayer.getDate() - 1);
  if (fecha === `${ayer.getFullYear()}-${pad(ayer.getMonth() + 1)}-${pad(ayer.getDate())}`) return 'Ayer';
  return `${DIAS[dt.getDay()]} ${d} ${MESES[m - 1]}`;
}

/* ---------------- Estado ---------------- */
const uid = p => `${p}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

function cargar(key, def) {
  try { return Object.assign(def, JSON.parse(localStorage.getItem(key) || '{}')); } catch { return def; }
}
let db = cargar(DATA_KEY, { gastos: [], ingresos: [], fijos: [] });
let cfg = cargar(CFG_KEY, { url: '', lastSync: 0, dirty: false, error: '', cambios: 0 });
COLECCIONES.forEach(k => { if (!Array.isArray(db[k])) db[k] = []; });

const guardarDB = () => localStorage.setItem(DATA_KEY, JSON.stringify(db));
const guardarCfg = () => localStorage.setItem(CFG_KEY, JSON.stringify(cfg));
const vivos = arr => arr.filter(x => !x.deleted);

let actual = periodoDe(hoyStr());
let viendo = actual;
let vista = 'inicio';
let ultimaListaAnimada = '';
let recienId = null;
const FX = window.efectos || { contar: (el, v, f) => { el.textContent = f(v); }, vibrar() {}, explosion() {}, explosionEn() {}, moverIndicador() {}, revelar() {}, sacudir() {} };

function marcarCambio() {
  cfg.dirty = true; cfg.cambios = (cfg.cambios || 0) + 1; guardarCfg();
  programarSync();
}

function upsert(col, obj) {
  obj.updatedAt = Date.now();
  obj.deleted = !!obj.deleted;
  const arr = db[col];
  const i = arr.findIndex(x => x.id === obj.id);
  if (i >= 0) arr[i] = Object.assign({}, arr[i], obj); else arr.push(obj);
  guardarDB();
  marcarCambio();
}
const borrar = (col, id) => upsert(col, { id, deleted: true });

/* ---------------- Gastos fijos ---------------- */
// Crea (una sola vez por quincena) los gastos de los fijos que aplican a la quincena actual.
// Usan un id determinista para no duplicarse entre dispositivos, y updatedAt=1 para que
// cualquier versión ya guardada en Google Sheets (editada o borrada) tenga prioridad.
function aplicaA(f, p) { return f.mitad === 'ambas' || f.mitad === String(parseP(p).q); }
function aplicarFijos() {
  const p = actual, r = rango(p);
  let creados = 0;
  for (const f of vivos(db.fijos)) {
    if (!aplicaA(f, p)) continue;
    const id = `fx_${f.id}_${p}`;
    if (db.gastos.some(g => g.id === id)) continue;
    db.gastos.push({ id, fecha: r.ini, monto: Number(f.monto) || 0, nota: f.nombre, fijoId: f.id, updatedAt: 1, deleted: false });
    creados++;
  }
  if (creados) { guardarDB(); marcarCambio(); }
}

/* ---------------- Cálculos ---------------- */
function gastosDe(p) {
  const r = rango(p);
  return vivos(db.gastos).filter(g => g.fecha >= r.ini && g.fecha <= r.fin);
}
function ingresoDe(p) {
  return vivos(db.ingresos).filter(i => i.periodo === p).reduce((s, i) => s + (Number(i.monto) || 0), 0);
}
function resumenDe(p) {
  const gs = gastosDe(p);
  const fijos = gs.filter(g => g.fijoId).reduce((s, g) => s + (Number(g.monto) || 0), 0);
  const otros = gs.filter(g => !g.fijoId).reduce((s, g) => s + (Number(g.monto) || 0), 0);
  const ingreso = ingresoDe(p);
  return { p, gs, fijos, otros, total: fijos + otros, ingreso, saldo: ingreso - fijos - otros };
}

/* ---------------- Render ---------------- */
function esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

function render() {
  actual = periodoDe(hoyStr());
  if (vista === 'inicio') renderInicio();
  if (vista === 'fijos') renderFijos();
  if (vista === 'graficos') renderGraficos();
  if (vista === 'ajustes') renderAjustes();
  renderEstado();
}

function renderInicio() {
  const r = resumenDe(viendo);
  $('#pLbl').innerHTML = `${etiqueta(viendo)}<small class="${viendo === actual ? '' : 'otra'}">${viendo === actual ? 'Quincena actual' : 'Toca para volver a la actual'}</small>`;
  $('#pSig').disabled = viendo === actual;
  $('#pSig').style.visibility = viendo === actual ? 'hidden' : 'visible';

  const ri = $('#rIngreso');
  if (r.ingreso > 0) { ri.classList.remove('vacio'); FX.contar(ri, r.ingreso, cop); }
  else { ri.textContent = '＋ Agregar'; ri.dataset.v = 0; ri.classList.add('vacio'); }
  FX.contar($('#rGastado'), r.total, cop);
  const hero = $('#rDisp');
  FX.contar(hero, r.saldo, cop);
  hero.classList.toggle('neg', r.saldo < 0);

  const pct = r.ingreso > 0 ? (r.total / r.ingreso) * 100 : (r.total > 0 ? 100 : 0);
  const barra = $('#rBarra');
  barra.style.width = Math.min(100, pct) + '%';
  barra.className = pct > 100 ? 'excedido' : pct >= 85 ? 'alto' : '';
  barra.parentElement.setAttribute('aria-valuenow', Math.round(pct));
  $('#rSub').textContent = r.ingreso > 0
    ? `${Math.round(pct)}% del ingreso · Fijos ${cop(r.fijos)} · Otros ${cop(r.otros)}`
    : `Agrega tu ingreso para ver cuánto te queda · Fijos ${cop(r.fijos)} · Otros ${cop(r.otros)}`;

  $('#nGastos').textContent = r.gs.length ? `${r.gs.length}` : '';
  const lista = $('#lista');
  // Animación de entrada solo al cambiar de quincena o de pestaña, no en cada guardado
  const claveLista = `${vista}|${viendo}`;
  lista.classList.toggle('anim', claveLista !== ultimaListaAnimada);
  ultimaListaAnimada = claveLista;
  if (!r.gs.length) {
    lista.innerHTML = `<div class="vacio-lista"><span class="emoji">🪙</span>Aún no hay gastos en esta quincena.<br>Toca ＋ para agregar uno.</div>`;
    return;
  }
  const orden = [...r.gs].sort((a, b) => b.fecha.localeCompare(a.fecha) || (b.creado || b.updatedAt) - (a.creado || a.updatedAt));
  let html = '', diaAct = '', i = 0;
  const porDia = {};
  orden.forEach(g => { porDia[g.fecha] = (porDia[g.fecha] || 0) + (Number(g.monto) || 0); });
  for (const g of orden) {
    if (g.fecha !== diaAct) {
      diaAct = g.fecha;
      html += `<div class="dia" style="--i:${Math.min(i++, 14)}"><span>${diaLargo(g.fecha)}</span><span>${cop(porDia[g.fecha])}</span></div>`;
    }
    const desc = g.nota ? esc(g.nota) : '<span class="sin">Gasto</span>';
    const rec = g.id === recienId ? ' recien' : '';
    html += `<button class="item${rec}" data-id="${esc(g.id)}" type="button" style="--i:${Math.min(i++, 14)}">${avatar(g)}<span class="desc">${desc}${g.fijoId ? '<span class="badge">Fijo</span>' : ''}</span><span class="m">${cop(g.monto)}</span></button>`;
  }
  lista.innerHTML = html;
  recienId = null;
}

/* Avatar de color con la inicial de la descripción (el color sale del texto, siempre el mismo) */
const AV = ['linear-gradient(135deg,#7c3aed,#a855f7)', 'linear-gradient(135deg,#db2777,#f472b6)', 'linear-gradient(135deg,#ea580c,#fb923c)',
  'linear-gradient(135deg,#0891b2,#22d3ee)', 'linear-gradient(135deg,#059669,#34d399)', 'linear-gradient(135deg,#4f46e5,#818cf8)'];
function avatar(g) {
  if (g.fijoId) return `<span class="avatar" style="--av:linear-gradient(135deg,#1d4ed8,#257de0)" aria-hidden="true">↻</span>`;
  const t = (g.nota || '').trim();
  let h = 0; for (const c of t.toLowerCase()) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const letra = t ? esc(t[0].toUpperCase()) : '$';
  return `<span class="avatar" style="--av:${AV[h % AV.length]}" aria-hidden="true">${letra}</span>`;
}

function renderFijos() {
  const fs = vivos(db.fijos).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  const t1 = fs.filter(f => f.mitad !== '2').reduce((s, f) => s + Number(f.monto || 0), 0);
  const t2 = fs.filter(f => f.mitad !== '1').reduce((s, f) => s + Number(f.monto || 0), 0);
  $('#totFijos').innerHTML = `<div><span class="lbl">1ª quincena</span><span class="val">${cop(t1)}</span></div><div><span class="lbl">2ª quincena</span><span class="val">${cop(t2)}</span></div>`;
  const etq = { '1': '1ª quincena (1–15)', '2': '2ª quincena (16–fin)', ambas: 'Ambas quincenas' };
  $('#listaFijos').innerHTML = fs.length
    ? fs.map((f, i) => `<button class="item" data-fijo="${esc(f.id)}" type="button" style="--i:${i}"><span class="avatar" style="--av:linear-gradient(135deg,#1d4ed8,#257de0)" aria-hidden="true">${esc(f.nombre.trim()[0] || '↻').toUpperCase()}</span><span class="desc">${esc(f.nombre)}<span class="det">${etq[f.mitad] || ''}</span></span><span class="m">${cop(f.monto)}</span></button>`).join('')
    : `<div class="vacio-lista"><span class="emoji">🏠</span>No tienes gastos fijos.<br>Agrega el arriendo, servicios, suscripciones…</div>`;
  const lf = $('#listaFijos');
  lf.classList.toggle('anim', ultimaListaAnimada !== 'fijos');
  ultimaListaAnimada = 'fijos';
}

/* --- Gráfico de barras apiladas (fijos + otros) con línea de ingreso --- */
let selBarra = null, animarBarras = true;
function renderGraficos() {
  const N = 6;
  const ps = []; for (let i = N - 1; i >= 0; i--) ps.push(moverP(actual, -i));
  const rs = ps.map(resumenDe);
  const max = Math.max(1, ...rs.map(r => Math.max(r.total, r.ingreso)));
  const paso = escalaBonita(max);
  const top = Math.ceil(max / paso) * paso;

  const W = 340, H = 210, L = 44, R = 6, T = 10, B = 26;
  const pw = W - L - R, ph = H - T - B;
  const banda = pw / N, bw = Math.min(24, banda * 0.5);
  const y = v => T + ph - (v / top) * ph;
  let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Gasto por quincena, últimas ${N} quincenas">`;
  for (let v = 0; v <= top + 1; v += paso) {
    s += `<line class="grid" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/>`;
    s += `<text class="eje" x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${abrev(v)}</text>`;
  }
  s += `<g class="barras${animarBarras ? '' : ' quietas'}">`;
  rs.forEach((r, i) => {
    s += `<g style="--i:${i}">`;
    const cx = L + banda * i + banda / 2, x = cx - bw / 2;
    const hF = (r.fijos / top) * ph, hO = (r.otros / top) * ph;
    const gap = hF > 0 && hO > 0 ? 2 : 0;
    // Fijos en la base (esquinas cuadradas en la base, redondeadas arriba si es el segmento superior)
    if (hF > 0) s += barraPath(x, y(0) - hF, bw, hF, hO > 0 ? 0 : 4, 'f1');
    if (hO > 0) s += barraPath(x, y(0) - hF - hO, bw, Math.max(0, hO - gap), 4, 'f2');
    s += `</g>`;
    if (r.ingreso > 0) s += `<line class="ing" x1="${cx - banda * 0.42}" x2="${cx + banda * 0.42}" y1="${y(r.ingreso)}" y2="${y(r.ingreso)}"/>`;
    s += `<text class="eje${r.p === actual ? ' act' : ''}" x="${cx}" y="${H - 8}" text-anchor="middle">${corta(r.p)}</text>`;
    s += `<rect class="hit${selBarra === r.p ? ' sel' : ''}" data-p="${r.p}" x="${L + banda * i}" y="${T}" width="${banda}" height="${ph + B}" rx="6"/>`;
  });
  s += `</g></svg>`;
  $('#grafico').innerHTML = s;
  animarBarras = false;
  FX.revelar($('#v-graficos'));
  mostrarTip(selBarra ? rs.find(r => r.p === selBarra) : null);

  // Estadísticas
  const conDatos = rs.filter(r => r.total > 0);
  const prom = conDatos.length ? conDatos.reduce((a, r) => a + r.total, 0) / conDatos.length : 0;
  const act = rs[N - 1], ant = rs[N - 2];
  let cambio = '—', cls = '';
  if (ant.total > 0) {
    const c = ((act.total - ant.total) / ant.total) * 100;
    cambio = `${c > 0 ? '▲ +' : c < 0 ? '▼ ' : ''}${Math.round(c)}%`;
    cls = c > 0 ? 'up' : c < 0 ? 'down' : '';
  }
  $('#stats').innerHTML = `
    <div class="card"><span class="lbl">Promedio por quincena</span><span class="val">${cop(prom)}</span></div>
    <div class="card"><span class="lbl">Vs. quincena anterior</span><span class="val ${cls}">${cambio}</span><span class="lbl">la actual va en curso</span></div>`;

  // Tabla (todas las quincenas con datos, más recientes primero)
  const set = new Set([actual]);
  vivos(db.gastos).forEach(g => set.add(periodoDe(g.fecha)));
  vivos(db.ingresos).forEach(i => set.add(i.periodo));
  const todas = [...set].filter(p => p <= actual).sort().reverse().slice(0, 24).map(resumenDe);
  $('#tabla').innerHTML = `<thead><tr><th>Quincena</th><th>Ingreso</th><th>Gastado</th><th>Saldo</th></tr></thead><tbody>` +
    todas.map(r => `<tr><td>${corta(r.p)} ${parseP(r.p).y}</td><td>${r.ingreso ? cop(r.ingreso) : '—'}</td><td>${cop(r.total)}</td><td class="${r.saldo < 0 ? 'neg' : ''}">${r.ingreso ? cop(r.saldo) : '—'}</td></tr>`).join('') +
    `</tbody>`;
}
function barraPath(x, yTop, w, h, rTop, cls) {
  if (h <= 0) return '';
  const r = Math.min(rTop, h, w / 2);
  const yb = yTop + h;
  return `<path class="${cls}" d="M${x},${yb} L${x},${yTop + r} Q${x},${yTop} ${x + r},${yTop} L${x + w - r},${yTop} Q${x + w},${yTop} ${x + w},${yTop + r} L${x + w},${yb} Z"/>`;
}
function escalaBonita(max) {
  const bruto = max / 4, mag = Math.pow(10, Math.floor(Math.log10(bruto)));
  for (const k of [1, 2, 2.5, 5, 10]) if (k * mag >= bruto) return k * mag;
  return 10 * mag;
}
function abrev(v) {
  if (v >= 1e6) return `${new Intl.NumberFormat('es-CO', { maximumFractionDigits: 2 }).format(v / 1e6)} M`;
  if (v >= 1e3) return `${fmtNum.format(Math.round(v / 1e3))} mil`;
  return fmtNum.format(v);
}
function mostrarTip(r) {
  const tip = $('#tip');
  if (!r) { tip.hidden = true; return; }
  tip.hidden = false;
  tip.innerHTML = `<b>${etiqueta(r.p)}</b>
    <div class="r"><span><i style="background:var(--series-1)"></i>Fijos</span><span>${cop(r.fijos)}</span></div>
    <div class="r"><span><i style="background:var(--series-2)"></i>Otros gastos</span><span>${cop(r.otros)}</span></div>
    <div class="r"><span>Total gastado</span><span>${cop(r.total)}</span></div>
    <div class="r"><span>Ingreso</span><span>${r.ingreso ? cop(r.ingreso) : '—'}</span></div>
    ${r.ingreso ? `<div class="r"><span>Saldo</span><span>${cop(r.saldo)}</span></div>` : ''}`;
}

function renderAjustes() {
  if (document.activeElement !== $('#urlSheets')) $('#urlSheets').value = cfg.url || '';
  const info = $('#syncInfo');
  if (!cfg.url) info.textContent = 'Sin configurar: los datos solo están en este teléfono.';
  else if (cfg.error) info.textContent = `Error al sincronizar: ${cfg.error}`;
  else if (cfg.lastSync) info.textContent = `Última sincronización: ${new Date(cfg.lastSync).toLocaleString('es-CO')}`;
  else info.textContent = 'Aún no se ha sincronizado.';
}

function renderEstado() {
  const el = $('#estadoSync'), txt = el.querySelector('.txt');
  el.className = 'sync-pill';
  if (!cfg.url) { txt.textContent = 'Solo local'; }
  else if (sincronizando) { el.classList.add('run'); txt.textContent = 'Sincronizando…'; }
  else if (cfg.error) { el.classList.add('err'); txt.textContent = navigator.onLine ? 'Error' : 'Sin conexión'; }
  else if (cfg.dirty) { el.classList.add('pend'); txt.textContent = 'Pendiente'; }
  else { el.classList.add('ok'); txt.textContent = 'Sincronizado'; }
}

/* ---------------- Sincronización con Google Sheets ---------------- */
let sincronizando = false, otraVez = false, timerSync = null;
function programarSync() {
  clearTimeout(timerSync);
  timerSync = setTimeout(sincronizar, 1500);
  renderEstado();
}
function normalizar(col, o) {
  const b = v => v === true || v === 'TRUE' || v === 'true';
  const n = { ...o, id: String(o.id), monto: Number(o.monto) || 0, updatedAt: Number(o.updatedAt) || 0, deleted: b(o.deleted) };
  if ('nota' in o) n.nota = String(o.nota ?? '');
  if (col === 'gastos') { n.fecha = String(o.fecha).slice(0, 10); n.fijoId = o.fijoId ? String(o.fijoId) : ''; }
  if (col === 'fijos') { n.nombre = String(o.nombre ?? ''); n.mitad = String(o.mitad); }
  if (col === 'ingresos') n.periodo = String(o.periodo);
  return n;
}
function fusionar(local, remoto) {
  const m = new Map(local.map(x => [x.id, x]));
  for (const r of remoto) {
    const l = m.get(r.id);
    if (!l || r.updatedAt > l.updatedAt) m.set(r.id, r);
  }
  return [...m.values()];
}
async function sincronizar(manual) {
  if (!cfg.url) { renderEstado(); return false; }
  if (sincronizando) { otraVez = true; return false; }
  if (!navigator.onLine) { cfg.error = 'sin conexión'; guardarCfg(); renderEstado(); return false; }
  sincronizando = true; renderEstado();
  const marca = cfg.cambios;
  let ok = false;
  try {
    const res = await fetch(cfg.url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ gastos: db.gastos, ingresos: db.ingresos, fijos: db.fijos })
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (!data.ok) throw new Error(data.error || 'respuesta inválida');
    for (const k of COLECCIONES) db[k] = fusionar(db[k], (data[k] || []).map(o => normalizar(k, o)));
    guardarDB();
    cfg.lastSync = Date.now(); cfg.error = '';
    if (cfg.cambios === marca) cfg.dirty = false;
    ok = true;
  } catch (e) {
    cfg.error = e.message === 'Failed to fetch' || e.name === 'TypeError' ? 'no se pudo conectar. En Apps Script, el acceso de la implementación debe ser “Cualquiera” (no “Solo yo”)' : e.message;
  }
  sincronizando = false;
  guardarCfg();
  aplicarFijos();
  render();
  if (manual) toast(ok ? 'Sincronizado con Google Sheets ✓' : `No se pudo sincronizar: ${cfg.error}`);
  if (otraVez) { otraVez = false; sincronizar(); }
  return ok;
}

/* ---------------- Entrada de montos ---------------- */
const leerMonto = s => Number(String(s).replace(/\D/g, '')) || 0;
function formatearInput(el) {
  const n = leerMonto(el.value);
  el.value = n ? `$ ${fmtNum.format(n)}` : '';
}
document.querySelectorAll('input.monto').forEach(el => el.addEventListener('input', () => formatearInput(el)));

/* ---------------- Diálogos ---------------- */
let editGasto = null, editFijo = null;

function abrirGasto(id) {
  const g = id ? db.gastos.find(x => x.id === id) : null;
  editGasto = g ? g.id : null;
  $('#dGastoT').textContent = g ? 'Editar gasto' : 'Nuevo gasto';
  $('#gMonto').value = g ? `$ ${fmtNum.format(g.monto)}` : '';
  const r = rango(viendo), h = hoyStr();
  $('#gFecha').value = g ? g.fecha : (h >= r.ini && h <= r.fin ? h : r.ini);
  $('#gNota').value = g ? g.nota || '' : '';
  $('#gBorrar').hidden = !g;
  $('#dGasto').showModal();
  if (!g) setTimeout(() => $('#gMonto').focus(), 60);
}
$('#fGasto').addEventListener('submit', e => {
  if (e.submitter && e.submitter.value === 'cancel') return;
  const monto = leerMonto($('#gMonto').value);
  if (!monto) { e.preventDefault(); FX.sacudir($('#gMonto')); toast('Escribe un monto'); return; }
  FX.vibrar();
  FX.explosionEn(e.submitter);
  const fecha = $('#gFecha').value || hoyStr();
  const obj = { id: editGasto || uid('g'), fecha, monto, nota: $('#gNota').value.trim() };
  if (!editGasto) { obj.fijoId = ''; obj.creado = Date.now(); }
  upsert('gastos', obj);
  recienId = obj.id;
  const p = periodoDe(fecha);
  if (p !== viendo && p <= actual) viendo = p;
  render();
  toast(editGasto ? 'Gasto actualizado' : `Gasto de ${cop(monto)} agregado`);
});
$('#gBorrar').addEventListener('click', () => {
  if (!editGasto || !confirm('¿Eliminar este gasto?')) return;
  borrar('gastos', editGasto);
  $('#dGasto').close();
  render();
  toast('Gasto eliminado');
});

function abrirIngreso() {
  const reg = db.ingresos.find(i => i.id === `in_${viendo}` && !i.deleted);
  $('#iPeriodo').textContent = `Quincena ${etiqueta(viendo)}`;
  $('#iMonto').value = reg ? `$ ${fmtNum.format(reg.monto)}` : '';
  $('#iNota').value = reg ? reg.nota || '' : '';
  $('#dIngreso').showModal();
  setTimeout(() => $('#iMonto').focus(), 60);
}
$('#fIngreso').addEventListener('submit', e => {
  if (e.submitter && e.submitter.value === 'cancel') return;
  const monto = leerMonto($('#iMonto').value);
  FX.vibrar();
  if (monto) FX.explosionEn(e.submitter);
  upsert('ingresos', { id: `in_${viendo}`, periodo: viendo, monto, nota: $('#iNota').value.trim(), deleted: monto === 0 });
  render();
  toast(monto ? 'Ingreso guardado' : 'Ingreso eliminado');
});

function abrirFijo(id) {
  const f = id ? db.fijos.find(x => x.id === id) : null;
  editFijo = f ? f.id : null;
  $('#dFijoT').textContent = f ? 'Editar gasto fijo' : 'Nuevo gasto fijo';
  $('#fNombre').value = f ? f.nombre : '';
  $('#fMonto').value = f ? `$ ${fmtNum.format(f.monto)}` : '';
  const mitad = f ? f.mitad : '1';
  document.querySelectorAll('#fFijo input[name=mitad]').forEach(r => { r.checked = r.value === mitad; });
  $('#fBorrar').hidden = !f;
  $('#dFijo').showModal();
}
$('#fFijo').addEventListener('submit', e => {
  if (e.submitter && e.submitter.value === 'cancel') return;
  const monto = leerMonto($('#fMonto').value);
  const nombre = $('#fNombre').value.trim();
  if (!monto || !nombre) { e.preventDefault(); FX.sacudir(!nombre ? $('#fNombre') : $('#fMonto')); toast('Escribe nombre y monto'); return; }
  FX.vibrar();
  FX.explosionEn(e.submitter);
  const mitad = document.querySelector('#fFijo input[name=mitad]:checked').value;
  const id = editFijo || uid('f');
  upsert('fijos', { id, nombre, monto, mitad, activo: true });
  // Si ya existe el gasto de este fijo en la quincena actual, actualizarlo también
  const gid = `fx_${id}_${actual}`;
  const g = db.gastos.find(x => x.id === gid && !x.deleted);
  if (g) {
    if (aplicaA({ mitad }, actual)) upsert('gastos', { id: gid, monto, nota: nombre });
    else borrar('gastos', gid);
  }
  aplicarFijos();
  render();
  toast(editFijo ? 'Gasto fijo actualizado' : 'Gasto fijo agregado');
});
$('#fBorrar').addEventListener('click', () => {
  if (!editFijo || !confirm('¿Eliminar este gasto fijo? Los gastos ya registrados se conservan.')) return;
  borrar('fijos', editFijo);
  $('#dFijo').close();
  render();
  toast('Gasto fijo eliminado');
});

// Cerrar diálogos tocando el fondo
document.querySelectorAll('dialog').forEach(d => d.addEventListener('click', e => { if (e.target === d) d.close(); }));

/* ---------------- Navegación ---------------- */
function irA(v) {
  if (v === vista) { window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
  FX.vibrar();
  const cambiar = () => irADirecto(v);
  if (document.startViewTransition && !FX.reducir) document.startViewTransition(cambiar); else cambiar();
}
function irADirecto(v) {
  vista = v;
  if (v === 'graficos') { animarBarras = true; selBarra = null; }
  document.querySelectorAll('.vista').forEach(s => s.classList.toggle('activa', s.id === `v-${v}`));
  document.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('activa', b.dataset.v === v));
  $('#titulo').textContent = { inicio: 'Mi gastación', fijos: 'Gastos fijos', graficos: 'Gráficos', ajustes: 'Ajustes' }[v];
  $('#fab').hidden = v !== 'inicio';
  window.scrollTo(0, 0);
  render();
  FX.moverIndicador();
  FX.revelar($(`#v-${v}`));
}
document.querySelectorAll('.tabs button').forEach(b => b.addEventListener('click', () => irA(b.dataset.v)));
$('#estadoSync').addEventListener('click', () => irA('ajustes'));
$('#fab').addEventListener('click', () => { FX.vibrar(); abrirGasto(); });
$('#btnIngreso').addEventListener('click', abrirIngreso);
function cambiarPeriodo(nuevo, dir) {
  if (nuevo === viendo) return;
  viendo = nuevo;
  FX.vibrar();
  render();
  if (!FX.reducir) $('#heroCard').animate([{ translate: `${dir * 40}px 0`, opacity: .3 }, { translate: '0 0', opacity: 1 }],
    { duration: 450, easing: 'cubic-bezier(.34,1.56,.64,1)' });
}
$('#pAnt').addEventListener('click', () => cambiarPeriodo(moverP(viendo, -1), -1));
$('#pSig').addEventListener('click', () => { if (viendo < actual) cambiarPeriodo(moverP(viendo, 1), 1); });
$('#pLbl').addEventListener('click', () => cambiarPeriodo(actual, 1));
// Montos rápidos: suman al valor actual
$('#rapidos').addEventListener('click', e => {
  const b = e.target.closest('[data-suma]'); if (!b) return;
  const el = $('#gMonto');
  const n = leerMonto(el.value) + Number(b.dataset.suma);
  el.value = `$ ${fmtNum.format(n)}`;
  el.animate([{ scale: '1.06' }, { scale: '1' }], { duration: 250, easing: 'ease-out' });
});
$('#lista').addEventListener('click', e => { const b = e.target.closest('[data-id]'); if (b) abrirGasto(b.dataset.id); });
$('#listaFijos').addEventListener('click', e => { const b = e.target.closest('[data-fijo]'); if (b) abrirFijo(b.dataset.fijo); });
$('#btnNuevoFijo').addEventListener('click', () => abrirFijo());
$('#grafico').addEventListener('click', e => {
  const h = e.target.closest('[data-p]');
  selBarra = h && selBarra !== h.dataset.p ? h.dataset.p : null;
  renderGraficos();
});

/* ---------------- Ajustes ---------------- */
$('#btnGuardarUrl').addEventListener('click', async () => {
  const url = $('#urlSheets').value.trim();
  if (url && !/^https:\/\/script\.google(usercontent)?\.com\/.+/.test(url)) { toast('La URL debe empezar por https://script.google.com/'); return; }
  cfg.url = url; cfg.error = ''; guardarCfg();
  if (!url) { toast('Sincronización desactivada'); render(); return; }
  await sincronizar(true);
});
$('#btnSyncAhora').addEventListener('click', () => { if (!cfg.url) toast('Primero pega la URL de Google Sheets'); else sincronizar(true); });

function descargar(nombre, contenido, tipo) {
  const blob = new Blob([contenido], { type: tipo });
  const file = new File([blob], nombre, { type: tipo });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    navigator.share({ files: [file], title: nombre }).catch(() => {});
    return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = nombre;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
$('#btnCsv').addEventListener('click', () => {
  const q = s => `"${String(s ?? '').replace(/"/g, '""')}"`;
  const filas = [['Fecha', 'Quincena', 'Monto', 'Descripción', 'Tipo']];
  vivos(db.gastos).sort((a, b) => a.fecha.localeCompare(b.fecha))
    .forEach(g => filas.push([g.fecha, etiqueta(periodoDe(g.fecha)), g.monto, g.nota, g.fijoId ? 'Fijo' : 'Variable']));
  const csv = '﻿' + filas.map(f => f.map(q).join(';')).join('\r\n');
  descargar(`gastos-${hoyStr()}.csv`, csv, 'text/csv');
});
$('#btnJson').addEventListener('click', () => descargar(`respaldo-quincena-${hoyStr()}.json`, JSON.stringify({ app: 'gastos-quincena', v: 1, ...db }, null, 1), 'application/json'));
$('#fileImport').addEventListener('change', async e => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  try {
    const data = JSON.parse(await f.text());
    if (data.app !== 'gastos-quincena') throw new Error('no es un respaldo de esta app');
    for (const k of COLECCIONES) db[k] = fusionar(db[k], (data[k] || []).map(o => normalizar(k, o)));
    guardarDB(); marcarCambio(); render();
    toast('Respaldo importado');
  } catch (err) { toast(`No se pudo importar: ${err.message}`); }
});

/* ---------------- Toast ---------------- */
let toastT;
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, 2600);
}

/* ---------------- Arranque ---------------- */
aplicarFijos();
render();
FX.moverIndicador();
FX.revelar($('#v-inicio'));
if (document.fonts) document.fonts.ready.then(() => FX.moverIndicador());
if (cfg.url) sincronizar();
window.addEventListener('online', () => { if (cfg.url) sincronizar(); });
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    const nuevo = periodoDe(hoyStr());
    if (nuevo !== actual) { if (viendo === actual) viendo = nuevo; actual = nuevo; aplicarFijos(); }
    render();
    if (cfg.url) sincronizar();
  }
});
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
