import { redis } from "@/lib/rfe/store";
import type { Celula } from "@/lib/celulas";

/*
 * Notas ("disclaimers") de la rendición de cuentas: una por
 * cliente, etapa y semana. Viven solo en la memoria del hub,
 * no en la Sheet.
 */
export type RendicionNote = {
  text: string;
  by: string;
  at: string;
};

const keyOf = (week: string) => `hub:rendicion-notes:${week}`;

export const isWeek = (v: unknown): v is string =>
  // Semana (lunes "YYYY-MM-DD") o mes ("YYYY-MM").
  typeof v === "string" && /^\d{4}-\d{2}(-\d{2})?$/.test(v);

// El campo empieza con la célula: "alpha|cvl|12345".
export const celulaOfField = (field: string) => field.split("|")[0];

// Caché en memoria (por instancia, TTL corto) del hash completo de cada semana,
// invalidado al guardar/borrar esa semana. El filtro por célula se aplica sobre
// el caché, así que no cuesta lecturas extra.
const LIST_TTL_MS = 60_000;
const _cache = new Map<string, { at: number; all: Record<string, RendicionNote> }>();

async function allNotes(week: string): Promise<Record<string, RendicionNote>> {
  const hit = _cache.get(week);
  if (hit && Date.now() - hit.at < LIST_TTL_MS) return hit.all;
  const raw = ((await redis(["HGETALL", keyOf(week)])) || []) as string[];
  const all: Record<string, RendicionNote> = {};
  for (let i = 0; i + 1 < raw.length; i += 2) {
    try {
      all[raw[i]] = JSON.parse(raw[i + 1]);
    } catch {
      // Nota dañada: se ignora.
    }
  }
  _cache.set(week, { at: Date.now(), all });
  return all;
}

export async function listNotes(week: string, celulas: Celula[]) {
  const all = await allNotes(week);
  const notes: Record<string, RendicionNote> = {};
  for (const [field, note] of Object.entries(all)) {
    if (celulas.includes(celulaOfField(field) as Celula)) notes[field] = note;
  }
  return notes;
}

export async function saveNote(week: string, field: string, note: RendicionNote | null) {
  if (!note) {
    await redis(["HDEL", keyOf(week), field]);
    _cache.delete(week);
    return;
  }
  await redis(["HSET", keyOf(week), field, JSON.stringify(note)]);
  _cache.delete(week);
}
