import React, { useState, useMemo, useEffect } from 'react';
import { jsPDF } from 'jspdf';
import {
  Syringe,
  Calendar,
  CheckCircle2,
  Clock,
  Plus,
  Trash2,
  Edit3,
  ShieldCheck,
  ShieldAlert,
  RefreshCw,
  Filter,
  X,
  FileDown,
  ChevronLeft,
  ChevronRight,
  Sprout,
  CheckSquare,
  Truck,
  Search,
  Sparkles,
  RotateCcw,
  CalendarDays,
  Columns,
  LayoutGrid,
  Check,
  MapPin,
  Users,
  AlertCircle,
  HelpCircle,
  Layers,
  ClipboardList,
  Tags,
  ArrowRight,
  Printer,
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import {
  formatFechaAR,
  buildGoogleCalendarUrl,
  calcularRangoSemanal,
  formatRangoProveedorAR,
  TIPOS_REGISTRO_CUADERNO,
  CALENDAR_CATEGORY_STYLES,
  parseTareaMeta,
  encodeTareaObservaciones,
  parseSiembraVentana,
  cleanTaskDescription,
} from '../utils/dateHelper';

function normalizeDateIso(val) {
  if (!val) return null;
  const s = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const arMatch = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (arMatch) {
    const [, dd, mm, yyyy] = arMatch;
    return `${yyyy}-${mm.padStart(2, '0')}-${dd.padStart(2, '0')}`;
  }
  return null;
}
import {
  getSanJoseLogoDataUrl,
  drawSanJosePdfHeader,
  drawSanJoseSignatureFooter,
} from '../utils/pdfHelper';
import { CRONOGRAMA_SAN_JOSE_2026 } from '../data/cronogramaSanJose.js';
import { confirmAction } from './ConfirmDialog';
import TareaQuickViewModal from './TareaQuickViewModal.jsx';
import SmartComboSelect from './SmartComboSelect.jsx';
import { getMiDiaIds, toggleMiDiaId } from './MiDiaCard.jsx';

const MESES = [
  'Enero',
  'Febrero',
  'Marzo',
  'Abril',
  'Mayo',
  'Junio',
  'Julio',
  'Agosto',
  'Septiembre',
  'Octubre',
  'Noviembre',
  'Diciembre',
];

const DIAS_SEMANA_COMPLETOS = [
  'Lunes',
  'Martes',
  'Miércoles',
  'Jueves',
  'Viernes',
  'Sábado',
  'Domingo',
];

const DIAS_SEMANA_CORTOS = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];

const TIPOS_EVENTO = [
  'Vacunación',
  'Antiparasitario / Mineral',
  'Manejo Reproductivo',
  'Manejo General',
  'Tarea Operativa',
  'Mantenimiento',
];

export default function CalendarioSanitarioView({
  eventosSanitarios = [],
  rodeos = [],
  siembras = [],
  tareas = [],
  proveedoresEsperados = [],
  potreros = [],
  fechaOperacion = '',
  onNavigate,
  navContext = null,
  onClearNavContext,
  onRefresh,
  notify,
}) {
  // 1. SELECTOR DE MODO: 'calendario' | 'tarjetas' | 'mixta'
  const [viewMode, setViewMode] = useState('calendario');

  // Carga complementaria o fallback de Proveedores Esperados
  const [localProveedores, setLocalProveedores] = useState([]);
  useEffect(() => {
    if (proveedoresEsperados && proveedoresEsperados.length > 0) return;
    async function fetchProveedores() {
      try {
        const { data, error } = await supabase
          .from('proveedores_esperados')
          .select('*')
          .order('semana_estimada', { ascending: true });
        if (!error && data) setLocalProveedores(data);
      } catch (e) {
        console.warn('Error cargando proveedores en Calendario:', e);
      }
    }
    fetchProveedores();
  }, [proveedoresEsperados]);

  const effectiveProveedores = proveedoresEsperados?.length > 0 ? proveedoresEsperados : localProveedores;

  // Navegación de mes y año
  // Se inicializa en Noviembre 2026 (mes 10) si la fecha de operación o sistema es 2026-11
  const initDate = useMemo(() => {
    if (fechaOperacion) {
      const parts = fechaOperacion.split('-');
      if (parts.length >= 2) {
        return {
          year: parseInt(parts[0], 10),
          month: parseInt(parts[1], 10) - 1,
        };
      }
    }
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() };
  }, [fechaOperacion]);

  const [currentYear, setCurrentYear] = useState(initDate.year);
  const [currentMonth, setCurrentMonth] = useState(initDate.month);
  const [selectedDateStr, setSelectedDateStr] = useState(
    fechaOperacion || new Date().toISOString().slice(0, 10)
  );
  const [mobileCalendarSubView, setMobileCalendarSubView] = useState('agenda'); // 'agenda' | 'grilla' en móviles

  // Filtros
  const [filterTipo, setFilterTipo] = useState('TODOS');
  const [filterEstado, setFilterEstado] = useState('TODOS'); // 'TODOS' | 'PENDIENTES' | 'REALIZADOS'
  const [searchQuery, setSearchQuery] = useState('');

  // Capas activas en la agenda del calendario
  const [layers, setLayers] = useState({
    sanidad: true, // Ámbar / Naranja (Vacunaciones y antiparasitarios)
    manejo: true, // Esmeralda (Reproductivo y manejo: Entore, Tacto, etc.)
    siembras: true, // Azul / Cian (Siembras y labores)
    tareas: true, // Violeta (Mantenimiento y campo agendado)
    proveedores: true, // Naranja / Ámbar (Proveedores y logística de campo)
    compras_gestion: true,
  });

  // Filtros por categoría del Cuaderno de Campo y switch "Solo agendadas" vs "Todas con fecha"
  const [cuadernoFilter, setCuadernoFilter] = useState({
    'Hacienda & Sanidad': true,
    'Infraestructura & Mantenimiento': true,
    Compras: false,
    'Gestión & Decisiones': true,
    'Notas / General': false,
  });
  const [soloAgendadas, setSoloAgendadas] = useState(false);
  const [rightPanelTab, setRightPanelTab] = useState('proximos'); // 'dia' | 'proximos' | 'vencidas'
  const [planBaseEstado, setPlanBaseEstado] = useState('TODOS'); // 'TODOS' | 'PENDIENTES' | 'REALIZADOS'
  const [planBaseCategoria, setPlanBaseCategoria] = useState('TODAS');
  const [planBaseCollapsedMonths, setPlanBaseCollapsedMonths] = useState({});

  // Modales y estados de trabajo
  const [saving, setSaving] = useState(false);
  const [modalNewOpen, setModalNewOpen] = useState(false);
  const [agendaMode, setAgendaMode] = useState('tarea'); // 'tarea' | 'compra' | 'proveedor' | 'gestion' | 'sanidad'
  const [agendaExtra, setAgendaExtra] = useState({
    hora: '',
    responsable: 'Admin',
    prioridad: 'Normal',
    proveedor_contratista: '',
    showProveedor: false,
    potrero_sector: '',
    lugar: 'Casco / Galpón',
  });
  const [agendaBatchItems, setAgendaBatchItems] = useState([]);

  const [modalEventDetail, setModalEventDetail] = useState(null);

  useEffect(() => {
    if (!modalNewOpen && !modalEventDetail) return;
    const onKey = (e) => {
      if (e.key === 'Escape') {
        if (modalNewOpen) {
          setModalNewOpen(false);
          setAgendaBatchItems([]);
        } else if (modalEventDetail) {
          setModalEventDetail(null);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [modalNewOpen, modalEventDetail]);

  function getDateShortcutIso(kind) {
    const d = new Date();
    if (kind === 'manana') d.setDate(d.getDate() + 1);
    else if (kind === 'lunes') {
      const day = d.getDay();
      const add = day === 0 ? 1 : 8 - day;
      d.setDate(d.getDate() + add);
    }
    return d.toISOString().slice(0, 10);
  }

  function buildGoogleCalendarUrl(ev, fallbackDate = '') {
    const rawDate = String(ev?.date || ev?.fecha_programada || fallbackDate || new Date().toISOString().slice(0, 10)).slice(0, 10);
    const ymd = rawDate.replace(/-/g, '');
    const nextDate = new Date(`${rawDate}T00:00:00Z`);
    nextDate.setUTCDate(nextDate.getUTCDate() + 1);
    const nextYmd = Number.isNaN(nextDate.getTime()) ? ymd : nextDate.toISOString().slice(0, 10).replace(/-/g, '');
    const title = encodeURIComponent(ev?.title || ev?.nombre_protocolo || 'Evento Estancia San José');
    const details = encodeURIComponent(
      [
        ev?.rodeo ? `Rodeo/Responsable: ${ev.rodeo}` : '',
        ev?.dosis ? `Detalle: ${ev.dosis}` : '',
        ev?.observaciones || '',
      ]
        .filter(Boolean)
        .join('\n') || 'Agenda operativa — Estancia San José'
    );
    const location = encodeURIComponent('Estancia San José, Las Flores, Buenos Aires');
    return `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${title}&dates=${ymd}/${nextYmd}&location=${location}&details=${details}`;
  }

  function handleExportDayIcs(dateStr, eventsList = []) {
    if (!dateStr || eventsList.length === 0) {
      notify?.('No hay eventos en este día para exportar al celular.', 'info');
      return;
    }
    const ymd = String(dateStr).slice(0, 10).replace(/-/g, '');
    const nextD = new Date(`${String(dateStr).slice(0, 10)}T00:00:00Z`);
    nextD.setUTCDate(nextD.getUTCDate() + 1);
    const nextYmd = Number.isNaN(nextD.getTime()) ? ymd : nextD.toISOString().slice(0, 10).replace(/-/g, '');
    const stamp = new Date().toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z';
    const esc = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');

    const vevents = eventsList
      .map((ev, idx) => {
        const desc = [ev.rodeo, ev.dosis, ev.observaciones].filter(Boolean).join(' · ');
        return [
          'BEGIN:VEVENT',
          `UID:sanjose-${ymd}-${idx}@estanciasanjose.ar`,
          `DTSTAMP:${stamp}`,
          `DTSTART;VALUE=DATE:${ymd}`,
          `DTEND;VALUE=DATE:${nextYmd}`,
          `SUMMARY:${esc(ev.title || 'Evento San José')}`,
          `LOCATION:Estancia San José\\, Las Flores\\, Buenos Aires`,
          `DESCRIPTION:${esc(desc || 'Agenda Estancia San José')}`,
          'END:VEVENT',
        ].join('\r\n');
      })
      .join('\r\n');

    const ics = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Estancia San Jose//Agenda Operativa//ES',
      'CALSCALE:GREGORIAN',
      vevents,
      'END:VCALENDAR',
    ].join('\r\n');

    const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Estancia_San_Jose_Agenda_${dateStr}.ics`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    notify?.(`Agenda del ${formatFechaAR(dateStr)} exportada (.ics) para el celular.`, 'success');
  }
  const [modalWeekProveedores, setModalWeekProveedores] = useState(null); // { weekLabel, items: [...] }
  const [editingEvento, setEditingEvento] = useState(null);
  const [editingTareaCal, setEditingTareaCal] = useState(null);

  // Formulario nuevo evento
  const [newEvento, setNewEvento] = useState({
    tipo: 'Vacunación',
    nombre_protocolo: '',
    producto_sugerido: '',
    categoria_destino: 'Vacas y Vaquillonas preñadas',
    rodeo_aplicado: 'Todos los rodeos de cría',
    mes_epoca: 'Noviembre 2026',
    fecha_programada: fechaOperacion || new Date().toISOString().slice(0, 10),
    dosis_via: '5 ml SC',
    observaciones: '',
  });

  // Si no hay eventos sanitarios en la base de datos, sugerir precarga
  const needsSeed = eventosSanitarios.length === 0;

  // Sanitarios efectivos: si no hay en la base de datos aún, usar el cronograma oficial de San José 2026
  const effectiveSanitarios = useMemo(() => {
    return (eventosSanitarios && eventosSanitarios.length > 0)
      ? eventosSanitarios
      : CRONOGRAMA_SAN_JOSE_2026;
  }, [eventosSanitarios]);

  // Fecha de hoy de referencia
  const hoyStr = fechaOperacion || new Date().toISOString().slice(0, 10);

  // =========================================================================
  // NORMALIZACIÓN Y FUSIÓN DE LA AGENDA MULTICOLOR
  // =========================================================================
  const allAgendaEvents = useMemo(() => {
    const list = [];

    // 1 & 2. Eventos Sanitarios y de Manejo (o Tareas / Mantenimiento agendadas)
    effectiveSanitarios.forEach((ev, idx) => {
      const tipo = ev.tipo || 'Vacunación';
      const tipoLower = (ev.tipo || '').toLowerCase();
      const catDestinoLower = (ev.categoria_destino || '').toLowerCase();
      const nombreLower = (ev.nombre_protocolo || '').toLowerCase();

      const isTarea =
        tipoLower.includes('tarea') ||
        tipoLower.includes('operativa') ||
        tipoLower.includes('mantenimiento') ||
        catDestinoLower.includes('tarea') ||
        catDestinoLower.includes('operativa') ||
        catDestinoLower.includes('mantenimiento');

      const isManejo =
        !isTarea &&
        (tipo === 'Manejo Reproductivo' ||
          tipo === 'Manejo General' ||
          tipoLower.includes('manejo') ||
          tipoLower.includes('reproductivo'));

      let categoryGroup = 'sanidad';
      let colorCategory = 'amber';
      let badge = 'Sanidad';

      if (isTarea) {
        categoryGroup = 'tareas';
        colorCategory = 'purple';
        badge = 'Tareas Operativas';
      } else if (isManejo) {
        categoryGroup = 'manejo';
        colorCategory = 'emerald';
        badge = 'Manejo Reproductivo';
      }

      if (!layers[categoryGroup]) return;

      const dStr = ev.fecha_programada || (ev.fecha_realizada ? ev.fecha_realizada : null);
      if (!dStr) return;

      list.push({
        id: ev.id ? `san_${ev.id}` : `san_cron_${ev.orden || idx}`,
        originalId: ev.id || null,
        originTable: 'eventos_sanitarios',
        orden: ev.orden || idx + 1,
        source: isTarea ? 'tarea' : 'sanidad',
        categoryGroup,
        colorCategory,
        badge,
        tipo: ev.tipo,
        title: ev.nombre_protocolo,
        date: dStr,
        realizado: Boolean(ev.realizado),
        producto: ev.producto_sugerido || '',
        categoria: ev.categoria_destino || '',
        rodeo: ev.rodeo_aplicado || 'Todos los rodeos',
        dosis: ev.dosis_via || '',
        mes_epoca: ev.mes_epoca || '',
        observaciones: ev.observaciones || '',
        raw: ev,
      });
    });

    // 3. Siembras y Labores Agrícolas + Ventanas de Siembra (Azul / Cian)
    if (layers.siembras) {
      siembras.forEach((s) => {
        const vent = parseSiembraVentana(s);
        const tieneVentana = Boolean(vent.ventana_desde && vent.ventana_hasta);
        const fechaBase = vent.ventana_desde || s.fecha;
        if (!fechaBase) return;
        const potreroHa = potreros.find((p) => p.numero === s.potrero_numero)?.hectareas || 0;
        const ha = Number(s.ha_sembradas || s.hectareas) || potreroHa || 0;
        const estLower = String(s.estado || '').toLowerCase();
        const isPastoreoOrDone =
          estLower.includes('pastor') ||
          estLower.includes('cosech') ||
          estLower.includes('emerg') ||
          estLower.includes('sembrad');

        list.push({
          id: `siembra_${s.id}`,
          originalId: s.id,
          originTable: 'labores_siembras',
          source: 'siembra',
          categoryGroup: 'siembras',
          colorCategory: 'cyan',
          badge: tieneVentana ? 'Ventana de Siembra' : 'Siembras & Labores',
          tipo: tieneVentana ? 'Ventana de Siembra' : 'Labor / Siembra Agrícola',
          title: `P#${s.potrero_numero} · ${s.cultivo_variedad} (${ha.toFixed(1)} ha)${
            vent.contratista_equipo ? ` · ${vent.contratista_equipo}` : ''
          }`,
          date: fechaBase,
          fechaInicio: tieneVentana ? vent.ventana_desde : fechaBase,
          fechaFin: tieneVentana ? vent.ventana_hasta : fechaBase,
          esSemanaORango: tieneVentana,
          labelRango: tieneVentana
            ? `Ventana: ${formatFechaAR(vent.ventana_desde)} → ${formatFechaAR(vent.ventana_hasta)}`
            : formatFechaAR(fechaBase),
          realizado: isPastoreoOrDone,
          producto: vent.contratista_equipo || s.variedad_hibrido || s.cultivo_variedad,
          categoria: `Superficie: ${ha.toFixed(1)} ha`,
          rodeo: `Potrero #${s.potrero_numero}`,
          dosis: s.campana || '2026/2027',
          mes_epoca: s.estado || 'Siembra',
          observaciones: vent.observacionesLimpias || s.insumos_detalle || '',
          raw: s,
        });
      });
    }

    // 4. Tareas del Cuaderno de Campo (fuente única de verdad, visibilidad inteligente)
    (tareas || []).forEach((t) => {
      const dStr = normalizeDateIso(t.fecha_limite || t.fecha);
      if (!dStr) return;

      const meta = parseTareaMeta(t);
      const tipoReg = meta.tipo_registro || 'Infraestructura & Mantenimiento';
      const isAgendada = Boolean(meta.agendar_calendario);

      if (soloAgendadas) {
        if (!isAgendada) return;
      } else {
        // Mostrar si su chip de categoría está activo O si fue fijada manualmente en calendario
        if (!cuadernoFilter[tipoReg] && !isAgendada) return;
      }

      const styleByTipo = {
        'Hacienda & Sanidad': { color: 'rose', badge: 'Hacienda & Sanidad', group: 'sanidad' },
        'Infraestructura & Mantenimiento': { color: 'amber', badge: 'Infraestructura', group: 'tareas' },
        Compras: { color: 'blue', badge: 'Compras', group: 'compras_gestion' },
        'Gestión & Decisiones': { color: 'purple', badge: 'Gestión', group: 'compras_gestion' },
        'Notas / General': { color: 'slate', badge: 'Notas', group: 'compras_gestion' },
      };
      const st = styleByTipo[tipoReg] || styleByTipo['Infraestructura & Mantenimiento'];

      list.push({
        id: `tarea_${t.id}`,
        originalId: t.id,
        originTable: 'tareas_campo',
        source: 'tarea',
        categoryGroup: st.group,
        calCatKey: tipoReg,
        tipo_registro: tipoReg,
        agendar_calendario: isAgendada,
        colorCategory: st.color,
        badge: st.badge,
        tipo: t.categoria ? `${tipoReg} (${t.categoria})` : tipoReg,
        title: t.titulo || t.descripcion || 'Tarea operativa',
        date: dStr,
        realizado: Boolean(t.completada || t.estado === 'completada' || t.estado === 'Completada'),
        producto: t.responsable || t.asignado_a || '',
        categoria: t.prioridad ? `Prioridad: ${t.prioridad}` : (t.categoria || 'Operativo'),
        rodeo: t.potrero_numero ? `Potrero #${t.potrero_numero}` : 'San José',
        dosis: t.estado || 'Pendiente',
        mes_epoca: 'Cuaderno de Campo',
        observaciones: meta.observacionesLimpias || t.notas || t.descripcion || '',
        raw: t,
      });
    });

    // 5. Proveedores y Servicios Esperados (Naranja / Ámbar cálido)
    if (layers.proveedores) {
      (effectiveProveedores || []).forEach((p) => {
        const dStr = p.semana_estimada || p.fecha || (p.created_at ? p.created_at.slice(0, 10) : null);
        if (!dStr) return;

        let fechaInicio = dStr;
        let fechaFin = p.semana_fin || null;
        let esSemanaORango = false;
        let labelRango = '';

        const isRecibido = p.estado === 'Recibido';

        if (isRecibido || p.modalidad_fecha === 'dia') {
          fechaInicio = dStr;
          fechaFin = dStr;
          esSemanaORango = false;
          labelRango = isRecibido ? `Recibido el ${formatFechaAR(dStr)}` : formatFechaAR(dStr);
        } else if (p.semana_fin) {
          fechaInicio = dStr;
          fechaFin = p.semana_fin;
          esSemanaORango = p.semana_fin !== dStr;
          labelRango = formatRangoProveedorAR(fechaInicio, fechaFin);
        } else {
          // Si no tiene semana_fin ni modalidad_fecha explícita pero tiene semana_estimada
          const r = calcularRangoSemanal(dStr, 0, 1);
          fechaInicio = r.fechaInicio;
          fechaFin = r.fechaFin;
          esSemanaORango = true;
          labelRango = r.label;
        }

        list.push({
          id: `prov_${p.id}`,
          originalId: p.id,
          originTable: 'proveedores_esperados',
          source: 'proveedor',
          categoryGroup: 'proveedores',
          colorCategory: 'orange',
          badge: 'Proveedores & Logística',
          tipo: 'Proveedor & Logística',
          title: `🚚 ${p.proveedor_o_rubro || 'Entrega / Servicio'}`,
          date: fechaInicio,
          fechaInicio,
          fechaFin,
          esSemanaORango,
          labelRango,
          realizado: isRecibido,
          producto: p.proveedor_o_rubro || '',
          categoria: p.estado || 'Esperando',
          rodeo: p.indicaciones || 'Establecimiento San José',
          dosis: p.estado || 'Esperando',
          mes_epoca: 'Logística & Proveedores',
          observaciones: [
            p.indicaciones ? `Indicaciones: ${p.indicaciones}` : '',
            p.notas ? `Notas: ${p.notas}` : '',
          ]
            .filter(Boolean)
            .join(' · '),
          raw: p,
        });
      });
    }

    return list;
  }, [effectiveSanitarios, siembras, tareas, effectiveProveedores, potreros, layers, cuadernoFilter, soloAgendadas]);

  async function handleToggleFijarEnCalendario(tareaObj, nextVal) {
    if (!tareaObj?.id) return;
    try {
      const meta = parseTareaMeta(tareaObj);
      const vetMatch = String(tareaObj.observaciones || '').match(/\[VET_ID:[^\]]+\]/i);
      const ubicMatch = String(tareaObj.observaciones || '').match(/\[UBIC:[^\]]+\]/i);
      const baseObs = [vetMatch?.[0], meta.observacionesLimpias, ubicMatch?.[0]]
        .filter(Boolean)
        .join(' ')
        .trim();
      const obsNueva = encodeTareaObservaciones(baseObs, {
        tipo_registro: meta.tipo_registro,
        es_obra: meta.es_obra,
        agendar_calendario: Boolean(nextVal),
        plazo_compra: meta.plazo_compra,
        ambito_ejecucion: meta.ambito_ejecucion,
        duracion_estimada: meta.duracion_estimada,
      });
      const { error } = await supabase
        .from('tareas_campo')
        .update({ observaciones: obsNueva })
        .eq('id', tareaObj.id);
      if (error) throw error;
      notify?.(
        nextVal
          ? `"${tareaObj.titulo}" fijada en el Calendario.`
          : `"${tareaObj.titulo}" quitada del Calendario.`,
        'success'
      );
      await onRefresh?.({ silent: true });
    } catch (err) {
      notify?.(`Error actualizando calendario: ${err.message}`, 'error');
    }
  }

  // Mapa de eventos indexados por fecha 'YYYY-MM-DD'
  // Nota: Los proveedores de semana o rango se excluyen de las celdas diarias puntuales
  // para evitar duplicar 7 pastillas idénticas por semana; se renderizan en la barra continua semanal.
  const eventsByDate = useMemo(() => {
    const map = {};
    allAgendaEvents.forEach((item) => {
      if (item.source === 'proveedor' && item.esSemanaORango) {
        return;
      }
      if (!map[item.date]) {
        map[item.date] = [];
      }
      map[item.date].push(item);
    });
    return map;
  }, [allAgendaEvents]);

  // Deep-linking cruzado recibido desde otros módulos (Inicio / Mapa / Tareas / Rodeos)
  useEffect(() => {
    if (!navContext) return;
    if (navContext.date) {
      setSelectedDateStr(navContext.date);
      const parts = navContext.date.split('-');
      if (parts.length >= 2) {
        setCurrentYear(parseInt(parts[0], 10));
        setCurrentMonth(parseInt(parts[1], 10) - 1);
      }
    }
    if (navContext.search) {
      setSearchQuery(navContext.search);
    }
    if (navContext.eventoId) {
      const found = allAgendaEvents.find(
        (e) => String(e.originalId || e.id) === String(navContext.eventoId)
      );
      if (found) {
        setModalEventDetail(found);
      }
    }
    onClearNavContext?.();
  }, [navContext, allAgendaEvents, onClearNavContext]);

  // Eventos filtrados para la vista de listado o panel lateral
  const eventosFiltradosList = useMemo(() => {
    return allAgendaEvents.filter((e) => {
      if (filterTipo !== 'TODOS') {
        if (e.source !== 'sanidad') return false;
        if (e.tipo !== filterTipo) return false;
      }
      if (filterEstado === 'PENDIENTES' && e.realizado) return false;
      if (filterEstado === 'REALIZADOS' && !e.realizado) return false;

      const q = searchQuery.trim().toLowerCase();
      if (q) {
        const matchTitle = (e.title || '').toLowerCase().includes(q);
        const matchProd = (e.producto || '').toLowerCase().includes(q);
        const matchRodeo = (e.rodeo || '').toLowerCase().includes(q);
        const matchCat = (e.categoria || '').toLowerCase().includes(q);
        if (!matchTitle && !matchProd && !matchRodeo && !matchCat) return false;
      }

      return true;
    });
  }, [allAgendaEvents, filterTipo, filterEstado, searchQuery]);

  // Eventos del día seleccionado (o del mes actual si no hay día seleccionado)
  const eventosDiaSeleccionado = useMemo(() => {
    if (!selectedDateStr) return [];
    return eventosFiltradosList.filter((e) => e.date === selectedDateStr);
  }, [eventosFiltradosList, selectedDateStr]);

  // Eventos del mes visualizado actualmente
  const eventosMesActual = useMemo(() => {
    const padMonth = String(currentMonth + 1).padStart(2, '0');
    const prefix = `${currentYear}-${padMonth}`;
    return eventosFiltradosList.filter((e) => e.date.startsWith(prefix));
  }, [eventosFiltradosList, currentYear, currentMonth]);

  // KPIs de la sección y alineación de tareas en mes visible vs. total
  const stats = useMemo(() => {
    // Sanitarios & Manejo puros (excluyendo los que actúan como tarea operativa)
    const sanitariosPuros = effectiveSanitarios.filter((ev) => {
      const tipoLower = (ev.tipo || '').toLowerCase();
      const catDestinoLower = (ev.categoria_destino || '').toLowerCase();
      return !(
        tipoLower.includes('tarea') ||
        tipoLower.includes('operativa') ||
        tipoLower.includes('mantenimiento') ||
        catDestinoLower.includes('tarea') ||
        catDestinoLower.includes('operativa') ||
        catDestinoLower.includes('mantenimiento')
      );
    });

    const sanTotal = sanitariosPuros.length;
    const sanRealizados = sanitariosPuros.filter((e) => e.realizado).length;
    const sanPendientes = sanTotal - sanRealizados;
    const siembrasCount = siembras.length;

    // Tareas provenientes de eventos_sanitarios
    const tareasFromSanitarios = effectiveSanitarios
      .filter((ev) => {
        const tipoLower = (ev.tipo || '').toLowerCase();
        const catDestinoLower = (ev.categoria_destino || '').toLowerCase();
        return (
          tipoLower.includes('tarea') ||
          tipoLower.includes('operativa') ||
          tipoLower.includes('mantenimiento') ||
          catDestinoLower.includes('tarea') ||
          catDestinoLower.includes('operativa') ||
          catDestinoLower.includes('mantenimiento')
        );
      })
      .map((e, idx) => ({
        id: e.id ? `san_${e.id}` : `san_${idx}`,
        titulo: e.nombre_protocolo || 'Tarea Operativa',
        date: e.fecha_programada || e.fecha_realizada || null,
        completada: Boolean(e.realizado),
      }));

    // Tareas provenientes de Cuaderno de Campo (tareas_campo)
    const tareasFromCampo = (tareas || []).map((t) => ({
      id: `tarea_${t.id}`,
      titulo: t.titulo || t.descripcion || 'Tarea de Campo',
      date: t.fecha_limite || t.fecha || (t.created_at ? t.created_at.slice(0, 10) : null),
      completada: Boolean(t.completada),
    }));

    const todasTareas = [...tareasFromCampo, ...tareasFromSanitarios];
    const tareasTotal = todasTareas.length;
    const tareasPendientesTotal = todasTareas.filter((t) => !t.completada).length;

    // Tareas en el mes visible actualmente
    const padMonth = String(currentMonth + 1).padStart(2, '0');
    const prefix = `${currentYear}-${padMonth}`;
    const tareasMes = todasTareas.filter((t) => t.date && t.date.startsWith(prefix));
    const tareasMesCount = tareasMes.length;
    const tareasPendientesMes = tareasMes.filter((t) => !t.completada).length;

    // Buscar si hay tareas en otro mes para navegación rápida en la tarjeta KPI
    const tareasFueraMes = todasTareas.filter((t) => t.date && !t.date.startsWith(prefix));
    let otraTareaTarget = null;
    if (tareasFueraMes.length > 0) {
      const sorted = [...tareasFueraMes].sort((a, b) => (a.date > b.date ? 1 : -1));
      // Priorizar la próxima en el futuro respecto al mes visible, o la primera disponible
      const proxima = sorted.find((t) => t.date > prefix) || sorted[0];
      if (proxima && proxima.date) {
        const parts = proxima.date.split('-');
        if (parts.length >= 2) {
          const y = parseInt(parts[0], 10);
          const m = parseInt(parts[1], 10) - 1; // 0-indexed
          otraTareaTarget = {
            year: y,
            month: m,
            mesNombre: MESES[m] || 'otro mes',
            date: proxima.date,
            titulo: proxima.titulo,
            isNext: y > currentYear || (y === currentYear && m > currentMonth),
          };
        }
      }
    }

    return {
      sanTotal,
      sanRealizados,
      sanPendientes,
      siembrasCount,
      tareasCount: tareasMesCount, // Alinear contador con los eventos reales que renderiza la grilla
      tareasTotal,
      tareasMesCount,
      tareasPendientesMes,
      tareasPendientesTotal,
      otraTareaTarget,
    };
  }, [effectiveSanitarios, siembras, tareas, currentYear, currentMonth]);

  // =========================================================================
  // NAVEGACIÓN DEL CALENDARIO MENSUAL (LUNES A DOMINGO)
  // =========================================================================
  function handlePrevMonth() {
    if (currentMonth === 0) {
      setCurrentMonth(11);
      setCurrentYear((y) => y - 1);
    } else {
      setCurrentMonth((m) => m - 1);
    }
  }

  function handleNextMonth() {
    if (currentMonth === 11) {
      setCurrentMonth(0);
      setCurrentYear((y) => y + 1);
    } else {
      setCurrentMonth((m) => m + 1);
    }
  }

  function handleGoToday() {
    if (fechaOperacion) {
      const parts = fechaOperacion.split('-');
      if (parts.length >= 2) {
        setCurrentYear(parseInt(parts[0], 10));
        setCurrentMonth(parseInt(parts[1], 10) - 1);
        setSelectedDateStr(fechaOperacion);
        return;
      }
    }
    const now = new Date();
    setCurrentYear(now.getFullYear());
    setCurrentMonth(now.getMonth());
    setSelectedDateStr(now.toISOString().slice(0, 10));
  }

  // Generación de celdas de la cuadrícula mensual
  const calendarCells = useMemo(() => {
    const cells = [];
    const firstDayOfMonth = new Date(currentYear, currentMonth, 1);
    // En JS getDay(): 0=Domingo, 1=Lunes... Para que Lunes sea 0:
    const startDayIndex = (firstDayOfMonth.getDay() + 6) % 7;
    const daysInCurrentMonth = new Date(currentYear, currentMonth + 1, 0).getDate();
    const daysInPrevMonth = new Date(currentYear, currentMonth, 0).getDate();

    // 1. Días del mes anterior para rellenar la primera semana
    for (let i = startDayIndex - 1; i >= 0; i--) {
      const d = daysInPrevMonth - i;
      const prevM = currentMonth === 0 ? 11 : currentMonth - 1;
      const prevY = currentMonth === 0 ? currentYear - 1 : currentYear;
      const dateStr = `${prevY}-${String(prevM + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      cells.push({
        dayNumber: d,
        dateStr,
        isCurrentMonth: false,
        events: eventsByDate[dateStr] || [],
      });
    }

    // 2. Días del mes actual
    for (let d = 1; d <= daysInCurrentMonth; d++) {
      const dateStr = `${currentYear}-${String(currentMonth + 1).padStart(2, '0')}-${String(
        d
      ).padStart(2, '0')}`;
      cells.push({
        dayNumber: d,
        dateStr,
        isCurrentMonth: true,
        events: eventsByDate[dateStr] || [],
      });
    }

    // 3. Días del mes siguiente para completar la cuadrícula (hasta 35 o 42 celdas)
    const totalCells = cells.length > 35 ? 42 : 35;
    const remaining = totalCells - cells.length;
    for (let d = 1; d <= remaining; d++) {
      const nextM = currentMonth === 11 ? 0 : currentMonth + 1;
      const nextY = currentMonth === 11 ? currentYear + 1 : currentYear;
      const dateStr = `${nextY}-${String(nextM + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      cells.push({
        dayNumber: d,
        dateStr,
        isCurrentMonth: false,
        events: eventsByDate[dateStr] || [],
      });
    }

    return cells;
  }, [currentYear, currentMonth, eventsByDate]);

  // Agrupación de celdas en semanas de 7 días (Lunes a Domingo) para renderizar franjas continuas
  const calendarWeeks = useMemo(() => {
    const weeks = [];
    for (let i = 0; i < calendarCells.length; i += 7) {
      weeks.push(calendarCells.slice(i, i + 7));
    }
    return weeks;
  }, [calendarCells]);

  // Proveedores que abarcan una semana o rango de semanas
  const proveedoresSemanales = useMemo(() => {
    if (!layers.proveedores) return [];
    return allAgendaEvents.filter((e) => e.source === 'proveedor' && e.esSemanaORango);
  }, [allAgendaEvents, layers.proveedores]);

  // Helper para obtener los proveedores activos en una semana (weekStart a weekEnd)
  const getProveedoresDeSemana = (weekStart, weekEnd) => {
    return proveedoresSemanales.filter((p) => {
      const fIni = p.fechaInicio || p.date;
      const fFin = p.fechaFin || fIni;
      return fIni <= weekEnd && fFin >= weekStart;
    });
  };

  // Proveedores de la semana en la que cae el día seleccionado
  const proveedoresSemanaSeleccionada = useMemo(() => {
    if (!selectedDateStr || !layers.proveedores) return [];
    const r = calcularRangoSemanal(selectedDateStr, 0, 1);
    return getProveedoresDeSemana(r.fechaInicio, r.fechaFin);
  }, [selectedDateStr, layers.proveedores, proveedoresSemanales]);

  // Bloques semanales para la vista móvil en formato Agenda
  const mobileWeeklyBlocks = useMemo(() => {
    return calendarWeeks
      .filter((week) => week.some((c) => c.isCurrentMonth))
      .map((week, idx) => {
        const weekStart = week[0].dateStr;
        const weekEnd = week[6].dateStr;
        const weekProvs = getProveedoresDeSemana(weekStart, weekEnd);

        // Días de esta semana que tienen eventos o coinciden con hoy/seleccionado
        const daysWithEvents = week
          .map((cell) => ({
            dateStr: cell.dateStr,
            dayNumber: cell.dayNumber,
            isCurrentMonth: cell.isCurrentMonth,
            isToday: cell.dateStr === hoyStr,
            isSelected: cell.dateStr === selectedDateStr,
            events: cell.events,
          }))
          .filter((c) => c.events.length > 0 || c.isToday || c.isSelected);

        const isCurrentWeek = week.some((c) => c.dateStr === hoyStr);
        const isSelectedWeek = selectedDateStr && week.some((c) => c.dateStr === selectedDateStr);

        const [y1, m1, d1] = weekStart.split('-');
        const [y2, m2, d2] = weekEnd.split('-');
        const labelSemana = isCurrentWeek
          ? `📍 Esta Semana (${d1}/${m1} – ${d2}/${m2})`
          : `Semana ${d1}/${m1} – ${d2}/${m2}`;

        const totalItems =
          weekProvs.length + daysWithEvents.reduce((acc, d) => acc + d.events.length, 0);

        return {
          id: `week_${idx}`,
          weekIndex: idx,
          weekStart,
          weekEnd,
          labelSemana,
          isCurrentWeek,
          isSelectedWeek,
          weekProvs,
          daysWithEvents,
          totalItems,
        };
      });
  }, [calendarWeeks, proveedoresSemanales, hoyStr, selectedDateStr]);

  // =========================================================================
  // ACCIONES CRUD DE EVENTOS SANITARIOS
  // =========================================================================
  async function handleToggleRealizado(item) {
    if (item.source === 'proveedor') {
      const nextEstado = item.realizado ? 'Esperando' : 'Recibido';
      const fechaReal = fechaOperacion || new Date().toISOString().slice(0, 10);
      const updatePayload =
        nextEstado === 'Recibido'
          ? {
              estado: 'Recibido',
              semana_estimada: fechaReal,
              semana_fin: null,
              notas: (() => {
                const prevNotas = (item.raw?.notas || '').trim();
                const tag = `Recibido el ${formatFechaAR(fechaReal)}`;
                return prevNotas.includes(tag) ? prevNotas : [prevNotas, tag].filter(Boolean).join(' · ');
              })(),
              updated_at: new Date().toISOString(),
            }
          : {
              estado: 'Esperando',
              updated_at: new Date().toISOString(),
            };
      try {
        const { error } = await supabase
          .from('proveedores_esperados')
          .update(updatePayload)
          .eq('id', item.originalId);
        if (error) throw error;
        setLocalProveedores((prev) =>
          prev.map((p) => (p.id === item.originalId ? { ...p, ...updatePayload } : p))
        );
        notify?.(
          nextEstado === 'Recibido'
            ? `"${item.producto}" marcado como Recibido (${formatFechaAR(fechaReal)}).`
            : `Entrega/servicio de "${item.producto}" reabierto como Esperando.`,
          'success'
        );
        if (modalEventDetail && modalEventDetail.id === item.id) {
          setModalEventDetail({
            ...modalEventDetail,
            date: nextEstado === 'Recibido' ? fechaReal : modalEventDetail.date,
            realizado: nextEstado === 'Recibido',
            categoria: nextEstado,
            dosis: nextEstado,
            raw: { ...modalEventDetail.raw, ...updatePayload },
          });
        }
        if (modalWeekProveedores && Array.isArray(modalWeekProveedores.items)) {
          setModalWeekProveedores({
            ...modalWeekProveedores,
            items: modalWeekProveedores.items.map((p) =>
              p.id === item.id || p.originalId === item.originalId
                ? {
                    ...p,
                    realizado: nextEstado === 'Recibido',
                    categoria: nextEstado,
                    dosis: nextEstado,
                    raw: { ...(p.raw || {}), ...updatePayload },
                  }
                : p
            ),
          });
        }
        await onRefresh?.({ silent: true });
      } catch (err) {
        notify?.('Error actualizando proveedor: ' + err.message, 'error');
      }
      return;
    }

    if (item.originTable === 'tareas_campo') {
      if (item.originalId == null) return;
      const nextComp = !item.realizado;
      const fechaReal = fechaOperacion || new Date().toISOString().slice(0, 10);
      try {
        const { error } = await supabase
          .from('tareas_campo')
          .update({
            completada: nextComp,
            estado: nextComp ? 'completada' : 'pendiente',
            fecha_completada: nextComp ? fechaReal : null,
          })
          .eq('id', item.originalId);
        if (error) throw error;
        notify?.(
          nextComp
            ? `✓ Tarea "${item.title}" marcada como realizada.`
            : `Tarea "${item.title}" reabierta como pendiente.`,
          'success'
        );
        if (modalEventDetail && modalEventDetail.id === item.id) {
          setModalEventDetail((prev) => ({
            ...prev,
            realizado: nextComp,
            dosis: nextComp ? 'completada' : 'pendiente',
            raw: { ...(prev.raw || {}), completada: nextComp, estado: nextComp ? 'completada' : 'pendiente' },
          }));
        }
        await onRefresh?.();
      } catch (err) {
        notify?.(`Error actualizando tarea: ${err.message}`, 'error');
      }
      return;
    }

    if (item.originTable !== 'eventos_sanitarios' && item.source !== 'sanidad') {
      notify?.('Para modificar este evento, accedé al módulo correspondiente.', 'info');
      return;
    }
    const nextVal = !item.realizado;
    try {
      if (!item.originalId) {
        // Si aún no está en Supabase, insertar con el nuevo estado
        const { error } = await supabase.from('eventos_sanitarios').insert({
          orden: item.orden || 1,
          tipo: item.tipo,
          nombre_protocolo: item.title,
          producto_sugerido: item.producto || null,
          categoria_destino: item.categoria || 'General',
          rodeo_aplicado: item.rodeo || 'Todos los rodeos',
          mes_epoca: item.mes_epoca || '',
          fecha_programada: item.raw?.fecha_programada || item.date,
          fecha_realizada: nextVal ? (fechaOperacion || new Date().toISOString().slice(0, 10)) : null,
          dosis_via: item.dosis || null,
          observaciones: item.observaciones || null,
          realizado: nextVal,
        });
        if (error) throw error;
      } else {
        const { error } = await supabase
          .from('eventos_sanitarios')
          .update({
            realizado: nextVal,
            fecha_realizada: nextVal ? (fechaOperacion || new Date().toISOString().slice(0, 10)) : null,
          })
          .eq('id', item.originalId);
        if (error) throw error;
      }

      notify?.(
        nextVal
          ? `✓ Protocolo "${item.title}" marcado como realizado.`
          : `Protocolo "${item.title}" reabierto como pendiente.`,
        'success'
      );
      if (modalEventDetail && modalEventDetail.id === item.id) {
        setModalEventDetail((prev) => ({ ...prev, realizado: nextVal }));
      }
      await onRefresh?.();
    } catch (err) {
      notify?.(`Error al actualizar estado: ${err.message}`, 'error');
    }
  }

  function buildCurrentAgendaPayload() {
    const titulo = String(newEvento.nombre_protocolo || '').trim();
    if (!titulo) return null;
    if (agendaMode === 'sanidad') {
      return {
        _targetTable: 'eventos_sanitarios',
        tipo: newEvento.tipo || 'Vacunación',
        nombre_protocolo: titulo,
        producto_sugerido: newEvento.producto_sugerido.trim() || null,
        categoria_destino: newEvento.categoria_destino.trim() || 'Rodeo General',
        rodeo_aplicado: newEvento.rodeo_aplicado.trim() || 'Todos los rodeos',
        mes_epoca: newEvento.mes_epoca.trim() || `${MESES[currentMonth]} ${currentYear}`,
        fecha_programada: newEvento.fecha_programada || null,
        dosis_via: newEvento.dosis_via.trim() || null,
        observaciones: newEvento.observaciones.trim() || null,
        realizado: false,
      };
    }
    const tipoLabel =
      agendaMode === 'proveedor'
        ? 'Proveedor / Entrega'
        : agendaMode === 'vencimiento'
          ? 'Vencimiento / Pago'
          : 'Tarea Operativa';
    const horaTxt = agendaExtra.hora ? `[${agendaExtra.hora}] ` : '';
    const extraMeta = [
      agendaExtra.proveedor_contratista ? `Proveedor/Contratista: ${agendaExtra.proveedor_contratista}` : '',
      agendaMode === 'proveedor' && agendaExtra.lugar ? `Lugar: ${agendaExtra.lugar}` : '',
      agendaExtra.potrero_sector ? `Sector/Potrero: ${agendaExtra.potrero_sector}` : '',
      newEvento.observaciones.trim(),
    ]
      .filter(Boolean)
      .join(' · ');

    return {
      _targetTable: 'tareas_campo',
      tipo: tipoLabel,
      nombre_protocolo: `${horaTxt}${titulo}`,
      producto_sugerido: agendaMode === 'proveedor' ? (newEvento.producto_sugerido.trim() || null) : null,
      categoria_destino: tipoLabel,
      rodeo_aplicado: agendaExtra.responsable || 'Administración',
      mes_epoca: `${MESES[currentMonth]} ${currentYear}`,
      fecha_programada: newEvento.fecha_programada || null,
      dosis_via: agendaExtra.hora || (agendaMode === 'proveedor' ? agendaExtra.lugar : null),
      observaciones: extraMeta || null,
      realizado: false,
    };
  }

  function handleAddToAgendaBatch() {
    const item = buildCurrentAgendaPayload();
    if (!item) {
      notify?.('Completá el título antes de agregar otro ítem.', 'warning');
      return;
    }
    if (agendaBatchItems.length >= 7) {
      notify?.('Máximo 8 ítems por carga rápida del día.', 'info');
      return;
    }
    setAgendaBatchItems((prev) => [...prev, item]);
    setNewEvento((prev) => ({
      ...prev,
      nombre_protocolo: '',
      producto_sugerido: '',
      observaciones: '',
    }));
    setAgendaExtra((prev) => ({ ...prev, hora: '', potrero_sector: '' }));
  }

  function handleOpenEditUnified(item) {
    if (!item) return;
    const isTarea =
      item.originTable === 'tareas_campo' ||
      item.source === 'tarea' ||
      /^tar(ea)?-/i.test(String(item.id || ''));
    const rawId = item.originalId ?? item.rawId ?? item.raw?.id ?? item.id;
    const cleanId =
      typeof rawId === 'string'
        ? rawId.replace(/^(tarea-|tar-|sanidad-|san-|evento-|ev-|cal-|prov-)/i, '')
        : rawId;
    const finalId = /^\d+$/.test(String(cleanId)) ? Number(cleanId) : cleanId;

    const txt = `${item.tipo || ''} ${item.title || ''} ${item.observaciones || ''}`.toLowerCase();
    const isSanidadReal =
      !isTarea &&
      item.source === 'sanidad' &&
      !/tarea|mantenimiento|proveedor|vencimiento|pago|gasoil|compra/i.test(txt);

    const detectedMode = isSanidadReal
      ? 'sanidad'
      : /compra|insumo/i.test(txt)
        ? 'compra'
        : /proveedor|entrega|visita/i.test(txt)
          ? 'proveedor'
          : /gesti[oó]n|vencimiento|pago|admin/i.test(txt)
            ? 'gestion'
            : 'tarea';

    setAgendaMode(detectedMode);
    setAgendaBatchItems([]);
    setAgendaExtra({
      hora: '',
      responsable: ['Juan', 'Luis', 'Alex', 'Admin', 'Abuelo'].includes(item.raw?.responsable || item.rodeo)
        ? (item.raw?.responsable || item.rodeo)
        : 'Admin',
      prioridad: item.raw?.prioridad || 'Normal',
      proveedor_contratista: '',
      showProveedor: false,
      potrero_sector: item.raw?.potrero_numero ? `Potrero ${item.raw.potrero_numero}` : '',
      lugar: 'Casco / Galpón',
    });
    setNewEvento({
      tipo: item.raw?.tipo || item.tipo || 'Vacunación',
      nombre_protocolo: item.title || item.raw?.nombre_protocolo || item.raw?.titulo || '',
      producto_sugerido: item.raw?.producto_sugerido || item.producto || '',
      categoria_destino: item.raw?.categoria_destino || item.categoria || 'Rodeo General',
      rodeo_aplicado: item.raw?.rodeo_aplicado || item.rodeo || 'Todos los rodeos de cría',
      mes_epoca: item.raw?.mes_epoca || `${MESES[currentMonth]} ${currentYear}`,
      fecha_programada: String(item.date || item.raw?.fecha_programada || item.raw?.fecha_limite || '').slice(0, 10),
      dosis_via: item.raw?.dosis_via || item.dosis || '',
      observaciones: item.observaciones || item.raw?.observaciones || '',
    });
    setEditingEvento({
      id: finalId,
      originTable: isTarea ? 'tareas_campo' : 'eventos_sanitarios',
    });
    setModalEventDetail(null);
    setModalNewOpen(true);
  }

  async function handleCreateEvento(e) {
    e.preventDefault();
    const currentItem = buildCurrentAgendaPayload();
    if (editingEvento?.id && currentItem) {
      setSaving(true);
      try {
        const targetTable = editingEvento.originTable || 'eventos_sanitarios';
        if (targetTable === 'tareas_campo') {
          const { error } = await supabase
            .from('tareas_campo')
            .update({
              titulo: currentItem.nombre_protocolo,
              fecha_limite: currentItem.fecha_programada || null,
              responsable: agendaExtra.responsable || 'Admin',
              prioridad: agendaExtra.prioridad || 'Normal',
              observaciones: currentItem.observaciones || null,
            })
            .eq('id', editingEvento.id);
          if (error) throw error;
        } else {
          const { _targetTable, ...evPayload } = currentItem;
          const { error } = await supabase
            .from('eventos_sanitarios')
            .update(evPayload)
            .eq('id', editingEvento.id);
          if (error) throw error;
        }
        notify?.('Cambios guardados con éxito.', 'success');
        setModalNewOpen(false);
        setEditingEvento(null);
        setAgendaBatchItems([]);
        await onRefresh?.();
      } catch (err) {
        notify?.(`Error al guardar cambios: ${err.message}`, 'error');
      } finally {
        setSaving(false);
      }
      return;
    }
    const itemsToInsert = [...agendaBatchItems, ...(currentItem ? [currentItem] : [])];
    if (itemsToInsert.length === 0) {
      notify?.('Ingresá al menos un título o tarea para agendar.', 'error');
      return;
    }
    setSaving(true);
    try {
      const baseOrden = eventosSanitarios.length + 1;
      const sanidadRows = itemsToInsert
        .filter((it) => it._targetTable === 'eventos_sanitarios')
        .map(({ _targetTable, ...rest }, idx) => ({ ...rest, orden: baseOrden + idx }));
      const tareaRows = itemsToInsert
        .filter((it) => it._targetTable !== 'eventos_sanitarios')
        .map((r) => ({
          titulo: r.nombre_protocolo,
          fecha_limite: r.fecha_programada || null,
          responsable: r.rodeo_aplicado || 'Admin',
          prioridad: r.tipo === 'Vencimiento / Pago' ? 'Alta' : 'Media',
          completada: false,
          estado: 'pendiente',
          observaciones: `[Tipo: ${r.tipo === 'Vencimiento / Pago' ? 'Gestión & Decisiones' : 'Campo & Mantenimiento'}]${r.observaciones ? ` ${r.observaciones}` : ''}`,
        }));

      if (sanidadRows.length > 0) {
        const { error: errSan } = await supabase.from('eventos_sanitarios').insert(sanidadRows);
        if (errSan) throw errSan;
      }
      if (tareaRows.length > 0) {
        const { error: errTar } = await supabase.from('tareas_campo').insert(tareaRows);
        if (errTar) throw errTar;
      }

      notify?.(
        itemsToInsert.length > 1
          ? `Se agendaron ${itemsToInsert.length} ítems en Calendario y Cuaderno.`
          : `"${itemsToInsert[0].nombre_protocolo}" agendado con éxito.`,
        'success'
      );
      setModalNewOpen(false);
      setAgendaBatchItems([]);
      setAgendaMode('tarea');
      setAgendaExtra({ hora: '', responsable: 'Admin', proveedor_contratista: '', potrero_sector: '', lugar: 'Casco / Galpón' });
      setNewEvento({
        tipo: 'Vacunación',
        nombre_protocolo: '',
        producto_sugerido: '',
        categoria_destino: 'Vacas y Vaquillonas preñadas',
        rodeo_aplicado: 'Todos los rodeos de cría',
        mes_epoca: `${MESES[currentMonth]} ${currentYear}`,
        fecha_programada: fechaOperacion || new Date().toISOString().slice(0, 10),
        dosis_via: '5 ml SC',
        observaciones: '',
      });
      await onRefresh?.();
    } catch (err) {
      notify?.(`Error al agendar evento: ${err.message}`, 'error');
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveEditEvento(e) {
    e.preventDefault();
    if (!editingEvento || editingEvento.id == null) {
      notify?.('No se encontró el ID único del evento a actualizar.', 'error');
      return;
    }
    setSaving(true);
    try {
      const { error } = await supabase
        .from('eventos_sanitarios')
        .update({
          tipo: editingEvento.tipo,
          nombre_protocolo: editingEvento.nombre_protocolo.trim(),
          producto_sugerido: editingEvento.producto_sugerido?.trim() || null,
          categoria_destino: editingEvento.categoria_destino?.trim() || 'General',
          rodeo_aplicado: editingEvento.rodeo_aplicado?.trim() || 'Todos',
          mes_epoca: editingEvento.mes_epoca?.trim() || '',
          fecha_programada: editingEvento.fecha_programada || null,
          dosis_via: editingEvento.dosis_via?.trim() || null,
          observaciones: editingEvento.observaciones?.trim() || null,
        })
        .eq('id', editingEvento.id);

      if (error) throw error;
      notify?.('Evento actualizado con éxito.', 'success');
      setEditingEvento(null);
      setModalEventDetail(null);
      await onRefresh?.();
    } catch (err) {
      notify?.(`Error al actualizar protocolo: ${err.message}`, 'error');
    } finally {
      setSaving(false);
    }
  }

  // Guardar Edición de Tarea de Campo directamente desde el Calendario (UPDATE estricto por id)
  async function handleSaveEditTareaCal(e) {
    e.preventDefault();
    if (!editingTareaCal || editingTareaCal.id == null) {
      notify?.('No se encontró el ID único de la tarea a actualizar.', 'error');
      return;
    }
    if (!editingTareaCal.titulo?.trim()) {
      notify?.('El título de la tarea no puede estar vacío.', 'error');
      return;
    }
    setSaving(true);
    try {
      const est = editingTareaCal.estado || (editingTareaCal.completada ? 'completada' : 'pendiente');
      const isComp = est === 'completada';
      const payload = {
        titulo: editingTareaCal.titulo.trim(),
        categoria: editingTareaCal.categoria || 'General',
        potrero_numero: editingTareaCal.potrero_numero ? parseInt(editingTareaCal.potrero_numero, 10) : null,
        prioridad: editingTareaCal.prioridad || 'Media',
        fecha_limite: editingTareaCal.fecha_limite || null,
        responsable: editingTareaCal.responsable?.trim() || null,
        observaciones: editingTareaCal.observaciones?.trim() || null,
        estado: est,
        completada: isComp,
        fecha_completada: isComp
          ? editingTareaCal.fecha_completada || fechaOperacion || new Date().toISOString().slice(0, 10)
          : null,
      };
      const { error } = await supabase
        .from('tareas_campo')
        .update(payload)
        .eq('id', editingTareaCal.id);
      if (error) throw error;
      notify?.(`Tarea "${payload.titulo}" actualizada correctamente.`, 'success');
      setEditingTareaCal(null);
      setModalEventDetail(null);
      await onRefresh?.();
    } catch (err) {
      notify?.(`Error al actualizar tarea: ${err.message}`, 'error');
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteEvento(item) {
    if (!item) return;
    const isTarea =
      item.originTable === 'tareas_campo' ||
      item.source === 'tarea' ||
      /^tar(ea)?-/i.test(String(item.id || ''));

    const ok = await confirmAction({
      title: `¿Eliminar "${item.title || item.nombre_protocolo || 'este evento'}"?`,
      description: isTarea
        ? 'La tarea será eliminada definitivamente del Calendario y del Cuaderno de Campo.'
        : 'El evento será eliminado definitivamente del calendario.',
      confirmText: 'Sí, eliminar',
      variant: 'danger',
    });
    if (!ok) return;
    try {
      const primaryTable = isTarea ? 'tareas_campo' : 'eventos_sanitarios';
      const secondaryTable = isTarea ? 'eventos_sanitarios' : 'tareas_campo';
      const rawId = item.originalId ?? item.rawId ?? item.raw?.id ?? item.id;
      const cleanId =
        typeof rawId === 'string'
          ? rawId.replace(/^(tarea-|tar-|sanidad-|san-|evento-|ev-|cal-|prov-)/i, '')
          : rawId;
      const finalId = /^\d+$/.test(String(cleanId)) ? Number(cleanId) : cleanId;

      const { data: delPrimary, error: errPrimary } = await supabase
        .from(primaryTable)
        .delete()
        .eq('id', finalId)
        .select('id');

      if (errPrimary) throw errPrimary;

      let deletedCount = Array.isArray(delPrimary) ? delPrimary.length : 0;

      // Si devolvió 0 filas en la tabla primaria, intentar en la tabla secundaria por si el origen difería
      if (deletedCount === 0) {
        const { data: delSec, error: errSec } = await supabase
          .from(secondaryTable)
          .delete()
          .eq('id', finalId)
          .select('id');
        if (!errSec && Array.isArray(delSec)) {
          deletedCount += delSec.length;
        }
      }

      // Limpiar espejo huérfano por título + fecha en la otra tabla si existiera
      const titleClean = String(item.title || item.nombre_protocolo || '').trim();
      const dateClean = String(item.date || item.fecha_programada || item.fecha_limite || '').slice(0, 10);
      if (titleClean && dateClean) {
        try {
          if (primaryTable === 'tareas_campo') {
            await supabase
              .from('eventos_sanitarios')
              .delete()
              .eq('nombre_protocolo', titleClean)
              .eq('fecha_programada', dateClean);
          } else {
            await supabase
              .from('tareas_campo')
              .delete()
              .eq('titulo', titleClean)
              .eq('fecha_limite', dateClean);
          }
        } catch {}
      }

      if (deletedCount === 0) {
        notify?.(
          `No se pudo eliminar en Supabase (0 filas afectadas para ID ${finalId} en ${primaryTable}). Revisá permisos RLS.`,
          'error'
        );
        return;
      }

      notify?.('Evento eliminado definitivamente.', 'success');
      setModalEventDetail(null);
      setEditingEvento(null);
      await onRefresh?.();
    } catch (err) {
      notify?.(`Error al eliminar: ${err.message}`, 'error');
    }
  }

  // Restablecer / Precargar Cronograma Real de San José 2026
  async function handleRestablecerCronograma() {
    const ok = await confirmAction({
      title: '¿Cargar Cronograma Oficial San José 2026?',
      description: 'Se sincronizarán los 16 protocolos con las fechas previas a noviembre 2026 marcadas como Realizadas (✓).',
      confirmText: 'Sí, sincronizar',
      variant: 'warning',
    });
    if (!ok) return;
    setSaving(true);
    try {
      await supabase.from('eventos_sanitarios').delete().gt('id', 0);
      const { error } = await supabase.from('eventos_sanitarios').insert(CRONOGRAMA_SAN_JOSE_2026);
      if (error) throw error;
      notify?.('Cronograma Oficial San José 2026 cargado y sincronizado con éxito.', 'success');
      await onRefresh?.();
    } catch (err) {
      notify?.(`Error al precargar cronograma: ${err.message}`, 'error');
    } finally {
      setSaving(false);
    }
  }

  // Abrir nuevo evento con día preseteado desde el calendario
  function handleOpenNewEventOnDate(dateStr) {
    setNewEvento((prev) => ({
      ...prev,
      fecha_programada: dateStr,
      mes_epoca: `${MESES[currentMonth]} ${currentYear}`,
    }));
    setModalNewOpen(true);
  }

  // Exportar Hoja de Manga PDF
  async function handleExportHojaMangaPDF() {
    try {
      const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
      const logoDataUrl = await getSanJoseLogoDataUrl();
      let y = drawSanJosePdfHeader(doc, {
        title: 'HOJA DE TRABAJO SANITARIO EN MANGA',
        subtitle: 'Protocolos pendientes del período + Planilla de Rodeos a encerrar y dosificar',
        fechaOperacion,
        logoDataUrl,
      });

      const pendientes = eventosFiltradosList.filter((e) => e.source === 'sanidad' && !e.realizado);
      const lista = pendientes.length > 0 ? pendientes : eventosFiltradosList.filter((e) => e.source === 'sanidad');

      doc.setFillColor(6, 78, 59);
      doc.rect(14, y, 182, 7.5, 'F');
      doc.setTextColor(255, 255, 255);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8);
      doc.text('1. TRATAMIENTOS / PROTOCOLOS SANITARIOS A APLICAR EN MANGA', 17, y + 5.2);
      y += 8.5;

      doc.setFillColor(241, 245, 249);
      doc.rect(14, y, 182, 6.5, 'F');
      doc.setTextColor(30, 41, 59);
      doc.setFontSize(7);
      doc.text('OK', 16, y + 4.5);
      doc.text('TRATAMIENTO / PROTOCOLO', 24, y + 4.5);
      doc.text('PRODUCTO / DOSIS', 88, y + 4.5);
      doc.text('CATEGORÍA / RODEO', 132, y + 4.5);
      doc.text('ÉPOCA / FECHA', 171, y + 4.5);
      y += 6.5;

      lista.forEach((ev, idx) => {
        if (y > 250) {
          doc.addPage();
          y = 18;
        }
        if (idx % 2 === 0) {
          doc.setFillColor(248, 250, 252);
          doc.rect(14, y, 182, 8.5, 'F');
        }
        doc.setDrawColor(226, 232, 240);
        doc.line(14, y + 8.5, 196, y + 8.5);

        doc.setDrawColor(15, 23, 42);
        doc.setLineWidth(0.35);
        doc.rect(16, y + 2, 4, 4);

        doc.setTextColor(15, 23, 42);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7.5);
        doc.text(String(ev.title || '').slice(0, 36), 24, y + 5.3);

        doc.setFont('helvetica', 'normal');
        const prodDosis = `${ev.producto || '-'} (${ev.dosis || 's/d'})`;
        doc.text(prodDosis.slice(0, 26), 88, y + 5.3);
        doc.text(`${ev.categoria || ''} · ${ev.rodeo || ''}`.slice(0, 24), 132, y + 5.3);
        doc.text(String(ev.date || ev.mes_epoca || '-').slice(0, 14), 171, y + 5.3);
        y += 8.5;
      });

      y += 6;
      if (y > 220) {
        doc.addPage();
        y = 18;
      }

      doc.setFillColor(15, 23, 42);
      doc.rect(14, y, 182, 7.5, 'F');
      doc.setTextColor(255, 255, 255);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8);
      doc.text('2. RODEOS A ENCERRAR (UBICACIÓN ACTUAL, STOCK Y CONTROL DE DOSIS)', 17, y + 5.2);
      y += 8.5;

      doc.setFillColor(241, 245, 249);
      doc.rect(14, y, 182, 6.5, 'F');
      doc.setTextColor(30, 41, 59);
      doc.setFontSize(7);
      doc.text('OK', 16, y + 4.5);
      doc.text('RODEO', 24, y + 4.5);
      doc.text('POTRERO', 68, y + 4.5);
      doc.text('VACAS', 95, y + 4.5);
      doc.text('TERN.', 110, y + 4.5);
      doc.text('TOTAL', 125, y + 4.5);
      doc.text('ENCERRADAS', 141, y + 4.5);
      doc.text('DOSIS APLIC.', 163, y + 4.5);
      doc.text('NOTAS', 183, y + 4.5);
      y += 6.5;

      const rodeosActivos = rodeos.filter(
        (r) =>
          (parseInt(r.vacas, 10) || 0) +
            (parseInt(r.terneros, 10) || 0) +
            (parseInt(r.toros_padres, 10) || 0) +
            (parseInt(r.toritos, 10) || 0) +
            (parseInt(r.vaquillonas_reposicion, 10) || 0) >
          0
      );

      rodeosActivos.forEach((r, idx) => {
        if (y > 260) {
          doc.addPage();
          y = 18;
        }
        if (idx % 2 === 0) {
          doc.setFillColor(248, 250, 252);
          doc.rect(14, y, 182, 7.5, 'F');
        }
        doc.setDrawColor(226, 232, 240);
        doc.line(14, y + 7.5, 196, y + 7.5);

        doc.setDrawColor(15, 23, 42);
        doc.rect(16, y + 1.8, 3.8, 3.8);

        const tot =
          (parseInt(r.vacas, 10) || 0) +
          (parseInt(r.terneros, 10) || 0) +
          (parseInt(r.toros_padres, 10) || 0) +
          (parseInt(r.toritos, 10) || 0) +
          (parseInt(r.vacas_cut, 10) || 0) +
          (parseInt(r.vaquillonas_reposicion, 10) || 0);

        doc.setTextColor(15, 23, 42);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7.5);
        doc.text(String(r.nombre || '').slice(0, 22), 24, y + 5);
        doc.setFont('helvetica', 'normal');
        doc.text(r.potrero_numero ? `Potrero ${r.potrero_numero}` : 'Sin potrero', 68, y + 5);
        doc.text(String(r.vacas || 0), 97, y + 5);
        doc.text(String(r.terneros || 0), 112, y + 5);
        doc.setFont('helvetica', 'bold');
        doc.text(String(tot), 127, y + 5);

        doc.setDrawColor(148, 163, 184);
        doc.rect(141, y + 1.3, 18, 4.8);
        doc.rect(163, y + 1.3, 17, 4.8);
        doc.line(182, y + 6, 195, y + 6);

        y += 7.5;
      });

      drawSanJoseSignatureFooter(doc, y + 8, {
        leftLabel: 'Firma Veterinario / Responsable Manga',
        rightLabel: 'Control Encargado San José',
      });

      doc.save(`Hoja_Trabajo_Manga_SanJose_${fechaOperacion || new Date().toISOString().slice(0, 10)}.pdf`);
      notify?.('Hoja de Trabajo Sanitario en Manga (PDF) descargada.', 'success');
    } catch (err) {
      notify?.(`Error al exportar PDF: ${err.message}`, 'error');
    }
  }

  // Helper para color de pastillas en calendario (alto contraste + borde izquierdo sólido)
  function getPillClasses(colorCategory, realizado) {
    if (colorCategory === 'purple') {
      return realizado
        ? 'bg-purple-50 text-purple-900 border border-purple-200 border-l-[3px] border-l-purple-600 font-bold opacity-80'
        : 'bg-purple-100 text-purple-950 border border-purple-200 border-l-[3px] border-l-purple-600 hover:bg-purple-200 font-bold';
    }
    if (realizado) {
      return 'bg-emerald-50 text-emerald-900 border border-emerald-200 border-l-[3px] border-l-emerald-600 font-bold opacity-80';
    }
    switch (colorCategory) {
      case 'amber':
        return 'bg-amber-50 text-amber-950 border border-amber-200 border-l-[3px] border-l-amber-600 hover:bg-amber-100';
      case 'orange':
        return 'bg-orange-50 text-orange-950 border border-orange-200 border-l-[3px] border-l-orange-500 hover:bg-orange-100';
      case 'emerald':
        return 'bg-emerald-50 text-emerald-950 border border-emerald-200 border-l-[3px] border-l-emerald-600 hover:bg-emerald-100';
      case 'cyan':
        return 'bg-sky-50 text-sky-950 border border-sky-200 border-l-[3px] border-l-sky-600 hover:bg-sky-100';
      default:
        return 'bg-slate-100 text-slate-900 border border-slate-200 border-l-[3px] border-l-slate-500';
    }
  }

  // Etapa del Ciclo Ganadero (Cuenca del Salado) según el mes vigente o visualizado
  const cicloGanaderoActual = useMemo(() => {
    const mesNumero = currentMonth + 1; // 1..12
    const ordenCampana = ((mesNumero - 9 + 12) % 12) + 1; // Sep=1 .. Ago=12
    const progresoPct = Math.round((ordenCampana / 12) * 100);

    let etapa = 'Servicio / Entore Activo';
    let detalle = 'Monitoreo de toros en rodeo, sanidad estival y reservas forrajeras';
    let tono = 'bg-emerald-50 text-emerald-900 border-emerald-200';

    if (mesNumero >= 3 && mesNumero <= 4) {
      etapa = 'Destete & Selección';
      detalle = 'Aparte de terneros, destete, pesaje y armado de reposición';
      tono = 'bg-amber-50 text-amber-900 border-amber-200';
    } else if (mesNumero >= 5 && mesNumero <= 6) {
      etapa = 'Tacto & Boqueo';
      detalle = 'Diagnóstico de preñez, boqueo, refugo de vacas CUT y ajuste invernal';
      tono = 'bg-sky-50 text-sky-900 border-sky-200';
    } else if (mesNumero >= 7 && mesNumero <= 9) {
      etapa = 'Parición de Invierno';
      detalle = 'Recorrida diaria de parición, calostro y seguimiento de nacimientos';
      tono = 'bg-rose-50 text-rose-900 border-rose-200';
    } else if (mesNumero >= 10 && mesNumero <= 11) {
      etapa = 'Marcación & Pre-Servicio';
      detalle = 'Caravaneo oficial, vacunaciones pre-servicio y revisión clínica de toros';
      tono = 'bg-indigo-50 text-indigo-900 border-indigo-200';
    }

    return { etapa, detalle, tono, progresoPct, ordenCampana };
  }, [currentMonth]);

  // Próximos hitos pendientes desde la fecha seleccionada (para panel derecho del Split-View)
  const proximosHitosAgenda = useMemo(() => {
    const refStr = selectedDateStr || hoyStr;
    return (eventosFiltradosList || [])
      .filter((ev) => !ev.realizado && ev.date && ev.date >= refStr)
      .sort((a, b) => String(a.date).localeCompare(String(b.date)))
      .slice(0, 5);
  }, [eventosFiltradosList, selectedDateStr, hoyStr]);

  // Conteos del mes actual por categoría (para barra de filtros con contador)
  const monthCountsByCat = useMemo(() => {
    const padM = String(currentMonth + 1).padStart(2, '0');
    const prefix = `${currentYear}-${padM}`;
    const counts = {
      Hitos: 0,
      'Hacienda & Sanidad': 0,
      'Infraestructura & Mantenimiento': 0,
      Compras: 0,
      'Gestión & Decisiones': 0,
      'Notas / General': 0,
    };
    (allAgendaEvents || []).forEach((ev) => {
      if (!ev.date || !ev.date.startsWith(prefix)) return;
      const k = ev.originTable === 'tareas_campo' ? (ev.tipo_registro || 'Infraestructura & Mantenimiento') : 'Hitos';
      if (counts[k] !== undefined) counts[k] += 1;
    });
    // Contar también tareas del mes cuya categoría esté apagada en el filtro para que el usuario vea cuántas hay
    (tareas || []).forEach((t) => {
      const dStr = normalizeDateIso(t.fecha_limite || t.fecha);
      if (!dStr || !dStr.startsWith(prefix)) return;
      const meta = parseTareaMeta(t);
      const tipoReg = meta.tipo_registro || 'Infraestructura & Mantenimiento';
      const alreadyIn = (allAgendaEvents || []).some((e) => e.id === `tarea_${t.id}`);
      if (!alreadyIn && counts[tipoReg] !== undefined) {
        counts[tipoReg] += 1;
      }
    });
    return counts;
  }, [allAgendaEvents, tareas, currentYear, currentMonth]);

  // Próximos 14 días unificados (Hitos + Cuaderno de Campo, ordenados por fecha)
  const proximos14d = useMemo(() => {
    const base = new Date(`${hoyStr}T12:00:00`);
    const lim = new Date(base.getTime() + 14 * 86400000);
    const limIso = `${lim.getFullYear()}-${String(lim.getMonth() + 1).padStart(2, '0')}-${String(lim.getDate()).padStart(2, '0')}`;
    return (allAgendaEvents || [])
      .filter((ev) => !ev.realizado && ev.date && ev.date >= hoyStr && ev.date <= limIso)
      .sort((a, b) => String(a.date).localeCompare(String(b.date)));
  }, [allAgendaEvents, hoyStr]);

  // Vencidas del Cuaderno de Campo (pendientes con fecha_limite < hoy)
  const vencidasCuaderno = useMemo(() => {
    return (allAgendaEvents || [])
      .filter((ev) => !ev.realizado && ev.date && ev.date < hoyStr && ev.originTable === 'tareas_campo')
      .sort((a, b) => String(a.date).localeCompare(String(b.date)));
  }, [allAgendaEvents, hoyStr]);

  const getCountdownBadge = (dateStr, realizado) => {
    if (realizado) return { label: 'Hecho', cls: 'bg-emerald-100 text-emerald-800 border border-emerald-200' };
    if (!dateStr) return null;
    const dEv = new Date(`${dateStr}T12:00:00`);
    const dHoy = new Date(`${hoyStr}T12:00:00`);
    const diff = Math.round((dEv.getTime() - dHoy.getTime()) / 86400000);
    if (diff < 0) return { label: `VENCIDA (${Math.abs(diff)}d)`, cls: 'bg-rose-600 text-white' };
    if (diff === 0) return { label: 'HOY', cls: 'bg-amber-500 text-white' };
    return { label: `En ${diff} d`, cls: 'bg-slate-900 text-white' };
  };

  // Imprimir Calendario limpio (@media print)
  function handlePrintCalendario() {
    if (typeof window === 'undefined') return;
    document.body.classList.add('printing-calendario');
    const cleanup = () => {
      document.body.classList.remove('printing-calendario');
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);
    setTimeout(() => {
      window.print();
      setTimeout(cleanup, 1500);
    }, 60);
  }

  // Eventos ordenados para la vista imprimible del mes seleccionado (incluye entregas de proveedores del mes)
  const eventosImprimiblesMes = useMemo(() => {
    const padMonth = String(currentMonth + 1).padStart(2, '0');
    const prefix = `${currentYear}-${padMonth}`;
    const list = allAgendaEvents.filter((ev) => {
      if (ev.date && ev.date.startsWith(prefix)) return true;
      if (ev.fechaFin && ev.fechaFin.startsWith(prefix)) return true;
      return false;
    });
    return [...list].sort((a, b) => (a.date || '').localeCompare(b.date || ''));
  }, [allAgendaEvents, currentYear, currentMonth]);

  return (
    <div className="space-y-6">
      {/* ========================================================================= */}
      {/* HOJA IMPRIMIBLE DEDICADA DEL CALENDARIO (@media print)                    */}
      {/* ========================================================================= */}
      <div className="calendario-print-sheet bg-white text-slate-900">
        <div className="flex items-center justify-between border-b-2 border-emerald-900 pb-3 mb-4">
          <div className="flex items-center gap-3">
            <img
              src="/logo-san-jose.png"
              alt="Estancia San José"
              className="w-11 h-11 object-contain"
            />
            <div>
              <h1 className="text-lg font-black text-emerald-950 uppercase tracking-tight">
                Estancia San José — Agenda Operativa
              </h1>
              <p className="text-xs text-slate-600 font-semibold">
                Agroganadera Rincón del Sur S.A. · Las Flores, Buenos Aires
              </p>
            </div>
          </div>
          <div className="text-right">
            <div className="text-base font-black text-slate-900 uppercase">
              {MESES[currentMonth]} {currentYear}
            </div>
            <div className="text-[11px] text-slate-500 font-medium">
              Impreso el {formatFechaAR(new Date().toISOString().slice(0, 10))} · {eventosImprimiblesMes.length} actividades
            </div>
          </div>
        </div>

        {eventosImprimiblesMes.length === 0 ? (
          <div className="p-8 text-center border border-slate-300 rounded-xl text-sm text-slate-600">
            No hay actividades registradas para {MESES[currentMonth]} {currentYear} con las capas seleccionadas.
          </div>
        ) : (
          <table className="w-full text-xs border border-slate-300">
            <thead>
              <tr className="bg-emerald-950 text-white text-left">
                <th className="py-2 px-2.5 font-bold border-r border-emerald-800 w-28">Fecha / Semana</th>
                <th className="py-2 px-2.5 font-bold border-r border-emerald-800 w-32">Módulo</th>
                <th className="py-2 px-2.5 font-bold border-r border-emerald-800">Actividad / Tarea</th>
                <th className="py-2 px-2.5 font-bold border-r border-emerald-800 w-36">Lote / Rodeo</th>
                <th className="py-2 px-2.5 font-bold border-r border-emerald-800 w-36">Responsable / Prov.</th>
                <th className="py-2 px-2.5 font-bold w-24 text-center">Estado</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {eventosImprimiblesMes.map((ev) => (
                <tr key={`print-${ev.id}`} className="even:bg-slate-50/70">
                  <td className="py-2 px-2.5 font-bold text-slate-800 border-r border-slate-200 whitespace-nowrap">
                    {ev.esSemanaORango && ev.labelRango ? ev.labelRango : formatFechaAR(ev.date)}
                  </td>
                  <td className="py-2 px-2.5 font-semibold text-slate-700 border-r border-slate-200">
                    {ev.badge}
                  </td>
                  <td className="py-2 px-2.5 border-r border-slate-200">
                    <div className="font-bold text-slate-900">{ev.title}</div>
                    {ev.observaciones && (
                      <div className="text-[10px] text-slate-600 mt-0.5">{ev.observaciones}</div>
                    )}
                  </td>
                  <td className="py-2 px-2.5 text-slate-700 border-r border-slate-200">
                    {ev.rodeo || 'General'}
                  </td>
                  <td className="py-2 px-2.5 text-slate-700 border-r border-slate-200">
                    {ev.producto || 'Personal de Campo'}
                  </td>
                  <td className="py-2 px-2.5 text-center font-bold">
                    {ev.realizado ? (
                      <span className="text-emerald-800">
                        {ev.source === 'proveedor' ? '✓ Recibido' : '✓ Realizado'}
                      </span>
                    ) : (
                      <span className="text-amber-800">Pendiente</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        <div className="mt-4 pt-2 border-t border-slate-300 flex items-center justify-between text-[10px] text-slate-500">
          <span>Estancia San José · Planificación Sanitaria, Agrícola, Tareas y Logística</span>
          <span>Observaciones de campo: ________________________________________________</span>
        </div>
      </div>

      {/* CONTENIDO INTERACTIVO EN PANTALLA (oculto al imprimir el calendario) */}
      <div className="calendario-screen-ui space-y-6">
      {/* ========================================================================= */}
      {/* 1. CABECERA LIMPIA + BARRA DE ETAPA DEL CICLO GANADERO (CUENCA DEL SALADO)*/}
      {/* ========================================================================= */}
      <div className="space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-emerald-900 text-white shrink-0 shadow-xs">
              <CalendarDays className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-xl sm:text-2xl font-black text-slate-950 tracking-tight">
                Calendario Sanitario, Reproductivo & Agrícola
              </h1>
              <p className="text-xs text-slate-600 font-medium">
                San José · Campaña 2026/2027 · Cuenca del Salado
              </p>
            </div>
          </div>

        {/* CONTROLES: Toggle de Modo + Botones de Acción */}
        <div className="flex flex-wrap items-center gap-3">
          {/* TOGGLE SEGMENTADO DE 3 MODOS */}
          <div className="bg-slate-100 p-1 rounded-xl border border-slate-200 flex items-center gap-1 shadow-xs">
            <button
              type="button"
              onClick={() => setViewMode('calendario')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition cursor-pointer ${
                viewMode === 'calendario'
                  ? 'bg-emerald-800 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
              title="Vista de cuadrícula mensual completa de Lunes a Domingo"
            >
              <Calendar className="w-3.5 h-3.5" />
              <span>📅 Calendario</span>
            </button>

            <button
              type="button"
              onClick={() => setViewMode('tarjetas')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition cursor-pointer ${
                viewMode === 'tarjetas'
                  ? 'bg-emerald-800 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
              title="Vista de listado de tarjetas ejecutables"
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              <span>📋 Tarjetas</span>
            </button>

            <button
              type="button"
              onClick={() => setViewMode('mixta')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition cursor-pointer ${
                viewMode === 'mixta'
                  ? 'bg-emerald-800 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
              title="Vista combinada: Calendario a la izquierda y tarjetas ejecutables del día a la derecha"
            >
              <Columns className="w-3.5 h-3.5" />
              <span>◫ Mixta</span>
            </button>

            <button
              type="button"
              onClick={() => setViewMode('plan_base')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition cursor-pointer ${
                viewMode === 'plan_base'
                  ? 'bg-emerald-800 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
              title="Calendario estructural anual de sanidad y manejo reproductivo"
            >
              <ShieldAlert className="w-3.5 h-3.5" />
              <span>Plan Sanitario Base (Anual)</span>
            </button>
          </div>

          {/* Botón Imprimir Calendario (@media print limpio) */}
          <button
            type="button"
            onClick={handlePrintCalendario}
            className="px-3 py-2 rounded-xl bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 text-xs font-bold flex items-center gap-1.5 cursor-pointer transition shadow-2xs active:scale-95"
            title="Imprimir vista limpia del calendario del mes seleccionado"
          >
            <Printer className="w-4 h-4 text-emerald-700" />
            <span className="hidden sm:inline">Imprimir Calendario</span>
            <span className="sm:hidden">Imprimir</span>
          </button>

          {/* Botón Exportar Hoja de Manga PDF */}
          <button
            type="button"
            onClick={handleExportHojaMangaPDF}
            className="px-3 py-2 rounded-xl bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 text-xs font-bold flex items-center gap-1.5 cursor-pointer transition shadow-2xs active:scale-95"
            title="Exportar Hoja de Manga para imprimir y anotar en el corral"
          >
            <FileDown className="w-4 h-4 text-amber-600" />
            <span className="hidden sm:inline">Hoja de Manga</span>
            <span className="sm:hidden">Manga</span>
          </button>

          {/* Botón Nuevo Evento */}
          <button
            type="button"
            onClick={() => {
              setNewEvento((prev) => ({
                ...prev,
                fecha_programada: fechaOperacion || new Date().toISOString().slice(0, 10),
              }));
              setModalNewOpen(true);
            }}
            className="px-4 py-2 rounded-xl bg-emerald-800 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer transition shadow-sm active:scale-95"
          >
            <Plus className="w-4 h-4" />
            <span>+ Agendar</span>
          </button>
        </div>
        </div>

        {/* Barra de Etapa del Ciclo Ganadero (Cuenca del Salado) */}
        <div className="bg-white border border-slate-200/95 rounded-2xl px-4 py-3 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <span className={`px-2.5 py-1 rounded-lg border text-[11px] font-extrabold shrink-0 ${cicloGanaderoActual.tono}`}>
              Etapa Actual: {cicloGanaderoActual.etapa}
            </span>
            <span className="text-xs text-slate-700 font-medium truncate">
              {cicloGanaderoActual.detalle}
            </span>
          </div>
          <div className="flex items-center gap-2.5 shrink-0">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 tabular-nums">
              Campaña Sep–Ago · Mes {cicloGanaderoActual.ordenCampana}/12 ({cicloGanaderoActual.progresoPct}%)
            </span>
            <div className="w-28 h-2 rounded-full bg-slate-100 overflow-hidden border border-slate-200/80">
              <div
                className="h-full bg-emerald-600 rounded-full transition-all"
                style={{ width: `${cicloGanaderoActual.progresoPct}%` }}
              />
            </div>
          </div>
        </div>
      </div>

      {/* ========================================================================= */}
      {/* 2. TARJETAS KPI EJECUTIVAS                                                */}
      {/* ========================================================================= */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        {/* KPI 1: Sanitarios Totales */}
        <div className="bg-white border border-slate-200/90 rounded-2xl p-4 shadow-sm flex items-center justify-between">
          <div>
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-600 block">
              Plan Sanitario Anual
            </span>
            <span className="text-xl sm:text-2xl font-black text-slate-900 mt-1 block">
              {stats.sanTotal}{' '}
              <span className="text-xs font-normal text-slate-600">protocolos</span>
            </span>
            <span className="text-[11px] text-emerald-700 font-bold mt-0.5 block">
              {stats.sanRealizados} cumplidos ({stats.sanTotal > 0 ? Math.round((stats.sanRealizados / stats.sanTotal) * 100) : 0}%)
            </span>
          </div>
          <div className="w-10 h-10 rounded-xl bg-amber-50 border border-amber-200 flex items-center justify-center text-amber-700">
            <Syringe className="w-5 h-5" />
          </div>
        </div>

        {/* KPI 2: Pendientes */}
        <div className="bg-white border border-slate-200/90 rounded-2xl p-4 shadow-sm flex items-center justify-between">
          <div>
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-600 block">
              Pendientes Próximos
            </span>
            <span className="text-xl sm:text-2xl font-black text-amber-800 mt-1 block">
              {stats.sanPendientes}{' '}
              <span className="text-xs font-normal text-slate-600">hitos</span>
            </span>
            <span className="text-[11px] text-slate-600 mt-0.5 block">
              Noviembre en curso
            </span>
          </div>
          <div className="w-10 h-10 rounded-xl bg-amber-50 border border-amber-200 flex items-center justify-center text-amber-700">
            <Clock className="w-5 h-5" />
          </div>
        </div>

        {/* KPI 3: Siembras Programadas */}
        <div className="bg-white border border-slate-200/90 rounded-2xl p-4 shadow-sm flex items-center justify-between">
          <div>
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-600 block">
              Siembras & Labores
            </span>
            <span className="text-xl sm:text-2xl font-black text-sky-800 mt-1 block">
              {stats.siembrasCount}{' '}
              <span className="text-xs font-normal text-slate-600">lotes</span>
            </span>
            <span className="text-[11px] text-sky-700 font-semibold mt-0.5 block">
              Campaña agrícola
            </span>
          </div>
          <div className="w-10 h-10 rounded-xl bg-sky-50 border border-sky-200 flex items-center justify-center text-sky-700">
            <Sprout className="w-5 h-5" />
          </div>
        </div>

        {/* KPI 4: Tareas de Campo */}
        <div
          onClick={() => setLayers({ sanidad: false, manejo: false, siembras: false, tareas: true, proveedores: false })}
          className="bg-white border border-slate-200/90 hover:border-purple-300 rounded-2xl p-4 shadow-sm flex items-center justify-between cursor-pointer transition group"
          title="Clic para filtrar solo Tareas Operativas en el calendario"
        >
          <div className="min-w-0 flex-1 pr-2">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-600 block">
              Tareas Operativas
            </span>
            <span className="text-xl sm:text-2xl font-black text-purple-800 mt-1 block">
              {stats.tareasMesCount}{' '}
              <span className="text-xs font-normal text-slate-600">
                {stats.tareasMesCount === 1 ? 'tarea' : 'tareas'}
              </span>
            </span>
            <span className="text-[11px] text-purple-700 font-semibold mt-0.5 block truncate">
              {stats.tareasMesCount} en {MESES[currentMonth]} · {stats.tareasTotal} total
              {stats.tareasPendientesTotal > 0 ? ` (${stats.tareasPendientesTotal} pend.)` : ''}
            </span>
            {stats.otraTareaTarget && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setCurrentYear(stats.otraTareaTarget.year);
                  setCurrentMonth(stats.otraTareaTarget.month);
                  setSelectedDateStr(stats.otraTareaTarget.date);
                  setLayers({ sanidad: false, manejo: false, siembras: false, tareas: true, proveedores: false });
                }}
                className="inline-flex items-center gap-1 text-[11px] font-bold text-purple-700 hover:text-purple-900 hover:underline mt-1 cursor-pointer transition"
                title={`Ir a ${stats.otraTareaTarget.mesNombre} ${stats.otraTareaTarget.year} (${stats.otraTareaTarget.titulo})`}
              >
                <span>
                  {stats.otraTareaTarget.isNext
                    ? `Ver en ${stats.otraTareaTarget.mesNombre} →`
                    : `Ver en ${stats.otraTareaTarget.mesNombre} ←`}
                </span>
              </button>
            )}
          </div>
          <div className="w-10 h-10 rounded-xl bg-purple-50 border border-purple-200 flex items-center justify-center text-purple-700 shrink-0 group-hover:scale-105 transition">
            <CheckSquare className="w-5 h-5" />
          </div>
        </div>
      </div>

      {/* ========================================================================= */}
      {/* BARRA UNIFICADA DE FILTROS Y CAPAS DEL CALENDARIO (responsive móvil)      */}
      {/* ========================================================================= */}
      <div className="pb-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          {/* Chip Hitos (entore, tacto, pasturas/siembras, proveedores) */}
          {(() => {
            const hitosOn = layers.sanidad || layers.manejo || layers.siembras || layers.proveedores;
            return (
              <button
                type="button"
                onClick={() => {
                  const next = !hitosOn;
                  setLayers((prev) => ({
                    ...prev,
                    sanidad: next,
                    manejo: next,
                    siembras: next,
                    proveedores: next,
                  }));
                }}
                className={`px-2.5 py-1.5 rounded-xl text-[11px] font-extrabold flex items-center gap-1.5 transition cursor-pointer border shrink-0 ${
                  hitosOn
                    ? 'bg-emerald-50 text-emerald-950 border-emerald-300 shadow-xs'
                    : 'bg-slate-50 text-slate-500 border-slate-200 hover:bg-slate-100'
                }`}
                title="Hitos productivos (entore, tacto, pasturas/siembras y proveedores)"
              >
                <span className="w-2 h-2 rounded-full bg-emerald-600 shrink-0" />
                <span>Hitos</span>
                <span className="px-1.5 py-0.2 rounded-full text-[10px] font-extrabold bg-emerald-100 text-emerald-900 tabular-nums">
                  {monthCountsByCat.Hitos || 0}
                </span>
              </button>
            );
          })()}

          <div className="h-4 w-px bg-slate-200 shrink-0 hidden sm:block" />

          {/* 5 categorías del Cuaderno de Campo con punto de color y contador mensual */}
          {[
            { key: 'Hacienda & Sanidad', short: 'Hacienda & Sanidad' },
            { key: 'Infraestructura & Mantenimiento', short: 'Infraestructura' },
            { key: 'Compras', short: 'Compras' },
            { key: 'Gestión & Decisiones', short: 'Gestión' },
            { key: 'Notas / General', short: 'Notas' },
          ].map((cat) => {
            const isOn = Boolean(cuadernoFilter[cat.key]);
            const st = CALENDAR_CATEGORY_STYLES[cat.key] || CALENDAR_CATEGORY_STYLES['Notas / General'];
            const cnt = monthCountsByCat[cat.key] || 0;
            return (
              <button
                key={cat.key}
                type="button"
                onClick={() =>
                  setCuadernoFilter((prev) => ({ ...prev, [cat.key]: !prev[cat.key] }))
                }
                className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold flex items-center gap-1.5 transition cursor-pointer border shrink-0 ${
                  isOn
                    ? `${st.chipActive} shadow-xs`
                    : 'bg-white text-slate-500 border-slate-200 hover:bg-slate-50 hover:text-slate-800'
                }`}
                title={`Mostrar u ocultar tareas de ${cat.key}`}
              >
                <span className={`w-2 h-2 rounded-full shrink-0 ${isOn ? st.dot : 'bg-slate-300'}`} />
                <span>{cat.short}</span>
                <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-extrabold tabular-nums ${isOn ? 'bg-white/80 text-slate-900' : 'bg-slate-100 text-slate-500'}`}>
                  {cnt}
                </span>
              </button>
            );
          })}
        </div>

        {/* Switch compacto: Mostrar todo con fecha / Solo fijadas */}
        <div className="inline-flex rounded-xl bg-slate-100 p-0.5 border border-slate-200 shrink-0">
          <button
            type="button"
            onClick={() => setSoloAgendadas(false)}
            className={`px-2.5 py-1 rounded-lg text-[11px] font-extrabold transition cursor-pointer ${
              !soloAgendadas
                ? 'bg-white text-emerald-900 shadow-2xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
            title="Mostrar hitos y todas las tareas con fecha de las categorías activas (más cualquier tarea fijada)"
          >
            Mostrar todo con fecha
          </button>
          <button
            type="button"
            onClick={() => setSoloAgendadas(true)}
            className={`px-2.5 py-1 rounded-lg text-[11px] font-extrabold transition cursor-pointer ${
              soloAgendadas
                ? 'bg-white text-slate-900 shadow-2xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
            title="Mostrar únicamente hitos y tareas fijadas manualmente en calendario"
          >
            Solo fijadas
          </button>
        </div>
      </div>

      {/* ========================================================================= */}
      {/* 3. VISTAS SEGÚN MODO: 'calendario' | 'tarjetas' | 'mixta'                 */}
      {/* ========================================================================= */}

      {/* MODO 1: 📅 CALENDARIO MENSUAL COMPLETO (Lunes a Domingo) */}
      {viewMode === 'calendario' && (
        <div className="bg-white border border-slate-200/90 rounded-2xl shadow-sm overflow-hidden space-y-4 p-4 sm:p-5">
          {/* Barra de Navegación del Mes */}
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handlePrevMonth}
                className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer transition border border-slate-200"
                title="Mes Anterior"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>

              <h2 className="text-base sm:text-lg font-black text-slate-900 tracking-tight min-w-[170px] text-center">
                {MESES[currentMonth]} {currentYear}
              </h2>

              <button
                type="button"
                onClick={handleNextMonth}
                className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer transition border border-slate-200"
                title="Mes Siguiente"
              >
                <ChevronRight className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={handleGoToday}
                className="ml-2 px-3 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-300 text-xs font-bold cursor-pointer transition"
              >
                Hoy
              </button>
            </div>

            <div className="flex items-center gap-2">
              {/* Toggle de sub-vista en pantallas móviles y tablets < 768px */}
              <div className="md:hidden flex items-center bg-slate-100 p-0.5 rounded-xl border border-slate-200">
                <button
                  type="button"
                  onClick={() => setMobileCalendarSubView('agenda')}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                    mobileCalendarSubView === 'agenda'
                      ? 'bg-emerald-800 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  📱 Agenda
                </button>
                <button
                  type="button"
                  onClick={() => setMobileCalendarSubView('grilla')}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                    mobileCalendarSubView === 'grilla'
                      ? 'bg-emerald-800 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  📅 Grilla
                </button>
              </div>

              <div className="hidden md:flex items-center gap-2 text-xs text-slate-600">
                <span className="font-semibold text-slate-700">
                  {eventosMesActual.length}{' '}
                  {eventosMesActual.length === 1 ? 'evento en el mes' : 'eventos en el mes'}
                </span>
                <span>·</span>
                <span className="text-emerald-800 font-bold">
                  {eventosMesActual.filter((e) => e.realizado).length} realizados
                </span>
              </div>
            </div>
          </div>

          {/* VISTA MÓVIL (< 768px): AGENDA ORGANIZADA POR SEMANAS CON BANDAS DE PROVEEDORES E HITOS DIARIOS */}
          {mobileCalendarSubView === 'agenda' && (
            <div className="md:hidden space-y-4">
              {/* Selector horizontal de días del mes para navegación táctil rápida */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px] text-slate-600 font-medium px-1">
                  <span>Días de {MESES[currentMonth]}:</span>
                  <button
                    type="button"
                    onClick={() => setSelectedDateStr(null)}
                    className="text-emerald-800 font-bold hover:underline cursor-pointer"
                  >
                    Ver todo el mes ({eventosMesActual.length})
                  </button>
                </div>
                <div className="flex items-center gap-1.5 overflow-x-auto pb-2 scrollbar-thin scrollbar-thumb-slate-700">
                  {calendarCells
                    .filter((c) => c.isCurrentMonth)
                    .map((cell) => {
                      const isToday = cell.dateStr === hoyStr;
                      const isSelected = cell.dateStr === selectedDateStr;
                      const hasEvents = cell.events.length > 0;
                      const hasPending = cell.events.some((e) => !e.realizado);

                      const dayDate = new Date(`${cell.dateStr}T12:00:00`);
                      const dayOfWeek = DIAS_SEMANA_CORTOS[(dayDate.getDay() + 6) % 7];

                      return (
                        <button
                          key={cell.dateStr}
                          type="button"
                          onClick={() => setSelectedDateStr(cell.dateStr)}
                          className={`shrink-0 w-11 py-2 rounded-xl flex flex-col items-center justify-center transition border cursor-pointer ${
                            isSelected
                              ? 'bg-emerald-600 text-white border-emerald-400 shadow-md scale-105'
                              : isToday
                              ? 'bg-emerald-50 border-emerald-400 text-emerald-800 font-bold'
                              : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                          }`}
                        >
                          <span className="text-[10px] font-semibold uppercase">{dayOfWeek}</span>
                          <span className="text-sm font-black">{cell.dayNumber}</span>
                          <div className="flex items-center gap-0.5 mt-0.5 h-1.5">
                            {hasEvents && (
                              <span
                                className={`w-1.5 h-1.5 rounded-full ${
                                  hasPending ? 'bg-amber-400' : 'bg-emerald-400'
                                }`}
                              />
                            )}
                          </div>
                        </button>
                      );
                    })}
                </div>
              </div>

              {/* Contenido de la Agenda: Vista por Día Seleccionado o por Bloques Semanales */}
              {selectedDateStr ? (
                /* Detalle enfocado del día seleccionado */
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <span className="text-[10px] uppercase font-bold text-slate-500 block">Día enfocado</span>
                      <h3 className="text-sm font-black text-slate-900">
                        {formatFechaAR(selectedDateStr)}
                      </h3>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setSelectedDateStr(null)}
                        className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold cursor-pointer"
                      >
                        Ver semanas
                      </button>
                      <button
                        type="button"
                        onClick={() => handleOpenNewEventOnDate(selectedDateStr)}
                        className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1 shadow-xs cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Agendar</span>
                      </button>
                    </div>
                  </div>

                  {/* Proveedores de la semana del día seleccionado */}
                  {proveedoresSemanaSeleccionada.length > 0 && (
                    <div className="p-3 rounded-2xl bg-amber-50/90 border border-amber-200 space-y-2">
                      <div className="flex items-center gap-1.5 text-xs font-extrabold text-amber-950">
                        <Truck className="w-3.5 h-3.5 text-amber-800" />
                        <span>Proveedores esperados en esta semana ({proveedoresSemanaSeleccionada.length})</span>
                      </div>
                      <div className="space-y-2">
                        {proveedoresSemanaSeleccionada.map((prov) => (
                          <div
                            key={prov.id}
                            onClick={() => setModalEventDetail(prov)}
                            className="p-2.5 rounded-xl bg-white/95 border border-amber-300/80 shadow-xs space-y-1.5 cursor-pointer"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0 flex-1">
                                <span className="text-xs font-black text-slate-900 block break-words">
                                  {prov.producto || prov.title}
                                </span>
                                <span className="inline-block mt-0.5 px-2 py-0.5 rounded text-[10px] font-bold bg-amber-100 text-amber-900 border border-amber-200">
                                  🗓️ {prov.labelRango}
                                </span>
                                {prov.observaciones && (
                                  <p className="text-[11px] text-slate-600 italic font-medium break-words mt-1">
                                    {prov.observaciones}
                                  </p>
                                )}
                              </div>
                              <span
                                className={`shrink-0 text-[10px] font-black px-2 py-0.5 rounded-full ${
                                  prov.realizado
                                    ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                                    : 'bg-amber-100 text-amber-900 border border-amber-300'
                                }`}
                              >
                                {prov.realizado ? '✓ Recibido' : 'Esperando'}
                              </span>
                            </div>
                            <div className="pt-1.5 border-t border-amber-100 flex items-center justify-end">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleToggleRealizado(prov);
                                }}
                                className={`px-2.5 py-1 rounded-lg text-[10px] font-bold flex items-center gap-1 cursor-pointer ${
                                  prov.realizado
                                    ? 'bg-slate-800 text-slate-300'
                                    : 'bg-emerald-600 text-white'
                                }`}
                              >
                                <Check className="w-3 h-3" />
                                <span>{prov.realizado ? 'Reabrir' : '✓ Marcar Recibido'}</span>
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Eventos del día */}
                  {eventosDiaSeleccionado.length === 0 ? (
                    <div className="p-5 text-center rounded-2xl bg-slate-50 border border-slate-200 space-y-2">
                      <Calendar className="w-7 h-7 text-slate-400 mx-auto" />
                      <p className="text-xs text-slate-500 font-medium">
                        Sin labores ni eventos sanitarios puntuales para este día.
                      </p>
                      <button
                        type="button"
                        onClick={() => handleOpenNewEventOnDate(selectedDateStr)}
                        className="mt-1 px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-emerald-400 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Agendar labor para el {formatFechaAR(selectedDateStr)}</span>
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {eventosDiaSeleccionado.map((ev) => (
                        <div
                          key={ev.id}
                          onClick={() => setModalEventDetail(ev)}
                          className="p-3 rounded-xl bg-white border border-slate-200/90 shadow-xs space-y-2 cursor-pointer"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span
                                  className={`px-2 py-0.5 rounded text-[10px] font-extrabold ${getPillClasses(
                                    ev.colorCategory,
                                    ev.realizado
                                  )}`}
                                >
                                  {ev.badge || ev.colorCategory}
                                </span>
                                <span className="text-xs font-black text-slate-900 break-words">
                                  {ev.title}
                                </span>
                              </div>
                              <p className="text-[11px] text-slate-600 font-medium mt-1 break-words">
                                {ev.rodeo} {ev.dosis ? `· ${ev.dosis}` : ''}
                              </p>
                              {ev.observaciones && (
                                <p className="text-[11px] text-slate-500 italic font-medium break-words mt-0.5">
                                  {ev.observaciones}
                                </p>
                              )}
                            </div>
                            <span
                              className={`text-[10px] font-bold shrink-0 ${
                                ev.realizado ? 'text-emerald-800' : 'text-amber-900'
                              }`}
                            >
                              {ev.realizado ? '✓ Hecho' : 'Pendiente'}
                            </span>
                          </div>
                          {ev.source === 'sanidad' && (
                            <div className="pt-2 border-t border-slate-100 flex items-center justify-end">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleToggleRealizado(ev);
                                }}
                                className={`px-3 py-1 rounded-lg text-[11px] font-bold flex items-center gap-1 cursor-pointer ${
                                  ev.realizado
                                    ? 'bg-slate-800 text-slate-300'
                                    : 'bg-emerald-600 text-white'
                                }`}
                              >
                                <Check className="w-3 h-3" />
                                <span>{ev.realizado ? 'Reabrir' : '✓ Marcar Realizado'}</span>
                              </button>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                /* Vista general mensual organizada por bloques semanales */
                <div className="space-y-4">
                  <div className="flex items-center justify-between px-1">
                    <h3 className="text-xs font-black text-slate-800 uppercase tracking-wider">
                      Agenda por Semanas · {MESES[currentMonth]} {currentYear}
                    </h3>
                    <span className="text-[11px] text-slate-500 font-semibold">
                      {eventosMesActual.length} eventos
                    </span>
                  </div>

                  {mobileWeeklyBlocks.length === 0 ? (
                    <div className="p-6 text-center rounded-2xl bg-slate-50 border border-slate-200">
                      <p className="text-xs text-slate-500">No hay eventos en este mes con los filtros aplicados.</p>
                    </div>
                  ) : (
                    mobileWeeklyBlocks.map((block) => (
                      <div
                        key={block.id}
                        className={`rounded-2xl border p-3 sm:p-3.5 space-y-3 ${
                          block.isCurrentWeek
                            ? 'bg-emerald-50/40 border-emerald-300 ring-1 ring-emerald-400/50'
                            : 'bg-white border-slate-200'
                        }`}
                      >
                        {/* Cabecera del Bloque Semanal */}
                        <div className="flex items-center justify-between pb-2 border-b border-slate-200/80">
                          <div className="flex items-center gap-2">
                            <span className="text-sm">🗓️</span>
                            <span
                              className={`text-xs font-black ${
                                block.isCurrentWeek ? 'text-emerald-950' : 'text-slate-800'
                              }`}
                            >
                              {block.labelSemana}
                            </span>
                          </div>
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 border border-slate-200">
                            {block.totalItems} {block.totalItems === 1 ? 'actividad' : 'actividades'}
                          </span>
                        </div>

                        {/* Bandas de Proveedores Esperados en esta semana */}
                        {block.weekProvs.length > 0 && (
                          <div className="space-y-2">
                            <span className="text-[10px] font-extrabold uppercase text-amber-900 tracking-wide block">
                              🚚 Proveedores & Servicios de la semana
                            </span>
                            {block.weekProvs.map((prov) => (
                              <div
                                key={prov.id}
                                onClick={() => setModalEventDetail(prov)}
                                className="p-3 rounded-xl bg-amber-50/95 border border-amber-300 text-amber-950 shadow-xs space-y-2 cursor-pointer"
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <div className="min-w-0 flex-1">
                                    <div className="flex items-center gap-1.5 flex-wrap">
                                      <span className="px-1.5 py-0.2 rounded text-[9.5px] font-black bg-amber-200 text-amber-950 border border-amber-300">
                                        🚚 Proveedor
                                      </span>
                                      <span className="text-xs font-black text-amber-950 break-words">
                                        {prov.producto || prov.title}
                                      </span>
                                    </div>
                                    <p className="text-[11px] text-amber-900 font-bold mt-1">
                                      🗓️ {prov.labelRango}
                                    </p>
                                    {prov.observaciones && (
                                      <p className="text-[11px] text-amber-900/90 italic font-medium break-words mt-0.5">
                                        {prov.observaciones}
                                      </p>
                                    )}
                                  </div>
                                  <span
                                    className={`shrink-0 text-[10px] font-black px-2 py-0.5 rounded-full ${
                                      prov.realizado
                                        ? 'bg-emerald-600 text-white'
                                        : 'bg-amber-200 text-amber-900'
                                    }`}
                                  >
                                    {prov.realizado ? '✓ Recibido' : 'Esperando'}
                                  </span>
                                </div>
                                <div className="pt-2 border-t border-amber-200/80 flex items-center justify-end">
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleToggleRealizado(prov);
                                    }}
                                    className={`px-3 py-1 rounded-lg text-[11px] font-bold flex items-center gap-1 cursor-pointer ${
                                      prov.realizado
                                        ? 'bg-slate-800 text-slate-300'
                                        : 'bg-emerald-600 text-white'
                                    }`}
                                  >
                                    <Check className="w-3 h-3" />
                                    <span>{prov.realizado ? 'Reabrir' : '✓ Marcar Recibido'}</span>
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}

                        {/* Hitos y Labores diarias de esta semana */}
                        {block.daysWithEvents.length > 0 ? (
                          <div className="space-y-2.5">
                            {block.daysWithEvents.map((day) => (
                              <div key={day.dateStr} className="space-y-1.5 pl-2 border-l-2 border-emerald-500/40">
                                <div className="flex items-center justify-between text-[11px] font-bold text-slate-700">
                                  <button
                                    type="button"
                                    onClick={() => setSelectedDateStr(day.dateStr)}
                                    className="hover:underline text-left cursor-pointer"
                                  >
                                    {formatFechaAR(day.dateStr)}
                                  </button>
                                  {day.isToday && (
                                    <span className="px-1.5 py-0.2 rounded bg-emerald-100 text-emerald-800 text-[9px] font-black uppercase">
                                      Hoy
                                    </span>
                                  )}
                                </div>
                                <div className="space-y-1.5">
                                  {day.events.map((ev) => (
                                    <div
                                      key={ev.id}
                                      onClick={() => setModalEventDetail(ev)}
                                      className="p-2.5 rounded-xl bg-white border border-slate-200/90 shadow-xs cursor-pointer space-y-1.5"
                                    >
                                      <div className="flex items-start justify-between gap-2">
                                        <div className="min-w-0 flex-1">
                                          <div className="flex items-center gap-1.5 flex-wrap">
                                            <span
                                              className={`px-2 py-0.5 rounded text-[10px] font-extrabold ${getPillClasses(
                                                ev.colorCategory,
                                                ev.realizado
                                              )}`}
                                            >
                                              {ev.badge || ev.colorCategory}
                                            </span>
                                            <span className="text-xs font-black text-slate-900 break-words">
                                              {ev.title}
                                            </span>
                                          </div>
                                          <p className="text-[11px] text-slate-600 font-medium mt-0.5 break-words">
                                            {ev.rodeo} {ev.dosis ? `· ${ev.dosis}` : ''}
                                          </p>
                                          {ev.observaciones && (
                                            <p className="text-[11px] text-slate-500 italic break-words mt-0.5">
                                              {ev.observaciones}
                                            </p>
                                          )}
                                        </div>
                                        <span
                                          className={`text-[10px] font-bold shrink-0 ${
                                            ev.realizado ? 'text-emerald-800' : 'text-amber-900'
                                          }`}
                                        >
                                          {ev.realizado ? '✓ Hecho' : 'Pendiente'}
                                        </span>
                                      </div>
                                      {ev.source === 'sanidad' && (
                                        <div className="pt-1.5 border-t border-slate-100 flex items-center justify-end">
                                          <button
                                            type="button"
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              handleToggleRealizado(ev);
                                            }}
                                            className={`px-2.5 py-1 rounded-lg text-[10px] font-bold flex items-center gap-1 cursor-pointer ${
                                              ev.realizado
                                                ? 'bg-slate-800 text-slate-300'
                                                : 'bg-emerald-600 text-white'
                                            }`}
                                          >
                                            <Check className="w-3 h-3" />
                                            <span>{ev.realizado ? 'Reabrir' : '✓ Marcar Realizado'}</span>
                                          </button>
                                        </div>
                                      )}
                                    </div>
                                  ))}
                                </div>
                              </div>
                            ))}
                          </div>
                        ) : block.weekProvs.length === 0 ? (
                          <div className="text-[11px] text-slate-400 italic py-1 text-center">
                            Sin labores ni entregas agendadas en esta semana.
                          </div>
                        ) : null}
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
          )}

          {/* VISTA GRILLA SPLIT-VIEW PROTAGONISTA: IZQUIERDA GRILLA + DERECHA PANEL ALTO CONTRASTE */}
          <div className={`${mobileCalendarSubView === 'agenda' ? 'hidden md:grid' : 'grid'} grid-cols-1 lg:grid-cols-12 gap-5 items-start`}>
            <div className="lg:col-span-8 space-y-4">
            {/* Grilla Semanal: Cabecera Lunes a Domingo */}
            <div className="grid grid-cols-7 gap-1 sm:gap-2 text-center text-xs font-bold text-slate-600 uppercase tracking-wider py-1 border-b border-slate-200">
              {DIAS_SEMANA_COMPLETOS.map((d, i) => (
                <div key={d} className="py-1">
                  <span className="hidden md:inline">{d}</span>
                  <span className="md:hidden">{DIAS_SEMANA_CORTOS[i]}</span>
                </div>
              ))}
            </div>

            {/* Grilla Semanal por Filas: Permite dibujar franjas continuas de Proveedores por encima de las celdas */}
            <div className="space-y-2 sm:space-y-2.5">
              {calendarWeeks.map((week, wIdx) => {
                const weekStart = week[0].dateStr;
                const weekEnd = week[6].dateStr;
                const weekProvs = getProveedoresDeSemana(weekStart, weekEnd);

                return (
                  <div key={wIdx} className="space-y-1">
                    {/* Fila de 7 Celdas Diarias de la Semana con Cinta Superior Integrada para Proveedores */}
                    <div className="grid grid-cols-7 gap-1 sm:gap-2">
                      {week.map((cell, idx) => {
                        const isToday = cell.dateStr === hoyStr;
                        const isSelected = cell.dateStr === selectedDateStr;
                        const isWeekend = idx === 5 || idx === 6;
                        const isPast = cell.isCurrentMonth && cell.dateStr < hoyStr;
                        const tieneProveedores = weekProvs.length > 0;

                        const cellSurfaceClass = isToday
                          ? 'ring-2 ring-inset ring-emerald-600 bg-emerald-50/50 border-emerald-500 shadow-sm'
                          : isSelected
                          ? 'border-emerald-600 bg-emerald-50/35 shadow-sm ring-1 ring-emerald-400'
                          : !cell.isCurrentMonth
                          ? 'border-slate-100 bg-slate-50/60 opacity-60 text-slate-400 font-medium'
                          : isPast
                          ? 'border-slate-200/80 bg-slate-50/80 text-slate-400 hover:bg-slate-100/70'
                          : isWeekend
                          ? 'border-slate-200 bg-slate-100/90 hover:border-slate-300'
                          : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/60';

                        return (
                          <div
                            key={idx}
                            onClick={() => {
                              setSelectedDateStr(cell.dateStr);
                              setRightPanelTab('dia');
                            }}
                            className={`min-h-[92px] sm:min-h-[115px] p-1.5 sm:p-2 rounded-xl border flex flex-col justify-between transition cursor-pointer relative group overflow-hidden ${cellSurfaceClass}`}
                          >
                            {/* Cinta superior sutil integrada dentro de las celdas de la semana si hay proveedores esperados */}
                            {tieneProveedores && (
                              <div
                                onClick={(e) => {
                                  e.stopPropagation();
                                  if (weekProvs.length > 1) {
                                    setModalWeekProveedores({
                                      weekLabel: `${formatFechaAR(weekStart)} al ${formatFechaAR(weekEnd)}`,
                                      items: weekProvs,
                                    });
                                  } else {
                                    setModalEventDetail(weekProvs[0]);
                                  }
                                }}
                                className={`-mx-1.5 sm:-mx-2 -mt-1.5 sm:-mt-2 px-1.5 py-0.5 border-t-2 border-amber-400 bg-amber-50/80 hover:bg-amber-100 text-amber-950 font-bold mb-1 flex items-center justify-between text-[10px] sm:text-[10.5px] transition cursor-pointer truncate ${
                                  idx === 0 ? 'rounded-tl-lg' : idx === 6 ? 'rounded-tr-lg' : ''
                                }`}
                                title={
                                  weekProvs.length > 1
                                    ? `Semana con ${weekProvs.length} entregas/servicios: ${weekProvs.map((p) => p.producto || p.title).join(' · ')} (Clic para ver todos)`
                                    : `${weekProvs[0].producto || weekProvs[0].title} (${weekProvs[0].labelRango})`
                                }
                              >
                                {idx === 0 ? (
                                  <div className="flex items-center gap-1 min-w-0 truncate">
                                    <span className="shrink-0 text-[10px]">🚚</span>
                                    <span className="truncate font-black text-amber-900">
                                      {weekProvs[0].producto || weekProvs[0].title}
                                    </span>
                                    {weekProvs.length > 1 && (
                                      <span className="text-[9px] bg-amber-200 text-amber-900 font-extrabold px-1 rounded-full shrink-0 animate-pulse">
                                        +{weekProvs.length - 1}
                                      </span>
                                    )}
                                  </div>
                                ) : (
                                  <div className="w-full flex items-center justify-center py-0.5">
                                    <span className="w-1.5 h-1.5 rounded-full bg-amber-400/80"></span>
                                  </div>
                                )}
                              </div>
                            )}

                            {/* Encabezado del Día */}
                            <div className="flex items-center justify-between">
                              <span
                                className={`text-xs font-black inline-flex items-center justify-center w-6 h-6 rounded-lg ${
                                  isToday
                                    ? 'bg-emerald-600 text-white font-black shadow-sm ring-2 ring-emerald-500/40'
                                    : isSelected
                                    ? 'bg-emerald-100 text-emerald-900 font-bold'
                                    : cell.isCurrentMonth
                                    ? 'text-slate-800 font-semibold'
                                    : 'text-slate-500 font-medium'
                                }`}
                              >
                                {cell.dayNumber}
                              </span>

                              {/* Botón rápido + para agendar en este día */}
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleOpenNewEventOnDate(cell.dateStr);
                                }}
                                className="opacity-0 group-hover:opacity-100 p-1 rounded-md bg-slate-100 hover:bg-emerald-800 text-slate-600 hover:text-white transition cursor-pointer"
                                title={`Agendar tratamiento o labor el ${cell.dateStr}`}
                              >
                                <Plus className="w-3 h-3" />
                              </button>
                            </div>

                            {/* Pastillas de Eventos */}
                            <div className="space-y-1 mt-1 overflow-hidden">
                              {cell.events.slice(0, 3).map((ev) => (
                                <div
                                  key={ev.id}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setModalEventDetail(ev);
                                  }}
                                  className={`px-1.5 py-0.5 rounded-md text-[10px] font-bold truncate flex items-center justify-between cursor-pointer transition select-none ${getPillClasses(
                                    ev.colorCategory,
                                    ev.realizado
                                  )}`}
                                  title={`${ev.title} (${ev.rodeo}) · Clic para ver detalle`}
                                >
                                  <span className="truncate">{ev.title}</span>
                                  {ev.realizado && (
                                    <span className="text-[10px] font-black text-emerald-400 shrink-0 ml-1">✓</span>
                                  )}
                                </div>
                              ))}

                              {/* Badge +N más si hay más de 3 eventos */}
                              {cell.events.length > 3 && (
                                <div
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setSelectedDateStr(cell.dateStr);
                                    setViewMode('mixta');
                                  }}
                                  className="text-[9.5px] font-bold text-slate-400 hover:text-emerald-300 text-center py-0.2"
                                >
                                  +{cell.events.length - 3} más
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* TARJETA EXPANDIDA EN MÓVIL (< 768px): MUESTRA EL DÍA SELECCIONADO Y PROVEEDORES DE SU SEMANA */}
            <div className="md:hidden mt-4 bg-white border border-slate-200/90 rounded-2xl p-4 shadow-sm space-y-3.5">
              <div className="flex items-center justify-between pb-2 border-b border-slate-200">
                <div>
                  <span className="text-[10px] font-bold uppercase text-slate-500 block">Día seleccionado</span>
                  <h4 className="text-sm font-black text-slate-900">
                    {formatFechaAR(selectedDateStr)}
                  </h4>
                </div>
                <button
                  type="button"
                  onClick={() => handleOpenNewEventOnDate(selectedDateStr)}
                  className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1 shadow-xs cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>+ Agendar</span>
                </button>
              </div>

              {/* Proveedores de la semana en la que cae el día seleccionado */}
              {proveedoresSemanaSeleccionada.length > 0 && (
                <div className="p-3 rounded-xl bg-amber-50/90 border border-amber-200 space-y-2">
                  <span className="text-[11px] font-extrabold text-amber-950 flex items-center gap-1">
                    <Truck className="w-3.5 h-3.5 text-amber-800" />
                    Proveedores / Servicios de esta semana ({proveedoresSemanaSeleccionada.length})
                  </span>
                  <div className="space-y-2">
                    {proveedoresSemanaSeleccionada.map((prov) => (
                      <div
                        key={prov.id}
                        onClick={() => setModalEventDetail(prov)}
                        className="p-2.5 rounded-xl bg-white border border-amber-300 shadow-xs space-y-1.5 cursor-pointer"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <span className="text-xs font-black text-slate-900 block break-words">
                              {prov.producto || prov.title}
                            </span>
                            <span className="inline-block mt-0.5 px-2 py-0.5 rounded text-[10px] font-bold bg-amber-100 text-amber-900 border border-amber-200">
                              🗓️ {prov.labelRango}
                            </span>
                            {prov.observaciones && (
                              <p className="text-[11px] text-slate-600 italic font-medium break-words mt-1">
                                {prov.observaciones}
                              </p>
                            )}
                          </div>
                          <span
                            className={`shrink-0 text-[10px] font-black px-2 py-0.5 rounded-full ${
                              prov.realizado
                                ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                                : 'bg-amber-100 text-amber-900 border border-amber-300'
                            }`}
                          >
                            {prov.realizado ? '✓ Recibido' : 'Esperando'}
                          </span>
                        </div>
                        <div className="pt-1.5 border-t border-amber-100 flex items-center justify-end">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleToggleRealizado(prov);
                            }}
                            className={`px-2.5 py-1 rounded-lg text-[10px] font-bold flex items-center gap-1 cursor-pointer ${
                              prov.realizado ? 'bg-slate-800 text-slate-300' : 'bg-emerald-600 text-white'
                            }`}
                          >
                            <Check className="w-3 h-3" />
                            <span>{prov.realizado ? 'Reabrir' : '✓ Marcar Recibido'}</span>
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Eventos del día seleccionado */}
              {(eventsByDate[selectedDateStr] || []).length === 0 ? (
                <p className="text-xs text-slate-500 italic py-2 text-center">
                  Sin labores agendadas en esta fecha. Tocá "+ Agendar" para cargar una labor o tratamiento.
                </p>
              ) : (
                <div className="space-y-2">
                  {(eventsByDate[selectedDateStr] || []).map((ev) => (
                    <div
                      key={ev.id}
                      onClick={() => setModalEventDetail(ev)}
                      className="p-3 rounded-xl bg-slate-50 border border-slate-200 shadow-xs cursor-pointer space-y-1.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span
                              className={`px-2 py-0.5 rounded text-[10px] font-extrabold ${getPillClasses(
                                ev.colorCategory,
                                ev.realizado
                              )}`}
                            >
                              {ev.badge || ev.colorCategory}
                            </span>
                            <span className="text-xs font-black text-slate-900 break-words">
                              {ev.title}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-600 font-medium mt-0.5 break-words">
                            {ev.rodeo} {ev.dosis ? `· ${ev.dosis}` : ''}
                          </p>
                          {ev.observaciones && (
                            <p className="text-[11px] text-slate-500 italic break-words mt-0.5">
                              {ev.observaciones}
                            </p>
                          )}
                        </div>
                        <span
                          className={`text-[10px] font-bold shrink-0 ${
                            ev.realizado ? 'text-emerald-800' : 'text-amber-900'
                          }`}
                        >
                          {ev.realizado ? '✓ Hecho' : 'Pendiente'}
                        </span>
                      </div>
                      {ev.source === 'sanidad' && (
                        <div className="pt-1.5 border-t border-slate-200 flex items-center justify-end">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleToggleRealizado(ev);
                            }}
                            className={`px-2.5 py-1 rounded-lg text-[10px] font-bold flex items-center gap-1 cursor-pointer ${
                              ev.realizado ? 'bg-slate-800 text-slate-300' : 'bg-emerald-600 text-white'
                            }`}
                          >
                            <Check className="w-3 h-3" />
                            <span>{ev.realizado ? 'Reabrir' : '✓ Marcar Realizado'}</span>
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
            </div>

            {/* PANEL DERECHO SPLIT-VIEW (lg:col-span-4): ALTO CONTRASTE CON 3 PESTAÑAS (DÍA / PRÓX. 14D / VENCIDAS) */}
            <div className="hidden md:flex lg:col-span-4 flex-col gap-3.5 bg-slate-50 border border-slate-200/90 rounded-2xl p-4">
              {/* Cabecera con contraste fuerte */}
              <div className="space-y-2.5 pb-3 border-b border-slate-200">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <span className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500 block">
                      Agenda Operativa
                    </span>
                    <h3 className="text-base font-black text-slate-900 leading-tight">
                      {selectedDateStr ? formatFechaAR(selectedDateStr) : 'Seleccioná un día'}
                    </h3>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleOpenNewEventOnDate(selectedDateStr || hoyStr)}
                    className="px-3 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-extrabold inline-flex items-center gap-1 cursor-pointer transition shrink-0 shadow-xs"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Agendar</span>
                  </button>
                </div>

                {/* 3 Pestañas compactas con contador numérico */}
                <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-slate-200/70">
                  <button
                    type="button"
                    onClick={() => setRightPanelTab('dia')}
                    className={`px-2 py-1.5 rounded-lg text-[11px] font-extrabold flex items-center justify-center gap-1 transition cursor-pointer ${
                      rightPanelTab === 'dia'
                        ? 'bg-white text-slate-900 shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <span>Día</span>
                    <span className="px-1.5 rounded-full text-[10px] bg-slate-100 text-slate-700 tabular-nums">
                      {eventosDiaSeleccionado.length}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setRightPanelTab('proximos')}
                    className={`px-2 py-1.5 rounded-lg text-[11px] font-extrabold flex items-center justify-center gap-1 transition cursor-pointer ${
                      rightPanelTab === 'proximos'
                        ? 'bg-white text-emerald-900 shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <span>Próx. 14d</span>
                    <span className="px-1.5 rounded-full text-[10px] bg-emerald-100 text-emerald-900 tabular-nums">
                      {proximos14d.length}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setRightPanelTab('vencidas')}
                    className={`px-2 py-1.5 rounded-lg text-[11px] font-extrabold flex items-center justify-center gap-1 transition cursor-pointer ${
                      rightPanelTab === 'vencidas'
                        ? 'bg-white text-rose-900 shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <span>Vencidas</span>
                    <span
                      className={`px-1.5 rounded-full text-[10px] tabular-nums ${
                        vencidasCuaderno.length > 0
                          ? 'bg-rose-600 text-white'
                          : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      {vencidasCuaderno.length}
                    </span>
                  </button>
                </div>

                {rightPanelTab === 'dia' && selectedDateStr && eventosDiaSeleccionado.length > 0 && (
                  <button
                    type="button"
                    onClick={() => handleExportDayIcs(selectedDateStr, eventosDiaSeleccionado)}
                    className="w-full px-2.5 py-1.5 rounded-xl bg-white hover:bg-emerald-50 text-emerald-900 border border-emerald-200 text-[11px] font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition"
                  >
                    <span>Exportar Día al Celular (.ics)</span>
                  </button>
                )}
              </div>

              {/* Renderizado unificado de tarjetas de alto contraste */}
              {(() => {
                const itemsToShow =
                  rightPanelTab === 'dia'
                    ? eventosDiaSeleccionado
                    : rightPanelTab === 'proximos'
                    ? proximos14d
                    : vencidasCuaderno;

                if (itemsToShow.length === 0) {
                  return (
                    <div className="p-4 rounded-xl bg-white border border-slate-200 text-center space-y-2.5">
                      <p className="text-xs font-semibold text-slate-600">
                        {rightPanelTab === 'dia'
                          ? 'Sin eventos cargados para este día.'
                          : rightPanelTab === 'proximos'
                          ? 'Sin eventos pendientes en los próximos 14 días.'
                          : 'Al día · No hay tareas vencidas.'}
                      </p>
                      {rightPanelTab === 'dia' && (
                        <div className="flex flex-wrap items-center justify-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleOpenNewEventOnDate(selectedDateStr || hoyStr)}
                            className="px-2.5 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-bold cursor-pointer"
                          >
                            + Crear tarea este día
                          </button>
                          <button
                            type="button"
                            onClick={() => setRightPanelTab('proximos')}
                            className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 text-[11px] font-bold cursor-pointer"
                          >
                            Ver próximos ({proximos14d.length})
                          </button>
                        </div>
                      )}
                    </div>
                  );
                }

                return (
                  <div className="space-y-2.5 max-h-[560px] overflow-y-auto pr-0.5">
                    {itemsToShow.map((ev) => {
                      const catKey =
                        ev.originTable === 'tareas_campo'
                          ? ev.tipo_registro || 'Infraestructura & Mantenimiento'
                          : 'Hitos';
                      const catSt = CALENDAR_CATEGORY_STYLES[catKey] || CALENDAR_CATEGORY_STYLES.Hitos;
                      const cd = getCountdownBadge(ev.date, ev.realizado);
                      const canToggle =
                        ev.source === 'sanidad' ||
                        ev.source === 'proveedor' ||
                        ev.originTable === 'tareas_campo' ||
                        ev.originTable === 'eventos_sanitarios';
                      const contextParts = [
                        ev.rodeo && ev.rodeo !== 'San José' ? ev.rodeo : null,
                        ev.producto || null,
                      ].filter(Boolean);

                      return (
                        <div
                          key={ev.id}
                          className={`p-3 rounded-xl bg-white border border-slate-200/90 border-l-4 ${catSt.borderL} shadow-2xs hover:shadow-sm transition space-y-2 ${
                            ev.realizado ? 'opacity-70' : ''
                          }`}
                        >
                          {/* Fila superior: chip categoría + cuenta regresiva */}
                          <div className="flex items-center justify-between gap-2 flex-wrap">
                            <span
                              className={`px-2 py-0.5 rounded-md text-[10px] font-extrabold border ${catSt.badge}`}
                            >
                              {catKey === 'Infraestructura & Mantenimiento' ? 'Infraestructura' : catKey}
                            </span>
                            <div className="flex items-center gap-1.5 shrink-0">
                              {rightPanelTab !== 'dia' && ev.date && (
                                <span className="text-[10px] font-bold text-slate-500 tabular-nums">
                                  {formatFechaAR(ev.date)}
                                </span>
                              )}
                              {cd && (
                                <span
                                  className={`px-1.5 py-0.5 rounded-md text-[9.5px] font-extrabold uppercase tracking-wide ${cd.cls}`}
                                >
                                  {cd.label}
                                </span>
                              )}
                            </div>
                          </div>

                          {/* Título legible + checkbox sincronizado */}
                          <div className="flex items-start gap-2.5">
                            {canToggle && (
                              <input
                                type="checkbox"
                                checked={Boolean(ev.realizado)}
                                onChange={() => handleToggleRealizado(ev)}
                                className="mt-0.5 w-4 h-4 rounded border-slate-300 text-emerald-700 cursor-pointer shrink-0"
                                title={ev.realizado ? 'Reabrir' : 'Marcar como completada'}
                              />
                            )}
                            <div className="min-w-0 flex-1">
                              <div
                                className={`text-sm font-semibold leading-snug break-words ${
                                  ev.realizado ? 'line-through text-slate-500' : 'text-slate-900'
                                }`}
                              >
                                {ev.title}
                              </div>
                              {contextParts.length > 0 && (
                                <div className="text-[11px] text-slate-600 mt-0.5">
                                  {contextParts.join(' · ')}
                                </div>
                              )}
                            </div>
                          </div>

                          {/* Pie sutil: Fijar / Abrir */}
                          <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-100">
                            {ev.originTable === 'tareas_campo' && ev.raw && !ev.agendar_calendario ? (
                              <button
                                type="button"
                                onClick={() => handleToggleFijarEnCalendario(ev.raw, true)}
                                className="text-[10.5px] font-bold text-emerald-800 hover:underline cursor-pointer"
                              >
                                Fijar en calendario
                              </button>
                            ) : (
                              <span />
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                if (ev.date) setSelectedDateStr(ev.date);
                                setModalEventDetail(ev);
                              }}
                              className="text-[11px] font-bold text-emerald-800 hover:text-emerald-950 hover:underline cursor-pointer"
                            >
                              Abrir →
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                );
              })()}
            </div>
          </div>
        </div>
      )}

      {/* MODO 2: 📋 TARJETAS EJECUTABLES CON FILTROS Y EXPORTACIÓN */}
      {viewMode === 'tarjetas' && (
        <div className="bg-white border border-slate-200/90 rounded-2xl shadow-sm overflow-hidden p-5 sm:p-6 space-y-5">
          {/* Barra de Filtros y Buscador */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-4 border-b border-slate-200">
            <div className="flex flex-wrap items-center gap-2">
              {/* Filtro Estado */}
              <div className="bg-slate-100 p-1 rounded-xl border border-slate-200 flex items-center gap-1 text-xs">
                <button
                  type="button"
                  onClick={() => setFilterEstado('TODOS')}
                  className={`px-3 py-1 rounded-lg font-bold transition cursor-pointer ${
                    filterEstado === 'TODOS'
                      ? 'bg-emerald-800 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Todos ({allAgendaEvents.length})
                </button>
                <button
                  type="button"
                  onClick={() => setFilterEstado('PENDIENTES')}
                  className={`px-3 py-1 rounded-lg font-bold transition cursor-pointer ${
                    filterEstado === 'PENDIENTES'
                      ? 'bg-emerald-800 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Pendientes ({allAgendaEvents.filter((e) => !e.realizado).length})
                </button>
                <button
                  type="button"
                  onClick={() => setFilterEstado('REALIZADOS')}
                  className={`px-3 py-1 rounded-lg font-bold transition cursor-pointer ${
                    filterEstado === 'REALIZADOS'
                      ? 'bg-emerald-800 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Realizados ({allAgendaEvents.filter((e) => e.realizado).length})
                </button>
              </div>

              {/* Filtro Tipo */}
              <select
                value={filterTipo}
                onChange={(e) => setFilterTipo(e.target.value)}
                className="bg-white border border-slate-200 text-slate-800 text-xs font-bold px-3 py-1.5 rounded-xl focus:outline-none focus:border-emerald-600 cursor-pointer"
              >
                <option value="TODOS">Todos los Protocolos Sanitarios</option>
                {TIPOS_EVENTO.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>

            {/* Buscador */}
            <div className="relative w-full md:w-72">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Buscar vacuna, rodeo, lote..."
                className="w-full pl-8 pr-3 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:border-emerald-600 transition"
              />
            </div>
          </div>

          {/* Listado de Tarjetas Compactas y Uniformes (Pendientes/Vencidos primero, Realizados abajo sin tachar) */}
          {eventosFiltradosList.length === 0 ? (
            <div className="p-12 text-center text-slate-600 italic">
              No hay protocolos ni eventos registrados para los filtros seleccionados.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {[...eventosFiltradosList]
                .sort((a, b) => {
                  const aDone = a.realizado ? 1 : 0;
                  const bDone = b.realizado ? 1 : 0;
                  if (aDone !== bDone) return aDone - bDone;
                  return String(a.date || '').localeCompare(String(b.date || ''));
                })
                .map((item) => {
                  const todayStr = fechaOperacion || new Date().toISOString().slice(0, 10);
                  const isOverdue = !item.realizado && item.date && item.date < todayStr;
                  const isSiembra =
                    item.source === 'siembra' ||
                    item.originTable === 'labores_siembras' ||
                    String(item.tipo || '').toLowerCase().includes('siembra');

                  const leftBorderCls = item.realizado
                    ? 'border-l-slate-300'
                    : isOverdue
                    ? 'border-l-rose-500'
                    : isSiembra
                    ? 'border-l-emerald-600'
                    : 'border-l-amber-500';

                  const siembraRaw = item.raw || {};
                  const displayTitle = isSiembra
                    ? item.title ||
                      [siembraRaw.labor || 'Siembra', siembraRaw.cultivo, siembraRaw.potrero_numero ? `Lote P${siembraRaw.potrero_numero}` : null]
                        .filter(Boolean)
                        .join(' · ')
                    : item.title || item.raw?.nombre_protocolo || item.raw?.titulo || 'Evento';

                  const subInfo = isSiembra
                    ? [
                        siembraRaw.potrero_numero ? `Lote P${siembraRaw.potrero_numero}` : item.rodeo || null,
                        siembraRaw.cultivo || null,
                        siembraRaw.superficie_ha ? `${siembraRaw.superficie_ha} ha` : null,
                      ]
                        .filter(Boolean)
                        .join(' · ') || item.badge || 'Siembra / Labor'
                    : [
                        item.rodeo || item.categoria || null,
                        item.producto ? `${item.producto}${item.dosis ? ` · ${item.dosis}` : ''}` : null,
                      ]
                        .filter(Boolean)
                        .join(' · ') || item.badge || item.tipo;

                  return (
                    <div
                      key={item.id}
                      onClick={() => setModalEventDetail(item)}
                      className={`h-full p-3.5 rounded-xl border border-l-4 transition flex flex-col justify-between gap-1.5 cursor-pointer ${leftBorderCls} ${
                        item.realizado
                          ? 'bg-slate-50/80 border-slate-200 opacity-75 hover:opacity-100'
                          : 'bg-white border-slate-200/95 hover:border-emerald-600'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <h3 className="text-sm font-bold leading-snug line-clamp-1 text-slate-950">
                          {displayTitle}
                        </h3>
                        {isSiembra ? (
                          <span className="text-[11px] font-bold px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-800 border border-emerald-200 whitespace-nowrap shrink-0 tabular-nums">
                            {formatFechaAR(item.date)}
                          </span>
                        ) : (
                          <span
                            className={`text-xs font-mono font-bold whitespace-nowrap shrink-0 tabular-nums ${
                              isOverdue ? 'text-rose-700' : 'text-slate-700'
                            }`}
                          >
                            {formatFechaAR(item.date)}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-xs text-slate-700 truncate font-medium">
                          {subInfo}
                        </p>
                        {item.realizado ? (
                          <span className="text-[10px] font-bold text-emerald-800 bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-200 shrink-0">
                            ✓ Realizado
                          </span>
                        ) : isOverdue ? (
                          <span className="text-[10px] font-bold text-rose-700 bg-rose-50 px-1.5 py-0.5 rounded border border-rose-200 shrink-0">
                            Vencido
                          </span>
                        ) : null}
                      </div>
                    </div>
                  );
                })}
            </div>
          )}
        </div>
      )}

      {/* MODO 3: ◫ MIXTA (Calendario Cron/Notion a la izquierda + Detalle del Día a la derecha) */}
      {viewMode === 'mixta' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
          {/* Columna Izquierda: Calendario Mensual con Contraste Temporal */}
          <div className="xl:col-span-8 bg-white border border-slate-200/90 rounded-2xl shadow-[0_2px_12px_-3px_rgba(15,23,42,0.08)] p-4 sm:p-5 space-y-3">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handlePrevMonth}
                  className="p-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <h2 className="text-base font-black text-slate-900">
                  {MESES[currentMonth]} {currentYear}
                </h2>
                <button
                  type="button"
                  onClick={handleNextMonth}
                  className="p-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>

              <button
                type="button"
                onClick={handleGoToday}
                className="px-2.5 py-1 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-xs font-bold border border-emerald-200 cursor-pointer"
              >
                Hoy
              </button>
            </div>

            {/* Días semana */}
            <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-bold bg-slate-100 border-y border-slate-200 text-slate-700 py-1.5 rounded-lg">
              {DIAS_SEMANA_CORTOS.map((d) => (
                <div key={d}>{d}</div>
              ))}
            </div>

            {/* Grilla compacta luminosa */}
            <div className="grid grid-cols-7 gap-1">
              {calendarCells.map((cell, idx) => {
                const isToday = cell.dateStr === hoyStr;
                const isSelected = cell.dateStr === selectedDateStr;
                const isWeekend = idx % 7 === 5 || idx % 7 === 6;
                const isPast = cell.isCurrentMonth && cell.dateStr < hoyStr;

                return (
                  <div
                    key={idx}
                    onClick={() => setSelectedDateStr(cell.dateStr)}
                    className={`min-h-[70px] sm:min-h-[82px] p-1 rounded-lg border flex flex-col justify-between transition cursor-pointer ${
                      isToday
                        ? 'ring-2 ring-inset ring-emerald-600 border-emerald-600 bg-emerald-50/60'
                        : isSelected
                        ? 'bg-slate-900/[0.03] ring-2 ring-inset ring-slate-900 border-slate-900'
                        : !cell.isCurrentMonth
                        ? 'bg-slate-100/40 border-slate-100 text-slate-400'
                        : isPast
                        ? 'bg-slate-50/80 border-slate-200/80 text-slate-400 hover:border-slate-300'
                        : cell.events.length > 0
                        ? 'bg-emerald-50/40 border-emerald-200/80 text-slate-800 hover:border-emerald-400'
                        : isWeekend
                        ? 'bg-slate-100/90 border-slate-200 text-slate-800 hover:border-emerald-400'
                        : 'bg-white border-slate-200 text-slate-800 hover:border-emerald-400'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span
                        className={`text-[11px] font-bold flex items-center justify-center ${
                          isToday
                            ? 'bg-emerald-700 text-white rounded-full px-2 py-0.5 font-black'
                            : isSelected
                            ? 'w-5 h-5 rounded-md bg-emerald-100 text-emerald-900 font-black'
                            : cell.isCurrentMonth
                            ? 'w-5 h-5 rounded-md text-slate-800'
                            : 'w-5 h-5 rounded-md text-slate-400'
                        }`}
                      >
                        {cell.dayNumber}
                      </span>
                    </div>

                    <div className="space-y-0.5 mt-0.5 overflow-hidden">
                      {cell.events.slice(0, 2).map((ev) => (
                        <div
                          key={ev.id}
                          className={`px-1 py-0.2 rounded text-[9px] font-bold truncate flex items-center justify-between ${getPillClasses(
                            ev.colorCategory,
                            ev.realizado
                          )}`}
                        >
                          <span className="truncate">{ev.title}</span>
                          {ev.realizado && <span>✓</span>}
                        </div>
                      ))}
                      {cell.events.length > 2 && (
                        <span className="text-[8.5px] font-bold text-slate-600 block text-center">
                          +{cell.events.length - 2}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Columna Derecha: Agenda del Día limpia */}
          <div className="xl:col-span-4 bg-white border border-slate-200/90 rounded-2xl shadow-[0_2px_12px_-3px_rgba(15,23,42,0.08)] p-4 sm:p-5 space-y-3">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <div>
                <span className="text-[10px] font-bold uppercase text-slate-600 block">
                  Agenda del Día
                </span>
                <h3 className="text-base font-black text-slate-900 flex items-center gap-2">
                  <Calendar className="w-4 h-4 text-emerald-700" />
                  <span>{formatFechaAR(selectedDateStr)}</span>
                </h3>
              </div>

              <button
                type="button"
                onClick={() => handleOpenNewEventOnDate(selectedDateStr)}
                className="px-2.5 py-1.5 rounded-xl bg-emerald-800 hover:bg-emerald-900 text-white text-xs font-bold flex items-center gap-1 cursor-pointer transition shadow-xs"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Agregar</span>
              </button>
            </div>

            {/* Lista de eventos del día */}
            <div className="space-y-2.5 max-h-[540px] overflow-y-auto pr-1">
              {eventosDiaSeleccionado.length === 0 ? (
                <div className="p-6 text-center border border-dashed border-slate-300 rounded-xl space-y-2 bg-slate-50/50">
                  <CalendarDays className="w-7 h-7 text-slate-500 mx-auto" />
                  <p className="text-xs text-slate-600 font-medium">
                    No hay eventos agendados para el {formatFechaAR(selectedDateStr)}.
                  </p>
                  <button
                    type="button"
                    onClick={() => handleOpenNewEventOnDate(selectedDateStr)}
                    className="text-xs font-bold text-emerald-800 hover:underline cursor-pointer"
                  >
                    + Agendar tratamiento o labor en esta fecha
                  </button>
                </div>
              ) : (
                eventosDiaSeleccionado.map((item) => {
                  const lineaSecundaria = [
                    item.rodeo || item.categoria || null,
                    item.producto ? `${item.producto}${item.dosis ? ` (${item.dosis})` : ''}` : null,
                  ]
                    .filter(Boolean)
                    .join(' · ');
                  return (
                    <div
                      key={item.id}
                      onClick={() => setModalEventDetail(item)}
                      className={`p-3 rounded-xl border transition cursor-pointer space-y-1 ${
                        item.realizado
                          ? 'bg-slate-50 border-slate-200'
                          : 'bg-white border-slate-300/80 hover:border-emerald-500'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`text-[9.5px] font-black uppercase px-2 py-0.5 rounded border ${
                            item.colorCategory === 'amber'
                              ? 'bg-amber-100 text-amber-900 border-amber-300'
                              : item.colorCategory === 'emerald'
                              ? 'bg-emerald-100 text-emerald-900 border-emerald-300'
                              : item.colorCategory === 'cyan'
                              ? 'bg-sky-100 text-sky-900 border-sky-300'
                              : item.colorCategory === 'orange'
                              ? 'bg-orange-100 text-orange-900 border-orange-300'
                              : 'bg-purple-100 text-purple-900 border-purple-300'
                          }`}
                        >
                          {item.badge || item.tipo}
                        </span>

                        {item.realizado && (
                          <span className="text-[10px] font-bold text-emerald-800 bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-200">
                            ✓ Realizado
                          </span>
                        )}
                      </div>

                      <h4 className="text-sm font-bold text-slate-900 tracking-tight">{item.title}</h4>

                      {lineaSecundaria && (
                        <p className="text-xs text-slate-600 truncate">{lineaSecundaria}</p>
                      )}
                    </div>
                  );
                })
              )}
            </div>

            <div className="pt-2.5 border-t border-slate-200 text-xs font-semibold text-slate-700 flex items-center justify-between">
              <span>{MESES[currentMonth]} {currentYear}</span>
              <span>{eventosMesActual.length} eventos en total</span>
            </div>
          </div>
        </div>
      )}

      {/* MODO 4: PLAN SANITARIO BASE (ANUAL) — AGRUPADO POR MES CON TIMELINE Y FILTROS */}
      {viewMode === 'plan_base' && (() => {
        const MESES_CORTO = ['ENE', 'FEB', 'MAR', 'ABR', 'MAY', 'JUN', 'JUL', 'AGO', 'SEP', 'OCT', 'NOV', 'DIC'];
        const MESES_LARGOS = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
        const hoyYm = hoyStr.slice(0, 7);
        const hoyMesIdx = parseInt(hoyStr.slice(5, 7), 10) - 1;
        const hoyAnio = hoyStr.slice(0, 4);
        const hoyMesLabel = `${MESES_LARGOS[hoyMesIdx] || ''} ${hoyAnio}`.trim();

        const getPlanCatMeta = (tipoRaw) => {
          const t = String(tipoRaw || '').toLowerCase();
          if (t.includes('antiparasit') || t.includes('mineral')) {
            return {
              key: 'Antiparasitario / Mineral',
              borderL: 'border-l-teal-600',
              dayCls: 'bg-teal-50 text-teal-900 border-teal-200',
              badgeCls: 'bg-teal-50 text-teal-900 border-teal-200',
            };
          }
          if (t.includes('reprod') || t.includes('tacto') || t.includes('servicio') || t.includes('destete')) {
            return {
              key: 'Manejo Reproductivo',
              borderL: 'border-l-sky-600',
              dayCls: 'bg-sky-50 text-sky-900 border-sky-200',
              badgeCls: 'bg-sky-50 text-sky-900 border-sky-200',
            };
          }
          if (t.includes('manejo') || t.includes('general')) {
            return {
              key: 'Manejo General',
              borderL: 'border-l-violet-600',
              dayCls: 'bg-violet-50 text-violet-900 border-violet-200',
              badgeCls: 'bg-violet-50 text-violet-900 border-violet-200',
            };
          }
          return {
            key: 'Vacunación',
            borderL: 'border-l-amber-500',
            dayCls: 'bg-amber-50 text-amber-900 border-amber-200',
            badgeCls: 'bg-amber-50 text-amber-900 border-amber-200',
          };
        };

        const enrichedAll = [...CRONOGRAMA_SAN_JOSE_2026]
          .sort((a, b) => String(a.fecha_programada || '').localeCompare(String(b.fecha_programada || '')))
          .map((ev, idx) => {
            const titulo = ev.nombre_protocolo || ev.titulo || ev.nombre || 'Protocolo Sanitario';
            const producto = ev.producto_sugerido || ev.producto || '';
            const dosis = ev.dosis_via || ev.dosis || '';
            const rodeoDestino = ev.rodeo_aplicado || ev.categoria_destino || 'Todos los rodeos';
            const matchEnAgenda = (eventosSanitarios || []).find(
              (s) =>
                String(s.nombre_protocolo || s.titulo || '').toLowerCase() === String(titulo).toLowerCase() &&
                String(s.fecha_programada || '').slice(0, 10) === String(ev.fecha_programada || '').slice(0, 10)
            );
            const realizado = Boolean(
              matchEnAgenda?.realizado || matchEnAgenda?.estado === 'Realizado' || ev.realizado
            );
            const iso = String(ev.fecha_programada || '').slice(0, 10);
            const ym = iso.length >= 7 ? iso.slice(0, 7) : '0000-00';
            const mesIdx = iso.length >= 7 ? parseInt(iso.slice(5, 7), 10) - 1 : -1;
            const anio = iso.length >= 4 ? iso.slice(0, 4) : '';
            const dia = iso.length >= 10 ? iso.slice(8, 10) : '--';
            const mesCorto = MESES_CORTO[mesIdx] || '---';
            const mesNombre = MESES_LARGOS[mesIdx] || 'Sin fecha';
            const catMeta = getPlanCatMeta(ev.tipo);
            const prodDosis = producto ? `${producto}${dosis ? ` · ${dosis}` : ''}` : dosis;
            const epocaStr = String(ev.mes_epoca || '').trim();
            const esVentanaMultiMes = /[–\-/]/.test(epocaStr);

            return {
              ev,
              idx,
              titulo,
              producto,
              dosis,
              prodDosis,
              rodeoDestino,
              matchEnAgenda,
              realizado,
              iso,
              ym,
              mesCorto,
              mesNombre,
              anio,
              dia,
              catMeta,
              epocaStr,
              esVentanaMultiMes,
            };
          });

        const totalAnual = enrichedAll.length;
        const realizadosAnual = enrichedAll.filter((x) => x.realizado).length;
        const pctAnual = totalAnual > 0 ? Math.round((realizadosAnual / totalAnual) * 100) : 0;

        // Grupos completos (para la tira horizontal de salto rápido)
        const monthMapAll = new Map();
        enrichedAll.forEach((item) => {
          if (!monthMapAll.has(item.ym)) {
            monthMapAll.set(item.ym, {
              ym: item.ym,
              mesCorto: item.mesCorto,
              mesNombre: item.mesNombre,
              anio: item.anio,
              total: 0,
              realizados: 0,
            });
          }
          const g = monthMapAll.get(item.ym);
          g.total += 1;
          if (item.realizado) g.realizados += 1;
        });
        const allMonthChips = Array.from(monthMapAll.values()).sort((a, b) => a.ym.localeCompare(b.ym));

        // Aplicar filtros rápidos
        const filteredItems = enrichedAll.filter((item) => {
          if (planBaseEstado === 'PENDIENTES' && item.realizado) return false;
          if (planBaseEstado === 'REALIZADOS' && !item.realizado) return false;
          if (planBaseCategoria !== 'TODAS' && item.catMeta.key !== planBaseCategoria) return false;
          return true;
        });

        const groupMap = new Map();
        filteredItems.forEach((item) => {
          if (!groupMap.has(item.ym)) {
            groupMap.set(item.ym, {
              ym: item.ym,
              mesCorto: item.mesCorto,
              mesNombre: item.mesNombre,
              anio: item.anio,
              items: [],
            });
          }
          groupMap.get(item.ym).items.push(item);
        });
        const groups = Array.from(groupMap.values()).sort((a, b) => a.ym.localeCompare(b.ym));
        const hasCurrentMonthGroup = groups.some((g) => g.ym === hoyYm);
        const allDoneMonthsCollapsed =
          groups.some((g) => g.items.every((i) => i.realizado)) &&
          groups
            .filter((g) => g.items.every((i) => i.realizado))
            .every((g) => Boolean(planBaseCollapsedMonths[g.ym]));

        return (
          <div className="bg-white border border-slate-300/80 rounded-2xl shadow-sm overflow-hidden p-4 sm:p-6 space-y-5">
            {/* Cabecera principal + botón Sincronizar */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-200">
              <div className="min-w-0">
                <h2 className="text-base font-black text-slate-900">
                  Plan Sanitario Base (Anual) — Establecimiento San José
                </h2>
                <p className="text-xs text-slate-600 mt-0.5">
                  Calendario estructural de sanidad y manejo reproductivo del rodeo de cría y recría.
                </p>
              </div>
              <button
                type="button"
                onClick={handleRestablecerCronograma}
                className="px-3 py-2 rounded-xl bg-white hover:bg-slate-50 text-slate-800 border border-slate-300 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition shrink-0 w-full sm:w-auto"
              >
                <RefreshCw className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                <span>Sincronizar Plan Base en Agenda</span>
              </button>
            </div>

            {/* Progreso anual + Tira horizontal de meses + Filtros rápidos */}
            <div className="space-y-3">
              {/* Barra de progreso anual */}
              <div className="flex items-center justify-between gap-3 text-xs">
                <span className="font-bold text-slate-700">
                  Progreso anual: <strong className="text-emerald-800 tabular-nums">{realizadosAnual} / {totalAnual} realizados</strong>
                </span>
                <span className="font-black text-emerald-800 tabular-nums">{pctAnual}%</span>
              </div>
              <div className="w-full h-2 rounded-full bg-slate-100 overflow-hidden">
                <div
                  className="h-full bg-emerald-600 rounded-full transition-all duration-300"
                  style={{ width: `${pctAnual}%` }}
                />
              </div>

              {/* Tira horizontal de meses (salto rápido con scroll suave en móvil) */}
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                {allMonthChips.map((mc) => {
                  const todoHecho = mc.realizados === mc.total;
                  const esHoy = mc.ym === hoyYm;
                  return (
                    <button
                      key={mc.ym}
                      type="button"
                      onClick={() => {
                        setPlanBaseCollapsedMonths((prev) => ({ ...prev, [mc.ym]: false }));
                        const el = document.getElementById(`plan-base-mes-${mc.ym}`);
                        if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
                      }}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-extrabold border inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition ${
                        esHoy
                          ? 'bg-emerald-50 text-emerald-900 border-emerald-400'
                          : 'bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-200'
                      }`}
                      title={`${mc.mesNombre} ${mc.anio}: ${mc.realizados}/${mc.total} realizados`}
                    >
                      <span
                        className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                          todoHecho ? 'bg-emerald-600' : 'bg-amber-500'
                        }`}
                      />
                      <span>{mc.mesCorto}</span>
                      {mc.anio !== hoyAnio && (
                        <span className="text-[9.5px] text-slate-500">{mc.anio.slice(-2)}</span>
                      )}
                    </button>
                  );
                })}
              </div>

              {/* Filtros rápidos: Estado + Categoría + Colapsar realizados */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  {[
                    { id: 'TODOS', label: 'Todos' },
                    { id: 'PENDIENTES', label: 'Pendientes' },
                    { id: 'REALIZADOS', label: 'Realizados' },
                  ].map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => setPlanBaseEstado(st.id)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition cursor-pointer ${
                        planBaseEstado === st.id
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      {st.label}
                    </button>
                  ))}

                  <select
                    value={planBaseCategoria}
                    onChange={(e) => setPlanBaseCategoria(e.target.value)}
                    className="px-2.5 py-1 rounded-lg text-[11px] font-bold border border-slate-200 bg-white text-slate-700 cursor-pointer"
                  >
                    <option value="TODAS">Todas las categorías</option>
                    <option value="Vacunación">Vacunación</option>
                    <option value="Manejo Reproductivo">Manejo Reproductivo</option>
                    <option value="Antiparasitario / Mineral">Antiparasitario / Mineral</option>
                    <option value="Manejo General">Manejo General</option>
                  </select>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    const next = { ...planBaseCollapsedMonths };
                    groups
                      .filter((g) => g.items.every((i) => i.realizado))
                      .forEach((g) => {
                        next[g.ym] = !allDoneMonthsCollapsed;
                      });
                    setPlanBaseCollapsedMonths(next);
                  }}
                  className="px-2.5 py-1 rounded-lg text-[11px] font-bold border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 cursor-pointer transition"
                >
                  {allDoneMonthsCollapsed ? 'Expandir realizados' : 'Colapsar realizados'}
                </button>
              </div>
            </div>

            {/* Bloques dinámicos agrupados por Mes + Año */}
            {groups.length === 0 ? (
              <div className="p-6 rounded-xl bg-slate-50 border border-slate-200 text-center text-xs font-semibold text-slate-500">
                No hay protocolos que coincidan con los filtros seleccionados.
              </div>
            ) : (
              <div className="space-y-5">
                {groups.map((grp, gIdx) => {
                  const totalMes = grp.items.length;
                  const hechosMes = grp.items.filter((i) => i.realizado).length;
                  const pendMes = totalMes - hechosMes;
                  const esMesActual = grp.ym === hoyYm;
                  const isCollapsed = Boolean(planBaseCollapsedMonths[grp.ym]);

                  // Insertar línea divisoria "— Hoy: Diciembre 2026 —" entre el último mes pasado y el próximo futuro
                  const prevGrp = gIdx > 0 ? groups[gIdx - 1] : null;
                  const showHoyDividerBefore =
                    !hasCurrentMonthGroup &&
                    grp.ym > hoyYm &&
                    (!prevGrp || prevGrp.ym < hoyYm);

                  return (
                    <React.Fragment key={grp.ym}>
                      {showHoyDividerBefore && (
                        <div className="flex items-center gap-3 py-1">
                          <div className="h-px flex-1 bg-emerald-300" />
                          <span className="px-3 py-0.5 rounded-full bg-emerald-50 border border-emerald-300 text-emerald-900 text-[11px] font-extrabold tracking-wide">
                            — Hoy: {hoyMesLabel} —
                          </span>
                          <div className="h-px flex-1 bg-emerald-300" />
                        </div>
                      )}

                      <section
                        id={`plan-base-mes-${grp.ym}`}
                        className={`space-y-2.5 scroll-mt-20 ${
                          esMesActual ? 'p-3.5 rounded-2xl bg-emerald-50/35 border border-emerald-200' : ''
                        }`}
                      >
                        {/* Encabezado de sección por mes */}
                        <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-slate-200/90">
                          <div className="flex items-center gap-2 flex-wrap min-w-0">
                            <h3 className="text-sm font-bold uppercase tracking-wide text-slate-800">
                              {grp.mesNombre} {grp.anio}
                            </h3>
                            {esMesActual && (
                              <span className="px-2 py-0.5 rounded-full bg-emerald-600 text-white text-[10px] font-extrabold">
                                Mes actual
                              </span>
                            )}
                            <span className="text-[11px] font-semibold text-slate-500 tabular-nums">
                              {totalMes === 1 ? '1 hito' : `${totalMes} hitos`} · {hechosMes}/{totalMes} realizados
                            </span>
                            {pendMes > 0 && (
                              <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-200 text-[10px] font-extrabold tabular-nums">
                                {pendMes === 1 ? '1 pendiente' : `${pendMes} pendientes`}
                              </span>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              setPlanBaseCollapsedMonths((prev) => ({
                                ...prev,
                                [grp.ym]: !prev[grp.ym],
                              }))
                            }
                            className="px-2 py-0.5 rounded-lg text-[11px] font-bold text-slate-500 hover:text-slate-900 hover:bg-slate-100 cursor-pointer transition shrink-0"
                          >
                            {isCollapsed ? 'Expandir ▸' : 'Ocultar ▾'}
                          </button>
                        </div>

                        {/* Tarjetas del mes: 1 columna si hay 1 evento, 2 columnas si hay 2+ */}
                        {!isCollapsed && (
                          <div
                            className={
                              totalMes === 1
                                ? 'grid grid-cols-1 gap-3'
                                : 'grid grid-cols-1 md:grid-cols-2 gap-3'
                            }
                          >
                            {grp.items.map((item) => {
                              const { ev, titulo, prodDosis, rodeoDestino, matchEnAgenda, realizado, dia, mesCorto, catMeta, epocaStr, esVentanaMultiMes } = item;
                              return (
                                <div
                                  key={`${titulo}-${item.idx}`}
                                  onClick={() => {
                                    if (matchEnAgenda) {
                                      setModalEventDetail({
                                        id: `sanidad-${matchEnAgenda.id}`,
                                        source: 'sanidad',
                                        originTable: 'eventos_sanitarios',
                                        raw: matchEnAgenda,
                                        title: matchEnAgenda.nombre_protocolo || matchEnAgenda.titulo || titulo,
                                        date: matchEnAgenda.fecha_programada,
                                        tipo: matchEnAgenda.tipo,
                                        producto: matchEnAgenda.producto_sugerido || matchEnAgenda.producto,
                                        dosis: matchEnAgenda.dosis_via || matchEnAgenda.dosis,
                                        rodeo: matchEnAgenda.rodeo_aplicado,
                                        categoria: matchEnAgenda.categoria_destino,
                                        observaciones: matchEnAgenda.observaciones,
                                        realizado,
                                      });
                                    } else {
                                      handleOpenNewEventOnDate(ev.fecha_programada);
                                    }
                                  }}
                                  className={`p-3.5 rounded-xl border border-l-4 transition cursor-pointer flex items-start gap-3 ${catMeta.borderL} ${
                                    realizado
                                      ? 'bg-slate-50/80 border-slate-200 hover:border-slate-300'
                                      : 'bg-white border-slate-200/95 hover:border-emerald-600'
                                  }`}
                                >
                                  {/* Badge compacto con número de día */}
                                  <div
                                    className={`w-11 h-11 rounded-xl flex flex-col items-center justify-center shrink-0 border leading-none ${catMeta.dayCls}`}
                                  >
                                    <span className="text-sm font-black tabular-nums">{dia}</span>
                                    <span className="text-[9px] font-bold tracking-wider opacity-80 mt-0.5">
                                      {mesCorto}
                                    </span>
                                  </div>

                                  <div className="min-w-0 flex-1 space-y-1">
                                    <div className="flex items-start justify-between gap-2">
                                      <h4 className="text-slate-950 font-bold text-sm sm:text-base leading-snug">
                                        {titulo}
                                      </h4>
                                      <span className="text-xs font-mono font-bold text-slate-700 whitespace-nowrap shrink-0 tabular-nums">
                                        {formatFechaAR(ev.fecha_programada)}
                                      </span>
                                    </div>
                                    <p className="text-slate-700 text-xs sm:text-sm leading-snug">
                                      <span className="font-semibold text-slate-900">{rodeoDestino}</span>
                                      {prodDosis ? ` · ${prodDosis}` : ''}
                                    </p>
                                    <div className="flex items-center justify-between gap-2 pt-0.5 flex-wrap">
                                      {esVentanaMultiMes ? (
                                        <span className="text-[11px] font-semibold text-slate-600">
                                          {epocaStr.toLowerCase().startsWith('ventana') ? epocaStr : `Ventana: ${epocaStr}`}
                                        </span>
                                      ) : (
                                        <span />
                                      )}
                                      <div className="flex items-center gap-1.5 ml-auto">
                                        {realizado && (
                                          <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200">
                                            ✓ Realizado
                                          </span>
                                        )}
                                        <span
                                          className={`text-[10px] font-bold px-2 py-0.5 rounded border shrink-0 ${catMeta.badgeCls}`}
                                        >
                                          {ev.tipo || catMeta.key}
                                        </span>
                                      </div>
                                    </div>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </section>
                    </React.Fragment>
                  );
                })}
                {/* Si todos los grupos son anteriores a hoy y no hubo grupo del mes actual, mostrar marca Hoy al final */}
                {!hasCurrentMonthGroup && groups.length > 0 && groups[groups.length - 1].ym < hoyYm && (
                  <div className="flex items-center gap-3 pt-1">
                    <div className="h-px flex-1 bg-emerald-300" />
                    <span className="px-3 py-0.5 rounded-full bg-emerald-50 border border-emerald-300 text-emerald-900 text-[11px] font-extrabold tracking-wide">
                      — Hoy: {hoyMesLabel} —
                    </span>
                    <div className="h-px flex-1 bg-emerald-300" />
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })()}

      {/* ========================================================================= */}
      {/* MODAL 1: DETALLE Y EJECUCIÓN DE PROTOCOLO SANITARIO                       */}
      {/* FICHA DE VISTA RÁPIDA IN-PLACE PARA TAREAS DEL CUADERNO EN CALENDARIO */}
      {modalEventDetail && modalEventDetail.originTable === 'tareas_campo' && modalEventDetail.raw && (
        <TareaQuickViewModal
          tarea={modalEventDetail.raw}
          potreros={potreros}
          fechaOperacion={fechaOperacion}
          onClose={() => setModalEventDetail(null)}
          onRefresh={onRefresh}
          notify={notify}
        />
      )}

      {/* ========================================================================= */}
      {modalEventDetail && !(modalEventDetail.originTable === 'tareas_campo' && modalEventDetail.raw) && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl max-w-lg w-full shadow-2xl overflow-hidden text-slate-900">
            {/* Cabecera Oscura Unificada (estilo Ficha de Lectura) */}
            <div className="bg-slate-900 text-white px-5 py-4 flex items-start justify-between gap-3">
              <div className="space-y-1.5 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded-md bg-white/15 text-emerald-300 border border-white/15">
                    {modalEventDetail.badge || modalEventDetail.tipo}
                  </span>
                  <span className="text-xs font-mono font-bold text-slate-300">
                    {formatFechaAR(modalEventDetail.date)}
                  </span>
                </div>
                <h3 className="text-lg font-black text-white leading-snug">{modalEventDetail.title}</h3>
                {modalEventDetail.mes_epoca && (
                  <p className="text-[11px] text-slate-400">{modalEventDetail.mes_epoca}</p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setModalEventDetail(null)}
                aria-label="Cerrar"
                title="Cerrar (Esc)"
                className="w-9 h-9 flex items-center justify-center rounded-full bg-white/10 hover:bg-white/20 text-slate-200 hover:text-white transition cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 sm:p-6 space-y-4">

            <div className="bg-slate-50 p-3.5 rounded-xl border border-slate-200 space-y-2 text-xs">
              {modalEventDetail.source === 'siembra' ? (
                <>
                  <div className="flex justify-between items-center">
                    <span className="text-slate-500">Cultivo / Especie:</span>
                    <span className="font-bold text-cyan-800 text-right">
                      {modalEventDetail.raw?.cultivo_variedad || modalEventDetail.producto || 'Pastura / Verdeleo'}
                    </span>
                  </div>
                  <div className="flex justify-between items-center">
                    <span className="text-slate-500">Campaña:</span>
                    <span className="font-mono text-slate-800 font-bold">
                      {modalEventDetail.raw?.campana || modalEventDetail.dosis || '2026/2027'}
                    </span>
                  </div>
                  <div className="flex justify-between items-center">
                    <span className="text-slate-500">Superficie (ha):</span>
                    <span className="font-bold text-slate-900 tabular-nums">
                      {(Number(modalEventDetail.raw?.ha_sembradas || modalEventDetail.raw?.hectareas) || 0).toFixed(1)} ha
                    </span>
                  </div>
                  <div className="flex justify-between items-center">
                    <span className="text-slate-500">Potrero:</span>
                    <span className="font-bold text-emerald-800">
                      {modalEventDetail.raw?.potrero_numero ? `Potrero #${modalEventDetail.raw.potrero_numero}` : (modalEventDetail.rodeo || 'General')}
                    </span>
                  </div>
                  <div className="flex justify-between border-t border-slate-200 pt-2 items-center">
                    <span className="text-slate-500">Estado Actual:</span>
                    <span className={`font-bold ${modalEventDetail.realizado ? 'text-emerald-700' : 'text-amber-700'}`}>
                      {modalEventDetail.raw?.estado || (modalEventDetail.realizado ? '✓ Cumplido / Sembrado' : 'Pendiente')}
                    </span>
                  </div>
                </>
              ) : modalEventDetail.source === 'tarea' ? (
                <>
                  <div className="flex justify-between items-center">
                    <span className="text-slate-500">Prioridad:</span>
                    <span className={`font-extrabold px-2 py-0.5 rounded text-[10px] ${
                      (modalEventDetail.raw?.prioridad === 'Urgente' || modalEventDetail.raw?.prioridad === 'Alta')
                        ? 'bg-rose-50 text-rose-800 border border-rose-200'
                        : 'bg-purple-50 text-purple-800 border border-purple-200'
                    }`}>
                      {modalEventDetail.raw?.prioridad || 'Media'}
                    </span>
                  </div>
                  <div className="flex justify-between items-center">
                    <span className="text-slate-500">Infraestructura / Ubicación:</span>
                    <span className="font-semibold text-slate-800 text-right">
                      {modalEventDetail.raw?.infraestructura_nombre
                        ? `${modalEventDetail.raw.infraestructura_nombre}${modalEventDetail.raw.potrero_numero ? ` (P#${modalEventDetail.raw.potrero_numero})` : ''}`
                        : modalEventDetail.raw?.potrero_numero
                        ? `Potrero #${modalEventDetail.raw.potrero_numero}`
                        : 'San José (General)'}
                    </span>
                  </div>
                  {modalEventDetail.raw?.responsable && (
                    <div className="flex justify-between items-center">
                      <span className="text-slate-500">Responsable / Asignado:</span>
                      <span className="font-medium text-slate-700">{modalEventDetail.raw.responsable}</span>
                    </div>
                  )}
                  <div className="flex justify-between border-t border-slate-200 pt-2 items-center">
                    <span className="text-slate-500">Estado Actual:</span>
                    <span className={`font-bold ${modalEventDetail.realizado ? 'text-emerald-700' : 'text-purple-700'}`}>
                      {modalEventDetail.raw?.estado || (modalEventDetail.realizado ? '✓ Tarea Completada' : 'Pendiente de ejecución')}
                    </span>
                  </div>
                </>
              ) : modalEventDetail.source === 'proveedor' ? (
                <>
                  <div className="flex justify-between items-center">
                    <span className="text-slate-500">Proveedor / Servicio:</span>
                    <span className="font-bold text-amber-800 text-right">
                      {modalEventDetail.raw?.proveedor_o_rubro || modalEventDetail.producto || modalEventDetail.title}
                    </span>
                  </div>
                  <div className="flex justify-between items-center">
                    <span className="text-slate-500">
                      {modalEventDetail.esSemanaORango ? 'Semana / Rango:' : 'Fecha Estimada:'}
                    </span>
                    <span className="font-mono text-slate-800 font-bold">
                      {modalEventDetail.labelRango || formatFechaAR(modalEventDetail.date)}
                    </span>
                  </div>
                  <div className="flex justify-between items-center">
                    <span className="text-slate-500">Estado Actual:</span>
                    <span
                      className={`font-bold px-2 py-0.5 rounded text-[11px] ${
                        modalEventDetail.raw?.estado === 'Recibido' || modalEventDetail.realizado
                          ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                          : modalEventDetail.raw?.estado === 'En Camino'
                          ? 'bg-cyan-50 text-cyan-800 border border-cyan-200'
                          : 'bg-amber-50 text-amber-800 border border-amber-200'
                      }`}
                    >
                      {modalEventDetail.realizado ? '✓ Recibido en Establecimiento' : modalEventDetail.raw?.estado || 'Esperando'}
                    </span>
                  </div>
                  {modalEventDetail.raw?.indicaciones && (
                    <div className="flex justify-between items-start gap-2 border-t border-slate-200 pt-2">
                      <span className="text-slate-500 shrink-0">Indicaciones:</span>
                      <span className="font-semibold text-slate-800 text-right">
                        {modalEventDetail.raw.indicaciones}
                      </span>
                    </div>
                  )}
                  {modalEventDetail.raw?.notas && (
                    <div className="flex justify-between items-start gap-2 border-t border-slate-200 pt-2">
                      <span className="text-slate-500 shrink-0">Notas:</span>
                      <span className="text-slate-700 text-right italic">
                        {modalEventDetail.raw.notas}
                      </span>
                    </div>
                  )}
                </>
              ) : (
                <>
                  {modalEventDetail.producto && (
                    <div className="flex justify-between items-center">
                      <span className="text-slate-500">Tratamiento / Producto:</span>
                      <span className="font-bold text-slate-900 text-right">{modalEventDetail.producto}</span>
                    </div>
                  )}
                  {modalEventDetail.dosis && (
                    <div className="flex justify-between items-center">
                      <span className="text-slate-500">Dosis / Vía:</span>
                      <span className="font-mono text-amber-800 font-bold">{modalEventDetail.dosis}</span>
                    </div>
                  )}
                  {modalEventDetail.categoria && (
                    <div className="flex justify-between items-center">
                      <span className="text-slate-500">Categoría Destino:</span>
                      <span className="font-semibold text-slate-800">{modalEventDetail.categoria}</span>
                    </div>
                  )}
                  {modalEventDetail.rodeo && (
                    <div className="flex justify-between items-center">
                      <span className="text-slate-500">Rodeo Aplicado:</span>
                      <span className="font-bold text-emerald-800">{modalEventDetail.rodeo}</span>
                    </div>
                  )}
                  <div className="flex justify-between border-t border-slate-200 pt-2 items-center">
                    <span className="text-slate-500">Estado Actual:</span>
                    <span className={`font-bold ${modalEventDetail.realizado ? 'text-emerald-700' : 'text-amber-700'}`}>
                      {modalEventDetail.realizado ? '✓ Realizado / Cumplido' : 'Pendiente de aplicación'}
                    </span>
                  </div>
                </>
              )}
            </div>

            {modalEventDetail.observaciones && (
              <div className="text-xs text-slate-600 bg-slate-50 p-3 rounded-xl border border-slate-200">
                <strong className="text-slate-800 block mb-1">Notas técnicas / Observaciones:</strong>
                <p className="italic">{modalEventDetail.observaciones}</p>
              </div>
            )}

            {/* BOTÓN OFICIAL: AGENDAR EN GOOGLE CALENDAR / CALENDARIO DEL CELULAR */}
            <div className="pt-1">
              <a
                href={buildGoogleCalendarUrl({
                  title: `San José · ${modalEventDetail.title || 'Evento'}`,
                  fecha: modalEventDetail.date,
                  details: `Protocolo/Labor: ${modalEventDetail.title || ''}\nCategoría/Rodeo: ${modalEventDetail.categoria || modalEventDetail.rodeo || ''}\nProducto/Dosis: ${modalEventDetail.producto || ''} ${modalEventDetail.dosis || ''}\nIndicaciones: ${modalEventDetail.raw?.indicaciones || modalEventDetail.observaciones || ''}\nEstablecimiento San José · Agroganadera Rincón del Sur S.A.`,
                  location: 'Establecimiento San José, Las Flores, Pcia. de Buenos Aires',
                })}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full py-2.5 px-3 rounded-xl bg-white hover:bg-slate-50 text-sky-700 border border-slate-300 font-bold text-xs flex items-center justify-center gap-2 transition shadow-2xs"
                title="Agendar en el calendario de Google en celular o PC con recordatorio"
              >
                <span>📅 Agendar en mi Calendar</span>
              </a>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200">
              {modalEventDetail.source === 'siembra' ? (
                <div className="flex flex-wrap items-center justify-between w-full gap-2">
                  <span className="text-[11px] text-cyan-800 font-medium flex items-center gap-1">
                    <Sprout className="w-3.5 h-3.5" /> Sincronizado desde Siembras
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      const sId = modalEventDetail.originalId;
                      const pNum = modalEventDetail.raw?.potrero_numero;
                      setModalEventDetail(null);
                      onNavigate?.('siembras', {
                        siembraId: sId,
                        potreroNumero: pNum,
                        action: 'edit',
                      });
                    }}
                    className="px-4 py-2 rounded-xl text-xs font-bold bg-cyan-600 hover:bg-cyan-700 text-white flex items-center gap-1.5 shadow-sm transition cursor-pointer"
                  >
                    <Sprout className="w-4 h-4" />
                    <span>Abrir en Siembras →</span>
                  </button>
                </div>
              ) : modalEventDetail.originTable === 'tareas_campo' ? (
                <div className="flex flex-wrap items-center justify-between w-full gap-2">
                  <div className="flex items-center gap-2 flex-wrap">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingTareaCal({ ...(modalEventDetail.raw || {}) });
                      }}
                      className="px-3 py-1.5 rounded-xl bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 text-xs font-semibold flex items-center gap-1.5 cursor-pointer shadow-2xs"
                    >
                      <Edit3 className="w-3.5 h-3.5 text-purple-700" />
                      <span>Editar Tarea</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const tId = modalEventDetail.originalId;
                        setModalEventDetail(null);
                        onNavigate?.('tareas', {
                          tareaId: tId,
                          action: 'edit',
                        });
                      }}
                      className="px-3 py-1.5 rounded-xl bg-purple-50 hover:bg-purple-100 text-purple-800 border border-purple-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                    >
                      <ClipboardList className="w-3.5 h-3.5" />
                      <span>Ver en Cuaderno →</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteEvento(modalEventDetail)}
                      className="px-2.5 py-1.5 rounded-xl bg-white hover:bg-rose-50 text-rose-600 border border-rose-200 text-xs font-bold inline-flex items-center gap-1 cursor-pointer transition shadow-2xs"
                      title="Eliminar tarea definitivamente"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Eliminar</span>
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleToggleRealizado(modalEventDetail)}
                    className={`px-3.5 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-sm transition cursor-pointer ${
                      modalEventDetail.realizado
                        ? 'bg-white hover:bg-slate-50 text-amber-800 border border-slate-300'
                        : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                    }`}
                  >
                    <Check className="w-4 h-4" />
                    <span>{modalEventDetail.realizado ? 'Reabrir Pendiente' : '✓ Marcar Realizada'}</span>
                  </button>
                </div>
              ) : modalEventDetail.source === 'proveedor' ? (
                <div className="flex flex-wrap items-center justify-between w-full gap-2">
                  <span className="text-[11px] text-amber-800 font-medium flex items-center gap-1">
                    <Truck className="w-3.5 h-3.5" /> Proveedor & Logística
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleToggleRealizado(modalEventDetail)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-sm transition cursor-pointer ${
                        modalEventDetail.realizado
                          ? 'bg-white hover:bg-slate-50 text-amber-800 border border-slate-300'
                          : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                      }`}
                    >
                      <Check className="w-4 h-4" />
                      <span>{modalEventDetail.realizado ? 'Reabrir como Pendiente' : '✓ Marcar Recibido'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setModalEventDetail(null);
                        onNavigate?.('insumos', { subTab: 'proveedores_esperados' });
                      }}
                      className="px-3 py-1.5 rounded-xl text-xs font-bold bg-amber-600 hover:bg-amber-700 text-white flex items-center gap-1.5 shadow-sm transition cursor-pointer"
                    >
                      <Truck className="w-4 h-4" />
                      <span>Ver en Insumos →</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteEvento(modalEventDetail)}
                      className="p-1.5 rounded-xl bg-white hover:bg-rose-50 text-rose-600 border border-rose-200 cursor-pointer transition shadow-2xs"
                      title="Eliminar evento"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex items-center justify-between w-full gap-2 flex-wrap">
                  <div className="flex items-center gap-2 flex-wrap">
                    <button
                      type="button"
                      onClick={() => handleOpenEditUnified(modalEventDetail)}
                      className="px-3 py-1.5 rounded-xl bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 text-xs font-semibold flex items-center gap-1.5 cursor-pointer shadow-2xs"
                    >
                      <Edit3 className="w-3.5 h-3.5 text-emerald-600" />
                      <span>Editar</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleDeleteEvento(modalEventDetail)}
                      className="w-10 h-10 flex items-center justify-center rounded-xl border border-red-200 text-red-600 hover:bg-red-50 cursor-pointer transition shrink-0"
                      title="Eliminar"
                      aria-label="Eliminar"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>

                    {modalEventDetail.source === 'sanidad' &&
                      !/tarea|mantenimiento|proveedor|vencimiento|pago|gasoil/i.test(
                        `${modalEventDetail.tipo || ''} ${modalEventDetail.title || ''}`
                      ) &&
                      (modalEventDetail.categoryGroup === 'manejo' ||
                        modalEventDetail.tipo?.toLowerCase().includes('reproductivo') ||
                        modalEventDetail.raw?.rodeo_aplicado) && (
                      <button
                        type="button"
                        onClick={() => {
                          const rName = modalEventDetail.raw?.rodeo_aplicado;
                          setModalEventDetail(null);
                          onNavigate?.('rodeos', {
                            rodeoNombre: rName,
                            action: 'reproductivo',
                          });
                        }}
                        className="px-3 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                        title="Ver ficha reproductiva del rodeo"
                      >
                        <Tags className="w-3.5 h-3.5" />
                        <span>Abrir en Rodeos →</span>
                      </button>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => handleToggleRealizado(modalEventDetail)}
                    className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-sm transition cursor-pointer ${
                      modalEventDetail.realizado
                        ? 'bg-white hover:bg-slate-50 text-slate-700 border border-slate-300'
                        : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                    }`}
                  >
                    <Check className="w-4 h-4" />
                    <span>
                      {modalEventDetail.realizado ? 'Reabrir como Pendiente' : '✓ Marcar Realizado'}
                    </span>
                  </button>
                </div>
              )}
            </div>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL 1.B: LISTA UNIFICADA DE PROVEEDORES / SERVICIOS DE LA SEMANA        */}
      {/* ========================================================================= */}
      {modalWeekProveedores && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-150"
          onClick={() => setModalWeekProveedores(null)}
        >
          <div
            className="bg-white border border-slate-200 rounded-2xl max-w-xl w-full p-6 shadow-2xl space-y-4 max-h-[90vh] flex flex-col text-slate-900"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-xl bg-amber-50 text-amber-800 border border-amber-200">
                  <Truck className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-black text-slate-900 flex items-center gap-2">
                    <span>Proveedores y Servicios de la Semana</span>
                    <span className="text-xs px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 font-mono font-bold">
                      {modalWeekProveedores.items?.length || 0}
                    </span>
                  </h3>
                  <p className="text-xs text-slate-500 font-medium">
                    Semana del {modalWeekProveedores.weekLabel}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setModalWeekProveedores(null)}
                className="text-slate-400 hover:text-slate-700 p-1 rounded-lg hover:bg-slate-100 transition cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Listado scrolleable de proveedores */}
            <div className="space-y-3 overflow-y-auto pr-1 flex-1">
              {(modalWeekProveedores.items || []).map((prov) => {
                const isRecibido = prov.realizado || prov.raw?.estado === 'Recibido';

                return (
                  <div
                    key={prov.id}
                    className="p-4 rounded-xl border border-slate-200 bg-slate-50 hover:border-amber-400 transition space-y-3 shadow-2xs"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <h4 className="font-extrabold text-sm text-slate-900 flex items-center gap-1.5">
                            <span className="text-base">🚚</span>
                            <span>{prov.raw?.proveedor_o_rubro || prov.producto || prov.title}</span>
                          </h4>
                          <span
                            className={`px-2 py-0.5 rounded-md text-[10.5px] font-black border ${
                              isRecibido
                                ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                                : prov.raw?.estado === 'En Camino'
                                ? 'bg-cyan-50 text-cyan-800 border-cyan-300'
                                : 'bg-amber-50 text-amber-800 border-amber-300'
                            }`}
                          >
                            {isRecibido ? '✓ Recibido en Campo' : prov.raw?.estado || 'Esperando'}
                          </span>
                        </div>
                        <div className="text-xs text-slate-500 font-medium mt-1">
                          📅 {prov.labelRango || formatFechaAR(prov.date)}
                        </div>
                      </div>
                    </div>

                    {/* Indicaciones y Notas */}
                    {(prov.raw?.indicaciones || prov.raw?.notas) && (
                      <div className="text-xs bg-white p-2.5 rounded-lg border border-slate-200 space-y-1 shadow-2xs">
                        {prov.raw?.indicaciones && (
                          <div>
                            <span className="text-slate-500 font-bold">Indicaciones: </span>
                            <span className="text-slate-800">{prov.raw.indicaciones}</span>
                          </div>
                        )}
                        {prov.raw?.notas && (
                          <div>
                            <span className="text-slate-500 font-bold">Notas: </span>
                            <span className="text-slate-700 italic">{prov.raw.notas}</span>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Botones de acción individual por proveedor */}
                    <div className="pt-2 border-t border-slate-200 flex items-center justify-between gap-2 flex-wrap">
                      <button
                        type="button"
                        onClick={() => handleToggleRealizado(prov)}
                        className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 transition cursor-pointer shadow-sm ${
                          isRecibido
                            ? 'bg-white hover:bg-slate-50 text-amber-800 border border-slate-300'
                            : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                        }`}
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>{isRecibido ? 'Reabrir como Pendiente' : '✓ Marcar Recibido'}</span>
                      </button>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setModalWeekProveedores(null);
                            setModalEventDetail(prov);
                          }}
                          className="px-2.5 py-1.5 rounded-xl text-xs font-bold bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 transition cursor-pointer shadow-2xs"
                        >
                          Ver Detalle
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setModalWeekProveedores(null);
                            onNavigate?.('insumos', { subTab: 'proveedores_esperados' });
                          }}
                          className="px-3 py-1.5 rounded-xl text-xs font-bold bg-amber-600 hover:bg-amber-700 text-white flex items-center gap-1 transition cursor-pointer shadow-sm"
                        >
                          <Truck className="w-3.5 h-3.5" />
                          <span>Ver en Insumos →</span>
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Footer */}
            <div className="pt-3 border-t border-slate-200 flex items-center justify-between">
              <span className="text-xs text-slate-500">
                Podés gestionar insumos y acopios desde la solapa Insumos.
              </span>
              <button
                type="button"
                onClick={() => setModalWeekProveedores(null)}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 transition cursor-pointer shadow-2xs"
              >
                Cerrar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL 2: FORMULARIO NUEVO PROTOCOLO SANITARIO                             */}
      {/* ========================================================================= */}
      {modalNewOpen && (() => {
        const modeAccent = {
          tarea: 'bg-emerald-600',
          compra: 'bg-sky-600',
          proveedor: 'bg-amber-500',
          gestion: 'bg-violet-600',
          sanidad: 'bg-teal-600',
        }[agendaMode] || 'bg-emerald-600';

        return (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateEvento}
            className="bg-white border border-slate-200/80 rounded-2xl max-w-xl w-full max-h-[92vh] flex flex-col shadow-2xl text-slate-900 overflow-hidden"
          >
            {/* Barra superior de acento de color dinámico */}
            <div className={`h-1.5 w-full ${modeAccent} transition-colors shrink-0`} />

            <div className="px-6 py-4 flex items-start justify-between gap-4 border-b border-slate-100 shrink-0">
              <div>
                <h3 className="text-base font-black text-slate-950">
                  {editingEvento?.id ? 'Editar en Estancia San José' : 'Agendar en Estancia San José'}
                </h3>
                <p className="text-[11px] text-slate-500">
                  Se sincroniza automáticamente entre Calendario y Cuaderno de Campo
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setModalNewOpen(false);
                  setEditingEvento(null);
                  setAgendaBatchItems([]);
                }}
                aria-label="Cerrar"
                title="Cerrar (Esc)"
                className="w-9 h-9 flex items-center justify-center rounded-full border border-slate-200 text-slate-500 hover:bg-slate-100 hover:text-slate-800 transition cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-4 text-xs">
              {/* Selector Visual de Categoría (5 Píldoras con Ícono) */}
              <div className="flex flex-wrap gap-1.5">
                {[
                  { id: 'tarea', label: '📋 Tarea de Campo', activeCls: 'bg-emerald-700 text-white border-emerald-700' },
                  { id: 'compra', label: '🛒 Compra / Insumos', activeCls: 'bg-sky-700 text-white border-sky-700' },
                  { id: 'proveedor', label: '🚚 Proveedor / Visita', activeCls: 'bg-amber-600 text-white border-amber-600' },
                  { id: 'gestion', label: '💼 Gestión / Admin', activeCls: 'bg-violet-700 text-white border-violet-700' },
                  { id: 'sanidad', label: '💉 Sanidad Rodeo', activeCls: 'bg-teal-700 text-white border-teal-700' },
                ].map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setAgendaMode(tab.id)}
                    className={`px-2.5 py-1.5 rounded-full border text-[11px] font-bold transition cursor-pointer ${
                      agendaMode === tab.id
                        ? tab.activeCls
                        : 'bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-200'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              {/* Input Título Protagonista */}
              <div>
                <input
                  type="text"
                  autoFocus
                  required={agendaBatchItems.length === 0}
                  placeholder={
                    agendaMode === 'sanidad'
                      ? 'Ej: Aftosa 2da Campaña / Refuerzo Clostridial...'
                      : agendaMode === 'proveedor'
                        ? 'Ej: Camión fertilizante / Visita Agrónomo...'
                        : agendaMode === 'compra'
                          ? 'Ej: Comprar gasoil / Alambre / Caravanas...'
                          : 'Ej: Revisar planilla de gasoil / Recorrer P#5...'
                  }
                  value={newEvento.nombre_protocolo}
                  onChange={(e) => setNewEvento({ ...newEvento, nombre_protocolo: e.target.value })}
                  className="w-full text-lg font-semibold text-slate-950 placeholder:text-slate-400 border-0 border-b-2 border-slate-200 focus:border-emerald-600 focus:outline-none py-1.5 bg-transparent transition"
                />
              </div>

              {/* Lista de ítems acumulados para este día */}
              {agendaBatchItems.length > 0 && (
                <div className="p-3 rounded-xl bg-emerald-50/70 border border-emerald-200 space-y-1.5">
                  <div className="text-[11px] font-extrabold text-emerald-900">
                    Ítems listos para guardar ({agendaBatchItems.length}):
                  </div>
                  {agendaBatchItems.map((it, idx) => (
                    <div
                      key={idx}
                      className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-white border border-emerald-200 text-[11px]"
                    >
                      <span className="font-bold text-slate-800 truncate">
                        {idx + 1}. [{it.tipo}] {it.nombre_protocolo}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setAgendaBatchItems((prev) => prev.filter((_, i) => i !== idx))
                        }
                        className="text-slate-400 hover:text-rose-600 cursor-pointer shrink-0"
                        title="Quitar ítem"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {/* Fecha con Atajos Rápidos + Hora opcional */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                <div className="sm:col-span-2 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="text-[11px] font-bold text-slate-700">Fecha *</label>
                    <div className="flex items-center gap-1">
                      {[
                        { id: 'hoy', label: 'Hoy' },
                        { id: 'manana', label: 'Mañana' },
                        { id: 'lunes', label: 'Próx. Lunes' },
                      ].map((sc) => (
                        <button
                          key={sc.id}
                          type="button"
                          onClick={() =>
                            setNewEvento({ ...newEvento, fecha_programada: getDateShortcutIso(sc.id) })
                          }
                          className="px-2 py-0.5 rounded-full bg-slate-100 hover:bg-emerald-100 text-slate-700 hover:text-emerald-900 text-[10px] font-bold cursor-pointer transition"
                        >
                          {sc.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <input
                    type="date"
                    required
                    value={newEvento.fecha_programada}
                    onChange={(e) => setNewEvento({ ...newEvento, fecha_programada: e.target.value })}
                    className="w-full bg-slate-50 focus:bg-white border border-slate-300 rounded-xl px-3 py-2 text-slate-900 font-mono font-bold focus:outline-none focus:border-emerald-600"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-bold text-slate-700 block mb-1.5">Hora (opcional)</label>
                  <input
                    type="time"
                    value={agendaExtra.hora}
                    onChange={(e) => setAgendaExtra({ ...agendaExtra, hora: e.target.value })}
                    className="w-full bg-slate-50 focus:bg-white border border-slate-300 rounded-xl px-3 py-2 text-slate-900 font-mono focus:outline-none focus:border-emerald-600"
                  />
                </div>
              </div>

              {/* Chips Táctiles de Equipo Interno + Prioridad */}
              {agendaMode !== 'sanidad' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-[11px] font-bold text-slate-700 block mb-1.5">Equipo Interno</label>
                    <div className="flex flex-wrap gap-1.5">
                      {['Juan', 'Luis', 'Alex', 'Admin', 'Abuelo'].map((resp) => (
                        <button
                          key={resp}
                          type="button"
                          onClick={() => setAgendaExtra({ ...agendaExtra, responsable: resp })}
                          className={`px-2.5 py-1 rounded-full border text-[11px] font-bold cursor-pointer transition ${
                            agendaExtra.responsable === resp
                              ? 'bg-slate-900 text-white border-slate-900'
                              : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-200'
                          }`}
                        >
                          {resp}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div>
                    <label className="text-[11px] font-bold text-slate-700 block mb-1.5">Prioridad</label>
                    <div className="flex flex-wrap gap-1.5">
                      {[
                        { id: 'Urgente', label: '🔥 Urgente', activeCls: 'bg-rose-600 text-white border-rose-600' },
                        { id: 'Alta', label: '⚡ Alta', activeCls: 'bg-amber-600 text-white border-amber-600' },
                        { id: 'Normal', label: '📌 Normal', activeCls: 'bg-slate-800 text-white border-slate-800' },
                      ].map((pr) => (
                        <button
                          key={pr.id}
                          type="button"
                          onClick={() => setAgendaExtra({ ...agendaExtra, prioridad: pr.id })}
                          className={`px-2.5 py-1 rounded-full border text-[11px] font-bold cursor-pointer transition ${
                            agendaExtra.prioridad === pr.id
                              ? pr.activeCls
                              : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-200'
                          }`}
                        >
                          {pr.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {/* Proveedor / Contratista Colapsable */}
              {agendaMode !== 'sanidad' && (
                <div>
                  {!agendaExtra.showProveedor && !agendaExtra.proveedor_contratista ? (
                    <button
                      type="button"
                      onClick={() => setAgendaExtra({ ...agendaExtra, showProveedor: true })}
                      className="text-[11px] font-bold text-emerald-800 hover:underline cursor-pointer"
                    >
                      + Agregar Proveedor / Contratista (opcional)
                    </button>
                  ) : (
                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
                      <label className="text-[11px] font-bold text-slate-700 block">
                        Proveedor / Contratista
                      </label>
                      <input
                        type="text"
                        placeholder="Ej: Cabrera / Agroservicios González..."
                        value={agendaExtra.proveedor_contratista}
                        onChange={(e) => setAgendaExtra({ ...agendaExtra, proveedor_contratista: e.target.value })}
                        className="w-full bg-white border border-slate-300 rounded-xl px-3 py-1.5 text-slate-900 focus:outline-none focus:border-emerald-600"
                      />
                      <div className="flex flex-wrap gap-1">
                        {['Cabrera', 'Agroservicios González', 'Coop. Rauch', 'Veterinaria'].map((sug) => (
                          <button
                            key={sug}
                            type="button"
                            onClick={() => setAgendaExtra({ ...agendaExtra, proveedor_contratista: sug })}
                            className="px-2 py-0.5 rounded-full bg-white hover:bg-emerald-50 border border-slate-200 text-slate-700 text-[10px] font-semibold cursor-pointer"
                          >
                            {sug}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Campos Sanitarios Condicionales (solo en Sanidad Rodeo) */}
              {agendaMode === 'sanidad' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 rounded-xl bg-teal-50/60 border border-teal-200">
                  <div>
                    <label className="text-[11px] font-bold text-teal-950 block mb-1">Producto Comercial</label>
                    <input
                      type="text"
                      placeholder="Ej: Biostar / Rotatec / Suplenut"
                      value={newEvento.producto_sugerido}
                      onChange={(e) => setNewEvento({ ...newEvento, producto_sugerido: e.target.value })}
                      className="w-full bg-white border border-teal-200 rounded-xl px-3 py-1.5 text-slate-900 focus:outline-none focus:border-teal-600"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-bold text-teal-950 block mb-1">Dosis y Vía</label>
                    <input
                      type="text"
                      placeholder="Ej: 5 ml SC / 2 ml IM"
                      value={newEvento.dosis_via}
                      onChange={(e) => setNewEvento({ ...newEvento, dosis_via: e.target.value })}
                      className="w-full bg-white border border-teal-200 rounded-xl px-3 py-1.5 text-slate-900 focus:outline-none focus:border-teal-600"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-bold text-teal-950 block mb-1">Categoría Destino</label>
                    <input
                      type="text"
                      placeholder="Ej: Terneros al pie / Vientres"
                      value={newEvento.categoria_destino}
                      onChange={(e) => setNewEvento({ ...newEvento, categoria_destino: e.target.value })}
                      className="w-full bg-white border border-teal-200 rounded-xl px-3 py-1.5 text-slate-900 focus:outline-none focus:border-teal-600"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-bold text-teal-950 block mb-1">Rodeo a Aplicar</label>
                    <SmartComboSelect
                      placeholder="Todos los rodeos de cría"
                      value={newEvento.rodeo_aplicado}
                      onChange={(v) => setNewEvento({ ...newEvento, rodeo_aplicado: v })}
                      options={['Todos los rodeos de cría', ...rodeos.map((r) => r.nombre)]}
                    />
                  </div>
                </div>
              )}

              <div>
                <label className="text-[11px] font-bold text-slate-700 block mb-1">Notas / Observaciones</label>
                <textarea
                  rows={2}
                  placeholder="Detalles operativos, potrero o instrucciones..."
                  value={newEvento.observaciones}
                  onChange={(e) => setNewEvento({ ...newEvento, observaciones: e.target.value })}
                  className="w-full bg-slate-50 focus:bg-white border border-slate-300 rounded-xl px-3 py-2 text-slate-900 focus:outline-none focus:border-emerald-600 text-xs"
                />
              </div>

              <button
                type="button"
                onClick={handleAddToAgendaBatch}
                className="w-full py-2 rounded-xl bg-slate-50 hover:bg-emerald-50 text-emerald-900 border border-dashed border-emerald-300 text-xs font-bold cursor-pointer transition"
              >
                + Agregar otro ítem para este día ({agendaBatchItems.length + 1}/8)
              </button>
            </div>

            <div className="px-6 py-3.5 bg-slate-50 flex justify-end gap-2.5 border-t border-slate-200 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setModalNewOpen(false);
                  setAgendaBatchItems([]);
                }}
                className="px-4 py-2 rounded-xl bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 text-xs font-semibold cursor-pointer transition"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold shadow-sm flex items-center gap-1.5 cursor-pointer transition"
              >
                <Check className="w-4 h-4" />
                <span>
                  {agendaBatchItems.length > 0
                    ? `Guardar Agenda del Día (${agendaBatchItems.length + (newEvento.nombre_protocolo.trim() ? 1 : 0)})`
                    : 'Guardar en Agenda'}
                </span>
              </button>
            </div>
          </form>
        </div>
        );
      })()}

      {/* ========================================================================= */}
      {/* MODAL 3 unificado dentro de modalNewOpen (edición moderna) */}
      {false && editingEvento && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveEditEvento}
            className="bg-white border border-slate-200 rounded-2xl max-w-xl w-full p-6 shadow-2xl space-y-4 text-slate-900"
          >
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div className="flex items-center gap-2">
                <Edit3 className="w-4 h-4 text-emerald-600" />
                <h3 className="text-base font-bold text-slate-900">Editar Protocolo Sanitario</h3>
              </div>
              <button
                type="button"
                onClick={() => setEditingEvento(null)}
                className="text-slate-400 hover:text-slate-700 p-1 rounded-lg hover:bg-slate-100 transition cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="text-[11px] font-semibold text-slate-700 block mb-1">Tipo</label>
                <select
                  value={editingEvento.tipo}
                  onChange={(e) => setEditingEvento({ ...editingEvento, tipo: e.target.value })}
                  className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 text-slate-900 font-bold focus:outline-none focus:border-emerald-600 focus:ring-1 focus:ring-emerald-500"
                >
                  {TIPOS_EVENTO.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="text-[11px] font-semibold text-slate-700 block mb-1">Fecha</label>
                <input
                  type="date"
                  value={editingEvento.fecha_programada || ''}
                  onChange={(e) =>
                    setEditingEvento({ ...editingEvento, fecha_programada: e.target.value })
                  }
                  className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 text-slate-900 font-mono font-bold focus:outline-none focus:border-emerald-600 focus:ring-1 focus:ring-emerald-500"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="text-[11px] font-semibold text-slate-700 block mb-1">
                  Nombre del Protocolo
                </label>
                <input
                  type="text"
                  required
                  value={editingEvento.nombre_protocolo || ''}
                  onChange={(e) =>
                    setEditingEvento({ ...editingEvento, nombre_protocolo: e.target.value })
                  }
                  className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 text-slate-900 font-bold focus:outline-none focus:border-emerald-600 focus:ring-1 focus:ring-emerald-500"
                />
              </div>

              <div>
                <label className="text-[11px] font-semibold text-slate-700 block mb-1">
                  Producto Comercial
                </label>
                <input
                  type="text"
                  value={editingEvento.producto_sugerido || ''}
                  onChange={(e) =>
                    setEditingEvento({ ...editingEvento, producto_sugerido: e.target.value })
                  }
                  className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 text-slate-900 focus:outline-none focus:border-emerald-600 focus:ring-1 focus:ring-emerald-500"
                />
              </div>

              <div>
                <label className="text-[11px] font-semibold text-slate-700 block mb-1">
                  Dosis y Vía
                </label>
                <input
                  type="text"
                  value={editingEvento.dosis_via || ''}
                  onChange={(e) =>
                    setEditingEvento({ ...editingEvento, dosis_via: e.target.value })
                  }
                  className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 text-slate-900 focus:outline-none focus:border-emerald-600 focus:ring-1 focus:ring-emerald-500"
                />
              </div>

              <div>
                <label className="text-[11px] font-semibold text-slate-700 block mb-1">
                  Categoría Destino
                </label>
                <input
                  type="text"
                  value={editingEvento.categoria_destino || ''}
                  onChange={(e) =>
                    setEditingEvento({ ...editingEvento, categoria_destino: e.target.value })
                  }
                  className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 text-slate-900 focus:outline-none focus:border-emerald-600 focus:ring-1 focus:ring-emerald-500"
                />
              </div>

              <div>
                <label className="text-[11px] font-semibold text-slate-700 block mb-1">
                  Rodeo Aplicado
                </label>
                <input
                  type="text"
                  value={editingEvento.rodeo_aplicado || ''}
                  onChange={(e) =>
                    setEditingEvento({ ...editingEvento, rodeo_aplicado: e.target.value })
                  }
                  className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 text-slate-900 focus:outline-none focus:border-emerald-600 focus:ring-1 focus:ring-emerald-500"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="text-[11px] font-semibold text-slate-700 block mb-1">
                  Observaciones
                </label>
                <textarea
                  rows={2}
                  value={editingEvento.observaciones || ''}
                  onChange={(e) =>
                    setEditingEvento({ ...editingEvento, observaciones: e.target.value })
                  }
                  className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 text-slate-900 focus:outline-none focus:border-emerald-600 focus:ring-1 focus:ring-emerald-500 text-xs"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2.5 pt-2 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setEditingEvento(null)}
                className="px-4 py-2 rounded-xl bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 text-xs font-semibold cursor-pointer transition shadow-2xs"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-md shadow-emerald-700/20 flex items-center gap-1.5 cursor-pointer transition"
              >
                <Check className="w-4 h-4" />
                <span>Guardar Cambios</span>
              </button>
            </div>
          </form>
        </div>
      )}
      {/* MODAL EDITAR TAREA DE CAMPO DIRECTAMENTE DESDE CALENDARIO (UPDATE POR ID ÚNICO) */}
      {editingTareaCal && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setEditingTareaCal(null)}
        >
          <form
            onSubmit={handleSaveEditTareaCal}
            onClick={(e) => e.stopPropagation()}
            className="bg-white border border-slate-200 rounded-2xl max-w-lg w-full p-5 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div className="flex items-center gap-2">
                <div className="p-2 rounded-xl bg-purple-100 text-purple-800">
                  <Edit3 className="w-4 h-4" />
                </div>
                <h3 className="text-sm font-black text-slate-900">Editar Tarea de Campo</h3>
              </div>
              <button
                type="button"
                onClick={() => setEditingTareaCal(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-800 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">Título de la Tarea *</label>
                <input
                  type="text"
                  required
                  value={editingTareaCal.titulo || ''}
                  onChange={(e) => setEditingTareaCal({ ...editingTareaCal, titulo: e.target.value })}
                  className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 text-slate-900 font-semibold focus:outline-none focus:border-emerald-600 focus:ring-1 focus:ring-emerald-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">Fecha Límite</label>
                  <input
                    type="date"
                    value={editingTareaCal.fecha_limite || ''}
                    onChange={(e) => setEditingTareaCal({ ...editingTareaCal, fecha_limite: e.target.value })}
                    className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 text-slate-900 focus:outline-none focus:border-emerald-600"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">Potrero / Lote</label>
                  <select
                    value={editingTareaCal.potrero_numero ?? ''}
                    onChange={(e) =>
                      setEditingTareaCal({
                        ...editingTareaCal,
                        potrero_numero: e.target.value ? parseInt(e.target.value, 10) : null,
                      })
                    }
                    className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 text-slate-900 focus:outline-none focus:border-emerald-600"
                  >
                    <option value="">General / Todo el campo</option>
                    {potreros.map((p) => (
                      <option key={p.numero} value={p.numero}>
                        Potrero #{p.numero} {p.nombre ? `· ${p.nombre}` : ''}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">Responsable</label>
                  <input
                    type="text"
                    value={editingTareaCal.responsable || ''}
                    onChange={(e) => setEditingTareaCal({ ...editingTareaCal, responsable: e.target.value })}
                    placeholder="Ej: Personal de Campo"
                    className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 text-slate-900 focus:outline-none focus:border-emerald-600"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">Estado</label>
                  <select
                    value={editingTareaCal.estado || (editingTareaCal.completada ? 'completada' : 'pendiente')}
                    onChange={(e) =>
                      setEditingTareaCal({
                        ...editingTareaCal,
                        estado: e.target.value,
                        completada: e.target.value === 'completada',
                      })
                    }
                    className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 text-slate-900 font-semibold focus:outline-none focus:border-emerald-600"
                  >
                    <option value="pendiente">Pendiente</option>
                    <option value="en_curso">En Curso</option>
                    <option value="completada">Completada</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">Observaciones</label>
                <textarea
                  rows={2}
                  value={editingTareaCal.observaciones || ''}
                  onChange={(e) => setEditingTareaCal({ ...editingTareaCal, observaciones: e.target.value })}
                  className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 text-slate-900 focus:outline-none focus:border-emerald-600"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2.5 pt-2 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setEditingTareaCal(null)}
                className="px-4 py-2 rounded-xl bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 text-xs font-semibold cursor-pointer transition"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-sm flex items-center gap-1.5 cursor-pointer transition"
              >
                <Check className="w-4 h-4" />
                <span>Guardar Cambios</span>
              </button>
            </div>
          </form>
        </div>
      )}
      </div>
    </div>
  );
}
