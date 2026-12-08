// src/components/SiembrasView.jsx
// Módulo Minimalista de Siembras & Lotes (Sprint 4)
// Vista limpia por campaña/lote + Drawer único de carga/edición + Sincronización por ID con Agenda

import React, { useState, useMemo, useEffect } from 'react';
import * as XLSX from 'xlsx';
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
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import { formatFechaAR } from '../utils/dateHelper';
import { confirmAction } from './ConfirmDialog';
import NumericInput from './NumericInput';

const ESTADOS_CICLO = ['Planificada', 'Sembrada', 'Emergida', 'En pastoreo'];

const UNIDADES_INSUMO = [
  'Bolsa 25 kg',
  'Bolsa 50 kg',
  'Bidón 20 L',
  'Bidón 5 L',
  'Litro',
  'Kg',
  'Unidad',
];

function normalizarEstadoSiembra(rawEstado) {
  const s = String(rawEstado || '').trim().toLowerCase();
  if (s.includes('planif') || s.includes('barbecho') || s.includes('pendiente')) return 'Planificada';
  if (s.includes('emerg')) return 'Emergida';
  if (s.includes('pastor') || s.includes('cosech')) return 'En pastoreo';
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
    case 'En pastoreo':
      return 'bg-sky-50 text-sky-900 border-sky-300';
    default:
      return 'bg-slate-100 text-slate-800 border-slate-300';
  }
}

// Extrae las indicaciones de caldo/dilución si fueron guardadas en observaciones
function splitCaldoYNotas(observacionesRaw = '') {
  const raw = String(observacionesRaw || '').trim();
  if (!raw) return { caldo: '', notas: '' };
  const match = raw.match(/\[Caldo\/Dilución:\s*([^\]]+)\]/i);
  if (match) {
    const caldo = match[1].trim();
    const notas = raw.replace(match[0], '').trim();
    return { caldo, notas };
  }
  return { caldo: '', notas: raw };
}

function joinCaldoYNotas(caldo = '', notas = '') {
  const c = String(caldo || '').trim();
  const n = String(notas || '').trim();
  if (c && n) return `[Caldo/Dilución: ${c}] ${n}`;
  if (c) return `[Caldo/Dilución: ${c}]`;
  return n;
}

// Unifica insumos_json y receta_json legados en una sola lista limpia sin duplicados
function normalizarInsumosLista(siembra) {
  const rawInsumos = Array.isArray(siembra?.insumos_json) ? siembra.insumos_json : [];
  const rawReceta = Array.isArray(siembra?.receta_json) ? siembra.receta_json : [];
  const source = rawInsumos.length > 0 ? rawInsumos : rawReceta;

  return source
    .filter((it) => it && (it.producto || it.nombre))
    .map((it, idx) => {
      const cantidad = Number(it.cantidad ?? it.envases ?? it.total_lote ?? it.dosis_ha ?? 0) || 0;
      const precioUnit = Number(it.precio_unitario_usd ?? it.precio_unitario ?? it.precio_usd ?? 0) || 0;
      const subtotal = precioUnit > 0 ? Math.round(cantidad * precioUnit * 100) / 100 : 0;
      return {
        _key: it.id || `ins_${idx}_${Date.now()}`,
        producto: String(it.producto || it.nombre || '').trim(),
        unidad: String(it.unidad || it.envase || 'Litro').trim(),
        dosis_o_cantidad: cantidad,
        precio_unitario_usd: precioUnit,
        subtotal_usd: subtotal,
      };
    });
}

export default function SiembrasView({
  siembras = [],
  potreros = [],
  fechaOperacion = '',
  dolarRef = 1600,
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

  // Filtros limpios de la vista principal
  const [campanaFilter, setCampanaFilter] = useState('TODAS');
  const [estadoFilter, setEstadoFilter] = useState('TODOS');
  const [searchQuery, setSearchQuery] = useState('');
  const [mostrarHistoricas, setMostrarHistoricas] = useState(false);
  const [menuAccionesOpen, setMenuAccionesOpen] = useState(false);

  // Estado del Drawer único (carga y edición)
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    id: null,
    potrero_numero: '',
    ha_sembradas: '',
    cultivo_variedad: '',
    variedad_hibrido: '',
    fecha: todayIso,
    estado: 'Planificada',
    campana: '2026/2027',
    vigencia: 'Activa',
    insumos: [],
    indicaciones_caldo: '',
    notas: '',
  });

  // Campañas disponibles dinámicas
  const campanasDisponibles = useMemo(() => {
    const set = new Set(['2026/2027']);
    (siembras || []).forEach((s) => {
      if (s.campana) set.add(s.campana);
    });
    return Array.from(set).sort().reverse();
  }, [siembras]);

  // Deep-linking desde Calendario u otros módulos (abre el Drawer por ID exacto)
  useEffect(() => {
    if (!navContext) return;
    if (navContext.siembraId != null) {
      const target = (siembras || []).find((s) => String(s.id) === String(navContext.siembraId));
      if (target) {
        openEditDrawer(target);
      }
      onClearNavContext?.();
    } else if (navContext.action === 'nueva_siembra') {
      openNewDrawer();
      onClearNavContext?.();
    }
  }, [navContext, siembras, onClearNavContext]);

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
          const pot = potreros.find((p) => Number(p.numero) === Number(s.potrero_numero));
          const hay = `${s.potrero_numero || ''} ${pot?.nombre || ''} ${s.cultivo_variedad || ''} ${s.variedad_hibrido || ''} ${s.observaciones || ''}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => String(b.fecha || '').localeCompare(String(a.fecha || '')));
  }, [siembras, potreros, mostrarHistoricas, campanaFilter, estadoFilter, searchQuery]);

  // KPIs limpios
  const kpis = useMemo(() => {
    let totalHa = 0;
    let totalUsd = 0;
    const porEstado = { Planificada: 0, Sembrada: 0, Emergida: 0, 'En pastoreo': 0 };

    siembrasFiltradas.forEach((s) => {
      const ha = Number(s.ha_sembradas || s.hectareas) || 0;
      totalHa += ha;
      const ins = normalizarInsumosLista(s);
      const sumIns = ins.reduce((acc, i) => acc + (Number(i.subtotal_usd) || 0), 0);
      totalUsd += sumIns > 0 ? sumIns : Number(s.costo_insumos_usd || s.costo_total_usd || 0);
      const est = normalizarEstadoSiembra(s.estado);
      if (porEstado[est] !== undefined) porEstado[est] += 1;
    });

    return {
      lotes: siembrasFiltradas.length,
      totalHa,
      totalUsd,
      usdHa: totalHa > 0 ? totalUsd / totalHa : 0,
      porEstado,
    };
  }, [siembrasFiltradas]);

  // Abrir Drawer para Nueva Siembra
  function openNewDrawer() {
    setForm({
      id: null,
      potrero_numero: '',
      ha_sembradas: '',
      cultivo_variedad: '',
      variedad_hibrido: '',
      fecha: todayIso,
      estado: 'Planificada',
      campana: campanaFilter !== 'TODAS' ? campanaFilter : '2026/2027',
      vigencia: 'Activa',
      insumos: [],
      indicaciones_caldo: '',
      notas: '',
    });
    setDrawerOpen(true);
  }

  // Abrir Drawer para Editar Siembra existente (siempre preservando id)
  function openEditDrawer(siembra) {
    const { caldo, notas } = splitCaldoYNotas(siembra.observaciones || '');
    setForm({
      id: siembra.id,
      potrero_numero: siembra.potrero_numero != null ? String(siembra.potrero_numero) : '',
      ha_sembradas: Number(siembra.ha_sembradas || siembra.hectareas || 0),
      cultivo_variedad: siembra.cultivo_variedad || '',
      variedad_hibrido: siembra.variedad_hibrido || '',
      fecha: siembra.fecha || todayIso,
      estado: normalizarEstadoSiembra(siembra.estado),
      campana: siembra.campana || '2026/2027',
      vigencia: siembra.vigencia || (siembra.archivada ? 'Histórica' : 'Activa'),
      insumos: normalizarInsumosLista(siembra),
      indicaciones_caldo: caldo,
      notas,
    });
    setDrawerOpen(true);
  }

  // Manipulación de filas de la tabla única de insumos
  function handleAddInsumoRow() {
    setForm((prev) => ({
      ...prev,
      insumos: [
        ...prev.insumos,
        {
          _key: `ins_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          producto: '',
          unidad: 'Litro',
          dosis_o_cantidad: 0,
          precio_unitario_usd: 0,
          subtotal_usd: 0,
        },
      ],
    }));
  }

  function handleUpdateInsumoRow(idx, field, val) {
    setForm((prev) => {
      const next = [...prev.insumos];
      const row = { ...next[idx], [field]: val };
      const cant = Number(row.dosis_o_cantidad) || 0;
      const precio = Number(row.precio_unitario_usd) || 0;
      row.subtotal_usd = precio > 0 ? Math.round(cant * precio * 100) / 100 : 0;
      next[idx] = row;
      return { ...prev, insumos: next };
    });
  }

  function handleRemoveInsumoRow(idx) {
    setForm((prev) => ({
      ...prev,
      insumos: prev.insumos.filter((_, i) => i !== idx),
    }));
  }

  // Total en vivo del Drawer
  const drawerTotalUsd = useMemo(() => {
    return form.insumos.reduce((sum, it) => sum + (Number(it.subtotal_usd) || 0), 0);
  }, [form.insumos]);

  // Guardar Siembra (UPDATE estricto por id si existe; INSERT si es nueva; sincroniza potreros + Agenda)
  async function handleSaveSiembra(e) {
    e.preventDefault();
    if (!form.potrero_numero) {
      notify?.('Seleccioná un Potrero / Lote.', 'error');
      return;
    }
    if (!form.cultivo_variedad.trim()) {
      notify?.('Indicá el Cultivo o Recurso Forrajero.', 'error');
      return;
    }

    setSaving(true);
    try {
      const potNum = parseInt(form.potrero_numero, 10);
      const potObj = potreros.find((p) => Number(p.numero) === potNum);
      const ha = Number(form.ha_sembradas) || Number(potObj?.hectareas) || 0;
      const isActiva = form.vigencia !== 'Histórica';

      const insumosLimpios = (form.insumos || [])
        .filter((it) => String(it.producto || '').trim() !== '')
        .map((it) => {
          const cant = Number(it.dosis_o_cantidad) || 0;
          const precio = Number(it.precio_unitario_usd) || 0;
          const sub = precio > 0 ? Math.round(cant * precio * 100) / 100 : 0;
          return {
            producto: String(it.producto).trim(),
            unidad: it.unidad || 'Litro',
            cantidad: cant,
            precio_unitario_usd: precio,
            costo_usd: sub,
          };
        });

      const costoInsumosUsd = Math.round(
        insumosLimpios.reduce((acc, it) => acc + (Number(it.costo_usd) || 0), 0) * 100
      ) / 100;

      const obsFinal = joinCaldoYNotas(form.indicaciones_caldo, form.notas);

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
          .map((i) => `${i.producto} (${i.cantidad} ${i.unidad})`)
          .join(', '),
        receta_json: [],
        insumos_json: insumosLimpios,
        labores_json: [],
        costo_insumos_usd: costoInsumosUsd,
        costo_labores_usd: 0,
        costo_total_usd: costoInsumosUsd,
        costo_semilla: 0,
        costo_fertilizante: 0,
        costo_fumigacion: 0,
        costo_mano_obra: 0,
        moneda: 'USD',
        tipo_cambio: Number(dolarRef) || 1600,
        observaciones: obsFinal,
      };

      if (form.id != null) {
        // UPDATE estricto por ID único: actualiza in-place en labores_siembras y en el Calendario/Agenda sin duplicar
        const { error } = await supabase
          .from('labores_siembras')
          .update(payload)
          .eq('id', form.id);
        if (error) throw error;
        notify?.(
          `Siembra de P#${potNum} (${payload.cultivo_variedad}) actualizada y sincronizada en Agenda.`,
          'success'
        );
      } else {
        const { error } = await supabase.from('labores_siembras').insert(payload);
        if (error) throw error;
        notify?.(
          `Siembra de P#${potNum} (${payload.cultivo_variedad}) creada y agendada en Calendario.`,
          'success'
        );
      }

      // Sincronizar potrero activo en el mapa
      if (isActiva) {
        await supabase
          .from('potreros')
          .update({
            cultivo_actual: payload.cultivo_variedad,
            recurso_forrajero: payload.cultivo_variedad,
            ha_sembradas: ha,
            fecha_siembra: payload.fecha,
          })
          .eq('numero', potNum);
      }

      setDrawerOpen(false);
      await onRefresh?.({ silent: true });
    } catch (err) {
      console.error('Error guardando siembra:', err);
      notify?.(`Error al guardar siembra: ${err.message}`, 'error');
    } finally {
      setSaving(false);
    }
  }

  // Cambio rápido de estado en la tarjeta (UPDATE por id)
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

  // Eliminar siembra por id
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
      notify?.('Siembra eliminada correctamente.', 'success');
      await onRefresh?.({ silent: true });
    } catch (err) {
      notify?.(`Error al eliminar: ${err.message}`, 'error');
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
        const pot = potreros.find((p) => Number(p.numero) === Number(s.potrero_numero));
        const ha = Number(s.ha_sembradas || s.hectareas) || 0;
        const ins = normalizarInsumosLista(s);
        const totalUsd = ins.reduce((acc, i) => acc + (Number(i.subtotal_usd) || 0), 0);
        const { caldo } = splitCaldoYNotas(s.observaciones || '');
        const base = {
          Potrero: `P#${s.potrero_numero}${pot?.nombre ? ` · ${pot.nombre}` : ''}`,
          'Superficie (ha)': ha,
          'Cultivo / Recurso': s.cultivo_variedad || '',
          Variedad: s.variedad_hibrido || '',
          Fecha: formatFechaAR(s.fecha),
          Estado: normalizarEstadoSiembra(s.estado),
          Campaña: s.campana || '2026/2027',
          Insumos: ins.map((i) => `${i.producto} (${i.dosis_o_cantidad} ${i.unidad})`).join(' | '),
          'Caldo / Dilución': caldo,
        };
        if (showMoney) {
          base['Costo Insumos (USD)'] = totalUsd;
          base['USD / ha'] = ha > 0 ? Math.round((totalUsd / ha) * 100) / 100 : 0;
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
    <div className="space-y-5 animate-in fade-in duration-150">
      {/* 1. CABECERA MINIMALISTA (1 ACCIÓN PRIMARIA + MENÚ DISCRETO) */}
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
              Seguimiento simple de lotes sembrados, insumos aplicados y sincronización directa con Agenda.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {/* Única Acción Primaria Visible */}
          <button
            type="button"
            onClick={openNewDrawer}
            className="px-4 py-2 rounded-xl bg-[#14532d] hover:bg-[#0f4023] text-white font-bold text-xs inline-flex items-center gap-1.5 shadow-sm transition active:scale-95 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Nueva Siembra</span>
          </button>

          {/* Menú Discreto de Acciones Secundarias */}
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

      {/* 2. KPIs COMPACTOS */}
      <div className={`grid grid-cols-2 ${showMoney ? 'lg:grid-cols-4' : 'lg:grid-cols-3'} gap-3.5`}>
        <div className="bg-white rounded-2xl p-4 border border-slate-200/90 shadow-sm">
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block">
            Lotes en Seguimiento
          </span>
          <div className="text-2xl font-black text-slate-900 mt-1 tabular-nums">{kpis.lotes}</div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            {kpis.porEstado.Planificada} planif. · {kpis.porEstado.Sembrada} sembr.
          </div>
        </div>

        <div className="bg-white rounded-2xl p-4 border border-slate-200/90 shadow-sm">
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block">
            Superficie Total
          </span>
          <div className="text-2xl font-black text-emerald-900 mt-1 tabular-nums">
            {kpis.totalHa.toLocaleString('es-AR', { maximumFractionDigits: 1 })} <span className="text-sm font-bold text-slate-500">ha</span>
          </div>
          <div className="text-[11px] text-emerald-700 font-semibold mt-0.5">
            {kpis.porEstado.Emergida} emergidas · {kpis.porEstado['En pastoreo']} en pastoreo
          </div>
        </div>

        <div className="bg-white rounded-2xl p-4 border border-slate-200/90 shadow-sm">
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block">
            Ciclo Activo
          </span>
          <div className="text-sm font-black text-slate-800 mt-1.5">
            Planificada → Sembrada → Emergida → En pastoreo
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            Sincronizado automáticamente con Agenda
          </div>
        </div>

        {showMoney && (
          <div className="bg-white rounded-2xl p-4 border border-slate-200/90 shadow-sm">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block">
              Insumos Valorizados
            </span>
            <div className="text-2xl font-black text-slate-900 mt-1 tabular-nums">
              USD {kpis.totalUsd.toLocaleString('es-AR', { maximumFractionDigits: 0 })}
            </div>
            <div className="text-[11px] text-emerald-800 font-bold mt-0.5 tabular-nums">
              Promedio: USD {kpis.usdHa.toLocaleString('es-AR', { maximumFractionDigits: 1 })}/ha
            </div>
          </div>
        )}
      </div>

      {/* 3. BARRA DE FILTROS LIMPIA */}
      <div className="bg-white rounded-2xl p-3.5 border border-slate-200/90 shadow-sm flex flex-wrap items-center gap-2.5">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Buscar potrero, cultivo o variedad..."
            className="w-full pl-9 pr-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white text-xs text-slate-900 focus:outline-none focus:border-emerald-600"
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

        <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl border border-slate-200 overflow-x-auto">
          {['TODOS', ...ESTADOS_CICLO].map((est) => (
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
      </div>

      {/* 4. LISTADO PRINCIPAL LIMPIO DE SIEMBRAS */}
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
      ) : (
        <div className="space-y-3">
          {siembrasFiltradas.map((s) => {
            const potObj = potreros.find((p) => Number(p.numero) === Number(s.potrero_numero));
            const ha = Number(s.ha_sembradas || s.hectareas || potObj?.hectareas || 0);
            const estadoNorm = normalizarEstadoSiembra(s.estado);
            const insumosLista = normalizarInsumosLista(s);
            const totalUsd = insumosLista.reduce((acc, i) => acc + (Number(i.subtotal_usd) || 0), 0);
            const { caldo } = splitCaldoYNotas(s.observaciones || '');

            return (
              <div
                key={s.id}
                id={`siembra-card-${s.id}`}
                className="bg-white rounded-2xl border border-slate-200/90 hover:border-slate-300 shadow-sm p-4 transition"
              >
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                  {/* Izquierda: Potrero, Superficie, Cultivo y Fecha */}
                  <div className="flex items-start sm:items-center gap-3 min-w-0">
                    <div className="px-3 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 font-black text-sm shrink-0 tabular-nums">
                      P#{s.potrero_numero}
                    </div>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-sm font-black text-slate-900 truncate">
                          {potObj?.nombre || `Potrero #${s.potrero_numero}`}
                        </h3>
                        <span className="px-2 py-0.5 rounded-md bg-slate-100 border border-slate-200 text-[11px] font-bold text-slate-700 tabular-nums">
                          {ha.toLocaleString('es-AR', { maximumFractionDigits: 1 })} ha
                        </span>
                        <span className="text-xs font-extrabold text-emerald-800">
                          {s.cultivo_variedad}
                        </span>
                        {s.variedad_hibrido && (
                          <span className="text-[11px] font-medium text-slate-500">
                            ({s.variedad_hibrido})
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-3 mt-1 text-[11px] text-slate-500 font-medium">
                        <span className="inline-flex items-center gap-1">
                          <Calendar className="w-3.5 h-3.5 text-slate-400" />
                          <span>Siembra: <strong className="text-slate-700">{formatFechaAR(s.fecha)}</strong></span>
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <Package className="w-3.5 h-3.5 text-slate-400" />
                          <span>
                            {insumosLista.length} {insumosLista.length === 1 ? 'insumo' : 'insumos'}
                          </span>
                        </span>
                        {showMoney && totalUsd > 0 && (
                          <span className="font-bold text-emerald-800 tabular-nums">
                            USD {totalUsd.toLocaleString('es-AR', { maximumFractionDigits: 0 })}
                            {ha > 0 ? ` (${(totalUsd / ha).toFixed(1)} USD/ha)` : ''}
                          </span>
                        )}
                        {caldo && (
                          <span className="inline-flex items-center gap-1 text-sky-800 bg-sky-50 px-2 py-0.5 rounded-md border border-sky-200">
                            <Droplets className="w-3 h-3" />
                            <span className="truncate max-w-[240px]">{caldo}</span>
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Derecha: Estado rápido + Editar + Agenda + Eliminar */}
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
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

      {/* 5. DRAWER LATERAL ÚNICO DE CARGA Y EDICIÓN */}
      {drawerOpen && (
        <div
          className="fixed inset-0 z-[1100] bg-slate-900/60 backdrop-blur-xs flex justify-end animate-in fade-in duration-150"
          onClick={() => !saving && setDrawerOpen(false)}
        >
          <div
            className="bg-white w-full max-w-2xl h-full shadow-2xl border-l border-slate-200 flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header Drawer */}
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-white shrink-0">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800">
                  <Sprout className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-base font-black text-slate-900">
                    {form.id != null ? `Editar Siembra · Potrero #${form.potrero_numero}` : 'Nueva Siembra'}
                  </h2>
                  <p className="text-[11px] text-slate-500">
                    Los cambios de fecha y estado se sincronizan automáticamente en la Agenda.
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={saving}
                onClick={() => setDrawerOpen(false)}
                className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Formulario con Scroll */}
            <form
              id="siembra-drawer-form"
              onSubmit={handleSaveSiembra}
              className="flex-1 overflow-y-auto px-6 py-5 space-y-5 text-xs"
            >
              {/* BLOQUE 1: DATOS DEL LOTE */}
              <div className="space-y-3 bg-slate-50/70 p-4 rounded-2xl border border-slate-200">
                <h3 className="text-[11px] font-black uppercase tracking-wider text-slate-600 flex items-center gap-1.5">
                  <MapPin className="w-3.5 h-3.5 text-emerald-700" />
                  <span>1. Datos del Lote</span>
                </h3>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      Potrero / Lote *
                    </label>
                    <select
                      required
                      value={form.potrero_numero}
                      onChange={(e) => {
                        const pNum = e.target.value;
                        const pObj = potreros.find((p) => String(p.numero) === pNum);
                        setForm((prev) => ({
                          ...prev,
                          potrero_numero: pNum,
                          ha_sembradas: pObj ? Number(pObj.hectareas || 0) : prev.ha_sembradas,
                        }));
                      }}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-bold text-slate-900 focus:outline-none focus:border-emerald-600"
                    >
                      <option value="">Seleccionar potrero...</option>
                      {potreros.map((p) => (
                        <option key={p.numero} value={p.numero}>
                          P#{p.numero} · {p.nombre || `Potrero ${p.numero}`} ({Number(p.hectareas || 0)} ha)
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      Superficie (ha) *
                    </label>
                    <NumericInput
                      value={form.ha_sembradas}
                      onChange={(val) => setForm((prev) => ({ ...prev, ha_sembradas: val }))}
                      allowDecimals={true}
                      maxDecimals={1}
                      placeholder="Ej: 45,5"
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-bold text-slate-900 text-right tabular-nums focus:outline-none focus:border-emerald-600"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      Cultivo / Recurso *
                    </label>
                    <input
                      type="text"
                      required
                      value={form.cultivo_variedad}
                      onChange={(e) => setForm((prev) => ({ ...prev, cultivo_variedad: e.target.value }))}
                      placeholder="Ej: Avena, Raigrás, Pastura Consociada, Maíz..."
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
                      onChange={(e) => setForm((prev) => ({ ...prev, variedad_hibrido: e.target.value }))}
                      placeholder="Ej: Bonaerense Payé / Festuca"
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-slate-900 focus:outline-none focus:border-emerald-600"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      Fecha de Siembra *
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
                        Estado
                      </label>
                      <select
                        value={form.estado}
                        onChange={(e) => setForm((prev) => ({ ...prev, estado: e.target.value }))}
                        className="w-full px-2.5 py-2 rounded-xl border border-slate-300 bg-white font-bold text-slate-900"
                      >
                        {ESTADOS_CICLO.map((st) => (
                          <option key={st} value={st}>
                            {st}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">
                        Campaña
                      </label>
                      <input
                        type="text"
                        value={form.campana}
                        onChange={(e) => setForm((prev) => ({ ...prev, campana: e.target.value }))}
                        className="w-full px-2.5 py-2 rounded-xl border border-slate-300 bg-white font-semibold text-slate-900"
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* BLOQUE 2: TABLA ÚNICA DE INSUMOS DEL LOTE */}
              <div className="space-y-3 bg-white p-4 rounded-2xl border border-slate-200">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-[11px] font-black uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                    <Package className="w-3.5 h-3.5 text-emerald-700" />
                    <span>2. Insumos del Lote</span>
                  </h3>
                  <button
                    type="button"
                    onClick={handleAddInsumoRow}
                    className="px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border border-emerald-200 font-bold text-[11px] inline-flex items-center gap-1 cursor-pointer transition"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Agregar Insumo</span>
                  </button>
                </div>

                {form.insumos.length === 0 ? (
                  <p className="text-xs text-slate-500 text-center py-4 bg-slate-50 rounded-xl border border-dashed border-slate-200">
                    Sin insumos cargados. Tocá &quot;Agregar Insumo&quot; para detallar semillas, fertilizantes o fitosanitarios.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs border-collapse">
                      <thead>
                        <tr className="border-b border-slate-200 text-[10px] uppercase text-slate-500 text-left">
                          <th className="py-1.5 pr-2">Producto</th>
                          <th className="py-1.5 px-1.5 w-28">Envase / Unidad</th>
                          <th className="py-1.5 px-1.5 w-24 text-right">Cant. / Dosis</th>
                          {showMoney && (
                            <>
                              <th className="py-1.5 px-1.5 w-24 text-right">Precio USD</th>
                              <th className="py-1.5 px-1.5 w-24 text-right">Subtotal</th>
                            </>
                          )}
                          <th className="py-1.5 pl-1 w-8" />
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {form.insumos.map((item, idx) => (
                          <tr key={item._key || idx}>
                            <td className="py-1.5 pr-2">
                              <input
                                type="text"
                                value={item.producto}
                                onChange={(e) => handleUpdateInsumoRow(idx, 'producto', e.target.value)}
                                placeholder="Ej: Glifosato / Semilla Avena"
                                className="w-full px-2 py-1.5 rounded-lg border border-slate-300 bg-white font-semibold"
                              />
                            </td>
                            <td className="py-1.5 px-1.5">
                              <select
                                value={item.unidad}
                                onChange={(e) => handleUpdateInsumoRow(idx, 'unidad', e.target.value)}
                                className="w-full px-1.5 py-1.5 rounded-lg border border-slate-300 bg-white text-[11px]"
                              >
                                {UNIDADES_INSUMO.map((u) => (
                                  <option key={u} value={u}>
                                    {u}
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td className="py-1.5 px-1.5">
                              <NumericInput
                                value={item.dosis_o_cantidad}
                                onChange={(val) => handleUpdateInsumoRow(idx, 'dosis_o_cantidad', val)}
                                allowDecimals={true}
                                maxDecimals={2}
                                className="w-full px-2 py-1.5 rounded-lg border border-slate-300 bg-white text-right font-bold tabular-nums"
                              />
                            </td>
                            {showMoney && (
                              <>
                                <td className="py-1.5 px-1.5">
                                  <NumericInput
                                    value={item.precio_unitario_usd}
                                    onChange={(val) => handleUpdateInsumoRow(idx, 'precio_unitario_usd', val)}
                                    allowDecimals={true}
                                    maxDecimals={2}
                                    className="w-full px-2 py-1.5 rounded-lg border border-slate-300 bg-white text-right font-semibold tabular-nums"
                                  />
                                </td>
                                <td className="py-1.5 px-1.5 text-right font-black text-emerald-900 tabular-nums whitespace-nowrap">
                                  USD {Number(item.subtotal_usd || 0).toLocaleString('es-AR', { maximumFractionDigits: 2 })}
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
                    <span className="font-bold text-slate-600">Total Insumos del Lote</span>
                    <span className="font-black text-emerald-900 tabular-nums">
                      USD {drawerTotalUsd.toLocaleString('es-AR', { maximumFractionDigits: 2 })}
                      {Number(form.ha_sembradas) > 0
                        ? ` (${(drawerTotalUsd / Number(form.ha_sembradas)).toFixed(1)} USD/ha)`
                        : ''}
                    </span>
                  </div>
                )}

                {/* Campo opcional: Indicaciones de Caldo / Dilución */}
                <div className="pt-2 border-t border-slate-100">
                  <label className="block text-[11px] font-bold text-slate-700 mb-1 flex items-center gap-1.5">
                    <Droplets className="w-3.5 h-3.5 text-sky-600" />
                    <span>Indicaciones de Caldo / Dilución (opcional)</span>
                  </label>
                  <input
                    type="text"
                    value={form.indicaciones_caldo}
                    onChange={(e) => setForm((prev) => ({ ...prev, indicaciones_caldo: e.target.value }))}
                    placeholder="Ej: 80 L agua/ha · Orden: corrector + herbicida + coadyuvante"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-slate-50/50 focus:bg-white text-xs text-slate-900 focus:outline-none focus:border-emerald-600"
                  />
                </div>

                <div>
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

            {/* Footer fijo */}
            <div className="px-6 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2.5 shrink-0">
              <button
                type="button"
                disabled={saving}
                onClick={() => setDrawerOpen(false)}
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
                <span>{saving ? 'Guardando...' : form.id != null ? 'Guardar Cambios' : 'Guardar Siembra'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
