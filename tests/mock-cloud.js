// 本地 mock 的 ClassFlowCloud：接口签名与 classflow-cloud.js 对齐，不联网。
// 用途：A2（轮询/失败/去重）、A4（统计）与入仓的测试，避免触碰生产云端。
"use strict";

function createMockCloud(opts) {
  opts = opts || {};
  var room = opts.room || "ISAD";
  var teacherCode = opts.teacherCode || "isad-teacher-2026";
  var latency = opts.latency || 0;
  var failEvery = opts.failEvery || 0;

  var tables = { danmaku: [], questions: [], answers: [] };
  var seq = { danmaku: 0, questions: 0, answers: 0 };
  var identity = null;
  var failRemaining = 0;
  var calls = 0;

  function gate(name) {
    calls++;
    if (failRemaining > 0) {
      failRemaining--;
      return Promise.reject(new Error("mock 故障注入：" + name));
    }
    if (failEvery && calls % failEvery === 0) {
      return Promise.reject(new Error("mock 周期故障：" + name));
    }
    if (latency) {
      return new Promise(function (r) { setTimeout(r, latency); });
    }
    return Promise.resolve();
  }
  function clone(x) { return JSON.parse(JSON.stringify(x)); }
  function now() { return new Date().toISOString(); }
  function trim(v) { return String(v == null ? "" : v).trim(); }
  function currentRoom() { return (identity && identity.room) || room; }

  return {
    // ---- 身份 ----
    ready: function () { return Promise.resolve(true); },
    getIdentity: function () { return identity; },
    setIdentity: function (role, r, nickname) {
      identity = { role: role, room: trim(r) || room, nickname: trim(nickname) || "同学" };
      return identity;
    },
    clearIdentity: function () { identity = null; },
    checkTeacherCode: function (code) { return trim(code) === teacherCode; },

    // ---- 弹幕 ----
    sendDanmaku: function (text) {
      return gate("sendDanmaku").then(function () {
        if (!identity) throw new Error("请先进入课堂");
        var content = trim(text).slice(0, 200);
        if (!content) throw new Error("弹幕内容不能为空");
        var row = { id: ++seq.danmaku, room: identity.room, content: content, nickname: identity.nickname, visible: true, created_at: now() };
        tables.danmaku.push(row);
        return [clone(row)];
      });
    },
    fetchDanmaku: function (sinceId, limit) {
      var n = parseInt(sinceId, 10) || 0;
      return gate("fetchDanmaku").then(function () {
        return tables.danmaku
          .filter(function (r) { return r.room === currentRoom() && r.id > n; })
          .slice(0, Math.min(parseInt(limit, 10) || 50, 100))
          .map(clone);
      });
    },
    hideDanmaku: function (id) {
      return gate("hideDanmaku").then(function () {
        if (!identity || identity.role !== "teacher") throw new Error("仅教师可隐藏弹幕");
        var row = tables.danmaku.filter(function (r) { return r.id === Number(id); })[0];
        if (row) row.visible = false;
        return row ? [clone({ id: row.id, visible: row.visible })] : [];
      });
    },

    // ---- 题目 ----
    publishQuestion: function (q) {
      return gate("publishQuestion").then(function () {
        if (!identity || identity.role !== "teacher") throw new Error("仅教师可发布题目");
        var stem = trim(q.stem).slice(0, 500);
        if (!stem) throw new Error("题干不能为空");
        var row = {
          id: ++seq.questions,
          room: currentRoom(),
          stem: stem,
          options: JSON.stringify((q.options || []).map(function (o) { return trim(o).slice(0, 120); }).filter(Boolean)),
          answer_index: parseInt(q.answer_index, 10) >= 0 ? parseInt(q.answer_index, 10) : 0,
          explanation: trim(q.explanation || "").slice(0, 500),
          published: true,
          created_at: now(),
          updated_at: now()
        };
        tables.questions.push(row);
        return [clone(row)];
      });
    },
    fetchQuestions: function (sinceId) {
      var n = parseInt(sinceId, 10) || 0;
      return gate("fetchQuestions").then(function () {
        return tables.questions
          .filter(function (r) { return r.room === currentRoom() && r.published && r.id > n; })
          .slice(0, 100)
          .map(clone);
      });
    },
    withdrawQuestion: function (id) {
      return gate("withdrawQuestion").then(function () {
        if (!identity || identity.role !== "teacher") throw new Error("仅教师可撤回题目");
        var row = tables.questions.filter(function (r) { return r.id === Number(id); })[0];
        if (row) { row.published = false; row.updated_at = now(); }
        return row ? [clone({ id: row.id, published: row.published })] : [];
      });
    },

    // ---- 答卷 ----
    submitAnswer: function (questionId, choice) {
      return gate("submitAnswer").then(function () {
        if (!identity) throw new Error("请先进入课堂");
        var qid = parseInt(questionId, 10);
        var idx = parseInt(choice, 10);
        if (!qid || idx < 0) throw new Error("作答无效");
        var row = { id: ++seq.answers, question_id: qid, room: currentRoom(), display_name: identity.nickname, choice: idx, created_at: now() };
        tables.answers.push(row);
        return [clone(row)];
      });
    },
    fetchAnswers: function (questionId) {
      return gate("fetchAnswers").then(function () {
        return tables.answers
          .filter(function (r) { return r.room === currentRoom() && r.question_id === parseInt(questionId, 10); })
          .slice(0, 500)
          .map(clone);
      });
    },

    // ---- 轮询（与云端同签名）----
    poll: function (task, ms) {
      var timer = null, stopped = false;
      function run() {
        if (stopped) return;
        Promise.resolve().then(task).catch(function () {});
      }
      run();
      timer = setInterval(run, ms || 2000);
      return function () { stopped = true; clearInterval(timer); };
    },

    // ---- 测试辅助 ----
    failNext: function (n) { failRemaining = Number(n) || 1; },
    getCalls: function () { return calls; },
    tables: tables
  };
}

module.exports = { createMockCloud: createMockCloud };