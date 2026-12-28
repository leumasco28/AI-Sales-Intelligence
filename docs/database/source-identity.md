# Identidad de fuentes y deduplicación

> Cuatro conceptos distintos que no deben confundirse. Implementado en
> `packages/shared/src/utils/source-identity.ts` y `packages/shared/src/utils/company.ts`.

## 1. Unicidad técnica (`sourceKey`)

Clave de base de datos por prospecto: `@@unique([prospectId, sourceKey])` en `Source`.

- Formato: `<providerId>:<url normalizada>` truncada con hash a 300 caracteres, o `note:<hash>` para fuentes sin URL.
- **Qué garantiza:** no insertar dos veces el mismo texto de la misma procedencia.
- **Qué NO garantiza:** que dos URLs distintas sean la misma fuente de negocio. Es una clave técnica, no una afirmación semántica.

## 2. Normalización de URL

Transformación puramente sintáctica (`normalizeSourceUrl`):

- esquema y host en minúsculas, sin puerto por defecto;
- sin fragmento (`#...`);
- sin barra final en la raíz;
- **no** se reordena la query ni se elimina `www.`.

Por eso `https://acme.com` y `https://www.acme.com/contacto?utm=1` son técnicamente distintas.

## 3. Identidad lógica de la fuente

Dos URLs pueden representar la misma fuente de negocio (el sitio de la misma empresa). Eso se resuelve en otras capas:

- por el dominio del **prospecto** (`buildDedupeKey`);
- por deduplicación del lote en memoria `(url, contentHash)`;
- y en última instancia, por la revisión humana.

Nunca se decide a partir de `sourceKey`.

## 4. Deduplicación de prospectos (`dedupeKey`)

- Con dominio: `domain:<dominio normalizado>`.
- Sin dominio: `name:<nombre normalizado>|<ciudad>|<país>`.
- Sin fusión automática por similitud: `Acme` y `Acme Digital` son claves distintas.
- Si una empresa se descubre primero sin dominio y luego con dominio, se crean **dos prospectos** (claves distintas); se marcan como posible duplicado y decide una persona. Ver `docs/architecture/sprint-02-design.md` §2.4.1.

## Resumen

| Concepto | Función | Decide |
|---|---|---|
| Unicidad técnica | `buildSourceKey` | Si ya existe la misma fuente (base de datos) |
| Normalización de URL | `normalizeSourceUrl` | La forma canónica sintáctica de una URL |
| Identidad lógica | `buildDedupeKey` + revisión | Si dos fuentes son de la misma empresa |
| Deduplicación de prospectos | `buildDedupeKey` | Si dos registros son la misma empresa prospecto |

**Limitación conocida:** la identidad lógica no es perfecta (mismos textos en dominios compartidos, empresas sin web). Se resuelve con revisión humana; el sistema nunca fusiona automáticamente.
