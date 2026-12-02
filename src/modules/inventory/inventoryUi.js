/**
 * Controlador modular de la vista Operaciones e Inventario (ERP):
 * - 4 KPIs en tiempo real (Total, Disponibles, Asignados, En Reparación / Baja)
 * - Filtros por texto, estado y categoría + Exportación CSV
 * - Tabla operativa con acciones rápidas
 * - Modales: Alta/Edición de equipo, Asignación/Reasignación a USR-XXXXXX, Devolución a Bodega
 * - Drawer lateral: Hoja de Vida del Equipo con línea de tiempo completa y tickets asociados
 */

import { construirMapaUsuarioACliente } from '../crm/crmRules.js';
import { obtenerClaveDiaSantiago } from '../tickets/ticketRules.js';
import {
  ESTADOS_EQUIPO,
  calcularMetricasInventario,
  generarCsvInventario
} from './inventoryRules.js';
import {
  asignarEquipo,
  devolverEquipoABodega,
  editarEquipo,
  registrarEquipo,
  registrarMantenimientoPreventivo
} from './inventoryService.js';

const CLASE_ESTADO_EQUIPO = Object.freeze({
  [ESTADOS_EQUIPO.DISPONIBLE]: 'badge-equipo-disponible',
  [ESTADOS_EQUIPO.ASIGNADO]: 'badge-equipo-asignado',
  [ESTADOS_EQUIPO.EN_REPARACION]: 'badge-equipo-reparacion',
  [ESTADOS_EQUIPO.DE_BAJA]: 'badge-equipo-baja'
});

export function crearControladorInventario({
  getState,
  escaparHtml,
  formatearFechaSantiago,
  mostrarFeedback,
  onAbrirTicket,
  onAbrirCliente,
  onCambiarAVistaErp
}) {
  const erpDom = {};
  const erpEstado = {
    busqueda: '',
    filtroEstado: 'todos',
    filtroCategoria: 'todas',
    equipoDetalleId: null,
    modalEditandoEquipo: null,
    modalAsignandoEquipo: null,
    modalDevolviendoEquipo: null
  };

  function capturarElementosErp() {
    erpDom.badgeNavEquipos = document.getElementById('badge-nav-equipos');
    erpDom.metricsGrid = document.getElementById('erp-metrics-grid');
    erpDom.buscar = document.getElementById('erp-buscar');
    erpDom.filtroEstado = document.getElementById('erp-filtro-estado');
    erpDom.filtroCategoria = document.getElementById('erp-filtro-categoria');
    erpDom.btnNuevo = document.getElementById('btn-erp-nuevo-equipo');
    erpDom.btnExportCsv = document.getElementById('btn-erp-export-csv');
    erpDom.resultadosCount = document.getElementById('erp-resultados-count');
    erpDom.feedback = document.getElementById('erp-feedback');
    erpDom.tablaBody = document.getElementById('erp-tabla-body');

    // Drawer Hoja de Vida
    erpDom.drawer = document.getElementById('drawer-equipo-detalle');
    erpDom.btnCerrarDrawer = document.getElementById('btn-cerrar-drawer-equipo');
    erpDom.drawerCodigo = document.getElementById('drawer-equipo-codigo');
    erpDom.drawerTitulo = document.getElementById('drawer-equipo-titulo');
    erpDom.drawerBadges = document.getElementById('drawer-equipo-badges');
    erpDom.drawerMeta = document.getElementById('drawer-equipo-meta');
    erpDom.drawerNotas = document.getElementById('drawer-equipo-notas');
    erpDom.drawerAcciones = document.getElementById('drawer-equipo-acciones');
    erpDom.formMantencion = document.getElementById('form-equipo-mantencion');
    erpDom.inputMantencionObs = document.getElementById('equipo-mantencion-obs');
    erpDom.feedbackMantencion = document.getElementById('equipo-mantencion-feedback');
    erpDom.btnMantencion = document.getElementById('btn-equipo-mantencion');
    erpDom.drawerTimeline = document.getElementById('drawer-equipo-timeline');

    // Modal Alta/Edición
    erpDom.modalForm = document.getElementById('modal-equipo-form');
    erpDom.modalFormTitulo = document.getElementById('modal-equipo-form-titulo');
    erpDom.formEquipo = document.getElementById('form-modal-equipo');
    erpDom.inputCategoria = document.getElementById('equipo-categoria');
    erpDom.inputEstado = document.getElementById('equipo-estado');
    erpDom.inputMarca = document.getElementById('equipo-marca');
    erpDom.inputModelo = document.getElementById('equipo-modelo');
    erpDom.inputSerie = document.getElementById('equipo-serie');
    erpDom.asignacionInicialWrap = document.getElementById('equipo-asignacion-inicial-wrap');
    erpDom.selectUsuarioInicial = document.getElementById('equipo-usuario-inicial');
    erpDom.inputObsInicial = document.getElementById('equipo-obs-inicial');
    erpDom.inputNotas = document.getElementById('equipo-notas');
    erpDom.feedbackModalForm = document.getElementById('modal-equipo-feedback');
    erpDom.btnConfirmarEquipo = document.getElementById('btn-confirmar-modal-equipo');
    erpDom.btnCerrarModalEquipo = document.getElementById('btn-cerrar-modal-equipo');
    erpDom.btnCancelarModalEquipo = document.getElementById('btn-cancelar-modal-equipo');

    // Modal Asignar
    erpDom.modalAsignar = document.getElementById('modal-equipo-asignar');
    erpDom.modalAsignarInfo = document.getElementById('modal-asignar-info');
    erpDom.formAsignar = document.getElementById('form-modal-asignar');
    erpDom.selectUsuarioAsignar = document.getElementById('asignar-usuario-select');
    erpDom.inputObsAsignar = document.getElementById('asignar-observacion');
    erpDom.feedbackModalAsignar = document.getElementById('modal-asignar-feedback');
    erpDom.btnConfirmarAsignar = document.getElementById('btn-confirmar-modal-asignar');
    erpDom.btnCerrarModalAsignar = document.getElementById('btn-cerrar-modal-asignar');
    erpDom.btnCancelarModalAsignar = document.getElementById('btn-cancelar-modal-asignar');

    // Modal Devolver
    erpDom.modalDevolver = document.getElementById('modal-equipo-devolver');
    erpDom.modalDevolverInfo = document.getElementById('modal-devolver-info');
    erpDom.formDevolver = document.getElementById('form-modal-devolver');
    erpDom.selectEstadoDevolver = document.getElementById('devolver-estado-select');
    erpDom.inputObsDevolver = document.getElementById('devolver-observacion');
    erpDom.feedbackModalDevolver = document.getElementById('modal-devolver-feedback');
    erpDom.btnConfirmarDevolver = document.getElementById('btn-confirmar-modal-devolver');
    erpDom.btnCerrarModalDevolver = document.getElementById('btn-cerrar-modal-devolver');
    erpDom.btnCancelarModalDevolver = document.getElementById('btn-cancelar-modal-devolver');
  }

  function calcularConteoTicketsPorEquipo() {
    const { tickets } = getState();
    const mapa = {};
    for (const t of tickets) {
      if (t?.equipoId) {
        mapa[t.equipoId] = (mapa[t.equipoId] || 0) + 1;
      }
      if (t?.equipoCodigo && t.equipoCodigo !== t.equipoId) {
        mapa[t.equipoCodigo] = (mapa[t.equipoCodigo] || 0) + 1;
      }
    }
    return mapa;
  }

  function obtenerEquiposFiltrados() {
    const { equipos, clientes = [], busquedaGlobal } = getState();
    const mapaUserCliente = construirMapaUsuarioACliente(clientes);
    const texto = (erpEstado.busqueda || busquedaGlobal || '').trim().toLowerCase();

    return equipos.filter((eq) => {
      if (erpEstado.filtroEstado !== 'todos' && eq.estado !== erpEstado.filtroEstado) {
        return false;
      }
      if (erpEstado.filtroCategoria !== 'todas' && eq.categoria !== erpEstado.filtroCategoria) {
        return false;
      }
      if (texto) {
        const codUsr = String(eq.asignadoA?.codigoUsuario || '').trim().toUpperCase();
        const cli = codUsr ? mapaUserCliente.get(codUsr) : null;
        const pajar = `${eq.codigo} ${eq.categoria} ${eq.marca} ${eq.modelo} ${eq.numeroSerie || ''} ${eq.asignadoA?.codigoUsuario || ''} ${eq.asignadoA?.nombreUsuario || ''} ${eq.asignadoA?.area || ''} ${cli?.nombre || ''} ${cli?.rut || ''}`.toLowerCase();
        if (!pajar.includes(texto)) return false;
      }
      return true;
    });
  }

  function poblarSelectUsuarios(selectEl, incluirVacio = false, etiquetaVacio = '— Seleccionar usuario —') {
    const { usuarios } = getState();
    const base = incluirVacio ? `<option value="">${escaparHtml(etiquetaVacio)}</option>` : '';
    const opciones = usuarios
      .map(
        (u) => `<option value="${escaparHtml(u.user_id)}">${escaparHtml(u.user_id)} · ${escaparHtml(u.nombre_apellido)} (${escaparHtml(u.area_trabajo)})</option>`
      )
      .join('');
    selectEl.innerHTML = base + opciones;
  }

  function renderizarErp() {
    if (!erpDom.metricsGrid) return;
    const { equipos } = getState();
    const metricas = calcularMetricasInventario(equipos);
    const conteoTickets = calcularConteoTicketsPorEquipo();

    if (erpDom.badgeNavEquipos) {
      erpDom.badgeNavEquipos.textContent = String(metricas.total);
    }

    erpDom.metricsGrid.innerHTML = `
      <article class="metric-card" data-erp-kpi="total">
        <div class="metric-label">Total Equipos</div>
        <div class="metric-value">${metricas.total}</div>
        <div class="metric-sub">Activos registrados en inventario</div>
      </article>
      <article class="metric-card metric-success" data-erp-kpi="disponibles">
        <div class="metric-label">Disponibles en Bodega</div>
        <div class="metric-value">${metricas.disponibles}</div>
        <div class="metric-sub">Listos para asignación</div>
      </article>
      <article class="metric-card" data-erp-kpi="asignados">
        <div class="metric-label">Asignados a Usuarios</div>
        <div class="metric-value">${metricas.asignados}</div>
        <div class="metric-sub">Vinculados a códigos USR-XXXXXX</div>
      </article>
      <article class="metric-card ${metricas.enReparacionOBaja > 0 ? 'metric-danger' : ''}" data-erp-kpi="reparacion-baja">
        <div class="metric-label">En Reparación / Baja</div>
        <div class="metric-value">${metricas.enReparacionOBaja}</div>
        <div class="metric-sub">Reparación: ${metricas.enReparacion} · Baja: ${metricas.deBaja}</div>
      </article>
    `;

    const filtrados = obtenerEquiposFiltrados();
    erpDom.resultadosCount.textContent = `${filtrados.length} equipo(s)`;

    if (!filtrados.length) {
      erpDom.tablaBody.innerHTML = `
        <tr>
          <td colspan="7" style="text-align: center; padding: 36px 16px; color: var(--text-muted);">
            ${equipos.length === 0 ? 'No hay equipos registrados aún. Haz clic en "+ Registrar Equipo" para comenzar.' : 'No hay equipos que coincidan con los filtros aplicados.'}
          </td>
        </tr>
      `;
    } else {
      const { clientes = [] } = getState();
      const mapaUserCliente = construirMapaUsuarioACliente(clientes);

      erpDom.tablaBody.innerHTML = filtrados
        .map((eq) => {
          const idEq = eq.id || eq.codigo;
          const badgeClass = CLASE_ESTADO_EQUIPO[eq.estado] || 'badge-etapa-nulo';
          const codUsr = String(eq.asignadoA?.codigoUsuario || '').trim().toUpperCase();
          const cli = codUsr ? mapaUserCliente.get(codUsr) : null;
          const lineaEmpresa = cli
            ? `<span class="table-sub"><button type="button" class="crm-inline-link" data-open-cliente-erp="${escaparHtml(cli.id || cli.codigo)}">🏢 ${escaparHtml(cli.nombre)}</button></span>`
            : '';

          const asignado = eq.asignadoA?.codigoUsuario
            ? `<strong>${escaparHtml(eq.asignadoA.nombreUsuario || '')}</strong>
               <span class="table-sub"><code>${escaparHtml(eq.asignadoA.codigoUsuario)}</code> · ${escaparHtml(eq.asignadoA.area || '')}</span>
               ${lineaEmpresa}`
            : '<span class="table-sub">En Bodega</span>';
          const totalTickets = Number(conteoTickets[idEq] || conteoTickets[eq.codigo] || 0);
          const esDeBaja = eq.estado === ESTADOS_EQUIPO.DE_BAJA;
          const estaAsignado = Boolean(eq.asignadoA?.codigoUsuario);
          const alertaRenovacion = totalTickets > 3
            ? '<span class="badge badge-equipo-critico" title="Más de 3 tickets históricos: candidato a renovación">⚠ Crítico (&gt;3 tck · Renovar)</span>'
            : '';

          return `
            <tr data-open-equipo="${escaparHtml(idEq)}">
              <td><span class="equipment-code-pill">${escaparHtml(eq.codigo)}</span></td>
              <td>
                <strong>${escaparHtml(eq.marca)} ${escaparHtml(eq.modelo)}</strong>
                <span class="table-sub">${escaparHtml(eq.categoria)}</span>
              </td>
              <td><code>${escaparHtml(eq.numeroSerie || '—')}</code></td>
              <td><span class="badge ${badgeClass}">${escaparHtml(eq.estado)}</span></td>
              <td>${asignado}</td>
              <td>
                <strong>${totalTickets}</strong>
                ${alertaRenovacion ? `<span class="table-sub">${alertaRenovacion}</span>` : ''}
              </td>
              <td>
                <div class="table-actions-cell">
                  <button type="button" class="btn-action" data-open-equipo="${escaparHtml(idEq)}">Hoja de Vida</button>
                  <button type="button" class="btn-action btn-action-extender" data-erp-accion="asignar" data-id="${escaparHtml(idEq)}" ${esDeBaja ? 'disabled' : ''}>
                    ${estaAsignado ? 'Reasignar' : 'Asignar'}
                  </button>
                  ${estaAsignado ? `<button type="button" class="btn-action" data-erp-accion="devolver" data-id="${escaparHtml(idEq)}">Devolver</button>` : ''}
                  <button type="button" class="btn-action" data-erp-accion="editar" data-id="${escaparHtml(idEq)}">Editar</button>
                </div>
              </td>
            </tr>
          `;
        })
        .join('');
    }

    renderizarDrawerEquipo();
  }

  function renderizarDrawerEquipo() {
    if (!erpEstado.equipoDetalleId || erpDom.drawer.classList.contains('oculto')) {
      return;
    }
    const { equipos, tickets, clientes = [] } = getState();
    const mapaUserCliente = construirMapaUsuarioACliente(clientes);
    const equipo = equipos.find((e) => (e.id || e.codigo) === erpEstado.equipoDetalleId);
    if (!equipo) {
      cerrarDrawerEquipo();
      return;
    }

    const idEq = equipo.id || equipo.codigo;
    const badgeClass = CLASE_ESTADO_EQUIPO[equipo.estado] || 'badge-etapa-nulo';
    const ticketsAsociados = tickets.filter((t) => t?.equipoId === idEq || t?.equipoCodigo === equipo.codigo);

    const esCriticoRenovacion = ticketsAsociados.length > 3;

    erpDom.drawerCodigo.textContent = equipo.codigo;
    erpDom.drawerTitulo.textContent = `${equipo.marca} ${equipo.modelo}`;
    erpDom.drawerBadges.innerHTML = `
      <span class="badge badge-etapa-abierto">${escaparHtml(equipo.categoria)}</span>
      <span class="badge ${badgeClass}">${escaparHtml(equipo.estado)}</span>
      <span class="badge badge-equipo">${ticketsAsociados.length} ticket(s)</span>
      ${esCriticoRenovacion ? '<span class="badge badge-equipo-critico">⚠ Crítico (&gt;3 tickets · Candidato a renovación)</span>' : ''}
    `;

    const asignacionTxt = equipo.asignadoA?.codigoUsuario
      ? `${equipo.asignadoA.nombreUsuario} (${equipo.asignadoA.codigoUsuario} · ${equipo.asignadoA.area})`
      : 'En Bodega';

    const codUsr = String(equipo.asignadoA?.codigoUsuario || '').trim().toUpperCase();
    const clienteAsociado = codUsr ? mapaUserCliente.get(codUsr) : null;
    const empresaHtml = clienteAsociado
      ? `<button type="button" class="crm-inline-link" data-open-cliente-erp="${escaparHtml(clienteAsociado.id || clienteAsociado.codigo)}">🏢 ${escaparHtml(clienteAsociado.nombre)} (${escaparHtml(clienteAsociado.codigo)})</button>`
      : 'Sin empresa vinculada';

    erpDom.drawerMeta.innerHTML = `
      <div class="drawer-meta-item"><span>N° de Serie</span><strong>${escaparHtml(equipo.numeroSerie || 'Sin registro')}</strong></div>
      <div class="drawer-meta-item"><span>Asignación actual</span><strong>${escaparHtml(asignacionTxt)}</strong></div>
      <div class="drawer-meta-item"><span>Empresa / Cliente</span><strong>${empresaHtml}</strong></div>
      <div class="drawer-meta-item"><span>Fecha asignación</span><strong>${escaparHtml(formatearFechaSantiago(equipo.asignadoA?.fechaAsignacion))}</strong></div>
      <div class="drawer-meta-item"><span>Alta en inventario</span><strong>${escaparHtml(formatearFechaSantiago(equipo.creadoEn))}</strong></div>
    `;

    erpDom.drawerNotas.textContent = equipo.notas
      ? `Notas técnicas: ${equipo.notas}`
      : 'Sin especificaciones o notas adicionales registradas.';

    const esDeBaja = equipo.estado === ESTADOS_EQUIPO.DE_BAJA;
    const estaAsignado = Boolean(equipo.asignadoA?.codigoUsuario);

    erpDom.drawerAcciones.innerHTML = `
      <button type="button" class="btn-action btn-action-extender" data-erp-accion="asignar" data-id="${escaparHtml(idEq)}" ${esDeBaja ? 'disabled' : ''}>
        ${estaAsignado ? 'Reasignar Usuario' : 'Asignar a Usuario'}
      </button>
      ${estaAsignado ? `<button type="button" class="btn-action" data-erp-accion="devolver" data-id="${escaparHtml(idEq)}">Devolver a Bodega</button>` : ''}
      <button type="button" class="btn-action" data-erp-accion="editar" data-id="${escaparHtml(idEq)}">Editar Ficha</button>
    `;

    const historial = Array.isArray(equipo.historial) ? [...equipo.historial] : [];
    historial.sort((a, b) => new Date(b?.fecha || 0).getTime() - new Date(a?.fecha || 0).getTime());

    erpDom.drawerTimeline.innerHTML = historial.length
      ? historial
          .map((ev) => {
            const botonTicket = ev.ticketId
              ? `<button type="button" class="template-chip" style="margin-top: 6px;" data-abrir-ticket-desde-equipo="${escaparHtml(ev.ticketId)}">Ver ticket ${escaparHtml(ev.ticketId)}</button>`
              : '';
            return `
              <div class="timeline-item">
                <div class="timeline-item-head">
                  <strong>${escaparHtml(ev.tipo ? ev.tipo.toUpperCase() : 'EVENTO')}${ev.usuarioNombre ? ` · ${escaparHtml(ev.usuarioNombre)}` : ''}</strong>
                  <span>${escaparHtml(formatearFechaSantiago(ev.fecha))}</span>
                </div>
                <p>${escaparHtml(ev.detalle)}</p>
                ${botonTicket}
              </div>
            `;
          })
          .join('')
      : '<span class="field-hint">Sin movimientos registrados aún.</span>';
  }

  function abrirDrawerEquipo(equipoId) {
    const { equipos } = getState();
    const equipo = equipos.find((e) => (e.id || e.codigo) === equipoId || e.codigo === equipoId);
    if (!equipo) return;
    if (typeof onCambiarAVistaErp === 'function') {
      onCambiarAVistaErp();
    }
    erpEstado.equipoDetalleId = equipo.id || equipo.codigo;
    if (erpDom.feedbackMantencion) {
      mostrarFeedback(erpDom.feedbackMantencion, '', '');
    }
    if (erpDom.inputMantencionObs) {
      erpDom.inputMantencionObs.value = '';
    }
    erpDom.drawer.classList.remove('oculto');
    renderizarDrawerEquipo();
  }

  function cerrarDrawerEquipo() {
    erpDom.drawer.classList.add('oculto');
    erpEstado.equipoDetalleId = null;
  }

  function abrirModalEquipo(equipo = null) {
    erpEstado.modalEditandoEquipo = equipo;
    erpDom.formEquipo.reset();
    mostrarFeedback(erpDom.feedbackModalForm, '', '');

    if (equipo) {
      erpDom.modalFormTitulo.textContent = `Editar Equipo (${equipo.codigo})`;
      erpDom.inputCategoria.value = equipo.categoria;
      erpDom.inputEstado.value = equipo.estado;
      erpDom.inputMarca.value = equipo.marca;
      erpDom.inputModelo.value = equipo.modelo;
      erpDom.inputSerie.value = equipo.numeroSerie || '';
      erpDom.inputNotas.value = equipo.notas || '';
      erpDom.asignacionInicialWrap.classList.add('oculto');
    } else {
      erpDom.modalFormTitulo.textContent = 'Registrar Nuevo Equipo';
      erpDom.inputEstado.value = ESTADOS_EQUIPO.DISPONIBLE;
      erpDom.asignacionInicialWrap.classList.remove('oculto');
      poblarSelectUsuarios(erpDom.selectUsuarioInicial, true, '— Dejar en Bodega —');
      erpDom.inputObsInicial.value = '';
    }

    erpDom.modalForm.classList.remove('oculto');
    erpDom.inputMarca.focus();
  }

  function cerrarModalEquipo() {
    erpDom.modalForm.classList.add('oculto');
    erpEstado.modalEditandoEquipo = null;
  }

  function abrirModalAsignar(equipo) {
    const { usuarios } = getState();
    if (!usuarios.length) {
      mostrarFeedback(erpDom.feedback, 'error', 'No hay usuarios USR-XXXXXX registrados para asignar equipos.');
      return;
    }
    erpEstado.modalAsignandoEquipo = equipo;
    erpDom.modalAsignarInfo.innerHTML = `
      <strong>${escaparHtml(equipo.codigo)}</strong> · ${escaparHtml(equipo.categoria)} ${escaparHtml(equipo.marca)} ${escaparHtml(equipo.modelo)}<br>
      S/N: <strong>${escaparHtml(equipo.numeroSerie || 'Sin serie')}</strong>
    `;
    poblarSelectUsuarios(erpDom.selectUsuarioAsignar, false);
    if (equipo.asignadoA?.codigoUsuario) {
      erpDom.selectUsuarioAsignar.value = equipo.asignadoA.codigoUsuario;
    }
    erpDom.inputObsAsignar.value = '';
    mostrarFeedback(erpDom.feedbackModalAsignar, '', '');
    erpDom.modalAsignar.classList.remove('oculto');
  }

  function cerrarModalAsignar() {
    erpDom.modalAsignar.classList.add('oculto');
    erpEstado.modalAsignandoEquipo = null;
  }

  function abrirModalDevolver(equipo) {
    erpEstado.modalDevolviendoEquipo = equipo;
    erpDom.modalDevolverInfo.innerHTML = `
      <strong>${escaparHtml(equipo.codigo)}</strong> · ${escaparHtml(equipo.marca)} ${escaparHtml(equipo.modelo)}<br>
      Asignado actualmente a: <strong>${escaparHtml(equipo.asignadoA?.nombreUsuario || '—')} (${escaparHtml(equipo.asignadoA?.codigoUsuario || '—')})</strong>
    `;
    erpDom.selectEstadoDevolver.value = ESTADOS_EQUIPO.DISPONIBLE;
    erpDom.inputObsDevolver.value = '';
    mostrarFeedback(erpDom.feedbackModalDevolver, '', '');
    erpDom.modalDevolver.classList.remove('oculto');
  }

  function cerrarModalDevolver() {
    erpDom.modalDevolver.classList.add('oculto');
    erpEstado.modalDevolviendoEquipo = null;
  }

  function exportarInventarioCsv() {
    const filtrados = obtenerEquiposFiltrados();
    if (!filtrados.length) {
      mostrarFeedback(erpDom.feedback, 'info', 'No hay equipos filtrados para exportar a CSV.');
      return;
    }
    const conteo = calcularConteoTicketsPorEquipo();
    const csv = generarCsvInventario(filtrados, conteo, { separador: ';', incluirBom: true });
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const enlace = document.createElement('a');
    const fechaClave = obtenerClaveDiaSantiago(new Date());
    enlace.href = url;
    enlace.download = `inventario-equipos-${fechaClave}.csv`;
    document.body.appendChild(enlace);
    enlace.click();
    document.body.removeChild(enlace);
    URL.revokeObjectURL(url);
    mostrarFeedback(erpDom.feedback, 'success', `Exportados ${filtrados.length} equipo(s) a inventario-equipos-${fechaClave}.csv.`);
  }

  function manejarClickTablaOAccion(event) {
    const btnCliente = event.target.closest('[data-open-cliente-erp]');
    if (btnCliente) {
      event.stopPropagation();
      const clienteId = btnCliente.dataset.openClienteErp;
      cerrarDrawerEquipo();
      if (typeof onAbrirCliente === 'function') {
        onAbrirCliente(clienteId);
      }
      return;
    }

    const btnAccion = event.target.closest('[data-erp-accion][data-id]');
    const { equipos } = getState();

    if (btnAccion) {
      event.stopPropagation();
      const equipo = equipos.find((e) => (e.id || e.codigo) === btnAccion.dataset.id);
      if (!equipo) return;
      const accion = btnAccion.dataset.erpAccion;
      if (accion === 'asignar') abrirModalAsignar(equipo);
      else if (accion === 'devolver') abrirModalDevolver(equipo);
      else if (accion === 'editar') abrirModalEquipo(equipo);
      return;
    }

    const triggerDetalle = event.target.closest('[data-open-equipo]');
    if (triggerDetalle) {
      abrirDrawerEquipo(triggerDetalle.dataset.openEquipo);
    }
  }

  function enlazarEventosErp() {
    erpDom.buscar.addEventListener('input', (e) => {
      erpEstado.busqueda = e.target.value;
      renderizarErp();
    });
    erpDom.filtroEstado.addEventListener('change', (e) => {
      erpEstado.filtroEstado = e.target.value;
      renderizarErp();
    });
    erpDom.filtroCategoria.addEventListener('change', (e) => {
      erpEstado.filtroCategoria = e.target.value;
      renderizarErp();
    });

    erpDom.btnNuevo.addEventListener('click', () => abrirModalEquipo(null));
    erpDom.btnExportCsv.addEventListener('click', exportarInventarioCsv);
    erpDom.tablaBody.addEventListener('click', manejarClickTablaOAccion);
    erpDom.drawerAcciones.addEventListener('click', manejarClickTablaOAccion);

    erpDom.btnCerrarDrawer.addEventListener('click', cerrarDrawerEquipo);
    erpDom.drawer.addEventListener('click', (e) => {
      if (e.target === erpDom.drawer) cerrarDrawerEquipo();
    });
    erpDom.drawerMeta.addEventListener('click', (e) => {
      const btnCliente = e.target.closest('[data-open-cliente-erp]');
      if (!btnCliente) return;
      const clienteId = btnCliente.dataset.openClienteErp;
      cerrarDrawerEquipo();
      if (typeof onAbrirCliente === 'function') {
        onAbrirCliente(clienteId);
      }
    });
    erpDom.drawerTimeline.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-abrir-ticket-desde-equipo]');
      if (!btn) return;
      const ticketId = btn.dataset.abrirTicketDesdeEquipo;
      cerrarDrawerEquipo();
      if (typeof onAbrirTicket === 'function') {
        onAbrirTicket(ticketId);
      }
    });

    // Submit Mantenimiento Preventivo desde Hoja de Vida
    erpDom.formMantencion?.addEventListener('submit', async (event) => {
      event.preventDefault();
      mostrarFeedback(erpDom.feedbackMantencion, '', '');
      const { equipos } = getState();
      const equipo = equipos.find((e) => (e.id || e.codigo) === erpEstado.equipoDetalleId);
      if (!equipo) return;

      erpDom.btnMantencion.disabled = true;
      erpDom.btnMantencion.textContent = 'Registrando...';
      try {
        await registrarMantenimientoPreventivo({
          equipo,
          observacion: erpDom.inputMantencionObs.value
        });
        erpDom.inputMantencionObs.value = '';
        mostrarFeedback(erpDom.feedbackMantencion, 'success', 'Mantenimiento preventivo registrado en la hoja de vida.');
      } catch (err) {
        mostrarFeedback(erpDom.feedbackMantencion, 'error', err.message || 'No se pudo registrar el mantenimiento.');
      } finally {
        erpDom.btnMantencion.disabled = false;
        erpDom.btnMantencion.textContent = 'Registrar Mantenimiento Preventivo';
      }
    });

    // Submit Alta / Edición
    erpDom.formEquipo.addEventListener('submit', async (event) => {
      event.preventDefault();
      mostrarFeedback(erpDom.feedbackModalForm, '', '');
      const { equipos, usuarios } = getState();

      erpDom.btnConfirmarEquipo.disabled = true;
      erpDom.btnConfirmarEquipo.textContent = 'Guardando...';

      try {
        if (erpEstado.modalEditandoEquipo) {
          await editarEquipo({
            equipo: erpEstado.modalEditandoEquipo,
            categoria: erpDom.inputCategoria.value,
            estado: erpDom.inputEstado.value,
            marca: erpDom.inputMarca.value,
            modelo: erpDom.inputModelo.value,
            numeroSerie: erpDom.inputSerie.value,
            notas: erpDom.inputNotas.value
          });
          cerrarModalEquipo();
          mostrarFeedback(erpDom.feedback, 'success', 'Equipo actualizado correctamente.');
        } else {
          const userIdInicial = erpDom.selectUsuarioInicial.value;
          const usuarioAsignado = userIdInicial
            ? usuarios.find((u) => u.user_id === userIdInicial) || null
            : null;
          const res = await registrarEquipo(
            {
              categoria: erpDom.inputCategoria.value,
              estado: usuarioAsignado ? ESTADOS_EQUIPO.ASIGNADO : erpDom.inputEstado.value,
              marca: erpDom.inputMarca.value,
              modelo: erpDom.inputModelo.value,
              numeroSerie: erpDom.inputSerie.value,
              notas: erpDom.inputNotas.value,
              usuarioAsignado,
              observacionAsignacion: erpDom.inputObsInicial.value
            },
            equipos
          );
          cerrarModalEquipo();
          mostrarFeedback(erpDom.feedback, 'success', `Equipo ${res.equipo.codigo} registrado en inventario.`);
        }
      } catch (error) {
        mostrarFeedback(erpDom.feedbackModalForm, 'error', error.message || 'No se pudo guardar el equipo.');
      } finally {
        erpDom.btnConfirmarEquipo.disabled = false;
        erpDom.btnConfirmarEquipo.textContent = 'Guardar Equipo';
      }
    });

    erpDom.btnCerrarModalEquipo.addEventListener('click', cerrarModalEquipo);
    erpDom.btnCancelarModalEquipo.addEventListener('click', cerrarModalEquipo);

    // Submit Asignar
    erpDom.formAsignar.addEventListener('submit', async (event) => {
      event.preventDefault();
      const equipo = erpEstado.modalAsignandoEquipo;
      if (!equipo) return;

      const { usuarios } = getState();
      const usuario = usuarios.find((u) => u.user_id === erpDom.selectUsuarioAsignar.value);
      if (!usuario) {
        mostrarFeedback(erpDom.feedbackModalAsignar, 'error', 'Selecciona un usuario válido.');
        return;
      }

      erpDom.btnConfirmarAsignar.disabled = true;
      erpDom.btnConfirmarAsignar.textContent = 'Asignando...';
      try {
        await asignarEquipo({
          equipo,
          usuario,
          observacion: erpDom.inputObsAsignar.value
        });
        cerrarModalAsignar();
        mostrarFeedback(erpDom.feedback, 'success', `${equipo.codigo} asignado a ${usuario.nombre_apellido} (${usuario.user_id}).`);
      } catch (error) {
        mostrarFeedback(erpDom.feedbackModalAsignar, 'error', error.message || 'No se pudo asignar el equipo.');
      } finally {
        erpDom.btnConfirmarAsignar.disabled = false;
        erpDom.btnConfirmarAsignar.textContent = 'Confirmar Asignación';
      }
    });

    erpDom.btnCerrarModalAsignar.addEventListener('click', cerrarModalAsignar);
    erpDom.btnCancelarModalAsignar.addEventListener('click', cerrarModalAsignar);

    // Submit Devolver
    erpDom.formDevolver.addEventListener('submit', async (event) => {
      event.preventDefault();
      const equipo = erpEstado.modalDevolviendoEquipo;
      if (!equipo) return;

      erpDom.btnConfirmarDevolver.disabled = true;
      erpDom.btnConfirmarDevolver.textContent = 'Procesando...';
      try {
        await devolverEquipoABodega({
          equipo,
          nuevoEstado: erpDom.selectEstadoDevolver.value,
          observacion: erpDom.inputObsDevolver.value
        });
        cerrarModalDevolver();
        mostrarFeedback(erpDom.feedback, 'success', `${equipo.codigo} devuelto a bodega (${erpDom.selectEstadoDevolver.value}).`);
      } catch (error) {
        mostrarFeedback(erpDom.feedbackModalDevolver, 'error', error.message || 'No se pudo registrar la devolución.');
      } finally {
        erpDom.btnConfirmarDevolver.disabled = false;
        erpDom.btnConfirmarDevolver.textContent = 'Confirmar Devolución';
      }
    });

    erpDom.btnCerrarModalDevolver.addEventListener('click', cerrarModalDevolver);
    erpDom.btnCancelarModalDevolver.addEventListener('click', cerrarModalDevolver);
  }

  return {
    capturarElementosErp,
    enlazarEventosErp,
    renderizarErp,
    abrirDrawerEquipo,
    cerrarDrawerEquipo
  };
}
