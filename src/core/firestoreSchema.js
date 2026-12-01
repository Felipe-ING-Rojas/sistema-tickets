/**
 * Definición formal del esquema de Cloud Firestore para `usuarios` y `tickets`.
 * Provee constructores normalizados para crear documentos consistentes tanto online
 * como en cola offline.
 */

import {
  ESTADOS_TICKET,
  ESTADOS_VALIDOS,
  ETAPAS_KANBAN,
  PRIORIDADES_TICKET,
  PRIORIDADES_VALIDAS,
  calcularFechasInicialesTicket,
  esCodigoUsuarioValido,
  generarCodigoUsuario,
  validarRegistroUsuario
} from '../modules/tickets/ticketRules.js';

export const ESQUEMA_COLECCIONES = Object.freeze({
  usuarios: {
    idDocumento: 'user_id (USR-XXXXXX)',
    campos: {
      user_id: 'string (^USR-[A-Z0-9]{6}$)',
      nombre_apellido: 'string (texto libre no vacío)',
      area_trabajo: 'string (texto libre no vacío, sin listas predefinidas)',
      password_hash: 'string (SHA-256 con sal)',
      password_salt: 'string (hexadecimal aleatorio)',
      password_actualizada_en: 'Timestamp | null',
      creado_en: 'Timestamp',
      actualizado_en: 'Timestamp'
    }
  },
  configuracion: {
    idDocumento: 'admin',
    campos: {
      password_hash: 'string (SHA-256 con sal)',
      password_salt: 'string (hexadecimal aleatorio)',
      actualizado_en: 'Timestamp'
    }
  },
  tickets: {
    idDocumento: 'auto-ID de Firestore',
    campos: {
      ticket_id: 'string (espejo del ID de documento)',
      user_id: 'string (USR-XXXXXX)',
      nombre_apellido: 'string',
      area_trabajo: 'string',
      titulo: 'string',
      descripcion: 'string',
      prioridad: `string (${PRIORIDADES_VALIDAS.join(' | ')})`,
      estado: `string (${ESTADOS_VALIDOS.join(' | ')})`,
      creado_en: 'Timestamp',
      vence_en: 'Timestamp (creado_en + 24h, extensible hasta limite_maximo_en)',
      limite_maximo_en: 'Timestamp (creado_en + 48h, inmutable)',
      extensiones_count: 'number (>= 0)',
      ultima_extension_en: 'Timestamp | null',
      primera_respuesta_en: 'Timestamp | null',
      resuelto_en: 'Timestamp | null',
      nota_resolucion: 'string | null',
      actualizado_en: 'Timestamp'
    }
  }
});

/**
 * Construye el payload inicial para guardar un usuario en la colección `usuarios`.
 *
 * @param {{ user_id?: string, nombre_apellido: string, area_trabajo: string }} datos
 * @param {Date} [ahora=new Date()]
 * @param {(fecha: Date) => any} [convertirTimestamp=(d) => d]
 */
export function construirDocumentoUsuario(datos, ahora = new Date(), convertirTimestamp = (d) => d) {
  const validacion = validarRegistroUsuario(datos);
  if (!validacion.valido) {
    throw new Error(validacion.errores.join(' '));
  }

  const userId = datos.user_id ? String(datos.user_id).trim().toUpperCase() : generarCodigoUsuario();
  if (!esCodigoUsuarioValido(userId)) {
    throw new Error(`Código de usuario inválido: ${userId}. Debe cumplir USR-XXXXXX.`);
  }

  const marcaTiempo = convertirTimestamp(ahora);

  const doc = {
    user_id: userId,
    nombre_apellido: validacion.datosLimpios.nombre_apellido,
    area_trabajo: validacion.datosLimpios.area_trabajo,
    creado_en: marcaTiempo,
    actualizado_en: marcaTiempo
  };

  if (datos.password_hash && datos.password_salt) {
    doc.password_hash = String(datos.password_hash);
    doc.password_salt = String(datos.password_salt);
    doc.password_actualizada_en = marcaTiempo;
  }

  return doc;
}

/**
 * Construye el payload inicial para crear un ticket en la colección `tickets`.
 * Todo ticket nace obligatoriamente con estado `pendiente`, `vence_en = creado_en + 24h`
 * y `limite_maximo_en = creado_en + 48h`.
 *
 * @param {{
 *   ticket_id: string,
 *   usuario: { user_id: string, nombre_apellido: string, area_trabajo: string },
 *   titulo: string,
 *   descripcion: string,
 *   prioridad?: string
 * }} params
 * @param {Date} [ahora=new Date()]
 * @param {(fecha: Date) => any} [convertirTimestamp=(d) => d]
 */
export function construirDocumentoTicket(
  {
    ticket_id,
    usuario,
    titulo,
    descripcion,
    prioridad = PRIORIDADES_TICKET.NORMAL,
    equipoId = null,
    equipoCodigo = null,
    equipoResumen = null
  },
  ahora = new Date(),
  convertirTimestamp = (d) => d
) {
  if (!ticket_id || typeof ticket_id !== 'string') {
    throw new Error('ticket_id es obligatorio.');
  }

  if (!usuario || !esCodigoUsuarioValido(usuario.user_id)) {
    throw new Error('El ticket debe asociarse a un usuario válido con formato USR-XXXXXX.');
  }

  const validacionUsuario = validarRegistroUsuario(usuario);
  if (!validacionUsuario.valido) {
    throw new Error(`Perfil de usuario incompleto: ${validacionUsuario.errores.join(' ')}`);
  }

  const tituloLimpio = typeof titulo === 'string' ? titulo.trim() : '';
  const descripcionLimpia = typeof descripcion === 'string' ? descripcion.trim() : '';
  const prioridadLimpia = typeof prioridad === 'string' ? prioridad.trim().toLowerCase() : '';

  if (!tituloLimpio) {
    throw new Error('El título del ticket es obligatorio.');
  }
  if (!descripcionLimpia) {
    throw new Error('La descripción del ticket es obligatoria.');
  }
  if (!PRIORIDADES_VALIDAS.includes(prioridadLimpia)) {
    throw new Error(`Prioridad inválida: ${prioridad}. Valores permitidos: ${PRIORIDADES_VALIDAS.join(', ')}.`);
  }

  const fechas = calcularFechasInicialesTicket(ahora);

  return {
    ticket_id,
    user_id: usuario.user_id,
    nombre_apellido: validacionUsuario.datosLimpios.nombre_apellido,
    area_trabajo: validacionUsuario.datosLimpios.area_trabajo,
    titulo: tituloLimpio,
    descripcion: descripcionLimpia,
    prioridad: prioridadLimpia,
    estado: ESTADOS_TICKET.PENDIENTE,
    etapa_operativa: ETAPAS_KANBAN.ABIERTO,
    creado_en: convertirTimestamp(fechas.creado_en),
    vence_en: convertirTimestamp(fechas.vence_en),
    limite_maximo_en: convertirTimestamp(fechas.limite_maximo_en),
    extensiones_count: 0,
    ultima_extension_en: null,
    primera_respuesta_en: null,
    resuelto_en: null,
    nota_resolucion: null,
    equipoId: equipoId ? String(equipoId).trim() : null,
    equipoCodigo: equipoCodigo ? String(equipoCodigo).trim() : null,
    equipoResumen: equipoResumen ? String(equipoResumen).trim() : null,
    historial_eventos: [
      {
        tipo: 'creacion',
        etapa: ETAPAS_KANBAN.ABIERTO,
        autor: validacionUsuario.datosLimpios.nombre_apellido,
        detalle: 'Ticket creado en portal de clientes.',
        fecha: fechas.creado_en.toISOString()
      }
    ],
    actualizado_en: convertirTimestamp(fechas.creado_en)
  };
}
