# AI Sales Intelligence

Plataforma multi-tenant de inteligencia comercial para crear perfiles de negocio, lanzar campañas de prospección,
investigar empresas con asistencia de IA, calificar prospectos y gestionar aprobaciones humanas antes de cualquier comunicación.

> **Estado:** MVP en desarrollo supervisado · **Arquitectura:** monorepo modular multi-tenant · **Costo inicial:** cero (todo local).

## Documentación

La especificación técnica completa (objetivos, arquitectura, modelo de datos, agentes y criterios de aceptación)
está en [`docs/architecture/specification-v1.md`](docs/architecture/specification-v1.md).
El estado actual y los bloqueos de infraestructura están en [`PROJECT_STATUS.md`](PROJECT_STATUS.md),
el historial de cambios en [`CHANGELOG.md`](CHANGELOG.md) y el diseño del siguiente sprint en
[`docs/architecture/sprint-02-design.md`](docs/architecture/sprint-02-design.md).
Las reglas de contribución para agentes están en [`AGENTS.md`](AGENTS.md).

## Estructura del repositorio

```text
ai-sales-intelligence/
├── apps/
│   ├── web/        # React + Vite + TypeScript + Tailwind
│   ├── api/        # Fastify + Prisma
│   └── worker/     # Workers de cola (BullMQ)
├── packages/
│   ├── database/   # Esquema y cliente Prisma (fuente oficial de migraciones)
│   ├── shared/     # Tipos, esquemas de validación y constantes
│   ├── ai-core/    # Adaptador multimodelo, prompts y validación
│   ├── agents/     # Discovery, Research, Qualification, Strategy
│   ├── integrations/
│   └── workflows/
├── infrastructure/ # Docker y scripts
└── docs/           # Arquitectura, base de datos, agentes, API y desarrollo
```

## Requisitos

- Node.js >= 20
- pnpm 9+ (`corepack enable`)
- Docker Desktop (PostgreSQL y Redis locales)
- Git

## Puesta en marcha

> Guía detallada (Docker o servicios nativos): [`docs/development/local-setup.md`](docs/development/local-setup.md).

```bash
# 1. Dependencias
pnpm install

# 2. Variables de entorno
cp .env.example .env    # PowerShell: Copy-Item .env.example .env

# 3. Infraestructura local (PostgreSQL + Redis)
docker compose up -d
#    o con el helper: pwsh infrastructure/scripts/start-infra.ps1 -Migrate
#    sin Docker: servicios nativos (ver docs/development/local-setup.md)

# 4. Base de datos
pnpm db:generate
pnpm db:deploy          # aplica las migraciones existentes

# 5. Desarrollo
pnpm dev
```

La API queda en `http://localhost:3000` (health: `/health`, readiness: `/ready`) y la web en `http://localhost:5173`.

## Comandos

| Comando | Descripción |
|---|---|
| `pnpm dev` | Levanta todos los paquetes en modo desarrollo |
| `pnpm build` | Compila el monorepo |
| `pnpm typecheck` | Verificación de tipos |
| `pnpm lint` | Análisis estático |
| `pnpm test` | Pruebas unitarias |
| `pnpm --filter @ai-sales/api test:integration` | Pruebas de integración (requieren PostgreSQL) |
| `pnpm --filter @ai-sales/worker test:integration` | Pruebas del worker y cola (requieren PostgreSQL y Redis) |
| `pnpm db:migrate` | Aplica migraciones de Prisma |
| `pnpm db:studio` | Explorador de datos de Prisma |

## Checklist del primer hito

- [x] Estructura inicial del repositorio, README, licencia, `.gitignore` y `AGENTS.md`
- [x] Configuración de pnpm y TypeScript (monorepo y configuración compartida)
- [x] Docker Compose para PostgreSQL y Redis
- [x] Proyecto React + Vite (layout, navegación y dashboard inicial)
- [x] API Fastify (health check, configuración y manejo de errores)
- [x] Prisma: modelos y cliente; la primera migración se aplica con `pnpm db:migrate`
- [x] Autenticación (registro, inicio de sesión y contraseñas con scrypt)
- [x] Organizaciones (crear organización, asociar usuarios y gestionar roles)
- [x] Perfiles comerciales (crear y editar perfiles)
- [x] Pruebas y documentación (pruebas unitarias, `AGENTS.md` y especificación en `docs/`)

> **Nota:** la migración de base de datos y las pruebas de integración requieren
> PostgreSQL y Redis en ejecución (`docker compose up -d`). En entornos sin Docker
> se pueden correr `pnpm typecheck`, `pnpm test` y `pnpm --filter @ai-sales/web build`.


## Principios

- Cada organización ve únicamente sus propios datos.
- Los agentes no acceden a la base de datos: pasan por servicios del backend.
- Ningún mensaje se envía sin aprobación humana.
- El contenido web y las respuestas de IA son datos no confiables, nunca instrucciones.
- Todo funciona localmente sin servicios de pago obligatorios.

## Licencia

[MIT](LICENSE)
