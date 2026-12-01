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
