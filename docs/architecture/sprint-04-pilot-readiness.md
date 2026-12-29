# Preparación del piloto controlado (Sprint 04)

> Estado: **preparado, no ejecutado**. No se han hecho investigaciones web reales,
> ni se han recopilado contactos, ni se han enviado comunicaciones.

## 1. Alcance

15–20 empresas de Bucaramanga y su área metropolitana, **seleccionadas a mano**, investigadas
una vez y evaluadas por separado para **El Regio** y **KMuffis**. El piloto requiere una
autorización independiente antes de ejecutarse.

## 2. Requisitos previos (estado real)

| Requisito | Estado |
|---|---|
| API, worker, PostgreSQL y Redis funcionando | ✅ Verificado |
| Investigación y evaluación por negocio (HTTP) | ✅ Implementado y probado con datos de prueba |
| Frontend de investigación y evaluaciones | ✅ Implementado (compila) |
| Proveedor de IA real verificado | ❌ **Bloqueado**: no hay `OPENROUTER_API_KEY` en este entorno; no se ha medido ningún modelo real |
| Web Fetcher habilitado | ❌ **Deshabilitado por diseño** hasta superar su batería de seguridad y recibir autorización |
| Rúbricas definitivas de cada negocio | ❌ Pendientes: las deben aportar los dueños de El Regio y KMuffis |
| Revisión legal (Ley 1581, RNBD, transferencias) | ❌ Pendiente de asesoría |

## 3. Procedimiento previsto (cuando se autorice)

1. **Selección manual**: una persona elige las empresas con web pública y anota su URL, sector y ciudad. No se usan buscadores externos automáticos.
2. **Registro**: cada empresa se crea como `Prospect` en la organización operadora.
3. **Investigación**: una `ResearchRun` por empresa con el proveedor web (deshabilitado hoy) o con notas manuales aportadas por la persona.
4. **Revisión de fuentes**: aceptar, corregir o descartar cada hallazgo. Ningún hallazgo sin evidencia puede aceptarse.
5. **Evaluación El Regio**: rúbrica v1 de El Regio sobre la investigación revisada.
6. **Evaluación KMuffis**: rúbrica v1 de KMuffis sobre la misma investigación.
7. **Informe**: leer la evaluación, la puntuación por criterio y la justificación. Aprobar o rechazar cada una.
8. **Cierre**: registrar cuántas empresas fueron útiles, cuántos hallazgos se corrigieron y qué tiempo de revisión supuso cada una.

## 4. Métricas del piloto

| Dimensión | Métrica | Objetivo |
|---|---|---|
| Exactitud | Hallazgos aceptados / revisados | ≥ 80 % |
| Trazabilidad | Fuentes con URL, fecha y hash | 100 % |
| Vigencia | Fuentes con fecha < 90 días | ≥ 90 % |
| Relevancia comercial | Evaluaciones útiles (1–5 por una persona) | ≥ 3,5 |
| Correcciones | Hallazgos corregidos o descartados | Se registra la tasa, no se oculta |
| Utilidad por negocio | Nota separada El Regio / KMuffis | Se comparan, no se promedian |

## 5. Datos y privacidad

- Solo información empresarial pública. **Sin** nombres, correos ni teléfonos de personas.
- Los extractos de fuentes se retienen 180 días (operativo, no legal) y la auditoría técnica 90 días.
- Cada hallazgo conserva su fuente, fecha y clasificación.
- No se envían comunicaciones: el piloto termina en una recomendación para revisión humana.

## 6. Qué debe comunicar la interfaz

La interfaz muestra el estado real: si una investigación queda `PENDING` sin worker, si no hay rúbrica para un negocio, o si una evaluación no tiene datos suficientes (`score: null`). No simula resultados.

## 7. Criterios para pasar de "preparado" a "ejecutable"

1. Clave de un proveedor gratuito verificada y benchmark ejecutado.
2. Rúbricas definitivas aprobadas por los dueños de cada negocio.
3. Batería de seguridad del fetcher en verde y autorización explícita para uso real.
4. Revisión legal de los datos a recopilar.
