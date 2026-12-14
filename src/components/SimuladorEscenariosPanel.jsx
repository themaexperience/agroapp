import React, { useState, useMemo } from 'react';
import {
  Sparkles,
  Save,
  FileDown,
  RefreshCw,
  Trash2,
  RotateCcw,
  AlertTriangle,
  CheckCircle2,
  ShieldAlert,
} from 'lucide-react';
import { safeNum, safeDiv, resolveDolarVenta } from '../utils/valuationEngine.js';
import { callGeminiApi } from '../lib/geminiService.js';
import { exportarReporteEjecutivoEcoPDF } from '../utils/pdfTheme.js';
import FormattedNumberInput from './ui/FormattedNumberInput.jsx';

const STORAGE_KEY = 'san_jose_escenarios_simulador_v1';

const OBJETIVOS_RODEO = [
  {
    id: 'estabilizar',
    label: 'Estabilizar Rodeo',
    sub: 'Repone ~15% refugo anual',
    retencionSobreHembras: 0.36, // ~15% de vacas
    alerta: null,
  },
  {
    id: 'crecer',
    label: 'Retener para Crecer',
    sub: '+10% vientres/año',
    retencionSobreHembras: 0.62,
    alerta: null,
  },
  {
    id: 'liquidar',
    label: 'Liquidar Destete',
    sub: 'Máxima caja corta (sin reposición)',
    retencionSobreHembras: 0,
    alerta: 'Sin retención de vaquillonas: el plantel de vientres se reducirá ~15% anual.',
  },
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
  const basePesoKg =
    peActual.usaVentasReales && peActual.pesoPromedioVentaKg > 0
      ? peActual.pesoPromedioVentaKg
      : 200;
  const basePrecioKgArs = peActual.precioNetoKgArs || peActual.precioPromedioMagArsKg || 6774;

  const defaultDestete = 82;
  const calcProdSostenible = (vacas, destetePct, objId) => {
    const obj = OBJETIVOS_RODEO.find((o) => o.id === objId) || OBJETIVOS_RODEO[0];
    const terneros = Math.round(vacas * (destetePct / 100));
    const hembrasRetenidas = Math.round(terneros * 0.5 * obj.retencionSobreHembras);
    const refugoVacas = Math.round(vacas * 0.15);
    return Math.max(0, terneros - hembrasRetenidas + refugoVacas);
  };

  const [fuenteDatos, setFuenteDatos] = useState('reales'); // 'reales' | 'libre'
  const [objetivoRodeo, setObjetivoRodeo] = useState('estabilizar');
  const [pctDestete, setPctDestete] = useState(defaultDestete);
  const [estructuraUsd, setEstructuraUsd] = useState(baseGastoUsd);
  const [cabezasVentaAnio, setCabezasVentaAnio] = useState(() =>
    calcProdSostenible(vacasActivas, defaultDestete, 'estabilizar')
  );
  const [pesoMixKg, setPesoMixKg] = useState(basePesoKg);
  const [precioNetoKgArs, setPrecioNetoKgArs] = useState(basePrecioKgArs);

  // Asignación del Excedente Anual (% Reinversión / % Reserva / % Retiro)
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

  const cargaActual = Math.round(safeDiv(totalCabezasActivas, totalHectareas, 0) * 100) / 100;

  function cargarValoresReales() {
    setFuenteDatos('reales');
    setEstructuraUsd(baseGastoUsd);
    setPesoMixKg(basePesoKg);
    setPrecioNetoKgArs(basePrecioKgArs);
    setCabezasVentaAnio(calcProdSostenible(vacasActivas, safeNum(pctDestete, 82), objetivoRodeo));
    setDictamenIa(null);
  }

  function cargarUltimosValoresVenta() {
    setPesoMixKg(basePesoKg);
    setPrecioNetoKgArs(basePrecioKgArs);
    setDictamenIa(null);
  }

  function handleChangeObjetivo(objId) {
    setObjetivoRodeo(objId);
    const prodSost = calcProdSostenible(vacasActivas, safeNum(pctDestete, 82), objId);
    setCabezasVentaAnio(prodSost);
    setDictamenIa(null);
  }

  // Cálculo paso a paso Año 1, Año 2, Año 3
  const sim = useMemo(() => {
    const estUsd = Math.max(safeNum(estructuraUsd, 0), 0);
    const estArs = estUsd * tc;
    const cabVenta = Math.max(safeNum(cabezasVentaAnio, 0), 0);
    const peso = Math.max(safeNum(pesoMixKg, 0), 0);
    const precioKg = Math.max(safeNum(precioNetoKgArs, 0), 0);
    const destete = Math.min(Math.max(safeNum(pctDestete, 82), 40), 100);
    const obj = OBJETIVOS_RODEO.find((o) => o.id === objetivoRodeo) || OBJETIVOS_RODEO[0];

    const valorAnimalArs = peso * precioKg;
    const ingresoAnualArs = cabVenta * valorAnimalArs;
    const ingresoAnualUsd = safeDiv(ingresoAnualArs, tc, 0);
    const margenAnualUsd = ingresoAnualUsd - estUsd;

    const cabezasEquilibrio =
      valorAnimalArs > 0 && estArs > 0 ? Math.ceil(safeDiv(estArs, valorAnimalArs, 0)) : 0;
    const cabezasLibres = cabVenta - cabezasEquilibrio;

    const prodSostenible = calcProdSostenible(vacasActivas, destete, objetivoRodeo);
    const descapitalizacionCab = cabVenta - prodSostenible;

    const anios = [];
    let stockInicio = totalCabezasActivas;
    let vacasInicio = vacasActivas > 0 ? vacasActivas : Math.round(totalCabezasActivas * 0.49);

    for (let y = 1; y <= 3; y++) {
      const ternerosLogrados = Math.round(vacasInicio * (destete / 100));
      const hembrasRetenidas = Math.round(ternerosLogrados * 0.5 * obj.retencionSobreHembras);
      const refugoVacas = Math.round(vacasInicio * 0.15);
      const mortandad = Math.round(stockInicio * 0.02);
      const stockCierre = Math.max(100, Math.round(stockInicio + ternerosLogrados - cabVenta - mortandad));
      const vacasCierre = Math.max(
        100,
        Math.round(vacasInicio + hembrasRetenidas - refugoVacas - Math.round(vacasInicio * 0.02))
      );
      const cargaCabHa = Math.round(safeDiv(stockCierre, totalHectareas, 0) * 100) / 100;
      const evTotal = Math.round(vacasCierre * 1.0 + Math.max(stockCierre - vacasCierre, 0) * 0.55);
      const cargaEvHa = Math.round(safeDiv(evTotal, totalHectareas, 0) * 100) / 100;

      anios.push({
        anio: y,
        stockCierre,
        vacasCierre,
        ventas: cabVenta,
        margenUsd: Math.round(margenAnualUsd),
        cargaCabHa,
        cargaEvHa,
      });

      stockInicio = stockCierre;
      vacasInicio = vacasCierre;
    }

    const finalAnio = anios[2];
    const estadoCarga =
      finalAnio.cargaCabHa > 1.15
        ? { label: 'Sobrecarga', cls: 'bg-rose-50 text-rose-700 border-rose-200' }
        : finalAnio.cargaCabHa > 1.0
        ? { label: 'Ajustada', cls: 'bg-amber-50 text-amber-800 border-amber-200' }
        : { label: 'Óptima', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' };

    // Sensibilidad rápida: -15% precio y +10% estructura
    const eqStressPrecio =
      valorAnimalArs * 0.85 > 0 && estArs > 0 ? Math.ceil(safeDiv(estArs, valorAnimalArs * 0.85, 0)) : 0;
    const eqStressEstructura =
      valorAnimalArs > 0 && estArs * 1.1 > 0 ? Math.ceil(safeDiv(estArs * 1.1, valorAnimalArs, 0)) : 0;

    // Reparto del Excedente Anual (USD)
    const excedentePositivoUsd = Math.max(Math.round(margenAnualUsd), 0);
    const pReinv = Math.max(safeNum(pctReinversion, 0), 0);
    const pRes = Math.max(safeNum(pctReserva, 0), 0);
    const pRet = Math.max(safeNum(pctRetiro, 0), 0);
    const sumaPctExcedente = pReinv + pRes + pRet;
    const baseNorm = sumaPctExcedente > 0 ? sumaPctExcedente : 100;
    const reinversionUsd = Math.round(excedentePositivoUsd * (pReinv / 100));
    const reservaUsd = Math.round(excedentePositivoUsd * (pRes / 100));
    const retiroUsd = Math.round(excedentePositivoUsd * (pRet / 100));

    return {
      estUsd,
      ingresoAnualUsd: Math.round(ingresoAnualUsd),
      margenAnualUsd: Math.round(margenAnualUsd),
      cabezasEquilibrio,
      cabezasLibres,
      prodSostenible,
      descapitalizacionCab,
      anios,
      finalAnio,
      estadoCarga,
      objetivoObj: obj,
      eqStressPrecio,
      eqStressEstructura,
      excedentePositivoUsd,
      sumaPctExcedente,
      reinversionUsd,
      reservaUsd,
      retiroUsd,
      barReinv: (pReinv / baseNorm) * 100,
      barRes: (pRes / baseNorm) * 100,
      barRet: (pRet / baseNorm) * 100,
    };
  }, [
    estructuraUsd,
    cabezasVentaAnio,
    pesoMixKg,
    precioNetoKgArs,
    pctDestete,
    objetivoRodeo,
    pctReinversion,
    pctReserva,
    pctRetiro,
    tc,
    totalCabezasActivas,
    vacasActivas,
    totalHectareas,
  ]);

  async function handleEvaluarConIA() {
    setLoadingIa(true);
    try {
      const promptCompacto = [
        `CAMPO: Estancia San José (Cuenca del Salado, Las Flores, Bs. As., ${Math.round(totalHectareas)} ha).`,
        `HOY REAL: ${totalCabezasActivas} cab (${vacasActivas} vacas, ${cargaActual} cab/ha). Estructura USD ${baseGastoUsd}/año. Ref últimas ventas: ${basePesoKg} kg/cab a $${basePrecioKgArs}/kg.`,
        `ESCENARIO SIMULADO: Objetivo "${sim.objetivoObj.label}", Destete ${pctDestete}%. Estructura USD ${sim.estUsd}/año. Ventas ${cabezasVentaAnio} cab/año (Prod. sostenible: ${sim.prodSostenible} cab/año, desvío: ${sim.descapitalizacionCab} cab). Mix ${pesoMixKg} kg a $${precioNetoKgArs}/kg -> Ingreso USD ${sim.ingresoAnualUsd}/año, Margen USD ${sim.margenAnualUsd}/año. Equilibrio ${sim.cabezasEquilibrio} cab (${sim.cabezasLibres} libres). Stress -15% precio => equilibrio ${sim.eqStressPrecio} cab; Stress +10% estructura => equilibrio ${sim.eqStressEstructura} cab. Stock Año 3: ${sim.finalAnio.stockCierre} cab (${sim.finalAnio.cargaCabHa} cab/ha, ${sim.finalAnio.cargaEvHa} EV/ha).`,
        `REPARTO DEL EXCEDENTE PROPUESTO: Reinversión ${pctReinversion}% (USD ${sim.reinversionUsd}), Reserva Operativa ${pctReserva}% (USD ${sim.reservaUsd}), Retiro Socios ${pctRetiro}% (USD ${sim.retiroUsd}). Evaluá críticamente si ese retiro es sostenible según la carga animal y una baja del 15% en el precio del ternero.`,
        `Devolvé ÚNICAMENTE un JSON válido (sin markdown ni texto extra) con esta estructura exacta:`,
        `{`,
        `  "semaforo": "solido" | "ajustado" | "riesgo",`,
        `  "titular": "1 frase directa y crítica de diagnóstico",`,
        `  "caja_y_sensibilidad": "Análisis numérico de qué pasa si el precio baja 15% o estructura sube 10% (2-3 líneas)",`,
        `  "balance_hacienda_pasto": "Si la extracción es sostenible respecto al destete y si la carga resiste el invierno en Las Flores (2-3 líneas)",`,
        `  "decisiones_concretas": ["Decisión 1 accionable sobre categorías/peso", "Decisión 2 accionable", "Decisión 3 accionable"]`,
        `}`,
      ].join('\n');

      const res = await callGeminiApi({
        prompt: promptCompacto,
        systemPrompt:
          'Sos un asesor económico-ganadero senior especialista en Cuenca del Salado (Las Flores, Bs. As.). Sé crítico, numérico y riguroso. Evitá frases vacías o aduladoras.',
        model: 'gemini-2.5-flash',
        responseJson: true,
        temperature: 0.3,
        maxOutputTokens: 700,
        tools: null,
      });

      const rawText = typeof res === 'string' ? res : res?.text || JSON.stringify(res);
      let parsed = null;
      try {
        const cleaned = rawText.replace(/```json|```/gi, '').trim();
        parsed = JSON.parse(cleaned);
      } catch {
        parsed = {
          semaforo: sim.margenAnualUsd > 0 && sim.descapitalizacionCab <= 0 ? 'solido' : 'ajustado',
          titular: 'Diagnóstico generado sobre el escenario actual',
          caja_y_sensibilidad: rawText,
          balance_hacienda_pasto: `Carga proyectada Año 3: ${sim.finalAnio.cargaCabHa} cab/ha (${sim.finalAnio.cargaEvHa} EV/ha).`,
          decisiones_concretas: [],
        };
      }
      setDictamenIa(parsed);
    } catch (err) {
      notify?.(`No se pudo generar el diagnóstico IA: ${err?.message || err}`, 'error');
    } finally {
      setLoadingIa(false);
    }
  }

  function handleGuardarEscenario() {
    const nuevo = {
      id: `esc_${Date.now()}`,
      nombre: `${sim.objetivoObj.label} (${safeNum(cabezasVentaAnio, 0)} cab.)`,
      estructuraUsd: sim.estUsd,
      cabezasVentaAnio: safeNum(cabezasVentaAnio, 0),
      pesoMixKg: safeNum(pesoMixKg, 200),
      precioNetoKgArs: safeNum(precioNetoKgArs, 0),
      pctDestete: safeNum(pctDestete, 82),
      objetivoRodeo,
      margenAnualUsd: sim.margenAnualUsd,
      cabezasEquilibrio: sim.cabezasEquilibrio,
      cargaCabHa: sim.finalAnio.cargaCabHa,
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
      title: `PLANIFICADOR DE ESCENARIOS — ${sim.objetivoObj.label.toUpperCase()}`,
      subtitle: `Establecimiento San José · Destete ${pctDestete}% · Dólar Ref: $${tc.toLocaleString('es-AR')}`,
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
          label: 'Carga Año 3',
          value: `${sim.finalAnio.cargaCabHa} cab/ha`,
          sub: `${sim.finalAnio.cargaEvHa} EV/ha · ${sim.finalAnio.stockCierre.toLocaleString('es-AR')} cab.`,
        },
      ],
      columns: [
        { header: 'Horizonte', width: 26, align: 'left' },
        { header: 'Stock Cierre', width: 38, align: 'right' },
        { header: 'Ventas (cab)', width: 32, align: 'right' },
        { header: 'Margen USD', width: 44, align: 'right' },
        { header: 'Carga (cab/ha)', width: 42, align: 'right' },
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

  const maxUsdBar = Math.max(baseIngresoUsd, baseGastoUsd, sim.ingresoAnualUsd, sim.estUsd, 1);
  const maxVentasBar = Math.max(baseVentasCab, safeNum(cabezasVentaAnio, 0), sim.prodSostenible, 1);
  const maxCargaBar = Math.max(cargaActual, sim.finalAnio.cargaCabHa, 1.3);

  const semaforoStyle =
    dictamenIa?.semaforo === 'riesgo'
      ? { label: 'Riesgo Detectado', cls: 'bg-rose-100 text-rose-900 border-rose-300', icon: ShieldAlert }
      : dictamenIa?.semaforo === 'ajustado'
      ? { label: 'Escenario Ajustado', cls: 'bg-amber-100 text-amber-900 border-amber-300', icon: AlertTriangle }
      : { label: 'Plan Sólido', cls: 'bg-emerald-100 text-emerald-900 border-emerald-300', icon: CheckCircle2 };

  return (
    <div className="space-y-5">
      {/* SPLIT-VIEW 2 COLUMNAS: PANEL OSCURO (5) + TABLERO BLANCO INTEGRADO (7) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* COLUMNA IZQUIERDA (5 cols): Panel de Control Oscuro */}
        <div className="lg:col-span-5 bg-slate-900 text-white rounded-2xl p-6 space-y-5 shadow-md">
          {/* Selector de Fuente de Datos */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-widest text-emerald-400">
                Planificador de Escenarios
              </span>
              <span className="text-[11px] text-slate-400 tabular-nums">
                {totalHectareas.toLocaleString('es-AR', { maximumFractionDigits: 1 })} ha
              </span>
            </div>

            <div className="grid grid-cols-2 gap-1.5 bg-slate-800 p-1 rounded-xl border border-slate-700">
              <button
                type="button"
                onClick={cargarValoresReales}
                className={`py-1.5 px-2 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                  fuenteDatos === 'reales'
                    ? 'bg-emerald-500 text-slate-950'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                Datos Reales (Período)
              </button>
              <button
                type="button"
                onClick={() => setFuenteDatos('libre')}
                className={`py-1.5 px-2 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                  fuenteDatos === 'libre'
                    ? 'bg-emerald-500 text-slate-950'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                Simulación Libre
              </button>
            </div>
          </div>

          {/* Inputs con FormattedNumberInput (puntos de miles en vivo) */}
          <div className="space-y-3.5">
            <div>
              <div className="flex items-center justify-between text-xs mb-1">
                <label className="font-semibold text-slate-200">1. Estructura Anual (USD)</label>
                <span className="text-[11px] text-slate-400 tabular-nums">
                  Real: USD {baseGastoUsd.toLocaleString('es-AR')}
                </span>
              </div>
              <FormattedNumberInput
                value={estructuraUsd}
                onChange={(val) => {
                  setFuenteDatos('libre');
                  setEstructuraUsd(val);
                }}
                allowDecimals={false}
                className="w-full px-3.5 py-2 rounded-xl bg-slate-800 border border-slate-700 text-white text-sm font-bold tabular-nums focus:outline-none focus:border-emerald-400"
              />
            </div>

            <div>
              <div className="flex items-center justify-between text-xs mb-1">
                <label className="font-semibold text-slate-200">2. Cabezas a Vender / Año</label>
                <span className="text-[11px] text-emerald-400 tabular-nums">
                  Prod. sostenible: {sim.prodSostenible.toLocaleString('es-AR')} cab./año
                </span>
              </div>
              <FormattedNumberInput
                value={cabezasVentaAnio}
                onChange={(val) => {
                  setFuenteDatos('libre');
                  setCabezasVentaAnio(val);
                }}
                allowDecimals={false}
                className="w-full px-3.5 py-2 rounded-xl bg-slate-800 border border-slate-700 text-white text-sm font-bold tabular-nums focus:outline-none focus:border-emerald-400"
              />
              {sim.descapitalizacionCab > 0 && (
                <p className="text-[11px] text-amber-300 mt-1 tabular-nums">
                  ⚠ +{sim.descapitalizacionCab.toLocaleString('es-AR')} cab. por encima de la producción sostenible (descapitalización)
                </p>
              )}
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-200 mb-1">
                  3. Peso Promedio (kg/cab)
                </label>
                <FormattedNumberInput
                  value={pesoMixKg}
                  onChange={(val) => {
                    setFuenteDatos('libre');
                    setPesoMixKg(val);
                  }}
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
                  onChange={(val) => {
                    setFuenteDatos('libre');
                    setPrecioNetoKgArs(val);
                  }}
                  allowDecimals={false}
                  className="w-full px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-white text-sm font-bold tabular-nums focus:outline-none focus:border-emerald-400"
                />
              </div>
            </div>

            {/* Referencia últimas ventas + botón 1 clic */}
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-800/70 border border-slate-700/80 text-[11px]">
              <span className="text-slate-300 tabular-nums">
                Ref. últimas ventas: <strong className="text-white">{basePesoKg} kg/cab</strong> ·{' '}
                <strong className="text-white">${basePrecioKgArs.toLocaleString('es-AR')}/kg</strong>
              </span>
              <button
                type="button"
                onClick={cargarUltimosValoresVenta}
                className="inline-flex items-center gap-1 text-emerald-400 hover:text-emerald-300 font-bold cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                Cargar últimos valores
              </button>
            </div>

            {/* % Destete Esperado */}
            <div>
              <div className="flex items-center justify-between text-xs mb-1">
                <label className="font-semibold text-slate-200">5. % Destete Esperado</label>
                <span className="text-[11px] text-slate-400 tabular-nums">
                  Sobre {vacasActivas.toLocaleString('es-AR')} vacas
                </span>
              </div>
              <FormattedNumberInput
                value={pctDestete}
                onChange={(val) => {
                  setFuenteDatos('libre');
                  setPctDestete(val);
                }}
                allowDecimals={false}
                className="w-full px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-white text-sm font-bold tabular-nums focus:outline-none focus:border-emerald-400"
              />
            </div>

            {/* Objetivo de Rodeo (Reposición) */}
            <div>
              <label className="block text-xs font-semibold text-slate-200 mb-1.5">
                6. Objetivo de Rodeo (Reposición)
              </label>
              <div className="space-y-1.5">
                {OBJETIVOS_RODEO.map((obj) => (
                  <button
                    key={obj.id}
                    type="button"
                    onClick={() => handleChangeObjetivo(obj.id)}
                    className={`w-full px-3 py-2 rounded-xl text-left border transition cursor-pointer ${
                      objetivoRodeo === obj.id
                        ? 'bg-emerald-500/20 text-emerald-200 border-emerald-500/70'
                        : 'bg-slate-800/80 text-slate-300 border-slate-700 hover:bg-slate-800'
                    }`}
                  >
                    <div className="text-xs font-bold">{obj.label}</div>
                    <div className="text-[11px] opacity-80">{obj.sub}</div>
                  </button>
                ))}
              </div>
              {sim.objetivoObj.alerta && (
                <div className="mt-2 px-3 py-2 rounded-xl bg-amber-500/15 border border-amber-500/40 text-[11px] text-amber-200">
                  ⚠ {sim.objetivoObj.alerta}
                </div>
              )}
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
              <span>{loadingIa ? 'Analizando sensibilidad...' : 'Evaluar Plan con IA'}</span>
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

        {/* COLUMNA DERECHA (7 cols): Tablero Blanco Unificado */}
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
                    Carga Año 3
                  </span>
                  <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${sim.estadoCarga.cls}`}>
                    {sim.estadoCarga.label}
                  </span>
                </div>
                <div className="text-2xl font-black text-slate-950 mt-1 tabular-nums tracking-tight">
                  {sim.finalAnio.cargaCabHa.toLocaleString('es-AR', { minimumFractionDigits: 2 })}{' '}
                  <span className="text-xs font-bold text-slate-600">cab/ha</span>
                </div>
                <div className="text-xs font-semibold text-slate-600 mt-0.5 tabular-nums">
                  {sim.finalAnio.cargaEvHa.toLocaleString('es-AR', { minimumFractionDigits: 2 })} EV/ha ·{' '}
                  {sim.finalAnio.stockCierre.toLocaleString('es-AR')} cab.
                </div>
              </div>
            </div>

            {/* BARRAS COMPARATIVAS: HOY REAL vs ESCENARIO PROYECTADO */}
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
                    Proyectado
                  </span>
                </div>
              </div>

              <div className="space-y-1.5 text-xs tabular-nums">
                <div className="flex justify-between font-semibold text-slate-700">
                  <span>Ingresos vs. Estructura (USD)</span>
                  <span>
                    Est. USD {sim.estUsd.toLocaleString('es-AR')} · Ing.{' '}
                    <strong className="text-emerald-700">USD {sim.ingresoAnualUsd.toLocaleString('es-AR')}</strong>
                  </span>
                </div>
                <div className="space-y-1">
                  <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                    <div className="h-full bg-slate-400 rounded-full" style={{ width: `${Math.min(100, (sim.estUsd / maxUsdBar) * 100)}%` }} />
                  </div>
                  <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                    <div className="h-full bg-emerald-600 rounded-full transition-all" style={{ width: `${Math.min(100, (sim.ingresoAnualUsd / maxUsdBar) * 100)}%` }} />
                  </div>
                </div>
              </div>

              <div className="space-y-1.5 text-xs tabular-nums">
                <div className="flex justify-between font-semibold text-slate-700">
                  <span>Ventas Proyectadas vs. Producción Sostenible</span>
                  <span>
                    Sost. {sim.prodSostenible.toLocaleString('es-AR')} →{' '}
                    <strong className="text-slate-950">{safeNum(cabezasVentaAnio, 0).toLocaleString('es-AR')} cab.</strong>
                  </span>
                </div>
                <div className="space-y-1">
                  <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                    <div className="h-full bg-slate-300 rounded-full" style={{ width: `${Math.min(100, (sim.prodSostenible / maxVentasBar) * 100)}%` }} />
                  </div>
                  <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                    <div className="h-full bg-sky-600 rounded-full transition-all" style={{ width: `${Math.min(100, (safeNum(cabezasVentaAnio, 0) / maxVentasBar) * 100)}%` }} />
                  </div>
                </div>
              </div>

              <div className="space-y-1.5 text-xs tabular-nums">
                <div className="flex justify-between font-semibold text-slate-700">
                  <span>Carga Animal (cab/ha)</span>
                  <span>
                    Hoy {cargaActual.toLocaleString('es-AR', { minimumFractionDigits: 2 })} →{' '}
                    <strong className="text-slate-950">
                      {sim.finalAnio.cargaCabHa.toLocaleString('es-AR', { minimumFractionDigits: 2 })} cab/ha
                    </strong>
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
                    <th className="py-2 text-right">Vientres</th>
                    <th className="py-2 text-right">Ventas</th>
                    <th className="py-2 text-right">Margen USD</th>
                    <th className="py-2 text-right">Carga</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {sim.anios.map((a) => (
                    <tr key={a.anio} className={a.anio === 3 ? 'bg-slate-50/80 font-bold' : ''}>
                      <td className="py-2.5 text-slate-900 font-bold">Año {a.anio}</td>
                      <td className="py-2.5 text-right text-slate-800">{a.stockCierre.toLocaleString('es-AR')} cab.</td>
                      <td className="py-2.5 text-right text-slate-700">{a.vacasCierre.toLocaleString('es-AR')}</td>
                      <td className="py-2.5 text-right text-slate-700">{a.ventas.toLocaleString('es-AR')}</td>
                      <td className={`py-2.5 text-right font-bold ${a.margenUsd >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                        {a.margenUsd >= 0 ? '+' : '-'}USD {Math.abs(a.margenUsd).toLocaleString('es-AR')}
                      </td>
                      <td className="py-2.5 text-right text-slate-800">{a.cargaCabHa} cab/ha</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* ASIGNACIÓN DEL EXCEDENTE ANUAL (Reinversión / Reserva / Retiro) */}
            <div className="border-t border-slate-200 pt-5 space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-900">
                    Asignación del Excedente Anual (
                    <span className={sim.margenAnualUsd >= 0 ? 'text-emerald-700' : 'text-rose-700'}>
                      {sim.margenAnualUsd >= 0 ? '+' : '-'}USD{' '}
                      {Math.abs(sim.margenAnualUsd).toLocaleString('es-AR')}
                    </span>
                    )
                  </h4>
                  <p className="text-[11px] text-slate-500">
                    Distribuí el margen libre entre campo, colchón de invierno y retiro sin descapitalizar.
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
                    className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold transition cursor-pointer"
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
                    className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold transition cursor-pointer"
                  >
                    Conservador
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-slate-700 inline-flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full bg-sky-600" />
                      Reinversión (%)
                    </span>
                    <strong className="text-sky-700 tabular-nums">
                      USD {sim.reinversionUsd.toLocaleString('es-AR')}
                    </strong>
                  </div>
                  <FormattedNumberInput
                    value={pctReinversion}
                    onChange={(val) => setPctReinversion(val)}
                    allowDecimals={false}
                    className="w-full px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-950 tabular-nums focus:outline-none focus:border-sky-600"
                  />
                  <div className="text-[10px] text-slate-500">Aguadas, pasturas, vientres</div>
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-slate-700 inline-flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full bg-amber-500" />
                      Reserva Op. (%)
                    </span>
                    <strong className="text-amber-700 tabular-nums">
                      USD {sim.reservaUsd.toLocaleString('es-AR')}
                    </strong>
                  </div>
                  <FormattedNumberInput
                    value={pctReserva}
                    onChange={(val) => setPctReserva(val)}
                    allowDecimals={false}
                    className="w-full px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-950 tabular-nums focus:outline-none focus:border-amber-500"
                  />
                  <div className="text-[10px] text-slate-500">Colchón invierno / pre-destete</div>
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-slate-700 inline-flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full bg-violet-600" />
                      Retiro Socios (%)
                    </span>
                    <strong className="text-violet-700 tabular-nums">
                      USD {sim.retiroUsd.toLocaleString('es-AR')}
                    </strong>
                  </div>
                  <FormattedNumberInput
                    value={pctRetiro}
                    onChange={(val) => setPctRetiro(val)}
                    allowDecimals={false}
                    className="w-full px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-950 tabular-nums focus:outline-none focus:border-violet-600"
                  />
                  <div className="text-[10px] text-slate-500">Distribuible sin descapitalizar</div>
                </div>
              </div>

              {sim.sumaPctExcedente !== 100 && (
                <div className="text-[11px] font-bold text-amber-700 tabular-nums">
                  ⚠ La suma actual es {sim.sumaPctExcedente}% (ajustá los porcentajes para sumar 100%).
                </div>
              )}

              <div className="h-2 rounded-full flex overflow-hidden bg-slate-100">
                <div className="bg-sky-600 transition-all" style={{ width: `${sim.barReinv}%` }} />
                <div className="bg-amber-500 transition-all" style={{ width: `${sim.barRes}%` }} />
                <div className="bg-violet-600 transition-all" style={{ width: `${sim.barRet}%` }} />
              </div>
            </div>

            {/* DIAGNÓSTICO EJECUTIVO IA INTEGRADO DENTRO DE LA TARJETA BLANCA (GRILLA 2x2) */}
            {dictamenIa && (
              <div className="pt-5 border-t border-slate-200 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-emerald-700" />
                    <h4 className="text-sm font-black text-slate-950">Diagnóstico Ejecutivo IA</h4>
                    <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 border border-slate-200">
                      Análisis de Sensibilidad
                    </span>
                  </div>
                  <span className={`inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-0.5 rounded-full border ${semaforoStyle.cls}`}>
                    {semaforoStyle.label}
                  </span>
                </div>

                {dictamenIa.titular && (
                  <p className="text-sm font-bold text-slate-900 leading-snug">
                    {dictamenIa.titular}
                  </p>
                )}

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                  <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80 space-y-1">
                    <div className="text-[11px] font-extrabold uppercase tracking-wider text-slate-600">
                      Caja & Sensibilidad (-15% precio / +10% est.)
                    </div>
                    <p className="text-slate-800 leading-relaxed">{dictamenIa.caja_y_sensibilidad}</p>
                  </div>

                  <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80 space-y-1">
                    <div className="text-[11px] font-extrabold uppercase tracking-wider text-slate-600">
                      Balance Hacienda & Pasto (Las Flores)
                    </div>
                    <p className="text-slate-800 leading-relaxed">{dictamenIa.balance_hacienda_pasto}</p>
                  </div>

                  {Array.isArray(dictamenIa.decisiones_concretas) && dictamenIa.decisiones_concretas.length > 0 && (
                    <div className="md:col-span-2 p-3.5 rounded-xl bg-emerald-50/60 border border-emerald-200/80 space-y-1.5">
                      <div className="text-[11px] font-extrabold uppercase tracking-wider text-emerald-900">
                        Decisiones Concretas Recomendadas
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

          {/* ESCENARIOS GUARDADOS COMPACTOS */}
          {escenariosGuardados.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-bold text-slate-500">Guardados:</span>
              {escenariosGuardados.map((esc) => (
                <div
                  key={esc.id}
                  onClick={() => {
                    setFuenteDatos('libre');
                    setEstructuraUsd(esc.estructuraUsd);
                    setCabezasVentaAnio(esc.cabezasVentaAnio);
                    setPesoMixKg(esc.pesoMixKg);
                    setPrecioNetoKgArs(esc.precioNetoKgArs);
                    setPctDestete(esc.pctDestete || 82);
                    setObjetivoRodeo(esc.objetivoRodeo || 'estabilizar');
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
