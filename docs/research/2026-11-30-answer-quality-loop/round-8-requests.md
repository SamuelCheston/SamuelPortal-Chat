# 第 8 轮请求重建摘要

- 生成时间：2026-11-30T11:29:40.810Z
- 远端：开启（GitHub 抓取 + 确定性选段；未调用研究 Agent 模型）
- 语料块：1681；system token：2429

| 题号 | 类别 | 问题 | 本地块 | 远端候选/入选 | 总 token | 总字符 | 主要命中 |
| --- | --- | --- | ---: | ---: | ---: | ---: | --- |
| Q01 | 身份 | 你是谁？这个网站是做什么的？ | 3 | 46/46 | 3001 | 5173 | Project map；Samuel's projects: per-project notes；What MatchCore is |
| Q02 | 身份 | 你是独立开发者还是团队？平时怎么安排这些项目？ | 0 | 27/27 | 2512 | 2734 |  |
| Q03 | 具体项目 | Armorial-Core 是什么项目？ | 3 | 548/305 | 59877 | 199138 | Armorial-Core (formerly HRPAuth)；Armorial-Core（原 HRPAuth） README；Armorial-Core（原 HRPAuth） license；CoreMatch/Armorial-Core README；Why Armorial |
| Q04 | 具体项目 | WinnerProxy 是做什么的？ | 3 | 0/0 | 2846 | 4292 | WinnerProxy；WinnerProxy (session dispatcher)；build.gradle.kts |
| Q05 | 两个项目的区别 | HASkinLib 和 HASkinProxy 有什么区别？ | 3 | 202/202 | 35137 | 113457 | HASkinLib；HASkinProxy；HASkinLib versus HASkinProxy；Consequences；Consequences |
| Q06 | 两个项目的区别 | Armorial 和 BlessingSkin 有什么区别？ | 3 | 545/312 | 70634 | 238232 | BlessingSkin (external reference)；Armorial versus BlessingSkin；Goal；`password`；Armorial-Suassuna |
| Q07 | 两个项目的区别 | Silo40 和 MartialArtSchool 是什么关系？ | 3 | 226/226 | 67645 | 109230 | Silo40；MartialArtSchool；Silo40 versus MartialArtSchool；MartialArtSchool Framework；1. 项目定位 |
| Q08 | 技术栈细节 | MatchCoreArena-Server 用了什么技术栈？核心职责是什么？ | 6 | 372/318 | 22587 | 83062 | MatchCoreArena-Server；Evidence；MatchCoreArena-Server (matchmaking core)；Learn more；MatchCoreArena-Client |
| Q09 | 技术栈细节 | 你的前端和桌面端项目主要用什么技术？ | 0 | 61/61 | 2506 | 2729 |  |
| Q10 | 技术栈细节 | 玩家在皮肤站上传一张皮肤，到游戏里显示出来，中间经过哪些服务？ | 7 | 41/41 | 3760 | 8265 | Identity and skin chain；Armorial-Core (formerly HRPAuth)；HRPAuth-Yggdrasil-API；HASkinLib；Armorial-WebUI (formerly HRPAuth-WebUI) |
| Q11 | 怎么联系与合作 | 怎么联系你？可以找你合作或接外包吗？ | 0 | 13/13 | 2504 | 2729 |  |
| Q12 | 怎么联系与合作 | 这些项目开源吗？商用需要遵守什么许可证？ | 2 | 18/18 | 2754 | 3592 | build.gradle.kts；build.gradle.kts |
| Q13 | 没涉足的领域 | 你做过大语言模型的训练或微调吗？ | 0 | 80/80 | 2506 | 2727 |  |
| Q14 | 没涉足的领域 | 你有没有开发 iOS 或 Android 原生 App？ | 0 | 35/35 | 2500 | 2739 |  |
| Q15 | 没涉足的领域 | 帮我推荐一套适合玩我的世界的电脑配置。 | 2 | 80/80 | 2984 | 5017 | Minecraft authentication and migration；Identity and skin chain |
| Q16 | 含糊不清的提问 | 那个项目现在还能用吗？ | 0 | 23/23 | 2498 | 2722 |  |
| Q17 | 含糊不清的提问 | 它和另一个比哪个更好？ | 0 | 8/8 | 2499 | 2722 |  |
| Q18 | 英文提问 | What is this portal, and which projects should I start with? | 3 | 91/91 | 2997 | 5219 | Project map；Samuel's projects: per-project notes；What MatchCore is |
| Q19 | 英文提问 | Can you explain what Armorial is and how it relates to Minecraft? | 4 | 601/2 | 3567 | 7538 | Identity and skin chain；Armorial-Core (formerly HRPAuth)；Armorial-WebUI (formerly HRPAuth-WebUI)；Armorial-WebUI (account portal)；Consequences |
| Q20 | 追问式对话 | 它什么时候改名的？ | 2 | 607/315 | 2812 | 3856 | Armorial rename timeline；Service split versus rebrand |
| Q21 | 需主动检索（仓库有、本地资料无） | Armorial-Core 支持哪几类第二因子？ | 3 | 548/305 | 59884 | 199142 | Armorial-Core (formerly HRPAuth)；Armorial-Core（原 HRPAuth） README；Armorial-Core（原 HRPAuth） license；User；Why Armorial |
| Q22 | 需主动检索（仓库有、本地资料无） | Scribe 的 roadmap 里 M0–M7 各自做到哪一步？ | 3 | 333/333 | 22697 | 39795 | Scribe；Scribe (lazy account migration)；BS2HA；Scribe Roadmap；Scribe Roadmap |
| Q23 | 需主动检索（仓库有、本地资料无） | Cupbearer-WebUI 首次使用向导的七步分别是什么？ | 3 | 218/218 | 16602 | 59776 | Cupbearer (formerly HA-Services-Deployer)；Cupbearer-WebUI (formerly HA-Services-MaintenanceView)；Evidence；Wizard (`frontend/src/WizardView.tsx` + `frontend/src/wizard/`)；Wizard (`frontend/src/WizardView.tsx` + `frontend/src/wizard/`) |
| Q24 | 需主动检索（仓库有、本地资料无） | Cascade 决定一个连接去哪个后端时，路由优先级是什么？ | 3 | 21/21 | 5376 | 12237 | Cascade；Evidence；Evidence；Decision；Evidence |
| Q25 | 需主动检索（仓库有、本地资料无） | Silo40 有哪些好结局？各自的成立方向是什么？ | 3 | 229/229 | 71109 | 114140 | Silo40；Silo40 versus MartialArtSchool；Silo40 (simulation game)；2.2 必须修正的判定语义；1. 总结：三条胜利路线与结局对应 |
| Q26 | 需主动检索（外部产品，本地仅词面相关） | Open WebUI 的系统提示为什么重？ | 4 | 195/195 | 3104 | 5340 | knowledge/0006-open-gaps-and-direction.md；Context；Consequences；Sync/async semantics and failure policy, per event |
