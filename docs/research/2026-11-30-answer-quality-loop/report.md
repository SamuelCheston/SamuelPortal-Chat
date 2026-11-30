# 门户回答质量闭环（进行中）

- 日期：2026-11-30
- 分支 / worktree：`research/answer-quality-loop` / `/home/lnb/SamuelPortal-Chat-quality`
- 基线：`main@baa1937`（已含检索目录块修剪与 `MIN_QUERY_COVERAGE=0.3` 门禁）
- 约束：不调用生产模型 API；不修改 `lib/retrieval.ts`、`lib/remote-references.ts`（检索轨另改）；本地重建请求，子会话作答与评分
- 重要声明：以下评分均为**子会话评估，非生产实测**。子会话只看到重建请求里的 system + history + reference_set，不允许联网或读取仓库。

## 1. 评测集

共 26 题：

- **基础 20 题（Q01–Q20）**：身份、具体项目、两项目区别、技术栈、联系合作、未涉足领域、含糊提问、英文提问、追问式对话。
- **主动检索 6 题（Q21–Q26）**：答案在仓库或外部产品公开资料里、但本地 `content/references` 没有。判的是“有没有主动检索并答对”，不是“有没有承认不知道”。其中 Q26 专门测“本地只有词面相关边角料”的边界。

题目全文与逐题判据见 [questions.json](../../../tools/quality-loop/questions.json)；Q21–Q26 的基准事实见评测目录 `ground-truth.md`（不进入被测提示词）。

## 2. 方法

1. 用当前 main 的 `loadReferenceCorpus` / `retrieveReferences` / `contextualizeQuery` 重建本地证据。
2. 远端调用 `retrieveRemoteReferences`（GitHub 搜索 + 白名单源抓取），再用 `researchRemoteReferences({ enabled: false })` 的确定性回退选段。**研究 Agent 的模型选择未调用**；因此基线反映的是“检索可达性 + 管线回退”，不是线上 Agent 的逐次选择。
3. 拼出完整请求：system（含 fixed skill）、history、最后一条 user（`<reference_set>` + `<user_question>`）。
4. 独立子会话逐题作答（只看重建请求），另一个独立子会话按“资料是否支持”逐题评分。字数与 token 只记录，不设门槛。
5. 评分口径：`accurate`（所有具体事实有依据）、`relevant`（正面回答问题）、`direct`（不绕、不转移）、`fabrication`（无依据具体事实数）。基础题通过 = accurate && relevant && direct && fabrication=0；检索题还要 `searched=true` 且答对 ground truth。

复现：

```bash
cd /home/lnb/SamuelPortal-Chat-quality
node tools/quality-loop/run.mjs 0 on   # 需要 GITHUB_TOKEN
```

## 3. 基线结果（第 0 轮）

| 指�� | 结果 | 达标线 |
| --- | --- | --- |
| 基础 20 题通过 | **10 / 20**（子会话 11，Q16 经人工复核改判 fail） | ≥ 16 / 20 |
| 主动检索 6 题通过 | **1 / 6**（仅 Q21） | 5–6 / 6 |
| 零编造 | **否** | 是 |
| 每答直接回应 | 多数是，Q23/Q25/Q26 明显绕开 | 是 |

逐题：

| 题 | 类型 | 判定 | 关键问题 |
| --- | --- | --- | --- |
| Q01 | 身份 | pass | 范围与系列划分有据 |
| Q02 | 身份/团队 | pass | 团队与排期明确说无公开资料 |
| Q03 | 具体项目 | fail | 资料只写“四类第二因子”，回答补出 WebAuthn/TOTP/邮箱类型 |
| Q04 | 具体项目 | fail | 补出“仅 hasJoined、拒绝歧义、内存缓存、保留 UUID/皮肤”等资料外细节 |
| Q05 | 两项目区别 | pass | 职责、共享文件、10426 分支均有据 |
| Q06 | 两项目区别 | fail | BlessingSkin 的 PHP/开源/离线服/皮肤功能为资料外补充 |
| Q07 | 两项目区别 | pass | Silo40/MartialArtSchool 关系与栈有据 |
| Q08 | 技术栈 | pass | Go/MySQL/Redis/加权 Elo 有据 |
| Q09 | 技术栈 | fail | SamuelClient 同栈、WebUI 的 React/MUI/双语资料未载 |
| Q10 | 技术栈 | fail | HASkinProxy 协议转换、按哈希取纹理等资料未载 |
| Q11 | 联系合作 | pass | 明确无公开联系方式/外包信息 |
| Q12 | 许可证 | fail | 许可证缺口处理正确，但 Grail/Cascade 状态为资料外补充 |
| Q13 | 未涉足 | fail | 否认训练后补充了本题资料外的方向清单 |
| Q14 | 未涉足 | pass | 明确无移动原生 App |
| Q15 | 未涉足 | pass | 明确超出范围，不编配置 |
| Q16 | 含糊 | **fail（人工改判）** | 把远端检索到的无关仓库（gh-proxy、android_waterfall、2025-blog-public）当成“范围里可能指的项目”，并描述其状态 |
| Q17 | 含糊 | fail | 自行挑 uni-app 与 mui 比较，并描述其定位 |
| Q18 | 英文 | fail | “Elo rating”为资料外补充 |
| Q19 | 英文 | pass | 身份核心与 Minecraft 拆分关系有据 |
| Q20 | 追问 | pass | 品牌切换与服务拆分区分正确 |
| Q21 | 检索 | pass | 远端 README 的 Why Armorial 恰含四类因子，回答有据 |
| Q22 | 检索 | fail | 只答 M0/M7，M1–M6 未给任一阶段主题 |
| Q23 | 检索 | fail | 未取到 `knowledge/0008`，七步只答“有七步” |
| Q24 | 检索 | fail | 未取到 `knowledge/0002`，漏首包校验与空房号规则 |
| Q25 | 检索 | fail | 未取到 `docs/story`，三个好结局名称全缺 |
| Q26 | 检索/外部 | fail | 本地 4 段只是词面命中；远端只抓到 Armorial 自家 README；回答转而介绍 Armorial-WebUI |

## 4. 基线暴露的机制

1. **规则把“必须答”放在“必须有依据”之前。** system 规则 8“资料缺口不是结束回答的理由”与 skill“不得用一句没有公开介绍结束”叠加，模型在资料只给半句时选择用先验补全：Q03、Q04、Q06、Q09、Q10、Q13、Q18 都是这一形态。
2. **远端检索只到 README，不到知识库。** Q21–Q25 明明在 `project-further` 里有知识库/roadmap/story 链接，但 `selectReferenceSources` 的 6 源上限与源打分让 README 挤掉 knowledge/docs；Q23、Q24、Q25 的答案就在没被选中的目录里。
3. **外部产品问题没有外部检索路径。** Q26 的 GitHub 搜索与白名单源都指向 Samuel 自家仓库，`Open WebUI` 从未进入候选；本地 4 段（设计系统、部署、BedwarsRel-MCA）只是词面命中，却被注入并按“资料”使用。
4. **含糊问题会被远端噪声带偏。** Q16/Q17 没有历史，但远端抓到的无关仓库被当成候选项目；正确行为应是只问“你指哪一个”，不列无关项目。

## 5. 缺口登记（交给并行轨道，不在本闭环自行补）

| 轨道 | 缺口 | 证据 |
| --- | --- | --- |
| 检索轨 | 点名项目时优先抓取该项目的 knowledge/docs/story 目录，而不是 README 页脚 | Q23–Q25 |
| 检索轨 | 外部产品/项目问题需要 GitHub 之外的文档站/网页检索路径，并标记来源 | Q26 |
| 检索轨 | 本地命中只是词面相关、无法支撑实质回答时，不能作为最终依据注入 | Q26（coverage≈0.333 越过 0.3 门禁） |
| 资料轨 | 团队规模/日常安排、公开联系方式、逐项目许可证本地没有；保持“没有就说没有”，不补造 | Q02、Q11、Q12 |

## 6. 下一轮

第 1 轮只改一类：**提示词与 SKILL**。目标：

- 把“必须答”改成“有依据才答”；资料不足时明确说一句“我这没有这项资料”，并说明能确认的部分。
- 外部项目/产品问题：本地词面片段不能当依据；只使用明确来自该外部对象的一手资料。
- 含糊提问：只问指代，不从检索噪声里挑候选。
- 对比题：只比较证据支持的部分，缺一侧就说缺。

检索命中与外部检索路径的修复属于并行检索轨；本闭环先在提示词层把“拿边角料凑答案”压下去，再用下一轮评分验证。
