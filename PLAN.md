# Yorw 当前状态与下一步

**v1.0.0 已确定为国赛最终参赛版本。参赛版本确认与远端发布分别处理。**

## 参赛基线

- 分支 `codex/yorw-v1.0.0`。基线提交 `9bc24ac`，候选来自包含已有暂存改动和阶段八准备工作的本地树。
- 桌面与后端包版本均为 1.0.0。SQLite schema 40。分发和升级说明见 [1.0.0 发布说明](docs/releases/v1.0.0.md)。
- 本机候选位于 `release/v1.0.0-candidate-20261220-r2/`，包含 Windows x64 安装器、源码快照、构建身份与 SHA-256 清单。
- 7A–7L 及后续修订的范围与验证记录已归档。[分阶段记录](docs/history/v1.0.0.md) · [7L 后修订](docs/history/post-7l/README.md)

## 阶段八验证

后端 594 项、桌面 149 项均通过，最终候选的七组实窗和三组重启复验通过。详情见[阶段八记录](docs/history/v1.0.0-release-preparation.md)。

## 参赛交付与后续验证

参赛复现以 [README](README.md) 为准。源码 ZIP 已包含国赛版[作品介绍](docs/作品介绍.docx)、[技术文档](docs/技术文档.docx)、配图及复现指南。分发目录中的 SHA256SUMS.txt 用于核对制品，SOURCE-FILES.json 用于核对源码文件。独立 Windows 安装、升级和卸载仍待验证。提交、合并、标签与远端发布分别授权。
