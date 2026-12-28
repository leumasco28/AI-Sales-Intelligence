# Arquitectura: Campaigns & Discovery (Sprint 02)

Resumen de cómo se conectan las piezas implementadas. Detalle completo en
[`sprint-02-design.md`](./sprint-02-design.md) y estados en [`state-machines.md`](./state-machines.md).

```text
Web (React)                      API (Fastify)                         Worker (BullMQ)
────────────                     ─────────────                         ───────────────
/campaigns ────────────────> /campaigns (CRUD)  ──────────────┐
/campaigns/:id               /campaigns/:id/status            │
  ├ Ejecuciones ──────────>  /campaigns/:id/discovery-runs ──> cola "discovery" (Redis)
  ├ Resultados ───────────>  /discovery-runs/:id[/stats|/results]      │
  └ Revisión ─────────────>  /campaigns/:id/prospects/:id/review       v
                              /prospects/:id                    processDiscoveryRun
                                                                 │
                                    ┌────────────────────────────┤
                                    v                            v
                            MockDiscoveryProvider        CsvDiscoveryProvider
                                    └────────────┬───────────────┘
                                                 v
                        normalizar ─> dedupeKey ─> filtrar excluidos
                                                 v
                   Prospect (upsert por dedupeKey) + Source (idempotente)
                                                 v
                   CampaignProspect (upsert, reviewStatus = PENDING)
                                                 v
                   DiscoveryRun: estadísticas y estado final
                                                 v
                   Revisión humana: aceptar / descartar / corregir (ProspectCorrection)
```

## Límites de responsabilidad

| Capa | Responsabilidad | No hace |
|---|---|---|
| Web | Mostrar, filtrar, formularios, polling | No decide reglas de negocio ni estados |
| API | Autenticación, tenancy, validación Zod, idempotencia, encolado | No ejecuta discovery |
| Worker | Ejecuta proveedores, normaliza, deduplica, persiste, estadísticas | No atiende HTTP |
| Integrations | Proveedores y estructura `NormalizedCompany` | No conoce la base de datos |
| Shared | Esquemas, roles, normalizadores, transiciones | No tiene dependencias de infraestructura |

## Garantías clave

- **Aislamiento:** todo acceso filtra por `organizationId` de la ruta y la membresía; los recursos
  ajenos responden 404.
- **Idempotencia:** `Prospect` por `(organizationId, dedupeKey)`, `Source` por `(prospectId, sourceKey)`,
  `CampaignProspect` por PK compuesta, `DiscoveryRun` por `(organizationId, idempotencyKey)` y
  `jobId = discoveryRunId` en BullMQ.
- **Sin fusiones automáticas:** la misma empresa sin dominio y luego con dominio produce dos registros;
  se marcan como posible duplicado y decide una persona.
- **Datos originales intactos:** `discoveryMeta` y `Source` guardan lo recibido del proveedor;
  las correcciones van a `ProspectCorrection`.
- **Sin comunicaciones:** aceptar un candidato no crea contactos ni envía nada.

## Deuda técnica conocida

- `Campaign.targetSegment`/`location` siguen en el esquema como columnas deprecadas.
- Las pruebas de componentes del frontend no existen (se evaluó y se prefirió no añadir un runner DOM).
- Los proveedores externos (`http-search`, `http-directory`) están implementados como interfaz pero
  deshabilitados por defecto; no se probaron contra servicios reales.
