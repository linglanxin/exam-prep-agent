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
