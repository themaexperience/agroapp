// src/components/CaravanasPadronView.jsx
// Módulo de Caravanas Rediseñado:
// 1. Carga de Compras / Stock Inicial (Cajas de 25 / 50 / Rango manual)
// 2. Padrón General de Caravanas (KPIs + Cajas/Rangos + Tabla unificada)
// 3. Dos acciones en lote sin trabas:
//    - Acción A: Asignar / Colocar en Rodeo
//    - Acción B: Registrar Salida / Venta / Baja (SENASA) sin bloqueo ("se ponen y se van")

import React, { useState, useMemo, useEffect } from 'react';
import * as XLSX from 'xlsx';
import {
  Package,
  Tag,
  ArrowRightLeft,
  Plus,
  Search,
  Trash2,
  X,
  CheckCircle2,
  FileDown,
  FileText,
  ChevronDown,
  ChevronUp,
  ChevronLeft,
  ChevronRight,
  Layers,
  AlertCircle,
  Loader2,
  Send,
  LogOut,
  Filter,
  ShieldCheck,
  FileSpreadsheet,
} from 'lucide-react';
import {
  generarReportePdfAuditoriaCaravanas,
  generarExcelMultiHojaCaravanas,
} from '../utils/reporteCaravanasSenasa.js';
import { supabase } from '../lib/supabase';
import { getGeminiAuthHeaders } from '../lib/geminiService';
import { formatFechaAR, getLocalTodayIso } from '../utils/dateHelper';
import {
  normalizeCaravana,
  computeHastaFromDesde,
  computeNextDesde,
  countRange,
  expandCaravanaRange,
  parsePastedCaravanas,
  isCaravanaInRange,
  getEstadoCaravanaCanonico,
  getMotivoBajaLabel,
  RODEO_CATEGORY_COLUMNS,
  getRodeoTotalCabezas,
  formatRodeoDesglose,
  buildRodeoDescuentoPatch,
} from '../utils/caravanasHelper';
import {
  useTableSortAndDateFilter,
  SortableTh,
  DateRangeQuickFilter,
} from '../utils/useTableSortAndDateFilter';
import SearchableSelect from './SearchableSelect.jsx';

const PAGE_SIZE = 50;

export default function CaravanasPadronView({
  animales = [],
  cajasCaravanas = [],
  rodeos = [],
  fechaOperacion,
  onRefresh,
  onNavigate,
  notify,
  confirmAction,
  initialRodeoFilter = 'TODOS',
  initialAction = null,
  onClearInitialAction,
  onExportAuditoriaPdf,
  onExportAuditoriaExcel,
  onOpenHistorialSenasa,
}) {
  const todayIso = fechaOperacion || getLocalTodayIso();

  // Filtros del Padrón General
  const [searchQuery, setSearchQuery] = useState('');
  const [filterEstado, setFilterEstado] = useState('TODOS'); // 'TODOS' | 'DISPONIBLE' | 'COLOCADA' | 'BAJA'
  const [filterRodeo, setFilterRodeo] = useState(initialRodeoFilter || 'TODOS');
  const [filterCajaId, setFilterCajaId] = useState(null);
  // Todas las filas con sub-cajas arrancan COLAPSADAS por defecto
  const [expandedSubCajas, setExpandedSubCajas] = useState({});
  const [showTerminadasByCaja, setShowTerminadasByCaja] = useState({});

  const buildSubCajasFisicas = (caja) => {
    const desdeStr = String(caja.desde || caja.rango_desde || '').trim();
    const hastaStr = String(caja.hasta || caja.rango_hasta || '').trim();
    const obs = String(caja.observaciones || '');
    if (!desdeStr || !hastaStr) return [];

    // Solo desglosar Caja #5 (8×50, Lote 90797), Caja #6 (12×25, Lote 91348) o etiqueta explícita [SUBCAJA:N]
    // NO tocar Caja #1 a Caja #4
    const isCaja5 =
      Number(caja.caja_numero) === 5 ||
      desdeStr.includes('11048200') ||
      obs.includes('90797');
    const isCaja6 =
      Number(caja.caja_numero) === 6 ||
      desdeStr.includes('07589125') ||
      obs.includes('91348');

    let subSize = 0;
    let controlBase = null;
    const mTag = obs.match(/\[SUBCAJA:(\d+)\]/i);
    if (mTag) subSize = Number(mTag[1]) || 0;
    else if (isCaja5) subSize = 50;
    else if (isCaja6) {
      subSize = 25;
      controlBase = 4020;
    }
    if (!subSize) return [];

    const expanded = expandCaravanaRange(desdeStr, hastaStr);
    const allCodes = Array.isArray(expanded) ? expanded : expanded?.codes || [];
    if (allCodes.length <= subSize) return [];

    const animByCode = new Map();
    (animales || []).forEach((a) => {
      let c = String(a.caravana || '').trim().toUpperCase().replace(/[\s-]+/g, '');
      if (/^320\d{11}$/.test(c)) c = c.padStart(15, '0');
      if (c) animByCode.set(c, a);
    });

    const numSub = Math.ceil(allCodes.length / subSize);
    const result = [];
    for (let i = 0; i < numSub; i += 1) {
      const slice = allCodes.slice(i * subSize, (i + 1) * subSize);
      let colocadas = 0;
      let bajas = 0;
      const libresCodes = [];
      slice.forEach((code) => {
        const a = animByCode.get(code);
        if (!a) {
          libresCodes.push(code);
          return;
        }
        const st = String(a.estado_caravana || a.estado || '').toUpperCase();
        if (st.includes('BAJA') || st.includes('VENTA') || st.includes('MUERT')) bajas += 1;
        else if (st.includes('PUESTA') || st.includes('CAMPO') || st.includes('COLOCADA')) colocadas += 1;
        else libresCodes.push(code);
      });
      const disponibles = libresCodes.length;
      const estado =
        disponibles === slice.length
          ? 'Cerrada'
          : disponibles === 0
            ? 'Terminada'
            : 'Abierta';
      const tramosLibres = [];
      if (estado === 'Abierta' && libresCodes.length > 0) {
        let tStart = libresCodes[0];
        let tPrev = BigInt(libresCodes[0]);
        for (let j = 1; j < libresCodes.length; j += 1) {
          const cur = BigInt(libresCodes[j]);
          if (cur === tPrev + 1n) {
            tPrev = cur;
          } else {
            const tEnd = String(tPrev).padStart(15, '0');
            tramosLibres.push(tStart === tEnd ? tStart.slice(-5) : `${tStart.slice(-5)}–${tEnd.slice(-5)}`);
            tStart = libresCodes[j];
            tPrev = cur;
          }
        }
        const tEnd = String(tPrev).padStart(15, '0');
        tramosLibres.push(tStart === tEnd ? tStart.slice(-5) : `${tStart.slice(-5)}–${tEnd.slice(-5)}`);
      }
      const label = isCaja6
        ? `Caja ${i + 1}/${numSub}`
        : `Caja ${String(i + 1).padStart(2, '0')}/${String(numSub).padStart(2, '0')}`;
      result.push({
        idx: i + 1,
        totalSub: numSub,
        label,
        controlNum: controlBase != null ? String(controlBase + i) : null,
        desde: slice[0],
        hasta: slice[slice.length - 1],
        capacidad: slice.length,
        disponibles,
        colocadas,
        bajas,
        estado,
        libresCodes,
        tramosLibres,
      });
    }
    return result;
  };
  const [showCajasPanel, setShowCajasPanel] = useState(true);
  const [page, setPage] = useState(1);

  // Selección rápida de filas del padrón
  const [selectedCodes, setSelectedCodes] = useState([]);

  // Estado de modales
  const [activeModal, setActiveModal] = useState(null); // null | 'compra' | 'colocar' | 'baja'
  const [saving, setSaving] = useState(false);

  // =========================================================================
  // ESTADO MODAL 1: REGISTRAR COMPRA / CAJAS (Múltiples cajas 25/50/manual)
  // =========================================================================
  const [compraMeta, setCompraMeta] = useState({
    fecha_compra: todayIso,
    lote_etiqueta: '',
    marca: 'Allflex SENASA',
    proveedor: '',
    cuig: 'JS307',
  });
  const [scanningEtiquetaIA, setScanningEtiquetaIA] = useState(false);

  // Borrador local del modal de compra para no perder la carga al abrir cámara en tablet
  const COMPRA_DRAFT_KEY = 'sanjose_compra_caravanas_draft_v1';
  useEffect(() => {
    if (activeModal !== 'compra') return;
    try {
      const saved = JSON.parse(localStorage.getItem(COMPRA_DRAFT_KEY) || 'null');
      if (saved && saved.compraMeta) setCompraMeta(saved.compraMeta);
      if (saved && Array.isArray(saved.compraRows) && saved.compraRows.length > 0) {
        setCompraRows(saved.compraRows);
      }
    } catch {
      // ignore
    }
  }, [activeModal]);

  useEffect(() => {
    if (activeModal !== 'compra') return;
    try {
      localStorage.setItem(COMPRA_DRAFT_KEY, JSON.stringify({ compraMeta, compraRows }));
    } catch {
      // ignore
    }
  }, [activeModal, compraMeta, compraRows]);

  const handleScanEtiquetaCaravanas = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    setScanningEtiquetaIA(true);
    try {
      const base64 = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || '').split(',')[1] || '');
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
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
                  text: `Extraé los datos de esta etiqueta de caja de caravanas SENASA. Devolvé ÚNICAMENTE JSON válido:
{"cuig":"ej JS307","desde":"15 digitos ej 032010007589125","hasta":"15 digitos ej 032010007589149","cantidad":25,"nro_control":"ej 4020","fecha_etiqueta":"YYYY-MM-DD o null"}`,
                },
                { inlineData: { mimeType: file.type || 'image/jpeg', data: base64 } },
              ],
            },
          ],
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const txt = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
      const m = txt.match(/\{[\s\S]*\}/);
      if (!m) throw new Error('No se pudo leer JSON de la etiqueta.');
      const obj = JSON.parse(m[0]);
      const desdeNorm = normalizeCaravana(obj.desde);
      const hastaNorm = normalizeCaravana(obj.hasta);
      const cantNum = Number(obj.cantidad) || 0;

      // Validar consistencia de rango (hasta - desde + 1 === cantidad)
      let avisoRango = '';
      if (/^\d{15}$/.test(desdeNorm) && /^\d{15}$/.test(hastaNorm)) {
        const calcCant = Number(BigInt(hastaNorm) - BigInt(desdeNorm) + 1n);
        if (cantNum > 0 && calcCant !== cantNum) {
          avisoRango = ` Atención: el rango calcula ${calcCant} u. vs ${cantNum} leídas; revisá antes de guardar.`;
        }
        // Chequear superposición contra padrón existente
        const existingSet = new Set((animales || []).map((a) => normalizeCaravana(a.caravana)));
        let solapadas = 0;
        for (let n = BigInt(desdeNorm); n <= BigInt(hastaNorm) && solapadas < 5; n += 1n) {
          if (existingSet.has(String(n).padStart(15, '0'))) solapadas += 1;
        }
        if (solapadas > 0) {
          avisoRango += ` ⚠️ Se detectaron caravanas ya existentes en el padrón dentro de este rango.`;
        }
      }

      setCompraMeta((prev) => ({
        ...prev,
        cuig: obj.cuig ? String(obj.cuig).trim() : prev.cuig,
        fecha_compra: obj.fecha_etiqueta && /^\d{4}-\d{2}-\d{2}$/.test(obj.fecha_etiqueta) ? obj.fecha_etiqueta : prev.fecha_compra,
        lote_etiqueta: obj.nro_control ? `Ctrl ${obj.nro_control}` : prev.lote_etiqueta,
      }));
      setCompraRows((prev) => {
        const first = prev[0] || { id: Date.now(), caja_numero: getNextCajaNumero(), tipo_caravana: 'Botón Electrónico SENASA' };
        return [
          {
            ...first,
            desde: desdeNorm || first.desde || '',
            hasta: hastaNorm || first.hasta || '',
            cantidad: cantNum || first.cantidad || 25,
          },
          ...prev.slice(1),
        ];
      });
      notify?.(`Etiqueta leída y prellenada para confirmación manual.${avisoRango}`, avisoRango ? 'warning' : 'success');
    } catch (err) {
      notify?.(`No se pudo leer la etiqueta con IA (${err.message}). Completá los campos manualmente.`, 'error');
    } finally {
      setScanningEtiquetaIA(false);
    }
  };
  const [compraRows, setCompraRows] = useState([]);

  // =========================================================================
  // ESTADO MODAL 2 (ACCIÓN A): ASIGNAR / COLOCAR EN RODEO
  // =========================================================================
  const [colocarMode, setColocarMode] = useState('caja'); // 'caja' | 'rango' | 'lista'
  const [colocarForm, setColocarForm] = useState({
    caja_id: '',
    caja_cantidad_parcial: '', // vacío = todas las disponibles de la caja
    desde: '',
    hasta: '',
    lista_texto: '',
    rodeo_id: '',
    fecha_colocacion: todayIso,
    observaciones: '',
  });

  // =========================================================================
  // ESTADO MODAL 3 (ACCIÓN B): REGISTRAR SALIDA / VENTA / BAJA (SENASA)
  // =========================================================================
  const [bajaMode, setBajaMode] = useState('lista'); // 'lista' | 'rango'
  const [bajaForm, setBajaForm] = useState({
    lista_texto: '',
    desde: '',
    hasta: '',
    fecha: todayIso,
    motivo: 'Venta / DTe', // 'Venta / DTe' | 'Muerte' | 'Traslado'
    dte_numero: '',
    rodeo_id: '',
    descontar_rodeo: true,
    continuar_a_venta: true,
    comprador: '',
    categoria_descuento: '',
    observaciones: '',
  });
  const [bajaGroupAssign, setBajaGroupAssign] = useState({});
  const [showCatAdjust, setShowCatAdjust] = useState(false);

  // Sincronizar filtro de rodeo inicial si viene desde la tabla de Rodeos
  useEffect(() => {
    if (initialRodeoFilter && initialRodeoFilter !== 'TODOS') {
      setFilterRodeo(initialRodeoFilter);
      setFilterEstado('COLOCADA');
      setPage(1);
    }
  }, [initialRodeoFilter]);

  // Abrir acción inicial si viene disparada desde un rodeo (ej. badge con 0 caravanas)
  useEffect(() => {
    if (!initialAction) return;
    if (initialAction.type === 'colocar') {
      openColocarModal({ rodeo: initialAction.rodeo || null });
    } else if (initialAction.type === 'compra') {
      openCompraModal();
    } else if (initialAction.type === 'baja') {
      openBajaModal();
    }
    onClearInitialAction?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialAction]);

  // Resetear página cuando cambian filtros
  useEffect(() => {
    setPage(1);
  }, [searchQuery, filterEstado, filterRodeo, filterCajaId]);

  // =========================================================================
  // CÁLCULOS PRINCIPALES: MAPA DEL PADRÓN, CAJAS ENRIQUECIDAS Y KPIs
  // =========================================================================
  const animalesByCode = useMemo(() => {
    const map = new Map();
    for (const a of animales || []) {
      const key = String(a.caravana || '').trim().toUpperCase();
      if (key) map.set(key, a);
    }
    return map;
  }, [animales]);

  // Enriquecer cada caja con conteo real del Padrón
  const cajasEnriquecidas = useMemo(() => {
    return [...(cajasCaravanas || [])]
      .sort((a, b) => (Number(a.caja_numero) || 0) - (Number(b.caja_numero) || 0))
      .map((caja) => {
      const matched = (animales || []).filter((a) =>
        isCaravanaInRange(a.caravana, caja.desde, caja.hasta)
      );
      let disponibles = 0;
      let colocadas = 0;
      let bajas = 0;
      const codigosDisponibles = [];

      for (const a of matched) {
        const st = getEstadoCaravanaCanonico(a);
        if (st === 'DISPONIBLE') {
          disponibles++;
          codigosDisponibles.push(String(a.caravana).trim().toUpperCase());
        } else if (st === 'COLOCADA') {
          colocadas++;
        } else {
          bajas++;
        }
      }

      // Compatibilidad con cajas heredadas que aún no tenían filas en `animales`
      const total = Number(caja.cantidad) || countRange(caja.desde, caja.hasta) || matched.length;
      if (matched.length === 0 && Number(caja.en_stock) > 0) {
        disponibles = Number(caja.en_stock);
      }

      return {
        ...caja,
        _total: total,
        _disponibles: disponibles,
        _colocadas: colocadas,
        _bajas: bajas,
        _codigosDisponibles: codigosDisponibles,
        _matchedCount: matched.length,
      };
    });
  }, [cajasCaravanas, animales]);

  // KPIs superiores
  const kpis = useMemo(() => {
    let disponiblesPadron = 0;
    let colocadas = 0;
    let bajas = 0;
    const rodeosSet = new Set();

    for (const a of animales || []) {
      const st = getEstadoCaravanaCanonico(a);
      if (st === 'DISPONIBLE') {
        disponiblesPadron++;
      } else if (st === 'COLOCADA') {
        colocadas++;
        if (a.rodeo && a.rodeo !== 'Sin asignar') rodeosSet.add(a.rodeo);
      } else {
        bajas++;
      }
    }

    // Sumar stock de cajas heredadas que no tienen filas cargadas en `animales`
    const legacyBoxStock = cajasEnriquecidas
      .filter((c) => c._matchedCount === 0)
      .reduce((acc, c) => acc + (c._disponibles || 0), 0);

    const disponibles = disponiblesPadron + legacyBoxStock;
    const cajasConStock = cajasEnriquecidas.filter((c) => c._disponibles > 0).length;

    return {
      disponibles,
      cajasConStock,
      colocadas,
      rodeosConCaravanas: rodeosSet.size,
      bajas,
    };
  }, [animales, cajasEnriquecidas]);

  // Helper para asociar una caravana a su caja/lote visible
  const getCajaLabelForAnimal = (a) => {
    if (a.origen_planilla) return a.origen_planilla;
    const found = cajasEnriquecidas.find((c) =>
      isCaravanaInRange(a.caravana, c.desde, c.hasta)
    );
    if (found) return `Caja #${found.caja_numero}`;
    return '—';
  };

  // Filtrado unificado del Padrón General
  const filteredAnimales = useMemo(() => {
    const q = searchQuery.trim().toUpperCase();
    const activeCaja = filterCajaId
      ? cajasEnriquecidas.find((c) => String(c.id) === String(filterCajaId))
      : null;

    // Detectar si el buscador tiene un rango tipo "0001-0050" o "0001..0050"
    let searchRange = null;
    if (q) {
      const m = q.match(/^([^\s]+?)(?:\.\.|->|→|-)([^\s]+)$/);
      if (m && countRange(m[1], m[2]) > 0) {
        searchRange = { desde: m[1], hasta: m[2] };
      }
    }

    return (animales || []).filter((a) => {
      const st = getEstadoCaravanaCanonico(a);
      if (filterEstado !== 'TODOS' && st !== filterEstado) return false;

      if (filterRodeo === 'SIN_RODEO') {
        if (a.rodeo && a.rodeo !== 'Sin asignar') return false;
      } else if (filterRodeo !== 'TODOS') {
        if (String(a.rodeo || '').trim().toUpperCase() !== filterRodeo.trim().toUpperCase()) {
          return false;
        }
      }

      if (activeCaja) {
        const inRange = isCaravanaInRange(a.caravana, activeCaja.desde, activeCaja.hasta);
        const byTag = String(a.origen_planilla || '')
          .toLowerCase()
          .includes(`caja #${activeCaja.caja_numero}`);
        if (!inRange && !byTag) return false;
      }

      if (q) {
        if (searchRange) {
          if (isCaravanaInRange(a.caravana, searchRange.desde, searchRange.hasta)) {
            return true;
          }
        }
        const hay = [
          a.caravana,
          a.rodeo,
          a.origen_planilla,
          a.dte_numero,
          a.motivo_salida,
          a.observaciones,
        ]
          .filter(Boolean)
          .join(' ')
          .toUpperCase();
        if (!hay.includes(q)) return false;
      }

      return true;
    });
  }, [animales, searchQuery, filterEstado, filterRodeo, filterCajaId, cajasEnriquecidas]);

  const caravanaSortAccessors = useMemo(
    () => ({
      caravana: (a) => String(a.caravana || ''),
      estado: (a) => getEstadoCaravanaCanonico(a),
      caja: (a) => String(a.origen_planilla || ''),
      rodeo: (a) => String(a.rodeo || ''),
      fecha: (a) => {
        const f = a.fecha_salida || a.fecha_colocacion || '';
        return f ? Date.parse(String(f).slice(0, 10)) || 0 : 0;
      },
    }),
    []
  );

  const caravanaTable = useTableSortAndDateFilter({
    items: filteredAnimales,
    getDate: (a) => a.fecha_salida || a.fecha_colocacion || '',
    sortAccessors: caravanaSortAccessors,
    defaultSortKey: null,
    defaultSortDir: null,
    refDateIso: todayIso,
  });

  const sortedAnimales = caravanaTable.processedItems;
  const totalPages = Math.max(1, Math.ceil(sortedAnimales.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paginatedAnimales = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return sortedAnimales.slice(start, start + PAGE_SIZE);
  }, [sortedAnimales, safePage]);

  // =========================================================================
  // SINCRONIZADOR DE STOCK DE CAJAS EN SUPABASE
  // =========================================================================
  async function syncCajasStockInSupabase(affectedCodes = [], newState = 'COLOCADA') {
    if (!affectedCodes.length || !cajasCaravanas.length) return;
    const codeSet = new Set(affectedCodes.map((c) => String(c).trim().toUpperCase()));

    for (const caja of cajasCaravanas) {
      let touchedInThisBox = 0;
      for (const code of codeSet) {
        if (isCaravanaInRange(code, caja.desde, caja.hasta)) {
          touchedInThisBox++;
        }
      }
      if (touchedInThisBox === 0) continue;

      // Recalcular estado exacto de la caja con los registros conocidos + el cambio actual
      const matched = (animales || []).filter((a) =>
        isCaravanaInRange(a.caravana, caja.desde, caja.hasta)
      );

      let nuevoEnStock = 0;
      let nuevasUsadas = 0;
      const totalBox = Number(caja.cantidad) || countRange(caja.desde, caja.hasta) || matched.length;

      if (matched.length > 0) {
        for (const a of matched) {
          const code = String(a.caravana).trim().toUpperCase();
          const st = codeSet.has(code) ? newState : getEstadoCaravanaCanonico(a);
          if (st === 'DISPONIBLE') nuevoEnStock++;
          else nuevasUsadas++;
        }
      } else {
        // Caja heredada sin filas previas
        const prevStock = Number(caja.en_stock) || 0;
        const delta = newState === 'DISPONIBLE' ? touchedInThisBox : -touchedInThisBox;
        nuevoEnStock = Math.max(0, Math.min(totalBox, prevStock + delta));
        nuevasUsadas = Math.max(0, totalBox - nuevoEnStock);
      }

      try {
        await supabase
          .from('cajas_caravanas')
          .update({ en_stock: nuevoEnStock, usadas: nuevasUsadas })
          .eq('id', caja.id);
      } catch (err) {
        console.warn('Error sincronizando stock de caja:', caja.caja_numero, err);
      }
    }
  }

  // =========================================================================
  // APERTURA Y LÓGICA MODAL 1: REGISTRAR COMPRA / CAJAS
  // =========================================================================
  function getNextCajaNumero() {
    const maxNum = (cajasCaravanas || []).reduce(
      (max, c) => Math.max(max, parseInt(c.caja_numero, 10) || 0),
      0
    );
    return maxNum + 1;
  }

  function openCompraModal() {
    const startNum = getNextCajaNumero();
    setCompraMeta({
      fecha_compra: todayIso,
      lote_etiqueta: `Compra ${formatFechaAR(todayIso)}`,
      marca: 'Allflex SENASA',
      proveedor: '',
      cuig: 'JS307',
    });
    setCompraRows([
      {
        uid: `row-${Date.now()}-1`,
        caja_numero: startNum,
        tipo: '50', // '50' | '25' | 'manual'
        desde: '',
        hasta: '',
      },
    ]);
    setActiveModal('compra');
  }

  function updateCompraRow(uid, patch) {
    setCompraRows((prev) =>
      prev.map((row) => {
        if (row.uid !== uid) return row;
        const next = { ...row, ...patch };
        if (next.tipo === '50') {
          next.hasta = next.desde ? computeHastaFromDesde(next.desde, 50) : '';
        } else if (next.tipo === '25') {
          next.hasta = next.desde ? computeHastaFromDesde(next.desde, 25) : '';
        }
        return next;
      })
    );
  }

  function addCompraRow(correlativa = true) {
    setCompraRows((prev) => {
      const last = prev[prev.length - 1];
      const nextNum =
        prev.reduce((m, r) => Math.max(m, parseInt(r.caja_numero, 10) || 0), getNextCajaNumero() - 1) +
        1;
      const tipo = last?.tipo || '50';
      const nextDesde = correlativa && last?.hasta ? computeNextDesde(last.hasta) : '';
      let nextHasta = '';
      if (nextDesde && tipo === '50') nextHasta = computeHastaFromDesde(nextDesde, 50);
      else if (nextDesde && tipo === '25') nextHasta = computeHastaFromDesde(nextDesde, 25);

      return [
        ...prev,
        {
          uid: `row-${Date.now()}-${prev.length + 1}`,
          caja_numero: nextNum,
          tipo,
          desde: nextDesde,
          hasta: nextHasta,
        },
      ];
    });
  }

  function removeCompraRow(uid) {
    setCompraRows((prev) => (prev.length <= 1 ? prev : prev.filter((r) => r.uid !== uid)));
  }

  const compraPreview = useMemo(() => {
    let totalCaravanas = 0;
    let validRows = 0;
    const rowStats = compraRows.map((row) => {
      const qty = countRange(row.desde, row.hasta);
      if (qty > 0) {
        totalCaravanas += qty;
        validRows++;
      }
      return { uid: row.uid, qty };
    });
    return { totalCaravanas, validRows, rowStats };
  }, [compraRows]);

  async function handleConfirmCompra(e) {
    e.preventDefault();
    if (compraRows.length === 0) return;

    const preparedBoxes = [];
    const allCaravanas = [];
    const seenCodes = new Set();

    for (let i = 0; i < compraRows.length; i++) {
      const r = compraRows[i];
      const desde = String(r.desde || '').trim().toUpperCase();
      const hasta = String(r.hasta || '').trim().toUpperCase();
      if (!desde || !hasta) {
        notify?.(`Completá N° Desde y N° Hasta en la fila #${i + 1}.`, 'error');
        return;
      }
      const { codes, error } = expandCaravanaRange(desde, hasta, 1000);
      if (error || codes.length === 0) {
        notify?.(`Fila #${i + 1} (Caja #${r.caja_numero}): ${error || 'Rango inválido'}`, 'error');
        return;
      }
      const cajaNum = parseInt(r.caja_numero, 10) || getNextCajaNumero() + i;
      const etiquetaCaja = `Caja #${cajaNum}${
        compraMeta.lote_etiqueta?.trim() ? ` · ${compraMeta.lote_etiqueta.trim()}` : ''
      }`;
      const tipoTexto =
        r.tipo === '50' ? 'Caja x 50' : r.tipo === '25' ? 'Caja x 25' : 'Rango manual';

      preparedBoxes.push({
        caja_numero: cajaNum,
        marca: compraMeta.marca?.trim() || 'Allflex SENASA',
        color_tipo: tipoTexto,
        cuig: compraMeta.cuig?.trim() || 'JS307',
        desde: codes[0],
        hasta: codes[codes.length - 1],
        cantidad: codes.length,
        en_stock: codes.length,
        usadas: 0,
        usadas_sin_detalle: 0,
        fecha_compra: compraMeta.fecha_compra || todayIso,
        proveedor: compraMeta.proveedor?.trim() || null,
        observaciones: `${etiquetaCaja} (${tipoTexto} · ${codes.length} u.)`,
      });

      for (const code of codes) {
        if (seenCodes.has(code)) {
          notify?.(`La caravana ${code} está repetida entre las cajas cargadas.`, 'error');
          return;
        }
        seenCodes.add(code);
        allCaravanas.push({
          caravana: code,
          marca: compraMeta.marca?.trim() || 'Allflex SENASA',
          categoria: 'Sin asignar',
          rodeo: null,
          potrero_actual: null,
          estado: 'Disponible',
          estado_caravana: 'EN_CAJA',
          fecha_colocacion: null,
          fecha_salida: null,
          motivo_salida: null,
          dte_numero: null,
          origen_planilla: etiquetaCaja,
          observaciones: `${tipoTexto} · Compra ${formatFechaAR(compraMeta.fecha_compra || todayIso)}`,
        });
      }
    }

    setSaving(true);
    try {
      const { error: errCajas } = await supabase
        .from('cajas_caravanas')
        .insert(preparedBoxes);
      if (errCajas) throw errCajas;

      for (let i = 0; i < allCaravanas.length; i += 100) {
        const chunk = allCaravanas.slice(i, i + 100);
        const { error: errAni } = await supabase
          .from('animales')
          .upsert(chunk, { onConflict: 'caravana' });
        if (errAni) throw errAni;
      }

      notify?.(
        `✓ Compra registrada: ${preparedBoxes.length} ${
          preparedBoxes.length === 1 ? 'caja' : 'cajas'
        } (${allCaravanas.length} caravanas Disponibles en el Padrón).`,
        'success'
      );
      setActiveModal(null);
      await onRefresh?.({ silent: true });
    } catch (err) {
      notify?.(`Error guardando compra de cajas: ${err.message}`, 'error');
    } finally {
      setSaving(false);
    }
  }

  // =========================================================================
  // APERTURA Y LÓGICA MODAL 2 (ACCIÓN A): ASIGNAR / COLOCAR EN RODEO
  // =========================================================================
  function openColocarModal({ caja = null, rodeo = null, preselectedList = null } = {}) {
    const firstCajaConStock =
      caja || cajasEnriquecidas.find((c) => c._disponibles > 0) || cajasEnriquecidas[0] || null;

    if (preselectedList && preselectedList.length > 0) {
      setColocarMode('lista');
    } else if (caja || firstCajaConStock) {
      setColocarMode('caja');
    } else {
      setColocarMode('rango');
    }

    setColocarForm({
      caja_id: firstCajaConStock ? String(firstCajaConStock.id) : '',
      caja_cantidad_parcial: '',
      desde: '',
      hasta: '',
      lista_texto: preselectedList ? preselectedList.join('\n') : '',
      rodeo_id: rodeo ? String(rodeo.id) : '',
      fecha_colocacion: todayIso,
      observaciones: '',
    });
    setActiveModal('colocar');
  }

  const colocarDetectedCodes = useMemo(() => {
    if (colocarMode === 'caja') {
      const box = cajasEnriquecidas.find((c) => String(c.id) === String(colocarForm.caja_id));
      if (!box) return [];
      let codes = box._codigosDisponibles;
      // Si es caja heredada sin filas expandidas, expandir el rango completo
      if (codes.length === 0 && box._matchedCount === 0) {
        const exp = expandCaravanaRange(box.desde, box.hasta, 1000);
        codes = exp.codes;
      }
      const limit = parseInt(colocarForm.caja_cantidad_parcial, 10);
      if (!Number.isNaN(limit) && limit > 0) {
        return codes.slice(0, limit);
      }
      return codes;
    }
    if (colocarMode === 'rango') {
      const { codes } = expandCaravanaRange(colocarForm.desde, colocarForm.hasta, 2000);
      return codes;
    }
    return parsePastedCaravanas(colocarForm.lista_texto);
  }, [colocarMode, colocarForm, cajasEnriquecidas]);

  async function handleConfirmColocar(e) {
    e.preventDefault();
    if (colocarDetectedCodes.length === 0) {
      notify?.('No hay caravanas válidas seleccionadas para colocar.', 'error');
      return;
    }
    const rodeoObj = rodeos.find((r) => String(r.id) === String(colocarForm.rodeo_id));
    if (!rodeoObj) {
      notify?.('Elegí un Rodeo destino.', 'error');
      return;
    }

    setSaving(true);
    try {
      const potNum =
        rodeoObj.potrero_numero != null && rodeoObj.potrero_numero !== ''
          ? parseInt(rodeoObj.potrero_numero, 10)
          : null;
      const fecha = colocarForm.fecha_colocacion || todayIso;

      const records = colocarDetectedCodes.map((code) => {
        const prev = animalesByCode.get(code);
        return {
          caravana: code,
          marca: prev?.marca || 'Allflex SENASA',
          categoria: prev?.categoria || 'Sin asignar',
          rodeo: rodeoObj.nombre,
          potrero_actual: Number.isNaN(potNum) ? null : potNum,
          estado: 'En campo',
          estado_caravana: 'PUESTA_CAMPO',
          fecha_colocacion: fecha,
          fecha_salida: null,
          motivo_salida: null,
          dte_numero: null,
          origen_planilla: prev?.origen_planilla || 'Colocación en lote',
          observaciones:
            colocarForm.observaciones?.trim() ||
            `Colocada en ${rodeoObj.nombre} (${formatFechaAR(fecha)})`,
        };
      });

      for (let i = 0; i < records.length; i += 100) {
        const chunk = records.slice(i, i + 100);
        const { error } = await supabase
          .from('animales')
          .upsert(chunk, { onConflict: 'caravana' });
        if (error) throw error;
      }

      await syncCajasStockInSupabase(colocarDetectedCodes, 'COLOCADA');

      // Registrar en bitácora de movimientos
      try {
        await supabase.from('movimientos_hacienda').insert({
          fecha,
          tipo_movimiento: 'Colocación de Caravanas',
          rodeo_id: rodeoObj.id,
          rodeo_nombre: rodeoObj.nombre,
          potrero_origen: null,
          potrero_destino: Number.isNaN(potNum) ? null : potNum,
          categoria_afectada: 'Caravanas SENASA',
          cantidad_cabezas: records.length,
          motivo_observaciones: `Colocación en lote de ${records.length} caravanas (${colocarDetectedCodes[0]} → ${colocarDetectedCodes[colocarDetectedCodes.length - 1]}). ${colocarForm.observaciones || ''}`.trim(),
        });
      } catch (histErr) {
        console.warn('Historial colocación caravanas:', histErr);
      }

      notify?.(
        `✓ ${records.length} caravanas marcadas como Colocadas en "${rodeoObj.nombre}".`,
        'success'
      );
      setSelectedCodes([]);
      setActiveModal(null);
      await onRefresh?.({ silent: true });
    } catch (err) {
      notify?.(`Error al colocar caravanas: ${err.message}`, 'error');
    } finally {
      setSaving(false);
    }
  }

  // =========================================================================
  // APERTURA Y LÓGICA MODAL 3 (ACCIÓN B): SALIDA / VENTA / BAJA (SENASA)
  // =========================================================================
  function openBajaModal({ preselectedList = null } = {}) {
    setBajaMode('lista');
    setBajaForm({
      lista_texto: preselectedList ? preselectedList.join('\n') : '',
      desde: '',
      hasta: '',
      fecha: todayIso,
      motivo: 'Venta / DTe',
      dte_numero: '',
      rodeo_id: '',
      descontar_rodeo: true,
      continuar_a_venta: true,
      comprador: '',
      categoria_descuento: '',
      observaciones: '',
    });
    setBajaGroupAssign({});
    setShowCatAdjust(false);
    setActiveModal('baja');
  }

  const bajaDetectedCodes = useMemo(() => {
    if (bajaMode === 'rango') {
      const { codes } = expandCaravanaRange(bajaForm.desde, bajaForm.hasta, 2000);
      return codes;
    }
    return parsePastedCaravanas(bajaForm.lista_texto);
  }, [bajaMode, bajaForm.lista_texto, bajaForm.desde, bajaForm.hasta]);

  // Análisis informativo (NUNCA bloquea la operación) + detección automática de rodeos
  const bajaAnalysis = useMemo(() => {
    let colocadas = 0;
    let disponibles = 0;
    let yaDadasDeBaja = 0;
    let nuevas = 0;
    let sinRodeoCount = 0;

    const rodeosByName = new Map();
    for (const r of rodeos) {
      if (r?.nombre) {
        rodeosByName.set(String(r.nombre).trim().toLowerCase(), r);
      }
    }

    const rodeoCountsMap = new Map();

    for (const code of bajaDetectedCodes) {
      const prev = animalesByCode.get(code);
      if (!prev) {
        nuevas++;
        sinRodeoCount++;
      } else {
        const st = getEstadoCaravanaCanonico(prev);
        if (st === 'COLOCADA') colocadas++;
        else if (st === 'DISPONIBLE') disponibles++;
        else yaDadasDeBaja++;

        const rodeoRaw = String(prev.rodeo || '').trim();
        const isUnassigned =
          !rodeoRaw ||
          rodeoRaw.toLowerCase() === 'sin asignar' ||
          rodeoRaw.toLowerCase() === 'sin rodeo';

        if (isUnassigned) {
          sinRodeoCount++;
        } else {
          const key = rodeoRaw.toLowerCase();
          const matchedObj = rodeosByName.get(key) || null;
          const displayName = matchedObj?.nombre || rodeoRaw;
          const existing = rodeoCountsMap.get(key) || {
            nombre: displayName,
            rodeoObj: matchedObj,
            count: 0,
          };
          existing.count++;
          rodeoCountsMap.set(key, existing);
        }
      }
    }

    const rodeosDetectados = Array.from(rodeoCountsMap.values()).sort(
      (a, b) => b.count - a.count
    );

    return {
      total: bajaDetectedCodes.length,
      colocadas,
      disponibles,
      yaDadasDeBaja,
      nuevas,
      rodeosDetectados,
      sinRodeoCount,
    };
  }, [bajaDetectedCodes, animalesByCode, rodeos]);

  const bajaRodeoObj = useMemo(
    () => rodeos.find((r) => String(r.id) === String(bajaForm.rodeo_id)) || null,
    [rodeos, bajaForm.rodeo_id]
  );

  // Grupos que no machean con un rodeo activo (históricos / combinados / sin rodeo)
  const bajaGruposSinResolver = useMemo(() => {
    const grupos = bajaAnalysis.rodeosDetectados
      .filter((item) => !item.rodeoObj)
      .map((item) => ({ key: `n:${item.nombre}`, label: item.nombre, count: item.count }));
    if (bajaAnalysis.sinRodeoCount > 0) {
      grupos.push({ key: '__sin__', label: 'Sin rodeo', count: bajaAnalysis.sinRodeoCount });
    }
    return grupos;
  }, [bajaAnalysis]);

  // Mapa unificado de rodeos a descontar (auto-detectados + asignación manual por grupo)
  const bajaRodeosDescuentoList = useMemo(() => {
    const map = new Map();
    const add = (rodeoObj, count) => {
      if (!rodeoObj || !count) return;
      const k = String(rodeoObj.id);
      const cur = map.get(k) || { rodeoObj, count: 0 };
      cur.count += count;
      map.set(k, cur);
    };
    for (const item of bajaAnalysis.rodeosDetectados) {
      if (item.rodeoObj) add(item.rodeoObj, item.count);
    }
    for (const g of bajaGruposSinResolver) {
      const rid = bajaGroupAssign[g.key];
      const r = rid ? rodeos.find((x) => String(x.id) === String(rid)) : null;
      add(r, g.count);
    }
    return Array.from(map.values()).sort((a, b) => b.count - a.count);
  }, [bajaAnalysis, bajaGruposSinResolver, bajaGroupAssign, rodeos]);

  async function handleConfirmBaja(e) {
    e.preventDefault();
    if (bajaDetectedCodes.length === 0) {
      notify?.('Pegá al menos un número de caravana o ingresá un rango válido.', 'error');
      return;
    }

    setSaving(true);
    try {
      const fecha = bajaForm.fecha || todayIso;
      const motivo = bajaForm.motivo || 'Venta / DTe';
      const estadoCaravanaFinal =
        motivo === 'Muerte' || motivo === 'Consumo'
          ? 'BAJA_MUERTE'
          : motivo === 'Traslado'
          ? 'BAJA_TRASLADO'
          : 'BAJA_VENTA';

      const obsParts = [
        motivo,
        bajaForm.dte_numero?.trim() ? `DT-e: ${bajaForm.dte_numero.trim()}` : '',
        bajaForm.comprador?.trim() ? `Comprador: ${bajaForm.comprador.trim()}` : '',
        bajaForm.observaciones?.trim() || '',
      ].filter(Boolean);
      const obsTexto = obsParts.join(' · ');

      // REGLA CRÍTICA: Dar de baja directo SIN BLOQUEO tanto si estaban Colocadas,
      // como si estaban Disponibles en caja ("se ponen y se van"), o si no existían aún.
      const bajaRecords = bajaDetectedCodes.map((code) => {
        const prev = animalesByCode.get(code);
        const eraDisponible = prev && getEstadoCaravanaCanonico(prev) === 'DISPONIBLE';
        const prevRodeoValid =
          prev?.rodeo &&
          String(prev.rodeo).trim().toLowerCase() !== 'sin asignar' &&
          String(prev.rodeo).trim().toLowerCase() !== 'sin rodeo'
            ? prev.rodeo
            : null;
        return {
          caravana: code,
          marca: prev?.marca || 'Allflex SENASA',
          categoria: prev?.categoria || 'Sin asignar',
          rodeo: prevRodeoValid || bajaRodeoObj?.nombre || 'Sin asignar',
          potrero_actual: prev?.potrero_actual ?? bajaRodeoObj?.potrero_numero ?? null,
          estado: 'Baja',
          estado_caravana: estadoCaravanaFinal,
          fecha_colocacion: prev?.fecha_colocacion || (eraDisponible ? fecha : null),
          fecha_salida: fecha,
          motivo_salida: motivo,
          dte_numero: bajaForm.dte_numero?.trim() || null,
          origen_planilla: prev?.origen_planilla || 'Baja directa SENASA',
          observaciones: eraDisponible
            ? `${obsTexto} (Baja directa desde caja)`
            : obsTexto,
        };
      });

      for (let i = 0; i < bajaRecords.length; i += 100) {
        const chunk = bajaRecords.slice(i, i + 100);
        const { error } = await supabase
          .from('animales')
          .upsert(chunk, { onConflict: 'caravana' });
        if (error) throw error;
      }

      // Sincronizar cajas afectadas (descuenta del stock disponible si venían de caja)
      await syncCajasStockInSupabase(bajaDetectedCodes, 'BAJA');

      // Descuento automático por cada rodeo afectado (auto-detectados + fallback)
      const descuentosAplicados = [];
      if (bajaForm.descontar_rodeo && bajaRodeosDescuentoList.length > 0) {
        const singleMode = bajaRodeosDescuentoList.length === 1;
        for (const item of bajaRodeosDescuentoList) {
          const { patch, descontadas, detalle } = buildRodeoDescuentoPatch(
            item.rodeoObj,
            item.count,
            singleMode ? bajaForm.categoria_descuento : ''
          );
          if (descontadas > 0 && Object.keys(patch).length > 0) {
            const { error: errRodeo } = await supabase
              .from('rodeos')
              .update(patch)
              .eq('id', item.rodeoObj.id);
            if (errRodeo) {
              console.warn('Error descontando cabezas del rodeo:', item.rodeoObj.nombre, errRodeo);
            } else {
              descuentosAplicados.push(
                `${descontadas} cab. de "${item.rodeoObj.nombre}"${
                  detalle.length ? ` (${detalle.join(', ')})` : ''
                }`
              );
            }
          }
        }
      }

      const msgDescuento = descuentosAplicados.length > 0 ? ' · Stock actualizado en rodeos' : '';

      // Registrar movimiento(s) trazables en historial para Planilla de Recuento / Corte
      const tipoMov =
        motivo === 'Muerte'
          ? 'Mortandad / Baja Caravanas'
          : motivo === 'Consumo'
          ? 'Consumo / Baja Caravanas'
          : motivo === 'Traslado'
          ? 'Traslado / Salida Caravanas'
          : 'Venta / Salida DT-e';

      try {
        if (bajaRodeosDescuentoList.length > 0) {
          const movRows = bajaRodeosDescuentoList.map((item) => ({
            fecha,
            tipo_movimiento: tipoMov,
            rodeo_id: item.rodeoObj.id,
            rodeo_nombre: item.rodeoObj.nombre,
            potrero_origen: item.rodeoObj.potrero_numero ?? null,
            potrero_destino: null,
            categoria_afectada: 'Caravanas SENASA',
            cantidad_cabezas: item.count,
            motivo_observaciones: `Baja SENASA (${item.count} cab. · ${motivo}${
              bajaForm.dte_numero ? ` · DT-e ${bajaForm.dte_numero}` : ''
            }). ${bajaForm.observaciones || ''}`.trim(),
          }));
          await supabase.from('movimientos_hacienda').insert(movRows);
        } else {
          await supabase.from('movimientos_hacienda').insert({
            fecha,
            tipo_movimiento: tipoMov,
            rodeo_id: bajaRodeoObj?.id || null,
            rodeo_nombre: bajaRodeoObj?.nombre || 'Baja SENASA',
            potrero_origen: bajaRodeoObj?.potrero_numero ?? null,
            potrero_destino: null,
            categoria_afectada: 'Caravanas SENASA',
            cantidad_cabezas: bajaDetectedCodes.length,
            motivo_observaciones: `Baja de ${bajaDetectedCodes.length} caravanas (${motivo}${
              bajaForm.dte_numero ? ` · DT-e ${bajaForm.dte_numero}` : ''
            }). ${bajaAnalysis.disponibles > 0 ? `${bajaAnalysis.disponibles} desde caja. ` : ''}${
              bajaForm.observaciones || ''
            }`.trim(),
          });
        }
      } catch (histErr) {
        console.warn('Historial baja caravanas:', histErr);
      }

      const rodeosResumen = bajaRodeosDescuentoList
        .map((item) => `${item.rodeoObj.nombre} (${item.count})`)
        .join(' · ');
      const primaryRodeoName =
        bajaRodeosDescuentoList[0]?.rodeoObj?.nombre || bajaRodeoObj?.nombre || '';
      const shouldContinueToVenta =
        motivo === 'Venta / DTe' && bajaForm.continuar_a_venta && typeof onNavigate === 'function';
      const prefillPayload = shouldContinueToVenta
        ? {
            fecha,
            cabezas: bajaDetectedCodes.length,
            rodeo_nombre: primaryRodeoName,
            rodeosResumen,
            dte: bajaForm.dte_numero?.trim() || '',
            comprador: bajaForm.comprador?.trim() || '',
            caravanasTexto: bajaDetectedCodes.join(', '),
          }
        : null;

      notify?.(
        `✓ ${bajaDetectedCodes.length} caravanas dadas de baja${msgDescuento}`,
        'success'
      );
      setSelectedCodes([]);
      setActiveModal(null);
      await onRefresh?.({ silent: true });

      if (prefillPayload) {
        onNavigate('ventas', { prefillVenta: prefillPayload });
      }
    } catch (err) {
      notify?.(`Error registrando baja SENASA: ${err.message}`, 'error');
    } finally {
      setSaving(false);
    }
  }

  // =========================================================================
  // ELIMINAR CAJA O CARAVANA INDIVIDUAL
  // =========================================================================
  async function handleDeleteCaja(caja) {
    const ok = await confirmAction?.({
      title: `¿Eliminar Caja #${caja.caja_numero}?`,
      description: `Rango ${caja.desde} → ${caja.hasta}. Se eliminará el registro de la caja y sus caravanas que aún estén Disponibles (las Colocadas y Bajas se conservan en el historial).`,
      confirmText: 'Sí, eliminar caja',
      variant: 'danger',
    });
    if (!ok) return;

    setSaving(true);
    try {
      const { error } = await supabase.from('cajas_caravanas').delete().eq('id', caja.id);
      if (error) throw error;

      // Eliminar solo las caravanas de esta caja que aún estén en estado Disponible
      if (caja._codigosDisponibles?.length > 0) {
        for (let i = 0; i < caja._codigosDisponibles.length; i += 100) {
          const chunk = caja._codigosDisponibles.slice(i, i + 100);
          await supabase.from('animales').delete().in('caravana', chunk);
        }
      }

      if (String(filterCajaId) === String(caja.id)) setFilterCajaId(null);
      notify?.(`Caja #${caja.caja_numero} eliminada.`, 'success');
      await onRefresh?.({ silent: true });
    } catch (err) {
      notify?.(`Error eliminando caja: ${err.message}`, 'error');
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteCaravana(animal) {
    const ok = await confirmAction?.({
      title: `¿Eliminar caravana ${animal.caravana}?`,
      description: 'Se borrará este registro del Padrón General de Caravanas.',
      confirmText: 'Eliminar',
      variant: 'danger',
    });
    if (!ok) return;

    try {
      const { error } = await supabase.from('animales').delete().eq('id', animal.id);
      if (error) throw error;
      notify?.(`Caravana ${animal.caravana} eliminada.`, 'success');
      await onRefresh?.({ silent: true });
    } catch (err) {
      notify?.(`Error al eliminar caravana: ${err.message}`, 'error');
    }
  }

  // =========================================================================
  // EXPORTAR PADRÓN FILTRADO A EXCEL
  // =========================================================================
  function handleExportExcel() {
    try {
      const rows = filteredAnimales.map((a) => {
        const st = getEstadoCaravanaCanonico(a);
        return {
          'N° Caravana': a.caravana,
          Estado: st === 'DISPONIBLE' ? 'Disponible' : st === 'COLOCADA' ? 'Colocada' : 'Baja / Remitida',
          'Caja / Lote': getCajaLabelForAnimal(a),
          'Rodeo Asignado': a.rodeo || 'En depósito',
          'Fecha Colocación': a.fecha_colocacion ? formatFechaAR(a.fecha_colocacion) : '-',
          'Fecha Salida': a.fecha_salida ? formatFechaAR(a.fecha_salida) : '-',
          Motivo: st === 'BAJA' ? getMotivoBajaLabel(a) : '-',
          'DT-e': a.dte_numero || '-',
          Observaciones: a.observaciones || '',
        };
      });
      const ws = XLSX.utils.json_to_sheet(rows);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'Padron Caravanas');
      XLSX.writeFile(wb, `Padron_Caravanas_SanJose_${todayIso}.xlsx`);
      notify?.(`Excel exportado con ${rows.length} caravanas.`, 'success');
    } catch (err) {
      notify?.(`Error exportando Excel: ${err.message}`, 'error');
    }
  }

  // Selección de checkboxes en tabla
  const toggleSelectCode = (code) => {
    setSelectedCodes((prev) =>
      prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code]
    );
  };

  const allPageSelected =
    paginatedAnimales.length > 0 &&
    paginatedAnimales.every((a) => selectedCodes.includes(String(a.caravana).trim().toUpperCase()));

  const toggleSelectAllPage = () => {
    const pageCodes = paginatedAnimales.map((a) => String(a.caravana).trim().toUpperCase());
    if (allPageSelected) {
      setSelectedCodes((prev) => prev.filter((c) => !pageCodes.includes(c)));
    } else {
      setSelectedCodes((prev) => Array.from(new Set([...prev, ...pageCodes])));
    }
  };

  const activeCajaFilterObj = filterCajaId
    ? cajasEnriquecidas.find((c) => String(c.id) === String(filterCajaId))
    : null;

  return (
    <div className="space-y-4">
      {/* ================================================================= */}
      {/* 0. CABECERA PROTAGONISTA: AUDITORÍA OFICIAL SENASA (RENSPA JS307) */}
      {/* ================================================================= */}
      {(() => {
        const totalCaravanas = kpis.disponibles + kpis.colocadas + kpis.bajas;
        const pctColocadas = totalCaravanas > 0 ? ((kpis.colocadas / totalCaravanas) * 100).toFixed(1) : '0.0';
        const pctStock = totalCaravanas > 0 ? ((kpis.disponibles / totalCaravanas) * 100).toFixed(1) : '0.0';
        const pctBajas = totalCaravanas > 0 ? ((kpis.bajas / totalCaravanas) * 100).toFixed(1) : '0.0';
        return (
          <div className="bg-white rounded-2xl shadow-sm border border-slate-200/90 p-5 sm:p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-100">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-xl bg-emerald-950 text-white flex items-center justify-center shrink-0 shadow-sm">
                  <ShieldCheck className="w-6 h-6 text-emerald-300" />
                </div>
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-[10px] font-black uppercase tracking-wider text-emerald-900 bg-emerald-100 px-2.5 py-0.5 rounded-full border border-emerald-300">
                      RENSPA 01.063.0.00235/00 · CUIG JS307 · Oficial SENASA
                    </span>
                    <span className="text-xs text-slate-500 font-medium">· Conciliación Cuadrada</span>
                  </div>
                  <h3 className="text-base sm:text-lg font-black text-slate-950 mt-0.5">
                    Auditoría & Trazabilidad Individual de Caravanas
                  </h3>
                </div>
              </div>
            </div>

            <p className="text-xs text-slate-600 leading-relaxed tabular-nums">
              Resumen consolidado de las <strong className="text-slate-900">{totalCaravanas.toLocaleString('es-AR')}</strong> caravanas oficiales registradas ante SENASA/SIGSA por Establecimiento San José. Balance cuadrado:{' '}
              <strong className="text-slate-900">
                {kpis.colocadas.toLocaleString('es-AR')} puestas en campo + {kpis.disponibles.toLocaleString('es-AR')} en stock + {kpis.bajas.toLocaleString('es-AR')} salidas/bajas = {totalCaravanas.toLocaleString('es-AR')} totales
              </strong>.
            </p>

            {/* Fila Única Consolidada de 4 KPIs (interactivos como filtro rápido) */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1 tabular-nums">
              <button
                type="button"
                onClick={() => setFilterEstado('TODOS')}
                className={`text-left bg-slate-50 border rounded-xl p-3 transition cursor-pointer ${
                  filterEstado === 'TODOS' ? 'border-slate-400 ring-1 ring-slate-300' : 'border-slate-200/80 hover:border-slate-300'
                }`}
              >
                <div className="text-[10px] font-bold uppercase text-slate-600">Total Padrón</div>
                <div className="text-lg font-black text-slate-950 mt-0.5">
                  {totalCaravanas.toLocaleString('es-AR')} <span className="text-xs font-normal text-slate-500">un.</span>
                </div>
                <div className="text-[10px] font-bold text-slate-500 mt-0.5">100% SIGSA</div>
              </button>

              <button
                type="button"
                onClick={() => setFilterEstado((prev) => (prev === 'COLOCADA' ? 'TODOS' : 'COLOCADA'))}
                className={`text-left bg-emerald-50/70 border rounded-xl p-3 transition cursor-pointer ${
                  filterEstado === 'COLOCADA' ? 'border-emerald-500 ring-2 ring-emerald-200' : 'border-emerald-200/80 hover:border-emerald-400'
                }`}
              >
                <div className="text-[10px] font-bold uppercase text-emerald-800">Activas en Campo</div>
                <div className="text-lg font-black text-emerald-950 mt-0.5">
                  {kpis.colocadas.toLocaleString('es-AR')} <span className="text-xs font-normal text-slate-500">un.</span>
                </div>
                <div className="text-[10px] font-bold text-emerald-700 mt-0.5 truncate">
                  {pctColocadas}% · En {kpis.rodeosConCaravanas} {kpis.rodeosConCaravanas === 1 ? 'rodeo' : 'rodeos'} activos
                </div>
              </button>

              <button
                type="button"
                onClick={() => setFilterEstado((prev) => (prev === 'DISPONIBLE' ? 'TODOS' : 'DISPONIBLE'))}
                className={`text-left bg-sky-50/70 border rounded-xl p-3 transition cursor-pointer ${
                  filterEstado === 'DISPONIBLE' ? 'border-sky-500 ring-2 ring-sky-200' : 'border-sky-200/80 hover:border-sky-400'
                }`}
              >
                <div className="text-[10px] font-bold uppercase text-sky-800">En Stock Físico</div>
                <div className="text-lg font-black text-sky-950 mt-0.5">
                  {kpis.disponibles.toLocaleString('es-AR')} <span className="text-xs font-normal text-slate-500">un.</span>
                </div>
                <div className="text-[10px] font-bold text-sky-700 mt-0.5 truncate">
                  {pctStock}% · {kpis.cajasConStock} {kpis.cajasConStock === 1 ? 'caja' : 'cajas'} con stock
                </div>
              </button>

              <button
                type="button"
                onClick={() => setFilterEstado((prev) => (prev === 'BAJA' ? 'TODOS' : 'BAJA'))}
                className={`text-left bg-amber-50/70 border rounded-xl p-3 transition cursor-pointer ${
                  filterEstado === 'BAJA' ? 'border-amber-500 ring-2 ring-amber-200' : 'border-amber-200/80 hover:border-amber-400'
                }`}
              >
                <div className="text-[10px] font-bold uppercase text-amber-800">Salidas / Bajas</div>
                <div className="text-lg font-black text-amber-950 mt-0.5">
                  {kpis.bajas.toLocaleString('es-AR')} <span className="text-xs font-normal text-slate-500">un.</span>
                </div>
                <div className="text-[10px] font-bold text-amber-700 mt-0.5 truncate">
                  {pctBajas}% · Ventas / DT-e, muertes y traslados
                </div>
              </button>
            </div>
          </div>
        );
      })()}

      {/* ================================================================= */}
      {/* 2. BARRA DE ACCIONES PRINCIPALES                                  */}
      {/* ================================================================= */}
      <div className="bg-white rounded-2xl border border-slate-200 p-3 shadow-xs flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={openCompraModal}
            className="px-3.5 py-2 rounded-xl bg-[#14532d] hover:bg-[#0f4023] text-white text-xs font-bold flex items-center gap-1.5 shadow-sm transition active:scale-95 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Registrar Compra / Cajas</span>
          </button>

          <button
            type="button"
            onClick={() => openColocarModal()}
            className="px-3.5 py-2 rounded-xl bg-blue-700 hover:bg-blue-800 text-white text-xs font-bold flex items-center gap-1.5 shadow-sm transition active:scale-95 cursor-pointer"
          >
            <Send className="w-3.5 h-3.5" />
            <span>Asignar / Colocar en Rodeo</span>
          </button>

          <button
            type="button"
            onClick={() => openBajaModal()}
            className="px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-sm transition active:scale-95 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Registrar Salida / Baja (SENASA)</span>
          </button>

          {typeof onOpenHistorialSenasa === 'function' && (
            <button
              type="button"
              onClick={onOpenHistorialSenasa}
              className="px-3.5 py-2 rounded-xl bg-purple-50 hover:bg-purple-100 text-purple-900 border border-purple-200 text-xs font-bold flex items-center gap-1.5 transition cursor-pointer"
              title="Ver historial agrupado de movimientos SENASA en Línea de Tiempo"
            >
              <span>🕒 Historial SENASA</span>
            </button>
          )}

          {(() => {
            const seenNorm = new Set();
            let hasAnomalies = (animales || []).length > 1600;
            if (!hasAnomalies) {
              for (const a of animales || []) {
                const raw = String(a.caravana || '').trim().toUpperCase().replace(/[\s-]+/g, '');
                if (/^320\d{11}$/.test(raw)) {
                  hasAnomalies = true;
                  break;
                }
                const norm = /^320\d{11}$/.test(raw) ? raw.padStart(15, '0') : raw;
                if (norm && seenNorm.has(norm)) {
                  hasAnomalies = true;
                  break;
                }
                if (norm) seenNorm.add(norm);
              }
            }
            if (!hasAnomalies) return null;
            return (
          <button
            type="button"
            onClick={async () => {
              const norm15 = (raw) => {
                let c = String(raw || '').trim().toUpperCase().replace(/[\s-]+/g, '');
                if (/^320\d{11}$/.test(c)) c = c.padStart(15, '0');
                return c;
              };
              const getPriority = (a) => {
                const st = String(a.estado_caravana || a.estado || '').toUpperCase();
                const is15 = String(a.caravana || '').trim().length === 15 ? 1 : 0;
                if (st.includes('BAJA') || st.includes('VENTA') || st.includes('MUERT')) return 30 + is15;
                if (st.includes('PUESTA') || st.includes('CAMPO') || st.includes('COLOCADA')) return 20 + is15;
                return 10 + is15;
              };

              const byNorm = new Map();
              const dupIds = [];
              const toPad15 = [];

              [...(animales || [])]
                .sort((a, b) => getPriority(b) - getPriority(a))
                .forEach((a) => {
                  const raw = String(a.caravana || '').trim().toUpperCase();
                  const norm = norm15(raw);
                  if (!norm) return;
                  if (byNorm.has(norm)) {
                    dupIds.push(a.id);
                  } else {
                    byNorm.set(norm, { ...a, caravana: norm });
                    if (raw !== norm) toPad15.push({ id: a.id, caravana: norm });
                  }
                });

              const ok = await (confirmAction
                ? confirmAction({
                    title: '🧹 Limpiar Caravanas Duplicadas y Normalizar Padrón',
                    description: `Se detectaron ${dupIds.length} fila(s) duplicada(s) y ${toPad15.length} código(s) de 14 dígitos (320...) para pasar a 15 dígitos (0320...). Se conservará una única entrada por número oficial (prioridad: Baja > Colocada > Disponible) y se conciliarán las ${(cajasCaravanas || []).length} cajas.`,
                    confirmText: dupIds.length > 0 ? `Eliminar ${dupIds.length} duplicadas y conciliar` : 'Normalizar y conciliar cajas',
                    variant: 'danger',
                  })
                : Promise.resolve(window.confirm(`¿Eliminar ${dupIds.length} caravanas duplicadas y conciliar cajas?`)));

              if (!ok) return;

              try {
                for (let i = 0; i < dupIds.length; i += 100) {
                  const { error: delErr } = await supabase
                    .from('animales')
                    .delete()
                    .in('id', dupIds.slice(i, i + 100));
                  if (delErr) throw delErr;
                }
                for (const upd of toPad15) {
                  await supabase.from('animales').update({ caravana: upd.caravana }).eq('id', upd.id);
                }

                // Eliminar evento duplicado de 160 cab. en VAQUILLONAS OTOÑO (17/12/2026) si existiera
                if (dupIds.length >= 100) {
                  await supabase
                    .from('movimientos_hacienda')
                    .delete()
                    .eq('cantidad_cabezas', 160)
                    .ilike('rodeo_nombre', '%VAQUILLONAS%');
                }

                // Conciliar usadas y en_stock de cada caja con números únicos
                const uniqueList = Array.from(byNorm.values());
                for (const c of cajasCaravanas || []) {
                  const totalC = Number(c.cantidad || 0);
                  if (totalC <= 0) continue;
                  const dNum = Number(norm15(c.desde || c.rango_desde || '').replace(/\D/g, '')) || 0;
                  const hNum = Number(norm15(c.hasta || c.rango_hasta || '').replace(/\D/g, '')) || 0;
                  let usadasUnicas = 0;
                  if (dNum > 0 && hNum >= dNum) {
                    uniqueList.forEach((a) => {
                      const n = Number(norm15(a.caravana).replace(/\D/g, '')) || 0;
                      if (n >= dNum && n <= hNum) usadasUnicas += 1;
                    });
                  } else {
                    usadasUnicas = Math.min(totalC, Number(c.usadas || 0));
                  }
                  const usadasCap = Math.min(totalC, usadasUnicas);
                  const enStockCap = Math.max(0, totalC - usadasCap);
                  await supabase
                    .from('cajas_caravanas')
                    .update({ usadas: usadasCap, en_stock: enStockCap })
                    .eq('id', c.id);
                }

                notify?.(
                  `Limpieza completada: ${dupIds.length} duplicadas eliminadas, ${toPad15.length} normalizadas a 15 dígitos. Nuevo padrón único: ${uniqueList.length.toLocaleString('es-AR')} caravanas.`,
                  'success'
                );
                await onRefresh?.();
              } catch (err) {
                notify?.(`Error limpiando duplicados: ${err.message}`, 'error');
              }
            }}
            className="px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-black flex items-center gap-1.5 shadow-sm transition active:scale-95 cursor-pointer"
            title="Normalizar códigos de 14 a 15 dígitos, eliminar caravanas duplicadas y conciliar cajas"
          >
            <span>🧹 Limpiar Duplicados</span>
          </button>
            );
          })()}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleExportExcel}
            className="px-3 py-2 rounded-xl bg-white hover:bg-slate-50 border border-slate-300 text-slate-700 text-xs font-bold flex items-center gap-1.5 transition cursor-pointer"
            title="Exportar padrón filtrado a Excel"
          >
            <FileDown className="w-3.5 h-3.5 text-emerald-700" />
            <span className="hidden sm:inline">Excel</span>
          </button>
          {onExportAuditoriaPdf && (
            <button
              type="button"
              onClick={onExportAuditoriaPdf}
              className="px-3 py-2 rounded-xl bg-white hover:bg-slate-50 border border-slate-300 text-slate-700 text-xs font-bold flex items-center gap-1.5 transition cursor-pointer"
              title="Generar Reporte PDF SENASA"
            >
              <FileText className="w-3.5 h-3.5 text-slate-600" />
              <span className="hidden sm:inline">PDF SENASA</span>
            </button>
          )}
        </div>
      </div>

      {/* ================================================================= */}
      {/* 3. INVENTARIO DE CAJAS Y RANGOS (Panel integrado colapsable)      */}
      {/* ================================================================= */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
        <button
          type="button"
          onClick={() => setShowCajasPanel((prev) => !prev)}
          className="w-full px-4 py-3 flex items-center justify-between bg-slate-50/80 hover:bg-slate-100/70 transition cursor-pointer border-b border-slate-200"
        >
          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4 text-emerald-800" />
            <span className="text-xs font-extrabold text-slate-800 uppercase tracking-wide">
              Cajas y Rangos Registrados ({cajasEnriquecidas.length})
            </span>
          </div>
          <div className="flex items-center gap-2 text-xs text-slate-500 font-semibold">
            <span>{showCajasPanel ? 'Ocultar' : 'Mostrar'}</span>
            {showCajasPanel ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </div>
        </button>

        {showCajasPanel && (
          <div className="p-4">
            {cajasEnriquecidas.length === 0 ? (
              <div className="text-center py-6 bg-slate-50 rounded-xl border border-dashed border-slate-300">
                <Package className="w-8 h-8 text-slate-400 mx-auto mb-2" />
                <p className="text-xs font-bold text-slate-700">
                  Todavía no hay cajas de caravanas cargadas.
                </p>
                <p className="text-[11px] text-slate-500 mt-0.5 mb-3">
                  Usá &ldquo;Registrar Compra / Cajas&rdquo; para cargar cajas de 25, 50 o rangos manuales.
                </p>
                <button
                  type="button"
                  onClick={openCompraModal}
                  className="px-3.5 py-1.5 rounded-lg bg-emerald-800 hover:bg-emerald-900 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Cargar primera compra
                </button>
              </div>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-slate-200">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-100 text-slate-700 uppercase font-bold text-[10px] border-b border-slate-200">
                    <tr>
                      <th className="py-2.5 px-3">Caja / Lote</th>
                      <th className="py-2.5 px-3">Rango (Desde → Hasta)</th>
                      <th className="py-2.5 px-3 text-center">Total</th>
                      <th className="py-2.5 px-3 text-center">Disponibles</th>
                      <th className="py-2.5 px-3 text-center">Colocadas</th>
                      <th className="py-2.5 px-3 text-center">Bajas</th>
                      <th className="py-2.5 px-3 text-right">Acciones</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {cajasEnriquecidas.map((c) => {
                      const isFiltered = String(filterCajaId) === String(c.id);
                      return (
                        <React.Fragment key={c.id}>
                        <tr
                          className={`transition ${
                            isFiltered ? 'bg-emerald-50/70' : 'hover:bg-slate-50'
                          }`}
                        >
                          <td className="py-2.5 px-3">
                            {(() => {
                              const subList = buildSubCajasFisicas(c);
                              const isCaja5 = Number(c.caja_numero) === 5 || String(c.desde || '').includes('11048200');
                              const isCaja6 = Number(c.caja_numero) === 6 || String(c.desde || '').includes('07589125');
                              const loteFisico = isCaja5
                                ? 'Lote físico 90797'
                                : isCaja6
                                  ? 'Lote físico 91348 · Blanco'
                                  : c.marca || 'SENASA';
                              const fechaLote = c.fecha_compra ? `Lote ${formatFechaAR(c.fecha_compra)} · ` : '';
                              const chipSub =
                                subList.length > 0
                                  ? `${subList.length} cajas de ${subList[0].capacidad}`
                                  : null;
                              const abiertasCount = subList.filter((s) => s.estado === 'Abierta').length;
                              const firstCajaConStock = cajasEnriquecidas.find((x) => x._disponibles > 0);
                              const esUsarPrimero = firstCajaConStock && String(firstCajaConStock.id) === String(c.id);
                              return (
                                <>
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span className="font-extrabold text-slate-900">Caja #{c.caja_numero}</span>
                                    {esUsarPrimero && (
                                      <span className="px-1.5 py-0.5 rounded-md bg-emerald-100 border border-emerald-300 text-emerald-900 text-[9.5px] font-black whitespace-nowrap">
                                        Usar primero
                                      </span>
                                    )}
                                    {chipSub && (
                                      <span className="px-1.5 py-0.5 rounded-md bg-slate-100 border border-slate-200 text-slate-600 text-[9.5px] font-bold whitespace-nowrap">
                                        {chipSub}
                                      </span>
                                    )}
                                    {abiertasCount > 0 && (
                                      <span className="px-1.5 py-0.5 rounded-md bg-amber-50 border border-amber-200 text-amber-800 text-[9.5px] font-extrabold whitespace-nowrap">
                                        {abiertasCount === 1 ? '1 abierta' : `${abiertasCount} abiertas`}
                                      </span>
                                    )}
                                  </div>
                                  <div className="text-[10.5px] text-slate-500 mt-0.5 tabular-nums">
                                    {fechaLote}{loteFisico} · {c._total} u. ({c._disponibles} disp. · {c._colocadas} col. · {c._bajas} bajas)
                                  </div>
                                </>
                              );
                            })()}
                          </td>
                          <td className="py-2.5 px-3 font-mono text-[11px] font-semibold text-slate-800 whitespace-nowrap">
                            {c.desde} <span className="text-slate-400">→</span> {c.hasta}
                          </td>
                          <td className="py-2.5 px-3 text-center font-bold text-slate-700 tabular-nums">
                            {c._total}
                          </td>
                          <td className="py-2.5 px-3 text-center tabular-nums">
                            <span
                              className={`inline-flex px-2 py-0.5 rounded-full text-[11px] font-bold ${
                                c._disponibles > 0
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : 'bg-slate-100 text-slate-500'
                              }`}
                            >
                              {c._disponibles}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-center tabular-nums">
                            <span className="inline-flex px-2 py-0.5 rounded-full text-[11px] font-bold bg-blue-50 text-blue-800">
                              {c._colocadas}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-center tabular-nums">
                            <span className="inline-flex px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-50 text-amber-800">
                              {c._bajas}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              {c._disponibles > 0 && (
                                <button
                                  type="button"
                                  onClick={() => openColocarModal({ caja: c })}
                                  className="px-2.5 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-800 font-bold text-[11px] transition cursor-pointer"
                                  title="Asignar esta caja a un rodeo"
                                >
                                  Colocar
                                </button>
                              )}
                              {(() => {
                                const subBtnList = buildSubCajasFisicas(c);
                                if (subBtnList.length === 0) return null;
                                const isOpen = Boolean(expandedSubCajas[String(c.id)]);
                                return (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setExpandedSubCajas((prev) => ({
                                        ...prev,
                                        [String(c.id)]: !prev[String(c.id)],
                                      }))
                                    }
                                    className={`px-2 py-1 rounded-lg font-bold text-[11px] transition cursor-pointer border ${
                                      isOpen
                                        ? 'bg-slate-800 text-white border-slate-800'
                                        : 'bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-200'
                                    }`}
                                    title="Ver desglose compacto por sub-cajas físicas"
                                  >
                                    Sub-cajas ({subBtnList.length}) {isOpen ? '▾' : '▸'}
                                  </button>
                                );
                              })()}
                              <button
                                type="button"
                                onClick={() =>
                                  setFilterCajaId((prev) =>
                                    String(prev) === String(c.id) ? null : c.id
                                  )
                                }
                                className={`px-2.5 py-1 rounded-lg font-bold text-[11px] transition cursor-pointer ${
                                  isFiltered
                                    ? 'bg-emerald-800 text-white'
                                    : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                                }`}
                              >
                                {isFiltered ? 'Filtrada' : 'Ver'}
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteCaja(c)}
                                className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 transition cursor-pointer"
                                title="Eliminar caja"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                        {Boolean(expandedSubCajas[String(c.id)]) && (() => {
                          const subCajas = buildSubCajasFisicas(c);
                          if (subCajas.length === 0) return null;
                          const abiertas = subCajas.filter((s) => s.estado === 'Abierta');
                          const cerradas = subCajas.filter((s) => s.estado === 'Cerrada');
                          const terminadas = subCajas.filter((s) => s.estado === 'Terminada');
                          const showTerm = Boolean(showTerminadasByCaja[String(c.id)]);
                          const visibles = showTerm
                            ? [...abiertas, ...cerradas, ...terminadas]
                            : [...abiertas, ...cerradas];
                          return (
                            <tr key={`sub-${c.id}`} className="bg-slate-50/90">
                              <td colSpan={7} className="px-3 py-2.5">
                                <div className="rounded-xl border border-slate-200/90 bg-white overflow-hidden">
                                  <div className="divide-y divide-slate-100">
                                    {visibles.map((sub) => (
                                      <div
                                        key={sub.idx}
                                        className={`px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] ${
                                          sub.estado === 'Abierta'
                                            ? 'bg-amber-50/40'
                                            : sub.estado === 'Terminada'
                                              ? 'bg-slate-50/70 opacity-70'
                                              : 'bg-white'
                                        }`}
                                      >
                                        <div className="flex items-center gap-2 min-w-0 flex-wrap">
                                          <span className="font-extrabold text-slate-900 whitespace-nowrap">
                                            {sub.label}{sub.controlNum ? ` · Ctrl ${sub.controlNum}` : ''}
                                          </span>
                                          <span className="font-mono text-[10.5px] text-slate-500 whitespace-nowrap">
                                            {sub.desde} → {sub.hasta}
                                          </span>
                                          <span
                                            className={`px-1.5 py-0.5 rounded-full text-[9.5px] font-extrabold whitespace-nowrap ${
                                              sub.estado === 'Cerrada'
                                                ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                                                : sub.estado === 'Abierta'
                                                  ? 'bg-amber-100 text-amber-900 border border-amber-300'
                                                  : 'bg-slate-100 text-slate-500 border border-slate-200'
                                            }`}
                                          >
                                            {sub.estado === 'Cerrada'
                                              ? 'Cerrada'
                                              : sub.estado === 'Abierta'
                                                ? `Abierta (${sub.disponibles}/${sub.capacidad})`
                                                : 'Terminada'}
                                          </span>
                                          {sub.estado === 'Abierta' && (sub.tramosLibres || []).length > 0 && (
                                            <span
                                              className="text-[10px] font-mono text-amber-900 bg-amber-50 border border-amber-200/80 rounded px-1.5 py-0.5"
                                              title={`Tramos libres: ${sub.tramosLibres.join(', ')}`}
                                            >
                                              Libres: {sub.tramosLibres.join(', ')}
                                            </span>
                                          )}
                                        </div>
                                        <div className="flex items-center gap-2.5 ml-auto shrink-0">
                                          <span className="text-[10.5px] text-slate-600 tabular-nums whitespace-nowrap">
                                            <strong className="text-emerald-700">{sub.disponibles} disp.</strong> ·{' '}
                                            <strong className="text-blue-700">{sub.colocadas} col.</strong> ·{' '}
                                            <strong className="text-amber-700">
                                              {sub.bajas === 1 ? '1 baja' : `${sub.bajas} bajas`}
                                            </strong>
                                          </span>
                                          {sub.disponibles > 0 && (
                                            <button
                                              type="button"
                                              onClick={() =>
                                                openColocarModal({
                                                  caja: c,
                                                  preselectedList: sub.libresCodes,
                                                })
                                              }
                                              className="px-2 py-0.5 rounded-md bg-blue-50 hover:bg-blue-100 text-blue-800 font-bold text-[10.5px] transition cursor-pointer whitespace-nowrap"
                                            >
                                              Colocar
                                            </button>
                                          )}
                                        </div>
                                      </div>
                                    ))}
                                  </div>
                                  {terminadas.length > 0 && (
                                    <div className="px-3 py-1.5 bg-slate-50 border-t border-slate-100 flex items-center justify-between text-[10.5px]">
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setShowTerminadasByCaja((prev) => ({
                                            ...prev,
                                            [String(c.id)]: !prev[String(c.id)],
                                          }))
                                        }
                                        className="font-bold text-slate-500 hover:text-slate-800 cursor-pointer"
                                      >
                                        {showTerm
                                          ? `Ocultar terminadas (${terminadas.length})`
                                          : `Ver terminadas (${terminadas.length})`}
                                      </button>
                                    </div>
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        })()}
                      </React.Fragment>
                    );
                  })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>

      {/* ================================================================= */}
      {/* 4. PADRÓN GENERAL DE CARAVANAS (Tabla unificada con filtros)      */}
      {/* ================================================================= */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs p-4 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
              <Tag className="w-4 h-4 text-emerald-800" />
              Padrón General de Caravanas
              <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 text-xs font-bold tabular-nums">
                {filteredAnimales.length.toLocaleString('es-AR')}
              </span>
            </h3>
            <p className="text-[11px] text-slate-500">
              Buscá por número exacto, rango (ej. 0001-0050), caja o rodeo asignado.
            </p>
          </div>

          {activeCajaFilterObj && (
            <button
              type="button"
              onClick={() => setFilterCajaId(null)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-900 text-xs font-bold cursor-pointer hover:bg-emerald-200"
            >
              <Filter className="w-3 h-3" />
              <span>
                Caja #{activeCajaFilterObj.caja_numero} ({activeCajaFilterObj.desde}→
                {activeCajaFilterObj.hasta})
              </span>
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Filtros rápidos */}
        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
          <div className="sm:col-span-5 relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Buscar caravana, rango (0001-0050), caja o DT-e..."
              className="w-full pl-9 pr-8 py-2 text-xs rounded-xl border border-slate-300 bg-white focus:outline-none focus:ring-2 focus:ring-emerald-600/30 focus:border-emerald-600"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="sm:col-span-3">
            <select
              value={filterEstado}
              onChange={(e) => setFilterEstado(e.target.value)}
              className="w-full px-3 py-2 text-xs font-semibold rounded-xl border border-slate-300 bg-white focus:outline-none focus:ring-2 focus:ring-emerald-600/30"
            >
              <option value="TODOS">Estado: Todos</option>
              <option value="DISPONIBLE">Disponibles en Caja</option>
              <option value="COLOCADA">Colocadas en Campo</option>
              <option value="BAJA">Bajas / Remitidas</option>
            </select>
          </div>

          <div className="sm:col-span-4">
            <select
              value={filterRodeo}
              onChange={(e) => setFilterRodeo(e.target.value)}
              className="w-full px-3 py-2 text-xs font-semibold rounded-xl border border-slate-300 bg-white focus:outline-none focus:ring-2 focus:ring-emerald-600/30"
            >
              <option value="TODOS">Rodeo: Todos</option>
              <option value="SIN_RODEO">Sin rodeo (En depósito)</option>
              {rodeos.map((r) => (
                <option key={r.id} value={r.nombre}>
                  {r.nombre}
                  {r.potrero_numero != null ? ` (Pot. ${r.potrero_numero})` : ''}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Barra de acciones sobre selección */}
        {selectedCodes.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-emerald-50 border border-emerald-200">
            <span className="text-xs font-bold text-emerald-900">
              {selectedCodes.length}{' '}
              {selectedCodes.length === 1 ? 'caravana seleccionada' : 'caravanas seleccionadas'}
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => openColocarModal({ preselectedList: selectedCodes })}
                className="px-3 py-1.5 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-bold cursor-pointer"
              >
                Colocar en Rodeo
              </button>
              <button
                type="button"
                onClick={() => openBajaModal({ preselectedList: selectedCodes })}
                className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold cursor-pointer"
              >
                Dar de Baja (SENASA)
              </button>
              <button
                type="button"
                onClick={() => setSelectedCodes([])}
                className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-600 text-xs font-semibold cursor-pointer"
              >
                Limpiar
              </button>
            </div>
          </div>
        )}

        {/* Filtro rápido de fechas para el Padrón */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <DateRangeQuickFilter
            datePreset={caravanaTable.datePreset}
            setDatePreset={(v) => {
              caravanaTable.setDatePreset(v);
              setPage(1);
            }}
            dateFrom={caravanaTable.dateFrom}
            setDateFrom={(v) => {
              caravanaTable.setDateFrom(v);
              setPage(1);
            }}
            dateTo={caravanaTable.dateTo}
            setDateTo={(v) => {
              caravanaTable.setDateTo(v);
              setPage(1);
            }}
            clearDateFilter={() => {
              caravanaTable.clearDateFilter();
              setPage(1);
            }}
            hasDateFilter={caravanaTable.hasDateFilter}
          />
          <span className="text-[11px] font-semibold text-slate-500">
            {sortedAnimales.length} caravanas en vista
          </span>
        </div>

        {/* Tabla del Padrón */}
        <div className="overflow-x-auto rounded-xl border border-slate-200">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-100 text-slate-700 uppercase font-bold text-[10px] border-b border-slate-200">
              <tr>
                <th className="py-2.5 px-3 w-8">
                  <input
                    type="checkbox"
                    checked={allPageSelected}
                    onChange={toggleSelectAllPage}
                    className="rounded border-slate-300 text-emerald-700 focus:ring-emerald-600"
                  />
                </th>
                <SortableTh
                  label="N° Caravana"
                  sortKey="caravana"
                  activeKey={caravanaTable.sortKey}
                  activeDir={caravanaTable.sortDir}
                  onToggle={caravanaTable.toggleSort}
                  className="py-2.5 px-3"
                />
                <SortableTh
                  label="Estado"
                  sortKey="estado"
                  activeKey={caravanaTable.sortKey}
                  activeDir={caravanaTable.sortDir}
                  onToggle={caravanaTable.toggleSort}
                  className="py-2.5 px-3"
                />
                <SortableTh
                  label="Caja / Lote"
                  sortKey="caja"
                  activeKey={caravanaTable.sortKey}
                  activeDir={caravanaTable.sortDir}
                  onToggle={caravanaTable.toggleSort}
                  className="py-2.5 px-3"
                />
                <SortableTh
                  label="Rodeo Asignado"
                  sortKey="rodeo"
                  activeKey={caravanaTable.sortKey}
                  activeDir={caravanaTable.sortDir}
                  onToggle={caravanaTable.toggleSort}
                  className="py-2.5 px-3"
                />
                <SortableTh
                  label="Fecha / Motivo / DT-e"
                  sortKey="fecha"
                  activeKey={caravanaTable.sortKey}
                  activeDir={caravanaTable.sortDir}
                  onToggle={caravanaTable.toggleSort}
                  className="py-2.5 px-3"
                />
                <th className="py-2.5 px-3 text-right w-14"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {paginatedAnimales.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-slate-500">
                    No se encontraron caravanas con los filtros actuales.
                  </td>
                </tr>
              ) : (
                paginatedAnimales.map((a) => {
                  const code = String(a.caravana || '').trim().toUpperCase();
                  const st = getEstadoCaravanaCanonico(a);
                  const isChecked = selectedCodes.includes(code);

                  return (
                    <tr
                      key={a.id || code}
                      className={`transition ${isChecked ? 'bg-emerald-50/50' : 'hover:bg-slate-50'}`}
                    >
                      <td className="py-2 px-3">
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => toggleSelectCode(code)}
                          className="rounded border-slate-300 text-emerald-700 focus:ring-emerald-600"
                        />
                      </td>
                      <td className="py-2 px-3 font-mono font-bold text-slate-900 whitespace-nowrap">
                        {a.caravana}
                      </td>
                      <td className="py-2 px-3 whitespace-nowrap">
                        {st === 'DISPONIBLE' && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-600" />
                            Disponible
                          </span>
                        )}
                        {st === 'COLOCADA' && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-blue-100 text-blue-800">
                            <span className="w-1.5 h-1.5 rounded-full bg-blue-600" />
                            Colocada
                          </span>
                        )}
                        {st === 'BAJA' && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-900">
                            <span className="w-1.5 h-1.5 rounded-full bg-amber-600" />
                            Baja · {getMotivoBajaLabel(a)}
                          </span>
                        )}
                      </td>
                      <td className="py-2 px-3 text-slate-600 max-w-[180px] truncate">
                        {getCajaLabelForAnimal(a)}
                      </td>
                      <td className="py-2 px-3">
                        {a.rodeo && a.rodeo !== 'Sin asignar' ? (
                          <span className="font-semibold text-slate-800">
                            {a.rodeo}
                            {a.potrero_actual != null && (
                              <span className="ml-1 text-[10px] text-slate-500">
                                (Pot. {a.potrero_actual})
                              </span>
                            )}
                          </span>
                        ) : (
                          <span className="text-slate-400">En depósito</span>
                        )}
                      </td>
                      <td className="py-2 px-3 text-[11px] text-slate-600">
                        {st === 'BAJA' ? (
                          <span>
                            {a.fecha_salida ? formatFechaAR(a.fecha_salida) : '-'}
                            {a.dte_numero ? ` · DT-e ${a.dte_numero}` : ''}
                          </span>
                        ) : st === 'COLOCADA' ? (
                          <span>
                            {a.fecha_colocacion ? `Col. ${formatFechaAR(a.fecha_colocacion)}` : 'Activa'}
                          </span>
                        ) : (
                          <span className="text-slate-400">Lista para colocar</span>
                        )}
                      </td>
                      <td className="py-2 px-3 text-right">
                        <button
                          type="button"
                          onClick={() => handleDeleteCaravana(a)}
                          className="p-1 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 transition cursor-pointer"
                          title="Eliminar caravana"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Paginación */}
        {totalPages > 1 && (
          <div className="flex items-center justify-between pt-1 text-xs text-slate-600">
            <span>
              Mostrando {(safePage - 1) * PAGE_SIZE + 1}–
              {Math.min(safePage * PAGE_SIZE, filteredAnimales.length)} de{' '}
              {filteredAnimales.length.toLocaleString('es-AR')}
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="p-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="px-2 font-bold">
                Pág. {safePage} / {totalPages}
              </span>
              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="p-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* ================================================================= */}
      {/* MODAL 1: REGISTRAR COMPRA / CAJAS (25, 50 o Rango Manual)         */}
      {/* ================================================================= */}
      {activeModal === 'compra' && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5">
          <form
            onSubmit={handleConfirmCompra}
            className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden"
          >
            <div className="px-5 py-4 bg-emerald-950 text-white flex items-center justify-between">
              <div>
                <h3 className="text-base font-black flex items-center gap-2">
                  <Package className="w-5 h-5 text-emerald-400" />
                  Registrar Compra / Cajas de Caravanas
                </h3>
                <p className="text-xs text-emerald-200/90 mt-0.5">
                  Cargá una o varias cajas (25, 50 u. o rango manual). Todas ingresan al Padrón como Disponibles.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveModal(null)}
                className="p-1.5 rounded-lg text-emerald-200 hover:text-white hover:bg-white/10 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4 flex-1">
              {/* Botón IA: Cargar desde foto de etiqueta (cámara o archivo, prellena para confirmación manual) */}
              <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-emerald-50/70 border border-emerald-200">
                <div className="text-xs text-emerald-950 font-semibold">
                  ¿Tenés la caja a mano? Sacale foto a la etiqueta SENASA para prellenar CUIG, rango de 15 dígitos y control.
                </div>
                <label className="px-3 py-1.5 rounded-xl bg-emerald-800 hover:bg-emerald-900 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition shrink-0">
                  <span>{scanningEtiquetaIA ? 'Leyendo etiqueta...' : '📷 Cargar desde foto de etiqueta'}</span>
                  <input
                    type="file"
                    accept="image/*"
                    capture="environment"
                    className="hidden"
                    disabled={scanningEtiquetaIA}
                    onChange={handleScanEtiquetaCaravanas}
                  />
                </label>
              </div>

              {/* Datos generales de la compra */}
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 bg-slate-50 p-3.5 rounded-xl border border-slate-200">
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Fecha Compra
                  </label>
                  <input
                    type="date"
                    value={compraMeta.fecha_compra}
                    onChange={(e) =>
                      setCompraMeta({ ...compraMeta, fecha_compra: e.target.value })
                    }
                    className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 bg-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Etiqueta / Lote de Compra
                  </label>
                  <input
                    type="text"
                    value={compraMeta.lote_etiqueta}
                    onChange={(e) =>
                      setCompraMeta({ ...compraMeta, lote_etiqueta: e.target.value })
                    }
                    placeholder="Ej. Compra Dic 2026"
                    className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 bg-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Marca / Tipo
                  </label>
                  <input
                    type="text"
                    value={compraMeta.marca}
                    onChange={(e) => setCompraMeta({ ...compraMeta, marca: e.target.value })}
                    placeholder="Allflex SENASA"
                    className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 bg-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Proveedor (opc.)
                  </label>
                  <input
                    type="text"
                    value={compraMeta.proveedor}
                    onChange={(e) =>
                      setCompraMeta({ ...compraMeta, proveedor: e.target.value })
                    }
                    placeholder="Veterinaria / SIGSA"
                    className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 bg-white"
                  />
                </div>
              </div>

              {/* Filas de Cajas */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-extrabold text-slate-800 uppercase tracking-wide">
                    Detalle de Cajas ({compraRows.length})
                  </span>
                  <span className="text-[11px] text-slate-500">
                    Acepta prefijos SENASA (ej. AR0001, 032000000123001) o correlativos
                  </span>
                </div>

                {compraRows.map((row, idx) => {
                  const qty = countRange(row.desde, row.hasta);
                  const isManual = row.tipo === 'manual';
                  return (
                    <div
                      key={row.uid}
                      className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end p-3 rounded-xl border border-slate-200 bg-white shadow-2xs"
                    >
                      <div className="sm:col-span-2">
                        <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">
                          Caja N°
                        </label>
                        <input
                          type="number"
                          min="1"
                          value={row.caja_numero}
                          onChange={(e) =>
                            updateCompraRow(row.uid, { caja_numero: e.target.value })
                          }
                          className="w-full px-2.5 py-1.5 text-xs font-bold rounded-lg border border-slate-300"
                        />
                      </div>

                      <div className="sm:col-span-3">
                        <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">
                          Tamaño de Caja
                        </label>
                        <select
                          value={row.tipo}
                          onChange={(e) => updateCompraRow(row.uid, { tipo: e.target.value })}
                          className="w-full px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 bg-white"
                        >
                          <option value="50">Caja x 50</option>
                          <option value="25">Caja x 25</option>
                          <option value="manual">Rango manual (empezada)</option>
                        </select>
                      </div>

                      <div className="sm:col-span-3">
                        <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">
                          N° Desde *
                        </label>
                        <input
                          type="text"
                          required
                          value={row.desde}
                          onChange={(e) => updateCompraRow(row.uid, { desde: e.target.value })}
                          placeholder={idx === 0 ? 'Ej. 0001 o AR0001' : 'N° inicial'}
                          className="w-full px-2.5 py-1.5 text-xs font-mono font-bold rounded-lg border border-slate-300"
                        />
                      </div>

                      <div className="sm:col-span-3">
                        <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">
                          N° Hasta {isManual ? '*' : '(auto)'}
                        </label>
                        <input
                          type="text"
                          required
                          readOnly={!isManual}
                          value={row.hasta}
                          onChange={(e) => updateCompraRow(row.uid, { hasta: e.target.value })}
                          placeholder={isManual ? 'N° final' : 'Se calcula solo'}
                          className={`w-full px-2.5 py-1.5 text-xs font-mono font-bold rounded-lg border ${
                            isManual
                              ? 'border-slate-300 bg-white'
                              : 'border-slate-200 bg-slate-100 text-slate-700'
                          }`}
                        />
                      </div>

                      <div className="sm:col-span-1 flex items-center justify-between sm:justify-end gap-1 pb-0.5">
                        <span
                          className={`px-2 py-1 rounded-lg text-[11px] font-extrabold tabular-nums ${
                            qty > 0
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-slate-100 text-slate-400'
                          }`}
                        >
                          {qty > 0 ? `${qty}u` : '—'}
                        </span>
                        {compraRows.length > 1 && (
                          <button
                            type="button"
                            onClick={() => removeCompraRow(row.uid)}
                            className="p-1 text-slate-400 hover:text-red-600 cursor-pointer"
                            title="Quitar fila"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => addCompraRow(true)}
                    className="px-3 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-900 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Agregar caja correlativa (Desde = último Hasta + 1)
                  </button>
                  <button
                    type="button"
                    onClick={() => addCompraRow(false)}
                    className="px-3 py-1.5 rounded-xl bg-white hover:bg-slate-50 border border-slate-300 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Agregar otra caja (nuevo rango)
                  </button>
                </div>
              </div>
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs font-bold text-slate-700">
                Total a registrar:{' '}
                <span className="text-emerald-800 font-black">
                  {compraRows.length} {compraRows.length === 1 ? 'caja' : 'cajas'} ·{' '}
                  {compraPreview.totalCaravanas.toLocaleString('es-AR')} caravanas Disponibles
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setActiveModal(null)}
                  className="px-3.5 py-2 rounded-xl border border-slate-300 bg-white text-slate-700 text-xs font-bold cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving || compraPreview.totalCaravanas === 0}
                  className="px-4 py-2 rounded-xl bg-[#14532d] hover:bg-[#0f4023] text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                >
                  {saving ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4" />
                  )}
                  Confirmar Compra ({compraPreview.totalCaravanas})
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* ================================================================= */}
      {/* MODAL 2 (ACCIÓN A): ASIGNAR / COLOCAR EN RODEO                    */}
      {/* ================================================================= */}
      {activeModal === 'colocar' && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5">
          <form
            onSubmit={handleConfirmColocar}
            className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden"
          >
            <div className="px-5 py-4 bg-blue-950 text-white flex items-center justify-between">
              <div>
                <h3 className="text-base font-black flex items-center gap-2">
                  <Send className="w-4 h-4 text-blue-300" />
                  Asignar / Colocar Caravanas en Rodeo
                </h3>
                <p className="text-xs text-blue-200/90 mt-0.5">
                  Seleccioná una caja entera, un rango o pegá un listado y vinculalo a un Rodeo.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveModal(null)}
                className="p-1.5 rounded-lg text-blue-200 hover:text-white hover:bg-white/10 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4 flex-1">
              {/* Selector de modo */}
              <div className="grid grid-cols-3 gap-1.5 p-1 bg-slate-100 rounded-xl border border-slate-200">
                {[
                  { id: 'caja', label: 'Caja entera' },
                  { id: 'rango', label: 'Rango (Desde → Hasta)' },
                  { id: 'lista', label: 'Pegar listado' },
                ].map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setColocarMode(tab.id)}
                    className={`py-2 px-2.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                      colocarMode === tab.id
                        ? 'bg-blue-700 text-white shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              {/* Input según modo */}
              {colocarMode === 'caja' && (
                <div className="space-y-3 bg-slate-50 p-3.5 rounded-xl border border-slate-200">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      Elegir Caja con Stock Disponible
                    </label>
                    <select
                      value={colocarForm.caja_id}
                      onChange={(e) =>
                        setColocarForm({ ...colocarForm, caja_id: e.target.value })
                      }
                      className="w-full px-3 py-2 text-xs font-semibold rounded-lg border border-slate-300 bg-white"
                    >
                      <option value="">-- Seleccionar caja --</option>
                      {cajasEnriquecidas
                        .filter((c) => c._disponibles > 0)
                        .map((c) => (
                          <option key={c.id} value={c.id}>
                            Caja #{c.caja_numero} · {c.desde} → {c.hasta} ({c._disponibles} disp.)
                          </option>
                        ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">
                      Cantidad a colocar (dejá vacío para colocar toda la caja disponible)
                    </label>
                    <input
                      type="number"
                      min="1"
                      value={colocarForm.caja_cantidad_parcial}
                      onChange={(e) =>
                        setColocarForm({
                          ...colocarForm,
                          caja_cantidad_parcial: e.target.value,
                        })
                      }
                      placeholder="Todas las disponibles"
                      className="w-full sm:w-56 px-3 py-1.5 text-xs rounded-lg border border-slate-300 bg-white"
                    />
                  </div>
                </div>
              )}

              {colocarMode === 'rango' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-slate-50 p-3.5 rounded-xl border border-slate-200">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      N° Desde *
                    </label>
                    <input
                      type="text"
                      value={colocarForm.desde}
                      onChange={(e) =>
                        setColocarForm({ ...colocarForm, desde: e.target.value })
                      }
                      placeholder="Ej. 0001 o AR0001"
                      className="w-full px-3 py-2 text-xs font-mono font-bold rounded-lg border border-slate-300 bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      N° Hasta *
                    </label>
                    <input
                      type="text"
                      value={colocarForm.hasta}
                      onChange={(e) =>
                        setColocarForm({ ...colocarForm, hasta: e.target.value })
                      }
                      placeholder="Ej. 0050 o AR0050"
                      className="w-full px-3 py-2 text-xs font-mono font-bold rounded-lg border border-slate-300 bg-white"
                    />
                  </div>
                </div>
              )}

              {colocarMode === 'lista' && (
                <div className="bg-slate-50 p-3.5 rounded-xl border border-slate-200">
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    Pegar listado de números (separados por coma, espacio o salto de línea)
                  </label>
                  <textarea
                    rows={4}
                    value={colocarForm.lista_texto}
                    onChange={(e) =>
                      setColocarForm({ ...colocarForm, lista_texto: e.target.value })
                    }
                    placeholder="Ej: 0001, 0002, 0003..."
                    className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 bg-white"
                  />
                </div>
              )}

              {/* Vista previa */}
              <div className="px-3.5 py-2.5 rounded-xl bg-blue-50 border border-blue-200 flex items-center justify-between text-xs">
                <span className="font-bold text-blue-900">
                  Caravanas detectadas para colocar:
                </span>
                <span className="px-2.5 py-0.5 rounded-full bg-blue-700 text-white font-black tabular-nums">
                  {colocarDetectedCodes.length}
                </span>
              </div>

              {/* Rodeo destino y fecha */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    Rodeo Destino *
                  </label>
                  <SearchableSelect
                    value={colocarForm.rodeo_id ? String(colocarForm.rodeo_id) : ''}
                    onChange={(val) =>
                      setColocarForm({ ...colocarForm, rodeo_id: val })
                    }
                    placeholder="-- Elegir rodeo --"
                    searchPlaceholder="Buscar rodeo o potrero..."
                    options={rodeos.map((r) => {
                      const tot = getRodeoTotalCabezas(r);
                      const desglose = formatRodeoDesglose(r);
                      return {
                        value: String(r.id),
                        label: `${r.nombre}${r.potrero_numero != null ? ` (Pot. ${r.potrero_numero})` : ''}`,
                        badge: `${tot} cab.`,
                        sublabel: desglose || '',
                        keywords: `${r.nombre} potrero ${r.potrero_numero || ''}`,
                      };
                    })}
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    Fecha de Colocación
                  </label>
                  <input
                    type="date"
                    value={colocarForm.fecha_colocacion}
                    onChange={(e) =>
                      setColocarForm({ ...colocarForm, fecha_colocacion: e.target.value })
                    }
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 bg-white"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  Observaciones (opcional)
                </label>
                <input
                  type="text"
                  value={colocarForm.observaciones}
                  onChange={(e) =>
                    setColocarForm({ ...colocarForm, observaciones: e.target.value })
                  }
                  placeholder="Ej. Destete / Manga potrero 4"
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 bg-white"
                />
              </div>
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setActiveModal(null)}
                className="px-3.5 py-2 rounded-xl border border-slate-300 bg-white text-slate-700 text-xs font-bold cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={saving || colocarDetectedCodes.length === 0 || !colocarForm.rodeo_id}
                className="px-4 py-2 rounded-xl bg-blue-700 hover:bg-blue-800 text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
              >
                {saving ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <CheckCircle2 className="w-4 h-4" />
                )}
                Colocar {colocarDetectedCodes.length} Caravanas
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ================================================================= */}
      {/* MODAL 3 (ACCIÓN B): REGISTRAR SALIDA / VENTA / BAJA (SENASA)      */}
      {/* REGLA CRÍTICA: SIN BLOQUEO (Colocadas, Disponibles o Nuevas)      */}
      {/* ================================================================= */}
      {activeModal === 'baja' && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5">
          <form
            onSubmit={handleConfirmBaja}
            className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden"
          >
            <div className="px-5 py-4 bg-amber-900 text-white flex items-center justify-between">
              <div>
                <h3 className="text-base font-black flex items-center gap-2">
                  <LogOut className="w-4 h-4 text-amber-300" />
                  Registrar Salida / Venta / Baja (SENASA)
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setActiveModal(null)}
                className="p-1.5 rounded-lg text-amber-200 hover:text-white hover:bg-white/10 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4 flex-1">
              {/* Modo de carga */}
              <div className="grid grid-cols-2 gap-1.5 p-1 bg-slate-100 rounded-xl border border-slate-200">
                <button
                  type="button"
                  onClick={() => setBajaMode('lista')}
                  className={`py-2 px-3 rounded-lg text-xs font-bold transition cursor-pointer ${
                    bajaMode === 'lista'
                      ? 'bg-amber-600 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Pegar listado SENASA
                </button>
                <button
                  type="button"
                  onClick={() => setBajaMode('rango')}
                  className={`py-2 px-3 rounded-lg text-xs font-bold transition cursor-pointer ${
                    bajaMode === 'rango'
                      ? 'bg-amber-600 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Ingresar rango (Desde → Hasta)
                </button>
              </div>

              {bajaMode === 'lista' ? (
                <div className="bg-slate-50 p-3.5 rounded-xl border border-slate-200">
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    Pegar números SENASA (separados por coma, espacio o salto de línea)
                  </label>
                  <textarea
                    rows={5}
                    value={bajaForm.lista_texto}
                    onChange={(e) =>
                      setBajaForm({ ...bajaForm, lista_texto: e.target.value })
                    }
                    placeholder="Pegá aquí el listado de caravanas del DT-e o SENASA..."
                    className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 bg-white"
                  />
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-slate-50 p-3.5 rounded-xl border border-slate-200">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      N° Desde *
                    </label>
                    <input
                      type="text"
                      value={bajaForm.desde}
                      onChange={(e) => setBajaForm({ ...bajaForm, desde: e.target.value })}
                      placeholder="Ej. 0001 o AR0001"
                      className="w-full px-3 py-2 text-xs font-mono font-bold rounded-lg border border-slate-300 bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      N° Hasta *
                    </label>
                    <input
                      type="text"
                      value={bajaForm.hasta}
                      onChange={(e) => setBajaForm({ ...bajaForm, hasta: e.target.value })}
                      placeholder="Ej. 0050 o AR0050"
                      className="w-full px-3 py-2 text-xs font-mono font-bold rounded-lg border border-slate-300 bg-white"
                    />
                  </div>
                </div>
              )}

              {/* Resumen informativo (sin bloqueo) */}
              {bajaAnalysis.total > 0 && (
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 space-y-1.5">
                  <div className="flex items-center justify-between text-xs font-extrabold text-amber-950">
                    <span className="flex items-center gap-1.5">
                      <AlertCircle className="w-4 h-4 text-amber-700" />
                      {bajaAnalysis.total} caravanas listas para dar de baja
                    </span>
                    <span className="text-[11px] font-bold text-emerald-800">Sin bloqueo</span>
                  </div>
                  <div className="flex flex-wrap gap-2 text-[11px]">
                    {bajaAnalysis.colocadas > 0 && (
                      <span className="px-2 py-0.5 rounded-full bg-blue-100 text-blue-900 font-bold">
                        {bajaAnalysis.colocadas} Colocadas en campo
                      </span>
                    )}
                    {bajaAnalysis.disponibles > 0 && (
                      <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-900 font-bold">
                        {bajaAnalysis.disponibles} Disponibles en caja (se ponen y se van)
                      </span>
                    )}
                    {bajaAnalysis.nuevas > 0 && (
                      <span className="px-2 py-0.5 rounded-full bg-slate-200 text-slate-800 font-bold">
                        {bajaAnalysis.nuevas} Sin padrón previo (baja directa)
                      </span>
                    )}
                    {bajaAnalysis.yaDadasDeBaja > 0 && (
                      <span className="px-2 py-0.5 rounded-full bg-amber-200 text-amber-950 font-bold">
                        {bajaAnalysis.yaDadasDeBaja} Ya figuraban de baja
                      </span>
                    )}
                  </div>
                  {(bajaAnalysis.rodeosDetectados.length > 0 || bajaAnalysis.sinRodeoCount > 0) && (
                    <div className="pt-1.5 mt-1 border-t border-amber-200/80 flex flex-wrap items-center gap-1.5 text-[11px]">
                      <span className="font-bold text-amber-900">Rodeos detectados:</span>
                      {bajaAnalysis.rodeosDetectados.map((rd) => (
                        <span
                          key={rd.nombre}
                          className="px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-900 font-bold border border-indigo-200"
                        >
                          {rd.count} en {rd.nombre}
                        </span>
                      ))}
                      {bajaAnalysis.sinRodeoCount > 0 && (
                        <span className="px-2 py-0.5 rounded-full bg-slate-200 text-slate-700 font-semibold">
                          {bajaAnalysis.sinRodeoCount} sin rodeo asignado
                        </span>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Motivo, Fecha y DT-e */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    Fecha *
                  </label>
                  <input
                    type="date"
                    required
                    value={bajaForm.fecha}
                    onChange={(e) => setBajaForm({ ...bajaForm, fecha: e.target.value })}
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 bg-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    Motivo *
                  </label>
                  <select
                    value={bajaForm.motivo}
                    onChange={(e) => setBajaForm({ ...bajaForm, motivo: e.target.value })}
                    className="w-full px-3 py-2 text-xs font-bold rounded-lg border border-slate-300 bg-white"
                  >
                    <option value="Venta / DTe">Venta / DTe</option>
                    <option value="Muerte">Muerte</option>
                    <option value="Consumo">Consumo</option>
                    <option value="Traslado">Traslado</option>
                    <option value="Corrección / Ajuste de carga">Corrección / Ajuste de carga</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    N° DT-e (opcional)
                  </label>
                  <input
                    type="text"
                    value={bajaForm.dte_numero}
                    onChange={(e) =>
                      setBajaForm({ ...bajaForm, dte_numero: e.target.value })
                    }
                    placeholder="Ej. 012345678"
                    className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 bg-white"
                  />
                </div>
              </div>

              {/* Rodeo origen (fallback para sin rodeo) + descuento automático por rodeo */}
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
                {bajaGruposSinResolver.map((g) => (
                  <div key={g.key} className="flex flex-col sm:flex-row sm:items-center gap-1.5 sm:gap-3">
                    <span className="text-xs text-slate-700 sm:w-1/2">
                      <span className="font-bold">{g.label}</span> · Descontar estas {g.count} cab. de:
                    </span>
                    <select
                      value={bajaGroupAssign[g.key] || ''}
                      onChange={(e) =>
                        setBajaGroupAssign((prev) => ({ ...prev, [g.key]: e.target.value }))
                      }
                      className={`flex-1 px-3 py-2 text-xs font-semibold rounded-lg border bg-white ${
                        bajaGroupAssign[g.key] ? 'border-slate-300' : 'border-amber-400'
                      }`}
                    >
                      <option value="">Elegir rodeo…</option>
                      {rodeos.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.nombre} · {getRodeoTotalCabezas(r)} cab.
                        </option>
                      ))}
                    </select>
                  </div>
                ))}

                {bajaRodeosDescuentoList.length > 0 && (
                  <div className="space-y-2 pt-1 border-t border-slate-200 first:border-t-0 first:pt-0">
                    <label className="flex items-start gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={bajaForm.descontar_rodeo}
                        onChange={(e) =>
                          setBajaForm({ ...bajaForm, descontar_rodeo: e.target.checked })
                        }
                        className="mt-0.5 rounded border-slate-300 text-amber-600 focus:ring-amber-500"
                      />
                      <span className="text-xs font-bold text-slate-800">
                        Descontar del stock:{' '}
                        <span className="text-indigo-800">
                          {bajaRodeosDescuentoList
                            .map((item) => `${item.count} cab. en ${item.rodeoObj.nombre}`)
                            .join(' · ')}
                        </span>
                      </span>
                    </label>

                    {bajaForm.descontar_rodeo && bajaRodeosDescuentoList.length === 1 && !showCatAdjust && (
                      <button
                        type="button"
                        onClick={() => setShowCatAdjust(true)}
                        className="pl-6 text-[11px] text-slate-500 underline hover:text-slate-800 cursor-pointer"
                      >
                        Ajustar categoría
                      </button>
                    )}
                    {bajaForm.descontar_rodeo && bajaRodeosDescuentoList.length === 1 && showCatAdjust && (
                      <div className="pl-6">
                        <select
                          value={bajaForm.categoria_descuento}
                          onChange={(e) =>
                            setBajaForm({
                              ...bajaForm,
                              categoria_descuento: e.target.value,
                            })
                          }
                          className="w-full sm:w-64 px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 bg-white"
                        >
                          <option value="">Automático (según stock del rodeo)</option>
                          {RODEO_CATEGORY_COLUMNS.filter(
                            (c) => (parseInt(bajaRodeosDescuentoList[0].rodeoObj[c.key], 10) || 0) > 0
                          ).map((c) => (
                            <option key={c.key} value={c.key}>
                              {c.label} ({bajaRodeosDescuentoList[0].rodeoObj[c.key]} cab.)
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {bajaForm.motivo === 'Venta / DTe' && typeof onNavigate === 'function' && (
                <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200">
                  <label className="flex items-start gap-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={bajaForm.continuar_a_venta}
                      onChange={(e) =>
                        setBajaForm({ ...bajaForm, continuar_a_venta: e.target.checked })
                      }
                      className="mt-0.5 rounded border-emerald-400 text-emerald-600 focus:ring-emerald-500"
                    />
                    <div className="text-xs">
                      <span className="font-bold text-emerald-950 block">
                        💰 Cargar importe de la venta ahora (Ventas y Finanzas)
                      </span>
                    </div>
                  </label>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  Comprador / Destino (opcional)
                </label>
                <input
                  type="text"
                  value={bajaForm.comprador}
                  onChange={(e) => setBajaForm({ ...bajaForm, comprador: e.target.value })}
                  placeholder="Ej. Consignataria / Frigorífico"
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 bg-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  Observaciones (opcional)
                </label>
                <input
                  type="text"
                  value={bajaForm.observaciones}
                  onChange={(e) =>
                    setBajaForm({ ...bajaForm, observaciones: e.target.value })
                  }
                  placeholder="Detalle adicional"
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 bg-white"
                />
              </div>
              </div>
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setActiveModal(null)}
                className="px-3.5 py-2 rounded-xl border border-slate-300 bg-white text-slate-700 text-xs font-bold cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={saving || bajaDetectedCodes.length === 0}
                className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
              >
                {saving ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <CheckCircle2 className="w-4 h-4" />
                )}
                Confirmar Baja ({bajaDetectedCodes.length})
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
