import React, { useMemo } from 'react';
import {
  ArrowRight,
  Tags,
  DollarSign,
  AlertTriangle,
  Droplets,
  Receipt,
  Scale,
  Sprout,
  CheckCircle2,
  Map as MapIcon,
  Calendar,
  ClipboardList,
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
  eventosSanitarios = [],
  registrosLluvias = [],
  infraEnAlerta = [],
  kpiEconomicos,
  macroCampana,
  dolarRef = 1600,
  appMode = 'admin',
  onNavigate,
}) {
  const isProduccionMode = appMode === 'produccion';
  const tc = resolveDolarVenta(dolarRef);

  // Siembras activas reales (excluye históricas/archivadas)
  const siembrasActivas = useMemo(() => {
    const potByNum = new Map((potreros || []).map((p) => [Number(p.numero), p]));
    const activas = (laboresSiembras || []).filter(
      (s) => !(s.vigencia === 'Histórica' || s.archivada === true || s.archivado === true)
    );
    const totalHa = activas.reduce((acc, s) => {
      const pObj = potByNum.get(Number(s.potrero_numero));
      return acc + (Number(s.ha_sembradas || s.hectareas || s.superficie_ha || pObj?.hectareas) || 0);
    }, 0);
    return { count: activas.length, totalHa };
  }, [laboresSiembras, potreros]);

  // Datos operativos exclusivos para Modo Producción (0% datos monetarios)
  const datosProduccion = useMemo(() => {
    const potByNum = new Map((potreros || []).map((p) => [Number(p.numero), p]));
    let vacasCria = 0;
    let ternerosPie = 0;
    let reposicion = 0;
    let torosTotal = 0;
    let ccSum = 0;
    let ccCount = 0;
    let rodeosEnServicio = 0;
    const rodeosBajaCC = [];
    const potConHaciendaSet = new Set();

    (rodeos || []).forEach((r) => {
      const cab = calcRodeoHeads(r);
      if (cab <= 0) return;
      const v = (Number(r.vacas) || 0) + (Number(r.vacas_cut) || 0);
      const t = Number(r.terneros) || 0;
      const vaq = Number(r.vaquillonas_reposicion) || 0;
      const tor = (Number(r.toros_padres) || 0) + (Number(r.toritos) || 0);

      vacasCria += v;
      ternerosPie += t;
      reposicion += vaq;
      torosTotal += tor;

      if (tor > 0 && v > 0) rodeosEnServicio += 1;
      if (r.potrero_numero != null && r.potrero_numero !== '') {
        potConHaciendaSet.add(Number(r.potrero_numero));
      }

      const cc = Number(r.condicion_corporal) || 0;
      if (cc > 0) {
        ccSum += cc;
        ccCount += 1;
        if (cc <= 2.5) {
          rodeosBajaCC.push({
            id: r.id || r.nombre,
            nombre: r.nombre,
            potrero: r.potrero_numero != null ? `P${r.potrero_numero}` : 'Sin potrero',
            cc,
          });
        }
      }
    });

    const totalCab = vacasCria + ternerosPie + reposicion + torosTotal;
    const ccPromedio = ccCount > 0 ? ccSum / ccCount : 0;

    let potOcupadosCount = 0;
    let haOcupadas = 0;
    let potDescansoCount = 0;
    let haDescanso = 0;

    (potreros || []).forEach((p) => {
      const ha = Number(p.hectareas) || 0;
      if (potConHaciendaSet.has(Number(p.numero))) {
        potOcupadosCount += 1;
        haOcupadas += ha;
      } else {
        potDescansoCount += 1;
        haDescanso += ha;
      }
    });

    const hoyIso = new Date().toISOString().slice(0, 10);
    const proximoEventoSanitario = (eventosSanitarios || [])
      .filter((e) => !e.completado && String(e.fecha || e.fecha_programada || '') >= hoyIso)
      .sort((a, b) =>
        String(a.fecha || a.fecha_programada || '9999-12-31').localeCompare(
          String(b.fecha || b.fecha_programada || '9999-12-31')
        )
      )[0] || null;

    const tareasPendientes = (tareas || []).filter((t) => !t.completada && t.estado !== 'completada');
    const proximasTareasCampo = [...tareasPendientes]
      .sort((a, b) => {
        const aCampo = a.asignado_a === 'empleados' || Boolean(a.responsable) ? 0 : 1;
        const bCampo = b.asignado_a === 'empleados' || Boolean(b.responsable) ? 0 : 1;
        if (aCampo !== bCampo) return aCampo - bCampo;
        return String(a.fecha_limite || '9999-12-31').localeCompare(String(b.fecha_limite || '9999-12-31'));
      })
      .slice(0, 3);

    const pctToroVientre = vacasCria > 0 ? (torosTotal / vacasCria) * 100 : 0;

    return {
      totalCab,
      barras: [
        { label: 'Vacas de Cría', cab: vacasCria, color: 'bg-emerald-600' },
        { label: 'Terneros al Pie', cab: ternerosPie, color: 'bg-sky-600' },
        { label: 'Reposición / Vaquillonas', cab: reposicion, color: 'bg-amber-500' },
        { label: 'Toros', cab: torosTotal, color: 'bg-slate-700' },
      ],
      ccPromedio,
      rodeosBajaCC,
      potOcupadosCount,
      haOcupadas,
      potDescansoCount,
      haDescanso,
      totalHaCampo: haOcupadas + haDescanso,
      rodeosEnServicio,
      torosTotal,
      vacasCria,
      pctToroVientre,
      proximoEventoSanitario,
      tareasPendientesCount: tareasPendientes.length,
      proximasTareasCampo,
      potByNum,
    };
  }, [rodeos, potreros, eventosSanitarios, tareas]);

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

  // =========================================================================
  // MODO PRODUCCIÓN: 3 TABLEROS OPERATIVOS REALES DEL CAMPO (0% DATOS $)
  // =========================================================================
  if (isProduccionMode) {
    const pctOcupacionHa =
      datosProduccion.totalHaCampo > 0
        ? Math.round((datosProduccion.haOcupadas / datosProduccion.totalHaCampo) * 100)
        : 0;

    return (
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 pt-2">
        {/* COLUMNA 1: DISTRIBUCIÓN REAL DEL RODEO */}
        <div className="bg-white rounded-2xl border border-slate-200/95 p-5 flex flex-col justify-between space-y-4">
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
                  <Tags className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-extrabold text-slate-950">Distribución Real del Rodeo</h3>
                  <span className="text-[11px] font-semibold text-slate-500 tabular-nums">
                    {datosProduccion.totalCab.toLocaleString('es-AR')} cabezas activas
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => onNavigate?.('rodeos')}
                className="text-xs font-bold text-emerald-700 hover:text-emerald-900 inline-flex items-center gap-1 cursor-pointer shrink-0"
              >
                Abrir Rodeos <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* 4 Barras limpias sin dinero */}
            <div className="space-y-2.5 tabular-nums">
              {datosProduccion.barras.map((b) => {
                const pct =
                  datosProduccion.totalCab > 0 ? Math.round((b.cab / datosProduccion.totalCab) * 100) : 0;
                return (
                  <div key={b.label} className="space-y-1 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-800">{b.label}</span>
                      <span className="font-bold text-slate-950">
                        {b.cab.toLocaleString('es-AR')} cab.{' '}
                        <span className="text-slate-500 font-semibold">({pct}%)</span>
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                      <div
                        className={`h-full rounded-full ${b.color}`}
                        style={{ width: `${Math.max(pct, b.cab > 0 ? 4 : 0)}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Condición Corporal promedio y alertas <= 2.5 */}
            <div className="pt-3 border-t border-slate-100 space-y-2">
              <div className="flex items-center justify-between text-xs tabular-nums">
                <span className="font-bold uppercase tracking-wider text-[10px] text-slate-500">
                  Condición Corporal Promedio
                </span>
                <span className="font-black text-slate-950">
                  {datosProduccion.ccPromedio > 0 ? `${datosProduccion.ccPromedio.toFixed(1)}★` : '—'}
                </span>
              </div>
              {datosProduccion.rodeosBajaCC.length > 0 ? (
                <div className="p-2.5 rounded-xl bg-amber-50/80 border border-amber-200/80 text-[11px] text-amber-900 space-y-1">
                  <div className="font-bold flex items-center gap-1">
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                    Requieren suplementación (CC ≤ 2.5★):
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {datosProduccion.rodeosBajaCC.map((r) => (
                      <span
                        key={r.id}
                        className="px-2 py-0.5 rounded-md bg-white border border-amber-300 font-semibold text-amber-950"
                      >
                        {r.nombre} ({r.potrero} · {r.cc.toFixed(1)}★)
                      </span>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="text-[11px] text-emerald-700 font-semibold">
                  ✓ Sin rodeos en alerta de condición corporal (≤ 2.5★)
                </div>
              )}
            </div>
          </div>
        </div>

        {/* COLUMNA 2: POTREROS, PASTOREO & RESERVA FORRAJERA */}
        <div className="bg-white rounded-2xl border border-slate-200/95 p-5 flex flex-col justify-between space-y-4">
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-sky-50 text-sky-700 flex items-center justify-center shrink-0">
                  <MapIcon className="w-4 h-4" />
                </div>
                <h3 className="text-sm font-extrabold text-slate-950">Potreros & Reserva Forrajera</h3>
              </div>
              <button
                type="button"
                onClick={() => onNavigate?.('mapa')}
                className="text-xs font-bold text-sky-700 hover:text-sky-900 inline-flex items-center gap-1 cursor-pointer shrink-0"
              >
                Abrir Mapa <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* Balance físico de potreros */}
            <div className="space-y-2.5 pb-3 border-b border-slate-100 tabular-nums">
              <div className="grid grid-cols-2 gap-3">
                <div className="p-2.5 rounded-xl bg-emerald-50/70 border border-emerald-200/70">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-800">
                    Con Hacienda
                  </div>
                  <div className="text-base font-black text-slate-950 mt-0.5">
                    {datosProduccion.potOcupadosCount} potreros
                  </div>
                  <div className="text-[11px] font-semibold text-emerald-800">
                    {Math.round(datosProduccion.haOcupadas).toLocaleString('es-AR')} ha
                  </div>
                </div>
                <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/80">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                    En Descanso
                  </div>
                  <div className="text-base font-black text-slate-950 mt-0.5">
                    {datosProduccion.potDescansoCount} potreros
                  </div>
                  <div className="text-[11px] font-semibold text-slate-600">
                    {Math.round(datosProduccion.haDescanso).toLocaleString('es-AR')} ha
                  </div>
                </div>
              </div>
              <div className="w-full h-2 rounded-full bg-slate-100 overflow-hidden">
                <div
                  className="h-full bg-emerald-600 rounded-full"
                  style={{ width: `${pctOcupacionHa}%` }}
                />
              </div>
            </div>

            {/* Siembras & Verdeos reales + Aguadas/Rollos */}
            <div className="space-y-2.5 text-xs tabular-nums">
              <div
                onClick={() => onNavigate?.('siembras')}
                className="flex items-center justify-between p-2.5 rounded-xl bg-slate-50 hover:bg-emerald-50/60 border border-slate-200/80 cursor-pointer transition"
              >
                <div className="flex items-center gap-2">
                  <Sprout className="w-4 h-4 text-emerald-700 shrink-0" />
                  <div>
                    <div className="font-bold text-slate-900">Siembras & Verdeos</div>
                    <div className="text-[11px] text-slate-600">
                      {siembrasActivas.count} lotes activos ·{' '}
                      {siembrasActivas.totalHa.toLocaleString('es-AR', { maximumFractionDigits: 1 })} ha
                    </div>
                  </div>
                </div>
                <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
              </div>

              <div
                onClick={() => onNavigate?.('insumos')}
                className="flex items-center justify-between p-2.5 rounded-xl bg-slate-50 hover:bg-amber-50/60 border border-slate-200/80 cursor-pointer transition"
              >
                <div className="flex items-center gap-2">
                  <Droplets
                    className={`w-4 h-4 shrink-0 ${
                      infraEnAlerta.length > 0 ? 'text-amber-600' : 'text-sky-600'
                    }`}
                  />
                  <div>
                    <div className="font-bold text-slate-900">Aguadas & Reservas Invierno</div>
                    <div className="text-[11px] text-slate-600">
                      {infraEnAlerta.length > 0
                        ? `${infraEnAlerta.length} aguadas a revisar · Ver rollos y suplementos`
                        : 'Aguadas operativas · Ver stock de rollos y suplementos'}
                    </div>
                  </div>
                </div>
                <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
              </div>
            </div>
          </div>
        </div>

        {/* COLUMNA 3: SANIDAD, SERVICIO & LABORES DE LA SEMANA */}
        <div className="bg-white rounded-2xl border border-slate-200/95 p-5 flex flex-col justify-between space-y-4">
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-amber-50 text-amber-700 flex items-center justify-center shrink-0">
                  <ClipboardList className="w-4 h-4" />
                </div>
                <h3 className="text-sm font-extrabold text-slate-950">Sanidad, Servicio & Labores</h3>
              </div>
              <button
                type="button"
                onClick={() => onNavigate?.('tareas')}
                className="text-xs font-bold text-amber-700 hover:text-amber-900 inline-flex items-center gap-1 cursor-pointer shrink-0"
              >
                Abrir Cuaderno <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* Estado de Servicio / Entore + Próxima Fecha Sanitaria */}
            <div className="space-y-2 pb-3 border-b border-slate-100 tabular-nums">
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold uppercase tracking-wider text-[10px] text-slate-500">
                  Relación Toro / Vientre
                </span>
                <span className="font-black text-slate-950">
                  {datosProduccion.torosTotal} toros / {datosProduccion.vacasCria} vacas{' '}
                  <span className="text-emerald-700">({datosProduccion.pctToroVientre.toFixed(1)}%)</span>
                </span>
              </div>
              <div className="flex items-center justify-between text-[11px] text-slate-600">
                <span>Rodeos con servicio activo:</span>
                <strong className="text-slate-900">{datosProduccion.rodeosEnServicio} rodeos</strong>
              </div>
              {datosProduccion.proximoEventoSanitario && (
                <div
                  onClick={() => onNavigate?.('calendario')}
                  className="p-2 rounded-xl bg-sky-50/70 border border-sky-200/70 flex items-center justify-between gap-2 cursor-pointer hover:bg-sky-50 transition"
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    <Calendar className="w-3.5 h-3.5 text-sky-700 shrink-0" />
                    <span className="text-[11px] font-bold text-slate-900 truncate">
                      {datosProduccion.proximoEventoSanitario.titulo ||
                        datosProduccion.proximoEventoSanitario.nombre ||
                        'Evento Sanitario'}
                    </span>
                  </div>
                  <span className="text-[10px] font-bold text-sky-800 shrink-0">
                    {formatFechaAR(
                      datosProduccion.proximoEventoSanitario.fecha ||
                        datosProduccion.proximoEventoSanitario.fecha_programada
                    )}
                  </span>
                </div>
              )}
            </div>

            {/* Tareas de Campo Pendientes */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Tareas de Campo Pendientes
                </span>
                <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-bold tabular-nums">
                  {datosProduccion.tareasPendientesCount} activas
                </span>
              </div>
              {datosProduccion.proximasTareasCampo.length === 0 ? (
                <p className="text-xs text-slate-600 py-2">Sin tareas pendientes para el personal.</p>
              ) : (
                datosProduccion.proximasTareasCampo.map((t) => (
                  <div
                    key={t.id}
                    onClick={() => onNavigate?.('tareas')}
                    className="flex items-center justify-between gap-2 py-1.5 border-b border-slate-100 last:border-0 text-xs cursor-pointer hover:bg-slate-50 rounded-lg px-1.5 -mx-1.5 transition"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-900 truncate">{t.titulo}</div>
                      <div className="text-[10px] text-slate-500 truncate">
                        {t.responsable ? `${t.responsable}` : 'Personal de campo'}
                        {t.potrero_numero ? ` · P${t.potrero_numero}` : ''}
                      </div>
                    </div>
                    {t.fecha_limite && (
                      <span className="text-[10px] font-bold text-slate-600 shrink-0 tabular-nums">
                        {formatFechaAR(t.fecha_limite)}
                      </span>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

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
                {siembrasActivas.count} lotes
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
