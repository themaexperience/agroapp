import React, { useState, useMemo } from 'react';
import {
  Sparkles,
  Save,
  FileDown,
  RefreshCw,
  Trash2,
  ChevronDown,
  ChevronUp,
  Settings2,
} from 'lucide-react';
import { safeNum, safeDiv, resolveDolarVenta } from '../utils/valuationEngine.js';
import { callGeminiApi } from '../lib/geminiService.js';
import { exportarReporteEjecutivoEcoPDF } from '../utils/pdfTheme.js';
import FormattedNumberInput from './ui/FormattedNumberInput.jsx';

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

  const baseGastoUsd = Math.max(Math.round(safeNum(resumenFinanciero?.gastoTotalUsd, 75516)), 1000);
  const baseGastoArs = Math.round(
    safeNum(resumenFinanciero?.gastoTotalArs, baseGastoUsd * tc) || baseGastoUsd * tc
  );
  const basePesoKg =
    peActual.usaVentasReales && peActual.pesoPromedioVentaKg > 0
      ? peActual.pesoPromedioVentaKg
      : 149;
  const basePrecioKgArs = peActual.precioNetoKgArs || peActual.precioPromedioMagArsKg || 6774;

  // Moneda de carga para Estructura ('ARS' | 'USD')
  const [monedaEstructura, setMonedaEstructura] = useState('ARS');
  const [estructuraArs, setEstructuraArs] = useState(baseGastoArs);

  // Flujo natural de terneros: guardados (reposición + toritos) -> vendibles
  const [ternerosGuardados, setTernerosGuardados] = useState(200);
  const [pesoMixKg, setPesoMixKg] = useState(basePesoKg);
  const [precioNetoKgArs, setPrecioNetoKgArs] = useState(basePrecioKgArs);

  // Acordeón cerrado por defecto: Supuestos Productivos y Horizonte
  const [showSupuestos, setShowSupuestos] = useState(false);
  const [pctDestete, setPctDestete] = useState(82);
  const [vacasCutVenta, setVacasCutVenta] = useState(0);
  const [horizonte, setHorizonte] = useState('3a'); // '1a' | '3a'

  // Reparto del margen libre (% Reinversión / % Reserva / % Retiro)
  const [pctReinversion, setPctReinversion] = useState(50);
  const [pctReserva, setPctReserva] = useState(30);
  const [pctRetiro, setPctRetiro] = useState(20);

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

  const estructuraUsd = Math.round(safeDiv(estructuraArs, tc, 0));

  function handleChangeEstructura(val) {
    const num = safeNum(val, 0);
    if (monedaEstructura === 'USD') {
      setEstructuraArs(Math.round(num * tc));
    } else {
      setEstructuraArs(Math.round(num));
    }
  }

  // Cálculo integral en ARS, USD y Cabezas
  const sim = useMemo(() => {
    const estArs = Math.max(safeNum(estructuraArs, 0), 0);
    const estUsd = Math.round(safeDiv(estArs, tc, 0));
    const destete = Math.min(Math.max(safeNum(pctDestete, 82), 40), 100);
    const guardados = Math.max(safeNum(ternerosGuardados, 0), 0);
    const cutVenta = Math.max(safeNum(vacasCutVenta, 0), 0);
    const peso = Math.max(safeNum(pesoMixKg, 0), 0);
    const precioKg = Math.max(safeNum(precioNetoKgArs, 0), 0);

    const nacidos = Math.round(vacasActivas * (destete / 100));
    const ternerosVendibles = Math.max(0, nacidos - guardados);
    const totalCabezasVender = ternerosVendibles + cutVenta;

    const valorAnimalArs = peso * precioKg;
    const ingresoAnualArs = Math.round(totalCabezasVender * valorAnimalArs);
    const ingresoAnualUsd = Math.round(safeDiv(ingresoAnualArs, tc, 0));

    const margenAnualArs = ingresoAnualArs - estArs;
    const margenAnualUsd = Math.round(safeDiv(margenAnualArs, tc, 0));

    const cabezasEquilibrio =
      valorAnimalArs > 0 && estArs > 0 ? Math.ceil(safeDiv(estArs, valorAnimalArs, 0)) : 0;
    const cabezasLibres = totalCabezasVender - cabezasEquilibrio;

    // Reparto del margen libre en Cabezas, ARS y USD
    const cabLibresPos = Math.max(cabezasLibres, 0);
    const margenPosArs = Math.max(margenAnualArs, 0);
    const margenPosUsd = Math.max(margenAnualUsd, 0);

    const pReinv = Math.max(safeNum(pctReinversion, 0), 0);
    const pRes = Math.max(safeNum(pctReserva, 0), 0);
    const pRet = Math.max(safeNum(pctRetiro, 0), 0);
    const sumaPct = pReinv + pRes + pRet;

    const cabReinversion = Math.round(cabLibresPos * (pReinv / 100));
    const cabReserva = Math.round(cabLibresPos * (pRes / 100));
    const cabRetiro = Math.max(0, cabLibresPos - cabReinversion - cabReserva);

    const reinversionArs = Math.round(margenPosArs * (pReinv / 100));
    const reinversionUsd = Math.round(margenPosUsd * (pReinv / 100));
    const reservaArs = Math.round(margenPosArs * (pRes / 100));
    const reservaUsd = Math.round(margenPosUsd * (pRes / 100));
    const retiroArs = Math.round(margenPosArs * (pRet / 100));
    const retiroUsd = Math.round(margenPosUsd * (pRet / 100));

    // Proporciones para la barra "Radiografía del Rodeo Vendido"
    const totalBarraCab = Math.max(totalCabezasVender, cabezasEquilibrio, 1);
    const barEstructura = Math.min(100, (Math.min(cabezasEquilibrio, totalCabezasVender) / totalBarraCab) * 100);
    const barReinv = (cabReinversion / totalBarraCab) * 100;
    const barRes = (cabReserva / totalBarraCab) * 100;
    const barRet = (cabRetiro / totalBarraCab) * 100;

    // Evolución Año 1, Año 2, Año 3
    const anios = [];
    let stockInicio = totalCabezasActivas;
    let vacasInicio = vacasActivas > 0 ? vacasActivas : Math.round(totalCabezasActivas * 0.49);

    for (let y = 1; y <= 3; y++) {
      const nacY = Math.round(vacasInicio * (destete / 100));
      const mortandad = Math.round(stockInicio * 0.02);
      const stockCierre = Math.max(100, Math.round(stockInicio + nacY - totalCabezasVender - mortandad));
      const reposicionHembras = Math.round(guardados * 0.75);
      const refugoNatural = Math.max(cutVenta, Math.round(vacasInicio * 0.14));
      const vacasCierre = Math.max(100, Math.round(vacasInicio + reposicionHembras - refugoNatural - Math.round(vacasInicio * 0.02)));
      const cargaCabHa = Math.round(safeDiv(stockCierre, totalHectareas, 0) * 100) / 100;

      anios.push({
        anio: y,
        stockCierre,
        vacasCierre,
        vendidas: totalCabezasVender,
        margenArs: margenAnualArs,
        margenUsd: margenAnualUsd,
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

    return {
      estArs,
      estUsd,
      nacidos,
      guardados,
      ternerosVendibles,
      totalCabezasVender,
      valorAnimalArs: Math.round(valorAnimalArs),
      ingresoAnualArs,
      ingresoAnualUsd,
      margenAnualArs,
      margenAnualUsd,
      cabezasEquilibrio,
      cabezasLibres,
      cabReinversion,
      cabReserva,
      cabRetiro,
      reinversionArs,
      reinversionUsd,
      reservaArs,
      reservaUsd,
      retiroArs,
      retiroUsd,
      sumaPct,
      barEstructura,
      barReinv,
      barRes,
      barRet,
      anios,
      finalAnio,
      estadoCarga,
    };
  }, [
    estructuraArs,
    ternerosGuardados,
    vacasCutVenta,
    pesoMixKg,
    precioNetoKgArs,
    pctDestete,
    pctReinversion,
    pctReserva,
    pctRetiro,
    horizonte,
    tc,
    totalCabezasActivas,
    vacasActivas,
    totalHectareas,
  ]);

  async function handleEvaluarConIA() {
    setLoadingIa(true);
    try {
      const promptCompacto = [
        `CAMPO: Estancia San José (Cuenca del Salado, Las Flores, ${Math.round(totalHectareas)} ha). Dólar Ref: $${tc}.`,
        `PRODUCCIÓN: ${vacasActivas} vacas × ${pctDestete}% destete = ${sim.nacidos} nacidos − ${sim.guardados} guardados = ${sim.ternerosVendibles} terneros vendibles (+ ${vacasCutVenta} CUT) = ${sim.totalCabezasVender} cab. a vender.`,
        `NÚMEROS: Estructura $${sim.estArs.toLocaleString('es-AR')} (USD ${sim.estUsd}). Venta ${sim.totalCabezasVender} cab × ${pesoMixKg} kg a $${precioNetoKgArs}/kg = $${sim.ingresoAnualArs.toLocaleString('es-AR')} (USD ${sim.ingresoAnualUsd}). Equilibrio: ${sim.cabezasEquilibrio} cab. Margen libre: ${sim.cabezasLibres} cab ($${sim.margenAnualArs.toLocaleString('es-AR')} / USD ${sim.margenAnualUsd}).`,
        `RADIOGRAFÍA REPARTO: Estructura ${sim.cabezasEquilibrio} cab | Reinversión ${sim.cabReinversion} cab (${pctReinversion}%, $${sim.reinversionArs.toLocaleString('es-AR')}) | Reserva ${sim.cabReserva} cab (${pctReserva}%, $${sim.reservaArs.toLocaleString('es-AR')}) | Retiro ${sim.cabRetiro} cab (${pctRetiro}%, $${sim.retiroArs.toLocaleString('es-AR')}).`,
        `CARGA FINAL (${horizonte === '3a' ? 'Año 3' : 'Año 1'}): ${sim.finalAnio.stockCierre} cab (${sim.finalAnio.cargaCabHa} cab/ha).`,
        `Devolvé ÚNICAMENTE un JSON válido con esta estructura exacta (sin markdown):`,
        `{"semaforo":"solido"|"ajustado"|"riesgo","titular":"1 frase directa en pesos y cabezas","caja_y_sensibilidad":"Qué pasa si el precio baja 15% y si el retiro propuesto es sostenible (2-3 líneas)","balance_hacienda_pasto":"Si la retención de ${sim.guardados} cab y la carga ${sim.finalAnio.cargaCabHa} cab/ha resisten el invierno en Las Flores (2-3 líneas)","decisiones_concretas":["Acción 1","Acción 2","Acción 3"]}`,
      ].join('\n');

      const res = await callGeminiApi({
        prompt: promptCompacto,
        systemPrompt:
          'Sos asesor económico-ganadero senior de Cuenca del Salado (Las Flores, Bs. As.). Hablás en pesos, dólares y cabezas con rigor y cero relleno.',
        model: 'gemini-2.5-flash',
        responseJson: true,
        temperature: 0.3,
        maxOutputTokens: 700,
        tools: null,
      });

      const rawText = typeof res === 'string' ? res : res?.text || JSON.stringify(res);
      try {
        setDictamenIa(JSON.parse(rawText.replace(/```json|```/gi, '').trim()));
      } catch {
        setDictamenIa({
          semaforo: sim.margenAnualUsd > 0 ? 'solido' : 'riesgo',
          titular: 'Diagnóstico del plan en pesos y cabezas',
          caja_y_sensibilidad: rawText,
          balance_hacienda_pasto: `Carga proyectada: ${sim.finalAnio.cargaCabHa} cab/ha.`,
          decisiones_concretas: [],
        });
      }
    } catch (err) {
      notify?.(`No se pudo evaluar el plan con IA: ${err?.message || err}`, 'error');
    } finally {
      setLoadingIa(false);
    }
  }

  function handleGuardarEscenario() {
    const nuevo = {
      id: `esc_${Date.now()}`,
      nombre: `Plan ${sim.totalCabezasVender} cab. (${sim.guardados} guard.)`,
      estructuraArs: sim.estArs,
      ternerosGuardados: sim.guardados,
      vacasCutVenta: safeNum(vacasCutVenta, 0),
      pesoMixKg: safeNum(pesoMixKg, 149),
      precioNetoKgArs: safeNum(precioNetoKgArs, 6774),
      pctDestete: safeNum(pctDestete, 82),
      pctReinversion: safeNum(pctReinversion, 50),
      pctReserva: safeNum(pctReserva, 30),
      pctRetiro: safeNum(pctRetiro, 20),
      margenAnualArs: sim.margenAnualArs,
      margenAnualUsd: sim.margenAnualUsd,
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
    notify?.(`Escenario "${nuevo.nombre}" guardado.`, 'success');
  }

  async function handleExportarPDF() {
    await exportarReporteEjecutivoEcoPDF({
      title: 'PLANIFICADOR DE NEGOCIO GANADERO (ARS / USD)',
      subtitle: `Establecimiento San José · Dólar Ref: $${tc.toLocaleString('es-AR')} · ${sim.totalCabezasVender} cab. vendidas / ${sim.guardados} guardadas`,
      kpis: [
        {
          label: 'Ingresos Netos Proy.',
          value: `$${sim.ingresoAnualArs.toLocaleString('es-AR')}`,
          sub: `USD ${sim.ingresoAnualUsd.toLocaleString('es-AR')} (${sim.totalCabezasVender} cab.)`,
        },
        {
          label: 'Punto de Equilibrio',
          value: `${sim.cabezasEquilibrio} cab.`,
          sub: `Estructura: $${sim.estArs.toLocaleString('es-AR')} (USD ${sim.estUsd.toLocaleString('es-AR')})`,
        },
        {
          label: 'Margen Libre Real',
          value: `${sim.cabezasLibres >= 0 ? '+' : ''}${sim.cabezasLibres} cab.`,
          sub: `$${sim.margenAnualArs.toLocaleString('es-AR')} (USD ${sim.margenAnualUsd.toLocaleString('es-AR')})`,
        },
      ],
      columns: [
        { header: 'Horizonte', width: 24, align: 'left' },
        { header: 'Stock Cierre', width: 32, align: 'right' },
        { header: 'Vendidas', width: 24, align: 'right' },
        { header: 'Margen ARS', width: 42, align: 'right' },
        { header: 'Margen USD', width: 34, align: 'right' },
        { header: 'Carga', width: 26, align: 'right' },
      ],
      rows: sim.anios.map((a) => [
        `Año ${a.anio}`,
        `${a.stockCierre.toLocaleString('es-AR')} cab.`,
        `${a.vendidas.toLocaleString('es-AR')}`,
        `$${a.margenArs.toLocaleString('es-AR')}`,
        `USD ${a.margenUsd.toLocaleString('es-AR')}`,
        `${a.cargaCabHa} cab/ha`,
      ]),
      notify,
    });
  }

  const semaforoCls =
    dictamenIa?.semaforo === 'riesgo'
      ? 'bg-rose-100 text-rose-900 border-rose-300'
      : dictamenIa?.semaforo === 'ajustado'
      ? 'bg-amber-100 text-amber-900 border-amber-300'
      : 'bg-emerald-100 text-emerald-900 border-emerald-300';

  return (
    <div className="space-y-5">
      {/* SPLIT-VIEW 2 COLUMNAS */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* COLUMNA IZQUIERDA (5 cols): Panel Oscuro en ARS + USD */}
        <div className="lg:col-span-5 bg-slate-900 text-white rounded-2xl p-6 space-y-5 shadow-md">
          <div className="flex items-center justify-between gap-2">
            <div>
              <span className="text-[11px] font-bold uppercase tracking-widest text-emerald-400">
                Planificador de Negocio
              </span>
              <p className="text-[11px] text-slate-400 tabular-nums">
                Dólar Ref: ${tc.toLocaleString('es-AR')} · {totalHectareas.toLocaleString('es-AR', { maximumFractionDigits: 1 })} ha
              </p>
            </div>
            <div className="inline-flex rounded-lg bg-slate-800 p-0.5 border border-slate-700 text-[11px] font-bold">
              <button
                type="button"
                onClick={() => setMonedaEstructura('ARS')}
                className={`px-2.5 py-1 rounded-md transition cursor-pointer ${
                  monedaEstructura === 'ARS' ? 'bg-emerald-500 text-slate-950' : 'text-slate-300 hover:text-white'
                }`}
              >
                ARS $
              </button>
              <button
                type="button"
                onClick={() => setMonedaEstructura('USD')}
                className={`px-2.5 py-1 rounded-md transition cursor-pointer ${
                  monedaEstructura === 'USD' ? 'bg-emerald-500 text-slate-950' : 'text-slate-300 hover:text-white'
                }`}
              >
                USD
              </button>
            </div>
          </div>

          {/* 1. Estructura Anual del Campo */}
          <div>
            <div className="flex items-center justify-between text-xs mb-1">
              <label className="font-semibold text-slate-200">
                1. Estructura Anual ({monedaEstructura})
              </label>
              <span className="text-[11px] text-emerald-400 tabular-nums font-semibold">
                {monedaEstructura === 'ARS'
                  ? `≈ USD ${estructuraUsd.toLocaleString('es-AR')}`
                  : `≈ $${estructuraArs.toLocaleString('es-AR')}`}
              </span>
            </div>
            <FormattedNumberInput
              value={monedaEstructura === 'ARS' ? estructuraArs : estructuraUsd}
              onChange={handleChangeEstructura}
              allowDecimals={false}
              className="w-full px-3.5 py-2 rounded-xl bg-slate-800 border border-slate-700 text-white text-sm font-bold tabular-nums focus:outline-none focus:border-emerald-400"
            />
          </div>

          {/* 2. Terneros que te guardás -> Cuenta real en vivo */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <label className="font-semibold text-slate-200">
                2. Terneros que te guardás (Reposición + Toritos)
              </label>
              <span className="text-[11px] text-slate-400 tabular-nums">cab.</span>
            </div>
            <FormattedNumberInput
              value={ternerosGuardados}
              onChange={(val) => setTernerosGuardados(val)}
              allowDecimals={false}
              className="w-full px-3.5 py-2 rounded-xl bg-slate-800 border border-slate-700 text-white text-sm font-bold tabular-nums focus:outline-none focus:border-emerald-400"
            />
            <div className="px-3 py-2 rounded-xl bg-slate-800/75 border border-slate-700/80 text-[11px] text-slate-300 leading-relaxed tabular-nums">
              <strong className="text-white">{vacasActivas.toLocaleString('es-AR')}</strong> vacas ×{' '}
              <strong className="text-white">{pctDestete}%</strong> destete ={' '}
              <strong className="text-white">{sim.nacidos.toLocaleString('es-AR')}</strong> nacidos −{' '}
              <strong className="text-amber-300">{sim.guardados.toLocaleString('es-AR')}</strong> guardados ={' '}
              <strong className="text-emerald-400">
                {sim.ternerosVendibles.toLocaleString('es-AR')} terneros vendibles
              </strong>
              {safeNum(vacasCutVenta, 0) > 0 && (
                <span>
                  {' '}
                  + <strong className="text-white">{safeNum(vacasCutVenta, 0)}</strong> CUT ={' '}
                  <strong className="text-emerald-300">{sim.totalCabezasVender.toLocaleString('es-AR')} cab. totales</strong>
                </span>
              )}
            </div>
          </div>

          {/* 3. Precio Neto ($/kg) y Peso Promedio (kg/cab) */}
          <div className="space-y-2">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-200 mb-1">
                  3a. Precio Neto ($/kg)
                </label>
                <FormattedNumberInput
                  value={precioNetoKgArs}
                  onChange={(val) => setPrecioNetoKgArs(val)}
                  allowDecimals={false}
                  className="w-full px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-white text-sm font-bold tabular-nums focus:outline-none focus:border-emerald-400"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-200 mb-1">
                  3b. Peso Prom. (kg/cab)
                </label>
                <FormattedNumberInput
                  value={pesoMixKg}
                  onChange={(val) => setPesoMixKg(val)}
                  allowDecimals={false}
                  className="w-full px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-white text-sm font-bold tabular-nums focus:outline-none focus:border-emerald-400"
                />
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 text-[11px]">
              <button
                type="button"
                onClick={() => {
                  setPrecioNetoKgArs(basePrecioKgArs);
                  setPesoMixKg(basePesoKg);
                }}
                className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-emerald-300 font-semibold transition cursor-pointer"
              >
                Usar último remate (${basePrecioKgArs.toLocaleString('es-AR')} · {basePesoKg} kg)
              </button>
              <button
                type="button"
                onClick={() => setPesoMixKg(200)}
                className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 font-semibold transition cursor-pointer"
              >
                Mix 200 kg
              </button>
            </div>
          </div>

          {/* Acordeón cerrado por defecto: Supuestos Productivos y Horizonte */}
          <div className="border-t border-slate-800 pt-3">
            <button
              type="button"
              onClick={() => setShowSupuestos((v) => !v)}
              className="w-full flex items-center justify-between text-xs font-bold text-slate-300 hover:text-white transition cursor-pointer"
            >
              <span className="inline-flex items-center gap-1.5">
                <Settings2 className="w-3.5 h-3.5 text-emerald-400" />
                Supuestos Productivos y Horizonte
              </span>
              {showSupuestos ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            </button>

            {showSupuestos && (
              <div className="mt-3 space-y-3 pt-2">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                      % Destete Esperado
                    </label>
                    <FormattedNumberInput
                      value={pctDestete}
                      onChange={(val) => setPctDestete(val)}
                      allowDecimals={false}
                      className="w-full px-3 py-1.5 rounded-xl bg-slate-800 border border-slate-700 text-white text-xs font-bold tabular-nums focus:outline-none focus:border-emerald-400"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                      Vacas CUT / Refugo (cab.)
                    </label>
                    <FormattedNumberInput
                      value={vacasCutVenta}
                      onChange={(val) => setVacasCutVenta(val)}
                      allowDecimals={false}
                      className="w-full px-3 py-1.5 rounded-xl bg-slate-800 border border-slate-700 text-white text-xs font-bold tabular-nums focus:outline-none focus:border-emerald-400"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-300 font-semibold">Horizonte de carga:</span>
                  <div className="inline-flex rounded-lg bg-slate-800 p-0.5 border border-slate-700">
                    <button
                      type="button"
                      onClick={() => setHorizonte('1a')}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-bold cursor-pointer ${
                        horizonte === '1a' ? 'bg-emerald-500 text-slate-950' : 'text-slate-300'
                      }`}
                    >
                      1 Año
                    </button>
                    <button
                      type="button"
                      onClick={() => setHorizonte('3a')}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-bold cursor-pointer ${
                        horizonte === '3a' ? 'bg-emerald-500 text-slate-950' : 'text-slate-300'
                      }`}
                    >
                      3 Años
                    </button>
                  </div>
                </div>
              </div>
            )}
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
              <span>{loadingIa ? 'Evaluando negocio...' : 'Evaluar Plan con IA'}</span>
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

        {/* COLUMNA DERECHA (7 cols): Cómo se reparte tu negocio en Cabezas, ARS y USD */}
        <div className="lg:col-span-7 space-y-4">
          <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-6">
            {/* 3 KPIs CON DOBLE MONEDA (ARS protagonista + USD debajo) */}
            <div className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-slate-200">
              <div className="pb-4 sm:pb-0 sm:pr-4">
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Ingresos Netos ({sim.totalCabezasVender} cab.)
                </div>
                <div className="text-xl sm:text-2xl font-black text-slate-950 mt-1 tabular-nums tracking-tight">
                  ${sim.ingresoAnualArs.toLocaleString('es-AR')}
                </div>
                <div className="text-xs font-bold text-emerald-700 mt-0.5 tabular-nums">
                  USD {sim.ingresoAnualUsd.toLocaleString('es-AR')}
                </div>
              </div>

              <div className="py-4 sm:py-0 sm:px-4">
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Equilibrio Estructura
                </div>
                <div className="text-xl sm:text-2xl font-black text-slate-950 mt-1 tabular-nums tracking-tight">
                  {sim.cabezasEquilibrio.toLocaleString('es-AR')} cab.
                </div>
                <div className="text-xs font-semibold text-slate-600 mt-0.5 tabular-nums">
                  ${sim.estArs.toLocaleString('es-AR')} · USD {sim.estUsd.toLocaleString('es-AR')}
                </div>
              </div>

              <div className="pt-4 sm:pt-0 sm:pl-4">
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    Margen Libre Real
                  </span>
                  <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${sim.estadoCarga.cls}`}>
                    {sim.finalAnio.cargaCabHa} cab/ha
                  </span>
                </div>
                <div
                  className={`text-xl sm:text-2xl font-black mt-1 tabular-nums tracking-tight ${
                    sim.margenAnualArs >= 0 ? 'text-emerald-700' : 'text-rose-700'
                  }`}
                >
                  {sim.cabezasLibres >= 0 ? '+' : ''}
                  {sim.cabezasLibres.toLocaleString('es-AR')} cab.
                </div>
                <div className="text-xs font-bold text-slate-700 mt-0.5 tabular-nums">
                  {sim.margenAnualArs >= 0 ? '+' : '-'}${Math.abs(sim.margenAnualArs).toLocaleString('es-AR')} (USD{' '}
                  {Math.abs(sim.margenAnualUsd).toLocaleString('es-AR')})
                </div>
              </div>
            </div>

            {/* BARRA VISUAL: RADIOGRAFÍA DEL RODEO VENDIDO */}
            <div className="pt-5 border-t border-slate-100 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="text-sm font-extrabold text-slate-950">
                    Radiografía del Rodeo Vendido ({sim.totalCabezasVender.toLocaleString('es-AR')} cab. + {sim.guardados.toLocaleString('es-AR')} guardadas)
                  </h4>
                  <p className="text-xs text-slate-600">
                    A dónde va exactamente cada animal vendido y cada peso generado.
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setPctReinversion(50);
                      setPctReserva(30);
                      setPctRetiro(20);
                    }}
                    className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold cursor-pointer"
                  >
                    50 / 30 / 20
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPctReinversion(40);
                      setPctReserva(45);
                      setPctRetiro(15);
                    }}
                    className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold cursor-pointer"
                  >
                    Conservador
                  </button>
                </div>
              </div>

              {/* Barra horizontal segmentada grande */}
              <div className="h-4 rounded-xl overflow-hidden flex bg-slate-100">
                {sim.barEstructura > 0 && (
                  <div className="bg-slate-600 transition-all" style={{ width: `${sim.barEstructura}%` }} title="Pagan Estructura" />
                )}
                {sim.barReinv > 0 && (
                  <div className="bg-sky-600 transition-all" style={{ width: `${sim.barReinv}%` }} title="Reinversión Campo" />
                )}
                {sim.barRes > 0 && (
                  <div className="bg-amber-500 transition-all" style={{ width: `${sim.barRes}%` }} title="Reserva Invierno" />
                )}
                {sim.barRet > 0 && (
                  <div className="bg-emerald-600 transition-all" style={{ width: `${sim.barRet}%` }} title="Retiro / Ganancia Libre" />
                )}
              </div>

              {/* 4 bloques de desglose con inputs de % */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs tabular-nums">
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80 space-y-1">
                  <div className="flex items-center gap-1.5 font-bold text-slate-700">
                    <span className="w-2.5 h-2.5 rounded-sm bg-slate-600" />
                    Pagan Estructura
                  </div>
                  <div className="text-base font-black text-slate-950">{sim.cabezasEquilibrio} cab.</div>
                  <div className="text-[11px] font-semibold text-slate-700">${sim.estArs.toLocaleString('es-AR')}</div>
                  <div className="text-[10px] text-slate-500">USD {sim.estUsd.toLocaleString('es-AR')}</div>
                </div>

                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80 space-y-1">
                  <div className="flex items-center justify-between gap-1">
                    <span className="inline-flex items-center gap-1.5 font-bold text-slate-700">
                      <span className="w-2.5 h-2.5 rounded-sm bg-sky-600" />
                      Reinversión
                    </span>
                    <FormattedNumberInput
                      value={pctReinversion}
                      onChange={(val) => setPctReinversion(val)}
                      allowDecimals={false}
                      className="w-12 px-1.5 py-0.5 rounded-md border border-slate-300 bg-white text-[11px] font-bold text-right text-slate-950"
                    />
                  </div>
                  <div className="text-base font-black text-sky-700">{sim.cabReinversion} cab.</div>
                  <div className="text-[11px] font-semibold text-slate-700">${sim.reinversionArs.toLocaleString('es-AR')}</div>
                  <div className="text-[10px] text-slate-500">USD {sim.reinversionUsd.toLocaleString('es-AR')}</div>
                </div>

                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80 space-y-1">
                  <div className="flex items-center justify-between gap-1">
                    <span className="inline-flex items-center gap-1.5 font-bold text-slate-700">
                      <span className="w-2.5 h-2.5 rounded-sm bg-amber-500" />
                      Reserva
                    </span>
                    <FormattedNumberInput
                      value={pctReserva}
                      onChange={(val) => setPctReserva(val)}
                      allowDecimals={false}
                      className="w-12 px-1.5 py-0.5 rounded-md border border-slate-300 bg-white text-[11px] font-bold text-right text-slate-950"
                    />
                  </div>
                  <div className="text-base font-black text-amber-700">{sim.cabReserva} cab.</div>
                  <div className="text-[11px] font-semibold text-slate-700">${sim.reservaArs.toLocaleString('es-AR')}</div>
                  <div className="text-[10px] text-slate-500">USD {sim.reservaUsd.toLocaleString('es-AR')}</div>
                </div>

                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80 space-y-1">
                  <div className="flex items-center justify-between gap-1">
                    <span className="inline-flex items-center gap-1.5 font-bold text-slate-700">
                      <span className="w-2.5 h-2.5 rounded-sm bg-emerald-600" />
                      Retiro Libre
                    </span>
                    <FormattedNumberInput
                      value={pctRetiro}
                      onChange={(val) => setPctRetiro(val)}
                      allowDecimals={false}
                      className="w-12 px-1.5 py-0.5 rounded-md border border-slate-300 bg-white text-[11px] font-bold text-right text-slate-950"
                    />
                  </div>
                  <div className="text-base font-black text-emerald-700">{sim.cabRetiro} cab.</div>
                  <div className="text-[11px] font-semibold text-slate-700">${sim.retiroArs.toLocaleString('es-AR')}</div>
                  <div className="text-[10px] text-slate-500">USD {sim.retiroUsd.toLocaleString('es-AR')}</div>
                </div>
              </div>

              {sim.sumaPct !== 100 && (
                <div className="text-[11px] font-bold text-amber-700 tabular-nums">
                  ⚠ La suma de Reinversión + Reserva + Retiro es {sim.sumaPct}% (ajustá para sumar 100%).
                </div>
              )}
            </div>

            {/* PROYECCIÓN A 3 AÑOS (ARS y USD) */}
            <div className="pt-4 border-t border-slate-100 overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs tabular-nums">
                <thead>
                  <tr className="text-[11px] font-bold uppercase tracking-wider text-slate-500 border-b border-slate-100">
                    <th className="py-2">Horizonte</th>
                    <th className="py-2 text-right">Stock Cierre</th>
                    <th className="py-2 text-right">Vendidas</th>
                    <th className="py-2 text-right">Margen ARS</th>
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
                      <td className="py-2.5 text-right text-slate-800">{a.stockCierre.toLocaleString('es-AR')} cab.</td>
                      <td className="py-2.5 text-right text-slate-700">{a.vendidas.toLocaleString('es-AR')}</td>
                      <td className={`py-2.5 text-right font-bold ${a.margenArs >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                        {a.margenArs >= 0 ? '+' : '-'}${Math.abs(a.margenArs).toLocaleString('es-AR')}
                      </td>
                      <td className="py-2.5 text-right text-slate-700">
                        {a.margenUsd >= 0 ? '+' : '-'}USD {Math.abs(a.margenUsd).toLocaleString('es-AR')}
                      </td>
                      <td className="py-2.5 text-right text-slate-800">{a.cargaCabHa} cab/ha</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* EVALUACIÓN IA INTEGRADA (4 BLOQUES LIMPIOS) */}
            {dictamenIa && (
              <div className="pt-5 border-t border-slate-200 space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-emerald-700" />
                    <h4 className="text-sm font-black text-slate-950">Diagnóstico Ejecutivo IA</h4>
                  </div>
                  <span className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full border ${semaforoCls}`}>
                    {dictamenIa.semaforo === 'riesgo'
                      ? 'Riesgo Detectado'
                      : dictamenIa.semaforo === 'ajustado'
                      ? 'Escenario Ajustado'
                      : 'Plan Sólido'}
                  </span>
                </div>

                {dictamenIa.titular && (
                  <p className="text-sm font-bold text-slate-900 leading-snug">{dictamenIa.titular}</p>
                )}

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                  <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80 space-y-1">
                    <div className="text-[11px] font-extrabold uppercase tracking-wider text-slate-600">
                      Caja & Sensibilidad (-15% precio)
                    </div>
                    <p className="text-slate-800 leading-relaxed">{dictamenIa.caja_y_sensibilidad}</p>
                  </div>
                  <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80 space-y-1">
                    <div className="text-[11px] font-extrabold uppercase tracking-wider text-slate-600">
                      Hacienda & Pasto (Las Flores)
                    </div>
                    <p className="text-slate-800 leading-relaxed">{dictamenIa.balance_hacienda_pasto}</p>
                  </div>
                  {Array.isArray(dictamenIa.decisiones_concretas) && dictamenIa.decisiones_concretas.length > 0 && (
                    <div className="md:col-span-2 p-3.5 rounded-xl bg-emerald-50/60 border border-emerald-200/80 space-y-1">
                      <div className="text-[11px] font-extrabold uppercase tracking-wider text-emerald-900">
                        Decisiones Concretas
                      </div>
                      <ul className="space-y-1 text-slate-800 list-disc pl-4">
                        {dictamenIa.decisiones_concretas.map((dec, idx) => (
                          <li key={idx} className="leading-snug font-medium">
                            {dec}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* ESCENARIOS GUARDADOS */}
          {escenariosGuardados.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-bold text-slate-500">Guardados:</span>
              {escenariosGuardados.map((esc) => (
                <div
                  key={esc.id}
                  onClick={() => {
                    if (esc.estructuraArs) setEstructuraArs(esc.estructuraArs);
                    if (esc.ternerosGuardados != null) setTernerosGuardados(esc.ternerosGuardados);
                    if (esc.vacasCutVenta != null) setVacasCutVenta(esc.vacasCutVenta);
                    if (esc.pesoMixKg) setPesoMixKg(esc.pesoMixKg);
                    if (esc.precioNetoKgArs) setPrecioNetoKgArs(esc.precioNetoKgArs);
                    if (esc.pctDestete) setPctDestete(esc.pctDestete);
                    if (esc.pctReinversion != null) setPctReinversion(esc.pctReinversion);
                    if (esc.pctReserva != null) setPctReserva(esc.pctReserva);
                    if (esc.pctRetiro != null) setPctRetiro(esc.pctRetiro);
                    setDictamenIa(null);
                  }}
                  className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white border border-slate-200 hover:border-emerald-600 text-xs font-semibold text-slate-800 cursor-pointer transition"
                >
                  <span>{esc.nombre}</span>
                  <span className="text-[11px] text-emerald-700 font-bold tabular-nums">
                    USD {Math.abs(esc.margenAnualUsd || 0).toLocaleString('es-AR')}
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
