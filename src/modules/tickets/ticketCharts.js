/**
 * Renderizadores SVG y HTML para gráficos del Dashboard SLA/Métricas.
 */

import { ESTADOS_TICKET } from './ticketRules.js';

const COLORES_ESTADO_GRAFICO = Object.freeze({
  [ESTADOS_TICKET.PENDIENTE]: '#f59e0b',
  [ESTADOS_TICKET.RESUELTO]: '#16a34a',
  [ESTADOS_TICKET.RECHAZADO]: '#dc2626',
  [ESTADOS_TICKET.NULO]: '#64748b'
});

function escaparHtml(valor) {
  return String(valor ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function renderizarGraficoEstadoSvg(distribucion) {
  const total = distribucion.reduce((acc, item) => acc + item.cantidad, 0);
  const radio = 58;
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
              cx="80"
              cy="80"
              r="${radio}"
              fill="none"
              stroke="${COLORES_ESTADO_GRAFICO[item.estado]}"
              stroke-width="20"
              stroke-dasharray="${largo.toFixed(2)} ${circunferencia.toFixed(2)}"
              stroke-dashoffset="${offset.toFixed(2)}"
              transform="rotate(-90 80 80)"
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
        <h3>Distribución por Estado</h3>
        <span>Mes actual + activos</span>
      </div>
      <div class="donut-wrap">
        <svg class="donut-svg" viewBox="0 0 160 160" role="img" aria-label="Gráfico de tickets por estado">
          <circle cx="80" cy="80" r="${radio}" fill="none" stroke="#e2e8f0" stroke-width="20" />
          ${segmentos}
          <text x="80" y="77" text-anchor="middle" class="donut-center-num">${total}</text>
          <text x="80" y="95" text-anchor="middle" class="donut-center-label">Tickets</text>
        </svg>
        <div class="chart-legend">${leyenda}</div>
      </div>
    </article>
  `;
}

export function renderizarGraficoAreas(distribucionAreas) {
  if (!distribucionAreas.length) {
    return `
      <article class="chart-card" id="chart-por-area">
        <div class="chart-header">
          <h3>Tickets por Área de Trabajo</h3>
          <span>Sin actividad</span>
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
              · ${item.pendiente} act.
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
        <span><span class="legend-swatch" style="display:inline-block; background:#f59e0b;"></span> Activos</span>
        <span><span class="legend-swatch" style="display:inline-block; background:#16a34a;"></span> Resueltos</span>
        <span><span class="legend-swatch" style="display:inline-block; background:#dc2626;"></span> Rechazados</span>
        <span><span class="legend-swatch" style="display:inline-block; background:#64748b;"></span> Nulos</span>
      </div>
    </article>
  `;
}
