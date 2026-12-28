import { readEnv } from './env.js';
import {
  ResearchProviderError,
  type ResearchContext,
  type ResearchSourceInput,
  type ResearchSourceProvider,
} from './types.js';
import { isBlockedUrl, parseHttpUrl } from './url.js';

/** Variable de entorno que habilita el proveedor user-url (deshabilitado por defecto). */
export const USER_URL_ENV_FLAG = 'RESEARCH_ENABLE_USER_URL';

/**
 * URLs aportadas por el usuario. En Fase 1 solo valida destinos: nunca descarga.
 * Doble control: la variable de entorno y la lista de URLs del contexto.
 */
export class UserUrlProvider implements ResearchSourceProvider {
  readonly id = 'user-url';
  readonly requiresApiKey = false;
  readonly enabledByDefault = false;

  isConfigured(ctx: ResearchContext): boolean {
    const urls = ctx.inputs.urls;
    return Array.isArray(urls) && urls.length > 0 && readEnv(USER_URL_ENV_FLAG) === 'true';
  }

  async collect(ctx: ResearchContext): Promise<ResearchSourceInput[]> {
    const urls = ctx.inputs.urls ?? [];
    if (!this.isConfigured(ctx)) {
      throw new ResearchProviderError(
        `El proveedor user-url está deshabilitado: se requieren URLs y ${USER_URL_ENV_FLAG}=true`,
        this.id,
      );
    }

    const blocked = urls.filter((url) => isBlockedUrl(url));
    if (blocked.length > 0) {
      // Se nombra solo el host: nunca se exponen credenciales embebidas en la URL.
      const hosts = blocked.map((url) => parseHttpUrl(url)?.hostname ?? '(url inválida)');
      throw new ResearchProviderError(
        `Destino no permitido (host local, privado, de metadatos o no http(s)): ${hosts.join(', ')}`,
        this.id,
      );
    }

    // Fase 1: la descarga real se implementará con un fetcher que aplique estos controles.
    throw new ResearchProviderError(
      'Descarga no implementada en Fase 1: el proveedor user-url solo valida las URLs',
      this.id,
    );
  }
}
