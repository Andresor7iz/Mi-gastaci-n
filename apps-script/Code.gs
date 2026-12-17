/**
 * Mi gastación — conector con Google Sheets (versión 3: ciclos de pago, deudas y bolsillos).
 * Pega este código en la hoja: Extensiones > Apps Script, y publícalo como
 * "Aplicación web" (Ejecutar como: Yo · Usuarios con acceso: Cualquiera).
 * Si ya estaba publicado: Implementar > Gestionar implementaciones > ✏️ > Versión: Nueva versión.
 *
 * Los ingresos extra llegan en Gastos con monto negativo.
 * Los movimientos de bolsillos llegan en Gastos con bolsilloId: positivo = apartar, negativo = sacar.
 *
 * La app envía todos sus registros; aquí se combinan con los de la hoja
 * (gana la versión más reciente según updatedAt) y se devuelve el resultado.
 */

var VERSION = 3;
var TABS = {
  Gastos: { key: 'gastos', cols: ['id', 'fecha', 'monto', 'nota', 'deudaId', 'cicloId', 'bolsilloId', 'updatedAt', 'deleted'] },
  Ciclos: { key: 'ciclos', cols: ['id', 'fecha', 'monto', 'nota', 'updatedAt', 'deleted'] },
  Deudas: { key: 'deudas', cols: ['id', 'nombre', 'monto', 'dia', 'activa', 'updatedAt', 'deleted'] },
  Bolsillos: { key: 'bolsillos', cols: ['id', 'nombre', 'creado', 'updatedAt', 'deleted'] }
};
var TEXTO = ['id', 'nota', 'nombre', 'deudaId', 'cicloId', 'bolsilloId'];

function doGet() {
  return responder_(sincronizar_({}));
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var body = JSON.parse(e.postData.contents || '{}');
    return responder_(sincronizar_(body));
  } catch (err) {
    return responder_({ ok: false, error: String(err) });
  } finally {
    lock.releaseLock();
  }
}

function sincronizar_(body) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var out = { ok: true, version: VERSION };
  for (var nombre in TABS) {
    var t = TABS[nombre];
    out[t.key] = sincronizarHoja_(ss, nombre, t.cols, body[t.key] || []);
  }
  limpiarHojasViejas_(ss);
  actualizarResumen_(ss, out);
  return out;
}

function esVerdad_(v) { return v === true || v === 'TRUE' || v === 'true'; }

function sincronizarHoja_(ss, nombre, cols, entrantes) {
  var sh = ss.getSheetByName(nombre) || ss.insertSheet(nombre);
  var tz = ss.getSpreadsheetTimeZone();
  var mapa = {};
  var ultima = sh.getLastRow(), ancho = sh.getLastColumn();
  if (ultima > 1 && ancho > 0) {
    // Se lee por nombre de columna, así sobrevive a cambios de orden.
    var datos = sh.getRange(1, 1, ultima, ancho).getValues();
    var cab = datos[0].map(String);
    for (var r = 1; r < datos.length; r++) {
      var o = {};
      cab.forEach(function (c, i) {
        var v = datos[r][i];
        if (v instanceof Date) v = Utilities.formatDate(v, tz, 'yyyy-MM-dd');
        if (c) o[c] = v;
      });
      if (o.id) mapa[o.id] = o;
    }
  }
  entrantes.forEach(function (o) {
    if (!o || !o.id) return;
    var actual = mapa[o.id];
    if (!actual || Number(o.updatedAt) > Number(actual.updatedAt)) mapa[o.id] = o;
  });

  var registros = Object.keys(mapa).map(function (k) { return mapa[k]; });
  registros.sort(function (a, b) {
    return String(a.fecha || a.nombre || '').localeCompare(String(b.fecha || b.nombre || '')) || String(a.id).localeCompare(String(b.id));
  });
  var filas = registros.map(function (o) {
    return cols.map(function (c) {
      var v = o[c];
      if (c === 'deleted') return esVerdad_(v);
      if (c === 'activa') return !(v === false || v === 'FALSE' || v === 'false');
      if (v === undefined || v === null) return '';
      if (c === 'monto' || c === 'updatedAt' || c === 'dia' || c === 'creado') return Number(v) || 0;
      return v;
    });
  });

  sh.clear();
  sh.getRange(1, 1, 1, cols.length).setValues([cols]).setFontWeight('bold');
  sh.setFrozenRows(1);
  if (filas.length) {
    cols.forEach(function (c, i) {
      var rango = sh.getRange(2, i + 1, filas.length, 1);
      if (TEXTO.indexOf(c) >= 0) rango.setNumberFormat('@');
      // Gastos en rojo; ingresos extra (monto negativo) en verde con signo +.
      if (c === 'monto') rango.setNumberFormat(nombre === 'Gastos' ? '[Red]-$#,##0;[Green]+$#,##0;$0' : '$#,##0');
      if (c === 'fecha') rango.setNumberFormat('yyyy-mm-dd');
    });
    sh.getRange(2, 1, filas.length, cols.length).setValues(filas);
  }
  return registros;
}

/** Borra las pestañas de la versión 1 (Ingresos, Fijos) si están vacías. */
function limpiarHojasViejas_(ss) {
  ['Ingresos', 'Fijos'].forEach(function (n) {
    var sh = ss.getSheetByName(n);
    if (sh && sh.getLastRow() <= 1 && ss.getSheets().length > 1) ss.deleteSheet(sh);
  });
}

/** Pestaña "Resumen" legible: una fila por ciclo de pago. Solo se escribe, la app no la lee. */
function actualizarResumen_(ss, datos) {
  var ciclos = datos.ciclos.filter(function (c) { return !esVerdad_(c.deleted); })
    .sort(function (a, b) { return String(a.fecha).localeCompare(String(b.fecha)) || String(a.id).localeCompare(String(b.id)); });
  var ids = {};
  ciclos.forEach(function (c) { ids[c.id] = { c: c, deudas: 0, otros: 0, extra: 0, bolsillos: 0, n: 0 }; });
  var sinCiclo = { deudas: 0, otros: 0, extra: 0, bolsillos: 0, n: 0 };
  datos.gastos.forEach(function (g) {
    if (esVerdad_(g.deleted)) return;
    var cid = g.cicloId && ids[g.cicloId] ? g.cicloId : null;
    if (!cid) {
      var f = String(g.fecha).slice(0, 10);
      ciclos.forEach(function (c) { if (String(c.fecha) <= f) cid = c.id; });
    }
    var acc = cid ? ids[cid] : sinCiclo;
    var m = Number(g.monto) || 0;
    if (g.bolsilloId) acc.bolsillos += m; else if (g.deudaId) acc.deudas += m; else if (m < 0) acc.extra -= m; else acc.otros += m;
    acc.n++;
  });
  var filas = [];
  ciclos.forEach(function (c, i) {
    var a = ids[c.id], sig = ciclos[i + 1];
    var total = a.deudas + a.otros, ini = Number(c.monto) || 0;
    filas.push([String(c.fecha), sig ? String(sig.fecha) : 'ciclo actual', ini, a.extra, a.deudas, a.otros, total, a.bolsillos, ini + a.extra - total - a.bolsillos, a.n]);
  });
  if (sinCiclo.n) filas.unshift(['(sin ciclo)', '', 0, sinCiclo.extra, sinCiclo.deudas, sinCiclo.otros, sinCiclo.deudas + sinCiclo.otros, sinCiclo.bolsillos, 0, sinCiclo.n]);
  filas.reverse();

  var sh = ss.getSheetByName('Resumen') || ss.insertSheet('Resumen', 0);
  sh.clear();
  var cab = ['Inicio del ciclo', 'Siguiente pago', 'Saldo inicial', 'Ingresos extra', 'Deudas', 'Otros gastos', 'Total gastado', 'A bolsillos', 'Disponible', 'N.º movimientos'];
  sh.getRange(1, 1, 1, cab.length).setValues([cab]).setFontWeight('bold');
  sh.setFrozenRows(1);
  if (filas.length) {
    sh.getRange(2, 1, filas.length, 2).setNumberFormat('@');
    sh.getRange(2, 1, filas.length, cab.length).setValues(filas);
    sh.getRange(2, 3, filas.length, 7).setNumberFormat('$#,##0');
    sh.getRange(2, 4, filas.length, 1).setFontColor('#059669');
    sh.getRange(2, 5, filas.length, 3).setFontColor('#dc2626');
    sh.getRange(2, 8, filas.length, 1).setFontColor('#7c3aed');
  }
}

function responder_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
