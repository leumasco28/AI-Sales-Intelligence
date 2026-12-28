# Sprint 02 — Diseño técnico: Gestión de campañas y motor de Discovery

> **Estado:** propuesto para aprobación · **Versión:** 1.0 · **Fecha:** 2026-12-28
> Este documento debe aprobarse antes de implementar cambios arquitectónicos (regla de `AGENTS.md`).

## 1. Alcance

Sprint 02 entrega el circuito completo de prospección **sin costo**:

```text
Campaña (configuración de búsqueda)
        │
        v
Discovery Engine  ── CSVImportProvider ──┐
        │             MockProvider        │──> NormalizedCompany[]
        │             SearchProvider      │
        │             DirectoryProvider ──┘
        v
Normalización + deduplicación ──> Prospect (+ metadata de discovery)
        │
        v
CampaignProspect (estado por campaña)
        │
        v
Pantallas web: lista, creación, detalle, configuración de búsqueda,
              resultados de discovery y revisión de prospectos
```

## 2. Modelo de datos (cambios propuestos)

Migración única `sprint02_campaign_discovery`.

```prisma
model Campaign {
  // existentes ...
  targetIndustries  String[]   @map("target_industries") @db.VarChar(150)
  targetLocations   Json?      @map("target_locations")          // [{ country, city? }]
  customerProfile   Json?      @map("customer_profile")          // buyer persona
  productIds        String[]   @map("product_ids") @db.Uuid      // catálogo objetivo
  limits            Json?      // { maxProspects, maxDiscoveryRuns, maxAiCalls }
  searchConfig      Json?      @map("search_config")             // proveedores y parámetros
}

model Prospect {
  // existentes ...
  normalizedName  String   @map("normalized_name") @db.VarChar(200)
  dedupeKey       String   @map("dedupe_key") @db.VarChar(300)   // ver §3.3
  discoveryMeta   Json?    @map("discovery_meta")
  firstSeenAt     DateTime @default(now()) @map("first_seen_at") @db.Timestamptz(6)
  @@unique([organizationId, dedupeKey])
}

model CampaignProspect {
  // existentes ...
  sourceUrl       String?  @map("source_url")
  retrievedAt     DateTime @default(now()) @map("retrieved_at") @db.Timestamptz(6)
  discoveryProvider String? @map("discovery_provider") @db.VarChar(50)
  reviewStatus    String   @default("PENDING") @map("review_status") @db.VarChar(30)
  reviewNote      String?  @map("review_note")
}

model DiscoveryRun {
  id             String   @id @default(uuid()) @db.Uuid
  organizationId String   @map("organization_id") @db.Uuid
  campaignId     String   @map("campaign_id") @db.Uuid
  providerId     String   @map("provider_id") @db.VarChar(50)
  status         String   @default("PENDING") @db.VarChar(30)
  query          Json?
  foundCount     Int      @default(0) @map("found_count")
  createdCount   Int      @default(0) @map("created_count")
  duplicateCount Int      @default(0) @map("duplicate_count")
  errorMessage   String?  @map("error_message")
  startedAt      DateTime? @map("started_at") @db.Timestamptz(6)
  finishedAt     DateTime? @map("finished_at") @db.Timestamptz(6)
  createdBy      String?  @map("created_by") @db.Uuid
  createdAt      DateTime @default(now()) @map("created_at") @db.Timestamptz(6)
}
```

### 2.1 Estrategia de deduplicación

1. `dedupeKey` = `domain:<dominio normalizado>` cuando hay dominio.
2. Si no hay dominio: `name:<nombre normalizado>` (minúsculas, sin acentos, sin sufijos
   societarios `s.a.s`, `sas`, `ltda`, `inc`, `llc`, `corp`… y espacios colapsados).
3. El índice único `(organizationId, dedupeKey)` reemplaza el `UNIQUE (organizationId, domain)`:
   PostgreSQL trata los `NULL` como distintos y el dominio nulo dejaba de deduplicar.
   Se mantiene además un índice parcial por dominio normalizado para búsquedas.
4. Al encontrar un duplicado se **enriquecen solo campos vacíos** y se registra la fuente
   adicional; nunca se sobrescriben datos ya investigados.

## 3. Discovery Engine (arquitectura independiente de proveedor)

```ts
// packages/integrations/src/discovery/types.ts
export interface NormalizedCompany {
  companyName: string;
  domain: string | null;           // normalizado
  website: string | null;
  industry: string | null;
  city: string | null;
  country: string | null;
  description: string | null;
  sourceUrl: string | null;        // procedencia obligatoria cuando exista
  retrievedAt: string;            // ISO-8601
  providerId: string;
  confidence: number;             // 0..1
  metadata: Record<string, unknown>;
}

export interface DiscoveryQuery {
  industries?: string[];
  locations?: Array<{ country: string; city?: string }>;
  customerProfile?: Record<string, unknown>;
  keywords?: string[];
  limit: number;
}

export interface DiscoveryProvider {
  readonly id: string;
  readonly requiresApiKey: boolean;
  isConfigured(): boolean;
  discover(query: DiscoveryQuery): Promise<NormalizedCompany[]>;
}

export interface SearchProvider extends DiscoveryProvider { /* búsqueda web */ }
export interface BusinessDirectoryProvider extends DiscoveryProvider { /* directorios */ }
export interface CSVImportProvider extends DiscoveryProvider { /* importación manual */ }
```

Implementación inicial:

| Proveedor | Tipo | Estado por defecto | Requiere clave |
|---|---|---|---|
| `CsvImportProvider` | CSV | habilitado | no |
| `MockDiscoveryProvider` | mock | habilitado (dev/test) | no |
| `HttpSearchProvider` | búsqueda | **deshabilitado** | sí (solo si el usuario lo configura) |
| `HttpDirectoryProvider` | directorio | **deshabilitado** | sí |

- El registro (`DiscoveryProviderRegistry`) selecciona proveedores por configuración de
  campaña (`searchConfig.providers`) y descarta los no configurados de forma explícita.
- Cada `discover` se registra en `DiscoveryRun` con conteos, proveedor y error.
- Los límites de la campaña (`limits`) se validan **antes** de cada ejecución.
- El contenido externo es no confiable: se guarda como datos, nunca como instrucciones.

## 4. API (nuevos endpoints)

```text
GET    /api/v1/organizations/:orgId/campaigns                 (lista + filtros)
POST   /api/v1/organizations/:orgId/campaigns                 (crear)
GET    /api/v1/organizations/:orgId/campaigns/:campaignId     (detalle)
PATCH  /api/v1/organizations/:orgId/campaigns/:campaignId     (editar)
PATCH  /api/v1/organizations/:orgId/campaigns/:campaignId/status
GET    /api/v1/organizations/:orgId/campaigns/:campaignId/prospects
POST   /api/v1/organizations/:orgId/campaigns/:campaignId/discovery-runs
GET    /api/v1/organizations/:orgId/campaigns/:campaignId/discovery-runs
POST   /api/v1/organizations/:orgId/campaigns/:campaignId/prospects/:prospectId/review
```

Permisos: `VIEWER` lectura, `RESEARCHER` ejecutar discovery y revisar, `MANAGER` campañas.
Todas las consultas filtran por `organizationId` de la ruta (middleware `requireMembership`).

## 5. Frontend (pantallas)

```text
/campaigns                     lista con estado, conteos y acciones
/campaigns/new                 creación (perfil, industrias, ubicaciones, límites)
/campaigns/:id                 detalle con pestañas
  ├─ resumen                   datos, estado, límites y ejecuciones
  ├─ configuración de búsqueda proveedores activos y parámetros
  ├─ resultados de discovery   ejecuciones, hallazgos y fuente
  └─ revisión de prospectos    aprobar / descartar / editar antes de calificar
```

Componentes reutilizables: `CampaignStatusBadge`, `DiscoveryRunTable`, `ProspectReviewCard`,
`ProviderSelector`, `LocationEditor`.

## 6. Pruebas previstas

- **Unitarias** (`apps/api`): normalización de nombres/dominios, generación de `dedupeKey`,
  selección de proveedores y validación de límites.
- **Integración** (`apps/api/test/integration`, solo con PostgreSQL disponible):
  - Aislamiento multi-tenant completo (de Sprint 01, §TASK 1).
  - Discovery con `CsvImportProvider` y `MockDiscoveryProvider`.
  - Deduplicación entre ejecuciones y enriquecimiento sin sobrescritura.
  - Límites de campaña rechazando ejecuciones excedidas.
- **Frontend**: pruebas de humo con Vitest + Testing Library para formularios de campaña
  (se evalúa en la implementación; no añade dependencias de pago).

## 7. Riesgos y decisiones abiertas

| Riesgo | Mitigación |
|---|---|
| Sin Docker en esta máquina no se pueden validar migraciones | Se preparan scripts y se documenta; la validación se hace donde haya PostgreSQL |
| Proveedores externos con costo | Deshabilitados por defecto; solo se activan con configuración explícita |
| Deduplicación con dominios compartidos (ej. marketplaces) | Se conserva `metadata` y se permite separar por nombre desde la revisión manual |
| Lista `productIds` desnormalizada | Se valida contra productos de la misma organización en cada escritura |

**Decisiones pendientes de aprobación:** estrategia de `dedupeKey`, forma de `limits` y
`searchConfig`, y si `DiscoveryRun` se ejecuta de forma síncrona (MVP) o por BullMQ.
