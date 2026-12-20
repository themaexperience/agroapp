import React, { useState, useMemo } from 'react';
import {
  Save,
  FileDown,
  Trash2,
  ChevronDown,
  ChevronUp,
  Settings2,
} from 'lucide-react';
import { safeNum, safeDiv, resolveDolarVenta } from '../utils/valuationEngine.js';
import { exportarReporteEjecutivoEcoPDF } from '../utils/pdfTheme.js';
import FormattedNumberInput from './ui/FormattedNumberInput.jsx';
import InfoTooltip from './InfoTooltip.jsx';

const STORAGE_KEY = 'san_jose_escenarios_simulador_v1';

export default function SimuladorEscenariosPanel({
  resumenFinanciero,
  totalCabezasActivas = 1996,
  vacasActivas = 978,
  totalHectareas = 2068.1,
  dolarRef = 1600,
  gastos = [],
  ventas = [],
  laboresSiembras = [],
  rodeos = [],
  potreros = [],
  eventosSanitarios = [],
  registrosLluvias = [],
  sharedCopilotMessages = null,
  onChangeSharedCopilotMessages = null,
  onSimuladorContextChange = null,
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

  const [monedaEstructura, setMonedaEstructura] = useState('ARS');
  const [horizonteAnios, setHorizonteAnios] = useState(1); // 1 | 2 | 3 (por defecto 1 Año)
  const [estructuraArs, setEstructuraArs] = useState(baseGastoArs);
  const [ternerosGuardados, setTernerosGuardados] = useState(200);
  const [pesoMixKg, setPesoMixKg] = useState(basePesoKg);
  const [precioNetoKgArs, setPrecioNetoKgArs] = useState(basePrecioKgArs);

  const [showSupuestos, setShowSupuestos] = useState(false);
  const [pctDestete, setPctDestete] = useState(82);
  const [vacasCutVenta, setVacasCutVenta] = useState(0);

  const [pctReinversion, setPctReinversion] = useState(50);
  const [pctReserva, setPctReserva] = useState(30);
  const [pctRetiro, setPctRetiro] = useState(20);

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

  // Evolución real campaña por campaña (Año 1, Año 2, Año 3)
  const sim = useMemo(() => {
    const estArs = Math.max(safeNum(estructuraArs, 0), 0);
    const estUsd = Math.round(safeDiv(estArs, tc, 0));
    const destete = Math.min(Math.max(safeNum(pctDestete, 82), 40), 100);
    const guardados = Math.max(safeNum(ternerosGuardados, 0), 0);
    const cutVenta = Math.max(safeNum(vacasCutVenta, 0), 0);
    const peso = Math.max(safeNum(pesoMixKg, 0), 0);
    const precioKg = Math.max(safeNum(precioNetoKgArs, 0), 0);
    const valorAnimalArs = peso * precioKg;

    const pReinv = Math.max(safeNum(pctReinversion, 0), 0);
    const pRes = Math.max(safeNum(pctReserva, 0), 0);
    const pRet = Math.max(safeNum(pctRetiro, 0), 0);
    const sumaPct = pReinv + pRes + pRet;

    const anios = [];
    let stockInicio = totalCabezasActivas;
    let vacasInicio = vacasActivas > 0 ? vacasActivas : Math.round(totalCabezasActivas * 0.49);

    for (let y = 1; y <= 3; y++) {
      const nacidosY = Math.round(vacasInicio * (destete / 100));
      const ternerosVendiblesY = Math.max(0, nacidosY - guardados);
      const vendidasY = ternerosVendiblesY + cutVenta;
      const ingresoYArs = Math.round(vendidasY * valorAnimalArs);
      const ingresoYUsd = Math.round(safeDiv(ingresoYArs, tc, 0));
      const margenYArs = ingresoYArs - estArs;
      const margenYUsd = Math.round(safeDiv(margenYArs, tc, 0));
      const eqCabY = valorAnimalArs > 0 && estArs > 0 ? Math.ceil(safeDiv(estArs, valorAnimalArs, 0)) : 0;
      const libresCabY = vendidasY - eqCabY;

      const margenPosArs = Math.max(margenYArs, 0);
      const reinvArs = Math.round(margenPosArs * (pReinv / 100));
      const resArs = Math.round(margenPosArs * (pRes / 100));
      const retArs = Math.round(margenPosArs * (pRet / 100));

      const cabLibresPos = Math.max(libresCabY, 0);
      const cabReinv = Math.round(cabLibresPos * (pReinv / 100));
      const cabRes = Math.round(cabLibresPos * (pRes / 100));
      const cabRet = Math.max(0, cabLibresPos - cabReinv - cabRes);

      // Dinámica real de plantel: ~85% de los guardados son hembras de reposición; ~15% refugo/mortandad de vacas
      const hembrasReposicion = Math.round(guardados * 0.85);
      const refugoYMortVacas = Math.max(cutVenta, Math.round(vacasInicio * 0.13)) + Math.round(vacasInicio * 0.02);
      const vacasCierre = Math.max(100, vacasInicio + hembrasReposicion - refugoYMortVacas);
      const mortandadTotal = Math.round(stockInicio * 0.02);
      const stockCierre = Math.max(100, Math.round(stockInicio + nacidosY - vendidasY - mortandadTotal));
      const cargaCabHa = Math.round(safeDiv(stockCierre, totalHectareas, 0) * 100) / 100;

      anios.push({
        anio: y,
        vacasInicio,
        vacasCierre,
        nacidos: nacidosY,
        ternerosVendibles: ternerosVendiblesY,
        vendidas: vendidasY,
        ingresoArs: ingresoYArs,
        ingresoUsd: ingresoYUsd,
        margenArs: margenYArs,
        margenUsd: margenYUsd,
        eqCab: eqCabY,
        libresCab: libresCabY,
        reinvArs,
        resArs,
        retArs,
        cabReinv,
        cabRes,
        cabRet,
        stockCierre,
        cargaCabHa,
      });

      vacasInicio = vacasCierre;
      stockInicio = stockCierre;
    }

    const anio1 = anios[0];
    const anio3 = anios[2];

    const aniosVisibles = anios.slice(0, horizonteAnios);
    const anioObjetivo = aniosVisibles[aniosVisibles.length - 1] || anios[0];

    const cajaLibreAcumArs = aniosVisibles.reduce((acc, a) => acc + a.margenArs, 0);
    const cajaLibreAcumUsd = aniosVisibles.reduce((acc, a) => acc + a.margenUsd, 0);
    const deltaStockCab = anioObjetivo.stockCierre - totalCabezasActivas;
    const capitalizacionArs = Math.round(deltaStockCab * valorAnimalArs);
    const capitalizacionUsd = Math.round(safeDiv(capitalizacionArs, tc, 0));

    const maxIngresoArs = Math.max(...aniosVisibles.map((a) => Math.max(a.ingresoArs, estArs)), 1);

    const estadoCarga =
      anioObjetivo.cargaCabHa > 1.15
        ? { label: 'Sobrecarga', cls: 'bg-rose-50 text-rose-700 border-rose-200' }
        : anioObjetivo.cargaCabHa > 1.0
        ? { label: 'Ajustada', cls: 'bg-amber-50 text-amber-800 border-amber-200' }
        : { label: 'Óptima', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' };

    return {
      estArs,
      estUsd,
      guardados,
      valorAnimalArs: Math.round(valorAnimalArs),
      sumaPct,
      anios: aniosVisibles,
      anio1,
      anio3,
      anioObjetivo,
      cajaLibreAcum3aArs: cajaLibreAcumArs,
      cajaLibreAcum3aUsd: cajaLibreAcumUsd,
      deltaStockCab,
      capitalizacionArs,
      capitalizacionUsd,
      maxIngresoArs,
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
    horizonteAnios,
    tc,
    totalCabezasActivas,
    vacasActivas,
    totalHectareas,
  ]);

  const simuladorContext = useMemo(() => {
    const a1 = sim.anio1;
    const a3 = sim.anio3;
    return [
      `Estructura anual supuesta: $${sim.estArs.toLocaleString('es-AR')} (USD ${sim.estUsd.toLocaleString('es-AR')}).`,
      `Terneros guardados/año: ${sim.guardados} cab. Destete: ${pctDestete}%. Precio: $${precioNetoKgArs}/kg · Peso mix: ${pesoMixKg} kg/cab.`,
      `Año 1: ${a1.vendidas} cab vendidas, Ingreso $${a1.ingresoArs.toLocaleString('es-AR')} (USD ${a1.ingresoUsd}), Equilibrio ${a1.eqCab} cab, Margen $${a1.margenArs.toLocaleString('es-AR')} (USD ${a1.margenUsd}).`,
      `Evolución 3 años: Vientres pasan de ${vacasActivas} a ${a3.vacasCierre}. Stock cierre Año 3: ${a3.stockCierre} cab (${a3.cargaCabHa} cab/ha). Caja libre acumulada 3 años: $${sim.cajaLibreAcum3aArs.toLocaleString('es-AR')} (USD ${sim.cajaLibreAcum3aUsd.toLocaleString('es-AR')}). Capitalización en hacienda: ${sim.deltaStockCab >= 0 ? '+' : ''}${sim.deltaStockCab} cab ($${sim.capitalizacionArs.toLocaleString('es-AR')} / USD ${sim.capitalizacionUsd.toLocaleString('es-AR')}).`,
      `Reparto margen: Reinversión ${pctReinversion}% (${a1.cabReinv} cab), Reserva ${pctReserva}% (${a1.cabRes} cab), Retiro ${pctRetiro}% (${a1.cabRet} cab).`,
    ].join(' ');
  }, [sim, pctDestete, precioNetoKgArs, pesoMixKg, vacasActivas, pctReinversion, pctReserva, pctRetiro]);

  React.useEffect(() => {
    onSimuladorContextChange?.(simuladorContext);
  }, [simuladorContext, onSimuladorContextChange]);

  function handleGuardarEscenario() {
    const nuevo = {
      id: `esc_${Date.now()}`,
      nombre: `Plan ${sim.anio1.vendidas}→${sim.anio3.vendidas} cab. (${sim.guardados} guard.)`,
      estructuraArs: sim.estArs,
      ternerosGuardados: sim.guardados,
      vacasCutVenta: safeNum(vacasCutVenta, 0),
      pesoMixKg: safeNum(pesoMixKg, 149),
      precioNetoKgArs: safeNum(precioNetoKgArs, 6774),
      pctDestete: safeNum(pctDestete, 82),
      pctReinversion: safeNum(pctReinversion, 50),
      pctReserva: safeNum(pctReserva, 30),
      pctRetiro: safeNum(pctRetiro, 20),
      caja3aUsd: sim.cajaLibreAcum3aUsd,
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
      title: 'PLANIFICACIÓN ESTRATÉGICA A 3 AÑOS (ARS / USD)',
      subtitle: `Establecimiento San José · Dólar Ref: $${tc.toLocaleString('es-AR')} · ${sim.guardados} terneros guardados/año`,
      kpis: [
        {
          label: 'Caja Libre Acum. (3 Años)',
          value: `$${(sim.cajaLibreAcum3aArs / 1_000_000).toLocaleString('es-AR', { maximumFractionDigits: 1 })}M`,
          sub: `USD ${sim.cajaLibreAcum3aUsd.toLocaleString('es-AR')}`,
        },
        {
          label: 'Capitalización Hacienda',
          value: `${sim.deltaStockCab >= 0 ? '+' : ''}${sim.deltaStockCab} cab.`,
          sub: `$${(sim.capitalizacionArs / 1_000_000).toLocaleString('es-AR', { maximumFractionDigits: 1 })}M (USD ${sim.capitalizacionUsd.toLocaleString('es-AR')})`,
        },
        {
          label: 'Evolución Vientres',
          value: `${vacasActivas} → ${sim.anio3.vacasCierre}`,
          sub: `Carga Año 3: ${sim.anio3.cargaCabHa} cab/ha`,
        },
      ],
      columns: [
        { header: 'Campaña', width: 22, align: 'left' },
        { header: 'Vientres', width: 24, align: 'right' },
        { header: 'Vendidas', width: 24, align: 'right' },
        { header: 'Margen ARS', width: 44, align: 'right' },
        { header: 'Margen USD', width: 36, align: 'right' },
        { header: 'Carga', width: 32, align: 'right' },
      ],
      rows: sim.anios.map((a) => [
        `Año ${a.anio}`,
        `${a.vacasCierre.toLocaleString('es-AR')}`,
        `${a.vendidas.toLocaleString('es-AR')} cab.`,
        `$${a.margenArs.toLocaleString('es-AR')}`,
        `USD ${a.margenUsd.toLocaleString('es-AR')}`,
        `${a.cargaCabHa} cab/ha`,
      ]),
      notify,
    });
  }

  return (
    <div className="space-y-6">
      {/* BANNER SUPERIOR DE VISIÓN A 3 AÑOS (El "Por Qué" del Plan) */}
      <div className="bg-emerald-950 text-white rounded-2xl px-5 py-4 border border-emerald-800 flex flex-wrap items-center justify-between gap-3">
        <div className="text-xs sm:text-sm font-medium leading-relaxed tabular-nums">
          <span className="text-emerald-300 font-extrabold uppercase tracking-wider text-[11px] mr-2">
            Visión 3 Campañas:
          </span>
          <strong className="text-white font-black">
            {sim.cajaLibreAcum3aArs >= 0 ? '+' : '-'}$
            {(Math.abs(sim.cajaLibreAcum3aArs) / 1_000_000).toLocaleString('es-AR', { maximumFractionDigits: 1 })}M acumulados
          </strong>{' '}
          <span className="text-emerald-200">(USD {sim.cajaLibreAcum3aUsd.toLocaleString('es-AR')})</span>
          <span className="mx-2 text-emerald-700">·</span>
          <span>
            Plantel:{' '}
            <strong className="text-white">
              {vacasActivas.toLocaleString('es-AR')} → {sim.anio3.vacasCierre.toLocaleString('es-AR')} vientres
            </strong>
          </span>
          <span className="mx-2 text-emerald-700">·</span>
          <span>
            Capitalización:{' '}
            <strong className="text-emerald-300">
              {sim.deltaStockCab >= 0 ? '+' : ''}${Math.round(sim.capitalizacionArs / 1_000_000).toLocaleString('es-AR')}M
            </strong>
          </span>
          <span className="mx-2 text-emerald-700">·</span>
          <span>
            Carga Año 3: <strong className="text-white">{sim.anio3.cargaCabHa} cab/ha</strong>
          </span>
        </div>
      </div>

      {/* SPLIT-VIEW 2 COLUMNAS */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* COLUMNA IZQUIERDA (5 cols): Panel Oscuro */}
        <div className="lg:col-span-5 bg-slate-900 text-white rounded-2xl p-6 space-y-5 shadow-md">
          <div className="flex items-center justify-between gap-2">
            <div>
              <span className="text-[11px] font-bold uppercase tracking-widest text-emerald-400">
                Parámetros del Plan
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

          {/* 1. Estructura Anual */}
          <div>
            <div className="flex items-center justify-between text-xs mb-1">
              <label className="font-semibold text-slate-200">1. Estructura Anual ({monedaEstructura})</label>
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

          {/* 2. Terneros que te guardás */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <label className="font-semibold text-slate-200">2. Terneros que te guardás / año</label>
              <span className="text-[11px] text-slate-400 tabular-nums">~85% hembras rep.</span>
            </div>
            <FormattedNumberInput
              value={ternerosGuardados}
              onChange={(val) => setTernerosGuardados(val)}
              allowDecimals={false}
              className="w-full px-3.5 py-2 rounded-xl bg-slate-800 border border-slate-700 text-white text-sm font-bold tabular-nums focus:outline-none focus:border-emerald-400"
            />
            <div className="px-3 py-2 rounded-xl bg-slate-800/75 border border-slate-700/80 text-[11px] text-slate-300 leading-relaxed tabular-nums">
              Año 1: <strong className="text-white">{vacasActivas}</strong> vacas ×{' '}
              <strong className="text-white">{pctDestete}%</strong> ={' '}
              <strong className="text-white">{sim.anio1.nacidos}</strong> nacidos −{' '}
              <strong className="text-amber-300">{sim.guardados}</strong> guardados ={' '}
              <strong className="text-emerald-400">{sim.anio1.vendidas} cab. vendibles</strong>
            </div>
          </div>

          {/* 3. Precio Neto y Peso Promedio */}
          <div className="space-y-2">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-200 mb-1">3a. Precio Neto ($/kg)</label>
                <FormattedNumberInput
                  value={precioNetoKgArs}
                  onChange={(val) => setPrecioNetoKgArs(val)}
                  allowDecimals={false}
                  className="w-full px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-white text-sm font-bold tabular-nums focus:outline-none focus:border-emerald-400"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-200 mb-1">3b. Peso Prom. (kg/cab)</label>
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
                Último remate (${basePrecioKgArs.toLocaleString('es-AR')} · {basePesoKg} kg)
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

          {/* Acordeón Supuestos Productivos */}
          <div className="border-t border-slate-800 pt-3">
            <button
              type="button"
              onClick={() => setShowSupuestos((v) => !v)}
              className="w-full flex items-center justify-between text-xs font-bold text-slate-300 hover:text-white transition cursor-pointer"
            >
              <span className="inline-flex items-center gap-1.5">
                <Settings2 className="w-3.5 h-3.5 text-emerald-400" />
                Supuestos Productivos (% Destete · Vacas CUT)
              </span>
              {showSupuestos ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            </button>

            {showSupuestos && (
              <div className="mt-3 grid grid-cols-2 gap-3 pt-1">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">% Destete Esperado</label>
                  <FormattedNumberInput
                    value={pctDestete}
                    onChange={(val) => setPctDestete(val)}
                    allowDecimals={false}
                    className="w-full px-3 py-1.5 rounded-xl bg-slate-800 border border-slate-700 text-white text-xs font-bold tabular-nums focus:outline-none focus:border-emerald-400"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">Vacas CUT / Refugo</label>
                  <FormattedNumberInput
                    value={vacasCutVenta}
                    onChange={(val) => setVacasCutVenta(val)}
                    allowDecimals={false}
                    className="w-full px-3 py-1.5 rounded-xl bg-slate-800 border border-slate-700 text-white text-xs font-bold tabular-nums focus:outline-none focus:border-emerald-400"
                  />
                </div>
              </div>
            )}
          </div>

          {/* Acciones Guardar & PDF */}
          <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-800">
            <button
              type="button"
              onClick={handleGuardarEscenario}
              className="flex-1 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 transition cursor-pointer"
            >
              <Save className="w-3.5 h-3.5 text-emerald-400" />
              Guardar Escenario
            </button>
            <button
              type="button"
              onClick={handleExportarPDF}
              className="flex-1 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 transition cursor-pointer"
            >
              <FileDown className="w-3.5 h-3.5 text-emerald-400" />
              Exportar PDF
            </button>
          </div>
        </div>

        {/* COLUMNA DERECHA (7 cols): Tablero Visual de Impacto (sin cajas anidadas) */}
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-2xl p-6 space-y-6">
          {/* Selector de Horizonte: 1 Año | 2 Años | 3 Años */}
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
            <span className="text-xs font-extrabold uppercase tracking-wider text-slate-600">
              Horizonte de Proyección
            </span>
            <div className="inline-flex items-center gap-1 bg-slate-100 p-1 rounded-xl border border-slate-200">
              {[1, 2, 3].map((h) => (
                <button
                  key={h}
                  type="button"
                  onClick={() => setHorizonteAnios(h)}
                  className={`px-3 py-1 rounded-lg text-xs font-bold transition cursor-pointer ${
                    horizonteAnios === h
                      ? 'bg-emerald-800 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {h} {h === 1 ? 'Año' : 'Años'}
                </button>
              ))}
            </div>
          </div>

          {/* 3 Big Numbers con divisores verticales */}
          <div className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-slate-200">
            <div className="pb-4 sm:pb-0 sm:pr-4">
              <div className="flex items-center gap-1 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                <span>Caja Libre {horizonteAnios === 1 ? '1 Año' : `${horizonteAnios} Años`}</span>
                <InfoTooltip
                  title="Caja Libre"
                  description="Efectivo sobrante tras gastos de estructura para reinversión, reserva o retiro."
                  align="left"
                />
              </div>
              <div
                className={`text-xl sm:text-2xl font-black mt-1 tabular-nums tracking-tight ${
                  sim.cajaLibreAcum3aArs >= 0 ? 'text-emerald-700' : 'text-rose-700'
                }`}
              >
                {sim.cajaLibreAcum3aArs >= 0 ? '+' : '-'}$
                {(Math.abs(sim.cajaLibreAcum3aArs) / 1_000_000).toLocaleString('es-AR', { maximumFractionDigits: 1 })}M
              </div>
              <div className="text-xs font-bold text-slate-600 mt-0.5 tabular-nums">
                USD {sim.cajaLibreAcum3aUsd.toLocaleString('es-AR')}
              </div>
            </div>

            <div className="py-4 sm:py-0 sm:px-4">
              <div className="flex items-center gap-1 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                <span>Capitalización Hacienda</span>
                <InfoTooltip
                  title="Capitalización Hacienda"
                  description="Valor estimado de las cabezas retenidas que incrementan el stock del rodeo."
                  align="left"
                />
              </div>
              <div className="text-xl sm:text-2xl font-black text-slate-950 mt-1 tabular-nums tracking-tight">
                {sim.deltaStockCab >= 0 ? '+' : ''}
                {sim.deltaStockCab.toLocaleString('es-AR')} cab.
              </div>
              <div className="text-xs font-bold text-emerald-700 mt-0.5 tabular-nums">
                {sim.capitalizacionArs >= 0 ? '+' : '-'}$
                {(Math.abs(sim.capitalizacionArs) / 1_000_000).toLocaleString('es-AR', { maximumFractionDigits: 1 })}M (USD{' '}
                {Math.abs(sim.capitalizacionUsd).toLocaleString('es-AR')})
              </div>
            </div>

            <div className="pt-4 sm:pt-0 sm:pl-4">
              <div className="flex items-center justify-between gap-1">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Carga Año {horizonteAnios}
                </span>
                <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${sim.estadoCarga.cls}`}>
                  {sim.estadoCarga.label}
                </span>
              </div>
              <div className="text-xl sm:text-2xl font-black text-slate-950 mt-1 tabular-nums tracking-tight">
                {sim.anioObjetivo.cargaCabHa} <span className="text-xs font-bold text-slate-600">cab/ha</span>
              </div>
              <div className="text-xs font-semibold text-slate-600 mt-0.5 tabular-nums">
                {sim.anioObjetivo.stockCierre.toLocaleString('es-AR')} cab. · {sim.anioObjetivo.vacasCierre} vientres
              </div>
            </div>
          </div>

          {/* GRÁFICO DE BARRAS APILADAS: AÑO 1 · AÑO 2 · AÑO 3 */}
          <div className="pt-5 border-t border-slate-100 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-sm font-extrabold text-slate-950">
                Evolución Real por Campaña (Año 1 · Año 2 · Año 3)
              </h4>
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

            <div className="space-y-3.5">
              {sim.anios.map((a) => {
                const wEst = (Math.min(sim.estArs, a.ingresoArs) / sim.maxIngresoArs) * 100;
                const wReinv = (a.reinvArs / sim.maxIngresoArs) * 100;
                const wRes = (a.resArs / sim.maxIngresoArs) * 100;
                const wRet = (a.retArs / sim.maxIngresoArs) * 100;

                return (
                  <div key={a.anio} className="space-y-1.5 text-xs tabular-nums">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="font-extrabold text-slate-950">Año {a.anio}</span>
                        <span className="text-[11px] text-slate-600">
                          {a.vacasCierre} vientres · {a.vendidas} cab. vendidas · {a.cargaCabHa} cab/ha
                        </span>
                      </div>
                      <div className="font-bold text-slate-900">
                        ${(a.ingresoArs / 1_000_000).toLocaleString('es-AR', { maximumFractionDigits: 1 })}M{' '}
                        <span className="text-emerald-700">
                          (Margen {a.margenUsd >= 0 ? '+' : '-'}USD {Math.abs(a.margenUsd).toLocaleString('es-AR')})
                        </span>
                      </div>
                    </div>

                    <div className="h-3.5 rounded-lg bg-slate-100 overflow-hidden flex">
                      {wEst > 0 && <div className="bg-slate-600 transition-all" style={{ width: `${wEst}%` }} title="Estructura" />}
                      {wReinv > 0 && <div className="bg-sky-600 transition-all" style={{ width: `${wReinv}%` }} title="Reinversión" />}
                      {wRes > 0 && <div className="bg-amber-500 transition-all" style={{ width: `${wRes}%` }} title="Reserva" />}
                      {wRet > 0 && <div className="bg-emerald-600 transition-all" style={{ width: `${wRet}%` }} title="Retiro Libre" />}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* DESGLOSE DE REPARTO COMPACTO (Sin cajas dentro de cajas) */}
            <div className="pt-4 border-t border-slate-100 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs tabular-nums">
              <div className="space-y-0.5">
                <div className="flex items-center gap-1.5 font-bold text-slate-700">
                  <span className="w-2.5 h-2.5 rounded-sm bg-slate-600" />
                  Estructura
                </div>
                <div className="font-black text-slate-950">{sim.anio1.eqCab} cab.</div>
                <div className="text-[11px] text-slate-500">USD {sim.estUsd.toLocaleString('es-AR')}</div>
              </div>

              <div className="space-y-0.5">
                <div className="flex items-center gap-1.5 font-bold text-slate-700">
                  <span className="w-2.5 h-2.5 rounded-sm bg-sky-600" />
                  <span>Reinversión</span>
                  <FormattedNumberInput
                    value={pctReinversion}
                    onChange={(val) => setPctReinversion(val)}
                    allowDecimals={false}
                    className="w-10 px-1 py-0.2 rounded border border-slate-300 text-[11px] font-bold text-right text-slate-950"
                  />
                  <span>%</span>
                </div>
                <div className="font-black text-sky-700">{sim.anio1.cabReinv} cab.</div>
                <div className="text-[11px] text-slate-500">
                  ${(sim.anio1.reinvArs / 1_000_000).toLocaleString('es-AR', { maximumFractionDigits: 1 })}M
                </div>
              </div>

              <div className="space-y-0.5">
                <div className="flex items-center gap-1.5 font-bold text-slate-700">
                  <span className="w-2.5 h-2.5 rounded-sm bg-amber-500" />
                  <span>Reserva</span>
                  <FormattedNumberInput
                    value={pctReserva}
                    onChange={(val) => setPctReserva(val)}
                    allowDecimals={false}
                    className="w-10 px-1 py-0.2 rounded border border-slate-300 text-[11px] font-bold text-right text-slate-950"
                  />
                  <span>%</span>
                </div>
                <div className="font-black text-amber-700">{sim.anio1.cabRes} cab.</div>
                <div className="text-[11px] text-slate-500">
                  ${(sim.anio1.resArs / 1_000_000).toLocaleString('es-AR', { maximumFractionDigits: 1 })}M
                </div>
              </div>

              <div className="space-y-0.5">
                <div className="flex items-center gap-1.5 font-bold text-slate-700">
                  <span className="w-2.5 h-2.5 rounded-sm bg-emerald-600" />
                  <span>Retiro</span>
                  <FormattedNumberInput
                    value={pctRetiro}
                    onChange={(val) => setPctRetiro(val)}
                    allowDecimals={false}
                    className="w-10 px-1 py-0.2 rounded border border-slate-300 text-[11px] font-bold text-right text-slate-950"
                  />
                  <span>%</span>
                </div>
                <div className="font-black text-emerald-700">{sim.anio1.cabRet} cab.</div>
                <div className="text-[11px] text-slate-500">
                  ${(sim.anio1.retArs / 1_000_000).toLocaleString('es-AR', { maximumFractionDigits: 1 })}M
                </div>
              </div>
            </div>

            {sim.sumaPct !== 100 && (
              <div className="text-[11px] font-bold text-amber-700 tabular-nums">
                ⚠ La suma de Reinversión + Reserva + Retiro es {sim.sumaPct}% (ajustá para sumar 100%).
              </div>
            )}
          </div>

          {/* Escenarios guardados compactos */}
          {escenariosGuardados.length > 0 && (
            <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center gap-2">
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
                  }}
                  className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-slate-50 border border-slate-200 hover:border-emerald-600 text-xs font-semibold text-slate-800 cursor-pointer transition"
                >
                  <span>{esc.nombre}</span>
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
