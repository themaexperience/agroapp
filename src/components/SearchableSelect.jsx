import React, { useState, useRef, useEffect, useMemo } from 'react';
import { ChevronDown, Search, Check, X } from 'lucide-react';

/**
 * Selector moderno reutilizable con búsqueda integrada.
 * - Desktop: panel flotante con teclado (Esc, flechas, Enter).
 * - Móvil (< md): bottom sheet cómodo para el dedo.
 * - Soporta selección simple (default) o múltiple (`multiple={true}`).
 */
export default function SearchableSelect({
  options = [],
  value,
  onChange,
  placeholder = 'Seleccionar...',
  searchPlaceholder = 'Buscar...',
  emptyText = 'Sin resultados',
  disabled = false,
  multiple = false,
  clearable = false,
  className = '',
  label = '',
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [highlightIdx, setHighlightIdx] = useState(0);
  const containerRef = useRef(null);
  const searchInputRef = useRef(null);

  const selectedValues = useMemo(() => {
    if (multiple) return Array.isArray(value) ? value.map(String) : [];
    return value != null && value !== '' ? [String(value)] : [];
  }, [value, multiple]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter((opt) => {
      const hay = `${opt.label || ''} ${opt.sublabel || ''} ${opt.badge || ''} ${opt.keywords || ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [options, query]);

  const selectedOptions = useMemo(
    () => options.filter((opt) => selectedValues.includes(String(opt.value))),
    [options, selectedValues]
  );

  useEffect(() => {
    if (!open) {
      setQuery('');
      setHighlightIdx(0);
      return;
    }
    const timer = setTimeout(() => {
      searchInputRef.current?.focus();
    }, 30);
    const onOutside = (e) => {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const handleSelect = (opt) => {
    if (opt.disabled) return;
    if (multiple) {
      const strVal = String(opt.value);
      const exists = selectedValues.includes(strVal);
      const next = exists
        ? selectedValues.filter((v) => v !== strVal)
        : [...selectedValues, strVal];
      onChange?.(next);
    } else {
      onChange?.(opt.value);
      setOpen(false);
    }
  };

  const handleSearchKeyDown = (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightIdx((i) => Math.min(filtered.length - 1, i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightIdx((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (filtered[highlightIdx]) handleSelect(filtered[highlightIdx]);
    }
  };

  const triggerText = multiple
    ? selectedOptions.length > 0
      ? `${selectedOptions.length} seleccionado(s)`
      : placeholder
    : selectedOptions[0]?.label || placeholder;

  const triggerSub = !multiple ? selectedOptions[0]?.sublabel : '';
  const triggerBadge = !multiple ? selectedOptions[0]?.badge : '';

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      {label && (
        <label className="block text-[11px] font-bold text-slate-700 mb-1">
          {label}
        </label>
      )}
      <button
        type="button"
        disabled={disabled}
        onClick={() => !disabled && setOpen((o) => !o)}
        className={`w-full px-3 py-2 rounded-xl border bg-white text-left flex items-center justify-between gap-2 transition cursor-pointer focus:outline-none focus:ring-2 focus:ring-emerald-500/40 focus:border-emerald-600 ${
          disabled
            ? 'opacity-50 cursor-not-allowed border-slate-200 bg-slate-50'
            : open
              ? 'border-emerald-600 ring-2 ring-emerald-500/20'
              : 'border-slate-200 hover:border-slate-300'
        }`}
      >
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 min-w-0">
            <span
              className={`text-xs font-semibold truncate ${
                selectedOptions.length > 0 ? 'text-slate-900' : 'text-slate-400'
              }`}
            >
              {triggerText}
            </span>
            {triggerBadge && (
              <span className="px-1.5 py-0.5 rounded-md bg-emerald-50 text-emerald-800 border border-emerald-200 text-[10px] font-bold shrink-0">
                {triggerBadge}
              </span>
            )}
          </div>
          {triggerSub && (
            <div className="text-[10.5px] text-slate-500 truncate mt-0.5">{triggerSub}</div>
          )}
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {clearable && selectedOptions.length > 0 && !disabled && (
            <span
              role="button"
              tabIndex={-1}
              onClick={(e) => {
                e.stopPropagation();
                onChange?.(multiple ? [] : '');
              }}
              className="p-0.5 rounded hover:bg-slate-100 text-slate-400 hover:text-slate-700"
              title="Limpiar"
            >
              <X className="w-3.5 h-3.5" />
            </span>
          )}
          <ChevronDown
            className={`w-4 h-4 text-slate-400 transition-transform ${open ? 'rotate-180 text-emerald-700' : ''}`}
          />
        </div>
      </button>

      {open && (
        <>
          {/* Backdrop móvil */}
          <div
            className="fixed inset-0 bg-slate-900/40 z-[1080] md:hidden"
            onClick={() => setOpen(false)}
          />
          <div
            className="fixed inset-x-0 bottom-0 z-[1090] rounded-t-2xl bg-white border-t border-slate-200 shadow-2xl max-h-[75vh] flex flex-col md:absolute md:inset-x-auto md:bottom-auto md:left-0 md:right-0 md:top-full md:mt-1.5 md:rounded-xl md:border md:shadow-xl md:max-h-72"
          >
            <div className="p-2.5 border-b border-slate-100 flex items-center gap-2">
              <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <input
                ref={searchInputRef}
                type="text"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setHighlightIdx(0);
                }}
                onKeyDown={handleSearchKeyDown}
                placeholder={searchPlaceholder}
                className="w-full text-xs text-slate-800 placeholder:text-slate-400 bg-transparent focus:outline-none"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  className="text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="md:hidden px-2 py-1 rounded-lg bg-slate-100 text-slate-700 text-[11px] font-bold"
              >
                Listo
              </button>
            </div>

            <div className="overflow-y-auto p-1.5 space-y-0.5 flex-1">
              {filtered.length === 0 ? (
                <div className="py-6 text-center text-xs text-slate-400">{emptyText}</div>
              ) : (
                filtered.map((opt, idx) => {
                  const isSel = selectedValues.includes(String(opt.value));
                  const isHi = idx === highlightIdx;
                  return (
                    <button
                      key={String(opt.value)}
                      type="button"
                      disabled={opt.disabled}
                      onMouseEnter={() => setHighlightIdx(idx)}
                      onClick={() => handleSelect(opt)}
                      className={`w-full px-2.5 py-2 rounded-lg text-left flex items-center justify-between gap-2 transition cursor-pointer ${
                        isSel
                          ? 'bg-emerald-50 text-emerald-950'
                          : isHi
                            ? 'bg-slate-100 text-slate-900'
                            : 'text-slate-800 hover:bg-slate-50'
                      } ${opt.disabled ? 'opacity-40 cursor-not-allowed' : ''}`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-xs font-semibold truncate">{opt.label}</span>
                          {opt.badge && (
                            <span className="px-1.5 py-0.2 rounded bg-slate-100 text-slate-600 text-[10px] font-bold">
                              {opt.badge}
                            </span>
                          )}
                        </div>
                        {opt.sublabel && (
                          <div className="text-[10.5px] text-slate-500 truncate">{opt.sublabel}</div>
                        )}
                      </div>
                      {isSel && <Check className="w-4 h-4 text-emerald-700 shrink-0" />}
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
