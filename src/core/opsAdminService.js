/**
 * Servicios de Fase 4:
 * - Equipo Técnico / Operadores (`configuracion/equipo`) en Firestore y localStorage
 * - Restauración de Backup JSON completo con validación e hidratación de Timestamps
 */

import {
  COLECCIONES,
  notificarCambioLocal,
  obtenerContextoDatos,
  resolverEscrituraConSoporteOffline,
  suscribirCambioLocal
} from './firebaseClient.js';
import {
  EQUIPO_TECNICO_DEFECTO,
  normalizarListaTecnicos,
  validarEstructuraBackupJson
} from './opsAdminRules.js';

const CLAVE_EQUIPO_TECNICO_LOCAL = 'sistema_tickets_local_equipo_tecnico_v1';
const EVENTO_EQUIPO_TECNICO_LOCAL = 'sistema_tickets_equipo_tecnico_actualizado';

const CLAVES_LOCALES = Object.freeze({
  tickets: { key: 'sistema_tickets_local_tickets_v1', event: 'sistema_tickets_locales_actualizados' },
  usuarios: { key: 'sistema_tickets_local_usuarios_v1', event: 'sistema_tickets_usuarios_locales_actualizados' },
  clientes: { key: 'sistema_tickets_local_clientes_v1', event: 'sistema_tickets_clientes_locales_actualizados' },
  equipos: { key: 'sistema_tickets_local_equipos_v1', event: 'sistema_tickets_equipos_locales_actualizados' },
  ordenes_trabajo: { key: 'sistema_tickets_local_ot_v1', event: 'sistema_tickets_ot_locales_actualizadas' },
  cotizaciones: { key: 'sistema_tickets_local_cotizaciones_v1', event: 'sistema_tickets_cotizaciones_locales_actualizadas' },
  empresa: { key: 'sistema_tickets_local_empresa_v1', event: 'sistema_tickets_empresa_local_actualizada' }
});

export async function escucharConfigEquipoTecnico(onData, onError) {
  const contexto = await obtenerContextoDatos();

  if (contexto.modo === 'firebase') {
    const { doc, onSnapshot } = contexto.firestore;
    const refEquipo = doc(contexto.db, COLECCIONES.CONFIGURACION, 'equipo');
    return onSnapshot(
      refEquipo,
      { includeMetadataChanges: true },
      (snap) => {
        const tecnicos = snap.exists()
          ? normalizarListaTecnicos(snap.data()?.tecnicos)
          : EQUIPO_TECNICO_DEFECTO.map((t) => ({ ...t }));
        onData({ tecnicos, modo: 'firebase' });
      },
      (err) => {
        if (typeof onError === 'function') onError(err);
      }
    );
  }

  const emitirLocal = () => {
    let lista = null;
    try {
      const crudo = globalThis.localStorage.getItem(CLAVE_EQUIPO_TECNICO_LOCAL);
      const parsed = crudo ? JSON.parse(crudo) : null;
      if (parsed && Array.isArray(parsed.tecnicos)) {
        lista = normalizarListaTecnicos(parsed.tecnicos);
      }
    } catch {
      lista = null;
    }
    const tecnicos = lista || EQUIPO_TECNICO_DEFECTO.map((t) => ({ ...t }));
    onData({ tecnicos, modo: 'local' });
  };

  emitirLocal();
  return suscribirCambioLocal(EVENTO_EQUIPO_TECNICO_LOCAL, emitirLocal);
}

export async function guardarConfigEquipoTecnico(tecnicos = []) {
  const limpios = normalizarListaTecnicos(tecnicos);
  const ahora = new Date();
  const contexto = await obtenerContextoDatos();

  if (contexto.modo === 'firebase') {
    const { doc, setDoc, Timestamp } = contexto.firestore;
    const refEquipo = doc(contexto.db, COLECCIONES.CONFIGURACION, 'equipo');
    const payload = {
      tecnicos: limpios,
      actualizadoEn: Timestamp.fromDate(ahora)
    };
    const res = await resolverEscrituraConSoporteOffline(setDoc(refEquipo, payload));
    return { tecnicos: limpios, modo: 'firebase', enColaOffline: res.enColaOffline };
  }

  globalThis.localStorage.setItem(
    CLAVE_EQUIPO_TECNICO_LOCAL,
    JSON.stringify({ tecnicos: limpios, actualizadoEn: ahora.toISOString() })
  );
  notificarCambioLocal(EVENTO_EQUIPO_TECNICO_LOCAL, { total: limpios.length });
  return { tecnicos: limpios, modo: 'local', enColaOffline: false };
}

const CAMPOS_TIMESTAMP_POR_COLECCION = Object.freeze({
  tickets: ['creado_en', 'vence_en', 'limite_maximo_en', 'ultima_extension_en', 'primera_respuesta_en', 'resuelto_en', 'actualizado_en'],
  usuarios: ['password_actualizada_en', 'creado_en', 'actualizado_en'],
  clientes: ['creadoEn', 'actualizadoEn'],
  equipos: ['creadoEn', 'actualizadoEn'],
  ordenes_trabajo: ['creadoEn', 'actualizadoEn'],
  cotizaciones: ['creadoEn', 'actualizadoEn']
});

function hidratarTimestampsFirestore(docObj, camposTs = [], TimestampClass) {
  const copia = { ...docObj };
  delete copia._meta;
  for (const campo of camposTs) {
    if (copia[campo] && typeof copia[campo] === 'string') {
      const fecha = new Date(copia[campo]);
      if (!Number.isNaN(fecha.getTime())) {
        copia[campo] = TimestampClass.fromDate(fecha);
      }
    }
  }
  return copia;
}

/**
 * Restaura un respaldo JSON completo en Firestore o localStorage.
 */
export async function restaurarBackupCompleto(entradaJson) {
  const validacion = validarEstructuraBackupJson(entradaJson);
  if (!validacion.valido || !validacion.backup) {
    throw new Error(validacion.errores.join(' '));
  }

  const cols = validacion.backup.collections;
  const contexto = await obtenerContextoDatos();

  if (contexto.modo === 'local') {
    const listas = ['tickets', 'usuarios', 'clientes', 'equipos', 'ordenes_trabajo', 'cotizaciones'];
    for (const nombre of listas) {
      const cfg = CLAVES_LOCALES[nombre];
      globalThis.localStorage.setItem(cfg.key, JSON.stringify(cols[nombre]));
      notificarCambioLocal(cfg.event, { total: cols[nombre].length });
    }

    if (cols.configuracion?.empresa) {
      globalThis.localStorage.setItem(CLAVES_LOCALES.empresa.key, JSON.stringify(cols.configuracion.empresa));
      notificarCambioLocal(CLAVES_LOCALES.empresa.event, {});
    }
    if (Array.isArray(cols.configuracion?.equipo)) {
      const limpios = normalizarListaTecnicos(cols.configuracion.equipo);
      globalThis.localStorage.setItem(
        CLAVE_EQUIPO_TECNICO_LOCAL,
        JSON.stringify({ tecnicos: limpios, actualizadoEn: new Date().toISOString() })
      );
      notificarCambioLocal(EVENTO_EQUIPO_TECNICO_LOCAL, { total: limpios.length });
    }

    return {
      modo: 'local',
      restaurados: validacion.resumen,
      omitidos: 0
    };
  }

  const { doc, setDoc, Timestamp } = contexto.firestore;
  const mapaColecciones = [
    { nombre: 'usuarios', colFirestore: COLECCIONES.USUARIOS, idField: 'user_id' },
    { nombre: 'clientes', colFirestore: COLECCIONES.CLIENTES, idField: 'id' },
    { nombre: 'equipos', colFirestore: COLECCIONES.EQUIPOS, idField: 'id' },
    { nombre: 'ordenes_trabajo', colFirestore: COLECCIONES.ORDENES_TRABAJO, idField: 'id' },
    { nombre: 'cotizaciones', colFirestore: COLECCIONES.COTIZACIONES, idField: 'id' },
    { nombre: 'tickets', colFirestore: COLECCIONES.TICKETS, idField: 'ticket_id' }
  ];

  let omitidos = 0;
  for (const cfg of mapaColecciones) {
    const camposTs = CAMPOS_TIMESTAMP_POR_COLECCION[cfg.nombre] || [];
    for (const item of cols[cfg.nombre]) {
      const docId = item?.[cfg.idField] || item?.codigo;
      if (!docId) {
        omitidos += 1;
        continue;
      }
      const payload = hidratarTimestampsFirestore(item, camposTs, Timestamp);
      try {
        await resolverEscrituraConSoporteOffline(
          setDoc(doc(contexto.db, cfg.colFirestore, String(docId)), payload)
        );
      } catch {
        omitidos += 1;
      }
    }
  }

  if (cols.configuracion?.empresa && typeof cols.configuracion.empresa === 'object') {
    const empPayload = hidratarTimestampsFirestore(
      { ...cols.configuracion.empresa, actualizadoEn: new Date().toISOString() },
      ['actualizadoEn'],
      Timestamp
    );
    await resolverEscrituraConSoporteOffline(
      setDoc(doc(contexto.db, COLECCIONES.CONFIGURACION, 'empresa'), empPayload)
    );
  }

  if (Array.isArray(cols.configuracion?.equipo)) {
    await guardarConfigEquipoTecnico(cols.configuracion.equipo);
  }

  return {
    modo: 'firebase',
    restaurados: validacion.resumen,
    omitidos
  };
}
