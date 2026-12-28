# Procedimiento de migración de Sprint 02

> **Advertencia:** las migraciones se generaron offline con `prisma migrate diff` y **no se han
> ejecutado contra PostgreSQL real** en este entorno (no hay Docker). Antes de aplicarlas en una
> base con datos hay que seguir este procedimiento.

## 0. Reversión segura (sin `DROP ... CASCADE`)

`DROP ... CASCADE` es **destructivo** y no se usa como estrategia normal de rollback. Se prefiere:

1. **Migración correctiva hacia adelante** (`prisma migrate dev --name fix_...` o un nuevo
   `migrate deploy`), que es el mecanismo recomendado.
2. Si hay que retirar la migración en un entorno descartable: primero **copia de seguridad**
   (`pg_dump`), después revertir en orden inverso y **por tabla/objeto explícito**, verificando que
   no queden dependencias inesperadas.
3. Si la migración falló a medias: no editar `_prisma_migrations` a mano sin revisar;
   `prisma migrate resolve --rolled-back <migración>` tras confirmar que la base quedó en el
   estado anterior (PostgreSQL revierte la transacción de la migración).
4. Nunca se elimina ni edita una migración ya aplicada en un entorno compartido.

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

## 7. Resultados reales (2026-12-28)

Ejecutado contra PostgreSQL 16.16 local:

**Escenario A (base vacía `ai_sales`):** `prisma migrate deploy` aplicó `init` y `sprint02_campaign_discovery` correctamente. Sobre esa base pasaron las 8 pruebas de integración de la API y las 6 del worker.

**Escenario B (base `ai_sales_backfill` con datos del Sprint 01):**

1. Se aplicó solo `init` y se insertaron 2 organizaciones y 6 prospectos, incluidos dos "Acme" sin dominio en la misma organización, un "Acme" con dominio en cada organización y un nombre con acentos.
2. Se crearon las columnas como nullable y se ejecutó `scripts/backfill-sprint02.ts --dry-run`.
   - **Primera ejecución:** detectó 2 colisiones, una de ellas entre organizaciones distintas → **bug real**: `planBackfill` agrupaba solo por `dedupeKey`, pero el índice único es `(organization_id, dedupe_key)`. Corregido y cubierto con una prueba.
   - **Tras la corrección:** 1 colisión real (`name:acme|bogota|colombia`); el segundo registro recibe `-dup2` y no se fusiona.
3. Ejecución real del backfill, luego `SET NOT NULL`, índice único y `DROP INDEX ..._domain_key`: sin errores.
4. Resultado: **6 de 6 registros conservados**, claves únicas por organización y el mismo dominio `acme.com` conviviendo en dos organizaciones distintas.

La base `ai_sales_backfill` se creó solo para esta prueba y puede eliminarse con `DROP DATABASE ai_sales_backfill;`.

