// API de cobro de Xuacha Race. Una sola aplicación Hono que corre en
// Supabase Edge Functions (Deno) y en Node (servidor propio de respaldo).

import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { getEvent, mintLinkToken, rateLimit } from './db.ts';
import { assignCategory, categoryAge, checkBirthData, isoDay } from './categories.ts';
import { cancelPending, enqueue, templates, TRANSACTIONAL_TEMPLATES } from './messages.ts';
import { applyTransactionUpdate, enqueueBalanceReminders } from './payments.ts';
import { computeDiscount, splitAmounts } from './pricing.ts';
import {
  addDays, addHours, ApiError, atBogotaHour, formatCop, inContactWindow, nextContactSlot, normalizePhone, otp6, randomToken, safeEqual,
  sha256Hex, shortId,
} from './util.ts';
import { buildCheckoutUrl, fetchByReference, fetchTransaction, verifyEvent, type WompiConfig } from './wompi.ts';

export type AppConfig = {
  eventId: string;
  siteUrl: string;            // https://www.xuacharace.com (sin barra final)
  allowedOrigins: string[];
  basePath: string;           // '/api'
  wompi: WompiConfig;
  internalApiKey: string;     // n8n -> API
  adminApiKey: string;
  turnstileSecret?: string;   // opcional: desafío anti-bot en el paso 1
  n8nWebhookUrl?: string;     // opcional: aviso para entrega inmediata
  testModeKey?: string;       // opcional: activa el modo prueba (inscripciones marcadas y pagos simulados)
};

export type Deps = {
  sql: any;                   // cliente postgres.js
  cfg: AppConfig;
  now?: () => Date;
  fetchImpl?: (input: string, init?: any) => Promise<any>;
  build?: string | null;      // huella del código desplegado, visible en /health
  // IP del cliente para los límites de intentos. Por defecto, la que fija la plataforma
  // (en Supabase, Cloudflare escribe cf-connecting-ip y rechaza el valor que mande el cliente).
  clientIp?: (c: any) => string | undefined;
};

export const ACTIVE = ['draft', 'reserved', 'paid'];
// Sin tarjeta de identidad: el reglamento no admite menores de edad (y así no se tratan datos de menores).
export const DOC_TYPES = ['CC', 'CE', 'PP'];
// Versión de la Política de tratamiento de datos y de los Términos y condiciones publicados en el sitio.
// Se guarda con cada autorización y aceptación como prueba (Decreto 1377 de 2013, art. 7; Ley 1480 de 2011, art. 50).
export const POLICY_VERSION = '2026-12-02';
// Días después de la carrera en que se borran la EPS y el contacto de emergencia.
export const RACE_DATA_DAYS = 30;
export const TERMS_VERSION = '2026-12-02';
// Tallas del jersey (se fabrica por adelantado con la talla registrada). Confirmar con el proveedor.
export const JERSEY_SIZES = ['XS', 'S', 'M', 'L', 'XL', 'XXL', '3XL'];
export const CHECKOUT_TTL_MIN = 30;
export const MAX_BODY_BYTES = 32 * 1024;
export const DRAIN_MAX_BYTES = 16 * 1024 * 1024;
// Nombre: letras (con tildes), espacios, apóstrofo y guion. Sin números, puntos ni símbolos:
// el nombre viaja en los mensajes de WhatsApp y en los CSV del panel.
export const NAME_RE = /^[\p{L}\p{M}' ’-]+$/u;

export function createApp({ sql, cfg, now = () => new Date(), fetchImpl = (u, i) => fetch(u, i), build, clientIp: ipOf }: Deps) {
  const app = new Hono().basePath(cfg.basePath);

  app.use('*', cors({
    origin: (origin) => (cfg.allowedOrigins.includes(origin) ? origin : null),
    allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowHeaders: ['Content-Type', 'Authorization', 'X-Test-Key'],
    maxAge: 600,
  }));

  // Límite de tamaño del cuerpo: ningún formulario ni evento de Wompi se acerca a 32 KB.
  // Lo que exceda se lee y se descarta (sin guardarlo) antes de responder 413: si se responde
  // sin leer un cuerpo grande, el intermediario de Supabase sigue esperando para terminar de
  // enviarlo y la conexión queda colgada. Más allá de DRAIN_MAX_BYTES se corta la lectura.
  app.use('*', async (c, next) => {
    const body = c.req.raw.body;
    if (!body) return next();
    const declared = c.req.header('content-length');
    if (declared != null && !c.req.header('transfer-encoding') && Number(declared) <= MAX_BODY_BYTES) return next();
    const reader = body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size <= MAX_BODY_BYTES) chunks.push(value);
      else if (size > DRAIN_MAX_BYTES) { await reader.cancel().catch(() => {}); break; }
    }
    if (size > MAX_BODY_BYTES) {
      return c.json({ error: { code: 'PAYLOAD_TOO_LARGE', message: 'La solicitud es demasiado grande' } }, 413);
    }
    if (c.req.method === 'GET' || c.req.method === 'HEAD') return next();
    const buf = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { buf.set(chunk, offset); offset += chunk.byteLength; }
    c.req.raw = new Request(c.req.raw, { body: buf });
    return next();
  });

  app.notFound((c) => c.json({ error: { code: 'NOT_FOUND', message: 'Ruta no encontrada' } }, 404));

  app.onError((err: any, c) => {
    if (err instanceof ApiError) {
      return c.json({ error: { code: err.code, message: err.message } }, err.status as any);
    }
    if (err?.code === '23505' && String(err?.constraint_name ?? '').includes('registrations_one_active')) {
      return c.json({ error: { code: 'REGISTRATION_EXISTS', message: 'Ya existe una inscripción con este documento.' } }, 409);
    }
    console.error('unhandled', err);
    return c.json({ error: { code: 'INTERNAL', message: 'Error interno' } }, 500);
  });

  // ---------- utilidades ----------

  const clientIp = (c: any): string => {
    const ip = ipOf ? ipOf(c) : (c.req.header('cf-connecting-ip') || c.req.header('x-forwarded-for') || '').split(',')[0];
    return String(ip ?? '').trim().slice(0, 64) || 'unknown';
  };

  /** Hay un pago en curso o ya cobrado: no se puede vencer ni reemplazar la inscripción. */
  async function hasOpenPayment(db: any, registrationId: string, t: Date): Promise<boolean> {
    const [row] = await db`
      select 1 from payment_attempts
      where registration_id = ${registrationId}
        and (status in ('PENDING', 'APPROVED') or (status = 'CREATED' and expires_at > ${t}))
      limit 1`;
    return Boolean(row);
  }

  const hasOwn = (o: any, k: string) => o != null && Object.prototype.hasOwnProperty.call(o, k);

  async function readJson(c: any): Promise<any> {
    try {
      const body = await c.req.json();
      if (body && typeof body === 'object' && !Array.isArray(body)) return body;
    } catch (_) { /* cae abajo */ }
    throw new ApiError(422, 'VALIDATION_ERROR', 'Cuerpo JSON inválido');
  }

  const bad = (message: string) => new ApiError(422, 'VALIDATION_ERROR', message);

  // Panel: ?test=1 muestra solo las inscripciones de prueba; sin él, solo las reales.
  const testView = (c: any) => c.req.query('test') === '1';

  function requireKey(c: any, expected: string) {
    const got = (c.req.header('authorization') || '').replace(/^Bearer\s+/i, '');
    if (!expected || !safeEqual(got, expected)) throw new ApiError(401, 'UNAUTHORIZED', 'No autorizado');
  }

  async function requireAdmin(c: any) {
    const got = (c.req.header('authorization') || '').replace(/^Bearer\s+/i, '');
    if (cfg.adminApiKey && safeEqual(got, cfg.adminApiKey)) return;
    await rateLimit(sql, `adm:${clientIp(c)}`, 10, 900, now());
    throw new ApiError(401, 'UNAUTHORIZED', 'No autorizado');
  }

  /**
   * Modo prueba: con el encabezado X-Test-Key igual a TEST_MODE_KEY se puede inscribir aunque las
   * inscripciones estén cerradas. Esas inscripciones quedan marcadas (is_test), sus pagos son simulados,
   * no cuentan en los totales reales y se borran desde el panel. Una llave errada responde 401.
   */
  async function isTestRequest(c: any): Promise<boolean> {
    const got = c.req.header('x-test-key');
    if (got == null || got === '') return false;
    if (cfg.testModeKey && safeEqual(String(got), cfg.testModeKey)) return true;
    await rateLimit(sql, `tst:${clientIp(c)}`, 10, 900, now());
    throw new ApiError(401, 'TEST_KEY_INVALID', 'La llave de prueba no es válida o el modo prueba está apagado.');
  }

  /** Autentica por token de reanudación o de enlace y devuelve la inscripción. */
  async function authRegistration(c: any, db: any = sql, lock = false): Promise<any> {
    const token = (c.req.header('authorization') || '').replace(/^Bearer\s+/i, '');
    if (!/^rt_[\w-]{20,}$/.test(token)) throw new ApiError(401, 'TOKEN_INVALID', 'Sesión inválida o vencida');
    const hash = await sha256Hex(token);
    const t = now();
    const [row] = await db`
      select r.id from registrations r
      where (r.resume_token_hash = ${hash} and r.token_expires_at > ${t})
         or r.id in (select registration_id from link_tokens where token_hash = ${hash} and expires_at > ${t})
      limit 1`;
    if (!row) throw new ApiError(401, 'TOKEN_INVALID', 'Sesión inválida o vencida');
    const [reg] = lock
      ? await db`select * from registrations where id = ${row.id} for update`
      : await db`select * from registrations where id = ${row.id}`;
    return reg;
  }

  // Mientras las inscripciones estén cerradas no se publica el valor: puede cambiar antes de abrir.
  function publicEvent(event: any, t: Date, priced = false, test = false) {
    const split = splitAmounts(event.base_cents, event.reserve_pct);
    const show = priced || event.registration_open;
    return {
      id: event.id,
      name: event.name,
      event_date: event.event_date_iso,
      currency: event.currency,
      base_cents: show ? event.base_cents : null,
      reserve_pct: event.reserve_pct,
      reserve_cents: show ? split.reserve : null,
      balance_due_at: event.balance_due_at,
      jersey_deadline_at: event.jersey_deadline_at ?? null,
      jersey_sizes: JERSEY_SIZES,
      split_available: t < event.split_closes_at,
      registration_open: event.registration_open,
      test_mode: test,
      catalog: event.catalog,
    };
  }

  async function view(db: any, reg: any) {
    const t = now();
    const event = await getEvent(db, reg.event_id);
    const [p] = await db`select * from participants where id = ${reg.participant_id}`;
    const inst = await db`select seq, amount_cents, due_at, status, paid_at from installments where registration_id = ${reg.id} order by seq`;
    const [promo] = reg.promo_code_id ? await db`select code, type, value from promo_codes where id = ${reg.promo_code_id}` : [null];
    const next = inst.find((i: any) => i.status === 'pending') ?? null;
    const [last] = await db`select status, reference from payment_attempts where registration_id = ${reg.id} order by created_at desc limit 1`;
    return {
      id: reg.id,
      short_id: reg.short_id,
      status: reg.status,
      step: reg.step,
      plan: reg.plan,
      distance: reg.distance,
      category: reg.category,
      base_cents: reg.base_cents,
      discount_cents: reg.discount_cents,
      total_cents: reg.total_cents,
      paid_cents: inst.filter((i: any) => i.status === 'paid').reduce((s: number, i: any) => s + i.amount_cents, 0),
      promo: promo ? { code: promo.code, type: promo.type, value: promo.value } : null,
      installments: inst,
      next_installment: next && ACTIVE.includes(reg.status) ? next.seq : null,
      last_attempt: last ? { status: last.status, reference: last.reference } : null,
      form_data: reg.form_data,
      terms_accepted: !!reg.terms_accepted_at,
      sensitive_consent: !!reg.sensitive_consent_at,
      is_test: !!reg.is_test,
      jersey_included: reg.jersey_included ?? null,
      // Edad que cuenta para la categoría: la que cumple en el año del evento.
      category_age: isoDay(p.birth_date) ? categoryAge(isoDay(p.birth_date)!, event.event_date_iso) : null,
      participant: {
        full_name: p.full_name, doc_type: p.doc_type, doc_number: p.doc_number,
        email: p.email, whatsapp: p.whatsapp_e164, birth_date: isoDay(p.birth_date), sex: p.sex ?? null,
      },
      event: publicEvent(event, t, true, !!reg.is_test),
    };
  }

  /** Valida un código contra el evento y la inscripción. Lanza PROMO_* si no aplica. */
  async function resolvePromo(db: any, event: any, reg: any, code: string) {
    const clean = String(code ?? '').trim();
    if (!/^[\w-]{3,32}$/.test(clean)) throw new ApiError(422, 'PROMO_INVALID', 'Código no válido');
    const t = now();
    const [promo] = await db`
      select * from promo_codes where event_id = ${event.id} and lower(code) = ${clean.toLowerCase()}`;
    if (!promo || !promo.active) throw new ApiError(422, 'PROMO_INVALID', 'Código no válido');
    if ((promo.valid_from && t < promo.valid_from) || (promo.valid_until && t > promo.valid_until)) {
      throw new ApiError(422, 'PROMO_EXPIRED', 'El código no está vigente');
    }
    if (promo.max_redemptions != null && promo.redeemed_count >= promo.max_redemptions) {
      throw new ApiError(422, 'PROMO_EXHAUSTED', 'El código ya agotó sus usos');
    }
    const [{ used }] = await db`
      select count(*)::int as used from promo_redemptions
      where promo_code_id = ${promo.id} and participant_id = ${reg.participant_id} and registration_id <> ${reg.id}`;
    if (used >= promo.per_document_limit) throw new ApiError(422, 'PROMO_INVALID', 'Ya usaste este código');
    if (promo.allowed_doc_number) {
      const [owner] = await db`select doc_number from participants where id = ${reg.participant_id}`;
      if (!owner || owner.doc_number !== promo.allowed_doc_number) {
        throw new ApiError(422, 'PROMO_INVALID', 'Este código es personal y no corresponde a tu documento');
      }
    }
    const scope: string[] = Array.isArray(promo.applies_to) ? promo.applies_to : [];
    if (scope.length && reg.distance && !scope.includes(reg.distance)) {
      throw new ApiError(422, 'PROMO_INVALID', 'El código no aplica a esta distancia');
    }
    if (reg.base_cents < promo.min_total_cents) throw new ApiError(422, 'PROMO_INVALID', 'El código no aplica a este valor');
    const discount = computeDiscount(promo, reg.base_cents, event.min_total_cents);
    return { promo, discount, total: reg.base_cents - discount };
  }

  /** (Re)crea las cuotas pendientes según el plan y el total vigentes. Solo en borrador. */
  async function rebuildInstallments(tx: any, reg: any, event: any, plan: string, total: number) {
    await tx`delete from installments where registration_id = ${reg.id}`;
    if (plan === 'full') {
      await tx`insert into installments (registration_id, seq, amount_cents) values (${reg.id}, 1, ${total})`;
    } else {
      const { reserve, balance } = splitAmounts(total, event.reserve_pct);
      await tx`insert into installments (registration_id, seq, amount_cents) values (${reg.id}, 1, ${reserve})`;
      await tx`insert into installments (registration_id, seq, amount_cents, due_at) values (${reg.id}, 2, ${balance}, ${event.balance_due_at})`;
    }
  }

  // Datos de una persona que se inscribe o recibe un cupo cedido. Lanza 422 con el primer problema.
  function parsePerson(body: any, t: Date) {
    const fullName = String(body.full_name ?? '').normalize('NFC').trim().replace(/\s+/g, ' ');
    const docType = String(body.doc_type ?? '').toUpperCase();
    const docNumber = String(body.doc_number ?? '').trim().toUpperCase();
    const email = String(body.email ?? '').trim().toLowerCase();
    if (fullName.length < 5 || fullName.length > 120 || !fullName.includes(' ')) throw bad('Escribe nombre y apellido');
    if (!NAME_RE.test(fullName)) throw bad('Escribe tu nombre solo con letras, sin números ni símbolos');
    if (docType === 'TI') throw new ApiError(422, 'ADULTS_ONLY', 'XUACHA RACE es solo para mayores de edad');
    if (!DOC_TYPES.includes(docType)) throw bad('Tipo de documento inválido');
    if (!/^[0-9A-Z]{5,15}$/.test(docNumber)) throw bad('Número de documento inválido');
    if (!/^[^\s@<>]+@[^\s@<>]+\.[a-z]{2,}$/.test(email) || email.length > 160) throw bad('Correo inválido');
    const whatsapp = normalizePhone(body.whatsapp);
    const { birth, sex } = checkBirthData(body.birth_date, body.sex, t);
    return { fullName, docType, docNumber, email, whatsapp, birth, sex };
  }

  function pingN8n() {
    if (!cfg.n8nWebhookUrl) return;
    // Aviso sin espera: si falla, el sondeo periódico de n8n entrega igual.
    fetchImpl(cfg.n8nWebhookUrl, { method: 'POST', headers: { Authorization: `Bearer ${cfg.internalApiKey}` } })
      .catch(() => {});
  }

  // ---------- públicas ----------

  const gatewayReady = () => Boolean(cfg.wompi.publicKey && cfg.wompi.integritySecret && cfg.wompi.eventsSecret);

  // Llave de producción contra API de pruebas (o al revés): los pagos se cobrarían pero nunca se confirmarían.
  const keyEnv = cfg.wompi.publicKey.startsWith('pub_prod_') ? 'production' : cfg.wompi.publicKey.startsWith('pub_test_') ? 'sandbox' : null;
  const apiEnv = /production\.wompi\.co/.test(cfg.wompi.apiBase) ? 'production' : /sandbox\.wompi\.co/.test(cfg.wompi.apiBase) ? 'sandbox' : 'other';

  app.get('/health', (c) => c.json({
    ok: true, build: build ?? null, gateway_configured: gatewayReady(),
    gateway_env: keyEnv, gateway_mismatch: Boolean(keyEnv && apiEnv !== 'other' && keyEnv !== apiEnv),
    admin_configured: Boolean(cfg.adminApiKey), internal_configured: Boolean(cfg.internalApiKey),
    test_mode_configured: Boolean(cfg.testModeKey),
  }));

  app.get('/event', async (c) => {
    const test = await isTestRequest(c);
    return c.json(publicEvent(await getEvent(sql, cfg.eventId), now(), test, test));
  });

  // Paso 1: crea el borrador con los datos de la persona (la fecha de nacimiento y la rama definen la categoría).
  app.post('/registrations', async (c) => {
    const body = await readJson(c);
    const t = now();
    const test = await isTestRequest(c);

    const { fullName, docType, docNumber, email, whatsapp, birth, sex } = parsePerson(body, t);
    if (body.consent !== true) throw bad('Debes autorizar el tratamiento de datos');

    // Límites después de validar: un error de digitación no gasta intentos.
    // Por IP con margen para redes móviles compartidas (CGNAT); por número, para que nadie
    // use el formulario para llenar de mensajes un WhatsApp ajeno.
    await rateLimit(sql, `reg:${clientIp(c)}`, 30, 3600, t);
    await rateLimit(sql, `regwa:${whatsapp}`, 5, 86400, t);

    if (cfg.turnstileSecret) {
      const res = await fetchImpl('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ secret: cfg.turnstileSecret, response: String(body.turnstile_token ?? ''), remoteip: clientIp(c) }),
      });
      const out = await res.json().catch(() => ({}));
      if (!out?.success) throw bad('No pudimos verificar que eres una persona. Recarga la página.');
    }

    const token = randomToken();
    const tokenHash = await sha256Hex(token);

    const reg = await sql.begin(async (tx: any) => {
      const event = await getEvent(tx, cfg.eventId);
      if (!event.registration_open && !test) throw new ApiError(409, 'REGISTRATION_CLOSED', 'Las inscripciones no están abiertas');

      let [person] = await tx`
        select * from participants where doc_type = ${docType} and doc_number = ${docNumber} for update`;
      if (person && test) {
        // Una prueba nunca toca los datos de alguien inscrito de verdad.
        const [real] = await tx`select 1 from registrations where participant_id = ${person.id} and not is_test limit 1`;
        if (real) throw new ApiError(409, 'TEST_DOC_IN_USE', 'Ese documento tiene una inscripción real. Usa otro número para la prueba.');
      }
      if (person) {
        const [active] = await tx`
          select id, status from registrations
          where participant_id = ${person.id} and event_id = ${event.id} and status = any(${ACTIVE}) for update`;
        if (active) {
          if (body.replace_draft !== true) throw new ApiError(409, 'REGISTRATION_EXISTS', 'Ya existe una inscripción con este documento.');
          // Empezar de nuevo (p. ej. el WhatsApp quedó mal escrito): solo sobre un borrador sin pagos.
          if (active.status !== 'draft' || await hasOpenPayment(tx, active.id, t)) {
            throw new ApiError(409, 'REGISTRATION_NOT_REPLACEABLE',
              'Esta inscripción no se puede reiniciar. Retómala con el código que enviamos a tu WhatsApp o escríbenos.');
          }
          await tx`update registrations set status = 'cancelled', updated_at = ${t} where id = ${active.id}`;
          await cancelPending(tx, active.id, ['draft_']);
          await tx`insert into audit_log (registration_id, action, detail) values (${active.id}, 'draft_replaced', ${tx.json({ ip: clientIp(c) })})`;
        }
        [person] = await tx`
          update participants
          set full_name = ${fullName}, email = ${email}, whatsapp_e164 = ${whatsapp}, birth_date = ${birth}, sex = ${sex},
              consent_at = ${t}, consent_version = ${POLICY_VERSION}, updated_at = ${t}
          where id = ${person.id} returning *`;
      } else {
        [person] = await tx`
          insert into participants
            (doc_type, doc_number, full_name, email, whatsapp_e164, birth_date, sex, consent_at, consent_version, created_at, updated_at)
          values (${docType}, ${docNumber}, ${fullName}, ${email}, ${whatsapp}, ${birth}, ${sex}, ${t}, ${POLICY_VERSION}, ${t}, ${t})
          on conflict (doc_type, doc_number) do nothing returning *`;
        if (!person) throw new ApiError(409, 'REGISTRATION_EXISTS', 'Ya existe una inscripción con este documento.');
      }

      const [created] = await tx`
        insert into registrations
          (short_id, event_id, participant_id, base_cents, total_cents, resume_token_hash, token_expires_at, is_test, created_at, updated_at)
        values
          (${shortId()}, ${event.id}, ${person.id}, ${event.base_cents}, ${event.base_cents}, ${tokenHash},
           ${addDays(t, event.draft_ttl_days)}, ${test}, ${t}, ${t})
        returning *`;

      // Recordatorios de borrador abandonado: 1 h y 24 h. Se cancelan con el primer pago.
      const link = `${cfg.siteUrl}/inscripcion.html#t=${token}`;
      const text = templates.draft_reminder({ name: fullName, eventName: event.name, link });
      for (const [key, hours] of [['1h', 1], ['24h', 24]] as const) {
        await enqueue(tx, {
          registrationId: created.id, to: whatsapp, template: 'draft_reminder', body: text,
          scheduledAt: nextContactSlot(addHours(t, hours)), dedupeKey: `draft:${created.id}:${key}`,
        });
      }
      // La fecha y la rama declaradas quedan en la bitácora: son la base de la categoría.
      await tx`insert into audit_log (registration_id, action, detail) values (${created.id}, 'registration_created', ${tx.json({ ip: clientIp(c), test, birth_date: birth, sex })})`;
      return created;
    });

    return c.json({ registration_id: reg.id, resume_token: token, registration: await view(sql, reg) }, 201);
  });

  // ---------- participante (Bearer resume_token) ----------

  app.get('/registrations/me', async (c) => c.json(await view(sql, await authRegistration(c))));

  // Guarda paso y datos parciales. Distancia, código, fecha de nacimiento y rama solo cambian en borrador.
  // La categoría no se recibe: se calcula con la rama y la edad que la persona cumple en el año del evento.
  app.patch('/registrations/me', async (c) => {
    const body = await readJson(c);
    const t = now();
    const updated = await sql.begin(async (tx: any) => {
      const reg = await authRegistration(c, tx, true);
      if (!ACTIVE.includes(reg.status)) throw new ApiError(409, 'REGISTRATION_CLOSED', 'La inscripción ya no está activa');
      const event = await getEvent(tx, reg.event_id);
      const patch: any = {};

      if (body.form_data !== undefined) {
        if (!body.form_data || typeof body.form_data !== 'object' || Array.isArray(body.form_data)) throw bad('form_data inválido');
        const merged = { ...reg.form_data, ...body.form_data };
        if (JSON.stringify(merged).length > 4000) throw bad('form_data demasiado grande');
        if ('talla' in body.form_data) {
          const talla = String(body.form_data.talla ?? '').trim().toUpperCase();
          if (talla && !JERSEY_SIZES.includes(talla)) throw bad('Elige una talla de la lista');
          // Los jerseys se mandan a fabricar al cierre: después ya no se cambia la talla.
          const before = reg.form_data?.talla ?? '';
          if (talla !== before && event.jersey_deadline_at && t > new Date(event.jersey_deadline_at)) {
            throw new ApiError(409, 'JERSEY_CLOSED', 'El pedido de jerseys ya cerró: la talla no se puede cambiar.');
          }
          if (talla) merged.talla = talla; else delete merged.talla;
        }
        const phone = String(merged.emergency_phone ?? '').trim();
        if (phone && !/^\+?\d[\d\s-]{6,18}$/.test(phone)) throw bad('Revisa el teléfono del contacto de emergencia');
        // La EPS es un dato sensible (salud): se guarda solo con autorización expresa y es opcional
        // (Ley 1581 de 2012, art. 6; Decreto 1377 de 2013, art. 6).
        if (String(merged.eps ?? '').trim()) {
          if (body.sensitive_consent === true) {
            if (!reg.sensitive_consent_at) {
              patch.sensitive_consent_at = t;
              await tx`insert into audit_log (registration_id, action, detail) values (${reg.id}, 'sensitive_consent', ${tx.json({ ip: clientIp(c), version: POLICY_VERSION })})`;
            }
          } else if (!reg.sensitive_consent_at) {
            throw new ApiError(422, 'SENSITIVE_CONSENT_REQUIRED',
              'Para guardar tu EPS necesitamos tu autorización expresa. Si prefieres no darla, deja ese campo vacío.');
          }
        }
        patch.form_data = merged;
      }
      if (body.step !== undefined) {
        const step = Number(body.step);
        if (!Number.isInteger(step) || step < 2 || step > 4) throw bad('Paso inválido');
        patch.step = step;
      }

      const touchesPerson = body.birth_date !== undefined || body.sex !== undefined;
      const touchesOrder = touchesPerson || ['distance', 'promo_code'].some((k) => body[k] !== undefined);
      if (touchesOrder) {
        if (reg.status !== 'draft') throw new ApiError(409, 'REGISTRATION_LOCKED', 'La inscripción ya tiene pagos y no se puede modificar');
        let [person] = await tx`select * from participants where id = ${reg.participant_id} for update`;
        if (touchesPerson) {
          const before = { birth_date: isoDay(person.birth_date), sex: person.sex ?? null };
          const { birth, sex } = checkBirthData(body.birth_date !== undefined ? body.birth_date : before.birth_date,
            body.sex !== undefined ? body.sex : before.sex, t);
          if (birth !== before.birth_date || sex !== before.sex) {
            [person] = await tx`update participants set birth_date = ${birth}, sex = ${sex}, updated_at = ${t} where id = ${person.id} returning *`;
            await tx`insert into audit_log (registration_id, action, detail)
              values (${reg.id}, 'birth_data_changed', ${tx.json({ ip: clientIp(c), before, after: { birth_date: birth, sex } })})`;
          }
        }
        const distance = body.distance !== undefined ? (String(body.distance ?? '') || null) : reg.distance;
        // Solo claves propias del catálogo: "constructor" o "__proto__" no son distancias.
        const entry = distance && hasOwn(event.catalog, distance) && Array.isArray(event.catalog[distance]?.categories)
          ? event.catalog[distance] : null;
        if (distance && !entry) throw bad('Distancia inválida');
        patch.distance = distance;
        patch.category = entry ? assignCategory(entry, person, event.event_date_iso) : null;

        let promoId = reg.promo_code_id;
        let discount = reg.discount_cents;
        const candidate = { ...reg, distance };
        if (body.promo_code !== undefined) {
          if (body.promo_code === null || body.promo_code === '') {
            promoId = null; discount = 0;
          } else {
            await rateLimit(tx, `promo:${reg.id}`, 10, 600, t);
            const r = await resolvePromo(tx, event, candidate, body.promo_code);
            promoId = r.promo.id; discount = r.discount;
          }
        } else if (promoId) {
          // La distancia cambió: el código vigente debe seguir aplicando.
          const [current] = await tx`select code from promo_codes where id = ${promoId}`;
          const r = await resolvePromo(tx, event, candidate, current.code);
          discount = r.discount;
        }
        patch.promo_code_id = promoId;
        patch.discount_cents = discount;
        patch.total_cents = reg.base_cents - discount;
        if (reg.plan) await rebuildInstallments(tx, reg, event, reg.plan, patch.total_cents);
      }

      if (Object.keys(patch).length === 0) return reg;
      patch.updated_at = t;
      if (patch.form_data) patch.form_data = tx.json(patch.form_data);
      const [row] = await tx`update registrations set ${tx(patch)} where id = ${reg.id} returning *`;
      return row;
    });
    return c.json(await view(sql, updated));
  });

  // Cotiza un código sin guardarlo ni consumirlo.
  app.post('/promo/validate', async (c) => {
    const body = await readJson(c);
    const reg = await authRegistration(c);
    await rateLimit(sql, `promo:${reg.id}`, 10, 600, now());
    const event = await getEvent(sql, reg.event_id);
    const r = await resolvePromo(sql, event, reg, body.code);
    return c.json({
      valid: true, code: r.promo.code, type: r.promo.type, value: r.promo.value,
      discount_cents: r.discount, total_cents: r.total,
    });
  });

  // Fija el plan: pago completo o reserva + saldo.
  app.put('/registrations/me/plan', async (c) => {
    const body = await readJson(c);
    const plan = String(body.plan ?? '');
    if (!['full', 'split'].includes(plan)) throw bad('Plan inválido');
    const t = now();
    const updated = await sql.begin(async (tx: any) => {
      const reg = await authRegistration(c, tx, true);
      if (reg.status !== 'draft') throw new ApiError(409, 'REGISTRATION_LOCKED', 'El plan ya no se puede cambiar');
      if (!reg.distance) throw bad('Elige la distancia primero');
      if (!reg.category) throw new ApiError(422, 'BIRTH_DATA_REQUIRED', 'Completa tu fecha de nacimiento y tu rama para asignar tu categoría.');
      const event = await getEvent(tx, reg.event_id);
      if (plan === 'split' && t >= event.split_closes_at) {
        throw new ApiError(409, 'PLAN_NOT_AVAILABLE', 'El pago en 2 cuotas ya cerró');
      }
      await rebuildInstallments(tx, reg, event, plan, reg.total_cents);
      const [row] = await tx`update registrations set plan = ${plan}, step = 3, updated_at = ${t} where id = ${reg.id} returning *`;
      return row;
    });
    return c.json(await view(sql, updated));
  });

  // Crea un intento de pago y devuelve la URL firmada del Web Checkout.
  app.post('/registrations/me/checkout', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) ?? {};
    const t = now();
    const test = await isTestRequest(c);
    const out = await sql.begin(async (tx: any) => {
      const reg = await authRegistration(c, tx, true);
      if (reg.is_test && !test) throw new ApiError(403, 'TEST_ONLY', 'Esta es una inscripción de prueba: ábrela con el enlace de prueba.');
      if (!reg.is_test && !gatewayReady()) throw new ApiError(503, 'GATEWAY_NOT_CONFIGURED', 'El pago en línea aún no está habilitado.');
      await rateLimit(tx, `checkout:${reg.id}`, 12, 3600, t);
      if (!['draft', 'reserved'].includes(reg.status)) throw new ApiError(409, 'INSTALLMENT_NOT_PAYABLE', 'No hay pagos pendientes');
      if (!reg.plan) throw bad('Elige el plan de pago primero');
      // Aceptación de términos y condiciones antes del primer pago, con fecha y versión como prueba.
      if (!reg.terms_accepted_at) {
        if (body.accept_terms !== true) throw new ApiError(422, 'TERMS_REQUIRED', 'Acepta los términos y condiciones para continuar al pago.');
        await tx`update registrations set terms_accepted_at = ${t}, terms_version = ${TERMS_VERSION} where id = ${reg.id}`;
        await tx`insert into audit_log (registration_id, action, detail) values (${reg.id}, 'terms_accepted', ${tx.json({ ip: clientIp(c), version: TERMS_VERSION })})`;
      }
      const event = await getEvent(tx, reg.event_id);

      if (reg.status === 'draft') {
        if (!event.registration_open && !reg.is_test) throw new ApiError(409, 'REGISTRATION_CLOSED', 'Las inscripciones no están abiertas');
        // La reserva se paga dentro del plazo del plan en cuotas; después el saldo vencería de inmediato.
        if (reg.plan === 'split' && t >= event.split_closes_at) {
          throw new ApiError(409, 'PLAN_NOT_AVAILABLE', 'El pago en 2 cuotas ya cerró. Elige pago completo.');
        }
        // El código se vuelve a validar al pagar: pudo agotarse, vencer o apagarse después de aplicarlo.
        if (reg.promo_code_id) {
          const [current] = await tx`select code from promo_codes where id = ${reg.promo_code_id}`;
          let r: any;
          try {
            r = await resolvePromo(tx, event, reg, current.code);
          } catch (e: any) {
            if (e instanceof ApiError && e.code.startsWith('PROMO_')) {
              throw new ApiError(409, e.code, `El código ${current.code} ya no se puede usar (${e.message.toLowerCase()}). Quítalo para continuar.`);
            }
            throw e;
          }
          if (r.discount !== reg.discount_cents) {
            throw new ApiError(409, 'PROMO_CHANGED', `El descuento del código ${current.code} cambió. Vuelve a aplicarlo para ver el nuevo total.`);
          }
        }
      }

      const [inst] = await tx`
        select * from installments where registration_id = ${reg.id} and status = 'pending' order by seq limit 1 for update`;
      if (!inst) throw new ApiError(409, 'INSTALLMENT_NOT_PAYABLE', 'No hay pagos pendientes');
      if (body?.installment != null && Number(body.installment) !== inst.seq) {
        throw new ApiError(409, 'INSTALLMENT_NOT_PAYABLE', 'Esa cuota no está disponible para pago');
      }
      if (inst.due_at && t > addHours(inst.due_at, event.grace_hours)) {
        throw new ApiError(409, 'INSTALLMENT_NOT_PAYABLE', 'El plazo de esta cuota terminó');
      }
      // Un pago en proceso (PSE, Nequi) puede aprobarse en minutos: abrir otro llevaría a un cobro doble.
      const [inFlight] = await tx`
        select 1 from payment_attempts
        where installment_id = ${inst.id} and status = 'PENDING' and created_at > ${addHours(t, -2)} limit 1`;
      if (inFlight) {
        throw new ApiError(409, 'PAYMENT_IN_PROGRESS', 'Tienes un pago en proceso para esta cuota. Espera la confirmación (unos minutos) antes de intentar de nuevo.');
      }

      const [{ n }] = await tx`select count(*)::int as n from payment_attempts where installment_id = ${inst.id}`;
      const reference = `${event.ref_prefix}-${reg.short_id}-C${inst.seq}-${n + 1}`;
      const expiresAt = new Date(t.getTime() + CHECKOUT_TTL_MIN * 60_000);
      const [p] = await tx`select * from participants where id = ${reg.participant_id}`;

      await tx`
        insert into payment_attempts (reference, registration_id, installment_id, amount_cents, currency, expires_at, created_at, updated_at)
        values (${reference}, ${reg.id}, ${inst.id}, ${inst.amount_cents}, ${event.currency}, ${expiresAt}, ${t}, ${t})`;

      if (reg.is_test) {
        // Pasarela simulada: el formulario muestra aprobar o rechazar (POST /registrations/me/simulate).
        return {
          reference, installment: inst.seq, amount_in_cents: inst.amount_cents, currency: event.currency,
          expires_at: expiresAt.toISOString(), checkout_url: null, simulated: true,
        };
      }
      const checkoutUrl = await buildCheckoutUrl(cfg.wompi, {
        reference,
        amountInCents: inst.amount_cents,
        currency: event.currency,
        expirationTime: expiresAt.toISOString(),
        redirectUrl: `${cfg.siteUrl}/resultado.html`,
        customer: { email: p.email, fullName: p.full_name, phone: p.whatsapp_e164, legalId: p.doc_number, legalIdType: p.doc_type },
      });
      return {
        reference, installment: inst.seq, amount_in_cents: inst.amount_cents, currency: event.currency,
        expires_at: expiresAt.toISOString(), checkout_url: checkoutUrl,
      };
    });
    return c.json(out, 201);
  });

  // Modo prueba: aprueba o rechaza el pago abierto de una inscripción de prueba, por el mismo camino
  // que un evento de la pasarela (cuotas, códigos, mensajes y bitácora).
  app.post('/registrations/me/simulate', async (c) => {
    const body = await readJson(c);
    if (!(await isTestRequest(c))) throw new ApiError(403, 'TEST_ONLY', 'Solo disponible en modo prueba.');
    const reg = await authRegistration(c);
    if (!reg.is_test) throw new ApiError(403, 'TEST_ONLY', 'Solo las inscripciones de prueba admiten pagos simulados.');
    const status = String(body.status ?? '').toUpperCase();
    if (!['APPROVED', 'DECLINED'].includes(status)) throw bad('Estado inválido');
    const reference = String(body.reference ?? '');
    const [attempt] = await sql`
      select * from payment_attempts where reference = ${reference} and registration_id = ${reg.id} and status = 'CREATED'`;
    if (!attempt) throw new ApiError(404, 'NOT_FOUND', 'No hay un pago abierto con esa referencia.');
    const result = await sql.begin((tx: any) => applyTransactionUpdate(tx, {
      reference, txId: `SIM-${shortId(8)}`, status, amountInCents: attempt.amount_cents, currency: attempt.currency,
      methodType: 'SIMULADO', source: 'simulated',
    }, { now: now(), siteUrl: cfg.siteUrl }));
    pingN8n();
    const [fresh] = await sql`select * from registrations where id = ${reg.id}`;
    return c.json({ result, registration: await view(sql, fresh) });
  });

  // Página de resultado: la API consulta la transacción directamente en Wompi.
  // El id que trae el navegador solo indica qué consultar; nunca se confía en su estado.
  app.post('/registrations/me/sync', async (c) => {
    const body = await readJson(c);
    const reg = await authRegistration(c);
    await rateLimit(sql, `sync:${reg.id}`, 30, 600, now());
    const wtx = !gatewayReady() ? null : await fetchTransaction(cfg.wompi, String(body.transaction_id ?? ''), fetchImpl);
    if (wtx) {
      const [own] = await sql`select 1 from payment_attempts where reference = ${wtx.reference} and registration_id = ${reg.id}`;
      if (own) {
        await sql.begin((tx: any) => applyTransactionUpdate(tx, {
          reference: wtx.reference, txId: wtx.id, status: wtx.status, amountInCents: wtx.amount_in_cents,
          currency: wtx.currency, methodType: wtx.payment_method_type, source: 'reconcile',
        }, { now: now(), siteUrl: cfg.siteUrl }));
        pingN8n();
      }
    }
    const [fresh] = await sql`select * from registrations where id = ${reg.id}`;
    return c.json(await view(sql, fresh));
  });

  // ---------- recuperación por documento + código ----------

  app.post('/recovery/request', async (c) => {
    const body = await readJson(c);
    const t = now();
    await rateLimit(sql, `rec:${clientIp(c)}`, 10, 900, t);
    const docType = String(body.doc_type ?? '').toUpperCase();
    const docNumber = String(body.doc_number ?? '').trim().toUpperCase();
    const [person] = await sql`
      select p.* from participants p
      join registrations r on r.participant_id = p.id and r.event_id = ${cfg.eventId} and r.status = any(${ACTIVE})
      where p.doc_type = ${docType} and p.doc_number = ${docNumber}`;
    if (person) {
      const [{ recent }] = await sql`
        select count(*)::int as recent from recovery_codes
        where participant_id = ${person.id} and created_at > ${addHours(t, -1)}`;
      if (recent < 3) {
        const code = otp6();
        const event = await getEvent(sql, cfg.eventId);
        await sql.begin(async (tx: any) => {
          const [row] = await tx`
            insert into recovery_codes (participant_id, code_hash, expires_at, created_at)
            values (${person.id}, ${await sha256Hex(`${person.id}:${code}`)}, ${new Date(t.getTime() + 600_000)}, ${t})
            returning id`;
          await enqueue(tx, {
            registrationId: null, to: person.whatsapp_e164, template: 'otp',
            body: templates.otp(code, event.name), scheduledAt: t, dedupeKey: `otp:${row.id}`,
          });
        });
        pingN8n();
      }
    }
    // Misma respuesta exista o no el documento.
    return c.json({ ok: true, message: 'Si el documento tiene una inscripción activa, enviamos un código al WhatsApp registrado.' }, 202);
  });

  app.post('/recovery/verify', async (c) => {
    const body = await readJson(c);
    const t = now();
    await rateLimit(sql, `recv:${clientIp(c)}`, 15, 900, t);
    const docType = String(body.doc_type ?? '').toUpperCase();
    const docNumber = String(body.doc_number ?? '').trim().toUpperCase();
    const code = String(body.code ?? '').trim();
    const invalid = new ApiError(401, 'OTP_INVALID', 'Código incorrecto o vencido');
    if (!/^\d{6}$/.test(code)) throw invalid;

    const result = await sql.begin(async (tx: any) => {
      const [person] = await tx`select * from participants where doc_type = ${docType} and doc_number = ${docNumber}`;
      if (!person) return null;
      const [rc] = await tx`
        select * from recovery_codes
        where participant_id = ${person.id} and used_at is null and expires_at > ${t} and attempts < 5
        order by created_at desc limit 1 for update`;
      if (!rc) return null;
      const ok = safeEqual(rc.code_hash, await sha256Hex(`${person.id}:${code}`));
      if (!ok) {
        await tx`update recovery_codes set attempts = attempts + 1 where id = ${rc.id}`;
        return null;
      }
      await tx`update recovery_codes set used_at = ${t} where id = ${rc.id}`;
      const [reg] = await tx`
        select * from registrations
        where participant_id = ${person.id} and event_id = ${cfg.eventId} and status = any(${ACTIVE}) for update`;
      if (!reg) return null;
      const event = await getEvent(tx, reg.event_id);
      const token = randomToken();
      const expiry = reg.status === 'draft'
        ? addDays(t, event.draft_ttl_days)
        : addDays(new Date(`${event.event_date_iso}T23:59:59-05:00`), 2);
      // El token anterior queda revocado al reemplazar su hash.
      const [row] = await tx`
        update registrations set resume_token_hash = ${await sha256Hex(token)}, token_expires_at = ${expiry}, updated_at = ${t}
        where id = ${reg.id} returning *`;
      return { token, row };
    });
    if (!result) throw invalid;
    return c.json({ resume_token: result.token, registration: await view(sql, result.row) });
  });

  // ---------- webhook de Wompi ----------

  app.post('/webhooks/wompi', async (c) => {
    let event: any;
    try { event = await c.req.json(); } catch (_) { return c.json({ error: { code: 'BAD_SIGNATURE', message: 'Firma inválida' } }, 401); }
    // Sin secreto de eventos configurado no se acepta ningún evento: una firma con secreto vacío sería falsificable.
    const valid = !!cfg.wompi.eventsSecret && await verifyEvent(event, c.req.header('x-event-checksum') ?? null, cfg.wompi.eventsSecret);
    if (!valid) return c.json({ error: { code: 'BAD_SIGNATURE', message: 'Firma inválida' } }, 401);
    if (event.event !== 'transaction.updated' || !event.data?.transaction) return c.json({ ok: true, result: 'ignored_event' });

    const wtx = event.data.transaction;
    const result = await sql.begin(async (tx: any) => {
      const inserted = await tx`
        insert into webhook_events (gateway, gateway_tx_id, tx_status, checksum, payload, received_at)
        values ('wompi', ${String(wtx.id)}, ${String(wtx.status)}, ${String(event.signature.checksum)}, ${tx.json(event)}, ${now()})
        on conflict (gateway, gateway_tx_id, tx_status) do nothing
        returning id`;
      if (inserted.length === 0) return 'duplicate';
      const r = await applyTransactionUpdate(tx, {
        reference: String(wtx.reference), txId: String(wtx.id), status: String(wtx.status),
        amountInCents: Number(wtx.amount_in_cents), currency: String(wtx.currency),
        methodType: wtx.payment_method_type ?? null, source: 'webhook',
      }, { now: now(), siteUrl: cfg.siteUrl });
      await tx`update webhook_events set result = ${r} where id = ${inserted[0].id}`;
      return r;
    });
    if (result !== 'duplicate') pingN8n();
    // 200 a todo evento con firma válida (incluidos duplicados) para que Wompi no reintente.
    return c.json({ ok: true, result });
  });

  // ---------- internas (n8n, Bearer INTERNAL_API_KEY) ----------

  // Entrega mensajes vencidos y los marca como tomados para que dos sondeos no los dupliquen.
  app.get('/internal/outbox/due', async (c) => {
    requireKey(c, cfg.internalApiKey);
    const t = now();
    const asked = Number(c.req.query('limit') ?? 20);
    const limit = Number.isInteger(asked) ? Math.min(50, Math.max(1, asked)) : 20;
    const rows = await sql.begin(async (tx: any) => {
      // Mensajes que perdieron sentido por el estado actual de la inscripción.
      await tx`
        update notifications_outbox o set status = 'cancelled'
        from registrations r
        where o.registration_id = r.id and o.status = 'pending' and o.scheduled_at <= ${t}
          and ((o.template like 'draft_%' and r.status <> 'draft') or (o.template like 'balance_%' and r.status <> 'reserved'))`;
      // Ley 2300 de 2023: recordatorios y avisos solo dentro de la franja permitida y como máximo uno
      // al día por número. Las confirmaciones de pago y los códigos pedidos por la persona salen siempre.
      const open = inContactWindow(t);
      const candidates = await tx`
        select id, to_e164, template from notifications_outbox o
        where status = 'pending' and scheduled_at <= ${t}
          and (claimed_at is null or claimed_at < ${new Date(t.getTime() - 600_000)})
          and (template = any(${TRANSACTIONAL_TEMPLATES}) or (${open} and not exists (
            select 1 from notifications_outbox s
            where s.to_e164 = o.to_e164 and s.id <> o.id and s.status <> 'cancelled'
              and s.claimed_at >= ${atBogotaHour(t, 0)} and not (s.template = any(${TRANSACTIONAL_TEMPLATES})))))
        order by scheduled_at limit ${limit} for update skip locked`;
      const seen = new Set<string>();
      const ids = candidates.filter((r: any) => {
        if (TRANSACTIONAL_TEMPLATES.includes(r.template)) return true;
        if (seen.has(r.to_e164)) return false;
        seen.add(r.to_e164);
        return true;
      }).map((r: any) => r.id);
      if (!ids.length) return [];
      return await tx`
        update notifications_outbox set attempts = attempts + 1, claimed_at = ${t}
        where id = any(${ids}::uuid[])
        returning id, to_e164, template, body`;
    });
    return c.json({
      messages: rows.map((r: any) => ({ id: r.id, number: r.to_e164.replace('+', ''), template: r.template, text: r.body })),
    });
  });

  app.post('/internal/outbox/:id/ack', async (c) => {
    requireKey(c, cfg.internalApiKey);
    const body = await c.req.json().catch(() => ({}));
    const id = c.req.param('id');
    if (!/^[0-9a-f-]{36}$/.test(id)) throw bad('id inválido');
    const t = now();
    if (body?.ok === true) {
      await sql`update notifications_outbox set status = 'sent', sent_at = ${t} where id = ${id} and status = 'pending'`;
    } else {
      await sql`
        update notifications_outbox
        set status = case when attempts >= 5 then 'failed' else 'pending' end,
            claimed_at = null, scheduled_at = ${new Date(t.getTime() + 300_000)},
            last_error = ${String(body?.error ?? 'error de entrega').slice(0, 500)}
        where id = ${id} and status = 'pending'`;
    }
    return c.body(null, 204);
  });

  // Mantenimiento periódico: vencimientos y conciliación con Wompi.
  app.post('/internal/cron', async (c) => {
    requireKey(c, cfg.internalApiKey);
    const t = now();
    const event = await getEvent(sql, cfg.eventId);

    const expiredDrafts = await sql.begin(async (tx: any) => {
      const rows = await tx`
        update registrations r set status = 'expired', updated_at = ${t}
        where r.event_id = ${event.id} and r.status = 'draft' and r.created_at < ${addDays(t, -event.draft_ttl_days)}
          and not exists (
            select 1 from payment_attempts a where a.registration_id = r.id
              and (a.status in ('PENDING','APPROVED') or (a.status = 'CREATED' and a.expires_at > ${t})))
        returning r.id`;
      for (const r of rows) await cancelPending(tx, r.id, ['draft_']);
      return rows.length;
    });

    const expiredReservations = await sql.begin(async (tx: any) => {
      const rows = await tx`
        select r.id, r.participant_id from registrations r
        join installments i on i.registration_id = r.id and i.status = 'pending' and i.due_at is not null
        where r.event_id = ${event.id} and r.status = 'reserved' and i.due_at < ${addHours(t, -event.grace_hours)}
          and not exists (
            select 1 from payment_attempts a where a.registration_id = r.id
              and (a.status = 'PENDING' or (a.status = 'CREATED' and a.expires_at > ${t})))
        for update of r`;
      for (const r of rows) {
        await tx`update installments set status = 'void' where registration_id = ${r.id} and status = 'pending'`;
        await tx`update registrations set status = 'expired', updated_at = ${t} where id = ${r.id}`;
        await cancelPending(tx, r.id, ['balance_']);
        const [p] = await tx`select * from participants where id = ${r.participant_id}`;
        await enqueue(tx, {
          registrationId: r.id, to: p.whatsapp_e164, template: 'reservation_expired',
          body: templates.reservation_expired({ name: p.full_name, eventName: event.name, link: '' }),
          scheduledAt: nextContactSlot(t), dedupeKey: `expired:${r.id}`,
        });
        await tx`insert into audit_log (registration_id, action) values (${r.id}, 'reservation_expired')`;
      }
      return rows.length;
    });

    // Conciliación: intentos sin estado final entre 15 minutos y 48 horas de antigüedad.
    let reconciled = 0;
    const open = await sql`
      select reference from payment_attempts
      where status in ('CREATED','PENDING') and created_at < ${new Date(t.getTime() - 900_000)} and created_at > ${addHours(t, -48)}
      order by created_at limit 25`;
    for (const a of open) {
      const list = await fetchByReference(cfg.wompi, a.reference, fetchImpl).catch(() => []);
      const best = list.find((x) => x.status === 'APPROVED') ?? list[0];
      if (!best) continue;
      const r = await sql.begin((tx: any) => applyTransactionUpdate(tx, {
        reference: a.reference, txId: best.id, status: best.status, amountInCents: best.amount_in_cents,
        currency: best.currency, methodType: best.payment_method_type, source: 'reconcile',
      }, { now: t, siteUrl: cfg.siteUrl }));
      if (r !== 'ignored_status') reconciled++;
    }

    await sql`delete from rate_limits where bucket < ${Math.floor(t.getTime() / 1000 / 3600) - 48} and key like '%:3600'`;
    await sql`delete from rate_limits where bucket < ${Math.floor(t.getTime() / 1000 / 600) - 288} and key like '%:600'`;
    await sql`delete from rate_limits where bucket < ${Math.floor(t.getTime() / 1000 / 900) - 192} and key like '%:900'`;
    await sql`delete from rate_limits where bucket < ${Math.floor(t.getTime() / 1000 / 86400) - 2} and key like '%:86400'`;

    // Minimización: la EPS y el contacto de emergencia solo sirven para el día de la carrera.
    // Se borran 30 días después del evento (Ley 1581 de 2012, art. 4, principio de finalidad).
    const purged = await sql`
      update registrations r
      set form_data = r.form_data - 'eps' - 'emergency_name' - 'emergency_phone', updated_at = ${t}
      from events e
      where r.event_id = e.id and e.id = ${event.id} and ${t}::timestamptz > (e.event_date + ${RACE_DATA_DAYS}::int)::timestamptz
        and (r.form_data ? 'eps' or r.form_data ? 'emergency_name' or r.form_data ? 'emergency_phone')
      returning r.id`;
    return c.json({ expired_drafts: expiredDrafts, expired_reservations: expiredReservations, reconciled, race_data_purged: purged.length });
  });

  // ---------- administración (Bearer ADMIN_API_KEY) ----------

  const intOrNull = (v: any) => (v == null || v === '' ? null : Number(v));
  const dateOrNull = (v: any) => (v ? new Date(v) : null);
  const textOrNull = (v: any, max: number) => (v == null || String(v).trim() === '' ? null : String(v).trim().slice(0, max));

  function promoFields(b: any) {
    const type = String(b.type ?? '');
    const value = Number(b.value);
    if (!['percent', 'fixed'].includes(type)) throw bad('type debe ser percent o fixed');
    if (!Number.isInteger(value) || value <= 0 || value > 1_000_000_000 || (type === 'percent' && value > 100)) throw bad('value inválido');
    const max = intOrNull(b.max_redemptions);
    if (max != null && (!Number.isInteger(max) || max <= 0 || max > 1_000_000)) throw bad('max_redemptions inválido');
    const perDoc = intOrNull(b.per_document_limit) ?? 1;
    if (!Number.isInteger(perDoc) || perDoc < 1 || perDoc > 100) throw bad('per_document_limit inválido');
    const minTotal = intOrNull(b.min_total_cents) ?? 0;
    if (!Number.isInteger(minTotal) || minTotal < 0 || minTotal > 1_000_000_000) throw bad('min_total_cents inválido');
    const appliesTo = Array.isArray(b.applies_to) ? b.applies_to.map(String) : [];
    if (appliesTo.length > 20 || appliesTo.some((d: string) => !/^[\w-]{1,20}$/.test(d))) throw bad('applies_to inválido');
    const doc = textOrNull(b.allowed_doc_number, 15)?.toUpperCase() ?? null;
    if (doc && !/^[0-9A-Z]{5,15}$/.test(doc)) throw bad('allowed_doc_number inválido');
    const from = dateOrNull(b.valid_from), until = dateOrNull(b.valid_until);
    if ((from && isNaN(from.getTime())) || (until && isNaN(until.getTime()))) throw bad('fecha inválida');
    if (from && until && from > until) throw bad('valid_from es posterior a valid_until');
    return {
      type, value, max_redemptions: max, per_document_limit: perDoc,
      valid_from: from, valid_until: until, min_total_cents: minTotal,
      applies_to: appliesTo, active: b.active !== false,
      allowed_doc_number: doc, note: textOrNull(b.note, 120),
    };
  }

  // Crea o actualiza un código (también personal: allowed_doc_number).
  app.post('/admin/promo-codes', async (c) => {
    await requireAdmin(c);
    const b = await readJson(c);
    const code = String(b.code ?? '').trim().toUpperCase();
    if (!/^[\w-]{3,32}$/.test(code)) throw bad('code inválido');
    const f = promoFields(b);
    const [row] = await sql`
      insert into promo_codes
        (event_id, code, type, value, max_redemptions, per_document_limit, valid_from, valid_until, min_total_cents,
         applies_to, active, allowed_doc_number, note, batch)
      values
        (${cfg.eventId}, ${code}, ${f.type}, ${f.value}, ${f.max_redemptions}, ${f.per_document_limit}, ${f.valid_from},
         ${f.valid_until}, ${f.min_total_cents}, ${sql.json(f.applies_to)}, ${f.active}, ${f.allowed_doc_number}, ${f.note},
         ${textOrNull(b.batch, 40)})
      on conflict (event_id, lower(code)) do update set
        type = excluded.type, value = excluded.value, max_redemptions = excluded.max_redemptions,
        per_document_limit = excluded.per_document_limit, valid_from = excluded.valid_from, valid_until = excluded.valid_until,
        min_total_cents = excluded.min_total_cents, applies_to = excluded.applies_to, active = excluded.active,
        allowed_doc_number = excluded.allowed_doc_number, note = excluded.note
      returning *`;
    return c.json(row, 201);
  });

  // Genera un lote de códigos únicos de un solo uso (o del cupo indicado).
  app.post('/admin/promo-codes/batch', async (c) => {
    await requireAdmin(c);
    const b = await readJson(c);
    const count = Number(b.count);
    if (!Number.isInteger(count) || count < 1 || count > 500) throw bad('count debe estar entre 1 y 500');
    const prefix = String(b.prefix ?? 'XR').trim().toUpperCase();
    if (!/^[A-Z0-9]{2,12}$/.test(prefix)) throw bad('prefix inválido (2 a 12 letras o números)');
    const f = promoFields({ ...b, max_redemptions: b.max_redemptions ?? 1, allowed_doc_number: null });
    const batch = textOrNull(b.batch, 40) ?? `${prefix}-${now().toISOString().slice(0, 19).replace(/[-:T]/g, '')}`;
    const rows = await sql.begin(async (tx: any) => {
      const out: any[] = [];
      let guard = 0;
      while (out.length < count && guard++ < count * 5) {
        const code = `${prefix}-${shortId(6)}`;
        const [row] = await tx`
          insert into promo_codes
            (event_id, code, type, value, max_redemptions, per_document_limit, valid_from, valid_until, min_total_cents,
             applies_to, active, note, batch)
          values
            (${cfg.eventId}, ${code}, ${f.type}, ${f.value}, ${f.max_redemptions}, ${f.per_document_limit}, ${f.valid_from},
             ${f.valid_until}, ${f.min_total_cents}, ${tx.json(f.applies_to)}, true, ${f.note}, ${batch})
          on conflict (event_id, lower(code)) do nothing
          returning code`;
        if (row) out.push(row.code);
      }
      return out;
    });
    return c.json({ batch, count: rows.length, codes: rows }, 201);
  });

  // Desactiva o reactiva un código y cambia su vencimiento, sin tocar lo demás.
  // valid_until: fecha ISO o null (sin vencimiento). Lo que ya se pagó con el código no cambia.
  app.patch('/admin/promo-codes/:code', async (c) => {
    await requireAdmin(c);
    const code = String(c.req.param('code') ?? '').trim();
    if (!/^[\w-]{3,32}$/.test(code)) throw bad('Código inválido');
    const b = await readJson(c);
    const set: any = {};
    if (b.active !== undefined) {
      if (typeof b.active !== 'boolean') throw bad('active debe ser true o false');
      set.active = b.active;
    }
    if (b.valid_until !== undefined) {
      const until = dateOrNull(b.valid_until);
      if (until && isNaN(until.getTime())) throw bad('Fecha de vencimiento inválida');
      set.valid_until = until;
    }
    if (!Object.keys(set).length) throw bad('Indica active o valid_until');
    const out = await sql.begin(async (tx: any) => {
      const [before] = await tx`
        select id, code, active, valid_until, valid_from from promo_codes
        where event_id = ${cfg.eventId} and lower(code) = ${code.toLowerCase()} for update`;
      if (!before) throw new ApiError(404, 'NOT_FOUND', 'Código no encontrado');
      if (set.valid_until && before.valid_from && set.valid_until < before.valid_from) {
        throw bad('El vencimiento no puede ser anterior al inicio de la vigencia del código');
      }
      const [row] = await tx`update promo_codes set ${tx(set)} where id = ${before.id} returning *`;
      await tx`insert into audit_log (registration_id, action, detail) values (null, 'promo_code_changed', ${tx.json({
        ip: clientIp(c), code: before.code,
        before: { active: before.active, valid_until: before.valid_until }, after: { active: row.active, valid_until: row.valid_until },
      })})`;
      return row;
    });
    return c.json(out);
  });

  // Lista de códigos con su uso.
  app.get('/admin/promo-codes', async (c) => {
    await requireAdmin(c);
    const batch = c.req.query('batch') || null;
    const rows = await sql`
      select pc.code, pc.type, pc.value, pc.max_redemptions, pc.redeemed_count, pc.overage_count, pc.valid_until,
             pc.applies_to, pc.active, pc.allowed_doc_number, pc.note, pc.batch, pc.created_at,
             (select count(*)::int from registrations r where r.promo_code_id = pc.id and r.status = 'draft') as applied_unpaid
      from promo_codes pc
      where pc.event_id = ${cfg.eventId} and (${batch}::text is null or pc.batch = ${batch})
      order by pc.created_at desc, pc.code
      limit 2000`;
    return c.json({ codes: rows });
  });

  // Libro de pagos: una fila por pago aprobado, para cruzar con el reporte de Wompi por referencia.
  app.get('/admin/ledger', async (c) => {
    await requireAdmin(c);
    const rows = await sql`
      select a.reference, a.gateway_tx_id, a.updated_at as paid_at, a.amount_cents, a.method_type, i.seq as installment,
             r.short_id, r.status as registration_status, r.plan, r.distance, r.category,
             r.base_cents, r.discount_cents, r.total_cents,
             p.full_name, p.doc_type, p.doc_number, p.email, p.whatsapp_e164, pc.code as promo_code
      from payment_attempts a
      join installments i on i.id = a.installment_id
      join registrations r on r.id = a.registration_id
      join participants p on p.id = r.participant_id
      left join promo_codes pc on pc.id = r.promo_code_id
      where r.event_id = ${cfg.eventId} and a.status = 'APPROVED' and r.is_test = ${testView(c)}
      order by a.updated_at`;
    return c.json({ payments: rows });
  });

  // Control: inscripciones cuyo estado no cuadra con lo cobrado y casos marcados para revisión.
  app.get('/admin/control', async (c) => {
    await requireAdmin(c);
    const rows = await sql`
      select r.short_id, r.status, r.total_cents, p.full_name, p.doc_number,
        coalesce((select sum(a.amount_cents) from payment_attempts a where a.registration_id = r.id and a.status = 'APPROVED'), 0)::int as collected_cents,
        coalesce((select sum(i.amount_cents) from installments i where i.registration_id = r.id and i.status = 'paid'), 0)::int as paid_installments_cents
      from registrations r join participants p on p.id = r.participant_id
      where r.event_id = ${cfg.eventId} and r.is_test = ${testView(c)}
      order by r.short_id`;
    const problemOf = (r: any): string | null => {
      if (r.collected_cents !== r.paid_installments_cents) return 'Lo cobrado no coincide con las cuotas marcadas como pagadas';
      if (r.status === 'paid' && r.collected_cents !== r.total_cents) return 'Pagada, pero el cobro no coincide con el total';
      if (r.status === 'reserved' && (r.collected_cents <= 0 || r.collected_cents >= r.total_cents)) return 'Reservada con cobro inconsistente';
      if (r.status === 'draft' && r.collected_cents > 0) return 'Borrador con dinero cobrado';
      return null;
    };
    const mismatches = rows.map((r: any) => ({ ...r, problem: problemOf(r) })).filter((r: any) => r.problem);
    // Reservas de inscripciones vencidas o canceladas: no son un error, pero es dinero que hay que tener identificado.
    const retained = rows.filter((r: any) => ['expired', 'cancelled'].includes(r.status) && r.collected_cents > 0 && !problemOf(r));
    const review = await sql`
      select l.at, l.action, r.short_id, l.detail
      from audit_log l left join registrations r on r.id = l.registration_id
      where l.action in ('duplicate_payment','amount_mismatch','voided_after_approved','payment_on_closed_registration','promo_over_limit','unknown_reference')
        and coalesce(r.is_test, false) = ${testView(c)}
      order by l.at desc limit 200`;
    return c.json({ ok: mismatches.length === 0 && review.length === 0, mismatches, retained, review });
  });

  app.get('/admin/summary', async (c) => {
    await requireAdmin(c);
    const test = testView(c);
    const byStatus = await sql`
      select status, count(*)::int as n from registrations
      where event_id = ${cfg.eventId} and is_test = ${test} group by status order by status`;
    const [money] = await sql`
      select coalesce(sum(a.amount_cents), 0)::bigint as collected_cents, count(*)::int as approved_payments
      from payment_attempts a join registrations r on r.id = a.registration_id
      where r.event_id = ${cfg.eventId} and a.status = 'APPROVED' and r.is_test = ${test}`;
    const [pending] = await sql`
      select coalesce(sum(i.amount_cents), 0)::bigint as receivable_cents
      from installments i join registrations r on r.id = i.registration_id
      where r.event_id = ${cfg.eventId} and r.status = 'reserved' and i.status = 'pending' and r.is_test = ${test}`;
    const byDistance = await sql`
      select coalesce(distance, 'sin elegir') as distance, count(*)::int as n from registrations
      where event_id = ${cfg.eventId} and status in ('reserved','paid') and is_test = ${test} group by 1 order by 1`;
    const [jersey] = await sql`
      select count(*) filter (where jersey_included)::int as included, count(*) filter (where jersey_included = false)::int as excluded
      from registrations where event_id = ${cfg.eventId} and status = 'paid' and is_test = ${test}`;
    return c.json({
      registrations: byStatus, by_distance: byDistance,
      collected_cents: Number(money.collected_cents), approved_payments: money.approved_payments,
      receivable_cents: Number(pending.receivable_cents),
      jersey_included: jersey.included, jersey_excluded: jersey.excluded,
      test_mode_available: Boolean(cfg.testModeKey),
    });
  });

  // ---------- inscripciones: listado, trazabilidad y pagos registrados a mano ----------

  app.get('/admin/registrations', async (c) => {
    await requireAdmin(c);
    const rows = await sql`
      select r.short_id, r.status, r.plan, r.distance, r.category, r.base_cents, r.discount_cents, r.total_cents,
             r.created_at, r.reserved_at, r.paid_at, r.updated_at, r.jersey_included, r.is_test,
             r.form_data->>'talla' as talla, r.terms_accepted_at, r.sensitive_consent_at,
             p.full_name, p.doc_type, p.doc_number, p.email, p.whatsapp_e164, p.consent_at, p.consent_version,
             to_char(p.birth_date, 'YYYY-MM-DD') as birth_date, p.sex,
             (extract(year from e.event_date)::int - extract(year from p.birth_date)::int) as category_age,
             pc.code as promo_code,
             coalesce((select sum(i.amount_cents) from installments i where i.registration_id = r.id and i.status = 'paid'), 0)::int as paid_cents,
             (select min(i.due_at) from installments i where i.registration_id = r.id and i.status = 'pending') as next_due_at
      from registrations r
      join participants p on p.id = r.participant_id
      join events e on e.id = r.event_id
      left join promo_codes pc on pc.id = r.promo_code_id
      where r.event_id = ${cfg.eventId} and r.is_test = ${testView(c)}
      order by r.created_at desc
      limit 5000`;
    return c.json({ registrations: rows });
  });

  const refParam = (c: any) => {
    const ref = String(c.req.param('ref') ?? '').toUpperCase();
    if (!/^[A-Z0-9]{4,16}$/.test(ref)) throw bad('Referencia de inscripción inválida');
    return ref;
  };

  // Trazabilidad completa de una inscripción: datos, autorizaciones, cuotas, pagos, mensajes y bitácora.
  app.get('/admin/registrations/:ref', async (c) => {
    await requireAdmin(c);
    const ref = refParam(c);
    const [reg] = await sql`select * from registrations where event_id = ${cfg.eventId} and short_id = ${ref}`;
    if (!reg) throw new ApiError(404, 'NOT_FOUND', 'Inscripción no encontrada');
    const [person] = await sql`
      select doc_type, doc_number, full_name, email, whatsapp_e164, consent_at, consent_version, created_at,
             to_char(birth_date, 'YYYY-MM-DD') as birth_date, sex
      from participants where id = ${reg.participant_id}`;
    const event = await getEvent(sql, reg.event_id);
    const installments = await sql`
      select seq, amount_cents, due_at, status, paid_at from installments where registration_id = ${reg.id} order by seq`;
    const payments = await sql`
      select reference, amount_cents, currency, status, gateway, gateway_tx_id, method_type, created_at, updated_at
      from payment_attempts where registration_id = ${reg.id} order by created_at`;
    const messages = await sql`
      select template, status, scheduled_at, sent_at, attempts, last_error, body
      from notifications_outbox where registration_id = ${reg.id} order by scheduled_at, created_at`;
    const history = await sql`select at, action, detail from audit_log where registration_id = ${reg.id} order by at, id`;
    const [promo] = reg.promo_code_id ? await sql`select code, type, value, batch from promo_codes where id = ${reg.promo_code_id}` : [null];
    return c.json({
      registration: {
        short_id: reg.short_id, status: reg.status, step: reg.step, plan: reg.plan, distance: reg.distance, category: reg.category,
        base_cents: reg.base_cents, discount_cents: reg.discount_cents, total_cents: reg.total_cents,
        created_at: reg.created_at, reserved_at: reg.reserved_at, paid_at: reg.paid_at, updated_at: reg.updated_at,
        is_test: reg.is_test, jersey_included: reg.jersey_included, form_data: reg.form_data,
        terms_accepted_at: reg.terms_accepted_at, terms_version: reg.terms_version, sensitive_consent_at: reg.sensitive_consent_at,
        category_age: person.birth_date ? categoryAge(person.birth_date, event.event_date_iso) : null,
      },
      participant: person, promo, installments, payments,
      distances: Object.keys(event.catalog).map((k) => ({ key: k, label: event.catalog[k]?.label ?? k })),
      event_year: Number(event.event_date_iso.slice(0, 4)),
      jersey_deadline_at: event.jersey_deadline_at ?? null,
      jersey_sizes: JERSEY_SIZES,
      // Los enlaces de los mensajes llevan una llave de acceso: no se muestran.
      messages: messages.map((m: any) => ({ ...m, body: String(m.body).replace(/#t=rt_[\w-]+/g, '#t=…') })),
      history,
    });
  });

  // Corrección de fecha de nacimiento, rama o distancia pedida por correo (también después de pagar).
  // La categoría se vuelve a calcular; el cambio y su motivo quedan en la bitácora.
  app.post('/admin/registrations/:ref/category', async (c) => {
    await requireAdmin(c);
    const ref = refParam(c);
    const body = await readJson(c);
    const note = textOrNull(body.note, 200);
    if (!note) throw bad('Escribe el motivo de la corrección (por ejemplo, el correo en que se pidió)');
    const t = now();
    const out = await sql.begin(async (tx: any) => {
      const [reg] = await tx`select * from registrations where event_id = ${cfg.eventId} and short_id = ${ref} for update`;
      if (!reg) throw new ApiError(404, 'NOT_FOUND', 'Inscripción no encontrada');
      if (!ACTIVE.includes(reg.status)) throw new ApiError(409, 'REGISTRATION_CLOSED', 'La inscripción ya no está activa');
      const event = await getEvent(tx, reg.event_id);
      const [person] = await tx`select * from participants where id = ${reg.participant_id} for update`;
      const before = { birth_date: isoDay(person.birth_date), sex: person.sex ?? null, distance: reg.distance, category: reg.category };
      const { birth, sex } = checkBirthData(body.birth_date ?? before.birth_date, body.sex ?? before.sex, t);
      const distance = body.distance != null && body.distance !== '' ? String(body.distance) : reg.distance;
      const entry = distance && hasOwn(event.catalog, distance) && Array.isArray(event.catalog[distance]?.categories)
        ? event.catalog[distance] : null;
      if (!entry) throw bad('Distancia inválida');
      const category = assignCategory(entry, { birth_date: birth, sex }, event.event_date_iso);
      const after = { birth_date: birth, sex, distance, category };
      if (JSON.stringify(after) === JSON.stringify(before)) throw bad('No hay cambios: los datos son los mismos');
      await tx`update participants set birth_date = ${birth}, sex = ${sex}, updated_at = ${t} where id = ${person.id}`;
      await tx`update registrations set distance = ${distance}, category = ${category}, updated_at = ${t} where id = ${reg.id}`;
      await tx`insert into audit_log (registration_id, action, detail)
        values (${reg.id}, 'category_corrected', ${tx.json({ ip: clientIp(c), before, after, note })})`;
      return after;
    });
    return c.json(out);
  });

  // Cesión del cupo pedida por correo (solo con pagos: reservada o pagada). El correo trae los datos del nuevo
  // corredor y su autorización de datos y aceptación del reglamento y los términos; la organización lo confirma.
  // La inscripción pasa al nuevo titular con su categoría; el anterior pierde el acceso y los dos reciben aviso.
  app.post('/admin/registrations/:ref/transfer', async (c) => {
    await requireAdmin(c);
    const ref = refParam(c);
    const body = await readJson(c);
    const t = now();
    const next = parsePerson(body, t);
    const note = textOrNull(body.note, 200);
    if (!note || note.length < 3) throw bad('Escribe el motivo de la cesión (por ejemplo, el correo en que se pidió)');
    if (body.authorization !== true) {
      throw bad('Confirma que el nuevo corredor envió por correo su autorización de datos y su aceptación del reglamento y los términos');
    }
    const out = await sql.begin(async (tx: any) => {
      const [reg] = await tx`select * from registrations where event_id = ${cfg.eventId} and short_id = ${ref} for update`;
      if (!reg) throw new ApiError(404, 'NOT_FOUND', 'Inscripción no encontrada');
      if (!['reserved', 'paid'].includes(reg.status)) {
        throw new ApiError(409, 'TRANSFER_NOT_ALLOWED', 'Solo se cede un cupo que ya tiene pagos (reservado o pagado).');
      }
      const event = await getEvent(tx, reg.event_id);
      const [before] = await tx`select * from participants where id = ${reg.participant_id}`;
      if (before.doc_type === next.docType && before.doc_number === next.docNumber) throw bad('El nuevo corredor es el mismo titular');

      // Talla: se conserva; solo cambia si aún no cerró el pedido de jerseys.
      const fd = reg.form_data ?? {};
      let talla = fd.talla ?? '';
      if (body.talla != null && String(body.talla).trim() !== '') {
        const wanted = String(body.talla).trim().toUpperCase();
        if (!JERSEY_SIZES.includes(wanted)) throw bad('Elige una talla de la lista');
        if (wanted !== talla && event.jersey_deadline_at && t > new Date(event.jersey_deadline_at)) {
          throw new ApiError(409, 'JERSEY_CLOSED', 'El pedido de jerseys ya cerró: la talla no se puede cambiar.');
        }
        talla = wanted;
      }

      let [person] = await tx`select * from participants where doc_type = ${next.docType} and doc_number = ${next.docNumber} for update`;
      if (person) {
        const [active] = await tx`
          select short_id from registrations
          where participant_id = ${person.id} and event_id = ${event.id} and status = any(${ACTIVE}) limit 1`;
        if (active) throw new ApiError(409, 'REGISTRATION_EXISTS', `Esa persona ya tiene una inscripción activa (${active.short_id}).`);
        if (reg.is_test) {
          const [real] = await tx`select 1 from registrations where participant_id = ${person.id} and not is_test limit 1`;
          if (real) throw new ApiError(409, 'TEST_DOC_IN_USE', 'Ese documento tiene una inscripción real. Usa otro número para la prueba.');
        }
        [person] = await tx`
          update participants
          set full_name = ${next.fullName}, email = ${next.email}, whatsapp_e164 = ${next.whatsapp}, birth_date = ${next.birth},
              sex = ${next.sex}, consent_at = ${t}, consent_version = ${POLICY_VERSION}, updated_at = ${t}
          where id = ${person.id} returning *`;
      } else {
        [person] = await tx`
          insert into participants
            (doc_type, doc_number, full_name, email, whatsapp_e164, birth_date, sex, consent_at, consent_version, created_at, updated_at)
          values (${next.docType}, ${next.docNumber}, ${next.fullName}, ${next.email}, ${next.whatsapp}, ${next.birth}, ${next.sex},
                  ${t}, ${POLICY_VERSION}, ${t}, ${t})
          returning *`;
      }

      const entry = reg.distance && hasOwn(event.catalog, reg.distance) ? event.catalog[reg.distance] : null;
      const category = entry ? assignCategory(entry, person, event.event_date_iso) : null;

      // Acceso: se anulan el token y los enlaces del titular anterior; el nuevo recibe su propio enlace.
      await tx`delete from link_tokens where registration_id = ${reg.id}`;
      const tokenExpiry = addDays(new Date(`${event.event_date_iso}T23:59:59-05:00`), 2);
      const [{ n }] = await tx`
        select count(*)::int + 1 as n from audit_log where registration_id = ${reg.id} and action = 'registration_transferred'`;
      await tx`
        update registrations
        set participant_id = ${person.id}, category = ${category}, form_data = ${tx.json(talla ? { talla } : {})},
            sensitive_consent_at = null, terms_accepted_at = ${t}, terms_version = ${TERMS_VERSION},
            resume_token_hash = ${await sha256Hex(randomToken())}, token_expires_at = ${tokenExpiry}, updated_at = ${t}
        where id = ${reg.id}`;
      const linkToken = await mintLinkToken(tx, reg.id, tokenExpiry, t);
      const mctx = { name: person.full_name, eventName: event.name, link: `${cfg.siteUrl}/inscripcion.html#t=${linkToken}` };

      // Los recordatorios del saldo pasan al nuevo titular.
      await cancelPending(tx, reg.id, ['balance_', 'draft_']);
      const [pending] = await tx`
        select * from installments where registration_id = ${reg.id} and status = 'pending' order by seq limit 1`;
      const due: Date | null = pending ? (pending.due_at ?? addDays(t, 7)) : null;
      if (pending && reg.status === 'reserved') await enqueueBalanceReminders(tx, reg.id, person.whatsapp_e164, event, pending, mctx, t, `:x${n}`);
      await enqueue(tx, {
        registrationId: reg.id, to: person.whatsapp_e164, template: 'transfer_received',
        body: templates.transfer_received(mctx, category, pending ? pending.amount_cents : null, due), scheduledAt: t, dedupeKey: `xfer:${reg.id}:${n}:in`,
      });
      await enqueue(tx, {
        registrationId: reg.id, to: before.whatsapp_e164, template: 'transfer_done',
        body: templates.transfer_done({ name: before.full_name, eventName: event.name, link: '' }), scheduledAt: t, dedupeKey: `xfer:${reg.id}:${n}:out`,
      });
      const who = (p: any) => ({ participant_id: p.id, full_name: p.full_name, doc_type: p.doc_type, doc_number: p.doc_number });
      await tx`insert into audit_log (registration_id, action, detail) values (${reg.id}, 'registration_transferred', ${tx.json({
        ip: clientIp(c), note, authorization: 'correo', policy_version: POLICY_VERSION, terms_version: TERMS_VERSION,
        before: { ...who(before), category: reg.category }, after: { ...who(person), category },
      })})`;
      return { short_id: reg.short_id, full_name: person.full_name, category };
    });
    pingN8n();
    return c.json(out);
  });

  // Pago recibido por fuera de la pasarela (QR, transferencia, efectivo): se registra con el número del
  // comprobante y sigue el mismo camino que un pago aprobado por la pasarela.
  app.post('/admin/registrations/:ref/payments', async (c) => {
    await requireAdmin(c);
    const ref = refParam(c);
    const body = await readJson(c);
    const method = String(body.method ?? '').toUpperCase();
    if (!['QR', 'TRANSFERENCIA', 'EFECTIVO', 'OTRO'].includes(method)) throw bad('Medio de pago inválido');
    const receipt = String(body.receipt ?? '').trim();
    if (!/^[\w\-./# ]{3,60}$/.test(receipt)) throw bad('Escribe el número del comprobante (3 a 60 letras o números)');
    const amount = Number(body.amount_cents);
    const note = textOrNull(body.note, 200);
    const t = now();
    const out = await sql.begin(async (tx: any) => {
      const [reg] = await tx`select * from registrations where event_id = ${cfg.eventId} and short_id = ${ref} for update`;
      if (!reg) throw new ApiError(404, 'NOT_FOUND', 'Inscripción no encontrada');
      if (!['draft', 'reserved'].includes(reg.status)) throw new ApiError(409, 'INSTALLMENT_NOT_PAYABLE', 'La inscripción no tiene pagos pendientes');
      if (!reg.plan) throw bad('La inscripción aún no tiene plan de pago: la persona debe elegirlo en el formulario.');
      const [inst] = await tx`
        select * from installments where registration_id = ${reg.id} and status = 'pending' order by seq limit 1 for update`;
      if (!inst) throw new ApiError(409, 'INSTALLMENT_NOT_PAYABLE', 'La inscripción no tiene pagos pendientes');
      if (!Number.isInteger(amount) || amount !== inst.amount_cents) {
        throw bad(`El valor debe ser exactamente ${formatCop(inst.amount_cents)} (cuota ${inst.seq})`);
      }
      const [used] = await tx`
        select 1 from payment_attempts where lower(gateway_tx_id) = ${receipt.toLowerCase()} and status = 'APPROVED' limit 1`;
      if (used) throw new ApiError(409, 'RECEIPT_USED', 'Ese comprobante ya está registrado en otro pago.');
      const event = await getEvent(tx, reg.event_id);
      const [{ n }] = await tx`select count(*)::int as n from payment_attempts where installment_id = ${inst.id}`;
      const reference = `${event.ref_prefix}-${reg.short_id}-C${inst.seq}-M${n + 1}`;
      await tx`
        insert into payment_attempts (reference, registration_id, installment_id, amount_cents, currency, expires_at, gateway, created_at, updated_at)
        values (${reference}, ${reg.id}, ${inst.id}, ${inst.amount_cents}, ${event.currency}, ${t}, 'manual', ${t}, ${t})`;
      await tx`insert into audit_log (registration_id, action, detail)
        values (${reg.id}, 'manual_payment', ${tx.json({ ip: clientIp(c), method, receipt, amount_cents: amount, reference, note })})`;
      const result = await applyTransactionUpdate(tx, {
        reference, txId: receipt, status: 'APPROVED', amountInCents: amount, currency: event.currency, methodType: method, source: 'manual',
      }, { now: t, siteUrl: cfg.siteUrl });
      return { reference, result };
    });
    pingN8n();
    return c.json(out, 201);
  });

  // Códigos personales para una lista de documentos: uno por documento, de un solo uso.
  app.post('/admin/promo-codes/personal', async (c) => {
    await requireAdmin(c);
    const body = await readJson(c);
    const raw: any[] = Array.isArray(body.docs) ? body.docs : [];
    const docs = [...new Set(raw.map((d) => String(d ?? '').trim().toUpperCase().replace(/[.\s-]/g, '')).filter(Boolean))];
    if (!docs.length) throw bad('Agrega al menos un número de documento');
    if (docs.length > 1000) throw bad('Máximo 1000 documentos por carga');
    const invalid = docs.filter((d) => !/^[0-9A-Z]{5,15}$/.test(d));
    if (invalid.length) throw bad(`Documentos inválidos: ${invalid.slice(0, 5).join(', ')}${invalid.length > 5 ? '…' : ''}`);
    const prefix = String(body.prefix ?? 'P').trim().toUpperCase();
    if (!/^[A-Z0-9]{1,12}$/.test(prefix)) throw bad('Prefijo inválido (1 a 12 letras o números)');
    const f = promoFields({ ...body, max_redemptions: 1, per_document_limit: 1, allowed_doc_number: null });
    const batch = textOrNull(body.batch, 40) ?? `LISTA-${now().toISOString().slice(0, 10)}`;
    const result = await sql.begin(async (tx: any) => {
      // Volver a cargar la misma lista en el mismo lote no duplica códigos.
      const existing = await tx`
        select allowed_doc_number from promo_codes
        where event_id = ${cfg.eventId} and batch = ${batch} and allowed_doc_number = any(${docs})`;
      const skip = new Set(existing.map((r: any) => r.allowed_doc_number));
      const created: any[] = [];
      for (const doc of docs) {
        if (skip.has(doc)) continue;
        for (let i = 0; i < 5; i++) {
          const [row] = await tx`
            insert into promo_codes
              (event_id, code, type, value, max_redemptions, per_document_limit, valid_from, valid_until, min_total_cents,
               applies_to, active, allowed_doc_number, note, batch)
            values
              (${cfg.eventId}, ${`${prefix}-${shortId(6)}`}, ${f.type}, ${f.value}, 1, 1, ${f.valid_from},
               ${f.valid_until}, ${f.min_total_cents}, ${tx.json(f.applies_to)}, true, ${doc}, ${f.note}, ${batch})
            on conflict (event_id, lower(code)) do nothing
            returning code, allowed_doc_number`;
          if (row) { created.push(row); break; }
        }
      }
      return { created, skipped: [...skip] };
    });
    return c.json({ batch, count: result.created.length, codes: result.created, skipped: result.skipped }, 201);
  });

  // Borra todas las inscripciones de prueba y lo que dependía de ellas; devuelve a los códigos sus usos.
  app.delete('/admin/test-data', async (c) => {
    await requireAdmin(c);
    const out = await sql.begin(async (tx: any) => {
      const regs = await tx`select id, participant_id from registrations where event_id = ${cfg.eventId} and is_test`;
      if (!regs.length) return { registrations: 0, participants: 0 };
      const ids = regs.map((r: any) => r.id);
      const moved = await tx`
        select detail->'before'->>'participant_id' as pid from audit_log
        where registration_id = any(${ids}::uuid[]) and action = 'registration_transferred'`;
      const used = await tx`select promo_code_id, over_limit from promo_redemptions where registration_id = any(${ids}::uuid[])`;
      for (const u of used) {
        if (u.over_limit) await tx`update promo_codes set overage_count = greatest(overage_count - 1, 0) where id = ${u.promo_code_id}`;
        else await tx`update promo_codes set redeemed_count = greatest(redeemed_count - 1, 0) where id = ${u.promo_code_id}`;
      }
      await tx`delete from promo_redemptions where registration_id = any(${ids}::uuid[])`;
      await tx`delete from payment_attempts where registration_id = any(${ids}::uuid[])`;
      await tx`delete from audit_log where registration_id = any(${ids}::uuid[])`;
      await tx`delete from registrations where id = any(${ids}::uuid[])`;
      const pids = [...new Set([...regs.map((r: any) => r.participant_id), ...moved.map((m: any) => m.pid).filter(Boolean)])];
      const orphans = await tx`
        select p.id from participants p
        where p.id = any(${pids}::uuid[]) and not exists (select 1 from registrations r where r.participant_id = p.id)`;
      const oids = orphans.map((r: any) => r.id);
      if (oids.length) {
        await tx`delete from recovery_codes where participant_id = any(${oids}::uuid[])`;
        await tx`delete from participants where id = any(${oids}::uuid[])`;
      }
      return { registrations: ids.length, participants: oids.length };
    });
    return c.json(out);
  });

  return app;
}
