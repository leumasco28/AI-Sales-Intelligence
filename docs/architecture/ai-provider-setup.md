# Estrategia API-first de IA: proveedores gratuitos

> Sprint 04, Fase 0 (revisada). Ollama queda aplazado como alternativa opcional.
> Todo lo marcado **NO VERIFICADO** no debe darse por cierto.

## 1. Principio

El sistema usa modelos **gratuitos** por API. Un modelo nunca se considera gratuito por su nombre:
la modalidad se declara en el catálogo (`config/ai-models.json`, campo `free`) solo tras comprobarla
en el proveedor, con fecha de verificación (`verifiedAt`).

## 2. OpenRouter

| Aspecto | Estado | Evidencia |
|---|---|---|
| Endpoint | ✅ Verificado | `POST /api/v1/chat/completions` (catálogo con `endpoints` por modelo) |
| Autenticación | Bearer con API key (documentación oficial de *Authentication*) | ✅ Documentado |
| Formato | Compatible con OpenAI (`messages`, `choices[0].message.content`, `usage.prompt_tokens/completion_tokens`) | ✅ Verificado en adaptador y pruebas |
| Catálogo de modelos | ✅ Verificado en vivo | `GET https://openrouter.ai/api/v1/models` devuelve `id`, `pricing`, `context_length`, `supported_parameters` |
| Identificación de gratuitos | ✅ | Los modelos gratuitos aparecen con sufijo `:free` **y** `pricing.prompt/completion = "0"` (el 2026-12-29: `prime-intellect/intellect-4:free`, `recursive/flint-v1.1:free`, `scaledown/toolcall:free`). La lista cambia: reverificar. |
| Diferencias entre modelos | ✅ | El catálogo varía `supported_parameters` (p. ej. algunos no admiten `response_format`) y `reasoning`. |
| Límites de solicitudes/tokens | ⚠️ Solo documentados en <https://openrouter.ai/docs/api-reference/limits> (402/429); las cifras exactas dependen de la cuenta y no se pudieron confirmar sin credenciales |
| Uso y tokens | ✅ Formato OpenAI; OpenRouter añade campos propios que se ignoran sin romper |
| Errores | ✅ Mapeo por estado HTTP (401/403 → `AUTH`, 429 → `RATE_LIMIT`, 5xx → `SERVER`) |
| Disponibilidad real | **NO VERIFICADO**: sin API key no se pudo llamar |

## 3. FreeLLMAPI

**NO VERIFICADO en ninguno de sus puntos.**

| Aspecto | Resultado de la comprobación |
|---|---|
| Documentación oficial | `https://freellmapi.com` y `/docs` responden HTTP 200 pero devuelven solo contenido vacío (sitio renderizado por JavaScript); no se pudo leer la documentación |
| Endpoint real | `https://api.freellmapi.com/v1/models` falla con un error TLS (`UNRECOGNIZED_NAME`): el nombre no coincide con el certificado o el host no existe |
| Autenticación, formato de solicitudes/respuestas | Desconocidos |
| Modelos disponibles y condiciones de gratuidad | Desconocidos: el nombre del servicio **no** garantiza que sea gratuito |
| Límites, cuotas, errores, estabilidad | Desconocidos |
| Privacidad y tratamiento de datos | Sin política legible; no se asume ninguna |

Consecuencia: el adaptador `FreeLLMAPIProvider` sigue siendo una **suposición** (API compatible con OpenAI) y no debe usarse como proveedor operativo hasta verificarlo con credenciales y documentación reales. No se marcó ningún modelo de FreeLLMAPI como gratuito en el catálogo.

## 4. Arquitectura independiente del proveedor

```
Agente de negocio (no conoce al proveedor)
        │
        ▼
  AiProvider  ← contrato único
        │
  ModelRouter (por tarea, catálogo gratuito, fallback, sin bucles)
        │
        ├── OpenRouterProvider
        ├── FreeLLMAPIProvider
        └── MockProvider
```

- `config/ai-models.json` asigna modelos por **tarea** (`COMPANY_EXTRACTION`,
  `EVIDENCE_CLASSIFICATION`, `MISSING_INFO`, `INTERPRETATION`, `BUSINESS_ASSESSMENT`,
  `RUN_COMPARISON`), no por negocio.
- Actualizar el catálogo no requiere tocar el código de los agentes.

## 5. Política de modelos gratuitos

1. Solo se usan modelos con `free: true` (validado en el catálogo).
2. El enrutador **nunca** selecciona un modelo de pago automáticamente; `allowPaid` requiere una
   opción explícita.
3. Si todos los candidatos gratuitos fallan, se lanza `AiUnavailableError` con el motivo y los
   intentos; la operación se detiene de forma controlada.
4. Máximo de proveedores por intento y sin repetición (protección frente a bucles).
5. Cada intento queda registrado (proveedor, modelo, resultado, duración) sin claves ni prompts.
6. Las métricas desconocidas se guardan como `null`, nunca `0`.

## 6. Configuración de entorno

```
AI_PROVIDER="mock"            # mock | openrouter | freellmapi (Ollama queda aplazado)
OPENROUTER_API_KEY=""         # secreto: solo en .env local
OPENROUTER_MODEL=""
FREELMAPI_BASE_URL=""         # NO VERIFICADO
FREELMAPI_API_KEY=""
FREELMAPI_MODEL=""
AI_TIMEOUT_MS=120000
```

Ninguna clave se incluye en el código, en los commits, en los logs ni en los resultados del benchmark.

## 7. Benchmark

```powershell
pnpm --filter @ai-sales/agents benchmark:mock          # control negativo
pnpm --filter @ai-sales/agents benchmark:openrouter    # requiere OPENROUTER_API_KEY
pnpm --filter @ai-sales/agents benchmark:freellmapi    # requiere proveedor verificado
```

Sin credenciales el benchmark **no se ejecuta** y lo indica (no se simulan resultados).
Los resultados se guardan en `packages/agents/benchmark/results/*.json` con entradas, salidas,
criterios y métricas.
