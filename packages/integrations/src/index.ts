/**
 * Integraciones externas.
 * Discovery es el único punto de entrada de proveedores de búsqueda/directorios/CSV:
 * el módulo legado de búsqueda se consolidó en `./discovery` para no mantener dos contratos.
 */
export * from './discovery/index.js';
export * from './research/index.js';
export * from './web/index.js';
