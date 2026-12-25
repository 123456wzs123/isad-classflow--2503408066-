# CHANGELOG

记录格式：日期 · 改动文件 · 改动原因 · 验证命令与结果。

## 2026-12-25

- **fix(classflow): 修复权限校验、跨端恢复、竞态时序、演示隔离与代理边界缺陷（提交 `2cc8d55`）**
  - 文件：`classflow.js`、`classflow-cloud.js`、`html教材/演示模式.html`、`tests/mock-cloud.js`、`tests/run-tests.js`、`tools/cloud-proxy.py`
  - 原因：代码深度审读发现一批未覆盖的逻辑、权限与并发问题——未输口令即可在教师入口删课且云端 `create/finish/delete/purge` 未鉴权；跨浏览器恢复名单丢失专业并将考勤状态拍平为「正常/请假」；`endCourse` 覆盖手动标记的迟到/早退/其他且关闭弹窗后无重看入口；`localStorage` 身份与 `sessionStorage` 学生锁冲突及演示模式存储污染；`showIncomingQuestion`/`hydrateControls`/`refreshOnVisible`/`rosterPublishTimer`/延迟 `purge` 存在竞态；`submitAnswer` 查重限 500 行漏判；全表目录扫描压力与心跳窗口偏小；`loadFromRepo` 绕过校验、CSV 引号内换行/分号边界及重复列映射冲突；演示模式 `fetchAnswers` 串房与 `seedAnswers` 异步改全局身份；`cloud-proxy.py` 存在 `/.cloud/../` 路径穿越与目录无尾斜杠响应问题
  - 行为：
    - 权限与隔离：`deleteCourseFromEntry` 校验 `#cfTeacherCode`；云端 `create/finish/delete/purge` 统一走 `isAuthorizedTeacher(authCode)`；新增 `beginCourseCleanup` 在 `clearIdentity()` 前同步鉴权并按顺序执行清理；`hideDanmaku`/`withdrawQuestion` 限定 `room`；`publishQuestion` 限制最多 4 选项
    - 一致性：名单分片携带专业 `m`、跨浏览器恢复完整保留 6 种考勤状态与专业；`endCourse` 保留手动标记（`请假/迟到/早退/其他`）并将考勤持久化至 `LAST_ATT_KEY`、教师入口支持「查看上次考勤名单」；`loadFromRepo` 接回 `validateRoster`；`mappingInfo` 阻止重复列映射
    - 会话与竞态：`ID_KEY` 迁至 `sessionStorage`；演示模式经 `?demo=1` 与 `demo_` 前缀隔离全部本地存储；`showIncomingQuestion` 加 `qRenderToken`、`hydrateControls`/`refreshOnVisible` 加 `startToken`/`room`/`running` 守卫并先回放控制行再渲染历史弹幕；退出/清课时取消 `rosterPublishTimer` 并可取消延迟 `cf_danmaku` 清理；建课后复核规范记录防并发失配；归档补教师校验并按 `courseCreatedAt` 过滤
    - 性能与时钟：`submitAnswer` 查重补 `.eq("display_name", display)`；目录改增量游标缓存、`checkCourseActive` 节流至 20s；`purgeCatalogCourse` 按 50 条分批删除；心跳调至 30s/TTL 90s、回放窗口扩至 2,000 行；基于新建行 `created_at` 校准 `serverOffsetMs` 并校验签到截止（宽限 5s）
    - 解析、弹幕与配套：`splitCsvRecords` 支持引号内换行及分号/中文逗号引号，首行含学号防误判表头；`rosterJson` 保留非数字序号；实时课堂内不刷 `SEEDS` 假弹幕；字号 `step="0.5"`、`openModal` 修复嵌套焦点、`showImportSuccess` 消除重复监听；`演示模式.html` 补齐房间过滤/角色校验/安全 `seedAnswers`；`cloud-proxy.py` 规范化 `/.cloud/*` 路径、目录 `301` 重定向并校验 `Content-Length`/拒绝 `chunked`；`mock-cloud.js` 对齐重复作答与角色/选项约束
  - 验证：`node --check` 全部 4 个 JS 文件及演示页内联 JS 通过；`npm test` **63/63 通过**（新增 11 个回归用例）；`tools/cloud-proxy.py` `py_compile` 与回环测试（301/403/400/200）通过
- **全流程 E2E 实测（1 教师 + 2 学生）**
  - 环境：演示模式（3 标签，课程 `TST/E3965`）；真实 WorkBuddy 云端（经 `tools/cloud-proxy.py`，3 独立浏览器上下文 + 第 4 上下文验证跨浏览器教师恢复，课程 `TST/E3279`）
  - 结果：演示模式 **14/14 通过、0 控制台/页面报错**；真实云端 **15/15 通过**（含未输口令删课拦截、跨浏览器保留「迟到」与专业、名单外拒入、在线 2 人、弹幕去重与隐藏同步、签到 1/2、限时题单次锁定与重复拒绝、统计 50%、撤回三端同步、归档预览返回教师端、结课保留「迟到/请假」并解散两端、重看上次考勤与课程移除）；代理日志确认 3 条 `401` 为已知 RLS 限制（`PATCH cf_danmaku`、`DELETE cf_answers`、`DELETE cf_danmaku`），`PATCH cf_questions` 返回 `200`、`DELETE cf_questions` 返回 `204`；临时测试课程均已清理
- **docs: 重写现场演示脚本与交付/证明同步（提交 `3082630` 及本次提交）**
  - 文件：`09-现场演示脚本.md`、`08-AI交互过程证明.md`、`07-部署交付.md`、`CHANGELOG.md`
  - 原因：旧脚本仍按 42/43 用例、15s/45s 心跳与单学生流程编写，未能体现最新功能、安全拦截与实测基线；同步补充 2026-12-25 AI 交互记录与交付文档基线
  - 验证：与代码实现、`git log`、`npm test` 63/63 及实测结果逐项核对

- **docs(classflow): 补齐剩余教材页悬浮条脚本与归档/权限/兼容性文档（提交 `3bee3b2`）**
  - 文件：`html教材/lab-redesign.html`、`html教材/课程实验环境.html`、`04-详细设计.md`
  - 原因：核查发现 2 个配套页漏引悬浮条脚本；`04-详细设计.md` §1.4 存在两处口径不一致且缺少 `app.js` / `classflow.js` 兼容性专节
  - 行为：实现 `html教材/` 13/13 内容页全覆盖嵌入；修正 `answers.csv` 与 `cf_answers` 权限表述，补全 `409` 冲突处理与 §3.6 兼容性说明
- **feat(classflow): 年级号改为学期 + 学期考勤与答题汇总（提交 `673860b`）**
  - 文件：`classflow.js`、`classflow-cloud.js`、`html教材/演示模式.html`、`tests/mock-cloud.js`、`tests/run-tests.js`、`09-现场演示脚本.md`
  - 行为：UI 与课程模型由「年级号」改为「学期（`term`）」（支持跨年级选课，兼容读取旧 `grade`）；结课自动累加本节课考勤与随堂题表现至 `localStorage` 并通过 `sendCatalogBatch` 写入 `sessionSum` 分片（`purgeCatalogCourse` 不误删）；支持按学期/课程汇总、导出 CSV/JSON 与清空本机记录
  - 验证：`npm test` 66/66；Playwright 2 节课跨年级累加实测通过（0 报错）
- **feat(classflow): 新增「迟到确认」键并限制签到时长 1–5 分钟、最多发布 2 次、补发窗口 5 分钟（提交 `af291ca`、`8ca5465` 及本次提交）**
  - 文件：`classflow.js`、`tests/run-tests.js`、`09-现场演示脚本.md`、`08-AI交互过程证明.md`、`CHANGELOG.md`、`07-部署交付.md`
  - 行为：新增 `lateCheck` / `lateAck` 与 `settleAttendanceStatus`（已正常签到者禁用并隐藏迟到按钮，结算层正常签到优先），清晰区分正常/迟到/请假（正常缺课）/缺勤（逃课/未请假）；签到与迟到确认时长统一改为 **60–300 秒（默认 60 秒）**；每节课签到**最多发布 2 次**，且新增 `signinRetryState` 控制**第 1 次签到结束后 5 分钟内**才允许发布第 2 次（未结束或超时按钮禁用并实时倒计时）
  - 验证：`npm test` **69/69** 通过；Playwright 3 标签迟到确认实测通过（0 报错）

## 2026-12-20

- **跨浏览器一致性缺陷修复（BUG-22~25）**
  - 文件：`classflow-cloud.js`、`classflow.js`、`html教材/演示模式.html`、`tests/mock-cloud.js`、`tests/run-tests.js`、`04-详细设计.md`、`05-实施成果/README.md`、`06-测试报告.md`、`07-部署交付.md`、`09-现场演示脚本.md`、`10-跨电脑联调说明.md`、`08-AI交互过程证明.md`、`时间日志.md`、`CHANGELOG.md`、`05-实施成果/改动差异-相对课程基线.diff`、`05-实施成果/证据/测试输出-2026-12-20.txt`、`05-实施成果/证据/跨浏览器一致性验证-2026-12-20.txt`
  - 原因：教师撤回题目/隐藏弹幕不通知其他客户端；在线心跳写入 `cf_danmaku` 后各列表只从开始翻前 1000 行（名单分片 600 行），新弹幕、归档与名单分片被挤占不可见；考勤状态/备注只存本机、教师换浏览器无法恢复名单；`fetchAnswers` 无角色校验
  - 行为：新增 `fetchDanmakuLatest`（倒序 + `lt` 游标）、`sendCatalogControl`、`fetchCatalogRows`；弹幕列表改为 `state.live.chat` 缓存（进入时取最近 100 条，按 id 去重追加，上限 200）；名单分片写入课程目录 `__catalog__`（含状态/备注，600ms 合并重发），学生进入与教师换浏览器进入均从目录恢复；撤回广播 `withdrawQ`、隐藏广播 `hideDm`；归档改为最近 500 条（最多 30 页），`hydrateControls` 改为从最新往前扫 1000 行；心跳 15 秒 / TTL 45 秒；`fetchAnswers` 仅教师可调用
  - 验证：`node --check classflow.js`、`node --check classflow-cloud.js` 通过；`npm test` 46/46（新增 3 用例，输出见 `05-实施成果/证据/测试输出-2026-12-20.txt`）；Playwright 三标签页实测（`证据/跨浏览器一致性验证-2026-12-20.txt`）：学生清空 localStorage 经课程目录名单分片进入、跨页弹幕互通且不重复、隐藏/撤回约 2 秒内同步、教师新标签从目录恢复 2 人名单；页面错误 0
- **答题防重复与退出即删除课程（BUG-26/27）**
  - 文件：`classflow-cloud.js`、`classflow.js`、`html教材/演示模式.html`、`tests/mock-cloud.js`、`tests/run-tests.js`、`04-详细设计.md`、`05-实施成果/README.md`、`06-测试报告.md`、`08-AI交互过程证明.md`、`时间日志.md`、`CHANGELOG.md`、`05-实施成果/改动差异-相对课程基线.diff`、`05-实施成果/证据/测试输出-2026-12-20.txt`、`05-实施成果/证据/答题锁与课程删除验证-2026-12-20.txt`
  - 原因：学生可重复提交/修改答案（每次点击都新增答卷）；缺少删除课程能力——结束课程只标记 ended，课程号不可复用，云端答卷/题目与本机名单、答案键、作答记录残留
  - 行为：云端 `submitAnswer` 先按 `room+question_id+display_name` 查重再插入，重复拒绝；前端按本机作答记录渲染锁定态（选项禁用、已选高亮、提示不可修改，重开/刷新保持）；结束课程写入 `courseDeleted` 并从目录移除，`purgeRoom` 清理云端 `cf_answers`/`cf_questions`（`cf_danmaku` 延迟 4 秒），`clearLocalCourse` 清理本机残留；`catalogRosterRows` 只取最近一次建课后的名单分片；学生端 `checkCourseActive` 限频检查课程目录并兜底强制退出；名单分片恢复完整考勤状态；弹幕种子游标从最新一条开始（`seedDanmakuCursor`）；`parseRosterChunks` 先按 id 排序
  - 验证：`node --check` 通过；`npm test` 49/49（新增重复作答拒绝、删除课程/清理、乱序名单分片 3 个用例）；Playwright 实测（`证据/答题锁与课程删除验证-2026-12-20.txt`）：提交后选项全禁用并重开仍锁定、mock 重复提交被拒；结束课程后学生约 5 秒内退出、本机名单清空、学生课程列表为空、教师以同课程号重建成功且名单 0 人；原跨浏览器脚本回归通过；页面错误 0
- **删除课程复核修正**
  - 文件：`classflow-cloud.js`、`classflow.js`、`html教材/演示模式.html`、`tests/mock-cloud.js`、`tests/run-tests.js`、`04-详细设计.md`、`05-实施成果/README.md`、`06-测试报告.md`、`08-AI交互过程证明.md`、`CHANGELOG.md`、`时间日志.md`、`05-实施成果/改动差异-相对课程基线.diff`、证据
  - 原因：验证子代理指出——删除后重建同课程号 `fetchCourses` 返回重复课程；旧会话 `ended` 行在 4 秒延迟清理前会误踢重建的同号课程；空课程/无签到课程无法删除，切换身份不删课；课程目录中的建课行与学生名单分片未清理
  - 行为：`fetchCourses` 输出按课程号去重；身份携带 `courseCreatedAt`，`ended`/`signin`/`signinAck` 只处理本次建课的消息，`checkCourseActive` 比对建课时间；新增 `deleteCurrentCourse`（空课程/未签到确认后直接删除、切换身份确认后删除并回入口）；`createCourse` 返回带 `created_at` 的建课条目；新增 `purgeCatalogCourse` 清除目录中该课程的建课/结束行与名单分片（保留 `courseDeleted`）
  - 验证：`node --check` 通过；`npm test` 51/51（新增重建去重与目录清理 2 用例）；Playwright `verify_fixes.py` 通过（空课程删除、结束后 0.25 秒同号重建不被踢、切换身份删除课程；页面错误 0）；`answer_delete.py`、`cross_browser.py` 回归通过；输出追加至 `证据/答题锁与课程删除验证-2026-12-20.txt`

- **真实云端双浏览器联调与隐藏弹幕修正**
  - 文件：`classflow.js`、`tests/run-tests.js`、`04-详细设计.md`、`05-实施成果/README.md`、`06-测试报告.md`、`08-AI交互过程证明.md`、`时间日志.md`、`CHANGELOG.md`、`05-实施成果/改动差异-相对课程基线.diff`、`05-实施成果/证据/真实云端双浏览器联调-2026-12-20.txt`、`05-实施成果/证据/测试输出-2026-12-20.txt`
  - 原因：真实云端实测发现 `cf_danmaku` 的 UPDATE 被 RLS 拒绝（row-level security policy），隐藏弹幕依赖 `hideDanmaku` 更新导致真实环境无效；同时实测确认匿名角色无 DELETE 权限
  - 行为：隐藏弹幕改以 `hideDm` 控制消息为主（本机立即隐藏并广播，`hideDanmaku` 仅尽力同步）；`state.live.hiddenDm` 记录已隐藏 id，`hydrateControls` 回放历史 `hideDm`，发送弹幕动画与归档均按隐藏状态处理
  - 验证：`node --check classflow.js` 通过；`npm test` 52/52（新增后加入客户端回放 hideDm 用例）；两个独立 Chromium 浏览器实例连真实云端全流程 14 步通过（`证据/真实云端双浏览器联调-2026-12-20.txt`）；撤回题目真实云端复测通过；测试课程已清理

- **学生入口空态、教师已有课程管理与归档返回**
  - 文件：`classflow.js`、`04-详细设计.md`、`05-实施成果/README.md`、`06-测试报告.md`、`08-AI交互过程证明.md`、`时间日志.md`、`CHANGELOG.md`、`05-实施成果/改动差异-相对课程基线.diff`、`05-实施成果/证据/教师课程管理与归档返回验证-2026-12-20.txt`、`05-实施成果/证据/测试输出-2026-12-20.txt`
  - 原因：学生端在没有已创建课程时应为空（不能出现默认班级/课程）；缺少教师端删除历史课程的入口；归档预览关闭后未返回教师端面板
  - 行为：教师入口新增「已有课程」列表（`renderTeacherCourseList`）与「删除」按钮（`deleteCourseFromEntry`，确认后写 `courseDeleted` 并尽力清理目录/房间）；归档预览底部按钮改为「返回教师端 | 上传归档」（`liveBack`）；学生入口空目录显示「暂无年级」「暂无课程（请等待教师创建）」
  - 验证：`node --check classflow.js` 通过；`npm test` 52/52；演示模式 Playwright 实测（`证据/教师课程管理与归档返回验证-2026-12-20.txt`）通过；`cross_browser.py`、`answer_delete.py` 回归通过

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
  - 行为：各选项人数/占比/正确率、无效作答单独计数、重复作答提示、空状态、CSV（BOM）导出；答案键沿用云端现有字段，学生查询不返回，教师端另存本机缓存（后修正：原「仅存教师本机」表述不准确）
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
- **D1–D3 图示补全**
  - 文件：`01-规划与可行性.md`（三周里程碑 timeline）、`02-需求分析.md`（用例图，含 include/extend）、`03-总体设计.md`（架构图、模块结构图）、`07-部署交付.md`（交付状态与检查清单更新）
  - 原因：考卷要求图示；无文字说明的图按 50% 计分
  - 验证：Mermaid 本地渲染 4/4 成功、0 语法错误；图示与代码、用例清单逐项一致
- **D8 整理**
  - 文件：`08-AI交互过程证明.md`（D8 要求对照、人机分工更新、索引与同步说明）、`07-部署交付.md`（D8 状态）
  - 原因：按 D8 五项要求逐项对齐；原始 transcript 含第三方信息，导出到仓库需本人明确授权
  - 验证：文档与既有交互记录逐条核对；无代码改动；未入库任何 transcript 副本
- **D8 transcript 导出（经本人授权）**
  - 文件：新增 `08-AI交互过程证明/2026-12-11-Claude-Code-原始消息导出.md`；`08-AI交互过程证明.md`、`07-部署交付.md` 状态与索引更新
  - 内容：仅用户/助手文本消息（106 条），工具调用与工具输出未导出；本机路径、8–12 位学号、疑似令牌已脱敏
  - 验证：扫描路径/学号/令牌/第三方作业文件/姓名抽样均 0 命中；文件约 70KB
- **正文润色与证据补充**
  - 文件：`01`（考卷 1.1 对应说明、Won't 三项、里程碑口径）、`02`（验收标准→用例映射、NFR 实现位置与达成情况）、`03`（接口调用方/频率/幂等、入仓鉴权与回滚）、`04`（ER 图、两张时序图、状态图、线框、安全与公平性按实际实现改写）、`05`（证据索引、演示数据说明）、`07`（交付状态）
  - 原因：完成各文档 TODO；D4 补齐评分点要求的四类图；NFR-05 按实际情况标注未达成
  - 验证：Mermaid 8/8 渲染成功、0 语法错误；ER 元素级检查清晰；无代码改动
- **现场演示脚本与演示模式**
  - 文件：新增 `09-现场演示脚本.md`（4 分钟路线、演示数据、预设问答、应急、验证记录模板）、`html教材/演示模式.html`（iframe 加载教材页 + 本地 mock 云端/GitHub + 演示助手按钮）
  - 原因：现场演示需要可重复、且不写生产数据的稳定环境
  - 验证：演示模式实测——教师发题、模拟 4 份作答、统计 67%、模拟断网 6 秒出现降级条、重试恢复；证据 `05-实施成果/证据/演示模式.png`
- **演示脚本复核修正**
  - 文件：`09-现场演示脚本.md`（同步降级移到归档前、令牌预填说明、徽标坐标、答案键表述）、`html教材/演示模式.html`（会话标记避免自动弹导入、预填 `demo-token`）、`04-详细设计.md`、`05-实施成果/README.md`（答案键表述）
  - 原因：复核发现按脚本操作归档会因缺令牌卡住；降级条只在课堂面板显示；徽标在左下角；「答案键只存本机」与云端实际字段不符
  - 验证：演示模式实测——首次点击不弹导入；归档令牌预填并上传 5/5；教师面板降级/重试正常
- **演示模式补「填入教师口令」（2026-12-18）**
  - 文件：`html教材/演示模式.html`（新增按钮：自动填入教师身份、课堂号与演示口令）、`09-现场演示脚本.md`（直接写出演示口令 `isad-teacher-2026` 及其出处 `classflow-cloud.js:17`）
  - 原因：脚本只写「见 js 文件」，现场查找演示口令耗时
  - 验证：演示模式实测——点「填入教师口令」后角色/课堂号/昵称/口令自动填好，可直接进入教师端
- **演示口令单一来源与 README 说明（2026-12-18）**
  - 文件：`html教材/演示模式.html`（口令提为 `DEMO_TEACHER_CODE` 常量，消除三处重复）、`README.md`（直接写出口令值与出处）
  - 原因：复核指出演示页内口令值多处重复、README 仍是「去 js 里找」的写法
  - 验证：演示模式实测按钮填入口令并成功进入教师端；`npm test` 30/30
- **弹幕字号分离（2026-12-18）**
  - 文件：`classflow.js`（偏好拆为 `ownSize`/`otherSize`；我的字号 ≥ 其他字号；旧 `size` 迁移）、`style.css` 沿用、`04-详细设计.md`、`05-实施成果/README.md`、`06-测试报告.md`
  - 原因：字号改动同时作用于自己和他人不合理；自己的弹幕若小于他人容易被埋住
  - 验证：浏览器实测——默认中/中；其他调大→我的自动跟随且我的下拉禁用更小选项；其他调小后我的可独立调小；我的 19px/其他 15px 生效；旧偏好 `size:lg` 迁移为 lg/lg；刷新保留；截图 `05-实施成果/证据/弹幕-字号分离.png`
- **弹幕 pt 字号输入与字体选择（2026-12-18）**
  - 文件：`classflow.js`（字号改为 8–48pt 数值输入 + 预设 datalist；新增字体 `font` 偏好，对全部弹幕生效；旧 sm/md/lg 迁移 11/14/18pt）、`style.css`（输入框/字体下拉样式）、`04`/`05`/`06`
  - 原因：三档字号太粗；需要像 Word 一样输入/选择 pt；字体希望统一可改
  - 验证：浏览器实测——默认 14/14pt；其他 18 → 我的跟随 18 且 min=18；我 20/其他 10 生效；我的 5 被夹到≥其他、其他 60 夹到 48；选宋体后已有与新弹幕均为宋体；旧偏好 `ownSize:"lg", otherSize:"sm"` → 18/11pt；刷新保留；截图 `05-实施成果/证据/弹幕-pt字号与字体.png`
- **本地弹幕交互修复（2026-12-12）**
  - 文件：`classflow.js`（弹幕开关与输入分离、右下输入浮层、显式「关闭弹幕」）、`style.css`（浮层样式）
  - 原因：收起输入框后再点「弹幕」会误关闭弹幕；居中弹窗输入不便且样式粗糙
  - 验证：浏览器实测 6 步——开启、收起、重开、发送、显式关闭、再次开启全部通过；截图 `05-实施成果/证据/弹幕输入浮层.png`；打印时同时隐藏输入浮层
- **弹幕可识别性与显示设置（2026-12-12）**
  - 文件：`classflow.js`（我的弹幕「我」徽标与高亮、固定轨道、字号/颜色偏好持久化）、`style.css`（徽标/胶囊/设置色板）
  - 原因：弹幕多时无法辨认自己发送的内容；纵向位置随机难以查找；字号与颜色不可调
  - 验证：浏览器实测——3 条自发弹幕均带「我」徽标且固定在 8%/20% 轨道，其他弹幕从 32% 起；切换大号/黄色后新弹幕字号 25px、其他弹幕改黄字（自己的保持黄底深字），刷新后偏好保留；截图 `05-实施成果/证据/弹幕-我的标识与设置.png`
- **弹幕复核修正（2026-12-12）**
  - 文件：`classflow.js`（互动面板发送也标记为「我」；轮询跳过自己的回显避免重复；偏好校验改用 hasOwnProperty）、`04-详细设计.md`（字号/颜色作用范围写准）
  - 原因：复核建议——互动模式自身弹幕未标记；自己的云端回显会重复渲染；尺寸校验可被原型链键绕过
  - 验证：`npm test` 30/30；演示模式互动面板发送后「我」标识正常且无重复回显
- **弹幕自身回显改为按 id 识别（2026-12-12）**
  - 文件：`classflow.js`（记录本机发送的弹幕 id；轮询按 id 跳过回显，不再按昵称）、`04-详细设计.md`
  - 原因：按昵称跳过会让同昵称的同学互相看不到弹幕
  - 验证：演示模式实测自己发送只渲染一次；他人弹幕正常显示

- **通读仓库查缺漏与文档一致性修正（2026-12-18）**
  - 文件：`README.md`（弹幕说明更新为开关与输入分离、pt 字号/字体/颜色）、`07-部署交付.md`（§5 与 D8 附件状态一致）、`08-AI交互过程证明.md`（② 去掉「待授权导出」、补交互 29–30）、`08-AI交互过程证明/README.md`、`08-AI交互过程证明/2026-12-11-会话记录.md`（补交互 34–35）、`02-需求分析.md`（移除 FR-13 占位，注明 FR-12 未实施）、`05-实施成果/README.md`（存放约定与最终用例数口径）、`时间日志.md`（阶段对照替换空模板）、新增 `05-实施成果/改动差异-相对课程基线.diff`
  - 原因：文档与实现/附件状态不一致（README 弹幕仍写「再次点击关闭」；07 仍写 transcript 未入库；D8 仍写待授权导出；05 缺任务 A 要求的修改源文件）；空模板与占位提示留在交付物中
  - 验证：`node --check classflow.js`、`node --check classflow-cloud.js` 通过；`npm test` 30/30；diff 由 `git diff 2b3fb83 -- classflow.js classflow-cloud.js style.css` 生成（当时 1311 行；后续多次修复后以当前文件为准）

- **JS 缺陷排查与修复（2026-12-18）**
  - 文件：`classflow.js`（`GH_REPO`/`GH_API` 改指向本人仓库；`seeding` 守卫与 `stopLiveSync` 重置游标；`livePublish` 选项 2–4 个与答案下标校验；教师列表/统计改分页取最近 100 条；超 12 列截断；互动发弹幕未开弹幕层时提示）、`classflow-cloud.js`（`poll` 在途保护；`publishQuestion` 选项≥2 与答案下标归零；`submitAnswer` 拒绝 NaN 选项；`fetchDanmaku` limit 下限）、`html教材/演示模式.html`（mock `withdrawQuestion` 置 `published=false`；`poll` 在途保护）、`tests/run-tests.js`（新增 4 个用例）
  - 原因：通读复核发现——上传/归档指向无写权限的课程原仓库；种子未返回时窗口可见会从 0/旧游标补拉重放历史弹幕；慢网络下轮询请求叠加；教师列表只显示最早 100 条；选项超过 4 个显示 undefined、答案下标越界正确率未知；15 列宽表预览错位；互动发弹幕未开弹幕层无反馈；演示撤回无效
  - 验证：`node --check classflow.js`、`node --check classflow-cloud.js`、演示页内联脚本 `node --check` 通过；`npm test` 34/34（当时，后续补充后 35/35；输出存 `05-实施成果/证据/测试输出-2026-12-18.txt`）；`git diff 2b3fb83 -- classflow.js classflow-cloud.js style.css` 重新生成 `05-实施成果/改动差异-相对课程基线.diff`

- **75 行 XLS 数据实测与补充修复（2026-12-18）**
  - 测试数据：`学生记分册639320056861959366.xls`（75 行，列 `序号,学号,姓名,专业,班级`，学号均为 10 位、无重复；含 2/3/4/6/7 字姓名与多余「班级」列；**含姓名学号，未复制进仓库**）
  - 浏览器实测（Chromium，本地 HTTP + 演示模式 mock）：导入预览「75 行 · 可导入 75 / 跳过 0」（班级列映射为「不使用」）；导入 75 行、名单表 75 行、搜索「张」3 行、按学号 1 行、请假筛选、状态/备注持久化；追加同一行提示「重复 1」；教师端发题校验/正常发布/模拟 4 份作答/统计 67%/撤回；注入 120 条弹幕教师列表显示最近 100 条（dm120→dm21）；归档 5 文件上传成功；学生互动发弹幕提示「弹幕已发送」；名单上传成功后按钮禁用
  - 发现并修复的缺陷：BUG-11 演示助手面板在父页面 z-index 高于 iframe 内弹窗，展开时遮住右上角约 40px，原生点击「切换身份/关闭」被拦截 → 面板加收起/展开并在动作后自动收起；BUG-12 同步尚未启动（SDK ready 前）时可见性事件从 lastDm=0 补拉 → `seeding` 初值 true + `ready()` 失败也进入 `startLiveSync` 显式降级；BUG-13 名单上传按钮可双击并发提交 → 提交中/成功后禁用，失败恢复
  - 文件：`classflow.js`、`html教材/演示模式.html`、`tests/run-tests.js`（新增「未开始同步前可见性不补拉」）、`05`/`06`/`07`/`09`/`08`/`时间日志`
  - 验证：`node --check` classflow.js / classflow-cloud.js / 演示页内联脚本通过；`npm test` 35/35；Chromium 实测通过（见 `06-测试报告.md` TC-08-8/9）

- **学生端名单门禁与学号校验（2026-12-18）**
  - 文件：`classflow.js`（`openLiveEntry` 学生身份增加学号输入 `#cfLiveSid`、姓名自动匹配只读、提示名单人数/未命中；`enterLive` 学生校验名单存在、学号 8–12 位且在名单中、姓名与名单一致，无名单时先尝试仓库 `选课名单.json` 再提示；新增 `rosterStudents()`/`findRosterStudent()`、`finishEnterLive()`）、`style.css`（只读输入样式）、`README`/`04`/`05`/`06`/`07`/`09`
  - 原因：学生进入课堂未要求先导入名单，也不校验姓名/学号是否在名单中；姓名可重复，应以唯一学号为准
  - 验证：Chromium 三页面实测——未导入名单进入学生端提示「请先导入选课名单后再进入学生端」；学号 9999999999 提示不在名单；输入 2503408001 自动匹配「张三」（只读）并进入，2503408006 匹配「赵六」；教师端仍可凭口令进入；随后学生 B/C 发弹幕、教师发题、B/C 作答、教师统计 50% 全部互通；控制台 0 错误；`npm test` 35/35

- **跨电脑联调说明文档（2026-12-18）**
  - 文件：新增 `10-跨电脑联调说明.md`；`README.md` 内容表加链接
  - 内容：方案 A（`python tools\cloud-proxy.py 8080` + 各设备访问 `http://<教师IP>:8080/html教材/index.html`）与方案 B（各机 `python -m http.server 8000` 访问 `localhost:8000`）、CORS 原因、实测记录（TC-11-1/11-2）、边界与注意
  - 原因：现场演示难搬两台电脑，写成文件供演示后给老师查看

- **跨电脑联调：局域网同源云代理（2026-12-18）**
  - 文件：新增 `tools/cloud-proxy.py`（Python 标准库：托管仓库静态页 + 将 `/.cloud/*` 服务端转发到 WorkBuddy 云端 + HTML 注入 `window.CF_CLOUD_ENDPOINT=location.origin`）；`classflow-cloud.js`（`CFG.endpoint` 支持 `window.CF_CLOUD_ENDPOINT` 覆盖）；`README`/`04`/`06`/`07`/`09`
  - 原因：云端 CORS 白名单只放行 `http://localhost:8000`，其他电脑/手机用 `http://<教师电脑IP>:8080` 会被 403；由教师电脑代理即可让任意同局域网设备联调真实云端
  - 验证：`python tools/cloud-proxy.py 8080` + 两个独立浏览器上下文（origin 为 localhost:8080）：教师建课 `TST/Q7411` → 导入名单 → 另一上下文学生看到「代理联调2 · 代理老师 · 课程号 Q7411」并凭学号进入 → 教师端在线 1 人；仅 favicon 404；`npm test` 42/42；`node --check` 通过

- **真实云端跨浏览器联调通过（2026-12-18）**
  - 验证方式：本地 `python -m http.server 8000` 打开正常页 `http://localhost:8000/html教材/index.html`（非演示模式），两个独立浏览器上下文分别当教师/学生，连接真实 WorkBuddy 云端三表
  - 结果：教师建课（TST/Z5570，写 `__catalog__`）→ 另一浏览器学生课程下拉出现「联调测试课程 · 测试老师 · 课程号 Z5570」→ 未导名单提示拒绝 → 导入 3 行名单（分片写入房间）→ 学生以 2503408001 进入 → 教师端在线 1 人 → 签到/确认 → 60 秒限时题发布、学生作答 → 统计 100%、未作答 1 人、请假 1 人不计 → 结束课程考勤名单 正常1/请假1/缺勤1，全链路通过（仅 favicon 404）
  - 发现：云端 CORS 白名单仅放行 `http://localhost:8000`，GitHub Pages 来源（`https://123456wzs123.github.io`）预检返回 403（已用 OPTIONS 实测）；属云端后台配置，需更深层控制，本次不改，文档注明真实云端须走 localhost:8000
  - 文件：`04-详细设计.md`、`06-测试报告.md`（新增 TC-11-1，计数 41 条）、`07-部署交付.md`、`09-现场演示脚本.md`、`README.md`、`08-AI交互过程证明.md`、`时间日志.md`
  - 备注：实测在生产云端留下测试课程 `TST/Z5570`（`cf_danmaku` `__catalog__` 1 行 + 房间 TST/Z5570 的名单分片/签到/在线控制行、`cf_questions` 1 题、`cf_answers` 1 份），需清理可在云端后台操作

- **课堂流程重构：课程/名单门禁/签到/在线/限时题/考勤（2026-12-18）**
  - 文件：`classflow.js`（课程目录 `fetchCourses/createCourse`；教师建课入口与口令；学生选年级/课程+名单内学号校验；sessionStorage 身份锁定；名单按课程分存 `isad_classflow_rosters_v1`；校验改为学号姓名必填、导入状态仅正常/请假；名单分片 `roster` 控制消息发布与重组；在线心跳/在线人数；签到发布/确认/教师端进度与提示；限时题 options `__meta` 解析、学生端倒计时与截止禁答、未作答名单/统计；结束课程生成考勤名单并下载；聊天与控制消息分流 `chatRows`；`bootLive` 延后到 load 之后启动）、`classflow-cloud.js`（`setIdentity` 扩展字段、答卷 display_name 带学号、`publishQuestion` 支持 duration、`createCourse/fetchCourses/fetchRoomDanmaku`）、`style.css`（新增表单/签到/在线/倒计时样式）、`html教材/演示模式.html`（mock 同步 courses、提交/发布签名与新云端一致、fillTeacher 填新字段）、`tests/mock-cloud.js`（新签名）、`tests/run-tests.js`（更新/新增用例至 42）、`README`/`02`/`04`/`05`/`06`/`07`/`09`
  - 原因：理顺真实课堂流程——教师先建课再导名单防止学生捏造名单；学生须名单内学号进入且不可切换身份；课程/年级/课程号三层选择；在线人数、签到与结束考勤；限时题与未作答统计；签到/在线/名单同步/目录等控制通信复用现有云端三表并过滤
  - 验证：`node --check` classflow.js / classflow-cloud.js / 演示页内联脚本通过；`npm test` 42/42；Chromium 演示模式全流程实测——建课前学生进课提示未导入名单、错学号拒绝、导入 8 行=成功4/跳过4（缺学号/缺姓名/重复/非法；迟到按正常警告）、两学生进入在线 2 人、签到 1/应到3、限时题倒计时与到期禁答、未作答名单仅列未请假未答者、结束考勤 正常1/请假1/缺勤2、归档「弹幕 0、题目 2、作答 2」5 文件上传；另测清空 localStorage 后走名单控制分片进入与刷新恢复身份；控制台 0 错误

- **多端互通修复（2026-12-18）**
  - 文件：`classflow.js`（新增 `refreshStudentDanmaku()`：学生端显示「课堂弹幕」列表，最近 100 条可见弹幕，轮询到新弹幕/发送后刷新，自己的行高亮；`handleDanmakuRows` 学生端也刷新列表）、`style.css`（`.cf-dm-mine` 左侧黄条高亮）、`html教材/演示模式.html`（mock 通过 BroadcastChannel 在同一浏览器多标签间同步 dm/qs/ans 新增与隐藏/撤回更新；面板说明更新）、`README`/`04`/`05`/`06`/`07`/`09`
  - 原因：核心诉求「多人开页面、教师与学生互动互通」；原先学生端面板没有弹幕列表，本地弹幕层关闭时云端弹幕经 `shoot()` 被静默丢弃，B 看不到 A 的弹幕；演示模式 mock 为单页内存，多标签互不相通
  - 验证：Chromium 同浏览器打开 3 个演示页（教师 A、学生 B/C）：C 发弹幕 → B 列表与教师端 2 秒内可见；B 发弹幕 → C 可见且 B 自己行高亮；教师发题 → B/C 都看到；B 选 A、C 选 B → 教师统计 2 份、正确率 50%；控制台 0 错误；截图 `05-实施成果/证据/多端互通-教师端.png`、`多端互通-学生端.png`；`npm test` 35/35

- **弹幕字号选择框与自弹幕边框标识（2026-12-18）**
  - 文件：`classflow.js`（字号预设扩为 8–48 常见字号；输入浮层为我的/其他字号各加一个下拉选择框，与 pt 数值输入双向同步，自定义值临时入列；我的下拉禁用小于其他字号的选项；移除数字框的 datalist 与「我」文字徽标；上下箭头步进改为 1pt）、`style.css`（输入浮层加宽至 400px 并放大字号/控件；`.cf-dm-own` 改为高亮黄色边框 + 深色底；移除 `.cf-dm-me`；下拉样式）、`README`/`04`/`05`/`06`/`09`
  - 原因：字号只能点数值框上下箭头不方便，需要可直接选择的字号框；自弹幕标识不应写「自己/我」文字，改为像弹幕平台一样的醒目边框
  - 验证：浏览器实测——下拉选我的 20/其他 24（我的自动跟随 24，我的下拉选项中 <24 全部禁用）、我的下拉选 32、输入自定义 30 后下拉显示 30；发送后 `.cf-dm-own` 文本无「我」徽标，边框 `2px solid rgb(255,224,102)`、深色底、30pt；刷新后 30/24 持久化；`npm test` 35/35；截图存 `05-实施成果/证据/弹幕-选择框与边框.png`

- **现场演示脚本精进（2026-12-18）**
  - 文件：`09-现场演示脚本.md`
  - 改动：补充演示助手折叠/展开操作（每步动作后自动收起，下一步先点「展开」）；弹幕段更新为输入浮层、「我」标识/固定轨道/pt 字号/字体并明确「关闭弹幕」按钮；名单段补充关闭弹窗步骤与逐行预期结果表（修正占位学号 `—3`）；补充线上缓存强刷、配置值 `GH_REPO`、2 条预设问答（多列/大数据、Pages 缓存）与 3 条应急处理；评分对应补充弹幕增强与 13 条缺陷
  - 原因：旧脚本与弹幕新交互/演示助手折叠行为/真实数据规模不一致，且缺少多列 Excel 与缓存问题的问答
  - 验证：文档与实际 UI 逐项核对（对照 Chromium 实测流程与 `04-详细设计.md` §3.4）

- **现场演示方案重构：真实多设备优先 + mock 兜底（2026-12-18）**
  - 文件：`09-现场演示脚本.md`（重写）
  - 改动：主轴从「本地 mock 演示」改为「方案 A 真实云端多设备课堂（`python tools\cloud-proxy.py 8080`，教师电脑+学生手机/电脑同局域网）+ 方案 B 本地 mock 兜底」；补 15 分钟真实多设备检查清单（IP/防火墙/AP 隔离/热点备用）、5 分钟真实演示路线（建课→导入 8 行→学生错学号被拒→名单学号进入/锁定→在线 2 人→弹幕互通→签到→限时题/未作答→结束考勤下载→归档）、mock 压缩路线、真实/模拟数据表、预设问答（CORS、真实云端、安全边界、到期判定）、应急（AP 隔离/热点/端口占用/切换 mock）与验证记录模板
  - 原因：项目已完善为可直接使用的课堂工具，演示应从「原型 mock」改为展示真实多设备可用性，同时保留不依赖网络的兜底

- **结束课程退出 / 强制学生退课 / 单教师单课程（2026-12-18）**
  - 文件：`classflow.js`（`activeCourses()` 过滤已结束课程；教师入口校验已结束课程不可再进、同一教师姓名存在其他进行中课程时拒绝；学生入口拒绝 ended；`endCourse` 生成考勤后写 `courseEnded` 目录标记、广播 `ended`、清除教师身份/解锁/停同步，仅保留考勤弹窗（下载/返回入口）；`forceLeave()` 统一退出并用于学生端与历史 `ended` 回放；`handleControlRow`/`hydrateControls` 收到 ended 即强制退出；`wireFoot` 增加 `exitToEntry`）、`classflow-cloud.js`（`finishCourse` 写 `courseEnded`；`fetchCourses` 解析 ended 标记）、`html教材/演示模式.html`（mock `finishCourse`、courses 行 `ended`、跨标签 `courseEnded` 广播）、`tests/mock-cloud.js`、`tests/run-tests.js`（新增 mock 结束课程用例，共 43/43）、`README`/`02`/`04`/`05`/`06`/`07`/`09`
  - 原因：用户指出结束课程后教师应立刻退出、学生应被逐出、一位教师不能同时教两门课
  - 验证：`node --check` 通过；`npm test` 43/43；Chromium 演示模式实测——同一教师名再建 C02 被拒（提示已有进行中 C01）；结束 C01 后教师身份 null、考勤弹窗标题「已退出教师端」；学生弹窗关闭、提示被退出、身份 null、重开入口年级/课程「暂无」；再进 C01 提示已结束；返回入口后建 C02 成功。

## 格式示例（后续照此追加）

```
## YYYY-MM-DD
- feat(classflow): 重复学号检测与行号提示
  - 文件：classflow.js（confirmImport/renderPreview）
  - 原因：BUG-01，FR-01
  - 验证：node tests/run-tests.js（TC-01-1 通过）；Playwright 实测截图 xxx
```