# 分阶段复验命令

本页保留阶段八以前的专项命令和当时的夹具约定。当前发布候选验证见[开发指南](../development.md)。

## 当前文献管理专项回归

先执行类型检查及前端构建；涉及后端改动时重建冻结后端。用 `make-mvp-fixtures.py` 创建新样例目录，再将所需 `fixture.pdf` 放到新的隔离报告目录（不使用用户工作区）。以下每项单独使用新的隔离报告目录，不能同时启用多个专项标志：

```powershell
apps/desktop/node_modules/.bin/electron.cmd apps/desktop/out/main/index.js --yorw-smoke --reader-smoke --document-management-smoke --report-dir=<新绝对目录>
apps/desktop/node_modules/.bin/electron.cmd apps/desktop/out/main/index.js --yorw-smoke --reader-smoke --metadata-review-smoke --report-dir=<另一新绝对目录>
apps/desktop/node_modules/.bin/electron.cmd apps/desktop/out/main/index.js --yorw-smoke --reader-smoke --history-layout-smoke --report-dir=<另一新绝对目录>
```

报告目录需预先放入自编写 `fixture.pdf`；这里的“新目录”指未有旧报告／运行数据的独立目录。启动读取样例后会在其中创建隔离 profile；不得用 `.cache` 旧验证目录复跑覆盖证据。

| 标志 | 输出与主要覆盖 |
| --- | --- |
| `--document-management-smoke` | `document-management-smoke.json`、`management-1024/1280/1440.png`：六入口、稳定位置、解析二级项、草稿切换、关闭保护与保存、renderer 重载恢复、取消／确认删除后标签清理。该流程会删除隔离测试文献，跳过末尾要求文献仍存在的通用截图循环。 |
| `--metadata-review-smoke` | `metadata-review-smoke.json`、`metadata-selection.png` 与三宽度底部截图：五个元数据字段与独立关系方案入口、缺少信息、元数据无勾选框、逐栏及全部添加／替换、取消确认、空建议跳过、首次生成一次、重新进入复用、历史隐藏／恢复和长页底部。 |
| `--history-layout-smoke` | `history-layout-smoke.json` 与三宽度截图：阅读侧栏无历史、独立检索左栏／固定搜索／右结果、历史只读、空 Enter 清空但保留历史、问答顶栏搜索顺序、正文搜索和定位高亮消退。 |

全部使用自编写 PDF、本地 loopback SSE 模型夹具；不验证真实服务质量。完整端到端重启／旧库升级与安装器验收不能由专项窗口替代。后端 `test_enrichment.py` 覆盖结构化请求、有限修正、原子采纳、关系冲突／回滚及候选校验；当前已运行成绩和失败事实只记在[开发历史](v0.4.0.md)。

连续阅读专项：同样的隔离启动参数加 `--continuous-reading-smoke`，报告目录需放置自编写至少 10 页 `fixture.pdf`（可将生成器的两页样例重复组合）。输出 `continuous-reading-smoke.json` 和 `continuous-reading-1024/1280/1440.png`，覆盖连续页交界、滚动同步页码、末页保存、上一页／直接跳页、侧栏开关、离屏画布释放与阅读高度。通用阅读探针按当前物理页查找画布，不依赖第一页始终挂载；不得使用真实用户资料运行烟测。

旧问答的截断与 History.md 由 `test_chat_history.py`、`test_completion_stream.py` 回归。历史 `--chat-memory-smoke` 基于旧问答入口及 SSE 夹具。当前 Storage 问答窗口使用 [7I 文献会话回归](#7i-文献会话回归)。新增迁移后先重建冻结后端，schema 版本见 PLAN。

阅读导航专项：构建后使用 `--yorw-smoke --reader-smoke --reader-navigation-smoke --report-dir=<新绝对目录>`。目录预放至少 10 页自编写 fixture.pdf，英文依据置于页底并包含指向第 9 页的内置目录。输出 reader-navigation-smoke.json 和三宽度截图；验证段落可见、滚走不回跳、再次显式定位、外部点击清除、单页／连续、缩略图、目录和专注阅读／Esc。仅本地关键词检索，不调用模型。

阶段一模型专项：构建后运行 `--yorw-smoke --reader-smoke --model-profiles-smoke --report-dir=<新绝对目录>`，使用隔离工作区和本地自编写 SSE 服务，无需 PDF。输出 model-profiles-smoke.json、models-1024/1280/1440.png，核验加密存储、聊天、三轮工具闭环及设置页。真实请求仅在明确授权后追加 main 专用 --live-config=<只含地址和模型的JSON>、--live-key-file=<已有加密密钥文件>；密钥不在命令行或报告中明文出现，不自动读取用户论文。工具／配置专项为 test_model_profiles.py、test_tool_protocol.py；schema 25，完整回归先重建冻结服务。供应商工具协议依据 DeepSeek 官方 https://api-docs.deepseek.com/guides/tool_calls/ 与通用兼容协议；厂商能力仍须实际检测，不凭预设断言已实测。

阶段一已完成真实 DeepSeek deepseek-flash 的聊天与三轮工具闭环；Kimi／GLM／Qwen 仍需账号实测。若使用已有密文做独立隔离 profile 验证，需授权使用该密钥并同时提供其加密上下文；完成后清除隔离密钥副本和复制的 Local State，报告只保留脱敏诊断。

阶段二专项：构建后 `--yorw-smoke --reader-smoke --research-smoke --report-dir=<新绝对目录>`，目录预放自编写 fixture.pdf。输出 research-smoke.json 与 research-1024/1280/1440.png；本地 SSE 验证工具检测、Garden 空输入不创建会话、发送／检索读取／引用高亮、回答完成后出现的目录卡片定位 Storage 目录、文献卡片打开阅读器、手动恢复、关闭重开不重发。test_research.py 覆盖范围、幂等、归档删除、互斥、中文来源及事务读取；test_research_service.py 覆盖源码／冻结 HTTP 与重启无自动调用；test_reply_navigation.py 覆盖每次请求的结构概览、目录／专题范围过滤、卡片只取回答正文提到的对象且按出现顺序、运行中不显示卡片、文件名／路径／阅读笔记解析、伪造 ID 忽略、旧能力自述与实时结构、重复成功调用回放摘要、第三次重复终止、read_document 的 handle 与引用、证据结果压缩后保留引用编号、四篇文献加笔记预览在 10 轮与预算内完成、长目录任务的旧工具输出压缩及 token 预算。当前 schema 31，完整 pytest 前先重建冻结后端；不得自动用真实用户论文／密钥替代隔离夹具。

阶段三专项：`test_research_memory.py` 验证事务账本、来源／范围依赖、遗忘与重新引入、用户指引版本、预算、日限额／冷却、后台与前台并发、26→27 备份升级，以及 7K 的派生状态、文献与关键词过滤、排除记录和召回隔离；`test_research_memory_service.py` 使用本地 SSE 对源码／冻结服务验证模型摘要、遗忘、Markdown 导出、暂停重启和视图筛选校验。完整测试前重新 build:backend；PowerShell 执行策略受限时仅用上文进程级 Bypass。

现有 `--research-smoke` 同时覆盖记忆入口、指引保存、内联纠正、遗忘、活动、暂停与导出（research-memory-smoke.json、research-memory-1024／1440.png），并追加 House 独立管理、两处同步、冲突保留草稿与重载、排除管理、修正召回与遗忘隔离（见 [7K 回归](#7k-house-研究记忆管理回归)）。仍须预放自编写 fixture.pdf、使用新的 report-dir 隔离工作区与密钥；不读取真实数据，不把夹具成绩当成研究摘要质量。当前最终证据与失败复跑记录见 history/v1.0.0.md。


阶段四验证：test_notebooks.py 覆盖 27→28 备份迁移、空专题／旧草稿区分、重复启动、失败回滚、原始归属范围矩阵、共享去重、删除迁移和历史连续；test_notebook_ai.py 覆盖两类笔记优化的预览／人工采纳及旧版本保护；test_notebooks_service.py 对源码和冻结服务验 HTTP、范围和重启。

窗口验收使用新的绝对 report-dir：`--yorw-smoke --reader-smoke --notebooks-smoke --report-dir=<新目录>`，自生成本地 TXT／笔记与 SSE，不需要用户数据。成功后在同一目录以 `--notebooks-resume-smoke` 重启，核对笔记 ID、编辑器、阅读版本和不重发模型任务。输出 notebooks-smoke.json、notebooks-resume.json、三种宽度笔记截图、概览与文献笔记截图。早期窗口报告保留以记录选择器和异步保护修正，不冒充最终通过证据。最终命令与成绩见 history/v0.4.0.md。

### 阶段五验证入口

`test_collaboration.py` 覆盖 A01–A06 的来源失效、依赖取消、整组冲突、后续编辑及新增引用阻止撤回、纠正／遗忘／范围／会话失效，并验证事务注入失败无半成品、请求幂等、来源规范化与引用重排、两类笔记修订、候选正文命中与语义缓存开关、28→29 备份升级。`test_collaboration_service.py` 对源码与冻结服务验证真实 HTTP、重启、方案与决定持久化及撤回。

构建后使用全新的绝对目录执行 `--yorw-smoke --reader-smoke --collaboration-smoke --report-dir=<新目录>`；自生成文献和本地 SSE，无须预放论文或真实密钥。报告 `collaboration-smoke.json` 覆盖研究工具只预览、依赖取消、独立项采纳、普通关系不扩大范围、整组撤回及人工补写保护，并从文献整理入口生成新专题与文献关联。1024／1280／1440 截图验证布局。随后在相同目录以 `--collaboration-resume-smoke` 重启，输出 `collaboration-resume.json`，核对任务、决定、笔记、文献关联与不自动续发任务。

最终成绩、源码指纹及失败复跑记录见 [开发历史](v0.4.0.md)。仅本地夹具验证协议、事务与界面，不代表真实论文研究质量；安装器、独立干净 Windows 和发布另行验收。

### 阶段六综合回归

先按上文重建冻结后端，再运行完整 pytest、桌面测试、类型检查及前端构建。新增 `test_research_journey_service.py` 对源码和冻结后端执行同一跨专题 HTTP 闭环：自编写文献／共享笔记、显式选择与排除分支、检索读取原文、工具生成方案、纠正实验状态使旧方案失效、进程重启后继续原会话、纠正进入下一轮输入、部分采纳和幂等重试、人工补写阻止撤回、删除会话后正式成果保留、再次重启不自动调用模型。

```powershell
services/api/.venv/Scripts/python.exe -m pytest services/api/tests/test_research_journey_service.py -q --basetemp=.cache/<新综合测试目录>
```

窗口复核分别使用全新的绝对 report-dir，复用本页已维护的 `--research-smoke`、`--notebooks-smoke`／`--notebooks-resume-smoke`、`--collaboration-smoke`／`--collaboration-resume-smoke`，以及文献管理、元数据、历史布局专项。只有配对的 resume 在同一目录重启，其余专项不得共用 profile。研究与文献管理专项需放置 `make-mvp-fixtures.py` 新生成的 fixture.pdf；笔记／协作专项自行生成资料。报告与截图保留本轮证据，1024／1280／1440 布局分别检查。

源码／冻结 HTTP 闭环、原生窗口与真实厂商检测分别记录。真实检测沿用 `--model-profiles-smoke` 的受控入口和明确的凭据授权；没有账号、额度或授权时记“本轮未实测”，不伪造通过。真实普通聊天与工具检测只能证明该端点／模型的小样本能力，不能据此断言研究质量或其他厂商均可用。用户后续全面测试、安装器、独立干净 Windows 与发布验收分开记录。

### 整改 R1 验证入口

R1 为后端统一读取合同、Storage 目录与目录依赖，不新增窗口烟测；跨阶段界面联动按 R3／R6 验收。涉及后端改动时先重建冻结后端，再运行完整回归：

```powershell
pnpm build:backend
services/api/.venv/Scripts/python.exe -m pytest services/api/tests -q --basetemp=.cache/<新测试目录>
```

专项文件 `test_research_catalog.py` 共 24 项，覆盖：工具 schema、校验器与执行器同源及 `result_type` 注入；自编写“新生杯”目录四份文件；同名目录／文件按完整路径消歧；超过 50 项分页与 `has_more`／`last_page`；未解析、`partial`、`unsupported` 与 `failed` 的正文状态；空目录与专题范围为空；目录与专题为不同对象；专题会话的祖先路径、范围外父专题隐藏与范围隔离；文献／专题详情及隐藏关联／笔记过滤；专题材料阅读笔记；当前会话方案列表、实时 stale、采纳／撤回状态与目录依赖；指定材料、成员变化、改名和仅路径变化；搜索分页与超限页大小拒绝；以及脚本模型经研究循环列出四份文件并生成带目录依赖的预览。全部使用临时工作区和直接构造的自编写记录，不读取用户数据库。

R1 完成时的本地成绩为完整后端 **397 passed**、桌面 **93 passed**，类型检查、前端构建和冻结后端重建通过；这些成绩只对应 R1 实现，不代表 R2–R6 已解决。


### 整改 R2 验证入口

R2 追加迁移 030（schema 30），涉及后端改动时先重建冻结后端，再运行完整回归。专项：

```powershell
pnpm build:backend
services/api/.venv/Scripts/python.exe -m pytest services/api/tests/test_research_feedback.py services/api/tests/test_tool_protocol.py -q --basetemp=.cache/<新测试目录>
```

`test_research_feedback.py` 共 16 项，使用脚本模型覆盖：可修正参数错误→反馈→修正→方案预览；第三次可修正错误、重复无效调用、多工具混合成功／失败、终止错误不纠错；类型化 operations、旧字符串兼容和方案依赖纠错；工具生成方案后模型失败仍保留且可采纳；后续追问注入已采纳方案、全部采纳记录与正式对象；超长方案状态裁剪仍保留真实方案；长过程后最终回答保留；失败任务半截输出不进入历史；失败与完成时可见输出保留；迁移 030 的工具记录表可读。`test_tool_protocol.py` 验证协议损坏与业务错误的分离。完整后端为 **416 passed**（356.03 秒）、桌面 **93 passed**，类型检查、前端构建与冻结后端重建通过；未新增窗口烟测，R3／R6 再验收界面联动。


### 整改 R3 验证入口

R3 沿用 schema 30，无新增迁移。先运行 `pnpm typecheck`、`pnpm test`、`pnpm build`，涉及后端时重建冻结后端并运行完整 pytest。方案详情后端断言在 `test_collaboration.py`，覆盖操作路径、目标笔记／阅读笔记类型、历史决定、采纳记录导航、结构化冲突对象和追加来源偏移；前端标签恢复在 `workspace-tabs.test.ts`，紧凑卡片、推荐默认选择和选择联动在 `collaboration.test.tsx`，proposal 布局往返在 `layout.test.ts`。

窗口回归使用新的绝对 report-dir，目录预放自编写 `fixture.pdf`：

```powershell
apps/desktop/node_modules/.bin/electron.cmd apps/desktop/out/main/index.js --yorw-smoke --reader-smoke --collaboration-smoke --report-dir=<新目录>
apps/desktop/node_modules/.bin/electron.cmd apps/desktop/out/main/index.js --yorw-smoke --reader-smoke --collaboration-resume-smoke --report-dir=<同一目录>
```

`collaboration-smoke.json` 验证卡片摘要、详情标签选择与依赖、部分采纳、冲突撤回、方案标签和成果导航，并保存 1024／1280／1440 截图；`collaboration-resume.json` 验证任务、决定、方案标签与决定历史重启恢复且不自动续发任务。R3 未新增独立窗口脚本；旧 `collaboration-error.json` 若来自早期失败运行保留为证据，以最终同目录的 `collaboration-smoke.json`／`collaboration-resume.json` 和截图为准。完整成绩为后端 **421 passed**、桌面 **96 passed**，类型检查、构建和冻结后端重建通过。

### 迁移 031 与研究体验修复验收

031 增加会话分区（schema 31）。先执行 `pnpm build:backend`，再运行完整 pytest、`pnpm typecheck`、`pnpm test`、`pnpm build`。`test_research.py` 覆盖重命名／分区持久化、版本冲突和运行中改名不中断任务；`test_tool_protocol.py` 覆盖完整流破损参数可修正、截断流仍终止；`test_reply_navigation.py` 覆盖重复破损参数可重试、四篇文献笔记预览和卡片规则；前端 `research-session-list.test.tsx` 覆盖分区聚合与菜单入口。

窗口回归使用新的绝对 report-dir，研究与界面专项预放自编写 `fixture.pdf`：

```powershell
apps/desktop/node_modules/.bin/electron.cmd apps/desktop/out/main/index.js --yorw-smoke --reader-smoke --research-smoke --report-dir=<新目录>
apps/desktop/node_modules/.bin/electron.cmd apps/desktop/out/main/index.js --yorw-smoke --reader-smoke --notebooks-smoke --report-dir=<另一新目录>
apps/desktop/node_modules/.bin/electron.cmd apps/desktop/out/main/index.js --yorw-smoke --reader-smoke --ui-smoke --report-dir=<另一新目录>
```

`research-smoke.json` 额外验证会话重命名、新建分区和分组显示；`notebooks-smoke.json` 验证笔记页标题行、工具栏对齐、保存与多宽度截图；`ui-smoke.json` 验证研究页 1024／1280／1440 与 125%。分组与菜单断言使用真实 DOM 时序，不以静态渲染代替。

### R4 输入验收

`pnpm test` 包含 research-composer 静态渲染回归；原生交互另在 Garden 首页及会话输入中检查长中文／URL／多段粘贴、三行至八行增高、展开收起光标、Enter／Shift+Enter／中文输入法选词、忙碌及发送失败草稿保留。窗口覆盖 1024／1280／1440 与 125% 缩放；静态渲染通过不替代这些操作。

### R5 界面精简验收

`--yorw-smoke --reader-smoke --ui-smoke` 在新的绝对 `--report-dir` 运行，先用 make-mvp-fixtures.py 生成自编写夹具。ui-smoke.json 增加次级操作 Escape、唯一新会话、专题入口映射、零共享隐藏及文字树断言；研究页保存 1024／1280／1440 和 125% 截图，House 另检查 125%／150%。`--collaboration-smoke` 复核合并入口后的真实方案路径，使用本地 SSE 夹具，报告 externalRequests=0。首页现在为 textarea，测试驱动按元素类型选择原生 value setter；专题刷新先打开“更多操作”。

### R6 目录到成果闭环

新增 `test_rectification_journey_service.py` 在源码和冻结 HTTP 上串联两份 DOCX、两份 PDF 的目录浏览、分页、可纠正参数、类型化方案、部分／幂等采纳、当前回执追问、冲突撤回及重启。命令：

```powershell
services/api/.venv/Scripts/python.exe -m pytest services/api/tests/test_rectification_journey_service.py -q --basetemp=.cache/<新闭环目录>
```

完整验收先执行 `pnpm build:backend`，再运行完整后端测试、桌面测试、类型与前端构建。原生 `--ui-smoke`、`--collaboration-smoke`／`--collaboration-resume-smoke`、`--notebooks-smoke`／`--notebooks-resume-smoke`、`--research-smoke`、`--document-management-smoke`、`--history-layout-smoke`、`--metadata-review-smoke` 各用新隔离目录与自编写材料。

真实业务实测使用明确授权后的 `--model-profiles-smoke --live-business --live-config=<配置 JSON> --live-key-file=<密文文件>`，附带常规隔离参数；目录需含自编写 fixture.pdf 与 fixture.docx。主进程在隔离加密上下文中解密，renderer 不接收密钥；仅显式传入 live 参数才请求外部服务。live-research-business.json 记录目录到方案、部分采纳及后续追问，model-profiles-smoke.json 独立记录连接能力检测。结束后检查绝对路径仅位于隔离报告目录，清除凭据副本、该目录 secrets 与复制的 Local State；原配置、凭据不改动。业务实测不是全面质量评估，未触发的纠错不记为实测通过。

## v0.4.0 发布与文档对齐

发布状态唯一入口为 [PLAN](../../PLAN.md)，发布文案为 [v0.4.0](../releases/v0.4.0.md)。每轮候选使用新目录，不能混用旧版本后端或旧帮助文件。

1. 先对齐根和桌面 package.json、后端 pyproject.toml 与 uv.lock 的本项目版本；保持第三方锁定依赖，schema 仍为 31。
2. 按本页命令完成类型、桌面测试、冻结后端、完整后端测试及前端构建，再执行 electron-builder，将本版发布说明与使用指南装入 help。
3. 最终源码提交后重建制品。记录提交、工作树差异和锁文件 SHA256；确认工作树无业务源码差异。候选验证记录中的 base_commit 不是最终发布身份。
4. 对同批安装器和完整分发目录核对版本、后端和帮助文件，运行隔离窗口及配对重启；安装／卸载验证单列，受限 PATH 不能标作干净 Windows。
5. 用 `Get-FileHash -Algorithm SHA256` 为安装器生成标准 `SHA256SUMS.txt`。远端发布后核对标签提交、上传资产大小和哈希，再填写 PLAN 的发布回执并同步 README 与发布说明。需要时只追加文档回执提交，不移动已发布标签。

本轮候选位置、检查结果和未完成事项见 [发布准备记录](v0.4.0-release-preparation.md)。仓库整理不会自动执行提交、合并、标签或远端发布。


### 研究助理连接失败与长任务

连接模型失败时，任务保留输入、已有输出和已生成方案，不自动重试。先在 House 对当前研究模型执行聊天与工具能力检测，再选择“重新回答”；重试是新任务，旧方案仍须核对实时状态，不能因为回复失败就推断正式修改已发生。连接超时显示 TIMEOUT，其他连接中断显示网络提示。

工具返回可纠正的对象 ID 错误时，模型可在同次请求内重新查询真实对象；不要把执行中的单条工具错误当作最终任务结果。研究任务在既有 10 轮内预留最后两轮用于生成方案和说明，不继续无限浏览。信息不足时仅说明缺失，不编造正文或直接写入正式成果。

## v1.0.0 阶段一专项验证

在根目录按锁文件同步依赖，先按上文构建冻结后端与前端。以下命令在 PowerShell 使用新的隔离目录。测试文献导入依赖 Windows 硬链接。

```powershell
$run = [guid]::NewGuid().ToString()
services/api/.venv/Scripts/python.exe -m pytest services/api/tests/test_selection.py services/api/tests/test_selection_service.py -q --basetemp=".cache/selection-$run"
$report = "$PWD/.cache/selection-window-$run"
Push-Location apps/desktop
try {
  & node_modules/.bin/electron.cmd . --yorw-smoke --reader-smoke --model-profiles-smoke --selection-smoke --frozen-backend "--report-dir=$report"
} finally {
  Pop-Location
}
```

默认只使用本地 SSE 模型和三篇自编 TXT。检查退出码、selection.json、steps.json 和五张窗口截图。只有明确授权时才按模型专项约定同时传入 live-config 与 live-key-file，并使用隔离配置和对应的加密上下文。选文专项执行真实工具检测和研究任务，不执行独立聊天探测。完成后清理本次隔离配置中的密文副本和 Local State，不触碰原配置。

## v1.0.0 阶段二专项验证

沿用阶段一的隔离窗口命令。额外检查 House → 研究助理工具，执行关闭、启用和连接检测，核对 `house-mcp.png`、`steps.json` 的 house 字段。实际连接检测只协商协议、读取工具声明。模型业务验证与该检测分开记录。

```powershell
$run = [guid]::NewGuid().ToString()
pnpm.cmd typecheck
pnpm.cmd test
pnpm.cmd build
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/build-backend.ps1
services/api/.venv/Scripts/python.exe -m pytest services/api/tests -q --basetemp=".cache/harness-$run"
```

- `test_agent_harness.py` 验证 31→32 自动备份和工作区身份、重名、权限矩阵、预算与末轮保留。
- `test_selection_service.py` 在源码与冻结进程上验证探测、关闭拒绝、重新启用、撤销进行中的授权、保留预览、工具来源和耗时、开关与方案重启持久化。
- 对照 `test_research_service.py`、`test_research_feedback.py`、`test_tool_protocol.py` 和 `test_collaboration_service.py` 的无附件调用轨迹、错误事件、纠错及采纳行为。不要将真实库用于旧版回滚测试。

## v1.0.0 阶段三专项验证

迁移 033 后先重建冻结后端。用新的临时路径运行后端全量测试，并执行 pnpm typecheck、pnpm test、pnpm build。test_shared_retrieval.py 负责升级、权限、三入口、缓存、失效和历史映射，retrieval-consent.test.ts 负责首次提示、拒绝与撤销。自编语料评测使用新报告名，已有文件不会覆盖。

```powershell
services/api/.venv/Scripts/python.exe scripts/evaluate-retrieval.py --mode stage3-local --report .cache/stage3-local-review.json
services/api/.venv/Scripts/python.exe scripts/evaluate-retrieval.py --mode stage3-hybrid --report .cache/stage3-hybrid-review.json
```

每例先清理临时库派生索引，计时一次冷查询及一次重复查询，再比较 Garden 前五项并逐条通过句柄回读。另测笔记修改后旧引用失效。Embedding 次数按批请求统计，另列包含 Agent 对照的总次数。混合组在进程内使用固定语义标签，不需要网络或真实密钥。

按研究助理窗口专项准备新的隔离目录和自编 fixture.pdf，加 --frozen-backend 运行 --research-smoke。窗口夹具使用本地回环服务，显式开启临时工作区的语义检索，核对 Garden 建索引及查询、Storage 复用和单独关闭、撤销后回退。首次对话框的按钮和费用说明仍需人工复核。

## v1.0.0 阶段四专项验证

使用空的临时路径运行真实回环 SDK 对照。脚本模型依次处理同名文件、专题和目录范围、跨两篇原文引用、参数纠错以及预览状态。报告写入 pytest 临时目录下的 `workspace-mcp-comparison.json`，其中包含每次调用的传输、状态、重复、参数错误、耗时以及整轮输入和输出估算。测试比较全部结果，随机创建的方案和计划对象 ID 归一化后再比较。

```powershell
services/api/.venv/Scripts/python.exe -m pytest services/api/tests/test_workspace_mcp.py -q --basetemp=.cache/workspace-mcp-review
```

重建冻结后端后运行完整后端测试和桌面回归。使用阶段三的隔离 `--research-smoke --frozen-backend` 流程，报告中的 `workspaceMcp` 表示正文检索和回读均经任务授权的 MCP。House 连接检测仅核验工具声明。复验关闭、撤销和附件限制时，可运行 `test_selection_service.py` 与 `test_workspace_mcp.py`。

## v1.0.0 阶段五专项验证

迁移 034 后重建冻结服务，运行全量后端与桌面回归。test_web_research.py 通过受控模型验证逐项批准、恢复预算、混合引用和撤销。test_web_provider.py 用本机 MCP 验证请求参数、错误映射和搜索与正文的分离。冻结窗口 `--research-smoke` 的 web-research-smoke.json 记录默认关闭、真实参数展示、批次内分别拒绝和无网页来源。

已授权发送固定公开问题时，可使用以下脚本。脚本不接触工作区、密钥或登录配置，输出来源 URL 语法检查、官方来源排名、正文可得率、片段是否包含预设词与端到端耗时。服务报告无密钥配额耗尽时停止该组。

```powershell
services/api/.venv/Scripts/python.exe scripts/evaluate-web-research.py --report .cache/web-review.json
```

## v1.0.0 阶段六专项验证

`services/api/tests/fixtures/agent_phase6.json` 保存三篇自编文本、30 项任务、其中 10 项真实评测任务及冻结的基础判分。执行前保存了阶段五 Agent 文件及语料指纹，见 `.cache/s6-baseline/manifest.json`。先重建冻结服务，再运行全量后端、桌面与隔离烟测。

```powershell
services/api/.venv/Scripts/python.exe -m pytest services/api/tests/test_agent_optimization.py services/api/tests/test_agent_corpus.py -q --basetemp=.cache/agent-review
```

定向测试逐项生成 baseline／optimized 的 metrics.json。另对代表性任务分别只启用工具路由、并发或上下文压缩，保存 ablation.json。脚本模型可验证能力、约束与上下文开销，实际模型表现以配对实测为准。

真实模型复验使用 `--yorw-smoke --reader-smoke --agent-benchmark` 和新的隔离报告目录。仅在已授权时采用既有安全存储流程传入 `--live-config` 与 `--live-key-file`，试跑可额外加 `--agent-benchmark-pilot`。冻结用例限定原三篇自编材料，Python 评测脚本从主进程私有 stdin 接收凭据，不输出密钥、模型原文或隐藏推理。每变体每题三次，交替运行顺序，不复用会话和索引。报告按供应商实际 usage 统计 Token，缺失时单列估算。真实对照使用相同本机工具传输，窗口烟测独立验证 Workspace MCP。

## v1.0.0 阶段七专项验证

追加迁移 035 后重建冻结后端，并执行完整回归。test_memory_recall.py 覆盖关键词优先级、相似专题、外部授权及缓存隔离、忘记后历史回流、重启恢复。目录内 memory-metrics.json 记录自编问句的召回、无关引入、纠正优先与上下文占用。test_research_memory.py 继续核对预算不足、来源变化、SQLite 与导出、后台维护及旧库升级。

隔离窗口运行 `--research-smoke`。保留本轮报告目录，再加 `--research-draft-resume-smoke` 单独重新启动，检查输入、附件、重新打开与无自动发送。只有已授权调用已有聊天模型时，才在新的隔离目录启用 `--model-profiles-smoke --live-memory`，使用三条自编记忆检查跨会话、纠正和遗忘。记忆 Embedding 保持关闭。

## 7A–7F 综合回归

从仓库根目录执行。先关闭使用本仓库冻结产物的开发进程，完成冻结构建后再运行 pytest，避免清理构建目录时跳过冻结用例。每轮新建报告目录，重启只复用对应专项的目录。窗口使用自编材料、回环服务和隔离配置，无需真实模型密钥。

```powershell
$base = Join-Path $PWD ('.cache/review-' + [guid]::NewGuid())
$py = 'services/api/.venv/Scripts/python.exe'
foreach ($task in 'typecheck','test','build','build:backend') {
  pnpm run $task
  if ($LASTEXITCODE) { throw $task }
}
& $py -m pytest services/api/tests -q "--basetemp=$base-tests" "--junitxml=$base-tests.xml"
if ($LASTEXITCODE) { throw 'pytest' }
foreach ($mode in 'stage3-local','stage3-hybrid') {
  & $py scripts/evaluate-retrieval.py --mode $mode --report "$base-$mode.json"
}
function Invoke-YorwWindowCheck($group, [string[]]$options) {
  pnpm --filter @yorw/desktop exec electron . --yorw-smoke --reader-smoke --frozen-backend @options "--report-dir=$base-$group"
  if ($LASTEXITCODE) { throw $group }
}
& $py scripts/make-mvp-fixtures.py "$base-storage"
New-Item -ItemType Directory "$base-research"
& $py -c "import sys; sys.path[:0]=['services/api/tests','services/api/src']; from test_library import pdf_bytes; open(sys.argv[1],'wb').write(pdf_bytes())" "$base-research/fixture.pdf"
Invoke-YorwWindowCheck house @('--theme-smoke','--house-smoke','--matrix-smoke')
Invoke-YorwWindowCheck house @('--theme-smoke','--house-smoke','--theme-resume')
Invoke-YorwWindowCheck storage @('--storage-layout-smoke')
Invoke-YorwWindowCheck storage @('--storage-layout-smoke','--storage-layout-resume')
Invoke-YorwWindowCheck selection @('--model-profiles-smoke','--selection-smoke','--garden-ui-smoke')
Invoke-YorwWindowCheck research @('--research-smoke','--metadata-smoke')
Invoke-YorwWindowCheck research @('--research-draft-resume-smoke')
```

- house 的 matrix.json 记录五页、两主题、五档窗口宽度的可见容器横向溢出检查。复核截图、菜单、焦点、表单和重启主题。系统主题由 Electron nativeTheme 驱动。
- storage 的 storage-layout-smoke.json 记录长名称、拖动、折叠、PDF 画布、页码、滚动与笔记。storage-layout-resume.json 核对宽度与批量移动。125% 为页面缩放。
- selection 的 selection.json、steps.json 检查附件草稿、主动发送、MCP、部分采纳与撤回。research 检查流式调整、来源导航、记忆、逐条拒绝、草稿和重启恢复。结果索引见 [7F](7f/README.md)。

## 7E 书目服务回归

综合回归包含 test_crossref.py 和 test_web_research.py。--metadata-smoke 仅拒绝测试查询，不访问真实书目服务。

以下两个 --public 命令会发送固定的公开测试题，按需运行。使用新的输出目录，避免覆盖原始结果。后两个命令只读取本机回包，使用与产品相同的工具声明和隔离测试夹具。

```powershell
$run = Join-Path $PWD ('.cache/metadata-' + [guid]::NewGuid())
New-Item -ItemType Directory $run
$env:PYTHONPATH="$PWD/services/api/src"
services/api/.venv/Scripts/python.exe services/api/benchmarks/metadata.py --public A --output "$run/A.jsonl"
services/api/.venv/Scripts/python.exe services/api/benchmarks/metadata.py --public B --output "$run/B.jsonl"
services/api/.venv/Scripts/python.exe services/api/benchmarks/metadata_replay.py $run "$run/metrics.json"
services/api/.venv/Scripts/python.exe services/api/benchmarks/metadata_loop.py $run "$run/loop.json"
```

公开检索随时间变化。指标定义、未验证项与样本来源见 [7E 评测记录](7e-metadata.md)。

### 7E 默认研究模型记录

metadata_live.py 为独立研究评测，固定 deepseek-flash。每题两个模型轮次，公开工具回包取自 A.jsonl 与 B.jsonl。密钥由 Electron 安全存储解密后经进程私有 stdin 传入，不写入命令行、配置文件或报告。每次启动按输出目录 live 下的题号和组别跳过已建记录（含中断题）。本轮 90 个任务额度已用完，再次运行真实模型需另行授权。

无需模型即可复核本轮结果。在仓库根目录执行以下命令，只读本机原始响应，评分文件不含回答正文。

```powershell
$env:PYTHONPATH="$PWD/services/api/src"
services/api/.venv/Scripts/python.exe services/api/benchmarks/score_live.py .cache/7e .cache/7e/recheck.json
```

## 7G 模型通信回归

```powershell
services/api/.venv/Scripts/python.exe -m pytest services/api/tests/test_model_gateway.py services/api/tests/test_tool_protocol.py services/api/tests/test_model_profiles.py -q --basetemp=.cache/7g-protocol-review
```

重建桌面与冻结后端后，用新的绝对报告目录运行 Electron `--yorw-smoke --reader-smoke --model-profiles-smoke --model-gateway-smoke --frozen-backend`。本地模型夹具验证六种 House 检测、分级结果保存和界面状态。报告为 `model-profiles-smoke.json`。经授权时，可按[模型专项约定](../development.md#阶段八验证与构建)追加 `--live-config` 和 `--live-key-file`，独立验证真实模型的普通聊天与多轮工具闭环。

检查失败时，先在 House 或研究对话展开「模型请求诊断」。早期任务只有通用错误码时，可用隔离夹具分别模拟 DNS、TLS、连接中断、超时、HTTP 拒绝、上下文超限和截断，记录复现条件。禁止将私人请求正文或密钥写入诊断报告。

## 7H 附件任务验收

```powershell
services/api/.venv/Scripts/python.exe -m pytest services/api/tests/test_attachment_research.py services/api/tests/test_research_memory.py services/api/tests/test_reply_navigation.py -q --basetemp=.cache/7h-review
```

使用自编材料和本机 Workspace MCP 验证附件路由、Exa 与 Crossref 逐项审批、拒绝后按本地证据作答、引用数与查询时间，以及追问的历史和记忆边界。模型与外部服务的响应由夹具提供。

构建桌面及冻结后端后，在 `apps/desktop` 用 Electron 运行 `--yorw-smoke --reader-smoke --frozen-backend --model-profiles-smoke --selection-smoke --garden-ui-smoke`，并为 `--report-dir` 指定新的绝对路径。`selection.json` 的 `continuation` 检查发送后保留附件，`steps.json` 检查部分采纳、成果导航和撤回。独立运行 `--research-smoke` 前，先用 `scripts/make-mvp-fixtures.py` 将自编 PDF 生成到新的报告目录。

## 7I 文献会话回归

```powershell
services/api/.venv/Scripts/python.exe -m pytest services/api/tests/test_document_research.py services/api/tests/test_chat_history.py services/api/tests/test_completion_stream.py -q --basetemp=.cache/7i-review
```

专项覆盖 036 旧库迁移、事务失败回滚、重开、旧消息引用、同篇会话复用、其他文献隔离和笔记的本地与网络来源。重建桌面和冻结后端后，在 `apps/desktop` 用 Electron 运行 `--yorw-smoke --reader-smoke --frozen-backend --model-profiles-smoke --document-research-smoke`，为 `--report-dir` 指定新的绝对路径。`document-research-smoke.json` 记录侧栏、独立标签与 Garden、本文能力咨询、原文高亮、草稿搜索焦点和跨文献隔离。使用本机夹具和生成的自编文本。


## 7J 会话 MCP 与输入框回归

```powershell
services/api/.venv/Scripts/python.exe -m pytest services/api/tests/test_session_mcp.py services/api/tests/test_web_research.py -q --basetemp=.cache/7j-review
```

使用自编夹具和本机冻结后端。构建后在 apps/desktop 运行 Electron，参数为 `--yorw-smoke --reader-smoke --frozen-backend --model-profiles-smoke --mcp-composer-smoke`，并为 `--report-dir` 指定新的绝对路径。保留该报告目录，用 `--mcp-preferences-resume-smoke` 替换两项专项参数后重新启动，核对已保存的会话偏好和无自动发送。Storage 入口复用 `--document-research-smoke`，首页附件移交复用 `--selection-smoke`。

## 7K House 研究记忆管理回归

```powershell
services/api/.venv/Scripts/python.exe -m pytest services/api/tests/test_research_memory.py tests/test_research_memory_service.py -q --basetemp=.cache/7k-review
```

`test_research_memory.py` 覆盖 7K 的状态派生优先级、来源失效原因、文献范围与关键词过滤、修正始终可见、排除记录标签与召回隔离；`test_research_memory_service.py` 对源码和冻结 HTTP 服务验证 `q`／`document_id` 回显、非法输入 422、范围外 404 和快照不变。完整回归使用 `pnpm test`、`pnpm typecheck`、`pnpm build`、`pnpm build:backend`（PowerShell 受限时用进程级 `-ExecutionPolicy Bypass`）及后端全量 pytest。

构建完成后，用 `scripts/make-mvp-fixtures.py <新报告目录>` 生成自编 `fixture.pdf`，再运行 `--yorw-smoke --reader-smoke --research-smoke --frozen-backend --report-dir=<新绝对路径>`。`research-memory-house-smoke.json` 记录 House 脱离会话直接管理、语义设置位于管理区域上方、四种状态、文献与关键词筛选、专题范围、House 纠正、遗忘项重新引入与再遗忘、活动排除记录、409 冲突保留草稿与重新加载、刷新保护、House↔Garden 同步和版本一致、下一次问答采用修正且遗忘／失效内容不回流；同时保存 `research-memory-house-{light,dark}-{1024,1440}.png` 和 `research-memory-garden-dark-{1024,1440}.png`，检查浅深主题无横向溢出、文本对比度与真实 Tab／Enter／焦点陷阱／Esc。窗口夹具仅向隔离的临时 SQLite 注入公共接口无法创建的待核对、自动整理和来源失效样例，不接触真实工作区。自动化结果与失败复跑记录见 [7K 历史证据](v1.0.0.md#阶段-7k--house-研究记忆管理)。

## 7L 综合回归与真实模型对照

先完成类型检查、Vitest、桌面及冻结后端构建。重建冻结服务后运行全量 pytest，再单独核对迁移、模型协议、附件书目和会话权限。

```powershell
$py = 'services/api/.venv/Scripts/python.exe'
& $py -m pytest services/api/tests -q --basetemp=.cache/7l-tests
& $py -m pytest services/api/tests/test_document_research.py services/api/tests/test_tool_protocol.py services/api/tests/test_model_gateway.py services/api/tests/test_attachment_research.py services/api/tests/test_session_mcp.py -q --basetemp=.cache/7l-contracts
```

隔离窗口使用 `--yorw-smoke --reader-smoke --frozen-backend --report-dir=<绝对目录>`。每组使用新的目录，只有重启参数使用该组原目录。

| 首次运行专项 | 重启专项 | 证据 |
| --- | --- | --- |
| `--model-profiles-smoke --document-research-smoke` | `--document-research-resume-smoke` | 本文问答到 Garden 追问、跨文献隔离、窄窗浮层、双主题和重启后的两轮来源 |
| `--model-profiles-smoke --mcp-composer-smoke` | `--mcp-preferences-resume-smoke` | Crossref 单选、工具清单、长提示移交与重启恢复 |
| `--research-smoke --metadata-smoke` | `--research-draft-resume-smoke` | House 与 Garden 的记忆纠正／排除、拒绝联网、草稿恢复。首次运行预放自编 PDF |
| `--model-profiles-smoke --selection-smoke --garden-ui-smoke` |  | 三篇材料、方案部分采纳与撤回 |
| `--model-profiles-smoke --model-gateway-smoke` |  | 六项模型能力与同轮工具 ID 对应 |
| `--metadata-review-smoke` |  | 文献整理和采纳。首次运行预放自编 PDF |

真实模型配对使用 `9bc24ac` 的后端源码与当前工作区。先用 `git archive --format=zip --output=.cache/7l-pre7g.zip 9bc24ac services/api/src` 导出，再解压到 `.cache/7l-pre7g`。沿用已有的 `--live-config` 和 `--live-key-file` 加密流程。在 `apps/desktop` 运行 Electron，加 `--agent-benchmark --7l-paired --baseline-root=<解压目录的绝对路径>` 及 `--yorw-smoke --reader-smoke --report-dir=<新绝对目录>`，同一个 DeepSeek Profile 和四个自编任务，每题每版本三次，交替运行。报告目录的 `evaluation/paired-runs.jsonl` 保存逐任务用量、耗时、故障分类和协议计数，`paired-summary.json` 保存源码与语料指纹、预算及结果。两版均关闭外部检索和记忆。

在另一隔离目录使用 `--agent-benchmark --7l-scoped` 复验当前版的本文会话。它先询问能力，再从同一会话申请 Crossref DOI 核验并拒绝。测试驱动阻断外部工具出站，模型请求仍发送到授权的模型端点。`document-web-runs.jsonl` 记录能力咨询、工具范围、本地引用、拒绝和用量。评测报告只保存指标及校验摘要，会话正文留在各次评测的隔离工作区。模型与夹具的结果见 [7L 历史记录](v1.0.0.md#阶段-7l--综合回归与真实模型验收)。

## 7L 后体验修订复验

- 先用 pnpm typecheck、pnpm test 与 pnpm build 验证。后端重点复跑 test_session_mcp.py、test_crossref.py、test_attachment_research.py、test_web_research.py。自动联网测试仅使用自编适配器，检查服务版本、调用参数及密钥未出现在任务快照中。旧客户端的审批与拒绝用例单独保留。
- 沿用 7L 的隔离窗口参数。使用新目录运行 `--theme-smoke --house-smoke`，再用同一目录追加 `--theme-resume`。检查三套配色、SKILL.md 预览、安装、移交、重启和卸载。用另一目录执行 `--model-profiles-smoke --selection-smoke --garden-ui-smoke`，检查技能和附件在请求接受后清空、重新选文、取消和移除。
- `--research-smoke` 的离线拒绝夹具仍走旧版手动审批分支。桌面默认使用自动授权路径。测试不需要外部模型或公开服务凭据。
- 本文研究思路回归见 `test_document_research.py`。两个入口使用同一份自编文献，验证首轮只传材料标识，需要梳理时读取原文，询问文件名时可直接回答。使用 `--model-profiles-smoke --document-research-smoke` 检查 Garden 延续本文会话后能补全只有导语的回答，并接受自然标题，报告字段为 `reviewRecovered`。使用同一目录运行 `--document-research-resume-smoke` 核对重启后的来源定位。源码或冻结后端都可运行。
- 任务预算专项运行 `test_research_budget.py`。隔离窗口使用 `--model-profiles-smoke --mcp-composer-smoke` 检查 House 保存、默认值和非法输入，再用同一报告目录运行 `--mcp-preferences-resume-smoke` 检查重启后的 `budgetRestored`。复验前重建冻结后端，使数据库升级至当前 schema。
- 模型配置合并的回归包括 040 迁移、独立默认模型和 API 限额。用预生成的自编 `fixture.pdf` 分别运行 `--model-profiles-smoke --model-gateway-smoke` 与 `--metadata-review-smoke`，检查 House 单入口、角色选择、密钥隔离和整理走独立 Profile。
