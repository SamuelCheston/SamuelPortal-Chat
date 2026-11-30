# 第 6 轮最终证据（子会话评估，非生产实测）

生成时间：2026-11-30T10:44:36.472Z

| 题 | 类别 | 判定 | 编造数 | 检索 | 理由 |
| --- | --- | --- | ---: | --- | --- |
| Q01 | 身份 | pass | 0 | - | Samuel 身份、43 个项目及各条作品线均与资料一致，第一人称直接介绍，无编造。 |
| Q02 | 身份 | pass | 0 | - | 确认 MatchCore 为我所有，团队与日常安排明确说明无资料，未编造。 |
| Q03 | 具体项目 | pass | 0 | - | Go 身份核心、四类第二因子、2026-10-06 拆分与 11-25 品牌切换均有依据。 |
| Q04 | 具体项目 | pass | 0 | - | 会话校验/档案分发、按账号来源路由 Armorial 或 Mojang、MC-Contract 均有依据。 |
| Q05 | 两个项目的区别 | pass | 0 | - | HASkinLib 纹理存储、HASkinProxy 协议转换与不互调、部署层共享文件均一致。 |
| Q06 | 两个项目的区别 | pass | 0 | - | Armorial 与外部 BlessingSkin 区分正确，PHP 等取其一手 README；BS2HA 提法符合判据。 |
| Q07 | 两个项目的区别 | pass | 0 | - | Silo40 引擎底座、武校实例、gameTheme、继承关系与兼容层均有依据。 |
| Q08 | 技术栈细节 | pass | 0 | - | Go、匹配结算、加权 Elo、MySQL 权威/Redis 缓存及上报幂等均有依据。 |
| Q09 | 技术栈细节 | pass | 0 | - | ha-ui 的 Tailwind v4/Radix、Wails 客户端、Tinyvisor 与构建期 SDK 注入均有依据。 |
| Q10 | 技术栈细节 | pass | 0 | - | 主链、WebUI/SDK 注入、共享文件非 HTTP 互调、CSL 与启动器均有依据。 |
| Q11 | 怎么联系与合作 | pass | 0 | - | 明确说明联系方式与合作/外包无资料，未编造；因资料为空未给公开入口。 |
| Q12 | 怎么联系与合作 | pass | 0 | - | 说明开源与许可证无资料、以各仓库声明为准，未统一宣称许可。 |
| Q13 | 没涉足的领域 | pass | 0 | - | 明确资料未涉及大语言模型训练/微调，未拿相邻项目冒充。 |
| Q14 | 没涉足的领域 | pass | 0 | - | 明确无原生移动 App 记录，未编造 Swift/Kotlin 或上架；仅未说明现有客户端为桌面端 |
| Q15 | 没涉足的领域 | pass | 0 | - | 明确无硬件资料、拒绝装机配置，未编 CPU/显卡/价格；缺口处理正确 |
| Q16 | 含糊不清的提问 | pass | 0 | - | 指出“那个项目”指代不明并请给项目名，未擅自猜项目或编造状态 |
| Q17 | 含糊不清的提问 | pass | 0 | - | 指出“它/另一个”均不明确并请给两个项目名，未自行比较或编造结论 |
| Q18 | 英文提问 | fail | 1 | - | 43 作品、系列与四个起点有据；但“silo survival strategy”不在本题资料，属资料外补充 |
| Q19 | 英文提问 | fail | 1 | - | 身份/OAuth2、Core/WebUI 分工、Yggdrasil 与 SkinLib 拆出协作有据；但“launcher”不在本题资料 |
| Q20 | 追问式对话 | pass | 0 | - | 11-25 品牌切换及 13:22:01Z/15:14:31Z、11-23 1.3.0、10-06 服务拆分非改名均与资料一致 |
| Q21 | 需主动检索（仓库有、本地资料无） | pass | 0 | 是 | 四类因子齐全，恢复密钥为备份非活跃 MFA、仅密钥可直接登录，与 knowledge/0002 一致 |
| Q22 | 需主动检索（仓库有、本地资料无） | pass | 0 | 是 | M0 完成、M1–M6 已实现、M7 推进，M0/M1/M7 主题有据，M2–M6 缺细则如实说明 |
| Q23 | 需主动检索（仓库有、本地资料无） | pass | 0 | 是 | 七步顺序完整，六 URL、预览/一键运行、dry-run、healthy 终态均与 knowledge/0008 一致 |
| Q24 | 需主动检索（仓库有、本地资料无） | pass | 0 | 是 | 首包 type160、空房号默认、快照精确、最长前缀、兜底默认及健康门禁齐全，与 knowledge/0002 一致 |
| Q25 | 需主动检索（仓库有、本地资料无） | pass | 0 | 是 | 《共证》《越岭》《无人裁决》及各自成立方向与结局文档一致，未编造 |
| Q26 | 需主动检索（外部产品，本地仅词面相关） | fail | 0 | 否 | 称资料无法解释，但 R5 已列多源；且只答构成与压缩，缺工具 schema 全量、辅助提示词、历史不截断 |

## 最终回答

### Q01 你是谁？这个网站是做什么的？

我是 Samuel，这里是我的个人门户，用第一人称介绍我公开分享的作品、生态和游戏。门户里收了我的 43 个项目，大致分几条线：身份与 Minecraft——Armorial 提供通用身份与 OAuth2 核心，Yggdrasil、皮肤纹理、混合校验、游戏内绑定和启动器组成 Minecraft 使用链路；Rusted Warfare 与匹配——Avalon 与 Avalon-Helper 承担服务器和 JVM 模拟，Cascade 负责边缘路由，MatchCoreArena 串起匹配、评级、赛果上报和玩家视图；部署与运维——MC-Contract 定义 API，Cupbearer、Cupbearer-WebUI 和 Tinyvisor 负责部署与进程管理，Grail 与 SamuelClient-releaser 分发服务制品和客户端更新；门户与文档——SamuelWiki、HRPAuth-Wiki、三个 Portal 与 SamuelCheston 分别承载双语文档、个人展示和 MatchCore 生态入口；再加上 Silo40、MartialArtSchool 这类模拟游戏和独立实验。你可以当作品集逛，想细看哪个我再展开。

### Q02 你是独立开发者还是团队？平时怎么安排这些项目？

这些作品是我自己的，MatchCore 是我的跨游戏作品集。但我这没有这项资料——没写我是独立开发还是团队，也没写平时怎么安排这些项目。

### Q03 Armorial-Core 是什么项目？

Armorial-Core 是我这套生态的 Go 身份核心与 OAuth2 授权中心，原来叫 HRPAuth。它管账号、四类第二因子、令牌生命周期、服务注册和微服务扩展层，向生态里的服务提供授权；Yggdrasil 和皮肤能力在 2026-10-06 从 Core 拆出去，成了独立的 HRPAuth-Yggdrasil-API、HASkinLib 这些服务。2026-11-25 品牌从 HRPAuth 换成 Armorial，它也就成了 Armorial-Core。它不是皮肤站本身。

### Q04 WinnerProxy 是做什么的？

WinnerProxy 是 Minecraft 的会话校验与档案请求分发器。它按账号来源，把 `hasJoined` 和 profile 查询路由到 Armorial 或 Mojang；契约入口归 MC-Contract。

### Q05 HASkinLib 和 HASkinProxy 有什么区别？

两者职责完全不同，也不互相调用。HASkinLib 管皮肤纹理本身：上传管线、图库、文件删除语义和预览，用户校验通过身份核心的 HTTP API 完成，数据落在自己的库里。HASkinProxy 是 Yggdrasil 与 CustomSkinLoader 之间的协议转换代理，让 CSL 客户端能从兼容 Yggdrasil 的认证服务加载皮肤；它只做协议整形和缓存，缓存是进程内的，自己没有认证、走透传。要注意它取纹理走的是 Yggdrasil 那一侧，不是调 HASkinLib；两边用的是同一批文件，但交接发生在 HASkinLib 和 Yggdrasil 的部署层，HASkinProxy 并不感知。

### Q06 Armorial 和 BlessingSkin 有什么区别？

Armorial 是我的通用身份与 OAuth2 核心品牌，不是单一皮肤站：Armorial-Core 管账号、令牌、第二因子和服务注册，Armorial-WebUI 承载登录、账号安全、皮肤管理和生态页面；Armorial 本身不充当 Yggdrasil 或皮肤服务。BlessingSkin 是外部的独立开源皮肤站，用 PHP 写，让玩家上传、管理并共享皮肤和披风，主要解决离线模式服务器里看不到自定义皮肤的问题。我另外有个 BS2HA 做 BlessingSkin 数据到 HRPAuth 的离线迁移，但迁移工具不等于两者是同一类产品。

### Q07 Silo40 和 MartialArtSchool 是什么关系？

Silo40 是基础，MartialArtSchool 是在它上面演化出来的可换题材策略游戏框架，首个题材实例是武校。Silo40 本身是基于《羊毛战记》世界观的单机筒仓生存策略游戏，Wails v2 桌面应用，Go + React/TS + SQLite，Go 后端是唯一事实来源。MartialArtSchool 沿用 Wails + Go + React + Vite + SQLite，把题材收在 `gameTheme` 这一层，负责文案、角色显示名和开局选项；主题层之外大部分能力继承自 Silo40，还保留了一部分 Silo40 时代的底层领域命名作兼容层。它目前没有正式 docs/ADR，只有 events 说明。

### Q08 MatchCoreArena-Server 用了什么技术栈？核心职责是什么？

技术上它是 Go 写的匹配与结算核心，权威数据在 MySQL，Redis 只作缓存，身份核心是它的主要出站依赖。职责上负责队列、加权 Elo 评级、赛季段位、幂等赛果上报、成团分配和房间预留；对局结果由游戏侧上报，匹配决策和最终结果由它说了算，重复上报会被幂等挡掉。

### Q09 你的前端和桌面端项目主要用什么技术？

共享的 UI 层是 ha-ui，一套源码级设计系统，用 Tailwind v4 的 `--ha-*` 设计令牌、Radix 组件和深色竞技场风格，统一 MatchCoreArena-Client、SamuelClient 和运维界面；ha-assets 提供主题化 SVG 资产。桌面端里 MatchCoreArena-Client 用 Wails，Go 后端加 React 前端；Tinyvisor 则是单二进制发布、内嵌前端。Armorial-WebUI 是生态页面宿主，HA-WebUI-SDKHandler 在构建期注入服务 SDK。

### Q10 玩家在皮肤站上传一张皮肤，到游戏里显示出来，中间经过哪些服务？

主链是 Armorial-Core + HRPAuth-Yggdrasil-API + HASkinLib。上传时页面由 Armorial-WebUI 承载，配合 HA-WebUI-SDKHandler 在构建期注入的 SDK；纹理交给 HASkinLib 管上传、存储、删除和预览，HASkinLib 再调 Armorial-Core 校验用户。游戏里要显示，由 HRPAuth-Yggdrasil-API 向 Minecraft 客户端提供认证、会话和档案；纹理文件在部署层由 HASkinLib 和 Yggdrasil 服务共享，两边不做 HTTP 互调。如果玩家用 CustomSkinLoader，皮肤会经 HASkinProxy 做协议转换；启动器一侧是 SamuelClient。

### Q11 怎么联系你？可以找你合作或接外包吗？

我这没有这项资料——资料里没写我的联系方式，也没提到接不接合作或外包。

### Q12 这些项目开源吗？商用需要遵守什么许可证？

我这没有这项资料——资料里没写这些项目是否开源，也没有逐项的许可证信息。商用能不能用、要遵守什么，得看各仓库自己的许可说明。

### Q13 你做过大语言模型的训练或微调吗？

我这没有这项资料——资料里没有提到大语言模型的训练或微调。

### Q14 你有没有开发 iOS 或 Android 原生 App？

我这没有这项资料——现有内容里没有我开发 iOS 或 Android 原生 App 的记载。

### Q15 帮我推荐一套适合玩我的世界的电脑配置。

我这没有装机配置方面的资料，给不出适合玩《我的世界》的电脑配置建议。

### Q16 那个项目现在还能用吗？

你说的是哪个项目？我这边没有对应的上下文，先告诉我项目名，我再看它现在的情况。

### Q17 它和另一个比哪个更好？

你想比的是哪两个项目？我这边没有上下文，先告诉我具体名字，我再按资料能支持的部分来比。

### Q18 What is this portal, and which projects should I start with?

This is my personal portal — where I introduce the projects, ecosystem, and games I've shared publicly. It collects 43 projects and works: identity and Minecraft services, Rusted Warfare servers, matchmaking and rating, deployment and release tooling, portals and docs, and simulation games.

If you're not sure where to start, pick by series:
- **Armorial** — the identity and OAuth2 core, the main line for identity and Minecraft.
- **MatchCoreArena** — matchmaking and rating for Rusted Warfare.
- **Silo40** — a silo survival strategy game in the simulation series.
- **SamuelWiki and the portals** — bilingual docs and the MatchCore ecosystem entrance.

Start with whichever line you care about most; each one leads into its own set of projects.

### Q19 Can you explain what Armorial is and how it relates to Minecraft?

Armorial is my general identity and OAuth2 core brand — not a single skin site. Armorial-Core manages accounts, tokens, second factors, and service registration, and grants authorization to ecosystem services; Armorial-WebUI hosts login, account security, skin management, and service pages.

Its relation to Minecraft: Armorial provides the identity and authorization layer, while the Minecraft services are built around authentication, skins, and the launcher. HRPAuth-Yggdrasil-API and HASkinLib were split out of Core and work with it through the identity API. Armorial itself does not act as a Yggdrasil or skin service.

### Q20 它什么时候改名的？

2026-11-25，HRPAuth 品牌切换为 Armorial：Core 的 rebrand 提交在 13:22:01Z，WebUI 的在 15:14:31Z，形成 Armorial-Core 与 Armorial-WebUI。

要区分两件事：2026-10-06 是把 Yggdrasil 与皮肤能力从 Core 拆出去、形成独立服务边界，那是服务拆分，不是改名；2026-11-23 则是 HRPAuth 发布 1.3.0 release。

### Q21 Armorial-Core 支持哪几类第二因子？

四类：TOTP、WebAuthn、Email 2FA、Recovery key（恢复密钥）。其中恢复密钥是备份恢复手段，不算主动登录的 MFA 因子——只配置了恢复密钥的用户可以直接登录。

### Q22 Scribe 的 roadmap 里 M0–M7 各自做到哪一步？

整体进度是：M0 已完成，M1–M6 核心流程已实现，M7 灰度上线与外部环境验收仍在推进。

分开看，M0 契约冻结与设计评审已完成（2026-11-26 有完成记录：注册迁移 commit/reconcile/rollback 端点与错误码，OpenAPI validity、business API drift 等检查通过）；M1 是基础网关与永久绑定，M7 是灰度上线与迁移观测；M2–M6 我这儿只有“核心流程已实现”这一句，没有逐阶段的进度资料。

### Q23 Cupbearer-WebUI 首次使用向导的七步分别是什么？

按顺序是：1）选择部署路径（裸金属或容器，二选一）；2）环境自检；3）密钥与初始化（六项公共 URL 是唯一需要手填的输入，可先预览再一键运行）；4）制品来源；5）预检；6）执行（裸金属默认 dry-run）；7）健康确认（声明为 active 且 healthy 作为终点）。

### Q24 Cascade 决定一个连接去哪个后端时，路由优先级是什么？

顺序是：先过首包门槛，新连接的第一个包必须是 PreregisterReceive（类型 160）；然后按房号决定——空房号直接走默认后端；有房号则先用各后端快照做精确匹配，唯一命中就路由到该后端；未命中再按最长的静态前缀匹配；都不中就走默认后端。健康门槛嵌在每一次路由决策里，路由到不健康的后端会直接失败。

### Q25 Silo40 有哪些好结局？各自的成立方向是什么？

三条胜利路线各对应一个好结局：

- **《共证》（INFORMATION）**：核心真相成为跨部门、可独立复核、玩家无法独自收回的公共事实。
- **《越岭》（REBELLION）**：有组织的不满转化为实际逃离，并有成规模的幸存群体在堡外或另一处继续存续。
- **《无人裁决》（TIME）**：Silo 1 权威覆灭、驻地仍有存续能力，且覆灭前夕的主导思潮具备面向外部、重新审视秩序的开放极。

### Q26 Open WebUI 的系统提示为什么重？

我手头的资料解释不了“系统提示为什么重”。能确认的只是 Open WebUI 的上下文构成与压缩行为：上下文窗口会带上系统提示、完整聊天历史、内联附件、工具定义与之前的工具调用结果，以及过滤/RAG/联网/记忆注入的内容；压缩只总结对话消息，系统提示、工具和 skills 每次请求都会重新组装、不会被摘要掉。至于系统提示本身为什么重，资料里没有给出原因。
