import React, { useState, useMemo, useEffect, useCallback } from 'react';
import { jsPDF } from 'jspdf';
import CapitalizacionParteMensualView from './CapitalizacionParteMensualView';
import {
  BarChart3,
  TrendingUp,
  TrendingDown,
  Layers,
  Tags,
  Droplets,
  CloudRain,
  Fuel,
  DollarSign,
  FileDown,
  Sparkles,
  Bot,
  Send,
  RefreshCw,
  Clock,
  ShieldCheck,
  CheckCircle2,
  AlertTriangle,
  ArrowRight,
  HelpCircle,
  Award,
  Calendar,
  X,
  Scale,
  Percent,
  Tractor,
  Syringe,
  Users,
  Building2,
  Wheat,
  Sprout,
  Check,
  SlidersHorizontal,
  Info,
  Activity,
  Filter,
  Search,
  ArrowUpRight,
  ArrowDownRight,
  Baby,
  Skull,
  Truck,
  History,
  PieChart,
  ChevronRight,
  ChevronDown,
  FileText,
  FileSpreadsheet,
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import SimuladorEscenariosPanel from './SimuladorEscenariosPanel.jsx';
import CopilotoEjecutivoChat from './CopilotoEjecutivoChat.jsx';
import CostosMargenesPanel from './CostosMargenesPanel.jsx';
import {
  formatFechaAR,
  getCampanaProductiva,
  getCampanaDateRange,
  getNextCampana,
  itemBelongsToCampana,
} from '../utils/dateHelper';
import {
  DEFAULT_DOLAR_VENTA,
  resolveDolarVenta,
  getGastoUsd,
  getSiembraCostoUsd,
  calcularMetricasVentas,
  calcularPuntoEquilibrioGanadero,
  getMagPricesUSD,
  valuarRodeo,
} from '../utils/valuationEngine';
import {
  getSanJoseLogoDataUrl,
  drawSanJosePdfHeader,
  drawSanJoseSignatureFooter,
} from '../utils/pdfHelper';
import {
  exportarDictamenEcoPDF,
  exportarReporteEjecutivoEcoPDF,
} from '../utils/pdfTheme.js';
import {
  callGeminiApi,
  formatGeminiErrorMessage,
  auditarEsfuerzosInteranuales,
  generarAuditoriaEsfuerzosFallback,
} from '../lib/geminiService';
import {
  generarReportePdfAuditoriaCaravanas,
  generarExcelMultiHojaCaravanas,
} from '../utils/reporteCaravanasSenasa.js';
import CondicionCorporalStars from './CondicionCorporalStars';

const PRESET_QUERIES = [
  {
    id: 'suplementacion',
    label: 'Suplementación destete precoz vs. CC',
    query:
      'Evaluar conveniencia técnica y económica de aplicar destete precoz y suplementación estratégica en los rodeos con Condición Corporal menor a 2.5 estrellas para asegurar el próximo entore.',
  },
  {
    id: 'rotacion_sequia',
    label: 'Rotación en bajos dulces ante seca',
    query:
      'Planificar la rotación forrajera de los próximos 45 días considerando potreros con mayor descanso acumulado y las aguadas operativas.',
  },
  {
    id: 'venta_cut',
    label: 'Venta de vacas CUT vs. engorde al frente',
    query:
      'Analizar margen neto de vender vacas CUT ahora en remate feria vs. llevarlas a potreros del frente para engorde final hasta otoño.',
  },
];

export default function InformesEjecutivosView({
  appMode = 'admin',
  potreros = [],
  rodeos = [],
  animales = [],
  cajasCaravanas = [],
  movimientosHacienda = [],
  gastos = [],
  gastosCampo = [],
  ventas = [],
  ventasHacienda = [],
  ingresos = [],
  laboresSiembras = [],
  registrosLluvias = [],
  registrosLluvia = [],
  lluvias = [],
  despachosGasoil = [],
  movimientosInsumos = [],
  maquinaria = [],
  tareas = [],
  eventosSanitarios = [],
  fechaOperacion,
  dolarRef = DEFAULT_DOLAR_VENTA,
  preciosHacienda = null,
  campanaGlobal = '2026/2027',
  onChangeCampanaGlobal,
  onOpenMesaIA,
  onRefresh,
  notify,
  navContext = null,
  onClearNavContext = () => {},
}) {
  const tc = resolveDolarVenta(dolarRef);
  const [showCierreEjercicioModal, setShowCierreEjercicioModal] = useState(false);
  const [cierreArchivarAnuales, setCierreArchivarAnuales] = useState(true);
  const [cerrandoEjercicio, setCerrandoEjercicio] = useState(false);
  const [sharedCopilotMessages, setSharedCopilotMessages] = useState([]);
  const [liveSimuladorContext, setLiveSimuladorContext] = useState(null);

  // Control de Solapa Activa de Informes
  const [activeSubTab, setActiveSubTab] = useState(() => {
    if (navContext?.section === 'dinamica_stock') return 'dinamica_stock';
    if (navContext?.section === 'costos') return 'costos_eficiencia';
    if (navContext?.section === 'ia') return 'mesa_ia';
    return 'dinamica_stock';
  });

  const [showReporteCaravanasMenu, setShowReporteCaravanasMenu] = useState(false);

  useEffect(() => {
    if (navContext?.section) {
      if (navContext.section === 'dinamica_stock') setActiveSubTab('dinamica_stock');
      else if (navContext.section === 'costos') setActiveSubTab('costos_eficiencia');
      else if (navContext.section === 'ia') setActiveSubTab('mesa_ia');
      onClearNavContext?.();
    }
  }, [navContext, onClearNavContext]);

  // Carga de Snapshots Históricos para comparación Entre Cortes de Planilla
  const [snapshotsHacienda, setSnapshotsHacienda] = useState([]);
  const [loadingSnapshots, setLoadingSnapshots] = useState(false);

  useEffect(() => {
    let isMounted = true;
    async function fetchSnapshots() {
      setLoadingSnapshots(true);
      try {
        const { data, error } = await supabase
          .from('planillas_hacienda_snapshots')
          .select('*')
          .order('fecha_corte', { ascending: false })
          .limit(50);
        if (!error && data && isMounted) {
          setSnapshotsHacienda(data);
          if (data.length > 1 && !corteDesdeId) {
            setCorteDesdeId(String(data[1].id));
          } else if (data.length === 1 && !corteDesdeId) {
            setCorteDesdeId(String(data[0].id));
          }
        }
      } catch (err) {
        console.warn('Error al cargar planillas_hacienda_snapshots en Informes:', err);
      } finally {
        if (isMounted) setLoadingSnapshots(false);
      }
    }
    fetchSnapshots();
    return () => {
      isMounted = false;
    };
  }, []);

  // Estados del Tablero Dinámica de Stock
  const [periodoStock, setPeriodoStock] = useState('30d'); // '7d' | '30d' | '90d' | 'cortes' | 'personalizado'
  const [customDesde, setCustomDesde] = useState(() => {
    const base = fechaOperacion ? new Date(fechaOperacion + 'T12:00:00') : new Date();
    const d = new Date(base.getTime() - 30 * 86400000);
    return d.toISOString().slice(0, 10);
  });
  const [customHasta, setCustomHasta] = useState(
    () => fechaOperacion || new Date().toISOString().slice(0, 10)
  );
  const [showFiltrosEficiencia, setShowFiltrosEficiencia] = useState(false);
  const [corteDesdeId, setCorteDesdeId] = useState('');
  const [corteHastaId, setCorteHastaId] = useState('ACTUAL');
  const [filtroTipoTablaStock, setFiltroTipoTablaStock] = useState('TODOS');
  const [busquedaTablaStock, setBusquedaTablaStock] = useState('');

  // Total de cabezas actuales en el rodeo
  const totalCabezasActuales = useMemo(() => {
    return (rodeos || []).reduce((acc, r) => {
      return (
        acc +
        (Number(r.vacas) || 0) +
        (Number(r.terneros) || 0) +
        (Number(r.terneros_m) || 0) +
        (Number(r.terneros_h) || 0) +
        (Number(r.toros_padres) || 0) +
        (Number(r.toritos) || 0) +
        (Number(r.vacas_cut) || 0) +
        (Number(r.vaquillonas_reposicion) || 0)
      );
    }, 0);
  }, [rodeos]);

  // Rango de fechas para Dinámica de Stock
  const rangoStock = useMemo(() => {
    const refDate = fechaOperacion ? new Date(fechaOperacion + 'T23:59:59') : new Date();

    if (periodoStock === 'cortes' && snapshotsHacienda.length > 0) {
      const snapDesde =
        snapshotsHacienda.find((s) => String(s.id) === String(corteDesdeId)) ||
        snapshotsHacienda[snapshotsHacienda.length - 1];
      const snapHasta =
        corteHastaId === 'ACTUAL'
          ? null
          : snapshotsHacienda.find((s) => String(s.id) === String(corteHastaId));
      const desde = snapDesde ? new Date(snapDesde.fecha_corte) : new Date(refDate.getTime() - 30 * 86400000);
      const hasta = snapHasta ? new Date(snapHasta.fecha_corte) : refDate;
      const stockIni = snapDesde ? Number(snapDesde.total_cabezas) : null;
      const stockFin = snapHasta ? Number(snapHasta.total_cabezas) : totalCabezasActuales;

      return {
        desde,
        hasta,
        stockIni,
        stockFin,
        label: `Entre Cortes: ${snapDesde ? formatFechaAR(snapDesde.fecha_corte) : 'Inicio'} → ${
          snapHasta ? formatFechaAR(snapHasta.fecha_corte) : 'Actual'
        }`,
      };
    }

    if (periodoStock === 'personalizado') {
      const dStr = customDesde || new Date(refDate.getTime() - 30 * 86400000).toISOString().slice(0, 10);
      const hStr = customHasta || refDate.toISOString().slice(0, 10);
      const desde = new Date(dStr + 'T00:00:00');
      const hasta = new Date(hStr + 'T23:59:59');
      return {
        desde: isNaN(desde.getTime()) ? new Date(refDate.getTime() - 30 * 86400000) : desde,
        hasta: isNaN(hasta.getTime()) ? refDate : hasta,
        stockIni: null,
        stockFin: totalCabezasActuales,
        label: `Personalizado: ${formatFechaAR(dStr)} → ${formatFechaAR(hStr)}`,
      };
    }

    let dias = 30;
    let label = 'Últimos 30 días';
    if (periodoStock === '7d') {
      dias = 7;
      label = 'Últimos 7 días';
    } else if (periodoStock === '90d') {
      dias = 90;
      label = 'Últimos 90 días';
    }

    const desde = new Date(refDate.getTime() - dias * 86400000);
    const hasta = refDate;
    return {
      desde,
      hasta,
      stockIni: null,
      stockFin: totalCabezasActuales,
      label,
    };
  }, [periodoStock, customDesde, customHasta, fechaOperacion, snapshotsHacienda, corteDesdeId, corteHastaId, totalCabezasActuales]);

  // Cálculos consolidados para el Tablero de Dinámica de Stock
  const dinamicaStockData = useMemo(() => {
    const tsDesde = rangoStock.desde.getTime();
    const tsHasta = rangoStock.hasta.getTime();

    const getMovTs = (m) => {
      const f = m.fecha || m.fecha_movimiento || m.created_at;
      if (!f) return 0;
      const clean = String(f).trim();
      if (clean.includes('T')) return new Date(clean).getTime();
      return new Date(clean + 'T12:00:00').getTime();
    };

    const movsEnPeriodo = (movimientosHacienda || []).filter((m) => {
      const ts = getMovTs(m);
      if (!ts || isNaN(ts)) return false;
      return ts >= tsDesde && ts <= tsHasta + 86400000;
    });

    let totalAltas = 0;
    let totalNacimientos = 0;
    let totalBajas = 0;
    let totalVentas = 0;
    let totalInternos = 0;

    const nacimientosPorRodeo = {};
    const bajasPorCategoria = {};
    const bajasPorMotivo = {};
    const ventasPorRodeo = {};

    movsEnPeriodo.forEach((m) => {
      const tipo = (m.tipo_movimiento || '').toLowerCase();
      const cab = Number(m.cantidad_cabezas) || 0;
      const rodeo = m.rodeo_nombre || 'Sin rodeo asignado';
      const cat = m.categoria_afectada || 'General';
      const motivo = m.motivo_observaciones || m.observaciones || 'No especificado';

      if (tipo.includes('nacimiento')) {
        totalNacimientos += cab;
        totalAltas += cab;
        nacimientosPorRodeo[rodeo] = (nacimientosPorRodeo[rodeo] || 0) + cab;
      } else if (tipo.includes('ingreso') || tipo.includes('compra') || tipo.includes('alta')) {
        totalAltas += cab;
      } else if (
        tipo.includes('mortandad') ||
        tipo.includes('baja') ||
        tipo.includes('muert') ||
        tipo.includes('consumo')
      ) {
        totalBajas += cab;
        bajasPorCategoria[cat] = (bajasPorCategoria[cat] || 0) + cab;
        const motivoCorto = motivo.slice(0, 35);
        bajasPorMotivo[motivoCorto] = (bajasPorMotivo[motivoCorto] || 0) + cab;
      } else if (tipo.includes('venta') || tipo.includes('salida') || tipo.includes('remisi')) {
        totalVentas += cab;
        ventasPorRodeo[rodeo] = (ventasPorRodeo[rodeo] || 0) + cab;
      } else {
        totalInternos += cab;
      }
    });

    const variacionNeta = totalAltas - totalBajas - totalVentas;
    const stockInicial =
      rangoStock.stockIni != null ? rangoStock.stockIni : totalCabezasActuales - variacionNeta;
    const stockFinal =
      rangoStock.stockFin != null ? rangoStock.stockFin : totalCabezasActuales;
    const deltaReal = stockFinal - stockInicial;
    const pctVariacion =
      stockInicial > 0 ? ((deltaReal / stockInicial) * 100).toFixed(1) : '0.0';
    const tasaMortandad =
      stockInicial > 0 ? ((totalBajas / stockInicial) * 100).toFixed(2) : '0.00';

    // Gráfico de Barras y Resumen Temporal: incluir TODOS los meses del rango y Stock Total al cierre
    const mesesCortos = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
    const spanDays = Math.max(1, Math.round((tsHasta - tsDesde) / 86400000));
    const useMonthlyBuckets = periodoStock === '90d' || (periodoStock === 'cortes' && spanDays > 45);
    const rawBuckets = [];

    if (useMonthlyBuckets) {
      const startMonth = new Date(rangoStock.desde.getFullYear(), rangoStock.desde.getMonth(), 1);
      const endMonth = new Date(rangoStock.hasta.getFullYear(), rangoStock.hasta.getMonth(), 1);
      let cursor = new Date(startMonth);
      let idx = 0;
      while (cursor <= endMonth && idx < 24) {
        const y = cursor.getFullYear();
        const m = cursor.getMonth();
        const mStart = new Date(y, m, 1, 0, 0, 0, 0).getTime();
        const mEnd = new Date(y, m + 1, 0, 23, 59, 59, 999).getTime();
        rawBuckets.push({
          id: `mes-${y}-${m}`,
          label: `${mesesCortos[m]} ${y}`,
          shortLabel: mesesCortos[m],
          start: Math.max(mStart, tsDesde),
          end: Math.min(mEnd, tsHasta + 86400000),
        });
        cursor = new Date(y, m + 1, 1);
        idx++;
      }
    } else {
      const numBuckets = periodoStock === '7d' ? 7 : 4;
      const bucketDuration = (tsHasta - tsDesde) / numBuckets;
      for (let i = 0; i < numBuckets; i++) {
        const bStart = tsDesde + i * bucketDuration;
        const bEnd = bStart + bucketDuration;
        const bDateStart = new Date(bStart);
        const label =
          periodoStock === '7d'
            ? `${bDateStart.getDate()}/${bDateStart.getMonth() + 1}`
            : `Sem ${i + 1} (${bDateStart.getDate()}/${bDateStart.getMonth() + 1})`;
        rawBuckets.push({
          id: `bucket-${i}`,
          label,
          shortLabel: label,
          start: bStart,
          end: i === numBuckets - 1 ? bEnd + 86400000 : bEnd,
        });
      }
    }

    let runningStock = stockInicial;
    const buckets = rawBuckets.map((rb, idx) => {
      let bAltas = 0;
      let bBajas = 0;
      let bVentas = 0;

      movsEnPeriodo.forEach((m) => {
        const ts = getMovTs(m);
        const inRange =
          idx === rawBuckets.length - 1
            ? ts >= rb.start && ts <= rb.end
            : ts >= rb.start && ts < rb.end;
        if (inRange) {
          const tipo = (m.tipo_movimiento || '').toLowerCase();
          const cab = Number(m.cantidad_cabezas) || 0;
          if (
            tipo.includes('nacimiento') ||
            tipo.includes('ingreso') ||
            tipo.includes('compra') ||
            tipo.includes('alta')
          ) {
            bAltas += cab;
          } else if (
            tipo.includes('mortandad') ||
            tipo.includes('baja') ||
            tipo.includes('muert') ||
            tipo.includes('consumo')
          ) {
            bBajas += cab;
          } else if (tipo.includes('venta') || tipo.includes('salida') || tipo.includes('remisi')) {
            bVentas += cab;
          }
        }
      });

      const bEgresos = bBajas + bVentas;
      const bNeto = bAltas - bEgresos;
      const bStockIni = runningStock;
      const bStockFin = idx === rawBuckets.length - 1 ? stockFinal : bStockIni + bNeto;
      runningStock = bStockFin;

      return {
        id: rb.id,
        label: rb.label,
        shortLabel: rb.shortLabel,
        altas: bAltas,
        bajas: bBajas,
        ventas: bVentas,
        egresos: bEgresos,
        neto: bNeto,
        stockInicial: bStockIni,
        stockFinal: bStockFin,
      };
    });

    const maxBucketVal = Math.max(...buckets.map((b) => Math.max(b.altas, b.egresos)), 5);

    return {
      movsEnPeriodo,
      totalAltas,
      totalNacimientos,
      totalBajas,
      totalVentas,
      totalInternos,
      nacimientosPorRodeo,
      bajasPorCategoria,
      bajasPorMotivo,
      ventasPorRodeo,
      stockInicial,
      stockFinal,
      deltaReal,
      pctVariacion,
      tasaMortandad,
      buckets,
      maxBucketVal,
    };
  }, [rangoStock, movimientosHacienda, totalCabezasActuales, periodoStock]);

  // Lista filtrada de eventos de movimientos/bajas para la tabla
  const eventosStockFiltrados = useMemo(() => {
    return dinamicaStockData.movsEnPeriodo.filter((m) => {
      const tipo = (m.tipo_movimiento || '').toLowerCase();
      if (
        filtroTipoTablaStock === 'NACIMIENTO' &&
        !tipo.includes('nacimiento') &&
        !tipo.includes('alta') &&
        !tipo.includes('ingreso')
      )
        return false;
      if (
        filtroTipoTablaStock === 'BAJA' &&
        !tipo.includes('mortandad') &&
        !tipo.includes('baja') &&
        !tipo.includes('muert') &&
        !tipo.includes('consumo')
      )
        return false;
      if (
        filtroTipoTablaStock === 'VENTA' &&
        !tipo.includes('venta') &&
        !tipo.includes('salida') &&
        !tipo.includes('remisi')
      )
        return false;
      if (
        filtroTipoTablaStock === 'INTERNO' &&
        !tipo.includes('potrero') &&
        !tipo.includes('cambio') &&
        !tipo.includes('apart') &&
        !tipo.includes('fusi')
      )
        return false;

      if (busquedaTablaStock.trim()) {
        const q = busquedaTablaStock.toLowerCase();
        const str = `${m.rodeo_nombre || ''} ${m.categoria_afectada || ''} ${m.tipo_movimiento || ''} ${
          m.motivo_observaciones || ''
        } ${m.observaciones || ''}`.toLowerCase();
        if (!str.includes(q)) return false;
      }
      return true;
    });
  }, [dinamicaStockData.movsEnPeriodo, filtroTipoTablaStock, busquedaTablaStock]);

  // Normalización segura de colecciones para evitar ReferenceError o nombres alternativos
  const effectiveGastos = useMemo(() => {
    return Array.isArray(gastos) && gastos.length > 0
      ? gastos
      : Array.isArray(gastosCampo)
      ? gastosCampo
      : [];
  }, [gastos, gastosCampo]);

  const effectiveVentas = useMemo(() => {
    return Array.isArray(ventas) && ventas.length > 0
      ? ventas
      : Array.isArray(ventasHacienda) && ventasHacienda.length > 0
      ? ventasHacienda
      : Array.isArray(ingresos)
      ? ingresos
      : [];
  }, [ventas, ventasHacienda, ingresos]);

  const effectiveLluvias = useMemo(() => {
    return Array.isArray(registrosLluvias) && registrosLluvias.length > 0
      ? registrosLluvias
      : Array.isArray(registrosLluvia) && registrosLluvia.length > 0
      ? registrosLluvia
      : Array.isArray(lluvias)
      ? lluvias
      : [];
  }, [registrosLluvias, registrosLluvia, lluvias]);

  const effectiveGasoil = useMemo(() => {
    const list = [];
    if (Array.isArray(despachosGasoil)) {
      list.push(...despachosGasoil);
    }
    if (Array.isArray(movimientosInsumos)) {
      movimientosInsumos.forEach((m) => {
        const cat = (m.categoria || '').toLowerCase();
        const nom = (m.insumo_nombre || m.nombre || '').toLowerCase();
        const tipo = (m.tipo_movimiento || m.tipo || '').toLowerCase();
        if (
          (cat.includes('combust') || nom.includes('gasoil')) &&
          (tipo.includes('egreso') || tipo.includes('consumo') || tipo.includes('despacho'))
        ) {
          list.push(m);
        }
      });
    }
    return list;
  }, [despachosGasoil, movimientosInsumos]);

  // Estados para la Mesa de Decisiones IA
  const [iaQuery, setIaQuery] = useState('');
  const [consultandoIA, setConsultandoIA] = useState(false);
  const [iaDossier, setIaDossier] = useState(null);
  const [exportingPdf, setExportingPdf] = useState(false);

  // =========================================================================
  // TABLERO DE EFICIENCIA GANADERA & COSTO OPERATIVO UNITARIO (100% AUTOMÁTICO)
  // =========================================================================
  const HA_UTILES_SAN_JOSE = 1653;
  const [campanaEficiencia, setCampanaEficiencia] = useState(
    campanaGlobal && campanaGlobal !== 'TODAS' ? campanaGlobal : '2026/2027'
  );
  const [fechaDesdeInformes, setFechaDesdeInformes] = useState('');
  const [fechaHastaInformes, setFechaHastaInformes] = useState('');
  useEffect(() => {
    if (campanaGlobal && campanaGlobal !== 'TODAS') {
      setCampanaEficiencia(campanaGlobal);
    }
  }, [campanaGlobal]);
  const [incluirInfraestructuraMayor, setIncluirInfraestructuraMayor] = useState(false);
  const [auditoriaIaLoading, setAuditoriaIaLoading] = useState(false);
  const [auditoriaIaResult, setAuditoriaIaResult] = useState(null);

  // Campaña comparativa anterior
  const campanaAnterior = useMemo(() => {
    const yStart = parseInt(String(campanaEficiencia || '2026/2027').split('/')[0], 10);
    if (!Number.isNaN(yStart)) return `${yStart - 1}/${yStart}`;
    return '2025/2026';
  }, [campanaEficiencia]);

  // Helper central basado en Ejercicio Productivo y Contable (01/09 al 31/08) + Rango Desde/Hasta opcional
  const matchCampana = useCallback(
    (item, targetCampana) => {
      if (!itemBelongsToCampana(item, targetCampana)) return false;
      if (targetCampana === campanaEficiencia && (fechaDesdeInformes || fechaHastaInformes)) {
        const rawDate = item?.fecha || item?.fecha_siembra || item?.fecha_emision || item?.created_at || '';
        const iso = String(rawDate).slice(0, 10);
        if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) {
          if (fechaDesdeInformes && iso < fechaDesdeInformes) return false;
          if (fechaHastaInformes && iso > fechaHastaInformes) return false;
        }
      }
      return true;
    },
    [campanaEficiencia, fechaDesdeInformes, fechaHastaInformes]
  );

  // Ventas y liquidaciones de hacienda reales por campaña (Fuente Única: valuationEngine.js)
  const ventasCampanaActual = useMemo(() => {
    return effectiveVentas.filter((v) => matchCampana(v, campanaEficiencia));
  }, [effectiveVentas, campanaEficiencia, matchCampana]);

  const statsVentasActual = useMemo(() => {
    const met = calcularMetricasVentas(ventasCampanaActual, tc);
    return {
      totalKg: met.kilosTotales,
      totalCabezas: met.cabezasTotales,
      kgPromedioCabeza: met.kgPromedioCabeza,
      totalUsd: met.ingresosNetosUsd,
      precioPromedioKg: met.precioPromedioPonderadoUsdKg,
      count: met.cantidadLiquidaciones,
    };
  }, [ventasCampanaActual, tc]);

  const ventasCampanaAnterior = useMemo(() => {
    return effectiveVentas.filter((v) => matchCampana(v, campanaAnterior));
  }, [effectiveVentas, campanaAnterior, matchCampana]);

  const statsVentasAnterior = useMemo(() => {
    const met = calcularMetricasVentas(ventasCampanaAnterior, tc);
    return {
      totalKg: met.kilosTotales,
      totalUsd: met.ingresosNetosUsd,
      precioPromedioKg: met.precioPromedioPonderadoUsdKg,
      count: met.cantidadLiquidaciones,
    };
  }, [ventasCampanaAnterior, tc]);

  useEffect(() => {
    setAuditoriaIaResult(null);
  }, [campanaEficiencia]);

  // Cálculo de gastos reales registrados en Finanzas y Siembras por rubro
  const calcularGastosPorRubro = useCallback(
    (targetCampana) => {
      // Sumar siembras reales de la campaña indicada (Fuente Única: getSiembraCostoUsd)
      const siembrasLiveUsd = (laboresSiembras || [])
        .filter((s) => matchCampana(s, targetCampana))
        .reduce((sum, s) => sum + getSiembraCostoUsd(s, tc), 0);

      // Sumar gastos reales de finanzas de la campaña indicada por rubro
      const rubros = {
        pasturas: siembrasLiveUsd,
        sanidad: 0,
        suplementacion: 0,
        combustible: 0,
        mantenimientoOpex: 0,
        infraestructuraCapex: 0,
        personal: 0,
        administracion: 0,
      };

      effectiveGastos.forEach((g) => {
        if (!matchCampana(g, targetCampana)) return;

        const cat = (g.rubro || g.categoria || '').toLowerCase();
        const conc = (g.concepto || '').toLowerCase();
        const usd = getGastoUsd(g, tc);

        if (cat.includes('siembra') || cat.includes('pastura') || cat.includes('agrícola') || conc.includes('semilla') || conc.includes('fertilizante') || conc.includes('herbicida')) {
          rubros.pasturas += usd;
        } else if (cat.includes('sanidad') || cat.includes('vacun') || cat.includes('veterin') || conc.includes('aftosa') || conc.includes('vacuna')) {
          rubros.sanidad += usd;
        } else if (cat.includes('suplement') || cat.includes('aliment') || cat.includes('reserva') || conc.includes('rollo') || conc.includes('grano') || conc.includes('balanceado')) {
          rubros.suplementacion += usd;
        } else if (cat.includes('combust') || cat.includes('gasoil') || cat.includes('nafta') || cat.includes('taller') || cat.includes('maquin') || cat.includes('repuest') || conc.includes('gasoil')) {
          rubros.combustible += usd;
        } else if (cat.includes('infraest') || cat.includes('alambr') || cat.includes('molino') || cat.includes('manten') || conc.includes('varilla') || conc.includes('alambre') || conc.includes('molino') || conc.includes('boyero') || conc.includes('tanque')) {
          const esCapex =
            conc.includes('nuevo') ||
            conc.includes('nueva') ||
            conc.includes('instalaci') ||
            conc.includes('compra') ||
            cat.includes('capex');
          if (esCapex) rubros.infraestructuraCapex += usd;
          else rubros.mantenimientoOpex += usd;
        } else if (cat.includes('personal') || cat.includes('honorario') || cat.includes('sueldo') || conc.includes('jornal') || conc.includes('contratista')) {
          rubros.personal += usd;
        } else if (cat.includes('impuesto') || cat.includes('tasa') || conc.includes('arba') || conc.includes('inmobiliario') || conc.includes('red vial')) {
          rubros.administracion += usd;
        } else {
          rubros.administracion += usd;
        }
      });

      return rubros;
    },
    [laboresSiembras, effectiveGastos, tc, matchCampana]
  );

  // Resumen Consolidado de Eficiencia Ganadera & Costos Unitarios (100% Real)
  const resumenEficiencia = useMemo(() => {
    const totalRodeosLive = (rodeos || []).reduce((acc, r) => {
      return (
        acc +
        (Number(r.vacas) || 0) +
        (Number(r.terneros) || 0) +
        (Number(r.toros_padres) || 0) +
        (Number(r.toritos) || 0) +
        (Number(r.vacas_cut) || 0) +
        (Number(r.vaquillonas_reposicion) || 0)
      );
    }, 0);

    const cabezasActual = totalRodeosLive;
    const cabezasAnterior = totalRodeosLive;

    const actualRubros = calcularGastosPorRubro(campanaEficiencia);
    const anteriorRubros = calcularGastosPorRubro(campanaAnterior);

    const infraActualFinal = incluirInfraestructuraMayor
      ? actualRubros.mantenimientoOpex + actualRubros.infraestructuraCapex
      : actualRubros.mantenimientoOpex;

    const infraAnteriorFinal = incluirInfraestructuraMayor
      ? anteriorRubros.mantenimientoOpex + anteriorRubros.infraestructuraCapex
      : anteriorRubros.mantenimientoOpex;

    const costoTotalActual =
      actualRubros.pasturas +
      actualRubros.sanidad +
      actualRubros.suplementacion +
      actualRubros.combustible +
      infraActualFinal +
      actualRubros.personal +
      actualRubros.administracion;

    const costoTotalAnterior =
      anteriorRubros.pasturas +
      anteriorRubros.sanidad +
      anteriorRubros.suplementacion +
      anteriorRubros.combustible +
      infraAnteriorFinal +
      anteriorRubros.personal +
      anteriorRubros.administracion;

    // Kilos y precio de venta: 100% automático desde liquidaciones reales de Ventas & Liq.
    const kilosProducidos = statsVentasActual.totalKg;
    const precioVentaKg = statsVentasActual.precioPromedioKg;
    const ingresosVentasUsd = statsVentasActual.totalUsd;
    const margenBrutoHaUtil = (ingresosVentasUsd - costoTotalActual) / HA_UTILES_SAN_JOSE;

    // Bloque de Eficiencia Productiva y Carga del Campo (en vivo)
    const evTotalesCampo = (rodeos || []).reduce((acc, r) => {
      const vac = Number(r.vacas) || 0;
      const cut = Number(r.vacas_cut) || 0;
      const ter = Number(r.terneros) || 0;
      const tp = Number(r.toros_padres) || 0;
      const tt = Number(r.toritos) || 0;
      const vaq = Number(r.vaquillonas_reposicion) || 0;
      return acc + vac * 0.9 + cut * 0.85 + ter * 0.3 + tp * 1.2 + tt * 0.9 + vaq * 0.75;
    }, 0);
    const cargaEvHaUtil = HA_UTILES_SAN_JOSE > 0 ? evTotalesCampo / HA_UTILES_SAN_JOSE : 0;

    const siembrasActivas = (laboresSiembras || []).filter(
      (s) => s.vigencia !== 'Histórica' && !s.archivada && !s.archivado
    );
    const haImplantadasActivas = siembrasActivas.reduce(
      (acc, s) => acc + (Number(s.ha_sembradas || s.hectareas) || 0),
      0
    );

    const bajasMortandadCampana = (movimientosHacienda || [])
      .filter((m) => {
        if (!matchCampana(m, campanaEficiencia)) return false;
        const tipo = String(m.tipo_movimiento || '').toLowerCase();
        return tipo.includes('mortandad') || tipo.includes('muert') || tipo.includes('baja');
      })
      .reduce((acc, m) => acc + (Number(m.cantidad_cabezas) || 0), 0);
    const tasaMortandadAnualPct =
      cabezasActual > 0 ? (bajasMortandadCampana / cabezasActual) * 100 : 0;

    const costoPorCabAno = cabezasActual > 0 ? costoTotalActual / cabezasActual : 0;
    const costoPorCabMes = costoPorCabAno / 12;
    const magUsd = getMagPricesUSD(preciosHacienda || {}, tc);
    const refTerneroUsdKg = magUsd.terneroUsdKg > 0 ? magUsd.terneroUsdKg : precioVentaKg;
    const equivKgTerneroCab = refTerneroUsdKg > 0 ? costoPorCabAno / refTerneroUsdKg : 0;

    const costoPorCabAnterior = cabezasAnterior > 0 ? costoTotalAnterior / cabezasAnterior : 0;
    const costoPorKg = kilosProducidos > 0 ? costoTotalActual / kilosProducidos : 0;
    const kilosAnterior = statsVentasAnterior.totalKg;
    const costoPorKgAnterior = kilosAnterior > 0 ? costoTotalAnterior / kilosAnterior : 0;

    const margenKg = precioVentaKg > 0 ? precioVentaKg - costoPorKg : 0;
    const margenTotal = kilosProducidos > 0 && precioVentaKg > 0 ? margenKg * kilosProducidos : 0;

    const rubrosComparativa = [
      {
        id: 'pasturas',
        rubro: 'Pasturas y Siembras',
        descripcion: 'Verdeos, festucas, semillas, fertilizantes y labores agrícolas',
        icon: Sprout,
        totalActual: actualRubros.pasturas,
        totalAnterior: anteriorRubros.pasturas,
      },
      {
        id: 'sanidad',
        rubro: 'Sanidad',
        descripcion: 'Vacunas obligatorias, antiparasitarios, minerales y honorarios',
        icon: Syringe,
        totalActual: actualRubros.sanidad,
        totalAnterior: anteriorRubros.sanidad,
      },
      {
        id: 'suplementacion',
        rubro: 'Suplementación / Rollos',
        descripcion: 'Rollos de reserva forrajera, grano autoconsumo y sales',
        icon: Wheat,
        totalActual: actualRubros.suplementacion,
        totalAnterior: anteriorRubros.suplementacion,
      },
      {
        id: 'combustible',
        rubro: 'Combustible y Maquinaria',
        descripcion: 'Gasoil grado 2, lubricantes, repuestos taller y services',
        icon: Fuel,
        totalActual: actualRubros.combustible,
        totalAnterior: anteriorRubros.combustible,
      },
      {
        id: 'infraestructura',
        rubro: 'Mantenimiento e Infraestructura',
        descripcion: incluirInfraestructuraMayor
          ? 'Molinos, aguadas, alambrados + Inversiones mayores (mangas y tinglados)'
          : 'Mantenimiento preventivo recurrente de aguadas, molinos y alambres',
        icon: Building2,
        totalActual: infraActualFinal,
        totalAnterior: infraAnteriorFinal,
      },
      {
        id: 'personal',
        rubro: 'Personal / Honorarios',
        descripcion: 'Sueldos puesteros/peones, cargas sociales y asesoramiento',
        icon: Users,
        totalActual: actualRubros.personal,
        totalAnterior: anteriorRubros.personal,
      },
      {
        id: 'administracion',
        rubro: 'Administración',
        descripcion: 'Guías SENASA, tasas municipales, seguros de campo y fletes',
        icon: Percent,
        totalActual: actualRubros.administracion,
        totalAnterior: anteriorRubros.administracion,
      },
    ].map((item) => {
      const usdCabActual = cabezasActual > 0 ? item.totalActual / cabezasActual : 0;
      const usdCabAnterior = cabezasAnterior > 0 ? item.totalAnterior / cabezasAnterior : 0;
      const pctActual = costoTotalActual > 0 ? (item.totalActual / costoTotalActual) * 100 : 0;
      const variacionPct =
        item.totalAnterior > 0
          ? ((item.totalActual - item.totalAnterior) / item.totalAnterior) * 100
          : item.totalActual > 0
          ? 100
          : 0;

      return {
        ...item,
        usdCabActual,
        usdCabAnterior,
        pctActual,
        variacionPct,
      };
    });

    const variacionTotalPct =
      costoTotalAnterior > 0
        ? ((costoTotalActual - costoTotalAnterior) / costoTotalAnterior) * 100
        : costoTotalActual > 0
        ? 100
        : 0;

    return {
      campanaActual: campanaEficiencia,
      campanaAnterior,
      cabezasActual,
      cabezasAnterior,
      kilosProducidos,
      precioVentaKg,
      costoTotalActual,
      costoTotalAnterior,
      costoPorCabAno,
      costoPorCabMes,
      equivKgTerneroCab,
      costoPorCabAnterior,
      costoPorKg,
      costoPorKgAnterior,
      margenKg,
      margenTotal,
      ingresosVentasUsd,
      margenBrutoHaUtil,
      evTotalesCampo: Math.round(evTotalesCampo * 10) / 10,
      cargaEvHaUtil,
      haImplantadasActivas: Math.round(haImplantadasActivas * 10) / 10,
      siembrasActivasCount: siembrasActivas.length,
      bajasMortandadCampana,
      tasaMortandadAnualPct,
      totalCabezasVendidas: statsVentasActual.totalCabezas,
      kgPromedioCabeza: statsVentasActual.kgPromedioCabeza,
      rubrosComparativa,
      variacionTotalPct,
      montoCapexActual: actualRubros.infraestructuraCapex,
      ventasRealesCount: statsVentasActual.count,
      precioVentaRealPromedio: statsVentasActual.precioPromedioKg,
    };
  }, [
    rodeos,
    laboresSiembras,
    movimientosHacienda,
    calcularGastosPorRubro,
    matchCampana,
    campanaEficiencia,
    campanaAnterior,
    incluirInfraestructuraMayor,
    statsVentasActual,
    statsVentasAnterior,
  ]);

  // Auditoría con Gemini IA
  async function handleConsultarAuditoriaIA() {
    setAuditoriaIaLoading(true);
    try {
      const res = await auditarEsfuerzosInteranuales({
        campanaActual: campanaEficiencia,
        campanaAnterior,
        kpisActual: {
          costoTotal: resumenEficiencia.costoTotalActual,
          cabezas: resumenEficiencia.cabezasActual,
          costoPorCab: resumenEficiencia.costoPorCabAno,
          kilosProducidos: resumenEficiencia.kilosProducidos,
          costoPorKg: resumenEficiencia.costoPorKg,
          precioVenta: resumenEficiencia.precioVentaKg,
          margenKg: resumenEficiencia.margenKg,
        },
        kpisAnterior: {
          costoTotal: resumenEficiencia.costoTotalAnterior,
          cabezas: resumenEficiencia.cabezasAnterior,
          costoPorCab: resumenEficiencia.costoPorCabAnterior,
          costoPorKg: resumenEficiencia.costoPorKgAnterior,
        },
        rubrosComparativa: resumenEficiencia.rubrosComparativa,
      });

      setAuditoriaIaResult(res);
      notify?.('✓ Auditoría interanual generada con éxito por Gemini IA.', 'success');
    } catch (err) {
      console.warn('Error en auditoría IA, usando fallback:', err);
      const fallback = generarAuditoriaEsfuerzosFallback({
        campanaActual: campanaEficiencia,
        campanaAnterior,
        kpisActual: {
          costoTotal: resumenEficiencia.costoTotalActual,
          cabezas: resumenEficiencia.cabezasActual,
          costoPorCab: resumenEficiencia.costoPorCabAno,
          costoPorKg: resumenEficiencia.costoPorKg,
          margenKg: resumenEficiencia.margenKg,
        },
        kpisAnterior: {
          costoTotal: resumenEficiencia.costoTotalAnterior,
          cabezas: resumenEficiencia.cabezasAnterior,
          costoPorCab: resumenEficiencia.costoPorCabAnterior,
          costoPorKg: resumenEficiencia.costoPorKgAnterior,
        },
        rubrosComparativa: resumenEficiencia.rubrosComparativa,
      });
      setAuditoriaIaResult(fallback);
      notify?.('Auditoría interanual calculada con motor analítico de respaldo.', 'info');
    } finally {
      setAuditoriaIaLoading(false);
    }
  }

  // 1. Carga y Descanso Forrajero por Potrero
  const metricasPotreros = useMemo(() => {
    return potreros.map((p) => {
      const ha = Number(p.hectareas) || 1;
      const rodeosEnP = rodeos.filter(
        (r) => Number(r.potrero_numero) === Number(p.numero)
      );
      const cabezas = rodeosEnP.reduce((acc, r) => {
        return (
          acc +
          (Number(r.vacas) || 0) +
          (Number(r.terneros) || 0) +
          (Number(r.toros_padres) || 0) +
          (Number(r.toritos) || 0) +
          (Number(r.vacas_cut) || 0) +
          (Number(r.vaquillonas_reposicion) || 0)
        );
      }, 0);

      // Carga en EV/ha estimada (1 vaca cría ~ 0.85 EV, ternero ~ 0.3 EV)
      const evTotal = rodeosEnP.reduce((acc, r) => {
        const vac = (Number(r.vacas) || 0) + (Number(r.vacas_cut) || 0);
        const ter = Number(r.terneros) || 0;
        const tor = (Number(r.toros_padres) || 0) + (Number(r.toritos) || 0);
        const vaq = Number(r.vaquillonas_reposicion) || 0;
        return acc + vac * 0.9 + ter * 0.3 + tor * 1.2 + vaq * 0.75;
      }, 0);

      const cargaEvHa = ha > 0 ? Math.round((evTotal / ha) * 100) / 100 : 0;
      const receptividadObj = Number(p.receptividad_ev_ha) || 0.9;
      const diasDescanso =
        cabezas > 0 || p.estado_semaforo === 'En pastoreo'
          ? 0
          : Number(p.dias_descanso) || 45;

      return {
        numero: p.numero,
        nombre: p.nombre || `P#${p.numero}`,
        ambiente: p.ambiente || 'Bajo Dulce',
        recurso: p.recurso_forrajero || p.cultivo_actual || 'Campo Natural',
        ha,
        cabezas,
        cargaEvHa,
        receptividadObj,
        ratioCarga: receptividadObj > 0 ? cargaEvHa / receptividadObj : 0,
        diasDescanso,
        enPastoreo: cabezas > 0 || p.estado_semaforo === 'En pastoreo',
      };
    });
  }, [potreros, rodeos]);

  // Ranking de potreros por descanso acumulado
  const potrerosPorDescanso = useMemo(() => {
    return [...metricasPotreros].sort((a, b) => b.diasDescanso - a.diasDescanso);
  }, [metricasPotreros]);

  // 2. Benchmark entre Rodeos
  const benchmarkRodeos = useMemo(() => {
    return rodeos.map((r) => {
      const vacas = Number(r.vacas) || 0;
      const terneros = Number(r.terneros) || 0;
      const toros = (Number(r.toros_padres) || 0) + (Number(r.toritos) || 0);
      const cut = Number(r.vacas_cut) || 0;
      const vaq = Number(r.vaquillonas_reposicion) || 0;
      const total = vacas + terneros + toros + cut + vaq;
      const cc = Number(r.condicion_corporal) || 3.0;
      const pctMarcacion = vacas > 0 ? Math.round((terneros / vacas) * 100) : 0;
      const pctToros = vacas > 0 ? Math.round((toros / vacas) * 1000) / 10 : 0;

      return {
        id: r.id,
        nombre: r.nombre || 'Rodeo',
        categoria: r.categoria || 'Cría',
        potrero: r.potrero_numero ? `P#${r.potrero_numero}` : 'Sin asignar',
        total,
        vacas,
        terneros,
        toros,
        cut,
        vaq,
        cc,
        pctMarcacion,
        pctToros,
      };
    });
  }, [rodeos]);

  // 3. Radiografía Económica del Ejercicio (Costos USD/ha por rubro)
  const radiografiaEconomica = useMemo(() => {
    const baseHa = 2068.06;
    const rubrosMap = {
      Sanidad: 0,
      'Alimentación / Suplementación': 0,
      'Combustible / Gasoil': 0,
      'Siembras / Pasturas': 0,
      'Maquinaria / Repuestos': 0,
      'Infraestructura / Alambrados': 0,
      Estructura: 0,
    };

    effectiveGastos.forEach((g) => {
      const cat = g.categoria || 'Estructura';
      const ars = Number(g.monto_ars) || 0;
      const usd = Number(g.monto_usd) || (ars > 0 && tc > 0 ? ars / tc : 0);

      if (cat.includes('Sanidad')) rubrosMap['Sanidad'] += usd;
      else if (cat.includes('Aliment') || cat.includes('Suplem')) rubrosMap['Alimentación / Suplementación'] += usd;
      else if (cat.includes('Combust') || cat.includes('Gasoil')) rubrosMap['Combustible / Gasoil'] += usd;
      else if (cat.includes('Siembra') || cat.includes('Pastura')) rubrosMap['Siembras / Pasturas'] += usd;
      else if (cat.includes('Maquin') || cat.includes('Repuest')) rubrosMap['Maquinaria / Repuestos'] += usd;
      else if (cat.includes('Infraest') || cat.includes('Alambre')) rubrosMap['Infraestructura / Alambrados'] += usd;
      else rubrosMap['Estructura'] += usd;
    });

    // Agregar labores de siembra a Siembras / Pasturas
    laboresSiembras.forEach((l) => {
      const totArs =
        Number(l.costo_total) ||
        (Number(l.costo_semilla) || 0) +
          (Number(l.costo_fertilizante) || 0) +
          (Number(l.costo_fumigacion) || 0) +
          (Number(l.costo_mano_obra) || 0);
      const usd = tc > 0 ? totArs / tc : 0;
      rubrosMap['Siembras / Pasturas'] += usd;
    });

    const totalGastosUsd = Object.values(rubrosMap).reduce((a, b) => a + b, 0);
    const totalIngresosUsd = effectiveVentas.reduce(
      (acc, v) => acc + (Number(v.ingreso_neto_usd) || (Number(v.ingreso_neto_ars) || 0) / tc),
      0
    );
    const margenNetoUsd = totalIngresosUsd - totalGastosUsd;

    const rubrosList = Object.entries(rubrosMap).map(([rubro, totalUsd]) => ({
      rubro,
      totalUsd: Math.round(totalUsd),
      usdHa: Math.round((totalUsd / baseHa) * 100) / 100,
      pct: totalGastosUsd > 0 ? Math.round((totalUsd / totalGastosUsd) * 100) : 0,
    }));

    return {
      rubrosList,
      totalGastosUsd,
      totalIngresosUsd,
      margenNetoUsd,
      costoTotalUsdHa: totalGastosUsd / baseHa,
      baseHa,
    };
  }, [effectiveGastos, laboresSiembras, effectiveVentas, tc]);

  // 4. Clima y Consumo de Gasoil Mensual
  const climaCombustibleMensual = useMemo(() => {
    const meses = [
      'Ago 26',
      'Sep 26',
      'Oct 26',
      'Nov 26',
      'Dic 26',
      'Ene 27',
      'Feb 27',
      'Mar 27',
      'Abr 27',
      'May 27',
      'Jun 27',
      'Jul 27',
    ];

    const lluviasPorMes = {
      'Ago 26': 45,
      'Sep 26': 62,
      'Oct 26': 84,
      'Nov 26': 35,
      'Dic 26': 0,
      'Ene 27': 0,
      'Feb 27': 0,
      'Mar 27': 0,
      'Abr 27': 0,
      'May 27': 0,
      'Jun 27': 0,
      'Jul 27': 0,
    };

    const gasoilPorMes = {
      'Ago 26': 1250,
      'Sep 26': 1800,
      'Oct 26': 2200,
      'Nov 26': 950,
      'Dic 26': 0,
      'Ene 27': 0,
      'Feb 27': 0,
      'Mar 27': 0,
      'Abr 27': 0,
      'May 27': 0,
      'Jun 27': 0,
      'Jul 27': 0,
    };

    // Sumar lluvias reales registradas
    effectiveLluvias.forEach((r) => {
      if (!r.fecha) return;
      const d = new Date(r.fecha + 'T12:00:00');
      const mesIdx = d.getMonth();
      const anio = d.getFullYear();
      let key = null;
      if (anio === 2026 && mesIdx === 7) key = 'Ago 26';
      else if (anio === 2026 && mesIdx === 8) key = 'Sep 26';
      else if (anio === 2026 && mesIdx === 9) key = 'Oct 26';
      else if (anio === 2026 && mesIdx === 10) key = 'Nov 26';
      else if (anio === 2026 && mesIdx === 11) key = 'Dic 26';
      else if (anio === 2027 && mesIdx === 0) key = 'Ene 27';
      else if (anio === 2027 && mesIdx === 1) key = 'Feb 27';
      if (key && lluviasPorMes[key] !== undefined) {
        lluviasPorMes[key] = Math.max(lluviasPorMes[key], Number(r.milimetros) || 0);
      }
    });

    // Sumar consumos y despachos de gasoil reales registrados
    effectiveGasoil.forEach((g) => {
      const fecha = g.fecha || g.created_at;
      if (!fecha) return;
      const d = new Date(fecha.slice(0, 10) + 'T12:00:00');
      const mesIdx = d.getMonth();
      const anio = d.getFullYear();
      let key = null;
      if (anio === 2026 && mesIdx === 7) key = 'Ago 26';
      else if (anio === 2026 && mesIdx === 8) key = 'Sep 26';
      else if (anio === 2026 && mesIdx === 9) key = 'Oct 26';
      else if (anio === 2026 && mesIdx === 10) key = 'Nov 26';
      else if (anio === 2026 && mesIdx === 11) key = 'Dic 26';
      else if (anio === 2027 && mesIdx === 0) key = 'Ene 27';
      else if (anio === 2027 && mesIdx === 1) key = 'Feb 27';
      if (key && gasoilPorMes[key] !== undefined) {
        const litros = Number(g.litros || g.cantidad || g.cantidad_movimiento || 0);
        if (litros > 0) {
          gasoilPorMes[key] = (gasoilPorMes[key] || 0) + litros;
        }
      }
    });

    return meses.map((mes) => ({
      mes,
      lluviaMm: lluviasPorMes[mes] || 0,
      gasoilLitros: gasoilPorMes[mes] || 0,
    }));
  }, [effectiveLluvias, effectiveGasoil]);

  // Consulta a la Mesa de Decisiones IA
  async function handleConsultarMesaIA(consultaTexto) {
    const q = (consultaTexto || iaQuery).trim();
    if (!q) {
      notify?.('Escribí o seleccioná una consulta estratégica.', 'error');
      return;
    }
    setConsultandoIA(true);
    setIaDossier(null);

    try {
      const systemPrompt = `Sos el Consejo Asesor Agropecuario Integral de Establecimiento San José (Agroganadera Rincón del Sur S.A., 2.068 ha en Las Flores, Cuenca del Salado).
Tu función es responder a la Dirección analizando el planteo simultáneamente desde las 4 perspectivas técnicas del establecimiento:

1. 🩺 VETERINARIO SANITARIO (Dr. Sanitario San José):
   Enfocado en condición corporal (★), mermas tacto-destete, sanidad preventiva, andrología de toros, parición y bienestar animal.
2. 🌾 INGENIERO AGRÓNOMO FORRAJERO (Ing. Forrajes San José):
   Enfocado en receptividad (EV/ha), oferta forrajera, descanso de potreros (30-60d verano / 60-90d invierno), pasturas perennes y régimen de lluvias.
3. 🤠 ENCARGADO DE CAMPO OPERATIVO (Encargado Operativo San José):
   Enfocado en la viabilidad práctica, disponibilidad de aguadas/molinos, mangas, boyeros eléctricos, personal y estado de caminos.
4. 💼 EMPRESARIO AGROPECUARIO / FINANCIERO (Dirección Ejecutiva San José):
   Enfocado en margen neto (USD/ha), costo por cabeza, relación precio ternero vs insumos, costo financiero y liquidez.

REGLAS DE FORMATO:
- Respondé en formato JSON estructurado estricto:
{
  "resumen_ejecutivo": "Síntesis del problema en 2 líneas",
  "veterinario": "Dictamen del Veterinario con números y recomendaciones sanitarias",
  "agronomo": "Dictamen del Ingeniero Agrónomo con pautas forrajeras y de potreros",
  "encargado": "Dictamen del Encargado con viabilidad operativa y aguadas",
  "empresario": "Dictamen del Financiero con impacto en USD/ha y flujo de fondos",
  "consenso_final": "Plan de acción coordinado en 3 a 5 puntos concretos ordenados por prioridad"
}`;

      const potrerosResumen = metricasPotreros
        .slice(0, 10)
        .map((p) => `P#${p.numero} (${p.ha}ha, Carga: ${p.cargaEvHa}EV/ha, Desc: ${p.diasDescanso}d)`)
        .join('; ');
      const rodeosResumen = benchmarkRodeos
        .map((r) => `${r.nombre} (${r.total}cab, CC: ${r.cc}★, ${r.potrero})`)
        .join('; ');

      const prompt = `Planteo estratégico de Dirección:
"${q}"

Datos en vivo de San José:
- Rodeos: ${rodeosResumen}
- Potreros destacados: ${potrerosResumen}
- Lluvias acumuladas campaña: ${climaCombustibleMensual.reduce((a, b) => a + b.lluviaMm, 0)} mm
- Costo operativo: USD ${radiografiaEconomica.costoTotalUsdHa.toFixed(2)}/ha · Dólar ref: $${tc}`;

      const res = await callGeminiApi({
        prompt,
        systemPrompt,
        responseJson: true,
      });

      setIaDossier(res);
      notify?.('✓ Dictamen de la Mesa de Decisiones IA generado con éxito.', 'success');
    } catch (err) {
      notify?.(`Error en consulta: ${formatGeminiErrorMessage(err)}`, 'error');
    } finally {
      setConsultandoIA(false);
    }
  }

  // Exportar Informe Gerencial Oficial en PDF
  async function handleExportarInformePDF() {
    setExportingPdf(true);
    try {
      const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
      const pageWidth = doc.internal.pageSize.getWidth();
      const margin = 14;
      const contentWidth = pageWidth - margin * 2;
      let y = 14;

      // 1. Membrete oficial
      await drawSanJosePdfHeader(doc, {
        title: 'INFORME GERENCIAL Y BALANCE GANADERO-FINANCIERO',
        subtitle: 'Campaña 2026/2027 · Establecimiento San José (Las Flores, Bs. As.)',
        fechaOperacion,
      });

      y = 48;

      // 2. Bloque Resumen Ejecutivo Macro
      doc.setFillColor(241, 245, 249);
      doc.roundedRect(margin, y, contentWidth, 20, 1.5, 1.5, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.5);
      doc.setTextColor(15, 23, 42);

      const kpiRow1 = `Superficie: 2.068 ha · Cabezas Activas: ${benchmarkRodeos.reduce((a, b) => a + b.total, 0)} cab. en ${rodeos.length} rodeos · Carga: ${(benchmarkRodeos.reduce((a, b) => a + b.total, 0) / 2068).toFixed(2)} cab/ha`;
      const kpiRow2 = `Gasto Campaña: USD ${radiografiaEconomica.totalGastosUsd.toLocaleString('es-AR')} (USD ${radiografiaEconomica.costoTotalUsdHa.toFixed(2)}/ha) · Margen Neto: USD ${radiografiaEconomica.margenNetoUsd.toLocaleString('es-AR')}`;

      doc.text(kpiRow1, margin + 4, y + 7);
      doc.text(kpiRow2, margin + 4, y + 14);

      y += 26;

      // 3. Tabla Benchmark de Rodeos
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9.5);
      doc.setTextColor(6, 78, 59);
      doc.text('1. BENCHMARK DE RODEOS Y CONDICIÓN CORPORAL (★)', margin, y);
      y += 4;

      doc.setFillColor(6, 78, 59);
      doc.rect(margin, y, contentWidth, 5.5, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.5);
      doc.setTextColor(255, 255, 255);
      doc.text('Rodeo / Tropa', margin + 2, y + 4);
      doc.text('Potrero', margin + 50, y + 4);
      doc.text('Total Cab.', margin + 85, y + 4);
      doc.text('Vacas', margin + 110, y + 4);
      doc.text('Terneros', margin + 130, y + 4);
      doc.text('CC (★)', margin + 155, y + 4);

      y += 5.5;

      benchmarkRodeos.slice(0, 15).forEach((r, idx) => {
        doc.setFillColor(idx % 2 === 0 ? 255 : 248, 250, 252);
        doc.rect(margin, y, contentWidth, 4.8, 'F');
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7);
        doc.setTextColor(30, 41, 59);

        doc.text(r.nombre.slice(0, 28), margin + 2, y + 3.5);
        doc.text(r.potrero, margin + 50, y + 3.5);
        doc.text(String(r.total), margin + 85, y + 3.5);
        doc.text(String(r.vacas), margin + 110, y + 3.5);
        doc.text(String(r.terneros), margin + 130, y + 3.5);
        doc.text(`${r.cc.toFixed(1)} ★`, margin + 155, y + 3.5);

        y += 4.8;
      });

      y += 6;

      // 4. Estructura de Costos del Ejercicio
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9.5);
      doc.setTextColor(6, 78, 59);
      doc.text('2. RADIOGRAFÍA ECONÓMICA — COSTOS POR RUBRO (USD/ha)', margin, y);
      y += 4;

      radiografiaEconomica.rubrosList.forEach((rubro) => {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.5);
        doc.setTextColor(51, 65, 85);
        doc.text(`• ${rubro.rubro}: USD ${rubro.usdHa.toFixed(2)}/ha (${rubro.pct}% del costo total · USD ${rubro.totalUsd.toLocaleString('es-AR')})`, margin + 2, y + 3);
        y += 4.5;
      });

      y += 6;

      // 5. Dictamen de la Mesa de Decisiones IA si existe
      if (iaDossier) {
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(9.5);
        doc.setTextColor(6, 78, 59);
        doc.text('3. DICTAMEN DE LA MESA DE DECISIONES ESTRATÉGICAS IA', margin, y);
        y += 5;

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.5);
        doc.setTextColor(30, 41, 59);

        const vetLines = doc.splitTextToSize(`[VETERINARIO]: ${iaDossier.veterinario}`, contentWidth - 4);
        doc.text(vetLines, margin + 2, y);
        y += vetLines.length * 3.5 + 2;

        const agroLines = doc.splitTextToSize(`[AGRÓNOMO]: ${iaDossier.agronomo}`, contentWidth - 4);
        doc.text(agroLines, margin + 2, y);
        y += agroLines.length * 3.5 + 2;

        const consLines = doc.splitTextToSize(`[CONSENSO]: ${iaDossier.consenso_final}`, contentWidth - 4);
        doc.text(consLines, margin + 2, y);
        y += consLines.length * 3.5 + 2;
      }

      // 6. Firmas oficiales
      drawSanJoseSignatureFooter(doc, {
        cargo1: 'Responsable Técnico & Ganadero',
        cargo2: 'Dirección Agroganadera Rincón del Sur S.A.',
      });

      doc.save(`Informe_Gerencial_SanJose_${new Date().toISOString().slice(0, 10)}.pdf`);
      notify?.('✓ Informe Gerencial descargado en PDF.', 'success');
    } catch (err) {
      notify?.(`Error generando PDF: ${err.message}`, 'error');
    } finally {
      setExportingPdf(false);
    }
  }

  return (
    <div className="space-y-6 pb-20">
      {/* Encabezado Principal */}
      <div className="bg-white rounded-2xl border border-slate-200/90 p-5 sm:p-6 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="p-3 rounded-2xl bg-emerald-950 text-emerald-300 shadow-sm">
              <BarChart3 className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-[10px] font-black uppercase tracking-wider text-emerald-900 bg-emerald-100 px-2 py-0.5 rounded-full border border-emerald-300">
                  Tablero de Control Gerencial
                </span>
                <span className="text-xs text-slate-400">· Campaña 2026/2027</span>
              </div>
              <h2 className="text-xl sm:text-2xl font-black text-slate-900 mt-0.5">
                Informes Ejecutivos & Mesa de Decisiones IA
              </h2>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Botón Auditoría SENASA (PDF + Excel) */}
            <button
              type="button"
              onClick={() => {
                if (activeSubTab === 'dinamica_stock') {
                  try {
                    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
                    const pageW = doc.internal.pageSize.getWidth();
                    const pageH = doc.internal.pageSize.getHeight();
                    const m = 14;
                    const contentW = pageW - m * 2;
                    let y = 14;

                    // Encabezado Institucional
                    doc.setFillColor(20, 83, 45);
                    doc.rect(m, y, contentW, 1.4, 'F');
                    y += 5;

                    doc.setFont('helvetica', 'bold');
                    doc.setFontSize(8);
                    doc.setTextColor(20, 83, 45);
                    doc.text('ESTABLECIMIENTO SAN JOSÉ · AGROGANADERA RINCÓN DEL SUR S.A.', m, y);

                    doc.setFont('helvetica', 'normal');
                    doc.setFontSize(7.5);
                    doc.setTextColor(100, 116, 139);
                    doc.text(
                      `Emitido: ${formatFechaAR(fechaOperacion || new Date().toISOString().slice(0, 10))}`,
                      pageW - m,
                      y,
                      { align: 'right' }
                    );

                    y += 5.5;
                    doc.setFont('helvetica', 'bold');
                    doc.setFontSize(12.5);
                    doc.setTextColor(15, 23, 42);
                    doc.text('REPORTE EJECUTIVO — DINÁMICA DE STOCK Y MOVIMIENTOS', m, y);

                    y += 4.5;
                    doc.setFont('helvetica', 'normal');
                    doc.setFontSize(8.5);
                    doc.setTextColor(71, 85, 105);
                    doc.text(`Período analizado: ${rangoStock.label || 'Últimos 30 días'}`, m, y);

                    y += 3;
                    doc.setDrawColor(20, 83, 45);
                    doc.setLineWidth(0.5);
                    doc.line(m, y, pageW - m, y);
                    y += 5;

                    // 4 Tarjetas KPI alineadas al ancho útil exacto: (contentW - 3 * gap) / 4
                    const kpiGap = 3.5;
                    const kpiW = (contentW - kpiGap * 3) / 4;
                    const kpiH = 17;
                    const kpiList = [
                      {
                        label: 'STOCK ACTUAL',
                        value: `${totalCabezasActuales.toLocaleString('es-AR')} cab.`,
                        sub: `${(rodeos || []).length} rodeos activos`,
                        accent: [20, 83, 45],
                      },
                      {
                        label: 'NACIMIENTOS / ALTAS',
                        value: `+${(dinamicaStockData.totalAltas || 0).toLocaleString('es-AR')}`,
                        sub: `${dinamicaStockData.totalNacimientos || 0} nacimientos`,
                        accent: [5, 150, 105],
                      },
                      {
                        label: 'BAJAS / MORTANDAD',
                        value: `-${(dinamicaStockData.totalBajas || 0).toLocaleString('es-AR')}`,
                        sub: 'Bajas en el período',
                        accent: [185, 28, 28],
                      },
                      {
                        label: 'VENTAS / SALIDAS',
                        value: `-${(dinamicaStockData.totalVentas || 0).toLocaleString('es-AR')}`,
                        sub: 'Salidas comerciales',
                        accent: [3, 105, 161],
                      },
                    ];

                    kpiList.forEach((k, idx) => {
                      const kx = m + idx * (kpiW + kpiGap);
                      doc.setFillColor(248, 250, 252);
                      doc.setDrawColor(203, 213, 225);
                      doc.setLineWidth(0.25);
                      doc.roundedRect(kx, y, kpiW, kpiH, 2, 2, 'FD');

                      doc.setFont('helvetica', 'bold');
                      doc.setFontSize(6.5);
                      doc.setTextColor(100, 116, 139);
                      doc.text(k.label, kx + 3, y + 4.8);

                      doc.setFont('helvetica', 'bold');
                      doc.setFontSize(11);
                      doc.setTextColor(k.accent[0], k.accent[1], k.accent[2]);
                      doc.text(k.value, kx + 3, y + 10.8);

                      doc.setFont('helvetica', 'normal');
                      doc.setFontSize(6.5);
                      doc.setTextColor(100, 116, 139);
                      doc.text(k.sub, kx + 3, y + 14.8);
                    });
                    y += kpiH + 7;

                    // Helper de salto de página
                    const ensureSpace = (needed) => {
                      if (y + needed > pageH - 18) {
                        doc.addPage();
                        y = 16;
                      }
                    };

                    // SECCIÓN 1: RESUMEN DE MOVIMIENTOS DEL PERÍODO
                    doc.setFont('helvetica', 'bold');
                    doc.setFontSize(9.5);
                    doc.setTextColor(15, 23, 42);
                    doc.text('1. RESUMEN DE MOVIMIENTOS DEL PERÍODO', m, y);
                    y += 3.5;

                    const movs = (dinamicaStockData.movimientos || []).slice(0, 60);
                    if (movs.length === 0) {
                      doc.setFillColor(248, 250, 252);
                      doc.setDrawColor(226, 232, 240);
                      doc.roundedRect(m, y, contentW, 10, 1.5, 1.5, 'FD');
                      doc.setFont('helvetica', 'italic');
                      doc.setFontSize(8);
                      doc.setTextColor(100, 116, 139);
                      doc.text(
                        `Sin movimientos registrados en el período (${rangoStock.label || 'Últimos 30 días'}).`,
                        m + 4,
                        y + 6.3
                      );
                      y += 14;
                    } else {
                      // Cabecera tabla movimientos
                      doc.setFillColor(15, 23, 42);
                      doc.rect(m, y, contentW, 6.5, 'F');
                      doc.setFont('helvetica', 'bold');
                      doc.setFontSize(7);
                      doc.setTextColor(255, 255, 255);
                      doc.text('FECHA', m + 2, y + 4.4);
                      doc.text('TIPO', m + 24, y + 4.4);
                      doc.text('RODEO', m + 58, y + 4.4);
                      doc.text('CANT.', m + 105, y + 4.4, { align: 'right' });
                      doc.text('DETALLE / MOTIVO', m + 110, y + 4.4);
                      y += 6.5;

                      movs.forEach((mv, i) => {
                        ensureSpace(7);
                        if (i % 2 === 0) {
                          doc.setFillColor(248, 250, 252);
                          doc.rect(m, y, contentW, 6.2, 'F');
                        }
                        doc.setDrawColor(226, 232, 240);
                        doc.line(m, y + 6.2, pageW - m, y + 6.2);

                        doc.setFont('helvetica', 'normal');
                        doc.setFontSize(7.2);
                        doc.setTextColor(15, 23, 42);
                        doc.text(formatFechaAR(mv.fecha || mv.fecha_movimiento || mv.created_at), m + 2, y + 4.3);
                        doc.text(String(mv.tipo_movimiento || '-').slice(0, 20), m + 24, y + 4.3);
                        doc.setFont('helvetica', 'bold');
                        doc.text(String(mv.rodeo_nombre || 'Sin asignar').slice(0, 22), m + 58, y + 4.3);
                        doc.text(String(mv.cantidad_cabezas || 0), m + 105, y + 4.3, { align: 'right' });
                        doc.setFont('helvetica', 'normal');
                        doc.setTextColor(71, 85, 105);
                        doc.text(
                          String(mv.motivo_observaciones || mv.observaciones || '-').slice(0, 46),
                          m + 110,
                          y + 4.3
                        );
                        y += 6.2;
                      });
                      y += 6;
                    }

                    // SECCIÓN 2: STOCK ACTUAL POR RODEO
                    ensureSpace(24);
                    doc.setFont('helvetica', 'bold');
                    doc.setFontSize(9.5);
                    doc.setTextColor(15, 23, 42);
                    doc.text('2. STOCK ACTUAL POR RODEO', m, y);
                    y += 3.5;

                    doc.setFillColor(15, 23, 42);
                    doc.rect(m, y, contentW, 6.5, 'F');
                    doc.setFont('helvetica', 'bold');
                    doc.setFontSize(7);
                    doc.setTextColor(255, 255, 255);
                    doc.text('RODEO', m + 2, y + 4.4);
                    doc.text('POTRERO', m + 56, y + 4.4);
                    doc.text('VACAS', m + 106, y + 4.4, { align: 'right' });
                    doc.text('TERNEROS', m + 130, y + 4.4, { align: 'right' });
                    doc.text('TOROS / VAQ.', m + 158, y + 4.4, { align: 'right' });
                    doc.text('TOTAL', pageW - m - 2, y + 4.4, { align: 'right' });
                    y += 6.5;

                    let sumVacas = 0;
                    let sumTerneros = 0;
                    let sumToros = 0;
                    let sumVaq = 0;
                    let sumTotal = 0;

                    (rodeos || []).forEach((r, i) => {
                      ensureSpace(7);
                      const vac = Number(r.vacas || 0) + Number(r.vacas_cut || 0);
                      const tern = Number(r.terneros || 0);
                      const tor = Number(r.toros_padres || 0) + Number(r.toritos || 0);
                      const vaq = Number(r.vaquillonas_reposicion || 0);
                      const tot = vac + tern + tor + vaq + Number(r.novillos || 0);
                      sumVacas += vac;
                      sumTerneros += tern;
                      sumToros += tor;
                      sumVaq += vaq;
                      sumTotal += tot;

                      if (i % 2 === 0) {
                        doc.setFillColor(248, 250, 252);
                        doc.rect(m, y, contentW, 6.2, 'F');
                      }
                      doc.setDrawColor(226, 232, 240);
                      doc.line(m, y + 6.2, pageW - m, y + 6.2);

                      doc.setFont('helvetica', 'bold');
                      doc.setFontSize(7.2);
                      doc.setTextColor(15, 23, 42);
                      doc.text(String(r.nombre || '-').slice(0, 28), m + 2, y + 4.3);

                      doc.setFont('helvetica', 'normal');
                      doc.setTextColor(71, 85, 105);
                      const potLbl = r.potrero_numero != null ? `P#${r.potrero_numero}` : 'Sin potrero';
                      doc.text(potLbl, m + 56, y + 4.3);

                      doc.setTextColor(15, 23, 42);
                      doc.text(String(vac), m + 106, y + 4.3, { align: 'right' });
                      doc.text(String(tern), m + 130, y + 4.3, { align: 'right' });
                      const tvParts = [];
                      if (tor > 0) tvParts.push(`${tor}T`);
                      if (vaq > 0) tvParts.push(`${vaq}V`);
                      doc.text(tvParts.length ? tvParts.join(' · ') : '-', m + 158, y + 4.3, { align: 'right' });

                      doc.setFont('helvetica', 'bold');
                      doc.text(tot.toLocaleString('es-AR'), pageW - m - 2, y + 4.3, { align: 'right' });
                      y += 6.2;
                    });

                    // Fila TOTAL OFICIAL
                    ensureSpace(9);
                    doc.setFillColor(20, 83, 45);
                    doc.rect(m, y, contentW, 7, 'F');
                    doc.setFont('helvetica', 'bold');
                    doc.setFontSize(7.5);
                    doc.setTextColor(255, 255, 255);
                    doc.text(`TOTAL OFICIAL (${(rodeos || []).length} RODEOS)`, m + 2, y + 4.8);
                    doc.text(sumVacas.toLocaleString('es-AR'), m + 106, y + 4.8, { align: 'right' });
                    doc.text(sumTerneros.toLocaleString('es-AR'), m + 130, y + 4.8, { align: 'right' });
                    doc.text(`${sumToros}T · ${sumVaq}V`, m + 158, y + 4.8, { align: 'right' });
                    doc.text(`${sumTotal.toLocaleString('es-AR')} cab.`, pageW - m - 2, y + 4.8, { align: 'right' });

                    // Pie de página en todas las hojas
                    const totalPages = doc.internal.getNumberOfPages();
                    for (let p = 1; p <= totalPages; p += 1) {
                      doc.setPage(p);
                      doc.setDrawColor(226, 232, 240);
                      doc.line(m, pageH - 12, pageW - m, pageH - 12);
                      doc.setFont('helvetica', 'normal');
                      doc.setFontSize(7);
                      doc.setTextColor(100, 116, 139);
                      doc.text(
                        `Establecimiento San José · Agroganadera Rincón del Sur S.A. · Hoja ${p} de ${totalPages}`,
                        pageW / 2,
                        pageH - 7.5,
                        { align: 'center' }
                      );
                    }

                    doc.save(`Reporte_Dinamica_Stock_SanJose_${fechaOperacion || new Date().toISOString().slice(0, 10)}.pdf`);
                    notify?.('Reporte Ejecutivo de Dinámica de Stock (PDF) generado con éxito.', 'success');
                  } catch (err) {
                    notify?.(`Error al generar PDF de Dinámica de Stock: ${err.message}`, 'error');
                  }
                } else {
                  const rangoLbl =
                    fechaDesdeInformes || fechaHastaInformes
                      ? `Campaña ${campanaEficiencia} (${formatFechaAR(fechaDesdeInformes || 'Inicio')} → ${formatFechaAR(fechaHastaInformes || 'Hoy')})`
                      : `Campaña ${campanaEficiencia}`;
                  exportarReporteEjecutivoEcoPDF({
                    title: 'REPORTE EJECUTIVO — COSTOS & EFICIENCIA GANADERA',
                    periodoLabel: rangoLbl,
                    fechaOperacion,
                    notify,
                    kpis: [
                      {
                        label: 'Costo Operativo Total',
                        value: `USD $${Math.round(resumenEficiencia.costoTotalActual).toLocaleString('es-AR')}`,
                        sub: incluirInfraestructuraMayor ? 'Incluye CAPEX' : 'OPEX Puro',
                      },
                      {
                        label: 'Costo / Cabeza / Año',
                        value: `USD $${resumenEficiencia.costoPorCabAno.toFixed(1)}`,
                        sub: `${resumenEficiencia.cabezasActual} cab. activas`,
                      },
                      {
                        label: 'Costo / Kg Producido',
                        value: resumenEficiencia.kilosProducidos > 0 ? `USD $${resumenEficiencia.costoPorKg.toFixed(2)}/kg` : '—',
                        sub: `${Math.round(resumenEficiencia.kilosProducidos).toLocaleString('es-AR')} kg vendidos`,
                      },
                      {
                        label: 'Margen Bruto / ha útil',
                        value: `USD $${resumenEficiencia.margenBrutoHaUtil.toFixed(1)}/ha`,
                        sub: '1.653 ha útiles',
                      },
                    ],
                    columns: [
                      { header: 'Rubro / Centro de Costo', key: 'rubro', width: 88 },
                      { header: 'Campaña Actual (USD)', key: 'actual', width: 47, align: 'right' },
                      { header: 'Campaña Anterior (USD)', key: 'anterior', width: 47, align: 'right' },
                    ],
                    rows: (resumenEficiencia.desgloseRubros || []).map((r) => ({
                      rubro: r.rubro || 'General',
                      actual: `USD $${Math.round(r.actual || 0).toLocaleString('es-AR')}`,
                      anterior: `USD $${Math.round(r.anterior || 0).toLocaleString('es-AR')}`,
                    })),
                  });
                }
              }}
              className="no-print px-4 py-2.5 rounded-xl bg-emerald-900 hover:bg-emerald-800 text-white text-xs font-black flex items-center gap-2 shadow-sm transition cursor-pointer"
              title="Generar Reporte Ejecutivo PDF Eco-Impresión del período activo"
            >
              <FileDown className="w-4 h-4 text-emerald-300" />
              <span>Exportar Reporte Ejecutivo PDF</span>
            </button>
          </div>
        </div>
      </div>

      {/* Subnavegación de Solapas Ejecutivas (Exactamente 3 pestañas limpias) */}
      <div className="no-print flex flex-wrap items-center gap-2 border-b border-slate-200/90 pb-3">
        <button
          type="button"
          onClick={() => setActiveSubTab('dinamica_stock')}
          className={`px-4 py-2 rounded-xl text-xs transition flex items-center gap-2 cursor-pointer border ${
            activeSubTab === 'dinamica_stock'
              ? 'bg-emerald-800 text-white border-emerald-900 font-semibold shadow-sm ring-2 ring-emerald-700/20'
              : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-300 font-medium'
          }`}
        >
          <Activity className="w-4 h-4" />
          <span>Stock & Eficiencia Productiva</span>
        </button>

        {appMode !== 'produccion' && (
          <button
            type="button"
            onClick={() => setActiveSubTab('costos_eficiencia')}
            className={`px-4 py-2 rounded-xl text-xs transition flex items-center gap-2 cursor-pointer border ${
              activeSubTab === 'costos_eficiencia'
                ? 'bg-emerald-800 text-white border-emerald-900 font-semibold shadow-sm ring-2 ring-emerald-700/20'
                : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-300 font-medium'
            }`}
          >
            <Scale className="w-4 h-4" />
            <span>Costos & Márgenes</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => setActiveSubTab('capitalizacion')}
          className={`px-4 py-2 rounded-xl text-xs transition flex items-center gap-2 cursor-pointer border ${
            activeSubTab === 'capitalizacion'
              ? 'bg-emerald-800 text-white border-emerald-900 font-semibold shadow-sm ring-2 ring-emerald-700/20'
              : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-300 font-medium'
          }`}
        >
          <TrendingUp className="w-4 h-4" />
          <span>Capitalización & Parte Mensual</span>
        </button>

        {appMode !== 'produccion' && (
          <button
            type="button"
            onClick={() => setActiveSubTab('planificacion')}
            className={`px-4 py-2 rounded-xl text-xs transition flex items-center gap-2 cursor-pointer border ${
              activeSubTab === 'planificacion'
                ? 'bg-emerald-800 text-white border-emerald-900 font-semibold shadow-sm ring-2 ring-emerald-700/20'
                : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-300 font-medium'
            }`}
          >
            <Sparkles className="w-4 h-4" />
            <span>Planificación & Escenarios</span>
          </button>
        )}
      </div>

      {activeSubTab === 'capitalizacion' && (
        <CapitalizacionParteMensualView
          potreros={potreros}
          rodeos={rodeos}
          ventas={ventas.length > 0 ? ventas : ventasHacienda}
          laboresSiembras={laboresSiembras}
          tareas={tareas}
          eventosSanitarios={eventosSanitarios}
          movimientosHacienda={movimientosHacienda}
          dolarRef={dolarRef}
          fechaOperacion={fechaOperacion}
          campanaGlobal={campanaGlobal}
          notify={notify}
        />
      )}

      {/* ==================================================================== */}
      {/* SOLAPA 1: TABLERO DINÁMICA DE STOCK, BAJAS Y NACIMIENTOS              */}
      {/* ==================================================================== */}
      {activeSubTab === 'dinamica_stock' && (
        <div className="bg-slate-100/80 rounded-2xl p-4 sm:p-5 border border-slate-200/70 space-y-5">
          {/* Encabezado Limpio de Alto Contraste (superficie blanca + acento esmeralda) */}
          <div className="bg-white border border-slate-200 border-l-4 border-l-emerald-600 rounded-2xl p-5 shadow-xs space-y-4">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 shrink-0">
                  <Activity className="w-5 h-5" />
                </div>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[10px] font-extrabold uppercase tracking-wider text-emerald-800 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200">
                      Auditoría de Población & Hacienda
                    </span>
                    <span className="text-xs text-slate-500 font-medium">· Trazabilidad San José</span>
                  </div>
                  <h3 className="text-lg sm:text-xl font-black text-slate-900 mt-0.5 tracking-tight">
                    Dinámica de Stock, Bajas & Nacimientos
                  </h3>
                </div>
              </div>

              {/* Selector de Período */}
              <div className="flex flex-wrap items-center gap-1.5 bg-slate-100 p-1 rounded-xl border border-slate-200">
                <button
                  type="button"
                  onClick={() => setPeriodoStock('7d')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                    periodoStock === '7d'
                      ? 'bg-emerald-700 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-white/80'
                  }`}
                >
                  Última Semana (7d)
                </button>
                <button
                  type="button"
                  onClick={() => setPeriodoStock('30d')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                    periodoStock === '30d'
                      ? 'bg-emerald-700 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-white/80'
                  }`}
                >
                  Último Mes (30d)
                </button>
                <button
                  type="button"
                  onClick={() => setPeriodoStock('90d')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                    periodoStock === '90d'
                      ? 'bg-emerald-700 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-white/80'
                  }`}
                >
                  Últimos 90 días
                </button>
                <button
                  type="button"
                  onClick={() => setPeriodoStock('cortes')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${
                    periodoStock === 'cortes'
                      ? 'bg-emerald-700 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-white/80'
                  }`}
                >
                  <History className="w-3.5 h-3.5" />
                  <span>Entre Cortes</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPeriodoStock('personalizado')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${
                    periodoStock === 'personalizado'
                      ? 'bg-emerald-700 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-white/80'
                  }`}
                >
                  <Calendar className="w-3.5 h-3.5" />
                  <span>Personalizado</span>
                </button>
              </div>
            </div>

            {/* Sub-barra cuando periodoStock === 'personalizado' */}
            {periodoStock === 'personalizado' && (
              <div className="pt-3 border-t border-slate-200 flex flex-wrap items-center gap-3 text-xs">
                <span className="text-slate-700 font-bold">Rango personalizado:</span>
                <div className="flex items-center gap-1.5">
                  <span className="text-slate-600 font-semibold">Desde:</span>
                  <input
                    type="date"
                    value={customDesde}
                    onChange={(e) => setCustomDesde(e.target.value)}
                    className="bg-white border border-slate-300 text-slate-900 font-bold rounded-lg px-2.5 py-1.5 text-xs"
                  />
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="text-slate-600 font-semibold">Hasta:</span>
                  <input
                    type="date"
                    value={customHasta}
                    onChange={(e) => setCustomHasta(e.target.value)}
                    className="bg-white border border-slate-300 text-slate-900 font-bold rounded-lg px-2.5 py-1.5 text-xs"
                  />
                </div>
              </div>
            )}

            {/* Sub-barra cuando periodoStock === 'cortes' */}
            {periodoStock === 'cortes' && (
              <div className="pt-3 border-t border-slate-200 flex flex-wrap items-center justify-between gap-4 text-xs">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="text-slate-600 font-semibold">Comparar Corte Inicial:</span>
                  <select
                    value={corteDesdeId}
                    onChange={(e) => setCorteDesdeId(e.target.value)}
                    className="bg-white border border-slate-300 text-slate-900 font-semibold rounded-lg px-2.5 py-1.5 text-xs focus:ring-1 focus:ring-emerald-600"
                  >
                    {snapshotsHacienda.length === 0 && <option value="">Sin cortes guardados</option>}
                    {snapshotsHacienda.map((snap) => (
                      <option key={snap.id} value={snap.id}>
                        {formatFechaAR(snap.fecha_corte)} — {Number(snap.total_cabezas || 0).toLocaleString('es-AR')} cab. ({snap.origen || 'Manual'})
                      </option>
                    ))}
                  </select>

                  <span className="text-slate-600 font-semibold">con Corte Final:</span>
                  <select
                    value={corteHastaId}
                    onChange={(e) => setCorteHastaId(e.target.value)}
                    className="bg-white border border-slate-300 text-slate-900 font-semibold rounded-lg px-2.5 py-1.5 text-xs focus:ring-1 focus:ring-emerald-600"
                  >
                    <option value="ACTUAL">Stock Actual en Vivo ({totalCabezasActuales.toLocaleString('es-AR')} cab.)</option>
                    {snapshotsHacienda.map((snap) => (
                      <option key={snap.id} value={snap.id}>
                        {formatFechaAR(snap.fecha_corte)} — {Number(snap.total_cabezas || 0).toLocaleString('es-AR')} cab.
                      </option>
                    ))}
                  </select>
                </div>

                <div className="text-emerald-700 font-bold">
                  {snapshotsHacienda.length} cortes históricos disponibles
                </div>
              </div>
            )}

            {/* Indicador de Rango Activo */}
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 pt-2.5 border-t border-slate-100">
              <div className="flex items-center gap-2">
                <Calendar className="w-3.5 h-3.5 text-emerald-700" />
                <span>Período evaluado:</span>
                <span className="text-slate-900 font-extrabold">
                  {formatFechaAR(rangoStock.desde)} → {formatFechaAR(rangoStock.hasta)}
                </span>
                <span className="text-slate-500">({rangoStock.label})</span>
              </div>
              <div>
                <span>Stock Actual en Campos San José:</span>{' '}
                <span className="text-emerald-800 font-black tabular-nums">{totalCabezasActuales.toLocaleString('es-AR')} cab.</span>
              </div>
            </div>
          </div>

          {/* 4 TARJETAS KPI DE DINÁMICA DE STOCK */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {/* KPI 1: VARIACIÓN NETA DE STOCK */}
            <div className="bg-white rounded-2xl border border-slate-200/90 p-5 shadow-xs space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Variación Neta Stock
                </span>
                <div
                  className={`p-2 rounded-xl ${
                    dinamicaStockData.deltaReal >= 0
                      ? 'bg-emerald-50 text-emerald-600'
                      : 'bg-rose-50 text-rose-600'
                  }`}
                >
                  {dinamicaStockData.deltaReal >= 0 ? (
                    <TrendingUp className="w-4 h-4" />
                  ) : (
                    <TrendingDown className="w-4 h-4" />
                  )}
                </div>
              </div>
              <div className="flex items-baseline gap-2">
                <span
                  className={`text-2xl font-black tabular-nums ${
                    dinamicaStockData.deltaReal >= 0 ? 'text-emerald-700' : 'text-rose-700'
                  }`}
                >
                  {dinamicaStockData.deltaReal >= 0 ? '+' : ''}
                  {dinamicaStockData.deltaReal.toLocaleString('es-AR')} cab.
                </span>
                <span
                  className={`text-xs font-bold px-2 py-0.5 rounded-full ${
                    dinamicaStockData.deltaReal >= 0
                      ? 'bg-emerald-100 text-emerald-800'
                      : 'bg-rose-100 text-rose-800'
                  }`}
                >
                  {dinamicaStockData.deltaReal >= 0 ? '+' : ''}
                  {dinamicaStockData.pctVariacion}%
                </span>
              </div>
              <div className="text-xs text-slate-500 pt-1 border-t border-slate-100 flex items-center justify-between">
                <span>Inicio: {dinamicaStockData.stockInicial.toLocaleString('es-AR')} cab.</span>
                <span>Fin: {dinamicaStockData.stockFinal.toLocaleString('es-AR')} cab.</span>
              </div>
            </div>

            {/* KPI 2: NACIMIENTOS / ALTAS */}
            <div className="bg-white rounded-2xl border border-slate-200/90 p-5 shadow-sm space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Nacimientos & Altas
                </span>
                <div className="p-2 rounded-xl bg-emerald-50 text-emerald-600">
                  <Baby className="w-4 h-4" />
                </div>
              </div>
              <div className="flex items-baseline gap-2">
                <span className="text-2xl font-black tabular-nums text-emerald-700">
                  +{dinamicaStockData.totalAltas.toLocaleString('es-AR')} cab.
                </span>
                {dinamicaStockData.totalNacimientos > 0 && (
                  <span className="text-[11px] font-bold text-emerald-800 bg-emerald-100 px-2 py-0.5 rounded-full">
                    {dinamicaStockData.totalNacimientos} pariciones
                  </span>
                )}
              </div>
              <div className="text-xs text-slate-500 pt-1 border-t border-slate-100 truncate">
                {Object.keys(dinamicaStockData.nacimientosPorRodeo).length > 0 ? (
                  <span>
                    Rodeos:{' '}
                    {Object.entries(dinamicaStockData.nacimientosPorRodeo)
                      .slice(0, 2)
                      .map(([r, c]) => `${r} (${c})`)
                      .join(', ')}
                  </span>
                ) : (
                  <span>Sin nuevos terneros en este período</span>
                )}
              </div>
            </div>

            {/* KPI 3: BAJAS / MORTANDAD */}
            <div className="bg-white rounded-2xl border border-slate-200/90 p-5 shadow-sm space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Bajas & Mortandad
                </span>
                <div className="p-2 rounded-xl bg-rose-50 text-rose-600">
                  <Skull className="w-4 h-4" />
                </div>
              </div>
              <div className="flex items-baseline gap-2">
                <span className="text-2xl font-black tabular-nums text-rose-700">
                  -{dinamicaStockData.totalBajas.toLocaleString('es-AR')} cab.
                </span>
                <span className="text-xs font-bold text-rose-800 bg-rose-100 px-2 py-0.5 rounded-full">
                  Tasa: {dinamicaStockData.tasaMortandad}%
                </span>
              </div>
              <div className="text-xs text-slate-500 pt-1 border-t border-slate-100 truncate">
                {Object.keys(dinamicaStockData.bajasPorCategoria).length > 0 ? (
                  <span>
                    Afectados:{' '}
                    {Object.entries(dinamicaStockData.bajasPorCategoria)
                      .slice(0, 2)
                      .map(([cat, c]) => `${cat} (${c})`)
                      .join(', ')}
                  </span>
                ) : (
                  <span>0 bajas registradas en el período</span>
                )}
              </div>
            </div>

            {/* KPI 4: VENTAS / REMISIONES EXTERNAS */}
            <div className="bg-white rounded-2xl border border-slate-200/90 p-5 shadow-sm space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Ventas / Salidas
                </span>
                <div className="p-2 rounded-xl bg-blue-50 text-blue-600">
                  <Truck className="w-4 h-4" />
                </div>
              </div>
              <div className="flex items-baseline gap-2">
                <span className="text-2xl font-black tabular-nums text-blue-700">
                  {dinamicaStockData.totalVentas.toLocaleString('es-AR')} cab.
                </span>
                <span className="text-xs font-semibold text-slate-500">
                  remitidas
                </span>
              </div>
              <div className="text-xs text-slate-500 pt-1 border-t border-slate-100 truncate">
                {dinamicaStockData.totalVentas > 0 ? (
                  <span>Salidas a feria o frigorífico</span>
                ) : (
                  <span>Sin salidas comerciales en el período</span>
                )}
              </div>
            </div>
          </div>

          {/* COMPOSICIÓN DEL RODEO, EMBUDO REPRODUCTIVO Y RESUMEN DE SALIDAS */}
          <div className="bg-white rounded-2xl border border-slate-200/90 p-5 sm:p-6 shadow-xs space-y-5">
            {(() => {
              let cVacas = 0;
              let cTern = 0;
              let cVaq = 0;
              let cToros = 0;
              let cCut = 0;
              (rodeos || []).forEach((r) => {
                cVacas += parseInt(r.vacas, 10) || 0;
                const tm = parseInt(r.terneros_m ?? r.terneros_machos, 10) || 0;
                const th = parseInt(r.terneros_h ?? r.terneros_hembras, 10) || 0;
                cTern += tm + th > 0 ? tm + th : parseInt(r.terneros, 10) || 0;
                cVaq += parseInt(r.vaquillonas_reposicion, 10) || 0;
                cToros += (parseInt(r.toros_padres, 10) || 0) + (parseInt(r.toritos, 10) || 0);
                cCut += parseInt(r.vacas_cut, 10) || 0;
              });
              const totalComp = Math.max(1, cVacas + cTern + cVaq + cToros + cCut);
              const categoriasComp = [
                { label: 'Vacas Cría', count: cVacas, bar: 'bg-emerald-700' },
                { label: 'Terneros al pie', count: cTern, bar: 'bg-sky-600' },
                { label: 'Vaquillonas Reposición', count: cVaq, bar: 'bg-purple-600' },
                { label: 'Toros', count: cToros, bar: 'bg-amber-500' },
                { label: 'CUT / Refugo', count: cCut, bar: 'bg-rose-500' },
              ].filter((c) => c.count > 0);

              const vientresTot = cVacas + cVaq;
              const pctParicion = vientresTot > 0 ? Math.min(100, Math.round((cTern / vientresTot) * 100)) : 0;
              const faltanParir = Math.max(0, cVacas - cTern);
              const ventasCab = (ventas || []).reduce((acc, v) => acc + (Number(v.cantidad_cabezas) || 0), 0);
              const ventasKg = (ventas || []).reduce((acc, v) => acc + (Number(v.kilos_totales) || 0), 0);

              return (
                <>
                  {/* 1. Composición Actual del Rodeo */}
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100">
                      <div>
                        <h3 className="text-base font-extrabold text-slate-900">
                          Composición Actual del Rodeo
                        </h3>
                        <p className="text-xs text-slate-500">
                          Distribución por categoría sobre {totalComp.toLocaleString('es-AR')} cabezas activas
                        </p>
                      </div>
                      <span className="text-xs font-black text-emerald-800 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-full tabular-nums">
                        {totalComp.toLocaleString('es-AR')} cab.
                      </span>
                    </div>

                    <div className="space-y-2.5">
                      {categoriasComp.map((cat) => {
                        const pct = Math.round((cat.count / totalComp) * 1000) / 10;
                        return (
                          <div key={cat.label} className="space-y-1">
                            <div className="flex items-center justify-between text-xs gap-2">
                              <span className="font-bold text-slate-800">{cat.label}</span>
                              <span className="tabular-nums font-black text-slate-900 whitespace-nowrap">
                                {cat.count.toLocaleString('es-AR')} cab.{' '}
                                <span className="text-[11px] font-semibold text-slate-500">({pct}%)</span>
                              </span>
                            </div>
                            <div className="h-2.5 w-full bg-slate-100 rounded-full overflow-hidden">
                              <div
                                className={`h-full rounded-full ${cat.bar}`}
                                style={{ width: `${Math.max(pct, 1.5)}%` }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* 2. Embudo Reproductivo de la Campaña */}
                  <div className="pt-4 border-t border-slate-200/80 space-y-3">
                    <h4 className="text-xs font-black uppercase tracking-wider text-slate-700">
                      Embudo Reproductivo de la Campaña
                    </h4>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 tabular-nums">
                      <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                        <div className="text-[10px] font-bold uppercase text-slate-500">1. Vientres / Servicio</div>
                        <div className="text-xl font-black text-slate-950 mt-0.5">
                          {vientresTot.toLocaleString('es-AR')} cab.
                        </div>
                        <div className="text-[11px] text-slate-600 mt-0.5">
                          {cVacas} vacas · {cVaq} vaquillonas
                        </div>
                      </div>
                      <div className="p-3.5 rounded-xl bg-emerald-50/70 border border-emerald-200">
                        <div className="text-[10px] font-bold uppercase text-emerald-800">2. Relación Terneros / Vientres</div>
                        <div className="text-xl font-black text-emerald-900 mt-0.5">
                          {pctParicion}%
                        </div>
                        <div className="text-[11px] text-emerald-800 mt-0.5">
                          {cTern.toLocaleString('es-AR')} terneros al pie registrados
                        </div>
                      </div>
                      <div className="p-3.5 rounded-xl bg-amber-50/70 border border-amber-200">
                        <div className="text-[10px] font-bold uppercase text-amber-800">3. Diferencia / Por Parir o Vacías</div>
                        <div className="text-xl font-black text-amber-950 mt-0.5">
                          {faltanParir.toLocaleString('es-AR')} vacas
                        </div>
                        <div className="text-[11px] text-amber-900 mt-0.5">
                          Brecha entre vacas y terneros al pie
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* 3. Resumen Compacto de Salidas de Campaña */}
                  <div className="pt-4 border-t border-slate-200/80 grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs tabular-nums">
                    <div className="px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2">
                      <span className="font-bold text-slate-600">Ventas Acumuladas</span>
                      <span className="font-black text-slate-900 whitespace-nowrap">
                        {ventasCab > 0 ? ventasCab : dinamicaStockData.totalVentas} cab.
                        {ventasKg > 0 ? ` · ${Math.round(ventasKg).toLocaleString('es-AR')} kg` : ''}
                      </span>
                    </div>
                    <div className="px-3.5 py-2.5 rounded-xl bg-emerald-50/60 border border-emerald-200 flex items-center justify-between gap-2">
                      <span className="font-bold text-emerald-800">Altas / Nacimientos</span>
                      <span className="font-black text-emerald-900 whitespace-nowrap">
                        +{dinamicaStockData.totalAltas.toLocaleString('es-AR')} cab.
                      </span>
                    </div>
                    <div className="px-3.5 py-2.5 rounded-xl bg-rose-50/60 border border-rose-200 flex items-center justify-between gap-2">
                      <span className="font-bold text-rose-800">Mortandad (meta &lt;2.5%)</span>
                      <span className="font-black text-rose-900 whitespace-nowrap">
                        {dinamicaStockData.tasaMortandad}%
                      </span>
                    </div>
                  </div>
                </>
              );
            })()}

            {/* TABLA COMPACTA DE RESUMEN POR MES / PERÍODO */}
            <div className="pt-4 border-t border-slate-200/80 space-y-2.5">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-black uppercase tracking-wider text-slate-700">
                  Resumen por Mes / Período
                </h4>
                <span className="text-[11px] text-slate-500 font-medium">
                  Cierre acumulado en cabezas
                </span>
              </div>
              <div className="overflow-x-auto rounded-xl border border-slate-200">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-[10px] uppercase tracking-wider text-slate-600">
                      <th className="py-2 px-3 text-left font-extrabold">Mes / Período</th>
                      <th className="py-2 px-3 text-right font-extrabold">Stock Inicial</th>
                      <th className="py-2 px-3 text-right font-extrabold text-emerald-800">Altas (+)</th>
                      <th className="py-2 px-3 text-right font-extrabold text-rose-800">Bajas / Ventas (-)</th>
                      <th className="py-2 px-3 text-right font-extrabold">Variación Neta</th>
                      <th className="py-2 px-3 text-right font-extrabold text-slate-900">Stock Final</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 bg-white">
                    {dinamicaStockData.buckets.map((b) => (
                      <tr key={`row-${b.id}`} className="hover:bg-slate-50/80 transition">
                        <td className="py-2 px-3 font-bold text-slate-900">{b.label}</td>
                        <td className="py-2 px-3 text-right font-semibold text-slate-600 tabular-nums">
                          {Number(b.stockInicial || 0).toLocaleString('es-AR')}
                        </td>
                        <td className="py-2 px-3 text-right font-bold text-emerald-700 tabular-nums">
                          {b.altas > 0 ? `+${b.altas.toLocaleString('es-AR')}` : '0'}
                        </td>
                        <td className="py-2 px-3 text-right font-bold text-rose-700 tabular-nums">
                          {b.egresos > 0 ? `-${b.egresos.toLocaleString('es-AR')}` : '0'}
                        </td>
                        <td className="py-2 px-3 text-right font-extrabold tabular-nums">
                          <span
                            className={
                              b.neto > 0
                                ? 'text-emerald-700'
                                : b.neto < 0
                                ? 'text-rose-700'
                                : 'text-slate-500'
                            }
                          >
                            {b.neto > 0 ? `+${b.neto.toLocaleString('es-AR')}` : b.neto.toLocaleString('es-AR')}
                          </span>
                        </td>
                        <td className="py-2 px-3 text-right font-black text-slate-900 tabular-nums">
                          {Number(b.stockFinal || 0).toLocaleString('es-AR')} cab.
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="bg-slate-50 border-t border-slate-200 font-black text-slate-900">
                      <td className="py-2 px-3">Total Período</td>
                      <td className="py-2 px-3 text-right tabular-nums text-slate-700">
                        {dinamicaStockData.stockInicial.toLocaleString('es-AR')}
                      </td>
                      <td className="py-2 px-3 text-right tabular-nums text-emerald-700">
                        +{dinamicaStockData.totalAltas.toLocaleString('es-AR')}
                      </td>
                      <td className="py-2 px-3 text-right tabular-nums text-rose-700">
                        -{(dinamicaStockData.totalBajas + dinamicaStockData.totalVentas).toLocaleString('es-AR')}
                      </td>
                      <td className="py-2 px-3 text-right tabular-nums">
                        <span className={dinamicaStockData.deltaReal >= 0 ? 'text-emerald-700' : 'text-rose-700'}>
                          {dinamicaStockData.deltaReal >= 0 ? '+' : ''}
                          {dinamicaStockData.deltaReal.toLocaleString('es-AR')}
                        </span>
                      </td>
                      <td className="py-2 px-3 text-right tabular-nums text-emerald-900">
                        {dinamicaStockData.stockFinal.toLocaleString('es-AR')} cab.
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>

            {/* Comentario / Diagnóstico de la dinámica */}
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80 flex items-center justify-between text-xs text-slate-700">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                <span>
                  {dinamicaStockData.deltaReal >= 0
                    ? `Variación neta del rodeo: +${dinamicaStockData.deltaReal} cabezas en el período.`
                    : `Variación neta del rodeo: ${dinamicaStockData.deltaReal} cabezas en el período.`}
                </span>
              </div>
              <span className="text-slate-400 text-[11px]">
                Tasa mortandad: <strong className="text-slate-700">{dinamicaStockData.tasaMortandad}%</strong> (Objetivo anual &lt; 2.5%)
              </span>
            </div>
          </div>

          {/* TABLA DETALLADA DE EVENTOS DE MOVIMIENTOS / BAJAS */}
          <div className="bg-white rounded-2xl border border-slate-200/90 shadow-sm overflow-hidden space-y-0">
            {/* Cabecera y Filtros de la Tabla */}
            <div className="p-4 sm:p-5 border-b border-slate-200 flex flex-col md:flex-row md:items-center justify-between gap-3 bg-slate-50/50">
              <div>
                <h3 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                  Detalle de Movimientos, Bajas & Novedades
                  <span className="text-xs font-bold text-slate-500 bg-white px-2 py-0.5 rounded-full border border-slate-200">
                    {eventosStockFiltrados.length} eventos
                  </span>
                </h3>
                <p className="text-xs text-slate-500">
                  Bitácora de campo registrada en mangas, potreros y recorridas sanitarias
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {/* Buscador */}
                <div className="relative">
                  <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    placeholder="Buscar por rodeo, causa..."
                    value={busquedaTablaStock}
                    onChange={(e) => setBusquedaTablaStock(e.target.value)}
                    className="pl-8 pr-3 py-1.5 text-xs rounded-xl border border-slate-200 bg-white focus:outline-none focus:ring-1 focus:ring-emerald-500 w-48"
                  />
                </div>

                {/* Filtros por Tipo */}
                <div className="flex items-center gap-1 bg-white p-1 rounded-xl border border-slate-200 text-xs">
                  {['TODOS', 'NACIMIENTO', 'BAJA', 'VENTA', 'INTERNO'].map((tipo) => (
                    <button
                      key={tipo}
                      type="button"
                      onClick={() => setFiltroTipoTablaStock(tipo)}
                      className={`px-2.5 py-1 rounded-lg font-bold text-[11px] transition ${
                        filtroTipoTablaStock === tipo
                          ? 'bg-emerald-950 text-emerald-300 shadow-sm'
                          : 'text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      {tipo === 'TODOS'
                        ? 'Todos'
                        : tipo === 'NACIMIENTO'
                        ? 'Nacimientos'
                        : tipo === 'BAJA'
                        ? 'Bajas'
                        : tipo === 'VENTA'
                        ? 'Ventas'
                        : 'Internos'}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Tabla */}
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-100/70 text-[10px] font-black uppercase tracking-wider text-slate-600">
                    <th className="py-2.5 px-4">Fecha</th>
                    <th className="py-2.5 px-4">Tipo de Movimiento</th>
                    <th className="py-2.5 px-4">Rodeo</th>
                    <th className="py-2.5 px-4">Categoría</th>
                    <th className="py-2.5 px-4 text-right">Cabezas</th>
                    <th className="py-2.5 px-4">Motivo / Causa / Observaciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {eventosStockFiltrados.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-slate-400">
                        <Activity className="w-8 h-8 mx-auto mb-2 text-slate-300" />
                        <p className="font-bold text-slate-600">No hay movimientos registrados en este período.</p>
                        <p className="text-[11px] text-slate-400">
                          Probá cambiando el período a 'Últimos 90 días' o agregando novedades desde la solapa de Rodeos.
                        </p>
                      </td>
                    </tr>
                  ) : (
                    eventosStockFiltrados.map((m, idx) => {
                      const tipoRaw = (m.tipo_movimiento || '').toLowerCase();
                      const isNacimiento = tipoRaw.includes('nacimiento') || tipoRaw.includes('alta') || tipoRaw.includes('ingreso');
                      const isBaja = tipoRaw.includes('mortandad') || tipoRaw.includes('baja') || tipoRaw.includes('muert') || tipoRaw.includes('consumo');
                      const isVenta = tipoRaw.includes('venta') || tipoRaw.includes('salida') || tipoRaw.includes('remisi');

                      let badgeClass = 'bg-slate-100 text-slate-800 border-slate-200';
                      if (isNacimiento) badgeClass = 'bg-emerald-50 text-emerald-800 border-emerald-200';
                      else if (isBaja) badgeClass = 'bg-rose-50 text-rose-800 border-rose-200';
                      else if (isVenta) badgeClass = 'bg-blue-50 text-blue-800 border-blue-200';

                      const fechaStr = formatFechaAR(m.fecha || m.fecha_movimiento || m.created_at);
                      const cabezas = Number(m.cantidad_cabezas) || 0;

                      return (
                        <tr key={m.id || idx} className="hover:bg-slate-50/80 transition-colors">
                          <td className="py-2.5 px-4 font-bold text-slate-800 whitespace-nowrap">
                            {fechaStr}
                          </td>
                          <td className="py-2.5 px-4">
                            <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${badgeClass}`}>
                              {isNacimiento ? '🌱 ' : isBaja ? '✝ ' : isVenta ? '🚚 ' : '⇄ '}
                              {m.tipo_movimiento || 'Movimiento'}
                            </span>
                          </td>
                          <td className="py-2.5 px-4 font-bold text-slate-900">
                            {m.rodeo_nombre || '—'}
                          </td>
                          <td className="py-2.5 px-4 text-slate-700 font-medium">
                            {m.categoria_afectada || 'General'}
                          </td>
                          <td className="py-2.5 px-4 text-right tabular-nums whitespace-nowrap">
                            <span
                              className={`font-black text-sm ${
                                isNacimiento
                                  ? 'text-emerald-700'
                                  : isBaja
                                  ? 'text-rose-700'
                                  : isVenta
                                  ? 'text-blue-700'
                                  : 'text-slate-800'
                              }`}
                            >
                              {isNacimiento ? '+' : isBaja || isVenta ? '-' : ''}
                              {cabezas.toLocaleString('es-AR')}
                            </span>
                            <span className="text-[10px] text-slate-400 ml-1">cab.</span>
                          </td>
                          <td className="py-2.5 px-4 text-slate-600 text-xs max-w-md truncate">
                            {m.motivo_observaciones || m.observaciones || '—'}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

        </div>
      )}

      {/* ==================================================================== */}
      {/* SOLAPA 2: COSTOS & EFICIENCIA GANADERA                               */}
      {/* ==================================================================== */}
      {activeSubTab === 'planificacion' && (() => {
        const tc = resolveDolarVenta(dolarRef);
        const gastosUsd = (gastos || []).reduce((acc, g) => acc + getGastoUsd(g, tc), 0);
        const siembrasUsd = (laboresSiembras || []).reduce((acc, l) => acc + getSiembraCostoUsd(l, tc), 0);
        const gastoTotalUsd = gastosUsd + siembrasUsd;
        const gastoTotalArs = gastoTotalUsd * tc;
        const metV = calcularMetricasVentas(ventas || [], tc);
        const pe = calcularPuntoEquilibrioGanadero({
          gastoTotalArs,
          gastoTotalUsd,
          ingresosNetosVentasArs: metV.ingresosNetosArs,
          ingresosNetosVentasUsd: metV.ingresosNetosUsd,
          cabezasVendidas: metV.cabezasTotales,
          kilosVendidos: metV.kilosTotales,
          dolarVenta: tc,
        });
        const totalHa = (potreros || []).reduce((acc, p) => acc + (Number(p.hectareas) || 0), 0) || 2068.1;
        const totalCab = (rodeos || []).reduce(
          (acc, r) =>
            acc +
            (Number(r.vacas) || 0) +
            (Number(r.terneros) || 0) +
            (Number(r.toros_padres) || 0) +
            (Number(r.toritos) || 0) +
            (Number(r.vacas_cut) || 0) +
            (Number(r.vaquillonas_reposicion) || 0),
          0
        ) || 1996;
        const vacasTot = (rodeos || []).reduce((acc, r) => acc + (Number(r.vacas) || 0), 0) || 978;

        return (
          <SimuladorEscenariosPanel
            resumenFinanciero={{
              gastoTotalUsd,
              gastoTotalArs,
              ingresosVentasUsd: metV.ingresosNetosUsd,
              ingresosVentasArs: metV.ingresosNetosArs,
              cabezasVendidas: metV.cabezasTotales,
              puntoEquilibrio: pe,
            }}
            totalCabezasActivas={totalCab}
            vacasActivas={vacasTot}
            totalHectareas={totalHa}
            dolarRef={tc}
            gastos={gastos}
            ventas={ventas}
            laboresSiembras={laboresSiembras}
            rodeos={rodeos}
            potreros={potreros}
            eventosSanitarios={eventosSanitarios}
            registrosLluvias={registrosLluvias}
            sharedCopilotMessages={sharedCopilotMessages}
            onChangeSharedCopilotMessages={setSharedCopilotMessages}
            onSimuladorContextChange={setLiveSimuladorContext}
            notify={notify}
          />
        );
      })()}

      {activeSubTab === 'costos_eficiencia' && (
        <CostosMargenesPanel
          resumenEficiencia={resumenEficiencia}
          campanaEficiencia={campanaEficiencia}
          dolarRef={dolarRef}
          gastos={effectiveGastos}
          laboresSiembras={laboresSiembras}
          ventas={effectiveVentas}
          fechaOperacion={fechaOperacion}
        />
      )}

      {/* ==================================================================== */}
      {/* SOLAPA 3: COPILOTO ESTRATÉGICO IA (CHAT ÚNICO CON DATOS REALES)      */}
      {/* ==================================================================== */}
      {activeSubTab === 'mesa_ia' && (
        <CopilotoEjecutivoChat
          gastos={gastos}
          ventas={ventas}
          laboresSiembras={laboresSiembras}
          rodeos={rodeos}
          potreros={potreros}
          eventosSanitarios={eventosSanitarios}
          registrosLluvias={registrosLluvias}
          dolarRef={dolarRef}
          simuladorContext={liveSimuladorContext}
          sharedMessages={sharedCopilotMessages}
          onChangeSharedMessages={setSharedCopilotMessages}
          notify={notify}
        />
      )}

      {/* ==================================================================== */}
      {/* 2. EFICIENCIA PRODUCTIVA: CRUCE FORRAJERO (EV + SIEMBRAS), TAREAS,   */}
      {/*    CARGA Y DESCANSO DE POTREROS Y BENCHMARK DE RODEOS                */}
      {/* ==================================================================== */}
      {activeSubTab === 'dinamica_stock' && (
        <div className="space-y-6">
          {(() => {
            // Cruce Forrajero: EV totales vs Receptividad estimada (Siembras activas + Campo Natural útil)
            const siembrasActivasList = (laboresSiembras || []).filter(
              (s) => !(s.vigencia === 'Histórica' || s.archivada === true || s.archivado === true)
            );
            const haSembradasActivas = siembrasActivasList.reduce(
              (acc, s) => acc + (Number(s.ha_sembradas || s.hectareas || s.superficie_ha) || 0),
              0
            );
            const evTotales = (rodeos || []).reduce((acc, r) => {
              const v = parseInt(r.vacas, 10) || 0;
              const tm = parseInt(r.terneros_m ?? r.terneros_machos, 10) || 0;
              const th = parseInt(r.terneros_h ?? r.terneros_hembras, 10) || 0;
              const t = tm + th > 0 ? tm + th : parseInt(r.terneros, 10) || 0;
              const to = (parseInt(r.toros_padres, 10) || 0) + (parseInt(r.toritos, 10) || 0);
              const vq = parseInt(r.vaquillonas_reposicion, 10) || 0;
              const vc = parseInt(r.vacas_cut, 10) || 0;
              return acc + v * 1.0 + t * 0.4 + to * 1.3 + vq * 0.75 + vc * 0.85;
            }, 0);
            const totalCabActivas = (rodeos || []).reduce((acc, r) => {
              const v = parseInt(r.vacas, 10) || 0;
              const tm = parseInt(r.terneros_m ?? r.terneros_machos, 10) || 0;
              const th = parseInt(r.terneros_h ?? r.terneros_hembras, 10) || 0;
              const t = tm + th > 0 ? tm + th : parseInt(r.terneros, 10) || 0;
              const to = (parseInt(r.toros_padres, 10) || 0) + (parseInt(r.toritos, 10) || 0);
              const vq = parseInt(r.vaquillonas_reposicion, 10) || 0;
              const vc = parseInt(r.vacas_cut, 10) || 0;
              return acc + v + t + to + vq + vc;
            }, 0);
            const haTotalesCampo = (potreros || []).reduce((acc, p) => acc + (Number(p.hectareas) || 0), 0) || 2068.1;
            const haUtiles = 1653;
            const haCampoNaturalUtil = Math.max(0, haUtiles - haSembradasActivas);
            const receptividadEv = Math.round((haSembradasActivas * 1.45 + haCampoNaturalUtil * 0.78) * 10) / 10;
            const evPorHaUtil = haUtiles > 0 ? evTotales / haUtiles : 0;
            const cabPorHaTotal = haTotalesCampo > 0 ? totalCabActivas / haTotalesCampo : 0;
            const pctUsoReceptividad = receptividadEv > 0 ? Math.min(130, Math.round((evTotales / receptividadEv) * 100)) : 0;

            // Cumplimiento Operativo por Rubro (Cuaderno de Campo)
            const rubrosMap = {
              'Campo & Mantenimiento': { total: 0, comp: 0 },
              'Sanidad & Reprod.': { total: 0, comp: 0 },
              Compras: { total: 0, comp: 0 },
              Gestión: { total: 0, comp: 0 },
            };
            (tareas || []).forEach((t) => {
              const txt = `${t.observaciones || ''} ${t.categoria || ''} ${t.titulo || ''}`.toLowerCase();
              let bucket = 'Campo & Mantenimiento';
              if (txt.includes('lista de compras') || txt.includes('compra')) bucket = 'Compras';
              else if (txt.includes('gestión') || txt.includes('decision') || txt.includes('reunion')) bucket = 'Gestión';
              else if (txt.includes('sanidad') || txt.includes('vacun') || txt.includes('tacto') || txt.includes('veterin')) bucket = 'Sanidad & Reprod.';
              rubrosMap[bucket].total += 1;
              if (t.completada || t.estado === 'completada') rubrosMap[bucket].comp += 1;
            });
            const rubrosTareas = Object.entries(rubrosMap).map(([label, st]) => ({
              label,
              ...st,
              pct: st.total > 0 ? Math.round((st.comp / st.total) * 100) : 0,
            }));

            return (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                {/* Tarjeta 1: Cruce Forrajero (EV + Siembras + Carga Soportada) */}
                <div className="bg-white rounded-2xl border border-slate-200/90 border-t-[3px] border-t-emerald-600 p-5 shadow-sm space-y-3 tabular-nums">
                  <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
                    <div>
                      <h3 className="text-sm font-extrabold text-slate-950">
                        Cruce Forrajero: EV, Siembras &amp; Carga Soportada
                      </h3>
                      <p className="text-[11px] text-slate-500">
                        Demanda animal actual vs. receptividad con verdeos/pasturas implantadas.
                      </p>
                    </div>
                    <span
                      className={`px-2.5 py-1 rounded-full text-[11px] font-black border ${
                        pctUsoReceptividad > 100
                          ? 'bg-amber-50 text-amber-800 border-amber-200'
                          : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                      }`}
                    >
                      {pctUsoReceptividad}% uso
                    </span>
                  </div>

                  <div className="grid grid-cols-3 gap-3">
                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80">
                      <div className="text-[10px] font-bold uppercase text-slate-500">EV Totales</div>
                      <div className="text-lg font-black text-slate-950 mt-0.5">
                        {evTotales.toLocaleString('es-AR', { maximumFractionDigits: 1 })}
                      </div>
                      <div className="text-[10px] text-slate-500">{evPorHaUtil.toFixed(2)} EV/ha útil</div>
                    </div>
                    <div className="p-3 rounded-xl bg-emerald-50/60 border border-emerald-200/80">
                      <div className="text-[10px] font-bold uppercase text-emerald-800">Receptividad Est.</div>
                      <div className="text-lg font-black text-emerald-900 mt-0.5">
                        {receptividadEv.toLocaleString('es-AR', { maximumFractionDigits: 1 })} EV
                      </div>
                      <div className="text-[10px] text-emerald-800">
                        {cabPorHaTotal.toFixed(2)} cab/ha GIS
                      </div>
                    </div>
                    <div className="p-3 rounded-xl bg-sky-50/60 border border-sky-200/80">
                      <div className="text-[10px] font-bold uppercase text-sky-800">Siembras Activas</div>
                      <div className="text-lg font-black text-sky-900 mt-0.5">
                        {haSembradasActivas.toLocaleString('es-AR', { maximumFractionDigits: 1 })} ha
                      </div>
                      <div className="text-[10px] text-sky-800">{siembrasActivasList.length} lotes activos</div>
                    </div>
                  </div>
                </div>

                {/* Tarjeta 2: Cumplimiento Operativo por Rubro (Cuaderno de Campo) */}
                <div className="bg-white rounded-2xl border border-slate-200/90 border-t-[3px] border-t-sky-600 p-5 shadow-sm space-y-3 tabular-nums">
                  <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
                    <div>
                      <h3 className="text-sm font-extrabold text-slate-950">
                        Cumplimiento Operativo por Rubro
                      </h3>
                      <p className="text-[11px] text-slate-500">
                        Ejecución real de tareas completadas vs. totales del Cuaderno de Campo.
                      </p>
                    </div>
                    <span className="text-xs font-bold text-slate-700">
                      {(tareas || []).filter((t) => t.completada || t.estado === 'completada').length} /{' '}
                      {(tareas || []).length}
                    </span>
                  </div>

                  <div className="space-y-2.5">
                    {rubrosTareas.map((rt) => (
                      <div key={rt.label} className="space-y-1 text-xs">
                        <div className="flex items-center justify-between">
                          <span className="font-bold text-slate-800">{rt.label}</span>
                          <span className="font-bold text-slate-700">
                            {rt.comp} / {rt.total}{' '}
                            <span className="text-emerald-700">({rt.pct}%)</span>
                          </span>
                        </div>
                        <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                          <div
                            className="h-full bg-sky-600 rounded-full"
                            style={{ width: `${Math.max(rt.pct, rt.comp > 0 ? 4 : 0)}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            );
          })()}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Gráfico Comparativo EV/ha vs Receptividad Objetivo */}
        <div className="lg:col-span-8 bg-white rounded-2xl border border-slate-200/90 p-5 sm:p-6 shadow-sm space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
            <div>
              <h3 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                Carga Actual (EV/ha) vs. Receptividad Objetivo
              </h3>
              <p className="text-xs text-slate-500">
                Balance forrajero de los principales potreros en pastoreo
              </p>
            </div>
            <div className="flex items-center gap-3 text-xs font-bold">
              <span className="flex items-center gap-1.5">
                <span className="w-3 h-3 rounded-sm bg-emerald-800" />
                Carga EV/ha
              </span>
              <span className="flex items-center gap-1.5">
                <span className="w-3 h-3 rounded-sm bg-slate-300" />
                Obj. 0.90 EV/ha
              </span>
            </div>
          </div>

          {/* Gráfico de Barras SVG Interactivo (ocupados primero, vacíos con barra 0%) */}
          <div className="space-y-2.5 max-h-[360px] overflow-y-auto pr-1">
            {[...metricasPotreros]
              .sort((a, b) => (Number(b.cargaEvHa) || 0) - (Number(a.cargaEvHa) || 0))
              .slice(0, 14)
              .map((p) => {
                const maxVal = 2.0;
                const cargaNum = Number(p.cargaEvHa) || 0;
                const wCarga = cargaNum > 0 ? Math.min(100, Math.round((cargaNum / maxVal) * 100)) : 0;
                const isSobre = cargaNum > p.receptividadObj;

                return (
                  <div key={p.numero} className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/80 space-y-1">
                    <div className="flex items-center justify-between gap-2 text-xs font-bold text-slate-800">
                      <span className="truncate min-w-0">
                        P#{p.numero} {p.nombre} ({p.ha} ha · {p.ambiente})
                      </span>
                      <span className="tabular-nums font-black text-slate-900 whitespace-nowrap shrink-0">
                        {p.cargaEvHa} EV/ha{' '}
                        <span className="text-[10px] font-normal text-slate-400">
                          / obj {p.receptividadObj}
                        </span>
                      </span>
                    </div>
                    <div className="space-y-1">
                      <div className="w-full bg-slate-200 h-2 rounded-full overflow-hidden relative">
                        <div
                          className={`h-full rounded-full transition-all ${
                            isSobre ? 'bg-amber-600' : 'bg-emerald-800'
                          }`}
                          style={{ width: cargaNum > 0 ? `${Math.max(wCarga, 2)}%` : '0%' }}
                        />
                      </div>
                    </div>
                  </div>
                );
              })}
          </div>
        </div>

        {/* Ranking de Días de Descanso */}
        <div className="lg:col-span-4 bg-white rounded-2xl border border-slate-200/90 p-5 sm:p-6 shadow-sm space-y-4">
          <div className="pb-3 border-b border-slate-100">
            <h3 className="text-base font-extrabold text-slate-900">
              Ranking de Descanso
            </h3>
            <p className="text-xs text-slate-500">Potreros libres listos para entrar</p>
          </div>

          <div className="space-y-2 max-h-[360px] overflow-y-auto pr-1">
            {potrerosPorDescanso.slice(0, 10).map((p, idx) => (
              <div
                key={p.numero}
                className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className="w-5 h-5 rounded-full bg-emerald-100 text-emerald-900 text-[10px] font-black flex items-center justify-center shrink-0">
                    {idx + 1}
                  </span>
                  <div className="min-w-0">
                    <div className="text-xs font-black text-slate-800 truncate">
                      P#{p.numero} {p.nombre}
                    </div>
                    <div className="text-[10px] text-slate-500 truncate">
                      {p.ha} ha · {p.recurso}
                    </div>
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <span
                    className={`inline-block whitespace-nowrap shrink-0 px-2 py-0.5 rounded-full text-xs font-extrabold ${
                      p.diasDescanso > 0 && p.diasDescanso !== 45
                        ? p.diasDescanso >= 45
                          ? 'bg-emerald-100 text-emerald-900'
                          : 'bg-amber-100 text-amber-900'
                        : p.diasDescanso === 45
                        ? 'bg-slate-100 text-slate-700 border border-slate-200'
                        : 'bg-slate-200 text-slate-600'
                    }`}
                  >
                    {p.diasDescanso === 45
                      ? 'Libre'
                      : p.diasDescanso > 0
                      ? `${p.diasDescanso}d descanso`
                      : 'En pastoreo'}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* ==================================================================== */}
      {/* 3. BENCHMARK ENTRE RODEOS & CONDICIÓN CORPORAL (★)                   */}
      {/* ==================================================================== */}
      <div className="bg-white rounded-2xl border border-slate-200/90 p-5 sm:p-6 shadow-sm space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
          <div>
            <h3 className="text-base font-extrabold text-slate-900">
              Benchmark entre Rodeos ({rodeos.length} Tropas Activas)
            </h3>
            <p className="text-xs text-slate-500">
              Comparativa de condición corporal (★), tamaño de tropa y eficiencia reproductiva
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
          {benchmarkRodeos.map((r) => {
            const isGood = r.cc >= 3.0;
            const isAlert = r.cc <= 2.5;

            return (
              <div
                key={r.id}
                className={`p-4 rounded-xl border flex flex-col justify-between transition ${
                  isAlert
                    ? 'bg-amber-50/60 border-amber-200'
                    : 'bg-white border-slate-200 hover:border-slate-300'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-black text-slate-900 truncate">
                      {r.nombre}
                    </span>
                    <span className="text-[10px] font-bold text-slate-500 px-2 py-0.5 rounded-full bg-slate-100">
                      {r.potrero}
                    </span>
                  </div>

                  <div className="flex items-baseline justify-between mt-2">
                    <div className="text-2xl font-black text-slate-900 tabular-nums">
                      {r.total}{' '}
                      <span className="text-xs font-bold text-slate-400">cab.</span>
                    </div>
                    <CondicionCorporalStars value={r.cc} size="sm" showScore={true} />
                  </div>

                  <div className="mt-3 pt-2 border-t border-slate-100 text-[11px] text-slate-600 grid grid-cols-3 gap-1 text-center">
                    <div>
                      <span className="block text-slate-600 font-medium text-[10px]">Vacas</span>
                      <strong className="text-slate-800">{r.vacas}</strong>
                    </div>
                    <div>
                      <span className="block text-slate-600 font-medium text-[10px]">Terneros</span>
                      <strong className="text-emerald-800">{r.terneros}</strong>
                    </div>
                    <div>
                      <span className="block text-slate-600 font-medium text-[10px]">Toros</span>
                      <strong className="text-slate-800">{r.toros}</strong>
                    </div>
                  </div>
                </div>

                <div className="mt-3 pt-2 border-t border-slate-100 flex items-center justify-between text-[10px] text-slate-500">
                  <span>Marcación est.: <strong>{r.pctMarcacion}%</strong></span>
                  <span>Relación toros: <strong>{r.pctToros}%</strong></span>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* ==================================================================== */}
      {/* 4. RADIOGRAFÍA ECONÓMICA (COSTOS USD/HA) Y CLIMA / GASOIL            */}
      {/* ==================================================================== */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Estructura de Costos por Rubro (USD/ha) */}
        <div className="lg:col-span-6 bg-white rounded-2xl border border-slate-200/90 p-5 sm:p-6 shadow-sm space-y-4">
          <div className="pb-3 border-b border-slate-100">
            <h3 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
              Radiografía Económica (USD/ha por Rubro)
            </h3>
            <p className="text-xs text-slate-500">
              Gasto total consolidado: USD {radiografiaEconomica.totalGastosUsd.toLocaleString('es-AR')} (USD {radiografiaEconomica.costoTotalUsdHa.toFixed(2)}/ha)
            </p>
          </div>

          <div className="space-y-3">
            {radiografiaEconomica.rubrosList.map((r) => (
              <div key={r.rubro} className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-slate-800">{r.rubro}</span>
                  <span className="tabular-nums font-black text-slate-900">
                    USD {r.usdHa.toFixed(2)}/ha{' '}
                    <span className="text-[10px] font-normal text-slate-400">
                      ({r.pct}%)
                    </span>
                  </span>
                </div>
                <div className="w-full bg-slate-100 h-2 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-emerald-800 rounded-full"
                    style={{ width: `${Math.max(r.pct, 2)}%` }}
                  />
                </div>
              </div>
            ))}
          </div>

          <div className="pt-3 border-t border-slate-100 flex items-center justify-between text-xs font-bold text-slate-700">
            <span>Margen Neto Operativo:</span>
            <span
              className={`font-black ${
                radiografiaEconomica.margenNetoUsd >= 0
                  ? 'text-emerald-900'
                  : 'text-amber-900'
              }`}
            >
              {radiografiaEconomica.margenNetoUsd >= 0 ? '+' : '-'}USD{' '}
              {Math.abs(radiografiaEconomica.margenNetoUsd).toLocaleString('es-AR')}
            </span>
          </div>
        </div>

        {/* Clima y Curva de Gasoil Mensual */}
        <div className="lg:col-span-6 bg-white rounded-2xl border border-slate-200/90 p-5 sm:p-6 shadow-sm space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
            <div>
              <h3 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                Precipitaciones (mm) vs. Consumo Gasoil (L)
              </h3>
              <p className="text-xs text-slate-500">
                Evolución mensual de la campaña 2026/2027
              </p>
            </div>
            <div className="flex items-center gap-3 text-xs font-bold">
              <span className="flex items-center gap-1.5 text-blue-700">
                <CloudRain className="w-3.5 h-3.5" /> Lluvia
              </span>
              <span className="flex items-center gap-1.5 text-amber-700">
                <Fuel className="w-3.5 h-3.5" /> Gasoil
              </span>
            </div>
          </div>

          <div className="space-y-2.5 max-h-[360px] overflow-y-auto pr-1">
            {climaCombustibleMensual.map((m) => (
              <div
                key={m.mes}
                className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between text-xs"
              >
                <span className="font-black text-slate-800 w-16">{m.mes}</span>
                <div className="flex items-center gap-4">
                  <div className="text-right">
                    <span className="font-extrabold text-blue-700">{m.lluviaMm} mm</span>
                    <span className="block text-[9px] text-slate-600 font-medium">Pluviómetro</span>
                  </div>
                  <div className="h-6 w-px bg-slate-200" />
                  <div className="text-right">
                    <span className="font-extrabold text-amber-700">
                      {m.gasoilLitros.toLocaleString('es-AR')} L
                    </span>
                    <span className="block text-[9px] text-slate-600 font-medium">Despacho</span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
      </div>
      )}

      {/* ==================================================================== */}
      {/* MODAL: CERRAR EJERCICIO (31/08) / PUNTO CERO DE CAMPAÑA              */}
      {/* ==================================================================== */}
      {showCierreEjercicioModal && (() => {
        const campanaCerrar = campanaEficiencia || '2026/2027';
        const siguienteCampana = getNextCampana(campanaCerrar);
        const rangoInfo = getCampanaDateRange(campanaCerrar);

        const nacimientosCamp = (movimientosHacienda || [])
          .filter(
            (m) =>
              matchCampana(m, campanaCerrar) &&
              String(m.tipo_movimiento || '').toLowerCase().includes('nacimiento')
          )
          .reduce((acc, m) => acc + (Number(m.cantidad_cabezas) || 0), 0);

        const lluviasCampMm = (effectiveLluvias || [])
          .filter((l) => matchCampana(l, campanaCerrar))
          .reduce((acc, l) => acc + (Number(l.milimetros) || 0), 0);

        const siembrasAnualesParaArchivar = (laboresSiembras || []).filter((s) => {
          if (s.vigencia === 'Histórica' || s.archivada || s.archivado) return false;
          const cult = String(s.cultivo_variedad || '').toLowerCase();
          // Conservar pasturas perennes activas (festuca, agropiro, alfalfa, pastura consociada, trébol, lotus)
          const esPerenne =
            cult.includes('perenne') ||
            cult.includes('festuca') ||
            cult.includes('agropiro') ||
            cult.includes('alfalfa') ||
            cult.includes('pastura') ||
            cult.includes('consociad') ||
            cult.includes('trebol') ||
            cult.includes('trébol') ||
            cult.includes('lotus');
          return !esPerenne;
        });

        const handleConfirmarCierreEjercicio = async () => {
          setCerrandoEjercicio(true);
          try {
            const snapshotEjercicio = {
              campana: campanaCerrar,
              rango: rangoInfo.label,
              fecha_cierre: fechaOperacion || new Date().toISOString().slice(0, 10),
              stock_final: resumenEficiencia.cabezasActual,
              ev_final: resumenEficiencia.evTotalesCampo,
              ingresos_usd: Math.round(resumenEficiencia.ingresosVentasUsd),
              gastos_usd: Math.round(resumenEficiencia.costoTotalActual),
              nacimientos: nacimientosCamp,
              mortandad: resumenEficiencia.bajasMortandadCampana,
              lluvias_mm: Math.round(lluviasCampMm),
              kilos_vendidos: Math.round(resumenEficiencia.kilosProducidos),
            };

            // 1. Guardar snapshot histórico en localStorage
            try {
              const raw = localStorage.getItem('san_jose_cierres_ejercicio');
              const prev = raw ? JSON.parse(raw) : [];
              const next = [
                ...(Array.isArray(prev) ? prev.filter((x) => x.campana !== campanaCerrar) : []),
                snapshotEjercicio,
              ];
              localStorage.setItem('san_jose_cierres_ejercicio', JSON.stringify(next));
            } catch {}

            // 2. Guardar respaldo histórico en system_snapshots (best-effort)
            try {
              await supabase.from('system_snapshots').insert({
                nombre: `Cierre Ejercicio ${campanaCerrar} (31/08)`,
                tipo: 'cierre_ejercicio',
                datos_json: snapshotEjercicio,
              });
            } catch (snapErr) {
              console.warn('Aviso guardando cierre en system_snapshots:', snapErr);
            }

            // 3. Si el usuario marcó archivar verdeos/anuales, pasar solo cultivos anuales a Histórica
            // (conservando rodeos actuales, pasturas perennes activas, insumos y caravanas disponibles)
            if (cierreArchivarAnuales && siembrasAnualesParaArchivar.length > 0) {
              const idsAnuales = siembrasAnualesParaArchivar.map((s) => s.id).filter(Boolean);
              if (idsAnuales.length > 0) {
                await supabase
                  .from('labores_siembras')
                  .update({ vigencia: 'Histórica', archivada: true, archivado: true })
                  .in('id', idsAnuales);
              }
            }

            // 4. Cambiar la campaña global activa a la nueva campaña (flujos anuales inician en 0)
            onChangeCampanaGlobal?.(siguienteCampana);
            setCampanaEficiencia(siguienteCampana);
            setShowCierreEjercicioModal(false);
            notify?.(
              `✓ Ejercicio ${campanaCerrar} cerrado y guardado. Campaña activa cambiada a ${siguienteCampana} (saldos físicos conservados, flujos anuales en 0).`,
              'success'
            );
            await onRefresh?.({ silent: true });
          } catch (err) {
            notify?.(`Error cerrando ejercicio: ${err.message}`, 'error');
          } finally {
            setCerrandoEjercicio(false);
          }
        };

        return (
          <div className="no-print fixed inset-0 z-[1100] bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-xl overflow-hidden">
              <div className="px-5 py-4 bg-slate-900 text-white flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-black flex items-center gap-2">
                    <Calendar className="w-4 h-4 text-amber-400" />
                    Cerrar Ejercicio ({campanaCerrar}) · Punto Cero de Campaña
                  </h3>
                  <p className="text-[11px] text-slate-300 mt-0.5">
                    Período contable y productivo: {rangoInfo.label} → Inicia {siguienteCampana}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={cerrandoEjercicio}
                  onClick={() => setShowCierreEjercicioModal(false)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-white cursor-pointer"
                >
                  ✕
                </button>
              </div>

              <div className="p-5 space-y-4 text-xs">
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Vista previa del Snapshot Histórico a guardar ({campanaCerrar})
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                    <div className="text-[10px] font-bold text-slate-500 uppercase">Stock Final</div>
                    <div className="text-base font-black text-slate-900 tabular-nums">
                      {resumenEficiencia.cabezasActual.toLocaleString('es-AR')} cab.
                    </div>
                  </div>
                  <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200">
                    <div className="text-[10px] font-bold text-emerald-800 uppercase">Ingresos Ventas</div>
                    <div className="text-base font-black text-emerald-950 tabular-nums">
                      USD {Math.round(resumenEficiencia.ingresosVentasUsd).toLocaleString('es-AR')}
                    </div>
                  </div>
                  <div className="p-3 rounded-xl bg-amber-50 border border-amber-200">
                    <div className="text-[10px] font-bold text-amber-800 uppercase">Gastos OPEX</div>
                    <div className="text-base font-black text-amber-950 tabular-nums">
                      USD {Math.round(resumenEficiencia.costoTotalActual).toLocaleString('es-AR')}
                    </div>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                    <div className="text-[10px] font-bold text-slate-500 uppercase">Nacimientos</div>
                    <div className="text-base font-black text-slate-900 tabular-nums">
                      {nacimientosCamp} cab.
                    </div>
                  </div>
                  <div className="p-3 rounded-xl bg-rose-50 border border-rose-200">
                    <div className="text-[10px] font-bold text-rose-800 uppercase">Mortandad</div>
                    <div className="text-base font-black text-rose-950 tabular-nums">
                      {resumenEficiencia.bajasMortandadCampana} cab.
                    </div>
                  </div>
                  <div className="p-3 rounded-xl bg-sky-50 border border-sky-200">
                    <div className="text-[10px] font-bold text-sky-800 uppercase">Lluvias</div>
                    <div className="text-base font-black text-sky-950 tabular-nums">
                      {Math.round(lluviasCampMm)} mm
                    </div>
                  </div>
                </div>

                <div className="p-3.5 rounded-xl bg-emerald-50/70 border border-emerald-200 space-y-2">
                  <div className="text-[11px] font-extrabold text-emerald-950">
                    ¿Qué se arrastra a la nueva campaña {siguienteCampana}?
                  </div>
                  <p className="text-[11px] text-emerald-900 leading-relaxed">
                    Se conservan intactos los <strong>saldos físicos vigentes</strong> (rodeos actuales, pasturas perennes activas, insumos en depósito y caravanas disponibles). Los tableros de flujos anuales (Ventas, Finanzas, Lluvias) arrancan en <strong>0</strong> para {siguienteCampana}, pudiendo volver a consultar {campanaCerrar} en cualquier momento desde el Selector Global de Campaña.
                  </p>
                  <label className="flex items-start gap-2 pt-1 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={cierreArchivarAnuales}
                      onChange={(e) => setCierreArchivarAnuales(e.target.checked)}
                      className="mt-0.5 rounded border-emerald-400 text-emerald-700"
                    />
                    <span className="text-[11px] font-bold text-emerald-950">
                      Archivar verdeos / cultivos anuales finalizados ({siembrasAnualesParaArchivar.length} lotes) conservando pasturas perennes activas
                    </span>
                  </label>
                </div>
              </div>

              <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={cerrandoEjercicio}
                  onClick={() => setShowCierreEjercicioModal(false)}
                  className="px-3.5 py-2 rounded-xl border border-slate-300 bg-white text-slate-700 text-xs font-bold cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={cerrandoEjercicio}
                  onClick={handleConfirmarCierreEjercicio}
                  className="px-4 py-2 rounded-xl bg-emerald-800 hover:bg-emerald-900 text-white text-xs font-black cursor-pointer disabled:opacity-50"
                >
                  {cerrandoEjercicio
                    ? 'Cerrando ejercicio...'
                    : `Confirmar Cierre ${campanaCerrar} e Iniciar ${siguienteCampana}`}
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
