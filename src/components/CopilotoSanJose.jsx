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

const CHIPS_CONSULTAS = [
  '📊 Resumen operativo de hoy',
  '🐄 ¿Qué potreros tienen mayor carga o días de ocupación?',
  '✅ ¿Qué tareas urgentes tengo pendientes?',
  '💰 Resumen de gastos y ventas del ejercicio',
];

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
}) {
  const [open, setOpen] = useState(false);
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

  // Snapshot vivo compacto de toda la estancia
  const liveSnapshot = useMemo(() => {
    const potByNum = new Map((potreros || []).map((p) => [Number(p.numero), p]));
    let totalCab = 0;
    let totalEv = 0;
    const rodeosResumen = [];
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
    const tareasTop = tareasPend
      .slice(0, 10)
      .map((t) => `[${t.prioridad || 'Media'}] ${t.titulo} (${t.responsable || 'Campo'}, vence: ${t.fecha_limite || 's/f'})`)
      .join(' | ');

    const eventosPend = (eventosSanitarios || [])
      .filter((e) => !e.realizado && !e.completado)
      .slice(0, 6)
      .map((e) => `${e.nombre_protocolo || e.titulo || e.tipo} (${e.fecha_programada || e.fecha || 's/f'})`)
      .join(' | ');

    const lluviaTotal = (registrosLluvias || []).reduce((acc, l) => acc + (Number(l.milimetros) || 0), 0);

    let finLine = 'Modo Producción activo: omitir cifras monetarias o financieras.';
    if (!isProduccion) {
      const gastoGastosUsd = (gastos || []).reduce((acc, g) => acc + getGastoUsd(g, tc), 0);
      const gastoSiembrasUsd = (laboresSiembras || []).reduce((acc, l) => acc + getSiembraCostoUsd(l, tc), 0);
      const gastoTotUsd = Math.round(gastoGastosUsd + gastoSiembrasUsd);
      const metV = calcularMetricasVentas(ventas || [], tc);
      finLine = `Dólar Ref: $${tc}. Gastos acumulados: USD ${gastoTotUsd.toLocaleString('es-AR')} ($${Math.round(gastoTotUsd * tc).toLocaleString('es-AR')} ARS). Ventas netas: USD ${Math.round(metV.ingresosNetosUsd).toLocaleString('es-AR')} (${metV.cabezasTotales} cab, ${Math.round(metV.kilosTotales)} kg).`;
    }

    return [
      `Fecha actual: ${hoyIso}. Establecimiento San José (Las Flores, Cuenca del Salado).`,
      `Stock: ${totalCab} cabezas activas, ${totalEv.toFixed(1)} EV totales, ${totalHa.toFixed(1)} ha GIS (${ocupadosSet.size} potreros ocupados / ${Math.max(0, potreros.length - ocupadosSet.size)} en descanso).`,
      `Rodeos: ${rodeosResumen.join(' ; ')}`,
      `Siembras activas: ${siembrasActivas.length} órdenes (${haSiembras.toFixed(1)} ha): ${siembrasActivas.map((s) => `${s.cultivo_variedad} P#${s.potrero_numero} (${s.estado})`).join(', ') || 'Ninguna'}.`,
      `Tareas pendientes (${tareasPend.length}): ${tareasTop || 'Ninguna'}.`,
      `Próximos hitos sanitarios: ${eventosPend || 'Ninguno'}.`,
      `Lluvias acumuladas campaña: ${lluviaTotal} mm.`,
      finLine,
    ].join('\n');
  }, [rodeos, potreros, laboresSiembras, tareas, eventosSanitarios, gastos, ventas, registrosLluvias, tc, hoyIso, isProduccion]);

  async function handleSend(customPrompt = null) {
    const text = String(customPrompt ?? input).trim();
    if (!text || loading) return;
    if (!customPrompt) setInput('');

    const nextMessages = [...messages, { role: 'user', text }];
    setMessages(nextMessages);
    setLoading(true);

    try {
      const systemPrompt = `Sos el Copiloto Técnico-Ganadero de Estancia San José (Cuenca del Salado, Las Flores, Buenos Aires).
Respondé siempre en español rioplatense claro, conciso, directo y con listas con viñetas cuando ayude.
PROHIBIDO usar LaTeX ni inventar datos. Basate EXCLUSIVAMENTE en los datos reales del establecimiento:

${liveSnapshot}`;

      const contents = [
        { role: 'user', parts: [{ text: systemPrompt }] },
        ...nextMessages.slice(-8).map((m) => ({
          role: m.role === 'user' ? 'user' : 'model',
          parts: [{ text: m.text }],
        })),
      ];

      const res = await fetch('/api/gemini', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'gemini-2.5-flash',
          contents,
        }),
      });

      const rawBody = await res.text();
      if (!rawBody || !rawBody.trim()) {
        throw new Error('El servidor de IA devolvió una respuesta vacía. Intentá nuevamente.');
      }
      let data = null;
      try {
        data = JSON.parse(rawBody);
      } catch {
        throw new Error(`Error de respuesta del servidor (HTTP ${res.status}).`);
      }
      if (!res.ok) {
        throw new Error(data?.error?.message || `HTTP ${res.status}`);
      }
      const reply =
        data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('').trim() ||
        'No pude generar una respuesta en este momento.';

      setMessages((prev) => [...prev, { role: 'assistant', text: reply }]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          text: `⚠️ No se pudo consultar al Copiloto ahora (${err.message}). Probá de nuevo en unos segundos.`,
        },
      ]);
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      {/* Botón flotante limpio en esquina inferior derecha */}
      {!open && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="fixed bottom-5 right-5 z-[60] px-4 py-3 rounded-full bg-[#0B1915] hover:bg-emerald-950 text-white border border-emerald-500/40 shadow-xl flex items-center gap-2 text-xs font-extrabold cursor-pointer transition hover:scale-105 active:scale-95"
          title="Abrir Copiloto IA de Estancia San José"
        >
          <Sparkles className="w-4 h-4 text-emerald-400" />
          <span className="hidden sm:inline">Copiloto IA</span>
        </button>
      )}

      {/* Ventana de Chat (Compacta ↔ Pantalla Completa) */}
      {open && (
        <div
          className={
            fullscreen
              ? 'fixed inset-0 w-screen h-screen z-[80] bg-white flex flex-col'
              : 'fixed bottom-5 right-5 z-[75] w-[400px] h-[540px] max-w-[calc(100vw-2rem)] max-h-[calc(100vh-5rem)] bg-white rounded-2xl shadow-2xl border border-slate-200 flex flex-col overflow-hidden'
          }
        >
          {/* Cabecera */}
          <div className="px-4 py-3 bg-[#0B1915] text-white flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-7 h-7 rounded-lg bg-emerald-500/20 border border-emerald-400/30 flex items-center justify-center shrink-0">
                <Sparkles className="w-4 h-4 text-emerald-300" />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-black truncate">Copiloto Estancia San José</div>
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

          {/* Cuerpo del Chat */}
          <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-slate-50/70 text-xs">
            {messages.length === 0 ? (
              <div className="space-y-3 py-2">
                <p className="text-slate-600 font-medium leading-relaxed">
                  Consultá cualquier dato en vivo del campo (rodeos, carga, siembras, tareas pendientes{!isProduccion ? ' o finanzas' : ''}). Elegí un atajo o escribí tu pregunta:
                </p>
                <div className="flex flex-col gap-2">
                  {CHIPS_CONSULTAS.filter((c) => !(isProduccion && c.includes('gastos'))).map((chip) => (
                    <button
                      key={chip}
                      type="button"
                      onClick={() => handleSend(chip)}
                      className="text-left px-3 py-2 rounded-xl bg-white hover:bg-emerald-50 border border-slate-200 hover:border-emerald-300 text-slate-800 font-semibold transition cursor-pointer shadow-2xs"
                    >
                      {chip}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              messages.map((m, i) => (
                <div
                  key={i}
                  className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
                >
                  <div
                    className={`max-w-[88%] rounded-2xl px-3.5 py-2.5 whitespace-pre-wrap leading-relaxed ${
                      m.role === 'user'
                        ? 'bg-emerald-800 text-white font-medium'
                        : 'bg-white text-slate-900 border border-slate-200 shadow-2xs'
                    }`}
                  >
                    {m.text}
                  </div>
                </div>
              ))
            )}
            {loading && (
              <div className="flex items-center gap-2 text-slate-500 text-xs px-1">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-700" />
                <span>Analizando datos del campo...</span>
              </div>
            )}
            <div ref={endRef} />
          </div>

          {/* Input */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSend();
            }}
            className="p-3 bg-white border-t border-slate-200 flex items-center gap-2 shrink-0"
          >
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Preguntá sobre rodeos, potreros, tareas..."
              className="flex-1 px-3 py-2 rounded-xl border border-slate-300 bg-slate-50 focus:bg-white text-xs text-slate-900 focus:outline-none focus:border-emerald-600"
            />
            <button
              type="submit"
              disabled={loading || !input.trim()}
              className="p-2 rounded-xl bg-emerald-800 hover:bg-emerald-700 disabled:opacity-50 text-white cursor-pointer transition shrink-0"
              title="Enviar consulta"
            >
              <Send className="w-4 h-4" />
            </button>
          </form>
        </div>
      )}
    </>
  );
}
