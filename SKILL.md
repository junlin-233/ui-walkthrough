---
name: ui-walkthrough
description: "轻量级前端真机走查与吹毛求疵 skill。用于在浏览器里真实点击页面，查清 6 件事：UI 文案精确与去重（含去 AI 小字提醒、中文 AI 腔和防御性否定文案）、按钮是否符合实际操作体验、整体交互样式一致性、核心功能流畅性、动画与渲染流畅性（闪白 / :key 重建 / CLS 位移 / 连点打断 / 掉帧动画）、定稿后的微细节与几何量测（浮层下拉对齐与宽度、嵌套滚动冲突、滚动锁、动效手感、微状态、响应式溢出）。当用户说「走查」「点一遍页面」「验收前端」「看看文案和按钮顺不顺」「查交互」「表单报错」「键盘/焦点」「无障碍」「空态/加载态」「查布局」「查动画流畅性」「查重复文案/按钮」「UI 体检」「细节走查」「吹毛求疵」「抠细节」「定稿收口」「交互细节体检」「微细节排查」时触发。"
---

# UI Walkthrough（极简前端走查）

单文件轻量走查流程。**不打尼尔森分、不写夸赞段、不跑重型脚本叠层、默认只读不改源码**。

## 0. 两种模式

- **audit（默认）**：只读走查并输出带实测证据的清单，不改业务源码、不提交。
- **fix（用户明确说「直接修 / 修掉 / 闭环修复」等）**：仅修已确认的真实小问题（几何对齐、裁切、滚动冲突、动效参数、微状态样式等），不扩功能、不改业务规则、不做大范围重构；每条修复后复跑对应探针 + 受影响页面截图，收尾跑项目要求的 `test` / `build`，按第 4 节输出「已修 / 未修 / 建议后续」；涉及用户拍板或业务口径的变更按项目 AGENTS 同步文档。

## 1. 浏览器执行顺序

- **在 T3 Code 内**：先 `preview_status` 看已有标签页/弹窗，无可用标签页再 `preview_open`；随后 `preview_snapshot` → `preview_act`（ref 在导航/新快照后失效，需重取）→ `preview_resize` → `preview_evaluate`；并行代理各传 `reuseExistingTab: false`；需要复现动画/闪白时可用 `preview_recording_start/stop`；原生 alert/confirm 用 `preview_dialog`（HTTP 登录挑战只由用户处理）；结束时按本轮 `tabId` 用 `t3_preview_close` 关掉自己新开的标签页（用户已打开的不要关）。
- **不在 T3 Code 内（或无 `preview_*`）**：回退 `playwright-cli --browser chromium`（不假设本机装有 Chrome）；触屏用 `open --device "iphone 15"`，报错/请求用 `console` / `requests`，失败演练用 `route` / `network-state-set offline`，弹窗用 `dialog-accept` / `dialog-dismiss`，配合 `eval`、`resize`、`go-back`、`reload`、`tab-close`。
- **复用不重启**：本地 dev server 已在运行就直接复用，走查结束不关闭/不重启。
- **只读与隔离底线**：audit 模式不改业务源码、不提交代码（fix 模式仅按第 0 节范围修复）；写操作只在本地/演示环境；不读取、不输入密码/密钥/验证码，遇登录墙请用户自行登录或复用已有会话；测前记录、测后恢复 `localStorage` / mock delta（或先清空测空态），只清理自己造的测试数据。

## 2. 四步流程

1. **定范围**：确认目标 URL 与核心页面/主链路（未指定则从主导航逐项扫一遍，优先核心业务页）。
2. **真点一遍（桌面 1440px + 窄屏 390px；极端布局补 320px / 200% 缩放）**：
   - 沿导航实际操作：筛选、搜索、页签、分页、弹窗开/关、表单提交/校验/失败/双击提交、刷新/后退/直链验证状态；加载慢或失败至少演练一次（T3 内临时包 `fetch` / 改 mock，或 `playwright-cli` `route` / `network-state-set offline`）。
   - **键盘走一遍主链路**：Tab 顺序合理、焦点可见、Esc 关闭浮层且焦点回到触发按钮、弹窗内焦点不逃逸、sticky 顶栏不遮挡聚焦元素。
   - **布局稳定性与微细节硬查（每次走查必跑，不限「定稿后」）**：先注入 [`scripts/layout-guard.js`](scripts/layout-guard.js)（暴露 `window.__lg`，零依赖、不写死业务类名），展开下拉/浮层、打开弹窗/抽屉、切换 Tab/筛选/分页/周期时，按第 3 节 ⑥ 跑完**必做五项硬查**：① 先把页面滚下（`scrollTop >= 200`）再切页内 Tab / 筛选分段，实测主滚动容器 `scrollTop` 不得跳回 `0`；② 打开 Modal / Drawer 前后跑 `__lg.checkModalOpen(...)`，量测**所有**可见布局容器与并列卡片的 `x / y / width / height`（须 `0px` 变化，tolerance `≤0.5px`），并检查 `doublePadRisk`（`scrollbar-gutter: stable` 与锁滚动 `paddingRight` 叠加）；③ 打开含输入/筛选控件的弹窗瞬间，实测已展开浮层/下拉数不得增加（防止初始聚焦误弹 dropdown / combobox 遮挡表单）；④ 触发任意卡片内的「展开其余 N 条 / 折叠 / 翻页 / 切页签」前后，跑 `__lg.snap` / `__lg.diff`（传 `exclude` 排除目标自身），实测无关并列栏及非同流区块的 **`x / y / width / height`**（含宽度！）差值必须为 `0px`，严禁局部操作牵连撑高、撑宽或挤偏其他区域；⑤ **切 Tab / 筛选 / 分页前后跑 `__lg.snapCols()` / `__lg.diffCols()`**，实测表格与 Grid/Flex 列表**每一列 `width` 漂移 `≤0.5px`**，同时跑 `__lg.auditStatic()` 检查 `table-layout: auto` / 缺失 `colgroup` 与 `scrollbar-gutter`。人拍板定稿后的收口走查再完整补跑 ⑥ 其余项（浮层对齐、动效手感、微状态），每条带「预期 vs 实测」数字。
   - **文本与报错捕获**：`preview_snapshot` 文本上限约 20KB（长页会截断），全量文案提取与报错优先靠 `preview_evaluate` / `__walk` / `console` / `requests`；需肉眼看样式或对齐时才开 `includeImage` / `save`。
3. **跑一条轻量流畅性探针**（每页导航后注入一次，交互后读精简结果，单次返回 ≤64KB）：
   - **位移（CLS）**：区分「操作引起的预期位移（仅目标自身/同流纯下移）」与「非预期位移（晚到数据/字体/图片/横幅/滚动条/骨架屏尺寸不符）」；**浏览器原生 `layout-shift` 会给点击后 500ms 内的位移自动标 `hadRecentInput: true`，因此绝不能单靠 CLS 判断交互稳定性——交互前后宽高与列宽必须用 `layout-guard.js` 实测**。条件允许时补演练一次慢网/弱网冷加载（如 Slow 4G）查晚到数据/字体引发的跳动；该 API 不测 `transform`/跨域 iframe，有疑点看录屏或截图。
   - **DOM 重建 / 图片**：给列表项、图片打标 `el.__mark`，切筛选/页签/账号后查 `isConnected` 与 `decode()`；只报「同一数据本应保留却被 `:key` 销毁重挂/重解码」，虚拟列表与整体替换不算；另查 `img` 缺 `width/height/aspect-ratio`、`naturalWidth === 0` 坏图。
   - **动画体检**：先触发 hover/展开再读 `document.getAnimations()`（仅含存活动画；静默 `transition: all` 靠 computed style 查）；查 `ease-in`、`scale(0)`、普通 UI `>300ms`（弹窗/抽屉/toast/手风琴需有理由）、layout 属性动画（`width/height/top/left/margin/padding`）、触发式浮层 `transform-origin: center`、hover 未包 `@media (hover: hover)`、缺 `prefers-reduced-motion`。
   - **连点与打断**：开关/页签/弹窗 1 秒内连点 3 次，最后一次必须生效且不跳回起点；动画中途 Esc 可关并归还焦点；动画期间不锁控件/不吞点击，退出中的遮罩 `pointer-events: none` 不挡点击。
   - **防误报边界**：`preview_resize` 只改 CSS 视口不模拟触屏，依赖 `hover: none` / `pointer: coarse` / 软键盘的结论标「未验证」（或用 `--device "iphone 15"` 补测）；`prefers-reduced-motion` 在 T3 preview 无法切换，需看样式表或用 `playwright-cli run-code` 的 `emulateMedia` 补测。

   ```js
   // 每页注入一次；交互后读 window.__walk（导航后需重注）
   window.__walk = { shifts: [], errors: [] };
   new PerformanceObserver(l => l.getEntries().forEach(e => __walk.shifts.push({
     t: Math.round(e.startTime), v: +e.value.toFixed(4), input: e.hadRecentInput,
     src: (e.sources || []).map(s => `${s.node?.tagName || '?'}.${s.node?.className || ''}`)
   }))).observe({ type: 'layout-shift', buffered: true });
   const ce = console.error; console.error = (...a) => { __walk.errors.push(a.join(' ')); ce(...a); };
   addEventListener('error', e => __walk.errors.push(String(e.message)));
   addEventListener('unhandledrejection', e => __walk.errors.push(String(e.reason)));
   // 失败请求：performance.getEntriesByType('resource').filter(r => r.responseStatus >= 400).map(r => r.name)
   // 存活动画（先触发 hover/展开）：[...document.getAnimations()].map(a => ({ el: a.effect?.target?.className, prop: a.animationName || a.transitionProperty, ms: a.effect?.getTiming().duration, ease: a.effect?.getTiming().easing }))
   ```

4. **边走边记，实锤收工**：每发现一条立刻记下「页面 + 位置 + 复现操作或原文 + 截图/DOM 证据」，同一根因合并一条；**宁可 5–10 条实锤，不要凑 20 条主观感想**（但 `layout-guard.js` 报出的每一类 `FAIL` 根因都必须如实列出，严禁为了控制条数而跳过几何或列宽漂移问题）。

## 3. 六维硬清单（只报真问题）

### ① 文案精确、统一、无重复、去 AI 味
- 先盘点核心名词与动作动词，同物不同名、同动作不同词必报；同一名词/动作从按钮 → toast → 空态全程用同一个词；标点/日期/数字/单位格式统一。
- **重复**：重复标题、重复字段、同义字段并列（如原始账号 ID「负责人 `user_alice`」与人类名称「团队 `Example Studio`」并排出现）、跨区同一指标数字打架（如 Tab 角标显示 `0` 而下方摘要卡显示 `2 项`）、把上方数字再复读一遍的摘要条；同一信息（封面/简介/链接）同页只出现一次。
- **AI 小字 / 防御性说教 / 内部黑话**：标题/字段旁多余的规则解释副标题、自我辩护或否定式文案（如「不支持 XX」「无需 XX」——不提供的功能直接不提，不需要用户感知）；严禁把内部风控定语、架构术语或冗余动作词带进界面菜单、页签或按钮（如「受控商品列表」→「商品列表」、「订单履约处理」→「订单处理」、「查看 360 视图」→「查看」、「数据归属方」→「负责人」）。
- **中文 AI 腔**：空泛大词（赋能/闭环/抓手/一站式/无缝/极致/智能/轻松）、客服腔（温馨提示/请/抱歉）、自问自答、排比堆砌、「不是…而是…」、冗余「成功」（保存成功→已保存）、感叹号、编造或推测性数字。
- **精确性**：报错说清原因与下一步；空态给出清楚动作；按钮写具体动作结果（禁「确定/提交/点击这里」）；确认框禁「你确定吗 / 是 / 否」，标题写动作+对象、正文写会丢失什么。

### ② 按钮与实际操作体验
- 同屏、同行、同卡片有无重复按钮或入口；主次按钮层级清晰（危险色不与主确认混用，破坏性确认默认焦点不落在危险按钮）。
- 非法状态下的按钮是否隐藏或禁用；禁用按钮说明原因或给下一步；提交按钮不要未填就禁用，提交中显示 loading 并防双击，改文案不撑宽（预留宽度），失败给错误与重试。
- 高频可逆操作优先撤销而非反复弹窗；图标按钮有 tooltip 与可访问名；弹窗 `× / Esc` 不误触发保存或标已读。

### ③ 交互样式一致性
- 1440px / 390px / 320px / 200% 缩放无整页横向溢出；浮层不被 sticky 顶栏或父级 `overflow: hidden` 裁切，打开锁 body 滚动、关闭还原；表格只在自身容器内横滚。
- 截断文字有完整查看途径（`title`/tooltip/展开）；超长邮箱/URL、大数字不撑破布局；数字列右对齐 + `tabular-nums`；坏图/空头像有兜底且实测 `naturalWidth > 0`；emoji 不充当功能图标；无套娃描边和过度装饰。
- **徽标与版面视觉平衡**：状态徽标/胶囊必须贴合文字宽度（`width: fit-content` / `align-self: flex-start`），严禁在 `flex-direction: column` 或网格列里被拉伸成横跨整列的空心长条；工具栏计数文案（如「共 10 条记录」）必须与左侧页签或筛选器放在同一行右对齐，禁止为单一计数单独撑出一整行空白工具栏；并排双卡底缘齐平、底部操作按钮不半空悬吊；无「白卡套灰卡」的套娃留白，空态子块（如「暂无关联记录」）不与相邻多行块强行拉成大片空白盒。
- **对比度实测（不靠肉眼）**：正文/占位 ≥4.5:1，大字 ≥3:1，UI 边界/焦点环/状态色 ≥3:1；状态不只靠颜色（配图标或文字）；不裸移除 focus ring。
- **触屏**：触控目标 ≥44px；操作/提示不依赖 hover（hover 包 `@media (hover: hover) and (pointer: fine)`）；输入框 ≥16px 防 iOS 缩放、禁 `user-scalable=no`；用 `100dvh` 与 safe-area。

### ④ 功能流畅性
- 核心链路走通且写操作立即反映当前视图、刷新仍在；筛选/页签/分页/弹窗尽量写入 URL，刷新、直链、后退可还原；链接用 `<a>` 支持 Cmd/Ctrl+click。
- 切换账号/角色不残留上一账号数据、筛选态或越权按钮；未保存改动离开有拦截；清空 `localStorage` / mock 后空态可用；非法状态迁移与重复提交被拒绝。
- **表单与异步**：提交后行内报错 + 聚焦首个错误字段 + `aria-invalid`/`aria-describedby`；toast/校验有 `aria-live`，带操作或错误的 toast 不自动消失。
- **边界态**：空列表、无匹配（点名条件+清除动作）、仅 1 条、加载中/失败/部分失败、超长文本、0/极大数字、非法参数、无权限（可用 `evaluate` 临时造态，不改源码）。
- 零死链、零点击无反应、零静默失败、零控制台 JS 报错与失败请求（4xx/5xx）。

### ⑤ 动画与渲染流畅性
- 高频切换（筛选/页签/账号/路由）无 `opacity: 0 → 1` 闪白、无 `:key` 强制重挂载/图片重解码、图表/列表同构更新不整块销毁重画。
- 无拖沓动画（UI `>300ms` 无理由）、无 `transition: all` / `ease-in` / `scale(0)` / 高频或键盘多余动画 / layout 属性动画 / `transform-origin: center` 触发式浮层。
- 连点/打断无锁死、不吞点击、退出中遮罩不挡点击、中途 Esc 有效、不跳回起点。
- 掉帧高发：rAF/`pointermove`/drag 每帧 `setState`、每帧改父级 CSS 变量触发子孙重算、`filter: blur > 20px` 动画、`box-shadow`/`border-radius` 每帧 paint、`will-change` 滥用。
- 滚动条占位稳定（`scrollbar-gutter`）；`prefers-reduced-motion` 保留透明度/颜色、去掉位移；自动播放/轮播 >5s 提供暂停。

### ⑥ 布局稳定性与吹毛求疵（几何量测）
> 其中「切 Tab 列宽 `0px` 漂移」「操作前后无关区域 `x/y/w/h` `0px` 漂移」「弹窗防误弹/零挤压」「切 Tab 滚动保持」为**每次走查必跑硬查**；其余项在定稿收口时完整补齐。每条必须给出「预期 vs 实测」数字或复现步骤，不写「看起来有点怪」。

- **几何对齐**
  - 下拉/浮层/菜单与触发器的左缘或右缘应有一侧对齐（误差 `≤1px`）；浮层宽度不得无故大于触发器（内容确实需要更宽时须有上限并在视口内夹紧），与触发器间距一致且不压住触发器。
  - 模态居中、左右留白对称、内容不被裁切；表格首列与文本列左对齐、数字列右对齐；**切换 Tab / 筛选 / 分页 / 周期前后同列宽 `0px` 漂移（tolerance `≤0.5px`）**——同时排查两个独立根因：① 内容长度变化引发的漂移（`table-layout: auto`、缺 `<colgroup>`、Grid 动态轨道 `auto/max-content`）；② 短/长列表切换滚动条出现/消失引发的漂移（缺 `scrollbar-gutter: stable`）。
  - **局部展开 / 折叠 / 翻页 / 切页签布局隔离（严禁牵连无关区块）**：点击任意局部卡片的「展开其余 N 条 / 折叠 / 翻页 / 切页签」或弹出浮层/弹窗前后，采样无关并列栏及非同纵向流区块的 `getBoundingClientRect()` **`x / y / width / height`（四项全测，不只测 `top/height`！）**，实测差值必须为 `0px`（tolerance `≤0.5px`）；重点排查 CSS Grid `grid-row: span N` 撑开共享 `auto` 轨道、父级 `align-items: stretch` 拉伸相邻卡片、`flex` 子项被宽度挤压等。
- **层叠与裁切**
  - 浮层不得被弹窗、侧栏、`overflow: hidden/auto` 容器或 sticky 顶栏裁切/遮挡；z-index 层级正确；接近视口边缘时自动上翻或夹紧。
- **滚动与手势**
  - **切 Tab / 筛选滚动位置保持**：把页面向下滚动至少 `200px` 后切换页内 Tab、分段器或筛选条件（含 `router.replace({ query })`），实测主滚动容器 `scrollTop` 必须保持不变（除非新 Tab 总高度短于当前滚动位置而自然夹紧），严禁 `scrollBehavior` 无条件滚回 `0`。
  - **弹窗 / 抽屉打开瞬间背景零缩放零偏移（含经典滚动条场景）**：打开任意 Modal / Drawer 前后，记录背景主容器与首张可见卡片的 `getBoundingClientRect().width / height`（要求差值 `0px`）；并显式审查 `scrollbar-gutter: stable` 与锁滚动 `paddingRight` 补偿代码（无头浏览器默认 0px 悬浮滚动条会掩盖经典 15px 滚动条下的双重挤压与右侧白槽，必须检查是否在 `clientWidth` 未变时仍叠加了 `paddingRight`，并核验遮罩是否通栏覆盖）。
  - **弹窗 / 抽屉初始聚焦不误弹浮层**：打开含搜索框、下拉选择、日期选择或自动补全的弹窗瞬间，实测已展开浮层/下拉数必须为 `0`，严禁 `Modal` 自动聚焦第一个 `input` 直接触发 `@focus` 弹出下拉遮挡表单。
  - 弹窗/抽屉内只保留必要的滚动容器，避免内嵌滚动条与页面外层滚动冲突：滚轮/触控板滚动不误滚背景、不锁死、滚到边界不串滚（按需 `overscroll-behavior: contain` 或锁 body 滚动并在关闭时恢复原滚动位置与 `overflow`）。
  - 滚动条须易拖：滑块有足够点击宽度、hover 可拖、不把滚动条隐藏到难操作；**显式检查主滚动容器是否声明 `scrollbar-gutter: stable`**（无头浏览器默认 0px 悬浮滚动条，可配合 `run-layout-guard.mjs --classic-scrollbar` 注入 15px 经典滚动条实测），分别核验「滚动条宽度挤压」和「内容文案长度变化」两类问题导致的列宽漂移。
  - **抽样必含空态分支**：不要只点数据饱满的示例行/详情页；至少抽查 1 个局部缺省态对象（如无关联记录、0 关联项、空状态子卡）并截图肉眼确认无大片灰块留白或双卡错位。
  - 无整页横向溢出；表格只在自身容器内横滚；内部滚动区高度合理，不被双层滚动条叠加。
- **动效手感**
  - 切换/展开/关闭不闪白、不跳位、不拖沓（普通 UI `>300ms` 需有理由）；检查 duration/easing、`transition: all`、layout 属性动画、连点打断与掉帧（连续帧间隔 `p95 ≤ ~20ms` 或无明显卡顿）。
  - 展开/收起过渡中不锁控件、不吞点击、中途 Esc 可关并归还焦点。
- **微状态**
  - 逐项过 hover / focus-visible / selected / disabled / loading / empty / error；焦点可见且不被 sticky 顶栏遮挡；按钮改字（复制→已复制、提交→处理中）不把邻近元素顶开；长文本截断有 `title` / tooltip / 展开；缺失数据、0 值、极大数值不撑破布局。
- **响应式与触屏**
  - 桌面 1440 / 窄屏 390 / 320 / 200% 缩放无横向溢出；触控目标 `≥44px`；关键操作不依赖 hover；键盘 Tab 顺序合理。

#### 通用硬查脚本（优先直接运行，替代手改选择器）

本 skill 自带两个零额外依赖脚本：
- [`scripts/layout-guard.js`](scripts/layout-guard.js)：注入浏览器后暴露 `window.__lg`，**不写死任何业务类名**，自动采集地标/Grid/Flex 子块与 `table` / `[role="table"]` / `[role="grid"]` 逐列宽。
- [`scripts/run-layout-guard.mjs`](scripts/run-layout-guard.mjs)：基于 `playwright-cli` 的只读自动跑手，一条命令跑完静态 CSS 检查 + `[role="tab"]` 逐个切换列宽/几何 diff + 经典 15px 滚动条模拟。

```bash
# 一键自动硬查（只点安全只读的 [role="tab"]；加 --scroll-test 同时测切 Tab 滚动保持）
node scripts/run-layout-guard.mjs \
  --url http://localhost:5173/target \
  --classic-scrollbar \
  --scroll-test
```

在 T3 `preview_evaluate` / `playwright-cli eval` 中手动配合点击使用（把 `scripts/layout-guard.js` 内容注入一次后调用）：

```js
// 1. 静态高危扫描（table-layout: auto / 缺 scrollbar-gutter / 横向溢出）
__lg.format(__lg.auditStatic());

// 2. 切 Tab / 筛选 / 分页列宽 + 滚动保持硬查
const bCols = __lg.snapCols();
/* 点击目标 Tab 并等待数据渲染 */
await __lg.settle();
__lg.format(__lg.diffCols(bCols)); // 任何列 |dw| > 0.5px 或 scrollTop 归零直接 FAIL

// 3. 局部展开 / 折叠 / 翻页无关区域 x/y/w/h 隔离硬查
const bGeo = __lg.snap({ exclude: targetSelector });
/* 点击展开/折叠/翻页并等待结算 */
await __lg.settle();
__lg.format(__lg.diff(bGeo, { target: targetSelector, allowFlowShift: false }));

// 4. 开弹窗/抽屉背景零缩放零挤压 + 防误弹下拉硬查
const bModalGeo = __lg.snap(); const bPop = __lg.snapPopovers();
/* 打开 Modal / Drawer 并等待动画完成 */
await __lg.settle();
__lg.format(__lg.checkModalOpen(bModalGeo, bPop));
```

补充几何与掉帧探针（定稿收口用）：

```js
// 浮层 vs 触发器几何：先展开下拉/弹层，按实际 DOM 结构替换 pop 选择器（含 Teleport 到 body 的浮层）
const trig = document.querySelector('[aria-expanded="true"]');
const pop = document.querySelector('[role="listbox"]:not([hidden]), .dropdown:not([hidden])');
if (trig && pop) {
  const t = trig.getBoundingClientRect(), p = pop.getBoundingClientRect();
  console.log({
    alignLeft: +(p.left - t.left).toFixed(1), alignRight: +(t.right - p.right).toFixed(1),
    widthDelta: +(p.width - t.width).toFixed(1), gap: +(p.top - t.bottom).toFixed(1),
    viewportOverflow: { right: +(p.right - innerWidth).toFixed(1), bottom: +(p.bottom - innerHeight).toFixed(1) }
  });
}
// 掉帧采样：触发动画/切换后执行约 1 秒，看 max / p95 帧间隔
new Promise(r => { const ts = []; let last = performance.now(); const tick = now => { ts.push(now - last); last = now; ts.length < 60 ? requestAnimationFrame(tick) : (ts.sort((a, b) => a - b), r({ frames: ts.length + 1, max: Math.round(ts[ts.length - 1]), p95: Math.round(ts[Math.floor(ts.length * 0.95)]) })); }; requestAnimationFrame(tick); })
```

## 4. 输出格式（严禁凑字数）

按影响排序（**阻断 → 布局稳定/文案/重复/按钮 → 样式/动效 → 微细节**），同一根因合并一条，行数不限但只列实锤，末尾补一行结论：

| 级别 | 维度 | 页面 / 位置 | 现状与证据（原文 / 复现 / 实测） | 建议改法（含 `file:line` 如已知） |
| --- | --- | --- | --- | --- |
| 阻断 | 功能 | `/path` · 按钮名 | 具体复现步骤与报错（实测） | 一句话改法 |
| 高 | 布局稳定 | `/path` · 列表/Tab/区块 | `layout-guard` 实测：`col#2 "状态" 120px→158px (+38px)` 或展开后旁栏 `dw=+16px / dh=+48px` | `table-layout: fixed` + `<colgroup>` / 隔离 Grid 轨道 |
| 高 | 文案 | `/path` · 区块名 | 引用页面原文，说明重复/防御/AI 腔/不一致 | 改为什么或直接删除 |
| 中 | 动效 | `/path` · 元素/选择器 | 实测 `transition: all` / 节点重建 / CLS / 连点异常 | 具体 CSS 或逻辑改法 |
| 低 | 微细节 | `/path` · 元素/选择器 | 实测与预期差异（如 `dropdown 比触发器宽 48px` / 嵌套滚动 / `frame p95=34ms`） | 具体 CSS 或逻辑改法 |

- 证据标明「实测」或「推断」；布局稳定与微细节项必须带「预期 vs 实测」数字或可复现步骤。
- **可交付硬门禁**：报告写 `可交付` 之前，必须贴出 `layout-guard.js` / `run-layout-guard.mjs` 的三项实测摘要行（`[STATIC]`、`[COLS]`、`[GEO]`/`[MODAL]`）；未跑的必须标 `未验证`，**不得判定 `可交付`**。
- fix 模式在表后另起两行：`已修`（逐条列改动）与 `未修 / 建议后续`（说明原因）。
- 末尾一行结论：`可交付` 或 `需修复 N 项（阻断 X / 高 Y / 中低 Z）`，并列出**未验证**项（如登录后态、触屏真机、`prefers-reduced-motion` 等）。
- 禁止输出：尼尔森总分表、泛泛夸赞、「情感旅程」、「总体印象」长段落、强制结尾追问。
