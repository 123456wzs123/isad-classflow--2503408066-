// 本地断言测试：node tests/run-tests.js
// 覆盖当前已有的纯逻辑（名单解析）；A1/A2/A4 实现后在此追加用例。
"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { createMockCloud } = require("./mock-cloud");

let pass = 0, fail = 0;
async function test(name, fn) {
  try {
    await fn();
    pass++;
    console.log("PASS  " + name);
  } catch (e) {
    fail++;
    console.log("FAIL  " + name + "\n      " + e.message);
  }
}
function eq(actual, expected, label) {
  const a = JSON.stringify(actual), b = JSON.stringify(expected);
  if (a !== b) throw new Error((label || "值不相等") + "：期望 " + b + "，实际 " + a);
}

function makeEl() {
  return {
    hidden: true, className: "", textContent: "", innerHTML: "", value: "",
    style: {}, classList: { add() {}, remove() {}, toggle() {} },
    setAttribute() {}, getAttribute() { return null; }, appendChild() {}, remove() {},
    addEventListener() {}, querySelector() { return null; }, querySelectorAll() { return []; },
    focus() {}, matches() { return false; }
  };
}

function makeSandbox() {
  const listeners = {};
  const documentStub = {
    visibilityState: "visible",
    _listeners: listeners,
    addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
    getElementById() { return null; }, querySelector() { return null; },
    querySelectorAll() { return []; }, createElement() { return makeEl(); },
    body: { appendChild() {}, classList: { add() {}, remove() {} } },
    head: { appendChild() {} }, scripts: []
  };
  const sandbox = {
    document: documentStub,
    localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
    sessionStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
    fetch: () => Promise.reject(new Error("测试环境禁网")),
    indexedDB: undefined,
    confirm: () => false,
    setTimeout, clearTimeout, setInterval, clearInterval,
    JSON, Math, Date, Array, String, Number, parseInt, parseFloat, isNaN,
    encodeURIComponent, decodeURIComponent, unescape,
    URL: { createObjectURL: () => "blob:test", revokeObjectURL() {} },
    Blob: function () {},
    TextEncoder,
    btoa: (s) => Buffer.from(s, "binary").toString("base64"),
    console
  };
  sandbox.window = sandbox;
  return sandbox;
}

function loadScriptInSandbox(file) {
  const sandbox = makeSandbox();
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", file), "utf8"), sandbox, { filename: file });
  return sandbox;
}

function loadClassFlowSandbox() {
  const sandbox = loadScriptInSandbox("classflow.js");
  if (!sandbox.window.ClassFlow) throw new Error("classflow.js 未导出 window.ClassFlow");
  return sandbox;
}

function loadClassFlow() {
  return loadClassFlowSandbox().window.ClassFlow;
}

function loadClassFlowCloud() {
  const sandbox = loadScriptInSandbox("classflow-cloud.js");
  if (!sandbox.window.ClassFlowCloud) throw new Error("classflow-cloud.js 未导出 window.ClassFlowCloud");
  return sandbox.window.ClassFlowCloud;
}

(async function main() {
  const CF = loadClassFlow();

  await test("解析：中文逗号 + 表头", async () => {
    const p = CF.parseText("序号，学号，姓名，专业\n1，2503408001，张三，信息资源管理");
    eq(p.hasHeader, true);
    eq(p.header, ["序号", "学号", "姓名", "专业"]);
    eq(p.rows, [["1", "2503408001", "张三", "信息资源管理"]]);
  });

  await test("解析：JSON 输入", async () => {
    const p = CF.parseText('[{"学号":"2503408099","姓名":"测试","专业":"档案学"}]');
    eq(p.rows.length, 1);
    eq(p.rows[0][1], "2503408099");
  });

  await test("解析：CSV 引号内逗号", async () => {
    const p = CF.parseText('学号,姓名,专业\n2503408001,"张三, Jr.",信息资源管理');
    eq(p.rows[0][1], "张三, Jr.");
  });

  await test("解析：TSV 无表头自动映射", async () => {
    const p = CF.parseText("1\t2503408001\t张三\t信息资源管理\n2\t2503408002\t李四\t档案学");
    eq(p.hasHeader, false);
    eq(CF.guessMapping(p), { "序号": 0, "学号": 1, "姓名": 2, "专业": 3 });
  });

  await test("解析：空文本", async () => {
    const p = CF.parseText("");
    eq([p.header.length, p.rows.length, p.hasHeader], [0, 0, false]);
  });

  await test("解析：500 行名单耗时 <= 1 秒", async () => {
    const lines = ["序号,学号,姓名,专业"];
    for (let i = 1; i <= 500; i++) lines.push(i + "," + (2503408000 + i) + ",学生" + i + ",信息资源管理");
    const t0 = Date.now();
    const p = CF.parseText(lines.join("\n"));
    const ms = Date.now() - t0;
    eq(p.rows.length, 500);
    if (ms > 1000) throw new Error("解析耗时 " + ms + "ms，超过 1000ms");
  });

  await test("校验：重复学号标出对方行号并跳过", async () => {
    const p = CF.parseText("学号,姓名,专业\n2503408001,张三,信息\n2503408001,李四,档案");
    const v = CF.validateRoster(p, CF.guessMapping(p), []);
    eq([v.stats.ok, v.stats.skipped, v.stats.duplicate], [1, 1, 1]);
    const dup = v.issues.filter((x) => x.type === "duplicate")[0];
    eq(dup.line, 3);
    if (!/第 2 行/.test(dup.message)) throw new Error(dup.message);
  });

  await test("校验：非法学号跳过并给行号", async () => {
    const p = CF.parseText("学号,姓名\n25abc08003,李四");
    const v = CF.validateRoster(p, CF.guessMapping(p), []);
    eq([v.stats.ok, v.stats.invalidId], [0, 1]);
    eq(v.issues[0].line, 2);
  });

  await test("校验：专业为空填「未填写」并提示", async () => {
    const p = CF.parseText("学号,姓名,专业\n2503408001,张三,");
    const v = CF.validateRoster(p, CF.guessMapping(p), []);
    eq(v.stats.ok, 1);
    eq(v.rows[0].专业, "未填写");
    eq(v.stats.missingMajor, 1);
  });

  await test("校验：缺学号的记录跳过（不使用占位学号）", async () => {
    const p = CF.parseText("学号,姓名,专业\n,王五,信息");
    const v = CF.validateRoster(p, CF.guessMapping(p), []);
    eq([v.stats.ok, v.stats.skipped, v.stats.noId], [0, 1, 1]);
    eq(v.rows.length, 0);
  });

  await test("校验：缺姓名的记录跳过", async () => {
    const p = CF.parseText("学号,姓名,专业\n2503408001,,信息\n2503408002,李四,信息");
    const v = CF.validateRoster(p, CF.guessMapping(p), []);
    eq([v.stats.ok, v.stats.skipped, v.stats.noName], [1, 1, 1]);
    eq(v.rows[0].姓名, "李四");
  });

  await test("校验：导入时状态只能预设正常/请假", async () => {
    const p = CF.parseText("学号,姓名,状态\n2503408001,张三,请假\n2503408002,李四,迟到\n2503408003,王五,正常");
    const v = CF.validateRoster(p, CF.guessMapping(p), []);
    eq(v.rows.map((r) => r.状态), ["请假", "正常", "正常"]);
    eq(v.stats.statusAdjusted, 1);
    if (!/迟到/.test(v.issues.filter((x) => x.type === "statusAdjusted")[0].message)) throw new Error("缺状态提示");
  });

  await test("题目：options 中的 __meta 解析为限时，不进入选项", async () => {
    const raw = JSON.stringify(["甲", "乙", { __meta: 1, duration: 60, deadline: 1700000000000 }]);
    const pq = CF.parseQuestion(raw);
    eq(pq.options, ["甲", "乙"]);
    eq([pq.duration, pq.deadline], [60, 1700000000000]);
    eq(pq.options.length, 2);
  });

  await test("名单分片：重组最近一次分片名单", async () => {
    const data = JSON.stringify([{ s: "2503408001", n: "张三", st: "请假" }, { s: "2503408002", n: "李四", st: "正常" }]);
    const parts = [data.slice(0, 20), data.slice(20)];
    const rows = parts.map((d, i) => ({ id: i + 1, content: "\u0001CF:" + JSON.stringify({ t: "roster", p: "r1", i, n: parts.length, d }) }));
    rows.push({ id: 3, content: "\u0001CF:" + JSON.stringify({ t: "roster", p: "r2", i: 0, n: 1, d: "[]" }) });
    eq(CF.parseRosterChunks(rows), []);
    eq(CF.parseRosterChunks(rows.slice(0, 2)).map((s) => [s.学号, s.姓名, s.状态]), [["2503408001", "张三", "请假"], ["2503408002", "李四", "正常"]]);
  });

  await test("作答者识别与未作答统计（学号优先、排除请假）", async () => {
    const roster = [{ 学号: "2503408001", 姓名: "张三", 状态: "正常" }, { 学号: "2503408002", 姓名: "李四", 状态: "请假" }, { 学号: "2503408003", 姓名: "王五", 状态: "正常" }];
    eq(CF.sidFromDisplay("张三（2503408001）", roster), "2503408001");
    eq(CF.sidFromDisplay("王五", roster), "2503408003");
    const r = CF.computeNonResponders(7, [{ display_name: "张三（2503408001）", choice: 0 }], roster);
    eq(r.done.map((s) => s.学号), ["2503408001"]);
    eq(r.non.map((s) => s.学号), ["2503408003"]);
    eq(r.leave.map((s) => s.学号), ["2503408002"]);
  });

  await test("校验：与已有名单重复时跳过", async () => {
    const p = CF.parseText("学号,姓名\n2503408001,张三");
    const v = CF.validateRoster(p, CF.guessMapping(p), [{ 学号: "2503408001" }]);
    eq([v.stats.ok, v.stats.duplicate], [0, 1]);
    if (!/已有名单/.test(v.issues[0].message)) throw new Error(v.issues[0].message);
  });

  await test("校验：空记录行计入跳过且行号保留", async () => {
    const p = CF.parseText("学号,姓名\n,,\n2503408001,张三");
    const v = CF.validateRoster(p, CF.guessMapping(p), []);
    eq([v.stats.ok, v.stats.empty], [1, 1]);
    eq(v.issues[0].line, 2);
    eq(v.rows[0].学号, "2503408001");
  });

  await test("解析：超过 12 列时截断到 12 列", async () => {
    const cells = Array.from({ length: 15 }, (_, i) => "c" + i);
    const p = CF.parseText(cells.join(",") + "\n" + cells.map((_, i) => "v" + i).join(","));
    eq(p.header.length, 12);
    eq(p.rows[0].length, 12);
  });

  await test("解析：前导空行不导致行号偏移", async () => {
    const p = CF.parseText("\n学号,姓名\n25abc08003,李四");
    eq(p.lineNos, [3]);
    const v = CF.validateRoster(p, CF.guessMapping(p), []);
    eq(v.issues[0].line, 3);
  });

  await test("统计：人数/占比/正确率", async () => {
    const rows = [
      { display_name: "甲", choice: 0 },
      { display_name: "乙", choice: 0 },
      { display_name: "丙", choice: 1 },
      { display_name: "丁", choice: 3 }
    ];
    const s = CF.computeAnswerStats(rows, 4, 0);
    eq(s.counts, [2, 1, 0, 1]);
    eq(s.percentages, [50, 25, 0, 25]);
    eq(s.correctRate, 50);
    eq([s.total, s.valid, s.invalid], [4, 4, 0]);
  });

  await test("统计：无效选项过滤且不计入占比", async () => {
    const rows = [
      { display_name: "甲", choice: 0 },
      { display_name: "乙", choice: 9 },
      { display_name: "丙", choice: -1 }
    ];
    const s = CF.computeAnswerStats(rows, 4, 0);
    eq([s.total, s.valid, s.invalid], [3, 1, 2]);
    eq(s.percentages, [100, 0, 0, 0]);
    eq(s.correctRate, 100);
  });

  await test("统计：正确答案未知时正确率为 null", async () => {
    const s = CF.computeAnswerStats([{ display_name: "甲", choice: 1 }], 4, -1);
    eq(s.correctRate, null);
    eq(s.answerIndex, -1);
  });

  await test("统计：无作答时全为 0", async () => {
    const s = CF.computeAnswerStats([], 4, 0);
    eq([s.total, s.valid, s.correctRate, s.duplicates], [0, 0, null, 0]);
  });

  await test("统计：同一昵称重复作答计数", async () => {
    const rows = [
      { display_name: "甲", choice: 0 },
      { display_name: "甲", choice: 1 },
      { display_name: "乙", choice: 0 }
    ];
    const s = CF.computeAnswerStats(rows, 4, 0);
    eq([s.uniqueNames, s.duplicates], [2, 1]);
    eq(s.correctRate, 67);
  });

  await test("CSV：转义引号/逗号并中和公式前缀", async () => {
    eq(CF.csvCell("普通"), "普通");
    eq(CF.csvCell('a,"b"'), '"a,""b"""');
    eq(CF.csvCell("=SUM(1,2)"), "\"'=SUM(1,2)\"");
    eq(CF.csvCell("-1"), "'-1");
    eq(CF.csvCell("+1"), "'+1");
    eq(CF.csvCell("@x"), "'@x");
  });

  await test("统计：重复计数只算有效作答的昵称", async () => {
    const rows = [
      { display_name: "甲", choice: 0 },
      { display_name: "甲", choice: 1 },
      { display_name: "乙", choice: 9 }
    ];
    const s = CF.computeAnswerStats(rows, 4, 0);
    eq([s.valid, s.invalid, s.uniqueNames, s.duplicates], [2, 1, 1, 1]);
  });

  await test("归档：路径、脱敏与字段", async () => {
    const v = CF.buildArchive({
      room: "T1", date: "2026-12-11",
      roster: [{ 学号: "2503408001", 姓名: "张三", 状态: "请假", 备注: "感冒" }],
      danmaku: [{ id: 1, nickname: "小明", content: "你好", visible: true, created_at: "t1" }],
      questions: [{ id: 5, stem: "Q?", options: '["A","B"]', published: true, created_at: "t2" }],
      answers: [{ question_id: 5, display_name: "小明", choice: 0, created_at: "t3" }],
      answerKeys: { "5": 0 }
    }, (n) => (n === "小明" ? "aaa111" : "bbb222"));
    eq(v.base, "classroom-data/T1/2026-12-11/");
    eq(v.files.map((f) => f.path), [
      "classroom-data/T1/2026-12-11/attendance.json",
      "classroom-data/T1/2026-12-11/danmaku.json",
      "classroom-data/T1/2026-12-11/questions.json",
      "classroom-data/T1/2026-12-11/answers.csv",
      "classroom-data/T1/2026-12-11/summary.json"
    ]);
    const att = JSON.parse(v.files[0].text);
    eq(att.记录[0].学号, "2503****01");
    const joined = v.files.map((f) => f.text).join("\n");
    if (joined.indexOf("2503408001") >= 0) throw new Error("归档中出现完整学号");
    if (joined.indexOf("小明") >= 0) throw new Error("归档中出现原始昵称");
    eq(v.files[3].text.charCodeAt(0), 0xFEFF);
    const sum = JSON.parse(v.files[4].text);
    eq(sum.题目[0].正确率, 100);
    eq(sum.作答数, 1);
  });

  await test("归档：限时题目的 __meta 不进入 questions.json 选项", async () => {
    const v = CF.buildArchive({
      room: "2025/C01", date: "2026-12-18",
      questions: [{ id: 5, stem: "Q?", options: JSON.stringify(["甲", "乙", { __meta: 1, duration: 60, deadline: Date.now() + 60000 }]), published: true }],
      answers: [{ question_id: 5, display_name: "张三（2503408001）", choice: 1 }],
      answerKeys: { "5": 1 }
    }, () => "h");
    const q = JSON.parse(v.files[2].text)[0];
    eq(q.选项, ["甲", "乙"]);
    const sum = JSON.parse(v.files[4].text);
    eq(sum.题目[0].正确率, 100);
  });

  await test("云端：发布题目携带限时写入 options 的 __meta", async () => {
    const sandbox = loadScriptInSandbox("classflow-cloud.js");
    const CFC = sandbox.window.ClassFlowCloud;
    const inserted = [];
    sandbox.window.WorkBuddyCloud = { createWorkBuddyCloud() { return { database: { from() { return { insert(payload) { inserted.push(payload); return { select() { return Promise.resolve({ data: [{ id: 9, options: payload.options }] }); } }; } }; } } }; } };
    CFC.setIdentity("teacher", "2025/C01", "老师", { grade: "2025", course: "C01" });
    await CFC.publishQuestion({ stem: "Q", options: ["甲", "乙"], answer_index: 1, duration: 45 });
    const opts = JSON.parse(inserted[0].options);
    eq(opts.slice(0, 2), ["甲", "乙"]);
    eq(opts[2].duration, 45);
    if (!(opts[2].deadline > Date.now())) throw new Error("deadline 未设置");
    eq(inserted[0].answer_index, 1);
    eq(inserted[0].room, "2025/C01");
  });

  await test("归档：空数据可生成", async () => {
    const v = CF.buildArchive({ room: "T1", date: "2026-12-11" }, () => "h");
    eq(v.files.length, 5);
    eq(JSON.parse(v.files[0].text).记录.length, 0);
  });

  await test("脱敏：学号保留前 4 后 2", async () => {
    eq(CF.maskId("2503408001"), "2503****01");
    eq(CF.maskId("12345678"), "1234**78");
    eq(CF.maskId(""), "");
    eq(CF.maskId("123"), "***");
  });

  await test("轮询：失败触发 onError 且 stop 后停止", async () => {
    const CFC = loadClassFlowCloud();
    let fails = 0, runs = 0;
    const stop = CFC.poll(function () { runs++; return Promise.reject(new Error("mock 失败")); }, 5, function () { fails++; });
    await new Promise((r) => setTimeout(r, 40));
    stop();
    const after = runs;
    await new Promise((r) => setTimeout(r, 30));
    eq(runs, after, "停止后仍在轮询");
    if (fails < 2) throw new Error("失败回调次数不足：" + fails);
  });

  await test("轮询：上一次未完成时不叠加请求", async () => {
    const CFC = loadClassFlowCloud();
    let runs = 0, release;
    const gate = new Promise((r) => { release = r; });
    const stop = CFC.poll(function () { runs++; return gate; }, 5);
    await new Promise((r) => setTimeout(r, 35));
    eq(runs, 1, "上一次未完成时又发起了请求");
    release();
    await new Promise((r) => setTimeout(r, 25));
    stop();
    if (runs < 2) throw new Error("完成后未继续轮询：" + runs);
  });

  await test("云端：选项不足拒绝发布，答案下标越界归零，非法作答拒绝", async () => {
    const sandbox = loadScriptInSandbox("classflow-cloud.js");
    const CFC = sandbox.window.ClassFlowCloud;
    const inserted = [];
    const fake = {
      database: {
        from(table) {
          return {
            insert(payload) {
              inserted.push({ table, payload });
              return { select() { return Promise.resolve({ data: [{ id: 1 }] }); } };
            }
          };
        }
      }
    };
    sandbox.window.WorkBuddyCloud = { createWorkBuddyCloud() { return fake; } };
    CFC.setIdentity("teacher", "T1", "老师");
    let rejected = false;
    try { await CFC.publishQuestion({ stem: "Q", options: ["A"], answer_index: 0 }); }
    catch (e) { rejected = /至少需要两个选项/.test(e.message); }
    eq(rejected, true);
    await CFC.publishQuestion({ stem: "Q", options: ["A", "B"], answer_index: 3 });
    eq(JSON.parse(inserted[0].payload.options), ["A", "B"]);
    eq(inserted[0].payload.answer_index, 0);
    rejected = false;
    try { await CFC.submitAnswer(1, "x"); } catch (e) { rejected = /作答无效/.test(e.message); }
    eq(rejected, true);
  });

  await test("同步：种子期间可见性事件不触发补拉（防重放）", async () => {
    const sandbox = loadClassFlowSandbox();
    const CF = sandbox.window.ClassFlow;
    const fetches = [];
    let release;
    sandbox.window.ClassFlowCloud = {
      config: { defaultRoom: "ISAD", pollMs: 50 },
      getIdentity: () => ({ role: "student", room: "T1", nickname: "甲" }),
      fetchDanmaku: (n) => {
        fetches.push(n);
        if (n === 0 && !release) return new Promise((res) => { release = () => res([{ id: 5, content: "旧弹幕", visible: true }]); });
        return Promise.resolve([]);
      },
      fetchQuestions: () => Promise.resolve([]),
      poll: () => () => {}
    };
    CF.startLiveSync();
    await new Promise((r) => setTimeout(r, 0));
    (sandbox.document._listeners.visibilitychange || []).forEach((fn) => fn());
    await new Promise((r) => setTimeout(r, 0));
    eq(fetches.length, 1, "种子未完成时可见性事件发起了补拉");
    if (release) release();
    await new Promise((r) => setTimeout(r, 10));
    eq(CF.getLiveState().lastDm, 5);
  });

  await test("同步：未开始同步前可见性事件不补拉（防重放）", async () => {
    const sandbox = loadClassFlowSandbox();
    const CF = sandbox.window.ClassFlow;
    let dm = 0, q = 0;
    sandbox.window.ClassFlowCloud = {
      config: { defaultRoom: "ISAD", pollMs: 50 },
      getIdentity: () => ({ role: "student", room: "T1", nickname: "甲" }),
      fetchDanmaku: () => { dm++; return Promise.resolve([]); },
      fetchQuestions: () => { q++; return Promise.resolve([]); },
      poll: () => () => {}
    };
    (sandbox.document._listeners.visibilitychange || []).forEach((fn) => fn());
    await new Promise((r) => setTimeout(r, 5));
    eq([dm, q], [0, 0], "同步未开始时可见性事件发起了拉取");
    eq(CF.getLiveState().seeding, true);
  });

  await test("同步：种子失败进入降级且不启动轮询，恢复后重试成功", async () => {
    const sandbox = loadClassFlowSandbox();
    const CF = sandbox.window.ClassFlow;
    let polls = 0, fail = true;
    sandbox.window.ClassFlowCloud = {
      config: { defaultRoom: "ISAD", pollMs: 5 },
      getIdentity: () => ({ role: "student", room: "T1", nickname: "甲" }),
      fetchDanmaku: () => (fail ? Promise.reject(new Error("net")) : Promise.resolve([])),
      fetchQuestions: () => (fail ? Promise.reject(new Error("net")) : Promise.resolve([])),
      poll: () => { polls++; return () => {}; }
    };
    CF.startLiveSync();
    await new Promise((r) => setTimeout(r, 10));
    eq([CF.getLiveState().degraded, polls], [true, 0]);
    fail = false;
    CF.startLiveSync();
    await new Promise((r) => setTimeout(r, 10));
    eq([CF.getLiveState().degraded, polls], [false, 2]);
  });

  await test("同步种子：失败时拒绝，不回退到 0", async () => {
    let calls = 0, rejected = false;
    try {
      await CF.seedCursor(function () {
        calls++;
        return calls === 1 ? Promise.resolve([{ id: 3 }]) : Promise.reject(new Error("net"));
      }, 1);
    } catch (e) { rejected = true; }
    eq(rejected, true);
  });

  await test("同步种子：翻页取到最大 id", async () => {
    const pages = [[{ id: 1 }, { id: 2 }, { id: 3 }], [{ id: 4 }, { id: 5 }]];
    let calls = 0;
    const r = await CF.seedCursor(function () { return Promise.resolve(pages[calls++] || []); }, 3);
    eq(r.id, 5);
    eq(calls, 2);
    eq(r.last.id, 5);
  });

  await test("mock：弹幕写入后按 id 增量拉取（天然去重）", async () => {
    const c = createMockCloud();
    c.setIdentity("student", "T1", "小明");
    await c.sendDanmaku("第一条");
    await c.sendDanmaku("第二条");
    const first = await c.fetchDanmaku(0);
    eq(first.map((r) => r.content), ["第一条", "第二条"]);
    const inc = await c.fetchDanmaku(first[0].id);
    eq(inc.map((r) => r.content), ["第二条"]);
  });

  await test("mock：非教师调用隐藏弹幕被拒绝", async () => {
    const c = createMockCloud();
    c.setIdentity("student", "T1", "小明");
    await c.sendDanmaku("hi");
    let rejected = false;
    try { await c.hideDanmaku(1); } catch (e) { rejected = /仅教师/.test(e.message); }
    eq(rejected, true);
  });

  await test("mock：结束课程后目录标记 ended", async () => {
    const c = createMockCloud();
    await c.createCourse({ grade: "G1", course: "C1", name: "课程", teacher: "某老师" });
    let list = await c.fetchCourses();
    eq(list[0].ended, false);
    await c.finishCourse({ grade: "G1", course: "C1", teacher: "某老师" });
    list = await c.fetchCourses();
    eq(list[0].ended, true);
  });

  await test("云端：fetchDanmakuLatest 按房间倒序 + lt 游标取最近消息", async () => {
    const sandbox = loadScriptInSandbox("classflow-cloud.js");
    const CFC = sandbox.window.ClassFlowCloud;
    const calls = [];
    function makeChain() {
      const q = {};
      ["select", "eq", "order", "limit", "lt"].forEach((m) => {
        q[m] = (...args) => { calls.push([m, ...args]); return q; };
      });
      q.then = (res, rej) => Promise.resolve({ data: [{ id: 9 }, { id: 8 }] }).then(res, rej);
      return q;
    }
    sandbox.window.WorkBuddyCloud = { createWorkBuddyCloud() { return { database: { from() { return makeChain(); } } }; } };
    CFC.setIdentity("student", "T1", "甲");
    const rows = await CFC.fetchDanmakuLatest("T1", 20, 100);
    eq(rows.map((r) => r.id), [9, 8]);
    const has = (m, a, b) => calls.some((c) => c[0] === m && c[1] === a && JSON.stringify(c[2]) === JSON.stringify(b));
    if (!has("eq", "room", "T1")) throw new Error("未按房间过滤");
    if (!has("order", "id", { ascending: false })) throw new Error("未按 id 倒序");
    if (!has("lt", "id", 20)) throw new Error("未使用 lt 游标");
  });

  await test("目录：名单分片按课程隔离，另一浏览器可恢复名单与状态/备注", async () => {
    const c = createMockCloud();
    c.setIdentity("teacher", "2025/C01", "王老师");
    const c01 = JSON.stringify([{ s: "2503408001", n: "张三", st: "请假", r: "病假" }, { s: "2503408002", n: "李四", st: "正常" }]);
    await c.sendCatalogControl({ t: "roster", room: "2025/C01", p: "r1", i: 0, n: 2, d: c01.slice(0, 30) });
    await c.sendCatalogControl({ t: "roster", room: "2025/C01", p: "r1", i: 1, n: 2, d: c01.slice(30) });
    await c.sendCatalogControl({ t: "roster", room: "2025/C02", p: "r2", i: 0, n: 1, d: JSON.stringify([{ s: "2503408099", n: "王五", st: "正常" }]) });
    const rows = await c.fetchCatalogRows();
    const list = CF.parseRosterChunks(rows, "2025/C01");
    eq(list.map((s) => [s.学号, s.姓名, s.状态, s.备注]), [["2503408001", "张三", "请假", "病假"], ["2503408002", "李四", "正常", ""]]);
    eq(CF.parseRosterChunks(rows, "2025/C02").map((s) => s.姓名), ["王五"]);
    c.setIdentity("student", "2025/C01", "张三", { sid: "2503408001" });
    let rejected = false;
    try { await c.sendCatalogControl({ t: "roster" }); } catch (e) { rejected = /仅教师/.test(e.message); }
    eq(rejected, true, "学生不应能写入课程目录");
  });

  await test("同步：弹幕缓存去重并汇总历史；隐藏/撤回控制消息对其他客户端生效", async () => {
    const sandbox = loadClassFlowSandbox();
    const CF = sandbox.window.ClassFlow;
    const c = createMockCloud({ room: "T/1" });
    c.setIdentity("teacher", "T/1", "王老师");
    await c.createCourse({ grade: "T", course: "1", name: "课程", teacher: "王老师" });
    c.setIdentity("student", "T/1", "甲", { sid: "2503408001" });
    sandbox.window.ClassFlowCloud = c;
    const live = CF.getLiveState();
    live.currentQ = 7;
    live.lastQuestion = { id: 7, stem: "Q", options: '["A","B"]' };
    await c.sendDanmaku("来自乙的第一条");
    CF.startLiveSync();
    await new Promise((r) => setTimeout(r, 30));
    eq(live.chat.map((r) => r.content), ["来自乙的第一条"]);
    c.tables.danmaku.push({ id: 50, room: "T/1", content: c.CTRL_PREFIX + JSON.stringify({ t: "hideDm", id: live.chat[0].id }), nickname: "老师", visible: true, created_at: new Date().toISOString() });
    c.tables.danmaku.push({ id: 51, room: "T/1", content: c.CTRL_PREFIX + JSON.stringify({ t: "withdrawQ", id: 7 }), nickname: "老师", visible: true, created_at: new Date().toISOString() });
    await c.sendDanmaku("第二条");
    await new Promise((r) => setTimeout(r, 80));
    eq(live.chat.map((r) => r.content), ["来自乙的第一条", "第二条"], "弹幕未按 id 去重/汇总");
    eq(live.chat[0].visible, false, "hideDm 未生效");
    eq([live.currentQ, live.lastQuestion], [0, null], "withdrawQ 未清除当前题");
    if (live.dmStop) live.dmStop();
    if (live.qStop) live.qStop();
    if (live.heartbeatTimer) clearInterval(live.heartbeatTimer);
  });

  await test("云端：同一学生对同一题重复作答/改答被拒绝", async () => {
    const sandbox = loadScriptInSandbox("classflow-cloud.js");
    const CFC = sandbox.window.ClassFlowCloud;
    const inserted = [];
    let readRows = [];
    const fake = { database: { from(table) { return {
      select() { const q = {}; q.eq = () => q; q.limit = () => q; q.then = (res, rej) => Promise.resolve({ data: readRows.slice() }).then(res, rej); return q; },
      insert(payload) { inserted.push({ table, payload }); return { select() { return Promise.resolve({ data: [{ id: inserted.length, question_id: payload.question_id, choice: payload.choice }] }); } }; }
    }; } } };
    sandbox.window.WorkBuddyCloud = { createWorkBuddyCloud() { return fake; } };
    CFC.setIdentity("student", "T1", "小明", { sid: "2503408001" });
    const ok = await CFC.submitAnswer(5, 1);
    eq(ok[0].choice, 1);
    eq(inserted.length, 1);
    readRows = [{ id: 1, display_name: "小明（2503408001）" }];
    let rejected = false;
    try { await CFC.submitAnswer(5, 0); } catch (e) { rejected = /已提交/.test(e.message); }
    eq(rejected, true, "重复作答未被拒绝");
    eq(inserted.length, 1, "重复作答不应再插入");
  });

  await test("mock：删除课程后目录不再返回，云端课堂数据被清理", async () => {
    const c = createMockCloud();
    c.setIdentity("teacher", "G1/C1", "某老师");
    await c.createCourse({ grade: "G1", course: "C1", name: "课程", teacher: "某老师" });
    await c.sendDanmaku("hi");
    await c.publishQuestion({ stem: "Q", options: ["A", "B"], answer_index: 0 });
    c.setIdentity("student", "G1/C1", "小明");
    await c.submitAnswer(1, 0);
    c.setIdentity("teacher", "G1/C1", "某老师");
    await c.deleteCourse({ grade: "G1", course: "C1", teacher: "某老师" });
    await c.purgeRoom("G1/C1");
    eq(await c.fetchCourses(), []);
    eq((await c.fetchDanmakuLatest("G1/C1", 0, 100)).length, 0);
    eq((await c.fetchQuestions(0)).length, 0);
    eq((await c.fetchAnswers(1)).length, 0);
    c.setIdentity("teacher", "G1/C1", "某老师");
    await c.createCourse({ grade: "G1", course: "C1", name: "新课", teacher: "某老师" });
    eq((await c.fetchCourses()).map((x) => x.name), ["新课"]);
  });

  await test("名单分片：乱序行按 id 排序后仍取最近一次名单；完整状态可恢复", async () => {
    const oldData = JSON.stringify([{ s: "2503408001", n: "张三", st: "正常" }]);
    const newData = JSON.stringify([{ s: "2503408001", n: "张三", st: "迟到", r: "塞车" }]);
    const rows = [
      { id: 1, content: "\u0001CF:" + JSON.stringify({ t: "roster", p: "old", i: 0, n: 1, d: oldData }) },
      { id: 2, content: "\u0001CF:" + JSON.stringify({ t: "roster", p: "new", i: 0, n: 1, d: newData }) }
    ].reverse();
    eq(CF.parseRosterChunks(rows).map((s) => [s.状态, s.备注]), [["迟到", "塞车"]]);
  });

  await test("云端：删除后重建同课程号只返回一门课且带建课时间", async () => {
    const sandbox = loadScriptInSandbox("classflow-cloud.js");
    const CFC = sandbox.window.ClassFlowCloud;
    const P = "\u0001CF:";
    const rows = [
      { id: 1, room: "__catalog__", content: P + JSON.stringify({ t: "course", id: "G1/C1", grade: "G1", course: "C1", name: "旧课", teacher: "师", created_at: "2026-01-01T00:00:00.000Z" }) },
      { id: 2, room: "__catalog__", content: P + JSON.stringify({ t: "courseDeleted", id: "G1/C1" }) },
      { id: 3, room: "__catalog__", content: P + JSON.stringify({ t: "course", id: "G1/C1", grade: "G1", course: "C1", name: "新课", teacher: "师", created_at: "2026-01-02T00:00:00.000Z" }) }
    ];
    function chain() {
      let room = null, gt = 0, lim = 100;
      const q = {};
      q.select = () => q;
      q.eq = (col, val) => { if (col === "room") room = val; return q; };
      q.gt = (col, val) => { if (col === "id") gt = Number(val) || 0; return q; };
      q.order = () => q;
      q.limit = (n) => { lim = Number(n) || 100; return q; };
      q.then = (res, rej) => Promise.resolve({ data: rows.filter((r) => r.room === room && r.id > gt).sort((a, b) => a.id - b.id).slice(0, lim) }).then(res, rej);
      return q;
    }
    sandbox.window.WorkBuddyCloud = { createWorkBuddyCloud() { return { database: { from() { return chain(); } } }; } };
    CFC.setIdentity("teacher", "G1/C1", "师");
    const list = await CFC.fetchCourses();
    eq(list.length, 1, "重建后课程重复");
    eq([list[0].name, list[0].created_at], ["新课", "2026-01-02T00:00:00.000Z"]);
  });

  await test("mock：purgeCatalogCourse 清除课程目录行与名单分片并保留删除标记", async () => {
    const c = createMockCloud();
    c.setIdentity("teacher", "G1/C1", "某老师");
    await c.createCourse({ grade: "G1", course: "C1", name: "课", teacher: "某老师" });
    await c.sendCatalogControl({ t: "roster", room: "G1/C1", p: "r1", i: 0, n: 1, d: JSON.stringify([{ s: "2503408001", n: "张三", st: "正常" }]) });
    await c.deleteCourse({ grade: "G1", course: "C1", teacher: "某老师" });
    await c.purgeCatalogCourse("G1/C1");
    const rows = await c.fetchCatalogRows();
    const payloads = rows.map((r) => JSON.parse(r.content.slice(c.CTRL_PREFIX.length)));
    eq(payloads.some((p) => p.t === "roster" || p.t === "course" || p.t === "courseEnded"), false, "目录残留该课程行");
    eq(payloads.filter((p) => p.t === "courseDeleted" && p.id === "G1/C1").length, 1, "删除标记应保留");
  });

  await test("同步：后加入客户端回放 hideDm 隐藏较早弹幕", async () => {
    const sandbox = loadClassFlowSandbox();
    const CF = sandbox.window.ClassFlow;
    const c = createMockCloud({ room: "H/1" });
    c.setIdentity("teacher", "H/1", "王老师");
    await c.createCourse({ grade: "H", course: "1", name: "课程", teacher: "王老师" });
    await c.sendDanmaku("需要隐藏的弹幕");
    c.tables.danmaku.push({ id: 99, room: "H/1", content: c.CTRL_PREFIX + JSON.stringify({ t: "hideDm", id: 1 }), nickname: "老师", visible: true, created_at: new Date().toISOString() });
    c.setIdentity("student", "H/1", "乙", { sid: "2503408002" });
    sandbox.window.ClassFlowCloud = c;
    CF.startLiveSync();
    await new Promise((r) => setTimeout(r, 60));
    const live = CF.getLiveState();
    eq(live.chat.map((r) => r.content), ["需要隐藏的弹幕"]);
    eq(live.hiddenDm[1], true, "后加入客户端未回放 hideDm");
    if (live.dmStop) live.dmStop();
    if (live.qStop) live.qStop();
    if (live.heartbeatTimer) clearInterval(live.heartbeatTimer);
  });

  await test("mock：故障注入可模拟网络失败", async () => {
    const c = createMockCloud();
    c.setIdentity("student", "T1", "小明");
    c.failNext(1);
    let failed = false;
    try { await c.sendDanmaku("会失败"); } catch (e) { failed = /mock 故障注入/.test(e.message); }
    eq(failed, true);
    const row = await c.sendDanmaku("会成功");
    eq(row.length, 1);
  });

  await test("云端权限：create/finish/delete/purge 拒绝未授权调用，带口令放行", async () => {
    const sandbox = loadScriptInSandbox("classflow-cloud.js");
    const CFC = sandbox.window.ClassFlowCloud;
    const ops = [];
    function chain() {
      const q = {};
      ["select", "eq", "gt", "order", "limit", "in", "delete", "update", "insert"].forEach((m) => {
        q[m] = (...args) => { ops.push([m, ...args]); return q; };
      });
      q.then = (res, rej) => Promise.resolve({ data: [{ id: 1, created_at: new Date().toISOString() }] }).then(res, rej);
      return q;
    }
    sandbox.window.WorkBuddyCloud = { createWorkBuddyCloud() { return { database: { from() { return chain(); } } }; } };
    const course = { grade: "2025", course: "C01", name: "测试", teacher: "师" };
    for (const [label, fn] of [
      ["createCourse", () => CFC.createCourse(course)],
      ["finishCourse", () => CFC.finishCourse(course)],
      ["deleteCourse", () => CFC.deleteCourse(course)],
      ["purgeCatalogCourse", () => CFC.purgeCatalogCourse("2025/C01")],
      ["purgeRoom", () => CFC.purgeRoom("2025/C01")]
    ]) {
      let rejected = false;
      try { await fn(); } catch (e) { rejected = /仅教师/.test(e.message); }
      eq(rejected, true, label + " 应拒绝未授权调用");
    }
    const created = await CFC.createCourse(course, CFC.config.teacherCode);
    eq(created.length, 1);
    await CFC.deleteCourse(course, CFC.config.teacherCode);
  });

  await test("云端隔离：hideDanmaku 与 withdrawQuestion 限定当前房间，选项最多 4 个", async () => {
    const sandbox = loadScriptInSandbox("classflow-cloud.js");
    const CFC = sandbox.window.ClassFlowCloud;
    const calls = [];
    function chain() {
      const q = {};
      ["select", "eq", "update", "insert"].forEach((m) => {
        q[m] = (...args) => { calls.push([m, ...args]); return q; };
      });
      q.then = (res, rej) => Promise.resolve({ data: [{ id: 7 }] }).then(res, rej);
      return q;
    }
    sandbox.window.WorkBuddyCloud = { createWorkBuddyCloud() { return { database: { from() { return chain(); } } }; } };
    CFC.setIdentity("teacher", "ROOM_A", "师");
    await CFC.hideDanmaku(7);
    await CFC.withdrawQuestion(7);
    const roomEqs = calls.filter((c) => c[0] === "eq" && c[1] === "room" && c[2] === "ROOM_A");
    eq(roomEqs.length, 2, "hideDanmaku 与 withdrawQuestion 均应限定 room");
    let rejected = false;
    try { await CFC.publishQuestion({ stem: "Q", options: ["A", "B", "C", "D", "E"], answer_index: 0 }); }
    catch (e) { rejected = /最多支持 4 个选项/.test(e.message); }
    eq(rejected, true);
  });

  await test("云端查重：submitAnswer 按 display_name 过滤（突破 500 行上限）", async () => {
    const sandbox = loadScriptInSandbox("classflow-cloud.js");
    const CFC = sandbox.window.ClassFlowCloud;
    const calls = [];
    function chain() {
      const q = {};
      ["select", "eq", "limit", "insert"].forEach((m) => {
        q[m] = (...args) => { calls.push([m, ...args]); return q; };
      });
      q.then = (res, rej) => Promise.resolve({ data: [] }).then(res, rej);
      return q;
    }
    sandbox.window.WorkBuddyCloud = { createWorkBuddyCloud() { return { database: { from() { return chain(); } } }; } };
    CFC.setIdentity("student", "T1", "小明", { sid: "2503408001" });
    await CFC.submitAnswer(5, 1);
    const hasDisplayFilter = calls.some((c) => c[0] === "eq" && c[1] === "display_name" && c[2] === "小明（2503408001）");
    eq(hasDisplayFilter, true, "查重查询必须按 display_name 过滤");
  });

  await test("云端目录缓存：二次 fetchCourses 增量拉取 id > cursor", async () => {
    const sandbox = loadScriptInSandbox("classflow-cloud.js");
    const CFC = sandbox.window.ClassFlowCloud;
    const P = "\u0001CF:";
    const store = [
      { id: 1, room: "__catalog__", content: P + JSON.stringify({ t: "course", id: "G1/C1", grade: "G1", course: "C1", name: "课1", teacher: "师", created_at: "t1" }) }
    ];
    const gtSeen = [];
    function chain() {
      let room = null, gt = 0, lim = 100;
      const q = {};
      q.select = () => q;
      q.eq = (col, val) => { if (col === "room") room = val; return q; };
      q.gt = (col, val) => { if (col === "id") { gt = Number(val) || 0; gtSeen.push(gt); } return q; };
      q.order = () => q;
      q.limit = (n) => { lim = Number(n) || 100; return q; };
      q.then = (res, rej) => Promise.resolve({ data: store.filter((r) => r.room === room && r.id > gt).sort((a, b) => a.id - b.id).slice(0, lim) }).then(res, rej);
      return q;
    }
    sandbox.window.WorkBuddyCloud = { createWorkBuddyCloud() { return { database: { from() { return chain(); } } }; } };
    eq((await CFC.fetchCourses()).length, 1);
    store.push({ id: 2, room: "__catalog__", content: P + JSON.stringify({ t: "course", id: "G1/C2", grade: "G1", course: "C2", name: "课2", teacher: "师", created_at: "t2" }) });
    const list2 = await CFC.fetchCourses();
    eq(list2.map((x) => x.id), ["G1/C1", "G1/C2"]);
    eq(gtSeen, [0, 1], "第二次查询应从游标 1 增量拉取");
  });

  await test("云端清理：purgeCatalogCourse 分批删除（每批 <= 50）", async () => {
    const sandbox = loadScriptInSandbox("classflow-cloud.js");
    const CFC = sandbox.window.ClassFlowCloud;
    const P = "\u0001CF:";
    const store = [];
    for (let i = 1; i <= 120; i++) {
      store.push({ id: i, room: "__catalog__", content: P + JSON.stringify({ t: "roster", room: "G1/C1", p: "r1", i: i - 1, n: 120, d: "x" }) });
    }
    const batchSizes = [];
    function chain() {
      let room = null, gt = 0, lim = 100;
      const q = {};
      q.select = () => q;
      q.eq = (col, val) => { if (col === "room") room = val; return q; };
      q.gt = (col, val) => { if (col === "id") gt = Number(val) || 0; return q; };
      q.order = () => q;
      q.limit = (n) => { lim = Number(n) || 100; return q; };
      q.delete = () => q;
      q.in = (col, vals) => { batchSizes.push(vals.length); return q; };
      q.then = (res, rej) => Promise.resolve({ data: store.filter((r) => r.room === room && r.id > gt).sort((a, b) => a.id - b.id).slice(0, lim) }).then(res, rej);
      return q;
    }
    sandbox.window.WorkBuddyCloud = { createWorkBuddyCloud() { return { database: { from() { return chain(); } } }; } };
    const count = await CFC.purgeCatalogCourse("G1/C1", CFC.config.teacherCode);
    eq(count, 120);
    eq(batchSizes, [50, 50, 20]);
  });

  await test("云端会话：identity 写入 sessionStorage 而非 localStorage，无身份时 fetchDanmaku 返回空", async () => {
    const sandbox = loadScriptInSandbox("classflow-cloud.js");
    const written = { local: 0, session: 0 };
    sandbox.localStorage.setItem = () => { written.local++; };
    sandbox.sessionStorage.setItem = () => { written.session++; };
    const CFC = sandbox.window.ClassFlowCloud;
    CFC.setIdentity("student", "T1", "甲");
    eq([written.local, written.session], [0, 1]);
    CFC.clearIdentity();
    eq(await CFC.fetchDanmaku(0), []);
  });

  await test("解析增强：CSV 引号内换行、分号引号、无表头首行含「专业」+ 学号不被吞", async () => {
    const p1 = CF.parseText('学号,姓名,备注\n2503408001,张三,"第一行\n第二行"\n2503408002,李四,正常');
    eq(p1.rows.length, 2);
    eq(p1.rows[0][2], "第一行\n第二行");
    eq(p1.lineNos, [2, 4]);
    const p2 = CF.parseText('学号;姓名;备注\n2503408001;张三;"a;b"');
    eq(p2.rows[0][2], "a;b");
    const p3 = CF.parseText("2503408001,张三,信息专业");
    eq(p3.hasHeader, false);
    eq(p3.rows.length, 1);
  });

  await test("名单分片：保留专业字段 m 与全部 6 种状态", async () => {
    const data = JSON.stringify([
      { s: "2503408001", n: "张三", m: "信息资源管理", st: "迟到", r: "公交晚点" },
      { s: "2503408002", n: "李四", m: "档案学", st: "早退" }
    ]);
    const rows = [{ id: 1, content: "\u0001CF:" + JSON.stringify({ t: "roster", p: "r1", i: 0, n: 1, d: data }) }];
    const list = CF.parseRosterChunks(rows);
    eq(list.map((s) => [s.专业, s.状态, s.备注]), [["信息资源管理", "迟到", "公交晚点"], ["档案学", "早退", ""]]);
  });

  await test("同步：stopLiveSync 后可见性事件不再触发 fetchDanmaku(0)", async () => {
    const sandbox = loadClassFlowSandbox();
    const CF = sandbox.window.ClassFlow;
    let fetches = 0;
    sandbox.window.ClassFlowCloud = {
      config: { defaultRoom: "ISAD", pollMs: 50 },
      getIdentity: () => ({ role: "student", room: "T1", nickname: "甲" }),
      fetchDanmaku: () => { fetches++; return Promise.resolve([]); },
      fetchQuestions: () => Promise.resolve([]),
      poll: () => () => {}
    };
    CF.startLiveSync();
    await new Promise((r) => setTimeout(r, 15));
    const before = fetches;
    // 模拟 stopLiveSync 状态（seeding=false, running=false）
    CF.getLiveState().running = false;
    CF.getLiveState().seeding = false;
    (sandbox.document._listeners.visibilitychange || []).forEach((fn) => fn());
    await new Promise((r) => setTimeout(r, 15));
    eq(fetches, before, "running=false 时可见性事件不应补拉");
  });

  await test("mock 对齐：重复作答拒绝、学生不能 fetchAnswers、选项最多 4 个", async () => {
    const c = createMockCloud();
    c.setIdentity("teacher", "T1", "师");
    await c.publishQuestion({ stem: "Q", options: ["A", "B"], answer_index: 0 });
    let rejected = false;
    try { await c.publishQuestion({ stem: "Q2", options: ["1", "2", "3", "4", "5"], answer_index: 0 }); }
    catch (e) { rejected = /最多支持 4 个选项/.test(e.message); }
    eq(rejected, true);
    c.setIdentity("student", "T1", "小明", { sid: "2503408001" });
    await c.submitAnswer(1, 0);
    rejected = false;
    try { await c.submitAnswer(1, 1); } catch (e) { rejected = /已提交/.test(e.message); }
    eq(rejected, true, "mock 应拒绝重复作答");
    rejected = false;
    try { await c.fetchAnswers(1); } catch (e) { rejected = /仅教师/.test(e.message); }
    eq(rejected, true, "mock 应拒绝学生查看答卷");
  });

  await test("云端清理句柄：beginCourseCleanup 在立即 clearIdentity 后仍按顺序完成清理", async () => {
    const sandbox = loadScriptInSandbox("classflow-cloud.js");
    const CFC = sandbox.window.ClassFlowCloud;
    const events = [];
    function chain(table) {
      const q = {};
      q.insert = (p) => {
        const tag = p.content ? JSON.parse(p.content.slice(4)).t : table;
        events.push("insert:" + tag);
        return q;
      };
      q.select = () => q;
      q.eq = () => q;
      q.gt = () => q;
      q.order = () => q;
      q.limit = () => q;
      q.delete = () => { events.push("delete:" + table); return q; };
      q.in = () => q;
      q.then = (res, rej) => Promise.resolve({ data: [] }).then(res, rej);
      return q;
    }
    sandbox.window.WorkBuddyCloud = { createWorkBuddyCloud() { return { database: { from(t) { return chain(t); } } }; } };
    eq(CFC.beginCourseCleanup({ grade: "G1", course: "C1", teacher: "师" }, "G1/C1"), null, "未授权时应返回 null");
    CFC.setIdentity("teacher", "G1/C1", "师");
    const handle = CFC.beginCourseCleanup({ grade: "G1", course: "C1", teacher: "师" }, "G1/C1");
    CFC.clearIdentity();
    await handle.promise;
    await handle.purgeDanmaku();
    eq(events[0], "insert:courseEnded");
    eq(events[1], "insert:courseDeleted");
    eq(events.includes("delete:cf_answers"), true);
    eq(events.includes("delete:cf_questions"), true);
    eq(events[events.length - 1], "delete:cf_danmaku");
  });

  await test("学期模型：createCourse 兼容 term/grade 且 fetchCourses 返回 term", async () => {
    const c = createMockCloud();
    c.setIdentity("teacher", "2026秋/C01", "张老师");
    await c.createCourse({ term: "2026秋", course: "C01", name: "ISAD", teacher: "张老师" });
    const list = await c.fetchCourses();
    eq([list[0].id, list[0].term], ["2026秋/C01", "2026秋"]);
  });

  await test("学期统计：单节课构建 + 多节课跨年级累加 + 正确率口径 + CSV", async () => {
    const r1 = CF.buildSessionRecord({
      sessionId: "s1", term: "2026秋", course: "C01", courseName: "ISAD", teacher: "张老师", room: "2026秋/C01", date: "2026-09-10",
      attendanceRows: [
        { 学号: "2303408001", 姓名: "学长", 状态: "正常" },
        { 学号: "2503408002", 姓名: "小李", 状态: "迟到" },
        { 学号: "2603408003", 姓名: "新生", 状态: "请假" }
      ],
      questions: [{ id: 1 }, { id: 2 }],
      answers: [
        { question_id: 1, display_name: "学长（2303408001）", choice: 1 },
        { question_id: 2, display_name: "学长（2303408001）", choice: 0 },
        { question_id: 1, display_name: "小李（2503408002）", choice: 0 }
      ],
      answerKeys: { "1": 1, "2": 1 }
    });
    const r2 = CF.buildSessionRecord({
      sessionId: "s2", term: "2026秋", course: "C01", courseName: "ISAD", teacher: "张老师", room: "2026秋/C01", date: "2026-09-17",
      attendanceRows: [
        { 学号: "2303408001", 姓名: "学长", 状态: "正常" },
        { 学号: "2503408002", 姓名: "小李", 状态: "缺勤" },
        { 学号: "2603408003", 姓名: "新生", 状态: "早退" }
      ],
      questions: [{ id: 3 }],
      answers: [{ question_id: 3, display_name: "新生（2603408003）", choice: 2 }],
      answerKeys: {} // 无答案键：应计入已答但不计入已评分分母
    });
    const sum = CF.computeTermSummary([r1, r2, r1], "2026秋", "C01"); // 重复 s1 自动去重
    eq([sum.sessions, sum.totalQuestions, sum.students.length], [2, 3, 3]);
    const senior = sum.students[0], li = sum.students[1], fresh = sum.students[2];
    eq([senior.学号, senior.课次, senior.正常, senior.出勤率, senior.总题数, senior.已答题数, senior.答对题数, senior.答题正确率], ["2303408001", 2, 2, 100, 3, 2, 1, 50]);
    eq([li.迟到, li.缺勤, li.出勤率, li.已答题数, li.答对题数, li.答题正确率], [1, 1, 50, 1, 0, 0]);
    eq([fresh.请假, fresh.早退, fresh.出勤率, fresh.已答题数, fresh.已评分题数, fresh.答题正确率], [1, 1, 50, 1, 0, null]);
    const csv = CF.termSummaryCsv(sum);
    eq(csv.charCodeAt(0), 0xFEFF);
    if (!csv.includes("2303408001,学长,2,2,0,0,0,0,0,100%,3,2,2,1,50%")) throw new Error("CSV 行不符：" + csv);
  });

  await test("学期汇总分片：sendCatalogBatch 退课清身份后仍写入且 purgeCatalogCourse 不误删", async () => {
    const sandbox = loadScriptInSandbox("classflow-cloud.js");
    const CFC = sandbox.window.ClassFlowCloud;
    const store = [];
    let seq = 0;
    function chain() {
      let room = null, gt = 0, lim = 100, delIds = null;
      const q = {};
      q.insert = (p) => { const r = { id: ++seq, ...p }; store.push(r); return { select() { return Promise.resolve({ data: [r] }); } }; };
      q.select = () => q;
      q.eq = (col, val) => { if (col === "room") room = val; return q; };
      q.gt = (col, val) => { if (col === "id") gt = Number(val) || 0; return q; };
      q.order = () => q;
      q.limit = (n) => { lim = Number(n) || 100; return q; };
      q.delete = () => q;
      q.in = (col, ids) => { delIds = ids; return q; };
      q.then = (res, rej) => {
        if (delIds) {
          for (let i = store.length - 1; i >= 0; i--) if (delIds.includes(store[i].id)) store.splice(i, 1);
          return Promise.resolve({ data: [] }).then(res, rej);
        }
        return Promise.resolve({ data: store.filter((r) => r.room === room && r.id > gt).sort((a, b) => a.id - b.id).slice(0, lim) }).then(res, rej);
      };
      return q;
    }
    sandbox.window.WorkBuddyCloud = { createWorkBuddyCloud() { return { database: { from() { return chain(); } } }; } };
    CFC.setIdentity("teacher", "2026秋/C01", "张老师");
    await CFC.createCourse({ term: "2026秋", course: "C01", name: "ISAD", teacher: "张老师" });
    const rec = { sessionId: "s1", term: "2026秋", course: "C01", totalQ: 1, students: [{ s: "2303408001", n: "学长", st: "正常", a: 1, g: 1, o: 1 }] };
    const json = JSON.stringify(rec);
    const payloads = [{ t: "sessionSum", p: "s1", term: "2026秋", course: "C01", room: "2026秋/C01", i: 0, n: 1, d: json }];
    const batchP = CFC.sendCatalogBatch(payloads);
    CFC.clearIdentity();
    await batchP;
    await CFC.purgeCatalogCourse("2026秋/C01", CFC.config.teacherCode);
    const rows = await CFC.fetchCatalogRows();
    const parsed = CF.parseSessionSummaryChunks(rows);
    eq(parsed.length, 1, "sessionSum 不应被 purgeCatalogCourse 误删");
    eq(parsed[0].students[0].s, "2303408001");
  });

  await test("考勤结算：迟到确认与正常签到/请假/逃课优先级", async () => {
    const sg = { acked: { "2503408001": { name: "甲" } } };
    const lt = { acked: { "2503408001": { name: "甲" }, "2503408002": { name: "乙" }, "2503408003": { name: "丙" } } };
    // 已正常签到者即使收到迟到确认也必须是「正常」
    eq(CF.settleAttendanceStatus({ 学号: "2503408001", 状态: "正常" }, sg, lt), "正常");
    // 未签到但按了迟到确认 -> 迟到
    eq(CF.settleAttendanceStatus({ 学号: "2503408002", 状态: "正常" }, sg, lt), "迟到");
    // 请假保持请假（正常缺课）
    eq(CF.settleAttendanceStatus({ 学号: "2503408003", 状态: "请假" }, sg, lt), "请假");
    // 未签到、未确认迟到、未请假 -> 缺勤（逃课）
    eq(CF.settleAttendanceStatus({ 学号: "2503408004", 状态: "正常" }, sg, lt), "缺勤");
    // 手动早退/其他保留
    eq(CF.settleAttendanceStatus({ 学号: "2503408005", 状态: "早退" }, sg, lt), "早退");
    eq(CF.settleAttendanceStatus({ 学号: "2503408006", 状态: "其他" }, sg, lt), "其他");
    // 未发布迟到确认时（lt=null）未签到且未请假 -> 缺勤
    eq(CF.settleAttendanceStatus({ 学号: "2503408002", 状态: "正常" }, sg, null), "缺勤");
  });

  await test("签到规则：时长限制 60–300 秒且每节课最多发布 2 次", async () => {
    eq(CF.validateSigninDuration(10), 0);
    eq(CF.validateSigninDuration(59), 0);
    eq(CF.validateSigninDuration(60), 60);
    eq(CF.validateSigninDuration(300), 300);
    eq(CF.validateSigninDuration(301), 0);
    eq(CF.validateSigninDuration("abc"), 0);
    eq(CF.canPublishSignin(0), true);
    eq(CF.canPublishSignin(1), true);
    eq(CF.canPublishSignin(2), false);
    eq(CF.canPublishSignin(3), false);
  });

  await test("签到补发窗口：第 1 次结束后 5 分钟内可发第 2 次，未结束或超时拦截", async () => {
    const end = 1000000;
    const one = { s1: { id: "s1", ts: end - 60000, deadline: end, rowId: 1 } };
    const two = { s1: { id: "s1", ts: end - 60000, deadline: end, rowId: 1 }, s2: { id: "s2", ts: end + 10000, deadline: end + 70000, rowId: 2 } };
    eq(CF.signinRetryState({}, end).reason, "first");
    eq(CF.signinRetryState({}, end).allowed, true);
    // 进行中禁止连发
    const rRun = CF.signinRetryState(one, end - 5000);
    eq([rRun.allowed, rRun.reason, rRun.waitMs], [false, "running", 5000]);
    // 刚结束 ~ 第 5 分钟整：允许
    const rWin = CF.signinRetryState(one, end + 120000);
    eq([rWin.allowed, rWin.reason, rWin.remainMs], [true, "window", 180000]);
    eq(CF.signinRetryState(one, end + 300000).allowed, true);
    // 超过 5 分钟：拒绝
    const rExp = CF.signinRetryState(one, end + 300001);
    eq([rExp.allowed, rExp.reason], [false, "expired"]);
    // 已发 2 次：拒绝
    const rMax = CF.signinRetryState(two, end + 120000);
    eq([rMax.allowed, rMax.reason], [false, "max"]);
  });

  await test("归档增强：summary.json 含 schema_version/隐私说明/各选项人数与占比", async () => {
    const v = CF.buildArchive({
      room: "2026秋/C01", date: "2026-12-25",
      questions: [{ id: 1, stem: "Q?", options: '["A","B","C","D"]', published: true }],
      answers: [
        { question_id: 1, display_name: "甲", choice: 0 },
        { question_id: 1, display_name: "乙", choice: 0 },
        { question_id: 1, display_name: "丙", choice: 1 },
        { question_id: 1, display_name: "丁", choice: 9 }
      ],
      answerKeys: { "1": 0 }
    }, () => "h");
    const sum = JSON.parse(v.files[4].text);
    eq(sum.schema_version, 1);
    if (!sum.隐私说明) throw new Error("缺少隐私说明");
    eq(sum.题目[0].各选项人数, [2, 1, 0, 0]);
    eq(sum.题目[0].各选项占比, [67, 33, 0, 0]);
    eq(sum.题目[0].正确率, 67);
  });

  await test("归档上传：内容未变跳过（幂等），409 冲突重取 sha 重试 1 次，非 409 直接失败", async () => {
    const file = { path: "classroom-data/T/2026-12-25/summary.json", text: '{"a":1}' };
    // 1. 内容一致 -> 跳过
    let puts = 0;
    const res1 = await CF.uploadArchiveFile("tok", file, "base/", {
      getFile: () => Promise.resolve({ sha: "s1", content: '{"a":1}' }),
      putFile: () => { puts++; return Promise.resolve({}); }
    });
    eq([res1.status, puts], ["skipped", 0]);
    // 2. 409 冲突 -> 重取 sha 重试成功
    let gets = 0, seenShas = [];
    const res2 = await CF.uploadArchiveFile("tok", file, "base/", {
      getFile: () => { gets++; return Promise.resolve({ sha: gets === 1 ? "old" : "fresh", content: '{"a":0}' }); },
      putFile: (_t, _x, sha) => {
        seenShas.push(sha);
        if (seenShas.length === 1) { const e = new Error("sha does not match"); e.status = 409; return Promise.reject(e); }
        return Promise.resolve({});
      }
    });
    eq([res2.status, res2.retried, seenShas], ["uploaded", true, ["old", "fresh"]]);
    // 3. 非 409（403）-> 不重试直接失败
    let put3 = 0, failed403 = false;
    try {
      await CF.uploadArchiveFile("tok", file, "base/", {
        getFile: () => Promise.resolve({ sha: "s1", content: '{"a":0}' }),
        putFile: () => { put3++; const e = new Error("Forbidden"); e.status = 403; return Promise.reject(e); }
      });
    } catch (e) { failed403 = e.status === 403; }
    eq([failed403, put3], [true, 1]);
  });

  console.log("\n结果：通过 " + pass + "，失败 " + fail);
  process.exit(fail ? 1 : 0);
})();