# AnnoToAI 实现蓝图

> 就这儿，标给 AI 看。  
> Show AI exactly where.

状态：已发布 0.0.1。验收见 [本地测试记录](docs/local-test.md)。\
定位：把网页上的标注连同截图与变更说明交给 AI 编程助手。  
延后项与触发条件见 [ROADMAP.md](ROADMAP.md)。

---

## 0. 定位与取舍原则

**产品命题**：这个插件不是给 agent 做自动验收的工具，而是把**人的视觉判断**转录成 agent 能定位的依据。人负责看，插件负责把“我看着这儿不对”变成坐标、元素、关系和量值，agent 负责改。

三个角色：

| 角色 | 谁 | 职责 |
|---|---|---|
| 验收者 | 人 | 看真实渲染结果，判断哪里不对 |
| 转录者 | 本插件 | 把判断变成可寻址的结构化输入 |
| 执行者 | Agent | 读结构化输入，改代码 |

**判据**：这条信息，纯自然语言能不能保真地传达？

- 不能保真 → 必要功能；
- 一句话能说清 → 冗余实现；
- 需要人额外做决定、但对下游零信息量 → 删除。

**逐功能只问一句**：它能让人少说一句话吗？

| 标记 | 含义 |
|---|---|
| **必做 (P0)** | 没有它产品不成立 |
| **应做 (P1)** | 显著减少人的表达成本，第二批 |
| **延后·近 (P2)** | 有价值，但可先用文字顶替；细节与触发条件见 [`ROADMAP.md`](ROADMAP.md) |
| **改形态** | 保留意图，换实现方式 |
| **延后·远 (P3)** | 本轮不做，且没有明确计划；触发条件见 [`ROADMAP.md`](ROADMAP.md) §5 |

## 0.1 功能树与决策表

编号即层级：`2.1` 是第 2 个能力域的第 1 个功能。**父节点不单独决策**，其状态由子节点推出。

对齐进度：能力域 1（含 1.4 权限取舍）、2、3、4、5、6 已定稿；7 待过。标「延后·近」的 9 项与「延后·远」的 22 项都已连同触发条件移入 [`ROADMAP.md`](ROADMAP.md)，本表只保留决策与一行依据。

### 能力域 1 · 运行外壳

| 编号 | 功能 | 决策 | 依据 |
|---|---|---|---|
| 1.1 | 激活 / 停用 | 必做 | 点击图标切换（`action.onClicked`，与 `default_popup` 互斥）；一次点击完成，且该点击顺带授予 `activeTab` |
| 1.2 | 快捷键开关 | 必做 | 决定摩擦，一秒进入标注态 |
| 1.3 | 注入方式 | 改形态 | 标注层通过图标或快捷键启动，已有会话在导航后续注入。图标主题监听器单独挂在一个普通标签页上，只读取浏览器的配色模式 |
| 1.4 | 权限集 | 改形态 | 保留 `activeTab` `scripting` `storage` `<all_urls>`；去掉 `tabs`（不按 URL 查标签页）与 `clipboardWrite`（content script 写剪贴板不需要）。`<all_urls>` 用于跨页面续标注 |
| 1.5 | 上下文失效提示 | 应做 | 代码极小，直接消除“点了没反应” |
| 1.6 | offscreen 文档 | 图标主题使用 | 普通标签页不可用时，后台文档提供系统配色模式。剪贴板仍由 content script 在真实手势里写 |
| 1.7 | 浏览器能力检测 / UA 分支 | 延后·远 | 只做 Chromium，不做能力分支；环境信息改由导出的 `env` 字段承载（见 5.8） |
| 1.8 | 快捷键展示与跳转设置页 | 延后·近 | 纯引导性 |
| 1.9 | popup 状态面板 | 延后·远 | 与 1.1 互斥：选了“一次点击切换”就没有 popup；状态改由 badge 表达（见 1.10） |
| 1.10 | 工具栏图标 | 应做 | 跟随浏览器浅深模式。开启标注后边框与光标同色，有标注时在右下角显示数量，十条及以上显示 `9+` |

#### 1.4 权限取舍

| 权限 | 留/去 | 用途与代价 |
|---|---|---|
| `activeTab` | 留 | 点图标或快捷键时授予；`captureVisibleTab`、`scripting.executeScript` 的临时凭据 |
| `scripting` | 留 | 按需注入必需 |
| `storage` | 留 | 设置持久化（QOL）+ 每页标注草稿，支撑跨页面续标注 |
| `<all_urls>` | 留 | 支持跨页续标注和浏览器主题监听。安装时提示访问所有网站。标注层按需注入，主题监听器同一时间只挂在一个普通标签页上 |
| `tabs` | 去 | 不按 URL 查其他标签页；当前页地址从 content script 的 `location.href` 读，更准 |
| `clipboardWrite` | 去 | 只对扩展自己的页面/后台写剪贴板有意义；本方案的剪贴板在 content script 写，属页面 Clipboard API |
| `offscreen` | 留 | 通过后台文档的 `matchMedia` 读取系统外观，供浏览器主题暂不可读时使用 |

两条限制仍然成立：

- 导航后 `activeTab` 失效；因为保留了 `<all_urls>`，**程序化注入不受影响**，只有“权限凭据”需要重新取得，实现上靠 host 权限即可，不需要用户再点一次。
- 若将来要做“无手势的后台复制”或“聚焦本地 App”的 helper 型方案，需要分别加回 `clipboardWrite` 或引入本地服务；见 6.11。

`chrome://`、扩展商店、PDF 内置查看器本来就不允许注入，无论是否申请 `<all_urls>` 都一样。

### 能力域 2 · 定位（标注的主语）

| 编号 | 功能 | 决策 | 依据 |
|---|---|---|---|
| 2.1 | 元素拾取 · hover 高亮 | 必做 | 让“哪个元素”不再靠嘴说；改为默认交互 |
| 2.2 | 元素拾取 · 点击绑定 | 必做 | 交互可发现性比数据结构更重要 |
| 2.3 | `selector` 生成 | 改形态 | 统一生成 selector，并校验唯一性 |
| 2.4 | 人类可读路径 | 必做 | agent 读得懂、人也能核对 |
| 2.5 | 文本片段 `textSnippet` | 必做 | selector 在 SPA 失效时的兜底 |
| 2.6 | 元素矩形 `rect` | 必做 | 截图与结构对齐的锚点 |
| 2.7 | 元素对标注 A↔B | 应做 | 间距/对齐/顺序，纯文字最说不清；规格见 §17 |
| 2.8 | 测量读数（间距、尺寸） | 应做 | 把“有点挤”变成 `32 → 16`；规格见 §17.3 |
| 2.9 | 标注跟随 DOM 变化重映射 | 应做 | 导出前按 selector 重取 rect，失败退回静态值 |
| 2.10 | iframe 内部 / Shadow DOM 穿透 | 延后·远 | 第一版不支持，只框 iframe 本身 |

### 能力域 3 · 证据（截图）

| 编号 | 功能 | 决策 | 依据 |
|---|---|---|---|
| 3.1 | 视口截图 | 必做 | 人的视角证据 |
| 3.2 | 标注画面合成 | 改形态 | 让标注直接上屏，省掉合成与 DPR 换算 |
| 3.3 | 全页滚动拼接 | 延后·近 | 视口截图已含完整上下文；除非实测证明“看不到问题所在的那一屏”，否则不做 |
| 3.4 | 预热滚动（触发懒加载） | 延后·近 | 3.3 的从属，随 3.3 |
| 3.5 | sticky/fixed 中和 + 标注保护 | 延后·近 | 3.3 的从属，随 3.3（只有多段拼接才会重复出现固定栏） |
| 3.6 | 裁剪到标注区 | 延后·近 | 视口截图本身就是“人看到的上下文”，裁掉反而丢信息；等做了 3.3 再谈 |
| 3.7 | 动态体积预算 | 应做 | 两级控制：① 长边硬上限 **2048**（模型侧约 1568，留余量）；② 字节预算按面积给 `clamp(0.6 B/px × 像素数, 600 KB, 2 MB)`。先按①降采样再编码，仍超预算就用 `sqrt(预算/实际)` 等比缩，最多 3 轮、最低 0.5×。系数 0.6 由实测反推（2048×1280 → 1.76 MB ≈ 0.67 B/px），文字页面远低于它、不会触发 |
| 3.8 | 截图失败重试 | 必做 | 四行代码，避免偶发失败 |
| 3.9 | 进度提示 | 延后·近 | 视口截图 < 100 ms，不需要；随 3.3 |
| 3.10 | 内存中止护栏 | 应做 | 按 `width × height × 4` 预估超过上限（默认 100 MB）直接中止并给可读错误，避免 canvas 撑爆标签页；分辨率与字节预算归 3.7 |

### 能力域 4 · 意图（标注原语）

| 编号 | 功能 | 决策 | 依据 |
|---|---|---|---|
| 4.1 | 矩形 | 必做 | 指出“这一块” |
| 4.2 | 箭头 | 必做 | 表达“挪到这里” |
| 4.3 | 编号 callout | 必做 | 与 2.x 绑定合并为元素外框 |
| 4.4 | 文字 | 必做 | 一句话说明 |
| 4.5 | 编号自增 / 删除后重排 | 必做 | 数据一致性，导出编号不能断 |
| 4.6 | 选中 / 移动 / 删除 | 应做 | 画错要能改 |
| 4.7 | 缩放手柄 | 延后·近 | 移动够用，缩放是舒适项 |
| 4.8 | 撤销 / 重做 | 应做 | 代码极少，决定敢不敢用 |
| 4.9 | 双击编辑标签 | 应做 | 改文字的唯一入口 |
| 4.10 | 圆 / 椭圆 | 延后·近 | 矩形 + 箭头已覆盖多数场景 |
| 4.11 | 橡皮 | 延后·远 | 有 4.6 删除即可 |
| 4.12 | 手写 + 压感 | 延后·远 | 只有 iPad 有意义，且难验收 |
| 4.13 | 双指滚动手势 | 延后·远 | 从属于 iPad 场景 |
| 4.14 | 6 色配色 | 延后·远 | 对下游零信息量，还多一份状态 |
| 4.15 | 笔宽 1–8 | 延后·远 | 同上 |

### 能力域 5 · 上下文

| 编号 | 功能 | 决策 | 依据 |
|---|---|---|---|
| 5.1 | 页面 URL / 标题 | 必做 | 定位页面 |
| 5.2 | `scrollY` / 视口 / 文档尺寸 | 必做 | 视觉缺陷常与滚动位置强相关 |
| 5.3 | 状态备注 | 应做 | 可选输入框，**默认留空**，不自动探测（猜不准反而误导）；内容随该条标注进 Markdown 与 JSON |
| 5.4 | 时间戳 / 文件名规则 | 必做 | 归档与去重 |
| 5.5 | 每页标注草稿 | 应做 | 按 URL 存一份草稿：在 A 页画完跳 B 页，回来还在。草稿是 6.12「复制全部」的数据来源；不做定时清理，只在“清空本页”时移除 |
| 5.6 | 配额淘汰逻辑 | 延后·远 | 随 5.5 一并去掉 |
| 5.7 | 面板位置记忆 | 延后·远 | 没有面板 |
| 5.8 | 环境指纹 `env` | 应做 | `dpr` / 缩放 / 视口决定换行与像素对齐，`engine` / `browser` / `os` / 扩展版本帮助判断字体渲染差异；**不记进程 ID**。只进 JSON，不进 Markdown 正文 |

### 能力域 6 · 交付（契约）

| 编号 | 功能 | 决策 | 依据 |
|---|---|---|---|
| 6.1 | Markdown 变更清单 | 必做 | 人读、直接粘贴 |
| 6.2 | JSON（带 schema 版本） | 必做 | 机器读、可 diff、可回归 |
| 6.3 | 剪贴板多类型写入 | 必做 | 最少操作数 |
| 6.4 | 两段式复制提示 | 应做 | **仅用于回退**：只有 `ClipboardItem`（Promise 值）写入失败时才出现，成功路径完全不打扰 |
| 6.5 | 另存为文件 | 必做 | 两种形态，同一目录：① **散文件**（默认）单页 3 个、多页 N+2；② **zip**（可选）单页 `pack.zip`、多页 `pack.zip` 内含 N+2 项。zip 用内置约 60 行 store 写入器生成，无第三方库 |
| 6.6 | 工作区目录写入 | 延后·远 | 手势时序 + 权限 + 句柄，全是高成本低收益 |
| 6.7 | 多工作区管理 | 延后·远 | 6.5 + 系统文件夹即可替代 |
| 6.8 | IndexedDB 句柄缓存 | 延后·远 | 随 6.6 一并去掉 |
| 6.9 | 自动聚焦固定厂商的标签页 | 延后·远 | 绑定单一厂商，且需额外权限 |
| 6.10 | 设置项 | 改形态 | 四个选项放在工具栏 **☰ 面板**（与标注列表分开）：裁剪到标注区、另存形态（散文件 / zip）、另存后复制路径、复制后动作 |
| 6.12 | 复制全部（跨页汇总） | 应做 | 与「复制本页」并列的第二个动作：把已有草稿按页面分组拼成一份文本。编号**每页从 ① 重新开始**；图片不合并（剪贴板一次只放一张图），文本里注明“其余页截图需逐页复制” |
| 6.13 | 另存并复制路径 | 应做 | 复制刚保存物的**绝对路径**，两种形态都适用：zip → `…/pack.zip`；散文件 → 导出目录路径（由任一文件的 `filename` 取 dirname）。路径取自 `chrome.downloads.search().filename`（FSA 句柄只有目录名） |
| 6.11 | 复制后动作（自定义） | 应做 | 泛化为用户可配：`none` / `tab`（按 URL 聚焦标签页）/ `scheme`（如 `codex://`）/ `shortcuts`（如 `shortcuts://run-shortcut?name=…`）。默认 `none`，失败静默。`helper` 型本地服务只留扩展点不实现 |

### 能力域 7 · 商业化与其它

| 编号 | 功能 | 决策 | 依据 |
|---|---|---|---|
| 7.1 | 付费许可校验 | 延后·远 | 自用无意义，还引入网络与状态 |
| 7.2 | entitlement 只读 hook | 延后·远 | 随 7.1 |
| 7.3 | options 许可页 | 延后·远 | 随 7.1 |
| 7.4 | 弹窗内付费入口 | 延后·远 | 随 7.1 |
| 7.5 | 浮动面板 | 延后·远 | 纯 UI 工程，替换为一条工具栏 |
| 7.6 | 标注列表 | 应做 | 点击复制本页前的**本页标注**按钮展开列表，支持查看编号与标签、删除、点行定位和清空本页 |
| 7.7 | 反馈链接 | 延后·远 | 自用无意义 |
| 7.8 | 遥测 / 分析 | 延后·远 | 保持无上报 |

### 决策汇总

| 决策 | 数量 | 占比 |
|---|---|---|
| 必做 (P0) | 21 | 28% |
| 应做 (P1) | 18 | 24% |
| 改形态 | 5 | 7% |
| 延后·近 (P2) | 8 | 11% |
| 延后·远 (P3) | 22 | 30% |
| 合计 | 74 | 100% |

- **延后·近**：1.8、3.3、3.4、3.5、3.6、3.9、4.7、4.10，见 [`ROADMAP.md`](ROADMAP.md) §1–§4。3.7 已在实测后上移为「应做」。
- **延后·远**：22 项原判“删除”的能力，见 [`ROADMAP.md`](ROADMAP.md) §5。不是永久拒绝，只是没有触发条件、也没有排期。


## 1. 目标

在一张任意网页上：

1. 点扩展图标（或 `⌥⇧M`）进入标注模式；
2. 画矩形 / 箭头 / 编号 / 文字，指出“这里要改什么”；
3. 点“复制”，剪贴板里同时有**带标注的截图**和**结构化 Markdown**；
4. 直接粘进 Claude / ChatGPT / Cursor 等 AI 对话。

非目标（第一版明确不做）：

- 许可、付费、账号、云同步；
- 工作区目录、File System Access、IndexedDB 句柄；
- 浮动面板拖拽/缩放/折叠、多工作区管理；
- 手写压感、双指手势、Safari/Firefox 兼容；
- 全页拼接（放到阶段 3，且只作为“补上下文”）。
- 元素对标注与测量（第一版先不做，阶段 2 补）。

## 2. 关键设计决策

| 决策 | 选择 | 理由 |
|---|---|---|
| 注入方式 | **权限有、注入按需**：`host_permissions` 拿 `<all_urls>`，但不声明 `content_scripts` | 跨页面可直接续注入；同时没有每页常驻的解析开销 |
| 入口 | **点图标即切换**（无 popup），状态用 badge | 少一次点击；状态不需要“打开点什么才看见” |
| 环境信息 | JSON 里带 `env`，Markdown 正文不带 | 视口/缩放决定布局判断；正文留给“改什么”，避免噪声 |
| 坐标系 | **文档坐标**（`clientX + scrollX`），canvas 绝对定位覆盖全文档 | 滚动时标注跟着内容走，不需要每帧重算 |
| 截图合成 | **让标注 canvas 直接出现在截图里**，不做事后合成 | `captureVisibleTab` 截的是合成后的页面；省掉拼接/DPR 换算 |
| 剪贴板触发 | **页面内工具栏按钮**，不从 popup 触发 | 页面内点击是真实用户手势，`navigator.clipboard.write` 最稳 |
| 元素定位 | 放 callout/text 时用 `document.elementFromPoint` 自动记录 | 不需要单独“元素选择器”工具 |
| 状态存储 | `chrome.storage.local` 存两类小 JSON：设置、每页标注草稿 | 跨页续标注（5.5）需要；不存目录句柄，不做配额淘汰逻辑 |
| UI 技术栈 | React 19 + magpie-ui，**只用于工具栏与面板**；画布与序列化保持原生 | 面板里有 Select / Checkbox / RadioGroup 三个有状态控件，手写等于重实现；代价是 +108 KB gzip |
| 样式隔离 | UI 挂进 shadow root | 宿主页的高特异性规则够不到组件内部，避免 `1.4` 那类“按钮变透明”事故 |
| 后端 | 无 | 所有数据留在本地 |

## 3. 目录结构

采用「React 只做界面壳，画布仍原生」的混合结构。构建只处理 UI 层，产出单个 IIFE 供 `scripting.executeScript` 注入。

```
AnnoToAI/
├── package.json
├── vite.config.ts           # 产出 dist/content.js（IIFE）与 dist/background.js
├── manifest.json
├── src/
│   ├── background.ts        # 注入、截图、快捷键、downloads
│   ├── overlay/
│   │   ├── index.tsx        # 挂载 React UI 到 shadow root
│   │   ├── App.tsx          # 工具栏 + 本页标注面板 + 设置面板
│   │   ├── canvas.ts        # 画布、命中测试、截图（原生，不经过 React）
│   │   └── overlay.css      # 仅画布与标注层；UI 样式来自 magpie
│   └── shared/              # 序列化、selector、storage、env
└── dist/                    # 构建产物，扩展加载的目录
```

三条约束：

- **React 只负责工具栏与两个面板**。画布、命中测试、截图、序列化都是原生 TS，不受 React 生命周期影响。
- **UI 挂进 shadow root**，隔离宿主页与扩展的样式。宿主页样式兼容要求见 §14。
- **构建产物必须可复核**：`dist/content.js` 是单个 IIFE，gzip 预算 **≤ 130 KB**（原型实测 108 KB），超了就让构建失败。

## 4. manifest

```json
{
  "manifest_version": 3,
  "name": "AnnoToAI",
  "version": "0.0.1",
  "description": "Annotate a page and copy screenshot + change notes.",
  "permissions": ["activeTab", "scripting", "storage", "downloads"],
  "host_permissions": ["<all_urls>"],
  "background": { "service_worker": "background.js" },
  "action": { "default_title": "Annotate this page" },
  "commands": {
    "toggle": {
      "suggested_key": { "default": "Alt+Shift+M", "mac": "Option+Shift+M" },
      "description": "Toggle annotation mode"
    }
  }
}
```

不申请 `tabs`、`clipboardWrite`。`commands` 不是权限。`downloads` 用于「另存」并回读绝对路径（6.13）。

`host_permissions` 申请 `<all_urls>` 是为了跨页面续标注，但**不声明 `content_scripts`**：注入一律走 `chrome.scripting.executeScript`，平时零常驻。

`action` 里**不写 `default_popup`**：一旦写了，点击图标只会开 popup，`action.onClicked` 不再触发，1.1 的“一次点击切换”就不成立。点击授予的 `activeTab` 同时满足 `captureVisibleTab` 的授权要求。

## 5. 运行时流程

```text
点击图标 / 快捷键
  └─ background 查当前 tab
      ├─ 先 tabs.sendMessage({type:'SM_TOGGLE'})
      │    └─ 成功 = 已注入，直接开关
      └─ 失败 = 未注入
           ├─ scripting.insertCSS(overlay.css)
           ├─ scripting.executeScript(overlay.js)
           └─ overlay.js 启动时自动 activate()

标注模式
  ├─ 画布覆盖全文档，工具栏默认停靠在底部
  ├─ 工具：点击 / 矩形 / 箭头 / 编号 / 文字 / 撤销 / 复制 / 退出
  └─ Esc：先取消选中，再退出

复制
  ├─ 隐藏工具栏（visibility:hidden）
  ├─ 等一帧，确保隐藏已上屏
  ├─ sendMessage({type:'SM_CAPTURE'}) → background captureVisibleTab
  ├─ 恢复工具栏
  └─ navigator.clipboard.write([image/png + text/plain])
```

`SM_TOGGLE` 的兜底注入要注意：`tabs.sendMessage` 在未注入时会 reject，正好当作“未注入”的信号；不要用 `chrome.runtime.lastError` 之外的猜测。

## 6. background.js

```js
const CAPTURE_RETRIES = 4;

async function toggle(tab) {
  if (!tab || !tab.id) return;
  try {
    await chrome.tabs.sendMessage(tab.id, { type: 'SM_TOGGLE' });
    return; // 已注入：只开关
  } catch { /* 未注入，继续 */ }
  try {
    await chrome.scripting.insertCSS({ target: { tabId: tab.id }, files: ['content/overlay.css'] });
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content/overlay.js'] });
  } catch { /* chrome:// / Web Store 等受限页面，静默失败 */ }
}

chrome.action.onClicked.addListener(toggle);
chrome.commands.onCommand.addListener(async (cmd) => {
  if (cmd !== 'toggle') return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  toggle(tab);
});

function capture(sendResponse, attempt = 0) {
  chrome.tabs.captureVisibleTab(null, { format: 'png' }, (dataUrl) => {
    const err = chrome.runtime.lastError;
    if (!err) return sendResponse({ ok: true, dataUrl });
    const msg = err.message || '';
    if (msg.includes('MAX_CAPTURE') && attempt < CAPTURE_RETRIES) {
      return setTimeout(() => capture(sendResponse, attempt + 1), 650);
    }
    sendResponse({ ok: false, error: msg });
  });
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg && msg.type === 'SM_CAPTURE') {
    capture(sendResponse);
    return true; // 异步 sendResponse
  }
});
```

## 7. 数据模型

```js
/** 文档坐标，单位 CSS px */
const annotation = {
  id: 'uuid',
  type: 'rect' | 'arrow' | 'callout' | 'text' | 'freehand',
  x: 0, y: 0, x2: 0, y2: 0,     // rect / arrow
  points: [{ x, y }],           // freehand
  label: '',                    // callout / text 的内容
  number: 0,                    // callout 序号，全局重排
  selector: '',                 // 机器可读 CSS selector
  selectorPath: '',             // 人类可读路径
  textSnippet: '',              // 目标元素文本前 60 字（selector 失效时的兜底）
  color: '#E8404A',
  width: 2
};
```

不变式：

- 所有几何值都在文档坐标；
- `number` 只对 callout 自增，删除后整体重排；
- 每次修改前 `pushUndo()`，最多保留 50 个快照；
- 标注数组顺序 = 绘制顺序 = 导出编号顺序。

## 8. 画布与命中

- canvas：挂到 `document.documentElement`（不要挂 `body`，避免 body 被 `position:relative` 后坐标偏移）；`position:absolute; top:0; left:0;`，尺寸 = `max(scrollWidth, clientWidth) × max(scrollHeight, clientHeight)`，`z-index:2147483647`。
- 若文档高度 > 20,000 px，降级为“仅当前视口”模式：canvas 用 `position:fixed; inset:0`，坐标改用视口坐标，并在导出 Markdown 里标注 `mode: viewport`。
- `window.resize` 时重设 canvas 尺寸并重绘（重设尺寸会清空位图）。
- 绘制期间用 `requestAnimationFrame` 合并 preview 重绘；自由手写每帧最多追加一个点，整笔点数上限 1,000。
- 命中测试：
  - 矩形边线、箭头线段、元素外框和标注标签可命中；
  - freehand：点到线段的距离 < `width/2 + 6`；
  - 「编号」和「文字」取最上层命中的标注。点外框内的空处仍可新建标注。

## 9. 元素定位（selector）

放置 callout / text 时：

1. 临时把 canvas 设为 `pointer-events:none`；
2. `const el = document.elementFromPoint(clientX, clientY)`；
3. 恢复 canvas；
4. 生成 selector 与人类路径。

生成规则（按优先级）：

```text
1. 有 id：            #id（CSS.escape）
2. 否则：             tag + 最多 2 个稳定 class
3. 同级同 tag > 1：   追加 :nth-of-type(n)
4. 校验唯一性：       document.querySelectorAll(sel).length === 1
5. 不唯一：           向上补一层，最多 4 层
```

要过滤的 class：`is-*`、`has-*`、`active`、`open`、`visible`、`css-*`、以及看起来像哈希的短随机串。不要为了“通用”写太复杂的启发式；第一版宁可多带 `nth-of-type`。

人类路径（给 AI 看的）单独生成：`section.hero > div.container > h1`，最多 4 层，遇到 id 停止。

`textSnippet` 取 `el.innerText` 压缩空白后前 60 字；它对 SPA 重渲染后的定位比 selector 更有用。

## 10. 导出

### 10.1 截图

第一版**不需要合成**：

- 标注 canvas 是页面的一部分，`captureVisibleTab` 会把它一起截进去；
- 截图前只需隐藏：工具栏、输入框、选中框、悬停高亮；
- 隐藏用 `visibility:hidden`，不要用 `display:none`（避免布局跳动）。

注意：如果将来改成“先隐藏 canvas、截图后再合成”，就必须处理 `devicePixelRatio`：截图是设备像素，canvas 是 CSS 像素，合成时要按 `img.naturalWidth / window.innerWidth` 缩放。

实测条件为一张图片较多的网页，1440×900 视口，DPR 2。

| 输出 | 长边 | 字节 |
|---|---|---|
| 原始截图（设备像素） | 2880 | 2.75 MB |
| 降到 2048 | 2048 | 1.76 MB |
| 降到 1600 | 1600 | 1.16 MB |
| 降到 CSS 像素（1×） | 1440 | 0.98 MB |

同一页的 Markdown 包含 1 条标注，共 314 字符。

据此把 `3.7` 上移为应做，规则是：

```
longEdge <= 2048
budget     = clamp(0.6 B/px × (w × h), 600 KB, 2 MB)
while (pngBytes > budget && scale > 0.5 && rounds < 3):
    scale = sqrt(budget / pngBytes) * 0.98
    pngBytes = reencode(scale)
```

系数 `0.6 B/px` 由本页反推（2048×1280 → 1.76 MB ≈ 0.67 B/px）；文字/表单类页面的 PNG 远低于此，通常一轮都不触发。用「先编码再判断」而不是「按面积拍一个字节数」，是因为 PNG 体积还取决于内容熵，单看面积会误判。

### 10.2 Markdown

```md
# UI change request

**Page:** <document.title>
**URL:** <location.href>
**Captured:** 2026-12-03 14:05
**Viewport:** 1440x900 (scroll 0, mode: document)

---

① 把标题改成更短的版本
   Element: section.hero > div.container > h1
   Selector: `#hero > div.container > h1:nth-of-type(1)`
   Text: "Build faster with fewer steps"

② 这个按钮和上面的间距太大
   Element: main > section.pricing > button.cta
   Selector: `main > section.pricing > button.cta`
   Text: "Start free"

---

*Generated by AnnoToAI*
```

只列出 callout / text；形状由截图表达。编号用 `①②③`，超过 20 用 `(21)`。

### 10.2b JSON（机器可读，与 Markdown 同源）

Markdown 给人读、直接粘贴；JSON 给 agent 读、可 diff、可回归。两者由同一次导出生成，条数与编号必须一致。

```json
{
  "schema": "annotoai/1",
  "env": {
    "engine": "blink",
    "browser": { "name": "Edge", "version": "..." },
    "os": "macOS 15.x",
    "dpr": 2,
    "zoom": 1.0,
    "viewport": { "width": 1440, "height": 900 },
    "document": { "width": 1440, "height": 3200 },
    "scrollY": 0,
    "extensionVersion": "0.0.1"
  },
  "page": { "title": "...", "url": "...", "capturedAt": "2026-12-03T14:05:00+08:00" },
  "items": [
    {
      "n": 1,
      "note": "把标题改成更短的版本",
      "target": {
        "selector": "#hero > div.container > h1:nth-of-type(1)",
        "path": "section.hero > div.container > h1",
        "text": "Build faster with fewer steps",
        "rect": { "x": 120, "y": 240, "w": 640, "h": 72 }
      }
    }
  ],
  "image": "2026-12-03_example-com_annotations.png"
}
```

约定：

- `env` **只进 JSON**，不进 Markdown 正文——正文的读者是 AI，环境信息是噪声；
- **不写进程 ID**：对下游零价值，还多一个泄露面；
- `dpr` / `zoom` / `viewport` 是判断“换行是否成立”的前提，缺了这两项，agent 会在自己的屏幕上得出不同结论；
- `schema` 版本号必须存在，改字段时递增，便于下游判断兼容性。

### 10.3 剪贴板

```js
const pngBlob = await (await fetch(dataUrl)).blob();
const mdBlob = new Blob([markdown], { type: 'text/plain' });

try {
  await navigator.clipboard.write([
    new ClipboardItem({ 'image/png': pngBlob, 'text/plain': mdBlob })
  ]);
} catch {
  // 回退：先写图片，再提示用户点第二个按钮复制文字。
  // 不要在同一次点击里连续 await 两种写入——用户手势可能已过期。
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })]);
  showCopyNotesButton(markdown); // 第二次真实点击再 writeText
  download(pngBlob, filename + '.png');
}
```

按钮文案要给出明确反馈：`已复制图片+文字` / `已复制图片，文字需再点一次`。

**手势时效是这里的隐藏杀手**：`navigator.clipboard.write()` 要求调用时仍有用户激活，而激活在数秒后过期。全页截图可能耗时十几秒，若先 `await` 截图再写剪贴板，会抛 `NotAllowedError`。正确做法是把 Promise 直接塞进 `ClipboardItem`，让写操作发生在手势新鲜的那一刻：

```js
const capturePromise = performCapture();            // 关键：不 await
const md = serializeMarkdown();                     // 同步可得
await navigator.clipboard.write([
  new ClipboardItem({
    'image/png': capturePromise,                    // 接受 Promise<Blob>
    'text/plain': new Blob([md], { type: 'text/plain' })
  })
]);
```

只有这条路径失败时，才回退到“下载 PNG + 提示二次点击复制文本”。

### 10.4 复制后动作（自定义跳转）

对应 §0.1 `6.11`。默认 `none`，配置存在 `chrome.storage.local` 的 `afterCopy` 键下：

```json
{
  "afterCopy": {
    "action": "none | tab | scheme | shortcuts",
    "tab": { "urlPattern": "https://claude.ai/*" },
    "scheme": { "url": "codex://" },
    "shortcuts": { "url": "shortcuts://run-shortcut?name=聚焦Herdr" }
  }
}
```

实现分档，按依赖从轻到重：

| 档 | 机制 | 覆盖范围 | 备注 |
|---|---|---|---|
| `tab` | `chrome.tabs.query({url})` + `tabs.update` | 浏览器内标签页 | 原“聚焦 Claude 标签页”的泛化；需要 `tabs` 权限读 URL，或改用用户填写的精确匹配 |
| `scheme` | 打开 `codex://` 等自定义 scheme | 已注册 scheme 的 App | Codex 已证实注册 `codex`；Chrome 首次会弹“是否打开 ChatGPT”，勾选始终允许后不再打扰 |
| `shortcuts` | 打开 `shortcuts://run-shortcut?name=…` | 任意 App（用户自建快捷指令） | 零安装；首次会弹“允许运行快捷指令” |
| `helper` | `fetch('http://127.0.0.1:<port>/focus?app=…')` | 任意 App | **只留扩展点，不实现**。若要实现：仅绑 `127.0.0.1`、必须带 token、app 名白名单——页面本身也能 fetch 本机端口，没有 token 等于给任意网页开一个执行本地命令的洞 |

约定：

- 失败一律静默（在 toast 里给一行提示即可），不能因为跳转失败影响复制结果；
- `scheme` / `shortcuts` 都是“开一个 URL 交给系统”，扩展侧不需要新权限；
- 不内置任何厂商默认值，首次安装为 `none`。

### 10.5 两种复制：本页 / 全部

对应 §0.1 `5.5` 与 `6.12`。两个动作共用同一套序列化，只是取的数据范围不同。

| 动作 | 数据范围 | 图片 | 编号 |
|---|---|---|---|
| 复制本页 | 当前 URL 的草稿 | 当前视口截图 | 本页内 ①②③ |
| 复制全部 | 所有有草稿的页面，按 `updatedAt` 升序 | 只带当前页那一张（剪贴板一次一张图） | **每页从 ① 重新开始** |

跨页文本：

```md
# AnnoToAI — Change Requests (3 pages)

## 1. 产品概览
**URL:** https://example.com/overview

① 标题太长，建议改为两行
   Element: main.wrap > header.hero > div > h1
   Selector: `h1`

## 2. 另一个页面
**URL:** https://example.com/pricing

① 价格卡片和上面贴太近
   Element: main > section.pricing
   Selector: `main > section.pricing`
   Note: 鼠标悬停时的状态

---

*其余页面的截图需逐页「复制本页」获取。*
```

跨页 JSON：

```json
{
  "schema": "annotoai/1",
  "env": { "...": "同上" },
  "pages": [
    { "page": { "title": "...", "url": "...", "capturedAt": "..." },
      "items": [ { "n": 1, "note": "...", "target": { "...": "..." } } ],
      "image": "....png" }
  ]
}
```

约定：

- 单页导出沿用 10.2b 的 `page` / `items` 结构；多页导出改包成 `pages[]`，`schema` 不变（下游按 `pages` 是否存在区分）；
- 编号每页独立，因为截图是逐页的；
- 文本里必须显式写“其余页截图需逐页复制”，否则 agent 会以为拿到了全部证据；
- **剪贴板一次只能放一张图**：实测 `navigator.clipboard.write([itemA, itemB])` 直接抛 `NotAllowedError: Support for multiple ClipboardItems is not implemented`。多页图片只能走“另存”，不能走复制；
- “纵向拼成一张联系表”技术上可行，但模型侧会把长边压到约 1568 px，三页以上每页文字糊到不可读，**不做**；
- 草稿按 URL 去重，同一页多次编辑覆盖旧草稿，不保留版本。

### 10.6 交付形态：复制 / 另存 / 另存并复制路径

三个动作，服务两类接收方。**它们不是三套实现**，而是同一次序列化加不同的落地方式。

| 动作 | 落到哪里 | 单页 | 多页（N） | 接收方 |
|---|---|---|---|---|
| 复制 | 剪贴板 | `image/png` + Markdown | Markdown（见 10.5） | 网页聊天 |
| 另存 | Downloads 下一个目录 | 3 个文件 / `pack.zip` | N + 2 个文件 / `pack.zip` | 本地 agent：读文件；zip 用于存档或转发 |
| 另存并复制路径 | 同“另存”，剪贴板换成路径 | 导出目录路径，或 `pack.zip` 的路径 | 同左 | 本地 agent：直接要路径 |

约定：

- **默认不打包 zip**。单页三个文件、多页 N+2 个文件，同目录同前缀；zip 是可选项，给存档和转发用（详见 10.7），本地 agent 读散文件更直接。
- **路径只对本地程序有意义**。网页聊天读不到磁盘，所以默认动作是不带路径的剪贴板。
- **绝对路径的来源**：`chrome.downloads.search()` 返回的 `DownloadItem.filename` 是绝对路径；File System Access 的目录句柄只有 `name`，拿不到全路径。因此“另存并复制路径”依赖 `downloads` 权限。
- 若不想加 `downloads`，退化为“复制文件名”而不是绝对路径——文本里要注明这是相对 Downloads 的文件名。

### 10.7 另存的两种形态：散文件 / zip

同一份数据，两种落地方式，默认散文件。

| 形态 | 单页 | 多页（N） | 适用 |
|---|---|---|---|
| 散文件（默认） | `shot.png` + `changes.md` + `changes.json` | N + 2 个文件 | 本地 agent 直接读；6.13 复制的是目录路径 |
| zip | `pack.zip`（内含 3 项） | `pack.zip`（内含 N + 2 项） | 存档、转发、一次性搬运；6.13 复制的是 zip 路径，解压交给下游 |

### 实测（2026-12-03，Edge + MV3）

在临时扩展里用约 60 行纯 JS 的 store 写入器生成 zip（`crc32` + 本地头 + 中央目录 + EOCD），再用 `chrome.downloads.download({url: dataUrl})` 下载：

| 内容 | zip 字节 | data URL 字符数 | 下载状态 |
|---|---|---|---|
| 2 MB | 2,098,162 | 2,797,580 | complete，`bytesReceived` 一致 |
| 6 MB | 6,292,466 | 8,389,984 | complete，`bytesReceived` 一致 |

`unzip -t` 校验通过（`No errors detected`），解压后内容正确。因此 **zip 不需要任何第三方库**，也不必打包构建。

### 两条硬限制

1. **MV3 service worker 没有 `URL.createObjectURL`**，所以下载走 `data:` URL，字符串会膨胀约 33%（6 MB → 8.4 M 字符）。目前实测到 6 MB 没问题。若将来单包超过 ~20 MB，需评估在 offscreen 文档里生成 blob URL。
2. **PNG 已经压缩过**，所以 zip 用 `store`（不压缩）即可，体积基本等于原文件之和；不要为了“压得更小”引入 deflate 实现。

### 未在本机验证到的

`filename` 支持相对路径并自动建子目录、`DownloadItem.filename` 返回绝对路径——这两条是 [Chrome 文档](https://developer.chrome.com/docs/extensions/reference/api/downloads) 的既定行为，但本次测试环境里 Playwright 接管了下载，落盘路径被改写，未能真机确认。实现时应先用一次真实下载验证，再依赖它。

**文件布局**（`chrome.downloads.download()` 支持带子目录的相对路径，会自动建目录）：

```
# 单页
AnnoToAI/2026-12-03_1430/shot.png
AnnoToAI/2026-12-03_1430/changes.md
AnnoToAI/2026-12-03_1430/changes.json

# 多页（N 页）
AnnoToAI/2026-12-03_1430/shot-01-chunjie-2027.png
AnnoToAI/2026-12-03_1430/shot-02-example-com.png
AnnoToAI/2026-12-03_1430/changes.md      ← 一份，按「## 1. / ## 2.」分组
AnnoToAI/2026-12-03_1430/changes.json    ← 一份，pages[]
```

约定：

- **`shot.png` 不是拼接图**。全页拼接（3.3）已延后，截图永远只是一屏；多页就是多张单屏图。
- 图片序号必须与 Markdown 里的页面序号、JSON 的 `pages[i]` 对齐，否则 agent 会对错图。
- 多页共 **N + 2** 个文件，不是 N × 3：文本与 JSON 本身就是多页结构，不按页拆分。

## 11. 快捷键与退出

| 键 | 行为 |
|---|---|
| `Esc` | 有选中 → 取消选中；无选中 → 退出标注模式 |
| `Delete` / `Backspace` | 删除选中标注 |
| `Ctrl/Cmd+Z` | 撤销 |
| `Ctrl/Cmd+Shift+Z` | 重做 |
| `⌥⇧M` / `Alt+Shift+M` | 开关标注模式 |

退出时必须：移除 canvas / toolbar / 所有 window 监听器；恢复被临时改过的内联样式；不要动 `document.body.style.overflow`（会引起页面 reflow）。

## 11.1 工具栏与面板

工具栏从左到右排列：

```
[手柄] [点击 ▭ → ① T 尺子 撤销 重做]  |  [列表 4] [复制本页] [复制全部] [另存]  |  [设置] [ⓘ] [✕]
```

「点击」使用手指图标。点击时画布继续显示已有标注，网页按钮、链接和输入框照常响应。切换回标注工具即可继续编辑。

进入标注后默认使用「编号」。「编号」和「文字」均可点元素创建标注、点已有标注选中或拖动、双击编辑备注。新建编号标注时显示编号，编辑已有标注时沿用其原有样式。

复制本页、复制全部、另存和本页标注列表在工具栏上使用图标与操作提示，列表旁保留数量。另存形态在设置中选择。

设置可将工具栏停靠在页面顶部或底部。拖动手柄可自由摆放，位置跨页跨会话保存。悬停或聚焦工具栏按钮可查看操作提示。

### 实现约束（已定）

- **图标统一用 [lucide](https://lucide.dev)**（`lucide-react`），不自己画 SVG，不混用两套图标集。
- **界面组件用 [`ren2019/magpie-ui`](https://github.com/ren2019/magpie-ui)**（React 19，shadcn 风格）：Button、Badge、Separator、Checkbox、RadioGroup、Select、Typography 等直接用；面板外壳用它的语义色变量（`--background`、`--foreground`、`--border`、`--magpie-card-base`、`--magpie-shadow`），不自造配色。
- 原型阶段已按此实现并验收，见下方的窗口尺寸检查。
- **React 只包 UI 层**：工具栏与两个面板；画布、命中测试、截图、序列化仍是原生 TS。产物为单个 IIFE，gzip 预算 ≤ 130 KB（实测 108 KB，其中 magpie CSS 约 9 KB）。
- 依赖来源需注意：magpie-ui 目前**只提供 tarball**，未发布 npm。构建时要么 vendor 一份 `dist`，要么在 CI 里 `pnpm pack` 后安装；不要指向 git URL，避免构建不可复现。

### 面板分工

| 入口 | 面板 | 内容 | 生命周期 |
|---|---|---|---|
| **本页标注按钮** | 本页标注 | 编号、标签、× 删除、点行定位、清空本页 | 随页面变化，不持久 |
| **信息图标** | 关于 | 已安装版本、GitHub 源码、问题反馈 | 点击展开 |
| **☰** | 设置 | 裁剪到标注区、另存形态（散文件 / zip）、另存后复制路径、复制后动作 | 持久，存 `chrome.storage.local`，跨页跨会话 |

规则：

- 面板互斥，打开一个时关闭其他面板。
- 点面板外、按 `Esc`、切换变体都关闭；
- 角标数字 = 当前页草稿条数（`5.5`），跨页切换时跟着变；
- 设置改动**立即生效并落盘**，不需要“保存”按钮；
- 面板展开时临时遮挡页面，关闭即恢复；不做常驻遮挡（这是 A 方案相对 deck 的核心收益）。

## 12. 分阶段

阶段划分直接由 §0.1 的决策推出，顺序是“先闭环，再降成本，最后才补重活”。

### 阶段 1 — 闭环（P0）

目标：能对着一页说清“哪里不对”，并把它完整交给 agent。

- [ ] 1.3 / 1.4 权限与注入（`<all_urls>` 但无静态 `content_scripts`）
- [ ] 1.1 / 1.2 图标点击即切换、快捷键
- [ ] 2.1 / 2.2 元素拾取（hover 高亮 + 点击绑定）
- [ ] 2.3 / 2.4 / 2.5 / 2.6 selector、人类路径、textSnippet、rect
- [ ] 4.1 / 4.2 / 4.3 / 4.4 / 4.5 矩形、箭头、编号、文字、编号重排
- [ ] 3.1 / 3.2 视口截图 + 标注直接上屏；3.8 失败重试
- [ ] 6.1 / 6.2 / 6.3 / 6.5 Markdown、JSON、剪贴板（含手势时效写法）、另存为文件
- [ ] 5.1 / 5.2 / 5.4 URL、标题、滚动位置、时间戳

本阶段 = 21 项“必做” + 3 项“改形态”（1.3、1.4、2.3）。

验收标准：一次标注 → 粘贴进 AI → agent 能只凭输入定位到元素并理解改什么。

### 阶段 2 — 表达与稳健（P1）

降低人的表达成本，顺带把易失手的地方补上。

- [ ] 2.7 / 2.8 元素对标注 + 测量读数（规格见 §17）
- [ ] 4.6 / 4.8 / 4.9 选中移动删除、撤销重做、双击改标签
- [ ] 5.3 可选状态备注
- [ ] 5.5 每页标注草稿 + 6.12 复制全部（每页编号独立）
- [ ] 5.8 环境指纹 `env`
- [ ] 2.9 导出前按 selector 重取 rect
- [ ] 3.7 动态体积预算（长边 ≤ 2048 + 按面积给字节预算）
- [ ] 3.10 内存中止护栏（默认 100 MB）
- [ ] 1.5 上下文失效提示、1.10 badge 状态
- [ ] 6.4 两段式复制提示、6.11 复制后动作（默认 `none`）、6.13 另存并复制路径（依赖 `downloads`）
- [ ] 7.6 轻量标注列表（核对编号用）

### 之后

P0 与 P1 之外的延后项不再排期，统一见 [`ROADMAP.md`](ROADMAP.md)：全页导出（3.3 / 3.4 / 3.5 / 3.6 / 3.9）、缩放手柄（4.7）、圆/椭圆（4.10）、快捷键引导（1.8）。

每条都写了触发信号——**没出现那个信号就不启动**，避免为了“看起来完整”而提前做工。

**远期搁置**：§0.1 中标为“延后·远”的 22 项没有排期，触发条件见 [`ROADMAP.md`](ROADMAP.md) §5——不是永久拒绝，但也不主动做。

## 13. 验收清单

- [ ] 普通文章页：矩形 + 编号 + 复制 → 粘贴到 Claude，图片和文字都在
- [ ] React SPA：标注后切换路由，再切回，扩展不崩（标注可以不恢复）
- [ ] 有 sticky header：截图里 header 只出现一次（阶段 1 视口截图天然满足）
- [ ] 深色页面：文字标注可读
- [ ] 浏览器缩放 125%：标注位置与截图对齐
- [ ] `Esc` 退出后，页面点击/滚动/输入恢复正常
- [ ] 刷新后页面无残留 DOM
- [ ] `chrome://`、Web Store 页面点图标：静默失败，不报错
- [ ] manifest 采用 §4 的权限集，安装提示包含所有网站的访问权限，无静态注入
- [ ] 导出的 JSON 通过 schema 校验：`page` / `viewport` / `items[*].target` 字段齐全，`schema` 版本号存在
- [ ] JSON 与 Markdown 的条数与编号一一对应（删一条后编号连续，不跳号）
- [ ] `target.selector` 在导出时 `querySelectorAll(...).length === 1`，不唯一时回退到带 `nth-of-type` 的更长路径
- [ ] **宿主 CSS 回归**：在带 `[dir] button{background:none;border:0}` 的页面上，确认/取消按钮仍可见可点（见 §14）
- [ ] 复制剪贴板不被长截图拖垮：先构造 `ClipboardItem`（Promise 值）再等截图，5 秒内点击不会因手势过期失败
- [ ] `afterCopy` 为 `none` 时复制后不产生任何跳转；为 `scheme` 且系统无对应 App 时静默失败
- [ ] 跨页面：A 页标注后跳转 B 页，若会话激活则 B 页可直接标注，A 页草稿仍在
- [ ] 复制全部：条目数 = 各页草稿条数之和；编号在每页内从 ① 开始；文本含“其余页截图需逐页复制”提示
- [ ] 角标点开本页列表，☰ 点开设置；两者互斥，`Esc` 与点击外部均可关闭
- [ ] `dist/content.js` gzip ≤ 130 KB；构建超预算时 CI 失败
- [ ] 窗口尺寸检查：1600 / 1440 / 1280 / 1024 / 900 / 820 / 760 / 700 宽下，工具栏与面板保持在视口内，动作按钮均为图标
- [ ] 角标数字随页面草稿条数变化；设置项改动后刷新页面仍然保留
- [ ] 草稿去重：同一页重复编辑只保留最新一份，不产生重复页面
- [ ] 多页另存：文件数 = N + 2；`shot-0N` 序号与 Markdown「## N.」、JSON `pages[N-1]` 一一对应
- [ ] zip 形态：`unzip -t` 通过，条目数 = N + 2，解压后内容与散文件一致；PNG 无二次压缩损失
- [ ] 超长页面（预估像素内存 > 100 MB）：中止并给出可读错误，不产出半截图片、不崩标签页
- [ ] 导出图片长边 ≤ 2048，且字节数 < 2 MB（1440×900、DPR 2 的实测基准：2.75 MB → 1.76 MB）

## 14. 已知坑

| 坑 | 处理 |
|---|---|
| `activeTab` 在导航后失效 | 激活会话导航后用 §4 的 host 权限续注入 |
| `body { position: relative }` 导致画布偏移 | 画布挂 `document.documentElement`，不要挂 `body` |
| 重复注入 overlay.js | 启动时检查 `window.__annoToAI`，已存在则只发送 toggle |
| `captureVisibleTab` 限流 2 次/秒 | `MAX_CAPTURE` 时 650 ms 重试，最多 4 次 |
| 全文档 canvas 过大 | 高度 > 20,000 px 降级为视口模式 |
| 页面 z-index 很高 | 工具栏用 `2147483647`；仍被盖时只能接受（或改用 shadow DOM + top layer） |
| `elementFromPoint` 打到自己的 canvas | 取元素前临时 `pointer-events:none` |
| iframe / Shadow DOM 内元素选不到 | 第一版明确不支持；selector 只覆盖主文档 |
| `http://` 页面不是安全上下文 | 剪贴板 API 不可用；回退为下载 PNG + `execCommand('copy')` 文本 |
| `captureVisibleTab` 截图含标注，但也含页面动效 | 截图前等一帧；必要时先 `scrollTo` 到目标位置并等 200 ms |
| selector 在 SPA 重渲染后失效 | 同时导出 `textSnippet` 和人类路径，让 AI 有兜底 |
| **宿主页 CSS reset 影响扩展控件** | 验收页使用 `[dir] button{background:none;border:0}`。确认与取消按钮需保持可见、可点击，并支持键盘触发。扩展界面挂入 Shadow DOM。 |

## 16. 延伸：callout 元素拾取（DevTools 式高亮）

状态：0.0.1 已实现 §16.9 的最小版。元素拾取是阶段 1 的核心交互（§0.1 `2.1` / `2.2`）。§9 的 selector 生成规则不变；本节只改变“选中哪个元素”的交互，以及 callout 在页面上的视觉表达。

### 16.1 目标

把“在某个坐标点放一个编号”升级为“像 DevTools inspect 一样选元素”：

- 鼠标移动时高亮鼠标下的元素，并显示 `tag#id.class` 与尺寸；
- 单击把 callout 绑定到该元素的矩形，画外框 + 编号徽标；
- `Alt` + 单击保留旧行为：在点击点自由放置编号；
- 可选 `↑` / `↓` 在父级、子级之间切换（DevTools 手感）。

### 16.2 交互

| 操作 | 行为 |
|---|---|
| 移动鼠标 | 高亮元素，标签固定显示在元素上方/下方（不跟随鼠标） |
| 单击 | `commitElementCallout(el)`：记录 selector + 文档矩形，画外框与徽标，弹出 label 输入 |
| `Alt` + 单击 | 走 `placeCallout(x, y)`，自由点放置 |
| `↑` / `↓` | 可选：把当前元素切换到 `parentElement` / 指针下的子元素 |
| `Esc` | 先取消当前编辑或选中状态。其他工具退回「编号」，「编号」待命时退出标注模式 |
| 点在空白 / `body` / `html` | 自动降级为自由点放置 |

顶部提示条：`移动鼠标选择元素，点击确认；Alt+点击自由放置；Esc 取消`。

### 16.3 核心判断

1. **不需要新权限**，也不需要 `chrome.debugger`。DevTools 的 inspect 走 CDP（`DOM.getNodeForLocation` + `Overlay.highlightNode`），扩展拿不到；页面内用 `elementsFromPoint` 可以做到 90%。
2. **不需要新遮罩**。拾取复用画布的 `pointermove` / `pointerdown`；切到「点击」工具时，画布通过 `pointer-events:none` 将点击交给网页。
3. **高亮层独立于 canvas**。单独一个 `position:fixed` 的 div，避免被画进截图、避免触发 canvas 重绘。
4. **采样要节流，并做元素变更检测**。每帧最多一次 `elementsFromPoint`；元素没变就不写样式。
5. **关键控件要能在宿主页 CSS reset 下正常操作**。确认、取消和关闭控制需保留可见状态，并支持 `Enter` 和 `Space`。样式隔离与验收条件见 §14。

### 16.4 采样

```js
function sampleElement(clientX, clientY) {
  const stack = document.elementsFromPoint(clientX, clientY);
  return stack.find((el) =>
    el instanceof Element &&
    !el.closest('.sm-canvas, .sm-toolbar, .sm-pick-highlight') &&
    el !== document.documentElement &&
    el !== document.body &&
    el.getBoundingClientRect().width > 0
  ) || null;
}
```

`elementsFromPoint` 返回整条堆叠栈，能穿过 canvas 拿到页面元素。若某个浏览器只返回到遮罩层，退回现有做法：临时把 canvas 设为 `pointer-events:none` → `elementFromPoint` → 恢复。两种方式都只在 rAF 回调里调用。

### 16.5 高亮层

```css
.sm-pick-highlight {
  position: fixed;
  pointer-events: none;
  z-index: 2147483646; /* 低于工具栏 2147483647 */
  outline: 1px solid #fff;
  box-shadow: 0 0 0 2px #0052CC;
  background: rgba(0, 82, 204, 0.08);
  border-radius: 2px;
}
```

- rect 直接取 `getBoundingClientRect()`（视口坐标，与 `position:fixed` 对齐），用 `transform: translate(...)` + `width/height` 写入，避免触发布局。
- 标签徽标显示 `tag#id.class` + `width×height`，固定在元素上方；超出视口时翻到下方，再夹取到视口内。
- 监听 `document.addEventListener('scroll', onScroll, true)`（capture 才能捕获内部滚动容器）与 `resize`，rAF 重算；元素消失、`display:none`、尺寸为 0 时隐藏。
- 深色页面靠“白色 1px 外描边 + 蓝色 2px 阴影”保持可见，不要只用一个半透明色块。
- 这些视觉属性建议用内联样式（`el.style.outline = ...`）而不是 class：宿主页的高特异性 reset 会把 class 里的 `background` / `border` 清掉（见 §14）。

### 16.6 提交与数据模型

不要替换现有的 `x/y`（label 绘制、输入框定位还依赖它），而是新增 `target`：

```js
ann.target = {
  selector: '',        // buildSelector(el)
  selectorPath: '',    // buildSelectorPath(el)
  rect: { l, t, r, b },// 文档坐标 = getBoundingClientRect + scroll
  tag: 'button',
  classes: ['cta', 'primary'],
  textSnippet: ''      // innerText 压缩后前 60 字，selector 失效时的兜底
};
```

提交顺序：

1. `getBoundingClientRect()` → 加 `scrollX/scrollY` 转文档坐标；
2. 生成 `selector` / `selectorPath` / `textSnippet`；
3. 计算徽标锚点：默认 `rect.l - 22`、`rect.t - 22`；贴边时翻到元素内侧；
4. 把 `x/y` 设为徽标锚点，保证旧 label 逻辑可用；
5. 创建 label 输入框，锚到徽标旁边；
6. 只清掉 hover 高亮，不退出 callout 工具。

绘制时加分支：

```js
if (ann.target) drawElementCallout(ann); // 外框 + 徽标 + 可选引线
else drawCallout(ann);                   // 原来的点状 callout
```

`annotationBBox` 也要改：带 `target` 的 callout 取“徽标 bbox ∪ target.rect”，否则选中/移动/删除的命中区域会偏。

重新映射：存 `selector` 的同时保留静态 `rect`。滚动、resize、导出前尝试 `querySelector(selector)` 重取矩形；失败或匹配到多个时退回静态 `rect`，不要因为 DOM 变化把标注弄丢。

### 16.7 接入点（未来的 `overlay.js`）

| 位置 | 改动 |
|---|---|
| `state.picker` | `{ active, el, rect, raf }`；进入 callout 工具时 active=true |
| `onPointerMove` | 非绘制状态下，callout + picker 时采样并更新高亮；`Alt` 时隐藏高亮 |
| `onPointerDown` | callout 分支：有当前元素 → `commitElementCallout`；否则 `placeCallout` |
| `trySelectPress` | **拾取模式下绕过**，否则点在已有标注上会变成“选中标注”，选不到下面的元素 |
| `drawAnnotation` | `target` 存在时走 `drawElementCallout` |
| `annotationBBox` | 与 `target.rect` 求并集 |
| `exportMarkdown` | 可选追加 `Box: x,y,w,h`；`Element`/`Selector` 已有 |
| `overlay.css` | 新增 `.sm-pick-highlight`、`.sm-pick-label`，沿用 `sm-` 前缀 |

拾取模式激活时，拦截标注画布上的指针事件，避免同一次操作触发宿主页交互。

### 16.8 边界

- **iframe**：只能选到 `<iframe>` 本身；跨域内部不可达。MVP 标注外框并提示“iframe 内部不支持”。
- **Shadow DOM**：`elementsFromPoint` 返回 host；open shadow root 可深入，closed 不可达。MVP 选 host。
- **超大元素**：`html/body` 或覆盖视口 80% 以上的元素，降级为自由点，避免框住整页。
- **固定元素**：高亮用视口 rect，绑定后按 selector 重算；`position:fixed` 元素滚动时视口位置不变，静态 rect 反而正确，注意区分。
- **多行 inline 元素**：`getBoundingClientRect` 是并集框，会框到行间空白；完整版用 `getClientRects()` 画多个框。
- **宿主 capture 阶段监听**：页面在 document capture 阶段注册的 handler 仍会先于 canvas 收到事件，这是现有标注模式的边界，不是本次新增。
- **z-index 极高的页面元素**：可能盖过 canvas，导致 pointermove 收不到；属极端情况，不做额外处理。
- **页面 CSS 覆盖高亮层**：`.sm-pick-highlight` 的背景/描边同样可能被站点的 `[dir] div{background:none}` 之类 reset 吃掉，导致"鼠标移上去没有高亮"却找不到原因。高亮层的关键视觉属性直接用内联样式写，不走 class；标签徽标同理。

### 16.9 分两步

**最小版（推荐先做）**：hover 高亮 + 点击绑定 + 元素外框 callout + Alt 自由点。不做滚动跟踪、不做 ↑↓ 导航、不做多矩形。改动集中在三个 handler、一个绘制函数和一个 bbox 函数，约 150–250 行。

**完整版**：↑↓ 父/子导航、多矩形高亮、滚动与布局变化跟踪、元素面包屑、循环选择被遮挡的下层元素。

### 16.10 追加验收

- [ ] 高亮跟手、不闪烁；元素没变时不重复写样式
- [ ] 点击绑定的元素与高亮一致；100% / 125% 缩放下外框对齐
- [ ] `Alt` + 点击仍是自由点放置
- [ ] 在「编号」或「文字」双击已有标注的标签可编辑，编辑后编号样式按原标注保留
- [ ] 其他工具待命时按 `Esc` 先切回「编号」，再按一次退出标注模式
- [ ] 深色页面上高亮与标签可读
- [ ] 滚动后外框按 selector 重新对齐；元素被移除时保留静态框、不崩溃
- [ ] iframe 上只框 iframe，不报错
- [ ] 导出的 Markdown 含正确的 `Element` / `Selector` / `Text`

## 17. 元素对与测量（2.7 / 2.8）

状态：0.0.1 已实现。

### 17.1 要解决什么

单点标注只能表达“这个元素有问题”。但人工验收里最高频的抱怨是**两个元素之间**：间距不一致、没对齐、顺序不对、被遮住。这类问题用文字最说不清，也最容易在交给 agent 时失真。

所以引入第三种标注类型 `pair`：**点两个元素，记录它们的关系和量值**。

### 17.2 交互

工具栏的「关系」工具使用尺子图标，操作是两段点击：

```
① 点第一个元素  →  A 亮起、外框实线、徽标 "A"
   移动鼠标      →  实时显示 A 与鼠标下元素的间距/对齐（2.8 的读数层）
② 点第二个元素  →  生成一条编号标注，弹出备注输入框（可空）
```

规则：

| 事件 | 行为 |
|---|---|
| 点自己（A 再次被点） | 忽略，不取消 |
| 点空白处 | 取消 A，回到工具待命 |
| `Esc` | 先取消 A；A 已取消时退出工具 |
| 第二点落在与 A 重叠的元素上 | 允许，导出重叠尺寸而非间距 |
| 切换到其他工具 | 取消 A |

发现性靠工具提示：`关系：先点一个，再点另一个`。不做“按住 Alt”这类隐藏手势。

**实时读数只在“鼠标下的元素变了”时重算**：pointermove 里比对当前元素引用，未变则跳过；重算走 rAF，不做 `querySelector` 轮询。否则每帧两次 `getBoundingClientRect` 会让长页面掉帧。

### 17.3 量值定义

两个轴分开算，**间隙（gap）**指两矩形在某个轴上不重叠时最近边的距离：

```ts
// rect = { l, t, r, b } 文档坐标
function axisGap(a, b, axis: 'x' | 'y') {
  const [a1, a2] = axis === 'x' ? [a.l, a.r] : [a.t, a.b];
  const [b1, b2] = axis === 'x' ? [b.l, b.r] : [b.t, b.b];
  if (a2 <= b1) return b1 - a2;   // A 在左/上，间隙为正
  if (b2 <= a1) return a1 - b2;   // 反过来
  return null;                     // 该轴重叠
}
```

按结果分四种：

| 情况 | `axis` | 展示 |
|---|---|---|
| x 重叠、y 有间隙 | `vertical` | `垂直间距 24px` |
| y 重叠、x 有间隙 | `horizontal` | `水平间距 24px` |
| 两轴都有间隙 | `diagonal` | `水平 32px · 垂直 18px`，两个都写进 JSON；标签只排顺序，不丢信息 |
| 两轴都重叠 | `overlap` | `重叠 12×40px` |

**对齐**单独判定，容差 1px，最多报两条：

```ts
const align = [];
if (Math.abs(a.l - b.l) <= 1) align.push('left');
if (Math.abs(a.r - b.r) <= 1) align.push('right');
if (Math.abs(a.t - b.t) <= 1) align.push('top');
if (Math.abs(a.b - b.b) <= 1) align.push('bottom');
if (Math.abs((a.l + a.r) - (b.l + b.r)) <= 2) align.push('centerX');
if (Math.abs((a.t + a.b) - (b.t + b.b)) <= 2) align.push('centerY');
```

**尺寸差**只在同向差 ≥ 2px 时记录（`w: -12` 表示 B 比 A 窄 12px），默认不展示，只进 JSON。理由：默认展示太多数字会盖住页面，而 `agent` 需要时可以从 JSON 取。

数值保留 1 位小数，展示时四舍五入到整数并带 `px`。

### 17.4 画法

- A、B 都是实线外框，各自带徽标 `A` / `B`，不占编号；
- 编号徽标（①②③）单独挂在**两个元素的最近边中点之间**，与单点标注一致地递增；
- 间距用一条**双箭头虚线**连接最近的两个边，标签贴在中点旁；
- 重叠时改画半透明斜纹块覆盖交集，标签写 `重叠 W×H`；
- 对齐时在对应的两条边之间画一条短辅助线，标签写 `左对齐`；
- 标签优先放两元素之间，放不下时翻到外侧，并避开两个矩形本身（否则会盖住要看的边）；
- pair 标注同样画在标注 canvas 上，因此会进截图，和单点标注一致。

配色沿用标注红，不引入新颜色（`4.14` 的结论：颜色对下游没有信息量）。

### 17.5 数据模型

```ts
type Pair = {
  id: string;
  n: number;                     // 全局编号，与单点标注共用序列
  type: 'pair';
  a: Anchor;                     // { selector, path, text, rect, tag }
  b: Anchor;
  relation: {
    axis: 'vertical' | 'horizontal' | 'diagonal' | 'overlap';
    gap: { x: number | null; y: number | null };
    overlap: { w: number; h: number } | null;
    align: string[];
    sizeDelta: { w: number; h: number };
    computedAt: string;          // ISO 时间
    stale?: boolean;             // 导出时 selector 失效或不再唯一
  };
  note: string;                  // 5.3 的可选备注
};
```

`Anchor` 与单点标注的 `target` 同构（`selector` / `path` / `text` / `rect` / `tag`），复用 `2.3`–`2.6`。

**重算时机**：提交时算一次存下来；导出前按 `selector` 重新取两个元素，取到且**各自唯一**则重算并覆盖，取不到或不唯一就退回存储值，并在 JSON 里标 `stale: true`。

**编号**：`n` 与单点标注共用一条序列，删除任意一条后整体重排（`4.5` 的规则）。

### 17.6 导出格式

Markdown：

```md
② 这两块间距太大
   A: div.grid > div:nth-child(1)  （第一天 · 蛇口）
   B: div.grid > div:nth-child(2)  （第二天 · 珠海）
   关系: 垂直间距 24px；左对齐
```

JSON（`items[]` 里与单点标注并列）：

```json
{
  "n": 2,
  "type": "pair",
  "note": "这两块间距太大",
  "a": { "selector": "div.grid > div:nth-child(1)", "path": "div.grid > div", "text": "第一天 · 蛇口", "rect": {"x":32,"y":300,"w":250,"h":132} },
  "b": { "selector": "div.grid > div:nth-child(2)", "path": "div.grid > div", "text": "第二天 · 珠海", "rect": {"x":32,"y":456,"w":250,"h":132} },
  "relation": { "axis": "vertical", "gap": {"x": null, "y": 24 }, "overlap": null, "align": ["left"], "sizeDelta": {"w": 0, "h": 0}, "stale": false }
}
```

`axis` 用几何事实（两轴都有间隙就是 `diagonal`），不猜“用户想表达什么”。Markdown 只在 `stale: true` 时多写一行 `Stale: true`，正常情况下不出现。

### 17.7 边界

- **嵌套元素**：A 包含 B 时两轴都重叠，报 `overlap` = B 的矩形，并加一句 `包含关系`；
- **同尺寸重叠**（如 A 是 B 的外框）沿用同一规则，不做特判；
- **旋转 / 缩放元素**：`getBoundingClientRect` 给的是轴对齐包围盒，量值是“视觉间距”而非布局间距，可接受，但要在 JSON 里记 `bbox: true`；
- **`position:fixed`**：滚动后文档坐标漂移，导出时按 selector 重算即可；selector 失效则标 `stale`；
- **只支持两个元素**：需要表达“这三个对齐”时，建两条 pair。
- **不做自动推荐**：不猜测“你可能想比较旁边那个”，第二点必须用户给。

### 17.8 验收

- [ ] 点两个相邻卡片，导出 `axis=horizontal`、`gap.x` 与目测一致（误差 ≤1px）
- [ ] 垂直堆叠的两个元素，报 `vertical`，不高亮水平轴
- [ ] 完全重叠的元素，报 `overlap` 且尺寸正确
- [ ] 左边缘差 1px 时仍判为 `left`；差 3px 时不判
- [ ] A 被删掉后，pair 标注仍能导出（`stale: true`，保留存储的 rect）
- [ ] `Esc` 先取消 A；再按一次才退出工具
- [ ] 关系工具产出的标注和单点标注共用编号序列，删除后重排连续
- [ ] 实时读数在鼠标停留同一元素时不重复计算（连续移动 100 次，`getBoundingClientRect` 调用次数不随之线性增长）
