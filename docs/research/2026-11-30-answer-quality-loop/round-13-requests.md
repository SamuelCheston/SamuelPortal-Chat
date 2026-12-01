# 第 13 轮请求重建摘要

- 生成时间：2026-11-30T23:48:07.710Z
- 远端：开启（GitHub 抓取 + 确定性选段；未调用研究 Agent 模型）
- 作答协议：每题一个独立子会话（禁止一个会话批量作答多题，避免证据串题）。
- 语料块：1534；system token：2093

| 题号 | 类别 | 问题 | 本地块 | 远端候选/入选 | 总 token | 总字符 | 主要命中 |
| --- | --- | --- | ---: | ---: | ---: | ---: | --- |
| Q01 | 身份 | 你是谁？这个网站是做什么的？ | 3 | 4/4 | 2665 | 4867 | Project map；Samuel's projects: per-project notes；What MatchCore is |
| Q02 | 身份 | 你是独立开发者还是团队？平时怎么安排这些项目？ | 1 | 26/26 | 2283 | 2925 | SamuelCheston (identity profile) |
| Q03 | 具体项目 | Armorial-Core 是什么项目？ | 3 | 2/2 | 2980 | 5812 | Armorial-Core (formerly HRPAuth)；Armorial rename timeline；Armorial-Core (identity core)；CoreMatch/Armorial-Core README；Why Armorial |
| Q04 | 具体项目 | WinnerProxy 是做什么的？ | 3 | 2/2 | 2781 | 5181 | WinnerProxy；WinnerProxy (session dispatcher)；5. Permission boundaries；CoreMatch/WinnerProxy README；Why Armorial Winner Proxy |
| Q05 | 两个项目的区别 | HASkinLib 和 HASkinProxy 有什么区别？ | 3 | 188/188 | 3991 | 9776 | HASkinLib；HASkinProxy；HASkinLib versus HASkinProxy；Consequences；Consequences |
| Q06 | 两个项目的区别 | Armorial 和 BlessingSkin 有什么区别？ | 3 | 378/378 | 4080 | 10516 | BlessingSkin (external reference)；Armorial versus BlessingSkin；Goal；BS2HA Migration Contract；User Mapping |
| Q07 | 两个项目的区别 | Silo40 和 MartialArtSchool 是什么关系？ | 4 | 225/225 | 5190 | 9633 | Silo40；MartialArtSchool；MartialArtSchool Framework；2.3 Interface；2.3 Interface |
| Q08 | 技术栈细节 | MatchCoreArena-Server 用了什么技术栈？核心职责是什么？ | 9 | 3/3 | 4414 | 12334 | MatchCoreArena-Server；MatchCoreArena-Client；MatchCoreArena-Server (matchmaking core)；MatchCoreArena-VelocityGate (allocation router)；Project map |
| Q09 | 技术栈细节 | 你的前端和桌面端项目主要用什么技术？ | 7 | 218/76 | 3518 | 7980 | Design system and front-end assembly；ha-ui；ha-assets；MatchCoreArena-MaintenanceView；MatchCoreArena-Client |
| Q10 | 技术栈细节 | 玩家在皮肤站上传一张皮肤，到游戏里显示出来，中间经过哪些服务？ | 7 | 29/29 | 3424 | 7959 | Identity and skin chain；Armorial-Core (formerly HRPAuth)；HRPAuth-Yggdrasil-API；HASkinLib；Armorial-WebUI (formerly HRPAuth-WebUI) |
| Q11 | 怎么联系与合作 | 怎么联系你？可以找你合作或接外包吗？ | 2 | 13/13 | 2370 | 3349 | SamuelCheston (identity profile)；Project documentation entry |
| Q12 | 怎么联系与合作 | 这些项目开源吗？商用需要遵守什么许可证？ | 5 | 24/24 | 2984 | 5883 | SamuelCheston (identity profile)；Project documentation entry；Project map；Complete project list；What it shares |
| Q13 | 没涉足的领域 | 你做过大语言模型的训练或微调吗？ | 0 | 15/15 | 2170 | 2421 |  |
| Q14 | 没涉足的领域 | 你有没有开发 iOS 或 Android 原生 App？ | 4 | 34/34 | 2885 | 5649 | SamuelClient (Minecraft launcher)；MatchCoreArena-Client (player client)；MatchCoreArena-MaintenanceView (ops console)；Project map |
| Q15 | 没涉足的领域 | 帮我推荐一套适合玩我的世界的电脑配置。 | 2 | 38/38 | 2648 | 4711 | Minecraft authentication and migration；Identity and skin chain |
| Q16 | 含糊不清的提问 | 那个项目现在还能用吗？ | 6 | 41/23 | 3131 | 6540 | Project map；Complete project list；2.1 What each request actually carries；3.5 When the research Agent should start；SQLite unavailable or volume corrupted |
| Q17 | 含糊不清的提问 | 它和另一个比哪个更好？ | 2 | 6/6 | 2657 | 4386 | Project map；Complete project list |
| Q18 | 英文提问 | What is this portal, and which projects should I start with? | 10 | 54/54 | 3758 | 9639 | Project map；Armorial-Core (identity core)；Armorial-WebUI (account portal)；MatchCoreArena-Server (matchmaking core)；Avalon (Rusted Warfare server) |
| Q19 | 英文提问 | Can you explain what Armorial is and how it relates to Minecraft? | 4 | 368/56 | 7713 | 24340 | Identity and skin chain；Armorial-Core (formerly HRPAuth)；Armorial-WebUI (formerly HRPAuth-WebUI)；A4. Q4 comparison (local 12 sections / 6,562 characters; + production remote 8 sections / 1,508 characters)；A4. Q4 comparison (local 12 sections / 6,562 characters; + production remote 8 sections / 1,508 characters) |
| Q20 | 追问式对话 | 它什么时候改名的？ | 2 | 10/10 | 2476 | 3550 | Armorial rename timeline；Service split versus rebrand |
| Q21 | 需主动检索（仓库有、本地资料无） | Armorial-Core 支持哪几类第二因子？ | 3 | 334/12 | 6286 | 14311 | Armorial-Core (formerly HRPAuth)；Armorial rename timeline；Armorial-Core (identity core)；Why Armorial；CoreMatch/Armorial-Core README |
| Q22 | 需主动检索（仓库有、本地资料无） | Scribe 的 roadmap 里 M0–M7 各自做到哪一步？ | 3 | 66/66 | 6222 | 11051 | Scribe；Scribe Roadmap；Scribe (lazy account migration)；Scribe Roadmap；M0：契约冻结与设计评审 |
| Q23 | 需主动检索（仓库有、本地资料无） | Cupbearer-WebUI 首次使用向导的七步分别是什么？ | 3 | 2/2 | 4649 | 13243 | Cupbearer (formerly HA-Services-Deployer)；Cupbearer-WebUI (formerly HA-Services-MaintenanceView)；Cupbearer-WebUI (deployment console)；Wizard (`frontend/src/WizardView.tsx` + `frontend/src/wizard/`)；Wizard (`frontend/src/WizardView.tsx` + `frontend/src/wizard/`) |
| Q24 | 需主动检索（仓库有、本地资料无） | Cascade 决定一个连接去哪个后端时，路由优先级是什么？ | 5 | 5/5 | 4890 | 12194 | Cascade；Cascade plugin template (route-watcher)；Quick start: writing a Cascade plugin；Avalon versus MatchCoreArena-Server；Rusted Warfare and matchmaking chain |
| Q25 | 需主动检索（仓库有、本地资料无） | Silo40 有哪些好结局？各自的成立方向是什么？ | 5 | 8/8 | 6137 | 11066 | Silo40；Silo40 README；Silo40 documentation；G9 Duration-window volume narrative review — ✅ cleared (2026-11-29)；2.4 Documentation |
| Q26 | 需主动检索（外部产品，本地仅词面相关） | Open WebUI 的系统提示为什么重？ | 6 | 119/119 | 3830 | 9352 | Sources；2.1 What each request actually carries；2.1 What each request actually carries；2.1 What each request actually carries；2.1 What each request actually carries |
