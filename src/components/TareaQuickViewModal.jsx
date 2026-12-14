import React, { useState, useEffect } from 'react';
import {
  X,
  CheckCircle2,
  Calendar,
  Clock,
  MapPin,
  Wrench,
  User,
  Edit3,
  Save,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import { confirmAction } from './ConfirmDialog';
import {
  formatFechaAR,
  getLocalTodayIso,
  buildGoogleCalendarUrl,
  TIPOS_REGISTRO_CUADERNO,
  DURACIONES_TAREA,
  parseTareaMeta,
  encodeTareaObservaciones,
  getDecisionAgingStatus,
} from '../utils/dateHelper';

const CATEGORIAS_DEFAULT = [
  'Aguadas',
  'Alambrados',
  'Hacienda',
  'Caminos',
  'Maquinaria',
  'Pasturas / Siembra',
  'General',
];

const PRIORIDADES_DEFAULT = ['Urgente', 'Alta', 'Media', 'Baja'];

function addDaysIso(baseIso, days) {
  const clean = baseIso && /^\d{4}-\d{2}-\d{2}$/.test(String(baseIso).slice(0, 10))
    ? String(baseIso).slice(0, 10)
    : getLocalTodayIso();
  const d = new Date(`${clean}T12:00:00`);
  d.setDate(d.getDate() + days);
  const offset = d.getTimezoneOffset() * 60000;
  return new Date(d.getTime() - offset).toISOString().slice(0, 10);
}

export default function TareaQuickViewModal({
  tarea,
  potreros = [],
  fechaOperacion,
  onClose,
  onRefresh,
  notify,
}) {
  const [mode, setMode] = useState('read'); // 'read' | 'edit'
  const [showAplazar, setShowAplazar] = useState(false);
  const [customDate, setCustomDate] = useState('');
  const [saving, setSaving] = useState(false);
  const [localTarea, setLocalTarea] = useState(tarea);

  useEffect(() => {
    setLocalTarea(tarea);
    setMode('read');
    setShowAplazar(false);
    setCustomDate(tarea?.fecha_limite || fechaOperacion || getLocalTodayIso());
  }, [tarea, fechaOperacion]);

  const meta = parseTareaMeta(localTarea || {});
  const [editForm, setEditForm] = useState({
    titulo: '',
    tipo_registro: 'Campo & Mantenimiento',
    ambito_ejecucion: 'Empleados',
    duracion_estimada: '',
    categoria: 'General',
    potrero_numero: '',
    infraestructura_nombre: '',
    prioridad: 'Media',
    fecha_limite: '',
    plazo_compra: '',
    responsable: '',
    observaciones: '',
    agendar_calendario: true,
  });

  useEffect(() => {
    if (!localTarea) return;
    const m = parseTareaMeta(localTarea);
    setEditForm({
      titulo: localTarea.titulo || '',
      tipo_registro: m.tipo_registro,
      ambito_ejecucion: m.ambito_ejecucion,
      duracion_estimada: m.duracion_estimada || '',
      categoria: localTarea.categoria || 'General',
      potrero_numero: localTarea.potrero_numero != null ? String(localTarea.potrero_numero) : '',
      infraestructura_nombre: localTarea.infraestructura_nombre || '',
      prioridad: localTarea.prioridad || 'Media',
      fecha_limite: localTarea.fecha_limite || '',
      plazo_compra: m.plazo_compra || '',
      responsable: localTarea.responsable || '',
      observaciones: m.observacionesLimpias || '',
      agendar_calendario: m.agendar_calendario,
    });
  }, [localTarea]);

  if (!localTarea) return null;

  const isCompletada =
    Boolean(localTarea.completada) ||
    localTarea.estado === 'completada' ||
    localTarea.estado === 'Completada';
  const hoyIso = fechaOperacion || getLocalTodayIso();
  const esVencida = !isCompletada && localTarea.fecha_limite && localTarea.fecha_limite < hoyIso;
  const aging =
    !isCompletada && meta.tipo_registro === 'Gestión & Decisiones' && localTarea.fecha_limite
      ? getDecisionAgingStatus(localTarea.fecha_limite, hoyIso)
      : null;
  const potreroObj = (potreros || []).find(
    (p) => Number(p.numero) === Number(localTarea.potrero_numero)
  );

  async function handleCompletar() {
    setSaving(true);
    try {
      const nextComp = !isCompletada;
      const patch = {
        completada: nextComp,
        estado: nextComp ? 'completada' : 'pendiente',
        fecha_completada: nextComp ? hoyIso : null,
      };
      const { error } = await supabase
        .from('tareas_campo')
        .update(patch)
        .eq('id', localTarea.id);
      if (error) throw error;
      notify?.(
        nextComp
          ? `✓ "${localTarea.titulo}" marcada como completada.`
          : `"${localTarea.titulo}" reabierta como pendiente.`,
        'success'
      );
      await onRefresh?.({ silent: true });
      onClose?.();
    } catch (err) {
      notify?.(`Error actualizando estado: ${err.message}`, 'error');
    } finally {
      setSaving(false);
    }
  }

  async function handleAplazarFecha(nuevaFechaIso) {
    if (!nuevaFechaIso) return;
    setSaving(true);
    try {
      const { error } = await supabase
        .from('tareas_campo')
        .update({ fecha_limite: nuevaFechaIso })
        .eq('id', localTarea.id);
      if (error) throw error;
      const updated = { ...localTarea, fecha_limite: nuevaFechaIso };
      setLocalTarea(updated);
      setShowAplazar(false);
      notify?.(`✓ Fecha aplazada al ${formatFechaAR(nuevaFechaIso)}.`, 'success');
      await onRefresh?.({ silent: true });
    } catch (err) {
      notify?.(`Error aplazando fecha: ${err.message}`, 'error');
    } finally {
      setSaving(false);
    }
  }

  async function handleQuickReclassifyTipo(nuevoTipo) {
    if (!nuevoTipo || nuevoTipo === meta.tipo_registro) return;
    setSaving(true);
    try {
      const obsCodificadas = encodeTareaObservaciones(meta.observacionesLimpias, {
        tipo_registro: nuevoTipo,
        agendar_calendario:
          nuevoTipo !== 'Lista de Compras' && nuevoTipo !== 'Consultas & Notas'
            ? true
            : meta.agendar_calendario,
        plazo_compra: nuevoTipo === 'Lista de Compras' ? meta.plazo_compra : '',
        ambito_ejecucion:
          nuevoTipo === 'Campo & Mantenimiento' ? 'Empleados' : meta.ambito_ejecucion,
        duracion_estimada: meta.duracion_estimada,
      });
      const { error } = await supabase
        .from('tareas_campo')
        .update({ observaciones: obsCodificadas })
        .eq('id', localTarea.id);
      if (error) throw error;
      setLocalTarea({ ...localTarea, observaciones: obsCodificadas });
      notify?.(`✓ Reclasificada a "${nuevoTipo}".`, 'success');
      await onRefresh?.({ silent: true });
    } catch (err) {
      notify?.(`Error reclasificando registro: ${err.message}`, 'error');
    } finally {
      setSaving(false);
    }
  }

  async function handleGuardarEdicion(e) {
    e.preventDefault();
    if (!editForm.titulo.trim()) {
      notify?.('El título no puede estar vacío.', 'error');
      return;
    }
    setSaving(true);
    try {
      const obsCodificadas = encodeTareaObservaciones(editForm.observaciones, {
        tipo_registro: editForm.tipo_registro,
        agendar_calendario: Boolean(editForm.agendar_calendario),
        plazo_compra: editForm.tipo_registro === 'Lista de Compras' ? editForm.plazo_compra : '',
        ambito_ejecucion: editForm.ambito_ejecucion,
        duracion_estimada: editForm.duracion_estimada,
      });
      const payload = {
        titulo: editForm.titulo.trim(),
        categoria: editForm.categoria || 'General',
        potrero_numero: editForm.potrero_numero ? parseInt(editForm.potrero_numero, 10) : null,
        infraestructura_nombre: editForm.infraestructura_nombre.trim() || null,
        prioridad: editForm.prioridad || 'Media',
        fecha_limite: editForm.fecha_limite || null,
        responsable: editForm.responsable.trim() || null,
        observaciones: obsCodificadas || null,
      };
      const { error } = await supabase
        .from('tareas_campo')
        .update(payload)
        .eq('id', localTarea.id);
      if (error) throw error;
      setLocalTarea({ ...localTarea, ...payload });
      setMode('read');
      notify?.(`✓ "${payload.titulo}" actualizada.`, 'success');
      await onRefresh?.({ silent: true });
    } catch (err) {
      notify?.(`Error guardando cambios: ${err.message}`, 'error');
    } finally {
      setSaving(false);
    }
  }

  const gcalUrl = buildGoogleCalendarUrl({
    title: `San José: ${localTarea.titulo}`,
    fecha: localTarea.fecha_limite || hoyIso,
    details: [
      meta.tipo_registro,
      meta.ambito_ejecucion,
      localTarea.responsable ? `Resp: ${localTarea.responsable}` : '',
      meta.observacionesLimpias,
    ]
      .filter(Boolean)
      .join(' · '),
  });

  return (
    <div className="fixed inset-0 z-[1300] bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl w-full max-w-xl max-h-[90vh] flex flex-col shadow-2xl border border-slate-200 overflow-hidden animate-in zoom-in-95 duration-150">
        {/* Header */}
        <div className="px-5 py-4 bg-slate-900 text-white flex items-start justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 flex-wrap mb-1">
              {mode === 'read' ? (
                <select
                  value={meta.tipo_registro}
                  disabled={saving}
                  onChange={(e) => handleQuickReclassifyTipo(e.target.value)}
                  title="Cambiar Tipo de Registro rápidamente"
                  className="px-2 py-0.5 rounded-md text-[10px] font-black bg-indigo-500/35 text-indigo-50 border border-indigo-400/50 focus:outline-none cursor-pointer"
                >
                  {TIPOS_REGISTRO_CUADERNO.map((tr) => (
                    <option key={tr} value={tr} className="bg-slate-900 text-white">
                      {tr}
                    </option>
                  ))}
                </select>
              ) : (
                <span className="px-2 py-0.5 rounded-md text-[10px] font-black bg-indigo-500/30 text-indigo-100 border border-indigo-400/40">
                  {meta.tipo_registro}
                </span>
              )}
              <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-white/15 text-slate-100">
                {meta.ambito_ejecucion === 'Administración' ? '👔 Administración' : '🚜 Empleados'}
              </span>
              <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-emerald-500/25 text-emerald-200">
                {mode === 'edit' ? 'Modo Edición' : 'Ficha de Lectura'}
              </span>
            </div>
            <h3 className="text-base font-black tracking-tight text-white leading-snug">
              {localTarea.titulo}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-slate-300 hover:text-white transition cursor-pointer shrink-0"
            title="Cerrar ficha"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        {mode === 'read' ? (
          <div className="p-5 overflow-y-auto space-y-4 flex-1">
            {/* Badges principales */}
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`px-2.5 py-1 rounded-lg text-xs font-black border ${
                  isCompletada
                    ? 'bg-emerald-100 text-emerald-900 border-emerald-300'
                    : localTarea.estado === 'en_curso'
                    ? 'bg-blue-100 text-blue-900 border-blue-300'
                    : 'bg-slate-100 text-slate-700 border-slate-200'
                }`}
              >
                {isCompletada ? '✅ Completada' : localTarea.estado === 'en_curso' ? '🚧 En Curso' : '⏳ Pendiente'}
              </span>

              <span className="px-2.5 py-1 rounded-lg text-xs font-extrabold bg-slate-100 text-slate-800 border border-slate-200">
                {localTarea.categoria || 'General'}
              </span>

              <span
                className={`px-2.5 py-1 rounded-lg text-xs font-black border ${
                  localTarea.prioridad === 'Urgente'
                    ? 'bg-rose-100 text-rose-900 border-rose-300'
                    : localTarea.prioridad === 'Alta'
                    ? 'bg-amber-100 text-amber-900 border-amber-300'
                    : 'bg-sky-50 text-sky-900 border-sky-200'
                }`}
              >
                Prioridad: {localTarea.prioridad || 'Media'}
              </span>

              {aging && (
                <span
                  className={`px-2.5 py-1 rounded-lg text-xs font-black border ${
                    aging.level === 'critica'
                      ? 'bg-red-600 text-white border-red-700 animate-pulse'
                      : aging.level === 'proxima'
                      ? 'bg-amber-100 text-amber-900 border-amber-300'
                      : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                  }`}
                >
                  {aging.label}
                </span>
              )}
            </div>

            {/* Grilla de metadatos clave */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-slate-50 rounded-xl p-3.5 border border-slate-200/80 text-xs">
              <div className="flex items-center gap-2">
                <Calendar className={`w-4 h-4 shrink-0 ${esVencida ? 'text-rose-600' : 'text-slate-500'}`} />
                <div>
                  <span className="block text-[10px] font-bold uppercase text-slate-400">Fecha Límite</span>
                  <span className={`font-black ${esVencida ? 'text-rose-700' : 'text-slate-900'}`}>
                    {localTarea.fecha_limite ? formatFechaAR(localTarea.fecha_limite) : 'Sin fecha límite'}
                    {esVencida ? ' (Vencida)' : ''}
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <User className="w-4 h-4 text-slate-500 shrink-0" />
                <div>
                  <span className="block text-[10px] font-bold uppercase text-slate-400">Responsable</span>
                  <span className="font-bold text-slate-900">
                    {localTarea.responsable || 'Sin asignar'}
                  </span>
                </div>
              </div>

              {(localTarea.potrero_numero != null || localTarea.infraestructura_nombre) && (
                <div className="flex items-center gap-2">
                  <MapPin className="w-4 h-4 text-emerald-700 shrink-0" />
                  <div>
                    <span className="block text-[10px] font-bold uppercase text-slate-400">Ubicación / Potrero</span>
                    <span className="font-bold text-slate-900">
                      {localTarea.potrero_numero != null
                        ? `Potrero #${localTarea.potrero_numero}${potreroObj ? ` (${potreroObj.nombre})` : ''}`
                        : ''}
                      {localTarea.potrero_numero != null && localTarea.infraestructura_nombre ? ' · ' : ''}
                      {localTarea.infraestructura_nombre || ''}
                    </span>
                  </div>
                </div>
              )}

              {(meta.duracion_estimada || meta.plazo_compra) && (
                <div className="flex items-center gap-2">
                  <Clock className="w-4 h-4 text-sky-600 shrink-0" />
                  <div>
                    <span className="block text-[10px] font-bold uppercase text-slate-400">
                      {meta.plazo_compra ? 'Plazo / Horizonte' : 'Duración Estimada'}
                    </span>
                    <span className="font-bold text-slate-900">
                      {meta.plazo_compra || meta.duracion_estimada}
                    </span>
                  </div>
                </div>
              )}
            </div>

            {/* Instrucciones y notas completas */}
            <div className="space-y-1.5">
              <span className="text-[11px] font-black uppercase tracking-wider text-slate-500">
                Instrucciones / Notas
              </span>
              <div className="p-3.5 rounded-xl bg-white border border-slate-200 text-xs sm:text-sm text-slate-800 leading-relaxed whitespace-pre-wrap">
                {meta.observacionesLimpias || (
                  <span className="text-slate-400 italic">Sin instrucciones adicionales registradas.</span>
                )}
              </div>
            </div>

            {/* Barra desplegable de Aplazar (1 clic) */}
            {showAplazar && (
              <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-300 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-black text-amber-950">
                    ⏱ Aplazar fecha límite sin abrir edición completa:
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowAplazar(false)}
                    className="text-amber-700 hover:text-amber-950 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => handleAplazarFecha(addDaysIso(localTarea.fecha_limite || hoyIso, 3))}
                    className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-black transition cursor-pointer disabled:opacity-50"
                  >
                    +3 días ({formatFechaAR(addDaysIso(localTarea.fecha_limite || hoyIso, 3))})
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => handleAplazarFecha(addDaysIso(localTarea.fecha_limite || hoyIso, 7))}
                    className="px-3 py-1.5 rounded-lg bg-amber-700 hover:bg-amber-800 text-white text-xs font-black transition cursor-pointer disabled:opacity-50"
                  >
                    +7 días ({formatFechaAR(addDaysIso(localTarea.fecha_limite || hoyIso, 7))})
                  </button>
                  <div className="flex items-center gap-1.5 ml-auto">
                    <input
                      type="date"
                      value={customDate}
                      onChange={(e) => setCustomDate(e.target.value)}
                      className="px-2 py-1 rounded-lg border border-amber-300 bg-white text-xs font-bold text-slate-900"
                    />
                    <button
                      type="button"
                      disabled={saving || !customDate}
                      onClick={() => handleAplazarFecha(customDate)}
                      className="px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                    >
                      Aplicar
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        ) : (
          /* MODO EDICIÓN IN-PLACE */
          <form onSubmit={handleGuardarEdicion} className="p-5 overflow-y-auto space-y-3.5 flex-1 text-xs">
            <div>
              <label className="block text-[11px] font-bold text-slate-700 mb-1">Título *</label>
              <input
                type="text"
                required
                value={editForm.titulo}
                onChange={(e) => setEditForm({ ...editForm, titulo: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 font-bold text-slate-900"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">Tipo de Registro</label>
                <select
                  value={editForm.tipo_registro}
                  onChange={(e) => setEditForm({ ...editForm, tipo_registro: e.target.value })}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white font-semibold"
                >
                  {TIPOS_REGISTRO_CUADERNO.map((t) => (
                    <option key={t} value={t}>{t}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">Ámbito</label>
                <select
                  value={editForm.ambito_ejecucion}
                  onChange={(e) => setEditForm({ ...editForm, ambito_ejecucion: e.target.value })}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white font-semibold"
                >
                  <option value="Administración">👔 Administración / Propia</option>
                  <option value="Empleados">🚜 Empleados / Campo</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">Categoría</label>
                <select
                  value={editForm.categoria}
                  onChange={(e) => setEditForm({ ...editForm, categoria: e.target.value })}
                  className="w-full px-2 py-2 rounded-lg border border-slate-300 bg-white"
                >
                  {CATEGORIAS_DEFAULT.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">Prioridad</label>
                <select
                  value={editForm.prioridad}
                  onChange={(e) => setEditForm({ ...editForm, prioridad: e.target.value })}
                  className="w-full px-2 py-2 rounded-lg border border-slate-300 bg-white font-semibold"
                >
                  {PRIORIDADES_DEFAULT.map((p) => (
                    <option key={p} value={p}>{p}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">Duración</label>
                <select
                  value={editForm.duracion_estimada}
                  onChange={(e) => setEditForm({ ...editForm, duracion_estimada: e.target.value })}
                  className="w-full px-2 py-2 rounded-lg border border-slate-300 bg-white"
                >
                  <option value="">Sin definir</option>
                  {DURACIONES_TAREA.filter(Boolean).map((d) => (
                    <option key={d} value={d}>{d}</option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">Fecha Límite</label>
                <input
                  type="date"
                  value={editForm.fecha_limite}
                  onChange={(e) => setEditForm({ ...editForm, fecha_limite: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">Responsable</label>
                <input
                  type="text"
                  value={editForm.responsable}
                  onChange={(e) => setEditForm({ ...editForm, responsable: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">Potrero</label>
                <select
                  value={editForm.potrero_numero}
                  onChange={(e) => setEditForm({ ...editForm, potrero_numero: e.target.value })}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white"
                >
                  <option value="">General / Sin lote</option>
                  {(potreros || []).map((p) => (
                    <option key={p.id || p.numero} value={p.numero}>
                      Potrero #{p.numero} ({p.nombre})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">Infraestructura</label>
                <input
                  type="text"
                  value={editForm.infraestructura_nombre}
                  onChange={(e) => setEditForm({ ...editForm, infraestructura_nombre: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-700 mb-1">Instrucciones / Notas</label>
              <textarea
                rows={3}
                value={editForm.observaciones}
                onChange={(e) => setEditForm({ ...editForm, observaciones: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 resize-none"
              />
            </div>

            <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(editForm.agendar_calendario)}
                onChange={(e) => setEditForm({ ...editForm, agendar_calendario: e.target.checked })}
                className="rounded border-slate-300 text-emerald-700"
              />
              <span>📅 Agendar en Calendario del Campo</span>
            </label>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setMode('read')}
                className="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs cursor-pointer"
              >
                Volver a Ficha
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 rounded-xl bg-emerald-800 hover:bg-emerald-900 text-white font-black text-xs inline-flex items-center gap-1.5 shadow-xs cursor-pointer disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{saving ? 'Guardando...' : 'Guardar Cambios'}</span>
              </button>
            </div>
          </form>
        )}

        {/* Footer de Acciones Directas (Solo en Modo Lectura) */}
        {mode === 'read' && (
          <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={saving}
                onClick={handleCompletar}
                className={`px-3.5 py-2 rounded-xl text-xs font-black inline-flex items-center gap-1.5 shadow-xs transition cursor-pointer disabled:opacity-50 ${
                  isCompletada
                    ? 'bg-slate-700 hover:bg-slate-800 text-white'
                    : 'bg-emerald-700 hover:bg-emerald-800 text-white'
                }`}
              >
                {isCompletada ? <RotateCcw className="w-3.5 h-3.5" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                <span>{isCompletada ? 'Reabrir' : 'Completar'}</span>
              </button>

              <button
                type="button"
                disabled={saving}
                onClick={() => setShowAplazar((v) => !v)}
                className="px-3 py-2 rounded-xl bg-amber-100 hover:bg-amber-200 text-amber-950 border border-amber-300 text-xs font-black inline-flex items-center gap-1.5 transition cursor-pointer"
              >
                <Clock className="w-3.5 h-3.5" />
                <span>Aplazar</span>
              </button>

              <a
                href={gcalUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="px-3 py-2 rounded-xl bg-sky-50 hover:bg-sky-100 text-sky-900 border border-sky-200 text-xs font-bold inline-flex items-center gap-1 transition"
              >
                📅 + Google Calendar
              </a>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setShowAplazar(false);
                  setMode('edit');
                }}
                className="px-3.5 py-2 rounded-xl bg-white hover:bg-slate-100 text-slate-800 border border-slate-300 text-xs font-black inline-flex items-center gap-1.5 transition cursor-pointer"
              >
                <Edit3 className="w-3.5 h-3.5" />
                <span>Editar</span>
              </button>
              <button
                type="button"
                title="Eliminar"
                aria-label="Eliminar"
                onClick={async () => {
                  const ok = await confirmAction({
                    title: `¿Eliminar "${tarea.titulo || 'esta tarea'}"?`,
                    description: 'Se eliminará definitivamente del Cuaderno de Campo y del Calendario.',
                    confirmText: 'Sí, eliminar',
                    variant: 'danger',
                  });
                  if (!ok) return;
                  try {
                    const rawId = tarea.id;
                    const cleanId =
                      typeof rawId === 'string'
                        ? rawId.replace(/^(tarea-|tar-|evento-|ev-|sanidad-|san-)/i, '')
                        : rawId;
                    const finalId = /^\d+$/.test(String(cleanId)) ? Number(cleanId) : cleanId;
                    const { data: delRows, error } = await supabase
                      .from('tareas_campo')
                      .delete()
                      .eq('id', finalId)
                      .select('id');
                    if (error) throw error;
                    if (!delRows || delRows.length === 0) {
                      notify?.('No se pudo eliminar la tarea (0 filas afectadas).', 'error');
                      return;
                    }
                    // Limpiar posible espejo en eventos_sanitarios
                    if (tarea.titulo && tarea.fecha_limite) {
                      try {
                        await supabase
                          .from('eventos_sanitarios')
                          .delete()
                          .eq('nombre_protocolo', tarea.titulo)
                          .eq('fecha_programada', String(tarea.fecha_limite).slice(0, 10));
                      } catch {}
                    }
                    notify?.('Tarea eliminada definitivamente.', 'success');
                    onClose?.();
                    await onRefresh?.();
                  } catch (err) {
                    notify?.(`Error al eliminar: ${err.message}`, 'error');
                  }
                }}
                className="w-10 h-10 flex items-center justify-center rounded-xl border border-red-200 text-red-600 hover:bg-red-50 transition cursor-pointer shrink-0"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
