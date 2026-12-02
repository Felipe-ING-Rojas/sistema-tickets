/**
 * Módulo puro de reglas de negocio para Órdenes de Trabajo (OT),
 * Cotizaciones Comerciales en CLP y Datos de Empresa Emisora.
 */

import {
  ZONA_HORARIA_OBJETIVO,
  normalizarFecha,
  normalizarFechaOpcional,
  obtenerClaveMesSantiago
} from '../tickets/ticketRules.js';

export const TIPOS_TRABAJO_OT = Object.freeze([
  'Soporte en Terreno',
  'Instalación / Proyecto',
  'Mantención Preventiva',
  'Laboratorio'
]);

export const ESTADOS_OT = Object.freeze({
  PENDIENTE: 'Pendiente',
  EN_EJECUCION: 'En Ejecución',
  COMPLETADA: 'Completada',
  FACTURADA: 'Facturada'
});

export const ESTADOS_OT_VALIDOS = Object.freeze(Object.values(ESTADOS_OT));

export const ESTADOS_COTIZACION = Object.freeze({
  BORRADOR: 'Borrador',
  ENVIADA: 'Enviada',
  APROBADA: 'Aprobada',
  RECHAZADA: 'Rechazada',
  FACTURADA: 'Facturada'
});

export const ESTADOS_COTIZACION_VALIDOS = Object.freeze(Object.values(ESTADOS_COTIZACION));

export const EMPRESA_EMISORA_DEFECTO = Object.freeze({
  nombre: 'NexaDesk Servicios Tecnológicos SpA',
  rut: '76.543.210-K',
  giro: 'Servicios de Soporte TI, Redes e Infraestructura',
  direccion: 'Santiago, Chile',
  telefono: '+56 2 2000 0000',
  email: 'contacto@nexadesk.cl',
  datosBancarios: '',
  piePagina: 'Valores expresados en Pesos Chilenos (CLP). Garantía de servicio 30 días.'
});

const REGEX_CODIGO_OT = /^OT-[0-9]{4,}$/;
const REGEX_CODIGO_COT = /^COT-[0-9]{4,}$/;

export function esCodigoOtValido(codigo) {
  return typeof codigo === 'string' && REGEX_CODIGO_OT.test(codigo.trim().toUpperCase());
}

export function esCodigoCotizacionValido(codigo) {
  return typeof codigo === 'string' && REGEX_CODIGO_COT.test(codigo.trim().toUpperCase());
}

function generarCodigoCorrelativo(lista = [], prefijo) {
  let maxNum = 0;
  const regex = new RegExp(`^${prefijo}-([0-9]+)$`);
  for (const item of lista) {
    const cod = String(item?.codigo || '').trim().toUpperCase();
    const match = regex.exec(cod);
    if (match) {
      const n = Number(match[1]);
      if (Number.isFinite(n) && n > maxNum) {
        maxNum = n;
      }
    }
  }
  return `${prefijo}-${String(maxNum + 1).padStart(4, '0')}`;
}

export function generarCodigoOt(ordenesExistentes = []) {
  return generarCodigoCorrelativo(ordenesExistentes, 'OT');
}

export function generarCodigoCotizacion(cotizacionesExistentes = []) {
  return generarCodigoCorrelativo(cotizacionesExistentes, 'COT');
}

export function formatearClp(monto) {
  const entero = Math.round(Number(monto) || 0);
  const signo = entero < 0 ? '-' : '';
  const abs = Math.abs(entero).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${signo}$${abs}`;
}

/**
 * Normaliza y valida materiales usados en una OT, calculando el costo total CLP.
 */
export function normalizarMaterialesOt(materiales = []) {
  if (!Array.isArray(materiales)) return [];
  const salida = [];
  for (const m of materiales) {
    const descripcion = String(m?.descripcion || '').trim();
    if (!descripcion) continue;
    const cantidad = Math.max(0, Number(m?.cantidad) || 0);
    const costoUnitario = Math.round(Math.max(0, Number(m?.costoUnitario) || 0));
    salida.push({
      descripcion,
      cantidad,
      costoUnitario
    });
  }
  return salida;
}

export function calcularCostoMaterialesOt(materiales = []) {
  const limpios = normalizarMaterialesOt(materiales);
  return limpios.reduce((acc, m) => acc + Math.round(m.cantidad * m.costoUnitario), 0);
}

/**
 * Valida y limpia los datos de una Orden de Trabajo (OT).
 */
export function validarDatosOt(datos = {}) {
  const errores = [];
  const clienteId = String(datos.clienteId || '').trim();
  const clienteNombre = String(datos.clienteNombre || '').trim();
  const clienteRut = String(datos.clienteRut || '').trim();
  const ticketId = datos.ticketId ? String(datos.ticketId).trim() : null;
  const equipoCodigo = datos.equipoCodigo ? String(datos.equipoCodigo).trim().toUpperCase() : null;
  const tecnicoAsignado = String(datos.tecnicoAsignado || '').trim();
  const tipoTrabajo = String(datos.tipoTrabajo || '').trim();
  const estado = String(datos.estado || ESTADOS_OT.PENDIENTE).trim();
  const fechaProgramada = String(datos.fechaProgramada || '').trim();
  const horasRaw = datos.horasTecnicas ?? datos.horasTécnicas ?? 0;
  const horasTecnicas = Math.max(0, Math.round((Number(horasRaw) || 0) * 100) / 100);
  const materialesUsados = normalizarMaterialesOt(datos.materialesUsados);
  const diagnosticoYTrabajos = String(datos.diagnosticoYTrabajos || '').trim();
  const observacionesCierre = String(datos.observacionesCierre || '').trim();

  if (!clienteNombre) {
    errores.push('Debes seleccionar o indicar el cliente para la Orden de Trabajo.');
  }
  if (!tecnicoAsignado) {
    errores.push('El técnico asignado es obligatorio.');
  }
  if (!TIPOS_TRABAJO_OT.includes(tipoTrabajo)) {
    errores.push('Selecciona un tipo de trabajo válido.');
  }
  if (!ESTADOS_OT_VALIDOS.includes(estado)) {
    errores.push(`Estado de OT inválido: ${estado}.`);
  }
  if (!diagnosticoYTrabajos) {
    errores.push('Ingresa el diagnóstico o detalle técnico de los trabajos.');
  }
  if (!Number.isFinite(Number(horasRaw)) || Number(horasRaw) < 0) {
    errores.push('Las horas técnicas deben ser un número mayor o igual a 0.');
  }

  return {
    valido: errores.length === 0,
    errores,
    datosLimpios: {
      clienteId,
      clienteNombre,
      clienteRut,
      ticketId,
      equipoCodigo,
      tecnicoAsignado,
      tipoTrabajo,
      estado,
      fechaProgramada,
      horasTecnicas,
      materialesUsados,
      diagnosticoYTrabajos,
      observacionesCierre
    }
  };
}

export function construirDocumentoOt(datos, ahora = new Date(), convertirTimestamp = (d) => d) {
  const validacion = validarDatosOt(datos);
  if (!validacion.valido) {
    throw new Error(validacion.errores.join(' '));
  }

  const codigo = String(datos.codigo || '').trim().toUpperCase();
  if (!esCodigoOtValido(codigo)) {
    throw new Error(`Código de OT inválido: ${codigo}. Debe cumplir OT-0001.`);
  }

  const fecha = normalizarFecha(ahora, 'ahora');
  const marcaTiempo = convertirTimestamp(fecha);
  const id = String(datos.id || codigo).trim();

  return {
    id,
    codigo,
    ...validacion.datosLimpios,
    creadoEn: marcaTiempo,
    actualizadoEn: marcaTiempo
  };
}

/**
 * Normaliza los ítems de una cotización y calcula Subtotal Neto, IVA 19% y Total Bruto en CLP entero.
 */
export function normalizarItemsCotizacion(items = []) {
  if (!Array.isArray(items)) return [];
  const salida = [];
  for (const item of items) {
    const descripcion = String(item?.descripcion || '').trim();
    if (!descripcion) continue;
    const cantidad = Math.max(0, Number(item?.cantidad) || 0);
    const precioUnitario = Math.round(Math.max(0, Number(item?.precioUnitario) || 0));
    const descuentoPct = Math.min(100, Math.max(0, Math.round((Number(item?.descuentoPct) || 0) * 100) / 100));
    salida.push({
      descripcion,
      cantidad,
      precioUnitario,
      descuentoPct
    });
  }
  return salida;
}

export function calcularSubtotalLineaCotizacion(item) {
  const cantidad = Math.max(0, Number(item?.cantidad) || 0);
  const precioUnitario = Math.round(Math.max(0, Number(item?.precioUnitario) || 0));
  const descuentoPct = Math.min(100, Math.max(0, Number(item?.descuentoPct) || 0));
  return Math.round(cantidad * precioUnitario * (1 - descuentoPct / 100));
}

export function calcularTotalesCotizacion(items = []) {
  const itemsLimpios = normalizarItemsCotizacion(items);
  const subtotalNeto = itemsLimpios.reduce(
    (acc, it) => acc + calcularSubtotalLineaCotizacion(it),
    0
  );
  const iva19 = Math.round(subtotalNeto * 0.19);
  const totalBruto = subtotalNeto + iva19;

  return {
    items: itemsLimpios,
    subtotalNeto,
    iva19,
    totalBruto
  };
}

export function validarDatosCotizacion(datos = {}) {
  const errores = [];
  const clienteId = String(datos.clienteId || '').trim();
  const clienteNombre = String(datos.clienteNombre || '').trim();
  const clienteRut = String(datos.clienteRut || '').trim();
  const contactoNombre = String(datos.contactoNombre || '').trim();
  const contactoEmail = String(datos.contactoEmail || '').trim();
  const origenRef = datos.origenRef ? String(datos.origenRef).trim() : null;
  const estado = String(datos.estado || ESTADOS_COTIZACION.BORRADOR).trim();
  const validezDias = Math.max(1, Math.min(365, Math.round(Number(datos.validezDias) || 15)));
  const condicionesComerciales = String(datos.condicionesComerciales || '').trim();
  const totales = calcularTotalesCotizacion(datos.items);

  if (!clienteNombre) {
    errores.push('Debes seleccionar o indicar un cliente para la cotización.');
  }
  if (!ESTADOS_COTIZACION_VALIDOS.includes(estado)) {
    errores.push(`Estado de cotización inválido: ${estado}.`);
  }
  if (contactoEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactoEmail)) {
    errores.push('El correo electrónico del contacto no es válido.');
  }
  if (!totales.items.length) {
    errores.push('Agrega al menos un ítem con descripción a la cotización.');
  }
  if (totales.items.some((it) => it.cantidad <= 0)) {
    errores.push('Todos los ítems deben tener cantidad mayor a 0.');
  }

  return {
    valido: errores.length === 0,
    errores,
    datosLimpios: {
      clienteId,
      clienteNombre,
      clienteRut,
      contactoNombre,
      contactoEmail,
      origenRef,
      estado,
      validezDias,
      items: totales.items,
      subtotalNeto: totales.subtotalNeto,
      iva19: totales.iva19,
      totalBruto: totales.totalBruto,
      condicionesComerciales
    }
  };
}

export function construirDocumentoCotizacion(datos, ahora = new Date(), convertirTimestamp = (d) => d) {
  const validacion = validarDatosCotizacion(datos);
  if (!validacion.valido) {
    throw new Error(validacion.errores.join(' '));
  }

  const codigo = String(datos.codigo || '').trim().toUpperCase();
  if (!esCodigoCotizacionValido(codigo)) {
    throw new Error(`Código de cotización inválido: ${codigo}. Debe cumplir COT-0001.`);
  }

  const fecha = normalizarFecha(ahora, 'ahora');
  const marcaTiempo = convertirTimestamp(fecha);
  const id = String(datos.id || codigo).trim();

  return {
    id,
    codigo,
    ...validacion.datosLimpios,
    creadoEn: marcaTiempo,
    actualizadoEn: marcaTiempo
  };
}

/**
 * Calcula los 4 KPIs de Órdenes de Trabajo (OT).
 */
export function calcularMetricasOt(ordenes = [], ahora = new Date()) {
  const mesActual = obtenerClaveMesSantiago(ahora);
  let pendientes = 0;
  let enEjecucion = 0;
  let completadasMes = 0;
  let horasTecnicasTotal = 0;
  let horasTecnicasMes = 0;

  for (const ot of ordenes) {
    const estado = ot?.estado;
    if (estado === ESTADOS_OT.PENDIENTE) pendientes += 1;
    if (estado === ESTADOS_OT.EN_EJECUCION) enEjecucion += 1;

    const horas = Math.max(0, Number(ot?.horasTecnicas ?? ot?.horasTécnicas) || 0);
    horasTecnicasTotal += horas;

    const creado = normalizarFechaOpcional(ot?.creadoEn);
    const esDelMes = creado ? obtenerClaveMesSantiago(creado) === mesActual : false;
    if (esDelMes) {
      horasTecnicasMes += horas;
      if (estado === ESTADOS_OT.COMPLETADA || estado === ESTADOS_OT.FACTURADA) {
        completadasMes += 1;
      }
    }
  }

  return {
    total: ordenes.length,
    pendientes,
    enEjecucion,
    completadasMes,
    horasTecnicasTotal: Math.round(horasTecnicasTotal * 100) / 100,
    horasTecnicasMes: Math.round(horasTecnicasMes * 100) / 100
  };
}

/**
 * Calcula los 4 KPIs comerciales de Cotizaciones.
 */
export function calcularMetricasCotizaciones(cotizaciones = [], ahora = new Date()) {
  const mesActual = obtenerClaveMesSantiago(ahora);
  let totalCotizadoMesClp = 0;
  let enviadas = 0;
  let aprobadasOFacturadas = 0;
  let decididas = 0;
  let pendientesFacturar = 0;
  let montoPendienteFacturarClp = 0;

  for (const cot of cotizaciones) {
    const estado = cot?.estado;
    const totalBruto = Math.round(Number(cot?.totalBruto) || 0);
    const creado = normalizarFechaOpcional(cot?.creadoEn);
    const esDelMes = creado ? obtenerClaveMesSantiago(creado) === mesActual : false;

    if (esDelMes && estado !== ESTADOS_COTIZACION.RECHAZADA) {
      totalCotizadoMesClp += totalBruto;
    }

    if (estado === ESTADOS_COTIZACION.ENVIADA) {
      enviadas += 1;
      decididas += 1;
    } else if (estado === ESTADOS_COTIZACION.APROBADA || estado === ESTADOS_COTIZACION.FACTURADA) {
      aprobadasOFacturadas += 1;
      decididas += 1;
      if (estado === ESTADOS_COTIZACION.APROBADA) {
        pendientesFacturar += 1;
        montoPendienteFacturarClp += totalBruto;
      }
    } else if (estado === ESTADOS_COTIZACION.RECHAZADA) {
      decididas += 1;
    }
  }

  const tasaCierrePct = decididas > 0 ? Math.round((aprobadasOFacturadas / decididas) * 100) : 0;

  return {
    total: cotizaciones.length,
    totalCotizadoMesClp,
    enviadas,
    aprobadas: aprobadasOFacturadas,
    tasaCierrePct,
    pendientesFacturar,
    montoPendienteFacturarClp
  };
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

export function generarCsvCotizaciones(cotizaciones = [], opciones = {}) {
  const separador = opciones.separador || ';';
  const incluirBom = opciones.incluirBom !== false;

  const encabezados = [
    'Código',
    'Cliente',
    'RUT',
    'Contacto',
    'Email',
    'Referencia',
    'Estado',
    'Validez (días)',
    'Ítems',
    'Subtotal Neto (CLP)',
    'IVA 19% (CLP)',
    'Total Bruto (CLP)',
    'Emitida en'
  ];

  const filas = [encabezados.map((h) => escaparCeldaCsv(h, separador)).join(separador)];

  for (const cot of cotizaciones) {
    const resumenItems = Array.isArray(cot?.items)
      ? cot.items.map((it) => `${it.cantidad}x ${it.descripcion}`).join(' | ')
      : '';

    const fila = [
      cot?.codigo || '',
      cot?.clienteNombre || '',
      cot?.clienteRut || '',
      cot?.contactoNombre || '',
      cot?.contactoEmail || '',
      cot?.origenRef || '',
      cot?.estado || '',
      Number(cot?.validezDias || 15),
      resumenItems,
      Math.round(Number(cot?.subtotalNeto) || 0),
      Math.round(Number(cot?.iva19) || 0),
      Math.round(Number(cot?.totalBruto) || 0),
      formatearFechaCsv(cot?.creadoEn)
    ];

    filas.push(fila.map((c) => escaparCeldaCsv(c, separador)).join(separador));
  }

  const cuerpo = filas.join('\r\n');
  return incluirBom ? `\uFEFF${cuerpo}` : cuerpo;
}

export function generarCsvOrdenesTrabajo(ordenes = [], opciones = {}) {
  const separador = opciones.separador || ';';
  const incluirBom = opciones.incluirBom !== false;

  const encabezados = [
    'Código',
    'Cliente',
    'RUT',
    'Ticket',
    'Equipo',
    'Tipo Trabajo',
    'Técnico',
    'Estado',
    'Fecha Programada',
    'Horas Técnicas',
    'Costo Materiales (CLP)',
    'Diagnóstico y Trabajos',
    'Creada en'
  ];

  const filas = [encabezados.map((h) => escaparCeldaCsv(h, separador)).join(separador)];

  for (const ot of ordenes) {
    const costoMat = calcularCostoMaterialesOt(ot?.materialesUsados);
    const fila = [
      ot?.codigo || '',
      ot?.clienteNombre || '',
      ot?.clienteRut || '',
      ot?.ticketId || '',
      ot?.equipoCodigo || '',
      ot?.tipoTrabajo || '',
      ot?.tecnicoAsignado || '',
      ot?.estado || '',
      ot?.fechaProgramada || '',
      Number(ot?.horasTecnicas ?? ot?.horasTécnicas ?? 0),
      costoMat,
      ot?.diagnosticoYTrabajos || '',
      formatearFechaCsv(ot?.creadoEn)
    ];

    filas.push(fila.map((c) => escaparCeldaCsv(c, separador)).join(separador));
  }

  const cuerpo = filas.join('\r\n');
  return incluirBom ? `\uFEFF${cuerpo}` : cuerpo;
}
