/**
 * Servicio CRM de Clientes (`clientes`):
 * - Alta y edición de empresas/clientes con código correlativo `CLI-0001` y RUT chileno.
 * - Listeners en tiempo real (`onSnapshot` o `localStorage` + `BroadcastChannel`).
 * - Vinculación exclusiva de usuarios `USR-XXXXXX` y bitácora comercial / terreno.
 */

import {
  COLECCIONES,
  notificarCambioLocal,
  obtenerContextoDatos,
  resolverEscrituraConSoporteOffline,
  suscribirCambioLocal
} from '../../core/firebaseClient.js';
import { esCodigoUsuarioValido } from '../tickets/ticketRules.js';
import {
  construirDocumentoCliente,
  construirEntradaBitacora,
  generarCodigoCliente,
  normalizarUsuariosVinculados,
  validarDatosCliente
} from './crmRules.js';

const CLAVE_CLIENTES_LOCAL_DB = 'sistema_tickets_local_clientes_v1';
const EVENTO_CLIENTES_LOCALES = 'sistema_tickets_clientes_locales_actualizados';

function leerClientesLocales() {
  try {
    const crudo = globalThis.localStorage.getItem(CLAVE_CLIENTES_LOCAL_DB);
    const lista = crudo ? JSON.parse(crudo) : [];
    return Array.isArray(lista) ? lista : [];
  } catch {
    return [];
  }
}

function guardarClientesLocales(clientes) {
  globalThis.localStorage.setItem(CLAVE_CLIENTES_LOCAL_DB, JSON.stringify(clientes));
  notificarCambioLocal(EVENTO_CLIENTES_LOCALES, { total: clientes.length });
}

function ordenarClientes(lista) {
  return [...lista].sort((a, b) => {
    const codA = String(a?.codigo || '');
    const codB = String(b?.codigo || '');
    return codB.localeCompare(codA, 'es');
  });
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

/**
 * Suscribe un listener en tiempo real a la colección `clientes`.
 */
export async function escucharTodosLosClientes(onData, onError) {
  const contexto = await obtenerContextoDatos();

  if (contexto.modo === 'firebase') {
    const { collection, onSnapshot } = contexto.firestore;
    const consulta = collection(contexto.db, COLECCIONES.CLIENTES);

    return onSnapshot(
      consulta,
      { includeMetadataChanges: true },
      (snapshot) => {
        const clientes = snapshot.docs.map((docSnap) => {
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
          clientes: ordenarClientes(clientes),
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
    const lista = leerClientesLocales().map((cli) => ({
      ...cli,
      _meta: { fromCache: true, hasPendingWrites: false }
    }));

    onData({
      clientes: ordenarClientes(lista),
      metadata: { fromCache: true, hasPendingWrites: false },
      modo: 'local'
    });
  };

  emitirLocal();
  return suscribirCambioLocal(EVENTO_CLIENTES_LOCALES, emitirLocal);
}

async function aplicarActualizacionCliente(clienteId, cambios) {
  const contexto = await obtenerContextoDatos();

  if (contexto.modo === 'firebase') {
    const { doc, updateDoc } = contexto.firestore;
    const refCliente = doc(contexto.db, COLECCIONES.CLIENTES, clienteId);
    const res = await resolverEscrituraConSoporteOffline(updateDoc(refCliente, cambios));
    return { modo: 'firebase', enColaOffline: res.enColaOffline };
  }

  const actuales = leerClientesLocales();
  const idx = actuales.findIndex((c) => c?.id === clienteId || c?.codigo === clienteId);
  if (idx === -1) {
    throw new Error(`No se encontró el cliente ${clienteId} en almacenamiento local.`);
  }
  actuales[idx] = {
    ...actuales[idx],
    ...serializarCambiosLocal(cambios)
  };
  guardarClientesLocales(actuales);
  return { modo: 'local', enColaOffline: false };
}

async function liberarUsuariosDeOtrosClientes(usuariosIds, clienteDestinoId, clientesExistentes = [], ahora = new Date()) {
  const setUsuarios = new Set(normalizarUsuariosVinculados(usuariosIds));
  if (!setUsuarios.size) return;

  const contexto = await obtenerContextoDatos();
  const convertir = contexto.modo === 'firebase'
    ? (d) => contexto.firestore.Timestamp.fromDate(d)
    : (d) => d.toISOString();

  for (const otro of clientesExistentes) {
    const otroId = otro?.id || otro?.codigo;
    if (!otroId || otroId === clienteDestinoId) continue;

    const actuales = normalizarUsuariosVinculados(otro.usuariosVinculados);
    const filtrados = actuales.filter((u) => !setUsuarios.has(u));
    if (filtrados.length !== actuales.length) {
      await aplicarActualizacionCliente(otroId, {
        usuariosVinculados: filtrados,
        actualizadoEn: convertir(ahora)
      });
    }
  }
}

/**
 * Registra un nuevo cliente/empresa en CRM con código correlativo `CLI-XXXX`.
 */
export async function registrarCliente(datos, clientesExistentes = []) {
  const ahora = new Date();
  const contexto = await obtenerContextoDatos();
  const codigo = datos.codigo
    ? String(datos.codigo).trim().toUpperCase()
    : generarCodigoCliente(clientesExistentes);

  await liberarUsuariosDeOtrosClientes(datos.usuariosVinculados, codigo, clientesExistentes, ahora);

  if (contexto.modo === 'firebase') {
    const { doc, setDoc, Timestamp } = contexto.firestore;
    const payload = construirDocumentoCliente(
      { ...datos, id: codigo, codigo },
      ahora,
      (d) => Timestamp.fromDate(d)
    );
    const refCliente = doc(contexto.db, COLECCIONES.CLIENTES, payload.id);
    const res = await resolverEscrituraConSoporteOffline(setDoc(refCliente, payload));
    return {
      cliente: payload,
      modo: 'firebase',
      enColaOffline: res.enColaOffline
    };
  }

  const actuales = leerClientesLocales();
  const codigoLocal = datos.codigo ? codigo : generarCodigoCliente(actuales.length ? actuales : clientesExistentes);
  const payloadLocal = construirDocumentoCliente(
    { ...datos, id: codigoLocal, codigo: codigoLocal },
    ahora,
    (d) => d.toISOString()
  );
  actuales.unshift(payloadLocal);
  guardarClientesLocales(actuales);
  return {
    cliente: payloadLocal,
    modo: 'local',
    enColaOffline: false
  };
}

/**
 * Actualiza los datos de un cliente existente y sus usuarios vinculados.
 */
export async function editarCliente(
  { cliente, nombre, rut, tipoServicio, estado, contactoPrincipal, ubicacion, usuariosVinculados },
  clientesExistentes = []
) {
  const idCliente = cliente?.id || cliente?.codigo;
  if (!idCliente) {
    throw new Error('Cliente inválido.');
  }

  const val = validarDatosCliente({
    nombre,
    rut,
    tipoServicio,
    estado,
    contactoPrincipal,
    ubicacion,
    usuariosVinculados
  });
  if (!val.valido) {
    throw new Error(val.errores.join(' '));
  }

  const ahora = new Date();
  await liberarUsuariosDeOtrosClientes(val.datosLimpios.usuariosVinculados, idCliente, clientesExistentes, ahora);

  const contexto = await obtenerContextoDatos();
  const convertir = contexto.modo === 'firebase'
    ? (d) => contexto.firestore.Timestamp.fromDate(d)
    : (d) => d.toISOString();

  const bitacoraActual = Array.isArray(cliente.bitacora) ? [...cliente.bitacora] : [];
  bitacoraActual.push({
    fecha: ahora.toISOString(),
    autor: 'Soporte / Admin',
    tipo: 'Actualización de ficha',
    texto: `Datos actualizados (${val.datosLimpios.nombre} · ${val.datosLimpios.tipoServicio} · ${val.datosLimpios.estado}).`
  });

  return aplicarActualizacionCliente(idCliente, {
    ...val.datosLimpios,
    bitacora: bitacoraActual,
    actualizadoEn: convertir(ahora)
  });
}

/**
 * Vincula un usuario `USR-XXXXXX` a un cliente (desvinculándolo si estaba en otro).
 */
export async function vincularUsuarioACliente({ cliente, userId, clientesExistentes = [] }) {
  const idCliente = cliente?.id || cliente?.codigo;
  const cod = String(userId || '').trim().toUpperCase();
  if (!idCliente || !esCodigoUsuarioValido(cod)) {
    throw new Error('Cliente o código de usuario USR-XXXXXX inválido.');
  }

  const ahora = new Date();
  await liberarUsuariosDeOtrosClientes([cod], idCliente, clientesExistentes, ahora);

  const contexto = await obtenerContextoDatos();
  const convertir = contexto.modo === 'firebase'
    ? (d) => contexto.firestore.Timestamp.fromDate(d)
    : (d) => d.toISOString();

  const vinculados = normalizarUsuariosVinculados([...(cliente.usuariosVinculados || []), cod]);
  const bitacora = Array.isArray(cliente.bitacora) ? [...cliente.bitacora] : [];
  bitacora.push({
    fecha: ahora.toISOString(),
    autor: 'Soporte / Admin',
    tipo: 'Vinculación de contacto',
    texto: `Usuario ${cod} vinculado a la cuenta ${cliente.nombre}.`
  });

  return aplicarActualizacionCliente(idCliente, {
    usuariosVinculados: vinculados,
    bitacora,
    actualizadoEn: convertir(ahora)
  });
}

/**
 * Desvincula un usuario `USR-XXXXXX` de un cliente.
 */
export async function desvincularUsuarioDeCliente({ cliente, userId }) {
  const idCliente = cliente?.id || cliente?.codigo;
  const cod = String(userId || '').trim().toUpperCase();
  if (!idCliente || !esCodigoUsuarioValido(cod)) {
    throw new Error('Cliente o código de usuario inválido.');
  }

  const ahora = new Date();
  const contexto = await obtenerContextoDatos();
  const convertir = contexto.modo === 'firebase'
    ? (d) => contexto.firestore.Timestamp.fromDate(d)
    : (d) => d.toISOString();

  const vinculados = normalizarUsuariosVinculados(cliente.usuariosVinculados).filter((u) => u !== cod);
  const bitacora = Array.isArray(cliente.bitacora) ? [...cliente.bitacora] : [];
  bitacora.push({
    fecha: ahora.toISOString(),
    autor: 'Soporte / Admin',
    tipo: 'Desvinculación',
    texto: `Usuario ${cod} desvinculado de ${cliente.nombre}.`
  });

  return aplicarActualizacionCliente(idCliente, {
    usuariosVinculados: vinculados,
    bitacora,
    actualizadoEn: convertir(ahora)
  });
}

/**
 * Agrega una nota interna cronológica a la bitácora comercial/terreno del cliente.
 */
export async function agregarNotaBitacoraCliente({ cliente, autor = 'Soporte / Admin', tipo, texto }) {
  const idCliente = cliente?.id || cliente?.codigo;
  if (!idCliente) {
    throw new Error('Cliente inválido.');
  }

  const ahora = new Date();
  const entrada = construirEntradaBitacora({ autor, tipo, texto }, ahora);
  const contexto = await obtenerContextoDatos();
  const convertir = contexto.modo === 'firebase'
    ? (d) => contexto.firestore.Timestamp.fromDate(d)
    : (d) => d.toISOString();

  const bitacora = Array.isArray(cliente.bitacora) ? [...cliente.bitacora, entrada] : [entrada];

  return aplicarActualizacionCliente(idCliente, {
    bitacora,
    actualizadoEn: convertir(ahora)
  });
}
