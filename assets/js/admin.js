// Panel de administración: resumen, inscripciones con su trazabilidad, pagos registrados a mano,
// códigos (lotes, personales, listas de documentos, QR), libro de pagos y control.
// Todo se lee de la API con la llave de administración; la página no guarda datos.
(function () {
  'use strict';
  var XR = window.XR;
  var $ = function (id) { return document.getElementById(id); };
  var KEY = 'xr_admin_key';
  var data = { codes: [], payments: [], regs: [], control: null, event: null };
  var testView = false, currentTab = 'resumen';
  // Con «Datos de prueba» activo, cada consulta pide solo las inscripciones de prueba.
  function q(path) { return testView ? path + (path.indexOf('?') < 0 ? '?' : '&') + 'test=1' : path; }

  function el(tag, attrs, children) {
    var n = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      if (k === 'text') n.textContent = attrs[k]; else if (k === 'class') n.className = attrs[k]; else n.setAttribute(k, attrs[k]);
    });
    (children || []).forEach(function (c) { n.appendChild(c); });
    return n;
  }

  function showAlert(msg) { var a = $('alert'); a.textContent = msg; a.className = 'alert'; a.hidden = false; }
  function showOk(msg) { var a = $('alert'); a.textContent = msg; a.className = 'alert ok'; a.hidden = false; }
  function hideAlert() { $('alert').hidden = true; }
  function busy(btn, on) { if (on) { btn.dataset.label = btn.textContent; btn.textContent = 'Un momento…'; btn.disabled = true; } else { btn.textContent = btn.dataset.label || btn.textContent; btn.disabled = false; } }

  function fail(err) {
    if (err && err.status === 401) { logout(); $('login-alert').textContent = 'Llave incorrecta.'; $('login-alert').hidden = false; return; }
    showAlert((err && err.message) || 'Ocurrió un error.');
  }

  function dateTime(iso) {
    if (!iso) return '';
    var d = new Date(new Date(iso).getTime() - 5 * 3600000);
    var p = function (n) { return String(n).padStart(2, '0'); };
    return d.getUTCFullYear() + '-' + p(d.getUTCMonth() + 1) + '-' + p(d.getUTCDate()) + ' ' + p(d.getUTCHours()) + ':' + p(d.getUTCMinutes());
  }

  var STATUS = { draft: 'Borrador', reserved: 'Reservada', paid: 'Pagada', expired: 'Vencida', cancelled: 'Cancelada', transferred: 'Cedida' };
  var STATUS_PILL = { paid: 'ok', reserved: 'warn' };
  var PLAN = { full: 'Pago completo', split: 'Reserva + saldo' };
  var SIZES = ['XS', 'S', 'M', 'L', 'XL', 'XXL', '3XL'];
  function statusPill(st) { return el('span', { class: 'pill ' + (STATUS_PILL[st] || ''), text: STATUS[st] || st }); }
  function jerseyText(r) { return r.jersey_included === true ? 'Sí' : r.jersey_included === false ? 'No' : ''; }

  function discountText(c) { return c.type === 'percent' ? c.value + ' %' : XR.cop(c.value); }

  // ---------- tablas ----------

  function table(id, columns, rows, emptyText, onRow) {
    var t = typeof id === 'string' ? $(id) : id;
    t.textContent = '';
    if (!rows.length) { t.appendChild(el('tbody', {}, [el('tr', {}, [el('td', { class: 'empty', text: emptyText })])])); return; }
    t.appendChild(el('thead', {}, [el('tr', {}, columns.map(function (c) { return el('th', { class: c.cls || '', text: c.label }); }))]));
    var body = el('tbody');
    rows.forEach(function (r) {
      var tr = el('tr', r._off ? { class: 'off' } : {});
      if (onRow) {
        tr.tabIndex = 0;
        tr.addEventListener('click', function (e) { if (!e.target.closest('button, a, summary')) onRow(r); });
        tr.addEventListener('keydown', function (e) { if (e.key === 'Enter') onRow(r); });
      }
      columns.forEach(function (c) {
        var v = c.get(r);
        var td = el('td', { class: c.cls || '' });
        if (v instanceof Node) td.appendChild(v); else td.textContent = v == null ? '' : String(v);
        tr.appendChild(td);
      });
      body.appendChild(tr);
    });
    t.appendChild(body);
  }

  function csv(filename, header, rows) {
    var esc = function (v) {
      var isText = typeof v === 'string';
      v = v == null ? '' : String(v);
      // Un texto que empieza por = + - @ (o tab/retorno) Excel lo ejecuta como fórmula: se antepone ' para que quede como texto.
      if (isText && /^[=+\-@\t\r]/.test(v)) v = "'" + v;
      return /[";\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
    };
    var text = '﻿' + [header].concat(rows).map(function (r) { return r.map(esc).join(';'); }).join('\r\n');
    var a = el('a', { href: URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' })), download: filename });
    document.body.appendChild(a); a.click(); a.remove();
  }

  // ---------- QR ----------

  function codeUrl(code) {
    var site = (XR.cfg.siteUrl || window.location.origin + window.location.pathname.replace(/\/[^/]*$/, '')).replace(/\/+$/, '');
    return site + '/inscripcion.html?codigo=' + encodeURIComponent(code);
  }
  function qrSvg(text) {
    var q = window.qrcode(0, 'M'); q.addData(text); q.make();
    return q.createSvgTag({ cellSize: 6, margin: 2, scalable: true });
  }
  function qrPng(text, name) {
    var q = window.qrcode(0, 'M'); q.addData(text); q.make();
    var n = q.getModuleCount(), cell = 12, m = 4 * cell, size = n * cell + 2 * m;
    var cv = el('canvas', { width: size, height: size }), ctx = cv.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, size, size); ctx.fillStyle = '#000';
    for (var r = 0; r < n; r++) for (var c = 0; c < n; c++) if (q.isDark(r, c)) ctx.fillRect(m + c * cell, m + r * cell, cell, cell);
    var a = el('a', { href: cv.toDataURL('image/png'), download: name + '.png' });
    document.body.appendChild(a); a.click(); a.remove();
  }

  var current = null;
  function openQr(c) {
    current = c;
    var url = codeUrl(c.code);
    $('qr-svg').innerHTML = qrSvg(url);
    $('qr-code').textContent = c.code;
    $('qr-desc').textContent = 'Descuento ' + discountText(c) + (c.allowed_doc_number ? ' · solo documento ' + c.allowed_doc_number : '') + (c.note ? ' · ' + c.note : '');
    $('qr-url').textContent = url;
    $('qr-dialog').showModal();
  }
  $('qr-close').addEventListener('click', function () { $('qr-dialog').close(); });
  $('qr-png').addEventListener('click', function () { qrPng(codeUrl(current.code), 'QR-' + current.code); });
  $('qr-copy').addEventListener('click', function () {
    var b = $('qr-copy'), url = codeUrl(current.code);
    (navigator.clipboard ? navigator.clipboard.writeText(url) : Promise.reject()).then(function () { b.textContent = 'Copiado'; }, function () { window.prompt('Copia el enlace:', url); });
    setTimeout(function () { b.textContent = 'Copiar enlace'; }, 1500);
  });

  // ---------- resumen ----------

  function loadSummary() {
    return XR.api('GET', q('/admin/summary')).then(function (s) {
      if (testView && !s.test_mode_available) {
        $('testbar-text').innerHTML = '<strong>Viendo datos de prueba.</strong> El modo prueba está apagado en el servidor: falta la llave TEST_MODE_KEY.';
      }
      var count = function (st) { var r = s.registrations.filter(function (x) { return x.status === st; })[0]; return r ? r.n : 0; };
      var tiles = [
        ['Recaudado', XR.cop(s.collected_cents), 'accent'],
        ['Saldos por cobrar', XR.cop(s.receivable_cents), ''],
        ['Pagos aprobados', String(s.approved_payments), ''],
        ['Inscripciones pagadas', String(count('paid')), ''],
        ['Cupos reservados', String(count('reserved')), ''],
      ];
      if (s.jersey_included || s.jersey_excluded) tiles.push(['Pagadas con jersey', String(s.jersey_included), ''], ['Pagadas sin jersey', String(s.jersey_excluded), '']);
      $('tiles').textContent = '';
      tiles.forEach(function (t) { $('tiles').appendChild(el('div', { class: 'tile ' + t[2] }, [el('span', { text: t[0] }), el('strong', { text: t[1] })])); });
      table('by-status', [{ label: 'Estado', get: function (r) { return STATUS[r.status] || r.status; } }, { label: 'Cantidad', cls: 'num', get: function (r) { return r.n; } }], s.registrations, 'Aún no hay inscripciones.');
      table('by-distance', [{ label: 'Distancia', get: function (r) { return r.distance; } }, { label: 'Cupos', cls: 'num', get: function (r) { return r.n; } }], s.by_distance, 'Aún no hay cupos tomados.');
    });
  }

  // ---------- códigos ----------

  function codeState(c) {
    if (!c.active) return ['Desactivado', ''];
    if (c.valid_until && new Date(c.valid_until) < new Date()) return ['Vencido', ''];
    if (c.max_redemptions != null && c.redeemed_count >= c.max_redemptions) return ['Usado', 'ok'];
    if (c.applied_unpaid > 0) return ['Aplicado sin pagar', 'warn'];
    return ['Disponible', ''];
  }

  function paintCodes() {
    var f = $('batch-filter').value;
    var rows = data.codes.filter(function (c) { return !f || c.batch === f; });
    rows.forEach(function (c) { var s = codeState(c)[0]; c._off = s === 'Usado' || s === 'Vencido' || s === 'Desactivado'; });
    $('codes-count').textContent = rows.length + ' códigos · ' + rows.filter(function (c) { return codeState(c)[0] === 'Disponible'; }).length + ' disponibles';
    table('codes', [
      { label: 'Código', cls: 'mono', get: function (c) { return c.code; } },
      { label: 'Descuento', cls: 'num', get: discountText },
      { label: 'Usos', cls: 'num', get: function (c) { return c.redeemed_count + ' / ' + (c.max_redemptions == null ? '∞' : c.max_redemptions) + (c.overage_count ? ' (+' + c.overage_count + ')' : ''); } },
      { label: 'Estado', get: function (c) { var s = codeState(c); return el('span', { class: 'pill ' + s[1], text: s[0] }); } },
      { label: 'Documento', get: function (c) { return c.allowed_doc_number || ''; } },
      { label: 'Vence', get: function (c) { return c.valid_until ? dateTime(c.valid_until).slice(0, 10) : ''; } },
      { label: 'Nota', cls: 'wrap', get: function (c) { return c.note || ''; } },
      { label: 'Lote', get: function (c) { return c.batch || ''; } },
      { label: 'QR', get: function (c) { var b = el('button', { class: 'link', type: 'button', text: 'Ver QR' }); b.addEventListener('click', function () { openQr(c); }); return b; } },
      { label: 'Acciones', get: codeActions },
    ], rows, 'Aún no hay códigos.');
    return rows;
  }

  // Desactivar o activar y cambiar el vencimiento, código por código. Un código ya usado no tiene acciones.
  function codeActions(c) {
    if (c.max_redemptions != null && c.redeemed_count >= c.max_redemptions) return '';
    var toggle = el('button', { class: 'link', type: 'button', text: c.active ? 'Desactivar' : 'Activar' });
    toggle.addEventListener('click', function () { toggleCode(c, toggle); });
    var until = el('button', { class: 'link', type: 'button', text: 'Cambiar fecha' });
    until.addEventListener('click', function () { openUntil(c); });
    return el('span', { class: 'acts' }, [toggle, until]);
  }

  function patchCode(code, body) { return XR.api('PATCH', '/admin/promo-codes/' + encodeURIComponent(code), body); }

  function toggleCode(c, btn) {
    hideAlert();
    var off = c.active;
    var msg = off
      ? '¿Desactivar el código ' + c.code + '? Nadie podrá aplicarlo ni pagar con él; quien lo tenga aplicado sin pagar tendrá que quitarlo. Lo que ya se pagó no cambia.'
      : '¿Activar de nuevo el código ' + c.code + '?';
    if (!window.confirm(msg)) return;
    busy(btn, true);
    patchCode(c.code, { active: !off }).then(function () {
      return loadCodes().then(function () { showOk('Código ' + c.code + (off ? ' desactivado.' : ' activado.')); });
    }).catch(function (err) { busy(btn, false); fail(err); });
  }

  var untilFor = null;
  function openUntil(c) {
    hideAlert();
    untilFor = c;
    $('cd-title').textContent = 'Vencimiento de ' + c.code;
    $('cd-desc').textContent = 'Descuento ' + discountText(c) + (c.allowed_doc_number ? ' · solo documento ' + c.allowed_doc_number : '') +
      ' · hoy ' + (c.valid_until ? 'vence el ' + dateTime(c.valid_until).slice(0, 10) : 'no vence');
    $('cd-until').value = c.valid_until ? dateTime(c.valid_until).slice(0, 10) : '';
    $('cd-none').checked = !c.valid_until;
    $('cd-until').disabled = !c.valid_until;
    $('cd-alert').hidden = true;
    $('code-dialog').showModal();
  }
  $('cd-none').addEventListener('change', function (e) { $('cd-until').disabled = e.target.checked; if (!e.target.checked) $('cd-until').focus(); });
  $('cd-cancel').addEventListener('click', function () { $('code-dialog').close(); });
  $('cd-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var none = $('cd-none').checked, day = $('cd-until').value, c = untilFor;
    if (!none && !/^\d{4}-\d{2}-\d{2}$/.test(day)) { $('cd-alert').textContent = 'Elige la fecha o marca «Sin vencimiento».'; $('cd-alert').hidden = false; return; }
    var btn = $('cd-save');
    busy(btn, true);
    patchCode(c.code, { valid_until: none ? null : day + 'T23:59:59-05:00' }).then(function () {
      busy(btn, false);
      $('code-dialog').close();
      return loadCodes().then(function () { showOk('Código ' + c.code + (none ? ': sin vencimiento.' : ': vence el ' + day + '.')); });
    }).catch(function (err) {
      busy(btn, false);
      if (err.status === 401) { $('code-dialog').close(); fail(err); return; }
      $('cd-alert').textContent = err.message; $('cd-alert').hidden = false;
    });
  });

  function loadCodes(selectBatch) {
    return XR.api('GET', '/admin/promo-codes').then(function (res) {
      data.codes = res.codes;
      var sel = $('batch-filter'), keep = selectBatch || sel.value, seen = {};
      sel.textContent = '';
      sel.appendChild(el('option', { value: '', text: 'Todos los lotes' }));
      res.codes.forEach(function (c) { if (c.batch && !seen[c.batch]) { seen[c.batch] = 1; sel.appendChild(el('option', { value: c.batch, text: c.batch })); } });
      sel.value = seen[keep] ? keep : '';
      paintCodes();
    });
  }

  function readDiscount(prefix) {
    var type = $(prefix + '-type').value, raw = Number($(prefix + '-value').value.replace(/[^\d]/g, ''));
    if (!raw) throw new Error('Escribe el valor del descuento.');
    if (type === 'percent' && raw > 100) throw new Error('El porcentaje no puede pasar de 100.');
    var until = $(prefix + '-until').value;
    return { type: type, value: type === 'percent' ? raw : raw * 100, valid_until: until ? until + 'T23:59:59-05:00' : null, note: $(prefix + '-note').value.trim() || null };
  }
  ['b', 'p', 'l'].forEach(function (p) {
    $(p + '-type').addEventListener('change', function (e) { $(p + '-value-label').textContent = e.target.value === 'percent' ? 'Descuento (%)' : 'Descuento (pesos)'; $(p + '-value').value = ''; });
  });

  $('batch-form').addEventListener('submit', function (e) {
    e.preventDefault(); hideAlert();
    var btn = e.target.querySelector('button'), body;
    try { body = readDiscount('b'); } catch (err) { showAlert(err.message); return; }
    body.count = Number($('b-count').value); body.prefix = $('b-prefix').value.trim();
    busy(btn, true);
    XR.api('POST', '/admin/promo-codes/batch', body).then(function (res) { return loadCodes(res.batch); }).catch(fail).then(function () { busy(btn, false); });
  });

  $('personal-form').addEventListener('submit', function (e) {
    e.preventDefault(); hideAlert();
    var btn = e.target.querySelector('button'), body, doc = $('p-doc').value.trim().toUpperCase();
    if (!/^[0-9A-Z]{5,15}$/.test(doc)) { showAlert('Escribe el documento de la persona.'); return; }
    try { body = readDiscount('p'); } catch (err) { showAlert(err.message); return; }
    var rnd = ''; var buf = crypto.getRandomValues(new Uint8Array(6)), abc = 'ABCDEFGHJKMNPQRSTVWXYZ23456789';
    for (var i = 0; i < 6; i++) rnd += abc[buf[i] % abc.length];
    body.code = $('p-code').value.trim() || 'P-' + rnd;
    body.allowed_doc_number = doc; body.max_redemptions = 1; body.batch = 'PERSONALES';
    busy(btn, true);
    XR.api('POST', '/admin/promo-codes', body).then(function (row) {
      $('p-doc').value = ''; $('p-code').value = '';
      return loadCodes('PERSONALES').then(function () { var c = data.codes.filter(function (x) { return x.code === row.code; })[0]; if (c) openQr(c); });
    }).catch(fail).then(function () { busy(btn, false); });
  });

  $('batch-filter').addEventListener('change', paintCodes);
  $('codes-csv').addEventListener('click', function () {
    var rows = paintCodes();
    csv('codigos-xuacha.csv', ['Codigo', 'Tipo', 'Valor', 'Usos', 'Cupo', 'Estado', 'Documento', 'Vence', 'Nota', 'Lote', 'Enlace'],
      rows.map(function (c) { return [c.code, c.type === 'percent' ? 'porcentaje' : 'fijo', c.type === 'percent' ? c.value : c.value / 100, c.redeemed_count, c.max_redemptions, codeState(c)[0], c.allowed_doc_number, c.valid_until ? dateTime(c.valid_until).slice(0, 10) : '', c.note, c.batch, codeUrl(c.code)]; }));
  });
  $('codes-print').addEventListener('click', function () {
    var rows = paintCodes().filter(function (c) { return codeState(c)[0] === 'Disponible' || codeState(c)[0] === 'Aplicado sin pagar'; });
    if (!rows.length) { showAlert('No hay códigos disponibles para imprimir en este filtro.'); return; }
    if (rows.length > 150 && !window.confirm('Se imprimirán ' + rows.length + ' códigos. ¿Continuar?')) return;
    var sheet = $('print-sheet'); sheet.textContent = '';
    rows.forEach(function (c) {
      var card = el('div', { class: 'ps-card' }, [el('div', { class: 'ps-event', text: data.event ? data.event.name : 'XUACHA RACE' })]);
      var q = el('div'); q.innerHTML = qrSvg(codeUrl(c.code)); card.appendChild(q);
      card.appendChild(el('div', { class: 'ps-code', text: c.code }));
      card.appendChild(el('div', { class: 'ps-desc', text: 'Descuento ' + discountText(c) + (c.valid_until ? ' · hasta ' + dateTime(c.valid_until).slice(0, 10) : '') }));
      if (c.allowed_doc_number) card.appendChild(el('div', { class: 'ps-desc', text: 'Solo para el documento ' + c.allowed_doc_number }));
      sheet.appendChild(card);
    });
    window.print();
  });

  // ---------- pagos ----------

  function loadLedger() {
    return XR.api('GET', q('/admin/ledger')).then(function (res) {
      data.payments = res.payments;
      var total = res.payments.reduce(function (s, p) { return s + p.amount_cents; }, 0);
      $('ledger-total').textContent = res.payments.length + ' pagos aprobados · ' + XR.cop(total) + ' recaudados';
      table('ledger', [
        { label: 'Fecha', get: function (p) { return dateTime(p.paid_at); } },
        { label: 'Referencia', cls: 'mono', get: function (p) { return p.reference; } },
        { label: 'Valor', cls: 'num', get: function (p) { return XR.cop(p.amount_cents); } },
        { label: 'Cuota', cls: 'num', get: function (p) { return p.plan === 'split' ? p.installment + ' de 2' : 'Única'; } },
        { label: 'Medio', get: function (p) { return p.method_type || ''; } },
        { label: 'Comprobante o ID', cls: 'mono', get: function (p) { return p.gateway_tx_id || ''; } },
        { label: 'Participante', get: function (p) { return p.full_name; } },
        { label: 'Documento', get: function (p) { return p.doc_type + ' ' + p.doc_number; } },
        { label: 'Distancia', get: function (p) { return p.distance || ''; } },
        { label: 'Código', cls: 'mono', get: function (p) { return p.promo_code || ''; } },
        { label: 'Estado', get: function (p) { return STATUS[p.registration_status] || p.registration_status; } },
      ], res.payments.slice().reverse(), 'Aún no hay pagos aprobados.');
    });
  }
  $('ledger-csv').addEventListener('click', function () {
    csv(testView ? 'pagos-prueba-xuacha.csv' : 'pagos-xuacha.csv', ['Fecha', 'Referencia', 'ID pasarela o comprobante', 'Valor', 'Cuota', 'Plan', 'Medio', 'Inscripcion', 'Estado', 'Nombre', 'Tipo doc', 'Documento', 'Correo', 'WhatsApp', 'Distancia', 'Categoria', 'Precio base', 'Descuento', 'Total inscripcion', 'Codigo'],
      data.payments.map(function (p) { return [dateTime(p.paid_at), p.reference, p.gateway_tx_id, p.amount_cents / 100, p.installment, p.plan, p.method_type, p.short_id, STATUS[p.registration_status] || p.registration_status, p.full_name, p.doc_type, p.doc_number, p.email, p.whatsapp_e164, p.distance, p.category, p.base_cents / 100, p.discount_cents / 100, p.total_cents / 100, p.promo_code]; }));
  });

  // ---------- control ----------

  var ACTIONS = { duplicate_payment: 'Pago duplicado de una cuota', amount_mismatch: 'Monto distinto al esperado', voided_after_approved: 'Pago anulado después de aprobado', payment_on_closed_registration: 'Pago sobre inscripción cerrada', promo_over_limit: 'Código usado por encima de su cupo', unknown_reference: 'Evento con referencia desconocida' };

  function loadControl() {
    return XR.api('GET', q('/admin/control')).then(function (res) {
      data.control = res;
      var n = res.mismatches.length + res.review.length, v = $('verdict'), badge = $('control-badge');
      v.className = 'verdict ' + (n ? 'bad' : 'ok');
      v.textContent = n ? n + (n === 1 ? ' caso requiere' : ' casos requieren') + ' revisión.' : 'Todo cuadra: cada inscripción corresponde con lo cobrado.';
      badge.hidden = !n; badge.textContent = String(n);
      var regCols = [
        { label: 'Inscripción', cls: 'mono', get: function (r) { return r.short_id; } },
        { label: 'Participante', get: function (r) { return r.full_name; } },
        { label: 'Documento', get: function (r) { return r.doc_number; } },
        { label: 'Estado', get: function (r) { return STATUS[r.status] || r.status; } },
        { label: 'Total', cls: 'num', get: function (r) { return XR.cop(r.total_cents); } },
        { label: 'Cobrado', cls: 'num', get: function (r) { return XR.cop(r.collected_cents); } },
      ];
      table('mismatches', regCols.concat([{ label: 'Problema', cls: 'wrap', get: function (r) { return r.problem; } }]), res.mismatches, 'Sin diferencias.');
      table('retained', regCols, res.retained, 'No hay reservas retenidas.');
      table('review', [
        { label: 'Fecha', get: function (r) { return dateTime(r.at); } },
        { label: 'Caso', get: function (r) { return ACTIONS[r.action] || r.action; } },
        { label: 'Inscripción', cls: 'mono', get: function (r) { return r.short_id || ''; } },
        { label: 'Referencia', cls: 'mono', get: function (r) { return (r.detail && r.detail.reference) || ''; } },
        { label: 'Valor recibido', cls: 'num', get: function (r) { return r.detail && r.detail.amountInCents != null ? XR.cop(r.detail.amountInCents) : ''; } },
      ], res.review, 'Sin casos por revisar.');
    });
  }

  // ---------- códigos personales desde una lista de documentos ----------

  // Toma cada valor de la lista (líneas, comas, punto y coma o tabulaciones) y deja solo los que
  // parecen un documento: sin puntos ni espacios, 5 a 15 letras o números y al menos un número.
  function parseDocs(text) {
    var seen = {}, out = [];
    String(text || '').split(/[\r\n,;\t]+/).forEach(function (raw) {
      var d = raw.replace(/^["']|["']$/g, '').trim().toUpperCase().replace(/[.\s-]/g, '');
      if (/^[0-9A-Z]{5,15}$/.test(d) && /\d/.test(d) && !seen[d]) { seen[d] = 1; out.push(d); }
    });
    return out;
  }
  function paintDocCount() {
    var n = parseDocs($('l-docs').value).length;
    $('l-count').textContent = n === 1 ? '1 documento' : n + ' documentos';
  }
  $('l-docs').addEventListener('input', paintDocCount);
  $('l-file').addEventListener('change', function (e) {
    var f = e.target.files && e.target.files[0];
    if (!f) return;
    if (f.size > 1024 * 1024) { showAlert('El archivo es muy grande (máximo 1 MB).'); return; }
    var reader = new FileReader();
    reader.onload = function () {
      var docs = parseDocs(String(reader.result || ''));
      var current = parseDocs($('l-docs').value);
      $('l-docs').value = current.concat(docs.filter(function (d) { return current.indexOf(d) < 0; })).join('\n');
      paintDocCount();
      e.target.value = '';
    };
    reader.readAsText(f);
  });
  $('list-form').addEventListener('submit', function (e) {
    e.preventDefault(); hideAlert();
    var btn = e.target.querySelector('button[type=submit]'), body, docs = parseDocs($('l-docs').value);
    if (!docs.length) { showAlert('Agrega al menos un número de documento.'); return; }
    if (docs.length > 1000) { showAlert('Máximo 1000 documentos por carga: divide la lista.'); return; }
    var batch = $('l-batch').value.trim().toUpperCase();
    if (!batch) { showAlert('Ponle nombre al lote (por ejemplo, el club o el convenio).'); $('l-batch').focus(); return; }
    try { body = readDiscount('l'); } catch (err) { showAlert(err.message); return; }
    body.docs = docs; body.batch = batch; body.prefix = $('l-prefix').value.trim() || 'P';
    busy(btn, true);
    XR.api('POST', '/admin/promo-codes/personal', body).then(function (res) {
      $('l-result').textContent = res.count + ' códigos creados en el lote ' + res.batch +
        (res.skipped.length ? ' · ' + res.skipped.length + ' documentos ya tenían código en este lote' : '') +
        '. Descarga el CSV para enviar a cada persona su enlace, o imprime los QR.';
      $('l-result').className = 'hint ok';
      return loadCodes(res.batch);
    }).catch(fail).then(function () { busy(btn, false); });
  });

  // ---------- inscripciones ----------

  function norm(v) { return String(v == null ? '' : v).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''); }
  function sizeOrder(a, b) { return SIZES.indexOf(a) - SIZES.indexOf(b); }

  function filteredRegs() {
    var term = norm($('reg-search').value.trim()), st = $('reg-status').value;
    return data.regs.filter(function (r) {
      if (st && r.status !== st) return false;
      if (!term) return true;
      return [r.short_id, r.full_name, r.doc_number, r.email, r.whatsapp_e164, r.promo_code].some(function (v) { return norm(v).indexOf(term) >= 0; });
    });
  }

  function paintRegs() {
    var rows = filteredRegs();
    var by = function (st) { return rows.filter(function (r) { return r.status === st; }).length; };
    $('regs-count').textContent = rows.length + ' inscripciones · ' + by('paid') + ' pagadas · ' + by('reserved') + ' reservadas · ' + by('draft') + ' en borrador';
    // Tallas para el pedido de jerseys: pagadas con jersey (firmes) y reservadas (pueden completar antes del cierre).
    var firm = {}, maybe = {};
    data.regs.forEach(function (r) {
      if (!r.talla) return;
      if (r.status === 'paid' && r.jersey_included !== false) firm[r.talla] = (firm[r.talla] || 0) + 1;
      else if (r.status === 'reserved') maybe[r.talla] = (maybe[r.talla] || 0) + 1;
    });
    var fmt = function (o) { var k = Object.keys(o).sort(sizeOrder); return k.length ? k.map(function (t) { return t + ': ' + o[t]; }).join(' · ') : 'ninguna'; };
    $('regs-tallas').textContent = 'Tallas de jersey · pagadas con jersey: ' + fmt(firm) + ' · reservadas: ' + fmt(maybe);
    table('regs', [
      { label: 'Creada', get: function (r) { return dateTime(r.created_at); } },
      { label: 'Ref.', cls: 'mono', get: function (r) { return r.short_id; } },
      { label: 'Participante', get: function (r) { return r.full_name; } },
      { label: 'Documento', get: function (r) { return r.doc_type + ' ' + r.doc_number; } },
      { label: 'WhatsApp', get: function (r) { return r.whatsapp_e164; } },
      { label: 'Distancia', get: function (r) { return r.distance || ''; } },
      { label: 'Categoría', get: function (r) { return r.category || ''; } },
      { label: 'Talla', get: function (r) { return r.talla || ''; } },
      { label: 'Plan', get: function (r) { return PLAN[r.plan] || ''; } },
      { label: 'Pagado / total', cls: 'num', get: function (r) { return XR.cop(r.paid_cents) + ' / ' + XR.cop(r.total_cents); } },
      { label: 'Estado', get: function (r) { return statusPill(r.status); } },
      { label: 'Próximo pago', get: function (r) { return r.status === 'reserved' && r.next_due_at ? dateTime(r.next_due_at).slice(0, 10) : ''; } },
      { label: 'Jersey', get: jerseyText },
    ], rows, data.regs.length ? 'Ninguna inscripción coincide con la búsqueda.' : (testView ? 'No hay inscripciones de prueba.' : 'Aún no hay inscripciones.'), function (r) { openDetail(r.short_id); });
    return rows;
  }

  function loadRegs() {
    return XR.api('GET', q('/admin/registrations')).then(function (res) { data.regs = res.registrations; paintRegs(); });
  }
  $('reg-search').addEventListener('input', paintRegs);
  $('reg-status').addEventListener('change', paintRegs);
  $('regs-csv').addEventListener('click', function () {
    var rows = paintRegs();
    csv(testView ? 'inscripciones-prueba-xuacha.csv' : 'inscripciones-xuacha.csv',
      ['Referencia', 'Creada', 'Estado', 'Nombre', 'Tipo doc', 'Documento', 'Fecha de nacimiento', 'Rama', 'Edad para la categoria', 'Correo', 'WhatsApp',
        'Distancia', 'Categoria', 'Talla', 'Jersey', 'Plan',
        'Precio base', 'Descuento', 'Total', 'Pagado', 'Saldo', 'Proximo vencimiento', 'Codigo', 'Reservada', 'Pagada',
        'Autorizacion datos', 'Version politica', 'Terminos aceptados', 'Autorizacion EPS'],
      rows.map(function (r) {
        return [r.short_id, dateTime(r.created_at), STATUS[r.status] || r.status, r.full_name, r.doc_type, r.doc_number,
          r.birth_date || '', SEX[r.sex] || '', r.category_age == null ? '' : r.category_age, r.email, r.whatsapp_e164,
          r.distance, r.category, r.talla, jerseyText(r), PLAN[r.plan] || '', r.base_cents / 100, r.discount_cents / 100, r.total_cents / 100,
          r.paid_cents / 100, (r.total_cents - r.paid_cents) / 100, r.next_due_at ? dateTime(r.next_due_at).slice(0, 10) : '', r.promo_code,
          dateTime(r.reserved_at), dateTime(r.paid_at), dateTime(r.consent_at), r.consent_version, dateTime(r.terms_accepted_at), dateTime(r.sensitive_consent_at)];
      }));
  });

  // ---------- detalle y trazabilidad ----------

  var INST = { pending: 'Pendiente', paid: 'Pagada', void: 'Anulada' };
  var PAY = { CREATED: 'Abierto, sin pagar', PENDING: 'En proceso', APPROVED: 'Aprobado', DECLINED: 'Rechazado', VOIDED: 'Anulado', ERROR: 'Error' };
  var CHANNEL = { wompi: 'Pasarela', manual: 'Registrado a mano' };
  var MSG = { pending: 'Programado', sent: 'Enviado', failed: 'Falló', cancelled: 'Cancelado' };
  var TEMPLATE = {
    otp: 'Código para retomar', draft_reminder: 'Recordatorio de inscripción sin terminar', reserved: 'Reserva confirmada', paid_full: 'Inscripción pagada',
    payment_failed: 'Pago no aprobado', balance_reminder: 'Recordatorio del saldo', balance_jersey_closed: 'Cierre del jersey', balance_overdue: 'Saldo vencido',
    reservation_expired: 'Reserva vencida',
  };
  var SEX = { F: 'Femenina', M: 'Masculina' };
  function dmy(iso) { var p = String(iso || '').split('-'); return p.length === 3 ? p[2] + '/' + p[1] + '/' + p[0] : ''; }
  function catText(x) {
    x = x || {};
    return [x.birth_date ? dmy(x.birth_date) : 'sin fecha', SEX[x.sex] || 'sin rama', x.distance, x.category].filter(Boolean).join(', ');
  }
  var SOURCE = { webhook: 'aviso de la pasarela', reconcile: 'consulta a la pasarela', manual: 'registro manual', simulated: 'pago simulado' };
  var EVENT = {
    registration_created: 'Inscripción creada', draft_replaced: 'Borrador reemplazado por una inscripción nueva', terms_accepted: 'Aceptó los términos y condiciones',
    sensitive_consent: 'Autorizó el tratamiento de la EPS (dato sensible)', registration_reserved: 'Reserva pagada', registration_paid: 'Inscripción pagada',
    manual_payment: 'Pago registrado a mano', reservation_expired: 'Reserva vencida: cupo liberado', duplicate_payment: 'Pago duplicado de una cuota',
    amount_mismatch: 'Monto distinto al esperado', voided_after_approved: 'Pago anulado después de aprobado', payment_on_closed_registration: 'Pago sobre inscripción cerrada',
    promo_over_limit: 'Código usado por encima de su cupo',
    birth_data_changed: 'Corrigió su fecha de nacimiento o su rama', category_corrected: 'Corrección de categoría hecha por la organización',
    registration_transferred: 'Cupo cedido (pedido por correo)',
  };
  var MONEY = ['registration_reserved', 'registration_paid', 'manual_payment'];
  var WARN = ['duplicate_payment', 'amount_mismatch', 'voided_after_approved', 'payment_on_closed_registration', 'promo_over_limit', 'reservation_expired'];

  function eventDetail(h) {
    var d = h.detail || {}, parts = [];
    if (h.action === 'registration_transferred') {
      var who = function (x) { x = x || {}; return (x.full_name || '') + ' (' + (x.doc_type || '') + ' ' + (x.doc_number || '') + ')'; };
      parts.push(who(d.before) + ' → ' + who(d.after));
      if (d.after && d.after.category) parts.push(d.after.category);
      if (d.note) parts.push(d.note);
    } else if (h.action === 'birth_data_changed' || h.action === 'category_corrected') {
      parts.push(catText(d.before) + ' → ' + catText(d.after));
      if (d.note) parts.push(d.note);
    } else if (h.action === 'registration_created' && d.birth_date) {
      parts.push('nacimiento ' + dmy(d.birth_date), 'rama ' + (SEX[d.sex] || '').toLowerCase());
    } else if (h.action === 'manual_payment') {
      parts.push(d.method, 'comprobante ' + d.receipt, XR.cop(d.amount_cents || 0), d.reference);
      if (d.note) parts.push(d.note);
    } else if (d.reference) {
      parts.push('referencia ' + d.reference);
      if (d.source) parts.push(SOURCE[d.source] || d.source);
      if (d.amountInCents != null) parts.push(XR.cop(d.amountInCents));
    }
    if (d.version) parts.push('versión ' + d.version);
    if (d.test) parts.push('prueba');
    if (d.ip) parts.push('IP ' + d.ip);
    return parts.filter(Boolean).join(' · ');
  }

  function facts(pairs) {
    return el('dl', { class: 'facts' }, pairs.filter(function (p) { return p[1] != null && p[1] !== ''; })
      .map(function (p) { return el('div', {}, [el('dt', { text: p[0] }), el('dd', { text: String(p[1]) })]); }));
  }
  function block(title, content) { return [el('h3', { text: title }), content]; }
  function scrollTable(columns, rows, emptyText) { var t = el('table'); table(t, columns, rows, emptyText); return el('div', { class: 'scroll' }, [t]); }
  function rdAlert(msg, ok) { var a = $('rd-alert'); a.textContent = msg; a.className = ok ? 'alert ok' : 'alert'; a.hidden = false; }

  function openDetail(ref) {
    $('rd-alert').hidden = true;
    $('rd-title').textContent = 'Inscripción ' + ref;
    $('rd-body').textContent = '';
    $('rd-body').appendChild(el('p', { class: 'hint', text: 'Cargando…' }));
    if (!$('reg-dialog').open) $('reg-dialog').showModal();
    return XR.api('GET', '/admin/registrations/' + encodeURIComponent(ref)).then(paintDetail).catch(function (err) {
      if (err.status === 401) { $('reg-dialog').close(); fail(err); return; }
      $('rd-body').textContent = ''; rdAlert(err.message);
    });
  }
  $('rd-close').addEventListener('click', function () { $('reg-dialog').close(); });

  function paintDetail(d) {
    var r = d.registration, p = d.participant, fd = r.form_data || {}, body = $('rd-body');
    var paid = d.installments.filter(function (i) { return i.status === 'paid'; }).reduce(function (s, i) { return s + i.amount_cents; }, 0);
    body.textContent = '';
    var pills = el('p', { class: 'bar' }, [statusPill(r.status)]);
    if (r.is_test) pills.appendChild(el('span', { class: 'pill test', text: 'Prueba' }));
    body.appendChild(pills);
    var add = function (nodes) { nodes.forEach(function (n) { body.appendChild(n); }); };

    add(block('Participante y carrera', facts([
      ['Nombre', p.full_name], ['Documento', p.doc_type + ' ' + p.doc_number], ['Correo', p.email], ['WhatsApp', p.whatsapp_e164],
      ['Fecha de nacimiento', p.birth_date ? dmy(p.birth_date) : 'Sin registrar'], ['Rama', SEX[p.sex] || 'Sin registrar'],
      ['Edad para la categoría', r.category_age == null ? '' : r.category_age + ' (la que cumple en ' + d.event_year + ')'],
      ['Distancia', r.distance], ['Categoría', r.category], ['Talla del jersey', fd.talla],
      ['Jersey', r.jersey_included === true ? 'Incluido' : r.jersey_included === false ? 'No incluido (pagó después del cierre)' : r.status === 'paid' ? 'Incluido' : 'Se define al completar el pago'],
      ['Plan', PLAN[r.plan] || 'Sin elegir'], ['Código', d.promo ? d.promo.code + (d.promo.batch ? ' (' + d.promo.batch + ')' : '') : ''],
      ['Precio base', XR.cop(r.base_cents)], ['Descuento', r.discount_cents ? XR.cop(r.discount_cents) : ''], ['Total', XR.cop(r.total_cents)],
      ['Pagado', XR.cop(paid)], ['Saldo', r.total_cents - paid > 0 && r.status !== 'expired' && r.status !== 'cancelled' ? XR.cop(r.total_cents - paid) : ''],
      ['Creada', dateTime(r.created_at)], ['Reservada', dateTime(r.reserved_at)], ['Pagada', dateTime(r.paid_at)],
    ])));
    categoryForm(r, p, d);
    transferForm(r, p, d);
    add(block('Autorizaciones y aceptaciones', facts([
      ['Tratamiento de datos', p.consent_at ? dateTime(p.consent_at) + ' · versión ' + (p.consent_version || '') : 'Sin registro'],
      ['Términos y condiciones', r.terms_accepted_at ? dateTime(r.terms_accepted_at) + ' · versión ' + (r.terms_version || '') : 'Aún no los acepta (se aceptan al pagar)'],
      ['Dato sensible (EPS)', r.sensitive_consent_at ? 'Autorizado ' + dateTime(r.sensitive_consent_at) : 'No autorizado'],
    ])));
    if (fd.emergency_name || fd.emergency_phone || fd.eps) {
      add(block('Datos para la carrera', facts([['Contacto de emergencia', fd.emergency_name], ['Teléfono del contacto', fd.emergency_phone], ['EPS', fd.eps]])));
    }
    add(block('Cuotas', scrollTable([
      { label: 'Cuota', get: function (i) { return r.plan === 'split' ? (i.seq === 1 ? 'Reserva' : 'Saldo') : 'Única'; } },
      { label: 'Valor', cls: 'num', get: function (i) { return XR.cop(i.amount_cents); } },
      { label: 'Vence', get: function (i) { return i.due_at ? dateTime(i.due_at) : 'Al pagar'; } },
      { label: 'Estado', get: function (i) { return INST[i.status] || i.status; } },
      { label: 'Pagada', get: function (i) { return dateTime(i.paid_at); } },
    ], d.installments, 'Aún no eligió plan de pago.')));
    add(block('Pagos e intentos', scrollTable([
      { label: 'Fecha', get: function (x) { return dateTime(x.status === 'APPROVED' ? x.updated_at : x.created_at); } },
      { label: 'Referencia', cls: 'mono', get: function (x) { return x.reference; } },
      { label: 'Valor', cls: 'num', get: function (x) { return XR.cop(x.amount_cents); } },
      { label: 'Estado', get: function (x) { return el('span', { class: 'pill ' + (x.status === 'APPROVED' ? 'ok' : x.status === 'DECLINED' || x.status === 'ERROR' || x.status === 'VOIDED' ? 'warn' : ''), text: PAY[x.status] || x.status }); } },
      { label: 'Medio', get: function (x) { return x.method_type || ''; } },
      { label: 'Comprobante o ID', cls: 'mono', get: function (x) { return x.gateway_tx_id || ''; } },
      { label: 'Canal', get: function (x) { return x.method_type === 'SIMULADO' ? 'Simulado' : CHANNEL[x.gateway] || x.gateway || ''; } },
    ], d.payments, 'Sin intentos de pago.')));
    payForm(r, d.installments);
    add(block('Mensajes de WhatsApp', scrollTable([
      { label: 'Programado', get: function (m) { return dateTime(m.scheduled_at); } },
      { label: 'Mensaje', get: function (m) { return TEMPLATE[m.template] || m.template; } },
      { label: 'Estado', get: function (m) { return MSG[m.status] || m.status; } },
      { label: 'Enviado', get: function (m) { return dateTime(m.sent_at); } },
      { label: 'Texto', cls: 'wrap', get: function (m) {
        var det = el('details', { class: 'msg' }, [el('summary', { text: 'Ver texto' }), el('pre', { text: m.body })]);
        if (m.last_error) det.appendChild(el('small', { class: 'hint', text: 'Error: ' + m.last_error }));
        return det;
      } },
    ], d.messages, 'Sin mensajes.')));
    var tl = el('ol', { class: 'timeline' });
    d.history.forEach(function (h) {
      tl.appendChild(el('li', { class: MONEY.indexOf(h.action) >= 0 ? 'money' : WARN.indexOf(h.action) >= 0 ? 'warn' : '' }, [
        el('time', { text: dateTime(h.at) }), el('span', { text: EVENT[h.action] || h.action }), el('small', { text: eventDetail(h) }),
      ]));
    });
    if (!d.history.length) tl.appendChild(el('li', {}, [el('span', { text: 'Sin eventos.' })]));
    add(block('Historial', tl));
  }

  // Corrección pedida por correo: fecha de nacimiento, rama o distancia. La categoría la recalcula la API.
  function categoryForm(r, p, d) {
    if (['draft', 'reserved', 'paid'].indexOf(r.status) < 0) return;
    var body = $('rd-body');
    var det = el('details', { class: 'catform' }, [el('summary', { text: 'Corregir fecha de nacimiento, rama o distancia' })]);
    var birth = el('input', { id: 'cf-birth', type: 'date', value: p.birth_date || '' });
    var sex = el('select', { id: 'cf-sex' }, [el('option', { value: '', text: 'Elige' }), el('option', { value: 'F', text: 'Femenina' }), el('option', { value: 'M', text: 'Masculina' })]);
    sex.value = p.sex || '';
    var dist = el('select', { id: 'cf-distance' }, (d.distances || []).map(function (x) { return el('option', { value: x.key, text: x.key + ' · ' + x.label }); }));
    if (r.distance) dist.value = r.distance;
    var note = el('input', { id: 'cf-note', type: 'text', maxlength: '200', autocomplete: 'off', placeholder: 'Correo del 3 de marzo; verificado con la cédula' });
    var btn = el('button', { class: 'btn btn-primary sm', type: 'submit', text: 'Guardar corrección' });
    var form = el('form', { class: 'fixform', novalidate: '' }, [
      el('p', { class: 'hint', text: 'Para las correcciones pedidas por correo. La categoría se recalcula con la rama y la edad que cumple en ' + d.event_year + ', y el cambio queda en el historial con el motivo.' }),
      el('div', { class: 'grid3' }, [
        el('div', { class: 'field' }, [el('label', { for: 'cf-birth', text: 'Fecha de nacimiento' }), birth]),
        el('div', { class: 'field' }, [el('label', { for: 'cf-sex', text: 'Rama' }), sex]),
        el('div', { class: 'field' }, [el('label', { for: 'cf-distance', text: 'Distancia' }), dist]),
      ]),
      el('div', { class: 'field' }, [el('label', { for: 'cf-note', text: 'Motivo' }), note]),
      btn,
    ]);
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      if (!birth.value || !sex.value) { rdAlert('Escribe la fecha de nacimiento y elige la rama.'); return; }
      if (note.value.trim().length < 3) { rdAlert('Escribe el motivo de la corrección.'); note.focus(); return; }
      if (!window.confirm('¿Guardar la corrección de la inscripción ' + r.short_id + '? La categoría se recalcula con los datos nuevos.')) return;
      busy(btn, true);
      XR.api('POST', '/admin/registrations/' + encodeURIComponent(r.short_id) + '/category', {
        birth_date: birth.value, sex: sex.value, distance: dist.value, note: note.value.trim(),
      }).then(function (res) {
        return openDetail(r.short_id).then(function () {
          rdAlert('Corrección guardada. Categoría: ' + res.category + '.', true);
          if (currentTab === 'inscripciones') loadRegs().catch(function () { });
        });
      }).catch(function (err) { busy(btn, false); if (err.status === 401) { $('reg-dialog').close(); fail(err); return; } rdAlert(err.message); });
    });
    det.appendChild(form);
    body.appendChild(det);
  }

  // Cesión del cupo pedida por correo: los datos del nuevo corredor vienen en el correo, con su autorización.
  function transferForm(r, p, d) {
    if (['reserved', 'paid'].indexOf(r.status) < 0) return;
    var body = $('rd-body');
    var det = el('details', { class: 'catform' }, [el('summary', { text: 'Ceder el cupo a otra persona (pedido por correo)' })]);
    var f = function (id, label, input) { return el('div', { class: 'field' }, [el('label', { for: id, text: label }), input]); };
    var name = el('input', { id: 'tf-name', type: 'text', maxlength: '120', autocomplete: 'off' });
    var dtype = el('select', { id: 'tf-doctype' }, [['CC', 'Cédula de ciudadanía'], ['CE', 'Cédula de extranjería'], ['PP', 'Pasaporte']].map(function (o) { return el('option', { value: o[0], text: o[1] }); }));
    var dnum = el('input', { id: 'tf-docnum', type: 'text', maxlength: '15', autocomplete: 'off', inputmode: 'numeric' });
    var birth = el('input', { id: 'tf-birth', type: 'date' });
    var sex = el('select', { id: 'tf-sex' }, [el('option', { value: '', text: 'Elige' }), el('option', { value: 'F', text: 'Femenina' }), el('option', { value: 'M', text: 'Masculina' })]);
    var email = el('input', { id: 'tf-email', type: 'email', maxlength: '160', autocomplete: 'off' });
    var wa = el('input', { id: 'tf-wa', type: 'tel', maxlength: '16', autocomplete: 'off', placeholder: '3001234567' });
    var current = (r.form_data || {}).talla;
    var closed = d.jersey_deadline_at && new Date(d.jersey_deadline_at).getTime() < Date.now();
    var talla = el('select', { id: 'tf-talla' }, [el('option', { value: '', text: current ? 'Mantener ' + current : 'Sin talla' })].concat(
      (d.jersey_sizes || []).map(function (t) { return el('option', { value: t, text: t }); })));
    if (closed) talla.disabled = true;
    var note = el('input', { id: 'tf-note', type: 'text', maxlength: '200', autocomplete: 'off', placeholder: 'Correo del 5 de marzo: lesión con incapacidad médica' });
    var ok = el('input', { id: 'tf-ok', type: 'checkbox' });
    var btn = el('button', { class: 'btn btn-primary sm', type: 'submit', text: 'Ceder el cupo' });
    var form = el('form', { class: 'fixform', novalidate: '' }, [
      el('p', { class: 'hint', text: 'Para cesiones por fuerza mayor pedidas por correo (el reglamento las admite hasta el 14 de abril de 2027). ' +
        'La categoría se asigna con los datos del nuevo corredor, ' + p.full_name + ' pierde el acceso a la inscripción y al nuevo le llega por WhatsApp el enlace para revisarla.' }),
      el('div', { class: 'grid3' }, [f('tf-name', 'Nombre completo', name), f('tf-doctype', 'Documento', dtype), f('tf-docnum', 'Número', dnum)]),
      el('div', { class: 'grid3' }, [f('tf-birth', 'Fecha de nacimiento', birth), f('tf-sex', 'Rama', sex), f('tf-talla', closed ? 'Talla (el pedido ya cerró)' : 'Talla del jersey', talla)]),
      el('div', { class: 'grid3' }, [f('tf-email', 'Correo', email), f('tf-wa', 'WhatsApp', wa), f('tf-note', 'Motivo', note)]),
      el('label', { class: 'testsw tf-ok' }, [ok, document.createTextNode(' El nuevo corredor envió por correo su autorización de datos y su aceptación del reglamento y los términos.')]),
      btn,
    ]);
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      if (!name.value.trim() || !dnum.value.trim() || !birth.value || !sex.value || !email.value.trim() || !wa.value.trim()) {
        rdAlert('Completa los datos del nuevo corredor.'); return;
      }
      if (note.value.trim().length < 3) { rdAlert('Escribe el motivo de la cesión.'); note.focus(); return; }
      if (!ok.checked) { rdAlert('Confirma que el nuevo corredor envió su autorización por correo.'); ok.focus(); return; }
      if (!window.confirm('¿Ceder el cupo ' + r.short_id + ' de ' + p.full_name + ' a ' + name.value.trim() + '? ' + p.full_name + ' perderá el acceso a la inscripción.')) return;
      busy(btn, true);
      XR.api('POST', '/admin/registrations/' + encodeURIComponent(r.short_id) + '/transfer', {
        full_name: name.value.trim(), doc_type: dtype.value, doc_number: dnum.value.trim(), birth_date: birth.value, sex: sex.value,
        email: email.value.trim(), whatsapp: wa.value.trim(), talla: talla.value || null, note: note.value.trim(), authorization: true,
      }).then(function (res) {
        return openDetail(r.short_id).then(function () {
          rdAlert('Cupo cedido a ' + res.full_name + (res.category ? ' · ' + res.category : '') + '. Le enviamos por WhatsApp el enlace de su inscripción.', true);
          if (currentTab === 'inscripciones') loadRegs().catch(function () { });
        });
      }).catch(function (err) { busy(btn, false); if (err.status === 401) { $('reg-dialog').close(); fail(err); return; } rdAlert(err.message); });
    });
    det.appendChild(form);
    body.appendChild(det);
  }

  // Pago recibido por QR, transferencia o efectivo: se registra con el número del comprobante.
  function payForm(r, installments) {
    var next = installments.filter(function (i) { return i.status === 'pending'; })[0], body = $('rd-body');
    if (!['draft', 'reserved'].includes(r.status)) return;
    body.appendChild(el('h3', { text: 'Registrar pago recibido por fuera de la pasarela' }));
    if (!r.plan || !next) {
      body.appendChild(el('p', { class: 'hint', text: 'La persona aún no ha elegido el plan de pago: debe hacerlo en el formulario antes de registrar un pago.' }));
      return;
    }
    var label = r.plan === 'split' ? (next.seq === 1 ? 'la reserva' : 'el saldo') : 'el pago completo';
    var method = el('select', { id: 'mp-method' }, ['QR', 'TRANSFERENCIA', 'EFECTIVO', 'OTRO'].map(function (m) { return el('option', { value: m, text: m.charAt(0) + m.slice(1).toLowerCase() }); }));
    var receipt = el('input', { id: 'mp-receipt', type: 'text', maxlength: '60', autocomplete: 'off', placeholder: 'Número del comprobante' });
    var noteIn = el('input', { id: 'mp-note', type: 'text', maxlength: '200', autocomplete: 'off', placeholder: 'Banco, hora, quién lo verificó…' });
    var btn = el('button', { class: 'btn btn-primary sm', type: 'submit', text: 'Registrar ' + label + ' de ' + XR.cop(next.amount_cents) });
    var form = el('form', { class: 'payform', novalidate: '' }, [
      el('p', { class: 'hint', text: 'Úsalo solo después de verificar el dinero en la cuenta. Confirma ' + label + ' (' + XR.cop(next.amount_cents) + '), envía la confirmación por WhatsApp y queda en el historial.' }),
      el('div', { class: 'grid2' }, [
        el('div', { class: 'field' }, [el('label', { for: 'mp-method', text: 'Medio' }), method]),
        el('div', { class: 'field' }, [el('label', { for: 'mp-receipt', text: 'Comprobante' }), receipt]),
      ]),
      el('div', { class: 'field' }, [el('label', { for: 'mp-note', text: 'Nota (opcional)' }), noteIn]),
      btn,
    ]);
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var rec = receipt.value.trim();
      if (rec.length < 3) { rdAlert('Escribe el número del comprobante.'); receipt.focus(); return; }
      if (!window.confirm('¿Registrar ' + label + ' de ' + XR.cop(next.amount_cents) + ' por ' + method.value.toLowerCase() + ', comprobante ' + rec + ', para la inscripción ' + r.short_id + '?')) return;
      busy(btn, true);
      XR.api('POST', '/admin/registrations/' + encodeURIComponent(r.short_id) + '/payments', {
        method: method.value, receipt: rec, amount_cents: next.amount_cents, note: noteIn.value.trim() || null,
      }).then(function (res) {
        return openDetail(r.short_id).then(function () {
          rdAlert('Pago registrado (' + res.reference + '): ' + (res.result === 'paid' ? 'inscripción pagada.' : res.result === 'reserved' ? 'cupo reservado.' : res.result), true);
          if (currentTab === 'inscripciones') loadRegs().catch(function () { });
          loadControl().catch(function () { });
        });
      }).catch(function (err) { busy(btn, false); if (err.status === 401) { $('reg-dialog').close(); fail(err); return; } rdAlert(err.message); });
    });
    body.appendChild(form);
  }

  // ---------- datos de prueba ----------

  $('test-view').addEventListener('change', function (e) {
    testView = e.target.checked;
    $('testbar').hidden = !testView;
    loadControl().catch(function () { });
    openTab(currentTab);
  });
  $('test-purge').addEventListener('click', function () {
    if (!window.confirm('¿Borrar todas las inscripciones de prueba, con sus pagos simulados, mensajes e historial? Las inscripciones reales no se tocan.')) return;
    var btn = $('test-purge');
    busy(btn, true);
    XR.api('DELETE', '/admin/test-data').then(function (res) {
      return openTab(currentTab).then(function () {
        showOk(res.registrations ? 'Se borraron ' + res.registrations + ' inscripciones de prueba.' : 'No había datos de prueba.');
        loadControl().catch(function () { });
      });
    }).catch(fail).then(function () { busy(btn, false); });
  });

  // ---------- pestañas y sesión ----------

  var LOADERS = { resumen: loadSummary, inscripciones: loadRegs, codigos: loadCodes, pagos: loadLedger, control: loadControl };
  function openTab(name, keepAlert) {
    currentTab = name;
    if (!keepAlert) hideAlert();
    Array.prototype.forEach.call(document.querySelectorAll('.tabs [role=tab]'), function (b) { b.setAttribute('aria-selected', b.getAttribute('data-tab') === name ? 'true' : 'false'); });
    Object.keys(LOADERS).forEach(function (t) { $('tab-' + t).hidden = t !== name; });
    return LOADERS[name]().catch(fail);
  }
  document.querySelector('.tabs').addEventListener('click', function (e) { var t = e.target.closest('[data-tab]'); if (t) openTab(t.getAttribute('data-tab')); });

  function logout() {
    try { sessionStorage.removeItem(KEY); } catch (e) { /* nada */ }
    XR.setBearer(null); $('panel').hidden = true; $('login').hidden = false; $('key').value = '';
    if ($('reg-dialog').open) $('reg-dialog').close();
  }
  $('logout').addEventListener('click', logout);

  function enter(key) {
    XR.setBearer(key);
    return XR.api('GET', '/admin/summary').then(function () {
      try { sessionStorage.setItem(KEY, key); } catch (e) { /* nada */ }
      $('login').hidden = true; $('panel').hidden = false; $('login-alert').hidden = true;
      XR.api('GET', '/event').then(function (ev) { data.event = ev; }).catch(function () { });
      loadControl().catch(function () { });
      return openTab('resumen');
    });
  }

  $('login-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var btn = e.target.querySelector('button'), a = $('login-alert');
    a.hidden = true; busy(btn, true);
    enter($('key').value.trim()).catch(function (err) {
      XR.setBearer(null);
      a.textContent = err.status === 401 ? 'Llave incorrecta.' : err.status === 429 ? 'Demasiados intentos. Espera unos minutos.' : err.message;
      a.hidden = false;
    }).then(function () { busy(btn, false); });
  });

  var saved = null;
  try { saved = sessionStorage.getItem(KEY); } catch (e) { /* nada */ }
  if (saved) enter(saved).catch(logout);
})();
