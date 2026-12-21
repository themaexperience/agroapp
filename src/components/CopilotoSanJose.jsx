import React, { useState, useMemo, useRef, useEffect } from 'react';
import {
  Sparkles,
  X,
  Maximize2,
  Minimize2,
  Trash2,
  Send,
  Loader2,
} from 'lucide-react';
import {
  resolveDolarVenta,
  getGastoUsd,
  getSiembraCostoUsd,
  calcularMetricasVentas,
  safeDiv,
} from '../utils/valuationEngine.js';
import { getGeminiAuthHeaders } from '../services/geminiService.js';

const CHIPS_CONSULTAS = [
  '📊 Resumen del mes',
  '💰 ¿Cómo vamos de gastos?',
  '📅 Tareas clave y calendario',
  '🐂 Balance de stock y hacienda',
];

function KpiBlockRenderer({ rawJson }) {
  try {
    const parsed = JSON.parse(rawJson);
    const items = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.items) ? parsed.items : [];
    if (items.length === 0) return null;
    return (
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 my-2">
        {items.slice(0, 6).map((it, idx) => (
          <div
            key={idx}
            className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/90 flex flex-col justify-between"
          >
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 leading-tight">
              {String(it.label || it.titulo || '')}
            </span>
            <span className="text-base font-bold text-slate-950 tabular-nums whitespace-nowrap mt-1 leading-tight">
              {String(it.value ?? it.valor ?? '')}
            </span>
            {(it.sub || it.detalle) && (
              <span className="text-[11px] text-emerald-700 font-semibold mt-0.5 leading-snug">
                {String(it.sub || it.detalle)}
              </span>
            )}
          </div>
        ))}
      </div>
    );
  } catch {
    return null;
  }
}

function ChartBlockRenderer({ rawJson }) {
  try {
    const parsed = JSON.parse(rawJson);
    const data = Array.isArray(parsed?.data) ? parsed.data : Array.isArray(parsed) ? parsed : [];
    if (data.length === 0) return null;
    const maxVal = Math.max(...data.map((d) => Math.abs(Number(d.value ?? d.valor) || 0)), 1);
    const unitRaw = parsed?.unit ? String(parsed.unit).trim() : '';
    const unit = unitRaw && !/^cantidad$/i.test(unitRaw) ? ` ${unitRaw}` : '';
    const title = parsed?.title || '';
    const barColors = ['bg-emerald-700', 'bg-teal-600', 'bg-sky-600', 'bg-amber-500', 'bg-slate-600'];
    return (
      <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/90 my-2 space-y-2">
        {title && (
          <div className="text-[10.5px] font-extrabold uppercase tracking-wider text-slate-600">
            {title}
          </div>
        )}
        <div className="space-y-1.5">
          {data.slice(0, 8).map((d, idx) => {
            const val = Number(d.value ?? d.valor) || 0;
            const pct = Math.max(2, Math.min(100, Math.round((Math.abs(val) / maxVal) * 100)));
            const label = String(d.label || d.nombre || `Ítem ${idx + 1}`);
            return (
              <div key={idx} className="space-y-0.5" title={`${label}: ${val.toLocaleString('es-AR')}${unit}`}>
                <div className="flex items-center justify-between text-[11px] gap-2">
                  <span className="font-semibold text-slate-700 truncate">{label}</span>
                  <span className="font-black text-slate-900 tabular-nums shrink-0">
                    {val.toLocaleString('es-AR')}{unit}
                  </span>
                </div>
                <div className="h-2.5 w-full bg-slate-200/80 rounded-full overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all bg-gradient-to-r from-emerald-600 to-teal-500 ${idx === 0 ? '' : 'opacity-85'}`}
                    style={{ width: `${val === 0 ? 0 : pct}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  } catch {
    return null;
  }
}

function renderInlineMarkdown(text = '') {
  const parts = [];
  const regex = /(\*\*[^*]+\*\*|\*[^*]+\*)/g;
  let lastIndex = 0;
  let match;
  let keyIdx = 0;
  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      parts.push(
        <strong key={keyIdx++} className="font-semibold text-slate-900">
          {token.slice(2, -2)}
        </strong>
      );
    } else if (token.startsWith('*') && token.endsWith('*')) {
      parts.push(
        <em key={keyIdx++} className="italic text-slate-800">
          {token.slice(1, -1)}
        </em>
      );
    }
    lastIndex = match.index + token.length;
  }
  if (lastIndex < text.length) {
    parts.push(text.slice(lastIndex));
  }
  return parts.length > 0 ? parts : text;
}

function renderCopilotMarkdown(rawText = '') {
  // Separar bloques especiales ```kpi y ```chart antes de parsear markdown
  const segments = [];
  const fenceRegex = /```(kpi|chart)\s*\r?\n([\s\S]*?)```/gi;
  let lastIdx = 0;
  let fm;
  while ((fm = fenceRegex.exec(String(rawText || ''))) !== null) {
    if (fm.index > lastIdx) {
      segments.push({ type: 'md', content: rawText.slice(lastIdx, fm.index) });
    }
    segments.push({ type: fm[1].toLowerCase(), content: fm[2].trim() });
    lastIdx = fm.index + fm[0].length;
  }
  if (lastIdx < String(rawText || '').length) {
    segments.push({ type: 'md', content: String(rawText || '').slice(lastIdx) });
  }

  return (
    <div className="space-y-2">
      {segments.map((seg, sIdx) => {
        if (seg.type === 'kpi') return <KpiBlockRenderer key={`seg-${sIdx}`} rawJson={seg.content} />;
        if (seg.type === 'chart') return <ChartBlockRenderer key={`seg-${sIdx}`} rawJson={seg.content} />;

        const lines = String(seg.content || '').split(/\r?\n/);
        const blocks = [];
        let listItems = [];
        let blockKey = 0;

        const flushList = () => {
          if (listItems.length === 0) return;
          blocks.push(
            <ul key={`ul-${blockKey++}`} className="list-disc pl-5 space-y-1 text-slate-700">
              {listItems.map((li, i) => (
                <li key={i} className="leading-relaxed">
                  {renderInlineMarkdown(li)}
                </li>
              ))}
            </ul>
          );
          listItems = [];
        };

        lines.forEach((rawLine) => {
          const trimmed = rawLine.trim();
          if (!trimmed) {
            flushList();
            return;
          }
          if (/^#{1,3}\s+/.test(trimmed)) {
            flushList();
            const heading = trimmed.replace(/^#{1,3}\s+/, '');
            blocks.push(
              <h4 key={`h-${blockKey++}`} className="font-bold text-slate-950 text-sm pt-1">
                {renderInlineMarkdown(heading)}
              </h4>
            );
            return;
          }
          if (/^([-*•])\s+/.test(trimmed)) {
            listItems.push(trimmed.replace(/^([-*•])\s+/, ''));
            return;
          }
          flushList();
          blocks.push(
            <p key={`p-${blockKey++}`} className="leading-relaxed text-slate-700">
              {renderInlineMarkdown(trimmed)}
            </p>
          );
        });
        flushList();
        return <div key={`seg-${sIdx}`} className="space-y-1.5">{blocks}</div>;
      })}
    </div>
  );
}

function calcHeads(r) {
  if (!r) return 0;
  return (
    (Number(r.vacas) || 0) +
    (Number(r.terneros) || 0) +
    (Number(r.toros_padres) || 0) +
    (Number(r.toritos) || 0) +
    (Number(r.vacas_cut) || 0) +
    (Number(r.vaquillonas_reposicion) || 0)
  );
}

export default function CopilotoSanJose({
  rodeos = [],
  potreros = [],
  laboresSiembras = [],
  tareas = [],
  eventosSanitarios = [],
  gastos = [],
  ventas = [],
  registrosLluvias = [],
  dolarRef = 1600,
  fechaOperacion = '',
  appMode = 'admin',
  activeTabLabel = 'Inicio',
  isOpen = false,
  onOpen,
  onClose,
}) {
  const open = Boolean(isOpen);
  const setOpen = (val) => {
    if (!val) onClose?.();
  };
  const [fullscreen, setFullscreen] = useState(false);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [messages, setMessages] = useState([]);
  const endRef = useRef(null);

  const tc = resolveDolarVenta(dolarRef);
  const hoyIso = fechaOperacion || new Date().toISOString().slice(0, 10);
  const isProduccion = appMode === 'produccion';

  useEffect(() => {
    if (open) {
      setTimeout(() => endRef.current?.scrollIntoView({ behavior: 'smooth' }), 60);
    }
  }, [messages, open, fullscreen]);

  // Snapshot vivo compacto + datos estructurados para respuesta instantánea local (0 ms)
  const { liveSnapshot, liveData } = useMemo(() => {
    const potByNum = new Map((potreros || []).map((p) => [Number(p.numero), p]));
    let totalCab = 0;
    let totalEv = 0;
    const rodeosResumen = [];
    const rodeosDetallados = [];
    const ocupadosSet = new Set();

    (rodeos || []).forEach((r) => {
      const cab = calcHeads(r);
      if (cab <= 0) return;
      totalCab += cab;
      const ev =
        (Number(r.vacas) || 0) * 1.0 +
        (Number(r.vacas_cut) || 0) * 0.9 +
        (Number(r.vaquillonas_reposicion) || 0) * 0.75 +
        (Number(r.terneros) || 0) * 0.4 +
        ((Number(r.toros_padres) || 0) + (Number(r.toritos) || 0)) * 1.3;
      totalEv += ev;
      const pObj = r.potrero_numero != null ? potByNum.get(Number(r.potrero_numero)) : null;
      const ha = Number(pObj?.hectareas) || 0;
      const carga = ha > 0 ? safeDiv(cab, ha, 0) : 0;
      if (r.potrero_numero != null) ocupadosSet.add(Number(r.potrero_numero));
      rodeosDetallados.push({
        nombre: r.nombre,
        cab,
        ev,
        cc: Number(r.condicion_corporal || 3),
        potrero: r.potrero_numero,
        ha,
        carga,
      });
      rodeosResumen.push(
        `${r.nombre}: ${cab} cab, CC ${Number(r.condicion_corporal || 3).toFixed(1)}, P#${r.potrero_numero ?? '-'} (${ha} ha, ${carga.toFixed(2)} cab/ha)`
      );
    });

    const totalHa = (potreros || []).reduce((acc, p) => acc + (Number(p.hectareas) || 0), 0) || 2068.1;
    const siembrasActivas = (laboresSiembras || []).filter(
      (s) => !(s.vigencia === 'Histórica' || s.archivada === true || s.archivado === true)
    );
    const haSiembras = siembrasActivas.reduce(
      (acc, s) => acc + (Number(s.ha_sembradas || s.hectareas || 0)),
      0
    );

    const tareasPend = (tareas || []).filter((t) => !t.completada && t.estado !== 'completada');
    const tareasUrgentes = tareasPend.filter((t) => {
      const pr = String(t.prioridad || '').toLowerCase();
      return pr.includes('urg') || pr.includes('alta') || (t.fecha_limite && t.fecha_limite <= hoyIso);
    });
    const hoyMs = Date.parse(`${hoyIso}T12:00:00Z`) || Date.now();
    const tareasDetalle = tareasPend.slice(0, 15).map((t) => {
      let diasInfo = 's/f';
      if (t.fecha_limite) {
        const fMs = Date.parse(`${String(t.fecha_limite).slice(0, 10)}T12:00:00Z`);
        if (!Number.isNaN(fMs)) {
          const diff = Math.round((fMs - hoyMs) / 86400000);
          diasInfo = diff < 0 ? `${Math.abs(diff)}d vencida` : diff === 0 ? 'vence hoy' : `en ${diff}d`;
        }
      }
      return {
        titulo: t.titulo,
        categoria: t.categoria || 'General',
        prioridad: t.prioridad || 'Media',
        fecha_limite: t.fecha_limite || null,
        dias_atraso_o_faltantes: diasInfo,
        potrero: t.potrero_numero ? `P#${t.potrero_numero}` : null,
        responsable: t.responsable || 'Campo',
      };
    });

    const eventosPend = (eventosSanitarios || [])
      .filter((e) => !e.realizado && !e.completado)
      .slice(0, 10);
    const vencimientosDetalle = eventosPend.map((e) => {
      const f = String(e.fecha_programada || e.fecha || '').slice(0, 10);
      let dias = null;
      if (f) {
        const fMs = Date.parse(`${f}T12:00:00Z`);
        if (!Number.isNaN(fMs)) dias = Math.round((fMs - hoyMs) / 86400000);
      }
      return {
        nombre: e.nombre_protocolo || e.titulo || e.tipo,
        estado: dias !== null && dias < 0 ? 'Vencido' : 'Próximo',
        dias,
        fecha: f || null,
        rodeo: e.rodeo_aplicado || null,
      };
    });

    const siembrasProximas = (laboresSiembras || [])
      .filter((s) => /planif|barbecho|pendiente/i.test(String(s.estado || '')))
      .slice(0, 8)
      .map((s) => ({
        cultivo: s.cultivo_variedad || 'Cultivo',
        potrero: s.potrero_numero ? `P#${s.potrero_numero}` : null,
        ha: Number(s.ha_sembradas || s.hectareas || 0),
        fecha: s.fecha || null,
      }));

    const lluviaTotal = (registrosLluvias || []).reduce((acc, l) => acc + (Number(l.milimetros) || 0), 0);

    let gastoTotUsd = 0;
    let metV = { ingresosNetosUsd: 0, cabezasTotales: 0, kilosTotales: 0 };
    let finLine = 'Modo Producción activo: omitir cifras monetarias o financieras.';
    if (!isProduccion) {
      const gastoGastosUsd = (gastos || []).reduce((acc, g) => acc + getGastoUsd(g, tc), 0);
      const gastoSiembrasUsd = (laboresSiembras || []).reduce((acc, l) => acc + getSiembraCostoUsd(l, tc), 0);
      gastoTotUsd = Math.round(gastoGastosUsd + gastoSiembrasUsd);
      metV = calcularMetricasVentas(ventas || [], tc);
      finLine = `Dólar Ref: $${tc}. Gastos acumulados: USD ${gastoTotUsd.toLocaleString('es-AR')} ($${Math.round(gastoTotUsd * tc).toLocaleString('es-AR')} ARS). Ventas netas: USD ${Math.round(metV.ingresosNetosUsd).toLocaleString('es-AR')} (${metV.cabezasTotales} cab, ${Math.round(metV.kilosTotales)} kg).`;
    }

    const snapshot = [
      `Fecha actual: ${hoyIso}. Establecimiento San José (Las Flores, Cuenca del Salado).`,
      `Stock: ${totalCab} cabezas activas, ${totalEv.toFixed(1)} EV totales, ${totalHa.toFixed(1)} ha GIS (${ocupadosSet.size} potreros ocupados / ${Math.max(0, potreros.length - ocupadosSet.size)} en descanso).`,
      `Rodeos: ${rodeosResumen.join(' ; ')}`,
      `Siembras activas: ${siembrasActivas.length} órdenes (${haSiembras.toFixed(1)} ha): ${siembrasActivas.map((s) => `${s.cultivo_variedad} P#${s.potrero_numero} (${s.estado})`).join(', ') || 'Ninguna'}.`,
      `tareas_pendientes_detalle (${tareasPend.length} total): ${JSON.stringify(tareasDetalle)}`,
      `vencimientos_sanitarios: ${JSON.stringify(vencimientosDetalle)}`,
      `siembras_proximas: ${JSON.stringify(siembrasProximas)}`,
      `Lluvias acumuladas campaña: ${lluviaTotal} mm.`,
      finLine,
    ].join('\n');

    return {
      liveSnapshot: snapshot,
      liveData: {
        totalCab,
        totalEv,
        totalHa,
        ocupadosCount: ocupadosSet.size,
        descansoCount: Math.max(0, (potreros || []).length - ocupadosSet.size),
        rodeosDetallados,
        siembrasActivas,
        haSiembras,
        tareasPend,
        tareasUrgentes,
        eventosPend,
        lluviaTotal,
        gastoTotUsd,
        metV,
      },
    };
  }, [rodeos, potreros, laboresSiembras, tareas, eventosSanitarios, gastos, ventas, registrosLluvias, tc, hoyIso, isProduccion]);

  // Motor de respuesta instantánea local (0 ms, sin API) para consultas directas de datos vivos
  function tryLocalInstantReply(rawQuery) {
    const q = String(rawQuery || '').toLowerCase();
    const d = liveData;

    if (q.includes('resumen operativo') || q.includes('resumen de hoy')) {
      const lines = [
        `📊 Resumen Operativo — Estancia San José (${hoyIso})`,
        `• Hacienda: ${d.totalCab.toLocaleString('es-AR')} cab. activas (${d.totalEv.toFixed(1)} EV) en ${d.ocupadosCount} potreros ocupados (${d.descansoCount} en descanso).`,
        `• Carga global: ${safeDiv(d.totalCab, d.totalHa, 0).toFixed(2)} cab/ha (${safeDiv(d.totalEv, d.totalHa, 0).toFixed(2)} EV/ha) sobre ${d.totalHa.toFixed(1)} ha.`,
        `• Siembras activas: ${d.siembrasActivas.length} órdenes (${d.haSiembras.toFixed(1)} ha).`,
        `• Cuaderno de Campo: ${d.tareasPend.length} tareas pendientes (${d.tareasUrgentes.length} urgentes/vencidas).`,
        `• Sanidad: ${d.eventosPend.length} hitos próximos pendientes · Lluvias acumuladas: ${d.lluviaTotal} mm.`,
      ];
      if (!isProduccion) {
        const margenUsd = Math.round(d.metV.ingresosNetosUsd - d.gastoTotUsd);
        lines.push(
          `• Finanzas (TC $${tc.toLocaleString('es-AR')}): Gastos USD ${d.gastoTotUsd.toLocaleString('es-AR')} · Ventas netas USD ${Math.round(d.metV.ingresosNetosUsd).toLocaleString('es-AR')} · Margen USD ${margenUsd.toLocaleString('es-AR')}.`
        );
      }
      return lines.join('\n');
    }

    if (q.includes('tarea') || q.includes('pendiente') || q.includes('urgente')) {
      if (d.tareasPend.length === 0) {
        return '✅ No tenés tareas pendientes en el Cuaderno de Campo.';
      }
      const top = [...d.tareasUrgentes, ...d.tareasPend.filter((t) => !d.tareasUrgentes.includes(t))].slice(0, 8);
      const list = top.map(
        (t) => `• [${t.prioridad || 'Media'}] ${t.titulo} — ${t.responsable || 'Campo'} (vence: ${t.fecha_limite || 's/f'})`
      );
      return `✅ Tareas pendientes (${d.tareasPend.length} totales · ${d.tareasUrgentes.length} urgentes/vencidas):\n${list.join('\n')}`;
    }

    if (q.includes('potrero') || q.includes('carga') || q.includes('ocupaci') || q.includes('stock') || q.includes('rodeo')) {
      const sorted = [...d.rodeosDetallados].sort((a, b) => b.carga - a.carga).slice(0, 8);
      const list = sorted.map(
        (r) => `• ${r.nombre} (P#${r.potrero ?? '-'} · ${r.ha} ha): ${r.cab.toLocaleString('es-AR')} cab · ${r.carga.toFixed(2)} cab/ha · CC ${r.cc.toFixed(1)}`
      );
      return `🐄 Stock y Carga por Potrero (${d.totalCab.toLocaleString('es-AR')} cab · ${d.ocupadosCount} ocupados / ${d.descansoCount} en descanso):\n${list.join('\n') || '• Sin rodeos activos registrados.'}`;
    }

    if (q.includes('gasto') || q.includes('venta') || q.includes('finanza') || q.includes('ejercicio')) {
      if (isProduccion) {
        return '🔒 Estás en Modo Producción: las cifras financieras están ocultas. Cambiá a Modo Admin para consultar gastos y ventas.';
      }
      const margenUsd = Math.round(d.metV.ingresosNetosUsd - d.gastoTotUsd);
      return [
        `💰 Resumen Financiero del Ejercicio (Dólar ref: $${tc.toLocaleString('es-AR')}):`,
        `• Gastos acumulados (operativos + siembras): USD ${d.gastoTotUsd.toLocaleString('es-AR')} ($${Math.round(d.gastoTotUsd * tc).toLocaleString('es-AR')} ARS)`,
        `• Ventas netas de hacienda: USD ${Math.round(d.metV.ingresosNetosUsd).toLocaleString('es-AR')} (${d.metV.cabezasTotales} cab · ${Math.round(d.metV.kilosTotales).toLocaleString('es-AR')} kg)`,
        `• Margen operativo neto: USD ${margenUsd.toLocaleString('es-AR')} ($${Math.round(margenUsd * tc).toLocaleString('es-AR')} ARS)`,
      ].join('\n');
    }

    return null;
  }

  async function handleSend(customPrompt = null) {
    const text = String(customPrompt ?? input).trim();
    if (!text || loading) return;
    if (!customPrompt) setInput('');

    const nextMessages = [...messages, { role: 'user', text }];
    setMessages(nextMessages);

    // 1. Modo instantáneo local (0 ms, sin API) para consultas directas de datos vivos
    const instantReply = tryLocalInstantReply(text);
    if (instantReply) {
      setMessages((prev) => [...prev, { role: 'assistant', text: instantReply }]);
      return;
    }

    setLoading(true);

    try {
      const systemPrompt = `Sos el Copiloto Técnico-Ganadero v2 de Estancia San José (Cuenca del Salado, Las Flores, Buenos Aires).
Vista actual del usuario: ${activeTabLabel}.
Respondé en español rioplatense, claro, directo y accionable.
PROHIBIDO usar frases genéricas de relleno (tipo "meterle foco a las tareas prioritarias", "antes de que venzan o se acumulen"), LaTeX o inventar datos.
Cuando te pregunten qué hacer esta semana o por tareas/agenda:
- Armá una hoja de ruta concreta agrupada en: **🔴 Vencidas / Urgentes**, **🟡 Esta semana**, **🟢 Para ir preparando**.
- Nombrá TEXTUALMENTE cada tarea/vencimiento del snapshot, sus días de atraso o fecha, y una línea clara explicando el "por qué" operativo.
Cuando uses bloques \`\`\`kpi o \`\`\`chart:
- Hacelos 100% pertinentes a la pregunta (NO muestres Stock Activo ni Gastos si solo preguntaron por tareas).
- NUNCA uses la palabra "cantidad" como unidad en gráficos: usá unidades naturales (tareas, cab., ha, USD, días).
- NUNCA grafiques el "Total" como una barra junto a las partes.
Basate EXCLUSIVAMENTE en los datos reales del establecimiento:

${liveSnapshot}`;

      const contents = [
        { role: 'user', parts: [{ text: systemPrompt }] },
        ...nextMessages.slice(-8).map((m) => ({
          role: m.role === 'user' ? 'user' : 'model',
          parts: [{ text: m.text }],
        })),
      ];

      const headers = await getGeminiAuthHeaders();

      const res = await fetch('/api/gemini', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: 'gemini-2.5-flash',
          contents,
        }),
      });

      const rawBody = await res.text();
      if (!rawBody || !rawBody.trim()) {
        throw new Error('El servidor de IA devolvió una respuesta vacía.');
      }
      let data = null;
      try {
        data = JSON.parse(rawBody);
      } catch {
        throw new Error(`Error de respuesta del servidor (HTTP ${res.status}).`);
      }
      if (!res.ok) {
        throw new Error(data?.error?.message || data?.error || `HTTP ${res.status}`);
      }
      const reply =
        data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('').trim() ||
        'No pude generar una respuesta en este momento.';

      setMessages((prev) => [...prev, { role: 'assistant', text: reply }]);
    } catch (err) {
      // Fallback local inteligente con datos reales si falla la API externa
      const fallbackSummary = tryLocalInstantReply('resumen operativo de hoy');
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          text: `⚠️ La consulta a IA externa no respondió (${err.message}). Mientras tanto, te dejo los datos vivos actuales:\n\n${fallbackSummary}`,
        },
      ]);
    } finally {
      setLoading(false);
    }
  }

  if (!open) {
    if (typeof onOpen !== 'function') return null;
    return (
      <button
        type="button"
        onClick={onOpen}
        aria-label="Abrir Copiloto IA"
        title="Copiloto San José · v2"
        className="fixed bottom-5 right-5 z-50 print:hidden bg-gradient-to-r from-emerald-950 via-emerald-900 to-teal-900 text-white border border-emerald-500/30 shadow-xl hover:scale-[1.03] active:scale-95 transition flex items-center justify-center gap-2 cursor-pointer w-12 h-12 rounded-full md:w-auto md:h-auto md:px-4 md:py-2.5"
      >
        <Sparkles className="w-4 h-4 text-emerald-300 shrink-0" />
        <span className="hidden md:inline text-xs font-extrabold tracking-tight">Copiloto</span>
        <span className="hidden md:inline-block w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
      </button>
    );
  }

  return (
    <>
      {fullscreen && (
        <div
          className="fixed inset-0 z-40 print:hidden bg-slate-950/45 backdrop-blur-[2px]"
          onClick={() => setFullscreen(false)}
        />
      )}
      <div
        className={
          fullscreen
            ? 'fixed inset-3 sm:inset-6 rounded-2xl overflow-hidden z-50 print:hidden bg-white shadow-2xl border border-slate-200/80 flex flex-col transition-all'
            : 'fixed inset-x-0 bottom-0 h-[86dvh] w-full rounded-t-2xl sm:inset-auto sm:bottom-5 sm:right-5 sm:w-[460px] sm:h-[640px] sm:max-h-[calc(100vh-3rem)] sm:rounded-2xl z-50 print:hidden bg-white shadow-2xl border border-slate-200 flex flex-col overflow-hidden transition-all'
        }
      >
          {/* Cabecera */}
          <div className="px-4 py-3.5 bg-[#0B1915] text-white flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-7 h-7 rounded-lg bg-emerald-500/20 border border-emerald-400/30 flex items-center justify-center shrink-0">
                <Sparkles className="w-4 h-4 text-emerald-300" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="text-xs font-black truncate">Copiloto San José · v2</span>
                  <span className="px-1.5 py-0.5 rounded-full bg-white/10 border border-white/15 text-[9.5px] font-bold text-emerald-200 shrink-0">
                    En: {activeTabLabel}
                  </span>
                </div>
                <div className="text-[10px] text-emerald-300/90 truncate">
                  Conectado en vivo · {isProduccion ? 'Modo Producción' : 'Modo Admin'}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => setMessages([])}
                title="Limpiar chat"
                className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 cursor-pointer transition"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setFullscreen((v) => !v)}
                title={fullscreen ? 'Contraer ventana' : 'Expandir Pantalla Completa'}
                className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 cursor-pointer transition"
              >
                {fullscreen ? (
                  <Minimize2 className="w-3.5 h-3.5" />
                ) : (
                  <Maximize2 className="w-3.5 h-3.5" />
                )}
              </button>
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  setFullscreen(false);
                }}
                title="Cerrar Copiloto"
                className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 cursor-pointer transition"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Cuerpo del Chat (centrado max-w-3xl para una columna limpia) */}
          <div className="flex-1 overflow-y-auto px-4 py-5 bg-slate-50/70">
            <div className="max-w-3xl mx-auto w-full space-y-4">
              {messages.length === 0 ? (
                <div className="space-y-3 py-2">
                  <p className="text-slate-600 text-sm font-medium leading-relaxed">
                    Consultá cualquier dato en vivo del campo (rodeos, carga, siembras, sanidad o pendientes{!isProduccion ? ' y finanzas' : ''}). Elegí un atajo o escribí tu pregunta:
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {CHIPS_CONSULTAS.map((chip) => (
                      <button
                        key={chip}
                        type="button"
                        onClick={() => handleSend(chip)}
                        className="text-left px-3.5 py-2 rounded-xl bg-white hover:bg-emerald-50 border border-slate-200 hover:border-emerald-300 text-slate-800 text-xs font-semibold transition cursor-pointer shadow-2xs"
                      >
                        {chip}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                messages.map((m, i) =>
                  m.role === 'user' ? (
                    <div key={i} className="flex justify-end">
                      <div className="max-w-[85%] bg-emerald-900 text-white rounded-2xl rounded-tr-sm px-4 py-2.5 text-sm shadow-sm leading-relaxed">
                        {m.text}
                      </div>
                    </div>
                  ) : (
                    <div key={i} className="flex items-start gap-2.5 justify-start">
                      <div className="w-8 h-8 rounded-xl bg-emerald-900 text-emerald-300 flex items-center justify-center shrink-0 mt-0.5 shadow-xs">
                        <Sparkles className="w-4 h-4" />
                      </div>
                      <div className="max-w-[90%] bg-white border border-slate-200/80 shadow-sm rounded-2xl rounded-tl-sm p-4 text-slate-700 text-[13.5px] leading-relaxed space-y-3">
                        {renderCopilotMarkdown(m.text)}
                      </div>
                    </div>
                  )
                )
              )}
              {loading && (
                <div className="flex items-center gap-2 text-slate-500 text-xs px-1">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-700" />
                  <span>Analizando datos del campo...</span>
                </div>
              )}
              <div ref={endRef} />
            </div>
          </div>

          {/* Input tipo cápsula unificada centrado max-w-3xl */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSend();
            }}
            className="px-4 py-3 bg-white border-t border-slate-200 shrink-0"
          >
            <div className="max-w-3xl mx-auto w-full flex items-end gap-2 rounded-2xl border border-slate-200 bg-white px-3 py-2 shadow-sm focus-within:border-emerald-600 focus-within:ring-2 focus-within:ring-emerald-500/20 transition">
              <textarea
                rows={1}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    handleSend();
                  }
                }}
                placeholder="Preguntá sobre rodeos, potreros, siembras o tareas..."
                className="border-0 focus:ring-0 outline-none bg-transparent flex-1 resize-none text-sm text-slate-900 placeholder:text-slate-400 py-1.5 max-h-28"
              />
              <button
                type="submit"
                disabled={loading || !input.trim()}
                className="w-9 h-9 rounded-xl bg-emerald-800 hover:bg-emerald-900 disabled:bg-slate-200 disabled:text-slate-400 text-white flex items-center justify-center cursor-pointer transition shrink-0"
                title="Enviar consulta"
              >
                <Send className="w-4 h-4" />
              </button>
            </div>
          </form>
      </div>
    </>
  );
}
