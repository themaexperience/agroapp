// src/utils/siembraUtils.js
// Parser único y limpio de metadatos de siembra compartido por Siembras, Ficha Técnica, Calendario y Mapa.

function extractMultiLotesBlock(raw = '') {
  const idx = raw.search(/\[MultiLotes:\s*\{/i);
  if (idx < 0) return { obj: null, cleaned: raw };
  const jsonStart = raw.indexOf('{', idx);
  if (jsonStart < 0) return { obj: null, cleaned: raw };

  let depth = 0;
  let inStr = false;
  let escaped = false;
  let jsonEnd = -1;

  for (let i = jsonStart; i < raw.length; i++) {
    const ch = raw[i];
    if (inStr) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        jsonEnd = i;
        break;
      }
    }
  }

  if (jsonEnd < 0) return { obj: null, cleaned: raw };

  let obj = null;
  try {
    obj = JSON.parse(raw.slice(jsonStart, jsonEnd + 1));
  } catch {}

  let blockEnd = jsonEnd + 1;
  while (blockEnd < raw.length && /\s/.test(raw[blockEnd])) blockEnd += 1;
  if (raw[blockEnd] === ']') blockEnd += 1;

  const cleaned = `${raw.slice(0, idx)}${raw.slice(blockEnd)}`;
  return { obj, cleaned };
}

export function parseSiembraData(siembra, potrerosList = []) {
  const obsRaw = String(siembra?.observaciones || '');
  const { obj: multiBracketObj, cleaned: afterMulti } = extractMultiLotesBlock(obsRaw);
  let multiObj = multiBracketObj;

  // Fallback legado __MULTI_POTRERO__:{...}
  if (!multiObj) {
    const multiLegacyMatch = afterMulti.match(/__MULTI_POTRERO__:(\{[\s\S]*?\})(?:\n|$)/);
    if (multiLegacyMatch) {
      try {
        multiObj = JSON.parse(multiLegacyMatch[1]);
      } catch {}
    }
  }

  // 2. Extraer [Caldo/Dilución: ...] y [EQUIPO: ...]
  const caldoMatch = afterMulti.match(/\[Caldo\/Dilució?n:\s*([\s\S]*?)\]/i) || afterMulti.match(/\[Caldo\/Dilucion:\s*([\s\S]*?)\]/i);
  const equipoMatch = afterMulti.match(/\[EQUIPO:\s*([\s\S]*?)\]/i);

  const caldo = caldoMatch ? caldoMatch[1].trim() : '';
  const equipo = equipoMatch ? equipoMatch[1].trim() : String(siembra?.contratista_equipo || '').trim();

  // 3. Limpiar TODAS las etiquetas internas entre corchetes y restos de JSON
  const notasLimpias = afterMulti
    .replace(/__MULTI_POTRERO__:\{[\s\S]*?\}(?:\n|$)/g, '')
    .replace(/\[Caldo\/Dilució?n:[\s\S]*?\]/gi, '')
    .replace(/\[Caldo\/Dilucion:[\s\S]*?\]/gi, '')
    .replace(/\[EQUIPO:[\s\S]*?\]/gi, '')
    .replace(/\[VENTANA:[\s\S]*?\]/gi, '')
    .replace(/\[[A-ZÁÉÍÓÚÑ_\/ ]+:[\s\S]*?\]/g, '')
    .replace(/\}\]/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  // 4. Construir lotesAsignados (multi-potrero o potrero único)
  let lotesAsignados = [];
  if (multiObj && Array.isArray(multiObj.lotes_asignados) && multiObj.lotes_asignados.length > 0) {
    lotesAsignados = multiObj.lotes_asignados
      .map((l) => {
        const pNum = Number(l.potrero_numero);
        if (!pNum) return null;
        const potObj = (potrerosList || []).find((p) => Number(p.numero) === pNum);
        const haTot = Number(l.hectareas_totales_potrero ?? potObj?.hectareas ?? 0);
        const haSemb = Number(l.hectareas_sembradas ?? haTot);
        return {
          potrero_id: l.potrero_id ?? potObj?.id ?? null,
          potrero_numero: pNum,
          potrero_nombre: l.potrero_nombre || potObj?.nombre || `Potrero ${pNum}`,
          hectareas_sembradas: Number(haSemb.toFixed(2)),
          hectareas_totales_potrero: Number(haTot.toFixed(2)),
        };
      })
      .filter(Boolean);
  } else if (Number(siembra?.potrero_numero)) {
    const pNum = Number(siembra.potrero_numero);
    const potObj = (potrerosList || []).find((p) => Number(p.numero) === pNum);
    const haTot = Number(potObj?.hectareas || 0);
    const haSemb = Number(siembra.ha_sembradas || siembra.hectareas || haTot || 0);
    lotesAsignados = [
      {
        potrero_id: potObj?.id ?? null,
        potrero_numero: pNum,
        potrero_nombre: potObj?.nombre || `Potrero ${pNum}`,
        hectareas_sembradas: Number(haSemb.toFixed(2)),
        hectareas_totales_potrero: Number((haTot || haSemb).toFixed(2)),
      },
    ];
  }

  const superficieTotalHa =
    lotesAsignados.length > 0
      ? Number(lotesAsignados.reduce((acc, l) => acc + (Number(l.hectareas_sembradas) || 0), 0).toFixed(2))
      : Number(siembra?.ha_sembradas || siembra?.hectareas || 0);

  const tipoRecurso = multiObj?.tipo_recurso || siembra?.tipo_recurso || 'Verdeo Anual';
  const modRaw =
    multiObj?.modalidad_agronomica ||
    siembra?.modalidad_agronomica ||
    (/refertiliz|manejo|maleza|limpieza/i.test(`${siembra?.cultivo_variedad || ''} ${obsRaw}`)
      ? 'Manejo / Refertilización'
      : /promoci[oó]n|regeneraci[oó]n/i.test(`${siembra?.cultivo_variedad || ''} ${obsRaw}`)
        ? 'Promoción'
        : 'Siembra');
  const modalidadAgronomica = /refertiliz|manejo/i.test(String(modRaw))
    ? 'Manejo / Refertilización'
    : /promoci[oó]n/i.test(String(modRaw))
      ? 'Promoción'
      : 'Siembra';

  return {
    lotesAsignados,
    lotes_asignados: lotesAsignados,
    superficieTotalHa,
    superficie_total_ha: superficieTotalHa,
    tipoRecurso,
    tipo_recurso: tipoRecurso,
    modalidadAgronomica,
    modalidad_agronomica: modalidadAgronomica,
    caldo,
    equipo,
    notasLimpias,
  };
}

export function getRecordatorioManejoCultivo(cultivo = '', modalidad = 'Siembra', tipoRecurso = '') {
  const txt = `${cultivo} ${modalidad} ${tipoRecurso}`.toLowerCase();
  if (/sorgo/.test(txt)) return 'Entrada ≥ 70 cm · Pastoreo rotativo';
  if (/promoci[oó]n/.test(txt) && /raigr[aá]s/.test(txt)) {
    return 'Clausura hasta Abril · Bloques de Magnesio al entrar';
  }
  if (/pastura|perenne|agropiro|festuca|lotus|alfalfa/.test(txt)) {
    return 'Pastoreo liviano de macollaje · No talar';
  }
  return '';
}

export default parseSiembraData;
