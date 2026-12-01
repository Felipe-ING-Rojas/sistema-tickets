/**
 * Servicio de tickets para la Vista de Usuario:
 * - Creación de tickets asociados automáticamente al perfil local (`user_id`, `nombre_apellido`, `area_trabajo`).
 * - Listener en tiempo real (`onSnapshot`) filtrado por `user_id` para reflejar cambios de estado
 *   (`pendiente`, `resuelto`, `rechazado`, `nulo`) y `nota_resolucion`.
 */

import { construirDocumentoTicket } from '../schemas/firestoreSchema.js';
import {
  ESTADOS_CERRADOS,
  calcularExtensionPlazo,
  esCodigoUsuarioValido,
  normalizarFechaOpcional
} from '../utils/ticketRules.js';
import {
  COLECCIONES,
  notificarCambioLocal,
  obtenerContextoDatos,
  resolverEscrituraConSoporteOffline,
  suscribirCambioLocal
} from './firebaseClient.js';

const CLAVE_TICKETS_LOCAL_DB = 'sistema_tickets_local_tickets_v1';
const EVENTO_TICKETS_LOCALES = 'sistema_tickets_locales_actualizados';

function leerTicketsLocales() {
  try {
    const crudo = globalThis.localStorage.getItem(CLAVE_TICKETS_LOCAL_DB);
    const lista = crudo ? JSON.parse(crudo) : [];
    return Array.isArray(lista) ? lista : [];
  } catch {
    return [];
  }
}

function guardarTicketsLocales(tickets) {
  globalThis.localStorage.setItem(CLAVE_TICKETS_LOCAL_DB, JSON.stringify(tickets));
  notificarCambioLocal(EVENTO_TICKETS_LOCALES, { total: tickets.length });
}

function generarIdLocalTicket() {
  const tiempo = Date.now().toString(36).toUpperCase();
  const azar = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `LOC-${tiempo}-${azar}`;
}

function ordenarPorCreacionDesc(tickets) {
  return [...tickets].sort((a, b) => {
    const msA = normalizarFechaOpcional(a?.creado_en)?.getTime() ?? 0;
    const msB = normalizarFechaOpcional(b?.creado_en)?.getTime() ?? 0;
    return msB - msA;
  });
}

/**
 * Crea un nuevo ticket en estado `pendiente` con `vence_en = +24h` y `limite_maximo_en = +48h`.
 * Funciona tanto con conexión como en cola offline.
 *
 * @param {{
 *   usuario: { user_id: string, nombre_apellido: string, area_trabajo: string },
 *   titulo: string,
 *   descripcion: string,
 *   prioridad?: 'baja' | 'normal' | 'alta' | 'urgente'
 * }} params
 */
export async function crearTicket({ usuario, titulo, descripcion, prioridad = 'normal' }) {
  const ahora = new Date();
  const contexto = await obtenerContextoDatos();

  if (contexto.modo === 'firebase') {
    const { collection, doc, setDoc, Timestamp } = contexto.firestore;
    const refTicket = doc(collection(contexto.db, COLECCIONES.TICKETS));
    const payload = construirDocumentoTicket(
      {
        ticket_id: refTicket.id,
        usuario,
        titulo,
        descripcion,
        prioridad
      },
      ahora,
      (d) => Timestamp.fromDate(d)
    );

    const estadoEscritura = await resolverEscrituraConSoporteOffline(setDoc(refTicket, payload));
    return {
      ticket: {
        ...payload,
        _meta: {
          fromCache: estadoEscritura.enColaOffline,
          hasPendingWrites: estadoEscritura.enColaOffline
        }
      },
      modo: 'firebase',
      enColaOffline: estadoEscritura.enColaOffline
    };
  }

  const ticketId = generarIdLocalTicket();
  const payloadLocal = construirDocumentoTicket(
    {
      ticket_id: ticketId,
      usuario,
      titulo,
      descripcion,
      prioridad
    },
    ahora,
    (d) => d.toISOString()
  );

  const actuales = leerTicketsLocales();
  actuales.unshift(payloadLocal);
  guardarTicketsLocales(actuales);

  return {
    ticket: {
      ...payloadLocal,
      _meta: {
        fromCache: true,
        hasPendingWrites: false
      }
    },
    modo: 'local',
    enColaOffline: false
  };
}

async function suscribirConsultaTickets({ filtroUserId = null }, onData, onError) {
  const contexto = await obtenerContextoDatos();

  if (contexto.modo === 'firebase') {
    const { collection, query, where, onSnapshot } = contexto.firestore;
    // Se evita combinar where + orderBy en Firestore para no exigir índice compuesto previo;
    // el ordenamiento descendente por `creado_en` se aplica de forma determinística en `ordenarPorCreacionDesc`.
    const consulta = filtroUserId
      ? query(collection(contexto.db, COLECCIONES.TICKETS), where('user_id', '==', filtroUserId))
      : collection(contexto.db, COLECCIONES.TICKETS);

    return onSnapshot(
      consulta,
      { includeMetadataChanges: true },
      (snapshot) => {
        const tickets = snapshot.docs.map((docSnap) => {
          const data = docSnap.data({ serverTimestamps: 'estimate' });
          return {
            ...data,
            ticket_id: data.ticket_id || docSnap.id,
            _meta: {
              fromCache: docSnap.metadata.fromCache,
              hasPendingWrites: docSnap.metadata.hasPendingWrites
            }
          };
        });

        onData({
          tickets: ordenarPorCreacionDesc(tickets),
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
    const lista = leerTicketsLocales()
      .filter((t) => (!filtroUserId ? true : t?.user_id === filtroUserId))
      .map((t) => ({
        ...t,
        _meta: { fromCache: true, hasPendingWrites: false }
      }));

    onData({
      tickets: ordenarPorCreacionDesc(lista),
      metadata: { fromCache: true, hasPendingWrites: false },
      modo: 'local'
    });
  };

  emitirLocal();
  return suscribirCambioLocal(EVENTO_TICKETS_LOCALES, emitirLocal);
}

/**
 * Suscribe un listener en tiempo real filtrado por `user_id`.
 * Devuelve una función `unsubscribe()` para limpiar la suscripción.
 */
export async function escucharTicketsUsuario(userId, onData, onError) {
  if (!esCodigoUsuarioValido(userId)) {
    throw new Error(`Código de usuario inválido para escuchar tickets: ${userId}`);
  }
  return suscribirConsultaTickets({ filtroUserId: userId }, onData, onError);
}

/**
 * Suscribe un listener en tiempo real de todos los tickets para el Panel de Soporte.
 */
export async function escucharTodosLosTickets(onData, onError) {
  return suscribirConsultaTickets({ filtroUserId: null }, onData, onError);
}

async function aplicarActualizacionTicket(ticketId, cambiosDate, convertirCambiosLocal) {
  const contexto = await obtenerContextoDatos();

  if (contexto.modo === 'firebase') {
    const { doc, updateDoc, Timestamp } = contexto.firestore;
    const payload = {};
    for (const [clave, valor] of Object.entries(cambiosDate)) {
      payload[clave] = valor instanceof Date ? Timestamp.fromDate(valor) : valor;
    }

    const refTicket = doc(contexto.db, COLECCIONES.TICKETS, ticketId);
    const estadoEscritura = await resolverEscrituraConSoporteOffline(updateDoc(refTicket, payload));
    return { modo: 'firebase', enColaOffline: estadoEscritura.enColaOffline };
  }

  const actuales = leerTicketsLocales();
  const indice = actuales.findIndex((t) => t?.ticket_id === ticketId);
  if (indice === -1) {
    throw new Error(`No se encontró el ticket ${ticketId} en almacenamiento local.`);
  }

  const cambiosLocal = convertirCambiosLocal(cambiosDate);
  actuales[indice] = {
    ...actuales[indice],
    ...cambiosLocal
  };
  guardarTicketsLocales(actuales);
  return { modo: 'local', enColaOffline: false };
}

function serializarFechasISO(cambios) {
  const resultado = {};
  for (const [clave, valor] of Object.entries(cambios)) {
    resultado[clave] = valor instanceof Date ? valor.toISOString() : valor;
  }
  return resultado;
}

/**
 * Cambia el estado de un ticket a `resuelto`, `rechazado` o `nulo` con comentario obligatorio.
 *
 * @param {{ ticket: object, nuevoEstado: 'resuelto' | 'rechazado' | 'nulo', notaResolucion: string }} params
 * @param {Date} [ahora=new Date()]
 */
export async function cambiarEstadoTicketSoporte({ ticket, nuevoEstado, notaResolucion }, ahora = new Date()) {
  if (!ticket?.ticket_id) {
    throw new Error('Ticket inválido.');
  }
  if (!ESTADOS_CERRADOS.includes(nuevoEstado)) {
    throw new Error(`Estado de cierre inválido: ${nuevoEstado}.`);
  }

  const notaLimpia = typeof notaResolucion === 'string' ? notaResolucion.trim() : '';
  if (!notaLimpia) {
    throw new Error('El comentario o motivo de resolución es obligatorio.');
  }

  const cambios = {
    estado: nuevoEstado,
    nota_resolucion: notaLimpia,
    resuelto_en: ahora,
    actualizado_en: ahora
  };

  if (!normalizarFechaOpcional(ticket.primera_respuesta_en)) {
    cambios.primera_respuesta_en = ahora;
  }

  return aplicarActualizacionTicket(ticket.ticket_id, cambios, serializarFechasISO);
}

/**
 * Extiende el plazo de vencimiento de un ticket pendiente respetando el tope estricto
 * de 48 horas desde `creado_en`.
 *
 * @param {{
 *   ticket: object,
 *   horasExtension?: number,
 *   nuevaFechaVencimiento?: Date|string|number,
 *   ajustarAlTope?: boolean,
 *   notaExtension?: string
 * }} params
 * @param {Date} [ahora=new Date()]
 */
export async function extenderPlazoTicketSoporte(
  { ticket, horasExtension, nuevaFechaVencimiento, ajustarAlTope = false, notaExtension = '' },
  ahora = new Date()
) {
  if (!ticket?.ticket_id) {
    throw new Error('Ticket inválido.');
  }

  const validacion = calcularExtensionPlazo(
    ticket,
    { horasExtension, nuevaFechaVencimiento, ajustarAlTope },
    ahora
  );

  if (!validacion.valido || !validacion.nuevaFechaVencimiento) {
    throw new Error(validacion.mensaje);
  }

  const cambios = {
    vence_en: validacion.nuevaFechaVencimiento,
    extensiones_count: Number(ticket.extensiones_count || 0) + 1,
    ultima_extension_en: ahora,
    actualizado_en: ahora
  };

  if (!normalizarFechaOpcional(ticket.primera_respuesta_en)) {
    cambios.primera_respuesta_en = ahora;
  }

  const notaLimpia = typeof notaExtension === 'string' ? notaExtension.trim() : '';
  if (notaLimpia) {
    cambios.nota_resolucion = notaLimpia;
  }

  const res = await aplicarActualizacionTicket(ticket.ticket_id, cambios, serializarFechasISO);
  return {
    ...res,
    extension: validacion
  };
}
