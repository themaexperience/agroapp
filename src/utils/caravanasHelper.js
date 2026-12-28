// src/utils/caravanasHelper.js
// Utilidades puras para el Módulo de Caravanas (Cajas 25/50, Padrón General y Bajas SENASA)

/**
 * Normaliza un código SENASA limpiando espacios/guiones y rellenando con ceros iniciales a 15 dígitos
 * cuando es numérico de hasta 15 dígitos (ej. 32010011002401 -> 032010011002401).
 */
export function normalizeCaravana(raw) {
  if (raw === null || raw === undefined) return '';
  let c = String(raw).trim().toUpperCase().replace(/[\s-]+/g, '');
  if (!c) return '';
  if (/^\d{1,15}$/.test(c)) c = c.padStart(15, '0');
  return c;
}

/**
 * Separa un código de caravana en prefijo no numérico y sufijo numérico (usando BigInt para soportar 15+ dígitos SENASA sin pérdida de precisión).
 * Ejemplos:
 *  - "0001"             -> { prefix: "", numStr: "0001", num: 1n, padLen: 4 }
 *  - "AR000125"         -> { prefix: "AR", numStr: "000125", num: 125n, padLen: 6 }
 *  - "032000000012301"  -> { prefix: "", numStr: "032000000012301", num: 32000000012301n, padLen: 15 }
 *  - "JS307-0050"       -> { prefix: "JS307-", numStr: "0050", num: 50n, padLen: 4 }
 */
export function parseCaravanaParts(raw) {
  const clean = String(raw || '').trim().toUpperCase();
  if (!clean) return null;
  const match = clean.match(/^(.*?)(\d+)$/);
  if (!match) return null;
  const prefix = match[1];
  const numStr = match[2];
  try {
    return {
      clean,
      prefix,
      numStr,
      num: BigInt(numStr),
      padLen: numStr.length,
    };
  } catch {
    return null;
  }
}

/**
 * Formatea una caravana dada su estructura de prefijo, valor BigInt y largo de padding con ceros.
 */
export function formatCaravanaParts(prefix, numBigInt, padLen) {
  const digits = numBigInt.toString().padStart(padLen, '0');
  return `${prefix}${digits}`;
}

/**
 * Dado un N° Desde y una cantidad (ej. 50 o 25), calcula automáticamente N° Hasta = Desde + (cantidad - 1).
 */
export function computeHastaFromDesde(desde, cantidad) {
  const parts = parseCaravanaParts(desde);
  const qty = parseInt(cantidad, 10);
  if (!parts || Number.isNaN(qty) || qty < 1) return '';
  const endNum = parts.num + BigInt(qty - 1);
  return formatCaravanaParts(parts.prefix, endNum, parts.padLen);
}

/**
 * Dado un N° Hasta, calcula el siguiente correlativo (Hasta + 1) para encadenar cajas consecutivas.
 */
export function computeNextDesde(hasta) {
  const parts = parseCaravanaParts(hasta);
  if (!parts) return '';
  return formatCaravanaParts(parts.prefix, parts.num + 1n, parts.padLen);
}

/**
 * Calcula la cantidad de unidades incluidas en un rango [desde, hasta] inclusive.
 * Devuelve 0 si el rango no es válido.
 */
export function countRange(desde, hasta) {
  const pStart = parseCaravanaParts(desde);
  const pEnd = parseCaravanaParts(hasta);
  if (!pStart || !pEnd) return 0;
  if (pStart.prefix !== pEnd.prefix) return 0;
  if (pEnd.num < pStart.num) return 0;
  const diff = pEnd.num - pStart.num + 1n;
  if (diff > 50000n) return 0;
  return Number(diff);
}

/**
 * Expande un rango [desde, hasta] en un array de códigos correlativos de caravanas.
 */
export function expandCaravanaRange(desde, hasta, maxLimit = 2000) {
  const pStart = parseCaravanaParts(desde);
  const pEnd = parseCaravanaParts(hasta);
  if (!pStart || !pEnd) {
    return { codes: [], error: 'Ingresá números válidos en Desde y Hasta (ej. 0001 o AR0001).' };
  }
  if (pStart.prefix !== pEnd.prefix) {
    return {
      codes: [],
      error: `El prefijo de Desde ("${pStart.prefix}") no coincide con el de Hasta ("${pEnd.prefix}").`,
    };
  }
  if (pEnd.num < pStart.num) {
    return { codes: [], error: 'El N° Hasta debe ser mayor o igual al N° Desde.' };
  }
  const total = pEnd.num - pStart.num + 1n;
  if (total > BigInt(maxLimit)) {
    return {
      codes: [],
      error: `El rango supera el máximo permitido por operación (${maxLimit} caravanas).`,
    };
  }
  const padLen = Math.max(pStart.padLen, pEnd.padLen);
  const codes = [];
  for (let n = pStart.num; n <= pEnd.num; n += 1n) {
    codes.push(formatCaravanaParts(pStart.prefix, n, padLen));
  }
  return { codes, error: null };
}

/**
 * Parsea un listado pegado de números SENASA separados por coma, punto y coma, espacio, tab o salto de línea.
 * Soporta también rangos escritos con guión o flecha (ej. "AR0001-AR0010" si ambos extremos tienen el mismo prefijo).
 * Elimina duplicados conservando el orden.
 */
export function parsePastedCaravanas(text) {
  if (!text || !String(text).trim()) return [];
  const rawTokens = String(text)
    .split(/[\n\r,;\t\s]+/)
    .map((t) => t.trim().toUpperCase())
    .filter(Boolean);

  const seen = new Set();
  const result = [];

  for (const token of rawTokens) {
    // Limpiar comillas o paréntesis accidentales
    const cleaned = token.replace(/^["'()[\]]+|["'()[\]]+$/g, '');
    if (!cleaned) continue;

    // Detectar rango explícito tipo "0001..0025" o "0001->0025"
    const arrowMatch = cleaned.match(/^(.+?)(?:\.\.|->|→)(.+)$/);
    if (arrowMatch) {
      const { codes } = expandCaravanaRange(arrowMatch[1], arrowMatch[2], 1000);
      if (codes.length > 0) {
        for (const c of codes) {
          if (!seen.has(c)) {
            seen.add(c);
            result.push(c);
          }
        }
        continue;
      }
    }

    if (!seen.has(cleaned)) {
      seen.add(cleaned);
      result.push(cleaned);
    }
  }

  return result;
}

/**
 * Verifica si un código de caravana pertenece al rango [desde, hasta] de una caja.
 */
export function isCaravanaInRange(code, desde, hasta) {
  const pCode = parseCaravanaParts(code);
  const pStart = parseCaravanaParts(desde);
  const pEnd = parseCaravanaParts(hasta);
  if (!pCode || !pStart || !pEnd) return false;
  if (pCode.prefix !== pStart.prefix || pStart.prefix !== pEnd.prefix) return false;
  return pCode.num >= pStart.num && pCode.num <= pEnd.num;
}

/**
 * Normaliza el estado de un registro de la tabla `animales` a uno de 3 estados canónicos:
 *  - 'DISPONIBLE' (en caja / depósito, sin colocar)
 *  - 'COLOCADA'   (puesta en campo / asignada a rodeo)
 *  - 'BAJA'       (salida por venta/DTe, muerte, traslado o merma)
 */
export function getEstadoCaravanaCanonico(animal) {
  if (!animal) return 'DISPONIBLE';
  const estCar = String(animal.estado_caravana || '').toLowerCase().trim();
  const est = String(animal.estado || '').toLowerCase().trim();
  const combined = `${estCar} ${est}`;

  if (
    combined.includes('baja') ||
    combined.includes('salida') ||
    combined.includes('venta') ||
    combined.includes('muert') ||
    combined.includes('traslado') ||
    combined.includes('despacho') ||
    combined.includes('d-te') ||
    combined.includes('merma') ||
    combined.includes('rotura') ||
    combined.includes('remitid')
  ) {
    return 'BAJA';
  }

  if (
    combined.includes('disponible') ||
    combined.includes('en_caja') ||
    combined.includes('en caja') ||
    combined.includes('stock') ||
    combined.includes('deposito') ||
    combined.includes('depósito')
  ) {
    return 'DISPONIBLE';
  }

  return 'COLOCADA';
}

/**
 * Devuelve una etiqueta legible del motivo de baja.
 */
export function getMotivoBajaLabel(animal) {
  if (!animal) return 'Baja';
  if (animal.motivo_salida) return animal.motivo_salida;
  const estCar = String(animal.estado_caravana || '').toUpperCase();
  if (estCar.includes('MUERTE')) return 'Muerte';
  if (estCar.includes('TRASLADO')) return 'Traslado';
  if (estCar.includes('MERMA')) return 'Merma / Rotura';
  return 'Venta / DTe';
}

/**
 * Columnas de categorías ganaderas de un rodeo para descontar cabezas en bajas.
 */
export const RODEO_CATEGORY_COLUMNS = [
  { key: 'terneros', label: 'Terneros', short: 'tern.' },
  { key: 'terneras', label: 'Terneras', short: 'tern.' },
  { key: 'novillitos', label: 'Novillitos', short: 'nov.' },
  { key: 'novillos', label: 'Novillos', short: 'nov.' },
  { key: 'vaquillonas_reposicion', label: 'Vaquillonas Repos.', short: 'vaq.' },
  { key: 'vaquillonas', label: 'Vaquillonas', short: 'vaq.' },
  { key: 'vacas', label: 'Vacas', short: 'vacas' },
  { key: 'vacas_cut', label: 'Vacas CUT', short: 'CUT' },
  { key: 'toros_padres', label: 'Toros Padres', short: 'toros' },
  { key: 'toritos', label: 'Toritos', short: 'toritos' },
  { key: 'toros', label: 'Toros', short: 'toros' },
];

/**
 * Calcula el total de cabezas actual de un rodeo (sumando todas las categorías activas).
 */
export function getRodeoTotalCabezas(rodeo) {
  if (!rodeo) return 0;
  return RODEO_CATEGORY_COLUMNS.reduce((acc, c) => acc + (parseInt(rodeo[c.key], 10) || 0), 0);
}

/**
 * Devuelve un desglose compacto de categorías activas si el rodeo tiene más de una categoría
 * (ej. "96 vaq. · 5 tern.").
 */
export function formatRodeoDesglose(rodeo) {
  if (!rodeo) return '';
  const parts = [];
  const vaq = (parseInt(rodeo.vaquillonas_reposicion, 10) || 0) + (parseInt(rodeo.vaquillonas, 10) || 0);
  const vac = parseInt(rodeo.vacas, 10) || 0;
  const cut = parseInt(rodeo.vacas_cut, 10) || 0;
  const tern = (parseInt(rodeo.terneros, 10) || 0) + (parseInt(rodeo.terneras, 10) || 0);
  const nov = (parseInt(rodeo.novillitos, 10) || 0) + (parseInt(rodeo.novillos, 10) || 0);
  const tor = (parseInt(rodeo.toros_padres, 10) || 0) + (parseInt(rodeo.toritos, 10) || 0) + (parseInt(rodeo.toros, 10) || 0);
  if (vac > 0) parts.push(`${vac} vac.`);
  if (vaq > 0) parts.push(`${vaq} vaq.`);
  if (cut > 0) parts.push(`${cut} CUT`);
  if (tern > 0) parts.push(`${tern} tern.`);
  if (nov > 0) parts.push(`${nov} nov.`);
  if (tor > 0) parts.push(`${tor} toros`);
  return parts.length > 1 ? parts.join(' · ') : '';
}

/**
 * Calcula el patch de descuento de `cantidad` cabezas sobre un rodeo, priorizando `preferredCol`
 * y cayendo en cascada sobre otras categorías con stock si no alcanza en la categoría preferida.
 */
export function buildRodeoDescuentoPatch(rodeo, cantidad, preferredCol = '') {
  if (!rodeo || cantidad <= 0) return { patch: {}, descontadas: 0, detalle: [] };
  let remaining = cantidad;
  const patch = {};
  const detalle = [];

  const orderedCols = [
    ...RODEO_CATEGORY_COLUMNS.filter((c) => c.key === preferredCol),
    ...RODEO_CATEGORY_COLUMNS.filter((c) => c.key !== preferredCol),
  ];

  for (const col of orderedCols) {
    if (remaining <= 0) break;
    const actual = parseInt(rodeo[col.key], 10) || 0;
    if (actual <= 0) continue;
    const take = Math.min(actual, remaining);
    patch[col.key] = actual - take;
    remaining -= take;
    detalle.push(`${take} ${col.label}`);
  }

  return {
    patch,
    descontadas: cantidad - remaining,
    detalle,
  };
}
