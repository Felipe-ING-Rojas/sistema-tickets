/**
 * Plantilla de configuración de Firebase + Cloud Firestore con caché offline habilitada.
 *
 * INSTRUCCIONES:
 * 1. Copia este archivo como `firebase-config.js` en la raíz del proyecto
 *    (nunca subas credenciales reales al repositorio; `firebase-config.js` está en .gitignore).
 * 2. Reemplaza los valores de `firebaseConfig` con los de tu proyecto en Firebase Console.
 * 3. Si usas un entorno con bundler (Vite), puedes usar imports bare `'firebase/app'`
 *    y `'firebase/firestore'`; sin bundler, usa las URLs ESM oficiales de gstatic.
 */

import { initializeApp, getApps, getApp } from 'https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js';
import {
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  getFirestore
} from 'https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js';

/**
 * Configuración del proyecto Firebase (valores de ejemplo).
 * @type {import('firebase/app').FirebaseOptions}
 */
export const firebaseConfig = {
  apiKey: 'REEMPLAZAR_CON_TU_API_KEY',
  authDomain: 'tu-proyecto.firebaseapp.com',
  projectId: 'tu-proyecto-id',
  storageBucket: 'tu-proyecto.firebasestorage.app',
  messagingSenderId: '000000000000',
  appId: '1:000000000000:web:0000000000000000000000',
  measurementId: 'G-XXXXXXXXXX'
};

/**
 * Nombres de colecciones oficiales en Cloud Firestore.
 */
export const COLECCIONES = Object.freeze({
  USUARIOS: 'usuarios',
  TICKETS: 'tickets',
  CONFIGURACION: 'configuracion',
  EQUIPOS: 'equipos',
  CLIENTES: 'clientes',
  ORDENES_TRABAJO: 'ordenes_trabajo',
  COTIZACIONES: 'cotizaciones'
});

/**
 * Configuración de acceso básico para el Panel de Soporte.
 * En tu archivo local `firebase-config.js`, cambia `claveAcceso` por la clave real de tu equipo.
 */
export const soporteConfig = {
  claveAcceso: 'SOPORTE-2026'
};

let instanciaCache = null;

/**
 * Inicializa Firebase App y Cloud Firestore con persistencia offline en IndexedDB
 * (soporte multipestaña mediante `persistentLocalCache` + `persistentMultipleTabManager`).
 *
 * Permite crear y consultar tickets sin conexión; las escrituras quedan en cola local
 * y se sincronizan automáticamente con Firestore cuando vuelve la conectividad.
 *
 * @param {object} [configPersonalizada]
 * @returns {{ app: object, db: object, offlineHabilitado: boolean }}
 */
export function inicializarFirebase(configPersonalizada = firebaseConfig) {
  if (instanciaCache) {
    return instanciaCache;
  }

  const yaExisteApp = getApps().length > 0;
  const app = yaExisteApp ? getApp() : initializeApp(configPersonalizada);

  let db;
  let offlineHabilitado = false;

  try {
    db = initializeFirestore(app, {
      localCache: persistentLocalCache({
        tabManager: persistentMultipleTabManager()
      })
    });
    offlineHabilitado = true;
  } catch (error) {
    // Si Firestore ya fue inicializado previamente (por ejemplo en HMR o recarga parcial)
    // o el navegador bloquea IndexedDB (modo incógnito estricto), recuperamos la instancia estándar.
    console.warn('[Firebase] No se pudo inicializar persistentLocalCache; usando getFirestore():', error?.message || error);
    db = getFirestore(app);
  }

  instanciaCache = { app, db, offlineHabilitado };
  return instanciaCache;
}
