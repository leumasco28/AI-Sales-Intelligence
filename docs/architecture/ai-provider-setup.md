# Configuración de proveedores de IA

> Sprint 04, Fase 0. Ningún proveedor externo se habilita por defecto.

## Arquitectura

`AiProvider` es el contrato único (`packages/ai-core/src/providers/types.ts`):

```ts
interface AiProvider {
  readonly id: string;
  readonly model: string;
  complete(request: CompletionRequest): Promise<CompletionResponse>;
}
```

| Proveedor | Uso | Estado |
|---|---|---|
| `MockProvider` | Pruebas y benchmark de control | ✅ Listo, determinista |
| `OllamaProvider` | Desarrollo local | ✅ Adaptador completo (servidor no instalado en este entorno) |
| `OpenAICompatibleProvider` | Proveedor alojado intercambiable (Groq, Mistral, Gemini compatible, OpenRouter…) | ✅ Adaptador genérico; requiere clave y verificación |
| `OpenRouterProvider` | Alternativa alojada | Implementado, sin verificar |
| `FreeLLMAPIProvider` | — | **Sin verificar**: deshabilitado |

Sobre el contrato se aplican decoradores opcionales:

- `withRetry`: reintentos con backoff exponencial y jitter; respeta `Retry-After`; no reintenta errores definitivos (`AUTH`, salida inválida).
- `withMetering`: registra proveedor, modelo, tokens, latencia y errores (sin claves ni prompts).

## Ollama (desarrollo local)

**Estado en este entorno:** no instalado (`ollama` no está en PATH y el puerto 11434 está cerrado).

1. Instalarlo desde <https://ollama.com/download> (instalador de Windows) o `winget install Ollama.Ollama`.
2. Descargar un modelo instructivo, por ejemplo:
   ```powershell
   ollama pull llama3.1
   ```
3. Comprobar que el servidor responde:
   ```powershell
   ollama list
   curl http://localhost:11434/api/tags
   ```
4. Configurar `.env` (nunca versionar valores reales):
   ```
   AI_PROVIDER="ollama"
   OLLAMA_BASE_URL="http://localhost:11434"
   OLLAMA_MODEL="llama3.1"
   AI_TIMEOUT_MS=180000
   ```
5. Ejecutar el benchmark:
   ```powershell
   pnpm --filter @ai-sales/agents benchmark:ollama
   ```

Hardware recomendado: ≥ 16 GB de RAM para modelos de 7–8B (el modelo ocupa ~4–5 GB en disco).

## Proveedor alojado (solo tras aprobación)

El adaptador genérico se configura por entorno, nunca con claves en el repositorio:

```
HOSTED_AI_PROVIDER_ID="groq"      # identidad visible, no una marca en el código
HOSTED_AI_BASE_URL="https://…/v1"
HOSTED_AI_API_KEY=""             # secreto: solo en .env local o gestor de secretos
HOSTED_AI_MODEL="…"
```

```powershell
pnpm --filter @ai-sales/agents benchmark:hosted
```

No se habilita ningún proveedor alojado sin: (a) credenciales aprobadas, (b) revisión de privacidad (qué se envía y a quién), y (c) resultados del benchmark.

## FreeLLMAPI

Permanece **deshabilitado**. Su endpoint y comportamiento no se han comprobado contra el servicio real; no debe usarse como proveedor operativo.

## Benchmark

- Tareas: `packages/agents/benchmark/tasks.ts` (10 tareas, datos sintéticos).
- Puntuación: `packages/agents/benchmark/scoring.ts` (determinista y explicable).
- Ejecución: `packages/agents/benchmark/run.ts`; resultados en `benchmark/results/*.json`.

Cada resultado conserva entrada, salida, criterios y métricas. Los valores no reportados por el proveedor quedan como `null` o "desconocido", nunca `0`.
