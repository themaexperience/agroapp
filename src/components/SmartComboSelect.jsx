import React, { useState, useRef, useEffect, useLayoutEffect, useMemo, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, X, Check } from 'lucide-react';

/**
 * SmartComboSelect — Reemplazo unificado de <input list> + <datalist> nativos.
 *
 * - Al hacer clic / enfocar / tocar ▼ despliega SIEMPRE la lista completa (aunque ya haya un valor).
 * - Recién al escribir caracteres nuevos filtra dinámicamente las sugerencias.
 * - allowCustom = true permite dejar texto libre personalizado.
 * - Botón × para limpiar en 1 clic. Cierra con clic afuera o Escape.
 * - Lista flotante renderizada en portal (position: fixed) para no ser recortada por modales con scroll.
 *
 * Props:
 *  value: string
 *  onChange: (nuevoValor: string) => void
 *  options: Array<string | { value: string, label?: string }>
 *  placeholder, required, disabled, id, name, autoFocus
 *  allowCustom (default true): si es false, al salir del campo se descarta el texto que no coincida con una opción.
 *  size: 'md' (h-10, por defecto) | 'sm' (h-8, para tablas compactas)
 *  className: clases extra del contenedor
 */
export default function SmartComboSelect({
  value = '',
  onChange,
  options = [],
  placeholder = 'Elegir o escribir...',
  required = false,
  disabled = false,
  allowCustom = true,
  size = 'md',
  id,
  name,
  autoFocus = false,
  className = '',
  emptyText = 'Sin coincidencias',
}) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState(false);
  const [highlight, setHighlight] = useState(-1);
  const [pos, setPos] = useState(null);
  const wrapRef = useRef(null);
  const inputRef = useRef(null);
  const listRef = useRef(null);

  const normalized = useMemo(
    () =>
      (options || [])
        .filter((o) => o !== null && o !== undefined && o !== '')
        .map((o) =>
          typeof o === 'object'
            ? { value: String(o.value ?? ''), label: String(o.label ?? o.value ?? '') }
            : { value: String(o), label: String(o) }
        )
        .filter((o, i, arr) => arr.findIndex((x) => x.value === o.value) === i),
    [options]
  );

  const strVal = value === null || value === undefined ? '' : String(value);
  const norm = (s) =>
    String(s || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim();

  const visible = useMemo(() => {
    if (!typed || !strVal.trim()) return normalized;
    const q = norm(strVal);
    return normalized.filter((o) => norm(o.label).includes(q) || norm(o.value).includes(q));
  }, [normalized, typed, strVal]);

  const updatePosition = useCallback(() => {
    const el = wrapRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const spaceBelow = window.innerHeight - r.bottom;
    const maxH = 224; // max-h-56
    const dropUp = spaceBelow < Math.min(maxH, 160) && r.top > spaceBelow;
    setPos({
      left: r.left,
      width: r.width,
      top: dropUp ? undefined : r.bottom + 4,
      bottom: dropUp ? window.innerHeight - r.top + 4 : undefined,
    });
  }, []);

  const openList = useCallback(() => {
    if (disabled) return;
    setTyped(false);
    const idx = normalized.findIndex((o) => norm(o.value) === norm(strVal));
    setHighlight(idx);
    updatePosition();
    setOpen(true);
  }, [disabled, normalized, strVal, updatePosition]);

  const closeList = useCallback(() => {
    setOpen(false);
    setTyped(false);
    setHighlight(-1);
    if (!allowCustom && strVal && !normalized.some((o) => o.value === strVal)) {
      const match = normalized.find((o) => norm(o.value) === norm(strVal) || norm(o.label) === norm(strVal));
      onChange?.(match ? match.value : '');
    }
  }, [allowCustom, strVal, normalized, onChange]);

  // Reposicionar mientras está abierto (scroll en modales / resize)
  useLayoutEffect(() => {
    if (!open) return undefined;
    updatePosition();
    const handler = () => updatePosition();
    window.addEventListener('resize', handler);
    window.addEventListener('scroll', handler, true);
    return () => {
      window.removeEventListener('resize', handler);
      window.removeEventListener('scroll', handler, true);
    };
  }, [open, updatePosition]);

  // Clic afuera
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => {
      if (wrapRef.current?.contains(e.target)) return;
      if (listRef.current?.contains(e.target)) return;
      closeList();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('touchstart', onDown);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('touchstart', onDown);
    };
  }, [open, closeList]);

  // Mantener visible el ítem resaltado
  useEffect(() => {
    if (!open || highlight < 0 || !listRef.current) return;
    const el = listRef.current.querySelector(`[data-idx="${highlight}"]`);
    el?.scrollIntoView?.({ block: 'nearest' });
  }, [highlight, open]);

  const selectOption = (opt) => {
    onChange?.(opt.value);
    setOpen(false);
    setTyped(false);
    setHighlight(-1);
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Escape') {
      if (open) {
        e.preventDefault();
        e.stopPropagation();
        closeList();
      }
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!open) {
        openList();
        return;
      }
      setHighlight((h) => Math.min(visible.length - 1, h + 1));
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlight((h) => Math.max(0, h - 1));
      return;
    }
    if (e.key === 'Enter' && open && highlight >= 0 && visible[highlight]) {
      e.preventDefault();
      selectOption(visible[highlight]);
      return;
    }
    if (e.key === 'Tab' && open) {
      closeList();
    }
  };

  const heightCls = size === 'sm' ? 'h-8 text-[11px]' : 'h-10 text-xs';

  const dropdown =
    open && pos && typeof document !== 'undefined'
      ? createPortal(
          <ul
            ref={listRef}
            role="listbox"
            style={{
              position: 'fixed',
              left: pos.left,
              width: Math.max(pos.width, 180),
              top: pos.top,
              bottom: pos.bottom,
            }}
            className="z-[1500] bg-white border border-slate-200 rounded-xl shadow-lg max-h-56 overflow-y-auto py-1 text-xs"
          >
            {visible.length === 0 ? (
              <li className="px-3 py-2 text-slate-400 italic">
                {allowCustom && strVal.trim() ? `Usar "${strVal.trim()}" como texto libre` : emptyText}
              </li>
            ) : (
              visible.map((opt, idx) => {
                const selected = norm(opt.value) === norm(strVal);
                const active = idx === highlight;
                return (
                  <li
                    key={opt.value}
                    data-idx={idx}
                    role="option"
                    aria-selected={selected}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      selectOption(opt);
                    }}
                    onMouseEnter={() => setHighlight(idx)}
                    className={`px-3 py-2 flex items-center justify-between gap-2 cursor-pointer ${
                      selected
                        ? 'bg-emerald-50 text-emerald-900 font-bold'
                        : active
                        ? 'bg-slate-50 text-slate-900'
                        : 'text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <span className="truncate">{opt.label}</span>
                    {selected && <Check className="w-3.5 h-3.5 text-emerald-700 shrink-0" />}
                  </li>
                );
              })
            )}
          </ul>,
          document.body
        )
      : null;

  return (
    <div
      ref={wrapRef}
      className={`relative w-full flex items-center bg-white border border-slate-200 focus-within:border-emerald-600 rounded-xl transition ${
        disabled ? 'opacity-60 cursor-not-allowed' : ''
      } ${heightCls} ${className}`}
    >
      <input
        ref={inputRef}
        id={id}
        name={name}
        type="text"
        autoComplete="off"
        autoFocus={autoFocus}
        required={required}
        disabled={disabled}
        value={strVal}
        placeholder={placeholder}
        onFocus={openList}
        onClick={() => {
          if (!open) openList();
        }}
        onChange={(e) => {
          onChange?.(e.target.value);
          setTyped(true);
          setHighlight(0);
          if (!open) {
            updatePosition();
            setOpen(true);
          }
        }}
        onKeyDown={handleKeyDown}
        className="flex-1 min-w-0 h-full bg-transparent pl-3 pr-1 font-semibold text-slate-900 placeholder:text-slate-400 placeholder:font-normal focus:outline-none rounded-xl"
      />
      {strVal && !disabled && (
        <button
          type="button"
          tabIndex={-1}
          title="Limpiar"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            onChange?.('');
            setTyped(false);
            setHighlight(-1);
            inputRef.current?.focus();
            updatePosition();
            setOpen(true);
          }}
          className="px-1 text-slate-400 hover:text-slate-700 cursor-pointer shrink-0"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      )}
      <button
        type="button"
        tabIndex={-1}
        title="Ver opciones"
        disabled={disabled}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          if (open) closeList();
          else {
            inputRef.current?.focus();
            openList();
          }
        }}
        className="pr-2.5 pl-1 h-full text-slate-400 hover:text-slate-700 cursor-pointer shrink-0"
      >
        <ChevronDown className={`w-4 h-4 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {dropdown}
    </div>
  );
}
