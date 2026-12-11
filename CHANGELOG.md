# CHANGELOG

记录格式：日期 · 改动文件 · 改动原因 · 验证命令与结果。

## 2026-12-11

- **骨架搭建**
  - 新增：`01`–`08` 文档骨架、`时间日志.md`、本文件、`tests/`（断言脚本 + 云端 mock）
  - 基线：`git init` 后首个提交为课程文件基线（按隐私要求剔除 `2026作业空间/`；`.gitignore` 的忽略规则在骨架提交中加入）
  - 原因：期末上机考试（标准版范围：A1 + A4 + A2 + 课堂数据入仓 + 自动化测试）
  - 验证：`node --check classflow.js`、`node --check classflow-cloud.js` 通过；`node tests/run-tests.js` 通过
  - 备注：原版完整备份在 `桌面/教材/ISAD-原版备份-v1.0-20261211/`。备份时与工作副本完全一致；此后工作副本新增交付物、删除 `2026作业空间/`，备份目录保留原版（含该目录）
- **剔除同学作业目录**
  - 文件：删除 `2026作业空间/`；`.gitignore` 增加忽略规则
  - 原因：含同学姓名、学号与作业，公开推送仓库会泄露第三方个人信息
  - 验证：`git ls-files | grep 2026作业空间` 无结果；备份目录仍保留原版
- **按复核意见修正**
  - 文件：`CHANGELOG.md`、`08-AI交互过程证明.md`、`02-需求分析.md`、`04-详细设计.md`、`时间日志.md`、`tests/run-tests.js`；新增 `08-AI交互过程证明/2026-12-11-会话记录.md`（`06-测试报告.md` 未改动；TC-02-1 原有，本次仅补对应用例）
  - 原因：备份差异表述失效；D8 缺剔除目录与推送记录；TC-02-1 无对应用例；第 4 条用户故事缺 AC2；新表 DDL 缺外键
  - 验证：`npm test` 9/9 通过（新增 500 行解析计时）；`git ls-files | grep 2026作业空间` 无结果；推送后远端与本地一致
- **按第二轮复核修正**
  - 文件：`08-AI交互过程证明/2026-12-11-会话记录.md`、`时间日志.md`、`08-AI交互过程证明.md`、`08-AI交互过程证明/README.md`、`07-部署交付.md`、`CHANGELOG.md`
  - 原因：时间记录写成了未发生的时刻；会话记录漏记考试设计提问且未按原文标注；公开仓库残留课程自带名单未说明；部署文档仓库地址仍是占位符
  - 验证：时间与 transcript 事件时间及 `git log` 提交时间对齐；`npm test` 9/9；远端 `main` 与本地一致
- **启用 GitHub Pages**
  - 动作：Pages Source 设为 GitHub Actions（build_type=workflow），手动触发 `deploy-pages.yml`
  - 原因：此前 Pages 未启用，三次 push 触发的部署均失败
  - 验证：workflow 成功；`https://123456wzs123.github.io/isad-classflow--2503408066-/` 与 `…/html教材/index.html` 均返回 HTTP 200
- **A1 名单导入健壮性**
  - 文件：`classflow.js`（`parseRosterText` 记录行号、新增 `validateRoster`、预览校验、导入汇总）、`style.css`（校验样式）、`tests/run-tests.js`（6 个校验用例）
  - 行为：重复学号/非法学号带行号提示并跳过；专业空填「未填写」；预览与导入均显示成功/跳过计数
  - 验证：`node --check classflow.js` 通过；`npm test` 15/15；本地 Playwright 实测（预览高亮、跳过统计、追加去重），截图存 `05-实施成果/证据/`
- **A1 复核修正**
  - 文件：`classflow.js`（保留前导空行以对齐源行号；JSON 检测改用 `trimStart`）、`tests/run-tests.js`（新增前导空行用例）、`06-测试报告.md`（TC-01-4 预期与执行一致）、`04-详细设计.md`（行号说明）
  - 原因：复核发现首部空行会导致行号偏移；测试用例命名与实际夹具不符；用例设计行与执行记录不一致
  - 验证：`node --check classflow.js` 通过；`npm test` 16/16；JSON 解析回归用例通过
- **A4 答题统计增强**
  - 文件：`classflow.js`（`computeAnswerStats` 纯函数、答案键本机缓存、`showStats` 重写、CSV 导出、`downloadFile`）、`style.css`（统计行样式）、`tests/run-tests.js`（6 个统计用例）
  - 行为：各选项人数/占比/正确率、无效作答单独计数、重复作答提示、空状态、CSV（BOM）导出；答案键仅存教师本机，不扩展云端接口
  - 验证：`node --check classflow.js` 通过；`npm test` 22/22；Playwright + 本地 mock 实测（发布→答题→统计→导出、空状态），截图与 CSV 样例存 `05-实施成果/证据/`
- **A4 复核修正**
  - 文件：`05-实施成果/README.md`（证据文件名改为实际文件）、`classflow.js`（CSV 公式前缀中和；有效作答为 0 时单独提示）、`tests/run-tests.js`（新增 CSV 用例）
  - 原因：复核建议——证据文件名不一致；零有效作答误报「答案未知」；公式注入低风险
  - 验证：`node --check classflow.js` 通过；`npm test` 23/23
- **A2 云端互动可靠性**
  - 文件：`classflow-cloud.js`（`poll` 增加失败回调）、`classflow.js`（种子游标、失败降级、可见性补拉、重试、启动令牌）、`style.css`（降级条样式）、`tests/run-tests.js`（poll 与种子用例）
  - 行为：连续 3 次失败停止轮询并显示降级条；重试/回到前台恢复；重进不重放历史弹幕；不叠加定时器
  - 验证：`npm test` 25/25；Playwright + mock 实测（失败→降级→停止→重试恢复；可见性补拉；3 次快速事件后频率不变），截图存 `05-实施成果/证据/`
- **A2 复核修正**
  - 文件：`classflow.js`（轮询到的题目同步更新 `lastQuestion`；种子失败进入降级且不启动轮询；弹幕按 id 跳过已渲染消息）、`tests/run-tests.js`（种子失败用例）、`05-实施成果/README.md`、`06-测试报告.md`（频率口径注明 mock 间隔）
  - 原因：复核发现关闭面板后当前题过期、种子失败回放历史、可见性/轮询并发可能重复渲染、文档频率与默认配置不符
  - 验证：`node --check classflow.js` 通过；`npm test` 27/27（新增「种子失败→降级且不启动轮询→重试成功」用例，可防住回退）
- **课堂数据入仓（方向 1 加分项）**
  - 文件：`classflow.js`（`buildArchive`/`maskId`/`hashText`、`getOnlineSha/putOnline` 支持任意路径、教师端归档入口与预览上传）、`tests/run-tests.js`（归档路径/脱敏/字段/空数据/掩码用例）、`03`/`04` 同步
  - 行为：考勤/弹幕/题目/答卷/摘要 5 文件入仓；学号掩码、昵称 SHA-256；教师 PAT 逐文件上传；同日覆盖
  - 验证：`npm test` 30/30；本地 mock GitHub 实测 5 文件上传、脱敏检查通过；截图 `05-实施成果/证据/A5-归档上传.png`
- **入仓复核修正**
  - 文件：`classflow.js`（归档取消令牌；作答读取失败提示；文件大小改 UTF-8 字节；上传按钮禁用防并行）、`04-详细设计.md`（范围/上限/答案键依赖）、`05-实施成果/README.md`（字段名）
  - 原因：复核发现取消后预览会弹回、作答读取失败被静默吞、大小按字符计算、可双击并行上传
  - 验证：`node --check classflow.js` 通过；`npm test` 30/30
- **入仓取消逻辑修正**
  - 文件：`classflow.js`（`closeModal` 统一作废归档令牌；失败 Toast 增加令牌判断）
  - 原因：复核发现通过 ×/Esc/遮罩关闭加载弹窗时令牌未作废，归档完成后仍会弹回预览
  - 验证：浏览器 mock 实测 Esc 关闭 1.4 秒后无预览弹回；`npm test` 30/30
- **全链路回归（2026-12-11）**
  - 环节：名单导入 → 考勤 → 教师发题 → 学生作答 → 统计 → 归档上传（mock 云端/GitHub）
  - 结果：8 项检查全部通过；导入 6 行→成功 4/跳过 2；统计 4 份（有效 3）正确率 67%；归档 5 文件上传成功且脱敏；控制台 0 错误
  - 证据：`05-实施成果/证据/回归-1-导入.png`、`回归-2-统计.png`、`回归-3-归档.png`、`全链路回归-2026-12-11.md`
- **文档收尾：D6 / D7**
  - 文件：`06-测试报告.md`（23 条用例、执行记录、6 个缺陷、回归与限制）、`07-部署交付.md`（交付状态、运行/提交、回滚、监控、检查清单）
  - 原因：交付阶段要求；内容与当前代码、证据逐项核对
  - 验证：无代码改动；`npm test` 结果引用自本轮 30/30

## 格式示例（后续照此追加）

```
## YYYY-MM-DD
- feat(classflow): 重复学号检测与行号提示
  - 文件：classflow.js（confirmImport/renderPreview）
  - 原因：BUG-01，FR-01
  - 验证：node tests/run-tests.js（TC-01-1 通过）；Playwright 实测截图 xxx
```