# AI Sales Intelligence · 1.0.0-rc.1

> Fecha: 2026-12-29 · Clasificación: **PRODUCTION CANDIDATE — PENDIENTE DE AUTORIZACIÓN**
> No es una versión de producción desplegada ni un piloto comercial.

## Qué incluye

- **Plataforma multi-tenant** con organizaciones, membresías y roles (VIEWER, RESEARCHER, MANAGER, ORGANIZATION_ADMIN).
- **Multi-negocio**: `BusinessProfile` independientes (Café El Regio, KMuffis) con sus productos, campañas, rúbricas y evaluaciones propios.
- **Discovery** de prospectos (CSV, directorio, mock) con revisión humana.
- **Investigación** con fuentes, hallazgos clasificados (`SOURCE_REPORTED`, `AI_INTERPRETATION`, `HYPOTHESIS`, `MISSING`, `VERIFIED_FACT` solo humano), evidencias, informes e historial.
- **Revisión humana**: aceptar (con evidencia), descartar, corregir con historial y auditoría.
- **Evaluaciones comerciales** por negocio con rúbrica versionada, puntuación explicable y aprobación humana.
- **Comparación** de evaluaciones con advertencias cuando las rúbricas no son equivalentes.
- **Workers BullMQ** para las colas `agent-runs`, `discovery` y `research`, con recuperación de trabajos tras una caída.
- **API-first IA**: catálogo de modelos gratuitos verificado, enrutado por tarea, fallback solo gratuito, sin caída a modelos de pago.
- **Frontend administrativo** (React + Vite + Tailwind).

## Cambios destacados desde el Sprint 03

- Sprint 04: fetcher web endurecido (SSRF, DNS pinning, redirecciones), evaluación por negocio, rúbricas versionadas.
- Sprint 05: rúbricas comerciales de El Regio y KMuffis, UI de investigación y evaluaciones, guía operativa.
- Sprint 06: vistas de criterios/evidencias y comparación, límites y readiness, entorno validado en worker, actualización de dependencias de JWT, flujo integral de usuario.

## Pruebas

Ver el informe de cierre: unitarias 224+, integración con PostgreSQL real, Redis/BullMQ, E2E HTTP, typecheck y build.

## Requisitos para operar

1. PostgreSQL 16 migrado (`db:deploy`).
2. Redis 7 (colas y worker).
3. `JWT_SECRET` propio.
4. API + worker como procesos permanentes.
5. Opcional: `OPENROUTER_API_KEY` para IA real (solo modelos gratuitos verificados).

## Lo que NO está incluido

- Proveedores de IA reales validados por medición (falta la clave).
- Web Fetcher habilitado para Internet.
- Recopilación de contactos personales.
- Comunicaciones comerciales (correo, WhatsApp).
- Despliegue en infraestructura externa.

## Instalación y operación

Ver `docs/operations/README.md` (uso) y `docs/operations/deployment.md` (despliegue, copias de seguridad, restauración y rollback).
