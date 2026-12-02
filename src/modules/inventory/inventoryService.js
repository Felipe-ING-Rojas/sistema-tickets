/**
 * Servicio de Inventario de Activos (`equipos`):
 * - Alta y edición de equipos con código correlativo `EQ-0001`.
 * - Listeners en tiempo real (Firestore `onSnapshot` o `localStorage` + `BroadcastChannel`).
 * - Asignación / reasignación a usuarios `USR-XXXXXX` y devolución a bodega.
 * - Registro automático de tickets e intervenciones técnicas en la Hoja de Vida (`historial`).
 */

import {
  COLECCIONES,
  notificarCambioLocal,
  obtenerContextoDatos,
  resolverEscrituraConSoporteOffline,
  suscribirCambioLocal
} from '../../core/firebaseClient.js';
import { esCodigoUsuarioValido, normalizarFechaOpcional } from '../tickets/ticketRules.js';
import {
  ESTADOS_EQUIPO,
  aplicarAsignacionEquipo,
  aplicarCambioEstadoEquipo,
  aplicarDevolucionEquipo,
  construirDocumentoEquipo,
  construirEventoTicketEnEquipo,
  generarCodigoEquipo,
  validarDatosEquipo
} from './inventoryRules.js';

const CLAVE_EQUIPOS_LOCAL_DB = 'sistema_tickets_local_equipos_v1';
const EVENTO_EQUIPOS_LOCALES = 'sistema_tickets_equipos_locales_actualizados';

function leerEquiposLocales() {
  try {
    const crudo = globalThis.localStorage.getItem(CLAVE_EQUIPOS_LOCAL_DB);
    const lista = crudo ? JSON.parse(crudo) : [];
    return Array.isArray(lista) ? lista : [];
  } catch {
    return [];
  }
}

function guardarEquiposLocales(equipos) {
  globalThis.localStorage.setItem(CLAVE_EQUIPOS_LOCAL_DB, JSON.stringify(equipos));
  notificarCambioLocal(EVENTO_EQUIPOS_LOCALES, { total: equipos.length });
}

function ordenarEquipos(lista) {
  return [...lista].sort((a, b) => {
    const codA = String(a?.codigo || '');
    const codB = String(b?.codigo || '');
    return codB.localeCompare(codA, 'es');
  });
}

function serializarCambiosLocal(cambios, TimestampClass) {
  const salida = {};
  for (const [k, v] of Object.entries(cambios)) {
    if (v instanceof Date) {
      salida[k] = v.toISOString();
    } else if (v && typeof v === 'object' && !Array.isArray(v)) {
      salida[k] = serializarCambiosLocal(v, TimestampClass);
    } else if (TimestampClass && v instanceof TimestampClass) {
      salida[k] = v.toDate().toISOString();
    } else {
      salida[k] = v;
    }
  }
  return salida;
}

async function suscribirEquipos({ filtroUserId = null }, onData, onError) {
  const contexto = await obtenerContextoDatos();

  if (contexto.modo === 'firebase') {
    const { collection, query, where, onSnapshot } = contexto.firestore;
    const consulta = filtroUserId
      ? query(
          collection(contexto.db, COLECCIONES.EQUIPOS),
          where('asignadoA.codigoUsuario', '==', filtroUserId)
        )
      : collection(contexto.db, COLECCIONES.EQUIPOS);

    return onSnapshot(
      consulta,
      { includeMetadataChanges: true },
      (snapshot) => {
        const equipos = snapshot.docs.map((docSnap) => {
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
          equipos: ordenarEquipos(equipos),
          metadata: {
            fromCache: snapshot.metadata.fromCache,
            hasPendingWrites: snapshot.metadata.hasPendingWrites
          },
          modo: 'firebase'
        });
      },
      (err) => {
        if (typeof onError === 'function') {
          onError(err);
        }
      }
    );
  }

  const emitirLocal = () => {
    const lista = leerEquiposLocales()
      .filter((eq) => (!filtroUserId ? true : eq?.asignadoA?.codigoUsuario === filtroUserId))
      .map((eq) => ({
        ...eq,
        _meta: { fromCache: true, hasPendingWrites: false }
      }));

    onData({
      equipos: ordenarEquipos(lista),
      metadata: { fromCache: true, hasPendingWrites: false },
      modo: 'local'
    });
  };

  emitirLocal();
  return suscribirCambioLocal(EVENTO_EQUIPOS_LOCALES, emitirLocal);
}

export async function escucharTodosLosEquipos(onData, onError) {
  return suscribirEquipos({ filtroUserId: null }, onData, onError);
}

export async function escucharEquiposUsuario(userId, onData, onError) {
  if (!esCodigoUsuarioValido(userId)) {
    throw new Error(`Código de usuario inválido para consultar equipos: ${userId}`);
  }
  return suscribirEquipos({ filtroUserId: userId }, onData, onError);
}

/**
 * Registra un nuevo equipo en inventario con código correlativo `EQ-XXXX`.
 */
export async function registrarEquipo(datos, equiposExistentes = []) {
  const ahora = new Date();
  const contexto = await obtenerContextoDatos();
  const codigo = datos.codigo ? String(datos.codigo).trim().toUpperCase() : generarCodigoEquipo(equiposExistentes);

  if (contexto.modo === 'firebase') {
    const { doc, setDoc, Timestamp } = contexto.firestore;
    const payload = construirDocumentoEquipo(
      { ...datos, id: codigo, codigo },
      ahora,
      (d) => Timestamp.fromDate(d)
    );
    const refEquipo = doc(contexto.db, COLECCIONES.EQUIPOS, payload.id);
    const estadoEscritura = await resolverEscrituraConSoporteOffline(setDoc(refEquipo, payload));
    return {
      equipo: payload,
      modo: 'firebase',
      enColaOffline: estadoEscritura.enColaOffline
    };
  }

  const actuales = leerEquiposLocales();
  const codigoLocal = datos.codigo ? codigo : generarCodigoEquipo(actuales.length ? actuales : equiposExistentes);
  const payloadLocal = construirDocumentoEquipo(
    { ...datos, id: codigoLocal, codigo: codigoLocal },
    ahora,
    (d) => d.toISOString()
  );
  actuales.unshift(payloadLocal);
  guardarEquiposLocales(actuales);
  return {
    equipo: payloadLocal,
    modo: 'local',
    enColaOffline: false
  };
}

async function aplicarActualizacionEquipo(equipoId, cambios) {
  const contexto = await obtenerContextoDatos();

  if (contexto.modo === 'firebase') {
    const { doc, updateDoc, Timestamp } = contexto.firestore;
    const refEquipo = doc(contexto.db, COLECCIONES.EQUIPOS, equipoId);
    const estadoEscritura = await resolverEscrituraConSoporteOffline(updateDoc(refEquipo, cambios));
    return { modo: 'firebase', enColaOffline: estadoEscritura.enColaOffline };
  }

  const actuales = leerEquiposLocales();
  const idx = actuales.findIndex((e) => e?.id === equipoId || e?.codigo === equipoId);
  if (idx === -1) {
    throw new Error(`No se encontró el equipo ${equipoId} en almacenamiento local.`);
  }
  const cambiosLocal = serializarCambiosLocal(cambios, null);
  actuales[idx] = {
    ...actuales[idx],
    ...cambiosLocal
  };
  guardarEquiposLocales(actuales);
  return { modo: 'local', enColaOffline: false };
}

/**
 * Edita especificaciones técnicas y opcionalmente cambia estado de un equipo existente.
 */
export async function editarEquipo({ equipo, categoria, marca, modelo, numeroSerie, estado, notas, observacion = '' }) {
  if (!equipo?.id && !equipo?.codigo) {
    throw new Error('Equipo inválido.');
  }
  const val = validarDatosEquipo({ categoria, marca, modelo, numeroSerie, estado, notas });
  if (!val.valido) {
    throw new Error(val.errores.join(' '));
  }

  const ahora = new Date();
  const contexto = await obtenerContextoDatos();
  const convertir = contexto.modo === 'firebase'
    ? (d) => contexto.firestore.Timestamp.fromDate(d)
    : (d) => d.toISOString();

  const cambios = {
    categoria: val.datosLimpios.categoria,
    marca: val.datosLimpios.marca,
    modelo: val.datosLimpios.modelo,
    numeroSerie: val.datosLimpios.numeroSerie,
    notas: val.datosLimpios.notas,
    actualizadoEn: convertir(ahora)
  };

  if (val.datosLimpios.estado !== equipo.estado) {
    const cambioEstado = aplicarCambioEstadoEquipo(
      equipo,
      { nuevoEstado: val.datosLimpios.estado, observacion },
      ahora,
      convertir
    );
    cambios.estado = cambioEstado.estado;
    cambios.asignadoA = cambioEstado.asignadoA;
    cambios.historial = cambioEstado.historial;
  } else {
    const historialActual = Array.isArray(equipo.historial) ? [...equipo.historial] : [];
    historialActual.push({
      fecha: ahora.toISOString(),
      tipo: 'edicion',
      detalle: `Ficha técnica actualizada (${val.datosLimpios.categoria} ${val.datosLimpios.marca} ${val.datosLimpios.modelo}).`,
      usuarioCodigo: equipo.asignadoA?.codigoUsuario || null,
      usuarioNombre: 'Soporte / Admin',
      ticketId: null
    });
    cambios.historial = historialActual;
  }

  return aplicarActualizacionEquipo(equipo.id || equipo.codigo, cambios);
}

/**
 * Asigna o reasigna un equipo a un usuario registrado (`USR-XXXXXX`).
 */
export async function asignarEquipo({ equipo, usuario, observacion = '' }) {
  const ahora = new Date();
  const contexto = await obtenerContextoDatos();
  const convertir = contexto.modo === 'firebase'
    ? (d) => contexto.firestore.Timestamp.fromDate(d)
    : (d) => d.toISOString();

  const cambios = aplicarAsignacionEquipo(equipo, { usuario, observacion }, ahora, convertir);
  return aplicarActualizacionEquipo(equipo.id || equipo.codigo, cambios);
}

/**
 * Devuelve un equipo a bodega (`Disponible`, `En Reparación` o `De Baja`).
 */
export async function devolverEquipoABodega({ equipo, observacion = '', nuevoEstado = ESTADOS_EQUIPO.DISPONIBLE }) {
  const ahora = new Date();
  const contexto = await obtenerContextoDatos();
  const convertir = contexto.modo === 'firebase'
    ? (d) => contexto.firestore.Timestamp.fromDate(d)
    : (d) => d.toISOString();

  const cambios = aplicarDevolucionEquipo(equipo, { observacion, nuevoEstado }, ahora, convertir);
  return aplicarActualizacionEquipo(equipo.id || equipo.codigo, cambios);
}

/**
 * Registra un evento de ticket (creación, cambio de etapa o resolución) en el `historial` del equipo.
 */
export async function registrarEventoTicketEnEquipo(
  { equipoId, ticketId, tipo = 'ticket', detalle, usuarioCodigo = null, usuarioNombre = null },
  ahora = new Date()
) {
  if (!equipoId || !ticketId) {
    return { omitido: true };
  }

  const evento = construirEventoTicketEnEquipo(
    { ticketId, tipo, detalle, usuarioCodigo, usuarioNombre },
    ahora
  );
  const contexto = await obtenerContextoDatos();

  if (contexto.modo === 'firebase') {
    const { doc, getDoc, updateDoc, arrayUnion, Timestamp } = contexto.firestore;
    const refEquipo = doc(contexto.db, COLECCIONES.EQUIPOS, equipoId);
    try {
      const snap = await getDoc(refEquipo);
      if (!snap.exists()) {
        return { omitido: true };
      }
      await resolverEscrituraConSoporteOffline(
        updateDoc(refEquipo, {
          historial: arrayUnion(evento),
          actualizadoEn: Timestamp.fromDate(ahora)
        })
      );
      return { registrado: true, modo: 'firebase' };
    } catch (err) {
      console.warn('[Inventario] No se pudo registrar evento en equipo:', err?.message || err);
      return { registrado: false, error: err };
    }
  }

  const actuales = leerEquiposLocales();
  const idx = actuales.findIndex((e) => e?.id === equipoId || e?.codigo === equipoId);
  if (idx === -1) {
    return { omitido: true };
  }

  const historialActual = Array.isArray(actuales[idx].historial) ? [...actuales[idx].historial] : [];
  historialActual.push(evento);
  actuales[idx] = {
    ...actuales[idx],
    historial: historialActual,
    actualizadoEn: normalizarFechaOpcional(ahora)?.toISOString() || ahora.toISOString()
  };
  guardarEquiposLocales(actuales);
  return { registrado: true, modo: 'local' };
}

/**
 * Registra una observación de mantenimiento preventivo en la Hoja de Vida del equipo.
 */
export async function registrarMantenimientoPreventivo({ equipo, observacion }) {
  const idEq = equipo?.id || equipo?.codigo;
  const obs = typeof observacion === 'string' ? observacion.trim() : '';
  if (!idEq) {
    throw new Error('Equipo inválido.');
  }
  if (!obs) {
    throw new Error('Ingresa el detalle del mantenimiento preventivo.');
  }

  const ahora = new Date();
  const contexto = await obtenerContextoDatos();
  const convertir = contexto.modo === 'firebase'
    ? (d) => contexto.firestore.Timestamp.fromDate(d)
    : (d) => d.toISOString();

  const historialActual = Array.isArray(equipo.historial) ? [...equipo.historial] : [];
  historialActual.push({
    fecha: ahora.toISOString(),
    tipo: 'mantenimiento',
    detalle: `[Mantenimiento Preventivo] ${obs}`,
    usuarioCodigo: equipo.asignadoA?.codigoUsuario || null,
    usuarioNombre: 'Soporte / Técnico',
    ticketId: null
  });

  return aplicarActualizacionEquipo(idEq, {
    historial: historialActual,
    actualizadoEn: convertir(ahora)
  });
}
