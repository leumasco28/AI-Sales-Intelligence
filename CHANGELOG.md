# Changelog

Todas las versiones y cambios relevantes del proyecto. Formato basado en [Keep a Changelog](https://keepachangelog.com/es/1.1.0/).

## [No publicado] — Sprint 02 (en diseño)

### Añadido
- Diseño técnico de Sprint 02: `docs/architecture/sprint-02-design.md`.
- Diseño v2.0 con las decisiones aprobadas: `dedupeKey` (dominio, o nombre+ciudad+país), `searchConfig`/`limits`
  independientes, `DiscoveryRun` asíncrono por BullMQ con idempotencia y estadísticas, proveedores Mock/CSV primero.
- Discovery Engine independiente de proveedor en `@ai-sales/integrations`
  (`NormalizedCompany`, `SearchProvider`, `BusinessDirectoryProvider`, `CSVImportProvider`,
  `CsvDiscoveryProvider`, `MockDiscoveryProvider`, `HttpSearchProvider`,
  `HttpBusinessDirectoryProvider`, `DiscoveryProviderRegistry`).
- Normalización compartida de identidad empresarial en `@ai-sales/shared`
  (`normalizeDomain`, `normalizeCompanyName`, `buildDedupeKey`).
- Pruebas unitarias de discovery (7) y de deduplicación (3).
- Pruebas de integración multi-tenant preparadas (`apps/api/test/integration`), que se
  omiten explícitamente cuando no hay PostgreSQL.
- Scripts de infraestructura `infrastructure/scripts/start-infra.{ps1,sh}`.
- Documentos de estado: `PROJECT_STATUS.md` y `CHANGELOG.md`.

### Cambiado
- Pruebas del API separadas: `test` (unitarias) y `test:integration`.
- Consolidado el proveedor de búsqueda legado en el módulo Discovery (un único contrato).

### Corregido
- `normalizeCompanyName` no eliminaba sufijos societarios con puntos (`S.A.S.`).

## [0.1.0] — 2026-12-28

### Añadido
- Monorepo pnpm con TypeScript estricto (`apps/*`, `packages/*`).
- API Fastify con autenticación JWT, refresh token rotativo y aislamiento por organización.
- Esquema Prisma de 13 entidades + `refresh_tokens` (fuente oficial de migraciones).
- Paquetes `shared`, `ai-core` (mock/Ollama/OpenRouter) y `agents` (contratos Zod).
- Frontend React + Vite + Tailwind con layout y pantallas del MVP.
- Worker BullMQ para ejecuciones de agentes.
- Docker Compose (PostgreSQL 16 + Redis 7), `AGENTS.md`, README y especificación en `docs/`.
- 10 pruebas unitarias en la API.
