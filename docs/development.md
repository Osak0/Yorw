# 开发、验证与候选构建

[当前状态](../PLAN.md) · [阶段计划](history/PLAN_v1_0_0.md) · [架构](architecture.md) · [历次专项复验](history/reproduction.md)

## 环境与启动

Windows x64，Node 24，pnpm 11.25.0，Python 3.12 和 uv。依赖以 `pnpm-lock.yaml` 与 `services/api/uv.lock` 为准。

```powershell
$env:UV_CACHE_DIR = "$PWD/.cache/uv"
pnpm install --frozen-lockfile
uv sync --project services/api --locked
pnpm dev
```

用独立 profile、独立工作区和自编夹具进行验证。构建、测试与生成报告分别位于忽略目录 `apps/desktop/out`、`.cache`、`services/api/dist` 和 `release`。真实资料与凭据留在用户工作区和系统安全存储。

## 阶段八验证与构建

在仓库根目录运行：

```powershell
$runId = [guid]::NewGuid().ToString('N').Substring(0, 8)
pnpm.cmd typecheck
pnpm.cmd test
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/build-backend.ps1
services/api/.venv/Scripts/python.exe -m pytest services/api/tests -q "--basetemp=.cache/api-$runId"
pnpm.cmd build
pnpm.cmd --filter @yorw/desktop exec electron-builder --win nsis --x64 "--config.directories.output=../../release/candidate-$runId"
```

先构建冻结后端，完整测试才能覆盖打包服务。若沙箱禁止 Windows 硬链接、回环监听或子进程，保持原断言并在允许这些操作的隔离测试目录复验。

从本次候选的 `win-unpacked/Yorw.exe` 启动窗口专项。每组使用新的绝对报告目录，先用 `scripts/make-mvp-fixtures.py` 生成自编 PDF，恢复专项沿用原目录。基础参数为 `--yorw-smoke --reader-smoke --report-dir=<绝对目录>`。

| 场景 | 追加参数 |
| --- | --- |
| 模型、多轮工具闭环和 House | `--model-profiles-smoke --model-gateway-smoke` |
| 本文问答、Garden 延续、重启回看来源 | `--model-profiles-smoke --document-research-smoke`，另启 `--document-research-resume-smoke` |
| 多篇材料、生成方案和部分采纳 | `--model-profiles-smoke --selection-smoke --garden-ui-smoke` |
| 会话 MCP、预算和重启恢复 | `--model-profiles-smoke --mcp-composer-smoke`，另启 `--mcp-preferences-resume-smoke` |
| 整理及资料采纳 | `--metadata-review-smoke` 或 `--enrichment-smoke` |
| 研究对话和记忆维护 | `--research-smoke`，详见[研究记忆专项](history/reproduction.md#7k-house-研究记忆管理回归) |

在独立 Windows 环境核对安装、离线启动、重复启停和卸载保留数据。用自编材料演示 Storage 检索、Garden 多选、MCP 取证、按配置授权联网、部分采纳、成果导航、记忆纠正及重启恢复。多配置服务的真实模型验证需使用获准的隔离配置。

## 如何解读结果

分别记录源码/冻结 API、Electron 实窗、本机安装、独立 Windows 安装和真实模型结果。受限 PATH 检验应用自带运行时。独立 Windows 需要另一干净环境。模拟模型覆盖协议及状态流，回答质量用标注来源的自编样本核对。

每份候选记录 Git 基线、未提交源码的指纹、依赖锁、环境和制品 SHA-256。在正式发布提交上重新构建并比对内容。提交、推送、合并、打标签和发布分别授权。历史验证与失败现场见[开发记录](history/README.md)。
