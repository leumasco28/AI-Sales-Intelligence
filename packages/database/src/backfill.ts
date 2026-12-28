import { buildDedupeKey, normalizeCompanyName } from '@ai-sales/shared';

/**
 * Lógica pura del backfill de Sprint 02 (normalizedName / dedupeKey).
 * Se prueba unitariamente sin base de datos; el CLI la aplica a PostgreSQL.
 */

export interface BackfillRow {
  id: string;
  organizationId: string;
  companyName: string;
  domain: string | null;
  city: string | null;
  country: string | null;
}

export interface BackfillUpdate {
  id: string;
  normalizedName: string;
  dedupeKey: string;
  /** Clave original antes de resolver la colisión (null si no colisionó). */
  collidedWith: string | null;
}

export interface BackfillPlan {
  updates: BackfillUpdate[];
  collisions: Array<{ dedupeKey: string; ids: string[] }>;
}

/**
 * Calcula los valores a escribir sin tocar datos.
 * Una colisión (misma ORGANIZACIÓN y misma dedupeKey) NO se fusiona: los registros
 * adicionales conservan su identidad y reciben el sufijo `-dup<N>`, quedando
 * reportados para revisión humana. La misma clave en organizaciones distintas no
 * es colisión: el índice único es (organization_id, dedupe_key).
 */
export function planBackfill(rows: BackfillRow[]): BackfillPlan {
  const updates: BackfillUpdate[] = [];
  const collisions: BackfillPlan['collisions'] = [];
  const seen = new Map<string, string[]>();

  for (const row of rows) {
    const baseKey = buildDedupeKey({
      companyName: row.companyName,
      domain: row.domain,
      city: row.city,
      country: row.country,
    });

    // El espacio de nombres de la clave incluye la organización.
    const scopedKey = `${row.organizationId}::${baseKey}`;
    const owners = seen.get(scopedKey) ?? [];
    const dedupeKey = owners.length === 0 ? baseKey : `${baseKey}-dup${owners.length + 1}`;

    owners.push(row.id);
    seen.set(scopedKey, owners);

    updates.push({
      id: row.id,
      normalizedName: normalizeCompanyName(row.companyName),
      dedupeKey,
      collidedWith: owners.length > 1 ? baseKey : null,
    });
  }

  for (const [scopedKey, ids] of seen) {
    if (ids.length > 1) {
      collisions.push({ dedupeKey: scopedKey.split('::')[1] ?? scopedKey, ids });
    }
  }

  return { updates, collisions };
}
