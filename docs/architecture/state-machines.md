# Máquinas de estado y nomenclatura

> Nomenclatura única entre Prisma, API, BullMQ y frontend (decisión Sprint 02 §4).
> Los nombres en mayúsculas son la representación canónica en todas las capas; el frontend
> solo los traduce a etiquetas en español para mostrar.

## 1. Campaña (`CampaignStatus`)

```text
DRAFT ──> READY ──> RUNNING ──> PAUSED ──> RUNNING
  ^        │          │           │
  └────────┘          └──> COMPLETED <──┘
```

| Desde | Hacia permitidos |
|---|---|
| DRAFT | READY |
| READY | RUNNING, DRAFT |
| RUNNING | PAUSED, COMPLETED |
| PAUSED | RUNNING, COMPLETED |
| COMPLETED | (ninguno) |

Fuente de verdad: `CAMPAIGN_STATUS_TRANSITIONS` en `@ai-sales/shared`.
Una transición no permitida responde `409 INVALID_CAMPAIGN_TRANSITION`.

## 2. Ejecución de discovery (`DiscoveryRunStatus`)

```text
PENDING ──> RUNNING ──> SUCCEEDED
                   ├──> PARTIAL
                   ├──> FAILED
PENDING ──> CANCELLED
RUNNING ──> CANCELLED        (cancelación cooperativa entre operaciones)
FAILED / PARTIAL ──(reintento BullMQ)──> RUNNING
```

| Estado | Terminal | Significado |
|---|---|---|
| PENDING | no | Creado y encolado; aún no lo tomó el worker |
| RUNNING | no | El worker lo está procesando |
| SUCCEEDED | sí | Todos los proveedores seleccionados terminaron |
| PARTIAL | sí | Al menos un proveedor falló y otro produjo datos |
| FAILED | sí | Ningún proveedor terminó correctamente |
| CANCELLED | sí | Cancelado antes de terminar |

Reglas:
- `isDiscoveryRunTerminal` (compartido) decide si un estado es terminal.
- Un estado terminal **nunca** se sobrescribe; los reintentos solo aplican a PENDING/RUNNING.
- El historial no se elimina: cancelar conserva el registro.

### Correspondencia con BullMQ

| BullMQ | DiscoveryRun |
|---|---|
| `waiting` / `delayed` | PENDING |
| `active` | RUNNING |
| `completed` | SUCCEEDED o PARTIAL |
| `failed` | FAILED (o RUNNING si aún quedan intentos) |
| `removed` por cancelación | CANCELLED |

El worker es la única capa que escribe RUNNING/SUCCEEDED/PARTIAL/FAILED; la API solo escribe
PENDING (al crear) y CANCELLED (al cancelar).

### Cancelación (decisión §3)

| Situación | Acción | Resultado |
|---|---|---|
| PENDING y job en `waiting`/`delayed` | Se retira el job de la cola y se marca CANCELLED | CANCELLED |
| PENDING/RUNNING activo | Se escribe `cancel_requested_at`; el worker lo detecta entre proveedores y operaciones | CANCELLED al terminar la operación en curso |
| SUCCEEDED/PARTIAL/FAILED/CANCELLED | Se rechaza | `409 RUN_TERMINABLE` |

La cancelación nunca borra el `DiscoveryRun` ni sus estadísticas.

## 3. Revisión de candidato (`ReviewStatus`)

```text
PENDING ──> ACCEPTED
        └──> DISCARDED
```

`ACCEPTED`/`DISCARDED` se pueden reabrir a `PENDING` por un `MANAGER` (queda registrado en la
actividad con usuario y fecha). El estado se guarda en `CampaignProspect.reviewStatus`.

## 4. Prospecto (`ProspectStatus`) — sin cambios en Sprint 02

```text
NEW ──> RESEARCHING ──> RESEARCHED ──> QUALIFIED ──> MESSAGE_PREPARED ──> PENDING_APPROVAL
                                                                              ├──> APPROVED
                                                                              └──> REJECTED
```

## 5. Aprobación (`ApprovalStatus`)

`PENDING → APPROVED | REJECTED` (irreversible; el contenido aprobado es inmutable).

## 6. Ejecución de agente (`AgentRunStatus`)

`PENDING → RUNNING → SUCCEEDED | FAILED | CANCELLED`

## 7. Ejecución de investigación (`ResearchRunStatus`, Sprint 03 propuesto)

Mismo conjunto de valores que `DiscoveryRunStatus` para mantener una nomenclatura única.

```text
PENDING → RUNNING → SUCCEEDED
                 ├──> PARTIAL
                 ├──> FAILED
PENDING → CANCELLED
RUNNING → CANCELLED        (cancelación cooperativa entre fuentes / antes de la IA)
FAILED  → RUNNING          (reintento de BullMQ mientras queden intentos)
```

Terminales: `SUCCEEDED`, `PARTIAL`, `FAILED`, `CANCELLED`. `PARTIAL` no se reintenta.

## 8. Hallazgo de investigación (`FindingReviewStatus` + `VerificationStatus`)

```text
ReviewStatus:      PENDING → ACCEPTED | REJECTED | CORRECTED
VerificationStatus: UNVERIFIED → CORROBORATED → HUMAN_VERIFIED
                              └────────────> REJECTED
```

Invariantes: `VERIFIED_FACT ⇒ HUMAN_VERIFIED ∧ ACCEPTED`; `CORRECTED` exige una corrección registrada;
solo un humano (no la IA) puede asignar `HUMAN_VERIFIED`.
