# Benchmark de IA: resultados

> Última actualización: 2026-12-29. Los resultados solo se añaden tras una ejecución real.

## Estado de OpenRouter

**NO EJECUTADO**: no hay `OPENROUTER_API_KEY` en el entorno local, así que no se ha hecho
ninguna llamada real. No se simulan resultados.

Lo que sí está verificado (consulta pública del catálogo `https://openrouter.ai/api/v1/models`,
2026-12-29):

| Dato | Valor observado |
|---|---|
| Endpoint | `POST /api/v1/chat/completions` |
| Formato | Compatible con OpenAI (`messages`, `choices[0].message.content`, `usage.prompt_tokens`) |
| Modelos gratuitos | Los que llevan sufijo `:free` **y** `pricing.prompt = pricing.completion = "0"` (en esa fecha: `prime-intellect/intellect-4:free`, `recursive/flint-v1.1:free`, `scaledown/toolcall:free`) |
| Precio | Visible en el catálogo por modelo; puede cambiar |

> Un nombre con `:free` no basta: el precio debe comprobarse en el catálogo y registrarse
> en `config/ai-models.json` con su fecha. El cargador del catálogo rechaza un modelo
> marcado como gratuito si el precio no es 0/0 conocido o falta la fecha.

## Cómo ejecutarlo cuando haya credenciales

```powershell
# 1. Clave local (nunca versionada):
#    OPENROUTER_API_KEY en .env (ya ignorado por Git)
# 2. Ejecutar el benchmark:
pnpm --filter @ai-sales/agents benchmark:openrouter
# 3. Resultado en packages/agents/benchmark/results/openrouter-<fecha>.json
```

## Resultados por proveedor

| Proveedor | Modelo | Fecha | Aprobadas | Media | Tokens | Latencia | Estado |
|---|---|---|---|---|---|---|---|
| mock (control negativo) | mock-model | 2026-12-29 | 0/10 | 0,62 | desconocidos | 1 ms | Ejecutado: el mock no razona |
| openrouter | — | — | — | — | — | — | **NO EJECUTADO** (sin clave) |
| freellmapi | — | — | — | — | — | — | **NO EJECUTADO** (proveedor no verificado) |

## Limitaciones

- El catálogo de modelos gratuitos cambia: hay que reverificar el precio antes de usarlo.
- Sin credenciales no hay medición de calidad, latencia ni tokens de un modelo real.
- El control con MockProvider solo demuestra que el benchmark discrimina.
