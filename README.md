# ui-walkthrough

一个面向 AI 编码代理（Claude Code / Codex / Antigravity / Cursor 等 `SKILL.md` 规范）的轻量级**前端真机走查与布局稳定性硬查 Skill**。

它不仅用 6 维清单查文案、按钮、交互、动效和微细节，还附带**零依赖、不写死业务类名的几何硬查脚本**，专门捕获 AI 仅靠截图肉眼最容易漏掉的两类问题：

- **切 Tab / 筛选 / 分页后列表列宽漂移**（如 `table-layout: auto` 或缺失 `scrollbar-gutter: stable` 导致第 2 列突然变宽）
- **局部展开 / 折叠 / 开弹窗牵连无关区域变形**（如 CSS Grid `align-items: stretch` 撑高并列卡片、锁滚动 `paddingRight` 叠加挤压宽度）

> 为什么单靠 CLS 指标不够？浏览器原生 `layout-shift` API 会把点击后 500ms 内的位移标记为 `hadRecentInput: true` 并从 CLS 中排除，因此交互引发的布局跳动往往需要前后的精确包围盒 `diff`。

## 包含文件

```text
ui-walkthrough/
├── SKILL.md                      # 走查流程、六维清单、输出格式与「可交付」门禁
└── scripts/
    ├── layout-guard.js           # 零依赖浏览器端探针（暴露 window.__lg）
    └── run-layout-guard.mjs      # 基于 playwright-cli 的只读自动跑手
```

## 安装作为 Agent Skill

```bash
# 方式 1：使用 skills CLI（若你的工具链支持）
npx skills add junlin-233/ui-walkthrough

# 方式 2：手动克隆到你的 Agent skills 目录（按实际工具选择其一）
git clone https://github.com/junlin-233/ui-walkthrough.git ~/.claude/skills/ui-walkthrough
# 或 ~/.agents/skills/ui-walkthrough
# 或 ~/.gemini/config/skills/ui-walkthrough
```

## 独立使用硬查脚本

前置要求：Node.js ≥ 18，并已全局安装 `playwright-cli`（`npm install -g @playwright/cli`）。

### 1. 一键自动硬查（只读安全切换 `[role="tab"]`）

```bash
node scripts/run-layout-guard.mjs \
  --url http://localhost:5173/your-page \
  --classic-scrollbar \
  --scroll-test
```

常用参数：

| 参数 | 说明 | 默认值 |
| --- | --- | --- |
| `--url <url>` | 目标页面 URL（必填） | — |
| `--viewport <WxH>` | 视口尺寸 | `1440x900` |
| `--tab-selector <css>` | 只读页签选择器 | `[role="tab"]` |
| `--classic-scrollbar` | 注入 `15px` 经典滚动条样式，避免无头浏览器 `0px` 悬浮滚动条掩盖挤压问题 | 关闭 |
| `--scroll-test` | 先向下滚动 `>=200px` 再切 Tab，校验主滚动容器 `scrollTop` 不归零 | 关闭 |
| `--tolerance <px>` | 允许的像素误差 | `0.5` |
| `--max-tabs <n>` | 最多轮询的页签数 | `8` |
| `--json` | 输出原始 JSON 报告 | 关闭 |

存在 `FAIL` 时进程退出码为 `1`，可直接挂进本地验收脚本或 CI。

### 2. 示例输出

```text
=== Layout Guard Report ===
URL: http://127.0.0.1:5173/orders
Viewport: 1440x900 | ClassicScrollbar: true | Tolerance: 0.5px

[STATIC] FAIL (tables=1, ariaTables=0, overflowX=false, gutter=auto)
  - [FAIL] table-layout-auto @ table#demo-table: table-layout: auto (colgroup=false, cols=3) — 切 Tab/筛选文案长度变化时易导致列宽漂移

[TABS] Checked 1 tab transition(s) (selector=[role="tab"])
  Tab "全部状态" -> "待定状态" | COLS: FAIL (fails=3, scroll=0->0) | GEO: PASS (fails=0, doublePad=false)
    - [COLS FAIL] table#demo-table col#1 "编号": 285.6px -> 107.1px (dw=-178.5px, layout=auto, bodyMaxLen=1->1)
    - [COLS FAIL] table#demo-table col#2 "状态说明": 472.2px -> 1051.5px (dw=+579.3px, layout=auto, bodyMaxLen=2->29)
    - [COLS FAIL] table#demo-table col#3 "更新时间": 641.2px -> 240.4px (dw=-400.8px, layout=auto, bodyMaxLen=10->10)

OVERALL: FAIL
```

### 3. 在浏览器 / DevTools / 自动化 evaluate 中手动使用 `layout-guard.js`

将 `scripts/layout-guard.js` 内容注入目标页面一次后，即可通过 `window.__lg` 调用：

```js
// 静态高危扫描（table-layout: auto / Grid 动态轨道 / 缺 scrollbar-gutter / 横向溢出）
__lg.format(__lg.auditStatic());

// 切 Tab / 筛选 / 分页：列宽 + 滚动保持
const beforeCols = __lg.snapCols();
/* 点击 Tab 并等待数据渲染 */
await __lg.settle();
__lg.format(__lg.diffCols(beforeCols));

// 局部展开 / 折叠 / 翻页：无关区域 x/y/width/height 零漂移
const beforeGeo = __lg.snap({ exclude: targetSelector });
/* 点击展开并等待结算 */
await __lg.settle();
__lg.format(__lg.diff(beforeGeo, { target: targetSelector, allowFlowShift: true }));

// 打开 Modal / Drawer：背景零挤压 + 防初始聚焦误弹下拉
const beforeModalGeo = __lg.snap();
const beforePop = __lg.snapPopovers();
/* 打开弹窗并等待动画完成 */
await __lg.settle();
__lg.format(__lg.checkModalOpen(beforeModalGeo, beforePop));
```

## License

[MIT](LICENSE)
