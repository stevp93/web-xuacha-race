#!/usr/bin/env python3
"""Pruebas de extremo a extremo de XUACHA RACE: sitio, inscripción, pagos simulados y panel.

Requiere, corriendo en local:
  - la API (backend/node/server.ts) en API_URL, con las llaves de env.sh
  - el simulador de Wompi (mock-wompi.mjs) en MOCK_URL
  - el sitio estático en SITE_URL
  - Postgres con la base indicada en DATABASE_URL
Uso: python3 e2e.py [nombre_de_prueba ...]
"""
import json, os, re, subprocess, sys, time, traceback, urllib.request, urllib.error, uuid, random
from playwright.sync_api import sync_playwright

SITE = os.environ.get('SITE_URL', 'http://localhost:8766')
API = os.environ.get('API_URL', 'http://localhost:8787/api')
API_NOGW = os.environ.get('API_NOGW_URL', 'http://localhost:8788/api')
MOCK = os.environ.get('MOCK_URL', 'http://localhost:8799')
DB = os.environ.get('DATABASE_URL', 'postgres://pgtest@localhost:5433/xr_e2e')
ADMIN = os.environ.get('ADMIN_API_KEY', 'admin-e2e-key-0123456789abcdef')
INTERNAL = os.environ.get('INTERNAL_API_KEY', 'internal-e2e-key-0123456789')
TEST_KEY = os.environ.get('TEST_MODE_KEY', 'test-mode-e2e-key-0123456789abcdef')
SHOTS = os.environ.get('SHOTS', os.path.join(os.path.dirname(os.path.abspath(__file__)), 'shots'))
os.makedirs(SHOTS, exist_ok=True)

RESULTS = []
FINDINGS = []


def finding(sev, title, detail):
    FINDINGS.append((sev, title, detail))


# ---------- utilidades ----------

def sql(q):
    out = subprocess.run(['psql', '-At', '-F', '\t', DB, '-c', q], capture_output=True, text=True)
    if out.returncode:
        raise RuntimeError(out.stderr)
    return [l.split('\t') for l in out.stdout.strip().splitlines() if l]


def http(method, url, body=None, headers=None, raw=None):
    data = raw if raw is not None else (json.dumps(body).encode() if body is not None else None)
    h = {'Content-Type': 'application/json'}
    h.update(headers or {})
    req = urllib.request.Request(url, data=data, method=method, headers=h)
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            return r.status, parse(r.read(), r.headers), dict(r.headers)
    except urllib.error.HTTPError as e:
        return e.code, parse(e.read(), e.headers), dict(e.headers)


def parse(raw, headers):
    if 'json' not in (headers.get('Content-Type') or ''):
        return raw
    txt = raw.decode()
    try:
        return json.loads(txt) if txt else None
    except Exception:
        return txt


def api(method, path, body=None, token=None, base=API, raw=None, headers=None):
    h = dict(headers or {})
    if token:
        h['Authorization'] = 'Bearer ' + token
    return http(method, base + path, body, h, raw)


def admin(method, path, body=None):
    return api(method, path, body, ADMIN)


def new_doc():
    return str(random.randint(10_000_000, 99_999_999))


def person(name=None, birth_date='1996-05-10', sex='M'):
    # 31 años en 2027, rama masculina: Master A Masculino (30-39) en 40K y Masculino en 25K.
    d = new_doc()
    letters = ''.join('ABCDEFGHIJ'[int(x)] for x in d[-4:]).capitalize()
    return {'full_name': name or f'Prueba {letters}', 'doc_type': 'CC', 'doc_number': d,
            'email': f'e2e{d}@example.com', 'whatsapp': '3' + d + '0', 'birth_date': birth_date, 'sex': sex}


def messages_for(doc, template=None):
    q = (f"select o.template, replace(o.body, E'\\n', ' ') from notifications_outbox o join registrations r on r.id = o.registration_id "
         f"join participants p on p.id = r.participant_id where p.doc_number = '{doc}'"
         + (f" and o.template = '{template}'" if template else '') + " order by o.created_at")
    return sql(q)


def otp_for(doc):
    rows = sql(f"select o.body from notifications_outbox o where o.template = 'otp' and o.to_e164 = "
               f"(select whatsapp_e164 from participants where doc_number = '{doc}') order by o.created_at desc limit 1")
    m = re.search(r'\*(\d{6})\*', rows[0][0]) if rows else None
    return m.group(1) if m else None


def link_token(body):
    m = re.search(r'#t=(rt_[\w-]+)', body)
    return m.group(1) if m else None


# ---------- navegador ----------

class Run:
    def __init__(self, pw):
        # El HTML con la política de contenido ajustada lo entrega Playwright; Chrome lo trataría como
        # una página pública que llama a localhost y bloquearía la API local por "Local Network Access".
        self.browser = pw.chromium.launch(args=['--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests,PrivateNetworkAccessSendPreflights'])

    def context(self, mobile=False, nogw=False):
        if mobile:
            ctx = self.browser.new_context(viewport={'width': 375, 'height': 780}, device_scale_factor=2, is_mobile=True, has_touch=True, accept_downloads=True)
        else:
            ctx = self.browser.new_context(viewport={'width': 1280, 'height': 860}, accept_downloads=True)
        base = API_NOGW if nogw else API
        cfg = ("window.XR_CONFIG = { apiBase: '%s', fallbackApiBase: '', turnstileSiteKey: '', "
               "siteUrl: '%s', supportWhatsapp: '573239335820' };" % (base, SITE))
        ctx.route('**/assets/js/xr-config.js', lambda r: r.fulfill(status=200, content_type='application/javascript', body=cfg))
        # La política de contenido de producción solo permite https; aquí la API local es http.
        def local_csp(route):
            res = route.fetch()
            body = res.text().replace("connect-src 'self' https:", "connect-src 'self' https: http://localhost:8787 http://localhost:8788")
            route.fulfill(response=res, body=body)
        ctx.route(re.compile(r'^' + re.escape(SITE) + r'/(inscripcion|resultado|admin)\.html'), local_csp)
        # El Web Checkout real se reemplaza por el simulador, con los mismos parámetros firmados.
        ctx.route('https://checkout.wompi.co/**', lambda r: r.fulfill(status=302, headers={'Location': MOCK + '/p/?' + r.request.url.split('?', 1)[1]}))
        # Analítica y servicios externos fuera de la prueba.
        ctx.route(re.compile(r'https://(www\.googletagmanager\.com|www\.clarity\.ms|.*clarity\.ms)/.*'), lambda r: r.abort())
        ctx.errors = []
        ctx.bad = []
        def on_page(p):
            p.on('console', lambda m: m.type == 'error' and 'Failed to load resource' not in m.text and ctx.errors.append(m.text))
            p.on('pageerror', lambda e: ctx.errors.append('pageerror: ' + str(e)))
            p.on('response', lambda r: r.status >= 400 and (SITE in r.url) and ctx.bad.append(f'{r.status} {r.url}'))
            p.on('dialog', lambda d: (ctx.errors.append('dialog: ' + d.message), d.dismiss()))
        ctx.on('page', on_page)
        return ctx


def test(fn):
    RESULTS.append(fn)
    return fn


def overflow(page):
    return page.evaluate('() => document.documentElement.scrollWidth - document.documentElement.clientWidth')


def fill_datos(page, p):
    page.wait_for_selector('#view-datos:not([hidden])', timeout=15000)
    page.fill('#full_name', p['full_name'])
    page.select_option('#doc_type', p['doc_type'])
    page.fill('#doc_number', p['doc_number'])
    page.fill('#email', p['email'])
    page.fill('#whatsapp', p['whatsapp'])
    y, m, d = p['birth_date'].split('-')
    page.fill('#birth_day', d)
    page.fill('#birth_month', m)
    page.fill('#birth_year', y)
    page.check(f'input[name=sex][value="{p["sex"]}"]')
    page.check('#consent')
    page.click('#view-datos button[type=submit]')


def choose_race(page, distance='40K', talla='M'):
    page.wait_for_selector('#view-carrera:not([hidden])', timeout=15000)
    page.check(f'input[name=distance][value="{distance}"]')
    # La categoría la asigna el servidor con la rama y la fecha de nacimiento.
    page.wait_for_function('() => /\\(|^(Femenino|Masculino)$/.test(document.getElementById("cat-name").textContent)')
    page.wait_for_timeout(200)
    if page.is_visible('#talla'):
        page.select_option('#talla', talla)
    page.wait_for_timeout(400)


def admin_login(page):
    page.goto(f'{SITE}/admin.html')
    page.fill('#key', ADMIN)
    page.click('#login-form button')
    page.wait_for_selector('#panel:not([hidden])', timeout=15000)
    page.wait_for_selector('#tiles .tile')
    # Las confirmaciones del panel se aceptan sin abrir el diálogo nativo.
    page.evaluate('() => { window.confirm = () => true; }')


def pay(page, outcome='approve', expect_amount=None):
    page.wait_for_url(re.compile(r'localhost:8799/p/'), timeout=20000)
    sig = page.text_content('#sig')
    assert sig == 'FIRMA_OK', 'firma de integridad inválida en el checkout: ' + sig
    if expect_amount is not None:
        got = int(page.text_content('#amount'))
        assert got == expect_amount, f'monto enviado a la pasarela {got} != {expect_amount}'
    page.click('#' + outcome)
    page.wait_for_url(re.compile(r'/resultado\.html\?id='), timeout=20000)


def click_pay(page):
    if not page.is_checked('#terms'):
        page.check('#terms')
    page.click('#pay-btn')


def result_title(page, timeout=40000):
    page.wait_for_selector('#spinner[hidden]', state='attached', timeout=timeout)
    return page.text_content('#title'), page.text_content('#tag')


# ---------- pruebas ----------

@test
def sitio_publico(run):
    for mobile in (False, True):
        ctx = run.context(mobile=mobile)
        page = ctx.new_page()
        for path in ['index.html', 'recorrido.html', 'experiencia.html', 'info.html', 'privacidad.html', 'terminos.html', 'reglamento.html']:
            page.goto(f'{SITE}/{path}', wait_until='networkidle')
            page.wait_for_timeout(500)
            page.evaluate('window.scrollTo(0, document.documentElement.scrollHeight)')
            page.wait_for_timeout(500)
            assert overflow(page) <= 0, f'{path} desborda horizontalmente ({overflow(page)} px, móvil={mobile})'
            links = page.eval_on_selector_all('a[href]', 'as => as.map(a => a.getAttribute("href"))')
            for href in links:
                if href.startswith('http') or href.startswith('#') or href.startswith('mailto:'):
                    continue
                target = href.split('#')[0]
                if not target:
                    continue
                code = http('GET', f'{SITE}/{target}')[0]
                assert code == 200, f'enlace roto en {path}: {href} → {code}'
        assert not ctx.errors, f'errores de consola: {ctx.errors[:3]}'
        assert not ctx.bad, f'recursos con error: {ctx.bad[:5]}'
        ctx.close()


@test
def inscripciones_cerradas(run):
    sql("update events set registration_open = false")
    try:
        ctx = run.context()
        page = ctx.new_page()
        page.goto(f'{SITE}/inscripcion.html')
        page.wait_for_selector('#view-cerrado:not([hidden])', timeout=15000)
        ctx.close()
    finally:
        sql("update events set registration_open = true")


@test
def pago_completo_con_codigo_por_enlace(run):
    st, row, _ = admin('POST', '/admin/promo-codes', {'code': 'E2E10', 'type': 'percent', 'value': 10})
    assert st == 201, row
    p = person()
    ctx = run.context()
    page = ctx.new_page()
    page.goto(f'{SITE}/inscripcion.html?codigo=e2e10')
    fill_datos(page, p)
    choose_race(page)
    page.wait_for_function('() => /Código aplicado/.test(document.getElementById("promo-msg").textContent)', timeout=10000)
    assert page.text_content('#t-total') == '$99.000', page.text_content('#t-total')
    page.click('#view-carrera button[type=submit]')
    page.wait_for_selector('#view-pago:not([hidden])')
    page.check('input[name=plan][value=full]')
    assert 'pagar $99.000' in page.text_content('#pay-btn').lower(), repr(page.text_content('#pay-btn'))
    click_pay(page)
    pay(page, 'approve', 9_900_000)
    title, tag = result_title(page)
    assert title == 'Pago recibido', title
    page.click('#cta')
    page.wait_for_selector('#view-estado:not([hidden])')
    assert page.text_content('#estado-tag') == 'Inscripción confirmada'
    page.fill('#emergency_name', 'Contacto Prueba')
    page.fill('#emergency_phone', '3001112233')
    page.fill('#eps', 'Sura')
    page.click('#extra button')  # sin la autorización del dato sensible no se guarda
    page.wait_for_function('() => /autorización/.test(document.getElementById("extra-msg").textContent)')
    page.check('#eps_consent')
    page.click('#extra button')
    page.wait_for_function('() => document.getElementById("extra-msg").textContent === "Datos guardados."')
    assert sql(f"select r.sensitive_consent_at is not null, r.terms_version from registrations r join participants p on p.id = r.participant_id where p.doc_number = '{p['doc_number']}' and r.status = 'paid'")[0] == ['t', '2026-12-02']
    assert sql(f"select redeemed_count from promo_codes where code = 'E2E10'")[0][0] == '1'
    msgs = messages_for(p['doc_number'], 'paid_full')
    assert msgs and link_token(msgs[0][1]), 'no se encoló la confirmación con enlace'
    assert not ctx.errors, ctx.errors
    run.paid_person = p
    ctx.close()


@test
def enlace_de_whatsapp_abre_la_inscripcion(run):
    p = run.paid_person
    token = link_token(messages_for(p['doc_number'], 'paid_full')[0][1])
    ctx = run.context(mobile=True)
    page = ctx.new_page()
    page.goto(f'{SITE}/inscripcion.html#t={token}')
    page.wait_for_selector('#view-estado:not([hidden])', timeout=15000)
    assert page.text_content('#estado-tag') == 'Inscripción confirmada'
    assert '#t=' not in page.url, 'el token sigue en la URL'
    assert overflow(page) <= 0
    ctx.close()


@test
def reserva_y_saldo(run):
    p = person()
    ctx = run.context(mobile=True)
    page = ctx.new_page()
    page.goto(f'{SITE}/inscripcion.html')
    fill_datos(page, p)
    choose_race(page, '25K')
    page.click('#view-carrera button[type=submit]')
    page.wait_for_selector('#view-pago:not([hidden])')
    assert overflow(page) <= 0
    page.check('input[name=plan][value=split]')
    assert 'pagar $55.000' in page.text_content('#pay-btn').lower(), page.text_content('#pay-btn')
    click_pay(page)
    pay(page, 'approve', 5_500_000)
    title, _ = result_title(page)
    assert title == 'Reserva recibida', title
    page.click('#cta')
    page.wait_for_selector('#view-estado:not([hidden])')
    assert page.text_content('#estado-tag') == 'Cupo reservado'
    assert page.text_content('#due-amount') == '$55.000'
    assert len(messages_for(p['doc_number'], 'balance_reminder')) >= 1, 'no se programaron recordatorios del saldo'
    page.click('#pay-balance')
    pay(page, 'approve', 5_500_000)
    title, _ = result_title(page)
    assert title == 'Pago recibido', title
    pending = sql(f"select count(*) from notifications_outbox o join registrations r on r.id = o.registration_id join participants p on p.id = r.participant_id where p.doc_number = '{p['doc_number']}' and o.template like 'balance_%' and o.status = 'pending'")
    assert pending[0][0] == '0', 'quedaron recordatorios de saldo pendientes tras pagar'
    assert not ctx.errors, ctx.errors
    run.split_person = p
    ctx.close()


@test
def pago_rechazado_y_reintento(run):
    p = person()
    ctx = run.context()
    page = ctx.new_page()
    page.goto(f'{SITE}/inscripcion.html')
    fill_datos(page, p)
    choose_race(page)
    page.click('#view-carrera button[type=submit]')
    page.wait_for_selector('#view-pago:not([hidden])')
    click_pay(page)
    pay(page, 'decline')
    title, _ = result_title(page)
    assert title == 'El pago no se completó', title
    page.click('#cta')
    page.wait_for_selector('#view-pago:not([hidden])', timeout=15000)
    click_pay(page)
    pay(page, 'approve', 11_000_000)
    title, _ = result_title(page)
    assert title == 'Pago recibido', title
    assert messages_for(p['doc_number'], 'payment_failed'), 'no se avisó el pago rechazado'
    ctx.close()


@test
def pago_pendiente_que_se_aprueba_despues(run):
    p = person()
    ctx = run.context()
    page = ctx.new_page()
    page.goto(f'{SITE}/inscripcion.html')
    fill_datos(page, p)
    choose_race(page)
    page.click('#view-carrera button[type=submit]')
    page.wait_for_selector('#view-pago:not([hidden])')
    click_pay(page)
    pay(page, 'pending')
    txid = page.url.split('id=')[1].split('&')[0]
    page.wait_for_timeout(3500)
    http('POST', MOCK + '/control/settle', {'id': urllib.parse.unquote(txid), 'status': 'APPROVED'})
    title, _ = result_title(page, timeout=45000)
    assert title == 'Pago recibido', title
    ctx.close()


@test
def recuperacion_por_codigo(run):
    p = run.split_person
    ctx = run.context()
    page = ctx.new_page()
    page.goto(f'{SITE}/inscripcion.html')
    fill_datos(page, dict(p, full_name='Otra Persona', email='otra@example.com'))
    page.wait_for_selector('#view-recovery:not([hidden])', timeout=15000)
    page.wait_for_selector('#recovery-verify:not([hidden])', timeout=15000)
    code = otp_for(p['doc_number'])
    assert code, 'no se encoló el código'
    page.fill('#rec_code', '000000' if code != '000000' else '111111')
    page.click('#recovery-verify button')
    page.wait_for_selector('#alert:not([hidden])')
    assert 'incorrecto' in page.text_content('#alert')
    page.fill('#rec_code', code)
    page.click('#recovery-verify button')
    page.wait_for_selector('#view-estado:not([hidden])', timeout=15000)
    assert page.text_content('#estado-tag') == 'Inscripción confirmada'
    # El participante no cambió por el intento con otros datos.
    row = sql(f"select full_name, email from participants where doc_number = '{p['doc_number']}'")[0]
    assert row == [p['full_name'], p['email']], f'los datos del participante cambiaron: {row}'
    ctx.close()


@test
def codigo_personal_y_errores_de_codigo(run):
    st, _, _ = admin('POST', '/admin/promo-codes', {'code': 'SOLO-ANA', 'type': 'fixed', 'value': 2_000_000, 'allowed_doc_number': '11223344', 'max_redemptions': 1})
    assert st == 201
    p = person()
    ctx = run.context()
    page = ctx.new_page()
    page.goto(f'{SITE}/inscripcion.html')
    fill_datos(page, p)
    choose_race(page)
    for code, expect in [('SOLO-ANA', 'personal'), ('NO-EXISTE', 'no válido'), ('<b>x', 'no válido')]:
        page.fill('#promo', code)
        page.click('#promo-apply')
        page.wait_for_function('(e) => document.getElementById("promo-msg").textContent.toLowerCase().includes(e)', arg=expect, timeout=10000)
    assert page.text_content('#t-total') == '$110.000'
    ctx.close()


@test
def otra_persona_en_el_mismo_dispositivo(run):
    """Un papá inscribe a dos hijos desde el mismo teléfono."""
    a, b = person(), person()
    ctx = run.context(mobile=True)
    page = ctx.new_page()
    page.goto(f'{SITE}/inscripcion.html')
    fill_datos(page, a)
    choose_race(page)
    page.goto(f'{SITE}/inscripcion.html')
    page.wait_for_selector('#view-carrera:not([hidden])', timeout=15000)
    other = page.locator('#another')
    assert other.count() == 1 and other.is_visible(), 'no hay forma de inscribir a otra persona desde el mismo dispositivo'
    other.click()
    page.wait_for_selector('#another-box:not([hidden])')
    page.click('#another-go')
    assert page.evaluate('() => localStorage.getItem("xr_token")') is None, 'la sesión anterior siguió activa'
    fill_datos(page, b)
    page.wait_for_selector('#view-carrera:not([hidden])', timeout=15000)
    assert sql(f"select count(*) from participants where doc_number in ('{a['doc_number']}','{b['doc_number']}')")[0][0] == '2'
    ctx.close()


@test
def pasarela_sin_configurar_muestra_el_motivo(run):
    p = person()
    ctx = run.context(nogw=True)
    page = ctx.new_page()
    page.goto(f'{SITE}/inscripcion.html')
    fill_datos(page, p)
    choose_race(page)
    page.click('#view-carrera button[type=submit]')
    page.wait_for_selector('#view-pago:not([hidden])')
    click_pay(page)
    page.wait_for_selector('#alert:not([hidden])', timeout=15000)
    msg = page.text_content('#alert')
    assert 'no está habilitado' in msg, f'mensaje mostrado: "{msg}"'
    ctx.close()


@test
def panel_de_administracion(run):
    ctx = run.context()
    page = ctx.new_page()
    page.goto(f'{SITE}/admin.html')
    page.fill('#key', 'llave-equivocada')
    page.click('#login-form button')
    page.wait_for_selector('#login-alert:not([hidden])')
    assert 'incorrecta' in page.text_content('#login-alert')
    page.fill('#key', ADMIN)
    page.click('#login-form button')
    page.wait_for_selector('#panel:not([hidden])', timeout=15000)
    page.wait_for_selector('#tiles .tile')
    tiles = page.text_content('#tiles')
    assert 'Recaudado' in tiles
    # Códigos: lote, personal, QR, CSV
    page.click('[data-tab=codigos]')
    page.fill('#b-count', '3'); page.fill('#b-prefix', 'E2E'); page.fill('#b-value', '15')
    page.click('#batch-form button')
    page.wait_for_function('() => /códigos/.test(document.getElementById("codes-count").textContent)')
    page.fill('#p-doc', '55667788'); page.fill('#p-value', '50')
    page.click('#personal-form button')
    page.wait_for_selector('#qr-dialog[open]', timeout=10000)
    assert page.locator('#qr-svg svg').count() == 1
    assert '55667788' in page.text_content('#qr-desc')
    page.click('#qr-close')
    page.select_option('#batch-filter', '')
    with page.expect_download() as d:
        page.click('#codes-csv')
    csv_text = open(d.value.path(), encoding='utf-8-sig').read()
    assert 'E2E-' in csv_text
    # Pagos
    page.click('[data-tab=pagos]')
    page.wait_for_function('() => /pagos aprobados/.test(document.getElementById("ledger-total").textContent)')
    assert run.paid_person['full_name'] in page.text_content('#ledger')
    with page.expect_download() as d:
        page.click('#ledger-csv')
    run.ledger_csv = open(d.value.path(), encoding='utf-8-sig').read()
    # Control
    page.click('[data-tab=control]')
    page.wait_for_function('() => document.getElementById("verdict").textContent.length > 0')
    run.verdict = page.text_content('#verdict')
    page.click('#logout')
    page.wait_for_selector('#login:not([hidden])')
    assert page.evaluate('() => sessionStorage.getItem("xr_admin_key")') is None
    assert not ctx.errors, ctx.errors
    ctx.close()


@test
def nombre_malicioso_y_csv_seguro(run):
    for name in ['<img src=x onerror="window.__xss=1"> Perez', '=HYPERLINK("http://e.vil") Perez', 'Ana bit.ly/premio']:
        st, res, _ = api('POST', '/registrations', dict(person(name), consent=True))
        if st == 201:
            finding('media', 'Nombre con HTML/fórmulas aceptado', name)
        else:
            assert st == 422, (st, res)
    # Una nota del panel que empieza por = no puede convertirse en fórmula al abrir el CSV.
    st, _, _ = admin('POST', '/admin/promo-codes', {'code': 'CSV-E2E', 'type': 'percent', 'value': 5, 'note': '=1+2', 'batch': 'CSV'})
    assert st == 201
    ctx = run.context()
    page = ctx.new_page()
    page.goto(f'{SITE}/admin.html')
    page.fill('#key', ADMIN); page.click('#login-form button')
    page.wait_for_selector('#panel:not([hidden])', timeout=15000)
    page.click('[data-tab=codigos]')
    page.wait_for_function('() => /códigos/.test(document.getElementById("codes-count").textContent)')
    page.select_option('#batch-filter', 'CSV')
    with page.expect_download() as d:
        page.click('#codes-csv')
    text = open(d.value.path(), encoding='utf-8-sig').read()
    row = [l for l in text.splitlines() if 'CSV-E2E' in l][0]
    cells = row.split(';')
    note = cells[8]
    if note.startswith('='):
        finding('media', 'Inyección de fórmulas en el CSV', f'celda exportada: {note}')
    else:
        assert note == "'=1+2", note
    assert page.evaluate('() => window.__xss') is None
    assert not ctx.errors, ctx.errors
    ctx.close()


@test
def empezar_de_nuevo_si_el_whatsapp_quedo_mal(run):
    a = person()
    st, res, _ = api('POST', '/registrations', dict(a, whatsapp='3109999999', consent=True))  # número mal escrito
    assert st == 201
    ctx = run.context(mobile=True)
    page = ctx.new_page()
    page.goto(f'{SITE}/inscripcion.html')
    fill_datos(page, a)                                   # ahora con el número correcto
    page.wait_for_selector('#view-recovery:not([hidden])', timeout=15000)
    page.wait_for_selector('#restart:not([hidden])')
    page.click('#restart-open')
    page.click('#restart-go')
    page.wait_for_selector('#view-carrera:not([hidden])', timeout=15000)
    row = sql(f"select whatsapp_e164 from participants where doc_number = '{a['doc_number']}'")[0][0]
    assert row == '+57' + a['whatsapp'], row
    assert sql(f"select count(*) from registrations r join participants p on p.id = r.participant_id where p.doc_number = '{a['doc_number']}' and r.status = 'cancelled'")[0][0] == '1'
    assert overflow(page) <= 0
    assert not ctx.errors, ctx.errors
    ctx.close()


@test
def codigo_agotado_al_pagar_vuelve_al_paso_dos(run):
    admin('POST', '/admin/promo-codes', {'code': 'ULTIMO-E2E', 'type': 'percent', 'value': 20, 'max_redemptions': 1})
    # Otra persona aplica y paga el último cupo mientras esta persona sigue en el formulario.
    st, res, _ = api('POST', '/registrations', dict(person(), consent=True))
    other = res['resume_token']
    api('PATCH', '/registrations/me', {'distance': '40K', 'category': 'Open Masculino (18-29)', 'promo_code': 'ULTIMO-E2E'}, other)
    api('PUT', '/registrations/me/plan', {'plan': 'full'}, other)
    p = person()
    ctx = run.context()
    page = ctx.new_page()
    page.goto(f'{SITE}/inscripcion.html')
    fill_datos(page, p)
    choose_race(page)
    page.fill('#promo', 'ULTIMO-E2E'); page.click('#promo-apply')
    page.wait_for_function('() => /Código aplicado/.test(document.getElementById("promo-msg").textContent)')
    st, co, _ = api('POST', '/registrations/me/checkout', {'accept_terms': True}, other)
    http('POST', MOCK + '/control/webhook', {'tx': {'id': 'l-' + uuid.uuid4().hex[:8], 'reference': co['reference'], 'amount_in_cents': co['amount_in_cents'], 'currency': 'COP', 'status': 'APPROVED', 'payment_method_type': 'CARD'}})
    page.click('#view-carrera button[type=submit]')
    page.wait_for_selector('#view-pago:not([hidden])')
    click_pay(page)
    page.wait_for_selector('#view-carrera:not([hidden])', timeout=15000)
    page.wait_for_selector('#alert:not([hidden])')
    assert 'ULTIMO-E2E' in page.text_content('#alert'), page.text_content('#alert')
    assert 'localhost:8799' not in page.url, 'llegó a la pasarela con un código agotado'
    page.click('#promo-apply')                            # "Quitar"
    page.wait_for_function('() => /retirado/.test(document.getElementById("promo-msg").textContent)')
    assert page.text_content('#t-total') == '$110.000'
    ctx.close()


@test
def pago_tardio_sobre_inscripcion_vencida(run):
    p = person()
    st, res, _ = api('POST', '/registrations', dict(p, consent=True))
    tok = res['resume_token']
    api('PATCH', '/registrations/me', {'distance': '25K', 'category': 'Masculino'}, tok)
    api('PUT', '/registrations/me/plan', {'plan': 'full'}, tok)
    st, co, _ = api('POST', '/registrations/me/checkout', {'accept_terms': True}, tok)
    sql(f"update registrations set status = 'expired' where short_id = '{res['registration']['short_id']}'")
    tx = {'id': 't-' + uuid.uuid4().hex[:10], 'reference': co['reference'], 'amount_in_cents': co['amount_in_cents'], 'currency': 'COP', 'status': 'APPROVED', 'payment_method_type': 'CARD'}
    st, out, _ = http('POST', MOCK + '/control/webhook', {'tx': tx})
    assert out['json']['result'] == 'late_payment_review', out
    ctx = run.context(mobile=True)
    ctx.add_init_script("localStorage.setItem('xr_token', %s)" % json.dumps(tok))
    page = ctx.new_page()
    page.goto(f"{SITE}/resultado.html?id={tx['id']}&env=test")
    title, tag = result_title(page)
    assert title == 'Recibimos tu pago', title
    assert res['registration']['short_id'] in page.text_content('#lead')
    page.screenshot(path=SHOTS + '/resultado_tardio.png')
    ctx.close()


@test
def capturas_de_los_controles_nuevos(run):
    a = person()
    api('POST', '/registrations', dict(a, whatsapp='3108888888', consent=True))
    ctx = run.context(mobile=True)
    page = ctx.new_page()
    page.goto(f'{SITE}/inscripcion.html')
    fill_datos(page, a)
    page.wait_for_selector('#restart:not([hidden])', timeout=15000)
    page.click('#restart-open')
    page.wait_for_timeout(300)
    page.screenshot(path=SHOTS + '/recuperacion_empezar_de_nuevo.png', full_page=True)
    assert overflow(page) <= 0
    page.click('#restart-go')
    page.wait_for_selector('#view-carrera:not([hidden])', timeout=15000)
    page.click('#another')
    page.wait_for_timeout(300)
    page.screenshot(path=SHOTS + '/carrera_otra_persona.png', full_page=True)
    assert overflow(page) <= 0
    ctx.close()


@test
def un_solo_uso_no_se_puede_pagar_dos_veces(run):
    admin('POST', '/admin/promo-codes', {'code': 'UNICO-E2E', 'type': 'percent', 'value': 20, 'max_redemptions': 1})
    toks = []
    for _ in range(2):
        st, res, _ = api('POST', '/registrations', dict(person(), consent=True))
        tok = res['resume_token']
        st, r, _ = api('PATCH', '/registrations/me', {'distance': '40K', 'category': 'Open Masculino (18-29)', 'promo_code': 'UNICO-E2E'}, tok)
        assert st == 200 and r['discount_cents'] == 2_200_000, r
        api('PUT', '/registrations/me/plan', {'plan': 'full'}, tok)
        toks.append(tok)
    st, co, _ = api('POST', '/registrations/me/checkout', {'accept_terms': True}, toks[0])
    tx = {'id': 'u-' + uuid.uuid4().hex[:10], 'reference': co['reference'], 'amount_in_cents': co['amount_in_cents'], 'currency': 'COP', 'status': 'APPROVED', 'payment_method_type': 'CARD'}
    http('POST', MOCK + '/control/webhook', {'tx': tx})
    st, co2, _ = api('POST', '/registrations/me/checkout', {'accept_terms': True}, toks[1])
    if st == 201:
        finding('media', 'Código de un solo uso agotado se sigue cobrando con descuento',
                'Si dos personas aplican el mismo código y una paga, la otra todavía puede abrir el pago con el descuento (queda como uso extra).')
    else:
        assert co2['error']['code'].startswith('PROMO_'), co2


@test
def codigo_desactivado_no_se_cobra(run):
    admin('POST', '/admin/promo-codes', {'code': 'APAGAR-E2E', 'type': 'percent', 'value': 30})
    st, res, _ = api('POST', '/registrations', dict(person(), consent=True))
    tok = res['resume_token']
    api('PATCH', '/registrations/me', {'distance': '40K', 'category': 'Open Masculino (18-29)', 'promo_code': 'APAGAR-E2E'}, tok)
    api('PUT', '/registrations/me/plan', {'plan': 'full'}, tok)
    admin('POST', '/admin/promo-codes', {'code': 'APAGAR-E2E', 'type': 'percent', 'value': 30, 'active': False})
    st, co, _ = api('POST', '/registrations/me/checkout', {'accept_terms': True}, tok)
    if st == 201:
        finding('media', 'Código apagado se sigue aplicando al pagar', 'Desactivar un código no afecta a quien ya lo había aplicado: el pago se abre con el descuento.')


@test
def webhook_firma_monto_y_repeticion(run):
    st, res, _ = api('POST', '/registrations', dict(person(), consent=True))
    tok = res['resume_token']
    api('PATCH', '/registrations/me', {'distance': '25K', 'category': 'Femenino'}, tok)
    api('PUT', '/registrations/me/plan', {'plan': 'full'}, tok)
    st, co, _ = api('POST', '/registrations/me/checkout', {'accept_terms': True}, tok)
    tx = {'id': 'w-' + uuid.uuid4().hex[:10], 'reference': co['reference'], 'amount_in_cents': co['amount_in_cents'], 'currency': 'COP', 'status': 'APPROVED', 'payment_method_type': 'CARD'}
    st, out, _ = http('POST', MOCK + '/control/webhook', {'tx': tx, 'tamper': True})
    assert out['status'] == 401, f'evento alterado aceptado: {out}'
    st, out, _ = http('POST', MOCK + '/control/webhook', {'tx': dict(tx, id=tx['id'] + '-m', amount_in_cents=100)})
    assert out['json']['result'] == 'amount_mismatch', out
    st, out, _ = http('POST', MOCK + '/control/webhook', {'tx': tx})
    assert out['json']['result'] == 'paid', out
    st, out, _ = http('POST', MOCK + '/control/webhook', {'tx': tx})
    assert out['json']['result'] in ('duplicate', 'already_approved'), out
    st, out, _ = http('POST', MOCK + '/control/webhook', {'tx': dict(tx, status='PENDING')})
    assert out['json']['result'] in ('already_approved', 'stale_pending', 'duplicate'), out


@test
def robustez_de_la_api(run):
    st, res, _ = api('POST', '/registrations', dict(person(), consent=True))
    tok = res['resume_token']
    for d in ['constructor', '__proto__', 'toString']:
        st, out, _ = api('PATCH', '/registrations/me', {'distance': d, 'category': 'x'}, tok)
        if st >= 500:
            finding('baja', f'distancia "{d}" provoca error 500', 'El catálogo se consulta como objeto sin verificar propiedades propias.')
            break
    st, out, _ = api('PATCH', '/registrations/me', {'distance': 'constructor'}, tok)
    if st == 200 and out.get('distance') == 'constructor':
        finding('baja', 'Se guarda una distancia inexistente', 'PATCH acepta distance="constructor" sin categoría.')
    st, out, _ = api('GET', '/internal/outbox/due?limit=abc', token=INTERNAL)
    if st >= 500:
        finding('baja', 'limit no numérico en /internal/outbox/due da 500', '')
    st, out, _ = api('POST', '/registrations', raw=json.dumps({'full_name': 'a' * 40_000}).encode())
    if st != 413:
        finding('baja', 'Sin límite de tamaño de cuerpo', f'Un cuerpo de 40 KB se procesa completo (respuesta {st}).')
    try:  # con 3 MB el servidor responde 413 y corta la conexión sin leer el resto
        st, _, _ = api('POST', '/registrations', raw=json.dumps({'full_name': 'a' * 3_000_000}).encode())
        assert st == 413, st
    except urllib.error.URLError as e:
        assert 'Broken pipe' in str(e) or 'reset' in str(e).lower(), e
    st, out, _ = admin('POST', '/admin/promo-codes', {'code': 'MAL-E2E', 'type': 'percent', 'value': 5, 'per_document_limit': 'x'})
    if st >= 500:
        finding('baja', 'Datos inválidos del panel dan 500', 'per_document_limit no numérico no se valida.')


@test
def cookies_y_analitica(run):
    ctx = run.context()
    hits = []
    ctx.on('request', lambda r: re.search(r'googletagmanager\.com|clarity\.ms', r.url) and hits.append(r.url))
    page = ctx.new_page()
    page.goto(f'{SITE}/info.html', wait_until='networkidle')
    page.wait_for_selector('.cookies.on', timeout=8000)
    page.wait_for_timeout(4500)
    assert not hits, f'la analítica se cargó sin permiso: {hits[:2]}'
    page.click('.cookies [data-ck=none]')
    page.reload(wait_until='networkidle')
    page.wait_for_timeout(4500)
    assert not hits and not page.query_selector('.cookies'), 'con «Solo necesarias» no debe haber analítica ni aviso'
    page.click('.legalbar [data-cookies]')
    page.wait_for_selector('.cookies.on')
    assert 'rechazada' in page.text_content('.cookies .ck-now')
    page.click('.cookies [data-ck=all]')
    page.wait_for_timeout(5000)
    assert hits, 'tras aceptar debe cargarse la analítica'
    # En la portada el aviso no tapa la película: aparece al pasarla.
    fresh = run.context()
    home = fresh.new_page()
    home.goto(f'{SITE}/index.html', wait_until='networkidle')
    home.wait_for_timeout(2500)
    assert not home.query_selector('.cookies'), 'el aviso no debe tapar la película de la portada'
    home.evaluate("window.scrollTo(0, document.querySelector('.film').offsetTop + document.querySelector('.film').offsetHeight)")
    home.wait_for_selector('.cookies.on', timeout=5000)
    pad = home.evaluate("parseInt(getComputedStyle(document.body).paddingBottom)")
    assert pad > 100, f'el aviso debe reservar su alto al final de la página ({pad})'
    fresh.close()
    # Las páginas con datos personales nunca la cargan, aunque se haya aceptado.
    hits.clear()
    page.goto(f'{SITE}/inscripcion.html', wait_until='networkidle')
    page.wait_for_timeout(2500)
    assert not hits, f'analítica en la página de inscripción: {hits[:2]}'
    ctx.close()


@test
def paginas_legales(run):
    for mobile in (False, True):
        ctx = run.context(mobile=mobile)
        page = ctx.new_page()
        for path, must in [('privacidad.html', ['responsable', 'datos', 'finalidades', 'sensibles', 'menores', 'derechos', 'procedimiento', 'cookies', 'conservacion']),
                           ('terminos.html', ['organizador', 'precio', 'devoluciones', 'pago-seguro', 'retracto', 'reversion', 'pqr']),
                           ('reglamento.html', ['evento', 'participacion', 'inscripcion', 'jersey', 'devoluciones', 'kit', 'agenda', 'categorias', 'equipo', 'descalificaciones', 'datos', 'pqr'])]:
            page.goto(f'{SITE}/{path}', wait_until='networkidle')
            for sid in must:
                assert page.query_selector(f'.doc section#{sid}'), f'{path}: falta la sección {sid}'
                assert page.query_selector(f'.toc a[href="#{sid}"]'), f'{path}: el índice no enlaza {sid}'
            assert 'No captamos datos de pago' in page.text_content('.doc')
            if path != 'privacidad.html':
                pqr = page.text_content('.doc section#pqr')
                assert 'solo por correo electrónico' in pqr and 'WhatsApp' in pqr, f'{path}: la sección de PQR no dice que es solo por correo'
            if path == 'reglamento.html':
                assert page.query_selector('a[href="Documentos/Reglamento-XUACHA-RACE-2027.pdf"]'), 'el reglamento no enlaza el PDF'
                assert 'patrocinadores' in page.text_content('.doc section#datos')
            assert page.query_selector('.legalbar a[href="https://www.sic.gov.co"]'), 'falta el enlace a la SIC'
            assert overflow(page) <= 0, f'{path} desborda ({overflow(page)} px, móvil={mobile})'
            # Ningún texto se sale de su caja en la tarjeta de identidad.
            wide = page.evaluate('() => [...document.querySelectorAll(".idcard dd, .doc h2, .toc a")].filter(e => e.scrollWidth > e.clientWidth + 1).length')
            assert wide == 0, f'{path}: {wide} elementos con texto desbordado (móvil={mobile})'
        ctx.close()


@test
def formulario_avisos_legales(run):
    ctx = run.context(mobile=True)
    page = ctx.new_page()
    page.goto(f'{SITE}/inscripcion.html')
    page.wait_for_selector('#view-datos:not([hidden])', timeout=15000)
    opts = page.eval_on_selector_all('#doc_type option, #rec_doc_type option', 'os => os.map(o => o.value)')
    assert 'TI' not in opts, opts
    assert page.query_selector('.check a[href="privacidad.html"]'), 'la autorización no enlaza la política'
    assert page.query_selector('#view-pago .check a[href="reglamento.html"]'), 'la aceptación no enlaza el reglamento'
    assert page.query_selector('#privacy-notice'), 'falta el aviso de privacidad junto a la autorización'
    st, out, _ = api('POST', '/registrations', dict(person(), doc_type='TI', consent=True))
    assert st == 422 and out['error']['code'] == 'ADULTS_ONLY', out
    p = person()
    fill_datos(page, p)
    choose_race(page, '25K')
    page.click('#view-carrera button[type=submit]')
    page.wait_for_selector('#view-pago:not([hidden])')
    assert 'No captamos datos de pago' in page.text_content('.paynote')
    page.click('#pay-btn')  # sin aceptar los términos
    page.wait_for_selector('#alert:not([hidden])')
    assert 'términos' in page.text_content('#alert').lower(), page.text_content('#alert')
    assert 'localhost:8799' not in page.url
    assert overflow(page) <= 0, overflow(page)
    tok = page.evaluate("() => localStorage.getItem('xr_token')")
    api('PUT', '/registrations/me/plan', {'plan': 'full'}, tok)
    st, out, _ = api('POST', '/registrations/me/checkout', {}, tok)
    assert st == 422 and out['error']['code'] == 'TERMS_REQUIRED', out
    assert not ctx.errors, ctx.errors
    ctx.close()


@test
def capturas_de_los_avisos_legales(run):
    for mobile in (False, True):
        tag = 'movil' if mobile else 'escritorio'
        ctx = run.context(mobile=mobile)
        page = ctx.new_page()
        page.goto(f'{SITE}/info.html', wait_until='networkidle')
        page.wait_for_selector('.cookies.on', timeout=8000)
        page.wait_for_timeout(700)
        page.screenshot(path=f'{SHOTS}/cookies_{tag}.png')
        page.click('.cookies [data-ck=none]')
        for path in ('privacidad', 'terminos'):
            page.goto(f'{SITE}/{path}.html', wait_until='networkidle')
            page.screenshot(path=f'{SHOTS}/{path}_{tag}.png')
            page.click('.toc a[href="#retracto"]' if path == 'terminos' else '.toc a[href="#datos"]')
            page.wait_for_timeout(900)
            page.screenshot(path=f'{SHOTS}/{path}_{tag}_seccion.png')
        page.evaluate('window.scrollTo(0, document.documentElement.scrollHeight)')
        page.wait_for_timeout(600)
        page.screenshot(path=f'{SHOTS}/pie_legal_{tag}.png')
        p = person()
        page.goto(f'{SITE}/inscripcion.html')
        page.wait_for_selector('#view-datos:not([hidden])', timeout=15000)
        page.screenshot(path=f'{SHOTS}/paso1_autorizacion_{tag}.png', full_page=True)
        fill_datos(page, p)
        choose_race(page, '40K')
        page.click('#view-carrera button[type=submit]')
        page.wait_for_selector('#view-pago:not([hidden])')
        page.screenshot(path=f'{SHOTS}/paso3_terminos_{tag}.png', full_page=True)
        click_pay(page)
        pay(page, 'approve')
        result_title(page)
        page.click('#cta')
        page.wait_for_selector('#view-estado:not([hidden])')
        page.fill('#eps', 'Sura')
        page.click('#extra button')
        page.wait_for_timeout(400)
        page.locator('#extra').scroll_into_view_if_needed()
        page.screenshot(path=f'{SHOTS}/estado_eps_{tag}.png', full_page=True)
        assert overflow(page) <= 0
        assert not ctx.errors, ctx.errors
        ctx.close()


# ---------- precio oculto, modo prueba, trazabilidad, pagos manuales y listas de documentos ----------

@test
def precio_oculto_con_inscripciones_cerradas(run):
    sql("update events set registration_open = false")
    try:
        st, ev, _ = api('GET', '/event')
        assert st == 200 and ev['base_cents'] is None and ev['reserve_cents'] is None, ev
        ctx = run.context(mobile=True)
        page = ctx.new_page()
        page.goto(f'{SITE}/inscripcion.html')
        page.wait_for_selector('#view-cerrado:not([hidden])', timeout=15000)
        assert page.is_hidden('#ticket'), 'el tiquete con montos se ve con inscripciones cerradas'
        assert '$' not in page.inner_text('.plate-wrap'), page.inner_text('.plate-wrap')
        assert page.is_hidden('#testmode')
        page.screenshot(path=SHOTS + '/cerrado_sin_precio.png', full_page=True)
        ctx.close()
    finally:
        sql("update events set registration_open = true")


def sim_pay(page, outcome='simpay-ok', amount=None):
    page.wait_for_selector('#simpay[open]', timeout=15000)
    if amount:
        assert page.text_content('#simpay-amount') == amount, page.text_content('#simpay-amount')
    page.click('#' + outcome)
    page.wait_for_selector('#simpay:not([open])', state='attached', timeout=15000)


@test
def modo_prueba_de_punta_a_punta(run):
    sql("update events set registration_open = false, jersey_deadline_at = now() + interval '30 days'")
    try:
        p = person()
        ctx = run.context(mobile=True)
        page = ctx.new_page()
        page.goto(f'{SITE}/inscripcion.html#prueba={TEST_KEY}')
        page.wait_for_selector('#view-datos:not([hidden])', timeout=15000)
        assert page.is_visible('#testmode'), 'no se ve el aviso de modo prueba'
        assert 'prueba=' not in page.url, 'la llave de prueba quedó en la barra de direcciones'
        fill_datos(page, p)
        page.wait_for_selector('#view-carrera:not([hidden])', timeout=15000)
        assert page.is_visible('#talla'), 'no se pide la talla del jersey'
        page.check('input[name=distance][value="40K"]')
        page.wait_for_function('() => /Master A Masculino/.test(document.getElementById("cat-name").textContent)')
        page.wait_for_timeout(300)
        page.click('#view-carrera button[type=submit]')
        page.wait_for_function('() => /talla/.test(document.getElementById("alert").textContent)')
        page.select_option('#talla', 'L')
        page.wait_for_timeout(400)
        page.click('#view-carrera button[type=submit]')
        page.wait_for_selector('#view-pago:not([hidden])')
        assert page.is_visible('#pay-jersey') and 'Jersey incluido' in page.text_content('#pay-jersey')
        page.check('input[name=plan][value=split]')
        assert 'no se devuelve' in page.text_content('#plans')
        click_pay(page)
        page.wait_for_selector('#simpay[open]', timeout=15000)
        page.screenshot(path=SHOTS + '/prueba_pasarela_simulada.png')
        sim_pay(page, 'simpay-no', '$55.000')
        page.wait_for_selector('#view-pago:not([hidden])', timeout=15000)
        assert 'rechazado' in page.text_content('#alert')
        click_pay(page)
        sim_pay(page, 'simpay-ok', '$55.000')
        page.wait_for_selector('#view-estado:not([hidden])', timeout=15000)
        assert page.text_content('#estado-tag') == 'Cupo reservado'
        assert page.is_visible('#due-jersey-wrap') and 'jersey' in page.text_content('#estado-jersey')
        page.screenshot(path=SHOTS + '/prueba_reserva_con_jersey.png', full_page=True)
        assert overflow(page) <= 0
        page.click('#pay-balance')
        sim_pay(page, 'simpay-ok', '$55.000')
        page.wait_for_selector('#view-estado:not([hidden])', timeout=15000)
        page.wait_for_function('() => document.getElementById("estado-tag").textContent === "Inscripción confirmada"')
        assert 'talla L' in page.text_content('#estado-jersey')
        row = sql(f"select r.is_test, r.status, r.jersey_included, r.form_data->>'talla' from registrations r join participants p on p.id = r.participant_id where p.doc_number = '{p['doc_number']}'")
        assert row == [['t', 'paid', 't', 'L']], row
        assert not ctx.errors, ctx.errors
        run.test_person = p
        ctx.close()
    finally:
        sql("update events set registration_open = true, jersey_deadline_at = null")


@test
def panel_inscripciones_trazabilidad_y_pago_manual(run):
    p = person()
    st, res, _ = api('POST', '/registrations', dict(p, consent=True))
    assert st == 201, res
    tok = res['resume_token']
    api('PATCH', '/registrations/me', {'distance': '25K', 'category': 'Femenino', 'form_data': {'talla': 'S'}}, tok)
    api('PUT', '/registrations/me/plan', {'plan': 'split'}, tok)
    ref = res['registration']['short_id']
    ctx = run.context()
    page = ctx.new_page()
    admin_login(page)
    page.click('[data-tab=inscripciones]')
    page.wait_for_function('() => /inscripciones/.test(document.getElementById("regs-count").textContent)')
    page.fill('#reg-search', p['doc_number'])
    page.wait_for_timeout(200)
    assert page.locator('#regs tbody tr').count() == 1
    page.click('#regs tbody tr')
    page.wait_for_selector('#reg-dialog[open]')
    page.wait_for_selector('#rd-body .payform', timeout=10000)
    body = page.text_content('#rd-body')
    for txt in ['Tratamiento de datos', 'Autorizaciones', 'Cuotas', 'Historial', 'Inscripción creada']:
        assert txt in body, txt
    page.fill('#mp-receipt', 'NEQUI-778899')
    page.fill('#mp-note', 'Verificado en el extracto')
    page.click('#rd-body .payform button[type=submit]')
    page.wait_for_function('() => /Pago registrado/.test(document.getElementById("rd-alert").textContent)', timeout=15000)
    assert 'cupo reservado' in page.text_content('#rd-alert')
    assert 'Pago registrado a mano' in page.text_content('#rd-body')
    assert 'NEQUI-778899' in page.text_content('#rd-body')
    page.screenshot(path=SHOTS + '/panel_detalle_inscripcion.png', full_page=False)
    # Segundo pago con el mismo comprobante: rechazado.
    page.fill('#mp-receipt', 'NEQUI-778899')
    page.click('#rd-body .payform button[type=submit]')
    page.wait_for_function('() => /ya está registrado/.test(document.getElementById("rd-alert").textContent)', timeout=15000)
    page.fill('#mp-receipt', 'TRF-0099')
    page.select_option('#mp-method', 'TRANSFERENCIA')
    page.click('#rd-body .payform button[type=submit]')
    page.wait_for_function('() => /inscripción pagada/.test(document.getElementById("rd-alert").textContent)', timeout=15000)
    assert page.locator('#rd-body .payform').count() == 0, 'el formulario de pago sigue visible en una inscripción pagada'
    page.click('#rd-close')
    st, d, _ = admin('GET', f'/admin/registrations/{ref}')
    assert d['registration']['status'] == 'paid' and [x['method_type'] for x in d['payments']] == ['QR', 'TRANSFERENCIA'], d['payments']
    assert all('#t=rt_' not in m['body'] for m in d['messages']), 'el panel expone enlaces con llave'
    page.wait_for_function(f'() => /{p["full_name"]}/.test(document.getElementById("regs").textContent)')
    with page.expect_download() as dl:
        page.click('#regs-csv')
    text = open(dl.value.path(), encoding='utf-8-sig').read()
    assert p['doc_number'] in text and ';S;' in text, 'el CSV no trae la talla'
    page.click('[data-tab=pagos]')
    page.wait_for_function('() => /NEQUI-778899/.test(document.getElementById("ledger").textContent)')
    page.click('[data-tab=control]')
    page.wait_for_function('() => document.getElementById("verdict").textContent.length > 0')
    assert ref not in page.text_content('#mismatches')
    # Móvil: el detalle no desborda
    ctx2 = run.context(mobile=True)
    m = ctx2.new_page()
    admin_login(m)
    m.click('[data-tab=inscripciones]')
    m.wait_for_selector('#regs tbody tr')
    m.fill('#reg-search', p['doc_number'])
    m.wait_for_timeout(200)
    m.click('#regs tbody tr')
    m.wait_for_selector('#rd-body .timeline', timeout=10000)
    assert m.evaluate('() => { const r = document.querySelector("#reg-dialog"); return r.scrollWidth - r.clientWidth; }') <= 1
    m.screenshot(path=SHOTS + '/panel_detalle_movil.png')
    assert not ctx.errors, ctx.errors
    assert not ctx2.errors, ctx2.errors
    ctx2.close()
    ctx.close()


@test
def panel_datos_de_prueba_y_borrado(run):
    if not getattr(run, 'test_person', None):
        modo_prueba_de_punta_a_punta(run)
    doc = run.test_person['doc_number']
    ctx = run.context()
    page = ctx.new_page()
    admin_login(page)
    page.click('[data-tab=inscripciones]')
    page.wait_for_function('() => /inscripciones/.test(document.getElementById("regs-count").textContent)')
    assert doc not in page.text_content('#regs'), 'una prueba aparece entre las inscripciones reales'
    page.check('#test-view')
    page.wait_for_selector('#testbar:not([hidden])')
    page.wait_for_function(f'() => document.getElementById("regs").textContent.includes("{doc}")')
    page.click('#regs tbody tr')
    page.wait_for_selector('#rd-body .timeline', timeout=10000)
    assert 'pago simulado' in page.text_content('#rd-body')
    assert 'Prueba' in page.text_content('#rd-body .pill.test')
    page.click('#rd-close')
    page.screenshot(path=SHOTS + '/panel_datos_de_prueba.png')
    page.click('#test-purge')
    page.wait_for_function('() => /Se borraron/.test(document.getElementById("alert").textContent)', timeout=15000)
    assert sql("select count(*) from registrations where is_test")[0][0] == '0'
    assert sql(f"select count(*) from participants where doc_number = '{doc}'")[0][0] == '0'
    assert int(sql("select count(*) from registrations where not is_test")[0][0]) > 0, 'el borrado tocó inscripciones reales'
    assert not ctx.errors, ctx.errors
    ctx.close()


@test
def codigos_personales_desde_una_lista(run):
    docs = [new_doc() for _ in range(3)]
    ctx = run.context()
    page = ctx.new_page()
    admin_login(page)
    page.click('[data-tab=codigos]')
    page.fill('#l-docs', 'documento\n' + '\n'.join(f'{d[:2]}.{d[2:5]}.{d[5:]}' for d in docs) + '\n' + docs[0])
    page.wait_for_function('() => /3 documentos/.test(document.getElementById("l-count").textContent)')
    page.fill('#l-batch', 'club-e2e')
    page.fill('#l-value', '20')
    page.click('#list-form button[type=submit]')
    page.wait_for_function('() => /3 códigos creados en el lote CLUB-E2E/.test(document.getElementById("l-result").textContent)', timeout=15000)
    page.wait_for_function('() => document.getElementById("batch-filter").value === "CLUB-E2E"')
    assert page.locator('#codes tbody tr').count() == 3
    page.screenshot(path=SHOTS + '/panel_codigos_desde_lista.png', full_page=True)
    with page.expect_download() as dl:
        page.click('#codes-csv')
    rows = [l.split(';') for l in open(dl.value.path(), encoding='utf-8-sig').read().splitlines()[1:]]
    assert sorted(r[6] for r in rows) == sorted(docs), rows
    code_for = {r[6]: r[0] for r in rows}
    # Recargar la misma lista no duplica.
    page.click('#list-form button[type=submit]')
    page.wait_for_function('() => /0 códigos creados/.test(document.getElementById("l-result").textContent)', timeout=15000)
    # El código solo sirve con su documento.
    other = person()
    st, res, _ = api('POST', '/registrations', dict(other, consent=True))
    st, r, _ = api('PATCH', '/registrations/me', {'distance': '40K', 'category': 'Open Masculino (18-29)', 'promo_code': code_for[docs[0]]}, res['resume_token'])
    assert st >= 400, 'un código personal funcionó con otro documento'
    owner = dict(person(), doc_number=docs[0])
    st, res, _ = api('POST', '/registrations', dict(owner, consent=True))
    st, r, _ = api('PATCH', '/registrations/me', {'distance': '40K', 'category': 'Open Masculino (18-29)', 'promo_code': code_for[docs[0]]}, res['resume_token'])
    assert st == 200 and r['discount_cents'] == 2_200_000, r
    assert not ctx.errors, ctx.errors
    ctx.close()


@test
def categoria_por_fecha_de_nacimiento(run):
    import datetime
    for mobile in (False, True):
        ctx = run.context(mobile=mobile)
        page = ctx.new_page()
        page.goto(f'{SITE}/inscripcion.html')
        p = person(birth_date='1997-12-31', sex='M')
        # Menor de edad: no pasa del paso 1.
        fill_datos(page, dict(p, birth_date=f'{datetime.date.today().year - 17}-01-01'))
        page.wait_for_function('() => /mayores de edad/.test(document.getElementById("alert").textContent)')
        assert page.is_visible('#view-datos')
        # Una fecha que no existe.
        page.fill('#birth_day', '30')
        page.fill('#birth_month', '02')
        page.fill('#birth_year', '1990')
        page.click('#view-datos button[type=submit]')
        page.wait_for_function('() => /fecha de nacimiento completa/.test(document.getElementById("alert").textContent)')
        assert page.get_attribute('#birth_day', 'aria-invalid') == 'true'
        assert overflow(page) <= 0, f'el paso 1 desborda (móvil={mobile})'
        page.fill('#birth_day', '31')
        page.fill('#birth_month', '12')
        page.fill('#birth_year', '1997')
        if not mobile:
            page.screenshot(path=SHOTS + '/categoria_paso1.png', full_page=True)
        page.click('#view-datos button[type=submit]')
        page.wait_for_selector('#view-carrera:not([hidden])', timeout=15000)
        assert page.text_content('#cat-name') == 'Elige primero la distancia'
        page.check('input[name=distance][value="40K"]')
        # Cumple 30 en 2027 aunque el día de la carrera tenga 29.
        page.wait_for_function('() => document.getElementById("cat-name").textContent === "Master A Masculino (30-39)"')
        basis = page.text_content('#cat-basis')
        assert '31/12/1997' in basis and '30 años' in basis and '2027' in basis, basis
        assert page.text_content('#p-category') == 'Master A Masculino (30-39)'
        assert 'descalificado' in page.text_content('.cat-warning')
        page.click('#cat-edit')
        assert page.input_value('#c_birth_year') == '1997'
        page.fill('#c_birth_year', '1998')
        page.click('#cat-save')
        page.wait_for_function('() => document.getElementById("cat-name").textContent === "Open Masculino (18-29)"')
        assert page.is_hidden('#cat-form')
        page.check('input[name=distance][value="25K"]')
        page.wait_for_function('() => document.getElementById("cat-name").textContent === "Masculino"')
        if mobile:
            page.screenshot(path=SHOTS + '/categoria_paso2_movil.png', full_page=True)
        assert overflow(page) <= 0, f'el paso 2 desborda (móvil={mobile})'
        row = sql(f"select p.birth_date, p.sex, r.category from registrations r join participants p on p.id = r.participant_id where p.doc_number = '{p['doc_number']}'")
        assert row == [['1998-12-31', 'M', 'Masculino']], row
        assert not ctx.errors, ctx.errors
        ctx.close()


@test
def panel_codigos_desactivar_y_cambiar_fecha(run):
    code = 'BOTON-' + new_doc()[:5]
    st, _, _ = admin('POST', '/admin/promo-codes', {'code': code, 'type': 'percent', 'value': 15, 'max_redemptions': 1, 'batch': 'BOTONES'})
    assert st == 201
    ctx = run.context()
    page = ctx.new_page()
    admin_login(page)
    page.click('[data-tab=codigos]')
    page.wait_for_function(f'() => document.getElementById("codes").textContent.includes("{code}")')
    row = lambda: page.locator('#codes tbody tr', has_text=code)
    row().locator('button', has_text='Desactivar').click()
    page.wait_for_function(f'() => /{code} desactivado/.test(document.getElementById("alert").textContent)', timeout=15000)
    assert 'Desactivado' in row().text_content()
    p = person()
    st, res, _ = api('POST', '/registrations', dict(p, consent=True))
    tok = res['resume_token']
    st, out, _ = api('PATCH', '/registrations/me', {'distance': '40K', 'promo_code': code}, tok)
    assert out['error']['code'] == 'PROMO_INVALID', out
    row().locator('button', has_text='Activar').click()
    page.wait_for_function(f'() => /{code} activado/.test(document.getElementById("alert").textContent)', timeout=15000)
    row().locator('button', has_text='Cambiar fecha').click()
    page.wait_for_selector('#code-dialog[open]')
    assert page.is_checked('#cd-none') and page.is_disabled('#cd-until')
    page.uncheck('#cd-none')
    page.fill('#cd-until', '2027-02-14')
    page.screenshot(path=SHOTS + '/panel_codigo_vencimiento.png')
    page.click('#cd-save')
    page.wait_for_function('() => /vence el 2027-02-14/.test(document.getElementById("alert").textContent)', timeout=15000)
    assert '2027-02-14' in row().text_content()
    until = sql(f"select to_char(valid_until at time zone 'America/Bogota', 'YYYY-MM-DD HH24:MI') from promo_codes where code = '{code}'")
    assert until == [['2027-02-14 23:59']], until
    st, out, _ = api('PATCH', '/registrations/me', {'promo_code': code}, tok)
    assert st == 200 and out['promo']['code'] == code, out
    row().locator('button', has_text='Cambiar fecha').click()
    page.check('#cd-none')
    page.click('#cd-save')
    page.wait_for_function('() => /sin vencimiento/.test(document.getElementById("alert").textContent)', timeout=15000)
    assert sql(f"select valid_until is null from promo_codes where code = '{code}'") == [['t']]
    assert not ctx.errors, ctx.errors
    ctx.close()


@test
def panel_correccion_de_categoria(run):
    p = person(birth_date='1985-07-01', sex='M')
    st, res, _ = api('POST', '/registrations', dict(p, consent=True))
    assert st == 201, res
    tok = res['resume_token']
    st, r, _ = api('PATCH', '/registrations/me', {'distance': '40K'}, tok)
    assert r['category'] == 'Master B Masculino (40-49)', r
    api('PUT', '/registrations/me/plan', {'plan': 'full'}, tok)
    ref = res['registration']['short_id']
    st, out, _ = admin('POST', f'/admin/registrations/{ref}/payments', {'method': 'QR', 'receipt': 'QR-' + new_doc(), 'amount_cents': r['total_cents']})
    assert st == 201, out
    st, out, _ = api('PATCH', '/registrations/me', {'birth_date': '1997-07-01'}, tok)
    assert out['error']['code'] == 'REGISTRATION_LOCKED', out
    ctx = run.context()
    page = ctx.new_page()
    admin_login(page)
    page.click('[data-tab=inscripciones]')
    page.wait_for_function('() => /inscripciones/.test(document.getElementById("regs-count").textContent)')
    page.fill('#reg-search', p['doc_number'])
    page.wait_for_timeout(200)
    page.click('#regs tbody tr')
    page.wait_for_selector('#rd-body .catform', timeout=10000)
    body = page.text_content('#rd-body')
    assert '01/07/1985' in body and 'Masculina' in body and '42 (la que cumple en 2027)' in body, body[:500]
    page.click('#rd-body .catform summary')
    page.fill('#cf-birth', '1997-07-01')
    page.click('#rd-body .catform button[type=submit]')
    page.wait_for_function('() => /motivo/.test(document.getElementById("rd-alert").textContent)')
    page.fill('#cf-note', 'Correo del 3 de marzo, verificado con la cédula')
    page.click('#rd-body .catform button[type=submit]')
    page.wait_for_function('() => /Corrección guardada/.test(document.getElementById("rd-alert").textContent)', timeout=15000)
    assert 'Master A Masculino (30-39)' in page.text_content('#rd-alert')
    assert 'Corrección de categoría hecha por la organización' in page.text_content('#rd-body')
    page.screenshot(path=SHOTS + '/panel_correccion_categoria.png')
    st, d, _ = admin('GET', f'/admin/registrations/{ref}')
    assert d['registration']['category'] == 'Master A Masculino (30-39)' and d['participant']['birth_date'] == '1997-07-01', d['registration']
    with page.expect_download() as dl:
        page.click('#rd-close')
        page.click('#regs-csv')
    text = open(dl.value.path(), encoding='utf-8-sig').read()
    assert 'Fecha de nacimiento;Rama;Edad para la categoria' in text and f'{p["doc_number"]};1997-07-01;Masculina;30;' in text, text[:300]
    assert not ctx.errors, ctx.errors
    ctx.close()


@test
def panel_ceder_cupo(run):
    p = person(birth_date='1985-07-01', sex='M')
    st, res, _ = api('POST', '/registrations', dict(p, consent=True))
    assert st == 201, res
    tok = res['resume_token']
    st, r, _ = api('PATCH', '/registrations/me', {'distance': '40K', 'form_data': {'talla': 'M'}}, tok)
    assert st == 200, r
    api('PUT', '/registrations/me/plan', {'plan': 'full'}, tok)
    ref = res['registration']['short_id']
    st, out, _ = admin('POST', f'/admin/registrations/{ref}/payments', {'method': 'QR', 'receipt': 'QR-' + new_doc(), 'amount_cents': r['total_cents']})
    assert st == 201, out
    new = person(name='Laura Cedida', birth_date='1999-03-03', sex='F')
    ctx = run.context()
    page = ctx.new_page()
    admin_login(page)
    page.click('[data-tab=inscripciones]')
    page.wait_for_function('() => /inscripciones/.test(document.getElementById("regs-count").textContent)')
    page.fill('#reg-search', p['doc_number'])
    page.wait_for_timeout(200)
    page.click('#regs tbody tr')
    page.wait_for_selector('#rd-body .catform', timeout=10000)
    page.click('#rd-body summary:has-text("Ceder el cupo")')
    page.fill('#tf-name', new['full_name'])
    page.select_option('#tf-doctype', 'CC')
    page.fill('#tf-docnum', new['doc_number'])
    page.fill('#tf-birth', new['birth_date'])
    page.select_option('#tf-sex', 'F')
    page.fill('#tf-email', new['email'])
    page.fill('#tf-wa', new['whatsapp'])
    page.fill('#tf-note', 'Correo del 5 de marzo: lesión con incapacidad')
    submit = '#rd-body .fixform button[type=submit]:has-text("Ceder el cupo")'
    page.click(submit)
    page.wait_for_function('() => /autorización/.test(document.getElementById("rd-alert").textContent)')
    page.check('#tf-ok')
    page.screenshot(path=SHOTS + '/panel_ceder_cupo.png')
    page.click(submit)
    page.wait_for_function('() => /Cupo cedido a Laura Cedida/.test(document.getElementById("rd-alert").textContent)', timeout=15000)
    assert 'Open Femenino (18-29)' in page.text_content('#rd-alert')
    assert 'Cupo cedido (pedido por correo)' in page.text_content('#rd-body')
    st, _, _ = api('GET', '/registrations/me', None, tok)
    assert st == 401, 'el titular anterior perdió el acceso'
    rows = sql(f"select p.doc_number, r.category, r.form_data->>'talla' from registrations r join participants p on p.id = r.participant_id where r.short_id = '{ref}'")
    assert rows == [[new['doc_number'], 'Open Femenino (18-29)', 'M']], rows
    sent = sql(f"select template, to_e164 from notifications_outbox where registration_id = (select id from registrations where short_id = '{ref}') and template like 'transfer_%' order by template")
    assert sent == [['transfer_done', '+57' + p['whatsapp']], ['transfer_received', '+57' + new['whatsapp']]], sent
    assert not ctx.errors, ctx.errors
    ctx.close()


def main():
    only = set(sys.argv[1:])
    with sync_playwright() as pw:
        run = Run(pw)
        ok = 0
        for fn in RESULTS:
            if only and fn.__name__ not in only:
                continue
            t0 = time.time()
            sql('delete from rate_limits')  # todas las pruebas salen de la misma IP
            try:
                fn(run)
                ok += 1
                print(f'PASS  {fn.__name__}  ({time.time() - t0:.1f}s)', flush=True)
            except Exception as e:
                print(f'FAIL  {fn.__name__}: {e}', flush=True)
                traceback.print_exc(limit=2)
        total = len([f for f in RESULTS if not only or f.__name__ in only])
        print(f'\n{ok}/{total} pruebas pasan')
        if FINDINGS:
            print('\nHallazgos:')
            for s, t, d in FINDINGS:
                print(f'  [{s}] {t}: {d}')
        run.browser.close()
    sys.exit(0 if ok == total else 1)


if __name__ == '__main__':
    import urllib.parse
    main()
