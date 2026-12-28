'use strict';
/* Mi gastación — app web instalable (PWA).
   Regla: cada pago abre un ciclo nuevo que arranca con el saldo de ese día;
   los gastos se descuentan de ese saldo hasta el siguiente pago.
   Datos: localStorage + sincronización con Google Sheets vía Apps Script. */

const DATA_KEY = 'gq_data_v2';
const OLD_KEY = 'gq_data_v1';
const CFG_KEY = 'gq_cfg_v1';
const COLECCIONES = ['gastos', 'ciclos', 'deudas', 'bolsillos'];
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const DIAS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];

const fmtCOP = new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', minimumFractionDigits: 0, maximumFractionDigits: 0 });
const fmtNum = new Intl.NumberFormat('es-CO', { maximumFractionDigits: 0 });
const cop = n => fmtCOP.format(Math.round(n || 0));
const $ = s => document.querySelector(s);
const FX = window.efectos || { contar: (el, v, f) => { el.textContent = f(v); }, vibrar() {}, explosion() {}, explosionEn() {}, moverIndicador() {}, revelar() {}, sacudir() {}, reducir: false };

/* ---------------- Fechas ---------------- */
const pad = n => String(n).padStart(2, '0');
const aStr = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const hoyStr = () => aStr(new Date());
const diasMes = (y, m) => new Date(y, m, 0).getDate(); // m: 1-12
const parseF = f => { const [y, m, d] = f.split('-').map(Number); return { y, m, d }; };
const aFecha = f => { const { y, m, d } = parseF(f); return new Date(y, m - 1, d); };
function ymd(f) { const { y, m, d } = parseF(f); return [y, m - 1, d]; }
const diffDias = (a, b) => Math.round((Date.UTC(...ymd(b)) - Date.UTC(...ymd(a))) / 864e5);
function sumarDias(f, n) { const d = aFecha(f); d.setDate(d.getDate() + n); return aStr(d); }
const fCorta = f => { const { m, d } = parseF(f); return `${d} ${MESES[m - 1]}`; };
const fConAnio = f => { const { y, m, d } = parseF(f); return `${d} ${MESES[m - 1]} ${y}`; };
function diaLargo(f) {
  if (f === hoyStr()) return 'Hoy';
  if (f === sumarDias(hoyStr(), -1)) return 'Ayer';
  const { m, d } = parseF(f);
  return `${DIAS[aFecha(f).getDay()]} ${d} ${MESES[m - 1]}`;
}

/* ---------------- Estado ---------------- */
const uid = p => `${p}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
function cargarJSON(key) { try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch { return null; } }

let db = cargarJSON(DATA_KEY);
if (!db) {
  // Migración desde la versión 1 (quincenas fijas): se conservan los gastos.
  const v1 = cargarJSON(OLD_KEY);
  db = { gastos: [], ciclos: [], deudas: [], bolsillos: [] };
  if (v1 && Array.isArray(v1.gastos)) {
    db.gastos = v1.gastos.map(g => ({ id: g.id, fecha: g.fecha, monto: g.monto, nota: g.nota || '', deudaId: '', cicloId: '', updatedAt: Date.now(), deleted: !!g.deleted }));
  }
}
COLECCIONES.forEach(k => { if (!Array.isArray(db[k])) db[k] = []; });
let cfg = Object.assign({ url: '', lastSync: 0, dirty: false, error: '', cambios: 0 }, cargarJSON(CFG_KEY) || {});

const guardarDB = () => localStorage.setItem(DATA_KEY, JSON.stringify(db));
const guardarCfg = () => localStorage.setItem(CFG_KEY, JSON.stringify(cfg));
const vivos = arr => arr.filter(x => !x.deleted);
guardarDB();

let vista = 'inicio';
let viendoId = null;          // ciclo que se está viendo (null = el actual)
let ultimaListaAnimada = '';
let recienId = null;

function marcarCambio() {
  cfg.dirty = true; cfg.cambios = (cfg.cambios || 0) + 1; guardarCfg();
  programarSync();
}
function upsert(col, obj) {
  obj.updatedAt = Date.now();
  obj.deleted = !!obj.deleted;
  const arr = db[col];
  const i = arr.findIndex(x => x.id === obj.id);
  anotarAntes(col, obj.id, i >= 0 ? arr[i] : null);
  if (i >= 0) arr[i] = Object.assign({}, arr[i], obj); else arr.push(obj);
  guardarDB();
  marcarCambio();
}
const borrar = (col, id) => upsert(col, { id, deleted: true });

/* ---------------- Deshacer ----------------
   Cada acción guarda cómo estaban los registros que tocó. Deshacer los deja
   como estaban (con updatedAt nuevo, para que la sincronización lo respete);
   lo que la acción creó queda marcado como borrado. */
const UNDO_KEY = 'gq_deshacer_v1';
const MAX_DESHACER = 20;
let pilaDeshacer = Array.isArray(cargarJSON(UNDO_KEY)) ? cargarJSON(UNDO_KEY) : [];
let accionAbierta = null;
const guardarPila = () => { try { localStorage.setItem(UNDO_KEY, JSON.stringify(pilaDeshacer)); } catch { /* sin espacio: solo en memoria */ } };

function anotarAntes(col, id, prev) {
  if (!accionAbierta || accionAbierta.cambios.some(c => c.col === col && c.id === id)) return;
  accionAbierta.cambios.push({ col, id, antes: prev ? JSON.parse(JSON.stringify(prev)) : null });
}
// Ejecuta fn como una sola acción que se puede deshacer.
function accion(desc, fn) {
  accionAbierta = { desc, cambios: [] };
  try { fn(); } finally {
    const a = accionAbierta; accionAbierta = null;
    if (a.cambios.length) {
      pilaDeshacer.push(a);
      if (pilaDeshacer.length > MAX_DESHACER) pilaDeshacer.shift();
      guardarPila();
    }
    renderDeshacer();
  }
}
function deshacer() {
  const a = pilaDeshacer.pop();
  if (!a) { toast('No hay nada que deshacer'); return; }
  guardarPila();
  renderDeshacer();
  for (const { col, id, antes } of [...a.cambios].reverse()) {
    const arr = db[col], i = arr.findIndex(x => x.id === id);
    if (antes) {
      const rest = { ...antes, updatedAt: Date.now() };
      if (i >= 0) arr[i] = rest; else arr.push(rest);
    } else if (i >= 0) {
      arr[i] = { ...arr[i], deleted: true, updatedAt: Date.now() };
    }
  }
  guardarDB();
  marcarCambio();
  FX.vibrar();
  preparar();
  if (viendoId && !CICLOS.some(c => c.id === viendoId)) viendoId = null;
  render();
  toast(`Deshecho: ${a.desc}`);
}
function renderDeshacer() {
  const b = $('#btnDeshacer');
  const ultima = pilaDeshacer[pilaDeshacer.length - 1];
  b.hidden = !ultima;
  const t = ultima ? `Deshacer: ${ultima.desc}` : 'Deshacer';
  b.title = t; b.setAttribute('aria-label', t);
}

/* ---------------- Ciclos ----------------
   Un gasto pertenece al ciclo indicado en cicloId (historial importado) o,
   si no tiene, al último ciclo que empezó en su fecha o antes. */
let CICLOS = [];               // ordenados por fecha
let porCiclo = new Map();      // cicloId -> gastos
let actualId = null;

function cicloIdDe(g) {
  if (g.cicloId && CICLOS.some(c => c.id === g.cicloId)) return g.cicloId;
  let r = '__sin';
  for (const c of CICLOS) { if (c.virtual) continue; if (c.fecha <= g.fecha) r = c.id; else break; }
  return r;
}
function preparar() {
  const reales = vivos(db.ciclos).sort((a, b) => a.fecha.localeCompare(b.fecha) || a.id.localeCompare(b.id));
  CICLOS = reales;
  porCiclo = new Map();
  for (const g of vivos(db.gastos)) {
    const id = cicloIdDe(g);
    if (!porCiclo.has(id)) porCiclo.set(id, []);
    porCiclo.get(id).push(g);
  }
  if (porCiclo.has('__sin')) {
    const fechas = porCiclo.get('__sin').map(g => g.fecha).sort();
    CICLOS = [{ id: '__sin', fecha: fechas[0], monto: 0, nota: '', virtual: true }, ...reales];
  }
  const hoy = hoyStr();
  let act = null;
  for (const c of CICLOS) if (c.fecha <= hoy) act = c.id;
  actualId = act || (CICLOS.length ? CICLOS[CICLOS.length - 1].id : null);
  if (viendoId && !CICLOS.some(c => c.id === viendoId)) viendoId = null;
}
const idxDe = id => CICLOS.findIndex(c => c.id === id);
const cicloViendo = () => CICLOS[idxDe(viendoId || actualId)] || null;
function finDe(c) {
  const sig = CICLOS[idxDe(c.id) + 1];
  return sig ? sumarDias(sig.fecha, -1) : null; // null = sigue abierto
}
function resumenDe(c) {
  const gs = porCiclo.get(c.id) || [];
  // Los ingresos extra se guardan como movimientos con monto negativo.
  const deudas = gs.filter(g => g.deudaId).reduce((s, g) => s + (Number(g.monto) || 0), 0);
  // Lo que se aparta en bolsillos sale del disponible pero no cuenta como gasto.
  const libres = gs.filter(g => !g.deudaId && !g.bolsilloId);
  const otros = libres.filter(g => Number(g.monto) > 0).reduce((s, g) => s + Number(g.monto), 0);
  const extra = libres.filter(g => Number(g.monto) < 0).reduce((s, g) => s - Number(g.monto), 0);
  const ahorro = gs.filter(g => g.bolsilloId).reduce((s, g) => s + (Number(g.monto) || 0), 0);
  const inicial = Number(c.monto) || 0;
  return { c, gs, deudas, otros, extra, ahorro, total: deudas + otros, inicial, base: inicial + extra, disp: inicial + extra - deudas - otros - ahorro };
}

/* ---------------- Deudas ---------------- */
const vence = (y, m, dia) => `${y}-${pad(m)}-${pad(Math.min(dia, diasMes(y, m)))}`;
function primerVencDesde(dia, f) {            // primer vencimiento en la fecha f o después
  let { y, m } = parseF(f);
  const c = vence(y, m, dia);
  if (c >= f) return c;
  m++; if (m > 12) { m = 1; y++; }
  return vence(y, m, dia);
}
function mesSiguiente(dia, f) {
  let { y, m } = parseF(f);
  m++; if (m > 12) { m = 1; y++; }
  return vence(y, m, dia);
}
function mesAnterior(dia, f) {
  let { y, m } = parseF(f);
  m--; if (m < 1) { m = 12; y--; }
  return vence(y, m, dia);
}
// Un pago cuenta para el vencimiento más cercano: sirve para pagos adelantados y atrasados.
function vencCubierto(dia, f) {
  const sig = primerVencDesde(dia, f);
  if (sig === f) return sig;
  const ant = mesAnterior(dia, sig);
  return diffDias(ant, f) < diffDias(f, sig) ? ant : sig;
}
function estadoDeuda(d) {
  const pagos = vivos(db.gastos).filter(g => g.deudaId === d.id).sort((a, b) => a.fecha.localeCompare(b.fecha));
  const ultimo = pagos[pagos.length - 1] || null;
  const hoy = hoyStr();
  const dia = Number(d.dia) || 1;
  const prox = ultimo ? mesSiguiente(dia, vencCubierto(dia, ultimo.fecha)) : primerVencDesde(dia, hoy);
  const pagadaCiclo = pagos.some(g => cicloIdDe(g) === actualId);
  return { prox, dias: diffDias(hoy, prox), ultimo, pagadaCiclo };
}
const deudaActiva = d => !(d.activa === false || d.activa === 'FALSE' || d.activa === 'false');

const esIngreso = g => !g.deudaId && !g.bolsilloId && Number(g.monto) < 0;

/* ---------------- Bolsillos ----------------
   Un bolsillo guarda dinero apartado. Cada movimiento es un registro de
   «gastos» con bolsilloId: monto positivo = apartar (sale del disponible del
   ciclo), negativo = sacar (vuelve al disponible). El saldo del bolsillo es la
   suma de sus movimientos. */
const nombreBolsillo = id => (db.bolsillos.find(b => b.id === id) || {}).nombre || 'bolsillo';
// Al eliminar un bolsillo, su dinero desaparece: no vuelve al disponible ni se cuenta en bolsillos.
const bolsilloVivo = id => vivos(db.bolsillos).some(b => b.id === id);
// Saldo en bolsillos (que siguen existiendo) hasta el ciclo de índice hastaIdx (sin límite = todo).
function saldoBolsillos(bid, hastaIdx) {
  return vivos(db.gastos).filter(g => g.bolsilloId && bolsilloVivo(g.bolsilloId) && (!bid || g.bolsilloId === bid) && (hastaIdx == null || idxDe(cicloIdDe(g)) <= hastaIdx))
    .reduce((s, g) => s + (Number(g.monto) || 0), 0);
}
const hayBolsillos = () => vivos(db.bolsillos).length > 0;

/* ---------------- Render ---------------- */
function esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

function render() {
  preparar();
  if (vista === 'inicio') renderInicio();
  if (vista === 'deudas') renderDeudas();
  if (vista === 'graficos') renderGraficos();
  if (vista === 'ajustes') renderAjustes();
  renderEstado();
}

function renderInicio() {
  const c = cicloViendo();
  const esActual = !c || c.id === actualId;
  const lbl = $('#pLbl');
  const i = c ? idxDe(c.id) : -1;
  $('#pAnt').style.visibility = i > 0 ? 'visible' : 'hidden';
  $('#pSig').style.visibility = c && i < CICLOS.length - 1 ? 'visible' : 'hidden';
  $('#btnPago').hidden = !esActual;
  $('#btnExtra').hidden = !c || c.virtual;
  renderBolsillos(esActual);

  if (!c) {
    lbl.innerHTML = `Sin ciclos aún<small>Empieza con «Me pagaron»</small>`;
    pintarResumen({ inicial: 0, base: 0, extra: 0, ahorro: 0, total: 0, deudas: 0, otros: 0, disp: 0 }, 'Toca «Me pagaron» para iniciar tu primer ciclo', saldoBolsillos());
    pintarLista([]);
    return;
  }
  const fin = finDe(c);
  if (c.virtual) {
    lbl.innerHTML = `Antes del primer ciclo<small class="otra">Gastos sin ciclo</small>`;
  } else {
    const n = diffDias(c.fecha, hoyStr()) + 1;
    lbl.innerHTML = `${fCorta(c.fecha)} – ${fin ? fCorta(fin) : 'hoy'}<small class="${esActual ? '' : 'otra'}">${esActual ? `Ciclo actual · día ${Math.max(1, n)}` : 'Toca para volver al actual'}</small>`;
  }
  const r = resumenDe(c);
  pintarResumen(r, null, saldoBolsillos(null, esActual ? null : i));
  pintarLista(r.gs);
}

function pintarResumen(r, aviso, enBolsillos) {
  const ri = $('#rInicial');
  if (r.inicial > 0) { ri.classList.remove('vacio'); FX.contar(ri, r.inicial, cop); }
  else { ri.textContent = '＋ Agregar'; ri.dataset.v = 0; ri.classList.add('vacio'); }
  FX.contar($('#rGastado'), r.total, cop);
  const hero = $('#rDisp');
  FX.contar(hero, r.disp, cop);
  hero.classList.toggle('neg', r.disp < 0);
  const rb = $('#rBolsillo');
  rb.hidden = !hayBolsillos();
  if (!rb.hidden) {
    FX.contar($('#rBolsilloV'), enBolsillos, cop);
    FX.contar($('#rTotalV'), r.disp + enBolsillos, cop);
  }
  const pct = r.base > 0 ? (r.total / r.base) * 100 : (r.total > 0 ? 100 : 0);
  const barra = $('#rBarra');
  barra.style.width = Math.min(100, pct) + '%';
  barra.className = pct > 100 ? 'excedido' : pct >= 85 ? 'alto' : '';
  barra.parentElement.setAttribute('aria-valuenow', Math.round(pct));
  const extra = (r.extra > 0 ? ` · Extra +${cop(r.extra)}` : '') + (r.ahorro ? ` · ${r.ahorro > 0 ? 'Apartado' : 'Sacado de bolsillos'} ${cop(Math.abs(r.ahorro))}` : '');
  $('#rSub').textContent = aviso || (r.base > 0
    ? `${Math.round(pct)}% gastado · Deudas ${cop(r.deudas)} · Otros ${cop(r.otros)}${extra}`
    : `Deudas ${cop(r.deudas)} · Otros ${cop(r.otros)}${extra}`);
}

function pintarLista(gs) {
  $('#nGastos').textContent = gs.length ? `${gs.length}` : '';
  const lista = $('#lista');
  const clave = `${vista}|${viendoId || actualId}`;
  lista.classList.toggle('anim', clave !== ultimaListaAnimada);
  ultimaListaAnimada = clave;
  if (!gs.length) {
    lista.innerHTML = `<div class="vacio-lista"><span class="emoji">🪙</span>Aún no hay movimientos en este ciclo.<br>Toca ＋ para agregar un gasto.</div>`;
    return;
  }
  const orden = [...gs].sort((a, b) => b.fecha.localeCompare(a.fecha) || (b.creado || b.updatedAt) - (a.creado || a.updatedAt) || b.id.localeCompare(a.id));
  const porDia = {};
  orden.forEach(g => { if (!esIngreso(g) && !g.bolsilloId) porDia[g.fecha] = (porDia[g.fecha] || 0) + (Number(g.monto) || 0); });
  let html = '', diaAct = '', i = 0;
  for (const g of orden) {
    if (g.fecha !== diaAct) {
      diaAct = g.fecha;
      html += `<div class="dia" style="--i:${Math.min(i++, 14)}"><span>${diaLargo(g.fecha)}</span><span>${porDia[g.fecha] ? '−' + cop(porDia[g.fecha]) : ''}</span></div>`;
    }
    if (g.bolsilloId) {
      const sale = Number(g.monto) >= 0;
      const desc = g.nota ? esc(g.nota) : `<span class="sin">${sale ? 'Apartado a' : 'Sacado de'} ${esc(nombreBolsillo(g.bolsilloId))}</span>`;
      html += `<button class="item bolsillo${g.id === recienId ? ' recien' : ''}" data-mov="${esc(g.id)}" type="button" style="--i:${Math.min(i++, 14)}">${avatar(g)}<span class="desc">${desc}${g.nota ? `<span class="det">${sale ? 'Apartado a' : 'Sacado de'} ${esc(nombreBolsillo(g.bolsilloId))}</span>` : ''}</span><span class="m">${sale ? '−' : '+'}${cop(Math.abs(g.monto))}</span></button>`;
      continue;
    }
    const ing = esIngreso(g);
    const desc = g.nota ? esc(g.nota) : `<span class="sin">${ing ? 'Ingreso' : 'Gasto'}</span>`;
    const badge = g.deudaId ? '<span class="badge">Deuda</span>' : ing ? '<span class="badge ingreso">Ingreso</span>' : '';
    html += `<button class="item${ing ? ' ingreso' : ''}${g.id === recienId ? ' recien' : ''}" data-id="${esc(g.id)}" type="button" style="--i:${Math.min(i++, 14)}">${avatar(g)}<span class="desc">${desc}${badge}</span><span class="m">${ing ? '+' + cop(-g.monto) : '−' + cop(g.monto)}</span></button>`;
  }
  lista.innerHTML = html;
  recienId = null;
}

const AV = ['linear-gradient(135deg,#7c3aed,#a855f7)', 'linear-gradient(135deg,#db2777,#f472b6)', 'linear-gradient(135deg,#ea580c,#fb923c)',
  'linear-gradient(135deg,#0891b2,#22d3ee)', 'linear-gradient(135deg,#059669,#34d399)', 'linear-gradient(135deg,#4f46e5,#818cf8)'];
const AV_DEUDA = 'linear-gradient(135deg,#1d4ed8,#257de0)';
const AV_BOLSILLO = 'linear-gradient(135deg,#f472b6,#a855f7)';

function renderBolsillos(esActual) {
  const sec = $('#secBolsillos');
  sec.hidden = !esActual;
  if (!esActual) return;
  const bs = vivos(db.bolsillos).sort((a, b) => (a.creado || 0) - (b.creado || 0) || a.nombre.localeCompare(b.nombre, 'es'));
  const total = saldoBolsillos();
  $('#totBolsillos').textContent = bs.length ? cop(total) : '';
  $('#bolsillos').innerHTML = bs.map(b => `<div class="bolsa" data-bolsillo="${esc(b.id)}">
      <span class="bolsa-fila">
        <button class="bolsa-cab" data-editar-bolsillo="${esc(b.id)}" type="button"><span class="bolsa-ico" aria-hidden="true">🐷</span><span class="bolsa-nom">${esc(b.nombre)}</span></button>
        <button class="bolsa-borrar" data-borrar-bolsillo="${esc(b.id)}" type="button" aria-label="Eliminar bolsillo ${esc(b.nombre)}" title="Eliminar bolsillo"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/></svg></button>
      </span>
      <span class="bolsa-val">${cop(saldoBolsillos(b.id))}</span>
      <span class="bolsa-acc">
        <button class="btn mini-btn" data-apartar="${esc(b.id)}" type="button">＋ Apartar</button>
        <button class="btn mini-btn suave" data-sacar="${esc(b.id)}" type="button">Sacar</button>
      </span>
    </div>`).join('') +
    `<button class="bolsa nueva" id="btnNuevoBolsillo" type="button"><span class="bolsa-ico" aria-hidden="true">＋</span><span>${bs.length ? 'Nuevo bolsillo' : 'Crea un bolsillo para apartar ahorros'}</span></button>`;
}
function inicial(t) { t = String(t || '').trim(); return t ? esc(t[0].toUpperCase()) : '$'; }
function avatar(g) {
  if (g.bolsilloId) return `<span class="avatar" style="--av:${AV_BOLSILLO}" aria-hidden="true">🐷</span>`;
  if (g.deudaId) return `<span class="avatar" style="--av:${AV_DEUDA}" aria-hidden="true">${inicial(g.nota)}</span>`;
  if (esIngreso(g)) return `<span class="avatar" style="--av:linear-gradient(135deg,#059669,#34d399)" aria-hidden="true">+</span>`;
  const t = String(g.nota || '').trim().toLowerCase();
  let h = 0; for (const ch of t) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return `<span class="avatar" style="--av:${AV[h % AV.length]}" aria-hidden="true">${inicial(g.nota)}</span>`;
}

function renderDeudas() {
  const todas = vivos(db.deudas);
  const activas = todas.filter(deudaActiva).map(d => ({ d, e: estadoDeuda(d) }))
    .sort((a, b) => (a.e.pagadaCiclo - b.e.pagadaCiclo) || a.e.prox.localeCompare(b.e.prox));
  const terminadas = todas.filter(d => !deudaActiva(d)).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));

  const act = CICLOS.find(c => c.id === actualId);
  const pagadoCiclo = act ? (porCiclo.get(act.id) || []).filter(g => g.deudaId).reduce((s, g) => s + Number(g.monto || 0), 0) : 0;
  const pendientes = activas.filter(x => !x.e.pagadaCiclo && x.e.dias <= 15);
  const porPagar = pendientes.reduce((s, x) => s + Number(x.d.monto || 0), 0);
  $('#totDeudas').innerHTML = `
    <div><span class="lbl">Vence en 15 días</span><span class="val">${cop(porPagar)}</span><span class="lbl">${pendientes.length} deuda${pendientes.length === 1 ? '' : 's'}</span></div>
    <div><span class="lbl">Pagado este ciclo</span><span class="val">${cop(pagadoCiclo)}</span><span class="lbl">${act && !act.virtual ? 'desde ' + fCorta(act.fecha) : 'sin ciclo'}</span></div>`;

  const lista = $('#listaDeudas');
  lista.classList.toggle('anim', ultimaListaAnimada !== 'deudas');
  ultimaListaAnimada = 'deudas';
  lista.innerHTML = activas.length ? activas.map(({ d, e }, i) => {
    let chip, cls;
    if (e.pagadaCiclo) { chip = '✓ Pagada en este ciclo'; cls = 'ok'; }
    else if (e.dias < 0) { chip = `Vencida hace ${-e.dias} día${e.dias === -1 ? '' : 's'}`; cls = 'mal'; }
    else if (e.dias === 0) { chip = 'Vence hoy'; cls = 'mal'; }
    else if (e.dias <= 10) { chip = `Vence en ${e.dias} día${e.dias === 1 ? '' : 's'}`; cls = 'aviso'; }
    else { chip = `Vence ${fCorta(e.prox)}`; cls = ''; }
    const det = e.pagadaCiclo ? `Próxima: ${fCorta(e.prox)}` : (e.ultimo ? `Último pago: ${fCorta(e.ultimo.fecha)}` : `Día ${d.dia} de cada mes`);
    return `<div class="item deuda" data-deuda="${esc(d.id)}" role="button" tabindex="0" style="--i:${Math.min(i, 14)}">
      <span class="avatar" style="--av:${AV_DEUDA}" aria-hidden="true">${inicial(d.nombre)}</span>
      <span class="desc">${esc(d.nombre)}<span class="det">${cop(d.monto)} · ${det}</span><span class="chip ${cls}">${chip}</span></span>
      <button class="btn pagar${e.pagadaCiclo ? ' suave' : ''}" data-pagar="${esc(d.id)}" type="button">Pagar</button>
    </div>`;
  }).join('') : `<div class="vacio-lista"><span class="emoji">💳</span>No tienes deudas registradas.<br>Agrega tarjetas, créditos, servicios…</div>`;

  $('#terminadas').hidden = !terminadas.length;
  $('#nTerminadas').textContent = terminadas.length;
  $('#listaTerminadas').innerHTML = terminadas.map(d => `<button class="item" data-editar="${esc(d.id)}" type="button"><span class="avatar" style="--av:linear-gradient(135deg,#6b7280,#9ca3af)" aria-hidden="true">${inicial(d.nombre)}</span><span class="desc">${esc(d.nombre)}<span class="det">Terminada · última cuota ${cop(d.monto)}</span></span></button>`).join('');
}

/* --- Gráfico de barras apiladas (deudas + otros) con línea de saldo inicial --- */
let selBarra = null, animarBarras = true;
function renderGraficos() {
  const N = Math.min(6, CICLOS.length);
  const rs = CICLOS.slice(-N).map(resumenDe);
  if (!rs.length) {
    $('#grafico').innerHTML = `<div class="vacio-lista">Aún no hay ciclos para graficar.</div>`;
    $('#stats').innerHTML = ''; $('#tabla').innerHTML = ''; $('#tip').hidden = true;
    return;
  }
  const max = Math.max(1, ...rs.map(r => Math.max(r.total, r.base)));
  const paso = escalaBonita(max);
  const top = Math.ceil(max / paso) * paso;
  const W = 340, H = 210, L = 44, R = 6, T = 10, B = 26;
  const pw = W - L - R, ph = H - T - B;
  const banda = pw / Math.max(N, 4), bw = Math.min(24, banda * 0.5);
  const y = v => T + ph - (v / top) * ph;
  let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Gasto por ciclo, últimos ${N} ciclos">`;
  for (let v = 0; v <= top + 1; v += paso) {
    s += `<line class="grid" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/>`;
    s += `<text class="eje" x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${abrev(v)}</text>`;
  }
  s += `<g class="barras${animarBarras ? '' : ' quietas'}">`;
  rs.forEach((r, i) => {
    const cx = L + banda * i + banda / 2, x = cx - bw / 2;
    const hD = (r.deudas / top) * ph, hO = (r.otros / top) * ph;
    const gap = hD > 0 && hO > 0 ? 2 : 0;
    s += `<g style="--i:${i}">`;
    if (hD > 0) s += barraPath(x, y(0) - hD, bw, hD, hO > 0 ? 0 : 4, 'f1');
    if (hO > 0) s += barraPath(x, y(0) - hD - hO, bw, Math.max(0, hO - gap), 4, 'f2');
    s += `</g>`;
    if (r.base > 0) s += `<line class="ing" x1="${cx - banda * 0.42}" x2="${cx + banda * 0.42}" y1="${y(r.base)}" y2="${y(r.base)}"/>`;
    s += `<text class="eje${r.c.id === actualId ? ' act' : ''}" x="${cx}" y="${H - 8}" text-anchor="middle">${r.c.virtual ? 'sin ciclo' : fCorta(r.c.fecha)}</text>`;
    s += `<rect class="hit${selBarra === r.c.id ? ' sel' : ''}" data-p="${r.c.id}" x="${L + banda * i}" y="${T}" width="${banda}" height="${ph + B}" rx="6"/>`;
  });
  s += `</g></svg>`;
  $('#grafico').innerHTML = s;
  animarBarras = false;
  mostrarTip(selBarra ? rs.find(r => r.c.id === selBarra) : null);

  const cerrados = rs.filter(r => r.c.id !== actualId && r.total > 0);
  const prom = cerrados.length ? cerrados.reduce((a, r) => a + r.total, 0) / cerrados.length : 0;
  const act = rs[rs.length - 1], ant = rs[rs.length - 2];
  let cambio = '—', cls = '';
  if (ant && ant.total > 0) {
    const c = ((act.total - ant.total) / ant.total) * 100;
    cambio = `${c > 0 ? '▲ +' : c < 0 ? '▼ ' : ''}${Math.round(c)}%`;
    cls = c > 0 ? 'up' : c < 0 ? 'down' : '';
  }
  $('#stats').innerHTML = `
    <div class="card"><span class="lbl">Promedio por ciclo</span><span class="val">${cop(prom)}</span><span class="lbl">ciclos cerrados</span></div>
    <div class="card"><span class="lbl">Vs. ciclo anterior</span><span class="val ${cls}">${cambio}</span><span class="lbl">el actual va en curso</span></div>`;

  const todas = [...CICLOS].reverse().slice(0, 30).map(resumenDe);
  $('#tabla').innerHTML = `<thead><tr><th>Ciclo</th><th>Saldo inicial</th><th>Gastado</th><th>Disponible</th></tr></thead><tbody>` +
    todas.map(r => `<tr><td>${r.c.virtual ? 'Sin ciclo' : fConAnio(r.c.fecha)}</td><td>${r.inicial ? cop(r.inicial) : '—'}${r.extra ? `<br><small class="extra">+${cop(r.extra)}</small>` : ''}</td><td>${cop(r.total)}</td><td class="${r.disp < 0 ? 'neg' : ''}">${r.base ? cop(r.disp) : '—'}</td></tr>`).join('') +
    `</tbody>`;
  FX.revelar($('#v-graficos'));
}
function barraPath(x, yTop, w, h, rTop, cls) {
  if (h <= 0) return '';
  const r = Math.min(rTop, h, w / 2), yb = yTop + h;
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
  const fin = finDe(r.c);
  tip.innerHTML = `<b>${r.c.virtual ? 'Antes del primer ciclo' : `${fConAnio(r.c.fecha)} – ${fin ? fCorta(fin) : 'hoy'}`}</b>
    <div class="r"><span><i style="background:var(--series-1)"></i>Deudas</span><span>${cop(r.deudas)}</span></div>
    <div class="r"><span><i style="background:var(--series-2)"></i>Otros gastos</span><span>${cop(r.otros)}</span></div>
    <div class="r"><span>Total gastado</span><span>${cop(r.total)}</span></div>
    <div class="r"><span>Saldo inicial</span><span>${r.inicial ? cop(r.inicial) : '—'}</span></div>
    ${r.extra ? `<div class="r"><span>Ingresos extra</span><span>+${cop(r.extra)}</span></div>` : ''}
    ${r.ahorro ? `<div class="r"><span>${r.ahorro > 0 ? 'Apartado en bolsillos' : 'Sacado de bolsillos'}</span><span>${cop(Math.abs(r.ahorro))}</span></div>` : ''}
    ${r.base ? `<div class="r"><span>Disponible</span><span>${cop(r.disp)}</span></div>` : ''}`;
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
  if (!cfg.url) txt.textContent = 'Solo local';
  else if (sincronizando) { el.classList.add('run'); txt.textContent = 'Sincronizando…'; }
  else if (cfg.error) { el.classList.add('err'); txt.textContent = navigator.onLine ? 'Error' : 'Sin conexión'; }
  else if (cfg.dirty) { el.classList.add('pend'); txt.textContent = 'Pendiente'; }
  else { el.classList.add('ok'); txt.textContent = 'Sincronizado'; }
}

/* ---------------- Sincronización con Google Sheets ---------------- */
let sincronizando = false, otraVez = false, timerSync = null;
function programarSync() { clearTimeout(timerSync); timerSync = setTimeout(sincronizar, 1500); renderEstado(); }
const esVerdad = v => v === true || v === 'TRUE' || v === 'true';
function normalizar(col, o) {
  const n = { ...o, id: String(o.id), monto: Number(o.monto) || 0, updatedAt: Number(o.updatedAt) || 0, deleted: esVerdad(o.deleted) };
  if ('nota' in o) n.nota = String(o.nota ?? '');
  if (col === 'gastos') { n.fecha = String(o.fecha).slice(0, 10); n.deudaId = o.deudaId ? String(o.deudaId) : ''; n.cicloId = o.cicloId ? String(o.cicloId) : ''; n.bolsilloId = o.bolsilloId ? String(o.bolsilloId) : ''; }
  if (col === 'bolsillos') { n.nombre = String(o.nombre ?? ''); n.creado = Number(o.creado) || 0; }
  if (col === 'ciclos') n.fecha = String(o.fecha).slice(0, 10);
  if (col === 'deudas') { n.nombre = String(o.nombre ?? ''); n.dia = Number(o.dia) || 1; n.activa = !(o.activa === false || o.activa === 'FALSE' || o.activa === 'false'); }
  return n;
}
function fusionar(local, remoto) {
  const m = new Map(local.map(x => [x.id, x]));
  for (const r of remoto) { const l = m.get(r.id); if (!l || r.updatedAt > l.updatedAt) m.set(r.id, r); }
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
      body: JSON.stringify({ v: 3, gastos: db.gastos, ciclos: db.ciclos, deudas: db.deudas, bolsillos: db.bolsillos })
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (!data.ok) throw new Error(data.error || 'respuesta inválida');
    if (!Array.isArray(data.ciclos)) throw new Error('el código de Google está desactualizado: pega la versión nueva de Code.gs y haz Implementar → Nueva versión');
    for (const k of COLECCIONES) db[k] = fusionar(db[k], (data[k] || []).map(o => normalizar(k, o)));
    guardarDB();
    cfg.lastSync = Date.now(); cfg.error = '';
    // Un Code.gs viejo no guarda los bolsillos en la hoja: aquí siguen a salvo, pero hay que actualizarlo.
    if (!Array.isArray(data.bolsillos) && hayBolsillos()) cfg.error = 'para guardar los bolsillos en Google Sheets, pega la versión nueva de Code.gs y haz Implementar → Nueva versión';
    if (cfg.cambios === marca) cfg.dirty = false;
    ok = true;
  } catch (e) {
    cfg.error = e.message === 'Failed to fetch' || e.name === 'TypeError'
      ? 'no se pudo conectar. En Apps Script, el acceso de la implementación debe ser “Cualquiera” (no “Solo yo”)'
      : e.message;
  }
  sincronizando = false;
  guardarCfg();
  render();
  if (manual) toast(ok ? 'Sincronizado con Google Sheets ✓' : `No se pudo sincronizar: ${cfg.error}`);
  if (otraVez) { otraVez = false; sincronizar(); }
  return ok;
}

/* ---------------- Entrada de montos ---------------- */
const mayus = s => String(s || '').trim().toLocaleUpperCase('es-CO');
document.querySelectorAll('input.mayus').forEach(el => el.addEventListener('blur', () => { el.value = el.value.toLocaleUpperCase('es-CO'); }));
const leerMonto = s => Number(String(s).replace(/\D/g, '')) || 0;
const ponerMonto = (el, n) => { el.value = n ? `$ ${fmtNum.format(n)}` : ''; };
document.querySelectorAll('input.monto').forEach(el => el.addEventListener('input', () => ponerMonto(el, leerMonto(el.value))));

/* ---------------- Diálogo: gasto ---------------- */
let editGasto = null, gastoDeuda = '';
const tipoGasto = () => (document.querySelector('input[name=gTipo]:checked') || {}).value || 'gasto';
function ponerTipo(t) {
  document.querySelector(`input[name=gTipo][value=${t}]`).checked = true;
  const ing = t === 'ingreso';
  if (!editGasto && !gastoDeuda) $('#dGastoT').textContent = ing ? 'Ingreso extra' : 'Nuevo gasto';
  $('#gNota').placeholder = ing ? 'Ej: me pagaron lo que me debían, venta…' : 'Ej: almuerzo, gasolina…';
}
$('#gTipo').addEventListener('change', () => ponerTipo(tipoGasto()));
function abrirGasto(id, deuda, tipo) {
  const g = id ? db.gastos.find(x => x.id === id) : null;
  editGasto = g ? g.id : null;
  gastoDeuda = g ? (g.deudaId || '') : (deuda ? deuda.id : '');
  const nombreDeuda = gastoDeuda ? (db.deudas.find(d => d.id === gastoDeuda) || {}).nombre : '';
  const ing = g ? esIngreso(g) : tipo === 'ingreso';
  $('#dGastoT').textContent = g ? (gastoDeuda ? `Editar pago · ${nombreDeuda || 'deuda'}` : ing ? 'Editar ingreso' : 'Editar gasto') : (deuda ? `Pagar ${deuda.nombre}` : 'Nuevo gasto');
  $('#gTipo').hidden = !!gastoDeuda;
  ponerTipo(ing ? 'ingreso' : 'gasto');
  ponerMonto($('#gMonto'), g ? Math.abs(g.monto) : (deuda ? Number(deuda.monto) : 0));
  const c = cicloViendo(), h = hoyStr();
  let fecha = h;
  if (!g && !deuda && c && c.id !== actualId) { const fin = finDe(c); fecha = (fin && h <= fin && h >= c.fecha) ? h : c.fecha; }
  $('#gFecha').value = g ? g.fecha : fecha;
  $('#gNota').value = g ? g.nota || '' : (deuda ? deuda.nombre : '');
  $('#gBorrar').hidden = !g;
  $('#rapidos').hidden = !!gastoDeuda;
  $('#dGasto').showModal();
  if (!g && !deuda) setTimeout(() => $('#gMonto').focus(), 60);
}
$('#fGasto').addEventListener('submit', e => {
  if (e.submitter && e.submitter.value === 'cancel') return;
  const monto = leerMonto($('#gMonto').value);
  if (!monto) { e.preventDefault(); FX.sacudir($('#gMonto')); toast('Escribe un monto'); return; }
  FX.vibrar();
  FX.explosionEn(e.submitter);
  const fecha = $('#gFecha').value || hoyStr();
  const ing = !gastoDeuda && tipoGasto() === 'ingreso';
  const obj = { id: editGasto || uid('g'), fecha, monto: ing ? -monto : monto, nota: mayus($('#gNota').value), deudaId: gastoDeuda };
  if (editGasto) {
    // Si cambia la fecha de un gasto importado, deja que la fecha decida su ciclo.
    const prev = db.gastos.find(x => x.id === editGasto);
    if (prev && prev.cicloId && prev.fecha !== fecha) obj.cicloId = '';
  } else { obj.cicloId = ''; obj.creado = Date.now(); }
  const desc = editGasto ? (ing ? 'editar ingreso' : 'editar gasto') : (gastoDeuda ? `pago de ${cop(monto)}` : ing ? `ingreso de ${cop(monto)}` : `gasto de ${cop(monto)}`);
  accion(desc, () => upsert('gastos', obj));
  recienId = obj.id;
  if (vista === 'inicio') { preparar(); const cid = cicloIdDe(db.gastos.find(x => x.id === obj.id)); viendoId = cid === actualId ? null : cid; }
  render();
  toast(editGasto ? (ing ? 'Ingreso actualizado' : 'Gasto actualizado') : (gastoDeuda ? `Pago registrado: ${cop(monto)}` : ing ? `+${cop(monto)} sumados al saldo` : `Gasto de ${cop(monto)} agregado`), true);
});
$('#gBorrar').addEventListener('click', () => {
  if (!editGasto || !confirm('¿Eliminar este movimiento?')) return;
  const g = db.gastos.find(x => x.id === editGasto);
  accion('eliminar movimiento', () => borrar('gastos', editGasto));
  $('#dGasto').close();
  render();
  toast(`Eliminado: ${g && g.nota ? g.nota + ' · ' : ''}${cop(Math.abs(g ? g.monto : 0))}`, true, 9000);
});
$('#rapidos').addEventListener('click', e => {
  const b = e.target.closest('[data-suma]'); if (!b) return;
  const el = $('#gMonto');
  ponerMonto(el, leerMonto(el.value) + Number(b.dataset.suma));
  el.animate([{ scale: '1.06' }, { scale: '1' }], { duration: 250, easing: 'ease-out' });
});

/* ---------------- Diálogo: ciclo (Me pagaron) ---------------- */
let editCiclo = null;
function abrirCiclo(id) {
  const c = id ? db.ciclos.find(x => x.id === id) : null;
  editCiclo = c ? c.id : null;
  $('#dCicloT').textContent = c ? 'Editar ciclo' : '💰 Me pagaron';
  $('#cFecha').value = c ? c.fecha : hoyStr();
  ponerMonto($('#cMonto'), c ? c.monto : 0);
  $('#cNota').value = c ? c.nota || '' : '';
  $('#cBorrar').hidden = !c;
  const act = CICLOS.find(x => x.id === actualId);
  const hint = $('#cHint');
  if (!c && act && !act.virtual) {
    const enB = saldoBolsillos();
    hint.innerHTML = `Del ciclo actual (desde ${fCorta(act.fecha)}) te quedan <b>${cop(resumenDe(act).disp)}</b>. Escribe el saldo total que tienes hoy, ya con el pago${enB ? `, <b>sin contar</b> lo que tienes en bolsillos (${cop(enB)})` : ''}.`;
  } else if (!c) {
    hint.textContent = 'Escribe el saldo total con el que arrancas este ciclo.';
  } else {
    hint.textContent = 'El ciclo va desde esta fecha hasta el día antes del siguiente pago.';
  }
  $('#dCiclo').showModal();
  if (!c) setTimeout(() => $('#cMonto').focus(), 60);
}
$('#fCiclo').addEventListener('submit', e => {
  if (e.submitter && e.submitter.value === 'cancel') return;
  const monto = leerMonto($('#cMonto').value);
  if (!monto) { e.preventDefault(); FX.sacudir($('#cMonto')); toast('Escribe el saldo con el que arrancas'); return; }
  FX.vibrar();
  FX.explosionEn(e.submitter);
  const nuevo = !editCiclo;
  const fechaC = $('#cFecha').value || hoyStr();
  accion(nuevo ? 'nuevo ciclo' : 'editar ciclo', () => {
    if (nuevo) {
      // Gastos de ese mismo día registrados antes del pago se quedan en el ciclo anterior.
      preparar();
      const ultimo = [...CICLOS].reverse().find(c => !c.virtual);
      if (ultimo && ultimo.fecha <= fechaC) {
        vivos(db.gastos).filter(g => g.fecha === fechaC && !g.cicloId && cicloIdDe(g) === ultimo.id)
          .forEach(g => upsert('gastos', { id: g.id, cicloId: ultimo.id }));
      }
    }
    upsert('ciclos', { id: editCiclo || uid('c'), fecha: fechaC, monto, nota: $('#cNota').value.trim() });
  });
  if (nuevo) viendoId = null;
  render();
  toast(nuevo ? `¡Nuevo ciclo con ${cop(monto)}!` : 'Ciclo actualizado', true);
});
$('#cBorrar').addEventListener('click', () => {
  if (!editCiclo || !confirm('¿Eliminar este ciclo? Sus gastos pasarán al ciclo anterior según su fecha.')) return;
  accion('eliminar ciclo', () => {
    db.gastos.filter(g => g.cicloId === editCiclo && !g.deleted).forEach(g => upsert('gastos', { id: g.id, cicloId: '' }));
    borrar('ciclos', editCiclo);
  });
  $('#dCiclo').close();
  viendoId = null;
  render();
  toast('Ciclo eliminado', true);
});

/* ---------------- Diálogo: deuda ---------------- */
let editDeuda = null;
function abrirDeuda(id) {
  const d = id ? db.deudas.find(x => x.id === id) : null;
  editDeuda = d ? d.id : null;
  $('#dDeudaT').textContent = d ? 'Editar deuda' : 'Nueva deuda';
  $('#dNombre').value = d ? d.nombre : '';
  ponerMonto($('#dMonto'), d ? d.monto : 0);
  $('#dDia').value = d ? d.dia : '';
  $('#dTerminada').checked = d ? !deudaActiva(d) : false;
  $('#dTerminadaFila').hidden = !d;
  $('#dBorrar').hidden = !d;
  $('#dDeuda').showModal();
}
$('#fDeuda').addEventListener('submit', e => {
  if (e.submitter && e.submitter.value === 'cancel') return;
  const nombre = $('#dNombre').value.trim();
  const monto = leerMonto($('#dMonto').value);
  const dia = Math.min(31, Math.max(1, parseInt($('#dDia').value, 10) || 0));
  if (!nombre || !monto || !$('#dDia').value) {
    e.preventDefault();
    FX.sacudir(!nombre ? $('#dNombre') : !monto ? $('#dMonto') : $('#dDia'));
    toast('Escribe nombre, cuota y día de pago'); return;
  }
  FX.vibrar();
  accion(editDeuda ? 'editar deuda' : 'nueva deuda', () =>
    upsert('deudas', { id: editDeuda || uid('d'), nombre, monto, dia, activa: !$('#dTerminada').checked }));
  render();
  toast(editDeuda ? 'Deuda actualizada' : 'Deuda agregada', true);
});
$('#dBorrar').addEventListener('click', () => {
  if (!editDeuda || !confirm('¿Eliminar esta deuda? Los pagos ya registrados se conservan como gastos.')) return;
  accion('eliminar deuda', () => borrar('deudas', editDeuda));
  $('#dDeuda').close();
  render();
  toast('Deuda eliminada', true);
});

/* ---------------- Diálogo: bolsillo ---------------- */
let editBolsillo = null;
function abrirBolsillo(id) {
  const b = id ? db.bolsillos.find(x => x.id === id) : null;
  editBolsillo = b ? b.id : null;
  $('#dBolsilloT').textContent = b ? 'Editar bolsillo' : '🐷 Nuevo bolsillo';
  $('#bNombre').value = b ? b.nombre : '';
  $('#bSaldo').textContent = b ? `Saldo: ${cop(saldoBolsillos(b.id))}` : 'Aparta aquí dinero que no quieres gastar. No se cuenta en el disponible.';
  $('#bBorrar').hidden = !b;
  $('#dBolsillo').showModal();
  if (!b) setTimeout(() => $('#bNombre').focus(), 60);
}
$('#fBolsillo').addEventListener('submit', e => {
  if (e.submitter && e.submitter.value === 'cancel') return;
  const nombre = $('#bNombre').value.trim();
  if (!nombre) { e.preventDefault(); FX.sacudir($('#bNombre')); toast('Escribe un nombre para el bolsillo'); return; }
  FX.vibrar();
  const obj = { id: editBolsillo || uid('b'), nombre };
  if (!editBolsillo) obj.creado = Date.now();
  accion(editBolsillo ? 'editar bolsillo' : 'nuevo bolsillo', () => upsert('bolsillos', obj));
  render();
  toast(editBolsillo ? 'Bolsillo actualizado' : `Bolsillo «${nombre}» creado`, true);
});
// Eliminar un bolsillo borra su dinero: el disponible no cambia y deja de sumarse en bolsillos.
function eliminarBolsillo(id) {
  const b = db.bolsillos.find(x => x.id === id); if (!b) return false;
  const saldo = saldoBolsillos(id);
  if (!confirm(saldo ? `¿Eliminar el bolsillo «${b.nombre}»? Sus ${cop(saldo)} se borran: no vuelven al disponible.` : `¿Eliminar el bolsillo «${b.nombre}»?`)) return false;
  FX.vibrar();
  accion('eliminar bolsillo', () => borrar('bolsillos', id));
  render();
  toast(`Bolsillo «${b.nombre}» eliminado${saldo ? ` · ${cop(saldo)} borrados` : ''}`, true, 9000);
  return true;
}
$('#bBorrar').addEventListener('click', () => {
  if (editBolsillo && eliminarBolsillo(editBolsillo)) $('#dBolsillo').close();
});

/* ---------------- Diálogo: apartar / sacar de un bolsillo ---------------- */
let editMov = null;
const tipoMov = () => (document.querySelector('input[name=mTipo]:checked') || {}).value || 'apartar';
function ponerTipoMov(t) {
  document.querySelector(`input[name=mTipo][value=${t}]`).checked = true;
  if (!editMov) $('#dMovT').textContent = t === 'sacar' ? 'Sacar del bolsillo' : 'Apartar en bolsillo';
  pintarSaldoMov();
}
function pintarSaldoMov() {
  const bid = $('#mBolsillo').value;
  if (!bid) { $('#mSaldo').textContent = ''; return; }
  const prev = editMov ? db.gastos.find(x => x.id === editMov) : null;
  const saldo = saldoBolsillos(bid) - (prev && prev.bolsilloId === bid ? Number(prev.monto) : 0);
  const act = CICLOS.find(c => c.id === actualId);
  const disp = act ? resumenDe(act).disp + (prev ? Number(prev.monto) : 0) : 0;
  $('#mSaldo').innerHTML = `En el bolsillo: <b>${cop(saldo)}</b> · Disponible: <b>${cop(disp)}</b>`;
}
$('#mTipo').addEventListener('change', () => ponerTipoMov(tipoMov()));
$('#mBolsillo').addEventListener('change', pintarSaldoMov);
function abrirMov(id, bolsilloId, tipo) {
  const g = id ? db.gastos.find(x => x.id === id) : null;
  editMov = g ? g.id : null;
  const bid = g ? g.bolsilloId : bolsilloId;
  const opciones = vivos(db.bolsillos);
  if (bid && !opciones.some(b => b.id === bid)) { const b = db.bolsillos.find(x => x.id === bid); if (b) opciones.push(b); }
  $('#mBolsillo').innerHTML = opciones.map(b => `<option value="${esc(b.id)}">${esc(b.nombre)}</option>`).join('');
  $('#mBolsillo').value = bid || (opciones[0] || {}).id || '';
  $('#dMovT').textContent = g ? 'Editar movimiento de bolsillo' : '';
  ponerTipoMov(g ? (Number(g.monto) < 0 ? 'sacar' : 'apartar') : (tipo || 'apartar'));
  ponerMonto($('#mMonto'), g ? Math.abs(g.monto) : 0);
  $('#mFecha').value = g ? g.fecha : hoyStr();
  $('#mNota').value = g ? g.nota || '' : '';
  $('#mBorrar').hidden = !g;
  $('#dMov').showModal();
  if (!g) setTimeout(() => $('#mMonto').focus(), 60);
}
$('#fMov').addEventListener('submit', e => {
  if (e.submitter && e.submitter.value === 'cancel') return;
  const monto = leerMonto($('#mMonto').value);
  const bid = $('#mBolsillo').value;
  if (!bid) { e.preventDefault(); toast('Primero crea un bolsillo'); return; }
  if (!monto) { e.preventDefault(); FX.sacudir($('#mMonto')); toast('Escribe un monto'); return; }
  const sacar = tipoMov() === 'sacar';
  if (sacar) {
    const prev = editMov ? db.gastos.find(x => x.id === editMov) : null;
    const saldo = saldoBolsillos(bid) - (prev && prev.bolsilloId === bid ? Number(prev.monto) : 0);
    if (monto > saldo) { e.preventDefault(); FX.sacudir($('#mMonto')); toast(`En el bolsillo solo hay ${cop(saldo)}`); return; }
  }
  FX.vibrar();
  FX.explosionEn(e.submitter);
  const obj = { id: editMov || uid('g'), fecha: $('#mFecha').value || hoyStr(), monto: sacar ? -monto : monto, nota: mayus($('#mNota').value), deudaId: '', bolsilloId: bid };
  if (!editMov) { obj.cicloId = ''; obj.creado = Date.now(); }
  const nom = nombreBolsillo(bid);
  accion(editMov ? 'editar movimiento de bolsillo' : sacar ? `sacar ${cop(monto)} de ${nom}` : `apartar ${cop(monto)} en ${nom}`, () => upsert('gastos', obj));
  recienId = obj.id;
  render();
  toast(editMov ? 'Movimiento actualizado' : sacar ? `${cop(monto)} volvieron al disponible` : `🐷 ${cop(monto)} apartados en ${nom}`, true);
});
$('#mBorrar').addEventListener('click', () => {
  if (!editMov || !confirm('¿Eliminar este movimiento del bolsillo?')) return;
  const g = db.gastos.find(x => x.id === editMov);
  accion('eliminar movimiento de bolsillo', () => borrar('gastos', editMov));
  $('#dMov').close();
  render();
  toast(`Eliminado: ${cop(Math.abs(g ? g.monto : 0))} de ${nombreBolsillo(g && g.bolsilloId)}`, true, 9000);
});

document.querySelectorAll('dialog').forEach(d => d.addEventListener('click', e => { if (e.target === d) d.close(); }));
// Enter guarda el formulario (sin esto, el navegador usaría el primer botón: «Cancelar»).
document.querySelectorAll('dialog form').forEach(f => f.addEventListener('keydown', e => {
  if (e.key !== 'Enter' || e.isComposing || e.target.tagName !== 'INPUT' || e.target.type === 'checkbox' || e.target.type === 'radio') return;
  e.preventDefault();
  const ok = f.querySelector('.btn.primario');
  if (f.requestSubmit) f.requestSubmit(ok); else ok.click();
}));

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
  $('#titulo').textContent = { inicio: 'Mi gastación', deudas: 'Deudas', graficos: 'Gráficos', ajustes: 'Ajustes' }[v];
  $('#fab').hidden = v !== 'inicio';
  window.scrollTo(0, 0);
  render();
  FX.moverIndicador();
  FX.revelar($(`#v-${v}`));
}
document.querySelectorAll('.tabs button').forEach(b => b.addEventListener('click', () => irA(b.dataset.v)));
$('#estadoSync').addEventListener('click', () => irA('ajustes'));
$('#fab').addEventListener('click', () => { FX.vibrar(); abrirGasto(); });
$('#btnPago').addEventListener('click', () => { FX.vibrar(); abrirCiclo(); });
$('#btnExtra').addEventListener('click', () => { FX.vibrar(); abrirGasto(null, null, 'ingreso'); });
$('#btnInicial').addEventListener('click', () => {
  const c = cicloViendo();
  if (c && !c.virtual) abrirCiclo(c.id); else abrirCiclo();
});

function cambiarCiclo(delta) {
  const c = cicloViendo(); if (!c) return;
  const nuevo = CICLOS[idxDe(c.id) + delta];
  if (!nuevo) return;
  viendoId = nuevo.id === actualId ? null : nuevo.id;
  FX.vibrar();
  render();
  if (!FX.reducir) $('#heroCard').animate([{ translate: `${delta * 40}px 0`, opacity: .3 }, { translate: '0 0', opacity: 1 }],
    { duration: 450, easing: 'cubic-bezier(.34,1.56,.64,1)' });
}
$('#pAnt').addEventListener('click', () => cambiarCiclo(-1));
$('#pSig').addEventListener('click', () => cambiarCiclo(1));
$('#pLbl').addEventListener('click', () => { if (viendoId) { viendoId = null; FX.vibrar(); render(); } });
$('#lista').addEventListener('click', e => {
  const m = e.target.closest('[data-mov]'); if (m) { abrirMov(m.dataset.mov); return; }
  const b = e.target.closest('[data-id]'); if (b) abrirGasto(b.dataset.id);
});
$('#bolsillos').addEventListener('click', e => {
  const t = e.target;
  if (t.closest('#btnNuevoBolsillo')) { FX.vibrar(); abrirBolsillo(); return; }
  const a = t.closest('[data-apartar]'); if (a) { FX.vibrar(); abrirMov(null, a.dataset.apartar, 'apartar'); return; }
  const s = t.closest('[data-sacar]'); if (s) { FX.vibrar(); abrirMov(null, s.dataset.sacar, 'sacar'); return; }
  const br = t.closest('[data-borrar-bolsillo]'); if (br) { eliminarBolsillo(br.dataset.borrarBolsillo); return; }
  const ed = t.closest('[data-editar-bolsillo]'); if (ed) abrirBolsillo(ed.dataset.editarBolsillo);
});
$('#listaDeudas').addEventListener('click', e => {
  const p = e.target.closest('[data-pagar]');
  if (p) { FX.vibrar(); const d = db.deudas.find(x => x.id === p.dataset.pagar); if (d) abrirGasto(null, d); return; }
  const it = e.target.closest('[data-deuda]');
  if (it) abrirDeuda(it.dataset.deuda);
});
$('#listaTerminadas').addEventListener('click', e => { const b = e.target.closest('[data-editar]'); if (b) abrirDeuda(b.dataset.editar); });
$('#btnNuevaDeuda').addEventListener('click', () => abrirDeuda());
$('#grafico').addEventListener('click', e => {
  const h = e.target.closest('[data-p]');
  selBarra = h && selBarra !== h.dataset.p ? h.dataset.p : null;
  renderGraficos();
});

/* ---------------- Ajustes ---------------- */
$('#btnGuardarUrl').addEventListener('click', async () => {
  const url = $('#urlSheets').value.trim();
  if (url && !/^https:\/\/script\.google\.com\/macros\/s\/[^/]+\/exec/.test(url)) { toast('La URL debe ser la de la aplicación web: https://script.google.com/macros/s/…/exec'); return; }
  cfg.url = url; cfg.error = ''; guardarCfg();
  if (!url) { toast('Sincronización desactivada'); render(); return; }
  await sincronizar(true);
});
$('#btnSyncAhora').addEventListener('click', () => { if (!cfg.url) toast('Primero pega la URL de Google Sheets'); else sincronizar(true); });

function descargar(nombre, contenido, tipo) {
  const blob = new Blob([contenido], { type: tipo });
  const file = new File([blob], nombre, { type: tipo });
  if (navigator.canShare && navigator.canShare({ files: [file] })) { navigator.share({ files: [file], title: nombre }).catch(() => {}); return; }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = nombre;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
$('#btnCsv').addEventListener('click', () => {
  preparar();
  const q = s => `"${String(s ?? '').replace(/"/g, '""')}"`;
  const ciclo = id => { const c = CICLOS.find(x => x.id === id); return c ? (c.virtual ? 'Sin ciclo' : `Desde ${c.fecha}`) : ''; };
  const filas = [['Fecha', 'Ciclo', 'Monto', 'Descripción', 'Tipo']];
  vivos(db.gastos).sort((a, b) => a.fecha.localeCompare(b.fecha))
    .forEach(g => filas.push([g.fecha, ciclo(cicloIdDe(g)), Math.abs(g.monto), g.nota,
      g.bolsilloId ? `${g.monto >= 0 ? 'Apartado a' : 'Sacado de'} bolsillo ${nombreBolsillo(g.bolsilloId)}` : g.deudaId ? 'Deuda' : esIngreso(g) ? 'Ingreso extra' : 'Otro']));
  descargar(`gastos-${hoyStr()}.csv`, '﻿' + filas.map(f => f.map(q).join(';')).join('\r\n'), 'text/csv');
});
$('#btnJson').addEventListener('click', () => descargar(`respaldo-mi-gastacion-${hoyStr()}.json`, JSON.stringify({ app: 'gastos-quincena', v: 2, ...db }, null, 1), 'application/json'));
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

/* ---------------- Tema claro / oscuro ---------------- */
const raiz = document.documentElement;
function aplicarTema(oscuro) {
  raiz.dataset.tema = oscuro ? 'oscuro' : 'claro';
  raiz.dataset.oscuro = oscuro ? '1' : '0';
  $('#metaTema').content = oscuro ? '#0d0a1a' : '#f6f2ff';
}
$('#btnTema').addEventListener('click', () => {
  const oscuro = raiz.dataset.oscuro !== '1';
  localStorage.setItem('gq_tema', oscuro ? 'oscuro' : 'claro');
  FX.vibrar();
  if (document.startViewTransition && !FX.reducir) document.startViewTransition(() => aplicarTema(oscuro)); else aplicarTema(oscuro);
  toast(oscuro ? '🌙 Modo nocturno' : '☀️ Modo diurno');
});
// Si nunca se eligió un tema, sigue el del teléfono.
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', e => {
  if (!localStorage.getItem('gq_tema')) { raiz.dataset.oscuro = e.matches ? '1' : '0'; $('#metaTema').content = e.matches ? '#0d0a1a' : '#f6f2ff'; }
});

/* ---------------- Toast ---------------- */
let toastT;
function toast(msg, conDeshacer, ms) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  if (conDeshacer && pilaDeshacer.length) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'toast-deshacer'; b.textContent = '↶ Deshacer';
    b.addEventListener('click', () => { t.hidden = true; deshacer(); });
    t.append(b);
  }
  clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, ms || (conDeshacer ? 5000 : 2800));
}
$('#btnDeshacer').addEventListener('click', deshacer);
// Ctrl+Z / Cmd+Z en el computador (fuera de los campos de texto)
document.addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z' && !e.target.closest('input, textarea, dialog')) {
    e.preventDefault(); deshacer();
  }
});

/* ---------------- Arranque ---------------- */
render();
renderDeshacer();
FX.moverIndicador();
FX.revelar($('#v-inicio'));
if (document.fonts) document.fonts.ready.then(() => FX.moverIndicador());
if (cfg.url) sincronizar();
window.addEventListener('online', () => { if (cfg.url) sincronizar(); });
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') { render(); if (cfg.url) sincronizar(); }
});
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  // Cuando llega una versión nueva de la app, se recarga sola una vez.
  const habiaControl = !!navigator.serviceWorker.controller;
  let recargada = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (habiaControl && !recargada) { recargada = true; location.reload(); }
  });
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(reg => {
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); });
  }).catch(() => {});
}
