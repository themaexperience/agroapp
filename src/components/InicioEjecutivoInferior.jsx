import React, { useMemo } from 'react';
import {
  ArrowRight,
  Tags,
  DollarSign,
  CloudRain,
  AlertTriangle,
  Droplets,
  Receipt,
  Scale,
  Sprout,
  CheckCircle2,
} from 'lucide-react';
import { formatFechaAR } from '../utils/dateHelper.js';
import { getGastoUsd, getSiembraCostoUsd, resolveDolarVenta, safeDiv } from '../utils/valuationEngine.js';

function calcRodeoHeads(r) {
  if (!r) return 0;
  return (
    (Number(r.vacas) || 0) +
    (Number(r.terneros) || 0) +
    (Number(r.toros_padres) || 0) +
    (Number(r.toritos) || 0) +
    (Number(r.vacas_cut) || 0) +
    (Number(r.vaquillonas_reposicion) || 0)
  );
}

export default function InicioEjecutivoInferior({
  rodeos = [],
  potreros = [],
  gastos = [],
  ventas = [],
  laboresSiembras = [],
  tareas = [],
  registrosLluvias = [],
  infraEnAlerta = [],
  kpiEconomicos,
  macroCampana,
  dolarRef = 1600,
  appMode = 'admin',
  onNavigate,
}) {
  const tc = resolveDolarVenta(dolarRef);

  // Columna 1: Rodeos Prioritarios / Alertas (sobrecarga > 2.0 cab/ha, CC <= 2.5, o CUT)
  const rodeosAlertas = useMemo(() => {
    const potByNum = new Map((potreros || []).map((p) => [Number(p.numero), p]));
    const items = [];
    (rodeos || []).forEach((r) => {
      const cab = calcRodeoHeads(r);
      if (cab <= 0) return;
      const pObj = potByNum.get(Number(r.potrero_numero));
      const ha = Number(pObj?.hectareas) || 0;
      const carga = ha > 0 ? safeDiv(cab, ha, 0) : 0;
      const cc = Number(r.condicion_corporal) || 0;
      const cut = Number(r.vacas_cut) || 0;

      let motivo = null;
      let tono = 'amber';
      let prioridad = 0;

      if (carga > 2.0) {
        motivo = `${carga.toFixed(2)} cab/ha`;
        tono = 'rose';
        prioridad = 3;
      } else if (cc > 0 && cc <= 2.5) {
        motivo = `CC ${cc.toFixed(1)}★`;
        tono = 'amber';
        prioridad = 2;
      } else if (cut > 0) {
        motivo = `${cut} CUT p/ venta`;
        tono = 'sky';
        prioridad = 1;
      }

      if (motivo) {
        items.push({
          id: r.id || r.nombre,
          nombre: r.nombre,
          potrero: r.potrero_numero != null ? `P${r.potrero_numero}` : 'Sin potrero',
          cab,
          carga,
          motivo,
          tono,
          prioridad,
        });
      }
    });
    return items.sort((a, b) => b.prioridad - a.prioridad || b.carga - a.carga).slice(0, 5);
  }, [rodeos, potreros]);

  // Columna 2: Top 3 Rubros de Gasto
  const topRubros = useMemo(() => {
    const map = {};
    let totalUsd = 0;
    (gastos || []).forEach((g) => {
      const u = getGastoUsd(g, tc);
      const rub = g.rubro || 'Otros';
      map[rub] = (map[rub] || 0) + u;
      totalUsd += u;
    });
    const siembrasUsd = (laboresSiembras || []).reduce((acc, l) => acc + getSiembraCostoUsd(l, tc), 0);
    if (siembrasUsd > 0) {
      map['Siembras y Labores'] = (map['Siembras y Labores'] || 0) + siembrasUsd;
      totalUsd += siembrasUsd;
    }
    return Object.entries(map)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([rubro, usd]) => ({
        rubro,
        usd: Math.round(usd),
        pct: totalUsd > 0 ? Math.round((usd / totalUsd) * 100) : 0,
      }));
  }, [gastos, laboresSiembras, tc]);

  // Columna 3: Lluvias + Últimos 4 Movimientos Reales
  const lluviaTotalMm = useMemo(
    () => (registrosLluvias || []).reduce((acc, l) => acc + (Number(l.milimetros) || 0), 0),
    [registrosLluvias]
  );

  const ultimos4Movimientos = useMemo(() => {
    const feed = [];
    (gastos || []).forEach((g) => {
      if (!g.fecha) return;
      feed.push({
        id: `g-${g.id}`,
        fecha: g.fecha,
        tipo: 'gasto',
        titulo: g.concepto || g.rubro || 'Gasto operativo',
        detalle: `$${Math.round(Number(g.monto_ars) || 0).toLocaleString('es-AR')}`,
      });
    });
    (ventas || []).forEach((v) => {
      if (!v.fecha) return;
      feed.push({
        id: `v-${v.id}`,
        fecha: v.fecha,
        tipo: 'venta',
        titulo: `Venta ${v.cantidad_cabezas || v.cabezas || 0} cab. (${v.categoria || 'Hacienda'})`,
        detalle: `$${Math.round(Number(v.ingreso_neto_ars) || 0).toLocaleString('es-AR')}`,
      });
    });
    (laboresSiembras || []).forEach((l) => {
      if (!l.fecha) return;
      feed.push({
        id: `s-${l.id}`,
        fecha: l.fecha,
        tipo: 'siembra',
        titulo: `${l.labor || l.tarea || 'Siembra'} · ${l.cultivo || l.cultivo_variedad || 'Lote'}`,
        detalle: l.potrero_numero ? `P${l.potrero_numero}` : `${l.superficie_ha || 0} ha`,
      });
    });
    (tareas || [])
      .filter((t) => t.completada)
      .forEach((t) => {
        const f = t.fecha_completada || t.fecha_limite || t.created_at?.slice(0, 10);
        if (!f) return;
        feed.push({
          id: `t-${t.id}`,
          fecha: f.slice(0, 10),
          tipo: 'tarea',
          titulo: t.titulo || 'Tarea completada',
          detalle: 'Completada',
        });
      });

    return feed
      .filter((item) => (appMode === 'produccion' ? item.tipo === 'siembra' || item.tipo === 'tarea' : true))
      .sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)))
      .slice(0, 3);
  }, [gastos, ventas, laboresSiembras, tareas, appMode]);

  const pe = kpiEconomicos?.puntoEquilibrio || {};
  const coberturaPct = Math.min(100, pe.pctCobertura || 0);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 pt-2">
      {/* COLUMNA 1: EFICIENCIA REPRODUCTIVA & ALERTAS DE RODEO */}
      <div className="bg-white rounded-2xl border border-slate-200/95 p-5 flex flex-col justify-between space-y-4">
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
                <Tags className="w-4 h-4" />
              </div>
              <h3 className="text-sm font-extrabold text-slate-950">Rodeos & Eficiencia</h3>
            </div>
            <button
              type="button"
              onClick={() => onNavigate?.('rodeos')}
              className="text-xs font-bold text-emerald-700 hover:text-emerald-900 inline-flex items-center gap-1 cursor-pointer"
            >
              Abrir Rodeos <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* 2 Indicadores productivos clave */}
          <div className="grid grid-cols-2 gap-3 pb-3 border-b border-slate-100 tabular-nums">
            <div>
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Preñez / Destete
              </div>
              <div className="text-lg font-black text-slate-950 mt-0.5">
                {macroCampana?.pctPrenez || '90,0'}%{' '}
                <span className="text-xs font-semibold text-slate-500">/ {macroCampana?.pctDestete || '80,2'}%</span>
              </div>
            </div>
            <div>
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Valuación Viva
              </div>
              <div className="text-lg font-black text-emerald-800 mt-0.5">
                USD {Math.round(kpiEconomicos?.valuacionHacienda?.totalUsd || 0).toLocaleString('es-AR')}
              </div>
            </div>
          </div>

          {/* Rodeos Prioritarios / Alertas */}
          <div className="space-y-2">
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Rodeos Prioritarios / Alertas
            </div>
            {rodeosAlertas.length === 0 ? (
              <p className="text-xs text-slate-600 py-3">
                Sin rodeos en sobrecarga ni alertas de condición corporal.
              </p>
            ) : (
              rodeosAlertas.map((r) => {
                const badgeCls =
                  r.tono === 'rose'
                    ? 'bg-rose-50 text-rose-700 border-rose-200'
                    : r.tono === 'sky'
                    ? 'bg-sky-50 text-sky-800 border-sky-200'
                    : 'bg-amber-50 text-amber-800 border-amber-200';
                return (
                  <div
                    key={r.id}
                    onClick={() => onNavigate?.('rodeos')}
                    className="flex items-center justify-between gap-2 py-1.5 border-b border-slate-100 last:border-0 cursor-pointer hover:bg-slate-50 rounded-lg px-1.5 -mx-1.5 transition"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-slate-900 truncate">
                        {r.nombre} <span className="text-slate-500 font-semibold">· {r.potrero}</span>
                      </div>
                      <div className="text-[11px] text-slate-600 tabular-nums">{r.cab} cab.</div>
                    </div>
                    <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full border shrink-0 tabular-nums ${badgeCls}`}>
                      {r.motivo}
                    </span>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>

      {/* COLUMNA 2: PULSO ECONÓMICO & EQUILIBRIO */}
      <div className="bg-white rounded-2xl border border-slate-200/95 p-5 flex flex-col justify-between space-y-4">
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-xl bg-sky-50 text-sky-700 flex items-center justify-center shrink-0">
                <DollarSign className="w-4 h-4" />
              </div>
              <h3 className="text-sm font-extrabold text-slate-950">Pulso Económico & Equilibrio</h3>
            </div>
            <button
              type="button"
              onClick={() => onNavigate?.('costos')}
              className="text-xs font-bold text-sky-700 hover:text-sky-900 inline-flex items-center gap-1 cursor-pointer"
            >
              Abrir Finanzas <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Barra limpia de Cobertura de Estructura */}
          <div className="space-y-2 pb-3 border-b border-slate-100 tabular-nums">
            <div className="flex items-baseline justify-between gap-2">
              <div>
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Punto de Equilibrio
                </div>
                <div className="text-lg font-black text-slate-950">
                  {(pe.cabezasPuntoEquilibrio || 0).toLocaleString('es-AR')} cab.
                </div>
              </div>
              <div className="text-right">
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Margen Libre
                </div>
                <div
                  className={`text-sm font-black ${
                    (pe.cabezasExcedente || 0) >= 0 ? 'text-emerald-700' : 'text-amber-700'
                  }`}
                >
                  {(pe.cabezasExcedente || 0) >= 0 ? '+' : ''}
                  {(pe.cabezasExcedente || 0).toLocaleString('es-AR')} cab.
                </div>
              </div>
            </div>

            <div className="w-full h-2.5 rounded-full bg-slate-100 overflow-hidden">
              <div
                className={`h-full rounded-full ${pe.cubierto ? 'bg-emerald-600' : 'bg-amber-500'}`}
                style={{ width: `${coberturaPct}%` }}
              />
            </div>

            <div className="flex items-center justify-between text-[11px] text-slate-600 font-semibold">
              <span>Ventas: USD {Math.round(kpiEconomicos?.ventasNetasUsd || 0).toLocaleString('es-AR')}</span>
              <span>Gasto: USD {Math.round(kpiEconomicos?.gastoTotalUsd || 0).toLocaleString('es-AR')}</span>
            </div>
          </div>

          {/* Top 3 Rubros de Gasto */}
          <div className="space-y-2.5">
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Top 3 Rubros de Gasto
            </div>
            {topRubros.length === 0 ? (
              <p className="text-xs text-slate-600">Sin gastos cargados aún.</p>
            ) : (
              topRubros.map((r) => (
                <div key={r.rubro} className="space-y-1 text-xs tabular-nums">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-800 truncate">{r.rubro}</span>
                    <span className="font-bold text-slate-950 shrink-0">
                      USD {r.usd.toLocaleString('es-AR')} ({r.pct}%)
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden">
                    <div className="h-full bg-slate-700 rounded-full" style={{ width: `${Math.max(r.pct, 4)}%` }} />
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* COLUMNA 3: INSUMOS CRÍTICOS, AGUADAS & ÚLTIMA ACTIVIDAD (Sin duplicar lluvia) */}
      <div className="bg-white rounded-2xl border border-slate-200/95 p-5 flex flex-col justify-between space-y-4">
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-xl bg-amber-50 text-amber-700 flex items-center justify-center shrink-0">
                <Droplets className="w-4 h-4" />
              </div>
              <h3 className="text-sm font-extrabold text-slate-950">Insumos, Aguadas & Actividad</h3>
            </div>
            <button
              type="button"
              onClick={() => onNavigate?.('insumos')}
              className="text-xs font-bold text-amber-700 hover:text-amber-900 inline-flex items-center gap-1 cursor-pointer"
            >
              Abrir Insumos <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Aguadas / Molinos & Siembras Activas */}
          <div className="grid grid-cols-2 gap-3 pb-3 border-b border-slate-100 tabular-nums">
            <div>
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Aguadas / Molinos
              </div>
              <div
                className={`text-sm font-extrabold mt-1 inline-flex items-center gap-1 ${
                  infraEnAlerta.length > 0 ? 'text-amber-700' : 'text-emerald-700'
                }`}
              >
                {infraEnAlerta.length > 0 ? (
                  <>
                    <AlertTriangle className="w-3.5 h-3.5" />
                    {infraEnAlerta.length} a revisar
                  </>
                ) : (
                  <>
                    <Droplets className="w-3.5 h-3.5" />
                    Operativas
                  </>
                )}
              </div>
            </div>
            <div>
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Siembras Activas
              </div>
              <div className="text-lg font-black text-emerald-800 mt-0.5">
                {(laboresSiembras || []).length} lotes
              </div>
            </div>
          </div>

          {/* Últimos 3 Movimientos Operativos */}
          <div className="space-y-2">
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Últimos 3 Movimientos Reales
            </div>
            {ultimos4Movimientos.length === 0 ? (
              <p className="text-xs text-slate-600">Sin actividad reciente registrada.</p>
            ) : (
              ultimos4Movimientos.map((m) => (
                <div
                  key={m.id}
                  className="flex items-center justify-between gap-2 py-1.5 border-b border-slate-100 last:border-0 text-xs"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    {m.tipo === 'gasto' ? (
                      <Receipt className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                    ) : m.tipo === 'venta' ? (
                      <Scale className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                    ) : m.tipo === 'siembra' ? (
                      <Sprout className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    ) : (
                      <CheckCircle2 className="w-3.5 h-3.5 text-sky-600 shrink-0" />
                    )}
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-900 truncate">{m.titulo}</div>
                      <div className="text-[10px] text-slate-500 tabular-nums">{formatFechaAR(m.fecha)}</div>
                    </div>
                  </div>
                  <span className="font-bold text-slate-800 shrink-0 tabular-nums">{m.detalle}</span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
