#!/usr/bin/env node
/**
 * run-layout-guard.mjs — Automated read-only layout stability runner.
 * Uses `playwright-cli` (no extra npm install) to run layout-guard.js checks:
 *   1. Static CSS check (table-layout: auto, scrollbar-gutter, horizontal overflow)
 *   2. Safe read-only tab switching check ([role="tab"] by default):
 *      - column width drift across tabs (tolerance default 0.5px)
 *      - unrelated region width/height/x/y drift across tabs
 *      - optional scrollTop preservation across tabs (--scroll-test)
 *   3. Optional classic 15px scrollbar injection (--classic-scrollbar)
 *
 * Usage:
 *   node scripts/run-layout-guard.mjs --url http://localhost:5173/list [options]
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROBE_PATH = path.join(__dirname, 'layout-guard.js');

function parseArgs(argv) {
  const opts = {
    url: '',
    viewport: '1440x900',
    tabSelector: '[role="tab"]',
    classicScrollbar: false,
    scrollTest: false,
    tolerance: 0.5,
    maxTabs: 8,
    settleMs: 300,
    json: false,
    keepOpen: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--url') opts.url = argv[++i] || '';
    else if (a === '--viewport') opts.viewport = argv[++i] || opts.viewport;
    else if (a === '--tab-selector') opts.tabSelector = argv[++i] || opts.tabSelector;
    else if (a === '--classic-scrollbar') opts.classicScrollbar = true;
    else if (a === '--scroll-test') opts.scrollTest = true;
    else if (a === '--tolerance') opts.tolerance = Number(argv[++i]);
    else if (a === '--max-tabs') opts.maxTabs = Number(argv[++i]);
    else if (a === '--settle-ms') opts.settleMs = Number(argv[++i]);
    else if (a === '--json') opts.json = true;
    else if (a === '--keep-open') opts.keepOpen = true;
    else if (a === '--help' || a === '-h') {
      console.log(`Usage: node run-layout-guard.mjs --url <url> [options]
Options:
  --viewport <WxH>          Viewport size (default: 1440x900)
  --tab-selector <css>      Read-only tab selector (default: [role="tab"])
  --classic-scrollbar       Inject 15px classic scrollbar CSS (exposes headless overlay blind spot)
  --scroll-test             Scroll down >=200px before switching tabs to check scrollTop preservation
  --tolerance <px>          Allowed geometry delta in px (default: 0.5)
  --max-tabs <n>            Max tabs to cycle (default: 8)
  --settle-ms <ms>          Extra settle wait after click (default: 300)
  --json                    Print raw JSON report
  --keep-open               Do not close the browser session on exit`);
      process.exit(0);
    }
  }
  if (!opts.url) {
    console.error('Error: --url is required. Run with --help for usage.');
    process.exit(2);
  }
  const [vw, vh] = opts.viewport.split('x').map(Number);
  if (!vw || !vh) {
    console.error(`Error: invalid --viewport "${opts.viewport}", expected WxH (e.g. 1440x900).`);
    process.exit(2);
  }
  opts.width = vw;
  opts.height = vh;
  return opts;
}

function runCli(session, args, raw = false) {
  const full = [`-s=${session}`, ...args];
  if (raw) full.push('--raw');
  try {
    return execFileSync('playwright-cli', full, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 10 * 1024 * 1024,
    });
  } catch (err) {
    const stderr = err?.stderr ? String(err.stderr).trim() : '';
    const stdout = err?.stdout ? String(err.stdout).trim() : '';
    throw new Error(`playwright-cli ${args[0]} failed: ${stderr || stdout || err.message}`);
  }
}

function parseJsonResult(output) {
  const trimmed = output.trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    // playwright-cli sometimes wraps result after "### Result" header
    const marker = '### Result';
    const idx = trimmed.indexOf(marker);
    if (idx !== -1) {
      const after = trimmed.slice(idx + marker.length).trim();
      const firstLine = after.split('\n')[0].trim();
      return JSON.parse(firstLine);
    }
    throw new Error(`Failed to parse JSON output:\n${trimmed.slice(0, 500)}`);
  }
}

function printReport(report) {
  const icon = (s) => (s === 'FAIL' ? 'FAIL' : s === 'WARN' ? 'WARN' : 'PASS');
  console.log(`\n=== Layout Guard Report ===`);
  console.log(`URL: ${report.url}`);
  console.log(`Viewport: ${report.viewport} | ClassicScrollbar: ${report.classicScrollbar} | Tolerance: ${report.tolerance}px`);
  console.log(`\n[STATIC] ${icon(report.static.status)} (tables=${report.static.tables.length}, ariaTables=${report.static.ariaTables.length}, overflowX=${report.static.overflowX}, gutter=${report.static.primaryScroller?.scrollbarGutter})`);
  for (const f of report.static.findings) {
    console.log(`  - [${f.level}] ${f.rule} @ ${f.target}: ${f.detail}`);
  }

  console.log(`\n[TABS] Checked ${report.tabs.length} tab transition(s) (selector=${report.tabSelector})`);
  if (!report.tabs.length) {
    console.log('  (No visible matching tabs found — skipped column/tab diff)');
  }
  for (const t of report.tabs) {
    console.log(`  Tab "${t.from}" -> "${t.to}" | COLS: ${icon(t.cols.status)} (fails=${t.cols.failCount}, scroll=${t.cols.scrollBefore}->${t.cols.scrollAfter}) | GEO: ${icon(t.geo.status)} (fails=${t.geo.failCount}, doublePad=${t.geo.scrollbarDelta?.doublePadRisk})`);
    for (const f of t.cols.failures) {
      if (f.type === 'col-width-drift') {
        console.log(`    - [COLS FAIL] ${f.table} col#${f.col} "${f.headerAfter}": ${f.beforeW}px -> ${f.afterW}px (dw=${f.dw >= 0 ? '+' : ''}${f.dw}px, layout=${f.tableLayout}, bodyMaxLen=${f.bodyMaxLenBefore}->${f.bodyMaxLenAfter})`);
      } else {
        console.log(`    - [COLS FAIL] ${f.type}: ${JSON.stringify(f)}`);
      }
    }
    for (const f of t.geo.failures.slice(0, 10)) {
      console.log(`    - [GEO FAIL] ${f.scope} @ ${f.selector}: dx=${f.dx}, dy=${f.dy}, dw=${f.dw}, dh=${f.dh}`);
    }
  }
  console.log(`\nOVERALL: ${report.overall}`);
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const probeSrc = fs.readFileSync(PROBE_PATH, 'utf8');
  const session = `lg-${Date.now()}`;

  try {
    runCli(session, ['open', opts.url, '--browser', 'chromium']);
  } catch (err) {
    console.error('Could not launch playwright-cli. Ensure playwright-cli is installed and on PATH.');
    console.error(err.message);
    process.exit(2);
  }

  let report;
  try {
    runCli(session, ['resize', String(opts.width), String(opts.height)]);

    const code = `async (page) => {
      const cfg = ${JSON.stringify({
        tabSelector: opts.tabSelector,
        classicScrollbar: opts.classicScrollbar,
        scrollTest: opts.scrollTest,
        tolerance: opts.tolerance,
        maxTabs: opts.maxTabs,
        settleMs: opts.settleMs,
      })};

      if (cfg.classicScrollbar) {
        await page.addStyleTag({
          content: \`
            ::-webkit-scrollbar { width: 15px !important; height: 15px !important; }
            ::-webkit-scrollbar-track { background: #f1f1f1 !important; }
            ::-webkit-scrollbar-thumb { background: #c1c1c1 !important; }
          \`,
        });
        await page.waitForTimeout(100);
      }

      await page.addScriptTag({ content: ${JSON.stringify(probeSrc)} });
      await page.waitForLoadState('networkidle').catch(() => {});
      await page.waitForTimeout(200);

      const staticAudit = await page.evaluate(() => window.__lg.auditStatic());

      if (cfg.scrollTest) {
        await page.evaluate(() => {
          const s = window.__lg.scrollPos();
          if (s.maxScroll < 200) return;
          if (s.selector === 'html' || s.selector === 'body') {
            (document.scrollingElement || document.documentElement).scrollTop = Math.min(300, s.maxScroll);
          } else {
            const el = [...document.querySelectorAll('*')].find(
              (n) => /(auto|scroll)/.test(getComputedStyle(n).overflowY) && n.scrollHeight > n.clientHeight + 1
            );
            if (el) el.scrollTop = Math.min(300, el.scrollHeight - el.clientHeight);
          }
        });
        await page.waitForTimeout(100);
      }

      const tabCount = await page.locator(cfg.tabSelector).count();
      const tabResults = [];

      const visibleTabIndices = [];
      for (let i = 0; i < tabCount && visibleTabIndices.length < cfg.maxTabs; i++) {
        if (await page.locator(cfg.tabSelector).nth(i).isVisible().catch(() => false)) {
          visibleTabIndices.push(i);
        }
      }

      if (visibleTabIndices.length >= 2) {
        const readTabName = async (idx) => {
          const txt = await page.locator(cfg.tabSelector).nth(idx).innerText().catch(() => '');
          return (txt || '').trim().replace(/\\s+/g, ' ').slice(0, 30) || ('tab#' + idx);
        };

        let prevIdx = visibleTabIndices[0];
        let prevName = await readTabName(prevIdx);
        for (let k = 1; k < visibleTabIndices.length; k++) {
          const nextIdx = visibleTabIndices[k];
          const nextName = await readTabName(nextIdx);
          const beforeCols = await page.evaluate(() => window.__lg.snapCols());
          const beforeGeo = await page.evaluate((sel) => window.__lg.snap({ exclude: sel }), cfg.tabSelector);

          await page.locator(cfg.tabSelector).nth(nextIdx).click();
          await page.waitForTimeout(cfg.settleMs);
          await page.evaluate(() => window.__lg.settle(500));

          const cols = await page.evaluate(({ b, tol }) => window.__lg.diffCols(b, { tolerance: tol }), {
            b: beforeCols,
            tol: cfg.tolerance,
          });
          const geo = await page.evaluate(({ b, tol, sel }) => window.__lg.diff(b, {
            tolerance: tol,
            exclude: sel,
            allowFlowShift: true,
            allowHeightChange: 'table, [role="table"], [role="grid"], [role="tabpanel"]',
          }), {
            b: beforeGeo,
            tol: cfg.tolerance,
            sel: cfg.tabSelector,
          });

          tabResults.push({ from: prevName, to: nextName, cols, geo });
          prevIdx = nextIdx;
          prevName = nextName;
        }
      }

      const hasFail =
        staticAudit.status === 'FAIL' ||
        tabResults.some((t) => t.cols.status === 'FAIL' || t.geo.status === 'FAIL');
      const hasWarn =
        staticAudit.status === 'WARN' ||
        tabResults.some((t) => t.cols.status === 'WARN');

      return {
        url: page.url(),
        viewport: ${JSON.stringify(opts.viewport)},
        classicScrollbar: cfg.classicScrollbar,
        tolerance: cfg.tolerance,
        tabSelector: cfg.tabSelector,
        static: staticAudit,
        tabs: tabResults,
        overall: hasFail ? 'FAIL' : hasWarn ? 'WARN' : 'PASS',
      };
    }`;

    const out = runCli(session, ['run-code', code], true);
    report = parseJsonResult(out);
  } finally {
    if (!opts.keepOpen) {
      try {
        runCli(session, ['close']);
      } catch {
        // ignore close errors
      }
    }
  }

  if (opts.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    printReport(report);
  }

  process.exit(report.overall === 'FAIL' ? 1 : 0);
}

main();
