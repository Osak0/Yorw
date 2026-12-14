# 7F 体验与 Agent 回归

2026-12-14 · Windows 本机 · 1b33770 加工作区改动 · schema 36

[逐项数据](results.json) · [复跑步骤](../../development.md#7a7f-综合回归) · [书目与网页检索对照](../7e-metadata.md) · [当前状态](../../../PLAN.md)

## 建议先体验这两处变化

1. 点击 House，选择聊天模型。左侧目录只在首页出现，设置标签内标题下只保留一条分隔线。切换其他工作标签再返回，检查未保存输入。点击顶部 House 可回到目录。
2. 在 Garden 首页选文献，输入问题并点击斜向双箭头。研究助理显示同一草稿与范围。只选文献也能进入。切换主题、编辑和返回首页都不会触发发送。会话内的放大仍只调整输入区。

[聊天模型浅色](light-settings-chat.png) · [聊天模型深色](dark-settings-chat.png)

## 实窗对照

同一套自编材料，Reader 新增表格和长段落以检查换行。旧图取自 7A 前留存的窗口，新图来自本轮冻结后端与 Electron 隔离窗口。点击图片查看原尺寸。

| 页面 | 改造前 | 当前浅色 | 当前深色 |
| --- | --- | --- | --- |
| Storage | [![Storage before](before-storage.png)](before-storage.png) | [![Storage light](light-storage.png)](light-storage.png) | [![Storage dark](dark-storage.png)](dark-storage.png) |
| Reader | [![Reader before](before-reader.png)](before-reader.png) | [![Reader light](light-reader.png)](light-reader.png) | [![Reader dark](dark-reader.png)](dark-reader.png) |
| Garden | [![Garden before](before-garden.png)](before-garden.png) | [![Garden light](light-garden.png)](light-garden.png) | [![Garden dark](dark-garden.png)](dark-garden.png) |
| 研究助理 | [![研究助理 before](before-assistant.png)](before-assistant.png) | [![研究助理 light](light-assistant.png)](light-assistant.png) | [![研究助理 dark](dark-assistant.png)](dark-assistant.png) |
| House | [![House before](before-house.png)](before-house.png) | [![House light](light-house.png)](light-house.png) | [![House dark](dark-house.png)](dark-house.png) |

## 交互与工程证据

- 5 页 × 2 主题 × 5 档宽度（900、1024、1200、1440、1920），50 次根页面与指定可见容器检查均无意外横向溢出。另在 1440×900 检查页面缩放 125% 和 150% 的根页面溢出。跟随系统、键盘导航、菜单退出、九个设置标签、配置与主题重启恢复通过。
- Storage 和 Reader 在浅深主题下检查目录与右栏拖动、折叠、长名称省略、覆盖侧栏、PDF 缩放及页码。重启恢复为 420 和 544 px，批量移动仍生效。研究回答进行中用方向键调节历史栏，随后任务完成并可定位原文。
- Garden 实测仅附件、文字加三篇附件、切换主题与点击放大均未自动建会话。主动发送后回环夹具返回 3 个来源和 1 个方案。部分采纳、成果跳转、撤回、纠正与遗忘、草稿附件重启恢复通过。冲突拦截由后端测试覆盖。
- Exa 与 Crossref 分别拒绝后继续本地流程。7F 公开网页复测中 Exa 三次搜索均首位命中目标路径，正文读取成功两次，WCAG 页返回 WEB_UNAVAILABLE。7E 的 [30 题三组评测](../7e-metadata.md)单独保留，不计入 7F 的模型样本。
- 最终 pytest 537 通过，无跳过。Vitest 40 文件 132 通过，类型检查、桌面构建、冻结运行通过。早期沙箱硬链接被拒绝，另一次复跑与旧冻结文件清理重叠，3 失败、5 跳过。改用独立输出目录按原 PyInstaller 参数构建，确认标准运行目录 231 个文件逐字节一致后再跑全量。保留失败与成功日志。

## 检索与 Agent

本地检索 Recall@5 和 MRR@5 均为 0.75，自编标签模拟混合检索均为 1.00。两组引用匹配率均为 1.00，未见范围或证据越界。模拟向量只验证检索链路。Workspace MCP 的原生、等价和紧凑声明对照结果一致。

脚本模型使用 [30 题夹具](../../../services/api/tests/fixtures/agent_phase6.json)，基线和优化组各通过 30 题，各匹配 34/34 个引用。估算总 Token 从 436,874 降至 362,438，约降低 17%。两组各有一次 A26 故意触发的参数纠错。另留存三题五种设置的消融数据。脚本模型的 Token 估算不能推算真实费用。

### 默认研究模型

经授权使用 deepseek-flash，复用 [evaluate_one 与评分函数](../../../scripts/evaluate-agent.py)，每题独立临时库，仅运行 optimized 一次。使用产品流式传输，调用前按题计数，到 5 次即拒绝后续请求。仅发送自编文本与工具上下文。评分检查任务状态、预期字段和引用，方案还需处于待采纳状态、关联指定文献且未直接创建专题。

| 题号 | 自编任务 | 模型请求 | 工具调用 | 匹配引用 | 服务端 Token | 结果 |
| --- | --- | ---: | ---: | ---: | ---: | --- |
| A03 | 从原文提取过期回答数量变化 | 4 | 3 | 1/1 | 7,380 | 通过 |
| A06 | 比较两篇记录中的实验实体 | 4 | 5 | 2/2 | 8,828 | 通过 |
| A09 | 预览短期记忆专题并关联文献 | 5 | 5 | 1/1 | 19,300 | 通过 |

共 13 次模型请求，35,508 Token。样本小且共用材料，不证明真实论文质量或稳定成功率。仅保存脱敏评分。再次调用需要新授权。

## 工具与能力边界

| 场景 | 工具 | 限制 |
| --- | --- | --- |
| 本地检索与回读 | search_local、read_local、search_library、read_document、inspect_document | 在授权范围内使用原文证据 |
| 目录与专题 | inspect_scope、inspect_workspace、browse_library、browse_garden、inspect_topic、find_relations | 浏览、定位与核对关系 |
| 附件 | list_selected_documents、read_local 等受限工具 | 只读所选材料，禁用外部检索 |
| 方案 | propose_changes、inspect_proposals | 新建、追加、改写和关联需显式采纳，校验版本 |
| 历史与工具选择 | search_research_history、expand_research_tools | 按授权和路由条件开放，历史背景不能当论文证据 |
| 网页与书目 | web_search、web_fetch、search_papers、lookup_doi | 服务独立启用，逐次批准，书目记录不能代替正文 |

## 后续验证

窗口截图与数据取自本地 .cache/7f 下的 final-ui、storage2、selection2、research2。保留缩放截图、原始窗口报告、verified.xml 及 Agent 分项数据。清理了旧的专项夹具目录、重复冻结构建、临时模型启动脚本和过时的 House 卡片样式。

本轮未覆盖真实 Windows 多档系统 DPI、独立干净机器、大规模材料和长对话持续压力，也没有遍历每个菜单与全部缩放组合。建议体验 review 后再决定是否授权阶段八。尚未进行升版、安装包验收或发布。
