import { api } from "./api";
import type { MaterialItem } from "./types";

export interface Position { id: string; revision: string; page: number }

export function position(material: MaterialItem, page: number): Position {
  return { id: material.material_id, revision: material.revision_id || material.created_at,
    page: Number.isInteger(page) ? Math.max(1, Math.min(page, material.page_count || 1)) : 1 };
}

export function readPreference<T>(key: string, fallback: T): T {
  try { return JSON.parse(localStorage.getItem(key) || "null") ?? fallback; }
  catch { return fallback; }
}

export function savePreference(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)); }
  catch { /* Viewing must not depend on available browser storage. */ }
}

export function readerKey(scope: string, m: MaterialItem) {
  return [scope, m.material_id, m.revision_id || m.created_at].join(":");
}

export function lastPage(scope: string, m: MaterialItem) {
  return position(m, readPreference(readerKey(scope, m) + ":page", 1)).page;
}

export function recentIds(scope: string): string[] {
  const stored = readPreference<unknown>(scope + ":recent", []);
  return Array.isArray(stored) ? stored.filter(v => typeof v === "string").slice(0, 30) : [];
}

export type Rect = [number, number, number, number];
export interface Annotation {
  id: string; page: number; rotation: number; rects: Rect[];
  color?: "amber"|"mint"|"rose"|"sky";
  quote: string; before: string; after: string; note: string;
}
export interface StoredReading {
  material_id: string; revision_id: string; zoom: number; page: number; bookmarks: number[];
}
const writes = new Map<string, Promise<void>>();

export function persistReading(reader: string | undefined, m: MaterialItem, patch: Partial<StoredReading>, failed: () => void) {
  if (!reader || !m.revision_id) return;
  const key = JSON.stringify([reader, m.revision_id]);
  const pending = (writes.get(key) ?? Promise.resolve()).then(async () => {
    await api.saveReading(m.material_id, {reader, revision_id: m.revision_id, ...patch});
  }).catch(failed);
  writes.set(key, pending);
  void pending.then(() => { if (writes.get(key) === pending) writes.delete(key); });
}

export async function hydrateReading(scope: string, reader: string, sid: string, materials: MaterialItem[]) {
  await Promise.all(writes.values());
  const {states} = await api.readerStates(sid, reader);
  const byId = new Map(materials.map(m => [m.material_id, m]));
  const recent: string[] = [];
  for (const row of states) {
    const m = byId.get(row.material_id);
    if (!m || m.revision_id !== row.revision_id) continue;
    const key = readerKey(scope, m);
    for (const field of ["page", "zoom", "bookmarks"] as const) savePreference(key + ":" + field, row[field]);
    recent.push(m.material_id);
  }
  if (recent.length) savePreference(scope + ":recent", recent.slice(0, 30));
}
