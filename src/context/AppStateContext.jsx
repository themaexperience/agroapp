import React, { createContext, useContext } from 'react';

export const UNIFIED_STATE_CACHE_KEY = 'sanjose_unified_state_v1';
export const DATA_CHANGED_EVENT = 'sanjose:data-changed';

export function readUnifiedStateCache() {
  if (typeof window === 'undefined') return {};
  try {
    const raw = localStorage.getItem(UNIFIED_STATE_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function writeUnifiedStateCache(snapshot) {
  if (typeof window === 'undefined' || !snapshot || typeof snapshot !== 'object') return;
  try {
    localStorage.setItem(
      UNIFIED_STATE_CACHE_KEY,
      JSON.stringify({ ...snapshot, _updatedAt: Date.now() })
    );
  } catch {
    // Si la cuota de localStorage se excede por el padrón completo de animales, guardar sin animales
    try {
      const { animales, ...compact } = snapshot;
      localStorage.setItem(
        UNIFIED_STATE_CACHE_KEY,
        JSON.stringify({ ...compact, _updatedAt: Date.now() })
      );
    } catch {
      // Ignorar si el almacenamiento está deshabilitado o lleno
    }
  }
}

export const AppStateContext = createContext(null);

export function useAppState() {
  return useContext(AppStateContext);
}

export function AppStateProvider({ value, children }) {
  return <AppStateContext.Provider value={value}>{children}</AppStateContext.Provider>;
}

export default AppStateProvider;
