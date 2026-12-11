import React, { useState, useMemo, useEffect } from 'react';
import { X, FileDown, Printer } from 'lucide-react';
import { formatFechaAR, getLocalTodayIso, parseTareaMeta, cleanTaskDescription } from '../utils/dateHelper';
import { exportarHojaTareasEcoPDF } from '../utils/pdfTheme';

const AMBITO_OPTS = [
  { id: 'Empleados', label: 'Solo Empleados / Campo' },
  { id: 'Administración', label: 'Solo Administración' },
  { id: 'TODOS', label: 'Todos' },
];

const HORIZONTE_OPTS = [
  { id: 'SEMANA', label: 'Pendientes y En Curso (Esta semana / Vencidas)' },
  { id: 'PENDIENTES', label: 'Todas las Pendientes' },
  { id: 'CON_COMPLETADAS', label: 'Incluir Completadas recientes' },
];

const PRIORIDAD_RANK = { Urgente: 0, Alta: 1, Media: 2, Baja: 3 };

function getEstado(t) {
  if (t?.completada || t?.estado === 'completada' || t?.estado === 'Completada') return 'completada';
  if (t?.estado === 'en_curso' || t?.estado === 'En Curso') return 'en_curso';
  return 'pendiente';
}

function addDaysIso(iso, days) {
  const d = new Date(`${iso}T12:00:00`);
  d.setDate(d.getDate() + days);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${dd}`;
}

const norm = (s) =>
  String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();

export default function HojaTareasPdfModal({ open, tareas = [], fechaOperacion, onClose, notify }) {
  const [ambito, setAmbito] = useState('Empleados');
  const [horizonte, setHorizonte] = useState('SEMANA');
  const [responsable, setResponsable] = useState('TODOS');
  const [blankRows, setBlankRows] = useState(4);
  const [excluded, setExcluded] = useState(() => new Set());
  const [generating, setGenerating] = useState(false);

  useEffect(() => {
    if (open) setExcluded(new Set());
  }, [open]);

  const hoyIso = fechaOperacion || getLocalTodayIso();

  const responsables = useMemo(() => {
    const map = new Map();
    (tareas || []).forEach((t) => {
      const r = cleanTaskDescription(t.responsable);
      if (r && !map.has(norm(r))) map.set(norm(r), r);
    });
    return Array.from(map.values()).sort((a, b) => a.localeCompare(b, 'es'));
  }, [tareas]);

  const filtradas = useMemo(() => {
    const en7 = addDaysIso(hoyIso, 7);
    const hace7 = addDaysIso(hoyIso, -7);
    return (tareas || [])
      .filter((t) => {
        const meta = parseTareaMeta(t);
        if (ambito !== 'TODOS' && meta.ambito_ejecucion !== ambito) return false;
        if (responsable !== 'TODOS' && !norm(t.responsable).includes(norm(responsable))) return false;

        const est = getEstado(t);
        const lim = t.fecha_limite ? String(t.fecha_limite).slice(0, 10) : '';
        if (horizonte === 'SEMANA') {
          if (est === 'completada') return false;
          if (est === 'en_curso') return true;
          return !lim || lim <= en7;
        }
        if (horizonte === 'PENDIENTES') return est !== 'completada';
        // CON_COMPLETADAS: abiertas + completadas en los últimos 7 días
        if (est !== 'completada') return true;
        const fc = t.fecha_completada ? String(t.fecha_completada).slice(0, 10) : '';
        return Boolean(fc) && fc >= hace7;
      })
      .sort((a, b) => {
        const ea = getEstado(a) === 'completada' ? 1 : 0;
        const eb = getEstado(b) === 'completada' ? 1 : 0;
        if (ea !== eb) return ea - eb;
        const pa = PRIORIDAD_RANK[a.prioridad] ?? 2;
        const pb = PRIORIDAD_RANK[b.prioridad] ?? 2;
        if (pa !== pb) return pa - pb;
        const la = a.fecha_limite || '9999-12-31';
        const lb = b.fecha_limite || '9999-12-31';
        return String(la).localeCompare(String(lb));
      });
  }, [tareas, ambito, horizonte, responsable, hoyIso]);

  const seleccionadas = useMemo(
    () => filtradas.filter((t) => !excluded.has(t.id)),
    [filtradas, excluded]
  );

  if (!open) return null;

  const toggle = (id) => {
    setExcluded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectAll = () => setExcluded(new Set());
  const selectNone = () => setExcluded(new Set(filtradas.map((t) => t.id)));

  async function handleDescargar() {
    if (seleccionadas.length === 0 && Number(blankRows) <= 0) {
      notify?.('Seleccioná al menos una tarea o agregá renglones en blanco.', 'info');
      return;
    }
    setGenerating(true);
    try {
      const ambitoLbl = AMBITO_OPTS.find((o) => o.id === ambito)?.label || 'Todos';
      const horizLbl = HORIZONTE_OPTS.find((o) => o.id === horizonte)?.label || '';
      const respLbl = responsable === 'TODOS' ? 'Todos' : responsable;
      const res = await exportarHojaTareasEcoPDF(seleccionadas, {
        periodoLabel: ambito === 'Administración' ? 'Agenda Administración' : ambito === 'Empleados' ? 'Hoja de Trabajo · Personal de Campo' : 'Hoja de Trabajo General',
        filtrosLabel: `${ambitoLbl} · ${horizLbl} · Responsable: ${respLbl}`,
        fechaOperacion: hoyIso,
        blankRows,
        notify,
      });
      if (res?.success) onClose?.();
    } finally {
      setGenerating(false);
    }
  }

  const segBtn = (active) =>
    `px-2.5 py-1.5 rounded-lg text-[11px] font-bold transition cursor-pointer text-left ${
      active ? 'bg-slate-900 text-white' : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-50'
    }`;

  return (
    <div className="fixed inset-0 z-[1300] bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-2xl max-h-[90vh] flex flex-col rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <Printer className="w-5 h-5 text-emerald-700 shrink-0" />
            <div className="min-w-0">
              <h3 className="text-sm font-black text-slate-900">Preparar Hoja de Trabajo PDF</h3>
              <p className="text-[11px] text-slate-500">
                Formato Eco-Impresión · {formatFechaAR(hoyIso)}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition cursor-pointer"
            title="Cerrar"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4 flex-1 text-xs">
          <div className="space-y-1.5">
            <span className="text-[10.5px] font-black uppercase tracking-wider text-slate-500">Ámbito</span>
            <div className="flex flex-wrap gap-1.5">
              {AMBITO_OPTS.map((o) => (
                <button key={o.id} type="button" onClick={() => setAmbito(o.id)} className={segBtn(ambito === o.id)}>
                  {o.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <span className="text-[10.5px] font-black uppercase tracking-wider text-slate-500">Estado / Horizonte</span>
            <div className="flex flex-wrap gap-1.5">
              {HORIZONTE_OPTS.map((o) => (
                <button key={o.id} type="button" onClick={() => setHorizonte(o.id)} className={segBtn(horizonte === o.id)}>
                  {o.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label className="block text-[10.5px] font-black uppercase tracking-wider text-slate-500">Responsable</label>
              <select
                value={responsable}
                onChange={(e) => setResponsable(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white font-semibold text-slate-800"
              >
                <option value="TODOS">Todos</option>
                {responsables.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <label className="block text-[10.5px] font-black uppercase tracking-wider text-slate-500">
                Renglones en blanco [ ] para anotar a mano
              </label>
              <input
                type="number"
                min={0}
                max={20}
                value={blankRows}
                onChange={(e) => {
                  const v = e.target.value;
                  setBlankRows(v === '' ? 0 : Math.max(0, Math.min(20, parseInt(v, 10) || 0)));
                }}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white font-semibold text-slate-800"
              />
            </div>
          </div>

          {/* Vista previa con checkboxes */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-slate-200">
              <span className="text-[10.5px] font-black uppercase tracking-wider text-slate-500">
                Vista previa ({seleccionadas.length} de {filtradas.length})
              </span>
              <div className="flex items-center gap-2 text-[11px] font-bold">
                <button type="button" onClick={selectAll} className="text-emerald-800 hover:underline cursor-pointer">
                  Todas
                </button>
                <span className="text-slate-300">|</span>
                <button type="button" onClick={selectNone} className="text-slate-600 hover:underline cursor-pointer">
                  Ninguna
                </button>
              </div>
            </div>
            {filtradas.length === 0 ? (
              <p className="py-6 text-center text-slate-400 italic">
                No hay tareas que coincidan con estos filtros.
              </p>
            ) : (
              <ul className="divide-y divide-slate-100 max-h-64 overflow-y-auto">
                {filtradas.map((t) => {
                  const est = getEstado(t);
                  const checked = !excluded.has(t.id);
                  const vencida = est !== 'completada' && t.fecha_limite && String(t.fecha_limite).slice(0, 10) < hoyIso;
                  return (
                    <li key={t.id}>
                      <label className="flex items-start gap-2.5 py-2 cursor-pointer hover:bg-slate-50 px-1 rounded-md">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggle(t.id)}
                          className="mt-0.5 w-4 h-4 rounded border-slate-300 text-emerald-700"
                        />
                        <div className="min-w-0 flex-1">
                          <div className={`font-bold leading-snug ${checked ? 'text-slate-900' : 'text-slate-400 line-through'}`}>
                            {cleanTaskDescription(t.titulo)}
                          </div>
                          <div className="flex flex-wrap items-center gap-x-2 text-[10.5px] text-slate-500">
                            <span>{t.prioridad || 'Media'}</span>
                            <span>· {est === 'en_curso' ? 'En curso' : est === 'completada' ? 'Completada' : 'Pendiente'}</span>
                            {t.responsable && <span>· {cleanTaskDescription(t.responsable)}</span>}
                            {t.fecha_limite && (
                              <span className={vencida ? 'text-rose-700 font-bold' : ''}>
                                · {formatFechaAR(t.fecha_limite)}
                                {vencida ? ' (vencida)' : ''}
                              </span>
                            )}
                          </div>
                        </div>
                      </label>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-between gap-2 shrink-0">
          <span className="text-[11px] text-slate-500 font-medium">
            {seleccionadas.length} tarea{seleccionadas.length === 1 ? '' : 's'} + {blankRows} renglón
            {Number(blankRows) === 1 ? '' : 'es'} en blanco
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 rounded-xl bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 font-bold text-xs cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={generating}
              onClick={handleDescargar}
              className="px-4 py-2 rounded-xl bg-[#14532d] hover:bg-[#0f3e21] text-white font-extrabold text-xs inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <FileDown className="w-4 h-4" />
              <span>{generating ? 'Generando...' : 'Descargar PDF Limpio'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
