# Validación del frontend (Sprint 05, Fase 1)

> Fecha: 2026-12-29. Navegador real del agente (Chromium vía CDP) sobre la app en
> `http://localhost:5173` con API (`:3000`) y worker activos y PostgreSQL/Redis locales.

## Limitación de la validación

El modelo de esta sesión **no puede interpretar imágenes**, así que las capturas de pantalla no
se pudieron leer. La validación es **funcional y estructural**: se recorrieron las páginas en el
navegador real leyendo su árbol de accesibilidad y el texto renderizado, se rellenaron formularios
y se ejecutaron acciones reales contra la API. No se declara validación visual (colores, layout).

## Recorrido ejecutado

| Vista | Probado | Resultado |
|---|---|---|
| `/login` | Carga y redirección | ✅ Redirige a login sin sesión |
| `/register` | Registro real de una organización `[TEST]` | ✅ Crea la organización y entra al panel |
| `/` Dashboard | Resumen y estados vacíos | ✅ Muestra 0 prospectos/actividades y "Todavía no hay actividad" |
| `/profiles` | Crear perfil (Café El Regio, KMuffis) y productos (250 g / 500 g) | ⚠️ Crea correctamente, pero el contador "0 productos" del perfil no se actualiza |
| `/prospects` | Alta manual de un prospecto ficticio | ✅ Aparece en el listado |
| `/research` | Crear investigación, listar, hallazgos, aceptar, informe, evaluación, aprobar | ⚠️ Funciona todo, pero la lista no se actualizaba sola mientras el run estaba activo (corregido) |
| `/rubrics` | Crear una rúbrica con 2 criterios | ⚠️ Fallaba en silencio si los pesos superaban 10 (corregido) |

## Problemas encontrados y corregidos

1. **La investigación no se refrescaba**: la página mostraba `PENDING` aunque el worker ya había terminado. Se añadió sondeo mientras el run está activo (`PENDING`/`RUNNING`).
2. **Fallo silencioso al crear rúbricas**: el formulario no mostraba ningún mensaje cuando la
   validación del navegador fallaba. Ahora valida y explica el motivo, y el contrato admite pesos
   que suman 100 (el máximo era 10).
3. **Puntuación engañosa**: una evaluación sin ninguna puntuación mostraba `0/100` (parecía "mal
   encaje") cuando en realidad no hay datos. Ahora devuelve `null` → `UNKNOWN`.

## Problemas encontrados y NO corregidos (documentados)

- El contador de productos/campañas de la tarjeta de perfil no se refresca tras crear un producto
  (los datos reales sí se guardan y se listan).
- La comparación visual de evaluaciones anteriores no está implementada en la UI.
- La visualización de evidencias por criterio de evaluación es básica (solo la evaluación global).

## Funcionalidades disponibles en la UI

Investigación y evaluaciones (`/research`), rúbricas (`/rubrics`), perfiles y productos
(`/profiles`), prospectos, campañas, aprobaciones y actividades.
