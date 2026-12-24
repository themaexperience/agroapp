// src/components/CaravanasManagerModal.jsx
// Asistente de Caravanas SENASA en 2 Pasos:
// PASO 1: Carga & Detección Flexible (Texto / Archivo CSV-XLSX-TXT-PDF / Rango)
// PASO 2: Confirmación & Destino Atómico (Alta Stock / Asignar a Rodeo / Salida Venta-Baja)

import React, { useState, useMemo, useEffect, useRef } from 'react';
import * as XLSX from 'xlsx';
import {
  Tag,
  X,
  Upload,
  CheckCircle2,
  ArrowRight,
  ArrowLeft,
  FileText,
  Trash2,
  Check,
  Package,
  Truck,
  Layers,
  Hash,
  ClipboardPaste,
  FileSpreadsheet,
  Search,
  AlertTriangle,
} from 'lucide-react';
import { supabase } from '../lib/supabase.js';
import { confirmAction } from './ConfirmDialog.jsx';
import { useActionHistory } from '../context/ActionHistoryContext.jsx';

// ============================================================================
// HELPERS DE DETECCIÓN Y NORMALIZACIÓN DE CARAVANAS
// ============================================================================

function normalizeCode(raw) {
  let clean = String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/^['"`(]+|[)'"`,.;:]+$/g, '')
    .replace(/[\s-]+/g, '');
  // Normalización obligatoria SENASA: si tiene 14 dígitos empezando con 320, agregar 0 inicial (15 dígitos)
  if (/^320\d{11}$/.test(clean)) {
    clean = clean.padStart(15, '0');
  }
  return clean;
}

function isValidCaravanaToken(token) {
  if (!token || token.length < 2 || token.length > 24) return false;
  // Descartar fechas tipo 2026-12-08 o 08/12/2026
  if (/^\d{4}[-/]\d{2}[-/]\d{2}$/.test(token) || /^\d{2}[-/]\d{2}[-/]\d{4}$/.test(token)) {
    return false;
  }
  // Descartar palabras puramente alfabéticas (encabezados como CARAVANA, RODEO, TOTAL, etc.)
  if (!/\d/.test(token)) return false;
  // Aceptar números (mínimo 2 dígitos) o códigos alfanuméricos SENASA (ej: SJ001-0123, AR1234, A045)
  if (/^\d{2,15}$/.test(token)) return true;
  if (/^[A-Z0-9]{1,8}[-_]?[A-Z0-9]*\d{2,12}$/.test(token)) return true;
  return false;
}

export function expandirRangoCaravanas(desdeStr, hastaStr, prefijo = '') {
  const pref = String(prefijo || '').trim().toUpperCase();
  const d = normalizeCode(desdeStr);
  const h = normalizeCode(hastaStr);
  if (!d) return [];
  if (!h || d === h) return [pref ? `${pref}${d}` : d];

  const mD = d.match(/^(.*?)(\d+)$/);
  const mH = h.match(/^(.*?)(\d+)$/);

  if (mD && mH && mD[1] === mH[1]) {
    const innerPref = mD[1];
    const nD = parseInt(mD[2], 10);
    const nH = parseInt(mH[2], 10);
    const padLen = mD[2].length;
    if (!Number.isNaN(nD) && !Number.isNaN(nH) && nH >= nD) {
      const maxCount = Math.min(nH - nD + 1, 2000);
      const list = [];
      for (let i = 0; i < maxCount; i++) {
        const numStr = String(nD + i).padStart(padLen, '0');
        list.push(`${pref}${innerPref}${numStr}`);
      }
      return list;
    }
  }
  return [pref ? `${pref}${d}` : d, pref ? `${pref}${h}` : h];
}

export function extractCaravanasFromText(rawText) {
  if (!rawText) return [];
  const tokens = String(rawText).split(/[\n\r,;\t|\s]+/);
  const seen = new Set();
  const result = [];

  for (const rawTok of tokens) {
    const tok = normalizeCode(rawTok);
    if (!tok) continue;

    // Soporte de rango inline tipo 1001..1020
    if (tok.includes('..')) {
      const [a, b] = tok.split('..');
      const expanded = expandirRangoCaravanas(a, b);
      for (const code of expanded) {
        if (!seen.has(code)) {
          seen.add(code);
          result.push(code);
        }
      }
      continue;
    }

    if (isValidCaravanaToken(tok) && !seen.has(tok)) {
      seen.add(tok);
      result.push(tok);
    }
  }
  return result;
}

function mapCategoriaToRodeoColumn(categoria = '') {
  const c = String(categoria || '').toLowerCase();
  if (c.includes('vaquill')) return 'vaquillonas_reposicion';
  if (c.includes('cut') || c.includes('descarte')) return 'vacas_cut';
  if (c.includes('torito')) return 'toritos';
  if (c.includes('toro')) return 'toros_padres';
  if (c.includes('ternero') || c.includes('mam')) return 'terneros';
  return 'vacas';
}

function resolveInitialDestino(initialTab) {
  if (initialTab === 'alta_compra') return 'alta_stock';
  if (initialTab === 'buscador_sigsa') return 'salida_baja';
  return 'asignar_rodeo';
}

// ============================================================================
// COMPONENTE PRINCIPAL: ASISTENTE EN 2 PASOS
// ============================================================================

export default function CaravanasManagerModal({
  isOpen,
  onClose,
  animales = [],
  cajasCaravanas = [],
  rodeos = [],
  potreros = [],
  fechaOperacion = '',
  initialRodeo = null,
  initialTab = 'colocacion_manga',
  onRefresh,
  notify,
}) {
  const todayIso = fechaOperacion || new Date().toISOString().slice(0, 10);

  // Paso actual del asistente: 1 (Carga y detección) | 2 (Confirmación y destino)
  const [step, setStep] = useState(1);

  // Modo de carga en Paso 1: 'texto' | 'archivo' | 'rango'
  const [inputMode, setInputMode] = useState('texto');
  const [rawText, setRawText] = useState('');
  const [rangoPrefijo, setRangoPrefijo] = useState('');
  const [rangoDesde, setRangoDesde] = useState('');
  const [rangoHasta, setRangoHasta] = useState('');
  const [parsingFile, setParsingFile] = useState(false);
  const [lastFileName, setLastFileName] = useState('');
  const [chipSearch, setChipSearch] = useState('');
  const fileInputRef = useRef(null);

  // Listado unificado de caravanas únicas detectadas
  const [detectedList, setDetectedList] = useState([]);

  // Paso 2 — Acción / Destino seleccionado: 'alta_stock' | 'asignar_rodeo' | 'salida_baja'
  const [destino, setDestino] = useState(() => resolveInitialDestino(initialTab));
  const [saving, setSaving] = useState(false);
  const { recordAction } = useActionHistory();

  // Datos para Destino A: Alta a Stock de Caravanas
  const [stockForm, setStockForm] = useState({
    caja_numero: '',
    marca: 'Allflex SENASA',
    color_tipo: 'Amarilla Botón / Tarjeta',
    cuig: 'SJ001',
    fecha_compra: todayIso,
    proveedor: '',
    observaciones: '',
  });

  // Datos para Destino B: Asignar / Mover a Rodeo o Potrero
  const [rodeoForm, setRodeoForm] = useState({
    rodeo_id: initialRodeo?.id != null ? String(initialRodeo.id) : '',
    potrero_numero: initialRodeo?.potrero_numero != null ? String(initialRodeo.potrero_numero) : '',
    categoria: 'Terneros',
    caja_origen_id: '',
    fecha_colocacion: todayIso,
    observaciones: '',
  });

  // Datos para Destino C: Salida por Venta / Baja
  const [bajaForm, setBajaForm] = useState({
    motivo: 'Venta', // 'Venta' | 'Muerte' | 'Descarte'
    fecha: todayIso,
    comprador_destino: '',
    dte_numero: '',
    rodeo_id: initialRodeo?.id != null ? String(initialRodeo.id) : '',
    categoria: 'Terneros',
    descontar_hacienda: true,
    observaciones: '',
  });

  // Resetear al abrir o cambiar contexto inicial
  useEffect(() => {
    if (!isOpen) return;
    setStep(1);
    setDestino(resolveInitialDestino(initialTab));
    if (initialRodeo?.id != null) {
      setRodeoForm((prev) => ({
        ...prev,
        rodeo_id: String(initialRodeo.id),
        potrero_numero:
          initialRodeo.potrero_numero != null ? String(initialRodeo.potrero_numero) : prev.potrero_numero,
      }));
      setBajaForm((prev) => ({ ...prev, rodeo_id: String(initialRodeo.id) }));
    }
  }, [isOpen, initialTab, initialRodeo]);

  // Mapa rápido de animales existentes por código de caravana
  const animalesByCode = useMemo(() => {
    const map = {};
    (animales || []).forEach((a) => {
      const key = normalizeCode(a.caravana);
      if (key) map[key] = a;
    });
    return map;
  }, [animales]);

  // Caravanas filtradas para vista previa en chips
  const filteredChips = useMemo(() => {
    const q = chipSearch.trim().toUpperCase();
    if (!q) return detectedList;
    return detectedList.filter((c) => c.includes(q));
  }, [detectedList, chipSearch]);

  // Resumen de cruce contra animales existentes (útil para Paso 2)
  const matchSummary = useMemo(() => {
    let existentesActivas = 0;
    let nuevas = 0;
    const rodeosDetectados = {};
    detectedList.forEach((code) => {
      const anim = animalesByCode[code];
      if (anim) {
        const est = String(anim.estado_caravana || anim.estado || '').toUpperCase();
        if (!est.includes('BAJA') && !est.includes('VENTA') && !est.includes('MUERTE')) {
          existentesActivas++;
        }
        const rName = anim.rodeo || 'Sin rodeo';
        rodeosDetectados[rName] = (rodeosDetectados[rName] || 0) + 1;
      } else {
        nuevas++;
      }
    });
    return { existentesActivas, nuevas, rodeosDetectados };
  }, [detectedList, animalesByCode]);

  if (!isOpen) return null;

  // Fusionar códigos nuevos sin duplicados
  function mergeDetectedCodes(codes, replace = false) {
    setDetectedList((prev) => {
      const base = replace ? [] : prev;
      const seen = new Set(base);
      const next = [...base];
      for (const c of codes) {
        const clean = normalizeCode(c);
        if (clean && !seen.has(clean)) {
          seen.add(clean);
          next.push(clean);
        }
      }
      return next;
    });
  }

  function handleRemoveChip(code) {
    setDetectedList((prev) => prev.filter((c) => c !== code));
  }

  // Modo 1A: Detectar desde texto pegado
  function handleTextChange(val) {
    setRawText(val);
    const extracted = extractCaravanasFromText(val);
    setDetectedList(extracted);
  }

  // Modo 1B: Parsear archivo (.csv, .xlsx, .xls, .txt, .pdf)
  async function handleFileUpload(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    setParsingFile(true);
    setLastFileName(file.name);
    try {
      const ext = file.name.split('.').pop().toLowerCase();
      let extractedText = '';

      if (ext === 'csv' || ext === 'txt') {
        extractedText = await file.text();
      } else if (ext === 'xlsx' || ext === 'xls') {
        const buf = await file.arrayBuffer();
        const wb = XLSX.read(buf, { type: 'array' });
        const parts = [];
        wb.SheetNames.forEach((sheetName) => {
          const ws = wb.Sheets[sheetName];
          const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' });
          rows.forEach((row) => {
            if (Array.isArray(row)) parts.push(row.join(' '));
          });
        });
        extractedText = parts.join('\n');
      } else if (ext === 'pdf') {
        const pdfLib = typeof window !== 'undefined' ? window.pdfjsLib : null;
        if (!pdfLib) {
          throw new Error('El lector de PDF no está disponible en este navegador. Probá exportando a CSV/Excel.');
        }
        const buf = await file.arrayBuffer();
        const pdf = await pdfLib.getDocument({ data: buf }).promise;
        const pageTexts = [];
        for (let p = 1; p <= pdf.numPages; p++) {
          const page = await pdf.getPage(p);
          const content = await page.getTextContent();
          pageTexts.push(content.items.map((it) => it.str).join(' '));
        }
        extractedText = pageTexts.join('\n');
      } else {
        throw new Error('Formato no soportado. Usá .csv, .xlsx, .txt o .pdf.');
      }

      const codes = extractCaravanasFromText(extractedText);
      if (codes.length === 0) {
        notify?.(
          'No se detectaron códigos de caravana legibles en el archivo (si es un PDF escaneado como imagen, copiá el listado o usá CSV/Excel).',
          'warning'
        );
      } else {
        mergeDetectedCodes(codes, false);
        notify?.(`${codes.length} caravanas únicas extraídas de "${file.name}".`, 'success');
      }
    } catch (err) {
      notify?.(`Error leyendo archivo: ${err.message}`, 'error');
    } finally {
      setParsingFile(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }

  // Modo 1C: Generar secuencia por rango
  function handleGenerarRango() {
    if (!rangoDesde.trim()) {
      notify?.('Ingresá el número "Desde" para generar la secuencia.', 'error');
      return;
    }
    const generated = expandirRangoCaravanas(rangoDesde, rangoHasta || rangoDesde, rangoPrefijo);
    if (generated.length === 0) {
      notify?.('Rango inválido. Verificá que "Hasta" sea mayor o igual a "Desde".', 'error');
      return;
    }
    mergeDetectedCodes(generated, false);
    notify?.(`Se agregaron ${generated.length} caravanas del rango generado.`, 'success');
  }

  // ============================================================================
  // EJECUCIÓN ATÓMICA DEL PASO 2
  // ============================================================================
  async function handleConfirmarPaso2(e) {
    e.preventDefault();
    if (detectedList.length === 0) {
      notify?.('No hay caravanas seleccionadas para procesar.', 'error');
      return;
    }

    setSaving(true);
    try {
      // ------------------------------------------------------------------------
      // DESTINO A: ALTA A STOCK DE CARAVANAS (cajas_caravanas)
      // ------------------------------------------------------------------------
      if (destino === 'alta_stock') {
        let numCaja = parseInt(stockForm.caja_numero, 10);
        if (Number.isNaN(numCaja) || numCaja <= 0) {
          const maxNum = (cajasCaravanas || []).reduce(
            (max, c) => Math.max(max, Number(c.caja_numero) || 0),
            0
          );
          numCaja = maxNum + 1;
        }

        const payloadCaja = {
          caja_numero: numCaja,
          marca: stockForm.marca || 'Allflex SENASA',
          color_tipo: stockForm.color_tipo || 'Amarilla Botón / Tarjeta',
          cuig: stockForm.cuig || 'SJ001',
          desde: detectedList[0],
          hasta: detectedList[detectedList.length - 1],
          cantidad: detectedList.length,
          en_stock: detectedList.length,
          usadas: 0,
          usadas_sin_detalle: 0,
          fecha_compra: stockForm.fecha_compra || todayIso,
          proveedor: stockForm.proveedor?.trim() || null,
          observaciones:
            stockForm.observaciones?.trim() ||
            `Alta de ${detectedList.length} caravanas disponibles (${detectedList[0]} a ${detectedList[detectedList.length - 1]})`,
        };

        const { error: errCaja } = await supabase.from('cajas_caravanas').insert(payloadCaja);
        if (errCaja) throw errCaja;

        notify?.(
          `✓ Alta registrada: Caja #${numCaja} con ${detectedList.length} caravanas disponibles en stock.`,
          'success'
        );
        await onRefresh?.({ silent: true });
        onClose();
        return;
      }

      // ------------------------------------------------------------------------
      // DESTINO B: ASIGNAR / MOVER A RODEO O POTRERO (animales + caja + historial)
      // ------------------------------------------------------------------------
      if (destino === 'asignar_rodeo') {
        const rodeoObj = rodeos.find((r) => String(r.id) === String(rodeoForm.rodeo_id));
        if (!rodeoObj) {
          notify?.('Seleccioná un rodeo de destino para asignar las caravanas.', 'error');
          setSaving(false);
          return;
        }

        // CANDADO DE UNICIDAD: cruzar cada caravana contra el padrón existente
        const yaBaja = [];
        const yaColocadas = [];
        const nuevas = [];

        detectedList.forEach((code) => {
          const prev = animalesByCode[code];
          if (!prev) {
            nuevas.push(code);
            return;
          }
          const st = String(prev.estado_caravana || prev.estado || '').toUpperCase();
          if (st === 'BAJA' || st.includes('BAJA') || st.includes('VENTA') || st.includes('MUERT')) {
            yaBaja.push(code);
          } else if (st === 'PUESTA_CAMPO' || st.includes('CAMPO') || st.includes('COLOCADA')) {
            yaColocadas.push(code);
          } else {
            nuevas.push(code);
          }
        });

        if (yaBaja.length > 0) {
          notify?.(
            `Bloqueado: ${yaBaja.length} caravana(s) ya figuran como Baja/Salida (${yaBaja.slice(0, 5).join(', ')}${yaBaja.length > 5 ? '...' : ''}) y no pueden volver a colocarse.`,
            'error'
          );
          setSaving(false);
          return;
        }

        if (yaColocadas.length > 0) {
          const confirmarReasignacion = await confirmAction({
            title: `⚠️ ${yaColocadas.length} caravana(s) ya están colocadas en campo`,
            description: `Ya existen colocadas: ${yaColocadas.slice(0, 6).join(', ')}${yaColocadas.length > 6 ? '...' : ''}. Si confirmás, se reasignarán al rodeo "${rodeoObj.nombre}" SIN sumar duplicados al total ni a la caja (${nuevas.length} nuevas + ${yaColocadas.length} reasignadas).`,
            confirmText: 'Confirmar / Reasignar rodeo',
            cancelText: 'Cancelar',
            variant: 'warning',
          });
          if (!confirmarReasignacion) {
            setSaving(false);
            return;
          }
        }

        const potNum =
          rodeoForm.potrero_numero !== '' && rodeoForm.potrero_numero != null
            ? parseInt(rodeoForm.potrero_numero, 10)
            : rodeoObj.potrero_numero != null
            ? parseInt(rodeoObj.potrero_numero, 10)
            : null;

        const records = detectedList.map((code) => ({
          caravana: code,
          rodeo: rodeoObj.nombre,
          categoria: rodeoForm.categoria || 'Terneros',
          potrero_actual: Number.isNaN(potNum) ? null : potNum,
          estado: 'En campo',
          estado_caravana: 'PUESTA_CAMPO',
          fecha_colocacion: rodeoForm.fecha_colocacion || todayIso,
          observaciones:
            rodeoForm.observaciones?.trim() || `Asignada a ${rodeoObj.nombre} (${rodeoForm.fecha_colocacion || todayIso})`,
        }));

        for (let i = 0; i < records.length; i += 100) {
          const chunk = records.slice(i, i + 100);
          const { error: errUpsert } = await supabase
            .from('animales')
            .upsert(chunk, { onConflict: 'caravana' });
          if (errUpsert) throw errUpsert;
        }

        // Descontar de caja origen SOLO las caravanas nuevas (nunca re-sumar ya colocadas)
        if (rodeoForm.caja_origen_id && nuevas.length > 0) {
          const cajaObj = (cajasCaravanas || []).find(
            (c) => String(c.id) === String(rodeoForm.caja_origen_id)
          );
          if (cajaObj) {
            const totalCaja = Number(cajaObj.cantidad || 0);
            const stockActual =
              cajaObj.en_stock !== undefined && cajaObj.en_stock !== null
                ? Number(cajaObj.en_stock)
                : totalCaja;
            const nuevoStock = Math.max(0, stockActual - nuevas.length);
            const nuevasUsadas = Math.min(
              totalCaja > 0 ? totalCaja : (Number(cajaObj.usadas) || 0) + nuevas.length,
              (Number(cajaObj.usadas) || 0) + nuevas.length
            );
            await supabase
              .from('cajas_caravanas')
              .update({ en_stock: nuevoStock, usadas: nuevasUsadas })
              .eq('id', cajaObj.id);
          }
        }

        // Registrar historial en movimientos_hacienda + ActionHistory global (CARAVANA_COLOCACION)
        let movCreated = null;
        try {
          const { data: movData } = await supabase
            .from('movimientos_hacienda')
            .insert({
              fecha: rodeoForm.fecha_colocacion || todayIso,
              tipo_movimiento: 'Caravaneo / Asignación',
              rodeo_id: rodeoObj.id,
              rodeo_nombre: rodeoObj.nombre,
              potrero_origen: null,
              potrero_destino: Number.isNaN(potNum) ? null : potNum,
              categoria_afectada: rodeoForm.categoria || 'Terneros',
              cantidad_cabezas: records.length,
              motivo_observaciones: `Asignación de ${records.length} caravanas SENASA (${detectedList.slice(0, 6).join(', ')}${detectedList.length > 6 ? '...' : ''}). ${rodeoForm.observaciones || ''}`.trim(),
            })
            .select('*')
            .single();
          movCreated = movData || null;
        } catch (histErr) {
          console.warn('Historial caravaneo:', histErr);
        }

        const beforeRowsSnap = detectedList
          .map((code) => animalesByCode[code])
          .filter(Boolean);
        recordAction?.({
          action_type: 'CARAVANA_COLOCACION',
          label: `Colocación de ${records.length} caravanas en ${rodeoObj.nombre}`,
          module: 'caravanas',
          before_data: { rows: beforeRowsSnap },
          after_data: {
            rows: records,
            inserted_codes: nuevas,
            timeline_event: movCreated,
          },
          timeline_event_id: movCreated?.id || null,
        });

        notify?.(
          `✓ ${records.length} caravanas asignadas al rodeo "${rodeoObj.nombre}" y registradas en historial.`,
          'success'
        );
        await onRefresh?.({ silent: true });
        onClose();
        return;
      }

      // ------------------------------------------------------------------------
      // DESTINO C: SALIDA POR VENTA / BAJA (atómico: animales + rodeos + historial)
      // ------------------------------------------------------------------------
      if (destino === 'salida_baja') {
        const estadoCaravanaFinal = bajaForm.motivo === 'Muerte' ? 'BAJA_MUERTE' : 'BAJA_VENTA';
        const fallbackRodeo = rodeos.find((r) => String(r.id) === String(bajaForm.rodeo_id)) || null;
        const obsTexto = [
          bajaForm.comprador_destino ? `Destino/Comprador: ${bajaForm.comprador_destino.trim()}` : '',
          bajaForm.dte_numero ? `DT-e: ${bajaForm.dte_numero.trim()}` : '',
          bajaForm.observaciones?.trim() || '',
        ]
          .filter(Boolean)
          .join(' · ');

        // 1. Marcar caravanas como Baja en tabla animales (upsert para cubrir también códigos no cargados previamente)
        const bajaRecords = detectedList.map((code) => {
          const prev = animalesByCode[code];
          return {
            caravana: code,
            rodeo: prev?.rodeo || fallbackRodeo?.nombre || 'Sin asignar',
            categoria: prev?.categoria || bajaForm.categoria || 'Terneros',
            potrero_actual: prev?.potrero_actual ?? fallbackRodeo?.potrero_numero ?? null,
            estado: 'Baja',
            estado_caravana: estadoCaravanaFinal,
            dte_numero: bajaForm.dte_numero?.trim() || null,
            motivo_baja: bajaForm.motivo,
            observaciones: obsTexto || `Baja por ${bajaForm.motivo} (${bajaForm.fecha || todayIso})`,
          };
        });

        for (let i = 0; i < bajaRecords.length; i += 100) {
          const chunk = bajaRecords.slice(i, i + 100);
          const { error: errBaja } = await supabase
            .from('animales')
            .upsert(chunk, { onConflict: 'caravana' });
          if (errBaja) throw errBaja;
        }

        // 2. Descontar cabezas de los rodeos afectados (si descontar_hacienda está activo)
        const descuentosPorRodeo = {}; // { [rodeoId]: { rodeoObj, counts: { [col]: n }, total: n } }
        if (bajaForm.descontar_hacienda) {
          bajaRecords.forEach((rec) => {
            const rodeoMatch =
              rodeos.find(
                (r) =>
                  (r.nombre || '').trim().toUpperCase() === (rec.rodeo || '').trim().toUpperCase()
              ) || fallbackRodeo;
            if (!rodeoMatch) return;
            const col = mapCategoriaToRodeoColumn(rec.categoria || bajaForm.categoria);
            if (!descuentosPorRodeo[rodeoMatch.id]) {
              descuentosPorRodeo[rodeoMatch.id] = { rodeoObj: rodeoMatch, counts: {}, total: 0 };
            }
            descuentosPorRodeo[rodeoMatch.id].counts[col] =
              (descuentosPorRodeo[rodeoMatch.id].counts[col] || 0) + 1;
            descuentosPorRodeo[rodeoMatch.id].total += 1;
          });

          for (const entry of Object.values(descuentosPorRodeo)) {
            const r = entry.rodeoObj;
            const patch = {};
            for (const [col, qty] of Object.entries(entry.counts)) {
              const actual = parseInt(r[col], 10) || 0;
              patch[col] = Math.max(0, actual - qty);
              // Si descuenta terneros y existían sexados, ajustar proporcionalmente para consistencia
              if (col === 'terneros') {
                const mAct = parseInt(r.terneros_machos, 10) || 0;
                const hAct = parseInt(r.terneros_hembras, 10) || 0;
                if (mAct + hAct > 0) {
                  let rest = qty;
                  const decM = Math.min(mAct, Math.ceil(rest / 2));
                  rest -= decM;
                  const decH = Math.min(hAct, rest);
                  patch.terneros_machos = Math.max(0, mAct - decM);
                  patch.terneros_hembras = Math.max(0, hAct - decH);
                }
              }
            }
            const { error: errRod } = await supabase.from('rodeos').update(patch).eq('id', r.id);
            if (errRod) throw errRod;
          }
        }

        // 3. Guardar historial del movimiento en movimientos_hacienda
        const tipoMov =
          bajaForm.motivo === 'Muerte'
            ? 'Mortandad'
            : bajaForm.motivo === 'Descarte'
            ? 'Baja / Descarte'
            : 'Venta';

        const rodeosAfectadosList = Object.values(descuentosPorRodeo);
        if (rodeosAfectadosList.length > 0) {
          for (const entry of rodeosAfectadosList) {
            await supabase.from('movimientos_hacienda').insert({
              fecha: bajaForm.fecha || todayIso,
              tipo_movimiento: tipoMov,
              rodeo_id: entry.rodeoObj.id,
              rodeo_nombre: entry.rodeoObj.nombre,
              potrero_origen: entry.rodeoObj.potrero_numero
                ? parseInt(entry.rodeoObj.potrero_numero, 10)
                : null,
              potrero_destino: null,
              categoria_afectada: bajaForm.categoria || 'Mixta',
              cantidad_cabezas: entry.total,
              motivo_observaciones: `${obsTexto || tipoMov} · Caravanas: ${detectedList.slice(0, 8).join(', ')}${detectedList.length > 8 ? '...' : ''}`,
            });
          }
        } else {
          await supabase.from('movimientos_hacienda').insert({
            fecha: bajaForm.fecha || todayIso,
            tipo_movimiento: tipoMov,
            rodeo_id: fallbackRodeo?.id || null,
            rodeo_nombre: fallbackRodeo?.nombre || 'Establecimiento San José',
            potrero_origen: fallbackRodeo?.potrero_numero
              ? parseInt(fallbackRodeo.potrero_numero, 10)
              : null,
            potrero_destino: null,
            categoria_afectada: bajaForm.categoria || 'Mixta',
            cantidad_cabezas: detectedList.length,
            motivo_observaciones: `${obsTexto || tipoMov} · Caravanas: ${detectedList.slice(0, 8).join(', ')}${detectedList.length > 8 ? '...' : ''}`,
          });
        }

        notify?.(
          `✓ Salida por ${bajaForm.motivo} confirmada: ${detectedList.length} caravanas dadas de baja${bajaForm.descontar_hacienda ? ' y descontadas del stock de rodeos' : ''}.`,
          'success'
        );
        await onRefresh?.({ silent: true });
        onClose();
      }
    } catch (err) {
      console.error('Error procesando caravanas:', err);
      notify?.(`Error al aplicar movimiento de caravanas: ${err.message}`, 'error');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-[1100] bg-slate-900/65 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 animate-in fade-in duration-150"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-3xl max-h-[92vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* ENCABEZADO LIMPIO CON INDICADOR DE 2 PASOS */}
        <div className="px-5 py-4 border-b border-slate-200 bg-white flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 flex items-center justify-center shrink-0">
              <Tag className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-black text-slate-900 truncate">
                Gestión de Caravanas SENASA
              </h2>
              <div className="flex items-center gap-2 mt-0.5 text-[11px] font-bold">
                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full ${
                    step === 1
                      ? 'bg-emerald-900 text-white'
                      : 'bg-emerald-100 text-emerald-900'
                  }`}
                >
                  <span>1.</span>
                  <span>Cargar Caravanas</span>
                </span>
                <ArrowRight className="w-3 h-3 text-slate-400" />
                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full ${
                    step === 2
                      ? 'bg-emerald-900 text-white'
                      : 'bg-slate-100 text-slate-500'
                  }`}
                >
                  <span>2.</span>
                  <span>Confirmar Destino</span>
                </span>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition cursor-pointer"
            title="Cerrar asistente"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* CUERPO CON SCROLL */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* ================================================================== */}
          {/* PASO 1: INGRESO Y DETECCIÓN FLEXIBLE                               */}
          {/* ================================================================== */}
          {step === 1 && (
            <>
              {/* Selector de los 3 métodos de carga */}
              <div className="grid grid-cols-3 gap-2 bg-slate-100 p-1 rounded-xl border border-slate-200">
                <button
                  type="button"
                  onClick={() => setInputMode('texto')}
                  className={`py-2 px-3 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer ${
                    inputMode === 'texto'
                      ? 'bg-white text-emerald-900 shadow-xs border border-slate-200'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <ClipboardPaste className="w-3.5 h-3.5" />
                  <span>Pegar Texto</span>
                </button>
                <button
                  type="button"
                  onClick={() => setInputMode('archivo')}
                  className={`py-2 px-3 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer ${
                    inputMode === 'archivo'
                      ? 'bg-white text-emerald-900 shadow-xs border border-slate-200'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>Subir Archivo</span>
                </button>
                <button
                  type="button"
                  onClick={() => setInputMode('rango')}
                  className={`py-2 px-3 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer ${
                    inputMode === 'rango'
                      ? 'bg-white text-emerald-900 shadow-xs border border-slate-200'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Hash className="w-3.5 h-3.5" />
                  <span>Por Rango</span>
                </button>
              </div>

              {/* 1A: Pegar Texto / Listado */}
              {inputMode === 'texto' && (
                <div className="space-y-2">
                  <label className="block text-xs font-bold text-slate-700">
                    Pegá el listado de caravanas (desde Excel, WhatsApp o planilla SENASA)
                  </label>
                  <textarea
                    rows={5}
                    value={rawText}
                    onChange={(e) => handleTextChange(e.target.value)}
                    placeholder="Ej: SJ001-0101, SJ001-0102, SJ001-0103&#10;o pegá una columna de Excel / mensaje de WhatsApp&#10;o un rango rápido como 1001..1025"
                    className="w-full rounded-xl border border-slate-300 bg-slate-50/50 focus:bg-white p-3 text-xs font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-600/30 focus:border-emerald-600"
                  />
                  <p className="text-[11px] text-slate-500">
                    Detecta códigos separados por comas, espacios o saltos de línea y elimina duplicados automáticamente.
                  </p>
                </div>
              )}

              {/* 1B: Subir Archivo (.csv, .xlsx, .txt, .pdf) */}
              {inputMode === 'archivo' && (
                <div className="border-2 border-dashed border-slate-300 hover:border-emerald-500 rounded-2xl p-6 text-center bg-slate-50/70 transition space-y-3">
                  <div className="w-12 h-12 rounded-2xl bg-emerald-100 text-emerald-800 flex items-center justify-center mx-auto">
                    <FileSpreadsheet className="w-6 h-6" />
                  </div>
                  <div>
                    <p className="text-sm font-bold text-slate-900">
                      Subí una planilla o guía SENASA
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Soporta archivos <strong>.csv</strong>, <strong>.xlsx</strong>, <strong>.txt</strong> o <strong>.pdf</strong>
                    </p>
                  </div>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".csv,.xlsx,.xls,.txt,.pdf"
                    onChange={handleFileUpload}
                    className="hidden"
                  />
                  <button
                    type="button"
                    disabled={parsingFile}
                    onClick={() => fileInputRef.current?.click()}
                    className="px-4 py-2 rounded-xl bg-white hover:bg-emerald-50 text-emerald-900 border border-emerald-300 text-xs font-bold inline-flex items-center gap-2 shadow-2xs transition cursor-pointer disabled:opacity-50"
                  >
                    <Upload className="w-4 h-4" />
                    <span>{parsingFile ? 'Analizando archivo...' : 'Seleccionar Archivo'}</span>
                  </button>
                  {lastFileName && (
                    <div className="text-[11px] text-emerald-800 font-semibold">
                      Último archivo leído: {lastFileName}
                    </div>
                  )}
                </div>
              )}

              {/* 1C: Cargar por Rango */}
              {inputMode === 'rango' && (
                <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">
                        Prefijo (opcional)
                      </label>
                      <input
                        type="text"
                        value={rangoPrefijo}
                        onChange={(e) => setRangoPrefijo(e.target.value)}
                        placeholder="Ej: SJ001-"
                        className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-mono font-bold text-slate-900 focus:outline-none focus:border-emerald-600"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">
                        Desde N° *
                      </label>
                      <input
                        type="text"
                        value={rangoDesde}
                        onChange={(e) => setRangoDesde(e.target.value)}
                        placeholder="Ej: 0001"
                        className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-mono font-bold text-slate-900 focus:outline-none focus:border-emerald-600"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">
                        Hasta N° *
                      </label>
                      <input
                        type="text"
                        value={rangoHasta}
                        onChange={(e) => setRangoHasta(e.target.value)}
                        placeholder="Ej: 0100"
                        className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-mono font-bold text-slate-900 focus:outline-none focus:border-emerald-600"
                      />
                    </div>
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={handleGenerarRango}
                      className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold inline-flex items-center gap-1.5 transition cursor-pointer"
                    >
                      <Hash className="w-3.5 h-3.5" />
                      <span>Generar Secuencia</span>
                    </button>
                  </div>
                </div>
              )}

              {/* RESUMEN INMEDIATO DE DETECCIÓN */}
              <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <CheckCircle2
                      className={`w-4 h-4 ${
                        detectedList.length > 0 ? 'text-emerald-600' : 'text-slate-300'
                      }`}
                    />
                    <span className="text-xs font-black text-slate-900">
                      {detectedList.length}{' '}
                      {detectedList.length === 1
                        ? 'caravana única detectada'
                        : 'caravanas únicas detectadas'}
                    </span>
                  </div>

                  {detectedList.length > 0 && (
                    <div className="flex items-center gap-2">
                      <div className="relative">
                        <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          value={chipSearch}
                          onChange={(e) => setChipSearch(e.target.value)}
                          placeholder="Filtrar..."
                          className="pl-7 pr-2.5 py-1 rounded-lg border border-slate-200 text-[11px] w-32 focus:outline-none focus:border-emerald-500"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setDetectedList([]);
                          setRawText('');
                        }}
                        className="text-[11px] font-bold text-rose-600 hover:text-rose-800 inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>Limpiar</span>
                      </button>
                    </div>
                  )}
                </div>

                {detectedList.length === 0 ? (
                  <p className="text-xs text-slate-500 py-3 text-center">
                    Pegá un listado, subí un archivo o generá un rango arriba para detectar caravanas.
                  </p>
                ) : (
                  <div className="max-h-44 overflow-y-auto flex flex-wrap gap-1.5 pt-1">
                    {filteredChips.slice(0, 150).map((code) => (
                      <span
                        key={code}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-950 text-[11px] font-mono font-bold"
                      >
                        <span>{code}</span>
                        <button
                          type="button"
                          onClick={() => handleRemoveChip(code)}
                          className="text-emerald-700 hover:text-rose-600 cursor-pointer"
                          title={`Quitar ${code}`}
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    ))}
                    {filteredChips.length > 150 && (
                      <span className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-600 text-[11px] font-bold">
                        +{filteredChips.length - 150} más...
                      </span>
                    )}
                  </div>
                )}
              </div>
            </>
          )}

          {/* ================================================================== */}
          {/* PASO 2: CONFIRMACIÓN Y DESTINO SOBRE EL STOCK                      */}
          {/* ================================================================== */}
          {step === 2 && (
            <form id="caravanas-step2-form" onSubmit={handleConfirmarPaso2} className="space-y-4">
              {/* Banner resumen de lote confirmado */}
              <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-3 flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-bold text-emerald-950">
                  Lote confirmado:{' '}
                  <span className="font-black text-sm">{detectedList.length} caravanas</span>{' '}
                  <span className="text-emerald-800 font-medium">
                    ({detectedList[0]}
                    {detectedList.length > 1 ? ` … ${detectedList[detectedList.length - 1]}` : ''})
                  </span>
                </div>
                <div className="text-[11px] font-semibold text-emerald-800">
                  {matchSummary.existentesActivas} activas en padrón · {matchSummary.nuevas} nuevas
                </div>
              </div>

              {/* Selector de las 3 acciones sobre el stock */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <button
                  type="button"
                  onClick={() => setDestino('alta_stock')}
                  className={`p-3.5 rounded-xl border text-left transition cursor-pointer ${
                    destino === 'alta_stock'
                      ? 'bg-emerald-50/90 border-emerald-600 ring-2 ring-emerald-500/20'
                      : 'bg-white border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-center gap-2 font-black text-xs text-slate-900">
                    <Package className="w-4 h-4 text-emerald-700 shrink-0" />
                    <span>Alta a Stock</span>
                  </div>
                  <p className="text-[11px] text-slate-600 mt-1">
                    Incorporar caravanas vírgenes/disponibles al pañol.
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setDestino('asignar_rodeo')}
                  className={`p-3.5 rounded-xl border text-left transition cursor-pointer ${
                    destino === 'asignar_rodeo'
                      ? 'bg-emerald-50/90 border-emerald-600 ring-2 ring-emerald-500/20'
                      : 'bg-white border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-center gap-2 font-black text-xs text-slate-900">
                    <Layers className="w-4 h-4 text-sky-700 shrink-0" />
                    <span>Asignar / Mover a Rodeo</span>
                  </div>
                  <p className="text-[11px] text-slate-600 mt-1">
                    Vincularlas a animales activos de un rodeo o potrero.
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setDestino('salida_baja')}
                  className={`p-3.5 rounded-xl border text-left transition cursor-pointer ${
                    destino === 'salida_baja'
                      ? 'bg-rose-50/90 border-rose-600 ring-2 ring-rose-500/20'
                      : 'bg-white border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-center gap-2 font-black text-xs text-slate-900">
                    <Truck className="w-4 h-4 text-rose-700 shrink-0" />
                    <span>Salida por Venta / Baja</span>
                  </div>
                  <p className="text-[11px] text-slate-600 mt-1">
                    Descuenta caravanas activas y hacienda del rodeo.
                  </p>
                </button>
              </div>

              {/* FORMULARIO A: ALTA A STOCK */}
              {destino === 'alta_stock' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-slate-50 p-4 rounded-xl border border-slate-200 text-xs">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      N° de Caja (opcional, auto)
                    </label>
                    <input
                      type="number"
                      value={stockForm.caja_numero}
                      onChange={(e) => setStockForm({ ...stockForm, caja_numero: e.target.value })}
                      placeholder="Automático"
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      Fecha de Ingreso
                    </label>
                    <input
                      type="date"
                      value={stockForm.fecha_compra}
                      onChange={(e) => setStockForm({ ...stockForm, fecha_compra: e.target.value })}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-semibold"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      Marca / Tipo
                    </label>
                    <input
                      type="text"
                      value={stockForm.marca}
                      onChange={(e) => setStockForm({ ...stockForm, marca: e.target.value })}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      Proveedor
                    </label>
                    <input
                      type="text"
                      value={stockForm.proveedor}
                      onChange={(e) => setStockForm({ ...stockForm, proveedor: e.target.value })}
                      placeholder="Ej: Cooperativa / Veterinaria"
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      Observaciones
                    </label>
                    <input
                      type="text"
                      value={stockForm.observaciones}
                      onChange={(e) => setStockForm({ ...stockForm, observaciones: e.target.value })}
                      placeholder="Notas de lote o factura..."
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white"
                    />
                  </div>
                </div>
              )}

              {/* FORMULARIO B: ASIGNAR / MOVER A RODEO O POTRERO */}
              {destino === 'asignar_rodeo' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-slate-50 p-4 rounded-xl border border-slate-200 text-xs">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      Rodeo Destino *
                    </label>
                    <select
                      required
                      value={rodeoForm.rodeo_id}
                      onChange={(e) => {
                        const rSel = rodeos.find((r) => String(r.id) === e.target.value);
                        setRodeoForm({
                          ...rodeoForm,
                          rodeo_id: e.target.value,
                          potrero_numero:
                            rSel?.potrero_numero != null ? String(rSel.potrero_numero) : rodeoForm.potrero_numero,
                        });
                      }}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-bold"
                    >
                      <option value="">Seleccionar rodeo...</option>
                      {rodeos.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.nombre} {r.potrero_numero ? `(Potrero #${r.potrero_numero})` : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      Potrero
                    </label>
                    <select
                      value={rodeoForm.potrero_numero}
                      onChange={(e) => setRodeoForm({ ...rodeoForm, potrero_numero: e.target.value })}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-semibold"
                    >
                      <option value="">Heredar del rodeo</option>
                      {potreros.map((p) => (
                        <option key={p.numero} value={p.numero}>
                          Potrero #{p.numero} {p.nombre ? `· ${p.nombre}` : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      Categoría Animal
                    </label>
                    <select
                      value={rodeoForm.categoria}
                      onChange={(e) => setRodeoForm({ ...rodeoForm, categoria: e.target.value })}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-semibold"
                    >
                      <option value="Terneros">Terneros</option>
                      <option value="Vacas">Vacas</option>
                      <option value="Vaquillonas Reposición">Vaquillonas Reposición</option>
                      <option value="Toros Padres">Toros Padres</option>
                      <option value="Toritos">Toritos</option>
                      <option value="Vacas CUT">Vacas CUT</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      Descontar de Caja en Stock (opcional)
                    </label>
                    <select
                      value={rodeoForm.caja_origen_id}
                      onChange={(e) => setRodeoForm({ ...rodeoForm, caja_origen_id: e.target.value })}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white"
                    >
                      <option value="">No descontar de caja</option>
                      {(cajasCaravanas || [])
                        .filter((c) => Number(c.en_stock ?? c.cantidad ?? 0) > 0)
                        .map((c) => (
                          <option key={c.id} value={c.id}>
                            Caja #{c.caja_numero} ({c.desde}–{c.hasta} · {c.en_stock ?? c.cantidad} disp.)
                          </option>
                        ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      Fecha de Colocación / Movimiento
                    </label>
                    <input
                      type="date"
                      value={rodeoForm.fecha_colocacion}
                      onChange={(e) => setRodeoForm({ ...rodeoForm, fecha_colocacion: e.target.value })}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-semibold"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      Observaciones
                    </label>
                    <input
                      type="text"
                      value={rodeoForm.observaciones}
                      onChange={(e) => setRodeoForm({ ...rodeoForm, observaciones: e.target.value })}
                      placeholder="Ej: Caravaneo destete en manga"
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white"
                    />
                  </div>
                </div>
              )}

              {/* FORMULARIO C: SALIDA POR VENTA / BAJA */}
              {destino === 'salida_baja' && (
                <div className="space-y-3 bg-rose-50/40 p-4 rounded-xl border border-rose-200 text-xs">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">
                        Motivo de Salida *
                      </label>
                      <select
                        value={bajaForm.motivo}
                        onChange={(e) => setBajaForm({ ...bajaForm, motivo: e.target.value })}
                        className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-bold"
                      >
                        <option value="Venta">Venta / Remate</option>
                        <option value="Muerte">Mortandad</option>
                        <option value="Descarte">Descarte / Consumo</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">
                        Fecha de Salida *
                      </label>
                      <input
                        type="date"
                        required
                        value={bajaForm.fecha}
                        onChange={(e) => setBajaForm({ ...bajaForm, fecha: e.target.value })}
                        className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-semibold"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">
                        Comprador / Destino
                      </label>
                      <input
                        type="text"
                        value={bajaForm.comprador_destino}
                        onChange={(e) => setBajaForm({ ...bajaForm, comprador_destino: e.target.value })}
                        placeholder="Ej: Consignataria / Frigorífico"
                        className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">
                        N° DT-e / Guía
                      </label>
                      <input
                        type="text"
                        value={bajaForm.dte_numero}
                        onChange={(e) => setBajaForm({ ...bajaForm, dte_numero: e.target.value })}
                        placeholder="Ej: 12345678-9"
                        className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">
                        Rodeo de Origen (para caravanas sin rodeo asignado)
                      </label>
                      <select
                        value={bajaForm.rodeo_id}
                        onChange={(e) => setBajaForm({ ...bajaForm, rodeo_id: e.target.value })}
                        className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-semibold"
                      >
                        <option value="">Detectar automáticamente desde padrón</option>
                        {rodeos.map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.nombre}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">
                        Categoría a Descontar
                      </label>
                      <select
                        value={bajaForm.categoria}
                        onChange={(e) => setBajaForm({ ...bajaForm, categoria: e.target.value })}
                        className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-semibold"
                      >
                        <option value="Terneros">Terneros</option>
                        <option value="Vacas">Vacas</option>
                        <option value="Vacas CUT">Vacas CUT</option>
                        <option value="Vaquillonas Reposición">Vaquillonas Reposición</option>
                        <option value="Toros Padres">Toros Padres</option>
                        <option value="Toritos">Toritos</option>
                      </select>
                    </div>
                  </div>

                  <label className="flex items-center gap-2 pt-1 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={bajaForm.descontar_hacienda}
                      onChange={(e) =>
                        setBajaForm({ ...bajaForm, descontar_hacienda: e.target.checked })
                      }
                      className="rounded border-slate-300 text-rose-600 focus:ring-rose-500"
                    />
                    <span className="font-bold text-slate-800">
                      Descontar automáticamente {detectedList.length} cabezas del stock del rodeo correspondiente
                    </span>
                  </label>

                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      Observaciones
                    </label>
                    <input
                      type="text"
                      value={bajaForm.observaciones}
                      onChange={(e) => setBajaForm({ ...bajaForm, observaciones: e.target.value })}
                      placeholder="Detalle adicional del movimiento..."
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white"
                    />
                  </div>
                </div>
              )}
            </form>
          )}
        </div>

        {/* FOOTER FIJO CON ACCIÓN PRIMARIA ÚNICA */}
        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-between gap-3 shrink-0">
          {step === 1 ? (
            <>
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-bold cursor-pointer transition"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={detectedList.length === 0}
                onClick={() => setStep(2)}
                className="px-5 py-2.5 rounded-xl bg-[#14532d] hover:bg-[#0f4023] text-white text-xs font-black inline-flex items-center gap-2 shadow-sm transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <span>Continuar al Paso 2 ({detectedList.length})</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                disabled={saving}
                onClick={() => setStep(1)}
                className="px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Volver al Paso 1</span>
              </button>
              <button
                type="submit"
                form="caravanas-step2-form"
                disabled={saving}
                className={`px-5 py-2.5 rounded-xl text-white text-xs font-black inline-flex items-center gap-2 shadow-sm transition cursor-pointer disabled:opacity-50 ${
                  destino === 'salida_baja'
                    ? 'bg-rose-700 hover:bg-rose-800'
                    : 'bg-[#14532d] hover:bg-[#0f4023]'
                }`}
              >
                <Check className="w-4 h-4" />
                <span>
                  {saving
                    ? 'Procesando...'
                    : destino === 'alta_stock'
                    ? `Confirmar Alta (${detectedList.length})`
                    : destino === 'asignar_rodeo'
                    ? `Asignar a Rodeo (${detectedList.length})`
                    : `Confirmar Salida / Baja (${detectedList.length})`}
                </span>
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
