# 知栖 Yorw v1.0.0

Yorw 是面向 Windows x64 的个人科研阅读与知识工作区。在 **Storage** 读文献、查原文，在 **Garden** 比较材料、整理专题，在 **House** 配置模型、工具和研究记忆。

[作品介绍](docs/作品介绍.docx) · [技术文档](docs/技术文档.docx) · [使用指南](docs/user-guide.md) · [版本说明](docs/releases/v1.0.0.md)

## 复现性声明

国赛版本为 **v1.0.0**。先用参赛安装包复现一次“找原文、记下结论、重启核对”的操作。10 分钟是拿到安装包后在 Windows x64 上的目标用时，独立干净系统尚未完成计时验收。下载、源码构建和配置外部服务另计。下文提供源码复跑和可重复的模拟模型测试，两者都能独立于个人资料库进行。

本地保存原件、笔记、会话和修订。离线体验无需 API Key、GPU、Docker、Node 或 Python。AI 回答依赖所选模型，可复核的是材料范围、引用和采纳结果，模型措辞和耗时可能变化。调用外部模型时，相关文本会发送到配置的服务。

## 10 分钟极速复现指南

### 第 0–3 分钟　核对并安装

从参赛材料取得 `Yorw-Setup-1.0.0-x64.exe`。安装器未签名，请确认文件来自可信的参赛材料。在安装器所在目录打开 PowerShell，校验一致后再运行。若电脑已有 Yorw 资料，请先退出旧程序并备份整个工作区，或用独立 Windows 用户测试。

```powershell
$setup = '.\Yorw-Setup-1.0.0-x64.exe'
$expected = '48f12ea5f0d3fc6aa79e662ec1a6c6ed32596d835fe22d7c3f377c83f1716956'
if ((Get-FileHash -LiteralPath $setup -Algorithm SHA256).Hash -ne $expected) { throw '安装包校验失败' }
& $setup
```

按向导选择目录，安装完成后从开始菜单打开 Yorw。若收到的是完整的 `win-unpacked` 文件夹，请保留全部目录结构，直接运行其中的 `Yorw.exe`。

### 第 3–6 分钟　导入一份可核对的材料

在 PowerShell 中创建自编样本。命令最后一行会打印文件路径。

```powershell
$sample = Join-Path $env:TEMP ("Yorw-" + [guid]::NewGuid() + ".txt")
@'
Study A
The BlueCedar group recalled 7 of 10 items after 24 hours.
The experiment did not measure recall after 30 days.
'@ | Set-Content -LiteralPath $sample -Encoding utf8
$sample
```

在 Storage 点击“导入文献”，选择刚生成的文件。等待解析完成，打开文献，在“检索”中输入 `BlueCedar`。保持文字匹配，打开命中项，核对原文中的 **7 of 10** 和 **24 hours**。TXT 按正文位置定位，验证页码可另用有文字层的 PDF。

### 第 6–10 分钟　保存并验证

在本文笔记中写下“24 小时后回忆出 7 项，未测量 30 天结果”，保存后退出应用。重新打开同一文献，核对笔记与原件。能再次找到原文且笔记内容一致，即完成离线复现。若无结果，先检查解析状态、当前文献及英文拼写。扫描 PDF 可改用上面的 TXT。

**可选 AI 对照。** 在 House → 研究助理模型填写服务地址、模型名和密钥，完成连接及工具能力检测并选为研究对话默认模型。回到本文问答，关闭会话外部检索，提问“仅依据本文，24 小时和 30 天后的回忆率各是多少？请给出处。”核对 70% 的分母和时间点，点击引用返回原文。若模型把 30 天结果写成 0%，应记为失败。没有密钥也可运行下方模拟测试。

## 从源码重现完整项目

使用参赛源码根目录，须同时包含 `package.json`、`apps/desktop`、`services/api` 和两份锁文件。公开仓库的默认分支可能与参赛快照不同。请按下文核对源码包。

| 环境 | 本次构建使用的版本 | 安装与检查 |
| --- | --- | --- |
| Windows x64 和 PowerShell | Windows NT 10.0.26300 | 使用本地可写目录，允许子进程和回环通信 |
| Node.js | 24.14.0 | 安装 Node 24 x64，将 node 和 npm 加入 PATH |
| pnpm | 11.25.0 | `npm.cmd install --global pnpm@11.25.0` |
| Python | 3.12.10 | 安装 Python 3.12 x64 和 Windows Python Launcher |
| uv | 0.11.3 | `py -3.12 -m pip install --user uv==0.11.3`，将用户 Scripts 目录加入 PATH |

重新打开 PowerShell，在仓库根目录执行。首次同步需要访问 npm、Electron 二进制下载源和 Python 包索引。正常启动会打开桌面窗口并自动拉起 Python 服务，无需手动指定端口。开发模式使用独立的 Yorw-development 配置目录。

```powershell
node --version
pnpm.cmd --version
py -3.12 --version
uv --version
$env:UV_CACHE_DIR = "$PWD/.cache/uv"
pnpm.cmd install --frozen-lockfile
uv sync --project services/api --locked --python 3.12
pnpm.cmd dev
```

**环境变量模板**见 [`.env.example`](.env.example)。Yorw 不自动读取 .env。上述缓存变量仅影响 uv，可省略。模型凭据通过 House 配置，勿写入仓库。语义检索需在 House → 检索中单独配置并授权 Embedding，授权后可能发送范围内的正文分段。Exa 与 Crossref 按服务和会话设置使用。离线复验请关闭外部服务。

### 依赖清单

| 用途 | 直接依赖与锁定依据 |
| --- | --- |
| 桌面、阅读与编辑 | Electron、React、React DOM、Lucide React、PDF.js、CodeMirror 及 Markdown、State、View 模块、React Markdown、remark-gfm、remark-math、rehype-katex、KaTeX |
| 编译和测试 | TypeScript、Node 与 React 类型包、Vite、electron-vite、electron-builder、Vitest。完整版本见 [桌面清单](apps/desktop/package.json) 和 [pnpm 锁文件](pnpm-lock.yaml) |
| 本地 API | FastAPI、Uvicorn、Pydantic、python-multipart、pypdf、NumPy、MCP。SQLite 随 Python 提供 |
| 后端测试与冻结 | pytest、PyInstaller。版本范围见 [pyproject.toml](services/api/pyproject.toml)，精确版本见 [uv.lock](services/api/uv.lock) |
| 可选组件 | Docling、OCR 和 LibreOffice 由用户按需安装，旧 DOC 转换需要 LibreOffice。基础 PDF、DOCX、Markdown 和 TXT 导入无需安装这些组件 |

### 验证与构建

先退出开发窗口。在仓库根目录运行下列命令。专项测试使用自编材料与本地模型夹具，不调用个人模型。预期类型检查无错误，测试无失败，文献会话能在追加材料后恢复默认范围，预览在采纳前不写入正式专题。

```powershell
pnpm.cmd typecheck
pnpm.cmd test
$run = ".cache/repro-" + [guid]::NewGuid()
services/api/.venv/Scripts/python.exe -m pytest services/api/tests/test_document_research.py services/api/tests/test_model_gateway.py services/api/tests/test_selection.py -q "--basetemp=$run"
```

需要复跑全量测试时，先构建冻结后端。每次为 pytest 指定全新目录，避免覆盖已有验证记录。

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/build-backend.ps1
$full = ".cache/full-" + [guid]::NewGuid()
services/api/.venv/Scripts/python.exe -m pytest services/api/tests -q "--basetemp=$full"
pnpm.cmd build
```

在分发目录执行 `Get-FileHash -LiteralPath .\Yorw-1.0.0-source-candidate.zip -Algorithm SHA256`，与同目录 `SHA256SUMS.txt` 中对应文件的值核对。解压后进入 `Yorw-1.0.0`，可按 `SOURCE-FILES.json` 逐项核对文件。构建身份、窗口测试和验证限制见[验收记录](docs/history/v1.0.0-release-preparation.md)。

## 进一步阅读

[当前状态](PLAN.md) · [开发与打包](docs/development.md) · [架构](docs/architecture.md) · [研究助理](docs/agent/README.md) · [开发约束](AGENTS.md) · [历史索引](docs/history/README.md) · [源码仓库](https://github.com/Osak0/Yorw)
