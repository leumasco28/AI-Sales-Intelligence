# Sprint 02 — Diseño técnico: Gestión de campañas y motor de Discovery

> **Estado:** APROBADO (v2.1, 2026-12-28) · **Fase 1 en implementación**
> Decisiones aprobadas por el usuario:
> 1. `dedupeKey`: dominio normalizado como prioridad; en su ausencia, nombre normalizado + ciudad + país. Sin fusión automática por similitud.
> 2. `searchConfig` y `limits`: objetos independientes, validados con Zod.
> 3. `DiscoveryRun`: asíncrono vía BullMQ, con estados, reintentos, idempotencia y estadísticas.
> 4. Proveedores iniciales: Mock y CSV.
> 5. Proveedores externos: interfaces preparadas, deshabilitados por defecto, sin servicios pagos obligatorios.
> 6. Discovery genera candidatos para revisión humana; nunca realiza comunicaciones automáticas.

## 0. Decisiones definitivas (v2.1)

Las tres decisiones abiertas de la v2.0 quedaron resueltas, junto con ajustes técnicos adicionales:

| # | Decisión | Implementación |
|---|---|---|
| 1 | `maxAiCalls` se **elimina** de `limits` | `campaignLimitsSchema` solo tiene `maxDiscoveryRuns`, `maxCandidatesPerRun` y `maxProspects`. Se recuperará cuando la IA entre en Discovery. |
| 2 | Edición de prospectos durante la revisión | Modelo `ProspectCorrection` con `changes: [{ field, previousValue, newValue }]`, `correctedBy` y fecha. Los datos del proveedor viven en `Prospect.discoveryMeta` y las evidencias en `Source`; las correcciones **nunca** los sobrescriben. Campos validados con `prospectCorrectionSchema` (Zod). |
| 3 | Cancelación de `DiscoveryRun` | Ver `docs/architecture/state-machines.md` §2: job pendiente se retira de la cola; job activo se marca con `cancelRequestedAt` y el worker lo detecta entre operaciones; los terminados no se cancelan; el registro histórico se conserva. |
| 4 | Nomenclatura de estados unificada | Documentada en `docs/architecture/state-machines.md` (misma fuente de verdad para Prisma, API, BullMQ y frontend). |
| 5 | Deduplicación cuando aparece el dominio después | Ver §2.4.1: nunca hay fusión automática. |
| 6 | Idempotencia de CampaignProspect, fuentes y estadísticas | Ver §2.4.2. |
| 7 | Verificación de organización y permisos en cada operación | Todas las rutas usan `requireMembership` sobre el `organizationId` de la ruta; cada servicio vuelve a filtrar por organización al resolver campaña/prospecto/run (defensa en profundidad). |
| 8 | Trazabilidad de cambios manuales y evidencias | `ProspectCorrection`, `Activity` (`PROSPECT_CORRECTED`, `PROSPECT_REVIEWED`) y `Source` inmutable. |

---

## 1. Alcance

```text
Campaña (perfil, industrias, ubicaciones, cliente objetivo, productos, searchConfig, limits)
        │
        v  POST /discovery-runs  ──>  DiscoveryRun (PENDING) ──> cola BullMQ "discovery"
                                                                     │
                                                                     v
                                                              Worker (procesa)
                                                                     │
                                    ┌────────────────────────────────┤
                                    v                                v
                            MockDiscoveryProvider            CsvDiscoveryProvider
                            (sin costo, determinista)        (importación manual)
                                    └────────────────────────────────┤
                                                                     v
                                        Normalización + dedupeKey (dominio | nombre+ciudad+país)
                                                                     v
                                        Prospect (upsert)  +  CampaignProspect (candidato PENDING)
                                                                     v
                                        Revisión humana: ACCEPTED / DISCARDED
```

Fuera de alcance: envío de comunicaciones, calificación por IA, proveedores externos activos.

---

## 2. Modelo de datos definitivo

### 2.1 Enums nuevos

```prisma
enum DiscoveryRunStatus {
  PENDING     // creado, encolado
  RUNNING     // el worker lo tomó
  SUCCEEDED   // todos los proveedores seleccionados terminaron
  PARTIAL     // al menos un proveedor falló y otro produjo datos
  FAILED      // ningún proveedor terminó correctamente
  CANCELLED   // cancelado por el usuario o descartado antes de ejecutarse
  @@map("discovery_run_status")
}

enum ReviewStatus {
  PENDING
  ACCEPTED
  DISCARDED
  @@map("review_status")
}
```

### 2.2 Cambios en entidades existentes

```prisma
model Campaign {
  // existentes: id, organizationId, businessProfileId, name, objective, status, ...
  targetIndustries String[] @map("target_industries") @db.VarChar(150)
  targetLocations  Json?    @map("target_locations")          // [{ country, city? }]
  customerProfile  Json?    @map("customer_profile")          // buyer persona libre
  searchConfig     Json?    @map("search_config")             // validado por searchConfigSchema
  limits           Json?    @map("campaign_limits")           // validado por campaignLimitsSchema
  products         CampaignProduct[]
  discoveryRuns    DiscoveryRun[]
}

model Prospect {
  // existentes: id, organizationId, companyName, domain, website, city, country, ...
  normalizedName String   @map("normalized_name") @db.VarChar(200)
  dedupeKey      String   @map("dedupe_key") @db.VarChar(300)
  discoveryMeta  Json?    @map("discovery_meta")   // { sources: [{ url, providerId, retrievedAt }], raw }
  firstSeenAt    DateTime @default(now()) @map("first_seen_at") @db.Timestamptz(6)

  @@unique([organizationId, dedupeKey])
  @@index([organizationId, domain])
  // SE ELIMINA @@unique([organizationId, domain]): dedupeKey es la única fuente de deduplicación.
}

model CampaignProspect {
  // existentes: campaignId, prospectId, qualificationScore, status, addedAt
  reviewStatus      ReviewStatus @default(PENDING) @map("review_status")
  reviewNote        String?      @map("review_note")
  reviewedBy        String?      @map("reviewed_by") @db.Uuid
  reviewedAt        DateTime?    @map("reviewed_at") @db.Timestamptz(6)
  sourceUrl         String?      @map("source_url")
  retrievedAt       DateTime     @default(now()) @map("retrieved_at") @db.Timestamptz(6)
  discoveryProvider String?      @map("discovery_provider") @db.VarChar(50)
  discoveryRunId    String?      @map("discovery_run_id") @db.Uuid
  discoveryRun      DiscoveryRun? @relation(fields: [discoveryRunId], references: [id], onDelete: SetNull)
}
```

### 2.3 Entidades nuevas

```prisma
model CampaignProduct {
  campaignId String   @map("campaign_id") @db.Uuid
  productId  String   @map("product_id") @db.Uuid
  addedAt    DateTime @default(now()) @map("added_at") @db.Timestamptz(6)

  campaign Campaign @relation(fields: [campaignId], references: [id], onDelete: Cascade)
  product  Product  @relation(fields: [productId], references: [id], onDelete: Cascade)

  @@id([campaignId, productId])
  @@index([productId])
  @@map("campaign_products")
}

model DiscoveryRun {
  id             String             @id @default(uuid()) @db.Uuid
  organizationId String             @map("organization_id") @db.Uuid
  campaignId     String             @map("campaign_id") @db.Uuid
  idempotencyKey String             @map("idempotency_key") @db.VarChar(200)
  status         DiscoveryRunStatus @default(PENDING)
  providers      String[]           @db.VarChar(50)          // ids seleccionados en esta ejecución
  query          Json?                                        // DiscoveryQuery efectiva
  inputCsv       String?            @map("input_csv")         // solo cuando se usa el proveedor csv (máx. 2 MB)
  bullJobId      String?            @map("bull_job_id") @db.VarChar(100)
  attempts       Int                @default(0)
  foundCount     Int                @default(0) @map("found_count")
  createdCount   Int                @default(0) @map("created_count")
  enrichedCount  Int                @default(0) @map("enriched_count")
  duplicateCount Int                @default(0) @map("duplicate_count")
  invalidCount   Int                @default(0) @map("invalid_count")
  providerStats  Json?              @map("provider_stats")    // [{ providerId, found, durationMs, error? }]
  errorMessage   String?            @map("error_message")
  startedAt      DateTime?          @map("started_at") @db.Timestamptz(6)
  finishedAt     DateTime?          @map("finished_at") @db.Timestamptz(6)
  createdBy      String?            @map("created_by") @db.Uuid
  createdAt      DateTime           @default(now()) @map("created_at") @db.Timestamptz(6)
  updatedAt      DateTime           @updatedAt @map("updated_at") @db.Timestamptz(6)

  organization     Organization       @relation(fields: [organizationId], references: [id], onDelete: Cascade)
  campaign         Campaign           @relation(fields: [campaignId], references: [id], onDelete: Cascade)
  campaignProspects CampaignProspect[]

  @@unique([organizationId, idempotencyKey])
  @@index([campaignId, createdAt])
  @@index([organizationId, status])
  @@map("discovery_runs")
}

// Trazabilidad de correcciones manuales: lo del proveedor nunca se pierde.
model ProspectCorrection {
  id             String   @id @default(uuid()) @db.Uuid
  organizationId String   @map("organization_id") @db.Uuid
  prospectId     String   @map("prospect_id") @db.Uuid
  correctedBy    String?  @map("corrected_by") @db.Uuid     // SET NULL si se borra el usuario
  changes        Json                                        // [{ field, previousValue, newValue }]
  reason         String?
  createdAt      DateTime @default(now()) @map("created_at") @db.Timestamptz(6)

  organization Organization @relation(fields: [organizationId], references: [id], onDelete: Cascade)
  prospect     Prospect     @relation(fields: [prospectId], references: [id], onDelete: Cascade)
  user         User?        @relation(fields: [correctedBy], references: [id], onDelete: SetNull)

  @@index([prospectId, createdAt])
  @@index([organizationId])
  @@map("prospect_corrections")
}
```

Además, `DiscoveryRun` incluye `cancelRequestedAt DateTime?` (cancelación cooperativa) y `Source`
añade `providerId` + `sourceKey` con `@@unique([prospectId, sourceKey])` para no duplicar evidencias.

> `Organization` añade la relación `discoveryRuns`, `Product` añade `campaigns CampaignProduct[]`
> y `CampaignProspect` se relaciona con `DiscoveryRun`.

### 2.4 Migración propuesta

Nombre: `sprint02_campaign_discovery` (se ejecuta después de la migración inicial).

```sql
-- 1. Enums
CREATE TYPE "discovery_run_status" AS ENUM ('PENDING','RUNNING','SUCCEEDED','PARTIAL','FAILED','CANCELLED');
CREATE TYPE "review_status" AS ENUM ('PENDING','ACCEPTED','DISCARDED');

-- 2. Campaña
ALTER TABLE campaigns
  ADD COLUMN target_industries varchar(150)[] NOT NULL DEFAULT '{}',
  ADD COLUMN target_locations  jsonb,
  ADD COLUMN customer_profile  jsonb,
  ADD COLUMN search_config     jsonb,
  ADD COLUMN campaign_limits   jsonb;

-- 3. Prospectos
ALTER TABLE prospects
  ADD COLUMN normalized_name varchar(200) NOT NULL DEFAULT '',
  ADD COLUMN dedupe_key      varchar(300) NOT NULL DEFAULT '',
  ADD COLUMN discovery_meta  jsonb,
  ADD COLUMN first_seen_at    timestamptz(6) NOT NULL DEFAULT now();
-- Backfill (script Node con los normalizadores compartidos; no-op si la tabla está vacía):
--   normalized_name := normalizeCompanyName(company_name)
--   dedupe_key      := 'domain:' || normalizeDomain(domain)  -- o 'name:<nombre>|<ciudad>|<país>'
-- Duplicados detectados durante el backfill reciben sufijo '-dupN' y se reportan para revisión manual.
CREATE UNIQUE INDEX prospects_organization_id_dedupe_key_key ON prospects (organization_id, dedupe_key);
ALTER TABLE prospects DROP CONSTRAINT IF EXISTS prospects_organization_id_domain_key;
CREATE INDEX prospects_organization_id_domain_idx ON prospects (organization_id, domain);

-- 4. Campaña ↔ Productos
CREATE TABLE campaign_products (
  campaign_id uuid NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  product_id  uuid NOT NULL REFERENCES products(id)  ON DELETE CASCADE,
  added_at    timestamptz(6) NOT NULL DEFAULT now(),
  PRIMARY KEY (campaign_id, product_id)
);
CREATE INDEX campaign_products_product_id_idx ON campaign_products (product_id);

-- 5. Ejecuciones de discovery
CREATE TABLE discovery_runs ( /* columnas de §2.3 */ );
CREATE UNIQUE INDEX discovery_runs_organization_id_idempotency_key_key ON discovery_runs (organization_id, idempotency_key);
CREATE INDEX discovery_runs_campaign_id_created_at_idx ON discovery_runs (campaign_id, created_at);
CREATE INDEX discovery_runs_organization_id_status_idx ON discovery_runs (organization_id, status);

-- 6. Candidatos por campaña
ALTER TABLE campaign_prospects
  ADD COLUMN review_status      "review_status" NOT NULL DEFAULT 'PENDING',
  ADD COLUMN review_note        text,
  ADD COLUMN reviewed_by        uuid REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN reviewed_at        timestamptz(6),
  ADD COLUMN source_url         text,
  ADD COLUMN retrieved_at       timestamptz(6) NOT NULL DEFAULT now(),
  ADD COLUMN discovery_provider varchar(50),
  ADD COLUMN discovery_run_id   uuid REFERENCES discovery_runs(id) ON DELETE SET NULL;
CREATE INDEX campaign_prospects_discovery_run_id_idx ON campaign_prospects (discovery_run_id);
CREATE INDEX campaign_prospects_review_status_idx    ON campaign_prospects (campaign_id, review_status);
```

La migración la genera Prisma (`pnpm db:migrate`); el SQL anterior es la especificación de lo esperado.
No se han desplegado bases de datos todavía, por lo que el backfill es precautorio y no hay datos en riesgo.

**Implementación de Fase 1:** al no haber PostgreSQL disponible, las migraciones se generaron offline con
`prisma migrate diff`:
- `20261228150000_init`: esquema inicial del Sprint 01 (desde vacío).
- `20261228200000_sprint02_campaign_discovery`: cambios de Sprint 02.

Se mantienen **dos** migraciones para que una base nueva reproduzca la historia en orden; el backfill
(`normalized_name`/`dedupe_key`) se ejecutará como paso previo a la segunda migración en el primer
entorno con datos.

### 2.4.1 Deduplicación cuando una empresa aparece primero sin dominio y luego con dominio

**Nunca hay fusión automática.** El dominio solo aparece con el tiempo, y fusionar un `name:` con un
`domain:` por parecido sería ambiguo e irreversible. El procedimiento es:

1. El descubrimiento sin dominio crea el prospecto con `dedupeKey = name:<nombre>|<ciudad>|<país>`.
2. Si más tarde se descubre la misma empresa **con dominio**, se crea un prospecto con
   `dedupeKey = domain:<dominio>` (clave distinta ⇒ registro distinto).
3. `CampaignProspect` puede contener ambos candidatos en la campaña; ambos quedan `PENDING`.
4. En la **revisión humana** se ve la fuente de cada uno y se decide:
   - aceptar uno y descartar el otro, o
   - corregir el registro sin dominio para que tenga el dominio: la corrección recalcula
     `dedupeKey`; si la nueva clave ya existe, la API responde `409 DUPLICATE_PROSPECT` con el id
     del existente, y el candidato duplicado se descarta (queda registro en `ProspectCorrection`).
5. El historial se conserva: nada se borra; el estado de revisión indica cuál quedó vigente.

Riesgo aceptado: puede haber dos registros de la misma empresa hasta la revisión. Se prefiere eso a
fusionar datos de empresas distintas.

### 2.4.2 Idempotencia (más allá de Prospect)

| Recurso | Clave de idempotencia | Efecto ante repetición |
|---|---|---|
| Prospect | `(organizationId, dedupeKey)` único | Enriquecimiento de campos vacíos; no sobrescribe |
| CampaignProspect | PK `(campaignId, prospectId)` | Upsert: no crea un segundo candidato; conserva el `reviewStatus` existente y actualiza la fuente más reciente |
| Source (evidencias) | `(prospectId, sourceKey)` único, `sourceKey = providerId:urlNormalizada` | No duplica la evidencia; conserva la primera fecha |
| DiscoveryRun | `(organizationId, idempotencyKey)` único + `jobId = discoveryRunId` en BullMQ | Devuelve la ejecución existente (`200`), no encola otra |
| Estadísticas | Se calculan por operaciones reales del lote (`created`/`enriched`/`duplicate`) | Un reintento recalcula el resultado; no suma dos veces |

En un reintento del worker, el run se reprocesa pero los upserts lo dejan sin efecto duplicado; las
estadísticas se recalculan al final del lote y se escriben una sola vez.

---

## 3. Contratos TypeScript

### 3.1 Compartidos (`@ai-sales/shared`)

```ts
// schemas/discovery.ts
export const PROVIDER_IDS = ['mock', 'csv', 'http-search', 'http-directory'] as const;
export const providerIdSchema = z.enum(PROVIDER_IDS);

export const searchConfigSchema = z.object({
  providers: z.array(providerIdSchema).min(1).default(['mock']),
  keywords: z.array(z.string().trim().min(1).max(100)).max(20).default([]),
  maxResultsPerProvider: z.number().int().min(1).max(500).default(50),
  minConfidence: z.number().min(0).max(1).default(0),
  includeCustomerProfile: z.boolean().default(true),
});
export type SearchConfig = z.infer<typeof searchConfigSchema>;

export const campaignLimitsSchema = z.object({
  maxDiscoveryRuns: z.number().int().min(1).max(1000).default(20),
  maxCandidatesPerRun: z.number().int().min(1).max(1000).default(100),
  maxProspects: z.number().int().min(1).max(100_000).default(1000),
  // maxAiCalls se añadirá cuando la IA forme parte del flujo de Discovery.
});
export type CampaignLimits = z.infer<typeof campaignLimitsSchema>;

export const createDiscoveryRunSchema = z.object({
  providers: z.array(providerIdSchema).min(1).optional(),   // por defecto: searchConfig.providers
  csv: z.string().min(1).max(2_000_000).optional(),          // obligatorio si se selecciona 'csv'
  idempotencyKey: z.string().min(8).max(200).optional(),     // o cabecera Idempotency-Key
}).refine((v) => !v.providers?.includes('csv') || Boolean(v.csv), {
  message: 'El proveedor csv requiere el contenido CSV', path: ['csv'],
});

export const reviewProspectSchema = z.object({
  reviewStatus: z.enum(['ACCEPTED', 'DISCARDED']),
  note: z.string().max(1000).optional(),
  // Corrección opcional de datos; se registra en ProspectCorrection y NO toca
  // los datos originales del proveedor.
  corrections: prospectCorrectionSchema.optional(),
  correctionReason: z.string().max(500).optional(),
});

export const prospectCorrectionSchema = z.object({
  companyName: z.string().trim().min(2).max(200).optional(),
  domain: z.string().trim().max(255).nullable().optional(),
  website: z.string().trim().url().max(2000).nullable().optional(),
  industry: z.string().trim().max(150).nullable().optional(),
  city: z.string().trim().max(100).nullable().optional(),
  country: z.string().trim().max(100).optional(),
  description: z.string().trim().max(5000).nullable().optional(),
  address: z.string().trim().max(1000).nullable().optional(),
}).refine((v) => Object.keys(v).length > 0, { message: 'Debe enviar al menos un campo' });
```

```ts
// utils/company.ts  (firma extendida; cambio menor respecto a la versión actual)
export function buildDedupeKey(input: {
  companyName: string;
  domain?: string | null;
  city?: string | null;
  country?: string | null;
}): string;
//   dominio presente  -> `domain:<dominio normalizado>`
//   sin dominio       -> `name:<nombre normalizado>|<ciudad normalizada>|<país normalizada>`
//                        (partes vacías se representan como cadena vacía)
```

```ts
// schemas/campaign.ts  (extensión)
export const campaignConfigSchema = z.object({
  businessProfileId: uuidSchema,
  name: z.string().trim().min(2).max(150),
  objective: z.string().max(5000).optional(),
  targetIndustries: z.array(z.string().trim().min(1).max(150)).max(20).default([]),
  targetLocations: z.array(z.object({
    country: z.string().trim().min(2).max(100),
    city: z.string().trim().max(100).optional(),
  })).max(20).default([]),
  customerProfile: z.record(z.unknown()).optional(),
  productIds: z.array(uuidSchema).max(50).default([]),
  searchConfig: searchConfigSchema.optional(),
  limits: campaignLimitsSchema.optional(),
});
```

### 3.2 Discovery (`@ai-sales/integrations`)

Los contratos `DiscoveryProvider`, `SearchProvider`, `BusinessDirectoryProvider`, `CSVImportProvider` y
`NormalizedCompany` ya existen y no cambian. Se añade:

```ts
export interface DiscoveryProviderContext {
  query: DiscoveryQuery;
  /** Contenido CSV cuando el proveedor es 'csv'. */
  csvText?: string;
}

export interface ProviderRunStats {
  providerId: string;
  found: number;
  durationMs: number;
  error?: string;
}
```

### 3.3 Cola (`@ai-sales/workflows`)

```ts
export const DISCOVERY_QUEUE = 'discovery';
export const DISCOVERY_JOB = 'discovery-run';

export interface DiscoveryJobData {
  organizationId: string;
  campaignId: string;
  discoveryRunId: string;
}

export const DISCOVERY_JOB_OPTIONS = {
  attempts: 3,
  backoff: { type: 'exponential', delay: 5_000 },
  removeOnComplete: 100,
  removeOnFail: 100,
} as const;
```

---

## 4. Endpoints API

Todas las rutas cuelgan de `requireMembership`; la organización se toma de la ruta.

| Método | Ruta | Rol mínimo | Descripción |
|---|---|---|---|
| GET | `/organizations/:orgId/campaigns?status=&search=&page=` | VIEWER | Lista paginada con conteos |
| POST | `/organizations/:orgId/campaigns` | MANAGER | Crea campaña (valida perfil y productos de la org) |
| GET | `/organizations/:orgId/campaigns/:campaignId` | VIEWER | Detalle con configuración, productos y últimas ejecuciones |
| PATCH | `/organizations/:orgId/campaigns/:campaignId` | MANAGER | Edita nombre, objetivo, industrias, ubicaciones, cliente, productos, `searchConfig`, `limits` |
| PATCH | `/organizations/:orgId/campaigns/:campaignId/status` | MANAGER | `DRAFT→READY→RUNNING→PAUSED→COMPLETED` (transiciones válidas) |
| GET | `/organizations/:orgId/campaigns/:campaignId/prospects?reviewStatus=&page=` | VIEWER | Candidatos de la campaña |
| POST | `/organizations/:orgId/campaigns/:campaignId/discovery-runs` | RESEARCHER | Crea y encola ejecución → `202 { runId, status }` |
| GET | `/organizations/:orgId/campaigns/:campaignId/discovery-runs` | VIEWER | Historial de ejecuciones |
| GET | `/organizations/:orgId/discovery-runs/:runId` | VIEWER | Estado, estadísticas y errores por proveedor |
| POST | `/organizations/:orgId/discovery-runs/:runId/cancel` | RESEARCHER | Cancela si aún no terminó |
| PATCH | `/organizations/:orgId/campaigns/:campaignId/prospects/:prospectId/review` | RESEARCHER | `ACCEPTED` / `DISCARDED` con nota |

Respuestas de error (formato existente): `409 CAMPAIGN_LIMIT_EXCEEDED`, `409 PROVIDER_NOT_CONFIGURED`,
`409 CAMPAIGN_NOT_READY`, `409 RUN_NOT_TERMINABLE` (cancelar un run ya terminado), `422 VALIDATION_ERROR`,
`404` para recursos ajenos o inexistentes.

### 4.1 Semántica de cancelación (`POST /discovery-runs/:runId/cancel`)

| Estado del run | Acción | Respuesta |
|---|---|---|
| PENDING y job en `waiting`/`delayed` | Retira el job de BullMQ y marca `CANCELLED` | `200 { status: 'CANCELLED' }` |
| PENDING/RUNNING con job `active` | Escribe `cancelRequestedAt`; el worker la detecta entre operaciones | `202 { status: 'RUNNING', cancelRequested: true }` |
| SUCCEEDED/PARTIAL/FAILED/CANCELLED | No se permite cancelación retroactiva | `409 RUN_NOT_TERMINABLE` |

El registro del `DiscoveryRun` y sus estadísticas nunca se eliminan.

### 4.2 Revisión con correcciones (`PATCH .../prospects/:prospectId/review`)

- `reviewStatus` (`ACCEPTED`/`DISCARDED`) y `note` se guardan en `CampaignProspect`.
- `corrections` se aplican al `Prospect` en una transacción que también crea `ProspectCorrection`
  (`changes`, `correctedBy`, `createdAt`, `reason`) y una `Activity` `PROSPECT_CORRECTED`.
- Si la corrección cambia la identidad (`domain`, `companyName`, `city` o `country`) se recalcula
  `dedupeKey`; si la clave ya existe en la organización se responde `409 DUPLICATE_PROSPECT` con el
  id del existente y **no** se aplica nada.
- `Prospect.discoveryMeta` y `Source` no se modifican: los datos originales y evidencias se conservan.

---

## 5. Worker: flujo y manejo de errores

### 5.1 Máquina de estados

```text
PENDING ──> RUNNING ──> SUCCEEDED
                    ├──> PARTIAL   (algún proveedor falló, otros produjeron datos)
                    ├──> FAILED    (ningún proveedor tuvo éxito o error no recuperable)
PENDING ──> CANCELLED              (cancelado antes de ejecutarse)
RUNNING ──> CANCELLED              (cancelación cooperativa entre proveedores)
FAILED/PARTIAL ──(reintento BullMQ)──> RUNNING
```

### 5.2 Pasos del procesador

1. **Carga**: campaña + `searchConfig` + `limits` + `DiscoveryRun`. Si la campaña no pertenece a la organización del run → `FAILED` (no recuperable).
2. **Idempotencia**: si el run ya está en estado terminal, termina sin efectos (reprocesamiento seguro).
3. **Límites** (antes de llamar proveedores):
   - ejecuciones de la campaña dentro del período vs `maxDiscoveryRuns`;
   - prospectos actuales de la campaña vs `maxProspects`;
   - `limit` efectivo = `min(maxResultsPerProvider, maxCandidatesPerRun, maxProspects - actuales)`.
   Si se excede → `FAILED` con `errorMessage` de límite (sin reintento).
4. **Proveedores**: `DiscoveryProviderRegistry.select(run.providers)`; los no configurados se marcan como error de ese proveedor (`PROVIDER_NOT_CONFIGURED`) sin detener a los demás.
5. **Ejecución por proveedor** con timeout de 60 s: se registra `found` y `durationMs` en `providerStats`.
6. **Normalización y deduplicación** en memoria del lote; por cada candidato, en transacción:
   - `Prospect` upsert por `(organizationId, dedupeKey)` → `created` / `enriched` (solo campos vacíos) / `duplicate`;
   - `CampaignProspect` upsert por `(campaignId, prospectId)` con `sourceUrl`, `retrievedAt`, `discoveryProvider`, `discoveryRunId`; `reviewStatus = PENDING`.
7. **Estadísticas** (`foundCount`, `createdCount`, `enrichedCount`, `duplicateCount`, `invalidCount`) y estado final.
8. `finishedAt` siempre se escribe, incluso en error.

### 5.3 Reintentos e idempotencia

- `jobId = discoveryRunId`: BullMQ nunca encola dos jobs iguales.
- `attempts: 3` con backoff exponencial. Errores **recuperables** (error de red/BD del proveedor) relanzan la excepción; errores **no recuperables** (validación, límites, proveedor no configurado) marcan `FAILED` y no se reintentan.
- Los upserts por clave única hacen que un reintento no duplique prospectos ni candidatos.
- Los contadores se recalculan por operación real (created vs existing), no se incrementan a ciegas.
- `POST /discovery-runs` con `idempotencyKey` repetida devuelve la ejecución existente (`200`) en vez de crear otra (`201`).

### 5.4 Matriz de errores

| Situación | Estado del run | ¿Reintento? | Mensaje |
|---|---|---|---|
| Campaña ajena o inexistente | FAILED | no | `CAMPAIGN_NOT_FOUND` |
| Límite de ejecuciones/prospectos | FAILED | no | `CAMPAIGN_LIMIT_EXCEEDED` |
| Proveedor no configurado | PARTIAL/FAILED | no | `PROVIDER_NOT_CONFIGURED` |
| CSV ilegible o vacío | FAILED | no | `INVALID_CSV` |
| Error de red/BD en proveedor | RUNNING→reintento | sí (3) | último error en `providerStats` |
| Cancelación | CANCELLED | no | — |
| Error inesperado en el worker | FAILED tras intentos | sí (3) | `INTERNAL_ERROR` |

---

## 6. Diseño de pantallas

```text
/campaigns                      lista: estado, perfil, prospectos, pendientes de revisión, acciones
/campaigns/new                  formulario completo de campaña
/campaigns/:id                  detalle con pestañas
  ├─ Resumen                    datos, estado, límites, productos y últimas ejecuciones
  ├─ Configuración de búsqueda   proveedores (mock/csv habilitados; externos “no configurado”),
  │                             palabras clave, máx. resultados, confianza mínima
  ├─ Resultados de discovery    historial de ejecuciones, estado, estadísticas y errores por proveedor
  └─ Revisión de prospectos     tabla de candidatos: empresa, dominio, ciudad, fuente, fecha;
                                acciones Aceptar / Descartar con nota
```

Componentes: `CampaignForm`, `LocationEditor`, `IndustryTagsInput`, `ProductPicker`, `LimitsEditor`,
`ProviderSelector`, `DiscoveryRunTable` (con refresco automático cada 3 s mientras haya runs activos),
`ProspectReviewTable`, `CampaignStatusBadge`.

Estados de UI: carga, vacío (“aún no hay campañas”), error con reintento y éxito con mensaje. Los formularios
muestran los errores de validación (422) por campo.

---

## 7. Plan de pruebas

### 7.1 Unitarias (sin infraestructura)

| Prueba | Qué demuestra |
|---|---|
| `buildDedupeKey` con dominio | `https://WWW.Acme.com/x` → `domain:acme.com` |
| `buildDedupeKey` sin dominio | nombre+ciudad+país; distinta ciudad → clave distinta |
| Sin fusión aproximada | `Acme` y `Acme Digital` producen claves distintas |
| `searchConfigSchema` / `campaignLimitsSchema` | rechazan valores fuera de rango y aplican defaults |
| `createDiscoveryRunSchema` | exige `csv` si se selecciona `csv`; rechaza CSV de más de 2 MB |
| Registro de proveedores | externos no configurados quedan deshabilitados por defecto |
| Cálculo del límite efectivo | `min(perProvider, perRun, restantes)` nunca negativo |
| Transiciones de estado de campaña | rechaza transiciones inválidas |

### 7.2 Integración (requieren PostgreSQL; se omiten explícitamente sin él)

| Prueba | Qué demuestra |
|---|---|
| Aislamiento de campañas | B no puede leer, editar, cambiar estado ni ejecutar discovery de A |
| Aislamiento de ejecuciones | `GET /discovery-runs/:id` y `cancel` de A responden 404 para B |
| Aislamiento de candidatos | B no ve ni revisa `CampaignProspect` de A |
| Aislamiento de configuración | B no puede modificar `searchConfig`/`limits` de A |
| Aislamiento de productos | No se puede asociar un producto de B a una campaña de A |
| Idempotencia | Misma `idempotencyKey` devuelve el mismo run; se acota por organización |
| Deduplicación entre ejecuciones | El mismo dominio no crea dos prospectos |
| Enriquecimiento | Un segundo run completa campos vacíos y no sobrescribe datos existentes |
| Límites | Excedido `maxProspects`/`maxDiscoveryRuns` la ejecución falla con 409 |
| Revisión | `ACCEPTED`/`DISCARDED` queda registrado con usuario y fecha |
| Corrección y trazabilidad | Editar ciudad/dominio crea `ProspectCorrection` con valores anterior/nuevo; `discoveryMeta` y `Source` no cambian |
| Corrección duplicada | Corregir a una `dedupeKey` existente responde `409 DUPLICATE_PROSPECT` y no modifica nada |
| Cancelación | PENDING pasa a CANCELLED; RUNNING recibe `cancelRequestedAt`; terminado responde 409 y conserva el registro |
| Worker (mock/csv) | Crea candidatos, actualiza estadísticas y termina `SUCCEEDED` |
| Worker con proveedor que falla | Reintenta y termina `PARTIAL`/`FAILED` con `providerStats` |

### 7.3 Cola BullMQ (requiere Redis)

- Encolado, procesamiento y reintento: se omiten con motivo explícito si Redis no está disponible.
- Idempotencia por `jobId` y cancelación cooperativa.

Ejecución: `pwsh infrastructure/scripts/start-infra.ps1 -Migrate -IntegrationTests`.

---

## 8. Archivos que se modificarán

| Fase | Archivo | Cambio |
|---|---|---|
| 1 | `packages/database/prisma/schema.prisma` | Enums, campos y modelos de §2 |
| 1 | `packages/database/prisma/migrations/20261228150000_init` | Migración inicial (Sprint 01) |
| 1 | `packages/database/prisma/migrations/20261228200000_sprint02_campaign_discovery` | Migración de Sprint 02 |
| 1 | `packages/database/scripts/backfill-sprint02.ts` | Backfill de `normalizedName`/`dedupeKey` (pendiente: requiere BD) |
| 1 | `packages/shared/src/utils/company.ts` | `buildDedupeKey` con ciudad/país |
| 1 | `packages/shared/src/schemas/discovery.ts` | Nuevos esquemas |
| 1 | `packages/shared/src/schemas/campaign.ts` | `createCampaignSchema` / `updateCampaignSchema` |
| 1 | `packages/shared/src/index.ts` | Exportaciones |
| 1 | `packages/shared/test/schemas.test.ts` | 10 pruebas unitarias de contratos |
| 1 | `apps/api/src/modules/prospects/prospects.service.ts` | Upsert por `dedupeKey` |
| 1 | `apps/api/src/modules/campaigns/campaigns.routes.ts` | Esquema heredado hasta la Fase 2 |
| 2 | `apps/api/src/modules/campaigns/campaigns.routes.ts` | CRUD y transiciones |
| 2 | `apps/api/src/modules/campaigns/campaigns.service.ts` | Reglas de negocio y validación cruzada |
| 2 | `apps/api/src/modules/discovery/discovery.routes.ts` | Nuevos endpoints |
| 2 | `apps/api/src/modules/discovery/discovery.service.ts` | Creación de runs, idempotencia y encolado |
| 2 | `apps/api/src/modules/prospects/prospects.service.ts` | Usa el `dedupeKey` extendido |
| 2 | `apps/api/src/app.ts` | Registro de rutas |
| 2 | `apps/api/package.json` | `bullmq`/`ioredis` para encolar |
| 3 | `packages/workflows/src/queue.ts` | Conexión Redis, cola y helpers |
| 3 | `apps/worker/src/jobs/types.ts` | Tipos de trabajo de discovery |
| 3 | `apps/worker/src/processors/discovery-run.ts` | Procesador completo |
| 3 | `apps/worker/src/worker.ts` | Registro de la cola `discovery` |
| 4 | `apps/web/src/pages/CampaignsPage.tsx` | Lista |
| 4 | `apps/web/src/pages/CampaignNewPage.tsx` | Creación |
| 4 | `apps/web/src/pages/CampaignDetailPage.tsx` | Detalle con pestañas |
| 4 | `apps/web/src/features/campaigns/*` | Componentes de §6 |
| 4 | `apps/web/src/App.tsx`, `layouts/AppLayout.tsx` | Rutas y navegación |
| 5 | `apps/api/test/unit.test.ts` | Pruebas de §7.1 |
| 5 | `apps/api/test/integration/discovery.test.ts` | Pruebas de §7.2 |
| 5 | `apps/api/test/integration/tenant-isolation.test.ts` | Ampliación multi-tenant |
| 5 | `docs/architecture/sprint-02-design.md`, `PROJECT_STATUS.md`, `CHANGELOG.md` | Documentación |

---

## 9. Secuencia de implementación propuesta

1. **Fase 1 – Modelo y contratos** (`feat(sprint-02): data model and shared contracts`): esquema, migración, backfill, esquemas Zod, `dedupeKey`. Typecheck + unitarias.
2. **Fase 2 – API de campañas y discovery** (`feat(sprint-02): campaign and discovery API`): CRUD, transiciones, creación de runs con idempotencia, encolado, revisión. Pruebas de API.
3. **Fase 3 – Worker** (`feat(sprint-02): discovery worker`): cola, procesador, reintentos, estadísticas. Pruebas de integración con mock/csv.
4. **Fase 4 – Frontend** (`feat(sprint-02): campaign screens`): lista, creación, detalle con pestañas, revisión. Build de Vite.
5. **Fase 5 – Cierre** (`test(sprint-02): integration and tenant isolation`, `docs(sprint-02): status update`): pruebas de integración completas (con PostgreSQL), actualización de documentación y cierre del sprint.

Cada fase termina con `pnpm -r typecheck`, pruebas correspondientes y una entrada en `CHANGELOG.md`.
No se inicia la fase siguiente con errores críticos de la anterior.

---

## 10. Decisiones resueltas (v2.1)

Ya no quedan decisiones abiertas de la v2.0:

- **`maxAiCalls`**: eliminado de `limits` hasta que la IA forme parte de Discovery.
- **Edición durante la revisión**: permitida (`corrections` + `correctionReason`), con trazabilidad en
  `ProspectCorrection` y sin sobrescribir datos del proveedor.
- **Cancelación**: job pendiente se retira de la cola; job activo recibe `cancelRequestedAt` y lo
  detecta el worker entre operaciones; los terminados no se cancelan; el registro histórico se
  conserva. Detalle completo en `docs/architecture/state-machines.md`.
