// 本地 mock 的 ClassFlowCloud：接口签名与 classflow-cloud.js 对齐，不联网。
// 用途：A2（轮询/失败/去重）、A4（统计）与入仓的测试，避免触碰生产云端。
"use strict";

function createMockCloud(opts) {
  opts = opts || {};
  var room = opts.room || "ISAD";
  var teacherCode = opts.teacherCode || "isad-teacher-2026";
  var latency = opts.latency || 0;
  var failEvery = opts.failEvery || 0;

  var CTRL_PREFIX = "\u0001CF:";
  var tables = { danmaku: [], questions: [], answers: [], courses: [] };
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
    config: { defaultRoom: room, pollMs: 20 },
    getServerOffset: function () { return 0; },
    serverNow: function () { return Date.now(); },
    invalidateCatalogCache: function () {},
    // ---- 身份 ----
    ready: function () { return Promise.resolve(true); },
    getIdentity: function () { return identity; },
    setIdentity: function (role, r, nickname, extra) {
      identity = { role: role, room: trim(r) || room, nickname: trim(nickname) || "同学" };
      if (extra && typeof extra === "object") {
        Object.keys(extra).forEach(function (k) {
          if (k !== "role" && k !== "room" && k !== "nickname" && extra[k] !== undefined) identity[k] = extra[k];
        });
      }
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
          .sort(function (a, b) { return a.id - b.id; })
          .slice(0, Math.min(parseInt(limit, 10) || 50, 100))
          .map(clone);
      });
    },
    hideDanmaku: function (id) {
      return gate("hideDanmaku").then(function () {
        if (!identity || identity.role !== "teacher") throw new Error("仅教师可隐藏弹幕");
        var room = currentRoom();
        var row = tables.danmaku.filter(function (r) { return r.room === room && r.id === Number(id); })[0];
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
        var opts = (q.options || []).map(function (o) { return trim(o).slice(0, 120); }).filter(Boolean);
        if (opts.length < 2) throw new Error("至少需要两个选项");
        if (opts.length > 4) throw new Error("最多支持 4 个选项（A/B/C/D）");
        var stored = opts.slice();
        var dur = parseInt(q.duration, 10);
        if (dur > 0) { dur = Math.max(5, Math.min(3600, dur)); stored.push({ __meta: 1, duration: dur, deadline: Date.now() + dur * 1000 }); }
        var ai = parseInt(q.answer_index, 10);
        if (!(ai >= 0 && ai < opts.length)) ai = 0;
        var row = {
          id: ++seq.questions,
          room: currentRoom(),
          stem: stem,
          options: JSON.stringify(stored),
          answer_index: ai,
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
        var room = currentRoom();
        var row = tables.questions.filter(function (r) { return r.room === room && r.id === Number(id); })[0];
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
        if (!qid || !(idx >= 0)) throw new Error("作答无效");
        var dname = trim(identity.sid ? (identity.nickname + "（" + identity.sid + "）") : identity.nickname);
        if (!dname) throw new Error("缺少作答者身份");
        var r = currentRoom();
        var dup = tables.answers.some(function (x) { return x.room === r && x.question_id === qid && trim(x.display_name) === dname; });
        if (dup) throw new Error("你已提交过本题答案，不能重复作答或修改");
        var row = { id: ++seq.answers, question_id: qid, room: r, display_name: dname, choice: idx, created_at: now() };
        tables.answers.push(row);
        return [clone(row)];
      });
    },
    fetchAnswers: function (questionId) {
      return gate("fetchAnswers").then(function () {
        if (!identity || identity.role !== "teacher") throw new Error("仅教师可查看答卷");
        return tables.answers
          .filter(function (r) { return r.room === currentRoom() && r.question_id === parseInt(questionId, 10); })
          .slice(0, 500)
          .map(clone);
      });
    },

    // ---- 课程目录与跨房间读取（与云端同签名）----
    fetchRoomDanmaku: function (r, sinceId, limit) {
      var n = parseInt(sinceId, 10) || 0;
      return gate("fetchRoomDanmaku").then(function () {
        return tables.danmaku
          .filter(function (row) { return row.room === trim(r) && row.id > n; })
          .slice(0, Math.max(1, Math.min(parseInt(limit, 10) || 100, 100)))
          .map(clone);
      });
    },
    fetchDanmakuLatest: function (r, beforeId, limit) {
      var before = parseInt(beforeId, 10) || 0;
      return gate("fetchDanmakuLatest").then(function () {
        return tables.danmaku
          .filter(function (row) { return row.room === trim(r) && (!before || row.id < before); })
          .sort(function (a, b) { return b.id - a.id; })
          .slice(0, Math.max(1, Math.min(parseInt(limit, 10) || 100, 100)))
          .map(clone);
      });
    },
    sendCatalogControl: function (payload) {
      return gate("sendCatalogControl").then(function () {
        if (!identity || identity.role !== "teacher") throw new Error("仅教师可写入课程目录");
        var row = { id: ++seq.danmaku, room: "__catalog__", content: CTRL_PREFIX + JSON.stringify(payload), nickname: identity.nickname || "teacher", visible: true, created_at: now() };
        tables.danmaku.push(row);
        return [clone({ id: row.id })];
      });
    },
    fetchCatalogRows: function () {
      return gate("fetchCatalogRows").then(function () {
        return tables.danmaku.filter(function (row) { return row.room === "__catalog__"; }).sort(function (a, b) { return a.id - b.id; }).map(clone);
      });
    },
    createCourse: function (course) {
      return gate("createCourse").then(function () {
        var term = trim((course && (course.term || course.grade)) || "");
        var code = trim((course && course.course) || "");
        var entry = { id: term + "/" + code, term: term, grade: term, course: code, name: trim(course.name), teacher: trim(course.teacher), created_at: now() };
        var row = { id: ++seq.danmaku, room: "__catalog__", content: CTRL_PREFIX + JSON.stringify({ t: "course", id: entry.id, term: entry.term, grade: entry.term, course: entry.course, name: entry.name, teacher: entry.teacher, created_at: entry.created_at }), nickname: entry.teacher, visible: true, created_at: entry.created_at };
        tables.danmaku.push(row);
        tables.courses.push(entry);
        return [clone(entry)];
      });
    },
    finishCourse: function (course) {
      return gate("finishCourse").then(function () {
        var id = trim((course && (course.term || course.grade)) || "") + "/" + trim((course && course.course) || "");
        tables.courses.forEach(function (c) { if (c.id === id) c.ended = true; });
        var row = { id: ++seq.danmaku, room: "__catalog__", content: CTRL_PREFIX + JSON.stringify({ t: "courseEnded", id: id }), nickname: trim(course.teacher || "teacher"), visible: true, created_at: now() };
        tables.danmaku.push(row);
        return [clone(row)];
      });
    },
    deleteCourse: function (course) {
      return gate("deleteCourse").then(function () {
        var id = trim((course && (course.term || course.grade)) || "") + "/" + trim((course && course.course) || "");
        tables.courses = tables.courses.filter(function (c) { return c.id !== id; });
        var row = { id: ++seq.danmaku, room: "__catalog__", content: CTRL_PREFIX + JSON.stringify({ t: "courseDeleted", id: id }), nickname: trim(course.teacher || "teacher"), visible: true, created_at: now() };
        tables.danmaku.push(row);
        return [clone(row)];
      });
    },
    purgeRoom: function (r, list) {
      return gate("purgeRoom").then(function () {
        var room = trim(r);
        var map = { "cf_answers": "answers", "cf_questions": "questions", "cf_danmaku": "danmaku" };
        var removed = 0;
        (list && list.length ? list : Object.keys(map)).forEach(function (t) {
          var key = map[t]; if (!key) return;
          var before = tables[key].length;
          tables[key] = tables[key].filter(function (row) { return row.room !== room; });
          removed += before - tables[key].length;
        });
        return [removed];
      });
    },
    purgeCatalogCourse: function (r) {
      return gate("purgeCatalogCourse").then(function () {
        var room = trim(r), removed = 0;
        tables.danmaku = tables.danmaku.filter(function (row) {
          if (row.room !== "__catalog__") return true;
          var c = String(row.content || "");
          if (c.indexOf(CTRL_PREFIX) !== 0) return true;
          var p; try { p = JSON.parse(c.slice(CTRL_PREFIX.length)); } catch (e) { return true; }
          if (!p) return true;
          var hit = (p.t === "roster" && p.room === room) || ((p.t === "course" || p.t === "courseEnded") && p.id === room);
          if (hit) removed++;
          return !hit;
        });
        return [removed];
      });
    },
    fetchCourses: function () {
      return gate("fetchCourses").then(function () { return tables.courses.map(function (c) { var x = clone(c); if (x.ended === undefined) x.ended = false; return x; }); });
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
    tables: tables,
    CTRL_PREFIX: CTRL_PREFIX
  };
}

module.exports = { createMockCloud: createMockCloud };