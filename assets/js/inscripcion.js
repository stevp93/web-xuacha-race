// Flujo de inscripción por pasos. El servidor es la fuente de verdad:
// cada paso se guarda en la API y la página solo pinta el estado que recibe.
(function () {
  'use strict';
  var XR = window.XR;
  var $ = function (id) { return document.getElementById(id); };
  var VIEWS = ['loading', 'cerrado', 'datos', 'recovery', 'carrera', 'pago', 'estado'];
  var DRAFT_KEY = 'xr_paso1';
  var NAME_RE = /^[\p{L}\p{M}' ’-]+$/u; // misma regla del servidor

  var state = { event: null, reg: null, plan: null, test: false };

  // ---------- utilidades de interfaz ----------

  function show(view) {
    VIEWS.forEach(function (v) { $('view-' + v).hidden = v !== view; });
    hideAlert();
    var step = { datos: 1, recovery: 1, carrera: 2, pago: 3, estado: 4 }[view] || 0;
    Array.prototype.forEach.call($('steps').children, function (li) {
      var n = Number(li.getAttribute('data-step'));
      li.className = n < step ? 'done' : n === step ? 'current' : '';
      if (n === step) li.setAttribute('aria-current', 'step'); else li.removeAttribute('aria-current');
    });
    $('steps').hidden = view === 'cerrado' || view === 'loading';
    $('another-wrap').hidden = !(state.reg && (view === 'carrera' || view === 'pago' || view === 'estado'));
    $('another-box').hidden = true;
    window.scrollTo(0, 0);
    var h = $('view-' + view).querySelector('h1');
    if (h) { h.setAttribute('tabindex', '-1'); h.focus({ preventScroll: true }); }
  }

  function showAlert(msg) { var a = $('alert'); a.textContent = msg; a.hidden = false; a.scrollIntoView({ block: 'nearest' }); }
  function hideAlert() { $('alert').hidden = true; }

  function busy(btn, on, label) {
    if (on) { btn.dataset.label = btn.textContent; btn.textContent = label || 'Un momento…'; btn.disabled = true; }
    else { btn.textContent = btn.dataset.label || btn.textContent; btn.disabled = false; }
  }

  function fail(err) {
    if (err && err.code === 'TOKEN_INVALID') { XR.Token.clear(); state.reg = null; renderPlate(); show('datos'); showAlert('Tu sesión venció. Retoma tu inscripción con tu documento.'); return; }
    showAlert((err && err.message) || 'Ocurrió un error. Intenta de nuevo.');
  }

  function el(tag, attrs, children) {
    var n = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      if (k === 'text') n.textContent = attrs[k]; else if (k === 'class') n.className = attrs[k]; else n.setAttribute(k, attrs[k]);
    });
    (children || []).forEach(function (c) { n.appendChild(c); });
    return n;
  }

  function waLink(text) {
    return 'https://wa.me/' + (XR.cfg.supportWhatsapp || '') + '?text=' + encodeURIComponent(text);
  }

  // ---------- dorsal y tiquete ----------

  function renderPlate() {
    var ev = state.event, r = state.reg;
    $('p-event').textContent = ev ? ev.name : 'XUACHA RACE';
    var name = r ? r.participant.full_name : ($('full_name').value || '').trim();
    $('p-name').textContent = name || 'TU NOMBRE';
    $('p-distance').textContent = r && r.distance ? r.distance : '—';
    $('p-category').textContent = r && r.category ? r.category : 'Categoría por asignar';

    var base = r ? r.base_cents : ev ? ev.base_cents : null;
    // Con inscripciones cerradas la API no publica el valor: no se muestra ningún monto.
    $('ticket').hidden = base == null;
    $('t-base').textContent = base == null ? '—' : XR.cop(base);
    var disc = r ? r.discount_cents : 0;
    $('t-discount-row').hidden = !disc;
    if (disc) {
      $('t-discount-label').textContent = 'Descuento' + (r.promo ? ' ' + r.promo.code.toUpperCase() : '');
      $('t-discount').textContent = '−' + XR.cop(disc);
    }
    var total = r ? r.total_cents : base;
    $('t-total').textContent = total == null ? '—' : XR.cop(total);

    var paid = r ? r.paid_cents : 0;
    $('t-paid-row').hidden = !paid;
    $('t-paid').textContent = XR.cop(paid);

    var now = null, label = 'Hoy pagas';
    if (r && r.status === 'draft' && !$('view-pago').hidden && state.plan && ev) {
      now = state.plan === 'split' ? splitOf(r.total_cents).reserve : r.total_cents;
    } else if (r && r.status === 'reserved') {
      var next = r.installments.filter(function (i) { return i.status === 'pending'; })[0];
      if (next) { now = next.amount_cents; label = 'Saldo pendiente'; }
    }
    $('t-now-row').hidden = now == null;
    if (now != null) { $('t-now-label').textContent = label; $('t-now').textContent = XR.cop(now); }
  }

  // Misma regla del servidor (solo para mostrar; el monto real lo calcula la API).
  function splitOf(total) {
    var reserve = Math.round(total * state.event.reserve_pct / 100 / 100) * 100;
    return { reserve: reserve, balance: total - reserve };
  }

  // ---------- jersey ----------
  // Se incluye si la inscripción queda pagada antes del cierre del jersey (lo decide el servidor al pagar).

  function jerseyBy() { var ev = state.event; return ev && ev.jersey_deadline_at ? ev.jersey_deadline_at : null; }
  function jerseyOpen() { var j = jerseyBy(); return !j || Date.now() <= new Date(j).getTime(); }
  function jerseySizes() { return (state.event && state.event.jersey_sizes) || []; }

  function fillTallas(sel, current) {
    sel.textContent = '';
    sel.appendChild(el('option', { value: '', text: 'Elige tu talla' }));
    jerseySizes().forEach(function (t) {
      var o = el('option', { value: t, text: t });
      if (t === current) o.selected = true;
      sel.appendChild(o);
    });
  }

  function note(id, text, warn) {
    var n = $(id);
    n.hidden = !text;
    n.textContent = text || '';
    n.className = 'note' + (warn ? ' warn' : '');
  }

  // ---------- modo prueba ----------

  var TEST_KEY = 'xr_prueba';
  function captureTestKey() {
    var hash = window.location.hash || '', m = /[#&]prueba=([\w-]{24,128})/.exec(hash), key = null;
    if (m) {
      key = m[1];
      try { sessionStorage.setItem(TEST_KEY, key); } catch (e) { /* queda solo en memoria */ }
      var rest = hash.replace(/[#&]prueba=[\w-]+/, '').replace(/^&/, '#');
      try { history.replaceState(null, '', window.location.pathname + window.location.search + (rest.length > 1 ? rest : '')); } catch (e) { /* nada */ }
    }
    try { key = sessionStorage.getItem(TEST_KEY) || key; } catch (e) { /* nada */ }
    state.test = !!key;
    if (key) XR.setTestKey(key);
  }
  function paintTestMode() { $('testmode').hidden = !(state.test || (state.reg && state.reg.is_test)); }

  $('testmode-exit').addEventListener('click', function () {
    try { sessionStorage.removeItem(TEST_KEY); } catch (e) { /* nada */ }
    if (state.reg && state.reg.is_test) XR.Token.clear();
    window.location.replace(window.location.pathname);
  });

  // Pasarela simulada: aprueba o rechaza el pago por el mismo camino que la pasarela real.
  var simRef = null;
  function openSimPay(c) {
    simRef = c.reference;
    $('simpay-ref').textContent = c.reference;
    $('simpay-amount').textContent = XR.cop(c.amount_in_cents);
    $('simpay-desc').textContent = c.installment === 2 ? 'Saldo de la inscripción.' : state.reg.plan === 'split' ? 'Reserva de la inscripción.' : 'Pago completo de la inscripción.';
    $('simpay').showModal();
  }
  function simulate(status, btn) {
    busy(btn, true);
    XR.api('POST', '/registrations/me/simulate', { reference: simRef, status: status })
      .then(function (res) {
        $('simpay').close();
        route(res.registration);
        if (status === 'DECLINED') showAlert('Pago rechazado (simulado). Puedes intentarlo de nuevo.');
      })
      .catch(function (err) { $('simpay').close(); fail(err); })
      .then(function () { busy(btn, false); });
  }
  $('simpay-ok').addEventListener('click', function () { simulate('APPROVED', $('simpay-ok')); });
  $('simpay-no').addEventListener('click', function () { simulate('DECLINED', $('simpay-no')); });
  // Con Esc no se cierra: la salida es aprobar o rechazar.
  $('simpay').addEventListener('cancel', function (e) { e.preventDefault(); });

  // ---------- enrutamiento por estado ----------

  function route(reg) {
    state.reg = reg;
    state.event = reg.event;
    paintTestMode();
    if (reg.status === 'draft') {
      if (reg.step >= 3 && reg.distance && reg.category) openPago(); else openCarrera();
    } else {
      openEstado();
    }
  }

  // ---------- paso 1 ----------

  var DRAFT_FIELDS = ['full_name', 'doc_type', 'doc_number', 'birth_day', 'birth_month', 'birth_year', 'email', 'whatsapp'];
  function restoreDraft() {
    try {
      var d = JSON.parse(sessionStorage.getItem(DRAFT_KEY) || '{}');
      DRAFT_FIELDS.forEach(function (k) { if (d[k]) $(k).value = d[k]; });
      if (d.sex) setSex('sex', d.sex);
    } catch (e) { /* sin borrador local */ }
  }
  function saveDraft() {
    try {
      var d = {};
      DRAFT_FIELDS.forEach(function (k) { d[k] = $(k).value; });
      d.sex = readSex('sex');
      sessionStorage.setItem(DRAFT_KEY, JSON.stringify(d));
    } catch (e) { /* almacenamiento no disponible */ }
  }

  // ---------- fecha de nacimiento y rama ----------
  // La categoría la asigna el servidor con la rama y la edad que la persona cumple en el año del evento.
  // Aquí solo se revisa que la fecha exista y que la persona sea mayor de edad hoy.

  function readBirth(prefix) {
    var d = $(prefix + 'birth_day').value.replace(/\D/g, ''), m = $(prefix + 'birth_month').value.replace(/\D/g, '');
    var y = $(prefix + 'birth_year').value.replace(/\D/g, '');
    if (!d || !m || y.length !== 4) return null;
    var dt = new Date(Date.UTC(+y, +m - 1, +d));
    if (+y < 1920 || dt.getUTCFullYear() !== +y || dt.getUTCMonth() !== +m - 1 || dt.getUTCDate() !== +d) return null;
    return y + '-' + ('0' + m).slice(-2) + '-' + ('0' + d).slice(-2);
  }
  function ageToday(iso) {
    var now = new Date(), p = iso.split('-').map(Number), age = now.getFullYear() - p[0];
    if (now.getMonth() + 1 < p[1] || (now.getMonth() + 1 === p[1] && now.getDate() < p[2])) age--;
    return age;
  }
  function readSex(name) { var c = document.querySelector('input[name="' + name + '"]:checked'); return c ? c.value : null; }
  function setSex(name, v) { Array.prototype.forEach.call(document.getElementsByName(name), function (r) { r.checked = r.value === v; }); }
  function fillBirth(prefix, iso) {
    var p = (iso || '').split('-');
    $(prefix + 'birth_day').value = p[2] || ''; $(prefix + 'birth_month').value = p[1] || ''; $(prefix + 'birth_year').value = p[0] || '';
  }
  function markBirth(prefix, ok) {
    ['birth_day', 'birth_month', 'birth_year'].forEach(function (k) { $(prefix + k).setAttribute('aria-invalid', ok ? 'false' : 'true'); });
  }
  // Devuelve { birth, sex } o muestra el motivo y devuelve null.
  function checkBirth(prefix, sexName) {
    var birth = readBirth(prefix);
    markBirth(prefix, !!birth);
    if (!birth) { $(prefix + 'birth_day').focus(); showAlert('Escribe tu fecha de nacimiento completa: día, mes y año (por ejemplo 07 / 03 / 1990).'); return null; }
    if (ageToday(birth) < 18) {
      markBirth(prefix, false); $(prefix + 'birth_year').focus();
      showAlert('XUACHA RACE es solo para mayores de edad: debes tener 18 años cumplidos para inscribirte.'); return null;
    }
    var sex = readSex(sexName);
    if (!sex) { document.getElementsByName(sexName)[0].focus(); showAlert('Elige tu rama: femenina o masculina.'); return null; }
    return { birth: birth, sex: sex };
  }

  function validateDatos() {
    var ok = true;
    function check(id, valid) { $(id).setAttribute('aria-invalid', valid ? 'false' : 'true'); if (!valid && ok) { $(id).focus(); ok = false; } }
    var name = $('full_name').value.trim();
    var nameOk = /\S+\s+\S+/.test(name) && NAME_RE.test(name.replace(/\s+/g, ' '));
    check('full_name', nameOk);
    if (!nameOk && /\S+\s+\S+/.test(name)) { showAlert('Escribe tu nombre solo con letras, sin números ni símbolos.'); return false; }
    check('doc_number', /^[0-9A-Za-z]{5,15}$/.test($('doc_number').value.trim()));
    check('email', /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test($('email').value.trim()));
    check('whatsapp', /^3\d{9}$/.test($('whatsapp').value.replace(/\D/g, '')));
    if (!ok) { showAlert('Revisa los campos marcados.'); return false; }
    if (!checkBirth('', 'sex')) return false;
    if (!$('consent').checked) { $('consent').focus(); showAlert('Debes autorizar el tratamiento de datos para continuar.'); return false; }
    return true;
  }

  $('view-datos').addEventListener('input', function () { saveDraft(); renderPlate(); });
  // Al escribir de nuevo la fecha se quita la marca de error.
  ['', 'c_'].forEach(function (prefix) {
    ['birth_day', 'birth_month', 'birth_year'].forEach(function (k) {
      $(prefix + k).addEventListener('input', function () { markBirth(prefix, true); });
    });
  });

  function datosBody() {
    var body = {
      full_name: $('full_name').value.trim(), doc_type: $('doc_type').value, doc_number: $('doc_number').value.trim(),
      email: $('email').value.trim(), whatsapp: $('whatsapp').value.replace(/\D/g, ''), consent: true,
      birth_date: readBirth(''), sex: readSex('sex'),
    };
    var ts = document.querySelector('[name="cf-turnstile-response"]');
    if (ts) body.turnstile_token = ts.value;
    return body;
  }

  function created(res) {
    XR.Token.set(res.resume_token);
    try { sessionStorage.removeItem(DRAFT_KEY); } catch (err) { /* nada */ }
    route(res.registration);
  }

  $('view-datos').addEventListener('submit', function (e) {
    e.preventDefault();
    hideAlert();
    if (!validateDatos()) return;
    var btn = e.target.querySelector('button[type=submit]');
    busy(btn, true);
    XR.api('POST', '/registrations', datosBody()).then(created).catch(function (err) {
      if (err.code === 'REGISTRATION_EXISTS') {
        openRecovery($('doc_type').value, $('doc_number').value.trim(), 'Ya hay una inscripción con este documento. Te enviamos un código al WhatsApp registrado para retomarla.', true);
      } else if (err.code === 'REGISTRATION_CLOSED') { show('cerrado'); } else { fail(err); }
    }).then(function () { busy(btn, false); });
  });

  // Empezar de nuevo sobre un borrador sin pagos (por ejemplo, si el WhatsApp quedó mal escrito).
  $('restart-open').addEventListener('click', function () { $('restart-box').hidden = !$('restart-box').hidden; });
  $('restart-go').addEventListener('click', function () {
    hideAlert();
    var btn = $('restart-go'), body = datosBody();
    body.replace_draft = true;
    busy(btn, true);
    XR.api('POST', '/registrations', body).then(created).catch(fail).then(function () { busy(btn, false); });
  });

  // ---------- recuperación ----------

  function openRecovery(docType, docNumber, lead, fromDatos) {
    show('recovery');
    $('recovery-request').hidden = false;
    $('recovery-verify').hidden = true;
    $('restart').hidden = !fromDatos;
    $('restart-box').hidden = true;
    $('recovery-lead').textContent = lead || 'Escribe tu documento y te enviamos un código al WhatsApp que registraste.';
    if (docType) $('rec_doc_type').value = docType;
    if (docNumber) { $('rec_doc_number').value = docNumber; requestCode(); }
  }

  function requestCode() {
    var btn = $('recovery-request').querySelector('button');
    busy(btn, true);
    return XR.api('POST', '/recovery/request', { doc_type: $('rec_doc_type').value, doc_number: $('rec_doc_number').value.trim() })
      .then(function () { $('recovery-verify').hidden = false; $('rec_code').focus(); })
      .catch(fail).then(function () { busy(btn, false, null); btn.textContent = 'Reenviar código'; });
  }

  $('go-recovery').addEventListener('click', function () { openRecovery(); });
  $('back-datos').addEventListener('click', function () { show('datos'); });
  $('recovery-request').addEventListener('submit', function (e) {
    e.preventDefault(); hideAlert();
    if (!/^[0-9A-Za-z]{5,15}$/.test($('rec_doc_number').value.trim())) { showAlert('Escribe tu número de documento.'); return; }
    requestCode();
  });
  $('recovery-verify').addEventListener('submit', function (e) {
    e.preventDefault(); hideAlert();
    var btn = e.target.querySelector('button');
    busy(btn, true);
    XR.api('POST', '/recovery/verify', { doc_type: $('rec_doc_type').value, doc_number: $('rec_doc_number').value.trim(), code: $('rec_code').value.trim() })
      .then(function (res) { XR.Token.set(res.resume_token); $('rec_code').value = ''; route(res.registration); })
      .catch(fail).then(function () { busy(btn, false); });
  });

  // ---------- paso 2 ----------

  function distanceKeys() {
    return Object.keys(state.event.catalog).sort(function (a, b) { return parseInt(b, 10) - parseInt(a, 10); });
  }

  function eventYear() { return state.event && state.event.event_date ? String(state.event.event_date).slice(0, 4) : '2027'; }
  function dmy(iso) { var p = String(iso || '').split('-'); return p.length === 3 ? p[2] + '/' + p[1] + '/' + p[0] : ''; }

  // La categoría no se elige: la asigna el servidor con la rama y la fecha de nacimiento.
  function paintCategory() {
    var r = state.reg, p = r.participant || {}, missing = !p.birth_date || !p.sex;
    Array.prototype.forEach.call(document.querySelectorAll('.cat-year'), function (n) { n.textContent = eventYear(); });
    $('cat-name').textContent = r.category || (!r.distance ? 'Elige primero la distancia' : missing ? 'Completa tu fecha de nacimiento y tu rama' : '—');
    $('cat-basis').textContent = missing ? '' : 'Nacimiento ' + dmy(p.birth_date) + ' · rama ' + (p.sex === 'F' ? 'femenina' : 'masculina') +
      ' · edad para la categoría: ' + r.category_age + ' años (los que cumples en ' + eventYear() + ')';
    var locked = r.status !== 'draft';
    $('cat-edit').hidden = locked || missing;
    if (missing && !locked) openCatForm(true); else if ($('cat-form').hidden === false && locked) openCatForm(false);
  }
  function openCatForm(open) {
    var p = state.reg.participant || {};
    $('cat-form').hidden = !open;
    $('cat-edit').setAttribute('aria-expanded', open ? 'true' : 'false');
    if (open) { fillBirth('c_', p.birth_date); setSex('c_sex', p.sex); markBirth('c_', true); }
  }
  $('cat-edit').addEventListener('click', function () { hideAlert(); openCatForm($('cat-form').hidden); });
  $('cat-save').addEventListener('click', function () {
    hideAlert();
    var data = checkBirth('c_', 'c_sex');
    if (!data) return;
    var btn = $('cat-save');
    busy(btn, true);
    patch({ birth_date: data.birth, sex: data.sex }).then(function () { openCatForm(false); paintCategory(); })
      .catch(fail).then(function () { busy(btn, false); });
  });

  function openCarrera() {
    var r = state.reg, box = $('distances');
    box.textContent = '';
    distanceKeys().forEach(function (k) {
      var input = el('input', { type: 'radio', name: 'distance', value: k });
      if (r.distance === k) input.checked = true;
      box.appendChild(el('label', { class: 'option' }, [input, el('span', { class: 'option-body' }, [
        el('span', { class: 'option-title' }, [el('strong', { text: k })]),
        el('span', { class: 'option-sub', text: state.event.catalog[k].label }),
      ])]));
    });
    paintCategory();
    var withJersey = jerseyOpen() && jerseySizes().length > 0;
    $('talla-field').hidden = !withJersey;
    if (withJersey) {
      fillTallas($('talla'), (r.form_data || {}).talla);
      $('talla-hint').textContent = 'El jersey se fabrica por adelantado con esta talla' +
        (jerseyBy() ? ' y se incluye si tu inscripción queda pagada a más tardar el ' + XR.dateBogota(jerseyBy()) + '.' : '.');
    }
    // Código recibido por enlace o QR (?codigo=...): se aplica una vez, si aún no hay otro.
    var pending = takePendingCode();
    if (pending && !r.promo) {
      patch({ promo_code: pending }).then(openCarrera).catch(function (err) {
        openCarrera(); $('promo').value = pending; setPromoMsg(err.message, 'err');
      });
      return;
    }
    $('promo').value = r.promo ? r.promo.code.toUpperCase() : '';
    setPromoMsg(r.promo ? 'Código aplicado: −' + XR.cop(r.discount_cents) : '', r.promo ? 'ok' : '');
    $('promo-apply').textContent = r.promo ? 'Quitar' : 'Aplicar';
    show('carrera');
    renderPlate();
  }

  var CODE_KEY = 'xr_codigo';
  function captureCodeFromUrl() {
    var m = /[?&]codigo=([\w-]{3,32})/.exec(window.location.search);
    if (!m) return;
    try { sessionStorage.setItem(CODE_KEY, m[1].toUpperCase()); } catch (e) { /* nada */ }
  }
  function takePendingCode() {
    try { var c = sessionStorage.getItem(CODE_KEY); sessionStorage.removeItem(CODE_KEY); return c; } catch (e) { return null; }
  }

  function patch(body) {
    return XR.api('PATCH', '/registrations/me', body).then(function (reg) { state.reg = reg; state.event = reg.event; renderPlate(); return reg; });
  }

  function setPromoMsg(text, cls) { var m = $('promo-msg'); m.textContent = text; m.className = 'hint' + (cls ? ' ' + cls : ''); }

  $('distances').addEventListener('change', function (e) {
    hideAlert();
    patch({ distance: e.target.value }).then(paintCategory).catch(function (err) {
      // El código vigente no aplica a la nueva distancia: se informa y se conserva la anterior.
      fail(err); openCarrera(); showAlert(err.message);
    });
  });
  $('talla').addEventListener('change', function (e) {
    $('talla').setAttribute('aria-invalid', 'false');
    if (e.target.value) patch({ form_data: { talla: e.target.value } }).catch(fail);
  });
  $('promo-apply').addEventListener('click', function () {
    var btn = $('promo-apply'), removing = !!state.reg.promo;
    var code = $('promo').value.trim();
    if (!removing && !code) { setPromoMsg('Escribe el código.', 'err'); return; }
    busy(btn, true, '…');
    patch({ promo_code: removing ? null : code }).then(function (reg) {
      busy(btn, false);
      btn.textContent = reg.promo ? 'Quitar' : 'Aplicar';
      if (!reg.promo) $('promo').value = '';
      setPromoMsg(reg.promo ? 'Código aplicado: −' + XR.cop(reg.discount_cents) : 'Código retirado.', reg.promo ? 'ok' : '');
    }).catch(function (err) {
      busy(btn, false);
      if (/^PROMO_/.test(err.code) || err.code === 'RATE_LIMITED') setPromoMsg(err.message, 'err'); else fail(err);
    });
  });

  $('view-carrera').addEventListener('submit', function (e) {
    e.preventDefault(); hideAlert();
    var r = state.reg;
    if (!r.distance) { showAlert('Elige la distancia.'); return; }
    if (!r.category) { openCatForm(true); $('c_birth_day').focus(); showAlert('Completa tu fecha de nacimiento y tu rama para asignar tu categoría.'); return; }
    if (!$('talla-field').hidden && !$('talla').value) { $('talla').setAttribute('aria-invalid', 'true'); $('talla').focus(); showAlert('Elige la talla de tu jersey.'); return; }
    var btn = e.target.querySelector('button[type=submit]');
    busy(btn, true);
    patch({ step: 3 }).then(openPago).catch(fail).then(function () { busy(btn, false); });
  });

  // ---------- paso 3 ----------

  function openPago() {
    var r = state.reg, ev = state.event, box = $('plans');
    var s = splitOf(r.total_cents);
    state.plan = r.plan && (r.plan !== 'split' || ev.split_available) ? r.plan : 'full';
    box.textContent = '';
    [
      { id: 'full', title: 'Pago completo', amount: XR.cop(r.total_cents), sub: 'Un solo pago y tu inscripción queda confirmada.' },
      { id: 'split', title: 'Reserva + saldo', amount: XR.cop(s.reserve) + ' hoy',
        sub: ev.split_available ? 'Aseguras tu cupo hoy y pagas ' + XR.cop(s.balance) + ' hasta el ' + XR.dateBogota(ev.balance_due_at) + '. La reserva no se devuelve si no completas el pago.' : 'Ya no está disponible para esta fecha.',
        disabled: !ev.split_available },
    ].forEach(function (p) {
      var input = el('input', { type: 'radio', name: 'plan', value: p.id });
      if (p.disabled) input.disabled = true;
      if (state.plan === p.id) input.checked = true;
      box.appendChild(el('label', { class: 'option' }, [input, el('span', { class: 'option-body' }, [
        el('span', { class: 'option-title' }, [el('span', { text: p.title }), el('strong', { text: p.amount })]),
        el('span', { class: 'option-sub', text: p.sub }),
      ])]));
    });
    if (!jerseyBy()) note('pay-jersey', '');
    else if (jerseyOpen()) note('pay-jersey', 'Jersey incluido si tu inscripción queda pagada por completo a más tardar el ' + XR.dateBogota(jerseyBy()) +
      '. Con reserva + saldo, si pagas el saldo después de esa fecha conservas tu cupo, sin jersey.');
    else note('pay-jersey', 'El cierre de inscripciones con jersey fue el ' + XR.dateBogota(jerseyBy()) + ': esta inscripción no incluye jersey.', true);
    // Términos ya aceptados en un intento anterior: la casilla aparece marcada.
    $('terms').checked = !!r.terms_accepted;
    show('pago');
    paintPay();
  }

  function paintPay() {
    var r = state.reg;
    var amount = state.plan === 'split' ? splitOf(r.total_cents).reserve : r.total_cents;
    $('pay-btn').textContent = 'Pagar ' + XR.cop(amount);
    renderPlate();
  }

  $('plans').addEventListener('change', function (e) { state.plan = e.target.value; paintPay(); });
  $('back-carrera').addEventListener('click', function () { patch({ step: 2 }).then(openCarrera).catch(fail); });

  function goCheckout(btn, body) {
    busy(btn, true, 'Abriendo la pasarela de pagos…');
    return XR.api('POST', '/registrations/me/checkout', body || {})
      .then(function (c) {
        if (c.simulated) { busy(btn, false); openSimPay(c); return; }
        window.location.href = c.checkout_url;
      })
      .catch(function (err) { busy(btn, false); checkoutFailed(err); });
  }

  function checkoutFailed(err) {
    // El código pudo agotarse, vencer o cambiar después de aplicarlo: se vuelve al paso 2.
    if (/^PROMO_/.test(err.code)) {
      return XR.api('GET', '/registrations/me').then(function (reg) {
        state.reg = reg; state.event = reg.event; openCarrera(); showAlert(err.message); setPromoMsg(err.message, 'err');
      }).catch(fail);
    }
    // El plan en cuotas cerró: se recarga el evento para que la opción aparezca deshabilitada.
    if (err.code === 'PLAN_NOT_AVAILABLE') {
      return XR.api('GET', '/registrations/me').then(function (reg) {
        state.reg = reg; state.event = reg.event; openPago(); showAlert(err.message);
      }).catch(fail);
    }
    fail(err);
  }

  $('view-pago').addEventListener('submit', function (e) {
    e.preventDefault(); hideAlert();
    if (!$('terms').checked) { $('terms').focus(); showAlert('Acepta los términos y condiciones para continuar al pago.'); return; }
    var btn = $('pay-btn');
    busy(btn, true, 'Abriendo la pasarela de pagos…');
    XR.api('PUT', '/registrations/me/plan', { plan: state.plan })
      .then(function (reg) { state.reg = reg; busy(btn, false); return goCheckout(btn, { accept_terms: true }); })
      .catch(function (err) { busy(btn, false); checkoutFailed(err); });
  });

  // ---------- estado: reservada, pagada, vencida ----------

  function openEstado() {
    var r = state.reg, ev = state.event;
    var tag = $('estado-tag'), next = r.installments.filter(function (i) { return i.status === 'pending'; })[0];
    $('estado-due').hidden = true; $('pay-balance').hidden = true; $('extra').hidden = true;
    $('due-jersey-wrap').hidden = true; $('due-date-label').textContent = 'Fecha límite';
    note('estado-jersey', '');
    var fd = r.form_data || {}, jb = jerseyBy();
    if (r.status === 'paid') {
      tag.textContent = 'Inscripción confirmada'; tag.className = 'tag';
      $('estado-title').textContent = 'Nos vemos en la salida';
      $('estado-lead').textContent = 'Recibimos el pago completo de ' + XR.cop(r.total_cents) + '. La confirmación llegó a tu WhatsApp. Referencia: ' + r.short_id + '.';
      if (r.jersey_included === false) note('estado-jersey', 'Tu inscripción no incluye jersey: el pago se completó después del cierre de inscripciones con jersey.', true);
      else if (fd.talla) note('estado-jersey', 'Jersey incluido, talla ' + fd.talla + '.');
      else if (jerseyOpen() && jerseySizes().length) note('estado-jersey', 'Jersey incluido: elige tu talla abajo.');
      $('extra').hidden = false;
    } else if (r.status === 'reserved') {
      tag.textContent = 'Cupo reservado'; tag.className = 'tag warn';
      $('estado-title').textContent = 'Te falta el saldo';
      $('estado-lead').textContent = 'Recibimos tu reserva de ' + XR.cop(r.paid_cents) + '. Paga el saldo antes de la fecha límite para confirmar tu inscripción.';
      var due = next && next.due_at;
      if (jb && jerseyOpen() && (!due || new Date(jb) < new Date(due))) {
        note('estado-jersey', 'Paga el saldo a más tardar el ' + XR.dateBogota(jb) + ' para recibir tu jersey' + (fd.talla ? ' (talla ' + fd.talla + ')' : '') +
          '. Después y hasta el ' + (due ? XR.dateBogota(due) : 'último plazo') + ' conservas tu cupo, sin jersey. La reserva no se devuelve si no completas el pago.');
        $('due-jersey').textContent = XR.dateBogota(jb); $('due-jersey-wrap').hidden = false;
        $('due-date-label').textContent = 'Último plazo, sin jersey';
      } else if (jb && !jerseyOpen()) {
        note('estado-jersey', 'El plazo para recibir jersey cerró el ' + XR.dateBogota(jb) + '. Si pagas el saldo a tiempo conservas tu cupo, sin jersey. La reserva no se devuelve si no completas el pago.', true);
      } else {
        note('estado-jersey', 'La reserva no se devuelve si no completas el pago a tiempo.');
      }
      if (next) {
        $('due-amount').textContent = XR.cop(next.amount_cents);
        $('due-date').textContent = due ? XR.dateBogota(due) : '—';
        $('estado-due').hidden = false; $('pay-balance').hidden = false;
        $('pay-balance').textContent = 'Pagar el saldo de ' + XR.cop(next.amount_cents);
      }
      $('extra').hidden = false;
    } else {
      tag.textContent = r.status === 'expired' ? 'Inscripción vencida' : 'Inscripción cerrada'; tag.className = 'tag off';
      $('estado-title').textContent = 'Esta inscripción ya no está activa';
      $('estado-lead').textContent = r.status === 'cancelled'
        ? 'Se empezó una inscripción nueva con este documento. Retómala con tu documento o con el último enlace que llegó a tu WhatsApp. Referencia: ' + r.short_id + '.'
        : 'El plazo terminó y el cupo fue liberado. Si crees que es un error, escríbenos por WhatsApp con la referencia ' + r.short_id + '.';
    }
    var tallaOn = !$('extra').hidden && r.jersey_included !== false && jerseyOpen() && jerseySizes().length > 0;
    $('extra-talla-field').hidden = !tallaOn;
    if (tallaOn) {
      fillTallas($('extra_talla'), fd.talla);
      $('extra-talla-hint').textContent = jb ? 'Puedes cambiarla hasta el ' + XR.dateBogota(jb) + '; después se manda a fabricar.' : 'Puedes cambiarla hasta el cierre del pedido de jerseys.';
    }
    $('emergency_name').value = fd.emergency_name || '';
    $('emergency_phone').value = fd.emergency_phone || '';
    $('eps').value = fd.eps || '';
    $('eps_consent').checked = !!r.sensitive_consent;
    $('extra-msg').textContent = '';
    show('estado');
    renderPlate();
  }

  $('pay-balance').addEventListener('click', function () { hideAlert(); goCheckout($('pay-balance')); });

  // Otra persona en el mismo dispositivo: la sesión actual se cierra aquí y queda guardada en el servidor.
  $('another').addEventListener('click', function () { $('another-box').hidden = !$('another-box').hidden; });
  $('another-go').addEventListener('click', function () {
    XR.Token.clear();
    state.reg = null; state.plan = null;
    ['full_name', 'doc_number', 'email', 'whatsapp'].forEach(function (k) { $(k).value = ''; });
    $('consent').checked = false;
    try { sessionStorage.removeItem(DRAFT_KEY); } catch (e) { /* nada */ }
    renderPlate();
    paintTestMode();
    if (state.event && !state.event.registration_open && !state.test) { show('cerrado'); return; }
    loadTurnstile();
    show('datos');
  });

  $('extra').addEventListener('submit', function (e) {
    e.preventDefault(); hideAlert();
    var eps = $('eps').value.trim(), msg = $('extra-msg');
    // La EPS es un dato sensible: solo se envía con la autorización expresa marcada.
    if (eps && !$('eps_consent').checked && !state.reg.sensitive_consent) {
      msg.textContent = 'Para guardar tu EPS marca la autorización, o deja ese campo vacío.'; msg.className = 'hint err';
      $('eps_consent').focus();
      return;
    }
    var body = { form_data: { emergency_name: $('emergency_name').value.trim(), emergency_phone: $('emergency_phone').value.trim(), eps: eps } };
    if (!$('extra-talla-field').hidden && $('extra_talla').value) body.form_data.talla = $('extra_talla').value;
    if (eps && $('eps_consent').checked) body.sensitive_consent = true;
    var btn = e.target.querySelector('button');
    busy(btn, true);
    patch(body)
      .then(function () { msg.textContent = 'Datos guardados.'; msg.className = 'hint ok'; if (state.reg.status === 'paid' && state.reg.form_data.talla) note('estado-jersey', 'Jersey incluido, talla ' + state.reg.form_data.talla + '.'); })
      .catch(function (err) {
        if (err.code === 'SENSITIVE_CONSENT_REQUIRED' || err.code === 'JERSEY_CLOSED' || err.status === 422) { msg.textContent = err.message; msg.className = 'hint err'; } else { fail(err); }
      })
      .then(function () { busy(btn, false); });
  });

  // ---------- inicio ----------

  function loadTurnstile() {
    if (!XR.cfg.turnstileSiteKey || $('turnstile-slot').firstChild) return;
    $('turnstile-slot').appendChild(el('div', { class: 'cf-turnstile', 'data-sitekey': XR.cfg.turnstileSiteKey, 'data-theme': 'dark' }));
    document.head.appendChild(el('script', { src: 'https://challenges.cloudflare.com/turnstile/v0/api.js', async: '', defer: '' }));
  }

  function start() {
    var help = waLink('Hola, necesito ayuda con mi inscripción a XUACHA RACE');
    $('foot-wa').href = help; $('closed-wa').href = help;
    captureCodeFromUrl();
    captureTestKey();
    paintTestMode();
    XR.Token.takeFromUrl();
    restoreDraft();

    var withToken = XR.Token.get()
      ? XR.api('GET', '/registrations/me').catch(function (err) { if (err.code === 'TOKEN_INVALID') { XR.Token.clear(); return null; } throw err; })
      : Promise.resolve(null);

    withToken.then(function (reg) {
      if (reg) { route(reg); return; }
      return XR.api('GET', '/event').then(function (ev) {
        state.event = ev;
        renderPlate();
        if (!ev.registration_open && !ev.test_mode) { show('cerrado'); return; }
        loadTurnstile();
        show('datos');
      });
    }).catch(function (err) {
      show('datos');
      $('view-datos').hidden = true;
      showAlert(err.message || 'No pudimos cargar la inscripción. Recarga la página.');
    });
  }

  start();
})();
