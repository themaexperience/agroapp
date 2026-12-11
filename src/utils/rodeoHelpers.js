/**
 * Utilidades Centralizadas de Conteo de Hacienda y Detección Reproductiva
 * Establecimiento San José · Agroganadera Rincón del Sur S.A.
 */

function toNonNegInt(val, fallback = 0) {
  if (val === null || val === undefined || val === '') return fallback;
  const n = Number(val);
  if (Number.isNaN(n)) return fallback;
  return Math.max(0, Math.trunc(n));
}

export function calcRodeoCabezas(r) {
  if (!r) return 0;
  const hasCategoryFields =
    r.vacas !== undefined ||
    r.terneros !== undefined ||
    r.toros_padres !== undefined ||
    r.toritos !== undefined ||
    r.vacas_cut !== undefined ||
    r.vaquillonas_reposicion !== undefined;

  if (hasCategoryFields) {
    return (
      toNonNegInt(r.vacas, 0) +
      calcRodeoTernerosAlPie(r) +
      toNonNegInt(r.toros_padres, 0) +
      toNonNegInt(r.toritos, 0) +
      toNonNegInt(r.vacas_cut, 0) +
      toNonNegInt(r.vaquillonas_reposicion, 0)
    );
  }

  // Fallback solo si el objeto no trae campos de categoría
  return (
    toNonNegInt(
      r.total_cabezas ?? r.cantidad_cabezas ?? r.total ?? r.cabezas ?? r.stock,
      0
    )
  );
}

export function calcRodeoToros(r) {
  if (!r) return 0;
  return (
    (parseInt(r.toros_padres, 10) || 0) +
    (parseInt(r.toritos, 10) || 0) +
    (parseInt(r.toros, 10) || 0)
  );
}

export function isRodeoEnServicio(r) {
  if (!r) return false;
  const toros = calcRodeoToros(r);
  const nombre = (r.nombre || '').toLowerCase();
  const rol = (r.rol_protocolo || '').toLowerCase();
  const obs = (r.estado_observaciones || r.estado_reproductivo || '').toLowerCase();

  return Boolean(
    r.toros_en_servicio ||
    r.manejo_iatf ||
    r.repaso_toros ||
    r.es_iatf ||
    r.fecha_entore ||
    r.fecha_inseminacion ||
    r.fecha_repaso_toros ||
    r.toro_lote_asignado ||
    toros > 0 ||
    nombre.includes('servicio') ||
    nombre.includes('entore') ||
    nombre.includes('inseminaci') ||
    nombre.includes('iatf') ||
    rol.includes('cría') ||
    rol.includes('cria') ||
    obs.includes('entore') ||
    obs.includes('servicio') ||
    obs.includes('iatf')
  );
}

export function getRodeosInPotrero(potrero, rodeos = []) {
  if (!potrero || !Array.isArray(rodeos)) return [];
  const pNum = Number(potrero.numero != null ? potrero.numero : potrero);
  const pId = potrero.id != null ? Number(potrero.id) : null;
  const pNom = (potrero.nombre || '').toLowerCase();

  return rodeos.filter((r) => {
    const rPotNum = r.potrero_numero != null && r.potrero_numero !== '' ? Number(r.potrero_numero) : null;
    const rPotId = r.potrero_id != null ? Number(r.potrero_id) : null;

    if (rPotNum !== null && rPotNum === pNum) return true;
    if (rPotId !== null && pId !== null && rPotId === pId) return true;

    // Caso especial Potrero 2 / 3
    if ((pNum === 2 || pNum === 3) && (rPotNum === 2 || rPotNum === 3)) return true;

    // Coincidencia por nombre
    if (r.potrero_nombre && pNom && r.potrero_nombre.toLowerCase() === pNom) return true;
    if (r.potrero_nombre) {
      const match = r.potrero_nombre.match(/\d+/);
      if (match && parseInt(match[0], 10) === pNum) return true;
    }
    return false;
  });
}

export function calcPotreroHacienda(potrero, rodeos = []) {
  const rodeosEnP = getRodeosInPotrero(potrero, rodeos);
  const totalCabezas = rodeosEnP.reduce((sum, r) => sum + calcRodeoCabezas(r), 0);
  const totalToros = rodeosEnP.reduce((sum, r) => sum + calcRodeoToros(r), 0);
  const enServicio = rodeosEnP.some((r) => isRodeoEnServicio(r));

  return {
    rodeos: rodeosEnP,
    totalCabezas,
    totalToros,
    enServicio,
  };
}

// ============================================================================
// EQUIVALENTE VACA (EV) Y CARGA OPERATIVA POR RODEO / POTRERO
// ============================================================================
export function calcRodeoTernerosAlPie(r) {
  if (!r) return 0;
  const hasM = r.terneros_machos !== undefined && r.terneros_machos !== null && r.terneros_machos !== '';
  const hasH = r.terneros_hembras !== undefined && r.terneros_hembras !== null && r.terneros_hembras !== '';
  const m = toNonNegInt(r.terneros_machos, 0);
  const h = toNonNegInt(r.terneros_hembras, 0);
  if (hasM || hasH) {
    // Si tiene sexado cargado (incluso 0 y 0) y r.terneros no contradice con valor legado sin sexar
    if (m + h > 0) return m + h;
    if (r.terneros === undefined || r.terneros === null || Number(r.terneros) === 0) return 0;
  }
  return toNonNegInt(r.terneros, 0);
}

export function calcRodeoEV(r) {
  if (!r) return 0;
  const vacas = parseInt(r.vacas, 10) || 0;
  const vacasCut = parseInt(r.vacas_cut, 10) || 0;
  const terneros = calcRodeoTernerosAlPie(r);
  const torosPadres = parseInt(r.toros_padres, 10) || 0;
  const toritos = parseInt(r.toritos, 10) || 0;
  const vaq = parseInt(r.vaquillonas_reposicion, 10) || 0;

  const ev =
    vacas * 0.9 +
    vacasCut * 0.85 +
    terneros * 0.3 +
    torosPadres * 1.2 +
    toritos * 0.9 +
    vaq * 0.75;

  return Math.round(ev * 10) / 10;
}

// ============================================================================
// SEPARACIÓN DE PARICIÓN DE CAMPAÑA VS. STOCK OPERATIVO DIARIO
// ============================================================================
const PARICION_TAG_REGEX = /\s*\[PARICION:(\{[\s\S]*?\})\]\s*/;

export function stripParicionMeta(rawText = '') {
  return String(rawText || '').replace(PARICION_TAG_REGEX, ' ').trim();
}

export function serializeParicionMeta(rawText = '', metaObj = null) {
  const cleanNotes = stripParicionMeta(rawText);
  if (!metaObj) return cleanNotes || null;
  const compact = {
    estado: metaObj.estado_paricion || 'En Parición',
    campana: metaObj.campana || '26/27',
    vientres_base: Math.max(0, parseInt(metaObj.vientres_base, 10) || 0),
    nacidos_campana: Math.max(0, parseInt(metaObj.nacidos_campana, 10) || 0),
    cierre_pct: metaObj.cierre_pct != null ? Number(metaObj.cierre_pct) : null,
    cierre_fecha: metaObj.cierre_fecha || null,
    historial: Array.isArray(metaObj.historial) ? metaObj.historial.slice(-5) : [],
  };
  const tag = `[PARICION:${JSON.stringify(compact)}]`;
  return cleanNotes ? `${cleanNotes} ${tag}` : tag;
}

export function isRodeoCria(r) {
  if (!r) return false;
  const vacas = parseInt(r.vacas, 10) || 0;
  if (vacas > 0) return true;
  const raw = String(r.estado_observaciones || '');
  return PARICION_TAG_REGEX.test(raw);
}

/**
 * Extrae el estado de parición de campaña de un rodeo separando:
 * - terneros_al_pie: stock físico actual en potrero (varía con destetes, traslados y ventas)
 * - nacidos_campana & vientres_base: acumulado de campaña (NO disminuye ante destetes/ventas)
 * - estado_paricion: 'En Parición' | 'Parición Cerrada'
 * - cierre_pct: porcentaje definitivo congelado al cerrar parición
 */
export function parseParicionMeta(r) {
  const vacasActuales = parseInt(r?.vacas, 10) || 0;
  const ternerosAlPie = calcRodeoTernerosAlPie(r);
  const raw = String(r?.estado_observaciones || '');
  const match = raw.match(PARICION_TAG_REGEX);

  let parsed = null;
  if (match && match[1]) {
    try {
      parsed = JSON.parse(match[1]);
    } catch {
      parsed = null;
    }
  }

  const vientresBase =
    parsed?.vientres_base != null && parsed.vientres_base > 0
      ? Number(parsed.vientres_base)
      : r?.vientres_base != null && Number(r.vientres_base) > 0
      ? Number(r.vientres_base)
      : vacasActuales;

  const nacidosCampana =
    parsed?.nacidos_campana != null
      ? Number(parsed.nacidos_campana)
      : r?.nacidos_campana != null
      ? Number(r.nacidos_campana)
      : ternerosAlPie;

  const estadoParicion =
    parsed?.estado ||
    r?.estado_paricion ||
    'En Parición';

  const campana = parsed?.campana || r?.paricion_campana || '26/27';
  const cierreFecha = parsed?.cierre_fecha || null;
  const historial = Array.isArray(parsed?.historial) ? parsed.historial : [];

  const avancePct =
    vientresBase > 0
      ? Math.round((nacidosCampana / vientresBase) * 1000) / 10
      : null;

  const cierrePct =
    estadoParicion === 'Parición Cerrada'
      ? parsed?.cierre_pct != null
        ? Number(parsed.cierre_pct)
        : avancePct
      : parsed?.cierre_pct != null
      ? Number(parsed.cierre_pct)
      : null;

  return {
    esCria: vacasActuales > 0 || Boolean(parsed),
    estado_paricion: estadoParicion,
    esCerrada: estadoParicion === 'Parición Cerrada',
    campana,
    vientres_base: vientresBase,
    nacidos_campana: nacidosCampana,
    terneros_al_pie: ternerosAlPie,
    avance_pct: avancePct,
    cierre_pct: cierrePct,
    cierre_fecha: cierreFecha,
    historial,
    notasLimpias: stripParicionMeta(raw),
  };
}
