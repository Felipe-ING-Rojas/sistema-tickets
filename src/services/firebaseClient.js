/**
 * Cliente unificado de Firebase / Cloud Firestore con detección segura de configuración
 * y fallback explícito a almacenamiento local si aún no existe `firebase-config.js`.
 */

import { COLECCIONES, soporteConfig as soporteConfigEjemplo } from '../../firebase-config.example.js';

const FIRESTORE_CDN_URL = 'https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js';
const CANAL_LOCAL = 'sistema_tickets_sync_v1';

export { COLECCIONES };

let contextoPromesa = null;
let canalBroadcast = null;

function obtenerCanalBroadcast() {
  if (!canalBroadcast && typeof globalThis.BroadcastChannel === 'function') {
    canalBroadcast = new globalThis.BroadcastChannel(CANAL_LOCAL);
  }
  return canalBroadcast;
}

/**
 * Emite una notificación de cambio para listeners en modo local (misma pestaña y entre pestañas).
 *
 * @param {string} tipo
 * @param {object} [detalle={}]
 */
export function notificarCambioLocal(tipo, detalle = {}) {
  if (typeof globalThis.dispatchEvent === 'function' && typeof globalThis.CustomEvent === 'function') {
    globalThis.dispatchEvent(new globalThis.CustomEvent(tipo, { detail: detalle }));
  }
  const canal = obtenerCanalBroadcast();
  if (canal) {
    canal.postMessage({ tipo, detalle });
  }
}

/**
 * Suscribe a notificaciones locales (misma pestaña y otras pestañas).
 *
 * @param {string} tipo
 * @param {(detalle: object) => void} handler
 * @returns {() => void}
 */
export function suscribirCambioLocal(tipo, handler) {
  const onDomEvent = (ev) => handler(ev.detail || {});
  const onStorage = () => handler({ origen: 'storage' });
  const canal = obtenerCanalBroadcast();
  const onBroadcast = (ev) => {
    if (ev?.data?.tipo === tipo) {
      handler(ev.data.detalle || {});
    }
  };

  if (typeof globalThis.addEventListener === 'function') {
    globalThis.addEventListener(tipo, onDomEvent);
    globalThis.addEventListener('storage', onStorage);
  }
  if (canal) {
    canal.addEventListener('message', onBroadcast);
  }

  return () => {
    if (typeof globalThis.removeEventListener === 'function') {
      globalThis.removeEventListener(tipo, onDomEvent);
      globalThis.removeEventListener('storage', onStorage);
    }
    if (canal) {
      canal.removeEventListener('message', onBroadcast);
    }
  };
}

function esConfigPlaceholder(config) {
  if (!config || typeof config !== 'object') {
    return true;
  }
  const apiKey = String(config.apiKey || '').trim();
  const projectId = String(config.projectId || '').trim();
  return (
    !apiKey ||
    !projectId ||
    apiKey.includes('REEMPLAZAR') ||
    projectId === 'tu-proyecto-id'
  );
}

/**
 * Inicializa y retorna el contexto de datos (`firebase` o `local`).
 *
 * @returns {Promise<{
 *   modo: 'firebase' | 'local',
 *   db: object | null,
 *   firestore: object | null,
 *   offlineHabilitado: boolean,
 *   motivoLocal: string | null
 * }>}
 */
export async function obtenerContextoDatos() {
  if (contextoPromesa) {
    return contextoPromesa;
  }

  contextoPromesa = (async () => {
    try {
      const moduloConfig = await import('../../firebase-config.js');
      const claveSoporte = String(
        moduloConfig.soporteConfig?.claveAcceso || soporteConfigEjemplo.claveAcceso
      );

      if (esConfigPlaceholder(moduloConfig.firebaseConfig)) {
        return {
          modo: 'local',
          db: null,
          firestore: null,
          offlineHabilitado: true,
          claveSoporte,
          usaClaveEjemplo: claveSoporte === soporteConfigEjemplo.claveAcceso,
          motivoLocal: 'firebase-config.js contiene valores de ejemplo. Reemplázalos con tus credenciales reales para sincronizar con Firestore.'
        };
      }

      const [{ db, offlineHabilitado }, firestore] = await Promise.all([
        Promise.resolve(moduloConfig.inicializarFirebase(moduloConfig.firebaseConfig)),
        import(FIRESTORE_CDN_URL)
      ]);

      return {
        modo: 'firebase',
        db,
        firestore,
        offlineHabilitado,
        claveSoporte,
        usaClaveEjemplo: claveSoporte === soporteConfigEjemplo.claveAcceso,
        motivoLocal: null
      };
    } catch (error) {
      return {
        modo: 'local',
        db: null,
        firestore: null,
        offlineHabilitado: true,
        claveSoporte: soporteConfigEjemplo.claveAcceso,
        usaClaveEjemplo: true,
        motivoLocal: 'No se encontró firebase-config.js (copia firebase-config.example.js a firebase-config.js para conectar Cloud Firestore).'
      };
    }
  })();

  return contextoPromesa;
}

/**
 * Ejecuta una escritura Firestore sin bloquear indefinidamente la UI cuando el dispositivo está offline.
 * Si la escritura es rechazada por reglas de seguridad o validación, propaga el error.
 *
 * @param {Promise<void>} promesaEscritura
 * @param {number} [timeoutMs=1200]
 * @returns {Promise<{ sincronizadoServidor: boolean, enColaOffline: boolean }>}
 */
export async function resolverEscrituraConSoporteOffline(promesaEscritura, timeoutMs = 1200) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    promesaEscritura.catch((err) => {
      console.error('[Firestore Offline] Error al sincronizar escritura pendiente:', err);
    });
    return { sincronizadoServidor: false, enColaOffline: true };
  }

  let timerId = null;
  const resultado = await Promise.race([
    promesaEscritura.then(() => ({ sincronizadoServidor: true, enColaOffline: false })),
    new Promise((resolve) => {
      timerId = setTimeout(() => {
        resolve({ sincronizadoServidor: false, enColaOffline: true });
      }, timeoutMs);
    })
  ]);

  if (timerId !== null) {
    clearTimeout(timerId);
  }

  if (resultado.enColaOffline) {
    promesaEscritura.catch((err) => {
      console.error('[Firestore] Error diferido en escritura en cola:', err);
    });
  }

  return resultado;
}
