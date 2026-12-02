/**
 * Controlador modular de Órdenes de Trabajo (OT), Cotizaciones Comerciales (CLP)
 * y Vista Previa / Impresión PDF limpia dentro de Operaciones (ERP).
 */

import { normalizarFechaOpcional, obtenerClaveDiaSantiago } from '../tickets/ticketRules.js';
import {
  EMPRESA_EMISORA_DEFECTO,
  ESTADOS_COTIZACION,
  ESTADOS_COTIZACION_VALIDOS,
  ESTADOS_OT,
  ESTADOS_OT_VALIDOS,
  TIPOS_TRABAJO_OT,
  calcularCostoMaterialesOt,
  calcularMetricasCotizaciones,
  calcularMetricasOt,
  calcularSubtotalLineaCotizacion,
  calcularTotalesCotizacion,
  formatearClp,
  generarCsvCotizaciones,
  generarCsvOrdenesTrabajo
} from './erpRules.js';
import {
  cambiarEstadoCotizacion,
  editarCotizacion,
  editarOrdenTrabajo,
  registrarCotizacion,
  registrarOrdenTrabajo
} from './erpService.js';

const CLASE_ESTADO_OT = Object.freeze({
  [ESTADOS_OT.PENDIENTE]: 'badge-estado-pendiente',
  [ESTADOS_OT.EN_EJECUCION]: 'badge-etapa-en_proceso',
  [ESTADOS_OT.COMPLETADA]: 'badge-estado-resuelto',
  [ESTADOS_OT.FACTURADA]: 'badge-crm-servicio'
});

const CLASE_ESTADO_COT = Object.freeze({
  [ESTADOS_COTIZACION.BORRADOR]: 'badge-etapa-nulo',
  [ESTADOS_COTIZACION.ENVIADA]: 'badge-etapa-en_proceso',
  [ESTADOS_COTIZACION.APROBADA]: 'badge-crm-activo',
  [ESTADOS_COTIZACION.RECHAZADA]: 'badge-crm-suspendido',
  [ESTADOS_COTIZACION.FACTURADA]: 'badge-crm-servicio'
});

export function crearControladorErpComercial({
  getState,
  escaparHtml,
  formatearFechaSantiago,
  mostrarFeedback,
  onCambiarAVistaErp
}) {
  const dom = {};
  const estado = {
    subtab: 'inventario', // 'inventario' | 'ot' | 'cotizaciones'
    otBusqueda: '',
    otFiltroTipo: 'todos',
    otFiltroEstado: 'todos',
    otEditando: null,
    otMaterialesDraft: [],
    cotBusqueda: '',
    cotFiltroEstado: 'todos',
    cotEditando: null,
    cotItemsDraft: []
  };

  function capturarElementos() {
    // Subtabs dentro de Vista ERP
    dom.subtabBtns = document.querySelectorAll('[data-erp-subtab]');
    dom.panelInventario = document.getElementById('erp-panel-inventario');
    dom.panelOt = document.getElementById('erp-panel-ot');
    dom.panelCotizaciones = document.getElementById('erp-panel-cotizaciones');

    // OT
    dom.otMetricsGrid = document.getElementById('ot-metrics-grid');
    dom.otBuscar = document.getElementById('ot-buscar');
    dom.otFiltroTipo = document.getElementById('ot-filtro-tipo');
    dom.otFiltroEstado = document.getElementById('ot-filtro-estado');
    dom.btnNuevaOt = document.getElementById('btn-ot-nueva');
    dom.btnExportOtCsv = document.getElementById('btn-ot-export-csv');
    dom.otResultadosCount = document.getElementById('ot-resultados-count');
    dom.otFeedback = document.getElementById('ot-feedback');
    dom.otTablaBody = document.getElementById('ot-tabla-body');

    // Modal OT
    dom.modalOt = document.getElementById('modal-ot-form');
    dom.modalOtTitulo = document.getElementById('modal-ot-form-titulo');
    dom.formOt = document.getElementById('form-modal-ot');
    dom.otClienteSelect = document.getElementById('ot-cliente-select');
    dom.otClienteNombre = document.getElementById('ot-cliente-nombre');
    dom.otClienteRut = document.getElementById('ot-cliente-rut');
    dom.otTicketId = document.getElementById('ot-ticket-id');
    dom.otEquipoCodigo = document.getElementById('ot-equipo-codigo');
    dom.otTecnico = document.getElementById('ot-tecnico');
    dom.otTipo = document.getElementById('ot-tipo');
    dom.otEstado = document.getElementById('ot-estado');
    dom.otFecha = document.getElementById('ot-fecha');
    dom.otHoras = document.getElementById('ot-horas');
    dom.otDiagnostico = document.getElementById('ot-diagnostico');
    dom.otObservaciones = document.getElementById('ot-observaciones');
    dom.otMaterialesList = document.getElementById('ot-materiales-list');
    dom.btnOtAddMaterial = document.getElementById('btn-ot-add-material');
    dom.otMaterialesTotal = document.getElementById('ot-materiales-total');
    dom.feedbackModalOt = document.getElementById('modal-ot-feedback');
    dom.btnConfirmarOt = document.getElementById('btn-confirmar-modal-ot');
    dom.btnCerrarModalOt = document.getElementById('btn-cerrar-modal-ot');
    dom.btnCancelarModalOt = document.getElementById('btn-cancelar-modal-ot');

    // Cotizaciones
    dom.cotMetricsGrid = document.getElementById('cot-metrics-grid');
    dom.cotBuscar = document.getElementById('cot-buscar');
    dom.cotFiltroEstado = document.getElementById('cot-filtro-estado');
    dom.btnNuevaCot = document.getElementById('btn-cot-nueva');
    dom.btnExportCotCsv = document.getElementById('btn-cot-export-csv');
    dom.cotResultadosCount = document.getElementById('cot-resultados-count');
    dom.cotFeedback = document.getElementById('cot-feedback');
    dom.cotTablaBody = document.getElementById('cot-tabla-body');

    // Modal Cotización
    dom.modalCot = document.getElementById('modal-cot-form');
    dom.modalCotTitulo = document.getElementById('modal-cot-form-titulo');
    dom.formCot = document.getElementById('form-modal-cot');
    dom.cotClienteSelect = document.getElementById('cot-cliente-select');
    dom.cotClienteNombre = document.getElementById('cot-cliente-nombre');
    dom.cotClienteRut = document.getElementById('cot-cliente-rut');
    dom.cotContactoNombre = document.getElementById('cot-contacto-nombre');
    dom.cotContactoEmail = document.getElementById('cot-contacto-email');
    dom.cotOrigenRef = document.getElementById('cot-origen-ref');
    dom.cotEstado = document.getElementById('cot-estado');
    dom.cotValidezDias = document.getElementById('cot-validez-dias');
    dom.cotCondiciones = document.getElementById('cot-condiciones');
    dom.cotItemsList = document.getElementById('cot-items-list');
    dom.btnCotAddItem = document.getElementById('btn-cot-add-item');
    dom.cotLiveNeto = document.getElementById('cot-live-neto');
    dom.cotLiveIva = document.getElementById('cot-live-iva');
    dom.cotLiveTotal = document.getElementById('cot-live-total');
    dom.feedbackModalCot = document.getElementById('modal-cot-feedback');
    dom.btnConfirmarCot = document.getElementById('btn-confirmar-modal-cot');
    dom.btnCerrarModalCot = document.getElementById('btn-cerrar-modal-cot');
    dom.btnCancelarModalCot = document.getElementById('btn-cancelar-modal-cot');

    // Modal PDF Imprimible
    dom.modalPdf = document.getElementById('modal-documento-pdf');
    dom.pdfTituloBarra = document.getElementById('pdf-modal-titulo');
    dom.pdfArea = document.getElementById('documento-imprimible-area');
    dom.btnPdfImprimir = document.getElementById('btn-pdf-imprimir');
    dom.btnPdfCerrar = document.getElementById('btn-pdf-cerrar');
  }

  function cambiarSubtab(subtab) {
    if (!['inventario', 'ot', 'cotizaciones'].includes(subtab)) return;
    estado.subtab = subtab;

    dom.subtabBtns.forEach((btn) => {
      const activo = btn.dataset.erpSubtab === subtab;
      btn.classList.toggle('activo', activo);
      btn.setAttribute('aria-selected', activo ? 'true' : 'false');
    });

    if (dom.panelInventario) dom.panelInventario.classList.toggle('oculto', subtab !== 'inventario');
    if (dom.panelOt) dom.panelOt.classList.toggle('oculto', subtab !== 'ot');
    if (dom.panelCotizaciones) dom.panelCotizaciones.classList.toggle('oculto', subtab !== 'cotizaciones');
  }

  function descargarCsv(contenido, filename) {
    const blob = new Blob([contenido], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const enlace = document.createElement('a');
    enlace.href = url;
    enlace.download = filename;
    document.body.appendChild(enlace);
    enlace.click();
    document.body.removeChild(enlace);
    URL.revokeObjectURL(url);
  }

  function obtenerOrdenesFiltradas() {
    const { ordenesTrabajo = [], busquedaGlobal = '' } = getState();
    const texto = (estado.otBusqueda || busquedaGlobal || '').trim().toLowerCase();

    return ordenesTrabajo.filter((ot) => {
      if (estado.otFiltroTipo !== 'todos' && ot.tipoTrabajo !== estado.otFiltroTipo) return false;
      if (estado.otFiltroEstado !== 'todos' && ot.estado !== estado.otFiltroEstado) return false;
      if (texto) {
        const pajar = [
          ot.codigo,
          ot.clienteNombre,
          ot.clienteRut,
          ot.ticketId,
          ot.equipoCodigo,
          ot.tecnicoAsignado,
          ot.tipoTrabajo,
          ot.diagnosticoYTrabajos
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!pajar.includes(texto)) return false;
      }
      return true;
    });
  }

  function obtenerCotizacionesFiltradas() {
    const { cotizaciones = [], busquedaGlobal = '' } = getState();
    const texto = (estado.cotBusqueda || busquedaGlobal || '').trim().toLowerCase();

    return cotizaciones.filter((cot) => {
      if (estado.cotFiltroEstado !== 'todos' && cot.estado !== estado.cotFiltroEstado) return false;
      if (texto) {
        const pajar = [
          cot.codigo,
          cot.clienteNombre,
          cot.clienteRut,
          cot.contactoNombre,
          cot.contactoEmail,
          cot.origenRef
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!pajar.includes(texto)) return false;
      }
      return true;
    });
  }

  function renderizarOrdenesTrabajo() {
    if (!dom.otMetricsGrid || !dom.otTablaBody) return;
    const { ordenesTrabajo = [] } = getState();
    const metricas = calcularMetricasOt(ordenesTrabajo, new Date());

    dom.otMetricsGrid.innerHTML = `
      <article class="metric-card" data-ot-kpi="pendientes">
        <div class="metric-label">OT Pendientes</div>
        <div class="metric-value">${metricas.pendientes}</div>
        <div class="metric-sub">Por iniciar o programar</div>
      </article>
      <article class="metric-card" data-ot-kpi="ejecucion">
        <div class="metric-label">En Ejecución</div>
        <div class="metric-value">${metricas.enEjecucion}</div>
        <div class="metric-sub">Trabajos actualmente en curso</div>
      </article>
      <article class="metric-card metric-success" data-ot-kpi="completadas-mes">
        <div class="metric-label">Completadas del Mes</div>
        <div class="metric-value">${metricas.completadasMes}</div>
        <div class="metric-sub">Completadas o facturadas este mes</div>
      </article>
      <article class="metric-card" data-ot-kpi="horas-tecnicas">
        <div class="metric-label">Horas Técnicas</div>
        <div class="metric-value">${metricas.horasTecnicasTotal} h</div>
        <div class="metric-sub">Este mes: ${metricas.horasTecnicasMes} h registradas</div>
      </article>
    `;

    const filtradas = obtenerOrdenesFiltradas();
    if (dom.otResultadosCount) {
      dom.otResultadosCount.textContent = `${filtradas.length} orden(es)`;
    }

    if (!filtradas.length) {
      dom.otTablaBody.innerHTML = `
        <tr>
          <td colspan="7" style="text-align: center; padding: 36px 16px; color: var(--text-muted);">
            ${ordenesTrabajo.length === 0
              ? 'No hay Órdenes de Trabajo registradas aún. Haz clic en "+ Nueva Orden de Trabajo" para comenzar.'
              : 'No hay Órdenes de Trabajo que coincidan con los filtros aplicados.'}
          </td>
        </tr>
      `;
      return;
    }

    dom.otTablaBody.innerHTML = filtradas
      .map((ot) => {
        const idOt = ot.id || ot.codigo;
        const badgeEstado = CLASE_ESTADO_OT[ot.estado] || 'badge-etapa-nulo';
        const costoMat = calcularCostoMaterialesOt(ot.materialesUsados);
        const horas = Number(ot.horasTecnicas ?? ot.horasTécnicas ?? 0);
        const refsHtml = [
          ot.ticketId ? `<code>${escaparHtml(ot.ticketId)}</code>` : '',
          ot.equipoCodigo ? `<span class="equipment-code-pill">${escaparHtml(ot.equipoCodigo)}</span>` : ''
        ]
          .filter(Boolean)
          .join(' ');

        return `
          <tr data-ot-accion="editar" data-id="${escaparHtml(idOt)}">
            <td>
              <span class="equipment-code-pill">${escaparHtml(ot.codigo)}</span>
              <span class="table-sub">${escaparHtml(ot.fechaProgramada || formatearFechaSantiago(ot.creadoEn))}</span>
            </td>
            <td>
              <strong>${escaparHtml(ot.clienteNombre)}</strong>
              <span class="table-sub">${escaparHtml(ot.clienteRut || 'Sin RUT')}</span>
            </td>
            <td>${refsHtml || '<span class="table-sub">Sin referencia</span>'}</td>
            <td><span class="badge badge-crm-servicio">${escaparHtml(ot.tipoTrabajo)}</span></td>
            <td>
              <strong>${escaparHtml(ot.tecnicoAsignado)}</strong>
              <span class="table-sub">${horas} h · Mat: ${escaparHtml(formatearClp(costoMat))}</span>
            </td>
            <td><span class="badge ${badgeEstado}">${escaparHtml(ot.estado)}</span></td>
            <td>
              <div class="table-actions-cell">
                <button type="button" class="btn-action" data-ot-accion="editar" data-id="${escaparHtml(idOt)}">
                  Ver / Editar OT
                </button>
                <button type="button" class="btn-action btn-action-extender" data-ot-accion="pdf" data-id="${escaparHtml(idOt)}">
                  Imprimir PDF
                </button>
              </div>
            </td>
          </tr>
        `;
      })
      .join('');
  }

  function calcularFechaVigencia(cot) {
    const creada = normalizarFechaOpcional(cot?.creadoEn);
    if (!creada) return '—';
    const dias = Math.max(1, Number(cot?.validezDias) || 15);
    const vence = new Date(creada.getTime() + dias * 86400000);
    return formatearFechaSantiago(vence).split(',')[0];
  }

  function renderizarCotizaciones() {
    if (!dom.cotMetricsGrid || !dom.cotTablaBody) return;
    const { cotizaciones = [] } = getState();
    const metricas = calcularMetricasCotizaciones(cotizaciones, new Date());

    dom.cotMetricsGrid.innerHTML = `
      <article class="metric-card" data-cot-kpi="total-mes">
        <div class="metric-label">Total Cotizado Mes</div>
        <div class="metric-value" style="font-size: 1.45rem;">${escaparHtml(formatearClp(metricas.totalCotizadoMesClp))}</div>
        <div class="metric-sub">Bruto CLP vigente del mes</div>
      </article>
      <article class="metric-card" data-cot-kpi="enviadas">
        <div class="metric-label">Cotizaciones Enviadas</div>
        <div class="metric-value">${metricas.enviadas}</div>
        <div class="metric-sub">En evaluación por el cliente</div>
      </article>
      <article class="metric-card metric-success" data-cot-kpi="aprobadas">
        <div class="metric-label">Aprobadas (Cierre %)</div>
        <div class="metric-value">${metricas.aprobadas} <span style="font-size: 1rem; font-weight: 700;">(${metricas.tasaCierrePct}%)</span></div>
        <div class="metric-sub">Tasa de cierre comercial</div>
      </article>
      <article class="metric-card ${metricas.pendientesFacturar > 0 ? 'metric-danger' : ''}" data-cot-kpi="pendientes-facturar">
        <div class="metric-label">Pendientes de Facturar</div>
        <div class="metric-value">${metricas.pendientesFacturar}</div>
        <div class="metric-sub">${escaparHtml(formatearClp(metricas.montoPendienteFacturarClp))} aprobados</div>
      </article>
    `;

    const filtradas = obtenerCotizacionesFiltradas();
    if (dom.cotResultadosCount) {
      dom.cotResultadosCount.textContent = `${filtradas.length} cotización(es)`;
    }

    if (!filtradas.length) {
      dom.cotTablaBody.innerHTML = `
        <tr>
          <td colspan="7" style="text-align: center; padding: 36px 16px; color: var(--text-muted);">
            ${cotizaciones.length === 0
              ? 'No hay cotizaciones registradas aún. Haz clic en "+ Nueva Cotización" para emitir la primera.'
              : 'No hay cotizaciones que coincidan con los filtros aplicados.'}
          </td>
        </tr>
      `;
      return;
    }

    dom.cotTablaBody.innerHTML = filtradas
      .map((cot) => {
        const idCot = cot.id || cot.codigo;
        const opcionesEstado = ESTADOS_COTIZACION_VALIDOS.map(
          (est) => `<option value="${escaparHtml(est)}" ${cot.estado === est ? 'selected' : ''}>${escaparHtml(est)}</option>`
        ).join('');
        const claseEstado = CLASE_ESTADO_COT[cot.estado] || 'badge-etapa-nulo';

        return `
          <tr data-cot-accion="editar" data-id="${escaparHtml(idCot)}">
            <td>
              <span class="equipment-code-pill">${escaparHtml(cot.codigo)}</span>
              ${cot.origenRef ? `<span class="table-sub">Ref: <code>${escaparHtml(cot.origenRef)}</code></span>` : ''}
            </td>
            <td>
              <strong>${escaparHtml(cot.clienteNombre)}</strong>
              <span class="table-sub">${escaparHtml(cot.clienteRut || 'Sin RUT')}</span>
            </td>
            <td>${escaparHtml(formatearFechaSantiago(cot.creadoEn))}</td>
            <td>
              <strong>${Number(cot.validezDias || 15)} días</strong>
              <span class="table-sub">Hasta ${escaparHtml(calcularFechaVigencia(cot))}</span>
            </td>
            <td>
              <strong>${escaparHtml(formatearClp(cot.totalBruto))}</strong>
              <span class="table-sub">Neto: ${escaparHtml(formatearClp(cot.subtotalNeto))}</span>
            </td>
            <td>
              <select
                class="kanban-stage-select ${claseEstado}"
                data-cot-estado-select="${escaparHtml(idCot)}"
                aria-label="Estado de ${escaparHtml(cot.codigo)}"
              >
                ${opcionesEstado}
              </select>
            </td>
            <td>
              <div class="table-actions-cell">
                <button type="button" class="btn-action" data-cot-accion="editar" data-id="${escaparHtml(idCot)}">
                  Editar
                </button>
                <button type="button" class="btn-action btn-action-extender" data-cot-accion="pdf" data-id="${escaparHtml(idCot)}">
                  PDF
                </button>
                <button type="button" class="btn-action" data-cot-accion="csv" data-id="${escaparHtml(idCot)}">
                  CSV
                </button>
              </div>
            </td>
          </tr>
        `;
      })
      .join('');
  }

  function renderizarErpComercial() {
    renderizarOrdenesTrabajo();
    renderizarCotizaciones();
  }

  // =========================
  // MODAL ORDEN DE TRABAJO
  // =========================

  function renderizarMaterialesDraft() {
    if (!dom.otMaterialesList) return;
    if (!estado.otMaterialesDraft.length) {
      dom.otMaterialesList.innerHTML = '<span class="field-hint">Sin materiales agregados. Haz clic en "+ Agregar material" si usaste repuestos o insumos.</span>';
    } else {
      dom.otMaterialesList.innerHTML = estado.otMaterialesDraft
        .map((mat, idx) => {
          const sub = Math.round((Number(mat.cantidad) || 0) * (Number(mat.costoUnitario) || 0));
          return `
            <div class="erp-line-row" data-ot-mat-idx="${idx}">
              <input type="text" data-ot-mat-field="descripcion" value="${escaparHtml(mat.descripcion)}" placeholder="Descripción material / repuesto" maxlength="160">
              <input type="number" data-ot-mat-field="cantidad" value="${Number(mat.cantidad) || 1}" min="0.1" step="any" title="Cantidad">
              <input type="number" data-ot-mat-field="costoUnitario" value="${Math.round(Number(mat.costoUnitario) || 0)}" min="0" step="1" title="Costo Unitario CLP">
              <span class="erp-line-total">${escaparHtml(formatearClp(sub))}</span>
              <button type="button" class="btn-action btn-action-rechazar" data-ot-mat-remove="${idx}" title="Quitar">×</button>
            </div>
          `;
        })
        .join('');
    }

    if (dom.otMaterialesTotal) {
      dom.otMaterialesTotal.textContent = formatearClp(calcularCostoMaterialesOt(estado.otMaterialesDraft));
    }
  }

  function poblarSelectsModalOt(equipoSeleccionado = '', tecnicoSeleccionado = '') {
    const { clientes = [], equipos = [], tecnicos = [] } = getState();
    if (dom.otClienteSelect) {
      dom.otClienteSelect.innerHTML = [
        '<option value="">— Seleccionar cliente CRM (o completar manual) —</option>',
        ...clientes.map((c) => {
          const idCli = c.id || c.codigo;
          return `<option value="${escaparHtml(idCli)}">${escaparHtml(c.codigo)} · ${escaparHtml(c.nombre)} (${escaparHtml(c.rut)})</option>`;
        })
      ].join('');
    }
    if (dom.otEquipoCodigo) {
      dom.otEquipoCodigo.innerHTML = [
        '<option value="">— Sin equipo asociado —</option>',
        ...equipos.map((e) => {
          const sel = e.codigo === equipoSeleccionado ? 'selected' : '';
          return `<option value="${escaparHtml(e.codigo)}" ${sel}>${escaparHtml(e.codigo)} · ${escaparHtml(e.marca)} ${escaparHtml(e.modelo)}</option>`;
        })
      ].join('');
    }
    if (dom.otTecnico) {
      const activos = tecnicos.filter((t) => t?.estado === 'Activo');
      const nombres = activos.map((t) => t.nombre);
      if (tecnicoSeleccionado && !nombres.includes(tecnicoSeleccionado)) {
        nombres.unshift(tecnicoSeleccionado);
      }
      if (!nombres.length) {
        nombres.push('Soporte Técnico');
      }
      dom.otTecnico.innerHTML = nombres
        .map((n) => `<option value="${escaparHtml(n)}">${escaparHtml(n)}</option>`)
        .join('');
    }
  }

  function abrirModalOt(orden = null, prefill = null) {
    estado.otEditando = orden;
    dom.formOt.reset();
    mostrarFeedback(dom.feedbackModalOt, '', '');

    if (orden) {
      dom.modalOtTitulo.textContent = `Editar Orden de Trabajo (${orden.codigo})`;
      poblarSelectsModalOt(orden.equipoCodigo || '', orden.tecnicoAsignado || '');
      dom.otClienteSelect.value = orden.clienteId || '';
      dom.otClienteNombre.value = orden.clienteNombre || '';
      dom.otClienteRut.value = orden.clienteRut || '';
      dom.otTicketId.value = orden.ticketId || '';
      dom.otEquipoCodigo.value = orden.equipoCodigo || '';
      dom.otTecnico.value = orden.tecnicoAsignado || dom.otTecnico.options[0]?.value || '';
      dom.otTipo.value = TIPOS_TRABAJO_OT.includes(orden.tipoTrabajo) ? orden.tipoTrabajo : TIPOS_TRABAJO_OT[0];
      dom.otEstado.value = ESTADOS_OT_VALIDOS.includes(orden.estado) ? orden.estado : ESTADOS_OT.PENDIENTE;
      dom.otFecha.value = orden.fechaProgramada || obtenerClaveDiaSantiago(new Date());
      dom.otHoras.value = String(Number(orden.horasTecnicas ?? orden.horasTécnicas ?? 0));
      dom.otDiagnostico.value = orden.diagnosticoYTrabajos || '';
      dom.otObservaciones.value = orden.observacionesCierre || '';
      estado.otMaterialesDraft = Array.isArray(orden.materialesUsados)
        ? orden.materialesUsados.map((m) => ({ ...m }))
        : [];
    } else {
      dom.modalOtTitulo.textContent = 'Nueva Orden de Trabajo (OT)';
      poblarSelectsModalOt(prefill?.equipoCodigo || '', prefill?.tecnicoAsignado || '');
      dom.otClienteSelect.value = prefill?.clienteId || '';
      dom.otClienteNombre.value = prefill?.clienteNombre || '';
      dom.otClienteRut.value = prefill?.clienteRut || '';
      dom.otTicketId.value = prefill?.ticketId || '';
      dom.otEquipoCodigo.value = prefill?.equipoCodigo || '';
      if (prefill?.tecnicoAsignado) {
        dom.otTecnico.value = prefill.tecnicoAsignado;
      }
      dom.otTipo.value = prefill?.tipoTrabajo || TIPOS_TRABAJO_OT[0];
      dom.otEstado.value = ESTADOS_OT.PENDIENTE;
      dom.otFecha.value = obtenerClaveDiaSantiago(new Date());
      dom.otHoras.value = '1';
      dom.otDiagnostico.value = prefill?.diagnosticoYTrabajos || '';
      dom.otObservaciones.value = '';
      estado.otMaterialesDraft = [];
    }

    renderizarMaterialesDraft();
    dom.modalOt.classList.remove('oculto');
    dom.otClienteNombre.focus();
  }

  function cerrarModalOt() {
    if (!dom.modalOt) return;
    dom.modalOt.classList.add('oculto');
    estado.otEditando = null;
  }

  // =========================
  // MODAL COTIZACIÓN
  // =========================

  function actualizarTotalesCotizacionLive() {
    const totales = calcularTotalesCotizacion(estado.cotItemsDraft);
    if (dom.cotLiveNeto) dom.cotLiveNeto.textContent = formatearClp(totales.subtotalNeto);
    if (dom.cotLiveIva) dom.cotLiveIva.textContent = formatearClp(totales.iva19);
    if (dom.cotLiveTotal) dom.cotLiveTotal.textContent = formatearClp(totales.totalBruto);
  }

  function renderizarItemsCotDraft() {
    if (!dom.cotItemsList) return;
    if (!estado.cotItemsDraft.length) {
      dom.cotItemsList.innerHTML = '<span class="field-hint">Agrega al menos un ítem para calcular Neto + IVA 19%.</span>';
    } else {
      dom.cotItemsList.innerHTML = estado.cotItemsDraft
        .map((it, idx) => {
          const sub = calcularSubtotalLineaCotizacion(it);
          return `
            <div class="erp-line-row erp-line-row-cot" data-cot-item-idx="${idx}">
              <input type="text" data-cot-item-field="descripcion" value="${escaparHtml(it.descripcion)}" placeholder="Descripción servicio / producto" maxlength="200">
              <input type="number" data-cot-item-field="cantidad" value="${Number(it.cantidad) || 1}" min="0.1" step="any" title="Cantidad">
              <input type="number" data-cot-item-field="precioUnitario" value="${Math.round(Number(it.precioUnitario) || 0)}" min="0" step="1" title="Precio Unitario Neto CLP">
              <input type="number" data-cot-item-field="descuentoPct" value="${Number(it.descuentoPct) || 0}" min="0" max="100" step="any" title="Descuento %">
              <span class="erp-line-total">${escaparHtml(formatearClp(sub))}</span>
              <button type="button" class="btn-action btn-action-rechazar" data-cot-item-remove="${idx}" title="Quitar ítem">×</button>
            </div>
          `;
        })
        .join('');
    }

    actualizarTotalesCotizacionLive();
  }

  function poblarClientesModalCot() {
    const { clientes = [] } = getState();
    if (!dom.cotClienteSelect) return;
    dom.cotClienteSelect.innerHTML = [
      '<option value="">— Seleccionar cliente CRM (o completar manual) —</option>',
      ...clientes.map((c) => {
        const idCli = c.id || c.codigo;
        return `<option value="${escaparHtml(idCli)}">${escaparHtml(c.codigo)} · ${escaparHtml(c.nombre)} (${escaparHtml(c.rut)})</option>`;
      })
    ].join('');
  }

  function abrirModalCotizacion(cotizacion = null, prefill = null) {
    estado.cotEditando = cotizacion;
    dom.formCot.reset();
    mostrarFeedback(dom.feedbackModalCot, '', '');
    poblarClientesModalCot();

    const { empresa = EMPRESA_EMISORA_DEFECTO } = getState();

    if (cotizacion) {
      dom.modalCotTitulo.textContent = `Editar Cotización (${cotizacion.codigo})`;
      dom.cotClienteSelect.value = cotizacion.clienteId || '';
      dom.cotClienteNombre.value = cotizacion.clienteNombre || '';
      dom.cotClienteRut.value = cotizacion.clienteRut || '';
      dom.cotContactoNombre.value = cotizacion.contactoNombre || '';
      dom.cotContactoEmail.value = cotizacion.contactoEmail || '';
      dom.cotOrigenRef.value = cotizacion.origenRef || '';
      dom.cotEstado.value = ESTADOS_COTIZACION_VALIDOS.includes(cotizacion.estado)
        ? cotizacion.estado
        : ESTADOS_COTIZACION.BORRADOR;
      dom.cotValidezDias.value = String(Number(cotizacion.validezDias || 15));
      dom.cotCondiciones.value = cotizacion.condicionesComerciales || '';
      estado.cotItemsDraft = Array.isArray(cotizacion.items) && cotizacion.items.length
        ? cotizacion.items.map((it) => ({ ...it }))
        : [{ descripcion: '', cantidad: 1, precioUnitario: 0, descuentoPct: 0 }];
    } else {
      dom.modalCotTitulo.textContent = 'Constructor de Cotización (CLP)';
      dom.cotClienteSelect.value = prefill?.clienteId || '';
      dom.cotClienteNombre.value = prefill?.clienteNombre || '';
      dom.cotClienteRut.value = prefill?.clienteRut || '';
      dom.cotContactoNombre.value = prefill?.contactoNombre || '';
      dom.cotContactoEmail.value = prefill?.contactoEmail || '';
      dom.cotOrigenRef.value = prefill?.origenRef || '';
      dom.cotEstado.value = ESTADOS_COTIZACION.BORRADOR;
      dom.cotValidezDias.value = '15';
      dom.cotCondiciones.value = empresa.piePagina || EMPRESA_EMISORA_DEFECTO.piePagina;
      estado.cotItemsDraft = Array.isArray(prefill?.items) && prefill.items.length
        ? prefill.items.map((it) => ({ ...it }))
        : [{ descripcion: 'Servicio de soporte técnico especializado', cantidad: 1, precioUnitario: 35000, descuentoPct: 0 }];
    }

    renderizarItemsCotDraft();
    dom.modalCot.classList.remove('oculto');
    dom.cotClienteNombre.focus();
  }

  function cerrarModalCotizacion() {
    if (!dom.modalCot) return;
    dom.modalCot.classList.add('oculto');
    estado.cotEditando = null;
  }

  // =========================
  // VISTA PREVIA / IMPRESIÓN PDF
  // =========================

  function abrirPdfCotizacion(cot) {
    if (!dom.modalPdf || !dom.pdfArea || !cot) return;
    const { empresa = EMPRESA_EMISORA_DEFECTO } = getState();
    const em = { ...EMPRESA_EMISORA_DEFECTO, ...empresa };

    dom.pdfTituloBarra.textContent = `Vista Previa PDF · Cotización ${cot.codigo}`;
    const filasItems = (Array.isArray(cot.items) ? cot.items : [])
      .map((it, idx) => {
        const sub = calcularSubtotalLineaCotizacion(it);
        return `
          <tr>
            <td>${idx + 1}</td>
            <td>${escaparHtml(it.descripcion)}</td>
            <td style="text-align: right;">${Number(it.cantidad)}</td>
            <td style="text-align: right;">${escaparHtml(formatearClp(it.precioUnitario))}</td>
            <td style="text-align: right;">${Number(it.descuentoPct || 0)}%</td>
            <td style="text-align: right;"><strong>${escaparHtml(formatearClp(sub))}</strong></td>
          </tr>
        `;
      })
      .join('');

    dom.pdfArea.innerHTML = `
      <div class="pdf-sheet">
        <header class="pdf-doc-header">
          <div>
            <h2 class="pdf-company-name">${escaparHtml(em.nombre)}</h2>
            <p class="pdf-company-meta">
              ${em.rut ? `RUT: ${escaparHtml(em.rut)}` : ''}${em.giro ? ` · ${escaparHtml(em.giro)}` : ''}<br>
              ${escaparHtml(em.direccion || '')}${em.telefono ? ` · Tel: ${escaparHtml(em.telefono)}` : ''}${em.email ? ` · ${escaparHtml(em.email)}` : ''}
            </p>
          </div>
          <div class="pdf-folio-box">
            <span class="pdf-folio-label">COTIZACIÓN</span>
            <strong class="pdf-folio-code">${escaparHtml(cot.codigo)}</strong>
            <span class="pdf-folio-meta">Fecha: ${escaparHtml(formatearFechaSantiago(cot.creadoEn))}</span>
            <span class="pdf-folio-meta">Validez: ${Number(cot.validezDias || 15)} días · Estado: ${escaparHtml(cot.estado)}</span>
          </div>
        </header>

        <section class="pdf-info-grid">
          <div class="pdf-info-card">
            <h4>Datos del Cliente</h4>
            <p>
              <strong>${escaparHtml(cot.clienteNombre)}</strong><br>
              RUT: ${escaparHtml(cot.clienteRut || 'No especificado')}<br>
              Contacto: ${escaparHtml(cot.contactoNombre || '—')}<br>
              Email: ${escaparHtml(cot.contactoEmail || '—')}
            </p>
          </div>
          <div class="pdf-info-card">
            <h4>Referencia Comercial</h4>
            <p>
              Referencia: <strong>${escaparHtml(cot.origenRef || 'Emisión directa')}</strong><br>
              Vigencia hasta: <strong>${escaparHtml(calcularFechaVigencia(cot))}</strong><br>
              Moneda: <strong>Pesos Chilenos (CLP)</strong>
            </p>
          </div>
        </section>

        <table class="pdf-table">
          <thead>
            <tr>
              <th>#</th>
              <th>Descripción del Servicio / Producto</th>
              <th style="text-align: right;">Cant.</th>
              <th style="text-align: right;">P. Unit.</th>
              <th style="text-align: right;">Desc.</th>
              <th style="text-align: right;">Subtotal Neto</th>
            </tr>
          </thead>
          <tbody>
            ${filasItems}
          </tbody>
        </table>

        <div class="pdf-totals-wrap">
          <div class="pdf-totals-box">
            <div class="pdf-total-row"><span>Subtotal Neto</span><strong>${escaparHtml(formatearClp(cot.subtotalNeto))}</strong></div>
            <div class="pdf-total-row"><span>IVA (19%)</span><strong>${escaparHtml(formatearClp(cot.iva19))}</strong></div>
            <div class="pdf-total-row pdf-total-grand"><span>TOTAL BRUTO CLP</span><strong>${escaparHtml(formatearClp(cot.totalBruto))}</strong></div>
          </div>
        </div>

        ${cot.condicionesComerciales || em.datosBancarios || em.piePagina ? `
          <footer class="pdf-footer">
            ${cot.condicionesComerciales ? `<p><strong>Condiciones comerciales:</strong> ${escaparHtml(cot.condicionesComerciales)}</p>` : ''}
            ${em.datosBancarios ? `<p><strong>Datos de transferencia:</strong> ${escaparHtml(em.datosBancarios)}</p>` : ''}
            ${em.piePagina ? `<p class="pdf-footnote">${escaparHtml(em.piePagina)}</p>` : ''}
          </footer>
        ` : ''}
      </div>
    `;

    dom.modalPdf.classList.remove('oculto');
  }

  function abrirPdfOt(ot) {
    if (!dom.modalPdf || !dom.pdfArea || !ot) return;
    const { empresa = EMPRESA_EMISORA_DEFECTO, clientes = [] } = getState();
    const em = { ...EMPRESA_EMISORA_DEFECTO, ...empresa };
    const clienteCrm = clientes.find((c) => (c.id || c.codigo) === ot.clienteId || c.codigo === ot.clienteId) || null;
    const materiales = Array.isArray(ot.materialesUsados) ? ot.materialesUsados : [];
    const costoMat = calcularCostoMaterialesOt(materiales);
    const horas = Number(ot.horasTecnicas ?? ot.horasTécnicas ?? 0);

    dom.pdfTituloBarra.textContent = `Comprobante PDF · Orden de Trabajo ${ot.codigo}`;
    const filasMat = materiales.length
      ? materiales
          .map((m) => {
            const sub = Math.round((Number(m.cantidad) || 0) * (Number(m.costoUnitario) || 0));
            return `
              <tr>
                <td>${escaparHtml(m.descripcion)}</td>
                <td style="text-align: right;">${Number(m.cantidad)}</td>
                <td style="text-align: right;">${escaparHtml(formatearClp(m.costoUnitario))}</td>
                <td style="text-align: right;"><strong>${escaparHtml(formatearClp(sub))}</strong></td>
              </tr>
            `;
          })
          .join('')
      : '<tr><td colspan="4" style="text-align: center; color: #64748b;">No se registraron materiales o repuestos en esta OT.</td></tr>';

    dom.pdfArea.innerHTML = `
      <div class="pdf-sheet">
        <header class="pdf-doc-header">
          <div>
            <h2 class="pdf-company-name">${escaparHtml(em.nombre)}</h2>
            <p class="pdf-company-meta">
              ${em.rut ? `RUT: ${escaparHtml(em.rut)}` : ''}${em.giro ? ` · ${escaparHtml(em.giro)}` : ''}<br>
              ${escaparHtml(em.direccion || '')}${em.telefono ? ` · Tel: ${escaparHtml(em.telefono)}` : ''}
            </p>
          </div>
          <div class="pdf-folio-box">
            <span class="pdf-folio-label">ORDEN DE TRABAJO</span>
            <strong class="pdf-folio-code">${escaparHtml(ot.codigo)}</strong>
            <span class="pdf-folio-meta">Estado: ${escaparHtml(ot.estado)}</span>
            <span class="pdf-folio-meta">Fecha Prog.: ${escaparHtml(ot.fechaProgramada || formatearFechaSantiago(ot.creadoEn))}</span>
          </div>
        </header>

        <section class="pdf-info-grid">
          <div class="pdf-info-card">
            <h4>Cliente y Ubicación en Terreno</h4>
            <p>
              <strong>${escaparHtml(ot.clienteNombre)}</strong> (${escaparHtml(ot.clienteRut || 'Sin RUT')})<br>
              Dirección: ${escaparHtml(clienteCrm?.ubicacion?.direccion || '—')} ${clienteCrm?.ubicacion?.ciudad ? `(${escaparHtml(clienteCrm.ubicacion.ciudad)})` : ''}<br>
              Ref. Terreno: ${escaparHtml(clienteCrm?.ubicacion?.referenciaTerreno || '—')}
            </p>
          </div>
          <div class="pdf-info-card">
            <h4>Detalle Operativo</h4>
            <p>
              Tipo: <strong>${escaparHtml(ot.tipoTrabajo)}</strong><br>
              Técnico Asignado: <strong>${escaparHtml(ot.tecnicoAsignado)}</strong><br>
              Ticket / Equipo: <strong>${escaparHtml(ot.ticketId || '—')}</strong> / <strong>${escaparHtml(ot.equipoCodigo || '—')}</strong>
            </p>
          </div>
        </section>

        <section class="pdf-info-card" style="margin-bottom: 14px;">
          <h4>Diagnóstico y Trabajos Realizados</h4>
          <p style="white-space: pre-wrap;">${escaparHtml(ot.diagnosticoYTrabajos)}</p>
          ${ot.observacionesCierre ? `<p style="margin-top: 8px;"><strong>Observaciones de cierre:</strong> ${escaparHtml(ot.observacionesCierre)}</p>` : ''}
        </section>

        <table class="pdf-table">
          <thead>
            <tr>
              <th>Material / Repuesto Utilizado</th>
              <th style="text-align: right;">Cantidad</th>
              <th style="text-align: right;">Costo Unit.</th>
              <th style="text-align: right;">Subtotal</th>
            </tr>
          </thead>
          <tbody>
            ${filasMat}
          </tbody>
        </table>

        <div class="pdf-totals-wrap">
          <div class="pdf-totals-box">
            <div class="pdf-total-row"><span>Horas Técnicas Registradas</span><strong>${horas} h</strong></div>
            <div class="pdf-total-row pdf-total-grand"><span>TOTAL MATERIALES CLP</span><strong>${escaparHtml(formatearClp(costoMat))}</strong></div>
          </div>
        </div>

        <section class="pdf-signatures">
          <div class="pdf-sign-box">
            <div class="pdf-sign-line"></div>
            <strong>${escaparHtml(ot.tecnicoAsignado)}</strong>
            <span>Técnico Responsable</span>
          </div>
          <div class="pdf-sign-box">
            <div class="pdf-sign-line"></div>
            <strong>Firma de Conformidad Cliente</strong>
            <span>Nombre / RUT / Fecha recepción</span>
          </div>
        </section>
      </div>
    `;

    dom.modalPdf.classList.remove('oculto');
  }

  function cerrarModalPdf() {
    if (!dom.modalPdf) return;
    dom.modalPdf.classList.add('oculto');
  }

  function manejarEscape() {
    if (dom.modalPdf && !dom.modalPdf.classList.contains('oculto')) {
      cerrarModalPdf();
      return true;
    }
    if (dom.modalCot && !dom.modalCot.classList.contains('oculto')) {
      cerrarModalCotizacion();
      return true;
    }
    if (dom.modalOt && !dom.modalOt.classList.contains('oculto')) {
      cerrarModalOt();
      return true;
    }
    return false;
  }

  function enlazarEventos() {
    dom.subtabBtns.forEach((btn) => {
      btn.addEventListener('click', () => cambiarSubtab(btn.dataset.erpSubtab));
    });

    // OT filtros & acciones
    dom.otBuscar?.addEventListener('input', (e) => {
      estado.otBusqueda = e.target.value;
      renderizarOrdenesTrabajo();
    });
    dom.otFiltroTipo?.addEventListener('change', (e) => {
      estado.otFiltroTipo = e.target.value;
      renderizarOrdenesTrabajo();
    });
    dom.otFiltroEstado?.addEventListener('change', (e) => {
      estado.otFiltroEstado = e.target.value;
      renderizarOrdenesTrabajo();
    });
    dom.btnNuevaOt?.addEventListener('click', () => abrirModalOt(null));
    dom.btnExportOtCsv?.addEventListener('click', () => {
      const filtradas = obtenerOrdenesFiltradas();
      if (!filtradas.length) {
        mostrarFeedback(dom.otFeedback, 'info', 'No hay Órdenes de Trabajo para exportar.');
        return;
      }
      const fechaClave = obtenerClaveDiaSantiago(new Date());
      descargarCsv(generarCsvOrdenesTrabajo(filtradas), `ordenes-trabajo-${fechaClave}.csv`);
      mostrarFeedback(dom.otFeedback, 'success', `Exportadas ${filtradas.length} OT a ordenes-trabajo-${fechaClave}.csv.`);
    });

    dom.otTablaBody?.addEventListener('click', (event) => {
      const trigger = event.target.closest('[data-ot-accion][data-id]');
      if (!trigger) return;
      const { ordenesTrabajo = [] } = getState();
      const ot = ordenesTrabajo.find((o) => (o.id || o.codigo) === trigger.dataset.id);
      if (!ot) return;
      if (trigger.dataset.otAccion === 'pdf') {
        event.stopPropagation();
        abrirPdfOt(ot);
      } else if (trigger.dataset.otAccion === 'editar') {
        abrirModalOt(ot);
      }
    });

    // Modal OT interacciones
    dom.otClienteSelect?.addEventListener('change', () => {
      const { clientes = [] } = getState();
      const cli = clientes.find((c) => (c.id || c.codigo) === dom.otClienteSelect.value);
      if (cli) {
        dom.otClienteNombre.value = cli.nombre || '';
        dom.otClienteRut.value = cli.rut || '';
      }
    });

    dom.btnOtAddMaterial?.addEventListener('click', () => {
      estado.otMaterialesDraft.push({ descripcion: '', cantidad: 1, costoUnitario: 0 });
      renderizarMaterialesDraft();
    });

    dom.otMaterialesList?.addEventListener('input', (event) => {
      const row = event.target.closest('[data-ot-mat-idx]');
      if (!row) return;
      const idx = Number(row.dataset.otMatIdx);
      const field = event.target.dataset.otMatField;
      if (!estado.otMaterialesDraft[idx] || !field) return;
      estado.otMaterialesDraft[idx][field] = field === 'descripcion'
        ? event.target.value
        : Number(event.target.value) || 0;
      const subEl = row.querySelector('.erp-line-total');
      if (subEl) {
        const sub = Math.round((Number(estado.otMaterialesDraft[idx].cantidad) || 0) * (Number(estado.otMaterialesDraft[idx].costoUnitario) || 0));
        subEl.textContent = formatearClp(sub);
      }
      if (dom.otMaterialesTotal) {
        dom.otMaterialesTotal.textContent = formatearClp(calcularCostoMaterialesOt(estado.otMaterialesDraft));
      }
    });

    dom.otMaterialesList?.addEventListener('click', (event) => {
      const btnRem = event.target.closest('[data-ot-mat-remove]');
      if (!btnRem) return;
      estado.otMaterialesDraft.splice(Number(btnRem.dataset.otMatRemove), 1);
      renderizarMaterialesDraft();
    });

    dom.formOt?.addEventListener('submit', async (event) => {
      event.preventDefault();
      mostrarFeedback(dom.feedbackModalOt, '', '');
      const { ordenesTrabajo = [] } = getState();

      const payload = {
        clienteId: dom.otClienteSelect.value,
        clienteNombre: dom.otClienteNombre.value,
        clienteRut: dom.otClienteRut.value,
        ticketId: dom.otTicketId.value,
        equipoCodigo: dom.otEquipoCodigo.value,
        tecnicoAsignado: dom.otTecnico.value,
        tipoTrabajo: dom.otTipo.value,
        estado: dom.otEstado.value,
        fechaProgramada: dom.otFecha.value,
        horasTecnicas: Number(dom.otHoras.value) || 0,
        materialesUsados: estado.otMaterialesDraft,
        diagnosticoYTrabajos: dom.otDiagnostico.value,
        observacionesCierre: dom.otObservaciones.value
      };

      dom.btnConfirmarOt.disabled = true;
      dom.btnConfirmarOt.textContent = 'Guardando...';
      try {
        if (estado.otEditando) {
          await editarOrdenTrabajo({ orden: estado.otEditando, ...payload });
          cerrarModalOt();
          mostrarFeedback(dom.otFeedback, 'success', `Orden de Trabajo ${estado.otEditando?.codigo || ''} actualizada.`);
        } else {
          const res = await registrarOrdenTrabajo(payload, ordenesTrabajo);
          cerrarModalOt();
          mostrarFeedback(dom.otFeedback, 'success', `Orden de Trabajo ${res.orden.codigo} creada correctamente.`);
        }
      } catch (err) {
        mostrarFeedback(dom.feedbackModalOt, 'error', err.message || 'No se pudo guardar la Orden de Trabajo.');
      } finally {
        dom.btnConfirmarOt.disabled = false;
        dom.btnConfirmarOt.textContent = 'Guardar Orden de Trabajo';
      }
    });

    dom.btnCerrarModalOt?.addEventListener('click', cerrarModalOt);
    dom.btnCancelarModalOt?.addEventListener('click', cerrarModalOt);

    // Cotizaciones filtros & acciones
    dom.cotBuscar?.addEventListener('input', (e) => {
      estado.cotBusqueda = e.target.value;
      renderizarCotizaciones();
    });
    dom.cotFiltroEstado?.addEventListener('change', (e) => {
      estado.cotFiltroEstado = e.target.value;
      renderizarCotizaciones();
    });
    dom.btnNuevaCot?.addEventListener('click', () => abrirModalCotizacion(null));
    dom.btnExportCotCsv?.addEventListener('click', () => {
      const filtradas = obtenerCotizacionesFiltradas();
      if (!filtradas.length) {
        mostrarFeedback(dom.cotFeedback, 'info', 'No hay cotizaciones para exportar.');
        return;
      }
      const fechaClave = obtenerClaveDiaSantiago(new Date());
      descargarCsv(generarCsvCotizaciones(filtradas), `cotizaciones-${fechaClave}.csv`);
      mostrarFeedback(dom.cotFeedback, 'success', `Exportadas ${filtradas.length} cotización(es) a cotizaciones-${fechaClave}.csv.`);
    });

    dom.cotTablaBody?.addEventListener('change', async (event) => {
      const selectEst = event.target.closest('[data-cot-estado-select]');
      if (!selectEst) return;
      const { cotizaciones = [] } = getState();
      const cot = cotizaciones.find((c) => (c.id || c.codigo) === selectEst.dataset.cotEstadoSelect);
      if (!cot) return;
      try {
        await cambiarEstadoCotizacion({ cotizacion: cot, nuevoEstado: selectEst.value });
        mostrarFeedback(dom.cotFeedback, 'success', `${cot.codigo} actualizada a estado "${selectEst.value}".`);
      } catch (err) {
        mostrarFeedback(dom.cotFeedback, 'error', err.message || 'No se pudo cambiar el estado.');
      }
    });

    dom.cotTablaBody?.addEventListener('click', (event) => {
      if (event.target.closest('select')) return;
      const trigger = event.target.closest('[data-cot-accion][data-id]');
      if (!trigger) return;
      const { cotizaciones = [] } = getState();
      const cot = cotizaciones.find((c) => (c.id || c.codigo) === trigger.dataset.id);
      if (!cot) return;

      const accion = trigger.dataset.cotAccion;
      if (accion === 'pdf') {
        event.stopPropagation();
        abrirPdfCotizacion(cot);
      } else if (accion === 'csv') {
        event.stopPropagation();
        descargarCsv(generarCsvCotizaciones([cot]), `${cot.codigo}.csv`);
        mostrarFeedback(dom.cotFeedback, 'success', `Exportada cotización ${cot.codigo}.csv.`);
      } else if (accion === 'editar') {
        abrirModalCotizacion(cot);
      }
    });

    // Modal Cotización interacciones
    dom.cotClienteSelect?.addEventListener('change', () => {
      const { clientes = [] } = getState();
      const cli = clientes.find((c) => (c.id || c.codigo) === dom.cotClienteSelect.value);
      if (cli) {
        dom.cotClienteNombre.value = cli.nombre || '';
        dom.cotClienteRut.value = cli.rut || '';
        dom.cotContactoNombre.value = cli.contactoPrincipal?.nombre || '';
        dom.cotContactoEmail.value = cli.contactoPrincipal?.email || '';
      }
    });

    dom.btnCotAddItem?.addEventListener('click', () => {
      estado.cotItemsDraft.push({ descripcion: '', cantidad: 1, precioUnitario: 0, descuentoPct: 0 });
      renderizarItemsCotDraft();
    });

    dom.cotItemsList?.addEventListener('input', (event) => {
      const row = event.target.closest('[data-cot-item-idx]');
      if (!row) return;
      const idx = Number(row.dataset.cotItemIdx);
      const field = event.target.dataset.cotItemField;
      if (!estado.cotItemsDraft[idx] || !field) return;
      estado.cotItemsDraft[idx][field] = field === 'descripcion'
        ? event.target.value
        : Number(event.target.value) || 0;
      const subEl = row.querySelector('.erp-line-total');
      if (subEl) {
        subEl.textContent = formatearClp(calcularSubtotalLineaCotizacion(estado.cotItemsDraft[idx]));
      }
      actualizarTotalesCotizacionLive();
    });

    dom.cotItemsList?.addEventListener('click', (event) => {
      const btnRem = event.target.closest('[data-cot-item-remove]');
      if (!btnRem) return;
      estado.cotItemsDraft.splice(Number(btnRem.dataset.cotItemRemove), 1);
      renderizarItemsCotDraft();
    });

    dom.formCot?.addEventListener('submit', async (event) => {
      event.preventDefault();
      mostrarFeedback(dom.feedbackModalCot, '', '');
      const { cotizaciones = [] } = getState();

      const payload = {
        clienteId: dom.cotClienteSelect.value,
        clienteNombre: dom.cotClienteNombre.value,
        clienteRut: dom.cotClienteRut.value,
        contactoNombre: dom.cotContactoNombre.value,
        contactoEmail: dom.cotContactoEmail.value,
        origenRef: dom.cotOrigenRef.value,
        estado: dom.cotEstado.value,
        validezDias: Number(dom.cotValidezDias.value) || 15,
        items: estado.cotItemsDraft,
        condicionesComerciales: dom.cotCondiciones.value
      };

      dom.btnConfirmarCot.disabled = true;
      dom.btnConfirmarCot.textContent = 'Guardando...';
      try {
        if (estado.cotEditando) {
          await editarCotizacion({ cotizacion: estado.cotEditando, ...payload });
          cerrarModalCotizacion();
          mostrarFeedback(dom.cotFeedback, 'success', `Cotización ${estado.cotEditando?.codigo || ''} actualizada.`);
        } else {
          const res = await registrarCotizacion(payload, cotizaciones);
          cerrarModalCotizacion();
          mostrarFeedback(dom.cotFeedback, 'success', `Cotización ${res.cotizacion.codigo} creada (${formatearClp(res.cotizacion.totalBruto)}).`);
        }
      } catch (err) {
        mostrarFeedback(dom.feedbackModalCot, 'error', err.message || 'No se pudo guardar la cotización.');
      } finally {
        dom.btnConfirmarCot.disabled = false;
        dom.btnConfirmarCot.textContent = 'Guardar Cotización';
      }
    });

    dom.btnCerrarModalCot?.addEventListener('click', cerrarModalCotizacion);
    dom.btnCancelarModalCot?.addEventListener('click', cerrarModalCotizacion);

    // Modal PDF Imprimible
    dom.btnPdfImprimir?.addEventListener('click', () => {
      if (typeof window.print === 'function') {
        window.print();
      }
    });
    dom.btnPdfCerrar?.addEventListener('click', cerrarModalPdf);
    dom.modalPdf?.addEventListener('click', (e) => {
      if (e.target === dom.modalPdf) cerrarModalPdf();
    });
  }

  return {
    capturarElementos,
    enlazarEventos,
    renderizarErpComercial,
    cambiarSubtab,
    abrirModalOt,
    abrirModalCotizacion,
    abrirPdfOt,
    abrirPdfCotizacion,
    manejarEscape,
    abrirNuevaOtPrellenada: (prefill) => {
      if (typeof onCambiarAVistaErp === 'function') onCambiarAVistaErp();
      cambiarSubtab('ot');
      abrirModalOt(null, prefill);
    },
    abrirNuevaCotizacionPrellenada: (prefill) => {
      if (typeof onCambiarAVistaErp === 'function') onCambiarAVistaErp();
      cambiarSubtab('cotizaciones');
      abrirModalCotizacion(null, prefill);
    }
  };
}
