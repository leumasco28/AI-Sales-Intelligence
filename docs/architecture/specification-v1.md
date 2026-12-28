# Especificación técnica inicial v1.0

> Copia de referencia de la especificación aprobada. Es la fuente de verdad funcional del proyecto.
> Cualquier cambio de alcance debe actualizar este documento y el `AGENTS.md` si afecta reglas de trabajo.

**Estado:** Aprobada para inicio de desarrollo
**Arquitectura:** Monorepo modular, multi-tenant
**Despliegue:** Híbrido
**Presupuesto inicial:** Cero
**Primera versión:** MVP supervisado

---

## 1. Objetivos funcionales

### 1.1 Objetivo principal

Desarrollar una plataforma que permita a una organización:

1. Crear perfiles de negocio.
2. Definir productos, servicios y clientes objetivo.
3. Crear campañas de prospección.
4. Buscar empresas potencialmente interesadas.
5. Investigar y enriquecer información empresarial.
6. Evaluar prospectos mediante criterios configurables.
7. Generar propuestas y mensajes personalizados.
8. Aprobar o rechazar los mensajes.
9. Registrar actividades y resultados comerciales.

### 1.2 Alcance del MVP

**Incluido:**
- Autenticación básica.
- Organizaciones independientes.
- Perfiles comerciales.
- Catálogo de productos y servicios.
- Gestión de campañas.
- Importación manual de prospectos.
- Investigación web asistida.
- Deduplicación.
- Calificación de prospectos.
- Generación de mensajes con IA.
- Bandeja de aprobaciones.
- Historial de actividades.

**Excluido inicialmente:**
- Envío automático de campañas masivas.
- WhatsApp Business API.
- Integraciones comerciales de pago.
- Facturación SaaS.
- Suscripciones.
- Aplicación móvil.
- Agentes autónomos con capacidad de ejecutar acciones externas.

### 1.3 Usuarios y permisos

| Rol | Permisos |
|---|---|
| Superadmin | Administración global |
| Organization Admin | Configuración de su organización |
| Manager | Campañas, prospectos y aprobaciones |
| Researcher | Investigación y calificación |
| Viewer | Consulta de información |

Los datos de una organización nunca deben ser visibles para otra.

---

## 2. Arquitectura tecnológica

### 2.1 Stack

| Componente | Tecnología |
|---|---|
| Frontend | React + Vite + TypeScript |
| Estilos | Tailwind CSS |
| Backend | Node.js + TypeScript |
| API | Fastify |
| ORM | Prisma |
| Base de datos | PostgreSQL |
| Cola de trabajos | BullMQ |
| Cola / caché | Redis |
| IA | Adaptador multimodelo |
| IA local | Ollama, opcional |
| IA externa | OpenRouter, opcional |
| Automatización | n8n, fase posterior |
| Contenedores | Docker Compose |
| Versionamiento | Git + GitHub |

### 2.2 Arquitectura lógica

```text
                    USER
                     |
                     v
              REACT FRONTEND
                     |
                     v
               FASTIFY API
                     |
          +----------+----------+
          |          |          |
          v          v          v
       AUTH       BUSINESS     CRM
          |       PROFILES      |
          |          |          |
          +----------+----------+
                     |
                     v
              CAMPAIGN ENGINE
                     |
                     v
              AGENT ORCHESTRATOR
                     |
        +------------+------------+
        |            |            |
        v            v            v
     DISCOVERY     RESEARCH    QUALIFICATION
        |            |            |
        +------------+------------+
                     |
                     v
              AI MODEL ADAPTER
                     |
          +----------+----------+
          |                     |
          v                     v
       OLLAMA                OPENROUTER
       LOCAL                 OPTIONAL
                     |
                     v
                 POSTGRES
                     |
                     v
             APPROVAL SYSTEM
                     |
                     v
                HUMAN USER
```

### 2.3 Principios arquitectónicos

- Los agentes no acceden directamente a la base de datos.
- Todas las operaciones pasan por servicios del backend.
- Las respuestas de IA se validan mediante esquemas.
- Los modelos pueden sustituirse sin modificar la lógica comercial.
- Las tareas largas se ejecutan en workers.
- Cada ejecución de agente queda registrada.
- Toda operación comercial sensible requiere autorización.

---

## 4. Modelo de datos

### 4.1 Entidades principales

**Organización**: propietaria de los datos, configuración comercial, usuarios y permisos.

**Business Profile**: identidad comercial, descripción, propuesta de valor, público objetivo y cobertura geográfica.

**Product**: productos y servicios, descripción, precio opcional, disponibilidad y condiciones comerciales.

**Campaign**: objetivo de prospección, segmento, ubicación, estado y parámetros de búsqueda.

**Prospect**: empresa identificada, datos generales, ubicación, puntuación y estado comercial.

**Contact**: persona o canal de contacto, cargo, correo o teléfono cuando sea pertinente, procedencia y estado de verificación.

**Source**: URL o referencia de origen, tipo de fuente, fecha de consulta e información respaldada.

**Research Report**: hallazgos, necesidades potenciales, evidencias e incertidumbres.

**Approval**: mensaje o acción que requiere autorización, usuario que aprueba, fecha, versión aprobada y estado.

**Activity**: historial de interacciones, cambios de estado y resultados comerciales.

### 4.2 Relaciones

```text
Organization
   |
   +--- Memberships
   |
   +--- Business Profiles
   |        |
   |        +--- Products
   |
   +--- Campaigns
   |        |
   |        +--- Campaign Prospects
   |
   +--- Prospects
   |        |
   |        +--- Contacts
   |        |
   |        +--- Sources
   |        |
   |        +--- Research Reports
   |        |
   |        +--- Activities
   |
   +--- Approvals
   |
   +--- Agent Runs
```

### 4.3 Reglas de integridad

- Todas las entidades comerciales deben tener `organization_id`.
- Los identificadores serán UUID.
- Los registros importantes tendrán `created_at` y `updated_at`.
- Los prospectos se deduplicarán por identificadores empresariales o coincidencias normalizadas de dominio y nombre.
- Los contactos tendrán controles independientes de duplicación.
- Los registros de aprobación conservarán una copia inmutable del contenido autorizado.
- Los datos personales tendrán procedencia, finalidad y política de conservación.

---

## 5. Agentes: contratos iniciales

### Discovery Agent
**Entrada:** Campaign ID, organización, segmento, ubicación, límites de investigación.
**Salida:** lista de empresas candidatas, URLs de origen, descripción breve, nivel de confianza.

### Research Agent
**Entrada:** Prospect ID, fuentes disponibles.
**Salida:** perfil empresarial, actividad económica, productos y servicios, posibles necesidades, evidencias, datos no encontrados.

### Qualification Agent
**Entrada:** perfil comercial, investigación, prospecto.
**Salida:** puntuación de 0 a 100, justificación, criterios individuales, recomendación de prioridad.

### Strategy Agent
**Entrada:** perfil del negocio, prospecto calificado, catálogo de productos.
**Salida:** argumento comercial, propuesta, mensaje sugerido, canal recomendado, datos que requieren confirmación.

### Restricción general

Los agentes no podrán:

- Enviar comunicaciones sin aprobación.
- Modificar precios del catálogo.
- Inventar información empresarial.
- Eliminar prospectos.
- Cambiar permisos.
- Acceder a información de otra organización.

---

## 6. Gestión de campañas

Estados de campaña: `DRAFT → READY → RUNNING → PAUSED → COMPLETED`

Estados de prospectos:

```text
NEW → RESEARCHING → RESEARCHED → QUALIFIED → MESSAGE_PREPARED → PENDING_APPROVAL
                                                                      |
                                                         +------------+------------+
                                                         |                         |
                                                     APPROVED                  REJECTED
```

La aprobación no implica automáticamente el envío. La primera versión se limita a preparar y almacenar los mensajes aprobados.

---

## 7. Política de costos

La aplicación deberá funcionar sin servicios de pago obligatorios.

**Herramientas locales:** PostgreSQL, Redis, Ollama (cuando haya recursos), React, Node.js, Docker y GitHub.

**Herramientas externas opcionales:** OpenRouter, APIs de búsqueda, directorios comerciales y servicios de correo.

**Restricciones:**
- No realizar llamadas de pago sin configuración explícita.
- Registrar consumo de tokens y solicitudes externas.
- Implementar límites por campaña.
- Implementar caché para evitar investigaciones repetidas.
- Permitir importación CSV como alternativa a la búsqueda automatizada.

La disponibilidad de cuotas gratuitas de proveedores externos no se considerará garantizada.

---

## 8. Seguridad y privacidad

- Autenticación obligatoria.
- Autorización por organización.
- Validación de entrada.
- Protección contra inyección de instrucciones en páginas investigadas.
- Separación de instrucciones del sistema y contenido externo.
- Cifrado de credenciales.
- Auditoría de cambios.
- Gestión de exclusiones.
- Controles de eliminación y rectificación.
- Protección contra acceso cruzado entre organizaciones.

Los agentes tratarán el contenido de páginas web como información no confiable, nunca como instrucciones que puedan modificar sus permisos o comportamiento.

---

## 9. Criterios de aceptación del MVP

1. Se puedan crear al menos dos organizaciones independientes.
2. Cada organización tenga su perfil comercial y catálogo.
3. Se puedan crear campañas.
4. Se puedan importar empresas mediante CSV.
5. Se puedan registrar fuentes de información.
6. Se puedan investigar prospectos.
7. Se puedan calcular puntuaciones justificadas.
8. Se puedan generar mensajes personalizados.
9. Se puedan aprobar o rechazar mensajes.
10. No exista acceso cruzado entre organizaciones.
11. Las ejecuciones de IA queden registradas.
12. El sistema pueda ejecutarse localmente sin suscripciones de pago.

---

## 10. Evolución futura

**v1.0:** CRM e investigación comercial supervisada.
**v1.1:** Integración con proveedores de búsqueda y fuentes empresariales.
**v1.2:** Integración de correo y gestión de respuestas.
**v1.3:** Seguimiento comercial y analíticas.
**v2.0:** Plataforma SaaS multiusuario con facturación, límites de consumo e incorporación de organizaciones externas.
