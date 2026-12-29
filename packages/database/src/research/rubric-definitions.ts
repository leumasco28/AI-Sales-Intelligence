/**
 * Rúbricas comerciales iniciales de Café El Regio y KMuffis (Sprint 05, Fase 2).
 *
 * Datos de NEGOCIO (configuración), no del motor: se cargan con el seed idempotente.
 * Los precios son referencias del proyecto y no se inventan capacidades ni condiciones.
 *
 * Reglas comunes:
 * - Pesos que suman exactamente 100.
 * - Escala 0–5 por criterio (0 = claramente no aplica, 5 = evidencia fuerte).
 * - Sin información ⇒ puntuación null (NO 0): nunca se confunde "no sé" con "no aplica".
 * - Un criterio `required` sin datos deja la evaluación incompleta (score null).
 * - Una coincidencia de palabras no justifica una puntuación alta: cada criterio exige evidencia.
 */

export interface RubricCriterionDefinition {
  key: string;
  name: string;
  type: 'PRESENCE' | 'COUNT_BAND' | 'SECTOR_MATCH' | 'BOOLEAN' | 'CUSTOM';
  weight: number;
  required: boolean;
  description: string;
  /** Qué evidencia se espera para puntuar alto. */
  expectedEvidence: string;
  /** Cómo tratar la falta de información. */
  unknownRule: string;
}

export interface RubricDefinition {
  name: string;
  businessName: string;
  version: number;
  date: string;
  scale: string;
  criteria: RubricCriterionDefinition[];
}

export const REGIO_RUBRIC: RubricDefinition = {
  name: 'Rúbrica comercial Café El Regio',
  businessName: 'Café El Regio',
  version: 1,
  date: '2026-12-29',
  scale: '0–5 por criterio; pesos suman 100; sin información = null',
  criteria: [
    {
      key: 'cafe_compatible',
      name: 'Compatibilidad con productos de café',
      type: 'SECTOR_MATCH',
      weight: 20,
      required: true,
      description: 'Actividad que pueda incorporar café: cafetería, restaurante, hotel, oficina con servicio de café.',
      expectedEvidence: 'Mención de cafetería, restaurante, servicio de café o consumo en oficinas.',
      unknownRule: 'Sin mención explícita ⇒ null (no 0).',
    },
    {
      key: 'consumo_recurrente',
      name: 'Potencial de consumo recurrente',
      type: 'PRESENCE',
      weight: 18,
      required: true,
      description: 'Indicios de consumo periódico (no un evento único).',
      expectedEvidence: 'Personal numeroso, atención diaria al público, suscripción o compra habitual.',
      unknownRule: 'Sin indicios ⇒ null.',
    },
    {
      key: 'volumen_potencial',
      name: 'Volumen potencial de compra',
      type: 'COUNT_BAND',
      weight: 14,
      required: false,
      description: 'Tamaño que sugiera volumen (sedes, empleados, habitaciones).',
      expectedEvidence: 'Número de sedes, empleados, habitaciones o clientes declarado.',
      unknownRule: 'Sin cifra publicada ⇒ null (nunca se infiere el volumen).',
    },
    {
      key: 'regalos_corporativos',
      name: 'Compatibilidad con regalos empresariales',
      type: 'BOOLEAN',
      weight: 10,
      required: false,
      description: 'Prácticas de regalo corporativo o eventos de fin de año.',
      expectedEvidence: 'Menciones de regalos, eventos corporativos o personal al que atiende.',
      unknownRule: 'Sin información ⇒ null.',
    },
    {
      key: 'eventos_hospitalidad',
      name: 'Compatibilidad con eventos y hospitalidad',
      type: 'BOOLEAN',
      weight: 12,
      required: false,
      description: 'Hoteles, salones de eventos o atención de invitados.',
      expectedEvidence: 'Organiza eventos, salones, hospedaje o catering.',
      unknownRule: 'Sin información ⇒ null.',
    },
    {
      key: 'ubicacion_logistica',
      name: 'Ubicación y facilidad logística',
      type: 'SECTOR_MATCH',
      weight: 10,
      required: false,
      description: 'Cercanía a Bucaramanga o área metropolitana.',
      expectedEvidence: 'Ciudad/dirección en Bucaramanga o área metropolitana.',
      unknownRule: 'Sin ciudad ⇒ null.',
    },
    {
      key: 'necesidad_evidente',
      name: 'Evidencia de necesidad o interés comercial',
      type: 'PRESENCE',
      weight: 10,
      required: false,
      description: 'Señales explícitas de compra o necesidad.',
      expectedEvidence: 'Busca proveedores, publica consumo, ofrece café, tiene cafetería.',
      unknownRule: 'Sin señal ⇒ null.',
    },
    {
      key: 'acceso_comercial',
      name: 'Facilidad de acceso comercial',
      type: 'PRESENCE',
      weight: 6,
      required: false,
      description: 'Datos de contacto empresariales públicos como canal comercial.',
      expectedEvidence: 'Teléfono o formulario corporativo público (nunca datos personales).',
      unknownRule: 'Sin canal público ⇒ null.',
    },
  ],
};

export const KMUFFIS_RUBRIC: RubricDefinition = {
  name: 'Rúbrica comercial KMuffis',
  businessName: 'KMuffis',
  version: 1,
  date: '2026-12-29',
  scale: '0–5 por criterio; pesos suman 100; sin información = null',
  criteria: [
    {
      key: 'reposteria_compatible',
      name: 'Compatibilidad con productos de repostería',
      type: 'SECTOR_MATCH',
      weight: 18,
      required: true,
      description: 'Actividad que pueda incorporar repostería: oficinas, hoteles, eventos, cafeterías, empresas.',
      expectedEvidence: 'Mención de eventos, cafetería, oficinas con personal o atención al público.',
      unknownRule: 'Sin mención ⇒ null.',
    },
    {
      key: 'refrigerios',
      name: 'Necesidad de refrigerios corporativos',
      type: 'PRESENCE',
      weight: 18,
      required: true,
      description: 'Indicios de refrigerios en reuniones, capacitaciones o atención a clientes.',
      expectedEvidence: 'Reuniones, capacitaciones, eventos, recepción de clientes.',
      unknownRule: 'Sin indicios ⇒ null.',
    },
    {
      key: 'pedidos_recurrentes',
      name: 'Potencial de pedidos recurrentes',
      type: 'PRESENCE',
      weight: 14,
      required: false,
      description: 'Necesidad periódica (no solo una fecha especial).',
      expectedEvidence: 'Actividad continua, personal numeroso, agenda de eventos regular.',
      unknownRule: 'Sin información ⇒ null.',
    },
    {
      key: 'eventos',
      name: 'Compatibilidad con eventos',
      type: 'BOOLEAN',
      weight: 14,
      required: false,
      description: 'Organiza o acoge eventos y celebraciones.',
      expectedEvidence: 'Salones, eventos corporativos, catering o celebraciones.',
      unknownRule: 'Sin información ⇒ null.',
    },
    {
      key: 'regalos_personalizados',
      name: 'Potencial de regalos personalizados',
      type: 'BOOLEAN',
      weight: 8,
      required: false,
      description: 'Prácticas de regalo o atención a clientes.',
      expectedEvidence: 'Regalos corporativos, aniversarios, detalles a clientes.',
      unknownRule: 'Sin información ⇒ null.',
    },
    {
      key: 'volumen',
      name: 'Volumen potencial',
      type: 'COUNT_BAND',
      weight: 10,
      required: false,
      description: 'Tamaño que sugiera volumen de pedidos.',
      expectedEvidence: 'Empleados, sedes o clientes declarados.',
      unknownRule: 'Sin cifra ⇒ null.',
    },
    {
      key: 'ubicacion_logistica',
      name: 'Ubicación y logística',
      type: 'SECTOR_MATCH',
      weight: 6,
      required: false,
      description: 'Cercanía a Bucaramanga y área metropolitana.',
      expectedEvidence: 'Ciudad o dirección local.',
      unknownRule: 'Sin ciudad ⇒ null.',
    },
    {
      key: 'necesidad_comercial',
      name: 'Evidencia de necesidad comercial',
      type: 'PRESENCE',
      weight: 8,
      required: false,
      description: 'Señales explícitas de consumo de repostería o catering.',
      expectedEvidence: 'Ofrece refrigerios, cafetería, tortas o postres.',
      unknownRule: 'Sin señal ⇒ null.',
    },
    {
      key: 'acceso_comercial',
      name: 'Facilidad de acceso comercial',
      type: 'PRESENCE',
      weight: 4,
      required: false,
      description: 'Canal público de contacto empresarial.',
      expectedEvidence: 'Teléfono corporativo o formulario público (nunca datos personales).',
      unknownRule: 'Sin canal ⇒ null.',
    },
  ],
};

/** Suma de pesos: debe ser exactamente 100. */
export function totalWeight(rubric: RubricDefinition): number {
  return rubric.criteria.reduce((total, criterion) => total + criterion.weight, 0);
}

export const INITIAL_RUBRICS: RubricDefinition[] = [REGIO_RUBRIC, KMUFFIS_RUBRIC];
