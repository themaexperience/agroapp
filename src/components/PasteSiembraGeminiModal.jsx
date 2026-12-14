import React, { useState, useRef } from 'react';
import { X, Copy, Sparkles, Check, ClipboardPaste, Loader2, Upload, FileText } from 'lucide-react';
import { resolveDolarVenta } from '../utils/valuationEngine.js';

export const PROMPT_MAESTRO_SIEMBRA_IA = `Actuá como ingeniero agrónomo de Estancia San José (Cuenca del Salado, Las Flores).
A partir de los audios, fotos, PDFs, presupuestos o notas que te paso a continuación, armá la Orden de Siembra respetando ESTRICTAMENTE este molde con estas etiquetas exactas (sin agregar texto extra antes ni después, sin markdown ni tablas):

CULTIVO: [Nombre del cultivo o pastura, ej: Raigrás Anual]
VARIEDAD: [Variedad o híbrido, o vacío]
TIPO: [Verdeo Anual | Verdeo Estival | Pastura Perenne | Grano/Silaje]
CAMPANA: [Ej: 2026/2027]
FECHA: [YYYY-MM-DD]
ESTADO: [Planificada | Sembrada | Emergida | En Pastoreo]
CONTRATISTA: [Nombre del contratista o "Sembradora propia"]
POTREROS: [Lista separada por coma. Si es superficie parcial indicar ": XX ha", ej: P9, P10: 25 ha, P13, P27]
INSUMOS:
- [Producto] | [dosis] [kg/ha | L/ha | cc/ha | bolsas/ha] | [precio unitario o "A definir"] [USD | ARS]
CALDO: [Litros de agua/ha y orden de mezcla de productos]
LABORES:
- [Nombre de la labor] | [Propio | Contratista] | [costo por ha o "A definir"] [USD/ha | ARS/ha]
NOTAS: [Observaciones operativas de campo]`;

const PLANTILLA_BASE = `CULTIVO: Raigrás Anual
VARIEDAD: Bill Max
TIPO: Verdeo Anual
CAMPANA: 2026/2027
FECHA: 2026-03-15
ESTADO: Planificada
CONTRATISTA: Sembradora propia
POTREROS: P9, P10: 25 ha, P13
INSUMOS:
- Semilla Raigrás | 25 kg/ha | 2.8 USD
- Fosfato Diamónico | 60 kg/ha | 0.95 USD
- Glifosato Full II | 2.5 L/ha | A definir
CALDO: 80 L agua/ha · Orden: corrector pH -> herbicida -> coadyuvante
LABORES:
- Pulverización | Propio | 12 USD/ha
- Siembra Directa | Contratista | 42 USD/ha
NOTAS: Revisar humedad superficial antes de entrar.`;

function safeParseJSON(rawText = '') {
  const cleaned = String(rawText || '')
    .replace(/```json\s*/gi, '')
    .replace(/```\s*/g, '')
    .trim();
  if (!cleaned) return null;
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(cleaned.slice(start, end + 1));
  } catch {
    return null;
  }
}

function parseNumericSafe(seg = '') {
  const s = String(seg || '').trim();
  if (!s || /a definir|a confirmar|sin definir|n\/a|^-$|^s\/d$/i.test(s)) return 0;
  const m = s.match(/(\d+(?:[.,]\d+)?)/);
  if (!m) return 0;
  return parseFloat(m[1].replace(',', '.')) || 0;
}

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = String(reader.result || '');
      const idx = res.indexOf(',');
      resolve(idx >= 0 ? res.slice(idx + 1) : res);
    };
    reader.onerror = () => reject(new Error(`No se pudo leer ${file.name}`));
    reader.readAsDataURL(file);
  });
}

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
      const dosis_ha = parseNumericSafe(dosisSeg);
      let unidad = 'kg/ha';
      if (/cc|ml/i.test(dosisSeg)) unidad = 'cc/ha';
      else if (/bolsa/i.test(dosisSeg)) unidad = 'bolsas/ha';
      else if (/\bl\b|l\/ha|litro/i.test(dosisSeg)) unidad = 'L/ha';

      const precioSeg = segs[2] || '';
      let precio_unitario = parseNumericSafe(precioSeg);
      if (precio_unitario > 0 && /ars|\$/i.test(precioSeg) && !/usd/i.test(precioSeg) && tc > 0) {
        precio_unitario = Math.round((precio_unitario / tc) * 100) / 100;
      }

      const prodLow = producto.toLowerCase();
      const tipo = /semilla|raigras|avena|festuca|agropiro|maiz|sorgo|alfalfa|lotus|moha/.test(prodLow)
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
      let costo_ha = parseNumericSafe(costoSeg);
      if (costo_ha > 0 && /ars|\$/i.test(costoSeg) && !/usd/i.test(costoSeg) && tc > 0) {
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
  const [attachedFiles, setAttachedFiles] = useState([]);
  const [parsing, setParsing] = useState(false);
  const [preview, setPreview] = useState(null);
  const [errorMsg, setErrorMsg] = useState('');
  const fileInputRef = useRef(null);

  if (!open) return null;
  const tc = resolveDolarVenta(dolarRef);

  function handleCopyTemplate() {
    navigator.clipboard?.writeText(PLANTILLA_BASE);
    notify?.('Plantilla base copiada al portapapeles.', 'success');
  }

  function handleCopyMasterPrompt() {
    navigator.clipboard?.writeText(PROMPT_MAESTRO_SIEMBRA_IA);
    notify?.(
      'Prompt maestro copiado: pegalo en Gemini junto con tus audios, fotos o PDFs',
      'success'
    );
  }

  async function handleFilesSelected(e) {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;
    setErrorMsg('');
    const binaryFiles = [];
    let appendedText = '';

    for (const f of files) {
      const lower = f.name.toLowerCase();
      if (lower.endsWith('.txt') || lower.endsWith('.csv') || f.type.startsWith('text/')) {
        try {
          const txt = await f.text();
          appendedText += (appendedText ? '\n\n' : '') + txt;
        } catch {
          setErrorMsg(`No se pudo leer el archivo de texto ${f.name}.`);
        }
      } else {
        binaryFiles.push(f);
      }
    }

    if (appendedText) {
      setRawText((prev) => (prev.trim() ? `${prev.trim()}\n\n${appendedText}` : appendedText));
      setPreview(null);
    }
    if (binaryFiles.length > 0) {
      setAttachedFiles((prev) => [...prev, ...binaryFiles]);
      setPreview(null);
    }
    if (fileInputRef.current) fileInputRef.current.value = '';
  }

  async function handleParseText() {
    const txt = rawText.trim();
    if (!txt && attachedFiles.length === 0) {
      setErrorMsg('Pegá un texto o subí uno o más archivos antes de procesar.');
      return;
    }
    setErrorMsg('');

    // 1. Parser local instantáneo en 0 ms (si hay texto con etiquetas y sin binarios pendientes)
    if (txt && attachedFiles.length === 0) {
      const localResult = parseStructuredLocal(txt, potreros, tc);
      if (
        localResult &&
        (localResult.cultivo ||
          localResult.lotes_asignados.length > 0 ||
          localResult.insumos.length > 0)
      ) {
        setPreview(localResult);
        return;
      }
    }

    // 2. Respaldo Gemini 2.5 Flash blindado (texto libre y/o múltiples PDFs/imágenes)
    setParsing(true);
    try {
      const potList = (potreros || [])
        .map((p) => `P#${p.numero} (${p.nombre || `Potrero ${p.numero}`}: ${p.hectareas} ha)`)
        .join(', ');
      const prompt = `Convertí esta información de siembra en JSON estricto para Estancia San José.
Potreros reales del campo: ${potList}
${txt ? `Texto pegado:\n"""\n${txt}\n"""` : 'Analizá los archivos adjuntos.'}
Reglas: si un precio dice "A definir" o no figura, devolvé 0.
Devolvé SOLO un JSON válido (sin markdown ni texto extra) con esta estructura:
{
  "cultivo": "string",
  "variedad": "string",
  "tipo_recurso": "Verdeo Anual | Verdeo Estival | Pastura Perenne | Grano/Silaje",
  "campana": "2026/2027",
  "fecha": "YYYY-MM-DD o vacío",
  "estado": "Planificada",
  "contratista": "string",
  "potreros_texto": "ej: P9, P10: 25 ha, P13",
  "insumos": [{"producto":"string","tipo":"Semilla|Fertilizante|Agroquímico/Coadyuvante","dosis_ha":0,"unidad":"kg/ha|L/ha|cc/ha|bolsas/ha","precio_unitario":0}],
  "indicaciones_caldo": "string",
  "laboreos": [{"labor":"string","modalidad":"Propio|Contratista","costo_ha":0}],
  "notas_campo": "string"
}`;

      const parts = [{ text: prompt }];
      for (const f of attachedFiles) {
        const b64 = await fileToBase64(f);
        parts.push({
          inlineData: {
            mimeType: f.type || 'application/pdf',
            data: b64,
          },
        });
      }

      const res = await fetch('/api/gemini', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'gemini-2.5-flash',
          contents: [{ role: 'user', parts }],
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const rawBody = await res.text();
      if (!rawBody || !rawBody.trim()) {
        throw new Error('Respuesta vacía del servidor IA');
      }
      let data = null;
      try {
        data = JSON.parse(rawBody);
      } catch {
        throw new Error('Respuesta no válida del servidor IA');
      }
      const outText =
        data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
      const parsed = safeParseJSON(outText);
      if (!parsed) throw new Error('No se pudo estructurar la respuesta en JSON.');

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
      setErrorMsg(
        `No se pudo interpretar automáticamente (${err.message}). Probá pegando el bloque con el Molde Maestro para carga instantánea en 0ms.`
      );
    } finally {
      setParsing(false);
    }
  }

  const costoEstimadoUsd = preview
    ? (preview.insumos || []).reduce(
        (acc, it) =>
          acc +
          (Number(it.dosis_ha) || 0) *
            (Number(it.precio_unitario) || 0) *
            (preview.superficie_total_ha || 0),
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
                Pegar / Subir Orden Completa de Siembra
              </h3>
              <p className="text-[11px] text-slate-500">
                Parser local instantáneo (0ms) con etiquetas o lectura multi-archivo (TXT, CSV, PDF, imágenes) con IA.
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
              Pegá el bloque estructurado o subí archivos (.txt, .csv, .pdf, imágenes):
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
                <span>Plantilla</span>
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

          {/* Subida multi-archivo */}
          <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-slate-50 border border-dashed border-slate-300">
            <div className="flex items-center gap-2 text-slate-600">
              <Upload className="w-4 h-4 text-emerald-700 shrink-0" />
              <span>Subir uno o varios archivos juntos (TXT/CSV en UTF-8, PDFs, fotos):</span>
            </div>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".txt,.csv,.pdf,.jpg,.jpeg,.png,.webp"
              onChange={handleFilesSelected}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="px-3 py-1.5 rounded-lg bg-white hover:bg-emerald-50 text-emerald-900 border border-emerald-300 text-[11px] font-bold cursor-pointer"
            >
              + Seleccionar Archivos
            </button>
          </div>

          {attachedFiles.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {attachedFiles.map((f, idx) => (
                <span
                  key={`${f.name}-${idx}`}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-sky-50 border border-sky-200 text-sky-900 text-[11px] font-bold"
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span className="truncate max-w-[180px]">{f.name}</span>
                  <button
                    type="button"
                    onClick={() =>
                      setAttachedFiles((prev) => prev.filter((_, i) => i !== idx))
                    }
                    className="text-sky-600 hover:text-rose-600 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              ))}
            </div>
          )}

          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 font-semibold">
              {errorMsg}
            </div>
          )}

          <div className="flex justify-end">
            <button
              type="button"
              disabled={parsing || (!rawText.trim() && attachedFiles.length === 0)}
              onClick={handleParseText}
              className="px-4 py-2 rounded-xl bg-emerald-800 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition"
            >
              {parsing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
              <span>{parsing ? 'Interpretando...' : 'Analizar y Previsualizar'}</span>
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
                  <div className="text-[10px] text-slate-600">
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
