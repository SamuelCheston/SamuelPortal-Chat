---
title: Samuel 项目进一步参考
url: https://github.com/SamuelCheston/SamuelPortal-Chat/blob/main/content/references/project-further.md
publishedAt: 2026-11-29
summary: 我的单个项目进一步参考，用简洁段落说明职责、上下游、当前状态与继续探索的项目入口。
tags: 项目进一步参考, ADR, 知识库, Wiki, API 契约, roadmap, runbook
lang: zh
status: temporary
canonical: project-further.en.md
---

# Samuel 项目进一步参考

本文件是《Samuel 的项目目录》的第二层参考。明确询问某个项目时，用一段话介绍它的职责、上下游和当前状态；需要继续深入时，再从项目入口进入对应仓库。

## ha-ui
定位：MatchCore 桌面工具链的源码级设计系统。
进一步：为 MatchCoreArena-Client、SamuelClient 和运维面板提供 Tailwind v4 `--ha-*` 令牌、Radix 交互原语、Lucide 图标封装与深色竞技场风格；它是私有源码包，不是 npm 主题包。
项目入口：[仓库 README](https://github.com/CoreMatch/ha-ui/blob/main/README.md)

## ha-assets
定位：MatchCoreArena-Client 与 SamuelClient 的共享 SVG 视觉词汇。
进一步：104 个 SVG 映射为 48 个稳定 ID，覆盖图标、状态、流程、段位、图案和品牌图；通过 `currentColor` 与 `--ha-*` 变量跟随宿主主题，附带 manifest 和联系表。
项目入口：[README](https://github.com/SamuelCheston/ha-assets/blob/main/README.md) · [资产 manifest](https://github.com/SamuelCheston/ha-assets/blob/main/manifest.json)

## Armorial-WebUI（原 HRPAuth-WebUI）
定位：Armorial 的双语账号门户与生态页面容器。
进一步：提供登录、账号安全、皮肤管理和生态服务页面；SDK 在构建期注入，不做运行时加载，并通过双后端配置连接身份核心与皮肤服务。当前知识入口位于默认分支 `104`。
项目入口：[知识库](https://github.com/CoreMatch/Armorial-WebUI/tree/104/knowledge) · [README](https://github.com/CoreMatch/Armorial-WebUI/blob/104/README.md)

## Armorial-Core（原 HRPAuth）
定位：生态的 Go 身份核心与 OAuth2 授权中心。
进一步：管理账号、四类第二因子、令牌生命周期、服务注册和微服务扩展层；Yggdrasil 与皮肤服务已拆出。知识库记录架构、配置迁移、内部校验和单二进制/容器部署。
项目入口：[知识库](https://github.com/CoreMatch/Armorial-Core/tree/main/knowledge) · [README](https://github.com/CoreMatch/Armorial-Core/blob/main/README.md)

## HA-WebUI-SDKHandler
定位：Armorial 前端 SDK 的构建聚合器。
进一步：轮询托管 SDK 包，把扩展注入 WebUI 模板并重新编译、发布静态产物；知识库同时记录 `npm install` 策略偏差，以及发布过程非原子且缺少回滚的已知边界。
项目入口：[知识库](https://github.com/CoreMatch/HA-WebUI-SDKHandler/tree/main/knowledge) · [README](https://github.com/CoreMatch/HA-WebUI-SDKHandler/blob/main/README.md)

## HRPAuth-Backend-PHP
定位：PHP 时代的已归档后端。
进一步：保留旧 MVC 骨架、Yggdrasil 模块、接口分析和数据库结构，是 HRPAuth-Legacy 的开发/测试双通道前身；当前默认分支为 `525`，不再代表现役架构。
项目入口：[历史 docs](https://github.com/CoreMatch/HRPAuth-Backend-PHP/tree/525/docs) · [README](https://github.com/CoreMatch/HRPAuth-Backend-PHP/blob/525/README.md)

## HRPAuth-Legacy
定位：PHP 后端的冻结历史快照。
进一步：保存旧 `zggdrasilapi` 前置控制器、MySQL 结构、入口布局和 Vite 前端；知识库把它定位为 Go 核心出现前的历史档案，不适合作为当前服务边界参考。
项目入口：[知识库](https://github.com/CoreMatch/HRPAuth-Legacy/tree/main/knowledge) · [docs](https://github.com/CoreMatch/HRPAuth-Legacy/tree/main/docs)

## HRPAuth-Yggdrasil-API
定位：面向 Minecraft 客户端的 Yggdrasil 微服务。
进一步：从身份核心拆出，负责标准认证、会话和档案协议，账号校验委托给 Armorial-Core；知识库记录服务边界、游戏数据归属、会话续期和仍在推进的解耦审计。
项目入口：[知识库](https://github.com/CoreMatch/HRPAuth-Yggdrasil-API/tree/main/knowledge) · [README](https://github.com/CoreMatch/HRPAuth-Yggdrasil-API/blob/main/README.md)

## Scribe
定位：旧 Yggdrasil 用户向 Armorial 迁移的惰性网关。
进一步：对旧上游透明代理，首次认证竞速后建立永久绑定并固定胜出新上游；密码不落库，迁移结果未明前阻断后续操作。roadmap 显示 M0–M6 核心已完成，M7 灰度上线和外部验收仍推进。
项目入口：[ADR](https://github.com/CoreMatch/Scribe/blob/main/docs/adr/ADR-0001-lazy-migration.md) · [知识库](https://github.com/CoreMatch/Scribe/tree/main/docs/knowledge) · [roadmap](https://github.com/CoreMatch/Scribe/blob/main/docs/roadmap.md) · [runbook](https://github.com/CoreMatch/Scribe/blob/main/docs/runbook.md)

## WinnerProxy
定位：Minecraft 会话校验与档案请求分发器。
进一步：按账号来源把 `hasJoined` 和 profile 查询路由到 Armorial 或 Mojang。知识库记录了服务范围、三阶段校验、上游漂移和遗留死调用，契约入口归 MC-Contract。
项目入口：[知识库](https://github.com/CoreMatch/WinnerProxy/tree/main/knowledge) · [README](https://github.com/CoreMatch/WinnerProxy/blob/main/README.md)

## HASkinLib
定位：HA 生态的皮肤纹理存储与预览服务。
进一步：负责上传管线、图库、文件删除语义和独立数据库迁移，用户校验通过身份核心 HTTP API 完成；与 HASkinProxy 是不同职责，不相互调用。
项目入口：[知识库](https://github.com/CoreMatch/HASkinLib/tree/main/knowledge) · [API 文档](https://github.com/CoreMatch/HASkinLib/blob/main/docs/skinlib-api.md)

## HASkinProxy
定位：Yggdrasil 与 CustomSkinLoader 之间的协议转换代理。
进一步：让 CSL 客户端从兼容 Yggdrasil 的认证服务加载皮肤；项目知识库说明当前主线在默认分支 `10426`，`main` 已归档，且不能与负责纹理存储的 HASkinLib 混同。
项目入口：[知识库](https://github.com/CoreMatch/HASkinProxy/tree/10426/knowledge) · [README](https://github.com/CoreMatch/HASkinProxy/blob/10426/README.md)

## SamuelClient
定位：Wails 跨平台 Minecraft 启动器。
进一步：管理 Vanilla、Fabric、Forge 配置和 Java 环境，支持离线与 Armorial/HRPAuth 登录；知识库记录了 HRPAuth 登录流、本地 HTTP 边界、契约零覆盖以及微软登录草案。
项目入口：[知识库](https://github.com/CoreMatch/SamuelClient/tree/main/knowledge) · [README](https://github.com/CoreMatch/SamuelClient/blob/main/README.md)

## HRPAuth-Velocity（原 HRPAuth-Spigot）
定位：Velocity 代理端的身份注册、认领与管理插件。
进一步：虽沿用 `HRPAuth` 名称，实际目标运行时是 Velocity；管理与绑定操作经 Yggdrasil API 中继，服务间鉴权使用 OAuth2 client credentials。
项目入口：[知识库](https://github.com/CoreMatch/HRPAuth-Velocity/tree/main/knowledge) · [README](https://github.com/CoreMatch/HRPAuth-Velocity/blob/main/README.md)

## PHP-zggdrasil-mock
定位：早期 PHP Yggdrasil 模拟服务。
进一步：配 MySQL 演示数据供历史联调，职责已由 Go 版 HRPAuth-Yggdrasil-API 取代；知识库明确其仅作归档，不应作为当前协议权威。
项目入口：[知识库](https://github.com/CoreMatch/PHP-zggdrasil-mock/tree/main/knowledge) · [README](https://github.com/CoreMatch/PHP-zggdrasil-mock/blob/main/README.md)

## PHP-yggdrasil-api-debugger
定位：已归档的 Yggdrasil API 调试工作台。
进一步：通过单页表单和 `proxy.php` 中继发送请求并展示原始响应；知识库记录其端点覆盖已经与当前契约漂移，内嵌分析描述的是旧 PHP 单体。
项目入口：[知识库](https://github.com/CoreMatch/PHP-yggdrasil-api-debugger/tree/main/knowledge) · [README](https://github.com/CoreMatch/PHP-yggdrasil-api-debugger/blob/main/README.md)

## Avalon
定位：Rusted Warfare 的 Go 专用服务器运行时。
进一步：承担网关、房间、控制台和协议联网，将游戏模拟交给外部 JVM Helper 子进程并做崩溃隔离；提供签名插件体系。README 明确它是非官方服务端，真实对局依赖 Helper。
项目入口：[Helper 协议](https://github.com/CoreMatch/Avalon/blob/main/docs/HELPER-PROTOCOL.md) · [运维文档](https://github.com/CoreMatch/Avalon/blob/main/docs/OPERATIONS.md) · [插件文档](https://github.com/CoreMatch/Avalon/tree/main/docs/plugins)

## Avalon-Helper
定位：Avalon 的 Kotlin JVM 游戏模拟伴生进程。
进一步：以严格 v4 握手的 stdin/stdout JSON 线协议驱动 RW 引擎，分离协议输出与引擎日志，并保留 ASM 引擎加载能力；本身不是独立服务器。当前默认分支为 `master`。
项目入口：[README](https://github.com/CoreMatch/Avalon-Helper/blob/master/README.md) · [血缘说明](https://github.com/CoreMatch/Avalon-Helper/blob/master/docs/LINEAGE-COPYCAT.md)

## Cascade
定位：Rusted Warfare 群组服务器的边缘反向代理。
进一步：按精确房号、最长前缀和默认规则路由多后端，校验 Armorial 绑定 JWT，支持明文与 mTLS 传输，并用 `/rooms`、`/goto` 隐藏后端地址；八篇知识资料和签名插件体系已建立，README 声明尚未获得生产验证。
项目入口：[知识库](https://github.com/CoreMatch/Cascade/tree/main/knowledge) · [插件文档](https://github.com/CoreMatch/Cascade/tree/main/docs/plugins)

## MCA-Cascade
定位：Cascade 与 MatchCoreArena 之间的分配决策集成。
进一步：纯标准库 Go 客户端和路由决策库，以 OPS Bearer 令牌查询成团分配并产出可测试的纯函数决策；包含 stub 与场景脚本，但仓库描述仍标记为脚手架，不是可直接部署的完整 Cascade 插件。
项目入口：[README](https://github.com/CoreMatch/MCA-Cascade/blob/main/README.md) · [集成说明](https://github.com/CoreMatch/MCA-Cascade/tree/main/integration)

## RW-Mod-Injector
定位：进入 Rusted Warfare 房间前装配声明模组的 Linux Java agent。
进一步：提供 SHA-256 与尺寸校验、严格 ZIP 路径防护、装配前快照恢复和 `/inj` 热重载；README 明确不绕过反作弊，完整性检查也不认证发布者，Cascade 交付未经生产验证。
项目入口：[知识卡](https://github.com/CoreMatch/RW-Mod-Injector/tree/main/knowledge) · [部署文档](https://github.com/CoreMatch/RW-Mod-Injector/blob/main/deployment.md) · [开发文档](https://github.com/CoreMatch/RW-Mod-Injector/blob/main/development.md)

## MatchCoreArena-Server
定位：MatchCoreArena 的 Go 匹配与结算核心。
进一步：处理队列、加权 Elo、赛季段位、幂等赛果上报、成团分配和房间预留；MySQL 是权威数据，Redis 只作缓存，身份核心是主要出站依赖。知识库覆盖评级、上报、分配代理路由和多阶段部署。
项目入口：[知识库](https://github.com/CoreMatch/MatchCoreArena-Server/tree/main/knowledge) · [README](https://github.com/CoreMatch/MatchCoreArena-Server/blob/main/README.md)

## BedwarsRel-MCA
定位：面向 MatchCoreArena 的 BedwarsRel 分叉。
进一步：增加异步赛果快照、上报台账、退避重试、死信限额重放和分配引导进房，当前支持 Minecraft 1.8/1.12；游戏机制继承上游，MatchCore 扩展负责赛果数据流。当前默认分支为 `master`。
项目入口：[知识库](https://github.com/CoreMatch/BedwarsRel-MCA/tree/master/knowledge) · [README](https://github.com/CoreMatch/BedwarsRel-MCA/blob/master/README.md)

## MatchCoreArena-Client
定位：面向玩家的 MatchCoreArena Wails 桌面客户端。
进一步：使用 Go 后端与 React 前端，连接 Arena Server 提供排队、战绩、段位和好友功能；客户端只读取并展示评分，不计算分数或写对局数据，成团后按交接规范把玩家移交给 SamuelClient。
项目入口：[知识库](https://github.com/CoreMatch/MatchCoreArena-Client/tree/main/knowledge) · [README](https://github.com/CoreMatch/MatchCoreArena-Client/blob/main/README.md)

## MatchCoreArena-VelocityGate
定位：Velocity 端的成团玩家路由插件。
进一步：在玩家会话内单次查询 MatchCoreArena 分配，把已组队玩家送到登记后端，并明确区分无分配、服务不可用和查询失败后回退大厅；它是分配路由器，不是负载均衡器，README 声明未做真人客户端生产验证。
项目入口：[README](https://github.com/CoreMatch/MatchCoreArena-VelocityGate/blob/main/README.md) · [简体中文 README](https://github.com/CoreMatch/MatchCoreArena-VelocityGate/blob/main/README.zh-CN.md)

## MC-Contract（原 HA-Contract）
定位：HA/Armorial 生态的跨服务契约中心。
进一步：维护版本化 OpenAPI、统一响应、错误码、锚点约定和漂移检查脚本，覆盖 Avalon、Cascade、Cupbearer、Grail、HASkinLib、MatchCoreArena、Yggdrasil 等服务；各仓库知识库以它为外部行为权威。
项目入口：[API README](https://github.com/CoreMatch/MC-Contract/blob/main/docs/api/README.md) · [OpenAPI 目录](https://github.com/CoreMatch/MC-Contract/tree/main/docs/api/openapi) · [错误码](https://github.com/CoreMatch/MC-Contract/blob/main/docs/api/error-codes.md)

## Tinyvisor
定位：轻量单二进制服务监管面板。
进一步：管理脚本和守护进程，提供重启策略、WebSocket 实时日志、TUI 和 PIN 配对网页访问；Cupbearer 的裸金属编排器可把它作为目标机进程管理器。仓库没有正式根 README，docs 是主要设计资料。
项目入口：[编排集成](https://github.com/SamuelCheston/Tinyvisor/blob/main/docs/orchestrator-integration.md) · [PIN 设计](https://github.com/SamuelCheston/Tinyvisor/blob/main/docs/pairing_pin_design.md) · [密钥轮换](https://github.com/SamuelCheston/Tinyvisor/blob/main/docs/api-key-rotation.md)

## MatchCoreArena-MaintenanceView
定位：MatchCoreArena 的桌面运维控制台。
进一步：基于 Wails v2、React 与 MUI，提供比赛上报、队列与分配查看、排行榜、Elo 模拟、配置备份还原和实时指标；操作经上游 maintenance/OPS 代理端点完成，外向行为以 MC-Contract 为准。
项目入口：[知识库](https://github.com/CoreMatch/MatchCoreArena-MaintenanceView/tree/main/knowledge) · [README](https://github.com/CoreMatch/MatchCoreArena-MaintenanceView/blob/main/README.md)

## BS2HA
定位：BlessingSkin 到 HRPAuth/Armorial 的一次性离线迁移 CLI。
进一步：把旧数据库 dump 与贴图转换为双基线 SQL，提供 TUI 引导、SHA1/RSA 贴图签名和可审计输出；README 说明工具仍可用，但长期迁移路径已推荐由 Scribe 承担。
项目入口：[知识库](https://github.com/CoreMatch/BS2HA/tree/main/knowledge) · [设计文档](https://github.com/CoreMatch/BS2HA/blob/main/docs/design.md) · [README](https://github.com/CoreMatch/BS2HA/blob/main/README.md)

## BlessingSkin（外部参考）
定位：独立的 Minecraft 皮肤站项目，不是 Armorial 生态的组成部分。
进一步：比较两者时应以 BlessingSkin 自己的公开仓库说明其定位和功能，不应把 BS2HA 的迁移关系当成 BlessingSkin 本身的产品边界。
项目入口：[官方仓库](https://github.com/bs-community/blessing-skin-server) · [README](https://github.com/bs-community/blessing-skin-server/blob/main/README.md)

## Cupbearer（原 HA-Services-Deployer）
定位：HA 生态的制品部署编排后端。
进一步：服务 version manifest 与制品，经 Tinyvisor 编排裸金属“下载→symlink→重启→健康检查→回滚”，容器按 digest 回滚；知识库明确服务端不校验 sha256 等安全边界，外部契约由 MC-Contract 管理。
项目入口：[知识库](https://github.com/CoreMatch/Cupbearer/tree/main/knowledge) · [README](https://github.com/CoreMatch/Cupbearer/blob/main/README.md)

## Cupbearer-WebUI（原 HA-Services-MaintenanceView）
定位：Cupbearer 的浏览器运维控制台宿主。
进一步：提供七步初始化向导、预检、部署、回滚和状态查看；凭据留在服务端，配置响应脱敏并采用 fail-closed。知识库明确项目仍属 WIP，当前未编排现网生产流量，也缺少 RBAC。
项目入口：[知识库](https://github.com/CoreMatch/Cupbearer-WebUI/tree/main/knowledge) · [README](https://github.com/CoreMatch/Cupbearer-WebUI/blob/main/README.md)

## Grail
定位：HA 生态的签名制品分发上游。
进一步：使用内容寻址和 Ed25519 签名，支持 ci、candidate、release 三频道、pull-only 分级镜像、yank 与 deprecation；本地容器链已完成 E2E 验证，但 README 声明尚无公共节点，生产行为未验证。
项目入口：[知识库](https://github.com/CoreMatch/Grail/tree/main/knowledge) · [README](https://github.com/CoreMatch/Grail/blob/main/README.md) · [Grail 契约](https://github.com/CoreMatch/MC-Contract/blob/main/docs/api/openapi/grail.yaml)

## SamuelClient-releaser
定位：SamuelClient 的签名 OTA 发布与回滚服务。
进一步：Cloudflare Worker 从 R2 读取稳定 manifest 和平台制品，脚本负责签名发布、回滚与密钥管理；仓库没有正式 README 或知识库，源码、`wrangler.jsonc` 和脚本是当前主要资料。
项目入口：[源码](https://github.com/CoreMatch/SamuelClient-releaser/tree/main/src) · [发布脚本](https://github.com/CoreMatch/SamuelClient-releaser/blob/main/scripts/publish.ts) · [回滚脚本](https://github.com/CoreMatch/SamuelClient-releaser/blob/main/scripts/rollback.ts) · [Wrangler 配置](https://github.com/CoreMatch/SamuelClient-releaser/blob/main/wrangler.jsonc)

## SamuelWiki
定位：HA 生态当前最完整的 VitePress 双语知识库。
进一步：组织 guide、reference、FAQ、changelog、deploy、about 和项目专题，覆盖 HRPAuth、Yggdrasil API、WebUI、HASkinLib、WinnerProxy、MatchCoreArena、SamuelClient 等；适合回答跨项目架构、部署与使用问题。
项目入口：[docs 目录](https://github.com/SamuelCheston/SamuelWiki/tree/main/docs) · [Reference 首页](https://github.com/SamuelCheston/SamuelWiki/blob/main/docs/reference/index.md)

## SamuelPortal-Classic（原 SamuelPortal）
定位：Astro + TypeScript 的前代个人门户与博客。
进一步：包含 about、projects 和写作页面，项目清单集中在 `src/projects.ts`，CI 检查页面链接；README 内容较薄，网站结构需结合源码理解。该清单曾滞后于 GitHub，当前门户 reference 以仓库活动为准。
项目入口：[README](https://github.com/SamuelCheston/SamuelPortal-Classic/blob/main/README.md) · [项目清单源码](https://github.com/SamuelCheston/SamuelPortal-Classic/blob/main/src/projects.ts)

## SamuelPortal-Chat
定位：当前个人门户的 Next.js AI 聊天入口。
进一步：以第一人称回答作品与生态问题，提供本地资料检索、固定技能、双语切换与浏览器本地历史；本文件以及《Samuel 的项目目录》都是它的本地内容资料。
项目入口：[content references](https://github.com/SamuelCheston/SamuelPortal-Chat/tree/main/content/references) · [固定技能](https://github.com/SamuelCheston/SamuelPortal-Chat/blob/main/content/skills/portal-fixed/SKILL.md) · [retrieval 源码](https://github.com/SamuelCheston/SamuelPortal-Chat/blob/main/lib/retrieval.ts)

## MatchCore-Portal
定位：MatchCore 生态的 Astro 双语产品门户。
进一步：为 mcnb.dev 提供两页式着陆入口，向外部服务与文档分流；knowledge 目录以编号 ADR 记录静态栈选型、双语路由、与 SamuelPortal 的分工和手工部署口径。
项目入口：[知识库](https://github.com/CoreMatch/MatchCore-Portal/tree/main/knowledge) · [README](https://github.com/CoreMatch/MatchCore-Portal/blob/main/README.md)

## SamuelCheston
定位：GitHub 个人主页与身份资料仓库。
进一步：当前 README 只保留简短自我介绍和 MatchCore 作者身份，主要价值是统一展示身份与许可说明；没有额外架构或项目文档，属于轻量档案页。
项目入口：[README](https://github.com/SamuelCheston/SamuelCheston/blob/main/README.md)

## HRPAuth-Wiki
定位：`CoreMatch` 组织下独立维护的认证生态双语历史 Wiki。
进一步：围绕 HRPAuth、HASkinProxy、WinnerProxy 等提供架构和概念资料；知识库说明内容早于服务拆分，部分历史叙述已被 SamuelWiki 与 MC-Contract 取代。当前 API 行为以 MC-Contract 和对应服务仓库为准。
项目入口：[知识库](https://github.com/CoreMatch/HRPAuth-Wiki/tree/main/knowledge) · [HRPAuth 架构](https://github.com/CoreMatch/HRPAuth-Wiki/blob/main/HRPAuth/architecture.md)

## AccessibilitiesCore
定位：已归档的无障碍能力服务骨架。
进一步：Go + Gin 最小实现只包含根路由与 `/healthz`，监听 8080；它是早期实验骨架，不是现役无障碍平台，也不提供已部署服务。
项目入口：[README](https://github.com/SamuelCheston/AccessibilitiesCore/blob/main/README.md)

## Sexual-Repression-Calculator
定位：心理量表式自我评估网页的 fork。
进一步：React/TypeScript 与 rsbuild 构建，快测 39 题、完整 117 题，数据在浏览器本地处理，并保留 Cloudflare Pages 部署配置；这是基于上游项目的分支。
项目入口：[README](https://github.com/SamuelCheston/Sexual-Repression-Calculator/blob/main/README.md)

## Silo40
定位：基于 Silo40 模拟引擎的筒仓生存策略游戏。
进一步：Wails v2、Go 权威模拟、React UI、SQLite 和 goja 事件层构成分层架构；knowledge 与 ADR 记录设计决策，docs/research、story、features、roadmap 覆盖世界观、结局和实现状态，是文档最完备的游戏项目。
项目入口：[知识库](https://github.com/SamuelCheston/Silo40/tree/main/knowledge) · [ADR](https://github.com/SamuelCheston/Silo40/tree/main/knowledge/adr) · [roadmap](https://github.com/SamuelCheston/Silo40/blob/main/docs/roadmap.md) · [features](https://github.com/SamuelCheston/Silo40/blob/main/docs/features.md)

## MartialArtSchool
定位：在 Silo40 引擎上演化的可换题材策略游戏框架。
进一步：通过 `gameTheme` 配置收口题材文案，首个实例为武校；仓库保留 Silo40 领域命名兼容层，主题层之外多数能力继承自 Silo40，目前没有正式 docs/ADR，只有 events 说明。
项目入口：[README](https://github.com/SamuelCheston/MartialArtSchool/blob/main/README.md) · [events 文档](https://github.com/SamuelCheston/MartialArtSchool/tree/main/events)
