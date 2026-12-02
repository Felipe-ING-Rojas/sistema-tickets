/**
 * Conjunto de pruebas unitarias para `src/utils/ticketRules.js`.
 * Cubre:
 * - Generación/validación de códigos USR-XXXXXX y registro en texto libre
 * - Cálculo de día calendario en America/Santiago (00:00–23:59, medianoche y DST)
 * - Detección de tickets de hoy vs pendientes de días anteriores
 * - Alerta de vencimiento pasado 24 horas
 * - Extensión de plazo con tope estricto de 48 horas desde creación
 * - Métricas mensuales, SLA 24h y distribución por estado y área
 */

import {
  ESTADOS_TECNICO,
  EQUIPO_TECNICO_DEFECTO,
  calcularAlertasEnVivo,
  calcularCargaPorTecnico,
  construirBackupJson,
  generarCodigoTecnico,
  validarDatosTecnico,
  validarEstructuraBackupJson
} from '../src/core/opsAdminRules.js';
import {
  ROLES_DEFECTO,
  crearMapaPermisos,
  crearSesionSuperAdmin,
  generarCodigoRol,
  obtenerResumenModulosRol,
  puedeAccederVista,
  tienePermiso,
  validarDatosRol
} from '../src/core/rolesRules.js';
import {
  ESTADOS_COTIZACION,
  ESTADOS_OT,
  TIPOS_TRABAJO_OT,
  calcularCostoMaterialesOt,
  calcularMetricasCotizaciones,
  calcularMetricasOt,
  calcularSubtotalLineaCotizacion,
  calcularTotalesCotizacion,
  construirDocumentoCotizacion,
  construirDocumentoOt,
  esCodigoCotizacionValido,
  esCodigoOtValido,
  formatearClp,
  generarCodigoCotizacion,
  generarCodigoOt,
  generarCsvCotizaciones,
  generarCsvOrdenesTrabajo
} from '../src/modules/erp/erpRules.js';
import {
  ESTADOS_CLIENTE_CRM,
  TIPOS_BITACORA_CRM,
  calcularMetricasCrm,
  construirDocumentoCliente,
  construirEntradaBitacora,
  construirMapaUsuarioACliente,
  esCodigoClienteValido,
  formatearRutChileno,
  generarCodigoCliente,
  generarCsvClientes,
  normalizarUsuariosVinculados,
  validarDatosCliente,
  validarRutChileno
} from '../src/modules/crm/crmRules.js';
import {
  ESTADOS_EQUIPO,
  aplicarAsignacionEquipo,
  aplicarCambioEstadoEquipo,
  aplicarDevolucionEquipo,
  calcularMetricasInventario,
  construirDocumentoEquipo,
  construirEventoTicketEnEquipo,
  generarCodigoEquipo,
  generarCsvInventario
} from '../src/modules/inventory/inventoryRules.js';
import {
  ESTADOS_TICKET,
  ETAPAS_KANBAN,
  HORAS_LIMITE_MAXIMO,
  HORAS_VENCIMIENTO_INICIAL,
  MS_POR_HORA,
  ZONA_HORARIA_OBJETIVO,
  calcularExtensionPlazo,
  calcularFechasInicialesTicket,
  calcularMetricasCsat,
  calcularMetricasMensuales,
  clasificarTicketsSoporte,
  esCodigoUsuarioValido,
  esTicketDeHoy,
  esTicketNuevoDeHoy,
  esTicketPendienteDiaAnterior,
  estaVencido24h,
  evaluarEstadoPlazoTicket,
  formatearDuracion,
  formatearHorasMinutos,
  generarCodigoUsuario,
  generarCsvTickets,
  obtenerClaveDiaSantiago,
  obtenerClaveMesSantiago,
  obtenerEtapaOperativaTicket,
  obtenerEtiquetaEstadoTicket,
  obtenerRangoDiaSantiago,
  obtenerRangoMesSantiago,
  puedeReabrirTicketUsuario,
  validarCalificacionCsat,
  validarPassword,
  validarRegistroUsuario
} from '../src/modules/tickets/ticketRules.js';

function assert(condicion, mensaje) {
  if (!condicion) {
    throw new Error(mensaje);
  }
}

function assertIgual(actual, esperado, mensaje) {
  if (actual !== esperado) {
    throw new Error(`${mensaje} (esperado: ${esperado}, actual: ${actual})`);
  }
}

export function ejecutarPruebasTicketRules() {
  const casos = [];

  function prueba(nombre, fn) {
    try {
      fn();
      casos.push({ nombre, ok: true, error: null });
    } catch (err) {
      casos.push({ nombre, ok: false, error: err?.message || String(err) });
    }
  }

  // --- Registro y códigos ---
  prueba('generarCodigoUsuario genera formato USR-XXXXXX válido', () => {
    for (let i = 0; i < 20; i += 1) {
      const codigo = generarCodigoUsuario();
      assert(esCodigoUsuarioValido(codigo), `Código inválido: ${codigo}`);
    }
    assert(!esCodigoUsuarioValido('USR-123'), 'Debe rechazar códigos cortos');
    assert(!esCodigoUsuarioValido('usr-ABC123'), 'Debe rechazar minúsculas');
  });

  prueba('validarRegistroUsuario exige campos de texto libre no vacíos', () => {
    const ok = validarRegistroUsuario({
      nombre_apellido: '  Camila Rojas  ',
      area_trabajo: '  Operaciones Sur  '
    });
    assert(ok.valido, 'Debe validar campos con contenido');
    assertIgual(ok.datosLimpios.nombre_apellido, 'Camila Rojas', 'Trim nombre_apellido');
    assertIgual(ok.datosLimpios.area_trabajo, 'Operaciones Sur', 'Trim area_trabajo');

    const fail = validarRegistroUsuario({ nombre_apellido: '   ', area_trabajo: '' });
    assert(!fail.valido, 'Debe rechazar campos vacíos');
    assertIgual(fail.errores.length, 2, 'Debe reportar 2 errores');
  });

  prueba('validarPassword exige mínimo 6 caracteres y coincidencia de confirmación', () => {
    assert(!validarPassword('12345', '12345').valido, 'Debe rechazar < 6 caracteres');
    assert(!validarPassword('123456', '654321').valido, 'Debe rechazar contraseñas distintas');
    assert(validarPassword('clave123', 'clave123').valido, 'Debe aceptar contraseña válida coincidente');
  });

  // --- Zona horaria America/Santiago ---
  prueba('ZONA_HORARIA_OBJETIVO es America/Santiago', () => {
    assertIgual(ZONA_HORARIA_OBJETIVO, 'America/Santiago', 'Zona horaria obligatoria');
  });

  prueba('Cambio de día exacto 23:59:59 -> 00:00:00 en America/Santiago', () => {
    const antes = new Date('2026-11-30T23:59:59-03:00');
    const medianoche = new Date('2026-12-01T00:00:00-03:00');
    assertIgual(obtenerClaveDiaSantiago(antes), '2026-11-30', 'Clave 23:59:59');
    assertIgual(obtenerClaveDiaSantiago(medianoche), '2026-12-01', 'Clave 00:00:00');
    assertIgual(obtenerClaveMesSantiago(antes), '2026-11', 'Mes 2026-11');
    assertIgual(obtenerClaveMesSantiago(medianoche), '2026-12', 'Mes 2026-12');
  });

  prueba('obtenerRangoDiaSantiago cubre 00:00:00.000 a 23:59:59.999 incluso en cambio DST', () => {
    const diaNormal = obtenerRangoDiaSantiago(new Date('2026-11-30T15:00:00-03:00'));
    assertIgual(diaNormal.fechaClave, '2026-11-30', 'Fecha clave normal');
    assertIgual(
      diaNormal.finDia.getTime() - diaNormal.inicioDia.getTime(),
      24 * MS_POR_HORA - 1,
      'Día normal dura exactamente 24h - 1ms'
    );

    // 2026-09-06: Chile adelanta reloj de 00:00 a 01:00
    const diaDst = obtenerRangoDiaSantiago(new Date('2026-09-06T12:00:00-03:00'));
    assertIgual(diaDst.fechaClave, '2026-09-06', 'Fecha clave DST');
    assertIgual(obtenerClaveDiaSantiago(diaDst.inicioDia), '2026-09-06', 'Inicio DST dentro del día');
    assertIgual(obtenerClaveDiaSantiago(diaDst.finDia), '2026-09-06', 'Fin DST dentro del día');
  });

  prueba('obtenerRangoMesSantiago delimita inicio y fin de mes exacto', () => {
    const rango = obtenerRangoMesSantiago(new Date('2026-11-15T10:00:00-03:00'));
    assertIgual(rango.mesClave, '2026-11', 'Mes clave noviembre');
    assertIgual(obtenerClaveDiaSantiago(rango.inicioMes), '2026-11-01', 'Primer día de noviembre');
    assertIgual(obtenerClaveDiaSantiago(rango.finMes), '2026-11-30', 'Último día de noviembre');
  });

  // --- Detección de hoy vs días anteriores ---
  prueba('Ticket de hoy aparece en Tickets Nuevos y migra a Pendientes a las 00:00', () => {
    const creado = new Date('2026-11-30T22:15:00-03:00');
    const fechas = calcularFechasInicialesTicket(creado);
    const ticket = {
      ticket_id: 'T-CAMBIO-DIA',
      estado: ESTADOS_TICKET.PENDIENTE,
      ...fechas
    };

    const finDeHoy = new Date('2026-11-30T23:59:59-03:00');
    assert(esTicketDeHoy(ticket, finDeHoy), 'Debe ser de hoy a las 23:59:59');
    assert(esTicketNuevoDeHoy(ticket, finDeHoy), 'Debe estar en Nuevos Hoy a las 23:59:59');
    assert(!esTicketPendienteDiaAnterior(ticket, finDeHoy), 'No es de día anterior a las 23:59:59');

    const diaSiguiente = new Date('2026-12-01T00:00:00-03:00');
    assert(!esTicketDeHoy(ticket, diaSiguiente), 'Deja de ser de hoy a las 00:00:00');
    assert(!esTicketNuevoDeHoy(ticket, diaSiguiente), 'Sale de Tickets Nuevos a las 00:00:00');
    assert(esTicketPendienteDiaAnterior(ticket, diaSiguiente), 'Pasa a Pendientes a las 00:00:00');
    assert(!estaVencido24h(ticket, diaSiguiente), 'A las 00:00:00 aún no supera las 24h');
  });

  // --- Regla de 24h y tope estricto de 48h ---
  prueba('calcularFechasInicialesTicket fija +24h de vencimiento y +48h límite máximo', () => {
    const t0 = new Date('2026-11-29T10:00:00-03:00');
    const fechas = calcularFechasInicialesTicket(t0);
    assertIgual(
      fechas.vence_en.getTime() - t0.getTime(),
      HORAS_VENCIMIENTO_INICIAL * MS_POR_HORA,
      'vence_en = creado_en + 24h'
    );
    assertIgual(
      fechas.limite_maximo_en.getTime() - t0.getTime(),
      HORAS_LIMITE_MAXIMO * MS_POR_HORA,
      'limite_maximo_en = creado_en + 48h'
    );
  });

  prueba('estaVencido24h activa alerta estrictamente cuando ahora > vence_en y estado pendiente', () => {
    const t0 = new Date('2026-11-29T10:00:00-03:00');
    const ticket = { ticket_id: 'T-24H', estado: ESTADOS_TICKET.PENDIENTE, ...calcularFechasInicialesTicket(t0) };

    assert(!estaVencido24h(ticket, new Date(t0.getTime() + 24 * MS_POR_HORA)), 'Exacto a las 24h no está vencido');
    assert(estaVencido24h(ticket, new Date(t0.getTime() + 24 * MS_POR_HORA + 1)), '1 ms pasado las 24h está vencido');

    const resuelto = { ...ticket, estado: ESTADOS_TICKET.RESUELTO };
    assert(!estaVencido24h(resuelto, new Date(t0.getTime() + 30 * MS_POR_HORA)), 'Ticket resuelto nunca marca vencido');
  });

  prueba('calcularExtensionPlazo permite extender dentro de 48h y bloquea al superar o alcanzar 48h', () => {
    const t0 = new Date('2026-11-29T10:00:00-03:00');
    const ticket = { ticket_id: 'T-48H', estado: ESTADOS_TICKET.PENDIENTE, ...calcularFechasInicialesTicket(t0) };

    // A las 20h, extiende +12h (base vence_en 24h -> 36h <= 48h)
    const extValida = calcularExtensionPlazo(ticket, { horasExtension: 12 }, new Date(t0.getTime() + 20 * MS_POR_HORA));
    assert(extValida.valido, 'Extensión dentro de 48h debe ser válida');
    assertIgual(extValida.nuevaFechaVencimiento.getTime(), t0.getTime() + 36 * MS_POR_HORA, 'Nuevo vencimiento en 36h');

    // Con vencimiento en 36h, intentar +24h (60h > 48h) debe bloquearse
    const ticket36h = { ...ticket, vence_en: extValida.nuevaFechaVencimiento };
    const extExcede = calcularExtensionPlazo(ticket36h, { horasExtension: 24 }, new Date(t0.getTime() + 26 * MS_POR_HORA));
    assert(!extExcede.valido, 'Debe bloquear extensión > 48h');
    assertIgual(extExcede.codigo, 'EXCEDE_LIMITE_48H', 'Código EXCEDE_LIMITE_48H');

    // Con ajustarAlTope=true ajusta exactamente a 48h
    const extTope = calcularExtensionPlazo(ticket36h, { horasExtension: 24, ajustarAlTope: true }, new Date(t0.getTime() + 26 * MS_POR_HORA));
    assert(extTope.valido && extTope.fueAjustadaAlTope, 'Ajuste al tope 48h');
    assertIgual(extTope.nuevaFechaVencimiento.getTime(), ticket.limite_maximo_en.getTime(), 'Tope exacto en 48h');

    // Una vez alcanzado el tope de 48h, queda deshabilitada cualquier nueva extensión
    const ticketAlTope = { ...ticket, vence_en: extTope.nuevaFechaVencimiento };
    const estadoTope = evaluarEstadoPlazoTicket(ticketAlTope, new Date(t0.getTime() + 38 * MS_POR_HORA));
    assert(estadoTope.alcanzoLimite48h && !estadoTope.puedeExtender, 'Deshabilita extensión al alcanzar 48h');

    const extBloqueada = calcularExtensionPlazo(ticketAlTope, { horasExtension: 1 }, new Date(t0.getTime() + 38 * MS_POR_HORA));
    assert(!extBloqueada.valido, 'Bloquea extensión tras alcanzar 48h');
    assertIgual(extBloqueada.codigo, 'LIMITE_48H_ALCANZADO', 'Código LIMITE_48H_ALCANZADO');
  });

  prueba('calcularExtensionPlazo rechaza tickets cerrados o fechas no posteriores', () => {
    const t0 = new Date('2026-11-29T10:00:00-03:00');
    const cerrado = { ticket_id: 'T-CER', estado: ESTADOS_TICKET.RECHAZADO, ...calcularFechasInicialesTicket(t0) };
    const resCerrado = calcularExtensionPlazo(cerrado, { horasExtension: 6 }, new Date(t0.getTime() + 10 * MS_POR_HORA));
    assert(!resCerrado.valido && resCerrado.codigo === 'TICKET_NO_PENDIENTE', 'Rechaza ticket cerrado');

    const pendiente = { ...cerrado, estado: ESTADOS_TICKET.PENDIENTE };
    const resAnterior = calcularExtensionPlazo(
      pendiente,
      { nuevaFechaVencimiento: new Date(t0.getTime() + 12 * MS_POR_HORA) },
      new Date(t0.getTime() + 10 * MS_POR_HORA)
    );
    assert(!resAnterior.valido && resAnterior.codigo === 'FECHA_NO_POSTERIOR', 'Rechaza fecha <= vence_en');
  });

  // --- Clasificación Soporte y Métricas Mensuales ---
  prueba('clasificarTicketsSoporte y calcularMetricasMensuales calculan KPIs, SLA 24h y áreas', () => {
    const ahora = new Date('2026-11-30T18:00:00-03:00');
    const ts = (iso) => ({ toDate: () => new Date(iso) });

    const lista = [
      {
        ticket_id: 'M1',
        area_trabajo: 'TI',
        estado: ESTADOS_TICKET.RESUELTO,
        creado_en: ts('2026-11-10T10:00:00-03:00'),
        vence_en: ts('2026-11-11T10:00:00-03:00'),
        limite_maximo_en: ts('2026-11-12T10:00:00-03:00'),
        primera_respuesta_en: ts('2026-11-10T10:30:00-03:00'),
        resuelto_en: ts('2026-11-10T14:00:00-03:00') // 4h (<= 24h)
      },
      {
        ticket_id: 'M2',
        area_trabajo: 'ti',
        estado: ESTADOS_TICKET.RESUELTO,
        creado_en: ts('2026-11-12T10:00:00-03:00'),
        vence_en: ts('2026-11-13T10:00:00-03:00'),
        limite_maximo_en: ts('2026-11-14T10:00:00-03:00'),
        resuelto_en: ts('2026-11-13T16:00:00-03:00') // 30h (> 24h)
      },
      {
        ticket_id: 'M3',
        area_trabajo: 'Finanzas',
        estado: ESTADOS_TICKET.PENDIENTE,
        creado_en: ts('2026-11-30T15:00:00-03:00'),
        vence_en: ts('2026-12-01T15:00:00-03:00'),
        limite_maximo_en: ts('2026-12-02T15:00:00-03:00')
      },
      {
        ticket_id: 'M4',
        area_trabajo: 'Finanzas',
        estado: ESTADOS_TICKET.PENDIENTE,
        creado_en: ts('2026-11-28T10:00:00-03:00'),
        vence_en: ts('2026-11-29T10:00:00-03:00'),
        limite_maximo_en: ts('2026-11-30T10:00:00-03:00')
      },
      {
        ticket_id: 'M5',
        area_trabajo: 'Bodega',
        estado: ESTADOS_TICKET.RECHAZADO,
        creado_en: ts('2026-11-18T09:00:00-03:00'),
        resuelto_en: ts('2026-11-18T11:00:00-03:00')
      },
      {
        ticket_id: 'M6',
        area_trabajo: 'RRHH',
        estado: ESTADOS_TICKET.NULO,
        creado_en: ts('2026-11-19T09:00:00-03:00'),
        resuelto_en: ts('2026-11-19T10:00:00-03:00')
      }
    ];

    const clasif = clasificarTicketsSoporte(lista, ahora);
    assertIgual(clasif.nuevosHoy.length, 1, '1 ticket nuevo hoy');
    assertIgual(clasif.pendientesAnteriores.length, 1, '1 ticket pendiente de días anteriores');
    assertIgual(clasif.vencidos24h.length, 1, '1 ticket vencido >24h');

    const metricas = calcularMetricasMensuales(lista, ahora);
    assertIgual(metricas.resueltosMesActual, 2, '2 resueltos del mes');
    assertIgual(metricas.pendientesTotales, 2, '2 pendientes activos');
    assertIgual(metricas.vencidos24h, 1, '1 vencido >24h');
    assertIgual(metricas.rechazadosMesActual, 1, '1 rechazado');
    assertIgual(metricas.nulosMesActual, 1, '1 nulo');
    assertIgual(metricas.porcentajeResueltos24h, 50, '50% resueltos dentro de 24h');
    assertIgual(metricas.tiempoPromedioResolucionHoras, 17, 'Promedio resolución (4+30)/2 = 17h');
    assertIgual(metricas.tiempoPromedioResolucionHorasMinutos, '17 h', 'Formato horas/min resolución');
    const areaTI = metricas.distribucionPorArea.find((a) => a.area === 'TI');
    assert(Boolean(areaTI), 'Existe área TI agrupada');
    assertIgual(areaTI.total, 2, 'Total área TI === 2 (agrupado TI + ti)');
    assertIgual(metricas.distribucionPorArea[0].area, 'Finanzas', 'Empate ordenado alfabéticamente (Finanzas antes de TI)');
    assertIgual(formatearDuracion(90 * 60 * 1000), '1 h 30 min', 'formatearDuracion 90 min');
    assertIgual(formatearHorasMinutos(26 * MS_POR_HORA + 15 * 60 * 1000), '26 h 15 min', 'formatearHorasMinutos >24h');
  });

  prueba('obtenerEtapaOperativaTicket y generarCsvTickets funcionan con compatibilidad retroactiva', () => {
    assertIgual(obtenerEtapaOperativaTicket({ estado: ESTADOS_TICKET.PENDIENTE }), ETAPAS_KANBAN.ABIERTO, 'Ticket pendiente antiguo mapea a abierto');
    assertIgual(obtenerEtapaOperativaTicket({ estado: ESTADOS_TICKET.PENDIENTE, etapa_operativa: ETAPAS_KANBAN.EN_PROCESO }), ETAPAS_KANBAN.EN_PROCESO, 'Respeta etapa en_proceso');
    assertIgual(obtenerEtapaOperativaTicket({ estado: ESTADOS_TICKET.RESUELTO }), ETAPAS_KANBAN.RESUELTO, 'Resuelto mapea a resuelto');
    assertIgual(obtenerEtiquetaEstadoTicket({ estado: ESTADOS_TICKET.PENDIENTE, etapa_operativa: ETAPAS_KANBAN.ESPERANDO_CLIENTE }), 'Esperando Cliente', 'Etiqueta Esperando Cliente');

    const csv = generarCsvTickets([
      {
        ticket_id: 'TCK-1',
        estado: 'pendiente',
        etapa_operativa: 'en_proceso',
        prioridad: 'alta',
        titulo: 'Error; con "comillas"',
        descripcion: 'Línea 1\nLínea 2',
        user_id: 'USR-ABC123',
        nombre_apellido: 'Camila Rojas',
        area_trabajo: 'Finanzas',
        creado_en: '2026-12-01T14:00:00Z',
        vence_en: '2026-12-02T14:00:00Z',
        limite_maximo_en: '2026-12-03T14:00:00Z',
        extensiones_count: 1,
        nota_resolucion: 'En revisión'
      }
    ]);
    assert(csv.startsWith('\uFEFFID Ticket;'), 'Incluye UTF-8 BOM y encabezado con ;');
    assert(csv.includes('"Error; con ""comillas"""'), 'Escapa delimitador y comillas correctamente');
    assert(csv.includes('"Línea 1\nLínea 2"'), 'Encierra saltos de línea entre comillas');
  });

  prueba('Inventario: alta, generación correlativa, asignación, devolución y trazabilidad en historial', () => {
    assertIgual(generarCodigoEquipo([]), 'EQ-0001', 'Primer equipo debe ser EQ-0001');
    assertIgual(generarCodigoEquipo([{ codigo: 'EQ-0001' }, { codigo: 'EQ-0004' }]), 'EQ-0005', 'Correlativo siguiente EQ-0005');

    const ahora = new Date('2026-12-01T15:00:00Z');
    const equipo = construirDocumentoEquipo(
      {
        codigo: 'EQ-0001',
        categoria: 'Notebook',
        marca: 'HP',
        modelo: 'Victus 15',
        numeroSerie: '5CD1234',
        estado: ESTADOS_EQUIPO.DISPONIBLE,
        notas: '16GB RAM'
      },
      ahora,
      (d) => d.toISOString()
    );
    assertIgual(equipo.estado, ESTADOS_EQUIPO.DISPONIBLE, 'Equipo nace Disponible');
    assertIgual(equipo.historial.length, 1, 'Alta registrada en historial');
    assertIgual(equipo.historial[0].tipo, 'alta', 'Primer evento tipo alta');

    const asignacion = aplicarAsignacionEquipo(
      equipo,
      {
        usuario: { user_id: 'USR-AB12CD', nombre_apellido: 'Camila Rojas', area_trabajo: 'TI' },
        observacion: 'Entrega con cargador'
      },
      new Date('2026-12-01T16:00:00Z'),
      (d) => d.toISOString()
    );
    const equipoAsignado = { ...equipo, ...asignacion };
    assertIgual(equipoAsignado.estado, ESTADOS_EQUIPO.ASIGNADO, 'Estado cambia a Asignado');
    assertIgual(equipoAsignado.asignadoA.codigoUsuario, 'USR-AB12CD', 'Asignado a USR-AB12CD');
    assertIgual(equipoAsignado.historial.length, 2, 'Historial registra asignación');
    assertIgual(equipoAsignado.historial[1].tipo, 'asignacion', 'Evento tipo asignacion');

    const evTicket = construirEventoTicketEnEquipo(
      {
        ticketId: 'TCK-99',
        tipo: 'intervencion',
        detalle: '[Resuelto] Cambio de pasta térmica',
        usuarioCodigo: 'USR-AB12CD',
        usuarioNombre: 'Soporte'
      },
      new Date('2026-12-01T17:00:00Z')
    );
    equipoAsignado.historial.push(evTicket);
    assertIgual(equipoAsignado.historial[2].ticketId, 'TCK-99', 'Ticket registrado en hoja de vida');

    const devolucion = aplicarDevolucionEquipo(
      equipoAsignado,
      { observacion: 'Devuelto sin daños', nuevoEstado: ESTADOS_EQUIPO.DISPONIBLE },
      new Date('2026-12-01T18:00:00Z'),
      (d) => d.toISOString()
    );
    const equipoDevuelto = { ...equipoAsignado, ...devolucion };
    assertIgual(equipoDevuelto.estado, ESTADOS_EQUIPO.DISPONIBLE, 'Devuelto vuelve a Disponible');
    assertIgual(equipoDevuelto.asignadoA, null, 'asignadoA queda null al devolver');
    assertIgual(equipoDevuelto.historial.length, 4, 'Historial acumula 4 eventos');

    let falloBaja = false;
    try {
      const baja = aplicarCambioEstadoEquipo(
        equipoDevuelto,
        { nuevoEstado: ESTADOS_EQUIPO.DE_BAJA, observacion: 'Obsoleto' },
        new Date('2026-12-01T19:00:00Z'),
        (d) => d.toISOString()
      );
      aplicarAsignacionEquipo(
        { ...equipoDevuelto, ...baja },
        { usuario: { user_id: 'USR-AB12CD', nombre_apellido: 'Camila Rojas', area_trabajo: 'TI' } }
      );
    } catch {
      falloBaja = true;
    }
    assert(falloBaja, 'No permite asignar un equipo De Baja');

    const kpis = calcularMetricasInventario([
      equipoDevuelto,
      { ...equipoAsignado, codigo: 'EQ-0002' },
      { codigo: 'EQ-0003', estado: ESTADOS_EQUIPO.EN_REPARACION },
      { codigo: 'EQ-0004', estado: ESTADOS_EQUIPO.DE_BAJA }
    ]);
    assertIgual(kpis.total, 4, 'Total inventario 4');
    assertIgual(kpis.disponibles, 1, 'Disponibles 1');
    assertIgual(kpis.asignados, 1, 'Asignados 1');
    assertIgual(kpis.enReparacionOBaja, 2, 'En Reparación / Baja 2');

    const csvInv = generarCsvInventario([equipoDevuelto], { 'EQ-0001': 1 });
    assert(csvInv.startsWith('\uFEFFCódigo;Categoría;'), 'CSV inventario incluye BOM y encabezado');
    assert(csvInv.includes('EQ-0001;Notebook;HP;Victus 15'), 'CSV inventario incluye datos del equipo');
  });

  // --- CRM Clientes (RUT chileno, vinculación USR, métricas y bitácora) ---
  prueba('CRM: formateo y validación matemática (módulo 11) de RUT chileno', () => {
    assertIgual(formatearRutChileno('123456785'), '12.345.678-5', 'Formatea 8 dígitos + DV');
    assertIgual(formatearRutChileno('11111112k'), '11.111.112-K', 'Normaliza dígito K a mayúscula');
    assertIgual(formatearRutChileno('760000000'), '76.000.000-0', 'Calcula formato con DV 0');

    assert(validarRutChileno('12.345.678-5'), 'Acepta RUT válido con puntos y guión');
    assert(validarRutChileno('11111112k'), 'Acepta RUT válido sin formato con k minúscula');
    assert(validarRutChileno('76.000.000-0'), 'Acepta RUT válido con DV 0');
    assert(!validarRutChileno('12.345.678-9'), 'Rechaza RUT con dígito verificador inválido');
    assert(!validarRutChileno('123-4'), 'Rechaza RUT demasiado corto');
    assert(!validarRutChileno(''), 'Rechaza RUT vacío');
  });

  prueba('CRM: código correlativo, alta de cliente, bitácora, vinculación USR y métricas', () => {
    assertIgual(generarCodigoCliente([]), 'CLI-0001', 'Primer cliente debe ser CLI-0001');
    assertIgual(
      generarCodigoCliente([{ codigo: 'CLI-0001' }, { codigo: 'CLI-0003' }]),
      'CLI-0004',
      'Correlativo siguiente CLI-0004'
    );
    assert(esCodigoClienteValido('CLI-0001'), 'Código CLI-0001 válido');
    assert(!esCodigoClienteValido('CLI-12'), 'Rechaza código corto');

    const valError = validarDatosCliente({
      nombre: '',
      rut: '12.345.678-9',
      tipoServicio: 'Invalido',
      contactoPrincipal: { nombre: '' }
    });
    assert(!valError.valido && valError.errores.length >= 3, 'Reporta errores de validación CRM');

    const ahora = new Date('2026-12-01T18:00:00Z');
    const cli1 = construirDocumentoCliente(
      {
        codigo: 'CLI-0001',
        nombre: 'Constructora Andina SpA',
        rut: '760000000',
        tipoServicio: 'Contrato Mensual',
        estado: ESTADOS_CLIENTE_CRM.ACTIVO,
        contactoPrincipal: {
          nombre: 'Rodrigo Muñoz',
          cargo: 'Gerente TI',
          telefono: '+56 9 1111 2222',
          email: 'rodrigo@andina.cl'
        },
        ubicacion: {
          ciudad: 'Santiago',
          direccion: 'Av. Providencia 1234',
          referenciaTerreno: 'Torre B, piso 4'
        },
        usuariosVinculados: ['usr-ab12cd', 'USR-AB12CD', 'INVALIDO']
      },
      ahora,
      (d) => d.toISOString()
    );

    assertIgual(cli1.rut, '76.000.000-0', 'RUT guardado formateado');
    assertIgual(cli1.usuariosVinculados.length, 1, 'Normaliza y deduplica usuarios USR');
    assertIgual(cli1.usuariosVinculados[0], 'USR-AB12CD', 'Código USR normalizado en mayúsculas');
    assertIgual(cli1.bitacora.length, 1, 'Registra entrada inicial en bitácora');

    const nota = construirEntradaBitacora(
      {
        autor: 'Adolfo',
        tipo: TIPOS_BITACORA_CRM[0],
        texto: 'Visita técnica en terreno realizada con éxito.'
      },
      new Date('2026-12-01T19:00:00Z')
    );
    cli1.bitacora.push(nota);
    assertIgual(cli1.bitacora.length, 2, 'Agrega nota cronológica a bitácora');

    const cli2 = construirDocumentoCliente(
      {
        codigo: 'CLI-0002',
        nombre: 'Logística Sur Ltda',
        rut: '12.345.678-5',
        tipoServicio: 'Proyecto / Garantía 30d',
        estado: ESTADOS_CLIENTE_CRM.EN_GARANTIA,
        contactoPrincipal: { nombre: 'Ana Pérez' },
        usuariosVinculados: ['USR-XY98ZW']
      },
      ahora,
      (d) => d.toISOString()
    );

    const usuarios = [
      { user_id: 'USR-AB12CD', nombre_apellido: 'Camila Rojas', area_trabajo: 'TI' },
      { user_id: 'USR-XY98ZW', nombre_apellido: 'Pedro Soto', area_trabajo: 'Bodega' },
      { user_id: 'USR-SINEMP', nombre_apellido: 'Luis Vega', area_trabajo: 'Finanzas' }
    ];

    const mapa = construirMapaUsuarioACliente([cli1, cli2]);
    assertIgual(mapa.get('USR-AB12CD')?.codigo, 'CLI-0001', 'Mapea USR-AB12CD a CLI-0001');
    assertIgual(mapa.get('USR-SINEMP'), undefined, 'Usuario sin empresa no está en el mapa');
    assertIgual(normalizarUsuariosVinculados(['USR-AB12CD', 'usr-ab12cd', 'bad']).length, 1, 'Normaliza lista USR');

    const metricas = calcularMetricasCrm([cli1, cli2], usuarios);
    assertIgual(metricas.totalClientes, 2, 'Total clientes 2');
    assertIgual(metricas.clientesActivos, 1, 'Clientes activos 1');
    assertIgual(metricas.conContratoMensual, 1, 'Con contrato mensual 1');
    assertIgual(metricas.enGarantia, 1, 'En garantía 1');
    assertIgual(metricas.solicitantesSinEmpresa, 1, '1 solicitante sin empresa vinculada');

    const csvCli = generarCsvClientes([cli1], {
      'CLI-0001': { equipos: 3, ticketsAbiertos: 1, ticketsTotales: 4 }
    });
    assert(csvCli.startsWith('\uFEFFCódigo;Razón Social / Cliente;RUT;'), 'CSV clientes incluye BOM y encabezados');
    assert(csvCli.includes('CLI-0001;Constructora Andina SpA;76.000.000-0'), 'CSV clientes incluye datos del cliente');
    assert(csvCli.includes(';3;1;4;'), 'CSV clientes incluye conteos de equipos y tickets');
  });

  // --- ERP Fase 3: Órdenes de Trabajo (OT) y Cotizaciones CLP ---
  prueba('ERP: cálculos financieros CLP (descuentos, Neto, IVA 19%, Total) y formateo', () => {
    assertIgual(formatearClp(1250000), '$1.250.000', 'Formatea CLP con separador de miles');
    assertIgual(
      calcularSubtotalLineaCotizacion({ descripcion: 'Router', cantidad: 2, precioUnitario: 50000, descuentoPct: 10 }),
      90000,
      'Aplica 10% descuento sobre 2 x 50.000 = 90.000'
    );

    const tot = calcularTotalesCotizacion([
      { descripcion: 'Servicio mantención', cantidad: 1, precioUnitario: 100000, descuentoPct: 0 },
      { descripcion: 'Cableado estructurado', cantidad: 2, precioUnitario: 25000, descuentoPct: 20 } // 40.000
    ]);
    assertIgual(tot.subtotalNeto, 140000, 'Subtotal neto = 140.000');
    assertIgual(tot.iva19, 26600, 'IVA 19% = 26.600');
    assertIgual(tot.totalBruto, 166600, 'Total bruto = 166.600');

    // Redondeo entero en CLP
    const totRedondeo = calcularTotalesCotizacion([
      { descripcion: 'Ítem con IVA decimal', cantidad: 1, precioUnitario: 1234, descuentoPct: 0 }
    ]);
    assertIgual(totRedondeo.iva19, 234, 'IVA 19% redondeado a entero CLP (234.46 -> 234)');
    assertIgual(totRedondeo.totalBruto, 1468, 'Total bruto entero CLP');
  });

  prueba('ERP: correlativos OT-0001 / COT-0001, constructores, métricas comerciales y CSV', () => {
    assertIgual(generarCodigoOt([]), 'OT-0001', 'Primera OT debe ser OT-0001');
    assertIgual(generarCodigoOt([{ codigo: 'OT-0001' }, { codigo: 'OT-0004' }]), 'OT-0005', 'Correlativo OT-0005');
    assert(esCodigoOtValido('OT-0001'), 'Código OT-0001 válido');
    assert(!esCodigoOtValido('OT-12'), 'Rechaza OT corto');

    assertIgual(generarCodigoCotizacion([]), 'COT-0001', 'Primera cotización debe ser COT-0001');
    assertIgual(generarCodigoCotizacion([{ codigo: 'COT-0002' }]), 'COT-0003', 'Correlativo COT-0003');
    assert(esCodigoCotizacionValido('COT-0001'), 'Código COT-0001 válido');
    assert(!esCodigoCotizacionValido('COT-99'), 'Rechaza COT corto');

    const ahora = new Date('2026-12-02T15:00:00Z');
    const ot1 = construirDocumentoOt(
      {
        codigo: 'OT-0001',
        clienteId: 'CLI-0001',
        clienteNombre: 'Servicios Andinos SpA',
        clienteRut: '76.000.000-0',
        ticketId: 'TCK-1',
        equipoCodigo: 'EQ-0001',
        tecnicoAsignado: 'Adolfo Rojas',
        tipoTrabajo: TIPOS_TRABAJO_OT[0],
        estado: ESTADOS_OT.COMPLETADA,
        fechaProgramada: '2026-12-02',
        horasTecnicas: 2.5,
        materialesUsados: [
          { descripcion: 'Conector RJ45', cantidad: 4, costoUnitario: 500 },
          { descripcion: 'Patchcord Cat6', cantidad: 1, costoUnitario: 3500 }
        ],
        diagnosticoYTrabajos: 'Reemplazo de conector dañado y certificación.'
      },
      ahora,
      (d) => d.toISOString()
    );
    assertIgual(calcularCostoMaterialesOt(ot1.materialesUsados), 5500, 'Costo materiales OT = 5.500');

    const ot2 = construirDocumentoOt(
      {
        codigo: 'OT-0002',
        clienteNombre: 'Cliente 2',
        tecnicoAsignado: 'Soporte',
        tipoTrabajo: TIPOS_TRABAJO_OT[1],
        estado: ESTADOS_OT.PENDIENTE,
        horasTecnicas: 1.5,
        diagnosticoYTrabajos: 'Instalación inicial.'
      },
      ahora,
      (d) => d.toISOString()
    );
    const kpisOt = calcularMetricasOt([ot1, ot2], ahora);
    assertIgual(kpisOt.pendientes, 1, '1 OT pendiente');
    assertIgual(kpisOt.completadasMes, 1, '1 OT completada del mes');
    assertIgual(kpisOt.horasTecnicasTotal, 4, 'Total horas técnicas = 4');

    const cot1 = construirDocumentoCotizacion(
      {
        codigo: 'COT-0001',
        clienteId: 'CLI-0001',
        clienteNombre: 'Servicios Andinos SpA',
        clienteRut: '76.000.000-0',
        estado: ESTADOS_COTIZACION.APROBADA,
        validezDias: 15,
        items: [{ descripcion: 'Soporte mensual', cantidad: 1, precioUnitario: 100000, descuentoPct: 0 }]
      },
      ahora,
      (d) => d.toISOString()
    );
    const cot2 = construirDocumentoCotizacion(
      {
        codigo: 'COT-0002',
        clienteNombre: 'Cliente 2',
        estado: ESTADOS_COTIZACION.RECHAZADA,
        items: [{ descripcion: 'Visita', cantidad: 1, precioUnitario: 50000, descuentoPct: 0 }]
      },
      ahora,
      (d) => d.toISOString()
    );
    const kpisCot = calcularMetricasCotizaciones([cot1, cot2], ahora);
    assertIgual(kpisCot.totalCotizadoMesClp, 119000, 'Total cotizado mes excluye rechazadas (119.000)');
    assertIgual(kpisCot.aprobadas, 1, '1 cotización aprobada');
    assertIgual(kpisCot.tasaCierrePct, 50, 'Tasa de cierre 1/2 = 50%');
    assertIgual(kpisCot.pendientesFacturar, 1, '1 pendiente de facturar');
    assertIgual(kpisCot.montoPendienteFacturarClp, 119000, 'Monto pendiente de facturar = 119.000');

    const csvCot = generarCsvCotizaciones([cot1]);
    assert(csvCot.startsWith('\uFEFFCódigo;Cliente;RUT;'), 'CSV cotizaciones incluye BOM');
    assert(csvCot.includes(';100000;19000;119000;'), 'CSV cotizaciones incluye Neto, IVA y Total');

    const csvOt = generarCsvOrdenesTrabajo([ot1]);
    assert(csvOt.startsWith('\uFEFFCódigo;Cliente;RUT;'), 'CSV OT incluye BOM');
    assert(csvOt.includes(';2.5;5500;'), 'CSV OT incluye horas y costo materiales');
  });

  // --- Fase 4: Equipo Técnico, Backup JSON y Alertas en Vivo ---
  prueba('Fase 4: gestión de técnicos y cálculo de carga por responsable', () => {
    assertIgual(generarCodigoTecnico([{ id: 'TEC-0001' }]), 'TEC-0002', 'Genera correlativo TEC-0002');
    assert(!validarDatosTecnico({ nombre: '', especialidad: '' }).valido, 'Rechaza técnico sin nombre ni especialidad');
    assert(validarDatosTecnico({ nombre: 'Javier Méndez', especialidad: 'Redes' }).valido, 'Acepta técnico válido');

    const tecnicos = [
      { id: 'TEC-0001', nombre: 'Adolfo Rojas', especialidad: 'Infraestructura', estado: ESTADOS_TECNICO.ACTIVO },
      { id: 'TEC-0002', nombre: 'Camila Soto', especialidad: 'Terreno', estado: ESTADOS_TECNICO.ACTIVO }
    ];
    const tickets = [
      { ticket_id: 'T1', estado: ESTADOS_TICKET.PENDIENTE, tecnicoAsignado: 'Adolfo Rojas' },
      { ticket_id: 'T2', estado: ESTADOS_TICKET.PENDIENTE, tecnicoAsignado: 'Adolfo Rojas' },
      { ticket_id: 'T3', estado: ESTADOS_TICKET.RESUELTO, tecnicoAsignado: 'Adolfo Rojas' },
      { ticket_id: 'T4', estado: ESTADOS_TICKET.PENDIENTE, tecnicoAsignado: 'Camila Soto' }
    ];
    const ots = [
      { codigo: 'OT-0001', tecnicoAsignado: 'Adolfo Rojas', horasTecnicas: 2.5 },
      { codigo: 'OT-0002', tecnicoAsignado: 'Adolfo Rojas', horasTecnicas: 1.5 },
      { codigo: 'OT-0003', tecnicoAsignado: 'Camila Soto', horasTecnicas: 3 }
    ];

    const carga = calcularCargaPorTecnico(tecnicos, tickets, ots);
    assertIgual(carga[0].nombre, 'Adolfo Rojas', 'Ordena primero al técnico con más tickets abiertos');
    assertIgual(carga[0].ticketsAbiertos, 2, 'Adolfo tiene 2 tickets abiertos');
    assertIgual(carga[0].horasTecnicas, 4, 'Adolfo acumula 4 horas técnicas');
    assertIgual(carga[1].ticketsAbiertos, 1, 'Camila tiene 1 ticket abierto');
    assertIgual(carga[1].horasTecnicas, 3, 'Camila acumula 3 horas técnicas');
  });

  prueba('Fase 4: exportación/validación de Backup JSON y motor de alertas en vivo', () => {
    const ahora = new Date('2026-12-02T15:00:00Z');
    const tsFake = (iso) => ({ toDate: () => new Date(iso) });
    const backup = construirBackupJson(
      {
        tickets: [{ ticket_id: 'T1', creado_en: tsFake('2026-12-01T10:00:00Z'), _meta: { fromCache: true } }],
        usuarios: [{ user_id: 'USR-ABC123' }],
        clientes: [{ codigo: 'CLI-0001' }],
        equipos: [{ codigo: 'EQ-0001' }],
        ordenesTrabajo: [{ codigo: 'OT-0001' }],
        cotizaciones: [{ codigo: 'COT-0001' }],
        empresa: { nombre: 'Daker SpA' },
        tecnicos: [{ id: 'TEC-0001', nombre: 'Adolfo', especialidad: 'TI', estado: 'Activo' }]
      },
      ahora
    );

    assertIgual(backup.schema, 'nexadesk-erp-backup', 'Esquema de backup correcto');
    assertIgual(backup.collections.tickets[0].creado_en, '2026-12-01T10:00:00.000Z', 'Convierte Timestamp a ISO');
    assert(!('_meta' in backup.collections.tickets[0]), 'Elimina metadatos internos _meta');

    const valOk = validarEstructuraBackupJson(JSON.stringify(backup));
    assert(valOk.valido, 'Valida JSON de backup correcto');
    assertIgual(valOk.resumen.tickets, 1, 'Resumen cuenta 1 ticket');
    assertIgual(valOk.resumen.cotizaciones, 1, 'Resumen cuenta 1 cotización');

    const valBad = validarEstructuraBackupJson('{"schema":"otro","collections":{}}');
    assert(!valBad.valido && valBad.errores.length >= 2, 'Rechaza backup inválido o incompleto');

    const alertas = calcularAlertasEnVivo(
      {
        tickets: [
          {
            ticket_id: 'T-VENC',
            estado: ESTADOS_TICKET.PENDIENTE,
            creado_en: '2026-11-30T10:00:00Z',
            vence_en: '2026-12-01T10:00:00Z',
            titulo: 'Caída enlace'
          },
          {
            ticket_id: 'T-SIN-TEC',
            estado: ESTADOS_TICKET.PENDIENTE,
            creado_en: '2026-12-02T14:00:00Z',
            vence_en: '2026-12-03T14:00:00Z',
            titulo: 'Mouse nuevo'
          }
        ],
        cotizaciones: [
          {
            codigo: 'COT-0009',
            estado: ESTADOS_COTIZACION.ENVIADA,
            validezDias: 15,
            creadoEn: '2026-11-19T15:00:00Z', // vence en 2 días desde 2026-12-02
            clienteNombre: 'Cliente Demo'
          }
        ]
      },
      ahora
    );
    assertIgual(alertas.vencidosCount, 1, 'Detecta 1 ticket vencido >24h');
    assertIgual(alertas.sinAsignarCount, 1, 'Detecta 1 ticket pendiente sin asignar');
    assertIgual(alertas.cotizacionesPorVencerCount, 1, 'Detecta 1 cotización próxima a vencer');
    assertIgual(alertas.total, 3, 'Total 3 alertas activas');
  });

  prueba('Fase 5: Arquitectura de Roles (Súper Admin y permisos granulares por vista)', () => {
    const superAdmin = crearSesionSuperAdmin();
    assert(tienePermiso(superAdmin, 'admin_config'), 'Súper Admin tiene acceso a config');
    assert(tienePermiso(superAdmin, 'admin_eliminar'), 'Súper Admin tiene acceso a eliminación');
    assert(puedeAccederVista(superAdmin, 'accesos'), 'Súper Admin accede a Usuarios y Permisos');
    assert(puedeAccederVista(superAdmin, 'configuracion'), 'Súper Admin accede a Configuración');

    const rolComercial = ROLES_DEFECTO.find((r) => r.id === 'ROL-COMERCIAL');
    const sesionComercial = { tipo: 'rol', id: rolComercial.id, nombre: rolComercial.nombre, permisos: rolComercial.permisos };
    assert(puedeAccederVista(sesionComercial, 'dashboard'), 'Todos acceden al Dashboard');
    assert(puedeAccederVista(sesionComercial, 'crm'), 'Comercial accede a CRM');
    assert(puedeAccederVista(sesionComercial, 'erp', 'cotizaciones'), 'Comercial accede a Cotizaciones');
    assert(!puedeAccederVista(sesionComercial, 'erp', 'inventario'), 'Comercial NO accede a Inventario');
    assert(!puedeAccederVista(sesionComercial, 'tickets'), 'Comercial NO accede a Tickets');
    assert(!puedeAccederVista(sesionComercial, 'configuracion'), 'Comercial NO accede a Configuración');
    assert(!tienePermiso(sesionComercial, 'admin_eliminar'), 'Comercial NO puede eliminar registros críticos');

    const custom = validarDatosRol({ nombre: 'Auditor Lectura', descripcion: 'Solo consulta' });
    assert(custom.valido, 'Valida nombre de perfil');
    const badRol = validarDatosRol({ nombre: '   ' });
    assert(!badRol.valido, 'Rechaza perfil sin nombre');
    assertIgual(generarCodigoRol([{ id: 'ROL-002' }]), 'ROL-003', 'Genera código incremental ROL-003');
    assert(obtenerResumenModulosRol({ permisos: crearMapaPermisos(false, { crm_ver: true }) }).includes('CRM'), 'Resume módulos habilitados');
    assertIgual(EQUIPO_TECNICO_DEFECTO.length, 0, 'Equipo técnico inicia vacío sin datos de prueba');
  });

  prueba('Fase 5: Encuesta CSAT, métricas y reapertura de tickets resueltos (tope 48 h)', () => {
    const ahora = new Date('2026-12-02T15:00:00Z');
    const ticketReciente = {
      ticket_id: 'TCK-1',
      estado: ESTADOS_TICKET.RESUELTO,
      resuelto_en: '2026-12-01T18:00:00Z'
    };
    const ticketAntiguo = {
      ticket_id: 'TCK-2',
      estado: ESTADOS_TICKET.RESUELTO,
      resuelto_en: '2026-11-29T10:00:00Z'
    };
    const ticketPendiente = {
      ticket_id: 'TCK-3',
      estado: ESTADOS_TICKET.PENDIENTE
    };

    assert(puedeReabrirTicketUsuario(ticketReciente, ahora), 'Permite reabrir ticket resuelto dentro de 48 h');
    assert(!puedeReabrirTicketUsuario(ticketAntiguo, ahora), 'Bloquea reapertura pasado 48 h desde cierre');
    assert(!puedeReabrirTicketUsuario(ticketPendiente, ahora), 'No permite reabrir tickets aún abiertos');

    const badCsat = validarCalificacionCsat({ puntuacion: 6, comentario: 'Excelente' });
    assert(!badCsat.valido, 'Rechaza calificación fuera de rango 1-5');
    const okCsat = validarCalificacionCsat({ puntuacion: 5, comentario: 'Muy rápida solución' });
    assert(okCsat.valido && okCsat.datosLimpios.puntuacion === 5, 'Valida CSAT 5 estrellas');

    const resumen = calcularMetricasCsat([
      { ticket_id: 'T1', csatPuntuacion: 5 },
      { ticket_id: 'T2', csatPuntuacion: 4 },
      { ticket_id: 'T3', csatPuntuacion: 2 },
      { ticket_id: 'T4' }
    ]);
    assertIgual(resumen.totalCalificados, 3, 'Cuenta 3 tickets calificados');
    assertIgual(resumen.promedioEstrellas, 3.7, 'Calcula promedio 3.7 estrellas');
    assertIgual(resumen.porcentajeSatisfechos, 67, 'Calcula 67% positivo (>= 4 estrellas)');
  });

  const aprobadas = casos.filter((c) => c.ok).length;
  const fallidas = casos.length - aprobadas;

  return {
    status: fallidas === 0 ? 'PASS' : 'FAIL',
    total: casos.length,
    aprobadas,
    fallidas,
    casos
  };
}
