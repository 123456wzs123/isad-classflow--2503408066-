/* ===========================================================
   ClassFlow Cloud · 师生双向互动数据层
   依赖：vendor/workbuddy-cloud-sdk.global.js（本地内置，CDN 兜底）
   说明：云端 SDK 不提供实时订阅，采用 2 秒轮询实现秒级同步。
   身份：课堂号 + 昵称；教师需口令，仅用于 UI 角色区分。
   =========================================================== */
(function(){
  "use strict";

  /* publicConfig 来自云服务开通返回值，可直接随静态站点分发 */
  var CFG = {
    endpoint: (typeof window !== "undefined" && window.CF_CLOUD_ENDPOINT) || "https://isad-classflow.app.workbuddy.host",
    oauthRelayBaseUrl: "https://www.workbuddy.cn/v2/as/genie-baas/oauth",
    publishableKey: "wbpk_toVO64kJ8hHUM8rxfKeMGi_DJbJQYTwlr8gceOzDv9EeggtRH553m6N",
    sdkLocal: "../vendor/workbuddy-cloud-sdk.global.js",
    sdkCdn: "https://cdn.jsdelivr.net/npm/@tencent-ai/workbuddy-cloud-sdk@dev/lib/index.global.js",
    teacherCode: "isad-teacher-2026",
    defaultRoom: "ISAD",
    pollMs: 2000
  };

  var ID_KEY = "isad_classflow_live_identity_v1";
  /* 控制消息（签到/在线心跳/名单同步/课程目录）复用 cf_danmaku 表：content 以 \u0001CF: 开头，UI 与归档均过滤 */
  var CTRL_PREFIX = "\u0001CF:";
  var CATALOG_ROOM = "__catalog__";
  var state = {
    client: null,
    readyPromise: null,
    identity: null
  };

  function loadScript(src){
    return new Promise(function(resolve, reject){
      var s = document.createElement("script");
      s.src = src;
      s.onload = function(){ resolve(true); };
      s.onerror = function(){ reject(new Error("加载失败：" + src)); };
      document.head.appendChild(s);
    });
  }
  function ensureClient(){
    if(state.client) return Promise.resolve(state.client);
    if(state.readyPromise) return state.readyPromise;
    state.readyPromise = (window.WorkBuddyCloud
        ? Promise.resolve(true)
        : loadScript(CFG.sdkLocal).catch(function(){ return loadScript(CFG.sdkCdn); })
      ).then(function(){
        if(!window.WorkBuddyCloud || typeof window.WorkBuddyCloud.createWorkBuddyCloud !== "function"){
          throw new Error("云端 SDK 未就绪");
        }
        state.client = window.WorkBuddyCloud.createWorkBuddyCloud({
          endpoint: CFG.endpoint,
          oauthRelayBaseUrl: CFG.oauthRelayBaseUrl,
          publishableKey: CFG.publishableKey
        });
        return state.client;
      }).catch(function(e){
        state.readyPromise = null;
        throw e;
      });
    return state.readyPromise;
  }

  function unwrap(res){
    if(res && res.error) throw new Error(res.error.message || "云端请求失败");
    return (res && res.data) || [];
  }
  function trim(v){ return String(v == null ? "" : v).trim(); }
  function roomOf(){ return (state.identity && state.identity.room) || CFG.defaultRoom; }

  function loadIdentity(){
    try {
      var raw = localStorage.getItem(ID_KEY);
      var obj = raw ? JSON.parse(raw) : null;
      return obj && obj.role && obj.nickname ? obj : null;
    } catch(e){ return null; }
  }
  function setIdentity(role, room, nickname, extra){
    var id = {role: role, room: trim(room) || CFG.defaultRoom, nickname: trim(nickname) || "同学"};
    if(extra && typeof extra === "object"){
      Object.keys(extra).forEach(function(k){
        if(k !== "role" && k !== "room" && k !== "nickname" && extra[k] !== undefined) id[k] = extra[k];
      });
    }
    state.identity = id;
    try { localStorage.setItem(ID_KEY, JSON.stringify(state.identity)); } catch(e){}
    return state.identity;
  }
  function answerName(id){ return id && id.sid ? (id.nickname + "（" + id.sid + "）") : (id ? id.nickname : ""); }
  function clearIdentity(){
    state.identity = null;
    try { localStorage.removeItem(ID_KEY); } catch(e){}
  }
  function checkTeacherCode(code){ return trim(code) === CFG.teacherCode; }

  /* ---------------- 弹幕 ---------------- */
  function sendDanmaku(text){
    var id = state.identity;
    if(!id) return Promise.reject(new Error("请先进入课堂"));
    var content = trim(text).slice(0, 200);
    if(!content) return Promise.reject(new Error("弹幕内容不能为空"));
    return ensureClient().then(function(c){
      return c.database.from("cf_danmaku").insert({
        room: id.room, content: content, nickname: id.nickname, visible: true
      }).select("id, content, nickname, created_at");
    }).then(unwrap);
  }
  function fetchDanmaku(sinceId, limit){
    var n = parseInt(sinceId, 10) || 0;
    return ensureClient().then(function(c){
      var q = c.database.from("cf_danmaku")
        .select("id, room, content, nickname, visible, created_at")
        .eq("room", roomOf())
        .gt("id", n)
        .order("id", {ascending:true})
        .limit(Math.max(1, Math.min(parseInt(limit, 10) || 50, 100)));
      return q;
    }).then(unwrap);
  }
  function hideDanmaku(id){
    if(!state.identity || state.identity.role !== "teacher") return Promise.reject(new Error("仅教师可隐藏弹幕"));
    return ensureClient().then(function(c){
      return c.database.from("cf_danmaku").update({visible:false}).eq("id", id).select("id, visible");
    }).then(unwrap);
  }

  /* ---------------- 题目 ---------------- */
  function publishQuestion(q){
    if(!state.identity || state.identity.role !== "teacher") return Promise.reject(new Error("仅教师可发布题目"));
    var stem = trim(q.stem).slice(0, 500);
    if(!stem) return Promise.reject(new Error("题干不能为空"));
    var opts = (q.options || []).map(function(o){ return trim(o).slice(0, 120); }).filter(Boolean);
    if(opts.length < 2) return Promise.reject(new Error("至少需要两个选项"));
    var ai = parseInt(q.answer_index, 10);
    if(!(ai >= 0 && ai < opts.length)) ai = 0;
    // 限时元数据随 options 末尾的 __meta 对象存储（现有表无 duration 列；学生端本就读 options 列）
    var stored = opts.slice();
    var dur = parseInt(q.duration, 10);
    if(dur > 0){ dur = Math.max(5, Math.min(3600, dur)); stored.push({__meta: 1, duration: dur, deadline: Date.now() + dur * 1000}); }
    var payload = {
      room: roomOf(),
      stem: stem,
      options: JSON.stringify(stored),
      answer_index: ai,
      explanation: trim(q.explanation || "").slice(0, 500),
      published: true,
      updated_at: new Date().toISOString()
    };
    return ensureClient().then(function(c){
      return c.database.from("cf_questions").insert(payload).select("id, stem, options, published, created_at");
    }).then(unwrap);
  }
  function fetchQuestions(sinceId){
    var n = parseInt(sinceId, 10) || 0;
    return ensureClient().then(function(c){
      return c.database.from("cf_questions")
        .select("id, room, stem, options, published, created_at")
        .eq("room", roomOf())
        .eq("published", true)
        .gt("id", n)
        .order("id", {ascending:true})
        .limit(100);
    }).then(unwrap);
  }
  function withdrawQuestion(id){
    if(!state.identity || state.identity.role !== "teacher") return Promise.reject(new Error("仅教师可撤回题目"));
    return ensureClient().then(function(c){
      return c.database.from("cf_questions").update({published:false, updated_at:new Date().toISOString()}).eq("id", id).select("id, published");
    }).then(unwrap);
  }

  /* ---------------- 答卷 ---------------- */
  function submitAnswer(questionId, choice){
    if(!state.identity) return Promise.reject(new Error("请先进入课堂"));
    var qid = parseInt(questionId, 10);
    var idx = parseInt(choice, 10);
    if(!qid || !(idx >= 0)) return Promise.reject(new Error("作答无效"));
    var room = roomOf(), display = answerName(state.identity);
    // shortcut: 先查后插，无法防并发双提交（表无唯一约束）；需要服务端唯一索引才能彻底保证
    return ensureClient().then(function(c){
      return c.database.from("cf_answers")
        .select("id, display_name")
        .eq("room", room)
        .eq("question_id", qid)
        .limit(500);
    }).then(unwrap).then(function(rows){
      var mine = (rows || []).some(function(r){ return trim(r.display_name) === display; });
      if(mine) throw new Error("你已提交过本题答案，不能重复作答或修改");
      return ensureClient().then(function(c){
        return c.database.from("cf_answers").insert({
          question_id: qid, room: room, display_name: display, choice: idx
        }).select("id, question_id, choice, created_at");
      }).then(unwrap);
    });
  }
  function fetchAnswers(questionId){
    if(!state.identity || state.identity.role !== "teacher") return Promise.reject(new Error("仅教师可查看答卷"));
    return ensureClient().then(function(c){
      return c.database.from("cf_answers")
        .select("id, question_id, display_name, choice, created_at")
        .eq("room", roomOf())
        .eq("question_id", parseInt(questionId, 10))
        .order("id", {ascending:true})
        .limit(500);
    }).then(unwrap);
  }

  /* ---------------- 课程目录与跨房间读取（复用 cf_danmaku 作控制通道） ---------------- */
  function fetchRoomDanmaku(room, sinceId, limit){
    var n = parseInt(sinceId, 10) || 0;
    var r = trim(room);
    if(!r) return Promise.reject(new Error("缺少课堂号"));
    return ensureClient().then(function(c){
      return c.database.from("cf_danmaku")
        .select("id, room, content, nickname, visible, created_at")
        .eq("room", r)
        .gt("id", n)
        .order("id", {ascending:true})
        .limit(Math.max(1, Math.min(parseInt(limit, 10) || 100, 100)));
    }).then(unwrap);
  }
  /* 按 id 倒序取最近的消息（id < beforeId 时继续向前翻），用于突破“从头翻前 1000 条”的限制 */
  function fetchDanmakuLatest(room, beforeId, limit){
    var r = trim(room) || roomOf();
    if(!r) return Promise.reject(new Error("缺少课堂号"));
    var n = Math.max(1, Math.min(parseInt(limit, 10) || 100, 100));
    var before = parseInt(beforeId, 10) || 0;
    return ensureClient().then(function(c){
      var q = c.database.from("cf_danmaku")
        .select("id, room, content, nickname, visible, created_at")
        .eq("room", r)
        .order("id", {ascending:false})
        .limit(n);
      if(before > 0) q = q.lt("id", before);
      return q;
    }).then(unwrap);
  }
  function fetchCatalogRows(){
    var all = [], cursor = 0, guard = 0;
    function step(){
      return fetchRoomDanmaku(CATALOG_ROOM, cursor, 100).then(function(rows){
        if(!rows || !rows.length) return all;
        all = all.concat(rows);
        cursor = rows[rows.length - 1].id;
        if(rows.length < 100 || ++guard >= 100) return all;
        return step();
      });
    }
    return step();
  }
  /* 教师写入课程目录（建课/结课/按课程分存的名单分片），不与课堂房间里的在线心跳混杂 */
  function sendCatalogControl(payload){
    if(!state.identity || state.identity.role !== "teacher") return Promise.reject(new Error("仅教师可写入课程目录"));
    var content = CTRL_PREFIX + JSON.stringify(payload);
    return ensureClient().then(function(c){
      return c.database.from("cf_danmaku").insert({
        room: CATALOG_ROOM, content: content, nickname: state.identity.nickname || "teacher", visible: true
      }).select("id");
    }).then(unwrap);
  }
  function createCourse(course){
    var grade = trim(course && course.grade), code = trim(course && course.course);
    var name = trim(course && course.name), teacher = trim(course && course.teacher);
    if(!grade || !code || !name || !teacher) return Promise.reject(new Error("课程信息不完整"));
    var entry = {t:"course", id: grade + "/" + code, grade: grade, course: code, name: name, teacher: teacher, created_at: new Date().toISOString()};
    var content = CTRL_PREFIX + JSON.stringify(entry);
    return ensureClient().then(function(c){
      return c.database.from("cf_danmaku").insert({room: CATALOG_ROOM, content: content, nickname: teacher, visible: true}).select("id, content");
    }).then(unwrap).then(function(){ return [entry]; });
  }
  function finishCourse(course){
    var grade = trim(course && course.grade), code = trim(course && course.course);
    if(!grade || !code) return Promise.reject(new Error("课程信息不完整"));
    var id = grade + "/" + code;
    var content = CTRL_PREFIX + JSON.stringify({t:"courseEnded", id: id, ended_at: new Date().toISOString()});
    return ensureClient().then(function(c){
      return c.database.from("cf_danmaku").insert({room: CATALOG_ROOM, content: content, nickname: trim((course && course.teacher) || "teacher"), visible: true}).select("id");
    }).then(unwrap);
  }
  function fetchCourses(){
    return fetchCatalogRows().then(function(rows){
      var map = {}, order = [];
      rows.forEach(function(r){
        var content = String(r.content || "");
        if(content.indexOf(CTRL_PREFIX) !== 0) return;
        var p;
        try { p = JSON.parse(content.slice(CTRL_PREFIX.length)); } catch(e){ return; }
        if(!p || !p.id) return;
        if(p.t === "courseDeleted"){ delete map[p.id]; return; }
        if(p.t === "courseEnded"){ if(map[p.id]) map[p.id].ended = true; return; }
        if(p.t !== "course" || map[p.id]) return;
        map[p.id] = {id: p.id, grade: p.grade, course: p.course, name: p.name, teacher: p.teacher, created_at: p.created_at || "", ended: false};
        if(order.indexOf(p.id) < 0) order.push(p.id);
      });
      return order.filter(function(id){ return !!map[id]; }).map(function(id){ return map[id]; });
    });
  }
  function deleteCourse(course){
    var grade = trim(course && course.grade), code = trim(course && course.course);
    if(!grade || !code) return Promise.reject(new Error("课程信息不完整"));
    var content = CTRL_PREFIX + JSON.stringify({t:"courseDeleted", id: grade + "/" + code, deleted_at: new Date().toISOString()});
    return ensureClient().then(function(c){
      return c.database.from("cf_danmaku").insert({
        room: CATALOG_ROOM, content: content, nickname: trim((course && course.teacher) || "teacher"), visible: true
      }).select("id");
    }).then(unwrap);
  }
  /* 删除课程目录里属于该课程的历史行（建课/结束行与该课程的名单分片，含学生信息）；保留 courseDeleted 标记；无 DELETE 权限时忽略 */
  function purgeCatalogCourse(room){
    var r = trim(room);
    if(!r) return Promise.resolve(0);
    return fetchCatalogRows().then(function(rows){
      var ids = [];
      rows.forEach(function(row){
        var content = String(row.content || "");
        if(content.indexOf(CTRL_PREFIX) !== 0) return;
        var p;
        try { p = JSON.parse(content.slice(CTRL_PREFIX.length)); } catch(e){ return; }
        if(!p) return;
        if((p.t === "roster" && p.room === r) || ((p.t === "course" || p.t === "courseEnded") && p.id === r)) ids.push(row.id);
      });
      if(!ids.length) return 0;
      return ensureClient().then(function(c){
        return Promise.resolve().then(function(){
          return c.database.from("cf_danmaku").delete().in("id", ids);
        }).then(unwrap).then(function(){ return ids.length; }).catch(function(){ return 0; });
      });
    });
  }
  /* 删除该课堂号下的云端数据（默认三表；某表无权限删除时忽略，不影响其他表） */
  function purgeRoom(room, tables){
    var r = trim(room);
    if(!r) return Promise.resolve([]);
    var list = (tables && tables.length) ? tables : ["cf_answers", "cf_questions", "cf_danmaku"];
    return ensureClient().then(function(c){
      return Promise.all(list.map(function(t){
        return Promise.resolve().then(function(){
          return c.database.from(t).delete().eq("room", r);
        }).then(unwrap).catch(function(){ return []; });
      }));
    });
  }

  /* ---------------- 轮询调度 ---------------- */
  function poll(task, ms, onError){
    var timer = null, stopped = false, busy = false;
    function run(){
      if(stopped || busy) return;
      busy = true;
      Promise.resolve().then(task).catch(function(e){
        if(typeof onError === "function") onError(e);
      }).then(function(){ busy = false; }, function(){ busy = false; });
    }
    run();
    timer = setInterval(run, ms || CFG.pollMs);
    return function(){ stopped = true; clearInterval(timer); };
  }

  state.identity = loadIdentity();

  window.ClassFlowCloud = {
    config: CFG,
    ready: ensureClient,
    getIdentity: function(){ return state.identity; },
    setIdentity: setIdentity,
    clearIdentity: clearIdentity,
    checkTeacherCode: checkTeacherCode,
    sendDanmaku: sendDanmaku,
    fetchDanmaku: fetchDanmaku,
    hideDanmaku: hideDanmaku,
    publishQuestion: publishQuestion,
    fetchQuestions: fetchQuestions,
    withdrawQuestion: withdrawQuestion,
    submitAnswer: submitAnswer,
    fetchAnswers: fetchAnswers,
    fetchRoomDanmaku: fetchRoomDanmaku,
    fetchDanmakuLatest: fetchDanmakuLatest,
    fetchCatalogRows: fetchCatalogRows,
    sendCatalogControl: sendCatalogControl,
    createCourse: createCourse,
    finishCourse: finishCourse,
    deleteCourse: deleteCourse,
    purgeCatalogCourse: purgeCatalogCourse,
    purgeRoom: purgeRoom,
    fetchCourses: fetchCourses,
    poll: poll
  };
})();
