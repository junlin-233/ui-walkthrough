/*!
 * layout-guard.js — Zero-dependency layout & column-width stability probe.
 * Inject once per page load via preview_evaluate / playwright-cli / DevTools.
 * Exposes window.__lg without hardcoding any project-specific class names.
 */
(() => {
  const DEFAULT_TOL = 0.5;
  const MAX_SNAP_NODES = 400;
  const MAX_REPORT_ITEMS = 30;
  const LANDMARK_SEL = [
    'header',
    'nav',
    'aside',
    'main',
    'footer',
    'section',
    'article',
    '[role="tablist"]',
    '[role="tabpanel"]',
    '[role="region"]',
    '[role="main"]',
    '[role="complementary"]',
    'table',
    '[role="table"]',
    '[role="grid"]',
  ].join(',');
  const DIALOG_SEL = '[role="dialog"], [aria-modal="true"], dialog[open]';
  const POPOVER_SEL = '[role="listbox"], [role="menu"], .ant-select-dropdown, .el-select-dropdown, .dropdown-menu';

  const r1 = (n) => Math.round(n * 10) / 10;
  const abs = Math.abs;

  function isVisible(el) {
    if (!el || el.nodeType !== 1) return false;
    if (el.hidden || el.getAttribute('aria-hidden') === 'true') return false;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) === 0) return false;
    const rect = el.getBoundingClientRect();
    return rect.width >= 1 && rect.height >= 1;
  }

  function isPopoverOpen(el) {
    if (!isVisible(el)) return false;
    const cs = getComputedStyle(el);
    return cs.pointerEvents !== 'none';
  }

  function shortClasses(el) {
    const raw = typeof el.className === 'string' ? el.className : '';
    return raw
      .trim()
      .split(/\s+/)
      .filter((c) => c && !/^(is-|has-|active|selected|hover|focus)/.test(c) && !/^[a-z0-9_-]{20,}$/i.test(c))
      .slice(0, 2);
  }

  function selectorHint(el) {
    if (!el || el.nodeType !== 1) return '?';
    const tag = el.tagName.toLowerCase();
    if (el.id) return `${tag}#${el.id}`;
    const tid = el.getAttribute('data-testid') || el.getAttribute('data-test');
    if (tid) return `${tag}[data-testid="${tid}"]`;
    const cls = shortClasses(el);
    const label = el.getAttribute('aria-label');
    if (label && cls.length) return `${tag}.${cls.join('.')}[aria-label="${label.slice(0, 24)}"]`;
    if (label) return `${tag}[aria-label="${label.slice(0, 24)}"]`;
    if (cls.length) return `${tag}.${cls.join('.')}`;
    return tag;
  }

  function stableKey(el, fallbackIdx) {
    if (el.id) return `#${el.id}`;
    const tid = el.getAttribute('data-testid') || el.getAttribute('data-test');
    if (tid) return `[data-testid="${tid}"]`;
    const parts = [];
    let cur = el;
    let depth = 0;
    while (cur && cur.nodeType === 1 && cur !== document.body && cur !== document.documentElement && depth < 5) {
      const tag = cur.tagName.toLowerCase();
      if (cur.id) {
        parts.unshift(`${tag}#${cur.id}`);
        break;
      }
      let idx = 1;
      let sib = cur.previousElementSibling;
      while (sib) {
        if (sib.tagName === cur.tagName) idx++;
        sib = sib.previousElementSibling;
      }
      const label = cur.getAttribute('aria-label');
      const cls = shortClasses(cur);
      const token = label
        ? `${tag}[aria-label="${label.slice(0, 20)}"]`
        : cls.length
          ? `${tag}.${cls[0]}:nth-of-type(${idx})`
          : `${tag}:nth-of-type(${idx})`;
      parts.unshift(token);
      cur = cur.parentElement;
      depth++;
    }
    return parts.length ? parts.join(' > ') : `node#${fallbackIdx}`;
  }

  function normalizeList(input) {
    if (!input) return [];
    const arr = Array.isArray(input) ? input : [input];
    const out = [];
    for (const item of arr) {
      if (!item) continue;
      if (typeof item === 'string') {
        try {
          out.push(...document.querySelectorAll(item));
        } catch {
          // ignore invalid selector
        }
      } else if (item.nodeType === 1) {
        out.push(item);
      }
    }
    return out;
  }

  function parsePx(val) {
    const n = parseFloat(val);
    return Number.isFinite(n) ? r1(n) : 0;
  }

  function viewportState() {
    const htmlCs = getComputedStyle(document.documentElement);
    const bodyCs = getComputedStyle(document.body);
    return {
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
      htmlClientWidth: document.documentElement.clientWidth,
      bodyClientWidth: document.body.clientWidth,
      htmlPaddingRight: parsePx(htmlCs.paddingRight),
      bodyPaddingRight: parsePx(bodyCs.paddingRight),
      htmlOverflowY: htmlCs.overflowY,
      bodyOverflowY: bodyCs.overflowY,
      htmlScrollbarGutter: htmlCs.scrollbarGutter || 'auto',
      bodyScrollbarGutter: bodyCs.scrollbarGutter || 'auto',
    };
  }

  function findScrollables() {
    const list = [];
    const docEl = document.scrollingElement || document.documentElement;
    if (docEl.scrollHeight > window.innerHeight + 1) {
      const cs = getComputedStyle(docEl);
      const bodyCs = getComputedStyle(document.body);
      const gutter =
        cs.scrollbarGutter && cs.scrollbarGutter !== 'auto'
          ? cs.scrollbarGutter
          : bodyCs.scrollbarGutter || 'auto';
      list.push({
        el: docEl,
        selector: docEl.tagName.toLowerCase(),
        isDocument: true,
        inDialog: false,
        scrollTop: r1(docEl.scrollTop),
        clientH: window.innerHeight,
        scrollH: docEl.scrollHeight,
        clientW: docEl.clientWidth,
        offsetW: window.innerWidth,
        overflowY: cs.overflowY,
        scrollbarGutter: gutter,
      });
    }
    const all = document.querySelectorAll('*');
    for (let i = 0; i < all.length; i++) {
      const el = all[i];
      if (el === document.documentElement || el === document.body) continue;
      const cs = getComputedStyle(el);
      if (!/(auto|scroll)/.test(cs.overflowY)) continue;
      if (el.scrollHeight <= el.clientHeight + 1) continue;
      if (!isVisible(el)) continue;
      list.push({
        el,
        selector: selectorHint(el),
        isDocument: false,
        inDialog: !!el.closest(DIALOG_SEL),
        scrollTop: r1(el.scrollTop),
        clientH: el.clientHeight,
        scrollH: el.scrollHeight,
        clientW: el.clientWidth,
        offsetW: el.offsetWidth,
        overflowY: cs.overflowY,
        scrollbarGutter: cs.scrollbarGutter || 'auto',
      });
    }
    return list;
  }

  function mainScroller() {
    const list = findScrollables().filter((s) => !s.inDialog);
    if (!list.length) {
      const docEl = document.scrollingElement || document.documentElement;
      const cs = getComputedStyle(docEl);
      return {
        el: docEl,
        selector: docEl.tagName.toLowerCase(),
        isDocument: true,
        inDialog: false,
        scrollTop: r1(docEl.scrollTop),
        clientH: window.innerHeight,
        scrollH: docEl.scrollHeight,
        clientW: docEl.clientWidth,
        offsetW: window.innerWidth,
        overflowY: cs.overflowY,
        scrollbarGutter: cs.scrollbarGutter || 'auto',
      };
    }
    const doc = list.find((s) => s.isDocument);
    if (doc && doc.scrollH > doc.clientH + 1) return doc;
    list.sort((a, b) => b.clientH - a.clientH);
    return list[0];
  }

  function scrollPos() {
    const s = mainScroller();
    return {
      selector: s.selector,
      scrollTop: s.scrollTop,
      scrollHeight: s.scrollH,
      clientHeight: s.clientH,
      maxScroll: Math.max(0, s.scrollH - s.clientH),
      scrollbarGutter: s.scrollbarGutter,
    };
  }

  function auditStatic() {
    const findings = [];
    const tables = [...document.querySelectorAll('table')].filter(isVisible);
    const tableInfo = tables.map((tbl, idx) => {
      const cs = getComputedStyle(tbl);
      const hasColgroup = !!tbl.querySelector('colgroup col');
      const headerCells = tbl.querySelectorAll('thead th').length || (tbl.querySelector('tr')?.children.length ?? 0);
      const info = {
        idx,
        selector: selectorHint(tbl),
        tableLayout: cs.tableLayout,
        hasColgroup,
        colCount: headerCells,
        width: r1(tbl.getBoundingClientRect().width),
      };
      if (cs.tableLayout !== 'fixed') {
        findings.push({
          level: 'FAIL',
          rule: 'table-layout-auto',
          target: info.selector,
          detail: `table-layout: ${cs.tableLayout} (colgroup=${hasColgroup}, cols=${headerCells}) — 切 Tab/筛选文案长度变化时易导致列宽漂移`,
          fix: '设置 table-layout: fixed 并用 <colgroup> 或固定列宽锁定各列',
        });
      }
      return info;
    });

    const ariaTables = [...document.querySelectorAll('[role="table"], [role="grid"]')].filter(isVisible);
    const ariaTableInfo = ariaTables.map((tbl, idx) => {
      const cs = getComputedStyle(tbl);
      const headerRow = tbl.querySelector('[role="row"]');
      const cols = tbl.querySelectorAll('[role="columnheader"]');
      const sampleRow = cols.length ? cols : headerRow ? [...headerRow.children] : [];
      const rowCs = headerRow ? getComputedStyle(headerRow) : cs;
      const gtc = rowCs.gridTemplateColumns || 'none';
      const info = {
        idx,
        selector: selectorHint(tbl),
        display: rowCs.display,
        gridTemplateColumns: gtc,
        colCount: sampleRow.length,
        width: r1(tbl.getBoundingClientRect().width),
      };
      if (rowCs.display === 'grid' && /(^|\s)(auto|max-content|min-content|fit-content)/i.test(gtc)) {
        findings.push({
          level: 'WARN',
          rule: 'grid-dynamic-track',
          target: info.selector,
          detail: `grid-template-columns 含自适应轨道: ${gtc}`,
          fix: '改用固定 px / minmax(0, Xfr) 轨道避免跨 Tab 列宽变化',
        });
      }
      return info;
    });

    const scrollables = findScrollables();
    const primary = mainScroller();
    const primaryHasStableGutter = /stable/.test(primary.scrollbarGutter || '');
    if (primary.scrollH > primary.clientH + 1 && !primaryHasStableGutter) {
      findings.push({
        level: 'WARN',
        rule: 'missing-scrollbar-gutter',
        target: primary.selector,
        detail: `主滚动容器 scrollbar-gutter: ${primary.scrollbarGutter} — 短/长列表切换在经典滚动条(约15px)下会导致容器与列宽挤压`,
        fix: '在主滚动容器声明 scrollbar-gutter: stable',
      });
    }

    const overflowX = document.documentElement.scrollWidth > window.innerWidth + 1;
    if (overflowX) {
      findings.push({
        level: 'FAIL',
        rule: 'horizontal-overflow',
        target: 'documentElement',
        detail: `scrollWidth=${document.documentElement.scrollWidth} > innerWidth=${window.innerWidth}`,
        fix: '排查宽表/长文本/绝对定位元素溢出，表格只在自身容器内横滚',
      });
    }

    return {
      status: findings.some((f) => f.level === 'FAIL') ? 'FAIL' : findings.length ? 'WARN' : 'PASS',
      viewport: viewportState(),
      overflowX,
      primaryScroller: scrollPos(),
      tables: tableInfo,
      ariaTables: ariaTableInfo,
      scrollableCount: scrollables.length,
      findings,
    };
  }

  function snapCols(root) {
    const scope = root && root.nodeType === 1 ? root : typeof root === 'string' ? document.querySelector(root) || document : document;
    const items = [];
    const seen = new Set();

    const tables = [...scope.querySelectorAll('table')].filter(isVisible);
    tables.forEach((tbl, i) => {
      if (seen.has(tbl)) return;
      seen.add(tbl);
      const cs = getComputedStyle(tbl);
      const theadCells = [...tbl.querySelectorAll('thead th')].filter(isVisible);
      const fallbackRow = tbl.querySelector('tr');
      const cells = theadCells.length ? theadCells : fallbackRow ? [...fallbackRow.children].filter(isVisible) : [];
      const tr = tbl.getBoundingClientRect();
      items.push({
        idx: i,
        key: stableKey(tbl, i),
        selector: selectorHint(tbl),
        kind: 'table',
        tableLayout: cs.tableLayout,
        hasColgroup: !!tbl.querySelector('colgroup col'),
        tableWidth: r1(tr.width),
        tableLeft: r1(tr.left),
        cols: cells.map((c, ci) => {
          const cr = c.getBoundingClientRect();
          const text = (c.textContent || '').trim().replace(/\s+/g, ' ');
          return {
            index: ci,
            text: text.slice(0, 32),
            textLen: text.length,
            w: r1(cr.width),
            x: r1(cr.left),
          };
        }),
        // Also capture max rendered text length per column in first 20 body rows for root-cause clues.
        bodyMaxTextLen: (() => {
          const rows = [...tbl.querySelectorAll('tbody tr')].filter(isVisible).slice(0, 20);
          const maxes = [];
          for (const row of rows) {
            [...row.children].forEach((td, ci) => {
              const len = (td.textContent || '').trim().length;
              if (maxes[ci] == null || len > maxes[ci]) maxes[ci] = len;
            });
          }
          return maxes;
        })(),
      });
    });

    const ariaTables = [...scope.querySelectorAll('[role="table"], [role="grid"]')].filter(isVisible);
    ariaTables.forEach((tbl, i) => {
      if (seen.has(tbl)) return;
      seen.add(tbl);
      const cols = [...tbl.querySelectorAll('[role="columnheader"]')].filter(isVisible);
      const firstRow = tbl.querySelector('[role="row"]');
      const cells = cols.length ? cols : firstRow ? [...firstRow.children].filter(isVisible) : [];
      const tr = tbl.getBoundingClientRect();
      const rowCs = firstRow ? getComputedStyle(firstRow) : getComputedStyle(tbl);
      items.push({
        idx: tables.length + i,
        key: stableKey(tbl, tables.length + i),
        selector: selectorHint(tbl),
        kind: tbl.getAttribute('role') || 'grid',
        tableLayout: rowCs.display === 'grid' ? `grid:${rowCs.gridTemplateColumns}` : rowCs.display,
        hasColgroup: false,
        tableWidth: r1(tr.width),
        tableLeft: r1(tr.left),
        cols: cells.map((c, ci) => {
          const cr = c.getBoundingClientRect();
          const text = (c.textContent || '').trim().replace(/\s+/g, ' ');
          return {
            index: ci,
            text: text.slice(0, 32),
            textLen: text.length,
            w: r1(cr.width),
            x: r1(cr.left),
          };
        }),
        bodyMaxTextLen: [],
      });
    });

    return {
      ts: Date.now(),
      viewport: viewportState(),
      scroll: scrollPos(),
      tables: items,
    };
  }

  function diffCols(before, opts = {}) {
    const tol = typeof opts.tolerance === 'number' ? opts.tolerance : DEFAULT_TOL;
    const after = opts.after || snapCols(opts.root);
    const failures = [];
    const warnings = [];
    const beforeMap = new Map(before.tables.map((t) => [t.key, t]));
    const afterMap = new Map(after.tables.map((t) => [t.key, t]));

    const pairs = [];
    for (const bt of before.tables) {
      if (afterMap.has(bt.key)) {
        pairs.push({ b: bt, a: afterMap.get(bt.key), matchedBy: 'key' });
      }
    }
    // Fallback pairing by kind+index when :key remount changes structural keys slightly
    const unmatchedB = before.tables.filter((t) => !afterMap.has(t.key));
    const unmatchedA = after.tables.filter((t) => !beforeMap.has(t.key));
    if (unmatchedB.length && unmatchedA.length) {
      const n = Math.min(unmatchedB.length, unmatchedA.length);
      for (let i = 0; i < n; i++) {
        if (unmatchedB[i].kind === unmatchedA[i].kind) {
          pairs.push({ b: unmatchedB[i], a: unmatchedA[i], matchedBy: 'index-fallback' });
        }
      }
    }

    for (const { b, a, matchedBy } of pairs) {
      const tableDw = r1(a.tableWidth - b.tableWidth);
      const tableDx = r1(a.tableLeft - b.tableLeft);
      if (abs(tableDw) > tol || abs(tableDx) > tol) {
        failures.push({
          type: 'table-box-shift',
          table: a.selector,
          tableKey: a.key,
          beforeW: b.tableWidth,
          afterW: a.tableWidth,
          dw: tableDw,
          dx: tableDx,
          tableLayout: a.tableLayout,
        });
      }
      if (b.cols.length !== a.cols.length) {
        warnings.push({
          type: 'col-count-changed',
          table: a.selector,
          beforeCount: b.cols.length,
          afterCount: a.cols.length,
        });
      }
      const n = Math.min(b.cols.length, a.cols.length);
      for (let i = 0; i < n; i++) {
        const bc = b.cols[i];
        const ac = a.cols[i];
        const dw = r1(ac.w - bc.w);
        const dx = r1(ac.x - bc.x);
        if (abs(dw) > tol || abs(dx) > tol) {
          failures.push({
            type: 'col-width-drift',
            table: a.selector,
            matchedBy,
            col: i + 1,
            headerBefore: bc.text,
            headerAfter: ac.text,
            beforeW: bc.w,
            afterW: ac.w,
            dw,
            dx,
            bodyMaxLenBefore: b.bodyMaxTextLen?.[i] ?? null,
            bodyMaxLenAfter: a.bodyMaxTextLen?.[i] ?? null,
            tableLayout: a.tableLayout,
            hasColgroup: a.hasColgroup,
          });
        }
      }
    }

    const scrollResetToTop = before.scroll.scrollTop >= 100 && after.scroll.scrollTop === 0;
    if (scrollResetToTop) {
      failures.push({
        type: 'scroll-reset-to-top',
        scroller: after.scroll.selector,
        beforeScrollTop: before.scroll.scrollTop,
        afterScrollTop: after.scroll.scrollTop,
      });
    }

    const htmlClientWDiff = r1(after.viewport.htmlClientWidth - before.viewport.htmlClientWidth);
    return {
      status: failures.length ? 'FAIL' : warnings.length ? 'WARN' : 'PASS',
      tolerance: tol,
      tableCountBefore: before.tables.length,
      tableCountAfter: after.tables.length,
      pairedCount: pairs.length,
      htmlClientWDiff,
      scrollBefore: before.scroll.scrollTop,
      scrollAfter: after.scroll.scrollTop,
      failures: failures.slice(0, MAX_REPORT_ITEMS),
      failCount: failures.length,
      warnings: warnings.slice(0, MAX_REPORT_ITEMS),
    };
  }

  function collectLayoutNodes(opts = {}) {
    const minSize = typeof opts.minSize === 'number' ? opts.minSize : 24;
    const excludeDialogs = opts.excludeDialogs !== false;
    const excludeEls = normalizeList(opts.exclude);
    const candidateSet = new Set();

    const add = (el) => {
      if (!el || el.nodeType !== 1) return;
      if (el === document.documentElement || el === document.body) return;
      if (excludeDialogs && el.closest(DIALOG_SEL)) return;
      for (const ex of excludeEls) {
        if (el === ex || ex.contains(el)) return;
      }
      if (!isVisible(el)) return;
      const r = el.getBoundingClientRect();
      if (r.width < minSize || r.height < minSize) return;
      candidateSet.add(el);
    };

    document.querySelectorAll(LANDMARK_SEL).forEach(add);

    // Automatically include direct visible children of grid/flex layout containers
    // so sibling cards, KPI strips, sidebars, toolbars, and columns are always covered.
    const all = document.querySelectorAll('*');
    for (let i = 0; i < all.length; i++) {
      if (candidateSet.size >= MAX_SNAP_NODES * 2) break;
      const el = all[i];
      if (!isVisible(el)) continue;
      if (excludeDialogs && el.closest(DIALOG_SEL)) continue;
      const cs = getComputedStyle(el);
      if (cs.display === 'grid' || cs.display === 'inline-grid' || cs.display === 'flex' || cs.display === 'inline-flex') {
        if (el.children.length < 2) continue;
        const pr = el.getBoundingClientRect();
        if (pr.width < 120 || pr.height < 24) continue;
        for (let j = 0; j < el.children.length; j++) {
          const child = el.children[j];
          const ccs = getComputedStyle(child);
          if (ccs.display === 'inline') continue;
          add(child);
        }
      }
    }

    return [...candidateSet].slice(0, MAX_SNAP_NODES);
  }

  function snap(opts = {}) {
    const nodes = collectLayoutNodes(opts);
    const excludeEls = normalizeList(opts.exclude).filter(isVisible);
    const excludedBottom = excludeEls.length
      ? r1(Math.min(...excludeEls.map((el) => el.getBoundingClientRect().bottom)))
      : null;
    const map = {};
    const keyCounts = new Map();
    nodes.forEach((el, idx) => {
      let key = stableKey(el, idx);
      const count = keyCounts.get(key) || 0;
      keyCounts.set(key, count + 1);
      if (count > 0) key = `${key}__${count}`;
      const r = el.getBoundingClientRect();
      map[key] = {
        key,
        selector: selectorHint(el),
        x: r1(r.left),
        y: r1(r.top),
        w: r1(r.width),
        h: r1(r.height),
        bottom: r1(r.bottom),
      };
    });
    return {
      ts: Date.now(),
      viewport: viewportState(),
      scroll: scrollPos(),
      excludedBottom,
      count: Object.keys(map).length,
      nodes: map,
    };
  }

  function diff(before, opts = {}) {
    const tol = typeof opts.tolerance === 'number' ? opts.tolerance : DEFAULT_TOL;
    const allowFlowShift = !!opts.allowFlowShift;
    const targetEls = normalizeList(opts.target || opts.exclude);
    const heightFlexEls = normalizeList(opts.allowHeightChange);
    const after = opts.after || snap({ exclude: opts.exclude, excludeDialogs: opts.excludeDialogs });

    const targetKeys = new Set();
    const ancestorKeys = new Set();
    const heightFlexKeys = new Set();
    let targetBottom = typeof before.excludedBottom === 'number' ? before.excludedBottom : null;

    if (targetEls.length || heightFlexEls.length) {
      if (targetBottom === null) {
        const targetRects = targetEls.filter(isVisible).map((el) => el.getBoundingClientRect());
        if (targetRects.length) {
          targetBottom = Math.min(...targetRects.map((r) => r.bottom));
        }
      }
      const liveNodes = collectLayoutNodes({ excludeDialogs: opts.excludeDialogs });
      const kc = new Map();
      liveNodes.forEach((el, idx) => {
        let key = stableKey(el, idx);
        const count = kc.get(key) || 0;
        kc.set(key, count + 1);
        if (count > 0) key = `${key}__${count}`;
        for (const t of targetEls) {
          if (el === t || t.contains(el)) targetKeys.add(key);
          else if (el.contains(t)) ancestorKeys.add(key);
        }
        for (const h of heightFlexEls) {
          if (el === h || el.contains(h)) heightFlexKeys.add(key);
        }
      });
    }

    const failures = [];
    const flowInfo = [];
    const ancestorInfo = [];

    for (const [key, b] of Object.entries(before.nodes)) {
      if (targetKeys.has(key)) continue;
      const a = after.nodes[key];
      if (!a) continue;
      const dx = r1(a.x - b.x);
      const dy = r1(a.y - b.y);
      const dw = r1(a.w - b.w);
      const dh = r1(a.h - b.h);
      if (abs(dx) <= tol && abs(dy) <= tol && abs(dw) <= tol && abs(dh) <= tol) continue;

      const entry = {
        selector: a.selector,
        key,
        dx,
        dy,
        dw,
        dh,
        before: { x: b.x, y: b.y, w: b.w, h: b.h },
        after: { x: a.x, y: a.y, w: a.w, h: a.h },
      };

      const isAncestor = ancestorKeys.has(key);
      if (isAncestor) {
        // Ancestor width or X shift is always a bug; ancestor height change is reported as info.
        if (abs(dw) > tol || abs(dx) > tol) {
          failures.push({ ...entry, scope: 'ancestor-width-or-x' });
        } else {
          ancestorInfo.push({ ...entry, scope: 'ancestor-height-or-y' });
        }
        continue;
      }

      if (heightFlexKeys.has(key) && abs(dw) <= tol && abs(dx) <= tol && abs(dy) <= tol) {
        ancestorInfo.push({ ...entry, scope: 'allowed-height-change' });
        continue;
      }

      const pureDownwardFlow =
        allowFlowShift &&
        targetBottom !== null &&
        b.y >= targetBottom - 2 &&
        abs(dx) <= tol &&
        abs(dw) <= tol &&
        abs(dh) <= tol &&
        abs(dy) > tol;

      if (pureDownwardFlow) {
        flowInfo.push({ ...entry, scope: 'same-flow-shift' });
      } else {
        failures.push({ ...entry, scope: 'unrelated' });
      }
    }

    failures.sort(
      (p, q) =>
        Math.max(abs(q.dw), abs(q.dh), abs(q.dx), abs(q.dy)) -
        Math.max(abs(p.dw), abs(p.dh), abs(p.dx), abs(p.dy))
    );

    const htmlClientWDiff = r1(after.viewport.htmlClientWidth - before.viewport.htmlClientWidth);
    const bodyPadRDiff = r1(after.viewport.bodyPaddingRight - before.viewport.bodyPaddingRight);
    const doublePadRisk = abs(htmlClientWDiff) <= tol && bodyPadRDiff > tol;

    if (doublePadRisk) {
      failures.unshift({
        selector: 'body',
        key: 'body-padding-right',
        scope: 'double-scrollbar-padding',
        dx: 0,
        dy: 0,
        dw: -bodyPadRDiff,
        dh: 0,
        before: { htmlClientWidth: before.viewport.htmlClientWidth, bodyPaddingRight: before.viewport.bodyPaddingRight },
        after: { htmlClientWidth: after.viewport.htmlClientWidth, bodyPaddingRight: after.viewport.bodyPaddingRight },
      });
    }

    return {
      status: failures.length ? 'FAIL' : 'PASS',
      tolerance: tol,
      checkedCount: before.count,
      failCount: failures.length,
      flowInfoCount: flowInfo.length,
      ancestorInfoCount: ancestorInfo.length,
      scrollbarDelta: {
        htmlClientWDiff,
        bodyPadRDiff,
        doublePadRisk,
      },
      failures: failures.slice(0, MAX_REPORT_ITEMS),
      flowInfo: flowInfo.slice(0, 10),
      ancestorInfo: ancestorInfo.slice(0, 10),
    };
  }

  function snapPopovers() {
    const els = [...document.querySelectorAll(POPOVER_SEL)].filter(isPopoverOpen);
    return {
      count: els.length,
      items: els.slice(0, 10).map((el) => ({
        selector: selectorHint(el),
        role: el.getAttribute('role') || '',
        inDialog: !!el.closest(DIALOG_SEL),
      })),
    };
  }

  function checkModalOpen(beforeSnap, beforePopovers, opts = {}) {
    const geo = diff(beforeSnap, { ...opts, excludeDialogs: true });
    const popNow = snapPopovers();
    const prevCount = beforePopovers ? beforePopovers.count : 0;
    const unexpectedPopovers = popNow.count > prevCount;
    const status = geo.status === 'FAIL' || unexpectedPopovers ? 'FAIL' : 'PASS';
    return {
      status,
      unexpectedPopovers,
      popoverCountBefore: prevCount,
      popoverCountAfter: popNow.count,
      openedPopovers: popNow.items,
      activeElement: selectorHint(document.activeElement),
      geo,
    };
  }

  async function settle(maxWaitMs = 600) {
    const waitRaf = () => new Promise((r) => requestAnimationFrame(() => r()));
    await waitRaf();
    await waitRaf();
    const start = performance.now();
    try {
      const anims = document.getAnimations ? document.getAnimations({ subtree: true }) : [];
      if (anims.length) {
        await Promise.race([
          Promise.allSettled(anims.map((a) => a.finished)),
          new Promise((r) => setTimeout(r, maxWaitMs)),
        ]);
      }
    } catch {
      // ignore animation errors
    }
    const elapsed = performance.now() - start;
    if (elapsed < 50) {
      await new Promise((r) => setTimeout(r, 50));
    }
    await waitRaf();
    return true;
  }

  function format(report) {
    if (!report || typeof report !== 'object') return String(report);
    const lines = [];
    if (Array.isArray(report.findings)) {
      lines.push(`[STATIC] ${report.status} (tables=${report.tables.length}, ariaTables=${report.ariaTables.length}, overflowX=${report.overflowX}, gutter=${report.primaryScroller?.scrollbarGutter})`);
      for (const f of report.findings) {
        lines.push(`  - [${f.level}] ${f.rule} @ ${f.target}: ${f.detail}`);
      }
    } else if ('pairedCount' in report) {
      lines.push(`[COLS] ${report.status} (paired=${report.pairedCount}, fails=${report.failCount}, scroll=${report.scrollBefore}->${report.scrollAfter}, htmlClientWDiff=${report.htmlClientWDiff})`);
      for (const f of report.failures) {
        if (f.type === 'col-width-drift') {
          lines.push(`  - [FAIL] ${f.table} col#${f.col} "${f.headerAfter}": ${f.beforeW}px -> ${f.afterW}px (dw=${f.dw >= 0 ? '+' : ''}${f.dw}px, layout=${f.tableLayout})`);
        } else {
          lines.push(`  - [FAIL] ${f.type}: ${JSON.stringify(f)}`);
        }
      }
    } else if ('unexpectedPopovers' in report) {
      lines.push(`[MODAL] ${report.status} (popovers=${report.popoverCountBefore}->${report.popoverCountAfter}, active=${report.activeElement}, geoFails=${report.geo.failCount}, doublePadRisk=${report.geo.scrollbarDelta.doublePadRisk})`);
      for (const f of report.geo.failures) {
        lines.push(`  - [FAIL] ${f.scope} @ ${f.selector}: dx=${f.dx}, dy=${f.dy}, dw=${f.dw}, dh=${f.dh}`);
      }
    } else if ('checkedCount' in report) {
      lines.push(`[GEO] ${report.status} (checked=${report.checkedCount}, fails=${report.failCount}, doublePadRisk=${report.scrollbarDelta?.doublePadRisk})`);
      for (const f of report.failures) {
        lines.push(`  - [FAIL] ${f.scope} @ ${f.selector}: dx=${f.dx}, dy=${f.dy}, dw=${f.dw}, dh=${f.dh}`);
      }
    } else {
      return JSON.stringify(report, null, 2);
    }
    return lines.join('\n');
  }

  window.__lg = {
    version: '1.0.0',
    auditStatic,
    scrollPos,
    snapCols,
    diffCols,
    snap,
    diff,
    snapPopovers,
    checkModalOpen,
    settle,
    format,
  };

  return { ok: true, version: window.__lg.version, methods: Object.keys(window.__lg) };
})();
