import React, { useMemo, useState } from 'react';
import {
  Layers,
  Droplets,
  Search,
  MapPin,
  LayoutGrid,
  Table,
  Building2,
  Fence,
  Wrench,
  CheckCircle2,
  AlertTriangle,
  Route,
  ChevronRight,
} from 'lucide-react';

function naturalPotreroSort(a, b) {
  const numA = parseFloat(String(a?.numero ?? a?.nombre ?? '').replace(',', '.'));
  const numB = parseFloat(String(b?.numero ?? b?.nombre ?? '').replace(',', '.'));
  if (!Number.isNaN(numA) && !Number.isNaN(numB) && numA !== numB) {
    return numA - numB;
  }
  return String(a?.nombre || a?.numero || '').localeCompare(
    String(b?.nombre || b?.numero || ''),
    'es-AR',
    { numeric: true, sensitivity: 'base' }
  );
}

function classifyInfraCategory(item) {
  if (item._isCamino) return 'Edificaciones y Caminos';
  const txt = `${item.tipo || ''} ${item.nombre || ''}`
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  if (/(molino|aguada|tanque|bebida|bebedero|bomba|pozo|agua)/.test(txt)) {
    return 'Molinos y Aguadas';
  }
  if (/(manga|corral|brete|cargador|balanza|cepo)/.test(txt)) {
    return 'Mangas y Corrales';
  }
  if (/(alambr|tranquera|electric|cerco|porton|puerta|guardaganado)/.test(txt)) {
    return 'Alambrados / Tranqueras';
  }
  return 'Edificaciones y Caminos';
}

function isInfraFalla(estado = '') {
  const s = String(estado || '').toLowerCase();
  return s.includes('falla') || s.includes('repar') || s.includes('roto') || s.includes('fuera') || s.includes('manten');
}

export default function MapaPanelInferior({
  potreros = [],
  editedPotreros = {},
  rodeosPorPotrero = {},
  cabezasPorPotrero = {},
  siembrasPorPotrero = {},
  infraestructura = [],
  caminos = [],
  activeSubTab = 'potreros',
  setActiveSubTab,
  onFocusPotrero,
  onEditPotrero,
  onFocusInfra,
  onToggleInfraStatus,
  onEditInfra,
}) {
  const [potSearch, setPotSearch] = useState('');
  const [potEstadoFilter, setPotEstadoFilter] = useState('TODOS'); // 'TODOS' | 'CON_HACIENDA' | 'LIBRES'
  const [potViewMode, setPotViewMode] = useState('lista'); // 'lista' | 'tarjetas'

  const [infraSearch, setInfraSearch] = useState('');
  const [infraCatFilter, setInfraCatFilter] = useState('Todos');
  const [infraStatusFilter, setInfraStatusFilter] = useState('TODOS'); // 'TODOS' | 'OPERATIVO' | 'FALLA'

  // Mapa de aguadas/molinos por potrero_numero para mostrar píldoras 💧 en cada potrero
  const aguadasPorPotrero = useMemo(() => {
    const map = new Map();
    (infraestructura || []).forEach((inf) => {
      if (classifyInfraCategory(inf) !== 'Molinos y Aguadas') return;
      const pNum = inf.potrero_numero != null && inf.potrero_numero !== '' ? Number(inf.potrero_numero) : null;
      if (pNum == null || Number.isNaN(pNum)) return;
      if (!map.has(pNum)) map.set(pNum, []);
      const shortName = String(inf.nombre || inf.tipo || 'Aguada')
        .replace(/molino\s*/i, 'M')
        .replace(/aguada\s*/i, 'Ag.')
        .trim();
      map.get(pNum).push(shortName);
    });
    return map;
  }, [infraestructura]);

  // Lista ordenada naturalmente y filtrada de potreros
  const potrerosOrdenados = useMemo(() => {
    return [...(potreros || [])].sort(naturalPotreroSort);
  }, [potreros]);

  const potrerosFiltrados = useMemo(() => {
    const q = potSearch.trim().toLowerCase();
    return potrerosOrdenados.filter((p) => {
      const edit = editedPotreros[p.id] || p;
      const rodeosLote = rodeosPorPotrero[p.numero] || [];
      const cabezas = Number(cabezasPorPotrero[p.numero] || 0);
      const hasHacienda = rodeosLote.length > 0 || cabezas > 0;

      if (potEstadoFilter === 'CON_HACIENDA' && !hasHacienda) return false;
      if (potEstadoFilter === 'LIBRES' && hasHacienda) return false;

      if (q) {
        const hay = `${p.numero || ''} ${edit.nombre || ''} ${edit.cultivo_actual || edit.recurso_forrajero || ''} ${edit.ambiente || ''} ${rodeosLote.map((r) => r.nombre || '').join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [potrerosOrdenados, editedPotreros, rodeosPorPotrero, cabezasPorPotrero, potEstadoFilter, potSearch]);

  const countConHacienda = useMemo(
    () =>
      potrerosOrdenados.filter(
        (p) => (rodeosPorPotrero[p.numero] || []).length > 0 || (cabezasPorPotrero[p.numero] || 0) > 0
      ).length,
    [potrerosOrdenados, rodeosPorPotrero, cabezasPorPotrero]
  );

  // Inventario unificado de Infraestructura + Caminos
  const infraUnificada = useMemo(() => {
    const items = (infraestructura || []).map((inf) => ({
      ...inf,
      _isCamino: false,
      _cat: classifyInfraCategory(inf),
      _falla: isInfraFalla(inf.estado),
    }));
    (caminos || []).forEach((c) => {
      items.push({
        id: `camino-${c.id}`,
        _rawCamino: c,
        _isCamino: true,
        nombre: c.nombre || 'Camino / Eléctrico',
        tipo: c.tipo || 'Camino Interno',
        estado: c.estado || 'Operativo',
        potrero_numero: c.potrero_numero || null,
        lat: Array.isArray(c.coordenadas) && c.coordenadas[0] ? c.coordenadas[0][0] : null,
        lng: Array.isArray(c.coordenadas) && c.coordenadas[0] ? c.coordenadas[0][1] : null,
        _cat: 'Edificaciones y Caminos',
        _falla: isInfraFalla(c.estado),
      });
    });
    return items;
  }, [infraestructura, caminos]);

  const infraStats = useMemo(() => {
    const falla = infraUnificada.filter((i) => i._falla).length;
    return {
      total: infraUnificada.length,
      operativos: infraUnificada.length - falla,
      falla,
    };
  }, [infraUnificada]);

  const infraFiltrada = useMemo(() => {
    const q = infraSearch.trim().toLowerCase();
    return infraUnificada.filter((item) => {
      if (infraCatFilter !== 'Todos' && item._cat !== infraCatFilter) return false;
      if (infraStatusFilter === 'OPERATIVO' && item._falla) return false;
      if (infraStatusFilter === 'FALLA' && !item._falla) return false;
      if (q) {
        const hay = `${item.nombre || ''} ${item.tipo || ''} ${item.potrero_numero || ''} ${item.estado || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [infraUnificada, infraCatFilter, infraStatusFilter, infraSearch]);

  const isPotTab = activeSubTab !== 'infraestructura';

  return (
    <div className="bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden">
      {/* Barra de 2 Pestañas Protagonistas */}
      <div className="border-b border-slate-200 px-4 py-3 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveSubTab('potreros')}
            className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 transition whitespace-nowrap cursor-pointer ${
              isPotTab
                ? 'bg-emerald-900 text-white shadow-sm'
                : 'bg-white text-slate-700 hover:bg-slate-100 border border-slate-200'
            }`}
          >
            <Layers className={`w-4 h-4 ${isPotTab ? 'text-emerald-300' : 'text-emerald-700'}`} />
            <span>Potreros & Pastoreo ({potreros.length})</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveSubTab('infraestructura')}
            className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 transition whitespace-nowrap cursor-pointer ${
              !isPotTab
                ? 'bg-emerald-900 text-white shadow-sm'
                : 'bg-white text-slate-700 hover:bg-slate-100 border border-slate-200'
            }`}
          >
            <Droplets className={`w-4 h-4 ${!isPotTab ? 'text-sky-300' : 'text-sky-600'}`} />
            <span>Infraestructura & Aguadas ({infraStats.total})</span>
          </button>
        </div>

        {/* Toggle Lista / Tarjetas en Potreros */}
        {isPotTab && (
          <div className="inline-flex items-center p-0.5 rounded-xl bg-white border border-slate-200">
            <button
              type="button"
              onClick={() => setPotViewMode('lista')}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer transition ${
                potViewMode === 'lista' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Table className="w-3.5 h-3.5" />
              <span>Lista</span>
            </button>
            <button
              type="button"
              onClick={() => setPotViewMode('tarjetas')}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer transition ${
                potViewMode === 'tarjetas' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              <span>Tarjetas</span>
            </button>
          </div>
        )}
      </div>

      {/* =================================================================== */}
      {/* VISTA 1: POTREROS & PASTOREO (34) — LIMPIA Y EN ORDEN NATURAL       */}
      {/* =================================================================== */}
      {isPotTab && (
        <div className="p-4 space-y-3">
          {/* Filtros rápidos + Buscador */}
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              {[
                { id: 'TODOS', label: `Todos (${potreros.length})` },
                { id: 'CON_HACIENDA', label: `Con Hacienda (${countConHacienda})` },
                { id: 'LIBRES', label: `En Descanso (${potreros.length - countConHacienda})` },
              ].map((pill) => (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => setPotEstadoFilter(pill.id)}
                  className={`px-3 py-1 rounded-full text-xs font-bold transition cursor-pointer ${
                    potEstadoFilter === pill.id
                      ? 'bg-slate-900 text-white'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {pill.label}
                </button>
              ))}
            </div>

            <div className="relative w-full sm:w-64">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={potSearch}
                onChange={(e) => setPotSearch(e.target.value)}
                placeholder="Buscar potrero, rodeo o pastura..."
                className="w-full pl-8 pr-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white text-xs text-slate-900 focus:outline-none focus:border-emerald-600"
              />
            </div>
          </div>

          {potViewMode === 'lista' ? (
            <div className="overflow-x-auto rounded-xl border border-slate-200">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                    <th className="py-2.5 px-3">Potrero</th>
                    <th className="py-2.5 px-3">Rodeo Actual</th>
                    <th className="py-2.5 px-3">Pastura & Ambiente</th>
                    <th className="py-2.5 px-3">Aguadas</th>
                    <th className="py-2.5 px-3 text-right">Carga (cab/ha)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {potrerosFiltrados.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-8 text-center text-slate-500">
                        No hay potreros que coincidan con el filtro.
                      </td>
                    </tr>
                  ) : (
                    potrerosFiltrados.map((p) => {
                      const edit = editedPotreros[p.id] || p;
                      const ha = Number(edit.hectareas ?? p.hectareas) || 0;
                      const rodeosLote = rodeosPorPotrero[p.numero] || [];
                      const cab = Number(cabezasPorPotrero[p.numero] || 0);
                      const carga = ha > 0 && cab > 0 ? cab / ha : 0;
                      const aguadas = aguadasPorPotrero.get(Number(p.numero)) || [];
                      const cultivo = edit.cultivo_actual || edit.recurso_forrajero || 'Campo Natural';
                      const ambiente = edit.ambiente || 'Mixto Loma/Bajo';

                      return (
                        <tr
                          key={p.id || p.numero}
                          onClick={() => onFocusPotrero?.(p.numero)}
                          className="hover:bg-emerald-50/40 transition cursor-pointer group"
                          title="Clic para centrar el polígono en el mapa"
                        >
                          {/* 1. Potrero */}
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <div className="flex items-center gap-2">
                              <span className="px-1.5 py-0.5 rounded-md bg-slate-100 border border-slate-200 text-[11px] font-black text-slate-700 tabular-nums">
                                #{p.numero}
                              </span>
                              <div>
                                <div className="font-semibold text-slate-950">
                                  {edit.nombre || `Potrero ${p.numero}`}
                                </div>
                                <div className="text-[11px] text-slate-500 tabular-nums">
                                  {ha.toLocaleString('es-AR', { maximumFractionDigits: 1 })} ha
                                </div>
                              </div>
                            </div>
                          </td>

                          {/* 2. Rodeo Actual */}
                          <td className="py-2.5 px-3">
                            {rodeosLote.length > 0 ? (
                              <div className="flex flex-wrap gap-1">
                                {rodeosLote.map((r) => (
                                  <span
                                    key={r.id || r.nombre}
                                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-900 border border-emerald-200 text-[11px] font-bold"
                                  >
                                    🐄 {r.nombre}
                                  </span>
                                ))}
                              </div>
                            ) : (
                              <span className="text-slate-400 font-medium">En descanso</span>
                            )}
                          </td>

                          {/* 3. Pastura & Ambiente + Siembras Activas Vinculadas */}
                          <td className="py-2.5 px-3">
                            {(() => {
                              const siembrasLote = (siembrasPorPotrero[Number(p.numero)] || []).filter((s) =>
                                ['Sembrada', 'Emergida', 'En Pastoreo'].includes(String(s.estado || ''))
                              );
                              if (siembrasLote.length > 0) {
                                return (
                                  <div className="space-y-1">
                                    {siembrasLote.map((sb, sIdx) => {
                                      const listoEvaluar =
                                        sb.diasDesdeSiembra != null &&
                                        sb.diasDesdeSiembra >= 45 &&
                                        sb.estado !== 'En Pastoreo';
                                      return (
                                        <div key={sb.id || sIdx} className="leading-snug">
                                          <div className="font-bold text-emerald-900 flex items-center gap-1.5 flex-wrap">
                                            <span>
                                              {sb.modalidad === 'Promoción' ? '🌿' : '🌱'} {sb.cultivo}
                                              {sb.variedad ? ` (${sb.variedad})` : ''}
                                            </span>
                                            {sb.modalidad === 'Promoción' && (
                                              <span className="px-1.5 py-0.2 rounded bg-lime-50 border border-lime-300 text-[9.5px] font-extrabold text-lime-900">
                                                Promoción
                                              </span>
                                            )}
                                            {sb.haSembradas > 0 && (
                                              <span className="px-1.5 py-0.2 rounded bg-emerald-50 border border-emerald-200 text-[10px] font-black text-emerald-800 tabular-nums">
                                                {sb.haSembradas.toLocaleString('es-AR', { maximumFractionDigits: 1 })} ha
                                              </span>
                                            )}
                                          </div>
                                          <div className="text-[10.5px] text-slate-600 flex items-center gap-1.5 flex-wrap">
                                            <span>{sb.estado}</span>
                                            {sb.fecha && <span>· {sb.fecha.slice(0, 10).split('-').reverse().join('/')}</span>}
                                            {sb.diasDesdeSiembra != null && (
                                              <span className="font-bold text-slate-700">
                                                ({sb.diasDesdeSiembra}d)
                                              </span>
                                            )}
                                            {listoEvaluar && (
                                              <span className="px-1.5 py-0.2 rounded bg-amber-100 text-amber-900 border border-amber-300 text-[9.5px] font-extrabold">
                                                ⚡ Evaluar entrada
                                              </span>
                                            )}
                                          </div>
                                        </div>
                                      );
                                    })}
                                  </div>
                                );
                              }
                              return (
                                <>
                                  <div className="font-semibold text-slate-900 leading-snug">{cultivo}</div>
                                  <div className="text-[11px] text-slate-500 leading-snug">{ambiente}</div>
                                </>
                              );
                            })()}
                          </td>

                          {/* 4. Aguadas / Infraestructura */}
                          <td className="py-2.5 px-3">
                            {aguadas.length > 0 ? (
                              <div className="flex flex-wrap gap-1">
                                {aguadas.slice(0, 3).map((ag, idx) => (
                                  <span
                                    key={idx}
                                    className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full bg-sky-50 text-sky-800 border border-sky-200 text-[10px] font-bold"
                                  >
                                    💧 {ag}
                                  </span>
                                ))}
                              </div>
                            ) : (
                              <span className="text-[11px] text-slate-400">—</span>
                            )}
                          </td>

                          {/* 5. Carga + Acción */}
                          <td className="py-2.5 px-3 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-3">
                              <span
                                className={`font-bold tabular-nums ${
                                  carga > 2.5
                                    ? 'text-rose-600'
                                    : carga > 0
                                    ? 'text-emerald-700'
                                    : 'text-slate-400'
                                }`}
                              >
                                {carga > 0
                                  ? `${carga.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} cab/ha`
                                  : '0,00'}
                              </span>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onEditPotrero?.(p.numero);
                                }}
                                className="text-xs font-bold text-emerald-700 hover:text-emerald-950 inline-flex items-center gap-0.5 cursor-pointer"
                              >
                                <span>Editar</span>
                                <ChevronRight className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {potrerosFiltrados.map((p) => {
                const edit = editedPotreros[p.id] || p;
                const ha = Number(edit.hectareas ?? p.hectareas) || 0;
                const rodeosLote = rodeosPorPotrero[p.numero] || [];
                const cab = Number(cabezasPorPotrero[p.numero] || 0);
                const carga = ha > 0 && cab > 0 ? cab / ha : 0;
                const aguadas = aguadasPorPotrero.get(Number(p.numero)) || [];
                const cultivo = edit.cultivo_actual || edit.recurso_forrajero || 'Campo Natural';
                const ambiente = edit.ambiente || 'Mixto Loma/Bajo';

                return (
                  <div
                    key={p.id || p.numero}
                    onClick={() => onFocusPotrero?.(p.numero)}
                    className="p-3.5 rounded-xl border border-slate-200 hover:border-emerald-300 bg-white hover:bg-emerald-50/20 transition cursor-pointer flex flex-col justify-between gap-2.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="px-1.5 py-0.5 rounded-md bg-slate-100 border border-slate-200 text-[11px] font-black text-slate-700 tabular-nums">
                          #{p.numero}
                        </span>
                        <div>
                          <div className="text-xs font-bold text-slate-950">
                            {edit.nombre || `Potrero ${p.numero}`}
                          </div>
                          <div className="text-[11px] text-slate-500 tabular-nums">
                            {ha.toLocaleString('es-AR', { maximumFractionDigits: 1 })} ha
                          </div>
                        </div>
                      </div>
                      <span
                        className={`text-xs font-bold tabular-nums ${
                          carga > 2.5 ? 'text-rose-600' : carga > 0 ? 'text-emerald-700' : 'text-slate-400'
                        }`}
                      >
                        {carga > 0 ? `${carga.toFixed(2)} cab/ha` : 'Libre'}
                      </span>
                    </div>

                    <div className="text-xs">
                      <div className="font-semibold text-slate-900">{cultivo}</div>
                      <div className="text-[11px] text-slate-500">{ambiente}</div>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100">
                      <div className="flex flex-wrap gap-1">
                        {rodeosLote.length > 0 ? (
                          <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-900 border border-emerald-200 text-[10px] font-bold">
                            🐄 {rodeosLote[0].nombre}
                          </span>
                        ) : (
                          <span className="text-[11px] text-slate-400">En descanso</span>
                        )}
                        {aguadas[0] && (
                          <span className="px-2 py-0.5 rounded-full bg-sky-50 text-sky-800 border border-sky-200 text-[10px] font-bold">
                            💧 {aguadas[0]}
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onEditPotrero?.(p.numero);
                        }}
                        className="text-[11px] font-bold text-emerald-700 hover:underline cursor-pointer"
                      >
                        Editar ›
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* =================================================================== */}
      {/* VISTA 2: INFRAESTRUCTURA & AGUADAS (INVENTARIO VISUAL POR CATEGORÍA)*/}
      {/* =================================================================== */}
      {!isPotTab && (
        <div className="p-4 space-y-4">
          {/* 3 Mini-tarjetas de resumen de estado + Filtro por tipo */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <button
              type="button"
              onClick={() =>
                setInfraStatusFilter((prev) => (prev === 'OPERATIVO' ? 'TODOS' : 'OPERATIVO'))
              }
              className={`p-3.5 rounded-xl border text-left transition cursor-pointer flex items-center justify-between ${
                infraStatusFilter === 'OPERATIVO'
                  ? 'bg-emerald-50 border-emerald-400 ring-1 ring-emerald-300'
                  : 'bg-white border-slate-200 hover:border-emerald-300'
              }`}
            >
              <div>
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                  Operativos
                </div>
                <div className="text-2xl font-black text-emerald-800 tabular-nums mt-0.5">
                  {infraStats.operativos}
                </div>
              </div>
              <CheckCircle2 className="w-6 h-6 text-emerald-600 shrink-0" />
            </button>

            <button
              type="button"
              onClick={() =>
                setInfraStatusFilter((prev) => (prev === 'FALLA' ? 'TODOS' : 'FALLA'))
              }
              className={`p-3.5 rounded-xl border text-left transition cursor-pointer flex items-center justify-between ${
                infraStatusFilter === 'FALLA'
                  ? 'bg-amber-50 border-amber-400 ring-1 ring-amber-300'
                  : 'bg-white border-slate-200 hover:border-amber-300'
              }`}
            >
              <div>
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                  Requieren Mantenimiento
                </div>
                <div
                  className={`text-2xl font-black tabular-nums mt-0.5 ${
                    infraStats.falla > 0 ? 'text-amber-700' : 'text-slate-900'
                  }`}
                >
                  {infraStats.falla}
                </div>
              </div>
              <AlertTriangle
                className={`w-6 h-6 shrink-0 ${
                  infraStats.falla > 0 ? 'text-amber-600' : 'text-slate-300'
                }`}
              />
            </button>

            <div className="p-3 rounded-xl border border-slate-200 bg-slate-50/70 flex flex-col justify-between gap-2">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                Buscar en Inventario
              </div>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={infraSearch}
                  onChange={(e) => setInfraSearch(e.target.value)}
                  placeholder="Molino, Manga, Tanque, P#..."
                  className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-900 focus:outline-none focus:border-emerald-600"
                />
              </div>
            </div>
          </div>

          {/* Píldoras de Filtrar por Tipo */}
          <div className="flex flex-wrap items-center gap-1.5">
            {[
              'Todos',
              'Molinos y Aguadas',
              'Mangas y Corrales',
              'Alambrados / Tranqueras',
              'Edificaciones y Caminos',
            ].map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setInfraCatFilter(cat)}
                className={`px-3 py-1.5 rounded-full text-xs font-bold transition cursor-pointer ${
                  infraCatFilter === cat
                    ? 'bg-slate-900 text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>

          {/* Grilla de tarjetas compactas */}
          {infraFiltrada.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500 bg-slate-50 rounded-xl border border-slate-200">
              No hay elementos de infraestructura para este filtro.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              {infraFiltrada.map((item) => {
                const CatIcon =
                  item._cat === 'Molinos y Aguadas'
                    ? Droplets
                    : item._cat === 'Mangas y Corrales'
                    ? Wrench
                    : item._cat === 'Alambrados / Tranqueras'
                    ? Fence
                    : item._isCamino
                    ? Route
                    : Building2;

                return (
                  <div
                    key={item.id}
                    className="p-3.5 rounded-xl border border-slate-200 bg-white hover:border-slate-300 transition flex flex-col justify-between gap-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-start gap-2.5 min-w-0">
                        <div
                          className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                            item._falla
                              ? 'bg-amber-50 text-amber-700'
                              : 'bg-sky-50 text-sky-700'
                          }`}
                        >
                          <CatIcon className="w-4 h-4" />
                        </div>
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-slate-950 truncate">
                            {item.nombre || item.tipo}
                          </div>
                          <div className="text-[11px] text-slate-500 truncate">
                            {item.tipo || item._cat}
                            {item.potrero_numero != null && item.potrero_numero !== ''
                              ? ` · Potrero #${item.potrero_numero}`
                              : ''}
                          </div>
                        </div>
                      </div>

                      {!item._isCamino ? (
                        <button
                          type="button"
                          onClick={() =>
                            onToggleInfraStatus?.(
                              item,
                              item._falla ? 'Operativo' : 'Con Falla'
                            )
                          }
                          title="Clic para alternar estado Operativo / Con Falla"
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold border shrink-0 cursor-pointer transition ${
                            item._falla
                              ? 'bg-amber-50 text-amber-800 border-amber-300 hover:bg-amber-100'
                              : 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                          }`}
                        >
                          {item._falla ? 'Con Falla' : 'Operativo'}
                        </button>
                      ) : (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-600 border border-slate-200 shrink-0">
                          Camino
                        </span>
                      )}
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100">
                      <button
                        type="button"
                        onClick={() => onFocusInfra?.(item)}
                        className="text-[11px] font-bold text-emerald-700 hover:text-emerald-950 inline-flex items-center gap-1 cursor-pointer"
                      >
                        <MapPin className="w-3.5 h-3.5" />
                        <span>Ubicar en Mapa</span>
                      </button>

                      {!item._isCamino && onEditInfra && (
                        <button
                          type="button"
                          onClick={() => onEditInfra(item)}
                          className="text-[11px] font-semibold text-slate-500 hover:text-slate-900 cursor-pointer"
                        >
                          Editar ›
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
