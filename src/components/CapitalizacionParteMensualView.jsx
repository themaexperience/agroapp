// src/components/CapitalizacionParteMensualView.jsx
// Módulo de Capitalización de Esfuerzos y Parte Operativo Mensual
import React, { useState, useMemo, useEffect } from 'react';
import { jsPDF } from 'jspdf';
import {
  TrendingUp,
  Sprout,
  Activity,
  CheckCircle2,
  Clock,
  FileDown,
  Calendar,
  Award,
  Layers,
  Loader2,
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import { formatFechaAR, getLocalTodayIso } from '../utils/dateHelper';
import { resolveDolarVenta, getSiembraCostoUsd } from '../utils/valuationEngine';

function calcTotalCabezasRodeo(r = {}) {
  const v = parseInt(r.vacas, 10) || 0;
  const tm = parseInt(r.terneros_m ?? r.terneros_machos, 10) || 0;
  const th = parseInt(r.terneros_h ?? r.terneros_hembras, 10) || 0;
  const t = tm + th > 0 ? tm + th : parseInt(r.terneros, 10) || 0;
  const tp = parseInt(r.toros_padres, 10) || 0;
  const ti = parseInt(r.toritos, 10) || 0;
  const vq = parseInt(r.vaquillonas_reposicion, 10) || 0;
  const vc = parseInt(r.vacas_cut, 10) || 0;
  return v + t + tp + ti + vq + vc;
}

function getPrevMonthIso(ym) {
  const [y, m] = String(ym || '2026-12').split('-').map(Number);
  if (!y || !m) return '';
  const d = new Date(y, m - 2, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function formatMesLabel(ym) {
  const [y, m] = String(ym || '').split('-').map(Number);
  if (!y || !m) return ym;
  const meses = [
    'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
    'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
  ];
  return `${meses[m - 1] || m} ${y}`;
}

export default function CapitalizacionParteMensualView({
  potreros = [],
  rodeos = [],
  ventas = [],
  laboresSiembras = [],
  tareas = [],
  eventosSanitarios = [],
  movimientosHacienda = [],
  dolarRef = 1600,
  fechaOperacion = '',
  campanaGlobal = '2026/2027',
  notify,
}) {
  const tc = resolveDolarVenta(dolarRef);
  const todayIso = fechaOperacion || getLocalTodayIso();
  const [selectedMonth, setSelectedMonth] = useState(() => todayIso.slice(0, 7));
  const [snapshots, setSnapshots] = useState([]);
  const [cuadernoVet, setCuadernoVet] = useState([]);
  const [exportingPdf, setExportingPdf] = useState(false);

  // Cargar cortes de planilla y cuaderno veterinario para sincronizar vista y PDF
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [{ data: snapData }, { data: vetData }] = await Promise.all([
          supabase
            .from('planillas_hacienda_snapshots')
            .select('id, fecha_corte, total_cabezas, detalle_rodeos')
            .order('fecha_corte', { ascending: true })
            .limit(24),
          supabase
            .from('cuaderno_veterinario')
            .select('id, fecha, tipo_labor, rodeo_nombre, diagnostico')
            .order('fecha', { ascending: false })
            .limit(60),
        ]);
        if (active && Array.isArray(snapData)) setSnapshots(snapData);
        if (active && Array.isArray(vetData)) setCuadernoVet(vetData);
      } catch {
        // Fallback silencioso
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  // Meses disponibles para el selector
  const availableMonths = useMemo(() => {
    const set = new Set([todayIso.slice(0, 7)]);
    (tareas || []).forEach((t) => {
      const f = String(t.fecha_limite || t.created_at || '').slice(0, 7);
      if (/^\d{4}-\d{2}$/.test(f)) set.add(f);
    });
    (ventas || []).forEach((v) => {
      const f = String(v.fecha || '').slice(0, 7);
      if (/^\d{4}-\d{2}$/.test(f)) set.add(f);
    });
    (movimientosHacienda || []).forEach((m) => {
      const f = String(m.fecha || '').slice(0, 7);
      if (/^\d{4}-\d{2}$/.test(f)) set.add(f);
    });
    return Array.from(set).sort().reverse();
  }, [todayIso, tareas, ventas, movimientosHacienda]);

  // =========================================================================
  // BLOQUE 1: CAPITALIZACIÓN FORRAJERA Y PRODUCTIVA
  // =========================================================================
  const bloque1 = useMemo(() => {
    const haGanadera =
      (potreros || []).reduce((acc, p) => acc + (Number(p.hectareas) || 0), 0) || 2068.1;

    // Separar ventas de campaña actual (últimos 12 meses / año actual) vs período anterior
    const yearActual = Number(selectedMonth.slice(0, 4)) || 2026;
    const ventasActual = [];
    const ventasPrev = [];
    (ventas || []).forEach((v) => {
      const y = Number(String(v.fecha || '').slice(0, 4));
      if (y === yearActual) ventasActual.push(v);
      else if (y === yearActual - 1) ventasPrev.push(v);
    });

    const summarizeVentas = (list) => {
      let cab = 0;
      let kg = 0;
      let netoArs = 0;
      const porCat = new Map();
      list.forEach((v) => {
        const c = Number(v.cantidad_cabezas) || 0;
        const k = Number(v.kilos_totales) || 0;
        const n = Number(v.ingreso_neto_ars) || 0;
        cab += c;
        kg += k;
        netoArs += n;
        const cat = String(v.categoria || 'General').split('+')[0].trim() || 'General';
        const cur = porCat.get(cat) || { cat, cab: 0, kg: 0, netoArs: 0 };
        cur.cab += c;
        cur.kg += k;
        cur.netoArs += n;
        porCat.set(cat, cur);
      });
      return {
        cab,
        kg,
        netoArs,
        pesoProm: cab > 0 ? kg / cab : 0,
        precioNetoKg: kg > 0 ? netoArs / kg : 0,
        categorias: Array.from(porCat.values()).sort((a, b) => b.kg - a.kg),
      };
    };

    const actualV = summarizeVentas(ventasActual.length > 0 ? ventasActual : ventas);
    const prevV = summarizeVentas(ventasPrev);

    // Inversión forrajera acumulada (siembras activas + históricas de la campaña)
    const siembrasUsd = (laboresSiembras || []).reduce(
      (acc, s) => acc + (getSiembraCostoUsd(s, tc) || 0),
      0
    );
    const siembrasArs = siembrasUsd * tc;
    const invPorHaArs = haGanadera > 0 ? siembrasArs / haGanadera : 0;
    const invPorHaUsd = haGanadera > 0 ? siembrasUsd / haGanadera : 0;
    const invPorKgArs = actualV.kg > 0 ? siembrasArs / actualV.kg : 0;

    // Evolución de Condición Corporal (CC) ponderada entre cortes de planilla
    const ccSeries = [];
    (snapshots || []).forEach((snap) => {
      const det = Array.isArray(snap.detalle_rodeos) ? snap.detalle_rodeos : [];
      let sumWeight = 0;
      let sumCab = 0;
      det.forEach((r) => {
        const cc = parseFloat(r.condicion_corporal);
        const c = Number(r.total) || calcTotalCabezasRodeo(r);
        if (!Number.isNaN(cc) && cc > 0 && c > 0) {
          sumWeight += cc * c;
          sumCab += c;
        }
      });
      if (sumCab > 0) {
        ccSeries.push({
          label: snap.fecha_corte ? formatFechaAR(String(snap.fecha_corte).slice(0, 10)) : '',
          cc: Number((sumWeight / sumCab).toFixed(2)),
        });
      }
    });

    // CC actual ponderada de los rodeos activos
    let ccNowSum = 0;
    let ccNowCab = 0;
    let totalVacas = 0;
    let totalTerneros = 0;
    (rodeos || []).forEach((r) => {
      const c = calcTotalCabezasRodeo(r);
      const cc = parseFloat(r.condicion_corporal);
      if (!Number.isNaN(cc) && cc > 0 && c > 0) {
        ccNowSum += cc * c;
        ccNowCab += c;
      }
      totalVacas += parseInt(r.vacas, 10) || 0;
      const tm = parseInt(r.terneros_m ?? r.terneros_machos, 10) || 0;
      const th = parseInt(r.terneros_h ?? r.terneros_hembras, 10) || 0;
      totalTerneros += tm + th > 0 ? tm + th : parseInt(r.terneros, 10) || 0;
    });
    const ccActual = ccNowCab > 0 ? Number((ccNowSum / ccNowCab).toFixed(2)) : 0;
    if (ccActual > 0 && (ccSeries.length === 0 || ccSeries[ccSeries.length - 1].cc !== ccActual)) {
      ccSeries.push({ label: 'Hoy', cc: ccActual });
    }
    const pctDesteteLogrado = totalVacas > 0 ? Math.round((totalTerneros / totalVacas) * 100) : 0;

    return {
      haGanadera,
      actualV,
      prevV,
      siembrasUsd,
      siembrasArs,
      invPorHaArs,
      invPorHaUsd,
      invPorKgArs,
      ccSeries: ccSeries.slice(-8),
      ccActual,
      totalVacas,
      totalTerneros,
      pctDesteteLogrado,
    };
  }, [potreros, ventas, laboresSiembras, snapshots, rodeos, tc, selectedMonth]);

  // =========================================================================
  // BLOQUE 2: EFICIENCIA Y LOGROS OPERATIVOS DEL MES
  // =========================================================================
  const bloque2 = useMemo(() => {
    const prevMonth = getPrevMonthIso(selectedMonth);

    const getTaskRefMonth = (t) =>
      String(t.fecha_completada || t.fecha_limite || t.fecha_vencimiento || t.updated_at || t.created_at || '').slice(0, 7);

    const calcTareasMes = (ym) => {
      const list = (tareas || []).filter((t) => getTaskRefMonth(t) === ym);
      const esObra = (t) =>
        /obra\s*\/\s*proyecto/i.test(`${t.tipo_registro || ''} ${t.categoria || ''} ${t.observaciones || ''}`);
      const tareasRapidas = list.filter((t) => !esObra(t));
      const completadas = tareasRapidas.filter(
        (t) => t.completada === true || String(t.estado || '').toLowerCase() === 'completada'
      );
      const pendientes = tareasRapidas.length - completadas.length;
      const pctCumplimiento =
        tareasRapidas.length > 0 ? Math.round((completadas.length / tareasRapidas.length) * 100) : 0;

      // Tiempo promedio de resolución en días (excluyendo Obras / Proyectos)
      let sumDias = 0;
      let countDias = 0;
      completadas.forEach((t) => {
        const ini = t.created_at ? new Date(t.created_at).getTime() : NaN;
        const fin = t.updated_at || t.fecha_completada || t.fecha_limite
          ? new Date(t.updated_at || t.fecha_completada || `${t.fecha_limite}T12:00:00`).getTime()
          : NaN;
        if (!Number.isNaN(ini) && !Number.isNaN(fin) && fin >= ini) {
          sumDias += (fin - ini) / 86400000;
          countDias += 1;
        }
      });
      const diasProm = countDias > 0 ? Number((sumDias / countDias).toFixed(1)) : null;

      return { total: tareasRapidas.length, completadas, pendientes, pctCumplimiento, diasProm };
    };

    const mesActual = calcTareasMes(selectedMonth);
    const mesPrev = calcTareasMes(prevMonth);

    // Cumplimiento de rotación de pastoreo (% de rodeos dentro de su meta de días)
    const hoyMs = new Date(`${todayIso}T12:00:00`).getTime();
    let rodeosEnPotrero = 0;
    let rodeosEnMeta = 0;
    (rodeos || []).forEach((r) => {
      if (!r.potrero_numero) return;
      rodeosEnPotrero += 1;
      const meta = Number(r.meta_dias_pastoreo) || 30;
      if (!r.fecha_ingreso_potrero) {
        rodeosEnMeta += 1;
        return;
      }
      const ingMs = new Date(`${String(r.fecha_ingreso_potrero).slice(0, 10)}T12:00:00`).getTime();
      const dias = !Number.isNaN(ingMs) ? Math.max(0, Math.round((hoyMs - ingMs) / 86400000)) : 0;
      if (dias <= meta) rodeosEnMeta += 1;
    });
    const pctRotacion = rodeosEnPotrero > 0 ? Math.round((rodeosEnMeta / rodeosEnPotrero) * 100) : 100;

    const cleanObs = (raw = '') =>
      String(raw || '')
        .replace(/\[[A-Z_]+:[^\]]*\]/gi, '')
        .trim();

    // Resumen consolidado "Lo que se hizo en el mes" por área
    const logros = {
      infraestructura: (tareas || [])
        .filter((t) => {
          const isComp = t.completada === true || String(t.estado || '').toLowerCase() === 'completada';
          if (!isComp) return false;
          if (getTaskRefMonth(t) !== selectedMonth) return false;
          const txt = `${t.tipo_registro || ''} ${t.categoria || ''} ${t.titulo || ''}`;
          return /alambr|aguada|molino|camino|corral|manten|campo|infra|obra/i.test(txt);
        })
        .map((t) => ({
          titulo: `${t.titulo}${t.potrero_numero ? ` (P#${t.potrero_numero})` : ''}`,
          detalle: cleanObs(t.observaciones),
        })),
      hacienda: (movimientosHacienda || [])
        .filter((m) => String(m.fecha || '').slice(0, 7) === selectedMonth)
        .map(
          (m) =>
            `${formatFechaAR(String(m.fecha).slice(0, 10))} · ${m.tipo_movimiento || 'Movimiento'}${
              m.rodeo_nombre ? ` (${m.rodeo_nombre})` : ''
            }${m.cantidad_cabezas ? ` · ${m.cantidad_cabezas} cab.` : ''}`
        ),
      sanidad: [
        ...(eventosSanitarios || [])
          .filter(
            (e) =>
              String(e.fecha || '').slice(0, 7) === selectedMonth &&
              !/tarea operativa|mantenimiento|proveedor|gesti[oó]n/i.test(String(e.tipo || ''))
          )
          .map((e) => ({
            titulo: `${formatFechaAR(String(e.fecha).slice(0, 10))} · ${e.titulo || e.protocolo || 'Sanidad'}`,
            detalle: '',
          })),
        ...(cuadernoVet || [])
          .filter((v) => String(v.fecha || '').slice(0, 7) === selectedMonth)
          .map((v) => ({
            titulo: `${formatFechaAR(String(v.fecha).slice(0, 10))} · ${v.tipo_labor || 'Veterinaria'}${
              v.rodeo_nombre ? ` (${v.rodeo_nombre})` : ''
            }`,
            detalle: v.diagnostico || '',
          })),
      ],
      agricola: (laboresSiembras || [])
        .filter((s) => String(s.fecha || '').slice(0, 7) === selectedMonth)
        .map((s) => `${formatFechaAR(String(s.fecha).slice(0, 10))} · ${s.cultivo_variedad || 'Labor'} (${s.estado || ''})`),
      ventas: (ventas || [])
        .filter((v) => String(v.fecha || '').slice(0, 7) === selectedMonth)
        .map(
          (v) =>
            `${formatFechaAR(String(v.fecha).slice(0, 10))} · ${v.cantidad_cabezas || 0} cab. (${
              v.categoria || 'Hacienda'
            }) · ${Number(v.kilos_totales || 0).toLocaleString('es-AR')} kg`
        ),
    };

    const obrasProyectos = (tareas || [])
      .filter((t) =>
        /obra\s*\/\s*proyecto/i.test(`${t.tipo_registro || ''} ${t.categoria || ''} ${t.observaciones || ''}`)
      )
      .map((t) => {
        const m = String(t.observaciones || '').match(/\[OBRA:(\{.*?\})\]/i);
        let meta = 0;
        let avance = 0;
        let unidad = 'etapas';
        if (m) {
          try {
            const parsed = JSON.parse(m[1]);
            meta = Number(parsed.meta) || 0;
            avance = Number(parsed.avance) || 0;
            unidad = parsed.unidad || 'etapas';
          } catch {}
        }
        const pct = meta > 0 ? Math.min(100, Math.round((avance / meta) * 100)) : t.completada ? 100 : 0;
        const completada = Boolean(t.completada || String(t.estado || '').toLowerCase() === 'completada');
        return {
          id: t.id,
          titulo: t.titulo || 'Obra / Proyecto',
          detalle: cleanObs(t.observaciones),
          unidad,
          meta,
          avance,
          pct,
          completada,
          estadoLabel: completada ? 'Finalizada' : meta > 0 ? `En curso · ${pct}%` : 'En curso',
        };
      });

    return {
      mesActual,
      mesPrev,
      rodeosEnPotrero,
      rodeosEnMeta,
      pctRotacion,
      logros,
      obrasProyectos,
    };
  }, [selectedMonth, tareas, rodeos, movimientosHacienda, eventosSanitarios, cuadernoVet, laboresSiembras, ventas, todayIso]);

  // =========================================================================
  // EXPORTACIÓN PDF: PARTE MENSUAL DE GESTIÓN (MAQUETACIÓN EJECUTIVA)
  // =========================================================================
  function handleExportParteMensualPdf() {
    setExportingPdf(true);
    try {
      const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
      const primary = [15, 61, 46];
      const dark = [15, 23, 42];
      const muted = [100, 116, 139];
      const cardBg = [248, 250, 252];
      const cardBorder = [226, 232, 240];

      const ensureSpace = (needed = 16) => {
        if (y + needed > 280) {
          doc.addPage();
          y = 18;
        }
      };

      const drawMetricCard = (x, topY, w, h, label, value, sub) => {
        doc.setFillColor(...cardBg);
        doc.setDrawColor(...cardBorder);
        doc.setLineWidth(0.3);
        doc.roundedRect(x, topY, w, h, 2, 2, 'FD');
        doc.setTextColor(...muted);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7.2);
        doc.text(label, x + 3.5, topY + 5.5);
        doc.setTextColor(...dark);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(12);
        doc.text(String(value), x + 3.5, topY + 13);
        doc.setTextColor(...muted);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.5);
        const subLines = doc.splitTextToSize(String(sub || ''), w - 7);
        doc.text(subLines.slice(0, 2), x + 3.5, topY + 18);
      };

      // Cabecera institucional
      doc.setFillColor(...primary);
      doc.rect(0, 0, 210, 22, 'F');
      doc.setTextColor(255, 255, 255);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(13);
      doc.text('ESTABLECIMIENTO SAN JOSE · PARTE MENSUAL DE GESTION', 14, 10);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9.5);
      doc.text(`Periodo: ${formatMesLabel(selectedMonth)}  |  Campana: ${campanaGlobal}`, 14, 16.5);
      doc.text(`Emitido: ${formatFechaAR(todayIso)}`, 196, 16.5, { align: 'right' });

      // SECCIÓN 1: TARJETAS MÉTRICAS DE CAPITALIZACIÓN
      let y = 29;
      doc.setTextColor(...dark);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10);
      doc.text('1. CAPITALIZACION FORRAJERA Y PRODUCTIVA', 14, y);
      y += 4;

      const cardW = 58;
      const cardH = 24;
      drawMetricCard(
        14,
        y,
        cardW,
        cardH,
        'KILOS VENDIDOS (CAMPANA)',
        `${Math.round(bloque1.actualV.kg).toLocaleString('es-AR')} kg`,
        `${bloque1.actualV.cab} cab · ${bloque1.actualV.pesoProm.toFixed(1)} kg/cab · $${Math.round(bloque1.actualV.precioNetoKg).toLocaleString('es-AR')}/kg`
      );
      drawMetricCard(
        76,
        y,
        cardW,
        cardH,
        'INVERSION FORRAJERA',
        `USD ${Math.round(bloque1.siembrasUsd).toLocaleString('es-AR')}`,
        `$${Math.round(bloque1.invPorHaArs).toLocaleString('es-AR')}/ha · $${Math.round(bloque1.invPorKgArs).toLocaleString('es-AR')}/kg vend.`
      );
      drawMetricCard(
        138,
        y,
        cardW,
        cardH,
        'ESTADO CORPORAL & CRIA',
        `${bloque1.ccActual ? bloque1.ccActual.toFixed(2) : '-'} / 5.0 CC`,
        `Terneros/vacas: ${bloque1.pctDesteteLogrado}% (${bloque1.totalTerneros}/${bloque1.totalVacas})`
      );
      y += cardH + 8;

      // SECCIÓN 2: TARJETAS MÉTRICAS DE EFICIENCIA OPERATIVA
      doc.setTextColor(...dark);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10);
      doc.text(`2. EFICIENCIA OPERATIVA — ${formatMesLabel(selectedMonth).toUpperCase()}`, 14, y);
      y += 4;

      drawMetricCard(
        14,
        y,
        cardW,
        cardH,
        'CUMPLIMIENTO TAREAS',
        `${bloque2.mesActual.pctCumplimiento}%`,
        `${bloque2.mesActual.completadas.length} completadas · ${bloque2.mesActual.pendientes} pendientes`
      );
      drawMetricCard(
        76,
        y,
        cardW,
        cardH,
        'TIEMPO PROM. RESOLUCION',
        bloque2.mesActual.diasProm !== null ? `${bloque2.mesActual.diasProm} dias` : '—',
        bloque2.mesPrev.diasProm !== null
          ? `Mes anterior: ${bloque2.mesPrev.diasProm} dias`
          : 'Tareas operativas rapidas'
      );
      drawMetricCard(
        138,
        y,
        cardW,
        cardH,
        'ROTACION PASTOREO',
        `${bloque2.pctRotacion}%`,
        `${bloque2.rodeosEnMeta} de ${bloque2.rodeosEnPotrero} rodeos en meta`
      );
      y += cardH + 8;

      // BLOQUE DE OBRAS E INFRAESTRUCTURA EN CURSO / FINALIZADAS
      if (bloque2.obrasProyectos && bloque2.obrasProyectos.length > 0) {
        ensureSpace(22);
        doc.setFillColor(241, 245, 249);
        doc.rect(14, y - 4, 182, 6.5, 'F');
        doc.setTextColor(...primary);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(9.5);
        doc.text(`OBRAS E INFRAESTRUCTURA (${bloque2.obrasProyectos.length})`, 16, y + 0.5);
        y += 6.5;

        bloque2.obrasProyectos.forEach((ob) => {
          ensureSpace(11);
          doc.setTextColor(...dark);
          doc.setFont('helvetica', 'bold');
          doc.setFontSize(8.8);
          const avanceTxt =
            ob.meta > 0
              ? ` [${ob.estadoLabel} · ${ob.avance.toLocaleString('es-AR')}/${ob.meta.toLocaleString('es-AR')} ${ob.unidad}]`
              : ` [${ob.estadoLabel}]`;
          doc.text(`· ${ob.titulo}${avanceTxt}`, 16, y);
          y += 4.3;
          if (ob.detalle) {
            doc.setTextColor(...muted);
            doc.setFont('helvetica', 'normal');
            doc.setFontSize(7.8);
            const dLines = doc.splitTextToSize(ob.detalle, 176);
            doc.text(dLines.slice(0, 2), 19, y);
            y += dLines.slice(0, 2).length * 3.8;
          }
          y += 1.2;
        });
        y += 3;
      }

      // SECCIÓN 3: LOGROS Y ACTIVIDADES CERRADAS EN EL MES
      ensureSpace(16);
      doc.setTextColor(...dark);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10);
      doc.text('3. LOGROS Y ACTIVIDADES CERRADAS EN EL MES', 14, y);
      y += 6;

      const secciones = [
        { title: 'Infraestructura & Mantenimiento', items: bloque2.logros.infraestructura },
        { title: 'Movimiento de Hacienda y Caravanas', items: bloque2.logros.hacienda },
        { title: 'Sanidad & Cuaderno Veterinario', items: bloque2.logros.sanidad },
        { title: 'Labores Agricolas y Siembras', items: bloque2.logros.agricola },
        { title: 'Ventas de Hacienda', items: bloque2.logros.ventas },
      ];

      secciones.forEach((sec) => {
        ensureSpace(16);
        doc.setFillColor(241, 245, 249);
        doc.rect(14, y - 4, 182, 6, 'F');
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(9);
        doc.setTextColor(...primary);
        doc.text(`${sec.title} (${sec.items.length})`, 16, y + 0.2);
        y += 6;

        if (sec.items.length === 0) {
          doc.setFont('helvetica', 'italic');
          doc.setFontSize(8);
          doc.setTextColor(...muted);
          doc.text('Sin registros cerrados en este periodo.', 18, y);
          y += 5;
        } else {
          sec.items.forEach((it) => {
            ensureSpace(10);
            const isObj = it && typeof it === 'object';
            const tit = isObj ? it.titulo : String(it);
            const det = isObj ? it.detalle : '';
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(8.4);
            doc.setTextColor(...dark);
            const tLines = doc.splitTextToSize(`· ${tit}`, 176);
            doc.text(tLines, 16, y);
            y += tLines.length * 4 + 0.4;
            if (det) {
              doc.setFont('helvetica', 'normal');
              doc.setFontSize(7.6);
              doc.setTextColor(...muted);
              const dLines = doc.splitTextToSize(det, 172);
              doc.text(dLines.slice(0, 2), 20, y);
              y += dLines.slice(0, 2).length * 3.6 + 0.6;
            }
          });
        }
        y += 2.5;
      });

      doc.save(`Parte_Mensual_Gestion_SanJose_${selectedMonth}.pdf`);
      notify?.('Parte Mensual de Gestión (PDF) descargado.', 'success');
    } catch (err) {
      notify?.(`Error generando Parte Mensual PDF: ${err.message}`, 'error');
    } finally {
      setExportingPdf(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Cabecera ejecutiva + Selector de Mes + Botón PDF */}
      <div className="bg-white rounded-2xl border border-slate-200 border-l-4 border-l-emerald-700 p-5 shadow-xs flex flex-wrap items-center justify-between gap-4">
        <div>
          <span className="text-[10px] font-extrabold uppercase tracking-wider text-emerald-800 bg-emerald-50 px-2.5 py-0.5 rounded-full border border-emerald-200">
            Capitalización de Esfuerzos & Gestión
          </span>
          <h3 className="text-lg sm:text-xl font-black text-slate-900 mt-1">
            Retorno Productivo & Parte Operativo Mensual
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Cruce automático de Siembras, Rodeos, Ventas & Liq. y Cuaderno de Campo.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="inline-flex items-center gap-1.5 bg-slate-50 border border-slate-300 rounded-xl px-3 py-1.5">
            <Calendar className="w-3.5 h-3.5 text-emerald-700" />
            <select
              value={selectedMonth}
              onChange={(e) => setSelectedMonth(e.target.value)}
              className="bg-transparent text-xs font-bold text-slate-800 focus:outline-none cursor-pointer"
            >
              {availableMonths.map((ym) => (
                <option key={ym} value={ym}>
                  {formatMesLabel(ym)}
                </option>
              ))}
            </select>
          </div>
          <button
            type="button"
            onClick={handleExportParteMensualPdf}
            disabled={exportingPdf}
            className="px-4 py-2 rounded-xl bg-emerald-800 hover:bg-emerald-900 text-white text-xs font-extrabold inline-flex items-center gap-2 shadow-sm transition cursor-pointer disabled:opacity-50"
          >
            {exportingPdf ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileDown className="w-4 h-4" />}
            <span>📄 Exportar Parte Mensual</span>
          </button>
        </div>
      </div>

      {/* BLOQUE 1: CAPITALIZACIÓN FORRAJERA Y PRODUCTIVA */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* 1A: Kilos Vendidos y Peso Promedio */}
        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-extrabold uppercase tracking-wide text-slate-500">
              Kilos Vendidos & Peso Promedio
            </span>
            <TrendingUp className="w-4 h-4 text-emerald-700" />
          </div>
          <div>
            <div className="text-2xl font-black text-slate-900 tabular-nums">
              {Math.round(bloque1.actualV.kg).toLocaleString('es-AR')} kg
            </div>
            <div className="text-xs font-semibold text-slate-600 mt-0.5">
              {bloque1.actualV.cab} cab. ·{' '}
              <span className="text-emerald-800 font-bold">
                {bloque1.actualV.pesoProm.toFixed(1)} kg/cab
              </span>{' '}
              · ${Math.round(bloque1.actualV.precioNetoKg).toLocaleString('es-AR')}/kg neto
            </div>
            {bloque1.prevV.kg > 0 && (
              <div className="text-[11px] text-slate-500 mt-1">
                Período anterior: {Math.round(bloque1.prevV.kg).toLocaleString('es-AR')} kg (
                {bloque1.prevV.pesoProm.toFixed(1)} kg/cab)
              </div>
            )}
          </div>
          {bloque1.actualV.categorias.length > 0 && (
            <div className="pt-2 border-t border-slate-100 space-y-1">
              {bloque1.actualV.categorias.slice(0, 3).map((c) => (
                <div key={c.cat} className="flex items-center justify-between text-[11px] text-slate-700">
                  <span className="font-semibold truncate">{c.cat}</span>
                  <span className="tabular-nums font-bold">
                    {Math.round(c.kg).toLocaleString('es-AR')} kg ({c.cab > 0 ? (c.kg / c.cab).toFixed(0) : 0} kg/cab)
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* 1B: Inversión Forrajera vs Producción */}
        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-extrabold uppercase tracking-wide text-slate-500">
              Inversión Forrajera vs. Producción
            </span>
            <Sprout className="w-4 h-4 text-emerald-700" />
          </div>
          <div>
            <div className="text-2xl font-black text-slate-900 tabular-nums">
              USD {Math.round(bloque1.siembrasUsd).toLocaleString('es-AR')}
            </div>
            <div className="text-xs font-semibold text-slate-600 mt-0.5">
              ${Math.round(bloque1.siembrasArs).toLocaleString('es-AR')} ARS acumulados (activas + históricas)
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-100">
            <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/70">
              <div className="text-[10px] font-bold uppercase text-slate-500">Por ha ganadera</div>
              <div className="text-sm font-black text-slate-900 tabular-nums mt-0.5">
                ${Math.round(bloque1.invPorHaArs).toLocaleString('es-AR')}/ha
              </div>
              <div className="text-[10px] text-slate-500">USD {bloque1.invPorHaUsd.toFixed(1)}/ha</div>
            </div>
            <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/70">
              <div className="text-[10px] font-bold uppercase text-slate-500">Por kg vendido</div>
              <div className="text-sm font-black text-slate-900 tabular-nums mt-0.5">
                ${Math.round(bloque1.invPorKgArs).toLocaleString('es-AR')}/kg
              </div>
              <div className="text-[10px] text-slate-500">sobre {bloque1.haGanadera.toFixed(0)} ha GIS</div>
            </div>
          </div>
        </div>

        {/* 1C: Evolución de Estado Corporal (CC) y Reproducción */}
        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-extrabold uppercase tracking-wide text-slate-500">
              Estado Corporal (CC) & Cría
            </span>
            <Activity className="w-4 h-4 text-emerald-700" />
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <div>
              <div className="text-2xl font-black text-slate-900 tabular-nums">
                {bloque1.ccActual ? `${bloque1.ccActual.toFixed(2)}` : '—'}
                <span className="text-xs font-semibold text-slate-500"> / 5.0 CC</span>
              </div>
              <div className="text-xs font-semibold text-slate-600 mt-0.5">
                Terneros al pie: <strong className="text-emerald-800">{bloque1.pctDesteteLogrado}%</strong> (
                {bloque1.totalTerneros} / {bloque1.totalVacas} vacas)
              </div>
            </div>
          </div>
          {bloque1.ccSeries.length >= 2 ? (
            <div className="pt-2 border-t border-slate-100">
              <svg viewBox="0 0 240 54" className="w-full h-14 overflow-visible">
                <polyline
                  fill="none"
                  stroke="#059669"
                  strokeWidth="2.5"
                  points={bloque1.ccSeries
                    .map((pt, i) => {
                      const x = (i / Math.max(1, bloque1.ccSeries.length - 1)) * 220 + 10;
                      const y = 46 - ((Math.max(1, Math.min(5, pt.cc)) - 1) / 4) * 38;
                      return `${x},${y}`;
                    })
                    .join(' ')}
                />
                {bloque1.ccSeries.map((pt, i) => {
                  const x = (i / Math.max(1, bloque1.ccSeries.length - 1)) * 220 + 10;
                  const y = 46 - ((Math.max(1, Math.min(5, pt.cc)) - 1) / 4) * 38;
                  return <circle key={i} cx={x} cy={y} r="3.5" fill="#065f46" />;
                })}
              </svg>
              <div className="flex justify-between text-[10px] text-slate-500 font-semibold">
                <span>{bloque1.ccSeries[0]?.label}</span>
                <span>{bloque1.ccSeries[bloque1.ccSeries.length - 1]?.label}</span>
              </div>
            </div>
          ) : (
            <div className="pt-2 border-t border-slate-100 text-[11px] text-slate-500">
              Guardá 2 o más Cortes de Planilla con CC cargada para ver la curva evolutiva.
            </div>
          )}
        </div>
      </div>

      {/* BLOQUE 2: EFICIENCIA Y LOGROS OPERATIVOS DEL MES */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2">
            <Award className="w-5 h-5 text-emerald-700" />
            <h4 className="text-base font-black text-slate-900">
              Eficiencia y Logros Operativos — {formatMesLabel(selectedMonth)}
            </h4>
          </div>
        </div>

        {/* 3 Indicadores de Ejecución */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200/80">
            <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase text-slate-500">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700" />
              Cumplimiento de Tareas
            </div>
            <div className="text-2xl font-black text-slate-900 tabular-nums mt-1">
              {bloque2.mesActual.pctCumplimiento}%
            </div>
            <div className="text-xs text-slate-600 mt-0.5">
              {bloque2.mesActual.completadas.length} completadas · {bloque2.mesActual.pendientes} pendientes
            </div>
          </div>

          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200/80">
            <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase text-slate-500">
              <Clock className="w-3.5 h-3.5 text-sky-700" />
              Tiempo Prom. de Resolución
            </div>
            <div className="text-2xl font-black text-slate-900 tabular-nums mt-1">
              {bloque2.mesActual.diasProm !== null ? `${bloque2.mesActual.diasProm} d` : '—'}
            </div>
            <div className="text-xs text-slate-600 mt-0.5">
              {bloque2.mesPrev.diasProm !== null && bloque2.mesActual.diasProm !== null
                ? `Mes anterior: ${bloque2.mesPrev.diasProm} d`
                : 'Días desde creación hasta cierre'}
            </div>
          </div>

          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200/80">
            <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase text-slate-500">
              <Layers className="w-3.5 h-3.5 text-emerald-700" />
              Rotación de Pastoreo en Meta
            </div>
            <div className="text-2xl font-black text-slate-900 tabular-nums mt-1">
              {bloque2.pctRotacion}%
            </div>
            <div className="text-xs text-slate-600 mt-0.5">
              {bloque2.rodeosEnMeta} de {bloque2.rodeosEnPotrero} rodeos dentro de su meta de días
            </div>
          </div>
        </div>

        {/* Sección dedicada: Obras e Infraestructura en Curso / Finalizadas */}
        {bloque2.obrasProyectos && bloque2.obrasProyectos.length > 0 && (
          <div className="pt-2 border-t border-slate-100">
            <h5 className="text-xs font-black uppercase tracking-wider text-slate-500 mb-3">
              🏗️ Obras e Infraestructura en Curso / Finalizadas ({bloque2.obrasProyectos.length})
            </h5>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {bloque2.obrasProyectos.map((ob) => (
                <div key={ob.id} className="p-3.5 rounded-xl bg-white border border-slate-200 space-y-2 shadow-2xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-extrabold text-slate-900 truncate">{ob.titulo}</span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-black border shrink-0 ${
                        ob.completada
                          ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                          : 'bg-sky-50 text-sky-800 border-sky-200'
                      }`}
                    >
                      {ob.estadoLabel}
                    </span>
                  </div>
                  {ob.detalle && (
                    <p className="text-[11px] text-slate-500 line-clamp-2">{ob.detalle}</p>
                  )}
                  {ob.meta > 0 && (
                    <div className="space-y-1">
                      <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                        <div
                          className={`h-full rounded-full ${ob.completada ? 'bg-emerald-600' : 'bg-sky-600'}`}
                          style={{ width: `${ob.pct}%` }}
                        />
                      </div>
                      <div className="text-[11px] font-semibold text-slate-600 tabular-nums">
                        {ob.avance.toLocaleString('es-AR')} / {ob.meta.toLocaleString('es-AR')} {ob.unidad} · {ob.pct}%
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Resumen Consolidado "Lo que se hizo en el mes" */}
        <div>
          <h5 className="text-xs font-black uppercase tracking-wider text-slate-500 mb-3">
            Lo que se hizo en {formatMesLabel(selectedMonth)}
          </h5>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {[
              { key: 'infraestructura', label: 'Infraestructura & Mantenimiento', items: bloque2.logros.infraestructura },
              { key: 'hacienda', label: 'Hacienda y Caravanas', items: bloque2.logros.hacienda },
              { key: 'sanidad', label: 'Sanidad', items: bloque2.logros.sanidad },
              { key: 'agricola', label: 'Labores Agrícolas', items: bloque2.logros.agricola },
              { key: 'ventas', label: 'Ventas', items: bloque2.logros.ventas },
            ].map((sec) => (
              <div key={sec.key} className="p-3.5 rounded-xl bg-white border border-slate-200 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-extrabold text-slate-900">{sec.label}</span>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-emerald-50 text-emerald-800 border border-emerald-200">
                    {sec.items.length}
                  </span>
                </div>
                {sec.items.length === 0 ? (
                  <p className="text-[11px] text-slate-400 italic">Sin registros cerrados este mes.</p>
                ) : (
                  <ul className="space-y-1.5 text-[11.5px] text-slate-700">
                    {sec.items.slice(0, 6).map((item, idx) => {
                      const isObj = item && typeof item === 'object';
                      const tit = isObj ? item.titulo : item;
                      const det = isObj ? item.detalle : '';
                      return (
                        <li key={idx} className="leading-snug">
                          <div className="font-semibold text-slate-800 truncate" title={tit}>
                            · {tit}
                          </div>
                          {det && (
                            <div className="text-[10.5px] text-slate-500 pl-2.5 truncate" title={det}>
                              {det}
                            </div>
                          )}
                        </li>
                      );
                    })}
                    {sec.items.length > 6 && (
                      <li className="text-[10.5px] font-bold text-slate-500">
                        + {sec.items.length - 6} registros más (incluidos en PDF)
                      </li>
                    )}
                  </ul>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
