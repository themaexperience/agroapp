import React, { useState, useEffect, useRef } from 'react';
import {
  X,
  Send,
  Paperclip,
  Copy,
  Check,
  Trash2,
  Loader2,
  FileText,
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import { DEFAULT_DOLAR_VENTA } from '../utils/valuationEngine';
import {
  enviarMensajeCopilotoSanJose,
  formatGeminiErrorMessage,
  fileToBase64,
  getFileMimeType,
  isPdfFile,
} from '../lib/geminiService';

/**
 * Renderizador minimalista de texto/Markdown limpio (sin bloques pesados ni ruido visual)
 */
function renderCleanText(text) {
  if (!text) return null;
  const lines = String(text).split('\n');

  const renderInline = (str, keyPrefix) => {
    const parts = String(str).split(/(\*\*[^*]+\*\*)/g);
    return parts.map((part, idx) => {
      if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
        return (
          <strong key={`${keyPrefix}-b-${idx}`} className="text-slate-900 font-semibold">
            {part.slice(2, -2)}
          </strong>
        );
      }
      return <React.Fragment key={`${keyPrefix}-t-${idx}`}>{part}</React.Fragment>;
    });
  };

  return (
    <div className="space-y-1.5 text-[13.5px] leading-relaxed text-slate-800 break-words">
      {lines.map((rawLine, idx) => {
        const line = rawLine.trim();
        if (!line) return <div key={`sp-${idx}`} className="h-1" />;

        if (line.startsWith('### ')) {
          return (
            <h4 key={`h3-${idx}`} className="text-sm font-semibold text-slate-900 pt-1.5">
              {renderInline(line.slice(4), `h3-${idx}`)}
            </h4>
          );
        }
        if (line.startsWith('## ')) {
          return (
            <h3 key={`h2-${idx}`} className="text-sm font-bold text-slate-900 pt-2">
              {renderInline(line.slice(3), `h2-${idx}`)}
            </h3>
          );
        }
        if (line.startsWith('# ')) {
          return (
            <h3 key={`h1-${idx}`} className="text-base font-bold text-slate-900 pt-2">
              {renderInline(line.slice(2), `h1-${idx}`)}
            </h3>
          );
        }
        if (/^[-*•]\s+/.test(line)) {
          return (
            <div key={`li-${idx}`} className="flex items-start gap-2 pl-1">
              <span className="text-slate-400 select-none mt-0.5">•</span>
              <span className="flex-1">{renderInline(line.replace(/^[-*•]\s+/, ''), `li-${idx}`)}</span>
            </div>
          );
        }
        if (/^\d+\.\s+/.test(line)) {
          const match = line.match(/^(\d+\.)\s+(.*)$/);
          return (
            <div key={`ol-${idx}`} className="flex items-start gap-2 pl-1">
              <span className="text-slate-500 font-semibold select-none shrink-0">{match[1]}</span>
              <span className="flex-1">{renderInline(match[2], `ol-${idx}`)}</span>
            </div>
          );
        }

        return <p key={`p-${idx}`}>{renderInline(line, `p-${idx}`)}</p>;
      })}
    </div>
  );
}

export default function CopilotoSanJoseDrawer({
  isOpen = false,
  onClose,
  potreros = [],
  rodeos = [],
  tareas = [],
  registrosLluvias = [],
  insumos = [],
  maquinaria = [],
  gastos = [],
  ventas = [],
  laboresSiembras = [],
  eventosSanitarios = [],
  fechaOperacion,
  dolarRef = DEFAULT_DOLAR_VENTA,
  dolarModoManual = false,
  preciosHacienda = null,
  activeTab = 'general',
  caminosEstado = 'Transitable',
  isSandboxMode = false,
  notify,
}) {
  const [selectedTopicoId, setSelectedTopicoId] = useState(null);
  const [mensajes, setMensajes] = useState([]);
  const [loadingMensajes, setLoadingMensajes] = useState(false);
  const [inputTexto, setInputTexto] = useState('');
  const [sending, setSending] = useState(false);
  const [attachedFiles, setAttachedFiles] = useState([]);
  const [processingFiles, setProcessingFiles] = useState(false);
  const [copiedId, setCopiedId] = useState(null);
  const [cuadernoVet, setCuadernoVet] = useState([]);
  const [movimientosPactados, setMovimientosPactados] = useState([]);

  const messagesEndRef = useRef(null);
  const fileInputRef = useRef(null);

  useEffect(() => {
    if (!isOpen) return;
    let active = true;

    async function initChat() {
      try {
        const [topRes, vetRes, movRes] = await Promise.all([
          supabase.from('chat_topicos').select('*').order('id', { ascending: true }).limit(1),
          supabase.from('cuaderno_veterinario').select('*').order('fecha', { ascending: false }).limit(15),
          supabase.from('movimientos_pactados').select('*').order('fecha_pactada', { ascending: false }).limit(15),
        ]);
        if (!active) return;
        if (vetRes.data) setCuadernoVet(vetRes.data);
        if (movRes.data) setMovimientosPactados(movRes.data);

        if (topRes.data && topRes.data.length > 0) {
          setSelectedTopicoId(topRes.data[0].id);
        } else {
          const { data: nuevo } = await supabase
            .from('chat_topicos')
            .insert({
              titulo: 'General Campo',
              modulo_origen: 'general',
              resumen_memoria: 'Conversación contextual continua de Establecimiento San José.',
            })
            .select()
            .single();
          if (active) setSelectedTopicoId(nuevo?.id || 1);
        }
      } catch {
        if (active) setSelectedTopicoId((prev) => prev || 1);
      }
    }

    initChat();
    return () => {
      active = false;
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || !selectedTopicoId) return;
    let active = true;
    setLoadingMensajes(true);
    supabase
      .from('chat_mensajes')
      .select('*')
      .eq('topico_id', selectedTopicoId)
      .order('creado_en', { ascending: true })
      .then(({ data }) => {
        if (active && Array.isArray(data)) setMensajes(data);
      })
      .finally(() => {
        if (active) setLoadingMensajes(false);
      });
    return () => {
      active = false;
    };
  }, [isOpen, selectedTopicoId]);

  useEffect(() => {
    if (isOpen) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [mensajes, sending, isOpen]);

  const handleFileSelect = async (e) => {
    const rawFiles = Array.from(e.target.files || []);
    if (rawFiles.length === 0) return;

    const remaining = Math.max(0, 6 - attachedFiles.length);
    if (remaining === 0) {
      notify?.('Máximo 6 archivos adjuntos por consulta.', 'info');
      e.target.value = '';
      return;
    }

    setProcessingFiles(true);
    try {
      const processed = await Promise.all(
        rawFiles.slice(0, remaining).map(async (file) => {
          const mimeType = getFileMimeType(file);
          const base64 = await fileToBase64(file);
          const isImg = mimeType.startsWith('image/') && !isPdfFile(file);
          return {
            id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            name: file.name || 'archivo',
            mimeType,
            base64,
            previewUrl: isImg ? URL.createObjectURL(file) : null,
          };
        })
      );
      setAttachedFiles((prev) => [...prev, ...processed]);
    } catch (err) {
      notify?.(`No se pudo leer el archivo: ${err.message}`, 'error');
    } finally {
      setProcessingFiles(false);
      e.target.value = '';
    }
  };

  const handleRemoveFile = (id) => {
    setAttachedFiles((prev) => {
      const target = prev.find((f) => f.id === id);
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((f) => f.id !== id);
    });
  };

  const handleLimpiarChat = async () => {
    if (sending) return;
    setMensajes([]);
    if (selectedTopicoId) {
      try {
        await supabase.from('chat_mensajes').delete().eq('topico_id', selectedTopicoId);
      } catch {}
    }
    notify?.('Conversación limpiada.', 'info');
  };

  const handleCopyText = async (id, text) => {
    try {
      await navigator.clipboard.writeText(String(text || ''));
      setCopiedId(id);
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
    } catch {
      notify?.('No se pudo copiar al portapapeles.', 'error');
    }
  };

  const handleEnviarMensaje = async (e) => {
    if (e) e.preventDefault();
    const texto = inputTexto.trim();
    if ((!texto && attachedFiles.length === 0) || sending) return;

    const currentTopicoId = selectedTopicoId || 1;
    const currentFiles = [...attachedFiles];
    const textoVisible = texto || `Adjunto: ${currentFiles.map((f) => f.name).join(', ')}`;

    setInputTexto('');
    setAttachedFiles([]);
    setSending(true);

    const userPayload = {
      topico_id: currentTopicoId,
      rol: 'user',
      contenido: textoVisible,
      creado_en: new Date().toISOString(),
    };

    try {
      const { data: savedUser } = await supabase
        .from('chat_mensajes')
        .insert(userPayload)
        .select()
        .single();
      setMensajes((prev) => [
        ...prev,
        savedUser
          ? { ...savedUser, _fileNames: currentFiles.map((f) => f.name) }
          : { ...userPayload, id: Date.now(), _fileNames: currentFiles.map((f) => f.name) },
      ]);
    } catch {
      setMensajes((prev) => [
        ...prev,
        { ...userPayload, id: Date.now(), _fileNames: currentFiles.map((f) => f.name) },
      ]);
    }

    // Contexto vivo invisible enviado exclusivamente en systemInstruction
    const liveContext = {
      rodeos,
      potreros,
      tareas,
      lluvias: registrosLluvias,
      insumos,
      maquinaria,
      ventas,
      gastos,
      laboresSiembras,
      eventosSanitarios,
      cuadernoVet,
      movimientosPactados,
      fechaOperacion,
      dolarRef,
      dolarModoManual,
      preciosHacienda,
      moduloActivo: activeTab || 'general',
      caminosEstado,
      isSandboxMode,
    };

    try {
      const { respuestaTexto } = await enviarMensajeCopilotoSanJose({
        messages: mensajes,
        nuevoMensaje: {
          texto: texto || 'Analizá el archivo adjunto con el contexto del establecimiento.',
          archivos: currentFiles.map((a) => ({
            base64: a.base64,
            mimeType: a.mimeType,
            name: a.name,
          })),
        },
        context: liveContext,
        model: 'gemini-2.5-flash',
      });

      const modelPayload = {
        topico_id: currentTopicoId,
        rol: 'model',
        contenido: respuestaTexto,
        creado_en: new Date().toISOString(),
      };

      const { data: savedModel } = await supabase
        .from('chat_mensajes')
        .insert(modelPayload)
        .select()
        .single();

      setMensajes((prev) => [...prev, savedModel || { ...modelPayload, id: Date.now() + 1 }]);
    } catch (err) {
      const errMsg = formatGeminiErrorMessage(err);
      setMensajes((prev) => [
        ...prev,
        {
          id: Date.now() + 2,
          topico_id: currentTopicoId,
          rol: 'model',
          contenido: errMsg,
          creado_en: new Date().toISOString(),
        },
      ]);
      notify?.(errMsg, 'error');
    } finally {
      setSending(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[1200] flex justify-end bg-slate-900/35 backdrop-blur-[1px]">
      <div className="fixed inset-0" onClick={onClose} />
      <aside className="relative z-10 w-full max-w-lg h-full bg-slate-50 border-l border-slate-200 flex flex-col shadow-xl">
        {/* Header minimalista en 1 sola línea */}
        <header className="px-4 py-3 bg-white border-b border-slate-200 flex items-center justify-between shrink-0">
          <h2 className="text-sm font-bold text-slate-900 tracking-tight">
            Copiloto San José
          </h2>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={handleLimpiarChat}
              disabled={mensajes.length === 0 || sending}
              className="px-2.5 py-1 rounded-lg text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition cursor-pointer inline-flex items-center gap-1 disabled:opacity-40"
              title="Limpiar conversación"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Limpiar</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition cursor-pointer"
              title="Cerrar"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Área de mensajes */}
        <div className="flex-1 overflow-y-auto px-4 py-4 space-y-3">
          {loadingMensajes ? (
            <div className="h-full flex items-center justify-center text-xs text-slate-500 gap-2">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Cargando conversación...</span>
            </div>
          ) : mensajes.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center px-6">
              <p className="text-sm font-semibold text-slate-800">
                ¿En qué te ayudo hoy?
              </p>
              <p className="text-xs text-slate-500 mt-1 max-w-xs leading-relaxed">
                Consultá rodeos, potreros, lluvias, finanzas, siembras, tareas o precios/clima en tiempo real. También podés adjuntar fotos o PDFs.
              </p>
            </div>
          ) : (
            mensajes.map((m) => {
              const isUser = m.rol === 'user';
              return isUser ? (
                <div key={m.id} className="flex justify-end">
                  <div className="max-w-[85%] rounded-2xl rounded-br-sm px-3.5 py-2.5 bg-slate-100 text-slate-900 border border-slate-200 text-[13.5px] leading-relaxed whitespace-pre-wrap">
                    {m.contenido}
                    {Array.isArray(m._fileNames) && m._fileNames.length > 0 && (
                      <div className="mt-1.5 flex flex-wrap gap-1">
                        {m._fileNames.map((fn, i) => (
                          <span
                            key={i}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white border border-slate-200 text-[10.5px] text-slate-600"
                          >
                            <FileText className="w-3 h-3" />
                            {fn}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <div key={m.id} className="flex justify-start">
                  <div className="max-w-[95%] w-full rounded-2xl rounded-bl-sm px-4 py-3 bg-white text-slate-800 border border-slate-200/80 space-y-2.5">
                    {renderCleanText(m.contenido)}
                    <div className="pt-1.5 border-t border-slate-100 flex justify-end">
                      <button
                        type="button"
                        onClick={() => handleCopyText(m.id, m.contenido)}
                        className="px-2 py-1 rounded-md text-[11px] font-medium text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition cursor-pointer inline-flex items-center gap-1"
                      >
                        {copiedId === m.id ? (
                          <>
                            <Check className="w-3 h-3 text-emerald-700" />
                            <span className="text-emerald-700">Copiado</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3" />
                            <span>Copiar</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                </div>
              );
            })
          )}

          {sending && (
            <div className="flex justify-start">
              <div className="rounded-2xl px-4 py-3 bg-white border border-slate-200/80 text-xs text-slate-600 inline-flex items-center gap-2">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-700" />
                <span>Pensando...</span>
              </div>
            </div>
          )}

          <div ref={messagesEndRef} />
        </div>

        {/* Barra inferior única y directa */}
        <div className="p-3 bg-white border-t border-slate-200 shrink-0 space-y-2">
          {attachedFiles.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {attachedFiles.map((f) => (
                <div
                  key={f.id}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 border border-slate-200 text-[11px] text-slate-700 max-w-[200px]"
                >
                  <FileText className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                  <span className="truncate">{f.name}</span>
                  <button
                    type="button"
                    onClick={() => handleRemoveFile(f.id)}
                    className="text-slate-400 hover:text-slate-800 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          )}

          <form onSubmit={handleEnviarMensaje} className="flex items-end gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*,application/pdf"
              multiple
              className="hidden"
              onChange={handleFileSelect}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={processingFiles || sending}
              className="p-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 hover:text-slate-900 transition cursor-pointer shrink-0 disabled:opacity-40"
              title="Adjuntar foto o PDF"
            >
              {processingFiles ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Paperclip className="w-4 h-4" />
              )}
            </button>

            <textarea
              rows={1}
              value={inputTexto}
              onChange={(e) => setInputTexto(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleEnviarMensaje();
                }
              }}
              placeholder="Escribí tu consulta o pedido..."
              disabled={sending}
              className="flex-1 resize-none px-3.5 py-2.5 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white text-xs sm:text-[13px] text-slate-900 placeholder-slate-400 focus:outline-none focus:border-emerald-600 max-h-32"
            />

            <button
              type="submit"
              disabled={sending || (!inputTexto.trim() && attachedFiles.length === 0)}
              className="p-2.5 rounded-xl bg-emerald-800 hover:bg-emerald-900 text-white transition cursor-pointer shrink-0 disabled:opacity-40"
              title="Enviar"
            >
              <Send className="w-4 h-4" />
            </button>
          </form>
        </div>
      </aside>
    </div>
  );
}
