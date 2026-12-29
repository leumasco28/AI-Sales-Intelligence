# Despliegue, copias de seguridad y restauración

> Sprint 06. Estado: **Production Candidate** preparado en local. No se ha desplegado en infraestructura externa.
> Docker **no está disponible** en este entorno: se documenta una ruta alternativa reproducible.

## 1. Entornos

| Entorno | Uso | Base de datos | Observaciones |
|---|---|---|---|
| `development` | Uso local | PostgreSQL local | Logs `info`, CORS `http://localhost:5173` |
| `test` | Suites automáticas | PostgreSQL local | Logs `silent` |
| `production` | Despliegue real | PostgreSQL persistente | Logs estructurados, `JWT_SECRET` largo, CORS restringido |

Variables esenciales (`apps/api/src/config/env.ts` se valida al arrancar con Zod):

```
NODE_ENV=production
DATABASE_URL=postgresql://usuario:clave@host:5432/bd?schema=public   # obligatoria
REDIS_URL=redis://host:6379                                          # obligatoria para colas
JWT_SECRET=<al menos 32 caracteres aleatorios>                        # obligatoria
JWT_EXPIRES_IN=15m
REFRESH_TOKEN_EXPIRES_IN_DAYS=7
API_PORT=3000
API_HOST=0.0.0.0
CORS_ORIGIN=https://app.ejemplo.com
AI_PROVIDER=mock|openrouter
OPENROUTER_API_KEY=              # solo si el proveedor es openrouter
```

La API **falla al arrancar** si faltan `DATABASE_URL` o `JWT_SECRET`. El worker falla si faltan
`DATABASE_URL` o `REDIS_URL`. Nunca se versiona un `.env` real.

## 2. Requisitos del servidor

- Node.js 26 y pnpm 12.
- PostgreSQL 16.
- Redis 7 (o Memurai en Windows).
- Dos procesos persistentes: **API** y **worker** (el worker no puede ser una función serverless).

## 3. Instalación desde cero

```powershell
# 1. Obtener el proyecto
git clone <repositorio> ; cd AI-Sales-Intelligence

# 2. Dependencias
pnpm install

# 3. Configuración
Copy-Item .env.example .env      # editar con los valores reales (nunca subirlo a Git)

# 4. Base de datos
pnpm --filter @ai-sales/database db:deploy      # aplica las migraciones (nunca `db push` en producción)
pnpm --filter @ai-sales/database db:generate

# 5. Datos iniciales (opcional en producción; nunca datos de demostración)
pnpm --filter @ai-sales/database db:seed:rubrics <organizationId>

# 6. Procesos
pnpm --filter @ai-sales/api start                 # API
pnpm --filter @ai-sales/worker start              # worker
pnpm --filter @ai-sales/web build                 # artefacto del frontend (dist/)
```

Comprobación:

```powershell
curl http://localhost:3000/health    # { status: "ok", ... }
curl http://localhost:3000/ready     # { status: "ready", checks: { database: "up", redis: "up" } }
```

## 4. Opciones de alojamiento (evaluación)

| Opción | Workers permanentes | PostgreSQL | Redis | Coste inicial | Notas |
|---|---|---|---|---|---|
| Servidor propio / PC de la oficina | ✅ | ✅ local | ✅ local | 0 | Recomendado para empezar; el worker necesita un proceso permanente |
| VPS básico | ✅ | ✅ instalado | ✅ instalado | Bajo (no cero) | Reproducible con la guía anterior |
| Plataformas serverless gratuitas | ❌ típicamente | Limitado | Limitado | 0 | El worker persistente y Redis suelen faltar |
| Bases gestionadas gratuitas | — | Nivel gratuito limitado | Nivel gratuito limitado | 0 | Requiere revisar sus condiciones (cambian) |

**Conclusión:** para la primera versión, un servidor o PC con PostgreSQL y Redis locales es la
opción más simple y sin coste. No se ha contratado ningún servicio.

## 5. Copias de seguridad

```powershell
$fecha = Get-Date -Format 'yyyyMMdd-HHmm'
# Copia completa comprimida (guardar FUERA del servidor de la base)
& 'C:\Program Files\PostgreSQL\16\bin\pg_dump.exe' -U aisi -h localhost -d ai_sales -Fc -f "backup-ai_sales-$fecha.dump"
```

- Frecuencia recomendada: diaria + antes de cada migración.
- Conservar al menos 7 copias diarias y una mensual.
- Verificar la copia restaurándola en una base de prueba (`ai_sales_restore`) al menos una vez al mes.
- Proteger las copias: contienen datos de negocio (nunca en un repositorio Git).
- Redis no requiere copia: la cola se reconstruye; los datos de negocio viven en PostgreSQL.

## 6. Restauración

```powershell
# 1. Crear una base nueva (NUNCA restaurar sobre la de producción sin autorización)
& 'C:\Program Files\PostgreSQL\16\bin\createdb.exe' -U aisi -h localhost ai_sales_restore
# 2. Restaurar
& 'C:\Program Files\PostgreSQL\16\bin\pg_restore.exe' -U aisi -h localhost -d ai_sales_restore --clean --if-exists "backup-ai_sales-AAAAMMDD-HHmm.dump"
# 3. Verificar integridad
& 'C:\Program Files\PostgreSQL\16\bin\psql.exe' -U aisi -h localhost -d ai_sales_restore -c "SELECT count(*) FROM organizations; SELECT count(*) FROM research_runs; SELECT count(*) FROM prospect_business_assessments;"
# 4. Apuntar DATABASE_URL a la base restaurada (solo tras verificar y con autorización)
```

## 7. Rollback seguro

1. **Detener** API y worker (SIGTERM; cierre ordenado con tiempo límite de 15 s).
2. **Copia de seguridad** del estado actual antes de tocar nada.
3. **Volver al commit anterior**: `git checkout <commit-anterior>` y `pnpm install`.
4. **Base de datos**: las migraciones de este proyecto son **aditivas** (nuevas tablas, columnas y
   enums). No se hace `DROP ... CASCADE`: si una migración debe retirarse, se escribe una
   **migración correctiva hacia adelante** (`prisma migrate dev --name revert_...`) con revisión.
5. Re-arrancar y comprobar `/ready`.
6. Si hubo corrupción de datos: restaurar la copia (§6) en una base nueva y verificar antes de cambiar la conexión.

## 8. Diagnóstico de errores frecuentes

| Síntoma | Causa probable | Solución |
|---|---|---|
| `Configuración incompleta` al arrancar | Falta una variable en `.env` | Revisar `.env.example` |
| `/ready` con `database: down` | PostgreSQL parado o URL incorrecta | Iniciar el servicio y comprobar `DATABASE_URL` |
| `/ready` con `redis: down` | Redis/Memurai parado | Iniciar el servicio y comprobar `REDIS_URL` |
| Ejecuciones en `PENDING` para siempre | Worker no está corriendo | Iniciar el worker |
| `P1001` en Prisma | Base inaccesible | Comprobar servicio y puerto 5432 |
| El frontend no carga datos | API parada o CORS | Comprobar `API_PORT` y `CORS_ORIGIN` |
| Migración fallida | Estado a medias | `prisma migrate resolve --rolled-back <nombre>` tras verificar y corregir |
