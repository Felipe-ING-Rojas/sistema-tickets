/**
 * Servicio ERP Comercial y Operativo:
 * - Órdenes de Trabajo (`ordenes_trabajo`, código `OT-0001`).
 * - Cotizaciones (`cotizaciones`, código `COT-0001`).
 * - Configuración de Empresa Emisora (`configuracion/empresa`).
 * Compatible con Cloud Firestore en tiempo real y modo local (`localStorage` + `BroadcastChannel`).
 */

import {
  COLECCIONES,
  notificarCambioLocal,
  obtenerContextoDatos,
  resolverEscrituraConSoporteOffline,
  suscribirCambioLocal
} from '../../core/firebaseClient.js';
import {
  EMPRESA_EMISORA_DEFECTO,
  ESTADOS_COTIZACION_VALIDOS,
  construirDocumentoCotizacion,
  construirDocumentoOt,
  generarCodigoCotizacion,
  generarCodigoOt,
  validarDatosCotizacion,
  validarDatosOt
} from './erpRules.js';

const CLAVE_OT_LOCAL_DB = 'sistema_tickets_local_ot_v1';
const EVENTO_OT_LOCALES = 'sistema_tickets_ot_locales_actualizadas';

const CLAVE_COT_LOCAL_DB = 'sistema_tickets_local_cotizaciones_v1';
const EVENTO_COT_LOCALES = 'sistema_tickets_cotizaciones_locales_actualizadas';

const CLAVE_EMPRESA_LOCAL_DB = 'sistema_tickets_local_empresa_v1';
const EVENTO_EMPRESA_LOCAL = 'sistema_tickets_empresa_local_actualizada';

function leerListaLocal(clave) {
  try {
    const crudo = globalThis.localStorage.getItem(clave);
    const lista = crudo ? JSON.parse(crudo) : [];
    return Array.isArray(lista) ? lista : [];
  } catch {
    return [];
  }
}

function guardarListaLocal(clave, evento, lista) {
  globalThis.localStorage.setItem(clave, JSON.stringify(lista));
  notificarCambioLocal(evento, { total: lista.length });
}

function ordenarPorCodigoDesc(lista) {
  return [...lista].sort((a, b) => String(b?.codigo || '').localeCompare(String(a?.codigo || ''), 'es'));
}

function serializarCambiosLocal(cambios) {
  const salida = {};
  for (const [k, v] of Object.entries(cambios)) {
    if (v instanceof Date) {
      salida[k] = v.toISOString();
    } else if (v && typeof v === 'object' && !Array.isArray(v)) {
      salida[k] = serializarCambiosLocal(v);
    } else {
      salida[k] = v;
    }
  }
  return salida;
}

async function suscribirColeccion({ nombreColeccion, claveLocal, eventoLocal, campoLista }, onData, onError) {
  const contexto = await obtenerContextoDatos();

  if (contexto.modo === 'firebase') {
    const { collection, onSnapshot } = contexto.firestore;
    const consulta = collection(contexto.db, nombreColeccion);

    return onSnapshot(
      consulta,
      { includeMetadataChanges: true },
      (snapshot) => {
        const docs = snapshot.docs.map((docSnap) => {
          const data = docSnap.data({ serverTimestamps: 'estimate' });
          return {
            ...data,
            id: data.id || docSnap.id,
            codigo: data.codigo || docSnap.id,
            _meta: {
              fromCache: docSnap.metadata.fromCache,
              hasPendingWrites: docSnap.metadata.hasPendingWrites
            }
          };
        });

        onData({
          [campoLista]: ordenarPorCodigoDesc(docs),
          metadata: {
            fromCache: snapshot.metadata.fromCache,
            hasPendingWrites: snapshot.metadata.hasPendingWrites
          },
          modo: 'firebase'
        });
      },
      (err) => {
        if (typeof onError === 'function') onError(err);
      }
    );
  }

  const emitirLocal = () => {
    const lista = leerListaLocal(claveLocal).map((item) => ({
      ...item,
      _meta: { fromCache: true, hasPendingWrites: false }
    }));
    onData({
      [campoLista]: ordenarPorCodigoDesc(lista),
      metadata: { fromCache: true, hasPendingWrites: false },
      modo: 'local'
    });
  };

  emitirLocal();
  return suscribirCambioLocal(eventoLocal, emitirLocal);
}

// =========================
// ÓRDENES DE TRABAJO (OT)
// =========================

export async function escucharTodasLasOrdenesTrabajo(onData, onError) {
  return suscribirColeccion(
    {
      nombreColeccion: COLECCIONES.ORDENES_TRABAJO,
      claveLocal: CLAVE_OT_LOCAL_DB,
      eventoLocal: EVENTO_OT_LOCALES,
      campoLista: 'ordenes'
    },
    onData,
    onError
  );
}

export async function registrarOrdenTrabajo(datos, ordenesExistentes = []) {
  const ahora = new Date();
  const contexto = await obtenerContextoDatos();
  const codigo = datos.codigo ? String(datos.codigo).trim().toUpperCase() : generarCodigoOt(ordenesExistentes);

  if (contexto.modo === 'firebase') {
    const { doc, setDoc, Timestamp } = contexto.firestore;
    const payload = construirDocumentoOt({ ...datos, id: codigo, codigo }, ahora, (d) => Timestamp.fromDate(d));
    const refOt = doc(contexto.db, COLECCIONES.ORDENES_TRABAJO, payload.id);
    const res = await resolverEscrituraConSoporteOffline(setDoc(refOt, payload));
    return { orden: payload, modo: 'firebase', enColaOffline: res.enColaOffline };
  }

  const actuales = leerListaLocal(CLAVE_OT_LOCAL_DB);
  const codigoLocal = datos.codigo ? codigo : generarCodigoOt(actuales.length ? actuales : ordenesExistentes);
  const payloadLocal = construirDocumentoOt({ ...datos, id: codigoLocal, codigo: codigoLocal }, ahora, (d) => d.toISOString());
  actuales.unshift(payloadLocal);
  guardarListaLocal(CLAVE_OT_LOCAL_DB, EVENTO_OT_LOCALES, actuales);
  return { orden: payloadLocal, modo: 'local', enColaOffline: false };
}

export async function editarOrdenTrabajo({ orden, ...datos }) {
  const idOt = orden?.id || orden?.codigo;
  if (!idOt) throw new Error('Orden de Trabajo inválida.');

  const val = validarDatosOt(datos);
  if (!val.valido) {
    throw new Error(val.errores.join(' '));
  }

  const ahora = new Date();
  const contexto = await obtenerContextoDatos();
  const convertir = contexto.modo === 'firebase'
    ? (d) => contexto.firestore.Timestamp.fromDate(d)
    : (d) => d.toISOString();

  const cambios = {
    ...val.datosLimpios,
    actualizadoEn: convertir(ahora)
  };

  if (contexto.modo === 'firebase') {
    const { doc, updateDoc } = contexto.firestore;
    const refOt = doc(contexto.db, COLECCIONES.ORDENES_TRABAJO, idOt);
    const res = await resolverEscrituraConSoporteOffline(updateDoc(refOt, cambios));
    return { modo: 'firebase', enColaOffline: res.enColaOffline };
  }

  const actuales = leerListaLocal(CLAVE_OT_LOCAL_DB);
  const idx = actuales.findIndex((o) => o?.id === idOt || o?.codigo === idOt);
  if (idx === -1) throw new Error(`No se encontró la OT ${idOt} en almacenamiento local.`);
  actuales[idx] = { ...actuales[idx], ...serializarCambiosLocal(cambios) };
  guardarListaLocal(CLAVE_OT_LOCAL_DB, EVENTO_OT_LOCALES, actuales);
  return { modo: 'local', enColaOffline: false };
}

// =========================
// COTIZACIONES COMERCIALES
// =========================

export async function escucharTodasLasCotizaciones(onData, onError) {
  return suscribirColeccion(
    {
      nombreColeccion: COLECCIONES.COTIZACIONES,
      claveLocal: CLAVE_COT_LOCAL_DB,
      eventoLocal: EVENTO_COT_LOCALES,
      campoLista: 'cotizaciones'
    },
    onData,
    onError
  );
}

export async function registrarCotizacion(datos, cotizacionesExistentes = []) {
  const ahora = new Date();
  const contexto = await obtenerContextoDatos();
  const codigo = datos.codigo ? String(datos.codigo).trim().toUpperCase() : generarCodigoCotizacion(cotizacionesExistentes);

  if (contexto.modo === 'firebase') {
    const { doc, setDoc, Timestamp } = contexto.firestore;
    const payload = construirDocumentoCotizacion({ ...datos, id: codigo, codigo }, ahora, (d) => Timestamp.fromDate(d));
    const refCot = doc(contexto.db, COLECCIONES.COTIZACIONES, payload.id);
    const res = await resolverEscrituraConSoporteOffline(setDoc(refCot, payload));
    return { cotizacion: payload, modo: 'firebase', enColaOffline: res.enColaOffline };
  }

  const actuales = leerListaLocal(CLAVE_COT_LOCAL_DB);
  const codigoLocal = datos.codigo ? codigo : generarCodigoCotizacion(actuales.length ? actuales : cotizacionesExistentes);
  const payloadLocal = construirDocumentoCotizacion({ ...datos, id: codigoLocal, codigo: codigoLocal }, ahora, (d) => d.toISOString());
  actuales.unshift(payloadLocal);
  guardarListaLocal(CLAVE_COT_LOCAL_DB, EVENTO_COT_LOCALES, actuales);
  return { cotizacion: payloadLocal, modo: 'local', enColaOffline: false };
}

export async function editarCotizacion({ cotizacion, ...datos }) {
  const idCot = cotizacion?.id || cotizacion?.codigo;
  if (!idCot) throw new Error('Cotización inválida.');

  const val = validarDatosCotizacion(datos);
  if (!val.valido) {
    throw new Error(val.errores.join(' '));
  }

  const ahora = new Date();
  const contexto = await obtenerContextoDatos();
  const convertir = contexto.modo === 'firebase'
    ? (d) => contexto.firestore.Timestamp.fromDate(d)
    : (d) => d.toISOString();

  const cambios = {
    ...val.datosLimpios,
    actualizadoEn: convertir(ahora)
  };

  if (contexto.modo === 'firebase') {
    const { doc, updateDoc } = contexto.firestore;
    const refCot = doc(contexto.db, COLECCIONES.COTIZACIONES, idCot);
    const res = await resolverEscrituraConSoporteOffline(updateDoc(refCot, cambios));
    return { modo: 'firebase', enColaOffline: res.enColaOffline };
  }

  const actuales = leerListaLocal(CLAVE_COT_LOCAL_DB);
  const idx = actuales.findIndex((c) => c?.id === idCot || c?.codigo === idCot);
  if (idx === -1) throw new Error(`No se encontró la cotización ${idCot} en almacenamiento local.`);
  actuales[idx] = { ...actuales[idx], ...serializarCambiosLocal(cambios) };
  guardarListaLocal(CLAVE_COT_LOCAL_DB, EVENTO_COT_LOCALES, actuales);
  return { modo: 'local', enColaOffline: false };
}

export async function cambiarEstadoCotizacion({ cotizacion, nuevoEstado }) {
  const idCot = cotizacion?.id || cotizacion?.codigo;
  const estadoLimpio = String(nuevoEstado || '').trim();
  if (!idCot || !ESTADOS_COTIZACION_VALIDOS.includes(estadoLimpio)) {
    throw new Error(`Estado de cotización inválido: ${nuevoEstado}`);
  }

  const ahora = new Date();
  const contexto = await obtenerContextoDatos();
  const convertir = contexto.modo === 'firebase'
    ? (d) => contexto.firestore.Timestamp.fromDate(d)
    : (d) => d.toISOString();

  const cambios = {
    estado: estadoLimpio,
    actualizadoEn: convertir(ahora)
  };

  if (contexto.modo === 'firebase') {
    const { doc, updateDoc } = contexto.firestore;
    const refCot = doc(contexto.db, COLECCIONES.COTIZACIONES, idCot);
    const res = await resolverEscrituraConSoporteOffline(updateDoc(refCot, cambios));
    return { modo: 'firebase', enColaOffline: res.enColaOffline };
  }

  const actuales = leerListaLocal(CLAVE_COT_LOCAL_DB);
  const idx = actuales.findIndex((c) => c?.id === idCot || c?.codigo === idCot);
  if (idx === -1) throw new Error(`No se encontró la cotización ${idCot} en almacenamiento local.`);
  actuales[idx] = { ...actuales[idx], ...serializarCambiosLocal(cambios) };
  guardarListaLocal(CLAVE_COT_LOCAL_DB, EVENTO_COT_LOCALES, actuales);
  return { modo: 'local', enColaOffline: false };
}

// =========================
// EMPRESA EMISORA (CONFIG)
// =========================

function normalizarDatosEmpresa(datos = {}) {
  return {
    nombre: String(datos.nombre || EMPRESA_EMISORA_DEFECTO.nombre).trim(),
    rut: String(datos.rut || '').trim(),
    giro: String(datos.giro || '').trim(),
    direccion: String(datos.direccion || '').trim(),
    telefono: String(datos.telefono || '').trim(),
    email: String(datos.email || '').trim(),
    datosBancarios: String(datos.datosBancarios || '').trim(),
    piePagina: String(datos.piePagina || '').trim()
  };
}

export async function escucharConfigEmpresa(onData, onError) {
  const contexto = await obtenerContextoDatos();

  if (contexto.modo === 'firebase') {
    const { doc, onSnapshot } = contexto.firestore;
    const refEmpresa = doc(contexto.db, COLECCIONES.CONFIGURACION, 'empresa');
    return onSnapshot(
      refEmpresa,
      { includeMetadataChanges: true },
      (snap) => {
        const empresa = snap.exists()
          ? normalizarDatosEmpresa(snap.data())
          : { ...EMPRESA_EMISORA_DEFECTO };
        onData({ empresa, modo: 'firebase' });
      },
      (err) => {
        if (typeof onError === 'function') onError(err);
      }
    );
  }

  const emitirLocal = () => {
    let guardado = null;
    try {
      const crudo = globalThis.localStorage.getItem(CLAVE_EMPRESA_LOCAL_DB);
      guardado = crudo ? JSON.parse(crudo) : null;
    } catch {
      guardado = null;
    }
    const empresa = guardado ? normalizarDatosEmpresa(guardado) : { ...EMPRESA_EMISORA_DEFECTO };
    onData({ empresa, modo: 'local' });
  };

  emitirLocal();
  return suscribirCambioLocal(EVENTO_EMPRESA_LOCAL, emitirLocal);
}

export async function guardarConfigEmpresa(datos = {}) {
  const limpios = normalizarDatosEmpresa(datos);
  if (!limpios.nombre) {
    throw new Error('El nombre o razón social de la empresa emisora es obligatorio.');
  }

  const ahora = new Date();
  const contexto = await obtenerContextoDatos();

  if (contexto.modo === 'firebase') {
    const { doc, setDoc, Timestamp } = contexto.firestore;
    const payload = {
      ...limpios,
      actualizadoEn: Timestamp.fromDate(ahora)
    };
    const refEmpresa = doc(contexto.db, COLECCIONES.CONFIGURACION, 'empresa');
    const res = await resolverEscrituraConSoporteOffline(setDoc(refEmpresa, payload));
    return { empresa: limpios, modo: 'firebase', enColaOffline: res.enColaOffline };
  }

  const payloadLocal = {
    ...limpios,
    actualizadoEn: ahora.toISOString()
  };
  globalThis.localStorage.setItem(CLAVE_EMPRESA_LOCAL_DB, JSON.stringify(payloadLocal));
  notificarCambioLocal(EVENTO_EMPRESA_LOCAL, { nombre: limpios.nombre });
  return { empresa: limpios, modo: 'local', enColaOffline: false };
}
