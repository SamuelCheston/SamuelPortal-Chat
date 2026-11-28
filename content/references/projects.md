---
title: Samuel 的项目目录
url: https://classic.samuelcheston.com/projects
publishedAt: 2026-11-29
summary: Samuel 所有公开项目的简短介绍，按 MatchCore 生态、工具与文档、Silo40 系列和 MartialArt School 系列分类。
tags: 项目, 作品集, MatchCore, HRPAuth, Minecraft, Rusted Warfare, Silo40, MartialArtSchool
---

# Samuel 的项目目录

这里收录 Samuel 公开分享的 36 个项目，涵盖互联系统、独立工具、文档、网站、模拟游戏与实验。介绍描述的是源代码展现的能力，不代表项目已经部署或完成；归档、分支和占位状态会在相应条目中注明。

## MatchCore · 设计系统与身份认证
MatchCore 是横跨 Minecraft 与 Rusted Warfare 的互联生态，包含身份认证、匹配及相关服务。
- **ha-ui** — 桌面客户端共享的设计系统，采用 Tailwind v4 设计令牌、Radix 组件和深色竞技场风格。[Source](https://github.com/CoreMatch/ha-ui)
- **HRPAuth-WebUI** — 用于登录、账号管理和双重验证配置的 React 界面，也是生态服务挂载页面的容器。[Source](https://github.com/CoreMatch/HRPAuth-WebUI)
- **HRPAuth** — 生态的 Go 认证核心，支持 OAuth2、WebAuthn、TOTP、邮箱双重验证，并充当互联服务的网关。[Source](https://github.com/CoreMatch/HRPAuth)
- **HA-WebUI-SDKHandler** — 收集服务 SDK，并将其扩展构建到主 Web 界面中。[Source](https://github.com/CoreMatch/HA-WebUI-SDKHandler)
- **HRPAuth-Backend-PHP** — 已归档的 PHP 后端，提供共享 MVC 骨架和 Yggdrasil 模块，与 HRPAuth-Legacy 使用同一代码库。[Source](https://github.com/CoreMatch/HRPAuth-Backend-PHP)
- **HRPAuth-Legacy** — 已归档的 PHP 总仓库，最初以 HRPAuth 名称发布。[Source](https://github.com/CoreMatch/HRPAuth-Legacy)

## MatchCore · Minecraft
面向 Minecraft 客户端与服务端的 Yggdrasil 认证、皮肤、身份绑定和启动器项目。
- **HRPAuth-Yggdrasil-API** — 独立运行的微服务，为 Minecraft 客户端提供兼容 Yggdrasil 的认证、会话和档案服务。[Source](https://github.com/CoreMatch/HRPAuth-Yggdrasil-API)
- **WinnerProxy** — 根据账号归属，将 Yggdrasil 请求转发到 Mojang 或 HRPAuth。[Source](https://github.com/CoreMatch/WinnerProxy)
- **HASkinLib** — 提供纹理上传、存储和预览，并将用户校验委托给 HRPAuth 核心。[Source](https://github.com/CoreMatch/HASkinLib)
- **HASkinProxy** — 将自定义皮肤层连接到 Yggdrasil 档案的皮肤代理。[Source](https://github.com/CoreMatch/HASkinProxy)
- **SamuelClient** — 支持资源下载和 authlib-injector 的 Minecraft 启动器，可配合自托管认证使用。[Source](https://github.com/CoreMatch/SamuelClient)
- **HRPAuth-Spigot** — 将游戏内身份绑定到平台账号的 Velocity 插件。[Source](https://github.com/CoreMatch/HRPAuth-Spigot)
- **PHP-zggdrasil-mock** — 用于测试 Yggdrasil 集成的 PHP 模拟实现。[Source](https://github.com/CoreMatch/PHP-zggdrasil-mock)
- **PHP-yggdrasil-api-debugger** — 用于发送和检查 Yggdrasil 协议请求的可视化工作台。[Source](https://github.com/CoreMatch/PHP-yggdrasil-api-debugger)

## MatchCore · Rusted Warfare 与匹配
Rusted Warfare 服务端基础设施，以及从比赛上报到玩家视图的匹配与评级系统。
- **Avalon** — Rusted Warfare 的 Go 游戏服务器，处理网关、房间、玩家和协议，游戏模拟由外部 Java 辅助程序完成。[Source](https://github.com/CoreMatch/Avalon)
- **Avalon-Helper** — Avalon 使用的 Java 引擎外壳与游戏数据，源自 RW-HPS 分支，已更名并解耦。[Source](https://github.com/CoreMatch/Avalon-Helper)
- **Cascade** — Rusted Warfare 群组服务器的边缘反向代理，按房间码将客户端路由到后端，并通过 HRPAuth 认证。[Source](https://github.com/CoreMatch/Cascade)
- **MatchCoreArena-Server** — 提供比赛上报、组队匹配、参与者记录、排行榜和加权 Elo 评级引擎，并通过 HRPAuth 认证。[Source](https://github.com/CoreMatch/MatchCoreArena-Server)
- **BedwarsRel-MCA** — BedwarsRel 分支，将已结束的比赛上报给评级服务，并保持兼容 Minecraft 1.8。[Source](https://github.com/CoreMatch/BedwarsRel-MCA)
- **MatchCoreArena-Client** — 使用 Wails 构建的桌面客户端，提供 OAuth2 登录、排行榜和好友列表。[Source](https://github.com/CoreMatch/MatchCoreArena-Client)

## MatchCore · 运维与维护
MatchCore 与 HA 生态的 API 契约、部署、迁移和进程管理工具。
- **HA-Contract** — HA 服务的 API 契约、SDK manifest 规范和差异检查。[Source](https://github.com/CoreMatch/HA-Contract)
- **Tinyvisor** — 用于管理脚本和守护进程的轻量控制面板，以单二进制发布并内嵌前端。[Source](https://github.com/SamuelCheston/Tinyvisor)
- **MatchCoreArena-MaintenanceView** — 桌面运维工具，提供评级模拟、数据管理和实时服务器指标。[Source](https://github.com/CoreMatch/MatchCoreArena-MaintenanceView)
- **BS2HA** — 将 BlessingSkin 数据迁移到 HRPAuth 的离线工具。[Source](https://github.com/CoreMatch/BS2HA)
- **HA-Services-Deployer** — 由 manifest 驱动的 HA 生态部署服务。[Source](https://github.com/CoreMatch/HA-Services-Deployer)
- **HA-Services-MaintenanceView** — 用于初始化和部署服务的运维界面。[Source](https://github.com/CoreMatch/HA-Services-MaintenanceView)

## 文档、门户与其他项目
双语知识库、个人与生态门户、身份资料、实验项目及归档骨架。
- **SamuelWiki** — 基于 VitePress 的双语知识库，覆盖架构与部署。[Source](https://github.com/SamuelCheston/SamuelWiki)
- **SamuelPortal** — Samuel 的个人门户与作品集。[Source](https://github.com/SamuelCheston/SamuelPortal)
- **MatchCore-Portal** — 面向更广泛 MatchCore 生态的双语门户。[Source](https://github.com/CoreMatch/MatchCore-Portal)
- **SamuelCheston** — 用于身份展示和许可说明的个人资料仓库。[Source](https://github.com/SamuelCheston/SamuelCheston)
- **HRPAuth-Wiki** — 认证生态的双语文档。[Source](https://github.com/CoreMatch/HRPAuth-Wiki)
- **AccessibilitiesCore** — 已归档的 Gin 服务骨架，用于无障碍能力。[Source](https://github.com/SamuelCheston/AccessibilitiesCore)
- **Sexual-Repression-Calculator** — 基于心理学量表的自我评估工具分支，完全在浏览器中运行。[Source](https://github.com/SamuelCheston/Sexual-Repression-Calculator)
- **GfCv-Contract** — GoFish California 变体纸牌游戏（GfCv）的契约仓库，目前为占位项目。[Source](https://github.com/SamuelCheston/GfCv-Contract)

## Silo40 与 MartialArt School 系列
基于可切换主题引擎构建的模拟游戏系列。
- **Silo40** — 以部门、资源、意识形态和事件驱动的筒仓生存策略游戏。[Source](https://github.com/SamuelCheston/Silo40)
- **MartialArtSchool** — 运行在 Silo40 引擎上的武术主题模拟游戏，构建于 Silo40 的模拟基础之上。[Source](https://github.com/SamuelCheston/MartialArtSchool)
