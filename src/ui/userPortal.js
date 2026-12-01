/**
 * Controlador del Portal de Clientes (index.html):
 * - Si no hay sesión activa: muestra acceso/registro inicial con `USR-XXXXXX`.
 * - Al iniciar sesión: habilita creación de tickets y seguimiento en tiempo real por `user_id`.
 */

import { obtenerContextoDatos } from '../core/firebaseClient.js';
import {
  cerrarSesionUsuario,
  iniciarSesionUsuario,
  obtenerPerfilLocal,
  obtenerSesionActivaUsuario,
  registrarUsuarioInicial
} from '../core/userService.js';
import {
  ESTADOS_TICKET,
  ZONA_HORARIA_OBJETIVO,
  evaluarEstadoPlazoTicket,
  normalizarFechaOpcional,
  obtenerEtapaOperativaTicket,
  obtenerEtiquetaEstadoTicket
} from '../modules/tickets/ticketRules.js';
import { crearTicket, escucharTicketsUsuario } from '../modules/tickets/ticketService.js';

const FORMATEADOR_FECHA_CL = new Intl.DateTimeFormat('es-CL', {
  timeZone: ZONA_HORARIA_OBJETIVO,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23'
});

const ETIQUETAS_PRIORIDAD = Object.freeze({
  baja: 'Baja',
  normal: 'Media',
  alta: 'Alta',
  urgente: 'Urgente'
});

const estadoUI = {
  perfil: null,
  tickets: [],
  filtroEstado: 'todos',
  modoDatos: 'local',
  metadata: { fromCache: false, hasPendingWrites: false },
  desuscribirListener: null
};

const dom = {};

function capturarElementos() {
  dom.registroOverlay = document.getElementById('pantalla-registro');
  dom.portalShell = document.getElementById('portal-usuario');
  dom.tabRegistro = document.getElementById('tab-auth-registro');
  dom.tabLogin = document.getElementById('tab-auth-login');

  dom.formRegistro = document.getElementById('form-registro');
  dom.inputNombre = document.getElementById('reg-nombre');
  dom.inputArea = document.getElementById('reg-area');
  dom.inputRegPassword = document.getElementById('reg-password');
  dom.inputRegPasswordConfirm = document.getElementById('reg-password-confirm');
  dom.btnRegistro = document.getElementById('btn-registrar');
  dom.feedbackRegistro = document.getElementById('registro-feedback');

  dom.formLogin = document.getElementById('form-login');
  dom.inputLoginIdentificador = document.getElementById('login-identificador');
  dom.inputLoginPassword = document.getElementById('login-password');
  dom.btnLogin = document.getElementById('btn-login');
  dom.feedbackLogin = document.getElementById('login-feedback');

  dom.codigoUsuario = document.getElementById('ui-user-code');
  dom.nombreUsuario = document.getElementById('ui-user-name');
  dom.areaUsuario = document.getElementById('ui-user-area');
  dom.btnCopiarCodigo = document.getElementById('btn-copiar-codigo');
  dom.btnCerrarSesion = document.getElementById('btn-cerrar-sesion-usuario');
  dom.pillConexion = document.getElementById('ui-conn-pill');
  dom.textoConexion = document.getElementById('ui-conn-text');
  dom.bannerConfig = document.getElementById('banner-config');
  dom.bannerConfigTexto = document.getElementById('banner-config-texto');

  dom.formTicket = document.getElementById('form-ticket');
  dom.inputAsunto = document.getElementById('ticket-asunto');
  dom.inputDescripcion = document.getElementById('ticket-descripcion');
  dom.btnCrearTicket = document.getElementById('btn-crear-ticket');
  dom.feedbackTicket = document.getElementById('ticket-feedback');

  dom.filtrosContainer = document.getElementById('historial-filtros');
  dom.listaTickets = document.getElementById('historial-lista');
  dom.contadorHistorial = document.getElementById('historial-resumen');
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
  if (!fecha) {
    return '—';
  }
  return FORMATEADOR_FECHA_CL.format(fecha);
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

function cambiarTabAuth(modo) {
  const esRegistro = modo === 'registro';
  dom.tabRegistro.classList.toggle('activo', esRegistro);
  dom.tabRegistro.setAttribute('aria-selected', String(esRegistro));
  dom.tabLogin.classList.toggle('activo', !esRegistro);
  dom.tabLogin.setAttribute('aria-selected', String(!esRegistro));

  dom.formRegistro.classList.toggle('oculto', !esRegistro);
  dom.formLogin.classList.toggle('oculto', esRegistro);
  mostrarFeedback(dom.feedbackRegistro, '', '');
  mostrarFeedback(dom.feedbackLogin, '', '');

  if (esRegistro) {
    dom.inputNombre.focus();
  } else {
    (dom.inputLoginIdentificador.value ? dom.inputLoginPassword : dom.inputLoginIdentificador).focus();
  }
}

function actualizarIndicadorConexion() {
  if (!dom.pillConexion || !dom.textoConexion) return;

  const enLinea = typeof navigator === 'undefined' ? true : navigator.onLine;
  dom.pillConexion.classList.remove('online', 'offline', 'local');

  if (estadoUI.modoDatos === 'local') {
    dom.pillConexion.classList.add('local');
    dom.textoConexion.textContent = 'Modo Local';
    return;
  }

  if (!enLinea) {
    dom.pillConexion.classList.add('offline');
    dom.textoConexion.textContent = 'Sin conexión · Cola offline';
    return;
  }

  if (estadoUI.metadata.hasPendingWrites) {
    dom.pillConexion.classList.add('offline');
    dom.textoConexion.textContent = 'Sincronizando...';
    return;
  }

  dom.pillConexion.classList.add('online');
  dom.textoConexion.textContent = 'Cloud Firestore';
}

function renderizarPerfilEnCabecera(perfil) {
  dom.codigoUsuario.textContent = perfil.user_id;
  dom.nombreUsuario.textContent = perfil.nombre_apellido;
  dom.areaUsuario.textContent = perfil.area_trabajo;
}

function renderizarFiltros() {
  const conteos = {
    todos: estadoUI.tickets.length,
    pendiente: 0,
    resuelto: 0,
    rechazado: 0,
    nulo: 0
  };

  for (const t of estadoUI.tickets) {
    if (Object.hasOwn(conteos, t.estado)) {
      conteos[t.estado] += 1;
    }
  }

  const opciones = [
    { id: 'todos', label: 'Todos' },
    { id: ESTADOS_TICKET.PENDIENTE, label: 'Activos' },
    { id: ESTADOS_TICKET.RESUELTO, label: 'Resueltos' },
    { id: ESTADOS_TICKET.RECHAZADO, label: 'Rechazados' },
    { id: ESTADOS_TICKET.NULO, label: 'Nulos' }
  ];

  dom.filtrosContainer.innerHTML = opciones
    .map((op) => {
      const activo = estadoUI.filtroEstado === op.id ? 'activo' : '';
      return `<button type="button" class="filter-tab ${activo}" data-filtro="${op.id}">
        <span>${op.label}</span>
        <span class="filter-count">${conteos[op.id]}</span>
      </button>`;
    })
    .join('');
}

function renderizarHistorial() {
  renderizarFiltros();

  const filtrados = estadoUI.filtroEstado === 'todos'
    ? estadoUI.tickets
    : estadoUI.tickets.filter((t) => t.estado === estadoUI.filtroEstado);

  dom.contadorHistorial.textContent = `${estadoUI.tickets.length} ticket(s) registrados bajo ${estadoUI.perfil.user_id}`;

  if (filtrados.length === 0) {
    const mensajeVacio = estadoUI.tickets.length === 0
      ? 'Aún no has enviado tickets. Usa el formulario para crear tu primera solicitud.'
      : 'No hay tickets con el filtro seleccionado.';
    dom.listaTickets.innerHTML = `
      <div class="empty-state">
        <strong>Sin tickets para mostrar</strong>
        <span>${escaparHtml(mensajeVacio)}</span>
      </div>
    `;
    return;
  }

  const ahora = new Date();

  dom.listaTickets.innerHTML = filtrados
    .map((ticket) => {
      const estadoBase = ticket.estado || ESTADOS_TICKET.PENDIENTE;
      const etapa = obtenerEtapaOperativaTicket(ticket);
      const etiquetaEstado = obtenerEtiquetaEstadoTicket(ticket);
      const prioridad = ETIQUETAS_PRIORIDAD[ticket.prioridad] ? ticket.prioridad : 'normal';
      const etiquetaPrioridad = ETIQUETAS_PRIORIDAD[prioridad];
      const enCola = Boolean(ticket?._meta?.hasPendingWrites);

      let badgeSla = '';
      if (estadoBase === ESTADOS_TICKET.PENDIENTE) {
        const evalPlazo = evaluarEstadoPlazoTicket(ticket, ahora);
        if (evalPlazo.estaVencido24h) {
          badgeSla = '<span class="badge badge-sla-vencido">SLA vencido (&gt; 24 h)</span>';
        } else if (evalPlazo.horasRestantesParaVencer <= 4) {
          badgeSla = '<span class="badge badge-sla-proximo">Próximo a vencer</span>';
        }
      }

      const nota = typeof ticket.nota_resolucion === 'string' ? ticket.nota_resolucion.trim() : '';
      const tieneGestion = estadoBase !== ESTADOS_TICKET.PENDIENTE || nota.length > 0;

      const bloqueResolucion = tieneGestion
        ? `<div class="ticket-resolucion estado-${escaparHtml(estadoBase)}">
            <div class="resolucion-label">
              <span>${estadoBase === ESTADOS_TICKET.PENDIENTE ? 'Actualización de soporte' : `Resolución (${escaparHtml(etiquetaEstado)})`}</span>
              ${ticket.resuelto_en ? `<span class="resolucion-fecha">${escaparHtml(formatearFechaSantiago(ticket.resuelto_en))}</span>` : ''}
            </div>
            <p class="resolucion-texto">${escaparHtml(nota || 'Gestionado por soporte sin observación adicional.')}</p>
          </div>`
        : '';

      return `
        <article class="ticket-card" data-ticket-id="${escaparHtml(ticket.ticket_id)}">
          <div class="ticket-top">
            <div class="ticket-heading">
              <span class="ticket-id">${escaparHtml(ticket.ticket_id)}</span>
              <h3 class="ticket-title">${escaparHtml(ticket.titulo)}</h3>
            </div>
            <div class="ticket-badges">
              ${enCola ? '<span class="badge badge-sync-pending">En cola offline</span>' : ''}
              ${badgeSla}
              <span class="badge badge-prioridad-${escaparHtml(prioridad)}">${escaparHtml(etiquetaPrioridad)}</span>
              <span class="badge badge-etapa-${escaparHtml(etapa)}">${escaparHtml(etiquetaEstado)}</span>
            </div>
          </div>
          <p class="ticket-desc">${escaparHtml(ticket.descripcion)}</p>
          <div class="ticket-meta">
            <span><strong>Creado:</strong> ${escaparHtml(formatearFechaSantiago(ticket.creado_en))}</span>
            ${estadoBase === ESTADOS_TICKET.PENDIENTE ? `<span><strong>Vence:</strong> ${escaparHtml(formatearFechaSantiago(ticket.vence_en))}</span>` : ''}
            <span><strong>Área:</strong> ${escaparHtml(ticket.area_trabajo || estadoUI.perfil.area_trabajo)}</span>
          </div>
          ${bloqueResolucion}
        </article>
      `;
    })
    .join('');
}

async function iniciarListenerHistorial(userId) {
  if (typeof estadoUI.desuscribirListener === 'function') {
    estadoUI.desuscribirListener();
    estadoUI.desuscribirListener = null;
  }

  estadoUI.desuscribirListener = await escucharTicketsUsuario(
    userId,
    ({ tickets, metadata, modo }) => {
      estadoUI.tickets = tickets;
      estadoUI.metadata = metadata;
      estadoUI.modoDatos = modo;
      actualizarIndicadorConexion();
      renderizarHistorial();
    },
    (error) => {
      console.error('[Vista Usuario] Error en listener de tickets:', error);
      mostrarFeedback(
        dom.feedbackTicket,
        'error',
        'Ocurrió un error al escuchar actualizaciones en tiempo real desde Firestore.'
      );
    }
  );
}

async function activarPortalUsuario(perfil, mensajeBienvenida = '') {
  estadoUI.perfil = perfil;
  dom.registroOverlay.classList.add('oculto');
  dom.portalShell.classList.remove('oculto');

  renderizarPerfilEnCabecera(perfil);

  const contexto = await obtenerContextoDatos();
  estadoUI.modoDatos = contexto.modo;
  if (contexto.modo === 'local' && contexto.motivoLocal) {
    dom.bannerConfig.classList.remove('oculto');
    dom.bannerConfigTexto.textContent = contexto.motivoLocal;
  } else {
    dom.bannerConfig.classList.add('oculto');
  }

  actualizarIndicadorConexion();
  await iniciarListenerHistorial(perfil.user_id);

  if (mensajeBienvenida) {
    mostrarFeedback(dom.feedbackTicket, 'success', mensajeBienvenida);
  } else {
    mostrarFeedback(dom.feedbackTicket, '', '');
  }
}

function mostrarPantallaAcceso() {
  if (typeof estadoUI.desuscribirListener === 'function') {
    estadoUI.desuscribirListener();
    estadoUI.desuscribirListener = null;
  }
  estadoUI.perfil = null;
  estadoUI.tickets = [];

  dom.portalShell.classList.add('oculto');
  dom.registroOverlay.classList.remove('oculto');

  const perfilRecordado = obtenerPerfilLocal();
  if (perfilRecordado) {
    dom.inputLoginIdentificador.value = perfilRecordado.user_id;
    dom.inputLoginPassword.value = '';
    cambiarTabAuth('login');
  } else {
    dom.formRegistro.reset();
    cambiarTabAuth('registro');
  }
}

async function manejarSubmitRegistro(event) {
  event.preventDefault();
  mostrarFeedback(dom.feedbackRegistro, '', '');

  dom.btnRegistro.disabled = true;
  dom.btnRegistro.textContent = 'Generando código...';

  try {
    const resultado = await registrarUsuarioInicial({
      nombre_apellido: dom.inputNombre.value,
      area_trabajo: dom.inputArea.value,
      password: dom.inputRegPassword.value,
      confirmar_password: dom.inputRegPasswordConfirm.value
    });

    const notaOffline = resultado.enColaOffline
      ? ' Tu perfil quedó guardado localmente y se sincronizará al recuperar conexión.'
      : '';
    dom.formRegistro.reset();
    await activarPortalUsuario(
      resultado.perfil,
      `Registro completado. Tu código único es ${resultado.perfil.user_id}.${notaOffline}`
    );
  } catch (error) {
    mostrarFeedback(dom.feedbackRegistro, 'error', error.message || 'No se pudo completar el registro.');
  } finally {
    dom.btnRegistro.disabled = false;
    dom.btnRegistro.textContent = 'Guardar y obtener código';
  }
}

async function manejarSubmitLogin(event) {
  event.preventDefault();
  mostrarFeedback(dom.feedbackLogin, '', '');

  dom.btnLogin.disabled = true;
  dom.btnLogin.textContent = 'Verificando...';

  try {
    const { perfil } = await iniciarSesionUsuario({
      identificador: dom.inputLoginIdentificador.value,
      password: dom.inputLoginPassword.value
    });
    dom.inputLoginPassword.value = '';
    await activarPortalUsuario(perfil, `Bienvenido/a, ${perfil.nombre_apellido} (${perfil.user_id}).`);
  } catch (error) {
    mostrarFeedback(dom.feedbackLogin, 'error', error.message || 'No se pudo iniciar sesión.');
  } finally {
    dom.btnLogin.disabled = false;
    dom.btnLogin.textContent = 'Ingresar a mis tickets';
  }
}

async function manejarSubmitTicket(event) {
  event.preventDefault();
  mostrarFeedback(dom.feedbackTicket, '', '');

  const prioridadSeleccionada =
    dom.formTicket.querySelector('input[name="prioridad"]:checked')?.value || 'normal';

  dom.btnCrearTicket.disabled = true;
  dom.btnCrearTicket.textContent = 'Enviando...';

  try {
    const resultado = await crearTicket({
      usuario: estadoUI.perfil,
      titulo: dom.inputAsunto.value,
      descripcion: dom.inputDescripcion.value,
      prioridad: prioridadSeleccionada
    });

    dom.formTicket.reset();
    const radioNormal = dom.formTicket.querySelector('input[name="prioridad"][value="normal"]');
    if (radioNormal) {
      radioNormal.checked = true;
    }

    if (resultado.enColaOffline) {
      mostrarFeedback(
        dom.feedbackTicket,
        'info',
        `Ticket ${resultado.ticket.ticket_id} guardado en cola offline. Se sincronizará automáticamente al volver internet.`
      );
    } else {
      mostrarFeedback(
        dom.feedbackTicket,
        'success',
        `Ticket ${resultado.ticket.ticket_id} creado en estado Abierto.`
      );
    }
  } catch (error) {
    mostrarFeedback(dom.feedbackTicket, 'error', error.message || 'No se pudo crear el ticket.');
  } finally {
    dom.btnCrearTicket.disabled = false;
    dom.btnCrearTicket.textContent = 'Enviar Ticket';
  }
}

async function copiarCodigoUsuario() {
  if (!estadoUI.perfil?.user_id) return;
  try {
    await navigator.clipboard.writeText(estadoUI.perfil.user_id);
    const textoOriginal = dom.btnCopiarCodigo.textContent;
    dom.btnCopiarCodigo.textContent = '¡Copiado!';
    setTimeout(() => {
      dom.btnCopiarCodigo.textContent = textoOriginal;
    }, 1500);
  } catch {
    mostrarFeedback(
      dom.feedbackTicket,
      'info',
      `Tu código único es ${estadoUI.perfil.user_id}.`
    );
  }
}

function enlazarEventos() {
  dom.tabRegistro.addEventListener('click', () => cambiarTabAuth('registro'));
  dom.tabLogin.addEventListener('click', () => cambiarTabAuth('login'));
  dom.formRegistro.addEventListener('submit', manejarSubmitRegistro);
  dom.formLogin.addEventListener('submit', manejarSubmitLogin);
  dom.formTicket.addEventListener('submit', manejarSubmitTicket);
  dom.btnCopiarCodigo.addEventListener('click', copiarCodigoUsuario);
  dom.btnCerrarSesion.addEventListener('click', () => {
    cerrarSesionUsuario();
    mostrarPantallaAcceso();
  });

  dom.filtrosContainer.addEventListener('click', (event) => {
    const boton = event.target.closest('[data-filtro]');
    if (!boton) return;
    estadoUI.filtroEstado = boton.dataset.filtro;
    renderizarHistorial();
  });

  window.addEventListener('online', actualizarIndicadorConexion);
  window.addEventListener('offline', actualizarIndicadorConexion);
}

async function inicializarVistaUsuario() {
  capturarElementos();
  enlazarEventos();

  const sesionActiva = obtenerSesionActivaUsuario();
  if (!sesionActiva) {
    mostrarPantallaAcceso();
    return;
  }

  await activarPortalUsuario(sesionActiva);
}

document.addEventListener('DOMContentLoaded', inicializarVistaUsuario);
