// src/components/SiembrasView.jsx
// Módulo de Siembras & Lotes:
// 1. Drawer de Carga/Edición en 3 bloques (Datos del Lote, Receta Agronómica/ha, Laboreos/Maquinaria/ha)
// 2. Ficha de Siembra al hacer clic (Pestaña 1: Ficha Técnica Operativa sin precios + Pestaña 2: Presupuesto Invertido en Modo Gestión + Imprimir Ficha)
// 3. Sincronización automática por ID único con Agenda/Calendario

import React, { useState, useMemo, useEffect } from 'react';
import * as XLSX from 'xlsx';
import { jsPDF } from 'jspdf';
import {
  Sprout,
  Plus,
  Edit3,
  Trash2,
  Calendar,
  MapPin,
  X,
  Check,
  ChevronDown,
  FileSpreadsheet,
  Droplets,
  Package,
  Search,
  Archive,
  Printer,
  Tractor,
  ClipboardList,
  DollarSign,
  Sparkles,
  Copy,
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import {
  formatFechaAR,
  confirmarEscrituraEjercicioCerrado,
  parseSiembraVentana,
  encodeSiembraVentanaObs,
} from '../utils/dateHelper';
import { DEFAULT_DOLAR_VENTA, resolveDolarVenta, getSiembraCostoUsd } from '../utils/valuationEngine';
import { parseSiembraData, getRecordatorioManejoCultivo } from '../utils/siembraUtils.js';
import { confirmAction } from './ConfirmDialog';
import NumericInput from './NumericInput';
import SmartComboSelect from './SmartComboSelect.jsx';
import PasteSiembraGeminiModal, { PROMPT_MAESTRO_SIEMBRA_IA } from './PasteSiembraGeminiModal.jsx';

const ESTADOS_CICLO = ['Planificada', 'Sembrada', 'Emergida', 'En Pastoreo', 'Finalizada / Histórica'];

const TIPOS_RECURSO = ['Verdeo Anual', 'Verdeo Estival', 'Pastura Perenne', 'Grano/Silaje'];

const TIPOS_INSUMO = ['Semilla', 'Fertilizante', 'Agroquímico/Coadyuvante'];

const UNIDADES_DOSIS = ['kg/ha', 'L/ha', 'cc/ha', 'bolsas/ha', 'un/ha'];

function getAvisoDosisAnomala(ins = {}, cultivo = '') {
  const dosis = Number(ins.dosis_ha) || 0;
  if (dosis <= 0) return null;
  const prod = String(ins.producto || '').toLowerCase();
  const cult = String(cultivo || '').toLowerCase();
  const u = String(ins.unidad || '').toLowerCase();
  if (cult.includes('maíz') || cult.includes('maiz')) {
    if (ins.tipo === 'Semilla' && u === 'kg/ha' && dosis < 10) {
      return 'Dosis baja para semilla de maíz';
    }
  }
  if (/herbic|glifosat|atrazin|2,4-d|coadyuv|aceite|insectic|fungic/i.test(prod) && u === 'kg/ha') {
    return 'Revisar unidad (¿L/ha o cc/ha?)';
  }
  return null;
}

const LABORES_PRESET = [
  'Disqueada',
  'Rolo picador',
  'Siembra',
  'Pulverización',
  'Fertilización al voleo',
  'Picado / Confección',
];

const MODALIDADES_LABOR = ['Propio', 'Contratista'];

function normalizarEstadoSiembra(rawEstado) {
  const s = String(rawEstado || '').trim().toLowerCase();
  if (s.includes('finaliz') || s.includes('histór') || s.includes('historic') || s.includes('archiv')) {
    return 'Finalizada / Histórica';
  }
  if (s.includes('planif') || s.includes('barbecho') || s.includes('pendiente')) return 'Planificada';
  if (s.includes('emerg')) return 'Emergida';
  if (s.includes('pastor') || s.includes('cosech')) return 'En Pastoreo';
  return 'Sembrada';
}

function getEstadoBadgeClass(estadoNorm) {
  switch (estadoNorm) {
    case 'Planificada':
      return 'bg-amber-50 text-amber-900 border-amber-300';
    case 'Sembrada':
      return 'bg-emerald-50 text-emerald-900 border-emerald-300';
    case 'Emergida':
      return 'bg-teal-50 text-teal-900 border-teal-300';
    case 'En Pastoreo':
      return 'bg-sky-50 text-sky-900 border-sky-300';
    case 'Finalizada / Histórica':
      return 'bg-slate-100 text-slate-600 border-slate-200';
    default:
      return 'bg-slate-100 text-slate-800 border-slate-300';
  }
}

function getTipoInsumoBadge(tipo) {
  if (tipo === 'Semilla') return 'bg-emerald-50 text-emerald-800 border-emerald-200';
  if (tipo === 'Fertilizante') return 'bg-amber-50 text-amber-800 border-amber-200';
  return 'bg-sky-50 text-sky-800 border-sky-200';
}

function stripMultiPotreroObs(observacionesRaw = '') {
  return String(observacionesRaw || '')
    .replace(/\[MultiLotes:\{[\s\S]*?\}\]/gi, '')
    .trim();
}

function encodeMultiPotreroObs(obsRaw = '', meta = {}) {
  const clean = stripMultiPotreroObs(obsRaw);
  const lotesClean = (Array.isArray(meta.lotes_asignados) ? meta.lotes_asignados : [])
    .filter((l) => l && l.potrero_numero != null && l.potrero_numero !== '')
    .map((l) => ({
      potrero_id: l.potrero_id ?? null,
      potrero_numero: Number(l.potrero_numero),
      potrero_nombre: l.potrero_nombre || `Potrero ${l.potrero_numero}`,
      hectareas_sembradas: Number(l.hectareas_sembradas) || 0,
      hectareas_totales_potrero: Number(l.hectareas_totales_potrero) || 0,
    }));
  const payload = {
    tipo_recurso: meta.tipo_recurso || 'Verdeo Anual',
    lotes_asignados: lotesClean,
  };
  const tag = `[MultiLotes:${JSON.stringify(payload)}]`;
  return clean ? `${tag} ${clean}` : tag;
}

function parseMultiPotreroMeta(siembra, potreros = []) {
  const parsed = parseSiembraData(siembra, potreros);
  const defaultTipo =
    clasificarRecursoForrajero(siembra?.cultivo_variedad, siembra?.variedad_hibrido) === 'perenne'
      ? 'Pastura Perenne'
      : 'Verdeo Anual';
  const tipoRecurso = TIPOS_RECURSO.includes(parsed.tipoRecurso)
    ? parsed.tipoRecurso
    : defaultTipo;

  return {
    tipo_recurso: tipoRecurso,
    modalidad_agronomica: parsed.modalidadAgronomica || 'Siembra',
    lotes_asignados: parsed.lotesAsignados,
    superficie_total_ha: parsed.superficieTotalHa,
    equipo: parsed.equipo,
  };
}

function splitCaldoYNotas(observacionesRaw = '') {
  const parsed = parseSiembraData({ observaciones: observacionesRaw }, []);
  return {
    caldo: parsed.caldo,
    notas: parsed.notasLimpias,
  };
}

function joinCaldoYNotas(caldo = '', notas = '') {
  const c = String(caldo || '').trim();
  const n = String(notas || '').trim();
  if (c && n) return `[Caldo/Dilución: ${c}] ${n}`;
  if (c) return `[Caldo/Dilución: ${c}]`;
  return n;
}

function getUnidadBase(unidadDosis = 'kg/ha') {
  const u = String(unidadDosis || '').toLowerCase();
  if (u.startsWith('kg')) return 'kg';
  if (u.startsWith('cc')) return 'cc';
  if (u.startsWith('bolsa')) return 'bolsas';
  if (u.startsWith('l')) return 'L';
  return unidadDosis.replace(/\/ha$/i, '') || 'u.';
}

function normalizarUnidadDosis(rawUnidad = '') {
  const u = String(rawUnidad || '').trim().toLowerCase();
  if (u === 'kg/ha' || u === 'kg') return 'kg/ha';
  if (u === 'l/ha' || u === 'litro' || u === 'litros' || u === 'bidón 20 l' || u === 'bidón 5 l') return 'L/ha';
  if (u === 'cc/ha' || u === 'cc' || u === 'ml/ha') return 'cc/ha';
  if (u.includes('bolsa')) return 'bolsas/ha';
  return UNIDADES_DOSIS.includes(rawUnidad) ? rawUnidad : 'kg/ha';
}

function normalizarTipoInsumo(rawTipo = '', producto = '') {
  if (TIPOS_INSUMO.includes(rawTipo)) return rawTipo;
  const txt = `${rawTipo} ${producto}`.toLowerCase();
  if (txt.includes('semill') || txt.includes('avena') || txt.includes('maíz') || txt.includes('maiz') || txt.includes('raigr') || txt.includes('festuca') || txt.includes('alfalfa') || txt.includes('trébol') || txt.includes('trebol') || txt.includes('sorgo')) {
    return 'Semilla';
  }
  if (txt.includes('urea') || txt.includes('fosf') || txt.includes('fertil') || txt.includes('fda') || txt.includes('sps') || txt.includes('nitro')) {
    return 'Fertilizante';
  }
  return 'Agroquímico/Coadyuvante';
}

// Calcula total de lote, costo/ha y subtotal de un insumo según dosis/ha y hectáreas
function calcInsumoRow(row, ha) {
  const hectareas = Number(ha) || 0;
  const dosis = Number(row.dosis_ha) || 0;
  const precio = Number(row.precio_unitario) || 0;
  const unidad = row.unidad || 'kg/ha';
  const totalLote = Math.round(dosis * hectareas * 1000) / 1000;
  // Si la dosis está en cc/ha, el precio unitario se interpreta en $/L (1000 cc = 1 L)
  const factorPrecio = unidad === 'cc/ha' ? 0.001 : 1;
  const costoHa = Math.round(dosis * factorPrecio * precio * 100) / 100;
  const subtotal = Math.round(costoHa * hectareas * 100) / 100;
  return {
    ...row,
    total_lote: totalLote,
    costo_ha: costoHa,
    subtotal,
  };
}

// Formatea el Total Lote de un insumo (para cc/ha muestra también equivalente en litros)
function formatTotalLoteInsumo(totalLote, unidad) {
  const val = Number(totalLote) || 0;
  const base = getUnidadBase(unidad);
  if (base === 'cc' && val >= 1000) {
    const litros = val / 1000;
    return `${litros.toLocaleString('es-AR', { maximumFractionDigits: 2 })} L (${val.toLocaleString('es-AR', { maximumFractionDigits: 0 })} cc)`;
  }
  return `${val.toLocaleString('es-AR', { maximumFractionDigits: 2 })} ${base}`;
}

function formatMoney(val) {
  const num = Number(val) || 0;
  return `$ ${num.toLocaleString('es-AR', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
}

function formatUsdOrder(val) {
  const num = Number(val) || 0;
  return `USD ${num.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function clasificarRecursoForrajero(cultivo = '', variedad = '') {
  const txt = `${cultivo} ${variedad}`
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  const esPerenne = /(agropiro|festuca|lotus|alfalfa|trebol|pastura|consociad|perenne|cebadilla|dactylis|phalaris|grama|ovillo|pasto lloron)/.test(
    txt
  );
  if (esPerenne) return 'perenne';
  return 'verdeo';
}

// Normaliza insumos_json / receta_json a la nueva estructura de Receta Agronómica por ha
function normalizarRecetaInsumos(siembra, haOverride = null) {
  const ha = Number(haOverride ?? siembra?.ha_sembradas ?? siembra?.hectareas ?? 0) || 0;
  const rawInsumos = Array.isArray(siembra?.insumos_json) ? siembra.insumos_json : [];
  const rawReceta = Array.isArray(siembra?.receta_json) ? siembra.receta_json : [];
  const source = rawInsumos.length > 0 ? rawInsumos : rawReceta;

  return source
    .filter((it) => it && (it.producto || it.nombre))
    .map((it, idx) => {
      const producto = String(it.producto || it.nombre || '').trim();
      const tipo = normalizarTipoInsumo(it.tipo, producto);
      const unidad = normalizarUnidadDosis(it.unidad || it.envase || 'kg/ha');

      let dosisHa = 0;
      if (it.dosis_ha != null && it.dosis_ha !== '') {
        dosisHa = Number(it.dosis_ha) || 0;
      } else {
        // Compatibilidad con registros anteriores que guardaban cantidad total o dosis
        const cant = Number(it.cantidad ?? it.envases ?? it.total_lote ?? 0) || 0;
        dosisHa = ha > 0 && it.total_lote != null ? Math.round((cant / ha) * 1000) / 1000 : cant;
      }

      const precioUnit = Number(it.precio_unitario ?? it.precio_unitario_usd ?? it.precio_usd ?? 0) || 0;

      return calcInsumoRow(
        {
          _key: it.id || `ins_${idx}_${Date.now()}`,
          producto,
          tipo,
          dosis_ha: dosisHa,
          unidad,
          precio_unitario: precioUnit,
        },
        ha
      );
    });
}

// Normaliza labores_json a la nueva estructura de Laboreos / Maquinaria por ha
function normalizarLaboreosLista(siembra, haOverride = null, fallbackFecha = '') {
  const ha = Number(haOverride ?? siembra?.ha_sembradas ?? siembra?.hectareas ?? 0) || 0;
  const rawLabores = Array.isArray(siembra?.labores_json) ? siembra.labores_json : [];

  return rawLabores
    .filter((lb) => lb && (lb.labor || lb.nombre || lb.tarea))
    .map((lb, idx) => {
      const labor = String(lb.labor || lb.nombre || lb.tarea || '').trim();
      const modalidad =
        String(lb.modalidad || '').toLowerCase().includes('contrat')
          ? 'Contratista'
          : 'Propio';
      const fecha = lb.fecha || siembra?.fecha || fallbackFecha || '';
      const costoHa = Number(lb.costo_ha ?? lb.precio_ha ?? lb.costo_unitario ?? 0) || 0;
      const subtotal = Math.round(costoHa * ha * 100) / 100;
      return {
        _key: lb.id || `lab_${idx}_${Date.now()}`,
        labor,
        modalidad,
        fecha,
        costo_ha: costoHa,
        subtotal,
      };
    });
}

function calcResumenEconomicoSiembra(siembra, haOverride = null) {
  const ha = Number(haOverride ?? siembra?.ha_sembradas ?? siembra?.hectareas ?? 0) || 0;
  const insumos = normalizarRecetaInsumos(siembra, ha);
  const laboreos = normalizarLaboreosLista(siembra, ha);

  const subtotalInsumos = Math.round(
    insumos.reduce((acc, i) => acc + (Number(i.subtotal) || 0), 0) * 100
  ) / 100;
  const subtotalLaboreos = Math.round(
    laboreos.reduce((acc, l) => acc + (Number(l.subtotal) || 0), 0) * 100
  ) / 100;

  const totalInsumos =
    subtotalInsumos > 0 ? subtotalInsumos : Number(siembra?.costo_insumos_usd || 0);
  const totalLaboreos =
    subtotalLaboreos > 0 ? subtotalLaboreos : Number(siembra?.costo_labores_usd || 0);
  const totalInvertido = Math.round((totalInsumos + totalLaboreos) * 100) / 100;

  const insumosHa = ha > 0 ? Math.round((totalInsumos / ha) * 100) / 100 : 0;
  const laboreosHa = ha > 0 ? Math.round((totalLaboreos / ha) * 100) / 100 : 0;
  const totalHa = ha > 0 ? Math.round((totalInvertido / ha) * 100) / 100 : 0;

  return {
    ha,
    insumos,
    laboreos,
    totalInsumos,
    totalLaboreos,
    totalInvertido,
    insumosHa,
    laboreosHa,
    totalHa,
  };
}

export default function SiembrasView({
  siembras = [],
  potreros = [],
  fechaOperacion = '',
  dolarRef = 1600,
  campanaGlobal = 'TODAS',
  onNavigate,
  navContext = null,
  onClearNavContext,
  onRefresh,
  notify,
  appMode = 'admin',
  isAdmin = true,
}) {
  const todayIso = fechaOperacion || new Date().toISOString().slice(0, 10);
  const showMoney = isAdmin && appMode !== 'produccion';

  // Filtros de la vista principal (sincronizado con Selector Global de Campaña)
  const tcDolar = resolveDolarVenta(dolarRef);

  const [campanaFilter, setCampanaFilter] = useState(campanaGlobal || 'TODAS');
  useEffect(() => {
    if (campanaGlobal) setCampanaFilter(campanaGlobal);
  }, [campanaGlobal]);
  const [estadoFilter, setEstadoFilter] = useState('TODOS');
  const [subVistaSiembras, setSubVistaSiembras] = useState('activas'); // 'activas' | 'planificacion'
  const [planFilterTipo, setPlanFilterTipo] = useState('TODAS');
  const [planCollapsedMonths, setPlanCollapsedMonths] = useState({});
  const [superficieTrabajableHa, setSuperficieTrabajableHa] = useState(() => {
    try {
      const saved = Number(localStorage.getItem('sanjose_superficie_trabajable_ha'));
      return saved > 0 ? saved : 450;
    } catch {
      return 450;
    }
  });
  const [editingMetaHa, setEditingMetaHa] = useState(false);
  const [metaHaDraft, setMetaHaDraft] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [mostrarHistoricas, setMostrarHistoricas] = useState(false);
  const [menuAccionesOpen, setMenuAccionesOpen] = useState(false);

  // Estado de la Ficha de Siembra (Visualización en 2 pestañas + Imprimir)
  const [fichaSiembraId, setFichaSiembraId] = useState(null);
  const [fichaTab, setFichaTab] = useState('tecnica'); // 'tecnica' | 'presupuesto'

  // Selección múltiple y Panel de "Impacto en Hacienda y Terreno"
  const [selectedSiembraIds, setSelectedSiembraIds] = useState([]);
  const [showImpactoModal, setShowImpactoModal] = useState(false);
  const [impactoCatCarne, setImpactoCatCarne] = useState('ternero'); // 'ternero' | 'vaca' | 'vaquillona'
  const [impactoTipoFiltro, setImpactoTipoFiltro] = useState('TODOS');
  const [impactoModo, setImpactoModo] = useState('total'); // 'total' | 'cultivo' | 'lote'
  const [impactoParams, setImpactoParams] = useState({
    rindeKgHa: 4500,
    pctAprovechamiento: 70,
    consumoKgDia: 12,
    cargaEvHa: 2.2,
    diasUso: 90,
    anosAmortizacion: 4,
  });

  const toggleSelectSiembra = (id) => {
    const sid = String(id);
    setSelectedSiembraIds((prev) =>
      prev.includes(sid) ? prev.filter((x) => x !== sid) : [...prev, sid]
    );
  };

  const impactoConsolidado = useMemo(() => {
    const allList = (siembras || []).filter((s) => {
      if (impactoTipoFiltro === 'TODOS') return true;
      const meta = parseMultiPotreroMeta(s, potreros);
      const txt = `${meta.tipo_recurso || ''} ${meta.modalidad_agronomica || ''}`.toLowerCase();
      if (impactoTipoFiltro === 'Promoción') return txt.includes('promoci');
      return txt.includes(impactoTipoFiltro.toLowerCase());
    });
    const selList =
      selectedSiembraIds.length > 0
        ? allList.filter((s) => selectedSiembraIds.includes(String(s.id)))
        : allList.filter((s) => {
            const est = normalizarEstadoSiembra(s.estado);
            return est !== 'Finalizada / Histórica';
          });
    let totalHa = 0;
    let haValorizadas = 0;
    let totalUsd = 0;
    let gastoCampanaUsd = 0;
    let inversionPlurianualUsd = 0;
    const potMap = new Map();
    const cultivoMap = new Map();

    selList.forEach((s) => {
      const multiMeta = parseMultiPotreroMeta(s, potreros);
      const potObj = potreros.find((p) => Number(p.numero) === Number(s.potrero_numero));
      const ha =
        multiMeta.superficie_total_ha ||
        Number(s.ha_sembradas || s.hectareas || potObj?.hectareas || 0);
      const res = calcResumenEconomicoSiembra(s, ha);
      totalHa += ha;
      totalUsd += res.totalInvertido;
      if (res.totalInvertido > 0) haValorizadas += ha;

      const cKey = s.cultivo_variedad || 'Sin cultivo';
      const cPrev = cultivoMap.get(cKey) || { cultivo: cKey, ha: 0, usd: 0, lotes: 0 };
      cPrev.ha += ha;
      cPrev.usd += res.totalInvertido;
      cPrev.lotes += 1;
      cultivoMap.set(cKey, cPrev);

      const tipoTxt = `${multiMeta.tipo_recurso || ''} ${multiMeta.modalidad_agronomica || ''} ${s.cultivo_variedad || ''}`.toLowerCase();
      const esPlurianual = tipoTxt.includes('perenne') || tipoTxt.includes('pastura') || tipoTxt.includes('promoci');
      if (esPlurianual) inversionPlurianualUsd += res.totalInvertido;
      else gastoCampanaUsd += res.totalInvertido;

      const lotes = multiMeta.lotes_asignados.length > 0
        ? multiMeta.lotes_asignados
        : s.potrero_numero != null
          ? [{ potrero_numero: s.potrero_numero, potrero_nombre: potObj?.nombre || `Potrero ${s.potrero_numero}`, hectareas_sembradas: ha }]
          : [];
      lotes.forEach((l) => {
        const key = String(l.potrero_numero);
        const prev = potMap.get(key) || { numero: l.potrero_numero, nombre: l.potrero_nombre || `Potrero ${l.potrero_numero}`, ha: 0, usd: 0 };
        const lHa = Number(l.hectareas_sembradas || 0);
        prev.ha += lHa;
        prev.usd += ha > 0 ? res.totalInvertido * (lHa / ha) : 0;
        potMap.set(key, prev);
      });
    });

    const totalArs = Math.round(totalUsd * tcDolar);
    // Corrección métrica: USD/ha ponderado solo sobre hectáreas valorizadas para no diluir con lotes sin costos
    const usdHa = haValorizadas > 0 ? totalUsd / haValorizadas : 0;

    // Equivalente en carne (referencia MAG vigente)
    const MAG_REF = {
      ternero: { label: 'Ternero', precioKg: 3400, pesoCab: 200 },
      vaca: { label: 'Vaca', precioKg: 2350, pesoCab: 420 },
      vaquillona: { label: 'Vaquillona', precioKg: 3100, pesoCab: 300 },
    };
    const catRef = MAG_REF[impactoCatCarne] || MAG_REF.ternero;
    const kgCarneEquiv = catRef.precioKg > 0 ? Math.round(totalArs / catRef.precioKg) : 0;
    const cabEquiv = catRef.pesoCab > 0 ? Math.round((kgCarneEquiv / catRef.pesoCab) * 10) / 10 : 0;

    // Proyecciones ("¿Qué pasa si...?") con % de aprovechamiento real
    const rinde = Math.max(0, Number(impactoParams.rindeKgHa) || 0);
    const pctAprov = Math.min(100, Math.max(10, Number(impactoParams.pctAprovechamiento) || 70));
    const consumo = Math.max(0.1, Number(impactoParams.consumoKgDia) || 12);
    const cargaEv = Math.max(0, Number(impactoParams.cargaEvHa) || 0);
    const produccionTotalKg = Math.round(totalHa * rinde * (pctAprov / 100));
    const costoPorKgMsUsd = produccionTotalKg > 0 ? totalUsd / produccionTotalKg : 0;
    const animalesSostenidos = Math.round(totalHa * cargaEv);
    const diasComidaEst = animalesSostenidos > 0 ? Math.round(produccionTotalKg / (animalesSostenidos * consumo)) : 0;

    // Impacto en Terreno
    const metaHa = Math.max(1, Number(superficieTrabajableHa) || 450);
    const supCampoTotal = (potreros || []).reduce((acc, p) => acc + (Number(p.hectareas) || 0), 0) || 2068.1;
    const pctMeta = Math.round((totalHa / metaHa) * 1000) / 10;
    const pctCampo = Math.round((totalHa / supCampoTotal) * 1000) / 10;

    return {
      count: selList.length,
      items: selList,
      totalHa,
      haValorizadas,
      totalUsd,
      totalArs,
      usdHa,
      gastoCampanaUsd,
      inversionPlurianualUsd,
      cuotaAnualPlurianualUsd: inversionPlurianualUsd / Math.max(1, Number(impactoParams.anosAmortizacion) || 4),
      catRef,
      kgCarneEquiv,
      cabEquiv,
      produccionTotalKg,
      costoPorKgMsUsd,
      animalesSostenidos,
      diasComidaEst,
      potrerosInvolucrados: Array.from(potMap.values()),
      porCultivo: Array.from(cultivoMap.values()),
      metaHa,
      supCampoTotal,
      pctMeta,
      pctCampo,
    };
  }, [siembras, selectedSiembraIds, impactoTipoFiltro, potreros, tcDolar, impactoCatCarne, impactoParams, superficieTrabajableHa]);

  // Si se cambia a Modo Producción mientras está abierta la pestaña Presupuesto, volver a Ficha Técnica
  useEffect(() => {
    if (!showMoney && fichaTab === 'presupuesto') {
      setFichaTab('tecnica');
    }
  }, [showMoney, fichaTab]);

  // Estado del Modal Centrado de Carga y Edición (4 Bloques Multi-Potrero) + Borrador y detección de cambios
  const DRAFT_STORAGE_KEY = 'draft_nueva_siembra';
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [initialFormSnapshot, setInitialFormSnapshot] = useState('');
  const [selectedPotreroToAdd, setSelectedPotreroToAdd] = useState('');
  const [showPasteGeminiModal, setShowPasteGeminiModal] = useState(false);
  const [form, setForm] = useState({
    id: null,
    potrero_numero: '',
    ha_sembradas: '',
    lotes_asignados: [],
    tipo_recurso: 'Verdeo Anual',
    cultivo_variedad: '',
    variedad_hibrido: '',
    fecha: todayIso,
    ventana_desde: '',
    ventana_hasta: '',
    contratista_equipo: '',
    estado: 'Planificada',
    campana: '2026/2027',
    vigencia: 'Activa',
    insumos: [],
    indicaciones_caldo: '',
    notas: '',
    laboreos: [],
  });

  // Autoguardado de borrador temporal en localStorage mientras se carga una Nueva Siembra
  useEffect(() => {
    if (!drawerOpen || form.id != null) return;
    try {
      localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(form));
    } catch {}
  }, [drawerOpen, form]);

  // Cierre rápido con tecla Escape (cierra primero el modal superior activo)
  useEffect(() => {
    if (!showPasteGeminiModal && !drawerOpen && fichaSiembraId == null) return;
    const onKeyDown = (e) => {
      if (e.key !== 'Escape') return;
      if (showPasteGeminiModal) {
        setShowPasteGeminiModal(false);
      } else if (drawerOpen) {
        handleRequestCloseModal();
      } else if (fichaSiembraId != null) {
        setFichaSiembraId(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showPasteGeminiModal, drawerOpen, fichaSiembraId, form, initialFormSnapshot, saving]);

  // Campañas disponibles dinámicas
  const campanasDisponibles = useMemo(() => {
    const set = new Set(['2026/2027']);
    (siembras || []).forEach((s) => {
      if (s.campana) set.add(s.campana);
    });
    return Array.from(set).sort().reverse();
  }, [siembras]);

  // Deep-linking desde Calendario u otros módulos
  useEffect(() => {
    if (!navContext) return;
    if (navContext.siembraId != null) {
      const target = (siembras || []).find((s) => String(s.id) === String(navContext.siembraId));
      if (target) {
        setFichaSiembraId(target.id);
        setFichaTab('tecnica');
      }
      onClearNavContext?.();
    } else if (navContext.action === 'nueva_siembra') {
      openNewDrawer();
      onClearNavContext?.();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [navContext, siembras]);

  // Objeto fresco de la siembra abierta en Ficha
  const fichaSiembra = useMemo(() => {
    if (fichaSiembraId == null) return null;
    return (siembras || []).find((s) => String(s.id) === String(fichaSiembraId)) || null;
  }, [siembras, fichaSiembraId]);

  const fichaData = useMemo(() => {
    if (!fichaSiembra) return null;
    const multiMeta = parseMultiPotreroMeta(fichaSiembra, potreros);
    const potObj = potreros.find((p) => Number(p.numero) === Number(fichaSiembra.potrero_numero));
    const ha =
      multiMeta.superficie_total_ha ||
      Number(fichaSiembra.ha_sembradas || fichaSiembra.hectareas || potObj?.hectareas || 0);
    const resumen = calcResumenEconomicoSiembra(fichaSiembra, ha);
    const { caldo, notas } = splitCaldoYNotas(fichaSiembra.observaciones || '');
    const vent = parseSiembraVentana(fichaSiembra);
    return {
      siembra: fichaSiembra,
      potObj,
      lotesAsignados: multiMeta.lotes_asignados,
      tipoRecurso: multiMeta.tipo_recurso,
      contratistaEquipo: vent.contratista_equipo || '',
      estadoNorm: normalizarEstadoSiembra(fichaSiembra.estado),
      caldo,
      notas,
      ...resumen,
    };
  }, [fichaSiembra, potreros]);

  // Listado filtrado
  const siembrasFiltradas = useMemo(() => {
    return (siembras || [])
      .filter((s) => {
        const isHist = s.vigencia === 'Histórica' || s.archivada === true || s.archivado === true;
        if (!mostrarHistoricas && isHist) return false;
        if (campanaFilter !== 'TODAS' && (s.campana || '2026/2027') !== campanaFilter) return false;
        const estNorm = normalizarEstadoSiembra(s.estado);
        if (estadoFilter !== 'TODOS' && estNorm !== estadoFilter) return false;

        const q = searchQuery.trim().toLowerCase();
        if (q) {
          const meta = parseMultiPotreroMeta(s, potreros);
          const lotesStr = meta.lotes_asignados
            .map((l) => `p${l.potrero_numero} ${l.potrero_nombre}`)
            .join(' ');
          const pot = potreros.find((p) => Number(p.numero) === Number(s.potrero_numero));
          const hay = `${s.potrero_numero || ''} ${pot?.nombre || ''} ${lotesStr} ${s.cultivo_variedad || ''} ${s.variedad_hibrido || ''} ${s.observaciones || ''}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => String(b.fecha || '').localeCompare(String(a.fecha || '')));
  }, [siembras, potreros, mostrarHistoricas, campanaFilter, estadoFilter, searchQuery]);

  // KPIs ganadero-agronómicos y económicos reales de la vista
  const kpis = useMemo(() => {
    let totalHa = 0;
    let haVerdeos = 0;
    let haPasturas = 0;
    let haEstivales = 0;
    let haInviernoPerennes = 0;
    let haSiembrasMod = 0;
    let haPromocionesMod = 0;
    let haEnPastoreo = 0;
    let haEnCrecimiento = 0;
    let haPlanificadas = 0;

    let totalInvertido = 0;
    let haValorizadas = 0;
    let lotesValorizados = 0;
    let lotesSinValorizar = 0;

    const porEstado = {
      Planificada: 0,
      Sembrada: 0,
      Emergida: 0,
      'En Pastoreo': 0,
      'Finalizada / Histórica': 0,
    };
    const enCrecimientoList = [];
    const planificadasList = [];

    const hoyDate = new Date(`${todayIso}T12:00:00`);

    siembrasFiltradas.forEach((s) => {
      const meta = parseMultiPotreroMeta(s, potreros);
      const potObj = potreros.find((p) => Number(p.numero) === Number(s.potrero_numero));
      const ha = meta.superficie_total_ha || Number(s.ha_sembradas || s.hectareas || potObj?.hectareas || 0);
      const resumen = calcResumenEconomicoSiembra(s, ha);
      const est = normalizarEstadoSiembra(s.estado);

      const esManejoRefert = meta.modalidad_agronomica === 'Manejo / Refertilización';
      const esFinalizada = est === 'Finalizada / Histórica';
      if (!esManejoRefert && !esFinalizada) {
        totalHa += ha;
        if (
          meta.tipo_recurso === 'Pastura Perenne' ||
          clasificarRecursoForrajero(s.cultivo_variedad, s.variedad_hibrido) === 'perenne'
        ) {
          haPasturas += ha;
        } else {
          haVerdeos += ha;
        }

        const esEstival =
          meta.tipo_recurso === 'Verdeo Estival' ||
          /sorgo|ma[ií]z|moha|soja|girasol/i.test(`${s.cultivo_variedad || ''} ${s.variedad_hibrido || ''}`);
        if (esEstival) haEstivales += ha;
        else haInviernoPerennes += ha;

        if (meta.modalidad_agronomica === 'Promoción') haPromocionesMod += ha;
        else haSiembrasMod += ha;
      }

      if (porEstado[est] !== undefined) porEstado[est] += 1;

      const labelLotes =
        meta.lotes_asignados.length > 1
          ? `${meta.lotes_asignados.length} potreros (${meta.lotes_asignados
              .map((l) => `P#${l.potrero_numero}`)
              .join(', ')})`
          : meta.lotes_asignados[0]?.potrero_nombre ||
            potObj?.nombre ||
            (s.potrero_numero ? `Potrero ${s.potrero_numero}` : 'Lote');

      if (est === 'En Pastoreo') {
        haEnPastoreo += ha;
      } else if (est === 'Sembrada' || est === 'Emergida' || est === 'Aplicada / En Clausura') {
        haEnCrecimiento += ha;
        let dias = null;
        if (s.fecha) {
          const fDate = new Date(`${String(s.fecha).slice(0, 10)}T12:00:00`);
          if (!Number.isNaN(fDate.getTime())) {
            dias = Math.max(0, Math.round((hoyDate.getTime() - fDate.getTime()) / 86400000));
          }
        }
        enCrecimientoList.push({
          id: s.id,
          potreroNumero: meta.lotes_asignados[0]?.potrero_numero ?? s.potrero_numero,
          cultivo: s.cultivo_variedad || 'Cultivo',
          fecha: s.fecha || '',
          dias,
          estado: est,
        });
      } else if (est === 'Planificada') {
        haPlanificadas += ha;
        planificadasList.push({
          id: s.id,
          potreroNumero: meta.lotes_asignados[0]?.potrero_numero ?? s.potrero_numero,
          potreroNombre: labelLotes,
          cultivo: s.cultivo_variedad || 'Cultivo pendiente',
          fecha: s.fecha || '',
          ha,
        });
      }

      if (resumen.totalInvertido > 0) {
        if (est !== 'Planificada') {
          totalInvertido += resumen.totalInvertido;
          haValorizadas += ha;
          lotesValorizados += 1;
        }
      } else if (est !== 'Planificada') {
        lotesSinValorizar += 1;
      }
    });

    const superficieGisTotal =
      (potreros || []).reduce((acc, p) => acc + (Number(p.hectareas) || 0), 0) || 2068.1;
    const pctGis = superficieGisTotal > 0 ? (totalHa / superficieGisTotal) * 100 : 0;

    // Lote en crecimiento más próximo a entrar en pastoreo (mayor cantidad de días desde siembra / Emergida primero)
    enCrecimientoList.sort((a, b) => {
      if (a.estado === 'Emergida' && b.estado !== 'Emergida') return -1;
      if (b.estado === 'Emergida' && a.estado !== 'Emergida') return 1;
      return (b.dias ?? -1) - (a.dias ?? -1);
    });
    const loteMasProximoPastoreo = enCrecimientoList[0] || null;

    // Próxima siembra planificada (fecha más cercana)
    planificadasList.sort((a, b) =>
      String(a.fecha || '9999-12-31').localeCompare(String(b.fecha || '9999-12-31'))
    );
    const proximaPendiente = planificadasList[0] || null;
    let diasHastaProxima = null;
    if (proximaPendiente?.fecha) {
      const tMs = Date.parse(`${String(proximaPendiente.fecha).slice(0, 10)}T00:00:00Z`);
      const bMs = Date.parse(`${todayIso}T00:00:00Z`);
      if (!Number.isNaN(tMs) && !Number.isNaN(bMs)) {
        diasHastaProxima = Math.round((tMs - bMs) / 86400000);
      }
    }

    const costoHaReal = haValorizadas > 0 ? totalInvertido / haValorizadas : 0;

    return {
      lotes: siembrasFiltradas.length,
      totalHa,
      superficieGisTotal,
      pctGis,
      haVerdeos,
      haPasturas,
      haEstivales,
      haInviernoPerennes,
      haSiembrasMod,
      haPromocionesMod,
      haEnPastoreo,
      haEnCrecimiento,
      loteMasProximoPastoreo,
      totalInvertido,
      haValorizadas,
      lotesValorizados,
      lotesSinValorizar,
      costoHaReal,
      haPlanificadas,
      planificadasCount: planificadasList.length,
      proximaPendiente,
      diasHastaProxima,
      porEstado,
    };
  }, [siembrasFiltradas, potreros, todayIso]);

  // =========================================================================
  // APERTURA Y CIERRE PROTEGIDO DEL MODAL DE CARGA / EDICIÓN
  // =========================================================================
  function clearNuevaSiembraDraft() {
    try {
      localStorage.removeItem(DRAFT_STORAGE_KEY);
    } catch {}
  }

  function recalcFormForLotes(prevForm, nextLotes) {
    const totalHa =
      Math.round(
        (nextLotes || []).reduce((acc, l) => acc + (Number(l.hectareas_sembradas) || 0), 0) * 10
      ) / 10;
    const firstPotNum = nextLotes?.[0]?.potrero_numero != null ? String(nextLotes[0].potrero_numero) : '';
    return {
      ...prevForm,
      lotes_asignados: nextLotes,
      potrero_numero: firstPotNum,
      ha_sembradas: totalHa,
      insumos: (prevForm.insumos || []).map((row) => calcInsumoRow(row, totalHa)),
      laboreos: (prevForm.laboreos || []).map((row) => ({
        ...row,
        subtotal: Math.round((Number(row.costo_ha) || 0) * totalHa * 100) / 100,
      })),
    };
  }

  function handleAddPotreroToOrder(potNumStr) {
    if (!potNumStr) return;
    const potObj = potreros.find((p) => String(p.numero) === String(potNumStr));
    if (!potObj) return;
    setForm((prev) => {
      const existing = Array.isArray(prev.lotes_asignados) ? prev.lotes_asignados : [];
      if (existing.some((l) => Number(l.potrero_numero) === Number(potObj.numero))) {
        return prev;
      }
      const haTot = Number(potObj.hectareas || 0);
      const nextLotes = [
        ...existing,
        {
          potrero_id: potObj.id ?? null,
          potrero_numero: Number(potObj.numero),
          potrero_nombre: potObj.nombre || `Potrero ${potObj.numero}`,
          hectareas_sembradas: haTot,
          hectareas_totales_potrero: haTot,
        },
      ];
      return recalcFormForLotes(prev, nextLotes);
    });
    setSelectedPotreroToAdd('');
  }

  function handleUpdateLoteHa(potreroNum, newHaRaw) {
    setForm((prev) => {
      const nextLotes = (prev.lotes_asignados || []).map((l) => {
        if (Number(l.potrero_numero) !== Number(potreroNum)) return l;
        const maxHa = Number(l.hectareas_totales_potrero) || 9999;
        const parsed = Math.max(0, Math.min(maxHa, Number(newHaRaw) || 0));
        return { ...l, hectareas_sembradas: parsed };
      });
      return recalcFormForLotes(prev, nextLotes);
    });
  }

  function handleSetLoteFullHa(potreroNum) {
    setForm((prev) => {
      const nextLotes = (prev.lotes_asignados || []).map((l) =>
        Number(l.potrero_numero) === Number(potreroNum)
          ? { ...l, hectareas_sembradas: Number(l.hectareas_totales_potrero) || 0 }
          : l
      );
      return recalcFormForLotes(prev, nextLotes);
    });
  }

  function handleRemoveLoteFromOrder(potreroNum) {
    setForm((prev) => {
      const nextLotes = (prev.lotes_asignados || []).filter(
        (l) => Number(l.potrero_numero) !== Number(potreroNum)
      );
      return recalcFormForLotes(prev, nextLotes);
    });
  }

  function resetFormNuevaSiembra(modalidad = 'Siembra') {
    clearNuevaSiembraDraft();
    const esProm = modalidad === 'Promoción';
    const emptyForm = {
      id: null,
      potrero_numero: '',
      ha_sembradas: 0,
      lotes_asignados: [],
      tipo_recurso: esProm ? 'Pastura Perenne' : 'Verdeo Anual',
      modalidad_agronomica: esProm ? 'Promoción' : 'Siembra',
      dias_clausura: esProm ? 45 : '',
      cultivo_variedad: esProm ? 'Promoción Raigrás Naturalizado' : '',
      variedad_hibrido: '',
      fecha: todayIso,
      ventana_desde: '',
      ventana_hasta: '',
      contratista_equipo: '',
      estado: 'Planificada',
      campana: campanaFilter !== 'TODAS' ? campanaFilter : '2026/2027',
      vigencia: 'Activa',
      insumos: [],
      indicaciones_caldo: '',
      notas: '',
      laboreos: [],
    };
    setSelectedPotreroToAdd('');
    setForm(emptyForm);
    setInitialFormSnapshot(JSON.stringify(emptyForm));
    return emptyForm;
  }

  function openNewDrawer() {
    resetFormNuevaSiembra('Siembra');
    setDrawerOpen(true);
  }

  function openNewPromocionDrawer() {
    resetFormNuevaSiembra('Promoción');
    setDrawerOpen(true);
  }

  function openEditDrawer(siembra) {
    const multiMeta = parseMultiPotreroMeta(siembra, potreros);
    const potObj = potreros.find((p) => Number(p.numero) === Number(siembra.potrero_numero));
    const ha =
      multiMeta.superficie_total_ha ||
      Number(siembra.ha_sembradas || siembra.hectareas || potObj?.hectareas || 0);
    const vent = parseSiembraVentana(siembra);
    const { caldo, notas } = splitCaldoYNotas(vent.observacionesLimpias || '');
    const editForm = {
      id: siembra.id,
      potrero_numero:
        multiMeta.lotes_asignados[0]?.potrero_numero != null
          ? String(multiMeta.lotes_asignados[0].potrero_numero)
          : siembra.potrero_numero != null
          ? String(siembra.potrero_numero)
          : '',
      ha_sembradas: ha,
      lotes_asignados: multiMeta.lotes_asignados,
      tipo_recurso: multiMeta.tipo_recurso,
      cultivo_variedad: siembra.cultivo_variedad || '',
      variedad_hibrido: siembra.variedad_hibrido || '',
      fecha: siembra.fecha || todayIso,
      ventana_desde: vent.ventana_desde || '',
      ventana_hasta: vent.ventana_hasta || '',
      contratista_equipo: vent.contratista_equipo || '',
      estado: normalizarEstadoSiembra(siembra.estado),
      campana: siembra.campana || '2026/2027',
      vigencia: siembra.vigencia || (siembra.archivada ? 'Histórica' : 'Activa'),
      insumos: normalizarRecetaInsumos(siembra, ha),
      indicaciones_caldo: caldo,
      notas,
      laboreos: normalizarLaboreosLista(siembra, ha, siembra.fecha || todayIso),
    };
    setSelectedPotreroToAdd('');
    setForm(editForm);
    setInitialFormSnapshot(JSON.stringify(editForm));
    setDrawerOpen(true);
  }

  function handleRequestCloseModal() {
    if (saving) return;
    const isDirty = initialFormSnapshot !== '' && JSON.stringify(form) !== initialFormSnapshot;
    if (isDirty) {
      const ok = window.confirm('Tenés cambios sin guardar. ¿Querés salir y descartarlos?');
      if (!ok) return;
    }
    resetFormNuevaSiembra();
    setDrawerOpen(false);
  }

  // Recalcular filas cuando cambian las hectáreas sembradas
  function handleHaChange(newHa) {
    const haNum = Number(newHa) || 0;
    setForm((prev) => ({
      ...prev,
      ha_sembradas: newHa,
      insumos: prev.insumos.map((row) => calcInsumoRow(row, haNum)),
      laboreos: prev.laboreos.map((row) => ({
        ...row,
        subtotal: Math.round((Number(row.costo_ha) || 0) * haNum * 100) / 100,
      })),
    }));
  }

  // =========================================================================
  // SECCIÓN 2: RECETA AGRONÓMICA (INSUMOS / HA)
  // =========================================================================
  function handleAddInsumoRow() {
    setForm((prev) => ({
      ...prev,
      insumos: [
        ...prev.insumos,
        calcInsumoRow(
          {
            _key: `ins_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            producto: '',
            tipo: 'Semilla',
            dosis_ha: 0,
            unidad: 'kg/ha',
            precio_unitario: 0,
          },
          prev.ha_sembradas
        ),
      ],
    }));
  }

  function handleUpdateInsumoRow(idx, field, val) {
    setForm((prev) => {
      const next = [...prev.insumos];
      const updated = calcInsumoRow({ ...next[idx], [field]: val }, prev.ha_sembradas);
      next[idx] = updated;
      return { ...prev, insumos: next };
    });
  }

  function handleRemoveInsumoRow(idx) {
    setForm((prev) => ({
      ...prev,
      insumos: prev.insumos.filter((_, i) => i !== idx),
    }));
  }

  // =========================================================================
  // SECCIÓN 3: LABOREOS / MAQUINARIA (TRABAJOS / HA)
  // =========================================================================
  function handleAddLaborRow() {
    setForm((prev) => ({
      ...prev,
      laboreos: [
        ...prev.laboreos,
        {
          _key: `lab_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          labor: 'Siembra',
          modalidad: 'Propio',
          fecha: prev.fecha || todayIso,
          costo_ha: 0,
          subtotal: 0,
        },
      ],
    }));
  }

  function handleUpdateLaborRow(idx, field, val) {
    setForm((prev) => {
      const ha = Number(prev.ha_sembradas) || 0;
      const next = [...prev.laboreos];
      const row = { ...next[idx], [field]: val };
      row.subtotal = Math.round((Number(row.costo_ha) || 0) * ha * 100) / 100;
      next[idx] = row;
      return { ...prev, laboreos: next };
    });
  }

  function handleRemoveLaborRow(idx) {
    setForm((prev) => ({
      ...prev,
      laboreos: prev.laboreos.filter((_, i) => i !== idx),
    }));
  }

  // Totales en vivo del Drawer
  const drawerTotals = useMemo(() => {
    const ha = Number(form.ha_sembradas) || 0;
    const subtotalInsumos = Math.round(
      form.insumos.reduce((sum, it) => sum + (Number(it.subtotal) || 0), 0) * 100
    ) / 100;
    const subtotalLaboreos = Math.round(
      form.laboreos.reduce((sum, lb) => sum + (Number(lb.subtotal) || 0), 0) * 100
    ) / 100;
    const totalLote = Math.round((subtotalInsumos + subtotalLaboreos) * 100) / 100;
    return {
      ha,
      subtotalInsumos,
      insumosHa: ha > 0 ? Math.round((subtotalInsumos / ha) * 100) / 100 : 0,
      subtotalLaboreos,
      laboreosHa: ha > 0 ? Math.round((subtotalLaboreos / ha) * 100) / 100 : 0,
      totalLote,
      totalHa: ha > 0 ? Math.round((totalLote / ha) * 100) / 100 : 0,
    };
  }, [form.ha_sembradas, form.insumos, form.laboreos]);

  // =========================================================================
  // GUARDAR SIEMBRA MULTI-POTRERO (UPDATE ESTRICTO POR ID / INSERT + SYNC POTREROS)
  // =========================================================================
  async function handleSaveSiembra(e) {
    e.preventDefault();
    const lotesValidados = (form.lotes_asignados || []).filter(
      (l) => l && l.potrero_numero != null && Number(l.hectareas_sembradas) > 0
    );
    if (lotesValidados.length === 0) {
      notify?.('Agregá al menos un potrero con hectáreas > 0 a la Orden de Siembra.', 'error');
      return;
    }
    if (!confirmarEscrituraEjercicioCerrado(form.fecha)) return;
    if (!form.cultivo_variedad.trim()) {
      notify?.('Indicá el Cultivo o Recurso Forrajero.', 'error');
      return;
    }

    setSaving(true);
    try {
      const potNum = Number(lotesValidados[0].potrero_numero);
      const ha =
        Math.round(
          lotesValidados.reduce((acc, l) => acc + (Number(l.hectareas_sembradas) || 0), 0) * 10
        ) / 10;
      const isActiva = form.vigencia !== 'Histórica';

      const insumosLimpios = (form.insumos || [])
        .filter((it) => String(it.producto || '').trim() !== '')
        .map((it) => {
          const calc = calcInsumoRow(it, ha);
          return {
            producto: String(it.producto).trim(),
            tipo: it.tipo || 'Semilla',
            dosis_ha: Number(it.dosis_ha) || 0,
            unidad: it.unidad || 'kg/ha',
            total_lote: calc.total_lote,
            cantidad: calc.total_lote,
            precio_unitario: Number(it.precio_unitario) || 0,
            precio_unitario_usd: Number(it.precio_unitario) || 0,
            costo_ha: calc.costo_ha,
            subtotal: calc.subtotal,
            costo_usd: calc.subtotal,
          };
        });

      const laboreosLimpios = (form.laboreos || [])
        .filter((lb) => String(lb.labor || '').trim() !== '')
        .map((lb) => {
          const costoHa = Number(lb.costo_ha) || 0;
          const sub = Math.round(costoHa * ha * 100) / 100;
          return {
            labor: String(lb.labor).trim(),
            modalidad: lb.modalidad === 'Contratista' ? 'Contratista' : 'Propio',
            fecha: lb.fecha || form.fecha || todayIso,
            costo_ha: costoHa,
            subtotal: sub,
          };
        });

      const costoInsumosTotal = Math.round(
        insumosLimpios.reduce((acc, it) => acc + (Number(it.subtotal) || 0), 0) * 100
      ) / 100;
      const costoLaboresTotal = Math.round(
        laboreosLimpios.reduce((acc, lb) => acc + (Number(lb.subtotal) || 0), 0) * 100
      ) / 100;
      const costoTotalLote = Math.round((costoInsumosTotal + costoLaboresTotal) * 100) / 100;

      const obsBase = joinCaldoYNotas(form.indicaciones_caldo, form.notas);
      const obsConMulti = encodeMultiPotreroObs(obsBase, {
        tipo_recurso: form.tipo_recurso || 'Verdeo Anual',
        lotes_asignados: lotesValidados,
      });
      const obsFinal = encodeSiembraVentanaObs(obsConMulti, {
        ventana_desde: form.ventana_desde || '',
        ventana_hasta: form.ventana_hasta || '',
        contratista_equipo: form.contratista_equipo || '',
      });

      const payload = {
        potrero_numero: potNum,
        hectareas: ha,
        ha_sembradas: ha,
        vigencia: isActiva ? 'Activa' : 'Histórica',
        archivado: !isActiva,
        archivada: !isActiva,
        activa_en_mapa: isActiva,
        cultivo_variedad: form.cultivo_variedad.trim(),
        variedad_hibrido: form.variedad_hibrido.trim() || '',
        campana: form.campana || '2026/2027',
        estado: form.estado || 'Planificada',
        fecha: form.fecha || todayIso,
        tarea: 'Siembra',
        insumos_detalle: insumosLimpios
          .map((i) => `${i.producto} (${i.dosis_ha} ${i.unidad})`)
          .join(', '),
        receta_json: insumosLimpios,
        insumos_json: insumosLimpios,
        labores_json: laboreosLimpios,
        costo_insumos_usd: costoInsumosTotal,
        costo_labores_usd: costoLaboresTotal,
        costo_total_usd: costoTotalLote,
        costo_semilla: 0,
        costo_fertilizante: 0,
        costo_fumigacion: 0,
        costo_mano_obra: 0,
        moneda: 'USD',
        tipo_cambio: resolveDolarVenta(dolarRef),
        observaciones: obsFinal,
      };

      const resumenPots = lotesValidados.map((l) => `P#${l.potrero_numero}`).join(', ');
      if (form.id != null) {
        // UPDATE estricto por ID único: sincroniza con Calendario/Agenda sin duplicar
        const { error } = await supabase
          .from('labores_siembras')
          .update(payload)
          .eq('id', form.id);
        if (error) throw error;
        notify?.(
          `Orden de Siembra (${resumenPots} · ${payload.cultivo_variedad}) actualizada y sincronizada en Agenda.`,
          'success'
        );
      } else {
        const { error } = await supabase.from('labores_siembras').insert(payload);
        if (error) throw error;
        notify?.(
          `Orden de Siembra (${resumenPots} · ${payload.cultivo_variedad}) creada y agendada en Calendario.`,
          'success'
        );
      }

      if (isActiva) {
        for (const lote of lotesValidados) {
          await supabase
            .from('potreros')
            .update({
              cultivo_actual: payload.cultivo_variedad,
              recurso_forrajero: payload.cultivo_variedad,
              ha_sembradas: Number(lote.hectareas_sembradas) || ha,
              fecha_siembra: payload.fecha,
            })
            .eq('numero', Number(lote.potrero_numero));
        }
      }

      clearNuevaSiembraDraft();
      setDrawerOpen(false);
      await onRefresh?.({ silent: true });
    } catch (err) {
      console.error('Error guardando siembra:', err);
      notify?.(`Error al guardar siembra: ${err.message}`, 'error');
    } finally {
      setSaving(false);
    }
  }

  // Cambio rápido de estado (UPDATE por ID)
  async function handleQuickEstado(siembra, nuevoEstado) {
    try {
      const { error } = await supabase
        .from('labores_siembras')
        .update({ estado: nuevoEstado })
        .eq('id', siembra.id);
      if (error) throw error;
      notify?.(`P#${siembra.potrero_numero} actualizado a "${nuevoEstado}".`, 'success');
      await onRefresh?.({ silent: true });
    } catch (err) {
      notify?.(`Error cambiando estado: ${err.message}`, 'error');
    }
  }

  // Eliminar siembra por ID
  async function handleDeleteSiembra(siembra) {
    const ok = await confirmAction({
      title: `¿Eliminar siembra de Potrero #${siembra.potrero_numero}?`,
      description: `Se eliminará el registro de "${siembra.cultivo_variedad}" del ${formatFechaAR(siembra.fecha)}.`,
      confirmText: 'Sí, eliminar',
      variant: 'danger',
    });
    if (!ok) return;
    try {
      const { error } = await supabase
        .from('labores_siembras')
        .delete()
        .eq('id', siembra.id);
      if (error) throw error;
      if (String(fichaSiembraId) === String(siembra.id)) setFichaSiembraId(null);
      notify?.('Siembra eliminada correctamente.', 'success');
      await onRefresh?.({ silent: true });
    } catch (err) {
      notify?.(`Error al eliminar: ${err.message}`, 'error');
    }
  }

  const [showPresupuestoIaModal, setShowPresupuestoIaModal] = useState(false);
  const [presupuestoIaMode, setPresupuestoIaMode] = useState('completa');

  function openPresupuestoIa(mode = 'completa') {
    setPresupuestoIaMode(mode);
    setShowPresupuestoIaModal(true);
  }

  function handleApplyPresupuestoIa(parsed) {
    const tc = resolveDolarVenta(dolarRef);
    const monGlobal = String(parsed?.moneda_presupuesto || 'USD').toUpperCase();
    const toUsd = (val, mon) => {
      const n = Number(val) || 0;
      return String(mon || monGlobal).toUpperCase() === 'ARS' ? Math.round((n / tc) * 100) / 100 : n;
    };

    const matchedLotes = [];
    let matchedHa = Number(parsed?.hectareas) || Number(form.ha_sembradas) || 0;
    if (parsed?.potrero_detectado) {
      const nums = String(parsed.potrero_detectado).match(/\d+/g) || [];
      nums.forEach((nStr) => {
        const pObj = (potreros || []).find((p) => Number(p.numero) === Number(nStr));
        if (pObj && !matchedLotes.some((l) => l.potrero_numero === Number(pObj.numero))) {
          const haPot = Number(pObj.hectareas) || 0;
          const haUse =
            nums.length === 1 && Number(parsed?.hectareas) > 0
              ? Math.min(haPot || Number(parsed.hectareas), Number(parsed.hectareas))
              : haPot;
          matchedLotes.push({
            potrero_id: pObj.id ?? null,
            potrero_numero: Number(pObj.numero),
            potrero_nombre: pObj.nombre || `Potrero ${pObj.numero}`,
            hectareas_sembradas: haUse,
            hectareas_totales_potrero: haPot,
          });
        }
      });
      if (matchedLotes.length > 0) {
        matchedHa =
          Math.round(matchedLotes.reduce((acc, l) => acc + (Number(l.hectareas_sembradas) || 0), 0) * 10) / 10;
      }
    }

    const mappedInsumos = (Array.isArray(parsed?.insumos) ? parsed.insumos : []).map((it, idx) => {
      const dosis = Number(it.dosis_ha) || 0;
      const precioUsd = toUsd(it.precio_unitario, it.moneda);
      return calcInsumoRow(
        {
          _key: `ia_ins_${Date.now()}_${idx}`,
          producto: it.producto || '',
          tipo: TIPOS_INSUMO.includes(it.categoria) ? it.categoria : 'Agroquímico/Coadyuvante',
          dosis_ha: dosis,
          unidad: UNIDADES_DOSIS.includes(it.unidad) ? it.unidad : 'kg/ha',
          precio_unitario: precioUsd,
        },
        matchedHa
      );
    });

    const mappedLaboreos = (Array.isArray(parsed?.laboreos) ? parsed.laboreos : []).map((lb, idx) => {
      const costoHaUsd = toUsd(lb.costo_ha, lb.moneda);
      return {
        _key: `ia_lab_${Date.now()}_${idx}`,
        labor: lb.labor || 'Siembra',
        modalidad: parsed?.contratista ? 'Contratista' : 'Propio',
        fecha: todayIso,
        costo_ha: costoHaUsd,
        subtotal: Math.round(costoHaUsd * matchedHa * 100) / 100,
      };
    });

    const mode = presupuestoIaMode;
    setForm((prev) => {
      const nextLotes =
        (mode === 'completa' || mode === 'lote') && matchedLotes.length > 0
          ? matchedLotes
          : prev.lotes_asignados || [];
      const nextHa =
        nextLotes.length > 0
          ? Math.round(nextLotes.reduce((acc, l) => acc + (Number(l.hectareas_sembradas) || 0), 0) * 10) / 10
          : matchedHa || Number(prev.ha_sembradas) || 0;
      const cultivoNew =
        mode === 'completa' || mode === 'lote' ? parsed?.cultivo || prev.cultivo_variedad : prev.cultivo_variedad;
      const varNew =
        mode === 'completa' || mode === 'lote' ? parsed?.variedad || prev.variedad_hibrido : prev.variedad_hibrido;
      const autoTipo =
        clasificarRecursoForrajero(cultivoNew, varNew) === 'perenne' ? 'Pastura Perenne' : 'Verdeo Anual';
      const nextInsumos =
        mode === 'completa' || mode === 'insumos'
          ? mappedInsumos.length > 0
            ? mappedInsumos
            : prev.insumos
          : prev.insumos;
      const nextLaboreos =
        mode === 'completa' || mode === 'laboreos'
          ? mappedLaboreos.length > 0
            ? mappedLaboreos
            : prev.laboreos
          : prev.laboreos;

      return {
        ...prev,
        id: mode === 'completa' ? null : prev.id,
        lotes_asignados: nextLotes,
        potrero_numero:
          nextLotes[0]?.potrero_numero != null ? String(nextLotes[0].potrero_numero) : prev.potrero_numero,
        ha_sembradas: nextHa,
        cultivo_variedad: cultivoNew,
        variedad_hibrido: varNew,
        tipo_recurso: prev.tipo_recurso || autoTipo,
        contratista_equipo:
          mode === 'completa' || mode === 'lote' ? parsed?.contratista || prev.contratista_equipo : prev.contratista_equipo,
        campana: mode === 'completa' || mode === 'lote' ? parsed?.campana || prev.campana : prev.campana,
        estado: mode === 'completa' ? 'Planificada' : prev.estado,
        insumos: nextInsumos.map((r) => calcInsumoRow(r, nextHa)),
        indicaciones_caldo:
          mode === 'completa' || mode === 'insumos'
            ? parsed?.indicaciones_caldo || prev.indicaciones_caldo
            : prev.indicaciones_caldo,
        laboreos: nextLaboreos.map((lb) => ({
          ...lb,
          subtotal: Math.round((Number(lb.costo_ha) || 0) * nextHa * 100) / 100,
        })),
        notas: mode === 'completa' || mode === 'lote' ? parsed?.notas_campo || prev.notas : prev.notas,
      };
    });
    setDrawerOpen(true);
  }

  function handleApplyPasteGemini(parsed) {
    if (!parsed) return;
    const lotes = Array.isArray(parsed.lotes_asignados) ? parsed.lotes_asignados : [];
    const totalHa =
      lotes.length > 0
        ? Math.round(lotes.reduce((acc, l) => acc + (Number(l.hectareas_sembradas) || 0), 0) * 10) / 10
        : Number(parsed.superficie_total_ha) || 0;

    const mappedInsumos = (parsed.insumos || []).map((it, idx) =>
      calcInsumoRow(
        {
          _key: `paste_ins_${Date.now()}_${idx}`,
          producto: it.producto || '',
          tipo: TIPOS_INSUMO.includes(it.tipo) ? it.tipo : 'Semilla',
          dosis_ha: Number(it.dosis_ha) || 0,
          unidad: UNIDADES_DOSIS.includes(it.unidad) ? it.unidad : 'kg/ha',
          precio_unitario: Number(it.precio_unitario) || 0,
        },
        totalHa
      )
    );

    const mappedLaboreos = (parsed.laboreos || []).map((lb, idx) => ({
      _key: `paste_lab_${Date.now()}_${idx}`,
      labor: lb.labor || 'Siembra',
      modalidad: lb.modalidad === 'Contratista' ? 'Contratista' : 'Propio',
      fecha: parsed.fecha || todayIso,
      costo_ha: Number(lb.costo_ha) || 0,
      subtotal: Math.round((Number(lb.costo_ha) || 0) * totalHa * 100) / 100,
    }));

    setForm((prev) => ({
      ...prev,
      lotes_asignados: lotes.length > 0 ? lotes : prev.lotes_asignados,
      potrero_numero: lotes[0]?.potrero_numero != null ? String(lotes[0].potrero_numero) : prev.potrero_numero,
      ha_sembradas: totalHa > 0 ? totalHa : prev.ha_sembradas,
      cultivo_variedad: parsed.cultivo || prev.cultivo_variedad,
      variedad_hibrido: parsed.variedad || prev.variedad_hibrido,
      tipo_recurso: TIPOS_RECURSO.includes(parsed.tipo_recurso) ? parsed.tipo_recurso : prev.tipo_recurso,
      campana: parsed.campana || prev.campana,
      fecha: parsed.fecha || prev.fecha || todayIso,
      estado: ESTADOS_CICLO.includes(parsed.estado) ? parsed.estado : prev.estado,
      contratista_equipo: parsed.contratista || prev.contratista_equipo,
      insumos: mappedInsumos.length > 0 ? mappedInsumos : prev.insumos,
      indicaciones_caldo: parsed.indicaciones_caldo || prev.indicaciones_caldo,
      laboreos: mappedLaboreos.length > 0 ? mappedLaboreos : prev.laboreos,
      notas: parsed.notas_campo || prev.notas,
    }));
    setDrawerOpen(true);
    notify?.('Datos volcados en el formulario de Orden de Siembra. Revisá y guardá.', 'success');
  }

  function handleCopyFichaWhatsApp() {
    if (!fichaData) return;
    const s = fichaData.siembra;
    const lotesTxt = (fichaData.lotesAsignados || [])
      .map((l) => {
        const esParcial =
          l.hectareas_totales_potrero > 0 && l.hectareas_sembradas < l.hectareas_totales_potrero;
        return `• P#${l.potrero_numero} (${l.potrero_nombre}): ${l.hectareas_sembradas} ha${esParcial ? ' parcial' : ''}`;
      })
      .join('\n');
    const lines = [
      `*ORDEN DE SIEMBRA — ESTANCIA SAN JOSÉ*`,
      `🌱 Cultivo: ${s.cultivo_variedad || '-'}${s.variedad_hibrido ? ` (${s.variedad_hibrido})` : ''} · ${fichaData.tipoRecurso}`,
      `📐 Superficie Total Orden: *${fichaData.ha} ha*`,
      `📅 Fecha: ${formatFechaAR(s.fecha)} · Campaña ${s.campana || '2026/2027'}`,
      lotesTxt ? `\n*POTREROS ASIGNADOS:*\n${lotesTxt}` : '',
      ``,
      `*LISTA CONSOLIDADA DE RETIRO DEL GALPÓN:*`,
      ...(fichaData.insumos || []).map(
        (it) =>
          `• ${it.producto}: ${it.dosis_ha} ${it.unidad} → *${formatTotalLoteInsumo(it.total_lote, it.unidad)} totales*`
      ),
      fichaData.caldo ? `\n*INDICACIONES DE CALDO / MEZCLA:*\n${fichaData.caldo}` : '',
      ...(fichaData.laboreos || []).length > 0
        ? [
            `\n*LABOREOS:*`,
            ...fichaData.laboreos.map((lb) => `• ${lb.labor} (${lb.modalidad})`),
          ]
        : [],
    ].filter(Boolean);
    navigator.clipboard?.writeText(lines.join('\n'));
    notify?.('Orden de Siembra copiada al portapapeles para WhatsApp.', 'success');
  }

  // Imprimir Ficha limpia (@media print)
  // Generar PDF vectorial limpio A4 Portrait (1 hoja) con jsPDF (Operativo + Presupuesto USD/ARS)
  function handlePrintFicha() {
    if (!fichaData) return;
    try {
      const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
      const pageW = doc.internal.pageSize.getWidth(); // 210
      const pageH = doc.internal.pageSize.getHeight(); // 297
      const m = 14;
      const contentW = pageW - m * 2; // 182
      let y = 14;

      const checkPage = (needed = 14) => {
        if (y + needed > pageH - 16) {
          doc.addPage();
          y = 16;
        }
      };

      // Banda superior verde bosque (#14532D)
      doc.setFillColor(20, 83, 45);
      doc.rect(m, y, contentW, 1.6, 'F');
      y += 5.5;

      // Cabecera Institucional Compacta
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8);
      doc.setTextColor(21, 128, 61);
      doc.text('ESTABLECIMIENTO SAN JOSÉ · AGROGANADERA RINCÓN DEL SUR S.A.', m, y);

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9.5);
      doc.setTextColor(15, 23, 42);
      doc.text(
        `Superficie Total: ${fichaData.ha.toLocaleString('es-AR', { maximumFractionDigits: 1 })} ha`,
        pageW - m,
        y,
        { align: 'right' }
      );
      y += 5;

      const esPromocion = fichaData.modalidadAgronomica === 'Promoción';
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(13);
      doc.setTextColor(15, 23, 42);
      doc.text(
        esPromocion
          ? 'ORDEN DE PROMOCIÓN & PRESUPUESTO AGRONÓMICO'
          : 'ORDEN DE SIEMBRA & PRESUPUESTO AGRONÓMICO',
        m,
        y
      );

      if (showMoney) {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.8);
        doc.setTextColor(71, 85, 105);
        doc.text(`TC Ref: $${tcDolar.toLocaleString('es-AR')} ARS/USD`, pageW - m, y, { align: 'right' });
      }
      y += 5;

      const cultivoTitle = `${fichaData.siembra.cultivo_variedad || 'Cultivo'}${
        fichaData.siembra.variedad_hibrido ? ` (${fichaData.siembra.variedad_hibrido})` : ''
      } · ${fichaData.tipoRecurso} · Estado: ${fichaData.estadoNorm}`;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9);
      doc.setTextColor(30, 41, 59);
      doc.text(cultivoTitle, m, y);

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(71, 85, 105);
      doc.text(
        `Fecha: ${formatFechaAR(fichaData.siembra.fecha)} · Campaña ${fichaData.siembra.campana || '2026/2027'}`,
        pageW - m,
        y,
        { align: 'right' }
      );
      y += 4.5;

      if (fichaData.contratistaEquipo) {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8);
        doc.setTextColor(71, 85, 105);
        doc.text(`Equipo / Contratista: ${fichaData.contratistaEquipo}`, m, y);
        y += 4.5;
      }

      // Fila de Potreros Asignados
      const lotesTxt =
        (fichaData.lotesAsignados || []).length > 0
          ? (fichaData.lotesAsignados || [])
              .map(
                (l) =>
                  `P#${l.potrero_numero} · ${Number(l.hectareas_sembradas || 0).toLocaleString('es-AR', { maximumFractionDigits: 1 })} ha`
              )
              .join('   |   ')
          : `P#${fichaData.siembra.potrero_numero} · ${fichaData.ha} ha`;

      doc.setFillColor(248, 250, 252);
      doc.setDrawColor(226, 232, 240);
      doc.setLineWidth(0.3);
      const potLines = doc.splitTextToSize(`Potreros incluidos: ${lotesTxt}`, contentW - 6);
      const potBoxH = Math.max(7.5, potLines.length * 4 + 3.5);
      doc.roundedRect(m, y, contentW, potBoxH, 1.5, 1.5, 'FD');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8);
      doc.setTextColor(15, 23, 42);
      doc.text(potLines, m + 3, y + 4.8);
      y += potBoxH + 5;

      // =====================================================================
      // BLOQUE 1 — FICHA OPERATIVA (INSUMOS Y LABORES)
      // =====================================================================
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9);
      doc.setTextColor(20, 83, 45);
      doc.text('BLOQUE 1 — FICHA OPERATIVA (GALPÓN Y CAMPO)', m, y);
      doc.setDrawColor(187, 247, 208);
      doc.setLineWidth(0.4);
      doc.line(m, y + 1.5, pageW - m, y + 1.5);
      y += 5.5;

      // Tabla compacta de Insumos Operativos
      doc.setFillColor(241, 245, 249);
      doc.rect(m, y, contentW, 6.2, 'F');
      doc.setDrawColor(203, 213, 225);
      doc.line(m, y + 6.2, pageW - m, y + 6.2);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.5);
      doc.setTextColor(15, 23, 42);
      doc.text('PRODUCTO', m + 2, y + 4.2);
      doc.text('TIPO', m + 88, y + 4.2);
      doc.text('DOSIS / HA', m + 144, y + 4.2, { align: 'right' });
      doc.text(`TOTAL LOTE (${fichaData.ha} ha)`, pageW - m - 2, y + 4.2, { align: 'right' });
      y += 6.2;

      if (fichaData.insumos.length === 0) {
        doc.setFont('helvetica', 'italic');
        doc.setFontSize(7.5);
        doc.setTextColor(148, 163, 184);
        doc.text('Sin insumos registrados.', m + 2, y + 4.5);
        y += 7;
      } else {
        fichaData.insumos.forEach((ins, idx) => {
          checkPage(7);
          if (idx % 2 === 1) {
            doc.setFillColor(248, 250, 252);
            doc.rect(m, y, contentW, 5.8, 'F');
          }
          doc.setDrawColor(226, 232, 240);
          doc.line(m, y + 5.8, pageW - m, y + 5.8);
          doc.setFont('helvetica', 'bold');
          doc.setFontSize(7.6);
          doc.setTextColor(15, 23, 42);
          doc.text(String(ins.producto || '').slice(0, 44), m + 2, y + 4);
          doc.setFont('helvetica', 'normal');
          doc.setTextColor(71, 85, 105);
          doc.text(String(ins.tipo || '').slice(0, 22), m + 88, y + 4);
          doc.setTextColor(15, 23, 42);
          doc.text(`${ins.dosis_ha} ${ins.unidad}`, m + 144, y + 4, { align: 'right' });
          doc.setFont('helvetica', 'bold');
          doc.text(formatTotalLoteInsumo(ins.total_lote, ins.unidad), pageW - m - 2, y + 4, { align: 'right' });
          y += 5.8;
        });
      }
      y += 3.5;

      // Recuadro Caldo y Orden de Mezcla
      if (fichaData.caldo) {
        checkPage(14);
        const caldoLines = doc.splitTextToSize(fichaData.caldo, contentW - 6);
        const caldoH = Math.max(9, caldoLines.length * 3.8 + 5.5);
        doc.setFillColor(240, 249, 255);
        doc.setDrawColor(56, 189, 248);
        doc.setLineWidth(0.35);
        doc.roundedRect(m, y, contentW, caldoH, 1.5, 1.5, 'FD');
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7.2);
        doc.setTextColor(12, 74, 110);
        doc.text('INDICACIONES DE CALDO Y ORDEN DE MEZCLA:', m + 3, y + 4);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.8);
        doc.setTextColor(15, 23, 42);
        doc.text(caldoLines, m + 3, y + 8);
        y += caldoH + 3.5;
      }

      // Tabla compacta de Labores Operativas con checkbox vectorial
      checkPage(16);
      doc.setFillColor(241, 245, 249);
      doc.rect(m, y, contentW, 6.2, 'F');
      doc.setDrawColor(203, 213, 225);
      doc.line(m, y + 6.2, pageW - m, y + 6.2);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.5);
      doc.setTextColor(15, 23, 42);
      doc.text('LABOR / PASADA', m + 2, y + 4.2);
      doc.text('MODALIDAD', m + 88, y + 4.2);
      doc.text('FECHA', m + 128, y + 4.2);
      doc.text('CONTROL', m + 152, y + 4.2);
      y += 6.2;

      if (fichaData.laboreos.length === 0) {
        doc.setFont('helvetica', 'italic');
        doc.setFontSize(7.5);
        doc.setTextColor(148, 163, 184);
        doc.text('Sin labores registradas.', m + 2, y + 4.5);
        y += 7;
      } else {
        fichaData.laboreos.forEach((lb, idx) => {
          doc.setFont('helvetica', 'bold');
          doc.setFontSize(7.5);
          const laborLines = doc.splitTextToSize(String(lb.labor || ''), 82);
          const rowH = Math.max(5.8, laborLines.length * 3.6 + 2.2);
          checkPage(rowH + 1);
          if (idx % 2 === 1) {
            doc.setFillColor(248, 250, 252);
            doc.rect(m, y, contentW, rowH, 'F');
          }
          doc.setDrawColor(226, 232, 240);
          doc.line(m, y + rowH, pageW - m, y + rowH);
          doc.setTextColor(15, 23, 42);
          doc.text(laborLines, m + 2, y + 3.9);
          doc.setFont('helvetica', 'normal');
          doc.setTextColor(71, 85, 105);
          doc.text(String(lb.modalidad || ''), m + 88, y + 3.9);
          doc.text(lb.fecha ? formatFechaAR(lb.fecha) : '-', m + 128, y + 3.9);
          // Checkbox vectorial
          doc.setDrawColor(71, 85, 105);
          doc.setLineWidth(0.3);
          doc.rect(m + 152, y + 1.4, 3, 3);
          doc.setDrawColor(203, 213, 225);
          doc.line(m + 157, y + 4.2, pageW - m - 2, y + 4.2);
          y += rowH;
        });
      }
      y += 6;

      // =====================================================================
      // BLOQUE 2 — PRESUPUESTO ECONÓMICO (USD Y ARS)
      // =====================================================================
      if (showMoney) {
        checkPage(32);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(9);
        doc.setTextColor(15, 23, 42);
        doc.text('BLOQUE 2 — PRESUPUESTO ECONÓMICO (USD Y ARS)', m, y);
        doc.setDrawColor(203, 213, 225);
        doc.setLineWidth(0.4);
        doc.line(m, y + 1.5, pageW - m, y + 1.5);
        y += 5.5;

        // Tabla unificada de costos (Insumos + Labores)
        doc.setFillColor(241, 245, 249);
        doc.rect(m, y, contentW, 6.2, 'F');
        doc.setDrawColor(203, 213, 225);
        doc.line(m, y + 6.2, pageW - m, y + 6.2);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7.2);
        doc.setTextColor(15, 23, 42);
        doc.text('CONCEPTO (INSUMO / LABOR)', m + 2, y + 4.2);
        doc.text('PRECIO UNIT.', m + 98, y + 4.2, { align: 'right' });
        doc.text('COSTO/HA USD', m + 126, y + 4.2, { align: 'right' });
        doc.text('SUBTOTAL USD', m + 154, y + 4.2, { align: 'right' });
        doc.text('SUBTOTAL ARS', pageW - m - 2, y + 4.2, { align: 'right' });
        y += 6.2;

        const econRows = [
          ...fichaData.insumos.map((ins) => ({
            label: `${ins.producto} (${ins.dosis_ha} ${ins.unidad})`,
            unit: `USD ${Number(ins.precio_unitario || 0).toLocaleString('es-AR', { maximumFractionDigits: 2 })}`,
            haUsd: Number(ins.costo_ha || 0),
            subUsd: Number(ins.subtotal || 0),
          })),
          ...fichaData.laboreos.map((lb) => ({
            label: `Labor: ${lb.labor} (${lb.modalidad})`,
            unit: `USD ${Number(lb.costo_ha || 0).toLocaleString('es-AR', { maximumFractionDigits: 2 })}/ha`,
            haUsd: Number(lb.costo_ha || 0),
            subUsd: Number(lb.subtotal || 0),
          })),
        ];

        econRows.forEach((row, idx) => {
          doc.setFont('helvetica', 'normal');
          doc.setFontSize(7.3);
          const conceptLines = doc.splitTextToSize(String(row.label || ''), 76);
          const rowH = Math.max(5.5, conceptLines.length * 3.5 + 2);
          checkPage(rowH + 1);
          if (idx % 2 === 1) {
            doc.setFillColor(248, 250, 252);
            doc.rect(m, y, contentW, rowH, 'F');
          }
          doc.setDrawColor(226, 232, 240);
          doc.line(m, y + rowH, pageW - m, y + rowH);
          doc.setTextColor(15, 23, 42);
          doc.text(conceptLines, m + 2, y + 3.7);
          doc.setTextColor(71, 85, 105);
          doc.text(row.unit, m + 98, y + 3.7, { align: 'right' });
          doc.text(`USD ${row.haUsd.toLocaleString('es-AR', { maximumFractionDigits: 2 })}`, m + 126, y + 3.7, { align: 'right' });
          doc.setFont('helvetica', 'bold');
          doc.setTextColor(15, 23, 42);
          doc.text(`USD ${Math.round(row.subUsd).toLocaleString('es-AR')}`, m + 154, y + 3.7, { align: 'right' });
          doc.setFont('helvetica', 'normal');
          doc.text(`$${Math.round(row.subUsd * tcDolar).toLocaleString('es-AR')}`, pageW - m - 2, y + 3.7, { align: 'right' });
          y += rowH;
        });

        y += 4;

        // Caja Resumen Final Destacada (ASCII limpio, 2 columnas alineadas sin desborde)
        checkPage(24);
        doc.setFillColor(248, 250, 252);
        doc.setDrawColor(15, 23, 42);
        doc.setLineWidth(0.5);
        doc.roundedRect(m, y, contentW, 21, 1.8, 1.8, 'FD');

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8);
        doc.setTextColor(51, 65, 85);
        doc.text(
          `Subtotal Insumos: USD ${Number(fichaData.insumosHa || 0).toLocaleString('es-AR', { maximumFractionDigits: 1 })}/ha`,
          m + 4,
          y + 5.5
        );
        doc.text(
          `USD ${Math.round(fichaData.totalInsumos).toLocaleString('es-AR')} ($${Math.round(fichaData.totalInsumos * tcDolar).toLocaleString('es-AR')} ARS)`,
          pageW - m - 4,
          y + 5.5,
          { align: 'right' }
        );

        doc.text(
          `Subtotal Labores: USD ${Number(fichaData.laboreosHa || 0).toLocaleString('es-AR', { maximumFractionDigits: 1 })}/ha`,
          m + 4,
          y + 10.5
        );
        doc.text(
          `USD ${Math.round(fichaData.totalLaboreos).toLocaleString('es-AR')} ($${Math.round(fichaData.totalLaboreos * tcDolar).toLocaleString('es-AR')} ARS)`,
          pageW - m - 4,
          y + 10.5,
          { align: 'right' }
        );

        doc.setDrawColor(203, 213, 225);
        doc.setLineWidth(0.25);
        doc.line(m + 4, y + 12.8, pageW - m - 4, y + 12.8);

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8.5);
        doc.setTextColor(20, 83, 45);
        doc.text(
          `INVERSION TOTAL: USD ${Number(fichaData.totalHa || 0).toLocaleString('es-AR', { maximumFractionDigits: 1 })}/ha ($${Math.round((fichaData.totalHa || 0) * tcDolar).toLocaleString('es-AR')} ARS/ha)`,
          m + 4,
          y + 17.8
        );
        doc.setTextColor(15, 23, 42);
        doc.text(
          `Total Lote: USD ${Math.round(fichaData.totalInvertido).toLocaleString('es-AR')} ($${Math.round(fichaData.totalInvertido * tcDolar).toLocaleString('es-AR')} ARS)`,
          pageW - m - 4,
          y + 17.8,
          { align: 'right' }
        );
        y += 25;
      }

      // Pie de Página: Notas de Campo limpias + Firma y Fecha de Emisión
      if (fichaData.notas) {
        checkPage(16);
        const notaLines = doc.splitTextToSize(`Notas de Campo: ${fichaData.notas}`, contentW - 4);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.8);
        doc.setTextColor(71, 85, 105);
        doc.text(notaLines, m, y);
        y += notaLines.length * 3.8 + 4;
      }

      const footY = Math.max(y + 8, pageH - 18);
      if (footY < pageH - 6) {
        doc.setDrawColor(203, 213, 225);
        doc.setLineWidth(0.3);
        doc.line(m, footY, m + 65, footY);
        doc.line(pageW - m - 65, footY, pageW - m, footY);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.5);
        doc.setTextColor(100, 116, 139);
        doc.text('Responsable de Campo / Contratista', m + 32.5, footY + 4, { align: 'center' });
        doc.text('V°B° Administración San José', pageW - m - 32.5, footY + 4, { align: 'center' });
        doc.text(
          `Emitido el ${formatFechaAR(new Date().toISOString().slice(0, 10))}`,
          pageW / 2,
          footY + 4,
          { align: 'center' }
        );
      }

      const safeCultivo = String(fichaData.siembra.cultivo_variedad || 'Orden')
        .replace(/[^a-zA-Z0-9]+/g, '_')
        .replace(/^_|_$/g, '');
      const safeFecha = String(fichaData.siembra.fecha || new Date().toISOString().slice(0, 10)).slice(0, 10);
      doc.save(`Orden_Siembra_${safeCultivo}_${safeFecha}.pdf`);
      notify?.('PDF de Orden de Siembra generado con éxito.', 'success');
    } catch (err) {
      notify?.(`Error al generar PDF: ${err.message}`, 'error');
    }
  }

  // Exportar listado a Excel
  function handleExportExcel() {
    if (siembrasFiltradas.length === 0) {
      notify?.('No hay siembras para exportar con los filtros actuales.', 'warning');
      return;
    }
    try {
      const rows = siembrasFiltradas.map((s) => {
        const meta = parseMultiPotreroMeta(s, potreros);
        const pot = potreros.find((p) => Number(p.numero) === Number(s.potrero_numero));
        const ha = meta.superficie_total_ha || Number(s.ha_sembradas || s.hectareas || pot?.hectareas || 0);
        const res = calcResumenEconomicoSiembra(s, ha);
        const { caldo } = splitCaldoYNotas(s.observaciones || '');
        const potrerosLabel =
          meta.lotes_asignados.length > 0
            ? meta.lotes_asignados
                .map((l) => `P#${l.potrero_numero} (${l.hectareas_sembradas} ha)`)
                .join(' + ')
            : `P#${s.potrero_numero}${pot?.nombre ? ` · ${pot.nombre}` : ''}`;
        const base = {
          Potreros: potrerosLabel,
          'Superficie Total (ha)': ha,
          'Tipo Recurso': meta.tipo_recurso,
          'Cultivo / Recurso': s.cultivo_variedad || '',
          'Variedad / Híbrido': s.variedad_hibrido || '',
          Fecha: formatFechaAR(s.fecha),
          Estado: normalizarEstadoSiembra(s.estado),
          Campaña: s.campana || '2026/2027',
          'Receta (Insumos/ha)': res.insumos
            .map((i) => `${i.producto} (${i.dosis_ha} ${i.unidad})`)
            .join(' | '),
          'Laboreos / Maquinaria': res.laboreos
            .map((l) => `${l.labor} (${l.modalidad})`)
            .join(' | '),
          'Caldo / Dilución': caldo,
        };
        if (showMoney) {
          base['Costo Insumos/ha ($)'] = res.insumosHa;
          base['Costo Laboreos/ha ($)'] = res.laboreosHa;
          base['Costo Total/ha ($)'] = res.totalHa;
          base['Total Invertido Orden ($)'] = res.totalInvertido;
        }
        return base;
      });
      const ws = XLSX.utils.json_to_sheet(rows);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'Siembras');
      XLSX.writeFile(wb, `San_Jose_Siembras_${todayIso}.xlsx`);
      notify?.('Planilla de Siembras exportada a Excel.', 'success');
    } catch (err) {
      notify?.(`Error exportando Excel: ${err.message}`, 'error');
    }
  }

  return (
    <>
      {/* ================================================================= */}
      {/* INTERFAZ EN PANTALLA                                              */}
      {/* ================================================================= */}
      <div className="siembra-screen-ui space-y-5 animate-in fade-in duration-150">
        {/* 1. CABECERA MINIMALISTA */}
        <div className="bg-white border border-slate-200/90 rounded-2xl p-5 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 flex items-center justify-center shrink-0">
              <Sprout className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-xl font-black text-slate-900 tracking-tight">
                Siembras & Lotes
              </h1>
              <p className="text-xs text-slate-500 font-medium">
                Receta agronómica por hectárea, laboreos, ficha técnica operativa y presupuesto invertido.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setShowPasteGeminiModal(true)}
              className="px-3.5 py-2 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border border-emerald-300 font-bold text-xs inline-flex items-center gap-1.5 transition cursor-pointer shadow-2xs"
            >
              <Sparkles className="w-4 h-4 text-emerald-700" />
              <span>📋 Cargar Orden Digerida</span>
            </button>

            <button
              type="button"
              onClick={openNewPromocionDrawer}
              className="px-3.5 py-2 rounded-xl bg-lime-50 hover:bg-lime-100 text-lime-950 border border-lime-300 font-bold text-xs inline-flex items-center gap-1.5 shadow-2xs transition active:scale-95 cursor-pointer"
            >
              <Plus className="w-4 h-4 text-lime-700" />
              <span>🌿 Nueva Promoción / Manejo</span>
            </button>

            <button
              type="button"
              onClick={openNewDrawer}
              className="px-4 py-2 rounded-xl bg-[#14532d] hover:bg-[#0f4023] text-white font-bold text-xs inline-flex items-center gap-1.5 shadow-sm transition active:scale-95 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Nueva Siembra</span>
            </button>

            <div className="relative">
              <button
                type="button"
                onClick={() => setMenuAccionesOpen((v) => !v)}
                className="px-3 py-2 rounded-xl bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 font-bold text-xs inline-flex items-center gap-1.5 shadow-2xs transition cursor-pointer"
              >
                <span>Acciones</span>
                <ChevronDown className="w-3.5 h-3.5 text-slate-500" />
              </button>

              {menuAccionesOpen && (
                <>
                  <div
                    className="fixed inset-0 z-40"
                    onClick={() => setMenuAccionesOpen(false)}
                  />
                  <div className="absolute right-0 mt-1.5 w-56 rounded-xl bg-white border border-slate-200 shadow-xl py-1.5 z-50 text-xs">
                    <button
                      type="button"
                      onClick={() => {
                        setMenuAccionesOpen(false);
                        handleExportExcel();
                      }}
                      className="w-full text-left px-3.5 py-2 hover:bg-slate-50 flex items-center gap-2 text-slate-700 font-semibold cursor-pointer"
                    >
                      <FileSpreadsheet className="w-4 h-4 text-emerald-700" />
                      <span>Exportar Excel (.xlsx)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMenuAccionesOpen(false);
                        setMostrarHistoricas((v) => !v);
                      }}
                      className="w-full text-left px-3.5 py-2 hover:bg-slate-50 flex items-center gap-2 text-slate-700 font-semibold cursor-pointer"
                    >
                      <Archive className="w-4 h-4 text-slate-500" />
                      <span>{mostrarHistoricas ? 'Ocultar Históricas' : 'Mostrar Históricas'}</span>
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>

        {/* 2. KPIs GANADERO-AGRONÓMICOS Y ECONÓMICOS REALES */}
        <div className={`grid grid-cols-1 sm:grid-cols-2 ${showMoney ? 'lg:grid-cols-4' : 'lg:grid-cols-3'} gap-3.5`}>
          {/* Tarjeta 1: Cobertura Forrajera */}
          <div className="bg-white rounded-2xl p-4 border border-slate-200/90 border-t-[3px] border-t-emerald-600 shadow-sm flex flex-col justify-between h-full gap-2.5">
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 whitespace-nowrap">
                  Cobertura Forrajera
                </span>
                <span
                  className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 text-[10px] font-bold tabular-nums shrink-0 whitespace-nowrap"
                  title={`Sobre ${kpis.superficieGisTotal.toLocaleString('es-AR', { maximumFractionDigits: 1 })} ha GIS`}
                >
                  {kpis.pctGis.toLocaleString('es-AR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}% GIS
                </span>
              </div>
              <div className="text-2xl font-black text-slate-950 mt-1.5 tabular-nums whitespace-nowrap">
                {kpis.totalHa.toLocaleString('es-AR', { maximumFractionDigits: 1 })}{' '}
                <span className="text-sm font-bold text-slate-500">ha</span>
              </div>
              <div className="text-[11px] text-slate-600 font-medium mt-0.5 tabular-nums whitespace-nowrap truncate">
                Estivales <strong className="text-slate-800">{kpis.haEstivales.toLocaleString('es-AR', { maximumFractionDigits: 1 })}</strong>
                {' · '}
                Invierno <strong className="text-slate-800">{kpis.haInviernoPerennes.toLocaleString('es-AR', { maximumFractionDigits: 1 })} ha</strong>
              </div>
            </div>

            {(() => {
              const metaHa = Math.max(1, Number(superficieTrabajableHa) || 450);
              const comprometidoHa = kpis.totalHa;
              const pctMeta = Math.min(100, Math.round((comprometidoHa / metaHa) * 100));
              return (
                <div className="pt-2 border-t border-slate-100 space-y-1.5">
                  <div className="flex items-center justify-between gap-1 text-[10px] font-bold text-slate-600">
                    <span className="tabular-nums whitespace-nowrap truncate">
                      Meta: {pctMeta}% · {comprometidoHa.toLocaleString('es-AR', { maximumFractionDigits: 1 })}/{metaHa} ha
                    </span>
                    {!editingMetaHa ? (
                      <button
                        type="button"
                        onClick={() => {
                          setMetaHaDraft(String(metaHa));
                          setEditingMetaHa(true);
                        }}
                        className="text-emerald-700 hover:underline cursor-pointer shrink-0"
                        title="Editar Superficie Trabajable Objetivo (ha)"
                      >
                        ✎ Meta
                      </button>
                    ) : (
                      <span className="inline-flex items-center gap-1 shrink-0">
                        <input
                          type="number"
                          value={metaHaDraft}
                          onChange={(e) => setMetaHaDraft(e.target.value)}
                          className="w-14 px-1 py-0.5 rounded border border-emerald-400 text-[10px] text-right font-bold text-slate-900"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            const v = Number(metaHaDraft);
                            if (v > 0) {
                              setSuperficieTrabajableHa(v);
                              try {
                                localStorage.setItem('sanjose_superficie_trabajable_ha', String(v));
                              } catch {}
                            }
                            setEditingMetaHa(false);
                          }}
                          className="px-1.5 py-0.5 rounded bg-emerald-700 text-white text-[9.5px] font-bold cursor-pointer"
                        >
                          OK
                        </button>
                      </span>
                    )}
                  </div>
                  <div className="w-full h-1.5 rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className="h-full bg-emerald-600 rounded-full transition-all"
                      style={{ width: `${pctMeta}%` }}
                    />
                  </div>
                </div>
              );
            })()}
          </div>

          {/* Tarjeta 2: Estado de Lotes */}
          <div className="bg-white rounded-2xl p-4 border border-slate-200/90 border-t-[3px] border-t-sky-600 shadow-sm flex flex-col justify-between h-full gap-2.5">
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 whitespace-nowrap">
                  Estado de Lotes
                </span>
              </div>
              <div className="text-2xl font-black text-slate-950 mt-1.5 tabular-nums whitespace-nowrap">
                {kpis.haEnCrecimiento.toLocaleString('es-AR', { maximumFractionDigits: 1 })}{' '}
                <span className="text-sm font-bold text-sky-700">ha sembradas</span>
              </div>
              <div className="text-[11px] text-slate-500 font-medium mt-0.5">
                {kpis.haEnPastoreo > 0
                  ? `${kpis.haEnPastoreo.toLocaleString('es-AR', { maximumFractionDigits: 1 })} ha en pastoreo · ciclo activo`
                  : 'En curso · ciclo activo'}
              </div>
            </div>
            <div className="text-[11px] text-slate-600 font-medium pt-2 border-t border-slate-100 tabular-nums">
              {kpis.loteMasProximoPastoreo ? (
                <span className="text-sky-900 font-semibold">
                  {kpis.loteMasProximoPastoreo.cultivo}:{' '}
                  {kpis.loteMasProximoPastoreo.dias !== null
                    ? `${kpis.loteMasProximoPastoreo.dias}d desde siembra (~45d pastoreo)`
                    : 'en crecimiento'}
                </span>
              ) : kpis.haEnPastoreo > 0 ? (
                <span className="text-emerald-800 font-semibold">
                  {kpis.haEnPastoreo.toLocaleString('es-AR', { maximumFractionDigits: 1 })} ha en pastoreo
                </span>
              ) : (
                <span>Sin verdeos activos en crecimiento</span>
              )}
            </div>
          </div>

          {/* Tarjeta 3: Inversión / ha (USD y ARS explícitos) */}
          {showMoney && (
            <div className="bg-white rounded-2xl p-4 border border-slate-200/90 border-t-[3px] border-t-amber-500 shadow-sm flex flex-col justify-between h-full gap-2.5">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 whitespace-nowrap">
                    Inversión / ha
                  </span>
                  {kpis.lotesValorizados > 0 && (
                    <span className="text-[10px] font-semibold text-slate-600 tabular-nums shrink-0 whitespace-nowrap">
                      Total: USD {Math.round(kpis.totalInvertido).toLocaleString('es-AR')}
                    </span>
                  )}
                </div>
                <div className="mt-1.5 tabular-nums">
                  {kpis.lotesValorizados > 0 ? (
                    <div className="flex items-baseline gap-1.5 flex-wrap">
                      <span className="text-2xl font-black text-slate-950 whitespace-nowrap">
                        USD {Math.round(kpis.costoHaReal).toLocaleString('es-AR')}
                      </span>
                      <span className="text-xs font-bold text-slate-500">/ha</span>
                      <span className="text-[11px] font-bold text-amber-800 whitespace-nowrap">
                        (${Math.round(kpis.costoHaReal * tcDolar).toLocaleString('es-AR')} ARS)
                      </span>
                    </div>
                  ) : (
                    <span className="text-base font-bold text-slate-500">Sin costos cargados</span>
                  )}
                </div>
                <div className="text-[11px] text-slate-500 font-medium mt-0.5">
                  Promedio lotes valorizados
                </div>
              </div>
              <div className="text-[11px] pt-2 border-t border-slate-100 tabular-nums">
                {kpis.lotesSinValorizar > 0 ? (
                  <span className="text-amber-700 font-semibold">
                    {kpis.lotesSinValorizar}{' '}
                    {kpis.lotesSinValorizar === 1 ? 'lote sin valorizar' : 'lotes sin valorizar'}
                  </span>
                ) : (
                  <span className="text-emerald-700 font-semibold">
                    100% valorizados (${Math.round(kpis.totalInvertido * tcDolar).toLocaleString('es-AR')} ARS)
                  </span>
                )}
              </div>
            </div>
          )}

          {/* Tarjeta 4: Próxima Siembra */}
          <div className="bg-white rounded-2xl p-4 border border-slate-200/90 border-t-[3px] border-t-slate-800 shadow-sm flex flex-col justify-between h-full gap-2.5">
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 whitespace-nowrap">
                  Próxima Siembra
                </span>
              </div>
              <div className="text-2xl font-black text-slate-950 mt-1.5 tabular-nums">
                {kpis.proximaPendiente ? (
                  <div className="flex items-baseline gap-1.5 flex-wrap">
                    <span>{kpis.proximaPendiente.ha.toLocaleString('es-AR', { maximumFractionDigits: 1 })}</span>
                    <span className="text-sm font-bold text-slate-500">ha</span>
                    {kpis.diasHastaProxima !== null && (
                      <span className="text-[11px] font-bold text-amber-800 whitespace-nowrap">
                        ({kpis.diasHastaProxima === 0
                          ? 'HOY'
                          : kpis.diasHastaProxima > 0
                            ? `en ${kpis.diasHastaProxima} días`
                            : `vencida hace ${Math.abs(kpis.diasHastaProxima)}d`})
                      </span>
                    )}
                  </div>
                ) : (
                  <span className="text-base font-bold text-emerald-700">Sin siembras en cola</span>
                )}
              </div>
              <div className="text-[11px] text-slate-600 font-semibold mt-0.5 truncate">
                {kpis.proximaPendiente ? kpis.proximaPendiente.cultivo : 'Planificación al día'}
              </div>
            </div>
            <div className="pt-2 border-t border-slate-100">
              {kpis.proximaPendiente ? (
                <button
                  type="button"
                  onClick={() => setSubVistaSiembras('planificacion')}
                  className="text-left text-[11px] text-slate-700 hover:text-emerald-700 font-semibold underline decoration-slate-300 hover:decoration-emerald-500 underline-offset-2 transition-colors cursor-pointer"
                  title="Ver en Planificación Próximas Siembras"
                >
                  {kpis.proximaPendiente.potreroNombre || 'Ver planificación →'}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setSubVistaSiembras('planificacion')}
                  className="text-left text-[11px] text-emerald-700 hover:underline font-semibold cursor-pointer"
                >
                  + Planificar próxima siembra →
                </button>
              )}
            </div>
          </div>
        </div>

        {/* SUB-PESTAÑAS STICKY: ACTIVAS | PLANIFICADAS | HISTÓRICAS / FINALIZADAS | TODAS */}
        <div className="sticky top-14 md:top-0 z-30 bg-white/95 backdrop-blur-md border-b border-slate-200/80 py-2.5 -mx-1 px-1 rounded-xl flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex flex-wrap items-center gap-1 bg-slate-100 p-1 rounded-xl border border-slate-200">
            <button
              type="button"
              onClick={() => {
                setSubVistaSiembras('activas');
                if (estadoFilter === 'Planificada' || estadoFilter === 'Finalizada / Histórica') {
                  setEstadoFilter('TODOS');
                }
              }}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                subVistaSiembras === 'activas'
                  ? 'bg-emerald-900 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              🌱 Activas
            </button>
            <button
              type="button"
              onClick={() => {
                setSubVistaSiembras('planificacion');
                setEstadoFilter('TODOS');
              }}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer inline-flex items-center gap-1.5 ${
                subVistaSiembras === 'planificacion'
                  ? 'bg-slate-900 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <span>🗓️ Planificadas</span>
              <span className="px-1.5 py-0.2 rounded-full bg-white/20 text-[10px] font-black">
                {kpis.planificadasCount}
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                setSubVistaSiembras('historicas');
                setEstadoFilter('TODOS');
              }}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer inline-flex items-center gap-1.5 ${
                subVistaSiembras === 'historicas'
                  ? 'bg-slate-700 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <span>Históricas / Finalizadas</span>
              {(kpis.porEstado?.['Finalizada / Histórica'] || 0) > 0 && (
                <span className="px-1.5 py-0.2 rounded-full bg-white/20 text-[10px] font-black">
                  {kpis.porEstado['Finalizada / Histórica']}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => {
                setSubVistaSiembras('todas');
                setEstadoFilter('TODOS');
              }}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                subVistaSiembras === 'todas'
                  ? 'bg-slate-900 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Todas
            </button>
            <button
              type="button"
              onClick={() => setSubVistaSiembras('impacto')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                subVistaSiembras === 'impacto'
                  ? 'bg-emerald-900 text-white shadow-xs'
                  : 'text-emerald-900 hover:bg-emerald-50'
              }`}
            >
              📊 Outputs & Análisis
            </button>
          </div>
          {subVistaSiembras === 'planificacion' && (
            <button
              type="button"
              onClick={openNewDrawer}
              className="px-3.5 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer transition"
            >
              + Planificar Próximo Lote
            </button>
          )}
        </div>

        {/* SUB-PESTAÑA DEDICADA: IMPACTO & RETORNO */}
        {subVistaSiembras === 'impacto' && (
          <div className="space-y-4">
            {/* Selector limpio de filtros y modo de comparación */}
            <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-black text-slate-900">
                    Outputs &amp; Análisis de Siembras
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    {impactoConsolidado.count} lotes analizados · {impactoConsolidado.totalHa.toLocaleString('es-AR', { maximumFractionDigits: 1 })} ha ({impactoConsolidado.haValorizadas.toLocaleString('es-AR', { maximumFractionDigits: 1 })} ha con costos cargados).
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <select
                    value={impactoTipoFiltro}
                    onChange={(e) => setImpactoTipoFiltro(e.target.value)}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white font-bold text-slate-800"
                  >
                    <option value="TODOS">Tipo: Todos</option>
                    <option value="Estival">Verdeo Estival</option>
                    <option value="Invierno">Verdeo de Invierno</option>
                    <option value="Perenne">Pastura Perenne</option>
                    <option value="Promoción">Promoción</option>
                  </select>
                  <div className="inline-flex items-center gap-0.5 bg-slate-100 p-0.5 rounded-lg border border-slate-200">
                    {[
                      { id: 'total', label: 'Total Campaña' },
                      { id: 'cultivo', label: 'Por Cultivo' },
                      { id: 'lote', label: 'Por Lote' },
                    ].map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setImpactoModo(m.id)}
                        className={`px-2 py-1 rounded-md text-[10.5px] font-bold transition cursor-pointer ${
                          impactoModo === m.id ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                  {selectedSiembraIds.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setSelectedSiembraIds([])}
                      className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold cursor-pointer"
                    >
                      Limpiar
                    </button>
                  )}
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {(siembras || []).map((s) => {
                  const sid = String(s.id);
                  const active =
                    selectedSiembraIds.length > 0
                      ? selectedSiembraIds.includes(sid)
                      : normalizarEstadoSiembra(s.estado) !== 'Finalizada / Histórica';
                  return (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => toggleSelectSiembra(s.id)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
                        active
                          ? 'bg-emerald-900 text-white border-emerald-900 shadow-2xs'
                          : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {active ? '✓ ' : '+ '}
                      {s.cultivo_variedad}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* BLOQUE 1: INVERSIÓN & EQUIVALENTE EN CARNE */}
            {showMoney && (
              <div className="p-4 sm:p-5 rounded-2xl bg-emerald-50/70 border border-emerald-200/80 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-[11px] font-black uppercase tracking-wider text-emerald-900">
                    1. Inversión & Equivalente en Carne (MAG)
                  </h4>
                  <div className="inline-flex items-center gap-1 bg-white border border-emerald-200 rounded-lg p-0.5">
                    {[
                      { id: 'ternero', label: 'Ternero' },
                      { id: 'vaca', label: 'Vaca' },
                      { id: 'vaquillona', label: 'Vaquillona' },
                    ].map((cat) => (
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() => setImpactoCatCarne(cat.id)}
                        className={`px-2.5 py-0.5 rounded-md text-[10px] font-bold transition cursor-pointer ${
                          impactoCatCarne === cat.id
                            ? 'bg-emerald-800 text-white'
                            : 'text-slate-600 hover:bg-slate-100'
                        }`}
                      >
                        {cat.label}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="p-3.5 rounded-xl bg-white border border-emerald-200">
                    <div className="text-[10px] font-bold uppercase text-slate-500">Total Invertido</div>
                    <div className="text-xl font-black text-emerald-950 tabular-nums mt-0.5">
                      USD {Math.round(impactoConsolidado.totalUsd).toLocaleString('es-AR')}
                    </div>
                    <div className="text-[11px] text-slate-600 font-semibold tabular-nums">
                      ${impactoConsolidado.totalArs.toLocaleString('es-AR')} ARS · USD {Math.round(impactoConsolidado.usdHa).toLocaleString('es-AR')}/ha
                    </div>
                  </div>
                  <div className="p-3.5 rounded-xl bg-white border border-emerald-200">
                    <div className="text-[10px] font-bold uppercase text-slate-500">
                      Equivalente en Carne ({impactoConsolidado.catRef.label})
                    </div>
                    <div className="text-xl font-black text-slate-900 tabular-nums mt-0.5">
                      {impactoConsolidado.kgCarneEquiv.toLocaleString('es-AR')} kg
                    </div>
                    <div className="text-[11px] text-emerald-800 font-bold tabular-nums">
                      ≈ {impactoConsolidado.cabEquiv.toLocaleString('es-AR')} cab. ({impactoConsolidado.catRef.pesoCab} kg)
                    </div>
                  </div>
                  <div className="p-3.5 rounded-xl bg-white border border-emerald-200">
                    <div className="text-[10px] font-bold uppercase text-slate-500">Campaña vs. Plurianual</div>
                    <div className="text-[11px] text-slate-700 font-semibold mt-1 space-y-0.5 tabular-nums">
                      <div>
                        Campaña (1 año): <strong className="text-slate-950">USD {Math.round(impactoConsolidado.gastoCampanaUsd).toLocaleString('es-AR')}</strong>
                      </div>
                      <div>
                        Plurianual ({impactoParams.anosAmortizacion}a):{' '}
                        <strong className="text-emerald-900">USD {Math.round(impactoConsolidado.inversionPlurianualUsd).toLocaleString('es-AR')}</strong>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* BLOQUE 2: PROYECCIONES & CALCULADORA "¿QUÉ PASA SI...?" */}
            <div className="p-4 sm:p-5 rounded-2xl bg-sky-50/70 border border-sky-200/80 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-[11px] font-black uppercase tracking-wider text-sky-900">
                  2. Proyecciones &amp; Calculadora &ldquo;¿Qué pasa si...?&rdquo;
                </h4>
                <span className="px-2 py-0.5 rounded-full bg-sky-100 text-sky-900 border border-sky-300 text-[9.5px] font-extrabold uppercase">
                  Proyección Estimada · No altera datos reales
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div>
                  <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">Rinde (kg MS/ha)</label>
                  <input
                    type="number"
                    value={impactoParams.rindeKgHa}
                    onChange={(e) => setImpactoParams({ ...impactoParams, rindeKgHa: e.target.value })}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-sky-200 bg-white font-bold text-slate-900 text-xs tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">% Aprovechamiento</label>
                  <input
                    type="number"
                    min="10"
                    max="100"
                    value={impactoParams.pctAprovechamiento}
                    onChange={(e) => setImpactoParams({ ...impactoParams, pctAprovechamiento: e.target.value })}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-sky-200 bg-white font-bold text-slate-900 text-xs tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">Consumo (kg/EV/día)</label>
                  <input
                    type="number"
                    step="0.5"
                    value={impactoParams.consumoKgDia}
                    onChange={(e) => setImpactoParams({ ...impactoParams, consumoKgDia: e.target.value })}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-sky-200 bg-white font-bold text-slate-900 text-xs tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">Carga Obj. (EV/ha)</label>
                  <input
                    type="number"
                    step="0.1"
                    value={impactoParams.cargaEvHa}
                    onChange={(e) => setImpactoParams({ ...impactoParams, cargaEvHa: e.target.value })}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-sky-200 bg-white font-bold text-slate-900 text-xs tabular-nums"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <div className="p-3.5 rounded-xl bg-white border border-sky-200">
                  <div className="text-[10px] font-bold uppercase text-slate-500">MS Neta Aprovechable</div>
                  <div className="text-lg font-black text-sky-950 tabular-nums mt-0.5">
                    {impactoConsolidado.produccionTotalKg.toLocaleString('es-AR')} kg MS
                  </div>
                </div>
                <div className="p-3.5 rounded-xl bg-white border border-sky-200">
                  <div className="text-[10px] font-bold uppercase text-slate-500">Costo / kg MS Aprov.</div>
                  <div className="text-lg font-black text-emerald-900 tabular-nums mt-0.5">
                    USD {impactoConsolidado.costoPorKgMsUsd.toFixed(3)}
                  </div>
                  <div className="text-[10px] text-slate-500 font-semibold tabular-nums">
                    ${Math.round(impactoConsolidado.costoPorKgMsUsd * tcDolar).toLocaleString('es-AR')} ARS/kg MS
                  </div>
                </div>
                <div className="p-3.5 rounded-xl bg-white border border-sky-200">
                  <div className="text-[10px] font-bold uppercase text-slate-500">Animales Sostenidos</div>
                  <div className="text-lg font-black text-sky-950 tabular-nums mt-0.5">
                    {impactoConsolidado.animalesSostenidos.toLocaleString('es-AR')} EV
                  </div>
                </div>
                <div className="p-3.5 rounded-xl bg-white border border-sky-200">
                  <div className="text-[10px] font-bold uppercase text-slate-500">Días de Pastoreo Est.</div>
                  <div className="text-lg font-black text-sky-950 tabular-nums mt-0.5">
                    {impactoConsolidado.diasComidaEst} días
                  </div>
                </div>
              </div>
            </div>

            {/* TABLA COMPARATIVA POR CULTIVO O POR LOTE */}
            {impactoModo !== 'total' && (
              <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-xs">
                <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 text-xs font-black text-slate-800 uppercase">
                  {impactoModo === 'cultivo' ? 'Comparativa por Cultivo' : 'Comparativa por Potrero / Lote'}
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-slate-50/70 text-[10px] font-extrabold uppercase text-slate-500 border-b border-slate-200">
                      <tr>
                        <th className="py-2.5 px-4">{impactoModo === 'cultivo' ? 'Cultivo' : 'Potrero'}</th>
                        <th className="py-2.5 px-4 text-right">Superficie (ha)</th>
                        {showMoney && <th className="py-2.5 px-4 text-right">Inversión (USD)</th>}
                        {showMoney && <th className="py-2.5 px-4 text-right">USD / ha</th>}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {(impactoModo === 'cultivo' ? impactoConsolidado.porCultivo : impactoConsolidado.potrerosInvolucrados).map((row, idx) => (
                        <tr key={idx} className="hover:bg-slate-50">
                          <td className="py-2.5 px-4 font-bold text-slate-900">
                            {impactoModo === 'cultivo' ? row.cultivo : `Potrero ${row.numero} · ${row.nombre}`}
                          </td>
                          <td className="py-2.5 px-4 text-right font-semibold tabular-nums">
                            {row.ha.toLocaleString('es-AR', { maximumFractionDigits: 1 })} ha
                          </td>
                          {showMoney && (
                            <td className="py-2.5 px-4 text-right font-bold text-emerald-900 tabular-nums">
                              USD {Math.round(row.usd).toLocaleString('es-AR')}
                            </td>
                          )}
                          {showMoney && (
                            <td className="py-2.5 px-4 text-right font-semibold text-slate-700 tabular-nums">
                              {row.ha > 0 && row.usd > 0 ? `USD ${Math.round(row.usd / row.ha).toLocaleString('es-AR')}` : '—'}
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* BLOQUE 3: IMPACTO EN TERRENO */}
            <div className="p-4 sm:p-5 rounded-2xl bg-white border border-slate-200 space-y-3">
              <h4 className="text-[11px] font-black uppercase tracking-wider text-slate-700">
                3. Impacto en Terreno & Cobertura
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="text-[10px] font-bold uppercase text-slate-500">Superficie Mejorada</div>
                  <div className="text-lg font-black text-slate-950 tabular-nums mt-0.5">
                    {impactoConsolidado.totalHa.toLocaleString('es-AR', { maximumFractionDigits: 1 })} ha
                  </div>
                </div>
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="text-[10px] font-bold uppercase text-slate-500">Sobre Meta Trabajable</div>
                  <div className="text-lg font-black text-emerald-900 tabular-nums mt-0.5">
                    {impactoConsolidado.pctMeta}% <span className="text-xs font-semibold text-slate-500">de {impactoConsolidado.metaHa} ha</span>
                  </div>
                </div>
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="text-[10px] font-bold uppercase text-slate-500">Sobre Campo Total GIS</div>
                  <div className="text-lg font-black text-slate-900 tabular-nums mt-0.5">
                    {impactoConsolidado.pctCampo}% <span className="text-xs font-semibold text-slate-500">de {impactoConsolidado.supCampoTotal.toLocaleString('es-AR', { maximumFractionDigits: 1 })} ha</span>
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {impactoConsolidado.potrerosInvolucrados.map((p) => (
                  <span
                    key={p.numero}
                    className="px-2.5 py-1 rounded-lg bg-slate-50 border border-slate-200 text-[11px] font-bold text-slate-800 tabular-nums"
                  >
                    Potrero {p.numero} · {p.ha.toLocaleString('es-AR', { maximumFractionDigits: 1 })} ha
                  </span>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* 3. BARRA DE FILTROS LIMPIA (sobre fondo general, sin tarjeta anidada) */}
        <div className="pb-3 border-b border-slate-200 flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Buscar potrero, cultivo o variedad..."
              className="w-full pl-9 pr-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs text-slate-900 focus:outline-none focus:border-emerald-600"
            />
          </div>

          <select
            value={campanaFilter}
            onChange={(e) => setCampanaFilter(e.target.value)}
            className="px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-700"
          >
            <option value="TODAS">Todas las Campañas</option>
            {campanasDisponibles.map((c) => (
              <option key={c} value={c}>
                Campaña {c}
              </option>
            ))}
          </select>

          {subVistaSiembras === 'activas' && (
            <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl border border-slate-200 overflow-x-auto">
              {[
                'TODOS',
                ...ESTADOS_CICLO.filter(
                  (e) => e !== 'Planificada' && e !== 'Finalizada / Histórica'
                ),
              ].map((est) => (
                <button
                  key={est}
                  type="button"
                  onClick={() => setEstadoFilter(est)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition whitespace-nowrap cursor-pointer ${
                    estadoFilter === est
                      ? 'bg-emerald-900 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {est === 'TODOS' ? 'Todos' : est}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* 4. LISTADO PRINCIPAL DE SIEMBRAS (Cronograma por Mes en Planificadas, tarjetas en el resto) */}
        {siembrasFiltradas.length === 0 ? (
          <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center space-y-3 shadow-sm">
            <Sprout className="w-10 h-10 text-emerald-300 mx-auto" />
            <h3 className="text-base font-black text-slate-900">
              No hay siembras registradas con estos filtros
            </h3>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              Cargá una nueva siembra o ajustá los filtros de campaña y estado.
            </p>
          </div>
        ) : subVistaSiembras === 'planificacion' ? (() => {
          const MESES_CORTO_P = ['ENE', 'FEB', 'MAR', 'ABR', 'MAY', 'JUN', 'JUL', 'AGO', 'SEP', 'OCT', 'NOV', 'DIC'];
          const MESES_LARGOS_P = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
          const fmtHa = (v) => Number(v || 0).toLocaleString('es-AR', { maximumFractionDigits: 1 });
          const hoyYm = todayIso.slice(0, 7);
          const hoyMesIdx = parseInt(todayIso.slice(5, 7), 10) - 1;
          const hoyAnio = todayIso.slice(0, 4);
          const hoyMesLabel = `${MESES_LARGOS_P[hoyMesIdx] || ''} ${hoyAnio}`.trim();

          const planAllRaw = siembrasFiltradas
            .filter((s) => normalizarEstadoSiembra(s.estado) === 'Planificada')
            .map((s) => {
              const multiMeta = parseMultiPotreroMeta(s, potreros);
              const lotesOrden = multiMeta.lotes_asignados;
              const potObj = potreros.find((p) => Number(p.numero) === Number(s.potrero_numero));
              const ha =
                multiMeta.superficie_total_ha ||
                Number(s.ha_sembradas || s.hectareas || potObj?.hectareas || 0);
              const res = calcResumenEconomicoSiembra(s, ha);
              const { notas } = splitCaldoYNotas(s.observaciones || '');
              const iso = s.fecha ? String(s.fecha).slice(0, 10) : '';
              const hasFecha = /^\d{4}-\d{2}-\d{2}$/.test(iso);
              const ym = hasFecha ? iso.slice(0, 7) : '9999-99';
              const mesIdx = hasFecha ? parseInt(iso.slice(5, 7), 10) - 1 : -1;
              const anio = hasFecha ? iso.slice(0, 4) : '';
              const dia = hasFecha ? iso.slice(8, 10) : '--';
              const mesCorto = hasFecha ? (MESES_CORTO_P[mesIdx] || '---') : 'S/F';
              const mesNombre = hasFecha ? (MESES_LARGOS_P[mesIdx] || 'Sin fecha') : 'Sin fecha definida';
              const esVencida = hasFecha && iso < todayIso;
              const nInsumos = Array.isArray(s.insumos_usados) ? s.insumos_usados.length : 0;
              const nLaboreos = Array.isArray(s.laboreos_realizados) ? s.laboreos_realizados.length : 0;
              const tienePrep = nInsumos > 0 || nLaboreos > 0;
              const tipoPastura = s.tipo_pastura || '';
              const modalidad = multiMeta.modalidad_agronomica || 'Siembra';

              let borderL = 'border-l-sky-600';
              let dayCls = 'bg-sky-50 text-sky-900 border-sky-200';
              if (modalidad === 'Promoción') {
                borderL = 'border-l-amber-500';
                dayCls = 'bg-amber-50 text-amber-900 border-amber-200';
              } else if (tipoPastura.toLowerCase().includes('perenne') || tipoPastura.toLowerCase().includes('pastura')) {
                borderL = 'border-l-emerald-600';
                dayCls = 'bg-emerald-50 text-emerald-900 border-emerald-200';
              }

              return {
                s,
                multiMeta,
                lotesOrden,
                ha,
                res,
                notas,
                iso,
                hasFecha,
                ym,
                anio,
                dia,
                mesCorto,
                mesNombre,
                esVencida,
                nInsumos,
                nLaboreos,
                tienePrep,
                tipoPastura,
                modalidad,
                borderL,
                dayCls,
              };
            })
            .sort((a, b) => {
              if (a.hasFecha && b.hasFecha) return a.iso.localeCompare(b.iso);
              if (a.hasFecha) return -1;
              if (b.hasFecha) return 1;
              return String(a.s.cultivo_variedad || '').localeCompare(String(b.s.cultivo_variedad || ''));
            });

          // Filtros rápidos dinámicos por tipo/modalidad
          const tipoOptsSet = new Set();
          planAllRaw.forEach((p) => {
            if (p.tipoPastura) tipoOptsSet.add(p.tipoPastura);
            if (p.modalidad) tipoOptsSet.add(p.modalidad);
          });
          const tipoOpts = ['TODAS', ...Array.from(tipoOptsSet)];

          const planFiltered = planAllRaw.filter((p) => {
            if (planFilterTipo === 'TODAS') return true;
            return p.tipoPastura === planFilterTipo || p.modalidad === planFilterTipo;
          });

          const totalHaPlan = planFiltered.reduce((acc, p) => acc + p.ha, 0);
          const conPrepCount = planFiltered.filter((p) => p.tienePrep).length;

          const groupMap = new Map();
          planFiltered.forEach((item) => {
            if (!groupMap.has(item.ym)) {
              groupMap.set(item.ym, {
                ym: item.ym,
                mesCorto: item.mesCorto,
                mesNombre: item.mesNombre,
                anio: item.anio,
                hasFecha: item.hasFecha,
                items: [],
                haMes: 0,
              });
            }
            const g = groupMap.get(item.ym);
            g.items.push(item);
            g.haMes += item.ha;
          });
          const groups = Array.from(groupMap.values()).sort((a, b) => a.ym.localeCompare(b.ym));
          const hasCurrentMonthGroup = groups.some((g) => g.ym === hoyYm);

          return (
            <div className="bg-white rounded-2xl border border-slate-200/90 shadow-xs p-4 sm:p-5 space-y-4">
              {/* Cabecera compacta de planificación + tira de meses + filtros por tipo */}
              <div className="space-y-3 pb-3 border-b border-slate-200">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="font-bold text-slate-800 tabular-nums">
                    <span className="text-emerald-900 font-black">{planFiltered.length}</span>{' '}
                    {planFiltered.length === 1 ? 'lote planificado' : 'lotes planificados'} ·{' '}
                    <span className="text-slate-950 font-black">{fmtHa(totalHaPlan)} ha</span> totales
                  </div>
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border tabular-nums ${
                      conPrepCount === planFiltered.length && planFiltered.length > 0
                        ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                        : 'bg-amber-50 text-amber-900 border-amber-200'
                    }`}
                  >
                    {conPrepCount}/{planFiltered.length} con insumos/laboreos cargados
                  </span>
                </div>

                {/* Tira horizontal de meses */}
                {groups.length > 0 && (
                  <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                    {groups.map((g) => {
                      const hasVenc = g.items.some((i) => i.esVencida);
                      return (
                        <button
                          key={g.ym}
                          type="button"
                          onClick={() => {
                            setPlanCollapsedMonths((prev) => ({ ...prev, [g.ym]: false }));
                            const el = document.getElementById(`siembra-plan-mes-${g.ym}`);
                            if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
                          }}
                          className="px-2.5 py-1 rounded-lg text-[11px] font-extrabold border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition"
                        >
                          <span
                            className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                              hasVenc ? 'bg-rose-600' : 'bg-emerald-600'
                            }`}
                          />
                          <span>{g.hasFecha ? `${g.mesCorto} ${g.anio}` : 'Sin fecha'}</span>
                          <span className="text-[10px] text-slate-500 tabular-nums">
                            ({g.items.length})
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* Filtros rápidos por tipo */}
                {tipoOpts.length > 2 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {tipoOpts.map((opt) => (
                      <button
                        key={opt}
                        type="button"
                        onClick={() => setPlanFilterTipo(opt)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition cursor-pointer ${
                          planFilterTipo === opt
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        {opt === 'TODAS' ? 'Todas' : opt}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {groups.length === 0 ? (
                <div className="p-8 text-center text-xs font-semibold text-slate-500">
                  No hay siembras planificadas que coincidan con estos filtros.
                </div>
              ) : (
                <div className="space-y-5">
                  {groups.map((grp, gIdx) => {
                    const esMesActual = grp.ym === hoyYm;
                    const isCollapsed = Boolean(planCollapsedMonths[grp.ym]);
                    const prevGrp = gIdx > 0 ? groups[gIdx - 1] : null;
                    const showHoyDividerBefore =
                      !hasCurrentMonthGroup &&
                      grp.hasFecha &&
                      grp.ym > hoyYm &&
                      (!prevGrp || prevGrp.ym < hoyYm);

                    // Cuenta regresiva al lote más cercano del mes
                    let countdownTxt = '';
                    if (grp.hasFecha && grp.items[0]?.iso) {
                      const dFirst = new Date(`${grp.items[0].iso}T12:00:00`);
                      const dHoy = new Date(`${todayIso}T12:00:00`);
                      const diffD = Math.round((dFirst.getTime() - dHoy.getTime()) / 86400000);
                      if (diffD < 0) countdownTxt = `Vencida hace ${Math.abs(diffD)} d`;
                      else if (diffD === 0) countdownTxt = 'Hoy';
                      else countdownTxt = `En ${diffD} días`;
                    }

                    return (
                      <React.Fragment key={grp.ym}>
                        {showHoyDividerBefore && (
                          <div className="flex items-center gap-3 py-0.5">
                            <div className="h-px flex-1 bg-emerald-300" />
                            <span className="px-3 py-0.5 rounded-full bg-emerald-50 border border-emerald-300 text-emerald-900 text-[11px] font-extrabold tracking-wide">
                              — Hoy: {hoyMesLabel} —
                            </span>
                            <div className="h-px flex-1 bg-emerald-300" />
                          </div>
                        )}

                        <section
                          id={`siembra-plan-mes-${grp.ym}`}
                          className={`space-y-2.5 scroll-mt-20 ${
                            esMesActual ? 'p-3.5 rounded-2xl bg-emerald-50/35 border border-emerald-200' : ''
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-slate-200/90">
                            <div className="flex items-center gap-2 flex-wrap min-w-0">
                              <h3 className="text-sm font-bold uppercase tracking-wide text-slate-800">
                                {grp.hasFecha ? `${grp.mesNombre} ${grp.anio}` : 'Sin fecha definida'}
                              </h3>
                              {esMesActual && (
                                <span className="px-2 py-0.5 rounded-full bg-emerald-600 text-white text-[10px] font-extrabold">
                                  Mes actual
                                </span>
                              )}
                              <span className="text-[11px] font-semibold text-slate-500 tabular-nums">
                                {grp.items.length === 1 ? '1 lote' : `${grp.items.length} lotes`} · {fmtHa(grp.haMes)} ha planificadas
                              </span>
                              {countdownTxt && (
                                <span
                                  className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold tabular-nums ${
                                    countdownTxt.startsWith('Vencida')
                                      ? 'bg-rose-100 text-rose-900 border border-rose-200'
                                      : 'bg-slate-100 text-slate-700 border border-slate-200'
                                  }`}
                                >
                                  {countdownTxt}
                                </span>
                              )}
                            </div>
                            <button
                              type="button"
                              onClick={() =>
                                setPlanCollapsedMonths((prev) => ({
                                  ...prev,
                                  [grp.ym]: !prev[grp.ym],
                                }))
                              }
                              className="px-2 py-0.5 rounded-lg text-[11px] font-bold text-slate-500 hover:text-slate-900 hover:bg-slate-100 cursor-pointer transition shrink-0"
                            >
                              {isCollapsed ? 'Expandir ▸' : 'Ocultar ▾'}
                            </button>
                          </div>

                          {!isCollapsed && (
                            <div className="grid grid-cols-1 gap-3">
                              {grp.items.map((item) => {
                                const { s, lotesOrden, ha, notas, dia, mesCorto, esVencida, nInsumos, nLaboreos, tienePrep, tipoPastura, modalidad, borderL, dayCls } = item;
                                const estadoNorm = normalizarEstadoSiembra(s.estado);
                                return (
                                  <div
                                    key={s.id}
                                    id={`siembra-card-${s.id}`}
                                    onClick={() => {
                                      setFichaSiembraId(s.id);
                                      setFichaTab('tecnica');
                                    }}
                                    className={`p-3.5 rounded-xl bg-white border border-slate-200/95 border-l-4 ${borderL} hover:border-emerald-500 transition cursor-pointer space-y-2.5`}
                                  >
                                    <div className="flex items-start gap-3">
                                      {/* Badge compacto con número de día */}
                                      <div
                                        className={`w-11 h-11 rounded-xl flex flex-col items-center justify-center shrink-0 border leading-none ${dayCls}`}
                                      >
                                        <span className="text-sm font-black tabular-nums">{dia}</span>
                                        <span className="text-[9px] font-bold tracking-wider opacity-80 mt-0.5">
                                          {mesCorto}
                                        </span>
                                      </div>

                                      <div className="min-w-0 flex-1 space-y-1.5">
                                        {/* Fila superior: título + badges + ha destacadas */}
                                        <div className="flex items-start justify-between gap-2">
                                          <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                                            <h4 className="text-sm sm:text-base font-bold text-slate-950 leading-snug">
                                              {s.cultivo_variedad || 'Lote planificado'}
                                            </h4>
                                            {tipoPastura && (
                                              <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 border border-slate-200 text-[10px] font-bold">
                                                {tipoPastura}
                                              </span>
                                            )}
                                            <span
                                              className={`px-2 py-0.5 rounded-md text-[10px] font-bold border ${
                                                modalidad === 'Promoción'
                                                  ? 'bg-amber-50 text-amber-900 border-amber-200'
                                                  : 'bg-sky-50 text-sky-900 border-sky-200'
                                              }`}
                                            >
                                              {modalidad}
                                            </span>
                                            {esVencida && (
                                              <span className="px-2 py-0.5 rounded-md bg-rose-600 text-white text-[10px] font-extrabold">
                                                Fecha vencida
                                              </span>
                                            )}
                                          </div>
                                          <span className="px-2.5 py-0.5 rounded-lg bg-slate-900 text-white text-xs font-extrabold whitespace-nowrap shrink-0 tabular-nums">
                                            {fmtHa(ha)} ha
                                          </span>
                                        </div>

                                        {/* Chips de potreros y ha parciales */}
                                        {lotesOrden.length > 0 && (
                                          <div className="flex flex-wrap items-center gap-1.5">
                                            {lotesOrden.map((l, lIdx) => (
                                              <span
                                                key={`${l.potrero_numero}-${lIdx}`}
                                                className="px-2 py-0.5 rounded-md bg-emerald-50/80 text-emerald-900 border border-emerald-200/80 text-[11px] font-semibold"
                                              >
                                                Potrero {l.potrero_numero} · {fmtHa(l.hectareas)} ha
                                              </span>
                                            ))}
                                          </div>
                                        )}

                                        {/* Preparación / estado operativo */}
                                        <div className="flex flex-wrap items-center gap-2 text-[11px]">
                                          {tienePrep ? (
                                            <span className="font-semibold text-slate-600 tabular-nums">
                                              {nInsumos} insumos · {nLaboreos} laboreos
                                            </span>
                                          ) : (
                                            <span className="px-2 py-0.5 rounded-md bg-amber-50 text-amber-900 border border-amber-200 font-bold">
                                              Sin insumos cargados · pendiente de definir
                                            </span>
                                          )}
                                          {s.fecha && (
                                            <span className="text-slate-500 font-mono tabular-nums">
                                              · {formatFechaAR(s.fecha)}
                                            </span>
                                          )}
                                        </div>

                                        {/* Nota técnica si existe */}
                                        {notas && (
                                          <div className="px-2.5 py-1.5 rounded-lg bg-amber-50/70 border border-amber-200/80 text-[11px] text-amber-950 font-medium">
                                            {notas}
                                          </div>
                                        )}
                                      </div>
                                    </div>

                                    {/* Barra inferior de acciones intacta */}
                                    <div
                                      className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-end gap-2"
                                      onClick={(e) => e.stopPropagation()}
                                    >
                                      <button
                                        type="button"
                                        onClick={() => handleQuickEstado(s, 'Sembrada')}
                                        className="px-2.5 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-black cursor-pointer transition shadow-2xs"
                                        title="Activar lote planificado y pasarlo a Orden Sembrada"
                                      >
                                        ▶ Ejecutar / Pasar a Curso
                                      </button>
                                      <select
                                        value={estadoNorm}
                                        onChange={(e) => handleQuickEstado(s, e.target.value)}
                                        className={`px-2.5 py-1.5 rounded-xl border text-xs font-bold cursor-pointer focus:outline-none ${getEstadoBadgeClass(estadoNorm)}`}
                                        title="Cambiar estado de la siembra"
                                      >
                                        {ESTADOS_CICLO.map((st) => (
                                          <option key={st} value={st} className="bg-white text-slate-900">
                                            {st}
                                          </option>
                                        ))}
                                      </select>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setFichaSiembraId(s.id);
                                          setFichaTab('tecnica');
                                        }}
                                        className="px-3 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border border-emerald-200 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition"
                                      >
                                        <ClipboardList className="w-3.5 h-3.5 text-emerald-700" />
                                        <span>Ficha Técnica / Orden</span>
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => openEditDrawer(s)}
                                        className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-200 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition"
                                      >
                                        <Edit3 className="w-3.5 h-3.5 text-emerald-800" />
                                        <span>Editar</span>
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => onNavigate?.('calendario', { date: s.fecha })}
                                        className="p-1.5 rounded-xl bg-white hover:bg-slate-100 text-slate-500 hover:text-emerald-800 border border-slate-200 cursor-pointer transition"
                                        title="Ver fecha en Calendario / Agenda"
                                      >
                                        <Calendar className="w-4 h-4" />
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => handleDeleteSiembra(s)}
                                        className="p-1.5 rounded-xl bg-white hover:bg-rose-50 text-slate-400 hover:text-rose-600 border border-slate-200 cursor-pointer transition"
                                        title="Eliminar siembra"
                                      >
                                        <Trash2 className="w-4 h-4" />
                                      </button>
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
                </div>
              )}
            </div>
          );
        })() : (
          <div className="space-y-3">
            {siembrasFiltradas
            .filter((s) => {
              const estNorm = normalizarEstadoSiembra(s.estado);
              if (subVistaSiembras === 'planificacion') return estNorm === 'Planificada';
              if (subVistaSiembras === 'historicas') return estNorm === 'Finalizada / Histórica';
              if (subVistaSiembras === 'todas') return true;
              return estNorm !== 'Planificada' && estNorm !== 'Finalizada / Histórica';
            })
            .map((s) => {
              const multiMeta = parseMultiPotreroMeta(s, potreros);
              const lotesOrden = multiMeta.lotes_asignados;
              const potObj = potreros.find((p) => Number(p.numero) === Number(s.potrero_numero));
              const ha =
                multiMeta.superficie_total_ha ||
                Number(s.ha_sembradas || s.hectareas || potObj?.hectareas || 0);
              const estadoNorm = normalizarEstadoSiembra(s.estado);
              const res = calcResumenEconomicoSiembra(s, ha);
              const { caldo } = splitCaldoYNotas(s.observaciones || '');
              const totalArs = Math.round(res.totalInvertido * tcDolar);
              const totalHaArs = Math.round(res.totalHa * tcDolar);

              return (
                <div
                  key={s.id}
                  id={`siembra-card-${s.id}`}
                  onClick={() => {
                    setFichaSiembraId(s.id);
                    setFichaTab('tecnica');
                  }}
                  className="bg-white rounded-2xl border border-slate-200/90 hover:border-emerald-400 hover:shadow-md shadow-sm p-4 transition cursor-pointer group"
                >
                  {/* Fila 1: Header de ancho completo */}
                  <div className="flex items-center justify-between gap-3 w-full pb-2 mb-2 border-b border-slate-100">
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      <h3 className="text-base font-black text-slate-950 group-hover:text-emerald-900">
                        {s.cultivo_variedad}
                      </h3>
                      {s.variedad_hibrido && (
                        <span className="text-xs font-semibold text-slate-600">
                          ({s.variedad_hibrido})
                        </span>
                      )}
                      <span className="px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-[10px] font-bold text-emerald-800">
                        {multiMeta.tipo_recurso}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-full border text-[10px] font-extrabold ${
                          multiMeta.modalidad_agronomica === 'Manejo / Refertilización'
                            ? 'bg-sky-50 border-sky-300 text-sky-900'
                            : multiMeta.modalidad_agronomica === 'Promoción'
                              ? 'bg-lime-50 border-lime-300 text-lime-900'
                              : 'bg-emerald-900/10 border-emerald-700/20 text-emerald-950'
                        }`}
                      >
                        {multiMeta.modalidad_agronomica === 'Manejo / Refertilización'
                          ? '🧪 Manejo / Refert.'
                          : multiMeta.modalidad_agronomica === 'Promoción'
                            ? '🌿 Promoción'
                            : '🌱 Siembra'}
                      </span>
                      {(() => {
                        const recTxt = getRecordatorioManejoCultivo(
                          s.cultivo_variedad,
                          multiMeta.modalidad_agronomica,
                          multiMeta.tipo_recurso
                        );
                        if (!recTxt) return null;
                        return (
                          <span className="px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-[10px] font-bold text-amber-900">
                            💡 {recTxt}
                          </span>
                        );
                      })()}
                    </div>
                    <span className="px-2 py-0.5 rounded-md bg-slate-900 text-white text-[11px] font-black tabular-nums whitespace-nowrap shrink-0">
                      {ha.toLocaleString('es-AR', { maximumFractionDigits: 1 })} ha totales
                    </span>
                  </div>

                  {/* Fila 2: Cuerpo (potreros + resumen a la izquierda, acciones a la derecha) */}
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                    <div className="min-w-0 flex-1 space-y-2">

                      {/* Chips de todos los potreros incluidos */}
                      <div className="flex flex-wrap items-center gap-1.5">
                        {lotesOrden.length > 0 ? (
                          lotesOrden.map((l) => {
                            const esParcial =
                              l.hectareas_totales_potrero > 0 &&
                              l.hectareas_sembradas < l.hectareas_totales_potrero;
                            return (
                              <span
                                key={l.potrero_numero}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-slate-100 border border-slate-200 text-[11px] font-bold text-slate-800 tabular-nums"
                              >
                                <span className="text-emerald-800 font-black">Potrero {l.potrero_numero}</span>
                                <span>
                                  · {Number(l.hectareas_sembradas || 0).toLocaleString('es-AR', { maximumFractionDigits: 1 })} ha
                                  {esParcial ? ' (parcial)' : ''}
                                </span>
                              </span>
                            );
                          })
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-slate-100 border border-slate-200 text-[11px] font-bold text-slate-800">
                            P#{s.potrero_numero} · {ha} ha
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-600 font-medium">
                        <span className="inline-flex items-center gap-1">
                          <Calendar className="w-3.5 h-3.5 text-slate-400" />
                          <span>
                            Siembra:{' '}
                            <strong className="text-slate-800">{formatFechaAR(s.fecha)}</strong>
                          </span>
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <Package className="w-3.5 h-3.5 text-slate-400" />
                          <span>
                            {res.insumos.length}{' '}
                            {res.insumos.length === 1 ? 'insumo' : 'insumos'}
                          </span>
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <Tractor className="w-3.5 h-3.5 text-slate-400" />
                          <span>
                            {res.laboreos.length}{' '}
                            {res.laboreos.length === 1 ? 'labor' : 'laboreos'}
                          </span>
                        </span>
                        {showMoney && res.totalInvertido > 0 && (
                          <span className="font-bold text-emerald-800 tabular-nums">
                            USD {res.totalInvertido.toLocaleString('es-AR', { maximumFractionDigits: 0 })} ($
                            {totalArs.toLocaleString('es-AR')})
                            {ha > 0
                              ? ` · USD ${res.totalHa.toLocaleString('es-AR', { maximumFractionDigits: 1 })}/ha ($${totalHaArs.toLocaleString('es-AR')}/ha)`
                              : ''}
                          </span>
                        )}
                        {caldo && (
                          <span className="inline-flex items-center gap-1 text-sky-800 bg-sky-50 px-2 py-0.5 rounded-md border border-sky-200">
                            <Droplets className="w-3 h-3" />
                            <span className="truncate max-w-[200px]">{caldo}</span>
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Derecha: Estado rápido + Ficha + Editar + Agenda + Eliminar */}
                    <div
                      className="flex flex-wrap items-center gap-2 shrink-0"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {normalizarEstadoSiembra(s.estado) === 'Planificada' && (
                        <button
                          type="button"
                          onClick={() => handleQuickEstado(s, 'Sembrada')}
                          className="px-2.5 py-1 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-black cursor-pointer transition shadow-2xs"
                          title="Activar lote planificado y pasarlo a Orden Sembrada"
                        >
                          ▶ Ejecutar / Pasar a Curso
                        </button>
                      )}
                      <select
                        value={estadoNorm}
                        onChange={(e) => handleQuickEstado(s, e.target.value)}
                        className={`px-2.5 py-1.5 rounded-xl border text-xs font-bold cursor-pointer focus:outline-none ${getEstadoBadgeClass(estadoNorm)}`}
                        title="Cambiar estado de la siembra"
                      >
                        {ESTADOS_CICLO.map((st) => (
                          <option key={st} value={st} className="bg-white text-slate-900">
                            {st}
                          </option>
                        ))}
                      </select>

                      <button
                        type="button"
                        onClick={() => {
                          setFichaSiembraId(s.id);
                          setFichaTab('tecnica');
                        }}
                        className="px-3 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border border-emerald-200 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition"
                      >
                        <ClipboardList className="w-3.5 h-3.5 text-emerald-700" />
                        <span>Ficha Técnica / Orden</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => openEditDrawer(s)}
                        className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-200 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition"
                      >
                        <Edit3 className="w-3.5 h-3.5 text-emerald-800" />
                        <span>Editar</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => onNavigate?.('calendario', { date: s.fecha })}
                        className="p-1.5 rounded-xl bg-white hover:bg-slate-100 text-slate-500 hover:text-emerald-800 border border-slate-200 cursor-pointer transition"
                        title="Ver fecha en Calendario / Agenda"
                      >
                        <Calendar className="w-4 h-4" />
                      </button>

                      <button
                        type="button"
                        onClick={() => handleDeleteSiembra(s)}
                        className="p-1.5 rounded-xl bg-white hover:bg-rose-50 text-slate-400 hover:text-rose-600 border border-slate-200 cursor-pointer transition"
                        title="Eliminar siembra"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* ================================================================= */}
        {/* 5. FICHA DE SIEMBRA (2 PESTAÑAS + IMPRIMIR FICHA)                 */}
        {/* ================================================================= */}
        {fichaData && (
          <div className="fixed inset-0 z-[1050] bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in duration-150">
            <div className="bg-white w-full max-w-4xl max-h-[90vh] rounded-2xl shadow-2xl border border-slate-200 flex flex-col overflow-hidden">
              {/* Encabezado de Ficha (× anclado arriba a la derecha) */}
              <div className="px-5 py-4 border-b border-slate-200 bg-slate-50/70 flex items-start justify-between gap-4 shrink-0">
                <div className="min-w-0 flex-1 space-y-2.5">
                  <div className="flex items-start gap-3 min-w-0">
                    <div className="w-10 h-10 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 flex items-center justify-center shrink-0 mt-0.5">
                      <Sprout className="w-5 h-5" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-base font-black text-slate-900 truncate">
                          Orden de Siembra — {fichaData.siembra.cultivo_variedad}
                        </h2>
                        <span
                          className={`px-2 py-0.5 rounded-full border text-[11px] font-bold ${getEstadoBadgeClass(
                            fichaData.estadoNorm
                          )}`}
                        >
                          {fichaData.estadoNorm}
                        </span>
                        <span className="px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-[10px] font-bold text-emerald-800">
                          {fichaData.tipoRecurso}
                        </span>
                      </div>
                      <div className="text-xs text-slate-700 font-semibold mt-1">
                        {(fichaData.lotesAsignados || []).length > 0
                          ? (fichaData.lotesAsignados || [])
                              .map(
                                (l) =>
                                  `Potrero ${l.potrero_numero} (${Number(l.hectareas_sembradas || 0).toLocaleString('es-AR', { maximumFractionDigits: 1 })} ha)`
                              )
                              .join(' · ')
                          : `Potrero ${fichaData.siembra.potrero_numero} (${fichaData.ha.toLocaleString('es-AR', { maximumFractionDigits: 1 })} ha)`}
                      </div>
                      <div className="text-[11px] text-slate-500 font-medium mt-0.5 flex flex-wrap items-center gap-2">
                        <span>
                          <strong className="text-slate-800">{fichaData.ha.toLocaleString('es-AR', { maximumFractionDigits: 1 })} ha totales</strong>
                        </span>
                        {fichaData.siembra.variedad_hibrido && (
                          <span>· Var: {fichaData.siembra.variedad_hibrido}</span>
                        )}
                        <span>· Fecha: {formatFechaAR(fichaData.siembra.fecha)}</span>
                        <span>· Campaña {fichaData.siembra.campana || '2026/2027'}</span>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleCopyFichaWhatsApp}
                      className="px-3 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border border-emerald-200 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition"
                    >
                      <Copy className="w-3.5 h-3.5 text-emerald-700" />
                      <span>Copiar Orden para WhatsApp</span>
                    </button>
                    <button
                      type="button"
                      onClick={handlePrintFicha}
                      className="px-3 py-1.5 rounded-xl bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition"
                    >
                      <Printer className="w-3.5 h-3.5 text-slate-600" />
                      <span>Descargar PDF</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const target = fichaData.siembra;
                        setFichaSiembraId(null);
                        openEditDrawer(target);
                      }}
                      className="px-3 py-1.5 rounded-xl bg-[#14532d] hover:bg-[#0f4023] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      <span>Editar</span>
                    </button>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setFichaSiembraId(null)}
                  aria-label="Cerrar"
                  title="Cerrar (Esc)"
                  className="w-9 h-9 flex items-center justify-center rounded-full border border-slate-200 bg-white text-slate-500 hover:bg-slate-100 hover:text-slate-800 cursor-pointer shrink-0 transition"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Selector de Pestañas (Presupuesto Invertido solo en Modo Gestión) */}
              <div className="px-5 pt-3 bg-white border-b border-slate-200 flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setFichaTab('tecnica')}
                  className={`px-3.5 py-2 text-xs font-extrabold border-b-2 transition inline-flex items-center gap-1.5 cursor-pointer ${
                    fichaTab === 'tecnica'
                      ? 'border-emerald-700 text-emerald-900'
                      : 'border-transparent text-slate-500 hover:text-slate-800'
                  }`}
                >
                  <ClipboardList className="w-3.5 h-3.5" />
                  <span>Ficha Técnica (Operativa)</span>
                </button>

                {showMoney && (
                  <button
                    type="button"
                    onClick={() => setFichaTab('presupuesto')}
                    className={`px-3.5 py-2 text-xs font-extrabold border-b-2 transition inline-flex items-center gap-1.5 cursor-pointer ${
                      fichaTab === 'presupuesto'
                        ? 'border-emerald-700 text-emerald-900'
                        : 'border-transparent text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    <DollarSign className="w-3.5 h-3.5" />
                    <span>Presupuesto Invertido</span>
                  </button>
                )}
              </div>

              {/* Contenido con Scroll */}
              <div className="flex-1 overflow-y-auto px-5 pb-5 pt-4 space-y-5 text-xs">
                {/* PESTAÑA 1: FICHA TÉCNICA (OPERATIVA — 0% PRECIOS) */}
                {fichaTab === 'tecnica' && (
                  <>
                    {/* Resumen operativo multi-potrero de la Orden */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                      <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 col-span-2">
                        <div className="text-[10px] font-bold uppercase text-slate-500 mb-1">
                          1. Potreros y Hectáreas a Trabajar ({fichaData.lotesAsignados?.length || 1})
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {(fichaData.lotesAsignados || []).map((l) => {
                            const esParcial =
                              l.hectareas_totales_potrero > 0 &&
                              l.hectareas_sembradas < l.hectareas_totales_potrero;
                            return (
                              <span
                                key={l.potrero_numero}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-white border border-slate-200 text-[11px] font-bold text-slate-900 tabular-nums"
                              >
                                <span className="text-emerald-800">P#{l.potrero_numero}</span>
                                <span>{l.potrero_nombre}</span>
                                <span className="text-slate-600">
                                  ({l.hectareas_sembradas} ha{esParcial ? ' parcial' : ''})
                                </span>
                              </span>
                            );
                          })}
                        </div>
                      </div>
                      <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                        <div className="text-[10px] font-bold uppercase text-slate-500">Superficie Total Orden</div>
                        <div className="text-sm font-black text-emerald-900 mt-0.5 tabular-nums">
                          {fichaData.ha.toLocaleString('es-AR', { maximumFractionDigits: 1 })} ha
                        </div>
                      </div>
                      <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                        <div className="text-[10px] font-bold uppercase text-slate-500">Estado / Fecha</div>
                        <div className="text-sm font-black text-slate-900 mt-0.5">
                          {fichaData.estadoNorm} · {formatFechaAR(fichaData.siembra.fecha)}
                        </div>
                      </div>
                    </div>

                    {/* Receta Agronómica / Retiro Consolidado de Galpón (sin precios) */}
                    <div className="space-y-2">
                      <h3 className="text-xs font-black uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                        <Package className="w-4 h-4 text-emerald-700" />
                        <span>2. Lista Consolidada de Retiro de Insumos del Galpón</span>
                      </h3>
                      {fichaData.insumos.length === 0 ? (
                        <div className="p-4 rounded-xl bg-slate-50 border border-dashed border-slate-300 text-center text-slate-500">
                          No se cargaron insumos en la receta de este lote.
                        </div>
                      ) : (
                        <div className="overflow-x-auto rounded-xl border border-slate-200">
                          <table className="w-full text-xs text-left">
                            <thead className="bg-slate-100 text-slate-700 uppercase text-[10px] font-bold border-b border-slate-200">
                              <tr>
                                <th className="py-2.5 px-3">Producto</th>
                                <th className="py-2.5 px-3">Tipo</th>
                                <th className="py-2.5 px-3 text-right">Dosis / ha</th>
                                <th className="py-2.5 px-3 text-right">Total a Aplicar ({fichaData.ha} ha)</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-200">
                              {fichaData.insumos.map((ins, i) => {
                                const dosisNum = Number(ins.dosis_ha) || 0;
                                const sinDosis = dosisNum <= 0;
                                const avisoDosis = getAvisoDosisAnomala(ins, fichaSiembra?.cultivo_variedad);
                                return (
                                  <tr key={ins._key || i} className="hover:bg-slate-50">
                                    <td className="py-2.5 px-3 font-bold text-slate-900">
                                      <div>{ins.producto}</div>
                                      {avisoDosis && (
                                        <div className="mt-1">
                                          <span className="whitespace-nowrap inline-flex items-center px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-bold">
                                            ⚠️ {avisoDosis}
                                          </span>
                                        </div>
                                      )}
                                    </td>
                                    <td className="py-2.5 px-3">
                                      <span
                                        className={`inline-flex px-2 py-0.5 rounded-full border text-[10px] font-bold ${getTipoInsumoBadge(
                                          ins.tipo
                                        )}`}
                                      >
                                        {ins.tipo}
                                      </span>
                                    </td>
                                    <td className="py-2.5 px-3 text-right font-semibold tabular-nums">
                                      {sinDosis ? (
                                        <span className="inline-flex px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 text-[10.5px] font-bold">
                                          Sin dosis
                                        </span>
                                      ) : (
                                        <span className="text-slate-800">
                                          {dosisNum.toLocaleString('es-AR', {
                                            maximumFractionDigits: 3,
                                          })}{' '}
                                          {ins.unidad}
                                        </span>
                                      )}
                                    </td>
                                    <td className="py-2.5 px-3 text-right font-black text-emerald-900 tabular-nums">
                                      {sinDosis ? (
                                        <span className="text-slate-400 font-semibold">—</span>
                                      ) : (
                                        formatTotalLoteInsumo(ins.total_lote, ins.unidad)
                                      )}
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>

                    {/* Recuadro destacado: Caldo / Dilución y Orden de Mezcla */}
                    {fichaData.caldo && (
                      <div className="p-4 rounded-2xl bg-sky-50 border border-sky-200 space-y-1">
                        <div className="text-[11px] font-black uppercase tracking-wider text-sky-900 flex items-center gap-1.5">
                          <Droplets className="w-4 h-4 text-sky-700" />
                          <span>Indicaciones de Caldo / Dilución y Orden de Mezcla</span>
                        </div>
                        <p className="text-xs font-semibold text-sky-950 whitespace-pre-line leading-relaxed">
                          {fichaData.caldo}
                        </p>
                      </div>
                    )}

                    {/* Lista de Laboreos / Maquinaria (sin precios) */}
                    <div className="space-y-2">
                      <h3 className="text-xs font-black uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                        <Tractor className="w-4 h-4 text-emerald-700" />
                        <span>Laboreos / Maquinaria</span>
                      </h3>
                      {fichaData.laboreos.length === 0 ? (
                        <div className="p-4 rounded-xl bg-slate-50 border border-dashed border-slate-300 text-center text-slate-500">
                          No se registraron pasadas de maquinaria/laboreos para este lote.
                        </div>
                      ) : (
                        <div className="overflow-x-auto rounded-xl border border-slate-200">
                          <table className="w-full text-xs text-left">
                            <thead className="bg-slate-100 text-slate-700 uppercase text-[10px] font-bold border-b border-slate-200">
                              <tr>
                                <th className="py-2.5 px-3">Labor / Pasada</th>
                                <th className="py-2.5 px-3">Modalidad</th>
                                <th className="py-2.5 px-3 text-right">Fecha</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-200">
                              {fichaData.laboreos.map((lb, i) => (
                                <tr key={lb._key || i} className="hover:bg-slate-50">
                                  <td className="py-2.5 px-3 font-bold text-slate-900">
                                    {lb.labor}
                                  </td>
                                  <td className="py-2.5 px-3">
                                    <span
                                      className={`inline-flex px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                                        lb.modalidad === 'Contratista'
                                          ? 'bg-amber-50 text-amber-800 border-amber-200'
                                          : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                      }`}
                                    >
                                      {lb.modalidad}
                                    </span>
                                  </td>
                                  <td className="py-2.5 px-3 text-right font-semibold text-slate-700">
                                    {lb.fecha ? formatFechaAR(lb.fecha) : '-'}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>

                    {fichaData.notas && (
                      <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                        <div className="text-[10px] font-bold uppercase text-slate-500 mb-1">
                          Notas de Campo
                        </div>
                        <p className="text-xs text-slate-700 whitespace-pre-line">{fichaData.notas}</p>
                      </div>
                    )}
                  </>
                )}

                {/* PESTAÑA 2: PRESUPUESTO INVERTIDO (SOLO MODO GESTIÓN) */}
                {showMoney && fichaTab === 'presupuesto' && (
                  <>
                    {/* 3 KPIs Financieros Superiores */}
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div className="p-4 rounded-2xl bg-emerald-50/70 border border-emerald-200">
                        <div className="text-[10px] font-black uppercase tracking-wider text-emerald-800">
                          Costo Insumos / ha
                        </div>
                        <div className="text-xl font-black text-slate-900 mt-1 tabular-nums whitespace-nowrap">
                          {formatUsdOrder(fichaData.insumosHa)}
                          <span className="text-xs font-bold text-slate-500"> /ha</span>
                        </div>
                        <div className="text-[11px] text-emerald-800 font-semibold mt-0.5 tabular-nums whitespace-nowrap">
                          Total insumos: {formatUsdOrder(fichaData.totalInsumos)}
                        </div>
                      </div>

                      <div className="p-4 rounded-2xl bg-amber-50/70 border border-amber-200">
                        <div className="text-[10px] font-black uppercase tracking-wider text-amber-800">
                          Costo Laboreos / ha
                        </div>
                        <div className="text-xl font-black text-slate-900 mt-1 tabular-nums whitespace-nowrap">
                          {formatUsdOrder(fichaData.laboreosHa)}
                          <span className="text-xs font-bold text-slate-500"> /ha</span>
                        </div>
                        <div className="text-[11px] text-amber-900 font-semibold mt-0.5 tabular-nums whitespace-nowrap">
                          Total laboreos: {formatUsdOrder(fichaData.totalLaboreos)}
                        </div>
                      </div>

                      <div className="p-4 rounded-2xl bg-slate-900 text-white border border-slate-800">
                        <div className="text-[10px] font-black uppercase tracking-wider text-emerald-300">
                          Costo Total Implantación / ha
                        </div>
                        <div className="text-xl font-black text-white mt-1 tabular-nums whitespace-nowrap">
                          {formatUsdOrder(fichaData.totalHa)}
                          <span className="text-xs font-bold text-slate-300"> /ha</span>
                        </div>
                        <div className="text-[11px] text-emerald-300 font-bold mt-0.5 tabular-nums whitespace-nowrap">
                          Total invertido lote ({fichaData.ha} ha): {formatUsdOrder(fichaData.totalInvertido)}
                        </div>
                      </div>
                    </div>

                    {/* Desglose Financiero de Insumos */}
                    <div className="space-y-2">
                      <h3 className="text-xs font-black uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                        <Package className="w-4 h-4 text-emerald-700" />
                        <span>Detalle de Insumos</span>
                      </h3>
                      {fichaData.insumos.length === 0 ? (
                        <div className="p-3.5 rounded-xl bg-slate-50 border border-dashed border-slate-300 text-center text-slate-500">
                          Sin insumos registrados.
                        </div>
                      ) : (
                        <div className="overflow-x-auto rounded-xl border border-slate-200">
                          <table className="w-full text-xs text-left">
                            <thead className="bg-slate-100 text-slate-700 uppercase text-[10px] font-bold border-b border-slate-200">
                              <tr>
                                <th className="py-2 px-3">Producto</th>
                                <th className="py-2 px-3">Tipo</th>
                                <th className="py-2 px-3 text-right whitespace-nowrap">Dosis/ha</th>
                                <th className="py-2 px-3 text-right whitespace-nowrap">Total Lote</th>
                                <th className="py-2 px-3 text-right whitespace-nowrap">Precio Unit.</th>
                                <th className="py-2 px-3 text-right whitespace-nowrap">Costo/ha</th>
                                <th className="py-2 px-3 text-right whitespace-nowrap">Subtotal (USD)</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-200">
                              {fichaData.insumos.map((ins, i) => (
                                <tr key={ins._key || i} className="hover:bg-slate-50">
                                  <td className="py-2 px-3 font-bold text-slate-900">
                                    {ins.producto}
                                  </td>
                                  <td className="py-2 px-3 text-slate-600">{ins.tipo}</td>
                                  <td className="py-2 px-3 text-right whitespace-nowrap tabular-nums">
                                    {ins.dosis_ha} {ins.unidad}
                                  </td>
                                  <td className="py-2 px-3 text-right whitespace-nowrap tabular-nums">
                                    {formatTotalLoteInsumo(ins.total_lote, ins.unidad)}
                                  </td>
                                  <td className="py-2 px-3 text-right whitespace-nowrap tabular-nums">
                                    {formatUsdOrder(ins.precio_unitario)}
                                  </td>
                                  <td className="py-2 px-3 text-right font-semibold whitespace-nowrap tabular-nums">
                                    {formatUsdOrder(ins.costo_ha)}
                                  </td>
                                  <td className="py-2 px-3 text-right font-black text-emerald-900 whitespace-nowrap tabular-nums">
                                    {formatUsdOrder(ins.subtotal)}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>

                    {/* Desglose Financiero de Laboreos */}
                    <div className="space-y-2">
                      <h3 className="text-xs font-black uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                        <Tractor className="w-4 h-4 text-amber-700" />
                        <span>Detalle de Laboreos / Maquinaria</span>
                      </h3>
                      {fichaData.laboreos.length === 0 ? (
                        <div className="p-3.5 rounded-xl bg-slate-50 border border-dashed border-slate-300 text-center text-slate-500">
                          Sin laboreos registrados.
                        </div>
                      ) : (
                        <div className="overflow-x-auto rounded-xl border border-slate-200">
                          <table className="w-full text-xs text-left">
                            <thead className="bg-slate-100 text-slate-700 uppercase text-[10px] font-bold border-b border-slate-200">
                              <tr>
                                <th className="py-2 px-3">Labor</th>
                                <th className="py-2 px-3">Modalidad</th>
                                <th className="py-2 px-3 whitespace-nowrap">Fecha</th>
                                <th className="py-2 px-3 text-right whitespace-nowrap">Costo/ha (USD)</th>
                                <th className="py-2 px-3 text-right whitespace-nowrap">Subtotal Labor (USD)</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-200">
                              {fichaData.laboreos.map((lb, i) => (
                                <tr key={lb._key || i} className="hover:bg-slate-50">
                                  <td className="py-2 px-3 font-bold text-slate-900">{lb.labor}</td>
                                  <td className="py-2 px-3 text-slate-600">{lb.modalidad}</td>
                                  <td className="py-2 px-3 text-slate-600 whitespace-nowrap">
                                    {lb.fecha ? formatFechaAR(lb.fecha) : '-'}
                                  </td>
                                  <td className="py-2 px-3 text-right font-semibold whitespace-nowrap tabular-nums">
                                    {formatUsdOrder(lb.costo_ha)}
                                  </td>
                                  <td className="py-2 px-3 text-right font-black text-amber-900 whitespace-nowrap tabular-nums">
                                    {formatUsdOrder(lb.subtotal)}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>
        )}

        {/* ================================================================= */}
        {/* 6. MODAL "ORDEN DE SIEMBRA" EN 4 BLOQUES LÓGICOS MULTI-POTRERO    */}
        {/* ================================================================= */}
        {drawerOpen && (
          <div className="fixed inset-0 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs z-[1100] animate-in fade-in duration-150">
            <div className="w-full max-w-4xl max-h-[90vh] flex flex-col rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden">
              {/* Header fijo del Modal con solo 2 botones limpios de IA */}
              <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 bg-white shrink-0">
                <div className="flex items-center gap-2.5">
                  <div className="p-2 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800">
                    <Sprout className="w-5 h-5" />
                  </div>
                  <div>
                    <h2 className="text-base font-black text-slate-900">
                      {form.id != null
                        ? `Editar Orden de Siembra · ${form.cultivo_variedad || 'Cultivo'}`
                        : 'Nueva Orden de Siembra'}
                    </h2>
                    <p className="text-[11px] text-slate-500">
                      1 Orden → Múltiples Potreros (completos o parciales) · Cálculo automático de galpón.
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowPasteGeminiModal(true)}
                    className="px-3 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border border-emerald-300 text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer transition"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-emerald-700" />
                    <span>📋 Cargar Orden Digerida</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(PROMPT_MAESTRO_SIEMBRA_IA);
                      notify?.(
                        'Prompt maestro copiado: pegalo en Gemini junto con tus audios, fotos o PDFs',
                        'success'
                      );
                    }}
                    className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-200 text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer transition"
                  >
                    <Copy className="w-3.5 h-3.5 text-slate-600" />
                    <span>✨ Copiar Molde para Gemini</span>
                  </button>
                </div>
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleRequestCloseModal}
                  aria-label="Cerrar"
                  title="Cerrar formulario (Esc)"
                  className="w-9 h-9 flex items-center justify-center rounded-full border border-slate-200 bg-white text-slate-500 hover:bg-slate-100 hover:text-slate-800 cursor-pointer shrink-0 transition"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Formulario 4 Bloques Lógicos con Scroll */}
              <form
                id="siembra-drawer-form"
                onSubmit={handleSaveSiembra}
                className="flex-1 overflow-y-auto px-6 py-5 space-y-5 text-xs"
              >
                {/* BLOQUE 1: DEFINICIÓN AGRONÓMICA (QUÉ Y CUÁNDO) */}
                <div className="space-y-3 bg-slate-50/70 p-4 rounded-2xl border border-slate-200">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-[11px] font-black uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                      <Sprout className="w-3.5 h-3.5 text-emerald-700" />
                      <span>Bloque 1 — Definición Agronómica (Qué y Cuándo)</span>
                    </h3>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">
                        Cultivo / Recurso *
                      </label>
                      <input
                        type="text"
                        required
                        value={form.cultivo_variedad}
                        onChange={(e) =>
                          setForm((prev) => ({ ...prev, cultivo_variedad: e.target.value }))
                        }
                        placeholder="Ej: Avena, Raigrás, Festuca, Maíz..."
                        className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-bold text-slate-900 focus:outline-none focus:border-emerald-600"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">
                        Variedad / Híbrido (opcional)
                      </label>
                      <input
                        type="text"
                        value={form.variedad_hibrido}
                        onChange={(e) =>
                          setForm((prev) => ({ ...prev, variedad_hibrido: e.target.value }))
                        }
                        placeholder="Ej: Bonaerense Payé / Taita"
                        className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-slate-900 focus:outline-none focus:border-emerald-600"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">
                        Tipo de Recurso *
                      </label>
                      <select
                        value={form.tipo_recurso || 'Verdeo Anual'}
                        onChange={(e) =>
                          setForm((prev) => ({ ...prev, tipo_recurso: e.target.value }))
                        }
                        className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-bold text-slate-900 focus:outline-none focus:border-emerald-600"
                      >
                        {TIPOS_RECURSO.map((tr) => (
                          <option key={tr} value={tr}>
                            {tr}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">
                        Fecha Programada / Siembra *
                      </label>
                      <input
                        type="date"
                        required
                        value={form.fecha}
                        onChange={(e) => setForm((prev) => ({ ...prev, fecha: e.target.value }))}
                        className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-bold text-slate-900 focus:outline-none focus:border-emerald-600"
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[11px] font-bold text-slate-700 mb-1">
                          Campaña
                        </label>
                        <input
                          type="text"
                          value={form.campana}
                          onChange={(e) =>
                            setForm((prev) => ({ ...prev, campana: e.target.value }))
                          }
                          className="w-full px-2.5 py-2 rounded-xl border border-slate-300 bg-white font-semibold text-slate-900"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-slate-700 mb-1">
                          Estado
                        </label>
                        <select
                          value={form.estado}
                          onChange={(e) =>
                            setForm((prev) => ({ ...prev, estado: e.target.value }))
                          }
                          className="w-full px-2.5 py-2 rounded-xl border border-slate-300 bg-white font-bold text-slate-900"
                        >
                          {ESTADOS_CICLO.map((st) => (
                            <option key={st} value={st}>
                              {st}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">
                        Contratista / Equipo (opcional)
                      </label>
                      <input
                        type="text"
                        placeholder="Ej: Sembradora propia / Contratista..."
                        value={form.contratista_equipo || ''}
                        onChange={(e) =>
                          setForm((prev) => ({ ...prev, contratista_equipo: e.target.value }))
                        }
                        className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-semibold text-slate-900 focus:outline-none focus:border-emerald-600"
                      />
                    </div>
                  </div>
                </div>

                {/* BLOQUE 2: POTREROS INCLUIDOS EN ESTA LABOR (MULTI-SELECCIÓN) */}
                <div className="space-y-3 bg-white p-4 rounded-2xl border border-slate-200">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-[11px] font-black uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                      <MapPin className="w-3.5 h-3.5 text-emerald-700" />
                      <span>Bloque 2 — Potreros Incluidos en esta Labor</span>
                    </h3>
                    <span className="px-3 py-1 rounded-full bg-emerald-900 text-white text-[11px] font-black tabular-nums">
                      Total Orden: {(Number(form.ha_sembradas) || 0).toLocaleString('es-AR', { maximumFractionDigits: 1 })} ha en{' '}
                      {(form.lotes_asignados || []).length}{' '}
                      {(form.lotes_asignados || []).length === 1 ? 'potrero' : 'potreros'}
                    </span>
                  </div>

                  {/* Selector rápido + Agregar Potrero */}
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={selectedPotreroToAdd}
                      onChange={(e) => {
                        const val = e.target.value;
                        setSelectedPotreroToAdd(val);
                        if (val) handleAddPotreroToOrder(val);
                      }}
                      className="flex-1 min-w-[220px] px-3 py-2 rounded-xl border border-slate-300 bg-slate-50 font-bold text-slate-900 focus:outline-none focus:border-emerald-600"
                    >
                      <option value="">+ Agregar Potrero a la Orden...</option>
                      {potreros
                        .filter(
                          (p) =>
                            !(form.lotes_asignados || []).some(
                              (l) => Number(l.potrero_numero) === Number(p.numero)
                            )
                        )
                        .sort((a, b) => Number(a.numero) - Number(b.numero))
                        .map((p) => (
                          <option key={p.numero} value={p.numero}>
                            P#{p.numero} · {p.nombre || `Potrero ${p.numero}`} ({Number(p.hectareas || 0)} ha)
                          </option>
                        ))}
                    </select>
                  </div>

                  {/* Filas de potreros asignados */}
                  {(form.lotes_asignados || []).length === 0 ? (
                    <p className="text-xs text-slate-500 text-center py-4 bg-slate-50 rounded-xl border border-dashed border-slate-300">
                      Todavía no agregaste potreros a esta orden. Elegí uno o más arriba (ej. P#1, P#4, P#5 parcial).
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {(form.lotes_asignados || []).map((lote) => {
                        const esParcial =
                          lote.hectareas_totales_potrero > 0 &&
                          Number(lote.hectareas_sembradas) < Number(lote.hectareas_totales_potrero);
                        return (
                          <div
                            key={lote.potrero_numero}
                            className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-2.5"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="px-2 py-1 rounded-lg bg-emerald-900 text-white font-black text-xs tabular-nums">
                                P#{lote.potrero_numero}
                              </span>
                              <div className="min-w-0">
                                <div className="font-bold text-slate-900 truncate">
                                  {lote.potrero_nombre}
                                </div>
                                <div className="text-[10px] text-slate-500 tabular-nums">
                                  Superficie GIS total: {lote.hectareas_totales_potrero} ha
                                  {esParcial && (
                                    <span className="ml-1.5 text-amber-700 font-bold">· Siembra parcial</span>
                                  )}
                                </div>
                              </div>
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                              <button
                                type="button"
                                onClick={() => handleSetLoteFullHa(lote.potrero_numero)}
                                className={`px-2 py-1 rounded-lg text-[10px] font-bold border cursor-pointer transition ${
                                  !esParcial
                                    ? 'bg-emerald-100 text-emerald-900 border-emerald-300'
                                    : 'bg-white hover:bg-emerald-50 text-slate-700 border-slate-300'
                                }`}
                              >
                                100% ({lote.hectareas_totales_potrero} ha)
                              </button>

                              <div className="flex items-center gap-1">
                                <input
                                  type="number"
                                  step="any"
                                  min="0.1"
                                  max={lote.hectareas_totales_potrero || undefined}
                                  value={lote.hectareas_sembradas}
                                  onChange={(e) =>
                                    handleUpdateLoteHa(lote.potrero_numero, e.target.value)
                                  }
                                  className="w-20 px-2 py-1 rounded-lg border border-slate-300 bg-white text-right font-black text-slate-950 tabular-nums"
                                />
                                <span className="text-[11px] font-bold text-slate-500">ha</span>
                              </div>

                              <button
                                type="button"
                                onClick={() => handleRemoveLoteFromOrder(lote.potrero_numero)}
                                className="p-1 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                                title="Quitar potrero de esta orden"
                              >
                                <X className="w-4 h-4" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* BLOQUE 3: RECETA AGRONÓMICA (INSUMOS / HA + CÁLCULO TOTAL DE GALPÓN) */}
                <div className="space-y-3 bg-white p-4 rounded-2xl border border-slate-200">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-[11px] font-black uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                      <Package className="w-3.5 h-3.5 text-emerald-700" />
                      <span>Bloque 3 — Receta Agronómica (Insumos / ha + Total Galpón)</span>
                    </h3>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={handleAddInsumoRow}
                        className="px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border border-emerald-200 font-bold text-[11px] inline-flex items-center gap-1 cursor-pointer transition"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Agregar Insumo</span>
                      </button>
                    </div>
                  </div>

                  {form.insumos.length === 0 ? (
                    <p className="text-xs text-slate-500 text-center py-4 bg-slate-50 rounded-xl border border-dashed border-slate-200">
                      Sin insumos cargados. Tocá &quot;Agregar Insumo&quot; para cargar semillas, fertilizantes o agroquímicos por hectárea.
                    </p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs border-collapse">
                        <thead>
                          <tr className="border-b border-slate-200 text-[10px] uppercase text-slate-500 text-left">
                            <th className="py-1.5 pr-1.5 min-w-[140px]">Producto</th>
                            <th className="py-1.5 px-1 min-w-[130px]">Tipo</th>
                            <th className="py-1.5 px-1 w-20 text-right">Dosis/ha</th>
                            <th className="py-1.5 px-1 w-24">Unidad</th>
                            <th className="py-1.5 px-1.5 text-right whitespace-nowrap">Total Galpón</th>
                            {showMoney && (
                              <>
                                <th className="py-1.5 px-1 w-24 text-right">Precio Unit.</th>
                                <th className="py-1.5 px-1.5 text-right whitespace-nowrap">Costo/ha</th>
                                <th className="py-1.5 px-1.5 text-right whitespace-nowrap">Subtotal (ARS / USD)</th>
                              </>
                            )}
                            <th className="py-1.5 pl-1 w-7" />
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {form.insumos.map((item, idx) => (
                            <tr key={item._key || idx}>
                              <td className="py-1.5 pr-1.5">
                                <input
                                  type="text"
                                  value={item.producto}
                                  onChange={(e) =>
                                    handleUpdateInsumoRow(idx, 'producto', e.target.value)
                                  }
                                  placeholder="Ej: Semilla Avena / Glifosato"
                                  className="w-full px-2 py-1.5 rounded-lg border border-slate-300 bg-white font-semibold"
                                />
                              </td>
                              <td className="py-1.5 px-1">
                                <select
                                  value={item.tipo}
                                  onChange={(e) =>
                                    handleUpdateInsumoRow(idx, 'tipo', e.target.value)
                                  }
                                  className="w-full px-1.5 py-1.5 rounded-lg border border-slate-300 bg-white text-[11px]"
                                >
                                  {TIPOS_INSUMO.map((t) => (
                                    <option key={t} value={t}>
                                      {t}
                                    </option>
                                  ))}
                                </select>
                              </td>
                              <td className="py-1.5 px-1">
                                <NumericInput
                                  value={item.dosis_ha}
                                  onChange={(val) =>
                                    handleUpdateInsumoRow(idx, 'dosis_ha', val)
                                  }
                                  allowDecimals={true}
                                  maxDecimals={3}
                                  className="w-full px-2 py-1.5 rounded-lg border border-slate-300 bg-white text-right font-bold tabular-nums"
                                />
                              </td>
                              <td className="py-1.5 px-1">
                                <select
                                  value={item.unidad}
                                  onChange={(e) =>
                                    handleUpdateInsumoRow(idx, 'unidad', e.target.value)
                                  }
                                  className="w-full px-1.5 py-1.5 rounded-lg border border-slate-300 bg-white text-[11px] font-semibold"
                                >
                                  {UNIDADES_DOSIS.map((u) => (
                                    <option key={u} value={u}>
                                      {u}
                                    </option>
                                  ))}
                                </select>
                              </td>
                              <td className="py-1.5 px-1.5 text-right font-bold text-slate-800 tabular-nums whitespace-nowrap">
                                <div>{formatTotalLoteInsumo(item.total_lote, item.unidad)} totales</div>
                                <div className="text-[10px] font-medium text-slate-500">
                                  {Number(item.dosis_ha || 0)} × {Number(form.ha_sembradas || 0)} ha
                                </div>
                              </td>
                              {showMoney && (
                                <>
                                  <td className="py-1.5 px-1">
                                    <NumericInput
                                      value={item.precio_unitario}
                                      onChange={(val) =>
                                        handleUpdateInsumoRow(idx, 'precio_unitario', val)
                                      }
                                      allowDecimals={true}
                                      maxDecimals={2}
                                      placeholder="USD/u"
                                      className="w-full px-2 py-1.5 rounded-lg border border-slate-300 bg-white text-right font-semibold tabular-nums"
                                    />
                                  </td>
                                  <td className="py-1.5 px-1.5 text-right text-slate-700 font-semibold tabular-nums whitespace-nowrap">
                                    USD {Number(item.costo_ha || 0).toLocaleString('es-AR', { maximumFractionDigits: 1 })}
                                  </td>
                                  <td className="py-1.5 px-1.5 text-right font-black text-emerald-900 tabular-nums whitespace-nowrap">
                                    <div>${Math.round((Number(item.subtotal) || 0) * tcDolar).toLocaleString('es-AR')} ARS</div>
                                    <div className="text-[10px] font-semibold text-slate-500">
                                      USD {Number(item.subtotal || 0).toLocaleString('es-AR', { maximumFractionDigits: 1 })}
                                    </div>
                                  </td>
                                </>
                              )}
                              <td className="py-1.5 pl-1 text-right">
                                <button
                                  type="button"
                                  onClick={() => handleRemoveInsumoRow(idx)}
                                  className="p-1 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                                  title="Quitar insumo"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {showMoney && form.insumos.length > 0 && (
                    <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-xs">
                      <span className="font-bold text-slate-600">Subtotal Insumos</span>
                      <span className="font-black text-emerald-900 tabular-nums">
                        {formatMoney(drawerTotals.insumosHa)}/ha · Total Lote:{' '}
                        {formatMoney(drawerTotals.subtotalInsumos)}
                      </span>
                    </div>
                  )}

                  {/* Indicaciones de Caldo / Dilución y Orden de Mezcla */}
                  <div className="pt-2 border-t border-slate-100">
                    <label className="block text-[11px] font-bold text-slate-700 mb-1 flex items-center gap-1.5">
                      <Droplets className="w-3.5 h-3.5 text-sky-600" />
                      <span>Indicaciones de Caldo / Dilución y Orden de Mezcla</span>
                    </label>
                    <textarea
                      rows={2}
                      value={form.indicaciones_caldo}
                      onChange={(e) =>
                        setForm((prev) => ({ ...prev, indicaciones_caldo: e.target.value }))
                      }
                      placeholder="Ej: 80 L agua/ha · Orden de mezcla: corrector pH → herbicida → coadyuvante"
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-sky-50/30 focus:bg-white text-xs text-slate-900 focus:outline-none focus:border-emerald-600"
                    />
                  </div>
                </div>

                {/* BLOQUE 4: LABOREOS / MAQUINARIA (TRABAJOS / HA) */}
                <div className="space-y-3 bg-white p-4 rounded-2xl border border-slate-200">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-[11px] font-black uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                      <Tractor className="w-3.5 h-3.5 text-amber-700" />
                      <span>Bloque 4 — Laboreos / Maquinaria (Trabajos / ha)</span>
                    </h3>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={handleAddLaborRow}
                        className="px-2.5 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 font-bold text-[11px] inline-flex items-center gap-1 cursor-pointer transition"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Agregar Labor</span>
                      </button>
                    </div>
                  </div>

                  {form.laboreos.length === 0 ? (
                    <p className="text-xs text-slate-500 text-center py-4 bg-slate-50 rounded-xl border border-dashed border-slate-200">
                      Sin laboreos cargados. Tocá &quot;Agregar Labor&quot; para registrar pasadas (Disqueada, Rolo picador, Siembra, Pulverización, etc.).
                    </p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs border-collapse">
                        <thead>
                          <tr className="border-b border-slate-200 text-[10px] uppercase text-slate-500 text-left">
                            <th className="py-1.5 pr-1.5 min-w-[170px]">Labor / Pasada</th>
                            <th className="py-1.5 px-1.5 w-32">Modalidad</th>
                            <th className="py-1.5 px-1.5 w-32">Fecha</th>
                            {showMoney && (
                              <>
                                <th className="py-1.5 px-1.5 w-40 text-right">Costo / ha (USD)</th>
                                <th className="py-1.5 px-1.5 text-right whitespace-nowrap">
                                  Subtotal (USD / ARS)
                                </th>
                              </>
                            )}
                            <th className="py-1.5 pl-1 w-7" />
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {form.laboreos.map((lb, idx) => (
                            <tr key={lb._key || idx}>
                              <td className="py-1.5 pr-1.5">
                                <SmartComboSelect
                                  size="sm"
                                  value={lb.labor}
                                  onChange={(v) => handleUpdateLaborRow(idx, 'labor', v)}
                                  placeholder="Elegir o escribir labor..."
                                  options={LABORES_PRESET}
                                />
                              </td>
                              <td className="py-1.5 px-1.5">
                                <select
                                  value={lb.modalidad}
                                  onChange={(e) =>
                                    handleUpdateLaborRow(idx, 'modalidad', e.target.value)
                                  }
                                  className="w-full px-2 py-1.5 rounded-lg border border-slate-300 bg-white text-[11px] font-semibold"
                                >
                                  {MODALIDADES_LABOR.map((m) => (
                                    <option key={m} value={m}>
                                      {m}
                                    </option>
                                  ))}
                                </select>
                              </td>
                              <td className="py-1.5 px-1.5">
                                <input
                                  type="date"
                                  value={lb.fecha}
                                  onChange={(e) =>
                                    handleUpdateLaborRow(idx, 'fecha', e.target.value)
                                  }
                                  className="w-full px-2 py-1.5 rounded-lg border border-slate-300 bg-white text-[11px]"
                                />
                              </td>
                              {showMoney && (
                                <>
                                  <td className="py-1.5 px-1.5">
                                    <div className="flex items-center gap-1">
                                      <select
                                        value={lb.moneda_input || 'USD'}
                                        onChange={(e) =>
                                          handleUpdateLaborRow(idx, 'moneda_input', e.target.value)
                                        }
                                        className="px-1.5 py-1.5 rounded-lg border border-slate-300 bg-slate-50 text-[10px] font-black text-slate-700 cursor-pointer"
                                        title="Moneda de carga (si elegís ARS se convierte automático a USD)"
                                      >
                                        <option value="USD">USD</option>
                                        <option value="ARS">ARS</option>
                                      </select>
                                      <NumericInput
                                        value={
                                          (lb.moneda_input || 'USD') === 'ARS'
                                            ? Math.round((Number(lb.costo_ha) || 0) * tcDolar)
                                            : lb.costo_ha
                                        }
                                        onChange={(val) => {
                                          const numVal = Number(val) || 0;
                                          const usdVal =
                                            (lb.moneda_input || 'USD') === 'ARS' && tcDolar > 0
                                              ? Math.round((numVal / tcDolar) * 100) / 100
                                              : numVal;
                                          handleUpdateLaborRow(idx, 'costo_ha', usdVal);
                                        }}
                                        allowDecimals={true}
                                        maxDecimals={2}
                                        className="w-full px-2 py-1.5 rounded-lg border border-slate-300 bg-white text-right font-semibold tabular-nums"
                                      />
                                    </div>
                                    {(Number(lb.costo_ha) || 0) > 0 && (
                                      <div className="text-[9.5px] text-slate-500 text-right mt-0.5 tabular-nums">
                                        USD {Number(lb.costo_ha).toLocaleString('es-AR', { maximumFractionDigits: 2 })}/ha · $
                                        {Math.round(Number(lb.costo_ha) * tcDolar).toLocaleString('es-AR')} ARS/ha
                                      </div>
                                    )}
                                  </td>
                                  <td className="py-1.5 px-1.5 text-right font-black text-amber-900 tabular-nums whitespace-nowrap">
                                    <div>
                                      USD {Math.round(Number(lb.subtotal) || 0).toLocaleString('es-AR')}
                                    </div>
                                    <div className="text-[9.5px] font-semibold text-slate-500">
                                      ${Math.round((Number(lb.subtotal) || 0) * tcDolar).toLocaleString('es-AR')} ARS
                                    </div>
                                  </td>
                                </>
                              )}
                              <td className="py-1.5 pl-1 text-right">
                                <button
                                  type="button"
                                  onClick={() => handleRemoveLaborRow(idx)}
                                  className="p-1 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                                  title="Quitar labor"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {showMoney && form.laboreos.length > 0 && (
                    <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-bold text-slate-600">Subtotal Laboreos</span>
                      <span className="font-black text-amber-900 tabular-nums">
                        USD {Number(drawerTotals.laboreosHa || 0).toLocaleString('es-AR', { maximumFractionDigits: 2 })}/ha ($
                        {Math.round((Number(drawerTotals.laboreosHa) || 0) * tcDolar).toLocaleString('es-AR')} ARS/ha) · Total Lote:{' '}
                        USD {Math.round(Number(drawerTotals.subtotalLaboreos) || 0).toLocaleString('es-AR')} ($
                        {Math.round((Number(drawerTotals.subtotalLaboreos) || 0) * tcDolar).toLocaleString('es-AR')} ARS)
                      </span>
                    </div>
                  )}

                  {/* Notas de campo opcionales */}
                  <div className="pt-2 border-t border-slate-100">
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      Notas de Campo (opcional)
                    </label>
                    <textarea
                      rows={2}
                      value={form.notas}
                      onChange={(e) => setForm((prev) => ({ ...prev, notas: e.target.value }))}
                      placeholder="Humedad de suelo, contratista, densidad de siembra..."
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs text-slate-900 focus:outline-none focus:border-emerald-600"
                    />
                  </div>
                </div>
              </form>

              {/* Footer fijo del Modal con Costo/ha ($ ARS · USD) e Inversión Total Orden ($ ARS · USD) */}
              <div className="px-6 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3 shrink-0">
                <div className="text-xs">
                  {showMoney && (
                    <div className="flex flex-wrap items-center gap-3 tabular-nums">
                      <span className="font-bold text-slate-700">
                        Costo/ha:{' '}
                        <strong className="text-emerald-900">
                          ${Math.round(drawerTotals.totalHa * tcDolar).toLocaleString('es-AR')} ARS
                        </strong>{' '}
                        <span className="text-slate-500">
                          (USD {drawerTotals.totalHa.toLocaleString('es-AR', { maximumFractionDigits: 1 })})
                        </span>
                      </span>
                      <span className="text-slate-300">|</span>
                      <span className="font-bold text-slate-700">
                        Inversión Total Orden ({drawerTotals.ha.toLocaleString('es-AR', { maximumFractionDigits: 1 })} ha):{' '}
                        <strong className="text-slate-950">
                          ${Math.round(drawerTotals.totalLote * tcDolar).toLocaleString('es-AR')} ARS
                        </strong>{' '}
                        <span className="text-emerald-800 font-extrabold">
                          (USD {drawerTotals.totalLote.toLocaleString('es-AR', { maximumFractionDigits: 0 })})
                        </span>
                      </span>
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={handleRequestCloseModal}
                    className="px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-bold cursor-pointer transition"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    form="siembra-drawer-form"
                    disabled={saving}
                    className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black inline-flex items-center gap-1.5 shadow-sm transition cursor-pointer disabled:opacity-50"
                  >
                    <Check className="w-4 h-4" />
                    <span>
                      {saving
                        ? 'Guardando...'
                        : form.id != null
                        ? 'Guardar Cambios'
                        : 'Guardar Siembra'}
                    </span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* ================================================================= */}
      {/* HOJA DE IMPRESIÓN DUAL EJECUTIVA (@media print · A4 Portrait)     */}
      {/* ================================================================= */}
      {fichaData && (
        <div className="siembra-ficha-print-sheet p-2 text-slate-900 text-[11px] leading-snug">
          <style>{`@media print { @page { size: A4 portrait; margin: 12mm; } }`}</style>

          {/* Cabecera Institucional Limpia */}
          <div className="border-b-2 border-emerald-800 pb-2.5 mb-3.5 flex items-start justify-between gap-4">
            <div>
              <div className="text-[9.5px] font-bold uppercase tracking-widest text-emerald-800">
                ESTABLECIMIENTO SAN JOSÉ · AGROGANADERA RINCÓN DEL SUR S.A.
              </div>
              <h1 className="text-lg font-black text-slate-950 mt-0.5">
                {fichaData.modalidadAgronomica === 'Promoción'
                  ? 'Orden de Promoción de Pastura / Verdeo'
                  : 'Orden de Siembra & Presupuesto Agronómico'}
              </h1>
              <div className="text-xs font-bold text-slate-800 mt-0.5">
                {fichaData.siembra.cultivo_variedad}
                {fichaData.siembra.variedad_hibrido ? ` (${fichaData.siembra.variedad_hibrido})` : ''}
                {' · '}
                {fichaData.tipoRecurso} · Estado: {fichaData.estadoNorm}
              </div>
            </div>
            <div className="text-right text-[10.5px] shrink-0">
              <div className="font-black text-slate-950 text-xs">
                Superficie Total: {fichaData.ha.toLocaleString('es-AR', { maximumFractionDigits: 1 })} ha
              </div>
              <div className="text-slate-600">
                Fecha: <strong>{formatFechaAR(fichaData.siembra.fecha)}</strong> · Campaña {fichaData.siembra.campana || '2026/2027'}
              </div>
              {fichaData.contratistaEquipo && (
                <div className="text-slate-600">
                  Equipo / Contratista: <strong>{fichaData.contratistaEquipo}</strong>
                </div>
              )}
              {showMoney && (
                <div className="text-slate-500 text-[9.5px]">
                  TC Referencia: ${tcDolar.toLocaleString('es-AR')} ARS/USD
                </div>
              )}
            </div>
          </div>

          {/* Listado detallado de Potreros Asignados */}
          <div className="mb-3.5 p-2 rounded-lg bg-slate-50 border border-slate-200 flex flex-wrap items-center gap-1.5">
            <span className="text-[9.5px] font-black uppercase text-slate-600 mr-1">Potreros incluidos:</span>
            {(fichaData.lotesAsignados || []).length > 0 ? (
              (fichaData.lotesAsignados || []).map((l) => (
                <span
                  key={l.potrero_numero}
                  className="px-2 py-0.5 rounded bg-white border border-slate-300 text-[10px] font-bold text-slate-900"
                >
                  P#{l.potrero_numero} · {Number(l.hectareas_sembradas || 0).toLocaleString('es-AR', { maximumFractionDigits: 1 })} ha
                </span>
              ))
            ) : (
              <span className="px-2 py-0.5 rounded bg-white border border-slate-300 text-[10px] font-bold text-slate-900">
                P#{fichaData.siembra.potrero_numero} · {fichaData.ha} ha
              </span>
            )}
          </div>

          {/* PARTE A — FICHA TÉCNICA OPERATIVA (GALPÓN Y CAMPO) */}
          <div className="space-y-3 mb-4">
            <div className="text-[10.5px] font-black uppercase tracking-wider text-emerald-900 border-b border-emerald-200 pb-1">
              Parte A — Ficha Técnica Operativa (Galpón y Campo)
            </div>

            <div>
              <h2 className="text-[10px] font-black uppercase text-slate-700 mb-1">
                Insumos a Retirar / Aplicar ({fichaData.ha} ha)
              </h2>
              <table className="w-full border border-slate-300 text-[10.5px]">
                <thead>
                  <tr className="bg-slate-100 border-b border-slate-300 text-left">
                    <th className="py-1 px-2">Producto</th>
                    <th className="py-1 px-2">Tipo</th>
                    <th className="py-1 px-2 text-right">Dosis / ha</th>
                    <th className="py-1 px-2 text-right">Total Lote</th>
                  </tr>
                </thead>
                <tbody>
                  {fichaData.insumos.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="py-2 text-center text-slate-500">
                        Sin insumos registrados.
                      </td>
                    </tr>
                  ) : (
                    fichaData.insumos.map((ins, i) => (
                      <tr key={i} className="border-b border-slate-200">
                        <td className="py-1 px-2 font-bold">{ins.producto}</td>
                        <td className="py-1 px-2">{ins.tipo}</td>
                        <td className="py-1 px-2 text-right">
                          {ins.dosis_ha} {ins.unidad}
                        </td>
                        <td className="py-1 px-2 text-right font-black">
                          {formatTotalLoteInsumo(ins.total_lote, ins.unidad)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {fichaData.caldo && (
              <div className="p-2.5 border border-sky-400 bg-sky-50 rounded-lg">
                <div className="text-[9.5px] font-black uppercase text-sky-900 mb-0.5">
                  Indicaciones de Caldo / Dilución y Orden de Mezcla
                </div>
                <div className="text-[10.5px] font-semibold text-slate-900 whitespace-pre-line">
                  {fichaData.caldo}
                </div>
              </div>
            )}

            <div>
              <h2 className="text-[10px] font-black uppercase text-slate-700 mb-1">
                Labores Operativas / Control en Campo
              </h2>
              <table className="w-full border border-slate-300 text-[10.5px]">
                <thead>
                  <tr className="bg-slate-100 border-b border-slate-300 text-left">
                    <th className="py-1 px-2">Labor / Pasada</th>
                    <th className="py-1 px-2">Modalidad</th>
                    <th className="py-1 px-2">Fecha</th>
                    <th className="py-1 px-2 w-44">Check / Observación</th>
                  </tr>
                </thead>
                <tbody>
                  {fichaData.laboreos.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="py-2 text-center text-slate-500">
                        Sin labores registradas.
                      </td>
                    </tr>
                  ) : (
                    fichaData.laboreos.map((lb, i) => (
                      <tr key={i} className="border-b border-slate-200">
                        <td className="py-1 px-2 font-bold">{lb.labor}</td>
                        <td className="py-1 px-2">{lb.modalidad}</td>
                        <td className="py-1 px-2">{lb.fecha ? formatFechaAR(lb.fecha) : '-'}</td>
                        <td className="py-1 px-2 text-slate-400">☐ ________________________</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* PARTE B — PRESUPUESTO E INVERSIÓN ECONÓMICA COMPLETA (USD y ARS) */}
          {showMoney && (
            <div className="space-y-3 mb-4 break-inside-avoid">
              <div className="text-[10.5px] font-black uppercase tracking-wider text-slate-900 border-b border-slate-300 pb-1">
                Parte B — Presupuesto e Inversión Económica Completa (USD / ARS)
              </div>

              {fichaData.insumos.length > 0 && (
                <div>
                  <h2 className="text-[10px] font-black uppercase text-slate-700 mb-1">
                    Desglose Económico de Insumos
                  </h2>
                  <table className="w-full border border-slate-300 text-[10px] tabular-nums">
                    <thead>
                      <tr className="bg-slate-100 border-b border-slate-300 text-left">
                        <th className="py-1 px-2">Producto</th>
                        <th className="py-1 px-2 text-right">Cantidad Total</th>
                        <th className="py-1 px-2 text-right">Precio Unit. USD</th>
                        <th className="py-1 px-2 text-right">Costo/ha USD</th>
                        <th className="py-1 px-2 text-right">Subtotal USD</th>
                        <th className="py-1 px-2 text-right">Subtotal ARS</th>
                      </tr>
                    </thead>
                    <tbody>
                      {fichaData.insumos.map((ins, i) => (
                        <tr key={i} className="border-b border-slate-200">
                          <td className="py-1 px-2 font-bold">{ins.producto}</td>
                          <td className="py-1 px-2 text-right">
                            {formatTotalLoteInsumo(ins.total_lote, ins.unidad)}
                          </td>
                          <td className="py-1 px-2 text-right">
                            USD {Number(ins.precio_unitario || 0).toLocaleString('es-AR', { maximumFractionDigits: 2 })}
                          </td>
                          <td className="py-1 px-2 text-right">
                            USD {Number(ins.costo_ha || 0).toLocaleString('es-AR', { maximumFractionDigits: 2 })}
                          </td>
                          <td className="py-1 px-2 text-right font-bold">
                            USD {Math.round(Number(ins.subtotal || 0)).toLocaleString('es-AR')}
                          </td>
                          <td className="py-1 px-2 text-right">
                            ${Math.round((Number(ins.subtotal) || 0) * tcDolar).toLocaleString('es-AR')}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {fichaData.laboreos.length > 0 && (
                <div>
                  <h2 className="text-[10px] font-black uppercase text-slate-700 mb-1">
                    Desglose Económico de Labores
                  </h2>
                  <table className="w-full border border-slate-300 text-[10px] tabular-nums">
                    <thead>
                      <tr className="bg-slate-100 border-b border-slate-300 text-left">
                        <th className="py-1 px-2">Labor</th>
                        <th className="py-1 px-2">Modalidad</th>
                        <th className="py-1 px-2 text-right">Costo/ha (USD / ARS)</th>
                        <th className="py-1 px-2 text-right">Subtotal USD</th>
                        <th className="py-1 px-2 text-right">Subtotal ARS</th>
                      </tr>
                    </thead>
                    <tbody>
                      {fichaData.laboreos.map((lb, i) => (
                        <tr key={i} className="border-b border-slate-200">
                          <td className="py-1 px-2 font-bold">{lb.labor}</td>
                          <td className="py-1 px-2">{lb.modalidad}</td>
                          <td className="py-1 px-2 text-right">
                            USD {Number(lb.costo_ha || 0).toLocaleString('es-AR', { maximumFractionDigits: 2 })} ($
                            {Math.round((Number(lb.costo_ha) || 0) * tcDolar).toLocaleString('es-AR')})
                          </td>
                          <td className="py-1 px-2 text-right font-bold">
                            USD {Math.round(Number(lb.subtotal || 0)).toLocaleString('es-AR')}
                          </td>
                          <td className="py-1 px-2 text-right">
                            ${Math.round((Number(lb.subtotal) || 0) * tcDolar).toLocaleString('es-AR')}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Tarjeta Resumen de Costos Totales */}
              <div className="grid grid-cols-3 gap-2.5 tabular-nums pt-1">
                <div className="p-2.5 border border-slate-300 rounded-lg bg-slate-50/70">
                  <div className="text-[9px] font-bold uppercase text-slate-600">Subtotal Insumos</div>
                  <div className="text-xs font-black text-slate-900 mt-0.5">
                    USD {Math.round(fichaData.totalInsumos).toLocaleString('es-AR')} (${Math.round(fichaData.totalInsumos * tcDolar).toLocaleString('es-AR')} ARS)
                  </div>
                  <div className="text-[9.5px] text-slate-600">
                    USD {Number(fichaData.insumosHa || 0).toLocaleString('es-AR', { maximumFractionDigits: 1 })}/ha (${Math.round((fichaData.insumosHa || 0) * tcDolar).toLocaleString('es-AR')}/ha)
                  </div>
                </div>
                <div className="p-2.5 border border-slate-300 rounded-lg bg-slate-50/70">
                  <div className="text-[9px] font-bold uppercase text-slate-600">Subtotal Labores</div>
                  <div className="text-xs font-black text-slate-900 mt-0.5">
                    USD {Math.round(fichaData.totalLaboreos).toLocaleString('es-AR')} (${Math.round(fichaData.totalLaboreos * tcDolar).toLocaleString('es-AR')} ARS)
                  </div>
                  <div className="text-[9.5px] text-slate-600">
                    USD {Number(fichaData.laboreosHa || 0).toLocaleString('es-AR', { maximumFractionDigits: 1 })}/ha (${Math.round((fichaData.laboreosHa || 0) * tcDolar).toLocaleString('es-AR')}/ha)
                  </div>
                </div>
                <div className="p-2.5 border-2 border-slate-900 rounded-lg bg-white">
                  <div className="text-[9px] font-black uppercase text-emerald-900">
                    TOTAL INVERSIÓN DE LA ORDEN
                  </div>
                  <div className="text-sm font-black text-slate-950 mt-0.5">
                    USD {Math.round(fichaData.totalInvertido).toLocaleString('es-AR')} · ${Math.round(fichaData.totalInvertido * tcDolar).toLocaleString('es-AR')} ARS
                  </div>
                  <div className="text-[9.5px] font-bold text-slate-700">
                    USD {Number(fichaData.totalHa || 0).toLocaleString('es-AR', { maximumFractionDigits: 1 })}/ha (${Math.round((fichaData.totalHa || 0) * tcDolar).toLocaleString('es-AR')} ARS/ha)
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Pie de Documento: Notas de Campo limpias + Firma/Control */}
          {fichaData.notas && (
            <div className="p-2.5 border border-slate-300 rounded-lg mb-4">
              <div className="text-[9.5px] font-bold uppercase text-slate-600">Notas de Campo</div>
              <div className="text-[10.5px] mt-0.5 whitespace-pre-line">{fichaData.notas}</div>
            </div>
          )}

          <div className="pt-5 mt-4 border-t border-slate-300 grid grid-cols-2 gap-8 text-[10px] text-slate-600">
            <div className="text-center">
              <div className="border-b border-slate-400 mb-1 h-5" />
              <div className="font-bold">Responsable de Campo / Contratista</div>
            </div>
            <div className="text-center">
              <div className="border-b border-slate-400 mb-1 h-5" />
              <div className="font-bold">V°B° Administración — Estancia San José</div>
            </div>
          </div>
        </div>
      )}

      {/* BARRA FLOTANTE DESACTIVADA (reemplazada por sub-pestaña dedicada Impacto & Retorno) */}
      {false && impactoConsolidado.count > 0 && (
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-40 print:hidden max-w-[95vw]">
          <div className="bg-slate-900 text-white rounded-2xl px-4 py-2.5 shadow-2xl border border-emerald-500/30 flex flex-wrap items-center gap-3">
            <div className="text-xs font-bold tabular-nums">
              <span className="text-emerald-300 font-black">
                {impactoConsolidado.count} {impactoConsolidado.count === 1 ? 'siembra seleccionada' : 'siembras seleccionadas'}
              </span>
              <span className="text-slate-400 mx-1.5">·</span>
              <span>{impactoConsolidado.totalHa.toLocaleString('es-AR', { maximumFractionDigits: 1 })} ha totales</span>
              {showMoney && (
                <>
                  <span className="text-slate-400 mx-1.5">·</span>
                  <span className="text-amber-300 font-black">
                    USD {Math.round(impactoConsolidado.totalUsd).toLocaleString('es-AR')} invertidos
                  </span>
                </>
              )}
            </div>
            <div className="flex items-center gap-2 ml-auto">
              <button
                type="button"
                onClick={() => setShowImpactoModal(true)}
                className="px-3.5 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-black transition cursor-pointer whitespace-nowrap"
              >
                Ver Impacto
              </button>
              <button
                type="button"
                onClick={() => setSelectedSiembraIds([])}
                className="px-2.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-slate-200 text-xs font-bold transition cursor-pointer"
              >
                Limpiar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: IMPACTO DE INVERSIÓN EN HACIENDA Y TERRENO */}
      {showImpactoModal && (
        <div
          className="fixed inset-0 z-[1150] bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto animate-in fade-in duration-150"
          onClick={() => setShowImpactoModal(false)}
        >
          <div
            className="bg-white rounded-2xl max-w-3xl w-full shadow-2xl border border-slate-200 overflow-hidden my-auto flex flex-col max-h-[92vh]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 bg-slate-900 text-white flex items-start justify-between gap-3 shrink-0">
              <div>
                <div className="text-[10px] font-extrabold uppercase tracking-wider text-emerald-300">
                  Análisis Consolidado · {impactoConsolidado.count} {impactoConsolidado.count === 1 ? 'lote' : 'lotes'}
                </div>
                <h3 className="text-base sm:text-lg font-black mt-0.5">
                  Impacto de Inversión en Hacienda y Terreno
                </h3>
                <p className="text-[11px] text-slate-300 mt-0.5">
                  {impactoConsolidado.items.map((x) => x.cultivo_variedad).join(' + ')} ·{' '}
                  {impactoConsolidado.totalHa.toLocaleString('es-AR', { maximumFractionDigits: 1 })} ha totales
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowImpactoModal(false)}
                className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-5 text-xs">
              {/* BLOQUE 1: INVERSIÓN & EQUIVALENTE EN CARNE */}
              {showMoney && (
                <div className="p-4 rounded-2xl bg-emerald-50/70 border border-emerald-200/80 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-[11px] font-black uppercase tracking-wider text-emerald-900">
                      1. Inversión & Equivalente en Carne (MAG)
                    </h4>
                    <div className="inline-flex items-center gap-1 bg-white border border-emerald-200 rounded-lg p-0.5">
                      {[
                        { id: 'ternero', label: 'Ternero' },
                        { id: 'vaca', label: 'Vaca' },
                        { id: 'vaquillona', label: 'Vaquillona' },
                      ].map((cat) => (
                        <button
                          key={cat.id}
                          type="button"
                          onClick={() => setImpactoCatCarne(cat.id)}
                          className={`px-2 py-0.5 rounded-md text-[10px] font-bold transition cursor-pointer ${
                            impactoCatCarne === cat.id
                              ? 'bg-emerald-800 text-white'
                              : 'text-slate-600 hover:bg-slate-100'
                          }`}
                        >
                          {cat.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="p-3 rounded-xl bg-white border border-emerald-200">
                      <div className="text-[10px] font-bold uppercase text-slate-500">Total Invertido</div>
                      <div className="text-xl font-black text-emerald-950 tabular-nums mt-0.5">
                        USD {Math.round(impactoConsolidado.totalUsd).toLocaleString('es-AR')}
                      </div>
                      <div className="text-[11px] text-slate-600 font-semibold tabular-nums">
                        ${impactoConsolidado.totalArs.toLocaleString('es-AR')} ARS · USD {Math.round(impactoConsolidado.usdHa).toLocaleString('es-AR')}/ha
                      </div>
                    </div>

                    <div className="p-3 rounded-xl bg-white border border-emerald-200">
                      <div className="text-[10px] font-bold uppercase text-slate-500">
                        Equivalente en Carne ({impactoConsolidado.catRef.label})
                      </div>
                      <div className="text-xl font-black text-slate-900 tabular-nums mt-0.5">
                        {impactoConsolidado.kgCarneEquiv.toLocaleString('es-AR')} kg
                      </div>
                      <div className="text-[11px] text-emerald-800 font-bold tabular-nums">
                        ≈ {impactoConsolidado.cabEquiv.toLocaleString('es-AR')} cab. ({impactoConsolidado.catRef.pesoCab} kg · ${impactoConsolidado.catRef.precioKg.toLocaleString('es-AR')}/kg)
                      </div>
                    </div>

                    <div className="p-3 rounded-xl bg-white border border-emerald-200">
                      <div className="text-[10px] font-bold uppercase text-slate-500">Campaña vs. Plurianual</div>
                      <div className="text-[11px] text-slate-700 font-semibold mt-1 space-y-0.5 tabular-nums">
                        <div>
                          Campaña (1 año): <strong className="text-slate-950">USD {Math.round(impactoConsolidado.gastoCampanaUsd).toLocaleString('es-AR')}</strong>
                        </div>
                        <div>
                          Plurianual ({impactoParams.anosAmortizacion}a):{' '}
                          <strong className="text-emerald-900">USD {Math.round(impactoConsolidado.inversionPlurianualUsd).toLocaleString('es-AR')}</strong>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* BLOQUE 2: IMPACTO EN HACIENDA (ESTIMACIÓN EDITABLE) */}
              <div className="p-4 rounded-2xl bg-sky-50/70 border border-sky-200/80 space-y-3">
                <h4 className="text-[11px] font-black uppercase tracking-wider text-sky-900">
                  2. Impacto en Hacienda (Estimación Productiva)
                </h4>
                <div className="grid grid-cols-3 gap-2.5">
                  <div>
                    <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">
                      Rinde (kg MS/ha)
                    </label>
                    <input
                      type="number"
                      value={impactoParams.rindeKgHa}
                      onChange={(e) => setImpactoParams({ ...impactoParams, rindeKgHa: e.target.value })}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-sky-200 bg-white font-bold text-slate-900 tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">
                      Consumo (kg/cab/día)
                    </label>
                    <input
                      type="number"
                      step="0.5"
                      value={impactoParams.consumoKgDia}
                      onChange={(e) => setImpactoParams({ ...impactoParams, consumoKgDia: e.target.value })}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-sky-200 bg-white font-bold text-slate-900 tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">
                      Carga Obj. (EV/ha)
                    </label>
                    <input
                      type="number"
                      step="0.1"
                      value={impactoParams.cargaEvHa}
                      onChange={(e) => setImpactoParams({ ...impactoParams, cargaEvHa: e.target.value })}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-sky-200 bg-white font-bold text-slate-900 tabular-nums"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="p-3 rounded-xl bg-white border border-sky-200">
                    <div className="text-[10px] font-bold uppercase text-slate-500">Producción Total Est.</div>
                    <div className="text-lg font-black text-sky-950 tabular-nums mt-0.5">
                      {impactoConsolidado.produccionTotalKg.toLocaleString('es-AR')} kg MS
                    </div>
                  </div>
                  <div className="p-3 rounded-xl bg-white border border-sky-200">
                    <div className="text-[10px] font-bold uppercase text-slate-500">Animales Sostenidos</div>
                    <div className="text-lg font-black text-sky-950 tabular-nums mt-0.5">
                      {impactoConsolidado.animalesSostenidos.toLocaleString('es-AR')} EV
                    </div>
                  </div>
                  <div className="p-3 rounded-xl bg-white border border-sky-200">
                    <div className="text-[10px] font-bold uppercase text-slate-500">Días de Comida / Pastoreo</div>
                    <div className="text-lg font-black text-sky-950 tabular-nums mt-0.5">
                      {impactoConsolidado.diasComidaEst} días
                    </div>
                  </div>
                </div>
              </div>

              {/* BLOQUE 3: IMPACTO EN TERRENO */}
              <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
                <h4 className="text-[11px] font-black uppercase tracking-wider text-slate-700">
                  3. Impacto en Terreno & Cobertura
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="p-3 rounded-xl bg-white border border-slate-200">
                    <div className="text-[10px] font-bold uppercase text-slate-500">Superficie Mejorada</div>
                    <div className="text-lg font-black text-slate-950 tabular-nums mt-0.5">
                      {impactoConsolidado.totalHa.toLocaleString('es-AR', { maximumFractionDigits: 1 })} ha
                    </div>
                  </div>
                  <div className="p-3 rounded-xl bg-white border border-slate-200">
                    <div className="text-[10px] font-bold uppercase text-slate-500">Sobre Meta Trabajable</div>
                    <div className="text-lg font-black text-emerald-900 tabular-nums mt-0.5">
                      {impactoConsolidado.pctMeta}% <span className="text-xs font-semibold text-slate-500">de {impactoConsolidado.metaHa} ha</span>
                    </div>
                  </div>
                  <div className="p-3 rounded-xl bg-white border border-slate-200">
                    <div className="text-[10px] font-bold uppercase text-slate-500">Sobre Campo Total GIS</div>
                    <div className="text-lg font-black text-slate-900 tabular-nums mt-0.5">
                      {impactoConsolidado.pctCampo}% <span className="text-xs font-semibold text-slate-500">de {impactoConsolidado.supCampoTotal.toLocaleString('es-AR', { maximumFractionDigits: 1 })} ha</span>
                    </div>
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {impactoConsolidado.potrerosInvolucrados.map((p) => (
                    <span
                      key={p.numero}
                      className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-[11px] font-bold text-slate-800 tabular-nums"
                    >
                      Potrero {p.numero} · {p.ha.toLocaleString('es-AR', { maximumFractionDigits: 1 })} ha
                    </span>
                  ))}
                </div>
              </div>
            </div>

            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex justify-end shrink-0">
              <button
                type="button"
                onClick={() => setShowImpactoModal(false)}
                className="px-4 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer"
              >
                Cerrar
              </button>
            </div>
          </div>
        </div>
      )}

      <PasteSiembraGeminiModal
        open={showPasteGeminiModal}
        onClose={() => setShowPasteGeminiModal(false)}
        potreros={potreros}
        dolarRef={dolarRef}
        onApplyParsed={handleApplyPasteGemini}
        notify={notify}
      />
    </>
  );
}
