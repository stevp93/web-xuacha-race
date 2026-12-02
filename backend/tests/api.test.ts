// Pruebas de integración contra PostgreSQL real.
//   TEST_DATABASE_URL=postgres://usuario@host:puerto/postgres npm test
// Crea y destruye una base temporal; no toca datos existentes.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import postgres from 'postgres';
import { createApp, POLICY_VERSION, TERMS_VERSION, type AppConfig } from '../supabase/functions/_shared/app.ts';
import { ageOn, bogotaDay, categoryFor, isoDay, parseBirthDate, parseCategory } from '../supabase/functions/_shared/categories.ts';
import { balanceSchedule } from '../supabase/functions/_shared/messages.ts';
import {
  bogotaDayKey, colombianHolidays, contactDayOnOrBefore, inContactWindow, nextContactSlot, sha256Hex,
} from '../supabase/functions/_shared/util.ts';

const ADMIN_URL = process.env.TEST_DATABASE_URL ?? 'postgres://postgres@localhost:5432/postgres';
const DB = 'xr_test_' + Date.now();
const root = new URL('..', import.meta.url).pathname;

const cfg: AppConfig = {
  eventId: 'xr2027',
  siteUrl: 'https://www.xuacharace.com',
  allowedOrigins: ['https://www.xuacharace.com'],
  basePath: '/api',
  wompi: {
    publicKey: 'pub_test_abc', privateKey: 'prv_test_abc',
    integritySecret: 'test_integrity_SECRET', eventsSecret: 'test_events_SECRET',
    apiBase: 'https://sandbox.wompi.co/v1',
  },
  internalApiKey: 'internal-key', adminApiKey: 'admin-key', testModeKey: 'test-mode-key-0123456789abcdef',
};

let admin: any, sql: any, app: any;
let clock = new Date('2027-01-10T15:00:00Z'); // 10:00 en Bogotá
const wompiTx = new Map<string, any>();       // transacciones que "existen" en Wompi
const fetchImpl = async (url: string) => {
  const byId = url.match(/\/transactions\/([^/?]+)$/);
  if (byId) {
    const tx = wompiTx.get(decodeURIComponent(byId[1]));
    return { ok: !!tx, json: async () => ({ data: tx }) };
  }
  const byRef = url.match(/\/transactions\?reference=(.+)$/);
  if (byRef) {
    const ref = decodeURIComponent(byRef[1]);
    return { ok: true, json: async () => ({ data: [...wompiTx.values()].filter((t) => t.reference === ref) }) };
  }
  return { ok: false, json: async () => ({}) };
};

before(async () => {
  admin = postgres(ADMIN_URL, { max: 1, onnotice: () => {} });
  await admin.unsafe(`create database ${DB}`);
  const u = new URL(ADMIN_URL);
  u.pathname = '/' + DB;
  sql = postgres(u.toString(), { max: 5, onnotice: () => {} });
  await sql.unsafe(readFileSync(root + 'supabase/migrations/20261116000000_init.sql', 'utf8'));
  await sql.unsafe(readFileSync(root + 'supabase/migrations/20261116000100_promo_personal.sql', 'utf8'));
  await sql.unsafe(readFileSync(root + 'supabase/migrations/20261116000200_indexes.sql', 'utf8'));
  await sql.unsafe(readFileSync(root + 'supabase/migrations/20261120000000_revoke_public_roles.sql', 'utf8'));
  await sql.unsafe(readFileSync(root + 'supabase/migrations/20261120010000_legal_consents.sql', 'utf8'));
  await sql.unsafe(readFileSync(root + 'supabase/migrations/20261201000000_test_mode_jersey.sql', 'utf8'));
  await sql.unsafe(readFileSync(root + 'supabase/migrations/20261202000000_birth_date_sex.sql', 'utf8'));
  await sql.unsafe(readFileSync(root + 'supabase/seed.sql', 'utf8'));
  await sql`update events set registration_open = true`;
  app = createApp({ sql, cfg, now: () => clock, fetchImpl });
});

after(async () => {
  await sql.end();
  await admin.unsafe(`drop database ${DB}`);
  await admin.end();
});

// ---------- ayudas ----------

let ipSeq = 0;
async function call(method: string, path: string, opts: { body?: any; token?: string; headers?: Record<string, string> } = {}) {
  const headers: Record<string, string> = { 'content-type': 'application/json', 'x-forwarded-for': `10.0.0.${++ipSeq % 250}`, ...opts.headers };
  if (opts.token) headers.authorization = `Bearer ${opts.token}`;
  const res = await app.request('/api' + path, { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null };
}

// Fecha de nacimiento y rama por defecto: 27 años en 2027, rama masculina → Open Masculino (18-29) en 40K.
const BIRTH = { birth_date: '2000-05-10', sex: 'M' };

let docSeq = 1000000;
async function newRegistration(overrides: any = {}) {
  const doc = String(++docSeq);
  const r = await call('POST', '/registrations', {
    // WhatsApp distinto por inscripción: hay un límite diario de inscripciones por número.
    body: { full_name: 'Ana Prueba', doc_type: 'CC', doc_number: doc, email: `ana${doc}@ejemplo.com`, whatsapp: '300' + doc.slice(-7), consent: true, ...BIRTH, ...overrides },
  });
  return { ...r, doc, token: r.json?.resume_token as string };
}

async function readyToPay(plan: 'full' | 'split', promo?: string) {
  const reg = await newRegistration();
  const patch: any = { distance: '40K', category: 'Open Masculino (18-29)' };
  if (promo) patch.promo_code = promo;
  const p = await call('PATCH', '/registrations/me', { token: reg.token, body: patch });
  assert.equal(p.status, 200, JSON.stringify(p.json));
  const pl = await call('PUT', '/registrations/me/plan', { token: reg.token, body: { plan } });
  assert.equal(pl.status, 200, JSON.stringify(pl.json));
  return reg;
}

let txSeq = 0;
async function wompiEvent(reference: string, amount: number, status = 'APPROVED', opts: { tamper?: boolean; txId?: string } = {}) {
  const id = opts.txId ?? `tx-${++txSeq}`;
  const timestamp = 1700000000 + txSeq;
  const transaction = { id, reference, status, amount_in_cents: amount, currency: 'COP', payment_method_type: 'NEQUI' };
  wompiTx.set(id, transaction);
  const checksum = await sha256Hex(`${id}${status}${amount}${timestamp}${cfg.wompi.eventsSecret}`);
  const event = {
    event: 'transaction.updated',
    data: { transaction: opts.tamper ? { ...transaction, amount_in_cents: amount - 100 } : transaction },
    signature: { properties: ['transaction.id', 'transaction.status', 'transaction.amount_in_cents'], checksum },
    timestamp,
  };
  const res = await call('POST', '/webhooks/wompi', { body: event, headers: { 'x-event-checksum': checksum } });
  return { ...res, id };
}

const checkout = (token: string, body: any = { accept_terms: true }) => call('POST', '/registrations/me/checkout', { token, body });
const me = (token: string) => call('GET', '/registrations/me', { token });
const outbox = (regId: string) => sql`select template, status, scheduled_at from notifications_outbox where registration_id = ${regId} order by scheduled_at, template`;

// ---------- pruebas ----------

test('crea borrador con datos mínimos y valida entradas', async () => {
  const r = await newRegistration();
  assert.equal(r.status, 201);
  assert.match(r.token, /^rt_/);
  assert.equal(r.json.registration.status, 'draft');
  assert.equal(r.json.registration.total_cents, 11000000);
  assert.equal(r.json.registration.participant.whatsapp, '+57300' + r.doc.slice(-7));

  for (const bad of [{ consent: false }, { email: 'no-es-correo' }, { whatsapp: '123' }, { full_name: 'Ana' }, { doc_type: 'XX' }]) {
    const e = await newRegistration(bad);
    assert.equal(e.status, 422, JSON.stringify(bad));
    assert.equal(e.json.error.code, 'VALIDATION_ERROR');
  }
});

test('una cédula no puede tener dos inscripciones activas', async () => {
  const a = await newRegistration();
  const again = await call('POST', '/registrations', {
    body: { full_name: 'Otro Nombre', doc_type: 'CC', doc_number: a.doc, email: 'otro@ejemplo.com', whatsapp: '3009999999', consent: true, ...BIRTH },
  });
  assert.equal(again.status, 409);
  assert.equal(again.json.error.code, 'REGISTRATION_EXISTS');
  // Los datos del titular original no cambian.
  assert.equal((await me(a.token)).json.participant.full_name, 'Ana Prueba');
});

test('un token inválido o ajeno no da acceso', async () => {
  assert.equal((await me('rt_' + 'x'.repeat(43))).status, 401);
  assert.equal((await call('GET', '/registrations/me')).status, 401);
});

test('plan en 2 cuotas: reserva + saldo suman el total y el checkout va firmado', async () => {
  const reg = await readyToPay('split');
  const v = (await me(reg.token)).json;
  assert.deepEqual(v.installments.map((i: any) => i.amount_cents), [5500000, 5500000]);
  assert.equal(v.next_installment, 1);

  const c = await checkout(reg.token);
  assert.equal(c.status, 201);
  assert.match(c.json.reference, /^XR27-[A-Z0-9]{8}-C1-1$/);
  const url = new URL(c.json.checkout_url);
  assert.equal(url.origin + url.pathname, 'https://checkout.wompi.co/p/');
  assert.equal(url.searchParams.get('amount-in-cents'), '5500000');
  assert.equal(url.searchParams.get('redirect-url'), 'https://www.xuacharace.com/resultado.html');
  const expected = await sha256Hex(`${c.json.reference}5500000COP${c.json.expires_at}${cfg.wompi.integritySecret}`);
  assert.equal(url.searchParams.get('signature:integrity'), expected);
  assert.ok(!c.json.checkout_url.includes(cfg.wompi.integritySecret));

  // Cada intento genera una referencia nueva.
  assert.match((await checkout(reg.token)).json.reference, /-C1-2$/);
});

test('webhook con firma alterada: 401 y ningún cambio de estado', async () => {
  const reg = await readyToPay('split');
  const c = await checkout(reg.token);
  const bad = await wompiEvent(c.json.reference, 5500000, 'APPROVED', { tamper: true });
  assert.equal(bad.status, 401);
  assert.equal((await me(reg.token)).json.status, 'draft');
  const [{ n }] = await sql`select count(*)::int as n from webhook_events where gateway_tx_id = ${bad.id}`;
  assert.equal(n, 0);
});

test('webhook con monto distinto al guardado no aprueba la cuota', async () => {
  const reg = await readyToPay('split');
  const c = await checkout(reg.token);
  const r = await wompiEvent(c.json.reference, 100, 'APPROVED');
  assert.equal(r.status, 200);
  assert.equal(r.json.result, 'amount_mismatch');
  assert.equal((await me(reg.token)).json.status, 'draft');
});

test('reserva aprobada: estado, recordatorios programados e idempotencia', async () => {
  const reg = await readyToPay('split');
  const c = await checkout(reg.token);
  const first = await wompiEvent(c.json.reference, 5500000, 'APPROVED', { txId: 'tx-idem' });
  assert.equal(first.json.result, 'reserved');
  const dup = await wompiEvent(c.json.reference, 5500000, 'APPROVED', { txId: 'tx-idem' });
  assert.equal(dup.status, 200);
  assert.equal(dup.json.result, 'duplicate');

  const v = (await me(reg.token)).json;
  assert.equal(v.status, 'reserved');
  assert.equal(v.paid_cents, 5500000);
  assert.equal(v.next_installment, 2);

  const rows = await outbox(v.id);
  const count = (t: string, s: string) => rows.filter((r: any) => r.template === t && r.status === s).length;
  assert.equal(count('reserved', 'pending'), 1, 'una sola confirmación pese al evento duplicado');
  assert.equal(count('balance_reminder', 'pending'), 4, '7, 3, 1 y 0 días');
  assert.equal(count('balance_overdue', 'pending'), 1);
  assert.equal(count('draft_reminder', 'cancelled'), 2, 'recordatorios de borrador cancelados');
  // Ley 2300 de 2023: todos los recordatorios caen en la franja permitida y como máximo uno por día.
  const reminders = rows.filter((x: any) => x.template.startsWith('balance_'));
  for (const r of reminders) assert.ok(inContactWindow(new Date(r.scheduled_at)), `fuera de franja: ${r.scheduled_at}`);
  assert.equal(new Set(reminders.map((r: any) => bogotaDayKey(new Date(r.scheduled_at)))).size, reminders.length);
  // Con pagos registrados ya no se puede cambiar la distancia ni el plan.
  assert.equal((await call('PATCH', '/registrations/me', { token: reg.token, body: { distance: '25K' } })).status, 409);
  assert.equal((await call('PUT', '/registrations/me/plan', { token: reg.token, body: { plan: 'full' } })).status, 409);
});

test('pagar el saldo completa la inscripción y cancela los recordatorios', async () => {
  const reg = await readyToPay('split');
  const c1 = await checkout(reg.token);
  await wompiEvent(c1.json.reference, 5500000);
  const c2 = await checkout(reg.token);
  assert.match(c2.json.reference, /-C2-1$/);
  const r = await wompiEvent(c2.json.reference, 5500000);
  assert.equal(r.json.result, 'paid');

  const v = (await me(reg.token)).json;
  assert.equal(v.status, 'paid');
  assert.equal(v.paid_cents, 11000000);
  assert.equal(v.next_installment, null);
  const rows = await outbox(v.id);
  assert.equal(rows.filter((x: any) => x.template.startsWith('balance_') && x.status === 'pending').length, 0);
  assert.equal(rows.filter((x: any) => x.template === 'paid_full').length, 1);
  assert.equal((await checkout(reg.token)).status, 409);
});

test('pago completo en una sola transacción', async () => {
  const reg = await readyToPay('full');
  const c = await checkout(reg.token);
  assert.equal(c.json.amount_in_cents, 11000000);
  assert.equal((await wompiEvent(c.json.reference, 11000000)).json.result, 'paid');
  assert.equal((await me(reg.token)).json.status, 'paid');
});

test('pago rechazado: sigue en borrador y avisa una sola vez por hora', async () => {
  const reg = await readyToPay('full');
  const a = await checkout(reg.token);
  await wompiEvent(a.json.reference, 11000000, 'DECLINED');
  const b = await checkout(reg.token);
  await wompiEvent(b.json.reference, 11000000, 'ERROR');
  const v = (await me(reg.token)).json;
  assert.equal(v.status, 'draft');
  assert.equal((await outbox(v.id)).filter((x: any) => x.template === 'payment_failed').length, 1);
});

test('códigos de descuento: porcentaje, monto fijo, piso y errores', async () => {
  const admin = { headers: { authorization: 'Bearer admin-key' } };
  assert.equal((await call('POST', '/admin/promo-codes', { body: { code: 'X', type: 'percent', value: 10 } })).status, 401);
  for (const body of [
    { code: 'PREVENTA15', type: 'percent', value: 15 },
    { code: 'CLUB10K', type: 'fixed', value: 1000000 },
    { code: 'GRATIS', type: 'percent', value: 100 },
    { code: 'VENCIDO', type: 'percent', value: 10, valid_until: '2026-12-31T00:00:00Z' },
    { code: 'SOLO25', type: 'percent', value: 10, applies_to: ['25K'] },
  ]) assert.equal((await call('POST', '/admin/promo-codes', { body, ...admin })).status, 201);

  const reg = await newRegistration();
  const set = (body: any) => call('PATCH', '/registrations/me', { token: reg.token, body });
  await set({ distance: '40K', category: 'Open Femenino (18-29)' });

  const quote = await call('POST', '/promo/validate', { token: reg.token, body: { code: 'preventa15' } });
  assert.deepEqual([quote.json.discount_cents, quote.json.total_cents], [1650000, 9350000]);
  assert.equal((await me(reg.token)).json.discount_cents, 0, 'validar no guarda ni consume');

  assert.equal((await set({ promo_code: 'CLUB10K' })).json.total_cents, 10000000);
  assert.equal((await set({ promo_code: 'GRATIS' })).json.total_cents, 1000000, 'respeta el piso del evento');
  assert.equal((await set({ promo_code: 'VENCIDO' })).json.error.code, 'PROMO_EXPIRED');
  assert.equal((await set({ promo_code: 'SOLO25' })).json.error.code, 'PROMO_INVALID');
  assert.equal((await set({ promo_code: 'NOEXISTE' })).json.error.code, 'PROMO_INVALID');

  // El descuento se aplica al total y luego se divide; el redondeo queda en el saldo.
  await set({ promo_code: 'PREVENTA15' });
  const v = (await call('PUT', '/registrations/me/plan', { token: reg.token, body: { plan: 'split' } })).json;
  assert.deepEqual(v.installments.map((i: any) => i.amount_cents), [4675000, 4675000]);
  assert.equal((await set({ promo_code: null })).json.installments.map((i: any) => i.amount_cents).join(), '5500000,5500000');
});

test('un código con cupo 1 pagado por dos personas se consume una sola vez', async () => {
  await call('POST', '/admin/promo-codes', { body: { code: 'UNICO', type: 'fixed', value: 500000, max_redemptions: 1 }, headers: { authorization: 'Bearer admin-key' } });
  const a = await readyToPay('full', 'UNICO');
  const b = await readyToPay('full', 'UNICO');
  const [ca, cb] = [await checkout(a.token), await checkout(b.token)];
  const results = await Promise.all([wompiEvent(ca.json.reference, 10500000), wompiEvent(cb.json.reference, 10500000)]);
  assert.deepEqual(results.map((r) => r.json.result), ['paid', 'paid'], 'se respeta el precio ya cobrado');
  const [p] = await sql`select redeemed_count, overage_count from promo_codes where code = 'UNICO'`;
  assert.deepEqual([p.redeemed_count, p.overage_count], [1, 1]);
  // Un tercero ya no puede aplicarlo.
  const c = await newRegistration();
  const r = await call('PATCH', '/registrations/me', { token: c.token, body: { distance: '25K', category: 'Femenino', promo_code: 'UNICO' } });
  assert.equal(r.json.error.code, 'PROMO_EXHAUSTED');
});

test('recuperación por cédula y código: emite token nuevo y revoca el anterior', async () => {
  const reg = await newRegistration();
  const unknown = await call('POST', '/recovery/request', { body: { doc_type: 'CC', doc_number: '99999999' } });
  const known = await call('POST', '/recovery/request', { body: { doc_type: 'CC', doc_number: reg.doc } });
  assert.equal(unknown.status, 202);
  assert.deepEqual(known.json, unknown.json, 'misma respuesta exista o no el documento');

  const [msg] = await sql`select body from notifications_outbox where template = 'otp' order by created_at desc limit 1`;
  const code = msg.body.match(/\*(\d{6})\*/)[1];
  const wrong = await call('POST', '/recovery/verify', { body: { doc_type: 'CC', doc_number: reg.doc, code: code === '000000' ? '000001' : '000000' } });
  assert.equal(wrong.status, 401);
  const ok = await call('POST', '/recovery/verify', { body: { doc_type: 'CC', doc_number: reg.doc, code } });
  assert.equal(ok.status, 200);
  assert.equal((await me(ok.json.resume_token)).status, 200);
  assert.equal((await me(reg.token)).status, 401, 'token anterior revocado');
  // El código no se puede reutilizar.
  assert.equal((await call('POST', '/recovery/verify', { body: { doc_type: 'CC', doc_number: reg.doc, code } })).status, 401);
});

test('el enlace enviado por WhatsApp permite retomar en el paso guardado', async () => {
  const reg = await readyToPay('split');
  await call('PATCH', '/registrations/me', { token: reg.token, body: { step: 3, form_data: { emergencia: 'Luis 3000000000' } } });
  await wompiEvent((await checkout(reg.token)).json.reference, 5500000);
  const v0 = (await me(reg.token)).json;
  const [msg] = await sql`select body from notifications_outbox where registration_id = ${v0.id} and template = 'reserved'`;
  const linkToken = msg.body.match(/#t=(rt_[\w-]+)/)[1];
  assert.notEqual(linkToken, reg.token);
  const v = (await me(linkToken)).json;
  assert.equal(v.step, 3);
  assert.equal(v.form_data.emergencia, 'Luis 3000000000');
  assert.equal(v.status, 'reserved');
});

test('cola de mensajes: exige llave, entrega una vez y confirma', async () => {
  const saved = clock;
  clock = new Date('2027-01-12T15:00:00Z'); // martes 10:00 en Bogotá, dentro de la franja
  try {
    assert.equal((await call('GET', '/internal/outbox/due')).status, 401);
    const key = { headers: { authorization: 'Bearer internal-key' } };
    const first = await call('GET', '/internal/outbox/due?limit=50', key);
    assert.ok(first.json.messages.length > 0);
    assert.ok(first.json.messages.every((m: any) => /^57\d{10}$/.test(m.number) && m.text.length > 10));
    const second = await call('GET', '/internal/outbox/due?limit=50', key);
    const firstIds = new Set(first.json.messages.map((m: any) => m.id));
    assert.ok(second.json.messages.every((m: any) => !firstIds.has(m.id)), 'un mensaje tomado no se entrega dos veces');

    const [m1, m2] = first.json.messages;
    assert.equal((await call('POST', `/internal/outbox/${m1.id}/ack`, { body: { ok: true }, ...key })).status, 204);
    await call('POST', `/internal/outbox/${m2.id}/ack`, { body: { ok: false, error: 'timeout' }, ...key });
    const rows = await sql`select id, status, last_error from notifications_outbox where id in ${sql([m1.id, m2.id])}`;
    assert.equal(rows.find((r: any) => r.id === m1.id).status, 'sent');
    assert.deepEqual([rows.find((r: any) => r.id === m2.id).status, rows.find((r: any) => r.id === m2.id).last_error], ['pending', 'timeout']);
  } finally {
    clock = saved;
  }
});

test('página de resultado: un id ajeno o inventado no marca nada como pagado', async () => {
  const victim = await readyToPay('full');
  const vc = await checkout(victim.token);
  const paidTx = await wompiEvent(vc.json.reference, 11000000);
  const attacker = await readyToPay('full');
  await checkout(attacker.token);
  for (const id of [paidTx.id, 'inventado-123456']) {
    const r = await call('POST', '/registrations/me/sync', { token: attacker.token, body: { transaction_id: id } });
    assert.equal(r.status, 200);
    assert.equal(r.json.status, 'draft');
  }
});

test('conciliación: si el webhook no llega, el estado se recupera consultando a Wompi', async () => {
  const reg = await readyToPay('full');
  const c = await checkout(reg.token);
  wompiTx.set('tx-perdido', { id: 'tx-perdido', reference: c.json.reference, status: 'APPROVED', amount_in_cents: 11000000, currency: 'COP' });
  const r = await call('POST', '/registrations/me/sync', { token: reg.token, body: { transaction_id: 'tx-perdido' } });
  assert.equal(r.json.status, 'paid');

  const reg2 = await readyToPay('full');
  const c2 = await checkout(reg2.token);
  wompiTx.set('tx-perdido-2', { id: 'tx-perdido-2', reference: c2.json.reference, status: 'APPROVED', amount_in_cents: 11000000, currency: 'COP' });
  const saved = clock;
  clock = new Date(clock.getTime() + 20 * 60_000);
  const cron = await call('POST', '/internal/cron', { headers: { authorization: 'Bearer internal-key' } });
  clock = saved;
  assert.ok(cron.json.reconciled >= 1);
  assert.equal((await me(reg2.token)).json.status, 'paid');
});

test('vencimientos: checkout del saldo bloqueado tras la gracia y cupo liberado por el cron', async () => {
  const reg = await readyToPay('split');
  await wompiEvent((await checkout(reg.token)).json.reference, 5500000);
  const saved = clock;
  const [ev] = await sql`select balance_due_at from events`;

  clock = new Date(ev.balance_due_at.getTime() + 24 * 3600_000); // dentro de las 48 h de gracia
  assert.equal((await checkout(reg.token)).status, 201);
  clock = new Date(ev.balance_due_at.getTime() + 49 * 3600_000);
  assert.equal((await checkout(reg.token)).json.error.code, 'INSTALLMENT_NOT_PAYABLE');

  clock = new Date(ev.balance_due_at.getTime() + 100 * 3600_000); // sin intentos PENDING recientes
  const cron = await call('POST', '/internal/cron', { headers: { authorization: 'Bearer internal-key' } });
  assert.ok(cron.json.expired_reservations >= 1);
  const [row] = await sql`select r.status from registrations r join participants p on p.id = r.participant_id where p.doc_number = ${reg.doc}`;
  assert.equal(row.status, 'expired');

  // El plan en cuotas deja de ofrecerse después del cierre.
  clock = new Date('2027-03-28T15:00:00Z');
  const late = await newRegistration();
  await call('PATCH', '/registrations/me', { token: late.token, body: { distance: '25K', category: 'Masculino' } });
  assert.equal((await call('PUT', '/registrations/me/plan', { token: late.token, body: { plan: 'split' } })).json.error.code, 'PLAN_NOT_AVAILABLE');
  assert.equal((await call('PUT', '/registrations/me/plan', { token: late.token, body: { plan: 'full' } })).status, 200);
  clock = saved;
});

test('límite de peticiones y CORS', async () => {
  // Los errores de digitación no gastan intentos.
  for (let i = 0; i < 35; i++) {
    const r = await call('POST', '/registrations', { body: {}, headers: { 'x-forwarded-for': '203.0.113.9' } });
    assert.equal(r.status, 422);
  }
  // 30 inscripciones válidas por hora desde una misma IP (margen para redes móviles compartidas).
  let last = 0;
  for (let i = 0; i < 31; i++) {
    const doc = String(++docSeq);
    const r = await call('POST', '/registrations', {
      body: { full_name: 'Ana Prueba', doc_type: 'CC', doc_number: doc, email: `l${doc}@ejemplo.com`, whatsapp: '301' + doc.slice(-7), consent: true, ...BIRTH },
      headers: { 'x-forwarded-for': '203.0.113.9' },
    });
    last = r.status;
  }
  assert.equal(last, 429);
  const ok = await app.request('/api/event', { headers: { origin: 'https://www.xuacharace.com' } });
  assert.equal(ok.headers.get('access-control-allow-origin'), 'https://www.xuacharace.com');
  const evil = await app.request('/api/event', { headers: { origin: 'https://evil.example' } });
  assert.equal(evil.headers.get('access-control-allow-origin'), null);
});

const adminH = { headers: { authorization: 'Bearer admin-key' } };

test('código personal: solo lo usa el documento autorizado', async () => {
  const owner = await newRegistration();
  const other = await newRegistration();
  const made = await call('POST', '/admin/promo-codes', { body: { code: 'PARA-ANA', type: 'percent', value: 50, max_redemptions: 1, allowed_doc_number: owner.doc, note: 'Cortesía' }, ...adminH });
  assert.equal(made.status, 201);
  const body = { distance: '25K', category: 'Femenino', promo_code: 'para-ana' };
  const denied = await call('PATCH', '/registrations/me', { token: other.token, body });
  assert.equal(denied.json.error.code, 'PROMO_INVALID');
  const ok = await call('PATCH', '/registrations/me', { token: owner.token, body });
  assert.equal(ok.json.total_cents, 5500000);
});

test('lote de códigos de un solo uso: únicos, listados y con su uso', async () => {
  assert.equal((await call('POST', '/admin/promo-codes/batch', { body: { count: 5, prefix: 'CLUB', type: 'fixed', value: 2000000 } })).status, 401);
  const b = await call('POST', '/admin/promo-codes/batch', { body: { count: 25, prefix: 'club', type: 'fixed', value: 2000000, note: 'Club Soacha' }, ...adminH });
  assert.equal(b.status, 201);
  assert.equal(new Set(b.json.codes).size, 25);
  assert.ok(b.json.codes.every((c: string) => /^CLUB-[A-Z0-9]{6}$/.test(c)));
  assert.equal((await call('POST', '/admin/promo-codes/batch', { body: { count: 501, prefix: 'X1', type: 'fixed', value: 1 }, ...adminH })).status, 422);

  // Se usa uno: pagado por una persona, rechazado para la siguiente.
  const code = b.json.codes[0];
  const a = await readyToPay('full', code);
  await wompiEvent((await checkout(a.token)).json.reference, 9000000);
  const second = await newRegistration();
  const r = await call('PATCH', '/registrations/me', { token: second.token, body: { distance: '25K', category: 'Masculino', promo_code: code } });
  assert.equal(r.json.error.code, 'PROMO_EXHAUSTED');

  const list = await call('GET', `/admin/promo-codes?batch=${encodeURIComponent(b.json.batch)}`, adminH);
  assert.equal(list.json.codes.length, 25);
  assert.equal(list.json.codes.filter((x: any) => x.redeemed_count === 1).length, 1);
  assert.ok(list.json.codes.every((x: any) => x.max_redemptions === 1 && x.note === 'Club Soacha'));
});

test('libro de pagos y control: cuadran, y el control detecta lo que no cuadra', async () => {
  const reg = await readyToPay('split');
  const c1 = await checkout(reg.token);
  await wompiEvent(c1.json.reference, 5500000);

  const ledger = await call('GET', '/admin/ledger', adminH);
  const row = ledger.json.payments.find((p: any) => p.reference === c1.json.reference);
  assert.ok(row, 'el pago aparece en el libro');
  assert.deepEqual([row.amount_cents, row.installment, row.registration_status, row.doc_number], [5500000, 1, 'reserved', reg.doc]);
  const [{ total }] = await sql`select coalesce(sum(amount_cents),0)::int as total from payment_attempts where status = 'APPROVED'`;
  assert.equal(ledger.json.payments.reduce((s: number, p: any) => s + p.amount_cents, 0), total);
  const summary = await call('GET', '/admin/summary', adminH);
  assert.equal(summary.json.collected_cents, total);
  assert.ok(summary.json.receivable_cents >= 5500000);

  const before = await call('GET', '/admin/control', adminH);
  assert.equal(before.json.mismatches.length, 0, JSON.stringify(before.json.mismatches.map((m: any) => [m.status, m.total_cents, m.collected_cents])));

  assert.ok(before.json.retained.every((r: any) => r.status === 'expired' && r.collected_cents === 5500000), 'reservas retenidas aparte');

  // Se fuerza una inconsistencia directamente en la base: pagada sin haber cobrado el saldo.
  const v = (await me(reg.token)).json;
  await sql`update registrations set status = 'paid' where id = ${v.id}`;
  const after = await call('GET', '/admin/control', adminH);
  assert.equal(after.json.ok, false);
  assert.deepEqual(after.json.mismatches.map((m: any) => m.short_id), [v.short_id]);
  assert.deepEqual([after.json.mismatches[0].total_cents, after.json.mismatches[0].collected_cents], [11000000, 5500000]);
  await sql`update registrations set status = 'reserved' where id = ${v.id}`;
});

test('administración: la llave errada se bloquea tras varios intentos', async () => {
  let last = 0;
  for (let i = 0; i < 12; i++) {
    last = (await call('GET', '/admin/summary', { headers: { authorization: 'Bearer mala', 'x-forwarded-for': '198.51.100.7' } })).status;
  }
  assert.equal(last, 429);
  assert.equal((await call('GET', '/admin/summary', adminH)).status, 200);
});

test('pasarela sin configurar: no hay checkout y ningún evento es aceptado', async () => {
  const bare = createApp({ sql, cfg: { ...cfg, wompi: { ...cfg.wompi, publicKey: '', integritySecret: '', eventsSecret: '' }, adminApiKey: '', internalApiKey: '' }, now: () => clock, fetchImpl });
  const reg = await readyToPay('full');
  const h = { 'content-type': 'application/json', authorization: `Bearer ${reg.token}` };
  const co = await bare.request('/api/registrations/me/checkout', { method: 'POST', headers: h, body: '{}' });
  assert.equal(co.status, 503);
  // Evento "firmado" con secreto vacío: debe rechazarse.
  const ts = 1800000000, id = 'tx-forjado';
  const checksum = await sha256Hex(`${id}APPROVED11000000${ts}`);
  const ev = { event: 'transaction.updated', data: { transaction: { id, reference: 'XR27-X-C1-1', status: 'APPROVED', amount_in_cents: 11000000, currency: 'COP' } },
    signature: { properties: ['transaction.id', 'transaction.status', 'transaction.amount_in_cents'], checksum }, timestamp: ts };
  const wh = await bare.request('/api/webhooks/wompi', { method: 'POST', headers: { 'content-type': 'application/json', 'x-event-checksum': checksum }, body: JSON.stringify(ev) });
  assert.equal(wh.status, 401);
  // Sin llaves propias, administración e internas quedan cerradas incluso con Bearer vacío.
  for (const path of ['/api/admin/summary', '/api/internal/outbox/due']) {
    assert.equal((await bare.request(path, { headers: { authorization: 'Bearer ' } })).status, 401, path);
  }
  const health = await (await bare.request('/api/health')).json();
  assert.deepEqual([health.gateway_configured, health.admin_configured, health.internal_configured], [false, false, false]);
});

// ---------- regresiones de la auditoría del 20 de noviembre de 2026 ----------

test('nombre: solo letras; HTML, fórmulas, números y enlaces se rechazan', async () => {
  for (const name of ['<img src=x onerror=alert(1)> Perez', '=HYPERLINK("http://x") Ana', 'Ana 123', 'bit.ly/premio Ana', 'Ana "Pérez"']) {
    const r = await newRegistration({ full_name: name });
    assert.equal(r.status, 422, name);
  }
  for (const name of ['María José Pérez-Gómez', "D'Angelo Rueda", 'Ñandú  Ávila']) {
    const r = await newRegistration({ full_name: name });
    assert.equal(r.status, 201, name);
  }
  const [row] = await sql`select full_name from participants where full_name like 'Ñandú%'`;
  assert.equal(row.full_name, 'Ñandú Ávila', 'espacios normalizados');
  assert.equal((await newRegistration({ email: 'a<b>@x.co' })).status, 422);
});

test('distancias que no son del catálogo: 422, nunca 500', async () => {
  const reg = await newRegistration();
  for (const d of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) {
    const r = await call('PATCH', '/registrations/me', { token: reg.token, body: { distance: d, category: 'x' } });
    assert.equal(r.status, 422, d);
    const r2 = await call('PATCH', '/registrations/me', { token: reg.token, body: { distance: d } });
    assert.equal(r2.status, 422, d);
  }
  assert.equal((await me(reg.token)).json.distance, null);
});

test('cuerpo demasiado grande: 413 antes de procesar', async () => {
  const big = JSON.stringify({ full_name: 'a'.repeat(40 * 1024) });
  const res = await app.request('/api/registrations', { method: 'POST', headers: { 'content-type': 'application/json' }, body: big });
  assert.equal(res.status, 413);
  assert.equal((await res.json()).error.code, 'PAYLOAD_TOO_LARGE');
  // Sin Content-Length (por partes): también se corta en el límite.
  const stream = new ReadableStream({
    start(ctl) { for (let i = 0; i < 20; i++) ctl.enqueue(new TextEncoder().encode('a'.repeat(4096))); ctl.close(); },
  });
  const chunked = await app.request('/api/registrations', { method: 'POST', headers: { 'content-type': 'application/json' }, body: stream, duplex: 'half' } as any);
  assert.equal(chunked.status, 413);
  // Un cuerpo pequeño por partes llega completo al manejador.
  const small = new ReadableStream({ start(ctl) { ctl.enqueue(new TextEncoder().encode('{"full_name":')); ctl.enqueue(new TextEncoder().encode('"x"}')); ctl.close(); } });
  const ok = await app.request('/api/registrations', { method: 'POST', headers: { 'content-type': 'application/json' }, body: small, duplex: 'half' } as any);
  assert.equal(ok.status, 422);
  assert.equal((await ok.json()).error.message, 'Escribe nombre y apellido');
  const nf = await app.request('/api/no-existe');
  assert.equal(nf.status, 404);
  assert.equal((await nf.json()).error.code, 'NOT_FOUND');
});

test('al pagar se revalida el código: agotado, apagado o cambiado no se cobra con descuento', async () => {
  const H = { headers: { authorization: 'Bearer admin-key' } };
  await call('POST', '/admin/promo-codes', { ...H, body: { code: 'SOLO1', type: 'percent', value: 20, max_redemptions: 1 } });
  const a = await readyToPay('full', 'SOLO1');
  const b = await readyToPay('full', 'SOLO1');
  await wompiEvent((await checkout(a.token)).json.reference, 8800000);
  const cb = await checkout(b.token);
  assert.equal(cb.status, 409);
  assert.equal(cb.json.error.code, 'PROMO_EXHAUSTED');
  // Quitando el código paga el precio completo.
  await call('PATCH', '/registrations/me', { token: b.token, body: { promo_code: null } });
  const ok = await checkout(b.token);
  assert.equal(ok.status, 201);
  assert.equal(ok.json.amount_in_cents, 11000000);

  await call('POST', '/admin/promo-codes', { ...H, body: { code: 'APAGABLE', type: 'percent', value: 10 } });
  const c = await readyToPay('full', 'APAGABLE');
  await call('POST', '/admin/promo-codes', { ...H, body: { code: 'APAGABLE', type: 'percent', value: 10, active: false } });
  assert.equal((await checkout(c.token)).json.error.code, 'PROMO_INVALID');

  await call('POST', '/admin/promo-codes', { ...H, body: { code: 'CAMBIA', type: 'percent', value: 10 } });
  const d = await readyToPay('full', 'CAMBIA');
  await call('POST', '/admin/promo-codes', { ...H, body: { code: 'CAMBIA', type: 'percent', value: 5 } });
  assert.equal((await checkout(d.token)).json.error.code, 'PROMO_CHANGED');
  const re = await call('PATCH', '/registrations/me', { token: d.token, body: { promo_code: 'CAMBIA' } });
  assert.equal(re.json.total_cents, 10450000);
  assert.equal((await checkout(d.token)).json.amount_in_cents, 10450000);
});

test('plan en cuotas elegido antes del cierre no se paga después del cierre', async () => {
  const saved = clock;
  try {
    clock = new Date('2027-03-26T15:00:00Z');                       // un día antes del cierre
    const reg = await readyToPay('split');
    clock = new Date('2027-03-28T15:00:00Z');                       // el token sigue vigente
    const r = await checkout(reg.token);
    assert.equal(r.status, 409);
    assert.equal(r.json.error.code, 'PLAN_NOT_AVAILABLE');
    assert.equal((await call('PUT', '/registrations/me/plan', { token: reg.token, body: { plan: 'full' } })).status, 200);
    assert.equal((await checkout(reg.token)).json.amount_in_cents, 11000000);
  } finally {
    clock = saved;
  }
});

test('pago en proceso: no se abre otro checkout para la misma cuota', async () => {
  const saved = clock;
  const reg = await readyToPay('full');
  const first = await checkout(reg.token);
  await wompiEvent(first.json.reference, 11000000, 'PENDING');
  const again = await checkout(reg.token);
  assert.equal(again.status, 409);
  assert.equal(again.json.error.code, 'PAYMENT_IN_PROGRESS');
  clock = new Date(clock.getTime() + 3 * 3600_000); // un pendiente viejo ya no bloquea
  assert.equal((await checkout(reg.token)).status, 201);
  clock = saved;
});

test('el cron no vence una inscripción con un pago abierto en la pasarela', async () => {
  const saved = clock;
  const reg = await readyToPay('full');
  const [{ id }] = await sql`select r.id from registrations r join participants p on p.id = r.participant_id where p.doc_number = ${reg.doc}`;
  const [ev] = await sql`select draft_ttl_days from events`;
  clock = new Date(saved.getTime() + ev.draft_ttl_days * 86400_000 - 10 * 60_000);
  await checkout(reg.token);                                        // abre el pago 10 minutos antes de vencer
  clock = new Date(clock.getTime() + 15 * 60_000);                  // el borrador ya cumplió su plazo
  await call('POST', '/internal/cron', { headers: { authorization: 'Bearer internal-key' } });
  assert.equal((await sql`select status from registrations where id = ${id}`)[0].status, 'draft', 'no vence con el pago abierto');
  clock = new Date(clock.getTime() + 40 * 60_000);                  // el checkout expiró sin pago
  await call('POST', '/internal/cron', { headers: { authorization: 'Bearer internal-key' } });
  assert.equal((await sql`select status from registrations where id = ${id}`)[0].status, 'expired');
  clock = saved;
});

test('empezar de nuevo: reemplaza un borrador sin pagos, nunca uno con pagos', async () => {
  const a = await newRegistration();
  const body = { full_name: 'Ana Corregida', doc_type: 'CC', doc_number: a.doc, email: `nueva${a.doc}@ejemplo.com`, whatsapp: '3119876543', consent: true, ...BIRTH };
  assert.equal((await call('POST', '/registrations', { body })).json.error.code, 'REGISTRATION_EXISTS');
  const r = await call('POST', '/registrations', { body: { ...body, replace_draft: true } });
  assert.equal(r.status, 201);
  assert.equal(r.json.registration.participant.whatsapp, '+573119876543');
  assert.equal((await me(a.token)).json.status, 'cancelled', 'el borrador anterior queda cancelado');
  const pending = await sql`
    select count(*)::int as n from notifications_outbox o join registrations x on x.id = o.registration_id
    where x.status = 'cancelled' and o.status = 'pending' and x.participant_id = (select id from participants where doc_number = ${a.doc})`;
  assert.equal(pending[0].n, 0, 'sin recordatorios del borrador anterior');

  const paid = await readyToPay('split');
  await wompiEvent((await checkout(paid.token)).json.reference, 5500000);
  const steal = await call('POST', '/registrations', {
    body: { full_name: 'Otra Persona', doc_type: 'CC', doc_number: paid.doc, email: 'x@ejemplo.com', whatsapp: '3125550000', consent: true, replace_draft: true, ...BIRTH },
  });
  assert.equal(steal.json.error.code, 'REGISTRATION_NOT_REPLACEABLE');
  const [p] = await sql`select whatsapp_e164 from participants where doc_number = ${paid.doc}`;
  assert.equal(p.whatsapp_e164, '+57300' + paid.doc.slice(-7), 'los datos de quien pagó no cambian');
});

test('límite por número de WhatsApp: nadie puede llenar de mensajes un número ajeno', async () => {
  let last = 0;
  for (let i = 0; i < 6; i++) last = (await newRegistration({ whatsapp: '3150000001' })).status;
  assert.equal(last, 429);
});

test('panel: datos inválidos dan 422, nunca 500; límite no numérico en la cola', async () => {
  const H = { authorization: 'Bearer admin-key' };
  for (const extra of [{ per_document_limit: 'x' }, { per_document_limit: 0 }, { min_total_cents: -1 }, { applies_to: ['<x>'] },
    { value: 5_000_000_000 }, { valid_from: '2027-02-01', valid_until: '2027-01-01' }]) {
    const r = await call('POST', '/admin/promo-codes', { headers: H, body: { code: 'MAL1', type: 'fixed', value: 1000, ...extra } });
    assert.equal(r.status, 422, JSON.stringify(extra));
  }
  const q = await call('GET', '/internal/outbox/due?limit=abc', { headers: { authorization: 'Bearer internal-key' } });
  assert.equal(q.status, 200);
});

test('IP del cliente: el servidor propio usa la que le indica su entrada, no la del encabezado', async () => {
  const fixed = createApp({ sql, cfg, now: () => clock, fetchImpl, clientIp: () => '198.51.100.7' });
  for (let i = 0; i < 11; i++) {
    await fixed.request('/api/admin/summary', { headers: { authorization: 'Bearer mala', 'x-forwarded-for': `1.1.1.${i}` } });
  }
  const [row] = await sql`select count from rate_limits where key = 'adm:198.51.100.7:900'`;
  assert.equal(row.count, 11, 'todas cuentan para la misma IP aunque el encabezado cambie');
});

test('salud: avisa si la llave y la API de Wompi son de entornos distintos', async () => {
  const mixed = createApp({ sql, cfg: { ...cfg, wompi: { ...cfg.wompi, publicKey: 'pub_prod_x', apiBase: 'https://sandbox.wompi.co/v1' } } });
  const h = await (await mixed.request('/api/health')).json();
  assert.equal(h.gateway_env, 'production');
  assert.equal(h.gateway_mismatch, true);
  const ok = await (await app.request('/api/health')).json();
  assert.equal(ok.gateway_mismatch, false);
});

test('checkout: el teléfono solo se prellena para números de Colombia', async () => {
  const co = await readyToPay('full');
  const url = new URL((await checkout(co.token)).json.checkout_url);
  assert.equal(url.searchParams.get('customer-data:phone-number'), '300' + co.doc.slice(-7));
  const doc = String(++docSeq);
  const fr = await call('POST', '/registrations', { body: { full_name: 'Jean Dupont', doc_type: 'PP', doc_number: 'FR' + doc, email: `j${doc}@ejemplo.com`, whatsapp: '+33612345678', consent: true, ...BIRTH } });
  await call('PATCH', '/registrations/me', { token: fr.json.resume_token, body: { distance: '25K', category: 'Masculino' } });
  await call('PUT', '/registrations/me/plan', { token: fr.json.resume_token, body: { plan: 'full' } });
  const u2 = new URL((await checkout(fr.json.resume_token)).json.checkout_url);
  assert.equal(u2.searchParams.get('customer-data:phone-number'), null);
  assert.equal(u2.searchParams.get('customer-data:phone-number-prefix'), null);
});

// ---------- normas: Ley 2300 de 2023, Ley 1581 de 2012, Ley 1480 de 2011 ----------

test('festivos de Colombia: ley Emiliani, Semana Santa y Virgen de Chiquinquirá (Ley 2578 de 2026)', () => {
  assert.deepEqual([...colombianHolidays(2027)].sort(), [
    '2027-01-01', '2027-01-11', '2027-03-22', '2027-03-25', '2027-03-26', '2027-05-01', '2027-05-10',
    '2027-05-31', '2027-06-07', '2027-07-05', '2027-07-12', '2027-07-20', '2027-08-07', '2027-08-16',
    '2027-10-18', '2027-11-01', '2027-11-15', '2027-12-08', '2027-12-25',
  ]);
  const y2026 = colombianHolidays(2026);
  for (const d of ['2026-01-12', '2026-03-23', '2026-04-02', '2026-04-03', '2026-05-18', '2026-06-08', '2026-06-15',
    '2026-07-13', '2026-08-17', '2026-11-02', '2026-11-16']) assert.ok(y2026.has(d), d);
  assert.equal(y2026.size, 19);
});

test('franja de contacto: lunes a viernes y sábados con horario, nunca domingos ni festivos', () => {
  const at = (iso: string) => new Date(iso); // horas en UTC; Bogotá = UTC-5
  assert.equal(inContactWindow(at('2027-01-12T15:00:00Z')), true, 'martes 10:00');
  assert.equal(inContactWindow(at('2027-01-12T12:30:00Z')), false, 'martes 7:30');
  assert.equal(inContactWindow(at('2027-01-12T23:30:00Z')), false, 'martes 18:30');
  assert.equal(inContactWindow(at('2027-01-16T15:00:00Z')), true, 'sábado 10:00');
  assert.equal(inContactWindow(at('2027-01-16T19:30:00Z')), false, 'sábado 14:30');
  assert.equal(inContactWindow(at('2027-01-10T15:00:00Z')), false, 'domingo');
  assert.equal(inContactWindow(at('2027-01-11T15:00:00Z')), false, 'lunes festivo de Reyes');
  // Sábado por la tarde → el lunes es festivo → martes 8:00.
  assert.equal(nextContactSlot(at('2027-01-09T21:00:00Z')).toISOString(), '2027-01-12T13:00:00.000Z');
  // Un aviso para un domingo se adelanta al sábado.
  assert.equal(contactDayOnOrBefore(at('2027-01-17T20:00:00Z'), 9).toISOString(), '2027-01-16T14:00:00.000Z');
});

test('recordatorios del saldo: si el vencimiento cae en festivo, el aviso se adelanta y no se repite el día', () => {
  // Vence el lunes festivo 12 de julio de 2027 a las 23:59 de Bogotá.
  const due = new Date('2027-07-13T04:59:59Z');
  const plan = balanceSchedule(new Date('2027-06-01T15:00:00Z'), due);
  const days = plan.map((p) => bogotaDayKey(p.at));
  assert.equal(new Set(days).size, plan.length, 'uno por día');
  for (const p of plan) assert.ok(inContactWindow(p.at), p.key);
  const last = plan.filter((p) => p.daysLeft >= 0).at(-1)!;
  assert.equal(bogotaDayKey(last.at), '2027-07-10', 'el sábado anterior, no el festivo');
  assert.equal(last.daysLeft, 2);
  assert.equal(bogotaDayKey(plan.find((p) => p.key === 'overdue')!.at), '2027-07-14');
});

test('cola de mensajes: en domingo solo salen confirmaciones y códigos; en franja, un recordatorio por número al día', async () => {
  const saved = clock;
  const key = { headers: { authorization: 'Bearer internal-key' } };
  try {
    const to = '+573001112233';
    await sql`update notifications_outbox set status = 'cancelled' where status = 'pending'`;
    await sql`insert into notifications_outbox (to_e164, template, body, scheduled_at, dedupe_key) values
      (${to}, 'otp', 'Tu código es 123456', '2027-01-01', 'ley2300-otp'),
      (${to}, 'draft_reminder', 'Recordatorio 1', '2027-01-01', 'ley2300-r1'),
      (${to}, 'draft_reminder', 'Recordatorio 2', '2027-01-02', 'ley2300-r2')`;
    clock = new Date('2027-01-17T15:00:00Z'); // domingo
    const sunday = (await call('GET', '/internal/outbox/due?limit=50', key)).json.messages;
    assert.deepEqual(sunday.map((m: any) => m.template), ['otp']);
    const ack = (m: any) => call('POST', `/internal/outbox/${m.id}/ack`, { body: { ok: true }, ...key });
    await ack(sunday[0]);
    clock = new Date('2027-01-18T15:00:00Z'); // lunes hábil, 10:00
    const monday = (await call('GET', '/internal/outbox/due?limit=50', key)).json.messages;
    assert.deepEqual(monday.map((m: any) => m.text), ['Recordatorio 1']);
    await ack(monday[0]);
    const again = (await call('GET', '/internal/outbox/due?limit=50', key)).json.messages;
    assert.equal(again.length, 0, 'el segundo espera al día siguiente');
    clock = new Date('2027-01-19T15:00:00Z');
    const tuesday = (await call('GET', '/internal/outbox/due?limit=50', key)).json.messages;
    assert.deepEqual(tuesday.map((m: any) => m.text), ['Recordatorio 2']);
  } finally {
    clock = saved;
  }
});

test('mayores de edad: la tarjeta de identidad no se admite', async () => {
  const r = await newRegistration({ doc_type: 'TI' });
  assert.equal(r.status, 422);
  assert.equal(r.json.error.code, 'ADULTS_ONLY');
});

test('autorización de datos: se guarda fecha y versión de la política', async () => {
  const r = await newRegistration();
  const [p] = await sql`select consent_at, consent_version from participants where doc_number = ${r.doc}`;
  assert.ok(p.consent_at);
  assert.equal(p.consent_version, POLICY_VERSION);
});

test('términos y condiciones: se aceptan antes del primer pago y quedan registrados', async () => {
  const reg = await readyToPay('split');
  const no = await checkout(reg.token, {});
  assert.equal(no.status, 422);
  assert.equal(no.json.error.code, 'TERMS_REQUIRED');
  assert.equal((await me(reg.token)).json.terms_accepted, false);
  const ok = await checkout(reg.token);
  assert.equal(ok.status, 201);
  const v = (await me(reg.token)).json;
  assert.equal(v.terms_accepted, true);
  const [row] = await sql`select terms_accepted_at, terms_version from registrations where id = ${v.id}`;
  assert.equal(row.terms_version, TERMS_VERSION);
  // Pagada la reserva, el saldo no vuelve a pedir la aceptación.
  await wompiEvent(ok.json.reference, 5500000);
  assert.equal((await checkout(reg.token, {})).status, 201);
});

test('EPS: dato sensible, opcional y solo con autorización expresa', async () => {
  const reg = await newRegistration();
  const no = await call('PATCH', '/registrations/me', { token: reg.token, body: { form_data: { eps: 'Sura' } } });
  assert.equal(no.status, 422);
  assert.equal(no.json.error.code, 'SENSITIVE_CONSENT_REQUIRED');
  const empty = await call('PATCH', '/registrations/me', { token: reg.token, body: { form_data: { emergency_name: 'Luz Pérez', eps: '' } } });
  assert.equal(empty.status, 200, 'sin EPS no hace falta la autorización');
  const ok = await call('PATCH', '/registrations/me', { token: reg.token, body: { form_data: { eps: 'Sura' }, sensitive_consent: true } });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.sensitive_consent, true);
  assert.equal(ok.json.form_data.eps, 'Sura');
  const later = await call('PATCH', '/registrations/me', { token: reg.token, body: { form_data: { eps: 'Compensar' } } });
  assert.equal(later.status, 200, 'la autorización ya consta');
});

test('minimización: la EPS y el contacto de emergencia se borran 30 días después de la carrera', async () => {
  const reg = await newRegistration();
  await call('PATCH', '/registrations/me', { token: reg.token, body: { form_data: { eps: 'Sura', emergency_name: 'Luz Pérez', emergency_phone: '3001234567', talla: 'M' }, sensitive_consent: true } });
  const [ev] = await sql`select event_date from events where id = 'xr2027'`;
  const saved = clock;
  const key = { headers: { authorization: 'Bearer internal-key' } };
  try {
    clock = new Date(new Date(ev.event_date).getTime() + 10 * 86_400_000);
    assert.equal((await call('POST', '/internal/cron', key)).json.race_data_purged, 0, 'aún dentro del plazo');
    clock = new Date(new Date(ev.event_date).getTime() + 31 * 86_400_000);
    assert.ok((await call('POST', '/internal/cron', key)).json.race_data_purged >= 1);
  } finally {
    clock = saved;
  }
  const v = (await me(reg.token)).json;
  assert.deepEqual(v.form_data, { talla: 'M' });
});

test('contacto de emergencia: el teléfono debe ser un número', async () => {
  const reg = await newRegistration();
  const r = await call('PATCH', '/registrations/me', { token: reg.token, body: { form_data: { emergency_phone: '1 OR 1=1' } } });
  assert.equal(r.status, 422);
});

// ---------- modo prueba, trazabilidad, pagos registrados a mano y jersey ----------

const TEST_KEY = { 'x-test-key': 'test-mode-key-0123456789abcdef' };
const ADMIN = { authorization: 'Bearer admin-key' };
async function closed<T>(fn: () => Promise<T>): Promise<T> {
  await sql`update events set registration_open = false`;
  try { return await fn(); } finally { await sql`update events set registration_open = true`; }
}
async function testRegistration(extra: any = {}) {
  const doc = String(++docSeq);
  const r = await call('POST', '/registrations', {
    headers: TEST_KEY,
    body: { full_name: 'Prueba Panel', doc_type: 'CC', doc_number: doc, email: `p${doc}@ejemplo.com`, whatsapp: '301' + doc.slice(-7), consent: true, ...BIRTH, ...extra },
  });
  return { ...r, doc, token: r.json?.resume_token as string };
}

test('precio: con inscripciones cerradas el evento no publica el valor', async () => {
  await closed(async () => {
    const pub = await call('GET', '/event');
    assert.equal(pub.json.base_cents, null);
    assert.equal(pub.json.reserve_cents, null);
    assert.equal(pub.json.test_mode, false);
    const tst = await call('GET', '/event', { headers: TEST_KEY });
    assert.equal(tst.json.base_cents, 11000000);
    assert.equal(tst.json.test_mode, true);
    const bad = await call('GET', '/event', { headers: { 'x-test-key': 'otra-llave-cualquiera-de-24-caracteres' } });
    assert.equal(bad.status, 401);
  });
  assert.equal((await call('GET', '/event')).json.base_cents, 11000000, 'abiertas: se publica');
});

test('modo prueba: inscribe con inscripciones cerradas, paga simulado y queda fuera de los totales reales', async () => {
  await closed(async () => {
    assert.equal((await newRegistration()).status, 409, 'sin llave sigue cerrado');
    const reg = await testRegistration();
    assert.equal(reg.status, 201, JSON.stringify(reg.json));
    assert.equal(reg.json.registration.is_test, true);
    await call('PATCH', '/registrations/me', { token: reg.token, body: { distance: '25K', category: 'Femenino' } });
    await call('PUT', '/registrations/me/plan', { token: reg.token, body: { plan: 'split' } });
    const noKey = await call('POST', '/registrations/me/checkout', { token: reg.token, body: { accept_terms: true } });
    assert.equal(noKey.status, 403);
    const co = await call('POST', '/registrations/me/checkout', { token: reg.token, body: { accept_terms: true }, headers: TEST_KEY });
    assert.equal(co.status, 201, JSON.stringify(co.json));
    assert.equal(co.json.simulated, true);
    assert.equal(co.json.checkout_url, null);
    const sim = await call('POST', '/registrations/me/simulate', { token: reg.token, body: { reference: co.json.reference, status: 'APPROVED' }, headers: TEST_KEY });
    assert.equal(sim.status, 200, JSON.stringify(sim.json));
    assert.equal(sim.json.result, 'reserved');
    // Una inscripción real nunca acepta pagos simulados.
    const real = await sql`select short_id from registrations where not is_test limit 1`;
    assert.ok(real.length);
    const list = await call('GET', '/admin/registrations?test=1', { headers: ADMIN });
    assert.ok(list.json.registrations.some((r: any) => r.doc_number === reg.doc && r.status === 'reserved'));
    const realList = await call('GET', '/admin/registrations', { headers: ADMIN });
    assert.ok(!realList.json.registrations.some((r: any) => r.doc_number === reg.doc), 'no aparece entre las reales');
    const sumTest = await call('GET', '/admin/summary?test=1', { headers: ADMIN });
    assert.ok(sumTest.json.collected_cents >= 5500000);
    const ledgerReal = await call('GET', '/admin/ledger', { headers: ADMIN });
    assert.ok(!ledgerReal.json.payments.some((p: any) => p.doc_number === reg.doc));
  });
});

test('modo prueba: no toca documentos con una inscripción real', async () => {
  const realReg = await newRegistration();
  const r = await call('POST', '/registrations', {
    headers: TEST_KEY,
    body: { full_name: 'Ana Prueba', doc_type: 'CC', doc_number: realReg.doc, email: 'otra@ejemplo.com', whatsapp: '3019990000', consent: true, replace_draft: true, ...BIRTH },
  });
  assert.equal(r.status, 409);
  assert.equal(r.json.error.code, 'TEST_DOC_IN_USE');
  const sim = await call('POST', '/registrations/me/simulate', { token: realReg.token, body: { reference: 'X', status: 'APPROVED' }, headers: TEST_KEY });
  assert.equal(sim.status, 403);
});

test('trazabilidad: el detalle muestra autorizaciones, pagos, mensajes sin llaves y la bitácora', async () => {
  const reg = await readyToPay('full');
  const co = await checkout(reg.token);
  await wompiEvent(co.json.reference, 11000000);
  const { short_id } = (await me(reg.token)).json;
  const d = await call('GET', `/admin/registrations/${short_id}`, { headers: ADMIN });
  assert.equal(d.status, 200, JSON.stringify(d.json));
  assert.equal(d.json.registration.status, 'paid');
  assert.ok(d.json.participant.consent_at && d.json.participant.consent_version === POLICY_VERSION);
  assert.equal(d.json.registration.terms_version, TERMS_VERSION);
  assert.deepEqual(d.json.payments.map((p: any) => p.status), ['APPROVED']);
  const actions = d.json.history.map((h: any) => h.action);
  for (const a of ['registration_created', 'terms_accepted', 'registration_paid']) assert.ok(actions.includes(a), a);
  assert.ok(d.json.messages.some((m: any) => m.template === 'paid_full'));
  assert.ok(d.json.messages.every((m: any) => !/#t=rt_/.test(m.body)), 'sin llaves de acceso en el panel');
  assert.equal((await call('GET', '/admin/registrations/NOEXISTE', { headers: ADMIN })).status, 404);
  assert.equal((await call('GET', `/admin/registrations/${short_id}`)).status, 401);
});

test('pago registrado a mano (QR o transferencia): valor exacto, comprobante único y mismo flujo que la pasarela', async () => {
  const reg = await readyToPay('split');
  await checkout(reg.token); // acepta los términos
  const { short_id } = (await me(reg.token)).json;
  const url = `/admin/registrations/${short_id}/payments`;
  const wrong = await call('POST', url, { headers: ADMIN, body: { method: 'QR', receipt: 'BRB-0001', amount_cents: 100 } });
  assert.equal(wrong.status, 422);
  assert.match(wrong.json.error.message, /exactamente \$55\.000/);
  const ok = await call('POST', url, { headers: ADMIN, body: { method: 'QR', receipt: 'BRB-0001', amount_cents: 5500000, note: 'Nequi 9:41' } });
  assert.equal(ok.status, 201, JSON.stringify(ok.json));
  assert.equal(ok.json.result, 'reserved');
  assert.match(ok.json.reference, /-C1-M\d$/);
  const again = await call('POST', url, { headers: ADMIN, body: { method: 'QR', receipt: 'brb-0001', amount_cents: 5500000 } });
  assert.equal(again.status, 409);
  assert.equal(again.json.error.code, 'RECEIPT_USED');
  const second = await call('POST', url, { headers: ADMIN, body: { method: 'TRANSFERENCIA', receipt: 'TRF-77', amount_cents: 5500000 } });
  assert.equal(second.json.result, 'paid');
  const ledger = await call('GET', '/admin/ledger', { headers: ADMIN });
  const mine = ledger.json.payments.filter((p: any) => p.short_id === short_id);
  assert.deepEqual(mine.map((p: any) => p.method_type).sort(), ['QR', 'TRANSFERENCIA']);
  assert.equal((await call('GET', '/admin/control', { headers: ADMIN })).json.mismatches.filter((m: any) => m.short_id === short_id).length, 0);
  const d = await call('GET', `/admin/registrations/${short_id}`, { headers: ADMIN });
  assert.equal(d.json.history.filter((h: any) => h.action === 'manual_payment').length, 2);
  assert.equal((await call('POST', url, { headers: ADMIN, body: { method: 'QR', receipt: 'X-1', amount_cents: 5500000 } })).status, 409, 'ya pagada');
});

test('códigos personales desde una lista de documentos: uno por documento, sin duplicar al recargar', async () => {
  const body = { docs: ['1.012.345.678', '52 111 222', 'PA12345', '1012345678'], type: 'percent', value: 15, batch: 'CLUB-1', prefix: 'CL' };
  const r = await call('POST', '/admin/promo-codes/personal', { headers: ADMIN, body });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  assert.equal(r.json.count, 3, 'puntos y espacios se limpian; el repetido cuenta una vez');
  assert.ok(r.json.codes.every((c: any) => /^CL-[A-Z0-9]{6}$/.test(c.code)));
  const again = await call('POST', '/admin/promo-codes/personal', { headers: ADMIN, body });
  assert.equal(again.json.count, 0);
  assert.equal(again.json.skipped.length, 3);
  const bad = await call('POST', '/admin/promo-codes/personal', { headers: ADMIN, body: { ...body, docs: ['12'] } });
  assert.equal(bad.status, 422);
  const codes = (await call('GET', '/admin/promo-codes?batch=CLUB-1', { headers: ADMIN })).json.codes;
  assert.equal(codes.length, 3);
  assert.ok(codes.every((c: any) => c.max_redemptions === 1 && c.allowed_doc_number));
});

test('borrar datos de prueba: elimina solo las pruebas y devuelve los usos de los códigos', async () => {
  await call('POST', '/admin/promo-codes', { headers: ADMIN, body: { code: 'PRUEBA50', type: 'percent', value: 50 } });
  const t = await testRegistration();
  await call('PATCH', '/registrations/me', { token: t.token, body: { distance: '40K', category: 'Open Masculino (18-29)', promo_code: 'PRUEBA50' } });
  await call('PUT', '/registrations/me/plan', { token: t.token, body: { plan: 'full' } });
  const co = await call('POST', '/registrations/me/checkout', { token: t.token, body: { accept_terms: true }, headers: TEST_KEY });
  await call('POST', '/registrations/me/simulate', { token: t.token, body: { reference: co.json.reference, status: 'APPROVED' }, headers: TEST_KEY });
  assert.equal((await sql`select redeemed_count from promo_codes where code = 'PRUEBA50'`)[0].redeemed_count, 1);
  const realCount = (await sql`select count(*)::int as n from registrations where not is_test`)[0].n;
  const del = await call('DELETE', '/admin/test-data', { headers: ADMIN });
  assert.equal(del.status, 200, JSON.stringify(del.json));
  assert.ok(del.json.registrations >= 1);
  assert.equal((await sql`select count(*)::int as n from registrations where is_test`)[0].n, 0);
  assert.equal((await sql`select count(*)::int as n from registrations where not is_test`)[0].n, realCount, 'las reales no se tocan');
  assert.equal((await sql`select redeemed_count from promo_codes where code = 'PRUEBA50'`)[0].redeemed_count, 0);
  assert.equal((await sql`select count(*)::int as n from participants where doc_number = ${t.doc}`)[0].n, 0);
  assert.equal((await call('DELETE', '/admin/test-data')).status, 401);
});

test('recordatorios con cierre de jersey: dos etapas, uno por día y nunca un aviso sin jersey antes del cierre', () => {
  const now = new Date('2027-02-01T15:00:00Z');
  const jersey = new Date('2027-03-15T04:59:59Z'); // domingo 14 de marzo, 23:59
  const due = new Date('2027-04-04T04:59:59Z');    // sábado 3 de abril, 23:59
  const plan = balanceSchedule(now, due, jersey);
  const keys = plan.map((p) => p.key);
  for (const k of ['j7', 'j3', 'jclosed', 'd3', 'd1', 'd0', 'overdue']) assert.ok(keys.includes(k), k);
  // El cierre cae en domingo: el último aviso del jersey sale el sábado y dice «mañana».
  const lastJersey = plan.filter((p) => p.kind === 'jersey').at(-1)!;
  assert.equal(bogotaDayKey(lastJersey.at), '2027-03-13');
  assert.equal(lastJersey.daysLeft, 1);
  assert.equal(new Set(plan.map((p) => bogotaDayKey(p.at))).size, plan.length);
  for (const p of plan) {
    assert.ok(inContactWindow(p.at), p.key);
    if (p.kind === 'jersey') assert.ok(p.at <= jersey, p.key);
    if (p.kind === 'final' || p.kind === 'jersey_closed') assert.ok(p.at > jersey, p.key);
  }
  // Reserva hecha después del cierre: sin etapa de jersey.
  const late = balanceSchedule(new Date('2027-03-20T15:00:00Z'), due, jersey);
  assert.ok(late.every((p) => !p.key.startsWith('j')));
  assert.ok(late.filter((p) => p.kind !== 'overdue').every((p) => p.kind === 'final'));
});

test('jersey: incluido si el pago se completa antes del cierre; después, cupo sin jersey', async () => {
  const saved = clock;
  try {
    clock = new Date('2027-01-12T15:00:00Z');
    await sql`update events set jersey_deadline_at = '2027-03-15T04:59:59Z'`;
    const early = await readyToPay('full');
    const co1 = await checkout(early.token);
    await wompiEvent(co1.json.reference, 11000000);
    const e = (await me(early.token)).json;
    assert.equal(e.jersey_included, true);

    const split = await readyToPay('split');
    const co2 = await checkout(split.token);
    await wompiEvent(co2.json.reference, 5500000);
    const s1 = (await me(split.token)).json;
    const msgs = await sql`select template, body from notifications_outbox where registration_id = ${s1.id}`;
    assert.ok(msgs.some((m: any) => m.template === 'reserved' && /Para recibir tu jersey/.test(m.body)));
    assert.ok(msgs.some((m: any) => m.template === 'balance_jersey_closed'));
    clock = new Date('2027-03-20T15:00:00Z'); // después del cierre del jersey, antes del vencimiento
    const co3 = await checkout(split.token, { installment: 2 });
    assert.equal(co3.status, 201, JSON.stringify(co3.json));
    await wompiEvent(co3.json.reference, 5500000);
    const s2 = (await me(split.token)).json;
    assert.equal(s2.status, 'paid');
    assert.equal(s2.jersey_included, false);
    const [paid] = await sql`select body from notifications_outbox where registration_id = ${s1.id} and template = 'paid_full'`;
    assert.match(paid.body, /no incluye jersey/);
    const sum = await call('GET', '/admin/summary', { headers: ADMIN });
    assert.ok(sum.json.jersey_included >= 1 && sum.json.jersey_excluded >= 1);
  } finally {
    clock = saved;
    await sql`update events set jersey_deadline_at = null`;
  }
});

test('talla del jersey: solo de la lista y sin cambios después del cierre del pedido', async () => {
  const reg = await readyToPay('full');
  const bad = await call('PATCH', '/registrations/me', { token: reg.token, body: { form_data: { talla: 'XXXXL' } } });
  assert.equal(bad.status, 422);
  const ok = await call('PATCH', '/registrations/me', { token: reg.token, body: { form_data: { talla: 'm' } } });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  assert.equal(ok.json.form_data.talla, 'M');
  assert.deepEqual(ok.json.event.jersey_sizes, ['XS', 'S', 'M', 'L', 'XL', 'XXL', '3XL']);
  try {
    await sql`update events set jersey_deadline_at = ${new Date(clock.getTime() - 3600_000)}`;
    const late = await call('PATCH', '/registrations/me', { token: reg.token, body: { form_data: { talla: 'L' } } });
    assert.equal(late.status, 409);
    assert.equal(late.json.error.code, 'JERSEY_CLOSED');
    const same = await call('PATCH', '/registrations/me', { token: reg.token, body: { form_data: { talla: 'M', emergency_name: 'Luis Pérez' } } });
    assert.equal(same.status, 200, 'la misma talla no es un cambio');
  } finally {
    await sql`update events set jersey_deadline_at = null`;
  }
  const list = await call('GET', '/admin/registrations', { headers: ADMIN });
  assert.equal(list.json.registrations.find((r: any) => r.doc_number === reg.doc).talla, 'M');
});

// ---------- categoría por rama y edad ----------

test('categoría automática: rama y edad que cumple en el año del evento; la enviada se ignora', async () => {
  const cases: [string, string, string, string][] = [
    ['2008-12-31', 'M', '40K', 'Open Masculino (18-29)'],     // 18 años hoy, 19 en 2027
    ['1998-01-01', 'M', '40K', 'Open Masculino (18-29)'],     // 29 en 2027
    ['1997-12-31', 'M', '40K', 'Master A Masculino (30-39)'], // 29 el día de la carrera, pero cumple 30 en 2027
    ['1987-06-15', 'M', '40K', 'Master B Masculino (40-49)'],
    ['1977-12-31', 'M', '40K', 'Master C Masculino (50+)'],
    ['1950-02-02', 'M', '40K', 'Master C Masculino (50+)'],
    ['1998-03-03', 'F', '40K', 'Open Femenino (18-29)'],
    ['1997-03-03', 'F', '40K', 'Master A Femenino (30+)'],
    ['1955-03-03', 'F', '40K', 'Master A Femenino (30+)'],
    ['1990-03-03', 'F', '25K', 'Femenino'],
    ['1990-03-03', 'M', '25K', 'Masculino'],
  ];
  for (const [birth_date, sex, distance, expected] of cases) {
    const reg = await newRegistration({ birth_date, sex });
    assert.equal(reg.status, 201, JSON.stringify(reg.json));
    const r = await call('PATCH', '/registrations/me', { token: reg.token, body: { distance, category: 'Open Femenino (18-29)' } });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.category, expected, `${birth_date} ${sex} ${distance}`);
    assert.equal(r.json.category_age, 2027 - Number(birth_date.slice(0, 4)));
    assert.deepEqual([r.json.participant.birth_date, r.json.participant.sex], [birth_date, sex]);
  }
  // Sin distancia no hay categoría; al quitar la distancia se borra.
  const reg = await newRegistration();
  assert.equal(reg.json.registration.category, null);
  await call('PATCH', '/registrations/me', { token: reg.token, body: { distance: '40K' } });
  assert.equal((await call('PATCH', '/registrations/me', { token: reg.token, body: { distance: null } })).json.category, null);
});

test('fecha de nacimiento y rama: obligatorias, fecha real y mayoría de edad cumplida', async () => {
  // Fecha de la prueba: 10 de enero de 2027 en Bogotá.
  for (const [over, code] of [
    [{ birth_date: undefined }, 'BIRTH_DATE_INVALID'],
    [{ birth_date: '2001-02-30' }, 'BIRTH_DATE_INVALID'],
    [{ birth_date: '10/05/2000' }, 'BIRTH_DATE_INVALID'],
    [{ birth_date: '1919-12-31' }, 'BIRTH_DATE_INVALID'],
    [{ birth_date: '2009-01-11' }, 'ADULTS_ONLY'], // cumple 18 mañana
    [{ birth_date: '2030-01-01' }, 'ADULTS_ONLY'],
    [{ sex: 'X' }, 'VALIDATION_ERROR'],
    [{ sex: undefined }, 'VALIDATION_ERROR'],
  ] as [any, string][]) {
    const r = await newRegistration(over);
    assert.equal(r.status, 422, JSON.stringify(over));
    assert.equal(r.json.error.code, code, JSON.stringify(over));
  }
  const today = await newRegistration({ birth_date: '2009-01-10', sex: 'f' });
  assert.equal(today.status, 201, 'cumple 18 hoy');
  assert.equal(today.json.registration.participant.sex, 'F');
  const [log] = await sql`select detail from audit_log where registration_id = ${today.json.registration_id} and action = 'registration_created'`;
  assert.deepEqual([log.detail.birth_date, log.detail.sex], ['2009-01-10', 'F'], 'lo declarado queda en la bitácora');
});

test('corregir fecha o rama: la persona en borrador; con pagos, solo la organización y con motivo', async () => {
  const reg = await newRegistration({ birth_date: '1985-07-01', sex: 'M' });
  const set = (body: any) => call('PATCH', '/registrations/me', { token: reg.token, body });
  assert.equal((await set({ distance: '40K' })).json.category, 'Master B Masculino (40-49)');
  assert.equal((await set({ birth_date: '1995-07-01' })).json.category, 'Master A Masculino (30-39)');
  assert.equal((await set({ sex: 'F' })).json.category, 'Master A Femenino (30+)');
  assert.equal((await set({ birth_date: '2015-01-01' })).json.error.code, 'ADULTS_ONLY');
  assert.equal((await set({ birth_date: '1995-07-01', sex: 'F' })).json.category, 'Master A Femenino (30+)', 'sin cambios no se registra');
  const [changes] = await sql`select count(*)::int as n from audit_log where registration_id = ${reg.json.registration_id} and action = 'birth_data_changed'`;
  assert.equal(changes.n, 2);

  await call('PUT', '/registrations/me/plan', { token: reg.token, body: { plan: 'full' } });
  await wompiEvent((await checkout(reg.token)).json.reference, 11000000);
  assert.equal((await set({ birth_date: '1985-07-01' })).json.error.code, 'REGISTRATION_LOCKED');

  const ref = (await me(reg.token)).json.short_id;
  const url = `/admin/registrations/${ref}/category`;
  assert.equal((await call('POST', url, { body: { birth_date: '1985-07-01', sex: 'M', note: 'x' } })).status, 401);
  assert.equal((await call('POST', url, { body: { birth_date: '1985-07-01', sex: 'M' }, ...adminH })).status, 422, 'sin motivo');
  assert.equal((await call('POST', url, { body: { birth_date: '1985-07-01', sex: 'M', distance: 'constructor', note: 'x' }, ...adminH })).status, 422);
  const fix = await call('POST', url, { body: { birth_date: '1985-07-01', sex: 'M', note: 'Correo del 2 de febrero' }, ...adminH });
  assert.equal(fix.status, 200, JSON.stringify(fix.json));
  assert.equal(fix.json.category, 'Master B Masculino (40-49)');
  assert.equal((await call('POST', url, { body: { birth_date: '1985-07-01', sex: 'M', note: 'otra vez' }, ...adminH })).status, 422, 'sin cambios');
  const d = await call('GET', `/admin/registrations/${ref}`, adminH);
  assert.equal(d.json.registration.category, 'Master B Masculino (40-49)');
  assert.equal(d.json.registration.category_age, 42);
  assert.deepEqual([d.json.participant.birth_date, d.json.participant.sex], ['1985-07-01', 'M']);
  assert.ok(d.json.distances.some((x: any) => x.key === '25K'));
  const h = d.json.history.find((x: any) => x.action === 'category_corrected');
  assert.equal(h.detail.note, 'Correo del 2 de febrero');
  assert.equal(h.detail.before.category, 'Master A Femenino (30+)');
  const list = await call('GET', '/admin/registrations', adminH);
  const row = list.json.registrations.find((x: any) => x.short_id === ref);
  assert.deepEqual([row.birth_date, row.sex, row.category_age], ['1985-07-01', 'M', 42]);
});

test('códigos: desactivar, activar y cambiar el vencimiento uno por uno', async () => {
  assert.equal((await call('POST', '/admin/promo-codes', { body: { code: 'CAMBIA-1', type: 'percent', value: 10, max_redemptions: 1 }, ...adminH })).status, 201);
  const reg = await newRegistration();
  const set = (body: any) => call('PATCH', '/registrations/me', { token: reg.token, body });
  await set({ distance: '40K' });
  const code = (body: any, h: any = adminH) => call('PATCH', '/admin/promo-codes/cambia-1', { body, ...h });

  assert.equal((await code({ active: false }, {})).status, 401);
  assert.equal((await code({ active: false })).json.active, false);
  assert.equal((await set({ promo_code: 'CAMBIA-1' })).json.error.code, 'PROMO_INVALID');
  assert.equal((await code({ active: true })).json.active, true);
  assert.equal((await set({ promo_code: 'CAMBIA-1' })).json.discount_cents, 1100000);

  // Vence después de aplicarlo: el pago lo vuelve a validar.
  assert.equal((await code({ valid_until: '2027-01-09T23:59:59-05:00' })).status, 200);
  await call('PUT', '/registrations/me/plan', { token: reg.token, body: { plan: 'full' } });
  const expired = await checkout(reg.token);
  assert.deepEqual([expired.status, expired.json.error.code], [409, 'PROMO_EXPIRED']);
  assert.equal((await code({ valid_until: null })).json.valid_until, null);
  assert.equal((await checkout(reg.token)).status, 201, 'sin vencimiento vuelve a servir');

  assert.equal((await code({})).status, 422);
  assert.equal((await code({ active: 'no' })).status, 422);
  assert.equal((await code({ valid_until: 'mañana' })).status, 422);
  assert.equal((await call('PATCH', '/admin/promo-codes/NO-EXISTE', { body: { active: false }, ...adminH })).status, 404);
  const [logs] = await sql`select count(*)::int as n from audit_log where action = 'promo_code_changed' and detail->>'code' = 'CAMBIA-1'`;
  assert.equal(logs.n, 4);
});

test('reglas de categoría: el catálogo cubre cada rama y edad sin cruces; fechas', async () => {
  const [ev] = await sql`select catalog from events where id = 'xr2027'`;
  for (const [key, entry] of Object.entries<any>(ev.catalog)) {
    for (const sex of ['F', 'M'] as const) {
      for (let age = 18; age <= 100; age++) {
        const fits = entry.categories.filter((c: string) => {
          const p = parseCategory(c);
          return (p.sex === null || p.sex === sex) && age >= p.min && age <= p.max;
        });
        assert.equal(fits.length, 1, `${key} ${sex} ${age}: ${fits.join(' | ')}`);
        assert.equal(categoryFor(entry.categories, sex, age), fits[0]);
      }
    }
  }
  assert.deepEqual(parseCategory('Master C Masculino (50+)'), { sex: 'M', min: 50, max: Infinity });
  assert.deepEqual(parseCategory('Élite mujeres 18 a 34'), { sex: 'F', min: 18, max: 34 });
  assert.deepEqual(parseCategory('Mixta'), { sex: null, min: 0, max: Infinity });
  assert.equal(parseBirthDate('2024-02-29'), '2024-02-29');
  assert.equal(parseBirthDate('2023-02-29'), null);
  assert.equal(parseBirthDate(' 2000-1-5'), null);
  assert.equal(isoDay(new Date('1985-07-01')), '1985-07-01');
  assert.equal(bogotaDay(new Date('2027-01-11T04:30:00Z')), '2027-01-10');
  assert.equal(ageOn('2009-01-11', '2027-01-10'), 17);
  assert.equal(ageOn('2009-01-10', '2027-01-10'), 18);
});

// ---------- cesión del cupo ----------

test('cesión del cupo: nuevo titular con su categoría, accesos anulados, mensajes y saldo para el nuevo', async () => {
  const reg = await newRegistration({ birth_date: '1980-02-02', sex: 'M' });
  const set = (body: any) => call('PATCH', '/registrations/me', { token: reg.token, body });
  await set({ distance: '40K', form_data: { talla: 'L', emergency_name: 'Ana Pérez', emergency_phone: '3001112233' } });
  await set({ form_data: { eps: 'Sura' }, sensitive_consent: true });
  await call('PUT', '/registrations/me/plan', { token: reg.token, body: { plan: 'split' } });
  const reserve = (await me(reg.token)).json.installments[0].amount_cents;
  await wompiEvent((await checkout(reg.token)).json.reference, reserve);
  const before = (await me(reg.token)).json;
  assert.equal(before.status, 'reserved');
  const ref = before.short_id;
  const url = `/admin/registrations/${ref}/transfer`;
  const doc = String(++docSeq);
  const nb = {
    full_name: 'Laura Cedida', doc_type: 'CC', doc_number: doc, email: `laura${doc}@ejemplo.com`, whatsapp: '3201234567',
    birth_date: '1999-03-03', sex: 'F', note: 'Correo del 5 de marzo: lesión con incapacidad', authorization: true,
  };

  assert.equal((await call('POST', url, { body: nb })).status, 401);
  assert.equal((await call('POST', url, { body: { ...nb, authorization: false }, ...adminH })).status, 422);
  assert.equal((await call('POST', url, { body: { ...nb, note: '' }, ...adminH })).status, 422);
  assert.equal((await call('POST', url, { body: { ...nb, birth_date: '2015-01-01' }, ...adminH })).json.error.code, 'ADULTS_ONLY');
  const self = await call('POST', url, { body: { ...nb, doc_number: before.participant.doc_number }, ...adminH });
  assert.equal(self.status, 422, 'el mismo titular');
  const other = await newRegistration();
  const busyDoc = await call('POST', url, { body: { ...nb, doc_number: (await me(other.token)).json.participant.doc_number }, ...adminH });
  assert.deepEqual([busyDoc.status, busyDoc.json.error.code], [409, 'REGISTRATION_EXISTS']);
  const draft = await call('POST', `/admin/registrations/${(await me(other.token)).json.short_id}/transfer`, { body: nb, ...adminH });
  assert.deepEqual([draft.status, draft.json.error.code], [409, 'TRANSFER_NOT_ALLOWED']);

  const out = await call('POST', url, { body: nb, ...adminH });
  assert.equal(out.status, 200, JSON.stringify(out.json));
  assert.deepEqual([out.json.full_name, out.json.category], ['Laura Cedida', 'Open Femenino (18-29)']);

  // El titular anterior pierde el acceso; sus datos personales no pasan al nuevo.
  assert.equal((await me(reg.token)).status, 401);
  const [row] = await sql`
    select r.form_data, r.sensitive_consent_at, r.terms_version, p.doc_number, p.birth_date
    from registrations r join participants p on p.id = r.participant_id where r.short_id = ${ref}`;
  assert.deepEqual(row.form_data, { talla: 'L' });
  assert.equal(row.sensitive_consent_at, null);
  assert.equal(row.doc_number, doc);

  // Mensajes: aviso a los dos y recordatorios del saldo ahora para el nuevo número.
  const msgs = await sql`
    select template, to_e164, status, body from notifications_outbox where registration_id = ${before.id} order by created_at, id`;
  const oldWa = before.participant.whatsapp;
  assert.ok(msgs.some((m: any) => m.template === 'transfer_done' && m.to_e164 === oldWa));
  const received = msgs.find((m: any) => m.template === 'transfer_received');
  assert.equal(received.to_e164, '+573201234567');
  assert.match(received.body, /Open Femenino \(18-29\)/);
  assert.match(received.body, /Saldo pendiente/);
  assert.ok(msgs.filter((m: any) => m.template.startsWith('balance_') && m.to_e164 === oldWa).every((m: any) => m.status === 'cancelled'));
  assert.ok(msgs.some((m: any) => m.template.startsWith('balance_') && m.to_e164 === '+573201234567' && m.status === 'pending'));

  // El nuevo titular entra con su enlace y puede pagar el saldo.
  const token = /#t=(rt_[\w-]+)/.exec(received.body)![1];
  const mine = await me(token);
  assert.equal(mine.status, 200);
  assert.deepEqual([mine.json.participant.full_name, mine.json.category, mine.json.status], ['Laura Cedida', 'Open Femenino (18-29)', 'reserved']);
  assert.equal((await checkout(token)).status, 201);

  const [log] = await sql`select detail from audit_log where registration_id = ${before.id} and action = 'registration_transferred'`;
  assert.equal(log.detail.before.doc_number, before.participant.doc_number);
  assert.equal(log.detail.after.doc_number, doc);
  assert.equal(log.detail.authorization, 'correo');
  // El titular anterior queda libre para inscribirse de nuevo si quiere.
  const again = await call('POST', '/registrations', { body: {
    full_name: before.participant.full_name, doc_type: 'CC', doc_number: before.participant.doc_number, email: before.participant.email,
    whatsapp: oldWa, consent: true, ...BIRTH } });
  assert.equal(again.status, 201, JSON.stringify(again.json));
});

test('cesión de prueba: borrar los datos de prueba elimina también al titular anterior', async () => {
  await closed(async () => {
    const reg = await testRegistration();
    await call('PATCH', '/registrations/me', { token: reg.token, body: { distance: '25K' } });
    await call('PUT', '/registrations/me/plan', { token: reg.token, body: { plan: 'full' } });
    const co = await call('POST', '/registrations/me/checkout', { token: reg.token, body: { accept_terms: true }, headers: TEST_KEY });
    await call('POST', '/registrations/me/simulate', { token: reg.token, body: { reference: co.json.reference, status: 'APPROVED' }, headers: TEST_KEY });
    const v = (await me(reg.token)).json;
    assert.equal(v.status, 'paid');
    const doc = String(++docSeq);
    const out = await call('POST', `/admin/registrations/${v.short_id}/transfer`, { body: {
      full_name: 'Pedro Prueba', doc_type: 'CC', doc_number: doc, email: `p${doc}@ejemplo.com`, whatsapp: '3209998877',
      birth_date: '1990-01-01', sex: 'M', note: 'prueba', authorization: true }, ...adminH });
    assert.equal(out.status, 200, JSON.stringify(out.json));
    assert.equal(out.json.category, 'Masculino');
    const del = await call('DELETE', '/admin/test-data', adminH);
    assert.equal(del.status, 200);
    const left = await sql`select count(*)::int as n from participants where doc_number = any(${[doc, v.participant.doc_number]})`;
    assert.equal(left[0].n, 0, 'no quedan datos de prueba de ninguno de los dos');
  });
});
