// Plantillas de WhatsApp y cola de salida (outbox).
// La API escribe el texto final; n8n solo entrega.

import { addDays, addHours, bogotaDayKey, contactDayOnOrBefore, formatCop, formatDateBogota, nextContactSlot } from './util.ts';

type Ctx = { name: string; eventName: string; link: string };

// Solo el primer nombre, y corto: el texto lo escribe quien se inscribe.
export const first = (fullName: string) => fullName.trim().split(/\s+/)[0].slice(0, 20);

export const templates = {
  draft_reminder: (c: Ctx) =>
    `Hola ${first(c.name)}, tu inscripción a *${c.eventName}* quedó a medias.\n\nRetómala donde la dejaste:\n${c.link}`,
  // jerseyBy: fin de inscripciones con jersey (si aplica). El saldo se puede pagar hasta `due`, ya sin jersey.
  reserved: (c: Ctx, paid: number, balance: number, due: Date, jerseyBy: Date | null = null) =>
    `¡Listo, ${first(c.name)}! Recibimos tu reserva de *${formatCop(paid)}* para *${c.eventName}*.\n\nSaldo: *${formatCop(balance)}*\n` +
    (jerseyBy
      ? `Para recibir tu jersey, págalo a más tardar el *${formatDateBogota(jerseyBy)}*.\nÚltimo plazo, ya sin jersey: *${formatDateBogota(due)}*`
      : `Fecha límite: *${formatDateBogota(due)}*`) +
    `\n\nPuedes pagarlo cuando quieras aquí:\n${c.link}`,
  // phase: 'jersey' antes del cierre del jersey (due = ese cierre), 'final' después de él, 'plain' sin jersey de por medio.
  balance_reminder: (c: Ctx, balance: number, due: Date, daysLeft: number, phase: 'jersey' | 'final' | 'plain' = 'plain') => {
    if (phase === 'jersey') {
      const lead = daysLeft === 0 ? '*hoy* es el último día' : daysLeft === 1 ? '*mañana* es el último día' : `te quedan *${daysLeft} días*`;
      return `Hola ${first(c.name)}, ${lead} para pagar el saldo de tu inscripción a *${c.eventName}* con jersey incluido.\n\nSaldo: *${formatCop(balance)}*\nCon jersey hasta: *${formatDateBogota(due)}*\n\nPágalo aquí:\n${c.link}`;
    }
    const when = daysLeft === 0 ? '*hoy vence*' : daysLeft === 1 ? '*mañana vence*' : `faltan *${daysLeft} días* para`;
    return `Hola ${first(c.name)}, ${when} el saldo de tu inscripción a *${c.eventName}*.` +
      (phase === 'final' ? ' Ya no incluye jersey, pero conservas tu cupo si lo pagas a tiempo.' : '') +
      `\n\nSaldo: *${formatCop(balance)}*\nFecha límite: *${formatDateBogota(due)}*\n\nPágalo aquí:\n${c.link}`;
  },
  balance_jersey_closed: (c: Ctx, balance: number, due: Date) =>
    `Hola ${first(c.name)}, cerró el plazo para pagar el saldo con jersey incluido. Tu cupo sigue reservado: puedes pagar el saldo de *${formatCop(balance)}* hasta el *${formatDateBogota(due)}*, ya sin jersey.\n\nPágalo aquí:\n${c.link}`,
  balance_overdue: (c: Ctx, balance: number, graceEnd: Date) =>
    `Hola ${first(c.name)}, el saldo de *${formatCop(balance)}* de tu inscripción a *${c.eventName}* está vencido.\n\nTu cupo se libera el *${formatDateBogota(graceEnd)}* si no registramos el pago:\n${c.link}`,
  paid_full: (c: Ctx, total: number, jersey: boolean | null = null) =>
    `¡Inscripción confirmada, ${first(c.name)}! Recibimos el pago completo de *${formatCop(total)}* para *${c.eventName}*.` +
    (jersey === false ? '\n\nTu inscripción no incluye jersey: el pago se completó después del cierre del jersey.' : '') +
    `\n\nTu comprobante y tus datos están aquí:\n${c.link}`,
  payment_failed: (c: Ctx) =>
    `Hola ${first(c.name)}, tu pago para *${c.eventName}* no fue aprobado. No se hizo ningún cobro.\n\nPuedes intentarlo de nuevo aquí:\n${c.link}`,
  reservation_expired: (c: Ctx) =>
    `Hola ${first(c.name)}, el plazo para pagar el saldo de tu inscripción a *${c.eventName}* terminó y el cupo fue liberado. Según los términos de inscripción, el valor pagado no es reembolsable. Si necesitas ayuda, responde este mensaje.`,
  // Cesión del cupo pedida por correo: al nuevo titular y al anterior.
  transfer_received: (c: Ctx, category: string | null, balance: number | null, due: Date | null) =>
    `Hola ${first(c.name)}, la organización de *${c.eventName}* te asignó el cupo que te cedieron.` +
    (category ? `\n\nCategoría: *${category}*` : '') +
    (balance && due ? `\nSaldo pendiente: *${formatCop(balance)}*, hasta el *${formatDateBogota(due)}*` : '') +
    `\n\nRevisa tus datos y completa tu inscripción aquí:\n${c.link}`,
  transfer_done: (c: Ctx) =>
    `Hola ${first(c.name)}, hicimos la cesión de tu cupo en *${c.eventName}* que pediste por correo. ` +
    `Desde ahora la inscripción es de la persona que indicaste y tus enlaces anteriores ya no funcionan.`,
  otp: (code: string, eventName: string) =>
    `Tu código para retomar la inscripción a *${eventName}* es *${code}*. Vence en 10 minutos. Si no lo pediste, ignora este mensaje.`,
};

export type OutboxRow = {
  registrationId: string | null;
  to: string;
  template: string;
  body: string;
  scheduledAt: Date;
  dedupeKey: string;
};

export async function enqueue(tx: any, row: OutboxRow): Promise<void> {
  await tx`
    insert into notifications_outbox (registration_id, to_e164, template, body, scheduled_at, dedupe_key)
    values (${row.registrationId}, ${row.to}, ${row.template}, ${row.body}, ${row.scheduledAt}, ${row.dedupeKey})
    on conflict (dedupe_key) do nothing`;
}

/** Cancela mensajes pendientes de una inscripción cuya plantilla empieza por alguno de los prefijos. */
export async function cancelPending(tx: any, registrationId: string, prefixes: string[]): Promise<void> {
  for (const p of prefixes) {
    await tx`
      update notifications_outbox set status = 'cancelled'
      where registration_id = ${registrationId} and status = 'pending' and template like ${p + '%'}`;
  }
}

/**
 * Mensajes que confirman una transacción o que la persona pidió (su código de acceso). La Ley 2300
 * de 2023 (art. 8) no les aplica la franja horaria; todos los demás se entregan solo dentro de ella.
 */
export const TRANSACTIONAL_TEMPLATES = ['otp', 'reserved', 'paid_full', 'payment_failed', 'transfer_received', 'transfer_done'];

const DAY_MS = 86_400_000;

export type Reminder = { key: string; at: Date; daysLeft: number; kind: 'jersey' | 'jersey_closed' | 'final' | 'plain' | 'overdue' };

/**
 * Recordatorios del saldo, en la franja de la Ley 2300 de 2023 y como máximo uno por día. Un aviso
 * previo que cae en domingo o festivo se adelanta al día permitido anterior (nunca después del plazo).
 *
 * Sin cierre de jersey (o si ya pasó): 7, 3 y 1 día antes del vencimiento, el mismo día y 24 h después.
 * Con cierre de jersey futuro: 7, 3 y 1 día antes del cierre y ese día (para incluir el jersey), un aviso
 * de que el jersey cerró, 3 y 1 día antes del vencimiento final y ese día (ya sin jersey), y 24 h después.
 * Si dos caen el mismo día, queda el más tardío, con los días restantes ya recalculados.
 */
export function balanceSchedule(now: Date, due: Date, jerseyBy: Date | null = null): Reminder[] {
  const daysTo = (at: Date, target: Date) => Math.round((Date.parse(bogotaDayKey(target)) - Date.parse(bogotaDayKey(at))) / DAY_MS);
  const before = (target: Date, n: number) => contactDayOnOrBefore(addDays(target, -n), 9);
  const items: Reminder[] = [];
  const jersey = jerseyBy && jerseyBy.getTime() > now.getTime() && jerseyBy.getTime() < due.getTime() ? jerseyBy : null;
  if (jersey) {
    for (const n of [7, 3, 1, 0]) {
      const at = before(jersey, n);
      items.push({ key: `j${n}`, at, daysLeft: daysTo(at, jersey), kind: 'jersey' });
    }
    const closed = nextContactSlot(addHours(jersey, 1));
    items.push({ key: 'jclosed', at: closed, daysLeft: daysTo(closed, due), kind: 'jersey_closed' });
  }
  const finalKind = jerseyBy && jerseyBy.getTime() < due.getTime() ? 'final' : 'plain';
  for (const n of finalKind === 'final' ? [3, 1, 0] : [7, 3, 1, 0]) {
    const at = before(due, n);
    if (finalKind === 'final' && at.getTime() <= jerseyBy!.getTime()) continue;
    items.push({ key: `d${n}`, at, daysLeft: daysTo(at, due), kind: finalKind });
  }
  items.push({ key: 'overdue', at: nextContactSlot(addHours(due, 24)), daysLeft: -1, kind: 'overdue' });
  items.sort((a, b) => a.at.getTime() - b.at.getTime());
  const byDay = new Map<string, Reminder>();
  for (const p of items) byDay.set(bogotaDayKey(p.at), p);
  return [...byDay.values()].filter((p) => p.at.getTime() > now.getTime());
}
