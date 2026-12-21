import React, { useMemo } from 'react';
import {
  resolveDolarVenta,
  getGastoUsd,
  getSiembraCostoUsd,
  calcularMetricasVentas,
  calcularPuntoEquilibrioGanadero,
} from '../utils/valuationEngine.js';
import InfoTooltip from './InfoTooltip.jsx';

const MESES_CAMPANA_DEF = [
  { m: 9, label: 'Sep', pesoEstacional: 1.15, nota: 'Sanidad / Siembras' },
  { m: 10, label: 'Oct', pesoEstacional: 1.1, nota: 'Pre-servicio / Siembras' },
  { m: 11, label: 'Nov', pesoEstacional: 1.0, nota: 'Estructura / Servicio' },
  { m: 12, label: 'Dic', pesoEstacional: 1.0, nota: 'Estructura / Verano' },
  { m: 1, label: 'Ene', pesoEstacional: 0.9, nota: 'Estructura' },
  { m: 2, label: 'Feb', pesoEstacional: 0.9, nota: 'Estructura / Reservas' },
  { m: 3, label: 'Mar', pesoEstacional: 1.15, nota: 'Verdeos / Destete' },
  { m: 4, label: 'Abr', pesoEstacional: 1.1, nota: 'Verdeos / Sanidad' },
  { m: 5, label: 'May', pesoEstacional: 1.0, nota: 'Tacto / Sanidad' },
  { m: 6, label: 'Jun', pesoEstacional: 0.9, nota: 'Invierno / Estructura' },
  { m: 7, label: 'Jul', pesoEstacional: 0.9, nota: 'Invierno / Parición' },
  { m: 8, label: 'Ago', pesoEstacional: 0.9, nota: 'Cierre Ejercicio' },
];

export default function CostosMargenesPanel({
  resumenEficiencia,
  campanaEficiencia = '2026/2027',
  dolarRef = 1600,
  gastos = [],
  laboresSiembras = [],
  ventas = [],
  fechaOperacion = '',
}) {
  const tcRef = resolveDolarVenta(dolarRef);

  const flujo12Meses = useMemo(() => {
    const startYear = parseInt(String(campanaEficiencia || '2026/2027').split('/')[0], 10) || 2026;
    const hoyStr = fechaOperacion || new Date().toISOString().slice(0, 10);
    const hoyYm = hoyStr.slice(0, 7);

    const byYm = {};
    (gastos || []).forEach((g) => {
      if (!g.fecha) return;
      const ym = String(g.fecha).slice(0, 7);
      byYm[ym] = (byYm[ym] || 0) + getGastoUsd(g, tcRef);
    });
    (laboresSiembras || []).forEach((l) => {
      if (!l.fecha) return;
      const ym = String(l.fecha).slice(0, 7);
      byYm[ym] = (byYm[ym] || 0) + getSiembraCostoUsd(l, tcRef);
    });

    const mesesBase = MESES_CAMPANA_DEF.map((def) => {
      const yr = def.m >= 9 ? startYear : startYear + 1;
      const ym = `${yr}-${String(def.m).padStart(2, '0')}`;
      const realUsd = Math.round((byYm[ym] || 0) * 100) / 100;
      const isCerradoOActual = ym <= hoyYm;
      return {
        ...def,
        yr,
        ym,
        realUsd,
        isCerradoOActual,
      };
    });

    const mesesTranscurridos = mesesBase.filter((m) => m.isCerradoOActual);
    const totalEjecutadoUsd = mesesTranscurridos.reduce((acc, m) => acc + m.realUsd, 0);
    const mesesConDato = mesesTranscurridos.filter((m) => m.realUsd > 0).length;
    const divisor = Math.max(1, mesesConDato || mesesTranscurridos.length);
    const promedioMensualUsd = totalEjecutadoUsd > 0
      ? totalEjecutadoUsd / divisor
      : (resumenEficiencia?.costoTotalActual || 0) / Math.max(1, mesesTranscurridos.length || 1);

    const meses = mesesBase.map((m) => {
      const esActualSinCierre = m.ym === hoyYm && m.realUsd <= 0;
      const montoUsd = m.isCerradoOActual && !esActualSinCierre
        ? m.realUsd
        : Math.round(promedioMensualUsd * m.pesoEstacional);
      return {
        ...m,
        esActualSinCierre,
        montoUsd,
        montoArs: Math.round(montoUsd * tcRef),
      };
    });

    const totalProyectado12mUsd = meses.reduce((acc, m) => acc + m.montoUsd, 0);
    const maxMesUsd = Math.max(1, ...meses.map((m) => m.montoUsd));

    return {
      meses,
      totalEjecutadoUsd:
        totalEjecutadoUsd > 0 ? totalEjecutadoUsd : resumenEficiencia?.costoTotalActual || 0,
      totalProyectado12mUsd,
      mesesCerradosCount: mesesTranscurridos.length,
      mesesConMovimientos: Math.max(1, mesesConDato),
      maxMesUsd,
    };
  }, [campanaEficiencia, gastos, laboresSiembras, tcRef, fechaOperacion, resumenEficiencia]);

  const metricasFinancieras = useMemo(() => {
    const metV = calcularMetricasVentas(ventas || [], tcRef);
    const gastoAcumUsd = flujo12Meses.totalEjecutadoUsd;
    const gastoAcumArs = Math.round(gastoAcumUsd * tcRef);
    const proy12mUsd = flujo12Meses.totalProyectado12mUsd;
    const proy12mArs = Math.round(proy12mUsd * tcRef);
    const margenNetoUsd = metV.ingresosNetosUsd - gastoAcumUsd;
    const margenNetoArs = Math.round(margenNetoUsd * tcRef);

    const peEjecutado = calcularPuntoEquilibrioGanadero({
      gastoTotalArs: gastoAcumArs,
      gastoTotalUsd: gastoAcumUsd,
      ingresosNetosVentasArs: metV.ingresosNetosArs,
      ingresosNetosVentasUsd: metV.ingresosNetosUsd,
      cabezasVendidas: metV.cabezasTotales,
      kilosVendidos: metV.kilosTotales,
      dolarVenta: tcRef,
    });

    const peProy12m = calcularPuntoEquilibrioGanadero({
      gastoTotalArs: proy12mArs,
      gastoTotalUsd: proy12mUsd,
      ingresosNetosVentasArs: metV.ingresosNetosArs,
      ingresosNetosVentasUsd: metV.ingresosNetosUsd,
      cabezasVendidas: metV.cabezasTotales,
      kilosVendidos: metV.kilosTotales,
      dolarVenta: tcRef,
    });

    const stockCabezas =
      Number(resumenEficiencia?.stockCabezas || resumenEficiencia?.totalCabezas || 0) ||
      (resumenEficiencia?.costoPorCabAno > 0
        ? Math.round((resumenEficiencia?.costoTotalActual || gastoAcumUsd) / resumenEficiencia.costoPorCabAno)
        : 0);

    const costoCabAcumUsd =
      stockCabezas > 0 ? gastoAcumUsd / stockCabezas : (resumenEficiencia?.costoPorCabAno || 0);
    const costoCabAcumArs = Math.round(costoCabAcumUsd * tcRef);

    const costoCabProy12mUsd =
      stockCabezas > 0 ? proy12mUsd / stockCabezas : costoCabAcumUsd * (12 / flujo12Meses.mesesConMovimientos);
    const costoCabProy12mArs = Math.round(costoCabProy12mUsd * tcRef);

    const precioPromedioVentaKgArs =
      metV.kilosTotales > 0 ? metV.ingresosNetosArs / metV.kilosTotales : 0;
    const equivTerneroKg =
      precioPromedioVentaKgArs > 0
        ? Math.round(costoCabAcumArs / precioPromedioVentaKgArs)
        : Math.round(resumenEficiencia?.equivTerneroKg || 0);

    const hasKilosVendidos = metV.kilosTotales > 0;
    const gastoPorKgVendidoUsd = hasKilosVendidos
      ? gastoAcumUsd / metV.kilosTotales
      : (resumenEficiencia?.costoPorKg || 0);
    const gastoPorKgVendidoArs = Math.round(gastoPorKgVendidoUsd * tcRef);

    return {
      gastoAcumUsd,
      gastoAcumArs,
      proy12mUsd,
      proy12mArs,
      ingresosUsd: metV.ingresosNetosUsd,
      margenNetoUsd,
      margenNetoArs,
      equilibrioEjecutadoCab: peEjecutado.cabezasPuntoEquilibrio || 0,
      equilibrioProy12mCab: peProy12m.cabezasPuntoEquilibrio || 0,
      costoCabAcumUsd,
      costoCabAcumArs,
      costoCabProy12mUsd,
      costoCabProy12mArs,
      equivTerneroKg,
      hasKilosVendidos,
      gastoPorKgVendidoUsd,
      gastoPorKgVendidoArs,
    };
  }, [ventas, tcRef, flujo12Meses, resumenEficiencia]);

  const mesesLabel =
    flujo12Meses.mesesConMovimientos === 1
      ? '1 mes'
      : `${flujo12Meses.mesesConMovimientos} meses`;

  const rubrosActivos = useMemo(() => {
    const fromResumen = (resumenEficiencia?.rubrosComparativa || []).filter(
      (r) => (Number(r.actual) || 0) > 0
    );
    if (fromResumen.length > 0) return fromResumen;

    // Fallback directo desde gastos + laboresSiembras para nunca mostrar tabla vacía si hay gastos reales
    const map = new Map();
    (gastos || []).forEach((g) => {
      const usd = getGastoUsd(g, tcRef);
      if (usd <= 0) return;
      const k = String(g.rubro || g.categoria || 'Varios').trim() || 'Varios';
      map.set(k, (map.get(k) || 0) + usd);
    });
    const siembraUsd = (laboresSiembras || []).reduce(
      (acc, l) => acc + (getSiembraCostoUsd(l, tcRef) || 0),
      0
    );
    if (siembraUsd > 0) {
      map.set('Siembras & Pasturas', (map.get('Siembras & Pasturas') || 0) + siembraUsd);
    }
    return Array.from(map.entries())
      .map(([rubro, actual]) => ({ rubro, actual }))
      .sort((a, b) => b.actual - a.actual);
  }, [resumenEficiencia, gastos, laboresSiembras, tcRef]);

  const totalRubrosUsd =
    rubrosActivos.reduce((acc, r) => acc + (Number(r.actual) || 0), 0) || 1;

  return (
    <div className="space-y-5">
      {/* 3 TARJETAS ECONÓMICAS LIMPIAS (ARS + USD) */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {/* 1. Gasto Acumulado vs Proyección Anualizada 12M */}
        <div className="bg-white rounded-2xl border border-slate-200/90 border-t-[3px] border-t-amber-500 shadow-[0_2px_12px_-3px_rgba(15,23,42,0.08)] p-5 space-y-1.5 tabular-nums">
          <div className="flex items-center gap-1 text-[11px] font-bold uppercase tracking-wider text-slate-500">
            <span>Gasto Acumulado vs. Proyección 12M</span>
            <InfoTooltip
              title="Gasto Acumulado vs. Proyección 12M"
              description={`Suma el gasto real de los ${mesesLabel} con movimientos registrados y proyecta los 12 meses del ejercicio según ese ritmo mensual y estacionalidad.`}
              align="left"
            />
          </div>
          <div className="text-2xl font-black text-slate-950 tracking-tight">
            ${metricasFinancieras.gastoAcumArs.toLocaleString('es-AR')}{' '}
            <span className="text-xs font-bold text-slate-500">ARS</span>
          </div>
          <div className="text-xs font-bold text-slate-700">
            Ejecutado ({mesesLabel}): USD {Math.round(metricasFinancieras.gastoAcumUsd).toLocaleString('es-AR')}
          </div>
          <div className="pt-1.5 border-t border-slate-100 text-[11px] font-bold text-amber-800">
            Proy. 12 meses: USD {Math.round(metricasFinancieras.proy12mUsd).toLocaleString('es-AR')} ($
            {metricasFinancieras.proy12mArs.toLocaleString('es-AR')})
          </div>
        </div>

        {/* 2. Costo Operativo por Cabeza (Acum. vs Proy. 12M) y Gasto por Kilo */}
        <div className="bg-white rounded-2xl border border-slate-200/90 border-t-[3px] border-t-sky-600 shadow-[0_2px_12px_-3px_rgba(15,23,42,0.08)] p-5 space-y-1.5 tabular-nums">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
            Costo Operativo / Cabeza &amp; Kilo
          </div>
          <div className="text-2xl font-black text-slate-950 tracking-tight">
            ${metricasFinancieras.costoCabAcumArs.toLocaleString('es-AR')}{' '}
            <span className="text-xs font-bold text-slate-500">/cab (acum. {mesesLabel})</span>
          </div>
          <div className="text-xs font-bold text-sky-800">
            USD {metricasFinancieras.costoCabAcumUsd.toFixed(1)}/cab · {metricasFinancieras.equivTerneroKg.toLocaleString('es-AR')} kg ternero equiv.
          </div>
          <div className="pt-1.5 border-t border-slate-100 space-y-0.5 text-[11px]">
            <div className="font-bold text-amber-800">
              Proy. 12M: ${metricasFinancieras.costoCabProy12mArs.toLocaleString('es-AR')} /cab/año (USD {metricasFinancieras.costoCabProy12mUsd.toFixed(1)}/cab/año)
            </div>
            <div className="font-semibold text-slate-600">
              {metricasFinancieras.hasKilosVendidos ? 'Gasto acum. / kg vendido' : 'Gasto acum. / kg'}: ${metricasFinancieras.gastoPorKgVendidoArs.toLocaleString('es-AR')}/kg (USD {metricasFinancieras.gastoPorKgVendidoUsd.toFixed(2)}/kg)
            </div>
          </div>
        </div>

        {/* 3. Margen Neto Operativo y Equilibrio en Cabezas (Ejecutado vs Proy. 12M) */}
        <div className="bg-white rounded-2xl border border-slate-200/90 border-t-[3px] border-t-emerald-600 shadow-[0_2px_12px_-3px_rgba(15,23,42,0.08)] p-5 space-y-1.5 tabular-nums">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
            Margen Neto Operativo &amp; Equilibrio
          </div>
          <div
            className={`text-2xl font-black tracking-tight ${
              metricasFinancieras.margenNetoUsd >= 0 ? 'text-emerald-700' : 'text-rose-700'
            }`}
          >
            {metricasFinancieras.margenNetoArs >= 0 ? '+' : '-'}$
            {Math.abs(metricasFinancieras.margenNetoArs).toLocaleString('es-AR')}{' '}
            <span className="text-xs font-bold text-slate-500">ARS</span>
          </div>
          <div className="text-xs font-bold text-slate-700">
            {metricasFinancieras.margenNetoUsd >= 0 ? '+' : '-'}USD{' '}
            {Math.abs(Math.round(metricasFinancieras.margenNetoUsd)).toLocaleString('es-AR')} (Ventas − Gastos)
          </div>
          <div className="pt-1.5 border-t border-slate-100 space-y-0.5 text-[11px]">
            <div className="font-bold text-emerald-800">
              Equilibrio gasto ejecutado (hoy): ~{metricasFinancieras.equilibrioEjecutadoCab.toLocaleString('es-AR')} cabezas
            </div>
            <div className="font-bold text-amber-800">
              Equilibrio anual proyectado (12M): ~{metricasFinancieras.equilibrioProy12mCab.toLocaleString('es-AR')} cabezas/año
            </div>
          </div>
        </div>
      </div>

      {/* BLOQUE PROTAGONISTA: FLUJO DE GASTOS EJECUTADOS & PROYECCIÓN A 12 MESES (SEP -> AGO) */}
      <div className="bg-white rounded-2xl border border-slate-200/90 shadow-[0_2px_12px_-3px_rgba(15,23,42,0.08)] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
          <div>
            <h3 className="text-sm font-extrabold text-slate-950">
              Flujo de Gastos Ejecutados &amp; Proyección a 12 Meses ({campanaEficiencia})
            </h3>
            <p className="text-xs text-slate-500">
              Meses cerrados con gasto real vs. meses proyectados según ritmo mensual y estacionalidad de rubros.
            </p>
          </div>
          <div className="flex items-center gap-3 text-[11px] font-bold">
            <span className="inline-flex items-center gap-1.5 text-slate-700">
              <span className="w-2.5 h-2.5 rounded-sm bg-emerald-700" /> Ejecutado ({mesesLabel})
            </span>
            <span className="inline-flex items-center gap-1.5 text-slate-600">
              <span className="w-2.5 h-2.5 rounded-sm bg-slate-300 border border-dashed border-slate-500" /> En curso / Proyectado
            </span>
          </div>
        </div>

        {/* Gráfico de barras limpias 12 meses */}
        <div className="grid grid-cols-6 sm:grid-cols-12 gap-2 items-end h-40 pt-4 px-1 tabular-nums">
          {flujo12Meses.meses.map((m) => {
            const pctH = Math.max(8, Math.round((m.montoUsd / flujo12Meses.maxMesUsd) * 100));
            return (
              <div key={m.ym} className="flex flex-col items-center gap-1.5 h-full justify-end">
                <span className="text-[9.5px] font-bold text-slate-600">
                  {m.montoUsd >= 1000
                    ? `${(m.montoUsd / 1000).toFixed(1)}k`
                    : Math.round(m.montoUsd)}
                </span>
                <div className="w-full flex-1 flex items-end justify-center">
                  <div
                    className={`w-full max-w-[28px] rounded-t-lg transition-all ${
                      m.isCerradoOActual && !m.esActualSinCierre
                        ? 'bg-emerald-700 hover:bg-emerald-800'
                        : 'bg-slate-200 border border-dashed border-slate-400 hover:bg-slate-300'
                    }`}
                    style={{ height: `${pctH}%` }}
                    title={`${m.label} ${m.yr} (${m.esActualSinCierre ? 'En curso / Proyectado' : m.isCerradoOActual ? 'Real' : 'Proyectado'}): $${Math.round(m.montoArs).toLocaleString('es-AR')} ARS · USD ${Math.round(m.montoUsd).toLocaleString('es-AR')} · ${m.nota}`}
                  />
                </div>
                <span className="text-[10px] font-extrabold text-slate-700">{m.label}</span>
              </div>
            );
          })}
        </div>

        <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums">
          <span className="font-semibold text-slate-600">
            Total Proyectado 12 Meses (Sep → Ago) · <span className="text-slate-400 font-normal">TC ref: ${tcRef.toLocaleString('es-AR')} ARS/USD</span>
          </span>
          <span className="font-black text-slate-950">
            ${metricasFinancieras.proy12mArs.toLocaleString('es-AR')} ARS{' '}
            <span className="text-emerald-800">
              (USD {Math.round(metricasFinancieras.proy12mUsd).toLocaleString('es-AR')})
            </span>
          </span>
        </div>
      </div>

      {/* TABLA ÚNICA Y LIMPIA DE RUBROS (4 COLUMNAS, CERO COLUMNAS VACÍAS) */}
      <div className="bg-white rounded-2xl border border-slate-200/90 shadow-[0_2px_12px_-3px_rgba(15,23,42,0.08)] overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-extrabold text-slate-950">
              Distribución de Costos por Rubro — Campaña {campanaEficiencia}
            </h3>
            <p className="text-xs text-slate-500">
              Desglose real ejecutado del ejercicio en ARS y USD con participación porcentual.
            </p>
          </div>
          <span className="text-xs font-bold text-slate-700 tabular-nums shrink-0">
            Total: USD {Math.round(resumenEficiencia?.costoTotalActual || 0).toLocaleString('es-AR')}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs tabular-nums">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-600">
                <th className="py-3 px-5">Rubro</th>
                <th className="py-3 px-4 text-right">Ejecutado ARS</th>
                <th className="py-3 px-4 text-right">Ejecutado USD</th>
                <th className="py-3 px-5 text-right w-48">% del Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rubrosActivos.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-8 text-center text-slate-500">
                    Sin gastos registrados en esta campaña.
                  </td>
                </tr>
              ) : (
                rubrosActivos.map((r) => {
                  const usd = Math.round(Number(r.actual) || 0);
                  const ars = Math.round(usd * tcRef);
                  const pct = Math.round((usd / totalRubrosUsd) * 1000) / 10;
                  return (
                    <tr key={r.rubro} className="hover:bg-slate-50/70 transition">
                      <td className="py-3 px-5 font-bold text-slate-900">{r.rubro}</td>
                      <td className="py-3 px-4 text-right font-semibold text-slate-800">
                        ${ars.toLocaleString('es-AR')}
                      </td>
                      <td className="py-3 px-4 text-right font-bold text-emerald-800">
                        USD {usd.toLocaleString('es-AR')}
                      </td>
                      <td className="py-3 px-5">
                        <div className="flex items-center justify-end gap-2.5">
                          <div className="w-24 h-2 rounded-full bg-slate-100 overflow-hidden">
                            <div
                              className="h-full bg-emerald-600 rounded-full"
                              style={{ width: `${Math.max(pct, 3)}%` }}
                            />
                          </div>
                          <span className="font-bold text-slate-700 w-10 text-right">{pct}%</span>
                        </div>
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
  );
}
