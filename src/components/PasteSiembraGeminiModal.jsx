import React, { useState, useRef } from 'react';
import { X, Copy, Sparkles, Check, ClipboardPaste, Loader2, Upload, FileText } from 'lucide-react';
import { resolveDolarVenta } from '../utils/valuationEngine.js';
import { callGeminiJSON, isPlainTextFile, MAX_GEMINI_BATCH_FILES } from '../services/geminiService.js';

export const PROMPT_MAESTRO_SIEMBRA_IA = `Actuá como ingeniero agrónomo de Estancia San José (Cuenca del Salado, Las Flores).
A partir de los audios, fotos, PDFs, presupuestos o notas que te paso a continuación, armá la Orden de Siembra respetando ESTRICTAMENTE este molde con estas etiquetas exactas (sin agregar texto extra antes ni después, sin markdown ni tablas):

CULTIVO: [Nombre del cultivo o pastura, ej: Raigrás Anual]
VARIEDAD: [Variedad o híbrido, o vacío]
TIPO: [Verdeo Anual | Verdeo Estival | Pastura Perenne | Grano/Silaje]
MODALIDAD: [Siembra | Promoción | Manejo / Refertilización]
CAMPANA: [Ej: 2026/2027]
FECHA: [YYYY-MM-DD]
ESTADO: [Planificada | Sembrada | Emergida | En Pastoreo]
CONTRATISTA: [Nombre del contratista o "Sembradora propia"]
POTREROS: [Lista separada por coma. Si es superficie parcial indicar ": XX ha", ej: P9, P10: 25 ha, P13, P27]
INSUMOS:
- [Producto] | [Semilla | Fertilizante | Agroquímico/Coadyuvante] | [Dosis_por_ha] | [kg/ha | L/ha | bolsas/ha | cc/ha] | [Precio_Unitario] | [USD | ARS]
CALDO: [Litros de agua/ha y orden de mezcla de productos]
LABORES:
- [Nombre_Labor] | [Propio | Contratista] | [YYYY-MM-DD] | [Costo_ha] [USD | ARS]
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
- Semilla Raigrás | Semilla | 25 | kg/ha | 2.80 | USD
- Fosfato Monoamónico 11-52-00 | Fertilizante | 50 | kg/ha | 1.11 | USD
- Glifosato Full II | Agroquímico/Coadyuvante | 2.5 | L/ha | 4.50 | USD
CALDO: 80 L agua/ha · Orden: corrector pH -> herbicida -> coadyuvante
LABORES:
- Pulverización | Propio | 2026-03-10 | 12 USD
- Siembra Directa | Contratista | 2026-03-15 | 42 USD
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

    const haSembClean = Number((haSemb || 0).toFixed(2));
    const haTotClean = Number((haTot || haSemb || 0).toFixed(2));

    if (!lotes.some((l) => l.potrero_numero === pNum)) {
      lotes.push({
        potrero_id: potObj?.id ?? null,
        potrero_numero: pNum,
        potrero_nombre: potObj?.nombre || `Potrero ${pNum}`,
        hectareas_sembradas: haSembClean,
        hectareas_totales_potrero: haTotClean,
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
      /^(CULTIVO|VARIEDAD|TIPO|MODALIDAD|CAMPA[ÑN]A|FECHA|ESTADO|CONTRATISTA|POTREROS|INSUMOS|CALDO|LABORES|NOTAS)\s*:\s*(.*)$/i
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

  const normalizeUnidad = (raw = '') => {
    const u = String(raw || '').trim().toLowerCase();
    if (/cc|ml/.test(u)) return 'cc/ha';
    if (/bolsa/.test(u)) return 'bolsas/ha';
    if (/unid/.test(u)) return 'unid/ha';
    if (/\bl\b|l\/ha|litro/.test(u)) return 'L/ha';
    return 'kg/ha';
  };

  const normalizeCategoria = (raw = '', prodName = '') => {
    const s = `${raw} ${prodName}`.toLowerCase();
    if (/semilla|raigras|avena|festuca|agropiro|maiz|sorgo|alfalfa|lotus|moha/.test(s)) return 'Semilla';
    if (/fosfato|urea|fertiliz|pda|map|sps/.test(s)) return 'Fertilizante';
    return 'Agroquímico/Coadyuvante';
  };

  const insumos = insumosLines
    .map((ln) => {
      const segs = ln.split('|').map((s) => s.trim());
      const producto = segs[0] || '';
      if (!producto) return null;

      let tipo = 'Agroquímico/Coadyuvante';
      let dosis_ha = 0;
      let unidad = 'kg/ha';
      let precio_unitario = 0;
      let moneda = 'USD';

      if (segs.length >= 4) {
        // Formato explícito 6 columnas: Producto | Categoria | Dosis_por_ha | Unidad | Precio_Unitario | Moneda
        tipo = normalizeCategoria(segs[1] || '', producto);
        dosis_ha = parseNumericSafe(segs[2] || '');
        unidad = normalizeUnidad(segs[3] || segs[2] || '');
        const precioSeg = segs[4] || '';
        precio_unitario = parseNumericSafe(precioSeg);
        const monedaSeg = segs[5] || precioSeg;
        moneda = /ars|\$/i.test(monedaSeg) && !/usd/i.test(monedaSeg) ? 'ARS' : 'USD';
      } else {
        // Formato compacto 3 columnas: Producto | Dosis Unidad | Precio Moneda
        const dosisSeg = segs[1] || '';
        dosis_ha = parseNumericSafe(dosisSeg);
        unidad = normalizeUnidad(dosisSeg);
        const precioSeg = segs[2] || '';
        precio_unitario = parseNumericSafe(precioSeg);
        moneda = /ars|\$/i.test(precioSeg) && !/usd/i.test(precioSeg) ? 'ARS' : 'USD';
        tipo = normalizeCategoria('', producto);
      }

      if (precio_unitario > 0 && moneda === 'ARS' && tc > 0) {
        precio_unitario = Math.round((precio_unitario / tc) * 100) / 100;
      }

      return { producto, tipo, dosis_ha, unidad, precio_unitario, moneda };
    })
    .filter(Boolean);

  const laboreos = laboresLines
    .map((ln) => {
      const segs = ln.split('|').map((s) => s.trim());
      const labor = segs[0] || '';
      if (!labor) return null;

      let modalidad = 'Contratista';
      let fecha = fields.FECHA || '';
      let costo_ha = 0;
      let moneda = 'USD';
      let detalle = '';

      const seg1IsNumeric = /^[\d.,\s$]+$/.test(segs[1] || '') && parseNumericSafe(segs[1] || '') > 0;

      if (seg1IsNumeric) {
        // Formato: Nombre_Labor | Costo_ha | Moneda | Detalle
        costo_ha = parseNumericSafe(segs[1]);
        moneda = /usd/i.test(segs[2] || '') ? 'USD' : 'ARS';
        detalle = segs[3] || '';
        modalidad = /propio|tractor|disco/i.test(`${labor} ${detalle}`) ? 'Propio' : 'Contratista';
      } else if (segs.length >= 4 && /^\d{4}-\d{2}-\d{2}$/.test(segs[2] || '')) {
        // Formato: Nombre_Labor | Modalidad | YYYY-MM-DD | Costo_ha [Moneda] | Detalle
        modalidad = /propio|tractor/i.test(segs[1] || '') ? 'Propio' : 'Contratista';
        fecha = segs[2];
        const costoSeg = segs[3] || '';
        costo_ha = parseNumericSafe(costoSeg);
        const monHint = `${costoSeg} ${segs[4] || ''}`;
        moneda = /usd/i.test(monHint)
          ? 'USD'
          : /ars|\$/i.test(monHint) || costo_ha > 500
            ? 'ARS'
            : 'USD';
        detalle = segs[4] || '';
      } else {
        // Formato compacto: Nombre_Labor | Propio/Contratista | Costo_ha [USD/ARS]
        modalidad = /contrat/i.test(segs[1] || '') ? 'Contratista' : 'Propio';
        const costoSeg = segs[2] || segs[1] || '';
        costo_ha = parseNumericSafe(costoSeg);
        moneda = /ars|\$/i.test(costoSeg) && !/usd/i.test(costoSeg) ? 'ARS' : 'USD';
      }

      if (costo_ha > 0 && moneda === 'ARS' && tc > 0) {
        costo_ha = Math.round((costo_ha / tc) * 100) / 100;
      }

      return { labor, modalidad, fecha, costo_ha, moneda, detalle };
    })
    .filter(Boolean);

  return {
    source: 'local',
    cultivo: fields.CULTIVO || '',
    variedad: fields.VARIEDAD || '',
    tipo_recurso: fields.TIPO || 'Verdeo Anual',
    modalidad_agronomica: /refertiliz|manejo/i.test(fields.MODALIDAD || fields.CULTIVO || '')
      ? 'Manejo / Refertilización'
      : /promoci[oó]n/i.test(fields.MODALIDAD || fields.CULTIVO || '')
        ? 'Promoción'
        : 'Siembra',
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
  const [batchFiles, setBatchFiles] = useState([]);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const [parsing, setParsing] = useState(false);
  const [preview, setPreview] = useState(null);
  const [errorMsg, setErrorMsg] = useState('');
  const fileInputRef = useRef(null);

  if (!open) return null;
  const tc = resolveDolarVenta(dolarRef);
  const MAX_FILES = 10;

  function resetImportador() {
    setRawText('');
    setBatchFiles([]);
    setPreview(null);
    setErrorMsg('');
    if (fileInputRef.current) fileInputRef.current.value = '';
  }

  function handleCloseModal() {
    resetImportador();
    onClose?.();
  }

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

  async function processIncomingFiles(fileList) {
    const incoming = Array.from(fileList || []);
    if (incoming.length === 0) return;
    setErrorMsg('');

    const remainingSlots = Math.max(0, MAX_FILES - batchFiles.length);
    if (remainingSlots === 0) {
      setErrorMsg(`Alcanzaste el tope máximo de ${MAX_FILES} archivos simultáneos.`);
      return;
    }

    const toProcess = incoming.slice(0, remainingSlots);
    if (incoming.length > remainingSlots) {
      setErrorMsg(`Se agregaron ${remainingSlots} archivos (tope máximo: ${MAX_FILES} archivos).`);
    }

    const newEntries = [];
    for (const f of toProcess) {
      const lower = f.name.toLowerCase();
      const isText =
        lower.endsWith('.txt') ||
        lower.endsWith('.csv') ||
        lower.endsWith('.json') ||
        lower.endsWith('.md') ||
        f.type.startsWith('text/');
      let textContent = '';
      if (isText) {
        try {
          textContent = await f.text();
        } catch {
          setErrorMsg(`No se pudo leer el archivo de texto ${f.name}.`);
          continue;
        }
      }
      newEntries.push({
        id: `${f.name}_${f.size}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        file: f,
        name: f.name,
        sizeLabel: f.size >= 1024 * 1024
          ? `${(f.size / (1024 * 1024)).toFixed(1)} MB`
          : `${Math.max(1, Math.round(f.size / 1024))} KB`,
        ext: (lower.split('.').pop() || 'doc').toUpperCase(),
        isText,
        textContent,
      });
    }

    if (newEntries.length > 0) {
      setBatchFiles((prev) => [...prev, ...newEntries].slice(0, MAX_FILES));
      setPreview(null);
    }
    if (fileInputRef.current) fileInputRef.current.value = '';
  }

  async function handleFilesSelected(e) {
    await processIncomingFiles(e.target.files);
  }

  async function handleParseText() {
    const textFilesContent = batchFiles
      .filter((bf) => bf.isText && bf.textContent)
      .map((bf) => bf.textContent.trim())
      .join('\n\n');
    const binaryFiles = batchFiles.filter((bf) => !bf.isText).map((bf) => bf.file);
    const combinedText = [rawText.trim(), textFilesContent].filter(Boolean).join('\n\n');

    if (!combinedText && binaryFiles.length === 0) {
      setErrorMsg('Pegá un texto o subí uno o más archivos antes de procesar.');
      return;
    }
    setErrorMsg('');

    // 1. Parser local instantáneo en 0 ms (si solo hay texto / archivos .txt-.csv con etiquetas)
    if (combinedText && binaryFiles.length === 0) {
      const localResult = parseStructuredLocal(combinedText, potreros, tc);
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

    // 2. Respaldo Gemini 2.5 Flash blindado vía src/services/geminiService.js
    setParsing(true);
    try {
      const potList = (potreros || [])
        .map((p) => `P#${p.numero} (${p.nombre || `Potrero ${p.numero}`}: ${p.hectareas} ha)`)
        .join(', ');
      const prompt = `Convertí esta información de siembra en JSON estricto para Estancia San José.
Potreros reales del campo: ${potList}
${combinedText ? `Texto y archivos de texto adjuntos:\n"""\n${combinedText}\n"""` : 'Analizá los archivos adjuntos.'}
Reglas: si un precio dice "A definir" o no figura, devolvé 0. Cruzá toda la información de los archivos (cotización, receta, laboreos, notas) en una sola orden unificada.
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

      const parsed = await callGeminiJSON({
        prompt,
        files: binaryFiles,
        model: 'gemini-2.5-flash',
      });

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
            onClick={handleCloseModal}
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

          {/* Dropzone multi-archivo (hasta 10 archivos simultáneos) */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDraggingFiles(true);
            }}
            onDragLeave={() => setIsDraggingFiles(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDraggingFiles(false);
              if (e.dataTransfer?.files?.length) {
                processIncomingFiles(e.dataTransfer.files);
              }
            }}
            className={`p-3.5 rounded-xl border-2 border-dashed transition space-y-2.5 ${
              isDraggingFiles
                ? 'border-emerald-500 bg-emerald-50/70'
                : 'border-slate-300 bg-slate-50/80'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-slate-700 font-medium">
                <Upload className="w-4 h-4 text-emerald-700 shrink-0" />
                <span>
                  Arrastrá o seleccioná hasta <strong>{MAX_FILES} archivos</strong> (.txt, .csv, .pdf, .jpg, .png, .webp)
                </span>
              </div>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept=".txt,.csv,.json,.md,.pdf,.jpg,.jpeg,.png,.webp"
                onChange={handleFilesSelected}
                className="hidden"
              />
              <button
                type="button"
                disabled={batchFiles.length >= MAX_FILES}
                onClick={() => fileInputRef.current?.click()}
                className="px-3 py-1.5 rounded-lg bg-white hover:bg-emerald-50 disabled:opacity-50 text-emerald-900 border border-emerald-300 text-[11px] font-bold cursor-pointer transition"
              >
                + Agregar más archivos ({batchFiles.length}/{MAX_FILES})
              </button>
            </div>

            {batchFiles.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-1">
                {batchFiles.map((bf) => (
                  <div
                    key={bf.id}
                    className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 text-[11px]"
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      <FileText
                        className={`w-3.5 h-3.5 shrink-0 ${
                          bf.isText ? 'text-emerald-700' : 'text-sky-700'
                        }`}
                      />
                      <span className="font-bold text-slate-900 truncate">{bf.name}</span>
                      <span className="text-[10px] text-slate-500 shrink-0 tabular-nums">
                        {bf.ext} · {bf.sizeLabel}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setBatchFiles((prev) => prev.filter((item) => item.id !== bf.id));
                        setPreview(null);
                      }}
                      className="p-0.5 rounded text-slate-400 hover:text-rose-600 cursor-pointer shrink-0"
                      title="Quitar archivo"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 font-semibold">
              {errorMsg}
            </div>
          )}

          <div className="flex justify-end">
            <button
              type="button"
              disabled={parsing || (!rawText.trim() && batchFiles.length === 0)}
              onClick={handleParseText}
              className="px-4 py-2 rounded-xl bg-emerald-800 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition"
            >
              {parsing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
              <span>{parsing ? 'Interpretando...' : 'Analizar y Previsualizar'}</span>
            </button>
          </div>

          {preview && (
            <div className="p-4 rounded-2xl bg-emerald-50/50 border border-emerald-200 space-y-3">
              {/* Banner de Validación Lógica */}
              <div className="px-3 py-2 rounded-xl bg-emerald-100/90 border border-emerald-300 text-emerald-950 text-xs font-extrabold flex flex-wrap items-center justify-between gap-2">
                <span>
                  ✓ {preview.lotes_asignados.length}{' '}
                  {preview.lotes_asignados.length === 1 ? 'potrero validado' : 'potreros validados'} (
                  {Number(preview.superficie_total_ha || 0).toLocaleString('es-AR', { maximumFractionDigits: 1 })} ha) ·{' '}
                  {preview.insumos.length} insumos · {preview.laboreos.length} labores
                </span>
                <span className="px-2 py-0.5 rounded-full bg-white border border-emerald-300 text-[10px] font-bold text-emerald-800">
                  {preview.source === 'local' ? '⚡ Parser Local (0ms)' : '✨ Gemini 2.5 Flash'}
                </span>
              </div>

              {(preview.insumos.some((i) => !Number(i.precio_unitario)) ||
                preview.laboreos.some((l) => !Number(l.costo_ha))) && (
                <div className="px-3 py-1.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-[11px] font-semibold">
                  ⚠️ Algunos ítems tienen precio en $0 ("A definir"). Podés completarlos al cargar el formulario.
                </div>
              )}

              <div className="font-black text-emerald-950 text-sm">
                {preview.cultivo || 'Sin cultivo'}{' '}
                {preview.variedad ? `(${preview.variedad})` : ''}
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
            onClick={handleCloseModal}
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
              handleCloseModal();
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
