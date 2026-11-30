---
title: MatchCore 生态全景
url: https://github.com/SamuelCheston/SamuelPortal-Chat/blob/main/content/references/ecosystems.md
publishedAt: 2026-11-29
summary: 我的 MatchCore、Armorial、Minecraft、Rusted Warfare、部署运维与游戏门户生态，逐项说明项目职责、组合方式和当前主线。
tags: MatchCore, Armorial, 生态, Minecraft, Rusted Warfare, MatchCoreArena, 部署运维, 模拟游戏
lang: zh
status: temporary
canonical: ecosystems.en.md
---

# MatchCore 生态全景

我把 MatchCore 做成一组边界清楚、能够组合的作品：Armorial 提供身份与授权，Minecraft 服务围绕认证、皮肤和启动器展开，Avalon 与 MatchCoreArena 覆盖 Rusted Warfare 服务器和匹配评级，契约、部署与发布工具负责交付。门户、文档和模拟游戏延伸这套工程方法，也有完全独立的实验。

## MatchCore 全景

MatchCore 是我的跨游戏作品集，不是单一应用。身份与 Minecraft 是当前主线：Armorial-Core 负责账号和 OAuth2，Yggdrasil、纹理库、校验代理、Velocity 插件与 SamuelClient 接入游戏。Rusted Warfare 主线由 Avalon、Avalon-Helper、Cascade 和 MatchCoreArena 组成，分别承担服务器、JVM 模拟、边缘路由及匹配评级。MC-Contract 统一 API，Cupbearer、Tinyvisor、Grail 和 SamuelClient-releaser 串起部署、进程管理与制品更新。三个 Portal、双语文档、Silo40 和独立实验围绕主线展开。MCA-Cascade、Cupbearer-WebUI、Grail 等仍有开发或验证边界；PHP 认证仓库属于历史，模拟器、调试器、Scribe 和 BS2HA 按开发或迁移场景使用。

## Armorial 身份生态

Armorial 是我的通用身份与 OAuth2 核心品牌，不是单一皮肤站。Armorial-Core 管理账号、令牌、第二因子和服务注册，并向生态服务提供授权；Armorial-WebUI 承载登录、账号安全、皮肤管理与服务页面。HA-WebUI-SDKHandler 在构建期收集并注入各服务 SDK，形成页面装配链。HRPAuth-Yggdrasil-API 和 HASkinLib 已从 Core 拆出，通过身份 API 与 Core 协作。HRPAuth-Backend-PHP 和 HRPAuth-Legacy 保留 PHP 时代架构，是历史档案。Core 与 WebUI 是身份主线；SDK 聚合器是配套构建工具；两个 PHP 仓库不承担现役服务。

## 设计系统与前端装配

ha-ui 是我的桌面端源码级设计系统，以 Tailwind v4 的 `--ha-*` 令牌、Radix 组件和深色竞技场风格统一 MatchCoreArena-Client、SamuelClient 与运维界面。ha-assets 提供主题化 SVG，把图标、状态、流程、段位和品牌素材映射为稳定 ID，供 MatchCoreArena-Client 与 SamuelClient 共用。Armorial-WebUI 是生态页面宿主，HA-WebUI-SDKHandler 在构建期注入服务 SDK；MatchCoreArena-Client、MatchCoreArena-MaintenanceView 与 Cupbearer-WebUI 各自使用适合桌面或运维场景的界面技术。它们组合成我当前的共享前端工具链；设计系统、资产和 SDK 构建工具都不是独立业务服务。

## Minecraft 皮肤站

皮肤站主链是 Armorial-Core + HRPAuth-Yggdrasil-API + HASkinLib：Core 管账号与授权，Yggdrasil API 提供认证、会话和档案，HASkinLib 管纹理上传、存储、删除与预览。HASkinLib 调用 Core 校验用户；HASkinLib 与 Yggdrasil 服务通过部署层共享纹理文件，不做 HTTP 互调。Armorial-WebUI + HA-WebUI-SDKHandler 提供页面与构建期 SDK 注入。HASkinProxy 仅服务 CustomSkinLoader；WinnerProxy 用于混合 Mojang/HA 校验；Scribe 仅用于旧账号迁移；HRPAuth-Velocity 是游戏内绑定；SamuelClient 是启动器。Avalon 与皮肤站无关，MC-Contract 是契约而非运行服务。Core、Yggdrasil、HASkinLib 和 WebUI 是主链，其余组件各按客户端、迁移或校验需求接入。

## Minecraft 认证与账号迁移

HRPAuth-Yggdrasil-API 是独立认证微服务，向 Minecraft 客户端提供 Yggdrasil 认证、会话和档案，并把账号校验委托给 Armorial-Core。WinnerProxy 在 `hasJoined` 与 profile 查询中按账号来源分发到 HA 或 Mojang。Scribe 是旧 Yggdrasil 用户迁移网关，核心流程已实现，灰度上线与外部验收仍在推进。BS2HA 把 BlessingSkin 数据库与贴图离线转换为 HA 基线数据，是一次性迁移工具。PHP-zggdrasil-mock 与 PHP-yggdrasil-api-debugger 只用于早期联调和协议调试，属于开发与归档工具。现役认证以 Armorial-Core 与 Yggdrasil API 为主，迁移工具按数据来源和上线方式选用。

## Minecraft 客户端与服务器集成

SamuelClient 是我的 Wails 跨平台启动器，管理 Vanilla、Fabric、Forge 和 Java 环境，连接 Armorial 完成认证登录。HRPAuth-Velocity 在 Velocity 代理端处理游戏内身份注册、认领和绑定，管理操作经 Yggdrasil API 中继；它沿用 HRPAuth 名称，但品牌属于 Armorial 身份生态。HASkinProxy 为 CustomSkinLoader 转换协议，WinnerProxy 负责服务器侧的混合会话校验。MatchCoreArena-VelocityGate 与 BedwarsRel-MCA 把玩家分配和赛果接入 MatchCoreArena，属于 Minecraft 匹配扩展。启动器与 Velocity 绑定是当前接入主线，CustomSkinLoader 和匹配插件按使用场景组合。

## MatchCoreArena 与 Rusted Warfare

Avalon + Avalon-Helper 是 Rusted Warfare 服务器与 JVM 模拟伴生进程：前者处理网关、房间和协议，后者运行游戏模拟；Cascade 做边缘路由，RW-Mod-Injector 做入房模组装配。MatchCoreArena-Server 负责匹配、加权 Elo 评级和分配，BedwarsRel-MCA 上报赛果，MatchCoreArena-Client 展示玩家数据，MatchCoreArena-VelocityGate 做分配路由。MCA-Cascade 连接 Cascade 与分配查询，MatchCoreArena-MaintenanceView 是运维台。Avalon、Helper、Cascade 与 Arena 是主线；MCA-Cascade 仍是脚手架，Cascade 交付和注入器链路尚未经过生产验证。

## 部署、制品与运维

MC-Contract 定义跨服务 API、统一响应与错误契约，不是运行服务。Cupbearer 负责制品部署编排，Cupbearer-WebUI 提供初始化、部署、回滚和状态界面，Tinyvisor 管理目标机脚本与守护进程；裸金属部署按下载、切换、重启、健康检查和回滚执行。Grail 用 Ed25519 签名和内容寻址分发生态制品，本地容器链已完成端到端验证，尚无公共节点。SamuelClient-releaser 负责 SamuelClient 的签名 OTA 发布与回滚。BS2HA 是离线迁移工具。部署编排与客户端发布是当前工具链；Cupbearer-WebUI 仍在开发，Grail 尚无公共节点；Tinyvisor 可独立使用，也可接入 Cupbearer。

## 门户、文档与模拟游戏

SamuelWiki 与 HRPAuth-Wiki 是我的双语文档；后者保留服务拆分前的历史叙述。SamuelPortal-Classic、SamuelPortal-Chat 与 MatchCore-Portal 是三个展示入口，SamuelCheston 是个人身份与许可档案。Silo40 是可换题材的模拟引擎，以部门、资源、意识形态和事件驱动筒仓生存；MartialArtSchool 是它的武术主题实例。AccessibilitiesCore 是已归档的无障碍服务骨架，Sexual-Repression-Calculator 是浏览器本地运行的独立评估网页分支。三个 Portal 与 SamuelCheston 是我的当前展示入口，HRPAuth-Wiki 保留历史叙述；Silo40 与 MartialArtSchool 构成游戏系列，两个实验不属于 MatchCore 服务链。
