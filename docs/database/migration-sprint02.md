# Procedimiento de migración de Sprint 02

> **Advertencia:** las migraciones se generaron offline con `prisma migrate diff` y **no se han
> ejecutado contra PostgreSQL real** en este entorno (no hay Docker). Antes de aplicarlas en una
> base con datos hay que seguir este procedimiento.

## 1. Orden de ejecución

Prisma aplica las migraciones por nombre de carpeta (timestamp ascendente):

1. `20261228150000_init` — esquema del Sprint 01 (crea `prospects_organization_id_domain_key`).
2. `20261228200000_sprint02_campaign_discovery` — cambios del Sprint 02 (elimina ese índice).

El orden importa: la segunda migración hace `DROP INDEX "prospects_organization_id_domain_key"`,
que solo existe si se aplicó la primera.

## 2. Comportamiento de las columnas NOT NULL

El SQL generado contiene:

```sql
ALTER TABLE "prospects" ADD COLUMN "dedupe_key" VARCHAR(300) NOT NULL,
ADD COLUMN "normalized_name" VARCHAR(200) NOT NULL;
```

- **Base vacía** (instalación nueva): funciona. `prospects` no tiene filas.
- **Base con filas**: PostgreSQL lo rechaza (`column "dedupe_key" of relation "prospects" contains
  null values`). Por eso, en ese caso **no** se puede aplicar la migración tal cual.

## 3. Procedimiento con datos existentes

En una ventana de mantenimiento y con copia de seguridad previa:

```sql
-- 1) Vista previa de colisiones: misma organización y misma clave calculada.
--    Se calcula con los normalizadores compartidos desde el script (modo --dry-run).

-- 2) Crear las columnas como NULLABLE (equivalente al inicio de la migración 2).
ALTER TABLE "prospects"
  ADD COLUMN "dedupe_key" VARCHAR(300),
  ADD COLUMN "normalized_name" VARCHAR(200),
  ADD COLUMN "discovery_meta" JSONB,
  ADD COLUMN "first_seen_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- 3) Rellenar con el script (detecta colisiones y sufija -dupN sin fusionar registros):
--    pnpm --filter @ai-sales/database exec tsx scripts/backfill-sprint02.ts --dry-run
--    pnpm --filter @ai-sales/database exec tsx scripts/backfill-sprint02.ts

-- 4) Revisar manualmente los registros reportados como colisión (sufijo -dup2, -dup3...).

-- 5) Imponer restricciones.
ALTER TABLE "prospects" ALTER COLUMN "dedupe_key" SET NOT NULL;
ALTER TABLE "prospects" ALTER COLUMN "normalized_name" SET NOT NULL;
CREATE UNIQUE INDEX "prospects_organization_id_dedupe_key_key" ON "prospects"("organization_id", "dedupe_key");
DROP INDEX IF EXISTS "prospects_organization_id_domain_key";

-- 6) Marcar la migración como aplicada SOLO tras verificar el esquema:
--    pnpm --filter @ai-sales/database exec prisma migrate resolve --applied 20261228200000_sprint02_campaign_discovery
```

Otra alternativa aceptable: restaurar un backup en un entorno de prueba, ejecutar el procedimiento
completo y validar antes de repetirlo en producción.

## 4. Detección de colisiones

`planBackfill` (en `packages/database/src/backfill.ts`) agrupa por `dedupeKey`:

- El primer registro conserva la clave original.
- Los siguientes reciben `-dup2`, `-dup3`, … y se reportan con sus ids.
- **Nunca se fusionan registros**: conservar un duplicado visible es preferible a unir dos empresas distintas.

Está cubierto por pruebas unitarias (`packages/database/test/backfill.test.ts`).

## 5. Otras observaciones del SQL

- `ALTER TYPE "ActivityType" ADD VALUE ...` requiere PostgreSQL 12+ para ejecutarse en la misma
  transacción; la migración no usa esos valores después, así que es seguro.
- `discovery_runs.updated_at` es `NOT NULL` sin default, pero la tabla se crea vacía.
- `sources.source_key` es nullable, por lo que el índice único no afecta filas antiguas
  (en PostgreSQL los `NULL` no colisionan).
- `campaign_prospects.review_status` tiene default `PENDING`: seguro sobre datos existentes.

## 6. Verificación posterior

```bash
pnpm --filter @ai-sales/database exec prisma migrate status
pnpm --filter @ai-sales/database exec prisma validate
pnpm --filter @ai-sales/api test:integration
```
