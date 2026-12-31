import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { jsPDF } from 'jspdf';
import {
  Plus,
  Search,
  Upload,
  CheckCircle2,
  AlertTriangle,
  FileDown,
  FileSpreadsheet,
  X,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  Copy,
  Activity,
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import { formatFechaAR, encodeTareaObservaciones } from '../utils/dateHelper';
import {
  normalizeCaravana,
  getRodeoTotalCabezas,
  formatRodeoDesglose,
} from '../utils/caravanasHelper';
import {
  PDF_PRINT_LAYOUT,
  drawCompactPrintHeader,
  getEcoLogoDataUrl,
  applyEcoFooters,
} from '../utils/pdfTheme';
import SearchableSelect from './SearchableSelect.jsx';

const TIPOS_TRABAJO_MANGA = [
  'Vacunación',
  'Antiparasitario',
  'Tacto',
  'Pesada / CC',
  'Caravaneo / Recaravaneo',
  'Revisación de toros',
  'Aparte / Movimiento',
  'Otro',
];

export const MANGA_SQL_SETUP = `CREATE TABLE IF NOT EXISTS public.manga_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  fecha date NOT NULL DEFAULT CURRENT_DATE,
  titulo text NOT NULL,
  operario text,
  tipos_trabajo text[] NOT NULL DEFAULT '{}',
  producto_dosis text,
  lote_producto text,
  evento_sanitario_id bigint,
  tarea_campo_id bigint,
  rodeos_resumen jsonb NOT NULL DEFAULT '[]'::jsonb,
  anomalias jsonb NOT NULL DEFAULT '{}'::jsonb,
  total_leidas integer NOT NULL DEFAULT 0,
  total_nuevas_colocadas integer NOT NULL DEFAULT 0,
  observaciones text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.manga_session_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES public.manga_sessions(id) ON DELETE CASCADE,
  animal_id bigint,
  caravana text NOT NULL,
  estado_accion text NOT NULL, -- 'existente' | 'nueva_colocada' | 'movida' | 'baja_detectada' | 'no_encontrada'
  rodeo_origen_id bigint,
  rodeo_origen_nombre text,
  rodeo_destino_id bigint,
  rodeo_destino_nombre text,
  caja_label text,
  cc_individual numeric(3,1),
  nota_individual text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_manga_items_session ON public.manga_session_items(session_id);
CREATE INDEX IF NOT EXISTS idx_manga_items_caravana ON public.manga_session_items(caravana);
CREATE INDEX IF NOT EXISTS idx_manga_items_rodeo_dest ON public.manga_session_items(rodeo_destino_id);

ALTER TABLE public.manga_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.manga_session_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow all authenticated manga_sessions" ON public.manga_sessions;
CREATE POLICY "Allow all authenticated manga_sessions" ON public.manga_sessions
  FOR ALL TO authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Allow all authenticated manga_session_items" ON public.manga_session_items;
CREATE POLICY "Allow all authenticated manga_session_items" ON public.manga_session_items
  FOR ALL TO authenticated USING (true) WITH CHECK (true);

NOTIFY pgrst, 'reload schema';`;

function getLocalTodayIso() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export default function MangaSessionsView({
  animales = [],
  cajasCaravanas = [],
  rodeos = [],
  eventosSanitarios = [],
  tareas = [],
  onRefresh,
  notify,
}) {
  const [sessions, setSessions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [tableMissing, setTableMissing] = useState(false);

  // Filtros de historial
  const [searchQuery, setSearchQuery] = useState('');
  const [filterRodeoId, setFilterRodeoId] = useState('');
  const [filterTipoTrabajo, setFilterTipoTrabajo] = useState('');

  // Modal Detalle de Sesión
  const [detailSession, setDetailSession] = useState(null);
  const [detailItems, setDetailItems] = useState([]);
  const [loadingDetail, setLoadingDetail] = useState(false);

  // Wizard Nueva Sesión de Manga
  const [showWizard, setShowWizard] = useState(false);
  const [savingSession, setSavingSession] = useState(false);
  const [fecha, setFecha] = useState(getLocalTodayIso);
  const [titulo, setTitulo] = useState('');
  const [operario, setOperario] = useState('');
  const [tiposTrabajo, setTiposTrabajo] = useState(['Vacunación']);
  const [productoDosis, setProductoDosis] = useState('');
  const [loteProducto, setLoteProducto] = useState('');
  const [eventoSanitarioId, setEventoSanitarioId] = useState('');
  const [tareaCampoId, setTareaCampoId] = useState('');
  const [crearNotaCuaderno, setCrearNotaCuaderno] = useState(false);
  const [obsGeneral, setObsGeneral] = useState('');
  const [rawScanText, setRawScanText] = useState('');

  // Configuración por grupo de rodeo y nuevas
  const [groupConfigs, setGroupConfigs] = useState({});
  const [nuevasRodeoId, setNuevasRodeoId] = useState('');
  const [expandedGroupKey, setExpandedGroupKey] = useState(null);
  const [individualNotes, setIndividualNotes] = useState({});

  // Persistencia automática de borrador en localStorage + aviso beforeunload si hay carga sin guardar
  const MANGA_DRAFT_KEY = 'sanjose_manga_draft_v1';
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(MANGA_DRAFT_KEY) || 'null');
      if (saved && typeof saved === 'object' && (saved.rawScanText || saved.titulo)) {
        if (saved.fecha) setFecha(saved.fecha);
        if (saved.titulo) setTitulo(saved.titulo);
        if (saved.operario) setOperario(saved.operario);
        if (Array.isArray(saved.tiposTrabajo) && saved.tiposTrabajo.length) setTiposTrabajo(saved.tiposTrabajo);
        if (saved.productoDosis) setProductoDosis(saved.productoDosis);
        if (saved.loteProducto) setLoteProducto(saved.loteProducto);
        if (saved.rawScanText) setRawScanText(saved.rawScanText);
        if (saved.groupConfigs) setGroupConfigs(saved.groupConfigs);
        if (saved.nuevasRodeoId) setNuevasRodeoId(saved.nuevasRodeoId);
        if (saved.individualNotes) setIndividualNotes(saved.individualNotes);
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  useEffect(() => {
    if (!showWizard) return;
    try {
      localStorage.setItem(
        MANGA_DRAFT_KEY,
        JSON.stringify({
          fecha,
          titulo,
          operario,
          tiposTrabajo,
          productoDosis,
          loteProducto,
          rawScanText,
          groupConfigs,
          nuevasRodeoId,
          individualNotes,
        })
      );
    } catch {
      // ignore
    }
  }, [showWizard, fecha, titulo, operario, tiposTrabajo, productoDosis, loteProducto, rawScanText, groupConfigs, nuevasRodeoId, individualNotes]);

  useEffect(() => {
    if (!showWizard || !rawScanText.trim()) return;
    const onBeforeUnload = (e) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [showWizard, rawScanText]);

  const loadSessions = useCallback(async () => {
    setLoading(true);
    try {
      const { data, error } = await supabase
        .from('manga_sessions')
        .select('*')
        .order('fecha', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(80);
      if (error) {
        if (error.code === '42P01' || String(error.message || '').includes('manga_sessions')) {
          setTableMissing(true);
          setSessions([]);
        } else {
          throw error;
        }
      } else {
        setTableMissing(false);
        setSessions(data || []);
      }
    } catch (err) {
      console.error('Error cargando sesiones de manga:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadSessions();
  }, [loadSessions]);

  // Opciones para SearchableSelect
  const rodeoOptions = useMemo(
    () =>
      (rodeos || []).map((r) => {
        const tot = getRodeoTotalCabezas(r);
        const desg = formatRodeoDesglose(r);
        return {
          value: String(r.id),
          label: `${r.nombre}${r.potrero_numero != null ? ` (Pot. ${r.potrero_numero})` : ''}`,
          badge: `${tot} cab.`,
          sublabel: desg || (r.condicion_corporal ? `CC actual: ${r.condicion_corporal}` : ''),
          keywords: `${r.nombre} potrero ${r.potrero_numero || ''}`,
        };
      }),
    [rodeos]
  );

  const sanidadOptions = useMemo(
    () =>
      (eventosSanitarios || [])
        .filter((e) => !e.realizado)
        .map((e) => ({
          value: String(e.id),
          label: e.nombre_protocolo || e.titulo || e.tipo || 'Protocolo sanitario',
          badge: e.fecha_programada ? formatFechaAR(e.fecha_programada) : '',
          sublabel: e.rodeo_aplicado || e.producto_sugerido || '',
        })),
    [eventosSanitarios]
  );

  const tareaOptions = useMemo(
    () =>
      (tareas || [])
        .filter((t) => !t.completada && t.estado !== 'completada')
        .map((t) => ({
          value: String(t.id),
          label: t.titulo,
          badge: t.fecha_limite ? formatFechaAR(t.fecha_limite) : '',
          sublabel: t.responsable || (t.potrero_numero ? `Potrero ${t.potrero_numero}` : ''),
        })),
    [tareas]
  );

  // Mapa normalizado del padrón actual
  const padronByCode = useMemo(() => {
    const map = new Map();
    (animales || []).forEach((a) => {
      const norm = normalizeCaravana(a.caravana);
      if (norm) map.set(norm, a);
    });
    return map;
  }, [animales]);

  const rodeoById = useMemo(() => {
    const m = new Map();
    (rodeos || []).forEach((r) => m.set(String(r.id), r));
    return m;
  }, [rodeos]);

  const cajaById = useMemo(() => {
    const m = new Map();
    (cajasCaravanas || []).forEach((c) => m.set(String(c.id), c));
    return m;
  }, [cajasCaravanas]);

  // Parseo en vivo del texto pegado / CSV
  const parsedRead = useMemo(() => {
    if (!rawScanText.trim()) {
      return {
        totalRaw: 0,
        uniqueCodes: [],
        duplicatesInRead: [],
        rodeoGroups: [],
        disponibles: [],
        bajas: [],
        noEncontradas: [],
        huecos: [],
      };
    }

    const tokens = rawScanText
      .split(/[\n\r,;\t\s]+/)
      .map((t) => t.replace(/^[-•*]+/, '').trim())
      .filter((t) => /\d{4,}/.test(t));

    const seen = new Set();
    const uniqueCodes = [];
    const dupSet = new Set();
    tokens.forEach((raw) => {
      const norm = normalizeCaravana(raw);
      if (!norm) return;
      if (seen.has(norm)) {
        dupSet.add(norm);
      } else {
        seen.add(norm);
        uniqueCodes.push(norm);
      }
    });

    const rodeoMap = new Map();
    const disponibles = [];
    const bajas = [];
    const noEncontradas = [];

    uniqueCodes.forEach((code) => {
      const a = padronByCode.get(code);
      if (!a) {
        noEncontradas.push({ code });
        return;
      }
      const st = String(a.estado_caravana || a.estado || '').toUpperCase();
      const cajaObj = a.caja_id != null ? cajaById.get(String(a.caja_id)) : null;
      const cajaLabel = cajaObj ? `Caja #${cajaObj.caja_numero}` : '';

      if (st.includes('BAJA') || st.includes('VENTA') || st.includes('MUERT')) {
        bajas.push({ code, animal: a, cajaLabel });
      } else if (st.includes('PUESTA') || st.includes('CAMPO') || st.includes('COLOCADA')) {
        const rawRodeo = String(a.rodeo || a.rodeo_nombre || '').trim() || 'SIN ASIGNAR';
        const rObj = (rodeos || []).find(
          (r) => String(r.nombre || '').trim().toUpperCase() === rawRodeo.toUpperCase()
        );
        const rKey = rawRodeo.toUpperCase();
        if (!rodeoMap.has(rKey)) {
          rodeoMap.set(rKey, {
            key: rKey,
            rodeoId: rObj?.id ?? null,
            rodeoNombre: rObj?.nombre || rawRodeo,
            items: [],
          });
        }
        rodeoMap.get(rKey).items.push({ code, animal: a, cajaLabel });
      } else {
        disponibles.push({ code, animal: a, cajaLabel });
      }
    });

    // Detección simple de huecos correlativos en disponibles
    const huecos = [];
    const dispNums = disponibles
      .map((d) => (/^\d+$/.test(d.code) ? BigInt(d.code) : null))
      .filter((n) => n !== null)
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    for (let i = 1; i < dispNums.length; i += 1) {
      const diff = dispNums[i] - dispNums[i - 1];
      if (diff > 1n && diff <= 3n) {
        for (let k = 1n; k < diff; k += 1n) {
          huecos.push(String(dispNums[i - 1] + k).padStart(15, '0'));
        }
      }
    }

    return {
      totalRaw: tokens.length,
      uniqueCodes,
      duplicatesInRead: Array.from(dupSet),
      rodeoGroups: Array.from(rodeoMap.values()).sort((a, b) => b.items.length - a.items.length),
      disponibles,
      bajas,
      noEncontradas,
      huecos,
    };
  }, [rawScanText, padronByCode, rodeoById, cajaById]);

  const handleUploadFile = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      const txt = String(ev.target?.result || '');
      setRawScanText((prev) => (prev ? `${prev}\n${txt}` : txt));
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleSaveSession = async () => {
    if (tableMissing) {
      notify?.('Primero ejecutá el SQL de creación de tablas en Supabase.', 'warning');
      return;
    }
    if (parsedRead.uniqueCodes.length === 0) {
      notify?.('Pegá o subí al menos una caravana leída.', 'warning');
      return;
    }
    if (parsedRead.disponibles.length > 0 && !nuevasRodeoId) {
      notify?.('Elegí un rodeo destino para las caravanas disponibles/nuevas.', 'warning');
      return;
    }

    setSavingSession(true);
    try {
      const tituloFinal = titulo.trim() || `${tiposTrabajo.join(' / ') || 'Manga'} ${formatFechaAR(fecha)}`;
      const rodeosResumen = [];
      const itemsToInsert = [];
      let nuevasColocadas = 0;
      let reasignadas = 0;
      let sinCambios = 0;
      const rodeosActualizados = new Set();

      // 1. Procesar grupos de rodeos existentes (incluyendo SIN ASIGNAR o grupos sin separar)
      for (const grp of parsedRead.rodeoGroups) {
        const cfg = groupConfigs[grp.key] || {};
        const destObj = cfg.destinoRodeoId ? rodeoById.get(String(cfg.destinoRodeoId)) : null;
        const mover =
          cfg.accion === 'mover' &&
          Boolean(destObj) &&
          String(destObj.nombre || '').trim().toUpperCase() !== String(grp.rodeoNombre || '').trim().toUpperCase();
        const destId = mover ? Number(cfg.destinoRodeoId) : grp.rodeoId;
        const destNombre = mover ? destObj.nombre : grp.rodeoNombre;

        rodeosResumen.push({
          rodeo_id: destId,
          rodeo_nombre: destNombre,
          rodeo_origen_nombre: grp.rodeoNombre,
          movido: Boolean(mover),
          leidas: grp.items.length,
          nuevas_colocadas: 0,
          cc: cfg.cc ? Number(cfg.cc) : null,
          peso_prom: cfg.peso_prom ? Number(cfg.peso_prom) : null,
          observaciones: cfg.observaciones || '',
        });

        if (mover) {
          for (const it of grp.items) {
            // UPDATE sobre la misma fila existente en animales (campo real: rodeo) sin duplicar
            const { error } = await supabase
              .from('animales')
              .update({ rodeo: destNombre })
              .eq('id', it.animal.id);
            if (error) throw error;
            reasignadas += 1;
          }
          rodeosActualizados.add(destNombre);
        } else {
          sinCambios += grp.items.length;
        }

        if (cfg.cc && destId != null) {
          await supabase
            .from('rodeos')
            .update({ condicion_corporal: Number(cfg.cc) })
            .eq('id', destId);
          rodeosActualizados.add(destNombre);
        }

        grp.items.forEach((it) => {
          const ind = individualNotes[it.code] || {};
          itemsToInsert.push({
            animal_id: it.animal.id,
            caravana: it.code,
            estado_accion: mover ? 'movida' : 'existente',
            rodeo_origen_id: grp.rodeoId,
            rodeo_origen_nombre: grp.rodeoNombre,
            rodeo_destino_id: destId,
            rodeo_destino_nombre: destNombre,
            caja_label: it.cajaLabel,
            cc_individual: ind.cc ? Number(ind.cc) : null,
            nota_individual: ind.nota || null,
          });
        });
      }

      // 2. Procesar disponibles (EN_CAJA -> PUESTA_CAMPO) estrictamente por UPDATE con id real
      if (parsedRead.disponibles.length > 0 && nuevasRodeoId) {
        const destObj = rodeoById.get(String(nuevasRodeoId));
        const destId = Number(nuevasRodeoId);
        const destNombre = destObj?.nombre || 'Rodeo';
        for (const it of parsedRead.disponibles) {
          const { error } = await supabase
            .from('animales')
            .update({
              estado: 'En campo',
              estado_caravana: 'PUESTA_CAMPO',
              rodeo: destNombre,
            })
            .eq('id', it.animal.id);
          if (error) throw error;
          nuevasColocadas += 1;
          const ind = individualNotes[it.code] || {};
          itemsToInsert.push({
            animal_id: it.animal.id,
            caravana: it.code,
            estado_accion: 'nueva_colocada',
            rodeo_origen_id: null,
            rodeo_origen_nombre: 'Stock / Caja',
            rodeo_destino_id: destId,
            rodeo_destino_nombre: destNombre,
            caja_label: it.cajaLabel,
            cc_individual: ind.cc ? Number(ind.cc) : null,
            nota_individual: ind.nota || null,
          });
        }
        rodeosActualizados.add(destNombre);
        const existingSum = rodeosResumen.find((r) => String(r.rodeo_id) === String(destId));
        if (existingSum) {
          existingSum.nuevas_colocadas += parsedRead.disponibles.length;
        } else {
          rodeosResumen.push({
            rodeo_id: destId,
            rodeo_nombre: destNombre,
            leidas: 0,
            nuevas_colocadas: parsedRead.disponibles.length,
            cc: null,
            peso_prom: null,
            observaciones: 'Caravanas nuevas colocadas en manga',
          });
        }
      }

      // 3. Registrar bajas y no encontradas solo como auditoría en manga_session_items (sin alterar padrón)
      parsedRead.bajas.forEach((b) => {
        itemsToInsert.push({
          animal_id: b.animal?.id ?? null,
          caravana: b.code,
          estado_accion: 'baja_detectada',
          rodeo_origen_nombre: 'Baja',
          rodeo_destino_nombre: 'Baja',
          caja_label: b.cajaLabel,
        });
      });
      parsedRead.noEncontradas.forEach((nf) => {
        itemsToInsert.push({
          animal_id: null,
          caravana: nf.code,
          estado_accion: 'no_encontrada',
          rodeo_origen_nombre: 'No en padrón',
          rodeo_destino_nombre: 'No en padrón',
        });
      });

      // 4. Insertar sesión principal
      const { data: sessData, error: sessErr } = await supabase
        .from('manga_sessions')
        .insert({
          fecha,
          titulo: tituloFinal,
          operario: operario.trim() || null,
          tipos_trabajo: tiposTrabajo,
          producto_dosis: productoDosis.trim() || null,
          lote_producto: loteProducto.trim() || null,
          evento_sanitario_id: eventoSanitarioId ? Number(eventoSanitarioId) : null,
          tarea_campo_id: tareaCampoId ? Number(tareaCampoId) : null,
          rodeos_resumen: rodeosResumen,
          anomalias: {
            duplicadas_lectura: parsedRead.duplicatesInRead,
            bajas_detectadas: parsedRead.bajas.map((b) => b.code),
            no_encontradas: parsedRead.noEncontradas.map((n) => n.code),
            huecos: parsedRead.huecos,
          },
          total_leidas: parsedRead.uniqueCodes.length,
          total_nuevas_colocadas: nuevasColocadas,
          observaciones: obsGeneral.trim() || null,
        })
        .select()
        .single();
      if (sessErr) throw sessErr;

      // 5. Insertar ítems de la sesión en chunks
      if (itemsToInsert.length > 0) {
        const rowsWithSess = itemsToInsert.map((it) => ({ ...it, session_id: sessData.id }));
        for (let i = 0; i < rowsWithSess.length; i += 200) {
          const { error: itErr } = await supabase
            .from('manga_session_items')
            .insert(rowsWithSess.slice(i, i + 200));
          if (itErr) throw itErr;
        }
      }

      // 6. Vínculos opcionales: Plan Sanitario y Cuaderno de Campo
      if (eventoSanitarioId) {
        await supabase
          .from('eventos_sanitarios')
          .update({ realizado: true, estado: 'Realizado' })
          .eq('id', Number(eventoSanitarioId));
      }
      if (tareaCampoId) {
        await supabase
          .from('tareas_campo')
          .update({ completada: true, estado: 'completada' })
          .eq('id', Number(tareaCampoId));
      } else if (crearNotaCuaderno) {
        const obsEnc = encodeTareaObservaciones(
          `Sesión de Manga (${parsedRead.uniqueCodes.length} leídas · ${nuevasColocadas} nuevas). ${productoDosis ? `Producto: ${productoDosis}. ` : ''}${obsGeneral}`,
          { tipo_registro: 'Hacienda & Sanidad', agendar_calendario: true, ambito_ejecucion: 'Empleados' }
        );
        await supabase.from('tareas_campo').insert({
          titulo: `Manga: ${tituloFinal}`,
          categoria: 'Sanidad',
          prioridad: 'Media',
          fecha_limite: fecha,
          estado: 'completada',
          completada: true,
          observaciones: obsEnc,
        });
      }

      notify?.(
        `Sesión guardada: ${nuevasColocadas} nuevas colocadas (EN_CAJA → PUESTA_CAMPO) · ${reasignadas} reasignadas de rodeo · ${sinCambios} lecturas sin cambios.`,
        'success'
      );
      try {
        localStorage.removeItem(MANGA_DRAFT_KEY);
      } catch {
        // ignore
      }
      setShowWizard(false);
      setRawScanText('');
      setTitulo('');
      setGroupConfigs({});
      setIndividualNotes({});
      await loadSessions();
      await onRefresh?.({ silent: true });
    } catch (err) {
      notify?.(`Error guardando sesión de manga: ${err.message}`, 'error');
    } finally {
      setSavingSession(false);
    }
  };

  const openSessionDetail = async (sess) => {
    setDetailSession(sess);
    setDetailItems([]);
    setLoadingDetail(true);
    try {
      const { data, error } = await supabase
        .from('manga_session_items')
        .select('*')
        .eq('session_id', sess.id)
        .order('caravana', { ascending: true });
      if (!error) setDetailItems(data || []);
    } finally {
      setLoadingDetail(false);
    }
  };

  // Exportar CSV seguro preservando cero inicial (="0320...")
  const handleExportCsv = (sess, items) => {
    const header = [
      'caravana',
      'estado_accion',
      'rodeo_origen',
      'rodeo_destino',
      'caja_lote',
      'fecha',
      'trabajos',
      'producto_dosis',
      'cc_lote',
      'nota_individual',
    ];
    const resumenMap = new Map((sess.rodeos_resumen || []).map((r) => [String(r.rodeo_nombre), r]));
    const rows = (items || []).map((it) => {
      const rSum = resumenMap.get(String(it.rodeo_destino_nombre || ''));
      const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
      return [
        `="${it.caravana}"`,
        esc(it.estado_accion),
        esc(it.rodeo_origen_nombre || ''),
        esc(it.rodeo_destino_nombre || ''),
        esc(it.caja_label || ''),
        esc(formatFechaAR(sess.fecha)),
        esc((sess.tipos_trabajo || []).join(' / ')),
        esc(sess.producto_dosis || ''),
        esc(it.cc_individual ?? rSum?.cc ?? ''),
        esc(it.nota_individual || ''),
      ].join(',');
    });
    const csv = '\uFEFF' + [header.join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Manga_San_Jose_${sess.fecha || 'sesion'}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    notify?.('CSV de manga descargado (ceros iniciales preservados).', 'success');
  };

  // Exportar PDF A4 legible usando PDF_PRINT_LAYOUT
  const handleExportPdf = async (sess, items) => {
    try {
      const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
      const logoDataUrl = await getEcoLogoDataUrl();
      const L = PDF_PRINT_LAYOUT;
      const x0 = L.marginX;
      const cw = L.contentWidth;

      let y = drawCompactPrintHeader(doc, {
        title: `SESIÓN DE MANGA — ${sess.titulo}`,
        subtitle: `${(sess.tipos_trabajo || []).join(' · ')}${sess.producto_dosis ? ` · ${sess.producto_dosis}` : ''}`,
        metaRight: [`Fecha: ${formatFechaAR(sess.fecha)}`, `${sess.total_leidas} leídas · ${sess.total_nuevas_colocadas} nuevas`],
        logoDataUrl,
      });

      // Resumen por rodeo
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(L.fontSize.sectionHeader);
      doc.setTextColor(...L.colors.accent);
      doc.text('1. RESUMEN POR RODEO', x0, y);
      y += 5.5;

      (sess.rodeos_resumen || []).forEach((r) => {
        if (y > L.pageHeight - 24) {
          doc.addPage();
          y = L.marginTop + 6;
        }
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(L.fontSize.body);
        doc.setTextColor(...L.colors.primary);
        doc.text(
          `${r.rodeo_nombre}: ${r.leidas || 0} leídas${r.nuevas_colocadas ? ` · ${r.nuevas_colocadas} nuevas` : ''}${r.cc ? ` · CC ${r.cc}` : ''}${r.peso_prom ? ` · ${r.peso_prom} kg` : ''}`,
          x0 + 2,
          y
        );
        y += L.bodyLineHeight;
      });

      // Listado de caravanas en 4 columnas compactas
      y += 4;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(L.fontSize.sectionHeader);
      doc.setTextColor(...L.colors.accent);
      doc.text(`2. LISTADO DE CARAVANAS (${items.length})`, x0, y);
      y += 5.5;

      const colW = cw / 4;
      doc.setFont('courier', 'normal');
      doc.setFontSize(8.5);
      doc.setTextColor(...L.colors.primary);
      items.forEach((it, idx) => {
        const col = idx % 4;
        if (col === 0 && idx > 0) y += 4.6;
        if (y > L.pageHeight - 18) {
          doc.addPage();
          y = L.marginTop + 8;
        }
        doc.text(String(it.caravana || ''), x0 + col * colW, y);
      });

      applyEcoFooters(doc);
      doc.save(`Manga_San_Jose_${sess.fecha || 'sesion'}.pdf`);
      notify?.('PDF de Sesión de Manga descargado.', 'success');
    } catch (err) {
      notify?.(`Error generando PDF: ${err.message}`, 'error');
    }
  };

  const filteredSessions = useMemo(() => {
    return (sessions || []).filter((s) => {
      if (filterRodeoId) {
        const matchR = (s.rodeos_resumen || []).some((r) => String(r.rodeo_id) === String(filterRodeoId));
        if (!matchR) return false;
      }
      if (filterTipoTrabajo && !(s.tipos_trabajo || []).includes(filterTipoTrabajo)) {
        return false;
      }
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const hay = `${s.titulo || ''} ${s.producto_dosis || ''} ${s.operario || ''} ${JSON.stringify(s.rodeos_resumen || [])}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [sessions, filterRodeoId, filterTipoTrabajo, searchQuery]);

  return (
    <div className="space-y-4">
      {/* Banner amable si faltan tablas en Supabase */}
      {tableMissing && (
        <div className="p-4 rounded-2xl bg-amber-50 border border-amber-300 space-y-2">
          <div className="flex items-start justify-between gap-3 flex-wrap">
            <div className="space-y-1">
              <div className="text-sm font-black text-amber-950 flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 text-amber-700" />
                <span>Falta crear las tablas de Sesión de Manga en Supabase</span>
              </div>
              <p className="text-xs text-amber-900">
                Copiá y ejecutá el SQL en Supabase SQL Editor para activar el guardado de sesiones e historial por rodeo/caravana.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                navigator.clipboard?.writeText(MANGA_SQL_SETUP);
                notify?.('SQL copiado al portapapeles.', 'success');
              }}
              className="px-3 py-1.5 rounded-xl bg-amber-700 hover:bg-amber-800 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>Copiar SQL</span>
            </button>
          </div>
        </div>
      )}

      {/* Cabecera */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
            <Activity className="w-4 h-4 text-emerald-700" />
            <span>Sesiones de Manga (Multi-Rodeo · CC · Bastón)</span>
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Registrá pasadas reales de bastón sin duplicar caravanas, actualizá CC por rodeo y exportá en PDF o CSV.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowWizard(true)}
          className="px-3.5 py-2 rounded-xl bg-emerald-800 hover:bg-emerald-900 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition shadow-xs"
        >
          <Plus className="w-4 h-4" />
          <span>Nueva Sesión de Manga</span>
        </button>
      </div>

      {/* Filtros de Historial */}
      <div className="bg-white rounded-2xl border border-slate-200 p-3.5 grid grid-cols-1 sm:grid-cols-3 gap-2.5">
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Buscar título, producto o rodeo..."
            className="w-full pl-8 pr-3 py-2 rounded-xl border border-slate-200 text-xs focus:outline-none focus:border-emerald-600"
          />
        </div>
        <SearchableSelect
          options={rodeoOptions}
          value={filterRodeoId}
          onChange={setFilterRodeoId}
          placeholder="Filtrar por rodeo..."
          clearable
        />
        <SearchableSelect
          options={TIPOS_TRABAJO_MANGA.map((t) => ({ value: t, label: t }))}
          value={filterTipoTrabajo}
          onChange={setFilterTipoTrabajo}
          placeholder="Filtrar por trabajo..."
          clearable
        />
      </div>

      {/* Listado de sesiones */}
      {loading ? (
        <div className="p-8 text-center text-xs text-slate-500">Cargando sesiones de manga...</div>
      ) : filteredSessions.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center space-y-2">
          <ClipboardList className="w-8 h-8 text-slate-300 mx-auto" />
          <p className="text-xs font-semibold text-slate-600">
            Todavía no hay sesiones de manga registradas con estos filtros.
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {filteredSessions.map((sess) => (
            <div
              key={sess.id}
              onClick={() => openSessionDetail(sess)}
              className="bg-white rounded-xl border border-slate-200 hover:border-emerald-400 p-3.5 cursor-pointer transition space-y-2"
            >
              <div className="flex items-start justify-between gap-2 flex-wrap">
                <div>
                  <div className="text-sm font-black text-slate-900">{sess.titulo}</div>
                  <div className="text-[11px] text-slate-500">
                    {formatFechaAR(sess.fecha)}
                    {sess.operario ? ` · ${sess.operario}` : ''}
                    {sess.producto_dosis ? ` · ${sess.producto_dosis}` : ''}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-900 border border-emerald-200 text-[11px] font-bold tabular-nums">
                    {sess.total_leidas} leídas
                  </span>
                  {sess.total_nuevas_colocadas > 0 && (
                    <span className="px-2 py-0.5 rounded-full bg-blue-50 text-blue-900 border border-blue-200 text-[11px] font-bold tabular-nums">
                      +{sess.total_nuevas_colocadas} nuevas
                    </span>
                  )}
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {(sess.rodeos_resumen || []).map((r, i) => (
                  <span
                    key={`${r.rodeo_nombre}-${i}`}
                    className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[10.5px] font-semibold"
                  >
                    {r.rodeo_nombre} ({r.leidas || r.nuevas_colocadas} cab.{r.cc ? ` · CC ${r.cc}` : ''})
                  </span>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* MODAL DETALLE DE SESIÓN */}
      {detailSession && (
        <div
          className="fixed inset-0 z-[1050] bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
          onClick={() => setDetailSession(null)}
        >
          <div
            className="bg-white w-full max-w-2xl max-h-[90vh] rounded-2xl shadow-2xl border border-slate-200 flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-start justify-between gap-2">
              <div>
                <h3 className="text-base font-black text-slate-900">{detailSession.titulo}</h3>
                <p className="text-xs text-slate-500">
                  {formatFechaAR(detailSession.fecha)} · {(detailSession.tipos_trabajo || []).join(' · ')}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDetailSession(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto space-y-4">
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => handleExportPdf(detailSession, detailItems)}
                  className="px-3 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <FileDown className="w-3.5 h-3.5" />
                  <span>Exportar PDF A4</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleExportCsv(detailSession, detailItems)}
                  className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  <span>Exportar CSV (0 inicial seguro)</span>
                </button>
              </div>

              <div className="space-y-2">
                <div className="text-xs font-extrabold text-slate-800">Rodeos participantes</div>
                {(detailSession.rodeos_resumen || []).map((r, i) => (
                  <div key={i} className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs flex justify-between flex-wrap gap-2">
                    <span className="font-bold text-slate-900">{r.rodeo_nombre}</span>
                    <span className="text-slate-600 tabular-nums">
                      {r.leidas} leídas {r.nuevas_colocadas ? `· +${r.nuevas_colocadas} nuevas` : ''}{' '}
                      {r.cc ? `· CC ${r.cc}` : ''} {r.peso_prom ? `· ${r.peso_prom} kg` : ''}
                    </span>
                  </div>
                ))}
              </div>

              <div className="space-y-1.5">
                <div className="text-xs font-extrabold text-slate-800">
                  Caravanas registradas ({loadingDetail ? '...' : detailItems.length})
                </div>
                <div className="max-h-60 overflow-y-auto grid grid-cols-2 sm:grid-cols-3 gap-1.5 p-2 rounded-xl bg-slate-50 border border-slate-200 font-mono text-[11px]">
                  {detailItems.map((it) => (
                    <div key={it.id} className="px-2 py-1 rounded bg-white border border-slate-200 truncate">
                      {it.caravana}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* WIZARD NUEVA SESIÓN DE MANGA */}
      {showWizard && (
        <div
          className="fixed inset-0 z-[1050] bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
          onClick={() => !savingSession && setShowWizard(false)}
        >
          <div
            className="bg-white w-full max-w-3xl max-h-[92vh] rounded-2xl shadow-2xl border border-slate-200 flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-2">
              <h3 className="text-base font-black text-slate-900">Nueva Sesión de Manga</h3>
              <button
                type="button"
                onClick={() => setShowWizard(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-5">
              {/* PASO A — Datos del trabajo */}
              <div className="space-y-3">
                <div className="text-xs font-black uppercase tracking-wider text-emerald-800">
                  Paso A · Datos del trabajo
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">Fecha</label>
                    <input
                      type="date"
                      value={fecha}
                      onChange={(e) => setFecha(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">Título / Referencia</label>
                    <input
                      type="text"
                      value={titulo}
                      onChange={(e) => setTitulo(e.target.value)}
                      placeholder="Ej: Vacunación / Revisación 28/12"
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">Operario / Responsable</label>
                    <input
                      type="text"
                      value={operario}
                      onChange={(e) => setOperario(e.target.value)}
                      placeholder="Opcional"
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {TIPOS_TRABAJO_MANGA.map((t) => {
                    const on = tiposTrabajo.includes(t);
                    return (
                      <button
                        key={t}
                        type="button"
                        onClick={() =>
                          setTiposTrabajo((prev) =>
                            prev.includes(t) ? prev.filter((x) => x !== t) : [...prev, t]
                          )
                        }
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border cursor-pointer transition ${
                          on
                            ? 'bg-emerald-800 text-white border-emerald-800'
                            : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        {t}
                      </button>
                    );
                  })}
                </div>

                {(tiposTrabajo.includes('Vacunación') || tiposTrabajo.includes('Antiparasitario')) && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <input
                      type="text"
                      value={productoDosis}
                      onChange={(e) => setProductoDosis(e.target.value)}
                      placeholder="Producto y dosis (ej. Ivermectina 1% · 1ml/50kg)"
                      className="px-3 py-2 rounded-xl border border-slate-200 text-xs"
                    />
                    <input
                      type="text"
                      value={loteProducto}
                      onChange={(e) => setLoteProducto(e.target.value)}
                      placeholder="Lote / Vencimiento (opcional)"
                      className="px-3 py-2 rounded-xl border border-slate-200 text-xs"
                    />
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <SearchableSelect
                    label="Vincular con Plan Sanitario (opcional)"
                    options={sanidadOptions}
                    value={eventoSanitarioId}
                    onChange={setEventoSanitarioId}
                    placeholder="Marcar protocolo como Realizado..."
                    clearable
                  />
                  <SearchableSelect
                    label="Vincular con Tarea de Cuaderno (opcional)"
                    options={tareaOptions}
                    value={tareaCampoId}
                    onChange={setTareaCampoId}
                    placeholder="Marcar tarea como Completada..."
                    clearable
                  />
                </div>
                {!tareaCampoId && (
                  <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={crearNotaCuaderno}
                      onChange={(e) => setCrearNotaCuaderno(e.target.checked)}
                      className="rounded border-slate-300 text-emerald-700"
                    />
                    <span>Crear registro automático de trabajo realizado en Cuaderno (Hacienda & Sanidad)</span>
                  </label>
                )}
              </div>

              {/* PASO B — Lectura de bastón */}
              <div className="space-y-2.5 pt-3 border-t border-slate-200">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-black uppercase tracking-wider text-emerald-800">
                    Paso B · Lectura de bastón (pegar o subir CSV/TXT)
                  </span>
                  <label className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer">
                    <Upload className="w-3.5 h-3.5" />
                    <span>Subir .csv / .txt</span>
                    <input type="file" accept=".csv,.txt" className="hidden" onChange={handleUploadFile} />
                  </label>
                </div>
                <textarea
                  rows={4}
                  value={rawScanText}
                  onChange={(e) => setRawScanText(e.target.value)}
                  placeholder="Pegá los números leídos (14 o 15 dígitos, separados por salto de línea, coma o espacio)..."
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono text-xs focus:outline-none focus:border-emerald-600"
                />
                {parsedRead.uniqueCodes.length > 0 && (
                  <div className="flex flex-wrap gap-2 text-[11px] font-bold">
                    <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-900 border border-emerald-200">
                      {parsedRead.uniqueCodes.length} únicas normalizadas (15 dígitos)
                    </span>
                    {parsedRead.duplicatesInRead.length > 0 && (
                      <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-900 border border-amber-200">
                        {parsedRead.duplicatesInRead.length} repetida(s) en lectura
                      </span>
                    )}
                    {parsedRead.bajas.length > 0 && (
                      <span className="px-2 py-0.5 rounded-full bg-rose-50 text-rose-900 border border-rose-200">
                        {parsedRead.bajas.length} dada(s) de baja
                      </span>
                    )}
                    {parsedRead.noEncontradas.length > 0 && (
                      <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 border border-slate-300">
                        {parsedRead.noEncontradas.length} no encontrada(s) en padrón
                      </span>
                    )}
                    {parsedRead.huecos.length > 0 && (
                      <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200">
                        {parsedRead.huecos.length} hueco(s) correlativos
                      </span>
                    )}
                  </div>
                )}
              </div>

              {/* PASO C — Acciones por grupo (Multi-rodeo + Disponibles) */}
              {(parsedRead.rodeoGroups.length > 0 || parsedRead.disponibles.length > 0) && (
                <div className="space-y-3 pt-3 border-t border-slate-200">
                  <div className="text-xs font-black uppercase tracking-wider text-emerald-800">
                    Paso C · Acciones por grupo ({parsedRead.rodeoGroups.length} rodeo(s) detectado(s))
                  </div>

                  {parsedRead.rodeoGroups.map((grp) => {
                    const cfg = groupConfigs[grp.key] || {};
                    const isExp = expandedGroupKey === grp.key;
                    return (
                      <div key={grp.key} className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <div className="text-xs font-black text-slate-900">
                            {grp.rodeoNombre} <span className="text-emerald-800">({grp.items.length} cab.)</span>
                          </div>
                          <button
                            type="button"
                            onClick={() => setExpandedGroupKey(isExp ? null : grp.key)}
                            className="text-[11px] font-bold text-slate-600 hover:text-slate-900 inline-flex items-center gap-1 cursor-pointer"
                          >
                            <span>{isExp ? 'Ocultar animales' : 'Notas individuales'}</span>
                            {isExp ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                          </button>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                          <input
                            type="number"
                            step="0.5"
                            min="1"
                            max="5"
                            value={cfg.cc || ''}
                            onChange={(e) =>
                              setGroupConfigs((p) => ({ ...p, [grp.key]: { ...cfg, cc: e.target.value } }))
                            }
                            placeholder="CC (1.0 - 5.0)"
                            className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs"
                          />
                          <input
                            type="number"
                            value={cfg.peso_prom || ''}
                            onChange={(e) =>
                              setGroupConfigs((p) => ({ ...p, [grp.key]: { ...cfg, peso_prom: e.target.value } }))
                            }
                            placeholder="Peso prom. (kg)"
                            className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs"
                          />
                          <select
                            value={cfg.accion || 'mantener'}
                            onChange={(e) =>
                              setGroupConfigs((p) => ({ ...p, [grp.key]: { ...cfg, accion: e.target.value } }))
                            }
                            className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold"
                          >
                            <option value="mantener">Mantener en su rodeo</option>
                            <option value="mover">Mover grupo a otro rodeo</option>
                          </select>
                          {cfg.accion === 'mover' ? (
                            <SearchableSelect
                              options={rodeoOptions}
                              value={cfg.destinoRodeoId || ''}
                              onChange={(val) =>
                                setGroupConfigs((p) => ({ ...p, [grp.key]: { ...cfg, destinoRodeoId: val } }))
                              }
                              placeholder="Rodeo destino..."
                            />
                          ) : (
                            <input
                              type="text"
                              value={cfg.observaciones || ''}
                              onChange={(e) =>
                                setGroupConfigs((p) => ({ ...p, [grp.key]: { ...cfg, observaciones: e.target.value } }))
                              }
                              placeholder="Obs. del lote..."
                              className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs"
                            />
                          )}
                        </div>

                        {isExp && (
                          <div className="max-h-40 overflow-y-auto space-y-1 pt-1">
                            {grp.items.map((it) => (
                              <div key={it.code} className="flex items-center gap-2 text-[11px]">
                                <span className="font-mono text-slate-700 shrink-0">{it.code}</span>
                                <input
                                  type="text"
                                  value={individualNotes[it.code]?.nota || ''}
                                  onChange={(e) =>
                                    setIndividualNotes((p) => ({
                                      ...p,
                                      [it.code]: { ...(p[it.code] || {}), nota: e.target.value },
                                    }))
                                  }
                                  placeholder="Nota puntual (ej. vaca renga)..."
                                  className="flex-1 px-2 py-1 rounded border border-slate-200 bg-white text-[11px]"
                                />
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}

                  {parsedRead.disponibles.length > 0 && (
                    <div className="p-3 rounded-xl bg-blue-50/60 border border-blue-200 space-y-2">
                      <div className="text-xs font-black text-blue-950">
                        Disponibles / Nuevas para colocar ({parsedRead.disponibles.length} un.)
                      </div>
                      <SearchableSelect
                        label="Asignar estas caravanas nuevas al rodeo:"
                        options={rodeoOptions}
                        value={nuevasRodeoId}
                        onChange={setNuevasRodeoId}
                        placeholder="Elegir rodeo destino..."
                      />
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={savingSession}
                onClick={() => setShowWizard(false)}
                className="px-3.5 py-2 rounded-xl bg-white border border-slate-300 text-slate-700 text-xs font-bold cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={savingSession || parsedRead.uniqueCodes.length === 0}
                onClick={handleSaveSession}
                className="px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>{savingSession ? 'Guardando...' : 'Guardar Sesión de Manga'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
