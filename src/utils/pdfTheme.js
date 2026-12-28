// src/utils/pdfTheme.js
// MOTOR UNIFICADO DE PDFs "ECO-IMPRESIÓN" — Establecimiento San José
// Agroganadera Rincón del Sur S.A. · Las Flores, Bs. As.
//
// Estándar de diseño para impresoras de oficina y campo (blanco y negro):
//  - Encabezado sobre fondo blanco puro, logo a la izquierda, título #0F172A,
//    metadatos a la derecha y una única línea inferior de 1.5pt en verde bosque #15803D.
//  - Tablas con ancho fijo por columna + splitTextToSize: ninguna celda invade a la vecina.
//    Encabezado #F1F5F9 con texto #0F172A en negrita y borde inferior #0F172A;
//    filas alternas #FFFFFF / #F8FAFC con bordes finos #CBD5E1.
//  - Pie estándar: "Página X de Y" + fecha/hora de emisión + bloque de firma / observaciones.
//
// Nota: el proyecto usa jsPDF 2.5.2 (sin jspdf-autotable), por eso el layout de tablas
// se resuelve con cálculo estricto de anchos y salto de línea automático.

import { jsPDF } from 'jspdf';
import { sanitizePdfText } from '../lib/pdfReportBuilder.js';
import {
  formatFechaAR,
  getLocalTodayIso,
  parseTareaMeta,
  cleanTaskDescription,
} from './dateHelper.js';

export { cleanTaskDescription };

// Paleta Eco-Impresión (RGB)
export const ECO = {
  white: [255, 255, 255],
  ink: [15, 23, 42], // #0F172A
  slate: [51, 65, 85], // #334155
  muted: [100, 116, 139], // #64748B
  light: [148, 163, 184], // #94A3B8
  border: [203, 213, 225], // #CBD5E1
  headFill: [241, 245, 249], // #F1F5F9
  zebra: [248, 250, 252], // #F8FAFC
  green: [21, 128, 61], // #15803D
};

export const ECO_MARGIN = 14;
const PT_TO_MM = 0.3528;

function setColor(doc, kind, rgb) {
  const [r, g, b] = rgb;
  if (kind === 'text') doc.setTextColor(r, g, b);
  else if (kind === 'fill') doc.setFillColor(r, g, b);
  else doc.setDrawColor(r, g, b);
}

/** Sanitiza preservando saltos de línea y evitando espacios rotos antes de %. */
export function ecoText(text) {
  if (text === null || text === undefined) return '';
  return String(text)
    .split('\n')
    .map((l) => sanitizePdfText(l).replace(/(\d)\s+%/g, '$1%'))
    .filter((l, i, arr) => l !== '' || (i > 0 && arr[i - 1] !== ''))
    .join('\n')
    .trim();
}

// ------------------------------------------------------------------
// Logo institucional (carga única con fondo blanco)
// ------------------------------------------------------------------
let ecoLogoCache = null;
let ecoLogoPromise = null;

export function getEcoLogoDataUrl() {
  if (ecoLogoCache) return Promise.resolve(ecoLogoCache);
  if (ecoLogoPromise) return ecoLogoPromise;
  ecoLogoPromise = new Promise((resolve) => {
    if (typeof window === 'undefined' || typeof Image === 'undefined') {
      resolve(null);
      return;
    }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth || 256;
        canvas.height = img.naturalHeight || 256;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0);
        ecoLogoCache = canvas.toDataURL('image/png');
        resolve(ecoLogoCache);
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = '/logo-san-jose.png';
  });
  return ecoLogoPromise;
}

export function createEcoDoc({ orientation = 'portrait' } = {}) {
  return new jsPDF({ orientation, unit: 'mm', format: 'a4' });
}

// ------------------------------------------------------------------
// Encabezado Eco (fondo blanco + línea verde 1.5pt)
// ------------------------------------------------------------------
export function drawEcoHeader(
  doc,
  {
    title = 'DOCUMENTO OPERATIVO',
    subtitle = 'Establecimiento San José · Las Flores, Bs. As. (2.068 ha)',
    metaLines = [],
    logoDataUrl = null,
    compact = false,
  } = {}
) {
  const W = doc.internal.pageSize.getWidth();
  const m = ECO_MARGIN;

  if (compact) {
    // Encabezado breve para páginas siguientes
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    setColor(doc, 'text', ECO.ink);
    const t = doc.splitTextToSize(ecoText(title), W - m * 2 - 60)[0] || '';
    doc.text(t, m, 12);
    if (metaLines[0]) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7);
      setColor(doc, 'text', ECO.muted);
      doc.text(doc.splitTextToSize(ecoText(metaLines[0]), 58)[0] || '', W - m, 12, { align: 'right' });
    }
    setColor(doc, 'draw', ECO.green);
    doc.setLineWidth(0.8 * PT_TO_MM);
    doc.line(m, 15, W - m, 15);
    doc.setLineWidth(0.2);
    return 20;
  }

  const top = 10;
  let textX = m;
  if (logoDataUrl) {
    try {
      doc.addImage(logoDataUrl, 'PNG', m, top, 18, 18);
      textX = m + 22;
    } catch {
      textX = m;
    }
  }

  const rightW = 60;
  const leftW = W - m - rightW - textX - 4;

  // Razón social
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  setColor(doc, 'text', ECO.muted);
  doc.text('AGROGANADERA RINCÓN DEL SUR S.A.', textX, top + 3.2);

  // Título principal
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  setColor(doc, 'text', ECO.ink);
  const titleLines = doc.splitTextToSize(ecoText(title), leftW).slice(0, 2);
  doc.text(titleLines, textX, top + 9.3);
  let leftBottom = top + 9.3 + (titleLines.length - 1) * 5.4;

  // Subtítulo (datos del establecimiento)
  if (subtitle) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.8);
    setColor(doc, 'text', ECO.slate);
    const subLines = doc.splitTextToSize(ecoText(subtitle), leftW).slice(0, 2);
    doc.text(subLines, textX, leftBottom + 4.6);
    leftBottom += 4.6 + (subLines.length - 1) * 3.4;
  }

  // Metadatos a la derecha
  let ry = top + 3.2;
  (metaLines || []).filter(Boolean).forEach((line, idx) => {
    doc.setFont('helvetica', idx === 0 ? 'bold' : 'normal');
    doc.setFontSize(idx === 0 ? 7.6 : 7.1);
    setColor(doc, 'text', idx === 0 ? ECO.ink : ECO.slate);
    const l = doc.splitTextToSize(ecoText(line), rightW)[0] || '';
    doc.text(l, W - m, ry, { align: 'right' });
    ry += 3.9;
  });

  const lineY = Math.max(top + 18, leftBottom, ry - 1) + 3;
  setColor(doc, 'draw', ECO.green);
  doc.setLineWidth(1.5 * PT_TO_MM);
  doc.line(m, lineY, W - m, lineY);
  doc.setLineWidth(0.2);
  return lineY + 5;
}

// ------------------------------------------------------------------
// Tabla Eco sin desbordes
// columns: [{ header, key, width, align, checkbox }]
// celda: string | Array<{ text, bold, size, color }>
// ------------------------------------------------------------------
export function drawEcoTable(
  doc,
  {
    startY,
    columns = [],
    rows = [],
    fontSize = 7.6,
    padX = 1.8,
    padY = 1.9,
    minRowH = 8,
    bottomLimit = null,
    onNewPage = null,
  } = {}
) {
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const m = ECO_MARGIN;
  const cw = W - m * 2;
  const totalW = columns.reduce((s, c) => s + (Number(c.width) || 20), 0) || cw;
  const k = cw / totalW;
  let acc = m;
  const cols = columns.map((c) => {
    const w = (Number(c.width) || 20) * k;
    const col = { ...c, w, x: acc };
    acc += w;
    return col;
  });
  const limit = bottomLimit ?? H - 18;
  let y = Number.isFinite(startY) ? startY : 40;

  const drawHead = () => {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7);
    const headLines = cols.map((c) => doc.splitTextToSize(ecoText(c.header || ''), c.w - padX * 2));
    const maxL = Math.max(1, ...headLines.map((l) => l.length));
    const hh = maxL * 3.1 + 3.6;
    setColor(doc, 'fill', ECO.headFill);
    doc.rect(m, y, cw, hh, 'F');
    setColor(doc, 'text', ECO.ink);
    cols.forEach((c, i) => {
      const lines = headLines[i];
      let tx = c.x + padX;
      let align = 'left';
      if (c.align === 'right') {
        tx = c.x + c.w - padX;
        align = 'right';
      } else if (c.align === 'center' || c.checkbox) {
        tx = c.x + c.w / 2;
        align = 'center';
      }
      doc.text(lines, tx, y + 3.9, { align });
    });
    setColor(doc, 'draw', ECO.ink);
    doc.setLineWidth(0.35);
    doc.line(m, y + hh, m + cw, y + hh);
    doc.setLineWidth(0.2);
    y += hh;
  };

  const layoutCell = (col, val) => {
    if (col.checkbox) return { parts: [], h: 4.2 };
    const rawParts = Array.isArray(val) ? val : [{ text: val }];
    const parts = [];
    let h = 0;
    rawParts
      .filter((p) => p && p.text !== null && p.text !== undefined && String(p.text).trim() !== '')
      .forEach((p, idx) => {
        const size = p.size || fontSize;
        doc.setFont('helvetica', p.bold ? 'bold' : 'normal');
        doc.setFontSize(size);
        const lines = doc.splitTextToSize(ecoText(p.text), col.w - padX * 2);
        const lh = size * PT_TO_MM * 1.25;
        if (idx > 0) h += 0.7;
        h += lines.length * lh;
        parts.push({ lines, size, lh, bold: Boolean(p.bold), color: p.color || ECO.ink });
      });
    return { parts, h };
  };

  drawHead();

  rows.forEach((row, idx) => {
    const cells = cols.map((c) => layoutCell(c, row[c.key]));
    const contentH = Math.max(0, ...cells.map((c) => c.h));
    const rowH = Math.max(minRowH, contentH + padY * 2);

    if (y + rowH > limit) {
      doc.addPage();
      y = onNewPage ? onNewPage() : 16;
      drawHead();
    }

    // Filas alternas #FFFFFF / #F8FAFC
    if (idx % 2 === 1) {
      setColor(doc, 'fill', ECO.zebra);
      doc.rect(m, y, cw, rowH, 'F');
    }

    cols.forEach((c, i) => {
      const cell = cells[i];
      if (c.checkbox) {
        setColor(doc, 'draw', ECO.ink);
        doc.setLineWidth(0.35);
        const bx = c.x + (c.w - 4.2) / 2;
        doc.rect(bx, y + padY, 4.2, 4.2);
        if (row._checked) {
          doc.setFont('helvetica', 'bold');
          doc.setFontSize(8);
          setColor(doc, 'text', ECO.ink);
          doc.text('X', bx + 2.1, y + padY + 3.3, { align: 'center' });
        }
        doc.setLineWidth(0.2);
        return;
      }
      let ty = y + padY;
      cell.parts.forEach((p, pIdx) => {
        if (pIdx > 0) ty += 0.7;
        doc.setFont('helvetica', p.bold ? 'bold' : 'normal');
        doc.setFontSize(p.size);
        setColor(doc, 'text', p.color);
        p.lines.forEach((line) => {
          ty += p.lh;
          const baseline = ty - p.lh * 0.25;
          if (c.align === 'right') doc.text(line, c.x + c.w - padX, baseline, { align: 'right' });
          else if (c.align === 'center') doc.text(line, c.x + c.w / 2, baseline, { align: 'center' });
          else doc.text(line, c.x + padX, baseline);
        });
      });
    });

    // Bordes finos #CBD5E1
    setColor(doc, 'draw', ECO.border);
    doc.setLineWidth(0.2);
    doc.line(m, y + rowH, m + cw, y + rowH);
    cols.slice(1).forEach((c) => doc.line(c.x, y, c.x, y + rowH));
    doc.line(m, y, m, y + rowH);
    doc.line(m + cw, y, m + cw, y + rowH);

    y += rowH;
  });

  return y;
}

// ------------------------------------------------------------------
// Bloque de cierre: Observaciones de Campo + Firma Responsable
// ------------------------------------------------------------------
export function drawEcoSignatureBlock(
  doc,
  y,
  {
    obsLabel = 'Observaciones de Campo',
    obsLines = 3,
    leftLabel = 'Firma Responsable',
    rightLabel = 'Aclaración y Fecha',
    onNewPage = null,
  } = {}
) {
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const m = ECO_MARGIN;
  const needed = 8 + obsLines * 7 + 24;
  let cy = y;
  if (cy + needed > H - 16) {
    doc.addPage();
    cy = onNewPage ? onNewPage() : 18;
  }
  cy += 6;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.6);
  setColor(doc, 'text', ECO.ink);
  doc.text(ecoText(obsLabel).toUpperCase(), m, cy);
  setColor(doc, 'draw', ECO.border);
  doc.setLineWidth(0.25);
  for (let i = 0; i < obsLines; i++) {
    cy += 7;
    doc.line(m, cy, W - m, cy);
  }
  cy += 20;
  const boxW = (W - m * 2 - 24) / 2;
  setColor(doc, 'draw', ECO.ink);
  doc.setLineWidth(0.3);
  doc.line(m, cy, m + boxW, cy);
  doc.line(W - m - boxW, cy, W - m, cy);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.2);
  setColor(doc, 'text', ECO.slate);
  doc.text(ecoText(leftLabel), m + boxW / 2, cy + 4, { align: 'center' });
  doc.text(ecoText(rightLabel), W - m - boxW / 2, cy + 4, { align: 'center' });
  doc.setLineWidth(0.2);
  return cy + 8;
}

// ------------------------------------------------------------------
// Pie estándar: leyenda + emisión + "Página X de Y"
// ------------------------------------------------------------------
export function applyEcoFooters(
  doc,
  { leftText = 'Establecimiento San José · Agroganadera Rincón del Sur S.A.', emision = new Date() } = {}
) {
  const total = doc.internal.getNumberOfPages();
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const m = ECO_MARGIN;
  const hora = emision.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false });
  const emStr = `Emitido: ${formatFechaAR(emision)} · ${hora} hs`;

  for (let i = 1; i <= total; i++) {
    doc.setPage(i);
    setColor(doc, 'draw', ECO.border);
    doc.setLineWidth(0.2);
    doc.line(m, H - 12, W - m, H - 12);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.8);
    setColor(doc, 'text', ECO.muted);
    doc.text(ecoText(leftText), m, H - 7.5);
    doc.text(emStr, W / 2, H - 7.5, { align: 'center' });
    doc.setFont('helvetica', 'bold');
    setColor(doc, 'text', ECO.slate);
    doc.text(`Página ${i} de ${total}`, W - m, H - 7.5, { align: 'right' });
  }
}

// ------------------------------------------------------------------
// HOJA DE TAREAS OPERATIVAS (primera implementación del estándar Eco)
// ------------------------------------------------------------------
function getEstadoTarea(t) {
  if (t?.completada || t?.estado === 'completada' || t?.estado === 'Completada') return 'completada';
  if (t?.estado === 'en_curso' || t?.estado === 'En Curso') return 'en_curso';
  return 'pendiente';
}

function potreroLabel(num) {
  if (num === null || num === undefined || num === '') return '';
  if (Number(num) === 2) return 'Potrero 2/3';
  if (Number(num) === 38) return 'Potrero NN';
  return `Potrero ${num}`;
}

export async function exportarHojaTareasEcoPDF(
  tareas = [],
  {
    periodoLabel = 'Hoja de Trabajo Operativa',
    filtrosLabel = '',
    fechaOperacion = '',
    blankRows = 4,
    notify = null,
  } = {}
) {
  try {
    const logoDataUrl = await getEcoLogoDataUrl();
    const doc = createEcoDoc();
    const hoyIso = fechaOperacion || getLocalTodayIso();
    const fechaStr = formatFechaAR(hoyIso);
    const title = 'Hoja de Tareas Operativas';

    const onNewPage = () =>
      drawEcoHeader(doc, { title, metaLines: [`${fechaStr} · ${periodoLabel}`], compact: true });

    let y = drawEcoHeader(doc, {
      title,
      subtitle: 'Establecimiento San José · Las Flores, Bs. As. (2.068 ha)',
      metaLines: [`Fecha: ${fechaStr}`, periodoLabel, `${tareas.length} tarea${tareas.length === 1 ? '' : 's'} seleccionada${tareas.length === 1 ? '' : 's'}`],
      logoDataUrl,
    });

    // Resumen en línea (sin plastas de color)
    const enCurso = tareas.filter((t) => getEstadoTarea(t) === 'en_curso').length;
    const vencidas = tareas.filter(
      (t) => getEstadoTarea(t) !== 'completada' && t.fecha_limite && String(t.fecha_limite).slice(0, 10) < hoyIso
    ).length;
    const altas = tareas.filter(
      (t) => getEstadoTarea(t) !== 'completada' && (t.prioridad === 'Urgente' || t.prioridad === 'Alta')
    ).length;

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    setColor(doc, 'text', ECO.ink);
    doc.text(
      `Total: ${tareas.length}   ·   En curso: ${enCurso}   ·   Vencidas: ${vencidas}   ·   Alta / Urgente: ${altas}`,
      ECO_MARGIN,
      y
    );
    y += 4.2;
    if (filtrosLabel) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.2);
      setColor(doc, 'text', ECO.slate);
      const fl = doc.splitTextToSize(ecoText(`Filtros: ${filtrosLabel}`), doc.internal.pageSize.getWidth() - ECO_MARGIN * 2);
      doc.text(fl, ECO_MARGIN, y);
      y += fl.length * 3.3;
    }
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(7);
    setColor(doc, 'text', ECO.muted);
    doc.text('Tildar [X] cada tarea al finalizarla, anotar novedades y firmar al pie.', ECO_MARGIN, y + 0.5);
    y += 5;

    const columns = [
      { header: '[ ]', key: 'check', width: 8, checkbox: true },
      { header: 'Tarea / Instrucciones', key: 'tarea', width: 76 },
      { header: 'Ubicación', key: 'ubicacion', width: 32 },
      { header: 'Responsable', key: 'responsable', width: 24 },
      { header: 'Prioridad / Estado', key: 'prioridad', width: 21 },
      { header: 'Límite', key: 'limite', width: 21 },
    ];

    const rows = tareas.map((t) => {
      const meta = parseTareaMeta(t);
      const estado = getEstadoTarea(t);
      const avances = Array.isArray(t.avances) ? t.avances : [];
      const ult = avances.length > 0 ? avances[avances.length - 1] : null;
      const extras = [meta.duracion_estimada ? `Duración est.: ${meta.duracion_estimada}` : '', meta.plazo_compra ? `Plazo: ${meta.plazo_compra}` : '']
        .filter(Boolean)
        .join(' · ');
      const venc = estado !== 'completada' && t.fecha_limite && String(t.fecha_limite).slice(0, 10) < hoyIso;

      return {
        _checked: estado === 'completada',
        tarea: [
          { text: cleanTaskDescription(t.titulo) || 'Tarea sin título', bold: true },
          { text: meta.observacionesLimpias, size: 7, color: ECO.slate },
          { text: extras, size: 6.6, color: ECO.muted },
          ult
            ? {
                text: `Último avance ${formatFechaAR(ult.fecha, '')}${ult.porcentaje != null ? ` (${ult.porcentaje}%)` : ''}: ${cleanTaskDescription(ult.nota)}`,
                size: 6.6,
                color: ECO.muted,
              }
            : null,
        ].filter(Boolean),
        ubicacion: [potreroLabel(t.potrero_numero), cleanTaskDescription(t.infraestructura_nombre), t.categoria]
          .filter(Boolean)
          .join(' · ') || 'General',
        responsable: cleanTaskDescription(t.responsable) || 'Sin asignar',
        prioridad: [
          { text: t.prioridad || 'Media', bold: true },
          { text: estado === 'en_curso' ? 'En curso' : estado === 'completada' ? 'Completada' : 'Pendiente', size: 6.6, color: ECO.muted },
        ],
        limite: [
          { text: t.fecha_limite ? formatFechaAR(t.fecha_limite) : 'S/F', bold: Boolean(venc) },
          venc ? { text: 'VENCIDA', bold: true, size: 6.4 } : null,
        ].filter(Boolean),
      };
    });

    const nBlank = Math.max(0, Math.min(20, Number(blankRows) || 0));
    for (let b = 0; b < nBlank; b++) {
      rows.push({ tarea: '', ubicacion: '', responsable: '', prioridad: '', limite: '' });
    }

    y = drawEcoTable(doc, { startY: y, columns, rows, minRowH: 8.5, onNewPage });

    drawEcoSignatureBlock(doc, y, {
      leftLabel: 'Firma Responsable / Encargado',
      rightLabel: 'Aclaración y Fecha de Ejecución',
      onNewPage,
    });

    applyEcoFooters(doc);

    const suffix = String(hoyIso).replace(/-/g, '');
    const fileName = `Hoja_Tareas_San_Jose_${suffix}.pdf`;
    doc.save(fileName);
    notify?.(`✓ Hoja de Tareas PDF descargada (${fileName}).`, 'success');
    return { success: true, fileName };
  } catch (err) {
    console.error('Error exportando Hoja de Tareas Eco PDF:', err);
    notify?.(`Error al exportar PDF: ${err.message}`, 'error');
    return { success: false, error: err };
  }
}

// ------------------------------------------------------------------
// DICTAMEN IA / AUDITORÍA ESTRATÉGICA (ECO-IMPRESIÓN SIN CORTES)
// ------------------------------------------------------------------
export async function exportarDictamenEcoPDF({
  title = 'DICTAMEN TÉCNICO — ESTABLECIMIENTO SAN JOSÉ',
  subtitle = 'Establecimiento San José · Las Flores, Bs. As. (2.068 ha)',
  metaLines = [],
  sections = [],
  fechaOperacion = '',
  fileName = null,
  notify = null,
} = {}) {
  try {
    const logoDataUrl = await getEcoLogoDataUrl();
    const doc = createEcoDoc();
    const W = doc.internal.pageSize.getWidth();
    const H = doc.internal.pageSize.getHeight();
    const m = ECO_MARGIN;
    const cw = W - m * 2;
    const hoyIso = fechaOperacion || getLocalTodayIso();
    const fechaStr = formatFechaAR(hoyIso);

    const onNewPage = () =>
      drawEcoHeader(doc, { title, metaLines: [fechaStr], compact: true });

    let y = drawEcoHeader(doc, {
      title,
      subtitle,
      metaLines: metaLines.length > 0 ? metaLines : [`Fecha: ${fechaStr}`],
      logoDataUrl,
    });

    const bottomLimit = H - 18;
    const lineH = 4.2;

    for (const sec of sections || []) {
      const bodyStr = ecoText(sec?.body || '-');
      if (!bodyStr) continue;

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.5);
      const wrapped = doc.splitTextToSize(bodyStr, cw - 8);

      // Si la sección es muy larga, paginar línea por línea dentro de un recuadro limpio
      let idx = 0;
      let isFirstChunk = true;
      while (idx < wrapped.length) {
        const headerH = isFirstChunk ? 7.5 : 3;
        const availH = bottomLimit - y;
        if (availH < headerH + lineH + 4) {
          doc.addPage();
          y = onNewPage();
          continue;
        }
        const maxLinesHere = Math.max(1, Math.floor((bottomLimit - y - headerH - 4) / lineH));
        const chunk = wrapped.slice(idx, idx + maxLinesHere);
        const boxH = headerH + chunk.length * lineH + 3.5;

        setColor(doc, 'fill', sec.highlight ? ECO.headFill : ECO.white);
        setColor(doc, 'draw', sec.highlight ? ECO.ink : ECO.border);
        doc.setLineWidth(sec.highlight ? 0.35 : 0.25);
        doc.roundedRect(m, y, cw, boxH, 1.5, 1.5, 'FD');

        let ty = y + 5.2;
        if (isFirstChunk && sec.title) {
          doc.setFont('helvetica', 'bold');
          doc.setFontSize(8.5);
          setColor(doc, 'text', ECO.ink);
          const headLine = doc.splitTextToSize(ecoText(sec.title), cw - 8)[0] || '';
          doc.text(headLine, m + 4, ty);
          ty += 4.8;
        } else {
          ty = y + 4.8;
        }

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8.5);
        setColor(doc, 'text', ECO.slate);
        chunk.forEach((line) => {
          doc.text(line, m + 4, ty);
          ty += lineH;
        });

        y += boxH + 3.5;
        idx += chunk.length;
        isFirstChunk = false;
      }
    }

    applyEcoFooters(doc);
    const suffix = String(hoyIso).replace(/-/g, '');
    const outName = fileName || `Dictamen_San_Jose_${suffix}.pdf`;
    doc.save(outName);
    notify?.(`✓ PDF descargado (${outName}).`, 'success');
    return { success: true, fileName: outName };
  } catch (err) {
    console.error('Error exportando Dictamen Eco PDF:', err);
    notify?.(`Error al exportar PDF: ${err.message}`, 'error');
    return { success: false, error: err };
  }
}

// ------------------------------------------------------------------
// REPORTE EJECUTIVO DE INFORMES (ECO-IMPRESIÓN)
// ------------------------------------------------------------------
export async function exportarReporteEjecutivoEcoPDF({
  title = 'REPORTE EJECUTIVO — ESTABLECIMIENTO SAN JOSÉ',
  periodoLabel = '',
  kpis = [],
  columns = [],
  rows = [],
  fechaOperacion = '',
  notify = null,
} = {}) {
  try {
    const logoDataUrl = await getEcoLogoDataUrl();
    const doc = createEcoDoc();
    const hoyIso = fechaOperacion || getLocalTodayIso();
    const fechaStr = formatFechaAR(hoyIso);

    const onNewPage = () =>
      drawEcoHeader(doc, { title, metaLines: [`${fechaStr} · ${periodoLabel}`], compact: true });

    let y = drawEcoHeader(doc, {
      title,
      subtitle: 'Establecimiento San José · Agroganadera Rincón del Sur S.A. (2.068 ha)',
      metaLines: [`Fecha: ${fechaStr}`, periodoLabel].filter(Boolean),
      logoDataUrl,
    });

    if (kpis.length > 0) {
      const W = doc.internal.pageSize.getWidth();
      const cw = W - ECO_MARGIN * 2;
      const colW = (cw - (kpis.length - 1) * 3) / kpis.length;
      kpis.forEach((k, idx) => {
        const x = ECO_MARGIN + idx * (colW + 3);
        setColor(doc, 'fill', ECO.headFill);
        setColor(doc, 'draw', ECO.border);
        doc.roundedRect(x, y, colW, 16, 1.5, 1.5, 'FD');
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(6.5);
        setColor(doc, 'text', ECO.muted);
        doc.text(doc.splitTextToSize(ecoText(k.label || ''), colW - 4)[0] || '', x + 2.5, y + 5);
        doc.setFontSize(9.5);
        setColor(doc, 'text', ECO.ink);
        doc.text(doc.splitTextToSize(ecoText(k.value || '-'), colW - 4)[0] || '', x + 2.5, y + 10.5);
        if (k.sub) {
          doc.setFont('helvetica', 'normal');
          doc.setFontSize(6.2);
          setColor(doc, 'text', ECO.slate);
          doc.text(doc.splitTextToSize(ecoText(k.sub), colW - 4)[0] || '', x + 2.5, y + 14.2);
        }
      });
      y += 20;
    }

    if (columns.length > 0 && rows.length > 0) {
      y = drawEcoTable(doc, { startY: y, columns, rows, minRowH: 7.5, onNewPage });
    }

    applyEcoFooters(doc);
    const suffix = String(hoyIso).replace(/-/g, '');
    const outName = `Reporte_Ejecutivo_San_Jose_${suffix}.pdf`;
    doc.save(outName);
    notify?.(`✓ Reporte Ejecutivo PDF descargado (${outName}).`, 'success');
    return { success: true, fileName: outName };
  } catch (err) {
    console.error('Error exportando Reporte Ejecutivo Eco PDF:', err);
    notify?.(`Error al exportar PDF: ${err.message}`, 'error');
    return { success: false, error: err };
  }
}

// ------------------------------------------------------------------
// ESTÁNDAR DE IMPRESIÓN LEGIBLE A4 (RETROCOMPATIBLE)
// ------------------------------------------------------------------
export const PDF_PRINT_LAYOUT = {
  pageWidth: 210,
  pageHeight: 297,
  marginX: 12,
  marginTop: 12,
  marginBottom: 14,
  contentWidth: 186, // 210 - 12 * 2 (simétrico: x = 12..198)
  fontSize: {
    title: 15,
    subtitle: 11,
    sectionHeader: 10.5,
    body: 10,
    label: 9,
    tableHeader: 9,
    kpiValue: 15.5,
    kpiLabel: 8.5,
    footer: 8,
  },
  bodyLineHeight: 5.4,
  sectionGap: 6,
  cardPad: 4.5,
  colors: {
    primary: [17, 24, 39],      // #111827
    label: [55, 65, 81],        // #374151
    border: [148, 163, 184],    // #94A3B8
    borderSoft: [203, 213, 225],// #CBD5E1
    accent: [6, 78, 59],        // #064E3B (verde institucional)
    accentSoft: [236, 253, 245],// #ECFDF5
    bgSoft: [248, 250, 252],    // #F8FAFC
    white: [255, 255, 255],
  },
};

/**
 * Encabezado compacto de impresión A4 (~24 mm de alto): fondo blanco con barra verde
 * institucional de 2.5 mm arriba, logo nítido y tipografía legible (ahorra tóner).
 */
export function drawCompactPrintHeader(
  doc,
  {
    title = 'ESTABLECIMIENTO SAN JOSÉ',
    subtitle = '',
    metaRight = [],
    logoDataUrl = null,
  } = {}
) {
  const L = PDF_PRINT_LAYOUT;
  const x0 = L.marginX;
  const x1 = L.marginX + L.contentWidth;
  let y = L.marginTop;

  // Barra superior verde institucional (2.5 mm)
  doc.setFillColor(...L.colors.accent);
  doc.rect(x0, y, L.contentWidth, 2.5, 'F');
  y += 5;

  const logoSize = 14;
  let textX = x0;
  if (logoDataUrl) {
    try {
      doc.addImage(logoDataUrl, 'PNG', x0, y, logoSize, logoSize);
      textX = x0 + logoSize + 4;
    } catch {
      textX = x0;
    }
  }

  // Metadatos a la derecha (alineados al borde derecho x = 198)
  const rightLines = (Array.isArray(metaRight) ? metaRight : [metaRight]).filter(Boolean);
  const rightReserve = rightLines.length > 0 ? 48 : 0;
  const maxTitleW = x1 - textX - rightReserve - 2;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(L.fontSize.title);
  doc.setTextColor(...L.colors.primary);
  const titleLines = doc.splitTextToSize(ecoText(title), Math.max(60, maxTitleW));
  doc.text(titleLines[0] || '', textX, y + 5.5);

  if (subtitle) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(L.fontSize.subtitle);
    doc.setTextColor(...L.colors.label);
    const subLines = doc.splitTextToSize(ecoText(subtitle), Math.max(60, maxTitleW));
    doc.text(subLines[0] || '', textX, y + 11.2);
  }

  if (rightLines.length > 0) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(L.fontSize.label);
    doc.setTextColor(...L.colors.label);
    rightLines.forEach((ln, idx) => {
      doc.text(ecoText(ln), x1, y + 5 + idx * 4.6, { align: 'right' });
    });
  }

  const bottomY = y + Math.max(logoSize, rightLines.length * 4.6 + 3) + 3;
  doc.setDrawColor(...L.colors.border);
  doc.setLineWidth(0.35);
  doc.line(x0, bottomY, x1, bottomY);

  return bottomY + L.sectionGap;
}

export default {
  ECO,
  ECO_MARGIN,
  PDF_PRINT_LAYOUT,
  ecoText,
  getEcoLogoDataUrl,
  createEcoDoc,
  drawEcoHeader,
  drawCompactPrintHeader,
  drawEcoTable,
  drawEcoSignatureBlock,
  applyEcoFooters,
  cleanTaskDescription,
  exportarHojaTareasEcoPDF,
  exportarDictamenEcoPDF,
  exportarReporteEjecutivoEcoPDF,
};
