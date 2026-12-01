/**
 * Controlador del Panel de Soporte:
 * - Protección de acceso básica mediante clave configurable (`soporteConfig.claveAcceso`).
 * - Alerta prioritaria al ingresar si existen tickets pendientes vencidos (> 24 h).
 * - Navegación lateral: Inicio (Home), Tickets Nuevos (Hoy), Pendientes (ordenados por urgencia)
 *   e Historial General.
 * - Acciones: Resolver, Rechazar, Anular (comentario obligatorio) y Extender plazo (tope estricto 48 h).
 */

import { obtenerContextoDatos } from '../services/firebaseClient.js';
import {
  cambiarEstadoTicketSoporte,
  escucharTodosLosTickets,
  extenderPlazoTicketSoporte
} from '../services/ticketService.js';
import {
  actualizarPasswordUsuarioPorAdmin,
  escucharTodosLosUsuarios,
  guardarPasswordAdmin,
  obtenerEstadoPasswordAdmin,
  verificarPasswordAdmin
} from '../services/userService.js';
import {
  ESTADOS_TICKET,
  MS_POR_HORA,
  ZONA_HORARIA_OBJETIVO,
  calcularExtensionPlazo,
  calcularMetricasMensuales,
  clasificarTicketsSoporte,
  evaluarEstadoPlazoTicket,
  formatearDuracion,
  normalizarFechaOpcional
} from '../utils/ticketRules.js';

const CLAVE_SESION_SOPORTE = 'sistema_tickets_soporte_auth_v1';

const PESO_PRIORIDAD = Object.freeze({
  urgente: 4,
  alta: 3,
  normal: 2,
  baja: 1
});

const ETIQUETAS_ESTADO = Object.freeze({
  [ESTADOS_TICKET.PENDIENTE]: 'Pendiente',
  [ESTADOS_TICKET.RESUELTO]: 'Resuelto',
  [ESTADOS_TICKET.RECHAZADO]: 'Rechazado',
  [ESTADOS_TICKET.NULO]: 'Nulo'
});

const ETIQUETAS_PRIORIDAD = Object.freeze({
  baja: 'Baja',
  normal: 'Normal',
  alta: 'Alta',
  urgente: 'Urgente'
});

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
  vistaActual: 'home',
  tickets: [],
  usuarios: [],
  modoDatos: 'local',
  metadata: { fromCache: false, hasPendingWrites: false },
  filtroHistorial: 'todos',
  busquedaHistorial: '',
  busquedaUsuarioNombre: '',
  busquedaUsuarioArea: '',
  desuscribirListener: null,
  desuscribirUsuarios: null,
  intervaloReloj: null,
  modalEstado: { ticket: null, nuevoEstado: null },
  modalExtension: { ticket: null, alTopeSeleccionado: false },
  modalClaveUsuario: { usuario: null }
};

const dom = {};

function capturarElementos() {
  dom.pantallaAcceso = document.getElementById('pantalla-acceso-soporte');
  dom.panelSoporte = document.getElementById('panel-soporte');
  dom.formAcceso = document.getElementById('form-acceso-soporte');
  dom.inputClave = document.getElementById('soporte-clave');
  dom.hintEjemplo = document.getElementById('acceso-hint-ejemplo');
  dom.feedbackAcceso = document.getElementById('acceso-feedback');
  dom.btnCambiarClaveAdmin = document.getElementById('btn-cambiar-clave-admin');
  dom.btnBloquear = document.getElementById('btn-bloquear-soporte');

  dom.navItems = document.querySelectorAll('.nav-item[data-vista]');
  dom.badgeNuevos = document.getElementById('badge-nav-nuevos');
  dom.badgePendientes = document.getElementById('badge-nav-pendientes');
  dom.badgeVencidos = document.getElementById('badge-nav-vencidos');
  dom.badgeHistorial = document.getElementById('badge-nav-historial');
  dom.badgeUsuarios = document.getElementById('badge-nav-usuarios');

  dom.pillConexion = document.getElementById('soporte-conn-pill');
  dom.textoConexion = document.getElementById('soporte-conn-text');
  dom.bannerConfig = document.getElementById('soporte-banner-config');
  dom.bannerConfigTexto = document.getElementById('soporte-banner-config-texto');

  dom.alertaVencidos = document.getElementById('alerta-vencidos-24h');
  dom.alertaTitulo = document.getElementById('alerta-vencidos-titulo');
  dom.alertaLista = document.getElementById('alerta-vencidos-lista');
  dom.btnIrPendientesAlerta = document.getElementById('btn-ir-pendientes-alerta');

  dom.vistas = {
    home: document.getElementById('vista-home'),
    nuevos: document.getElementById('vista-nuevos'),
    pendientes: document.getElementById('vista-pendientes'),
    historial: document.getElementById('vista-historial'),
    usuarios: document.getElementById('vista-usuarios')
  };

  dom.homePeriodoTexto = document.getElementById('home-periodo-texto');
  dom.homeMetricsGrid = document.getElementById('home-metrics-grid');
  dom.homeSlaGrid = document.getElementById('home-sla-grid');
  dom.homeChartsGrid = document.getElementById('home-charts-grid');

  dom.listaNuevos = document.getElementById('lista-nuevos');
  dom.listaPendientes = document.getElementById('lista-pendientes');
  dom.buscarHistorial = document.getElementById('historial-buscar');
  dom.filtrosHistorial = document.getElementById('soporte-historial-filtros');
  dom.listaHistorial = document.getElementById('lista-historial-soporte');

  dom.buscarUsuarioNombre = document.getElementById('usuarios-buscar-nombre');
  dom.buscarUsuarioArea = document.getElementById('usuarios-buscar-area');
  dom.feedbackUsuarios = document.getElementById('usuarios-feedback');
  dom.listaUsuarios = document.getElementById('lista-usuarios-soporte');

  // Modal Estado (Resolver / Rechazar / Anular)
  dom.modalEstado = document.getElementById('modal-estado');
  dom.modalEstadoTitulo = document.getElementById('modal-estado-titulo');
  dom.modalEstadoInfo = document.getElementById('modal-estado-info');
  dom.formModalEstado = document.getElementById('form-modal-estado');
  dom.inputNotaResolucion = document.getElementById('modal-nota-resolucion');
  dom.feedbackModalEstado = document.getElementById('modal-estado-feedback');
  dom.btnConfirmarEstado = document.getElementById('btn-confirmar-modal-estado');
  dom.btnCerrarModalEstado = document.getElementById('btn-cerrar-modal-estado');
  dom.btnCancelarModalEstado = document.getElementById('btn-cancelar-modal-estado');

  // Modal Extensión (Tope 48h)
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

  // Modal Cambiar Clave Usuario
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

  // Modal Cambiar Clave Admin
  dom.modalClaveAdmin = document.getElementById('modal-clave-admin');
  dom.formModalClaveAdmin = document.getElementById('form-modal-clave-admin');
  dom.inputAdminPassActual = document.getElementById('modal-admin-pass-actual');
  dom.inputAdminPassNueva = document.getElementById('modal-admin-pass-nueva');
  dom.inputAdminPassConfirm = document.getElementById('modal-admin-pass-confirm');
  dom.feedbackModalClaveAdmin = document.getElementById('modal-clave-admin-feedback');
  dom.btnConfirmarClaveAdmin = document.getElementById('btn-confirmar-modal-clave-admin');
  dom.btnCerrarModalClaveAdmin = document.getElementById('btn-cerrar-modal-clave-admin');
  dom.btnCancelarModalClaveAdmin = document.getElementById('btn-cancelar-modal-clave-admin');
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

function actualizarIndicadorConexion() {
  if (!dom.pillConexion || !dom.textoConexion) return;
  const enLinea = typeof navigator === 'undefined' ? true : navigator.onLine;
  dom.pillConexion.classList.remove('online', 'offline', 'local');

  if (estadoPanel.modoDatos === 'local') {
    dom.pillConexion.classList.add('local');
    dom.textoConexion.textContent = 'Modo local temporal';
    return;
  }

  if (!enLinea) {
    dom.pillConexion.classList.add('offline');
    dom.textoConexion.textContent = 'Sin conexión · Cola offline';
    return;
  }

  if (estadoPanel.metadata.hasPendingWrites) {
    dom.pillConexion.classList.add('offline');
    dom.textoConexion.textContent = 'Sincronizando...';
    return;
  }

  dom.pillConexion.classList.add('online');
  dom.textoConexion.textContent = 'En línea · Tiempo real';
}

function ordenarPendientesPorUrgencia(ticketsPendientes, ahora) {
  return [...ticketsPendientes].sort((a, b) => {
    const evalA = evaluarEstadoPlazoTicket(a, ahora);
    const evalB = evaluarEstadoPlazoTicket(b, ahora);

    // 1. Vencidos (> 24h) primero
    if (evalA.estaVencido24h !== evalB.estaVencido24h) {
      return evalA.estaVencido24h ? -1 : 1;
    }

    // 2. Superaron 24h desde creación primero
    const sup24A = evalA.horasTranscurridasDesdeCreacion > 24;
    const sup24B = evalB.horasTranscurridasDesdeCreacion > 24;
    if (sup24A !== sup24B) {
      return sup24A ? -1 : 1;
    }

    // 3. Prioridad declarada (urgente > alta > normal > baja)
    const pesoA = PESO_PRIORIDAD[a?.prioridad] || 2;
    const pesoB = PESO_PRIORIDAD[b?.prioridad] || 2;
    if (pesoA !== pesoB) {
      return pesoB - pesoA;
    }

    // 4. Vencimiento más próximo o más atrasado primero
    const diffVence = evalA.venceEn.getTime() - evalB.venceEn.getTime();
    if (diffVence !== 0) {
      return diffVence;
    }

    // 5. Más antiguo primero
    return evalA.creadoEn.getTime() - evalB.creadoEn.getTime();
  });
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
            Gestionar
          </button>
        </div>
      `;
    })
    .join('');
}

const COLORES_ESTADO_GRAFICO = Object.freeze({
  [ESTADOS_TICKET.PENDIENTE]: '#f59e0b',
  [ESTADOS_TICKET.RESUELTO]: '#16a34a',
  [ESTADOS_TICKET.RECHAZADO]: '#dc2626',
  [ESTADOS_TICKET.NULO]: '#64748b'
});

function renderizarGraficoEstadoSvg(distribucion) {
  const total = distribucion.reduce((acc, item) => acc + item.cantidad, 0);
  const radio = 60;
  const circunferencia = 2 * Math.PI * radio;

  let acumulado = 0;
  const segmentos =
    total > 0
      ? distribucion
          .filter((item) => item.cantidad > 0)
          .map((item) => {
            const fraccion = item.cantidad / total;
            const largo = fraccion * circunferencia;
            const offset = -acumulado;
            acumulado += largo;
            return `<circle
              cx="85"
              cy="85"
              r="${radio}"
              fill="none"
              stroke="${COLORES_ESTADO_GRAFICO[item.estado]}"
              stroke-width="22"
              stroke-dasharray="${largo.toFixed(2)} ${circunferencia.toFixed(2)}"
              stroke-dashoffset="${offset.toFixed(2)}"
              transform="rotate(-90 85 85)"
            />`;
          })
          .join('')
      : '';

  const leyenda = distribucion
    .map((item) => {
      const pct = total > 0 ? ((item.cantidad / total) * 100).toFixed(1) : '0.0';
      return `
        <div class="legend-row">
          <span class="legend-name">
            <span class="legend-swatch" style="background: ${COLORES_ESTADO_GRAFICO[item.estado]};"></span>
            <span>${escaparHtml(item.etiqueta)}</span>
          </span>
          <span class="legend-val">
            ${item.cantidad} <span class="legend-pct">(${pct}%)</span>
          </span>
        </div>
      `;
    })
    .join('');

  return `
    <article class="chart-card" id="chart-por-estado">
      <div class="chart-header">
        <h3>Tickets por Estado</h3>
        <span>Mes actual + pendientes activos</span>
      </div>
      <div class="donut-wrap">
        <svg class="donut-svg" viewBox="0 0 170 170" role="img" aria-label="Gráfico de tickets por estado">
          <circle cx="85" cy="85" r="${radio}" fill="none" stroke="#e2e8f0" stroke-width="22" />
          ${segmentos}
          <text x="85" y="82" text-anchor="middle" class="donut-center-num">${total}</text>
          <text x="85" y="100" text-anchor="middle" class="donut-center-label">Tickets</text>
        </svg>
        <div class="chart-legend">${leyenda}</div>
      </div>
    </article>
  `;
}

function renderizarGraficoAreas(distribucionAreas) {
  if (!distribucionAreas.length) {
    return `
      <article class="chart-card" id="chart-por-area">
        <div class="chart-header">
          <h3>Tickets por Área de Trabajo</h3>
          <span>Sin actividad registrada</span>
        </div>
        <div class="empty-state" style="padding: 24px 14px;">
          <strong>Sin datos por área</strong>
          <span>Aún no hay tickets en el mes actual ni pendientes activos.</span>
        </div>
      </article>
    `;
  }

  const maxTotal = Math.max(...distribucionAreas.map((a) => a.total), 1);

  const filas = distribucionAreas
    .map((item) => {
      const escalaFila = (item.total / maxTotal) * 100;
      const pct = (cant) => (item.total > 0 ? ((cant / item.total) * 100).toFixed(2) : '0');

      return `
        <div class="area-bar-row" data-area-row="${escaparHtml(item.area)}">
          <div class="area-bar-top">
            <span class="area-bar-label">${escaparHtml(item.area)}</span>
            <span class="area-bar-counts">
              <strong>${item.total}</strong> total
              · ${item.pendiente} pend.
              · ${item.resuelto} res.
              ${item.rechazado ? `· ${item.rechazado} rech.` : ''}
              ${item.nulo ? `· ${item.nulo} nul.` : ''}
            </span>
          </div>
          <div class="area-bar-track" title="${escaparHtml(item.area)}: ${item.total} ticket(s)">
            <div style="width: ${escalaFila.toFixed(2)}%; display: flex; height: 100%;">
              ${item.pendiente > 0 ? `<div class="area-bar-seg seg-pendiente" style="width: ${pct(item.pendiente)}%;"></div>` : ''}
              ${item.resuelto > 0 ? `<div class="area-bar-seg seg-resuelto" style="width: ${pct(item.resuelto)}%;"></div>` : ''}
              ${item.rechazado > 0 ? `<div class="area-bar-seg seg-rechazado" style="width: ${pct(item.rechazado)}%;"></div>` : ''}
              ${item.nulo > 0 ? `<div class="area-bar-seg seg-nulo" style="width: ${pct(item.nulo)}%;"></div>` : ''}
            </div>
          </div>
        </div>
      `;
    })
    .join('');

  return `
    <article class="chart-card" id="chart-por-area">
      <div class="chart-header">
        <h3>Tickets por Área de Trabajo</h3>
        <span>${distribucionAreas.length} área(s)</span>
      </div>
      <div class="area-bars">${filas}</div>
      <div class="area-legend-inline">
        <span><span class="legend-swatch" style="display:inline-block; background:#f59e0b;"></span> Pendiente</span>
        <span><span class="legend-swatch" style="display:inline-block; background:#16a34a;"></span> Resuelto</span>
        <span><span class="legend-swatch" style="display:inline-block; background:#dc2626;"></span> Rechazado</span>
        <span><span class="legend-swatch" style="display:inline-block; background:#64748b;"></span> Nulo</span>
      </div>
    </article>
  `;
}

function renderizarHome(metricas) {
  dom.homePeriodoTexto.textContent = `Mes calendario ${metricas.periodo.mesClave} (America/Santiago) · Actualización en tiempo real`;

  dom.homeMetricsGrid.innerHTML = `
    <article class="metric-card metric-success" data-kpi="resueltos-mes">
      <div class="metric-label">Resueltos del Mes</div>
      <div class="metric-value">${metricas.resueltosMesActual}</div>
      <div class="metric-sub">Creados este mes: ${metricas.totalCreadosMesActual}</div>
    </article>

    <article class="metric-card" data-kpi="pendientes-activos">
      <div class="metric-label">Pendientes Activos</div>
      <div class="metric-value">${metricas.pendientesTotales}</div>
      <div class="metric-sub">Hoy: ${metricas.pendientesHoy} · Días anteriores: ${metricas.pendientesDiasAnteriores}</div>
    </article>

    <article class="metric-card ${metricas.vencidos24h > 0 ? 'metric-danger' : ''}" data-kpi="vencidos-24h">
      <div class="metric-label">Vencidos (&gt; 24 h)</div>
      <div class="metric-value">${metricas.vencidos24h}</div>
      <div class="metric-sub">${metricas.vencidos24h > 0 ? 'Requieren atención prioritaria' : 'Sin tickets vencidos'}</div>
    </article>

    <article class="metric-card" data-kpi="nulos-mes">
      <div class="metric-label">Tickets Nulos</div>
      <div class="metric-value">${metricas.nulosMesActual}</div>
      <div class="metric-sub">Histórico total: ${metricas.nulosTotales}</div>
    </article>

    <article class="metric-card" data-kpi="rechazados-mes">
      <div class="metric-label">Tickets Rechazados</div>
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

  dom.homeSlaGrid.innerHTML = `
    <article class="metric-card" data-kpi="promedio-resolucion">
      <div class="metric-label">Tiempo Promedio de Resolución</div>
      <div class="metric-value" style="font-size: 1.55rem;">${escaparHtml(metricas.tiempoPromedioResolucionHorasMinutos)}</div>
      <div class="metric-sub">Basado en ${metricas.muestrasResolucion} ticket(s) resuelto(s) este mes</div>
    </article>

    <article class="metric-card" data-kpi="cumplimiento-24h">
      <div class="metric-label">Resueltos dentro de 24 h</div>
      <div class="metric-value" style="font-size: 1.55rem;">${escaparHtml(textoSla24h)}</div>
      <div class="metric-sub">${metricas.resueltosDentro24h} de ${metricas.muestrasResolucion} resuelto(s) en las primeras 24 h</div>
      <div class="sla-progress-track">
        <div class="sla-progress-fill" style="width: ${anchoBarraSla}%;"></div>
      </div>
    </article>

    <article class="metric-card" data-kpi="promedio-respuesta">
      <div class="metric-label">Tiempo Promedio de Respuesta</div>
      <div class="metric-value" style="font-size: 1.55rem;">${escaparHtml(metricas.tiempoPromedioRespuestaHorasMinutos)}</div>
      <div class="metric-sub">Basado en ${metricas.muestrasRespuesta} ticket(s) gestionado(s) este mes</div>
    </article>
  `;

  dom.homeChartsGrid.innerHTML =
    renderizarGraficoEstadoSvg(metricas.distribucionPorEstado) +
    renderizarGraficoAreas(metricas.distribucionPorArea);
}

function renderizarTarjetaTicketSoporte(ticket, ahora, opciones = {}) {
  const { mostrarAcciones = true, destacarTiempoAbierto = false } = opciones;
  const estado = ETIQUETAS_ESTADO[ticket.estado] ? ticket.estado : ESTADOS_TICKET.PENDIENTE;
  const etiquetaEstado = ETIQUETAS_ESTADO[estado];
  const prioridad = ETIQUETAS_PRIORIDAD[ticket.prioridad] ? ticket.prioridad : 'normal';
  const etiquetaPrioridad = ETIQUETAS_PRIORIDAD[prioridad];

  const evalPlazo = evaluarEstadoPlazoTicket(ticket, ahora);
  const supera24hDesdeCreacion = evalPlazo.horasTranscurridasDesdeCreacion > 24;
  const marcarRojo = estado === ESTADOS_TICKET.PENDIENTE && (evalPlazo.estaVencido24h || supera24hDesdeCreacion);
  const tiempoAbiertoTexto = formatearDuracion(ahora.getTime() - evalPlazo.creadoEn.getTime());

  const badgeVencido = evalPlazo.estaVencido24h
    ? '<span class="badge badge-vencido">VENCIDO (&gt; 24 h)</span>'
    : supera24hDesdeCreacion && estado === ESTADOS_TICKET.PENDIENTE
      ? '<span class="badge badge-vencido">Supera 24 h (Extendido)</span>'
      : '';

  const badgeTiempoAbierto =
    destacarTiempoAbierto || estado === ESTADOS_TICKET.PENDIENTE
      ? `<span class="badge badge-tiempo-abierto ${marcarRojo ? 'critico' : ''}">Abierto: ${escaparHtml(tiempoAbiertoTexto)}</span>`
      : '';

  const nota = typeof ticket.nota_resolucion === 'string' ? ticket.nota_resolucion.trim() : '';
  const bloqueNota = nota
    ? `<div class="ticket-resolucion estado-${escaparHtml(estado)}">
        <div class="resolucion-label">
          <span>${estado === ESTADOS_TICKET.PENDIENTE ? 'Nota registrada' : `Resolución (${escaparHtml(etiquetaEstado)})`}</span>
          ${ticket.resuelto_en ? `<span class="resolucion-fecha">${escaparHtml(formatearFechaSantiago(ticket.resuelto_en))}</span>` : ''}
        </div>
        <p class="resolucion-texto">${escaparHtml(nota)}</p>
      </div>`
    : '';

  const textoBotonExtender = evalPlazo.puedeExtender
    ? `Extender plazo (disp. ${evalPlazo.horasExtensionDisponibles.toFixed(1)} h)`
    : 'Límite 48 h alcanzado';

  const bloqueAcciones =
    mostrarAcciones && estado === ESTADOS_TICKET.PENDIENTE
      ? `<div class="ticket-actions">
          <button type="button" class="btn-action btn-action-resolver" data-accion="resuelto" data-id="${escaparHtml(ticket.ticket_id)}">
            Resolver
          </button>
          <button type="button" class="btn-action btn-action-rechazar" data-accion="rechazado" data-id="${escaparHtml(ticket.ticket_id)}">
            Rechazar
          </button>
          <button type="button" class="btn-action btn-action-anular" data-accion="nulo" data-id="${escaparHtml(ticket.ticket_id)}">
            Anular
          </button>
          <button
            type="button"
            class="btn-action btn-action-extender"
            data-accion="extender"
            data-id="${escaparHtml(ticket.ticket_id)}"
            ${evalPlazo.puedeExtender ? '' : 'disabled'}
          >
            ${escaparHtml(textoBotonExtender)}
          </button>
        </div>`
      : '';

  return `
    <article class="ticket-card ${marcarRojo ? 'ticket-card-vencido' : ''}" data-ticket-id="${escaparHtml(ticket.ticket_id)}">
      <div class="ticket-top">
        <div class="ticket-heading">
          <span class="ticket-id">${escaparHtml(ticket.ticket_id)}</span>
          <h3 class="ticket-title">${escaparHtml(ticket.titulo)}</h3>
        </div>
        <div class="ticket-badges">
          ${badgeVencido}
          ${badgeTiempoAbierto}
          <span class="badge badge-prioridad-${escaparHtml(prioridad)}">Prioridad: ${escaparHtml(etiquetaPrioridad)}</span>
          <span class="badge badge-estado-${escaparHtml(estado)}">${escaparHtml(etiquetaEstado)}</span>
        </div>
      </div>

      <div class="ticket-user-bar">
        <span><strong>Usuario:</strong> ${escaparHtml(ticket.nombre_apellido)} (<code>${escaparHtml(ticket.user_id)}</code>)</span>
        <span><strong>Área:</strong> ${escaparHtml(ticket.area_trabajo)}</span>
      </div>

      <p class="ticket-desc">${escaparHtml(ticket.descripcion)}</p>

      <div class="ticket-meta">
        <span><strong>Creado:</strong> ${escaparHtml(formatearFechaSantiago(evalPlazo.creadoEn))}</span>
        <span><strong>Vence:</strong> ${escaparHtml(formatearFechaSantiago(evalPlazo.venceEn))}</span>
        <span><strong>Tope 48 h:</strong> ${escaparHtml(formatearFechaSantiago(evalPlazo.limiteMaximoEn))}</span>
        <span><strong>Extensiones:</strong> ${Number(ticket.extensiones_count || 0)}</span>
      </div>

      ${bloqueNota}
      ${bloqueAcciones}
    </article>
  `;
}

function renderizarListaVacia(titulo, subtitulo) {
  return `
    <div class="empty-state">
      <strong>${escaparHtml(titulo)}</strong>
      <span>${escaparHtml(subtitulo)}</span>
    </div>
  `;
}

function renderizarHistorialGeneral(ahora) {
  const conteos = {
    todos: estadoPanel.tickets.length,
    pendiente: 0,
    resuelto: 0,
    rechazado: 0,
    nulo: 0
  };

  for (const t of estadoPanel.tickets) {
    if (Object.hasOwn(conteos, t.estado)) {
      conteos[t.estado] += 1;
    }
  }

  const filtros = [
    { id: 'todos', label: 'Todos' },
    { id: ESTADOS_TICKET.PENDIENTE, label: 'Pendientes' },
    { id: ESTADOS_TICKET.RESUELTO, label: 'Resueltos' },
    { id: ESTADOS_TICKET.RECHAZADO, label: 'Rechazados' },
    { id: ESTADOS_TICKET.NULO, label: 'Nulos' }
  ];

  dom.filtrosHistorial.innerHTML = filtros
    .map((f) => {
      const activo = estadoPanel.filtroHistorial === f.id ? 'activo' : '';
      return `<button type="button" class="filter-tab ${activo}" data-filtro-soporte="${f.id}">
        <span>${f.label}</span>
        <span class="filter-count">${conteos[f.id]}</span>
      </button>`;
    })
    .join('');

  const texto = estadoPanel.busquedaHistorial.trim().toLowerCase();
  const filtrados = estadoPanel.tickets.filter((t) => {
    if (estadoPanel.filtroHistorial !== 'todos' && t.estado !== estadoPanel.filtroHistorial) {
      return false;
    }
    if (!texto) return true;
    const pajar = `${t.ticket_id} ${t.user_id} ${t.nombre_apellido} ${t.area_trabajo} ${t.titulo}`.toLowerCase();
    return pajar.includes(texto);
  });

  dom.listaHistorial.innerHTML = filtrados.length
    ? filtrados.map((t) => renderizarTarjetaTicketSoporte(t, ahora, { mostrarAcciones: true })).join('')
    : renderizarListaVacia('Sin resultados', 'No existen tickets que coincidan con el filtro o búsqueda actual.');
}

function renderizarUsuariosSoporte() {
  if (!dom.badgeUsuarios || !dom.listaUsuarios) return;

  dom.badgeUsuarios.textContent = String(estadoPanel.usuarios.length);
  const filtroNombre = estadoPanel.busquedaUsuarioNombre.trim().toLowerCase();
  const filtroArea = estadoPanel.busquedaUsuarioArea.trim().toLowerCase();

  const filtrados = estadoPanel.usuarios.filter((u) => {
    const matchNombre = !filtroNombre
      || String(u.nombre_apellido || '').toLowerCase().includes(filtroNombre)
      || String(u.user_id || '').toLowerCase().includes(filtroNombre);
    const matchArea = !filtroArea
      || String(u.area_trabajo || '').toLowerCase().includes(filtroArea);
    return matchNombre && matchArea;
  });

  if (!filtrados.length) {
    const msg = estadoPanel.usuarios.length === 0
      ? 'Aún no hay usuarios registrados.'
      : 'No hay usuarios que coincidan con el nombre y área buscados.';
    dom.listaUsuarios.innerHTML = renderizarListaVacia('Sin usuarios encontrados', msg);
    return;
  }

  dom.listaUsuarios.innerHTML = filtrados
    .map((u) => {
      const estadoClave = u.tiene_password
        ? '<span class="badge badge-estado-resuelto">Con contraseña</span>'
        : '<span class="badge badge-estado-pendiente">Sin contraseña</span>';
      const ultimaClave = u.password_actualizada_en
        ? `<span><strong>Clave actualizada:</strong> ${escaparHtml(formatearFechaSantiago(u.password_actualizada_en))}</span>`
        : '';

      return `
        <article class="user-admin-card" data-user-id="${escaparHtml(u.user_id)}">
          <div class="user-admin-info">
            <div style="display:flex; flex-wrap:wrap; align-items:center; gap:8px;">
              <span class="user-code">${escaparHtml(u.user_id)}</span>
              <span class="user-admin-name">${escaparHtml(u.nombre_apellido)}</span>
              ${estadoClave}
            </div>
            <div class="user-admin-meta">
              <span><strong>Área de trabajo:</strong> ${escaparHtml(u.area_trabajo)}</span>
              <span><strong>Registrado:</strong> ${escaparHtml(formatearFechaSantiago(u.creado_en))}</span>
              ${ultimaClave}
            </div>
          </div>
          <button
            type="button"
            class="btn-action btn-action-extender"
            data-reset-user-id="${escaparHtml(u.user_id)}"
          >
            Cambiar contraseña
          </button>
        </article>
      `;
    })
    .join('');
}

function renderizarTodo() {
  const ahora = new Date();
  const clasificacion = clasificarTicketsSoporte(estadoPanel.tickets, ahora);
  const pendientesOrdenados = ordenarPendientesPorUrgencia(clasificacion.pendientesAnteriores, ahora);
  const metricas = calcularMetricasMensuales(estadoPanel.tickets, ahora);

  // Badges de navegación lateral
  dom.badgeNuevos.textContent = String(clasificacion.nuevosHoy.length);
  dom.badgePendientes.textContent = String(pendientesOrdenados.length);
  dom.badgeHistorial.textContent = String(estadoPanel.tickets.length);

  if (clasificacion.vencidos24h.length > 0) {
    dom.badgeVencidos.textContent = `${clasificacion.vencidos24h.length} >24h`;
    dom.badgeVencidos.classList.remove('oculto');
  } else {
    dom.badgeVencidos.classList.add('oculto');
  }

  renderizarAlertaVencidos(clasificacion.vencidos24h, ahora);
  renderizarHome(metricas);

  dom.listaNuevos.innerHTML = clasificacion.nuevosHoy.length
    ? clasificacion.nuevosHoy
        .map((t) => renderizarTarjetaTicketSoporte(t, ahora, { mostrarAcciones: true }))
        .join('')
    : renderizarListaVacia(
        'Sin tickets nuevos hoy',
        'No hay tickets creados en el día calendario actual en estado pendiente.'
      );

  dom.listaPendientes.innerHTML = pendientesOrdenados.length
    ? pendientesOrdenados
        .map((t) =>
          renderizarTarjetaTicketSoporte(t, ahora, {
            mostrarAcciones: true,
            destacarTiempoAbierto: true
          })
        )
        .join('')
    : renderizarListaVacia(
        'Sin pendientes de días anteriores',
        'No hay tickets acumulados de jornadas previas.'
      );

  renderizarHistorialGeneral(ahora);
}

function cambiarVista(nombreVista) {
  if (!dom.vistas[nombreVista]) return;
  estadoPanel.vistaActual = nombreVista;

  for (const [clave, seccion] of Object.entries(dom.vistas)) {
    seccion.classList.toggle('oculto', clave !== nombreVista);
  }

  dom.navItems.forEach((btn) => {
    btn.classList.toggle('activo', btn.dataset.vista === nombreVista);
  });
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
    Usuario: <strong>${escaparHtml(ticket.nombre_apellido)}</strong> (${escaparHtml(ticket.user_id)}) · Área: ${escaparHtml(ticket.area_trabajo)}
  `;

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
  if (!evalPlazo.puedeExtender) {
    return;
  }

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
  const boton = event.target.closest('[data-accion][data-id]');
  if (!boton) return;

  const ticketId = boton.dataset.id;
  const accion = boton.dataset.accion;
  const ticket = estadoPanel.tickets.find((t) => t.ticket_id === ticketId);
  if (!ticket) return;

  if (accion === 'extender') {
    abrirModalExtension(ticket);
    return;
  }

  if ([ESTADOS_TICKET.RESUELTO, ESTADOS_TICKET.RECHAZADO, ESTADOS_TICKET.NULO].includes(accion)) {
    abrirModalEstado(ticket, accion);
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
    const nuevaClave = dom.inputUserPass.value;
    await actualizarPasswordUsuarioPorAdmin({
      user_id: usuario.user_id,
      nueva_password: nuevaClave,
      confirmar_password: dom.inputUserPassConfirm.value
    });
    cerrarModalClaveUsuario();
    mostrarFeedback(
      dom.feedbackUsuarios,
      'success',
      `Contraseña actualizada para ${usuario.nombre_apellido} (${usuario.user_id}). Ya puede ingresar con su nueva clave.`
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
    mostrarFeedback(
      dom.feedbackUsuarios,
      'success',
      'Contraseña de administración actualizada correctamente.'
    );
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

async function iniciarPanelSoporte() {
  estadoPanel.autenticado = true;
  dom.pantallaAcceso.classList.add('oculto');
  dom.panelSoporte.classList.remove('oculto');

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

  estadoPanel.desuscribirListener = await escucharTodosLosTickets(
    ({ tickets, metadata, modo }) => {
      estadoPanel.tickets = tickets;
      estadoPanel.metadata = metadata;
      estadoPanel.modoDatos = modo;
      actualizarIndicadorConexion();
      renderizarTodo();
    },
    (error) => {
      console.error('[Panel Soporte] Error al escuchar tickets:', error);
    }
  );

  estadoPanel.desuscribirUsuarios = await escucharTodosLosUsuarios(
    ({ usuarios }) => {
      estadoPanel.usuarios = usuarios;
      renderizarUsuariosSoporte();
    },
    (error) => {
      console.error('[Panel Soporte] Error al escuchar usuarios:', error);
    }
  );

  if (estadoPanel.intervaloReloj) {
    clearInterval(estadoPanel.intervaloReloj);
  }
  // Reevalúa vencimientos (>24h) y cambio de día (00:00 Santiago) cada 30 s
  estadoPanel.intervaloReloj = setInterval(renderizarTodo, 30000);
}

function bloquearPanelSoporte() {
  sessionStorage.removeItem(CLAVE_SESION_SOPORTE);
  estadoPanel.autenticado = false;
  if (typeof estadoPanel.desuscribirListener === 'function') {
    estadoPanel.desuscribirListener();
    estadoPanel.desuscribirListener = null;
  }
  if (typeof estadoPanel.desuscribirUsuarios === 'function') {
    estadoPanel.desuscribirUsuarios();
    estadoPanel.desuscribirUsuarios = null;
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

  const claveIngresada = dom.inputClave.value.trim();
  const valida = await verificarPasswordAdmin(claveIngresada);

  if (!valida) {
    mostrarFeedback(dom.feedbackAcceso, 'error', 'Contraseña de administración incorrecta.');
    dom.inputClave.select();
    return;
  }

  sessionStorage.setItem(CLAVE_SESION_SOPORTE, '1');
  await iniciarPanelSoporte();
}

function enlazarEventos() {
  dom.formAcceso.addEventListener('submit', manejarSubmitAcceso);
  dom.btnBloquear.addEventListener('click', bloquearPanelSoporte);
  dom.btnCambiarClaveAdmin.addEventListener('click', abrirModalClaveAdmin);

  dom.navItems.forEach((btn) => {
    btn.addEventListener('click', () => cambiarVista(btn.dataset.vista));
  });

  dom.btnIrPendientesAlerta.addEventListener('click', () => cambiarVista('pendientes'));

  dom.alertaLista.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-alerta-ticket]');
    if (!btn) return;
    cambiarVista('pendientes');
    const card = dom.listaPendientes.querySelector(`[data-ticket-id="${CSS.escape(btn.dataset.alertaTicket)}"]`);
    if (card) {
      card.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  });

  dom.listaNuevos.addEventListener('click', manejarClickAccionesTicket);
  dom.listaPendientes.addEventListener('click', manejarClickAccionesTicket);
  dom.listaHistorial.addEventListener('click', manejarClickAccionesTicket);

  dom.filtrosHistorial.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-filtro-soporte]');
    if (!btn) return;
    estadoPanel.filtroHistorial = btn.dataset.filtroSoporte;
    renderizarHistorialGeneral(new Date());
  });

  dom.buscarHistorial.addEventListener('input', (event) => {
    estadoPanel.busquedaHistorial = event.target.value;
    renderizarHistorialGeneral(new Date());
  });

  // Usuarios: filtros y modal cambio de contraseña
  dom.buscarUsuarioNombre.addEventListener('input', (event) => {
    estadoPanel.busquedaUsuarioNombre = event.target.value;
    renderizarUsuariosSoporte();
  });

  dom.buscarUsuarioArea.addEventListener('input', (event) => {
    estadoPanel.busquedaUsuarioArea = event.target.value;
    renderizarUsuariosSoporte();
  });

  dom.listaUsuarios.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-reset-user-id]');
    if (!btn) return;
    const usuario = estadoPanel.usuarios.find((u) => u.user_id === btn.dataset.resetUserId);
    if (usuario) {
      abrirModalClaveUsuario(usuario);
    }
  });

  dom.btnGenerarClaveTemp.addEventListener('click', () => {
    const clave = generarClaveTemporalLegible();
    dom.inputUserPass.value = clave;
    dom.inputUserPassConfirm.value = clave;
    mostrarFeedback(
      dom.feedbackModalClaveUsuario,
      'info',
      `Clave temporal generada: ${clave} (entrégalo al usuario después de guardar).`
    );
  });

  dom.formModalClaveUsuario.addEventListener('submit', manejarConfirmarClaveUsuario);
  dom.btnCerrarModalClaveUsuario.addEventListener('click', cerrarModalClaveUsuario);
  dom.btnCancelarModalClaveUsuario.addEventListener('click', cerrarModalClaveUsuario);

  // Modal Clave Admin
  dom.formModalClaveAdmin.addEventListener('submit', manejarConfirmarClaveAdmin);
  dom.btnCerrarModalClaveAdmin.addEventListener('click', cerrarModalClaveAdmin);
  dom.btnCancelarModalClaveAdmin.addEventListener('click', cerrarModalClaveAdmin);

  // Modal Estado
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

  window.addEventListener('online', actualizarIndicadorConexion);
  window.addEventListener('offline', actualizarIndicadorConexion);
}

async function inicializarSoporte() {
  capturarElementos();
  enlazarEventos();

  const estadoAdmin = await obtenerEstadoPasswordAdmin();
  if (estadoAdmin.usaClaveEjemplo) {
    dom.hintEjemplo.classList.remove('oculto');
    dom.hintEjemplo.textContent =
      `Clave inicial por defecto: ${estadoAdmin.claveEjemplo}. Puedes personalizarla al ingresar con "Cambiar clave Admin".`;
  }

  if (sessionStorage.getItem(CLAVE_SESION_SOPORTE) === '1') {
    await iniciarPanelSoporte();
  } else {
    dom.inputClave.focus();
  }
}

document.addEventListener('DOMContentLoaded', inicializarSoporte);
