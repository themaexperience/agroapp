// src/components/DirectorioPreciosView.jsx
// Utilidades livianas: Directorio de Equipo/Proveedores + Pizarra de Precios de Referencia y Presupuestador Rápido
import React, { useState, useMemo } from 'react';
import {
  Users,
  DollarSign,
  Plus,
  Trash2,
  Phone,
  Calculator,
  Edit3,
  Check,
  X,
} from 'lucide-react';
import { resolveDolarVenta } from '../utils/valuationEngine';
import { formatFechaAR, getLocalTodayIso } from '../utils/dateHelper';

const RUBROS_DIRECTORIO = [
  'Empleados',
  'Veterinarios',
  'Alambradores / Obras',
  'Laboreos',
  'Semillas / Insumos',
  'Hacienda / Fletes',
];

const CATEGORIAS_PRECIOS = [
  'Gasoil',
  'Hacienda',
  'Alambrados',
  'Laboreos / ha',
  'Semillas',
  'Medicamentos',
];

const UNIDADES_PRECIOS = ['litro', 'metro', 'rollo', 'ha', 'bolsa', 'dosis', 'kg'];

const STORAGE_DIR_KEY = 'san_jose_directorio_equipo_v1';
const STORAGE_PRECIOS_KEY = 'san_jose_precios_referencia_v1';

const DEFAULT_PRECIOS = [
  { id: 'p-1', nombre: 'Gasoil Grado 2 / Común', categoria: 'Gasoil', unidad: 'litro', precio_actual: 1280, moneda: 'ARS', fecha_actualizacion: '2026-12-01', precio_anterior: 1210 },
  { id: 'p-2', nombre: 'Alambrado 7 hilos (mano de obra)', categoria: 'Alambrados', unidad: 'metro', precio_actual: 4500, moneda: 'ARS', fecha_actualizacion: '2026-12-01', precio_anterior: null },
  { id: 'p-3', nombre: 'Siembra directa / convencional', categoria: 'Laboreos / ha', unidad: 'ha', precio_actual: 48, moneda: 'USD', fecha_actualizacion: '2026-12-01', precio_anterior: 45 },
  { id: 'p-4', nombre: 'Pulverización terrestre', categoria: 'Laboreos / ha', unidad: 'ha', precio_actual: 12, moneda: 'USD', fecha_actualizacion: '2026-12-01', precio_anterior: null },
];

function cleanWhatsAppPhone(tel = '') {
  const digits = String(tel || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('54')) return digits;
  return `549${digits}`;
}

export default function DirectorioPreciosView({ dolarRef = 1600, fechaOperacion = '', notify }) {
  const tc = resolveDolarVenta(dolarRef);
  const todayIso = fechaOperacion || getLocalTodayIso();
  const [activeTab] = useState('precios'); // Pestaña 6 dedicada a Precios de Referencia

  // =========================================================================
  // 1. DIRECTORIO DE EQUIPO & PROVEEDORES
  // =========================================================================
  const [contactos, setContactos] = useState(() => {
    try {
      const raw = localStorage.getItem(STORAGE_DIR_KEY);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  });
  const [rubroFilter, setRubroFilter] = useState('Todos');
  const [showNewContacto, setShowNewContacto] = useState(false);
  const [contactoForm, setContactoForm] = useState({
    nombre: '',
    rubro: 'Veterinarios',
    telefono: '',
    especialidad: '',
    notas: '',
  });

  const saveContactos = (next) => {
    setContactos(next);
    try {
      localStorage.setItem(STORAGE_DIR_KEY, JSON.stringify(next));
    } catch {}
  };

  const handleAddContacto = (e) => {
    e.preventDefault();
    if (!contactoForm.nombre.trim()) return;
    const item = { id: `dir-${Date.now()}`, ...contactoForm, nombre: contactoForm.nombre.trim() };
    saveContactos([item, ...contactos]);
    setContactoForm({ nombre: '', rubro: 'Veterinarios', telefono: '', especialidad: '', notas: '' });
    setShowNewContacto(false);
    notify?.('Contacto agregado al directorio.', 'success');
  };

  const contactosFiltrados = useMemo(() => {
    if (rubroFilter === 'Todos') return contactos;
    return contactos.filter((c) => c.rubro === rubroFilter);
  }, [contactos, rubroFilter]);

  // =========================================================================
  // 2. PRECIOS DE REFERENCIA + CALCULADORA DE PRESUPUESTO RÁPIDO
  // =========================================================================
  const [precios, setPrecios] = useState(() => {
    try {
      const raw = localStorage.getItem(STORAGE_PRECIOS_KEY);
      return raw ? JSON.parse(raw) : DEFAULT_PRECIOS;
    } catch {
      return DEFAULT_PRECIOS;
    }
  });
  const [catFilter, setCatFilter] = useState('Todas');
  const [showNewPrecio, setShowNewPrecio] = useState(false);
  const [precioForm, setPrecioForm] = useState({
    nombre: '',
    categoria: 'Laboreos / ha',
    unidad: 'ha',
    precio_actual: '',
    moneda: 'ARS',
  });
  const [editingPrecioId, setEditingPrecioId] = useState(null);
  const [editingPrecioVal, setEditingPrecioVal] = useState('');

  // Calculadora rápida
  const [calcLines, setCalcLines] = useState([]);
  const [calcSelectedId, setCalcSelectedId] = useState('');
  const [calcQty, setCalcQty] = useState('');

  const savePrecios = (next) => {
    setPrecios(next);
    try {
      localStorage.setItem(STORAGE_PRECIOS_KEY, JSON.stringify(next));
    } catch {}
  };

  const handleAddPrecio = (e) => {
    e.preventDefault();
    const val = parseFloat(String(precioForm.precio_actual).replace(',', '.'));
    if (!precioForm.nombre.trim() || Number.isNaN(val) || val <= 0) return;
    const item = {
      id: `p-${Date.now()}`,
      nombre: precioForm.nombre.trim(),
      categoria: precioForm.categoria,
      unidad: precioForm.unidad,
      precio_actual: val,
      moneda: precioForm.moneda,
      fecha_actualizacion: todayIso,
      precio_anterior: null,
    };
    savePrecios([item, ...precios]);
    setPrecioForm({ nombre: '', categoria: 'Laboreos / ha', unidad: 'ha', precio_actual: '', moneda: 'ARS' });
    setShowNewPrecio(false);
    notify?.('Precio de referencia guardado.', 'success');
  };

  const handleUpdatePrecioVal = (item) => {
    const nuevo = parseFloat(String(editingPrecioVal).replace(',', '.'));
    if (Number.isNaN(nuevo) || nuevo <= 0) return;
    const next = precios.map((p) =>
      p.id === item.id
        ? {
            ...p,
            precio_anterior: p.precio_actual !== nuevo ? p.precio_actual : p.precio_anterior,
            precio_actual: nuevo,
            fecha_actualizacion: todayIso,
          }
        : p
    );
    savePrecios(next);
    setEditingPrecioId(null);
    setEditingPrecioVal('');
    notify?.(`Precio de "${item.nombre}" actualizado.`, 'success');
  };

  const preciosFiltrados = useMemo(() => {
    if (catFilter === 'Todas') return precios;
    return precios.filter((p) => p.categoria === catFilter);
  }, [precios, catFilter]);

  const handleAddCalcLine = () => {
    const item = precios.find((p) => p.id === calcSelectedId);
    const qty = parseFloat(String(calcQty).replace(',', '.'));
    if (!item || Number.isNaN(qty) || qty <= 0) return;
    const subtotalArs = item.moneda === 'USD' ? item.precio_actual * tc * qty : item.precio_actual * qty;
    const subtotalUsd = item.moneda === 'USD' ? item.precio_actual * qty : (item.precio_actual * qty) / tc;
    setCalcLines((prev) => [
      ...prev,
      { id: `cl-${Date.now()}`, item, qty, subtotalArs, subtotalUsd },
    ]);
    setCalcQty('');
  };

  const calcTotals = useMemo(() => {
    return calcLines.reduce(
      (acc, l) => ({ ars: acc.ars + l.subtotalArs, usd: acc.usd + l.subtotalUsd }),
      { ars: 0, usd: 0 }
    );
  }, [calcLines]);

  const handleExportCalcCSV = () => {
    if (calcLines.length === 0) return;
    const headers = ['Item', 'Cantidad', 'Unidad', 'Precio Unitario', 'Moneda', 'Subtotal ARS', 'Subtotal USD'];
    const rows = calcLines.map((l) => [
      `"${String(l.item.nombre || '').replace(/"/g, '""')}"`,
      l.qty,
      l.item.unidad,
      l.item.precio_actual,
      l.item.moneda,
      Math.round(l.subtotalArs),
      Math.round(l.subtotalUsd * 100) / 100,
    ]);
    rows.push(['"TOTAL ESTIMADO"', '', '', '', `TC $${tc}`, Math.round(calcTotals.ars), Math.round(calcTotals.usd * 100) / 100]);
    const csv = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Presupuesto_Rapido_SanJose_${todayIso}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    notify?.('Presupuesto exportado a CSV.', 'success');
  };

  const handleCopyCalcWhatsApp = () => {
    if (calcLines.length === 0) return;
    const lines = [
      `📋 *Presupuesto Rápido — Estancia San José* (${formatFechaAR(todayIso)})`,
      `TC Ref: $${tc.toLocaleString('es-AR')}`,
      '',
      ...calcLines.map(
        (l) =>
          `• ${l.item.nombre}: ${l.qty.toLocaleString('es-AR')} ${l.item.unidad} × ${l.item.moneda === 'USD' ? 'USD ' : '$'}${Number(l.item.precio_actual).toLocaleString('es-AR')} = $${Math.round(l.subtotalArs).toLocaleString('es-AR')} (USD ${Math.round(l.subtotalUsd).toLocaleString('es-AR')})`
      ),
      '',
      `💰 *TOTAL ESTIMADO:* $${Math.round(calcTotals.ars).toLocaleString('es-AR')} ARS | USD ${Math.round(calcTotals.usd).toLocaleString('es-AR')}`,
    ];
    navigator.clipboard?.writeText(lines.join('\n'));
    notify?.('Presupuesto copiado para WhatsApp.', 'success');
  };

  return (
    <div className="space-y-5 w-full">
      {/* Encabezado limpio de Precios de Referencia */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="p-2 rounded-xl bg-emerald-900 text-emerald-300">
            <DollarSign className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-sm font-black text-slate-900">Precios de Referencia & Presupuestador</h2>
            <p className="text-[11px] text-slate-500">
              {precios.length} ítems cargados · TC Ref. ${tc.toLocaleString('es-AR')}
            </p>
          </div>
        </div>
      </div>

      {/* ================================================================= */}
      {/* TAB 1: EQUIPO & PROVEEDORES                                       */}
      {/* ================================================================= */}
      {activeTab === 'directorio' && (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
          <div className="p-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {['Todos', ...RUBROS_DIRECTORIO].map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setRubroFilter(r)}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-bold transition cursor-pointer ${
                    rubroFilter === r
                      ? 'bg-slate-900 text-white'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {r}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setShowNewContacto((v) => !v)}
              className="px-3 py-1.5 rounded-xl bg-emerald-800 hover:bg-emerald-900 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Nuevo Contacto</span>
            </button>
          </div>

          {showNewContacto && (
            <form onSubmit={handleAddContacto} className="p-4 bg-slate-50 border-b border-slate-200 grid grid-cols-1 sm:grid-cols-5 gap-2.5 text-xs">
              <input
                type="text"
                required
                value={contactoForm.nombre}
                onChange={(e) => setContactoForm({ ...contactoForm, nombre: e.target.value })}
                placeholder="Nombre / Razón social *"
                className="px-3 py-2 rounded-xl border border-slate-300 bg-white"
              />
              <select
                value={contactoForm.rubro}
                onChange={(e) => setContactoForm({ ...contactoForm, rubro: e.target.value })}
                className="px-3 py-2 rounded-xl border border-slate-300 bg-white font-semibold"
              >
                {RUBROS_DIRECTORIO.map((r) => (
                  <option key={r} value={r}>{r}</option>
                ))}
              </select>
              <input
                type="text"
                value={contactoForm.telefono}
                onChange={(e) => setContactoForm({ ...contactoForm, telefono: e.target.value })}
                placeholder="Teléfono / WhatsApp"
                className="px-3 py-2 rounded-xl border border-slate-300 bg-white"
              />
              <input
                type="text"
                value={contactoForm.especialidad}
                onChange={(e) => setContactoForm({ ...contactoForm, especialidad: e.target.value })}
                placeholder="Especialidad"
                className="px-3 py-2 rounded-xl border border-slate-300 bg-white"
              />
              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={contactoForm.notas}
                  onChange={(e) => setContactoForm({ ...contactoForm, notas: e.target.value })}
                  placeholder="Tarifa / notas"
                  className="flex-1 min-w-0 px-3 py-2 rounded-xl border border-slate-300 bg-white"
                />
                <button
                  type="submit"
                  className="px-3 py-2 rounded-xl bg-emerald-800 text-white font-bold cursor-pointer shrink-0"
                >
                  Guardar
                </button>
              </div>
            </form>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-slate-500 uppercase text-[10px] font-extrabold border-b border-slate-200">
                <tr>
                  <th className="px-4 py-2.5">Nombre</th>
                  <th className="px-4 py-2.5">Rubro</th>
                  <th className="px-4 py-2.5">Teléfono / WhatsApp</th>
                  <th className="px-4 py-2.5">Especialidad</th>
                  <th className="px-4 py-2.5">Notas / Tarifa</th>
                  <th className="px-4 py-2.5 text-right w-12"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {contactosFiltrados.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-slate-500">
                      Sin contactos cargados en este rubro. Tocá <strong>Nuevo Contacto</strong> para agregar.
                    </td>
                  </tr>
                ) : (
                  contactosFiltrados.map((c) => {
                    const wa = cleanWhatsAppPhone(c.telefono);
                    return (
                      <tr key={c.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-2.5 font-bold text-slate-900">{c.nombre}</td>
                        <td className="px-4 py-2.5">
                          <span className="px-2 py-0.5 rounded-full text-[10.5px] font-bold bg-emerald-50 text-emerald-900 border border-emerald-200">
                            {c.rubro}
                          </span>
                        </td>
                        <td className="px-4 py-2.5">
                          {wa ? (
                            <a
                              href={`https://wa.me/${wa}`}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 font-semibold text-emerald-700 hover:underline"
                            >
                              <Phone className="w-3 h-3" />
                              <span>{c.telefono}</span>
                            </a>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-slate-700">{c.especialidad || '—'}</td>
                        <td className="px-4 py-2.5 text-slate-600">{c.notas || '—'}</td>
                        <td className="px-4 py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => saveContactos(contactos.filter((x) => x.id !== c.id))}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                            title="Eliminar contacto"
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
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 2: PRECIOS DE REFERENCIA + PRESUPUESTADOR RÁPIDO              */}
      {/* ================================================================= */}
      {activeTab === 'precios' && (
        <div className="space-y-4">
          {/* Calculadora de Presupuesto Rápido */}
          <div className="bg-slate-900 text-white rounded-2xl p-4 sm:p-5 space-y-3 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Calculator className="w-4 h-4 text-emerald-400" />
                <span className="text-xs font-black uppercase tracking-wider text-emerald-300">
                  Calculadora de Presupuesto Rápido (TC ref: ${tc.toLocaleString('es-AR')})
                </span>
              </div>
              {calcLines.length > 0 && (
                <button
                  type="button"
                  onClick={() => setCalcLines([])}
                  className="text-[11px] text-slate-400 hover:text-white cursor-pointer"
                >
                  Limpiar presupuesto
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={calcSelectedId}
                onChange={(e) => setCalcSelectedId(e.target.value)}
                className="flex-1 min-w-[200px] px-3 py-2 rounded-xl bg-white/10 border border-white/20 text-xs font-semibold text-white"
              >
                <option value="" className="text-slate-900">Elegir ítem de la pizarra…</option>
                {precios.map((p) => (
                  <option key={p.id} value={p.id} className="text-slate-900">
                    {p.nombre} ({p.moneda} {p.precio_actual.toLocaleString('es-AR')}/{p.unidad})
                  </option>
                ))}
              </select>
              <input
                type="number"
                step="any"
                min="0"
                value={calcQty}
                onChange={(e) => setCalcQty(e.target.value)}
                placeholder="Cant. (ej. 2000)"
                className="w-36 px-3 py-2 rounded-xl bg-white/10 border border-white/20 text-xs text-white placeholder:text-slate-400"
              />
              <button
                type="button"
                onClick={handleAddCalcLine}
                className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-black cursor-pointer"
              >
                + Sumar
              </button>
            </div>

            {calcLines.length > 0 && (
              <div className="pt-3 border-t border-white/15 space-y-3 text-xs">
                <div className="overflow-x-auto rounded-xl border border-white/10">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-white/10 text-[10px] uppercase text-slate-300 font-bold">
                      <tr>
                        <th className="py-2 px-3">Ítem</th>
                        <th className="py-2 px-3 text-right whitespace-nowrap">Cantidad</th>
                        <th className="py-2 px-3 text-right whitespace-nowrap">Precio Unit.</th>
                        <th className="py-2 px-3 text-right whitespace-nowrap">Subtotal ARS</th>
                        <th className="py-2 px-3 text-right whitespace-nowrap">Subtotal USD</th>
                        <th className="py-2 px-2 text-center w-8"></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/10">
                      {calcLines.map((l) => (
                        <tr key={l.id} className="hover:bg-white/5">
                          <td className="py-2 px-3 font-semibold text-white">{l.item.nombre}</td>
                          <td className="py-2 px-3 text-right tabular-nums whitespace-nowrap text-slate-200">
                            {l.qty.toLocaleString('es-AR')} {l.item.unidad}
                          </td>
                          <td className="py-2 px-3 text-right tabular-nums whitespace-nowrap text-slate-300">
                            {l.item.moneda === 'USD' ? 'USD ' : '$'}
                            {Number(l.item.precio_actual).toLocaleString('es-AR')}
                          </td>
                          <td className="py-2 px-3 text-right font-bold tabular-nums whitespace-nowrap text-white">
                            ${Math.round(l.subtotalArs).toLocaleString('es-AR')}
                          </td>
                          <td className="py-2 px-3 text-right font-bold tabular-nums whitespace-nowrap text-emerald-300">
                            USD {Math.round(l.subtotalUsd).toLocaleString('es-AR')}
                          </td>
                          <td className="py-2 px-2 text-center">
                            <button
                              type="button"
                              onClick={() => setCalcLines((prev) => prev.filter((x) => x.id !== l.id))}
                              className="text-slate-400 hover:text-rose-400 font-bold cursor-pointer px-1"
                              title="Quitar ítem"
                            >
                              ×
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <div className="font-black text-sm">
                    <span className="text-slate-300 mr-2">TOTAL ESTIMADO:</span>
                    <span className="text-white tabular-nums">
                      ${Math.round(calcTotals.ars).toLocaleString('es-AR')} ARS
                    </span>
                    <span className="text-slate-400 mx-1.5">·</span>
                    <span className="text-emerald-300 tabular-nums">
                      USD {Math.round(calcTotals.usd).toLocaleString('es-AR')}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleExportCalcCSV}
                      className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 border border-white/20 text-white text-[11px] font-bold transition cursor-pointer"
                    >
                      📊 Exportar CSV
                    </button>
                    <button
                      type="button"
                      onClick={handleCopyCalcWhatsApp}
                      className="px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-[11px] font-black transition cursor-pointer"
                    >
                      💬 Copiar para WhatsApp
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Tabla editable de Precios de Referencia */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
            <div className="p-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {['Todas', ...CATEGORIAS_PRECIOS].map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setCatFilter(c)}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-bold transition cursor-pointer ${
                      catFilter === c
                        ? 'bg-slate-900 text-white'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    {c}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => setShowNewPrecio((v) => !v)}
                className="px-3 py-1.5 rounded-xl bg-emerald-800 hover:bg-emerald-900 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Nuevo Ítem</span>
              </button>
            </div>

            {showNewPrecio && (
              <form onSubmit={handleAddPrecio} className="p-4 bg-slate-50 border-b border-slate-200 grid grid-cols-1 sm:grid-cols-6 gap-2 text-xs">
                <input
                  type="text"
                  required
                  value={precioForm.nombre}
                  onChange={(e) => setPrecioForm({ ...precioForm, nombre: e.target.value })}
                  placeholder="Descripción del ítem *"
                  className="sm:col-span-2 px-3 py-2 rounded-xl border border-slate-300 bg-white"
                />
                <select
                  value={precioForm.categoria}
                  onChange={(e) => setPrecioForm({ ...precioForm, categoria: e.target.value })}
                  className="px-3 py-2 rounded-xl border border-slate-300 bg-white font-semibold"
                >
                  {CATEGORIAS_PRECIOS.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
                <select
                  value={precioForm.unidad}
                  onChange={(e) => setPrecioForm({ ...precioForm, unidad: e.target.value })}
                  className="px-3 py-2 rounded-xl border border-slate-300 bg-white"
                >
                  {UNIDADES_PRECIOS.map((u) => (
                    <option key={u} value={u}>/{u}</option>
                  ))}
                </select>
                <div className="flex gap-1">
                  <select
                    value={precioForm.moneda}
                    onChange={(e) => setPrecioForm({ ...precioForm, moneda: e.target.value })}
                    className="px-2 py-2 rounded-xl border border-slate-300 bg-white font-bold"
                  >
                    <option value="ARS">ARS</option>
                    <option value="USD">USD</option>
                  </select>
                  <input
                    type="number"
                    step="any"
                    required
                    value={precioForm.precio_actual}
                    onChange={(e) => setPrecioForm({ ...precioForm, precio_actual: e.target.value })}
                    placeholder="Precio *"
                    className="flex-1 min-w-0 px-2.5 py-2 rounded-xl border border-slate-300 bg-white"
                  />
                </div>
                <button
                  type="submit"
                  className="px-3 py-2 rounded-xl bg-emerald-800 text-white font-bold cursor-pointer"
                >
                  Guardar
                </button>
              </form>
            )}

            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 text-slate-500 uppercase text-[10px] font-extrabold border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-2.5">Ítem</th>
                    <th className="px-4 py-2.5">Categoría</th>
                    <th className="px-4 py-2.5 text-right">Precio Actual</th>
                    <th className="px-4 py-2.5 text-right">Actualizado</th>
                    <th className="px-4 py-2.5 text-right w-20"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {preciosFiltrados.map((p) => (
                    <tr key={p.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-2.5 font-bold text-slate-900">{p.nombre}</td>
                      <td className="px-4 py-2.5">
                        <span className="px-2 py-0.5 rounded-full text-[10.5px] font-bold bg-slate-100 text-slate-700">
                          {p.categoria}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums">
                        {editingPrecioId === p.id ? (
                          <div className="inline-flex items-center gap-1">
                            <input
                              type="number"
                              step="any"
                              value={editingPrecioVal}
                              onChange={(e) => setEditingPrecioVal(e.target.value)}
                              className="w-24 px-2 py-1 rounded-lg border border-emerald-500 text-right font-bold"
                              autoFocus
                            />
                            <button
                              type="button"
                              onClick={() => handleUpdatePrecioVal(p)}
                              className="p-1 rounded bg-emerald-700 text-white cursor-pointer"
                            >
                              <Check className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingPrecioId(null)}
                              className="p-1 rounded bg-slate-200 text-slate-700 cursor-pointer"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ) : (
                          <div>
                            <span className="font-black text-slate-900">
                              {p.moneda} {Number(p.precio_actual).toLocaleString('es-AR')}
                            </span>
                            <span className="text-slate-500"> /{p.unidad}</span>
                            {p.precio_anterior != null && (
                              <div className="text-[10px] text-slate-400">
                                ant: {p.moneda} {Number(p.precio_anterior).toLocaleString('es-AR')}
                              </div>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-right text-slate-500">
                        {p.fecha_actualizacion ? formatFechaAR(p.fecha_actualizacion) : '—'}
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingPrecioId(p.id);
                              setEditingPrecioVal(String(p.precio_actual));
                            }}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-emerald-700 hover:bg-emerald-50 cursor-pointer"
                            title="Actualizar precio"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => savePrecios(precios.filter((x) => x.id !== p.id))}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                            title="Eliminar ítem"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
