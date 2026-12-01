// Utilidades sin dependencias: corren igual en Deno (Supabase Edge) y en Node 20+.

const encoder = new TextEncoder();

export class ApiError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(input));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Comparación en tiempo constante. */
export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export function randomToken(bytes = 32): string {
  const buf = crypto.getRandomValues(new Uint8Array(bytes));
  let bin = '';
  for (const b of buf) bin += String.fromCharCode(b);
  return 'rt_' + btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export const SHORT_ALPHABET = 'ABCDEFGHJKMNPQRSTVWXYZ23456789'; // sin 0/O, 1/I/L, U
export function shortId(len = 8): string {
  const buf = crypto.getRandomValues(new Uint8Array(len));
  let out = '';
  for (const b of buf) out += SHORT_ALPHABET[b % SHORT_ALPHABET.length];
  return out;
}

export function otp6(): string {
  const n = crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000;
  return String(n).padStart(6, '0');
}

/** Normaliza a E.164. Un número de 10 dígitos que empieza por 3 se asume celular colombiano. */
export function normalizePhone(raw: unknown): string {
  const s = String(raw ?? '').trim();
  const digits = s.replace(/\D/g, '');
  if (/^3\d{9}$/.test(digits)) return '+57' + digits;
  if (/^573\d{9}$/.test(digits)) return '+' + digits;
  if (s.startsWith('+') && /^\d{8,15}$/.test(digits)) return '+' + digits;
  throw new ApiError(422, 'VALIDATION_ERROR', 'Número de WhatsApp inválido');
}

export function formatCop(cents: number): string {
  const pesos = Math.round(cents / 100);
  return '$' + String(pesos).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

export const BOGOTA_OFFSET_H = -5; // Colombia no tiene horario de verano
export const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

export function toBogota(d: Date): Date {
  return new Date(d.getTime() + BOGOTA_OFFSET_H * 3600_000);
}

/** "3 de abril" en hora de Bogotá. */
export function formatDateBogota(d: Date): string {
  const b = toBogota(d);
  return `${b.getUTCDate()} de ${MONTHS[b.getUTCMonth()]}`;
}

/** Fecha dada, a una hora local de Bogotá. */
export function atBogotaHour(d: Date, hour: number): Date {
  const b = toBogota(d);
  return new Date(Date.UTC(b.getUTCFullYear(), b.getUTCMonth(), b.getUTCDate(), hour - BOGOTA_OFFSET_H, 0, 0));
}

/** "2027-03-28": día calendario en Bogotá. */
export function bogotaDayKey(d: Date): string {
  return toBogota(d).toISOString().slice(0, 10);
}

// ---------- Ley 2300 de 2023 ("Dejen de fregar") ----------
// Cobranza y mensajes comerciales: lunes a viernes de 7:00 a 19:00 y sábados de 8:00 a 15:00;
// nunca domingos ni festivos, y como máximo un contacto al día. La franja usada aquí es más corta
// (8:00–18:00 y 8:00–14:00) para que la entrega de n8n, que tarda unos minutos, no quede por fuera.
// Las confirmaciones de pago y lo que la persona pide (el código de acceso) no tienen esa limitación.
export const CONTACT_HOURS = { weekday: [8, 18], saturday: [8, 14] } as const;

/** Domingo de Pascua (algoritmo anónimo gregoriano), a medianoche UTC. */
export function easterSunday(year: number): Date {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100;
  const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(Date.UTC(year, month - 1, day));
}

const holidayCache = new Map<number, Set<string>>();

/**
 * Festivos nacionales de Colombia como "AAAA-MM-DD": Ley 51 de 1983 (Ley Emiliani, que pasa varios
 * al lunes siguiente) y Ley 2578 de 2026 (9 de julio, Virgen de Chiquinquirá, también trasladable).
 */
export function colombianHolidays(year: number): Set<string> {
  const cached = holidayCache.get(year);
  if (cached) return cached;
  const DAY = 86_400_000;
  const on = (m: number, d: number) => new Date(Date.UTC(year, m - 1, d));
  const plus = (d: Date, n: number) => new Date(d.getTime() + n * DAY);
  const nextMonday = (d: Date) => plus(d, (8 - d.getUTCDay()) % 7);
  const key = (d: Date) => d.toISOString().slice(0, 10);
  const out = new Set<string>();
  for (const [m, d] of [[1, 1], [5, 1], [7, 20], [8, 7], [12, 8], [12, 25]]) out.add(key(on(m, d)));
  const movable = [[1, 6], [3, 19], [6, 29], [8, 15], [10, 12], [11, 1], [11, 11]];
  if (year >= 2026) movable.push([7, 9]);
  for (const [m, d] of movable) out.add(key(nextMonday(on(m, d))));
  const easter = easterSunday(year);
  for (const n of [-3, -2, 43, 64, 71]) out.add(key(plus(easter, n))); // Jueves y Viernes Santo, Ascensión, Corpus, Sagrado Corazón
  holidayCache.set(year, out);
  return out;
}

export function isColombianHoliday(d: Date): boolean {
  const b = toBogota(d);
  return colombianHolidays(b.getUTCFullYear()).has(b.toISOString().slice(0, 10));
}

/** ¿Se puede enviar un mensaje de cobro o comercial en este instante? */
export function inContactWindow(d: Date): boolean {
  const b = toBogota(d);
  const wd = b.getUTCDay();
  if (wd === 0 || isColombianHoliday(d)) return false;
  const [from, to] = wd === 6 ? CONTACT_HOURS.saturday : CONTACT_HOURS.weekday;
  const h = b.getUTCHours() + b.getUTCMinutes() / 60;
  return h >= from && h < to;
}

/** Primer instante permitido a partir de d (d incluido). */
export function nextContactSlot(d: Date): Date {
  let cur = d;
  for (let i = 0; i < 40; i++) {
    if (inContactWindow(cur)) return cur;
    const b = toBogota(cur);
    const wd = b.getUTCDay();
    const from = (wd === 6 ? CONTACT_HOURS.saturday : CONTACT_HOURS.weekday)[0];
    if (wd !== 0 && !isColombianHoliday(cur) && b.getUTCHours() < from) return atBogotaHour(cur, from);
    cur = atBogotaHour(addDays(cur, 1), 0);
  }
  return cur;
}

/** El día de d, o el día permitido anterior más cercano, a la hora dada: para avisos que no deben llegar tarde. */
export function contactDayOnOrBefore(d: Date, hour: number): Date {
  let cur = atBogotaHour(d, hour);
  for (let i = 0; i < 40 && !inContactWindow(cur); i++) cur = atBogotaHour(addDays(cur, -1), hour);
  return cur;
}

export function addHours(d: Date, h: number): Date {
  return new Date(d.getTime() + h * 3600_000);
}
export function addDays(d: Date, n: number): Date {
  return addHours(d, n * 24);
}
