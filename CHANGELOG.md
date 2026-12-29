## [1.0.0-rc.1] — 2026-12-29 (Production Candidate)

### Añadido
- Vistas de criterios con evidencias, incertidumbre y advertencias de datos faltantes por evaluación.
- Comparación de evaluaciones (rúbrica, negocio e investigación con advertencias; cambios por criterio).
- Endpoint `/ready` que verifica PostgreSQL y Redis; límites de cuerpo y parámetros en la API.
- Validación del entorno al arrancar el worker y cierre ordenado con tiempo límite.
- Pruebas de resiliencia del contrato de IA y flujo integral de usuario de los dos negocios.
- Documentación de despliegue, copias de seguridad, restauración y rollback (`docs/operations/deployment.md`).
- Notas de la versión `1.0.0-rc.1`.

### Cambiado
- `@fastify/jwt` 10 y `@fastify/cors` 11 (corrección de avisos de `fast-jwt`).
- Contador de productos del perfil actualizado tras crear o activar/desactivar un producto.
- Peso máximo de criterio de rúbrica 100 y puntuación `null` (no 0) cuando no hay ningún criterio puntuado.

### Verificado
- Migraciones reproducibles desde cero (6 migraciones, 26 tablas, índices únicos parciales presentes).
- Copia de seguridad `pg_dump` funcional.
## [No publicado] — Sprint 04: fetcher seguro, perfil empresarial y evaluaciones

### Añadido
- Web Fetcher endurecido en `@ai-sales/integrations`: validación SSRF de IP (IPv4, IPv6,
  mapeadas, NAT64, 6to4, rangos reservados), DNS con fijación de IP y verificación de la IP
  efectiva, redirecciones manuales revalidadas por salto (destinos bloqueados auditados), TLS
  verificado, sin proxy implícito, límite tras descompresión, tipos permitidos, tiempo máximo,
  parser de robots.txt y extracción de HTML con detección de inyección.
- Perfil empresarial en `@ai-sales/agents`: afirmaciones clasificadas con cita y fuente; la IA
  nunca emite VERIFIED_FACT y HYPOTHESIS exige justificación.
- Rúbrica comercial VERSIONADA (`BusinessAssessmentRubric`) y evaluación independiente por negocio
  (`ProspectBusinessAssessment`) con puntuación determinista y explicable.
- API de rúbricas y evaluaciones (crear, listar, revisar) con aislamiento multi-tenant.

### Cambiado
- Se añadieron dos índices únicos parciales para las evaluaciones con y sin `researchRunId`.
## [No publicado] — Sprint 04: estrategia API-first

### Añadido
- Catálogo configurable de modelos (`config/ai-models.json`) con modalidad gratuita VERIFICADA y fecha.
- `ModelRouter`: selección por tarea, fallback solo entre proveedores gratuitos, sin bucles, y
  `AiUnavailableError` controlado cuando no queda ninguno disponible.
- `OpenAICompatibleProvider` genérico y `OllamaProvider` completo (Ollama queda aplazado).
- Auditoría de proveedores en `docs/architecture/ai-provider-setup.md`: OpenRouter verificado en
  lo público (endpoint, formato, catálogo, modelos gratuitos); FreeLLMAPI NO VERIFICADO.

### Cambiado
- La estrategia principal pasa a API-first; Ollama deja de ser el carril de desarrollo.
- El benchmark se adapta al catálogo y se detiene sin credenciales (no simula resultados).
# Changelog

Todas las versiones y cambios relevantes del proyecto. Formato basado en [Keep a Changelog](https://keepachangelog.com/es/1.1.0/).

## [No publicado] — Auditoría de cierre Sprint 03

### Corregido
- **Semántica de `HUMAN_VERIFIED`**: aceptar un hallazgo ya no lo marca como verificado. La
  verificación requiere una corrección explícita a `VERIFIED_FACT` con procedimiento documentado
  y evidencia válida. El historial conserva el método, el responsable y la fecha.
- **Stats explícitas**: `computeResearchRunStats` distingue hallazgos extraídos, `MISSING`,
  correcciones humanas y contadores almacenados (antes había dos semánticas de "findings" en la API).
- Los tokens desconocidos se devuelven como `null`, no como `0`.

### Añadido
- `docs/database/research-counters.md`: definición de cada contador y SQL de reproducción.
- `docs/architecture/research-worker-recovery.md`: qué se probó realmente en la caída abrupta y
  qué queda cubierto solo de forma indirecta.
- Pruebas de coherencia de contadores y de la nueva semántica de aceptación/verificación.

## [No publicado] — Prueba integral Sprint 03

### Corregido
- La cuota de Research es **individual por prospecto** y hay una **global** independiente
  (`Organization.maxResearchRunsPerProspect`, 50 por defecto; `maxResearchRunsTotal`, 500), con
  reserva atómica (`SELECT ... FOR UPDATE`) segura ante solicitudes concurrentes.
- Las invocaciones recuperadas de caché se registran como `CACHED` en la ejecución que las reutiliza
  (sin volver a contar tokens) y `sumInvocationUsage` separa llamadas reales de las cacheadas.
- `ResearchRun.aiCalls` y los tokens se actualizan al cerrar la ejecución; los tokens desconocidos
  quedan en `null`, nunca en `0`.
- Un run huérfano en `RUNNING` (worker muerto) puede reanudarse desde el reintento de BullMQ.
- El worker no falla si la organización no tiene perfil de negocio.

### Añadido
- Prueba de terminación abrupta del worker (SIGKILL del proceso hijo) y recuperación del trabajo
  stalled sin duplicados.
- Pruebas de cuotas: individual, global, concurrencia (10 solicitudes simultáneas con tope 3) e
  idempotencia.
- Script de prueba funcional E2E (`apps/api/scripts/e2e-research.ts`): 40 comprobaciones con API,
  worker, BullMQ, PostgreSQL y Redis reales, usando una organización y un prospecto ficticio `[TEST]`.

## [No publicado] — Sprint 04 (Fase 0 completada)

### Añadido
- `AiProviderError` tipado (`code`, `retryable`, `retryAfterMs`, `status`) sin exponer claves.
- Decoradores `withRetry` (backoff exponencial con jitter y `Retry-After`) y `withMetering`
  (métricas por llamada, sin prompts ni secretos).
- `OllamaProvider` completo (tiempo máximo, errores clasificados, `keep_alive`) y
  `OpenAICompatibleProvider` genérico para un proveedor alojado intercambiable.
- Benchmark de 10 tareas con datos sintéticos (`packages/agents/benchmark`): entradas, salidas,
  criterios deterministas y resultados en JSON. Se ejecutó con MockProvider como control: 0/10
  aprobadas (media 0,62), lo que demuestra que el benchmark discrimina y que el mock no razona.
- `docs/architecture/ai-provider-setup.md` con la arquitectura y la instalación de Ollama.

### Cambiado
- El diseño documenta dos índices únicos parciales para `ProspectBusinessAssessment`
  (con y sin `researchRunId`); no se implementan todavía.

### No verificado
- Ollama no está instalado en este entorno: el adaptador está probado con `fetch` simulado,
  no contra un servidor real. Los resultados del benchmark con Ollama y con proveedores
  alojados quedan pendientes.

## [No publicado] — Sprint 03 (Fase 5 completada)

### Añadido
- Worker de la cola `research` (BullMQ): encolado desde la API, `jobId = researchRunId`, recuperación
  de trabajos stalled tras reinicio, cancelación cooperativa y cierre de estados.
- Cuota propia de Research por organización (`Organization.maxResearchRunsPerProspect`, 50 por
  defecto), independiente de los límites de Discovery.
- Auditoría (`Activity`) de cada aceptación, rechazo y corrección de hallazgos.
- Prueba HTTP de `HYPOTHESIS`: rechazo sin evidencia, aceptación con evidencia, conservación del tipo
  y aislamiento multi-tenant.
- 16 pruebas de integración del worker/cola con PostgreSQL y Redis reales.

### Cambiado
- `queued` en la respuesta de ejecuciones refleja el trabajo real en la cola, no una suposición.
- Errores definitivos del worker (campaña no disponible, proveedor no configurado) marcan el run
  como `FAILED` antes de descartar el job.

## [No publicado] — Sprint 03 (Fase 4 completada)

### Añadido
- Research HTTP API (`/api/v1/organizations/:organizationId/...`): crear y consultar ejecuciones,
  listar por prospecto, estadísticas, hallazgos con evidencias, informe, cancelación, revisión de
  hallazgos con historial, y registro de fuentes/notas manuales.
- Cola `research` compartida en `@ai-sales/workflows` (productor; el worker llega en la Fase 5).
- Métricas de uso opcionales en `AiProvider` (`inputTokens`, `outputTokens`, `totalTokens`,
  `usageAvailable`) con `buildUsage`, sin inventar valores ausentes.
- `runResearchAgentWithMeta` en `@ai-sales/agents` para propagar las métricas sin cambiar el contrato.
- `describeDomainError`: los errores de dominio se traducen a HTTP coherente (404/403/409/422).

### Cambiado
- Una hipótesis aceptada conserva su tipo `HYPOTHESIS` (nunca pasa a `VERIFIED_FACT` por aceptación).
- La revisión requiere `verificationMethod` documentado para corregir a `VERIFIED_FACT` (validado en Zod).
- `createPendingResearchRun` valida que la campaña pertenezca a la organización y contenga al prospecto.

## [No publicado] — Sprint 03 (Fase 3 completada)

### Añadido
- La IA puede proponer hallazgos `HYPOTHESIS` con justificación obligatoria (`rationale`); nunca
  se presentan como hechos ni pasan solos a `VERIFIED_FACT`.
- `extractResearchFindings` en `@ai-sales/workflows`: el orquestador consume la única implementación
  del agente (`runResearchAgent` de `@ai-sales/agents`).

### Cambiado
- Reglas de aceptación y verificación: aceptar exige evidencia válida de la misma organización;
  descartar no la exige; `VERIFIED_FACT` requiere procedimiento documentado y registra quién y cómo
  verificó.
- `assertFindingInvariants` distingue el origen (`producer`: IA o humano) sin perder la garantía de
  que la IA nunca marca `HUMAN_VERIFIED`.
- Pruebas de regresión: hipótesis con justificación, intento de la IA de emitir `VERIFIED_FACT`,
  reglas de aceptación y orquestador con hipótesis.

## [No publicado] — Sprint 03 (Fase 2 completada)

### Añadido
- Servicios de dominio de investigación en `@ai-sales/database`: fuentes idempotentes (sin
  sobrescribir evidencia original), hallazgos con evidencia múltiple y corroboración, revisión con
  correcciones inmutables e historial, informes por ejecución, caché de IA aislada por organización,
  ciclo de vida de `ResearchRun` (estado terminal único, cancelación cooperativa, estadísticas) y
  comparación histórica entre ejecuciones.
- Orquestador de una ejecución en `@ai-sales/workflows`: proveedores → fuentes normalizadas →
  extracción IA validada → persistencia idempotente → informe → cierre, con cancelación entre pasos.
- Documentación de identidad de fuentes (`docs/database/source-identity.md`) y procedimiento de
  reversión segura sin `DROP ... CASCADE`.
- FreeLLMAPI documentado como proveedor externo opcional **no verificado** contra el servicio real.

### Corregido
- Una fuente podía registrarse con la organización B apuntando a un prospecto de A: ahora se valida
  la pertenencia del prospecto en el servicio.
- Una corrección que elevaba un hallazgo a `VERIFIED_FACT` creaba un registro `PENDING`
  contradictorio con el invariante: ahora nace `ACCEPTED` (revisado por una persona).
- `packages/shared` no compilaba `URL` (faltaba el lib DOM en su tsconfig).

## [No publicado] — Sprint 03 (Fase 1 completada)

### Añadido
- Esquema Prisma de Sprint 03: enums `ResearchRunStatus`, `FindingKind`, `VerificationStatus`,
  `FindingReviewStatus`, `ExtractionMethod`, `ResearchSourceKind`, `DataSubjectType`; modelos
  `ResearchRun`, `ResearchFinding`, `ResearchFindingCorrection`, `ResearchFindingEvidence` y
  `AiInvocation`; ampliaciones de `Source`, `ResearchReport`, `Contact`, `Campaign`, `Prospect`,
  `User` y `Organization`.
- Migración `20261228230000_sprint03_research_enrichment` aplicada en PostgreSQL 16 real con datos
  existentes (33 organizaciones, 16 prospectos y 3 fuentes conservados), con backfill de `source_key`
  y `CHECK` de `confidence`.
- Contratos Zod en `@ai-sales/shared` (`researchConfigSchema`, `createResearchRunSchema`,
  `reviewFindingSchema`, retención, estados y `assertFindingInvariants`).
- Contrato canónico del agente de investigación (D8) en `@ai-sales/agents`:
  `researchAgentInputSchema`, `researchExtractionOutputSchema` y `assertAiExtractionAllowed`
  (la IA no puede emitir `VERIFIED_FACT` ni `HYPOTHESIS`).
- Proveedores de investigación en `@ai-sales/integrations` (manual, CSV, mock y `user-url`
  deshabilitado con controles de URL) más registro de proveedores.
- `MockProvider` rediseñado con escenarios conformes e inválidos (D7); `FreeLLMAPIProvider`
  (id propio, coexiste con OpenRouter); OpenRouter envía `response_format` en JSON.
- Seed idempotente de demostración con Café El Regio y KMuffis (datos de ejemplo, no del motor).

### Cambiado
- `researchInputSchema`/`researchOutputSchema` se sustituyen por el contrato canónico único.
- Scripts de pruebas de `shared`, `agents` y `ai-core` dejan de ser placeholders.

## [No publicado] — Sprint 03 (planificación)

### Añadido
- Plan técnico de Sprint 03 (Research & Enrichment) en `docs/architecture/sprint-03-research-plan.md`:
  arquitectura, modelo de datos, API, proveedores de fuentes, modelo de evidencia/confianza, cola y
  worker, amenazas, frontend, pruebas, fases y decisiones pendientes.
- Estados propuestos de `ResearchRun` y de hallazgos en `docs/architecture/state-machines.md`.

### Cambiado
- Plan v1.1 tras la auditoría independiente: relaciones inversas, migración segura, rutas con
  `:organizationId`, caché de IA acotada por organización, evidencia múltiple, invariantes de
  verificación y reglas de pruebas. El esquema propuesto se validó con `prisma validate` en un
  esquema aislado.

## [No publicado] — Sprint 02 (Fase 5 completada)

### Añadido
- Verificación real con PostgreSQL 16.16 y Redis (Memurai) nativos: migraciones aplicadas, 8 pruebas
  de integración de la API, 6 del worker/cola y flujo E2E de 29 comprobaciones.
- Pruebas reales de BullMQ: encolado y procesamiento, idempotencia por `jobId`, reintentos con backoff.
- Prueba de colisiones del backfill por organización (escenario B) y script `apps/api/scripts/e2e-flow.ts`.
- Casos límite de CSV (acentos, caracteres especiales, filas incompletas, dominios inválidos, duplicados, límite).
- Documentación de instalación local, arquitectura de Campaigns & Discovery y resultados reales de migración.

### Cambiado
- `normalizeDomain` valida la forma de hostname: textos como HTML ya no se aceptan como dominio.
- `apps/api/src/lib/domain.ts` reexporta la implementación compartida (sin duplicar).
- Worker carga el `.env` del monorepo al arrancar.
- Conexión Redis del productor con `maxRetriesPerRequest: 1` y `connectTimeout` (sin deshabilitar la cola offline).

### Corregido
- Cancelar una ejecución ya tomada por el worker respondía 500: ahora se consulta el estado real del
  job, se retira solo si está en espera y, si no, se hace cancelación cooperativa (202).
- `planBackfill` agrupaba solo por `dedupeKey` y sufijaba registros de organizaciones distintas.

## [No publicado] — Sprint 02 (Fase 4 completada)

### Añadido
- Frontend de Discovery: lista de campañas con filtros (estado, perfil), alta de campaña, detalle
  con pestañas (Resumen, Configuración, Ejecuciones, Resultados, Revisión de prospectos).
- Ejecuciones: inicio (mock/CSV), historial, estadísticas por proveedor, errores, cancelación y
  refresco automático cada 3 s mientras haya ejecuciones activas (`usePolling`).
- Resultados de discovery: candidatos con nombre, dominio, sector, ubicación, fuente y fecha, marca
  de posible duplicado, filtro por ejecución y paginación.
- Revisión de prospectos: detalle, evidencias, historial de correcciones, edición de datos,
  aceptar/descartar con nota.
- Helpers puros probados: `format.ts` (etiquetas de estado, fechas, duración, estadísticas de
  proveedor) y `query.ts`; `usePermissions` deriva permisos de UI de la membresía.
- Endpoint de detalle de prospecto incluye `corrections` con el usuario que corrigió.
- Términos excluidos en `searchConfigSchema`, aplicados por el worker (`filterExcluded`).
- 8 pruebas unitarias del frontend.

### Cambiado
- `apps/web` declara `@ai-sales/shared` como dependencia (usa reglas y roles compartidos).

## [No publicado] — Sprint 02 (Fase 3 completada)

### Añadido
- Discovery API: crear ejecución (idempotente por `idempotencyKey`/cabecera `Idempotency-Key`),
  consultar ejecución, listar por campaña, resultados, estadísticas y cancelación controlada.
- Cola compartida `discovery` en `@ai-sales/workflows` (BullMQ + Redis, `jobId = discoveryRunId`).
- Worker de Discovery: procesa `DiscoveryRun` con Mock y CSV, normaliza, deduplica, hace upsert de
  Prospect y CampaignProspect, registra fuentes idempotentes y calcula estadísticas y estado final.
- Reintentos con backoff exponencial, errores no recuperables (`job.discard()`), prevención de
  ejecuciones duplicadas, cancelación cooperativa y recuperación ante interrupciones (lock/stalled).
- Revisión humana con correcciones trazables (`ProspectCorrection`, `Activity`) sin sobrescribir
  datos del proveedor ni crear contactos o comunicaciones.
- Pruebas: 12 unitarias del worker (pipeline y caso dominio posterior), 3 unitarias de la Discovery
  API, 6 de integración de la API y 2 del procesador (omitidas sin PostgreSQL).

### Cambiado
- `reviewCandidateSchema` en `shared` amplía la revisión con `corrections` y `correctionReason`.
- El worker registra dos colas (agentes y discovery) con conexiones Redis independientes.

## [No publicado] — Sprint 02 (Fase 2 completada)

### Añadido
- Campaign API completa: listado paginado con filtros, creación, detalle, edición (PATCH), cambio
  de estado con transiciones validadas y archivado (`DELETE`).
- Asociación de campañas con `BusinessProfile` y productos vía `CampaignProduct` (reemplazo idempotente).
- Configuración de `targetIndustries`, `targetLocations`, `customerProfile`, `searchConfig` y `limits`
  validada con los esquemas compartidos.
- Verificación de pertenencia de perfil y productos a la organización (404 si son ajenos).
- Backfill de `normalizedName`/`dedupeKey` como lógica pura probada + script CLI, y
  `docs/database/migration-sprint02.md` con el procedimiento y la detección de colisiones.
- Pruebas: 6 unitarias del servicio de campañas, 4 del backfill y 2 de integración (omitidas sin PostgreSQL).

### Cambiado
- `ConflictError` acepta un código específico (`INVALID_CAMPAIGN_TRANSITION`, `SAME_CAMPAIGN_STATUS`).
- `updateCampaignSchema` permite `null` para limpiar `customerProfile`, `searchConfig` y `limits`.

## [No publicado] — Sprint 02 (Fase 1 completada)

### Añadido
- Diseño técnico de Sprint 02 aprobado: `docs/architecture/sprint-02-design.md` (v2.1) y
  máquinas de estado en `docs/architecture/state-machines.md`.
- Discovery Engine independiente de proveedor en `@ai-sales/integrations`
  (`NormalizedCompany`, `SearchProvider`, `BusinessDirectoryProvider`, `CSVImportProvider`,
  `CsvDiscoveryProvider`, `MockDiscoveryProvider`, `HttpSearchProvider`,
  `HttpBusinessDirectoryProvider`, `DiscoveryProviderRegistry`).
- Modelo de datos Sprint 02: `DiscoveryRunStatus`, `ReviewStatus`, `CampaignProduct`, `DiscoveryRun`
  y `ProspectCorrection`; nuevos campos en Campaign, Prospect, CampaignProspect, Source y Activity.
- Migraciones generadas offline con `prisma migrate diff`: `20261228150000_init` y
  `20261228200000_sprint02_campaign_discovery`.
- Contratos Zod compartidos: `searchConfigSchema`, `campaignLimitsSchema`, `createDiscoveryRunSchema`,
  `reviewProspectSchema`, `prospectCorrectionSchema`, `createCampaignSchema`, transiciones de campaña
  y estados de discovery con helpers (`isDiscoveryRunTerminal`).
- Deduplicación por `dedupeKey` (dominio o nombre+ciudad+país) y upsert de prospectos por esa clave.
- 10 pruebas unitarias nuevas en `@ai-sales/shared` (30 en total en el monorepo).

### Cambiado
- Pruebas del API separadas: `test` (unitarias) y `test:integration`.
- `normalizeCompanyName` de la API reexporta el normalizador compartido.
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
