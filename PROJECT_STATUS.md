# PROJECT_STATUS

> Estado consolidado para retomar el proyecto en cualquier sesión sin reconstruir la historia.
> Última actualización: 2026-12-28 (Sprint 02 · Fase 1 completada).

## 1. Resumen

| Área | Estado |
|---|---|
| Monorepo pnpm + TypeScript estricto | ✅ Completo (8 paquetes, typecheck limpio) |
| API Fastify (auth, tenancy, módulos) | ✅ Implementada |
| Esquema Prisma | ✅ Sprint 02 Fase 1 aplicada al esquema; migraciones generadas offline |
| Migración contra PostgreSQL real | ❌ Pendiente (sin Docker en esta máquina) |
| Frontend React + Vite + Tailwind | ✅ Pantallas del MVP construidas (las de campañas son de Fase 4) |
| Worker BullMQ | ✅ Implementado; la cola de discovery es de Fase 3 |
| Discovery Engine | 🟡 Contratos y proveedores mock/csv listos; ejecución async en Fase 3 |
| Campañas avanzadas (Sprint 02) | 🟡 Fase 1 hecha; API, worker y frontend pendientes |

## 2. Sprint 02 por fases

| Fase | Alcance | Estado |
|---|---|---|
| 1 | Modelo de datos, migraciones, contratos TS, esquemas Zod y pruebas unitarias | ✅ Completada (30 pruebas unitarias) |
| 2 | API de campañas y discovery (endpoints, idempotencia, revisión con correcciones) | ✅ Campaign API completada · ⏳ Discovery API pendiente |
| 3 | Worker de discovery (cola, procesador, reintentos, estadísticas) | ✅ Completada (ejecución real con PostgreSQL/Redis pendiente de entorno) |
| 4 | Frontend de campañas | ✅ Completada (validación visual con datos reales pendiente de PostgreSQL) |
| 5 | Pruebas de integración multi-tenant y cierre documental | ⏳ Pendiente |

## 3. Verificación del entorno (última ejecución)

| Comprobación | Resultado |
|---|---|
| `pnpm -r typecheck` | ✅ 8/8 paquetes sin errores |
| `pnpm -r test` | ✅ 63/63 (10 shared + 8 web + 4 database + 7 integrations + 12 worker + 22 api) |
| `pnpm --filter @ai-sales/api test:integration` | ⚠️ 6 omitidas (PostgreSQL no disponible) |
| `pnpm --filter @ai-sales/worker test:integration` | ⚠️ 2 omitidas (PostgreSQL no disponible) |
| `prisma validate` / `prisma format` | ✅ Esquema válido y formateado |
| `prisma migrate diff` (offline) | ✅ 2 migraciones generadas |
| `prisma migrate deploy` contra PostgreSQL | ❌ No ejecutado (Docker no instalado) |
| `GET /health` | ✅ 200 (última verificación) |
| `GET /ready` | ⚠️ 503 `database: down` (esperado sin PostgreSQL) |
| Worker ↔ Redis | ❌ No verificable (Redis no disponible) |

## 4. Bloqueos de infraestructura

- **Docker no está instalado** en la máquina de desarrollo → no hay PostgreSQL ni Redis locales,
  así que las migraciones y las pruebas de integración no se han ejecutado contra servicios reales.
- **GitHub**: repo local en `main` con commits convencionales; sin remoto. El usuario creará el
  repositorio y subirá el código cuando lo decida (`gh` no está instalado).

Cuando haya Docker: `pwsh infrastructure/scripts/start-infra.ps1 -Migrate -IntegrationTests`.

## 5. Decisiones y convenciones

- Prisma es la fuente oficial del esquema; el SQL de la especificación es solo referencia.
- `organizationId` se toma siempre de la ruta, nunca del cuerpo; sin membresía se responde 404.
- Roles: SUPERADMIN > ORGANIZATION_ADMIN > MANAGER > RESEARCHER > VIEWER.
- Los agentes de IA no acceden a la base de datos; pasan por servicios del backend y sus salidas
  se validan con Zod.
- Contenido externo (web, CSV, respuestas de IA) es no confiable, nunca instrucciones.
- Deduplicación: `domain:<dominio>` o `name:<nombre>|<ciudad>|<país>`; nunca por similitud.
- Nomenclatura y transiciones de estado: `docs/architecture/state-machines.md`.
- Ningún mensaje se envía sin aprobación humana.

## 6. Próximo paso

Fase 2 de Sprint 02 (pendiente de aprobación): endpoints de campañas y discovery, creación de
`DiscoveryRun` con idempotencia, revisión con correcciones trazables. Diseño en
`docs/architecture/sprint-02-design.md`.
