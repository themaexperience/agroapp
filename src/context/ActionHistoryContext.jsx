import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { Undo2, Redo2, X } from 'lucide-react';
import { supabase } from '../lib/supabase';

export const MAX_HISTORY_STEPS = 5;
const MAX_STORED_ROWS = 20;

const ActionHistoryContext = createContext({
  recordAction: async () => null,
  undo: async () => false,
  redo: async () => false,
  canUndo: false,
  canRedo: false,
  nextUndoItem: null,
  nextRedoItem: null,
  isProcessing: false,
  tableAvailable: true,
});

// ============================================================================
// REGISTRO EXPLÍCITO DE HANDLERS (LISTA BLANCA FASE 1)
// Preparado para sumar FINANZAS y SIEMBRAS sin reescribir el motor
// ============================================================================
const actionHandlers = {
  CARAVANA_COLOCACION: {
    async undo(entry) {
      const before = entry.before_data || {};
      const after = entry.after_data || {};
      if (Array.isArray(after.inserted_codes) && after.inserted_codes.length > 0) {
        for (let i = 0; i < after.inserted_codes.length; i += 100) {
          await supabase.from('animales').delete().in('caravana', after.inserted_codes.slice(i, i + 100));
        }
      }
      if (Array.isArray(before.rows) && before.rows.length > 0) {
        for (let i = 0; i < before.rows.length; i += 100) {
          await supabase.from('animales').upsert(before.rows.slice(i, i + 100), { onConflict: 'caravana' });
        }
      }
      if (before.caja && before.caja.id != null) {
        await supabase
          .from('cajas_caravanas')
          .update({ en_stock: before.caja.en_stock, usadas: before.caja.usadas })
          .eq('id', before.caja.id);
      }
      if (entry.timeline_event_id) {
        await supabase.from('movimientos_hacienda').delete().eq('id', entry.timeline_event_id);
      }
    },
    async redo(entry) {
      const after = entry.after_data || {};
      if (Array.isArray(after.rows) && after.rows.length > 0) {
        for (let i = 0; i < after.rows.length; i += 100) {
          await supabase.from('animales').upsert(after.rows.slice(i, i + 100), { onConflict: 'caravana' });
        }
      }
      if (after.caja && after.caja.id != null) {
        await supabase
          .from('cajas_caravanas')
          .update({ en_stock: after.caja.en_stock, usadas: after.caja.usadas })
          .eq('id', after.caja.id);
      }
      if (after.timeline_event) {
        await supabase.from('movimientos_hacienda').upsert([after.timeline_event], { onConflict: 'id' });
      }
    },
  },

  CARAVANA_BAJA: {
    async undo(entry) {
      const before = entry.before_data || {};
      if (Array.isArray(before.rows) && before.rows.length > 0) {
        for (let i = 0; i < before.rows.length; i += 100) {
          await supabase.from('animales').upsert(before.rows.slice(i, i + 100), { onConflict: 'caravana' });
        }
      }
      if (entry.timeline_event_id) {
        await supabase.from('movimientos_hacienda').delete().eq('id', entry.timeline_event_id);
      }
    },
    async redo(entry) {
      const after = entry.after_data || {};
      if (Array.isArray(after.rows) && after.rows.length > 0) {
        for (let i = 0; i < after.rows.length; i += 100) {
          await supabase.from('animales').upsert(after.rows.slice(i, i + 100), { onConflict: 'caravana' });
        }
      }
      if (after.timeline_event) {
        await supabase.from('movimientos_hacienda').upsert([after.timeline_event], { onConflict: 'id' });
      }
    },
  },

  RODEO_EDIT: {
    async undo(entry) {
      const before = entry.before_data || {};
      if (!before.id) throw new Error('Snapshot de rodeo incompleto.');
      const { data: current, error: readErr } = await supabase
        .from('rodeos')
        .select('*')
        .eq('id', before.id)
        .single();
      if (readErr || !current) {
        throw new Error('El rodeo ya no existe en Supabase; se canceló el deshacer para evitar inconsistencias.');
      }
      const { id, created_at, updated_at, ...restoreFields } = before;
      const { error } = await supabase.from('rodeos').update(restoreFields).eq('id', id);
      if (error) throw error;
      if (entry.timeline_event_id) {
        await supabase.from('movimientos_hacienda').delete().eq('id', entry.timeline_event_id);
      }
    },
    async redo(entry) {
      const after = entry.after_data || {};
      if (!after.id) throw new Error('Snapshot de rodeo incompleto.');
      const { id, created_at, updated_at, ...applyFields } = after;
      const { error } = await supabase.from('rodeos').update(applyFields).eq('id', id);
      if (error) throw error;
      if (after.timeline_event) {
        await supabase.from('movimientos_hacienda').upsert([after.timeline_event], { onConflict: 'id' });
      }
    },
  },

  RODEO_MOVIMIENTO: {
    async undo(entry) {
      const before = entry.before_data || {};
      if (Array.isArray(before.rodeos)) {
        for (const r of before.rodeos) {
          if (!r?.id) continue;
          const { id, created_at, updated_at, ...fields } = r;
          await supabase.from('rodeos').update(fields).eq('id', id);
        }
      }
      if (entry.timeline_event_id) {
        await supabase.from('movimientos_hacienda').delete().eq('id', entry.timeline_event_id);
      }
    },
    async redo(entry) {
      const after = entry.after_data || {};
      if (Array.isArray(after.rodeos)) {
        for (const r of after.rodeos) {
          if (!r?.id) continue;
          const { id, created_at, updated_at, ...fields } = r;
          await supabase.from('rodeos').update(fields).eq('id', id);
        }
      }
      if (after.timeline_event) {
        await supabase.from('movimientos_hacienda').upsert([after.timeline_event], { onConflict: 'id' });
      }
    },
  },
};

export function ActionHistoryProvider({ children, onRefreshData, notify }) {
  const [historyRows, setHistoryRows] = useState([]);
  const [tableAvailable, setTableAvailable] = useState(true);
  const [isProcessing, setIsProcessing] = useState(false);
  const [actionToast, setActionToast] = useState(null); // { message, mode: 'undo'|'redo' }
  const toastTimerRef = useRef(null);

  const showActionToast = useCallback((message, mode) => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setActionToast({ message, mode });
    toastTimerRef.current = setTimeout(() => {
      setActionToast(null);
    }, 7000);
  }, []);

  const loadHistory = useCallback(async () => {
    try {
      const { data, error } = await supabase
        .from('action_history')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(MAX_STORED_ROWS);
      if (error) {
        // Degradar sin crashear si la tabla todavía no fue creada
        setTableAvailable(false);
        setHistoryRows([]);
        return;
      }
      setTableAvailable(true);
      setHistoryRows(Array.isArray(data) ? data : []);
    } catch {
      setTableAvailable(false);
      setHistoryRows([]);
    }
  }, []);

  useEffect(() => {
    loadHistory();
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, [loadHistory]);

  const activeItems = historyRows.filter((r) => !r.undone).slice(0, MAX_HISTORY_STEPS);
  const undoneItems = historyRows
    .filter((r) => r.undone)
    .sort((a, b) => new Date(a.created_at) - new Date(b.created_at))
    .slice(0, MAX_HISTORY_STEPS);

  const nextUndoItem = tableAvailable ? activeItems[0] || null : null;
  const nextRedoItem = tableAvailable ? undoneItems[0] || null : null;
  const canUndo = Boolean(nextUndoItem) && !isProcessing;
  const canRedo = Boolean(nextRedoItem) && !isProcessing;

  const recordAction = useCallback(
    async ({ action_type, label, module, before_data, after_data, timeline_event_id = null }) => {
      if (!tableAvailable || !actionHandlers[action_type]) return null;
      try {
        // Reiniciar rama de Rehacer al registrar nueva acción
        await supabase.from('action_history').delete().eq('undone', true);
        const { data, error } = await supabase
          .from('action_history')
          .insert({
            action_type,
            label,
            module,
            before_data: before_data || {},
            after_data: after_data || {},
            timeline_event_id: timeline_event_id ? String(timeline_event_id) : null,
            undone: false,
          })
          .select('*')
          .single();
        if (error) {
          setTableAvailable(false);
          return null;
        }
        await loadHistory();
        showActionToast(label, 'undo');
        return data;
      } catch {
        return null;
      }
    },
    [tableAvailable, loadHistory, showActionToast]
  );

  const undo = useCallback(async () => {
    if (!nextUndoItem || isProcessing) return false;
    const handler = actionHandlers[nextUndoItem.action_type];
    if (!handler?.undo) return false;
    setIsProcessing(true);
    try {
      await handler.undo(nextUndoItem);
      await supabase.from('action_history').update({ undone: true }).eq('id', nextUndoItem.id);
      await loadHistory();
      await onRefreshData?.({ silent: true });
      showActionToast(`Se deshizo: ${nextUndoItem.label}`, 'redo');
      return true;
    } catch (err) {
      notify?.(`No se pudo deshacer: ${err.message}`, 'error');
      return false;
    } finally {
      setIsProcessing(false);
    }
  }, [nextUndoItem, isProcessing, loadHistory, onRefreshData, showActionToast, notify]);

  const redo = useCallback(async () => {
    if (!nextRedoItem || isProcessing) return false;
    const handler = actionHandlers[nextRedoItem.action_type];
    if (!handler?.redo) return false;
    setIsProcessing(true);
    try {
      await handler.redo(nextRedoItem);
      await supabase.from('action_history').update({ undone: false }).eq('id', nextRedoItem.id);
      await loadHistory();
      await onRefreshData?.({ silent: true });
      showActionToast(`Se rehizo: ${nextRedoItem.label}`, 'undo');
      return true;
    } catch (err) {
      notify?.(`No se pudo rehacer: ${err.message}`, 'error');
      return false;
    } finally {
      setIsProcessing(false);
    }
  }, [nextRedoItem, isProcessing, loadHistory, onRefreshData, showActionToast, notify]);

  return (
    <ActionHistoryContext.Provider
      value={{
        recordAction,
        undo,
        redo,
        canUndo,
        canRedo,
        nextUndoItem,
        nextRedoItem,
        isProcessing,
        tableAvailable,
      }}
    >
      {children}

      {/* Toast inferior de 7s con botón rápido Deshacer / Rehacer */}
      {actionToast && (
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-[9500] print:hidden max-w-[94vw]">
          <div className="bg-slate-900 text-white rounded-2xl px-4 py-2.5 shadow-2xl border border-slate-700 flex items-center gap-3 text-xs">
            <span className="font-semibold truncate max-w-[240px] sm:max-w-md">{actionToast.message}</span>
            {actionToast.mode === 'undo' && canUndo && (
              <button
                type="button"
                onClick={() => {
                  setActionToast(null);
                  undo();
                }}
                className="px-2.5 py-1 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black inline-flex items-center gap-1 cursor-pointer shrink-0"
              >
                <Undo2 className="w-3.5 h-3.5" />
                Deshacer
              </button>
            )}
            {actionToast.mode === 'redo' && canRedo && (
              <button
                type="button"
                onClick={() => {
                  setActionToast(null);
                  redo();
                }}
                className="px-2.5 py-1 rounded-lg bg-sky-400 hover:bg-sky-300 text-slate-950 font-black inline-flex items-center gap-1 cursor-pointer shrink-0"
              >
                <Redo2 className="w-3.5 h-3.5" />
                Rehacer
              </button>
            )}
            <button
              type="button"
              onClick={() => setActionToast(null)}
              className="text-slate-400 hover:text-white cursor-pointer shrink-0"
              aria-label="Cerrar aviso"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}
    </ActionHistoryContext.Provider>
  );
}

export function useActionHistory() {
  return useContext(ActionHistoryContext);
}

export function GlobalUndoRedoControls({ variant = 'light' }) {
  const { undo, redo, canUndo, canRedo, nextUndoItem, nextRedoItem } = useActionHistory();
  const isDark = variant === 'dark';
  const baseCls = isDark
    ? 'h-8 w-8 rounded-lg border border-white/15 bg-white/10 hover:bg-white/20 text-white disabled:opacity-35 disabled:cursor-not-allowed flex items-center justify-center transition cursor-pointer shrink-0'
    : 'h-8 w-8 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 disabled:opacity-35 disabled:cursor-not-allowed flex items-center justify-center transition cursor-pointer shrink-0 shadow-2xs';

  return (
    <div className="inline-flex items-center gap-1 shrink-0">
      <button
        type="button"
        onClick={undo}
        disabled={!canUndo}
        aria-label="Deshacer última acción"
        title={nextUndoItem ? `Deshacer: ${nextUndoItem.label}` : 'Deshacer (sin acciones recientes)'}
        className={baseCls}
      >
        <Undo2 className="w-3.5 h-3.5" />
      </button>
      <button
        type="button"
        onClick={redo}
        disabled={!canRedo}
        aria-label="Rehacer acción"
        title={nextRedoItem ? `Rehacer: ${nextRedoItem.label}` : 'Rehacer (sin acciones deshechas)'}
        className={baseCls}
      >
        <Redo2 className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}

export default ActionHistoryProvider;
