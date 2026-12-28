/**
 * src/utils/dateHelper.js
 * Utilidades Centralizadas de Fechas en Formato Argentino (DD/MM/YYYY)
 * Establecimiento San José · Agroganadera Rincón del Sur S.A.
 */

/**
 * Convierte cualquier fecha ISO (YYYY-MM-DD o YYYY-MM-DDTHH:mm:ss...)
 * a formato argentino DD/MM/YYYY sin desfases de huso horario.
 *
 * Ejemplos:
 *  - '2026-11-23' -> '23/11/2026'
 *  - '2026-11-23T14:30:00Z' -> '23/11/2026'
 *  - '23/11/2026' -> '23/11/2026'
 *  - null / undefined / '' -> '—'
 *
 * @param {string|Date} fechaInput
 * @param {string} fallback Texto si es nulo o vacío (por defecto '—')
 * @returns {string} Fecha formateada en DD/MM/YYYY
 */
export function formatFechaAR(fechaInput, fallback = '—') {
  if (!fechaInput) return fallback;

  if (typeof fechaInput !== 'string') {
    if (fechaInput instanceof Date && !isNaN(fechaInput.getTime())) {
      const y = fechaInput.getFullYear();
      const m = String(fechaInput.getMonth() + 1).padStart(2, '0');
      const d = String(fechaInput.getDate()).padStart(2, '0');
      return `${d}/${m}/${y}`;
    }
    fechaInput = String(fechaInput);
  }

  const clean = fechaInput.trim();
  if (!clean || clean === '-' || clean === 'null' || clean === 'undefined') return fallback;

  // Si ya viene en formato DD/MM/YYYY
  if (/^\d{1,2}\/\d{1,2}\/\d{4}$/.test(clean)) {
    const [d, m, y] = clean.split('/');
    return `${d.padStart(2, '0')}/${m.padStart(2, '0')}/${y}`;
  }

  // Si viene en formato YYYY-MM-DD o timestamp ISO
  const datePart = clean.split('T')[0].split(' ')[0];
  const parts = datePart.split('-');
  if (parts.length === 3 && parts[0].length === 4) {
    const [y, m, d] = parts;
    return `${d.padStart(2, '0')}/${m.padStart(2, '0')}/${y}`;
  }

  return clean;
}

/**
 * Formatea un timestamp o Date a fecha y hora real en Argentina en formato 24 horas:
 * 'vie, 20/11/2026 · 02:35 hs' usando 'America/Argentina/Buenos_Aires' y hour12: false.
 *
 * @param {string|Date} fechaInput
 * @param {string} fallback
 * @returns {string}
 */
export function formatFechaHoraCorteAR(fechaInput, fallback = '—') {
  if (!fechaInput) return fallback;
  try {
    let dateObj;
    if (fechaInput instanceof Date) {
      dateObj = fechaInput;
    } else {
      dateObj = new Date(fechaInput);
    }
    if (isNaN(dateObj.getTime())) return fallback;

    const weekdayStr = new Intl.DateTimeFormat('es-AR', {
      weekday: 'short',
      timeZone: 'America/Argentina/Buenos_Aires',
    }).format(dateObj);

    const dayStr = new Intl.DateTimeFormat('es-AR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      timeZone: 'America/Argentina/Buenos_Aires',
    }).format(dateObj);

    const timeStr = new Intl.DateTimeFormat('es-AR', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      timeZone: 'America/Argentina/Buenos_Aires',
    }).format(dateObj);

    const cleanWeekday = (weekdayStr || '').replace('.', '').trim().toLowerCase();
    return `${cleanWeekday}, ${dayStr} · ${timeStr} hs`;
  } catch {
    return fallback;
  }
}

/**
 * Genera la URL oficial de Google Calendar para agendar un evento en 1 toque
 * desde el celular o computadora con recordatorio predefinido.
 *
 * @param {Object} options
 * @param {string} options.title Título del evento
 * @param {string} options.fecha Fecha en formato YYYY-MM-DD o DD/MM/YYYY o ISO
 * @param {string} [options.details] Descripción o indicaciones del evento
 * @param {string} [options.location] Ubicación (ej: 'Establecimiento San José, Las Flores')
 * @returns {string} URL lista para abrir con window.open()
 */
export function buildGoogleCalendarUrl({ title, fecha, details = '', location = 'Establecimiento San José, Las Flores, Bs. As.' }) {
  if (!fecha) return '#';

  let datePart = '';
  if (typeof fecha === 'string') {
    const clean = fecha.trim();
    if (/^\d{1,2}\/\d{1,2}\/\d{4}$/.test(clean)) {
      const [d, m, y] = clean.split('/');
      datePart = `${y}${m.padStart(2, '0')}${d.padStart(2, '0')}`;
    } else {
      const isoDate = clean.split('T')[0].split(' ')[0];
      const parts = isoDate.split('-');
      if (parts.length === 3 && parts[0].length === 4) {
        datePart = `${parts[0]}${parts[1].padStart(2, '0')}${parts[2].padStart(2, '0')}`;
      }
    }
  } else if (fecha instanceof Date && !isNaN(fecha.getTime())) {
    const y = fecha.getFullYear();
    const m = String(fecha.getMonth() + 1).padStart(2, '0');
    const d = String(fecha.getDate()).padStart(2, '0');
    datePart = `${y}${m}${d}`;
  }

  if (!datePart || datePart.length !== 8) {
    const today = new Date();
    datePart = `${today.getFullYear()}${String(today.getMonth() + 1).padStart(2, '0')}${String(today.getDate()).padStart(2, '0')}`;
  }

  // Evento de todo el día: YYYYMMDD/YYYYMMDD (siguiente día para fin inclusivo)
  const y = parseInt(datePart.slice(0, 4), 10);
  const m = parseInt(datePart.slice(4, 6), 10) - 1;
  const d = parseInt(datePart.slice(6, 8), 10);
  const nextDay = new Date(y, m, d + 1);
  const nextDatePart = `${nextDay.getFullYear()}${String(nextDay.getMonth() + 1).padStart(2, '0')}${String(nextDay.getDate()).padStart(2, '0')}`;

  const datesParam = `${datePart}/${nextDatePart}`;
  const textParam = encodeURIComponent(title || 'San José · Tarea de Campo');
  const detailsParam = encodeURIComponent(details || 'Establecimiento San José · Agroganadera Rincón del Sur S.A.');
  const locationParam = encodeURIComponent(location);

  return `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${textParam}&dates=${datesParam}&details=${detailsParam}&location=${locationParam}`;
}

/**
 * Calcula lunes y domingo de la semana correspondiente a una fecha ISO (o base hoy).
 * @param {string|Date} [baseDate] Fecha de referencia (YYYY-MM-DD o Date)
 * @param {number} [offsetWeeks=0] Desplazamiento en semanas (0 = esta semana, 1 = próxima semana)
 * @param {number} [totalWeeks=1] Cantidad de semanas que abarca el rango (1, 2, 3...)
 * @returns {{ fechaInicio: string, fechaFin: string, label: string, lunesDate: Date, domingoDate: Date }}
 */
export function calcularRangoSemanal(baseDate = null, offsetWeeks = 0, totalWeeks = 1) {
  const d = baseDate ? (typeof baseDate === 'string' ? new Date(baseDate + 'T12:00:00') : new Date(baseDate)) : new Date();
  if (isNaN(d.getTime())) {
    return { fechaInicio: '', fechaFin: '', label: '', lunesDate: new Date(), domingoDate: new Date() };
  }
  const day = d.getDay(); // 0 Dom, 1 Lun, ..., 6 Sab
  const diffToMonday = day === 0 ? -6 : 1 - day;
  const lunes = new Date(d);
  lunes.setDate(d.getDate() + diffToMonday + (offsetWeeks * 7));

  const cantDias = Math.max(1, totalWeeks) * 7 - 1;
  const domingo = new Date(lunes);
  domingo.setDate(lunes.getDate() + cantDias);

  const toIso = (dt) => {
    const y = dt.getFullYear();
    const m = String(dt.getMonth() + 1).padStart(2, '0');
    const dayStr = String(dt.getDate()).padStart(2, '0');
    return `${y}-${m}-${dayStr}`;
  };

  const toShortAR = (dt) => {
    const m = String(dt.getMonth() + 1).padStart(2, '0');
    const dayStr = String(dt.getDate()).padStart(2, '0');
    return `${dayStr}/${m}`;
  };

  const fechaInicio = toIso(lunes);
  const fechaFin = toIso(domingo);

  let label = '';
  if (totalWeeks === 1) {
    label = `Semana ${toShortAR(lunes)} – ${toShortAR(domingo)}`;
  } else {
    label = `${totalWeeks} semanas (${toShortAR(lunes)} – ${toShortAR(domingo)})`;
  }

  return {
    fechaInicio,
    fechaFin,
    label,
    lunesDate: lunes,
    domingoDate: domingo,
  };
}

/**
 * Formatea un rango o fecha de proveedor para visualización compacta y elegante.
 * Si tiene fechaInicio y fechaFin: 'Semana 23/11 – 29/11' o '2 semanas (23/11 – 06/12)'
 * Si es puntual: '23/11/2026'
 *
 * @param {string} fechaInicio
 * @param {string} fechaFin
 * @returns {string}
 */
export function formatRangoProveedorAR(fechaInicio, fechaFin) {
  if (!fechaInicio) return '—';
  if (!fechaFin || fechaFin === fechaInicio) {
    return formatFechaAR(fechaInicio);
  }
  const d1 = new Date(fechaInicio + 'T12:00:00');
  const d2 = new Date(fechaFin + 'T12:00:00');
  if (isNaN(d1.getTime()) || isNaN(d2.getTime())) {
    return `${formatFechaAR(fechaInicio)} – ${formatFechaAR(fechaFin)}`;
  }
  const diffDays = Math.round((d2.getTime() - d1.getTime()) / (1000 * 60 * 60 * 24)) + 1;
  const semanas = Math.round(diffDays / 7);

  const toShort = (dt) => {
    const m = String(dt.getMonth() + 1).padStart(2, '0');
    const dayStr = String(dt.getDate()).padStart(2, '0');
    return `${dayStr}/${m}`;
  };

  if (semanas <= 1) {
    return `Semana ${toShort(d1)} – ${toShort(d2)}`;
  }
  return `${semanas} semanas (${toShort(d1)} – ${toShort(d2)})`;
}

/**
 * Devuelve la fecha local actual en formato YYYY-MM-DD respetando la zona horaria local sin desfasaje UTC.
 */
export function getLocalTodayIso() {
  const now = new Date();
  const offset = now.getTimezoneOffset() * 60000;
  return new Date(now.getTime() - offset).toISOString().slice(0, 10);
}

/**
 * Calcula la Campaña Productiva / Ejercicio Contable (01/09/AAAA al 31/08/(AAAA+1)).
 * Ej: '2026-09-01' -> '2026/2027', '2027-08-31' -> '2026/2027', '2026-08-31' -> '2025/2026'.
 */
export function getCampanaProductiva(fechaIso) {
  const raw = String(fechaIso || getLocalTodayIso()).trim();
  let year = NaN;
  let month = NaN;

  if (/^\d{4}-\d{2}-\d{2}/.test(raw)) {
    year = parseInt(raw.slice(0, 4), 10);
    month = parseInt(raw.slice(5, 7), 10);
  } else if (/^\d{1,2}\/\d{1,2}\/\d{4}$/.test(raw)) {
    const [, m, y] = raw.split('/');
    year = parseInt(y, 10);
    month = parseInt(m, 10);
  } else {
    const d = new Date(raw);
    if (!Number.isNaN(d.getTime())) {
      year = d.getFullYear();
      month = d.getMonth() + 1;
    }
  }

  if (Number.isNaN(year) || Number.isNaN(month)) {
    const now = new Date();
    year = now.getFullYear();
    month = now.getMonth() + 1;
  }

  return month >= 9 ? `${year}/${year + 1}` : `${year - 1}/${year}`;
}

/**
 * Devuelve el rango de fechas (01/09 al 31/08) de una campaña 'AAAA/(AAAA+1)'.
 */
export function getCampanaDateRange(campana = '2026/2027') {
  const parts = String(campana || '').split('/');
  const yStart = parseInt(parts[0], 10);
  if (Number.isNaN(yStart)) {
    return { desde: '', hasta: '', label: 'Todas las campañas' };
  }
  const yEnd = yStart + 1;
  return {
    desde: `${yStart}-09-01`,
    hasta: `${yEnd}-08-31`,
    label: `01/09/${yStart} – 31/08/${yEnd}`,
  };
}

/**
 * Evalúa si un registro (gasto, venta, lluvia, siembra, movimiento) pertenece a la campaña productiva indicada.
 */
export function itemBelongsToCampana(item, targetCampana) {
  if (!targetCampana || targetCampana === 'TODAS') return true;
  if (!item) return false;
  if (item.campana && String(item.campana).trim() !== '') {
    return String(item.campana).trim() === targetCampana;
  }
  const fecha = item.fecha || item.fecha_operacion || item.created_at;
  if (!fecha) return true;
  return getCampanaProductiva(fecha) === targetCampana;
}

/**
 * Devuelve la campaña siguiente a una dada (ej. '2026/2027' -> '2027/2028').
 */
export function getNextCampana(campana = '2026/2027') {
  const yStart = parseInt(String(campana || '').split('/')[0], 10);
  if (Number.isNaN(yStart)) return '2027/2028';
  return `${yStart + 1}/${yStart + 2}`;
}

/**
 * Devuelve la campaña activa vigente del establecimiento (por defecto la del calendario actual o la fijada por Cierre de Ejercicio).
 */
export function getCampanaActivaVigente() {
  const sysCampana = getCampanaProductiva(getLocalTodayIso());
  try {
    if (typeof localStorage !== 'undefined') {
      const stored = localStorage.getItem('sanjose_campana_activa');
      if (stored && stored !== 'TODAS') {
        const yStored = parseInt(String(stored).split('/')[0], 10);
        const ySys = parseInt(String(sysCampana).split('/')[0], 10);
        if (!Number.isNaN(yStored) && !Number.isNaN(ySys) && yStored >= ySys) {
          return stored;
        }
      }
    }
  } catch {}
  return sysCampana;
}

/**
 * Determina si una fecha (YYYY-MM-DD) pertenece a un ejercicio cerrado
 * (anterior al 01/09 del año de inicio de la campaña activa, o marcado en cierres de ejercicio).
 */
export function isFechaEnEjercicioCerrado(fechaIso, campanaActiva = null) {
  const activa = campanaActiva || getCampanaActivaVigente();
  if (!fechaIso) {
    return { cerrado: false, campanaFecha: activa, campanaActiva: activa };
  }
  const iso = String(fechaIso).slice(0, 10);
  const campanaFecha = getCampanaProductiva(iso);
  const rangoActiva = getCampanaDateRange(activa);

  // 1. Si es anterior al 01/09 de la campaña activa (ej. < 2026-09-01)
  if (rangoActiva.desde && /^\d{4}-\d{2}-\d{2}$/.test(iso) && iso < rangoActiva.desde) {
    return { cerrado: true, campanaFecha, campanaActiva: activa };
  }

  // 2. Si la campaña de la fecha fue cerrada explícitamente en Cierre de Ejercicio
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem('san_jose_cierres_ejercicio');
      if (raw) {
        const cierres = JSON.parse(raw);
        if (Array.isArray(cierres) && cierres.some((c) => c?.campana === campanaFecha)) {
          return { cerrado: true, campanaFecha, campanaActiva: activa };
        }
      }
    }
  } catch {}

  return { cerrado: false, campanaFecha, campanaActiva: activa };
}

/**
 * Protección contra escritura en ejercicios cerrados:
 * Si la fecha corresponde a una campaña cerrada (anterior al 01/09 de la campaña activa),
 * solicita confirmación explícita al usuario antes de guardar.
 * Devuelve true si puede continuar, false si el usuario cancela.
 */
export function confirmarEscrituraEjercicioCerrado(fechaIso, campanaActiva = null) {
  const { cerrado, campanaFecha } = isFechaEnEjercicioCerrado(fechaIso, campanaActiva);
  if (!cerrado) return true;
  if (typeof window === 'undefined' || typeof window.confirm !== 'function') return true;
  return window.confirm(
    `Esta fecha pertenece a un ejercicio cerrado (${campanaFecha}). ¿Confirmás que querés imputarlo allí?`
  );
}

export const TIPOS_REGISTRO_CUADERNO = [
  'Hacienda & Sanidad',
  'Infraestructura & Mantenimiento',
  'Compras',
  'Gestión & Decisiones',
  'Notas / General',
];

export const CALENDAR_CATEGORY_STYLES = {
  Hitos: {
    key: 'Hitos',
    label: 'Hitos',
    hex: '#059669',
    bgHex: '#ECFDF5',
    textHex: '#065F46',
    dot: 'bg-emerald-600',
    borderL: 'border-l-emerald-600',
    chipActive: 'bg-emerald-50 text-emerald-900 border-emerald-300',
    badge: 'bg-emerald-50 text-emerald-900 border-emerald-200',
    pill: 'bg-emerald-50 text-emerald-950 border-l-emerald-600',
  },
  'Hacienda & Sanidad': {
    key: 'Hacienda & Sanidad',
    label: 'Hacienda & Sanidad',
    hex: '#E11D48',
    bgHex: '#FFF1F2',
    textHex: '#9F1239',
    dot: 'bg-rose-600',
    borderL: 'border-l-rose-600',
    chipActive: 'bg-rose-50 text-rose-900 border-rose-300',
    badge: 'bg-rose-50 text-rose-900 border-rose-200',
    pill: 'bg-rose-50 text-rose-950 border-l-rose-600',
  },
  'Infraestructura & Mantenimiento': {
    key: 'Infraestructura & Mantenimiento',
    label: 'Infraestructura & Mantenimiento',
    hex: '#D97706',
    bgHex: '#FFFBEB',
    textHex: '#92400E',
    dot: 'bg-amber-600',
    borderL: 'border-l-amber-600',
    chipActive: 'bg-amber-50 text-amber-900 border-amber-300',
    badge: 'bg-amber-50 text-amber-900 border-amber-200',
    pill: 'bg-amber-50 text-amber-950 border-l-amber-600',
  },
  Compras: {
    key: 'Compras',
    label: 'Compras',
    hex: '#2563EB',
    bgHex: '#EFF6FF',
    textHex: '#1E40AF',
    dot: 'bg-blue-600',
    borderL: 'border-l-blue-600',
    chipActive: 'bg-blue-50 text-blue-900 border-blue-300',
    badge: 'bg-blue-50 text-blue-900 border-blue-200',
    pill: 'bg-blue-50 text-blue-950 border-l-blue-600',
  },
  'Gestión & Decisiones': {
    key: 'Gestión & Decisiones',
    label: 'Gestión & Decisiones',
    hex: '#7C3AED',
    bgHex: '#F5F3FF',
    textHex: '#5B21B6',
    dot: 'bg-violet-600',
    borderL: 'border-l-violet-600',
    chipActive: 'bg-violet-50 text-violet-900 border-violet-300',
    badge: 'bg-violet-50 text-violet-900 border-violet-200',
    pill: 'bg-violet-50 text-violet-950 border-l-violet-600',
  },
  'Notas / General': {
    key: 'Notas / General',
    label: 'Notas / General',
    hex: '#475569',
    bgHex: '#F1F5F9',
    textHex: '#1E293B',
    dot: 'bg-slate-600',
    borderL: 'border-l-slate-600',
    chipActive: 'bg-slate-100 text-slate-900 border-slate-300',
    badge: 'bg-slate-100 text-slate-800 border-slate-200',
    pill: 'bg-slate-100 text-slate-900 border-l-slate-600',
  },
};

export const AMBITOS_TAREA = ['Administración', 'Empleados'];

export const DURACIONES_TAREA = [
  '',
  '1h',
  '2h',
  '4h / Media jornada',
  '8h / Día completo',
];

/**
 * Limpia TODAS las etiquetas técnicas internas de una tarea ([TIPO:...], [CAL:...], [AMBITO:...],
 * [PLAZO:...], [DUR:...] y cualquier otra etiqueta [CLAVE:valor] en mayúsculas) para que nunca
 * aparezcan corchetes ni metadatos crudos en PDFs o vistas de lectura.
 * @param {string} text
 * @returns {string}
 */
export function cleanTaskDescription(text) {
  if (text === null || text === undefined) return '';
  return String(text)
    .replace(/\[(?:TIPO|CAL|AMBITO|ÁMBITO|PLAZO|DUR|VENTANA|EQUIPO)\s*:[^\]]*\]/gi, '')
    .replace(/\[[A-ZÁÉÍÓÚÑ_]{2,}\s*:[^\]]*\]/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\s+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Extrae metadatos estructurados (tipo_registro, agendar_calendario, plazo_compra,
 * ambito_ejecucion, duracion_estimada, observacionesLimpias) desde `tareas_campo.observaciones`.
 */
export function parseTareaMeta(tarea) {
  const obsRaw = String(tarea?.observaciones || '');
  const tipoMatch = obsRaw.match(/\[TIPO:([^\]]+)\]/i);
  const calMatch = obsRaw.match(/\[CAL:(SI|NO)\]/i);
  const plazoMatch = obsRaw.match(/\[PLAZO:([^\]]+)\]/i);
  const ambitoMatch = obsRaw.match(/\[AMBITO:([^\]]+)\]/i);
  const durMatch = obsRaw.match(/\[DUR:([^\]]+)\]/i);
  const obraMatch = obsRaw.match(/\[OBRA:(SI|NO)\]/i);

  const rawTipo = tipoMatch ? tipoMatch[1].trim() : '';
  const catLower = String(tarea?.categoria || '').toLowerCase();
  const titLower = String(tarea?.titulo || '').toLowerCase();
  const isVetOrHacienda =
    Boolean(tarea?.vet_record_id) ||
    /\[VET_ID:/i.test(obsRaw) ||
    /sanidad|vacun|rodeo|hacienda|tacto|ecograf|caravan|toro|terner|vaca|vaquill|veterin|ivermect|entore|parici|manga|destete/i.test(
      `${catLower} ${titLower}`
    );

  let es_obra = obraMatch ? obraMatch[1].toUpperCase() === 'SI' : Boolean(tarea?.es_obra);
  let tipo_registro = null;

  if (rawTipo) {
    const rl = rawTipo.toLowerCase();
    if (rl === 'hacienda & sanidad') tipo_registro = 'Hacienda & Sanidad';
    else if (rl === 'infraestructura & mantenimiento') tipo_registro = 'Infraestructura & Mantenimiento';
    else if (rl === 'compras' || rl === 'lista de compras') tipo_registro = 'Compras';
    else if (rl === 'gestión & decisiones' || rl === 'gestion & decisiones') tipo_registro = 'Gestión & Decisiones';
    else if (rl === 'notas / general' || rl === 'consultas & notas') tipo_registro = 'Notas / General';
    else if (rl === 'obra / proyecto' || rl.includes('obra')) {
      tipo_registro = 'Infraestructura & Mantenimiento';
      if (!obraMatch) es_obra = true;
    } else if (rl === 'sanidad') {
      tipo_registro = 'Hacienda & Sanidad';
    } else if (rl === 'campo & mantenimiento' || rl === 'tarea de campo') {
      tipo_registro = isVetOrHacienda ? 'Hacienda & Sanidad' : 'Infraestructura & Mantenimiento';
    }
  }

  if (!tipo_registro) {
    if (catLower.includes('compra')) tipo_registro = 'Compras';
    else if (catLower.includes('gesti') || catLower.includes('decisi') || catLower.includes('admin') || catLower.includes('finanz'))
      tipo_registro = 'Gestión & Decisiones';
    else if (catLower.includes('consulta') || catLower.includes('nota') || catLower.includes('recordat'))
      tipo_registro = 'Notas / General';
    else if (catLower.includes('obra') || catLower.includes('proyecto')) {
      tipo_registro = 'Infraestructura & Mantenimiento';
      if (!obraMatch) es_obra = true;
    } else if (isVetOrHacienda) {
      tipo_registro = 'Hacienda & Sanidad';
    } else {
      tipo_registro = 'Infraestructura & Mantenimiento';
    }
  }

  let agendar_calendario;
  if (calMatch) {
    agendar_calendario = calMatch[1].toUpperCase() === 'SI';
  } else {
    agendar_calendario =
      tipo_registro !== 'Compras' && tipo_registro !== 'Notas / General';
  }

  let ambito_ejecucion = ambitoMatch ? ambitoMatch[1].trim() : null;
  if (!ambito_ejecucion) {
    ambito_ejecucion =
      tipo_registro === 'Hacienda & Sanidad' || tipo_registro === 'Infraestructura & Mantenimiento'
        ? 'Empleados'
        : 'Administración';
  }

  const duracion_estimada = durMatch ? durMatch[1].trim() : '';
  const plazo_compra = plazoMatch ? plazoMatch[1].trim() : '';
  const observacionesLimpias = cleanTaskDescription(obsRaw);

  return {
    tipo_registro,
    es_obra,
    agendar_calendario,
    plazo_compra,
    ambito_ejecucion,
    duracion_estimada,
    observacionesLimpias,
  };
}

/**
 * Empaqueta observaciones limpias + metadatos de Cuaderno de Campo para guardar en `tareas_campo.observaciones`.
 */
export function encodeTareaObservaciones(
  observacionesLimpias = '',
  {
    tipo_registro = 'Infraestructura & Mantenimiento',
    es_obra = false,
    agendar_calendario = true,
    plazo_compra = '',
    ambito_ejecucion = 'Empleados',
    duracion_estimada = '',
  } = {}
) {
  const tags = [
    `[TIPO:${tipo_registro}]`,
    `[CAL:${agendar_calendario ? 'SI' : 'NO'}]`,
    `[AMBITO:${ambito_ejecucion || 'Empleados'}]`,
  ];
  if (es_obra) {
    tags.push('[OBRA:SI]');
  }
  if (duracion_estimada && String(duracion_estimada).trim()) {
    tags.push(`[DUR:${String(duracion_estimada).trim()}]`);
  }
  if (plazo_compra && String(plazo_compra).trim()) {
    tags.push(`[PLAZO:${String(plazo_compra).trim()}]`);
  }
  const clean = String(observacionesLimpias || '')
    .replace(/\[TIPO:[^\]]+\]/gi, '')
    .replace(/\[CAL:(?:SI|NO)\]/gi, '')
    .replace(/\[PLAZO:[^\]]+\]/gi, '')
    .replace(/\[AMBITO:[^\]]+\]/gi, '')
    .replace(/\[DUR:[^\]]+\]/gi, '')
    .replace(/\[OBRA:(?:SI|NO)\]/gi, '')
    .trim();
  return [clean, tags.join(' ')].filter(Boolean).join(' ').trim();
}

/**
 * Calcula el envejecimiento progresivo de una tarea de Gestión & Decisiones con fecha límite:
 * - > 15 días: 'en_tiempo'
 * - 6 a 15 días: 'proxima'
 * - <= 5 días o vencida: 'critica'
 */
export function getDecisionAgingStatus(fechaLimite, hoyIso = null) {
  if (!fechaLimite) return null;
  const isoLim = String(fechaLimite).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoLim)) return null;
  const hoy = hoyIso ? String(hoyIso).slice(0, 10) : getLocalTodayIso();

  const dLim = new Date(`${isoLim}T12:00:00`);
  const dHoy = new Date(`${hoy}T12:00:00`);
  if (Number.isNaN(dLim.getTime()) || Number.isNaN(dHoy.getTime())) return null;

  const diffDays = Math.round((dLim.getTime() - dHoy.getTime()) / 86400000);
  if (diffDays > 15) {
    return { level: 'en_tiempo', label: `En tiempo (${diffDays}d)`, diffDays };
  }
  if (diffDays >= 6) {
    return { level: 'proxima', label: `Próxima (${diffDays}d)`, diffDays };
  }
  if (diffDays < 0) {
    return { level: 'critica', label: `Vencida (${Math.abs(diffDays)}d)`, diffDays };
  }
  return {
    level: 'critica',
    label: diffDays === 0 ? 'Ventana Crítica (Hoy)' : `Ventana Crítica (${diffDays}d)`,
    diffDays,
  };
}

/**
 * Extrae Ventana de Siembra (Desde -> Hasta) y Contratista/Equipo desde `labores_siembras.observaciones`.
 */
export function parseSiembraVentana(siembra) {
  const obsRaw = String(siembra?.observaciones || '');
  const ventMatch = obsRaw.match(/\[VENTANA:(\d{4}-\d{2}-\d{2})\.\.(\d{4}-\d{2}-\d{2})\]/i);
  const eqMatch = obsRaw.match(/\[EQUIPO:([^\]]+)\]/i);

  const ventana_desde = siembra?.ventana_desde || (ventMatch ? ventMatch[1] : '');
  const ventana_hasta = siembra?.ventana_hasta || (ventMatch ? ventMatch[2] : '');
  const contratista_equipo = siembra?.contratista_equipo || (eqMatch ? eqMatch[1].trim() : '');

  const observacionesLimpias = obsRaw
    .replace(/\[VENTANA:[^\]]+\]/gi, '')
    .replace(/\[EQUIPO:[^\]]+\]/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();

  return {
    ventana_desde,
    ventana_hasta,
    contratista_equipo,
    observacionesLimpias,
  };
}

/**
 * Empaqueta observaciones de siembra + Ventana de Siembra (Desde -> Hasta) y Contratista/Equipo.
 */
export function encodeSiembraVentanaObs(
  observacionesLimpias = '',
  { ventana_desde = '', ventana_hasta = '', contratista_equipo = '' } = {}
) {
  const tags = [];
  if (ventana_desde && ventana_hasta) {
    tags.push(`[VENTANA:${String(ventana_desde).slice(0, 10)}..${String(ventana_hasta).slice(0, 10)}]`);
  }
  if (contratista_equipo && String(contratista_equipo).trim()) {
    tags.push(`[EQUIPO:${String(contratista_equipo).trim()}]`);
  }
  const clean = String(observacionesLimpias || '')
    .replace(/\[VENTANA:[^\]]+\]/gi, '')
    .replace(/\[EQUIPO:[^\]]+\]/gi, '')
    .trim();
  return [clean, tags.join(' ')].filter(Boolean).join(' ').trim();
}

export default {
  formatFechaAR,
  formatFechaHoraCorteAR,
  getLocalTodayIso,
  getCampanaProductiva,
  getCampanaDateRange,
  itemBelongsToCampana,
  getNextCampana,
  getCampanaActivaVigente,
  isFechaEnEjercicioCerrado,
  confirmarEscrituraEjercicioCerrado,
  TIPOS_REGISTRO_CUADERNO,
  AMBITOS_TAREA,
  DURACIONES_TAREA,
  parseTareaMeta,
  cleanTaskDescription,
  encodeTareaObservaciones,
  getDecisionAgingStatus,
  parseSiembraVentana,
  encodeSiembraVentanaObs,
  buildGoogleCalendarUrl,
  calcularRangoSemanal,
  formatRangoProveedorAR,
};
