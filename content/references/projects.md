---
title: Samuel 的项目目录
url: https://github.com/SamuelCheston?tab=repositories
publishedAt: 2026-11-29
summary: 我的 43 个项目与作品目录，按生态和用途介绍身份认证、Minecraft、Rusted Warfare、匹配、部署运维、门户、文档与模拟游戏。
tags: 项目, 作品集, MatchCore, Armorial, HRPAuth, Minecraft, Rusted Warfare, Silo40, MartialArtSchool
lang: zh
status: temporary
canonical: projects.en.md
---

# Samuel 的项目目录

这里收录我的 43 个项目与作品：从身份认证、Minecraft 皮肤站和 Rusted Warfare 服务器，到匹配评级、部署发布、门户文档和模拟游戏。我把相关服务放进同一套生态里，也保留独立工具与早期实验；更名的项目会同时标注旧名称。你可以从这里进入《Samuel 项目进一步参考》查看单个项目的职责、上下游和当前状态。

## 作品总览

- **身份与 Minecraft**：Armorial 提供通用身份与 OAuth2 核心，Yggdrasil、皮肤纹理、混合校验、游戏内绑定和启动器组成 Minecraft 使用链路。
- **Rusted Warfare 与匹配**：Avalon 与 Avalon-Helper 承担服务器和 JVM 模拟，Cascade 负责边缘路由，MatchCoreArena 串起匹配、评级、赛果上报和玩家视图。
- **部署与运维**：MC-Contract 定义 API，Cupbearer、Cupbearer-WebUI 和 Tinyvisor 负责部署与进程管理，Grail 与 SamuelClient-releaser 分发服务制品和客户端更新。
- **门户与文档**：SamuelWiki、HRPAuth-Wiki、三个 Portal 与 SamuelCheston 分别承载双语文档、个人展示和 MatchCore 生态入口。
- **模拟游戏与独立实验**：Silo40 提供可换题材的模拟引擎，MartialArtSchool 是武术主题实例；AccessibilitiesCore 与 Sexual-Repression-Calculator 是独立实验。

## 完整项目清单

ha-ui、ha-assets、Armorial-WebUI、Armorial-Core、HA-WebUI-SDKHandler、HRPAuth-Backend-PHP、HRPAuth-Legacy、HRPAuth-Yggdrasil-API、Scribe、WinnerProxy、HASkinLib、HASkinProxy、SamuelClient、HRPAuth-Velocity、PHP-zggdrasil-mock、PHP-yggdrasil-api-debugger、Avalon、Avalon-Helper、Cascade、MCA-Cascade、RW-Mod-Injector、MatchCoreArena-Server、BedwarsRel-MCA、MatchCoreArena-Client、MatchCoreArena-VelocityGate、MC-Contract、Tinyvisor、MatchCoreArena-MaintenanceView、BS2HA、Cupbearer、Cupbearer-WebUI、Grail、SamuelClient-releaser、SamuelWiki、SamuelPortal-Classic、SamuelPortal-Chat、MatchCore-Portal、SamuelCheston、HRPAuth-Wiki、AccessibilitiesCore、Sexual-Repression-Calculator、Silo40、MartialArtSchool

## MatchCore · 设计系统与身份认证
MatchCore 是横跨 Minecraft 与 Rusted Warfare 的互联生态，包含身份认证、匹配及相关服务。
- **ha-ui** — 桌面客户端共享的设计系统，采用 Tailwind v4 设计令牌、Radix 组件和深色竞技场风格。[仓库](https://github.com/CoreMatch/ha-ui)
- **ha-assets** — MatchCoreArena-Client 与 SamuelClient 共用的主题化 SVG 资产库，包含图标、状态、流程、段位标记、图案和品牌素材。[仓库](https://github.com/SamuelCheston/ha-assets)
- **Armorial-WebUI（原 HRPAuth-WebUI）** — 用于登录、账号管理和双重验证配置的 React 界面，也是生态服务挂载页面的容器。[仓库](https://github.com/CoreMatch/Armorial-WebUI)
- **Armorial-Core（原 HRPAuth）** — 生态的 Go 身份与 OAuth2 授权核心，支持 WebAuthn、TOTP、邮箱双重验证，并充当互联服务的网关。[仓库](https://github.com/CoreMatch/Armorial-Core)
- **HA-WebUI-SDKHandler** — 收集生态服务 SDK，并将其扩展构建到主 Web 界面中。[仓库](https://github.com/CoreMatch/HA-WebUI-SDKHandler)
- **HRPAuth-Backend-PHP** — 已归档的 PHP 后端，提供共享 MVC 骨架和 Yggdrasil 模块，与 HRPAuth-Legacy 使用同一代码库。[仓库](https://github.com/CoreMatch/HRPAuth-Backend-PHP)
- **HRPAuth-Legacy** — 已归档的 PHP 总仓库，最初以 HRPAuth 名称发布。[仓库](https://github.com/CoreMatch/HRPAuth-Legacy)

## MatchCore · Minecraft
面向 Minecraft 客户端与服务端的 Yggdrasil 认证、皮肤、身份绑定、账号迁移和启动器项目。
- **HRPAuth-Yggdrasil-API** — 独立运行的微服务，为 Minecraft 客户端提供兼容 Yggdrasil 的认证、会话和档案服务。[仓库](https://github.com/CoreMatch/HRPAuth-Yggdrasil-API)
- **Scribe** — Go、Redis 与 SQLite 实现的兼容网关，负责旧 Yggdrasil 用户绑定及向 Armorial 的账号迁移；核心流程已实现，灰度上线与外部验收仍在推进。[仓库](https://github.com/CoreMatch/Scribe)
- **WinnerProxy** — 根据账号归属，将 Yggdrasil 请求转发到 Mojang 或身份认证服务。[仓库](https://github.com/CoreMatch/WinnerProxy)
- **HASkinLib** — 提供纹理上传、存储和预览，并将用户校验委托给身份认证核心。[仓库](https://github.com/CoreMatch/HASkinLib)
- **HASkinProxy** — 将自定义皮肤层连接到 Yggdrasil 档案的皮肤代理。[仓库](https://github.com/CoreMatch/HASkinProxy)
- **SamuelClient** — 基于 Wails 的跨平台 Minecraft 启动器，支持 Vanilla、Fabric、Forge、Java 管理、离线账号和身份认证登录。[仓库](https://github.com/CoreMatch/SamuelClient)
- **HRPAuth-Velocity（原 HRPAuth-Spigot）** — 将游戏内身份绑定到平台账号的 Velocity 插件。[仓库](https://github.com/CoreMatch/HRPAuth-Velocity)
- **PHP-zggdrasil-mock** — 用于测试 Yggdrasil 集成的 PHP 模拟实现。[仓库](https://github.com/CoreMatch/PHP-zggdrasil-mock)
- **PHP-yggdrasil-api-debugger** — 用于发送和检查 Yggdrasil 协议请求的可视化工作台。[仓库](https://github.com/CoreMatch/PHP-yggdrasil-api-debugger)

## MatchCore · Rusted Warfare 与匹配
Rusted Warfare 服务端基础设施、房间模组注入，以及从比赛上报到玩家视图的匹配与评级系统。
- **Avalon** — Rusted Warfare 的 Go 游戏服务器，处理网关、房间、玩家和协议，游戏模拟由外部 Java 辅助程序完成。[仓库](https://github.com/CoreMatch/Avalon)
- **Avalon-Helper** — Avalon 使用的 Java 引擎外壳与游戏数据，源自 RW-HPS 分支，已更名并解耦。[仓库](https://github.com/CoreMatch/Avalon-Helper)
- **Cascade** — Rusted Warfare 群组服务器的边缘反向代理，按房间码将客户端路由到后端，并通过身份认证服务验证。[仓库](https://github.com/CoreMatch/Cascade)
- **MCA-Cascade** — Cascade 与 MatchCoreArena 的分配查询和路由集成，目前为仓库脚手架，实现仍在推进。[仓库](https://github.com/CoreMatch/MCA-Cascade)
- **RW-Mod-Injector** — Linux Java agent，在加入房间前装配声明的模组，提供完整性校验、快照恢复和游戏内控制；源自 RW-HPS，Cascade 交付尚未经过生产验证。[仓库](https://github.com/CoreMatch/RW-Mod-Injector)
- **MatchCoreArena-Server** — 提供比赛上报、组队匹配、参与者记录、排行榜和加权 Elo 评级引擎，并通过身份认证服务验证。[仓库](https://github.com/CoreMatch/MatchCoreArena-Server)
- **BedwarsRel-MCA** — BedwarsRel 分支，将已结束的比赛上报给评级服务，并保持兼容 Minecraft 1.8。[仓库](https://github.com/CoreMatch/BedwarsRel-MCA)
- **MatchCoreArena-Client** — 使用 Wails 构建的桌面客户端，提供 OAuth2 登录、排行榜和好友列表。[仓库](https://github.com/CoreMatch/MatchCoreArena-Client)
- **MatchCoreArena-VelocityGate** — Velocity 插件，将拥有有效组队分配的玩家路由到对应后端游戏服务器，并在无分配时回退到大厅。[仓库](https://github.com/CoreMatch/MatchCoreArena-VelocityGate)

## MatchCore · 运维与维护
MatchCore 与 HA 生态的 API 契约、制品分发、部署、迁移和进程管理工具。
- **MC-Contract（原 HA-Contract）** — HA 生态版本化的 OpenAPI、响应与错误契约，以及跨服务文档和差异检查。[仓库](https://github.com/CoreMatch/MC-Contract)
- **Tinyvisor** — 用于管理脚本和守护进程的轻量控制面板，以单二进制发布并内嵌前端。[仓库](https://github.com/SamuelCheston/Tinyvisor)
- **MatchCoreArena-MaintenanceView** — 桌面运维工具，提供评级模拟、数据管理和实时服务器指标。[仓库](https://github.com/CoreMatch/MatchCoreArena-MaintenanceView)
- **BS2HA** — 将 BlessingSkin 数据迁移到 HRPAuth 的离线工具。[仓库](https://github.com/CoreMatch/BS2HA)
- **Cupbearer（原 HA-Services-Deployer）** — HA 服务的制品部署后端，提供部署 API、版本 manifest、健康检查与回滚。[仓库](https://github.com/CoreMatch/Cupbearer)
- **Cupbearer-WebUI（原 HA-Services-MaintenanceView）** — 用于服务初始化、部署、回滚和状态查看的运维界面。[仓库](https://github.com/CoreMatch/Cupbearer-WebUI)
- **Grail** — HA 生态的制品分发上游，使用 Ed25519 签名和内容寻址，支持 ci、candidate、release 频道及分级拉取镜像；尚无公共节点，生产行为未经验证。[仓库](https://github.com/CoreMatch/Grail)
- **SamuelClient-releaser** — 基于 TypeScript、Cloudflare Workers 和 R2 的 SamuelClient 签名 OTA 发布与回滚服务。[仓库](https://github.com/CoreMatch/SamuelClient-releaser)

## 文档、门户与其他项目
双语知识库、个人与生态门户、身份资料、实验项目及归档骨架。
- **SamuelWiki** — 基于 VitePress 的双语知识库，覆盖架构与部署。[仓库](https://github.com/SamuelCheston/SamuelWiki)
- **SamuelPortal-Classic（原 SamuelPortal）** — 基于 Astro 的个人门户与博客，包含个人资料、项目和文章。[仓库](https://github.com/SamuelCheston/SamuelPortal-Classic)
- **SamuelPortal-Chat** — 基于 Next.js、React 和 TypeScript 的双语 AI 个人门户，在我的本地作品资料上直接回答项目、生态与历史问题。[仓库](https://github.com/SamuelCheston/SamuelPortal-Chat)
- **MatchCore-Portal** — 面向更广泛 MatchCore 生态的双语门户。[仓库](https://github.com/CoreMatch/MatchCore-Portal)
- **SamuelCheston** — 用于身份展示和许可说明的个人资料仓库。[仓库](https://github.com/SamuelCheston/SamuelCheston)
- **HRPAuth-Wiki** — 认证生态的双语文档。[仓库](https://github.com/CoreMatch/HRPAuth-Wiki)
- **AccessibilitiesCore** — 已归档的 Gin 服务骨架，用于无障碍能力。[仓库](https://github.com/SamuelCheston/AccessibilitiesCore)
- **Sexual-Repression-Calculator** — 基于心理学量表的自我评估工具分支，完全在浏览器中运行。[仓库](https://github.com/SamuelCheston/Sexual-Repression-Calculator)

## Silo40 与 MartialArt School 系列
基于可切换主题引擎构建的模拟游戏系列。
- **Silo40** — 以部门、资源、意识形态和事件驱动的筒仓生存策略游戏。[仓库](https://github.com/SamuelCheston/Silo40)
- **MartialArtSchool** — 运行在 Silo40 引擎上的武术主题模拟游戏，构建于 Silo40 的模拟基础之上。[仓库](https://github.com/SamuelCheston/MartialArtSchool)

## 项目文档入口

想继续探索时，可以从这些入口进入跨项目文档、设计记录、Wiki 与 API 契约。单个项目的详细职责与上下游见《Samuel 项目进一步参考》。
- 跨项目文档：[SamuelWiki](https://github.com/SamuelCheston/SamuelWiki/tree/main/docs) · [HRPAuth-Wiki 知识库](https://github.com/CoreMatch/HRPAuth-Wiki/tree/main/knowledge) · [MC-Contract API 说明](https://github.com/CoreMatch/MC-Contract/blob/main/docs/api/README.md) · [MC-Contract OpenAPI 目录](https://github.com/CoreMatch/MC-Contract/tree/main/docs/api/openapi)
- 设计与身份层：[ha-ui README](https://github.com/CoreMatch/ha-ui/blob/main/README.md) · [ha-assets README](https://github.com/SamuelCheston/ha-assets/blob/main/README.md) · [Armorial-WebUI 知识库](https://github.com/CoreMatch/Armorial-WebUI/tree/104/knowledge) · [Armorial-Core 知识库](https://github.com/CoreMatch/Armorial-Core/tree/main/knowledge) · [HA-WebUI-SDKHandler 知识库](https://github.com/CoreMatch/HA-WebUI-SDKHandler/tree/main/knowledge) · [HRPAuth-Backend-PHP 历史 docs](https://github.com/CoreMatch/HRPAuth-Backend-PHP/tree/525/docs) · [HRPAuth-Legacy 知识库](https://github.com/CoreMatch/HRPAuth-Legacy/tree/main/knowledge)
- Minecraft 服务层：[HRPAuth-Yggdrasil-API 知识库](https://github.com/CoreMatch/HRPAuth-Yggdrasil-API/tree/main/knowledge) · [Scribe ADR、知识库与 roadmap](https://github.com/CoreMatch/Scribe/tree/main/docs) · [WinnerProxy 知识库](https://github.com/CoreMatch/WinnerProxy/tree/main/knowledge) · [HASkinLib 知识库](https://github.com/CoreMatch/HASkinLib/tree/main/knowledge) · [HASkinProxy 知识库](https://github.com/CoreMatch/HASkinProxy/tree/10426/knowledge) · [SamuelClient 知识库](https://github.com/CoreMatch/SamuelClient/tree/main/knowledge) · [HRPAuth-Velocity 知识库](https://github.com/CoreMatch/HRPAuth-Velocity/tree/main/knowledge) · [PHP-zggdrasil-mock 知识库](https://github.com/CoreMatch/PHP-zggdrasil-mock/tree/main/knowledge) · [PHP-yggdrasil-api-debugger 知识库](https://github.com/CoreMatch/PHP-yggdrasil-api-debugger/tree/main/knowledge)
- Rusted Warfare 与匹配层：[Avalon docs](https://github.com/CoreMatch/Avalon/tree/main/docs) · [Avalon-Helper docs](https://github.com/CoreMatch/Avalon-Helper/tree/master/docs) · [Cascade 知识库](https://github.com/CoreMatch/Cascade/tree/main/knowledge) · [MCA-Cascade 集成资料](https://github.com/CoreMatch/MCA-Cascade/tree/main/integration) · [RW-Mod-Injector 知识卡](https://github.com/CoreMatch/RW-Mod-Injector/tree/main/knowledge) · [MatchCoreArena-Server 知识库](https://github.com/CoreMatch/MatchCoreArena-Server/tree/main/knowledge) · [BedwarsRel-MCA 知识库](https://github.com/CoreMatch/BedwarsRel-MCA/tree/master/knowledge) · [MatchCoreArena-Client 知识库](https://github.com/CoreMatch/MatchCoreArena-Client/tree/main/knowledge) · [MatchCoreArena-VelocityGate README](https://github.com/CoreMatch/MatchCoreArena-VelocityGate/blob/main/README.md)
- 运维、契约与发布层：[MatchCoreArena-MaintenanceView 知识库](https://github.com/CoreMatch/MatchCoreArena-MaintenanceView/tree/main/knowledge) · [BS2HA 知识库](https://github.com/CoreMatch/BS2HA/tree/main/knowledge) · [Cupbearer 知识库](https://github.com/CoreMatch/Cupbearer/tree/main/knowledge) · [Cupbearer-WebUI 知识库](https://github.com/CoreMatch/Cupbearer-WebUI/tree/main/knowledge) · [Grail 知识库](https://github.com/CoreMatch/Grail/tree/main/knowledge) · [Tinyvisor docs](https://github.com/SamuelCheston/Tinyvisor/tree/main/docs) · [SamuelClient-releaser 源码](https://github.com/CoreMatch/SamuelClient-releaser/tree/main/src)
- 门户、档案与模拟游戏：[MatchCore-Portal 知识库](https://github.com/CoreMatch/MatchCore-Portal/tree/main/knowledge) · [SamuelPortal-Classic 源码清单](https://github.com/SamuelCheston/SamuelPortal-Classic/blob/main/src/projects.ts) · [SamuelPortal-Chat references](https://github.com/SamuelCheston/SamuelPortal-Chat/tree/main/content/references) · [SamuelCheston README](https://github.com/SamuelCheston/SamuelCheston/blob/main/README.md) · [AccessibilitiesCore README](https://github.com/SamuelCheston/AccessibilitiesCore/blob/main/README.md) · [Sexual-Repression-Calculator README](https://github.com/SamuelCheston/Sexual-Repression-Calculator/blob/main/README.md) · [Silo40 知识库与 ADR](https://github.com/SamuelCheston/Silo40/tree/main/knowledge) · [MartialArtSchool events 文档](https://github.com/SamuelCheston/MartialArtSchool/tree/main/events)
- 进一步项目参考：[Samuel 项目进一步参考](https://github.com/SamuelCheston/SamuelPortal-Chat/blob/main/content/references/project-further.md)
