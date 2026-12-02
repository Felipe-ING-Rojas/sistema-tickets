/**
 * Reglas puras para Fase 4:
 * - Gestión de Equipo Técnico / Operadores (`configuracion/equipo`)
 * - Cálculo de carga de tickets abiertos y horas técnicas por responsable
 * - Exportación y validación de respaldo completo JSON (Backup)
 * - Motor de alertas en vivo (tickets vencidos, sin asignar y cotizaciones por vencer)
 */

import {
  ESTADOS_TICKET,
  estaVencido24h,
  normalizarFechaOpcional
} from '../modules/tickets/ticketRules.js';
import { ESTADOS_COTIZACION } from '../modules/erp/erpRules.js';

export const ESTADOS_TECNICO = Object.freeze({
  ACTIVO: 'Activo',
  INACTIVO: 'Inactivo'
});

export const ESTADOS_TECNICO_VALIDOS = Object.freeze(Object.values(ESTADOS_TECNICO));

export const EQUIPO_TECNICO_DEFECTO = Object.freeze([
  {
    id: 'TEC-0001',
    nombre: 'Adolfo Rojas',
    especialidad: 'Soporte TI & Infraestructura',
    estado: ESTADOS_TECNICO.ACTIVO
  }
]);

export function generarCodigoTecnico(tecnicos = []) {
  let maxNum = 0;
  for (const t of tecnicos) {
    const match = /^TEC-([0-9]+)$/i.exec(String(t?.id || '').trim());
    if (match) {
      const n = Number(match[1]);
      if (Number.isFinite(n) && n > maxNum) maxNum = n;
    }
  }
  return `TEC-${String(maxNum + 1).padStart(4, '0')}`;
}

export function validarDatosTecnico({ nombre, especialidad, estado = ESTADOS_TECNICO.ACTIVO }) {
  const errores = [];
  const nombreLimpio = String(nombre || '').trim();
  const espLimpia = String(especialidad || '').trim();
  const estadoLimpio = ESTADOS_TECNICO_VALIDOS.includes(estado) ? estado : ESTADOS_TECNICO.ACTIVO;

  if (!nombreLimpio) {
    errores.push('El nombre del técnico u operador es obligatorio.');
  }
  if (!espLimpia) {
    errores.push('El cargo o especialidad es obligatorio.');
  }

  return {
    valido: errores.length === 0,
    errores,
    datosLimpios: {
      nombre: nombreLimpio,
      especialidad: espLimpia,
      estado: estadoLimpio
    }
  };
}

export function normalizarListaTecnicos(lista = []) {
  if (!Array.isArray(lista)) return [];
  const salida = [];
  const vistos = new Set();
  for (const item of lista) {
    const nombre = String(item?.nombre || '').trim();
    if (!nombre) continue;
    const clave = nombre.toLowerCase();
    if (vistos.has(clave)) continue;
    vistos.add(clave);
    salida.push({
      id: String(item?.id || generarCodigoTecnico(salida)).trim().toUpperCase(),
      nombre,
      especialidad: String(item?.especialidad || 'Soporte Técnico').trim(),
      estado: ESTADOS_TECNICO_VALIDOS.includes(item?.estado) ? item.estado : ESTADOS_TECNICO.ACTIVO
    });
  }
  return salida;
}

/**
 * Calcula la carga operativa por técnico: tickets pendientes asignados y horas técnicas de OT.
 */
export function calcularCargaPorTecnico(tecnicos = [], tickets = [], ordenesTrabajo = []) {
  const mapa = new Map();

  for (const tec of normalizarListaTecnicos(tecnicos)) {
    mapa.set(tec.nombre.toLowerCase(), {
      id: tec.id,
      nombre: tec.nombre,
      especialidad: tec.especialidad,
      estado: tec.estado,
      ticketsAbiertos: 0,
      ordenesCount: 0,
      horasTecnicas: 0
    });
  }

  const obtenerOAgregar = (nombreRaw) => {
    const nombre = String(nombreRaw || '').trim();
    if (!nombre) return null;
    const clave = nombre.toLowerCase();
    if (!mapa.has(clave)) {
      mapa.set(clave, {
        id: 'EXT',
        nombre,
        especialidad: 'Operador registrado',
        estado: 'Activo',
        ticketsAbiertos: 0,
        ordenesCount: 0,
        horasTecnicas: 0
      });
    }
    return mapa.get(clave);
  };

  for (const t of tickets) {
    if (t?.estado !== ESTADOS_TICKET.PENDIENTE) continue;
    const entry = obtenerOAgregar(t?.tecnicoAsignado);
    if (entry) {
      entry.ticketsAbiertos += 1;
    }
  }

  for (const ot of ordenesTrabajo) {
    const entry = obtenerOAgregar(ot?.tecnicoAsignado);
    if (entry) {
      entry.ordenesCount += 1;
      const horas = Math.max(0, Number(ot?.horasTecnicas ?? ot?.horasTécnicas) || 0);
      entry.horasTecnicas = Math.round((entry.horasTecnicas + horas) * 100) / 100;
    }
  }

  return Array.from(mapa.values()).sort((a, b) => {
    if (b.ticketsAbiertos !== a.ticketsAbiertos) return b.ticketsAbiertos - a.ticketsAbiertos;
    if (b.horasTecnicas !== a.horasTecnicas) return b.horasTecnicas - a.horasTecnicas;
    return a.nombre.localeCompare(b.nombre, 'es');
  });
}

function sanitizarValorJson(valor) {
  if (valor === null || valor === undefined) return valor;
  if (valor instanceof Date) return valor.toISOString();
  if (typeof valor === 'object' && typeof valor.toDate === 'function') {
    return valor.toDate().toISOString();
  }
  if (Array.isArray(valor)) {
    return valor.map((item) => sanitizarValorJson(item));
  }
  if (typeof valor === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(valor)) {
      if (k === '_meta') continue;
      out[k] = sanitizarValorJson(v);
    }
    return out;
  }
  return valor;
}

/**
 * Construye el payload JSON completo de respaldo del ERP/CRM/Mesa de Ayuda.
 */
export function construirBackupJson(estado = {}, ahora = new Date()) {
  const fecha = ahora instanceof Date ? ahora : new Date(ahora);
  return {
    schema: 'nexadesk-erp-backup',
    version: 1,
    exportedAt: fecha.toISOString(),
    collections: {
      tickets: sanitizarValorJson(Array.isArray(estado.tickets) ? estado.tickets : []),
      usuarios: sanitizarValorJson(Array.isArray(estado.usuarios) ? estado.usuarios : []),
      clientes: sanitizarValorJson(Array.isArray(estado.clientes) ? estado.clientes : []),
      equipos: sanitizarValorJson(Array.isArray(estado.equipos) ? estado.equipos : []),
      ordenes_trabajo: sanitizarValorJson(Array.isArray(estado.ordenesTrabajo) ? estado.ordenesTrabajo : []),
      cotizaciones: sanitizarValorJson(Array.isArray(estado.cotizaciones) ? estado.cotizaciones : []),
      configuracion: {
        empresa: sanitizarValorJson(estado.empresa || null),
        equipo: sanitizarValorJson(Array.isArray(estado.tecnicos) ? estado.tecnicos : [])
      }
    }
  };
}

/**
 * Valida la estructura de un archivo de respaldo JSON antes de restaurar datos.
 */
export function validarEstructuraBackupJson(entrada) {
  const errores = [];
  let parsed = entrada;

  if (typeof entrada === 'string') {
    try {
      parsed = JSON.parse(entrada);
    } catch {
      return {
        valido: false,
        errores: ['El archivo seleccionado no contiene un JSON válido.'],
        backup: null,
        resumen: null
      };
    }
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      valido: false,
      errores: ['El respaldo debe ser un objeto JSON estructurado.'],
      backup: null,
      resumen: null
    };
  }

  if (parsed.schema && parsed.schema !== 'nexadesk-erp-backup') {
    errores.push('El esquema del archivo no corresponde a un respaldo de NexaDesk.');
  }

  const cols = parsed.collections;
  if (!cols || typeof cols !== 'object' || Array.isArray(cols)) {
    errores.push('Falta el bloque "collections" en el archivo de respaldo.');
  } else {
    const listasRequeridas = ['tickets', 'usuarios', 'clientes', 'equipos', 'ordenes_trabajo', 'cotizaciones'];
    for (const clave of listasRequeridas) {
      if (!Array.isArray(cols[clave])) {
        errores.push(`La colección "${clave}" debe ser un arreglo.`);
      }
    }
    if (cols.configuracion !== undefined && (typeof cols.configuracion !== 'object' || Array.isArray(cols.configuracion))) {
      errores.push('El bloque "configuracion" debe ser un objeto.');
    }
  }

  const resumen = errores.length === 0
    ? {
        tickets: cols.tickets.length,
        usuarios: cols.usuarios.length,
        clientes: cols.clientes.length,
        equipos: cols.equipos.length,
        ordenes_trabajo: cols.ordenes_trabajo.length,
        cotizaciones: cols.cotizaciones.length
      }
    : null;

  return {
    valido: errores.length === 0,
    errores,
    backup: errores.length === 0 ? parsed : null,
    resumen
  };
}

/**
 * Calcula alertas operativas y comerciales en vivo para la campana del topbar.
 */
export function calcularAlertasEnVivo({ tickets = [], cotizaciones = [] } = {}, ahora = new Date()) {
  const alertas = [];
  let vencidosCount = 0;
  let sinAsignarCount = 0;
  let cotizacionesPorVencerCount = 0;

  for (const t of tickets) {
    if (t?.estado !== ESTADOS_TICKET.PENDIENTE) continue;

    if (estaVencido24h(t, ahora)) {
      vencidosCount += 1;
      alertas.push({
        id: `vencido-${t.ticket_id}`,
        tipo: 'ticket_vencido',
        severidad: 'danger',
        modulo: 'tickets',
        refId: t.ticket_id,
        titulo: `${t.ticket_id} · SLA vencido (>24h)`,
        detalle: `${t.titulo || 'Sin título'} (${t.nombre_apellido || t.user_id})`
      });
    } else if (!String(t?.tecnicoAsignado || '').trim()) {
      sinAsignarCount += 1;
      alertas.push({
        id: `sin-asignar-${t.ticket_id}`,
        tipo: 'ticket_sin_asignar',
        severidad: 'warning',
        modulo: 'tickets',
        refId: t.ticket_id,
        titulo: `${t.ticket_id} · Sin técnico asignado`,
        detalle: `${t.titulo || 'Sin título'} (${t.nombre_apellido || t.user_id})`
      });
    }
  }

  const estadosCotActivos = new Set([ESTADOS_COTIZACION.BORRADOR, ESTADOS_COTIZACION.ENVIADA]);
  for (const cot of cotizaciones) {
    if (!estadosCotActivos.has(cot?.estado)) continue;
    const creada = normalizarFechaOpcional(cot?.creadoEn);
    if (!creada) continue;
    const validezDias = Math.max(1, Number(cot?.validezDias) || 15);
    const venceMs = creada.getTime() + validezDias * 86400000;
    const diasRestantes = (venceMs - ahora.getTime()) / 86400000;

    if (diasRestantes <= 3) {
      cotizacionesPorVencerCount += 1;
      const estaVencida = diasRestantes < 0;
      alertas.push({
        id: `cot-${cot.codigo}`,
        tipo: 'cotizacion_por_vencer',
        severidad: estaVencida ? 'danger' : 'warning',
        modulo: 'cotizaciones',
        refId: cot.id || cot.codigo,
        titulo: `${cot.codigo} · ${estaVencida ? 'Vigencia vencida' : `Vence en ${Math.max(0, Math.ceil(diasRestantes))} día(s)`}`,
        detalle: `${cot.clienteNombre || 'Cliente'} · ${cot.estado}`
      });
    }
  }

  alertas.sort((a, b) => {
    if (a.severidad !== b.severidad) return a.severidad === 'danger' ? -1 : 1;
    return 0;
  });

  return {
    total: alertas.length,
    vencidosCount,
    sinAsignarCount,
    cotizacionesPorVencerCount,
    alertas
  };
}
