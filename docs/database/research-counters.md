# Contadores de investigación: definición exacta

> Auditado durante el cierre del Sprint 03. Los números `findingsCount: 4` y
> `6 filas en research_findings` **no son una inconsistencia**: miden cosas distintas.
> Este documento fija el significado de cada contador.

## 1. Contadores almacenados en `ResearchRun`

Se escriben una sola vez al cerrar la ejecución (`closeResearchRun`), con datos del
orquestador (`executeResearch`):

| Campo | Definición | Incluye | Excluye |
|---|---|---|---|
| `sources_count` | Fuentes normalizadas persistidas en la ejecución (tras deduplicar por `(url, hash)` y aplicar `maxSources`). | Fuentes nuevas o reutilizadas del prospecto. | Fuentes descartadas por duplicado en el lote. |
| `findings_count` | Hallazgos **extraídos por la IA** que no son `MISSING`. | `SOURCE_REPORTED`, `AI_INTERPRETATION`, `HYPOTHESIS`. | `MISSING`, correcciones humanas, descartados (`REJECTED`), duplicados de idempotencia. |
| `missing_count` | Hallazgos `MISSING` (información que la IA no encontró). | Solo `MISSING`. | Todo lo demás. |
| `ai_calls` | Llamadas **reales** al modelo (no las recuperadas de caché). | Invocaciones con estado `SUCCEEDED`. | Invocaciones `CACHED`. |
| `tokens_input` / `tokens_output` | Tokens de las llamadas reales. | Solo métricas reportadas por el proveedor. | Valores desconocidos quedan `null` (nunca `0`). |

`findings_count + missing_count` = hallazgos creados por la IA en ese intento.

## 2. Filas reales en `research_findings`

La tabla conserva **todo**: hallazgos de IA, `MISSING` y correcciones humanas (filas nuevas
con `supersedes_id`, porque el original nunca se sobrescribe).

## 3. Reproducción SQL (caso auditado)

```sql
-- Organización TEST del informe E2E
SELECT status, sources_count, findings_count, missing_count, ai_calls
  FROM research_runs WHERE organization_id = '<org>';
--  SUCCEEDED | 3 | 4 | 1 | 1

SELECT count(*) AS total,
       count(*) FILTER (WHERE kind = 'MISSING')                    AS missing,
       count(*) FILTER (WHERE supersedes_id IS NOT NULL)           AS correcciones_humanas,
       count(*) FILTER (WHERE extraction_method = 'AI_EXTRACTION'
                          AND supersedes_id IS NULL)               AS de_ia
  FROM research_findings WHERE organization_id = '<org>';
--  total 6 | missing 1 | correcciones 1 | de_ia 5

SELECT count(*) AS evidencias FROM research_finding_evidence e
  JOIN research_findings f ON f.id = e.finding_id
 WHERE f.organization_id = '<org>';
--  2  (solo los hallazgos que citaban una fuente tenían evidencia asociada)
```

Resultado: `findings_count (4) + missing_count (1) = 5 = de_ia`, y `6 = 5 + 1 corrección humana`.
`sources_count (3)` coincide con `SELECT count(*) FROM sources`.

## 4. Semántica en cada capa

| Capa | Qué expone | Semántica |
|---|---|---|
| `GET /research-runs/:runId` | `findingsCount`, `missingCount` | Extracción de IA de la ejecución (tabla §1). |
| `GET /research-runs/:runId/stats` | `findingsTotal`, `extractedFindings`, `missingFindings`, `corrections`, `findingsByKind`, `pendingReview`, `verified` | Desglose completo y explícito de filas (§5). |
| `GET /research-runs/:runId/findings` | `items`, `total` | **Todas** las filas (incluye `MISSING` y correcciones). |
| Frontend (`apps/web`) | — | Todavía no muestra estos contadores (verificado en el cierre del Sprint 03). |

## 5. Regla de consistencia (probada automáticamente)

- `stats.findingsTotal` = `findings.total` del endpoint de hallazgos.
- `stats.findingsTotal` = `stats.extractedFindings + stats.missingFindings + stats.corrections` (cuando las correcciones se contabilizan aparte).
- `run.findingsCount` ≤ `stats.extractedFindings`.
- `run.missingCount` = `stats.missingFindings`.
- `stats.findingsByKind` suma `stats.findingsTotal`.

La prueba `apps/api/test/integration/research-api.test.ts` verifica estas igualdades contra
PostgreSQL real para evitar que los contadores diverjan en el futuro.
