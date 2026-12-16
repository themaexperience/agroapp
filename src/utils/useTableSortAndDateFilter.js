// src/utils/useTableSortAndDateFilter.js
// Hook y helpers reutilizables para ordenamiento por columnas (asc/desc/null)
// y filtro rápido de fechas (Todas | Últimos 7 días | Este mes | Mes anterior | Personalizado)
import React, { useState, useMemo, useCallback } from 'react';

export function getDatePresetBounds(preset, refDateIso = '') {
  if (!preset || preset === 'ALL') return { from: '', to: '' };
  const baseStr = refDateIso || new Date().toISOString().slice(0, 10);
  const base = new Date(`${baseStr}T12:00:00`);
  if (Number.isNaN(base.getTime())) return { from: '', to: '' };

  const fmt = (d) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  if (preset === 'LAST_7') {
    const start = new Date(base);
    start.setDate(start.getDate() - 7);
    return { from: fmt(start), to: fmt(base) };
  }
  if (preset === 'THIS_MONTH') {
    const start = new Date(base.getFullYear(), base.getMonth(), 1);
    const end = new Date(base.getFullYear(), base.getMonth() + 1, 0);
    return { from: fmt(start), to: fmt(end) };
  }
  if (preset === 'PREV_MONTH') {
    const start = new Date(base.getFullYear(), base.getMonth() - 1, 1);
    const end = new Date(base.getFullYear(), base.getMonth(), 0);
    return { from: fmt(start), to: fmt(end) };
  }
  return { from: '', to: '' };
}

export function useTableSortAndDateFilter({
  items = [],
  getDate = () => '',
  sortAccessors = {},
  defaultSortKey = null,
  defaultSortDir = null, // 'asc' | 'desc' | null
  refDateIso = '',
} = {}) {
  const [sortKey, setSortKey] = useState(defaultSortKey);
  const [sortDir, setSortDir] = useState(defaultSortDir);
  const [datePreset, setDatePreset] = useState('ALL'); // 'ALL' | 'LAST_7' | 'THIS_MONTH' | 'PREV_MONTH' | 'CUSTOM'
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const toggleSort = useCallback(
    (key) => {
      if (sortKey !== key) {
        setSortKey(key);
        setSortDir('asc');
      } else if (sortDir === 'asc') {
        setSortDir('desc');
      } else {
        setSortKey(null);
        setSortDir(null);
      }
    },
    [sortKey, sortDir]
  );

  const clearDateFilter = useCallback(() => {
    setDatePreset('ALL');
    setDateFrom('');
    setDateTo('');
  }, []);

  const processedItems = useMemo(() => {
    // 1. Filtrado por rango de fechas
    let fromBound = '';
    let toBound = '';
    if (datePreset === 'CUSTOM') {
      fromBound = dateFrom;
      toBound = dateTo;
    } else if (datePreset !== 'ALL') {
      const b = getDatePresetBounds(datePreset, refDateIso);
      fromBound = b.from;
      toBound = b.to;
    }

    let list = items;
    if (fromBound || toBound) {
      list = (items || []).filter((item) => {
        const raw = String(getDate(item) || '').slice(0, 10);
        if (!raw || raw.length < 10) return false;
        if (fromBound && raw < fromBound) return false;
        if (toBound && raw > toBound) return false;
        return true;
      });
    } else {
      list = [...(items || [])];
    }

    // 2. Ordenamiento por columna (asc / desc)
    if (sortKey && sortDir && typeof sortAccessors[sortKey] === 'function') {
      const accessor = sortAccessors[sortKey];
      const mult = sortDir === 'asc' ? 1 : -1;
      list.sort((a, b) => {
        const va = accessor(a);
        const vb = accessor(b);
        if (va == null && vb == null) return 0;
        if (va == null) return 1;
        if (vb == null) return -1;
        if (typeof va === 'number' && typeof vb === 'number') {
          return (va - vb) * mult;
        }
        return String(va).localeCompare(String(vb), 'es-AR', { numeric: true, sensitivity: 'base' }) * mult;
      });
    }

    return list;
  }, [items, datePreset, dateFrom, dateTo, refDateIso, sortKey, sortDir, getDate, sortAccessors]);

  return {
    processedItems,
    sortKey,
    sortDir,
    toggleSort,
    datePreset,
    setDatePreset,
    dateFrom,
    setDateFrom,
    dateTo,
    setDateTo,
    clearDateFilter,
    hasDateFilter: datePreset !== 'ALL',
  };
}

export function SortableTh({ label, sortKey, activeKey, activeDir, onToggle, className = '' }) {
  const isActive = activeKey === sortKey && Boolean(activeDir);
  return (
    <th className={className}>
      <button
        type="button"
        onClick={() => onToggle(sortKey)}
        className={`inline-flex items-center gap-1 uppercase tracking-wider font-extrabold cursor-pointer hover:text-emerald-800 transition ${
          isActive ? 'text-emerald-900' : ''
        }`}
        title={`Ordenar por ${label}`}
      >
        <span>{label}</span>
        <span className="text-[10px] opacity-80">
          {isActive ? (activeDir === 'asc' ? '↑' : '↓') : '↕'}
        </span>
      </button>
    </th>
  );
}

export function DateRangeQuickFilter({
  datePreset,
  setDatePreset,
  dateFrom,
  setDateFrom,
  dateTo,
  setDateTo,
  clearDateFilter,
  hasDateFilter,
}) {
  return (
    <div className="inline-flex flex-wrap items-center gap-1.5">
      <select
        value={datePreset}
        onChange={(e) => setDatePreset(e.target.value)}
        className={`px-2.5 py-1.5 rounded-xl border text-xs font-bold cursor-pointer ${
          hasDateFilter
            ? 'border-emerald-500 bg-emerald-50 text-emerald-900'
            : 'border-slate-300 bg-white text-slate-700'
        }`}
        title="Filtro rápido de fechas"
      >
        <option value="ALL">Todas las fechas</option>
        <option value="LAST_7">Últimos 7 días</option>
        <option value="THIS_MONTH">Este mes</option>
        <option value="PREV_MONTH">Mes anterior</option>
        <option value="CUSTOM">Personalizado…</option>
      </select>
      {datePreset === 'CUSTOM' && (
        <>
          <input
            type="date"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            className="px-2 py-1.5 rounded-xl border border-slate-300 bg-white text-xs text-slate-800"
            title="Fecha desde"
          />
          <input
            type="date"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            className="px-2 py-1.5 rounded-xl border border-slate-300 bg-white text-xs text-slate-800"
            title="Fecha hasta"
          />
        </>
      )}
      {hasDateFilter && (
        <button
          type="button"
          onClick={clearDateFilter}
          className="px-2 py-1.5 rounded-xl bg-slate-200 hover:bg-slate-300 text-slate-700 text-xs font-black cursor-pointer transition"
          title="Limpiar filtro de fechas"
        >
          ×
        </button>
      )}
    </div>
  );
}
