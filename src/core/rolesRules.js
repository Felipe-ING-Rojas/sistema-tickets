/**
 * Reglas puras de Arquitectura de Roles y Permisos Granulares:
 * - Súper Administrador: acceso total irrestricto.
 * - Perfiles configurables (`configuracion/roles`) con matriz booleana de 10 permisos.
 */

export const PERMISOS_SISTEMA = Object.freeze([
  { key: 'tickets_ver', label: 'Tickets · Ver bandeja y detalles', grupo: 'Mesa de Ayuda' },
  { key: 'tickets_gestionar', label: 'Tickets · Gestionar estados, SLA y asignar', grupo: 'Mesa de Ayuda' },
  { key: 'crm_ver', label: 'CRM · Ver clientes, Ficha 360° y solicitantes', grupo: 'CRM' },
  { key: 'crm_editar', label: 'CRM · Crear/editar clientes y bitácora', grupo: 'CRM' },
  { key: 'erp_inventario', label: 'ERP · Inventario de equipos y mantenciones', grupo: 'ERP' },
  { key: 'erp_ot', label: 'ERP · Órdenes de Trabajo (OT)', grupo: 'ERP' },
  { key: 'erp_cotizaciones', label: 'ERP · Cotizaciones comerciales y PDF', grupo: 'ERP' },
  { key: 'admin_usuarios', label: 'Admin · Gestionar técnicos, USR y roles', grupo: 'Administración' },
  { key: 'admin_eliminar', label: 'Admin · Eliminar registros críticos', grupo: 'Administración' },
  { key: 'admin_config', label: 'Admin · Configuración, empresa y backup JSON', grupo: 'Administración' }
]);

export const CLAVES_PERMISOS = Object.freeze(PERMISOS_SISTEMA.map((p) => p.key));

export function crearMapaPermisos(valorInicial = false, overrides = {}) {
  const mapa = {};
  for (const clave of CLAVES_PERMISOS) {
    mapa[clave] = typeof overrides[clave] === 'boolean' ? overrides[clave] : Boolean(valorInicial);
  }
  return mapa;
}

export const ROLES_DEFECTO = Object.freeze([
  {
    id: 'ROL-TECNICO',
    nombre: 'Técnico Soporte',
    descripcion: 'Atiende tickets, asigna equipos y ejecuta Órdenes de Trabajo.',
    activo: true,
    password_hash: '',
    password_salt: '',
    permisos: crearMapaPermisos(false, {
      tickets_ver: true,
      tickets_gestionar: true,
      crm_ver: true,
      erp_inventario: true,
      erp_ot: true
    })
  },
  {
    id: 'ROL-TERRENO',
    nombre: 'Operaciones Terreno',
    descripcion: 'Consulta tickets e inventario y ejecuta Órdenes de Trabajo en terreno.',
    activo: true,
    password_hash: '',
    password_salt: '',
    permisos: crearMapaPermisos(false, {
      tickets_ver: true,
      crm_ver: true,
      erp_inventario: true,
      erp_ot: true
    })
  },
  {
    id: 'ROL-COMERCIAL',
    nombre: 'Comercial CRM',
    descripcion: 'Gestiona clientes CRM, Ficha 360° y emite cotizaciones comerciales.',
    activo: true,
    password_hash: '',
    password_salt: '',
    permisos: crearMapaPermisos(false, {
      crm_ver: true,
      crm_editar: true,
      erp_cotizaciones: true
    })
  },
  {
    id: 'ROL-SUPERVISOR',
    nombre: 'Supervisor',
    descripcion: 'Supervisión operativa y comercial completa sin eliminación ni backup.',
    activo: true,
    password_hash: '',
    password_salt: '',
    permisos: crearMapaPermisos(true, {
      admin_eliminar: false,
      admin_config: false
    })
  }
]);

export function crearSesionSuperAdmin() {
  return {
    tipo: 'superadmin',
    id: 'superadmin',
    nombre: 'Súper Administrador',
    permisos: crearMapaPermisos(true)
  };
}

export function generarCodigoRol(roles = []) {
  let maxNum = 0;
  for (const r of roles) {
    const match = /^ROL-([0-9]+)$/i.exec(String(r?.id || '').trim());
    if (match) {
      const n = Number(match[1]);
      if (Number.isFinite(n) && n > maxNum) maxNum = n;
    }
  }
  return `ROL-${String(maxNum + 1).padStart(3, '0')}`;
}

export function normalizarListaRoles(lista = []) {
  if (!Array.isArray(lista)) return [];
  const salida = [];
  const idsVistos = new Set();
  for (const item of lista) {
    const nombre = String(item?.nombre || '').trim();
    const id = String(item?.id || generarCodigoRol(salida)).trim().toUpperCase();
    if (!nombre || !id || idsVistos.has(id)) continue;
    idsVistos.add(id);
    salida.push({
      id,
      nombre,
      descripcion: String(item?.descripcion || '').trim(),
      activo: item?.activo !== false,
      password_hash: String(item?.password_hash || ''),
      password_salt: String(item?.password_salt || ''),
      permisos: crearMapaPermisos(false, item?.permisos || {})
    });
  }
  return salida;
}

export function validarDatosRol({ nombre, descripcion = '' }) {
  const errores = [];
  const nombreLimpio = String(nombre || '').trim();
  if (!nombreLimpio) {
    errores.push('El nombre del perfil/rol es obligatorio.');
  }
  return {
    valido: errores.length === 0,
    errores,
    datosLimpios: {
      nombre: nombreLimpio,
      descripcion: String(descripcion || '').trim()
    }
  };
}

export function tienePermiso(sesion, permiso) {
  if (!sesion) return false;
  if (sesion.tipo === 'superadmin') return true;
  return Boolean(sesion.permisos?.[permiso]);
}

export function obtenerResumenModulosRol(rol) {
  const permisos = rol?.permisos || {};
  const modulos = [];
  if (permisos.tickets_ver || permisos.tickets_gestionar) modulos.push('Tickets');
  if (permisos.crm_ver || permisos.crm_editar) modulos.push('CRM');
  if (permisos.erp_inventario) modulos.push('Inventario');
  if (permisos.erp_ot) modulos.push('OT');
  if (permisos.erp_cotizaciones) modulos.push('Cotizaciones');
  if (permisos.admin_usuarios) modulos.push('Usuarios/Roles');
  if (permisos.admin_config) modulos.push('Configuración');
  return modulos;
}

export function puedeAccederVista(sesion, vista, subtab = '') {
  if (!sesion) return false;
  if (sesion.tipo === 'superadmin') return true;
  if (vista === 'dashboard') return true;
  if (vista === 'tickets') return tienePermiso(sesion, 'tickets_ver') || tienePermiso(sesion, 'tickets_gestionar');
  if (vista === 'crm') return tienePermiso(sesion, 'crm_ver') || tienePermiso(sesion, 'crm_editar');
  if (vista === 'erp') {
    if (subtab === 'inventario') return tienePermiso(sesion, 'erp_inventario');
    if (subtab === 'ot') return tienePermiso(sesion, 'erp_ot');
    if (subtab === 'cotizaciones') return tienePermiso(sesion, 'erp_cotizaciones');
    return tienePermiso(sesion, 'erp_inventario') || tienePermiso(sesion, 'erp_ot') || tienePermiso(sesion, 'erp_cotizaciones');
  }
  if (vista === 'accesos' || vista === 'admin-accesos') return tienePermiso(sesion, 'admin_usuarios');
  if (vista === 'configuracion') return tienePermiso(sesion, 'admin_config');
  return false;
}
