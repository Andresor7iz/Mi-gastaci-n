/**
 * Gastos Quincena — conector con Google Sheets.
 * Pega este código en la hoja: Extensiones > Apps Script, y publícalo como
 * "Aplicación web" (Ejecutar como: Yo · Quién tiene acceso: Cualquier persona).
 *
 * La app envía todos sus registros; aquí se combinan con los de la hoja
 * (gana la versión más reciente según updatedAt) y se devuelve el resultado.
 */

var TABS = {
  Gastos:   { key: 'gastos',   cols: ['id', 'fecha', 'monto', 'nota', 'fijoId', 'updatedAt', 'deleted'] },
  Ingresos: { key: 'ingresos', cols: ['id', 'periodo', 'monto', 'nota', 'updatedAt', 'deleted'] },
  Fijos:    { key: 'fijos',    cols: ['id', 'nombre', 'monto', 'mitad', 'activo', 'updatedAt', 'deleted'] }
};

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
  var out = { ok: true };
  for (var nombre in TABS) {
    var t = TABS[nombre];
    out[t.key] = sincronizarHoja_(ss, nombre, t.cols, body[t.key] || []);
  }
  actualizarResumen_(ss, out);
  return out;
}

function sincronizarHoja_(ss, nombre, cols, entrantes) {
  var sh = ss.getSheetByName(nombre) || ss.insertSheet(nombre);
  var tz = ss.getSpreadsheetTimeZone();
  var mapa = {};
  var ultima = sh.getLastRow();
  if (ultima > 1) {
    var valores = sh.getRange(2, 1, ultima - 1, cols.length).getValues();
    valores.forEach(function (fila) {
      var o = {};
      cols.forEach(function (c, i) {
        var v = fila[i];
        if (v instanceof Date) v = Utilities.formatDate(v, tz, 'yyyy-MM-dd');
        o[c] = v;
      });
      if (o.id) mapa[o.id] = o;
    });
  }
  entrantes.forEach(function (o) {
    if (!o || !o.id) return;
    var actual = mapa[o.id];
    if (!actual || Number(o.updatedAt) > Number(actual.updatedAt)) mapa[o.id] = o;
  });

  var registros = Object.keys(mapa).map(function (k) { return mapa[k]; });
  registros.sort(function (a, b) {
    return String(a.fecha || a.periodo || a.nombre || '').localeCompare(String(b.fecha || b.periodo || b.nombre || ''));
  });
  var filas = registros.map(function (o) {
    return cols.map(function (c) {
      var v = o[c];
      if (v === undefined || v === null) return '';
      if (c === 'deleted' || c === 'activo') return v === true || v === 'TRUE' || v === 'true';
      if (c === 'monto' || c === 'updatedAt') return Number(v) || 0;
      return v;
    });
  });

  sh.clearContents();
  sh.getRange(1, 1, 1, cols.length).setValues([cols]).setFontWeight('bold');
  sh.setFrozenRows(1);
  if (filas.length) {
    // Columnas de texto en formato texto para que Sheets no las convierta.
    cols.forEach(function (c, i) {
      if (c === 'id' || c === 'periodo' || c === 'nota' || c === 'nombre' || c === 'fijoId' || c === 'mitad') {
        sh.getRange(2, i + 1, filas.length, 1).setNumberFormat('@');
      }
      if (c === 'monto') sh.getRange(2, i + 1, filas.length, 1).setNumberFormat('$#,##0');
      if (c === 'fecha') sh.getRange(2, i + 1, filas.length, 1).setNumberFormat('yyyy-mm-dd');
    });
    sh.getRange(2, 1, filas.length, cols.length).setValues(filas);
  }
  return registros;
}

/** Pestaña "Resumen" legible: una fila por quincena. Solo se escribe, la app no la lee. */
function actualizarResumen_(ss, datos) {
  var res = {};
  function q(p) { if (!res[p]) res[p] = { ingreso: 0, fijos: 0, otros: 0 }; return res[p]; }
  datos.gastos.forEach(function (g) {
    if (g.deleted === true || g.deleted === 'TRUE' || g.deleted === 'true') return;
    var f = String(g.fecha).slice(0, 10).split('-');
    var p = f[0] + '-' + f[1] + '-Q' + (Number(f[2]) <= 15 ? 1 : 2);
    if (g.fijoId) q(p).fijos += Number(g.monto) || 0; else q(p).otros += Number(g.monto) || 0;
  });
  datos.ingresos.forEach(function (i) {
    if (i.deleted === true || i.deleted === 'TRUE' || i.deleted === 'true') return;
    q(String(i.periodo)).ingreso += Number(i.monto) || 0;
  });
  var meses = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  var filas = Object.keys(res).sort().reverse().map(function (p) {
    var y = Number(p.slice(0, 4)), m = Number(p.slice(5, 7)), qn = p.slice(-1);
    var fin = qn === '1' ? 15 : new Date(y, m, 0).getDate();
    var r = res[p], total = r.fijos + r.otros;
    return [(qn === '1' ? '1' : '16') + '–' + fin + ' ' + meses[m - 1] + ' ' + y, r.ingreso, r.fijos, r.otros, total, r.ingreso - total];
  });
  var sh = ss.getSheetByName('Resumen') || ss.insertSheet('Resumen', 0);
  sh.clearContents();
  sh.getRange(1, 1, 1, 6).setValues([['Quincena', 'Ingreso', 'Fijos', 'Otros', 'Total gastado', 'Saldo']]).setFontWeight('bold');
  sh.setFrozenRows(1);
  if (filas.length) {
    sh.getRange(2, 1, filas.length, 6).setValues(filas);
    sh.getRange(2, 2, filas.length, 5).setNumberFormat('$#,##0');
  }
}

function responder_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
