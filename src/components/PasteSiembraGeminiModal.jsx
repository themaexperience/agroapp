import React, { useState } from 'react';
import { X, Copy, Sparkles, Check, ClipboardPaste, Loader2 } from 'lucide-react';
import { resolveDolarVenta } from '../utils/valuationEngine.js';

const PROMPT_MAESTRO_IA = `Actuá como ingeniero agrónomo de Estancia San José (Cuenca del Salado, Las Flores).
A partir de los audios, fotos, PDFs, presupuestos o notas que te paso a continuación, armá la Orden de Siembra respetando ESTRICTAMENTE este molde con estas etiquetas exactas (sin agregar texto extra antes ni después, sin markdown ni tablas):

CULTIVO: [Nombre del cultivo o pastura, ej: Raigrás Anual]
VARIEDAD: [Variedad o híbrido, o vacío]
TIPO: [Verdeo Anual | Pastura Perenne | Grano/Silaje]
CAMPANA: [Ej: 2026/2027]
FECHA: [YYYY-MM-DD]
ESTADO: [Planificada | Sembrada | Emergida | En Pastoreo]
CONTRATISTA: [Nombre del contratista o "Sembradora propia"]
POTREROS: [Lista separada por coma. Si es superficie parcial indicar ": XX ha", ej: P1, P4, P5: 25 ha]
INSUMOS:
- [Producto] | [dosis] [kg/ha | L/ha | cc/ha | bolsas/ha] | [precio unitario] [USD | ARS]
CALDO: [Litros de agua/ha y orden de mezcla de productos]
LABORES:
- [Nombre de la labor] | [Propio | Contratista] | [costo por ha] [USD/ha | ARS/ha]
NOTAS: [Observaciones operativas de campo]`;

const PLANTILLA_BASE = `CULTIVO: Raigrás Anual
VARIEDAD: Bill Max
TIPO: Verdeo Anual
CAMPANA: 2026/2027
FECHA: 2026-03-15
ESTADO: Planificada
CONTRATISTA: Sembradora propia
POTREROS: P1, P4, P5: 25 ha
INSUMOS:
- Semilla Raigrás | 25 kg/ha | 2.8 USD
- Fosfato Diamónico | 60 kg/ha | 0.95 USD
- Glifosato Full II | 2.5 L/ha | 4.5 USD
CALDO: 80 L agua/ha · Orden: corrector pH -> herbicida -> coadyuvante
LABORES:
- Pulverización | Propio | 12 USD/ha
- Siembra Directa | Contratista | 42 USD/ha
NOTAS: Revisar humedad superficial antes de entrar.`;

function parsePotrerosText(rawStr = '', potreros = []) {
  const lotes = [];
  const parts = String(rawStr || '')
    .split(/[,;\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  parts.forEach((part) => {
    const numMatch = part.match(/(?:potrero|p|#)\s*#?\s*(\d+)/i) || part.match(/^(\d+)/);
    if (!numMatch) return;
    const pNum = Number(numMatch[1]);
    const potObj = (potreros || []).find((p) => Number(p.numero) === pNum);
    const haTot = Number(potObj?.hectareas || 0);
    const haMatch = part.match(/(\d+(?:[.,]\d+)?)\s*ha/i);
    const haParcial = haMatch ? parseFloat(haMatch[1].replace(',', '.')) : null;
    const haSemb =
      haParcial != null && haParcial > 0
        ? haTot > 0
          ? Math.min(haTot, haParcial)
          : haParcial
        : haTot;

    if (!lotes.some((l) => l.potrero_numero === pNum)) {
      lotes.push({
        potrero_id: potObj?.id ?? null,
        potrero_numero: pNum,
        potrero_nombre: potObj?.nombre || `Potrero ${pNum}`,
        hectareas_sembradas: haSemb || 0,
        hectareas_totales_potrero: haTot || haSemb || 0,
      });
    }
  });
  return lotes;
}

function parseStructuredLocal(text, potreros = [], tc = 1600) {
  const lines = String(text || '').split(/\r?\n/);
  const hasTags = /(CULTIVO|POTREROS|INSUMOS|LABORES)\s*:/i.test(text);
  if (!hasTags) return null;

  const fields = {};
  const insumosLines = [];
  const laboresLines = [];
  let section = null;

  lines.forEach((rawLine) => {
    const line = rawLine.trim();
    if (!line) return;
    const tagMatch = line.match(
      /^(CULTIVO|VARIEDAD|TIPO|CAMPA[ÑN]A|FECHA|ESTADO|CONTRATISTA|POTREROS|INSUMOS|CALDO|LABORES|NOTAS)\s*:\s*(.*)$/i
    );
    if (tagMatch) {
      const key = tagMatch[1].toUpperCase().replace('Ñ', 'N');
      const val = tagMatch[2].trim();
      if (key === 'INSUMOS') {
        section = 'INSUMOS';
        if (val) insumosLines.push(val);
      } else if (key === 'LABORES') {
        section = 'LABORES';
        if (val) laboresLines.push(val);
      } else {
        section = null;
        fields[key] = val;
      }
      return;
    }
    if (section === 'INSUMOS') insumosLines.push(line.replace(/^[-•*]\s*/, ''));
    else if (section === 'LABORES') laboresLines.push(line.replace(/^[-•*]\s*/, ''));
  });

  const lotes = parsePotrerosText(fields.POTREROS || '', potreros);
  const totalHa =
    Math.round(lotes.reduce((acc, l) => acc + (Number(l.hectareas_sembradas) || 0), 0) * 10) / 10;

  const insumos = insumosLines
    .map((ln) => {
      const segs = ln.split('|').map((s) => s.trim());
      const producto = segs[0] || '';
      if (!producto) return null;
      const dosisSeg = segs[1] || '';
      const dosisMatch = dosisSeg.match(/(\d+(?:[.,]\d+)?)/);
      const dosis_ha = dosisMatch ? parseFloat(dosisMatch[1].replace(',', '.')) : 0;
      let unidad = 'kg/ha';
      if (/cc|ml/i.test(dosisSeg)) unidad = 'cc/ha';
      else if (/bolsa/i.test(dosisSeg)) unidad = 'bolsas/ha';
      else if (/\bl\b|l\/ha|litro/i.test(dosisSeg)) unidad = 'L/ha';

      const precioSeg = segs[2] || '';
      const pMatch = precioSeg.match(/(\d+(?:[.,]\d+)?)/);
      let precio_unitario = pMatch ? parseFloat(pMatch[1].replace(',', '.')) : 0;
      if (/ars|\$/i.test(precioSeg) && !/usd/i.test(precioSeg) && tc > 0) {
        precio_unitario = Math.round((precio_unitario / tc) * 100) / 100;
      }

      const prodLow = producto.toLowerCase();
      const tipo = /semilla|raigras|avena|festuca|agropiro|maiz|sorgo|alfalfa|lotus/.test(prodLow)
        ? 'Semilla'
        : /fosfato|urea|fertiliz|pda|map|sps/.test(prodLow)
        ? 'Fertilizante'
        : 'Agroquímico/Coadyuvante';

      return { producto, tipo, dosis_ha, unidad, precio_unitario };
    })
    .filter(Boolean);

  const laboreos = laboresLines
    .map((ln) => {
      const segs = ln.split('|').map((s) => s.trim());
      const labor = segs[0] || '';
      if (!labor) return null;
      const modalidad = /contrat/i.test(segs[1] || '') ? 'Contratista' : 'Propio';
      const costoSeg = segs[2] || segs[1] || '';
      const cMatch = costoSeg.match(/(\d+(?:[.,]\d+)?)/);
      let costo_ha = cMatch ? parseFloat(cMatch[1].replace(',', '.')) : 0;
      if (/ars|\$/i.test(costoSeg) && !/usd/i.test(costoSeg) && tc > 0) {
        costo_ha = Math.round((costo_ha / tc) * 100) / 100;
      }
      return { labor, modalidad, costo_ha };
    })
    .filter(Boolean);

  return {
    source: 'local',
    cultivo: fields.CULTIVO || '',
    variedad: fields.VARIEDAD || '',
    tipo_recurso: fields.TIPO || 'Verdeo Anual',
    campana: fields.CAMPANA || '2026/2027',
    fecha: fields.FECHA || '',
    estado: fields.ESTADO || 'Planificada',
    contratista: fields.CONTRATISTA || '',
    lotes_asignados: lotes,
    superficie_total_ha: totalHa,
    insumos,
    indicaciones_caldo: fields.CALDO || '',
    laboreos,
    notas_campo: fields.NOTAS || '',
  };
}

export default function PasteSiembraGeminiModal({
  open,
  onClose,
  potreros = [],
  dolarRef = 1600,
  onApplyParsed,
  notify,
}) {
  const [rawText, setRawText] = useState('');
  const [parsing, setParsing] = useState(false);
  const [preview, setPreview] = useState(null);
  const [errorMsg, setErrorMsg] = useState('');

  if (!open) return null;
  const tc = resolveDolarVenta(dolarRef);

  function handleCopyTemplate() {
    navigator.clipboard?.writeText(PLANTILLA_BASE);
    notify?.('Plantilla base copiada al portapapeles.', 'success');
  }

  function handleCopyMasterPrompt() {
    navigator.clipboard?.writeText(PROMPT_MAESTRO_IA);
    notify?.(
      'Prompt maestro copiado: pegalo en Gemini junto con tus audios, fotos o PDFs',
      'success'
    );
  }

  async function handleParseText() {
    const txt = rawText.trim();
    if (!txt) {
      setErrorMsg('Pegá un texto o receta antes de procesar.');
      return;
    }
    setErrorMsg('');

    // 1. Parser local instantáneo (0ms, sin gastar cuota)
    const localResult = parseStructuredLocal(txt, potreros, tc);
    if (localResult && (localResult.cultivo || localResult.lotes_asignados.length > 0 || localResult.insumos.length > 0)) {
      setPreview(localResult);
      return;
    }

    // 2. Respaldo Gemini 2.5 Flash para texto libre / conversacional
    setParsing(true);
    try {
      const potList = (potreros || [])
        .map((p) => `P#${p.numero} (${p.nombre || `Potrero ${p.numero}`}: ${p.hectareas} ha)`)
        .join(', ');
      const prompt = `Convertí este texto de siembra en JSON estricto para Estancia San José.
Potreros reales del campo: ${potList}
Texto pegado:
"""
${txt}
"""
Devolvé SOLO un JSON válido (sin markdown) con esta estructura:
{
  "cultivo": "string",
  "variedad": "string",
  "tipo_recurso": "Verdeo Anual | Pastura Perenne | Grano/Silaje",
  "campana": "2026/2027",
  "fecha": "YYYY-MM-DD o vacío",
  "estado": "Planificada",
  "contratista": "string",
  "potreros_texto": "ej: P1, P4, P5: 25 ha",
  "insumos": [{"producto":"string","tipo":"Semilla|Fertilizante|Agroquímico/Coadyuvante","dosis_ha":0,"unidad":"kg/ha|L/ha|cc/ha|bolsas/ha","precio_unitario":0}],
  "indicaciones_caldo": "string",
  "laboreos": [{"labor":"string","modalidad":"Propio|Contratista","costo_ha":0}],
  "notas_campo": "string"
}`;

      const res = await fetch('/api/gemini', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'gemini-2.5-flash',
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const outText = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
      const jsonMatch = outText.match(/\{[\s\S]*\}/);
      if (!jsonMatch) throw new Error('No se pudo estructurar el texto.');
      const parsed = JSON.parse(jsonMatch[0]);
      const lotes = parsePotrerosText(parsed.potreros_texto || '', potreros);
      const totalHa =
        Math.round(lotes.reduce((acc, l) => acc + (Number(l.hectareas_sembradas) || 0), 0) * 10) / 10;

      setPreview({
        source: 'gemini',
        cultivo: parsed.cultivo || '',
        variedad: parsed.variedad || '',
        tipo_recurso: parsed.tipo_recurso || 'Verdeo Anual',
        campana: parsed.campana || '2026/2027',
        fecha: parsed.fecha || '',
        estado: parsed.estado || 'Planificada',
        contratista: parsed.contratista || '',
        lotes_asignados: lotes,
        superficie_total_ha: totalHa,
        insumos: Array.isArray(parsed.insumos) ? parsed.insumos : [],
        indicaciones_caldo: parsed.indicaciones_caldo || '',
        laboreos: Array.isArray(parsed.laboreos) ? parsed.laboreos : [],
        notas_campo: parsed.notas_campo || '',
      });
    } catch (err) {
      setErrorMsg(`No se pudo interpretar automáticamente (${err.message}). Probá usando la Plantilla Base.`);
    } finally {
      setParsing(false);
    }
  }

  const costoEstimadoUsd = preview
    ? (preview.insumos || []).reduce(
        (acc, it) =>
          acc + (Number(it.dosis_ha) || 0) * (Number(it.precio_unitario) || 0) * (preview.superficie_total_ha || 0),
        0
      ) +
      (preview.laboreos || []).reduce(
        (acc, lb) => acc + (Number(lb.costo_ha) || 0) * (preview.superficie_total_ha || 0),
        0
      )
    : 0;

  return (
    <div className="fixed inset-0 z-[1200] bg-slate-900/55 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white w-full max-w-3xl max-h-[90vh] rounded-2xl shadow-2xl border border-slate-200 flex flex-col overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800">
              <ClipboardPaste className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-black text-slate-950">
                Pegar Siembra desde Gemini / Texto
              </h3>
              <p className="text-[11px] text-slate-500">
                Parser híbrido: instantáneo (0ms) con etiquetas o respaldo Gemini 2.5 Flash para texto libre.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="font-bold text-slate-700">
              Bloque de siembra o texto libre del agrónomo / Gemini:
            </label>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={handleCopyMasterPrompt}
                className="px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer shadow-xs transition"
              >
                <Sparkles className="w-3.5 h-3.5 text-emerald-200" />
                <span>✨ Copiar Prompt + Molde para cualquier chat IA</span>
              </button>
              <button
                type="button"
                onClick={handleCopyTemplate}
                className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-200 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
              >
                <Copy className="w-3 h-3" />
                <span>Copiar Plantilla Base</span>
              </button>
            </div>
          </div>

          <textarea
            rows={7}
            value={rawText}
            onChange={(e) => {
              setRawText(e.target.value);
              setPreview(null);
            }}
            placeholder="Pegá acá el bloque de siembra armado con Gemini o escribí los datos del lote, insumos y labores..."
            className="w-full p-3 rounded-xl border border-slate-300 bg-slate-50 focus:bg-white text-xs font-mono text-slate-900 focus:outline-none focus:border-emerald-600"
          />

          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 font-semibold">
              {errorMsg}
            </div>
          )}

          <div className="flex justify-end">
            <button
              type="button"
              disabled={parsing || !rawText.trim()}
              onClick={handleParseText}
              className="px-4 py-2 rounded-xl bg-emerald-800 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition"
            >
              {parsing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
              <span>{parsing ? 'Interpretando con Gemini...' : 'Analizar y Previsualizar'}</span>
            </button>
          </div>

          {preview && (
            <div className="p-4 rounded-2xl bg-emerald-50/50 border border-emerald-200 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-emerald-200/70">
                <div className="font-black text-emerald-950 text-sm">
                  Vista Previa Detectada: {preview.cultivo || 'Sin cultivo'}{' '}
                  {preview.variedad ? `(${preview.variedad})` : ''}
                </div>
                <span className="px-2 py-0.5 rounded-full bg-white border border-emerald-300 text-[10px] font-bold text-emerald-800">
                  {preview.source === 'local' ? '⚡ Parser Local (0ms)' : '✨ Gemini 2.5 Flash'}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 tabular-nums">
                <div className="p-2.5 rounded-xl bg-white border border-slate-200">
                  <div className="text-[10px] font-bold uppercase text-slate-500">Potreros &amp; Superficie</div>
                  <div className="font-black text-slate-900 mt-0.5">
                    {preview.superficie_total_ha} ha ({preview.lotes_asignados.length} pot.)
                  </div>
                  <div className="text-[10.5px] text-slate-600 truncate">
                    {preview.lotes_asignados.map((l) => `P#${l.potrero_numero} (${l.hectareas_sembradas}ha)`).join(', ') || 'Sin potreros'}
                  </div>
                </div>
                <div className="p-2.5 rounded-xl bg-white border border-slate-200">
                  <div className="text-[10px] font-bold uppercase text-slate-500">Receta &amp; Labores</div>
                  <div className="font-black text-slate-900 mt-0.5">
                    {preview.insumos.length} insumos · {preview.laboreos.length} labores
                  </div>
                  <div className="text-[10.5px] text-slate-600 truncate">
                    {preview.insumos.slice(0, 2).map((i) => `${i.producto} (${i.dosis_ha} ${i.unidad})`).join(', ') || 'Sin insumos'}
                  </div>
                </div>
                <div className="p-2.5 rounded-xl bg-white border border-slate-200">
                  <div className="text-[10px] font-bold uppercase text-slate-500">Costo Estimado</div>
                  <div className="font-black text-emerald-800 mt-0.5">
                    USD {Math.round(costoEstimadoUsd).toLocaleString('es-AR')}
                  </div>
                  <div className="text-[10.5px] text-slate-600">
                    ${Math.round(costoEstimadoUsd * tc).toLocaleString('es-AR')} ARS
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-bold cursor-pointer"
          >
            Cancelar
          </button>
          <button
            type="button"
            disabled={!preview}
            onClick={() => {
              if (!preview) return;
              onApplyParsed?.(preview);
              onClose?.();
            }}
            className="px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white text-xs font-black inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Check className="w-4 h-4" />
            <span>Cargar en Formulario</span>
          </button>
        </div>
      </div>
    </div>
  );
}
