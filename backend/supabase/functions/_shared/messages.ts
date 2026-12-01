// Plantillas de WhatsApp y cola de salida (outbox).
// La API escribe el texto final; n8n solo entrega.

import { addDays, addHours, bogotaDayKey, contactDayOnOrBefore, formatCop, formatDateBogota, nextContactSlot } from './util.ts';

type Ctx = { name: string; eventName: string; link: string };

// Solo el primer nombre, y corto: el texto lo escribe quien se inscribe.
export const first = (fullName: string) => fullName.trim().split(/\s+/)[0].slice(0, 20);

export const templates = {
  draft_reminder: (c: Ctx) =>
    `Hola ${first(c.name)}, tu inscripción a *${c.eventName}* quedó a medias.\n\nRetómala donde la dejaste:\n${c.link}`,
  reserved: (c: Ctx, paid: number, balance: number, due: Date) =>
    `¡Listo, ${first(c.name)}! Recibimos tu reserva de *${formatCop(paid)}* para *${c.eventName}*.\n\nSaldo: *${formatCop(balance)}*\nFecha límite: *${formatDateBogota(due)}*\n\nPuedes pagarlo cuando quieras aquí:\n${c.link}`,
  balance_reminder: (c: Ctx, balance: number, due: Date, daysLeft: number) =>
    `Hola ${first(c.name)}, ${daysLeft === 0 ? '*hoy vence*' : daysLeft === 1 ? '*mañana vence*' : `faltan *${daysLeft} días* para`} el saldo de tu inscripción a *${c.eventName}*.\n\nSaldo: *${formatCop(balance)}*\nFecha límite: *${formatDateBogota(due)}*\n\nPágalo aquí:\n${c.link}`,
  balance_overdue: (c: Ctx, balance: number, graceEnd: Date) =>
    `Hola ${first(c.name)}, el saldo de *${formatCop(balance)}* de tu inscripción a *${c.eventName}* está vencido.\n\nTu cupo se libera el *${formatDateBogota(graceEnd)}* si no registramos el pago:\n${c.link}`,
  paid_full: (c: Ctx, total: number) =>
    `¡Inscripción confirmada, ${first(c.name)}! Recibimos el pago completo de *${formatCop(total)}* para *${c.eventName}*.\n\nTu comprobante y tus datos están aquí:\n${c.link}`,
  payment_failed: (c: Ctx) =>
    `Hola ${first(c.name)}, tu pago para *${c.eventName}* no fue aprobado. No se hizo ningún cobro.\n\nPuedes intentarlo de nuevo aquí:\n${c.link}`,
  reservation_expired: (c: Ctx) =>
    `Hola ${first(c.name)}, el plazo para pagar el saldo de tu inscripción a *${c.eventName}* terminó y el cupo fue liberado. Si necesitas ayuda, responde este mensaje.`,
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
export const TRANSACTIONAL_TEMPLATES = ['otp', 'reserved', 'paid_full', 'payment_failed'];

const DAY_MS = 86_400_000;

/**
 * Recordatorios del saldo: 7, 3 y 1 día antes, el día del vencimiento y 24 h después. Cumplen la
 * franja de la Ley 2300 de 2023 y llegan como máximo uno por día: un aviso previo que cae en domingo
 * o festivo se adelanta al día permitido anterior (nunca después del vencimiento) y, si dos quedan el
 * mismo día, se conserva el más cercano al vencimiento con los días restantes ya recalculados.
 */
export function balanceSchedule(now: Date, due: Date): { key: string; at: Date; daysLeft: number }[] {
  const dueDay = Date.parse(bogotaDayKey(due));
  const plan: { key: string; at: Date; daysLeft: number }[] = [7, 3, 1, 0].map((n) => {
    const at = contactDayOnOrBefore(addDays(due, -n), 9);
    return { key: `d${n}`, at, daysLeft: Math.round((dueDay - Date.parse(bogotaDayKey(at))) / DAY_MS) };
  });
  plan.push({ key: 'overdue', at: nextContactSlot(addHours(due, 24)), daysLeft: -1 });
  const byDay = new Map<string, { key: string; at: Date; daysLeft: number }>();
  for (const p of plan) byDay.set(bogotaDayKey(p.at), p);
  return [...byDay.values()].filter((p) => p.at.getTime() > now.getTime());
}
