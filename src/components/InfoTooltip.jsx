// src/components/InfoTooltip.jsx
// Ícono discreto ⓘ con popover limpio (hover/clic en desktop, toque y cierre afuera en móvil)
import React, { useState, useRef, useEffect } from 'react';
import { Info, X } from 'lucide-react';

export default function InfoTooltip({
  title,
  description,
  footnote = 'Indicador informativo (solo lectura)',
  align = 'right', // 'left' | 'right'
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) {
        setOpen(false);
      }
    };
    const onKey = (e) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('touchstart', onDocClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('touchstart', onDocClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <span
      ref={wrapRef}
      className="relative inline-flex items-center"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        aria-label={`Información sobre ${title}`}
        className="w-5 h-5 rounded-full inline-flex items-center justify-center text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition cursor-pointer"
      >
        <Info className="w-3.5 h-3.5" />
      </button>

      {open && (
        <div
          role="tooltip"
          className={`absolute top-full mt-1.5 z-50 w-60 max-w-[calc(100vw-2.5rem)] rounded-xl bg-slate-900 text-white p-3 shadow-xl border border-slate-700 text-left ${
            align === 'left' ? 'left-0' : 'right-0'
          }`}
        >
          <div className="flex items-start justify-between gap-2 mb-1">
            <span className="text-[11px] font-extrabold text-emerald-300 leading-tight">
              {title}
            </span>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setOpen(false);
              }}
              aria-label="Cerrar información"
              className="text-slate-400 hover:text-white p-0.5 -mr-1 -mt-0.5 cursor-pointer shrink-0"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
          <p className="text-[11px] text-slate-200 leading-relaxed">{description}</p>
          {footnote && (
            <p className="text-[10px] text-slate-400 mt-1.5 pt-1.5 border-t border-slate-700/80 italic">
              {footnote}
            </p>
          )}
        </div>
      )}
    </span>
  );
}
