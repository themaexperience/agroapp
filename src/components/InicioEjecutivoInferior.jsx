import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  Sparkles,
  RefreshCw,
  CheckCircle2,
  ClipboardList,
  Calendar,
  AlertTriangle,
  Sprout,
  Syringe,
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import { formatFechaAR } from '../utils/dateHelper.js';
import { safeDiv } from '../utils/valuationEngine.js';
import { callGeminiJSON } from '../services/geminiService.js';

function calcRodeoHeads(r) {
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

function getEtapaCicloGanadero(dateIso) {
  const m = parseInt(String(dateIso || '').slice(5, 7), 10) || new Date().getMonth() + 1;
  const mesNombres = [
    'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
    'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
  ];
  const mesNombre = mesNombres[m - 1] || '';
  if (m >= 3 && m <= 4) {
    return { etapa: `Destete & Selección (${mesNombre})`, foco: 'Aparte de terneros, pesaje y armado de reposición.' };
  }
  if (m >= 5 && m <= 6) {
    return { etapa: `Tacto & Boqueo (${mesNombre})`, foco: 'Diagnóstico de preñez, refugo CUT y ajuste de carga invernal.' };
  }
  if (m >= 7 && m <= 9) {
    return { etapa: `Parición de Invierno (${mesNombre})`, foco: 'Recorrida diaria de parición, calostro y seguimiento de nacimientos.' };
  }
  if (m >= 10 && m <= 11) {
    return { etapa: `Marcación & Pre-Servicio (${mesNombre})`, foco: 'Caravaneo oficial, sanidad pre-servicio y revisión de toros.' };
  }
  return { etapa: `Servicio / Entore (${mesNombre})`, foco: 'Monitoreo de toros en rodeo, rotación estival y aguadas.' };
}

function formatDiasRestantes(fechaIso, hoyIso) {
  if (!fechaIso) return '';
  const d1 = new Date(`${String(hoyIso).slice(0, 10)}T12:00:00`);
  const d2 = new Date(`${String(fechaIso).slice(0, 10)}T12:00:00`);
  const diff = Math.round((d2.getTime() - d1.getTime()) / 86400000);
  if (diff < 0) return `Vencido (${Math.abs(diff)}d)`;
  if (diff === 0) return 'Hoy';
  if (diff === 1) return 'Mañana';
  if (diff <= 14) return `En ${diff} días`;
  return formatFechaAR(fechaIso);
}

export default function InicioEjecutivoInferior({
  rodeos = [],
  potreros = [],
  laboresSiembras = [],
  tareas = [],
  eventosSanitarios = [],
  registrosLluvias = [],
  fechaOperacion = '',
  onRefresh,
  notify,
  onNavigate,
}) {
  const hoyIso = fechaOperacion || new Date().toISOString().slice(0, 10);
  const cicloActual = useMemo(() => getEtapaCicloGanadero(hoyIso), [hoyIso]);

  const [loadingIa, setLoadingIa] = useState(false);
  const [sugerenciaIaCustom, setSugerenciaIaCustom] = useState(null);
  const [completingId, setCompletingId] = useState(null);

  // Análisis local instantáneo para fallback y contexto IA
  const contextoCampo = useMemo(() => {
    const potByNum = new Map((potreros || []).map((p) => [Number(p.numero), p]));
    const sobrecargados = [];
    (rodeos || []).forEach((r) => {
      const cab = calcRodeoHeads(r);
      if (cab <= 0 || r.potrero_numero == null) return;
      const pObj = potByNum.get(Number(r.potrero_numero));
      const ha = Number(pObj?.hectareas) || 0;
      const carga = ha > 0 ? safeDiv(cab, ha, 0) : 0;
      if (carga > 2.5) {
        sobrecargados.push({
          rodeo: r.nombre,
          potrero: `P#${r.potrero_numero}`,
          carga: Number(carga.toFixed(2)),
          cab,
        });
      }
    });
    sobrecargados.sort((a, b) => b.carga - a.carga);

    const vencidas = (tareas || []).filter(
      (t) => !t.completada && t.estado !== 'completada' && t.fecha_limite && t.fecha_limite < hoyIso
    );

    const ultimaLluvia = [...(registrosLluvias || [])]
      .sort((a, b) => String(b.fecha || '').localeCompare(String(a.fecha || '')))[0] || null;

    let fallbackTitle = `Foco de ${cicloActual.etapa}`;
    let fallbackBody = cicloActual.foco;
    let fallbackAction = 'Revisar agenda del mes y recorrida de aguadas.';

    if (vencidas.length > 0) {
      fallbackTitle = `Destrabar ${vencidas.length} ${vencidas.length === 1 ? 'tarea vencida' : 'tareas vencidas'}`;
      fallbackBody = `Pendiente prioritario: "${vencidas[0].titulo}"${vencidas[0].responsable ? ` (${vencidas[0].responsable})` : ''}. Cerrar este frente antes de avanzar con tareas nuevas.`;
      fallbackAction = `Revisar y reprogramar en Cuaderno de Campo o Calendario.`;
    } else if (ultimaLluvia && Number(ultimaLluvia.milimetros) >= 25) {
      fallbackTitle = `Aprovechar humedad tras ${ultimaLluvia.milimetros} mm`;
      fallbackBody = `La última lluvia registrada (${formatFechaAR(ultimaLluvia.fecha)}) dejó buen perfil hídrico para los hitos de ${cicloActual.etapa}.`;
      fallbackAction = `Verificar calendario sanitario y ventanas de siembra.`;
    }

    return {
      sobrecargados,
      vencidasCount: vencidas.length,
      ultimaLluvia,
      fallback: {
        titulo: fallbackTitle,
        detalle: fallbackBody,
        accion: fallbackAction,
      },
    };
  }, [rodeos, potreros, tareas, registrosLluvias, hoyIso, cicloActual]);

  async function handleRefreshSugerenciaIa() {
    setLoadingIa(true);
    try {
      const tareasPendText = (tareas || [])
        .filter((t) => !t.completada && t.estado !== 'completada')
        .slice(0, 5)
        .map((t) => `${t.titulo}${t.fecha_limite ? ` (${t.fecha_limite})` : ''}`)
        .join('; ') || 'Sin pendientes';
      const sanidadProxText = (eventosSanitarios || [])
        .filter((e) => !e.realizado && (e.fecha_programada || e.fecha) >= hoyIso)
        .slice(0, 4)
        .map((e) => `${e.nombre_protocolo || e.titulo || e.tipo}${e.fecha_programada || e.fecha ? ` (${e.fecha_programada || e.fecha})` : ''}`)
        .join('; ') || 'Sin eventos próximos';

      const prompt = `Sos el consultor agronómico-ganadero de Estancia San José (Cuenca del Salado, Las Flores).
Hoy es ${hoyIso} (${cicloActual.etapa} — foco estacional: ${cicloActual.foco}).
Eje principal de tu lectura: fecha/estación actual, hitos del calendario ganadero/agrícola (entore, parición, tacto, sanidad, siembras próximas) y tareas vencidas o próximas.
REGLA ESTRICTA: NO dispares alertas críticas de "potreros sobrecargados" ni menciones números de potrero específicos como urgencia (la rotación en el mapa puede no estar actualizada en tiempo real).
Datos reales:
- Tareas vencidas: ${contextoCampo.vencidasCount}
- Próximas tareas en Cuaderno: ${tareasPendText}
- Próximos eventos sanitarios/calendario: ${sanidadProxText}
- Última lluvia: ${contextoCampo.ultimaLluvia ? `${contextoCampo.ultimaLluvia.milimetros} mm el ${contextoCampo.ultimaLluvia.fecha}` : 'Sin registros recientes'}
Tono breve, claro y práctico.
Devuelve SOLO un JSON válido con las claves exactas: {"titulo":"1 título corto (máximo 60 caracteres)","detalle":"1 oración clara de contexto según estación y agenda","accion":"1 idea concreta de enfoque para esta semana"}. Sin markdown ni texto extra.`;

      const parsed = await callGeminiJSON({ prompt, model: 'gemini-2.5-flash' });
      if (parsed?.titulo && parsed?.detalle) {
        setSugerenciaIaCustom({
          titulo: String(parsed.titulo),
          detalle: String(parsed.detalle),
          accion: String(parsed.accion || ''),
        });
        return;
      }
      setSugerenciaIaCustom(null);
    } catch {
      setSugerenciaIaCustom(null);
    } finally {
      setLoadingIa(false);
    }
  }

  // Tarjeta 2: Próximas Tareas Importantes & Ejecución
  const tareasResumen = useMemo(() => {
    const all = tareas || [];
    const completadas = all.filter((t) => t.completada || t.estado === 'completada').length;
    const pendientes = all.filter((t) => !t.completada && t.estado !== 'completada');
    const en7Dias = new Date(new Date(`${hoyIso}T12:00:00`).getTime() + 7 * 86400000)
      .toISOString()
      .slice(0, 10);
    const pendientesSemana = pendientes.filter(
      (t) => !t.fecha_limite || t.fecha_limite <= en7Dias
    ).length;

    const prioRank = { Urgente: 0, Alta: 1, Media: 2, Baja: 3 };
    const top4 = [...pendientes]
      .sort((a, b) => {
        const pA = prioRank[a.prioridad] ?? 2;
        const pB = prioRank[b.prioridad] ?? 2;
        if (pA !== pB) return pA - pB;
        return String(a.fecha_limite || '9999-12-31').localeCompare(
          String(b.fecha_limite || '9999-12-31')
        );
      })
      .slice(0, 4);

    return { completadas, pendientesSemana, top4 };
  }, [tareas, hoyIso]);

  async function handleCompleteTask(t) {
    if (!t?.id) return;
    setCompletingId(t.id);
    try {
      const { error } = await supabase
        .from('tareas_campo')
        .update({
          completada: true,
          estado: 'completada',
          fecha_completada: hoyIso,
        })
        .eq('id', t.id);
      if (error) throw error;
      notify?.(`✓ "${t.titulo}" marcada como hecha.`, 'success');
      await onRefresh?.({ silent: true });
    } catch (err) {
      notify?.(`No se pudo completar: ${err.message}`, 'error');
    } finally {
      setCompletingId(null);
    }
  }

  // Tarjeta 3: Hitos de la Temporada & Agenda del Mes (próximos 4 eventos clave)
  const hitosTemporada = useMemo(() => {
    const items = [];
    (eventosSanitarios || [])
      .filter((e) => !e.realizado && !e.completado)
      .forEach((e) => {
        const f = e.fecha_programada || e.fecha;
        if (!f) return;
        items.push({
          id: `san-${e.id}`,
          tipo: 'sanidad',
          titulo: e.nombre_protocolo || e.titulo || e.tipo || 'Evento Sanitario',
          subtitulo: e.rodeo_aplicado || e.categoria_destino || 'Sanidad & Reprod.',
          fecha: String(f).slice(0, 10),
        });
      });

    (laboresSiembras || [])
      .filter(
        (s) =>
          !(s.vigencia === 'Histórica' || s.archivada === true || s.archivado === true) &&
          String(s.estado || '').toLowerCase().includes('planif') &&
          s.fecha
      )
      .forEach((s) => {
        items.push({
          id: `siem-${s.id}`,
          tipo: 'siembra',
          titulo: `Siembra ${s.cultivo_variedad || 'Lote'} (P#${s.potrero_numero})`,
          subtitulo: `${Number(s.ha_sembradas || s.hectareas || 0)} ha planificadas`,
          fecha: String(s.fecha).slice(0, 10),
        });
      });

    return items
      .sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)))
      .slice(0, 4);
  }, [eventosSanitarios, laboresSiembras]);

  const sugerenciaActual = sugerenciaIaCustom || contextoCampo.fallback;

  return (
    <div className="pt-2">
      {/* NIVEL 4: ✨ SUGERENCIA DIARIA AGRONÓMICA-GANADERA (ANCHO COMPLETO, SIN DUPLICADOS) */}
      <div className="bg-gradient-to-b from-emerald-50/40 to-white rounded-2xl border border-slate-200/95 border-t-[3px] border-t-emerald-600 p-5 flex flex-col justify-between space-y-4 shadow-xs">
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-emerald-100">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-8 h-8 rounded-xl bg-emerald-100 text-emerald-800 flex items-center justify-center shrink-0">
                <Sparkles className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <h3 className="text-sm font-extrabold text-slate-950 truncate">
                  Sugerencia Diaria de la IA
                </h3>
                <span className="text-[10px] font-bold text-emerald-800 uppercase tracking-wider">
                  Consultor Agronómico-Ganadero
                </span>
              </div>
            </div>
            <button
              type="button"
              disabled={loadingIa}
              onClick={handleRefreshSugerenciaIa}
              className="px-2.5 py-1 rounded-lg bg-white hover:bg-emerald-50 text-emerald-900 border border-emerald-200 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer transition shrink-0 disabled:opacity-50"
            >
              <RefreshCw className={`w-3 h-3 ${loadingIa ? 'animate-spin' : ''}`} />
              <span>Nueva lectura</span>
            </button>
          </div>

          <div className="space-y-2">
            <div className="text-sm font-black text-slate-950 leading-snug">
              {sugerenciaActual.titulo}
            </div>
            <p className="text-xs text-slate-700 leading-relaxed">
              {sugerenciaActual.detalle}
            </p>
            {sugerenciaActual.accion && (
              <div className="p-2.5 rounded-xl bg-emerald-50/80 border border-emerald-200/70 text-[11px] font-bold text-emerald-950 flex items-start gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 text-emerald-700 shrink-0 mt-0.5" />
                <span>{sugerenciaActual.accion}</span>
              </div>
            )}
          </div>
        </div>

        <div className="pt-2.5 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-500">
          <span>Basado en calendario, agenda y tareas clave</span>
          <button
            type="button"
            onClick={() => onNavigate?.('calendario')}
            className="font-bold text-emerald-700 hover:underline cursor-pointer"
          >
            Ver Calendario →
          </button>
        </div>
      </div>

      {/* Tarjetas 2 y 3 duplicadas removidas para evitar repetición con Nivel 1 y Nivel 3 */}
      {false && (
      <>
      <div className="bg-white rounded-2xl border border-slate-200/95 border-t-[3px] border-t-sky-600 p-5 flex flex-col justify-between space-y-4 shadow-xs">
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-8 h-8 rounded-xl bg-sky-50 text-sky-700 flex items-center justify-center shrink-0">
                <ClipboardList className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <h3 className="text-sm font-extrabold text-slate-950 truncate">
                  Próximas Tareas Importantes
                </h3>
                <span className="text-[11px] font-semibold text-slate-500 tabular-nums">
                  {tareasResumen.completadas} completadas · {tareasResumen.pendientesSemana} pend. esta semana
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onNavigate?.('tareas')}
              className="text-xs font-bold text-sky-700 hover:text-sky-900 inline-flex items-center gap-1 cursor-pointer shrink-0"
            >
              Abrir Cuaderno <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {tareasResumen.top4.length === 0 ? (
            <div className="py-6 text-center text-xs text-slate-500">
              ✓ Sin tareas prioritarias pendientes.
            </div>
          ) : (
            <div className="space-y-2">
              {tareasResumen.top4.map((t) => {
                const isOverdue = Boolean(t.fecha_limite && t.fecha_limite < hoyIso);
                return (
                  <div
                    key={t.id}
                    className="flex items-start justify-between gap-2.5 py-2 border-b border-slate-100 last:border-0"
                  >
                    <button
                      type="button"
                      disabled={completingId === t.id}
                      onClick={() => handleCompleteTask(t)}
                      title="Marcar como hecha"
                      className="mt-0.5 w-5 h-5 rounded-full border-2 border-slate-300 hover:border-emerald-600 hover:bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0 cursor-pointer transition"
                    >
                      {completingId === t.id && <CheckCircle2 className="w-3.5 h-3.5" />}
                    </button>
                    <div
                      onClick={() => onNavigate?.('tareas')}
                      className="min-w-0 flex-1 cursor-pointer"
                    >
                      <div className="text-xs font-bold text-slate-900 leading-snug truncate">
                        {t.titulo}
                      </div>
                      <div className="text-[10.5px] text-slate-500 truncate">
                        {t.responsable || 'Personal de Campo'}
                        {t.potrero_numero ? ` · P#${t.potrero_numero}` : ''}
                      </div>
                    </div>
                    {t.fecha_limite && (
                      <span
                        className={`text-[10px] font-bold px-1.5 py-0.5 rounded shrink-0 tabular-nums ${
                          isOverdue
                            ? 'bg-rose-50 text-rose-700 border border-rose-200'
                            : 'bg-slate-100 text-slate-700'
                        }`}
                      >
                        {formatFechaAR(t.fecha_limite)}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* TARJETA 3: HITOS DE LA TEMPORADA & AGENDA DEL MES */}
      <div className="bg-white rounded-2xl border border-slate-200/95 border-t-[3px] border-t-amber-500 p-5 flex flex-col justify-between space-y-4 shadow-xs">
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-8 h-8 rounded-xl bg-amber-50 text-amber-700 flex items-center justify-center shrink-0">
                <Calendar className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <h3 className="text-sm font-extrabold text-slate-950 truncate">
                  Hitos de la Temporada
                </h3>
                <span className="text-[11px] font-bold text-amber-800 truncate block">
                  {cicloActual.etapa}
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onNavigate?.('calendario')}
              className="text-xs font-bold text-amber-700 hover:text-amber-900 inline-flex items-center gap-1 cursor-pointer shrink-0"
            >
              Abrir Calendario <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {hitosTemporada.length === 0 ? (
            <div className="py-6 text-center text-xs text-slate-500">
              Al día · Sin hitos sanitarios o de siembra pendientes.
            </div>
          ) : (
            <div className="space-y-2">
              {hitosTemporada.map((h) => (
                <div
                  key={h.id}
                  onClick={() =>
                    onNavigate?.(h.tipo === 'siembra' ? 'siembras' : 'calendario', { date: h.fecha })
                  }
                  className="flex items-start justify-between gap-2 py-2 border-b border-slate-100 last:border-0 cursor-pointer hover:bg-slate-50 rounded-lg px-1.5 -mx-1.5 transition"
                >
                  <div className="flex items-start gap-2 min-w-0">
                    {h.tipo === 'siembra' ? (
                      <Sprout className="w-3.5 h-3.5 text-emerald-700 shrink-0 mt-0.5" />
                    ) : (
                      <Syringe className="w-3.5 h-3.5 text-amber-700 shrink-0 mt-0.5" />
                    )}
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-slate-900 leading-snug truncate">
                        {h.titulo}
                      </div>
                      <div className="text-[10.5px] text-slate-500 truncate">{h.subtitulo}</div>
                    </div>
                  </div>
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-amber-50 text-amber-900 border border-amber-200 shrink-0 tabular-nums">
                    {formatDiasRestantes(h.fecha, hoyIso)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
      </>
      )}
    </div>
  );
}
