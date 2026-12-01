/**
 * Módulo puro de reglas de negocio y trazabilidad para Inventario de Activos (`equipos`).
 */

import {
  ZONA_HORARIA_OBJETIVO,
  esCodigoUsuarioValido,
  normalizarFecha,
  normalizarFechaOpcional
} from '../tickets/ticketRules.js';

export const CATEGORIAS_EQUIPO = Object.freeze([
  'Notebook',
  'PC Escritorio',
  'Monitor',
  'Impresora / Plotter',
  'Redes / Antena',
  'Smartphone / Tablet',
  'Periférico / Otro'
]);

export const ESTADOS_EQUIPO = Object.freeze({
  DISPONIBLE: 'Disponible',
  ASIGNADO: 'Asignado',
  EN_REPARACION: 'En Reparación',
  DE_BAJA: 'De Baja'
});

export const ESTADOS_EQUIPO_VALIDOS = Object.freeze(Object.values(ESTADOS_EQUIPO));

const REGEX_CODIGO_EQUIPO = /^EQ-[0-9]{4,}$/;

export function esCodigoEquipoValido(codigo) {
  return typeof codigo === 'string' && REGEX_CODIGO_EQUIPO.test(codigo.trim().toUpperCase());
}

/**
 * Genera el siguiente código correlativo `EQ-0001`, `EQ-0002`, etc.
 *
 * @param {Array<object>} [equiposExistentes=[]]
 * @returns {string}
 */
export function generarCodigoEquipo(equiposExistentes = []) {
  let maxNum = 0;
  for (const eq of equiposExistentes) {
    const cod = String(eq?.codigo || '').trim().toUpperCase();
    const match = /^EQ-([0-9]+)$/.exec(cod);
    if (match) {
      const n = Number(match[1]);
      if (Number.isFinite(n) && n > maxNum) {
        maxNum = n;
      }
    }
  }
  return `EQ-${String(maxNum + 1).padStart(4, '0')}`;
}

/**
 * Valida los campos obligatorios de un equipo de inventario.
 */
export function validarDatosEquipo(datos = {}) {
  const errores = [];
  const categoria = typeof datos.categoria === 'string' ? datos.categoria.trim() : '';
  const marca = typeof datos.marca === 'string' ? datos.marca.trim() : '';
  const modelo = typeof datos.modelo === 'string' ? datos.modelo.trim() : '';
  const numeroSerie = typeof datos.numeroSerie === 'string' ? datos.numeroSerie.trim() : '';
  const notas = typeof datos.notas === 'string' ? datos.notas.trim() : '';
  const estado = typeof datos.estado === 'string' && datos.estado.trim()
    ? datos.estado.trim()
    : ESTADOS_EQUIPO.DISPONIBLE;

  if (!CATEGORIAS_EQUIPO.includes(categoria)) {
    errores.push('Selecciona una categoría válida de equipo.');
  }
  if (!marca) {
    errores.push('La marca del equipo es obligatoria.');
  }
  if (!modelo) {
    errores.push('El modelo del equipo es obligatorio.');
  }
  if (!ESTADOS_EQUIPO_VALIDOS.includes(estado)) {
    errores.push(`Estado de equipo inválido: ${estado}.`);
  }

  return {
    valido: errores.length === 0,
    errores,
    datosLimpios: {
      categoria,
      marca,
      modelo,
      numeroSerie,
      estado,
      notas
    }
  };
}

/**
 * Construye el payload inicial para registrar un equipo en Firestore o almacenamiento local.
 */
export function construirDocumentoEquipo(
  datos,
  ahora = new Date(),
  convertirTimestamp = (d) => d
) {
  const validacion = validarDatosEquipo(datos);
  if (!validacion.valido) {
    throw new Error(validacion.errores.join(' '));
  }

  const fecha = normalizarFecha(ahora, 'ahora');
  const codigo = String(datos.codigo || '').trim().toUpperCase();
  if (!esCodigoEquipoValido(codigo)) {
    throw new Error(`Código de equipo inválido: ${codigo}. Debe cumplir formato EQ-0001.`);
  }

  const id = String(datos.id || codigo).trim();
  const { categoria, marca, modelo, numeroSerie, estado, notas } = validacion.datosLimpios;

  let asignadoA = null;
  let estadoFinal = estado;

  if (datos.usuarioAsignado && esCodigoUsuarioValido(datos.usuarioAsignado.user_id)) {
    estadoFinal = ESTADOS_EQUIPO.ASIGNADO;
    asignadoA = {
      codigoUsuario: datos.usuarioAsignado.user_id,
      nombreUsuario: String(datos.usuarioAsignado.nombre_apellido || '').trim(),
      area: String(datos.usuarioAsignado.area_trabajo || '').trim(),
      fechaAsignacion: convertirTimestamp(fecha)
    };
  } else if (estadoFinal === ESTADOS_EQUIPO.ASIGNADO) {
    throw new Error('Para crear un equipo en estado Asignado debes seleccionar un usuario USR-XXXXXX.');
  }

  const historial = [
    {
      fecha: fecha.toISOString(),
      tipo: 'alta',
      detalle: `Alta en inventario: ${categoria} ${marca} ${modelo}${numeroSerie ? ` (S/N: ${numeroSerie})` : ''}.`,
      usuarioCodigo: null,
      usuarioNombre: 'Soporte / Admin',
      ticketId: null
    }
  ];

  if (asignadoA) {
    const obs = typeof datos.observacionAsignacion === 'string' ? datos.observacionAsignacion.trim() : '';
    historial.push({
      fecha: fecha.toISOString(),
      tipo: 'asignacion',
      detalle: obs
        ? `Asignado inicialmente a ${asignadoA.nombreUsuario} (${asignadoA.codigoUsuario} · ${asignadoA.area}). Obs: ${obs}`
        : `Asignado inicialmente a ${asignadoA.nombreUsuario} (${asignadoA.codigoUsuario} · ${asignadoA.area}).`,
      usuarioCodigo: asignadoA.codigoUsuario,
      usuarioNombre: asignadoA.nombreUsuario,
      ticketId: null
    });
  }

  const marcaTiempo = convertirTimestamp(fecha);
  return {
    id,
    codigo,
    categoria,
    marca,
    modelo,
    numeroSerie,
    estado: estadoFinal,
    asignadoA,
    notas,
    historial,
    creadoEn: marcaTiempo,
    actualizadoEn: marcaTiempo
  };
}

/**
 * Aplica la transición de asignación / reasignación de un equipo a un usuario `USR-XXXXXX`.
 */
export function aplicarAsignacionEquipo(
  equipo,
  { usuario, observacion = '' },
  ahora = new Date(),
  convertirTimestamp = (d) => d
) {
  if (!equipo?.codigo) {
    throw new Error('Equipo inválido.');
  }
  if (equipo.estado === ESTADOS_EQUIPO.DE_BAJA) {
    throw new Error('No se puede asignar un equipo que está De Baja.');
  }
  if (!usuario || !esCodigoUsuarioValido(usuario.user_id)) {
    throw new Error('Debes seleccionar un usuario válido con formato USR-XXXXXX.');
  }

  const fecha = normalizarFecha(ahora, 'ahora');
  const obs = typeof observacion === 'string' ? observacion.trim() : '';
  const nombre = String(usuario.nombre_apellido || '').trim();
  const area = String(usuario.area_trabajo || '').trim();
  const previo = equipo.asignadoA?.codigoUsuario
    ? ` (reasignado desde ${equipo.asignadoA.nombreUsuario || equipo.asignadoA.codigoUsuario})`
    : '';

  const historialActual = Array.isArray(equipo.historial) ? [...equipo.historial] : [];
  historialActual.push({
    fecha: fecha.toISOString(),
    tipo: 'asignacion',
    detalle: obs
      ? `Asignado a ${nombre} (${usuario.user_id} · ${area})${previo}. Entrega: ${obs}`
      : `Asignado a ${nombre} (${usuario.user_id} · ${area})${previo}.`,
    usuarioCodigo: usuario.user_id,
    usuarioNombre: nombre,
    ticketId: null
  });

  return {
    estado: ESTADOS_EQUIPO.ASIGNADO,
    asignadoA: {
      codigoUsuario: usuario.user_id,
      nombreUsuario: nombre,
      area,
      fechaAsignacion: convertirTimestamp(fecha)
    },
    historial: historialActual,
    actualizadoEn: convertirTimestamp(fecha)
  };
}

/**
 * Aplica la devolución de un equipo a bodega (o transición a reparación/baja).
 */
export function aplicarDevolucionEquipo(
  equipo,
  { observacion = '', nuevoEstado = ESTADOS_EQUIPO.DISPONIBLE } = {},
  ahora = new Date(),
  convertirTimestamp = (d) => d
) {
  if (!equipo?.codigo) {
    throw new Error('Equipo inválido.');
  }
  if (
    nuevoEstado !== ESTADOS_EQUIPO.DISPONIBLE &&
    nuevoEstado !== ESTADOS_EQUIPO.EN_REPARACION &&
    nuevoEstado !== ESTADOS_EQUIPO.DE_BAJA
  ) {
    throw new Error(`Estado de devolución inválido: ${nuevoEstado}.`);
  }

  const fecha = normalizarFecha(ahora, 'ahora');
  const obs = typeof observacion === 'string' ? observacion.trim() : '';
  const anterior = equipo.asignadoA;
  const textoUsuario = anterior?.codigoUsuario
    ? ` desde ${anterior.nombreUsuario || ''} (${anterior.codigoUsuario})`
    : '';

  const historialActual = Array.isArray(equipo.historial) ? [...equipo.historial] : [];
  historialActual.push({
    fecha: fecha.toISOString(),
    tipo: 'devolucion',
    detalle: obs
      ? `Devuelto a bodega${textoUsuario} → Estado: ${nuevoEstado}. Obs: ${obs}`
      : `Devuelto a bodega${textoUsuario} → Estado: ${nuevoEstado}.`,
    usuarioCodigo: anterior?.codigoUsuario || null,
    usuarioNombre: anterior?.nombreUsuario || null,
    ticketId: null
  });

  return {
    estado: nuevoEstado,
    asignadoA: null,
    historial: historialActual,
    actualizadoEn: convertirTimestamp(fecha)
  };
}

/**
 * Cambia el estado operativo del equipo validando consistencia con `asignadoA`.
 */
export function aplicarCambioEstadoEquipo(
  equipo,
  { nuevoEstado, observacion = '' },
  ahora = new Date(),
  convertirTimestamp = (d) => d
) {
  if (!equipo?.codigo) {
    throw new Error('Equipo inválido.');
  }
  if (!ESTADOS_EQUIPO_VALIDOS.includes(nuevoEstado)) {
    throw new Error(`Estado inválido: ${nuevoEstado}.`);
  }
  if (nuevoEstado === ESTADOS_EQUIPO.ASIGNADO && !equipo.asignadoA?.codigoUsuario) {
    throw new Error('Para pasar a estado Asignado utiliza la acción Asignar a Usuario.');
  }

  const fecha = normalizarFecha(ahora, 'ahora');
  const obs = typeof observacion === 'string' ? observacion.trim() : '';
  const mantieneAsignacion = nuevoEstado === ESTADOS_EQUIPO.ASIGNADO || nuevoEstado === ESTADOS_EQUIPO.EN_REPARACION;
  const asignadoA = mantieneAsignacion ? (equipo.asignadoA || null) : null;

  const historialActual = Array.isArray(equipo.historial) ? [...equipo.historial] : [];
  historialActual.push({
    fecha: fecha.toISOString(),
    tipo: 'estado',
    detalle: obs
      ? `Estado cambiado de "${equipo.estado}" a "${nuevoEstado}". Motivo: ${obs}`
      : `Estado cambiado de "${equipo.estado}" a "${nuevoEstado}".`,
    usuarioCodigo: equipo.asignadoA?.codigoUsuario || null,
    usuarioNombre: equipo.asignadoA?.nombreUsuario || 'Soporte',
    ticketId: null
  });

  return {
    estado: nuevoEstado,
    asignadoA,
    historial: historialActual,
    actualizadoEn: convertirTimestamp(fecha)
  };
}

/**
 * Construye una entrada de historial de equipo asociada a un ticket o intervención técnica.
 */
export function construirEventoTicketEnEquipo(
  { ticketId, tipo = 'ticket', detalle, usuarioCodigo = null, usuarioNombre = null },
  ahora = new Date()
) {
  const fecha = normalizarFecha(ahora, 'ahora');
  return {
    fecha: fecha.toISOString(),
    tipo,
    detalle: String(detalle || '').trim() || `Actividad registrada en ticket ${ticketId}.`,
    usuarioCodigo: usuarioCodigo || null,
    usuarioNombre: usuarioNombre || null,
    ticketId: ticketId || null
  };
}

/**
 * Calcula los 4 KPIs de la vista Operaciones e Inventario (ERP).
 */
export function calcularMetricasInventario(equipos = []) {
  let disponibles = 0;
  let asignados = 0;
  let enReparacion = 0;
  let deBaja = 0;

  for (const eq of equipos) {
    if (eq?.estado === ESTADOS_EQUIPO.DISPONIBLE) disponibles += 1;
    else if (eq?.estado === ESTADOS_EQUIPO.ASIGNADO) asignados += 1;
    else if (eq?.estado === ESTADOS_EQUIPO.EN_REPARACION) enReparacion += 1;
    else if (eq?.estado === ESTADOS_EQUIPO.DE_BAJA) deBaja += 1;
  }

  return {
    total: equipos.length,
    disponibles,
    asignados,
    enReparacion,
    deBaja,
    enReparacionOBaja: enReparacion + deBaja
  };
}

export function formatearResumenEquipo(equipo) {
  if (!equipo) return '';
  const serie = equipo.numeroSerie ? ` (S/N: ${equipo.numeroSerie})` : '';
  return `${equipo.codigo} · ${equipo.categoria} ${equipo.marca} ${equipo.modelo}${serie}`;
}

function escaparCeldaCsv(valor, separador = ';') {
  const texto = String(valor ?? '');
  if (!texto.includes(separador) && !texto.includes('"') && !texto.includes('\n') && !texto.includes('\r')) {
    return texto;
  }
  return `"${texto.replace(/"/g, '""')}"`;
}

function formatearFechaCsv(valor) {
  const fecha = normalizarFechaOpcional(valor);
  if (!fecha) return '';
  return new Intl.DateTimeFormat('es-CL', {
    timeZone: ZONA_HORARIA_OBJETIVO,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  }).format(fecha);
}

/**
 * Genera el contenido CSV (UTF-8 con BOM, delimitador `;`) del inventario filtrado.
 */
export function generarCsvInventario(equipos = [], conteoTicketsPorEquipo = {}, opciones = {}) {
  const separador = opciones.separador || ';';
  const incluirBom = opciones.incluirBom !== false;

  const encabezados = [
    'Código',
    'Categoría',
    'Marca',
    'Modelo',
    'N° de Serie',
    'Estado',
    'Asignado a (Código)',
    'Asignado a (Nombre)',
    'Área',
    'Fecha Asignación',
    'Total Tickets',
    'Notas Técnicas',
    'Registrado en'
  ];

  const filas = [encabezados.map((h) => escaparCeldaCsv(h, separador)).join(separador)];

  for (const eq of equipos) {
    const idClave = eq?.id || eq?.codigo;
    const totalTickets = Number(conteoTicketsPorEquipo[idClave] || conteoTicketsPorEquipo[eq?.codigo] || 0);
    const fila = [
      eq?.codigo || '',
      eq?.categoria || '',
      eq?.marca || '',
      eq?.modelo || '',
      eq?.numeroSerie || '',
      eq?.estado || '',
      eq?.asignadoA?.codigoUsuario || '',
      eq?.asignadoA?.nombreUsuario || 'En Bodega',
      eq?.asignadoA?.area || '',
      formatearFechaCsv(eq?.asignadoA?.fechaAsignacion),
      totalTickets,
      eq?.notas || '',
      formatearFechaCsv(eq?.creadoEn)
    ];
    filas.push(fila.map((c) => escaparCeldaCsv(c, separador)).join(separador));
  }

  const cuerpo = filas.join('\r\n');
  return incluirBom ? `\uFEFF${cuerpo}` : cuerpo;
}
