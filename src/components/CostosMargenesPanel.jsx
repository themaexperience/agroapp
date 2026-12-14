import React from 'react';
import { resolveDolarVenta } from '../utils/valuationEngine.js';

export default function CostosMargenesPanel({
  resumenEficiencia,
  campanaEficiencia = '2026/2027',
  dolarRef = 1600,
}) {
  const tcRef = resolveDolarVenta(dolarRef);
  const costoCabUsd = resumenEficiencia?.costoPorCabAno || 0;
  const costoCabArs = Math.round(costoCabUsd * tcRef);
  const costoKgUsd = resumenEficiencia?.costoPorKg || 0;
  const costoKgArs = Math.round(costoKgUsd * tcRef);
  const precioKgUsd = resumenEficiencia?.precioPromedioVentaUsdKg || 0;
  const precioKgArs = Math.round(precioKgUsd * tcRef);
  const margenKgArs = precioKgArs - costoKgArs;
  const margenHaUsd = resumenEficiencia?.margenBrutoHaUtil || 0;
  const margenHaArs = Math.round(margenHaUsd * tcRef);

  const rubrosActivos = (resumenEficiencia?.rubrosComparativa || []).filter(
    (r) => (Number(r.actual) || 0) > 0
  );
  const totalRubrosUsd =
    rubrosActivos.reduce((acc, r) => acc + (Number(r.actual) || 0), 0) || 1;

  return (
    <div className="space-y-5">
      {/* 3 TARJETAS KPI LIMPIAS CON DOBLE MONEDA (ARS + USD) */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-white rounded-2xl border border-slate-200/90 border-t-[3px] border-t-emerald-600 shadow-[0_2px_12px_-3px_rgba(15,23,42,0.08)] p-5 space-y-1 tabular-nums">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
            Costo Operativo por Cabeza
          </div>
          <div className="text-2xl font-black text-slate-950 tracking-tight">
            ${costoCabArs.toLocaleString('es-AR')}{' '}
            <span className="text-xs font-bold text-slate-500">/cab/año</span>
          </div>
          <div className="text-xs font-bold text-emerald-700">
            USD {costoCabUsd.toFixed(1)}/cab · {Math.round(resumenEficiencia?.equivTerneroKg || 0)} kg ternero equiv.
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200/90 border-t-[3px] border-t-sky-600 shadow-[0_2px_12px_-3px_rgba(15,23,42,0.08)] p-5 space-y-1 tabular-nums">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
            Costo vs. Precio por Kilo
          </div>
          <div className="text-2xl font-black text-slate-950 tracking-tight">
            ${costoKgArs.toLocaleString('es-AR')}{' '}
            <span className="text-xs font-bold text-slate-500">vs</span> $
            {precioKgArs.toLocaleString('es-AR')}
            <span className="text-xs font-bold text-slate-500"> /kg</span>
          </div>
          <div
            className={`text-xs font-bold ${
              margenKgArs >= 0 ? 'text-emerald-700' : 'text-rose-700'
            }`}
          >
            Margen: {margenKgArs >= 0 ? '+' : '-'}${Math.abs(margenKgArs).toLocaleString('es-AR')}/kg (USD{' '}
            {precioKgUsd.toFixed(2)}/kg)
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200/90 border-t-[3px] border-t-amber-500 shadow-[0_2px_12px_-3px_rgba(15,23,42,0.08)] p-5 space-y-1 tabular-nums">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
            Resultado Neto por Hectárea Útil
          </div>
          <div
            className={`text-2xl font-black tracking-tight ${
              margenHaUsd >= 0 ? 'text-emerald-700' : 'text-rose-700'
            }`}
          >
            {margenHaArs >= 0 ? '+' : '-'}${Math.abs(margenHaArs).toLocaleString('es-AR')}{' '}
            <span className="text-xs font-bold text-slate-500">/ha</span>
          </div>
          <div className="text-xs font-bold text-slate-600">
            {margenHaUsd >= 0 ? '+' : '-'}USD {Math.abs(margenHaUsd).toFixed(1)}/ha sobre 1.653 ha útiles
          </div>
        </div>
      </div>

      {/* TABLA ÚNICA Y LIMPIA DE RUBROS (4 COLUMNAS, CERO COLUMNAS VACÍAS) */}
      <div className="bg-white rounded-2xl border border-slate-200/90 shadow-[0_2px_12px_-3px_rgba(15,23,42,0.08)] overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-extrabold text-slate-950">
              Estructura de Costos por Rubro — Campaña {campanaEficiencia}
            </h3>
            <p className="text-xs text-slate-500">
              Desglose real del ejercicio en ARS y USD con participación porcentual.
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
                <th className="py-3 px-4 text-right">Total ARS</th>
                <th className="py-3 px-4 text-right">Total USD</th>
                <th className="py-3 px-5 text-right w-48">Participación (%)</th>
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
