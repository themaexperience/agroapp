import React, { useState, useMemo, useEffect } from 'react';
import { Sun, Check, Plus, Calendar, ArrowRight, Sprout } from 'lucide-react';
import { supabase } from '../lib/supabase.js';
import { formatFechaAR } from '../utils/dateHelper.js';

const MI_DIA_STORAGE_KEY = 'sanjose_mi_dia_ids';

export function getMiDiaIds() {
  try {
    const raw = localStorage.getItem(MI_DIA_STORAGE_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(arr) ? arr.map(String) : []);
  } catch {
    return new Set();
  }
}

export function toggleMiDiaId(id) {
  const set = getMiDiaIds();
  const key = String(id);
  const added = !set.has(key);
  if (added) set.add(key);
  else set.delete(key);
  try {
    localStorage.setItem(MI_DIA_STORAGE_KEY, JSON.stringify(Array.from(set)));
    window.dispatchEvent(new Event('sanjose-mi-dia-updated'));
  } catch {}
  return added;
}

function buildGCalUrl(title, dateIso, details = '') {
  const raw = String(dateIso || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const ymd = raw.replace(/-/g, '');
  const nextD = new Date(`${raw}T00:00:00Z`);
  nextD.setUTCDate(nextD.getUTCDate() + 1);
  const nextYmd = Number.isNaN(nextD.getTime()) ? ymd : nextD.toISOString().slice(0, 10).replace(/-/g, '');
  return `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(
    title || 'Pendiente Estancia San José'
  )}&dates=${ymd}/${nextYmd}&location=${encodeURIComponent(
    'Estancia San José, Las Flores, Buenos Aires'
  )}&details=${encodeURIComponent(details || 'Mi Día — Estancia San José')}`;
}

export default function MiDiaCard({
  tareas = [],
  eventosSanitarios = [],
  laboresSiembras = [],
  fechaOperacion = '',
  onRefreshAll,
  notify,
}) {
  const hoyIso = fechaOperacion || new Date().toISOString().slice(0, 10);
  const mananaIso = useMemo(() => {
    const d = new Date(`${hoyIso}T00:00:00Z`);
    if (Number.isNaN(d.getTime())) return '';
    d.setUTCDate(d.getUTCDate() + 1);
    return d.toISOString().slice(0, 10);
  }, [hoyIso]);

  const [quickTitle, setQuickTitle] = useState('');
  const [quickHora, setQuickHora] = useState('');
  const [savingQuick, setSavingQuick] = useState(false);
  const [movingCarryover, setMovingCarryover] = useState(false);
  const [showPickerPopover, setShowPickerPopover] = useState(false);
  const [miDiaSet, setMiDiaSet] = useState(() => getMiDiaIds());

  useEffect(() => {
    const sync = () => setMiDiaSet(getMiDiaIds());
    window.addEventListener('sanjose-mi-dia-updated', sync);
    return () => window.removeEventListener('sanjose-mi-dia-updated', sync);
  }, []);

  const { itemsHoy, itemsManana, vencidasAyer, pickerCandidatos } = useMemo(() => {
    const list = [];
    const tomorrow = [];
    const vencidas = [];
    const candidatos = [];

    // 1. Eventos del Calendario
    (eventosSanitarios || []).forEach((ev) => {
      if (ev.realizado || ev.completado) return;
      const f = String(ev.fecha_programada || ev.fecha || '').slice(0, 10);
      const pinKey = `cal-${ev.id}`;
      const isPinned = miDiaSet.has(pinKey);
      const itemObj = {
        uid: pinKey,
        pinKey,
        id: ev.id,
        source: 'calendario',
        title: ev.nombre_protocolo || ev.titulo || ev.tipo || 'Evento Calendario',
        meta: [ev.rodeo_aplicado, ev.dosis_via].filter(Boolean).join(' · '),
        badge: ev.tipo || 'Calendario',
        badgeCls: 'bg-sky-50 text-sky-800 border-sky-200',
        date: f || hoyIso,
        raw: ev,
      };
      if (f === hoyIso || isPinned) {
        list.push(itemObj);
      } else if (f === mananaIso) {
        tomorrow.push(itemObj);
        candidatos.push(itemObj);
      } else if (!f || f > hoyIso) {
        candidatos.push(itemObj);
      }
    });

    // 2. Tareas del Cuaderno
    (tareas || []).forEach((t) => {
      if (t.completada || t.estado === 'completada') return;
      const f = String(t.fecha_limite || '').slice(0, 10);
      const pinKey = String(t.id);
      const isPinned = miDiaSet.has(pinKey);
      const isOverdue = Boolean(f && f < hoyIso);
      const isToday = f === hoyIso;
      if (isOverdue) vencidas.push(t);
      const itemObj = {
        uid: `tar-${t.id}`,
        pinKey,
        id: t.id,
        source: 'tarea',
        title: t.titulo || 'Tarea sin título',
        meta: [t.responsable, isOverdue ? `Vencida (${formatFechaAR(f)})` : ''].filter(Boolean).join(' · '),
        badge: isPinned && !isToday && !isOverdue ? '☀️ En Mi Día' : isOverdue ? 'Vencida' : 'Cuaderno',
        badgeCls: isOverdue
          ? 'bg-rose-50 text-rose-800 border-rose-200'
          : 'bg-amber-50 text-amber-900 border-amber-200',
        date: f || hoyIso,
        raw: t,
      };
      if (isToday || isOverdue || isPinned) {
        list.push(itemObj);
      } else if (f === mananaIso) {
        tomorrow.push(itemObj);
        candidatos.push(itemObj);
      } else {
        candidatos.push(itemObj);
      }
    });

    // 3. Hitos agronómicos del día (siembras/labores programadas para hoy)
    (laboresSiembras || []).forEach((s) => {
      const f = String(s.fecha || '').slice(0, 10);
      if (f === hoyIso) {
        list.push({
          uid: `siem-${s.id}`,
          id: s.id,
          source: 'siembra',
          title: `Siembra / Labor: ${s.cultivo_variedad || 'Cultivo'} (P#${s.potrero_numero || '?'})`,
          meta: `${s.estado || 'Planificada'} · ${s.ha_sembradas || s.hectareas || 0} ha`,
          badge: 'Agronomía',
          badgeCls: 'bg-emerald-50 text-emerald-800 border-emerald-200',
          date: f,
          raw: s,
        });
      }
    });

    candidatos.sort((a, b) => String(a.date || '9999').localeCompare(String(b.date || '9999')));

    return { itemsHoy: list, itemsManana: tomorrow, vencidasAyer: vencidas, pickerCandidatos: candidatos.slice(0, 12) };
  }, [tareas, eventosSanitarios, laboresSiembras, hoyIso, mananaIso, miDiaSet]);

  async function handleAdelantarAHoy(item) {
    try {
      if (item.source === 'tarea') {
        await supabase.from('tareas_campo').update({ fecha_limite: hoyIso }).eq('id', item.id);
      } else if (item.source === 'calendario') {
        await supabase.from('eventos_sanitarios').update({ fecha_programada: hoyIso }).eq('id', item.id);
      }
      if (item.pinKey && !miDiaSet.has(item.pinKey)) {
        toggleMiDiaId(item.pinKey);
      }
      notify?.(`"${item.title}" adelantado a ☀️ Mi Día (Hoy).`, 'success');
      await onRefreshAll?.();
    } catch (err) {
      notify?.(`No se pudo adelantar: ${err.message}`, 'error');
    }
  }

  async function handleQuickAdd(e) {
    e.preventDefault();
    const title = quickTitle.trim();
    if (!title || savingQuick) return;
    setSavingQuick(true);
    try {
      const fullTitle = quickHora.trim() ? `[${quickHora.trim()}] ${title}` : title;
      const { error } = await supabase.from('tareas_campo').insert({
        titulo: fullTitle,
        fecha_limite: hoyIso,
        prioridad: 'Alta',
        responsable: 'Administración',
        completada: false,
        estado: 'pendiente',
      });
      if (error) throw error;
      setQuickTitle('');
      setQuickHora('');
      notify?.('Agregado a Mi Día.', 'success');
      await onRefreshAll?.();
    } catch (err) {
      notify?.(`No se pudo agregar: ${err.message}`, 'error');
    } finally {
      setSavingQuick(false);
    }
  }

  async function handleCompleteItem(item) {
    try {
      if (item.source === 'tarea') {
        await supabase
          .from('tareas_campo')
          .update({ completada: true, estado: 'completada' })
          .eq('id', item.id);
        if (miDiaSet.has(String(item.id))) toggleMiDiaId(item.id);
      } else if (item.source === 'calendario') {
        await supabase
          .from('eventos_sanitarios')
          .update({ realizado: true })
          .eq('id', item.id);
      } else {
        return;
      }
      notify?.(`Completado: "${item.title}"`, 'success');
      await onRefreshAll?.();
    } catch (err) {
      notify?.(`Error al completar: ${err.message}`, 'error');
    }
  }

  async function handleMoveCarryoverToToday() {
    if (vencidasAyer.length === 0 || movingCarryover) return;
    setMovingCarryover(true);
    try {
      const ids = vencidasAyer.map((t) => t.id);
      const { error } = await supabase
        .from('tareas_campo')
        .update({ fecha_limite: hoyIso })
        .in('id', ids);
      if (error) throw error;
      notify?.(`Se movieron ${ids.length} pendientes vencidos a hoy (${formatFechaAR(hoyIso)}).`, 'success');
      await onRefreshAll?.();
    } catch (err) {
      notify?.(`Error moviendo pendientes: ${err.message}`, 'error');
    } finally {
      setMovingCarryover(false);
    }
  }

  return (
    <div className="bg-white rounded-2xl border border-slate-200/95 border-t-[3px] border-t-amber-500 shadow-[0_2px_12px_-3px_rgba(15,23,42,0.08)] p-4 sm:p-5 space-y-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-xl bg-amber-50 border border-amber-200 text-amber-600 flex items-center justify-center shrink-0">
            <Sun className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-sm font-black text-slate-950">
              ☀️ Mi Día — {formatFechaAR(hoyIso)}
            </h2>
            <p className="text-[11px] text-slate-500">
              Agenda consolidada de hoy (Calendario + Cuaderno + Siembras) · {itemsHoy.length} en foco
            </p>
          </div>
        </div>

        {vencidasAyer.length > 0 && (
          <button
            type="button"
            disabled={movingCarryover}
            onClick={handleMoveCarryoverToToday}
            className="px-3 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer transition disabled:opacity-50"
          >
            <ArrowRight className="w-3.5 h-3.5" />
            <span>Mover {vencidasAyer.length} pendientes de ayer a hoy</span>
          </button>
        )}
      </div>

      {/* Input de captura rápida + selector desde Agenda / Cuaderno */}
      <form onSubmit={handleQuickAdd} className="flex flex-wrap sm:flex-nowrap items-center gap-2 relative">
        <input
          type="text"
          value={quickTitle}
          onChange={(e) => setQuickTitle(e.target.value)}
          placeholder="+ Agregar pendiente rápido a Mi Día..."
          className="flex-1 min-w-[200px] px-3 py-2 rounded-xl border border-slate-300 bg-slate-50 focus:bg-white text-xs text-slate-900 focus:outline-none focus:border-emerald-600"
        />
        <input
          type="text"
          value={quickHora}
          onChange={(e) => setQuickHora(e.target.value)}
          placeholder="Hora (ej. 09:00)"
          className="w-28 px-2.5 py-2 rounded-xl border border-slate-300 bg-slate-50 focus:bg-white text-xs text-slate-900 focus:outline-none focus:border-emerald-600"
        />
        <button
          type="submit"
          disabled={savingQuick || !quickTitle.trim()}
          className="px-3.5 py-2 rounded-xl bg-emerald-800 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer transition shrink-0"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Sumar</span>
        </button>
        <div className="relative shrink-0">
          <button
            type="button"
            onClick={() => setShowPickerPopover((v) => !v)}
            className="px-3 py-2 rounded-xl bg-slate-100 hover:bg-amber-50 text-slate-800 hover:text-amber-900 border border-slate-200 text-xs font-bold cursor-pointer transition"
          >
            + Sumar desde Agenda / Cuaderno
          </button>
          {showPickerPopover && (
            <div className="absolute right-0 top-full mt-2 w-80 max-w-[90vw] z-40 bg-white border border-slate-200 rounded-2xl shadow-xl p-3 space-y-2">
              <div className="flex items-center justify-between text-[11px] font-black text-slate-800 border-b border-slate-100 pb-1.5">
                <span>Próximos eventos y tareas</span>
                <button
                  type="button"
                  onClick={() => setShowPickerPopover(false)}
                  className="text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  ×
                </button>
              </div>
              {pickerCandidatos.length === 0 ? (
                <div className="text-[11px] text-slate-500 py-2 text-center">
                  No hay otros pendientes próximos para sumar.
                </div>
              ) : (
                <div className="max-h-56 overflow-y-auto divide-y divide-slate-100">
                  {pickerCandidatos.map((cand) => (
                    <button
                      key={cand.uid}
                      type="button"
                      onClick={() => {
                        toggleMiDiaId(cand.pinKey);
                        notify?.(`"${cand.title}" sumado a ☀️ Mi Día.`, 'success');
                        setShowPickerPopover(false);
                      }}
                      className="w-full text-left py-2 px-1.5 hover:bg-amber-50/70 rounded-lg transition flex items-center justify-between gap-2 cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="text-[11px] font-bold text-slate-900 truncate">{cand.title}</div>
                        <div className="text-[10px] text-slate-500">
                          {cand.badge} · {cand.date ? formatFechaAR(cand.date) : 'Sin fecha'}
                        </div>
                      </div>
                      <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 text-[10px] font-bold shrink-0">
                        + Hoy
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </form>

      {/* Lista de acción limpia */}
      {itemsHoy.length === 0 ? (
        <div className="py-4 px-3 rounded-xl bg-slate-50 border border-dashed border-slate-200 text-center text-xs text-slate-500">
          🎉 Todo al día para hoy. Usá la barra de arriba para sumar un pendiente rápido o marcá tareas desde el Cuaderno.
        </div>
      ) : (
        <div className="divide-y divide-slate-100">
          {itemsHoy.map((item) => (
            <div
              key={item.uid}
              className="py-2 flex items-center justify-between gap-3 hover:bg-slate-50/70 px-1.5 rounded-lg transition"
            >
              <div className="flex items-start gap-2.5 min-w-0 flex-1">
                {item.source === 'siembra' ? (
                  <div className="mt-0.5 w-5 h-5 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
                    <Sprout className="w-3 h-3" />
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => handleCompleteItem(item)}
                    title="Marcar como completado"
                    className="mt-0.5 w-5 h-5 rounded-full border-2 border-slate-300 hover:border-emerald-600 hover:bg-emerald-50 flex items-center justify-center text-transparent hover:text-emerald-700 transition cursor-pointer shrink-0"
                  >
                    <Check className="w-3 h-3" />
                  </button>
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-xs font-bold text-slate-900">{item.title}</span>
                    <span className={`px-1.5 py-0.2 rounded border text-[9.5px] font-extrabold ${item.badgeCls}`}>
                      {item.badge}
                    </span>
                  </div>
                  {item.meta && (
                    <div className="text-[11px] text-slate-500 truncate">{item.meta}</div>
                  )}
                </div>
              </div>

              <a
                href={buildGCalUrl(item.title, item.date, item.meta)}
                target="_blank"
                rel="noopener noreferrer"
                className="px-2 py-1 rounded-lg bg-slate-100 hover:bg-sky-50 text-slate-600 hover:text-sky-800 border border-slate-200 text-[10px] font-bold inline-flex items-center gap-1 shrink-0 transition"
                title="Abrir en Google Calendar"
              >
                <Calendar className="w-3 h-3" />
                <span className="hidden sm:inline">Google Calendar</span>
              </a>
            </div>
          ))}
        </div>
      )}

      {/* Apartado 📅 Para Mañana */}
      {itemsManana.length > 0 && (
        <div className="pt-3 border-t border-slate-200/80 space-y-2">
          <div className="flex items-center justify-between text-[11px] font-extrabold text-slate-600 uppercase tracking-wider">
            <span>📅 Para Mañana ({formatFechaAR(mananaIso)})</span>
            <span>{itemsManana.length} {itemsManana.length === 1 ? 'ítem' : 'ítems'}</span>
          </div>
          <div className="space-y-1.5">
            {itemsManana.map((item) => (
              <div
                key={item.uid}
                className="py-1.5 px-2.5 rounded-xl bg-slate-50 border border-slate-200/80 flex items-center justify-between gap-2"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-xs font-bold text-slate-800 truncate">{item.title}</span>
                    <span className={`px-1.5 py-0.2 rounded border text-[9.5px] font-bold ${item.badgeCls}`}>
                      {item.badge}
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => handleAdelantarAHoy(item)}
                  className="px-2.5 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 text-[10px] font-bold cursor-pointer transition shrink-0"
                >
                  ☀️ Adelantar a Hoy
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
