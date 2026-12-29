# Guía operativa de AI Sales Intelligence

> Sprint 05. Cubre el uso local del sistema con Café El Regio y KMuffis.

## 1. Puesta en marcha

### Requisitos
- Node.js 26 y pnpm 12.
- PostgreSQL 16 (servicio `postgresql-x64-16`) y Redis o Memurai (`Memurai`), ambos locales.
- Windows PowerShell (los ejemplos usan `pnpm`).

### Variables de entorno
Copiar `.env.example` a `.env` (nunca se versiona) y ajustar:
```
DATABASE_URL="postgresql://aisi:aisi_dev_password@localhost:5432/ai_sales?schema=public"
REDIS_URL="redis://localhost:6379"
JWT_SECRET="<secreto largo y aleatorio>"
AI_PROVIDER="mock"            # mock | openrouter | freellmapi
OPENROUTER_API_KEY=""         # solo si se usa OpenRouter
AI_TIMEOUT_MS=120000
```

### Base de datos
```powershell
pnpm --filter @ai-sales/database db:deploy        # aplica migraciones
pnpm --filter @ai-sales/database db:generate      # cliente Prisma
pnpm --filter @ai-sales/database db:seed          # datos de demostración
pnpm --filter @ai-sales/database db:seed:rubrics <organizationId>   # rúbricas de El Regio y KMuffis
```

### Arranque
```powershell
pnpm --filter @ai-sales/api start        # API en http://localhost:3000
pnpm --filter @ai-sales/worker start     # worker (colas agent-runs, discovery, research)
pnpm --filter @ai-sales/web dev          # interfaz en http://localhost:5173
```
La interfaz redirige a `/login`; se crea una cuenta (y su organización) desde `/register`.

## 2. OpenRouter y modelos gratuitos

1. Crear una clave en OpenRouter y guardarla **solo** en `.env` (`OPENROUTER_API_KEY`). Nunca en el código ni en un commit.
2. Editar el catálogo `config/ai-models.json` (sin tocar código): cada modelo gratuito debe tener `free: true`, `pricing` 0/0 conocido y `verifiedAt` (fecha). El cargador **rechaza** un modelo marcado gratuito con precio desconocido.
3. Verificar que sigue gratuito (consulta el catálogo público, no requiere clave):
   ```powershell
   pnpm --filter @ai-sales/agents catalog:check
   ```
4. Ejecutar el benchmark de 10 tareas:
   ```powershell
   pnpm --filter @ai-sales/agents benchmark:openrouter
   ```
   Sin clave el comando se detiene e indica el motivo: no se simulan resultados.
   Los resultados quedan en `packages/agents/benchmark/results/`.

## 3. Administrar negocios y productos

En **Perfiles y productos** (`/profiles`):
1. Crear un perfil por negocio ("Café El Regio", "KMuffis").
2. Añadir sus productos con precio real confirmado; **no se inventan** precios.
3. Activar o desactivar productos.

El selector **Negocio** (cabecera de las vistas de investigación y rúbricas) recuerda la elección por organización.

## 4. Rúbricas

En **Rúbricas** (`/rubrics`):
1. Elegir el negocio.
2. Rellenar el nombre y los criterios (clave, nombre, tipo, peso, descripción, imprescindible).
3. Los pesos deben sumar **100**; el formulario lo comprueba y explica el error.
4. Crear la versión. Cada nueva versión del mismo negocio incrementa el número; las evaluaciones anteriores **conservan** la versión con la que se hicieron.

Las rúbricas iniciales de El Regio y KMuffis se cargan con `db:seed:rubrics` (idempotente).

## 5. Campañas y prospectos

- **Prospectos** (`/prospects`): alta manual o importación CSV (`company_name` obligatorio).
- **Campañas** (`/campaigns`): una campaña por negocio, con su configuración de búsqueda y límites; los prospectos encontrados se revisan en la campaña.
- El discovery usa los proveedores configurados (mock/csv/directorio); no sale a Internet por sí solo.

## 6. Investigar y revisar

En **Investigación y evaluaciones** (`/research`):
1. Elegir prospecto.
2. **Nueva investigación**: se crea una `ResearchRun` en `PENDING` y el worker la procesa (`RUNNING` → `SUCCEEDED`/`PARTIAL`/`FAILED`/`CANCELLED`). La vista se refresca sola mientras está activa.
3. Cada hallazgo muestra su clasificación: **Reportado por la fuente**, **Interpretación de IA**, **Hipótesis**, **Información faltante** o **Verificado por persona**, con confianza, cita y fuente.
4. **Aceptar** un hallazgo requiere evidencia; **Descartar** no. Aceptar **no** equivale a verificar.
5. El informe de la ejecución aparece bajo los hallazgos.

## 7. Evaluar prospectos

En la columna derecha de la misma página:
1. Elegir negocio (El Regio o KMuffis).
2. **Solicitar evaluación**: usa la rúbrica activa del negocio y calcula la puntuación de forma determinista.
3. Se muestra la puntuación, el nivel de encaje y la versión de rúbrica.
4. **Aprobar** o **Rechazar** (decisión humana; nunca automática).

## 8. Interpretar resultados

- **Puntuación** 0–100: media ponderada de 0–5 normalizada. `null`/`UNKNOWN` significa **sin datos suficientes**, no "mal encaje".
- **fitLevel** (`HIGH`/`MEDIUM`/`LOW`/`UNKNOWN`) es una banda descriptiva, no una verificación.
- Toda evaluación termina en **REVISAR_HUMANO**.
- Las evaluaciones de dos negocios son independientes: la misma empresa puede encajar distinto en cada una.

## 9. Funcionalidades deshabilitadas

| Funcionalidad | Estado |
|---|---|
| Web Fetcher para Internet | **Deshabilitado** hasta superar su batería de seguridad y recibir autorización |
| Proveedores externos de búsqueda | No habilitados |
| FreeLLMAPI | **Deshabilitado** (no verificado) |
| Ollama | Aplazado y opcional; no se instala |
| Envío de correos/WhatsApp | No implementado |
| Captura de contactos personales | No realizada |

## 10. Piloto futuro (15–20 empresas)

1. Seleccionar **manualmente** 15–20 empresas de Bucaramanga y su área metropolitana con web pública.
2. Registrarlas como prospectos `[TEST]` o reales según autorización.
3. Investigar una vez cada empresa (requiere el fetcher autorizado o notas manuales).
4. Revisar y corregir hallazgos: ningún hallazgo sin evidencia se acepta.
5. Evaluar cada empresa para El Regio y para KMuffis, con sus rúbricas.
6. Aprobar o rechazar cada evaluación.
7. Medir: hallazgos aceptados/revisados, fuentes con fecha y hash, utilidad por negocio.
8. **No contactar** a ninguna empresa durante el piloto.

Requisitos previos (ver `docs/architecture/sprint-04-pilot-readiness.md`): proveedor de IA verificado, rúbricas definitivas, fetcher autorizado y revisión legal.
