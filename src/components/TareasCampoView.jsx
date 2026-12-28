import React, { useState, useMemo, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { jsPDF } from 'jspdf';
import { getMiDiaIds, toggleMiDiaId } from './MiDiaCard.jsx';
import {
  ClipboardList,
  Plus,
  CheckCircle2,
  Clock,
  AlertTriangle,
  Trash2,
  Wrench,
  Calendar,
  CalendarCheck,
  CalendarPlus,
  MapPin,
  RotateCcw,
  Filter,
  Search,
  FileDown,
  Edit3,
  X,
  Save,
  Truck,
  BookOpen,
  Stethoscope,
  ArrowRightLeft,
  Camera,
  Upload,
  Check,
  AlertCircle,
  FileText,
  User,
  Sparkles,
  ChevronRight,
  Eye,
  Activity,
  Layers,
  Play,
  ChevronDown,
  ChevronUp,
  Percent,
  MessageSquare,
  History,
  Construction,
  GripVertical,
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import {
  formatFechaAR,
  buildGoogleCalendarUrl,
  TIPOS_REGISTRO_CUADERNO,
  DURACIONES_TAREA,
  parseTareaMeta,
  cleanTaskDescription,
  encodeTareaObservaciones,
  getDecisionAgingStatus,
} from '../utils/dateHelper';
import { drawSanJosePdfHeader } from '../utils/pdfHelper';
import { transcribirHojaCuadernoVeterinarioIA } from '../lib/geminiService';
import { getGeminiAuthHeaders } from '../services/geminiService.js';
import { aplicarMovimientoRodeos } from '../utils/rodeoMovimientos';
import { calcRodeoCabezas } from '../utils/rodeoHelpers';
import { confirmAction } from './ConfirmDialog';
import TareaQuickViewModal from './TareaQuickViewModal.jsx';
import HojaTareasPdfModal from './HojaTareasPdfModal.jsx';

export const CATEGORIAS_TAREA = [
  'Aguadas',
  'Alambrados',
  'Hacienda',
  'Sanidad',
  'Caminos',
  'Maquinaria',
  'Pasturas / Siembra',
  'Compras',
  'Gestión',
  'General',
];

function getDefaultsForTipoRegistro(tipo) {
  switch (tipo) {
    case 'Gestión & Decisiones':
      return {
        ambito_ejecucion: 'Administración',
        categoria: 'Gestión',
        es_obra: false,
        prioridad: 'Media',
        agendar_calendario: true,
      };
    case 'Compras':
      return {
        ambito_ejecucion: 'Administración',
        categoria: 'Compras',
        es_obra: false,
        prioridad: 'Media',
        agendar_calendario: false,
      };
    case 'Notas / General':
      return {
        ambito_ejecucion: 'Administración',
        categoria: 'General',
        es_obra: false,
        prioridad: '',
        agendar_calendario: false,
      };
    case 'Hacienda & Sanidad':
      return {
        ambito_ejecucion: 'Empleados',
        categoria: 'Sanidad',
        es_obra: false,
        prioridad: 'Media',
        agendar_calendario: true,
      };
    case 'Infraestructura & Mantenimiento':
    default:
      return {
        ambito_ejecucion: 'Empleados',
        categoria: 'Aguadas',
        es_obra: false,
        prioridad: 'Media',
        agendar_calendario: true,
      };
  }
}

export const PRIORIDADES_TAREA = ['Urgente', 'Alta', 'Media', 'Baja'];

export function getPrioridadStyle(prioridad) {
  switch (prioridad) {
    case 'Urgente':
      return 'bg-red-100 text-red-900 border-red-300';
    case 'Alta':
      return 'bg-amber-100 text-amber-900 border-amber-300';
    case 'Media':
      return 'bg-blue-100 text-blue-900 border-blue-300';
    default:
      return 'bg-slate-100 text-slate-700 border-slate-300';
  }
}

export const LABORES_VETERINARIAS = [
  'Tacto Rectal',
  'Raspaje / Venéreas',
  'Tratamiento Clínico',
  'Plan Sanitario / Vacunación',
  'Sangrado / Serología',
  'Necropsia',
  'Cesárea / Parto Distócico',
  'Otro',
];

export default function TareasCampoView({
  tareas = [],
  eventosSanitarios = [],
  potreros = [],
  rodeos = [],
  infraestructura = [],
  fechaOperacion,
  draftTarea,
  onClearDraftTarea,
  onSelectPotreroInMap,
  onOpenCuadrilla,
  onNavigate,
  navContext = null,
  onClearNavContext,
  onRefresh,
  notify,
}) {
  // Solapa principal del Cuaderno de Campo
  const [activeSolapa, setActiveSolapa] = useState('tareas'); // 'tareas' | 'veterinario' | 'movimientos'
  const [showTareasAcciones, setShowTareasAcciones] = useState(false);

  // ==========================================
  // ESTADO SOLAPA 1: TAREAS OPERATIVAS
  // ==========================================
  const [saving, setSaving] = useState(false);
  const [showNewForm, setShowNewForm] = useState(false);
  const [quickViewTarea, setQuickViewTarea] = useState(null);
  const [showHojaPdfModal, setShowHojaPdfModal] = useState(false);
  const [openRowMenuId, setOpenRowMenuId] = useState(null);
  const [editingTarea, setEditingTarea] = useState(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const [filterCategoria, setFilterCategoria] = useState('TODAS');
  const [filterTipoRegistro, setFilterTipoRegistro] = useState('TODAS'); // 'TODAS' | TIPOS_REGISTRO_CUADERNO
  const [vistaEisenhower, setVistaEisenhower] = useState(false);
  const [cuadranteOverrides, setCuadranteOverrides] = useState(() => {
    try {
      const raw = localStorage.getItem('eisenhower_cuadrantes_v1');
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  });
  const [draggedTareaId, setDraggedTareaId] = useState(null);
  const [dragOverQuadrant, setDragOverQuadrant] = useState(null);
  const [miDiaIds, setMiDiaIds] = useState(() => getMiDiaIds());

  function handleToggleMiDia(tareaItem) {
    const added = toggleMiDiaId(tareaItem.id);
    setMiDiaIds(getMiDiaIds());
    notify?.(
      added ? `"${tareaItem.titulo}" sumada a ☀️ Mi Día (Inicio).` : `"${tareaItem.titulo}" quitada de Mi Día.`,
      'info'
    );
  }
  const [formPreselectedCuadrante, setFormPreselectedCuadrante] = useState(null);
  const [filterPrioridad, setFilterPrioridad] = useState('TODAS');
  const [filterHorizonte, setFilterHorizonte] = useState('TODAS'); // 'TODAS' | 'SEMANAL' | 'MENSUAL'
  const [filterEstado, setFilterEstado] = useState('PENDIENTES'); // 'PENDIENTES' | 'EN_CURSO' | 'COMPLETADAS' | 'TODAS'
  const [searchTerm, setSearchTerm] = useState('');
  const [visibleTareasCount, setVisibleTareasCount] = useState(30);
  const [visibleMovsCount, setVisibleMovsCount] = useState(30);
  const [showFilters, setShowFilters] = useState(false);

  // Bitácora de Avances Inline
  const [activeAvanceFormId, setActiveAvanceFormId] = useState(null);
  const [savingAvance, setSavingAvance] = useState(false);
  const [expandedAvances, setExpandedAvances] = useState({});
  const [avanceDraft, setAvanceDraft] = useState({
    nota: '',
    autor: '',
    porcentaje: '',
  });

  // Deep-linking cruzado
  useEffect(() => {
    if (!navContext) return;
    if (navContext.action === 'nueva_tarea') {
      setActiveSolapa('tareas');
      setTimeout(() => {
        const inputEl = document.getElementById('input-titulo-nueva-tarea');
        if (inputEl) {
          inputEl.focus();
          inputEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }, 200);
      onClearNavContext?.();
      return;
    }
    if (navContext.tareaId) {
      setActiveSolapa('tareas');
      const found = (tareas || []).find((t) => String(t.id) === String(navContext.tareaId));
      if (found) {
        setFilterEstado('TODAS');
        setFilterCategoria('TODAS');
        setFilterPrioridad('TODAS');
        setFilterHorizonte('TODAS');
        setEditingTarea({ ...found });
        setTimeout(() => {
          const el = document.getElementById(`tarea-item-${found.id}`);
          if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }, 250);
        onClearNavContext?.();
      }
    } else if (navContext.potreroNumero != null) {
      setActiveSolapa('tareas');
      setFilterEstado('TODAS');
      onClearNavContext?.();
    }
  }, [navContext, tareas, onClearNavContext]);

  const [potrerosMulti, setPotrerosMulti] = useState([]);
  const [trazaVinculada, setTrazaVinculada] = useState('');
  const [caminosMapaList, setCaminosMapaList] = useState([]);
  const [showMapPickerModal, setShowMapPickerModal] = useState(false);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const { data } = await supabase
          .from('mapa_caminos')
          .select('id, nombre, tipo_traza, coordenadas_json')
          .order('nombre', { ascending: true })
          .limit(50);
        if (active && Array.isArray(data)) setCaminosMapaList(data);
      } catch {
        // Fallback silencioso
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const togglePotreroMulti = (num) => {
    const n = Number(num);
    if (!n) return;
    setPotrerosMulti((prev) => {
      const next = prev.includes(n) ? prev.filter((x) => x !== n) : [...prev, n];
      setForm((f) => ({ ...f, potrero_numero: next[0] ? String(next[0]) : '' }));
      return next;
    });
  };

  const [manualFormFields, setManualFormFields] = useState({
    ambito: false,
    categoria: false,
    agendar: false,
  });

  const [form, setForm] = useState({
    titulo: '',
    tipo_registro: 'Infraestructura & Mantenimiento',
    es_obra: false,
    ambito_ejecucion: 'Empleados',
    duracion_estimada: '',
    categoria: 'Aguadas',
    potrero_numero: '',
    infraestructura_nombre: '',
    prioridad: 'Media',
    fecha_limite: '',
    plazo_compra: '',
    responsable: '',
    observaciones: '',
    agendar_calendario: true,
  });

  // Si venimos desde un potrero o infraestructura con datos pre-cargados
  useEffect(() => {
    if (draftTarea) {
      setActiveSolapa('tareas');
      setShowNewForm(true);
      setForm((prev) => ({
        ...prev,
        titulo: draftTarea.titulo || prev.titulo,
        categoria: draftTarea.categoria || prev.categoria,
        potrero_numero:
          draftTarea.potrero_numero != null ? String(draftTarea.potrero_numero) : prev.potrero_numero,
        infraestructura_nombre:
          draftTarea.infraestructura_nombre || prev.infraestructura_nombre,
        prioridad: draftTarea.prioridad || 'Alta',
        observaciones: draftTarea.observaciones || prev.observaciones,
      }));
      if (onClearDraftTarea) onClearDraftTarea();
    }
  }, [draftTarea, onClearDraftTarea]);

  // Función helper para normalizar estado multi-día
  const getTareaEstado = (t) => {
    if (t.completada || t.estado === 'completada' || t.estado === 'Completada') return 'completada';
    if (t.estado === 'en_curso' || t.estado === 'En Curso') return 'en_curso';
    return 'pendiente';
  };

  // Helper: determina si una "Notas / General" es pasiva (sin fecha ni prioridad Alta/Urgente)
  const isNotaPasiva = (t) => {
    const meta = parseTareaMeta(t);
    if (meta.tipo_registro !== 'Notas / General') return false;
    const tienePrioridadAlta = t.prioridad === 'Urgente' || t.prioridad === 'Alta';
    return !t.fecha_limite && !tienePrioridadAlta;
  };

  // Unificar tareas_campo + eventos operativos legacy en eventos_sanitarios (sin duplicar)
  // Única fuente de verdad para KPIs, pills de categoría, Matriz Eisenhower y listado
  const tareasUnificadas = useMemo(() => {
    const existingKeys = new Set(
      (tareas || []).map(
        (t) => `${String(t.titulo || '').trim().toLowerCase()}|${String(t.fecha_limite || '').slice(0, 10)}`
      )
    );
    const legacyOps = (eventosSanitarios || [])
      .filter((ev) => {
        const tipoStr = String(ev.tipo || '').toLowerCase();
        return (
          tipoStr.includes('tarea') ||
          tipoStr.includes('mantenimiento') ||
          tipoStr.includes('proveedor') ||
          tipoStr.includes('gesti') ||
          tipoStr.includes('vencimiento') ||
          tipoStr.includes('pago') ||
          tipoStr.includes('admin')
        );
      })
      .map((ev) => {
        const titulo = ev.nombre_protocolo || ev.titulo || ev.tipo || 'Evento Operativo';
        const fechaLim = String(ev.fecha_programada || ev.fecha || '').slice(0, 10) || null;
        const key = `${titulo.trim().toLowerCase()}|${fechaLim || ''}`;
        if (existingKeys.has(key)) return null;
        const isGestion = /gesti|vencimiento|pago|admin/i.test(String(ev.tipo || ''));
        return {
          id: `san-legacy-${ev.id}`,
          _source: 'sanidad_legacy',
          _legacyId: ev.id,
          titulo,
          categoria: isGestion ? 'Gestión & Decisiones' : 'Infraestructura & Mantenimiento',
          fecha_limite: fechaLim,
          responsable: ev.rodeo_aplicado || 'Admin',
          prioridad: 'Media',
          completada: Boolean(ev.realizado),
          estado: ev.realizado ? 'completada' : 'pendiente',
          observaciones: `[TIPO:${isGestion ? 'Gestión & Decisiones' : 'Infraestructura & Mantenimiento'}]${ev.observaciones ? ` ${ev.observaciones}` : ''}`,
        };
      })
      .filter(Boolean);

    return [...(tareas || []), ...legacyOps];
  }, [tareas, eventosSanitarios]);

  // KPIs de Tareas (misma fuente de verdad que el listado)
  const stats = useMemo(() => {
    const pendientes = tareasUnificadas.filter((t) => getTareaEstado(t) === 'pendiente');
    const enCurso = tareasUnificadas.filter(
      (t) => getTareaEstado(t) === 'en_curso' || (getTareaEstado(t) !== 'completada' && parseTareaMeta(t).es_obra)
    );
    const completadas = tareasUnificadas.filter((t) => getTareaEstado(t) === 'completada');
    const hoy = new Date().toISOString().slice(0, 10);
    const urgentes = tareasUnificadas.filter(
      (t) =>
        getTareaEstado(t) !== 'completada' &&
        !isNotaPasiva(t) &&
        (t.prioridad === 'Urgente' || t.prioridad === 'Alta' || (t.fecha_limite && t.fecha_limite <= hoy))
    );
    const vencidas = tareasUnificadas.filter(
      (t) => getTareaEstado(t) !== 'completada' && !isNotaPasiva(t) && t.fecha_limite && t.fecha_limite <= hoy
    );

    return {
      pendientesCount: pendientes.length,
      enCursoCount: enCurso.length,
      completadasCount: completadas.length,
      urgentesCount: urgentes.length,
      vencidasCount: vencidas.length,
      totalCount: tareasUnificadas.length,
    };
  }, [tareasUnificadas]);

  // Conteos por Tipo de Registro (filtrados por el mismo Estado activo que tareasFiltradas)
  const tipoCounts = useMemo(() => {
    const porEstado = tareasUnificadas.filter((t) => {
      const est = getTareaEstado(t);
      if (filterEstado === 'PENDIENTES' && est !== 'pendiente') return false;
      if (filterEstado === 'ACTIVAS' && est === 'completada') return false;
      if (filterEstado === 'EN_CURSO' && !(est === 'en_curso' || (est !== 'completada' && parseTareaMeta(t).es_obra))) return false;
      if (filterEstado === 'COMPLETADAS' && est !== 'completada') return false;
      return true;
    });
    const counts = { TODAS: porEstado.length };
    TIPOS_REGISTRO_CUADERNO.forEach((tr) => {
      counts[tr] = 0;
    });
    porEstado.forEach((t) => {
      const { tipo_registro } = parseTareaMeta(t);
      counts[tipo_registro] = (counts[tipo_registro] || 0) + 1;
    });
    return counts;
  }, [tareasUnificadas, filterEstado]);

  // Conteos por Estado (calculados sobre la pestaña de Tipo activa)
  const estadoCounts = useMemo(() => {
    const porTipo = tareasUnificadas.filter((t) => {
      if (filterTipoRegistro === 'TODAS') return true;
      return parseTareaMeta(t).tipo_registro === filterTipoRegistro;
    });
    let pendientes = 0;
    let enCurso = 0;
    let completadas = 0;
    porTipo.forEach((t) => {
      const est = getTareaEstado(t);
      if (est === 'pendiente') pendientes++;
      if (est === 'en_curso' || (est !== 'completada' && parseTareaMeta(t).es_obra)) enCurso++;
      if (est === 'completada') completadas++;
    });
    return {
      pendientes,
      enCurso,
      completadas,
      total: porTipo.length,
    };
  }, [tareasUnificadas, filterTipoRegistro]);

  const tareasFiltradas = useMemo(() => {
    return tareasUnificadas.filter((t) => {
      const est = getTareaEstado(t);
      if (filterEstado === 'PENDIENTES' && est !== 'pendiente') return false;
      if (filterEstado === 'ACTIVAS' && est === 'completada') return false;
      if (filterEstado === 'EN_CURSO' && !(est === 'en_curso' || (est !== 'completada' && parseTareaMeta(t).es_obra))) return false;
      if (filterEstado === 'COMPLETADAS' && est !== 'completada') return false;
      if (filterTipoRegistro !== 'TODAS') {
        const { tipo_registro } = parseTareaMeta(t);
        if (tipo_registro !== filterTipoRegistro) return false;
      }
      if (filterCategoria !== 'TODAS' && t.categoria !== filterCategoria) return false;
      if (filterPrioridad === 'URGENTE_O_ALTA') {
        if (isNotaPasiva(t)) return false;
        const hoyCheck = new Date().toISOString().slice(0, 10);
        const esUrgenteOAlta = t.prioridad === 'Urgente' || t.prioridad === 'Alta';
        const esVencida = Boolean(t.fecha_limite && t.fecha_limite <= hoyCheck);
        if (!esUrgenteOAlta && !esVencida) return false;
      } else if (filterPrioridad !== 'TODAS' && t.prioridad !== filterPrioridad) {
        return false;
      }

      if (filterHorizonte !== 'TODAS') {
        if (!t.fecha_limite) return false;
        const hoy = new Date();
        const fLim = new Date(t.fecha_limite);
        const diffDays = Math.ceil((fLim - hoy) / (1000 * 60 * 60 * 24));

        if (filterHorizonte === 'SEMANAL' && (diffDays < 0 || diffDays > 7)) return false;
        if (filterHorizonte === 'MENSUAL' && (diffDays < 0 || diffDays > 30)) return false;
      }
      if (searchTerm.trim()) {
        const q = searchTerm.toLowerCase();
        const hit =
          (t.titulo || '').toLowerCase().includes(q) ||
          (t.responsable || '').toLowerCase().includes(q) ||
          (t.categoria || '').toLowerCase().includes(q) ||
          (t.infraestructura_nombre || '').toLowerCase().includes(q) ||
          (t.observaciones || '').toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });
  }, [tareas, filterEstado, filterTipoRegistro, filterCategoria, filterPrioridad, filterHorizonte, searchTerm]);

  const VALID_CUADRANTES = ['hacer_ya', 'planificar', 'cuadrilla', 'radar'];

  async function handleMoveTareaCuadrante(tarea, targetCuadrante) {
    if (!tarea || !VALID_CUADRANTES.includes(targetCuadrante)) return;
    const tareaId = tarea.id;

    setCuadranteOverrides((prev) => {
      const next = { ...prev, [String(tareaId)]: targetCuadrante };
      try {
        localStorage.setItem('eisenhower_cuadrantes_v1', JSON.stringify(next));
      } catch {}
      return next;
    });

    try {
      const { error } = await supabase
        .from('tareas_campo')
        .update({ cuadrante: targetCuadrante })
        .eq('id', tareaId);
      if (error) {
        // Fallback silencioso en localStorage si la columna cuadrante aún no existe en Supabase
        console.warn('Persistencia de cuadrante en localStorage (columna cuadrante opcional):', error.message);
      }
    } catch {}
  }

  function handleAddTareaInCuadrante(cuadranteId) {
    const presetMap = {
      hacer_ya: {
        prioridad: 'Urgente',
        ambito_ejecucion: 'Administración',
        tipo_registro: 'Infraestructura & Mantenimiento',
      },
      planificar: {
        prioridad: 'Alta',
        ambito_ejecucion: 'Administración',
        tipo_registro: 'Gestión & Decisiones',
      },
      cuadrilla: {
        prioridad: 'Media',
        ambito_ejecucion: 'Empleados',
        tipo_registro: 'Infraestructura & Mantenimiento',
      },
      radar: {
        prioridad: 'Baja',
        ambito_ejecucion: 'Administración',
        tipo_registro: 'Notas / General',
      },
    };
    const preset = presetMap[cuadranteId] || presetMap.cuadrilla;
    setForm((prev) => ({
      ...prev,
      id: null,
      titulo: '',
      prioridad: preset.prioridad,
      ambito_ejecucion: preset.ambito_ejecucion,
      tipo_registro: preset.tipo_registro,
    }));
    setFormPreselectedCuadrante(cuadranteId);
    setShowNewForm(true);
    setTimeout(() => {
      const el = document.getElementById('input-titulo-nueva-tarea');
      if (el) {
        el.focus();
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }, 100);
  }

  // Matriz Eisenhower 2x2 sobre pendientes activos (filtrados por tipo si aplica; excluye Notas / General pasivas)
  const eisenhowerQuadrants = useMemo(() => {
    const activos = tareasUnificadas.filter((t) => {
      if (getTareaEstado(t) === 'completada') return false;
      if (isNotaPasiva(t)) return false;
      if (filterTipoRegistro !== 'TODAS') {
        if (parseTareaMeta(t).tipo_registro !== filterTipoRegistro) return false;
      }
      return true;
    });
    const hoyIso = new Date().toISOString().slice(0, 10);
    const en3Dias = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
    const en7Dias = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);

    const hacer_ya = [];
    const planificar = [];
    const cuadrilla = [];
    const radar = [];

    activos.forEach((t) => {
      const manual = cuadranteOverrides[String(t.id)] || t.cuadrante;
      if (manual && VALID_CUADRANTES.includes(manual)) {
        if (manual === 'hacer_ya') hacer_ya.push(t);
        else if (manual === 'planificar') planificar.push(t);
        else if (manual === 'cuadrilla') cuadrilla.push(t);
        else radar.push(t);
        return;
      }

      const meta = parseTareaMeta(t);
      const pr = t.prioridad || 'Media';
      const esVencidaOPronto = Boolean(t.fecha_limite && t.fecha_limite <= en3Dias);
      const esLargoPlazo = Boolean(t.fecha_limite && t.fecha_limite > en7Dias);
      const esPersonalCampo =
        /luis|alex|cabrera|campo|peon|empleado/i.test(t.responsable || '') ||
        meta.ambito === 'Empleados / Campo';

      if (pr === 'Urgente' || esVencidaOPronto) {
        hacer_ya.push(t);
      } else if (
        meta.tipo_registro === 'Gestión & Decisiones' ||
        pr === 'Alta' ||
        esLargoPlazo
      ) {
        planificar.push(t);
      } else if (
        esPersonalCampo ||
        meta.tipo_registro === 'Infraestructura & Mantenimiento' ||
        meta.tipo_registro === 'Hacienda & Sanidad'
      ) {
        cuadrilla.push(t);
      } else {
        radar.push(t);
      }
    });

    return {
      q1: hacer_ya,
      q2: planificar,
      q3: cuadrilla,
      q4: radar,
      total: activos.length,
    };
  }, [tareasUnificadas, filterTipoRegistro, cuadranteOverrides]);

  function getEisenhowerCountdown(fechaLimite, refDateIso = null) {
    if (!fechaLimite) return null;
    const targetIso = String(fechaLimite).slice(0, 10);
    const baseIso = refDateIso || new Date().toISOString().slice(0, 10);
    const tMs = Date.parse(`${targetIso}T00:00:00Z`);
    const bMs = Date.parse(`${baseIso}T00:00:00Z`);
    if (Number.isNaN(tMs) || Number.isNaN(bMs)) return null;
    const diff = Math.round((tMs - bMs) / 86400000);
    if (diff === 0) {
      return { diff, short: 'HOY', paren: '(HOY)', cls: 'bg-rose-100 text-rose-800 border-rose-200' };
    }
    if (diff === 1) {
      return { diff, short: 'en 1 día', paren: '(en 1 día)', cls: 'bg-amber-100 text-amber-900 border-amber-200' };
    }
    if (diff > 1) {
      return { diff, short: `en ${diff} días`, paren: `(en ${diff} días)`, cls: 'bg-slate-100 text-slate-700 border-slate-200' };
    }
    return {
      diff,
      short: `vencida hace ${Math.abs(diff)} d`,
      paren: `(vencida hace ${Math.abs(diff)} d)`,
      cls: 'bg-rose-100 text-rose-900 border-rose-300',
    };
  }

  // Exportar Matriz Eisenhower (2×2) en PDF A4 Apaisado (landscape) minimalista con checkboxes vectoriales
  function handleExportarEisenhowerPDF() {
    try {
      const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
      const pageW = doc.internal.pageSize.getWidth();
      const pageH = doc.internal.pageSize.getHeight();
      const margin = 12;

      const hoyIso = new Date().toISOString().slice(0, 10);
      const fechaHoy = formatFechaAR(hoyIso);

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(13);
      doc.setTextColor(15, 23, 42);
      doc.text('ESTANCIA SAN JOSÉ — MATRIZ EISENHOWER (2×2)', margin, 13.5);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.5);
      doc.setTextColor(100, 116, 139);
      doc.text(`Impreso el ${fechaHoy} · ${eisenhowerQuadrants.total} pendientes activos`, pageW - margin, 13.5, { align: 'right' });

      doc.setDrawColor(21, 128, 61);
      doc.setLineWidth(0.5);
      doc.line(margin, 16.5, pageW - margin, 16.5);

      const gap = 5.5;
      const footerReserve = 12;
      const topY = 20;
      const boxW = (pageW - margin * 2 - gap) / 2;
      const boxH = (pageH - topY - margin - footerReserve - gap) / 2;

      const quads = [
        {
          title: '1. HACER YA',
          horizon: 'Plazo objetivo: Hoy – 72 hs',
          items: eisenhowerQuadrants.q1,
          col: 0,
          row: 0,
          accent: [190, 18, 60],
        },
        {
          title: '2. PLANIFICAR',
          horizon: 'Plazo objetivo: Próximos 7 a 30 días',
          items: eisenhowerQuadrants.q2,
          col: 1,
          row: 0,
          accent: [180, 83, 9],
        },
        {
          title: '3. CUADRILLA / DELEGAR',
          horizon: 'Plazo objetivo: Esta semana (2 – 7 días)',
          items: eisenhowerQuadrants.q3,
          col: 0,
          row: 1,
          accent: [3, 105, 161],
        },
        {
          title: '4. EN RADAR',
          horizon: 'Plazo objetivo: Seguimiento / Sin urgencia',
          items: eisenhowerQuadrants.q4,
          col: 1,
          row: 1,
          accent: [71, 85, 105],
        },
      ];

      quads.forEach((q) => {
        const x = margin + q.col * (boxW + gap);
        const y = topY + q.row * (boxH + gap);

        doc.setFillColor(255, 255, 255);
        doc.setDrawColor(203, 213, 225);
        doc.setLineWidth(0.3);
        doc.roundedRect(x, y, boxW, boxH, 2, 2, 'FD');

        // Cabecera minimalista con horizonte de resolución
        doc.setFillColor(248, 250, 252);
        doc.roundedRect(x, y, boxW, 10.5, 2, 2, 'F');
        doc.setDrawColor(q.accent[0], q.accent[1], q.accent[2]);
        doc.setLineWidth(0.75);
        doc.line(x, y + 10.5, x + boxW, y + 10.5);

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8.5);
        doc.setTextColor(q.accent[0], q.accent[1], q.accent[2]);
        doc.text(`${q.title} (${q.items.length})`, x + 3.5, y + 4.8);

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.2);
        doc.setTextColor(100, 116, 139);
        doc.text(q.horizon, x + 3.5, y + 8.6);

        let curY = y + 15.2;
        const maxY = y + boxH - 3.5;

        if (q.items.length === 0) {
          doc.setFont('helvetica', 'italic');
          doc.setFontSize(8);
          doc.setTextColor(148, 163, 184);
          doc.text('Sin pendientes en este cuadrante.', x + 3.5, curY);
        } else {
          q.items.forEach((it, idx) => {
            if (curY > maxY) return;

            // Checkbox vectorial cuadrado real (3.2 x 3.2 mm)
            doc.setDrawColor(71, 85, 105);
            doc.setLineWidth(0.35);
            doc.rect(x + 3.5, curY - 2.6, 3.2, 3.2);

            const textStartX = x + 8.5;
            const availW = boxW - 11.5;

            const cd = getEisenhowerCountdown(it.fecha_limite, hoyIso);
            const datePart = it.fecha_limite
              ? `${formatFechaAR(it.fecha_limite)}${cd ? ` · ${cd.short}` : ''}`
              : '';
            const respPart = it.responsable ? `[${it.responsable}]` : '';
            const metaText = [respPart, datePart].filter(Boolean).join('  ');

            // Título en negrita oscura (#0F172A)
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(8.2);
            doc.setTextColor(15, 23, 42);
            const titleLines = doc.splitTextToSize(String(it.titulo || ''), availW);
            titleLines.forEach((ln) => {
              if (curY <= maxY) {
                doc.text(ln, textStartX, curY);
                curY += 3.8;
              }
            });

            // Meta línea sutil (responsable + fecha · días restantes)
            if (metaText && curY <= maxY) {
              doc.setFont('helvetica', 'normal');
              doc.setFontSize(7.2);
              doc.setTextColor(cd && cd.diff <= 0 ? 190 : 100, cd && cd.diff <= 0 ? 18 : 116, cd && cd.diff <= 0 ? 60 : 139);
              doc.text(metaText, textStartX, curY - 0.3);
              curY += 3.4;
            }

            // Línea divisoria tenue entre filas (#E2E8F0)
            if (idx < q.items.length - 1 && curY <= maxY - 1) {
              doc.setDrawColor(226, 232, 240);
              doc.setLineWidth(0.2);
              doc.line(x + 3.5, curY - 1.2, x + boxW - 3.5, curY - 1.2);
              curY += 2.2;
            } else {
              curY += 1.5;
            }
          });
        }
      });

      // Pie de página minimalista con fecha de emisión y línea para notas de campo
      const footY = pageH - 7.5;
      doc.setDrawColor(226, 232, 240);
      doc.setLineWidth(0.3);
      doc.line(margin, footY - 4.5, pageW - margin, footY - 4.5);

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.8);
      doc.setTextColor(100, 116, 139);
      doc.text(`Fecha de emisión: ${fechaHoy}`, margin, footY);
      doc.text(
        'Notas de campo: ________________________________________________________________________________________',
        margin + 48,
        footY
      );

      doc.save(`San_Jose_Matriz_Eisenhower_${hoyIso}.pdf`);
      notify?.('Matriz Eisenhower exportada a PDF A4 apaisado.', 'success');
    } catch (err) {
      notify?.(`Error generando PDF: ${err.message}`, 'error');
    }
  }

  // Exportar Lista de Compras en PDF imprimible con casillas [ ]
  async function handleExportarListaComprasPDF() {
    const compras = tareasUnificadas.filter((t) => {
      const { tipo_registro } = parseTareaMeta(t);
      return tipo_registro === 'Compras' && getTareaEstado(t) !== 'completada';
    });
    if (compras.length === 0) {
      notify?.('No hay ítems pendientes en Lista de Compras para imprimir.', 'info');
      return;
    }
    try {
      const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
      const pageWidth = doc.internal.pageSize.getWidth();
      const pageHeight = doc.internal.pageSize.getHeight();
      const margin = 14;
      const contentWidth = pageWidth - margin * 2;

      await drawSanJosePdfHeader(doc, {
        title: 'LISTA DE COMPRAS — ESTABLECIMIENTO SAN JOSÉ',
        subtitle: `Pendientes activos (${compras.length} ítems) · Para llevar impreso`,
        fechaOperacion,
      });

      let y = 46;
      doc.setFillColor(241, 245, 249);
      doc.rect(margin, y, contentWidth, 8, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.5);
      doc.setTextColor(15, 23, 42);
      doc.text('[ ]', margin + 2, y + 5.5);
      doc.text('Ítem / Cantidad / Detalle', margin + 12, y + 5.5);
      doc.text('Plazo / Horizonte', margin + 106, y + 5.5);
      doc.text('Prioridad', margin + 146, y + 5.5);
      y += 10;

      compras.forEach((item) => {
        const meta = parseTareaMeta(item);
        const plazoTxt =
          meta.plazo_compra || (item.fecha_limite ? formatFechaAR(item.fecha_limite) : 'Sin plazo');
        const detalleLines = doc.splitTextToSize(
          [item.titulo, meta.observacionesLimpias ? `Indicaciones: ${meta.observacionesLimpias}` : '']
            .filter(Boolean)
            .join('\n'),
          90
        );
        const rowH = Math.max(9, detalleLines.length * 4.5 + 3);
        if (y + rowH > pageHeight - 16) {
          doc.addPage();
          y = 18;
        }
        // Casilla [ ] imprimible
        doc.setDrawColor(71, 85, 105);
        doc.rect(margin + 2, y + 1, 4.5, 4.5);

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(9);
        doc.setTextColor(15, 23, 42);
        doc.text(detalleLines[0] || '', margin + 12, y + 4.5);

        if (detalleLines.length > 1) {
          doc.setFont('helvetica', 'normal');
          doc.setFontSize(8);
          doc.setTextColor(71, 85, 105);
          doc.text(detalleLines.slice(1), margin + 12, y + 9);
        }

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8.5);
        doc.setTextColor(51, 65, 85);
        doc.text(String(plazoTxt).slice(0, 22), margin + 106, y + 4.5);
        doc.text(String(item.prioridad || 'Media'), margin + 146, y + 4.5);

        doc.setDrawColor(226, 232, 240);
        doc.line(margin, y + rowH, margin + contentWidth, y + rowH);
        y += rowH + 1.5;
      });

      const safeDate = new Date().toISOString().slice(0, 10);
      doc.save(`SanJose_Lista_Compras_${safeDate}.pdf`);
      notify?.('✓ PDF Lista de Compras descargado.', 'success');
    } catch (err) {
      notify?.(`Error generando PDF de compras: ${err.message}`, 'error');
    }
  }

  // Agregar Tarea (blindado: si por algún motivo form trae id, actualiza por id en vez de duplicar)
  async function handleAddTarea(e) {
    e.preventDefault();
    if (!form.titulo.trim()) {
      notify?.('Completá el título de la tarea', 'error');
      return;
    }
    setSaving(true);
    try {
      const tipoFinal = form.tipo_registro || 'Infraestructura & Mantenimiento';
      const obsCodificadas = encodeTareaObservaciones(form.observaciones, {
        tipo_registro: tipoFinal,
        es_obra: tipoFinal === 'Infraestructura & Mantenimiento' && Boolean(form.es_obra),
        agendar_calendario: Boolean(form.agendar_calendario),
        plazo_compra: tipoFinal === 'Compras' ? form.plazo_compra : '',
        ambito_ejecucion: form.ambito_ejecucion || 'Empleados',
        duracion_estimada: form.duracion_estimada || '',
      });
      const payload = {
        titulo: form.titulo.trim(),
        categoria:
          form.categoria ||
          (tipoFinal === 'Compras'
            ? 'Compras'
            : tipoFinal === 'Hacienda & Sanidad'
            ? 'Sanidad'
            : tipoFinal === 'Gestión & Decisiones'
            ? 'Gestión'
            : 'General'),
        potrero_numero:
          potrerosMulti.length > 0
            ? potrerosMulti[0]
            : form.potrero_numero
            ? parseInt(form.potrero_numero, 10)
            : null,
        infraestructura_nombre:
          form.infraestructura_nombre.trim() || trazaVinculada || null,
        prioridad: tipoFinal === 'Notas / General' ? (form.prioridad || null) : (form.prioridad || 'Media'),
        fecha_limite: form.fecha_limite || null,
        responsable: form.responsable.trim() || null,
        observaciones:
          (potrerosMulti.length > 1 || trazaVinculada
            ? `${obsCodificadas || ''} [UBIC:${JSON.stringify({
                potreros: potrerosMulti,
                traza: trazaVinculada || null,
              })}]`.trim()
            : obsCodificadas) || null,
      };

      if (form.id) {
        const { error } = await supabase
          .from('tareas_campo')
          .update(payload)
          .eq('id', form.id);
        if (error) throw error;
        notify?.(`Registro "${payload.titulo}" actualizado correctamente.`, 'success');
      } else {
        const { data: insertedRows, error } = await supabase
          .from('tareas_campo')
          .insert({
            ...payload,
            estado: 'pendiente',
            completada: false,
            avances: [],
          })
          .select();
        if (error) throw error;
        const created = Array.isArray(insertedRows) ? insertedRows[0] : insertedRows;
        if (formPreselectedCuadrante && created?.id != null) {
          await handleMoveTareaCuadrante(created, formPreselectedCuadrante);
        }
        if (filterTipoRegistro !== 'TODAS' && filterTipoRegistro !== tipoFinal) {
          setFilterTipoRegistro(tipoFinal);
          notify?.(`Guardado en ${tipoFinal}.`, 'success');
        } else {
          notify?.('Registro guardado exitosamente en Cuaderno de Campo.', 'success');
        }
      }
      setFormPreselectedCuadrante(null);
      setPotrerosMulti([]);
      setTrazaVinculada('');
      setManualFormFields({ ambito: false, categoria: false, agendar: false });
      const resetDefaults = getDefaultsForTipoRegistro(tipoFinal);
      setForm({
        titulo: '',
        tipo_registro: tipoFinal,
        es_obra: resetDefaults.es_obra,
        ambito_ejecucion: resetDefaults.ambito_ejecucion,
        duracion_estimada: '',
        categoria: resetDefaults.categoria,
        potrero_numero: '',
        infraestructura_nombre: '',
        prioridad: resetDefaults.prioridad,
        fecha_limite: '',
        plazo_compra: '',
        responsable: '',
        observaciones: '',
        agendar_calendario: resetDefaults.agendar_calendario,
      });
      setShowNewForm(false);
      await onRefresh?.();
    } catch (err) {
      console.error('Error creando tarea:', err);
      notify?.(`Error al crear la tarea: ${err.message}`, 'error');
    } finally {
      setSaving(false);
    }
  }

  // Toggle 1-clic de "Agendar en Calendario" desde la lista del Cuaderno de Campo
  async function handleToggleEnCalendario(tarea) {
    if (!tarea || tarea._source === 'sanidad_legacy') return;
    try {
      const meta = parseTareaMeta(tarea);
      const nextVal = !meta.agendar_calendario;
      const vetMatch = String(tarea.observaciones || '').match(/\[VET_ID:[^\]]+\]/i);
      const ubicMatch = String(tarea.observaciones || '').match(/\[UBIC:[^\]]+\]/i);
      const baseObs = [vetMatch?.[0], meta.observacionesLimpias, ubicMatch?.[0]]
        .filter(Boolean)
        .join(' ')
        .trim();
      const obsNueva = encodeTareaObservaciones(baseObs, {
        tipo_registro: meta.tipo_registro,
        es_obra: meta.es_obra,
        agendar_calendario: nextVal,
        plazo_compra: meta.plazo_compra,
        ambito_ejecucion: meta.ambito_ejecucion,
        duracion_estimada: meta.duracion_estimada,
      });
      const { error } = await supabase
        .from('tareas_campo')
        .update({ observaciones: obsNueva })
        .eq('id', tarea.id);
      if (error) throw error;
      notify?.(
        nextVal
          ? `Fijada en Calendario${tarea.fecha_limite ? ` (${formatFechaAR(tarea.fecha_limite)})` : ''}`
          : 'Quitada de fijadas en Calendario',
        'success'
      );
      await onRefresh?.({ silent: true });
    } catch (err) {
      notify?.(`Error al actualizar calendario: ${err.message}`, 'error');
    }
  }

  // Acción rápida: convertir una "Notas / General" en tarea de otra categoría conservando todos sus datos
  async function handleConvertirNotaATarea(tarea, nuevoTipo) {
    if (!tarea || !nuevoTipo || tarea._source === 'sanidad_legacy') return;
    try {
      const meta = parseTareaMeta(tarea);
      const vetMatch = String(tarea.observaciones || '').match(/\[VET_ID:[^\]]+\]/i);
      const baseObs = vetMatch ? `${vetMatch[0]} ${meta.observacionesLimpias}`.trim() : meta.observacionesLimpias;
      const obsNueva = encodeTareaObservaciones(baseObs, {
        tipo_registro: nuevoTipo,
        es_obra: meta.es_obra,
        agendar_calendario: nuevoTipo !== 'Compras' && nuevoTipo !== 'Notas / General',
        plazo_compra: meta.plazo_compra,
        ambito_ejecucion:
          nuevoTipo === 'Hacienda & Sanidad' || nuevoTipo === 'Infraestructura & Mantenimiento'
            ? 'Empleados'
            : 'Administración',
        duracion_estimada: meta.duracion_estimada,
      });
      const { error } = await supabase
        .from('tareas_campo')
        .update({
          observaciones: obsNueva,
          prioridad: tarea.prioridad || 'Media',
        })
        .eq('id', tarea.id);
      if (error) throw error;
      notify?.(`Nota convertida a "${nuevoTipo}".`, 'success');
      await onRefresh?.({ silent: true });
    } catch (err) {
      notify?.(`Error al convertir nota: ${err.message}`, 'error');
    }
  }

  // Cambiar Estado Directo (Pendiente / En Curso / Completada)
  async function handleChangeEstado(t, nuevoEstado) {
    try {
      const isCompletada = nuevoEstado === 'completada';
      const fechaComp = isCompletada
        ? fechaOperacion || new Date().toISOString().slice(0, 10)
        : null;

      if (t._source === 'sanidad_legacy' && t._legacyId != null) {
        const { error: errLeg } = await supabase
          .from('eventos_sanitarios')
          .update({ realizado: isCompletada })
          .eq('id', t._legacyId);
        if (errLeg) throw errLeg;
      } else {
        const { error } = await supabase
          .from('tareas_campo')
          .update({
            estado: nuevoEstado,
            completada: isCompletada,
            fecha_completada: fechaComp,
          })
          .eq('id', t.id);

        if (error) throw error;
      }

      const msgs = {
        en_curso: `Tarea "${t.titulo}" marcada como 🚧 En Curso.`,
        completada: `Tarea "${t.titulo}" marcada como ✅ Realizada.`,
        pendiente: `Tarea "${t.titulo}" reactivada como ⏳ Pendiente.`,
      };
      notify?.(msgs[nuevoEstado] || 'Estado actualizado.', 'success');
      await onRefresh?.();
    } catch (err) {
      console.error('Error actualizando estado de tarea:', err);
      notify?.(`Error al actualizar estado: ${err.message}`, 'error');
    }
  }

  // Toggle rápido entre completada y pendiente
  async function handleToggleCompletada(t) {
    const est = getTareaEstado(t);
    const nuevo = est === 'completada' ? 'pendiente' : 'completada';
    await handleChangeEstado(t, nuevo);
  }

  // Registrar Avance Diario en la Bitácora
  async function handleSaveAvance(t) {
    if (!avanceDraft.nota.trim()) {
      notify?.('Escribí una nota describiendo el avance realizado.', 'error');
      return;
    }
    setSavingAvance(true);
    try {
      const fechaHoy = fechaOperacion || new Date().toISOString().slice(0, 10);
      const nuevoAvance = {
        id: Date.now(),
        fecha: fechaHoy,
        autor: avanceDraft.autor?.trim() || t.responsable || 'Personal de Campo',
        nota: avanceDraft.nota.trim(),
        porcentaje:
          avanceDraft.porcentaje !== ''
            ? Math.min(100, Math.max(0, Number(avanceDraft.porcentaje)))
            : null,
      };

      const avancesPrevios = Array.isArray(t.avances) ? t.avances : [];
      const nuevosAvances = [...avancesPrevios, nuevoAvance];

      // Al guardar avance en tarea 'pendiente', pasarla automáticamente a 'en_curso'
      const estActual = getTareaEstado(t);
      const nuevoEstado = estActual === 'pendiente' ? 'en_curso' : estActual;

      const { error } = await supabase
        .from('tareas_campo')
        .update({
          avances: nuevosAvances,
          estado: nuevoEstado,
          completada: false,
        })
        .eq('id', t.id);

      if (error) throw error;

      notify?.(
        `¡Avance registrado! La tarea quedó ${nuevoEstado === 'en_curso' ? 'En Curso' : 'actualizada'}.`,
        'success'
      );
      setActiveAvanceFormId(null);
      setAvanceDraft({ nota: '', autor: '', porcentaje: '' });
      setExpandedAvances((prev) => ({ ...prev, [t.id]: true }));
      await onRefresh?.();
    } catch (err) {
      console.error('Error guardando avance:', err);
      notify?.(`Error al registrar avance: ${err.message}`, 'error');
    } finally {
      setSavingAvance(false);
    }
  }

  // Eliminar Tarea
  async function handleDeleteTarea(t) {
    const ok = await confirmAction({
      title: `¿Eliminar tarea "${t.titulo}"?`,
      description: 'Esta labor operativa será removida permanentemente del cuaderno de campo.',
      confirmText: 'Sí, eliminar',
      variant: 'danger',
    });
    if (!ok) return;
    try {
      if (t._source === 'sanidad_legacy' && t._legacyId != null) {
        const { error: errLeg } = await supabase
          .from('eventos_sanitarios')
          .delete()
          .eq('id', t._legacyId);
        if (errLeg) throw errLeg;
      } else {
        const { error } = await supabase.from('tareas_campo').delete().eq('id', t.id);
        if (error) throw error;
      }
      notify?.('Tarea eliminada correctamente.');
      await onRefresh?.();
    } catch (err) {
      console.error('Error eliminando tarea:', err);
      notify?.(`Error al eliminar la tarea: ${err.message}`, 'error');
    }
  }

  // Guardar Edición de Tarea (siempre UPDATE estricto por id único, nunca INSERT ni clave por título)
  async function handleSaveEditTarea(e) {
    e.preventDefault();
    if (!editingTarea || editingTarea.id == null) {
      notify?.('No se pudo identificar el ID único de la tarea a editar.', 'error');
      return;
    }
    if (!editingTarea.titulo?.trim()) {
      notify?.('El título de la tarea no puede estar vacío.', 'error');
      return;
    }
    setSavingEdit(true);
    try {
      const est = editingTarea.estado || (editingTarea.completada ? 'completada' : 'pendiente');
      const isComp = est === 'completada';
      const prevMeta = parseTareaMeta(editingTarea);
      const obsCodificadas = encodeTareaObservaciones(
        editingTarea.observacionesLimpias !== undefined
          ? editingTarea.observacionesLimpias
          : editingTarea.observaciones,
        {
          tipo_registro: editingTarea.tipo_registro || prevMeta.tipo_registro,
          agendar_calendario:
            editingTarea.agendar_calendario !== undefined
              ? Boolean(editingTarea.agendar_calendario)
              : prevMeta.agendar_calendario,
          plazo_compra:
            editingTarea.plazo_compra !== undefined
              ? editingTarea.plazo_compra
              : prevMeta.plazo_compra,
          ambito_ejecucion: editingTarea.ambito_ejecucion || prevMeta.ambito_ejecucion,
          duracion_estimada:
            editingTarea.duracion_estimada !== undefined
              ? editingTarea.duracion_estimada
              : prevMeta.duracion_estimada,
        }
      );
      const payload = {
        titulo: editingTarea.titulo.trim(),
        categoria: editingTarea.categoria,
        potrero_numero: editingTarea.potrero_numero
          ? parseInt(editingTarea.potrero_numero, 10)
          : null,
        infraestructura_nombre: editingTarea.infraestructura_nombre?.trim() || null,
        prioridad: editingTarea.prioridad,
        fecha_limite: editingTarea.fecha_limite || null,
        responsable: editingTarea.responsable?.trim() || null,
        observaciones: obsCodificadas || null,
        estado: est,
        completada: isComp,
        fecha_completada: isComp
          ? editingTarea.fecha_completada || fechaOperacion || new Date().toISOString().slice(0, 10)
          : null,
      };

      const { error } = await supabase
        .from('tareas_campo')
        .update(payload)
        .eq('id', editingTarea.id);

      if (error) throw error;
      notify?.(`Tarea "${payload.titulo}" actualizada correctamente.`, 'success');
      setEditingTarea(null);
      await onRefresh?.();
    } catch (err) {
      console.error('Error actualizando tarea:', err);
      notify?.(`Error al actualizar la tarea: ${err.message}`, 'error');
    } finally {
      setSavingEdit(false);
    }
  }

  // ==========================================
  // ESTADO SOLAPA 2: CUADERNO VETERINARIO
  // ==========================================
  const [cuadernoVet, setCuadernoVet] = useState([]);
  const [loadingVet, setLoadingVet] = useState(false);
  const [vetSearch, setVetSearch] = useState('');
  const [vetFilterEstado, setVetFilterEstado] = useState('TODAS');
  const [vetFilterCategoria, setVetFilterCategoria] = useState('TODAS');
  const [vetFilterDesde, setVetFilterDesde] = useState('');
  const [vetFilterHasta, setVetFilterHasta] = useState('');
  const [vetIaTasksModal, setVetIaTasksModal] = useState(null); // { vetItem, tasks: [{ checked, titulo, categoria, prioridad, fecha_limite, potrero_numero }] }
  const [detectingVetTasksId, setDetectingVetTasksId] = useState(null);
  const [savingVetIaTasks, setSavingVetIaTasks] = useState(false);

  const getTareasVinculadasVet = (vetId) => {
    const tag = `[VET_ID:${vetId}]`;
    return (tareas || []).filter(
      (t) =>
        String(t.vet_record_id || '') === String(vetId) ||
        String(t.observaciones || '').includes(tag) ||
        String(t.descripcion || '').includes(tag)
    );
  };

  const handleDetectarTareasVetIA = async (vetItem) => {
    if (!vetItem) return;
    // Resetear cualquier estado previo del modal para no mezclar fichas entre sí
    setVetIaTasksModal(null);
    setDetectingVetTasksId(vetItem.id);
    try {
      // Solo tareas ya vinculadas a ESTE vet_record_id específico
      const vincExistentes = getTareasVinculadasVet(vetItem.id);
      const existentesTitulos = vincExistentes.map((t) => String(t.titulo || '').trim()).filter(Boolean);
      const rodeosActivosTxt = (rodeos || [])
        .map((r) => `${r.nombre} (${calcRodeoCabezas(r)} cab., P#${r.potrero_numero ?? 's/p'})`)
        .join('; ');

      const tieneCamposEstructurados = Boolean(
        String(vetItem.diagnostico || '').trim() ||
        String(vetItem.tratamiento_indicado || '').trim() ||
        String(vetItem.recomendaciones || '').trim()
      );
      // Evitar incluir transcripcion_ia si ya existen campos estructurados (puede contener la hoja completa de otros rodeos)
      const texto = [
        `ID Ficha: ${vetItem.id}`,
        `Fecha visita: ${vetItem.fecha || ''}`,
        `Tipo labor: ${vetItem.tipo_labor || ''}`,
        `Rodeo vinculado: ${vetItem.rodeo_nombre || 'General'}`,
        `Diagnóstico: ${vetItem.diagnostico || ''}`,
        `Tratamiento: ${vetItem.tratamiento_indicado || ''}`,
        `Medicamentos: ${vetItem.medicamentos_usados || ''}`,
        `Recomendaciones: ${vetItem.recomendaciones || ''}`,
        !tieneCamposEstructurados && vetItem.transcripcion_ia
          ? `Transcripción literal: ${vetItem.transcripcion_ia}`
          : '',
      ]
        .filter(Boolean)
        .join('\n');

      const rodeoObj = (rodeos || []).find(
        (r) => String(r.id) === String(vetItem.rodeo_id) || r.nombre === vetItem.rodeo_nombre
      );
      const potDefault = rodeoObj?.potrero_numero != null ? String(rodeoObj.potrero_numero) : '';

      const headers = await getGeminiAuthHeaders();
      const res = await fetch('/api/gemini', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: 'gemini-2.5-flash',
          contents: [
            {
              role: 'user',
              parts: [
                {
                  text: `Sos asesor veterinario y de gestión ganadera de Estancia San José.
Analizá EXCLUSIVAMENTE la intervención veterinaria de esta única ficha (Rodeo: ${vetItem.rodeo_nombre || 'General'}, Fecha: ${vetItem.fecha || ''}) e ignorá cualquier referencia a otros rodeos o fichas ajenas.
Extraé tareas concretas, atómicas y separadas (ej: si menciona vacunar terneros con Mancha/Neumonía y vacas con Carbunclo, separá cada vacunación en su propia tarea y agregá tarea de compra/verificación de dosis si corresponde).
PROHIBIDO devolver títulos genéricos como "Seguimiento vet: ...". Usá siempre verbos de acción concretos ("Aplicar 2da dosis...", "Comprar dosis de...", "Retirar toros de...").
Si dice "en enero" sugerí "2027-01-05" (o el mes siguiente correspondiente a la fecha de visita); si dice "en 15 días", calculá la fecha exacta desde ${vetItem.fecha || new Date().toISOString().slice(0, 10)}.

Rodeos activos del campo (solo referencia de nombres): ${rodeosActivosTxt || 'No especificados'}
Tareas ya creadas para esta ficha (no duplicar): ${existentesTitulos.join(' | ') || 'Ninguna'}

Devolvé ÚNICAMENTE un JSON válido:
{"tareas":[{"title":"...","kind":"campo | compra | recordatorio","category":"Sanidad | Hacienda | Compras | Aguadas | Alambrados | General","rodeo_or_lot":"...","priority":"Alta | Normal","due_date":"YYYY-MM-DD o null","reason":"..."}]}

INTERVENCIÓN ÚNICA:
${texto}`,
                },
              ],
            },
          ],
        }),
      });

      if (!res.ok) {
        throw new Error(`El servidor de IA devolvió HTTP ${res.status}`);
      }
      const data = await res.json();
      const rawText = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
      const jsonMatch = rawText.match(/\{[\s\S]*\}/);
      if (!jsonMatch) {
        throw new Error('La IA no devolvió un JSON estructurado válido.');
      }
      const obj = JSON.parse(jsonMatch[0]);
      const parsedTasks = Array.isArray(obj?.tareas) ? obj.tareas : [];

      const normTitle = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
      const existingNorms = existentesTitulos.map(normTitle);

      setVetIaTasksModal({
        vetItem,
        tasks: parsedTasks.map((t, i) => {
          const tit = String(t.title || t.titulo || '').trim();
          const yaCreada = existingNorms.some((ex) => ex && tit && (ex.includes(normTitle(tit).slice(0, 18)) || normTitle(tit).includes(ex.slice(0, 18))));
          const destinoInit =
            t.kind === 'compra'
              ? 'Compras'
              : t.kind === 'recordatorio'
              ? 'Notas / General'
              : 'Hacienda & Sanidad';
          const fechaInit =
            (t.due_date || t.fecha_limite) && /^\d{4}-\d{2}-\d{2}$/.test(t.due_date || t.fecha_limite)
              ? (t.due_date || t.fecha_limite)
              : '';
          return {
            _id: `vt-${i}-${Date.now()}`,
            checked: !yaCreada,
            yaCreada,
            titulo: tit || 'Tarea operativa',
            destino: destinoInit,
            rodeo_or_lot: t.rodeo_or_lot || vetItem.rodeo_nombre || '',
            categoria: t.category || t.categoria || (t.kind === 'compra' ? 'Compras' : 'Sanidad'),
            prioridad: t.priority === 'Alta' || t.prioridad === 'Alta' ? 'Alta' : 'Normal',
            fecha_limite: fechaInit,
            agendar_calendario: destinoInit === 'Hacienda & Sanidad' && Boolean(fechaInit),
            reason: t.reason || '',
            potrero_numero: potDefault,
          };
        }),
      });
    } catch (err) {
      notify?.(`No se pudo analizar con IA (${err.message}). Reintentá o cargá la tarea manualmente.`, 'error');
    } finally {
      setDetectingVetTasksId(null);
    }
  };

  const handleConfirmCrearTareasVetIA = async () => {
    if (!vetIaTasksModal) return;
    const aprobadas = (vetIaTasksModal.tasks || []).filter((t) => t.checked && t.titulo.trim());
    if (aprobadas.length === 0) {
      setVetIaTasksModal(null);
      return;
    }
    setSavingVetIaTasks(true);
    try {
      const vetItem = vetIaTasksModal.vetItem;
      const tag = `[VET_ID:${vetItem.id}]`;
      for (const tk of aprobadas) {
        const destinoFinal = tk.destino || 'Hacienda & Sanidad';
        const obsBase = `${tag} Derivada de indicación veterinaria (${vetItem.rodeo_nombre || 'General'} · ${formatFechaAR(vetItem.fecha)})`;
        const obsConMeta = encodeTareaObservaciones(obsBase, {
          tipo_registro: destinoFinal,
          agendar_calendario:
            tk.agendar_calendario !== undefined
              ? Boolean(tk.agendar_calendario)
              : destinoFinal !== 'Compras' && destinoFinal !== 'Notas / General',
          ambito_ejecucion:
            destinoFinal === 'Hacienda & Sanidad' || destinoFinal === 'Infraestructura & Mantenimiento'
              ? 'Empleados'
              : 'Administración',
        });
        const payload = {
          titulo: tk.titulo.trim(),
          categoria: destinoFinal === 'Compras' ? 'Compras' : tk.categoria || 'Sanidad',
          prioridad: tk.prioridad || 'Normal',
          estado: 'pendiente',
          completada: false,
          fecha_limite: tk.fecha_limite || null,
          potrero_numero: tk.potrero_numero ? parseInt(tk.potrero_numero, 10) : null,
          observaciones: obsConMeta,
        };
        const { error } = await supabase.from('tareas_campo').insert(payload);
        if (error) throw error;
      }
      notify?.(`Se crearon ${aprobadas.length} tarea(s) vinculadas en Cuaderno de Campo.`, 'success');
      setVetIaTasksModal(null);
      await onRefresh?.({ silent: true });
    } catch (err) {
      notify?.(`Error creando tareas vinculadas: ${err.message}`, 'error');
    } finally {
      setSavingVetIaTasks(false);
    }
  };
  const [showVetModal, setShowVetModal] = useState(false);
  const [scanningVetIA, setScanningVetIA] = useState(false);

  // Importar IA Multidestino (Tareas & Recorridas | Cuaderno Veterinario | Movimientos Pactados)
  const [showSmartImportModal, setShowSmartImportModal] = useState(false);
  const [smartImportText, setSmartImportText] = useState('');
  const [smartImportAnalyzing, setSmartImportAnalyzing] = useState(false);
  const [smartImportSaving, setSmartImportSaving] = useState(false);
  const [smartImportItems, setSmartImportItems] = useState([]);

  // Mini Asistente "Ordenar semana (IA)" (on-demand, liviano y accionable)
  const DIAS_SEMANA_OPTS = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
  const [showOrdenarSemanaModal, setShowOrdenarSemanaModal] = useState(false);
  const [diasEnCampo, setDiasEnCampo] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('sanjose_dias_campo_v1') || 'null');
      if (Array.isArray(saved) && saved.length > 0) return saved;
    } catch {
      // ignore
    }
    return ['Lun', 'Mar', 'Mié', 'Jue', 'Vie'];
  });
  const [enfoqueSemana, setEnfoqueSemana] = useState('semana'); // 'semana' | 'hoy' | 'vencidas'
  const [ordenarSemanaLoading, setOrdenarSemanaLoading] = useState(false);
  const [ordenarSemanaApplying, setOrdenarSemanaApplying] = useState(false);
  const [ordenarSemanaResult, setOrdenarSemanaResult] = useState(null);
  const [ordenarSemanaError, setOrdenarSemanaError] = useState('');

  const toggleDiaEnCampo = (dia) => {
    setDiasEnCampo((prev) => {
      const next = prev.includes(dia) ? prev.filter((d) => d !== dia) : [...prev, dia];
      const safe = next.length > 0 ? next : [dia];
      try {
        localStorage.setItem('sanjose_dias_campo_v1', JSON.stringify(safe));
      } catch {
        // ignore
      }
      return safe;
    });
  };

  const buildDeterministicOrdenarFallback = (pendList, todayLocal) => {
    const sorted = [...pendList].sort((a, b) => {
      const aVenc = a.vencida ? 0 : 1;
      const bVenc = b.vencida ? 0 : 1;
      if (aVenc !== bVenc) return aVenc - bVenc;
      const aBio = a.tipo_registro === 'Hacienda & Sanidad' ? 0 : 1;
      const bBio = b.tipo_registro === 'Hacienda & Sanidad' ? 0 : 1;
      if (aBio !== bBio) return aBio - bBio;
      return String(a.fecha_limite || '9999-12-31').localeCompare(String(b.fecha_limite || '9999-12-31'));
    });
    const campoItems = sorted.filter((t) => t.ambito === 'Empleados');
    const remotoItems = sorted.filter((t) => t.ambito !== 'Empleados');
    const planDias = diasEnCampo.map((dia, idx) => ({
      dia,
      items: campoItems
        .filter((_, i) => i % Math.max(1, diasEnCampo.length) === idx)
        .slice(0, 3)
        .map((t) => ({ task_id: t.id, motivo: t.vencida ? 'Vencida · priorizar en recorrida' : 'Programada en recorrida' })),
    })).filter((d) => d.items.length > 0);

    return {
      diagnostico: `Ordenamiento rápido sin IA (${todayLocal}): ${pendList.filter((t) => t.vencida).length} tareas vencidas detectadas. Priorizá primero hacienda/sanidad y aguadas, y resolvé compras/gestión desde oficina.`,
      hacer_ya: sorted.slice(0, 4).map((t) => ({
        task_id: t.id,
        motivo: t.vencida ? 'Vencida' : t.tipo_registro,
      })),
      plan_por_dias: planDias,
      remoto_oficina: remotoItems.slice(0, 6).map((t) => ({
        task_id: t.id,
        motivo: `${t.tipo_registro} (resolución remota)`,
      })),
      delegar_personal: campoItems.slice(0, 5).map((t) => ({
        task_id: t.id,
        responsable: t.responsable || 'Personal de campo',
        nota: t.potrero ? `Potrero ${t.potrero}` : 'Recorrida general',
      })),
      sugerencias_limpieza: sorted
        .filter((t) => (t.prioridad === 'Urgente' || t.prioridad === 'Alta') && t.tipo_registro !== 'Hacienda & Sanidad')
        .slice(0, 4)
        .map((t) => ({
          _checked: false,
          task_id: t.id,
          accion: 'bajar_prioridad',
          nueva_prioridad: 'Media',
          nueva_fecha: '',
          fijar_calendario: false,
          motivo: 'Desinflar urgentes para focalizar en lo crítico de la semana.',
        })),
    };
  };

  const handleRunOrdenarSemana = async () => {
    setOrdenarSemanaLoading(true);
    setOrdenarSemanaError('');
    setOrdenarSemanaResult(null);

    const todayLocal = new Date().toISOString().slice(0, 10);
    const pendRaw = (tareas || []).filter((t) => getTareaEstado(t) !== 'completada');
    const pendById = new Map(pendRaw.map((t) => [String(t.id), t]));

    const pendCompact = pendRaw.map((t) => {
      const m = parseTareaMeta(t);
      return {
        id: String(t.id),
        titulo: t.titulo,
        tipo_registro: m.tipo_registro,
        ambito: m.ambito_ejecucion,
        potrero: t.potrero_numero ?? null,
        responsable: t.responsable || null,
        fecha_limite: t.fecha_limite || null,
        prioridad: t.prioridad || 'Media',
        vencida: Boolean(t.fecha_limite && t.fecha_limite < todayLocal),
      };
    });

    if (pendCompact.length === 0) {
      setOrdenarSemanaError('No hay tareas pendientes en Tareas & Recorridas para ordenar.');
      setOrdenarSemanaLoading(false);
      return;
    }

    const lim30 = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
    const sanContext = (eventosSanitarios || [])
      .filter((e) => !e.realizado && e.fecha_programada && String(e.fecha_programada).slice(0, 10) <= lim30)
      .slice(0, 10)
      .map((e) => `${String(e.fecha_programada).slice(0, 10)}: ${e.nombre_protocolo || e.titulo || e.tipo}`);

    try {
      const headers = await getGeminiAuthHeaders();
      const enfoqueTxt =
        enfoqueSemana === 'hoy'
          ? 'Solo hoy'
          : enfoqueSemana === 'vencidas'
          ? 'Despejar vencidas'
          : 'Semana completa';

      const res = await fetch('/api/gemini', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: 'gemini-2.5-flash',
          contents: [
            {
              role: 'user',
              parts: [
                {
                  text: `Sos asesor operativo de Estancia San José (Las Flores, Buenos Aires, horario -03:00).
Fecha actual local: ${todayLocal}.
Días disponibles en el campo: ${diasEnCampo.join(', ')}.
Enfoque elegido: ${enfoqueTxt}.

Reglas estrictas:
1. Priorizá primero lo biológico/crítico (agua, hacienda, sanidad, plazos reproductivos como retiro de toros).
2. Agrupá tareas de campo por potrero/cercanía para no duplicar viajes.
3. Separá lo que se resuelve remoto/oficina (Compras, Gestión & Decisiones, llamados) de lo que requiere presencia en el campo.
4. En sugerencias_limpieza proponé bajar_prioridad o reprogramar tareas que inflan falsamente las urgentes sin frenar la semana.
5. NUNCA inventes tareas ni IDs: usá EXCLUSIVAMENTE los "id" exactos del array TAREAS_PENDIENTES.

Contexto solo lectura — Plan Sanitario próximo/atrasado: ${sanContext.join(' | ') || 'Ninguno'}

TAREAS_PENDIENTES:
${JSON.stringify(pendCompact)}

Devolvé ÚNICAMENTE JSON válido:
{"diagnostico":"máx 2-3 líneas directas","hacer_ya":[{"task_id":"...","motivo":"..."}],"plan_por_dias":[{"dia":"Lun","items":[{"task_id":"...","motivo":"..."}]}],"remoto_oficina":[{"task_id":"...","motivo":"..."}],"delegar_personal":[{"task_id":"...","responsable":"...","nota":"..."}],"sugerencias_limpieza":[{"task_id":"...","accion":"bajar_prioridad | reprogramar | fijar_calendario","nueva_prioridad":"Media | Baja | Alta | null","nueva_fecha":"YYYY-MM-DD o null","fijar_calendario":false,"motivo":"..."}]}`,
                },
              ],
            },
          ],
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const txt = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
      const m = txt.match(/\{[\s\S]*\}/);
      if (!m) throw new Error('JSON inválido');
      const parsed = JSON.parse(m[0]);

      // Validar que TODOS los task_id existan en pendById
      const validId = (id) => id != null && pendById.has(String(id));
      const cleanRes = {
        diagnostico: String(parsed.diagnostico || '').trim(),
        hacer_ya: (Array.isArray(parsed.hacer_ya) ? parsed.hacer_ya : []).filter((x) => validId(x?.task_id)).slice(0, 5),
        plan_por_dias: (Array.isArray(parsed.plan_por_dias) ? parsed.plan_por_dias : [])
          .filter((d) => diasEnCampo.includes(d?.dia))
          .map((d) => ({
            dia: d.dia,
            items: (Array.isArray(d.items) ? d.items : []).filter((x) => validId(x?.task_id)),
          }))
          .filter((d) => d.items.length > 0),
        remoto_oficina: (Array.isArray(parsed.remoto_oficina) ? parsed.remoto_oficina : []).filter((x) => validId(x?.task_id)),
        delegar_personal: (Array.isArray(parsed.delegar_personal) ? parsed.delegar_personal : []).filter((x) => validId(x?.task_id)),
        sugerencias_limpieza: (Array.isArray(parsed.sugerencias_limpieza) ? parsed.sugerencias_limpieza : [])
          .filter((x) => validId(x?.task_id))
          .map((x) => ({
            ...x,
            _checked: true,
          })),
      };
      setOrdenarSemanaResult(cleanRes);
    } catch (err) {
      setOrdenarSemanaError(
        `No se pudo consultar la IA (${err.message}). Podés reintentar o usar el ordenamiento rápido sin IA.`
      );
      setOrdenarSemanaResult(buildDeterministicOrdenarFallback(pendCompact, todayLocal));
    } finally {
      setOrdenarSemanaLoading(false);
    }
  };

  const handleApplyOrdenarSemana = async () => {
    if (!ordenarSemanaResult) return;
    const toApply = (ordenarSemanaResult.sugerencias_limpieza || []).filter((s) => s._checked);
    if (toApply.length === 0) return;
    setOrdenarSemanaApplying(true);
    try {
      for (const s of toApply) {
        const orig = (tareas || []).find((t) => String(t.id) === String(s.task_id));
        if (!orig) continue;
        const patch = {};
        if (s.nueva_prioridad && ['Urgente', 'Alta', 'Media', 'Baja'].includes(s.nueva_prioridad)) {
          patch.prioridad = s.nueva_prioridad;
        }
        if (s.nueva_fecha && /^\d{4}-\d{2}-\d{2}$/.test(String(s.nueva_fecha))) {
          patch.fecha_limite = String(s.nueva_fecha);
        }
        if (s.fijar_calendario) {
          const meta = parseTareaMeta(orig);
          patch.observaciones = encodeTareaObservaciones(meta.observacionesLimpias, {
            tipo_registro: meta.tipo_registro,
            es_obra: meta.es_obra,
            agendar_calendario: true,
            plazo_compra: meta.plazo_compra,
            ambito_ejecucion: meta.ambito_ejecucion,
            duracion_estimada: meta.duracion_estimada,
          });
        }
        if (Object.keys(patch).length > 0) {
          const { error } = await supabase.from('tareas_campo').update(patch).eq('id', orig.id);
          if (error) throw error;
        }
      }
      notify?.(`Se aplicaron ${toApply.length} cambio(s) en Cuaderno de Campo.`, 'success');
      setShowOrdenarSemanaModal(false);
      await onRefresh?.({ silent: true });
    } catch (err) {
      notify?.(`Error aplicando cambios: ${err.message}`, 'error');
    } finally {
      setOrdenarSemanaApplying(false);
    }
  };

  const handleAnalyzeSmartImport = async () => {
    const raw = String(smartImportText || '').trim();
    if (!raw) {
      notify?.('Pegá primero el texto, nota o mensaje que querés analizar.', 'warning');
      return;
    }
    setSmartImportAnalyzing(true);
    try {
      const todayLocal = new Date().toISOString().slice(0, 10);
      const pistaSolapa =
        activeSolapa === 'veterinario'
          ? 'veterinario'
          : activeSolapa === 'movimientos'
          ? 'movimiento'
          : 'tarea';
      const rodeosTxt = (rodeos || []).map((r) => `${r.nombre} (P#${r.potrero_numero ?? 's/p'})`).join(', ');
      const potrerosTxt = (potreros || []).map((p) => `P#${p.numero} ${p.nombre || ''}`.trim()).join(', ');

      const headers = await getGeminiAuthHeaders();
      const res = await fetch('/api/gemini', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: 'gemini-2.5-flash',
          contents: [
            {
              role: 'user',
              parts: [
                {
                  text: `Sos asistente operativo de Estancia San José (Las Flores, Buenos Aires).
Fecha actual local: ${todayLocal}.
Pestaña activa del usuario (usar SOLO como pista si el texto es ambiguo): ${pistaSolapa}.
Rodeos existentes: ${rodeosTxt || 'No especificados'}.
Potreros existentes: ${potrerosTxt || 'No especificados'}.

Separá el siguiente texto en 1 o varios ítems atómicos y clasificá cada uno en su destino real:
- "tarea": tareas operativas, mantenimiento, compras, gestión o notas (ej: "comprar alambre y revisar molino del 14" -> 2 tareas).
- "veterinario": SOLO si es una indicación clínica, diagnóstico, tacto, ecografía, tratamiento o visita veterinaria.
- "movimiento": SOLO si habla claramente de traslados, apartes, ventas, compras o ingresos de hacienda con destino/cantidad.

Devolvé ÚNICAMENTE un JSON válido:
{"items":[{"destino":"tarea | veterinario | movimiento","titulo":"título conciso","tipo_registro":"Hacienda & Sanidad | Infraestructura & Mantenimiento | Compras | Gestión & Decisiones | Notas / General","ambito_ejecucion":"Empleados | Administración","prioridad":"Urgente | Alta | Media | Baja","fecha_limite":"YYYY-MM-DD o null","potrero_numero":null,"rodeo_nombre":null,"responsable":null,"observaciones":"","tipo_labor":"Sanidad / Tratamiento","diagnostico":"","tratamiento_indicado":"","cantidad_cabezas":null,"rodeo_destino":null}]}

TEXTO A ANALIZAR:
${raw}`,
                },
              ],
            },
          ],
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const txt = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
      const m = txt.match(/\{[\s\S]*\}/);
      if (!m) throw new Error('La IA no devolvió un JSON válido.');
      const parsed = JSON.parse(m[0]);
      const arr = Array.isArray(parsed?.items) ? parsed.items : [];
      if (arr.length === 0) {
        notify?.('No se detectaron ítems accionables en el texto.', 'warning');
        setSmartImportItems([]);
        return;
      }
      setSmartImportItems(
        arr.map((it, idx) => {
          const dest = ['tarea', 'veterinario', 'movimiento'].includes(it.destino)
            ? it.destino
            : pistaSolapa;
          const tipoReg = TIPOS_REGISTRO_CUADERNO.includes(it.tipo_registro)
            ? it.tipo_registro
            : 'Infraestructura & Mantenimiento';
          const fLim =
            it.fecha_limite && /^\d{4}-\d{2}-\d{2}$/.test(String(it.fecha_limite))
              ? String(it.fecha_limite)
              : '';
          return {
            _id: `si-${idx}-${Date.now()}`,
            checked: true,
            destino: dest,
            titulo: String(it.titulo || '').trim() || 'Registro importado',
            tipo_registro: tipoReg,
            ambito_ejecucion:
              it.ambito_ejecucion === 'Administración' ? 'Administración' : 'Empleados',
            prioridad: ['Urgente', 'Alta', 'Media', 'Baja'].includes(it.prioridad)
              ? it.prioridad
              : 'Media',
            fecha_limite: fLim,
            potrero_numero: it.potrero_numero != null && it.potrero_numero !== '' ? Number(it.potrero_numero) : null,
            rodeo_nombre: it.rodeo_nombre || '',
            responsable: it.responsable || '',
            observaciones: it.observaciones || '',
            tipo_labor: it.tipo_labor || 'Sanidad / Tratamiento',
            diagnostico: it.diagnostico || it.observaciones || '',
            tratamiento_indicado: it.tratamiento_indicado || '',
            cantidad_cabezas: it.cantidad_cabezas != null ? Number(it.cantidad_cabezas) : null,
            rodeo_destino: it.rodeo_destino || '',
          };
        })
      );
    } catch (err) {
      notify?.(`No se pudo analizar con IA (${err.message}). Reintentá.`, 'error');
    } finally {
      setSmartImportAnalyzing(false);
    }
  };

  const handleSaveSmartImport = async () => {
    const selected = (smartImportItems || []).filter((it) => it.checked && it.titulo.trim());
    if (selected.length === 0) return;
    setSmartImportSaving(true);
    let cTareas = 0;
    let cVet = 0;
    let cMov = 0;
    try {
      const todayLocal = new Date().toISOString().slice(0, 10);
      for (const it of selected) {
        if (it.destino === 'veterinario') {
          const { error } = await supabase.from('cuaderno_veterinario').insert({
            fecha: it.fecha_limite || todayLocal,
            veterinario: 'Dr. Veterinario',
            rodeo_nombre: it.rodeo_nombre || 'General',
            tipo_labor: it.tipo_labor || 'Sanidad / Tratamiento',
            diagnostico: it.diagnostico || it.titulo,
            tratamiento_indicado: it.tratamiento_indicado || '',
            recomendaciones: it.observaciones || '',
            estado: 'pendiente',
          });
          if (error) throw error;
          cVet += 1;
        } else if (it.destino === 'movimiento') {
          const { error } = await supabase.from('movimientos_pactados').insert({
            fecha_pactada: it.fecha_limite || todayLocal,
            tipo_movimiento: it.titulo,
            rodeo_origen: it.rodeo_nombre || 'General',
            rodeo_destino: it.rodeo_destino || '',
            cantidad_cabezas: it.cantidad_cabezas || 0,
            prioridad: it.prioridad || 'Media',
            estado: 'pendiente',
            observaciones: it.observaciones || it.titulo,
          });
          if (error) throw error;
          cMov += 1;
        } else {
          const obsEncoded = encodeTareaObservaciones(it.observaciones || '', {
            tipo_registro: it.tipo_registro,
            agendar_calendario:
              it.tipo_registro !== 'Compras' && it.tipo_registro !== 'Notas / General',
            ambito_ejecucion: it.ambito_ejecucion || 'Empleados',
          });
          const { error } = await supabase.from('tareas_campo').insert({
            titulo: it.titulo.trim(),
            categoria:
              it.tipo_registro === 'Compras'
                ? 'Compras'
                : it.tipo_registro === 'Hacienda & Sanidad'
                ? 'Sanidad'
                : 'General',
            prioridad: it.tipo_registro === 'Notas / General' ? null : it.prioridad || 'Media',
            fecha_limite: it.fecha_limite || null,
            potrero_numero: it.potrero_numero || null,
            responsable: it.responsable || null,
            estado: 'pendiente',
            completada: false,
            observaciones: obsEncoded,
          });
          if (error) throw error;
          cTareas += 1;
        }
      }
      const resumen = [
        cTareas ? `${cTareas} tarea(s)` : null,
        cVet ? `${cVet} vet` : null,
        cMov ? `${cMov} mov.` : null,
      ]
        .filter(Boolean)
        .join(', ');
      notify?.(`Importación IA guardada: ${resumen}.`, 'success');
      setShowSmartImportModal(false);
      setSmartImportText('');
      setSmartImportItems([]);
      await onRefresh?.({ silent: true });
      if (cVet > 0) await fetchCuadernoVet?.();
    } catch (err) {
      notify?.(`Error guardando importación IA: ${err.message}`, 'error');
    } finally {
      setSmartImportSaving(false);
    }
  };
  const [editingVetItem, setEditingVetItem] = useState(null);
  const [expandedVetTranscriptId, setExpandedVetTranscriptId] = useState(null);
  const [vetFilterRodeo, setFilterVetRodeo] = useState('TODOS');

  const [vetForm, setVetForm] = useState({
    fecha: fechaOperacion || new Date().toISOString().slice(0, 10),
    veterinario: 'Dr. Veterinario',
    rodeo_id: '',
    rodeo_nombre: '',
    tipo_labor: 'Tacto Rectal',
    diagnostico: '',
    tratamiento_indicado: '',
    medicamentos_usados: '',
    recomendaciones: '',
    observaciones: '',
    transcripcion_ia: '',
  });

  const fetchCuadernoVet = async () => {
    setLoadingVet(true);
    try {
      const { data, error } = await supabase
        .from('cuaderno_veterinario')
        .select('*')
        .order('fecha', { ascending: false })
        .order('id', { ascending: false });
      if (error) throw error;
      setCuadernoVet(data || []);
    } catch (err) {
      console.error('Error cargando cuaderno_veterinario:', err);
    } finally {
      setLoadingVet(false);
    }
  };

  const handleOpenNewVet = () => {
    setEditingVetItem(null);
    setVetForm({
      fecha: fechaOperacion || new Date().toISOString().slice(0, 10),
      veterinario: 'Dr. Veterinario San José',
      rodeo_id: rodeos[0]?.id ? String(rodeos[0].id) : '',
      rodeo_nombre: rodeos[0]?.nombre || '',
      tipo_labor: 'Tacto Rectal',
      diagnostico: '',
      tratamiento_indicado: '',
      medicamentos_usados: '',
      recomendaciones: '',
      observaciones: '',
      transcripcion_ia: '',
      cabezas_pasadas: '',
      prenadas: '',
      vacias: '',
      condicion_corporal: '',
      pactar_movimiento: false,
      mov_destino_nombre: '',
      mov_cantidad: '',
      mov_descripcion: '',
    });
    setShowVetModal(true);
  };

  const handleOpenEditVet = (item) => {
    setEditingVetItem(item);
    setVetForm({
      fecha: item.fecha || '',
      veterinario: item.veterinario || '',
      rodeo_id: item.rodeo_id ? String(item.rodeo_id) : '',
      rodeo_nombre: item.rodeo_nombre || '',
      tipo_labor: item.tipo_labor || 'Tacto Rectal',
      diagnostico: item.diagnostico || '',
      tratamiento_indicado: item.tratamiento_indicado || '',
      medicamentos_usados: item.medicamentos_usados || '',
      recomendaciones: item.recomendaciones || '',
      observaciones: item.observaciones || '',
      transcripcion_ia: item.transcripcion_ia || '',
    });
    setShowVetModal(true);
  };

  const [vetPreviewBlocks, setVetPreviewBlocks] = useState([]);
  const [savingVetBlocks, setSavingVetBlocks] = useState(false);

  const handleScanHojaVet = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setScanningVetIA(true);
    notify?.('Analizando libreta veterinaria (foto/PDF) con IA...', 'info');
    try {
      const res = await transcribirHojaCuadernoVeterinarioIA(file, rodeos);
      const rawBloques = Array.isArray(res?.bloques) && res.bloques.length > 0 ? res.bloques : res ? [res] : [];
      if (rawBloques.length > 0) {
        const mapped = rawBloques.map((b, idx) => {
          const rName = String(b.rodeo_vinculado || b.rodeo_nombre || '').trim();
          const matched =
            rName && rodeos.length > 0
              ? rodeos.find((r) => r.nombre.toLowerCase().includes(rName.toLowerCase()))
              : null;
          const ccVal = b.condicion_corporal != null && !Number.isNaN(parseFloat(b.condicion_corporal))
            ? String(b.condicion_corporal)
            : '';
          const movDet = b.movimiento_detectado && b.movimiento_detectado.descripcion ? b.movimiento_detectado : null;
          const rawDiag = String(b.diagnostico_hallazgos || b.diagnostico || '').trim();
          const numPasadas = Number(b.cabezas_pasadas) || 0;
          const numPrenadas = Number(b.prenadas) || 0;
          const numVacias = Number(b.vacias) || 0;
          const metricParts = [];
          if (numPasadas > 0) metricParts.push(`${numPasadas} pasadas`);
          if (numPrenadas > 0) {
            const pct = numPasadas > 0 ? ` (${Math.round((numPrenadas / numPasadas) * 100)}%)` : '';
            metricParts.push(`${numPrenadas} preñadas${pct}`);
          }
          if (numVacias > 0) metricParts.push(`${numVacias} vacías`);
          if (ccVal) metricParts.push(`CC ${ccVal}`);
          const metricResumen = metricParts.length > 0 ? `Resultado: ${metricParts.join(' · ')}` : '';
          const diagCompleto =
            metricResumen && !rawDiag.toLowerCase().includes('preñad') && !rawDiag.toLowerCase().includes('vacía')
              ? [metricResumen, rawDiag].filter(Boolean).join(' — ')
              : rawDiag || metricResumen;

          return {
            _key: `vet-b-${Date.now()}-${idx}`,
            selected: true,
            fecha: b.fecha || fechaOperacion || new Date().toISOString().slice(0, 10),
            veterinario: b.veterinario || 'Dr. Veterinario San José',
            rodeo_id: matched ? String(matched.id) : '',
            rodeo_nombre: matched ? matched.nombre : rName,
            tipo_labor: b.tipo_labor || 'Ecografía / Tacto',
            cabezas_pasadas: numPasadas,
            prenadas: numPrenadas,
            vacias: numVacias,
            condicion_corporal: ccVal,
            diagnostico: diagCompleto,
            tratamiento_indicado: b.tratamiento_indicado || '',
            medicamentos_usados: b.medicamentos_usados || '',
            recomendaciones: b.recomendaciones_personal || b.recomendaciones || '',
            movimiento_detectado: movDet,
            generar_movimiento: Boolean(movDet),
            actualizar_cc: Boolean(ccVal && matched),
            transcripcion_ia: res?.transcripcion_texto_completo || '',
          };
        });
        setVetPreviewBlocks(mapped);
        setActiveSolapa('veterinario');
        notify?.(`✓ ${mapped.length} bloque(s) veterinarios detectados. Revisá y confirmá.`, 'success');
      }
    } catch (err) {
      console.error('Error en escaneo IA:', err);
      notify?.(`Error al transcribir libreta: ${err.message}`, 'error');
    } finally {
      setScanningVetIA(false);
      e.target.value = '';
    }
  };

  const handleConfirmVetBlocks = async () => {
    const chosen = vetPreviewBlocks.filter((b) => b.selected);
    if (chosen.length === 0) {
      notify?.('Seleccioná al menos un bloque para guardar.', 'error');
      return;
    }
    setSavingVetBlocks(true);
    try {
      let movsCreados = 0;
      let ccActualizadas = 0;

      for (const b of chosen) {
        const rodeoObj = rodeos.find((r) => String(r.id) === String(b.rodeo_id)) || null;
        const metaTag =
          b.cabezas_pasadas > 0 || b.prenadas > 0 || b.vacias > 0 || b.condicion_corporal
            ? ` [VET_META:${JSON.stringify({
                cabezas_pasadas: Number(b.cabezas_pasadas) || 0,
                prenadas: Number(b.prenadas) || 0,
                vacias: Number(b.vacias) || 0,
                condicion_corporal: b.condicion_corporal ? parseFloat(b.condicion_corporal) : null,
              })}]`
            : '';

        await supabase.from('cuaderno_veterinario').insert({
          fecha: b.fecha,
          veterinario: b.veterinario?.trim() || 'Médico Veterinario',
          rodeo_id: rodeoObj?.id || null,
          rodeo_nombre: rodeoObj?.nombre || b.rodeo_nombre?.trim() || null,
          tipo_labor: b.tipo_labor || 'Ecografía / Tacto',
          diagnostico: b.diagnostico?.trim() || null,
          tratamiento_indicado: b.tratamiento_indicado?.trim() || null,
          medicamentos_usados: b.medicamentos_usados?.trim() || null,
          recomendaciones: b.recomendaciones?.trim() || null,
          observaciones: `${b.movimiento_detectado?.descripcion || ''}${metaTag}`.trim() || null,
          transcripcion_ia: b.transcripcion_ia || null,
        });

        if (b.actualizar_cc && rodeoObj && b.condicion_corporal) {
          const ccNum = parseFloat(String(b.condicion_corporal).replace(',', '.'));
          if (!Number.isNaN(ccNum) && ccNum >= 1 && ccNum <= 5) {
            await supabase
              .from('rodeos')
              .update({ condicion_corporal: ccNum })
              .eq('id', rodeoObj.id);
            ccActualizadas += 1;
          }
        }

        if (b.generar_movimiento && b.movimiento_detectado?.descripcion) {
          await supabase.from('movimientos_pactados').insert({
            fecha_programada: b.fecha,
            titulo: b.movimiento_detectado.descripcion,
            rodeo_origen_nombre: b.movimiento_detectado.rodeo_origen || rodeoObj?.nombre || null,
            rodeo_destino_nombre: b.movimiento_detectado.rodeo_destino || null,
            estado: 'Pendiente',
            observaciones: `Generado desde Cuaderno Veterinario (${b.tipo_labor})`,
          });
          movsCreados += 1;
        }
      }

      setVetPreviewBlocks([]);
      await fetchCuadernoVet();
      await onRefresh?.({ silent: true });
      notify?.(
        `✓ ${chosen.length} registro(s) guardados en Cuaderno Veterinario${
          movsCreados ? ` · ${movsCreados} movimiento(s) pactado(s)` : ''
        }${ccActualizadas ? ` · ${ccActualizadas} CC actualizada(s)` : ''}.`,
        'success'
      );
    } catch (err) {
      notify?.(`Error guardando bloques veterinarios: ${err.message}`, 'error');
    } finally {
      setSavingVetBlocks(false);
    }
  };

  const handleSaveVet = async (e) => {
    e.preventDefault();
    try {
      const rodeoObj = rodeos.find((r) => String(r.id) === String(vetForm.rodeo_id));
      const hasMetrics =
        Number(vetForm.cabezas_pasadas) > 0 ||
        Number(vetForm.prenadas) > 0 ||
        Number(vetForm.vacias) > 0 ||
        Boolean(vetForm.condicion_corporal);
      const vetMetaTag = hasMetrics
        ? ` [VET_META:${JSON.stringify({
            cabezas_pasadas: Number(vetForm.cabezas_pasadas) || 0,
            prenadas: Number(vetForm.prenadas) || 0,
            vacias: Number(vetForm.vacias) || 0,
            condicion_corporal: vetForm.condicion_corporal ? parseFloat(vetForm.condicion_corporal) : null,
          })}]`
        : '';
      const payload = {
        fecha: vetForm.fecha,
        veterinario: vetForm.veterinario?.trim() || 'Médico Veterinario',
        rodeo_id: rodeoObj?.id || null,
        rodeo_nombre: rodeoObj?.nombre || vetForm.rodeo_nombre?.trim() || null,
        tipo_labor: vetForm.tipo_labor,
        diagnostico: vetForm.diagnostico?.trim() || null,
        tratamiento_indicado: vetForm.tratamiento_indicado?.trim() || null,
        medicamentos_usados: vetForm.medicamentos_usados?.trim() || null,
        recomendaciones: vetForm.recomendaciones?.trim() || null,
        observaciones: `${vetForm.observaciones?.trim() || ''}${vetMetaTag}`.trim() || null,
        transcripcion_ia: vetForm.transcripcion_ia || null,
        updated_at: new Date().toISOString(),
      };

      if (editingVetItem) {
        const { error } = await supabase
          .from('cuaderno_veterinario')
          .update(payload)
          .eq('id', editingVetItem.id);
        if (error) throw error;
        notify?.('Entrada del Cuaderno Veterinario actualizada.', 'success');
      } else {
        const { error } = await supabase.from('cuaderno_veterinario').insert(payload);
        if (error) throw error;
        if (vetForm.pactar_movimiento && (vetForm.mov_descripcion?.trim() || vetForm.mov_destino_nombre)) {
          await supabase.from('movimientos_pactados').insert({
            fecha_programada: vetForm.fecha,
            titulo:
              vetForm.mov_descripcion?.trim() ||
              `Aparte ${vetForm.mov_cantidad ? `${vetForm.mov_cantidad} cab. ` : ''}hacia ${
                vetForm.mov_destino_nombre || 'rodeo destino'
              }`,
            rodeo_origen_nombre: rodeoObj?.nombre || vetForm.rodeo_nombre || null,
            rodeo_destino_nombre: vetForm.mov_destino_nombre || null,
            estado: 'Pendiente',
            observaciones: `Derivado de ${vetForm.tipo_labor}`,
          });
        }
        notify?.('Nueva indicación veterinaria guardada.', 'success');
      }
      setShowVetModal(false);
      setEditingVetItem(null);
      await fetchCuadernoVet();
    } catch (err) {
      notify?.(`Error al guardar en Cuaderno Veterinario: ${err.message}`, 'error');
    }
  };

  const handleDeleteVet = async (item) => {
    const ok = await confirmAction({
      title: `¿Eliminar entrada sanitaria del ${item.fecha}?`,
      description: `Labor: ${item.tipo_labor}. Se borrará el registro clínico del cuaderno veterinario de manga.`,
      confirmText: 'Sí, eliminar',
      variant: 'danger',
    });
    if (!ok) return;
    try {
      const { error } = await supabase.from('cuaderno_veterinario').delete().eq('id', item.id);
      if (error) throw error;
      notify?.('Registro veterinario eliminado.');
      await fetchCuadernoVet();
    } catch (err) {
      notify?.(`Error al eliminar: ${err.message}`, 'error');
    }
  };

  // ==========================================
  // HELPERS DE FORMATEO LIMPIO DE RODEOS Y POTREROS
  // ==========================================
  const formatPotreroLabel = (potreroNum) => {
    if (potreroNum === null || potreroNum === undefined || potreroNum === '') return 'Sin potrero asignado';
    const p = potreros.find((pot) => Number(pot.numero) === Number(potreroNum));
    return p ? `Pot. ${p.numero} - ${p.nombre}` : `Pot. ${potreroNum}`;
  };

  const formatRodeoOption = (rodeo) => {
    if (!rodeo) return '';
    const potLabel = formatPotreroLabel(rodeo.potrero_numero);
    const total = calcRodeoCabezas(rodeo);
    return `${rodeo.nombre} · ${potLabel} (${total} cab.)`;
  };

  // ==========================================
  // ESTADO SOLAPA 3: MOVIMIENTOS PACTADOS
  // ==========================================
  const [movimientosPactados, setMovimientosPactados] = useState([]);
  const [loadingMovs, setLoadingMovs] = useState(false);
  const [showMovModal, setShowMovModal] = useState(false);
  const [ejecutandoMovId, setEjecutandoMovId] = useState(null);
  const [movFilter, setMovFilter] = useState('PENDIENTES'); // 'PENDIENTES' | 'EJECUTADOS' | 'TODOS'

  const [movForm, setMovForm] = useState({
    fecha_pactada: fechaOperacion || new Date().toISOString().slice(0, 10),
    tipo_movimiento: 'Cambio de Potrero', // 'Cambio de Potrero' | 'Pase Parcial / Aparte' | 'Aparte a Rodeo Nuevo'
    rodeo_origen_id: '',
    rodeo_destino_id: '',
    potrero_origen: '',
    potrero_destino: '',
    nuevo_rodeo_nombre: '',
    nuevo_rodeo_rol: 'Plantel Cría',
    cantidades: {
      vacas: 0,
      terneros_machos: 0,
      terneros_hembras: 0,
      vaquillonas: 0,
      toros: 0,
    },
    ejecutar_inmediato: false,
    prioridad: 'Alta',
    responsable: 'Capataz de Campo',
    motivo: '',
  });

  const fetchMovimientosPactados = async () => {
    setLoadingMovs(true);
    try {
      const { data, error } = await supabase
        .from('movimientos_pactados')
        .select('*')
        .order('created_at', { ascending: false });
      if (error) throw error;
      setMovimientosPactados(data || []);
    } catch (err) {
      console.error('Error cargando movimientos_pactados:', err);
    } finally {
      setLoadingMovs(false);
    }
  };

  useEffect(() => {
    fetchCuadernoVet();
    fetchMovimientosPactados();
  }, []);

  const handleOpenNewMov = () => {
    const firstRodeo = rodeos[0];
    const secondRodeo = rodeos[1] || rodeos[0];
    setMovForm({
      fecha_pactada: fechaOperacion || new Date().toISOString().slice(0, 10),
      tipo_movimiento: 'Cambio de Potrero',
      rodeo_origen_id: firstRodeo?.id ? String(firstRodeo.id) : '',
      rodeo_destino_id: secondRodeo?.id ? String(secondRodeo.id) : '',
      potrero_origen: firstRodeo?.potrero_numero != null ? String(firstRodeo.potrero_numero) : '',
      potrero_destino: '',
      nuevo_rodeo_nombre: '',
      nuevo_rodeo_rol: 'Plantel Cría',
      cantidades: {
        vacas: firstRodeo?.vacas || 0,
        terneros_machos: firstRodeo?.terneros_machos || 0,
        terneros_hembras: firstRodeo?.terneros_hembras || 0,
        vaquillonas: firstRodeo?.vaquillonas_reposicion || 0,
        toros: (firstRodeo?.toros_padres || 0) + (firstRodeo?.toritos || 0),
      },
      ejecutar_inmediato: false,
      prioridad: 'Alta',
      responsable: 'Capataz de Campo',
      motivo: '',
    });
    setShowMovModal(true);
  };

  // Lógica unificada de ejecución de movimientos (tanto en diferido como inmediata)
  const executeMovimientoLogic = async (mov) => {
    const hoy = new Date().toISOString().slice(0, 10);
    const cants = mov.cantidades || {};

    // CASO 1: Aparte a Rodeo Nuevo (Destete / Lote Nuevo)
    if (mov.tipo_movimiento === 'Aparte a Rodeo Nuevo' || (!mov.rodeo_destino_id && mov.rodeo_destino_nombre)) {
      const orig = rodeos.find((r) => String(r.id) === String(mov.rodeo_origen_id));
      if (!orig) throw new Error('No se encontró el rodeo de origen para realizar el aparte.');

      const vVacas = Math.min(Math.max(0, parseInt(cants.vacas, 10) || 0), orig.vacas || 0);
      const vTM = Math.min(Math.max(0, parseInt(cants.terneros_machos, 10) || 0), orig.terneros_machos || 0);
      const vTH = Math.min(Math.max(0, parseInt(cants.terneros_hembras, 10) || 0), orig.terneros_hembras || 0);
      const vVaq = Math.min(Math.max(0, parseInt(cants.vaquillonas, 10) || 0), orig.vaquillonas_reposicion || 0);
      const vToros = Math.min(Math.max(0, parseInt(cants.toros, 10) || 0), (orig.toros_padres || 0) + (orig.toritos || 0));

      const totalApartadas = vVacas + vTM + vTH + vVaq + vToros;
      if (totalApartadas <= 0) {
        throw new Error('Debe especificar al menos 1 cabeza a apartar para crear el nuevo rodeo.');
      }

      // 1. Descontar del origen
      const origUpd = {
        vacas: Math.max(0, (orig.vacas || 0) - vVacas),
        terneros_machos: Math.max(0, (orig.terneros_machos || 0) - vTM),
        terneros_hembras: Math.max(0, (orig.terneros_hembras || 0) - vTH),
        terneros: Math.max(0, (orig.terneros || 0) - (vTM + vTH)),
        vaquillonas_reposicion: Math.max(0, (orig.vaquillonas_reposicion || 0) - vVaq),
        toros_padres: Math.max(0, (orig.toros_padres || 0) - vToros),
        fecha_actualizacion: hoy,
      };
      origUpd.total_cabezas = calcRodeoCabezas({ ...orig, ...origUpd });

      const { error: errOrig } = await supabase.from('rodeos').update(origUpd).eq('id', orig.id);
      if (errOrig) throw errOrig;

      // 2. Crear nuevo rodeo en Supabase
      const potNum = mov.potrero_destino ? parseInt(mov.potrero_destino, 10) : null;
      const nuevoNombre = mov.rodeo_destino_nombre?.trim() || `Apartado ${orig.nombre}`;
      const nuevoRol = cants.rol || mov.rol || 'Plantel Cría';

      const newRodeoPayload = {
        nombre: nuevoNombre,
        rol_protocolo: nuevoRol,
        potrero_numero: potNum,
        vacas: vVacas,
        terneros: vTM + vTH,
        terneros_machos: vTM,
        terneros_hembras: vTH,
        vaquillonas_reposicion: vVaq,
        toros_padres: vToros,
        toritos: 0,
        vacas_cut: 0,
        total_cabezas: totalApartadas,
        condicion_corporal: orig.condicion_corporal || 3.0,
        fecha_actualizacion: hoy,
        observaciones: `Apartado de "${orig.nombre}" el ${formatFechaAR(hoy)}.${mov.motivo ? ' ' + mov.motivo : ''}`.trim(),
        estado_observaciones: `Apartado de "${orig.nombre}" el ${formatFechaAR(hoy)}.${mov.motivo ? ' ' + mov.motivo : ''}`.trim(),
      };

      const { data: insertedRodeo, error: errIns } = await supabase
        .from('rodeos')
        .insert(newRodeoPayload)
        .select()
        .single();
      if (errIns) throw errIns;

      // 3. Si tiene potrero destino, marcar potrero en pastoreo
      if (potNum) {
        await supabase.from('potreros').update({ estado_semaforo: 'En pastoreo' }).eq('numero', potNum);
      }

      // 4. Registrar en movimientos_hacienda
      const logHacienda = {
        fecha: hoy,
        tipo_movimiento: 'Aparte / Destete',
        rodeo_id: orig.id,
        rodeo_nombre: `${orig.nombre} → ${nuevoNombre}`,
        potrero_origen: orig.potrero_numero,
        potrero_destino: potNum,
        categoria_afectada: 'Aparte a Rodeo Nuevo',
        cantidad_cabezas: totalApartadas,
        motivo_observaciones: `Aparte de ${totalApartadas} cab. de "${orig.nombre}" hacia nuevo rodeo "${nuevoNombre}".${mov.motivo ? ' Motivo: ' + mov.motivo : ''}`.trim(),
      };
      await supabase.from('movimientos_hacienda').insert(logHacienda);

      try {
        await supabase.from('movimientos_ganaderos').insert({
          fecha: hoy,
          tipo_movimiento: 'Aparte',
          rodeo: orig.nombre,
          rodeo_destino: nuevoNombre,
          potrero_origen: orig.potrero_numero,
          potrero_destino: potNum,
          cantidad: totalApartadas,
          detalle: logHacienda.motivo_observaciones,
        });
      } catch (_) {}

      // 5. Sincronizar en Modo Sandbox
      try {
        const raw = localStorage.getItem('san_jose_sandbox_data');
        if (raw) {
          const sData = JSON.parse(raw);
          if (Array.isArray(sData.rodeos)) {
            sData.rodeos = sData.rodeos.map((r) => {
              if (String(r.id) === String(orig.id)) {
                return { ...r, ...origUpd };
              }
              return r;
            });
            const newId = insertedRodeo?.id || (Date.now() % 1000000);
            sData.rodeos.push({
              id: newId,
              ...newRodeoPayload,
            });
          }
          if (Array.isArray(sData.movimientosHacienda)) {
            sData.movimientosHacienda.unshift({
              id: Date.now(),
              ...logHacienda,
            });
          }
          localStorage.setItem('san_jose_sandbox_data', JSON.stringify(sData));
          window.dispatchEvent(new CustomEvent('san_jose_sandbox_changed', { detail: { table: 'rodeos' } }));
        }
      } catch (sbErr) {
        console.warn('Aviso sincronizando sandbox:', sbErr);
      }
    }

    // CASO 2: Pase Parcial / Aparte entre rodeos existentes
    else if (mov.tipo_movimiento === 'Pase Parcial / Aparte' || (mov.rodeo_origen_id && mov.rodeo_destino_id)) {
      await aplicarMovimientoRodeos(supabase, {
        origenId: mov.rodeo_origen_id,
        destinoId: mov.rodeo_destino_id,
        cantidades: mov.cantidades || {},
        motivo: mov.motivo || `Orden de Movimiento #${mov.id || ''} ejecutada desde Cuaderno de Campo`,
      });

      // Sincronizar sandbox
      try {
        const raw = localStorage.getItem('san_jose_sandbox_data');
        if (raw) {
          const sData = JSON.parse(raw);
          const orig = sData.rodeos?.find((r) => String(r.id) === String(mov.rodeo_origen_id));
          const dest = sData.rodeos?.find((r) => String(r.id) === String(mov.rodeo_destino_id));
          if (orig && dest) {
            const vVacas = parseInt(cants.vacas, 10) || 0;
            const vTM = parseInt(cants.terneros_machos, 10) || 0;
            const vTH = parseInt(cants.terneros_hembras, 10) || 0;
            const vVaq = parseInt(cants.vaquillonas, 10) || 0;
            const vToros = parseInt(cants.toros, 10) || 0;

            orig.vacas = Math.max(0, (orig.vacas || 0) - vVacas);
            orig.terneros_machos = Math.max(0, (orig.terneros_machos || 0) - vTM);
            orig.terneros_hembras = Math.max(0, (orig.terneros_hembras || 0) - vTH);
            orig.terneros = Math.max(0, (orig.terneros || 0) - (vTM + vTH));
            orig.vaquillonas_reposicion = Math.max(0, (orig.vaquillonas_reposicion || 0) - vVaq);
            orig.toros_padres = Math.max(0, (orig.toros_padres || 0) - vToros);
            orig.total_cabezas = calcRodeoCabezas(orig);

            dest.vacas = (dest.vacas || 0) + vVacas;
            dest.terneros_machos = (dest.terneros_machos || 0) + vTM;
            dest.terneros_hembras = (dest.terneros_hembras || 0) + vTH;
            dest.terneros = (dest.terneros || 0) + (vTM + vTH);
            dest.vaquillonas_reposicion = (dest.vaquillonas_reposicion || 0) + vVaq;
            dest.toros_padres = (dest.toros_padres || 0) + vToros;
            dest.total_cabezas = calcRodeoCabezas(dest);

            localStorage.setItem('san_jose_sandbox_data', JSON.stringify(sData));
            window.dispatchEvent(new CustomEvent('san_jose_sandbox_changed', { detail: { table: 'rodeos' } }));
          }
        }
      } catch (sbErr) {
        console.warn('Aviso sincronizando sandbox:', sbErr);
      }
    }

    // CASO 3: Cambio de Potrero (Rodeo Completo)
    else if (mov.rodeo_origen_id && mov.potrero_destino) {
      const orig = rodeos.find((r) => String(r.id) === String(mov.rodeo_origen_id));
      const potDest = parseInt(mov.potrero_destino, 10);

      const { error: errUpd } = await supabase
        .from('rodeos')
        .update({
          potrero_numero: potDest,
          fecha_actualizacion: hoy,
        })
        .eq('id', mov.rodeo_origen_id);
      if (errUpd) throw errUpd;

      // Actualizar semáforo potrero destino
      await supabase.from('potreros').update({ estado_semaforo: 'En pastoreo' }).eq('numero', potDest);

      const logHacienda = {
        fecha: hoy,
        tipo_movimiento: 'Traslado',
        rodeo_id: mov.rodeo_origen_id,
        rodeo_nombre: mov.rodeo_origen_nombre || orig?.nombre || 'Rodeo',
        potrero_origen: mov.potrero_origen || orig?.potrero_numero || null,
        potrero_destino: potDest,
        categoria_afectada: 'Cambio de Potrero Completo',
        cantidad_cabezas: mov.cantidad_cabezas || (orig ? calcRodeoCabezas(orig) : 0),
        motivo_observaciones: mov.motivo || `Cambio de potrero del rodeo completo "${orig?.nombre || ''}" hacia Pot. ${potDest}`,
      };
      await supabase.from('movimientos_hacienda').insert(logHacienda);

      // Sincronizar sandbox
      try {
        const raw = localStorage.getItem('san_jose_sandbox_data');
        if (raw) {
          const sData = JSON.parse(raw);
          const rObj = sData.rodeos?.find((r) => String(r.id) === String(mov.rodeo_origen_id));
          if (rObj) {
            rObj.potrero_numero = potDest;
            rObj.fecha_actualizacion = hoy;
          }
          if (Array.isArray(sData.movimientosHacienda)) {
            sData.movimientosHacienda.unshift({
              id: Date.now(),
              ...logHacienda,
            });
          }
          localStorage.setItem('san_jose_sandbox_data', JSON.stringify(sData));
          window.dispatchEvent(new CustomEvent('san_jose_sandbox_changed', { detail: { table: 'rodeos' } }));
        }
      } catch (sbErr) {
        console.warn('Aviso sincronizando sandbox:', sbErr);
      }
    }
  };

  const handleSaveMovimientoPactado = async (e) => {
    e.preventDefault();
    try {
      const orig = rodeos.find((r) => String(r.id) === String(movForm.rodeo_origen_id));
      if (!orig) {
        notify?.('Debe seleccionar un Rodeo de Origen.', 'error');
        return;
      }

      let destNombre = null;
      let destId = null;
      let potDest = null;

      if (movForm.tipo_movimiento === 'Cambio de Potrero') {
        if (!movForm.potrero_destino) {
          notify?.('Debe seleccionar el Potrero Destino para el traslado.', 'error');
          return;
        }
        potDest = parseInt(movForm.potrero_destino, 10);
        destNombre = `Potrero ${potDest}`;
      } else if (movForm.tipo_movimiento === 'Pase Parcial / Aparte') {
        const dest = rodeos.find((r) => String(r.id) === String(movForm.rodeo_destino_id));
        if (!dest) {
          notify?.('Debe seleccionar un Rodeo de Destino.', 'error');
          return;
        }
        destId = dest.id;
        destNombre = dest.nombre;
        potDest = dest.potrero_numero || null;
      } else if (movForm.tipo_movimiento === 'Aparte a Rodeo Nuevo') {
        if (!movForm.nuevo_rodeo_nombre?.trim()) {
          notify?.('Debe ingresar un Nombre para el Rodeo Nuevo a crear.', 'error');
          return;
        }
        if (!movForm.potrero_destino) {
          notify?.('Debe seleccionar el Potrero Destino donde pastará el nuevo rodeo.', 'error');
          return;
        }
        destNombre = movForm.nuevo_rodeo_nombre.trim();
        potDest = parseInt(movForm.potrero_destino, 10);
      }

      const cants = {
        vacas: parseInt(movForm.cantidades.vacas, 10) || 0,
        terneros_machos: parseInt(movForm.cantidades.terneros_machos, 10) || 0,
        terneros_hembras: parseInt(movForm.cantidades.terneros_hembras, 10) || 0,
        vaquillonas: parseInt(movForm.cantidades.vaquillonas, 10) || 0,
        toros: parseInt(movForm.cantidades.toros, 10) || 0,
        rol: movForm.nuevo_rodeo_rol || 'Plantel Cría',
      };
      const totalCab = cants.vacas + cants.terneros_machos + cants.terneros_hembras + cants.vaquillonas + cants.toros;

      if (totalCab <= 0) {
        notify?.('Debe especificar al menos 1 cabeza a trasladar.', 'error');
        return;
      }

      // Validar que no supere el stock disponible del origen
      if (cants.vacas > (orig.vacas || 0)) {
        notify?.(`Vacas: intenta trasladar ${cants.vacas} pero el origen solo tiene ${orig.vacas || 0}.`, 'error');
        return;
      }
      if (cants.terneros_machos > (orig.terneros_machos || 0)) {
        notify?.(`Terneros M: intenta trasladar ${cants.terneros_machos} pero el origen solo tiene ${orig.terneros_machos || 0}.`, 'error');
        return;
      }
      if (cants.terneros_hembras > (orig.terneros_hembras || 0)) {
        notify?.(`Terneros H: intenta trasladar ${cants.terneros_hembras} pero el origen solo tiene ${orig.terneros_hembras || 0}.`, 'error');
        return;
      }
      if (cants.vaquillonas > (orig.vaquillonas_reposicion || 0)) {
        notify?.(`Vaquillonas: intenta trasladar ${cants.vaquillonas} pero el origen solo tiene ${orig.vaquillonas_reposicion || 0}.`, 'error');
        return;
      }
      const torosDisp = (orig.toros_padres || 0) + (orig.toritos || 0);
      if (cants.toros > torosDisp) {
        notify?.(`Toros: intenta trasladar ${cants.toros} pero el origen solo tiene ${torosDisp}.`, 'error');
        return;
      }

      const payload = {
        fecha_pactada: movForm.fecha_pactada,
        tipo_movimiento: movForm.tipo_movimiento,
        rodeo_origen_id: orig.id,
        rodeo_origen_nombre: orig.nombre,
        rodeo_destino_id: destId,
        rodeo_destino_nombre: destNombre,
        potrero_origen: orig.potrero_numero || null,
        potrero_destino: potDest,
        cantidades: cants,
        cantidad_cabezas: totalCab,
        prioridad: movForm.prioridad,
        responsable: movForm.responsable?.trim() || null,
        motivo: movForm.motivo?.trim() || null,
        estado: movForm.ejecutar_inmediato ? 'Ejecutado' : 'Pendiente',
        fecha_ejecutado: movForm.ejecutar_inmediato ? new Date().toISOString() : null,
      };

      const { data: insertedMov, error: errInsert } = await supabase
        .from('movimientos_pactados')
        .insert(payload)
        .select()
        .single();
      if (errInsert) throw errInsert;

      if (movForm.ejecutar_inmediato) {
        await executeMovimientoLogic({
          ...payload,
          id: insertedMov?.id,
        });
        notify?.('Movimiento pactado y ejecutado inmediatamente en Rodeos.', 'success');
      } else {
        notify?.('Orden de movimiento pactada registrada en el Cuaderno.', 'success');
      }

      setShowMovModal(false);
      await fetchMovimientosPactados();
      await onRefresh?.();
    } catch (err) {
      console.error('Error al pactar movimiento:', err);
      notify?.(`Error al pactar movimiento: ${err.message}`, 'error');
    }
  };

  const handleEjecutarMovimiento = async (mov) => {
    const ok = await confirmAction({
      title: '¿Confirmar ejecución del movimiento pactado?',
      description: 'Se aplicará el traspaso de hacienda en Rodeos y se registrará en la Línea de Tiempo.',
      confirmText: 'Sí, ejecutar movimiento',
      variant: 'warning',
    });
    if (!ok) {
      return;
    }
    setEjecutandoMovId(mov.id);
    try {
      await executeMovimientoLogic(mov);

      const { error: errMov } = await supabase
        .from('movimientos_pactados')
        .update({
          estado: 'Ejecutado',
          fecha_ejecutado: new Date().toISOString(),
        })
        .eq('id', mov.id);
      if (errMov) throw errMov;

      notify?.(`Movimiento #${mov.id} ejecutado exitosamente en Rodeos.`, 'success');
      await fetchMovimientosPactados();
      await onRefresh?.();
    } catch (err) {
      console.error('Error al ejecutar movimiento:', err);
      notify?.(`Error al ejecutar movimiento: ${err.message}`, 'error');
    } finally {
      setEjecutandoMovId(null);
    }
  };

  const handleDeleteMovimiento = async (mov) => {
    const ok = await confirmAction({
      title: `¿Eliminar orden de movimiento #${mov.id}?`,
      description: 'La orden pactada será cancelada y removida del listado.',
      confirmText: 'Sí, eliminar',
      variant: 'danger',
    });
    if (!ok) return;
    try {
      const { error } = await supabase.from('movimientos_pactados').delete().eq('id', mov.id);
      if (error) throw error;
      notify?.('Orden de movimiento eliminada.');
      await fetchMovimientosPactados();
    } catch (err) {
      notify?.(`Error al eliminar orden: ${err.message}`, 'error');
    }
  };

  const movimientosFiltrados = useMemo(() => {
    return movimientosPactados.filter((m) => {
      if (movFilter === 'PENDIENTES') return m.estado === 'Pendiente';
      if (movFilter === 'EJECUTADOS') return m.estado === 'Ejecutado';
      return true;
    });
  }, [movimientosPactados, movFilter]);

  const cuadernoVetFiltrado = useMemo(() => {
    const q = vetSearch.trim().toLowerCase();
    return cuadernoVet.filter((item) => {
      if (vetFilterRodeo !== 'TODOS' && String(item.rodeo_id) !== String(vetFilterRodeo)) return false;
      if (vetFilterCategoria !== 'TODAS') {
        const txtCat = `${item.tipo_labor || ''} ${item.diagnostico || ''} ${item.tratamiento_indicado || ''}`.toLowerCase();
        if (vetFilterCategoria === 'Sanidad / Vacunas' && !/sanid|vacun|antiparas|ivermec|tratam/.test(txtCat)) return false;
        if (vetFilterCategoria === 'Reproducción / Tacto' && !/tacto|ecograf|pren|entore|servici|parici/.test(txtCat)) return false;
        if (vetFilterCategoria === 'Nutrición' && !/nutric|suplem|magnesi|sal|condici|cc/.test(txtCat)) return false;
        if (vetFilterCategoria === 'Toros' && !/toro/.test(txtCat)) return false;
        if (vetFilterCategoria === 'Infraestructura' && !/manga|corral|aguada|alambr/.test(txtCat)) return false;
      }
      if (vetFilterDesde && item.fecha && String(item.fecha).slice(0, 10) < vetFilterDesde) return false;
      if (vetFilterHasta && item.fecha && String(item.fecha).slice(0, 10) > vetFilterHasta) return false;
      if (vetFilterEstado !== 'TODAS') {
        const vinc = getTareasVinculadasVet(item.id);
        const comp = vinc.filter((t) => getTareaEstado(t) === 'completada').length;
        const estItem =
          vinc.length === 0 ? 'PENDIENTES' : comp === vinc.length ? 'COMPLETADAS' : comp > 0 ? 'EN_CURSO' : 'PENDIENTES';
        if (estItem !== vetFilterEstado) return false;
      }
      if (q) {
        const hay = `${item.rodeo_nombre || ''} ${item.veterinario || ''} ${item.tipo_labor || ''} ${item.diagnostico || ''} ${item.tratamiento_indicado || ''} ${item.recomendaciones || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [cuadernoVet, vetFilterRodeo, vetFilterCategoria, vetFilterEstado, vetFilterDesde, vetFilterHasta, vetSearch, tareas]);

  return (
    <div className="space-y-6">
      {/* ENCABEZADO PRINCIPAL DEL CUADERNO DE CAMPO (Limpio sobre fondo general, sin tarjeta anidada) */}
      <div className="pb-4 border-b border-slate-200 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-emerald-950 text-emerald-300">
            <BookOpen className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight flex items-center gap-2">
              <span>Cuaderno de Campo</span>
            </h1>
            <p className="text-xs text-slate-500 font-medium mt-0.5">
              Establecimiento San José · Labores diarias, compras, cuaderno sanitario y órdenes de movimientos.
            </p>
          </div>
        </div>

        {/* Botonera Estandarizada: 1 Botón Primario Sólido + Secundarios Limpios */}
        <div className="flex flex-wrap items-center justify-end gap-2 shrink-0">
          {/* Control 1: Único Botón Primario Sólido */}
          <button
            type="button"
            onClick={() => {
              if (activeSolapa === 'veterinario') {
                handleOpenNewVet();
              } else {
                setActiveSolapa('tareas');
                setShowNewForm((prev) => {
                  const next = !prev;
                  if (next) {
                    const tipoInicial =
                      filterTipoRegistro !== 'TODAS' &&
                      TIPOS_REGISTRO_CUADERNO.includes(filterTipoRegistro)
                        ? filterTipoRegistro
                        : 'Infraestructura & Mantenimiento';
                    const defaults = getDefaultsForTipoRegistro(tipoInicial);
                    setManualFormFields({ ambito: false, categoria: false, agendar: false });
                    setForm((prevForm) => ({
                      ...prevForm,
                      id: null,
                      titulo: '',
                      tipo_registro: tipoInicial,
                      es_obra: defaults.es_obra,
                      ambito_ejecucion: defaults.ambito_ejecucion,
                      categoria: defaults.categoria,
                      prioridad: defaults.prioridad,
                      agendar_calendario: defaults.agendar_calendario,
                    }));
                    setTimeout(() => {
                      const formEl = document.getElementById('form-nuevo-registro-cuaderno');
                      if (formEl) {
                        formEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
                      }
                      const inputEl = document.getElementById('input-titulo-nueva-tarea');
                      if (inputEl) {
                        inputEl.focus({ preventScroll: true });
                      }
                    }, 80);
                  }
                  return next;
                });
              }
            }}
            className="px-3.5 py-2 rounded-xl bg-[#14532d] hover:bg-[#0f3e21] text-white font-extrabold text-xs inline-flex items-center gap-1.5 transition active:scale-95 cursor-pointer shrink-0"
          >
            {activeSolapa !== 'veterinario' && showNewForm ? (
              <>
                <X className="w-4 h-4 text-emerald-200" />
                <span>Cerrar Formulario</span>
              </>
            ) : (
              <>
                <Plus className="w-4 h-4 text-emerald-300" />
                <span>
                  {activeSolapa === 'veterinario'
                    ? 'Nueva Entrada Sanitaria'
                    : 'Nueva Tarea / Registro'}
                </span>
              </>
            )}
          </button>

          {/* Control Secundario Limpio: Importar IA Multidestino */}
          <button
            type="button"
            onClick={() => setShowSmartImportModal(true)}
            className="px-3 py-2 rounded-xl bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold flex items-center gap-1.5 border border-slate-200 transition active:scale-95 cursor-pointer shrink-0"
            title="Pegá notas, mensajes o partes: la IA los separa en Tareas, Veterinario o Movimientos para que revises antes de guardar."
          >
            <Sparkles className="w-3.5 h-3.5 text-emerald-700" />
            <span>Importar IA</span>
          </button>

          {/* Control 3: Dropdown Compacto Acciones ▾ */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setShowTareasAcciones((v) => !v)}
              className="px-3 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 font-extrabold text-xs inline-flex items-center gap-1.5 shadow-sm transition active:scale-95 cursor-pointer"
            >
              Acciones
              <ChevronDown className={`w-3.5 h-3.5 transition-transform ${showTareasAcciones ? 'rotate-180' : ''}`} />
            </button>

            {showTareasAcciones && (
              <>
                <div
                  className="fixed inset-0 z-40 bg-transparent"
                  onClick={() => setShowTareasAcciones(false)}
                />
                <div className="absolute right-0 mt-1.5 w-60 bg-white rounded-xl shadow-xl border border-slate-200 py-1.5 z-50 text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      setShowTareasAcciones(false);
                      setShowHojaPdfModal(true);
                    }}
                    className="w-full text-left px-3.5 py-2 hover:bg-emerald-50 text-slate-700 hover:text-emerald-900 font-semibold flex items-center gap-2"
                  >
                    <FileDown className="w-4 h-4 text-emerald-600" />
                    📄 Exportar Hoja (PDF)
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setShowTareasAcciones(false);
                      onOpenCuadrilla && onOpenCuadrilla();
                    }}
                    className="w-full text-left px-3.5 py-2 hover:bg-amber-50 text-slate-700 hover:text-amber-900 font-semibold flex items-center gap-2"
                  >
                    <Truck className="w-4 h-4 text-amber-600" />
                    🛻 Armar Cuadrilla / Logística
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {/* SELECTOR DE 3 SOLAPAS OPERATIVAS (RESPONSIVE ENVOLVENTE EN MOBILE) */}
      <div className="grid grid-cols-1 sm:grid-cols-3 md:inline-flex rounded-xl bg-slate-100 p-1 border border-slate-200 gap-1 w-full md:w-auto">
        <button
          type="button"
          onClick={() => setActiveSolapa('tareas')}
          className={`px-3 py-2 rounded-lg text-xs font-black flex items-center justify-center md:justify-start gap-1.5 transition cursor-pointer ${
            activeSolapa === 'tareas'
              ? 'bg-emerald-900 text-white shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <ClipboardList className="w-4 h-4 shrink-0" />
          <span className="truncate">Tareas & Recorridas</span>
          <span
            className={`px-1.5 py-0.5 rounded-full text-[10px] font-black shrink-0 ${
              activeSolapa === 'tareas' ? 'bg-emerald-700 text-white' : 'bg-slate-200 text-slate-700'
            }`}
          >
            {stats.pendientesCount}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActiveSolapa('veterinario')}
          className={`px-3 py-2 rounded-lg text-xs font-black flex items-center justify-center md:justify-start gap-1.5 transition cursor-pointer ${
            activeSolapa === 'veterinario'
              ? 'bg-emerald-900 text-white shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Stethoscope className="w-4 h-4 shrink-0" />
          <span className="truncate">Cuaderno Veterinario</span>
          <span
            className={`px-1.5 py-0.5 rounded-full text-[10px] font-black shrink-0 ${
              activeSolapa === 'veterinario' ? 'bg-emerald-700 text-white' : 'bg-slate-200 text-slate-700'
            }`}
          >
            {cuadernoVet.length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActiveSolapa('movimientos')}
          className={`px-3 py-2 rounded-lg text-xs font-black flex items-center justify-center md:justify-start gap-1.5 transition cursor-pointer ${
            activeSolapa === 'movimientos'
              ? 'bg-emerald-900 text-white shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <ArrowRightLeft className="w-4 h-4 shrink-0" />
          <span className="truncate">Movimientos Pactados</span>
          <span
            className={`px-1.5 py-0.5 rounded-full text-[10px] font-black shrink-0 ${
              activeSolapa === 'movimientos' ? 'bg-emerald-700 text-white' : 'bg-slate-200 text-slate-700'
            }`}
          >
            {movimientosPactados.filter((m) => m.estado === 'Pendiente').length}
          </span>
        </button>
      </div>

      {/* ========================================================================= */}
      {/* SOLAPA 1: TAREAS & RECORRIDAS DEL DÍA                                     */}
      {/* ========================================================================= */}
      {activeSolapa === 'tareas' && (
        <div className="space-y-6">
          {/* KPIs de Tareas de Campo (Clicables como filtros directos) */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <button
              type="button"
              onClick={() => {
                setFilterEstado('PENDIENTES');
                setFilterPrioridad('TODAS');
              }}
              className={`bg-white rounded-2xl p-4 sm:p-5 border text-left transition cursor-pointer flex items-center justify-between ${
                filterEstado === 'PENDIENTES' && filterPrioridad === 'TODAS'
                  ? 'ring-2 ring-emerald-700 border-emerald-700'
                  : 'border-slate-200/90 hover:border-slate-300'
              }`}
            >
              <div>
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
                  Pendientes
                </div>
                <div className="text-2xl font-extrabold text-slate-950 mt-1 tabular-nums">
                  {stats.pendientesCount}
                </div>
                <div className="text-xs text-slate-600 font-medium mt-0.5">Por iniciar</div>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-100 text-slate-700">
                <ClipboardList className="w-5 h-5" />
              </div>
            </button>

            <button
              type="button"
              onClick={() => {
                setFilterEstado('EN_CURSO');
                setFilterPrioridad('TODAS');
              }}
              className={`bg-white rounded-2xl p-4 sm:p-5 border text-left transition cursor-pointer flex items-center justify-between ${
                filterEstado === 'EN_CURSO'
                  ? 'ring-2 ring-emerald-700 border-emerald-700'
                  : 'border-slate-200/90 hover:border-slate-300'
              }`}
            >
              <div>
                <div className="text-[11px] font-bold uppercase tracking-wider text-sky-800">
                  En Curso Multi-día
                </div>
                <div className="text-2xl font-extrabold text-sky-900 mt-1 tabular-nums">
                  {stats.enCursoCount}
                </div>
                <div className="text-xs text-slate-600 font-medium mt-0.5">Trabajos activos</div>
              </div>
              <div className="p-2.5 rounded-xl bg-sky-50 text-sky-700">
                <Construction className="w-5 h-5" />
              </div>
            </button>

            <button
              type="button"
              onClick={() => {
                if (filterPrioridad === 'URGENTE_O_ALTA') {
                  setFilterPrioridad('TODAS');
                  setFilterEstado('PENDIENTES');
                } else {
                  setFilterEstado('ACTIVAS');
                  setFilterPrioridad('URGENTE_O_ALTA');
                }
              }}
              className={`bg-white rounded-2xl p-4 sm:p-5 border text-left transition cursor-pointer flex items-center justify-between ${
                filterPrioridad === 'URGENTE_O_ALTA'
                  ? 'ring-2 ring-emerald-700 border-emerald-700'
                  : 'border-slate-200/90 hover:border-slate-300'
              }`}
            >
              <div>
                <div className="text-[11px] font-bold uppercase tracking-wider text-amber-800">
                  Urgente / Vencida
                </div>
                <div className="text-2xl font-extrabold text-amber-800 mt-1 tabular-nums">
                  {stats.urgentesCount}
                </div>
                <div className="text-xs text-slate-600 font-medium mt-0.5">
                  {stats.vencidasCount > 0 ? `${stats.vencidasCount} vencidas` : 'Prioritarias'}
                </div>
              </div>
              <div className="p-2.5 rounded-xl bg-amber-50 text-amber-700">
                <AlertTriangle className="w-5 h-5" />
              </div>
            </button>

            <button
              type="button"
              onClick={() => {
                setFilterEstado('COMPLETADAS');
                setFilterPrioridad('TODAS');
              }}
              className={`bg-white rounded-2xl p-4 sm:p-5 border text-left transition cursor-pointer flex items-center justify-between ${
                filterEstado === 'COMPLETADAS'
                  ? 'ring-2 ring-emerald-700 border-emerald-700'
                  : 'border-slate-200/90 hover:border-slate-300'
              }`}
            >
              <div>
                <div className="text-[11px] font-bold uppercase tracking-wider text-emerald-800">
                  Completadas
                </div>
                <div className="text-2xl font-extrabold text-emerald-800 mt-1 tabular-nums">
                  {stats.completadasCount}
                </div>
                <div className="text-xs text-slate-600 font-medium mt-0.5">Resueltas</div>
              </div>
              <div className="p-2.5 rounded-xl bg-emerald-50 text-emerald-700">
                <CheckCircle2 className="w-5 h-5" />
              </div>
            </button>
          </div>

          {/* Formulario Colapsable para Crear Nuevo Registro (cerrado por defecto) */}
          {showNewForm && (
          <div id="form-nuevo-registro-cuaderno" className="bg-white rounded-2xl border border-slate-200/80 p-5 sm:p-6 space-y-5 animate-in fade-in slide-in-from-top-2 duration-150">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
              <div className="flex items-center gap-3">
                <div className="p-2.5 rounded-xl bg-emerald-900/10 text-emerald-900 border border-emerald-200">
                  <Wrench className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-base font-extrabold text-slate-900">
                    Nuevo Registro en Cuaderno de Campo
                  </h2>
                  <p className="text-xs text-slate-500">
                    Elegí el tipo de gestión, ámbito (Administración o Empleados), plazo/duración y si va al Calendario.
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 flex-wrap w-full sm:w-auto">
                <button
                  type="button"
                  onClick={() => onOpenCuadrilla && onOpenCuadrilla()}
                  className="flex-1 sm:flex-initial px-3 py-2 rounded-xl bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer"
                  title="Planificar ruta óptima y checklist de camioneta para la cuadrilla"
                >
                  <Truck className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                  <span>Armar Cuadrilla</span>
                </button>

                <button
                  type="button"
                  onClick={() => setShowHojaPdfModal(true)}
                  className="flex-1 sm:flex-initial px-3 py-2 rounded-xl bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer"
                >
                  <FileDown className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                  <span>Exportar Hoja (PDF)</span>
                </button>

                <button
                  type="button"
                  onClick={() => setShowNewForm(false)}
                  className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition cursor-pointer"
                  title="Cerrar formulario"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <form onSubmit={handleAddTarea} className="space-y-4">
              {/* Selector de Tipo de Registro (5 categorías claras) */}
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] font-black uppercase tracking-wider text-slate-600 mr-1">
                  Tipo de Registro:
                </span>
                {TIPOS_REGISTRO_CUADERNO.map((tipoOpt) => {
                  const active = form.tipo_registro === tipoOpt;
                  const iconTxt =
                    tipoOpt === 'Hacienda & Sanidad'
                      ? '🐄'
                      : tipoOpt === 'Infraestructura & Mantenimiento'
                      ? '🔧'
                      : tipoOpt === 'Compras'
                      ? '🛒'
                      : tipoOpt === 'Gestión & Decisiones'
                      ? '📋'
                      : '📝';
                  return (
                    <button
                      key={tipoOpt}
                      type="button"
                      onClick={() =>
                        setForm((prev) => {
                          const defaults = getDefaultsForTipoRegistro(tipoOpt);
                          const isEditing = Boolean(prev.id);
                          return {
                            ...prev,
                            tipo_registro: tipoOpt,
                            es_obra:
                              tipoOpt === 'Infraestructura & Mantenimiento' ? prev.es_obra : false,
                            prioridad:
                              tipoOpt === 'Notas / General' ? '' : prev.prioridad || 'Media',
                            ambito_ejecucion:
                              isEditing || manualFormFields.ambito
                                ? prev.ambito_ejecucion
                                : defaults.ambito_ejecucion,
                            categoria:
                              isEditing || manualFormFields.categoria
                                ? prev.categoria
                                : defaults.categoria,
                            agendar_calendario:
                              isEditing || manualFormFields.agendar
                                ? prev.agendar_calendario
                                : defaults.agendar_calendario,
                          };
                        })
                      }
                      className={`px-3 py-1.5 rounded-xl text-xs font-extrabold border transition cursor-pointer ${
                        active
                          ? 'bg-emerald-900 text-white border-emerald-900 shadow-xs'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {iconTxt} {tipoOpt}
                    </button>
                  );
                })}
              </div>

              {form.tipo_registro === 'Infraestructura & Mantenimiento' && (
                <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-sky-50 border border-sky-200 text-xs font-bold text-sky-900 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={Boolean(form.es_obra)}
                    onChange={(e) => setForm((prev) => ({ ...prev, es_obra: e.target.checked }))}
                    className="w-3.5 h-3.5 rounded border-sky-400 text-sky-700"
                  />
                  <span>🏗️ Es obra / proyecto multi-día</span>
                </label>
              )}

              {/* Selector Segmentado: Administración / Propia vs. Empleados / Campo + Duración Estimada */}
              <div className="flex flex-wrap items-center gap-3 pt-1">
                <div className="inline-flex rounded-xl bg-slate-100 p-0.5 border border-slate-200">
                  <button
                    type="button"
                    onClick={() => {
                      setManualFormFields((m) => ({ ...m, ambito: true }));
                      setForm((prev) => ({ ...prev, ambito_ejecucion: 'Administración' }));
                    }}
                    className={`px-3 py-1.5 rounded-lg text-xs font-extrabold transition cursor-pointer ${
                      form.ambito_ejecucion === 'Administración'
                        ? 'bg-indigo-700 text-white shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    👔 Administración / Propia
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setManualFormFields((m) => ({ ...m, ambito: true }));
                      setForm((prev) => ({ ...prev, ambito_ejecucion: 'Empleados' }));
                    }}
                    className={`px-3 py-1.5 rounded-lg text-xs font-extrabold transition cursor-pointer ${
                      form.ambito_ejecucion === 'Empleados'
                        ? 'bg-emerald-800 text-white shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    🚜 Empleados / Campo
                  </button>
                </div>

                <div className="flex items-center gap-1.5">
                  <span className="text-[11px] font-bold text-slate-600">Duración:</span>
                  <select
                    value={form.duracion_estimada}
                    onChange={(e) => setForm((prev) => ({ ...prev, duracion_estimada: e.target.value }))}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-800"
                  >
                    <option value="">Sin definir</option>
                    {DURACIONES_TAREA.filter(Boolean).map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3">
                <div className="lg:col-span-4">
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    {form.tipo_registro === 'Compras'
                      ? 'Ítem / Cantidad a Comprar *'
                      : 'Título del Registro *'}
                  </label>
                  <input
                    id="input-titulo-nueva-tarea"
                    type="text"
                    required
                    placeholder={
                      form.tipo_registro === 'Compras'
                        ? 'Ej: 4 rollos alambre 17/15 + 2 bolsas sal mineral...'
                        : 'Ej: Revisar flotante bebida o tensar alambre...'
                    }
                    value={form.titulo}
                    onChange={(e) => setForm({ ...form, titulo: e.target.value })}
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 font-semibold focus:ring-2 focus:ring-emerald-500"
                  />
                </div>

                <div className="lg:col-span-2">
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    Categoría *
                  </label>
                  <select
                    value={form.categoria}
                    onChange={(e) => {
                      setManualFormFields((m) => ({ ...m, categoria: true }));
                      setForm({ ...form, categoria: e.target.value });
                    }}
                    className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-300 bg-white font-semibold"
                  >
                    {CATEGORIAS_TAREA.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="lg:col-span-2 space-y-1.5 min-w-0">
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <label className="block text-[11px] font-bold text-slate-700">
                      Potrero(s) / Traza
                    </label>
                    <button
                      type="button"
                      onClick={() => setShowMapPickerModal(true)}
                      className="px-2 py-0.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border border-emerald-200 text-[10.5px] font-bold cursor-pointer transition whitespace-nowrap shrink-0"
                      title="Seleccionar uno o varios potreros o caminos visualmente en el mapa"
                    >
                      📍 Elegir en Mapa
                    </button>
                  </div>
                  <select
                    value=""
                    onChange={(e) => {
                      const val = e.target.value;
                      if (!val) return;
                      if (val.startsWith('traza:')) {
                        setTrazaVinculada(val.slice(6));
                      } else {
                        togglePotreroMulti(Number(val));
                      }
                    }}
                    className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-300 bg-white"
                  >
                    <option value="">
                      {potrerosMulti.length > 0 || trazaVinculada
                        ? '+ Sumar otro potrero o traza…'
                        : 'General / Sin lote'}
                    </option>
                    <optgroup label="Potreros">
                      {potreros.map((p) => (
                        <option key={p.id} value={p.numero}>
                          Lote {p.numero} - {p.nombre} ({p.hectareas} ha)
                        </option>
                      ))}
                    </optgroup>
                    {caminosMapaList.length > 0 && (
                      <optgroup label="Trazas / Caminos del Mapa">
                        {caminosMapaList.map((c) => (
                          <option key={c.id} value={`traza:${c.nombre}`}>
                            🛤️ {c.nombre} ({c.tipo_traza || 'Traza'})
                          </option>
                        ))}
                      </optgroup>
                    )}
                  </select>
                  {(potrerosMulti.length > 0 || trazaVinculada) && (
                    <div className="flex flex-wrap gap-1 pt-0.5">
                      {potrerosMulti.map((num) => (
                        <span
                          key={num}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-900 text-[10.5px] font-bold border border-emerald-200"
                        >
                          Potrero {num}
                          <button
                            type="button"
                            onClick={() => togglePotreroMulti(num)}
                            className="hover:text-rose-700 cursor-pointer"
                          >
                            ×
                          </button>
                        </span>
                      ))}
                      {trazaVinculada && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 text-amber-950 text-[10.5px] font-bold border border-amber-300">
                          🛤️ {trazaVinculada}
                          <button
                            type="button"
                            onClick={() => setTrazaVinculada('')}
                            className="hover:text-rose-700 cursor-pointer"
                          >
                            ×
                          </button>
                        </span>
                      )}
                    </div>
                  )}
                </div>

                {/* Modal Selector Visual en Mapa (conserva 100% el borrador del formulario) */}
                {showMapPickerModal && (
                  <div className="fixed inset-0 z-[70] bg-slate-900/65 backdrop-blur-xs flex items-center justify-center p-4">
                    <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-2xl w-full overflow-hidden">
                      <div className="px-4 py-3 bg-slate-900 text-white flex items-center justify-between">
                        <div>
                          <h4 className="text-sm font-black">📍 Seleccionar Potreros o Caminos en el Mapa</h4>
                          <p className="text-[11px] text-emerald-300">
                            Tocá uno o varios lotes para vincularlos a la obra o tarea.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setShowMapPickerModal(false)}
                          className="p-1 text-slate-400 hover:text-white cursor-pointer"
                        >
                          <X className="w-5 h-5" />
                        </button>
                      </div>
                      <div className="p-4 space-y-3">
                        {(() => {
                          const allCoords = [];
                          (potreros || []).forEach((p) => {
                            if (Array.isArray(p.poligono_coords)) {
                              p.poligono_coords.forEach((c) => {
                                const lat = Array.isArray(c) ? c[0] : c?.lat;
                                const lng = Array.isArray(c) ? c[1] : c?.lng;
                                if (lat != null && lng != null) allCoords.push([lat, lng]);
                              });
                            }
                          });
                          if (allCoords.length === 0) {
                            return (
                              <div className="p-6 text-center text-xs text-slate-500">
                                Sin geometrías GIS disponibles; usá el selector de lista.
                              </div>
                            );
                          }
                          const lats = allCoords.map((c) => c[0]);
                          const lngs = allCoords.map((c) => c[1]);
                          const minLat = Math.min(...lats);
                          const maxLat = Math.max(...lats);
                          const minLng = Math.min(...lngs);
                          const maxLng = Math.max(...lngs);
                          const W = 560;
                          const H = 360;
                          const proj = (lat, lng) => {
                            const x = ((lng - minLng) / Math.max(0.0001, maxLng - minLng)) * (W - 30) + 15;
                            const y = H - (((lat - minLat) / Math.max(0.0001, maxLat - minLat)) * (H - 30) + 15);
                            return [x, y];
                          };

                          return (
                            <svg
                              viewBox={`0 0 ${W} ${H}`}
                              className="w-full h-[340px] bg-slate-900 rounded-xl border border-slate-700"
                            >
                              {(potreros || []).map((p) => {
                                if (!Array.isArray(p.poligono_coords) || p.poligono_coords.length < 3) return null;
                                const pts = p.poligono_coords
                                  .map((c) => {
                                    const lat = Array.isArray(c) ? c[0] : c?.lat;
                                    const lng = Array.isArray(c) ? c[1] : c?.lng;
                                    return lat != null && lng != null ? proj(lat, lng) : null;
                                  })
                                  .filter(Boolean);
                                if (pts.length < 3) return null;
                                const cx = pts.reduce((a, b) => a + b[0], 0) / pts.length;
                                const cy = pts.reduce((a, b) => a + b[1], 0) / pts.length;
                                const isSel = potrerosMulti.includes(Number(p.numero));
                                return (
                                  <g
                                    key={p.id}
                                    onClick={() => togglePotreroMulti(p.numero)}
                                    className="cursor-pointer"
                                  >
                                    <polygon
                                      points={pts.map((pt) => pt.join(',')).join(' ')}
                                      fill={isSel ? 'rgba(16, 185, 129, 0.55)' : 'rgba(148, 163, 184, 0.22)'}
                                      stroke={isSel ? '#34d399' : '#94a3b8'}
                                      strokeWidth={isSel ? 2.2 : 1}
                                    />
                                    <text
                                      x={cx}
                                      y={cy}
                                      textAnchor="middle"
                                      dominantBaseline="middle"
                                      fill={isSel ? '#ffffff' : '#cbd5e1'}
                                      fontSize="10"
                                      fontWeight="bold"
                                      pointerEvents="none"
                                    >
                                      P{p.numero}
                                    </text>
                                  </g>
                                );
                              })}
                              {caminosMapaList.map((c) => {
                                if (!Array.isArray(c.coordenadas_json) || c.coordenadas_json.length < 2) return null;
                                const pts = c.coordenadas_json
                                  .map((pt) => (Array.isArray(pt) ? proj(pt[0], pt[1]) : null))
                                  .filter(Boolean);
                                if (pts.length < 2) return null;
                                const isSel = trazaVinculada === c.nombre;
                                return (
                                  <polyline
                                    key={c.id}
                                    points={pts.map((pt) => pt.join(',')).join(' ')}
                                    fill="none"
                                    stroke={isSel ? '#facc15' : '#f59e0b'}
                                    strokeWidth={isSel ? 4 : 2.5}
                                    strokeDasharray="5,3"
                                    className="cursor-pointer"
                                    onClick={() => setTrazaVinculada(isSel ? '' : c.nombre)}
                                  >
                                    <title>{c.nombre}</title>
                                  </polyline>
                                );
                              })}
                            </svg>
                          );
                        })()}

                        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                          <div className="text-xs text-slate-600 font-semibold">
                            Seleccionados:{' '}
                            <strong className="text-slate-900">
                              {potrerosMulti.length > 0 ? potrerosMulti.map((n) => `P${n}`).join(', ') : 'Ningún lote'}
                              {trazaVinculada ? ` · 🛤️ ${trazaVinculada}` : ''}
                            </strong>
                          </div>
                          <button
                            type="button"
                            onClick={() => setShowMapPickerModal(false)}
                            className="px-4 py-2 rounded-xl bg-emerald-800 hover:bg-emerald-900 text-white text-xs font-black cursor-pointer"
                          >
                            ✓ Confirmar Ubicación ({potrerosMulti.length + (trazaVinculada ? 1 : 0)})
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                <div className="lg:col-span-2">
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    Infraestructura
                  </label>
                  <input
                    type="text"
                    placeholder="Ej: Molino 4 / Bebedero..."
                    value={form.infraestructura_nombre}
                    onChange={(e) => setForm({ ...form, infraestructura_nombre: e.target.value })}
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300"
                  />
                </div>

                <div className="lg:col-span-2">
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    {form.tipo_registro === 'Notas / General' ? 'Prioridad (opcional)' : 'Prioridad *'}
                  </label>
                  <select
                    value={form.prioridad}
                    onChange={(e) => setForm({ ...form, prioridad: e.target.value })}
                    className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-300 bg-white font-semibold"
                  >
                    {form.tipo_registro === 'Notas / General' && (
                      <option value="">Sin prioridad</option>
                    )}
                    {PRIORIDADES_TAREA.map((pr) => (
                      <option key={pr} value={pr}>
                        {pr}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="lg:col-span-3">
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    Fecha Límite / Vencimiento
                  </label>
                  <input
                    type="date"
                    value={form.fecha_limite}
                    onChange={(e) => setForm({ ...form, fecha_limite: e.target.value })}
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 bg-white"
                  />
                </div>

                <div className="lg:col-span-3">
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    Responsable Asignado
                  </label>
                  <input
                    type="text"
                    placeholder="Ej: Puestero Casco / Contratista..."
                    value={form.responsable}
                    onChange={(e) => setForm({ ...form, responsable: e.target.value })}
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300"
                  />
                </div>

                {form.tipo_registro === 'Compras' && (
                  <div className="lg:col-span-3">
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      Plazo / Horizonte de Compra
                    </label>
                    <input
                      type="text"
                      placeholder="Ej: Esta semana / Próximo viaje..."
                      value={form.plazo_compra}
                      onChange={(e) => setForm({ ...form, plazo_compra: e.target.value })}
                      className="w-full px-3 py-2 text-xs rounded-lg border border-amber-300 bg-amber-50/40 font-semibold"
                    />
                  </div>
                )}

                <div className={form.tipo_registro === 'Compras' ? 'lg:col-span-9' : 'lg:col-span-6'}>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    {form.tipo_registro === 'Compras'
                      ? 'Indicaciones Técnicas / Proveedor sugerido'
                      : 'Instrucciones / Observaciones'}
                  </label>
                  <input
                    type="text"
                    placeholder={
                      form.tipo_registro === 'Compras'
                        ? 'Marca, medida, proveedor o especificación técnica...'
                        : 'Herramientas necesarias, detalles de acceso, etc.'
                    }
                    value={form.observaciones}
                    onChange={(e) => setForm({ ...form, observaciones: e.target.value })}
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-700 cursor-pointer select-none px-3 py-1.5 rounded-xl bg-slate-50 border border-slate-200 hover:bg-slate-100">
                  <input
                    type="checkbox"
                    checked={Boolean(form.agendar_calendario)}
                    onChange={(e) => {
                      setManualFormFields((m) => ({ ...m, agendar: true }));
                      setForm({ ...form, agendar_calendario: e.target.checked });
                    }}
                    className="rounded border-slate-300 text-emerald-700 focus:ring-emerald-500 w-4 h-4"
                  />
                  <span>📅 Agendar en Calendario del Campo</span>
                  <span className="text-[10px] font-medium text-slate-400 hidden sm:inline">
                    (desmarcar para no saturar la agenda)
                  </span>
                </label>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowNewForm(false)}
                    className="px-4 py-2 rounded-xl bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 font-bold text-xs transition cursor-pointer"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className="px-5 py-2 rounded-xl bg-[#14532d] hover:bg-[#0f3e21] text-white font-extrabold text-xs flex items-center gap-2 transition cursor-pointer disabled:opacity-50"
                  >
                    <Plus className="w-4 h-4" />
                    <span>{saving ? 'Guardando...' : 'Guardar Registro'}</span>
                  </button>
                </div>
              </div>
            </form>
          </div>
          )}

          {/* Pestañas por Tipo de Registro + Filtros directamente sobre fondo general (sin cajas anidadas) */}
          <div className="space-y-3">
            <div className="pb-2.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-1.5">
                {['TODAS', ...TIPOS_REGISTRO_CUADERNO].map((tr) => {
                  const isAct = filterTipoRegistro === tr;
                  const label = tr === 'TODAS' ? 'Todas' : tr;
                  const count = tipoCounts[tr] || 0;
                  return (
                    <button
                      key={tr}
                      type="button"
                      onClick={() => setFilterTipoRegistro(tr)}
                      className={`px-3 py-1.5 rounded-xl text-xs transition cursor-pointer inline-flex items-center gap-1.5 border ${
                        isAct
                          ? 'bg-slate-900 text-white border-slate-900 font-semibold shadow-xs'
                          : 'bg-white text-slate-800 border-slate-300 shadow-xs hover:bg-slate-50 font-bold'
                      }`}
                    >
                      <span>{label}</span>
                      <span
                        className={`px-1.5 py-0.2 rounded-full text-[10px] font-extrabold ${
                          isAct ? 'bg-white/20 text-white' : 'bg-slate-200/80 text-slate-700'
                        }`}
                      >
                        {count}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {filterTipoRegistro === 'Compras' && (
                  <button
                    type="button"
                    onClick={handleExportarListaComprasPDF}
                    className="px-3 py-1.5 rounded-xl bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 text-xs font-bold inline-flex items-center gap-1.5 transition cursor-pointer"
                  >
                    <FileDown className="w-3.5 h-3.5 text-slate-500" />
                    <span>Descargar PDF Compras</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setShowOrdenarSemanaModal(true)}
                  className="px-3 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border border-emerald-200 text-xs font-bold inline-flex items-center gap-1.5 transition cursor-pointer"
                  title="Asistente IA bajo demanda para priorizar y repartir las tareas de la semana"
                >
                  <Sparkles className="w-3.5 h-3.5 text-emerald-700" />
                  <span>Ordenar semana (IA)</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setShowHojaPdfModal(true);
                  }}
                  className="px-3 py-1.5 rounded-xl bg-white hover:bg-slate-50 text-slate-800 border border-slate-300 text-xs font-bold inline-flex items-center gap-1.5 transition cursor-pointer"
                  title="Imprimir o exportar hoja de trabajo semanal para el personal"
                >
                  <ClipboardList className="w-3.5 h-3.5 text-emerald-700" />
                  <span>Parte para Personal</span>
                </button>

                {vistaEisenhower && (
                  <button
                    type="button"
                    onClick={handleExportarEisenhowerPDF}
                    className="px-3 py-1.5 rounded-xl bg-white hover:bg-slate-50 text-slate-800 border border-slate-300 text-xs font-bold inline-flex items-center gap-1.5 transition cursor-pointer shadow-xs"
                    title="Descargar Matriz Eisenhower en PDF A4 horizontal"
                  >
                    <span>🖨️ Imprimir Matriz</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setVistaEisenhower((v) => !v)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 border transition cursor-pointer ${
                    vistaEisenhower
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <Layers className="w-3.5 h-3.5" />
                  <span>{vistaEisenhower ? 'Vista Lista' : 'Matriz Eisenhower (2×2)'}</span>
                </button>
              </div>
            </div>

            {/* Barra compacta: Buscar + Botón Colapsable Filtros */}
            {(() => {
              const activeTaskFilters =
                (filterEstado !== 'PENDIENTES' ? 1 : 0) +
                (filterHorizonte !== 'TODAS' ? 1 : 0) +
                (filterCategoria !== 'TODAS' ? 1 : 0) +
                (filterPrioridad !== 'TODAS' ? 1 : 0);
              return (
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 flex-1 min-w-[240px]">
                      <div className="relative flex-1">
                        <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          value={searchTerm}
                          onChange={(e) => setSearchTerm(e.target.value)}
                          placeholder="Buscar tarea, potrero, responsable..."
                          className="w-full pl-8 pr-3 py-2 rounded-xl border border-slate-300/80 bg-white text-xs text-slate-900 placeholder-slate-500 focus:outline-none focus:border-emerald-600"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => setShowFilters((v) => !v)}
                        className={`px-3 py-2 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 transition cursor-pointer shrink-0 ${
                          showFilters || activeTaskFilters > 0
                            ? 'bg-emerald-50 text-emerald-900 border-emerald-300'
                            : 'bg-white text-slate-700 border-slate-300/80 hover:bg-slate-50'
                        }`}
                      >
                        <Filter className="w-3.5 h-3.5" />
                        <span>Filtros{activeTaskFilters > 0 ? ` · ${activeTaskFilters}` : ''}</span>
                      </button>
                    </div>

                    <div className="text-[11px] text-slate-600 font-medium">
                      Mostrando <strong className="text-slate-900">{tareasFiltradas.length}</strong> de{' '}
                      <strong className="text-slate-900">{tipoCounts.TODAS}</strong> en{' '}
                      <strong className="text-slate-800">
                        {filterTipoRegistro === 'TODAS' ? 'Todas' : filterTipoRegistro}
                      </strong>
                    </div>
                  </div>

                  {showFilters && (
                    <div className="bg-white rounded-2xl border border-slate-300/80 p-3 flex flex-wrap items-center gap-2 animate-in fade-in duration-150">
                      <div className="inline-flex rounded-lg bg-slate-100 p-0.5 text-[11px] font-bold flex-wrap border border-slate-200">
                        <button
                          type="button"
                          onClick={() => setFilterEstado('PENDIENTES')}
                          className={`px-2.5 py-1 rounded-md transition cursor-pointer ${
                            filterEstado === 'PENDIENTES'
                              ? 'bg-white text-slate-900 font-black shadow-2xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          Pendientes ({estadoCounts.pendientes})
                        </button>
                        <button
                          type="button"
                          onClick={() => setFilterEstado('EN_CURSO')}
                          className={`px-2.5 py-1 rounded-md transition cursor-pointer ${
                            filterEstado === 'EN_CURSO'
                              ? 'bg-white text-blue-900 font-black shadow-2xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          🚧 En Curso ({estadoCounts.enCurso})
                        </button>
                        <button
                          type="button"
                          onClick={() => setFilterEstado('COMPLETADAS')}
                          className={`px-2.5 py-1 rounded-md transition cursor-pointer ${
                            filterEstado === 'COMPLETADAS'
                              ? 'bg-white text-emerald-900 font-black shadow-2xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          ✅ Completadas ({estadoCounts.completadas})
                        </button>
                        <button
                          type="button"
                          onClick={() => setFilterEstado('TODAS')}
                          className={`px-2.5 py-1 rounded-md transition cursor-pointer ${
                            filterEstado === 'TODAS'
                              ? 'bg-white text-slate-900 font-black shadow-2xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          Todas ({estadoCounts.total})
                        </button>
                      </div>

                      <select
                        value={filterHorizonte}
                        onChange={(e) => setFilterHorizonte(e.target.value)}
                        className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-[11px] bg-white font-semibold text-slate-800"
                      >
                        <option value="TODAS">Horizonte: Todo</option>
                        <option value="SEMANAL">Próximos 7d</option>
                        <option value="MENSUAL">Próximos 30d</option>
                      </select>

                      <select
                        value={filterCategoria}
                        onChange={(e) => setFilterCategoria(e.target.value)}
                        className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-[11px] bg-white font-semibold text-slate-800"
                      >
                        <option value="TODAS">Categoría: Todas</option>
                        {CATEGORIAS_TAREA.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>

                      <select
                        value={filterPrioridad}
                        onChange={(e) => setFilterPrioridad(e.target.value)}
                        className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-[11px] bg-white font-semibold text-slate-800"
                      >
                        <option value="TODAS">Prioridad: Todas</option>
                        {PRIORIDADES_TAREA.map((p) => (
                          <option key={p} value={p}>
                            {p}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>
              );
            })()}
          </div>

          {/* VISTA MATRIZ EISENHOWER INTERACTIVA (2x2 CON DRAG & DROP PERSISTENTE) */}
          {vistaEisenhower ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {[
                {
                  id: 'hacer_ya',
                  title: '🔥 1. HACER YA (Urgente e Importante)',
                  horizon: 'Plazo objetivo: Hoy – 72 hs',
                  items: eisenhowerQuadrants.q1,
                  boxCls: 'bg-rose-50/60 border-rose-200',
                  headCls: 'text-rose-900',
                  badgeCls: 'bg-rose-600 text-white',
                },
                {
                  id: 'planificar',
                  title: '📅 2. PLANIFICAR (Importante, No Urgente)',
                  horizon: 'Plazo objetivo: Próximos 7 a 30 días',
                  items: eisenhowerQuadrants.q2,
                  boxCls: 'bg-amber-50/60 border-amber-200',
                  headCls: 'text-amber-900',
                  badgeCls: 'bg-amber-600 text-white',
                },
                {
                  id: 'cuadrilla',
                  title: '🤝 3. CUADRILLA / DELEGAR (Operativo Campo)',
                  horizon: 'Plazo objetivo: Esta semana (2 – 7 días)',
                  items: eisenhowerQuadrants.q3,
                  boxCls: 'bg-sky-50/60 border-sky-200',
                  headCls: 'text-sky-900',
                  badgeCls: 'bg-sky-600 text-white',
                },
                {
                  id: 'radar',
                  title: '🧭 4. EN RADAR (Seguimiento / Baja)',
                  horizon: 'Plazo objetivo: Seguimiento / Sin urgencia',
                  items: eisenhowerQuadrants.q4,
                  boxCls: 'bg-slate-50 border-slate-200',
                  headCls: 'text-slate-800',
                  badgeCls: 'bg-slate-600 text-white',
                },
              ].map((q) => {
                const isDragOver = dragOverQuadrant === q.id;
                return (
                  <div
                    key={q.id}
                    onDragOver={(e) => {
                      e.preventDefault();
                      if (dragOverQuadrant !== q.id) setDragOverQuadrant(q.id);
                    }}
                    onDragLeave={(e) => {
                      if (!e.currentTarget.contains(e.relatedTarget)) {
                        setDragOverQuadrant(null);
                      }
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      setDragOverQuadrant(null);
                      const droppedId = e.dataTransfer?.getData('text/plain') || draggedTareaId;
                      setDraggedTareaId(null);
                      if (!droppedId) return;
                      const targetTask = tareas.find((t) => String(t.id) === String(droppedId));
                      if (targetTask) {
                        handleMoveTareaCuadrante(targetTask, q.id);
                      }
                    }}
                    className={`rounded-2xl border p-4 space-y-3 transition ${
                      isDragOver
                        ? 'ring-2 ring-emerald-500 bg-emerald-50/40 border-emerald-400'
                        : q.boxCls
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className={`text-sm font-black ${q.headCls}`}>{q.title}</h3>
                        <p className="text-[11px] font-semibold text-slate-600">{q.horizon}</p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleAddTareaInCuadrante(q.id)}
                          className="px-2 py-0.5 rounded-lg bg-white hover:bg-emerald-50 text-emerald-800 border border-slate-200 hover:border-emerald-300 text-[10px] font-bold cursor-pointer transition"
                          title="Crear una tarea directamente en este cuadrante"
                        >
                          + Agregar aquí
                        </button>
                        <span className={`px-2 py-0.5 rounded-full text-xs font-black ${q.badgeCls}`}>
                          {q.items.length}
                        </span>
                      </div>
                    </div>
                    {q.items.length === 0 ? (
                      <p className="text-xs text-slate-400 italic py-6 text-center border border-dashed border-slate-200/80 rounded-xl">
                        Sin pendientes en este cuadrante · Arrastrá una tarjeta aquí.
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {q.items.map((item) => {
                          const meta = parseTareaMeta(item);
                          const isDragging = String(draggedTareaId) === String(item.id);
                          return (
                            <div
                              key={item.id}
                              draggable={true}
                              onDragStart={(e) => {
                                setDraggedTareaId(item.id);
                                e.dataTransfer?.setData('text/plain', String(item.id));
                              }}
                              onDragEnd={() => {
                                setDraggedTareaId(null);
                                setDragOverQuadrant(null);
                              }}
                              className={`bg-white rounded-xl p-3 border border-slate-200/80 shadow-2xs flex items-start justify-between gap-2 transition ${
                                isDragging ? 'opacity-50 scale-[0.98]' : 'hover:border-slate-300'
                              }`}
                            >
                              <div
                                className="pt-0.5 text-slate-400 hover:text-slate-600 cursor-grab active:cursor-grabbing shrink-0"
                                title="Arrastrar para mover de cuadrante"
                              >
                                <GripVertical className="w-4 h-4" />
                              </div>

                              <div
                                onClick={() => setQuickViewTarea(item)}
                                className="min-w-0 flex-1 space-y-1 cursor-pointer"
                                title="Clic para abrir Ficha de Lectura Rápida"
                              >
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className="text-xs font-black text-slate-900 hover:text-emerald-800">{item.titulo}</span>
                                  <span className="px-1.5 py-0.2 rounded bg-slate-100 text-slate-700 text-[10px] font-bold">
                                    {meta.tipo_registro}
                                  </span>
                                  {meta.plazo_compra && (
                                    <span className="px-1.5 py-0.2 rounded bg-amber-100 text-amber-900 text-[10px] font-bold">
                                      ⏱ {meta.plazo_compra}
                                    </span>
                                  )}
                                </div>
                                {meta.observacionesLimpias && (
                                  <p className="text-[11px] text-slate-500 line-clamp-2">
                                    {meta.observacionesLimpias}
                                  </p>
                                )}
                                <div className="flex items-center gap-2 text-[10.5px] text-slate-600 flex-wrap">
                                  {item.fecha_limite && (() => {
                                    const cd = getEisenhowerCountdown(item.fecha_limite);
                                    return (
                                      <span className="inline-flex items-center gap-1 font-semibold">
                                        <span>📅 {formatFechaAR(item.fecha_limite)}</span>
                                        {cd && (
                                          <span className={`px-1.5 py-0.2 rounded border text-[9.5px] font-bold ${cd.cls}`}>
                                            {cd.paren}
                                          </span>
                                        )}
                                      </span>
                                    );
                                  })()}
                                  {item.responsable && <span>👤 {item.responsable}</span>}
                                </div>
                              </div>

                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => handleToggleMiDia(item)}
                                  title={miDiaIds.has(String(item.id)) ? 'Quitar de Mi Día' : 'Sumar a Mi Día (Hoy)'}
                                  className={`px-1.5 py-1 rounded-lg border text-[10px] font-bold cursor-pointer transition ${
                                    miDiaIds.has(String(item.id))
                                      ? 'bg-amber-100 border-amber-300 text-amber-900'
                                      : 'bg-white hover:bg-amber-50 border-slate-200 text-slate-600'
                                  }`}
                                >
                                  {miDiaIds.has(String(item.id)) ? '☀️ En Mi Día' : '☀️ Mi Día'}
                                </button>
                                <select
                                  value={q.id}
                                  onChange={(e) => handleMoveTareaCuadrante(item, e.target.value)}
                                  title="Mover de cuadrante"
                                  className="px-1.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 text-[10px] font-bold cursor-pointer focus:outline-none"
                                >
                                  <option value="hacer_ya">Mover: Hacer Ya</option>
                                  <option value="planificar">Mover: Planificar</option>
                                  <option value="cuadrilla">Mover: Cuadrilla</option>
                                  <option value="radar">Mover: Radar</option>
                                </select>
                                <button
                                  type="button"
                                  onClick={() => handleChangeEstado(item, 'completada')}
                                  title="Tachar / Completar"
                                  className="p-1.5 rounded-lg bg-emerald-100 hover:bg-emerald-200 text-emerald-900 cursor-pointer"
                                >
                                  <Check className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
          /* Listado de Tareas */
          <div className="space-y-3">
            {tareasFiltradas.length === 0 ? (
              <div className="bg-white rounded-2xl p-12 text-center border border-slate-200/90 shadow-sm">
                <CheckCircle2 className="w-12 h-12 text-emerald-800/30 mx-auto mb-3" />
                <h3 className="text-base font-extrabold text-slate-900">
                  No hay tareas registradas con los filtros seleccionados
                </h3>
                <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
                  Agregá una nueva tarea arriba o modificá los filtros de estado, prioridad o categoría.
                </p>
              </div>
            ) : (
              tareasFiltradas.slice(0, visibleTareasCount).map((t) => {
                const estado = getTareaEstado(t);
                const isPendiente = estado === 'pendiente';
                const isEnCurso = estado === 'en_curso';
                const isCompletada = estado === 'completada';
                const metaTarea = parseTareaMeta(t);

                const pStyle = getPrioridadStyle(t.prioridad);
                const potreroObj = potreros.find((p) => p.numero === t.potrero_numero);
                const hoy = new Date().toISOString().slice(0, 10);
                const esVencida = !isCompletada && t.fecha_limite && t.fecha_limite < hoy;
                const venceHoy = !isCompletada && t.fecha_limite === hoy;

                const avancesList = Array.isArray(t.avances) ? t.avances : [];
                const tieneAvances = avancesList.length > 0;
                const ultAvance = tieneAvances ? avancesList[avancesList.length - 1] : null;
                const isAvanceFormOpen = activeAvanceFormId === t.id;
                const isHistoryExpanded = Boolean(expandedAvances[t.id]);

                const leftListBorder =
                  metaTarea.tipo_registro === 'Hacienda & Sanidad'
                    ? 'border-l-rose-600'
                    : metaTarea.tipo_registro === 'Compras'
                    ? 'border-l-blue-600'
                    : metaTarea.tipo_registro === 'Gestión & Decisiones'
                    ? 'border-l-violet-600'
                    : metaTarea.tipo_registro === 'Notas / General'
                    ? 'border-l-amber-500'
                    : 'border-l-emerald-600';

                const rubroSoftCls =
                  metaTarea.tipo_registro === 'Hacienda & Sanidad'
                    ? 'bg-rose-50 text-rose-800 border-rose-200'
                    : metaTarea.tipo_registro === 'Compras'
                    ? 'bg-blue-50 text-blue-800 border-blue-200'
                    : metaTarea.tipo_registro === 'Gestión & Decisiones'
                    ? 'bg-violet-50 text-violet-800 border-violet-200'
                    : metaTarea.tipo_registro === 'Notas / General'
                    ? 'bg-amber-50 text-amber-800 border-amber-200'
                    : 'bg-emerald-50 text-emerald-800 border-emerald-200';

                return (
                  <div
                    key={t.id}
                    id={`tarea-item-${t.id}`}
                    className={`bg-white rounded-xl px-4 py-3.5 border border-slate-200/90 border-l-4 ${leftListBorder} transition hover:border-slate-300 flex flex-col gap-2.5 ${
                      isCompletada ? 'opacity-70 bg-slate-50/70' : ''
                    }`}
                  >
                    {/* Fila Minimalista estilo Things 3 / Linear */}
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-start gap-3 flex-1 min-w-0">
                        {/* Checkbox táctil circular a la izquierda */}
                        <button
                          type="button"
                          onClick={() => handleChangeEstado(t, isCompletada ? 'pendiente' : 'completada')}
                          className={`mt-0.5 w-6 h-6 rounded-full border-2 flex items-center justify-center shrink-0 transition cursor-pointer group/chk ${
                            isCompletada
                              ? 'bg-emerald-600 border-emerald-600 text-white'
                              : 'border-slate-300 hover:border-emerald-600 hover:bg-emerald-50 text-transparent hover:text-emerald-700'
                          }`}
                          title={isCompletada ? 'Reabrir tarea' : 'Marcar como completada'}
                        >
                          <Check className="w-3.5 h-3.5 stroke-[3]" />
                        </button>

                        <div
                          onClick={() => setQuickViewTarea(t)}
                          className="min-w-0 flex-1 space-y-1 cursor-pointer group"
                          title="Clic para abrir Ficha de Lectura Rápida"
                        >
                          {/* Línea superior: Título + 1 único badge suave de Rubro */}
                          <div className="flex items-center gap-2 flex-wrap">
                            <h4
                              className={`text-base font-semibold leading-snug group-hover:text-emerald-800 transition ${
                                isCompletada ? 'text-slate-600' : 'text-slate-900'
                              }`}
                            >
                              {t.titulo}
                            </h4>
                            <span className={`px-2 py-0.5 rounded-md text-[11px] font-semibold border ${rubroSoftCls}`}>
                              {metaTarea.tipo_registro}
                            </span>
                            {metaTarea.es_obra && (
                              <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-sky-50 text-sky-900 border border-sky-200">
                                Obra
                              </span>
                            )}
                            {isEnCurso && (
                              <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-sky-50 text-sky-800 border border-sky-200">
                                En Curso
                              </span>
                            )}
                            {metaTarea.tipo_registro === 'Notas / General' && !isCompletada && t._source !== 'sanidad_legacy' && (
                              <select
                                value=""
                                onClick={(e) => e.stopPropagation()}
                                onChange={(e) => {
                                  e.stopPropagation();
                                  if (e.target.value) handleConvertirNotaATarea(t, e.target.value);
                                }}
                                className="px-2 py-0.5 rounded-md text-[10.5px] font-bold bg-white text-slate-700 border border-slate-300 hover:border-emerald-500 cursor-pointer"
                                title="Convertir esta nota en una tarea operativa"
                              >
                                <option value="">Convertir en tarea…</option>
                                <option value="Hacienda & Sanidad">→ Hacienda & Sanidad</option>
                                <option value="Infraestructura & Mantenimiento">→ Infraestructura & Mantenimiento</option>
                                <option value="Compras">→ Compras</option>
                                <option value="Gestión & Decisiones">→ Gestión & Decisiones</option>
                              </select>
                            )}
                          </div>

                          {/* Línea inferior: descripción breve + ubicación + responsable (sin píldoras) */}
                          <div className="text-xs text-slate-600 flex items-center gap-3 flex-wrap">
                            {metaTarea.observacionesLimpias && (
                              <span className="truncate max-w-md text-slate-600">
                                {metaTarea.observacionesLimpias}
                              </span>
                            )}
                            {(t.potrero_numero != null || t.infraestructura_nombre) && (
                              <span className="inline-flex items-center gap-1 font-medium text-slate-700 shrink-0">
                                <MapPin className="w-3.5 h-3.5 text-emerald-700" />
                                {[
                                  t.potrero_numero != null ? `Potrero ${t.potrero_numero}` : null,
                                  t.infraestructura_nombre || null,
                                ]
                                  .filter(Boolean)
                                  .join(' · ')}
                              </span>
                            )}
                            {t.responsable && (
                              <span className="inline-flex items-center gap-1 font-medium text-slate-700 shrink-0">
                                👤 {t.responsable}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Derecha: únicamente Fecha límite + Menú ••• */}
                      <div className="flex items-center gap-2 shrink-0">
                        {t.fecha_limite && (
                          <div className="flex items-center gap-1.5 shrink-0">
                            <span
                              className={`text-xs font-semibold tabular-nums whitespace-nowrap ${
                                esVencida
                                  ? 'text-rose-700 font-bold'
                                  : venceHoy
                                  ? 'text-amber-700 font-bold'
                                  : 'text-slate-600'
                              }`}
                            >
                              {formatFechaAR(t.fecha_limite)}
                            </span>
                            {t._source !== 'sanidad_legacy' && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleToggleEnCalendario(t);
                                }}
                                className={`w-7 h-7 rounded-lg border flex items-center justify-center transition cursor-pointer ${
                                  metaTarea.agendar_calendario
                                    ? 'bg-emerald-600 border-emerald-600 text-white hover:bg-emerald-700 shadow-2xs'
                                    : 'bg-white border-slate-300 text-slate-400 hover:text-emerald-700 hover:border-emerald-400'
                                }`}
                                title={
                                  metaTarea.agendar_calendario
                                    ? 'En calendario (clic para quitar)'
                                    : 'Fijar en calendario'
                                }
                              >
                                {metaTarea.agendar_calendario ? (
                                  <CalendarCheck className="w-3.5 h-3.5" />
                                ) : (
                                  <CalendarPlus className="w-3.5 h-3.5" />
                                )}
                              </button>
                            )}
                          </div>
                        )}

                        <div className="relative">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setOpenRowMenuId(openRowMenuId === t.id ? null : t.id);
                            }}
                            className="w-8 h-8 rounded-lg hover:bg-slate-100 text-slate-500 hover:text-slate-900 font-black text-sm flex items-center justify-center transition cursor-pointer"
                            title="Acciones"
                          >
                            •••
                          </button>

                          {openRowMenuId === t.id && (
                            <>
                              <div
                                className="fixed inset-0 z-40"
                                onClick={() => setOpenRowMenuId(null)}
                              />
                              <div className="absolute right-0 mt-1.5 w-48 bg-white rounded-xl shadow-xl border border-slate-200 py-1.5 z-50 text-xs">
                                {isPendiente && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setOpenRowMenuId(null);
                                      handleChangeEstado(t, 'en_curso');
                                    }}
                                    className="w-full text-left px-3.5 py-2 hover:bg-blue-50 text-blue-900 font-bold flex items-center gap-2 cursor-pointer"
                                  >
                                    <Play className="w-3.5 h-3.5 fill-blue-700 text-blue-700" />
                                    <span>Iniciar / En Curso</span>
                                  </button>
                                )}

                                {!isCompletada && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setOpenRowMenuId(null);
                                      setActiveAvanceFormId(activeAvanceFormId === t.id ? null : t.id);
                                      setAvanceDraft({ nota: '', autor: t.responsable || '', porcentaje: '' });
                                    }}
                                    className="w-full text-left px-3.5 py-2 hover:bg-slate-50 text-slate-700 font-semibold flex items-center gap-2 cursor-pointer"
                                  >
                                    <Plus className="w-3.5 h-3.5 text-slate-500" />
                                    <span>+ Avance</span>
                                  </button>
                                )}

                                <a
                                  href={buildGoogleCalendarUrl({
                                    title: `San José: ${t.titulo}`,
                                    fecha: t.fecha_limite || fechaOperacion || new Date().toISOString().slice(0, 10),
                                    details: [
                                      metaTarea.tipo_registro,
                                      metaTarea.plazo_compra ? `Plazo: ${metaTarea.plazo_compra}` : '',
                                      t.responsable ? `Resp: ${t.responsable}` : '',
                                      metaTarea.observacionesLimpias,
                                    ]
                                      .filter(Boolean)
                                      .join(' · '),
                                  })}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  onClick={() => setOpenRowMenuId(null)}
                                  className="w-full text-left px-3.5 py-2 hover:bg-sky-50 text-sky-900 font-semibold flex items-center gap-2"
                                >
                                  <span>📅</span>
                                  <span>+ Google Calendar</span>
                                </a>

                                <button
                                  type="button"
                                  onClick={() => {
                                    setOpenRowMenuId(null);
                                    setEditingTarea({
                                      ...t,
                                      tipo_registro: metaTarea.tipo_registro,
                                      ambito_ejecucion: metaTarea.ambito_ejecucion,
                                      agendar_calendario: metaTarea.agendar_calendario,
                                      plazo_compra: metaTarea.plazo_compra,
                                      duracion_estimada: metaTarea.duracion_estimada,
                                      observaciones: metaTarea.observacionesLimpias,
                                    });
                                  }}
                                  className="w-full text-left px-3.5 py-2 hover:bg-emerald-50 text-slate-700 hover:text-emerald-900 font-semibold flex items-center gap-2 cursor-pointer"
                                >
                                  <Edit3 className="w-3.5 h-3.5 text-emerald-700" />
                                  <span>Editar</span>
                                </button>

                                <div className="my-1 border-t border-slate-100" />

                                <button
                                  type="button"
                                  onClick={() => {
                                    setOpenRowMenuId(null);
                                    handleDeleteTarea(t);
                                  }}
                                  className="w-full text-left px-3.5 py-2 hover:bg-rose-50 text-rose-700 font-bold flex items-center gap-2 cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5 text-rose-600" />
                                  <span>Eliminar</span>
                                </button>
                              </div>
                            </>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Bitácora de Avances & Historial Cronológico */}
                    {tieneAvances && (
                      <div className="pt-2 border-t border-slate-100 space-y-2">
                        {/* Barra de progreso si el último avance tiene porcentaje */}
                        {ultAvance?.porcentaje != null && (
                          <div className="space-y-1">
                            <div className="flex items-center justify-between text-[11px] font-bold">
                              <span className="text-slate-500 flex items-center gap-1">
                                <Percent className="w-3 h-3 text-blue-600" /> Avance Estimado:
                              </span>
                              <span className="text-blue-900 font-black">{ultAvance.porcentaje}%</span>
                            </div>
                            <div className="w-full bg-slate-100 rounded-full h-1.5 overflow-hidden">
                              <div
                                className="bg-blue-600 h-1.5 rounded-full transition-all duration-300"
                                style={{ width: `${Math.min(100, Math.max(0, ultAvance.porcentaje))}%` }}
                              />
                            </div>
                          </div>
                        )}

                        {/* Recuadro del último avance registrado */}
                        <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2">
                          <div className="space-y-0.5 min-w-0">
                            <div className="text-[10px] font-black uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                              <Clock className="w-3 h-3 text-slate-400" />
                              <span>Último avance ({ultAvance.fecha})</span>
                              {ultAvance.autor && (
                                <span className="text-slate-700 font-bold">· por {ultAvance.autor}</span>
                              )}
                              {ultAvance.porcentaje != null && (
                                <span className="px-1.5 py-0.2 rounded font-black text-[9.5px] bg-blue-100 text-blue-900">
                                  {ultAvance.porcentaje}%
                                </span>
                              )}
                            </div>
                            <p className="text-slate-800 font-medium truncate sm:whitespace-normal">
                              "{ultAvance.nota}"
                            </p>
                          </div>

                          <button
                            type="button"
                            onClick={() =>
                              setExpandedAvances((prev) => ({ ...prev, [t.id]: !prev[t.id] }))
                            }
                            className="text-[11px] font-black text-blue-700 hover:text-blue-900 flex items-center gap-0.5 shrink-0 hover:underline cursor-pointer"
                          >
                            <span>{isHistoryExpanded ? 'Ocultar' : `Historial (${avancesList.length})`}</span>
                            {isHistoryExpanded ? (
                              <ChevronUp className="w-3 h-3" />
                            ) : (
                              <ChevronDown className="w-3 h-3" />
                            )}
                          </button>
                        </div>

                        {/* Despliegue completo del Historial Cronológico de Avances */}
                        {isHistoryExpanded && (
                          <div className="pl-3 border-l-2 border-blue-400 space-y-2 mt-2 pt-1">
                            <span className="text-[10px] font-black uppercase tracking-wider text-slate-500 block">
                              📜 Historial Completo de Trabajos ({avancesList.length} registros)
                            </span>
                            <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
                              {avancesList.map((av, avIdx) => (
                                <div
                                  key={av.id || avIdx}
                                  className="text-xs bg-white p-2.5 rounded-xl border border-slate-200 space-y-0.5 shadow-2xs"
                                >
                                  <div className="flex items-center justify-between text-[10.5px]">
                                    <span className="font-mono font-bold text-slate-700">{formatFechaAR(av.fecha)}</span>
                                    <div className="flex items-center gap-1.5">
                                      {av.porcentaje != null && (
                                        <span className="px-1.5 py-0.2 rounded font-black text-[9.5px] bg-blue-100 text-blue-900">
                                          {av.porcentaje}%
                                        </span>
                                      )}
                                      <span className="text-slate-500 font-semibold">{av.autor || 'Personal'}</span>
                                    </div>
                                  </div>
                                  <p className="text-slate-800 font-medium">{av.nota}</p>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Formulario Rápido Inline para Registrar Avance */}
                    {isAvanceFormOpen && (
                      <div className="pt-2 border-t border-blue-200 mt-1">
                        <div className="p-3.5 bg-blue-50/90 rounded-xl border border-blue-200 space-y-2.5">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-black text-blue-950 flex items-center gap-1.5">
                              <Construction className="w-4 h-4 text-blue-700" />
                              Registrar Avance Diario de la Tarea
                            </span>
                            <button
                              type="button"
                              onClick={() => setActiveAvanceFormId(null)}
                              className="text-slate-400 hover:text-slate-700 cursor-pointer"
                            >
                              <X className="w-4 h-4" />
                            </button>
                          </div>

                          <div>
                            <label className="block text-[10.5px] font-bold uppercase text-slate-600 mb-1">
                              ¿Qué trabajo o avance se realizó hoy? *
                            </label>
                            <textarea
                              rows={2}
                              required
                              value={avanceDraft.nota}
                              onChange={(e) =>
                                setAvanceDraft({ ...avanceDraft, nota: e.target.value })
                              }
                              placeholder="Ej: Se colocaron 30 postes y se estiraron 2 hilos del alambrado..."
                              className="w-full px-3 py-1.5 rounded-lg border border-blue-300 text-xs bg-white text-slate-900 focus:outline-none focus:ring-1 focus:ring-blue-600 font-medium"
                            />
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            <div>
                              <label className="block text-[10.5px] font-bold uppercase text-slate-600 mb-1">
                                Responsable / Personal (opcional)
                              </label>
                              <input
                                type="text"
                                value={avanceDraft.autor}
                                onChange={(e) =>
                                  setAvanceDraft({ ...avanceDraft, autor: e.target.value })
                                }
                                placeholder={t.responsable || 'Ej: Juan Pérez / Cuadrilla'}
                                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs bg-white font-medium"
                              />
                            </div>
                            <div>
                              <label className="block text-[10.5px] font-bold uppercase text-slate-600 mb-1">
                                % de Avance Estimado (0-100%)
                              </label>
                              <input
                                type="number"
                                min="0"
                                max="100"
                                value={avanceDraft.porcentaje}
                                onChange={(e) =>
                                  setAvanceDraft({ ...avanceDraft, porcentaje: e.target.value })
                                }
                                placeholder="Ej: 50"
                                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs bg-white font-bold"
                              />
                            </div>
                          </div>

                          <div className="flex items-center justify-end gap-2 pt-1">
                            <button
                              type="button"
                              onClick={() => setActiveAvanceFormId(null)}
                              className="px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-bold text-slate-600 hover:bg-white cursor-pointer"
                            >
                              Cancelar
                            </button>
                            <button
                              type="button"
                              disabled={savingAvance}
                              onClick={() => handleSaveAvance(t)}
                              className="px-3.5 py-1.5 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-black shadow-xs flex items-center gap-1.5 cursor-pointer"
                            >
                              <Save className="w-3.5 h-3.5" />
                              <span>{savingAvance ? 'Guardando...' : 'Guardar Avance'}</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
          )}
        </div>
      )}

      {/* ========================================================================= */}
      {/* SOLAPA 2: CUADERNO VETERINARIO                                            */}
      {/* ========================================================================= */}
      {activeSolapa === 'veterinario' && (
        <div className="space-y-6">
          {/* Card de Cabecera con Botón de Alta y Escaneo IA */}
          <div className="bg-white rounded-2xl p-5 sm:p-6 border border-slate-200/90 shadow-sm flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="p-3 rounded-xl bg-purple-100 text-purple-900 border border-purple-200">
                <Stethoscope className="w-6 h-6" />
              </div>
              <div>
                <h2 className="text-lg font-black text-slate-900">
                  Libreta Sanitaria de Manga & Diagnósticos
                </h2>
                <p className="text-xs text-slate-500 font-semibold">
                  Anotá las indicaciones clínicas, tactos, sangrados y recetas del veterinario o sacá una foto a la hoja manuscrita para transcribirla con IA.
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              {/* Botón de Escaneo IA de Hoja de Libreta */}
              <label
                className={`px-4 py-2.5 rounded-xl bg-gradient-to-r from-purple-700 to-indigo-700 hover:from-purple-800 hover:to-indigo-800 text-white font-black text-xs flex items-center gap-2 shadow-sm cursor-pointer transition active:scale-95 ${
                  scanningVetIA ? 'opacity-50 pointer-events-none' : ''
                }`}
              >
                <Sparkles className="w-4 h-4 text-amber-300" />
                <span>{scanningVetIA ? 'Transcribiendo con IA...' : '✨ Transcribir Foto / PDF'}</span>
                <input
                  type="file"
                  accept="image/*,application/pdf"
                  className="hidden"
                  onChange={handleScanHojaVet}
                  disabled={scanningVetIA}
                />
              </label>

              <button
                type="button"
                onClick={handleOpenNewVet}
                className="px-4 py-2.5 rounded-xl bg-emerald-900 hover:bg-emerald-800 text-white font-black text-xs flex items-center gap-2 shadow-sm cursor-pointer transition active:scale-95"
              >
                <Plus className="w-4 h-4" />
                <span>Nueva Indicación Veterinaria</span>
              </button>
            </div>
          </div>

          {/* Vista previa editable Multi-Bloque tras transcripción IA */}
          {vetPreviewBlocks.length > 0 && (
            <div className="bg-purple-50/60 border-2 border-purple-300 rounded-2xl p-4 sm:p-5 space-y-4 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-purple-200 pb-3">
                <div>
                  <h4 className="text-sm font-black text-purple-950">
                    ✨ Vista Previa IA — {vetPreviewBlocks.length} bloque(s) detectados
                  </h4>
                  <p className="text-xs text-purple-800">
                    Revisá cada intervención, ajustá rodeos o métricas y confirmá el guardado masivo.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setVetPreviewBlocks([])}
                    className="px-3 py-1.5 rounded-xl bg-white border border-slate-300 text-xs font-bold text-slate-700 cursor-pointer"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    onClick={handleConfirmVetBlocks}
                    disabled={savingVetBlocks}
                    className="px-4 py-1.5 rounded-xl bg-emerald-800 hover:bg-emerald-900 text-white text-xs font-black cursor-pointer disabled:opacity-50"
                  >
                    {savingVetBlocks ? 'Guardando...' : `Confirmar y Guardar (${vetPreviewBlocks.filter((b) => b.selected).length})`}
                  </button>
                </div>
              </div>

              <div className="space-y-3">
                {vetPreviewBlocks.map((b, idx) => (
                  <div key={b._key} className="bg-white rounded-xl border border-purple-200 p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="inline-flex items-center gap-2 text-xs font-black text-slate-900 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={b.selected}
                          onChange={(e) =>
                            setVetPreviewBlocks((prev) =>
                              prev.map((x, i) => (i === idx ? { ...x, selected: e.target.checked } : x))
                            )
                          }
                          className="rounded border-purple-400 text-emerald-700"
                        />
                        <span>Bloque #{idx + 1} · {b.tipo_labor}</span>
                      </label>
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <input
                          type="date"
                          value={b.fecha}
                          onChange={(e) =>
                            setVetPreviewBlocks((prev) =>
                              prev.map((x, i) => (i === idx ? { ...x, fecha: e.target.value } : x))
                            )
                          }
                          className="px-2 py-1 rounded-lg border border-slate-300 text-xs"
                        />
                        <select
                          value={b.rodeo_id}
                          onChange={(e) => {
                            const rObj = rodeos.find((r) => String(r.id) === e.target.value);
                            setVetPreviewBlocks((prev) =>
                              prev.map((x, i) =>
                                i === idx
                                  ? { ...x, rodeo_id: e.target.value, rodeo_nombre: rObj?.nombre || x.rodeo_nombre }
                                  : x
                              )
                            );
                          }}
                          className="px-2 py-1 rounded-lg border border-slate-300 text-xs font-bold"
                        >
                          <option value="">{b.rodeo_nombre ? `Sin match (${b.rodeo_nombre})` : 'Elegir rodeo…'}</option>
                          {rodeos.map((r) => (
                            <option key={r.id} value={r.id}>
                              {r.nombre}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                      <div className="bg-slate-50 rounded-lg p-2 border border-slate-200">
                        <span className="text-[10px] font-bold text-slate-500 block">Pasadas</span>
                        <span className="font-black text-slate-900">{b.cabezas_pasadas || '—'}</span>
                      </div>
                      <div className="bg-emerald-50 rounded-lg p-2 border border-emerald-200">
                        <span className="text-[10px] font-bold text-emerald-700 block">Preñadas</span>
                        <span className="font-black text-emerald-900">{b.prenadas || '—'}</span>
                      </div>
                      <div className="bg-rose-50 rounded-lg p-2 border border-rose-200">
                        <span className="text-[10px] font-bold text-rose-700 block">Vacías</span>
                        <span className="font-black text-rose-900">{b.vacias || '—'}</span>
                      </div>
                      <div className="bg-amber-50 rounded-lg p-2 border border-amber-200">
                        <span className="text-[10px] font-bold text-amber-800 block">CC</span>
                        <span className="font-black text-amber-950">{b.condicion_corporal || '—'}</span>
                      </div>
                    </div>

                    {b.diagnostico && (
                      <div className="text-xs text-slate-700">
                        <strong className="text-slate-900">Hallazgos:</strong> {b.diagnostico}
                      </div>
                    )}
                    {b.recomendaciones && (
                      <div className="text-xs text-emerald-900 bg-emerald-50/70 border border-emerald-200 rounded-lg px-3 py-2">
                        <strong>Recomendaciones personal:</strong> {b.recomendaciones}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-4 pt-1 border-t border-slate-100 text-xs">
                      {b.movimiento_detectado?.descripcion && (
                        <label className="inline-flex items-center gap-1.5 font-bold text-indigo-900 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={b.generar_movimiento}
                            onChange={(e) =>
                              setVetPreviewBlocks((prev) =>
                                prev.map((x, i) => (i === idx ? { ...x, generar_movimiento: e.target.checked } : x))
                              )
                            }
                            className="rounded border-indigo-400 text-indigo-700"
                          />
                          <span>⇄ Generar orden en Movimientos Pactados ({b.movimiento_detectado.descripcion})</span>
                        </label>
                      )}
                      {b.condicion_corporal && b.rodeo_id && (
                        <label className="inline-flex items-center gap-1.5 font-bold text-amber-900 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={b.actualizar_cc}
                            onChange={(e) =>
                              setVetPreviewBlocks((prev) =>
                                prev.map((x, i) => (i === idx ? { ...x, actualizar_cc: e.target.checked } : x))
                              )
                            }
                            className="rounded border-amber-400 text-amber-600"
                          />
                          <span>★ Actualizar CC del rodeo a {b.condicion_corporal}</span>
                        </label>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Barra de Filtros Combinables (Búsqueda, Estado, Rodeo, Categoría, Fechas) */}
          <div className="bg-white rounded-2xl p-4 border border-slate-200/90 shadow-sm space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 text-xs">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
                <input
                  type="text"
                  value={vetSearch}
                  onChange={(e) => setVetSearch(e.target.value)}
                  placeholder="Buscar diagnóstico, vet, droga..."
                  className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-800"
                />
              </div>
              <select
                value={vetFilterEstado}
                onChange={(e) => setVetFilterEstado(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white font-bold text-slate-800"
              >
                <option value="TODAS">Estado: Todas</option>
                <option value="PENDIENTES">Pendientes</option>
                <option value="EN_CURSO">En curso</option>
                <option value="COMPLETADAS">Completadas</option>
              </select>
              <select
                value={vetFilterRodeo}
                onChange={(e) => setFilterVetRodeo(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white font-bold text-slate-800"
              >
                <option value="TODOS">Todos los Rodeos ({cuadernoVet.length})</option>
                {rodeos.map((r) => (
                  <option key={r.id} value={r.id}>
                    {formatRodeoOption(r)}
                  </option>
                ))}
              </select>
              <select
                value={vetFilterCategoria}
                onChange={(e) => setVetFilterCategoria(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white font-bold text-slate-800"
              >
                <option value="TODAS">Categoría: Todas</option>
                <option value="Sanidad / Vacunas">Sanidad / Vacunas</option>
                <option value="Reproducción / Tacto">Reproducción / Tacto</option>
                <option value="Nutrición">Nutrición</option>
                <option value="Toros">Toros</option>
                <option value="Infraestructura">Infraestructura</option>
              </select>
              <div className="flex items-center gap-1.5">
                <input
                  type="date"
                  value={vetFilterDesde}
                  onChange={(e) => setVetFilterDesde(e.target.value)}
                  title="Desde"
                  className="w-full px-2 py-1.5 rounded-lg border border-slate-300 bg-white text-[11px]"
                />
                <input
                  type="date"
                  value={vetFilterHasta}
                  onChange={(e) => setVetFilterHasta(e.target.value)}
                  title="Hasta"
                  className="w-full px-2 py-1.5 rounded-lg border border-slate-300 bg-white text-[11px]"
                />
              </div>
            </div>
            <div className="text-[11px] text-slate-500 font-semibold flex items-center justify-between">
              <span>
                Mostrando <strong className="text-slate-900">{cuadernoVetFiltrado.length}</strong> de {cuadernoVet.length} intervenciones
              </span>
              {(vetSearch || vetFilterEstado !== 'TODAS' || vetFilterRodeo !== 'TODOS' || vetFilterCategoria !== 'TODAS' || vetFilterDesde || vetFilterHasta) && (
                <button
                  type="button"
                  onClick={() => {
                    setVetSearch('');
                    setVetFilterEstado('TODAS');
                    setFilterVetRodeo('TODOS');
                    setVetFilterCategoria('TODAS');
                    setVetFilterDesde('');
                    setVetFilterHasta('');
                  }}
                  className="text-emerald-800 hover:underline font-bold cursor-pointer"
                >
                  Limpiar filtros
                </button>
              )}
            </div>
          </div>

          {/* Listado de Indicaciones Veterinarias */}
          <div className="space-y-3">
            {cuadernoVetFiltrado.length === 0 ? (
              <div className="bg-white rounded-2xl p-12 text-center border border-slate-200/90 shadow-sm">
                <Stethoscope className="w-12 h-12 text-purple-300 mx-auto mb-3" />
                <h3 className="text-base font-extrabold text-slate-900">
                  No hay anotaciones veterinarias registradas
                </h3>
                <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
                  Registrá una nueva indicación del veterinario o sacá una foto a la hoja manuscrita del cuaderno de manga.
                </p>
              </div>
            ) : (
              cuadernoVetFiltrado.map((item) => (
                <div
                  key={item.id}
                  className="bg-white rounded-2xl p-5 border border-slate-200/90 shadow-sm hover:shadow-md transition space-y-3"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-3">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-black text-slate-900">
                          {formatFechaAR(item.fecha)}
                        </span>
                        <span className="px-2.5 py-0.5 rounded-full text-xs font-black bg-purple-100 text-purple-900 border border-purple-200">
                          {item.tipo_labor}
                        </span>
                        {item.rodeo_nombre && (
                          <span className="px-2.5 py-0.5 rounded-full text-xs font-extrabold bg-emerald-100 text-emerald-900 border border-emerald-200">
                            🐄 Rodeo: {item.rodeo_nombre}
                          </span>
                        )}
                        <span className="text-xs text-slate-500 font-semibold flex items-center gap-1">
                          <User className="w-3.5 h-3.5 text-slate-400" />
                          Vet: <strong className="text-slate-700">{item.veterinario || 'Sin indicar'}</strong>
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={detectingVetTasksId === item.id}
                        onClick={() => handleDetectarTareasVetIA(item)}
                        className="px-2.5 py-1 rounded-lg bg-purple-50 hover:bg-purple-100 text-purple-900 border border-purple-200 text-[11px] font-extrabold inline-flex items-center gap-1 transition cursor-pointer disabled:opacity-50"
                        title="Detectar tareas colaterales con IA (con revisión previa)"
                      >
                        <Sparkles className="w-3 h-3 text-purple-700" />
                        <span>{detectingVetTasksId === item.id ? 'Analizando...' : 'Detectar tareas IA'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleOpenEditVet(item)}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-emerald-900 hover:bg-emerald-50 transition cursor-pointer"
                        title="Editar entrada veterinaria"
                      >
                        <Edit3 className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteVet(item)}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 transition cursor-pointer"
                        title="Eliminar entrada"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {/* Cuerpo con Diagnóstico y Tratamiento (sin bloques repetidos textualmente) */}
                  {(() => {
                    const normTxt = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
                    const diagNorm = normTxt(item.diagnostico);
                    const tratNorm = normTxt(item.tratamiento_indicado);
                    const recNorm = normTxt(item.recomendaciones);
                    const showTrat = Boolean(tratNorm && tratNorm !== diagNorm) || Boolean(item.medicamentos_usados);
                    const showRec = Boolean(recNorm && recNorm !== diagNorm && recNorm !== tratNorm);
                    return (
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                        {item.diagnostico && (
                          <div className="p-3 rounded-xl bg-amber-50/70 border border-amber-200/80 space-y-1">
                            <span className="text-[10px] font-black uppercase tracking-wider text-amber-900">
                              Diagnóstico / Hallazgos
                            </span>
                            <p className="font-semibold text-slate-800 whitespace-pre-line">
                              {item.diagnostico}
                            </p>
                          </div>
                        )}

                        {showTrat && (
                          <div className="p-3 rounded-xl bg-blue-50/70 border border-blue-200/80 space-y-1">
                            <span className="text-[10px] font-black uppercase tracking-wider text-blue-900">
                              Tratamiento &amp; Posología
                            </span>
                            {tratNorm && tratNorm !== diagNorm && (
                              <p className="font-semibold text-slate-800 whitespace-pre-line">
                                {item.tratamiento_indicado}
                              </p>
                            )}
                            {item.medicamentos_usados && (
                              <p className="text-[11px] text-blue-950 font-bold pt-1">
                                💊 Medicamentos: {item.medicamentos_usados}
                              </p>
                            )}
                          </div>
                        )}

                        {showRec && (
                          <div className="p-3 rounded-xl bg-emerald-50/70 border border-emerald-200/80 space-y-1">
                            <span className="text-[10px] font-black uppercase tracking-wider text-emerald-900">
                              Recomendaciones para el Personal
                            </span>
                            <p className="font-semibold text-slate-800 whitespace-pre-line">
                              {item.recomendaciones}
                            </p>
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  {/* Sección inferior: Tareas vinculadas con barra de progreso bidireccional */}
                  {(() => {
                    const vinc = getTareasVinculadasVet(item.id);
                    if (vinc.length === 0) return null;
                    const comp = vinc.filter((t) => getTareaEstado(t) === 'completada').length;
                    const pct = Math.round((comp / vinc.length) * 100);
                    return (
                      <div className="pt-2.5 border-t border-slate-100 space-y-2">
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="font-extrabold uppercase tracking-wider text-slate-600">
                            Tareas vinculadas ({comp}/{vinc.length} completas)
                          </span>
                          <span className="font-black text-emerald-800 tabular-nums">{pct}%</span>
                        </div>
                        <div className="w-full h-1.5 rounded-full bg-slate-100 overflow-hidden">
                          <div className="h-full bg-emerald-600 rounded-full transition-all" style={{ width: `${pct}%` }} />
                        </div>
                        <div className="space-y-1">
                          {vinc.map((tk) => {
                            const done = getTareaEstado(tk) === 'completada';
                            return (
                              <label
                                key={tk.id}
                                className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer hover:bg-slate-50 px-2 py-1 rounded-lg"
                              >
                                <input
                                  type="checkbox"
                                  checked={done}
                                  onChange={async () => {
                                    await supabase
                                      .from('tareas_campo')
                                      .update({ completada: !done, estado: !done ? 'completada' : 'pendiente' })
                                      .eq('id', tk.id);
                                    await onRefresh?.({ silent: true });
                                  }}
                                  className="w-3.5 h-3.5 rounded border-slate-300 text-emerald-700"
                                />
                                <span className={done ? 'line-through text-slate-400' : 'font-semibold text-slate-800'}>
                                  {tk.titulo}
                                </span>
                                <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 border border-slate-200 text-[10px] font-bold shrink-0">
                                  {parseTareaMeta(tk).tipo_registro}
                                </span>
                                {tk.fecha_limite && (
                                  <span className="ml-auto text-[10px] text-slate-500 tabular-nums">
                                    {formatFechaAR(tk.fecha_limite)}
                                  </span>
                                )}
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })()}

                  {/* Transcripción IA Desplegable si existe */}
                  {item.transcripcion_ia && (
                    <div className="pt-1">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedVetTranscriptId(
                            expandedVetTranscriptId === item.id ? null : item.id
                          )
                        }
                        className="text-[11px] font-bold text-purple-700 hover:text-purple-900 flex items-center gap-1 cursor-pointer"
                      >
                        <Sparkles className="w-3.5 h-3.5 text-purple-500" />
                        <span>
                          {expandedVetTranscriptId === item.id
                            ? 'Ocultar transcripción literal IA'
                            : 'Ver transcripción literal de la libreta de manga (IA)'}
                        </span>
                      </button>

                      {expandedVetTranscriptId === item.id && (
                        <div className="mt-2 p-3 rounded-xl bg-slate-900 text-slate-200 font-mono text-[11px] leading-relaxed border border-slate-800">
                          {item.transcripcion_ia}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* SOLAPA 3: MOVIMIENTOS PACTADOS / ORDENADOS                                */}
      {/* ========================================================================= */}
      {activeSolapa === 'movimientos' && (
        <div className="space-y-6">
          {/* Card de Cabecera con Botón de Nueva Orden */}
          <div className="bg-white rounded-2xl p-5 sm:p-6 border border-slate-200/90 shadow-sm flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="p-3 rounded-xl bg-amber-100 text-amber-900 border border-amber-200">
                <ArrowRightLeft className="w-6 h-6" />
              </div>
              <div>
                <h2 className="text-lg font-black text-slate-900">
                  Órdenes de Movimientos & Apartes de Hacienda
                </h2>
                <p className="text-xs text-slate-500 font-semibold">
                  Anotá movimientos futuros u ordenados para la gente del campo. Cuando se realicen, ejecutalos con 1 clic para impactar en Rodeos y en la Línea de Tiempo.
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={handleOpenNewMov}
              className="px-4 py-2.5 rounded-xl bg-emerald-900 hover:bg-emerald-800 text-white font-black text-xs flex items-center gap-2 shadow-sm cursor-pointer transition active:scale-95"
            >
              <Plus className="w-4 h-4" />
              <span>Pactar Nuevo Movimiento</span>
            </button>
          </div>

          {/* Filtro por Estado */}
          <div className="bg-white rounded-2xl p-4 border border-slate-200/90 shadow-sm flex items-center justify-between gap-3">
            <div className="inline-flex rounded-lg bg-slate-100 p-0.5 border border-slate-200 text-xs font-bold">
              <button
                type="button"
                onClick={() => setMovFilter('PENDIENTES')}
                className={`px-3 py-1.5 rounded-md transition cursor-pointer ${
                  movFilter === 'PENDIENTES'
                    ? 'bg-white text-slate-900 shadow-2xs font-black'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Pendientes ({movimientosPactados.filter((m) => m.estado === 'Pendiente').length})
              </button>
              <button
                type="button"
                onClick={() => setMovFilter('EJECUTADOS')}
                className={`px-3 py-1.5 rounded-md transition cursor-pointer ${
                  movFilter === 'EJECUTADOS'
                    ? 'bg-white text-slate-900 shadow-2xs font-black'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Ejecutados ({movimientosPactados.filter((m) => m.estado === 'Ejecutado').length})
              </button>
              <button
                type="button"
                onClick={() => setMovFilter('TODOS')}
                className={`px-3 py-1.5 rounded-md transition cursor-pointer ${
                  movFilter === 'TODOS'
                    ? 'bg-white text-slate-900 shadow-2xs font-black'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Todos ({movimientosPactados.length})
              </button>
            </div>

            <div className="text-xs text-slate-500 font-semibold">
              Mostrando <strong className="text-slate-900">{movimientosFiltrados.length}</strong> órdenes
            </div>
          </div>

          {/* Listado de Movimientos Pactados */}
          <div className="space-y-3">
            {movimientosFiltrados.length === 0 ? (
              <div className="bg-white rounded-2xl p-12 text-center border border-slate-200/90 shadow-sm">
                <ArrowRightLeft className="w-12 h-12 text-amber-300 mx-auto mb-3" />
                <h3 className="text-base font-extrabold text-slate-900">
                  No hay movimientos en este estado
                </h3>
                <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
                  Pactá una nueva orden de movimiento arriba para organizar los cambios de potrero y apartes del campo.
                </p>
              </div>
            ) : (
              movimientosFiltrados.slice(0, visibleMovsCount).map((mov) => {
                const esPendiente = mov.estado === 'Pendiente';
                const cants = mov.cantidades || {};

                return (
                  <div
                    key={mov.id}
                    className={`bg-white rounded-2xl p-5 border transition shadow-sm hover:shadow-md space-y-3 ${
                      esPendiente
                        ? 'border-amber-300/80 bg-amber-50/10'
                        : 'border-emerald-200 bg-emerald-50/10 opacity-85'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-black text-slate-400">
                          #{mov.id}
                        </span>
                        <span className="text-xs font-bold text-slate-600 flex items-center gap-1">
                          <Calendar className="w-3.5 h-3.5" /> Previsto: {formatFechaAR(mov.fecha_pactada)}
                        </span>
                        <span className="px-2 py-0.5 rounded text-[11px] font-black bg-slate-100 text-slate-800 border border-slate-200">
                          {mov.tipo_movimiento}
                        </span>
                        <span
                          className={`px-2.5 py-0.5 rounded-full text-xs font-black border ${
                            esPendiente
                              ? 'bg-amber-100 text-amber-900 border-amber-300'
                              : 'bg-emerald-100 text-emerald-900 border-emerald-300'
                          }`}
                        >
                          {esPendiente ? '⏳ Pendiente' : '✅ Ejecutado en Rodeos'}
                        </span>
                        {mov.prioridad && (
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-extrabold border ${getPrioridadStyle(
                              mov.prioridad
                            )}`}
                          >
                            {mov.prioridad}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-2">
                        {esPendiente && (
                          <button
                            type="button"
                            onClick={() => handleEjecutarMovimiento(mov)}
                            disabled={ejecutandoMovId === mov.id}
                            className="px-3.5 py-1.5 rounded-xl bg-emerald-800 hover:bg-emerald-700 text-white font-black text-xs flex items-center gap-1.5 shadow-sm transition active:scale-95 cursor-pointer disabled:opacity-50"
                            title="Aplica el movimiento directamente en los Rodeos y en la Línea de Tiempo"
                          >
                            <Check className="w-4 h-4 text-emerald-300" />
                            <span>
                              {ejecutandoMovId === mov.id ? 'Ejecutando...' : '✅ Ejecutar en Rodeos'}
                            </span>
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => handleDeleteMovimiento(mov)}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 transition cursor-pointer"
                          title="Eliminar orden"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    {/* Trayectoria Visual Origen -> Destino */}
                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs">
                      <div className="flex items-center gap-3">
                        <div className="font-extrabold text-slate-900">
                          <span className="text-[10px] font-bold text-slate-400 uppercase block">Origen</span>
                          {mov.rodeo_origen_nombre || 'Rodeo Origen'}
                          {mov.potrero_origen != null && (
                            <span className="text-slate-500 font-semibold block text-[11px]">
                              📍 Lote {mov.potrero_origen}
                            </span>
                          )}
                        </div>

                        <ArrowRightLeft className="w-4 h-4 text-emerald-700" />

                        <div className="font-extrabold text-slate-900">
                          <span className="text-[10px] font-bold text-slate-400 uppercase block">Destino</span>
                          {mov.tipo_movimiento === 'Aparte a Rodeo Nuevo' && (
                            <span className="inline-block px-1.5 py-0.5 mr-1.5 rounded bg-amber-100 text-amber-900 text-[10px] font-black uppercase tracking-wider border border-amber-300">
                              ★ Nuevo Rodeo
                            </span>
                          )}
                          <span>{mov.rodeo_destino_nombre || (mov.potrero_destino ? `Lote ${mov.potrero_destino}` : 'Destino')}</span>
                          {mov.potrero_destino != null && (
                            <span className="text-slate-500 font-semibold block text-[11px]">
                              📍 Lote {mov.potrero_destino}
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Desglose de Cabezas */}
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="px-2.5 py-1 rounded-lg bg-emerald-900 text-white font-black text-xs">
                          Total: {mov.cantidad_cabezas || 0} cab.
                        </span>
                        {cants.vacas > 0 && (
                          <span className="px-2 py-0.5 rounded bg-white border border-slate-200 text-slate-700 text-[11px] font-bold">
                            Vacas: {cants.vacas}
                          </span>
                        )}
                        {(cants.terneros_machos > 0 || cants.terneros_hembras > 0) && (
                          <span className="px-2 py-0.5 rounded bg-white border border-slate-200 text-slate-700 text-[11px] font-bold">
                            Terneros: {(Number(cants.terneros_machos) || 0) + (Number(cants.terneros_hembras) || 0)} (M:{cants.terneros_machos || 0}/H:{cants.terneros_hembras || 0})
                          </span>
                        )}
                        {cants.vaquillonas > 0 && (
                          <span className="px-2 py-0.5 rounded bg-white border border-slate-200 text-slate-700 text-[11px] font-bold">
                            Vaq: {cants.vaquillonas}
                          </span>
                        )}
                        {cants.toros > 0 && (
                          <span className="px-2 py-0.5 rounded bg-white border border-slate-200 text-slate-700 text-[11px] font-bold">
                            Toros: {cants.toros}
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Responsable e Instrucciones */}
                    <div className="flex flex-wrap items-center justify-between text-xs text-slate-600 gap-2">
                      <div>
                        {mov.motivo && (
                          <p className="italic text-slate-700">
                            <strong>Instrucciones:</strong> {mov.motivo}
                          </p>
                        )}
                      </div>
                      {mov.responsable && (
                        <div className="text-[11px] font-semibold text-slate-500">
                          Asignado a: <strong className="text-slate-800">{mov.responsable}</strong>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL: REGISTRAR / EDITAR EN CUADERNO VETERINARIO                         */}
      {/* ========================================================================= */}
      {showOrdenarSemanaModal && (() => {
        const tareaById = new Map((tareas || []).map((t) => [String(t.id), t]));
        const res = ordenarSemanaResult;
        const selectedCleanCount = (res?.sugerencias_limpieza || []).filter((s) => s._checked).length;

        const copyPartePersonal = () => {
          const list = res?.delegar_personal || [];
          if (list.length === 0) return;
          const lines = [
            `*Parte de Campo — Estancia San José*`,
            ...list.map((d) => {
              const tk = tareaById.get(String(d.task_id));
              return `• ${tk?.titulo || 'Tarea'}${d.responsable ? ` (${d.responsable})` : ''}${d.nota ? ` — ${d.nota}` : ''}`;
            }),
          ];
          navigator.clipboard?.writeText(lines.join('\n'));
          notify?.('Parte copiado para pegar en WhatsApp.', 'success');
        };

        return (
          <div
            className="fixed inset-0 z-[1050] bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
            onClick={() => !ordenarSemanaApplying && setShowOrdenarSemanaModal(false)}
          >
            <div
              className="bg-white w-full max-w-2xl max-h-[90vh] rounded-2xl shadow-2xl border border-slate-200 flex flex-col overflow-hidden"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Header */}
              <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="text-base font-black text-slate-900 flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-emerald-700 shrink-0" />
                    <span>Ordenar semana (IA)</span>
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Priorización práctica según tus días en el campo. Nada se modifica sin tu confirmación.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowOrdenarSemanaModal(false)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Body */}
              <div className="p-4 sm:p-5 overflow-y-auto space-y-4">
                {/* Controles rápidos */}
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/90 space-y-3">
                  <div className="space-y-1.5">
                    <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-600 block">
                      Días en el campo
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {DIAS_SEMANA_OPTS.map((d) => {
                        const on = diasEnCampo.includes(d);
                        return (
                          <button
                            key={d}
                            type="button"
                            onClick={() => toggleDiaEnCampo(d)}
                            className={`px-2.5 py-1 rounded-lg text-xs font-bold border transition cursor-pointer ${
                              on
                                ? 'bg-emerald-700 text-white border-emerald-700'
                                : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-100'
                            }`}
                          >
                            {d}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {[
                        { id: 'semana', label: 'Semana completa' },
                        { id: 'hoy', label: 'Solo hoy' },
                        { id: 'vencidas', label: 'Despejar vencidas' },
                      ].map((e) => (
                        <button
                          key={e.id}
                          type="button"
                          onClick={() => setEnfoqueSemana(e.id)}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition cursor-pointer ${
                            enfoqueSemana === e.id
                              ? 'bg-slate-900 text-white border-slate-900'
                              : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                          }`}
                        >
                          {e.label}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={handleRunOrdenarSemana}
                      disabled={ordenarSemanaLoading}
                      className="px-3.5 py-1.5 rounded-xl bg-emerald-800 hover:bg-emerald-900 disabled:opacity-50 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>{ordenarSemanaLoading ? 'Analizando...' : 'Analizar y ordenar'}</span>
                    </button>
                  </div>
                </div>

                {ordenarSemanaError && (
                  <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 font-semibold">
                    {ordenarSemanaError}
                  </div>
                )}

                {res && (
                  <div className="space-y-4">
                    {/* Diagnóstico corto */}
                    {res.diagnostico && (
                      <div className="p-3.5 rounded-xl bg-emerald-50/70 border border-emerald-200 text-xs text-emerald-950 font-semibold leading-relaxed">
                        {res.diagnostico}
                      </div>
                    )}

                    {/* 1) Hacer ya / Prioridad real */}
                    {res.hacer_ya.length > 0 && (
                      <div className="space-y-1.5">
                        <h4 className="text-xs font-black uppercase tracking-wider text-rose-800">
                          1. Hacer ya / Prioridad real
                        </h4>
                        <div className="space-y-1.5">
                          {res.hacer_ya.map((x, idx) => {
                            const tk = tareaById.get(String(x.task_id));
                            return (
                              <div key={`${x.task_id}-${idx}`} className="p-2.5 rounded-xl bg-rose-50/50 border border-rose-200/80 text-xs">
                                <div className="font-bold text-slate-900">{tk?.titulo}</div>
                                <div className="text-[11px] text-slate-600 mt-0.5">{x.motivo}</div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* 2) Plan por días + Remoto / Desde oficina */}
                    {(res.plan_por_dias.length > 0 || res.remoto_oficina.length > 0) && (
                      <div className="space-y-2">
                        <h4 className="text-xs font-black uppercase tracking-wider text-slate-800">
                          2. Plan por días & Remoto
                        </h4>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          {res.plan_por_dias.map((d) => (
                            <div key={d.dia} className="p-2.5 rounded-xl bg-white border border-slate-200 space-y-1">
                              <div className="text-[11px] font-black uppercase text-emerald-800">{d.dia} (Campo)</div>
                              {d.items.map((it, i) => {
                                const tk = tareaById.get(String(it.task_id));
                                return (
                                  <div key={`${it.task_id}-${i}`} className="text-xs text-slate-800">
                                    • <span className="font-semibold">{tk?.titulo}</span>
                                  </div>
                                );
                              })}
                            </div>
                          ))}
                          {res.remoto_oficina.length > 0 && (
                            <div className="p-2.5 rounded-xl bg-blue-50/50 border border-blue-200/80 space-y-1">
                              <div className="text-[11px] font-black uppercase text-blue-900">Remoto / Desde oficina</div>
                              {res.remoto_oficina.map((it, i) => {
                                const tk = tareaById.get(String(it.task_id));
                                return (
                                  <div key={`${it.task_id}-${i}`} className="text-xs text-slate-800">
                                    • <span className="font-semibold">{tk?.titulo}</span>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      </div>
                    )}

                    {/* 3) Para delegar al personal */}
                    {res.delegar_personal.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <h4 className="text-xs font-black uppercase tracking-wider text-slate-800">
                            3. Para delegar al personal
                          </h4>
                          <button
                            type="button"
                            onClick={copyPartePersonal}
                            className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 text-[11px] font-bold cursor-pointer"
                          >
                            Copiar parte
                          </button>
                        </div>
                        <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
                          {res.delegar_personal.map((d, i) => {
                            const tk = tareaById.get(String(d.task_id));
                            return (
                              <div key={`${d.task_id}-${i}`} className="text-xs text-slate-800">
                                • <span className="font-semibold">{tk?.titulo}</span>
                                {d.responsable && <span className="text-slate-500"> ({d.responsable})</span>}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* 4) Sugerencias de limpieza (confirmables) */}
                    {res.sugerencias_limpieza.length > 0 && (
                      <div className="space-y-1.5">
                        <h4 className="text-xs font-black uppercase tracking-wider text-amber-800">
                          4. Sugerencias de limpieza (confirmables)
                        </h4>
                        <div className="space-y-1.5">
                          {res.sugerencias_limpieza.map((s, idx) => {
                            const tk = tareaById.get(String(s.task_id));
                            return (
                              <label
                                key={`${s.task_id}-${idx}`}
                                className="flex items-start gap-2.5 p-2.5 rounded-xl bg-amber-50/40 border border-amber-200/80 text-xs cursor-pointer"
                              >
                                <input
                                  type="checkbox"
                                  checked={Boolean(s._checked)}
                                  onChange={(e) =>
                                    setOrdenarSemanaResult((prev) => ({
                                      ...prev,
                                      sugerencias_limpieza: prev.sugerencias_limpieza.map((x, i) =>
                                        i === idx ? { ...x, _checked: e.target.checked } : x
                                      ),
                                    }))
                                  }
                                  className="mt-0.5 w-4 h-4 rounded border-slate-300 text-emerald-700 shrink-0"
                                />
                                <div className="min-w-0 flex-1">
                                  <div className="font-bold text-slate-900">{tk?.titulo}</div>
                                  <div className="text-[11px] text-amber-900 font-semibold">
                                    {s.nueva_prioridad ? `Prioridad → ${s.nueva_prioridad}` : ''}
                                    {s.nueva_fecha ? ` · Fecha → ${formatFechaAR(s.nueva_fecha)}` : ''}
                                    {s.fijar_calendario ? ' · Fijar en Calendario' : ''}
                                  </div>
                                  {s.motivo && <div className="text-[11px] text-slate-600">{s.motivo}</div>}
                                </div>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Footer */}
              <div className="px-4 sm:px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowOrdenarSemanaModal(false)}
                  disabled={ordenarSemanaApplying}
                  className="px-3.5 py-2 rounded-xl bg-white border border-slate-300 text-slate-700 text-xs font-bold cursor-pointer"
                >
                  Cerrar
                </button>
                {selectedCleanCount > 0 && (
                  <button
                    type="button"
                    disabled={ordenarSemanaApplying}
                    onClick={handleApplyOrdenarSemana}
                    className="px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white text-xs font-extrabold cursor-pointer transition"
                  >
                    {ordenarSemanaApplying
                      ? 'Aplicando...'
                      : `Aplicar cambios seleccionados (${selectedCleanCount})`}
                  </button>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {showSmartImportModal && (
        <div
          className="fixed inset-0 z-[1050] bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => !smartImportSaving && setShowSmartImportModal(false)}
        >
          <div
            className="bg-white w-full max-w-2xl max-h-[90vh] rounded-2xl shadow-2xl border border-slate-200 flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-slate-200 flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-black text-slate-900 flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-emerald-700" />
                  Importar con IA — Cuaderno de Campo
                </h3>
                <p className="text-xs text-slate-600 mt-0.5">
                  Pegá notas, mensajes o partes: la IA los separa en Tareas, Veterinario o Movimientos para que revises antes de guardar.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowSmartImportModal(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4">
              <div className="space-y-2">
                <textarea
                  rows={4}
                  value={smartImportText}
                  onChange={(e) => setSmartImportText(e.target.value)}
                  placeholder="Ej: Comprar 4 rollos de alambre y revisar molino del potrero 14 el viernes. También vacunar terneros de Coloradas contra mancha..."
                  className="w-full px-3 py-2.5 text-xs rounded-xl border border-slate-300 focus:ring-2 focus:ring-emerald-500 focus:border-emerald-600"
                />
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] text-slate-500">
                    Pestaña activa como pista por defecto:{' '}
                    <strong className="text-slate-700">
                      {activeSolapa === 'veterinario'
                        ? 'Cuaderno Veterinario'
                        : activeSolapa === 'movimientos'
                        ? 'Movimientos Pactados'
                        : 'Tareas & Recorridas'}
                    </strong>
                  </span>
                  <button
                    type="button"
                    onClick={handleAnalyzeSmartImport}
                    disabled={smartImportAnalyzing || !smartImportText.trim()}
                    className="px-3.5 py-2 rounded-xl bg-emerald-800 hover:bg-emerald-900 disabled:opacity-50 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>{smartImportAnalyzing ? 'Analizando...' : 'Analizar y Clasificar'}</span>
                  </button>
                </div>
              </div>

              {smartImportItems.length > 0 && (
                <div className="space-y-2.5 pt-2 border-t border-slate-200">
                  <div className="text-xs font-extrabold text-slate-800">
                    Vista previa antes de guardar ({smartImportItems.filter((i) => i.checked).length} seleccionados)
                  </div>
                  {smartImportItems.map((it, idx) => (
                    <div
                      key={it._id}
                      className={`p-3 rounded-xl border space-y-2 text-xs ${
                        it.checked ? 'bg-slate-50/70 border-slate-200' : 'bg-slate-50/30 border-slate-100 opacity-60'
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={Boolean(it.checked)}
                          onChange={(e) =>
                            setSmartImportItems((prev) =>
                              prev.map((x, i) => (i === idx ? { ...x, checked: e.target.checked } : x))
                            )
                          }
                          className="w-4 h-4 rounded border-slate-300 text-emerald-700 cursor-pointer shrink-0"
                        />
                        <input
                          type="text"
                          value={it.titulo}
                          onChange={(e) =>
                            setSmartImportItems((prev) =>
                              prev.map((x, i) => (i === idx ? { ...x, titulo: e.target.value } : x))
                            )
                          }
                          className="flex-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white font-bold text-slate-900"
                        />
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pl-6">
                        <select
                          value={it.destino}
                          onChange={(e) =>
                            setSmartImportItems((prev) =>
                              prev.map((x, i) => (i === idx ? { ...x, destino: e.target.value } : x))
                            )
                          }
                          className="px-2 py-1 rounded-lg border border-slate-300 bg-white text-[11px] font-bold text-slate-800"
                        >
                          <option value="tarea">Destino: Tarea</option>
                          <option value="veterinario">Destino: Cuaderno Vet</option>
                          <option value="movimiento">Destino: Movimiento</option>
                        </select>

                        {it.destino === 'tarea' ? (
                          <select
                            value={it.tipo_registro}
                            onChange={(e) =>
                              setSmartImportItems((prev) =>
                                prev.map((x, i) => (i === idx ? { ...x, tipo_registro: e.target.value } : x))
                              )
                            }
                            className="px-2 py-1 rounded-lg border border-slate-300 bg-white text-[11px] font-semibold"
                          >
                            {TIPOS_REGISTRO_CUADERNO.map((tr) => (
                              <option key={tr} value={tr}>
                                {tr}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <input
                            type="text"
                            value={it.rodeo_nombre || ''}
                            onChange={(e) =>
                              setSmartImportItems((prev) =>
                                prev.map((x, i) => (i === idx ? { ...x, rodeo_nombre: e.target.value } : x))
                              )
                            }
                            placeholder="Rodeo..."
                            className="px-2 py-1 rounded-lg border border-slate-300 bg-white text-[11px]"
                          />
                        )}

                        <input
                          type="date"
                          value={it.fecha_limite || ''}
                          onChange={(e) =>
                            setSmartImportItems((prev) =>
                              prev.map((x, i) => (i === idx ? { ...x, fecha_limite: e.target.value } : x))
                            )
                          }
                          className="px-2 py-1 rounded-lg border border-slate-300 bg-white text-[11px]"
                        />

                        {it.destino === 'tarea' ? (
                          <select
                            value={it.ambito_ejecucion}
                            onChange={(e) =>
                              setSmartImportItems((prev) =>
                                prev.map((x, i) => (i === idx ? { ...x, ambito_ejecucion: e.target.value } : x))
                              )
                            }
                            className="px-2 py-1 rounded-lg border border-slate-300 bg-white text-[11px] font-semibold"
                          >
                            <option value="Empleados">Empleados / Campo</option>
                            <option value="Administración">Administración / Propia</option>
                          </select>
                        ) : (
                          <span className="px-2 py-1 text-[10.5px] text-slate-500 self-center truncate">
                            {it.destino === 'veterinario' ? it.tipo_labor : it.rodeo_destino || 'Movimiento'}
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowSmartImportModal(false)}
                disabled={smartImportSaving}
                className="px-3.5 py-2 rounded-xl bg-white border border-slate-300 text-slate-700 text-xs font-bold cursor-pointer"
              >
                Cancelar
              </button>
              {smartImportItems.length > 0 && (() => {
                const nSel = smartImportItems.filter((i) => i.checked && i.titulo.trim()).length;
                return (
                  <button
                    type="button"
                    disabled={smartImportSaving || nSel === 0}
                    onClick={handleSaveSmartImport}
                    className="px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white text-xs font-extrabold cursor-pointer transition"
                  >
                    {smartImportSaving ? 'Guardando...' : `Guardar seleccionados (${nSel})`}
                  </button>
                );
              })()}
            </div>
          </div>
        </div>
      )}

      {showVetModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-150 my-8">
            <div className="px-5 py-4 bg-purple-950 text-white flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Stethoscope className="w-5 h-5 text-purple-300" />
                <h3 className="text-base font-extrabold">
                  {editingVetItem ? 'Editar Anotación Veterinaria' : 'Nueva Indicación Sanitaria en Manga'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowVetModal(false)}
                className="p-1 rounded-lg bg-white/10 hover:bg-white/20 text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveVet} className="p-5 space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    Fecha de la Intervención *
                  </label>
                  <input
                    type="date"
                    required
                    value={vetForm.fecha}
                    onChange={(e) => setVetForm({ ...vetForm, fecha: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-semibold"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    Médico Veterinario *
                  </label>
                  <input
                    type="text"
                    required
                    value={vetForm.veterinario}
                    onChange={(e) => setVetForm({ ...vetForm, veterinario: e.target.value })}
                    placeholder="Ej: Dr. Martín Gómez"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-semibold"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    Rodeo Vinculado
                  </label>
                  <select
                    value={vetForm.rodeo_id}
                    onChange={(e) => {
                      const r = rodeos.find((x) => String(x.id) === e.target.value);
                      setVetForm({
                        ...vetForm,
                        rodeo_id: e.target.value,
                        rodeo_nombre: r?.nombre || '',
                      });
                    }}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-semibold"
                  >
                    <option value="">Lote General / Sin rodeo específico</option>
                    {rodeos.map((r) => (
                      <option key={r.id} value={r.id}>
                        {formatRodeoOption(r)}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    Tipo de Labor Sanitaria *
                  </label>
                  <select
                    value={vetForm.tipo_labor}
                    onChange={(e) => setVetForm({ ...vetForm, tipo_labor: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-semibold"
                  >
                    {LABORES_VETERINARIAS.map((l) => (
                      <option key={l} value={l}>
                        {l}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Métricas opcionales de Tacto / Ecografía / CC */}
                <div className="sm:col-span-2 grid grid-cols-2 sm:grid-cols-4 gap-2 p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <div>
                    <label className="block text-[10px] font-bold text-slate-600 mb-0.5">Cabezas pasadas</label>
                    <input
                      type="number"
                      min="0"
                      value={vetForm.cabezas_pasadas || ''}
                      onChange={(e) => setVetForm({ ...vetForm, cabezas_pasadas: e.target.value })}
                      placeholder="Ej. 120"
                      className="w-full px-2 py-1.5 rounded-lg border border-slate-300 bg-white text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-emerald-700 mb-0.5">Preñadas</label>
                    <input
                      type="number"
                      min="0"
                      value={vetForm.prenadas || ''}
                      onChange={(e) => setVetForm({ ...vetForm, prenadas: e.target.value })}
                      placeholder="Ej. 108"
                      className="w-full px-2 py-1.5 rounded-lg border border-slate-300 bg-white text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-rose-700 mb-0.5">Vacías</label>
                    <input
                      type="number"
                      min="0"
                      value={vetForm.vacias || ''}
                      onChange={(e) => setVetForm({ ...vetForm, vacias: e.target.value })}
                      placeholder="Ej. 12"
                      className="w-full px-2 py-1.5 rounded-lg border border-slate-300 bg-white text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-amber-800 mb-0.5">CC (1–5)</label>
                    <input
                      type="number"
                      step="0.1"
                      min="1"
                      max="5"
                      value={vetForm.condicion_corporal || ''}
                      onChange={(e) => setVetForm({ ...vetForm, condicion_corporal: e.target.value })}
                      placeholder="Ej. 2.8"
                      className="w-full px-2 py-1.5 rounded-lg border border-slate-300 bg-white text-xs"
                    />
                  </div>
                </div>

                {/* Bloque colapsable: Pactar movimiento de hacienda derivado */}
                {!editingVetItem && (
                  <div className="sm:col-span-2 p-3 rounded-xl bg-indigo-50/60 border border-indigo-200 space-y-2">
                    <label className="inline-flex items-center gap-2 text-xs font-bold text-indigo-950 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(vetForm.pactar_movimiento)}
                        onChange={(e) => setVetForm({ ...vetForm, pactar_movimiento: e.target.checked })}
                        className="rounded border-indigo-400 text-indigo-700"
                      />
                      <span>⇄ Pactar movimiento de hacienda derivado</span>
                    </label>
                    {vetForm.pactar_movimiento && (
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
                        <select
                          value={vetForm.mov_destino_nombre || ''}
                          onChange={(e) => setVetForm({ ...vetForm, mov_destino_nombre: e.target.value })}
                          className="px-2.5 py-1.5 rounded-lg border border-indigo-200 bg-white text-xs font-semibold"
                        >
                          <option value="">Rodeo destino…</option>
                          {rodeos.map((r) => (
                            <option key={r.id} value={r.nombre}>
                              {r.nombre}
                            </option>
                          ))}
                        </select>
                        <input
                          type="number"
                          min="1"
                          value={vetForm.mov_cantidad || ''}
                          onChange={(e) => setVetForm({ ...vetForm, mov_cantidad: e.target.value })}
                          placeholder="Cant. cabezas"
                          className="px-2.5 py-1.5 rounded-lg border border-indigo-200 bg-white text-xs"
                        />
                        <input
                          type="text"
                          value={vetForm.mov_descripcion || ''}
                          onChange={(e) => setVetForm({ ...vetForm, mov_descripcion: e.target.value })}
                          placeholder="Ej. Pasar vacías a Cola Corta"
                          className="px-2.5 py-1.5 rounded-lg border border-indigo-200 bg-white text-xs"
                        />
                      </div>
                    )}
                  </div>
                )}

                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    Diagnóstico Clínico / Hallazgos en Manga
                  </label>
                  <textarea
                    rows={2}
                    value={vetForm.diagnostico}
                    onChange={(e) => setVetForm({ ...vetForm, diagnostico: e.target.value })}
                    placeholder="Ej: Tacto 92% preñez, 8 vacas vacías CUT. Cuadro de queratoconjuntivitis en 3 terneros..."
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    Tratamiento Indicado & Medicamentos
                  </label>
                  <textarea
                    rows={2}
                    value={vetForm.tratamiento_indicado}
                    onChange={(e) => setVetForm({ ...vetForm, tratamiento_indicado: e.target.value })}
                    placeholder="Ej: Maxibiotic L.A. 20 ml por animal, repetir a las 72 hs si no remite..."
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    Medicamentos Usados (Insumos)
                  </label>
                  <input
                    type="text"
                    value={vetForm.medicamentos_usados}
                    onChange={(e) => setVetForm({ ...vetForm, medicamentos_usados: e.target.value })}
                    placeholder="Ej: Maxibiotic L.A., Dexametasona"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    Recomendaciones para el Personal
                  </label>
                  <input
                    type="text"
                    value={vetForm.recomendaciones}
                    onChange={(e) => setVetForm({ ...vetForm, recomendaciones: e.target.value })}
                    placeholder="Ej: Mantener en piquete sombra con agua limpia"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-200">
                {vetForm.fecha ? (
                  <a
                    href={buildGoogleCalendarUrl({
                      title: `San José · Vet: ${vetForm.tipo_labor || 'Intervención'} (${vetForm.rodeo_nombre || 'Rodeo'})`,
                      fecha: vetForm.fecha,
                      details: `Labor Veterinaria: ${vetForm.tipo_labor || ''}\nRodeo: ${vetForm.rodeo_nombre || ''}\nVeterinario: ${vetForm.veterinario || 'Médico Veterinario'}\nDiagnóstico: ${vetForm.diagnostico || ''}\nTratamiento: ${vetForm.tratamiento_indicado || ''}\nMedicamentos: ${vetForm.medicamentos_usados || ''}\nRecomendaciones: ${vetForm.recomendaciones || ''}\nEstablecimiento San José · Agroganadera Rincón del Sur S.A.`,
                      location: 'Establecimiento San José, Las Flores, Pcia. de Buenos Aires',
                    })}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-3 py-2 rounded-xl bg-purple-50 hover:bg-purple-100 text-purple-900 border border-purple-200 text-xs font-bold flex items-center gap-1.5 transition"
                    title="Agendar intervención en Google Calendar con recordatorio"
                  >
                    <span>📅 Agendar en mi Calendar</span>
                  </a>
                ) : <div />}

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowVetModal(false)}
                    className="px-4 py-2 rounded-xl border border-slate-300 text-slate-700 font-bold hover:bg-slate-50 cursor-pointer"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-2 rounded-xl bg-purple-900 hover:bg-purple-800 text-white font-black flex items-center gap-1.5 shadow-sm cursor-pointer"
                  >
                    <Save className="w-4 h-4" />
                    <span>Guardar en Cuaderno</span>
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL: PACTAR NUEVO MOVIMIENTO DE HACIENDA                                */}
      {/* ========================================================================= */}
      {showMovModal && (() => {
        const selectedOrigenRodeo = rodeos.find((r) => String(r.id) === String(movForm.rodeo_origen_id));
        const selectedDestinoRodeo = rodeos.find((r) => String(r.id) === String(movForm.rodeo_destino_id));
        const maxVacas = selectedOrigenRodeo?.vacas || 0;
        const maxTM = selectedOrigenRodeo?.terneros_machos || 0;
        const maxTH = selectedOrigenRodeo?.terneros_hembras || 0;
        const maxVaq = selectedOrigenRodeo?.vaquillonas_reposicion || 0;
        const maxToros = (selectedOrigenRodeo?.toros_padres || 0) + (selectedOrigenRodeo?.toritos || 0);
        const totalTrasladar =
          (parseInt(movForm.cantidades.vacas, 10) || 0) +
          (parseInt(movForm.cantidades.terneros_machos, 10) || 0) +
          (parseInt(movForm.cantidades.terneros_hembras, 10) || 0) +
          (parseInt(movForm.cantidades.vaquillonas, 10) || 0) +
          (parseInt(movForm.cantidades.toros, 10) || 0);

        const handlePasarTodoStock = () => {
          if (!selectedOrigenRodeo) return;
          setMovForm((prev) => ({
            ...prev,
            cantidades: {
              ...prev.cantidades,
              vacas: maxVacas,
              terneros_machos: maxTM,
              terneros_hembras: maxTH,
              vaquillonas: maxVaq,
              toros: maxToros,
            },
          }));
        };

        const handleResetCantidades = () => {
          setMovForm((prev) => ({
            ...prev,
            cantidades: {
              ...prev.cantidades,
              vacas: 0,
              terneros_machos: 0,
              terneros_hembras: 0,
              vaquillonas: 0,
              toros: 0,
            },
          }));
        };

        const handleTipoMovimientoChange = (nuevoTipo) => {
          let updatedCantidades = { ...movForm.cantidades };
          if (nuevoTipo === 'Cambio de Potrero' && selectedOrigenRodeo) {
            updatedCantidades = {
              vacas: maxVacas,
              terneros_machos: maxTM,
              terneros_hembras: maxTH,
              vaquillonas: maxVaq,
              toros: maxToros,
            };
          }
          setMovForm((prev) => ({
            ...prev,
            tipo_movimiento: nuevoTipo,
            cantidades: updatedCantidades,
            nuevo_rodeo_nombre:
              nuevoTipo === 'Aparte a Rodeo Nuevo' && !prev.nuevo_rodeo_nombre
                ? `Destete ${selectedOrigenRodeo?.nombre || 'Lote'}`
                : prev.nuevo_rodeo_nombre,
          }));
        };

        const handleRodeoOrigenChange = (rodeoId) => {
          const orig = rodeos.find((x) => String(x.id) === String(rodeoId));
          const origPotrero = orig?.potrero_numero != null ? String(orig.potrero_numero) : '';
          let cants = { ...movForm.cantidades };

          if (movForm.tipo_movimiento === 'Cambio de Potrero' && orig) {
            cants = {
              vacas: orig.vacas || 0,
              terneros_machos: orig.terneros_machos || 0,
              terneros_hembras: orig.terneros_hembras || 0,
              vaquillonas: orig.vaquillonas_reposicion || 0,
              toros: (orig.toros_padres || 0) + (orig.toritos || 0),
            };
          } else if (orig) {
            // Ajustar topes si las cantidades anteriores superan el nuevo origen
            cants = {
              vacas: Math.min(parseInt(cants.vacas, 10) || 0, orig.vacas || 0),
              terneros_machos: Math.min(parseInt(cants.terneros_machos, 10) || 0, orig.terneros_machos || 0),
              terneros_hembras: Math.min(parseInt(cants.terneros_hembras, 10) || 0, orig.terneros_hembras || 0),
              vaquillonas: Math.min(parseInt(cants.vaquillonas, 10) || 0, orig.vaquillonas_reposicion || 0),
              toros: Math.min(parseInt(cants.toros, 10) || 0, (orig.toros_padres || 0) + (orig.toritos || 0)),
            };
          }

          setMovForm((prev) => ({
            ...prev,
            rodeo_origen_id: rodeoId,
            potrero_origen: origPotrero,
            cantidades: cants,
          }));
        };

        return (
          <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
            <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-xl overflow-hidden animate-in fade-in zoom-in-95 duration-150 my-8">
              <div className="px-5 py-4 bg-emerald-950 text-white flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <ArrowRightLeft className="w-5 h-5 text-emerald-300" />
                  <h3 className="text-base font-extrabold">Pactar Movimiento / Aparte de Hacienda</h3>
                </div>
                <button
                  type="button"
                  onClick={() => setShowMovModal(false)}
                  className="p-1 rounded-lg bg-white/10 hover:bg-white/20 text-white cursor-pointer transition"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <form onSubmit={handleSaveMovimientoPactado} className="p-5 space-y-4 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  {/* Fecha Prevista */}
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      Fecha Prevista / Pactada *
                    </label>
                    <input
                      type="date"
                      required
                      value={movForm.fecha_pactada}
                      onChange={(e) => setMovForm({ ...movForm, fecha_pactada: e.target.value })}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-semibold text-slate-900 focus:outline-none focus:border-emerald-600"
                    />
                  </div>

                  {/* Tipo de Movimiento (3 opciones) */}
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      Tipo de Movimiento *
                    </label>
                    <select
                      value={movForm.tipo_movimiento}
                      onChange={(e) => handleTipoMovimientoChange(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-bold text-slate-900 focus:outline-none focus:border-emerald-600 cursor-pointer"
                    >
                      <option value="Cambio de Potrero">Cambio de Potrero (rodeo completo)</option>
                      <option value="Pase Parcial / Aparte">Pase Parcial / Aparte a Rodeo Existente</option>
                      <option value="Aparte a Rodeo Nuevo">Aparte a Rodeo Nuevo (Destete / Lote Nuevo)</option>
                    </select>
                  </div>

                  {/* Rodeo Origen */}
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      Rodeo Origen *
                    </label>
                    <select
                      required
                      value={movForm.rodeo_origen_id}
                      onChange={(e) => handleRodeoOrigenChange(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-bold text-slate-900 focus:outline-none focus:border-emerald-600 cursor-pointer"
                    >
                      <option value="">Elegí rodeo origen...</option>
                      {rodeos.map((r) => (
                        <option key={r.id} value={r.id}>
                          {formatRodeoOption(r)}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Tarjeta Informativa Compacta de Stock Disponible en Origen */}
                  {selectedOrigenRodeo && (
                    <div className="sm:col-span-2 p-3.5 rounded-xl bg-emerald-50/70 border border-emerald-200 text-xs shadow-xs space-y-1.5">
                      <div className="flex items-center justify-between font-bold text-slate-900">
                        <span className="flex items-center gap-1.5 text-emerald-950 font-black">
                          <Layers className="w-3.5 h-3.5 text-emerald-700" />
                          <span>Stock Disponible en {selectedOrigenRodeo.nombre}:</span>
                        </span>
                        <span className="text-emerald-800 font-mono font-black text-xs">
                          {calcRodeoCabezas(selectedOrigenRodeo)} cabezas totales
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-700 flex flex-wrap items-center gap-x-2.5 gap-y-1">
                        <span className="font-semibold text-slate-800">
                          📍 {formatPotreroLabel(selectedOrigenRodeo.potrero_numero)}
                        </span>
                        <span className="text-slate-300">·</span>
                        <span className="bg-white px-2 py-0.5 rounded border border-emerald-200">
                          <strong>{maxVacas}</strong> Vacas
                        </span>
                        <span className="bg-white px-2 py-0.5 rounded border border-emerald-200">
                          <strong>{maxTM}</strong> Tern. M
                        </span>
                        <span className="bg-white px-2 py-0.5 rounded border border-emerald-200">
                          <strong>{maxTH}</strong> Tern. H
                        </span>
                        <span className="bg-white px-2 py-0.5 rounded border border-emerald-200">
                          <strong>{maxVaq}</strong> Vaq. Rep.
                        </span>
                        <span className="bg-white px-2 py-0.5 rounded border border-emerald-200">
                          <strong>{maxToros}</strong> Toros
                        </span>
                      </div>
                    </div>
                  )}

                  {/* OPCIÓN 1: CAMBIO DE POTRERO (RODEO COMPLETO) */}
                  {movForm.tipo_movimiento === 'Cambio de Potrero' && (
                    <>
                      <div className="sm:col-span-2">
                        <label className="block text-[11px] font-bold text-slate-700 mb-1">
                          Potrero Destino *
                        </label>
                        <select
                          required
                          value={movForm.potrero_destino}
                          onChange={(e) => setMovForm({ ...movForm, potrero_destino: e.target.value })}
                          className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-bold text-slate-900 focus:outline-none focus:border-emerald-600 cursor-pointer"
                        >
                          <option value="">Elegí potrero destino...</option>
                          {potreros.map((p) => (
                            <option key={p.id} value={p.numero}>
                              Pot. {p.numero} - {p.nombre} ({p.hectareas} ha)
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="sm:col-span-2 p-3.5 rounded-xl bg-sky-50 border border-sky-200 text-xs space-y-1 shadow-xs">
                        <div className="font-black text-sky-950 flex items-center gap-1.5">
                          <Check className="w-4 h-4 text-sky-700" />
                          <span>
                            Rodeo completo a trasladar: {selectedOrigenRodeo ? calcRodeoCabezas(selectedOrigenRodeo) : 0} cabezas
                          </span>
                        </div>
                        <p className="text-[11px] text-sky-800">
                          Se trasladará el 100% del rodeo <strong>{selectedOrigenRodeo?.nombre || 'seleccionado'}</strong> hacia el nuevo potrero automáticamente sin necesidad de tipear cada categoría manual.
                        </p>
                      </div>
                    </>
                  )}

                  {/* OPCIÓN 2: PASE PARCIAL / APARTE A RODEO EXISTENTE */}
                  {movForm.tipo_movimiento === 'Pase Parcial / Aparte' && (
                    <div className="sm:col-span-2">
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">
                        Rodeo Destino *
                      </label>
                      <select
                        required
                        value={movForm.rodeo_destino_id}
                        onChange={(e) => setMovForm({ ...movForm, rodeo_destino_id: e.target.value })}
                        className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-bold text-slate-900 focus:outline-none focus:border-emerald-600 cursor-pointer"
                      >
                        <option value="">Elegí rodeo destino...</option>
                        {rodeos
                          .filter((r) => String(r.id) !== String(movForm.rodeo_origen_id))
                          .map((r) => (
                            <option key={r.id} value={r.id}>
                              {formatRodeoOption(r)}
                            </option>
                          ))}
                      </select>
                      {selectedDestinoRodeo && (
                        <p className="text-[11px] text-slate-600 mt-1.5 font-medium">
                          Destino actual: <strong>{selectedDestinoRodeo.nombre}</strong> en {formatPotreroLabel(selectedDestinoRodeo.potrero_numero)} · Stock actual: <strong>{calcRodeoCabezas(selectedDestinoRodeo)}</strong> cab.
                        </p>
                      )}
                    </div>
                  )}

                  {/* OPCIÓN 3: APARTE A RODEO NUEVO (DESTETE / LOTE NUEVO) */}
                  {movForm.tipo_movimiento === 'Aparte a Rodeo Nuevo' && (
                    <>
                      <div>
                        <label className="block text-[11px] font-bold text-slate-700 mb-1">
                          Nombre del Rodeo Nuevo *
                        </label>
                        <input
                          type="text"
                          required
                          value={movForm.nuevo_rodeo_nombre}
                          onChange={(e) => setMovForm({ ...movForm, nuevo_rodeo_nombre: e.target.value })}
                          placeholder="Ej: Destete Noviembre 2026..."
                          className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-bold text-slate-900 focus:outline-none focus:border-emerald-600"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] font-bold text-slate-700 mb-1">
                          Rol del Rodeo *
                        </label>
                        <select
                          value={movForm.nuevo_rodeo_rol}
                          onChange={(e) => setMovForm({ ...movForm, nuevo_rodeo_rol: e.target.value })}
                          className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-semibold text-slate-900 focus:outline-none focus:border-emerald-600 cursor-pointer"
                        >
                          <option value="Reposición">Reposición</option>
                          <option value="Plantel Cría">Plantel Cría</option>
                          <option value="Invernada / Recría">Invernada / Recría</option>
                          <option value="Descarte / CUT">Descarte / CUT</option>
                        </select>
                      </div>

                      <div className="sm:col-span-2">
                        <label className="block text-[11px] font-bold text-slate-700 mb-1">
                          Potrero Destino del Nuevo Lote *
                        </label>
                        <select
                          required
                          value={movForm.potrero_destino}
                          onChange={(e) => setMovForm({ ...movForm, potrero_destino: e.target.value })}
                          className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-bold text-slate-900 focus:outline-none focus:border-emerald-600 cursor-pointer"
                        >
                          <option value="">Elegí potrero donde pastará el nuevo lote...</option>
                          {potreros.map((p) => (
                            <option key={p.id} value={p.numero}>
                              Pot. {p.numero} - {p.nombre} ({p.hectareas} ha)
                            </option>
                          ))}
                        </select>
                      </div>
                    </>
                  )}

                  {/* GRILLA EDITABLE DE CABEZAS A TRASLADAR / APARTAR (Solo para Opciones 2 y 3) */}
                  {movForm.tipo_movimiento !== 'Cambio de Potrero' && (
                    <div className="sm:col-span-2 p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <span className="text-[11px] font-black text-slate-900 uppercase block">
                            {movForm.tipo_movimiento === 'Aparte a Rodeo Nuevo'
                              ? 'Cabezas a Apartar para el Nuevo Rodeo'
                              : 'Cabezas a Trasladar al Rodeo Destino'}
                          </span>
                          <span className="text-[10.5px] text-slate-500">
                            No podés ingresar más cabezas que las disponibles en el origen.
                          </span>
                        </div>

                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={handlePasarTodoStock}
                            className="px-2.5 py-1 rounded-lg bg-emerald-800 hover:bg-emerald-700 text-white text-[11px] font-bold transition cursor-pointer"
                            title="Copia el 100% del stock disponible del rodeo origen"
                          >
                            ⇄ {movForm.tipo_movimiento === 'Aparte a Rodeo Nuevo' ? 'Apartar todo' : 'Pasar todo'}
                          </button>
                          <button
                            type="button"
                            onClick={handleResetCantidades}
                            className="px-2 py-1 rounded-lg bg-slate-200 hover:bg-slate-300 text-slate-700 text-[11px] font-semibold transition cursor-pointer"
                          >
                            Limpiar
                          </button>
                          <span className="text-xs font-black text-emerald-900 bg-emerald-100 px-2.5 py-1 rounded-lg border border-emerald-300">
                            Total: {totalTrasladar} cab.
                          </span>
                        </div>
                      </div>

                      <div className="grid grid-cols-5 gap-2">
                        {/* Vacas */}
                        <div>
                          <div className="flex items-center justify-between mb-0.5">
                            <label className="text-[10px] font-bold text-slate-700">Vacas</label>
                            <span className="text-[9px] font-mono text-slate-500">máx {maxVacas}</span>
                          </div>
                          <input
                            type="number"
                            min="0"
                            max={maxVacas}
                            value={movForm.cantidades.vacas}
                            onChange={(e) => {
                              const val = Math.min(maxVacas, Math.max(0, parseInt(e.target.value, 10) || 0));
                              setMovForm({
                                ...movForm,
                                cantidades: { ...movForm.cantidades, vacas: val },
                              });
                            }}
                            className="w-full px-2 py-1 rounded-lg border border-slate-300 text-center font-bold text-slate-900 bg-white"
                          />
                        </div>

                        {/* Terneros Machos */}
                        <div>
                          <div className="flex items-center justify-between mb-0.5">
                            <label className="text-[10px] font-bold text-slate-700">Tern. M</label>
                            <span className="text-[9px] font-mono text-slate-500">máx {maxTM}</span>
                          </div>
                          <input
                            type="number"
                            min="0"
                            max={maxTM}
                            value={movForm.cantidades.terneros_machos}
                            onChange={(e) => {
                              const val = Math.min(maxTM, Math.max(0, parseInt(e.target.value, 10) || 0));
                              setMovForm({
                                ...movForm,
                                cantidades: { ...movForm.cantidades, terneros_machos: val },
                              });
                            }}
                            className="w-full px-2 py-1 rounded-lg border border-slate-300 text-center font-bold text-slate-900 bg-white"
                          />
                        </div>

                        {/* Terneros Hembras */}
                        <div>
                          <div className="flex items-center justify-between mb-0.5">
                            <label className="text-[10px] font-bold text-slate-700">Tern. H</label>
                            <span className="text-[9px] font-mono text-slate-500">máx {maxTH}</span>
                          </div>
                          <input
                            type="number"
                            min="0"
                            max={maxTH}
                            value={movForm.cantidades.terneros_hembras}
                            onChange={(e) => {
                              const val = Math.min(maxTH, Math.max(0, parseInt(e.target.value, 10) || 0));
                              setMovForm({
                                ...movForm,
                                cantidades: { ...movForm.cantidades, terneros_hembras: val },
                              });
                            }}
                            className="w-full px-2 py-1 rounded-lg border border-slate-300 text-center font-bold text-slate-900 bg-white"
                          />
                        </div>

                        {/* Vaquillonas */}
                        <div>
                          <div className="flex items-center justify-between mb-0.5">
                            <label className="text-[10px] font-bold text-slate-700">Vaq.</label>
                            <span className="text-[9px] font-mono text-slate-500">máx {maxVaq}</span>
                          </div>
                          <input
                            type="number"
                            min="0"
                            max={maxVaq}
                            value={movForm.cantidades.vaquillonas}
                            onChange={(e) => {
                              const val = Math.min(maxVaq, Math.max(0, parseInt(e.target.value, 10) || 0));
                              setMovForm({
                                ...movForm,
                                cantidades: { ...movForm.cantidades, vaquillonas: val },
                              });
                            }}
                            className="w-full px-2 py-1 rounded-lg border border-slate-300 text-center font-bold text-slate-900 bg-white"
                          />
                        </div>

                        {/* Toros */}
                        <div>
                          <div className="flex items-center justify-between mb-0.5">
                            <label className="text-[10px] font-bold text-slate-700">Toros</label>
                            <span className="text-[9px] font-mono text-slate-500">máx {maxToros}</span>
                          </div>
                          <input
                            type="number"
                            min="0"
                            max={maxToros}
                            value={movForm.cantidades.toros}
                            onChange={(e) => {
                              const val = Math.min(maxToros, Math.max(0, parseInt(e.target.value, 10) || 0));
                              setMovForm({
                                ...movForm,
                                cantidades: { ...movForm.cantidades, toros: val },
                              });
                            }}
                            className="w-full px-2 py-1 rounded-lg border border-slate-300 text-center font-bold text-slate-900 bg-white"
                          />
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Responsable Asignado */}
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      Responsable Asignado
                    </label>
                    <input
                      type="text"
                      value={movForm.responsable}
                      onChange={(e) => setMovForm({ ...movForm, responsable: e.target.value })}
                      placeholder="Ej: Capataz / Puestero..."
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-slate-900"
                    />
                  </div>

                  {/* Prioridad */}
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      Prioridad
                    </label>
                    <select
                      value={movForm.prioridad}
                      onChange={(e) => setMovForm({ ...movForm, prioridad: e.target.value })}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-semibold text-slate-900 focus:outline-none focus:border-emerald-600 cursor-pointer"
                    >
                      <option value="Urgente">Urgente</option>
                      <option value="Alta">Alta</option>
                      <option value="Normal">Normal</option>
                    </select>
                  </div>

                  {/* Instrucciones / Motivo */}
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      Instrucciones / Motivo
                    </label>
                    <input
                      type="text"
                      value={movForm.motivo}
                      onChange={(e) => setMovForm({ ...movForm, motivo: e.target.value })}
                      placeholder="Ej: Pasar a pastura limpia por terminación de ciclo de pastoreo o aparte para destete..."
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-slate-900"
                    />
                  </div>

                  {/* Checkbox Ejecución Inmediata */}
                  <div className="sm:col-span-2 pt-1">
                    <label className="flex items-center gap-2.5 p-3 rounded-xl bg-slate-50 border border-slate-200 cursor-pointer hover:bg-emerald-50/50 transition">
                      <input
                        type="checkbox"
                        checked={movForm.ejecutar_inmediato}
                        onChange={(e) => setMovForm({ ...movForm, ejecutar_inmediato: e.target.checked })}
                        className="w-4 h-4 text-emerald-800 rounded border-slate-300 focus:ring-emerald-700 cursor-pointer"
                      />
                      <div className="text-xs">
                        <span className="font-black text-slate-900 block">
                          ⚡ Ejecutar movimiento inmediatamente en Rodeos
                        </span>
                        <span className="text-[11px] text-slate-600">
                          Aplica el traslado/aparte en el stock de rodeos y asienta el evento en la Línea de Tiempo ahora mismo.
                        </span>
                      </div>
                    </label>
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200">
                  <button
                    type="button"
                    onClick={() => setShowMovModal(false)}
                    className="px-4 py-2 rounded-xl border border-slate-300 text-slate-700 font-bold hover:bg-slate-50 cursor-pointer transition"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    className="px-5 py-2 rounded-xl bg-emerald-950 hover:bg-emerald-900 text-white font-black flex items-center gap-1.5 shadow-sm cursor-pointer transition active:scale-95"
                  >
                    <Save className="w-4 h-4 text-emerald-300" />
                    <span>{movForm.ejecutar_inmediato ? 'Pactar y Ejecutar Ahora' : 'Pactar Movimiento'}</span>
                  </button>
                </div>
              </form>
            </div>
          </div>
        );
      })()}

      {/* FICHA DE VISTA RÁPIDA DE TAREA (LECTURA -> COMPLETAR / APLAZAR / GCAL / EDITAR) */}
      {/* MODAL DE FILTRADO PREVIO: PREPARAR HOJA DE TRABAJO PDF (ECO-IMPRESIÓN) */}
      <HojaTareasPdfModal
        open={showHojaPdfModal}
        tareas={tareas.filter(
          (t) => parseTareaMeta(t).tipo_registro !== 'Notas / General' || Boolean(String(t.responsable || '').trim())
        )}
        fechaOperacion={fechaOperacion}
        onClose={() => setShowHojaPdfModal(false)}
        notify={notify}
      />

      {quickViewTarea && (
        <TareaQuickViewModal
          tarea={quickViewTarea}
          potreros={potreros}
          fechaOperacion={fechaOperacion}
          onClose={() => setQuickViewTarea(null)}
          onRefresh={onRefresh}
          notify={notify}
        />
      )}

      {/* ========================================================================= */}
      {/* MODAL EDITAR TAREA OPERATIVA (EXISTENTE)                                   */}
      {/* ========================================================================= */}
      {editingTarea &&
        createPortal(
          <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="bg-white rounded-3xl max-w-xl w-full p-6 shadow-2xl border border-slate-100 space-y-4 animate-in fade-in zoom-in duration-150">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <div className="flex items-center gap-2">
                  <Edit3 className="w-5 h-5 text-emerald-900" />
                  <h3 className="font-extrabold text-base text-slate-900">
                    Editar Tarea de Campo
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setEditingTarea(null)}
                  className="p-1 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <form onSubmit={handleSaveEditTarea} className="space-y-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Título de la Tarea *
                  </label>
                  <input
                    type="text"
                    required
                    value={editingTarea.titulo || ''}
                    onChange={(e) =>
                      setEditingTarea({ ...editingTarea, titulo: e.target.value })
                    }
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-emerald-700"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Tipo de Registro
                    </label>
                    <select
                      value={editingTarea.tipo_registro || parseTareaMeta(editingTarea).tipo_registro}
                      onChange={(e) =>
                        setEditingTarea({ ...editingTarea, tipo_registro: e.target.value })
                      }
                      className="w-full px-3 py-2 rounded-xl border border-indigo-300 bg-indigo-50/40 text-xs font-bold text-indigo-950"
                    >
                      {TIPOS_REGISTRO_CUADERNO.map((tr) => (
                        <option key={tr} value={tr}>
                          {tr}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Ámbito
                    </label>
                    <select
                      value={editingTarea.ambito_ejecucion || parseTareaMeta(editingTarea).ambito_ejecucion}
                      onChange={(e) =>
                        setEditingTarea({ ...editingTarea, ambito_ejecucion: e.target.value })
                      }
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs bg-white font-semibold"
                    >
                      <option value="Administración">👔 Administración / Propia</option>
                      <option value="Empleados">🚜 Empleados / Campo</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Categoría
                    </label>
                    <select
                      value={editingTarea.categoria || 'General'}
                      onChange={(e) =>
                        setEditingTarea({ ...editingTarea, categoria: e.target.value })
                      }
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs bg-white font-semibold"
                    >
                      {CATEGORIAS_TAREA.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Prioridad
                    </label>
                    <select
                      value={editingTarea.prioridad || 'Media'}
                      onChange={(e) =>
                        setEditingTarea({ ...editingTarea, prioridad: e.target.value })
                      }
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs bg-white font-semibold"
                    >
                      {PRIORIDADES_TAREA.map((pr) => (
                        <option key={pr} value={pr}>
                          {pr}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Potrero Vinculado
                    </label>
                    <select
                      value={
                        editingTarea.potrero_numero != null
                          ? String(editingTarea.potrero_numero)
                          : ''
                      }
                      onChange={(e) =>
                        setEditingTarea({
                          ...editingTarea,
                          potrero_numero: e.target.value ? parseInt(e.target.value, 10) : null,
                        })
                      }
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs bg-white"
                    >
                      <option value="">Sin potrero asignado</option>
                      {potreros.map((p) => (
                        <option key={p.id} value={p.numero}>
                          Lote {p.numero} - {p.nombre} ({p.hectareas} ha)
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Infraestructura
                    </label>
                    <input
                      type="text"
                      placeholder="Ej: Molino 3 / Bebedero..."
                      value={editingTarea.infraestructura_nombre || ''}
                      onChange={(e) =>
                        setEditingTarea({
                          ...editingTarea,
                          infraestructura_nombre: e.target.value,
                        })
                      }
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Fecha Límite
                    </label>
                    <input
                      type="date"
                      value={editingTarea.fecha_limite || ''}
                      onChange={(e) =>
                        setEditingTarea({ ...editingTarea, fecha_limite: e.target.value })
                      }
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs bg-white"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Responsable Asignado
                    </label>
                    <input
                      type="text"
                      placeholder="Ej: Puestero / Capataz..."
                      value={editingTarea.responsable || ''}
                      onChange={(e) =>
                        setEditingTarea({ ...editingTarea, responsable: e.target.value })
                      }
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Estado Actual de la Tarea
                  </label>
                  <select
                    value={getTareaEstado(editingTarea)}
                    onChange={(e) =>
                      setEditingTarea({
                        ...editingTarea,
                        estado: e.target.value,
                        completada: e.target.value === 'completada',
                      })
                    }
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs bg-white font-bold"
                  >
                    <option value="pendiente">⏳ Pendiente</option>
                    <option value="en_curso">🚧 En Curso (Multi-Día)</option>
                    <option value="completada">✅ Completada</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Descripción / Instrucciones de Campo y Justificación Técnica
                  </label>
                  <textarea
                    rows={4}
                    placeholder="Instrucciones operativas detalladas, materiales o justificación técnica agronómica..."
                    value={
                      editingTarea.observacionesLimpias !== undefined
                        ? editingTarea.observacionesLimpias
                        : parseTareaMeta(editingTarea).observacionesLimpias
                    }
                    onChange={(e) =>
                      setEditingTarea({ ...editingTarea, observacionesLimpias: e.target.value })
                    }
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs leading-relaxed focus:outline-none focus:ring-2 focus:ring-emerald-700"
                  />
                </div>

                <div className="pt-3 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
                  {editingTarea.fecha_limite ? (
                    <a
                      href={buildGoogleCalendarUrl({
                        title: `San José · ${editingTarea.titulo}`,
                        fecha: editingTarea.fecha_limite,
                        details: `Tarea: ${editingTarea.titulo}\nCategoría: ${editingTarea.categoria || 'General'}\nPrioridad: ${editingTarea.prioridad || 'Media'}\nPotrero: ${editingTarea.potrero_numero ? `Potrero ${editingTarea.potrero_numero}` : 'General'}\nResponsable: ${editingTarea.responsable || 'A designar'}\nInstrucciones: ${cleanTaskDescription(editingTarea.observacionesLimpias !== undefined ? editingTarea.observacionesLimpias : editingTarea.observaciones)}\nEstablecimiento San José · Agroganadera Rincón del Sur S.A.`,
                        location: 'Establecimiento San José, Las Flores, Pcia. de Buenos Aires',
                      })}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-3 py-2 rounded-xl bg-sky-50 hover:bg-sky-100 text-sky-800 border border-sky-200 text-xs font-bold flex items-center gap-1.5 transition"
                      title="Agendar en Google Calendar del celular o PC"
                    >
                      <span>📅 Agendar en mi Calendar</span>
                    </a>
                  ) : <div />}

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setEditingTarea(null)}
                      className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition cursor-pointer"
                    >
                      Cancelar
                    </button>
                    <button
                      type="submit"
                      disabled={savingEdit}
                      className="px-4 py-2 rounded-xl bg-emerald-900 hover:bg-emerald-800 text-white text-xs font-extrabold flex items-center gap-1.5 shadow-sm transition disabled:opacity-50 cursor-pointer"
                    >
                      <Save className="w-4 h-4" />
                      <span>{savingEdit ? 'Guardando...' : 'Guardar Cambios'}</span>
                    </button>
                  </div>
                </div>
              </form>
            </div>
          </div>,
          document.body
        )}

      {/* MODAL REVISIÓN HUMANA: TAREAS COLATERALES DETECTADAS POR IA */}
      {vetIaTasksModal && (
        <div
          className="fixed inset-0 z-[1100] bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
          onClick={() => !savingVetIaTasks && setVetIaTasksModal(null)}
        >
          <div
            className="bg-white rounded-2xl max-w-2xl w-full shadow-2xl border border-slate-200 overflow-hidden my-auto flex flex-col max-h-[90dvh]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 bg-slate-900 text-white flex items-start justify-between gap-3 shrink-0">
              <div>
                <div className="text-[10px] font-extrabold uppercase tracking-wider text-purple-300">
                  Revisión previa · Confirmación humana
                </div>
                <h3 className="text-base font-black mt-0.5">
                  Tareas colaterales detectadas por IA
                </h3>
                <p className="text-[11px] text-slate-300 mt-0.5">
                  Editá, desmarcá o aprobá qué tareas crear en Cuaderno de Campo vinculadas a esta indicación veterinaria.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setVetIaTasksModal(null)}
                className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 sm:p-5 overflow-y-auto space-y-3 text-xs">
              {(vetIaTasksModal.tasks || []).length === 0 && (
                <div className="p-4 rounded-xl bg-slate-50 border border-dashed border-slate-300 text-center text-slate-500">
                  No se detectaron tareas nuevas. Podés agregar una manualmente abajo.
                </div>
              )}
              {(vetIaTasksModal.tasks || []).map((tk, idx) => (
                <div
                  key={tk._id}
                  className={`p-3 rounded-xl border space-y-2 transition ${
                    tk.checked ? 'bg-purple-50/40 border-purple-200' : 'bg-slate-50 border-slate-200 opacity-65'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={tk.checked}
                      onChange={(e) => {
                        const next = vetIaTasksModal.tasks.map((x, i) =>
                          i === idx ? { ...x, checked: e.target.checked } : x
                        );
                        setVetIaTasksModal({ ...vetIaTasksModal, tasks: next });
                      }}
                      className="w-4 h-4 rounded border-slate-300 text-purple-700 cursor-pointer shrink-0"
                    />
                    <input
                      type="text"
                      value={tk.titulo}
                      onChange={(e) => {
                        const next = vetIaTasksModal.tasks.map((x, i) =>
                          i === idx ? { ...x, titulo: e.target.value } : x
                        );
                        setVetIaTasksModal({ ...vetIaTasksModal, tasks: next });
                      }}
                      className="flex-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white font-bold text-slate-900"
                    />
                    {tk.yaCreada && (
                      <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-200 text-[10px] font-bold shrink-0">
                        Ya creada
                      </span>
                    )}
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pl-6">
                    <select
                      value={tk.destino || 'Hacienda & Sanidad'}
                      onChange={(e) => {
                        const next = vetIaTasksModal.tasks.map((x, i) =>
                          i === idx ? { ...x, destino: e.target.value } : x
                        );
                        setVetIaTasksModal({ ...vetIaTasksModal, tasks: next });
                      }}
                      className="px-2 py-1 rounded-lg border border-slate-300 bg-white text-[11px] font-semibold"
                    >
                      <option value="Hacienda & Sanidad">Hacienda & Sanidad</option>
                      <option value="Compras">Compras</option>
                      <option value="Infraestructura & Mantenimiento">Infraestructura & Mantenimiento</option>
                      <option value="Notas / General">Notas / General</option>
                    </select>
                    <input
                      type="text"
                      value={tk.rodeo_or_lot || ''}
                      onChange={(e) => {
                        const next = vetIaTasksModal.tasks.map((x, i) =>
                          i === idx ? { ...x, rodeo_or_lot: e.target.value } : x
                        );
                        setVetIaTasksModal({ ...vetIaTasksModal, tasks: next });
                      }}
                      placeholder="Rodeo / Categoría"
                      className="px-2 py-1 rounded-lg border border-slate-300 bg-white text-[11px] font-semibold"
                    />
                    <select
                      value={tk.prioridad}
                      onChange={(e) => {
                        const next = vetIaTasksModal.tasks.map((x, i) =>
                          i === idx ? { ...x, prioridad: e.target.value } : x
                        );
                        setVetIaTasksModal({ ...vetIaTasksModal, tasks: next });
                      }}
                      className="px-2 py-1 rounded-lg border border-slate-300 bg-white text-[11px] font-semibold"
                    >
                      <option value="Normal">Normal</option>
                      <option value="Alta">Alta</option>
                    </select>
                    <input
                      type="date"
                      value={tk.fecha_limite || ''}
                      onChange={(e) => {
                        const newFecha = e.target.value;
                        const next = vetIaTasksModal.tasks.map((x, i) =>
                          i === idx
                            ? {
                                ...x,
                                fecha_limite: newFecha,
                                agendar_calendario:
                                  x.destino === 'Hacienda & Sanidad' && Boolean(newFecha)
                                    ? true
                                    : x.agendar_calendario,
                              }
                            : x
                        );
                        setVetIaTasksModal({ ...vetIaTasksModal, tasks: next });
                      }}
                      className="px-2 py-1 rounded-lg border border-slate-300 bg-white text-[11px]"
                    />
                  </div>
                  <div className="pl-6 flex items-center justify-between gap-2 flex-wrap">
                    <label className="inline-flex items-center gap-1.5 text-[11px] font-bold text-slate-700 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={Boolean(tk.agendar_calendario)}
                        onChange={(e) => {
                          const next = vetIaTasksModal.tasks.map((x, i) =>
                            i === idx ? { ...x, agendar_calendario: e.target.checked } : x
                          );
                          setVetIaTasksModal({ ...vetIaTasksModal, tasks: next });
                        }}
                        className="w-3.5 h-3.5 rounded border-slate-300 text-emerald-700 cursor-pointer"
                      />
                      <span>📅 Calendario</span>
                    </label>
                    {tk.reason && (
                      <div className="text-[10.5px] text-slate-500 italic">{tk.reason}</div>
                    )}
                  </div>
                </div>
              ))}
              <button
                type="button"
                onClick={() =>
                  setVetIaTasksModal({
                    ...vetIaTasksModal,
                    tasks: [
                      ...(vetIaTasksModal.tasks || []),
                      {
                        _id: `vt-man-${Date.now()}`,
                        checked: true,
                        yaCreada: false,
                        titulo: '',
                        destino: 'Hacienda & Sanidad',
                        rodeo_or_lot: vetIaTasksModal.vetItem?.rodeo_nombre || '',
                        categoria: 'Sanidad',
                        prioridad: 'Normal',
                        fecha_limite: '',
                        reason: '',
                        potrero_numero: '',
                      },
                    ],
                  })
                }
                className="w-full py-2 rounded-xl border border-dashed border-slate-300 hover:border-emerald-500 hover:bg-emerald-50/40 text-slate-700 text-xs font-bold cursor-pointer transition"
              >
                + Agregar tarea manual
              </button>
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2 shrink-0">
              <button
                type="button"
                disabled={savingVetIaTasks}
                onClick={() => setVetIaTasksModal(null)}
                className="px-4 py-2 rounded-xl border border-slate-300 bg-white text-slate-700 text-xs font-bold cursor-pointer"
              >
                Cancelar
              </button>
              {(() => {
                const nSel = (vetIaTasksModal.tasks || []).filter((t) => t.checked && t.titulo.trim()).length;
                return (
                  <button
                    type="button"
                    disabled={savingVetIaTasks || nSel === 0}
                    onClick={handleConfirmCrearTareasVetIA}
                    className="px-4 py-2 rounded-xl bg-emerald-800 hover:bg-emerald-900 text-white text-xs font-black cursor-pointer disabled:opacity-50"
                  >
                    {savingVetIaTasks
                      ? 'Creando...'
                      : nSel === 1
                        ? 'Crear 1 tarea'
                        : `Crear ${nSel} tareas`}
                  </button>
                );
              })()}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
