# PROJECT_STATUS

> Estado consolidado para retomar el proyecto en cualquier sesión sin reconstruir la historia.
> Última actualización: 2026-12-28 (Sprint 02 · Fase 5: pruebas de integración ejecutadas con PostgreSQL y Redis reales).

## 1. Resumen

| Área | Estado |
|---|---|
| Monorepo pnpm + TypeScript estricto | ✅ Completo (8 paquetes, typecheck limpio) |
| API Fastify (auth, tenancy, campañas, discovery) | ✅ Implementada y probada contra PostgreSQL real |
| Esquema Prisma y migraciones | ✅ Aplicadas con `prisma migrate deploy` sobre PostgreSQL 16.16 |
| Frontend React + Vite + Tailwind | ✅ Pantallas de campañas y discovery (sin validación visual en navegador) |
| Worker BullMQ | ✅ Discovery con Mock/CSV; cola verificada con Redis real (Memurai) |
| Pruebas de integración | ✅ 8 API + 6 worker ejecutadas con servicios reales |
| Pruebas de componentes de UI | ❌ No implementadas (decisión registrada) |

## 2. Sprint 02 por fases

| Fase | Alcance | Estado |
|---|---|---|
| 1 | Modelo de datos, migraciones, contratos TS, esquemas Zod y pruebas unitarias | ✅ Completada |
| 2 | API de campañas (CRUD, asociaciones, configuración, transiciones) | ✅ Completada |
| 3 | Discovery Engine (API, worker BullMQ, revisión con correcciones) | ✅ Completada |
| 4 | Frontend de campañas y discovery | ✅ Completada (código); validación visual pendiente |
| 5 | Pruebas de integración, backfill real y cierre documental | ✅ Completada (con limitaciones de UI) |

## 3. Verificación del entorno (2026-12-28, máquina de desarrollo)

| Comprobación | Resultado |
|---|---|
| PostgreSQL 16.16 (servicio nativo `postgresql-x64-16`, puerto 5432) | ✅ Operativo |
| Redis 7 compatible (Memurai Developer, puerto 6379, responde `PONG`) | ✅ Operativo |
| Docker Desktop | ❌ No instalable en esta sesión: WSL deshabilitado (requiere reinicio) y VT-x deshabilitado en firmware |
| `prisma migrate deploy` (base vacía) | ✅ init + sprint02 aplicadas |
| Backfill sobre base con datos del Sprint 01 | ✅ 6/6 registros conservados, 1 colisión real sufijada |
| `pnpm -r typecheck` | ✅ 8/8 paquetes |
| `pnpm -r test` | ✅ unitarias en verde (shared, web, database, integrations, worker, api) |
| Integración API (PostgreSQL real) | ✅ 8/8 |
| Integración worker (PostgreSQL + Redis reales) | ✅ 6/6 |
| Flujo E2E completo (`scripts/e2e-flow.ts`) | ✅ 29/29 comprobaciones |
| `GET /health` / `GET /ready` | ✅ 200 / 200 |
| Capturas reales de la UI | ❌ No obtenidas (sin verificación visual en navegador) |

## 4. Bloqueos y limitaciones

- **Docker** no puede quedar operativo sin reiniciar Windows (habilitar WSL) y sin habilitar VT-x en el
  firmware. Se instalaron PostgreSQL 16 y Memurai nativos como alternativa equivalente para pruebas.
- **Validación visual del frontend**: el build y las utilidades están probados, pero las pantallas no se
  han revisado con capturas en un navegador con datos reales.
- **GitHub**: repo local en `main` con commits convencionales; sin remoto (el usuario lo creará).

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
- No se añadió un runner DOM para pruebas de componentes: JSdom + Testing Library no se justificó
  frente a la cobertura de utilidades puras y de la API ya existente. Se reevaluará si la UI crece.

## 6. Próximo paso

Sprint 03 (Research & Enrichment): **Fases 1 y 2 completadas** (modelo y migración aplicada;
servicios de dominio de investigación y orquestador probados contra PostgreSQL real). Las fases 3–7
del plan (`docs/architecture/sprint-03-research-plan.md`) esperan aprobación.
Decisiones D1–D8 registradas en §12.2 del plan.
