/**
 * Controlador modular de la vista Clientes (CRM):
 * - 4 KPIs en tiempo real (Clientes Activos, Con Contrato Mensual, En Garantía, Solicitantes sin empresa)
 * - Subtabs: Empresas / Clientes (CRM) y Solicitantes (USR-XXXXXX)
 * - Buscador instantáneo, filtros por tipoServicio y estado, y Exportación CSV
 * - Modal de Alta / Edición con formateo automático de RUT chileno y vinculación múltiple de USR-XXXXXX
 * - Drawer lateral Ficha 360° con 4 pestañas: Resumen y Contacto, Equipos Asociados, Historial de Tickets y Bitácora
 * - Modal rápido para crear ticket directamente para un cliente desde su Ficha 360°
 */

import { ESTADOS_COTIZACION, formatearClp } from '../erp/erpRules.js';
import {
  ESTADOS_TICKET,
  obtenerClaveDiaSantiago,
  obtenerEtapaOperativaTicket,
  obtenerEtiquetaEstadoTicket
} from '../tickets/ticketRules.js';
import { crearTicket } from '../tickets/ticketService.js';
import {
  ESTADOS_CLIENTE_CRM,
  ESTADOS_CLIENTE_VALIDOS,
  TIPOS_BITACORA_CRM,
  TIPOS_SERVICIO_CRM,
  calcularMetricasCrm,
  construirMapaUsuarioACliente,
  formatearRutChileno,
  generarCsvClientes,
  validarRutChileno
} from './crmRules.js';
import {
  agregarNotaBitacoraCliente,
  desvincularUsuarioDeCliente,
  editarCliente,
  registrarCliente,
  vincularUsuarioACliente
} from './crmService.js';

const CLASE_ESTADO_CLIENTE = Object.freeze({
  [ESTADOS_CLIENTE_CRM.ACTIVO]: 'badge-crm-activo',
  [ESTADOS_CLIENTE_CRM.EN_GARANTIA]: 'badge-crm-garantia',
  [ESTADOS_CLIENTE_CRM.SUSPENDIDO]: 'badge-crm-suspendido'
});

export function crearControladorCrm({
  getState,
  escaparHtml,
  formatearFechaSantiago,
  mostrarFeedback,
  construirBadgeSla,
  onCambiarAVistaCrm,
  onAbrirTicket,
  onAbrirEquipo,
  onAbrirModalClaveUsuario,
  onToggleEstadoUsuario,
  onEliminarUsuario,
  getPermisos,
  onNuevaOtCliente,
  onNuevaCotizacionCliente,
  onEditarOt,
  onEditarCotizacion,
  onPdfOt,
  onPdfCotizacion
}) {
  const crmDom = {};
  const crmEstado = {
    subtab: 'empresas', // 'empresas' | 'solicitantes'
    busqueda: '',
    filtroServicio: 'todos',
    filtroEstado: 'todos',
    busquedaUsuarioNombre: '',
    busquedaUsuarioArea: '',
    filtroUsuarioEstado: 'todos',
    clienteDetalleId: null,
    fichaTab: 'resumen', // 'resumen' | 'equipos' | 'tickets' | 'bitacora'
    modalEditandoCliente: null,
    modalUsuariosSeleccionados: new Set(),
    modalTicketCliente: null
  };

  function puedeCrmEditar() {
    if (typeof getPermisos !== 'function') return true;
    const perms = getPermisos();
    return Boolean(perms?.crm_editar);
  }

  function puedeGestionarUsuarios() {
    if (typeof getPermisos !== 'function') return true;
    const perms = getPermisos();
    return Boolean(perms?.admin_usuarios);
  }

  function puedeEliminarRegistros() {
    if (typeof getPermisos !== 'function') return true;
    const perms = getPermisos();
    return Boolean(perms?.admin_eliminar);
  }

  function capturarElementosCrm() {
    crmDom.badgeNavClientes = document.getElementById('badge-nav-usuarios');
    crmDom.resumenGrid = document.getElementById('crm-resumen-grid');

    // Subtabs
    crmDom.subtabEmpresasBtn = document.getElementById('btn-crm-subtab-empresas');
    crmDom.subtabSolicitantesBtn = document.getElementById('btn-crm-subtab-solicitantes');
    crmDom.panelEmpresas = document.getElementById('crm-panel-empresas');
    crmDom.panelSolicitantes = document.getElementById('crm-panel-solicitantes');

    // Vista Clientes
    crmDom.buscar = document.getElementById('crm-buscar');
    crmDom.filtroServicio = document.getElementById('crm-filtro-servicio');
    crmDom.filtroEstado = document.getElementById('crm-filtro-estado');
    crmDom.btnNuevoCliente = document.getElementById('btn-crm-nuevo-cliente');
    crmDom.btnExportCsv = document.getElementById('btn-crm-export-csv');
    crmDom.resultadosCount = document.getElementById('crm-resultados-count');
    crmDom.feedback = document.getElementById('crm-feedback');
    crmDom.tablaBody = document.getElementById('crm-tabla-body');

    // Vista Directorio Solicitantes (USR)
    crmDom.buscarUsuarioNombre = document.getElementById('usuarios-buscar-nombre');
    crmDom.buscarUsuarioArea = document.getElementById('usuarios-buscar-area');
    crmDom.filtroUsuarioEstado = document.getElementById('usuarios-filtro-estado');
    crmDom.feedbackUsuarios = document.getElementById('usuarios-feedback');
    crmDom.listaUsuarios = document.getElementById('lista-usuarios-soporte');

    // Drawer Ficha 360°
    crmDom.drawer = document.getElementById('drawer-cliente-360');
    crmDom.btnCerrarDrawer = document.getElementById('btn-cerrar-drawer-cliente');
    crmDom.drawerCodigo = document.getElementById('drawer-cliente-codigo');
    crmDom.drawerTitulo = document.getElementById('drawer-cliente-titulo');
    crmDom.drawerBadges = document.getElementById('drawer-cliente-badges');
    crmDom.drawerTabBtns = document.querySelectorAll('[data-crm-360-tab]');
    crmDom.drawerBody = document.getElementById('drawer-cliente-body');
    crmDom.drawerFeedback = document.getElementById('drawer-cliente-feedback');

    // Modal Alta / Edición Cliente
    crmDom.modalForm = document.getElementById('modal-cliente-form');
    crmDom.modalFormTitulo = document.getElementById('modal-cliente-form-titulo');
    crmDom.formCliente = document.getElementById('form-modal-cliente');
    crmDom.inputNombre = document.getElementById('cli-nombre');
    crmDom.inputRut = document.getElementById('cli-rut');
    crmDom.rutEstadoHint = document.getElementById('cli-rut-hint');
    crmDom.selectServicio = document.getElementById('cli-tipo-servicio');
    crmDom.selectEstado = document.getElementById('cli-estado');
    crmDom.inputContactoNombre = document.getElementById('cli-contacto-nombre');
    crmDom.inputContactoCargo = document.getElementById('cli-contacto-cargo');
    crmDom.inputContactoTelefono = document.getElementById('cli-contacto-telefono');
    crmDom.inputContactoEmail = document.getElementById('cli-contacto-email');
    crmDom.inputCiudad = document.getElementById('cli-ciudad');
    crmDom.inputDireccion = document.getElementById('cli-direccion');
    crmDom.inputReferencia = document.getElementById('cli-referencia');
    crmDom.usersChecklist = document.getElementById('cli-usuarios-checklist');
    crmDom.feedbackModalCliente = document.getElementById('modal-cliente-feedback');
    crmDom.btnConfirmarCliente = document.getElementById('btn-confirmar-modal-cliente');
    crmDom.btnCerrarModalCliente = document.getElementById('btn-cerrar-modal-cliente');
    crmDom.btnCancelarModalCliente = document.getElementById('btn-cancelar-modal-cliente');

    // Modal Crear Ticket para Cliente
    crmDom.modalTicket = document.getElementById('modal-ticket-cliente');
    crmDom.modalTicketInfo = document.getElementById('modal-ticket-cliente-info');
    crmDom.formTicket = document.getElementById('form-modal-ticket-cliente');
    crmDom.selectTicketUsuario = document.getElementById('tck-cli-usuario');
    crmDom.selectTicketPrioridad = document.getElementById('tck-cli-prioridad');
    crmDom.selectTicketEquipo = document.getElementById('tck-cli-equipo');
    crmDom.inputTicketTitulo = document.getElementById('tck-cli-titulo');
    crmDom.inputTicketDesc = document.getElementById('tck-cli-desc');
    crmDom.feedbackModalTicket = document.getElementById('modal-ticket-cliente-feedback');
    crmDom.btnConfirmarTicket = document.getElementById('btn-confirmar-ticket-cliente');
    crmDom.btnCerrarModalTicket = document.getElementById('btn-cerrar-modal-ticket-cliente');
    crmDom.btnCancelarModalTicket = document.getElementById('btn-cancelar-modal-ticket-cliente');
  }

  function calcularStatsPorCliente() {
    const { clientes = [], equipos = [], tickets = [], cotizaciones = [] } = getState();
    const mapa = {};
    const userToClienteId = new Map();
    const rutToClienteId = new Map();

    for (const cli of clientes) {
      const idCli = cli.id || cli.codigo;
      mapa[idCli] = {
        equipos: 0,
        ticketsAbiertos: 0,
        ticketsTotales: 0,
        cotizacionesAprobadasCount: 0,
        cotizacionesAprobadasTotal: 0,
        cotizacionesFacturadasTotal: 0
      };
      if (cli.rut) {
        rutToClienteId.set(String(cli.rut).trim().toUpperCase(), idCli);
      }
      const vinculados = Array.isArray(cli.usuariosVinculados) ? cli.usuariosVinculados : [];
      for (const u of vinculados) {
        const cod = String(u || '').trim().toUpperCase();
        if (cod && !userToClienteId.has(cod)) {
          userToClienteId.set(cod, idCli);
        }
      }
    }

    for (const eq of equipos) {
      const cod = String(eq?.asignadoA?.codigoUsuario || '').trim().toUpperCase();
      const idCli = cod ? userToClienteId.get(cod) : null;
      if (idCli && mapa[idCli]) {
        mapa[idCli].equipos += 1;
      }
    }

    for (const t of tickets) {
      const cod = String(t?.user_id || '').trim().toUpperCase();
      const idCli = cod ? userToClienteId.get(cod) : null;
      if (idCli && mapa[idCli]) {
        mapa[idCli].ticketsTotales += 1;
        if (t?.estado === ESTADOS_TICKET.PENDIENTE) {
          mapa[idCli].ticketsAbiertos += 1;
        }
      }
    }

    for (const cot of cotizaciones) {
      const idDirecto = cot?.clienteId && mapa[cot.clienteId] ? cot.clienteId : null;
      const idPorRut = !idDirecto && cot?.clienteRut
        ? rutToClienteId.get(String(cot.clienteRut).trim().toUpperCase())
        : null;
      const idCli = idDirecto || idPorRut;
      if (!idCli || !mapa[idCli]) continue;

      const totalBruto = Number(cot?.totalBruto || 0);
      if (cot.estado === ESTADOS_COTIZACION.APROBADA || cot.estado === ESTADOS_COTIZACION.FACTURADA) {
        mapa[idCli].cotizacionesAprobadasCount += 1;
        mapa[idCli].cotizacionesAprobadasTotal += totalBruto;
      }
      if (cot.estado === ESTADOS_COTIZACION.FACTURADA) {
        mapa[idCli].cotizacionesFacturadasTotal += totalBruto;
      }
    }

    return mapa;
  }

  function obtenerClientesFiltrados() {
    const { clientes = [], busquedaGlobal = '' } = getState();
    const texto = (crmEstado.busqueda || busquedaGlobal || '').trim().toLowerCase();

    return clientes.filter((cli) => {
      if (crmEstado.filtroServicio !== 'todos' && cli.tipoServicio !== crmEstado.filtroServicio) {
        return false;
      }
      if (crmEstado.filtroEstado !== 'todos' && cli.estado !== crmEstado.filtroEstado) {
        return false;
      }
      if (texto) {
        const usuariosTxt = Array.isArray(cli.usuariosVinculados) ? cli.usuariosVinculados.join(' ') : '';
        const pajar = [
          cli.codigo,
          cli.nombre,
          cli.rut,
          cli.tipoServicio,
          cli.estado,
          cli.contactoPrincipal?.nombre,
          cli.contactoPrincipal?.email,
          cli.ubicacion?.ciudad,
          cli.ubicacion?.direccion,
          usuariosTxt
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!pajar.includes(texto)) return false;
      }
      return true;
    });
  }

  function renderizarKpis() {
    if (!crmDom.resumenGrid) return;
    const { clientes = [], usuarios = [] } = getState();
    const metricas = calcularMetricasCrm(clientes, usuarios);

    if (crmDom.badgeNavClientes) {
      crmDom.badgeNavClientes.textContent = String(metricas.totalClientes);
    }

    crmDom.resumenGrid.innerHTML = `
      <article class="metric-card metric-success" data-crm-kpi="activos">
        <div class="metric-label">Clientes Activos</div>
        <div class="metric-value">${metricas.clientesActivos}</div>
        <div class="metric-sub">Total cartera CRM: ${metricas.totalClientes}</div>
      </article>
      <article class="metric-card" data-crm-kpi="contrato-mensual">
        <div class="metric-label">Con Contrato Mensual</div>
        <div class="metric-value">${metricas.conContratoMensual}</div>
        <div class="metric-sub">Cuentas con soporte recurrente</div>
      </article>
      <article class="metric-card" data-crm-kpi="en-garantia">
        <div class="metric-label">En Garantía</div>
        <div class="metric-value">${metricas.enGarantia}</div>
        <div class="metric-sub">Proyectos / garantía 30 días</div>
      </article>
      <article class="metric-card ${metricas.solicitantesSinEmpresa > 0 ? 'metric-danger' : ''}" data-crm-kpi="sin-empresa">
        <div class="metric-label">Solicitantes Sin Empresa</div>
        <div class="metric-value">${metricas.solicitantesSinEmpresa}</div>
        <div class="metric-sub">Códigos USR-XXXXXX sin vincular</div>
      </article>
    `;
  }

  function renderizarTablaClientes() {
    if (!crmDom.tablaBody) return;
    const { clientes = [] } = getState();
    const filtrados = obtenerClientesFiltrados();
    const stats = calcularStatsPorCliente();

    if (crmDom.resultadosCount) {
      crmDom.resultadosCount.textContent = `${filtrados.length} cliente(s)`;
    }

    if (!filtrados.length) {
      crmDom.tablaBody.innerHTML = `
        <tr>
          <td colspan="7" style="text-align: center; padding: 36px 16px; color: var(--text-muted);">
            ${clientes.length === 0
              ? 'No hay clientes registrados aún. Haz clic en "+ Nuevo Cliente" para crear tu cartera CRM.'
              : 'No hay clientes que coincidan con los filtros seleccionados.'}
          </td>
        </tr>
      `;
      return;
    }

    crmDom.tablaBody.innerHTML = filtrados
      .map((cli) => {
        const idCli = cli.id || cli.codigo;
        const st = stats[idCli] || { equipos: 0, ticketsAbiertos: 0, ticketsTotales: 0 };
        const claseEstado = CLASE_ESTADO_CLIENTE[cli.estado] || 'badge-etapa-nulo';
        const vinculados = Array.isArray(cli.usuariosVinculados) ? cli.usuariosVinculados : [];

        const previewUsuarios = vinculados.length
          ? `<strong>${vinculados.length} contacto(s)</strong>
             <span class="table-sub">${vinculados.slice(0, 2).map((u) => `<code>${escaparHtml(u)}</code>`).join(' ')}${vinculados.length > 2 ? ` +${vinculados.length - 2}` : ''}</span>`
          : '<span class="table-sub">Sin USR vinculado</span>';

        const ubicacionTxt = cli.ubicacion?.ciudad || cli.ubicacion?.direccion
          ? `<strong>${escaparHtml(cli.ubicacion.ciudad || 'Sin ciudad')}</strong>
             <span class="table-sub">${escaparHtml(cli.ubicacion.direccion || cli.ubicacion.referenciaTerreno || '—')}</span>`
          : '<span class="table-sub">Sin ubicación</span>';

        const resumenComercial = st.cotizacionesAprobadasCount > 0
          ? `<span class="table-sub">💼 ${st.cotizacionesAprobadasCount} aprob./fact. · ${escaparHtml(formatearClp(st.cotizacionesAprobadasTotal))}</span>`
          : '';

        return `
          <tr data-open-cliente="${escaparHtml(idCli)}">
            <td>
              <span class="equipment-code-pill">${escaparHtml(cli.codigo)}</span>
              <strong style="display: block; margin-top: 4px;">${escaparHtml(cli.nombre)}</strong>
              <span class="table-sub">RUT: <code>${escaparHtml(cli.rut || '—')}</code></span>
            </td>
            <td>
              <div style="display: flex; flex-direction: column; align-items: flex-start; gap: 4px;">
                <span class="badge badge-crm-servicio">${escaparHtml(cli.tipoServicio)}</span>
                <span class="badge ${claseEstado}">${escaparHtml(cli.estado)}</span>
                ${resumenComercial}
              </div>
            </td>
            <td>${ubicacionTxt}</td>
            <td>${previewUsuarios}</td>
            <td><strong>${st.equipos}</strong></td>
            <td>
              <strong>${st.ticketsAbiertos}</strong> abiertos
              <span class="table-sub">${st.ticketsTotales} total(es)</span>
            </td>
            <td>
              <div class="table-actions-cell">
                <button type="button" class="btn-action btn-action-extender" data-open-cliente="${escaparHtml(idCli)}">
                  Ficha 360°
                </button>
                ${puedeCrmEditar() ? `
                  <button type="button" class="btn-action" data-crm-accion="editar" data-id="${escaparHtml(idCli)}">
                    Editar
                  </button>
                ` : ''}
              </div>
            </td>
          </tr>
        `;
      })
      .join('');
  }

  function renderizarDirectorioUsuarios() {
    if (!crmDom.listaUsuarios) return;
    const { usuarios = [], clientes = [], busquedaGlobal = '' } = getState();
    const mapaUserCliente = construirMapaUsuarioACliente(clientes);

    const filtroNombre = (crmEstado.busquedaUsuarioNombre || busquedaGlobal).trim().toLowerCase();
    const filtroArea = crmEstado.busquedaUsuarioArea.trim().toLowerCase();
    const filtroEstadoUsr = crmEstado.filtroUsuarioEstado || 'todos';
    const permiteGestion = puedeGestionarUsuarios();
    const permiteEliminar = puedeEliminarRegistros();

    const filtrados = usuarios.filter((u) => {
      const cli = mapaUserCliente.get(String(u.user_id || '').trim().toUpperCase());
      const matchNombre = !filtroNombre
        || String(u.nombre_apellido || '').toLowerCase().includes(filtroNombre)
        || String(u.user_id || '').toLowerCase().includes(filtroNombre)
        || String(u.area_trabajo || '').toLowerCase().includes(filtroNombre)
        || String(cli?.nombre || '').toLowerCase().includes(filtroNombre);
      const matchArea = !filtroArea
        || String(u.area_trabajo || '').toLowerCase().includes(filtroArea);
      let matchEstado = true;
      if (filtroEstadoUsr === 'activos') {
        matchEstado = !u.deshabilitado;
      } else if (filtroEstadoUsr === 'deshabilitados') {
        matchEstado = Boolean(u.deshabilitado);
      } else if (filtroEstadoUsr === 'sin_empresa') {
        matchEstado = !cli;
      }
      return matchNombre && matchArea && matchEstado;
    });

    if (!filtrados.length) {
      const msg = usuarios.length === 0
        ? 'Aún no hay solicitantes registrados.'
        : 'No hay solicitantes que coincidan con el filtro aplicado.';
      crmDom.listaUsuarios.innerHTML = `
        <div class="empty-state">
          <strong>Sin solicitantes encontrados</strong>
          <span>${escaparHtml(msg)}</span>
        </div>
      `;
      return;
    }

    crmDom.listaUsuarios.innerHTML = filtrados
      .map((u) => {
        const cod = String(u.user_id || '').trim().toUpperCase();
        const cli = mapaUserCliente.get(cod);
        const estaDeshabilitado = Boolean(u.deshabilitado);
        const estadoCuentaBadge = estaDeshabilitado
          ? '<span class="badge badge-estado-vencido">Deshabilitado</span>'
          : '<span class="badge badge-estado-resuelto">Habilitado</span>';
        const estadoClave = u.tiene_password
          ? '<span class="badge badge-etapa-abierto">Contraseña activa</span>'
          : '<span class="badge badge-estado-pendiente">Sin contraseña</span>';
        const badgeEmpresa = cli
          ? `<button type="button" class="template-chip" data-open-cliente="${escaparHtml(cli.id || cli.codigo)}">🏢 ${escaparHtml(cli.nombre)}</button>`
          : '<span class="badge badge-etapa-nulo">Sin empresa vinculada</span>';
        const ultimaClave = u.password_actualizada_en
          ? `<span><strong>Clave actualizada:</strong> ${escaparHtml(formatearFechaSantiago(u.password_actualizada_en))}</span>`
          : '';

        return `
          <article class="user-admin-card ${estaDeshabilitado ? 'user-card-disabled' : ''}" data-user-id="${escaparHtml(u.user_id)}">
            <div class="user-admin-info">
              <div style="display:flex; flex-wrap:wrap; align-items:center; gap:8px;">
                <span class="user-code">${escaparHtml(u.user_id)}</span>
                <span class="user-admin-name">${escaparHtml(u.nombre_apellido)}</span>
                ${estadoCuentaBadge}
                ${estadoClave}
                ${badgeEmpresa}
              </div>
              <div class="user-admin-meta">
                <span><strong>Área:</strong> ${escaparHtml(u.area_trabajo)}</span>
                <span><strong>Registrado:</strong> ${escaparHtml(formatearFechaSantiago(u.creado_en))}</span>
                ${ultimaClave}
              </div>
            </div>
            <div class="user-admin-actions">
              ${permiteGestion ? `
                <button
                  type="button"
                  class="btn-action btn-action-extender"
                  data-reset-user-id="${escaparHtml(u.user_id)}"
                >
                  Restablecer clave
                </button>
                <button
                  type="button"
                  class="btn-action ${estaDeshabilitado ? 'btn-action-resolver' : 'btn-action-rechazar'}"
                  data-toggle-user-id="${escaparHtml(u.user_id)}"
                  data-user-disabled="${estaDeshabilitado ? 'true' : 'false'}"
                >
                  ${estaDeshabilitado ? 'Habilitar' : 'Deshabilitar'}
                </button>
              ` : ''}
              ${permiteGestion && permiteEliminar ? `
                <button
                  type="button"
                  class="btn-action btn-action-rechazar"
                  data-delete-user-id="${escaparHtml(u.user_id)}"
                >
                  Eliminar
                </button>
              ` : ''}
            </div>
          </article>
        `;
      })
      .join('');
  }

  function renderizarDrawerCrm() {
    if (!crmEstado.clienteDetalleId || !crmDom.drawer || crmDom.drawer.classList.contains('oculto')) {
      return;
    }
    const { clientes = [], usuarios = [], equipos = [], tickets = [], ordenesTrabajo = [], cotizaciones = [] } = getState();
    const cliente = clientes.find(
      (c) => (c.id || c.codigo) === crmEstado.clienteDetalleId || c.codigo === crmEstado.clienteDetalleId
    );
    if (!cliente) {
      cerrarDrawerCrm();
      return;
    }

    const idCli = cliente.id || cliente.codigo;
    const claseEstado = CLASE_ESTADO_CLIENTE[cliente.estado] || 'badge-etapa-nulo';
    const vinculadosSet = new Set(
      (Array.isArray(cliente.usuariosVinculados) ? cliente.usuariosVinculados : []).map((u) =>
        String(u || '').trim().toUpperCase()
      )
    );
    const usuariosMap = new Map(
      usuarios.map((u) => [String(u.user_id || '').trim().toUpperCase(), u])
    );

    const equiposCliente = equipos.filter((eq) =>
      vinculadosSet.has(String(eq?.asignadoA?.codigoUsuario || '').trim().toUpperCase())
    );
    const ticketsCliente = tickets.filter((t) =>
      vinculadosSet.has(String(t?.user_id || '').trim().toUpperCase())
    );

    crmDom.drawerCodigo.textContent = cliente.codigo;
    crmDom.drawerTitulo.textContent = cliente.nombre;
    crmDom.drawerBadges.innerHTML = `
      <span class="badge badge-crm-servicio">${escaparHtml(cliente.tipoServicio)}</span>
      <span class="badge ${claseEstado}">${escaparHtml(cliente.estado)}</span>
      <span class="badge badge-etapa-abierto">RUT: ${escaparHtml(cliente.rut || '—')}</span>
    `;

    crmDom.drawerTabBtns.forEach((btn) => {
      btn.classList.toggle('activo', btn.getAttribute('data-crm-360-tab') === crmEstado.fichaTab);
    });

    if (crmEstado.fichaTab === 'resumen') {
      const usuariosVinculadosHtml = vinculadosSet.size
        ? Array.from(vinculadosSet)
            .map((cod) => {
              const u = usuariosMap.get(cod);
              return `
                <div class="crm-360-list-card">
                  <div>
                    <span class="user-code">${escaparHtml(cod)}</span>
                    <strong style="margin-left: 6px;">${escaparHtml(u?.nombre_apellido || 'Usuario registrado')}</strong>
                    <span class="table-sub">${escaparHtml(u?.area_trabajo || 'Sin área')}</span>
                  </div>
                  <button
                    type="button"
                    class="btn-action"
                    data-crm-desvincular-usr="${escaparHtml(cod)}"
                  >
                    Desvincular
                  </button>
                </div>
              `;
            })
            .join('')
        : '<span class="field-hint">No hay usuarios USR-XXXXXX vinculados a esta cuenta todavía.</span>';

      const mapaUserCliente = construirMapaUsuarioACliente(clientes);
      const opcionesVincular = usuarios
        .filter((u) => !vinculadosSet.has(String(u.user_id || '').trim().toUpperCase()))
        .map((u) => {
          const cod = String(u.user_id || '').trim().toUpperCase();
          const otro = mapaUserCliente.get(cod);
          const sufijo = otro ? ` · Actual: ${otro.nombre}` : ' · Sin empresa';
          return `<option value="${escaparHtml(cod)}">${escaparHtml(cod)} · ${escaparHtml(u.nombre_apellido)}${escaparHtml(sufijo)}</option>`;
        })
        .join('');

      const statsCli = calcularStatsPorCliente()[idCli] || {
        cotizacionesAprobadasCount: 0,
        cotizacionesAprobadasTotal: 0,
        cotizacionesFacturadasTotal: 0
      };

      crmDom.drawerBody.innerHTML = `
        <div class="drawer-section">
          <h4>Información de Empresa y Contrato</h4>
          <div class="drawer-meta-grid">
            <div class="drawer-meta-item"><span>RUT</span><strong>${escaparHtml(cliente.rut || '—')}</strong></div>
            <div class="drawer-meta-item"><span>Tipo de Servicio</span><strong>${escaparHtml(cliente.tipoServicio || '—')}</strong></div>
            <div class="drawer-meta-item"><span>Estado</span><strong>${escaparHtml(cliente.estado || '—')}</strong></div>
            <div class="drawer-meta-item"><span>Alta CRM</span><strong>${escaparHtml(formatearFechaSantiago(cliente.creadoEn))}</strong></div>
            <div class="drawer-meta-item"><span>Cotizaciones Aprob./Fact.</span><strong>${statsCli.cotizacionesAprobadasCount} (${escaparHtml(formatearClp(statsCli.cotizacionesAprobadasTotal))})</strong></div>
            <div class="drawer-meta-item"><span>Total Facturado (CLP)</span><strong>${escaparHtml(formatearClp(statsCli.cotizacionesFacturadasTotal))}</strong></div>
          </div>
          <div class="ticket-actions" style="margin-top: 12px;">
            ${puedeCrmEditar() ? `
              <button type="button" class="btn-action" data-crm-accion="editar" data-id="${escaparHtml(idCli)}">
                Editar Cliente
              </button>
            ` : ''}
            <button type="button" class="btn-action btn-action-extender" data-crm-crear-ticket="${escaparHtml(idCli)}">
              + Crear Ticket para Cliente
            </button>
          </div>
        </div>

        <div class="drawer-section">
          <h4>Contacto Principal y Terreno</h4>
          <div class="drawer-meta-grid">
            <div class="drawer-meta-item"><span>Contacto</span><strong>${escaparHtml(cliente.contactoPrincipal?.nombre || '—')}</strong></div>
            <div class="drawer-meta-item"><span>Cargo</span><strong>${escaparHtml(cliente.contactoPrincipal?.cargo || '—')}</strong></div>
            <div class="drawer-meta-item"><span>Teléfono</span><strong>${escaparHtml(cliente.contactoPrincipal?.telefono || '—')}</strong></div>
            <div class="drawer-meta-item"><span>Email</span><strong>${escaparHtml(cliente.contactoPrincipal?.email || '—')}</strong></div>
            <div class="drawer-meta-item"><span>Ciudad</span><strong>${escaparHtml(cliente.ubicacion?.ciudad || '—')}</strong></div>
            <div class="drawer-meta-item"><span>Dirección</span><strong>${escaparHtml(cliente.ubicacion?.direccion || '—')}</strong></div>
          </div>
          ${cliente.ubicacion?.referenciaTerreno ? `<p class="ticket-desc" style="margin: 10px 0 0;"><strong>Ref. terreno:</strong> ${escaparHtml(cliente.ubicacion.referenciaTerreno)}</p>` : ''}
        </div>

        <div class="drawer-section">
          <h4>Solicitantes Vinculados (${vinculadosSet.size})</h4>
          <div class="drawer-equipo-box">
            ${usuariosVinculadosHtml}
            ${usuarios.length ? `
              <div class="drawer-equipo-link-row" style="margin-top: 4px;">
                <select id="drawer-crm-select-usr" class="filter-select" aria-label="Vincular usuario USR al cliente">
                  <option value="">— Seleccionar USR-XXXXXX para vincular —</option>
                  ${opcionesVincular}
                </select>
                <button id="btn-drawer-crm-vincular-usr" type="button" class="btn-secondary">Vincular</button>
              </div>
            ` : '<span class="field-hint">No hay usuarios USR-XXXXXX registrados aún en el portal.</span>'}
          </div>
        </div>
      `;
    } else if (crmEstado.fichaTab === 'equipos') {
      const listaEquiposHtml = equiposCliente.length
        ? equiposCliente
            .map((eq) => {
              const idEq = eq.id || eq.codigo;
              return `
                <div class="crm-360-list-card">
                  <div style="min-width: 0;">
                    <span class="equipment-code-pill">${escaparHtml(eq.codigo)}</span>
                    <strong style="margin-left: 6px;">${escaparHtml(eq.marca)} ${escaparHtml(eq.modelo)}</strong>
                    <span class="table-sub">
                      ${escaparHtml(eq.categoria)} · Estado: ${escaparHtml(eq.estado)} · Asignado a <code>${escaparHtml(eq.asignadoA?.codigoUsuario || '—')}</code> (${escaparHtml(eq.asignadoA?.nombreUsuario || '—')})
                    </span>
                  </div>
                  <button type="button" class="btn-action btn-action-extender" data-crm-abrir-equipo="${escaparHtml(idEq)}">
                    Hoja de Vida
                  </button>
                </div>
              `;
            })
            .join('')
        : '<span class="field-hint">Los usuarios vinculados a este cliente no tienen equipos asignados en inventario.</span>';

      crmDom.drawerBody.innerHTML = `
        <div class="drawer-section">
          <h4>Equipos Asignados a Usuarios del Cliente (${equiposCliente.length})</h4>
          <div class="drawer-equipo-box">
            ${listaEquiposHtml}
          </div>
        </div>
      `;
    } else if (crmEstado.fichaTab === 'tickets') {
      const ahora = new Date();
      const listaTicketsHtml = ticketsCliente.length
        ? ticketsCliente
            .map((t) => {
              const etapa = obtenerEtapaOperativaTicket(t);
              const etiquetaEstado = obtenerEtiquetaEstadoTicket(t);
              const slaHtml = typeof construirBadgeSla === 'function' ? construirBadgeSla(t, ahora) : '';
              const eqTxt = t.equipoResumen || t.equipoCodigo || '';
              return `
                <div class="crm-360-list-card">
                  <div style="min-width: 0;">
                    <div style="display: flex; flex-wrap: wrap; align-items: center; gap: 6px;">
                      <span class="ticket-id">${escaparHtml(t.ticket_id)}</span>
                      <span class="badge badge-etapa-${escaparHtml(etapa)}">${escaparHtml(etiquetaEstado)}</span>
                      ${slaHtml}
                    </div>
                    <strong style="display: block; margin-top: 4px;">${escaparHtml(t.titulo)}</strong>
                    <span class="table-sub">
                      <code>${escaparHtml(t.user_id)}</code> · ${escaparHtml(t.nombre_apellido)} · ${escaparHtml(formatearFechaSantiago(t.creado_en))}
                      ${eqTxt ? ` · 💻 ${escaparHtml(eqTxt)}` : ''}
                    </span>
                  </div>
                  <button type="button" class="btn-action" data-crm-abrir-ticket="${escaparHtml(t.ticket_id)}">
                    Ver
                  </button>
                </div>
              `;
            })
            .join('')
        : '<span class="field-hint">No se han registrado tickets para los usuarios de este cliente.</span>';

      crmDom.drawerBody.innerHTML = `
        <div class="drawer-section">
          <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-bottom: 10px;">
            <h4 style="margin: 0;">Historial de Tickets (${ticketsCliente.length})</h4>
            <button type="button" class="btn-action btn-action-extender" data-crm-crear-ticket="${escaparHtml(idCli)}">
              + Nuevo Ticket
            </button>
          </div>
          <div class="drawer-equipo-box">
            ${listaTicketsHtml}
          </div>
        </div>
      `;
    } else if (crmEstado.fichaTab === 'comercial') {
      const otsCliente = ordenesTrabajo.filter(
        (ot) => (ot?.clienteId && ot.clienteId === idCli) || (ot?.clienteRut && cliente.rut && ot.clienteRut === cliente.rut)
      );
      const cotsCliente = cotizaciones.filter(
        (cot) => (cot?.clienteId && cot.clienteId === idCli) || (cot?.clienteRut && cliente.rut && cot.clienteRut === cliente.rut)
      );

      const otsHtml = otsCliente.length
        ? otsCliente
            .map((ot) => {
              const idOt = ot.id || ot.codigo;
              return `
                <div class="crm-360-list-card">
                  <div style="min-width: 0;">
                    <div style="display: flex; flex-wrap: wrap; align-items: center; gap: 6px;">
                      <span class="equipment-code-pill">${escaparHtml(ot.codigo)}</span>
                      <span class="badge badge-crm-servicio">${escaparHtml(ot.tipoTrabajo)}</span>
                      <span class="badge badge-etapa-abierto">${escaparHtml(ot.estado)}</span>
                    </div>
                    <strong style="display: block; margin-top: 4px;">${escaparHtml(ot.tecnicoAsignado)} · ${Number(ot.horasTecnicas ?? 0)} h</strong>
                    <span class="table-sub">${escaparHtml(ot.diagnosticoYTrabajos)}</span>
                  </div>
                  <div class="table-actions-cell">
                    <button type="button" class="btn-action" data-crm-editar-ot="${escaparHtml(idOt)}">Editar</button>
                    <button type="button" class="btn-action btn-action-extender" data-crm-pdf-ot="${escaparHtml(idOt)}">PDF</button>
                  </div>
                </div>
              `;
            })
            .join('')
        : '<span class="field-hint">Sin Órdenes de Trabajo registradas para este cliente.</span>';

      const cotsHtml = cotsCliente.length
        ? cotsCliente
            .map((cot) => {
              const idCot = cot.id || cot.codigo;
              return `
                <div class="crm-360-list-card">
                  <div style="min-width: 0;">
                    <div style="display: flex; flex-wrap: wrap; align-items: center; gap: 6px;">
                      <span class="equipment-code-pill">${escaparHtml(cot.codigo)}</span>
                      <span class="badge badge-etapa-en_proceso">${escaparHtml(cot.estado)}</span>
                      <strong>${escaparHtml(formatearClp(cot.totalBruto))}</strong>
                    </div>
                    <span class="table-sub">
                      Emitida: ${escaparHtml(formatearFechaSantiago(cot.creadoEn))} · Validez: ${Number(cot.validezDias || 15)} días
                      ${cot.origenRef ? ` · Ref: ${escaparHtml(cot.origenRef)}` : ''}
                    </span>
                  </div>
                  <div class="table-actions-cell">
                    <button type="button" class="btn-action" data-crm-editar-cot="${escaparHtml(idCot)}">Editar</button>
                    <button type="button" class="btn-action btn-action-extender" data-crm-pdf-cot="${escaparHtml(idCot)}">PDF</button>
                  </div>
                </div>
              `;
            })
            .join('')
        : '<span class="field-hint">Sin Cotizaciones registradas para este cliente.</span>';

      crmDom.drawerBody.innerHTML = `
        <div class="drawer-section">
          <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-bottom: 10px;">
            <h4 style="margin: 0;">Órdenes de Trabajo (${otsCliente.length})</h4>
            <button type="button" class="btn-action btn-action-extender" data-crm-nueva-ot="${escaparHtml(idCli)}">
              + Nueva OT
            </button>
          </div>
          <div class="drawer-equipo-box">${otsHtml}</div>
        </div>

        <div class="drawer-section">
          <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-bottom: 10px;">
            <h4 style="margin: 0;">Cotizaciones (${cotsCliente.length})</h4>
            <button type="button" class="btn-action btn-action-extender" data-crm-nueva-cot="${escaparHtml(idCli)}">
              + Nueva Cotización
            </button>
          </div>
          <div class="drawer-equipo-box">${cotsHtml}</div>
        </div>
      `;
    } else {
      const bitacora = Array.isArray(cliente.bitacora) ? [...cliente.bitacora] : [];
      bitacora.sort((a, b) => new Date(b?.fecha || 0).getTime() - new Date(a?.fecha || 0).getTime());

      const opcionesTipo = TIPOS_BITACORA_CRM
        .map((tipo) => `<option value="${escaparHtml(tipo)}">${escaparHtml(tipo)}</option>`)
        .join('');

      const timelineHtml = bitacora.length
        ? bitacora
            .map(
              (ev) => `
              <div class="timeline-item">
                <div class="timeline-item-head">
                  <strong>${escaparHtml(ev.tipo || 'Nota')} · ${escaparHtml(ev.autor || 'Soporte')}</strong>
                  <span>${escaparHtml(formatearFechaSantiago(ev.fecha))}</span>
                </div>
                <p>${escaparHtml(ev.texto || '')}</p>
              </div>
            `
            )
            .join('')
        : '<span class="field-hint">Sin notas en bitácora todavía.</span>';

      crmDom.drawerBody.innerHTML = `
        <div class="drawer-section">
          <h4>Registrar Nota Comercial / Terreno</h4>
          <form id="form-crm-bitacora" class="form-stack" novalidate>
            <div class="drawer-meta-grid">
              <div class="field">
                <label for="crm-bitacora-tipo">Tipo de registro</label>
                <select id="crm-bitacora-tipo">${opcionesTipo}</select>
              </div>
              <div class="field">
                <label for="crm-bitacora-autor">Autor</label>
                <input id="crm-bitacora-autor" type="text" maxlength="80" value="Soporte / Admin" placeholder="Ej. Adolfo · Terreno">
              </div>
            </div>
            <div class="field">
              <label for="crm-bitacora-texto">Detalle / Seguimiento</label>
              <textarea id="crm-bitacora-texto" rows="3" maxlength="1500" placeholder="Ej. Visita técnica en terreno, revisión de router y acuerdo de renovación..." required></textarea>
            </div>
            <button id="btn-crm-guardar-bitacora" type="submit" class="btn-primary">Guardar en Bitácora</button>
          </form>
        </div>

        <div class="drawer-section">
          <h4>Cronología de Bitácora (${bitacora.length})</h4>
          <div class="timeline-list">
            ${timelineHtml}
          </div>
        </div>
      `;
    }
  }

  function renderizarCrm() {
    if (!crmDom.resumenGrid) return;

    const esSubtabEmpresas = crmEstado.subtab === 'empresas';
    if (crmDom.subtabEmpresasBtn) crmDom.subtabEmpresasBtn.classList.toggle('activo', esSubtabEmpresas);
    if (crmDom.subtabSolicitantesBtn) crmDom.subtabSolicitantesBtn.classList.toggle('activo', !esSubtabEmpresas);
    if (crmDom.panelEmpresas) crmDom.panelEmpresas.classList.toggle('oculto', !esSubtabEmpresas);
    if (crmDom.panelSolicitantes) crmDom.panelSolicitantes.classList.toggle('oculto', esSubtabEmpresas);

    renderizarKpis();
    renderizarTablaClientes();
    renderizarDirectorioUsuarios();
    renderizarDrawerCrm();
  }

  function abrirDrawerCrm(clienteId, tab = 'resumen') {
    const { clientes = [] } = getState();
    const cliente = clientes.find((c) => (c.id || c.codigo) === clienteId || c.codigo === clienteId);
    if (!cliente) return;
    if (typeof onCambiarAVistaCrm === 'function') {
      onCambiarAVistaCrm();
    }
    crmEstado.subtab = 'empresas';
    crmEstado.clienteDetalleId = cliente.id || cliente.codigo;
    crmEstado.fichaTab = tab;
    mostrarFeedback(crmDom.drawerFeedback, '', '');
    crmDom.drawer.classList.remove('oculto');
    renderizarCrm();
  }

  function cerrarDrawerCrm() {
    if (!crmDom.drawer) return;
    crmDom.drawer.classList.add('oculto');
    crmEstado.clienteDetalleId = null;
  }

  function actualizarHintRut() {
    if (!crmDom.rutEstadoHint) return;
    const raw = crmDom.inputRut.value.trim();
    if (!raw) {
      crmDom.rutEstadoHint.textContent = 'Formato chileno: XX.XXX.XXX-X (validación módulo 11).';
      crmDom.rutEstadoHint.style.color = '';
      return;
    }
    const formateado = formatearRutChileno(raw);
    if (validarRutChileno(formateado)) {
      crmDom.rutEstadoHint.textContent = `RUT válido: ${formateado}`;
      crmDom.rutEstadoHint.style.color = '#15803d';
    } else {
      crmDom.rutEstadoHint.textContent = 'RUT incompleto o dígito verificador incorrecto.';
      crmDom.rutEstadoHint.style.color = '#b91c1c';
    }
  }

  function renderizarChecklistUsuariosModal() {
    if (!crmDom.usersChecklist) return;
    const { usuarios = [], clientes = [] } = getState();
    const mapaUserCliente = construirMapaUsuarioACliente(clientes);
    const idEditando = crmEstado.modalEditandoCliente
      ? (crmEstado.modalEditandoCliente.id || crmEstado.modalEditandoCliente.codigo)
      : null;

    if (!usuarios.length) {
      crmDom.usersChecklist.innerHTML = '<span class="field-hint">No hay usuarios USR-XXXXXX registrados todavía.</span>';
      return;
    }

    crmDom.usersChecklist.innerHTML = usuarios
      .map((u) => {
        const cod = String(u.user_id || '').trim().toUpperCase();
        const checked = crmEstado.modalUsuariosSeleccionados.has(cod);
        const cliActual = mapaUserCliente.get(cod);
        const perteneceAOtro = cliActual && (cliActual.id || cliActual.codigo) !== idEditando;
        const badgeOtro = perteneceAOtro
          ? `<span class="badge badge-crm-garantia" title="Si lo marcas, se reasignará a este cliente">En: ${escaparHtml(cliActual.nombre)}</span>`
          : (cliActual && !perteneceAOtro
              ? '<span class="badge badge-crm-activo">Vinculado</span>'
              : '<span class="badge badge-etapa-nulo">Sin empresa</span>');

        return `
          <label class="crm-user-check-item">
            <span class="crm-user-check-left">
              <input type="checkbox" data-crm-check-usr="${escaparHtml(cod)}" ${checked ? 'checked' : ''}>
              <span>
                <code>${escaparHtml(cod)}</code> · <strong>${escaparHtml(u.nombre_apellido)}</strong>
                <span class="table-sub" style="display: inline; margin-left: 4px;">(${escaparHtml(u.area_trabajo)})</span>
              </span>
            </span>
            ${badgeOtro}
          </label>
        `;
      })
      .join('');
  }

  function abrirModalCliente(cliente = null) {
    crmEstado.modalEditandoCliente = cliente;
    crmDom.formCliente.reset();
    mostrarFeedback(crmDom.feedbackModalCliente, '', '');

    if (cliente) {
      crmDom.modalFormTitulo.textContent = `Editar Cliente (${cliente.codigo})`;
      crmDom.inputNombre.value = cliente.nombre || '';
      crmDom.inputRut.value = cliente.rut || '';
      crmDom.selectServicio.value = TIPOS_SERVICIO_CRM.includes(cliente.tipoServicio)
        ? cliente.tipoServicio
        : TIPOS_SERVICIO_CRM[0];
      crmDom.selectEstado.value = ESTADOS_CLIENTE_VALIDOS.includes(cliente.estado)
        ? cliente.estado
        : ESTADOS_CLIENTE_CRM.ACTIVO;
      crmDom.inputContactoNombre.value = cliente.contactoPrincipal?.nombre || '';
      crmDom.inputContactoCargo.value = cliente.contactoPrincipal?.cargo || '';
      crmDom.inputContactoTelefono.value = cliente.contactoPrincipal?.telefono || '';
      crmDom.inputContactoEmail.value = cliente.contactoPrincipal?.email || '';
      crmDom.inputCiudad.value = cliente.ubicacion?.ciudad || '';
      crmDom.inputDireccion.value = cliente.ubicacion?.direccion || '';
      crmDom.inputReferencia.value = cliente.ubicacion?.referenciaTerreno || '';
      crmEstado.modalUsuariosSeleccionados = new Set(
        (Array.isArray(cliente.usuariosVinculados) ? cliente.usuariosVinculados : []).map((u) =>
          String(u || '').trim().toUpperCase()
        )
      );
    } else {
      crmDom.modalFormTitulo.textContent = 'Registrar Nuevo Cliente';
      crmDom.selectServicio.value = TIPOS_SERVICIO_CRM[0];
      crmDom.selectEstado.value = ESTADOS_CLIENTE_CRM.ACTIVO;
      crmEstado.modalUsuariosSeleccionados = new Set();
    }

    actualizarHintRut();
    renderizarChecklistUsuariosModal();
    crmDom.modalForm.classList.remove('oculto');
    crmDom.inputNombre.focus();
  }

  function cerrarModalCliente() {
    if (!crmDom.modalForm) return;
    crmDom.modalForm.classList.add('oculto');
    crmEstado.modalEditandoCliente = null;
  }

  function abrirModalTicketCliente(cliente) {
    const { usuarios = [], equipos = [] } = getState();
    if (!usuarios.length) {
      mostrarFeedback(crmDom.drawerFeedback, 'error', 'No hay solicitantes USR-XXXXXX registrados para asociar el ticket.');
      return;
    }
    crmEstado.modalTicketCliente = cliente;
    crmDom.formTicket.reset();
    mostrarFeedback(crmDom.feedbackModalTicket, '', '');

    const vinculadosSet = new Set(
      (Array.isArray(cliente.usuariosVinculados) ? cliente.usuariosVinculados : []).map((u) =>
        String(u || '').trim().toUpperCase()
      )
    );
    const usuariosCliente = usuarios.filter((u) =>
      vinculadosSet.has(String(u.user_id || '').trim().toUpperCase())
    );
    const listaOpcionesUsuarios = usuariosCliente.length ? usuariosCliente : usuarios;

    crmDom.modalTicketInfo.innerHTML = `
      <strong>${escaparHtml(cliente.codigo)}</strong> · ${escaparHtml(cliente.nombre)} (${escaparHtml(cliente.rut)})<br>
      ${usuariosCliente.length
        ? `Solicitantes vinculados disponibles: <strong>${usuariosCliente.length}</strong>`
        : 'Este cliente no tiene usuarios vinculados; selecciona un solicitante existente.'}
    `;

    crmDom.selectTicketUsuario.innerHTML = listaOpcionesUsuarios
      .map(
        (u) =>
          `<option value="${escaparHtml(u.user_id)}">${escaparHtml(u.user_id)} · ${escaparHtml(u.nombre_apellido)} (${escaparHtml(u.area_trabajo)})</option>`
      )
      .join('');

    const equiposCliente = equipos.filter((eq) =>
      vinculadosSet.has(String(eq?.asignadoA?.codigoUsuario || '').trim().toUpperCase())
    );
    const listaEquipos = equiposCliente.length ? equiposCliente : equipos;
    crmDom.selectTicketEquipo.innerHTML = [
      '<option value="">— Sin equipo específico —</option>',
      ...listaEquipos.map((eq) => {
        const idEq = eq.id || eq.codigo;
        return `<option value="${escaparHtml(idEq)}">${escaparHtml(eq.codigo)} · ${escaparHtml(eq.marca)} ${escaparHtml(eq.modelo)}</option>`;
      })
    ].join('');

    crmDom.modalTicket.classList.remove('oculto');
    crmDom.inputTicketTitulo.focus();
  }

  function cerrarModalTicketCliente() {
    if (!crmDom.modalTicket) return;
    crmDom.modalTicket.classList.add('oculto');
    crmEstado.modalTicketCliente = null;
  }

  function exportarClientesCsv() {
    const filtrados = obtenerClientesFiltrados();
    if (!filtrados.length) {
      mostrarFeedback(crmDom.feedback, 'info', 'No hay clientes filtrados para exportar a CSV.');
      return;
    }
    const stats = calcularStatsPorCliente();
    const csv = generarCsvClientes(filtrados, stats, { separador: ';', incluirBom: true });
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const enlace = document.createElement('a');
    const fechaClave = obtenerClaveDiaSantiago(new Date());
    enlace.href = url;
    enlace.download = `clientes-crm-${fechaClave}.csv`;
    document.body.appendChild(enlace);
    enlace.click();
    document.body.removeChild(enlace);
    URL.revokeObjectURL(url);
    mostrarFeedback(crmDom.feedback, 'success', `Exportados ${filtrados.length} cliente(s) a clientes-crm-${fechaClave}.csv.`);
  }

  function manejarEscape() {
    if (crmDom.modalTicket && !crmDom.modalTicket.classList.contains('oculto')) {
      cerrarModalTicketCliente();
      return true;
    }
    if (crmDom.modalForm && !crmDom.modalForm.classList.contains('oculto')) {
      cerrarModalCliente();
      return true;
    }
    if (crmDom.drawer && !crmDom.drawer.classList.contains('oculto')) {
      cerrarDrawerCrm();
      return true;
    }
    return false;
  }

  function enlazarEventosCrm() {
    if (crmDom.subtabEmpresasBtn) {
      crmDom.subtabEmpresasBtn.addEventListener('click', () => {
        crmEstado.subtab = 'empresas';
        renderizarCrm();
      });
    }
    if (crmDom.subtabSolicitantesBtn) {
      crmDom.subtabSolicitantesBtn.addEventListener('click', () => {
        crmEstado.subtab = 'solicitantes';
        renderizarCrm();
      });
    }

    crmDom.buscar?.addEventListener('input', (e) => {
      crmEstado.busqueda = e.target.value;
      renderizarCrm();
    });
    crmDom.filtroServicio?.addEventListener('change', (e) => {
      crmEstado.filtroServicio = e.target.value;
      renderizarCrm();
    });
    crmDom.filtroEstado?.addEventListener('change', (e) => {
      crmEstado.filtroEstado = e.target.value;
      renderizarCrm();
    });

    crmDom.btnNuevoCliente?.addEventListener('click', () => abrirModalCliente(null));
    crmDom.btnExportCsv?.addEventListener('click', exportarClientesCsv);

    crmDom.tablaBody?.addEventListener('click', (event) => {
      const btnAccion = event.target.closest('[data-crm-accion][data-id]');
      const { clientes = [] } = getState();
      if (btnAccion) {
        event.stopPropagation();
        const cli = clientes.find((c) => (c.id || c.codigo) === btnAccion.dataset.id);
        if (!cli) return;
        if (btnAccion.dataset.crmAccion === 'editar') {
          abrirModalCliente(cli);
        }
        return;
      }

      const trigger = event.target.closest('[data-open-cliente]');
      if (trigger) {
        abrirDrawerCrm(trigger.dataset.openCliente);
      }
    });

    // Directorio USR
    crmDom.buscarUsuarioNombre?.addEventListener('input', (e) => {
      crmEstado.busquedaUsuarioNombre = e.target.value;
      renderizarDirectorioUsuarios();
    });
    crmDom.buscarUsuarioArea?.addEventListener('input', (e) => {
      crmEstado.busquedaUsuarioArea = e.target.value;
      renderizarDirectorioUsuarios();
    });
    crmDom.filtroUsuarioEstado?.addEventListener('change', (e) => {
      crmEstado.filtroUsuarioEstado = e.target.value;
      renderizarDirectorioUsuarios();
    });
    crmDom.listaUsuarios?.addEventListener('click', (event) => {
      const btnOpenCli = event.target.closest('[data-open-cliente]');
      if (btnOpenCli) {
        abrirDrawerCrm(btnOpenCli.dataset.openCliente);
        return;
      }
      const btnReset = event.target.closest('[data-reset-user-id]');
      if (btnReset && typeof onAbrirModalClaveUsuario === 'function') {
        const { usuarios = [] } = getState();
        const usuario = usuarios.find((u) => u.user_id === btnReset.dataset.resetUserId);
        if (usuario) onAbrirModalClaveUsuario(usuario);
        return;
      }
      const btnToggle = event.target.closest('[data-toggle-user-id]');
      if (btnToggle && typeof onToggleEstadoUsuario === 'function') {
        const { usuarios = [] } = getState();
        const usuario = usuarios.find((u) => u.user_id === btnToggle.dataset.toggleUserId);
        if (usuario) {
          onToggleEstadoUsuario(usuario, crmDom.feedbackUsuarios);
        }
        return;
      }
      const btnDelete = event.target.closest('[data-delete-user-id]');
      if (btnDelete && typeof onEliminarUsuario === 'function') {
        const { usuarios = [] } = getState();
        const usuario = usuarios.find((u) => u.user_id === btnDelete.dataset.deleteUserId);
        if (usuario) {
          onEliminarUsuario(usuario, crmDom.feedbackUsuarios);
        }
      }
    });

    // Drawer Ficha 360°
    crmDom.btnCerrarDrawer?.addEventListener('click', cerrarDrawerCrm);
    crmDom.drawer?.addEventListener('click', (e) => {
      if (e.target === crmDom.drawer) cerrarDrawerCrm();
    });

    crmDom.drawerTabBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        crmEstado.fichaTab = btn.getAttribute('data-crm-360-tab') || 'resumen';
        mostrarFeedback(crmDom.drawerFeedback, '', '');
        renderizarDrawerCrm();
      });
    });

    crmDom.drawerBody?.addEventListener('click', async (event) => {
      const { clientes = [] } = getState();
      const clienteActual = clientes.find(
        (c) => (c.id || c.codigo) === crmEstado.clienteDetalleId || c.codigo === crmEstado.clienteDetalleId
      );

      const btnEditar = event.target.closest('[data-crm-accion="editar"][data-id]');
      if (btnEditar) {
        const cli = clientes.find((c) => (c.id || c.codigo) === btnEditar.dataset.id);
        if (cli) abrirModalCliente(cli);
        return;
      }

      const btnCrearTicket = event.target.closest('[data-crm-crear-ticket]');
      if (btnCrearTicket && clienteActual) {
        abrirModalTicketCliente(clienteActual);
        return;
      }

      const btnEquipo = event.target.closest('[data-crm-abrir-equipo]');
      if (btnEquipo) {
        const eqId = btnEquipo.dataset.crmAbrirEquipo;
        cerrarDrawerCrm();
        if (typeof onAbrirEquipo === 'function') onAbrirEquipo(eqId);
        return;
      }

      const btnTicket = event.target.closest('[data-crm-abrir-ticket]');
      if (btnTicket) {
        const ticketId = btnTicket.dataset.crmAbrirTicket;
        cerrarDrawerCrm();
        if (typeof onAbrirTicket === 'function') onAbrirTicket(ticketId);
        return;
      }

      const btnNuevaOt = event.target.closest('[data-crm-nueva-ot]');
      if (btnNuevaOt && clienteActual) {
        cerrarDrawerCrm();
        if (typeof onNuevaOtCliente === 'function') onNuevaOtCliente(clienteActual);
        return;
      }

      const btnNuevaCot = event.target.closest('[data-crm-nueva-cot]');
      if (btnNuevaCot && clienteActual) {
        cerrarDrawerCrm();
        if (typeof onNuevaCotizacionCliente === 'function') onNuevaCotizacionCliente(clienteActual);
        return;
      }

      const btnEditarOt = event.target.closest('[data-crm-editar-ot]');
      if (btnEditarOt) {
        const { ordenesTrabajo = [] } = getState();
        const ot = ordenesTrabajo.find((o) => (o.id || o.codigo) === btnEditarOt.dataset.crmEditarOt);
        if (ot && typeof onEditarOt === 'function') {
          cerrarDrawerCrm();
          onEditarOt(ot);
        }
        return;
      }

      const btnPdfOt = event.target.closest('[data-crm-pdf-ot]');
      if (btnPdfOt) {
        const { ordenesTrabajo = [] } = getState();
        const ot = ordenesTrabajo.find((o) => (o.id || o.codigo) === btnPdfOt.dataset.crmPdfOt);
        if (ot && typeof onPdfOt === 'function') onPdfOt(ot);
        return;
      }

      const btnEditarCot = event.target.closest('[data-crm-editar-cot]');
      if (btnEditarCot) {
        const { cotizaciones = [] } = getState();
        const cot = cotizaciones.find((c) => (c.id || c.codigo) === btnEditarCot.dataset.crmEditarCot);
        if (cot && typeof onEditarCotizacion === 'function') {
          cerrarDrawerCrm();
          onEditarCotizacion(cot);
        }
        return;
      }

      const btnPdfCot = event.target.closest('[data-crm-pdf-cot]');
      if (btnPdfCot) {
        const { cotizaciones = [] } = getState();
        const cot = cotizaciones.find((c) => (c.id || c.codigo) === btnPdfCot.dataset.crmPdfCot);
        if (cot && typeof onPdfCotizacion === 'function') onPdfCotizacion(cot);
        return;
      }

      const btnDesvincular = event.target.closest('[data-crm-desvincular-usr]');
      if (btnDesvincular && clienteActual) {
        const userId = btnDesvincular.dataset.crmDesvincularUsr;
        btnDesvincular.disabled = true;
        try {
          await desvincularUsuarioDeCliente({ cliente: clienteActual, userId });
          mostrarFeedback(crmDom.drawerFeedback, 'success', `Usuario ${userId} desvinculado de ${clienteActual.nombre}.`);
        } catch (err) {
          mostrarFeedback(crmDom.drawerFeedback, 'error', err.message || 'No se pudo desvincular el usuario.');
          btnDesvincular.disabled = false;
        }
        return;
      }

      const btnVincular = event.target.closest('#btn-drawer-crm-vincular-usr');
      if (btnVincular && clienteActual) {
        const selectUsr = document.getElementById('drawer-crm-select-usr');
        const userId = selectUsr?.value;
        if (!userId) {
          mostrarFeedback(crmDom.drawerFeedback, 'error', 'Selecciona un usuario USR-XXXXXX para vincular.');
          return;
        }
        btnVincular.disabled = true;
        try {
          await vincularUsuarioACliente({
            cliente: clienteActual,
            userId,
            clientesExistentes: clientes
          });
          mostrarFeedback(crmDom.drawerFeedback, 'success', `Usuario ${userId} vinculado a ${clienteActual.nombre}.`);
        } catch (err) {
          mostrarFeedback(crmDom.drawerFeedback, 'error', err.message || 'No se pudo vincular el usuario.');
        } finally {
          btnVincular.disabled = false;
        }
      }
    });

    crmDom.drawerBody?.addEventListener('submit', async (event) => {
      if (event.target.id !== 'form-crm-bitacora') return;
      event.preventDefault();
      const { clientes = [] } = getState();
      const clienteActual = clientes.find(
        (c) => (c.id || c.codigo) === crmEstado.clienteDetalleId || c.codigo === crmEstado.clienteDetalleId
      );
      if (!clienteActual) return;

      const tipo = document.getElementById('crm-bitacora-tipo')?.value;
      const autor = document.getElementById('crm-bitacora-autor')?.value || 'Soporte / Admin';
      const texto = document.getElementById('crm-bitacora-texto')?.value || '';
      const btnGuardar = document.getElementById('btn-crm-guardar-bitacora');

      mostrarFeedback(crmDom.drawerFeedback, '', '');
      if (btnGuardar) btnGuardar.disabled = true;
      try {
        await agregarNotaBitacoraCliente({ cliente: clienteActual, autor, tipo, texto });
        mostrarFeedback(crmDom.drawerFeedback, 'success', 'Nota registrada en la bitácora del cliente.');
      } catch (err) {
        mostrarFeedback(crmDom.drawerFeedback, 'error', err.message || 'No se pudo guardar la nota.');
      } finally {
        if (btnGuardar) btnGuardar.disabled = false;
      }
    });

    // Formateo automático de RUT en modal
    crmDom.inputRut?.addEventListener('input', () => {
      const formateado = formatearRutChileno(crmDom.inputRut.value);
      if (formateado !== crmDom.inputRut.value && formateado.length >= 2) {
        crmDom.inputRut.value = formateado;
      }
      actualizarHintRut();
    });
    crmDom.inputRut?.addEventListener('blur', () => {
      crmDom.inputRut.value = formatearRutChileno(crmDom.inputRut.value);
      actualizarHintRut();
    });

    crmDom.usersChecklist?.addEventListener('change', (event) => {
      const cb = event.target.closest('[data-crm-check-usr]');
      if (!cb) return;
      const cod = cb.dataset.crmCheckUsr;
      if (cb.checked) crmEstado.modalUsuariosSeleccionados.add(cod);
      else crmEstado.modalUsuariosSeleccionados.delete(cod);
    });

    // Submit Alta / Edición de Cliente
    crmDom.formCliente?.addEventListener('submit', async (event) => {
      event.preventDefault();
      mostrarFeedback(crmDom.feedbackModalCliente, '', '');
      const { clientes = [] } = getState();

      crmDom.inputRut.value = formatearRutChileno(crmDom.inputRut.value);
      actualizarHintRut();

      const payload = {
        nombre: crmDom.inputNombre.value,
        rut: crmDom.inputRut.value,
        tipoServicio: crmDom.selectServicio.value,
        estado: crmDom.selectEstado.value,
        contactoPrincipal: {
          nombre: crmDom.inputContactoNombre.value,
          cargo: crmDom.inputContactoCargo.value,
          telefono: crmDom.inputContactoTelefono.value,
          email: crmDom.inputContactoEmail.value
        },
        ubicacion: {
          ciudad: crmDom.inputCiudad.value,
          direccion: crmDom.inputDireccion.value,
          referenciaTerreno: crmDom.inputReferencia.value
        },
        usuariosVinculados: Array.from(crmEstado.modalUsuariosSeleccionados)
      };

      crmDom.btnConfirmarCliente.disabled = true;
      crmDom.btnConfirmarCliente.textContent = 'Guardando...';
      try {
        if (crmEstado.modalEditandoCliente) {
          await editarCliente(
            {
              cliente: crmEstado.modalEditandoCliente,
              ...payload
            },
            clientes
          );
          cerrarModalCliente();
          mostrarFeedback(crmDom.feedback, 'success', 'Datos del cliente actualizados correctamente.');
        } else {
          const res = await registrarCliente(payload, clientes);
          cerrarModalCliente();
          mostrarFeedback(crmDom.feedback, 'success', `Cliente ${res.cliente.codigo} (${res.cliente.nombre}) registrado en CRM.`);
        }
      } catch (err) {
        mostrarFeedback(crmDom.feedbackModalCliente, 'error', err.message || 'No se pudo guardar el cliente.');
      } finally {
        crmDom.btnConfirmarCliente.disabled = false;
        crmDom.btnConfirmarCliente.textContent = 'Guardar Cliente';
      }
    });

    crmDom.btnCerrarModalCliente?.addEventListener('click', cerrarModalCliente);
    crmDom.btnCancelarModalCliente?.addEventListener('click', cerrarModalCliente);

    // Submit Crear Ticket para Cliente
    crmDom.formTicket?.addEventListener('submit', async (event) => {
      event.preventDefault();
      mostrarFeedback(crmDom.feedbackModalTicket, '', '');
      const { usuarios = [], equipos = [] } = getState();
      const userId = crmDom.selectTicketUsuario.value;
      const usuario = usuarios.find((u) => u.user_id === userId);
      if (!usuario) {
        mostrarFeedback(crmDom.feedbackModalTicket, 'error', 'Selecciona un solicitante válido.');
        return;
      }

      const equipoIdSel = crmDom.selectTicketEquipo.value;
      const equipo = equipoIdSel
        ? equipos.find((e) => (e.id || e.codigo) === equipoIdSel) || null
        : null;

      crmDom.btnConfirmarTicket.disabled = true;
      crmDom.btnConfirmarTicket.textContent = 'Creando...';
      try {
        const res = await crearTicket({
          usuario,
          titulo: crmDom.inputTicketTitulo.value,
          descripcion: crmDom.inputTicketDesc.value,
          prioridad: crmDom.selectTicketPrioridad.value,
          equipoId: equipo ? (equipo.id || equipo.codigo) : null,
          equipoCodigo: equipo ? equipo.codigo : null,
          equipoResumen: equipo ? `${equipo.codigo} · ${equipo.marca} ${equipo.modelo}` : null
        });
        cerrarModalTicketCliente();
        crmEstado.fichaTab = 'tickets';
        renderizarDrawerCrm();
        mostrarFeedback(crmDom.drawerFeedback, 'success', `Ticket ${res.ticket.ticket_id} creado para ${usuario.nombre_apellido}.`);
      } catch (err) {
        mostrarFeedback(crmDom.feedbackModalTicket, 'error', err.message || 'No se pudo crear el ticket.');
      } finally {
        crmDom.btnConfirmarTicket.disabled = false;
        crmDom.btnConfirmarTicket.textContent = 'Crear Ticket';
      }
    });

    crmDom.btnCerrarModalTicket?.addEventListener('click', cerrarModalTicketCliente);
    crmDom.btnCancelarModalTicket?.addEventListener('click', cerrarModalTicketCliente);
  }

  function setSubtab(subtab) {
    crmEstado.subtab = subtab === 'solicitantes' ? 'solicitantes' : 'empresas';
    renderizarCrm();
  }

  return {
    capturarElementosCrm,
    enlazarEventosCrm,
    renderizarCrm,
    setSubtab,
    abrirDrawerCrm,
    cerrarDrawerCrm,
    manejarEscape
  };
}
