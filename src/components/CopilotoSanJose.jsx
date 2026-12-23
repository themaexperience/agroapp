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
import { supabase } from '../lib/supabase';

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
  stockInsumos = [],
  registrosLluvias = [],
  dolarRef = 1600,
  fechaOperacion = '',
  appMode = 'admin',
  activeTabLabel = 'Inicio',
  isOpen = false,
  onOpen,
  onClose,
  onNavigate,
}) {
  const open = Boolean(isOpen);
  const setOpen = (val) => {
    if (!val) onClose?.();
  };
  const [fullscreen, setFullscreen] = useState(false);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [messages, setMessages] = useState([]);
  const [libretaSanitaria, setLibretaSanitaria] = useState([]);
  const endRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    let active = true;
    supabase
      .from('cuaderno_veterinario')
      .select('*')
      .order('fecha', { ascending: false })
      .limit(25)
      .then(({ data, error }) => {
        if (!active || error || !Array.isArray(data)) return;
        setLibretaSanitaria(data);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [open]);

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

  function formatShortDateAR(isoStr) {
    if (!isoStr || typeof isoStr !== 'string') return 's/f';
    const parts = isoStr.slice(0, 10).split('-');
    if (parts.length !== 3) return isoStr;
    return `${parts[2]}/${parts[1]}`;
  }

  function getQuickActionChips(queryText, replyText) {
    const combined = `${queryText || ''} ${replyText || ''}`.toLowerCase();
    const actions = [];
    if (combined.includes('tarea') || combined.includes('cuaderno') || combined.includes('vencid') || combined.includes('mantenimiento')) {
      actions.push({ label: 'Ir a Cuaderno →', tab: 'tareas' });
    }
    if (combined.includes('calendario') || combined.includes('sanidad') || combined.includes('vacuna') || combined.includes('semana') || combined.includes('agenda')) {
      actions.push({ label: 'Ir a Calendario →', tab: 'calendario' });
    }
    if (combined.includes('siembra') || combined.includes('verdeo') || combined.includes('lote') || combined.includes('potrero')) {
      actions.push({ label: 'Ir a Siembras →', tab: 'siembras' });
    }
    if (combined.includes('rodeo') || combined.includes('stock') || combined.includes('hacienda') || combined.includes('vaca') || combined.includes('toro')) {
      actions.push({ label: 'Ir a Rodeos →', tab: 'rodeos' });
    }
    if (!isProduccion && (combined.includes('gasto') || combined.includes('venta') || combined.includes('finanza') || combined.includes('usd'))) {
      actions.push({ label: 'Ir a Finanzas →', tab: 'costos' });
    }
    return actions.slice(0, 3);
  }

  // Fallback local estructurado (solo si falla la API de Gemini)
  function tryLocalInstantReply(rawQuery) {
    const q = String(rawQuery || '').toLowerCase();
    const d = liveData;
    const hoyMs = new Date(`${hoyIso}T00:00:00`).getTime();

    if (q.includes('tarea') || q.includes('pendiente') || q.includes('urgente') || q.includes('calendario')) {
      if (d.tareasPend.length === 0) {
        return '✅ No tenés tareas pendientes en el Cuaderno de Campo.';
      }
      const vencidas = [];
      const estaSemana = [];
      const proximas = [];
      d.tareasPend.forEach((t) => {
        const fIso = t.fecha_limite ? String(t.fecha_limite).slice(0, 10) : '';
        const diff = fIso ? Math.round((new Date(`${fIso}T00:00:00`).getTime() - hoyMs) / 86400000) : null;
        const item = {
          titulo: t.titulo || 'Tarea sin título',
          resp: t.responsable || 'Campo',
          fShort: formatShortDateAR(fIso),
          diff,
        };
        if (diff !== null && diff < 0) vencidas.push(item);
        else if (diff !== null && diff <= 7) estaSemana.push(item);
        else proximas.push(item);
      });
      const lines = [
        `Tenés **${d.tareasPend.length} tareas pendientes** (${vencidas.length} vencidas y ${estaSemana.length} para esta semana).`,
      ];
      if (vencidas.length > 0) {
        lines.push('### 🔴 Vencidas');
        vencidas.slice(0, 5).forEach((x) => {
          lines.push(`- **${x.titulo}** (${x.resp}) — ${x.fShort}, vencida hace ${Math.abs(x.diff)}d.`);
        });
      }
      if (estaSemana.length > 0) {
        lines.push('### 🟡 Esta semana');
        estaSemana.slice(0, 5).forEach((x) => {
          lines.push(`- **${x.titulo}** (${x.resp}) — ${x.fShort}, ${x.diff === 0 ? 'vence hoy' : `vence en ${x.diff}d`}.`);
        });
      }
      if (proximas.length > 0) {
        lines.push('### 🟢 Próximas');
        proximas.slice(0, 4).forEach((x) => {
          lines.push(`- **${x.titulo}** (${x.resp}) — ${x.fShort}${x.diff !== null ? `, vence en ${x.diff}d` : ''}.`);
        });
      }
      return lines.join('\n');
    }

    const lines = [
      `📊 **Resumen Operativo — Estancia San José (${formatShortDateAR(hoyIso)})**`,
      `- **Hacienda:** ${d.totalCab.toLocaleString('es-AR')} cab. activas (${d.totalEv.toFixed(1)} EV) en ${d.ocupadosCount} potreros ocupados (${d.descansoCount} en descanso).`,
      `- **Siembras activas:** ${d.siembrasActivas.length} órdenes (${d.haSiembras.toFixed(1)} ha).`,
      `- **Cuaderno de Campo:** ${d.tareasPend.length} tareas pendientes (${d.tareasUrgentes.length} urgentes/vencidas).`,
      `- **Sanidad:** ${d.eventosPend.length} hitos próximos pendientes · Lluvias acumuladas: ${d.lluviaTotal} mm.`,
    ];
    if (!isProduccion) {
      const margenUsd = Math.round(d.metV.ingresosNetosUsd - d.gastoTotUsd);
      lines.push(
        `- **Finanzas (TC $${tc.toLocaleString('es-AR')}):** Gastos USD ${d.gastoTotUsd.toLocaleString('es-AR')} · Ventas netas USD ${Math.round(d.metV.ingresosNetosUsd).toLocaleString('es-AR')} · Margen USD ${margenUsd.toLocaleString('es-AR')}.`
      );
    }
    return lines.join('\n');
  }

  function normalizeSearchText(str) {
    return String(str || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
  }

  function buscarComprobantesEInsumos(queryText) {
    const STOPWORDS = new Set([
      'busca', 'buscar', 'buscame', 'fijate', 'decime', 'dime', 'mostrar', 'mostrame',
      'factura', 'facturas', 'comprobante', 'comprobantes', 'compra', 'compras', 'compramos',
      'gasto', 'gastos', 'insumo', 'insumos', 'stock', 'hay', 'tenemos', 'tengo', 'cuanto',
      'cuantos', 'cuanta', 'cuantas', 'cual', 'cuales', 'donde', 'cuando', 'como', 'que',
      'para', 'con', 'sin', 'por', 'sobre', 'entre', 'desde', 'hasta', 'este', 'esta',
      'estos', 'estas', 'ese', 'esa', 'los', 'las', 'del', 'uno', 'una', 'unos', 'unas',
      'todo', 'todos', 'toda', 'todas', 'ultimo', 'ultimos', 'ultima', 'ultimas', 'mes',
      'ano', 'hoy', 'semana', 'campana', 'san', 'jose', 'campo', 'estancia',
    ]);
    const normQ = normalizeSearchText(queryText);
    const esConsultaSanitaria =
      /\b(libreta|sanitaria|sanitario|veterinari[oa]|vacuna|ivermectina|tacto|ecografia|servicio|toros|manga|diagnostico|tratamiento|posologia|prenad|vacias)\b/.test(
        normQ
      ) && !/\b(factura|facturas|comprobante|compramos|precio|gasto|gastos|costo)\b/.test(normQ);

    if (esConsultaSanitaria) {
      return { terminos: [], comprobantes: [], insumosStock: [], esConsultaSanitaria: true };
    }

    const tokens = normQ
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length >= 3 && !STOPWORDS.has(w));

    const pideFacturas =
      normQ.includes('factura') ||
      normQ.includes('comprobante') ||
      normQ.includes('compr') ||
      normQ.includes('bolsa') ||
      normQ.includes('litro') ||
      normQ.includes('kilo') ||
      normQ.includes('proveedor') ||
      normQ.includes('gasto') ||
      tokens.length > 0;

    if (!pideFacturas) {
      return { terminos: [], comprobantes: [], insumosStock: [] };
    }

    const matchTokens = (haystack) => {
      if (tokens.length === 0) return true;
      const normH = normalizeSearchText(haystack);
      return tokens.some((tk) => normH.includes(tk));
    };

    const comprobantes = [];
    (gastos || []).forEach((g) => {
      let partidas = [];
      try {
        if (Array.isArray(g.partidas_detalle)) partidas = g.partidas_detalle;
        else if (typeof g.partidas_detalle === 'string' && g.partidas_detalle.trim().startsWith('[')) {
          partidas = JSON.parse(g.partidas_detalle);
        } else if (Array.isArray(g.items)) {
          partidas = g.items;
        }
      } catch {
        partidas = [];
      }

      const partidasText = partidas
        .map((p) => `${p?.concepto || p?.descripcion || ''} ${p?.cantidad || ''} ${p?.unidad || ''}`)
        .join(' ');
      const fullText = [
        g.descripcion,
        g.proveedor,
        g.categoria,
        g.numero_comprobante,
        g.observaciones,
        g.notas,
        g.notas_auditoria_ia,
        partidasText,
      ]
        .filter(Boolean)
        .join(' ');

      if (!matchTokens(fullText)) return;

      const partidasCoincidentes =
        tokens.length > 0
          ? partidas.filter((p) =>
              matchTokens(`${p?.concepto || p?.descripcion || ''} ${p?.unidad || ''}`)
            )
          : partidas.slice(0, 6);

      const item = {
        fecha: formatShortDateAR(g.fecha),
        fecha_iso: g.fecha ? String(g.fecha).slice(0, 10) : null,
        proveedor: g.proveedor || 'Sin proveedor',
        nro: g.numero_comprobante || null,
        categoria: g.categoria || null,
        descripcion: g.descripcion || '',
        ...(partidasCoincidentes.length > 0
          ? {
              items: partidasCoincidentes.map((p) => ({
                concepto: p?.concepto || p?.descripcion || '',
                cantidad: p?.cantidad ?? null,
                unidad: p?.unidad || null,
                subtotal: !isProduccion ? (p?.subtotal ?? p?.total ?? null) : undefined,
              })),
            }
          : {}),
      };
      if (!isProduccion) {
        item.moneda_origen = g.moneda_carga || 'ARS';
        item.monto_ars = Number(g.monto_ars || g.monto || 0);
        item.monto_usd = Math.round(getGastoUsd(g, tc) * 100) / 100;
        item.tc_pago = Number(g.tipo_cambio || 0) || null;
      }
      comprobantes.push(item);
    });

    comprobantes.sort((a, b) => String(b.fecha_iso || '').localeCompare(String(a.fecha_iso || '')));

    const insumosStock = [];
    (stockInsumos || []).forEach((ins) => {
      const fullText = `${ins.nombre || ''} ${ins.producto || ''} ${ins.categoria || ''} ${ins.proveedor || ''} ${ins.notas || ''}`;
      if (!matchTokens(fullText)) return;
      insumosStock.push({
        nombre: ins.nombre || ins.producto || 'Insumo',
        categoria: ins.categoria || null,
        stock_actual: Number(ins.cantidad_actual ?? ins.cantidad ?? ins.stock ?? 0),
        unidad: ins.unidad || '',
        proveedor: ins.proveedor || null,
      });
    });

    return {
      terminos: tokens,
      comprobantes: comprobantes.slice(0, 25),
      insumosStock: insumosStock.slice(0, 15),
    };
  }

  async function handleSend(customPrompt = null) {
    const text = String(customPrompt ?? input).trim();
    if (!text || loading) return;
    if (!customPrompt) setInput('');

    const nextMessages = [...messages, { role: 'user', text }];
    setMessages(nextMessages);
    setLoading(true);

    const busquedaDocs = buscarComprobantesEInsumos(text);
    const libretaCompacta = (libretaSanitaria || []).slice(0, 25).map((v) => ({
      fecha: v.fecha ? String(v.fecha).slice(0, 10) : null,
      tipo: v.tipo_labor || v.tipo || 'Intervención',
      rodeo: v.rodeo_nombre || v.rodeo_vinculado || 'General',
      veterinario: v.veterinario || 'Médico Veterinario',
      diagnostico_hallazgos: v.diagnostico || v.diagnostico_hallazgos || '',
      tratamiento_posologia: v.tratamiento || v.tratamiento_posologia || '',
      medicamentos: v.medicamentos_usados || v.medicamentos || '',
      recomendaciones_personal: v.recomendaciones || v.recomendaciones_personal || '',
    }));
    const bloqueLibreta = `\nLIBRETA SANITARIA DE MANGA & CUADERNO VETERINARIO (libreta_sanitaria, ${libretaCompacta.length} intervenciones recientes): ${JSON.stringify(libretaCompacta)}`;
    const bloqueComprobantes = busquedaDocs.esConsultaSanitaria
      ? ''
      : `\nBÚSQUEDA EN FACTURAS Y STOCK (términos: ${busquedaDocs.terminos.join(', ') || 'recientes'}):\ncomprobantes_encontrados (${busquedaDocs.comprobantes.length}): ${JSON.stringify(busquedaDocs.comprobantes)}\ninsumos_stock_encontrados (${busquedaDocs.insumosStock.length}): ${JSON.stringify(busquedaDocs.insumosStock)}`;

    try {
      const systemPrompt = `Sos el Copiloto Técnico-Ganadero v2 de Estancia San José (Cuenca del Salado, Las Flores, Buenos Aires).
Vista actual del usuario: ${activeTabLabel}.
Respondé en español rioplatense, claro, ejecutivo y accionable.
PROHIBIDO usar frases genéricas de relleno, LaTeX, inventar datos, o devolver listas crudas con formato "[Prioridad] Titulo — Lugar (vence: YYYY-MM-DD)".
REGLA DE FECHAS: Formateá SIEMPRE las fechas como DD/MM (ej: 15/12, NUNCA 2026-12-15) e indicá explícitamente "vencida hace Xd" o "vence en Xd" (o "vence hoy").

LIBRETA SANITARIA DE MANGA & CUADERNO VETERINARIO:
- Tenés acceso directo a todas las intervenciones veterinarias en el bloque \`libreta_sanitaria\`.
- Ante consultas sobre libreta sanitaria, veterinario, vacunas, ivermectina, tacto, ecografía, servicio o toros, basate en \`libreta_sanitaria\` y NUNCA digas "No encontré facturas cargadas...".
- Cuando el usuario pida resumir, traducir o armar una guía de la libreta sanitaria, estructurá la respuesta en 3 bloques claros:
  1. **Acciones inmediatas / Calendario sanitario** (vacunas, antiparasitarios, retiro de toros).
  2. **Estado reproductivo y alertas por rodeo** (tactos, condición corporal, reglas de no mezclar lotes).
  3. **Inconsistencias detectadas** (ej. fechas viejas o mal cargadas como años anteriores).

ACCESO A FACTURAS, COMPRAS E INSUMOS:
- SÍ tenés acceso directo a los registros de facturas, compras e insumos del campo mediante los bloques \`comprobantes_encontrados\` e \`insumos_stock_encontrados\` provistos abajo. NUNCA digas "no tengo acceso a las facturas" ni "no tengo acceso al sistema contable".
- Si \`comprobantes_encontrados\` viene vacío para el término consultado (solo cuando el usuario preguntó por compras/facturas), respondé exactamente: "No encontré facturas cargadas que mencionen '[término]' en el sistema." (y mencioná si apareció en \`insumos_stock_encontrados\`).
- Cuando encuentres compras coincidentes, respondé con:
  1. **Total exacto** (cantidad total de bolsas/litros/kg detectados y monto total en USD y ARS si corresponde).
  2. **Detalle resumido** (fecha DD/MM · proveedor · descripción/ítems · cantidad · importe).

Cuando te pregunten por tareas, agenda, calendario o qué hacer esta semana, estructurá la respuesta en EXACTAMENTE 3 bloques:
1. **Diagnóstico en 1 línea** (ej: "Tenés 5 tareas ya vencidas; priorizar sanidad y maquinaria antes del cierre de semana.").
2. **Secciones agrupadas** con títulos markdown \`### 🔴 Vencidas\`, \`### 🟡 Esta semana\` y \`### 🟢 Próximas\`: en cada ítem poné el **nombre en negrita**, responsable, fecha DD/MM (vencida hace Xd / vence en Xd) y 1 frase corta de acción o por qué importa.
3. **1 recomendación final concreta** en un párrafo breve sobre cómo encarar la semana.

Cuando uses bloques \`\`\`kpi o \`\`\`chart:
- Hacelos 100% pertinentes a la pregunta (NO muestres Stock Activo ni Gastos si solo preguntaron por tareas).
- NUNCA uses la palabra "cantidad" como unidad en gráficos: usá unidades naturales (tareas, cab., ha, USD, días).
- NUNCA grafiques el "Total" como una barra junto a las partes.
Basate EXCLUSIVAMENTE en los datos reales del establecimiento:

${liveSnapshot}${bloqueLibreta}${bloqueComprobantes}`;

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

      setMessages((prev) => [...prev, { role: 'assistant', text: reply, query: text }]);
    } catch (err) {
      // Fallback local inteligente con datos reales si falla la API externa
      const fallbackSummary = tryLocalInstantReply(text);
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          text: `⚠️ La consulta a IA externa no respondió (${err.message}). Mientras tanto, te dejo los datos vivos actuales:\n\n${fallbackSummary}`,
          query: text,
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
                      <div className="max-w-[90%] bg-white border border-slate-200/80 shadow-sm rounded-2xl rounded-tl-sm p-4 text-slate-700 text-[13.5px] leading-relaxed space-y-2.5">
                        {renderCopilotMarkdown(m.text)}
                        {typeof onNavigate === 'function' && (() => {
                          const quickActions = getQuickActionChips(m.query, m.text);
                          if (quickActions.length === 0) return null;
                          return (
                            <div className="pt-2.5 mt-2 border-t border-slate-100 flex flex-wrap gap-1.5">
                              {quickActions.map((act) => (
                                <button
                                  key={act.tab}
                                  type="button"
                                  onClick={() => {
                                    onNavigate(act.tab);
                                    setOpen(false);
                                    setFullscreen(false);
                                  }}
                                  className="px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 border border-emerald-200/80 text-emerald-900 text-[11px] font-bold transition cursor-pointer"
                                >
                                  {act.label}
                                </button>
                              ))}
                            </div>
                          );
                        })()}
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
