# PROJECT_STATUS

> Estado consolidado para retomar el proyecto en cualquier sesión sin reconstruir la historia.
> Última actualización: 2026-12-28 (Sprint 01 cierre + diseño Sprint 02).

## 1. Resumen

| Área | Estado |
|---|---|
| Monorepo pnpm + TypeScript estricto | ✅ Completo (8 paquetes, typecheck limpio) |
| API Fastify (auth, tenancy, módulos) | ✅ Implementada |
| Esquema Prisma | ✅ Definido y válido; migración pendiente de PostgreSQL |
| Frontend React + Vite + Tailwind | ✅ Pantallas del MVP construidas |
| Worker BullMQ | ✅ Implementado; conectividad con Redis sin verificar |
| Discovery Engine (Sprint 02) | 🟡 Contratos y proveedores base implementados en `integrations` |
| Campañas avanzadas (Sprint 02) | 🟡 Diseñado, no implementado |
| Pruebas de integración | 🟡 Escritas pero omitidas (requieren PostgreSQL) |

## 2. Verificación del entorno (última ejecución)

| Comprobación | Resultado |
|---|---|
| `pnpm -r typecheck` | ✅ 8/8 paquetes sin errores |
| `pnpm --filter @ai-sales/api test` | ✅ 13/13 |
| `pnpm --filter @ai-sales/integrations test` | ✅ 7/7 |
| `pnpm --filter @ai-sales/api test:integration` | ⚠️ 3 omitidas (PostgreSQL no disponible) |
| `pnpm --filter @ai-sales/web build` | ✅ Build Vite correcto |
| `prisma validate` | ✅ Esquema válido |
| `GET /health` | ✅ 200 |
| `GET /ready` | ⚠️ 503 `database: down` (esperado sin PostgreSQL) |
| Worker ↔ Redis | ❌ No verificable (Redis no disponible) |
| Migración Prisma contra PostgreSQL real | ❌ No verificable (Docker no instalado) |

## 3. Bloqueos de infraestructura

- **Docker no está instalado** en la máquina de desarrollo actual → no hay PostgreSQL ni Redis
  locales, por lo que no se pueden ejecutar migraciones ni pruebas de integración.
- **GitHub**: repo local en `main` (commits convencionales); sin remoto. El usuario creará el
  repositorio y subirá el código cuando lo decida. `gh` no está instalado.

Cuando haya Docker: `pwsh infrastructure/scripts/start-infra.ps1 -Migrate -IntegrationTests`.

## 4. Decisiones y convenciones

- Prisma es la fuente oficial del esquema; el SQL de la especificación es solo referencia.
- `organizationId` se toma siempre de la ruta, nunca del cuerpo; sin membresía se responde 404.
- Roles: SUPERADMIN > ORGANIZATION_ADMIN > MANAGER > RESEARCHER > VIEWER.
- Los agentes de IA no acceden a la base de datos; pasan por servicios del backend y sus salidas
  se validan con Zod.
- Contenido externo (web, CSV, respuestas de IA) es no confiable, nunca instrucciones.
- Deduplicación de prospectos: `domain:<dominio>` o `name:<nombre normalizado>` (Sprint 02).
- Ningún mensaje se envía sin aprobación humana.

## 5. Próximo paso

Sprint 02 (pendiente de aprobación): migración de campañas/discovery, endpoints, pantallas y
pruebas. Plan completo en `docs/architecture/sprint-02-design.md`.
