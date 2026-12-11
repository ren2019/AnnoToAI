# <img src="assets/icons/light/idle-48.png" width="36" alt=""> AnnoToAI

> 就这儿，标给 AI 看。  
> Show AI exactly where.

直接在网页上圈画、量间距、写评论。在标注清单复制文字，或将评论与截图一起导出。

Mark up a live webpage, measure spacing, and add comments. Use the annotation list to copy text or export it with screenshots.

AnnoToAI 是一款 Chromium 扩展。草稿和设置保存在浏览器中，截图在导出时采集。

## 安装

1. 下载并解压 `AnnoToAI-0.1.0.zip`。 [GitHub Release](https://github.com/ren2019/AnnoToAI/releases/tag/v0.1.0)
2. 在 Chrome 或 Ego 打开 `chrome://extensions`。Edge 使用 `edge://extensions`。
3. 开启「开发者模式」，点击「加载已解压的扩展」，选择含有 `manifest.json` 的解压目录。使用源码构建时选择 `dist/`。
4. 在普通网页点击 AnnoToAI 图标进入标注。也可按 macOS 的 `⌥⇧M` 或其他系统的 `Alt+Shift+M`。

扩展通过浏览器图标或快捷键启动。访问所有网站的权限用于跨页续标注，下载权限用于另存和读取已保存路径。安装包附第三方许可文本。

工具栏图标会跟随浏览器的浅色或深色模式。扩展从普通网页读取浏览器外观。只打开浏览器内部页面时，浏览器单独指定的外观会在打开普通网页后同步。开启标注后，图标边框会变成与光标相同的颜色。有标注时右下角显示当前页的数量，十条及以上显示为 `9+`。

页面内工具栏的「设置」底部显示当前版本。展开「关于 AnnoToAI」可查看简介、GitHub 源码和反馈入口。右键浏览器扩展图标后选「选项」，也能查看当前版本、GitHub 源码和反馈入口。

界面、提示与导出的 Markdown 跟随浏览器界面语言，支持简体中文、繁体中文和英文，其他语言使用英文。

## 交付标注

- 用「编号」或「文字」点击网页元素可新建标注，按住 Alt 点击可自由放置。「编号」会在图上加编号。两种工具都能单击已有标注打开侧栏并定位到该条，拖动可移动，双击可编辑评论。评论框在标注旁打开。Enter 换行，点击「确认」保存，点击「历史」可复用已有评论。用尺子依次点击两个元素可测量间距和对齐。
- 点工具栏上带条数的列表按钮打开标注清单。本页默认展开并选中。点一条标注可定位，编辑和删除有各自的按钮。展开其他页面可看评论，点「打开页面」可回到原网页。
- 勾选需要交付的页面。「复制文字」可包含已关闭网页的草稿。「导出图文」逐页采集当前视口，所选网页需已打开。遇到页面问题时，按提示打开原网页或取消勾选后重试。
- 在设置中选择「默认标注工具」，可用「编号」「点击」或「文字」启动新会话。页面导航时沿用当前工具。
- 在设置中选散文件或 ZIP，也可启用「另存后复制路径」。散文件复制目录路径，ZIP 复制文件路径。
- 用标题栏移动标注清单，用底部边角调整宽高。清单默认宽 232 CSS px、高为视口的 80%，调整后跨页保留。在设置中可恢复默认布局。
- 点击工具栏左端的收起按钮，再点击红色 AnnoToAI 便签可展开。设置可将工具栏停靠在页面顶部或底部，也可拖动手柄自由摆放。
- 设置和清单共用侧栏。关闭设置会回到刚才打开的清单，保留勾选、展开项和滚动位置。设置中的标注颜色适用于全部页面的现有标注、新标注和导出截图。

## 构建与验证

使用 Node `24.12.0` 和 pnpm `10.31.0`。浏览器脚本使用 OpenSSL 和 unzip。构建从仓库中的固定 Magpie tarball 安装依赖，构建命令检查注入脚本的 gzip 体积。

```sh
corepack pnpm install --frozen-lockfile
corepack pnpm build
corepack pnpm test
corepack pnpm exec playwright install chromium
corepack pnpm verify:browser
```

macOS 上用下列命令复跑真实「加载已解压的扩展」、图标与快捷键检查。测试启动临时 Chrome for Testing 配置文件。系统目录选择和浏览器工具栏操作需要运行环境的辅助功能授权。保留 `ANNOTOAI_EVIDENCE` 目录即可查看验证结果、下载文件和截图。

```sh
ANNOTOAI_NATIVE=1 ANNOTOAI_EVIDENCE=.audit/browser corepack pnpm verify:browser
```

构建验收、验证边界和截图留存见 [本地测试记录](docs/local-test.md)。规格与延期能力见 [蓝图](blueprint.md) 和 [路线图](ROADMAP.md)。

Inspired by Markup.
