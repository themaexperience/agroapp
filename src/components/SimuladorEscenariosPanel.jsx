import React, { useState, useMemo } from 'react';
import {
  Sparkles,
  Save,
  FileDown,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { safeNum, safeDiv, resolveDolarVenta } from '../utils/valuationEngine.js';
import { callGeminiApi } from '../lib/geminiService.js';
import { exportarReporteEjecutivoEcoPDF } from '../utils/pdfTheme.js';

const STORAGE_KEY = 'san_jose_escenarios_simulador_v1';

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

  const baseGastoUsd = Math.max(Math.round(safeNum(resumenFinanciero?.gastoTotalUsd, 75000)), 1000);
  const baseIngresoUsd = Math.round(safeNum(resumenFinanciero?.ingresosVentasUsd, 0));
  const baseMargenUsd = baseIngresoUsd - baseGastoUsd;
  const basePesoKg =
    peActual.usaVentasReales && peActual.pesoPromedioVentaKg > 0
      ? peActual.pesoPromedioVentaKg
      : 200;
  const basePrecioKgArs = peActual.precioNetoKgArs || peActual.precioPromedioMagArsKg || 4700;

  // Extracción biológica equilibrada por defecto (~terneros no retenidos + refugo 15%)
  const defaultDestete = 82;
  const defaultRetencion = 20;
  const defaultExtraccionEquilibrio = Math.max(
    Math.round(vacasActivas * (defaultDestete / 100) * (1 - 0.5 * (defaultRetencion / 100)) + vacasActivas * 0.15),
    150
  );

  const [presetActivo, setPresetActivo] = useState('equilibrio'); // 'conservador' | 'equilibrio' | 'crecimiento'
  const [horizonte, setHorizonte] = useState('3a'); // '1a' | '3a'
  const [estructuraUsd, setEstructuraUsd] = useState(baseGastoUsd);
  const [cabezasVentaAnio, setCabezasVentaAnio] = useState(defaultExtraccionEquilibrio);
  const [pesoMixKg, setPesoMixKg] = useState(basePesoKg);
  const [precioNetoKgArs, setPrecioNetoKgArs] = useState(basePrecioKgArs);
  const [pctDestete, setPctDestete] = useState(defaultDestete);
  const [pctRetencion, setPctRetencion] = useState(defaultRetencion);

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
    equilibrio: 'Equilibrio Actual',
    crecimiento: 'Crecimiento',
  };

  function aplicarPreset(tipo) {
    setPresetActivo(tipo);
    if (tipo === 'conservador') {
      setEstructuraUsd(Math.round(baseGastoUsd * 1.05));
      setCabezasVentaAnio(Math.round(defaultExtraccionEquilibrio * 0.92));
      setPesoMixKg(190);
      setPrecioNetoKgArs(Math.round(basePrecioKgArs * 0.92));
      setPctDestete(78);
      setPctRetencion(15);
    } else if (tipo === 'equilibrio') {
      setEstructuraUsd(baseGastoUsd);
      setCabezasVentaAnio(defaultExtraccionEquilibrio);
      setPesoMixKg(basePesoKg);
      setPrecioNetoKgArs(basePrecioKgArs);
      setPctDestete(82);
      setPctRetencion(20);
    } else {
      setEstructuraUsd(Math.round(baseGastoUsd * 1.08));
      setCabezasVentaAnio(Math.round(defaultExtraccionEquilibrio * 0.85));
      setPesoMixKg(215);
      setPrecioNetoKgArs(Math.round(basePrecioKgArs * 1.05));
      setPctDestete(85);
      setPctRetencion(35);
      setHorizonte('3a');
    }
    setDictamenIa(null);
  }

  // Balance ganadero anual paso a paso (Año 1, Año 2, Año 3)
  const sim = useMemo(() => {
    const estUsd = Math.max(safeNum(estructuraUsd, 0), 0);
    const estArs = estUsd * tc;
    const cabVenta = Math.max(safeNum(cabezasVentaAnio, 0), 0);
    const peso = Math.max(safeNum(pesoMixKg, 0), 0);
    const precioKg = Math.max(safeNum(precioNetoKgArs, 0), 0);
    const destete = Math.min(Math.max(safeNum(pctDestete, 82), 40), 100) / 100;
    const retencion = Math.min(Math.max(safeNum(pctRetencion, 20), 0), 60) / 100;

    const valorAnimalArs = peso * precioKg;
    const ingresoAnualArs = cabVenta * valorAnimalArs;
    const ingresoAnualUsd = safeDiv(ingresoAnualArs, tc, 0);
    const margenAnualUsd = ingresoAnualUsd - estUsd;

    const cabezasEquilibrio =
      valorAnimalArs > 0 && estArs > 0 ? Math.ceil(safeDiv(estArs, valorAnimalArs, 0)) : 0;
    const cabezasLibres = cabVenta - cabezasEquilibrio;

    const anios = [];
    let stockInicio = totalCabezasActivas;
    let vacasInicio = vacasActivas > 0 ? vacasActivas : Math.round(totalCabezasActivas * 0.49);

    for (let y = 1; y <= 3; y++) {
      const ternerosLogrados = Math.round(vacasInicio * destete);
      const ternerasRetenidas = Math.round(ternerosLogrados * 0.5 * retencion);
      const vacasRefugo = Math.round(vacasInicio * 0.15);
      const disponibleVenta = Math.max(0, ternerosLogrados - ternerasRetenidas + vacasRefugo);
      const mortandad = Math.round(stockInicio * 0.02);
      const stockCierre = Math.max(100, Math.round(stockInicio + ternerosLogrados - cabVenta - mortandad));
      const vacasCierre = Math.max(
        100,
        Math.round(vacasInicio + ternerasRetenidas - vacasRefugo - Math.round(vacasInicio * 0.02))
      );
      const cargaCabHa = Math.round(safeDiv(stockCierre, totalHectareas, 0) * 100) / 100;

      anios.push({
        anio: y,
        ternerosLogrados,
        disponibleVenta,
        stockCierre,
        vacasCierre,
        ventas: cabVenta,
        margenUsd: Math.round(margenAnualUsd),
        cargaCabHa,
      });

      stockInicio = stockCierre;
      vacasInicio = vacasCierre;
    }

    const finalAnio = horizonte === '3a' ? anios[2] : anios[0];
    const estadoCarga =
      finalAnio.cargaCabHa > 1.15
        ? { label: 'Sobrecarga', cls: 'bg-rose-50 text-rose-700 border-rose-200' }
        : finalAnio.cargaCabHa > 1.0
        ? { label: 'Ajustada', cls: 'bg-amber-50 text-amber-800 border-amber-200' }
        : { label: 'Óptima', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' };

    const deltaMargenUsd = Math.round(margenAnualUsd - baseMargenUsd);

    return {
      estUsd,
      ingresoAnualUsd: Math.round(ingresoAnualUsd),
      margenAnualUsd: Math.round(margenAnualUsd),
      deltaMargenUsd,
      cabezasEquilibrio,
      cabezasLibres,
      disponibleVentaAnio1: anios[0]?.disponibleVenta || 0,
      anios,
      finalAnio,
      estadoCarga,
    };
  }, [
    estructuraUsd,
    cabezasVentaAnio,
    pesoMixKg,
    precioNetoKgArs,
    pctDestete,
    pctRetencion,
    tc,
    totalCabezasActivas,
    vacasActivas,
    totalHectareas,
    horizonte,
    baseMargenUsd,
  ]);

  async function handleEvaluarConIA() {
    setLoadingIa(true);
    try {
      const promptCompacto = [
        `HORIZONTE: ${horizonte === '3a' ? '3 Años' : '1 Año'} (${presetLabels[presetActivo]})`,
        `HOY: ${totalCabezasActivas} cab (${vacasActivas} vacas, ${cargaActual} cab/ha en ${Math.round(totalHectareas)} ha). Estructura USD ${baseGastoUsd}/año. Ingreso actual USD ${baseIngresoUsd}.`,
        `PLAN: Estructura USD ${sim.estUsd}/año. Ventas ${cabezasVentaAnio} cab/año × ${pesoMixKg} kg a $${precioNetoKgArs}/kg = Ingreso USD ${sim.ingresoAnualUsd}/año. Margen USD ${sim.margenAnualUsd}/año. Equilibrio ${sim.cabezasEquilibrio} cab (${sim.cabezasLibres} libres). Destete ${pctDestete}%, Retención ${pctRetencion}%. Stock cierre ${horizonte === '3a' ? 'Año 3' : 'Año 1'}: ${sim.finalAnio.stockCierre} cab (${sim.finalAnio.cargaCabHa} cab/ha — ${sim.estadoCarga.label}).`,
        `Respondé en español rioplatense en EXACTAMENTE 3 viñetas cortas (1-2 líneas cada una):`,
        `• Caja y Equilibrio:`,
        `• Pasto y Carga:`,
        `• Acción Recomendada:`,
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
      nombre: `${presetLabels[presetActivo]} (${horizonte === '3a' ? '3A' : '1A'})`,
      horizonte,
      estructuraUsd: sim.estUsd,
      cabezasVentaAnio: safeNum(cabezasVentaAnio, 0),
      pesoMixKg: safeNum(pesoMixKg, 200),
      precioNetoKgArs: safeNum(precioNetoKgArs, 0),
      pctDestete: safeNum(pctDestete, 82),
      pctRetencion: safeNum(pctRetencion, 20),
      margenAnualUsd: sim.margenAnualUsd,
      cabezasEquilibrio: sim.cabezasEquilibrio,
      cargaFinal: sim.finalAnio.cargaCabHa,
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
      title: `PLANIFICACIÓN & ESCENARIOS — ${presetLabels[presetActivo].toUpperCase()}`,
      subtitle: `Establecimiento San José · Horizonte: ${horizonte === '3a' ? '3 Años' : '1 Año'} · Dólar Ref: $${tc.toLocaleString('es-AR')}`,
      kpis: [
        {
          label: 'Margen Neto Proy.',
          value: `${sim.margenAnualUsd >= 0 ? '+' : '-'}USD ${Math.abs(sim.margenAnualUsd).toLocaleString('es-AR')}`,
          sub: `Ingreso USD ${sim.ingresoAnualUsd.toLocaleString('es-AR')} vs Est. USD ${sim.estUsd.toLocaleString('es-AR')}`,
        },
        {
          label: 'Equilibrio Estructura',
          value: `${sim.cabezasEquilibrio} cab.`,
          sub: `${sim.cabezasLibres >= 0 ? `+${sim.cabezasLibres} cab. libres` : `Faltan ${Math.abs(sim.cabezasLibres)} cab.`}`,
        },
        {
          label: 'Carga Final Campo',
          value: `${sim.finalAnio.cargaCabHa} cab/ha`,
          sub: `${sim.finalAnio.stockCierre.toLocaleString('es-AR')} cab. (${sim.estadoCarga.label})`,
        },
      ],
      columns: [
        { header: 'Período', width: 26, align: 'left' },
        { header: 'Stock Cierre', width: 36, align: 'right' },
        { header: 'Ventas (cab)', width: 32, align: 'right' },
        { header: 'Margen USD', width: 44, align: 'right' },
        { header: 'Carga (cab/ha)', width: 44, align: 'right' },
      ],
      rows: sim.anios.map((a) => [
        `Año ${a.anio}`,
        `${a.stockCierre.toLocaleString('es-AR')} cab.`,
        `${a.ventas.toLocaleString('es-AR')}`,
        `${a.margenUsd >= 0 ? '+' : '-'}USD ${Math.abs(a.margenUsd).toLocaleString('es-AR')}`,
        `${a.cargaCabHa} cab/ha`,
      ]),
      notify,
    });
  }

  // Escalas para barras comparativas Hoy vs Proyectado
  const maxUsdBar = Math.max(baseIngresoUsd, baseGastoUsd, sim.ingresoAnualUsd, sim.estUsd, 1);
  const maxStockBar = Math.max(totalCabezasActivas, sim.finalAnio.stockCierre, 1);
  const maxCargaBar = Math.max(cargaActual, sim.finalAnio.cargaCabHa, 1.3);

  return (
    <div className="space-y-5">
      {/* HEADER LIMPIO EN 1 LÍNEA */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <h3 className="text-lg font-black text-slate-950 tracking-tight">
            Planificación & Escenarios
          </h3>
          <div className="inline-flex items-center gap-1.5">
            {(['conservador', 'equilibrio', 'crecimiento']).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => aplicarPreset(p)}
                className={`px-3 py-1 rounded-full text-xs font-bold border transition cursor-pointer ${
                  presetActivo === p
                    ? 'bg-emerald-900 text-white border-emerald-950'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                }`}
              >
                {presetLabels[p]}
              </button>
            ))}
          </div>
        </div>

        <div className="inline-flex rounded-xl bg-white p-1 border border-slate-200">
          <button
            type="button"
            onClick={() => setHorizonte('1a')}
            className={`px-3 py-1 rounded-lg text-xs font-bold transition cursor-pointer ${
              horizonte === '1a' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-950'
            }`}
          >
            1 Año
          </button>
          <button
            type="button"
            onClick={() => setHorizonte('3a')}
            className={`px-3 py-1 rounded-lg text-xs font-bold transition cursor-pointer ${
              horizonte === '3a' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-950'
            }`}
          >
            3 Años
          </button>
        </div>
      </div>

      {/* SPLIT-VIEW 2 COLUMNAS: PANEL OSCURO (5) + COMPARACIÓN BLANCA (7) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* COLUMNA IZQUIERDA (5 cols): Panel de Control Oscuro */}
        <div className="lg:col-span-5 bg-slate-900 text-white rounded-2xl p-6 space-y-5 shadow-md">
          <div>
            <span className="text-[10px] font-bold uppercase tracking-widest text-emerald-400">
              Parámetros del Plan
            </span>
            <p className="text-xs text-slate-400 mt-0.5">
              Base real: {totalCabezasActivas.toLocaleString('es-AR')} cab. ({vacasActivas} vacas) · {totalHectareas.toLocaleString('es-AR', { maximumFractionDigits: 1 })} ha
            </p>
          </div>

          <div className="space-y-3.5">
            <div>
              <div className="flex items-center justify-between text-xs mb-1">
                <label className="font-semibold text-slate-200">1. Estructura Anual (USD)</label>
                <span className="text-[11px] text-slate-400 tabular-nums">
                  Hoy: USD {baseGastoUsd.toLocaleString('es-AR')}
                </span>
              </div>
              <input
                type="number"
                min="1000"
                step="1000"
                value={estructuraUsd}
                onChange={(e) => setEstructuraUsd(e.target.value)}
                className="w-full px-3.5 py-2 rounded-xl bg-slate-800 border border-slate-700 text-white text-sm font-bold tabular-nums focus:outline-none focus:border-emerald-400"
              />
            </div>

            <div>
              <div className="flex items-center justify-between text-xs mb-1">
                <label className="font-semibold text-slate-200">2. Cabezas a Vender / Año</label>
                <span className="text-[11px] text-emerald-400 tabular-nums">
                  Disp. biológica: ~{sim.disponibleVentaAnio1} cab.
                </span>
              </div>
              <input
                type="number"
                min="0"
                max="2000"
                step="10"
                value={cabezasVentaAnio}
                onChange={(e) => setCabezasVentaAnio(e.target.value)}
                className="w-full px-3.5 py-2 rounded-xl bg-slate-800 border border-slate-700 text-white text-sm font-bold tabular-nums focus:outline-none focus:border-emerald-400"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-200 mb-1">
                  3. Peso Mix (kg)
                </label>
                <input
                  type="number"
                  min="100"
                  max="600"
                  step="5"
                  value={pesoMixKg}
                  onChange={(e) => setPesoMixKg(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-white text-sm font-bold tabular-nums focus:outline-none focus:border-emerald-400"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-200 mb-1">
                  4. Precio Neto ($/kg)
                </label>
                <input
                  type="number"
                  min="500"
                  step="100"
                  value={precioNetoKgArs}
                  onChange={(e) => setPrecioNetoKgArs(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-white text-sm font-bold tabular-nums focus:outline-none focus:border-emerald-400"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-200 mb-1">
                  5a. % Destete
                </label>
                <input
                  type="number"
                  min="40"
                  max="100"
                  step="1"
                  value={pctDestete}
                  onChange={(e) => setPctDestete(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-white text-sm font-bold tabular-nums focus:outline-none focus:border-emerald-400"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-200 mb-1">
                  5b. % Retención Terneras
                </label>
                <input
                  type="number"
                  min="0"
                  max="60"
                  step="5"
                  value={pctRetencion}
                  onChange={(e) => setPctRetencion(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-white text-sm font-bold tabular-nums focus:outline-none focus:border-emerald-400"
                />
              </div>
            </div>
          </div>

          {/* Botón Protagonista IA + Links discretos */}
          <div className="pt-2 space-y-2.5">
            <button
              type="button"
              onClick={handleEvaluarConIA}
              disabled={loadingIa}
              className="bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold w-full py-2.5 rounded-xl text-sm flex items-center justify-center gap-2 transition cursor-pointer disabled:opacity-50"
            >
              {loadingIa ? (
                <RefreshCw className="w-4 h-4 animate-spin" />
              ) : (
                <Sparkles className="w-4 h-4" />
              )}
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

        {/* COLUMNA DERECHA (7 cols): Tarjeta Blanca Comparativa */}
        <div className="lg:col-span-7 space-y-4">
          <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-6">
            {/* 3 BIG NUMBERS CON DIVISORES VERTICALES (Cero cajas anidadas) */}
            <div className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-slate-200">
              <div className="pb-4 sm:pb-0 sm:pr-5">
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Margen Neto Proyectado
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
                  vs. hoy: {sim.deltaMargenUsd >= 0 ? '+' : '-'}USD{' '}
                  {Math.abs(sim.deltaMargenUsd).toLocaleString('es-AR')}
                </div>
              </div>

              <div className="py-4 sm:py-0 sm:px-5">
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Equilibrio Estructura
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
                    ? `${sim.cabezasLibres} cab. libres de ganancia`
                    : `Faltan ${Math.abs(sim.cabezasLibres)} cab.`}
                </div>
              </div>

              <div className="pt-4 sm:pt-0 sm:pl-5">
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    Carga Final ({horizonte === '3a' ? 'Año 3' : 'Año 1'})
                  </span>
                  <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${sim.estadoCarga.cls}`}>
                    {sim.estadoCarga.label}
                  </span>
                </div>
                <div className="text-2xl font-black text-slate-950 mt-1 tabular-nums tracking-tight">
                  {sim.finalAnio.cargaCabHa} <span className="text-xs font-bold text-slate-600">cab/ha</span>
                </div>
                <div className="text-xs font-semibold text-slate-600 mt-0.5 tabular-nums">
                  {sim.finalAnio.stockCierre.toLocaleString('es-AR')} cab. cierre
                </div>
              </div>
            </div>

            {/* BARRAS COMPARATIVAS: HOY (REAL) vs PROYECTADO */}
            <div className="pt-5 border-t border-slate-100 space-y-4">
              <div className="flex items-center justify-between text-xs">
                <span className="font-extrabold text-slate-900">Comparación Visual: Hoy vs. Proyectado</span>
                <div className="flex items-center gap-3 text-[11px] font-semibold text-slate-600">
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2.5 h-2.5 rounded-sm bg-slate-300" />
                    Hoy (Real)
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2.5 h-2.5 rounded-sm bg-emerald-600" />
                    Proyectado ({horizonte === '3a' ? 'Año 3' : 'Año 1'})
                  </span>
                </div>
              </div>

              {/* Barra 1: Ingresos vs Estructura */}
              <div className="space-y-1.5 text-xs tabular-nums">
                <div className="flex justify-between font-semibold text-slate-700">
                  <span>Ingresos Anuales (USD)</span>
                  <span>
                    Hoy USD {baseIngresoUsd.toLocaleString('es-AR')} →{' '}
                    <strong className="text-emerald-700">USD {sim.ingresoAnualUsd.toLocaleString('es-AR')}</strong>
                  </span>
                </div>
                <div className="space-y-1">
                  <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                    <div className="h-full bg-slate-300 rounded-full" style={{ width: `${Math.min(100, (baseIngresoUsd / maxUsdBar) * 100)}%` }} />
                  </div>
                  <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                    <div className="h-full bg-emerald-600 rounded-full transition-all" style={{ width: `${Math.min(100, (sim.ingresoAnualUsd / maxUsdBar) * 100)}%` }} />
                  </div>
                </div>
              </div>

              {/* Barra 2: Cabezas Totales */}
              <div className="space-y-1.5 text-xs tabular-nums">
                <div className="flex justify-between font-semibold text-slate-700">
                  <span>Cabezas Totales</span>
                  <span>
                    Hoy {totalCabezasActivas.toLocaleString('es-AR')} →{' '}
                    <strong className="text-slate-950">{sim.finalAnio.stockCierre.toLocaleString('es-AR')} cab.</strong>
                  </span>
                </div>
                <div className="space-y-1">
                  <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                    <div className="h-full bg-slate-300 rounded-full" style={{ width: `${Math.min(100, (totalCabezasActivas / maxStockBar) * 100)}%` }} />
                  </div>
                  <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                    <div className="h-full bg-sky-600 rounded-full transition-all" style={{ width: `${Math.min(100, (sim.finalAnio.stockCierre / maxStockBar) * 100)}%` }} />
                  </div>
                </div>
              </div>

              {/* Barra 3: Carga (cab/ha) */}
              <div className="space-y-1.5 text-xs tabular-nums">
                <div className="flex justify-between font-semibold text-slate-700">
                  <span>Carga Animal (cab/ha)</span>
                  <span>
                    Hoy {cargaActual} →{' '}
                    <strong className="text-slate-950">{sim.finalAnio.cargaCabHa} cab/ha</strong>
                  </span>
                </div>
                <div className="space-y-1">
                  <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                    <div className="h-full bg-slate-300 rounded-full" style={{ width: `${Math.min(100, (cargaActual / maxCargaBar) * 100)}%` }} />
                  </div>
                  <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all ${
                        sim.finalAnio.cargaCabHa > 1.15
                          ? 'bg-rose-500'
                          : sim.finalAnio.cargaCabHa > 1.0
                          ? 'bg-amber-500'
                          : 'bg-emerald-600'
                      }`}
                      style={{ width: `${Math.min(100, (sim.finalAnio.cargaCabHa / maxCargaBar) * 100)}%` }}
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* TABLA MINIMALISTA DE EVOLUCIÓN (Año 1 · Año 2 · Año 3) */}
            <div className="pt-4 border-t border-slate-100">
              <table className="w-full text-left border-collapse text-xs tabular-nums">
                <thead>
                  <tr className="text-[11px] font-bold uppercase tracking-wider text-slate-500 border-b border-slate-100">
                    <th className="py-2">Horizonte</th>
                    <th className="py-2 text-right">Stock Cierre</th>
                    <th className="py-2 text-right">Ventas</th>
                    <th className="py-2 text-right">Margen USD</th>
                    <th className="py-2 text-right">Carga</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {sim.anios.map((a) => (
                    <tr
                      key={a.anio}
                      className={
                        (horizonte === '1a' && a.anio === 1) || (horizonte === '3a' && a.anio === 3)
                          ? 'bg-slate-50/80 font-bold'
                          : ''
                      }
                    >
                      <td className="py-2.5 text-slate-900 font-bold">Año {a.anio}</td>
                      <td className="py-2.5 text-right text-slate-800">
                        {a.stockCierre.toLocaleString('es-AR')} cab.
                      </td>
                      <td className="py-2.5 text-right text-slate-700">
                        {a.ventas.toLocaleString('es-AR')} cab.
                      </td>
                      <td
                        className={`py-2.5 text-right font-bold ${
                          a.margenUsd >= 0 ? 'text-emerald-700' : 'text-rose-700'
                        }`}
                      >
                        {a.margenUsd >= 0 ? '+' : '-'}USD {Math.abs(a.margenUsd).toLocaleString('es-AR')}
                      </td>
                      <td className="py-2.5 text-right text-slate-800">{a.cargaCabHa} cab/ha</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* RESPUESTA IA INTEGRADA LIMPIA */}
          {dictamenIa && (
            <div className="border-l-4 border-l-emerald-600 bg-slate-50 rounded-r-xl p-4 space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-extrabold text-slate-950 flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-emerald-700" />
                  Evaluación IA — {presetLabels[presetActivo]}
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
                    setHorizonte(esc.horizonte || '3a');
                    setEstructuraUsd(esc.estructuraUsd);
                    setCabezasVentaAnio(esc.cabezasVentaAnio);
                    setPesoMixKg(esc.pesoMixKg);
                    setPrecioNetoKgArs(esc.precioNetoKgArs);
                    setPctDestete(esc.pctDestete);
                    setPctRetencion(esc.pctRetencion);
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
