import React, { useState, useMemo } from 'react';
import { Sparkles, Save, FileDown, RefreshCw, Trash2 } from 'lucide-react';
import { safeNum, safeDiv, resolveDolarVenta } from '../utils/valuationEngine.js';
import { callGeminiApi } from '../lib/geminiService.js';
import { exportarReporteEjecutivoEcoPDF } from '../utils/pdfTheme.js';
import FormattedNumberInput from './ui/FormattedNumberInput.jsx';

const STORAGE_KEY = 'san_jose_escenarios_simulador_v1';

const POLITICAS_RODEO = [
  { id: 'mantener', label: 'Mantener Stock Actual', factorStock: 1.0, factorVacas: 1.0 },
  { id: 'crecer', label: 'Crecer +10% Vientres', factorStock: 1.06, factorVacas: 1.1 },
  { id: 'achicar', label: 'Achicar -10% Carga', factorStock: 0.9, factorVacas: 0.9 },
];

export default function SimuladorEscenariosPanel({
  resumenFinanciero,
  totalCabezasActivas = 1996,
  vacasActivas = 978,
  totalHectareas = 2068.1,
  dolarRef = 1600,
  notify,
}) {
  const tc = resolveDolarVenta(dolarRef);
  const peActual = resumenFinanciero?.puntoEquilibrio || {};

  const baseGastoUsd = Math.max(Math.round(safeNum(resumenFinanciero?.gastoTotalUsd, 75516)), 1000);
  const baseIngresoUsd = Math.round(safeNum(resumenFinanciero?.ingresosVentasUsd, 0));
  const baseVentasCab = Math.round(safeNum(resumenFinanciero?.cabezasVendidas, 0));
  const basePrecioKgArs = peActual.precioNetoKgArs || peActual.precioPromedioMagArsKg || 6774;

  // Producción anual vendible real estimada (~terneros destetados no retenidos + refugo vacas ~15% ≈ 650 cab.)
  const prodVendibleAnual = Math.max(Math.round(vacasActivas * 0.665), 250);

  const [presetActivo, setPresetActivo] = useState('equilibrio');
  const [estructuraUsd, setEstructuraUsd] = useState(baseGastoUsd);
  const [cabezasVentaAnio, setCabezasVentaAnio] = useState(prodVendibleAnual);
  const [pesoMixKg, setPesoMixKg] = useState(200);
  const [precioNetoKgArs, setPrecioNetoKgArs] = useState(basePrecioKgArs);
  const [politicaRodeo, setPoliticaRodeo] = useState('mantener');

  const [loadingIa, setLoadingIa] = useState(false);
  const [dictamenIa, setDictamenIa] = useState(null);

  const [escenariosGuardados, setEscenariosGuardados] = useState(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });

  const cargaActual = Math.round(safeDiv(totalCabezasActivas, totalHectareas, 0) * 100) / 100;

  const presetLabels = {
    conservador: 'Conservador',
    equilibrio: 'Equilibrio',
    expansion: 'Expansión',
  };

  function aplicarPreset(tipo) {
    setPresetActivo(tipo);
    if (tipo === 'conservador') {
      setEstructuraUsd(Math.round(baseGastoUsd * 1.05));
      setCabezasVentaAnio(Math.round(prodVendibleAnual * 0.88));
      setPesoMixKg(190);
      setPrecioNetoKgArs(Math.round(basePrecioKgArs * 0.92));
      setPoliticaRodeo('achicar');
    } else if (tipo === 'equilibrio') {
      setEstructuraUsd(baseGastoUsd);
      setCabezasVentaAnio(prodVendibleAnual);
      setPesoMixKg(200);
      setPrecioNetoKgArs(basePrecioKgArs);
      setPoliticaRodeo('mantener');
    } else {
      setEstructuraUsd(Math.round(baseGastoUsd * 1.08));
      setCabezasVentaAnio(Math.round(prodVendibleAnual * 0.94));
      setPesoMixKg(215);
      setPrecioNetoKgArs(Math.round(basePrecioKgArs * 1.05));
      setPoliticaRodeo('crecer');
    }
    setDictamenIa(null);
  }

  const sim = useMemo(() => {
    const estUsd = Math.max(safeNum(estructuraUsd, 0), 0);
    const estArs = estUsd * tc;
    const cabVenta = Math.max(safeNum(cabezasVentaAnio, 0), 0);
    const peso = Math.max(safeNum(pesoMixKg, 0), 0);
    const precioKg = Math.max(safeNum(precioNetoKgArs, 0), 0);

    const valorAnimalArs = peso * precioKg;
    const ingresoAnualArs = cabVenta * valorAnimalArs;
    const ingresoAnualUsd = safeDiv(ingresoAnualArs, tc, 0);
    const margenAnualUsd = ingresoAnualUsd - estUsd;

    const cabezasEquilibrio =
      valorAnimalArs > 0 && estArs > 0 ? Math.ceil(safeDiv(estArs, valorAnimalArs, 0)) : 0;
    const cabezasLibres = cabVenta - cabezasEquilibrio;

    const pol = POLITICAS_RODEO.find((p) => p.id === politicaRodeo) || POLITICAS_RODEO[0];
    const stockResultante = Math.round(totalCabezasActivas * pol.factorStock);
    const vacasResultantes = Math.round(vacasActivas * pol.factorVacas);
    const cargaCabHa = Math.round(safeDiv(stockResultante, totalHectareas, 0) * 100) / 100;
    const evTotal = Math.round(vacasResultantes * 1.0 + Math.max(stockResultante - vacasResultantes, 0) * 0.55);
    const cargaEvHa = Math.round(safeDiv(evTotal, totalHectareas, 0) * 100) / 100;

    const estadoCarga =
      cargaCabHa > 1.1
        ? { label: 'Sobrecarga', cls: 'bg-rose-50 text-rose-700 border-rose-200' }
        : cargaCabHa > 1.0
        ? { label: 'Ajustada', cls: 'bg-amber-50 text-amber-800 border-amber-200' }
        : { label: 'Óptima', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' };

    return {
      estUsd,
      ingresoAnualUsd: Math.round(ingresoAnualUsd),
      margenAnualUsd: Math.round(margenAnualUsd),
      cabezasEquilibrio,
      cabezasLibres,
      stockResultante,
      vacasResultantes,
      cargaCabHa,
      cargaEvHa,
      estadoCarga,
      politicaLabel: pol.label,
    };
  }, [
    estructuraUsd,
    cabezasVentaAnio,
    pesoMixKg,
    precioNetoKgArs,
    politicaRodeo,
    tc,
    totalCabezasActivas,
    vacasActivas,
    totalHectareas,
  ]);

  async function handleEvaluarConIA() {
    setLoadingIa(true);
    try {
      const promptCompacto = [
        `ESCENARIO: ${presetLabels[presetActivo]} · Política: ${sim.politicaLabel}`,
        `HOY REAL: ${totalCabezasActivas} cab (${vacasActivas} vacas, ${cargaActual} cab/ha en ${Math.round(totalHectareas)} ha). Estructura USD ${baseGastoUsd}/año. Ventas acumuladas: ${baseVentasCab} cab (USD ${baseIngresoUsd}).`,
        `PROYECTADO: Estructura USD ${sim.estUsd}/año. Ventas ${cabezasVentaAnio} cab × ${pesoMixKg} kg a $${precioNetoKgArs}/kg = Ingreso USD ${sim.ingresoAnualUsd}/año. Margen USD ${sim.margenAnualUsd}/año. Equilibrio ${sim.cabezasEquilibrio} cab (${sim.cabezasLibres} cab libres). Stock resultante: ${sim.stockResultante} cab (${sim.cargaCabHa} cab/ha · ${sim.cargaEvHa} EV/ha · ${sim.estadoCarga.label}).`,
        `Respondé en español rioplatense en EXACTAMENTE 3 puntos concretos (1-2 líneas cada uno):`,
        `1. Caja y Punto de Equilibrio:`,
        `2. Pasto y Carga Animal:`,
        `3. Acción Concreta Recomendada:`,
      ].join('\n');

      const res = await callGeminiApi({
        prompt: promptCompacto,
        systemPrompt:
          'Sos asesor ganadero-financiero de Estancia San José (Las Flores, Bs. As.). Directo, numérico y sin relleno.',
        model: 'gemini-2.5-flash',
        temperature: 0.3,
        maxOutputTokens: 600,
        tools: null,
      });

      setDictamenIa(typeof res === 'string' ? res : res?.text || JSON.stringify(res));
    } catch (err) {
      notify?.(`No se pudo evaluar el plan con IA: ${err?.message || err}`, 'error');
    } finally {
      setLoadingIa(false);
    }
  }

  function handleGuardarEscenario() {
    const nuevo = {
      id: `esc_${Date.now()}`,
      nombre: `${presetLabels[presetActivo]} (${sim.politicaLabel.split(' ')[0]})`,
      estructuraUsd: sim.estUsd,
      cabezasVentaAnio: safeNum(cabezasVentaAnio, 0),
      pesoMixKg: safeNum(pesoMixKg, 200),
      precioNetoKgArs: safeNum(precioNetoKgArs, 0),
      politicaRodeo,
      margenAnualUsd: sim.margenAnualUsd,
      cabezasEquilibrio: sim.cabezasEquilibrio,
      cargaCabHa: sim.cargaCabHa,
    };
    setEscenariosGuardados((prev) => {
      const next = [nuevo, ...prev].slice(0, 6);
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
    notify?.(`Plan "${nuevo.nombre}" guardado.`, 'success');
  }

  async function handleExportarPDF() {
    await exportarReporteEjecutivoEcoPDF({
      title: `PLANIFICADOR DE ESCENARIOS — ${presetLabels[presetActivo].toUpperCase()}`,
      subtitle: `Establecimiento San José · Política: ${sim.politicaLabel} · Dólar Ref: $${tc.toLocaleString('es-AR')}`,
      kpis: [
        {
          label: 'Margen Neto Anual',
          value: `${sim.margenAnualUsd >= 0 ? '+' : '-'}USD ${Math.abs(sim.margenAnualUsd).toLocaleString('es-AR')}`,
          sub: `Ingreso USD ${sim.ingresoAnualUsd.toLocaleString('es-AR')} vs Est. USD ${sim.estUsd.toLocaleString('es-AR')}`,
        },
        {
          label: 'Punto de Equilibrio',
          value: `${sim.cabezasEquilibrio} cab.`,
          sub: `${sim.cabezasLibres >= 0 ? `+${sim.cabezasLibres} cab. libres` : `Faltan ${Math.abs(sim.cabezasLibres)} cab.`}`,
        },
        {
          label: 'Carga Resultante',
          value: `${sim.cargaCabHa} cab/ha`,
          sub: `${sim.cargaEvHa} EV/ha · ${sim.stockResultante.toLocaleString('es-AR')} cab. (${sim.estadoCarga.label})`,
        },
      ],
      columns: [
        { header: 'Indicador', width: 70, align: 'left' },
        { header: 'Hoy (Real)', width: 56, align: 'right' },
        { header: 'Escenario Proyectado', width: 56, align: 'right' },
      ],
      rows: [
        ['Estructura Anual (USD)', `USD ${baseGastoUsd.toLocaleString('es-AR')}`, `USD ${sim.estUsd.toLocaleString('es-AR')}`],
        ['Ingresos Ventas (USD)', `USD ${baseIngresoUsd.toLocaleString('es-AR')}`, `USD ${sim.ingresoAnualUsd.toLocaleString('es-AR')}`],
        ['Ventas Anuales (cabezas)', `${baseVentasCab.toLocaleString('es-AR')} cab.`, `${safeNum(cabezasVentaAnio, 0).toLocaleString('es-AR')} cab.`],
        ['Stock Total (cabezas)', `${totalCabezasActivas.toLocaleString('es-AR')} cab.`, `${sim.stockResultante.toLocaleString('es-AR')} cab.`],
        ['Carga Animal (cab/ha)', `${cargaActual} cab/ha`, `${sim.cargaCabHa} cab/ha (${sim.cargaEvHa} EV/ha)`],
      ],
      notify,
    });
  }

  const maxUsdBar = Math.max(baseIngresoUsd, baseGastoUsd, sim.ingresoAnualUsd, sim.estUsd, 1);
  const maxVentasBar = Math.max(baseVentasCab, safeNum(cabezasVentaAnio, 0), 1);
  const maxCargaBar = Math.max(cargaActual, sim.cargaCabHa, 1.3);

  return (
    <div className="space-y-5">
      {/* SPLIT-VIEW 2 COLUMNAS: PANEL OSCURO (5) + TABLERO BLANCO (7) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* COLUMNA IZQUIERDA (5 cols): Panel de Control Oscuro */}
        <div className="lg:col-span-5 bg-slate-900 text-white rounded-2xl p-6 space-y-5 shadow-md">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-widest text-emerald-400">
                Planificador de Escenarios
              </span>
              <span className="text-[11px] text-slate-400 tabular-nums">
                {totalHectareas.toLocaleString('es-AR', { maximumFractionDigits: 1 })} ha
              </span>
            </div>

            {/* 3 Botones Rápidos */}
            <div className="grid grid-cols-3 gap-1.5">
              {(['conservador', 'equilibrio', 'expansion']).map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => aplicarPreset(p)}
                  className={`py-1.5 px-2 rounded-xl text-xs font-bold border transition cursor-pointer ${
                    presetActivo === p
                      ? 'bg-emerald-500 text-slate-950 border-emerald-400'
                      : 'bg-slate-800 text-slate-200 border-slate-700 hover:bg-slate-700'
                  }`}
                >
                  {presetLabels[p]}
                </button>
              ))}
            </div>
          </div>

          {/* 4 Inputs limpios con FormattedNumberInput (puntos de miles) */}
          <div className="space-y-3.5">
            <div>
              <div className="flex items-center justify-between text-xs mb-1">
                <label className="font-semibold text-slate-200">1. Estructura Anual Estimada (USD)</label>
                <span className="text-[11px] text-slate-400 tabular-nums">
                  Hoy: {baseGastoUsd.toLocaleString('es-AR')}
                </span>
              </div>
              <FormattedNumberInput
                value={estructuraUsd}
                onChange={(val) => setEstructuraUsd(val)}
                allowDecimals={false}
                className="w-full px-3.5 py-2 rounded-xl bg-slate-800 border border-slate-700 text-white text-sm font-bold tabular-nums focus:outline-none focus:border-emerald-400"
              />
            </div>

            <div>
              <div className="flex items-center justify-between text-xs mb-1">
                <label className="font-semibold text-slate-200">2. Cabezas a Vender en el Año</label>
                <span className="text-[11px] text-emerald-400 tabular-nums">
                  Prod. anual: ~{prodVendibleAnual.toLocaleString('es-AR')} cab.
                </span>
              </div>
              <FormattedNumberInput
                value={cabezasVentaAnio}
                onChange={(val) => setCabezasVentaAnio(val)}
                allowDecimals={false}
                className="w-full px-3.5 py-2 rounded-xl bg-slate-800 border border-slate-700 text-white text-sm font-bold tabular-nums focus:outline-none focus:border-emerald-400"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-200 mb-1">
                  3. Peso Mix (kg/cab)
                </label>
                <FormattedNumberInput
                  value={pesoMixKg}
                  onChange={(val) => setPesoMixKg(val)}
                  allowDecimals={false}
                  className="w-full px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-white text-sm font-bold tabular-nums focus:outline-none focus:border-emerald-400"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-200 mb-1">
                  4. Precio Neto ($/kg)
                </label>
                <FormattedNumberInput
                  value={precioNetoKgArs}
                  onChange={(val) => setPrecioNetoKgArs(val)}
                  allowDecimals={false}
                  className="w-full px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-white text-sm font-bold tabular-nums focus:outline-none focus:border-emerald-400"
                />
              </div>
            </div>

            {/* Selector simple de Política de Rodeo */}
            <div>
              <label className="block text-xs font-semibold text-slate-200 mb-1.5">
                Política de Rodeo
              </label>
              <div className="space-y-1.5">
                {POLITICAS_RODEO.map((pol) => (
                  <button
                    key={pol.id}
                    type="button"
                    onClick={() => setPoliticaRodeo(pol.id)}
                    className={`w-full px-3 py-2 rounded-xl text-xs font-semibold text-left border transition cursor-pointer flex items-center justify-between ${
                      politicaRodeo === pol.id
                        ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/60'
                        : 'bg-slate-800/80 text-slate-300 border-slate-700 hover:bg-slate-800'
                    }`}
                  >
                    <span>
                      {pol.id === 'mantener'
                        ? `Mantener Stock Actual (${totalCabezasActivas.toLocaleString('es-AR')} cab.)`
                        : pol.label}
                    </span>
                    <span className="text-[11px] tabular-nums opacity-80">
                      {Math.round(totalCabezasActivas * pol.factorStock).toLocaleString('es-AR')} cab.
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Botón Protagonista IA + Guardar y PDF */}
          <div className="pt-1 space-y-2.5">
            <button
              type="button"
              onClick={handleEvaluarConIA}
              disabled={loadingIa}
              className="bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold w-full py-2.5 rounded-xl text-sm flex items-center justify-center gap-2 transition cursor-pointer disabled:opacity-50"
            >
              {loadingIa ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
              <span>{loadingIa ? 'Evaluando plan...' : 'Evaluar Plan con IA'}</span>
            </button>

            <div className="flex items-center justify-center gap-5 text-xs text-slate-400 pt-1">
              <button
                type="button"
                onClick={handleGuardarEscenario}
                className="inline-flex items-center gap-1 hover:text-white transition cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                Guardar
              </button>
              <span className="text-slate-700">·</span>
              <button
                type="button"
                onClick={handleExportarPDF}
                className="inline-flex items-center gap-1 hover:text-white transition cursor-pointer"
              >
                <FileDown className="w-3.5 h-3.5" />
                PDF
              </button>
            </div>
          </div>
        </div>

        {/* COLUMNA DERECHA (7 cols): Tablero Blanco */}
        <div className="lg:col-span-7 space-y-4">
          <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-6">
            {/* 3 BIG NUMBERS CON DIVISORES VERTICALES */}
            <div className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-slate-200">
              <div className="pb-4 sm:pb-0 sm:pr-5">
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Margen Neto Anual
                </div>
                <div
                  className={`text-2xl font-black mt-1 tabular-nums tracking-tight ${
                    sim.margenAnualUsd >= 0 ? 'text-emerald-700' : 'text-rose-700'
                  }`}
                >
                  {sim.margenAnualUsd >= 0 ? '+' : '-'}USD{' '}
                  {Math.abs(sim.margenAnualUsd).toLocaleString('es-AR')}
                </div>
                <div className="text-xs font-semibold text-slate-600 mt-0.5 tabular-nums">
                  Estructura: USD {sim.estUsd.toLocaleString('es-AR')}
                </div>
              </div>

              <div className="py-4 sm:py-0 sm:px-5">
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Punto de Equilibrio
                </div>
                <div className="text-2xl font-black text-slate-950 mt-1 tabular-nums tracking-tight">
                  {sim.cabezasEquilibrio.toLocaleString('es-AR')} cab.
                </div>
                <div
                  className={`text-xs font-semibold mt-0.5 tabular-nums ${
                    sim.cabezasLibres >= 0 ? 'text-emerald-700' : 'text-amber-700'
                  }`}
                >
                  {sim.cabezasLibres >= 0
                    ? `${sim.cabezasLibres.toLocaleString('es-AR')} cab. libres de margen`
                    : `Faltan ${Math.abs(sim.cabezasLibres).toLocaleString('es-AR')} cab.`}
                </div>
              </div>

              <div className="pt-4 sm:pt-0 sm:pl-5">
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    Carga Resultante
                  </span>
                  <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${sim.estadoCarga.cls}`}>
                    {sim.estadoCarga.label}
                  </span>
                </div>
                <div className="text-2xl font-black text-slate-950 mt-1 tabular-nums tracking-tight">
                  {sim.cargaCabHa.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}{' '}
                  <span className="text-xs font-bold text-slate-600">cab/ha</span>
                </div>
                <div className="text-xs font-semibold text-slate-600 mt-0.5 tabular-nums">
                  {sim.cargaEvHa.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} EV/ha ·{' '}
                  {sim.stockResultante.toLocaleString('es-AR')} cab.
                </div>
              </div>
            </div>

            {/* COMPARACIÓN VISUAL EN BARRAS HORIZONTALES: HOY REAL vs ESCENARIO PROYECTADO */}
            <div className="pt-5 border-t border-slate-100 space-y-4">
              <div className="flex items-center justify-between text-xs">
                <span className="font-extrabold text-slate-900">Hoy Real vs. Escenario Proyectado</span>
                <div className="flex items-center gap-3 text-[11px] font-semibold text-slate-600">
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2.5 h-2.5 rounded-sm bg-slate-300" />
                    Hoy Real
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2.5 h-2.5 rounded-sm bg-emerald-600" />
                    Escenario Proyectado
                  </span>
                </div>
              </div>

              {/* Barra 1: Ingresos vs Estructura (USD) */}
              <div className="space-y-1.5 text-xs tabular-nums">
                <div className="flex justify-between font-semibold text-slate-700">
                  <span>Ingresos vs. Estructura (USD)</span>
                  <span>
                    Est. USD {sim.estUsd.toLocaleString('es-AR')} · Ing.{' '}
                    <strong className="text-emerald-700">USD {sim.ingresoAnualUsd.toLocaleString('es-AR')}</strong>
                  </span>
                </div>
                <div className="space-y-1">
                  <div className="h-2.5 rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className="h-full bg-slate-400 rounded-full"
                      style={{ width: `${Math.min(100, (sim.estUsd / maxUsdBar) * 100)}%` }}
                    />
                  </div>
                  <div className="h-2.5 rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className="h-full bg-emerald-600 rounded-full transition-all"
                      style={{ width: `${Math.min(100, (sim.ingresoAnualUsd / maxUsdBar) * 100)}%` }}
                    />
                  </div>
                </div>
              </div>

              {/* Barra 2: Ventas (cabezas) */}
              <div className="space-y-1.5 text-xs tabular-nums">
                <div className="flex justify-between font-semibold text-slate-700">
                  <span>Ventas (cabezas)</span>
                  <span>
                    Hoy {baseVentasCab.toLocaleString('es-AR')} cab. →{' '}
                    <strong className="text-slate-950">{safeNum(cabezasVentaAnio, 0).toLocaleString('es-AR')} cab.</strong>
                  </span>
                </div>
                <div className="space-y-1">
                  <div className="h-2.5 rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className="h-full bg-slate-300 rounded-full"
                      style={{ width: `${Math.min(100, (baseVentasCab / maxVentasBar) * 100)}%` }}
                    />
                  </div>
                  <div className="h-2.5 rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className="h-full bg-sky-600 rounded-full transition-all"
                      style={{ width: `${Math.min(100, (safeNum(cabezasVentaAnio, 0) / maxVentasBar) * 100)}%` }}
                    />
                  </div>
                </div>
              </div>

              {/* Barra 3: Carga Animal (cab/ha) */}
              <div className="space-y-1.5 text-xs tabular-nums">
                <div className="flex justify-between font-semibold text-slate-700">
                  <span>Carga Animal (cab/ha)</span>
                  <span>
                    Hoy {cargaActual.toLocaleString('es-AR', { minimumFractionDigits: 2 })} →{' '}
                    <strong className="text-slate-950">
                      {sim.cargaCabHa.toLocaleString('es-AR', { minimumFractionDigits: 2 })} cab/ha
                    </strong>
                  </span>
                </div>
                <div className="space-y-1">
                  <div className="h-2.5 rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className="h-full bg-slate-300 rounded-full"
                      style={{ width: `${Math.min(100, (cargaActual / maxCargaBar) * 100)}%` }}
                    />
                  </div>
                  <div className="h-2.5 rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all ${
                        sim.cargaCabHa > 1.1
                          ? 'bg-rose-500'
                          : sim.cargaCabHa > 1.0
                          ? 'bg-amber-500'
                          : 'bg-emerald-600'
                      }`}
                      style={{ width: `${Math.min(100, (sim.cargaCabHa / maxCargaBar) * 100)}%` }}
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* DICTAMEN IA LIMPIO */}
          {dictamenIa && (
            <div className="border-l-4 border-l-emerald-600 bg-slate-50 p-4 rounded-r-xl space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-extrabold text-slate-950 flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-emerald-700" />
                  Dictamen Estratégico IA — {presetLabels[presetActivo]}
                </span>
                <span className="text-[10px] font-semibold text-slate-500">Gemini 2.5 Flash</span>
              </div>
              <div className="text-xs text-slate-800 whitespace-pre-line leading-relaxed">
                {dictamenIa}
              </div>
            </div>
          )}

          {/* ESCENARIOS GUARDADOS COMPACTOS */}
          {escenariosGuardados.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-bold text-slate-500">Guardados:</span>
              {escenariosGuardados.map((esc) => (
                <div
                  key={esc.id}
                  onClick={() => {
                    setEstructuraUsd(esc.estructuraUsd);
                    setCabezasVentaAnio(esc.cabezasVentaAnio);
                    setPesoMixKg(esc.pesoMixKg);
                    setPrecioNetoKgArs(esc.precioNetoKgArs);
                    setPoliticaRodeo(esc.politicaRodeo || 'mantener');
                    setDictamenIa(null);
                  }}
                  className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white border border-slate-200 hover:border-emerald-600 text-xs font-semibold text-slate-800 cursor-pointer transition"
                >
                  <span>{esc.nombre}</span>
                  <span className="text-[11px] text-emerald-700 font-bold tabular-nums">
                    {esc.margenAnualUsd >= 0 ? '+' : '-'}USD {Math.abs(esc.margenAnualUsd).toLocaleString('es-AR')}
                  </span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setEscenariosGuardados((prev) => {
                        const next = prev.filter((x) => x.id !== esc.id);
                        try {
                          localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
                        } catch {
                          // ignore
                        }
                        return next;
                      });
                    }}
                    className="text-slate-400 hover:text-rose-600 cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
