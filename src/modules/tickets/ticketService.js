/**
 * Servicio de tickets para Portal de Clientes y Mesa de Ayuda (Workspace):
 * - Creación de tickets asociados al perfil (`user_id`, `nombre_apellido`, `area_trabajo`).
 * - Listeners en tiempo real (`onSnapshot` o `localStorage` + `BroadcastChannel`).
 * - Gestión operativa: etapas Kanban (`abierto`, `en_proceso`, `esperando_cliente`, `resuelto`),
 *   cierre (`resuelto`, `rechazado`, `nulo`), extensión de plazo (tope 48h),
 *   comentarios y línea de tiempo, y plantillas de respuesta rápida.
 */

import { construirDocumentoTicket } from '../../core/firestoreSchema.js';
import {
  COLECCIONES,
  notificarCambioLocal,
  obtenerContextoDatos,
  resolverEscrituraConSoporteOffline,
  suscribirCambioLocal
} from '../../core/firebaseClient.js';
import { registrarEventoTicketEnEquipo } from '../inventory/inventoryService.js';
import {
  ESTADOS_CERRADOS,
  ESTADOS_TICKET,
  ETAPAS_KANBAN,
  ETAPAS_KANBAN_VALIDAS,
  ETIQUETAS_ETAPA_KANBAN,
  calcularExtensionPlazo,
  esCodigoUsuarioValido,
  normalizarFechaOpcional,
  obtenerEtapaOperativaTicket,
  puedeReabrirTicketUsuario,
  validarCalificacionCsat
} from './ticketRules.js';

const CLAVE_TICKETS_LOCAL_DB = 'sistema_tickets_local_tickets_v1';
const EVENTO_TICKETS_LOCALES = 'sistema_tickets_locales_actualizados';
const CLAVE_PLANTILLAS_LOCAL = 'sistema_tickets_plantillas_v1';

export const PLANTILLAS_RESPUESTA_DEFECTO = Object.freeze([
  {
    id: 'tpl-revision',
    titulo: 'En revisión técnica',
    texto: 'Tu solicitud se encuentra en revisión técnica por nuestro equipo de soporte. Te notificaremos apenas tengamos novedades.'
  },
  {
    id: 'tpl-antecedentes',
    titulo: 'Solicitud de más antecedentes',
    texto: 'Para continuar con el análisis, necesitamos que nos compartas más antecedentes o capturas de pantalla del problema.'
  },
  {
    id: 'tpl-resuelto',
    titulo: 'Incidencia resuelta, favor confirmar',
    texto: 'Incidencia resuelta por nuestro equipo técnico. Por favor verifica y confírmanos si todo funciona correctamente.'
  }
]);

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
 * Construye o extiende el arreglo de eventos de línea de tiempo del ticket,
 * sintetizando eventos previos para tickets antiguos sin `historial_eventos`.
 *
 * @param {object} ticket
 * @returns {Array<{ tipo: string, etapa?: string, autor: string, detalle: string, fecha: string }>}
 */
export function obtenerLineaTiempoTicket(ticket) {
  if (Array.isArray(ticket?.historial_eventos) && ticket.historial_eventos.length > 0) {
    return [...ticket.historial_eventos].sort((a, b) => {
      const msA = normalizarFechaOpcional(a?.fecha)?.getTime() ?? 0;
      const msB = normalizarFechaOpcional(b?.fecha)?.getTime() ?? 0;
      return msA - msB;
    });
  }

  const eventos = [];
  const creado = normalizarFechaOpcional(ticket?.creado_en);
  if (creado) {
    eventos.push({
      tipo: 'creacion',
      etapa: ETAPAS_KANBAN.ABIERTO,
      autor: ticket?.nombre_apellido || 'Cliente',
      detalle: 'Ticket registrado en el portal.',
      fecha: creado.toISOString()
    });
  }

  const ext = normalizarFechaOpcional(ticket?.ultima_extension_en);
  if (ext) {
    eventos.push({
      tipo: 'extension',
      autor: 'Soporte',
      detalle: `Plazo extendido (${Number(ticket?.extensiones_count || 1)} vez/veces).`,
      fecha: ext.toISOString()
    });
  }

  const resuelto = normalizarFechaOpcional(ticket?.resuelto_en);
  if (resuelto || ticket?.nota_resolucion) {
    const fechaNota = resuelto || normalizarFechaOpcional(ticket?.actualizado_en) || creado || new Date();
    eventos.push({
      tipo: ticket?.estado === ESTADOS_TICKET.PENDIENTE ? 'comentario' : 'estado',
      etapa: obtenerEtapaOperativaTicket(ticket),
      autor: 'Soporte',
      detalle: ticket?.nota_resolucion || `Estado actualizado a ${ticket?.estado}.`,
      fecha: fechaNota.toISOString()
    });
  }

  return eventos;
}

function anexarEventoHistorial(ticket, evento) {
  const base = obtenerLineaTiempoTicket(ticket);
  return [...base, evento];
}

/**
 * Crea un nuevo ticket en estado `pendiente` (`etapa_operativa: 'abierto'`),
 * `vence_en = +24h` y `limite_maximo_en = +48h`.
 */
export async function crearTicket({
  usuario,
  titulo,
  descripcion,
  prioridad = 'normal',
  equipoId = null,
  equipoCodigo = null,
  equipoResumen = null
}) {
  const ahora = new Date();
  if (usuario?.deshabilitado) {
    throw new Error('Tu cuenta se encuentra suspendida. No puedes crear nuevos tickets.');
  }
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
        prioridad,
        equipoId,
        equipoCodigo,
        equipoResumen
      },
      ahora,
      (d) => Timestamp.fromDate(d)
    );

    const estadoEscritura = await resolverEscrituraConSoporteOffline(setDoc(refTicket, payload));
    if (equipoId) {
      await registrarEventoTicketEnEquipo(
        {
          equipoId,
          ticketId: payload.ticket_id,
          tipo: 'ticket',
          detalle: `Ticket ${payload.ticket_id} creado (${payload.prioridad}): ${payload.titulo}`,
          usuarioCodigo: usuario?.user_id || null,
          usuarioNombre: usuario?.nombre_apellido || null
        },
        ahora
      );
    }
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
      prioridad,
      equipoId,
      equipoCodigo,
      equipoResumen
    },
    ahora,
    (d) => d.toISOString()
  );

  const actuales = leerTicketsLocales();
  actuales.unshift(payloadLocal);
  guardarTicketsLocales(actuales);

  if (equipoId) {
    await registrarEventoTicketEnEquipo(
      {
        equipoId,
        ticketId: payloadLocal.ticket_id,
        tipo: 'ticket',
        detalle: `Ticket ${payloadLocal.ticket_id} creado (${payloadLocal.prioridad}): ${payloadLocal.titulo}`,
        usuarioCodigo: usuario?.user_id || null,
        usuarioNombre: usuario?.nombre_apellido || null
      },
      ahora
    );
  }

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

export async function escucharTicketsUsuario(userId, onData, onError) {
  if (!esCodigoUsuarioValido(userId)) {
    throw new Error(`Código de usuario inválido para escuchar tickets: ${userId}`);
  }
  return suscribirConsultaTickets({ filtroUserId: userId }, onData, onError);
}

export async function escucharTodosLosTickets(onData, onError) {
  return suscribirConsultaTickets({ filtroUserId: null }, onData, onError);
}

function serializarFechasISO(cambios) {
  const resultado = {};
  for (const [clave, valor] of Object.entries(cambios)) {
    resultado[clave] = valor instanceof Date ? valor.toISOString() : valor;
  }
  return resultado;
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

/**
 * Cambia el estado de un ticket a `resuelto`, `rechazado` o `nulo` con comentario obligatorio.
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

  const etapaDestino = nuevoEstado === ESTADOS_TICKET.RESUELTO ? ETAPAS_KANBAN.RESUELTO : nuevoEstado;
  const etiquetaDestino = ETIQUETAS_ETAPA_KANBAN[etapaDestino] || nuevoEstado;

  const cambios = {
    estado: nuevoEstado,
    etapa_operativa: etapaDestino,
    nota_resolucion: notaLimpia,
    resuelto_en: ahora,
    actualizado_en: ahora,
    historial_eventos: anexarEventoHistorial(ticket, {
      tipo: 'estado',
      etapa: etapaDestino,
      autor: 'Soporte',
      detalle: `[${etiquetaDestino}] ${notaLimpia}`,
      fecha: ahora.toISOString()
    })
  };

  if (!normalizarFechaOpcional(ticket.primera_respuesta_en)) {
    cambios.primera_respuesta_en = ahora;
  }

  // Aseguramos invariante de vence_en para reglas de Firestore
  const venceActual = normalizarFechaOpcional(ticket.vence_en);
  if (venceActual) {
    cambios.vence_en = venceActual;
  }

  const res = await aplicarActualizacionTicket(ticket.ticket_id, cambios, serializarFechasISO);
  if (ticket.equipoId) {
    await registrarEventoTicketEnEquipo(
      {
        equipoId: ticket.equipoId,
        ticketId: ticket.ticket_id,
        tipo: 'intervencion',
        detalle: `[${etiquetaDestino}] Ticket ${ticket.ticket_id}: ${notaLimpia}`,
        usuarioCodigo: ticket.user_id || null,
        usuarioNombre: 'Soporte'
      },
      ahora
    );
  }
  return res;
}

/**
 * Mueve un ticket entre las columnas del tablero Kanban
 * (`abierto`, `en_proceso`, `esperando_cliente`, `resuelto`) respetando las reglas de Firestore.
 */
export async function cambiarEtapaKanbanTicket({ ticket, nuevaEtapa, nota = '' }, ahora = new Date()) {
  if (!ticket?.ticket_id) {
    throw new Error('Ticket inválido.');
  }
  if (!ETAPAS_KANBAN_VALIDAS.includes(nuevaEtapa)) {
    throw new Error(`Etapa Kanban inválida: ${nuevaEtapa}`);
  }

  const etapaAnterior = obtenerEtapaOperativaTicket(ticket);
  if (etapaAnterior === nuevaEtapa && !String(nota || '').trim()) {
    return { sinCambios: true };
  }

  const esResuelto = nuevaEtapa === ETAPAS_KANBAN.RESUELTO;
  const nuevoEstado = esResuelto ? ESTADOS_TICKET.RESUELTO : ESTADOS_TICKET.PENDIENTE;
  const notaLimpia = typeof nota === 'string' ? nota.trim() : '';
  const etiqueta = ETIQUETAS_ETAPA_KANBAN[nuevaEtapa] || nuevaEtapa;

  const venceActual = normalizarFechaOpcional(ticket.vence_en);
  const notaFinal = notaLimpia || (
    esResuelto
      ? (ticket.nota_resolucion || 'Incidencia marcada como resuelta desde Mesa de Ayuda.')
      : ticket.nota_resolucion || null
  );

  const cambios = {
    estado: nuevoEstado,
    etapa_operativa: nuevaEtapa,
    resuelto_en: esResuelto ? (normalizarFechaOpcional(ticket.resuelto_en) || ahora) : null,
    actualizado_en: ahora,
    historial_eventos: anexarEventoHistorial(ticket, {
      tipo: 'etapa',
      etapa: nuevaEtapa,
      autor: 'Soporte',
      detalle: notaLimpia
        ? `Movido a "${etiqueta}": ${notaLimpia}`
        : `Estado actualizado a "${etiqueta}".`,
      fecha: ahora.toISOString()
    })
  };

  if (notaFinal !== null) {
    cambios.nota_resolucion = notaFinal;
  }
  if (venceActual) {
    cambios.vence_en = venceActual;
  }
  if (!normalizarFechaOpcional(ticket.primera_respuesta_en)) {
    cambios.primera_respuesta_en = ahora;
  }

  const res = await aplicarActualizacionTicket(ticket.ticket_id, cambios, serializarFechasISO);
  if (ticket.equipoId && (nuevaEtapa === ETAPAS_KANBAN.EN_PROCESO || nuevaEtapa === ETAPAS_KANBAN.RESUELTO)) {
    await registrarEventoTicketEnEquipo(
      {
        equipoId: ticket.equipoId,
        ticketId: ticket.ticket_id,
        tipo: 'intervencion',
        detalle: notaLimpia
          ? `[${etiqueta}] Ticket ${ticket.ticket_id}: ${notaLimpia}`
          : `Ticket ${ticket.ticket_id} actualizado a "${etiqueta}".`,
        usuarioCodigo: ticket.user_id || null,
        usuarioNombre: 'Soporte'
      },
      ahora
    );
  }
  return res;
}

/**
 * Agrega un comentario / actualización de soporte al ticket y su línea de tiempo.
 */
export async function agregarComentarioTicket({ ticket, comentario }, ahora = new Date()) {
  if (!ticket?.ticket_id) {
    throw new Error('Ticket inválido.');
  }
  const texto = typeof comentario === 'string' ? comentario.trim() : '';
  if (!texto) {
    throw new Error('Escribe un comentario antes de enviar.');
  }

  const etapaActual = obtenerEtapaOperativaTicket(ticket);
  const venceActual = normalizarFechaOpcional(ticket.vence_en);
  const cambios = {
    estado: ticket.estado || ESTADOS_TICKET.PENDIENTE,
    etapa_operativa: etapaActual,
    nota_resolucion: texto,
    actualizado_en: ahora,
    historial_eventos: anexarEventoHistorial(ticket, {
      tipo: 'comentario',
      etapa: etapaActual,
      autor: 'Soporte',
      detalle: texto,
      fecha: ahora.toISOString()
    })
  };

  if (venceActual) {
    cambios.vence_en = venceActual;
  }
  if (!normalizarFechaOpcional(ticket.primera_respuesta_en)) {
    cambios.primera_respuesta_en = ahora;
  }

  const res = await aplicarActualizacionTicket(ticket.ticket_id, cambios, serializarFechasISO);
  if (ticket.equipoId) {
    await registrarEventoTicketEnEquipo(
      {
        equipoId: ticket.equipoId,
        ticketId: ticket.ticket_id,
        tipo: 'intervencion',
        detalle: `Nota técnica en ticket ${ticket.ticket_id}: ${texto}`,
        usuarioCodigo: ticket.user_id || null,
        usuarioNombre: 'Soporte'
      },
      ahora
    );
  }
  return res;
}

/**
 * Vincula o cambia el equipo de inventario asociado a un ticket desde Soporte.
 */
export async function vincularEquipoATicket({ ticket, equipo }, ahora = new Date()) {
  if (!ticket?.ticket_id) {
    throw new Error('Ticket inválido.');
  }
  const venceActual = normalizarFechaOpcional(ticket.vence_en);
  const equipoId = equipo ? (equipo.id || equipo.codigo) : null;
  const equipoCodigo = equipo ? equipo.codigo : null;
  const equipoResumen = equipo
    ? `${equipo.codigo} · ${equipo.marca} ${equipo.modelo}`
    : null;

  const detalle = equipo
    ? `Equipo vinculado al ticket: ${equipo.codigo} · ${equipo.categoria} ${equipo.marca} ${equipo.modelo}.`
    : 'Se desvinculó el equipo asociado al ticket.';

  const cambios = {
    estado: ticket.estado || ESTADOS_TICKET.PENDIENTE,
    equipoId,
    equipoCodigo,
    equipoResumen,
    actualizado_en: ahora,
    historial_eventos: anexarEventoHistorial(ticket, {
      tipo: 'equipo',
      etapa: obtenerEtapaOperativaTicket(ticket),
      autor: 'Soporte',
      detalle,
      fecha: ahora.toISOString()
    })
  };
  if (venceActual) {
    cambios.vence_en = venceActual;
  }

  const res = await aplicarActualizacionTicket(ticket.ticket_id, cambios, serializarFechasISO);
  if (equipoId) {
    await registrarEventoTicketEnEquipo(
      {
        equipoId,
        ticketId: ticket.ticket_id,
        tipo: 'ticket',
        detalle: `Ticket ${ticket.ticket_id} vinculado al equipo desde Mesa de Ayuda (${ticket.titulo}).`,
        usuarioCodigo: ticket.user_id || null,
        usuarioNombre: ticket.nombre_apellido || 'Soporte'
      },
      ahora
    );
  }
  return res;
}

/**
 * Asigna o cambia el técnico responsable de un ticket desde Mesa de Ayuda.
 */
export async function asignarTecnicoATicket({ ticket, tecnicoNombre }, ahora = new Date()) {
  if (!ticket?.ticket_id) {
    throw new Error('Ticket inválido.');
  }
  const nombreLimpio = typeof tecnicoNombre === 'string' ? tecnicoNombre.trim() : '';
  const venceActual = normalizarFechaOpcional(ticket.vence_en);
  const detalle = nombreLimpio
    ? `Ticket asignado al técnico: ${nombreLimpio}.`
    : 'Se quitó la asignación de técnico del ticket.';

  const cambios = {
    estado: ticket.estado || ESTADOS_TICKET.PENDIENTE,
    tecnicoAsignado: nombreLimpio || null,
    actualizado_en: ahora,
    historial_eventos: anexarEventoHistorial(ticket, {
      tipo: 'asignacion_tecnico',
      etapa: obtenerEtapaOperativaTicket(ticket),
      autor: 'Soporte',
      detalle,
      fecha: ahora.toISOString()
    })
  };
  if (venceActual) {
    cambios.vence_en = venceActual;
  }
  if (!normalizarFechaOpcional(ticket.primera_respuesta_en) && nombreLimpio) {
    cambios.primera_respuesta_en = ahora;
  }

  return aplicarActualizacionTicket(ticket.ticket_id, cambios, serializarFechasISO);
}

/**
 * Permite al usuario agregar un comentario o aclaración desde el Portal de Clientes.
 */
export async function agregarComentarioUsuario({ ticket, comentario, autor }, ahora = new Date()) {
  if (!ticket?.ticket_id) {
    throw new Error('Ticket inválido.');
  }
  if (ticket.estado !== ESTADOS_TICKET.PENDIENTE) {
    throw new Error('Solo puedes agregar comentarios en tickets activos.');
  }
  const texto = typeof comentario === 'string' ? comentario.trim() : '';
  if (!texto) {
    throw new Error('Escribe un comentario antes de enviar.');
  }

  const etapaActual = obtenerEtapaOperativaTicket(ticket);
  const venceActual = normalizarFechaOpcional(ticket.vence_en);
  const autorFinal = String(autor || ticket.nombre_apellido || 'Cliente').trim();

  const cambios = {
    estado: ticket.estado,
    etapa_operativa: etapaActual,
    actualizado_en: ahora,
    historial_eventos: anexarEventoHistorial(ticket, {
      tipo: 'comentario_usuario',
      etapa: etapaActual,
      autor: autorFinal,
      detalle: texto,
      fecha: ahora.toISOString()
    })
  };
  if (venceActual) {
    cambios.vence_en = venceActual;
  }

  return aplicarActualizacionTicket(ticket.ticket_id, cambios, serializarFechasISO);
}

/**
 * Guarda la calificación CSAT (1 a 5 estrellas) del cliente en un ticket resuelto.
 */
export async function calificarTicketCsat({ ticket, puntuacion, comentario = '' }, ahora = new Date()) {
  if (!ticket?.ticket_id) {
    throw new Error('Ticket inválido.');
  }
  if (ticket.estado !== ESTADOS_TICKET.RESUELTO) {
    throw new Error('Solo se pueden calificar tickets resueltos.');
  }
  const val = validarCalificacionCsat({ puntuacion, comentario });
  if (!val.valido || !val.datosLimpios) {
    throw new Error(val.errores.join(' '));
  }

  const venceActual = normalizarFechaOpcional(ticket.vence_en);
  const detalle = val.datosLimpios.comentario
    ? `Encuesta CSAT: ${val.datosLimpios.puntuacion}/5 ★ · "${val.datosLimpios.comentario}"`
    : `Encuesta CSAT: ${val.datosLimpios.puntuacion}/5 ★`;

  const cambios = {
    estado: ticket.estado,
    csatPuntuacion: val.datosLimpios.puntuacion,
    csatComentario: val.datosLimpios.comentario || null,
    csatFecha: ahora,
    actualizado_en: ahora,
    historial_eventos: anexarEventoHistorial(ticket, {
      tipo: 'csat',
      etapa: ETAPAS_KANBAN.RESUELTO,
      autor: ticket.nombre_apellido || 'Cliente',
      detalle,
      fecha: ahora.toISOString()
    })
  };
  if (venceActual) {
    cambios.vence_en = venceActual;
  }

  return aplicarActualizacionTicket(ticket.ticket_id, cambios, serializarFechasISO);
}

/**
 * Permite al usuario reabrir un ticket resuelto dentro de las primeras 48 h con motivo obligatorio.
 */
export async function reabrirTicketUsuario({ ticket, motivo, autor }, ahora = new Date()) {
  if (!ticket?.ticket_id) {
    throw new Error('Ticket inválido.');
  }
  if (!puedeReabrirTicketUsuario(ticket, ahora)) {
    throw new Error('El plazo de 48 h para reabrir este ticket ya venció o el ticket no está resuelto.');
  }
  const motivoLimpio = typeof motivo === 'string' ? motivo.trim() : '';
  if (!motivoLimpio) {
    throw new Error('Indica el motivo por el cual necesitas reabrir el ticket.');
  }

  const venceActual = normalizarFechaOpcional(ticket.vence_en);
  const autorFinal = String(autor || ticket.nombre_apellido || 'Cliente').trim();

  const cambios = {
    estado: ESTADOS_TICKET.PENDIENTE,
    etapa_operativa: ETAPAS_KANBAN.ABIERTO,
    resuelto_en: null,
    reabierto_en: ahora,
    nota_resolucion: `Reabierto por cliente: ${motivoLimpio}`,
    actualizado_en: ahora,
    historial_eventos: anexarEventoHistorial(ticket, {
      tipo: 'reapertura',
      etapa: ETAPAS_KANBAN.ABIERTO,
      autor: autorFinal,
      detalle: `Ticket reabierto por cliente: ${motivoLimpio}`,
      fecha: ahora.toISOString()
    })
  };
  if (venceActual) {
    cambios.vence_en = venceActual;
  }

  return aplicarActualizacionTicket(ticket.ticket_id, cambios, serializarFechasISO);
}

/**
 * Extiende el plazo de vencimiento de un ticket pendiente respetando el tope estricto de 48h.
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

  const notaLimpia = typeof notaExtension === 'string' ? notaExtension.trim() : '';
  const detalleEvento = notaLimpia
    ? `Plazo extendido +${validacion.horasExtensionAplicadas.toFixed(1)} h (${notaLimpia}).`
    : `Plazo extendido +${validacion.horasExtensionAplicadas.toFixed(1)} h.`;

  const cambios = {
    estado: ticket.estado || ESTADOS_TICKET.PENDIENTE,
    vence_en: validacion.nuevaFechaVencimiento,
    extensiones_count: Number(ticket.extensiones_count || 0) + 1,
    ultima_extension_en: ahora,
    actualizado_en: ahora,
    historial_eventos: anexarEventoHistorial(ticket, {
      tipo: 'extension',
      etapa: obtenerEtapaOperativaTicket(ticket),
      autor: 'Soporte',
      detalle: detalleEvento,
      fecha: ahora.toISOString()
    })
  };

  if (!normalizarFechaOpcional(ticket.primera_respuesta_en)) {
    cambios.primera_respuesta_en = ahora;
  }

  if (notaLimpia) {
    cambios.nota_resolucion = notaLimpia;
  }

  const res = await aplicarActualizacionTicket(ticket.ticket_id, cambios, serializarFechasISO);
  return {
    ...res,
    extension: validacion
  };
}

/**
 * Lee las plantillas de respuesta rápida (personalizadas o por defecto).
 *
 * @returns {Array<{ id: string, titulo: string, texto: string }>}
 */
export function obtenerPlantillasRespuesta() {
  try {
    const crudo = globalThis.localStorage.getItem(CLAVE_PLANTILLAS_LOCAL);
    if (crudo) {
      const parsed = JSON.parse(crudo);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed.filter((p) => p && typeof p.titulo === 'string' && typeof p.texto === 'string');
      }
    }
  } catch {
    // fallback a plantillas por defecto
  }
  return PLANTILLAS_RESPUESTA_DEFECTO.map((p) => ({ ...p }));
}

export function guardarPlantillasRespuesta(lista) {
  const limpias = Array.isArray(lista)
    ? lista
        .map((p, idx) => ({
          id: p?.id || `tpl-${Date.now()}-${idx}`,
          titulo: String(p?.titulo || '').trim(),
          texto: String(p?.texto || '').trim()
        }))
        .filter((p) => p.titulo && p.texto)
    : [];
  globalThis.localStorage.setItem(CLAVE_PLANTILLAS_LOCAL, JSON.stringify(limpias));
  return limpias;
}

export function restablecerPlantillasPorDefecto() {
  globalThis.localStorage.removeItem(CLAVE_PLANTILLAS_LOCAL);
  return obtenerPlantillasRespuesta();
}
