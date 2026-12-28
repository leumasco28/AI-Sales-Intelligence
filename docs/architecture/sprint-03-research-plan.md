# Sprint 03 — Research & Enrichment: plan técnico

> **Estado:** APROBADO (2026-12-28) · **Versión:** 1.3 · **Fase 1 en implementación**
> La v1.1 incorporó la auditoría independiente (§3.0); la v1.2 resolvió sus 9 observaciones restantes (§3.0.1).
> La v1.3 registra las decisiones aprobadas por el usuario (§12.2).
> Este documento es solo de diseño: no se ha modificado código de producción.
> Documentos relacionados: [`campaigns-discovery.md`](./campaigns-discovery.md),
> [`state-machines.md`](./state-machines.md), [`specification-v1.md`](./specification-v1.md).

---

## 0. Objetivo y límites

Enriquecer prospectos descubiertos con información empresarial **fiable y trazable** para responder:
qué hace la empresa, si encaja con el cliente objetivo, qué productos podría necesitar, si hay señales
de compra, qué información es verificada/inferida/incierta/ausente y si merece la pena seguir
investigando.

La investigación **no** califica al prospecto como cliente, **no** crea contactos comerciales y
**no** inicia comunicaciones.

---

## 1. Análisis del código existente y reutilización

### 1.1 Infraestructura reutilizable (Sprint 02)

| Pieza | Ubicación | Uso en Sprint 03 |
|---|---|---|
| Cola y conexión Redis | `packages/workflows/src/queue.ts` (`createRedisConnection`, `DISCOVERY_JOB_OPTIONS`) | Generalizar a `enqueueRun`; la cola `research` ya está declarada en `apps/worker/src/jobs/types.ts` (`QUEUES.RESEARCH`) pero no se usa |
| Patrón de ejecución asíncrona | `apps/api/src/modules/discovery/discovery.service.ts:createDiscoveryRun`, `cancelDiscoveryRun` | Mismo patrón: run en BD + encolado idempotente + cancelación cooperativa |
| Worker con lock y recuperación | `apps/worker/src/worker.ts` (`lockDuration`, `stalledInterval`, `maxStalledCount`) | Cola `research` con su propio `Worker` (el archivo ya muestra dos colas en un proceso) |
| Procesador con reintentos | `apps/worker/src/processors/discovery-run.ts:processDiscoveryRun` | `NonRetryableError`, guardia de idempotencia, `closeRun` con estadísticas |
| Utilidades puras | `apps/worker/src/processors/discovery-pipeline.ts` (`withTimeout`, `aggregateRunOutcome`, `isCancellationRequested`, `dedupeBatch`, `computeEffectiveLimit`) | Reutilizar tal cual |
| Tenancy | `apps/api/src/middleware/tenant.ts:requireMembership` | Igual, con 404 para recursos ajenos |
| Revisión humana y correcciones | `apps/api/src/modules/discovery/review.service.ts:applyCorrections` (privada: se factoriza antes de reutilizar) | Mismo patrón para hallazgos (`ResearchFindingCorrection`) |
| Adaptador de IA | `packages/ai-core/src/index.ts:createAiProvider`, `validation/index.ts:parseAiJson`, `prompts/index.ts:wrapUntrustedContent` | Base directa para la extracción |
| Contrato RESEARCH | `packages/agents/src/contracts.ts:researchInputSchema`, `researchOutputSchema`; `packages/agents/src/research/index.ts:runResearchAgent` | Se **reemplaza** por un contrato único (ver §4.2 y R-7) |
| Persistencia | `ResearchReport`, `Source`, `AgentRun`, `Activity`, `ProspectCorrection` | Se amplían (`ResearchReport`, `Source`) y se crean `ResearchRun` y `ResearchFinding` |

### 1.2 Brechas verificadas

1. `ResearchReport` nunca se crea (`researchReport.create` no existe); solo se lee en el detalle del prospecto (`apps/api/src/modules/prospects/prospects.routes.ts:112`).
2. No existe `ResearchRun` ni productor/worker de la cola `research`.
3. `AgentRun` no tiene `bullJobId`, `attempts`, `cancelRequestedAt` ni `idempotencyKey`; nunca se crea desde la API.
4. `researchOutputSchema` no tiene confianza, ids de evidencia ni distinción verificado/inferido/desconocido.
5. `MockProvider` devuelve una forma fija que no satisface ningún esquema real de los agentes.
6. `OpenRouterProvider` ignora `responseFormat` aunque se solicite JSON.
7. No hay cuenta de tokens/coste ni tabla de invocaciones de IA (`AgentRun.tokensInput/Output` existen pero nadie los escribe).
8. `Source` no guarda hash de contenido, estado de verificación ni captura.
9. `Prospect.status` nunca pasa a `RESEARCHING`/`RESEARCHED`.
10. La misma regla de upsert está duplicada en `prospects.service.ts:upsertProspect` (API) y `persistCandidates` (worker).
11. No hay pruebas de `packages/agents`, `packages/ai-core` ni `packages/workflows`.
12. Los scripts `test` de `apps/api` y `apps/worker` enumeran archivos: todo test nuevo debe añadirse explícitamente.

### 1.3 Decisiones de reutilización

- **No** se toca `DiscoveryRun` ni su enum de estados (módulo estable y probado).
- Se crea `ResearchRun` con su propio enum del mismo conjunto de valores (D2).
- Se extraen solo utilidades ya puras y sin acoplamiento; lo acoplado a `prisma.discoveryRun` se replica adaptado.

---

## 2. Arquitectura propuesta

```text
Web (React)                         API (Fastify)                          Worker (BullMQ)
────────────                        ─────────────                          ───────────────
/prospects/:id ─ Investigación ──>  /prospects/:id/research-runs ──┐
  ├ Ejecuciones                     /research-runs/:id[/stats]     │ cola "research" (Redis)
  ├ Hallazgos y fuentes             /research-runs/:id/findings    │   jobId = researchRunId
  └ Revisión/historial              /findings/:id/review           │
                                     /prospects/:id/research-...   │
                                                                   v
                                                         processResearchRun
                                                         ├─ valida organización y pertenencia
                                                         ├─ aplica límites de la campaña
                                                         ├─ ResearchSourceProviders (manual/CSV/mock)
                                                         ├─ extracción con IA (Zod + prompt seguro)
                                                         ├─ persiste ResearchFinding (idempotente)
                                                         ├─ registra AiInvocation (tokens)
                                                         └─ estadísticas y estado final
                                                                   v
                                              ResearchReport (resumen) + revisión humana
```

Principios:
- La IA **propone**, el humano **decide**. Ningún hallazgo generado por IA llega a "verificado" sin revisión.
- Toda afirmación conserva su fuente, fecha, método y nivel de confianza.
- Los proveedores externos quedan deshabilitados por defecto.

---

## 3. Modelo de datos y cambios Prisma

### 3.0 Correcciones tras la auditoría independiente (v1.1)

| # | Problema | Corrección aplicada |
|---|---|---|
| 1 | `Organization` no declaraba las relaciones inversas | Añadidas en §3.3 |
| 2 | `ResearchReport.updatedAt` obligatorio rompería la migración | Nullable con default (§3.3) |
| 3 | Rutas `:orgId` incompatibles con `requireMembership` | Todas usan `:organizationId` (§4.1) |
| 4 | Contrato de creación sin campaña ni precedencia de configuración | `campaignId` + precedencia (§4.2) |
| 5 | `user-url` solicitable aunque D4 lo prohíbe | Fuera del enum público; flag de entorno (§5) |
| 6 | `AiInvocation` sin salida y caché no acotada por organización | `outputJson` + único `(organizationId, inputHash)` (§3.2) |
| 7 | Idempotencia de `Source` con `sourceKey` nullable | Clave determinista y truncada (§3.3, §3.4) |
| 8 | Nota manual sin URL y `Source.url` obligatorio | Identidad `note:<id>` (§3.3) |
| 9 | Corroboración no representable | `ResearchFindingEvidence` (§3.2) |
| 10 | Entradas de notas/CSV no persistidas | `inputNotes`/`inputCsv`; el job solo lleva ids (§3.2) |
| 11 | Perfil de negocio ausente en la investigación | Incluido en el contrato del agente (§4.2) |
| 12 | Riesgo de escritura sobre ejecuciones ajenas | Regla de tenancy en el worker (§7.4) |
| 13 | Contradicciones de estados terminales | Conjunto terminal único (§7.1) |
| 14 | Solapamiento `verificationStatus`/`reviewStatus` | Invariantes (§6.2) |
| 15 | Campos de configuración sin efecto | Precedencia y efecto (§4.2) |
| 16 | Campos de cumplimiento y purga incompletos | `purpose` + criterio de purga (§3.3, §11) |
| 17 | Pruebas omitidas tratadas como verdes | Regla de reporte (§10) |
| 18 | Afirmaciones inexactas | Corregidas (§1.1, §1.2, §13) |

### 3.0.1 Correcciones de la re-auditoría (v1.2)

| # | Problema | Corrección |
|---|---|---|
| R-1 | `Source.sourceKey` obligatoria sin backfill | §3.4: backfill y `SET NOT NULL` documentados; clave truncada a 300 con hash |
| R-2 | `Contact` declarado dos veces | Un único bloque (§3.3) |
| R-3 | Dos mecanismos de corrección de hallazgos | Mecanismo único: corrección registrada + `supersedesId` (§6.3), `CORRECTED` derivado y mapeo de verificación (§6.2) |
| R-4 | Cumplimiento incompleto | `purpose` en `Contact`; criterio de aceptación de purga (§11) |
| R-5 | §3.5 afirmaba un índice inexistente | Índice `@@index([campaignId, createdAt])` presente en `ResearchRun` (§3.2) |
| R-6 | Errores no recuperables sin `job.discard()` | Especificado en §7.4 |
| R-7 | Dos contratos de entrada del agente | Contrato único en `packages/agents` (§4.2) |
| R-8 | `user-url` visible en el enum público | Retirado hasta D4; el worker también valida el flag (§5) |
| R-9 | Tabla de pruebas con lectura ambigua | Sin “se omite si no hay” (§10) |

`prisma validate` sobre el esquema real completo es criterio de aceptación obligatorio de la Fase 1.

### 3.1 Enums nuevos

```prisma
enum ResearchRunStatus { PENDING RUNNING SUCCEEDED PARTIAL FAILED CANCELLED }
enum FindingKind { VERIFIED_FACT SOURCE_REPORTED AI_INTERPRETATION HYPOTHESIS MISSING }
enum VerificationStatus { UNVERIFIED CORROBORATED HUMAN_VERIFIED REJECTED }
enum FindingReviewStatus { PENDING ACCEPTED REJECTED CORRECTED }
enum ExtractionMethod { MANUAL CSV_IMPORT AI_EXTRACTION RULE }
enum ResearchSourceKind { MANUAL_NOTE CSV_IMPORT USER_URL COMPANY_WEBSITE SEARCH_API DIRECTORY }
enum DataSubjectType { COMPANY PERSON MIXED }
```

> `ResearchRunStatus` comparte valores con `DiscoveryRunStatus` para mantener la nomenclatura.
> Los valores se declaran una sola vez en `packages/shared`; `packages/integrations` no importa enums de Prisma.

### 3.2 Modelos nuevos

```prisma
model ResearchRun {
  id                String            @id @default(uuid()) @db.Uuid
  organizationId    String            @map("organization_id") @db.Uuid
  prospectId        String            @map("prospect_id") @db.Uuid
  campaignId        String?           @map("campaign_id") @db.Uuid
  idempotencyKey    String            @map("idempotency_key") @db.VarChar(200)
  status            ResearchRunStatus @default(PENDING)
  providers         String[]          @default([]) @db.VarChar(50)
  config            Json?
  // Entrada de la ejecución: se persiste aquí y el job de BullMQ solo lleva ids.
  inputNotes        String?           @map("input_notes")
  inputCsv          String?           @map("input_csv")
  aiProvider        String?           @map("ai_provider") @db.VarChar(100)
  aiModel           String?           @map("ai_model") @db.VarChar(150)
  bullJobId         String?           @map("bull_job_id") @db.VarChar(100)
  attempts          Int               @default(0)
  sourcesCount      Int               @default(0) @map("sources_count")
  findingsCount     Int               @default(0) @map("findings_count")
  missingCount      Int               @default(0) @map("missing_count")
  aiCalls           Int               @default(0) @map("ai_calls")
  tokensInput       Int?              @map("tokens_input")
  tokensOutput      Int?              @map("tokens_output")
  providerStats     Json?             @map("provider_stats")
  errorMessage      String?           @map("error_message")
  cancelRequestedAt DateTime?         @map("cancel_requested_at") @db.Timestamptz(6)
  startedAt         DateTime?         @map("started_at") @db.Timestamptz(6)
  finishedAt        DateTime?         @map("finished_at") @db.Timestamptz(6)
  createdBy         String?           @map("created_by") @db.Uuid
  createdAt         DateTime          @default(now()) @map("created_at") @db.Timestamptz(6)
  updatedAt         DateTime          @updatedAt @map("updated_at") @db.Timestamptz(6)

  organization Organization        @relation(fields: [organizationId], references: [id], onDelete: Cascade)
  prospect     Prospect            @relation(fields: [prospectId], references: [id], onDelete: Cascade)
  campaign     Campaign?           @relation(fields: [campaignId], references: [id], onDelete: SetNull)
  findings     ResearchFinding[]
  report       ResearchReport?
  invocations  AiInvocation[]

  @@unique([organizationId, idempotencyKey])
  @@index([prospectId, createdAt])
  @@index([organizationId, status])
  @@index([campaignId, createdAt])
  @@map("research_runs")
}

model ResearchFinding {
  id                 String              @id @default(uuid()) @db.Uuid
  organizationId     String              @map("organization_id") @db.Uuid
  researchRunId      String              @map("research_run_id") @db.Uuid
  prospectId         String              @map("prospect_id") @db.Uuid
  sourceId           String?             @map("source_id") @db.Uuid
  findingKey         String              @map("finding_key") @db.VarChar(128)
  category           String              @db.VarChar(40)
  claim              String
  kind               FindingKind
  confidence         Float               @db.Real
  verificationStatus VerificationStatus  @default(UNVERIFIED) @map("verification_status")
  extractionMethod   ExtractionMethod    @map("extraction_method")
  evidenceQuote      String?             @map("evidence_quote")
  contentHash        String?             @map("content_hash") @db.VarChar(64)
  reviewStatus       FindingReviewStatus @default(PENDING) @map("review_status")
  reviewedBy         String?             @map("reviewed_by") @db.Uuid
  reviewedAt         DateTime?           @map("reviewed_at") @db.Timestamptz(6)
  reviewNote         String?             @map("review_note")
  supersedesId       String?             @map("supersedes_id") @db.Uuid
  metadata           Json?
  createdAt          DateTime            @default(now()) @map("created_at") @db.Timestamptz(6)
  updatedAt          DateTime            @updatedAt @map("updated_at") @db.Timestamptz(6)

  organization Organization               @relation(fields: [organizationId], references: [id], onDelete: Cascade)
  researchRun  ResearchRun                @relation(fields: [researchRunId], references: [id], onDelete: Cascade)
  prospect     Prospect                   @relation(fields: [prospectId], references: [id], onDelete: Cascade)
  source       Source?                    @relation(fields: [sourceId], references: [id], onDelete: SetNull)
  reviewer     User?                      @relation("FindingReviewer", fields: [reviewedBy], references: [id], onDelete: SetNull)
  supersedes   ResearchFinding?           @relation("FindingSupersedes", fields: [supersedesId], references: [id], onDelete: SetNull)
  supersededBy ResearchFinding[]          @relation("FindingSupersedes")
  corrections  ResearchFindingCorrection[]
  evidence     ResearchFindingEvidence[]

  @@unique([researchRunId, findingKey])
  @@index([prospectId, createdAt])
  @@index([organizationId, reviewStatus])
  @@map("research_findings")
}

model ResearchFindingCorrection {
  id             String   @id @default(uuid()) @db.Uuid
  organizationId String   @map("organization_id") @db.Uuid
  findingId      String   @map("finding_id") @db.Uuid
  correctedBy    String?  @map("corrected_by") @db.Uuid
  changes        Json                                          // [{ field, previousValue, newValue }]
  reason         String?
  createdAt      DateTime @default(now()) @map("created_at") @db.Timestamptz(6)

  organization Organization    @relation(fields: [organizationId], references: [id], onDelete: Cascade)
  finding      ResearchFinding @relation(fields: [findingId], references: [id], onDelete: Cascade)
  user         User?           @relation(fields: [correctedBy], references: [id], onDelete: SetNull)

  @@index([findingId, createdAt])
  @@index([organizationId])
  @@map("research_finding_corrections")
}

// Evidencia por hallazgo: permite corroborar una misma afirmación con fuentes independientes.
model ResearchFindingEvidence {
  id          String   @id @default(uuid()) @db.Uuid
  findingId   String   @map("finding_id") @db.Uuid
  sourceId    String?  @map("source_id") @db.Uuid
  quote       String?
  contentHash String?  @map("content_hash") @db.VarChar(64)
  createdAt   DateTime @default(now()) @map("created_at") @db.Timestamptz(6)

  finding ResearchFinding @relation(fields: [findingId], references: [id], onDelete: Cascade)
  source  Source?         @relation(fields: [sourceId], references: [id], onDelete: SetNull)

  @@unique([findingId, sourceId])
  @@map("research_finding_evidence")
}

// Registro de cada llamada al modelo: tokens, coste y caché por hash de entrada.
model AiInvocation {
  id             String   @id @default(uuid()) @db.Uuid
  organizationId String   @map("organization_id") @db.Uuid
  researchRunId  String?  @map("research_run_id") @db.Uuid
  provider       String   @db.VarChar(50)
  model          String   @db.VarChar(150)
  purpose        String   @db.VarChar(50)
  inputHash      String   @map("input_hash") @db.VarChar(64)
  outputJson     Json?    @map("output_json")                 // salida validada que sirve de caché
  status         String   @db.VarChar(30)                     // SUCCEEDED | FAILED | CACHED
  tokensInput    Int?     @map("tokens_input")
  tokensOutput   Int?     @map("tokens_output")
  durationMs     Int?     @map("duration_ms")
  errorMessage   String?  @map("error_message")
  createdAt      DateTime @default(now()) @map("created_at") @db.Timestamptz(6)

  organization Organization @relation(fields: [organizationId], references: [id], onDelete: Cascade)
  researchRun  ResearchRun? @relation(fields: [researchRunId], references: [id], onDelete: Cascade)

  // La caché se consulta siempre filtrando por organización: nunca cruza tenants.
  @@unique([organizationId, inputHash])
  @@index([organizationId, createdAt])
  @@map("ai_invocations")
}
```

### 3.3 Ampliaciones de modelos existentes (aditivas)

```prisma
model Source {
  sourceKind   ResearchSourceKind? @map("source_kind")
  // Determinista y truncada: `providerId:<url normalizada>` (máx. 300, con hash si excede)
  // o `note:<id>` para notas manuales.
  sourceKey    String              @map("source_key") @db.VarChar(300)
  contentHash  String?             @map("content_hash") @db.VarChar(64)
  httpStatus   Int?                @map("http_status")
  contentType  String?             @map("content_type") @db.VarChar(100)
  excerpt      String?             // extracto acotado, nunca HTML completo
  // Retención (D6): el contenido bruto vence a los 180 días por defecto (configurable,
  // ajuste operativo, no legal). Tras la purga solo queda el mínimo de auditoría.
  retentionUntil DateTime?         @map("retention_until") @db.Timestamptz(6)
  purgedAt       DateTime?         @map("purged_at") @db.Timestamptz(6)
  findings        ResearchFinding[]
  findingEvidence ResearchFindingEvidence[]
}
// El upsert de Source actualiza SOLO title, excerpt y contentHash; conserva accessedAt
// y la evidencia original. Una nota manual usa url = `note:<id>` (Source.url es obligatorio).

model ResearchReport {
  researchRunId String?             @unique @map("research_run_id") @db.Uuid
  confidence    Float?
  missingInfo   Json?               @map("missing_info")
  reviewStatus  FindingReviewStatus @default(PENDING) @map("review_status")
  reviewedBy    String?             @map("reviewed_by") @db.Uuid
  reviewedAt    DateTime?           @map("reviewed_at") @db.Timestamptz(6)
  // Nullable + default: la migración funciona con filas existentes.
  updatedAt     DateTime?           @default(now()) @updatedAt @map("updated_at") @db.Timestamptz(6)
  researchRun   ResearchRun?        @relation(fields: [researchRunId], references: [id], onDelete: SetNull)
}

model Campaign {
  researchConfig Json?          @map("research_config")   // validado con researchConfigSchema
  researchRuns   ResearchRun[]
}

model Prospect {
  researchRuns ResearchRun[]
  findings     ResearchFinding[]
}

// El contacto nominativo es dato personal: estos campos no autorizan marketing.
model Contact {
  legalBasis      String?         @map("legal_basis") @db.VarChar(50)   // pendiente de decisión jurídica D1
  purpose         String?         @db.VarChar(50)                        // p. ej. RESEARCH_REVIEW
  doNotContact    Boolean         @default(false) @map("do_not_contact")
  lastVerifiedAt  DateTime?       @map("last_verified_at") @db.Timestamptz(6)
  dataSubjectType DataSubjectType @default(PERSON) @map("data_subject_type")
}

model User {
  findingsReviewed   ResearchFinding[]           @relation("FindingReviewer")
  findingCorrections ResearchFindingCorrection[]
}

// Relaciones inversas obligatorias para los modelos nuevos (Prisma las exige).
model Organization {
  researchRuns               ResearchRun[]
  researchFindings           ResearchFinding[]
  researchFindingCorrections ResearchFindingCorrection[]
  aiInvocations              AiInvocation[]
}
```

`campaignLimitsSchema` **añade** (no recupera) `maxAiCalls`, `maxResearchRuns` y `maxSourcesPerRun`.

### 3.4 Migración

`prisma migrate dev --name sprint03_research_enrichment`, con PostgreSQL disponible en el entorno.
Todas las columnas nuevas son nullable o tienen default (`ResearchReport.updatedAt` nullable con
`@default(now())`). Excepción documentada: `Source.sourceKey` pasa de nullable a `NOT NULL`, por lo que
el SQL incluye, antes del `SET NOT NULL`:

```sql
-- Backfill de source_key para filas antiguas (PostgreSQL real; el SQL de Prisma se revisa a mano).
UPDATE sources
   SET source_key = left(coalesce(provider_id, 'manual') || ':' || coalesce(url, 'sin-url'), 250)
                   || ':' || left(md5(id::text), 40)
 WHERE source_key IS NULL;
ALTER TABLE sources ALTER COLUMN source_key SET NOT NULL;
```

La clave que genera el código se trunca con hash a 300 caracteres (`providerId:url` larga no
desborda). La migración se aplica y verifica en PostgreSQL antes de aceptar la Fase 1, también sobre
una copia con datos del Sprint 02.

### 3.5 Endurecimiento pendiente (deuda aceptada)

- `CHECK (confidence BETWEEN 0 AND 1)` y `CHECK` de `status`/`kind` añadidos manualmente al SQL (Prisma no los expone).
- `AiInvocation.status`/`purpose` como enums en `shared` cuando se estabilicen los valores.
- Logs redactados: se registran ids y hashes, nunca contenido de fuentes ni datos personales.
- `wrapUntrustedContent` reforzado con delimitadores por ejecución (nonce) y presupuesto total de prompt.

---

## 4. API

### 4.1 Endpoints

| Método | Ruta | Rol | Descripción |
|---|---|---|---|
| POST | `/organizations/:organizationId/prospects/:prospectId/research-runs` | RESEARCHER | Crea y encola (`202`; `200` si repite `idempotencyKey`) |
| GET | `/organizations/:organizationId/prospects/:prospectId/research-runs` | VIEWER | Historial del prospecto (paginado) |
| GET | `/organizations/:organizationId/research-runs/:runId` | VIEWER | Estado y metadatos |
| GET | `/organizations/:organizationId/research-runs/:runId/stats` | VIEWER | Contadores, tokens y errores por proveedor |
| GET | `/organizations/:organizationId/research-runs/:runId/findings` | VIEWER | Hallazgos (filtros `kind`, `reviewStatus`, `category`, paginado) |
| GET | `/organizations/:organizationId/research-runs/:runId/report` | VIEWER | Informe resumido |
| POST | `/organizations/:organizationId/research-runs/:runId/cancel` | RESEARCHER | Cancelación controlada (`200`/`202`/`409`) |
| PATCH | `/organizations/:organizationId/research-findings/:findingId/review` | RESEARCHER | Aceptar, rechazar o corregir con motivo |
| GET | `/organizations/:organizationId/research-findings/:findingId/history` | VIEWER | Correcciones del hallazgo |
| POST | `/organizations/:organizationId/prospects/:prospectId/research-sources` | RESEARCHER | Registra una fuente manual sin ejecutar |
| POST | `/organizations/:organizationId/prospects/:prospectId/research-notes` | RESEARCHER | Nota manual de investigación |

El nombre del parámetro es `:organizationId` a propósito: `requireMembership` lee
`request.params.organizationId` (`apps/api/src/middleware/tenant.ts:26-29`).

### 4.2 Contratos Zod

```ts
// packages/shared/src/schemas/research.ts
// `user-url` se incorporará solo si se aprueba D4.
export const RESEARCH_PROVIDER_IDS = ['manual', 'csv', 'mock'] as const;

export const researchConfigSchema = z.object({
  providers: z.array(z.enum(RESEARCH_PROVIDER_IDS)).min(1).default(['manual']),
  aiEnabled: z.boolean().default(true),
  maxSources: z.number().int().min(1).max(50).default(10),
  minConfidence: z.number().min(0).max(1).default(0),
  focusAreas: z.array(z.enum(['ACTIVITY','SECTOR','SIZE','LOCATION','PRODUCTS','NEEDS','BUYING_SIGNALS'])).default([]),
});

export const createResearchRunSchema = z.object({
  idempotencyKey: z.string().min(8).max(200).optional(),
  campaignId: z.string().uuid().optional(),   // debe pertenecer a la organización y contener al prospecto
  providers: z.array(z.enum(RESEARCH_PROVIDER_IDS)).min(1).optional(),
  notes: z.string().min(1).max(20_000).optional(),     // proveedor manual
  csv: z.string().min(1).max(2_000_000).optional(),    // proveedor csv
}).refine((v) => !v.providers?.includes('manual') || Boolean(v.notes), { path: ['notes'], message: '...' })
  .refine((v) => !v.providers?.includes('csv') || Boolean(v.csv), { path: ['csv'], message: '...' });
```

```ts
// packages/agents/src/contracts.ts  (contrato ÚNICO: reemplaza a researchInputSchema)
export const researchAgentInputSchema = z.object({
  businessProfile: z.object({
    name: z.string(), description: z.string().nullable(), valueProposition: z.string().nullable(),
  }),
  prospect: z.object({
    companyName: z.string(), domain: z.string().nullable(), city: z.string().nullable(),
    country: z.string().nullable(), industry: z.string().nullable(),
  }),
  focusAreas: z.array(z.string()).default([]),
  // Las fuentes se referencian por ÍNDICE: el modelo nunca inventa URLs.
  sources: z.array(z.object({
    index: z.number().int().min(0),
    url: z.string().nullable(),
    title: z.string().nullable(),
    content: z.string().max(50_000),
  })),
});

// Salida de extracción: la IA NUNCA puede emitir VERIFIED_FACT ni HYPOTHESIS.
export const researchExtractionOutputSchema = z.object({
  summary: z.string().max(5000),
  fitAssessment: z.object({ level: z.enum(['HIGH','MEDIUM','LOW','UNKNOWN']), rationale: z.string().max(1000) }),
  findings: z.array(z.object({
    category: z.enum(['ACTIVITY','SECTOR','SIZE','LOCATION','PRODUCTS','NEEDS','BUYING_SIGNALS']),
    claim: z.string().min(3).max(500),
    kind: z.enum(['SOURCE_REPORTED','AI_INTERPRETATION','MISSING']),
    confidence: z.number().min(0).max(1),
    sourceIndex: z.number().int().min(0).nullable(),
    evidenceQuote: z.string().max(500).nullable(),
  })).max(100),
  missing: z.array(z.string().max(300)).max(50),
});
```

```ts
// packages/shared: revisión de un hallazgo
export const reviewFindingSchema = z.object({
  decision: z.enum(['ACCEPTED', 'REJECTED', 'CORRECTED']),
  note: z.string().max(1000).optional(),
  corrections: z.object({
    claim: z.string().min(3).max(500).optional(),
    kind: z.enum(['VERIFIED_FACT','SOURCE_REPORTED','AI_INTERPRETATION','HYPOTHESIS','MISSING']).optional(),
    confidence: z.number().min(0).max(1).optional(),
    category: z.string().max(40).optional(),
  }).optional(),
  correctionReason: z.string().max(500).optional(),
}).refine((v) => v.decision !== 'CORRECTED' || Boolean(v.corrections), {
  message: 'CORRECTED requiere correcciones',
});
```

Reglas:
- El cliente **no** puede enviar `organizationId` en el cuerpo: se ignora y manda el de la ruta.
- **Precedencia de configuración:** `ResearchRun.config` > `campaign.researchConfig` > valores por defecto de
  `researchConfigSchema`. Con campaña, sus límites siempre aplican.
- `maxSources` del run se acota a `min(config.maxSources, limits.maxSourcesPerRun)`.
- `aiEnabled: false` omite la extracción con IA; `minConfidence` descarta hallazgos por debajo; `focusAreas`
  se envía al prompt y filtra categorías del informe.
- Un hallazgo `VERIFIED_FACT` o `HYPOTHESIS` solo lo puede fijar un `MANAGER` (ver §6.2).

---

## 5. Proveedores de investigación

```ts
// packages/integrations/src/research/types.ts
export interface ResearchSourceInput {
  kind: ResearchSourceKindLiteral;   // literal propio, NO enum de Prisma
  url: string | null;                // null = nota manual (Source.url = `note:<id>`)
  title: string | null;
  content: string;                   // texto plano acotado
  retrievedAt: string;               // ISO-8601
  providerId: string;
  metadata: Record<string, unknown>;
}

export interface ResearchContext {
  organizationId: string;
  prospect: { companyName: string; domain: string | null; city: string | null; country: string | null; industry: string | null };
  config: ResearchConfig;
  inputs: { notes?: string; csv?: string; urls?: string[] };
}

export interface ResearchSourceProvider {
  readonly id: string;
  readonly requiresApiKey: boolean;
  readonly enabledByDefault: boolean;
  isConfigured(ctx: ResearchContext): boolean;
  collect(ctx: ResearchContext): Promise<ResearchSourceInput[]>;
}
```

| Proveedor | Origen | Por defecto | Costo | Estado en Sprint 03 |
|---|---|---|---|---|
| `ManualNotesProvider` | Notas escritas por el usuario | Habilitado | 0 | Implementado |
| `CsvResearchProvider` | CSV con datos ya recopilados | Habilitado | 0 | Implementado |
| `MockResearchProvider` | Datos deterministas para pruebas | Habilitado (dev/test) | 0 | Implementado |
| `UserUrlProvider` | URL aportada por el usuario | **Deshabilitado** | 0 | Código implementado; la API y el worker lo rechazan salvo `RESEARCH_ENABLE_USER_URL=true` (D4) |
| `CompanyWebsiteProvider` | Sitio del propio prospecto | **Deshabilitado** | 0 | Interfaz preparada |
| `SearchApiProvider` | API de búsqueda | **Deshabilitado** | Según proveedor | Interfaz preparada |
| `DirectoryProvider` | Directorios públicos | **Deshabilitado** | Según proveedor | Interfaz preparada |

`UserUrlProvider` (cuando se apruebe) deberá: respetar `robots.txt`, enviar `User-Agent` identificable,
limitar tamaño por fuente, aceptar solo `text/html`/`text/plain`, bloquear IPs privadas/loopback en cada
redirección (SSRF), no seguir redirecciones fuera del dominio y convertir el HTML a texto plano antes de
guardarlo.

**Evaluación de fuentes:**

| Fuente | Riesgo | Recomendación |
|---|---|---|
| Sitio web de la empresa | Bajo | Preferente cuando se habilite, con robots y rate limit |
| Directorios/registros públicos oficiales | Bajo | Preferente (fuente oficial) |
| Perfiles de empresa públicos | Medio | Evaluar ToS antes de automatizar |
| API de búsqueda | Medio | Solo con clave del usuario, deshabilitada |
| URL aportada por el usuario | Bajo/medio | Habilitar con controles; hoy desactivada |
| CSV importado | Bajo | Habilitado |
| Notas manuales | Bajo | Habilitado |
| Redes sociales / plataformas con login | Alto | **No** automatizar |

---

## 6. Modelo de evidencia y confianza

### 6.1 Tipos de hallazgo

| `kind` | Significado | Quién puede crearlo |
|---|---|---|
| `VERIFIED_FACT` | Corroborado y revisado por una persona | Solo revisión humana |
| `SOURCE_REPORTED` | La fuente lo afirma; sin verificación independiente | IA, CSV, manual |
| `AI_INTERPRETATION` | Inferencia del modelo | Solo IA |
| `HYPOTHESIS` | Propuesta abierta | Solo humano |
| `MISSING` | Dato no encontrado (explícito) | IA o proveedor |

Regla dura: **la IA nunca puede escribir `VERIFIED_FACT` ni `HYPOTHESIS`**; lo impone el esquema de salida
y una validación adicional por origen en el backend.

### 6.2 Confianza y verificación

- `confidence` ∈ [0, 1]; bandas `HIGH` ≥ 0.75, `MEDIUM` ≥ 0.50, `LOW` < 0.50. No es veracidad.
- `verificationStatus`: `UNVERIFIED` → `CORROBORATED` (≥ 2 fuentes independientes) → `HUMAN_VERIFIED` o `REJECTED`.
- Mapeo de revisión a verificación:
  - `ACCEPTED` → `HUMAN_VERIFIED` (solo lo hace un humano con rol suficiente).
  - `REJECTED` → `REJECTED`.
  - `CORRECTED` → se mantiene el estado calculado (`UNVERIFIED`/`CORROBORATED`) salvo que la corrección fije `VERIFIED_FACT`, que exige rol `MANAGER` y pasa a `HUMAN_VERIFIED`.
- Invariantes:
  - `kind = VERIFIED_FACT` ⇒ `verificationStatus = HUMAN_VERIFIED` y `reviewStatus ∈ {ACCEPTED, CORRECTED}`.
  - `kind = AI_INTERPRETATION` ⇒ `extractionMethod = AI_EXTRACTION`; la IA nunca asigna `HUMAN_VERIFIED`.
  - `reviewStatus = CORRECTED` ⇔ existe al menos una `ResearchFindingCorrection`.

### 6.3 Evidencia y correcciones

Cada hallazgo guarda su `sourceId` principal, `evidenceQuote`, `contentHash`, `extractionMethod` y organización;
la evidencia adicional vive en `ResearchFindingEvidence`. Mecanismo **único** de corrección:

1. Se crea un hallazgo nuevo (fila inmutable) con `supersedesId` apuntando al anterior y los valores corregidos.
2. El hallazgo anterior pasa a `reviewStatus = CORRECTED` y el nuevo queda `PENDING`.
3. Se registra una `ResearchFindingCorrection` con `[{ field, previousValue, newValue }]`, motivo, usuario y fecha.

Los datos originales nunca se sobrescriben. La IA no participa en este paso.

### 6.4 Idempotencia

`findingKey = sha256(category | claim normalizado | sourceUrlNormalizada ?? 'none')`; único
`(researchRunId, findingKey)`. La evidencia adicional de la misma afirmación se añade a
`ResearchFindingEvidence`, no como otra fila.

---

## 7. Cola y ciclo de vida del worker

### 7.1 Estados

```text
PENDING → RUNNING → SUCCEEDED | PARTIAL | FAILED
PENDING → CANCELLED            (retirado de la cola)
RUNNING → CANCELLED           (cooperativa entre fuentes / antes de llamar a la IA)
FAILED → RUNNING              (reintento de BullMQ mientras queden intentos)
```

Terminales (idéntico en API, worker y UI): `SUCCEEDED`, `PARTIAL`, `FAILED`, `CANCELLED`.
`PARTIAL` es terminal y no se reintenta; un reintento solo aplica a `FAILED` mientras queden intentos.

### 7.2 Parámetros

- Cola `research`, job `research-run`, `jobId = researchRunId`, `attempts: 3`, backoff exponencial 5 s.
- Worker `concurrency: 1`, `lockDuration: 120_000`, `stalledInterval: 30_000`, `maxStalledCount: 2`.

### 7.3 Flujo del procesador

1. **Carga**: `ResearchRun` por `id` **y** `organizationId` del job; si no existe → error no recuperable.
2. **Idempotencia**: si el estado es terminal (`SUCCEEDED`, `PARTIAL`, `CANCELLED`) → termina sin efectos.
3. **Cancelación previa**: si `cancelRequestedAt` → `CANCELLED` y fin.
4. **Pertenencia**: prospecto, campaña (si existe) y organización coinciden; la campaña no está archivada.
5. **Límites**: `maxResearchRuns`, `maxSourcesPerRun`, `maxAiCalls`; si se excede → `FAILED` no recuperable.
6. **Inicialización**: `attempts++`, `RUNNING`, `startedAt`.
7. **Proveedores**: selección por configuración efectiva; los no configurados se registran como error de ese proveedor sin detener a los demás.
8. **Recolección** con timeout por proveedor (60 s) y chequeo de cancelación entre proveedores.
9. **Normalización**: texto plano, longitud máxima, deduplicación por `(url, contentHash)`, descarte de tipos no permitidos.
10. **Extracción con IA**: prompt con contenido delimitado, salida validada con Zod, registrada en `AiInvocation` y cacheada por `inputHash` (siempre por organización).
11. **Persistencia idempotente** en transacción: `Source` (upsert por `sourceKey`), `ResearchFinding` (upsert por `findingKey`), `ResearchReport` (upsert por `researchRunId`).
12. **Prospecto**: **no** se cambia `Prospect.status` (D5). La investigación vive en `ResearchRun`.
13. **Cierre** (`closeRun`): estadísticas y estado final; `finishedAt` se escribe también en error.

### 7.4 Errores

| Situación | Estado | ¿Reintento? | Código |
|---|---|---|---|
| Run o prospecto ajenos / inexistentes | Sin escritura en BD | No (`job.discard()`) | `RESEARCH_RUN_NOT_FOUND` |
| Campaña archivada o pausada | FAILED | No (`job.discard()`) | `CAMPAIGN_NOT_RUNNABLE` |
| Configuración inválida | FAILED | No (`job.discard()`) | `INVALID_RESEARCH_CONFIG` |
| Límite de ejecuciones/IA/fuentes | FAILED | No (`job.discard()`) | `CAMPAIGN_LIMIT_EXCEEDED` |
| Proveedor no configurado | PARTIAL/FAILED | No | `PROVIDER_NOT_CONFIGURED` |
| Timeout o error de red/BD | FAILED tras agotar intentos | Sí (3) | último error en `providerStats` |
| Salida de IA inválida | PARTIAL si hay hallazgos válidos; FAILED si no | No | registrado en `AiInvocation` |
| Cancelación | CANCELLED | No | — |

Regla de tenancy: un run ajeno se rechaza **antes** de cualquier `update`; toda escritura va precedida de
`findFirst({ id, organizationId })`, igual para hallazgos y correcciones.

### 7.5 Recuperación

`jobId = researchRunId` + estado en BD: un reproceso no duplica (upserts por claves únicas). Los contadores
se recalculan por operación real. Si el worker muere, BullMQ lo marca `stalled` y lo reintenta.

---

## 8. Amenazas, seguridad y privacidad

| Riesgo | Impacto | Mitigación propuesta | Prioridad |
|---|---|---|---|
| Fuga cruzada entre tenants (caché, cola, objeto, log) | Muy alto | `organizationId` en toda clave y fila; validación en worker; pruebas negativas | Alta |
| Prompt injection desde HTML/fuente | Alto | `wrapUntrustedContent`, texto saneado, sin ejecución, salida Zod, mínimo privilegio | Alta |
| Alucinación presentada como hecho | Alto | `kind` tipado, cita + hash, revisión humana, marca visible | Alta |
| Contacto público usado para marketing sin base legal | Alto | `purpose` y estado de permiso obligatorios; sin envío | Alta |
| Scraping contra ToS o bypass | Alto | Registro de términos por fuente, allowlist, rate limit, UA identificable | Alta |
| Persistencia de datos personales innecesarios | Medio | Minimización, descarte de sensibles, retención por campo | Media |
| PII en logs o trazas de IA | Medio | Redacción, no loggear contenido | Media |
| SSRF al seguir enlaces del contenido | Medio | No seguir URLs del contenido; allowlist; egress restringido | Media |
| Retención indefinida | Medio | Política por campo + job de purga | Media |
| Transferencia de datos a proveedores de IA | Alto | Acuerdos, región, retención cero si aplica; revisión jurídica | Alta |

Reglas de privacidad:
- Distinguir empresa de persona (`DataSubjectType`); un contacto nominativo es dato personal.
- La disponibilidad pública **no** es autorización de marketing: `doNotContact` y el estado de permiso
  son obligatorios antes de cualquier comunicación (que hoy no existe).
- No persistir datos sensibles; si una fuente los trae, descartarlos.
- Guardar extractos acotados y hash, no el HTML completo.
- Retención propuesta (a validar jurídicamente): evidencia bruta 6–12 meses; contactos mientras haya
  finalidad y permiso; logs 30–90 días sin PII.

Defensas de prompt injection:
- Contenido externo entre `<untrusted_source>` (con nonce por ejecución) e instrucción explícita.
- El modelo no recibe herramientas ni permiso de escritura: solo devuelve JSON validado.
- Las fuentes se referencian por índice; el backend las mapea a `Source` reales.
- Los campos de salida están limitados por tipo y longitud; los extra se descartan.
- Nunca se ejecuta código ni se siguen enlaces propuestos por el modelo.
- Se guarda el hash de la entrada, no secretos.

---

## 9. Frontend

```text
/prospects/:prospectId
  ├ Resumen          datos del prospecto + fuentes + últimos estados
  ├ Investigación    configurar y lanzar ejecuciones; lista con estado, estadísticas, errores por
  │                  proveedor, cancelar y reintentar; refresco automático si hay ejecuciones activas
  ├ Hallazgos        por categoría con:
  │                  · chip de tipo (Hecho verificado / Reportado / Interpretación de IA / Hipótesis / No encontrado)
  │                  · confianza y estado de verificación
  │                  · cita de evidencia y enlace a la fuente (URL, proveedor, fecha, hash)
  │                  · filtros por tipo, categoría y estado de revisión
  ├ Revisión         aceptar / rechazar / corregir con motivo; historial de correcciones
  └ Informe          qué hace la empresa, encaje, necesidades posibles, señales de compra,
                     información ausente y recomendación de seguir investigando

/campaigns/:id
  └ pestaña Investigación   ejecuciones de la campaña y acceso a cada prospecto
```

Reglas visuales:
- Cada hallazgo muestra etiqueta textual además del color.
- "Interpretación de IA" siempre visible con su confianza, nunca con el estilo de "hecho verificado".
- "No encontrado" es una tarjeta explícita, no un vacío ambiguo.
- Errores de API con mensaje del backend y acción de reintento.
- Estados de carga, vacío, error y éxito en todas las listas y formularios.
- Acciones ocultas según rol (la API vuelve a validar).

Componentes: `ResearchConfigForm`, `ResearchRunCard`, `ResearchRunList`, `FindingBadge`, `ConfidenceBar`,
`EvidenceSourceLink`, `FindingReviewForm`, `FindingHistory`, `ResearchReportSummary`, `MissingInfoList`.

---

## 10. Estrategia de pruebas

| Nivel | Pruebas | Infraestructura |
|---|---|---|
| Unitarias `shared` | `researchConfigSchema`, `createResearchRunSchema`, `reviewFindingSchema`, límites, reglas de `kind` por origen | Ninguna |
| Unitarias `integrations` | Proveedores manual/CSV/mock: normalización, límites, contenido no confiable como datos, deduplicación de fuentes | Ninguna |
| Unitarias `ai-core` | `MockProvider` compatible con esquemas, `parseAiJson`, neutralización de `<untrusted_source>`, truncado | Ninguna |
| Unitarias `agents` | Extracción: salida válida, referencias por índice, la IA no emite `VERIFIED_FACT`, ausencias explícitas | Ninguna |
| Unitarias `worker` | `findingKey`, bandas de confianza, agregación de resultado, límites efectivos, cancelación, merge de metadatos | Ninguna |
| Unitarias `web` | Formateadores de etiquetas y niveles | Ninguna |
| Integración API | Crear run, historial, consulta, estadísticas, hallazgos, informe, revisión con corrección e historial, idempotencia, cancelación, límites | PostgreSQL real |
| Integración multi-tenant | Todas las rutas con sesión de otra organización → 404; fuentes y correcciones ajenas invisibles; `organizationId` del cuerpo ignorado | PostgreSQL real |
| Integración worker | Run completo con mock/CSV, reintento sin duplicados, cancelación durante el proceso, estadísticas persistidas, `AiInvocation` cacheada | PostgreSQL + Redis |
| E2E (`apps/api/scripts/e2e-flow.ts`) | Crear campaña → prospecto → investigación → hallazgos → revisión → corrección → historial con API y worker reales | API + worker + PostgreSQL + Redis |

Reglas: una prueba omitida se informa como **omitida**, nunca como verde. En este entorno PostgreSQL y
Redis están disponibles, así que la integración se ejecuta de verdad; si no lo estuvieran, el informe lo
diría y el sprint no se cerraría como completo. Los tests nuevos se añaden a los scripts `test` de
`apps/api` y `apps/worker` (enumeran archivos), y los scripts placeholder de `packages/agents`,
`ai-core` y `workflows` pasan a `tsx --test test`.

---

## 11. Fases de implementación y criterios de aceptación

### Fase 1 — modelo de datos y contratos
- Esquemas Zod, enums, modelos y ampliaciones de §3; seed de demostración.
- **Aceptación:** `prisma validate` sobre el esquema real + migración aplicada en PostgreSQL + backfill de `sourceKey` verificado + pruebas unitarias de esquemas + typecheck.

### Fase 2 — proveedores de investigación
- Interfaz `ResearchSourceProvider` y proveedores manual, CSV y mock; externos deshabilitados.
- **Aceptación:** pruebas unitarias de cada proveedor y del registro (externos no configurados quedan fuera).

### Fase 3 — extracción con IA
- Prompt seguro con nonce, esquema de salida, `AiInvocation`, caché por organización y `MockProvider` compatible.
- **Aceptación:** pruebas de inyección (contenido malicioso no altera la salida), validación Zod y conteo de tokens.

### Fase 4 — API
- Endpoints y reglas de §4, revisión con correcciones y supersesión.
- **Aceptación:** integración y multi-tenant en verde con PostgreSQL real.

### Fase 5 — worker y cola
- Cola `research`, procesador, reintentos, `job.discard()`, cancelación, idempotencia y estadísticas.
- **Aceptación:** integración con PostgreSQL y Redis reales; un reintento no duplica nada.

### Fase 6 — frontend
- Pantallas de §9.
- **Aceptación:** build de Vite, typecheck y pruebas de utilidades; revisión en navegador documentada (lista de pantallas y estados comprobados).

### Fase 7 — verificación y cierre
- E2E completo, caducidad y purga de evidencias, documentación actualizada.
- **Aceptación:** E2E sin fallos; integración ejecutada (no omitida) contra PostgreSQL y Redis reales;
  una prueba de purga comprueba que una evidencia vencida se elimina (o anonimiza) y que la caché y las
  filas relacionadas no la conservan.

---

## 12. Riesgos, limitaciones y decisiones pendientes

### 12.1 Riesgos

| Riesgo | Mitigación |
|---|---|
| La IA alucina datos de empresas | `kind` obligatorio, cita de fuente, revisión humana, sin "verificado" automático |
| Coste de IA si se usa OpenRouter | `mock` por defecto; `maxAiCalls`; caché por hash; contador de tokens |
| Proveedores externos con ToS dudosos | Deshabilitados por defecto; allowlist y evaluación legal antes |
| Datos personales en evidencias | Minimización, `DataSubjectType`, retención, redacción en logs |
| Migración sobre datos existentes | Columnas aditivas/nullable salvo `sourceKey` (con backfill documentado); probar en copia con datos del Sprint 02 |
| Duplicación de la lógica de upsert | Extraer una función de dominio común antes de reutilizarla |

### 12.2 Decisiones (resueltas el 2026-12-28)

| # | Decisión | Resolución aprobada |
|---|---|---|
| D1 | Base legal y finalidad | Investigar información empresarial pública con finalidad comercial documentada, minimización y trazabilidad. **Sin** recolección sistemática ni uso comercial de datos personales en Sprint 03; cualquier tratamiento personal para marketing requiere evaluación jurídica documentada. |
| D2 | Unificar enums de ejecución | **Mantener independientes** `DiscoveryRun` y `ResearchRun`. No unificar conceptos de dominio distintos por reducir duplicación. |
| D3 | Contactos para comunicación comercial | **No** en Sprint 03: sin correo, WhatsApp, teléfono ni outreach automatizado. |
| D4 | `UserUrlProvider` | Capacidad prevista pero **deshabilitada** hasta que pasen sus controles: SSRF, bloqueo de localhost/IP privadas reservadas, validación de DNS, validación de redirecciones en cada salto, solo HTTP/HTTPS, límites de conexión/tamaño/tiempo, bloqueo de metadatos cloud y contenido no confiable. |
| D5 | `Prospect.status` | **No** se modifica ni se marca `RESEARCHED` automáticamente: el ciclo vive en `ResearchRun` y sus hallazgos/informes. |
| D6 | Retención | Configurable. Hallazgos y metadatos de fuente mientras el prospecto esté activo (con derechos de supresión); contenido bruto y snapshots **180 días** configurables; tras la expiración solo se conserva el mínimo de auditoría. **180 días es un ajuste operativo inicial, no una exigencia legal.** |
| D7 | `MockProvider` | Rediseñado para cumplir los contratos reales de Research y probar todos los tipos (hecho, reportado, interpretación, hipótesis, faltante), errores, evidencia incompleta y estados terminales, **sin saltarse** las validaciones de producción. |
| D8 | Contrato canónico de entrada | **Único** contrato Zod canónico; los adaptadores pueden tener esquemas internos, pero el pipeline consume el contrato normalizado. |

Requisitos adicionales aprobados: historial de investigaciones múltiples por prospecto sin sobrescritura
(comparación entre ejecuciones: nueva, cambiada, corregida, expirada); integridad de evidencia; y
soporte de claves de `FreeLLMAPI` junto a `OpenRouter` sin conflicto (adaptadores con ids distintos).

### 12.3 Limitaciones conocidas

- Docker no está disponible en la máquina; la verificación usa PostgreSQL y Redis nativos equivalentes.
- La validación visual del frontend sigue pendiente de revisión en navegador.
- La IA local (Ollama) es opcional; el valor por defecto es `mock`.

---

## 13. Configuraciones iniciales de negocio

Café El Regio y KMuffis son **datos de ejemplo**, no supuestos del motor:

| Empresa | Sector | Cliente objetivo | Zona | Oportunidades |
|---|---|---|---|---|
| Café El Regio | Café premium colombiano | Oficinas, hoteles, restaurantes, empresas, organizadores de eventos, regalos corporativos | Bucaramanga y área metropolitana | Suministro recurrente, café para empleados, eventos, regalos |
| KMuffis | Panadería y repostería | Oficinas, empresas, organizadores de eventos, hoteles, regalos | Por definir | Snacks corporativos, catering, mesas de postres, regalos y eventos |

Se cargan con un seed idempotente (`packages/database/prisma/seed.ts`, **a crear** en la Fase 1) que crea una
organización de demostración, sus perfiles comerciales, productos y un `researchConfig` de ejemplo.
El motor de investigación no conoce estos nombres: solo recibe perfil, criterios y fuentes.
