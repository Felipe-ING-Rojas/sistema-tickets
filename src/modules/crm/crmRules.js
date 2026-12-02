/**
 * Módulo puro de reglas de negocio para Clientes (CRM):
 * - Validación y formateo automático de RUT chileno (`XX.XXX.XXX-X` con módulo 11).
 * - Generación correlativa de código cliente (`CLI-0001`).
 * - Vinculación de solicitantes (`USR-XXXXXX`) y bitácora comercial/terreno.
 * - Métricas CRM y exportación CSV compatible con Excel.
 */

import {
  ZONA_HORARIA_OBJETIVO,
  esCodigoUsuarioValido,
  normalizarFecha,
  normalizarFechaOpcional
} from '../tickets/ticketRules.js';

export const TIPOS_SERVICIO_CRM = Object.freeze([
  'Contrato Mensual',
  'Proyecto / Garantía 30d',
  'Por Evento',
  'Interno'
]);

export const ESTADOS_CLIENTE_CRM = Object.freeze({
  ACTIVO: 'Activo',
  EN_GARANTIA: 'En Garantía',
  SUSPENDIDO: 'Suspendido'
});

export const ESTADOS_CLIENTE_VALIDOS = Object.freeze(Object.values(ESTADOS_CLIENTE_CRM));

export const TIPOS_BITACORA_CRM = Object.freeze([
  'Visita técnica en terreno',
  'Seguimiento comercial',
  'Renovación de contrato',
  'Observación comercial',
  'Otro'
]);

const REGEX_CODIGO_CLIENTE = /^CLI-[0-9]{4,}$/;

export function esCodigoClienteValido(codigo) {
  return typeof codigo === 'string' && REGEX_CODIGO_CLIENTE.test(codigo.trim().toUpperCase());
}

/**
 * Genera el siguiente código correlativo `CLI-0001`, `CLI-0002`, etc.
 */
export function generarCodigoCliente(clientesExistentes = []) {
  let maxNum = 0;
  for (const cli of clientesExistentes) {
    const cod = String(cli?.codigo || '').trim().toUpperCase();
    const match = /^CLI-([0-9]+)$/.exec(cod);
    if (match) {
      const n = Number(match[1]);
      if (Number.isFinite(n) && n > maxNum) {
        maxNum = n;
      }
    }
  }
  return `CLI-${String(maxNum + 1).padStart(4, '0')}`;
}

/**
 * Limpia caracteres no alfanuméricos de un RUT chileno dejando dígitos + K final.
 */
export function limpiarRutChileno(rut) {
  return String(rut ?? '')
    .replace(/[^0-9kK]/g, '')
    .toUpperCase();
}

/**
 * Calcula el dígito verificador chileno (módulo 11) para un cuerpo numérico.
 */
export function calcularDigitoVerificadorRut(cuerpo) {
  const limpio = String(cuerpo ?? '').replace(/\D/g, '');
  if (!limpio) return '';

  let suma = 0;
  let multiplicador = 2;
  for (let i = limpio.length - 1; i >= 0; i -= 1) {
    suma += Number(limpio[i]) * multiplicador;
    multiplicador = multiplicador === 7 ? 2 : multiplicador + 1;
  }

  const resto = 11 - (suma % 11);
  if (resto === 11) return '0';
  if (resto === 10) return 'K';
  return String(resto);
}

/**
 * Formatea un RUT chileno al estándar `XX.XXX.XXX-X` (o `X.XXX.XXX-X`).
 */
export function formatearRutChileno(rut) {
  const limpio = limpiarRutChileno(rut);
  if (limpio.length < 2) return limpio;

  const cuerpo = limpio.slice(0, -1);
  const dv = limpio.slice(-1);
  const cuerpoConPuntos = cuerpo.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${cuerpoConPuntos}-${dv}`;
}

/**
 * Valida si un RUT chileno es estructural y matemáticamente válido (módulo 11).
 */
export function validarRutChileno(rut) {
  const limpio = limpiarRutChileno(rut);
  if (!/^[0-9]{7,8}[0-9K]$/.test(limpio)) {
    return false;
  }
  const cuerpo = limpio.slice(0, -1);
  const dv = limpio.slice(-1);
  return calcularDigitoVerificadorRut(cuerpo) === dv;
}

/**
 * Normaliza un arreglo de códigos `USR-XXXXXX` eliminando duplicados e inválidos.
 */
export function normalizarUsuariosVinculados(lista = []) {
  if (!Array.isArray(lista)) return [];
  const unicos = new Set();
  for (const item of lista) {
    const cod = String(item ?? '').trim().toUpperCase();
    if (esCodigoUsuarioValido(cod)) {
      unicos.add(cod);
    }
  }
  return Array.from(unicos);
}

/**
 * Valida y limpia los campos del formulario de Cliente (CRM).
 */
export function validarDatosCliente(datos = {}) {
  const errores = [];
  const nombre = typeof datos.nombre === 'string' ? datos.nombre.trim() : '';
  const rutFormateado = formatearRutChileno(datos.rut || '');
  const tipoServicio = typeof datos.tipoServicio === 'string' ? datos.tipoServicio.trim() : '';
  const estado = typeof datos.estado === 'string' && datos.estado.trim()
    ? datos.estado.trim()
    : ESTADOS_CLIENTE_CRM.ACTIVO;

  const contacto = datos.contactoPrincipal && typeof datos.contactoPrincipal === 'object'
    ? datos.contactoPrincipal
    : {};
  const contactoLimpio = {
    nombre: String(contacto.nombre || '').trim(),
    cargo: String(contacto.cargo || '').trim(),
    telefono: String(contacto.telefono || '').trim(),
    email: String(contacto.email || '').trim()
  };

  const ubicacion = datos.ubicacion && typeof datos.ubicacion === 'object'
    ? datos.ubicacion
    : {};
  const ubicacionLimpia = {
    ciudad: String(ubicacion.ciudad || '').trim(),
    direccion: String(ubicacion.direccion || '').trim(),
    referenciaTerreno: String(ubicacion.referenciaTerreno || '').trim()
  };

  if (!nombre) {
    errores.push('La razón social o nombre del cliente es obligatorio.');
  }
  if (!validarRutChileno(rutFormateado)) {
    errores.push('El RUT ingresado no es válido (usa formato XX.XXX.XXX-X).');
  }
  if (!TIPOS_SERVICIO_CRM.includes(tipoServicio)) {
    errores.push('Selecciona un tipo de servicio válido.');
  }
  if (!ESTADOS_CLIENTE_VALIDOS.includes(estado)) {
    errores.push(`Estado de cliente inválido: ${estado}.`);
  }
  if (!contactoLimpio.nombre) {
    errores.push('El nombre del contacto principal es obligatorio.');
  }
  if (contactoLimpio.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactoLimpio.email)) {
    errores.push('El correo electrónico del contacto principal no tiene un formato válido.');
  }

  return {
    valido: errores.length === 0,
    errores,
    datosLimpios: {
      nombre,
      rut: rutFormateado,
      tipoServicio,
      estado,
      contactoPrincipal: contactoLimpio,
      ubicacion: ubicacionLimpia,
      usuariosVinculados: normalizarUsuariosVinculados(datos.usuariosVinculados)
    }
  };
}

/**
 * Construye el payload inicial para crear un cliente en Firestore o almacenamiento local.
 */
export function construirDocumentoCliente(
  datos,
  ahora = new Date(),
  convertirTimestamp = (d) => d
) {
  const validacion = validarDatosCliente(datos);
  if (!validacion.valido) {
    throw new Error(validacion.errores.join(' '));
  }

  const codigo = String(datos.codigo || '').trim().toUpperCase();
  if (!esCodigoClienteValido(codigo)) {
    throw new Error(`Código de cliente inválido: ${codigo}. Debe cumplir CLI-0001.`);
  }

  const fecha = normalizarFecha(ahora, 'ahora');
  const marcaTiempo = convertirTimestamp(fecha);
  const id = String(datos.id || codigo).trim();
  const limpio = validacion.datosLimpios;

  const bitacora = [
    {
      fecha: fecha.toISOString(),
      autor: 'Soporte / Admin',
      tipo: 'Alta en CRM',
      texto: `Cliente registrado: ${limpio.nombre} (RUT ${limpio.rut}) · ${limpio.tipoServicio}.`
    }
  ];

  return {
    id,
    codigo,
    nombre: limpio.nombre,
    rut: limpio.rut,
    tipoServicio: limpio.tipoServicio,
    estado: limpio.estado,
    contactoPrincipal: limpio.contactoPrincipal,
    ubicacion: limpio.ubicacion,
    usuariosVinculados: limpio.usuariosVinculados,
    bitacora,
    creadoEn: marcaTiempo,
    actualizadoEn: marcaTiempo
  };
}

/**
 * Construye una entrada cronológica de bitácora comercial / terreno.
 */
export function construirEntradaBitacora(
  { autor = 'Soporte / Admin', tipo = 'Observación comercial', texto },
  ahora = new Date()
) {
  const textoLimpio = typeof texto === 'string' ? texto.trim() : '';
  if (!textoLimpio) {
    throw new Error('Escribe el contenido de la nota antes de guardar en la bitácora.');
  }
  const fecha = normalizarFecha(ahora, 'ahora');
  return {
    fecha: fecha.toISOString(),
    autor: String(autor || 'Soporte / Admin').trim(),
    tipo: String(tipo || 'Observación comercial').trim(),
    texto: textoLimpio
  };
}

/**
 * Construye un mapa `user_id -> cliente` para consultas O(1) en Tickets, Inventario y Solicitantes.
 */
export function construirMapaUsuarioACliente(clientes = []) {
  const mapa = new Map();
  for (const cli of clientes) {
    const vinculados = Array.isArray(cli?.usuariosVinculados) ? cli.usuariosVinculados : [];
    for (const userId of vinculados) {
      const cod = String(userId || '').trim().toUpperCase();
      if (cod && !mapa.has(cod)) {
        mapa.set(cod, cli);
      }
    }
  }
  return mapa;
}

/**
 * Calcula las 4 métricas KPI del módulo Clientes (CRM).
 */
export function calcularMetricasCrm(clientes = [], usuarios = []) {
  let clientesActivos = 0;
  let conContratoMensual = 0;
  let enGarantia = 0;
  const usuariosConEmpresa = new Set();

  for (const cli of clientes) {
    if (cli?.estado === ESTADOS_CLIENTE_CRM.ACTIVO) clientesActivos += 1;
    if (cli?.tipoServicio === 'Contrato Mensual') conContratoMensual += 1;
    if (cli?.estado === ESTADOS_CLIENTE_CRM.EN_GARANTIA) enGarantia += 1;

    const vinculados = Array.isArray(cli?.usuariosVinculados) ? cli.usuariosVinculados : [];
    for (const u of vinculados) {
      usuariosConEmpresa.add(String(u).trim().toUpperCase());
    }
  }

  let solicitantesSinEmpresa = 0;
  for (const u of usuarios) {
    const cod = String(u?.user_id || '').trim().toUpperCase();
    if (cod && !usuariosConEmpresa.has(cod)) {
      solicitantesSinEmpresa += 1;
    }
  }

  return {
    totalClientes: clientes.length,
    clientesActivos,
    conContratoMensual,
    enGarantia,
    solicitantesSinEmpresa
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

/**
 * Genera el archivo CSV de Clientes CRM (UTF-8 con BOM, delimitador `;`).
 */
export function generarCsvClientes(clientes = [], statsPorCliente = {}, opciones = {}) {
  const separador = opciones.separador || ';';
  const incluirBom = opciones.incluirBom !== false;

  const encabezados = [
    'Código',
    'Razón Social / Cliente',
    'RUT',
    'Tipo de Servicio',
    'Estado',
    'Contacto Principal',
    'Cargo',
    'Teléfono',
    'Email',
    'Ciudad',
    'Dirección',
    'Referencia Terreno',
    'Usuarios Vinculados (USR)',
    'Equipos Asignados',
    'Tickets Abiertos',
    'Tickets Totales',
    'Registrado en'
  ];

  const filas = [encabezados.map((h) => escaparCeldaCsv(h, separador)).join(separador)];

  for (const cli of clientes) {
    const idCli = cli?.id || cli?.codigo;
    const stats = statsPorCliente[idCli] || { equipos: 0, ticketsAbiertos: 0, ticketsTotales: 0 };
    const usuarios = Array.isArray(cli?.usuariosVinculados) ? cli.usuariosVinculados.join(', ') : '';

    const fila = [
      cli?.codigo || '',
      cli?.nombre || '',
      cli?.rut || '',
      cli?.tipoServicio || '',
      cli?.estado || '',
      cli?.contactoPrincipal?.nombre || '',
      cli?.contactoPrincipal?.cargo || '',
      cli?.contactoPrincipal?.telefono || '',
      cli?.contactoPrincipal?.email || '',
      cli?.ubicacion?.ciudad || '',
      cli?.ubicacion?.direccion || '',
      cli?.ubicacion?.referenciaTerreno || '',
      usuarios,
      Number(stats.equipos || 0),
      Number(stats.ticketsAbiertos || 0),
      Number(stats.ticketsTotales || 0),
      formatearFechaCsv(cli?.creadoEn)
    ];

    filas.push(fila.map((c) => escaparCeldaCsv(c, separador)).join(separador));
  }

  const cuerpo = filas.join('\r\n');
  return incluirBom ? `\uFEFF${cuerpo}` : cuerpo;
}
