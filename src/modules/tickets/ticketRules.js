/**
 * Módulo puro de reglas de negocio y cálculos de fechas para el Sistema de Tickets.
 *
 * Todas las operaciones de calendario (día actual 00:00–23:59 y mes calendario)
 * se ejecutan estrictamente en la zona horaria `America/Santiago`, independientemente
 * de la configuración regional del dispositivo donde se ejecute la aplicación.
 */

export const ZONA_HORARIA_OBJETIVO = 'America/Santiago';

export const ESTADOS_TICKET = Object.freeze({
  PENDIENTE: 'pendiente',
  RESUELTO: 'resuelto',
  RECHAZADO: 'rechazado',
  NULO: 'nulo'
});

export const ESTADOS_VALIDOS = Object.freeze(Object.values(ESTADOS_TICKET));

export const ESTADOS_CERRADOS = Object.freeze([
  ESTADOS_TICKET.RESUELTO,
  ESTADOS_TICKET.RECHAZADO,
  ESTADOS_TICKET.NULO
]);

export const PRIORIDADES_TICKET = Object.freeze({
  BAJA: 'baja',
  NORMAL: 'normal',
  ALTA: 'alta',
  URGENTE: 'urgente'
});

export const PRIORIDADES_VALIDAS = Object.freeze(Object.values(PRIORIDADES_TICKET));

export const HORAS_VENCIMIENTO_INICIAL = 24;
export const HORAS_LIMITE_MAXIMO = 48;
export const LONGITUD_MINIMA_PASSWORD = 6;
export const MS_POR_MINUTO = 60 * 1000;
export const MS_POR_HORA = 60 * MS_POR_MINUTO;

const REGEX_CODIGO_USUARIO = /^USR-[A-Z0-9]{6}$/;
const ALFABETO_CODIGO = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';

const FORMATEADOR_SANTIAGO = new Intl.DateTimeFormat('en-CA', {
  timeZone: ZONA_HORARIA_OBJETIVO,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23'
});

/**
 * Convierte fechas nativas, Timestamps de Firestore (SDK cliente/admin),
 * objetos `{ seconds, nanoseconds }`, strings ISO o epoch ms a `Date`.
 *
 * @param {Date|object|string|number|null|undefined} valor
 * @returns {Date|null}
 */
export function normalizarFechaOpcional(valor) {
  if (valor === null || valor === undefined || valor === '') {
    return null;
  }

  if (valor instanceof Date) {
    return Number.isNaN(valor.getTime()) ? null : new Date(valor.getTime());
  }

  if (typeof valor === 'object') {
    if (typeof valor.toDate === 'function') {
      const convertida = valor.toDate();
      return convertida instanceof Date && !Number.isNaN(convertida.getTime())
        ? convertida
        : null;
    }

    const segundos = valor.seconds ?? valor._seconds;
    const nanosegundos = valor.nanoseconds ?? valor._nanoseconds ?? 0;
    if (typeof segundos === 'number' && Number.isFinite(segundos)) {
      const ms = segundos * 1000 + Math.floor(nanosegundos / 1e6);
      const fecha = new Date(ms);
      return Number.isNaN(fecha.getTime()) ? null : fecha;
    }
  }

  if (typeof valor === 'number' || typeof valor === 'string') {
    const fecha = new Date(valor);
    return Number.isNaN(fecha.getTime()) ? null : fecha;
  }

  return null;
}

/**
 * Normaliza un valor de fecha y lanza un error explícito si no es válido.
 *
 * @param {Date|object|string|number} valor
 * @param {string} [nombreCampo='fecha']
 * @returns {Date}
 */
export function normalizarFecha(valor, nombreCampo = 'fecha') {
  const fecha = normalizarFechaOpcional(valor);
  if (!fecha) {
    throw new TypeError(`El campo "${nombreCampo}" no contiene una fecha válida.`);
  }
  return fecha;
}

/**
 * Genera un código único de usuario con formato `USR-XXXXXX`
 * (6 caracteres alfanuméricos en mayúscula).
 *
 * @returns {string}
 */
export function generarCodigoUsuario() {
  let sufijo = '';

  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    const bytes = new Uint8Array(6);
    globalThis.crypto.getRandomValues(bytes);
    for (let i = 0; i < 6; i += 1) {
      sufijo += ALFABETO_CODIGO[bytes[i] % ALFABETO_CODIGO.length];
    }
  } else {
    for (let i = 0; i < 6; i += 1) {
      sufijo += ALFABETO_CODIGO[Math.floor(Math.random() * ALFABETO_CODIGO.length)];
    }
  }

  return `USR-${sufijo}`;
}

/**
 * Verifica que un código de usuario cumpla el formato `USR-XXXXXX`.
 *
 * @param {unknown} codigo
 * @returns {boolean}
 */
export function esCodigoUsuarioValido(codigo) {
  return typeof codigo === 'string' && REGEX_CODIGO_USUARIO.test(codigo);
}

/**
 * Valida los datos obligatorios del registro inicial local.
 * Ambos campos deben ser texto libre no vacío.
 *
 * @param {{ nombre_apellido?: unknown, area_trabajo?: unknown }} datos
 * @returns {{ valido: boolean, errores: string[], datosLimpios: { nombre_apellido: string, area_trabajo: string } }}
 */
export function validarRegistroUsuario(datos = {}) {
  const nombre = typeof datos.nombre_apellido === 'string' ? datos.nombre_apellido.trim() : '';
  const area = typeof datos.area_trabajo === 'string' ? datos.area_trabajo.trim() : '';
  const errores = [];

  if (!nombre) {
    errores.push('El campo nombre_apellido es obligatorio.');
  }
  if (!area) {
    errores.push('El campo area_trabajo es obligatorio.');
  }

  return {
    valido: errores.length === 0,
    errores,
    datosLimpios: {
      nombre_apellido: nombre,
      area_trabajo: area
    }
  };
}

/**
 * Valida una contraseña (mínimo 6 caracteres) y opcionalmente su confirmación.
 *
 * @param {unknown} password
 * @param {unknown} [confirmarPassword]
 * @returns {{ valido: boolean, errores: string[], password: string }}
 */
export function validarPassword(password, confirmarPassword) {
  const clave = typeof password === 'string' ? password : '';
  const errores = [];

  if (!clave.trim() || clave.length < LONGITUD_MINIMA_PASSWORD) {
    errores.push(`La contraseña debe tener al menos ${LONGITUD_MINIMA_PASSWORD} caracteres.`);
  }

  if (confirmarPassword !== undefined && clave !== String(confirmarPassword ?? '')) {
    errores.push('Las contraseñas no coinciden.');
  }

  return {
    valido: errores.length === 0,
    errores,
    password: clave
  };
}

/**
 * Extrae las componentes de fecha/hora de un instante en `America/Santiago`.
 *
 * @param {Date|object|string|number} [fecha=new Date()]
 * @returns {{ year: number, month: number, day: number, hour: number, minute: number, second: number }}
 */
export function obtenerPartesSantiago(fecha = new Date()) {
  const fechaValida = normalizarFecha(fecha, 'fecha');
  const partes = FORMATEADOR_SANTIAGO.formatToParts(fechaValida);
  const mapa = {};

  for (const parte of partes) {
    if (parte.type !== 'literal') {
      mapa[parte.type] = Number(parte.value);
    }
  }

  return {
    year: mapa.year,
    month: mapa.month,
    day: mapa.day,
    hour: mapa.hour === 24 ? 0 : mapa.hour,
    minute: mapa.minute,
    second: mapa.second
  };
}

function pad2(numero) {
  return String(numero).padStart(2, '0');
}

/**
 * Retorna la clave calendario `YYYY-MM-DD` en `America/Santiago`.
 *
 * @param {Date|object|string|number} [fecha=new Date()]
 * @returns {string}
 */
export function obtenerClaveDiaSantiago(fecha = new Date()) {
  const { year, month, day } = obtenerPartesSantiago(fecha);
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

/**
 * Retorna la clave mensual `YYYY-MM` en `America/Santiago`.
 *
 * @param {Date|object|string|number} [fecha=new Date()]
 * @returns {string}
 */
export function obtenerClaveMesSantiago(fecha = new Date()) {
  const { year, month } = obtenerPartesSantiago(fecha);
  return `${year}-${pad2(month)}`;
}

/**
 * Convierte una hora local de pared en `America/Santiago` al instante UTC `Date` exacto.
 * Maneja los casos de transición DST (adelanto de 00:00 a 01:00 en Chile).
 *
 * @param {number} year
 * @param {number} month
 * @param {number} day
 * @param {number} [hour=0]
 * @param {number} [minute=0]
 * @param {number} [second=0]
 * @param {number} [ms=0]
 * @returns {Date}
 */
export function construirFechaEnSantiago(
  year,
  month,
  day,
  hour = 0,
  minute = 0,
  second = 0,
  ms = 0
) {
  const objetivoWallMs = Date.UTC(year, month - 1, day, hour, minute, second, 0);
  // Estimación inicial con desplazamiento estándar aproximado de Chile (+3h respecto a UTC)
  let t = objetivoWallMs + 3 * MS_POR_HORA;

  for (let i = 0; i < 3; i += 1) {
    const p = obtenerPartesSantiago(new Date(t));
    const actualWallMs = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second, 0);
    const diff = objetivoWallMs - actualWallMs;
    if (diff === 0) {
      return new Date(t + ms);
    }
    t += diff;
  }

  // Si estamos en un salto de verano (00:00 -> 01:00 no existe), garantizamos permanecer en el día objetivo.
  const claveObjetivo = `${year}-${pad2(month)}-${pad2(day)}`;
  if (obtenerClaveDiaSantiago(new Date(t)) < claveObjetivo) {
    t += MS_POR_HORA;
  }

  return new Date(t + ms);
}

function obtenerInicioDiaPorComponentes(year, month, day) {
  return construirFechaEnSantiago(year, month, day, 0, 0, 0, 0);
}

/**
 * Calcula los límites exactos `00:00:00.000` a `23:59:59.999` del día calendario
 * correspondiente a `fecha` en `America/Santiago`.
 *
 * @param {Date|object|string|number} [fecha=new Date()]
 * @returns {{ fechaClave: string, year: number, month: number, day: number, inicioDia: Date, finDia: Date }}
 */
export function obtenerRangoDiaSantiago(fecha = new Date()) {
  const { year, month, day } = obtenerPartesSantiago(fecha);
  const inicioDia = obtenerInicioDiaPorComponentes(year, month, day);
  const siguiente = new Date(Date.UTC(year, month - 1, day + 1));
  const inicioDiaSiguiente = obtenerInicioDiaPorComponentes(
    siguiente.getUTCFullYear(),
    siguiente.getUTCMonth() + 1,
    siguiente.getUTCDate()
  );
  const finDia = new Date(inicioDiaSiguiente.getTime() - 1);

  return {
    fechaClave: `${year}-${pad2(month)}-${pad2(day)}`,
    year,
    month,
    day,
    inicioDia,
    finDia
  };
}

/**
 * Calcula los límites exactos del mes calendario en `America/Santiago`.
 *
 * @param {Date|object|string|number} [fecha=new Date()]
 * @returns {{ mesClave: string, year: number, month: number, inicioMes: Date, finMes: Date }}
 */
export function obtenerRangoMesSantiago(fecha = new Date()) {
  const { year, month } = obtenerPartesSantiago(fecha);
  const inicioMes = obtenerInicioDiaPorComponentes(year, month, 1);

  const siguienteAnio = month === 12 ? year + 1 : year;
  const siguienteMes = month === 12 ? 1 : month + 1;
  const inicioMesSiguiente = obtenerInicioDiaPorComponentes(siguienteAnio, siguienteMes, 1);
  const finMes = new Date(inicioMesSiguiente.getTime() - 1);

  return {
    mesClave: `${year}-${pad2(month)}`,
    year,
    month,
    inicioMes,
    finMes
  };
}

/**
 * Calcula los timestamps iniciales de un ticket al crearse:
 * - `vence_en = creado_en + 24 horas`
 * - `limite_maximo_en = creado_en + 48 horas`
 *
 * @param {Date|object|string|number} [creadoEn=new Date()]
 * @returns {{ creado_en: Date, vence_en: Date, limite_maximo_en: Date }}
 */
export function calcularFechasInicialesTicket(creadoEn = new Date()) {
  const creado = normalizarFecha(creadoEn, 'creado_en');
  return {
    creado_en: creado,
    vence_en: new Date(creado.getTime() + HORAS_VENCIMIENTO_INICIAL * MS_POR_HORA),
    limite_maximo_en: new Date(creado.getTime() + HORAS_LIMITE_MAXIMO * MS_POR_HORA)
  };
}

/**
 * Obtiene el tope máximo absoluto de un ticket (siempre <= creado_en + 48 horas).
 *
 * @param {object} ticket
 * @returns {Date}
 */
export function obtenerLimiteMaximoTicket(ticket) {
  const creado = normalizarFecha(ticket?.creado_en, 'creado_en');
  const techoEstricto = new Date(creado.getTime() + HORAS_LIMITE_MAXIMO * MS_POR_HORA);
  const limiteGuardado = normalizarFechaOpcional(ticket?.limite_maximo_en);

  if (limiteGuardado && limiteGuardado.getTime() < techoEstricto.getTime()) {
    return limiteGuardado;
  }
  return techoEstricto;
}

/**
 * Obtiene la fecha de vencimiento vigente del ticket (fallback a creado_en + 24h).
 *
 * @param {object} ticket
 * @returns {Date}
 */
export function obtenerVencimientoTicket(ticket) {
  const venceGuardado = normalizarFechaOpcional(ticket?.vence_en);
  if (venceGuardado) {
    return venceGuardado;
  }
  const creado = normalizarFecha(ticket?.creado_en, 'creado_en');
  return new Date(creado.getTime() + HORAS_VENCIMIENTO_INICIAL * MS_POR_HORA);
}

/**
 * Determina si un ticket fue creado en el día calendario actual (`00:00` a `23:59` en `America/Santiago`).
 *
 * @param {object} ticket
 * @param {Date|object|string|number} [ahora=new Date()]
 * @returns {boolean}
 */
export function esTicketDeHoy(ticket, ahora = new Date()) {
  const creado = normalizarFechaOpcional(ticket?.creado_en);
  if (!creado) {
    return false;
  }
  const ahoraValida = normalizarFecha(ahora, 'ahora');
  return obtenerClaveDiaSantiago(creado) === obtenerClaveDiaSantiago(ahoraValida);
}

/**
 * Regla de Dashboard — Tickets Nuevos:
 * Únicamente tickets creados en el día calendario actual con estado `pendiente`.
 *
 * @param {object} ticket
 * @param {Date|object|string|number} [ahora=new Date()]
 * @returns {boolean}
 */
export function esTicketNuevoDeHoy(ticket, ahora = new Date()) {
  return ticket?.estado === ESTADOS_TICKET.PENDIENTE && esTicketDeHoy(ticket, ahora);
}

/**
 * Regla de Dashboard — Tickets Pendientes (días anteriores):
 * Tickets de días calendario anteriores (antes de las 00:00 de hoy en `America/Santiago`)
 * cuyo estado siga siendo `pendiente`.
 *
 * @param {object} ticket
 * @param {Date|object|string|number} [ahora=new Date()]
 * @returns {boolean}
 */
export function esTicketPendienteDiaAnterior(ticket, ahora = new Date()) {
  if (ticket?.estado !== ESTADOS_TICKET.PENDIENTE) {
    return false;
  }
  const creado = normalizarFechaOpcional(ticket?.creado_en);
  if (!creado) {
    return false;
  }
  const { inicioDia } = obtenerRangoDiaSantiago(ahora);
  return creado.getTime() < inicioDia.getTime();
}

/**
 * Regla de 24 horas:
 * Si `ahora > vence_en` y `estado === 'pendiente'`, el ticket está vencido (> 24 h).
 *
 * @param {object} ticket
 * @param {Date|object|string|number} [ahora=new Date()]
 * @returns {boolean}
 */
export function estaVencido24h(ticket, ahora = new Date()) {
  if (ticket?.estado !== ESTADOS_TICKET.PENDIENTE) {
    return false;
  }
  const ahoraValida = normalizarFecha(ahora, 'ahora');
  const venceEn = obtenerVencimientoTicket(ticket);
  return ahoraValida.getTime() > venceEn.getTime();
}

/**
 * Evalúa el estado completo de plazos, vencimiento y elegibilidad de extensión de un ticket.
 *
 * @param {object} ticket
 * @param {Date|object|string|number} [ahora=new Date()]
 * @returns {{
 *   esPendiente: boolean,
 *   esDeHoy: boolean,
 *   esPendienteDiaAnterior: boolean,
 *   estaVencido24h: boolean,
 *   alcanzoLimite48h: boolean,
 *   puedeExtender: boolean,
 *   creadoEn: Date,
 *   venceEn: Date,
 *   limiteMaximoEn: Date,
 *   horasTranscurridasDesdeCreacion: number,
 *   horasRestantesParaVencer: number,
 *   horasVencido: number,
 *   horasExtensionDisponibles: number
 * }}
 */
export function evaluarEstadoPlazoTicket(ticket, ahora = new Date()) {
  const ahoraValida = normalizarFecha(ahora, 'ahora');
  const creadoEn = normalizarFecha(ticket?.creado_en, 'creado_en');
  const venceEn = obtenerVencimientoTicket(ticket);
  const limiteMaximoEn = obtenerLimiteMaximoTicket(ticket);

  const esPendiente = ticket?.estado === ESTADOS_TICKET.PENDIENTE;
  const ahoraMs = ahoraValida.getTime();
  const venceMs = venceEn.getTime();
  const limiteMs = limiteMaximoEn.getTime();
  const creadoMs = creadoEn.getTime();

  const vencido = esPendiente && ahoraMs > venceMs;
  const alcanzoTopePorVencimiento = venceMs >= limiteMs;
  const superoTopePorReloj = ahoraMs >= limiteMs;
  const alcanzoLimite48h = alcanzoTopePorVencimiento || superoTopePorReloj;
  const puedeExtender = esPendiente && !alcanzoLimite48h;

  const horasTranscurridasDesdeCreacion = Math.max(0, (ahoraMs - creadoMs) / MS_POR_HORA);
  const horasRestantesParaVencer = (venceMs - ahoraMs) / MS_POR_HORA;
  const horasVencido = vencido ? (ahoraMs - venceMs) / MS_POR_HORA : 0;
  const horasExtensionDisponibles = puedeExtender
    ? Math.max(0, (limiteMs - Math.max(venceMs, ahoraMs)) / MS_POR_HORA)
    : 0;

  return {
    esPendiente,
    esDeHoy: esTicketDeHoy(ticket, ahoraValida),
    esPendienteDiaAnterior: esTicketPendienteDiaAnterior(ticket, ahoraValida),
    estaVencido24h: vencido,
    alcanzoLimite48h,
    puedeExtender,
    creadoEn,
    venceEn,
    limiteMaximoEn,
    horasTranscurridasDesdeCreacion,
    horasRestantesParaVencer,
    horasVencido,
    horasExtensionDisponibles
  };
}

/**
 * Calcula y valida una extensión de plazo aplicando el tope estricto de 48 horas
 * desde `creado_en`. Si el ticket ya alcanzó las 48 h, bloquea la extensión.
 *
 * @param {object} ticket
 * @param {{
 *   horasExtension?: number,
 *   nuevaFechaVencimiento?: Date|object|string|number,
 *   ajustarAlTope?: boolean,
 *   desdeVencimientoActual?: boolean
 * }} [opciones={}]
 * @param {Date|object|string|number} [ahora=new Date()]
 * @returns {{
 *   valido: boolean,
 *   codigo: string,
 *   mensaje: string,
 *   nuevaFechaVencimiento: Date|null,
 *   limiteMaximoEn: Date,
 *   fueAjustadaAlTope: boolean,
 *   horasExtensionAplicadas: number,
 *   horasDisponiblesRestantes: number
 * }}
 */
export function calcularExtensionPlazo(ticket, opciones = {}, ahora = new Date()) {
  const ahoraValida = normalizarFecha(ahora, 'ahora');
  const estado = evaluarEstadoPlazoTicket(ticket, ahoraValida);
  const { venceEn, limiteMaximoEn } = estado;

  if (!estado.esPendiente) {
    return {
      valido: false,
      codigo: 'TICKET_NO_PENDIENTE',
      mensaje: 'Solo se puede extender el plazo de tickets en estado pendiente.',
      nuevaFechaVencimiento: null,
      limiteMaximoEn,
      fueAjustadaAlTope: false,
      horasExtensionAplicadas: 0,
      horasDisponiblesRestantes: 0
    };
  }

  if (estado.alcanzoLimite48h) {
    return {
      valido: false,
      codigo: 'LIMITE_48H_ALCANZADO',
      mensaje: 'El ticket ya alcanzó el límite máximo de 48 horas desde su creación; la extensión está deshabilitada.',
      nuevaFechaVencimiento: null,
      limiteMaximoEn,
      fueAjustadaAlTope: false,
      horasExtensionAplicadas: 0,
      horasDisponiblesRestantes: 0
    };
  }

  const {
    horasExtension,
    nuevaFechaVencimiento,
    ajustarAlTope = false,
    desdeVencimientoActual = false
  } = opciones;

  let fechaCandidata = null;

  if (nuevaFechaVencimiento !== undefined && nuevaFechaVencimiento !== null) {
    fechaCandidata = normalizarFechaOpcional(nuevaFechaVencimiento);
    if (!fechaCandidata) {
      return {
        valido: false,
        codigo: 'FECHA_INVALIDA',
        mensaje: 'La nueva fecha de vencimiento proporcionada no es válida.',
        nuevaFechaVencimiento: null,
        limiteMaximoEn,
        fueAjustadaAlTope: false,
        horasExtensionAplicadas: 0,
        horasDisponiblesRestantes: estado.horasExtensionDisponibles
      };
    }
  } else if (typeof horasExtension === 'number' && Number.isFinite(horasExtension) && horasExtension > 0) {
    const baseMs = desdeVencimientoActual
      ? venceEn.getTime()
      : Math.max(venceEn.getTime(), ahoraValida.getTime());
    fechaCandidata = new Date(baseMs + horasExtension * MS_POR_HORA);
  } else {
    return {
      valido: false,
      codigo: 'PARAMETRO_EXTENSION_INVALIDO',
      mensaje: 'Debes indicar horasExtension (> 0) o una nuevaFechaVencimiento válida.',
      nuevaFechaVencimiento: null,
      limiteMaximoEn,
      fueAjustadaAlTope: false,
      horasExtensionAplicadas: 0,
      horasDisponiblesRestantes: estado.horasExtensionDisponibles
    };
  }

  if (fechaCandidata.getTime() <= venceEn.getTime()) {
    return {
      valido: false,
      codigo: 'FECHA_NO_POSTERIOR',
      mensaje: 'La nueva fecha de vencimiento debe ser posterior al vencimiento actual.',
      nuevaFechaVencimiento: null,
      limiteMaximoEn,
      fueAjustadaAlTope: false,
      horasExtensionAplicadas: 0,
      horasDisponiblesRestantes: estado.horasExtensionDisponibles
    };
  }

  let fueAjustadaAlTope = false;
  let fechaFinal = fechaCandidata;

  if (fechaCandidata.getTime() > limiteMaximoEn.getTime()) {
    if (!ajustarAlTope) {
      return {
        valido: false,
        codigo: 'EXCEDE_LIMITE_48H',
        mensaje: 'La extensión solicitada supera el límite estricto de 48 horas desde la creación del ticket.',
        nuevaFechaVencimiento: null,
        limiteMaximoEn,
        fueAjustadaAlTope: false,
        horasExtensionAplicadas: 0,
        horasDisponiblesRestantes: estado.horasExtensionDisponibles
      };
    }

    fechaFinal = new Date(limiteMaximoEn.getTime());
    fueAjustadaAlTope = true;
  }

  const horasExtensionAplicadas = (fechaFinal.getTime() - venceEn.getTime()) / MS_POR_HORA;
  const horasDisponiblesRestantes = Math.max(
    0,
    (limiteMaximoEn.getTime() - fechaFinal.getTime()) / MS_POR_HORA
  );

  return {
    valido: true,
    codigo: 'OK',
    mensaje: fueAjustadaAlTope
      ? 'Extensión ajustada al tope máximo permitido de 48 horas desde la creación.'
      : 'Extensión válida dentro del límite de 48 horas.',
    nuevaFechaVencimiento: fechaFinal,
    limiteMaximoEn,
    fueAjustadaAlTope,
    horasExtensionAplicadas,
    horasDisponiblesRestantes
  };
}

/**
 * Clasifica la lista completa de tickets para las vistas del Dashboard de Soporte:
 * - `nuevosHoy`: creados hoy (`00:00`–`23:59` Santiago) y `pendiente`
 * - `pendientesAnteriores`: días previos y aún `pendiente`
 * - `vencidos24h`: todos los `pendiente` con `ahora > vence_en` (alerta prioritaria)
 * - `pendientesTotales`: todos los `pendiente`
 * - `historial`: tickets cerrados (`resuelto`, `rechazado`, `nulo`)
 *
 * @param {Array<object>} [tickets=[]]
 * @param {Date|object|string|number} [ahora=new Date()]
 */
export function clasificarTicketsSoporte(tickets = [], ahora = new Date()) {
  const ahoraValida = normalizarFecha(ahora, 'ahora');
  const nuevosHoy = [];
  const pendientesAnteriores = [];
  const vencidos24h = [];
  const pendientesTotales = [];
  const historial = [];

  for (const ticket of tickets) {
    if (ticket?.estado === ESTADOS_TICKET.PENDIENTE) {
      pendientesTotales.push(ticket);

      if (esTicketDeHoy(ticket, ahoraValida)) {
        nuevosHoy.push(ticket);
      } else if (esTicketPendienteDiaAnterior(ticket, ahoraValida)) {
        pendientesAnteriores.push(ticket);
      }

      if (estaVencido24h(ticket, ahoraValida)) {
        vencidos24h.push(ticket);
      }
    } else if (ESTADOS_CERRADOS.includes(ticket?.estado)) {
      historial.push(ticket);
    }
  }

  const compararPorCreacionDesc = (a, b) =>
    (normalizarFechaOpcional(b?.creado_en)?.getTime() ?? 0) -
    (normalizarFechaOpcional(a?.creado_en)?.getTime() ?? 0);

  const compararPorVencimientoAsc = (a, b) =>
    (normalizarFechaOpcional(a?.vence_en)?.getTime() ?? 0) -
    (normalizarFechaOpcional(b?.vence_en)?.getTime() ?? 0);

  nuevosHoy.sort(compararPorCreacionDesc);
  pendientesAnteriores.sort(compararPorVencimientoAsc);
  vencidos24h.sort(compararPorVencimientoAsc);
  pendientesTotales.sort(compararPorVencimientoAsc);
  historial.sort(compararPorCreacionDesc);

  return {
    nuevosHoy,
    pendientesAnteriores,
    vencidos24h,
    pendientesTotales,
    historial
  };
}

/**
 * Formatea una duración en milisegundos para mostrar en tarjetas del Home.
 *
 * @param {number|null|undefined} duracionMs
 * @returns {string}
 */
export function formatearDuracion(duracionMs) {
  if (duracionMs === null || duracionMs === undefined || !Number.isFinite(duracionMs) || duracionMs < 0) {
    return 'Sin datos';
  }

  const totalMinutos = Math.round(duracionMs / MS_POR_MINUTO);
  if (totalMinutos < 60) {
    return `${totalMinutos} min`;
  }

  const totalHoras = Math.floor(totalMinutos / 60);
  const minutosRestantes = totalMinutos % 60;

  if (totalHoras < 24) {
    return minutosRestantes > 0 ? `${totalHoras} h ${minutosRestantes} min` : `${totalHoras} h`;
  }

  const dias = Math.floor(totalHoras / 24);
  const horasRestantes = totalHoras % 24;
  return horasRestantes > 0 ? `${dias} d ${horasRestantes} h` : `${dias} d`;
}

/**
 * Formatea una duración en milisegundos expresada estrictamente en horas y minutos
 * (ej. `26 h 15 min`, `45 min`).
 *
 * @param {number|null|undefined} duracionMs
 * @returns {string}
 */
export function formatearHorasMinutos(duracionMs) {
  if (duracionMs === null || duracionMs === undefined || !Number.isFinite(duracionMs) || duracionMs < 0) {
    return 'Sin datos';
  }

  const totalMinutos = Math.round(duracionMs / MS_POR_MINUTO);
  if (totalMinutos < 60) {
    return `${totalMinutos} min`;
  }

  const horas = Math.floor(totalMinutos / 60);
  const minutos = totalMinutos % 60;
  return minutos > 0 ? `${horas} h ${minutos} min` : `${horas} h`;
}

function estaDentroDelRango(fecha, inicio, fin) {
  if (!fecha) {
    return false;
  }
  const t = fecha.getTime();
  return t >= inicio.getTime() && t <= fin.getTime();
}

/**
 * Calcula las métricas del Home del Dashboard de Soporte para el mes calendario actual
 * en `America/Santiago`:
 * - Resueltos del mes actual
 * - Pendientes totales (y desglose hoy / días anteriores)
 * - Vencidos (> 24 h)
 * - Nulos y rechazados (mes actual y total histórico)
 * - Tiempo promedio de respuesta y de resolución (sobre tickets del mes actual)
 *
 * @param {Array<object>} [tickets=[]]
 * @param {Date|object|string|number} [ahora=new Date()]
 */
export function calcularMetricasMensuales(tickets = [], ahora = new Date()) {
  const ahoraValida = normalizarFecha(ahora, 'ahora');
  const periodo = obtenerRangoMesSantiago(ahoraValida);
  const clasificacion = clasificarTicketsSoporte(tickets, ahoraValida);

  let resueltosMesActual = 0;
  let nulosMesActual = 0;
  let nulosTotales = 0;
  let rechazadosMesActual = 0;
  let rechazadosTotales = 0;
  let totalCreadosMesActual = 0;

  let sumaResolucionMs = 0;
  let muestrasResolucion = 0;
  let resueltosDentro24h = 0;
  let sumaRespuestaMs = 0;
  let muestrasRespuesta = 0;
  const mapaAreas = new Map();

  const registrarEnArea = (ticket, estadoKey) => {
    const crudo = typeof ticket?.area_trabajo === 'string' ? ticket.area_trabajo.trim() : '';
    const etiqueta = crudo || 'Sin área';
    const clave = etiqueta.toLowerCase();

    if (!mapaAreas.has(clave)) {
      mapaAreas.set(clave, {
        area: etiqueta,
        total: 0,
        pendiente: 0,
        resuelto: 0,
        rechazado: 0,
        nulo: 0
      });
    }

    const entrada = mapaAreas.get(clave);
    entrada.total += 1;
    if (Object.hasOwn(entrada, estadoKey)) {
      entrada[estadoKey] += 1;
    }
  };

  for (const ticket of tickets) {
    const creadoEn = normalizarFechaOpcional(ticket?.creado_en);
    const resueltoEn = normalizarFechaOpcional(ticket?.resuelto_en);
    const actualizadoEn = normalizarFechaOpcional(ticket?.actualizado_en);
    const primeraRespuestaEn = normalizarFechaOpcional(ticket?.primera_respuesta_en);

    if (estaDentroDelRango(creadoEn, periodo.inicioMes, periodo.finMes)) {
      totalCreadosMesActual += 1;
    }

    const fechaCierre = resueltoEn ?? actualizadoEn ?? creadoEn;
    const cerradoEsteMes = estaDentroDelRango(fechaCierre, periodo.inicioMes, periodo.finMes);

    if (ticket?.estado === ESTADOS_TICKET.PENDIENTE) {
      registrarEnArea(ticket, ESTADOS_TICKET.PENDIENTE);
    } else if (ticket?.estado === ESTADOS_TICKET.RESUELTO && cerradoEsteMes) {
      resueltosMesActual += 1;
      registrarEnArea(ticket, ESTADOS_TICKET.RESUELTO);
      if (creadoEn && resueltoEn && resueltoEn.getTime() >= creadoEn.getTime()) {
        const duracionMs = resueltoEn.getTime() - creadoEn.getTime();
        sumaResolucionMs += duracionMs;
        muestrasResolucion += 1;
        if (duracionMs <= HORAS_VENCIMIENTO_INICIAL * MS_POR_HORA) {
          resueltosDentro24h += 1;
        }
      }
    } else if (ticket?.estado === ESTADOS_TICKET.RECHAZADO) {
      rechazadosTotales += 1;
      if (cerradoEsteMes) {
        rechazadosMesActual += 1;
        registrarEnArea(ticket, ESTADOS_TICKET.RECHAZADO);
      }
    } else if (ticket?.estado === ESTADOS_TICKET.NULO) {
      nulosTotales += 1;
      if (cerradoEsteMes) {
        nulosMesActual += 1;
        registrarEnArea(ticket, ESTADOS_TICKET.NULO);
      }
    }

    // Métrica de primera respuesta para tickets gestionados o creados en el mes actual
    const fechaRespuesta = primeraRespuestaEn ?? (ESTADOS_CERRADOS.includes(ticket?.estado) ? resueltoEn : null);
    if (
      creadoEn &&
      fechaRespuesta &&
      fechaRespuesta.getTime() >= creadoEn.getTime() &&
      (estaDentroDelRango(fechaRespuesta, periodo.inicioMes, periodo.finMes) ||
        estaDentroDelRango(creadoEn, periodo.inicioMes, periodo.finMes))
    ) {
      sumaRespuestaMs += fechaRespuesta.getTime() - creadoEn.getTime();
      muestrasRespuesta += 1;
    }
  }

  const tiempoPromedioResolucionMs = muestrasResolucion > 0
    ? Math.round(sumaResolucionMs / muestrasResolucion)
    : null;

  const tiempoPromedioRespuestaMs = muestrasRespuesta > 0
    ? Math.round(sumaRespuestaMs / muestrasRespuesta)
    : null;

  const porcentajeResueltos24h = muestrasResolucion > 0
    ? Number(((resueltosDentro24h / muestrasResolucion) * 100).toFixed(1))
    : null;

  const distribucionPorEstado = [
    { estado: ESTADOS_TICKET.PENDIENTE, etiqueta: 'Pendientes', cantidad: clasificacion.pendientesTotales.length },
    { estado: ESTADOS_TICKET.RESUELTO, etiqueta: 'Resueltos', cantidad: resueltosMesActual },
    { estado: ESTADOS_TICKET.RECHAZADO, etiqueta: 'Rechazados', cantidad: rechazadosMesActual },
    { estado: ESTADOS_TICKET.NULO, etiqueta: 'Nulos', cantidad: nulosMesActual }
  ];

  const distribucionPorArea = Array.from(mapaAreas.values()).sort((a, b) => {
    if (b.total !== a.total) return b.total - a.total;
    return a.area.localeCompare(b.area, 'es');
  });

  return {
    periodo,
    resueltosMesActual,
    pendientesTotales: clasificacion.pendientesTotales.length,
    pendientesHoy: clasificacion.nuevosHoy.length,
    pendientesDiasAnteriores: clasificacion.pendientesAnteriores.length,
    vencidos24h: clasificacion.vencidos24h.length,
    nulosMesActual,
    nulosTotales,
    rechazadosMesActual,
    rechazadosTotales,
    totalCreadosMesActual,
    muestrasResolucion,
    resueltosDentro24h,
    porcentajeResueltos24h,
    tiempoPromedioResolucionMs,
    tiempoPromedioResolucionHoras: tiempoPromedioResolucionMs !== null
      ? Number((tiempoPromedioResolucionMs / MS_POR_HORA).toFixed(2))
      : null,
    tiempoPromedioResolucionTexto: formatearDuracion(tiempoPromedioResolucionMs),
    tiempoPromedioResolucionHorasMinutos: formatearHorasMinutos(tiempoPromedioResolucionMs),
    muestrasRespuesta,
    tiempoPromedioRespuestaMs,
    tiempoPromedioRespuestaHoras: tiempoPromedioRespuestaMs !== null
      ? Number((tiempoPromedioRespuestaMs / MS_POR_HORA).toFixed(2))
      : null,
    tiempoPromedioRespuestaTexto: formatearDuracion(tiempoPromedioRespuestaMs),
    tiempoPromedioRespuestaHorasMinutos: formatearHorasMinutos(tiempoPromedioRespuestaMs),
    distribucionPorEstado,
    distribucionPorArea
  };
}

/**
 * Etapas operativas del tablero Kanban (compatibles con `estado` en Firestore:
 * `abierto`, `en_proceso` y `esperando_cliente` corresponden a `estado === 'pendiente'`,
 * mientras que `resuelto` corresponde a `estado === 'resuelto'`).
 */
export const ETAPAS_KANBAN = Object.freeze({
  ABIERTO: 'abierto',
  EN_PROCESO: 'en_proceso',
  ESPERANDO_CLIENTE: 'esperando_cliente',
  RESUELTO: 'resuelto'
});

export const ETAPAS_KANBAN_VALIDAS = Object.freeze(Object.values(ETAPAS_KANBAN));

export const ETIQUETAS_ETAPA_KANBAN = Object.freeze({
  [ETAPAS_KANBAN.ABIERTO]: 'Abierto',
  [ETAPAS_KANBAN.EN_PROCESO]: 'En Proceso',
  [ETAPAS_KANBAN.ESPERANDO_CLIENTE]: 'Esperando Cliente',
  [ETAPAS_KANBAN.RESUELTO]: 'Resuelto',
  [ESTADOS_TICKET.RECHAZADO]: 'Rechazado',
  [ESTADOS_TICKET.NULO]: 'Nulo'
});

/**
 * Determina la etapa operativa actual de un ticket para el tablero Kanban y badges semánticos.
 * Mantiene compatibilidad total con tickets creados antes de la Fase 1.
 *
 * @param {object} ticket
 * @returns {string}
 */
export function obtenerEtapaOperativaTicket(ticket) {
  const estado = ticket?.estado;
  if (estado === ESTADOS_TICKET.RESUELTO) {
    return ETAPAS_KANBAN.RESUELTO;
  }
  if (estado === ESTADOS_TICKET.RECHAZADO || estado === ESTADOS_TICKET.NULO) {
    return estado;
  }
  const etapaGuardada = typeof ticket?.etapa_operativa === 'string' ? ticket.etapa_operativa.trim() : '';
  if (
    etapaGuardada === ETAPAS_KANBAN.ABIERTO ||
    etapaGuardada === ETAPAS_KANBAN.EN_PROCESO ||
    etapaGuardada === ETAPAS_KANBAN.ESPERANDO_CLIENTE
  ) {
    return etapaGuardada;
  }
  return ETAPAS_KANBAN.ABIERTO;
}

/**
 * Retorna la etiqueta legible SaaS del estado/etapa de un ticket.
 *
 * @param {object} ticket
 * @returns {string}
 */
export function obtenerEtiquetaEstadoTicket(ticket) {
  const etapa = obtenerEtapaOperativaTicket(ticket);
  return ETIQUETAS_ETAPA_KANBAN[etapa] || 'Abierto';
}

function escaparCeldaCsv(valor, separador = ';') {
  const texto = String(valor ?? '');
  const requiereComillas =
    texto.includes(separador) ||
    texto.includes('"') ||
    texto.includes('\n') ||
    texto.includes('\r');
  if (!requiereComillas) {
    return texto;
  }
  return `"${texto.replace(/"/g, '""')}"`;
}

function formatearFechaCsvSantiago(valor) {
  const fecha = normalizarFechaOpcional(valor);
  if (!fecha) return '';
  return new Intl.DateTimeFormat('es-CL', {
    timeZone: ZONA_HORARIA_OBJETIVO,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23'
  }).format(fecha);
}

/**
 * Genera el contenido CSV compatible con Excel (UTF-8 con BOM y delimitador `;`)
 * a partir de una lista de tickets filtrados.
 *
 * @param {Array<object>} [tickets=[]]
 * @param {{ separador?: string, incluirBom?: boolean }} [opciones={}]
 * @returns {string}
 */
export function generarCsvTickets(tickets = [], opciones = {}) {
  const separador = opciones.separador || ';';
  const incluirBom = opciones.incluirBom !== false;

  const encabezados = [
    'ID Ticket',
    'Estado Base',
    'Etapa Operativa',
    'Prioridad',
    'Asunto',
    'Descripción',
    'Equipo Asociado',
    'Código Usuario',
    'Solicitante',
    'Área de Trabajo',
    'Creado en (Santiago)',
    'Vence en (Santiago)',
    'Límite Máximo 48h',
    'Resuelto en (Santiago)',
    'Extensiones',
    'Nota / Resolución'
  ];

  const filas = [encabezados.map((h) => escaparCeldaCsv(h, separador)).join(separador)];

  for (const t of tickets) {
    const fila = [
      t?.ticket_id || '',
      t?.estado || '',
      obtenerEtiquetaEstadoTicket(t),
      t?.prioridad || 'normal',
      t?.titulo || '',
      t?.descripcion || '',
      t?.equipoResumen || t?.equipoCodigo || '',
      t?.user_id || '',
      t?.nombre_apellido || '',
      t?.area_trabajo || '',
      formatearFechaCsvSantiago(t?.creado_en),
      formatearFechaCsvSantiago(t?.vence_en),
      formatearFechaCsvSantiago(t?.limite_maximo_en),
      formatearFechaCsvSantiago(t?.resuelto_en),
      Number(t?.extensiones_count || 0),
      t?.nota_resolucion || ''
    ];
    filas.push(fila.map((c) => escaparCeldaCsv(c, separador)).join(separador));
  }

  const cuerpo = filas.join('\r\n');
  return incluirBom ? `\uFEFF${cuerpo}` : cuerpo;
}

/**
 * Verifica si un ticket resuelto puede ser reabierto por el usuario (dentro de 48 h desde resuelto_en).
 */
export function puedeReabrirTicketUsuario(ticket, ahora = new Date()) {
  if (ticket?.estado !== ESTADOS_TICKET.RESUELTO) {
    return false;
  }
  const ahoraValida = normalizarFecha(ahora, 'ahora');
  const fechaCierre = normalizarFechaOpcional(ticket?.resuelto_en) ?? normalizarFechaOpcional(ticket?.actualizado_en);
  if (!fechaCierre) {
    return false;
  }
  const diffMs = ahoraValida.getTime() - fechaCierre.getTime();
  return diffMs >= 0 && diffMs <= HORAS_LIMITE_MAXIMO * MS_POR_HORA;
}

/**
 * Valida la encuesta rápida CSAT (1 a 5 estrellas + comentario opcional).
 */
export function validarCalificacionCsat({ puntuacion, comentario = '' } = {}) {
  const est = Math.round(Number(puntuacion));
  if (!Number.isFinite(est) || est < 1 || est > 5) {
    return {
      valido: false,
      errores: ['Selecciona una calificación entre 1 y 5 estrellas.'],
      datosLimpios: null
    };
  }
  return {
    valido: true,
    errores: [],
    datosLimpios: {
      puntuacion: est,
      comentario: String(comentario || '').trim().slice(0, 500)
    }
  };
}

/**
 * Calcula métricas globales de satisfacción CSAT sobre los tickets calificados.
 */
export function calcularMetricasCsat(tickets = []) {
  let suma = 0;
  let totalCalificados = 0;
  let satisfechos = 0;

  for (const t of tickets) {
    const score = Number(t?.csatPuntuacion);
    if (Number.isFinite(score) && score >= 1 && score <= 5) {
      suma += score;
      totalCalificados += 1;
      if (score >= 4) {
        satisfechos += 1;
      }
    }
  }

  return {
    totalCalificados,
    promedioEstrellas: totalCalificados > 0 ? Number((suma / totalCalificados).toFixed(1)) : null,
    porcentajeSatisfechos: totalCalificados > 0 ? Math.round((satisfechos / totalCalificados) * 100) : null
  };
}
