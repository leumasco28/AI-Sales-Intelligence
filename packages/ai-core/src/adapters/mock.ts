import { AiProviderError } from '../errors.js';
import { buildUsage, type AiProvider, type CompletionRequest, type CompletionResponse } from '../providers/types.js';

/**
 * Escenarios que simula `MockProvider`:
 *
 * - `normal`: extracción completa y coherente (hechos reportados + interpretación de IA).
 * - `missing`: el prospecto no aporta datos; dominan los hallazgos `MISSING`.
 * - `incomplete`: evidencia parcial (citas ausentes, confianza baja), pero válida.
 * - `error`: el proveedor falla con `AiProviderError`.
 * - `invalid-json`: devuelve texto que no es JSON válido.
 * - `invalid-schema`: devuelve JSON válido que incumple el contrato (tipo reservado al humano).
 */
export type MockScenario = 'normal' | 'missing' | 'incomplete' | 'error' | 'invalid-json' | 'invalid-schema';

export interface MockProviderOptions {
  /** Escenario a simular. Por defecto `normal`. */
  scenario?: MockScenario;
}

/**
 * Forma de `researchExtractionOutputSchema` (packages/agents/src/contracts.ts).
 * Se replica aquí de forma estructural y NO se importa el esquema real: ai-core no
 * depende de @ai-sales/agents (agents depende de ai-core) y hacerlo crearía un ciclo.
 */
interface MockExtraction {
  summary: string;
  fitAssessment: {
    level: 'HIGH' | 'MEDIUM' | 'LOW' | 'UNKNOWN';
    rationale: string;
  };
  findings: Array<{
    category: 'ACTIVITY' | 'SECTOR' | 'SIZE' | 'LOCATION' | 'PRODUCTS' | 'NEEDS' | 'BUYING_SIGNALS';
    claim: string;
    kind: 'SOURCE_REPORTED' | 'AI_INTERPRETATION' | 'MISSING';
    confidence: number;
    sourceIndex: number | null;
    evidenceQuote: string | null;
  }>;
  missing: string[];
}

/** Texto inválido a propósito: JSON truncado. */
const INVALID_JSON_TEXT = '{"summary": "recorte", "fitAssessment": {"level": "MEDIUM", "rationale": "sin cerrar"}, "findings": [{"category": "ACTIVITY"';

/**
 * JSON sintácticamente válido pero inválido contra el contrato:
 * `VERIFIED_FACT` está reservado a la revisión humana y `confidence` sale de rango.
 */
const INVALID_SCHEMA_PAYLOAD = {
  summary: 'Salida inválida a propósito para probar la validación.',
  fitAssessment: { level: 'HIGH', rationale: 'Simulación de un modelo que se atribuye verificación humana.' },
  findings: [
    {
      category: 'ACTIVITY',
      claim: 'Hecho verificado por el modelo (no permitido).',
      kind: 'VERIFIED_FACT',
      confidence: 1.5,
      sourceIndex: 0,
      evidenceQuote: 'cita inventada',
    },
  ],
  missing: [],
};

function normalExtraction(): MockExtraction {
  return {
    summary:
      'El prospecto es una empresa industrial con presencia web activa. La información pública permite ubicarla y describir su actividad; los datos de tamaño y decisores no aparecen en las fuentes proporcionadas.',
    fitAssessment: {
      level: 'MEDIUM',
      rationale:
        'Hay señales de actividad comercial y de necesidad de digitalización, pero falta confirmar tamaño y presupuesto.',
    },
    findings: [
      {
        category: 'ACTIVITY',
        claim: 'El prospecto fabrica y distribuye equipos industriales, según declara en su sitio web.',
        kind: 'SOURCE_REPORTED',
        confidence: 0.82,
        sourceIndex: 0,
        evidenceQuote: 'Fabricación y distribución de equipos industriales desde 1998.',
      },
      {
        category: 'LOCATION',
        claim: 'La empresa opera desde Bogotá, Colombia.',
        kind: 'SOURCE_REPORTED',
        confidence: 0.76,
        sourceIndex: 0,
        evidenceQuote: 'Nuestra planta principal está en Bogotá.',
      },
      {
        category: 'NEEDS',
        claim: 'Es probable que necesite ordenar su seguimiento comercial antes de escalar ventas.',
        kind: 'AI_INTERPRETATION',
        confidence: 0.55,
        sourceIndex: null,
        evidenceQuote: null,
      },
      {
        category: 'BUYING_SIGNALS',
        claim: 'La publicación reciente de vacantes comerciales sugiere intención de ampliar el equipo de ventas.',
        kind: 'AI_INTERPRETATION',
        confidence: 0.48,
        sourceIndex: null,
        evidenceQuote: null,
      },
      {
        category: 'SIZE',
        claim: 'No se encontró el número de empleados ni el presupuesto declarado.',
        kind: 'MISSING',
        confidence: 0.1,
        sourceIndex: null,
        evidenceQuote: null,
      },
    ],
    missing: ['Número de empleados', 'Presupuesto declarado', 'Contacto del decisor de compras'],
  };
}

function missingExtraction(): MockExtraction {
  return {
    summary:
      'No se encontró información pública suficiente sobre el prospecto. No se puede evaluar el encaje sin datos básicos de la empresa.',
    fitAssessment: {
      level: 'UNKNOWN',
      rationale: 'Sin datos verificables de tamaño, sector ni señales de compra no es posible estimar el encaje.',
    },
    findings: [
      {
        category: 'SIZE',
        claim: 'No se encontró el número de empleados ni la facturación de la empresa.',
        kind: 'MISSING',
        confidence: 0.1,
        sourceIndex: null,
        evidenceQuote: null,
      },
      {
        category: 'BUYING_SIGNALS',
        claim: 'No se encontraron señales de compra ni procesos de contratación visibles.',
        kind: 'MISSING',
        confidence: 0.1,
        sourceIndex: null,
        evidenceQuote: null,
      },
      {
        category: 'SECTOR',
        claim: 'No se pudo confirmar el sector del prospecto con las fuentes disponibles.',
        kind: 'MISSING',
        confidence: 0.15,
        sourceIndex: null,
        evidenceQuote: null,
      },
    ],
    missing: ['Número de empleados', 'Facturación anual', 'Decisor de compras', 'Sector confirmado'],
  };
}

function incompleteExtraction(): MockExtraction {
  return {
    summary:
      'Solo una parte de la información se pudo contrastar: hay una fuente parcial sobre la ubicación y una interpretación sin cita textual.',
    fitAssessment: {
      level: 'LOW',
      rationale: 'La evidencia disponible es débil y no cubre los criterios mínimos de calificación.',
    },
    findings: [
      {
        category: 'LOCATION',
        claim: 'El sitio menciona una sede en Medellín, pero la cita no se pudo recuperar completa.',
        kind: 'SOURCE_REPORTED',
        confidence: 0.4,
        sourceIndex: 0,
        evidenceQuote: null,
      },
      {
        category: 'PRODUCTS',
        claim: 'Podría ofrecer servicios de integración industrial; es una inferencia sin respaldo textual.',
        kind: 'AI_INTERPRETATION',
        confidence: 0.25,
        sourceIndex: null,
        evidenceQuote: null,
      },
    ],
    missing: ['Cita verificable de la ubicación', 'Catálogo de productos confirmado'],
  };
}

/**
 * Proveedor simulado: determinista y sin red. Permite desarrollar y probar
 * todo el flujo sin claves ni modelos instalados.
 *
 * En `normal`, `missing` e `incomplete` la salida JSON cumple la forma de
 * `researchExtractionOutputSchema` y pasa `assertAiExtractionAllowed` (la IA nunca
 * emite `VERIFIED_FACT` ni `HYPOTHESIS`: esos tipos son de revisión humana).
 * `normal` referencia la fuente 0, así que requiere al menos una fuente;
 * `missing` e `incomplete` no referencian ninguna fuente y funcionan incluso con cero.
 * En `invalid-json` e `invalid-schema` la salida debe ser rechazada por `parseAiJson`.
 */
export class MockProvider implements AiProvider {
  readonly id = 'mock';
  readonly model = 'mock-model';

  private readonly scenario: MockScenario;

  constructor(options: MockProviderOptions = {}) {
    this.scenario = options.scenario ?? 'normal';
  }

  async complete(request: CompletionRequest): Promise<CompletionResponse> {
    if (this.scenario === 'error') {
      throw new AiProviderError('Fallo simulado del proveedor MockProvider', this.id);
    }

    const text = this.renderText(request);
    return {
      text,
      provider: this.id,
      model: this.model,
      usage: buildUsage(null, null),
    };
  }

  private renderText(request: CompletionRequest): string {
    switch (this.scenario) {
      case 'invalid-json':
        return INVALID_JSON_TEXT;
      case 'invalid-schema':
        return JSON.stringify(INVALID_SCHEMA_PAYLOAD);
      case 'missing':
        return this.renderExtraction(missingExtraction(), request);
      case 'incomplete':
        return this.renderExtraction(incompleteExtraction(), request);
      case 'normal':
      default:
        return this.renderExtraction(normalExtraction(), request);
    }
  }

  private renderExtraction(extraction: MockExtraction, request: CompletionRequest): string {
    if (request.responseFormat === 'json') {
      return JSON.stringify(extraction);
    }
    return `[respuesta simulada] ${extraction.summary}`;
  }
}
