# Recuperación tras caída abrupta del worker

> Documenta **exactamente** qué se probó al cierre del Sprint 03. No debe interpretarse como
> una prueba del worker de producción.

## Escenario realmente ejecutado

Prueba: `apps/worker/test/integration/worker-crash.test.ts`
(requiere PostgreSQL y Redis reales; se omite con el motivo si faltan).

1. **Proceso worker desechable:** se lanza un proceso hijo con `tsx`
   (`apps/worker/test/fixtures/crash-worker.ts`), no el binario de producción.
   Ese proceso crea un `Worker` real de BullMQ sobre una cola temporal
   (`research-crash-<id>`) con `lockDuration: 5s`, `stalledInterval: 1s`, `maxStalledCount: 5`.
2. **Job reservado y en ejecución:** el trabajo se encola con `jobId = researchRunId` y el hijo
   lo reserva; actualiza el `ResearchRun` a `RUNNING` (`startedAt`, `attempts = 1`) y emite
   `PROCESSING` por stdout. La prueba espera esa señal y verifica `status = RUNNING` en PostgreSQL.
3. **Muerte abrupta:** `SIGKILL` al proceso hijo y espera de su `exit`. No hay cierre ordenado ni
   liberación del lock.
4. **Recuperación:** se inicia un worker nuevo (en el proceso de prueba) con el procesador real
   `processResearchRun`. Al expirar el lock, BullMQ marca el trabajo como *stalled* y lo reintenta.
5. **Resultado observado:** evento `stalled` seguido de `completed` en ~7 s; el `ResearchRun`
   termina en `SUCCEEDED`.

## Qué se verificó

| Aspecto | ¿Verificado? |
|---|---|
| Muerte abrupta del proceso que ejecuta el trabajo | ✅ Sí (SIGKILL del hijo) |
| Job reservado y `ResearchRun` en `RUNNING` antes de matar | ✅ Sí (consultado en PostgreSQL) |
| Recuperación por BullMQ (*stalled*) y reintento | ✅ Sí (`stalled` → `completed`) |
| Estado terminal coherente (`SUCCEEDED`) | ✅ Sí |
| Ausencia de reportes y hallazgos duplicados tras el reintento | ✅ Sí (`research_reports` = 1; el conteo de hallazgos es estable) |
| Reanudación de un run huérfano en `RUNNING` | ✅ Sí (corregido en esta auditoría: antes el reintento no podía reanudarlo) |

## Qué NO se probó (limitaciones)

- **No se probó el proceso worker de producción** (`apps/worker/src/worker.ts`): se usó un
  proceso hijo desechable con parámetros de lock más cortos para no esperar 2 minutos.
- **Escrituras parciales a mitad de una transacción:** no se forzó una muerte justo entre dos
  escrituras. Lo que hay es: (a) las escrituras de la ejecución van en transacciones de PostgreSQL,
  que se confirman o revierten completas; (b) las claves deterministas (`findingKey`,
  `researchRunId` único en informes) hacen idempotente el reintento. Una escritura que no llegó a
  confirmarse se pierde por completo y el reintento la rehace, no se duplica.
- **Caída del host o de Redis** (no solo del proceso worker): no simulada.
- **Múltiples workers simultáneos** reclamando el mismo trabajo: no simulado explícitamente; lo
  protege el lock de BullMQ y la idempotencia de la base.

## Cómo reproducirlo

```powershell
pnpm --filter @ai-sales/worker exec tsx --test test/integration/worker-crash.test.ts
```
