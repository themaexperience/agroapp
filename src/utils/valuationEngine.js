// src/utils/valuationEngine.js
// Fuente Única de Verdad para Conversión ARS <-> USD (Dólar Venta),
// Precios MAG en USD/kg, Valuación de Rodeos, Métricas de Ventas y Validaciones de Coherencia.
// Establecimiento San José · Agroganadera Rincón del Sur S.A.

export const DEFAULT_DOLAR_VENTA = 1600;

/**
 * Parsea cualquier valor (incluyendo strings con coma decimal o vacíos) de forma segura.
 * Nunca devuelve NaN ni Infinity.
 */
export function safeNum(val, fallback = 0) {
  if (val === null || val === undefined || val === '') return fallback;
  if (typeof val === 'number') return Number.isFinite(val) ? val : fallback;
  const cleaned = String(val).trim().replace(/\s+/g, '').replace(',', '.');
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : fallback;
}

/**
 * División segura anti-NaN y anti-Infinity (protege contra división por cero).
 */
export function safeDiv(numerator, denominator, fallback = 0) {
  const num = safeNum(numerator, 0);
  const den = safeNum(denominator, 0);
  if (den === 0) return fallback;
  const res = num / den;
  return Number.isFinite(res) ? res : fallback;
}

export const DEFAULT_MAG_ARS = {
  ternero_kg_ars: 6300,
  novillito_kg_ars: 4400,
  vaca_kg_ars: 3100,
  toro_kg_ars: 3300,
};

export const PESOS_PROMEDIO_CATEGORIA_KG = {
  vacas: 430,
  vacas_cut: 400,
  vaquillonas: 310,
  terneros: 190,
  terneras: 180,
  novillitos: 320,
  novillos: 420,
  toros_padres: 680,
  toritos: 460,
};

/**
 * Resuelve un tipo de cambio Dólar Venta válido (> 100 ARS/USD para evitar errores de carga).
 */
export function resolveDolarVenta(cotizacionFecha, dolarBarra = DEFAULT_DOLAR_VENTA) {
  const tcFecha = safeNum(cotizacionFecha, 0);
  if (tcFecha > 100) return tcFecha;
  const tcBarra = safeNum(dolarBarra, 0);
  if (tcBarra > 100) return tcBarra;
  return DEFAULT_DOLAR_VENTA;
}

/**
 * Convierte un monto en ARS a USD usando el Dólar Venta de la fecha del movimiento
 * (o el dólar activo de la barra si no hay cotización histórica).
 * Protege contra división por cero, NaN o valores ya expresados en USD.
 */
export function toUSD(montoArs, cotizacionFecha, options = {}) {
  const { dolarFallback = DEFAULT_DOLAR_VENTA, montoUsdGuardado = null, moneda = 'ARS' } = options || {};
  const tc = resolveDolarVenta(cotizacionFecha, dolarFallback);
  const arsNum = Number(montoArs) || 0;
  const usdNum = montoUsdGuardado !== null && montoUsdGuardado !== undefined ? Number(montoUsdGuardado) || 0 : 0;

  if (String(moneda || '').toUpperCase() === 'USD' && usdNum > 0) {
    return Math.round(usdNum * 100) / 100;
  }

  // Si existe un monto USD guardado y es coherente (no es una copia accidental del monto en ARS)
  if (usdNum > 0) {
    if (arsNum > 0 && Math.abs(usdNum - arsNum) < 1) {
      return Math.round((arsNum / tc) * 100) / 100;
    }
    if (arsNum > 0 && usdNum > arsNum * 0.5) {
      // Valor desproporcionado que quedó guardado en pesos dentro de columna USD
      return Math.round((arsNum / tc) * 100) / 100;
    }
    return Math.round(usdNum * 100) / 100;
  }

  if (arsNum === 0 || tc <= 0) return 0;
  return Math.round((arsNum / tc) * 100) / 100;
}

/**
 * Devuelve los precios MAG vigentes expresados en USD/kg usando Dólar Venta.
 */
export function getMagPricesUSD(magArs = {}, dolarVenta = DEFAULT_DOLAR_VENTA) {
  const tc = resolveDolarVenta(dolarVenta, DEFAULT_DOLAR_VENTA);
  const terneroArsKg = Number(magArs?.ternero_kg_ars) > 0 ? Number(magArs.ternero_kg_ars) : DEFAULT_MAG_ARS.ternero_kg_ars;
  const novillitoArsKg = Number(magArs?.novillito_kg_ars) > 0 ? Number(magArs.novillito_kg_ars) : DEFAULT_MAG_ARS.novillito_kg_ars;
  const vacaArsKg = Number(magArs?.vaca_kg_ars) > 0 ? Number(magArs.vaca_kg_ars) : DEFAULT_MAG_ARS.vaca_kg_ars;
  const toroArsKg = Number(magArs?.toro_kg_ars) > 0 ? Number(magArs.toro_kg_ars) : DEFAULT_MAG_ARS.toro_kg_ars;

  return {
    terneroUsdKg: Math.round((terneroArsKg / tc) * 100) / 100,
    novillitoUsdKg: Math.round((novillitoArsKg / tc) * 100) / 100,
    vacaUsdKg: Math.round((vacaArsKg / tc) * 100) / 100,
    toroUsdKg: Math.round((toroArsKg / tc) * 100) / 100,
    terneroArsKg,
    novillitoArsKg,
    vacaArsKg,
    toroArsKg,
    dolarVenta: tc,
  };
}

/**
 * Valúa el stock vivo de hacienda multiplicando:
 *   cabezas * pesoPromedioCategoria (kg) * precioMagCategoria (ARS/kg) / dolarVenta
 * Nunca multiplica cabezas directamente por precio/kg.
 */
export function valuarRodeo(rodeos = [], magArs = {}, dolarVenta = DEFAULT_DOLAR_VENTA) {
  const tc = resolveDolarVenta(dolarVenta, DEFAULT_DOLAR_VENTA);
  const precios = getMagPricesUSD(magArs, tc);
  const lista = Array.isArray(rodeos) ? rodeos : [rodeos].filter(Boolean);

  const conteos = {
    vacas: 0,
    vacas_cut: 0,
    vaquillonas: 0,
    terneros: 0,
    terneras: 0,
    novillitos: 0,
    novillos: 0,
    toros_padres: 0,
    toritos: 0,
  };

  for (const r of lista) {
    if (!r) continue;
    conteos.vacas += Number(r.vacas) || 0;
    conteos.vacas_cut += Number(r.vacas_cut) || 0;
    conteos.vaquillonas += (Number(r.vaquillonas_reposicion) || 0) + (Number(r.vaquillonas) || 0);
    // Si tiene desglose terneros_m/terneros_h sin terneros unificado, usarlo; si no, usar terneros
    const terUnif = Number(r.terneros) || 0;
    const terH = Number(r.terneras) || 0;
    conteos.terneros += terUnif;
    conteos.terneras += terH;
    conteos.novillitos += Number(r.novillitos) || 0;
    conteos.novillos += Number(r.novillos) || 0;
    conteos.toros_padres += (Number(r.toros_padres) || 0) + (Number(r.toros) || 0);
    conteos.toritos += Number(r.toritos) || 0;
  }

  const categorias = [
    { key: 'vacas', label: 'Vacas de Cría', cabezas: conteos.vacas, pesoKg: PESOS_PROMEDIO_CATEGORIA_KG.vacas, precioArsKg: precios.vacaArsKg },
    { key: 'vacas_cut', label: 'Vacas CUT', cabezas: conteos.vacas_cut, pesoKg: PESOS_PROMEDIO_CATEGORIA_KG.vacas_cut, precioArsKg: precios.vacaArsKg },
    { key: 'vaquillonas', label: 'Vaquillonas', cabezas: conteos.vaquillonas, pesoKg: PESOS_PROMEDIO_CATEGORIA_KG.vaquillonas, precioArsKg: precios.novillitoArsKg },
    { key: 'terneros', label: 'Terneros', cabezas: conteos.terneros, pesoKg: PESOS_PROMEDIO_CATEGORIA_KG.terneros, precioArsKg: precios.terneroArsKg },
    { key: 'terneras', label: 'Terneras', cabezas: conteos.terneras, pesoKg: PESOS_PROMEDIO_CATEGORIA_KG.terneras, precioArsKg: precios.terneroArsKg },
    { key: 'novillitos', label: 'Novillitos', cabezas: conteos.novillitos, pesoKg: PESOS_PROMEDIO_CATEGORIA_KG.novillitos, precioArsKg: precios.novillitoArsKg },
    { key: 'novillos', label: 'Novillos', cabezas: conteos.novillos, pesoKg: PESOS_PROMEDIO_CATEGORIA_KG.novillos, precioArsKg: precios.novillitoArsKg },
    { key: 'toros_padres', label: 'Toros Padres', cabezas: conteos.toros_padres, pesoKg: PESOS_PROMEDIO_CATEGORIA_KG.toros_padres, precioArsKg: precios.toroArsKg },
    { key: 'toritos', label: 'Toritos', cabezas: conteos.toritos, pesoKg: PESOS_PROMEDIO_CATEGORIA_KG.toritos, precioArsKg: precios.toroArsKg },
  ];

  let totalCabezas = 0;
  let totalKgVivos = 0;
  let totalArs = 0;

  const detallePorCategoria = categorias
    .filter((c) => c.cabezas > 0)
    .map((c) => {
      const kgVivos = c.cabezas * c.pesoKg;
      const valorArs = kgVivos * c.precioArsKg;
      const valorUsd = Math.round((valorArs / tc) * 100) / 100;
      totalCabezas += c.cabezas;
      totalKgVivos += kgVivos;
      totalArs += valorArs;
      return {
        ...c,
        kgVivos,
        valorArs: Math.round(valorArs),
        valorUsd,
        precioUsdKg: Math.round((c.precioArsKg / tc) * 100) / 100,
      };
    });

  const totalUsd = Math.round((totalArs / tc) * 100) / 100;

  return {
    totalUsd,
    totalArs: Math.round(totalArs),
    totalCabezas,
    totalKgVivos: Math.round(totalKgVivos),
    detallePorCategoria,
    dolarVenta: tc,
    preciosUsd: precios,
  };
}

/**
 * Obtiene el costo real en USD de un registro de gasto (gastos_campo),
 * respetando el Dólar Venta de la fecha de carga y protegiendo contra valores en ARS mal cargados.
 */
export function getGastoUsd(gasto, dolarVenta = DEFAULT_DOLAR_VENTA) {
  if (!gasto) return 0;
  const ars = Number(gasto.monto_ars ?? gasto.monto ?? 0) || 0;
  const usdRaw = Number(gasto.monto_usd ?? 0) || 0;
  const tcMov = gasto.tipo_cambio ?? gasto.dolar_cotizacion ?? null;
  return toUSD(ars, tcMov, { dolarFallback: dolarVenta, montoUsdGuardado: usdRaw });
}

/**
 * Obtiene el costo total invertido en USD de una labor/siembra (labores_siembras).
 */
export function getSiembraCostoUsd(siembra, dolarVenta = DEFAULT_DOLAR_VENTA) {
  if (!siembra) return 0;
  const cInsumosUsd = Number(siembra.costo_insumos_usd) || 0;
  const cLaboresUsd = Number(siembra.costo_labores_usd) || 0;
  const cTotUsd = Number(siembra.costo_total_usd) || cInsumosUsd + cLaboresUsd;
  if (cTotUsd > 0) return Math.round(cTotUsd * 100) / 100;

  const legacyArs =
    Number(siembra.costo_total) ||
    (Number(siembra.costo_semilla) || 0) +
      (Number(siembra.costo_fertilizante) || 0) +
      (Number(siembra.costo_fumigacion) || 0) +
      (Number(siembra.costo_mano_obra) || 0);

  if (legacyArs > 0) {
    return toUSD(legacyArs, siembra.tipo_cambio, { dolarFallback: dolarVenta });
  }
  return 0;
}

/**
 * Obtiene el ingreso neto en USD de una liquidación de venta,
 * protegiendo contra ARS guardados en columnas USD o sin tipo_cambio.
 */
export function getVentaNetoUsd(venta, dolarVenta = DEFAULT_DOLAR_VENTA) {
  if (!venta) return 0;
  const tc = resolveDolarVenta(venta.tipo_cambio, dolarVenta);
  const ars =
    Number(venta.ingreso_neto_ars) ||
    Number(venta.importe_neto_ars) ||
    Number(venta.monto_neto) ||
    Number(venta.monto_ars) ||
    Number(venta.importe_bruto_ars) ||
    0;
  const usdRaw = Number(venta.ingreso_neto_usd) || Number(venta.total_usd) || Number(venta.monto_usd) || 0;

  if (usdRaw > 0 || ars > 0) {
    return toUSD(ars, tc, { dolarFallback: dolarVenta, montoUsdGuardado: usdRaw });
  }

  const kg = Number(venta.kg_totales) || Number(venta.kilos_totales) || Number(venta.kilos) || 0;
  const precioKg = Number(venta.precio_kg) || 0;
  if (kg > 0 && precioKg > 0) {
    const usdKg = precioKg > 50 ? precioKg / tc : precioKg;
    return Math.round(kg * usdKg * 100) / 100;
  }
  return 0;
}

/**
 * Obtiene el ingreso bruto en USD de una liquidación de venta.
 */
export function getVentaBrutoUsd(venta, dolarVenta = DEFAULT_DOLAR_VENTA) {
  if (!venta) return 0;
  const tc = resolveDolarVenta(venta.tipo_cambio, dolarVenta);
  const brutoArs =
    Number(venta.importe_bruto_ars) ||
    Number(venta.monto_bruto) ||
    Number(venta.ingreso_neto_ars) ||
    0;
  if (brutoArs > 0) {
    return toUSD(brutoArs, tc, { dolarFallback: dolarVenta });
  }
  return getVentaNetoUsd(venta, tc);
}

/**
 * Calcula las métricas consolidadas de un conjunto de liquidaciones de venta:
 * kilosTotales, ingresosBrutosUsd, ingresosNetosUsd y precioPromedioPonderadoUsdKg = ingresosNetosUsd / kilosTotales.
 */
export function calcularMetricasVentas(liquidaciones = [], dolarVenta = DEFAULT_DOLAR_VENTA) {
  const lista = Array.isArray(liquidaciones) ? liquidaciones : [];
  let cabezasTotales = 0;
  let kilosTotales = 0;
  let ingresosBrutosArs = 0;
  let ingresosNetosArs = 0;
  let ingresosBrutosUsd = 0;
  let ingresosNetosUsd = 0;

  for (const v of lista) {
    if (!v) continue;
    const cab = Number(v.cantidad_cabezas ?? v.cabezas ?? 0) || 0;
    const kg = Number(v.kilos_totales ?? v.kg_totales ?? v.kilos ?? 0) || 0;
    const brutoArs = Number(v.importe_bruto_ars ?? v.monto_bruto ?? 0) || 0;
    const netoArs = Number(v.ingreso_neto_ars ?? v.importe_neto_ars ?? v.monto_neto ?? 0) || 0;
    const brutoUsd = getVentaBrutoUsd(v, dolarVenta);
    const netoUsd = getVentaNetoUsd(v, dolarVenta);

    cabezasTotales += cab;
    kilosTotales += kg;
    ingresosBrutosArs += brutoArs;
    ingresosNetosArs += netoArs;
    ingresosBrutosUsd += brutoUsd;
    ingresosNetosUsd += netoUsd;
  }

  const kgPromedioCabeza = cabezasTotales > 0 ? kilosTotales / cabezasTotales : 0;
  const precioPromedioPonderadoUsdKg = kilosTotales > 0 ? ingresosNetosUsd / kilosTotales : 0;
  const precioPromedioBrutoUsdKg = kilosTotales > 0 ? ingresosBrutosUsd / kilosTotales : 0;

  return {
    cantidadLiquidaciones: lista.length,
    cabezasTotales,
    kilosTotales: Math.round(kilosTotales),
    kgPromedioCabeza: Math.round(kgPromedioCabeza * 10) / 10,
    ingresosBrutosArs: Math.round(ingresosBrutosArs),
    ingresosNetosArs: Math.round(ingresosNetosArs),
    ingresosBrutosUsd: Math.round(ingresosBrutosUsd * 100) / 100,
    ingresosNetosUsd: Math.round(ingresosNetosUsd * 100) / 100,
    precioPromedioPonderadoUsdKg: Math.round(precioPromedioPonderadoUsdKg * 100) / 100,
    precioPromedioBrutoUsdKg: Math.round(precioPromedioBrutoUsdKg * 100) / 100,
  };
}

/**
 * Valida coherencia técnica y monetaria de una liquidación antes de guardar/editar:
 * - Alerta si kilos / cabezas < 100 kg o > 750 kg
 * - Alerta si precio/kg en USD > USD 6,00/kg
 */
export function validarCoherenciaLiquidacion({
  cantidad_cabezas,
  kilos_totales,
  precio_kg,
  importe_bruto_ars,
  ingreso_neto_ars,
  tipo_cambio,
  dolarVenta = DEFAULT_DOLAR_VENTA,
} = {}) {
  const alertas = [];
  const cab = Number(cantidad_cabezas) || 0;
  const kg = Number(kilos_totales) || 0;
  const tc = resolveDolarVenta(tipo_cambio, dolarVenta);

  const kgPorCabeza = cab > 0 && kg > 0 ? kg / cab : 0;
  if (cab > 0 && kg > 0) {
    if (kgPorCabeza < 100) {
      alertas.push(
        `Peso promedio muy bajo (${Math.round(kgPorCabeza)} kg/cab — menor a 100 kg). Verificá kilos totales o cantidad de cabezas.`
      );
    } else if (kgPorCabeza > 750) {
      alertas.push(
        `Peso promedio muy alto (${Math.round(kgPorCabeza)} kg/cab — mayor a 750 kg). Verificá kilos totales o cantidad de cabezas.`
      );
    }
  }

  let precioKgRaw = Number(precio_kg) || 0;
  if (precioKgRaw <= 0 && kg > 0) {
    const baseArs = Number(importe_bruto_ars) || Number(ingreso_neto_ars) || 0;
    if (baseArs > 0) precioKgRaw = baseArs / kg;
  }

  let precioUsdKg = 0;
  if (precioKgRaw > 0) {
    precioUsdKg = precioKgRaw > 50 ? precioKgRaw / tc : precioKgRaw;
    if (precioUsdKg > 6.0) {
      alertas.push(
        `Precio unitario elevado (USD ${precioUsdKg.toFixed(2)}/kg — supera USD 6,00/kg). Revisá moneda (ARS vs USD), tipo de cambio ($${tc.toLocaleString('es-AR')}) o kilos.`
      );
    }
  }

  return {
    valido: alertas.length === 0,
    alertas,
    kgPorCabeza: Math.round(kgPorCabeza * 10) / 10,
    precioUsdKg: Math.round(precioUsdKg * 100) / 100,
    dolarVenta: tc,
  };
}

/**
 * Valúa el stock de insumos del galpón en USD de manera consistente.
 */
export function valuarStockInsumosUsd(insumos = [], dolarVenta = DEFAULT_DOLAR_VENTA) {
  const tc = resolveDolarVenta(dolarVenta, DEFAULT_DOLAR_VENTA);
  let totalUsd = 0;
  for (const it of insumos || []) {
    const stock = Number(it.stock_actual ?? it.cantidad ?? 0) || 0;
    if (stock <= 0) continue;
    const pRef = Number(it.precio_unitario_ref ?? it.costo_unitario_usd ?? it.precio_unitario ?? 0) || 0;
    if (pRef <= 0) continue;
    const esArs = String(it.moneda || 'USD').toUpperCase() === 'ARS';
    const unitUsd = esArs ? pRef / tc : pRef;
    totalUsd += stock * unitUsd;
  }
  return Math.round(totalUsd * 100) / 100;
}

/**
 * Calcula el Punto de Equilibrio Ganadero (cantidad de cabezas promedio necesarias
 * para cubrir el 100% de los gastos operativos + estructura + siembras del período).
 */
export function calcularPuntoEquilibrioGanadero({
  gastoTotalArs = 0,
  gastoTotalUsd = 0,
  ingresosNetosVentasArs = 0,
  ingresosNetosVentasUsd = 0,
  cabezasVendidas = 0,
  kilosVendidos = 0,
  magArs = {},
  dolarVenta = DEFAULT_DOLAR_VENTA,
} = {}) {
  const tc = resolveDolarVenta(dolarVenta, DEFAULT_DOLAR_VENTA);
  const preciosMag = getMagPricesUSD(magArs, tc);
  const precioPromedioMagArsKg = Math.round((preciosMag.terneroArsKg + preciosMag.vacaArsKg) / 2);

  const cabVend = Number(cabezasVendidas) || 0;
  const kgVend = Number(kilosVendidos) || 0;
  const ingArs = Number(ingresosNetosVentasArs) || 0;
  const ingUsd = Number(ingresosNetosVentasUsd) || 0;
  const gastoArs = Number(gastoTotalArs) > 0 ? Number(gastoTotalArs) : (Number(gastoTotalUsd) || 0) * tc;

  const usaVentasReales = cabVend > 0 && ingArs > 0;
  const pesoPromedioVentaKg = usaVentasReales && kgVend > 0 ? kgVend / cabVend : 200;
  const valorPromedioCabezaArs = usaVentasReales
    ? ingArs / cabVend
    : 200 * precioPromedioMagArsKg;
  const valorPromedioCabezaUsd = usaVentasReales && ingUsd > 0
    ? ingUsd / cabVend
    : tc > 0
      ? valorPromedioCabezaArs / tc
      : 0;
  const precioNetoKgArs = usaVentasReales
    ? (kgVend > 0 ? ingArs / kgVend : valorPromedioCabezaArs / 200)
    : precioPromedioMagArsKg;

  const cabezasPuntoEquilibrio =
    valorPromedioCabezaArs > 0 && gastoArs > 0
      ? Math.ceil(gastoArs / valorPromedioCabezaArs)
      : 0;
  const cabezasExcedente = cabVend - cabezasPuntoEquilibrio;
  const cubierto = cabezasPuntoEquilibrio > 0 && cabVend >= cabezasPuntoEquilibrio;
  const pctCobertura =
    cabezasPuntoEquilibrio > 0
      ? Math.min(100, Math.round((cabVend / cabezasPuntoEquilibrio) * 100))
      : cabVend > 0
        ? 100
        : 0;

  return {
    usaVentasReales,
    valorPromedioCabezaArs: Math.round(valorPromedioCabezaArs),
    valorPromedioCabezaUsd: Math.round(valorPromedioCabezaUsd * 100) / 100,
    pesoPromedioVentaKg: Math.round(pesoPromedioVentaKg),
    precioNetoKgArs: Math.round(precioNetoKgArs),
    precioPromedioMagArsKg,
    cabezasPuntoEquilibrio,
    cabezasVendidas: cabVend,
    cabezasExcedente,
    cubierto,
    pctCobertura,
  };
}

export default {
  DEFAULT_DOLAR_VENTA,
  DEFAULT_MAG_ARS,
  PESOS_PROMEDIO_CATEGORIA_KG,
  safeNum,
  safeDiv,
  resolveDolarVenta,
  toUSD,
  getMagPricesUSD,
  valuarRodeo,
  getGastoUsd,
  getSiembraCostoUsd,
  getVentaNetoUsd,
  getVentaBrutoUsd,
  calcularMetricasVentas,
  validarCoherenciaLiquidacion,
  valuarStockInsumosUsd,
  calcularPuntoEquilibrioGanadero,
};
