import React, { useState } from 'react';
import { Sparkles, Upload, FileText, X, RefreshCw, Check, Sprout, Tractor, Package } from 'lucide-react';
import { callGeminiApi, fileToBase64 } from '../lib/geminiService.js';
import { resolveDolarVenta, safeNum } from '../utils/valuationEngine.js';

export default function GeminiPresupuestoSiembraModal({
  open = false,
  onClose,
  potreros = [],
  dolarRef = 1600,
  onApplyToForm,
  notify,
}) {
  const tc = resolveDolarVenta(dolarRef);
  const [file, setFile] = useState(null);
  const [textoPegado, setTextoPegado] = useState('');
  const [loading, setLoading] = useState(false);
  const [resultado, setResultado] = useState(null);

  if (!open) return null;

  async function handleAnalizar() {
    if (!file && !textoPegado.trim()) {
      notify?.('Subí un archivo (PDF, imagen, CSV/TXT) o pegá el texto del presupuesto/receta.', 'error');
      return;
    }

    setLoading(true);
    try {
      const potrerosList = (potreros || [])
        .map((p) => `P#${p.numero} (${p.nombre || `Potrero ${p.numero}`}: ${p.hectareas} ha)`)
        .join(', ');

      let fileBase64 = null;
      let mimeType = null;
      let textFromFile = '';

      if (file) {
        const lowerName = String(file.name || '').toLowerCase();
        if (lowerName.endsWith('.txt') || lowerName.endsWith('.csv') || file.type === 'text/plain' || file.type === 'text/csv') {
          textFromFile = await file.text();
        } else {
          fileBase64 = await fileToBase64(file);
          mimeType = file.type || (lowerName.endsWith('.pdf') ? 'application/pdf' : 'image/jpeg');
        }
      }

      const prompt = [
        `Analizá este presupuesto agronómico o receta de siembra/pulverización para Estancia San José (Las Flores, Bs. As., Dólar Ref: $${tc}).`,
        `POTREROS DEL CAMPO: ${potrerosList || 'Sin potreros cargados'}. Si el documento menciona un potrero, hacé match exacto con P#N y sus hectáreas.`,
        textFromFile ? `CONTENIDO DEL ARCHIVO:\n${textFromFile.slice(0, 8000)}` : null,
        textoPegado.trim() ? `TEXTO / WHATSAPP PEGADO:\n${textoPegado.trim()}` : null,
        `Devolvé ÚNICAMENTE un JSON válido (sin markdown) con esta estructura exacta:`,
        `{`,
        `  "potrero_detectado": "P#1 o null",`,
        `  "hectareas": 45,`,
        `  "cultivo": "Ej. Raigrás Anual",`,
        `  "variedad": "Ej. Bonaerense Payé",`,
        `  "campana": "2026/2027",`,
        `  "contratista": "Nombre o null",`,
        `  "moneda_presupuesto": "USD" | "ARS",`,
        `  "insumos": [`,
        `    { "producto": "Semilla Raigrás", "categoria": "Semilla" | "Fertilizante" | "Agroquímico/Coadyuvante", "dosis_ha": 25, "unidad": "kg/ha" | "L/ha" | "cc/ha" | "bolsas/ha", "precio_unitario": 3.2, "moneda": "USD" | "ARS" }`,
        `  ],`,
        `  "indicaciones_caldo": "Orden de mezcla, L agua/ha o recomendaciones técnicas",`,
        `  "laboreos": [`,
        `    { "labor": "Siembra Directa", "costo_ha": 35, "moneda": "USD" | "ARS", "detalle": "Observación" }`,
        `  ],`,
        `  "notas_campo": "Resumen de condiciones o alertas"`,
        `}`,
      ]
        .filter(Boolean)
        .join('\n\n');

      const res = await callGeminiApi({
        prompt,
        systemPrompt:
          'Sos un ingeniero agrónomo experto en lectura de recetas agronómicas, órdenes de trabajo y presupuestos de siembra en Argentina. Extraé todos los insumos, dosis/ha, unidades, precios y labores con precisión.',
        fileBase64,
        mimeType,
        model: 'gemini-2.5-flash',
        responseJson: true,
        temperature: 0.2,
        maxOutputTokens: 2000,
        tools: null,
      });

      const rawText = typeof res === 'string' ? res : res?.text || '';
      const cleaned = rawText.replace(/```json|```/gi, '').trim();
      const parsed = JSON.parse(cleaned);
      setResultado(parsed);
      notify?.('Presupuesto / Receta extraída con éxito. Revisá y volcá al formulario.', 'success');
    } catch (err) {
      notify?.(`Error al leer con IA: ${err?.message || err}`, 'error');
    } finally {
      setLoading(false);
    }
  }

  function handleVolcar() {
    if (!resultado) return;
    onApplyToForm?.(resultado);
    onClose?.();
  }

  const ha = safeNum(resultado?.hectareas, 0);
  const insumosList = Array.isArray(resultado?.insumos) ? resultado.insumos : [];
  const laboreosList = Array.isArray(resultado?.laboreos) ? resultado.laboreos : [];

  const toUsd = (val, mon) => {
    const n = safeNum(val, 0);
    if (String(mon || resultado?.moneda_presupuesto || 'USD').toUpperCase() === 'ARS') {
      return tc > 0 ? n / tc : 0;
    }
    return n;
  };

  const costoInsumosHaUsd = insumosList.reduce(
    (acc, it) => acc + safeNum(it.dosis_ha, 0) * toUsd(it.precio_unitario, it.moneda),
    0
  );
  const costoLaboresHaUsd = laboreosList.reduce(
    (acc, lb) => acc + toUsd(lb.costo_ha, lb.moneda),
    0
  );
  const totalHaUsd = costoInsumosHaUsd + costoLaboresHaUsd;
  const totalLoteUsd = ha > 0 ? totalHaUsd * ha : 0;

  return (
    <div className="fixed inset-0 z-[1200] flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs">
      <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-200">
              <Sparkles className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-extrabold text-slate-950">
                Importar Presupuesto / Receta Agronómica con IA
              </h3>
              <p className="text-xs text-slate-600">
                Subí PDF, foto (JPG/PNG), CSV/TXT o pegá el mensaje del ingeniero agrónomo
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto flex-1 space-y-5">
          {!resultado ? (
            <div className="space-y-4">
              {/* Upload */}
              <label className="block border-2 border-dashed border-slate-300 hover:border-emerald-500 rounded-2xl p-6 text-center cursor-pointer transition bg-slate-50/70">
                <input
                  type="file"
                  accept=".pdf,.jpg,.jpeg,.png,.webp,.csv,.txt"
                  onChange={(e) => setFile(e.target.files?.[0] || null)}
                  className="hidden"
                />
                <Upload className="w-7 h-7 text-emerald-700 mx-auto mb-2" />
                <div className="text-sm font-bold text-slate-900">
                  {file ? `Archivo seleccionado: ${file.name}` : 'Hacé clic para subir PDF, Foto de Receta o CSV/TXT'}
                </div>
                <p className="text-xs text-slate-500 mt-1">
                  Formatos soportados: PDF, JPG, PNG, WEBP, CSV, TXT
                </p>
              </label>

              {/* Pegar texto */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  O pegá el texto / WhatsApp del agrónomo o proveedor:
                </label>
                <textarea
                  rows={4}
                  value={textoPegado}
                  onChange={(e) => setTextoPegado(e.target.value)}
                  placeholder="Ej: Potrero 1 (45 ha) - Raigrás Payé 25 kg/ha a USD 3,20/kg + FDA 60 kg/ha + Siembra directa USD 35/ha..."
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-xs text-slate-900 focus:outline-none focus:border-emerald-600"
                />
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {/* Resumen detectado */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-slate-50 border border-slate-200 rounded-xl p-3.5 text-xs tabular-nums">
                <div>
                  <span className="text-[10px] font-bold uppercase text-slate-500 block">Potrero / Sup.</span>
                  <strong className="text-slate-950">
                    {resultado.potrero_detectado || 'Sin asignar'} · {ha} ha
                  </strong>
                </div>
                <div>
                  <span className="text-[10px] font-bold uppercase text-slate-500 block">Cultivo / Variedad</span>
                  <strong className="text-slate-950">
                    {resultado.cultivo || '-'} {resultado.variedad ? `(${resultado.variedad})` : ''}
                  </strong>
                </div>
                <div>
                  <span className="text-[10px] font-bold uppercase text-slate-500 block">Costo / ha</span>
                  <strong className="text-emerald-800">
                    USD {Math.round(totalHaUsd).toLocaleString('es-AR')}/ha
                  </strong>
                </div>
                <div>
                  <span className="text-[10px] font-bold uppercase text-slate-500 block">Total Lote</span>
                  <strong className="text-slate-950">
                    USD {Math.round(totalLoteUsd).toLocaleString('es-AR')}
                  </strong>
                  <span className="block text-[10px] text-slate-500">
                    ${Math.round(totalLoteUsd * tc).toLocaleString('es-AR')} ARS
                  </span>
                </div>
              </div>

              {/* Insumos detectados */}
              {insumosList.length > 0 && (
                <div className="space-y-1.5">
                  <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-600 flex items-center gap-1.5">
                    <Package className="w-3.5 h-3.5 text-emerald-700" />
                    Insumos Detectados ({insumosList.length})
                  </h4>
                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden text-xs">
                    {insumosList.map((it, idx) => (
                      <div key={idx} className="px-3.5 py-2 bg-white flex items-center justify-between gap-2 tabular-nums">
                        <div>
                          <strong className="text-slate-900">{it.producto}</strong>{' '}
                          <span className="text-slate-500">({it.categoria || 'Insumo'})</span>
                        </div>
                        <div className="font-semibold text-slate-800">
                          {it.dosis_ha} {it.unidad || 'kg/ha'} · {it.moneda || resultado.moneda_presupuesto || 'USD'}{' '}
                          {safeNum(it.precio_unitario, 0).toLocaleString('es-AR')}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Laboreos detectados */}
              {laboreosList.length > 0 && (
                <div className="space-y-1.5">
                  <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-600 flex items-center gap-1.5">
                    <Tractor className="w-3.5 h-3.5 text-sky-700" />
                    Laboreos Detectados ({laboreosList.length})
                  </h4>
                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden text-xs">
                    {laboreosList.map((lb, idx) => (
                      <div key={idx} className="px-3.5 py-2 bg-white flex items-center justify-between gap-2 tabular-nums">
                        <strong className="text-slate-900">{lb.labor}</strong>
                        <span className="font-semibold text-slate-800">
                          {lb.moneda || resultado.moneda_presupuesto || 'USD'}{' '}
                          {safeNum(lb.costo_ha, 0).toLocaleString('es-AR')}/ha
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {resultado.indicaciones_caldo && (
                <div className="p-3 rounded-xl bg-amber-50/70 border border-amber-200 text-xs text-amber-950">
                  <strong className="block text-[10px] uppercase tracking-wider text-amber-800 mb-0.5">
                    Indicaciones de Caldo / Mezcla:
                  </strong>
                  {resultado.indicaciones_caldo}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-2">
          {resultado ? (
            <>
              <button
                type="button"
                onClick={() => setResultado(null)}
                className="px-3.5 py-2 rounded-xl border border-slate-300 bg-white text-slate-700 text-xs font-bold cursor-pointer"
              >
                ← Volver a cargar
              </button>
              <button
                type="button"
                onClick={handleVolcar}
                className="px-4 py-2 rounded-xl bg-emerald-800 hover:bg-emerald-900 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Check className="w-4 h-4" />
                Volcar al Formulario de Siembra
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-2 rounded-xl border border-slate-300 bg-white text-slate-700 text-xs font-bold cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={loading || (!file && !textoPegado.trim())}
                onClick={handleAnalizar}
                className="px-4 py-2 rounded-xl bg-emerald-800 hover:bg-emerald-900 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {loading ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4 text-amber-300" />}
                <span>{loading ? 'Analizando con IA...' : 'Analizar con Gemini IA'}</span>
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
