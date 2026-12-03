# AnnoToAI 本地测试记录

## 构建来源

- Node 固定为 `24.12.0`，pnpm 固定为 `10.31.0`。
- `vendor/magpie-ui-react-0.1.0.tgz` 从 Magpie 的 `02c21dc9da34f299dd16b757a93a5e9d7932e770` 构建。以 `sh scripts/pack-magpie.sh` 重建。打包文件和 `dist/Magpie-MIT.txt` 都含 MIT 许可文本。 [固定上游包定义](https://github.com/ren2019/magpie-ui/blob/02c21dc9da34f299dd16b757a93a5e9d7932e770/package.json)
- `pnpm build` 用生产环境构建单个注入 IIFE。gzip 超过 130,000 字节会使构建失败。用 `gzip -n -c dist/content.js | wc -c` 可独立复核。

## 实施取舍

- 激活状态按标签页保存，到浏览器会话结束为止。草稿按完整 URL 保存，包含 SPA 路由的查询和片段。每个 URL 只保留最新一份草稿。
- 多页另存使用在标注列表主动采集的截图。每个 URL 保留最近一次采集，直到补拍或清空该页草稿。草稿编辑、撤销和重做会生成新版本。待补拍清单会标明「尚未采集」或「草稿已更新」。
- 复制全部带当前页的一张图。多页另存用同一份快照写出各页 PNG、合并的 Markdown 和 JSON。ZIP 保存相同字节，条目文件名与 `pages[]` 顺序一致。
- 长文档会把画布切成视口大小。截图护栏对实际待分配或待解码的位图计算 100 MB 阈值。图片长边上限 2048，超过字节预算时最多缩放三次。
- 延后能力按 [路线图](../ROADMAP.md) 跟踪。裁剪随全页导出组延后。
- Chrome for Testing 159 将原定的 `⌘⇧M` 留给了浏览器，测试版改用 `⌥⇧M`。 [Chromium 快捷键优先级](https://developer.chrome.com/docs/extensions/reference/api/commands?hl=en)

## 导出契约

`annotoai/1` schema 位于 `src/shared/schema/annotoai-1.json`。矩形和箭头进截图。编号与关系共用一条从 ① 开始的序列。文字条目使用 `n: null`。自由点的 `target` 为 `null`。关系通过 `a`、`b` 和 `relation` 表达。多页 JSON 使用 `pages[]`，每页各有 `env` 和对应的 `image` 文件名。后续破坏性字段变更须增加 schema 版本。

## 验证方式

浏览器脚本使用独立配置和本地 HTTPS 页面。真实粘贴事件在本地接收页检查 `image/png`、`text/plain` 和绝对路径。系统快捷指令用测试监听器验证 URL 分发。目标 App 的系统授权和快捷指令实际运行由使用者在自己的配置中确认。

`ANNOTOAI_NATIVE=1` 使用 macOS 辅助功能驱动「加载已解压的扩展」、实际浏览器图标和快捷键。随后在同一配置中以无窗口模式重启，从已保存的扩展注册运行回归。省略该变量时，使用 Chromium 的 `--load-extension` 运行回归。两种方式都读实际落盘文件。可选的 `ANNOTOAI_RECORD=1` 使用 FFmpeg 录制单页流程。
