# AnnoToAI

> 就这儿，标给 AI 看。  
> Show AI exactly where.

AnnoToAI 是一款 Chromium 扩展。它把网页上的矩形、箭头、编号、文字和元素关系随视口截图交给 AI 编程助手。草稿、设置和采集的截图保存在浏览器中。

## 安装

1. 下载并解压 `AnnoToAI-0.0.1.zip`。 [GitHub Release](https://github.com/ren2019/AnnoToAI/releases/tag/v0.0.1)
2. 在 Chrome 或 Ego 打开 `chrome://extensions`。Edge 使用 `edge://extensions`。
3. 开启「开发者模式」，点击「加载已解压的扩展」，选择含有 `manifest.json` 的解压目录。使用源码构建时选择 `dist/`。
4. 在普通网页点击 AnnoToAI 图标进入标注。也可按 macOS 的 `⌥⇧M` 或其他系统的 `Alt+Shift+M`。

扩展通过浏览器图标或快捷键启动。访问所有网站的权限用于跨页续标注，下载权限用于另存和读取已保存路径。安装包附第三方许可文本。

## 交付标注

- 用「编号」拾取网页元素。按住 Alt 点击可放自由点。用「关系」先点 A，再点 B。
- 「复制本页」带当前页图文。「复制全部」带各页的说明和当前视口的一张图。
- 「另存」保存本页。要保存多页，逐页打开数量角标对应的列表，点「采集本页截图」，最后在列表中点「另存全部」。改过草稿的页面会出现在待补拍清单中。
- 在设置中选散文件或 ZIP，也可启用「另存后复制路径」。散文件复制目录路径，ZIP 复制文件路径。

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
