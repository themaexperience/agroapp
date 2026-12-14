// src/services/geminiService.js
// Motor único blindado para llamadas a Gemini en toda la aplicación:
// - Autenticación automática con Supabase Auth Bearer Token (mismo contrato que api/gemini.js)
// - Lectura segura multi-archivo (hasta 10 archivos): .txt/.csv/.md en UTF-8, PDF/imágenes en base64 inlineData
// - Parseo blindado (safeParseGeminiJSON) que elimina "Unexpected end of JSON input"
import { supabase } from '../lib/supabase.js';

export const MAX_GEMINI_BATCH_FILES = 10;

export async function getGeminiAuthHeaders() {
  const headers = { 'Content-Type': 'application/json' };
  try {
    const { data: sessionData } = await supabase.auth.getSession();
    const authToken = sessionData?.session?.access_token || '';
    if (authToken) {
      headers['Authorization'] = `Bearer ${authToken}`;
    }
  } catch (err) {
    console.warn('[geminiService] No se pudo leer sesión de Supabase:', err);
  }
  try {
    const localKey =
      (typeof import.meta !== 'undefined' && import.meta.env?.VITE_GEMINI_API_KEY) ||
      (typeof localStorage !== 'undefined' && localStorage.getItem('sanjose_gemini_api_key')) ||
      '';
    if (String(localKey).trim()) {
      headers['X-goog-api-key'] = String(localKey).trim();
    }
  } catch {}
  return headers;
}

export function isPlainTextFile(file) {
  if (!file) return false;
  const lower = String(file.name || '').toLowerCase();
  const type = String(file.type || '').toLowerCase();
  return (
    lower.endsWith('.txt') ||
    lower.endsWith('.csv') ||
    lower.endsWith('.md') ||
    type.startsWith('text/')
  );
}

export function fileToCleanBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = String(reader.result || '');
      const idx = res.indexOf(',');
      resolve(idx >= 0 ? res.slice(idx + 1) : res);
    };
    reader.onerror = () => reject(new Error(`No se pudo leer el archivo ${file?.name || ''}`));
    reader.readAsDataURL(file);
  });
}

export async function prepareGeminiBatchFiles(files = [], maxFiles = MAX_GEMINI_BATCH_FILES) {
  const list = Array.from(files || []).slice(0, maxFiles);
  const textChunks = [];
  const binaryParts = [];

  for (const file of list) {
    if (isPlainTextFile(file)) {
      const txt = await file.text();
      if (txt && txt.trim()) {
        textChunks.push(`--- ARCHIVO: ${file.name} ---\n${txt.trim()}`);
      }
    } else {
      const data = await fileToCleanBase64(file);
      binaryParts.push({
        inlineData: {
          mimeType: file.type || 'application/pdf',
          data,
        },
      });
    }
  }

  return {
    combinedText: textChunks.join('\n\n'),
    binaryParts,
    count: list.length,
  };
}

export function safeParseGeminiJSON(rawText = '') {
  const cleaned = String(rawText || '')
    .replace(/```json\s*/gi, '')
    .replace(/```\s*/g, '')
    .trim();
  if (!cleaned) return null;

  // Intentar parseo directo primero
  try {
    return JSON.parse(cleaned);
  } catch {}

  // Extraer primer bloque JSON válido ({...} o [...])
  const objStart = cleaned.indexOf('{');
  const objEnd = cleaned.lastIndexOf('}');
  const arrStart = cleaned.indexOf('[');
  const arrEnd = cleaned.lastIndexOf(']');

  const candidates = [];
  if (objStart >= 0 && objEnd > objStart) {
    candidates.push({ start: objStart, slice: cleaned.slice(objStart, objEnd + 1) });
  }
  if (arrStart >= 0 && arrEnd > arrStart) {
    candidates.push({ start: arrStart, slice: cleaned.slice(arrStart, arrEnd + 1) });
  }
  candidates.sort((a, b) => a.start - b.start);

  for (const c of candidates) {
    try {
      return JSON.parse(c.slice);
    } catch {}
  }
  return null;
}

export async function callGeminiJSON({
  prompt,
  files = [],
  model = 'gemini-2.5-flash',
  endpoint = '/api/gemini',
}) {
  const { combinedText, binaryParts } = await prepareGeminiBatchFiles(files);
  const finalPrompt = combinedText
    ? `${prompt}\n\n${combinedText}`
    : prompt;

  const parts = [{ text: finalPrompt }, ...binaryParts];

  const headers = await getGeminiAuthHeaders();

  const response = await fetch(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model,
      contents: [{ role: 'user', parts }],
    }),
  });

  const rawBody = await response.text();
  if (!rawBody || !rawBody.trim()) {
    throw new Error(
      'El servidor de IA devolvió una respuesta vacía. Intentá nuevamente o pegá el texto directamente.'
    );
  }

  let envelope = null;
  try {
    envelope = JSON.parse(rawBody);
  } catch {
    if (!response.ok) {
      throw new Error(`Error del servidor de IA (HTTP ${response.status}).`);
    }
    throw new Error(
      'El servidor de IA devolvió un formato inesperado. Intentá nuevamente o pegá el texto directamente.'
    );
  }

  if (!response.ok) {
    const apiMsg = envelope?.error?.message || envelope?.message || `HTTP ${response.status}`;
    throw new Error(`Error IA: ${apiMsg}`);
  }

  const outText =
    envelope?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
  if (!outText.trim()) {
    throw new Error(
      'El servidor de IA devolvió una respuesta vacía. Intentá nuevamente o pegá el texto directamente.'
    );
  }

  const parsed = safeParseGeminiJSON(outText);
  if (!parsed) {
    throw new Error('No se pudo estructurar la respuesta de la IA en JSON válido.');
  }
  return parsed;
}
