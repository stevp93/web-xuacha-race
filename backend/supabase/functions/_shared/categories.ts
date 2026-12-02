// Categoría por rama y edad.
//
// La categoría no se elige: la asigna el servidor con la rama y la fecha de nacimiento de la persona.
// La edad que cuenta es la que cumple en el año del evento (año del evento menos año de nacimiento),
// como en los reglamentos de la UCI. Para inscribirse hay que tener 18 años cumplidos el día de la
// inscripción (quien acepta los términos y autoriza sus datos debe ser mayor de edad).
//
// Los rangos salen del nombre de cada categoría del catálogo del evento:
//   «Open Femenino (18-29)», «Master A Masculino (30-39)», «Master C Masculino (50+)», «Femenino».
// Rama: «Femenino»/«Masculino» en el nombre (sin rama, la categoría es mixta).
// Edad: «(18-29)» o «18 a 29» es un rango cerrado; «(50+)» es de 50 en adelante; sin números, cualquier edad.

import { ApiError } from './util.ts';

export type Sex = 'F' | 'M';
export const SEXES: readonly Sex[] = ['F', 'M'];
export const MIN_AGE = 18;
const OLDEST_YEAR = 1920;

/** Fecha AAAA-MM-DD que existe en el calendario (rechaza 2001-02-30). */
export function parseBirthDate(v: unknown): string | null {
  const s = String(v ?? '').trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return s;
}

/** Fecha de la base (Date a medianoche UTC o texto) como AAAA-MM-DD. */
export function isoDay(v: unknown): string | null {
  if (v instanceof Date) return isNaN(v.getTime()) ? null : v.toISOString().slice(0, 10);
  const s = String(v ?? '');
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null;
}

/** Día calendario en Colombia (UTC-5, sin horario de verano). */
export function bogotaDay(t: Date): string {
  return new Date(t.getTime() - 5 * 3600_000).toISOString().slice(0, 10);
}

/** Años cumplidos en un día dado. */
export function ageOn(birth: string, day: string): number {
  const [by, bm, bd] = birth.split('-').map(Number);
  const [y, m, d] = day.split('-').map(Number);
  return y - by - (m < bm || (m === bm && d < bd) ? 1 : 0);
}

/** Edad para la categoría: la que cumple en el año del evento. */
export function categoryAge(birth: string, eventDate: string): number {
  return Number(eventDate.slice(0, 4)) - Number(birth.slice(0, 4));
}

/** Rama y rango de edad que declara el nombre de una categoría. */
export function parseCategory(label: string): { sex: Sex | null; min: number; max: number } {
  const sex: Sex | null = /femenin|mujer/i.test(label) ? 'F' : /masculin|hombre/i.test(label) ? 'M' : null;
  const range = /(\d{1,3})\s*(?:-|–|a)\s*(\d{1,3})/.exec(label);
  const plus = /(\d{1,3})\s*\+/.exec(label);
  if (range) return { sex, min: Number(range[1]), max: Number(range[2]) };
  if (plus) return { sex, min: Number(plus[1]), max: Infinity };
  return { sex, min: 0, max: Infinity };
}

/**
 * Categoría que corresponde a la rama y la edad, o null si ninguna aplica.
 * Si el catálogo tuviera rangos que se cruzan, gana la de rama explícita y luego la de rango más estrecho.
 */
export function categoryFor(categories: string[], sex: Sex, age: number): string | null {
  const fits = categories
    .map((label) => ({ label, ...parseCategory(label) }))
    .filter((c) => (c.sex === null || c.sex === sex) && age >= c.min && age <= c.max)
    .sort((a, b) => Number(b.sex !== null) - Number(a.sex !== null) || (a.max - a.min) - (b.max - b.min));
  return fits.length ? fits[0].label : null;
}

/** Valida la fecha de nacimiento y la rama que envía la persona. Lanza 422 con el motivo. */
export function checkBirthData(birthRaw: unknown, sexRaw: unknown, t: Date): { birth: string; sex: Sex } {
  const birth = parseBirthDate(birthRaw);
  if (!birth || Number(birth.slice(0, 4)) < OLDEST_YEAR) {
    throw new ApiError(422, 'BIRTH_DATE_INVALID', 'Escribe tu fecha de nacimiento completa: día, mes y año.');
  }
  if (ageOn(birth, bogotaDay(t)) < MIN_AGE) {
    throw new ApiError(422, 'ADULTS_ONLY', 'XUACHA RACE es solo para mayores de edad: debes tener 18 años cumplidos para inscribirte.');
  }
  const sex = String(sexRaw ?? '').toUpperCase() as Sex;
  if (!SEXES.includes(sex)) throw new ApiError(422, 'VALIDATION_ERROR', 'Elige tu rama: femenina o masculina.');
  return { birth, sex };
}

/**
 * Categoría de una persona en una distancia del catálogo. null si aún faltan la fecha o la rama.
 * Lanza 422 NO_CATEGORY si el catálogo no tiene categoría para esa rama y edad.
 */
export function assignCategory(entry: { label?: string; categories: string[] }, person: { birth_date?: unknown; sex?: unknown },
  eventDate: string): string | null {
  const birth = isoDay(person.birth_date);
  const sex = String(person.sex ?? '') as Sex;
  if (!birth || !SEXES.includes(sex)) return null;
  const category = categoryFor(entry.categories, sex, categoryAge(birth, eventDate));
  if (!category) {
    throw new ApiError(422, 'NO_CATEGORY',
      `No hay una categoría de ${entry.label ?? 'esta distancia'} para tu rama y tu edad. Elige otra distancia o escríbenos.`);
  }
  return category;
}
