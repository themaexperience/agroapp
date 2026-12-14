import React, { useState, useRef, useEffect } from 'react';
import { Sparkles, Send, Trash2, Bot, RefreshCw, ArrowUpRight } from 'lucide-react';
import {
  resolveDolarVenta,
  getGastoUsd,
  getSiembraCostoUsd,
  calcularMetricasVentas,
  calcularPuntoEquilibrioGanadero,
  safeDiv,
} from '../utils/valuationEngine.js';
import { callGeminiApi } from '../lib/geminiService.js';

const QUICK_CHIPS = [
  'A este ritmo de gasto de los últimos 3 meses, ¿cuánto gastamos en el año y cuántas cabezas necesitamos?',
  '¿Qué rubro nos está consumiendo más caja y cómo impacta en el margen?',
  '¿Qué rodeos o potreros tienen mayor carga y qué priorizamos en los próximos 30 días?',
  'Simulá una baja del 15% en el precio del ternero sobre nuestro punto de equilibrio',
];

function stripLatexArtifacts(str) {
  if (!str) return '';
  return String(str)
    .replace(/\\times/g, '×')
    .replace(/\\div/g, '÷')
    .replace(/\\approx/g, '≈')
    .replace(/\\text\{([^}]*)\}/g, '$1')
    .replace(/\\mathbf\{([^}]*)\}/g, '$1')
    .replace(/\\textbf\{([^}]*)\}/g, '$1')
    .replace(/\\frac\{([^}]*)\}\{([^}]*)\}/g, '($1 ÷ $2)')
    .replace(/\$\$/g, '')
    .replace(/\\\(|\\\)|\\\[|\\\]/g, '')
    .trim();
}

const TONO_STYLES = {
  emerald: 'bg-emerald-50/80 border-emerald-200/90',
  amber: 'bg-amber-50/80 border-amber-200/90',
  sky: 'bg-sky-50/80 border-sky-200/90',
  slate: 'bg-slate-50 border-slate-200/90',
};

function StructuredCopilotCard({ data, onAskFollowUp, disabled }) {
  const metricas = Array.isArray(data?.metricas_clave) ? data.metricas_clave.slice(0, 3) : [];
  const puntos = Array.isArray(data?.puntos_analisis) ? data.puntos_analisis : [];
  const sugerencias = Array.isArray(data?.preguntas_sugeridas) ? data.preguntas_sugeridas.slice(0, 2) : [];

  return (
    <div className="space-y-3.5">
      {data?.resumen_ejecutivo && (
        <p className="text-slate-950 font-semibold text-base leading-snug">
          {stripLatexArtifacts(data.resumen_ejecutivo)}
        </p>
      )}

      {metricas.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 my-3">
          {metricas.map((m, idx) => {
            const tonoCls = TONO_STYLES[m?.tono] || TONO_STYLES.slate;
            return (
              <div key={idx} className={`rounded-xl border p-3 ${tonoCls}`}>
                <div className="text-[11px] uppercase tracking-wider font-semibold text-slate-600 truncate">
                  {stripLatexArtifacts(m?.etiqueta)}
                </div>
                <div className="text-lg font-bold text-slate-950 tabular-nums mt-0.5 leading-tight">
                  {stripLatexArtifacts(m?.valor)}
                </div>
                {m?.subdato && (
                  <div className="text-xs text-slate-600 mt-0.5 leading-snug tabular-nums">
                    {stripLatexArtifacts(m.subdato)}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {puntos.length > 0 && (
        <div className="space-y-2">
          {puntos.map((p, idx) => (
            <div key={idx} className="flex items-start gap-2.5 text-sm">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-600 mt-2 shrink-0" />
              <div className="flex-1 leading-relaxed">
                {p?.titulo && (
                  <span className="font-semibold text-slate-900 mr-1">
                    {stripLatexArtifacts(p.titulo)}:
                  </span>
                )}
                <span className="text-slate-700">{stripLatexArtifacts(p?.detalle)}</span>
              </div>
            </div>
          ))}
        </div>
      )}

      {data?.recomendacion_accion && (
        <div className="border-l-[3px] border-l-emerald-600 bg-emerald-50/60 px-3.5 py-2.5 rounded-r-xl text-sm font-medium text-emerald-950 leading-snug">
          <span className="text-[10px] font-extrabold uppercase tracking-wider text-emerald-800 block mb-0.5">
            Decisión Sugerida
          </span>
          {stripLatexArtifacts(data.recomendacion_accion)}
        </div>
      )}

      {sugerencias.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 pt-1">
          {sugerencias.map((q, idx) => (
            <button
              key={idx}
              type="button"
              disabled={disabled}
              onClick={() => onAskFollowUp?.(q)}
              className="px-3 py-1.5 rounded-full bg-slate-100 hover:bg-emerald-50 text-slate-700 hover:text-emerald-900 border border-slate-200 hover:border-emerald-300 text-xs font-semibold inline-flex items-center gap-1 transition cursor-pointer disabled:opacity-50"
            >
              <span>{stripLatexArtifacts(q)}</span>
              <ArrowUpRight className="w-3 h-3 shrink-0" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export default function CopilotoEjecutivoChat({
  gastos = [],
  ventas = [],
  laboresSiembras = [],
  rodeos = [],
  potreros = [],
  eventosSanitarios = [],
  registrosLluvias = [],
  dolarRef = 1600,
  simuladorContext = null,
  sharedMessages = null,
  onChangeSharedMessages = null,
  notify,
}) {
  const [localMessages, setLocalMessages] = useState([]);
  const messages = sharedMessages !== null ? sharedMessages : localMessages;
  const setMessages = onChangeSharedMessages || setLocalMessages;
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const bottomRef = useRef(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, loading]);

  function buildFullFarmContext() {
    const tc = resolveDolarVenta(dolarRef);

    const gastosPorRubro = {};
    const gastosPorMes = {};
    let totalGastosArs = 0;
    let totalGastosUsd = 0;

    (gastos || []).forEach((g) => {
      const ars = Number(g.monto_ars) || 0;
      const usd = getGastoUsd(g, tc);
      totalGastosArs += ars;
      totalGastosUsd += usd;
      const rub = g.rubro || 'Otros';
      gastosPorRubro[rub] = (gastosPorRubro[rub] || 0) + usd;
      const ym = String(g.fecha || '').slice(0, 7);
      if (ym && ym.length === 7) {
        if (!gastosPorMes[ym]) gastosPorMes[ym] = { ars: 0, usd: 0 };
        gastosPorMes[ym].ars += ars;
        gastosPorMes[ym].usd += usd;
      }
    });

    let totalSiembrasUsd = 0;
    let totalSiembrasArs = 0;
    (laboresSiembras || []).forEach((l) => {
      const usd = getSiembraCostoUsd(l, tc);
      const ars = Number(l.costo_total) > 0 ? Number(l.costo_total) : usd * tc;
      totalSiembrasUsd += usd;
      totalSiembrasArs += ars;
    });

    const gastoTotalArs = Math.round(totalGastosArs + totalSiembrasArs);
    const gastoTotalUsd = Math.round(totalGastosUsd + totalSiembrasUsd);

    const mesesOrdenados = Object.keys(gastosPorMes).sort().reverse();
    const ultimos3 = mesesOrdenados.slice(0, 3);
    const ultimos6 = mesesOrdenados.slice(0, 6);
    const sum3mUsd = Math.round(ultimos3.reduce((acc, m) => acc + gastosPorMes[m].usd, 0));
    const sum3mArs = Math.round(ultimos3.reduce((acc, m) => acc + gastosPorMes[m].ars, 0));
    const sum6mUsd = Math.round(ultimos6.reduce((acc, m) => acc + gastosPorMes[m].usd, 0));

    const rubrosStr = Object.entries(gastosPorRubro)
      .sort((a, b) => b[1] - a[1])
      .map(([r, u]) => `${r}: USD ${Math.round(u).toLocaleString('es-AR')}`)
      .join(' | ');

    const mesesStr = ultimos6
      .map((m) => `${m}: $${Math.round(gastosPorMes[m].ars).toLocaleString('es-AR')} (USD ${Math.round(gastosPorMes[m].usd).toLocaleString('es-AR')})`)
      .join(' | ');

    const metV = calcularMetricasVentas(ventas || [], tc);
    const pe = calcularPuntoEquilibrioGanadero({
      gastoTotalArs,
      gastoTotalUsd,
      ingresosNetosVentasArs: metV.ingresosNetosArs,
      ingresosNetosVentasUsd: metV.ingresosNetosUsd,
      cabezasVendidas: metV.cabezasTotales,
      kilosVendidos: metV.kilosTotales,
      dolarVenta: tc,
    });

    const ultimasVentasStr = (ventas || [])
      .slice(0, 8)
      .map((v) => {
        const cab = Number(v.cantidad_cabezas ?? v.cabezas ?? 0);
        const kg = Number(v.kilos_totales ?? v.kg_totales ?? 0);
        const netoArs = Number(v.ingreso_neto_ars ?? 0);
        const pKg = kg > 0 ? Math.round(netoArs / kg) : 0;
        return `${v.fecha || '-'}: ${cab} cab ${v.categoria || ''} (${kg} kg, $${pKg}/kg, neto $${Math.round(netoArs).toLocaleString('es-AR')})`;
      })
      .join(' ; ');

    const totalHa = (potreros || []).reduce((acc, p) => acc + (Number(p.hectareas) || 0), 0) || 2068.1;
    const potByNum = new Map((potreros || []).map((p) => [Number(p.numero), p]));
    let totalCab = 0;
    let totalVacas = 0;
    let totalTerneros = 0;

    const rodeosStr = (rodeos || [])
      .map((r) => {
        const vac = Number(r.vacas) || 0;
        const ter = Number(r.terneros) || 0;
        const vaq = Number(r.vaquillonas_reposicion) || 0;
        const tor = (Number(r.toros_padres) || 0) + (Number(r.toritos) || 0);
        const cut = Number(r.vacas_cut) || 0;
        const tot = vac + ter + vaq + tor + cut;
        totalCab += tot;
        totalVacas += vac;
        totalTerneros += ter;
        const pObj = potByNum.get(Number(r.potrero_numero));
        const ha = Number(pObj?.hectareas) || 0;
        const carga = ha > 0 ? safeDiv(tot, ha, 0).toFixed(2) : '-';
        return `${r.nombre}: ${tot} cab (V:${vac}, T:${ter}, Vaq:${vaq}, Tor:${tor}${cut ? `, CUT:${cut}` : ''}) en P${r.potrero_numero ?? '-'} (${ha} ha, ${carga} cab/ha, CC:${r.condicion_corporal ?? '-'})`;
      })
      .join(' ; ');

    const sanPendientes = (eventosSanitarios || [])
      .filter((e) => !e.realizado && e.estado !== 'Realizado')
      .slice(0, 8)
      .map((e) => `${e.fecha_programada || '-'}: ${e.nombre_protocolo || e.titulo} (${e.rodeo_aplicado || 'Rodeo'})`)
      .join(' ; ');

    const lluviaTotalMm = (registrosLluvias || []).reduce((acc, l) => acc + (Number(l.milimetros) || 0), 0);
    const siembrasStr = (laboresSiembras || [])
      .slice(0, 8)
      .map((s) => `P${s.potrero_numero ?? '-'}: ${s.cultivo || s.labor || 'Siembra'} (${s.superficie_ha || 0} ha, ${s.estado || 'Activa'})`)
      .join(' ; ');

    return [
      `ESTABLECIMIENTO SAN JOSÉ (Las Flores, Cuenca del Salado, Bs. As.) · Superficie: ${totalHa.toFixed(1)} ha · Dólar Ref: $${tc.toLocaleString('es-AR')}`,
      `FINANZAS: Gasto Total Acumulado $${gastoTotalArs.toLocaleString('es-AR')} (USD ${gastoTotalUsd.toLocaleString('es-AR')}) [Gastos Campo USD ${Math.round(totalGastosUsd).toLocaleString('es-AR')} + Siembras USD ${Math.round(totalSiembrasUsd).toLocaleString('es-AR')}].`,
      `RITMO DE GASTO: Últimos 3 meses (${ultimos3.join(', ')}): $${sum3mArs.toLocaleString('es-AR')} (USD ${sum3mUsd.toLocaleString('es-AR')}). Últimos 6 meses: USD ${sum6mUsd.toLocaleString('es-AR')}. Detalle mensual: ${mesesStr || 'Sin datos'}.`,
      `RUBROS: ${rubrosStr || 'Sin rubros'}.`,
      `VENTAS & EQUILIBRIO: ${metV.cabezasTotales} cab vendidas (${metV.kilosTotales.toLocaleString('es-AR')} kg, prom ${pe.pesoPromedioVentaKg} kg/cab, $${pe.precioNetoKgArs.toLocaleString('es-AR')}/kg). Ingresos Netos: $${metV.ingresosNetosArs.toLocaleString('es-AR')} (USD ${Math.round(metV.ingresosNetosUsd).toLocaleString('es-AR')}). Punto de Equilibrio actual: ${pe.cabezasPuntoEquilibrio} cab (valor prom $${pe.valorPromedioCabezaArs.toLocaleString('es-AR')}/cab). Últimas ventas: ${ultimasVentasStr || 'Ninguna'}.`,
      `RODEOS (${totalCab} cab totales, ${totalVacas} vacas, ${totalTerneros} terneros, carga global ${safeDiv(totalCab, totalHa, 0).toFixed(2)} cab/ha): ${rodeosStr || 'Sin rodeos'}.`,
      `SANIDAD PENDIENTE: ${sanPendientes || 'Al día'}.`,
      `LLUVIAS ACUMULADAS: ${lluviaTotalMm} mm. SIEMBRAS ACTIVAS: ${siembrasStr || 'Ninguna'}.`,
      simuladorContext ? `SIMULADOR ACTIVO DEL USUARIO: ${simuladorContext}` : null,
    ]
      .filter(Boolean)
      .join('\n');
  }

  async function handleSend(customText = null) {
    const query = (customText !== null ? customText : input).trim();
    if (!query || loading) return;

    const userMsg = { id: `u_${Date.now()}`, role: 'user', text: query };
    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    if (customText === null) setInput('');
    setLoading(true);

    try {
      const farmContext = buildFullFarmContext();
      const systemPrompt = [
        'Sos el Copiloto Estratégico único de Estancia San José (Cuenca del Salado, Las Flores, Bs. As.). Respondé en español rioplatense, directo y con rigor económico-ganadero.',
        'REGLAS ESTRICTAS DE FORMATO:',
        '- PROHIBIDO usar sintaxis LaTeX (\\times, \\text, \\mathbf, \\frac, $ para fórmulas). Usá solo símbolos estándar (×, ÷, =) y formato argentino con puntos de miles ($117.520.023 · USD 75.516).',
        '- CRITERIO GANADERO REAL: Al analizar gastos, distinguí siempre entre gasto estructural recurrente (sueldos, administración, mantenimiento) y gastos extraordinarios o estacionales (obras, siembras puntuales), evitando extrapolar linealmente ×12 un pico aislado sin aclararlo. Traducí siempre montos a cabezas promedio o kilos de ternero.',
        'Devolvé ÚNICAMENTE un JSON válido (sin markdown) con este esquema exacto:',
        '{"resumen_ejecutivo":"1-2 oraciones directas respondiendo la pregunta","metricas_clave":[{"etiqueta":"Nombre corto","valor":"$123.456.789","subdato":"USD 75.516 · 117 cab.","tono":"emerald"|"amber"|"sky"|"slate"}],"puntos_analisis":[{"titulo":"Tema","detalle":"Explicación concreta con cifras reales"}],"recomendacion_accion":"1 paso concreto para decidir hoy","preguntas_sugeridas":["Repregunta corta 1","Repregunta corta 2"]}',
        'DATOS REALES ACTUALES DEL ESTABLECIMIENTO:',
        farmContext,
      ].join('\n\n');

      const contents = nextHistory.slice(-8).map((m) => ({
        role: m.role === 'user' ? 'user' : 'model',
        parts: [{ text: m.structured ? m.structured.resumen_ejecutivo || m.text : m.text }],
      }));

      const res = await callGeminiApi({
        systemPrompt,
        contents,
        model: 'gemini-2.5-flash',
        responseJson: true,
        temperature: 0.3,
        maxOutputTokens: 1400,
        tools: null,
      });

      const rawText =
        typeof res === 'string'
          ? res
          : res?.text ||
            res?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('\n') ||
            (res && typeof res === 'object' ? JSON.stringify(res) : '');

      let structured = null;
      let fallbackText = stripLatexArtifacts(rawText);

      try {
        const cleaned = String(rawText || '').replace(/```json|```/gi, '').trim();
        const parsed = JSON.parse(cleaned);
        if (parsed && typeof parsed === 'object') {
          if (
            parsed.resumen_ejecutivo ||
            (Array.isArray(parsed.metricas_clave) && parsed.metricas_clave.length > 0) ||
            (Array.isArray(parsed.puntos_analisis) && parsed.puntos_analisis.length > 0) ||
            parsed.recomendacion_accion
          ) {
            structured = parsed;
          } else {
            // Extraer texto legible si el JSON tiene otras claves
            const vals = Object.values(parsed)
              .filter((v) => typeof v === 'string' && v.trim())
              .join('\n\n');
            if (vals) fallbackText = stripLatexArtifacts(vals);
          }
        }
      } catch {
        structured = null;
      }

      if (!structured && !fallbackText) {
        fallbackText = 'No se obtuvo contenido de la IA. Probá reformular la consulta en unos segundos.';
      }

      setMessages((prev) => [
        ...prev,
        {
          id: `m_${Date.now()}`,
          role: 'model',
          text: fallbackText,
          structured,
          isError: false,
        },
      ]);
    } catch (err) {
      const errMsg = err?.message || String(err);
      notify?.(`Error en Copiloto IA: ${errMsg}`, 'error');
      setMessages((prev) => [
        ...prev,
        {
          id: `err_${Date.now()}`,
          role: 'model',
          text: `No se pudo completar la consulta (${errMsg}). Esperá unos segundos y volvé a intentar.`,
          structured: null,
          isError: true,
        },
      ]);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden flex flex-col h-[580px] shadow-xs">
      {/* Header compacto */}
      <div className="px-5 py-3.5 bg-white border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-xl bg-emerald-950 text-emerald-300 flex items-center justify-center shrink-0">
            <Bot className="w-4 h-4" />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-extrabold text-slate-950">Copiloto Estratégico San José</h3>
            <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200">
              Conectado a datos reales (Finanzas · Rodeos · Ventas · Campo)
            </span>
          </div>
        </div>

        {messages.length > 0 && (
          <button
            type="button"
            onClick={() => setMessages([])}
            className="px-2.5 py-1 rounded-lg text-xs font-semibold text-slate-500 hover:text-slate-900 hover:bg-slate-100 inline-flex items-center gap-1 transition cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Limpiar chat
          </button>
        )}
      </div>

      {/* Área de mensajes aireada */}
      <div className="bg-[#F8FAFC] p-5 space-y-4 overflow-y-auto flex-1">
        {messages.length === 0 ? (
          <div className="max-w-2xl mx-auto py-6 space-y-5">
            <div className="text-center space-y-1.5">
              <div className="w-11 h-11 rounded-2xl bg-white border border-slate-200 shadow-2xs flex items-center justify-center mx-auto text-emerald-700">
                <Sparkles className="w-5 h-5" />
              </div>
              <h4 className="text-base font-extrabold text-slate-950">
                ¿Qué querés analizar hoy sobre Estancia San José?
              </h4>
              <p className="text-xs text-slate-600">
                Tengo acceso en vivo a tus gastos mensuales, ventas, rodeos, potreros, lluvias y sanidad. Elegí una consulta o escribí tu pregunta.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {QUICK_CHIPS.map((chip, i) => (
                <button
                  key={i}
                  type="button"
                  disabled={loading}
                  onClick={() => handleSend(chip)}
                  className="p-3.5 rounded-xl bg-white hover:bg-emerald-50/50 border border-slate-200 hover:border-emerald-300 text-left text-xs font-semibold text-slate-800 leading-snug transition cursor-pointer shadow-2xs"
                >
                  {chip}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((m) => (
            <div
              key={m.id}
              className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
            >
              {m.role === 'user' ? (
                <div className="bg-slate-900 text-white rounded-2xl rounded-br-sm px-4 py-2.5 max-w-[80%] text-sm leading-relaxed">
                  {m.text}
                </div>
              ) : m.isError ? (
                <div className="bg-rose-50 border border-rose-200 text-rose-800 rounded-2xl rounded-bl-sm p-4 max-w-[92%] text-sm font-medium leading-relaxed">
                  {m.text}
                </div>
              ) : (
                <div className="bg-white border border-slate-200/90 shadow-xs text-slate-800 rounded-2xl rounded-bl-sm p-4 sm:p-5 max-w-[92%] text-sm leading-relaxed">
                  {m.structured ? (
                    <StructuredCopilotCard
                      data={m.structured}
                      onAskFollowUp={(q) => handleSend(q)}
                      disabled={loading}
                    />
                  ) : (
                    <p className="whitespace-pre-line">
                      {stripLatexArtifacts(m.text) || 'Sin contenido para mostrar.'}
                    </p>
                  )}
                </div>
              )}
            </div>
          ))
        )}

        {loading && (
          <div className="flex justify-start">
            <div className="bg-white border border-slate-200 rounded-2xl rounded-bl-sm px-4 py-3 text-xs font-semibold text-slate-600 inline-flex items-center gap-2 shadow-2xs">
              <RefreshCw className="w-3.5 h-3.5 animate-spin text-emerald-700" />
              <span>Analizando datos del campo...</span>
            </div>
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      {/* Barra de entrada inferior fija */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          handleSend();
        }}
        className="bg-white border-t border-slate-200 p-3 flex items-center gap-2"
      >
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Preguntá sobre gastos, proyecciones, rodeos, ventas o equilibrio..."
          className="flex-1 px-4 py-2.5 rounded-xl border border-slate-300 bg-white text-sm text-slate-950 placeholder-slate-400 focus:outline-none focus:border-emerald-600"
        />
        <button
          type="submit"
          disabled={loading || !input.trim()}
          className="px-4 py-2.5 rounded-xl bg-emerald-900 hover:bg-emerald-800 text-white text-sm font-bold inline-flex items-center gap-1.5 transition cursor-pointer disabled:opacity-40 shrink-0"
        >
          <Send className="w-4 h-4" />
          <span>Enviar</span>
        </button>
      </form>
    </div>
  );
}
