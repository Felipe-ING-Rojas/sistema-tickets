/**
 * Controlador del Workspace Interno SaaS (`soporte.html`):
 * - Autenticación con hash SHA-256 (Web Crypto API) y compatibilidad inicial `SOPORTE-2026`.
 * - App Shell: Sidebar colapsable (Dashboard, Tickets, Clientes CRM, Operaciones ERP, Configuración)
 *   + Topbar con buscador rápido global (Ctrl+K), estado Cloud Firestore / Modo Local y Exportación CSV.
 * - Módulo de Tickets con Vista Dual (Tabla / Tablero Kanban con drag & drop + selector rápido),
 *   Drawer lateral de detalle con línea de tiempo y Plantillas de Respuesta Rápida.
 */

import { obtenerContextoDatos } from '../core/firebaseClient.js';
import {
  PERMISOS_SISTEMA,
  ROLES_DEFECTO,
  crearMapaPermisos,
  crearSesionSuperAdmin,
  generarCodigoRol,
  obtenerResumenModulosRol,
  puedeAccederVista,
  tienePermiso,
  validarDatosRol
} from '../core/rolesRules.js';
import {
  autenticarPerfilWorkspace,
  crearCredencialRol,
  escucharRoles,
  guardarRoles,
  obtenerRolesDisponibles
} from '../core/rolesService.js';
import {
  EQUIPO_TECNICO_DEFECTO,
  ESTADOS_TECNICO,
  calcularAlertasEnVivo,
  calcularCargaPorTecnico,
  construirBackupJson,
  generarCodigoTecnico,
  validarDatosTecnico
} from '../core/opsAdminRules.js';
import {
  escucharConfigEquipoTecnico,
  guardarConfigEquipoTecnico,
  restaurarBackupCompleto
} from '../core/opsAdminService.js';
import {
  actualizarPasswordUsuarioPorAdmin,
  cambiarEstadoUsuarioPorAdmin,
  eliminarUsuarioPorAdmin,
  escucharTodosLosUsuarios,
  guardarPasswordAdmin,
  obtenerEstadoPasswordAdmin
} from '../core/userService.js';
import { construirMapaUsuarioACliente } from '../modules/crm/crmRules.js';
import { escucharTodosLosClientes, vincularUsuarioACliente } from '../modules/crm/crmService.js';
import { crearControladorCrm } from '../modules/crm/crmUi.js';
import { crearControladorErpComercial } from '../modules/erp/erpComercialUi.js';
import { EMPRESA_EMISORA_DEFECTO } from '../modules/erp/erpRules.js';
import {
  escucharConfigEmpresa,
  escucharTodasLasCotizaciones,
  escucharTodasLasOrdenesTrabajo,
  guardarConfigEmpresa
} from '../modules/erp/erpService.js';
import { escucharTodosLosEquipos } from '../modules/inventory/inventoryService.js';
import { crearControladorInventario } from '../modules/inventory/inventoryUi.js';
import { renderizarGraficoAreas, renderizarGraficoEstadoSvg } from '../modules/tickets/ticketCharts.js';
import {
  ESTADOS_TICKET,
  ETAPAS_KANBAN,
  ZONA_HORARIA_OBJETIVO,
  calcularExtensionPlazo,
  calcularMetricasCsat,
  calcularMetricasMensuales,
  clasificarTicketsSoporte,
  esTicketDeHoy,
  esTicketPendienteDiaAnterior,
  evaluarEstadoPlazoTicket,
  formatearDuracion,
  generarCsvTickets,
  normalizarFechaOpcional,
  obtenerClaveDiaSantiago,
  obtenerEtapaOperativaTicket,
  obtenerEtiquetaEstadoTicket
} from '../modules/tickets/ticketRules.js';
import {
  agregarComentarioTicket,
  asignarTecnicoATicket,
  cambiarEstadoTicketSoporte,
  cambiarEtapaKanbanTicket,
  escucharTodosLosTickets,
  extenderPlazoTicketSoporte,
  guardarPlantillasRespuesta,
  obtenerLineaTiempoTicket,
  obtenerPlantillasRespuesta,
  restablecerPlantillasPorDefecto,
  vincularEquipoATicket
} from '../modules/tickets/ticketService.js';

const CLAVE_SESION_SOPORTE = 'sistema_tickets_soporte_auth_v1';
const CLAVE_SIDEBAR_COLAPSADA = 'sistema_tickets_sidebar_colapsada_v1';

const PESO_PRIORIDAD = Object.freeze({
  urgente: 4,
  alta: 3,
  normal: 2,
  baja: 1
});

const ETIQUETAS_PRIORIDAD = Object.freeze({
  baja: 'Baja',
  normal: 'Media',
  alta: 'Alta',
  urgente: 'Urgente'
});

const META_VISTAS = Object.freeze({
  dashboard: {
    titulo: 'Dashboard',
    subtitulo: 'Resumen operativo mensual y cumplimiento SLA (America/Santiago)'
  },
  tickets: {
    titulo: 'Tickets · Mesa de Ayuda',
    subtitulo: 'Gestión operativa en Tabla o Tablero Kanban con alertas 24 h / 48 h'
  },
  crm: {
    titulo: 'Clientes (CRM)',
    subtitulo: 'Cartera de clientes, Ficha 360°, contactos USR y bitácora comercial'
  },
  erp: {
    titulo: 'Operaciones y Comercial (ERP)',
    subtitulo: 'Inventario de activos, Órdenes de Trabajo (OT) y Cotizaciones PDF en CLP'
  },
  accesos: {
    titulo: 'Usuarios, Técnicos y Permisos',
    subtitulo: 'Roles granulares por módulo, equipo técnico y solicitantes del portal'
  },
  configuracion: {
    titulo: 'Configuración del Sistema',
    subtitulo: 'Seguridad SHA-256, plantillas, empresa emisora y respaldo completo JSON'
  }
});

const COLUMNAS_KANBAN = Object.freeze([
  { id: ETAPAS_KANBAN.ABIERTO, titulo: 'Abierto' },
  { id: ETAPAS_KANBAN.EN_PROCESO, titulo: 'En Proceso' },
  { id: ETAPAS_KANBAN.ESPERANDO_CLIENTE, titulo: 'Esperando Cliente' },
  { id: ETAPAS_KANBAN.RESUELTO, titulo: 'Resuelto' }
]);

const FORMATEADOR_FECHA_CL = new Intl.DateTimeFormat('es-CL', {
  timeZone: ZONA_HORARIA_OBJETIVO,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23'
});

const estadoPanel = {
  autenticado: false,
  sesion: null,
  simulacionRol: null,
  vistaActual: 'dashboard',
  vistaTickets: 'tabla', // 'tabla' | 'kanban'
  alcanceTickets: 'todos', // 'todos' | 'hoy' | 'anteriores' | 'vencidos'
  filtroEtapa: 'todas',
  filtroPrioridad: 'todas',
  filtroArea: 'todas',
  busquedaGlobal: '',
  tickets: [],
  usuarios: [],
  equipos: [],
  clientes: [],
  ordenesTrabajo: [],
  cotizaciones: [],
  empresa: { ...EMPRESA_EMISORA_DEFECTO },
  tecnicos: EQUIPO_TECNICO_DEFECTO.map((t) => ({ ...t })),
  roles: ROLES_DEFECTO.map((r) => ({ ...r, permisos: { ...r.permisos } })),
  plantillas: [],
  ticketDetalleId: null,
  modoDatos: 'local',
  metadata: { fromCache: false, hasPendingWrites: false },
  desuscribirListener: null,
  desuscribirUsuarios: null,
  desuscribirEquipos: null,
  desuscribirClientes: null,
  desuscribirOt: null,
  desuscribirCotizaciones: null,
  desuscribirEmpresa: null,
  desuscribirEquipoTecnico: null,
  desuscribirRoles: null,
  intervaloReloj: null,
  modalEstado: { ticket: null, nuevoEstado: null },
  modalExtension: { ticket: null, alTopeSeleccionado: false },
  modalClaveUsuario: { usuario: null },
  modalRolEditando: null
};

function getSesionEfectiva() {
  return estadoPanel.simulacionRol || estadoPanel.sesion || crearSesionSuperAdmin();
}

const dom = {};

const controladorErpComercial = crearControladorErpComercial({
  getState: () => estadoPanel,
  escaparHtml,
  formatearFechaSantiago,
  mostrarFeedback,
  onCambiarAVistaErp: () => cambiarVista('erp')
});

const controladorCrm = crearControladorCrm({
  getState: () => estadoPanel,
  escaparHtml,
  formatearFechaSantiago,
  mostrarFeedback,
  construirBadgeSla,
  onCambiarAVistaCrm: () => cambiarVista('crm'),
  onAbrirTicket: (ticketId) => {
    cambiarVista('tickets');
    abrirDrawerDetalle(ticketId);
  },
  onAbrirEquipo: (equipoId) => {
    controladorErpComercial.cambiarSubtab('inventario');
    controladorErp.abrirDrawerEquipo(equipoId);
  },
  onAbrirModalClaveUsuario: (usuario) => {
    abrirModalClaveUsuario(usuario);
  },
  onToggleEstadoUsuario: async (usuario, feedbackEl) => {
    const sesion = getSesionEfectiva();
    if (!tienePermiso(sesion, 'admin_usuarios')) {
      mostrarFeedback(feedbackEl, 'error', 'Tu perfil no tiene permiso para modificar usuarios.');
      return;
    }
    const proximoDeshabilitado = !usuario.deshabilitado;
    const accionTxt = proximoDeshabilitado ? 'deshabilitar' : 'habilitar';
    try {
      await cambiarEstadoUsuarioPorAdmin({
        user_id: usuario.user_id,
        deshabilitado: proximoDeshabilitado
      });
      mostrarFeedback(
        feedbackEl,
        'success',
        `Solicitante ${usuario.user_id} (${usuario.nombre_apellido}) ${proximoDeshabilitado ? 'deshabilitado' : 'habilitado'} correctamente.`
      );
    } catch (err) {
      mostrarFeedback(feedbackEl, 'error', err.message || `No se pudo ${accionTxt} el solicitante.`);
    }
  },
  onEliminarUsuario: async (usuario, feedbackEl) => {
    const sesion = getSesionEfectiva();
    if (!tienePermiso(sesion, 'admin_usuarios') || !tienePermiso(sesion, 'admin_eliminar')) {
      mostrarFeedback(feedbackEl, 'error', 'Tu perfil no tiene permiso para eliminar solicitantes.');
      return;
    }
    const confirmado = window.confirm(
      `¿Eliminar definitivamente al solicitante ${usuario.user_id} (${usuario.nombre_apellido})? Esta acción quitará su ficha de usuario en el portal (los tickets previos conservan su código histórico).`
    );
    if (!confirmado) return;
    try {
      await eliminarUsuarioPorAdmin(usuario.user_id);
      mostrarFeedback(feedbackEl, 'success', `Solicitante ${usuario.user_id} eliminado definitivamente.`);
    } catch (err) {
      mostrarFeedback(feedbackEl, 'error', err.message || 'No se pudo eliminar el solicitante.');
    }
  },
  getPermisos: () => getSesionEfectiva()?.permisos || crearMapaPermisos(true),
  onNuevaOtCliente: (cliente) => {
    controladorErpComercial.abrirNuevaOtPrellenada({
      clienteId: cliente.id || cliente.codigo,
      clienteNombre: cliente.nombre,
      clienteRut: cliente.rut
    });
  },
  onNuevaCotizacionCliente: (cliente) => {
    controladorErpComercial.abrirNuevaCotizacionPrellenada({
      clienteId: cliente.id || cliente.codigo,
      clienteNombre: cliente.nombre,
      clienteRut: cliente.rut,
      contactoNombre: cliente.contactoPrincipal?.nombre || '',
      contactoEmail: cliente.contactoPrincipal?.email || ''
    });
  },
  onEditarOt: (ot) => {
    cambiarVista('erp');
    controladorErpComercial.cambiarSubtab('ot');
    controladorErpComercial.abrirModalOt(ot);
  },
  onEditarCotizacion: (cot) => {
    cambiarVista('erp');
    controladorErpComercial.cambiarSubtab('cotizaciones');
    controladorErpComercial.abrirModalCotizacion(cot);
  },
  onPdfOt: (ot) => controladorErpComercial.abrirPdfOt(ot),
  onPdfCotizacion: (cot) => controladorErpComercial.abrirPdfCotizacion(cot)
});

const controladorErp = crearControladorInventario({
  getState: () => estadoPanel,
  escaparHtml,
  formatearFechaSantiago,
  mostrarFeedback,
  onCambiarAVistaErp: () => cambiarVista('erp'),
  onAbrirCliente: (clienteId) => {
    controladorCrm.abrirDrawerCrm(clienteId);
  },
  onAbrirTicket: (ticketId) => {
    cambiarVista('tickets');
    abrirDrawerDetalle(ticketId);
  }
});

function capturarElementos() {
  dom.pantallaAcceso = document.getElementById('pantalla-acceso-soporte');
  dom.panelSoporte = document.getElementById('panel-soporte');
  dom.formAcceso = document.getElementById('form-acceso-soporte');
  dom.selectPerfilAcceso = document.getElementById('soporte-perfil-select');
  dom.inputClave = document.getElementById('soporte-clave');
  dom.hintEjemplo = document.getElementById('acceso-hint-ejemplo');
  dom.feedbackAcceso = document.getElementById('acceso-feedback');

  dom.btnSidebarCollapse = document.getElementById('btn-sidebar-collapse');
  dom.btnMobileMenu = document.getElementById('btn-mobile-menu');
  dom.sidebarMobileBackdrop = document.getElementById('sidebar-mobile-backdrop');
  dom.btnBloquear = document.getElementById('btn-bloquear-soporte');

  dom.sidebarGroups = document.querySelectorAll('.sidebar-group[data-sidebar-group]');
  dom.navItems = document.querySelectorAll('.nav-item[data-vista]');
  dom.badgePendientes = document.getElementById('badge-nav-pendientes');
  dom.badgeVencidos = document.getElementById('badge-nav-vencidos');
  dom.badgeUsuarios = document.getElementById('badge-nav-usuarios');

  dom.topbarTitle = document.getElementById('topbar-view-title');
  dom.topbarSubtitle = document.getElementById('topbar-view-subtitle');
  dom.globalSearch = document.getElementById('global-search-input');
  dom.btnTopbarExportCsv = document.getElementById('btn-topbar-export-csv');
  dom.pillConexion = document.getElementById('soporte-conn-pill');
  dom.textoConexion = document.getElementById('soporte-conn-text');
  dom.topbarRoleBadge = document.getElementById('topbar-role-badge');
  dom.btnSalirSimulacionRol = document.getElementById('btn-salir-simulacion-rol');
  dom.btnTopbarAlertas = document.getElementById('btn-topbar-alertas');
  dom.badgeTopbarAlertas = document.getElementById('badge-topbar-alertas');
  dom.popoverAlertasTopbar = document.getElementById('popover-alertas-topbar');
  dom.alertsPopoverResumen = document.getElementById('alerts-popover-resumen');
  dom.alertsPopoverList = document.getElementById('alerts-popover-list');
  dom.bannerConfig = document.getElementById('soporte-banner-config');
  dom.bannerConfigTexto = document.getElementById('soporte-banner-config-texto');

  dom.alertaVencidos = document.getElementById('alerta-vencidos-24h');
  dom.alertaTitulo = document.getElementById('alerta-vencidos-titulo');
  dom.alertaLista = document.getElementById('alerta-vencidos-lista');
  dom.btnIrPendientesAlerta = document.getElementById('btn-ir-pendientes-alerta');

  dom.vistas = {
    dashboard: document.getElementById('vista-dashboard'),
    tickets: document.getElementById('vista-tickets'),
    crm: document.getElementById('vista-crm'),
    erp: document.getElementById('vista-erp'),
    accesos: document.getElementById('vista-accesos'),
    configuracion: document.getElementById('vista-configuracion')
  };

  // Vista Accesos / Roles / Técnicos / Solicitantes
  dom.bannerSimulacionRol = document.getElementById('banner-simulacion-rol');
  dom.bannerSimulacionTexto = document.getElementById('banner-simulacion-texto');
  dom.listaRolesPermisos = document.getElementById('lista-roles-permisos');
  dom.btnNuevoRol = document.getElementById('btn-nuevo-rol');
  dom.rolesFeedback = document.getElementById('roles-feedback');
  dom.accesosUsuariosResumen = document.getElementById('accesos-usuarios-resumen');
  dom.btnIrSolicitantesDesdeAccesos = document.getElementById('btn-ir-solicitantes-desde-accesos');

  // Botones sensibles a permisos
  dom.btnCrmNuevoCliente = document.getElementById('btn-crm-nuevo-cliente');
  dom.btnErpSubtabInventario = document.getElementById('btn-erp-subtab-inventario');
  dom.btnErpSubtabOt = document.getElementById('btn-erp-subtab-ot');
  dom.btnErpSubtabCotizaciones = document.getElementById('btn-erp-subtab-cotizaciones');

  dom.homeMetricsGrid = document.getElementById('home-metrics-grid');
  dom.homeSlaGrid = document.getElementById('home-sla-grid');
  dom.homeChartsGrid = document.getElementById('home-charts-grid');
  dom.homeTechWorkload = document.getElementById('home-tech-workload');

  // Vista Tickets
  dom.ticketsScopeTabs = document.getElementById('tickets-scope-tabs');
  dom.btnVistaTabla = document.getElementById('btn-vista-tabla');
  dom.btnVistaKanban = document.getElementById('btn-vista-kanban');
  dom.btnTicketsExportCsv = document.getElementById('btn-tickets-export-csv');
  dom.filtroEtapa = document.getElementById('filtro-ticket-etapa');
  dom.filtroPrioridad = document.getElementById('filtro-ticket-prioridad');
  dom.filtroArea = document.getElementById('filtro-ticket-area');
  dom.ticketsResultadosCount = document.getElementById('tickets-resultados-count');
  dom.ticketsFeedback = document.getElementById('tickets-feedback');
  dom.ticketsTablaWrap = document.getElementById('tickets-tabla-wrap');
  dom.ticketsTablaBody = document.getElementById('tickets-tabla-body');
  dom.ticketsKanbanWrap = document.getElementById('tickets-kanban-wrap');

  // Vista CRM (delegada a controladorCrm; mantenemos referencia feedbackUsuarios para reset de clave)
  dom.feedbackUsuarios = document.getElementById('usuarios-feedback');

  // Vista Configuración
  dom.configAdminEstado = document.getElementById('config-admin-estado');
  dom.configMotorInfo = document.getElementById('config-motor-info');
  dom.btnCambiarClaveAdmin = document.getElementById('btn-cambiar-clave-admin');
  dom.listaPlantillasConfig = document.getElementById('lista-plantillas-config');
  dom.formNuevaPlantilla = document.getElementById('form-nueva-plantilla');
  dom.inputPlantillaTitulo = document.getElementById('plantilla-titulo');
  dom.inputPlantillaTexto = document.getElementById('plantilla-texto');
  dom.plantillasFeedback = document.getElementById('plantillas-feedback');
  dom.btnRestablecerPlantillas = document.getElementById('btn-restablecer-plantillas');
  dom.formConfigEmpresa = document.getElementById('form-config-empresa');
  dom.empNombre = document.getElementById('emp-nombre');
  dom.empRut = document.getElementById('emp-rut');
  dom.empGiro = document.getElementById('emp-giro');
  dom.empDireccion = document.getElementById('emp-direccion');
  dom.empTelefono = document.getElementById('emp-telefono');
  dom.empEmail = document.getElementById('emp-email');
  dom.empDatosBancarios = document.getElementById('emp-datos-bancarios');
  dom.empPiePagina = document.getElementById('emp-pie-pagina');
  dom.empresaFeedback = document.getElementById('empresa-feedback');
  dom.btnGuardarConfigEmpresa = document.getElementById('btn-guardar-config-empresa');
  dom.listaTecnicosConfig = document.getElementById('lista-tecnicos-config');
  dom.formNuevoTecnico = document.getElementById('form-nuevo-tecnico');
  dom.tecNombre = document.getElementById('tec-nombre');
  dom.tecEspecialidad = document.getElementById('tec-especialidad');
  dom.tecEstado = document.getElementById('tec-estado');
  dom.tecnicosFeedback = document.getElementById('tecnicos-feedback');
  dom.btnAgregarTecnico = document.getElementById('btn-agregar-tecnico');
  dom.btnExportarBackupJson = document.getElementById('btn-exportar-backup-json');
  dom.inputRestaurarBackup = document.getElementById('input-restaurar-backup');
  dom.btnRestaurarBackupJson = document.getElementById('btn-restaurar-backup-json');
  dom.backupFeedback = document.getElementById('backup-feedback');

  // Drawer Detalle
  dom.drawerDetalle = document.getElementById('drawer-ticket-detalle');
  dom.btnCerrarDrawer = document.getElementById('btn-cerrar-drawer');
  dom.drawerTicketId = document.getElementById('drawer-ticket-id');
  dom.drawerTicketTitulo = document.getElementById('drawer-ticket-titulo');
  dom.drawerTicketBadges = document.getElementById('drawer-ticket-badges');
  dom.drawerTicketDesc = document.getElementById('drawer-ticket-desc');
  dom.drawerTicketMeta = document.getElementById('drawer-ticket-meta');
  dom.drawerTicketClienteInfo = document.getElementById('drawer-ticket-cliente-info');
  dom.drawerTicketEquipoInfo = document.getElementById('drawer-ticket-equipo-info');
  dom.drawerSelectEtapa = document.getElementById('drawer-select-etapa');
  dom.drawerSelectTecnico = document.getElementById('drawer-select-tecnico');
  dom.btnDrawerAsignarTecnico = document.getElementById('btn-drawer-asignar-tecnico');
  dom.drawerActionButtons = document.getElementById('drawer-action-buttons');
  dom.btnTicketGenerarOt = document.getElementById('btn-ticket-generar-ot');
  dom.btnTicketCrearCotizacion = document.getElementById('btn-ticket-crear-cotizacion');
  dom.drawerTemplateChips = document.getElementById('drawer-template-chips');
  dom.formDrawerComentario = document.getElementById('form-drawer-comentario');
  dom.drawerComentarioInput = document.getElementById('drawer-comentario-input');
  dom.drawerFeedback = document.getElementById('drawer-feedback');
  dom.btnDrawerComentar = document.getElementById('btn-drawer-comentar');
  dom.btnDrawerResolverConNota = document.getElementById('btn-drawer-resolver-con-nota');
  dom.drawerTicketCsat = document.getElementById('drawer-ticket-csat');
  dom.drawerTicketCsatBox = document.getElementById('drawer-ticket-csat-box');
  dom.drawerTimeline = document.getElementById('drawer-timeline');

  // Modales
  dom.modalEstado = document.getElementById('modal-estado');
  dom.modalEstadoTitulo = document.getElementById('modal-estado-titulo');
  dom.modalEstadoInfo = document.getElementById('modal-estado-info');
  dom.modalEstadoTemplates = document.getElementById('modal-estado-templates');
  dom.formModalEstado = document.getElementById('form-modal-estado');
  dom.inputNotaResolucion = document.getElementById('modal-nota-resolucion');
  dom.feedbackModalEstado = document.getElementById('modal-estado-feedback');
  dom.btnConfirmarEstado = document.getElementById('btn-confirmar-modal-estado');
  dom.btnCerrarModalEstado = document.getElementById('btn-cerrar-modal-estado');
  dom.btnCancelarModalEstado = document.getElementById('btn-cancelar-modal-estado');

  dom.modalExtension = document.getElementById('modal-extension');
  dom.modalExtensionInfo = document.getElementById('modal-extension-info');
  dom.formModalExtension = document.getElementById('form-modal-extension');
  dom.quickExtButtons = document.getElementById('quick-ext-buttons');
  dom.modalExtMaxHoras = document.getElementById('modal-ext-max-horas');
  dom.inputExtHoras = document.getElementById('modal-ext-horas');
  dom.extPreview = document.getElementById('modal-ext-preview');
  dom.inputExtNota = document.getElementById('modal-ext-nota');
  dom.feedbackModalExtension = document.getElementById('modal-extension-feedback');
  dom.btnConfirmarExtension = document.getElementById('btn-confirmar-modal-extension');
  dom.btnCerrarModalExtension = document.getElementById('btn-cerrar-modal-extension');
  dom.btnCancelarModalExtension = document.getElementById('btn-cancelar-modal-extension');

  dom.modalClaveUsuario = document.getElementById('modal-clave-usuario');
  dom.modalClaveUsuarioInfo = document.getElementById('modal-clave-usuario-info');
  dom.formModalClaveUsuario = document.getElementById('form-modal-clave-usuario');
  dom.btnGenerarClaveTemp = document.getElementById('btn-generar-clave-temp');
  dom.inputUserPass = document.getElementById('modal-user-pass');
  dom.inputUserPassConfirm = document.getElementById('modal-user-pass-confirm');
  dom.feedbackModalClaveUsuario = document.getElementById('modal-clave-usuario-feedback');
  dom.btnConfirmarClaveUsuario = document.getElementById('btn-confirmar-modal-clave-usuario');
  dom.btnCerrarModalClaveUsuario = document.getElementById('btn-cerrar-modal-clave-usuario');
  dom.btnCancelarModalClaveUsuario = document.getElementById('btn-cancelar-modal-clave-usuario');

  dom.modalClaveAdmin = document.getElementById('modal-clave-admin');
  dom.formModalClaveAdmin = document.getElementById('form-modal-clave-admin');
  dom.inputAdminPassActual = document.getElementById('modal-admin-pass-actual');
  dom.inputAdminPassNueva = document.getElementById('modal-admin-pass-nueva');
  dom.inputAdminPassConfirm = document.getElementById('modal-admin-pass-confirm');
  dom.feedbackModalClaveAdmin = document.getElementById('modal-clave-admin-feedback');
  dom.btnConfirmarClaveAdmin = document.getElementById('btn-confirmar-modal-clave-admin');
  dom.btnCerrarModalClaveAdmin = document.getElementById('btn-cerrar-modal-clave-admin');
  dom.btnCancelarModalClaveAdmin = document.getElementById('btn-cancelar-modal-clave-admin');

  // Modal Perfil / Rol
  dom.modalRolPermisos = document.getElementById('modal-rol-permisos');
  dom.modalRolTitulo = document.getElementById('modal-rol-titulo');
  dom.formModalRol = document.getElementById('form-modal-rol');
  dom.rolNombre = document.getElementById('rol-nombre');
  dom.rolActivo = document.getElementById('rol-activo');
  dom.rolDescripcion = document.getElementById('rol-descripcion');
  dom.rolClave = document.getElementById('rol-clave');
  dom.rolClaveHint = document.getElementById('rol-clave-hint');
  dom.rolPermisosGrid = document.getElementById('rol-permisos-grid');
  dom.feedbackModalRol = document.getElementById('modal-rol-feedback');
  dom.btnConfirmarModalRol = document.getElementById('btn-confirmar-modal-rol');
  dom.btnCerrarModalRol = document.getElementById('btn-cerrar-modal-rol');
  dom.btnCancelarModalRol = document.getElementById('btn-cancelar-modal-rol');

  controladorCrm.capturarElementosCrm();
  controladorErp.capturarElementosErp();
  controladorErpComercial.capturarElementos();
}

function escaparHtml(valor) {
  return String(valor ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatearFechaSantiago(valor) {
  const fecha = normalizarFechaOpcional(valor);
  return fecha ? FORMATEADOR_FECHA_CL.format(fecha) : '—';
}

function mostrarFeedback(elemento, tipo, mensaje) {
  if (!elemento) return;
  if (!mensaje) {
    elemento.className = 'feedback oculto';
    elemento.textContent = '';
    return;
  }
  elemento.className = `feedback ${tipo}`;
  elemento.textContent = mensaje;
}

function construirBadgeSla(ticket, ahora) {
  if (ticket?.estado !== ESTADOS_TICKET.PENDIENTE) {
    return `<span class="badge badge-etapa-${escaparHtml(obtenerEtapaOperativaTicket(ticket))}">${escaparHtml(obtenerEtiquetaEstadoTicket(ticket))}</span>`;
  }
  const evalPlazo = evaluarEstadoPlazoTicket(ticket, ahora);
  const abierto = formatearDuracion(ahora.getTime() - evalPlazo.creadoEn.getTime());
  if (evalPlazo.estaVencido24h) {
    return `<span class="badge badge-sla-vencido">Vencido (&gt;24h) · ${escaparHtml(abierto)}</span>`;
  }
  if (evalPlazo.horasRestantesParaVencer <= 4) {
    return `<span class="badge badge-sla-proximo">Por vencer · ${escaparHtml(abierto)}</span>`;
  }
  return `<span class="badge badge-sla-ok">En plazo · ${escaparHtml(abierto)}</span>`;
}

function actualizarIndicadorConexion() {
  if (!dom.pillConexion || !dom.textoConexion) return;
  const enLinea = typeof navigator === 'undefined' ? true : navigator.onLine;
  dom.pillConexion.classList.remove('online', 'offline', 'local');

  if (estadoPanel.modoDatos === 'local') {
    dom.pillConexion.classList.add('local');
    dom.textoConexion.textContent = 'Modo Local';
    return;
  }

  if (!enLinea) {
    dom.pillConexion.classList.add('offline');
    dom.textoConexion.textContent = 'Sin conexión · Offline';
    return;
  }

  if (estadoPanel.metadata.hasPendingWrites) {
    dom.pillConexion.classList.add('offline');
    dom.textoConexion.textContent = 'Sincronizando...';
    return;
  }

  dom.pillConexion.classList.add('online');
  dom.textoConexion.textContent = 'Cloud Firestore';
}

function ordenarTicketsOperativos(lista, ahora) {
  return [...lista].sort((a, b) => {
    const pendA = a?.estado === ESTADOS_TICKET.PENDIENTE;
    const pendB = b?.estado === ESTADOS_TICKET.PENDIENTE;
    if (pendA !== pendB) return pendA ? -1 : 1;

    if (pendA && pendB) {
      const evalA = evaluarEstadoPlazoTicket(a, ahora);
      const evalB = evaluarEstadoPlazoTicket(b, ahora);
      if (evalA.estaVencido24h !== evalB.estaVencido24h) {
        return evalA.estaVencido24h ? -1 : 1;
      }
      const pesoA = PESO_PRIORIDAD[a?.prioridad] || 2;
      const pesoB = PESO_PRIORIDAD[b?.prioridad] || 2;
      if (pesoA !== pesoB) return pesoB - pesoA;
      return evalA.venceEn.getTime() - evalB.venceEn.getTime();
    }

    const msA = normalizarFechaOpcional(a?.creado_en)?.getTime() ?? 0;
    const msB = normalizarFechaOpcional(b?.creado_en)?.getTime() ?? 0;
    return msB - msA;
  });
}

function obtenerTicketsFiltrados(ahora = new Date()) {
  const texto = estadoPanel.busquedaGlobal.trim().toLowerCase();

  const filtrados = estadoPanel.tickets.filter((t) => {
    if (estadoPanel.alcanceTickets === 'hoy' && !esTicketDeHoy(t, ahora)) {
      return false;
    }
    if (estadoPanel.alcanceTickets === 'anteriores' && !esTicketPendienteDiaAnterior(t, ahora)) {
      return false;
    }
    if (estadoPanel.alcanceTickets === 'vencidos') {
      const evalPlazo = evaluarEstadoPlazoTicket(t, ahora);
      if (!evalPlazo.estaVencido24h) return false;
    }

    const etapa = obtenerEtapaOperativaTicket(t);
    if (estadoPanel.filtroEtapa !== 'todas' && etapa !== estadoPanel.filtroEtapa) {
      return false;
    }

    const prioridad = t?.prioridad || 'normal';
    if (estadoPanel.filtroPrioridad !== 'todas' && prioridad !== estadoPanel.filtroPrioridad) {
      return false;
    }

    const area = String(t?.area_trabajo || '').trim();
    if (estadoPanel.filtroArea !== 'todas' && area.toLowerCase() !== estadoPanel.filtroArea.toLowerCase()) {
      return false;
    }

    if (texto) {
      const pajar = `${t.ticket_id} ${t.user_id} ${t.nombre_apellido} ${t.area_trabajo} ${t.titulo} ${t.descripcion} ${t.nota_resolucion || ''}`.toLowerCase();
      if (!pajar.includes(texto)) return false;
    }

    return true;
  });

  return ordenarTicketsOperativos(filtrados, ahora);
}

function renderizarAlertaVencidos(vencidos24h, ahora) {
  if (!vencidos24h.length) {
    dom.alertaVencidos.classList.add('oculto');
    dom.alertaLista.innerHTML = '';
    return;
  }

  dom.alertaVencidos.classList.remove('oculto');
  dom.alertaTitulo.textContent =
    vencidos24h.length === 1
      ? 'Hay 1 ticket pendiente que superó las 24 horas.'
      : `Hay ${vencidos24h.length} tickets pendientes que superaron las 24 horas.`;

  dom.alertaLista.innerHTML = vencidos24h
    .map((ticket) => {
      const creado = normalizarFechaOpcional(ticket.creado_en);
      const tiempoAbierto = creado ? formatearDuracion(ahora.getTime() - creado.getTime()) : '—';
      return `
        <div class="alerta-item">
          <div class="alerta-item-info">
            <strong>${escaparHtml(ticket.ticket_id)} · ${escaparHtml(ticket.titulo)}</strong>
            <span>${escaparHtml(ticket.nombre_apellido)} (${escaparHtml(ticket.area_trabajo)}) · Abierto: ${escaparHtml(tiempoAbierto)}</span>
          </div>
          <button type="button" class="btn-action btn-action-extender" data-alerta-ticket="${escaparHtml(ticket.ticket_id)}">
            Abrir
          </button>
        </div>
      `;
    })
    .join('');
}

function renderizarDashboard(metricas) {
  dom.homeMetricsGrid.innerHTML = `
    <article class="metric-card metric-success" data-kpi="resueltos-mes">
      <div class="metric-label">Resueltos (${escaparHtml(metricas.periodo.mesClave)})</div>
      <div class="metric-value">${metricas.resueltosMesActual}</div>
      <div class="metric-sub">Creados este mes: ${metricas.totalCreadosMesActual}</div>
    </article>

    <article class="metric-card" data-kpi="pendientes-activos">
      <div class="metric-label">Tickets Activos</div>
      <div class="metric-value">${metricas.pendientesTotales}</div>
      <div class="metric-sub">Hoy: ${metricas.pendientesHoy} · Días ant.: ${metricas.pendientesDiasAnteriores}</div>
    </article>

    <article class="metric-card ${metricas.vencidos24h > 0 ? 'metric-danger' : ''}" data-kpi="vencidos-24h">
      <div class="metric-label">Vencidos (&gt; 24 h)</div>
      <div class="metric-value">${metricas.vencidos24h}</div>
      <div class="metric-sub">${metricas.vencidos24h > 0 ? 'Requieren atención prioritaria' : 'Sin tickets vencidos'}</div>
    </article>

    <article class="metric-card" data-kpi="nulos-mes">
      <div class="metric-label">Nulos del Mes</div>
      <div class="metric-value">${metricas.nulosMesActual}</div>
      <div class="metric-sub">Histórico total: ${metricas.nulosTotales}</div>
    </article>

    <article class="metric-card" data-kpi="rechazados-mes">
      <div class="metric-label">Rechazados del Mes</div>
      <div class="metric-value">${metricas.rechazadosMesActual}</div>
      <div class="metric-sub">Histórico total: ${metricas.rechazadosTotales}</div>
    </article>
  `;

  const textoSla24h = metricas.porcentajeResueltos24h !== null
    ? `${metricas.porcentajeResueltos24h}%`
    : 'Sin datos';
  const anchoBarraSla = metricas.porcentajeResueltos24h !== null
    ? Math.min(100, Math.max(0, metricas.porcentajeResueltos24h))
    : 0;

  const csat = calcularMetricasCsat(estadoPanel.tickets);
  const textoCsat = csat.totalCalificados > 0 && csat.promedioEstrellas !== null
    ? `${csat.promedioEstrellas.toFixed(1)} / 5 ★`
    : 'Sin datos';

  dom.homeSlaGrid.innerHTML = `
    <article class="metric-card" data-kpi="promedio-resolucion">
      <div class="metric-label">Tiempo Promedio de Resolución</div>
      <div class="metric-value" style="font-size: 1.5rem;">${escaparHtml(metricas.tiempoPromedioResolucionHorasMinutos)}</div>
      <div class="metric-sub">Basado en ${metricas.muestrasResolucion} ticket(s) resuelto(s) este mes</div>
    </article>

    <article class="metric-card" data-kpi="cumplimiento-24h">
      <div class="metric-label">Cumplimiento SLA 24 h</div>
      <div class="metric-value" style="font-size: 1.5rem;">${escaparHtml(textoSla24h)}</div>
      <div class="metric-sub">${metricas.resueltosDentro24h} de ${metricas.muestrasResolucion} resuelto(s) dentro de 24 h</div>
      <div class="sla-progress-track">
        <div class="sla-progress-fill" style="width: ${anchoBarraSla}%;"></div>
      </div>
    </article>

    <article class="metric-card" data-kpi="promedio-respuesta">
      <div class="metric-label">Tiempo Promedio Primera Respuesta</div>
      <div class="metric-value" style="font-size: 1.5rem;">${escaparHtml(metricas.tiempoPromedioRespuestaHorasMinutos)}</div>
      <div class="metric-sub">Basado en ${metricas.muestrasRespuesta} ticket(s) gestionado(s) este mes</div>
    </article>

    <article class="metric-card ${csat.totalCalificados > 0 && (csat.promedioEstrellas || 0) >= 4 ? 'metric-success' : ''}" data-kpi="csat-promedio">
      <div class="metric-label">Satisfacción CSAT (★)</div>
      <div class="metric-value" style="font-size: 1.5rem;">${escaparHtml(textoCsat)}</div>
      <div class="metric-sub">${csat.totalCalificados > 0 ? `${csat.porcentajeSatisfechos}% satisfecho · ${csat.totalCalificados} evaluación(es)` : 'Aún sin calificaciones de clientes'}</div>
    </article>
  `;

  dom.homeChartsGrid.innerHTML =
    renderizarGraficoEstadoSvg(metricas.distribucionPorEstado) +
    renderizarGraficoAreas(metricas.distribucionPorArea);

  if (dom.homeTechWorkload) {
    const cargas = calcularCargaPorTecnico(
      estadoPanel.tecnicos,
      estadoPanel.tickets,
      estadoPanel.ordenesTrabajo
    );

    const filasCarga = cargas.length
      ? cargas
          .map(
            (c) => `
            <tr>
              <td>
                <strong>${escaparHtml(c.nombre)}</strong>
                <span class="table-sub">${escaparHtml(c.especialidad)}</span>
              </td>
              <td>
                <span class="badge ${c.estado === ESTADOS_TECNICO.ACTIVO ? 'badge-crm-activo' : 'badge-etapa-nulo'}">
                  ${escaparHtml(c.estado)}
                </span>
              </td>
              <td><strong>${c.ticketsAbiertos}</strong></td>
              <td><strong>${c.ordenesCount}</strong></td>
              <td><strong>${c.horasTecnicas} h</strong></td>
            </tr>
          `
          )
          .join('')
      : '<tr><td colspan="5" style="text-align: center; color: var(--text-muted); padding: 16px;">Sin técnicos configurados.</td></tr>';

    dom.homeTechWorkload.innerHTML = `
      <div class="chart-header">
        <h3>Carga Operativa por Técnico / Responsable</h3>
        <span>Tickets abiertos y horas técnicas acumuladas en OT</span>
      </div>
      <div class="table-scroll">
        <table class="saas-table">
          <thead>
            <tr>
              <th>Responsable</th>
              <th>Estado</th>
              <th>Tickets Abiertos</th>
              <th>OT Totales</th>
              <th>Horas Técnicas</th>
            </tr>
          </thead>
          <tbody>${filasCarga}</tbody>
        </table>
      </div>
    `;
  }
}

function renderizarAlertasCampana(ahora = new Date()) {
  if (!dom.badgeTopbarAlertas || !dom.alertsPopoverList) return;
  const res = calcularAlertasEnVivo(
    {
      tickets: estadoPanel.tickets,
      cotizaciones: estadoPanel.cotizaciones
    },
    ahora
  );

  if (res.total > 0) {
    dom.badgeTopbarAlertas.textContent = res.total > 99 ? '99+' : String(res.total);
    dom.badgeTopbarAlertas.classList.remove('oculto');
  } else {
    dom.badgeTopbarAlertas.classList.add('oculto');
  }

  if (dom.alertsPopoverResumen) {
    dom.alertsPopoverResumen.textContent = `${res.total} alerta(s) activa(s)`;
  }

  if (!res.alertas.length) {
    dom.alertsPopoverList.innerHTML =
      '<div style="padding: 16px; text-align: center; font-size: 0.8rem; color: var(--text-muted);">Todo al día. No hay alertas activas.</div>';
    return;
  }

  dom.alertsPopoverList.innerHTML = res.alertas
    .slice(0, 20)
    .map(
      (al) => `
      <button
        type="button"
        class="alert-popover-item ${escaparHtml(al.severidad)}"
        data-alert-modulo="${escaparHtml(al.modulo)}"
        data-alert-ref="${escaparHtml(al.refId)}"
      >
        <strong>${escaparHtml(al.titulo)}</strong>
        <span>${escaparHtml(al.detalle)}</span>
      </button>
    `
    )
    .join('');
}

function sincronizarOpcionesArea() {
  const seleccionPrevia = estadoPanel.filtroArea;
  const mapaAreas = new Map();
  for (const t of estadoPanel.tickets) {
    const area = String(t?.area_trabajo || '').trim();
    if (area && !mapaAreas.has(area.toLowerCase())) {
      mapaAreas.set(area.toLowerCase(), area);
    }
  }
  const areasOrdenadas = Array.from(mapaAreas.values()).sort((a, b) => a.localeCompare(b, 'es'));

  dom.filtroArea.innerHTML =
    '<option value="todas">Área: Todas</option>' +
    areasOrdenadas.map((a) => `<option value="${escaparHtml(a)}">${escaparHtml(a)}</option>`).join('');

  if (areasOrdenadas.some((a) => a.toLowerCase() === seleccionPrevia.toLowerCase())) {
    dom.filtroArea.value = areasOrdenadas.find((a) => a.toLowerCase() === seleccionPrevia.toLowerCase());
  } else {
    estadoPanel.filtroArea = 'todas';
    dom.filtroArea.value = 'todas';
  }
}

function renderizarVistaTickets(clasificacion, ahora) {
  sincronizarOpcionesArea();

  const alcances = [
    { id: 'todos', label: 'Todos', count: estadoPanel.tickets.length },
    { id: 'hoy', label: 'Nuevos hoy', count: clasificacion.nuevosHoy.length },
    { id: 'anteriores', label: 'Días anteriores', count: clasificacion.pendientesAnteriores.length },
    { id: 'vencidos', label: 'Vencidos >24h', count: clasificacion.vencidos24h.length }
  ];

  dom.ticketsScopeTabs.innerHTML = alcances
    .map((op) => {
      const activo = estadoPanel.alcanceTickets === op.id ? 'activo' : '';
      return `<button type="button" class="filter-tab ${activo}" data-scope-tickets="${op.id}">
        <span>${op.label}</span>
        <span class="filter-count">${op.count}</span>
      </button>`;
    })
    .join('');

  const filtrados = obtenerTicketsFiltrados(ahora);
  dom.ticketsResultadosCount.textContent = `${filtrados.length} ticket(s)`;

  const esTabla = estadoPanel.vistaTickets === 'tabla';
  dom.btnVistaTabla.classList.toggle('activo', esTabla);
  dom.btnVistaKanban.classList.toggle('activo', !esTabla);
  dom.ticketsTablaWrap.classList.toggle('oculto', !esTabla);
  dom.ticketsKanbanWrap.classList.toggle('oculto', esTabla);

  if (esTabla) {
    renderizarTablaTickets(filtrados, ahora);
  } else {
    renderizarKanbanTickets(filtrados, ahora);
  }
}

function renderizarTablaTickets(filtrados, ahora) {
  if (!filtrados.length) {
    dom.ticketsTablaBody.innerHTML = `
      <tr>
        <td colspan="7" style="text-align: center; padding: 36px 16px; color: var(--text-muted);">
          No hay tickets que coincidan con los filtros seleccionados.
        </td>
      </tr>
    `;
    return;
  }

  const puedeGestionar = tienePermiso(getSesionEfectiva(), 'tickets_gestionar');

  dom.ticketsTablaBody.innerHTML = filtrados
    .map((ticket) => {
      const etapa = obtenerEtapaOperativaTicket(ticket);
      const etiquetaEstado = obtenerEtiquetaEstadoTicket(ticket);
      const prioridad = ETIQUETAS_PRIORIDAD[ticket.prioridad] ? ticket.prioridad : 'normal';
      const etiquetaPrioridad = ETIQUETAS_PRIORIDAD[prioridad];
      const evalPlazo = evaluarEstadoPlazoTicket(ticket, ahora);
      const vencido = evalPlazo.estaVencido24h;
      const esPendiente = ticket.estado === ESTADOS_TICKET.PENDIENTE;
      const etiquetaEquipo = ticket.equipoResumen || ticket.equipoCodigo || '';
      const badgeEquipo = etiquetaEquipo
        ? `<span class="badge badge-equipo" style="margin-top: 4px;">💻 ${escaparHtml(etiquetaEquipo)}</span>`
        : '';

      return `
        <tr class="${vencido ? 'row-vencido' : ''}" data-open-ticket="${escaparHtml(ticket.ticket_id)}">
          <td>
            <span class="ticket-id">${escaparHtml(ticket.ticket_id)}</span>
            <span class="table-ticket-title" title="${escaparHtml(ticket.titulo)}">${escaparHtml(ticket.titulo)}</span>
            ${badgeEquipo}
          </td>
          <td>
            <strong>${escaparHtml(ticket.nombre_apellido)}</strong>
            <span class="table-sub"><code>${escaparHtml(ticket.user_id)}</code> · ${escaparHtml(ticket.area_trabajo)}</span>
          </td>
          <td>
            <span class="badge badge-prioridad-${escaparHtml(prioridad)}">${escaparHtml(etiquetaPrioridad)}</span>
          </td>
          <td>
            <span class="badge badge-etapa-${escaparHtml(etapa)}">${escaparHtml(etiquetaEstado)}</span>
          </td>
          <td>${construirBadgeSla(ticket, ahora)}</td>
          <td>
            <span>${escaparHtml(formatearFechaSantiago(evalPlazo.creadoEn))}</span>
            ${esPendiente ? `<span class="table-sub">Vence: ${escaparHtml(formatearFechaSantiago(evalPlazo.venceEn))}</span>` : ''}
          </td>
          <td>
            <div class="table-actions-cell">
              <button type="button" class="btn-action" data-open-ticket="${escaparHtml(ticket.ticket_id)}">Ver</button>
              ${esPendiente && puedeGestionar ? `
                <button type="button" class="btn-action btn-action-extender" data-accion="extender" data-id="${escaparHtml(ticket.ticket_id)}" ${evalPlazo.puedeExtender ? '' : 'disabled'}>
                  +Plazo
                </button>
                <button type="button" class="btn-action btn-action-resolver" data-accion="resuelto" data-id="${escaparHtml(ticket.ticket_id)}">
                  Resolver
                </button>
              ` : ''}
            </div>
          </td>
        </tr>
      `;
    })
    .join('');
}

function renderizarKanbanTickets(filtrados, ahora) {
  const puedeGestionar = tienePermiso(getSesionEfectiva(), 'tickets_gestionar');
  dom.ticketsKanbanWrap.innerHTML = COLUMNAS_KANBAN
    .map((col) => {
      const items = filtrados.filter((t) => obtenerEtapaOperativaTicket(t) === col.id);

      const tarjetasHtml = items.length
        ? items.map((ticket) => {
            const prioridad = ETIQUETAS_PRIORIDAD[ticket.prioridad] ? ticket.prioridad : 'normal';
            const etiquetaPrioridad = ETIQUETAS_PRIORIDAD[prioridad];
            const evalPlazo = evaluarEstadoPlazoTicket(ticket, ahora);
            const etapaActual = obtenerEtapaOperativaTicket(ticket);

            const opcionesSelect = COLUMNAS_KANBAN
              .map((opt) => `<option value="${opt.id}" ${opt.id === etapaActual ? 'selected' : ''}>${opt.titulo}</option>`)
              .join('');

            const etiquetaEquipo = ticket.equipoResumen || ticket.equipoCodigo || '';
            const badgeEquipo = etiquetaEquipo
              ? `<div><span class="badge badge-equipo">💻 ${escaparHtml(etiquetaEquipo)}</span></div>`
              : '';

            return `
              <article
                class="kanban-card ${evalPlazo.estaVencido24h ? 'kanban-card-vencido' : ''}"
                draggable="${puedeGestionar ? 'true' : 'false'}"
                data-kanban-ticket="${escaparHtml(ticket.ticket_id)}"
                data-open-ticket="${escaparHtml(ticket.ticket_id)}"
              >
                <div class="kanban-card-top">
                  <span class="ticket-id">${escaparHtml(ticket.ticket_id)}</span>
                  <span class="badge badge-prioridad-${escaparHtml(prioridad)}">${escaparHtml(etiquetaPrioridad)}</span>
                </div>
                <h4 class="kanban-card-title">${escaparHtml(ticket.titulo)}</h4>
                <div class="kanban-card-client">
                  <strong>${escaparHtml(ticket.nombre_apellido)}</strong> · ${escaparHtml(ticket.area_trabajo)}
                </div>
                ${badgeEquipo}
                <div>${construirBadgeSla(ticket, ahora)}</div>
                <div class="kanban-card-footer">
                  <select
                    class="kanban-stage-select"
                    data-kanban-select="${escaparHtml(ticket.ticket_id)}"
                    aria-label="Cambiar estado de ${escaparHtml(ticket.ticket_id)}"
                    ${puedeGestionar ? '' : 'disabled'}
                  >
                    ${opcionesSelect}
                  </select>
                </div>
              </article>
            `;
          }).join('')
        : '<div class="kanban-empty">Arrastra o mueve un ticket aquí</div>';

      return `
        <section class="kanban-column" data-kanban-col="${col.id}">
          <header class="kanban-col-header">
            <span class="kanban-col-title">
              <span class="kanban-col-dot dot-${col.id}"></span>
              <span>${escaparHtml(col.titulo)}</span>
            </span>
            <span class="kanban-col-count">${items.length}</span>
          </header>
          <div class="kanban-cards">${tarjetasHtml}</div>
        </section>
      `;
    })
    .join('');
}

function poblarSelectorPerfilesAcceso(roles = estadoPanel.roles) {
  if (!dom.selectPerfilAcceso) return;
  const valorPrevio = dom.selectPerfilAcceso.value || 'superadmin';
  const activos = (Array.isArray(roles) ? roles : []).filter((r) => r.activo !== false);
  dom.selectPerfilAcceso.innerHTML = [
    '<option value="superadmin">Súper Administrador (Acceso Total)</option>',
    ...activos.map(
      (r) => `<option value="${escaparHtml(r.id)}">${escaparHtml(r.nombre)} · ${escaparHtml(r.id)}</option>`
    )
  ].join('');
  const sigueDisponible = valorPrevio === 'superadmin' || activos.some((r) => r.id === valorPrevio);
  dom.selectPerfilAcceso.value = sigueDisponible ? valorPrevio : 'superadmin';
}

function sincronizarSidebarActivo() {
  const vista = estadoPanel.vistaActual;
  const crmEsSolicitantes = !document.getElementById('crm-panel-solicitantes')?.classList.contains('oculto');
  const erpEsOt = !document.getElementById('erp-panel-ot')?.classList.contains('oculto');
  const erpEsCot = !document.getElementById('erp-panel-cotizaciones')?.classList.contains('oculto');
  const erpSubActual = erpEsOt ? 'ot' : erpEsCot ? 'cotizaciones' : 'inventario';
  const crmSubActual = crmEsSolicitantes ? 'solicitantes' : 'clientes';

  dom.navItems.forEach((btn) => {
    const btnVista = btn.dataset.vista;
    if (btnVista !== vista) {
      btn.classList.remove('activo');
      return;
    }
    if (vista === 'crm' && btn.dataset.crmSubtabTarget) {
      btn.classList.toggle('activo', btn.dataset.crmSubtabTarget === crmSubActual);
    } else if (vista === 'erp' && btn.dataset.erpSubtabTarget) {
      btn.classList.toggle('activo', btn.dataset.erpSubtabTarget === erpSubActual);
    } else {
      btn.classList.add('activo');
    }
  });
}

function aplicarPermisosUI() {
  const sesion = getSesionEfectiva();
  const esSimulacion = Boolean(estadoPanel.simulacionRol);

  if (dom.topbarRoleBadge) {
    dom.topbarRoleBadge.textContent = esSimulacion
      ? `Vista previa: ${sesion.nombre}`
      : (sesion.tipo === 'superadmin' ? 'Súper Admin' : sesion.nombre);
    dom.topbarRoleBadge.classList.toggle('badge-role-sim', esSimulacion);
  }
  if (dom.btnSalirSimulacionRol) {
    dom.btnSalirSimulacionRol.classList.toggle('oculto', !esSimulacion);
  }
  if (dom.bannerSimulacionRol && dom.bannerSimulacionTexto) {
    dom.bannerSimulacionRol.classList.toggle('oculto', !esSimulacion);
    if (esSimulacion) {
      dom.bannerSimulacionTexto.textContent =
        `Estás probando los módulos habilitados para "${sesion.nombre}". Haz clic en "Salir vista previa" en la barra superior para volver como Súper Administrador.`;
    }
  }

  dom.navItems.forEach((btn) => {
    const v = btn.dataset.vista;
    const subErp = btn.dataset.erpSubtabTarget || '';
    const permitido = puedeAccederVista(sesion, v, subErp);
    btn.classList.toggle('oculto', !permitido);
  });

  dom.sidebarGroups?.forEach((grupo) => {
    const items = Array.from(grupo.querySelectorAll('.nav-item[data-vista]'));
    const algunoVisible = items.some((el) => !el.classList.contains('oculto'));
    grupo.classList.toggle('oculto', !algunoVisible);
  });

  if (dom.btnCrmNuevoCliente) {
    dom.btnCrmNuevoCliente.classList.toggle('oculto', !tienePermiso(sesion, 'crm_editar'));
  }
  if (dom.btnErpSubtabInventario) {
    dom.btnErpSubtabInventario.classList.toggle('oculto', !tienePermiso(sesion, 'erp_inventario'));
  }
  if (dom.btnErpSubtabOt) {
    dom.btnErpSubtabOt.classList.toggle('oculto', !tienePermiso(sesion, 'erp_ot'));
  }
  if (dom.btnErpSubtabCotizaciones) {
    dom.btnErpSubtabCotizaciones.classList.toggle('oculto', !tienePermiso(sesion, 'erp_cotizaciones'));
  }

  if (!puedeAccederVista(sesion, estadoPanel.vistaActual)) {
    cambiarVista('dashboard');
  }
}

function renderizarAccesos() {
  const sesion = getSesionEfectiva();
  const puedeGestionarRoles = tienePermiso(sesion, 'admin_usuarios');
  const puedeEliminar = tienePermiso(sesion, 'admin_eliminar');
  const esSuperAdminReal = estadoPanel.sesion?.tipo === 'superadmin';

  if (dom.btnNuevoRol) {
    dom.btnNuevoRol.disabled = !puedeGestionarRoles;
  }

  if (dom.listaRolesPermisos) {
    dom.listaRolesPermisos.innerHTML = estadoPanel.roles.length
      ? estadoPanel.roles
          .map((rol) => {
            const modulos = obtenerResumenModulosRol(rol);
            const badgesModulos = modulos.length
              ? modulos.map((m) => `<span class="badge badge-etapa-abierto">${escaparHtml(m)}</span>`).join('')
              : '<span class="badge badge-etapa-nulo">Solo Dashboard</span>';
            const tieneClave = Boolean(rol.password_hash && rol.password_salt);
            const badgeEstado = rol.activo !== false
              ? '<span class="badge badge-crm-activo">Activo</span>'
              : '<span class="badge badge-etapa-nulo">Inactivo</span>';
            const badgeClave = tieneClave
              ? '<span class="badge badge-estado-resuelto">Clave activa</span>'
              : '<span class="badge badge-estado-pendiente">Sin clave asignada</span>';

            return `
              <article class="role-card" data-rol-id="${escaparHtml(rol.id)}">
                <div class="role-card-head">
                  <div>
                    <strong>${escaparHtml(rol.nombre)}</strong>
                    <span class="table-sub"><code>${escaparHtml(rol.id)}</code></span>
                  </div>
                  <div style="display:flex; gap:4px; flex-wrap:wrap; justify-content:flex-end;">
                    ${badgeEstado}
                    ${badgeClave}
                  </div>
                </div>
                <p class="role-card-desc">${escaparHtml(rol.descripcion || 'Perfil operativo configurable.')}</p>
                <div class="role-card-badges">${badgesModulos}</div>
                <div class="role-card-actions">
                  ${puedeGestionarRoles ? `
                    <button type="button" class="btn-action" data-editar-rol="${escaparHtml(rol.id)}">
                      Editar permisos / clave
                    </button>
                    <button type="button" class="btn-action" data-toggle-rol="${escaparHtml(rol.id)}">
                      ${rol.activo !== false ? 'Desactivar' : 'Activar'}
                    </button>
                  ` : ''}
                  ${esSuperAdminReal ? `
                    <button type="button" class="btn-action btn-action-extender" data-simular-rol="${escaparHtml(rol.id)}">
                      Probar vista
                    </button>
                  ` : ''}
                  ${puedeGestionarRoles && puedeEliminar ? `
                    <button type="button" class="btn-action btn-action-rechazar" data-eliminar-rol="${escaparHtml(rol.id)}">
                      Eliminar
                    </button>
                  ` : ''}
                </div>
              </article>
            `;
          })
          .join('')
      : '<div class="empty-state"><strong>Sin perfiles configurados</strong><span>Crea un perfil con el botón "+ Nuevo Perfil / Rol".</span></div>';
  }

  if (dom.listaTecnicosConfig) {
    dom.listaTecnicosConfig.innerHTML = estadoPanel.tecnicos.length
      ? estadoPanel.tecnicos
          .map((tec) => {
            const activo = tec.estado === ESTADOS_TECNICO.ACTIVO;
            return `
              <div class="template-item-row">
                <div>
                  <strong>${escaparHtml(tec.nombre)} <span class="badge ${activo ? 'badge-crm-activo' : 'badge-etapa-nulo'}" style="margin-left: 6px;">${escaparHtml(tec.estado)}</span></strong>
                  <p>${escaparHtml(tec.especialidad)} · <code>${escaparHtml(tec.id)}</code></p>
                </div>
                <div style="display:flex; gap:6px; flex-wrap:wrap;">
                  ${puedeGestionarRoles ? `
                    <button type="button" class="btn-action ${activo ? '' : 'btn-action-extender'}" data-toggle-tecnico="${escaparHtml(tec.id)}">
                      ${activo ? 'Desactivar' : 'Activar'}
                    </button>
                  ` : ''}
                  ${puedeGestionarRoles && puedeEliminar ? `
                    <button type="button" class="btn-action btn-action-rechazar" data-delete-tecnico="${escaparHtml(tec.id)}">
                      Eliminar
                    </button>
                  ` : ''}
                </div>
              </div>
            `;
          })
          .join('')
      : '<div class="empty-state"><strong>Sin técnicos registrados</strong><span>Agrega al menos un responsable abajo.</span></div>';
  }

  if (dom.accesosUsuariosResumen) {
    const total = estadoPanel.usuarios.length;
    const deshabilitados = estadoPanel.usuarios.filter((u) => Boolean(u.deshabilitado)).length;
    const activos = total - deshabilitados;
    const recientes = estadoPanel.usuarios.slice(0, 5);
    const itemsHtml = recientes.length
      ? recientes
          .map((u) => `
            <div class="template-item-row">
              <div>
                <strong><code>${escaparHtml(u.user_id)}</code> · ${escaparHtml(u.nombre_apellido)}</strong>
                <p>${escaparHtml(u.area_trabajo)} · ${u.deshabilitado ? 'Deshabilitado' : 'Habilitado'}</p>
              </div>
              <span class="badge ${u.deshabilitado ? 'badge-estado-vencido' : 'badge-estado-resuelto'}">
                ${u.deshabilitado ? 'Deshabilitado' : 'Habilitado'}
              </span>
            </div>
          `)
          .join('')
      : '<div class="empty-state"><strong>Sin solicitantes</strong><span>Los usuarios USR-XXXXXX aparecerán aquí al registrarse.</span></div>';

    dom.accesosUsuariosResumen.innerHTML = `
      <div class="drawer-meta-grid" style="margin-bottom: 10px;">
        <div class="drawer-meta-item"><span>Total USR</span><strong>${total}</strong></div>
        <div class="drawer-meta-item"><span>Habilitados / Deshab.</span><strong>${activos} / ${deshabilitados}</strong></div>
      </div>
      ${itemsHtml}
    `;
  }
}

function abrirModalRol(rol = null) {
  estadoPanel.modalRolEditando = rol || null;
  mostrarFeedback(dom.feedbackModalRol, '', '');
  dom.modalRolTitulo.textContent = rol ? `Editar Perfil · ${rol.nombre}` : 'Nuevo Perfil / Rol de Acceso';
  dom.rolNombre.value = rol?.nombre || '';
  dom.rolActivo.value = rol?.activo === false ? 'false' : 'true';
  dom.rolDescripcion.value = rol?.descripcion || '';
  dom.rolClave.value = '';
  dom.rolClaveHint.textContent = rol?.password_hash
    ? '(dejar en blanco para conservar la clave actual)'
    : '(obligatoria al crear, mínimo 6 caracteres)';

  const permisosActuales = rol?.permisos || crearMapaPermisos(false);
  dom.rolPermisosGrid.innerHTML = PERMISOS_SISTEMA.map(
    (p) => `
      <label class="rol-permiso-check">
        <input type="checkbox" name="rolPermiso" value="${escaparHtml(p.key)}" ${permisosActuales[p.key] ? 'checked' : ''}>
        <span><strong>${escaparHtml(p.grupo)}</strong><br>${escaparHtml(p.label.replace(/^[^·]+·\s*/, ''))}</span>
      </label>
    `
  ).join('');

  dom.modalRolPermisos.classList.remove('oculto');
  dom.rolNombre.focus();
}

function cerrarModalRol() {
  dom.modalRolPermisos?.classList.add('oculto');
  estadoPanel.modalRolEditando = null;
}

async function manejarGuardarRol(event) {
  event.preventDefault();
  mostrarFeedback(dom.feedbackModalRol, '', '');
  const sesion = getSesionEfectiva();
  if (!tienePermiso(sesion, 'admin_usuarios')) {
    mostrarFeedback(dom.feedbackModalRol, 'error', 'No tienes permiso para configurar roles.');
    return;
  }

  const val = validarDatosRol({
    nombre: dom.rolNombre.value,
    descripcion: dom.rolDescripcion.value
  });
  if (!val.valido) {
    mostrarFeedback(dom.feedbackModalRol, 'error', val.errores.join(' '));
    return;
  }

  const editando = estadoPanel.modalRolEditando;
  const claveIngresada = dom.rolClave.value.trim();
  const permisos = crearMapaPermisos(false);
  dom.rolPermisosGrid.querySelectorAll('input[name="rolPermiso"]:checked').forEach((chk) => {
    permisos[chk.value] = true;
  });

  if (!editando && !claveIngresada) {
    mostrarFeedback(dom.feedbackModalRol, 'error', 'Debes definir una clave de acceso (mín. 6 caracteres) para el nuevo perfil.');
    return;
  }

  dom.btnConfirmarModalRol.disabled = true;
  dom.btnConfirmarModalRol.textContent = 'Guardando...';
  try {
    let password_hash = editando?.password_hash || '';
    let password_salt = editando?.password_salt || '';
    if (claveIngresada) {
      const cred = await crearCredencialRol(claveIngresada);
      password_hash = cred.hash;
      password_salt = cred.salt;
    }

    const nuevoObj = {
      id: editando?.id || generarCodigoRol(estadoPanel.roles),
      nombre: val.datosLimpios.nombre,
      descripcion: val.datosLimpios.descripcion,
      activo: dom.rolActivo.value !== 'false',
      password_hash,
      password_salt,
      permisos
    };

    const nuevaLista = editando
      ? estadoPanel.roles.map((r) => (r.id === editando.id ? nuevoObj : r))
      : [...estadoPanel.roles, nuevoObj];

    const res = await guardarRoles(nuevaLista);
    estadoPanel.roles = res.roles;
    poblarSelectorPerfilesAcceso(estadoPanel.roles);
    cerrarModalRol();
    renderizarAccesos();
    mostrarFeedback(dom.rolesFeedback, 'success', `Perfil ${nuevoObj.nombre} (${nuevoObj.id}) guardado.`);
  } catch (err) {
    mostrarFeedback(dom.feedbackModalRol, 'error', err.message || 'No se pudo guardar el perfil.');
  } finally {
    dom.btnConfirmarModalRol.disabled = false;
    dom.btnConfirmarModalRol.textContent = 'Guardar Perfil';
  }
}

async function renderizarConfiguracion() {
  const [estadoAdmin, contexto] = await Promise.all([
    obtenerEstadoPasswordAdmin(),
    obtenerContextoDatos()
  ]);

  if (estadoAdmin.tienePasswordPersonalizada) {
    dom.configAdminEstado.innerHTML =
      'Estado: <strong>Contraseña personalizada activa</strong> (almacenada con hash SHA-256 + sal aleatoria).';
  } else {
    dom.configAdminEstado.innerHTML =
      'Estado: <strong>Usando clave inicial de configuración</strong> (validada mediante digest SHA-256). Se recomienda personalizarla.';
  }

  let authInfo = 'Modo Local (localStorage + BroadcastChannel)';
  if (contexto.modo === 'firebase') {
    const authRes = contexto.authPromise ? await contexto.authPromise : null;
    const authTxt = authRes?.uid ? ` · Auth anónima activa (${authRes.uid.slice(0, 8)}...)` : '';
    authInfo = `Cloud Firestore conectado${contexto.offlineHabilitado ? ' (caché offline activa)' : ''}${authTxt}`;
  }
  dom.configMotorInfo.textContent = authInfo;

  const puedeEliminar = tienePermiso(getSesionEfectiva(), 'admin_eliminar');
  estadoPanel.plantillas = obtenerPlantillasRespuesta();
  dom.listaPlantillasConfig.innerHTML = estadoPanel.plantillas.length
    ? estadoPanel.plantillas
        .map(
          (tpl) => `
          <div class="template-item-row">
            <div>
              <strong>${escaparHtml(tpl.titulo)}</strong>
              <p>${escaparHtml(tpl.texto)}</p>
            </div>
            ${puedeEliminar ? `
              <button type="button" class="btn-action btn-action-rechazar" data-delete-tpl="${escaparHtml(tpl.id)}">
                Eliminar
              </button>
            ` : ''}
          </div>
        `
        )
        .join('')
    : '<div class="empty-state"><strong>Sin plantillas</strong><span>Agrega una nueva plantilla de respuesta rápida abajo.</span></div>';

  const emp = estadoPanel.empresa || EMPRESA_EMISORA_DEFECTO;
  if (dom.empNombre) dom.empNombre.value = emp.nombre || '';
  if (dom.empRut) dom.empRut.value = emp.rut || '';
  if (dom.empGiro) dom.empGiro.value = emp.giro || '';
  if (dom.empDireccion) dom.empDireccion.value = emp.direccion || '';
  if (dom.empTelefono) dom.empTelefono.value = emp.telefono || '';
  if (dom.empEmail) dom.empEmail.value = emp.email || '';
  if (dom.empDatosBancarios) dom.empDatosBancarios.value = emp.datosBancarios || '';
  if (dom.empPiePagina) dom.empPiePagina.value = emp.piePagina || '';
}

function renderizarDetalleDrawer() {
  if (!estadoPanel.ticketDetalleId || dom.drawerDetalle.classList.contains('oculto')) {
    return;
  }
  const ticket = estadoPanel.tickets.find((t) => t.ticket_id === estadoPanel.ticketDetalleId);
  if (!ticket) {
    cerrarDrawerDetalle();
    return;
  }

  const ahora = new Date();
  const etapa = obtenerEtapaOperativaTicket(ticket);
  const etiquetaEstado = obtenerEtiquetaEstadoTicket(ticket);
  const prioridad = ETIQUETAS_PRIORIDAD[ticket.prioridad] ? ticket.prioridad : 'normal';
  const etiquetaPrioridad = ETIQUETAS_PRIORIDAD[prioridad];
  const evalPlazo = evaluarEstadoPlazoTicket(ticket, ahora);
  const esPendiente = ticket.estado === ESTADOS_TICKET.PENDIENTE;

  dom.drawerTicketId.textContent = ticket.ticket_id;
  dom.drawerTicketTitulo.textContent = ticket.titulo;
  dom.drawerTicketDesc.textContent = ticket.descripcion;

  dom.drawerTicketBadges.innerHTML = `
    <span class="badge badge-etapa-${escaparHtml(etapa)}">${escaparHtml(etiquetaEstado)}</span>
    <span class="badge badge-prioridad-${escaparHtml(prioridad)}">${escaparHtml(etiquetaPrioridad)}</span>
    ${construirBadgeSla(ticket, ahora)}
  `;

  dom.drawerTicketMeta.innerHTML = `
    <div class="drawer-meta-item"><span>Solicitante</span><strong>${escaparHtml(ticket.nombre_apellido)}</strong></div>
    <div class="drawer-meta-item"><span>Código / Área</span><strong>${escaparHtml(ticket.user_id)} · ${escaparHtml(ticket.area_trabajo)}</strong></div>
    <div class="drawer-meta-item"><span>Técnico asignado</span><strong>${escaparHtml(ticket.tecnicoAsignado || 'Sin asignar')}</strong></div>
    <div class="drawer-meta-item"><span>Creado (Santiago)</span><strong>${escaparHtml(formatearFechaSantiago(evalPlazo.creadoEn))}</strong></div>
    <div class="drawer-meta-item"><span>Vencimiento SLA</span><strong>${escaparHtml(formatearFechaSantiago(evalPlazo.venceEn))}</strong></div>
    <div class="drawer-meta-item"><span>Tope estricto 48 h</span><strong>${escaparHtml(formatearFechaSantiago(evalPlazo.limiteMaximoEn))}</strong></div>
    <div class="drawer-meta-item"><span>Extensiones aplicadas</span><strong>${Number(ticket.extensiones_count || 0)}</strong></div>
  `;

  const mapaUserCliente = construirMapaUsuarioACliente(estadoPanel.clientes);
  const clienteVinculado = mapaUserCliente.get(String(ticket.user_id || '').trim().toUpperCase());

  if (dom.drawerTicketClienteInfo) {
    if (clienteVinculado) {
      const idCli = clienteVinculado.id || clienteVinculado.codigo;
      dom.drawerTicketClienteInfo.innerHTML = `
        <div class="drawer-equipo-card">
          <div>
            <strong>🏢 ${escaparHtml(clienteVinculado.codigo)} · ${escaparHtml(clienteVinculado.nombre)}</strong>
            <span class="table-sub">RUT: ${escaparHtml(clienteVinculado.rut || '—')} · ${escaparHtml(clienteVinculado.tipoServicio)} (${escaparHtml(clienteVinculado.estado)})</span>
          </div>
          <button type="button" class="btn-action btn-action-extender" data-abrir-ficha-cliente="${escaparHtml(idCli)}">
            Ficha 360°
          </button>
        </div>
      `;
    } else if (estadoPanel.clientes.length) {
      const opcionesClientes = estadoPanel.clientes
        .map((c) => {
          const idCli = c.id || c.codigo;
          return `<option value="${escaparHtml(idCli)}">${escaparHtml(c.codigo)} · ${escaparHtml(c.nombre)} (${escaparHtml(c.rut)})</option>`;
        })
        .join('');
      dom.drawerTicketClienteInfo.innerHTML = `
        <span class="field-hint">El solicitante <code>${escaparHtml(ticket.user_id)}</code> aún no está asociado a una empresa del CRM.</span>
        <div class="drawer-equipo-link-row">
          <select id="drawer-select-cliente" class="filter-select" aria-label="Asignar solicitante a un cliente">
            <option value="">— Seleccionar empresa CRM —</option>
            ${opcionesClientes}
          </select>
          <button id="btn-drawer-asignar-cliente" type="button" class="btn-secondary">Asignar a Cliente</button>
        </div>
      `;
    } else {
      dom.drawerTicketClienteInfo.innerHTML = `
        <span class="field-hint">El solicitante <code>${escaparHtml(ticket.user_id)}</code> no tiene empresa vinculada y aún no hay clientes creados en CRM.</span>
      `;
    }
  }

  const equipoVinculado = ticket.equipoId
    ? estadoPanel.equipos.find((e) => (e.id || e.codigo) === ticket.equipoId || e.codigo === ticket.equipoCodigo)
    : null;
  const textoEquipo = equipoVinculado
    ? `${equipoVinculado.codigo} · ${equipoVinculado.categoria} ${equipoVinculado.marca} ${equipoVinculado.modelo}`
    : (ticket.equipoResumen || ticket.equipoCodigo || '');

  const tarjetaEquipoHtml = textoEquipo
    ? `<div class="drawer-equipo-card">
        <div>
          <strong>💻 ${escaparHtml(textoEquipo)}</strong>
          ${equipoVinculado ? `<span class="table-sub">S/N: ${escaparHtml(equipoVinculado.numeroSerie || 'Sin serie')} · Estado: ${escaparHtml(equipoVinculado.estado)}</span>` : ''}
        </div>
        ${ticket.equipoId ? `<button type="button" class="btn-action btn-action-extender" data-ver-hoja-vida-equipo="${escaparHtml(ticket.equipoId)}">Hoja de Vida</button>` : ''}
      </div>`
    : '<span class="field-hint">Este ticket no tiene un activo de inventario vinculado.</span>';

  const opcionesEquiposHtml = [
    '<option value="">— Sin equipo vinculado —</option>',
    ...estadoPanel.equipos.map((eq) => {
      const idVal = eq.id || eq.codigo;
      const sel = ticket.equipoId === idVal ? 'selected' : '';
      return `<option value="${escaparHtml(idVal)}" ${sel}>${escaparHtml(eq.codigo)} · ${escaparHtml(eq.marca)} ${escaparHtml(eq.modelo)}</option>`;
    })
  ].join('');

  dom.drawerTicketEquipoInfo.innerHTML = `
    ${tarjetaEquipoHtml}
    <div class="drawer-equipo-link-row">
      <select id="drawer-select-equipo" class="filter-select" aria-label="Vincular o cambiar equipo del ticket">
        ${opcionesEquiposHtml}
      </select>
      <button id="btn-drawer-vincular-equipo" type="button" class="btn-secondary">Vincular</button>
    </div>
  `;

  const puedeGestionarTickets = tienePermiso(getSesionEfectiva(), 'tickets_gestionar');

  if (['abierto', 'en_proceso', 'esperando_cliente', 'resuelto'].includes(etapa)) {
    dom.drawerSelectEtapa.value = etapa;
    dom.drawerSelectEtapa.disabled = !puedeGestionarTickets;
  } else {
    dom.drawerSelectEtapa.disabled = true;
  }

  if (dom.drawerSelectTecnico) {
    const activos = estadoPanel.tecnicos.filter((t) => t?.estado === ESTADOS_TECNICO.ACTIVO).map((t) => t.nombre);
    const actual = String(ticket.tecnicoAsignado || '').trim();
    if (actual && !activos.includes(actual)) {
      activos.unshift(actual);
    }
    dom.drawerSelectTecnico.innerHTML = [
      '<option value="">— Sin asignar —</option>',
      ...activos.map((n) => `<option value="${escaparHtml(n)}">${escaparHtml(n)}</option>`)
    ].join('');
    dom.drawerSelectTecnico.value = actual;
    dom.drawerSelectTecnico.disabled = !puedeGestionarTickets;
  }
  if (dom.btnDrawerAsignarTecnico) {
    dom.btnDrawerAsignarTecnico.disabled = !puedeGestionarTickets;
  }
  if (dom.btnDrawerResolverConNota) {
    dom.btnDrawerResolverConNota.classList.toggle('oculto', !puedeGestionarTickets);
  }
  if (dom.btnTicketGenerarOt) {
    dom.btnTicketGenerarOt.classList.toggle('oculto', !tienePermiso(getSesionEfectiva(), 'erp_ot'));
  }
  if (dom.btnTicketCrearCotizacion) {
    dom.btnTicketCrearCotizacion.classList.toggle('oculto', !tienePermiso(getSesionEfectiva(), 'erp_cotizaciones'));
  }

  dom.drawerActionButtons.innerHTML = !puedeGestionarTickets
    ? '<span class="field-hint">Modo solo lectura según los permisos de tu perfil.</span>'
    : esPendiente
      ? `
        <button type="button" class="btn-action btn-action-extender" data-accion="extender" data-id="${escaparHtml(ticket.ticket_id)}" ${evalPlazo.puedeExtender ? '' : 'disabled'}>
          ${evalPlazo.puedeExtender ? `Extender (${evalPlazo.horasExtensionDisponibles.toFixed(1)} h disp.)` : 'Límite 48 h'}
        </button>
        <button type="button" class="btn-action btn-action-resolver" data-accion="resuelto" data-id="${escaparHtml(ticket.ticket_id)}">Resolver</button>
        <button type="button" class="btn-action btn-action-rechazar" data-accion="rechazado" data-id="${escaparHtml(ticket.ticket_id)}">Rechazar</button>
        <button type="button" class="btn-action btn-action-anular" data-accion="nulo" data-id="${escaparHtml(ticket.ticket_id)}">Anular</button>
      `
      : `<span class="field-hint">Ticket cerrado en estado <strong>${escaparHtml(etiquetaEstado)}</strong>. Puedes reabrirlo cambiando su etapa arriba.</span>`;

  if (dom.drawerTicketCsat && dom.drawerTicketCsatBox) {
    const scoreRaw = Number(ticket.csatPuntuacion ?? ticket.csat?.puntuacion ?? 0);
    if (Number.isFinite(scoreRaw) && scoreRaw >= 1) {
      const score = Math.min(5, Math.max(1, Math.round(scoreRaw)));
      const comentarioCsat = ticket.csatComentario ?? ticket.csat?.comentario ?? '';
      const fechaCsat = ticket.csatFecha ?? ticket.csat?.fecha ?? null;
      const estrellas = '★'.repeat(score) + '☆'.repeat(5 - score);
      dom.drawerTicketCsat.classList.remove('oculto');
      dom.drawerTicketCsatBox.innerHTML = `
        <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap;">
          <span class="csat-drawer-stars" aria-label="${score} de 5 estrellas">${estrellas}</span>
          <strong>${score} / 5</strong>
          <span class="table-sub">${escaparHtml(formatearFechaSantiago(fechaCsat))}</span>
        </div>
        ${comentarioCsat ? `<p style="margin:6px 0 0; font-size:0.84rem;">"${escaparHtml(comentarioCsat)}"</p>` : '<span class="field-hint">Sin comentario adicional del cliente.</span>'}
      `;
    } else {
      dom.drawerTicketCsat.classList.add('oculto');
      dom.drawerTicketCsatBox.innerHTML = '';
    }
  }

  estadoPanel.plantillas = obtenerPlantillasRespuesta();
  dom.drawerTemplateChips.innerHTML = estadoPanel.plantillas
    .map(
      (tpl) => `<button type="button" class="template-chip" data-usar-plantilla="${escaparHtml(tpl.id)}">${escaparHtml(tpl.titulo)}</button>`
    )
    .join('');

  const timeline = obtenerLineaTiempoTicket(ticket);
  dom.drawerTimeline.innerHTML = timeline.length
    ? timeline
        .map(
          (ev) => `
          <div class="timeline-item">
            <div class="timeline-item-head">
              <strong>${escaparHtml(ev.autor || 'Sistema')}</strong>
              <span>${escaparHtml(formatearFechaSantiago(ev.fecha))}</span>
            </div>
            <p>${escaparHtml(ev.detalle)}</p>
          </div>
        `
        )
        .join('')
    : '<span class="field-hint">Sin eventos registrados.</span>';
}

function abrirDrawerDetalle(ticketId) {
  const ticket = estadoPanel.tickets.find((t) => t.ticket_id === ticketId);
  if (!ticket) return;
  estadoPanel.ticketDetalleId = ticketId;
  dom.drawerComentarioInput.value = '';
  mostrarFeedback(dom.drawerFeedback, '', '');
  dom.drawerDetalle.classList.remove('oculto');
  renderizarDetalleDrawer();
}

function cerrarDrawerDetalle() {
  dom.drawerDetalle.classList.add('oculto');
  estadoPanel.ticketDetalleId = null;
}

function renderizarTodo() {
  const ahora = new Date();
  const clasificacion = clasificarTicketsSoporte(estadoPanel.tickets, ahora);
  const metricas = calcularMetricasMensuales(estadoPanel.tickets, ahora);

  dom.badgePendientes.textContent = String(clasificacion.pendientesTotales.length);
  if (clasificacion.vencidos24h.length > 0) {
    dom.badgeVencidos.textContent = `${clasificacion.vencidos24h.length} >24h`;
    dom.badgeVencidos.classList.remove('oculto');
  } else {
    dom.badgeVencidos.classList.add('oculto');
  }

  renderizarAlertaVencidos(clasificacion.vencidos24h, ahora);
  renderizarAlertasCampana(ahora);
  renderizarDashboard(metricas);
  renderizarVistaTickets(clasificacion, ahora);
  controladorCrm.renderizarCrm();
  controladorErp.renderizarErp();
  if (estadoPanel.vistaActual === 'accesos') {
    renderizarAccesos();
  }
  renderizarDetalleDrawer();
}

function cambiarVista(nombreVista, { crmSubtab = '', erpSubtab = '' } = {}) {
  const sesion = getSesionEfectiva();
  if (!dom.vistas[nombreVista]) return;

  if (!puedeAccederVista(sesion, nombreVista, erpSubtab)) {
    nombreVista = 'dashboard';
  }

  if (nombreVista === 'erp') {
    let targetErp = erpSubtab;
    if (!targetErp || !puedeAccederVista(sesion, 'erp', targetErp)) {
      if (tienePermiso(sesion, 'erp_inventario')) targetErp = 'inventario';
      else if (tienePermiso(sesion, 'erp_ot')) targetErp = 'ot';
      else if (tienePermiso(sesion, 'erp_cotizaciones')) targetErp = 'cotizaciones';
    }
    if (targetErp) {
      controladorErpComercial.cambiarSubtab(targetErp);
    }
  }

  if (nombreVista === 'crm' && crmSubtab) {
    controladorCrm.setSubtab(crmSubtab === 'solicitantes' ? 'solicitantes' : 'empresas');
  }

  estadoPanel.vistaActual = nombreVista;

  for (const [clave, seccion] of Object.entries(dom.vistas)) {
    seccion.classList.toggle('oculto', clave !== nombreVista);
  }

  sincronizarSidebarActivo();

  const meta = META_VISTAS[nombreVista] || META_VISTAS.dashboard;
  dom.topbarTitle.textContent = meta.titulo;
  dom.topbarSubtitle.textContent = meta.subtitulo;

  dom.panelSoporte.classList.remove('sidebar-abierta-movil');

  if (nombreVista === 'configuracion') {
    renderizarConfiguracion();
  } else if (nombreVista === 'accesos') {
    renderizarAccesos();
  }
}

function exportarTicketsFiltradosCsv() {
  const filtrados = obtenerTicketsFiltrados(new Date());
  if (!filtrados.length) {
    mostrarFeedback(dom.ticketsFeedback, 'info', 'No hay tickets filtrados para exportar a CSV.');
    cambiarVista('tickets');
    return;
  }

  const contenidoCsv = generarCsvTickets(filtrados, { separador: ';', incluirBom: true });
  const blob = new Blob([contenidoCsv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const enlace = document.createElement('a');
  const fechaClave = obtenerClaveDiaSantiago(new Date());
  enlace.href = url;
  enlace.download = `tickets-${fechaClave}.csv`;
  document.body.appendChild(enlace);
  enlace.click();
  document.body.removeChild(enlace);
  URL.revokeObjectURL(url);

  if (estadoPanel.vistaActual === 'tickets') {
    mostrarFeedback(dom.ticketsFeedback, 'success', `Exportados ${filtrados.length} ticket(s) a tickets-${fechaClave}.csv.`);
  }
}

async function moverTicketEtapaKanban(ticketId, nuevaEtapa) {
  const ticket = estadoPanel.tickets.find((t) => t.ticket_id === ticketId);
  if (!ticket) return;
  try {
    await cambiarEtapaKanbanTicket({ ticket, nuevaEtapa });
    mostrarFeedback(dom.ticketsFeedback, '', '');
  } catch (error) {
    mostrarFeedback(dom.ticketsFeedback, 'error', error.message || 'No se pudo actualizar la etapa del ticket.');
  }
}

function abrirModalEstado(ticket, nuevoEstado) {
  estadoPanel.modalEstado = { ticket, nuevoEstado };

  const titulos = {
    [ESTADOS_TICKET.RESUELTO]: 'Resolver Ticket',
    [ESTADOS_TICKET.RECHAZADO]: 'Rechazar Ticket',
    [ESTADOS_TICKET.NULO]: 'Anular Ticket (Nulo)'
  };

  dom.modalEstadoTitulo.textContent = titulos[nuevoEstado] || 'Gestionar Ticket';
  dom.modalEstadoInfo.innerHTML = `
    <strong>${escaparHtml(ticket.ticket_id)}</strong> · ${escaparHtml(ticket.titulo)}<br>
    Solicitante: <strong>${escaparHtml(ticket.nombre_apellido)}</strong> (${escaparHtml(ticket.user_id)}) · Área: ${escaparHtml(ticket.area_trabajo)}
  `;

  estadoPanel.plantillas = obtenerPlantillasRespuesta();
  dom.modalEstadoTemplates.innerHTML = estadoPanel.plantillas
    .map(
      (tpl) => `<button type="button" class="template-chip" data-modal-plantilla="${escaparHtml(tpl.id)}">${escaparHtml(tpl.titulo)}</button>`
    )
    .join('');

  dom.inputNotaResolucion.value = '';
  mostrarFeedback(dom.feedbackModalEstado, '', '');
  dom.modalEstado.classList.remove('oculto');
  dom.inputNotaResolucion.focus();
}

function cerrarModalEstado() {
  dom.modalEstado.classList.add('oculto');
  estadoPanel.modalEstado = { ticket: null, nuevoEstado: null };
}

function actualizarPreviewExtension() {
  const { ticket, alTopeSeleccionado } = estadoPanel.modalExtension;
  if (!ticket) return;

  const ahora = new Date();
  let resultado;

  if (alTopeSeleccionado) {
    const evalPlazo = evaluarEstadoPlazoTicket(ticket, ahora);
    resultado = calcularExtensionPlazo(
      ticket,
      { nuevaFechaVencimiento: evalPlazo.limiteMaximoEn },
      ahora
    );
  } else {
    const horas = Number(dom.inputExtHoras.value);
    if (!Number.isFinite(horas) || horas <= 0) {
      dom.extPreview.textContent = 'Ingresa un número de horas mayor a 0.';
      return;
    }
    resultado = calcularExtensionPlazo(ticket, { horasExtension: horas }, ahora);
  }

  if (!resultado.valido) {
    dom.extPreview.textContent = resultado.mensaje;
    return;
  }

  dom.extPreview.textContent = `Nuevo vencimiento: ${formatearFechaSantiago(resultado.nuevaFechaVencimiento)} (quedarán ${resultado.horasDisponiblesRestantes.toFixed(1)} h hasta el tope de 48 h).`;
}

function abrirModalExtension(ticket) {
  const ahora = new Date();
  const evalPlazo = evaluarEstadoPlazoTicket(ticket, ahora);
  if (!evalPlazo.puedeExtender) return;

  estadoPanel.modalExtension = { ticket, alTopeSeleccionado: false };
  const maxHoras = Math.floor(evalPlazo.horasExtensionDisponibles * 100) / 100;
  dom.modalExtMaxHoras.textContent = String(maxHoras);
  dom.inputExtHoras.max = String(maxHoras);
  dom.inputExtHoras.value = maxHoras >= 12 ? '12' : String(maxHoras);
  dom.inputExtNota.value = '';
  mostrarFeedback(dom.feedbackModalExtension, '', '');

  dom.modalExtensionInfo.innerHTML = `
    <strong>${escaparHtml(ticket.ticket_id)}</strong> · ${escaparHtml(ticket.titulo)}<br>
    Creado: <strong>${escaparHtml(formatearFechaSantiago(evalPlazo.creadoEn))}</strong><br>
    Vence actualmente: <strong>${escaparHtml(formatearFechaSantiago(evalPlazo.venceEn))}</strong><br>
    Tope estricto 48 h: <strong>${escaparHtml(formatearFechaSantiago(evalPlazo.limiteMaximoEn))}</strong>
  `;

  const opcionesRapidas = [6, 12, 24];
  const botones = opcionesRapidas.map((h) => {
    const prueba = calcularExtensionPlazo(ticket, { horasExtension: h }, ahora);
    return `<button type="button" class="btn-action btn-action-extender" data-quick-horas="${h}" ${prueba.valido ? '' : 'disabled'}>+${h} h</button>`;
  });

  const pruebaTope = calcularExtensionPlazo(
    ticket,
    { nuevaFechaVencimiento: evalPlazo.limiteMaximoEn },
    ahora
  );
  botones.push(
    `<button type="button" class="btn-action btn-action-extender" data-quick-tope="true" ${pruebaTope.valido ? '' : 'disabled'}>Al tope (48 h)</button>`
  );

  dom.quickExtButtons.innerHTML = botones.join('');
  actualizarPreviewExtension();
  dom.modalExtension.classList.remove('oculto');
  dom.inputExtHoras.focus();
}

function cerrarModalExtension() {
  dom.modalExtension.classList.add('oculto');
  estadoPanel.modalExtension = { ticket: null, alTopeSeleccionado: false };
}

async function manejarConfirmarEstado(event) {
  event.preventDefault();
  mostrarFeedback(dom.feedbackModalEstado, '', '');

  const { ticket, nuevoEstado } = estadoPanel.modalEstado;
  if (!ticket || !nuevoEstado) return;

  dom.btnConfirmarEstado.disabled = true;
  dom.btnConfirmarEstado.textContent = 'Guardando...';

  try {
    await cambiarEstadoTicketSoporte({
      ticket,
      nuevoEstado,
      notaResolucion: dom.inputNotaResolucion.value
    });
    cerrarModalEstado();
  } catch (error) {
    mostrarFeedback(dom.feedbackModalEstado, 'error', error.message || 'No se pudo actualizar el ticket.');
  } finally {
    dom.btnConfirmarEstado.disabled = false;
    dom.btnConfirmarEstado.textContent = 'Confirmar';
  }
}

async function manejarConfirmarExtension(event) {
  event.preventDefault();
  mostrarFeedback(dom.feedbackModalExtension, '', '');

  const { ticket, alTopeSeleccionado } = estadoPanel.modalExtension;
  if (!ticket) return;

  const ahora = new Date();
  const horas = Number(dom.inputExtHoras.value);
  dom.btnConfirmarExtension.disabled = true;
  dom.btnConfirmarExtension.textContent = 'Aplicando...';

  try {
    const opcionesExtension = alTopeSeleccionado
      ? {
          ticket,
          nuevaFechaVencimiento: evaluarEstadoPlazoTicket(ticket, ahora).limiteMaximoEn,
          notaExtension: dom.inputExtNota.value
        }
      : {
          ticket,
          horasExtension: horas,
          notaExtension: dom.inputExtNota.value
        };

    await extenderPlazoTicketSoporte(opcionesExtension, ahora);
    cerrarModalExtension();
  } catch (error) {
    mostrarFeedback(
      dom.feedbackModalExtension,
      'error',
      error.message || 'No se pudo extender el plazo del ticket.'
    );
  } finally {
    dom.btnConfirmarExtension.disabled = false;
    dom.btnConfirmarExtension.textContent = 'Aplicar Extensión';
  }
}

function manejarClickAccionesTicket(event) {
  const botonAccion = event.target.closest('[data-accion][data-id]');
  if (botonAccion) {
    event.stopPropagation();
    const ticketId = botonAccion.dataset.id;
    const accion = botonAccion.dataset.accion;
    const ticket = estadoPanel.tickets.find((t) => t.ticket_id === ticketId);
    if (!ticket) return;

    if (accion === 'extender') {
      abrirModalExtension(ticket);
      return;
    }

    if ([ESTADOS_TICKET.RESUELTO, ESTADOS_TICKET.RECHAZADO, ESTADOS_TICKET.NULO].includes(accion)) {
      abrirModalEstado(ticket, accion);
    }
    return;
  }

  if (event.target.closest('select')) {
    return;
  }

  const triggerDetalle = event.target.closest('[data-open-ticket]');
  if (triggerDetalle) {
    abrirDrawerDetalle(triggerDetalle.dataset.openTicket);
  }
}

function abrirModalClaveUsuario(usuario) {
  estadoPanel.modalClaveUsuario = { usuario };
  dom.modalClaveUsuarioInfo.innerHTML = `
    <strong>${escaparHtml(usuario.nombre_apellido)}</strong> (${escaparHtml(usuario.user_id)})<br>
    Área de trabajo: <strong>${escaparHtml(usuario.area_trabajo)}</strong>
  `;
  dom.inputUserPass.value = '';
  dom.inputUserPassConfirm.value = '';
  mostrarFeedback(dom.feedbackModalClaveUsuario, '', '');
  dom.modalClaveUsuario.classList.remove('oculto');
  dom.inputUserPass.focus();
}

function cerrarModalClaveUsuario() {
  dom.modalClaveUsuario.classList.add('oculto');
  estadoPanel.modalClaveUsuario = { usuario: null };
}

function generarClaveTemporalLegible() {
  const alfabeto = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let clave = '';
  for (let i = 0; i < 8; i += 1) {
    clave += alfabeto[Math.floor(Math.random() * alfabeto.length)];
  }
  return clave;
}

async function manejarConfirmarClaveUsuario(event) {
  event.preventDefault();
  mostrarFeedback(dom.feedbackModalClaveUsuario, '', '');

  const { usuario } = estadoPanel.modalClaveUsuario;
  if (!usuario) return;

  dom.btnConfirmarClaveUsuario.disabled = true;
  dom.btnConfirmarClaveUsuario.textContent = 'Guardando...';

  try {
    await actualizarPasswordUsuarioPorAdmin({
      user_id: usuario.user_id,
      nueva_password: dom.inputUserPass.value,
      confirmar_password: dom.inputUserPassConfirm.value
    });
    cerrarModalClaveUsuario();
    mostrarFeedback(
      dom.feedbackUsuarios,
      'success',
      `Contraseña actualizada para ${usuario.nombre_apellido} (${usuario.user_id}).`
    );
  } catch (error) {
    mostrarFeedback(
      dom.feedbackModalClaveUsuario,
      'error',
      error.message || 'No se pudo actualizar la contraseña del usuario.'
    );
  } finally {
    dom.btnConfirmarClaveUsuario.disabled = false;
    dom.btnConfirmarClaveUsuario.textContent = 'Guardar Contraseña';
  }
}

function abrirModalClaveAdmin() {
  dom.formModalClaveAdmin.reset();
  mostrarFeedback(dom.feedbackModalClaveAdmin, '', '');
  dom.modalClaveAdmin.classList.remove('oculto');
  dom.inputAdminPassActual.focus();
}

function cerrarModalClaveAdmin() {
  dom.modalClaveAdmin.classList.add('oculto');
}

async function manejarConfirmarClaveAdmin(event) {
  event.preventDefault();
  mostrarFeedback(dom.feedbackModalClaveAdmin, '', '');

  dom.btnConfirmarClaveAdmin.disabled = true;
  dom.btnConfirmarClaveAdmin.textContent = 'Actualizando...';

  try {
    await guardarPasswordAdmin({
      claveActual: dom.inputAdminPassActual.value,
      nuevaPassword: dom.inputAdminPassNueva.value,
      confirmarPassword: dom.inputAdminPassConfirm.value
    });
    cerrarModalClaveAdmin();
    dom.hintEjemplo.classList.add('oculto');
    renderizarConfiguracion();
  } catch (error) {
    mostrarFeedback(
      dom.feedbackModalClaveAdmin,
      'error',
      error.message || 'No se pudo actualizar la contraseña de administración.'
    );
  } finally {
    dom.btnConfirmarClaveAdmin.disabled = false;
    dom.btnConfirmarClaveAdmin.textContent = 'Actualizar Clave Admin';
  }
}

async function iniciarPanelSoporte(sesionInicial = null) {
  estadoPanel.autenticado = true;
  estadoPanel.sesion = sesionInicial || estadoPanel.sesion || crearSesionSuperAdmin();
  estadoPanel.simulacionRol = null;
  estadoPanel.plantillas = obtenerPlantillasRespuesta();

  if (localStorage.getItem(CLAVE_SIDEBAR_COLAPSADA) === '1') {
    dom.panelSoporte.classList.add('sidebar-colapsada');
  }

  dom.pantallaAcceso.classList.add('oculto');
  dom.panelSoporte.classList.remove('oculto');
  aplicarPermisosUI();

  const contexto = await obtenerContextoDatos();
  estadoPanel.modoDatos = contexto.modo;
  if (contexto.modo === 'local' && contexto.motivoLocal) {
    dom.bannerConfig.classList.remove('oculto');
    dom.bannerConfigTexto.textContent = contexto.motivoLocal;
  } else {
    dom.bannerConfig.classList.add('oculto');
  }
  actualizarIndicadorConexion();

  if (typeof estadoPanel.desuscribirListener === 'function') {
    estadoPanel.desuscribirListener();
  }
  if (typeof estadoPanel.desuscribirUsuarios === 'function') {
    estadoPanel.desuscribirUsuarios();
  }
  if (typeof estadoPanel.desuscribirEquipos === 'function') {
    estadoPanel.desuscribirEquipos();
  }
  if (typeof estadoPanel.desuscribirClientes === 'function') {
    estadoPanel.desuscribirClientes();
  }
  if (typeof estadoPanel.desuscribirOt === 'function') {
    estadoPanel.desuscribirOt();
  }
  if (typeof estadoPanel.desuscribirCotizaciones === 'function') {
    estadoPanel.desuscribirCotizaciones();
  }
  if (typeof estadoPanel.desuscribirEmpresa === 'function') {
    estadoPanel.desuscribirEmpresa();
  }
  if (typeof estadoPanel.desuscribirEquipoTecnico === 'function') {
    estadoPanel.desuscribirEquipoTecnico();
  }
  if (typeof estadoPanel.desuscribirRoles === 'function') {
    estadoPanel.desuscribirRoles();
  }

  estadoPanel.desuscribirListener = await escucharTodosLosTickets(
    ({ tickets, metadata, modo }) => {
      estadoPanel.tickets = tickets;
      estadoPanel.metadata = metadata;
      estadoPanel.modoDatos = modo;
      actualizarIndicadorConexion();
      renderizarTodo();
    },
    (error) => {
      console.error('[Workspace] Error al escuchar tickets:', error);
    }
  );

  estadoPanel.desuscribirUsuarios = await escucharTodosLosUsuarios(
    ({ usuarios }) => {
      estadoPanel.usuarios = usuarios;
      controladorCrm.renderizarCrm();
      if (estadoPanel.vistaActual === 'accesos') {
        renderizarAccesos();
      }
      renderizarDetalleDrawer();
    },
    (error) => {
      console.error('[Workspace] Error al escuchar usuarios:', error);
    }
  );

  estadoPanel.desuscribirEquipos = await escucharTodosLosEquipos(
    ({ equipos }) => {
      estadoPanel.equipos = equipos;
      controladorErp.renderizarErp();
      controladorCrm.renderizarCrm();
      renderizarDetalleDrawer();
    },
    (error) => {
      console.error('[Workspace] Error al escuchar equipos:', error);
    }
  );

  estadoPanel.desuscribirClientes = await escucharTodosLosClientes(
    ({ clientes }) => {
      estadoPanel.clientes = clientes;
      controladorCrm.renderizarCrm();
      controladorErp.renderizarErp();
      controladorErpComercial.renderizarErpComercial();
      renderizarDetalleDrawer();
    },
    (error) => {
      console.error('[Workspace] Error al escuchar clientes CRM:', error);
    }
  );

  estadoPanel.desuscribirOt = await escucharTodasLasOrdenesTrabajo(
    ({ ordenes }) => {
      estadoPanel.ordenesTrabajo = ordenes;
      controladorErpComercial.renderizarErpComercial();
      controladorCrm.renderizarCrm();
      renderizarDashboard(calcularMetricasMensuales(estadoPanel.tickets, new Date()));
    },
    (error) => {
      console.error('[Workspace] Error al escuchar órdenes de trabajo:', error);
    }
  );

  estadoPanel.desuscribirCotizaciones = await escucharTodasLasCotizaciones(
    ({ cotizaciones }) => {
      estadoPanel.cotizaciones = cotizaciones;
      controladorErpComercial.renderizarErpComercial();
      controladorCrm.renderizarCrm();
      renderizarAlertasCampana(new Date());
    },
    (error) => {
      console.error('[Workspace] Error al escuchar cotizaciones:', error);
    }
  );

  estadoPanel.desuscribirEmpresa = await escucharConfigEmpresa(
    ({ empresa }) => {
      estadoPanel.empresa = empresa;
      if (estadoPanel.vistaActual === 'configuracion') {
        renderizarConfiguracion();
      }
    },
    (error) => {
      console.error('[Workspace] Error al escuchar configuración de empresa:', error);
    }
  );

  estadoPanel.desuscribirEquipoTecnico = await escucharConfigEquipoTecnico(
    ({ tecnicos }) => {
      estadoPanel.tecnicos = tecnicos;
      renderizarDashboard(calcularMetricasMensuales(estadoPanel.tickets, new Date()));
      renderizarDetalleDrawer();
      if (estadoPanel.vistaActual === 'accesos') {
        renderizarAccesos();
      }
    },
    (error) => {
      console.error('[Workspace] Error al escuchar equipo técnico:', error);
    }
  );

  estadoPanel.desuscribirRoles = await escucharRoles(
    ({ roles }) => {
      estadoPanel.roles = roles;
      poblarSelectorPerfilesAcceso(roles);
      if (estadoPanel.vistaActual === 'accesos') {
        renderizarAccesos();
      }
    },
    (error) => {
      console.error('[Workspace] Error al escuchar roles:', error);
    }
  );

  if (estadoPanel.intervaloReloj) {
    clearInterval(estadoPanel.intervaloReloj);
  }
  estadoPanel.intervaloReloj = setInterval(renderizarTodo, 30000);
}

function bloquearPanelSoporte() {
  sessionStorage.removeItem(CLAVE_SESION_SOPORTE);
  estadoPanel.autenticado = false;
  estadoPanel.sesion = null;
  estadoPanel.simulacionRol = null;
  cerrarModalRol();
  cerrarDrawerDetalle();
  controladorErp.cerrarDrawerEquipo();
  controladorCrm.cerrarDrawerCrm();

  if (typeof estadoPanel.desuscribirListener === 'function') {
    estadoPanel.desuscribirListener();
    estadoPanel.desuscribirListener = null;
  }
  if (typeof estadoPanel.desuscribirUsuarios === 'function') {
    estadoPanel.desuscribirUsuarios();
    estadoPanel.desuscribirUsuarios = null;
  }
  if (typeof estadoPanel.desuscribirEquipos === 'function') {
    estadoPanel.desuscribirEquipos();
    estadoPanel.desuscribirEquipos = null;
  }
  if (typeof estadoPanel.desuscribirClientes === 'function') {
    estadoPanel.desuscribirClientes();
    estadoPanel.desuscribirClientes = null;
  }
  if (typeof estadoPanel.desuscribirOt === 'function') {
    estadoPanel.desuscribirOt();
    estadoPanel.desuscribirOt = null;
  }
  if (typeof estadoPanel.desuscribirCotizaciones === 'function') {
    estadoPanel.desuscribirCotizaciones();
    estadoPanel.desuscribirCotizaciones = null;
  }
  if (typeof estadoPanel.desuscribirEmpresa === 'function') {
    estadoPanel.desuscribirEmpresa();
    estadoPanel.desuscribirEmpresa = null;
  }
  if (typeof estadoPanel.desuscribirEquipoTecnico === 'function') {
    estadoPanel.desuscribirEquipoTecnico();
    estadoPanel.desuscribirEquipoTecnico = null;
  }
  if (typeof estadoPanel.desuscribirRoles === 'function') {
    estadoPanel.desuscribirRoles();
    estadoPanel.desuscribirRoles = null;
  }
  if (estadoPanel.intervaloReloj) {
    clearInterval(estadoPanel.intervaloReloj);
    estadoPanel.intervaloReloj = null;
  }

  dom.panelSoporte.classList.add('oculto');
  dom.pantallaAcceso.classList.remove('oculto');
  dom.inputClave.value = '';
  mostrarFeedback(dom.feedbackAcceso, '', '');
  dom.inputClave.focus();
}

async function manejarSubmitAcceso(event) {
  event.preventDefault();
  mostrarFeedback(dom.feedbackAcceso, '', '');

  const perfilId = dom.selectPerfilAcceso?.value || 'superadmin';
  const claveIngresada = dom.inputClave.value.trim();

  try {
    const sesion = await autenticarPerfilWorkspace({ perfilId, clave: claveIngresada });
    sessionStorage.setItem(CLAVE_SESION_SOPORTE, JSON.stringify(sesion));
    await iniciarPanelSoporte(sesion);
  } catch (err) {
    mostrarFeedback(dom.feedbackAcceso, 'error', err.message || 'Credenciales incorrectas.');
    dom.inputClave.select();
  }
}

function enlazarEventos() {
  dom.formAcceso.addEventListener('submit', manejarSubmitAcceso);
  dom.selectPerfilAcceso?.addEventListener('change', () => {
    mostrarFeedback(dom.feedbackAcceso, '', '');
  });
  dom.btnBloquear.addEventListener('click', bloquearPanelSoporte);
  dom.btnCambiarClaveAdmin.addEventListener('click', abrirModalClaveAdmin);
  dom.btnSalirSimulacionRol?.addEventListener('click', () => {
    estadoPanel.simulacionRol = null;
    aplicarPermisosUI();
    renderizarTodo();
  });

  dom.btnSidebarCollapse.addEventListener('click', () => {
    const colapsada = dom.panelSoporte.classList.toggle('sidebar-colapsada');
    localStorage.setItem(CLAVE_SIDEBAR_COLAPSADA, colapsada ? '1' : '0');
  });

  dom.btnMobileMenu.addEventListener('click', () => {
    dom.panelSoporte.classList.toggle('sidebar-abierta-movil');
  });
  dom.sidebarMobileBackdrop.addEventListener('click', () => {
    dom.panelSoporte.classList.remove('sidebar-abierta-movil');
  });

  dom.navItems.forEach((btn) => {
    btn.addEventListener('click', () => {
      cambiarVista(btn.dataset.vista, {
        crmSubtab: btn.dataset.crmSubtabTarget || '',
        erpSubtab: btn.dataset.erpSubtabTarget || ''
      });
    });
  });

  document.getElementById('btn-crm-subtab-empresas')?.addEventListener('click', () => setTimeout(sincronizarSidebarActivo, 0));
  document.getElementById('btn-crm-subtab-solicitantes')?.addEventListener('click', () => setTimeout(sincronizarSidebarActivo, 0));
  dom.btnErpSubtabInventario?.addEventListener('click', () => setTimeout(sincronizarSidebarActivo, 0));
  dom.btnErpSubtabOt?.addEventListener('click', () => setTimeout(sincronizarSidebarActivo, 0));
  dom.btnErpSubtabCotizaciones?.addEventListener('click', () => setTimeout(sincronizarSidebarActivo, 0));

  // Búsqueda global + atajo Ctrl+K
  document.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
      if (!estadoPanel.autenticado) return;
      event.preventDefault();
      dom.globalSearch.focus();
      dom.globalSearch.select();
    } else if (event.key === 'Escape') {
      if (dom.modalRolPermisos && !dom.modalRolPermisos.classList.contains('oculto')) {
        cerrarModalRol();
        return;
      }
      if (controladorErpComercial.manejarEscape()) return;
      if (controladorCrm.manejarEscape()) return;
      if (!dom.drawerDetalle.classList.contains('oculto')) {
        cerrarDrawerDetalle();
      } else {
        controladorErp.cerrarDrawerEquipo();
      }
    }
  });

  dom.globalSearch.addEventListener('input', (event) => {
    estadoPanel.busquedaGlobal = event.target.value;
    if (estadoPanel.vistaActual === 'crm') {
      controladorCrm.renderizarCrm();
    } else if (estadoPanel.vistaActual === 'erp') {
      controladorErp.renderizarErp();
      controladorErpComercial.renderizarErpComercial();
    } else {
      renderizarTodo();
    }
  });

  dom.globalSearch.addEventListener('keydown', (event) => {
    if (
      event.key === 'Enter' &&
      estadoPanel.vistaActual !== 'tickets' &&
      estadoPanel.vistaActual !== 'crm' &&
      estadoPanel.vistaActual !== 'erp'
    ) {
      event.preventDefault();
      cambiarVista('tickets');
    }
  });

  // Exportación CSV desde Topbar o Tickets
  dom.btnTopbarExportCsv.addEventListener('click', exportarTicketsFiltradosCsv);
  dom.btnTicketsExportCsv.addEventListener('click', exportarTicketsFiltradosCsv);

  // Campana de Alertas en Vivo
  dom.btnTopbarAlertas?.addEventListener('click', (event) => {
    event.stopPropagation();
    if (!dom.popoverAlertasTopbar) return;
    const oculto = dom.popoverAlertasTopbar.classList.toggle('oculto');
    dom.btnTopbarAlertas.setAttribute('aria-expanded', oculto ? 'false' : 'true');
  });

  document.addEventListener('click', (event) => {
    if (
      dom.popoverAlertasTopbar &&
      !dom.popoverAlertasTopbar.classList.contains('oculto') &&
      !dom.popoverAlertasTopbar.contains(event.target) &&
      event.target !== dom.btnTopbarAlertas
    ) {
      dom.popoverAlertasTopbar.classList.add('oculto');
      dom.btnTopbarAlertas?.setAttribute('aria-expanded', 'false');
    }
  });

  dom.alertsPopoverList?.addEventListener('click', (event) => {
    const item = event.target.closest('[data-alert-modulo][data-alert-ref]');
    if (!item) return;
    const modulo = item.dataset.alertModulo;
    const refId = item.dataset.alertRef;
    dom.popoverAlertasTopbar?.classList.add('oculto');
    dom.btnTopbarAlertas?.setAttribute('aria-expanded', 'false');

    if (modulo === 'tickets') {
      cambiarVista('tickets');
      abrirDrawerDetalle(refId);
    } else if (modulo === 'cotizaciones') {
      cambiarVista('erp');
      controladorErpComercial.cambiarSubtab('cotizaciones');
      const cot = estadoPanel.cotizaciones.find((c) => (c.id || c.codigo) === refId);
      if (cot) controladorErpComercial.abrirModalCotizacion(cot);
    }
  });

  // Alerta SLA >24h
  dom.btnIrPendientesAlerta.addEventListener('click', () => {
    estadoPanel.alcanceTickets = 'vencidos';
    cambiarVista('tickets');
    renderizarTodo();
  });

  dom.alertaLista.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-alerta-ticket]');
    if (!btn) return;
    abrirDrawerDetalle(btn.dataset.alertaTicket);
  });

  // Filtros y Vista Dual en Tickets
  dom.ticketsScopeTabs.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-scope-tickets]');
    if (!btn) return;
    estadoPanel.alcanceTickets = btn.dataset.scopeTickets;
    renderizarTodo();
  });

  dom.btnVistaTabla.addEventListener('click', () => {
    estadoPanel.vistaTickets = 'tabla';
    renderizarTodo();
  });
  dom.btnVistaKanban.addEventListener('click', () => {
    estadoPanel.vistaTickets = 'kanban';
    renderizarTodo();
  });

  dom.filtroEtapa.addEventListener('change', (e) => {
    estadoPanel.filtroEtapa = e.target.value;
    renderizarTodo();
  });
  dom.filtroPrioridad.addEventListener('change', (e) => {
    estadoPanel.filtroPrioridad = e.target.value;
    renderizarTodo();
  });
  dom.filtroArea.addEventListener('change', (e) => {
    estadoPanel.filtroArea = e.target.value;
    renderizarTodo();
  });

  dom.ticketsTablaBody.addEventListener('click', manejarClickAccionesTicket);
  dom.ticketsKanbanWrap.addEventListener('click', manejarClickAccionesTicket);

  dom.ticketsKanbanWrap.addEventListener('change', (event) => {
    const select = event.target.closest('[data-kanban-select]');
    if (!select) return;
    moverTicketEtapaKanban(select.dataset.kanbanSelect, select.value);
  });

  // Drag & Drop Kanban
  let draggedTicketId = null;
  dom.ticketsKanbanWrap.addEventListener('dragstart', (event) => {
    const card = event.target.closest('[data-kanban-ticket]');
    if (!card) return;
    draggedTicketId = card.dataset.kanbanTicket;
    card.classList.add('dragging');
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', draggedTicketId);
    }
  });

  dom.ticketsKanbanWrap.addEventListener('dragend', (event) => {
    const card = event.target.closest('[data-kanban-ticket]');
    if (card) card.classList.remove('dragging');
    dom.ticketsKanbanWrap.querySelectorAll('.kanban-column.drag-over').forEach((c) => c.classList.remove('drag-over'));
    draggedTicketId = null;
  });

  dom.ticketsKanbanWrap.addEventListener('dragover', (event) => {
    const col = event.target.closest('[data-kanban-col]');
    if (!col) return;
    event.preventDefault();
    col.classList.add('drag-over');
  });

  dom.ticketsKanbanWrap.addEventListener('dragleave', (event) => {
    const col = event.target.closest('[data-kanban-col]');
    if (col && !col.contains(event.relatedTarget)) {
      col.classList.remove('drag-over');
    }
  });

  dom.ticketsKanbanWrap.addEventListener('drop', (event) => {
    const col = event.target.closest('[data-kanban-col]');
    if (!col) return;
    event.preventDefault();
    col.classList.remove('drag-over');
    const ticketId = draggedTicketId || event.dataTransfer?.getData('text/plain');
    if (ticketId) {
      moverTicketEtapaKanban(ticketId, col.dataset.kanbanCol);
    }
  });

  // Drawer Detalle
  dom.btnCerrarDrawer.addEventListener('click', cerrarDrawerDetalle);
  dom.drawerDetalle.addEventListener('click', (event) => {
    if (event.target === dom.drawerDetalle) {
      cerrarDrawerDetalle();
    }
  });
  dom.drawerActionButtons.addEventListener('click', manejarClickAccionesTicket);

  dom.drawerTicketClienteInfo?.addEventListener('click', async (event) => {
    const btnFicha = event.target.closest('[data-abrir-ficha-cliente]');
    if (btnFicha) {
      const clienteId = btnFicha.dataset.abrirFichaCliente;
      cerrarDrawerDetalle();
      controladorCrm.abrirDrawerCrm(clienteId);
      return;
    }

    const btnAsignar = event.target.closest('#btn-drawer-asignar-cliente');
    if (btnAsignar) {
      const ticket = estadoPanel.tickets.find((t) => t.ticket_id === estadoPanel.ticketDetalleId);
      const select = document.getElementById('drawer-select-cliente');
      if (!ticket || !select || !select.value) {
        mostrarFeedback(dom.drawerFeedback, 'error', 'Selecciona una empresa para asignar el solicitante.');
        return;
      }
      const cliente = estadoPanel.clientes.find((c) => (c.id || c.codigo) === select.value);
      if (!cliente) return;

      btnAsignar.disabled = true;
      try {
        await vincularUsuarioACliente({
          cliente,
          userId: ticket.user_id,
          clientesExistentes: estadoPanel.clientes
        });
        mostrarFeedback(
          dom.drawerFeedback,
          'success',
          `${ticket.user_id} vinculado a ${cliente.nombre} (${cliente.codigo}).`
        );
      } catch (error) {
        mostrarFeedback(dom.drawerFeedback, 'error', error.message || 'No se pudo asignar el cliente.');
      } finally {
        btnAsignar.disabled = false;
      }
    }
  });

  dom.drawerTicketEquipoInfo.addEventListener('click', async (event) => {
    const btnVerEquipo = event.target.closest('[data-ver-hoja-vida-equipo]');
    if (btnVerEquipo) {
      const equipoId = btnVerEquipo.dataset.verHojaVidaEquipo;
      cerrarDrawerDetalle();
      controladorErp.abrirDrawerEquipo(equipoId);
      return;
    }

    const btnVincular = event.target.closest('#btn-drawer-vincular-equipo');
    if (btnVincular) {
      const ticket = estadoPanel.tickets.find((t) => t.ticket_id === estadoPanel.ticketDetalleId);
      const select = document.getElementById('drawer-select-equipo');
      if (!ticket || !select) return;

      const equipoId = select.value;
      const equipo = equipoId
        ? estadoPanel.equipos.find((e) => (e.id || e.codigo) === equipoId) || null
        : null;

      btnVincular.disabled = true;
      try {
        await vincularEquipoATicket({ ticket, equipo });
        mostrarFeedback(
          dom.drawerFeedback,
          'success',
          equipo ? `Equipo ${equipo.codigo} vinculado al ticket.` : 'Equipo desvinculado del ticket.'
        );
      } catch (error) {
        mostrarFeedback(dom.drawerFeedback, 'error', error.message || 'No se pudo vincular el equipo.');
      } finally {
        btnVincular.disabled = false;
      }
    }
  });

  dom.btnTicketGenerarOt?.addEventListener('click', () => {
    const ticket = estadoPanel.tickets.find((t) => t.ticket_id === estadoPanel.ticketDetalleId);
    if (!ticket) return;
    const mapaUserCliente = construirMapaUsuarioACliente(estadoPanel.clientes);
    const cli = mapaUserCliente.get(String(ticket.user_id || '').trim().toUpperCase());
    cerrarDrawerDetalle();
    controladorErpComercial.abrirNuevaOtPrellenada({
      clienteId: cli ? (cli.id || cli.codigo) : '',
      clienteNombre: cli ? cli.nombre : `${ticket.nombre_apellido} (${ticket.area_trabajo})`,
      clienteRut: cli ? cli.rut : '',
      ticketId: ticket.ticket_id,
      equipoCodigo: ticket.equipoCodigo || '',
      tecnicoAsignado: ticket.tecnicoAsignado || '',
      diagnosticoYTrabajos: `${ticket.titulo}\n${ticket.descripcion || ''}`.trim()
    });
  });

  dom.btnDrawerAsignarTecnico?.addEventListener('click', async () => {
    const ticket = estadoPanel.tickets.find((t) => t.ticket_id === estadoPanel.ticketDetalleId);
    if (!ticket || !dom.drawerSelectTecnico) return;
    const tecnicoNombre = dom.drawerSelectTecnico.value;
    dom.btnDrawerAsignarTecnico.disabled = true;
    try {
      await asignarTecnicoATicket({ ticket, tecnicoNombre });
      mostrarFeedback(
        dom.drawerFeedback,
        'success',
        tecnicoNombre ? `Ticket asignado a ${tecnicoNombre}.` : 'Se quitó el técnico asignado del ticket.'
      );
    } catch (error) {
      mostrarFeedback(dom.drawerFeedback, 'error', error.message || 'No se pudo asignar el técnico.');
    } finally {
      dom.btnDrawerAsignarTecnico.disabled = false;
    }
  });

  dom.btnTicketCrearCotizacion?.addEventListener('click', () => {
    const ticket = estadoPanel.tickets.find((t) => t.ticket_id === estadoPanel.ticketDetalleId);
    if (!ticket) return;
    const mapaUserCliente = construirMapaUsuarioACliente(estadoPanel.clientes);
    const cli = mapaUserCliente.get(String(ticket.user_id || '').trim().toUpperCase());
    cerrarDrawerDetalle();
    controladorErpComercial.abrirNuevaCotizacionPrellenada({
      clienteId: cli ? (cli.id || cli.codigo) : '',
      clienteNombre: cli ? cli.nombre : `${ticket.nombre_apellido} (${ticket.area_trabajo})`,
      clienteRut: cli ? cli.rut : '',
      contactoNombre: cli?.contactoPrincipal?.nombre || ticket.nombre_apellido || '',
      contactoEmail: cli?.contactoPrincipal?.email || '',
      origenRef: ticket.ticket_id,
      items: [
        {
          descripcion: ticket.titulo,
          cantidad: 1,
          precioUnitario: 35000,
          descuentoPct: 0
        }
      ]
    });
  });

  dom.drawerSelectEtapa.addEventListener('change', (event) => {
    if (!estadoPanel.ticketDetalleId) return;
    moverTicketEtapaKanban(estadoPanel.ticketDetalleId, event.target.value);
  });

  dom.drawerTemplateChips.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-usar-plantilla]');
    if (!btn) return;
    const tpl = estadoPanel.plantillas.find((p) => p.id === btn.dataset.usarPlantilla);
    if (tpl) {
      dom.drawerComentarioInput.value = tpl.texto;
      dom.drawerComentarioInput.focus();
    }
  });

  dom.formDrawerComentario.addEventListener('submit', async (event) => {
    event.preventDefault();
    const ticket = estadoPanel.tickets.find((t) => t.ticket_id === estadoPanel.ticketDetalleId);
    if (!ticket) return;

    mostrarFeedback(dom.drawerFeedback, '', '');
    dom.btnDrawerComentar.disabled = true;
    try {
      await agregarComentarioTicket({ ticket, comentario: dom.drawerComentarioInput.value });
      dom.drawerComentarioInput.value = '';
      mostrarFeedback(dom.drawerFeedback, 'success', 'Actualización agregada al ticket.');
    } catch (error) {
      mostrarFeedback(dom.drawerFeedback, 'error', error.message || 'No se pudo guardar el comentario.');
    } finally {
      dom.btnDrawerComentar.disabled = false;
    }
  });

  dom.btnDrawerResolverConNota.addEventListener('click', async () => {
    const ticket = estadoPanel.tickets.find((t) => t.ticket_id === estadoPanel.ticketDetalleId);
    if (!ticket) return;
    const texto = dom.drawerComentarioInput.value.trim();
    if (!texto) {
      mostrarFeedback(dom.drawerFeedback, 'error', 'Escribe una nota o selecciona una plantilla para resolver.');
      return;
    }
    dom.btnDrawerResolverConNota.disabled = true;
    try {
      await cambiarEstadoTicketSoporte({
        ticket,
        nuevoEstado: ESTADOS_TICKET.RESUELTO,
        notaResolucion: texto
      });
      dom.drawerComentarioInput.value = '';
      mostrarFeedback(dom.drawerFeedback, 'success', 'Ticket marcado como Resuelto.');
    } catch (error) {
      mostrarFeedback(dom.drawerFeedback, 'error', error.message || 'No se pudo resolver el ticket.');
    } finally {
      dom.btnDrawerResolverConNota.disabled = false;
    }
  });

  // CRM / Clientes y Solicitantes delegados en controladorCrm

  // Configuración: Plantillas
  dom.formNuevaPlantilla.addEventListener('submit', (event) => {
    event.preventDefault();
    const titulo = dom.inputPlantillaTitulo.value.trim();
    const texto = dom.inputPlantillaTexto.value.trim();
    if (!titulo || !texto) {
      mostrarFeedback(dom.plantillasFeedback, 'error', 'Ingresa un título y texto para la plantilla.');
      return;
    }
    const actuales = obtenerPlantillasRespuesta();
    actuales.push({ id: `tpl-${Date.now()}`, titulo, texto });
    estadoPanel.plantillas = guardarPlantillasRespuesta(actuales);
    dom.formNuevaPlantilla.reset();
    mostrarFeedback(dom.plantillasFeedback, 'success', 'Plantilla guardada.');
    renderizarConfiguracion();
  });

  dom.listaPlantillasConfig.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-delete-tpl]');
    if (!btn) return;
    const filtradas = obtenerPlantillasRespuesta().filter((p) => p.id !== btn.dataset.deleteTpl);
    estadoPanel.plantillas = guardarPlantillasRespuesta(filtradas);
    renderizarConfiguracion();
  });

  dom.btnRestablecerPlantillas.addEventListener('click', () => {
    estadoPanel.plantillas = restablecerPlantillasPorDefecto();
    mostrarFeedback(dom.plantillasFeedback, 'success', 'Plantillas restauradas por defecto.');
    renderizarConfiguracion();
  });

  dom.formConfigEmpresa?.addEventListener('submit', async (event) => {
    event.preventDefault();
    mostrarFeedback(dom.empresaFeedback, '', '');
    dom.btnGuardarConfigEmpresa.disabled = true;
    dom.btnGuardarConfigEmpresa.textContent = 'Guardando...';
    try {
      const res = await guardarConfigEmpresa({
        nombre: dom.empNombre.value,
        rut: dom.empRut.value,
        giro: dom.empGiro.value,
        direccion: dom.empDireccion.value,
        telefono: dom.empTelefono.value,
        email: dom.empEmail.value,
        datosBancarios: dom.empDatosBancarios.value,
        piePagina: dom.empPiePagina.value
      });
      estadoPanel.empresa = res.empresa;
      mostrarFeedback(dom.empresaFeedback, 'success', 'Datos de empresa emisora guardados correctamente.');
    } catch (err) {
      mostrarFeedback(dom.empresaFeedback, 'error', err.message || 'No se pudieron guardar los datos de empresa.');
    } finally {
      dom.btnGuardarConfigEmpresa.disabled = false;
      dom.btnGuardarConfigEmpresa.textContent = 'Guardar Datos de Empresa';
    }
  });

  // Usuarios, Técnicos y Permisos
  dom.btnIrSolicitantesDesdeAccesos?.addEventListener('click', () => {
    cambiarVista('crm', { crmSubtab: 'solicitantes' });
  });

  dom.btnNuevoRol?.addEventListener('click', () => abrirModalRol(null));
  dom.formModalRol?.addEventListener('submit', manejarGuardarRol);
  dom.btnCerrarModalRol?.addEventListener('click', cerrarModalRol);
  dom.btnCancelarModalRol?.addEventListener('click', cerrarModalRol);

  dom.listaRolesPermisos?.addEventListener('click', async (event) => {
    const sesion = getSesionEfectiva();
    const btnEdit = event.target.closest('[data-editar-rol]');
    if (btnEdit) {
      const rol = estadoPanel.roles.find((r) => r.id === btnEdit.dataset.editarRol);
      if (rol) abrirModalRol(rol);
      return;
    }

    const btnSim = event.target.closest('[data-simular-rol]');
    if (btnSim && estadoPanel.sesion?.tipo === 'superadmin') {
      const rol = estadoPanel.roles.find((r) => r.id === btnSim.dataset.simularRol);
      if (!rol) return;
      estadoPanel.simulacionRol = {
        tipo: 'rol',
        id: rol.id,
        nombre: rol.nombre,
        permisos: { ...rol.permisos }
      };
      aplicarPermisosUI();
      renderizarTodo();
      return;
    }

    const btnToggle = event.target.closest('[data-toggle-rol]');
    if (btnToggle && tienePermiso(sesion, 'admin_usuarios')) {
      const idRol = btnToggle.dataset.toggleRol;
      const nuevaLista = estadoPanel.roles.map((r) =>
        r.id === idRol ? { ...r, activo: r.activo === false } : r
      );
      btnToggle.disabled = true;
      try {
        const res = await guardarRoles(nuevaLista);
        estadoPanel.roles = res.roles;
        poblarSelectorPerfilesAcceso(estadoPanel.roles);
        renderizarAccesos();
        mostrarFeedback(dom.rolesFeedback, 'success', 'Estado del perfil actualizado.');
      } catch (err) {
        mostrarFeedback(dom.rolesFeedback, 'error', err.message || 'No se pudo actualizar el perfil.');
        btnToggle.disabled = false;
      }
      return;
    }

    const btnDel = event.target.closest('[data-eliminar-rol]');
    if (btnDel && tienePermiso(sesion, 'admin_usuarios') && tienePermiso(sesion, 'admin_eliminar')) {
      const idRol = btnDel.dataset.eliminarRol;
      const rol = estadoPanel.roles.find((r) => r.id === idRol);
      if (!rol) return;
      if (!window.confirm(`¿Eliminar definitivamente el perfil "${rol.nombre}" (${rol.id})?`)) return;
      const nuevaLista = estadoPanel.roles.filter((r) => r.id !== idRol);
      btnDel.disabled = true;
      try {
        const res = await guardarRoles(nuevaLista);
        estadoPanel.roles = res.roles;
        poblarSelectorPerfilesAcceso(estadoPanel.roles);
        renderizarAccesos();
        mostrarFeedback(dom.rolesFeedback, 'success', `Perfil ${rol.nombre} eliminado.`);
      } catch (err) {
        mostrarFeedback(dom.rolesFeedback, 'error', err.message || 'No se pudo eliminar el perfil.');
        btnDel.disabled = false;
      }
    }
  });

  // Administración: Equipo Técnico / Operadores
  dom.formNuevoTecnico?.addEventListener('submit', async (event) => {
    event.preventDefault();
    mostrarFeedback(dom.tecnicosFeedback, '', '');
    if (!tienePermiso(getSesionEfectiva(), 'admin_usuarios')) {
      mostrarFeedback(dom.tecnicosFeedback, 'error', 'No tienes permiso para agregar técnicos.');
      return;
    }
    const val = validarDatosTecnico({
      nombre: dom.tecNombre.value,
      especialidad: dom.tecEspecialidad.value,
      estado: dom.tecEstado.value
    });
    if (!val.valido) {
      mostrarFeedback(dom.tecnicosFeedback, 'error', val.errores.join(' '));
      return;
    }

    const existe = estadoPanel.tecnicos.some(
      (t) => t.nombre.toLowerCase() === val.datosLimpios.nombre.toLowerCase()
    );
    if (existe) {
      mostrarFeedback(dom.tecnicosFeedback, 'error', 'Ya existe un técnico registrado con ese nombre.');
      return;
    }

    const nuevaLista = [
      ...estadoPanel.tecnicos,
      {
        id: generarCodigoTecnico(estadoPanel.tecnicos),
        ...val.datosLimpios
      }
    ];

    dom.btnAgregarTecnico.disabled = true;
    try {
      const res = await guardarConfigEquipoTecnico(nuevaLista);
      estadoPanel.tecnicos = res.tecnicos;
      dom.formNuevoTecnico.reset();
      renderizarAccesos();
      mostrarFeedback(dom.tecnicosFeedback, 'success', `Técnico ${val.datosLimpios.nombre} agregado al equipo.`);
    } catch (err) {
      mostrarFeedback(dom.tecnicosFeedback, 'error', err.message || 'No se pudo guardar el técnico.');
    } finally {
      dom.btnAgregarTecnico.disabled = false;
    }
  });

  dom.listaTecnicosConfig?.addEventListener('click', async (event) => {
    const sesion = getSesionEfectiva();
    const btnToggle = event.target.closest('[data-toggle-tecnico]');
    if (btnToggle && tienePermiso(sesion, 'admin_usuarios')) {
      const idTec = btnToggle.dataset.toggleTecnico;
      const nuevaLista = estadoPanel.tecnicos.map((t) =>
        t.id === idTec
          ? {
              ...t,
              estado: t.estado === ESTADOS_TECNICO.ACTIVO ? ESTADOS_TECNICO.INACTIVO : ESTADOS_TECNICO.ACTIVO
            }
          : t
      );

      btnToggle.disabled = true;
      try {
        const res = await guardarConfigEquipoTecnico(nuevaLista);
        estadoPanel.tecnicos = res.tecnicos;
        renderizarAccesos();
        mostrarFeedback(dom.tecnicosFeedback, 'success', 'Estado del técnico actualizado.');
      } catch (err) {
        mostrarFeedback(dom.tecnicosFeedback, 'error', err.message || 'No se pudo actualizar el estado.');
        btnToggle.disabled = false;
      }
      return;
    }

    const btnDelete = event.target.closest('[data-delete-tecnico]');
    if (btnDelete && tienePermiso(sesion, 'admin_usuarios') && tienePermiso(sesion, 'admin_eliminar')) {
      const idTec = btnDelete.dataset.deleteTecnico;
      const tec = estadoPanel.tecnicos.find((t) => t.id === idTec);
      if (!tec) return;
      const confirmado = window.confirm(
        `¿Eliminar definitivamente al técnico ${tec.nombre} (${tec.id})? Los tickets y OTs históricas conservarán su nombre en texto.`
      );
      if (!confirmado) return;

      const nuevaLista = estadoPanel.tecnicos.filter((t) => t.id !== idTec);
      btnDelete.disabled = true;
      try {
        const res = await guardarConfigEquipoTecnico(nuevaLista);
        estadoPanel.tecnicos = res.tecnicos;
        renderizarAccesos();
        mostrarFeedback(dom.tecnicosFeedback, 'success', `Técnico ${tec.nombre} eliminado definitivamente.`);
      } catch (err) {
        mostrarFeedback(dom.tecnicosFeedback, 'error', err.message || 'No se pudo eliminar el técnico.');
        btnDelete.disabled = false;
      }
    }
  });

  // Configuración: Respaldo y Portabilidad JSON
  dom.btnExportarBackupJson?.addEventListener('click', () => {
    const backup = construirBackupJson(estadoPanel, new Date());
    const fechaClave = obtenerClaveDiaSantiago(new Date());
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const enlace = document.createElement('a');
    enlace.href = url;
    enlace.download = `backup-erp-${fechaClave}.json`;
    document.body.appendChild(enlace);
    enlace.click();
    document.body.removeChild(enlace);
    URL.revokeObjectURL(url);
    mostrarFeedback(dom.backupFeedback, 'success', `Backup exportado: backup-erp-${fechaClave}.json.`);
  });

  dom.btnRestaurarBackupJson?.addEventListener('click', async () => {
    mostrarFeedback(dom.backupFeedback, '', '');
    const archivo = dom.inputRestaurarBackup?.files?.[0];
    if (!archivo) {
      mostrarFeedback(dom.backupFeedback, 'error', 'Selecciona primero un archivo .json de respaldo.');
      return;
    }

    dom.btnRestaurarBackupJson.disabled = true;
    dom.btnRestaurarBackupJson.textContent = 'Restaurando...';
    try {
      const texto = await archivo.text();
      const res = await restaurarBackupCompleto(texto);
      const r = res.restaurados;
      mostrarFeedback(
        dom.backupFeedback,
        'success',
        `Respaldo restaurado (${r.tickets} tickets, ${r.clientes} clientes, ${r.equipos} equipos, ${r.ordenes_trabajo} OT, ${r.cotizaciones} cotizaciones${res.omitidos ? `, ${res.omitidos} omitidos` : ''}).`
      );
      dom.inputRestaurarBackup.value = '';
    } catch (err) {
      mostrarFeedback(dom.backupFeedback, 'error', err.message || 'El archivo de respaldo no es válido.');
    } finally {
      dom.btnRestaurarBackupJson.disabled = false;
      dom.btnRestaurarBackupJson.textContent = 'Restaurar Backup (.json)';
    }
  });

  // Modal Estado
  dom.modalEstadoTemplates.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-modal-plantilla]');
    if (!btn) return;
    const tpl = estadoPanel.plantillas.find((p) => p.id === btn.dataset.modalPlantilla);
    if (tpl) {
      dom.inputNotaResolucion.value = tpl.texto;
      dom.inputNotaResolucion.focus();
    }
  });
  dom.formModalEstado.addEventListener('submit', manejarConfirmarEstado);
  dom.btnCerrarModalEstado.addEventListener('click', cerrarModalEstado);
  dom.btnCancelarModalEstado.addEventListener('click', cerrarModalEstado);

  // Modal Extensión
  dom.formModalExtension.addEventListener('submit', manejarConfirmarExtension);
  dom.btnCerrarModalExtension.addEventListener('click', cerrarModalExtension);
  dom.btnCancelarModalExtension.addEventListener('click', cerrarModalExtension);
  dom.inputExtHoras.addEventListener('input', () => {
    estadoPanel.modalExtension.alTopeSeleccionado = false;
    actualizarPreviewExtension();
  });

  dom.quickExtButtons.addEventListener('click', (event) => {
    const ticket = estadoPanel.modalExtension.ticket;
    if (!ticket) return;

    const btnHoras = event.target.closest('[data-quick-horas]');
    if (btnHoras) {
      estadoPanel.modalExtension.alTopeSeleccionado = false;
      dom.inputExtHoras.value = btnHoras.dataset.quickHoras;
      actualizarPreviewExtension();
      return;
    }

    const btnTope = event.target.closest('[data-quick-tope]');
    if (btnTope) {
      estadoPanel.modalExtension.alTopeSeleccionado = true;
      const evalPlazo = evaluarEstadoPlazoTicket(ticket, new Date());
      const horasMax = Math.floor(evalPlazo.horasExtensionDisponibles * 100) / 100;
      dom.inputExtHoras.value = String(horasMax);
      actualizarPreviewExtension();
    }
  });

  // Modal Clave Usuario & Admin
  dom.btnGenerarClaveTemp.addEventListener('click', () => {
    const clave = generarClaveTemporalLegible();
    dom.inputUserPass.value = clave;
    dom.inputUserPassConfirm.value = clave;
    mostrarFeedback(
      dom.feedbackModalClaveUsuario,
      'info',
      `Clave temporal generada: ${clave}.`
    );
  });
  dom.formModalClaveUsuario.addEventListener('submit', manejarConfirmarClaveUsuario);
  dom.btnCerrarModalClaveUsuario.addEventListener('click', cerrarModalClaveUsuario);
  dom.btnCancelarModalClaveUsuario.addEventListener('click', cerrarModalClaveUsuario);

  dom.formModalClaveAdmin.addEventListener('submit', manejarConfirmarClaveAdmin);
  dom.btnCerrarModalClaveAdmin.addEventListener('click', cerrarModalClaveAdmin);
  dom.btnCancelarModalClaveAdmin.addEventListener('click', cerrarModalClaveAdmin);

  window.addEventListener('online', actualizarIndicadorConexion);
  window.addEventListener('offline', actualizarIndicadorConexion);

  controladorCrm.enlazarEventosCrm();
  controladorErp.enlazarEventosErp();
  controladorErpComercial.enlazarEventos();
}

async function inicializarSoporte() {
  if ('serviceWorker' in navigator && window.location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
  capturarElementos();
  enlazarEventos();

  const [estadoAdmin, rolesDisponibles] = await Promise.all([
    obtenerEstadoPasswordAdmin(),
    obtenerRolesDisponibles()
  ]);
  estadoPanel.roles = rolesDisponibles;
  poblarSelectorPerfilesAcceso(rolesDisponibles);

  if (estadoAdmin.usaClaveEjemplo) {
    dom.hintEjemplo.classList.remove('oculto');
    dom.hintEjemplo.textContent =
      `Clave inicial por defecto: ${estadoAdmin.claveEjemplo}. Puedes personalizarla en Configuración.`;
  }

  const sesionGuardada = sessionStorage.getItem(CLAVE_SESION_SOPORTE);
  if (sesionGuardada) {
    let sesionParsed = null;
    if (sesionGuardada === '1') {
      sesionParsed = crearSesionSuperAdmin();
    } else {
      try {
        sesionParsed = JSON.parse(sesionGuardada);
      } catch {
        sesionParsed = null;
      }
    }
    if (sesionParsed && sesionParsed.permisos) {
      await iniciarPanelSoporte(sesionParsed);
      return;
    }
  }
  dom.inputClave.focus();
}

document.addEventListener('DOMContentLoaded', inicializarSoporte);
