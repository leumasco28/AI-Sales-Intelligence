# AI Sales Intelligence

Agente comercial autónomo supervisado. Plataforma multi-tenant de inteligencia comercial: perfiles de negocio, campañas de prospección,
investigación de empresas asistida por IA, evaluaciones comerciales independientes por negocio y
revisión humana antes de cualquier decisión.

> **Versión:** `1.0.0-rc.1` (Production Candidate) · **Arquitectura:** monorepo modular multi-tenant ·
> **Costo inicial:** cero (todo local, proveedores de IA con nivel gratuito).

## Estado actual

| Aspecto | Estado |
|---|---|
| Backend, frontend, base de datos, workers | ✅ Completos y probados |
| Multi-tenant y multi-negocio | ✅ Verificados |
| IA real (OpenRouter) | ⚠️ Implementada, **no validada** con una clave real |
| Web Fetcher | ✅ Implementado y probado en local · **deshabilitado** para Internet |
| Piloto con empresas reales | ⏳ Preparado, pendiente de autorización |

Detalle completo en [`docs/RELEASE_NOTES-1.0.0-rc.1.md`](docs/RELEASE_NOTES-1.0.0-rc.1.md)
y [`PROJECT_STATUS.md`](PROJECT_STATUS.md).

## Documentación (índice de `.md`)

### Entrada
| Documento | Contenido |
|---|---|
| [`AGENTS.md`](AGENTS.md) | Reglas obligatorias y convenciones para agentes |
| [`PROJECT_STATUS.md`](PROJECT_STATUS.md) | Estado y próximo paso |
| [`CHANGELOG.md`](CHANGELOG.md) | Historial de cambios por sprint |
| [`docs/RELEASE_NOTES-1.0.0-rc.1.md`](docs/RELEASE_NOTES-1.0.0-rc.1.md) | Qué incluye la versión candidata |

### Operación y desarrollo
| Documento | Contenido |
|---|---|
| [`docs/operations/README.md`](docs/operations/README.md) | Uso: arranque, negocios, rúbricas, investigación, evaluación |
| [`docs/operations/deployment.md`](docs/operations/deployment.md) | Despliegue, backups, restauración y rollback |
| [`docs/development/local-setup.md`](docs/development/local-setup.md) | Puesta en marcha local |

### Arquitectura y diseños
| Documento | Contenido |
|---|---|
| [`docs/architecture/specification-v1.md`](docs/architecture/specification-v1.md) | Especificación del producto |
| [`docs/architecture/state-machines.md`](docs/architecture/state-machines.md) | Estados y transiciones |
| [`docs/architecture/sprint-02-design.md`](docs/architecture/sprint-02-design.md) | Campañas y discovery |
| [`docs/architecture/sprint-03-research-plan.md`](docs/architecture/sprint-03-research-plan.md) | Investigación y enriquecimiento |
| [`docs/architecture/sprint-04-design.md`](docs/architecture/sprint-04-design.md) | Investigación real, fetcher seguro y evaluación multi-negocio |
| [`docs/architecture/sprint-04-pilot-readiness.md`](docs/architecture/sprint-04-pilot-readiness.md) | Preparación del piloto controlado |
| [`docs/architecture/ai-provider-setup.md`](docs/architecture/ai-provider-setup.md) | Estrategia API-first y modelos gratuitos |
| [`docs/architecture/campaigns-discovery.md`](docs/architecture/campaigns-discovery.md) | Campañas y descubrimiento |
| [`docs/architecture/research-worker-recovery.md`](docs/architecture/research-worker-recovery.md) | Recuperación tras caída del worker |
| [`docs/architecture/frontend-validation.md`](docs/architecture/frontend-validation.md) | Validación funcional del frontend |

### Datos
| Documento | Contenido |
|---|---|
| [`docs/database/source-identity.md`](docs/database/source-identity.md) | Identidad técnica frente a lógica de fuentes |
| [`docs/database/research-counters.md`](docs/database/research-counters.md) | Definición de contadores y SQL de reproducción |
| [`docs/database/migration-sprint02.md`](docs/database/migration-sprint02.md) | Migración y reversión segura |

### Benchmark
| Documento | Contenido |
|---|---|
| [`packages/agents/benchmark/RESULTS.md`](packages/agents/benchmark/RESULTS.md) | Resultados medidos por proveedor |

## Estructura del repositorio

```text
AI-Sales-Intelligence/
├── apps/
│   ├── web/        # React + Vite + TypeScript + Tailwind
│   ├── api/        # Fastify + Prisma
│   └── worker/     # Workers de cola (BullMQ)
├── packages/
│   ├── database/   # Esquema, cliente Prisma y migraciones
│   ├── shared/     # Contratos Zod, tipos y utilidades
│   ├── ai-core/    # Contrato AiProvider, adaptadores, catálogo y resiliencia
│   ├── agents/     # Investigación, perfil empresarial, benchmark
│   ├── integrations/ # Proveedores de discovery, research y web fetcher
│   └── workflows/  # Orquestación, colas y ejecución de investigación
├── docs/           # Arquitectura, operación, base de datos y desarrollo
└── config/         # Catálogo de modelos de IA
```

## Requisitos

- Node.js 26 y pnpm 12.
- PostgreSQL 16 (servicio local).
- Redis 7 o Memurai (colas y worker).
- Git.
- Opcional: clave de OpenRouter para usar IA real (solo modelos gratuitos verificados).

Docker **no** es necesario: se pueden usar servicios nativos.

## Puesta en marcha

> Guía detallada: [`docs/operations/README.md`](docs/operations/README.md) y
> [`docs/development/local-setup.md`](docs/development/local-setup.md).

```powershell
pnpm install
Copy-Item .env.example .env      # editar DATABASE_URL, REDIS_URL y JWT_SECRET (nunca versionar)

pnpm --filter @ai-sales/database db:deploy
pnpm --filter @ai-sales/database db:generate

pnpm --filter @ai-sales/api start      # http://localhost:3000
pnpm --filter @ai-sales/worker start   # colas agent-runs, discovery y research
pnpm --filter @ai-sales/web dev        # http://localhost:5173
```

La API expone `/health` (proceso) y `/ready` (PostgreSQL y Redis).

## Comandos

| Comando | Descripción |
|---|---|
| `pnpm -r typecheck` | Verificación de tipos de todo el monorepo |
| `pnpm -r test` | Pruebas unitarias |
| `pnpm --filter @ai-sales/<paquete> test:integration` | Pruebas de integración (PostgreSQL; worker también Redis) |
| `pnpm --filter @ai-sales/web build` | Compila el frontend |
| `pnpm --filter @ai-sales/database db:deploy` | Aplica las migraciones |
| `pnpm --filter @ai-sales/database db:seed:rubrics <organizationId>` | Siembra las rúbricas de El Regio y KMuffis |
| `pnpm --filter @ai-sales/agents benchmark:mock` | Benchmark de IA con el control MockProvider |
| `pnpm --filter @ai-sales/agents benchmark:openrouter` | Benchmark real (requiere `OPENROUTER_API_KEY`) |
| `pnpm --filter @ai-sales/agents catalog:check` | Verifica que los modelos gratuitos siguen a precio 0 |

## Principios

- Cada organización ve únicamente sus propios datos.
- Los agentes no acceden a la base de datos: pasan por servicios del backend.
- Ningún mensaje se envía sin aprobación humana.
- El contenido web y las respuestas de IA son datos no confiables, nunca instrucciones.
- La IA nunca asigna `VERIFIED_FACT`: solo una persona, con procedimiento documentado.
- Solo se usan modelos de precio 0/0 verificado; nunca hay fallback a modelos de pago.
- Todo funciona localmente sin servicios de pago obligatorios.

## Licencia

[MIT](LICENSE)
