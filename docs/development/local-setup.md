# Instalación y ejecución local

Dos formas equivalentes de levantar PostgreSQL 16 y Redis 7. La aplicación no depende de ningún
servicio de pago: con cualquiera de las dos opciones funciona igual.

## Opción A — Docker Compose (recomendada si hay Docker)

```bash
docker compose up -d          # PostgreSQL en 5432 y Redis en 6379
docker compose ps             # ambos deben estar "healthy"
```

En Windows con Docker Desktop. Health checks definidos en `docker-compose.yml`:
`pg_isready -U aisi -d ai_sales` y `redis-cli ping`.

## Opción B — Servicios nativos en Windows (sin Docker)

Usada y verificada en el entorno actual:

```powershell
choco install postgresql16 memurai-developer -y
```

- **PostgreSQL 16** queda como servicio `postgresql-x64-16` en `localhost:5432`.
- **Memurai Developer** (servidor compatible con Redis 7) queda como servicio `Memurai` en `localhost:6379`.

Crear el rol y la base de datos del proyecto:

```powershell
$psql = 'C:\Program Files\PostgreSQL\16\bin\psql.exe'
$env:PGPASSWORD='<contraseña del usuario postgres>'
& $psql -U postgres -h localhost -c "CREATE ROLE aisi WITH LOGIN PASSWORD 'aisi_dev_password' CREATEDB;"
& $psql -U postgres -h localhost -c "CREATE DATABASE ai_sales OWNER aisi;"
```

> **Nota:** en Docker el contenedor toma el usuario/clave de `docker-compose.yml`; en una instalación
> nativa se crean a mano (arriba). Cambiar la contraseña en producción.

## Variables de entorno

```powershell
Copy-Item .env.example .env
```

`.env` no se versiona. Valores relevantes:

| Variable | Uso |
|---|---|
| `DATABASE_URL` | Conexión PostgreSQL (`postgresql://aisi:aisi_dev_password@localhost:5432/ai_sales?schema=public`) |
| `REDIS_URL` | Conexión Redis (`redis://localhost:6379`) |
| `JWT_SECRET` | Secreto de firma (mín. 32 caracteres) |
| `AI_PROVIDER` | `mock` (por defecto), `ollama` u `openrouter` |

## Migraciones y cliente Prisma

```powershell
pnpm install
pnpm db:generate            # prisma generate
pnpm db:deploy              # aplica las migraciones existentes (init + sprint02)
```

`pnpm db:migrate` (migrate dev) requiere una base vacía o sin diferencias; para bases existentes usar
`db:deploy`. Procedimiento de backfill: [`docs/database/migration-sprint02.md`](../database/migration-sprint02.md).

## Ejecución

```powershell
pnpm --filter @ai-sales/api start      # API en http://localhost:3000
pnpm --filter @ai-sales/worker start   # worker (requiere REDIS_URL)
pnpm --filter @ai-sales/web dev        # web en http://localhost:5173
```

Comprobaciones:

```powershell
Invoke-WebRequest http://127.0.0.1:3000/health   # 200
Invoke-WebRequest http://127.0.0.1:3000/ready    # 200 si PostgreSQL responde
```

## Pruebas

```powershell
pnpm -r test                                    # unitarias (no requieren servicios)
pnpm --filter @ai-sales/api test:integration     # requiere PostgreSQL
pnpm --filter @ai-sales/worker test:integration  # requiere PostgreSQL y Redis
```

Las pruebas de integración se omiten automáticamente si los servicios no están disponibles; nunca se
reportan como exitosas en ese caso.

## Flujo completo de extremo a extremo

Con API y worker en ejecución:

```powershell
pnpm --filter @ai-sales/api exec tsx scripts/e2e-flow.ts
```
