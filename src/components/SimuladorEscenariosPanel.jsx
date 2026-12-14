import React, { useState, useMemo } from 'react';
import {
  Compass,
  Sparkles,
  Save,
  FileDown,
  TrendingUp,
  TrendingDown,
  Scale,
  AlertTriangle,
  CheckCircle2,
  Trash2,
  RefreshCw,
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
  const basePesoKg = peActual.usaVentasReales && peActual.pesoPromedioVentaKg > 0
    ? peActual.pesoPromedioVentaKg
    : 200;
  const basePrecioKgArs = peActual.precioNetoKgArs || peActual.precioPromedioMagArsKg || 4700;
  const baseCabezasVenta = Math.max(
    safeNum(resumenFinanciero?.cabezasVendidas, 0) || Math.round(vacasActivas * 0.45),
    50
  );

  const [horizonte, setHorizonte] = useState('corto'); // 'corto' (12m) | 'largo' (3a)
  const [nombreEscenario, setNombreEscenario] = useState('Escenario Base');
  const [estructuraUsd, setEstructuraUsd] = useState(baseGastoUsd);
  const [cabezasVentaAnio, setCabezasVentaAnio] = useState(baseCabezasVenta);
  const [pesoMixKg, setPesoMixKg] = useState(basePesoKg);
  const [precioNetoKgArs, setPrecioNetoKgArs] = useState(basePrecioKgArs);
  const [pctDestete, setPctDestete] = useState(82);
  const [pctRetencion, setPctRetencion] = useState(20);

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

  const cargaActual = safeDiv(totalCabezasActivas, totalHectareas, 0);
  const precioActualUsdKg = safeDiv(basePrecioKgArs, tc, 0);

  function aplicarPreset(tipo) {
    if (tipo === 'conservador') {
      setNombreEscenario('Escenario Conservador');
      setEstructuraUsd(Math.round(baseGastoUsd * 1.05));
      setCabezasVentaAnio(Math.max(Math.round(vacasActivas * 0.42), 120));
      setPesoMixKg(190);
      setPrecioNetoKgArs(Math.round(basePrecioKgArs * 0.92));
      setPctDestete(78);
      setPctRetencion(15);
    } else if (tipo === 'equilibrio') {
      setNombreEscenario('Equilibrio & Estabilidad');
      setEstructuraUsd(baseGastoUsd);
      setCabezasVentaAnio(Math.max(Math.round(vacasActivas * 0.48), 150));
      setPesoMixKg(205);
      setPrecioNetoKgArs(basePrecioKgArs);
      setPctDestete(82);
      setPctRetencion(20);
    } else {
      setNombreEscenario('Expansión Vientres');
      setEstructuraUsd(Math.round(baseGastoUsd * 1.08));
      setCabezasVentaAnio(Math.max(Math.round(vacasActivas * 0.36), 110));
      setPesoMixKg(215);
      setPrecioNetoKgArs(Math.round(basePrecioKgArs * 1.05));
      setPctDestete(85);
      setPctRetencion(35);
      setHorizonte('largo');
    }
    setDictamenIa(null);
  }

  // Cálculo en tiempo real del escenario (1, 2 y 3 años)
  const sim = useMemo(() => {
    const estUsd = Math.max(safeNum(estructuraUsd, 0), 0);
    const estArs = estUsd * tc;
    const cabVenta = Math.max(safeNum(cabezasVentaAnio, 0), 0);
    const peso = Math.max(safeNum(pesoMixKg, 0), 0);
    const precioKg = Math.max(safeNum(precioNetoKgArs, 0), 0);
    const destete = Math.min(Math.max(safeNum(pctDestete, 82), 40), 100) / 100;
    const retencion = Math.min(Math.max(safeNum(pctRetencion, 20), 0), 60) / 100;

    const valorAnimalArs = peso * precioKg;
    const valorAnimalUsd = safeDiv(valorAnimalArs, tc, 0);
    const ingresoAnualArs = cabVenta * valorAnimalArs;
    const ingresoAnualUsd = safeDiv(ingresoAnualArs, tc, 0);

    const margenAnualArs = ingresoAnualArs - estArs;
    const margenAnualUsd = ingresoAnualUsd - estUsd;

    const cabezasEquilibrio =
      valorAnimalArs > 0 && estArs > 0 ? Math.ceil(safeDiv(estArs, valorAnimalArs, 0)) : 0;
    const cabezasExcedente = cabVenta - cabezasEquilibrio;

    // Proyección de dinámica de rodeo a 1, 2 y 3 años
    const anios = [];
    let stockPrev = totalCabezasActivas;
    let vacasPrev = vacasActivas > 0 ? vacasActivas : Math.round(totalCabezasActivas * 0.49);

    for (let y = 1; y <= 3; y++) {
      const ternerosDestetados = Math.round(vacasPrev * destete);
      const ternerasRetenidas = Math.round((ternerosDestetados * 0.5) * retencion);
      const reposicionNeta = ternerasRetenidas - Math.round(vacasPrev * 0.08); // ~8% refugo/mortandad anual
      const vacasFin = Math.max(Math.round(vacasPrev + reposicionNeta), 100);
      const stockFin = Math.max(Math.round(stockPrev + ternerosDestetados - cabVenta - Math.round(stockPrev * 0.025)), 100);
      const cargaCabHa = safeDiv(stockFin, totalHectareas, 0);
      const evEst = Math.round(vacasFin * 1.0 + Math.max(stockFin - vacasFin, 0) * 0.55);
      const cargaEvHa = safeDiv(evEst, totalHectareas, 0);

      anios.push({
        anio: y,
        stockFin,
        vacasFin,
        cargaCabHa: Math.round(cargaCabHa * 100) / 100,
        cargaEvHa: Math.round(cargaEvHa * 100) / 100,
        margenAcumUsd: Math.round(margenAnualUsd * y),
      });

      stockPrev = stockFin;
      vacasPrev = vacasFin;
    }

    const finalAnio = horizonte === 'largo' ? anios[2] : anios[0];
    const estadoCarga =
      finalAnio.cargaCabHa > 1.15
        ? { label: 'Sobrecarga (> 1,15 cab/ha)', cls: 'bg-rose-50 text-rose-800 border-rose-200' }
        : finalAnio.cargaCabHa > 1.0
        ? { label: 'Carga Alta (vigilar forraje)', cls: 'bg-amber-50 text-amber-800 border-amber-200' }
        : { label: 'Carga Óptima', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' };

    return {
      estUsd,
      estArs,
      valorAnimalArs: Math.round(valorAnimalArs),
      valorAnimalUsd: Math.round(valorAnimalUsd),
      ingresoAnualArs: Math.round(ingresoAnualArs),
      ingresoAnualUsd: Math.round(ingresoAnualUsd),
      margenAnualArs: Math.round(margenAnualArs),
      margenAnualUsd: Math.round(margenAnualUsd),
      cabezasEquilibrio,
      cabezasExcedente,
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
  ]);

  async function handleAnalizarConIA() {
    setLoadingIa(true);
    try {
      const promptCompacto = [
        `HORIZONTE: ${horizonte === 'largo' ? 'Largo Plazo (3 años)' : 'Corto Plazo (12 meses)'}`,
        `HOY (LÍNEA BASE): Stock ${totalCabezasActivas} cab (${vacasActivas} vacas, ${cargaActual.toFixed(2)} cab/ha en ${Math.round(totalHectareas)} ha). Estructura USD ${baseGastoUsd}/año. Venta prom $${basePrecioKgArs}/kg (USD ${precioActualUsdKg.toFixed(2)}/kg). Equilibrio actual ${peActual.cabezasPuntoEquilibrio || 0} cab.`,
        `ESCENARIO SIMULADO ("${nombreEscenario}"): Estructura USD ${sim.estUsd}/año. Venta proyectada ${cabezasVentaAnio} cab/año x ${pesoMixKg} kg a $${precioNetoKgArs}/kg = Ingreso USD ${sim.ingresoAnualUsd}/año. Margen USD ${sim.margenAnualUsd}/año. Equilibrio ${sim.cabezasEquilibrio} cab (excedente ${sim.cabezasExcedente} cab). Destete ${pctDestete}%, Retención terneras ${pctRetencion}%. Stock final proyectado: ${sim.finalAnio.stockFin} cab (${sim.finalAnio.cargaCabHa} cab/ha, ${sim.finalAnio.cargaEvHa} EV/ha, ${sim.estadoCarga.label}).`,
        `Respondé en español rioplatense, directo y ejecutivo, EXACTAMENTE en 3 bloques numerados (máximo 3 líneas por bloque):`,
        `1. Lectura de Caja y Punto de Equilibrio`,
        `2. Riesgo Forrajero / Carga`,
        `3. 3 Pasos Concretos (Corto y Largo Plazo)`,
      ].join('\n');

      const res = await callGeminiApi({
        prompt: promptCompacto,
        systemPrompt:
          'Sos asesor económico-ganadero de Estancia San José (cría vacuna en Las Flores, Bs. As.). Sé conciso, numérico y práctico. Sin introducciones largas.',
        model: 'gemini-2.5-flash',
        temperature: 0.3,
        maxOutputTokens: 900,
        tools: null,
      });

      setDictamenIa(typeof res === 'string' ? res : res?.text || JSON.stringify(res));
    } catch (err) {
      notify?.(`No se pudo generar el dictamen IA: ${err?.message || err}`, 'error');
    } finally {
      setLoadingIa(false);
    }
  }

  function handleGuardarEscenario() {
    const nuevo = {
      id: `esc_${Date.now()}`,
      fecha: new Date().toISOString().slice(0, 10),
      nombre: nombreEscenario.trim() || 'Escenario sin nombre',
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
    notify?.(`Escenario "${nuevo.nombre}" guardado para comparar.`, 'success');
  }

  function handleCargarEscenario(esc) {
    setNombreEscenario(esc.nombre);
    setHorizonte(esc.horizonte || 'corto');
    setEstructuraUsd(esc.estructuraUsd);
    setCabezasVentaAnio(esc.cabezasVentaAnio);
    setPesoMixKg(esc.pesoMixKg);
    setPrecioNetoKgArs(esc.precioNetoKgArs);
    setPctDestete(esc.pctDestete);
    setPctRetencion(esc.pctRetencion);
    setDictamenIa(null);
  }

  function handleEliminarEscenario(id) {
    setEscenariosGuardados((prev) => {
      const next = prev.filter((x) => x.id !== id);
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  }

  async function handleExportarPlanPDF() {
    await exportarReporteEjecutivoEcoPDF({
      title: `PLANIFICACIÓN & SIMULADOR: ${nombreEscenario.toUpperCase()}`,
      subtitle: `Establecimiento San José · Horizonte: ${horizonte === 'largo' ? 'Largo Plazo (3 años)' : 'Corto Plazo (12 meses)'} · Dólar Ref: $${tc.toLocaleString('es-AR')}`,
      kpis: [
        {
          label: 'Ingreso Simulado / Año',
          value: `USD ${sim.ingresoAnualUsd.toLocaleString('es-AR')}`,
          sub: `${cabezasVentaAnio} cab. × ${pesoMixKg} kg`,
        },
        {
          label: 'Estructura Supuesta',
          value: `USD ${sim.estUsd.toLocaleString('es-AR')}`,
          sub: `Equilibrio: ${sim.cabezasEquilibrio} cab.`,
        },
        {
          label: 'Margen Anual Proy.',
          value: `${sim.margenAnualUsd >= 0 ? '+' : '-'}USD ${Math.abs(sim.margenAnualUsd).toLocaleString('es-AR')}`,
          sub: `${sim.cabezasExcedente >= 0 ? '+' : ''}${sim.cabezasExcedente} cab. vs equilibrio`,
        },
        {
          label: 'Carga Final Proy.',
          value: `${sim.finalAnio.cargaCabHa} cab/ha`,
          sub: `${sim.finalAnio.stockFin.toLocaleString('es-AR')} cab. (${sim.estadoCarga.label})`,
        },
      ],
      columns: [
        { header: 'Año', width: 22, align: 'left' },
        { header: 'Stock Final (cab)', width: 34, align: 'right' },
        { header: 'Vientres (cab)', width: 32, align: 'right' },
        { header: 'Carga (cab/ha)', width: 30, align: 'right' },
        { header: 'Carga (EV/ha)', width: 30, align: 'right' },
        { header: 'Margen Acum. USD', width: 34, align: 'right' },
      ],
      rows: sim.anios.map((a) => [
        `Año ${a.anio}`,
        a.stockFin.toLocaleString('es-AR'),
        a.vacasFin.toLocaleString('es-AR'),
        `${a.cargaCabHa}`,
        `${a.cargaEvHa}`,
        `${a.margenAcumUsd >= 0 ? '+' : '-'}USD ${Math.abs(a.margenAcumUsd).toLocaleString('es-AR')}`,
      ]),
      notify,
    });
  }

  return (
    <div className="space-y-5">
      {/* BLOQUE 1 — DÓNDE ESTAMOS PARADOS HOY (Línea Base Real) */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-extrabold uppercase tracking-wider text-slate-600 flex items-center gap-2">
            <Compass className="w-4 h-4 text-emerald-700" />
            1. Dónde Estamos Parados Hoy (Línea Base Real)
          </h3>
          <span className="text-[11px] font-semibold text-slate-500">
            Solo lectura · No modifica datos reales
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="bg-white rounded-2xl p-4 border border-slate-200/95">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Stock & Carga Actual
            </span>
            <div className="text-xl font-black text-slate-950 mt-1 tabular-nums">
              {totalCabezasActivas.toLocaleString('es-AR')} cab.
            </div>
            <div className="text-xs text-slate-600 font-medium mt-1 tabular-nums">
              {vacasActivas.toLocaleString('es-AR')} vacas · {cargaActual.toFixed(2)} cab/ha ({totalHectareas.toLocaleString('es-AR', { maximumFractionDigits: 1 })} ha)
            </div>
          </div>

          <div className="bg-white rounded-2xl p-4 border border-slate-200/95">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Estructura Actual
            </span>
            <div className="text-xl font-black text-slate-950 mt-1 tabular-nums">
              USD {baseGastoUsd.toLocaleString('es-AR')}
            </div>
            <div className="text-xs text-slate-600 font-medium mt-1 tabular-nums">
              ${(baseGastoUsd * tc).toLocaleString('es-AR', { maximumFractionDigits: 0 })} ARS
            </div>
          </div>

          <div className="bg-white rounded-2xl p-4 border border-slate-200/95">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Valor Promedio Venta
            </span>
            <div className="text-xl font-black text-slate-950 mt-1 tabular-nums">
              ${(peActual.valorPromedioCabezaArs || basePesoKg * basePrecioKgArs).toLocaleString('es-AR', { maximumFractionDigits: 0 })}/cab
            </div>
            <div className="text-xs text-slate-600 font-medium mt-1 tabular-nums">
              ${basePrecioKgArs.toLocaleString('es-AR')}/kg · USD {precioActualUsdKg.toFixed(2)}/kg
            </div>
          </div>

          <div className="bg-white rounded-2xl p-4 border border-slate-200/95">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Equilibrio Actual
            </span>
            <div className="text-xl font-black text-emerald-800 mt-1 tabular-nums">
              {(peActual.cabezasPuntoEquilibrio || 0).toLocaleString('es-AR')} cab.
            </div>
            <div className="text-xs text-slate-600 font-medium mt-1">
              necesarias hoy para empatar gastos
            </div>
          </div>
        </div>
      </div>

      {/* BLOQUE 2 — HACIA DÓNDE VAMOS (Simulador Interactivo) */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3.5 border-b border-slate-100">
          <div>
            <h3 className="text-base font-extrabold text-slate-950">
              2. Hacia Dónde Vamos — Simulador de Escenarios
            </h3>
            <p className="text-xs text-slate-600">
              Ajustá estructura, ventas y retención para proyectar caja, punto de equilibrio y carga animal.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Selector Horizonte */}
            <div className="inline-flex rounded-xl bg-slate-100 p-1 border border-slate-200">
              <button
                type="button"
                onClick={() => setHorizonte('corto')}
                className={`px-3 py-1 rounded-lg text-xs font-bold transition cursor-pointer ${
                  horizonte === 'corto' ? 'bg-emerald-950 text-white' : 'text-slate-700 hover:text-slate-950'
                }`}
              >
                Corto Plazo (12m)
              </button>
              <button
                type="button"
                onClick={() => setHorizonte('largo')}
                className={`px-3 py-1 rounded-lg text-xs font-bold transition cursor-pointer ${
                  horizonte === 'largo' ? 'bg-emerald-950 text-white' : 'text-slate-700 hover:text-slate-950'
                }`}
              >
                Largo Plazo (3 años)
              </button>
            </div>
          </div>
        </div>

        {/* Presets de 1 clic + Nombre del Escenario */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 mr-1">
              Presets:
            </span>
            <button
              type="button"
              onClick={() => aplicarPreset('conservador')}
              className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 text-xs font-semibold transition cursor-pointer"
            >
              Escenario Conservador
            </button>
            <button
              type="button"
              onClick={() => aplicarPreset('equilibrio')}
              className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 text-xs font-semibold transition cursor-pointer"
            >
              Equilibrio & Estabilidad
            </button>
            <button
              type="button"
              onClick={() => aplicarPreset('expansion')}
              className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 text-xs font-semibold transition cursor-pointer"
            >
              Expansión Vientres
            </button>
          </div>

          <input
            type="text"
            value={nombreEscenario}
            onChange={(e) => setNombreEscenario(e.target.value)}
            placeholder="Nombre del escenario..."
            className="px-3 py-1.5 rounded-xl border border-slate-200 text-xs font-bold text-slate-900 w-full sm:w-56 focus:outline-none focus:border-emerald-600"
          />
        </div>

        {/* Controles de simulación (grilla 3x2) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <label className="font-bold text-slate-700">Estructura Anual (USD)</label>
              <span className="text-[11px] text-slate-500 tabular-nums">
                ${sim.estArs.toLocaleString('es-AR', { maximumFractionDigits: 0 })}
              </span>
            </div>
            <input
              type="number"
              min="1000"
              step="1000"
              value={estructuraUsd}
              onChange={(e) => setEstructuraUsd(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm font-bold text-slate-950 tabular-nums focus:outline-none focus:border-emerald-600"
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <label className="font-bold text-slate-700">Cabezas a vender / año</label>
              <span className="text-[11px] font-bold text-emerald-700 tabular-nums">{cabezasVentaAnio} cab.</span>
            </div>
            <input
              type="number"
              min="0"
              max="2000"
              step="10"
              value={cabezasVentaAnio}
              onChange={(e) => setCabezasVentaAnio(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm font-bold text-slate-950 tabular-nums focus:outline-none focus:border-emerald-600"
            />
            <input
              type="range"
              min="50"
              max="900"
              step="10"
              value={safeNum(cabezasVentaAnio, 150)}
              onChange={(e) => setCabezasVentaAnio(Number(e.target.value))}
              className="w-full accent-emerald-700 cursor-pointer"
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <label className="font-bold text-slate-700">Peso promedio mix (kg/cab)</label>
              <span className="text-[11px] font-bold text-slate-600 tabular-nums">{pesoMixKg} kg</span>
            </div>
            <input
              type="number"
              min="100"
              max="600"
              step="5"
              value={pesoMixKg}
              onChange={(e) => setPesoMixKg(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm font-bold text-slate-950 tabular-nums focus:outline-none focus:border-emerald-600"
            />
            <input
              type="range"
              min="140"
              max="450"
              step="5"
              value={safeNum(pesoMixKg, 200)}
              onChange={(e) => setPesoMixKg(Number(e.target.value))}
              className="w-full accent-emerald-700 cursor-pointer"
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <label className="font-bold text-slate-700">Precio neto estimado ($/kg)</label>
              <span className="text-[11px] text-slate-500 tabular-nums">
                USD {safeDiv(precioNetoKgArs, tc, 0).toFixed(2)}/kg
              </span>
            </div>
            <input
              type="number"
              min="500"
              step="100"
              value={precioNetoKgArs}
              onChange={(e) => setPrecioNetoKgArs(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm font-bold text-slate-950 tabular-nums focus:outline-none focus:border-emerald-600"
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <label className="font-bold text-slate-700">% Destete esperado</label>
              <span className="text-[11px] font-bold text-sky-700 tabular-nums">{pctDestete}%</span>
            </div>
            <input
              type="range"
              min="60"
              max="95"
              step="1"
              value={safeNum(pctDestete, 82)}
              onChange={(e) => setPctDestete(Number(e.target.value))}
              className="w-full accent-sky-700 cursor-pointer mt-2"
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <label className="font-bold text-slate-700">% Retención terneras</label>
              <span className="text-[11px] font-bold text-sky-700 tabular-nums">{pctRetencion}%</span>
            </div>
            <input
              type="range"
              min="0"
              max="50"
              step="5"
              value={safeNum(pctRetencion, 20)}
              onChange={(e) => setPctRetencion(Number(e.target.value))}
              className="w-full accent-sky-700 cursor-pointer mt-2"
            />
          </div>
        </div>

        {/* Resultados en Tiempo Real */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-3 border-t border-slate-100">
          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200/80 space-y-1">
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Margen Anual Proyectado
            </div>
            <div
              className={`text-2xl font-black tabular-nums tracking-tight ${
                sim.margenAnualUsd >= 0 ? 'text-emerald-700' : 'text-rose-700'
              }`}
            >
              {sim.margenAnualUsd >= 0 ? '+' : '-'}USD{' '}
              {Math.abs(sim.margenAnualUsd).toLocaleString('es-AR')}
            </div>
            <div className="text-xs text-slate-600 font-medium tabular-nums">
              Ingresos: USD {sim.ingresoAnualUsd.toLocaleString('es-AR')} · Estructura: USD{' '}
              {sim.estUsd.toLocaleString('es-AR')}
            </div>
          </div>

          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200/80 space-y-1">
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Equilibrio del Escenario
            </div>
            <div className="text-2xl font-black text-slate-950 tabular-nums tracking-tight">
              {sim.cabezasEquilibrio.toLocaleString('es-AR')} cab.
            </div>
            <div
              className={`text-xs font-bold tabular-nums ${
                sim.cabezasExcedente >= 0 ? 'text-emerald-700' : 'text-amber-700'
              }`}
            >
              {sim.cabezasExcedente >= 0
                ? `✓ +${sim.cabezasExcedente} cab. excedente libre`
                : `Faltan ${Math.abs(sim.cabezasExcedente)} cab. para empatar`}
            </div>
          </div>

          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200/80 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Carga Final ({horizonte === 'largo' ? 'Año 3' : 'Año 1'})
              </span>
              <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${sim.estadoCarga.cls}`}>
                {sim.estadoCarga.label}
              </span>
            </div>
            <div className="text-2xl font-black text-slate-950 tabular-nums tracking-tight">
              {sim.finalAnio.cargaCabHa} <span className="text-sm font-bold text-slate-600">cab/ha</span>
            </div>
            <div className="text-xs text-slate-600 font-medium tabular-nums">
              {sim.finalAnio.stockFin.toLocaleString('es-AR')} cab. · {sim.finalAnio.cargaEvHa} EV/ha
            </div>
          </div>
        </div>

        {/* Proyección a 1, 2 y 3 años */}
        {horizonte === 'largo' && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2">
            {sim.anios.map((a) => (
              <div
                key={a.anio}
                className="px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white flex items-center justify-between text-xs tabular-nums"
              >
                <div>
                  <div className="font-extrabold text-slate-900">Año {a.anio}</div>
                  <div className="text-[11px] text-slate-600">
                    {a.stockFin.toLocaleString('es-AR')} cab. ({a.vacasFin} vacas)
                  </div>
                </div>
                <div className="text-right">
                  <div className="font-bold text-slate-800">{a.cargaCabHa} cab/ha</div>
                  <div className={`text-[11px] font-bold ${a.margenAcumUsd >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                    {a.margenAcumUsd >= 0 ? '+' : '-'}USD {Math.abs(a.margenAcumUsd).toLocaleString('es-AR')}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Acciones del Simulador */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-100">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleAnalizarConIA}
              disabled={loadingIa}
              className="px-4 py-2 rounded-xl bg-emerald-900 hover:bg-emerald-800 text-white text-xs font-extrabold flex items-center gap-1.5 shadow-xs transition cursor-pointer disabled:opacity-50"
            >
              {loadingIa ? (
                <RefreshCw className="w-4 h-4 animate-spin" />
              ) : (
                <Sparkles className="w-4 h-4 text-amber-300" />
              )}
              <span>{loadingIa ? 'Analizando escenario...' : 'Analizar Escenario con IA'}</span>
            </button>

            <button
              type="button"
              onClick={handleGuardarEscenario}
              className="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 text-xs font-bold flex items-center gap-1.5 transition cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              Guardar Escenario
            </button>

            <button
              type="button"
              onClick={handleExportarPlanPDF}
              className="px-3.5 py-2 rounded-xl bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 text-xs font-bold flex items-center gap-1.5 transition cursor-pointer"
            >
              <FileDown className="w-3.5 h-3.5" />
              Exportar Plan PDF
            </button>
          </div>
        </div>
      </div>

      {/* BLOQUE 3 — DICTAMEN ESTRATÉGICO IA (ACOTADO) */}
      {dictamenIa && (
        <div className="bg-white border border-slate-200 border-l-4 border-l-emerald-700 rounded-xl p-5 space-y-2">
          <div className="flex items-center justify-between">
            <h4 className="text-sm font-extrabold text-slate-950 flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-emerald-700" />
              Dictamen Estratégico del Escenario — {nombreEscenario}
            </h4>
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
              Gemini 2.5 Flash · Lectura Ejecutiva
            </span>
          </div>
          <div className="text-xs sm:text-sm text-slate-800 whitespace-pre-line leading-relaxed">
            {dictamenIa}
          </div>
        </div>
      )}

      {/* ESCENARIOS GUARDADOS PARA COMPARAR */}
      {escenariosGuardados.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
          <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-600">
            Escenarios Guardados ({escenariosGuardados.length})
          </h4>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {escenariosGuardados.map((esc) => (
              <div
                key={esc.id}
                onClick={() => handleCargarEscenario(esc)}
                className="p-3.5 rounded-xl border border-slate-200 hover:border-emerald-600 bg-slate-50/70 hover:bg-white transition cursor-pointer flex items-start justify-between gap-2"
              >
                <div className="space-y-0.5 min-w-0">
                  <div className="text-xs font-extrabold text-slate-950 truncate">{esc.nombre}</div>
                  <div className="text-[11px] text-slate-600 tabular-nums">
                    {esc.cabezasVentaAnio} cab/año · Eq: {esc.cabezasEquilibrio} cab · {esc.cargaFinal} cab/ha
                  </div>
                  <div
                    className={`text-xs font-bold tabular-nums ${
                      esc.margenAnualUsd >= 0 ? 'text-emerald-700' : 'text-rose-700'
                    }`}
                  >
                    {esc.margenAnualUsd >= 0 ? '+' : '-'}USD{' '}
                    {Math.abs(esc.margenAnualUsd).toLocaleString('es-AR')}/año
                  </div>
                </div>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleEliminarEscenario(esc.id);
                  }}
                  className="p-1 rounded-lg text-slate-400 hover:text-rose-700 hover:bg-rose-50 cursor-pointer"
                  title="Eliminar escenario"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
