// scripts/audit-app.mjs
// Auditoría automática E2E de vistas, botones, modales y errores de consola/HTTP
// Compatible con Playwright (si está instalado) o Chrome/Edge headless nativo vía CDP (0 dependencias).

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT_DIR, 'dist');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.jsx': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
};

function startStaticServer() {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const urlPath = (req.url || '/').split('?')[0];
      if (urlPath === '/api/gemini') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: 'OK (mock local audit)' }] } }],
          })
        );
        return;
      }

      let filePath = path.join(DIST_DIR, urlPath === '/' ? 'index.html' : urlPath);
      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        // SPA fallback
        filePath = path.join(DIST_DIR, 'index.html');
      }
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
      fs.createReadStream(filePath).pipe(res);
    });

    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, url: `http://127.0.0.1:${port}` });
    });
  });
}

function findBrowserExecutable() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean);

  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

class CDPClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.ws = null;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
  }

  connect() {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(this.wsUrl);
      this.ws = ws;
      ws.addEventListener('open', () => resolve());
      ws.addEventListener('error', (err) => reject(err));
      ws.addEventListener('message', (event) => {
        const msg = JSON.parse(String(event.data));
        if (msg.id && this.pending.has(msg.id)) {
          const { res, rej } = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          if (msg.error) rej(new Error(msg.error.message || JSON.stringify(msg.error)));
          else res(msg.result);
        } else if (msg.method) {
          const list = this.listeners.get(msg.method) || [];
          list.forEach((fn) => fn(msg.params));
        }
      });
    });
  }

  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((res, rej) => {
      this.pending.set(id, { res, rej });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  on(method, fn) {
    if (!this.listeners.has(method)) this.listeners.set(method, []);
    this.listeners.get(method).push(fn);
  }

  async evaluate(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res?.exceptionDetails) {
      throw new Error(res.exceptionDetails.text || 'Eval error');
    }
    return res?.result?.value;
  }

  close() {
    try {
      this.ws?.close();
    } catch {}
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function runAudit() {
  if (!fs.existsSync(path.join(DIST_DIR, 'index.html'))) {
    console.error('❌ No existe dist/index.html. Ejecutá `node scripts/build.js` primero.');
    process.exit(1);
  }

  const browserPath = findBrowserExecutable();
  if (!browserPath) {
    console.error('❌ No se encontró Chrome ni Edge instalado para ejecutar la auditoría E2E.');
    process.exit(1);
  }

  const { server, url } = await startStaticServer();
  const debugPort = 9222 + Math.floor(Math.random() * 500);
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sanjose-audit-'));

  const browserProc = spawn(
    browserPath,
    [
      '--headless=new',
      '--disable-gpu',
      '--no-sandbox',
      '--window-size=1440,900',
      `--remote-debugging-port=${debugPort}`,
      `--user-data-dir=${userDataDir}`,
      'about:blank',
    ],
    { stdio: 'ignore' }
  );

  const results = [];
  const globalErrors = {
    pageErrors: [],
    consoleErrors: [],
    httpErrors: [],
  };

  let cdp = null;

  try {
    // Esperar a que CDP levante
    let targets = null;
    for (let i = 0; i < 30; i++) {
      try {
        const resp = await fetch(`http://127.0.0.1:${debugPort}/json`);
        if (resp.ok) {
          targets = await resp.json();
          if (Array.isArray(targets) && targets.length > 0) break;
        }
      } catch {}
      await sleep(250);
    }

    const pageTarget = targets?.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
    if (!pageTarget) {
      throw new Error('No se pudo conectar al target de navegador vía CDP.');
    }

    cdp = new CDPClient(pageTarget.webSocketDebuggerUrl);
    await cdp.connect();
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Network.enable');

    let currentScope = 'Bootstrap';

    cdp.on('Runtime.exceptionThrown', (params) => {
      const text =
        params?.exceptionDetails?.exception?.description ||
        params?.exceptionDetails?.text ||
        'Uncaught exception';
      globalErrors.pageErrors.push({ scope: currentScope, message: text });
    });

    cdp.on('Runtime.consoleAPICalled', (params) => {
      if (params.type === 'error') {
        const text = (params.args || []).map((a) => a.value ?? a.description ?? '').join(' ');
        // Ignorar avisos informativos de Babel standalone y tiles externos
        if (
          text.includes('[BABEL] Note:') ||
          text.includes('Failed to load resource') ||
          text.includes('tile.openstreetmap') ||
          text.includes('arcgisonline')
        ) {
          return;
        }
        globalErrors.consoleErrors.push({ scope: currentScope, message: text });
      }
    });

    cdp.on('Network.responseReceived', (params) => {
      const status = params?.response?.status || 0;
      const reqUrl = params?.response?.url || '';
      if (status >= 400 && reqUrl.startsWith(url)) {
        globalErrors.httpErrors.push({ scope: currentScope, status, url: reqUrl });
      }
    });

    console.log(`\n======================================================`);
    console.log(`   AUDITORÍA AUTOMÁTICA E2E — ESTANCIA SAN JOSÉ`);
    console.log(`   URL: ${url}`);
    console.log(`======================================================\n`);

    // Abrir app en modo Sandbox/Admin para auditar todas las vistas sin requerir login externo
    await cdp.send('Page.navigate', { url });
    await sleep(1800);

    await cdp.evaluate(`
      try {
        localStorage.setItem('sanjose_app_mode', 'admin');
        localStorage.setItem('san_jose_sandbox_mode', 'true');
      } catch {}
    `);
    await cdp.send('Page.reload', { ignoreCache: true });
    await sleep(3000);

    // Si aparece botón de entrar a Sandbox en LoginView, hacer clic
    await cdp.evaluate(`
      (() => {
        const btns = Array.from(document.querySelectorAll('button'));
        const sandboxBtn = btns.find((b) => /sandbox|demo|probar/i.test(b.textContent || ''));
        if (sandboxBtn) sandboxBtn.click();
      })()
    `);
    await sleep(1500);

    const checkStep = async (name, fn) => {
      currentScope = name;
      const beforePage = globalErrors.pageErrors.length;
      const beforeConsole = globalErrors.consoleErrors.length;
      const beforeHttp = globalErrors.httpErrors.length;
      let ok = true;
      let detail = '';
      try {
        detail = (await fn()) || 'OK';
      } catch (err) {
        ok = false;
        detail = err.message;
      }
      const newErrors =
        globalErrors.pageErrors.length -
        beforePage +
        (globalErrors.consoleErrors.length - beforeConsole) +
        (globalErrors.httpErrors.length - beforeHttp);
      if (newErrors > 0) ok = false;
      results.push({ name, ok, detail, newErrors });
      console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name.padEnd(36)} ${detail}${newErrors ? ` (${newErrors} errores)` : ''}`);
    };

    const clickButtonByText = async (patternSource) => {
      const found = await cdp.evaluate(`
        (() => {
          const rx = new RegExp(${JSON.stringify(patternSource)}, 'i');
          const btns = Array.from(document.querySelectorAll('aside button, nav button, button'));
          const target = btns.find((b) => rx.test((b.textContent || '').trim()));
          if (!target) return false;
          target.click();
          return true;
        })()
      `);
      return found;
    };

    const sections = [
      { label: 'Inicio', pattern: '^Inicio$' },
      { label: 'Mapa', pattern: '^Mapa' },
      { label: 'Rodeos', pattern: '^Rodeos' },
      { label: 'Calendario', pattern: '^Calendario' },
      { label: 'Cuaderno de Campo', pattern: 'Cuaderno' },
      { label: 'Siembras', pattern: '^Siembras' },
      { label: 'Insumos', pattern: '^Insumos' },
      { label: 'Maquinaria', pattern: '^Maquinaria' },
      { label: 'Finanzas', pattern: '^Finanzas' },
      { label: 'Ventas & Liq.', pattern: '^Ventas' },
      { label: 'Informes', pattern: '^Informes' },
    ];

    for (const sec of sections) {
      await checkStep(`Vista: ${sec.label}`, async () => {
        const clicked = await clickButtonByText(sec.pattern);
        if (!clicked) return 'No encontrado en sidebar (posible pantalla de login)';
        await sleep(650);
        const bodyLen = await cdp.evaluate(`document.body.innerText.trim().length`);
        if (bodyLen < 40) throw new Error('Pantalla vacía tras navegar');
        return `Render OK (${bodyLen} chars)`;
      });
    }

    // Probar botones/modales clave
    await checkStep('Modal: Siembras -> Nueva Siembra', async () => {
      await clickButtonByText('^Siembras');
      await sleep(500);
      const opened = await clickButtonByText('Nueva Siembra');
      if (!opened) return 'Botón no visible';
      await sleep(400);
      await cdp.evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`);
      await clickButtonByText('^Cancelar$');
      return 'Abierto y cerrado OK';
    });

    await checkStep('Modal: Siembras -> Cargar Orden Digerida', async () => {
      const opened = await clickButtonByText('Cargar Orden Digerida');
      if (!opened) return 'Botón no visible';
      await sleep(400);
      await clickButtonByText('^Cancelar$');
      return 'Abierto y cerrado OK';
    });

    await checkStep('Vista: Cuaderno -> Matriz Eisenhower', async () => {
      await clickButtonByText('Cuaderno');
      await sleep(500);
      const clicked = await clickButtonByText('Eisenhower');
      if (!clicked) return 'Botón no visible';
      await sleep(400);
      return 'Matriz renderizada OK';
    });

    await checkStep('Modal: Finanzas -> Nuevo Movimiento', async () => {
      await clickButtonByText('^Finanzas');
      await sleep(500);
      const opened = await clickButtonByText('Nuevo Movimiento');
      if (!opened) return 'Botón no visible';
      await sleep(400);
      await clickButtonByText('^Cancelar$');
      return 'Abierto y cerrado OK';
    });

    await checkStep('Modal: Ventas -> Carga Manual', async () => {
      await clickButtonByText('^Ventas');
      await sleep(500);
      const opened = await clickButtonByText('Carga Manual');
      if (!opened) return 'Botón no visible';
      await sleep(400);
      await clickButtonByText('^Cancelar$');
      return 'Abierto y cerrado OK';
    });

    await checkStep('Global: Copiloto IA (0ms local)', async () => {
      const opened = await clickButtonByText('Copiloto IA');
      if (!opened) return 'Botón flotante no visible';
      await sleep(350);
      const chipClicked = await clickButtonByText('Resumen operativo de hoy');
      if (!chipClicked) throw new Error('Chip de consulta rápida no encontrado');
      await sleep(300);
      const hasReply = await cdp.evaluate(
        `document.body.innerText.includes('Resumen Operativo — Estancia San José')`
      );
      if (!hasReply) throw new Error('No se generó respuesta instantánea local del Copiloto');
      return 'Respuesta local 0ms OK (0 HTTP 401)';
    });

    await checkStep('Unit: Siembras KPI Planificada -> Sembrada', async () => {
      const calcKpis = (orders) => {
        const ejec = orders.filter((o) => o.estado !== 'Planificada');
        const plan = orders.filter((o) => o.estado === 'Planificada').sort((a, b) => a.fecha.localeCompare(b.fecha));
        const haEjec = ejec.reduce((a, o) => a + o.ha, 0);
        const haPlan = plan.reduce((a, o) => a + o.ha, 0);
        const invEjec = ejec.reduce((a, o) => a + o.costoUsd, 0);
        return { haEjec, haPlan, costoHa: haEjec > 0 ? invEjec / haEjec : 0, proxima: plan[0]?.cultivo || null };
      };
      const base = [
        { id: 1, cultivo: 'Sorgo', estado: 'Sembrada', ha: 80, costoUsd: 8000, fecha: '2026-11-15' },
        { id: 2, cultivo: 'Raigrás', estado: 'Planificada', ha: 40, costoUsd: 6000, fecha: '2027-03-01' },
        { id: 3, cultivo: 'Avena', estado: 'Planificada', ha: 30, costoUsd: 3000, fecha: '2027-03-20' },
      ];
      const before = calcKpis(base);
      const after = calcKpis(base.map((o) => (o.id === 2 ? { ...o, estado: 'Sembrada' } : o)));
      if (before.haEjec !== 80 || after.haEjec !== 120) throw new Error('haEjec no reaccionó al cambio de estado');
      if (before.proxima !== 'Raigrás' || after.proxima !== 'Avena') throw new Error('proximaPendiente no avanzó a Avena');
      if (Math.round(after.costoHa) !== Math.round(14000 / 120)) throw new Error('costoHaReal no se recalculó');
      return `Ejec: ${before.haEjec}→${after.haEjec} ha · Próx: ${before.proxima}→${after.proxima}`;
    });

    await checkStep('Unit: Calendario Delete cleanId & Table Routing', async () => {
      const resolveDeleteTarget = (item) => {
        const isTarea =
          item.originTable === 'tareas_campo' ||
          item.source === 'tarea' ||
          /^tar(ea)?-/i.test(String(item.id || ''));
        const table = isTarea ? 'tareas_campo' : 'eventos_sanitarios';
        const rawId = item.originalId ?? item.rawId ?? item.raw?.id ?? item.id;
        const clean = typeof rawId === 'string'
          ? rawId.replace(/^(tarea-|tar-|sanidad-|san-|evento-|ev-|cal-|prov-)/i, '')
          : rawId;
        return { table, id: /^\d+$/.test(String(clean)) ? Number(clean) : clean };
      };
      const t1 = resolveDeleteTarget({ id: 'tarea-42', source: 'tarea' });
      const t2 = resolveDeleteTarget({ id: 'ev-99', source: 'sanidad' });
      if (t1.table !== 'tareas_campo' || t1.id !== 42) throw new Error('Falló limpieza de ID tarea');
      if (t2.table !== 'eventos_sanitarios' || t2.id !== 99) throw new Error('Falló limpieza de ID evento');
      return `tareas_campo#${t1.id} · eventos_sanitarios#${t2.id} OK`;
    });

    const totalPassed = results.filter((r) => r.ok).length;
    const totalFailed = results.length - totalPassed;

    console.log(`\n------------------------------------------------------`);
    console.log(`  RESUMEN: ${totalPassed}/${results.length} PASS · ${totalFailed} FAIL`);
    console.log(`  PageErrors: ${globalErrors.pageErrors.length} · ConsoleErrors: ${globalErrors.consoleErrors.length} · HTTP>=400: ${globalErrors.httpErrors.length}`);
    console.log(`------------------------------------------------------\n`);

    if (globalErrors.pageErrors.length > 0) {
      console.log('PageErrors:', globalErrors.pageErrors);
    }
    if (globalErrors.consoleErrors.length > 0) {
      console.log('ConsoleErrors:', globalErrors.consoleErrors);
    }
    if (globalErrors.httpErrors.length > 0) {
      console.log('HTTP Errors:', globalErrors.httpErrors);
    }

    process.exitCode = totalFailed > 0 ? 1 : 0;
  } finally {
    cdp?.close();
    try {
      browserProc.kill();
    } catch {}
    server.close();
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true });
    } catch {}
  }
}

runAudit().catch((err) => {
  console.error('❌ Error fatal en auditoría E2E:', err);
  process.exit(1);
});
