/* ===========================================================
   ClassFlow · 《信息系统分析与设计》课堂悬浮条
   功能：名单导入 / 考勤状态标记 / 选课名单.json 生成 · 弹幕 · 练习入口
   依赖：无（原生 JS）；样式见 style.css 末尾 ClassFlow 段
   =========================================================== */
(function(){
  "use strict";

  var ROSTERS_KEY = "isad_classflow_rosters_v1";
  var LOCK_KEY = "isad_classflow_student_lock_v1";
  var CTRL_PREFIX = "\u0001CF:";
  var CATALOG_ROOM = "__catalog__";
  var IMPORT_STATUSES = ["正常", "请假"];
  // shortcut: 在线心跳复用 cf_danmaku 作传输；改为 30s 心跳 + hydrateControls 2000 条窗口可覆盖约 33 分钟/30 人，超长课堂仍应迁移到独立表
  var PRESENCE_EVERY = 30000, PRESENCE_TTL = 90000;
  var SIGNIN_MIN_SEC = 60, SIGNIN_MAX_SEC = 300, SIGNIN_MAX_COUNT = 2, SIGNIN_RETRY_WINDOW_SEC = 300;
  var LAST_ATT_KEY = "isad_classflow_last_attendance_v1";
  var TERM_STATS_KEY = "isad_classflow_term_records_v1";
  var ANSWER_KEY = "isad_classflow_answer_keys_v1";
  var ANSWERED_KEY = "isad_classflow_answered_v1";
  var ROSTER_URL = "../%E9%80%89%E8%AF%BE%E5%90%8D%E5%8D%95.json";
  var REPO_FILE = "选课名单.json";
  var XLSX_LIB = "../vendor/xlsx.full.min.js";
  var DB_NAME = "isad-classflow";
  var GH_REPO = "123456wzs123/isad-classflow--2503408066-";
  var GH_API = "https://api.github.com/repos/" + GH_REPO;
  var GH_BRANCH = "main";
  var GH_TOKEN_KEY = "isad_classflow_github_token_v1";
  var STATUS = ["正常", "请假", "缺勤", "迟到", "早退", "其他"];
  var STATUS_CODE = {"正常":"normal", "请假":"leave", "缺勤":"absent", "迟到":"late", "早退":"early", "其他":"other"};
  var SEEDS = [
    "欢迎来到《信息系统分析与设计》课堂",
    "ClassFlow 弹幕已开启，请文明发言",
    "有疑问可以课后在课程仓库提 Issue",
    "第 1—9 章实验共用同一项目主线",
    "记得保存学习进度与练习证据"
  ];
  var DMPREFS_KEY = "isad_classflow_danmaku_prefs_v1";
  var DM_DEFAULT_PT = 14;
  var DM_PT_MIN = 8, DM_PT_MAX = 48;
  var DM_PT_PRESETS = [8, 9, 10, 10.5, 11, 12, 14, 16, 18, 20, 22, 24, 26, 28, 32, 36, 48];
  var DM_OLD_SIZE_PT = {sm:11, md:14, lg:18};
  var DM_FONTS = {
    default: "",
    yahei: '"Microsoft YaHei","微软雅黑",sans-serif',
    simsun: 'SimSun,"宋体",serif',
    simhei: 'SimHei,"黑体",sans-serif',
    kaiti: 'KaiTi,"楷体",serif',
    fangsong: 'FangSong,"仿宋",serif',
    arial: 'Arial,Helvetica,sans-serif'
  };
  var DM_COLORS = ["#ffffff", "#ffe066", "#7ef0ff", "#ff9ec7", "#b6f2a8"];
  var DM_LANES = [8, 20, 32, 44, 56, 68, 80];

  var state = {
    roster: {课程:"信息系统分析与设计", 更新时间:"", 学生:[]},
    modal: null,
    lastFocus: null,
    toastTimer: null,
    danmakuOn: false,
    danmakuTimer: null,
    rosterView: {filter:"全部", keyword:""},
    xlsxPromise: null,
    githubToken: "",
    live: {dmStop:null, qStop:null, lastDm:0, lastQ:0, currentQ:0, qRenderToken:0, lastQuestion:null, currentQMeta:null, chat:[], ownDmIds:{}, hiddenDm:{}, fail:{dm:0, q:0}, degraded:false, seeding:true, running:false, startToken:0, courses:[], coursesKey:"", catalogTimer:null, tickTimer:null, heartbeatTimer:null, presence:{}, signins:{}, lateChecks:{}, ended:false, attendance:null, lastCourseCheck:0, purgeTimers:{}},
    rosterPublishTimer: null,
    archive: null,
    archiveSeq: 0,
    danmakuPrefs: null,
    danmakuLane: 0,
    danmakuOwnLane: 0,
    rosterRoom: ""
  };

  function cloud(){ return window.ClassFlowCloud || null; }
  function storagePrefix(){
    if(typeof window !== "undefined" && window.CF_STORAGE_PREFIX) return String(window.CF_STORAGE_PREFIX);
    try {
      if(typeof location !== "undefined" && /[?&]demo=1\b/.test(location.search || "")) return "demo_";
    } catch(e){}
    return "";
  }
  function skey(k){ return storagePrefix() + k; }
  function serverNow(){
    return (hasCloud() && typeof cloud().serverNow === "function") ? cloud().serverNow() : Date.now();
  }

  /* ---------------- 通用工具 ---------------- */
  function esc(v){
    return String(v == null ? "" : v)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  function trim(v){ return String(v == null ? "" : v).trim(); }
  function byId(id){ return document.getElementById(id); }
  function baseHref(){
    try { return decodeURIComponent(location.pathname).indexOf("html教材") > -1 ? "" : "../html教材/"; }
    catch(e){ return ""; }
  }
  function isHomepage(){
    return /index\.html$/.test(location.pathname) && decodeURIComponentSafe(location.pathname).indexOf("html教材") > -1;
  }
  function decodeURIComponentSafe(s){
    try { return decodeURIComponent(s); } catch(e){ return s; }
  }
  function toast(msg, type){
    var t = byId("cfToast");
    if(!t){
      t = document.createElement("div");
      t.id = "cfToast";
      t.className = "cf-toast";
      t.setAttribute("role", "status");
      t.setAttribute("aria-live", "polite");
      document.body.appendChild(t);
    }
    t.textContent = msg;
    t.className = "cf-toast show" + (type ? " " + type : "");
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(function(){ t.className = "cf-toast"; }, 3200);
  }

  /* ---------------- 名单解析 ---------------- */
  function detectDelimiter(line){
    var s = String(line || "");
    var tabs = (s.match(/\t/g) || []).length;
    var commas = (s.match(/,/g) || []).length;
    var cn = (s.match(/，/g) || []).length;
    var semi = (s.match(/;/g) || []).length;
    var best = null, max = 0;
    if(tabs > max){ best = "\t"; max = tabs; }
    if(commas > max){ best = ","; max = commas; }
    if(cn > max){ best = "，"; max = cn; }
    if(semi > max){ best = ";"; max = semi; }
    return best;
  }
  function parseDelimitedLine(line, delim){
    var out = [], cur = "", quoted = false;
    for(var i = 0; i < line.length; i++){
      var c = line.charAt(i);
      if(c === '"'){
        if(quoted && line.charAt(i + 1) === '"'){ cur += '"'; i++; }
        else quoted = !quoted;
      }else if(c === delim && !quoted){
        out.push(cur.trim()); cur = "";
      }else cur += c;
    }
    out.push(cur.trim());
    return out;
  }
  function splitCsvRecords(text, delim){
    var recs = [], cur = "", quoted = false, lineNo = 1, recStart = 1;
    var s = String(text || "");
    for(var i = 0; i < s.length; i++){
      var c = s.charAt(i);
      if(c === '"' && delim !== null){
        if(quoted && s.charAt(i + 1) === '"'){ cur += '""'; i++; }
        else { quoted = !quoted; cur += c; }
      } else if((c === "\n" || c === "\r") && !quoted){
        if(c === "\r" && s.charAt(i + 1) === "\n") i++;
        if(cur.trim()) recs.push({text: cur, line: recStart});
        cur = ""; lineNo++; recStart = lineNo;
      } else {
        if(c === "\r" && s.charAt(i + 1) === "\n"){ cur += "\n"; i++; lineNo++; }
        else { if(c === "\n" || c === "\r") lineNo++; cur += c; }
      }
    }
    if(cur.trim()) recs.push({text: cur, line: recStart});
    return recs;
  }
  function splitLine(line, delim){
    if(delim === null) return line.trim().split(/\s{2,}/).map(trim);
    if(delim === "," || delim === ";" || delim === "，") return parseDelimitedLine(line, delim);
    return line.split(delim).map(trim);
  }
  function pick(o, keys){
    for(var i = 0; i < keys.length; i++){
      var v = o[keys[i]];
      if(v !== undefined && v !== null && v !== "") return v;
    }
    return "";
  }
  function normalizeData(data){
    var arr = Array.isArray(data) ? data : ((data && (data.学生 || data.students || data.data)) || []);
    if(!Array.isArray(arr)) return [];
    return arr.map(function(o){
      return {
        序号: pick(o, ["序号", "no", "NO", "index", "order"]),
        学号: pick(o, ["学号", "studentId", "student_id", "sid", "id", "ID"]),
        姓名: pick(o, ["姓名", "name", "Name"]),
        专业: pick(o, ["专业", "major", "Major", "院系"]),
        状态: pick(o, ["状态", "status", "statusText"]),
        备注: pick(o, ["备注", "note", "remark"])
      };
    });
  }
  function parseRosterText(text){
    var t = String(text || "").replace(/\s+$/, "");
    if(!t.trim()) return {header:[], rows:[], hasHeader:false};
    var probe = t.trimStart();
    if(probe.charAt(0) === "[" || probe.charAt(0) === "{"){
      var data;
      try { data = JSON.parse(probe); }
      catch(e){ throw new Error("JSON 解析失败：" + e.message); }
      var arr = normalizeData(data);
      if(!arr.length) throw new Error("JSON 中没有读到学生记录");
      var keys = ["序号", "学号", "姓名", "专业", "状态", "备注"];
      return {
        header: keys,
        rows: arr.map(function(s){ return keys.map(function(k){ return s[k] || ""; }); }),
        hasHeader: true,
        json: true,
        lineNos: arr.map(function(_, i){ return i + 1; })
      };
    }
    var firstNonEmpty = "";
    var rawFirst = t.split(/\r?\n/);
    for(var fi = 0; fi < rawFirst.length; fi++){ if(rawFirst[fi].trim()){ firstNonEmpty = rawFirst[fi]; break; } }
    var delim = detectDelimiter(firstNonEmpty);
    var recs = splitCsvRecords(t, delim);
    var lines = recs.map(function(x){ return x.text; });
    var lineNos = recs.map(function(x){ return x.line; });
    var matrix = lines.map(function(l){ return splitLine(l, delim); });
    var width = 0;
    matrix.forEach(function(r){ if(r.length > width) width = r.length; });
    if(width > 12) width = 12;
    matrix.forEach(function(r){ while(r.length < width) r.push(""); if(r.length > width) r.length = width; });
    var firstLooksLikeData = matrix[0].some(function(c){ return /^\d{8,12}$/.test(trim(c)); });
    var hasHeader = !firstLooksLikeData && matrix[0].some(function(c){
      return /学号|姓名|专业|序号|student|name|major|^id$|^no\.?$/i.test(trim(c));
    });
    var header = hasHeader ? matrix[0].slice(0, width) : [];
    if(!hasHeader){ for(var i = 0; i < width; i++) header.push("第" + (i + 1) + "列"); }
    var rows = hasHeader ? matrix.slice(1) : matrix;
    if(hasHeader) lineNos = lineNos.slice(1);
    return {header:header, rows:rows, hasHeader:hasHeader, delimiter:delim, lineNos:lineNos};
  }
  function guessMapping(parsed){
    var g = {};
    var patterns = {
      学号: /学号|student\s*id|^id$|^sno$|^no\./i,
      姓名: /姓名|名字|^name$/i,
      专业: /专业|major|院系/i,
      状态: /状态|考勤|status/i,
      备注: /备注|说明|note|remark/i,
      序号: /序号|^no\.?$|编号|index|序/i
    };
    ["学号", "姓名", "专业", "状态", "备注", "序号"].forEach(function(k){
      for(var i = 0; i < parsed.header.length; i++){
        if(g[k] === undefined && patterns[k].test(trim(parsed.header[i]))) g[k] = i;
      }
    });
    if(!parsed.hasHeader){
      if(parsed.header.length >= 4){ g.序号 = 0; g.学号 = 1; g.姓名 = 2; g.专业 = 3; }
      else if(parsed.header.length === 3){ g.学号 = 0; g.姓名 = 1; g.专业 = 2; }
      else if(parsed.header.length === 2){ g.学号 = 0; g.姓名 = 1; }
    }
    return g;
  }

  /* ---------------- 名单校验（纯逻辑，预览与测试共用） ---------------- */
  function skipSummary(stats){
    var parts = [];
    if(stats.duplicate) parts.push("重复 " + stats.duplicate);
    if(stats.invalidId) parts.push("学号非法 " + stats.invalidId);
    if(stats.noId) parts.push("缺学号 " + stats.noId);
    if(stats.noName) parts.push("缺姓名 " + stats.noName);
    if(stats.empty) parts.push("空行 " + stats.empty);
    return parts.length ? parts.join("、") : "无";
  }
  function validateRoster(parsed, mapping, existing){
    mapping = mapping || {};
    existing = existing || [];
    var issues = [], rows = [], seen = {};
    var stats = {total: parsed.rows.length, ok: 0, skipped: 0, duplicate: 0, invalidId: 0, missingMajor: 0, empty: 0, noId: 0, noName: 0, statusAdjusted: 0};
    existing.forEach(function(s){ if(s && s.学号) seen[String(s.学号)] = 0; });
    parsed.rows.forEach(function(row, i){
      var line = (parsed.lineNos && parsed.lineNos[i]) || (i + 1);
      var sid = mapping.学号 !== undefined ? trim(row[mapping.学号]) : "";
      var name = mapping.姓名 !== undefined ? trim(row[mapping.姓名]) : "";
      if(!sid && !name){
        stats.skipped++; stats.empty++;
        issues.push({row:i, line:line, type:"empty", severity:"warn", message:"第 " + line + " 行没有学号和姓名，已跳过"});
        return;
      }
      if(!sid){
        stats.skipped++; stats.noId++;
        issues.push({row:i, line:line, type:"noId", severity:"error", message:"第 " + line + " 行缺少学号，已跳过（学号必填，不使用占位学号）"});
        return;
      }
      if(!/^\d{8,12}$/.test(sid)){
        stats.skipped++; stats.invalidId++;
        issues.push({row:i, line:line, type:"invalidId", severity:"error", message:"第 " + line + " 行学号“" + sid + "”不是 8–12 位数字，已跳过"});
        return;
      }
      if(!name){
        stats.skipped++; stats.noName++;
        issues.push({row:i, line:line, type:"noName", severity:"error", message:"第 " + line + " 行缺少姓名，已跳过（姓名必填）"});
        return;
      }
      if(seen[sid] !== undefined){
        stats.skipped++; stats.duplicate++;
        var dupOf = seen[sid] ? ("第 " + seen[sid] + " 行") : "已有名单";
        issues.push({row:i, line:line, type:"duplicate", severity:"error", message:"第 " + line + " 行学号 " + sid + " 与" + dupOf + "重复，已跳过"});
        return;
      }
      var rawStatus = mapping.状态 !== undefined ? trim(row[mapping.状态]) : "";
      var major = mapping.专业 !== undefined ? trim(row[mapping.专业]) : "";
      if(!major){
        major = "未填写"; stats.missingMajor++;
        issues.push({row:i, line:line, type:"missingMajor", severity:"warn", message:"第 " + line + " 行专业为空，已填「未填写」"});
      }
      var status = "正常";
      if(rawStatus === "请假") status = "请假";
      else if(rawStatus && rawStatus !== "正常"){
        stats.statusAdjusted++;
        issues.push({row:i, line:line, type:"statusAdjusted", severity:"warn", message:"第 " + line + " 行状态“" + rawStatus + "”不能在导入时预设，已按「正常」处理（导入时只能预设正常/请假）"});
      }
      var remark = mapping.备注 !== undefined ? trim(row[mapping.备注]) : "";
      var no = mapping.序号 !== undefined ? trim(row[mapping.序号]) : "";
      seen[sid] = line;
      rows.push({
        序号: no || (existing.length + rows.length + 1),
        学号: sid,
        姓名: name,
        专业: major,
        状态: status,
        备注: remark
      });
      stats.ok++;
    });
    return {rows: rows, issues: issues, stats: stats};
  }

  /* ---------------- 题目/控制消息辅助 ---------------- */
  function parseQuestion(raw){
    var arr;
    if(Array.isArray(raw)) arr = raw;
    else {
      try { arr = JSON.parse(raw || "[]"); } catch(e){ arr = []; }
      if(!Array.isArray(arr)) arr = [];
    }
    var options = [], meta = null;
    arr.forEach(function(x){
      if(typeof x === "string") options.push(x);
      else if(x && x.__meta) meta = x;
    });
    return {options: options, duration: meta ? Number(meta.duration) || 0 : 0, deadline: meta ? Number(meta.deadline) || 0 : 0};
  }
  function parseOptions(raw){ return parseQuestion(raw).options; }
  function fmtRemain(deadline){
    if(!deadline) return "";
    var left = Math.ceil((deadline - serverNow()) / 1000);
    return left > 0 ? ("剩余 " + left + " 秒") : "已截止";
  }
  function sidFromDisplay(display, roster){
    var s = trim(display);
    var m = /[（(](\d{8,12})[）)]\s*$/.exec(s);
    if(m) return m[1];
    var hits = (roster || []).filter(function(x){ return trim(x.姓名) === s; });
    return hits.length === 1 ? String(hits[0].学号) : "";
  }
  function isCtrlRow(r){ return !!(r && typeof r.content === "string" && r.content.indexOf(CTRL_PREFIX) === 0); }
  function ctrlPayload(r){
    try { return JSON.parse(r.content.slice(CTRL_PREFIX.length)); } catch(e){ return null; }
  }
  function chatRows(rows){ return (rows || []).filter(function(r){ return !isCtrlRow(r); }); }

  /* ---------------- 答案键（仅教师本机） ---------------- */
  function loadAnswerKeys(){
    try {
      var obj = JSON.parse(localStorage.getItem(skey(ANSWER_KEY)) || "{}");
      return obj && typeof obj === "object" ? obj : {};
    } catch(e){ return {}; }
  }
  function rememberAnswer(room, qid, idx){
    var n = parseInt(idx, 10);
    if(qid == null || !(n >= 0)) return;
    var all = loadAnswerKeys();
    var key = room || "ISAD";
    if(!all[key] || typeof all[key] !== "object") all[key] = {};
    all[key][String(qid)] = n;
    try { localStorage.setItem(skey(ANSWER_KEY), JSON.stringify(all)); } catch(e){}
  }
  function answerKeyOf(room, qid){
    var all = loadAnswerKeys();
    var roomMap = all[room || "ISAD"];
    if(!roomMap || roomMap[String(qid)] === undefined) return -1;
    var n = parseInt(roomMap[String(qid)], 10);
    return n >= 0 ? n : -1;
  }
  /* ---------------- 学生已作答记录（本机缓存，云端 submitAnswer 另有重复校验） ---------------- */
  function loadAnswered(){
    try {
      var obj = JSON.parse(localStorage.getItem(skey(ANSWERED_KEY)) || "{}");
      return obj && typeof obj === "object" ? obj : {};
    } catch(e){ return {}; }
  }
  function answeredKeyOf(id){ return (id.room || "") + "|" + (id.sid || id.nickname || ""); }
  function answeredChoice(id, qid){
    if(!id) return null;
    var m = loadAnswered()[answeredKeyOf(id)];
    if(!m || m[String(qid)] === undefined) return null;
    var n = parseInt(m[String(qid)], 10);
    return n === n ? n : null;
  }
  function rememberAnswered(id, qid, choice){
    if(!id) return;
    var all = loadAnswered(), k = answeredKeyOf(id);
    if(!all[k] || typeof all[k] !== "object") all[k] = {};
    all[k][String(qid)] = parseInt(choice, 10);
    try { localStorage.setItem(skey(ANSWERED_KEY), JSON.stringify(all)); } catch(e){}
  }
  function clearAnsweredForRoom(room){
    if(!room) return;
    var all = loadAnswered(), hit = false;
    Object.keys(all).forEach(function(k){
      if(k.indexOf(room + "|") === 0){ delete all[k]; hit = true; }
    });
    if(hit){ try { localStorage.setItem(skey(ANSWERED_KEY), JSON.stringify(all)); } catch(e){} }
  }
  function cancelRosterPublish(){
    if(state.rosterPublishTimer){ clearTimeout(state.rosterPublishTimer); state.rosterPublishTimer = null; }
  }
  function saveLastAttendance(att){
    state.live.attendance = att;
    try {
      if(att) localStorage.setItem(skey(LAST_ATT_KEY), JSON.stringify(att));
      else localStorage.removeItem(skey(LAST_ATT_KEY));
    } catch(e){}
  }
  function loadLastAttendance(){
    if(state.live.attendance) return state.live.attendance;
    try {
      var raw = localStorage.getItem(skey(LAST_ATT_KEY));
      var obj = raw ? JSON.parse(raw) : null;
      if(obj && Array.isArray(obj.记录)) state.live.attendance = obj;
      return state.live.attendance || null;
    } catch(e){ return null; }
  }
  /* 课程结束/删除后清理本机残留（名单、答案键、作答记录、待发分片定时器） */
  function clearLocalCourse(room){
    cancelRosterPublish();
    if(!room) return;
    var map = allRosters();
    if(map && map[room]){
      delete map[room];
      try { localStorage.setItem(skey(ROSTERS_KEY), JSON.stringify(map)); } catch(e){}
    }
    var keys = loadAnswerKeys();
    if(keys && keys[room]){
      delete keys[room];
      try { localStorage.setItem(skey(ANSWER_KEY), JSON.stringify(keys)); } catch(e){}
    }
    clearAnsweredForRoom(room);
    if(state.rosterRoom === room){
      state.rosterRoom = "";
      state.roster = {课程:"信息系统分析与设计", 更新时间:"", 学生:[]};
    }
  }

  /* ---------------- 答题统计（纯逻辑，供 UI 与测试） ---------------- */
  function computeAnswerStats(rows, optionCount, answerIndex){
    rows = rows || [];
    var n = parseInt(optionCount, 10);
    if(!(n > 0)) n = 4;
    var counts = [], i;
    for(i = 0; i < n; i++) counts.push(0);
    var valid = 0, invalid = 0, names = {};
    rows.forEach(function(r){
      var c = parseInt(r.choice, 10);
      if(c >= 0 && c < n){
        counts[c]++; valid++;
        var name = trim(r.display_name);
        if(name) names[name] = true;
      } else invalid++;
    });
    var uniqueNames = Object.keys(names).length;
    var key = parseInt(answerIndex, 10);
    var hasKey = key >= 0 && key < n;
    var percentages = counts.map(function(c){
      return valid ? Math.round(c * 100 / valid) : 0;
    });
    var correctRate = hasKey && valid ? Math.round(counts[key] * 100 / valid) : null;
    return {
      counts: counts, total: rows.length, valid: valid, invalid: invalid,
      percentages: percentages, uniqueNames: uniqueNames,
      duplicates: Math.max(0, valid - uniqueNames),
      answerIndex: hasKey ? key : -1, correctRate: correctRate
    };
  }
  function csvCell(v){
    var s = String(v == null ? "" : v);
    if(/^[=+\-@]/.test(s)) s = "'" + s;
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function downloadFile(name, text, type){
    try {
      var blob = new Blob([text], {type:(type || "text/plain") + ";charset=utf-8"});
      var url = URL.createObjectURL(blob);
      var a = document.createElement("a");
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(function(){ URL.revokeObjectURL(url); }, 1500);
      return true;
    } catch(e){ return false; }
  }

  /* ---------------- 课堂数据入仓 ---------------- */
  function pad2(n){ return n < 10 ? "0" + n : String(n); }
  function todayStr(){
    var d = new Date();
    return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate());
  }
  function maskId(v){
    var s = trim(v);
    if(!s) return "";
    if(s.length <= 6) return "***";
    var star = "";
    for(var i = 0; i < s.length - 6; i++) star += "*";
    return s.slice(0, 4) + star + s.slice(-2);
  }
  function fallbackHash(s){
    var h = 2166136261;
    for(var i = 0; i < s.length; i++){ h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
    return ("0000000" + h.toString(16)).slice(-8) + "00000000";
  }
  function hashText(text){
    var s = String(text == null ? "" : text);
    if(window.crypto && window.crypto.subtle && typeof TextEncoder === "function"){
      try {
        return window.crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)).then(function(buf){
          var bytes = new Uint8Array(buf), hex = "";
          for(var i = 0; i < 8; i++) hex += ("0" + bytes[i].toString(16)).slice(-2);
          return hex;
        }).catch(function(){ return fallbackHash(s); });
      } catch(e){ return Promise.resolve(fallbackHash(s)); }
    }
    return Promise.resolve(fallbackHash(s));
  }
  function buildArchive(data, nameHash){
    data = data || {};
    nameHash = nameHash || function(n){ return fallbackHash(String(n == null ? "" : n)); };
    var room = trim(data.room) || "ISAD";
    var date = data.date || todayStr();
    var safeRoom = room.replace(/[^\w一-龥-]+/g, "_") || "ISAD";
    var base = "classroom-data/" + safeRoom + "/" + date + "/";
    var roster = data.roster || [], dm = data.danmaku || [], qs = data.questions || [], ans = data.answers || [];
    function keyOf(qid){
      if(data.answerKeys && data.answerKeys[String(qid)] !== undefined) return parseInt(data.answerKeys[String(qid)], 10);
      return answerKeyOf(room, qid);
    }
    var attendance = {
      课堂号: room,
      日期: date,
      记录: roster.map(function(s, i){
        return {
          序号: i + 1,
          学号: maskId(s.学号),
          姓名: String(s.姓名 || ""),
          状态: STATUS.indexOf(s.状态) > -1 ? s.状态 : "正常",
          备注: String(s.备注 || "")
        };
      })
    };
    var danmakuFile = dm.map(function(r){
      return { id: r.id, 昵称哈希: nameHash(r.nickname), 内容: String(r.content || ""), 可见: r.visible !== false, 时间: r.created_at || "" };
    });
    var questionFile = qs.map(function(q){
      var k = keyOf(q.id);
      return { id: q.id, 题干: String(q.stem || ""), 选项: parseOptions(q.options), 正确答案: k >= 0 ? k : null, 已发布: q.published !== false, 时间: q.created_at || "" };
    });
    var byQ = {};
    ans.forEach(function(a){ var q = parseInt(a.question_id, 10); (byQ[q] = byQ[q] || []).push(a); });
    var lines = ["题目ID,选项,答者哈希,是否正确,时间"];
    ans.forEach(function(a){
      var k = keyOf(a.question_id);
      var choice = parseInt(a.choice, 10);
      lines.push([
        a.question_id, choice, nameHash(a.display_name),
        k < 0 ? "" : (choice === k ? "是" : "否"),
        a.created_at || ""
      ].map(csvCell).join(","));
    });
    var summary = {
      schema_version: 1,
      课堂号: room, 日期: date,
      隐私说明: "学号已掩码（前4后2）；昵称与答者已哈希（SHA-256前16位，不可用时回退FNV-1a）；姓名与备注仅供考勤核对",
      人数: roster.length, 弹幕数: dm.length, 题目数: qs.length, 作答数: ans.length,
      题目: qs.map(function(q){
        var rows = byQ[q.id] || [];
        var s = computeAnswerStats(rows, parseOptions(q.options).length || 4, keyOf(q.id));
        return {
          题目ID: q.id, 总作答: s.total, 有效: s.valid, 无效: s.invalid,
          各选项人数: s.counts, 各选项占比: s.percentages, 正确率: s.correctRate
        };
      })
    };
    return {
      base: base,
      files: [
        { path: base + "attendance.json", text: JSON.stringify(attendance, null, 2) },
        { path: base + "danmaku.json", text: JSON.stringify(danmakuFile, null, 2) },
        { path: base + "questions.json", text: JSON.stringify(questionFile, null, 2) },
        { path: base + "answers.csv", text: "﻿" + lines.join("\r\n") },
        { path: base + "summary.json", text: JSON.stringify(summary, null, 2) }
      ]
    };
  }

  /* ---------------- 存取与 JSON（名单按课程 room 分存） ---------------- */
  function allRosters(){
    try {
      var obj = JSON.parse(localStorage.getItem(skey(ROSTERS_KEY)) || "{}");
      return obj && typeof obj === "object" && !Array.isArray(obj) ? obj : {};
    } catch(e){ return {}; }
  }
  function rosterFor(room){
    if(!room) return null;
    var r = allRosters()[room];
    return r && Array.isArray(r.学生) ? r : null;
  }
  function bindRoster(room, courseName){
    state.rosterRoom = room || "";
    var r = rosterFor(room);
    if(!r) r = {课程: courseName || "", 更新时间:"", 学生:[]};
    if(!r.课程 && courseName) r.课程 = courseName;
    state.roster = r;
    return r;
  }
  function loadLocal(){
    return state.rosterRoom ? rosterFor(state.rosterRoom) : null;
  }
  function saveLocal(){
    if(!state.rosterRoom){
      toast("请先以教师身份进入课程后再保存名单", "warn");
      return false;
    }
    try {
      var map = allRosters();
      map[state.rosterRoom] = state.roster;
      localStorage.setItem(skey(ROSTERS_KEY), JSON.stringify(map));
      return true;
    } catch(e){
      toast("本机存储不可用，状态可能无法保留", "warn");
      return false;
    }
  }
  function hasRoster(){ return state.roster.学生.length > 0; }
  function courseHeaderHtml(id){
    id = id || liveIdentity() || {};
    var term = id.term || id.grade || "";
    var parts = [];
    if(term) parts.push(esc(term));
    if(id.courseName) parts.push(esc(id.courseName));
    if(id.course) parts.push("课程号 " + esc(id.course));
    if(id.teacher) parts.push("教师 " + esc(id.teacher));
    return parts.length ? parts.join(" · ") : esc(id.room || "");
  }
  function rosterJson(){
    return JSON.stringify({
      课程: state.roster.课程 || "信息系统分析与设计",
      更新时间: state.roster.更新时间 || "",
      学生: state.roster.学生.map(function(s){
        return {
          序号: (trim(s.序号) !== "" && isFinite(Number(s.序号))) ? Number(s.序号) : (trim(s.序号) || 0),
          学号: String(s.学号 || ""),
          姓名: String(s.姓名 || ""),
          专业: String(s.专业 || ""),
          状态: STATUS.indexOf(s.状态) > -1 ? s.状态 : "正常",
          备注: String(s.备注 || "")
        };
      })
    }, null, 2);
  }
  function downloadJson(text){
    try {
      var blob = new Blob([text], {type:"application/json;charset=utf-8"});
      var url = URL.createObjectURL(blob);
      var a = document.createElement("a");
      a.href = url;
      a.download = "选课名单.json";
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(function(){ URL.revokeObjectURL(url); }, 1500);
      return true;
    } catch(e){ return false; }
  }
  /* ---- 导出到仓库：绑定目录后可一键写入 ---- */
  function openDb(){
    return new Promise(function(resolve, reject){
      if(!window.indexedDB){ reject(new Error("浏览器不支持目录记忆")); return; }
      var req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = function(){ req.result.createObjectStore("settings"); };
      req.onsuccess = function(){ resolve(req.result); };
      req.onerror = function(){ reject(req.error || new Error("数据库打开失败")); };
    });
  }
  function getRepoHandle(){
    return openDb().then(function(db){
      return new Promise(function(resolve, reject){
        var req = db.transaction("settings", "readonly").objectStore("settings").get("repoDir");
        req.onsuccess = function(){ resolve(req.result || null); };
        req.onerror = function(){ reject(req.error); };
      });
    }).catch(function(){ return null; });
  }
  function setRepoHandle(handle){
    return openDb().then(function(db){
      return new Promise(function(resolve, reject){
        var tx = db.transaction("settings", "readwrite");
        tx.objectStore("settings").put(handle, "repoDir");
        tx.oncomplete = function(){ resolve(true); };
        tx.onerror = function(){ reject(tx.error); };
      });
    }).catch(function(){ return false; });
  }
  function canWrite(handle){
    if(!handle || !handle.queryPermission) return Promise.resolve(false);
    return handle.queryPermission({mode:"readwrite"}).then(function(p){ return p === "granted"; }).catch(function(){ return false; });
  }
  function askWrite(handle){
    if(!handle || !handle.requestPermission) return Promise.resolve(false);
    return handle.requestPermission({mode:"readwrite"}).then(function(p){ return p === "granted"; }).catch(function(){ return false; });
  }
  function writeToDir(handle, text){
    return handle.getFileHandle(REPO_FILE, {create:true})
      .then(function(fh){ return fh.createWritable(); })
      .then(function(w){ return w.write(text).then(function(){ return w.close(); }); });
  }
  function updateRepoState(){
    var el = byId("cfRepoState");
    if(!el) return;
    if(!window.showDirectoryPicker){ el.textContent = "本地目录：当前浏览器不支持直接写入，可使用下载方式。"; return; }
    getRepoHandle().then(function(h){
      if(!h){ el.textContent = "本地目录：尚未绑定，点「写入本地目录」时选择 ISAD 仓库根目录。"; return; }
      canWrite(h).then(function(ok){
        el.textContent = ok ? "本地目录：已绑定，可一键写入 " + REPO_FILE + "。" : "本地目录：已绑定，写入时会请求重新授权。";
      });
    });
  }
  function saveToRepo(forcePick){
    var text = rosterJson();
    if(!state.rosterRoom){ toast("请先以教师身份进入课程", "warn"); return; }
    if(!hasRoster()){ openImport(); return; }
    if(!window.showDirectoryPicker){
      downloadJson(text);
      toast("当前浏览器不支持直接写入目录，已下载 " + REPO_FILE);
      return;
    }
    getRepoHandle().then(function(handle){
      if(forcePick || !handle) return null;
      return canWrite(handle).then(function(ok){
        if(ok) return handle;
        return askWrite(handle).then(function(ok2){ return ok2 ? handle : null; });
      });
    }).then(function(handle){
      if(handle) return handle;
      return window.showDirectoryPicker({id:"isad-repo", mode:"readwrite"}).then(function(picked){
        return setRepoHandle(picked).then(function(){ return picked; });
      });
    }).then(function(handle){
      if(!handle) return;
      return writeToDir(handle, text).then(function(){
        toast("已写入仓库目录：" + REPO_FILE);
        updateRepoState();
      });
    }).catch(function(e){
      if(e && e.name === "AbortError"){ toast("已取消导出", "warn"); return; }
      downloadJson(text);
      toast("直接写入失败，已改为下载 JSON", "warn");
    });
  }
  function loadXlsxLib(){
    if(window.XLSX) return Promise.resolve(window.XLSX);
    if(state.xlsxPromise) return state.xlsxPromise;
    state.xlsxPromise = new Promise(function(resolve, reject){
      var s = document.createElement("script");
      s.src = XLSX_LIB;
      s.onload = function(){ window.XLSX ? resolve(window.XLSX) : reject(new Error("解析库未就绪")); };
      s.onerror = function(){ state.xlsxPromise = null; reject(new Error("解析库加载失败")); };
      document.head.appendChild(s);
    });
    return state.xlsxPromise;
  }
  function loadFromRepo(silent){
    if(!state.rosterRoom) return Promise.reject(new Error("请先以教师身份进入课程"));
    return fetch(ROSTER_URL + "?t=" + Date.now(), {cache:"no-store"})
      .then(function(r){ if(!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
      .then(function(data){
        var parsed = parseRosterText(JSON.stringify(data));
        var v = validateRoster(parsed, guessMapping(parsed), []);
        if(!v.stats.ok) throw new Error("仓库名单没有有效记录（" + skipSummary(v.stats) + "）");
        state.roster.学生 = v.rows.map(function(s, i){
          return {
            序号: i + 1,
            学号: s.学号,
            姓名: s.姓名,
            专业: s.专业,
            状态: s.状态,
            备注: s.备注
          };
        });
        state.roster.更新时间 = (data && data.更新时间) || new Date().toLocaleString("zh-CN");
        saveLocal();
        scheduleRosterPublish();
        refreshRosterRows();
        if(!silent){
          var msg = "已从仓库载入 " + v.stats.ok + " 人" + (v.stats.skipped ? ("（跳过 " + v.stats.skipped + " 行：" + skipSummary(v.stats) + "）") : "");
          toast(msg, v.stats.skipped ? "warn" : undefined);
        }
        return v.stats.ok;
      })
      .catch(function(e){
        if(!silent) toast("读取仓库名单失败：" + e.message, "warn");
        throw e;
      });
  }

  /* ---------------- 上传到线上仓库（GitHub Contents API） ---------------- */
  function toBase64(str){
    if(window.TextEncoder){
      var bytes = new TextEncoder().encode(str), bin = "";
      for(var i = 0; i < bytes.length; i += 0x8000){
        bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
      }
      return btoa(bin);
    }
    return btoa(unescape(encodeURIComponent(str)));
  }
  function ghHeaders(token){
    return {
      "Authorization": "Bearer " + token,
      "Accept": "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "Content-Type": "application/json"
    };
  }
  function ghPath(p){
    return (p || REPO_FILE).split("/").map(encodeURIComponent).join("/");
  }
  function fromBase64(b64){
    var bin = atob(String(b64 || "").replace(/\s+/g, ""));
    if(typeof TextDecoder === "function"){
      var bytes = new Uint8Array(bin.length);
      for(var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return new TextDecoder("utf-8").decode(bytes);
    }
    return decodeURIComponent(escape(bin));
  }
  function getOnlineFile(token, p){
    return fetch(GH_API + "/contents/" + ghPath(p) + "?ref=" + GH_BRANCH, {headers:ghHeaders(token)})
      .then(function(r){
        if(r.status === 200){
          return r.json().then(function(j){
            var text = null;
            if(j && typeof j.content === "string" && j.encoding === "base64"){
              try { text = fromBase64(j.content); } catch(e){ text = null; }
            }
            return {sha: (j && j.sha) || null, content: text};
          });
        }
        if(r.status === 404) return {sha: null, content: null};
        if(r.status === 401) throw new Error("令牌无效或已过期");
        if(r.status === 403) throw new Error("没有访问权限或请求过于频繁");
        throw new Error("HTTP " + r.status);
      });
  }
  function getOnlineSha(token, p){
    return getOnlineFile(token, p).then(function(info){ return info.sha || null; });
  }
  function putOnline(token, text, sha, p, message){
    var payload = {message: message || "ClassFlow: 更新选课名单", content:toBase64(text), branch:GH_BRANCH};
    if(sha) payload.sha = sha;
    return fetch(GH_API + "/contents/" + ghPath(p), {
      method:"PUT", headers:ghHeaders(token), body:JSON.stringify(payload)
    }).then(function(r){
      return r.json().then(function(j){
        var failed = (typeof r.status === "number") ? (r.status >= 400) : !r.ok;
        if(failed){
          var err = new Error((j && j.message) || ("HTTP " + (r.status || "")));
          if(typeof r.status === "number") err.status = r.status;
          throw err;
        }
        return j;
      });
    });
  }
  function isConflictError(err){
    return !!(err && (err.status === 409 || /\b409\b|does not match/i.test(String(err.message || ""))));
  }
  function uploadArchiveFile(token, file, base, deps){
    var getFile = (deps && deps.getFile) || getOnlineFile;
    var putFile = (deps && deps.putFile) || putOnline;
    var msg = "ClassFlow 归档: " + base;
    return getFile(token, file.path).then(function(info){
      if(info && info.content !== null && info.content === file.text){
        return {status:"skipped", retried:false};
      }
      return putFile(token, file.text, info ? info.sha : null, file.path, msg).then(function(){
        return {status:"uploaded", retried:false};
      }).catch(function(err){
        if(!isConflictError(err)) throw err;
        // 遇到 GitHub 409 sha 冲突时重拉最新状态重试 1 次；若远端内容已一致则跳过
        return getFile(token, file.path).then(function(latest){
          if(latest && latest.content !== null && latest.content === file.text){
            return {status:"skipped", retried:true};
          }
          return putFile(token, file.text, latest ? latest.sha : null, file.path, msg).then(function(){
            return {status:"uploaded", retried:true};
          });
        });
      });
    });
  }
  function getToken(){
    if(state.githubToken) return state.githubToken;
    try { return sessionStorage.getItem(skey(GH_TOKEN_KEY)) || ""; } catch(e){ return ""; }
  }
  function openUploadModal(){
    var token = getToken();
    var body =
      '<p class="cf-sub">将当前名单直接提交到线上仓库 <code>' + GH_REPO + '</code> → <code>' + REPO_FILE + '</code>（<code>' + GH_BRANCH + '</code> 分支）。</p>' +
      '<label class="cf-field"><span>GitHub Personal Access Token</span>' +
        '<input type="password" id="cfToken" autocomplete="off" spellcheck="false" placeholder="ghp_… 或 github_pat_…" value="' + esc(token) + '">' +
      '</label>' +
      '<label class="cf-check"><input type="checkbox" id="cfRememberToken"' + (token ? " checked" : "") + '> 本次会话记住令牌（只存于浏览器会话，不写入本地文件）</label>' +
      '<p class="cf-sub">令牌需对该仓库有 Contents 写权限：经典 token 勾选 <code>repo</code>；fine-grained token 授予该仓库 <code>Contents: write</code>。' +
        '<a href="https://github.com/settings/tokens/new?scopes=repo&description=ISAD%20ClassFlow" target="_blank" rel="noopener noreferrer">创建令牌 →</a></p>' +
      '<p class="cf-sub" id="cfUploadStatus">令牌只用于调用 GitHub API，不会随名单内容上传。</p>';
    var foot =
      '<button type="button" class="cf-btn ghost" data-cf-modal="close">取消</button>' +
      '<button type="button" class="cf-btn" data-cf-modal="doUpload">上传并提交</button>';
    openModal("上传到线上仓库", body, foot);
  }
  function performUpload(){
    var input = byId("cfToken");
    var token = input ? input.value.trim() : "";
    if(!token){ toast("请输入 GitHub 令牌", "warn"); return; }
    state.githubToken = token;
    try {
      if(byId("cfRememberToken").checked) sessionStorage.setItem(skey(GH_TOKEN_KEY), token);
      else sessionStorage.removeItem(skey(GH_TOKEN_KEY));
    } catch(e){}
    var status = byId("cfUploadStatus");
    var btn = document.querySelector('#cfModal [data-cf-modal="doUpload"]');
    if(btn){ btn.disabled = true; btn.textContent = "上传中…"; }
    status.textContent = "正在检查线上文件…";
    var text = rosterJson();
    getOnlineSha(token).then(function(sha){
      status.textContent = "正在提交到 GitHub…";
      return putOnline(token, text, sha);
    }).then(function(res){
      var url = res.html_url || ("https://github.com/" + GH_REPO + "/blob/" + GH_BRANCH + "/" + ghPath());
      status.innerHTML = '✓ 已上传并提交 · <a href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">查看线上文件 →</a>';
      status.className = "cf-sub cf-ok-inline";
      toast("已上传到线上仓库");
    }).catch(function(e){
      if(btn){ btn.disabled = false; btn.textContent = "上传并提交"; }
      var msg = (e && e.message) || "未知错误";
      if(msg.indexOf("fetch") > -1 || msg.indexOf("Failed") > -1) msg = "网络请求失败，请检查网络后重试";
      status.textContent = "上传失败：" + msg;
      status.className = "cf-sub";
      toast("上传失败：" + msg, "warn");
    });
  }

  /* ---------------- 悬浮条 ---------------- */
  function initDock(){
    if(byId("cfDock")) return;
    var dock = document.createElement("aside");
    dock.id = "cfDock";
    dock.className = "cf-dock";
    dock.setAttribute("aria-label", "ClassFlow 课堂工具");
    dock.innerHTML =
      '<div class="cf-tools" id="cfTools" hidden>' +
        '<button type="button" class="cf-tool" data-cf="roster"><span class="cf-ico">名</span><span>名单</span></button>' +
        '<button type="button" class="cf-tool" data-cf="live"><span class="cf-ico">互</span><span>互动</span></button>' +
        '<button type="button" class="cf-tool" data-cf="danmaku" aria-pressed="false"><span class="cf-ico">弹</span><span>弹幕</span></button>' +
        '<button type="button" class="cf-tool" data-cf="practice"><span class="cf-ico">练</span><span>练习</span></button>' +
        '<button type="button" class="cf-tool" data-cf="export" title="上传到线上仓库（GitHub）"><span class="cf-ico">云</span><span>上传</span></button>' +
      '</div>' +
      '<button type="button" class="cf-toggle" id="cfToggle" aria-expanded="false" aria-controls="cfTools" aria-label="展开 ClassFlow 课堂工具">' +
        '<span class="cf-mark">CF</span><span class="cf-name">ClassFlow</span><span class="cf-arrow" aria-hidden="true">›</span>' +
      '</button>';
    document.body.appendChild(dock);

    byId("cfToggle").addEventListener("click", function(){
      var tools = byId("cfTools");
      var open = tools.hidden;
      tools.hidden = !open;
      dock.classList.toggle("open", open);
      this.setAttribute("aria-expanded", String(open));
      this.setAttribute("aria-label", (open ? "收起" : "展开") + " ClassFlow 课堂工具");
    });

    dock.addEventListener("click", function(e){
      var btn = e.target.closest ? e.target.closest(".cf-tool") : null;
      if(!btn) return;
      var action = btn.getAttribute("data-cf");
      if(action === "roster") openRosterManage();
      else if(action === "live") openLiveEntry();
      else if(action === "danmaku") toggleDanmaku(btn);
      else if(action === "practice") openPractice();
      else if(action === "export"){ if(rosterGate()) openUploadModal(); }
    });
  }

  /* ---------------- 弹窗 ---------------- */
  function ensureModal(){
    if(state.modal) return state.modal;
    var m = document.createElement("div");
    m.className = "cf-modal";
    m.id = "cfModal";
    m.hidden = true;
    m.setAttribute("role", "dialog");
    m.setAttribute("aria-modal", "true");
    m.setAttribute("aria-labelledby", "cfModalTitle");
    m.innerHTML =
      '<div class="cf-modal-card">' +
        '<header class="cf-modal-head"><h3 class="cf-modal-title" id="cfModalTitle"></h3>' +
        '<button type="button" class="cf-modal-close" data-cf-modal="close" aria-label="关闭弹窗">×</button></header>' +
        '<div class="cf-modal-body"></div><footer class="cf-modal-foot"></footer>' +
      '</div>';
    document.body.appendChild(m);
    state.modal = m;
    m.addEventListener("click", function(e){
      if(e.target === m) closeModal();
    });
    m.querySelector(".cf-modal-close").addEventListener("click", closeModal);
    document.addEventListener("keydown", function(e){
      if(!state.modal || state.modal.hidden) return;
      if(e.key === "Escape"){ closeModal(); return; }
      if(e.key !== "Tab") return;
      var f = state.modal.querySelectorAll('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href]');
      if(!f.length) return;
      var first = f[0], last = f[f.length - 1];
      if(e.shiftKey && document.activeElement === first){ e.preventDefault(); last.focus(); }
      else if(!e.shiftKey && document.activeElement === last){ e.preventDefault(); first.focus(); }
    });
    return m;
  }
  function wireFoot(attachBody){
    var foot = state.modal.querySelector(".cf-modal-foot");
    function handle(e){
      var b = e.target.closest ? e.target.closest("[data-cf-modal]") : null;
      if(!b) return;
      var a = b.getAttribute("data-cf-modal");
      if(a === "close") closeModal();
      else if(a === "liveEnter") enterLive();
      else if(a === "liveSwitch"){
        var sw = liveIdentity();
        if(sw && sw.role === "teacher"){
          if(!confirm("切换身份将退出当前课程并删除该课程（含名单与云端数据），确定继续吗？")) return;
          deleteCurrentCourse(sw, "切换身份退出", "");
          return;
        }
        cloud().clearIdentity(); unlockIdentity(); stopLiveSync(); closeModal(); openLiveEntry();
      }
      else if(a === "livePublish"){
        var stem = byId("cfQStem"), opts = byId("cfQOpts"), ans = byId("cfQAnswer"), durEl = byId("cfQDur");
        if(!stem || !stem.value.trim()){ toast("请输入题干", "warn"); return; }
        var list = opts.value.split(/\r?\n/).map(function(x){ return x.trim(); }).filter(Boolean);
        if(list.length < 2){ toast("至少填写两个选项", "warn"); return; }
        if(list.length > 4){ toast("最多填写 4 个选项（A/B/C/D）", "warn"); return; }
        var ai = parseInt(ans.value, 10);
        if(!(ai >= 0 && ai < list.length)){ toast("正确答案需在已填写的选项范围内", "warn"); return; }
        var dur = parseInt(durEl ? durEl.value : "", 10);
        if(!(dur >= 5 && dur <= 3600)){ toast("请设置限时（5–3600 秒）", "warn"); return; }
        cloud().publishQuestion({stem:stem.value, options:list, answer_index:ai, duration:dur}).then(function(rows){
          var row = rows && rows[0];
          var id = liveIdentity();
          if(row && row.id != null) rememberAnswer(id ? id.room : cloud().config.defaultRoom, row.id, ai);
          toast("题目已发布给学生端（限时 " + dur + " 秒）"); stem.value = ""; opts.value = ""; refreshTeacherList();
        }).catch(function(err){ toast(err.message, "warn"); });
      }
      else if(a === "signinPublish") publishSignin();
      else if(a === "signinAck") ackSignin();
      else if(a === "latePublish") publishLateCheck();
      else if(a === "lateAck") ackLateCheck();
      else if(a === "endCourse") endCourse();
      else if(a === "downloadAttendance") downloadAttendance();
      else if(a === "viewLastAttendance") showLastAttendance();
      else if(a === "termSummary") openTermSummaryFromModal();
      else if(a === "rosterManage"){ openRosterManage(); }
      else if(a === "refreshCourses"){ refreshCatalog().then(function(list){ renderCourseSelects(); toast(list.length ? ("已刷新课程列表（" + list.length + " 门）") : "暂无已创建课程"); }); }
      else if(a === "liveSend") sendLive();
      else if(a === "archiveCollect"){ openArchive(); }
      else if(a === "archiveCancel"){ closeModal(); }
      else if(a === "archiveUpload"){ performArchiveUpload(); }
      else if(a === "liveRetry"){ hideSyncBanner(); startLiveSync(); toast("正在重试同步…"); }
      else if(a === "liveBack") openTeacherPanel(liveIdentity());
      else if(a === "exitToEntry"){ closeModal(); openLiveEntry("teacher"); }
      else if(a === "save") openUploadModal();
      else if(a === "doUpload") performUpload();
      else if(a === "localSave") saveToRepo();
      else if(a === "download"){ downloadJson(rosterJson()); toast("已下载 选课名单.json"); }
      else if(a === "roster"){ if(rosterGate()) openRoster(); }
      else if(a === "import"){ if(rosterGate()) openImport(); }
      else if(a === "reload"){ if(!state.rosterRoom){ toast("请先以教师身份进入课程", "warn"); return; } loadFromRepo(false).catch(function(){}); }
      else if(a === "rebind") saveToRepo(true);  /* 本地目录备用路径 */
      else if(a === "clear"){
        if(confirm("确定清空本机名单吗？仓库中的 JSON 文件不会被删除。")){
          state.roster.学生 = [];
          state.roster.更新时间 = "";
          saveLocal();
          scheduleRosterPublish();
          closeModal();
          toast("名单已清空");
        }
      }
    }
    foot.onclick = handle;
    if(attachBody !== false){
      var mb = state.modal.querySelector(".cf-modal-body");
      if(mb) mb.addEventListener("click", handle);
    }
  }
  function openModal(title, bodyHtml, footHtml){
    stopCatalogPoll();
    var m = ensureModal();
    if(m.hidden) state.lastFocus = document.activeElement;
    m.querySelector(".cf-modal-title").textContent = title;
    var oldBody = m.querySelector(".cf-modal-body");
    var freshBody = oldBody.cloneNode(false);
    oldBody.parentNode.replaceChild(freshBody, oldBody);
    freshBody.innerHTML = bodyHtml;
    m.querySelector(".cf-modal-foot").innerHTML = footHtml || "";
    m.hidden = false;
    document.body.classList.add("cf-lock");
    wireFoot();
    var f = m.querySelector(".cf-modal-body button, .cf-modal-body input, .cf-modal-body textarea, .cf-modal-body select");
    if(f) f.focus();
    return m;
  }
  function closeModal(){
    if(!state.modal || state.modal.hidden) return;
    state.archiveSeq = (state.archiveSeq || 0) + 1;
    stopCatalogPoll();
    stopLiveTick();
    state.modal.hidden = true;
    document.body.classList.remove("cf-lock");
    if(state.lastFocus && typeof state.lastFocus.focus === "function") state.lastFocus.focus();
    state.lastFocus = null;
  }

  /* ---------------- 导入名单（仅教师，按课程分存） ---------------- */
  function rosterGate(){
    var id = liveIdentity();
    if(id && id.role === "student"){ toast("学生不能导入或修改名单，请由教师操作", "warn"); return null; }
    if(!id || id.role !== "teacher"){ toast("请先以教师身份进入课程（互动 → 教师），再导入/查看名单", "warn"); openLiveEntry("teacher"); return null; }
    if(state.rosterRoom !== id.room) bindRoster(id.room, id.courseName);
    return id;
  }
  function openRosterManage(){
    var id = rosterGate(); if(!id) return;
    hasRoster() ? openRoster() : openImport();
  }
  function openImport(){
    if(!state.rosterRoom){ toast("请先以教师身份进入课程", "warn"); return; }
    var body =
      '<p class="cf-sub">当前课程：' + courseHeaderHtml(liveIdentity()) + '。学号与姓名为必填（学号 8–12 位数字且不可重复，<b>不使用占位学号</b>）；导入时状态只能预设「正常 / 请假」（缺勤在课程结束生成考勤名单时按未签到计算）。</p>' +
      '<p class="cf-sub">支持 Excel 复制粘贴（制表符分隔）、<b>.xls / .xlsx</b> 工作簿、CSV / TSV / TXT / JSON 文件；首行可以是表头。导入后生成 <code>选课名单.json</code>。</p>' +
      '<label class="cf-field"><span>粘贴名单</span><textarea id="cfInput" rows="8" spellcheck="false" placeholder="序号,学号,姓名,专业&#10;1,2503408001,张三,信息资源管理&#10;2,2503408002,李四,图书馆学"></textarea></label>' +
      '<label class="cf-field"><span>或选择文件（.xls / .xlsx / .csv / .tsv / .txt / .json）</span><input type="file" id="cfFile" accept=".xls,.xlsx,.csv,.tsv,.txt,.json,text/csv,application/json,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"></label>' +
      '<p class="cf-sub" id="cfRepoState"></p>' +
      '<div id="cfPreview" class="cf-preview" hidden></div>';
    var foot =
      '<label class="cf-check"><input type="radio" name="cfMode" value="replace" checked> 替换现有名单</label>' +
      '<label class="cf-check"><input type="radio" name="cfMode" value="append"' + (hasRoster() ? "" : " disabled") + '> 追加到现有名单</label>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="close">取消</button>' +
      '<button type="button" class="cf-btn" id="cfParse">解析并预览</button>';
    var m = openModal("导入选课名单", body, foot);
    updateRepoState();

    byId("cfFile").addEventListener("change", function(e){
      var file = e.target.files && e.target.files[0];
      if(!file) return;
      var name = file.name.toLowerCase();
      var reader = new FileReader();
      if(/\.(xls|xlsx)$/.test(name)){
        reader.onload = function(){
          loadXlsxLib().then(function(XLSX){
            var wb = XLSX.read(new Uint8Array(reader.result), {type:"array"});
            var sheet = wb.SheetNames[0];
            if(!sheet) throw new Error("工作簿中没有工作表");
            var csv = XLSX.utils.sheet_to_csv(wb.Sheets[sheet], {blankrows:false});
            byId("cfInput").value = csv;
            toast("已读取工作表“" + sheet + "”，请点击“解析并预览”");
          }).catch(function(err){
            toast("Excel 读取失败：" + err.message + "；可另存为 CSV 后导入", "warn");
          });
        };
        reader.onerror = function(){ toast("文件读取失败", "warn"); };
        reader.readAsArrayBuffer(file);
        return;
      }
      reader.onload = function(){ byId("cfInput").value = String(reader.result || ""); toast("文件已读入，请点击“解析并预览”"); };
      reader.onerror = function(){ toast("文件读取失败", "warn"); };
      reader.readAsText(file, "UTF-8");
    });
    byId("cfParse").addEventListener("click", function(){
      var text = byId("cfInput").value;
      if(!text.trim()){ toast("请先粘贴名单或选择文件", "warn"); return; }
      var parsed;
      try { parsed = parseRosterText(text); }
      catch(err){ toast(err.message, "warn"); return; }
      if(!parsed.rows.length){ toast("没有读到数据行", "warn"); return; }
      renderPreview(parsed);
    });
  }
  function mappingInfo(box){
    var mapping = {}, dups = [];
    Array.prototype.forEach.call(box.querySelectorAll("select[data-col]"), function(s){
      if(!s.value) return;
      if(mapping[s.value] !== undefined && dups.indexOf(s.value) < 0) dups.push(s.value);
      mapping[s.value] = parseInt(s.getAttribute("data-col"), 10);
    });
    return {mapping: mapping, duplicates: dups};
  }
  function currentMapping(box){ return mappingInfo(box).mapping; }
  function renderValidation(parsed, box){
    var info = mappingInfo(box);
    var v = validateRoster(parsed, info.mapping, []);
    var head = byId("cfPreviewHead");
    if(head){
      head.innerHTML = (info.duplicates.length ? ('<b>⚠ 列映射冲突：' + esc(info.duplicates.join("、")) + " 被重复选择 · </b>") : "") +
        "识别到 " + parsed.rows.length + " 行 · 可导入 <b>" + v.stats.ok + "</b> 行 / 跳过 <b>" +
        v.stats.skipped + "</b> 行" +
        (v.stats.skipped ? "（" + skipSummary(v.stats) + "）" : "") +
        " · 预览前 8 行；追加模式会再与现有名单去重";
    }
    Array.prototype.forEach.call(box.querySelectorAll("tbody tr[data-row]"), function(tr){
      var i = parseInt(tr.getAttribute("data-row"), 10);
      var err = false, warn = false;
      v.issues.forEach(function(x){
        if(x.row !== i) return;
        if(x.severity === "error") err = true; else warn = true;
      });
      tr.className = err ? "cf-row-err" : (warn ? "cf-row-warn" : "");
    });
    var issueBox = byId("cfIssues");
    if(issueBox){
      var shown = v.issues.slice(0, 12);
      issueBox.innerHTML = shown.map(function(x){
        return '<div class="cf-issue ' + x.severity + '">' + esc(x.message) + "</div>";
      }).join("") + (v.issues.length > 12 ? '<div class="cf-issue">…还有 ' + (v.issues.length - 12) + " 条" + "</div>" : "");
    }
    return v;
  }
  function renderPreview(parsed){
    var box = byId("cfPreview");
    if(!box) return;
    var guess = guessMapping(parsed);
    var keys = ["序号", "学号", "姓名", "专业", "状态", "备注"];
    var selects = parsed.header.map(function(h, i){
      return '<select data-col="' + i + '" aria-label="第' + (i + 1) + '列映射">' +
        '<option value="">不使用</option>' +
        keys.map(function(k){ return '<option value="' + k + '"' + (guess[k] === i ? " selected" : "") + '>' + k + "</option>"; }).join("") +
        "</select>";
    }).join("");
    var head = "<tr>" + selects + "</tr><tr>" + parsed.header.map(function(h){ return "<th>" + esc(h) + "</th>"; }).join("") + "</tr>";
    var body = parsed.rows.slice(0, 8).map(function(row, i){
      return '<tr data-row="' + i + '">' + row.map(function(c){ return "<td>" + esc(c) + "</td>"; }).join("") + "</tr>";
    }).join("");
    box.innerHTML =
      '<div class="cf-preview-head" id="cfPreviewHead"></div>' +
      '<div class="cf-table-scroll"><table class="cf-table cf-preview-table"><thead>' + head + "</thead><tbody>" + body + "</tbody></table></div>" +
      '<div class="cf-issues" id="cfIssues"></div>' +
      '<button type="button" class="cf-btn" id="cfConfirm">确认导入</button>';
    box.hidden = false;
    byId("cfConfirm").onclick = function(){ confirmImport(parsed); };
    box.onchange = function(e){
      if(e.target && e.target.matches && e.target.matches("select[data-col]")) renderValidation(parsed, box);
    };
    renderValidation(parsed, box);
    box.scrollIntoView({behavior:"smooth", block:"nearest"});
  }
  function confirmImport(parsed){
    var box = byId("cfPreview");
    var info = box ? mappingInfo(box) : {mapping: guessMapping(parsed), duplicates: []};
    if(info.duplicates.length){
      toast("列映射存在重复（" + info.duplicates.join("、") + "），请调整后再导入", "warn"); return;
    }
    var mapping = info.mapping;
    if(mapping.学号 === undefined || mapping.姓名 === undefined){
      toast("请分别指定“学号”和“姓名”列（两者均为必填）", "warn"); return;
    }
    var mode = "replace";
    var checked = document.querySelector('input[name="cfMode"]:checked');
    if(checked) mode = checked.value;
    if(mode === "append" && !hasRoster()) mode = "replace";

    var existing = mode === "append" ? state.roster.学生.slice() : [];
    var v = validateRoster(parsed, mapping, existing);
    if(!v.stats.ok){
      toast("没有可导入的有效行：" + skipSummary(v.stats), "warn"); return;
    }
    var list = existing.concat(v.rows);
    list.forEach(function(s, i){ s.序号 = i + 1; });
    state.roster.学生 = list;
    state.roster.更新时间 = new Date().toLocaleString("zh-CN");
    saveLocal();
    scheduleRosterPublish();
    var json = rosterJson();
    downloadJson(json);
    showImportSuccess(v, json);
  }
  function showImportSuccess(v, json){
    var m = state.modal;
    var warns = [];
    if(v.stats.missingMajor) warns.push(v.stats.missingMajor + " 行专业为空，已填「未填写」");
    if(v.stats.statusAdjusted) warns.push(v.stats.statusAdjusted + " 行状态不能在导入时预设，已按「正常」处理");
    var issueList = v.issues.slice(0, 12).map(function(x){
      return '<div class="cf-issue ' + x.severity + '">' + esc(x.message) + "</div>";
    }).join("") + (v.issues.length > 12 ? '<div class="cf-issue">…还有 ' + (v.issues.length - 12) + " 条</div>" : "");
    m.querySelector(".cf-modal-title").textContent = "导入完成";
    m.querySelector(".cf-modal-body").innerHTML =
      '<div class="cf-ok"><b>✓ 成功导入 ' + v.stats.ok + " 行 / 跳过 " + v.stats.skipped + " 行</b>" +
      (v.stats.skipped ? "<p>跳过原因：" + esc(skipSummary(v.stats)) + "</p>" : "") +
      "<p>已生成 <code>选课名单.json</code>，包含序号、学号、姓名、专业（另含状态、备注），并自动下载了一份。</p>" +
      (warns.length ? "<p>提示：" + esc(warns.join("；")) + "</p>" : "") +
      (issueList ? '<div class="cf-issues">' + issueList + "</div>" : "") +
      '<p class="cf-sub">点击下方「上传到线上仓库」，用有写权限的 GitHub 令牌即可把 <code>选课名单.json</code> 直接提交到线上仓库；也可写入本地目录或下载后手动提交。</p></div>' +
      '<pre class="cf-json-preview">' + esc(json.slice(0, 1200)) + (json.length > 1200 ? "\n…" : "") + "</pre>";
    m.querySelector(".cf-modal-foot").innerHTML =
      '<button type="button" class="cf-btn" data-cf-modal="save">上传到线上仓库</button>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="localSave">写入本地目录</button>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="download">重新下载 JSON</button>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="roster">查看全班名单</button>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="close">关闭</button>';
    wireFoot(false);
  }

  /* ---------------- 全班名单与考勤状态 ---------------- */
  function statsHtml(){
    var c = {全部:state.roster.学生.length};
    STATUS.forEach(function(s){ c[s] = 0; });
    state.roster.学生.forEach(function(s){
      var k = STATUS.indexOf(s.状态) > -1 ? s.状态 : "正常";
      c[k]++;
    });
    var keys = ["全部"].concat(STATUS);
    return '<div class="cf-stats">' + keys.map(function(k){
      return '<span class="cf-stat">' + k + " <b>" + c[k] + "</b></span>";
    }).join("") + "</div>";
  }
  function rowsHtml(){
    var kw = state.rosterView.keyword.toLowerCase();
    var filter = state.rosterView.filter;
    var rows = [];
    state.roster.学生.forEach(function(s, i){
      if(filter !== "全部" && (STATUS.indexOf(s.状态) > -1 ? s.状态 : "正常") !== filter) return;
      var hay = [s.序号, s.学号, s.姓名, s.专业, s.备注].join(" ").toLowerCase();
      if(kw && hay.indexOf(kw) < 0) return;
      rows.push({i:i, s:s});
    });
    if(!rows.length) return '<tr><td colspan="6" class="cf-empty">没有符合条件的学生</td></tr>';
    return rows.map(function(r){
      var s = r.s, st = STATUS.indexOf(s.状态) > -1 ? s.状态 : "正常";
      return "<tr>" +
        "<td>" + esc(s.序号) + "</td>" +
        "<td>" + esc(s.学号) + "</td>" +
        "<td><b>" + esc(s.姓名) + "</b></td>" +
        "<td>" + esc(s.专业) + "</td>" +
        '<td><select class="cf-status cf-s-' + STATUS_CODE[st] + '" data-status="' + r.i + '" aria-label="' + esc(s.姓名) + '的考勤状态">' +
          STATUS.map(function(k){ return '<option value="' + k + '"' + (k === st ? " selected" : "") + ">" + k + "</option>"; }).join("") +
        "</select></td>" +
        '<td><input class="cf-remark" data-remark="' + r.i + '" value="' + esc(s.备注) + '" placeholder="备注" aria-label="' + esc(s.姓名) + '的备注"></td>' +
      "</tr>";
    }).join("");
  }
  function refreshRosterRows(){
    var m = state.modal;
    if(!m || m.hidden) return;
    var body = m.querySelector(".cf-modal-body");
    var tbody = byId("cfRosterRows");
    if(!body || !tbody) return;
    tbody.innerHTML = rowsHtml();
    var stats = byId("cfStats");
    if(stats) stats.innerHTML = statsHtml();
    Array.prototype.forEach.call(body.querySelectorAll(".cf-chip"), function(chip){
      chip.classList.toggle("on", chip.getAttribute("data-filter") === state.rosterView.filter);
    });
  }
  function openRoster(){
    state.rosterView = {filter:"全部", keyword:""};
    var body =
      '<div id="cfStats">' + statsHtml() + "</div>" +
      '<div class="cf-toolbar"><input id="cfSearch" class="cf-search" type="search" placeholder="搜索学号 / 姓名 / 专业" aria-label="搜索名单">' +
      '<div class="cf-chips">' + ["全部"].concat(STATUS).map(function(k){
        return '<button type="button" class="cf-chip' + (k === "全部" ? " on" : "") + '" data-filter="' + k + '">' + k + "</button>";
      }).join("") + "</div></div>" +
      '<div class="cf-table-scroll"><table class="cf-table"><thead><tr>' +
        "<th>序号</th><th>学号</th><th>姓名</th><th>专业</th><th>状态</th><th>备注</th>" +
      "</tr></thead><tbody id=\"cfRosterRows\">" + rowsHtml() + "</tbody></table></div>" +
      '<p class="cf-sub" id="cfRepoState"></p>' +
      '<p class="cf-sub">状态与备注保存在本机浏览器；上传到线上仓库后全班可见。更新时间：' + esc(state.roster.更新时间 || "—") + "</p>";
    var foot =
      '<button type="button" class="cf-btn" data-cf-modal="save">上传到线上仓库</button>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="localSave">写入本地目录</button>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="download">下载 JSON</button>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="rebind">换本地目录</button>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="reload">从仓库载入</button>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="import">重新导入</button>' +
      '<button type="button" class="cf-btn danger" data-cf-modal="clear">清空名单</button>';
    var m = openModal("全班名单 · 考勤标记", body, foot);
    updateRepoState();
    var mb = m.querySelector(".cf-modal-body");
    mb.addEventListener("input", function(e){
      if(e.target.id === "cfSearch"){
        state.rosterView.keyword = e.target.value.trim();
        refreshRosterRows();
      }
      if(e.target.matches && e.target.matches("[data-remark]")){
        var i = parseInt(e.target.getAttribute("data-remark"), 10);
        if(state.roster.学生[i]){
          state.roster.学生[i].备注 = e.target.value;
          state.roster.更新时间 = new Date().toLocaleString("zh-CN");
          saveLocal();
          scheduleRosterPublish();
        }
      }
    });
    mb.addEventListener("change", function(e){
      if(!e.target.matches || !e.target.matches("[data-status]")) return;
      var i = parseInt(e.target.getAttribute("data-status"), 10);
      var s = state.roster.学生[i];
      if(!s) return;
      s.状态 = e.target.value;
      s.备注 = s.备注 || "";
      state.roster.更新时间 = new Date().toLocaleString("zh-CN");
      saveLocal();
      scheduleRosterPublish();
      e.target.className = "cf-status cf-s-" + (STATUS_CODE[s.状态] || "other");
      refreshRosterRows();
      toast(s.姓名 + " 已标记为“" + s.状态 + "”");
    });
    mb.addEventListener("click", function(e){
      var chip = e.target.closest ? e.target.closest("[data-filter]") : null;
      if(!chip) return;
      state.rosterView.filter = chip.getAttribute("data-filter");
      refreshRosterRows();
    });
  }

  /* ---------------- 云端师生互动 ---------------- */
  function hasCloud(){ return !!cloud(); }
  function liveIdentity(){ return hasCloud() ? cloud().getIdentity() : null; }

  /* ---------------- 身份锁定（学生进入后不可切换） ---------------- */
  function readStudentLock(){
    try {
      var raw = sessionStorage.getItem(skey(LOCK_KEY));
      var obj = raw ? JSON.parse(raw) : null;
      return obj && obj.room && obj.sid ? obj : null;
    } catch(e){ return null; }
  }
  /* 控制消息归属当前这次建课：同课程号删除后重建时，旧会话的 ended/signin 不再影响新会话 */
  function ctrlMatchesCourse(p, id){
    return !id || !id.courseCreatedAt || (p && p.courseCreatedAt === id.courseCreatedAt);
  }
  function writeStudentLock(lock){
    try { sessionStorage.setItem(skey(LOCK_KEY), JSON.stringify(lock)); } catch(e){}
  }
  function unlockIdentity(){
    try { sessionStorage.removeItem(skey(LOCK_KEY)); } catch(e){}
  }

  /* ---------------- 课程目录（学期 / 课程号 / 课程名称 / 教师姓名） ---------------- */
  function courseTerm(c){ return trim((c && (c.term || c.grade)) || ""); }
  function stopCatalogPoll(){
    if(state.live.catalogTimer){ clearInterval(state.live.catalogTimer); state.live.catalogTimer = null; }
  }
  function refreshCatalog(){
    if(!hasCloud() || typeof cloud().fetchCourses !== "function") return Promise.resolve([]);
    return cloud().fetchCourses().then(function(list){
      list = list || [];
      var key = JSON.stringify(list);
      if(key !== state.live.coursesKey){
        state.live.coursesKey = key;
        state.live.courses = list;
        renderCourseSelects();
      }
      return list;
    }).catch(function(){ return state.live.courses || []; });
  }
  function activeCourses(){
    return (state.live.courses || []).filter(function(c){ return !c.ended; });
  }
  function renderCourseSelects(){
    var termSel = byId("cfSTerm"), courseSel = byId("cfSCourse");
    if(!termSel || !courseSel) return;
    var courses = activeCourses();
    var terms = [], seen = {};
    courses.forEach(function(c){ var tm = courseTerm(c); if(tm && !seen[tm]){ seen[tm] = true; terms.push(tm); } });
    var prevTerm = termSel.value;
    termSel.innerHTML = terms.length ? terms.map(function(tm){
      return '<option value="' + esc(tm) + '">' + esc(tm) + '</option>';
    }).join("") : '<option value="">暂无学期</option>';
    if(prevTerm && seen[prevTerm]) termSel.value = prevTerm;
    renderCoursesForTerm();
    renderTeacherCourseList();
  }
  /* 教师入口的已有课程管理：可删除不再使用的课程（写入 courseDeleted 并隐藏，学生端不再显示） */
  function renderTeacherCourseList(){
    var box = byId("cfTCourseList");
    if(!box) return;
    var courses = activeCourses();
    box.innerHTML = courses.length ? courses.map(function(c){
      return '<div class="cf-dm-row"><span class="cf-dm-nick">' + esc(c.name) + "</span>" +
        '<span class="cf-dm-text">' + esc(courseTerm(c) + " · 课程号 " + c.course + " · 教师 " + c.teacher) + "</span>" +
        '<button type="button" class="cf-dm-hide" data-del-course="' + esc(c.id) + '">删除</button></div>';
    }).join("") : '<div class="cf-empty">暂无课程（学生端初始为空，教师创建课程后学生才可选择）</div>';
  }
  function deleteCourseFromEntry(cid){
    var c = (state.live.courses || []).filter(function(x){ return x.id === cid; })[0];
    if(!c) return;
    var codeEl = byId("cfTeacherCode");
    var code = codeEl ? codeEl.value : "";
    if(!hasCloud() || !cloud().checkTeacherCode(code)){
      toast("请先在上方输入正确的教师口令后再删除课程", "warn");
      if(codeEl && typeof codeEl.focus === "function") codeEl.focus();
      return;
    }
    var tm = courseTerm(c);
    if(!confirm("确定删除课程「" + c.name + "」（" + tm + " · 课程号 " + c.course + "）吗？删除后学生端将不再显示该课程（已结算的学期统计会保留）。")) return;
    cancelPurgeTimer(cid);
    var p = (typeof cloud().deleteCourse === "function")
      ? cloud().deleteCourse({term:tm, grade:tm, course:c.course, teacher:c.teacher}, code)
      : Promise.resolve();
    p.then(function(){
      var jobs = [];
      if(typeof cloud().purgeCatalogCourse === "function") jobs.push(cloud().purgeCatalogCourse(cid, code).catch(function(){}));
      if(typeof cloud().purgeRoom === "function") jobs.push(cloud().purgeRoom(cid, ["cf_answers", "cf_questions"], code).catch(function(){}));
      return Promise.all(jobs);
    }).then(function(){
      state.live.courses = (state.live.courses || []).filter(function(x){ return x.id !== cid; });
      state.live.coursesKey = "";
      renderCourseSelects();
      toast("已删除课程：" + c.name + "（" + cid + "）");
      refreshCatalog();
    }).catch(function(err){
      toast((err && err.message) || "删除课程失败", "warn");
    });
  }
  function renderCoursesForTerm(){
    var termSel = byId("cfSTerm"), courseSel = byId("cfSCourse");
    if(!termSel || !courseSel) return;
    var tm = termSel.value;
    var list = activeCourses().filter(function(c){ return courseTerm(c) === tm; });
    courseSel.innerHTML = list.length ? list.map(function(c){
      return '<option value="' + esc(c.id) + '">' + esc(c.name + " · " + c.teacher + " · 课程号 " + c.course) + "</option>";
    }).join("") : '<option value="">暂无课程（请等待教师创建）</option>';
    updateCourseHint();
  }
  function updateCourseHint(){
    var courseSel = byId("cfSCourse"), hint = byId("cfCourseHint");
    if(!courseSel || !hint) return;
    var c = activeCourses().filter(function(x){ return x.id === courseSel.value; })[0];
    hint.textContent = c ? ("已选：" + c.name + " · 教师 " + c.teacher + " · 课程号 " + c.course) : "暂无已创建的课程，请等待教师创建课程。";
  }

  /* ---------------- 名单云端同步（控制消息分片） ---------------- */
  function sendControl(payload){
    if(!hasCloud() || typeof cloud().sendDanmaku !== "function") return Promise.resolve([]);
    return cloud().sendDanmaku(CTRL_PREFIX + JSON.stringify(payload)).then(function(rows){
      var row = rows && rows[0];
      if(row && row.id != null) state.live.ownDmIds[row.id] = true;
      return rows;
    });
  }
  /* 名单分片写入课程目录（__catalog__），不再写进课堂房间，避免被在线心跳挤出读取窗口 */
  function publishRosterToCloud(){
    var id = liveIdentity();
    if(!id || id.role !== "teacher" || !hasCloud() || !state.rosterRoom || state.rosterRoom !== id.room) return Promise.resolve();
    if(typeof cloud().sendCatalogControl !== "function") return Promise.resolve();
    var targetRoom = id.room;
    var cond = state.roster.学生.map(function(s){
      var o = {s:String(s.学号), n:String(s.姓名), st: STATUS.indexOf(s.状态) > -1 ? s.状态 : "正常"};
      var major = trim(s.专业 || "");
      if(major && major !== "未填写") o.m = major.slice(0, 30);
      var note = trim(s.备注 || "");
      if(note) o.r = note.slice(0, 40);
      return o;
    });
    var json = JSON.stringify(cond);
    var size = 90, chunks = [];
    for(var i = 0; i < json.length; i += size) chunks.push(json.slice(i, i + size));
    if(!chunks.length) chunks.push("[]");
    var pid = "r" + Date.now() + Math.floor(Math.random() * 1000);
    var p = Promise.resolve();
    chunks.forEach(function(d, idx){
      p = p.then(function(){
        var cur = liveIdentity();
        if(!cur || cur.role !== "teacher" || cur.room !== targetRoom) return;
        return cloud().sendCatalogControl({t:"roster", room:targetRoom, p:pid, i:idx, n:chunks.length, d:d});
      });
    });
    return p.catch(function(){});
  }
  /* 名单改动（导入/状态/备注）合并后延迟发布一次，避免连续输入产生大量分片 */
  function scheduleRosterPublish(){
    if(state.rosterPublishTimer) clearTimeout(state.rosterPublishTimer);
    state.rosterPublishTimer = setTimeout(function(){
      state.rosterPublishTimer = null;
      publishRosterToCloud();
    }, 600);
  }
  function collectRoomRows(room){
    var all = [], cursor = 0, guard = 0;
    function step(){
      return cloud().fetchRoomDanmaku(room, cursor, 100).then(function(rows){
        if(!rows || !rows.length) return all;
        all = all.concat(rows);
        cursor = rows[rows.length - 1].id;
        if(rows.length < 100 || ++guard >= 6) return all;
        return step();
      });
    }
    return step();
  }
  /* 从最新一条往前翻页读取房间消息（含控制消息），按 id 倒序返回 */
  function collectRecentRows(room, maxPages){
    var out = [], cursor = null, pages = 0;
    function step(){
      return cloud().fetchDanmakuLatest(room, cursor, 100).then(function(rows){
        if(!rows || !rows.length) return out;
        rows.forEach(function(r){
          out.push(r);
          var rid = Number(r.id);
          if(cursor === null || rid < cursor) cursor = rid;
        });
        if(rows.length < 100 || ++pages >= (maxPages || 5)) return out;
        return step();
      });
    }
    return step();
  }
  function collectRecentChat(limit, maxPages){
    var id = liveIdentity();
    if(!id || !hasCloud() || typeof cloud().fetchDanmakuLatest !== "function") return Promise.resolve(null);
    return collectRecentRows(id.room, maxPages || 5).then(function(rows){
      return rows.filter(function(r){ return !isCtrlRow(r); }).slice(0, limit || 100).sort(function(a, b){ return Number(a.id) - Number(b.id); });
    });
  }
  function isHiddenDm(r){ return !!(r && (r.visible === false || state.live.hiddenDm[Number(r.id)])); }
  function pushChatRow(row){
    if(!row || row.id == null) return false;
    var list = state.live.chat, rid = Number(row.id);
    for(var i = 0; i < list.length; i++){ if(Number(list[i].id) === rid) return false; }
    list.push(row);
    list.sort(function(a, b){ return Number(a.id) - Number(b.id); });
    if(list.length > 200) list.splice(0, list.length - 200);
    return true;
  }
  function parseRosterChunks(rows, roomId){
    var groups = {}, order = [];
    (rows || []).slice().sort(function(a, b){ return (Number(a.id) || 0) - (Number(b.id) || 0); }).forEach(function(r){
      if(!isCtrlRow(r)) return;
      var p = ctrlPayload(r);
      if(!p || p.t !== "roster" || !p.p) return;
      if(roomId && p.room && p.room !== roomId) return;
      if(!groups[p.p]){ groups[p.p] = {total: Number(p.n) || 0, parts:{}}; order.push(p.p); }
      groups[p.p].parts[p.i] = String(p.d == null ? "" : p.d);
    });
    for(var k = order.length - 1; k >= 0; k--){
      var g = groups[order[k]];
      var str = "", ok = true;
      for(var i = 0; i < g.total; i++){
        if(g.parts[i] === undefined){ ok = false; break; }
        str += g.parts[i];
      }
      if(!ok) continue;
      try {
        var arr = JSON.parse(str);
        if(!Array.isArray(arr)) continue;
        return arr.map(function(x){
          var st = String(x.st || "");
          return {学号:String(x.s || ""), 姓名:String(x.n || ""), 专业:String(x.m || ""), 状态: STATUS.indexOf(st) > -1 ? st : "正常", 备注:String(x.r || "")};
        }).filter(function(x){ return x.学号; });
      } catch(e){ continue; }
    }
    return [];
  }
  /* 课程目录里的名单分片只属于最近一次建课：课程删除后（或重建后）忽略旧分片，避免已删课程名单残留 */
  function catalogRosterRows(rows, room){
    var courseAt = 0, deletedAt = 0;
    (rows || []).forEach(function(r){
      if(!isCtrlRow(r)) return;
      var p = ctrlPayload(r);
      if(!p || p.id !== room) return;
      var rid = Number(r.id) || 0;
      if(p.t === "course") courseAt = Math.max(courseAt, rid);
      else if(p.t === "courseDeleted") deletedAt = Math.max(deletedAt, rid);
    });
    if(deletedAt > courseAt) return [];
    return (rows || []).filter(function(r){
      if(!isCtrlRow(r)) return false;
      var p = ctrlPayload(r);
      if(!p || p.t !== "roster" || p.room !== room) return false;
      return !courseAt || (Number(r.id) || 0) > courseAt;
    });
  }
  function resolveCourseRoster(room, courseCreatedAt){
    var local = rosterFor(room);
    if(local && local.学生 && local.学生.length) return Promise.resolve(local.学生);
    if(!hasCloud()) return Promise.resolve([]);
    var fromCatalog = (typeof cloud().fetchCatalogRows === "function")
      ? cloud().fetchCatalogRows().then(function(rows){ return parseRosterChunks(catalogRosterRows(rows, room), room); }).catch(function(){ return []; })
      : Promise.resolve([]);
    return fromCatalog.then(function(list){
      if(list && list.length) return list;
      if(typeof cloud().fetchRoomDanmaku !== "function") return [];
      // 兼容旧数据：名单分片曾写在课堂房间内；按建课时间过滤，避免重建课程时误读已删课程的旧名单
      var minTs = courseCreatedAt ? (Date.parse(courseCreatedAt) - 5000) : 0;
      var legacy = (typeof cloud().fetchDanmakuLatest === "function")
        ? collectRecentRows(room, 10)
        : collectRoomRows(room);
      return legacy.then(function(rows){
        var filtered = (isFinite(minTs) && minTs > 0)
          ? (rows || []).filter(function(r){ return r.created_at && Date.parse(r.created_at) >= minTs; })
          : rows;
        return parseRosterChunks(filtered, room);
      }).catch(function(){ return []; });
    });
  }

  /* ---------------- 互动入口（教师创建/进入课程；学生选学期课程+学号，支持跨年级选课） ---------------- */
  function openLiveEntry(defaultRole){
    if(!hasCloud()){ toast("互动模块未加载", "warn"); return; }
    var lock = readStudentLock();
    if(lock){
      var lterm = lock.term || lock.grade || "";
      cloud().setIdentity("student", lock.room, lock.name, {sid:lock.sid, term:lterm, grade:lterm, course:lock.course, courseName:lock.courseName, teacher:lock.teacher, courseCreatedAt:lock.courseCreatedAt});
      if(!state.live.running) startLiveSync();
      openLivePanel();
      return;
    }
    var id = liveIdentity();
    if(id){ openLivePanel(); return; }
    var body =
      '<p class="cf-sub">大学课程面向跨年级选课，不再限制年级号。教师：凭口令创建/进入课程（学期 + 课程号 + 课程名称 + 教师姓名）。学生：选择学期与课程，输入名单中的学号即可进入（进入后身份锁定）。</p>' +
      '<label class="cf-field"><span>身份</span><select id="cfLiveRole">' +
        '<option value="student">学生（进入课堂 / 签到 / 答题）</option>' +
        '<option value="teacher">教师（创建课程 / 导入名单 / 发布签到与题目）</option>' +
      '</select></label>' +
      '<div id="cfTeacherGate" hidden>' +
        '<label class="cf-field"><span>学期</span><input id="cfTTerm" type="text" maxlength="16" placeholder="例如：2026秋 或 2026-2027-1"></label>' +
        '<label class="cf-field"><span>课程号</span><input id="cfTCourse" type="text" maxlength="12" placeholder="例如：C01"></label>' +
        '<label class="cf-field"><span>课程名称</span><input id="cfTCourseName" type="text" maxlength="40" placeholder="例如：信息系统分析与设计"></label>' +
        '<label class="cf-field"><span>教师姓名</span><input id="cfTName" type="text" maxlength="20" placeholder="例如：张老师"></label>' +
        '<label class="cf-field"><span>教师口令</span><input id="cfTeacherCode" type="password" autocomplete="off" placeholder="教师演示口令"></label>' +
        '<p class="cf-sub">教师口令仅用于本机切换角色，不写入云端、不作服务端安全鉴权。删除课程或查看学期统计需先填入正确口令。</p>' +
        '<p class="cf-sub">' +
          '<button type="button" class="cf-btn ghost" data-cf-modal="termSummary">学期统计汇总</button>' +
          (loadLastAttendance() ? ' <button type="button" class="cf-btn ghost" data-cf-modal="viewLastAttendance">查看上次考勤名单</button>' : '') +
        '</p>' +
        '<p class="cf-sub">已有课程（学生端可见；输入上方教师口令后可删除不再使用的课程）：</p>' +
        '<div id="cfTCourseList" class="cf-live-list"><div class="cf-empty">加载中…</div></div>' +
      '</div>' +
      '<div id="cfStudentGate">' +
        '<label class="cf-field"><span>学期</span><select id="cfSTerm"></select></label>' +
        '<label class="cf-field"><span>课程（课程名称 · 教师姓名 · 课程号）</span><select id="cfSCourse"></select></label>' +
        '<p class="cf-sub" id="cfCourseHint">正在读取课程列表…</p>' +
        '<label class="cf-field"><span>学号（需在该课程名单中）</span><input id="cfSid" type="text" inputmode="numeric" maxlength="12" autocomplete="off" placeholder="例如：2503408001"></label>' +
        '<button type="button" class="cf-btn ghost" data-cf-modal="refreshCourses">刷新课程列表</button>' +
      '</div>';
    var foot =
      '<button type="button" class="cf-btn ghost" data-cf-modal="close">取消</button>' +
      '<button type="button" class="cf-btn" data-cf-modal="liveEnter">进入课堂</button>';
    openModal("进入课堂互动", body, foot);
    var role = byId("cfLiveRole");
    if(defaultRole === "teacher") role.value = "teacher";
    function syncRoleGate(){
      var isTeacher = role.value === "teacher";
      byId("cfTeacherGate").hidden = !isTeacher;
      byId("cfStudentGate").hidden = isTeacher;
    }
    role.addEventListener("change", syncRoleGate);
    byId("cfSTerm").addEventListener("change", renderCoursesForTerm);
    byId("cfSCourse").addEventListener("change", updateCourseHint);
    var entryBody = state.modal ? state.modal.querySelector(".cf-modal-body") : null;
    if(entryBody){
      entryBody.addEventListener("click", function(e){
        var b = e.target.closest ? e.target.closest("[data-del-course]") : null;
        if(!b) return;
        deleteCourseFromEntry(b.getAttribute("data-del-course"));
      });
    }
    syncRoleGate();
    renderCourseSelects();
    refreshCatalog();
    stopCatalogPoll();
    state.live.catalogTimer = setInterval(refreshCatalog, 3000);
  }
  function finishEnterLive(role, room, name, extra){
    extra = extra || {};
    var tm = extra.term || extra.grade || "";
    extra.term = tm; extra.grade = tm;
    state.live.signins = {};
    state.live.lateChecks = {};
    state.live.presence = {};
    state.live.ended = false;
    cloud().setIdentity(role, room, name, extra);
    if(role === "student"){
      writeStudentLock({room:room, sid:extra.sid, name:name, term:tm, grade:tm, course:extra.course, courseName:extra.courseName, teacher:extra.teacher, courseCreatedAt:extra.courseCreatedAt});
      state.live.ended = false;
    } else {
      unlockIdentity();
      bindRoster(room, extra.courseName);
      if(hasRoster()) scheduleRosterPublish();
    }
    startLiveSync();
    if(role === "teacher" && !hasRoster()){
      // 教师在另一台电脑/浏览器登录：从课程目录恢复该课程名单（保留完整考勤状态与专业）
      resolveCourseRoster(room, extra.courseCreatedAt).then(function(list){
        if(!list || !list.length || state.rosterRoom !== room || hasRoster()) return;
        state.roster.学生 = list.map(function(s, i){
          var st = STATUS.indexOf(s.状态) > -1 ? s.状态 : "正常";
          return {序号:i + 1, 学号:trim(s.学号), 姓名:trim(s.姓名), 专业:trim(s.专业) || "未填写", 状态:st, 备注:trim(s.备注 || "")};
        });
        state.roster.更新时间 = new Date().toLocaleString("zh-CN");
        saveLocal();
        var btn = state.modal && !state.modal.hidden ? state.modal.querySelector('[data-cf-modal="rosterManage"]') : null;
        if(btn) btn.textContent = "名单管理 / 导入名单（" + state.roster.学生.length + " 人）";
        if(byId("cfSigninBox")) renderTeacherSignin();
        toast("已从云端恢复该课程名单（" + state.roster.学生.length + " 人）");
      }).catch(function(){});
    }
    openLivePanel();
    toast("已进入课堂：" + name + (extra.courseName ? "（" + extra.courseName + "）" : ""));
  }
  function enterLive(){
    var role = byId("cfLiveRole").value;
    if(role === "teacher"){
      var term = trim(byId("cfTTerm").value), code = trim(byId("cfTCourse").value);
      var cname = trim(byId("cfTCourseName").value), tname = trim(byId("cfTName").value);
      if(!/^[A-Za-z0-9\u4e00-\u9fa5_-]{1,16}$/.test(term)){ toast("请输入学期（1–16 位字母/数字/汉字/_/-，如 2026秋）", "warn"); return; }
      if(!/^[A-Za-z0-9\u4e00-\u9fa5_]{1,12}$/.test(code)){ toast("请输入课程号（1–12 位字母/数字/汉字/下划线）", "warn"); return; }
      if(!cname){ toast("请输入课程名称", "warn"); return; }
      if(!tname){ toast("请输入教师姓名", "warn"); return; }
      var tcode = byId("cfTeacherCode").value;
      if(!cloud().checkTeacherCode(tcode)){ toast("教师口令不正确", "warn"); return; }
      var room = term + "/" + code;
      var tnorm = tname.toLowerCase();
      cloud().fetchCourses(true).then(function(list){
        list = list || [];
        var ex = list.filter(function(c){ return c.id === room; })[0];
        if(ex && ex.ended){ toast("课程 " + room + " 已结束，不能再次进入；如需继续请新建课程号", "warn"); return Promise.reject({handled:true}); }
        var other = list.filter(function(c){ return !c.ended && c.id !== room && trim(c.teacher).toLowerCase() === tnorm; })[0];
        if(other){
          toast("老师 " + tname + " 已有进行中的课程（" + courseTerm(other) + " · " + other.name + " · 课程号 " + other.course + "），一位老师不能同时教两门课；请先进入该课程并结束它", "warn");
          return Promise.reject({handled:true});
        }
        if(ex){
          if(trim(ex.teacher).toLowerCase() !== tnorm){ toast("课程 " + room + " 已由 " + ex.teacher + " 老师创建", "warn"); return Promise.reject({handled:true}); }
          return ex;
        }
        return cloud().createCourse({term:term, grade:term, course:code, name:cname, teacher:tname}, tcode).then(function(rows){
          var made = rows && rows[0];
          // 建课后重新读取目录确认唯一规范记录（防范双教师并发建同课程号时 created_at 失配）
          return cloud().fetchCourses(true).then(function(fresh){
            var canon = (fresh || []).filter(function(c){ return c.id === room; })[0];
            if(canon){
              if(trim(canon.teacher).toLowerCase() !== tnorm){
                toast("课程 " + room + " 刚刚已被 " + canon.teacher + " 老师创建", "warn");
                return Promise.reject({handled:true});
              }
              return canon;
            }
            return {id:room, term:term, grade:term, course:code, name:cname, teacher:tname, ended:false, created_at:(made && made.created_at) || ""};
          });
        });
      }).then(function(c){
        if(!c) return;
        cancelPurgeTimer(c.id);
        var tm = courseTerm(c);
        finishEnterLive("teacher", c.id, c.teacher, {term:tm, grade:tm, course:c.course, courseName:c.name, teacher:c.teacher, courseCreatedAt:c.created_at || ""});
      }).catch(function(err){
        if(err && err.handled) return;
        toast((err && err.message) || "创建/进入课程失败", "warn");
      });
      return;
    }
    var sid = trim(byId("cfSid").value);
    if(!/^\d{8,12}$/.test(sid)){ toast("请输入 8–12 位学号", "warn"); return; }
    var courseSel = byId("cfSCourse");
    var roomId = courseSel.value;
    var c = (state.live.courses || []).filter(function(x){ return x.id === roomId; })[0];
    if(!c){ toast("请先选择学期与课程（需教师已创建课程）", "warn"); return; }
    if(c.ended){ toast("该课程已结束，不能进入", "warn"); return; }
    resolveCourseRoster(roomId, c.created_at || "").then(function(list){
      if(!list || !list.length){ toast("该课程尚未导入名单，暂不能进入课堂", "warn"); return; }
      var hit = list.filter(function(s){ return String(s.学号) === sid; })[0];
      if(!hit){ toast("学号 " + sid + " 不在该课程名单中", "warn"); return; }
      var nm = trim(hit.姓名);
      if(!nm){ toast("名单中该学号缺少姓名", "warn"); return; }
      var tm = courseTerm(c);
      finishEnterLive("student", roomId, nm, {sid:sid, term:tm, grade:tm, course:c.course, courseName:c.name, teacher:c.teacher, courseCreatedAt:c.created_at || ""});
    }).catch(function(err){ toast((err && err.message) || "校验名单失败", "warn"); });
  }
  function stopLiveSync(){
    state.live.startToken = (state.live.startToken || 0) + 1;
    state.live.seeding = false;
    state.live.running = false;
    state.live.lastDm = 0;
    state.live.lastQ = 0;
    state.live.currentQ = 0;
    state.live.lastQuestion = null;
    state.live.currentQMeta = null;
    state.live.chat = [];
    state.live.hiddenDm = {};
    state.live.lastCourseCheck = 0;
    if(state.live.dmStop){ state.live.dmStop(); state.live.dmStop = null; }
    if(state.live.qStop){ state.live.qStop(); state.live.qStop = null; }
    if(state.live.heartbeatTimer){ clearInterval(state.live.heartbeatTimer); state.live.heartbeatTimer = null; }
  }
  function seedCursor(fetchPage, pageSize){
    var cursor = 0, guard = 0, last = null;
    function step(){
      return fetchPage(cursor).then(function(rows){
        if(!rows || !rows.length) return;
        cursor = rows[rows.length - 1].id;
        last = rows[rows.length - 1];
        if(rows.length < pageSize || ++guard >= 10) return;
        return step();
      });
    }
    return step().then(function(){ return {id: cursor, last: last}; });
  }
  /* 弹幕游标从最新一条开始（不再从房间开头翻 1000 行，避免大量控制行积压延迟新消息）；不支持倒序查询时回退旧逻辑 */
  function seedDanmakuCursor(room){
    if(typeof cloud().fetchDanmakuLatest === "function"){
      return cloud().fetchDanmakuLatest(room, 0, 1).then(function(rows){
        var top = rows && rows[0];
        return {id: top ? Number(top.id) || 0 : 0, last: top || null};
      });
    }
    return seedCursor(function(n){ return cloud().fetchDanmaku(n, 100); }, 100);
  }
  function handleDanmakuRows(rows, id){
    if(!rows || !rows.length) return;
    var hadChat = false;
    rows.forEach(function(r){
      if(r.id <= state.live.lastDm) return;
      state.live.lastDm = Math.max(state.live.lastDm, r.id);
      if(isCtrlRow(r)){ handleControlRow(r, id); return; }
      if(pushChatRow(r)) hadChat = true;
      if(!isHiddenDm(r) && !state.live.ownDmIds[r.id]) shoot(r.content);
    });
    if(hadChat){
      if(id.role === "teacher") refreshTeacherDmList();
      else refreshStudentDanmaku();
    }
  }
  function handleQuestionRows(rows, id){
    if(!rows || !rows.length) return;
    var prev = state.live.lastQ;
    rows.forEach(function(r){ state.live.lastQ = Math.max(state.live.lastQ, r.id); });
    var newest = rows[rows.length - 1];
    state.live.lastQuestion = newest;
    if(id.role === "student"){
      if(newest.id > prev){
        var pq = parseQuestion(newest.options);
        toast("老师发布了新题目，请在「互动」中作答" + (pq.duration ? "（限时 " + pq.duration + " 秒）" : ""));
      }
      showIncomingQuestion(newest);
    } else refreshTeacherList();
  }

  /* ---------------- 控制消息：在线心跳 / 签到 / 结束课程 ---------------- */
  function sendPresence(){
    var id = liveIdentity();
    if(!id || id.role !== "student" || !hasCloud()) return;
    sendControl({t:"presence", sid:id.sid || "", name:id.nickname}).catch(function(){});
  }
  function startHeartbeat(id){
    if(state.live.heartbeatTimer){ clearInterval(state.live.heartbeatTimer); state.live.heartbeatTimer = null; }
    if(!id || id.role !== "student") return;
    sendPresence();
    state.live.heartbeatTimer = setInterval(sendPresence, PRESENCE_EVERY);
  }
  function cancelPurgeTimer(room){
    if(!room || !state.live.purgeTimers) return;
    if(state.live.purgeTimers[room]){
      clearTimeout(state.live.purgeTimers[room]);
      delete state.live.purgeTimers[room];
    }
  }
  function scheduleDanmakuPurge(room, courseCreatedAt, purgeFn){
    cancelPurgeTimer(room);
    if(typeof purgeFn !== "function" && (!hasCloud() || typeof cloud().purgeRoom !== "function")) return;
    var timer = setTimeout(function(){
      if(state.live.purgeTimers) delete state.live.purgeTimers[room];
      var cur = liveIdentity();
      if(cur && cur.room === room && (!courseCreatedAt || cur.courseCreatedAt !== courseCreatedAt)) return;
      if(typeof purgeFn === "function") Promise.resolve().then(purgeFn).catch(function(){});
      else cloud().purgeRoom(room, ["cf_danmaku"]).catch(function(){});
    }, 4000);
    if(state.live.purgeTimers) state.live.purgeTimers[room] = timer;
  }
  function registerSignin(p, row){
    if(!p || !p.id) return;
    if(!state.live.signins[p.id]){
      var dur = Number(p.duration) || 0;
      var serverTs = (row && row.created_at) ? Date.parse(row.created_at) : NaN;
      var baseTs = isFinite(serverTs) ? serverTs : (Number(p.ts) || serverNow());
      var deadline = (isFinite(serverTs) && dur > 0) ? (serverTs + dur * 1000) : (Number(p.deadline) || (baseTs + dur * 1000));
      state.live.signins[p.id] = {id:p.id, duration:dur, deadline:deadline, ts:baseTs, rowId:(row && Number(row.id)) || 0, acked:{}};
    }
  }
  function registerSigninAck(p, silent, row){
    if(!p || !p.id || !p.sid) return false;
    var s = state.live.signins[p.id];
    var ackTs = (row && row.created_at) ? Date.parse(row.created_at) : NaN;
    if(!isFinite(ackTs)) ackTs = Number(p.ts) || serverNow();
    if(!s){ s = state.live.signins[p.id] = {id:p.id, duration:0, deadline:Number(p.deadline) || 0, ts:ackTs, rowId:(row && Number(row.id)) || 0, acked:{}}; }
    // 以服务端时间为准校验截止（宽限 5 秒网络延迟），防止学生改本地时钟补签
    if(s.deadline && ackTs > s.deadline + 5000) return false;
    if(!s.acked[p.sid]) s.acked[p.sid] = {name:p.name || "", ts:ackTs, notified:!!silent};
    return true;
  }
  function latestSignin(){
    var best = null;
    Object.keys(state.live.signins).forEach(function(k){
      var s = state.live.signins[k];
      if(!best || (s.ts || 0) > (best.ts || 0) || ((s.ts || 0) === (best.ts || 0) && (s.rowId || 0) > (best.rowId || 0))) best = s;
    });
    return best;
  }
  function registerLateCheck(p, row){
    if(!p || !p.id) return;
    if(!state.live.lateChecks[p.id]){
      var dur = Number(p.duration) || 0;
      var serverTs = (row && row.created_at) ? Date.parse(row.created_at) : NaN;
      var baseTs = isFinite(serverTs) ? serverTs : (Number(p.ts) || serverNow());
      var deadline = (isFinite(serverTs) && dur > 0) ? (serverTs + dur * 1000) : (Number(p.deadline) || (baseTs + dur * 1000));
      state.live.lateChecks[p.id] = {id:p.id, signinId:p.signinId || "", duration:dur, deadline:deadline, ts:baseTs, rowId:(row && Number(row.id)) || 0, acked:{}};
    }
  }
  function registerLateAck(p, silent, row){
    if(!p || !p.id || !p.sid) return false;
    var lt = state.live.lateChecks[p.id];
    var ackTs = (row && row.created_at) ? Date.parse(row.created_at) : NaN;
    if(!isFinite(ackTs)) ackTs = Number(p.ts) || serverNow();
    if(!lt){ lt = state.live.lateChecks[p.id] = {id:p.id, signinId:"", duration:0, deadline:Number(p.deadline) || 0, ts:ackTs, rowId:(row && Number(row.id)) || 0, acked:{}}; }
    // 已正常签到的学生不得计入迟到确认（双保险：前端禁用 + 接收端忽略）
    var sg = (lt.signinId && state.live.signins[lt.signinId]) || latestSignin();
    if(sg && sg.acked && sg.acked[p.sid]) return false;
    if(lt.deadline && ackTs > lt.deadline + 5000) return false;
    if(!lt.acked[p.sid]) lt.acked[p.sid] = {name:p.name || "", ts:ackTs, notified:!!silent};
    return true;
  }
  function latestLateCheck(){
    var best = null;
    Object.keys(state.live.lateChecks).forEach(function(k){
      var s = state.live.lateChecks[k];
      if(!best || (s.ts || 0) > (best.ts || 0) || ((s.ts || 0) === (best.ts || 0) && (s.rowId || 0) > (best.rowId || 0))) best = s;
    });
    return best;
  }
  function settleAttendanceStatus(s, sg, lt){
    var sid = String((s && s.学号) || "");
    var raw = s && s.状态;
    if(raw === "请假" || raw === "早退" || raw === "其他" || raw === "迟到") return raw;
    if(sg && sg.acked && sg.acked[sid]) return "正常";
    if(lt && lt.acked && lt.acked[sid]) return "迟到";
    return "缺勤";
  }
  function forceLeave(msg){
    cancelRosterPublish();
    var cur = liveIdentity();
    if(!cur) return;
    if(cur.role === "student") clearAnsweredForRoom(cur.room);
    cloud().clearIdentity();
    unlockIdentity();
    stopLiveSync();
    closeModal();
    if(msg) toast(msg, "warn");
  }
  /* 课程被删除后，客户端通过课程目录发现当前课程已不存在并退出（防止 ended 消息被清理后学生滞留） */
  function checkCourseActive(force){
    var id = liveIdentity();
    if(!id || !id.room || !hasCloud() || typeof cloud().fetchCourses !== "function") return;
    var now = Date.now();
    if(!force && now - (state.live.lastCourseCheck || 0) < 20000) return;
    state.live.lastCourseCheck = now;
    cloud().fetchCourses().then(function(list){
      var cur = liveIdentity();
      if(!cur || cur.room !== id.room) return;
      var active = (list || []).some(function(c){
        return c.id === id.room && !c.ended && (!id.courseCreatedAt || c.created_at === id.courseCreatedAt);
      });
      if(active) return;
      state.live.ended = true;
      forceLeave(cur.role === "student" ? "老师已结束本课程，你已被退出课堂" : "课程已结束，已退出课堂");
    }).catch(function(){});
  }
  function handleControlRow(r, id){
    var p = ctrlPayload(r);
    if(!p || !p.t) return;
    id = id || liveIdentity() || {};
    if((p.t === "signin" || p.t === "signinAck" || p.t === "lateCheck" || p.t === "lateAck" || p.t === "ended") && !ctrlMatchesCourse(p, id)) return;
    if(p.t === "presence"){
      if(id.role !== "teacher") return;
      var key = p.sid || ("n:" + (p.name || r.nickname || ""));
      if(!key || key === "n:") return;
      state.live.presence[key] = {sid:p.sid || "", name:p.name || r.nickname || "同学", ts:Date.now()};
      return;
    }
    if(p.t === "signin"){
      var isNew = !state.live.signins[p.id];
      registerSignin(p, r);
      if(id.role === "student"){
        if(isNew) toast("老师发布了签到，请在互动面板签到（" + (p.duration || "?") + " 秒内）");
        renderStudentSignin();
      } else renderTeacherSignin();
      return;
    }
    if(p.t === "signinAck"){
      var accepted = registerSigninAck(p, false, r);
      if(!accepted) return;
      if(id.role === "teacher"){
        var s = state.live.signins[p.id];
        if(s && s.acked[p.sid] && !s.acked[p.sid].notified){
          s.acked[p.sid].notified = true;
          toast((p.name || s.acked[p.sid].name || "学生") + " 已签到");
        }
        renderTeacherSignin();
      } else renderStudentSignin();
      return;
    }
    if(p.t === "lateCheck"){
      var isNewLate = !state.live.lateChecks[p.id];
      registerLateCheck(p, r);
      if(id.role === "student"){
        var sgNow = latestSignin();
        var alreadySigned = sgNow && sgNow.acked && sgNow.acked[String(id.sid || "")];
        if(isNewLate && !alreadySigned) toast("老师发布了迟到确认（未签到的同学请在 " + (p.duration || "?") + " 秒内确认）");
        renderStudentLateCheck();
      } else renderTeacherLateCheck();
      return;
    }
    if(p.t === "lateAck"){
      var lateOk = registerLateAck(p, false, r);
      if(!lateOk) return;
      if(id.role === "teacher"){
        var ltc = state.live.lateChecks[p.id];
        if(ltc && ltc.acked[p.sid] && !ltc.acked[p.sid].notified){
          ltc.acked[p.sid].notified = true;
          toast((p.name || ltc.acked[p.sid].name || "学生") + " 已确认迟到");
        }
        renderTeacherLateCheck();
      } else renderStudentLateCheck();
      return;
    }
    if(p.t === "hideDm"){
      var hid = Number(p.id);
      if(hid){
        state.live.hiddenDm[hid] = true;
        state.live.chat.forEach(function(row){ if(Number(row.id) === hid) row.visible = false; });
      }
      if(id.role === "teacher") refreshTeacherDmList();
      else refreshStudentDanmaku();
      return;
    }
    if(p.t === "withdrawQ"){
      var qid = Number(p.id);
      if(state.live.currentQ === qid || (state.live.lastQuestion && Number(state.live.lastQuestion.id) === qid)){
        clearCurrentQuestion("题目已被老师撤回");
      }
      return;
    }
    if(p.t === "ended"){
      state.live.ended = true;
      var cur = liveIdentity();
      if(cur){
        forceLeave(cur.role === "student" ? "老师已结束本课程，你已被退出课堂" : "课程已结束，已退出课堂");
      }
    }
  }
  function hydrateControls(token, room0){
    var cur0 = liveIdentity();
    var targetRoom = room0 || (cur0 && cur0.room) || "";
    var rowsPromise = (hasCloud() && cur0 && typeof cloud().fetchDanmakuLatest === "function")
      ? collectRecentRows(targetRoom, 20)
      : collectDanmakuAll();
    return rowsPromise.then(function(rows){
      if(token !== undefined && token !== state.live.startToken) return;
      var cur = liveIdentity();
      if(!cur || (targetRoom && cur.room !== targetRoom)) return;
      var endedSeen = false;
      // 先按 id 升序回放，保证 signin 在 signinAck 之前注册以正确校验截止时间
      var sorted = (rows || []).slice().sort(function(a, b){ return (Number(a.id) || 0) - (Number(b.id) || 0); });
      sorted.forEach(function(r){
        if(!isCtrlRow(r)) return;
        var p = ctrlPayload(r);
        if(!p) return;
        if(!ctrlMatchesCourse(p, cur)) return;
        if(p.t === "signin") registerSignin(p, r);
        else if(p.t === "signinAck") registerSigninAck(p, true, r);
        else if(p.t === "lateCheck") registerLateCheck(p, r);
        else if(p.t === "lateAck") registerLateAck(p, true, r);
        else if(p.t === "hideDm" && p.id != null) state.live.hiddenDm[Number(p.id)] = true;
        else if(p.t === "ended") endedSeen = true;
      });
      if(endedSeen){
        state.live.ended = true;
        forceLeave(cur.role === "student" ? "老师已结束本课程，你已被退出课堂" : "课程已结束，已退出课堂");
        return;
      }
      if(cur.role === "teacher"){ renderPresence(); renderTeacherSignin(); renderTeacherLateCheck(); refreshTeacherDmList(); }
      else { renderStudentSignin(); renderStudentLateCheck(); refreshStudentDanmaku(); }
    }).catch(function(){});
  }
  function onlineList(){
    var now = Date.now(), out = [];
    Object.keys(state.live.presence).forEach(function(k){
      var p = state.live.presence[k];
      if(now - p.ts > PRESENCE_TTL){ delete state.live.presence[k]; return; }
      out.push(p);
    });
    return out;
  }
  function renderPresence(){
    var list = onlineList();
    var countEl = byId("cfOnlineCount");
    if(countEl) countEl.textContent = "在线 " + list.length + " 人";
    var listEl = byId("cfOnlineList");
    if(listEl) listEl.textContent = list.length ? ("在线学生：" + list.map(function(p){ return p.name; }).join("、")) : "暂无学生在线";
  }
  function currentTeacherRoster(){
    var id = liveIdentity();
    if(!id || id.role !== "teacher") return [];
    if(state.rosterRoom !== id.room) bindRoster(id.room, id.courseName);
    return state.roster.学生;
  }
  function validateSigninDuration(raw){
    var d = parseInt(raw, 10);
    if(!(d >= SIGNIN_MIN_SEC && d <= SIGNIN_MAX_SEC)) return 0;
    return d;
  }
  function canPublishSignin(existingCount){
    return (Number(existingCount) || 0) < SIGNIN_MAX_COUNT;
  }
  function sortedSignins(signinsMap){
    return Object.keys(signinsMap || {}).map(function(k){ return signinsMap[k]; }).filter(Boolean)
      .sort(function(a, b){ return (a.ts || 0) - (b.ts || 0) || (a.rowId || 0) - (b.rowId || 0); });
  }
  function signinRetryState(signinsMap, nowTs){
    var list = sortedSignins(signinsMap);
    var count = list.length;
    if(count === 0) return {allowed:true, reason:"first", count:0, waitMs:0, remainMs:0, windowEnd:0};
    if(count >= SIGNIN_MAX_COUNT) return {allowed:false, reason:"max", count:count, waitMs:0, remainMs:0, windowEnd:0};
    var first = list[0];
    var end = Number(first.deadline) || 0;
    var windowEnd = end + SIGNIN_RETRY_WINDOW_SEC * 1000;
    var now = Number(nowTs);
    if(!isFinite(now)) now = serverNow();
    if(end > 0 && now < end){
      return {allowed:false, reason:"running", count:count, waitMs:end - now, remainMs:0, windowEnd:windowEnd};
    }
    if(end > 0 && now > windowEnd){
      return {allowed:false, reason:"expired", count:count, waitMs:0, remainMs:0, windowEnd:windowEnd};
    }
    return {allowed:true, reason:"window", count:count, waitMs:0, remainMs:end > 0 ? Math.max(0, windowEnd - now) : 0, windowEnd:windowEnd};
  }
  function renderTeacherSignin(){
    var box = byId("cfSigninBox"); if(!box) return;
    var rs = signinRetryState(state.live.signins, serverNow());
    var count = rs.count;
    var pubBtn = document.querySelector('#cfModal [data-cf-modal="signinPublish"]');
    if(pubBtn){
      pubBtn.disabled = !rs.allowed;
      if(rs.reason === "first") pubBtn.textContent = "发布签到（0/" + SIGNIN_MAX_COUNT + "）";
      else if(rs.reason === "running") pubBtn.textContent = "第 1 次签到中（剩 " + Math.ceil(rs.waitMs / 1000) + " 秒）";
      else if(rs.reason === "window") pubBtn.textContent = "发布第 2 次签到（窗口剩 " + Math.ceil(rs.remainMs / 1000) + " 秒）";
      else if(rs.reason === "expired") pubBtn.textContent = "补发窗口已过（已超 5 分钟）";
      else pubBtn.textContent = "发布签到（已达 " + count + "/" + SIGNIN_MAX_COUNT + "）";
    }
    var s = latestSignin();
    if(!s){ box.innerHTML = '<div class="cf-empty">尚未发布签到（每节课最多 2 次，时长 1–5 分钟；第 1 次结束后 5 分钟内可发第 2 次）</div>'; return; }
    var roster = currentTeacherRoster();
    var leave = 0, expected = 0, signed = 0, names = [], missing = [];
    roster.forEach(function(st){
      if(st.状态 === "请假"){ leave++; return; }
      expected++;
      if(s.acked[String(st.学号)]){ signed++; names.push(st.姓名); }
      else missing.push(st.姓名);
    });
    var ackCount = Object.keys(s.acked).length;
    var retryLine = "";
    if(rs.reason === "running") retryLine = '<div class="cf-dm-row"><span class="cf-sub">第 1 次签到结束后 5 分钟内可发布第 2 次签到</span></div>';
    else if(rs.reason === "window") retryLine = '<div class="cf-dm-row"><span class="cf-sub">可补发第 2 次签到：窗口剩余 ' + Math.ceil(rs.remainMs / 1000) + ' 秒</span></div>';
    else if(rs.reason === "expired") retryLine = '<div class="cf-dm-row"><span class="cf-sub">第 1 次签到结束已超过 5 分钟，不能再发布第 2 次签到</span></div>';
    var summary = roster.length
      ? ("已签到 <b>" + signed + "</b> / 应到 <b>" + expected + "</b>（请假 " + leave + "）")
      : ("已签到 <b>" + ackCount + "</b> 人（名单未导入，无法统计应到人数）");
    box.innerHTML = '<div class="cf-dm-row"><b>签到 #' + esc(s.id) + '</b> <span class="cf-sub">第 ' + count + '/' + SIGNIN_MAX_COUNT + ' 次</span> <span class="cf-sub" data-deadline="' + s.deadline + '">' + fmtRemain(s.deadline) + '</span></div>' +
      retryLine +
      '<div class="cf-dm-row"><span>' + summary + '</span></div>' +
      (roster.length ? '<div class="cf-dm-row"><span class="cf-dm-nick">已签到</span><span class="cf-dm-text">' + (names.length ? esc(names.join("、")) : "暂无") + '</span></div>' +
        '<div class="cf-dm-row"><span class="cf-dm-nick">未签到</span><span class="cf-dm-text">' + (missing.length ? esc(missing.join("、")) : "无") + '</span></div>' : "");
  }
  function renderStudentSignin(){
    var box = byId("cfSigninBox"); if(!box) return;
    var id = liveIdentity();
    if(!id || id.role !== "student") return;
    var s = latestSignin();
    if(!s){ box.innerHTML = ""; return; }
    var acked = s.acked[String(id.sid || "")];
    if(acked){
      box.innerHTML = '<div class="cf-signin done">✓ 已签到（' + esc(id.nickname) + '）</div>';
    } else if(serverNow() <= s.deadline){
      box.innerHTML = '<div class="cf-signin"><b>老师发布了签到</b> <span class="cf-sub" data-deadline="' + s.deadline + '">' + fmtRemain(s.deadline) + '</span> ' +
        '<button type="button" class="cf-btn" data-cf-modal="signinAck">签到</button></div>';
    } else {
      box.innerHTML = '<div class="cf-signin missed">签到已截止（未签到）</div>';
    }
  }
  function publishSignin(){
    var id = liveIdentity();
    if(!id || id.role !== "teacher"){ toast("仅教师可发布签到", "warn"); return; }
    var rs = signinRetryState(state.live.signins, serverNow());
    if(!rs.allowed){
      if(rs.reason === "running") toast("第 1 次签到尚未结束（剩余 " + Math.ceil(rs.waitMs / 1000) + " 秒），结束后 5 分钟内可发第 2 次", "warn");
      else if(rs.reason === "expired") toast("第 1 次签到结束已超过 5 分钟，不能再发布第 2 次签到", "warn");
      else toast("本节课签到最多发布 " + SIGNIN_MAX_COUNT + " 次（已达上限）", "warn");
      renderTeacherSignin();
      return;
    }
    var durEl = byId("cfSigninDur");
    var d = validateSigninDuration(durEl ? durEl.value : "");
    if(!d){ toast("签到时长应为 " + SIGNIN_MIN_SEC + "–" + SIGNIN_MAX_SEC + " 秒（1–5 分钟）", "warn"); return; }
    var nowTs = serverNow();
    var sg = {t:"signin", id:"sg" + Date.now(), duration:d, deadline:nowTs + d * 1000, ts:nowTs, courseCreatedAt:id.courseCreatedAt || ""};
    registerSignin({id:sg.id, duration:sg.duration, deadline:sg.deadline, ts:sg.ts});
    renderTeacherSignin();
    sendControl(sg).then(function(rows){
      var row = rows && rows[0];
      if(row && row.created_at && state.live.signins[sg.id]){
        var sts = Date.parse(row.created_at);
        if(isFinite(sts)){
          state.live.signins[sg.id].ts = sts;
          state.live.signins[sg.id].deadline = sts + d * 1000;
          state.live.signins[sg.id].rowId = Number(row.id) || 0;
        }
      }
      toast("签到已发布，学生端会收到提示");
    }).catch(function(err){ toast((err && err.message) || "发布签到失败", "warn"); });
  }
  function ackSignin(){
    var id = liveIdentity();
    if(!id || id.role !== "student" || !id.sid){ toast("请以学生身份进入课堂", "warn"); return; }
    var s = latestSignin(); if(!s){ toast("当前没有签到", "warn"); return; }
    if(serverNow() > s.deadline){ toast("签到已截止", "warn"); renderStudentSignin(); return; }
    if(s.acked[id.sid]){ toast("你已经签到过了"); renderStudentSignin(); return; }
    s.acked[id.sid] = {name:id.nickname, ts:serverNow(), notified:true};
    renderStudentSignin();
    sendControl({t:"signinAck", id:s.id, sid:id.sid, name:id.nickname, courseCreatedAt:id.courseCreatedAt || ""}).then(function(){
      renderStudentLateCheck();
      toast("签到成功");
    }).catch(function(err){
      delete s.acked[id.sid];
      renderStudentSignin();
      renderStudentLateCheck();
      toast((err && err.message) || "签到失败", "warn");
    });
  }
  function renderTeacherLateCheck(){
    var box = byId("cfLateBox"); if(!box) return;
    var lt = latestLateCheck();
    if(!lt){ box.innerHTML = '<div class="cf-empty">尚未发布迟到确认（课程末尾可发布，已正常签到的学生无法点击）</div>'; return; }
    var sg = (lt.signinId && state.live.signins[lt.signinId]) || latestSignin();
    var roster = currentTeacherRoster();
    var names = [], count = 0;
    if(roster.length){
      roster.forEach(function(st){
        var sid = String(st.学号);
        if(st.状态 === "请假") return;
        if(sg && sg.acked && sg.acked[sid]) return;
        if(lt.acked[sid]){ count++; names.push(st.姓名); }
      });
    } else {
      Object.keys(lt.acked).forEach(function(sid){
        if(sg && sg.acked && sg.acked[sid]) return;
        count++; names.push(lt.acked[sid].name || sid);
      });
    }
    box.innerHTML = '<div class="cf-dm-row"><b>迟到确认 #' + esc(lt.id) + '</b> <span class="cf-sub" data-deadline="' + lt.deadline + '">' + fmtRemain(lt.deadline) + '</span></div>' +
      '<div class="cf-dm-row"><span class="cf-dm-nick">已确认迟到 ' + count + ' 人</span><span class="cf-dm-text">' + (names.length ? esc(names.join("、")) : "暂无") + '</span></div>';
  }
  function renderStudentLateCheck(){
    var box = byId("cfLateBox"); if(!box) return;
    var id = liveIdentity();
    if(!id || id.role !== "student") return;
    var lt = latestLateCheck();
    if(!lt){ box.innerHTML = ""; return; }
    var sid = String(id.sid || "");
    var sg = (lt.signinId && state.live.signins[lt.signinId]) || latestSignin();
    if(sg && sg.acked && sg.acked[sid]){
      box.innerHTML = '<div class="cf-signin done">✓ 你已正常签到，无需（也不能）点击迟到确认</div>';
    } else if(lt.acked[sid]){
      box.innerHTML = '<div class="cf-signin done">✓ 已确认迟到（' + esc(id.nickname) + '）</div>';
    } else if(serverNow() <= lt.deadline){
      box.innerHTML = '<div class="cf-signin"><b>老师发布了迟到确认</b> <span class="cf-sub" data-deadline="' + lt.deadline + '">' + fmtRemain(lt.deadline) + '</span> ' +
        '<button type="button" class="cf-btn" data-cf-modal="lateAck">迟到确认</button></div>';
    } else {
      box.innerHTML = '<div class="cf-signin missed">迟到确认已截止（未签到且未确认迟到将记为缺勤/逃课）</div>';
    }
  }
  function publishLateCheck(){
    var id = liveIdentity();
    if(!id || id.role !== "teacher"){ toast("仅教师可发布迟到确认", "warn"); return; }
    var sg = latestSignin();
    if(!sg){ toast("请先发布签到，再在课程末尾发布迟到确认", "warn"); return; }
    var durEl = byId("cfLateDur");
    var d = validateSigninDuration(durEl ? durEl.value : "");
    if(!d){ toast("迟到确认时长应为 " + SIGNIN_MIN_SEC + "–" + SIGNIN_MAX_SEC + " 秒（1–5 分钟）", "warn"); return; }
    var nowTs = serverNow();
    var lt = {t:"lateCheck", id:"lt" + Date.now(), signinId:sg.id, duration:d, deadline:nowTs + d * 1000, ts:nowTs, courseCreatedAt:id.courseCreatedAt || ""};
    registerLateCheck(lt);
    renderTeacherLateCheck();
    sendControl(lt).then(function(rows){
      var row = rows && rows[0];
      if(row && row.created_at && state.live.lateChecks[lt.id]){
        var sts = Date.parse(row.created_at);
        if(isFinite(sts)){
          state.live.lateChecks[lt.id].ts = sts;
          state.live.lateChecks[lt.id].deadline = sts + d * 1000;
          state.live.lateChecks[lt.id].rowId = Number(row.id) || 0;
        }
      }
      toast("迟到确认已发布，未正常签到的学生可点击确认迟到");
    }).catch(function(err){ toast((err && err.message) || "发布迟到确认失败", "warn"); });
  }
  function ackLateCheck(){
    var id = liveIdentity();
    if(!id || id.role !== "student" || !id.sid){ toast("请以学生身份进入课堂", "warn"); return; }
    var lt = latestLateCheck(); if(!lt){ toast("当前没有迟到确认", "warn"); return; }
    var sg = (lt.signinId && state.live.signins[lt.signinId]) || latestSignin();
    if(sg && sg.acked && sg.acked[String(id.sid)]){
      toast("你已正常签到，不能点击迟到确认", "warn");
      renderStudentLateCheck();
      return;
    }
    if(serverNow() > lt.deadline){ toast("迟到确认已截止", "warn"); renderStudentLateCheck(); return; }
    if(lt.acked[id.sid]){ toast("你已确认过迟到"); renderStudentLateCheck(); return; }
    lt.acked[id.sid] = {name:id.nickname, ts:serverNow(), notified:true};
    renderStudentLateCheck();
    sendControl({t:"lateAck", id:lt.id, sid:id.sid, name:id.nickname, courseCreatedAt:id.courseCreatedAt || ""}).then(function(){ toast("已登记为迟到"); }).catch(function(err){
      delete lt.acked[id.sid];
      renderStudentLateCheck();
      toast((err && err.message) || "迟到确认失败", "warn");
    });
  }
  function cleanupCourseCloud(id){
    var tm = courseTerm(id);
    var info = {term:tm, grade:tm, course:id.course, teacher:id.teacher || id.nickname};
    if(hasCloud() && typeof cloud().beginCourseCleanup === "function"){
      var handle = cloud().beginCourseCleanup(info, id.room);
      if(handle) scheduleDanmakuPurge(id.room, id.courseCreatedAt || "", handle.purgeDanmaku);
      return;
    }
    var p = Promise.resolve();
    if(typeof cloud().finishCourse === "function") p = p.then(function(){ return cloud().finishCourse(info).catch(function(){}); });
    if(typeof cloud().deleteCourse === "function") p = p.then(function(){ return cloud().deleteCourse(info).catch(function(){}); });
    p.then(function(){
      if(typeof cloud().purgeCatalogCourse === "function") cloud().purgeCatalogCourse(id.room).catch(function(){});
      if(typeof cloud().purgeRoom === "function") cloud().purgeRoom(id.room, ["cf_answers", "cf_questions"]).catch(function(){});
    });
    scheduleDanmakuPurge(id.room, id.courseCreatedAt || "");
  }
  /* ---------------- 学期考勤与答题汇总（按学期/课程跨课次累加） ---------------- */
  function loadTermRecords(){
    try {
      var arr = JSON.parse(localStorage.getItem(skey(TERM_STATS_KEY)) || "[]");
      return Array.isArray(arr) ? arr : [];
    } catch(e){ return []; }
  }
  function saveTermRecords(arr){
    try { localStorage.setItem(skey(TERM_STATS_KEY), JSON.stringify(arr || [])); } catch(e){}
  }
  function saveTermRecord(rec){
    if(!rec || !rec.sessionId) return;
    var arr = loadTermRecords().filter(function(x){ return x && x.sessionId !== rec.sessionId; });
    arr.push(rec);
    saveTermRecords(arr);
  }
  function buildSessionRecord(opts){
    opts = opts || {};
    var term = trim(opts.term || opts.grade || "");
    var course = trim(opts.course || "");
    var room = trim(opts.room || (term && course ? (term + "/" + course) : ""));
    var roster = opts.attendanceRows || opts.roster || [];
    var qs = opts.questions || [];
    var ans = opts.answers || [];
    var keys = opts.answerKeys || null;
    function keyOf(qid){
      if(keys && keys[String(qid)] !== undefined) return parseInt(keys[String(qid)], 10);
      return answerKeyOf(room, qid);
    }
    var qMap = {};
    qs.forEach(function(q){ if(q && q.id != null) qMap[String(q.id)] = q; });
    var qIds = Object.keys(qMap);
    var perStu = {};
    ans.forEach(function(a){
      if(!a || a.question_id == null) return;
      var qid = String(a.question_id);
      if(!qMap[qid]) return;
      var sid = sidFromDisplay(a.display_name, roster);
      if(!sid) return;
      var st = perStu[sid] = perStu[sid] || {q:{}};
      if(st.q[qid]) return;
      var choice = parseInt(a.choice, 10);
      var k = keyOf(qid);
      st.q[qid] = { graded: k >= 0, ok: k >= 0 && choice === k };
    });
    var students = roster.map(function(s){
      var sid = trim(s.学号);
      var info = perStu[sid] || {q:{}};
      var answered = 0, graded = 0, correct = 0;
      Object.keys(info.q).forEach(function(qid){
        answered++;
        if(info.q[qid].graded){ graded++; if(info.q[qid].ok) correct++; }
      });
      var status = STATUS.indexOf(s.状态) > -1 ? s.状态 : "正常";
      return { s: sid, n: trim(s.姓名), st: status, a: answered, g: graded, o: correct };
    }).filter(function(x){ return x.s; });
    return {
      sessionId: trim(opts.sessionId || ("s" + Date.now() + "_" + Math.floor(Math.random() * 1000))),
      term: term,
      course: course,
      courseName: trim(opts.courseName || ""),
      teacher: trim(opts.teacher || ""),
      room: room,
      date: opts.date || todayStr(),
      totalQ: qIds.length,
      students: students
    };
  }
  function publishSessionSummary(rec){
    var id = liveIdentity();
    if(!rec || !id || id.role !== "teacher" || !hasCloud()) return Promise.resolve();
    var json = JSON.stringify(rec);
    var size = 90, chunks = [];
    for(var i = 0; i < json.length; i += size) chunks.push(json.slice(i, i + size));
    var payloads = chunks.map(function(d, idx){
      return {t:"sessionSum", p:rec.sessionId, term:rec.term, course:rec.course, room:rec.room, i:idx, n:chunks.length, d:d};
    });
    if(typeof cloud().sendCatalogBatch === "function"){
      return cloud().sendCatalogBatch(payloads).catch(function(){});
    }
    if(typeof cloud().sendCatalogControl !== "function") return Promise.resolve();
    var p = Promise.resolve();
    payloads.forEach(function(pl){ p = p.then(function(){ return cloud().sendCatalogControl(pl); }); });
    return p.catch(function(){});
  }
  function parseSessionSummaryChunks(rows){
    var groups = {}, order = [];
    (rows || []).slice().sort(function(a, b){ return (Number(a.id) || 0) - (Number(b.id) || 0); }).forEach(function(r){
      if(!isCtrlRow(r)) return;
      var p = ctrlPayload(r);
      if(!p || p.t !== "sessionSum" || !p.p) return;
      if(!groups[p.p]){ groups[p.p] = {total: Number(p.n) || 0, parts:{}}; order.push(p.p); }
      groups[p.p].parts[p.i] = String(p.d == null ? "" : p.d);
    });
    var out = [];
    order.forEach(function(pid){
      var g = groups[pid], str = "", ok = true;
      for(var i = 0; i < g.total; i++){
        if(g.parts[i] === undefined){ ok = false; break; }
        str += g.parts[i];
      }
      if(!ok) return;
      try {
        var rec = JSON.parse(str);
        if(rec && rec.sessionId && Array.isArray(rec.students)) out.push(rec);
      } catch(e){}
    });
    return out;
  }
  function mergeTermRecords(localList, cloudList){
    var map = {}, order = [];
    (localList || []).concat(cloudList || []).forEach(function(r){
      if(!r || !r.sessionId) return;
      if(!map[r.sessionId]) order.push(r.sessionId);
      map[r.sessionId] = r;
    });
    return order.map(function(k){ return map[k]; });
  }
  function computeTermSummary(records, termFilter, courseFilter){
    var termSet = {}, courseSet = {};
    var dedup = mergeTermRecords(records, []);
    dedup.forEach(function(r){
      var tm = trim(r.term || "");
      if(tm) termSet[tm] = true;
    });
    var tf = trim(termFilter || "");
    var cf = trim(courseFilter || "");
    var byTerm = dedup.filter(function(r){ return !tf || tf === "全部" || trim(r.term || "") === tf; });
    byTerm.forEach(function(r){
      var code = trim(r.course || "");
      if(code && !courseSet[code]) courseSet[code] = trim(r.courseName || code);
    });
    var matched = byTerm.filter(function(r){ return !cf || cf === "全部" || trim(r.course || "") === cf; });
    var totalQuestions = 0;
    var stuMap = {};
    matched.forEach(function(rec){
      var qCount = Number(rec.totalQ) || 0;
      totalQuestions += qCount;
      (rec.students || []).forEach(function(s){
        var sid = trim(s.s || s.学号 || "");
        if(!sid) return;
        var acc = stuMap[sid];
        if(!acc){
          acc = stuMap[sid] = {
            学号: sid, 姓名: trim(s.n || s.姓名 || ""), 课次: 0,
            正常: 0, 请假: 0, 迟到: 0, 早退: 0, 缺勤: 0, 其他: 0,
            总题数: 0, 已答题数: 0, 已评分题数: 0, 答对题数: 0
          };
        }
        if(trim(s.n || s.姓名 || "")) acc.姓名 = trim(s.n || s.姓名 || "");
        acc.课次++;
        var st = STATUS.indexOf(s.st || s.状态) > -1 ? (s.st || s.状态) : "正常";
        acc[st]++;
        acc.总题数 += qCount;
        acc.已答题数 += Number(s.a) || 0;
        acc.已评分题数 += Number(s.g) || 0;
        acc.答对题数 += Number(s.o) || 0;
      });
    });
    var students = Object.keys(stuMap).sort().map(function(sid){
      var a = stuMap[sid];
      a.未答题数 = Math.max(0, a.总题数 - a.已答题数);
      a.出勤率 = a.课次 > 0 ? Math.round((a.正常 + a.迟到 + a.早退) * 100 / a.课次) : 0;
      a.答题正确率 = a.已评分题数 > 0 ? Math.round(a.答对题数 * 100 / a.已评分题数) : null;
      return a;
    });
    return {
      sessions: matched.length,
      totalQuestions: totalQuestions,
      students: students,
      terms: Object.keys(termSet).sort(),
      courses: Object.keys(courseSet).sort().map(function(code){ return {code: code, name: courseSet[code]}; })
    };
  }
  function termSummaryCsv(summary){
    var lines = ["学号,姓名,课次,正常,请假,迟到,早退,缺勤,其他,出勤率,总题数,已答题数,已评分题数,答对题数,答题正确率"];
    (summary.students || []).forEach(function(s){
      lines.push([
        s.学号, s.姓名, s.课次, s.正常, s.请假, s.迟到, s.早退, s.缺勤, s.其他,
        s.出勤率 + "%", s.总题数, s.已答题数, s.已评分题数, s.答对题数,
        s.答题正确率 == null ? "" : (s.答题正确率 + "%")
      ].map(csvCell).join(","));
    });
    return "﻿" + lines.join("\r\n");
  }
  function openTermSummaryFromModal(){
    var id = liveIdentity();
    if(id && id.role === "teacher"){ openTermSummary(courseTerm(id), id.course || "全部", true); return; }
    var codeEl = byId("cfTeacherCode");
    if(codeEl){
      if(!hasCloud() || !cloud().checkTeacherCode(codeEl.value)){
        toast("请先在上方输入正确的教师口令后再查看学期统计", "warn");
        if(typeof codeEl.focus === "function") codeEl.focus();
        return;
      }
      openTermSummary("", "全部", false);
      return;
    }
    var last = loadLastAttendance();
    openTermSummary(last ? (last.学期 || last.年级 || "") : "", "全部", false);
  }
  function openTermSummary(defaultTerm, defaultCourse, returnToTeacher){
    var localRecs = loadTermRecords();
    var allRecs = localRecs;
    var activeTerm = defaultTerm || "";
    var activeCourse = defaultCourse || "全部";
    function render(){
      var sum0 = computeTermSummary(allRecs, "", "全部");
      if(!activeTerm && sum0.terms.length) activeTerm = sum0.terms[sum0.terms.length - 1];
      var sum = computeTermSummary(allRecs, activeTerm, activeCourse);
      var termOpts = sum0.terms.length ? sum0.terms.map(function(tm){
        return '<option value="' + esc(tm) + '"' + (tm === activeTerm ? " selected" : "") + ">" + esc(tm) + "</option>";
      }).join("") : '<option value="">暂无记录</option>';
      var courseOpts = '<option value="全部"' + (activeCourse === "全部" ? " selected" : "") + ">全部课程</option>" +
        sum.courses.map(function(c){
          return '<option value="' + esc(c.code) + '"' + (c.code === activeCourse ? " selected" : "") + ">" + esc(c.name + "（" + c.code + "）") + "</option>";
        }).join("");
      var rowsHtml = sum.students.length ? sum.students.map(function(s){
        return "<tr><td>" + esc(s.学号) + "</td><td><b>" + esc(s.姓名) + "</b></td><td>" + s.课次 + "</td>" +
          "<td>" + s.正常 + "</td><td>" + s.请假 + "</td><td>" + s.迟到 + "</td><td>" + s.早退 + "</td><td>" + s.缺勤 + "</td><td>" + s.其他 + "</td>" +
          "<td>" + s.出勤率 + "%</td><td>" + s.总题数 + "</td><td>" + s.已答题数 + "</td><td>" + s.答对题数 + "</td>" +
          "<td>" + (s.答题正确率 == null ? "—" : (s.答题正确率 + "%")) + "</td></tr>";
      }).join("") : '<tr><td colspan="14" class="cf-empty">暂无已结算课次（教师结束课程并生成考勤名单后会自动累加）</td></tr>';
      var body =
        '<div class="cf-inline-form">' +
          '<label class="cf-field"><span>学期</span><select id="cfSumTerm">' + termOpts + '</select></label>' +
          '<label class="cf-field"><span>课程</span><select id="cfSumCourse">' + courseOpts + '</select></label>' +
        '</div>' +
        '<p class="cf-sub">共 <b>' + sum.sessions + '</b> 节课 · <b>' + sum.students.length + '</b> 名学生 · 累计 <b>' + sum.totalQuestions + '</b> 道随堂题。出勤率 = (正常+迟到+早退)÷课次；答题正确率 = 答对题数÷已评分已答题数（换设备无答案键的题目不计入分母）。</p>' +
        '<div class="cf-table-scroll"><table class="cf-table"><thead><tr>' +
          '<th>学号</th><th>姓名</th><th>课次</th><th>正常</th><th>请假</th><th>迟到</th><th>早退</th><th>缺勤</th><th>其他</th><th>出勤率</th><th>总题数</th><th>已答</th><th>答对</th><th>正确率</th>' +
        '</tr></thead><tbody>' + rowsHtml + '</tbody></table></div>';
      var foot =
        '<button type="button" class="cf-btn ghost" id="cfSumCsv">导出 CSV</button>' +
        '<button type="button" class="cf-btn ghost" id="cfSumJson">导出 JSON</button>' +
        '<button type="button" class="cf-btn danger" id="cfSumClear">清空本学期本机记录</button>' +
        '<button type="button" class="cf-btn" data-cf-modal="' + (returnToTeacher ? "liveBack" : "exitToEntry") + '">' + (returnToTeacher ? "返回教师端" : "返回入口") + '</button>';
      openModal("学期考勤与答题汇总", body, foot);
      var tSel = byId("cfSumTerm"), cSel = byId("cfSumCourse");
      if(tSel) tSel.onchange = function(){ activeTerm = this.value; activeCourse = "全部"; render(); };
      if(cSel) cSel.onchange = function(){ activeCourse = this.value; render(); };
      var csvBtn = byId("cfSumCsv");
      if(csvBtn) csvBtn.onclick = function(){
        if(!sum.students.length){ toast("暂无可导出数据", "warn"); return; }
        downloadFile("学期汇总-" + (activeTerm || "all") + "-" + (activeCourse || "all") + "-" + todayStr() + ".csv", termSummaryCsv(sum), "text/csv");
        toast("已导出学期汇总 CSV");
      };
      var jsonBtn = byId("cfSumJson");
      if(jsonBtn) jsonBtn.onclick = function(){
        if(!sum.students.length){ toast("暂无可导出数据", "warn"); return; }
        downloadFile("学期汇总-" + (activeTerm || "all") + "-" + (activeCourse || "all") + "-" + todayStr() + ".json", JSON.stringify({学期:activeTerm, 课程:activeCourse, 统计:sum}, null, 2), "application/json");
        toast("已导出学期汇总 JSON");
      };
      var clrBtn = byId("cfSumClear");
      if(clrBtn) clrBtn.onclick = function(){
        if(!activeTerm){ toast("暂无可清空的学期", "warn"); return; }
        if(!confirm("确定清空本机保存的「" + activeTerm + "」学期记录吗？（不影响云端已同步的历史汇总）")) return;
        allRecs = loadTermRecords().filter(function(r){ return trim(r.term || "") !== activeTerm; });
        saveTermRecords(allRecs);
        activeCourse = "全部";
        toast("已清空本机「" + activeTerm + "」记录");
        render();
      };
    }
    render();
    if(hasCloud() && typeof cloud().fetchCatalogRows === "function"){
      cloud().fetchCatalogRows().then(function(rows){
        var cloudRecs = parseSessionSummaryChunks(rows);
        if(!cloudRecs.length) return;
        allRecs = mergeTermRecords(localRecs, cloudRecs);
        if(byId("cfSumTerm")) render();
      }).catch(function(){});
    }
  }
  /* 直接删除当前课程（不生成考勤名单）：用于刚创建的空课程或尚未发布签到的课程 */
  function deleteCurrentCourse(id, why, nextRole){
    cancelRosterPublish();
    sendControl({t:"ended", id:"del" + Date.now(), courseCreatedAt:id.courseCreatedAt || ""}).catch(function(){});
    cleanupCourseCloud(id);
    state.live.ended = true;
    cloud().clearIdentity();
    unlockIdentity();
    stopLiveSync();
    clearLocalCourse(id.room);
    closeModal();
    openLiveEntry(nextRole === "" ? undefined : (nextRole || "teacher"));
    toast("课程已删除并退出（" + why + "）");
  }
  function renderAttendanceModal(att, title){
    var rows = att.记录 || [];
    var normal = rows.filter(function(r){ return r.状态 === "正常"; }).length;
    var late = rows.filter(function(r){ return r.状态 === "迟到"; }).length;
    var leave = rows.filter(function(r){ return r.状态 === "请假"; }).length;
    var absent = rows.filter(function(r){ return r.状态 === "缺勤"; }).length;
    var other = rows.length - normal - late - leave - absent;
    var tm = att.学期 || att.年级 || "";
    var body = '<p class="cf-sub">' + esc(tm ? tm + " · " : "") + esc(att.课程 || "") +
      (att.课程号 ? " · 课程号 " + esc(att.课程号) : "") +
      (att.教师 ? " · 教师 " + esc(att.教师) : "") +
      (att.签到 ? " · 签到 " + esc(att.签到) : "") + '</p>' +
      '<p class="cf-sub">共 ' + rows.length + ' 人：正常 ' + normal + ' / 迟到 ' + late + ' / 请假（正常缺课）' + leave + ' / 缺勤（逃课/未请假）' + absent +
      (other ? (' / 其他 ' + other) : '') +
      (att.本节题数 ? (' · 本节随堂题 ' + att.本节题数 + ' 道（已累计至学期统计）') : '') + '</p>' +
      '<div class="cf-table-scroll"><table class="cf-table"><thead><tr><th>学号</th><th>姓名</th><th>状态</th><th>备注</th></tr></thead><tbody>' +
      rows.map(function(r){
        var label = r.状态 === "正常" ? "正常（已签到）"
          : r.状态 === "迟到" ? "迟到"
          : r.状态 === "请假" ? "请假（正常缺课）"
          : r.状态 === "缺勤" ? "缺勤（逃课/未请假）"
          : r.状态;
        return "<tr><td>" + esc(r.学号) + "</td><td>" + esc(r.姓名) + "</td><td>" + esc(label) + "</td><td>" + esc(r.备注) + "</td></tr>";
      }).join("") + "</tbody></table></div>";
    openModal(title || "考勤名单", body,
      '<button type="button" class="cf-btn ghost" data-cf-modal="downloadAttendance">下载考勤名单 JSON</button>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="termSummary">查看学期统计汇总</button>' +
      '<button type="button" class="cf-btn" data-cf-modal="exitToEntry">返回入口</button>');
  }
  function showLastAttendance(){
    var att = loadLastAttendance();
    if(!att){ toast("暂无上次考勤名单", "warn"); return; }
    renderAttendanceModal(att, "上次考勤名单（" + (att.课程号 || "") + "）");
  }
  function endCourse(){
    var id = liveIdentity();
    if(!id || id.role !== "teacher"){ toast("仅教师可结束课程", "warn"); return; }
    var sg = latestSignin();
    var roster = currentTeacherRoster();
    if(!sg || !roster.length){
      var why = !roster.length ? "名单为空" : "尚未发布签到";
      if(confirm("当前课程" + why + "，无法生成考勤名单。是否直接删除该课程并退出？")) deleteCurrentCourse(id, why, "teacher");
      return;
    }
    var endBtn = document.querySelector('#cfModal [data-cf-modal="endCourse"]');
    if(endBtn){ endBtn.disabled = true; endBtn.textContent = "结算考勤与答题…"; }
    var lt = latestLateCheck();
    var rows = roster.map(function(s){
      var st = settleAttendanceStatus(s, sg, lt);
      return {序号:s.序号, 学号:s.学号, 姓名:s.姓名, 专业:s.专业, 状态:st, 备注:s.备注 || ""};
    });
    roster.forEach(function(s, i){ s.状态 = rows[i].状态; });
    state.roster.更新时间 = new Date().toLocaleString("zh-CN");
    saveLocal();
    var minTs = id.courseCreatedAt ? (Date.parse(id.courseCreatedAt) - 5000) : 0;
    function inSession(item){
      if(!(isFinite(minTs) && minTs > 0) || !item || !item.created_at) return true;
      var ts = Date.parse(item.created_at);
      return !isFinite(ts) || ts >= minTs;
    }
    var quizPromise = hasCloud()
      ? collectQuestionsAll().then(function(qs){
          var curQs = (qs || []).filter(inSession);
          return collectAnswersAll(curQs).then(function(col){
            return { questions: curQs, answers: col.rows || [], failed: col.failed.length > 0 };
          });
        }).catch(function(){ return { questions: [], answers: [], failed: true }; })
      : Promise.resolve({ questions: [], answers: [], failed: false });
    quizPromise.then(function(quiz){
      var tm = courseTerm(id);
      var sessRec = buildSessionRecord({
        sessionId: (id.room || "room") + "|" + (id.courseCreatedAt || sg.id || Date.now()),
        term: tm,
        course: id.course || "",
        courseName: id.courseName || state.roster.课程 || "",
        teacher: id.teacher || id.nickname,
        room: id.room,
        date: todayStr(),
        attendanceRows: rows,
        questions: quiz.questions,
        answers: quiz.answers
      });
      saveTermRecord(sessRec);
      publishSessionSummary(sessRec);
      var att = {
        课程: id.courseName || state.roster.课程 || "", 学期: tm, 年级: tm, 课程号: id.course || "", 教师: id.teacher || id.nickname,
        签到: sg.id, 本节题数: sessRec.totalQ, 生成时间: new Date().toLocaleString("zh-CN"), 记录: rows
      };
      saveLastAttendance(att);
      cancelRosterPublish();
      sendControl({t:"ended", id:sg.id, courseCreatedAt:id.courseCreatedAt || ""}).catch(function(){});
      // 退出即删除当前活跃课程；学期统计已独立留存（localStorage + __catalog__ sessionSum 分片）
      cleanupCourseCloud(id);
      state.live.ended = true;
      cloud().clearIdentity();
      unlockIdentity();
      stopLiveSync();
      clearLocalCourse(id.room);
      var normal = rows.filter(function(r){ return r.状态 === "正常"; }).length;
      var late = rows.filter(function(r){ return r.状态 === "迟到"; }).length;
      var leave = rows.filter(function(r){ return r.状态 === "请假"; }).length;
      var absent = rows.filter(function(r){ return r.状态 === "缺勤"; }).length;
      renderAttendanceModal(att, "考勤名单 · 课程已结束（已退出教师端）");
      toast("已生成考勤名单并累计学期统计（正常 " + normal + " / 迟到 " + late + " / 请假 " + leave + " / 缺勤 " + absent + (quiz.failed ? "；部分答题汇总读取失败" : ("；随堂题 " + sessRec.totalQ + " 道")) + "）");
    });
  }
  function downloadAttendance(){
    var att = state.live.attendance;
    if(!att){ toast("暂无考勤名单", "warn"); return; }
    downloadFile("考勤名单-" + (att.课程号 || "course") + "-" + todayStr() + ".json", JSON.stringify(att, null, 2), "application/json");
    toast("已下载考勤名单");
  }
  function computeNonResponders(qid, rows, roster){
    roster = roster || [];
    var answered = {};
    (rows || []).forEach(function(r){
      var sid = sidFromDisplay(r.display_name, roster);
      if(sid) answered[sid] = true;
      else if(trim(r.display_name)) answered["n:" + trim(r.display_name)] = true;
    });
    var non = [], leave = [], done = [];
    roster.forEach(function(s){
      var sid = String(s.学号);
      if(s.状态 === "请假"){ leave.push(s); return; }
      if(answered[sid] || answered["n:" + trim(s.姓名)]) done.push(s);
      else non.push(s);
    });
    return {non:non, leave:leave, done:done};
  }
  function showNonResponders(qid){
    var id = liveIdentity();
    if(!id || id.role !== "teacher"){ toast("仅教师可查看", "warn"); return; }
    if(state.rosterRoom !== id.room) bindRoster(id.room, id.courseName);
    Promise.all([cloud().fetchAnswers(qid), collectQuestionsAll()]).then(function(res){
      var rows = res[0] || [], list = res[1] || [];
      var q = null;
      list.forEach(function(x){ if(String(x.id) === String(qid)) q = x; });
      var pq = q ? parseQuestion(q.options) : {duration:0, deadline:0, options:[]};
      var r = computeNonResponders(qid, rows, state.roster.学生);
      var expired = pq.deadline ? serverNow() > pq.deadline : false;
      var body = '<p class="cf-sub">题目 #' + esc(qid) + (q ? " · " + esc(q.stem) : "") +
        (pq.deadline ? " · " + (expired ? "已截止" : ("剩余 " + Math.max(0, Math.ceil((pq.deadline - serverNow()) / 1000)) + " 秒")) : "") +
        " · 已作答 " + r.done.length + " 人</p>" +
        '<h4 class="cf-h4">未作答 ' + r.non.length + ' 人（名单内、未请假、未提交答案）</h4>' +
        (r.non.length ? '<div class="cf-live-list">' + r.non.map(function(s){
          return '<div class="cf-dm-row"><span class="cf-dm-nick">' + esc(s.姓名) + '</span><span class="cf-dm-text">' + esc(s.学号) + "</span></div>";
        }).join("") + "</div>" : '<div class="cf-empty">全部已作答</div>') +
        (r.leave.length ? '<p class="cf-sub">请假 ' + r.leave.length + ' 人（不计入未作答）：' + esc(r.leave.map(function(s){ return s.姓名; }).join("、")) + "</p>" : "");
      openModal("未作答名单", body, '<button type="button" class="cf-btn ghost" data-cf-modal="liveBack">返回教师端</button>');
    }).catch(function(err){ toast((err && err.message) || "读取失败", "warn"); });
  }
  function syncBannerBox(){
    var m = state.modal;
    if(!m || m.hidden) return null;
    var body = m.querySelector(".cf-modal-body");
    if(!body || !body.querySelector(".cf-live-head")) return null;
    var el = byId("cfSyncBanner");
    if(!el){
      el = document.createElement("div");
      el.id = "cfSyncBanner";
      el.className = "cf-sync-banner";
      el.innerHTML = '<span>课堂同步连续失败，已暂停。请检查网络。</span>' +
        '<button type="button" class="cf-btn ghost" data-cf-modal="liveRetry">重试</button>';
      body.insertBefore(el, body.firstChild);
    }
    return el;
  }
  function showSyncBanner(){ syncBannerBox(); }
  function hideSyncBanner(){
    var el = byId("cfSyncBanner");
    if(el && el.parentNode) el.parentNode.removeChild(el);
  }
  function syncFailed(which){
    if(!state.live.fail) state.live.fail = {dm:0, q:0};
    state.live.fail[which]++;
    if(state.live.fail[which] >= 3 && !state.live.degraded){
      state.live.degraded = true;
      stopLiveSync();
      showSyncBanner();
      toast("课堂同步已中断，请检查网络后重试", "warn");
    }
  }
  function startPollers(id){
    state.live.dmStop = cloud().poll(function(){
      return cloud().fetchDanmaku(state.live.lastDm).then(function(rows){
        state.live.fail.dm = 0;
        handleDanmakuRows(rows, id);
        checkCourseActive(false);
      });
    }, cloud().config.pollMs, function(){ syncFailed("dm"); });
    state.live.qStop = cloud().poll(function(){
      return cloud().fetchQuestions(state.live.lastQ).then(function(rows){
        state.live.fail.q = 0;
        handleQuestionRows(rows, id);
      });
    }, cloud().config.pollMs, function(){ syncFailed("q"); });
  }
  function startLiveSync(){
    stopLiveSync();
    var id = liveIdentity();
    if(!id || !hasCloud()) return;
    var token = ++state.live.startToken;
    state.live.fail = {dm:0, q:0};
    state.live.degraded = false;
    state.live.seeding = true;
    hideSyncBanner();
    Promise.all([
      seedDanmakuCursor(id.room)
        .then(function(x){ return {ok:true, id:x.id, last:x.last}; })
        .catch(function(){ return {ok:false, id:0, last:null}; }),
      seedCursor(function(n){ return cloud().fetchQuestions(n); }, 100)
        .then(function(x){ return {ok:true, id:x.id, last:x.last}; })
        .catch(function(){ return {ok:false, id:0, last:null}; })
    ]).then(function(seeds){
      if(token !== state.live.startToken) return;
      state.live.seeding = false;
      var cur = liveIdentity();
      if(!cur) return;
      if(!seeds[0].ok || !seeds[1].ok){
        state.live.degraded = true;
        showSyncBanner();
        toast("无法读取课堂进度，请检查网络后重试", "warn");
        return;
      }
      state.live.lastDm = seeds[0].id || 0;
      state.live.lastQ = seeds[1].id || 0;
      state.live.lastQuestion = seeds[1].last || null;
      if(cur.role === "student" && state.live.lastQuestion) showIncomingQuestion(state.live.lastQuestion);
      startPollers(cur);
      state.live.running = true;
      startHeartbeat(cur);
      var hyd = hydrateControls(token, cur.room);
      // 先等待控制消息回放完成再渲染历史弹幕，避免已隐藏弹幕首屏闪烁
      Promise.all([hyd, collectRecentChat(100, 5).catch(function(){ return []; })]).then(function(res){
        var rows = res[1];
        if(token !== state.live.startToken || !rows || !rows.length) return;
        rows.forEach(pushChatRow);
        if(cur.role === "teacher") refreshTeacherDmList();
        else refreshStudentDanmaku();
      }).catch(function(){});
    });
  }
  function refreshOnVisible(){
    if(typeof document === "undefined" || document.visibilityState !== "visible") return;
    var id = liveIdentity();
    if(!id || !hasCloud()) return;
    if(state.live.degraded){ startLiveSync(); return; }
    if(!state.live.running || state.live.seeding) return;
    var token = state.live.startToken, room0 = id.room;
    checkCourseActive(false);
    if(id.role === "student") sendPresence();
    cloud().fetchDanmaku(state.live.lastDm).then(function(rows){
      if(token !== state.live.startToken) return;
      var cur = liveIdentity();
      if(!cur || cur.room !== room0) return;
      handleDanmakuRows(rows, cur);
    }).catch(function(){});
    cloud().fetchQuestions(state.live.lastQ).then(function(rows){
      if(token !== state.live.startToken) return;
      var cur = liveIdentity();
      if(!cur || cur.room !== room0) return;
      handleQuestionRows(rows, cur);
    }).catch(function(){});
  }
  document.addEventListener("visibilitychange", refreshOnVisible);
  function refreshTeacherDmList(){
    var box = byId("cfLiveDmList");
    if(!box) return;
    var rows = state.live.chat.slice(-100).reverse();
    box.innerHTML = rows.length ? rows.map(function(r){
      return '<div class="cf-dm-row"><span class="cf-dm-nick">' + esc(r.nickname) + "</span>" +
        '<span class="cf-dm-text">' + esc(r.content) + "</span>" +
        (!isHiddenDm(r) ? '<button type="button" class="cf-dm-hide" data-hide="' + r.id + '">隐藏</button>' : '<span class="cf-dm-hidden">已隐藏</span>') +
        "</div>";
    }).join("") : '<div class="cf-empty">暂无弹幕</div>';
  }
  function refreshTeacherQuestions(){
    var qbox = byId("cfLiveQuestionList");
    if(!qbox) return;
    collectQuestionsAll().then(function(all){
      var rows = all.slice(-100).reverse();
      qbox.innerHTML = rows.length ? rows.map(function(r){
        var pq = parseQuestion(r.options);
        var metaHtml = pq.deadline ? ('<span class="cf-sub cf-q-count" data-deadline="' + pq.deadline + '">' + fmtRemain(pq.deadline) + "</span>") : "";
        return '<div class="cf-q-row"><b>#' + r.id + " " + esc(r.stem) + "</b>" + metaHtml +
          '<span class="cf-sub">' + pq.options.map(function(o, i){ return "ABCD"[i] + ". " + esc(o); }).join(" · ") + "</span>" +
          '<button type="button" class="cf-btn ghost" data-stats="' + r.id + '">答题统计</button>' +
          '<button type="button" class="cf-btn ghost" data-nonresp="' + r.id + '">未作答名单</button>' +
          '<button type="button" class="cf-btn ghost" data-withdraw="' + r.id + '">撤回</button></div>';
      }).join("") : '<div class="cf-empty">暂无已发布题目</div>';
    }).catch(function(){});
  }
  function refreshTeacherList(){
    var m = state.modal;
    if(!m || m.hidden) return;
    refreshTeacherDmList();
    refreshTeacherQuestions();
  }
  function refreshStudentDanmaku(){
    var box = byId("cfLiveDmFeed");
    if(!box) return;
    var rows = state.live.chat.filter(function(r){ return !isHiddenDm(r); }).slice(-100).reverse();
    box.innerHTML = rows.length ? rows.map(function(r){
      var mine = state.live.ownDmIds[r.id];
      return '<div class="cf-dm-row' + (mine ? " cf-dm-mine" : "") + '"><span class="cf-dm-nick">' + esc(r.nickname) + "</span>" +
        '<span class="cf-dm-text">' + esc(r.content) + "</span></div>";
    }).join("") : '<div class="cf-empty">暂无弹幕，发一条试试</div>';
  }
  function startLiveTick(){
    stopLiveTick();
    state.live.tickTimer = setInterval(tickLive, 1000);
    tickLive();
  }
  function stopLiveTick(){
    if(state.live.tickTimer){ clearInterval(state.live.tickTimer); state.live.tickTimer = null; }
  }
  function tickLive(){
    var m = state.modal;
    if(!m || m.hidden){ stopLiveTick(); return; }
    Array.prototype.forEach.call(m.querySelectorAll("[data-deadline]"), function(el){
      el.textContent = fmtRemain(Number(el.getAttribute("data-deadline")) || 0);
    });
    var qbox = byId("cfLiveQuestion");
    if(qbox && state.live.currentQMeta && state.live.currentQMeta.deadline && serverNow() > state.live.currentQMeta.deadline){
      Array.prototype.forEach.call(qbox.querySelectorAll(".cf-q-opt"), function(b){ b.disabled = true; });
    }
    checkCourseActive(false);
    if(byId("cfOnlineCount")) renderPresence();
    if(byId("cfSigninBox") || byId("cfLateBox")){
      var id = liveIdentity();
      if(id && id.role === "teacher"){ renderPresence(); renderTeacherSignin(); renderTeacherLateCheck(); }
      else if(id && id.role === "student"){ renderStudentSignin(); renderStudentLateCheck(); }
    }
  }
  function openLivePanel(){
    var id = liveIdentity();
    if(!id) return openLiveEntry();
    if(id.role === "teacher") openTeacherPanel(id);
    else openStudentPanel(id);
  }
  function openTeacherPanel(id){
    var body =
      '<div class="cf-live-head"><span class="cf-badge teacher">教师端</span> ' + courseHeaderHtml(id) +
      ' <span id="cfOnlineCount" class="cf-online">在线 0 人</span>' +
      ' <button type="button" class="cf-btn ghost" data-cf-modal="liveSwitch">切换身份</button></div>' +
      '<div class="cf-sub" id="cfOnlineList"></div>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="rosterManage">名单管理 / 导入名单（' + state.roster.学生.length + ' 人）</button>' +
      ' <button type="button" class="cf-btn ghost" data-cf-modal="termSummary">学期统计汇总</button>' +
      '<h4 class="cf-h4">签到</h4>' +
      '<div class="cf-inline-form"><label class="cf-field"><span>签到时长（秒，1–5 分钟）</span><input id="cfSigninDur" type="number" min="60" max="300" value="60"></label>' +
      '<button type="button" class="cf-btn" data-cf-modal="signinPublish">发布签到（0/2）</button></div>' +
      '<div id="cfSigninBox" class="cf-live-list"><div class="cf-empty">尚未发布签到（每节课最多发布 2 次，时长 1–5 分钟）</div></div>' +
      '<div class="cf-inline-form"><label class="cf-field"><span>迟到确认时长（秒，1–5 分钟）</span><input id="cfLateDur" type="number" min="60" max="300" value="60"></label>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="latePublish">发布迟到确认</button></div>' +
      '<div id="cfLateBox" class="cf-live-list"><div class="cf-empty">尚未发布迟到确认（课程末尾可发布，已正常签到的学生无法点击）</div></div>' +
      '<h4 class="cf-h4">发布随堂题</h4>' +
      '<label class="cf-field"><span>题干</span><textarea id="cfQStem" rows="2" maxlength="500" placeholder="例如：需求分析阶段的核心产出是什么？"></textarea></label>' +
      '<label class="cf-field"><span>选项（每行一个，A/B/C/D）</span><textarea id="cfQOpts" rows="4" placeholder="需求规格说明书&#10;项目计划&#10;测试报告&#10;用户手册"></textarea></label>' +
      '<div class="cf-inline-form"><label class="cf-field"><span>正确答案</span><select id="cfQAnswer"><option value="0">A</option><option value="1">B</option><option value="2">C</option><option value="3">D</option></select></label>' +
      '<label class="cf-field"><span>限时（秒）</span><input id="cfQDur" type="number" min="5" max="3600" value="60"></label></div>' +
      '<button type="button" class="cf-btn" data-cf-modal="livePublish">发布题目</button>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="archiveCollect">归档本堂课</button>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="endCourse" title="结束即退出课程，并删除该课程及其云端数据与本机名单">结束课程并生成考勤名单（退出并删除课程）</button>' +
      '<h4 class="cf-h4">弹幕管理</h4><div id="cfLiveDmList" class="cf-live-list"><div class="cf-empty">加载中…</div></div>' +
      '<h4 class="cf-h4">已发布题目</h4><div id="cfLiveQuestionList" class="cf-live-list"><div class="cf-empty">加载中…</div></div>';
    var foot = '<button type="button" class="cf-btn ghost" data-cf-modal="close">关闭</button>';
    openModal("课堂互动 · 教师端", body, foot);
    if(state.live.degraded) showSyncBanner();
    refreshTeacherList();
    startLiveTick();
    renderPresence();
    renderTeacherSignin();
    renderTeacherLateCheck();
    var mb = state.modal.querySelector(".cf-modal-body");
    mb.addEventListener("click", function(e){
      var t = e.target;
      if(t.matches && t.matches("[data-hide]")){
        var hid = Number(t.getAttribute("data-hide"));
        // 云端 update 可能被 RLS 拒绝（真实环境实测报 row-level security policy），因此以 hideDm 控制消息为主要隐藏手段，update 仅作尽力同步
        state.live.hiddenDm[hid] = true;
        state.live.chat.forEach(function(r){ if(Number(r.id) === hid) r.visible = false; });
        refreshTeacherDmList();
        cloud().hideDanmaku(hid).catch(function(){ return null; }).then(function(){
          return sendControl({t:"hideDm", id:hid}).then(function(){
            toast("已隐藏该弹幕");
          }).catch(function(err){ toast((err && err.message) || "隐藏失败", "warn"); });
        });
      }
      if(t.matches && t.matches("[data-withdraw]")){
        var wid = Number(t.getAttribute("data-withdraw"));
        cloud().withdrawQuestion(wid).then(function(){
          sendControl({t:"withdrawQ", id:wid}).catch(function(){});
          toast("题目已撤回");
          refreshTeacherList();
        }).catch(function(err){ toast(err.message, "warn"); });
      }
      if(t.matches && t.matches("[data-stats]")) showStats(t.getAttribute("data-stats"));
      if(t.matches && t.matches("[data-nonresp]")) showNonResponders(t.getAttribute("data-nonresp"));
    });
  }
  function answerCsv(qid, q, opts, s){
    var lines = ["题目ID,题干,正确答案,选项,人数,占比,是否正确答案,总作答,有效作答,无效作答,正确率"];
    var keyLetter = s.answerIndex >= 0 ? "ABCD"[s.answerIndex] : "";
    var rate = s.correctRate == null ? "" : s.correctRate + "%";
    opts.forEach(function(o, i){
      lines.push([
        qid,
        q ? q.stem : "",
        keyLetter,
        "ABCD"[i] + ". " + o,
        s.counts[i],
        s.percentages[i] + "%",
        s.answerIndex === i ? "是" : "",
        s.total, s.valid, s.invalid, rate
      ].map(csvCell).join(","));
    });
    return "﻿" + lines.join("\r\n");
  }
  function showStats(qid){
    var id = liveIdentity();
    var room = id ? id.room : (cloud() ? cloud().config.defaultRoom : "ISAD");
    Promise.all([
      cloud().fetchAnswers(qid),
      collectQuestionsAll()
    ]).then(function(res){
      var rows = res[0] || [];
      var list = res[1] || [];
      var q = null;
      list.forEach(function(x){ if(String(x.id) === String(qid)) q = x; });
      var opts = q ? parseOptions(q.options) : [];
      var s = computeAnswerStats(rows, opts.length || 4, answerKeyOf(room, qid));
      var roster = currentTeacherRoster();
      var nr = computeNonResponders(qid, rows, roster);
      var nrLine = roster.length ? ('<p class="cf-sub">未作答 ' + nr.non.length + ' 人' + (nr.leave.length ? '（另有请假 ' + nr.leave.length + ' 人）' : '') + (nr.non.length ? '：' + esc(nr.non.map(function(x){ return x.姓名; }).join("、")) : "") + '</p>') : "";
      if(!s.total){
        openModal("答题统计",
          '<p class="cf-sub">题目 #' + esc(qid) + (q ? " · " + esc(q.stem) : "") + "</p>" +
          '<div class="cf-empty">暂无作答，学生答题后会出现在这里。</div>' + nrLine,
          '<button type="button" class="cf-btn ghost" data-cf-modal="liveBack">返回教师端</button>');
        return;
      }
      var rateLine;
      if(!s.valid){
        rateLine = '<p class="cf-sub">暂无可计分的有效作答（所有作答均为无效选项）。</p>';
      } else if(s.correctRate == null){
        rateLine = '<p class="cf-sub">正确答案未知：仅在本机发布过该题时可计算正确率。</p>';
      } else {
        rateLine = '<p class="cf-sub">正确率：<b class="cf-answer-correct">' + s.correctRate + "%</b>（正确选项 " + "ABCD"[s.answerIndex] + "）</p>";
      }
      var optHtml = opts.map(function(o, i){
        return '<div class="cf-answer-opt' + (s.answerIndex === i ? " correct" : "") + '">' +
          '<span class="cf-opt-label">' + "ABCD"[i] + "</span>" +
          '<span class="cf-opt-text">' + esc(o) + "</span>" +
          '<span class="cf-opt-count">' + s.counts[i] + " 人 · " + s.percentages[i] + "%" +
          (s.answerIndex === i ? " · ✓ 正确" : "") + "</span></div>";
      }).join("");
      var dupLine = s.duplicates
        ? '<p class="cf-sub">重复作答：同一昵称多答 ' + s.duplicates + " 人次（按全部有效作答统计）。</p>"
        : "";
      var body = '<p class="cf-sub">题目 #' + esc(qid) + (q ? " · " + esc(q.stem) : "") +
        " · 共 " + s.total + " 份作答（有效 " + s.valid + "，无效 " + s.invalid + "）</p>" +
        rateLine + '<div class="cf-answer-list">' + optHtml + "</div>" + dupLine + nrLine +
        '<div class="cf-live-list">' + rows.slice(-20).map(function(r){
          var c = parseInt(r.choice, 10);
          return '<div class="cf-dm-row"><span class="cf-dm-nick">' + esc(r.display_name) + "</span>" +
            '<span class="cf-dm-text">' + (c >= 0 && c < opts.length ? "ABCD"[c] : "无效") + "</span></div>";
        }).join("") + "</div>";
      var foot = '<button type="button" class="cf-btn ghost" data-cf-modal="liveBack">返回教师端</button>' +
        '<button type="button" class="cf-btn" id="cfExportStats">导出 CSV</button>';
      openModal("答题统计", body, foot);
      var btn = byId("cfExportStats");
      if(btn) btn.onclick = function(){
        var name = "答题统计-题目" + qid + "-" + new Date().toISOString().slice(0, 10) + ".csv";
        downloadFile(name, answerCsv(qid, q, opts, s), "text/csv");
        toast("已导出 " + name);
      };
    }).catch(function(err){ toast(err.message, "warn"); });
  }
  function openStudentPanel(id){
    var body =
      '<div class="cf-live-head"><span class="cf-badge">学生端</span> ' + courseHeaderHtml(id) + ' · ' + esc(id.nickname) +
        (id.sid ? "（" + esc(id.sid) + "）" : "") + '</div>' +
      '<div id="cfSigninBox" class="cf-live-list"></div>' +
      '<div id="cfLateBox" class="cf-live-list"></div>' +
      '<label class="cf-field"><span>发送弹幕到教师端</span><input id="cfLiveDmText" type="text" maxlength="200" placeholder="输入弹幕，回车发送"></label>' +
      '<button type="button" class="cf-btn" data-cf-modal="liveSend">发送弹幕</button>' +
      '<h4 class="cf-h4">课堂弹幕（与教师端、其他同学互通）</h4><div id="cfLiveDmFeed" class="cf-live-list"><div class="cf-empty">加载中…</div></div>' +
      '<h4 class="cf-h4">当前题目</h4><div id="cfLiveQuestion" class="cf-q-card"><div class="cf-empty">等待教师发布题目…</div></div>' +
      '<p class="cf-sub">弹幕、题目与签到每 2 秒自动同步；进入课堂后身份已锁定（学号/姓名不可更改）。</p>';
    openModal("课堂互动 · 学生端", body, '<button type="button" class="cf-btn ghost" data-cf-modal="close">关闭</button>');
    if(state.live.degraded) showSyncBanner();
    refreshStudentDanmaku();
    renderStudentSignin();
    renderStudentLateCheck();
    state.live.currentQ = 0;
    if(state.live.lastQuestion) showIncomingQuestion(state.live.lastQuestion);
    var f = byId("cfLiveDmText");
    f.addEventListener("keydown", function(e){ if(e.key === "Enter"){ e.preventDefault(); sendLive(); } });
    startLiveTick();
  }
  function sendLive(){
    var f = byId("cfLiveDmText");
    if(!f || !f.value.trim()){ toast("请输入弹幕内容", "warn"); return; }
    var text = f.value.trim();
    cloud().sendDanmaku(text).then(function(rows){
    var row = rows && rows[0];
    // shortcut: 假设云端返回行 id（SDK 返回 representation）；无 id 时轮询可能重复回显一次
    if(row){
      if(row.id != null) state.live.ownDmIds[row.id] = true;
      pushChatRow(row);
    }
    f.value = "";
    var layer = byId("cfDanmaku");
    shoot(text, "own");
    if(!layer || layer.hidden) toast("弹幕已发送");
    refreshStudentDanmaku();
    f.focus();
  }).catch(function(err){ toast(err.message, "warn"); });
  }
  function clearCurrentQuestion(msg){
    state.live.qRenderToken = (state.live.qRenderToken || 0) + 1;
    state.live.currentQ = 0;
    state.live.currentQMeta = null;
    state.live.lastQuestion = null;
    var box = byId("cfLiveQuestion");
    if(box) box.innerHTML = '<div class="cf-empty">' + esc(msg || "题目已被老师撤回") + "</div>";
    var mb = state.modal && state.modal.querySelector(".cf-modal-body");
    if(mb) mb.onclick = null;
  }
  function showIncomingQuestion(q){
    var box = byId("cfLiveQuestion");
    if(!box) return;
    if(state.live.currentQ === q.id) return;
    var renderToken = ++state.live.qRenderToken;
    state.live.currentQ = q.id;
    var pq = parseQuestion(q.options);
    state.live.currentQMeta = {id:q.id, deadline:pq.deadline, duration:pq.duration};
    var expired = pq.deadline && serverNow() > pq.deadline;
    var id = liveIdentity();
    var mine = id && id.role === "student" ? answeredChoice(id, q.id) : null;
    var locked = mine !== null;
    box.innerHTML = '<div class="cf-q-stem">#' + q.id + " " + esc(q.stem) + "</div>" +
      (pq.deadline ? '<div class="cf-q-meta cf-sub" id="cfQLiveTimer" data-deadline="' + pq.deadline + '">' + fmtRemain(pq.deadline) + "</div>" : "") +
      (locked ? '<div class="cf-sub">' + (mine >= 0 ? "已提交答案 " + "ABCD"[mine] + "，" : "") + "每题只能作答一次，不能重复提交或修改。</div>" : "") +
      pq.options.map(function(o, i){
        var cls = "cf-q-opt" + (mine === i ? " picked" : "");
        return '<button type="button" class="' + cls + '" data-answer="' + q.id + ":" + i + '"' + ((expired || locked) ? " disabled" : "") + '>' + "ABCD"[i] + ". " + esc(o) + "</button>";
      }).join("");
    var mb = state.modal && state.modal.querySelector(".cf-modal-body");
    if(!mb) return;
    mb.onclick = function(e){
      var b = e.target.closest ? e.target.closest("[data-answer]") : null;
      if(!b || b.disabled) return;
      var meta = state.live.currentQMeta;
      if(meta && meta.deadline && serverNow() > meta.deadline){ toast("本题已截止，不能作答", "warn"); b.disabled = true; return; }
      var parts = b.getAttribute("data-answer").split(":");
      var qid = parts[0], ci = parseInt(parts[1], 10);
      var cur = liveIdentity();
      if(cur && answeredChoice(cur, qid) !== null){
        toast("你已提交过本题答案，不能修改", "warn");
        if(renderToken === state.live.qRenderToken){ state.live.currentQ = 0; showIncomingQuestion(q); }
        return;
      }
      Array.prototype.forEach.call(box.querySelectorAll(".cf-q-opt"), function(x){ x.disabled = true; });
      cloud().submitAnswer(qid, ci).then(function(){
        if(cur) rememberAnswered(cur, qid, ci);
        toast("已提交答案 " + "ABCD"[ci] + "，不能修改");
        if(renderToken === state.live.qRenderToken){ state.live.currentQ = 0; showIncomingQuestion(q); }
      }).catch(function(err){
        var msg = (err && err.message) || "提交失败";
        if(msg.indexOf("已提交") > -1){
          if(cur) rememberAnswered(cur, qid, -2);
          if(renderToken === state.live.qRenderToken){ state.live.currentQ = 0; showIncomingQuestion(q); }
        } else if(renderToken === state.live.qRenderToken){
          Array.prototype.forEach.call(box.querySelectorAll(".cf-q-opt"), function(x){ x.disabled = false; });
        }
        toast(msg, "warn");
      });
    };
  }

  /* ---------------- 归档流程 ---------------- */
  function collectDanmakuAll(){
    var all = [], cursor = 0, guard = 0;
    function step(){
      return cloud().fetchDanmaku(cursor, 100).then(function(rows){
        if(!rows || !rows.length) return all;
        all = all.concat(rows);
        cursor = rows[rows.length - 1].id;
        if(rows.length < 100 || ++guard >= 10) return all;
        return step();
      });
    }
    return step();
  }
  function collectQuestionsAll(){
    var all = [], cursor = 0, guard = 0;
    function step(){
      return cloud().fetchQuestions(cursor).then(function(rows){
        if(!rows || !rows.length) return all;
        all = all.concat(rows);
        cursor = rows[rows.length - 1].id;
        if(rows.length < 100 || ++guard >= 10) return all;
        return step();
      });
    }
    return step();
  }
  function collectAnswersAll(qs){
    var failed = [];
    return Promise.all(qs.map(function(q){
      return cloud().fetchAnswers(q.id).catch(function(){ failed.push(q.id); return []; });
    })).then(function(arr){
      var out = [];
      arr.forEach(function(rows){ out = out.concat(rows || []); });
      return {rows: out, failed: failed};
    });
  }
  function utf8Size(s){
    try { return new TextEncoder().encode(s).length; } catch(e){ return s.length; }
  }
  function openArchive(){
    var id = liveIdentity();
    if(!id){ toast("请先进入课堂", "warn"); return; }
    if(id.role !== "teacher"){ toast("仅教师可归档本堂课", "warn"); return; }
    var rosterSnapshot = currentTeacherRoster().slice();
    var token = (state.archiveSeq || 0) + 1;
    state.archiveSeq = token;
    openModal("课堂数据归档", '<p class="cf-sub">正在汇总本堂课数据…</p>', '<button type="button" class="cf-btn ghost" data-cf-modal="archiveCancel">取消</button>');
    var room = id.room;
    var minTs = id.courseCreatedAt ? (Date.parse(id.courseCreatedAt) - 5000) : 0;
    function inCurrentSession(row){
      if(!(isFinite(minTs) && minTs > 0)) return true;
      if(!row || !row.created_at) return true;
      var ts = Date.parse(row.created_at);
      return !isFinite(ts) || ts >= minTs;
    }
    var dmPromise = (hasCloud() && typeof cloud().fetchDanmakuLatest === "function")
      ? collectRecentChat(500, 30).then(function(rows){ return rows || []; })
      : collectDanmakuAll().then(chatRows);
    Promise.all([dmPromise, collectQuestionsAll()]).then(function(res){
      var dm = (res[0] || []).filter(inCurrentSession).map(function(r){
        return state.live.hiddenDm[Number(r.id)] ? Object.assign({}, r, {visible:false}) : r;
      });
      var qs = (res[1] || []).filter(inCurrentSession);
      return collectAnswersAll(qs).then(function(collected){
        var ans = collected.rows;
        if(collected.failed.length && token === state.archiveSeq){
          toast("部分题目作答读取失败：id " + collected.failed.join("、") + "，归档可能不完整", "warn");
        }
        var names = {};
        dm.forEach(function(r){ if(r.nickname) names[r.nickname] = true; });
        ans.forEach(function(a){ if(a.display_name) names[a.display_name] = true; });
        return Promise.all(Object.keys(names).map(function(n){
          return hashText(n).then(function(h){ return [n, h]; });
        })).then(function(pairs){
          if(token !== state.archiveSeq) return;
          var map = {};
          pairs.forEach(function(p){ map[p[0]] = p[1]; });
          var archive = buildArchive({
            room: room, date: todayStr(),
            roster: rosterSnapshot, danmaku: dm, questions: qs, answers: ans
          }, function(n){ return map[n] || fallbackHash(String(n == null ? "" : n)); });
          state.archive = archive;
          renderArchivePreview(archive, dm.length, qs.length, ans.length, collected.failed);
        });
      });
    }).catch(function(err){
      if(token === state.archiveSeq){
        closeModal();
        toast("归档数据获取失败：" + err.message, "warn");
      }
    });
  }
  function renderArchivePreview(archive, dmCount, qsCount, ansCount, failedIds){
    var token = getToken();
    var list = archive.files.map(function(f){
      return '<div class="cf-dm-row"><span class="cf-dm-nick">' + esc(f.path) + "</span>" +
        '<span class="cf-dm-text">' + utf8Size(f.text) + " 字节</span></div>";
    }).join("");
    var body =
      '<p class="cf-sub">写入仓库 <code>main</code>：<code>' + esc(archive.base) + "</code>（弹幕 " + dmCount +
        "、题目 " + qsCount + "、作答 " + ansCount + "）。学号已掩码、昵称已哈希。归档范围为该课堂号下全部已发布题目与最近 500 条弹幕（从最新往前读取）。</p>" +
      (failedIds && failedIds.length
        ? '<p class="cf-sub">⚠ 以下题目作答读取失败，归档不完整：id ' + esc(failedIds.join("、")) + "</p>"
        : "") +
      '<label class="cf-field"><span>GitHub Personal Access Token</span>' +
        '<input type="password" id="cfArchiveToken" autocomplete="off" spellcheck="false" value="' + esc(token) + '" placeholder="ghp_… 或 github_pat_…"></label>' +
      '<div class="cf-live-list">' + list + "</div>" +
      '<p class="cf-sub" id="cfArchiveStatus">同一课堂同一天再次归档会覆盖同名文件。</p>';
    openModal("归档预览", body,
      '<button type="button" class="cf-btn ghost" data-cf-modal="liveBack">返回教师端</button>' +
      '<button type="button" class="cf-btn" data-cf-modal="archiveUpload">上传归档</button>');
  }
  function performArchiveUpload(){
    var archive = state.archive;
    var input = byId("cfArchiveToken");
    var token = input ? input.value.trim() : "";
    if(!archive || !token){ toast("请输入 GitHub 令牌", "warn"); return; }
    var status = byId("cfArchiveStatus");
    var files = archive.files.slice();
    var total = files.length;
    var uploaded = 0, skipped = 0;
    var btn = document.querySelector('#cfModal [data-cf-modal="archiveUpload"]');
    if(btn){ btn.disabled = true; btn.textContent = "上传中…"; }
    function next(){
      if(!files.length){
        var msg = "归档完成：上传 " + uploaded + " 个" + (skipped ? ("，跳过 " + skipped + " 个（内容未变）") : "");
        toast(msg);
        if(status) status.textContent = "✓ " + msg;
        if(btn){ btn.disabled = false; btn.textContent = "重新归档"; }
        return;
      }
      var f = files.shift();
      uploadArchiveFile(token, f, archive.base).then(function(res){
        if(res && res.status === "skipped") skipped++;
        else uploaded++;
        if(status){
          status.textContent = "进度 " + (uploaded + skipped) + "/" + total +
            "（上传 " + uploaded + "，跳过 " + skipped + "）：" + f.path +
            (res && res.retried ? " [409 已重试]" : "");
        }
        next();
      }).catch(function(err){
        if(btn){ btn.disabled = false; btn.textContent = "上传归档"; }
        if(status) status.textContent = "上传失败：" + err.message;
        toast("归档上传失败：" + err.message, "warn");
      });
    }
    next();
  }

  /* ---------------- 弹幕 ---------------- */
  function clampPt(v, fallback){
    var n = parseFloat(v);
    if(!isFinite(n)) n = fallback;
    n = Math.round(n * 2) / 2;
    if(n < DM_PT_MIN) n = DM_PT_MIN;
    if(n > DM_PT_MAX) n = DM_PT_MAX;
    return n;
  }
  function ptFromOld(v){
    if(typeof v === "number" && isFinite(v)) return clampPt(v, DM_DEFAULT_PT);
    if(typeof v === "string" && Object.prototype.hasOwnProperty.call(DM_OLD_SIZE_PT, v)) return DM_OLD_SIZE_PT[v];
    return null;
  }
  function danmakuPrefs(){
    if(state.danmakuPrefs) return state.danmakuPrefs;
    var p = {ownSize:DM_DEFAULT_PT, otherSize:DM_DEFAULT_PT, color:"#ffffff", font:"default"};
    try {
      var raw = JSON.parse(localStorage.getItem(skey(DMPREFS_KEY)) || "null");
      if(raw && typeof raw === "object"){
        var legacy = ptFromOld(raw.size);
        var own = ptFromOld(raw.ownSize);
        var other = ptFromOld(raw.otherSize);
        if(own == null) own = legacy;
        if(other == null) other = legacy;
        if(own != null) p.ownSize = own;
        if(other != null) p.otherSize = other;
        if(DM_COLORS.indexOf(raw.color) > -1) p.color = raw.color;
        if(Object.prototype.hasOwnProperty.call(DM_FONTS, raw.font)) p.font = raw.font;
        if(p.ownSize < p.otherSize) p.ownSize = p.otherSize;
      }
    } catch(e){}
    state.danmakuPrefs = p;
    return p;
  }
  function applyDanmakuPrefs(){
    var p = danmakuPrefs(), layer = byId("cfDanmaku");
    if(!layer) return;
    Array.prototype.forEach.call(layer.querySelectorAll(".cf-danmaku-item"), function(el){
      var own = el.classList.contains("cf-dm-own");
      el.style.fontSize = (own ? p.ownSize : p.otherSize) + "pt";
      el.style.fontFamily = DM_FONTS[p.font] || "";
      if(!own) el.style.color = p.color;
    });
  }
  function saveDanmakuPrefs(p){
    state.danmakuPrefs = p;
    try { localStorage.setItem(skey(DMPREFS_KEY), JSON.stringify(p)); } catch(e){}
    applyDanmakuPrefs();
  }
  function shoot(text, kind){
    var layer = byId("cfDanmaku");
    if(!layer || layer.hidden || !text) return;
    var p = danmakuPrefs(), lane;
    if(kind === "own"){
      lane = (state.danmakuOwnLane || 0) % 2;
      state.danmakuOwnLane = lane + 1;
    } else {
      var l = (state.danmakuLane || 0) % (DM_LANES.length - 2);
      state.danmakuLane = l + 1;
      lane = 2 + l;
    }
    var item = document.createElement("span");
    item.className = "cf-danmaku-item" + (kind === "own" ? " cf-dm-own" : "");
    item.style.top = DM_LANES[lane] + "%";
    item.style.fontSize = (kind === "own" ? p.ownSize : p.otherSize) + "pt";
    item.style.fontFamily = DM_FONTS[p.font] || "";
    item.style.animationDuration = "12s";
    if(kind !== "own") item.style.color = p.color;
    item.appendChild(document.createTextNode(text));
    layer.appendChild(item);
    item.addEventListener("animationend", function(){ item.remove(); });
  }
  function ensureDanmakuLayer(){
    var layer = byId("cfDanmaku");
    if(!layer){
      layer = document.createElement("div");
      layer.id = "cfDanmaku";
      layer.className = "cf-danmaku";
      layer.hidden = true;
      layer.setAttribute("aria-hidden", "true");
      document.body.appendChild(layer);
    }
    return layer;
  }
  function danmakuDockBtn(){
    return document.querySelector('#cfDock [data-cf="danmaku"]');
  }
  function closeDanmakuPanel(){
    var p = byId("cfDanmakuPanel");
    if(p) p.hidden = true;
  }
  function sendLocalDanmaku(){
    var f = byId("cfDanmakuText");
    var text = f ? f.value.trim() : "";
    if(!text){ toast("请输入弹幕内容", "warn"); return; }
    shoot(text, "own");
    f.value = "";
    f.focus();
  }
  function syncSizePreset(sel, value, minPt){
    if(!sel) return;
    var list = DM_PT_PRESETS.slice();
    if(list.indexOf(value) < 0) list.push(value);
    list.sort(function(a, b){ return a - b; });
    sel.innerHTML = list.map(function(v){
      return '<option value="' + v + '"' + (v === value ? " selected" : "") + (v < minPt ? " disabled" : "") + ">" + v + " pt</option>";
    }).join("");
    sel.value = String(value);
  }
  function syncDanmakuSizeInputs(){
    var p = danmakuPrefs();
    var own = byId("cfDmpOwnSize"), other = byId("cfDmpOtherSize"), font = byId("cfDmpFont");
    if(!own || !other) return;
    own.value = p.ownSize;
    other.value = p.otherSize;
    own.min = p.otherSize;
    if(font) font.value = p.font;
    syncSizePreset(byId("cfDmpOwnPreset"), p.ownSize, p.otherSize);
    syncSizePreset(byId("cfDmpOtherPreset"), p.otherSize, DM_PT_MIN);
  }
  function syncDanmakuColorButtons(){
    var box = byId("cfDmpColors");
    if(!box) return;
    var color = danmakuPrefs().color;
    Array.prototype.forEach.call(box.querySelectorAll("[data-color]"), function(b){
      b.classList.toggle("on", b.getAttribute("data-color") === color);
    });
  }
  function openDanmakuPanel(){
    var p = byId("cfDanmakuPanel");
    if(!p){
      p = document.createElement("div");
      p.id = "cfDanmakuPanel";
      p.className = "cf-danmaku-panel";
      p.setAttribute("role", "region");
      p.setAttribute("aria-label", "发送本地弹幕");
      p.innerHTML =
        '<div class="cf-dmp-head"><b>发送弹幕</b>' +
          '<button type="button" class="cf-dmp-close" data-dmp="hide" aria-label="收起弹幕输入">×</button></div>' +
        '<div class="cf-dmp-row"><input id="cfDanmakuText" type="text" maxlength="60" placeholder="说点什么…" aria-label="弹幕内容">' +
          '<button type="button" class="cf-btn cf-dmp-send" data-dmp="send">发送</button></div>' +
        '<div class="cf-dmp-opts">' +
          '<label class="cf-dmp-size">我的字号 <input type="number" id="cfDmpOwnSize" min="8" max="48" step="0.5" aria-label="我的弹幕字号（pt），可直接输入或从右侧下拉选择"> pt</label>' +
          '<select id="cfDmpOwnPreset" title="选择我的字号" aria-label="我的字号选择"></select>' +
        "</div>" +
        '<div class="cf-dmp-opts">' +
          '<label class="cf-dmp-size">其他字号 <input type="number" id="cfDmpOtherSize" min="8" max="48" step="0.5" aria-label="其他弹幕字号（pt），可直接输入或从右侧下拉选择"> pt</label>' +
          '<select id="cfDmpOtherPreset" title="选择其他字号" aria-label="其他字号选择"></select>' +
        "</div>" +
        '<div class="cf-dmp-opts">' +
          '<label class="cf-dmp-font">字体 <select id="cfDmpFont" aria-label="弹幕字体">' +
            '<option value="default">系统默认</option><option value="yahei">微软雅黑</option><option value="simsun">宋体</option>' +
            '<option value="simhei">黑体</option><option value="kaiti">楷体</option><option value="fangsong">仿宋</option><option value="arial">Arial</option>' +
          "</select></label>" +
        "</div>" +
        '<div class="cf-dmp-opts">' +
          '<span>其他弹幕颜色</span>' +
          '<div class="cf-dmp-colors" id="cfDmpColors" aria-label="其他弹幕颜色">' +
            DM_COLORS.map(function(c){ return '<button type="button" class="cf-dmp-color" data-color="' + c + '" style="background:' + c + '" aria-label="颜色 ' + c + '"></button>'; }).join("") +
          "</div></div>" +
        '<div class="cf-dmp-foot"><span>此输入框仅本机预览（课堂同步请用「互动」）；我的弹幕带高亮边框</span>' +
          '<button type="button" class="cf-dmp-stop" data-dmp="stop">关闭弹幕</button></div>';
      document.body.appendChild(p);
      p.addEventListener("click", function(e){
        var b = e.target.closest ? e.target.closest("[data-dmp]") : null;
        if(!b) return;
        var act = b.getAttribute("data-dmp");
        if(act === "hide") closeDanmakuPanel();
        else if(act === "stop") setDanmaku(false);
        else if(act === "send") sendLocalDanmaku();
      });
      var input = p.querySelector("#cfDanmakuText");
      input.addEventListener("keydown", function(e){
        if(e.key === "Enter"){ e.preventDefault(); sendLocalDanmaku(); }
        else if(e.key === "Escape"){ closeDanmakuPanel(); }
      });
      function applyOwnSize(v){
        var q = danmakuPrefs();
        q.ownSize = clampPt(v, q.ownSize);
        if(q.ownSize < q.otherSize) q.ownSize = q.otherSize;
        saveDanmakuPrefs(q);
        syncDanmakuSizeInputs();
      }
      function applyOtherSize(v){
        var q = danmakuPrefs();
        q.otherSize = clampPt(v, q.otherSize);
        if(q.ownSize < q.otherSize) q.ownSize = q.otherSize;
        saveDanmakuPrefs(q);
        syncDanmakuSizeInputs();
      }
      p.querySelector("#cfDmpOwnSize").addEventListener("change", function(){ applyOwnSize(this.value); });
      p.querySelector("#cfDmpOwnPreset").addEventListener("change", function(){ applyOwnSize(this.value); });
      p.querySelector("#cfDmpOtherSize").addEventListener("change", function(){ applyOtherSize(this.value); });
      p.querySelector("#cfDmpOtherPreset").addEventListener("change", function(){ applyOtherSize(this.value); });
      p.querySelector("#cfDmpFont").addEventListener("change", function(){
        var q = danmakuPrefs();
        q.font = this.value;
        saveDanmakuPrefs(q);
      });
      p.querySelector("#cfDmpColors").addEventListener("click", function(e){
        var b = e.target.closest ? e.target.closest("[data-color]") : null;
        if(!b) return;
        var q = danmakuPrefs();
        q.color = b.getAttribute("data-color");
        saveDanmakuPrefs(q);
        syncDanmakuColorButtons();
      });
    }
    p.hidden = false;
    syncDanmakuSizeInputs();
    syncDanmakuColorButtons();
    var f = p.querySelector("#cfDanmakuText");
    if(f) f.focus();
  }
  function setDanmaku(on){
    state.danmakuOn = !!on;
    var layer = ensureDanmakuLayer();
    layer.hidden = !state.danmakuOn;
    var btn = danmakuDockBtn();
    if(btn){
      btn.classList.toggle("on", state.danmakuOn);
      btn.setAttribute("aria-pressed", String(state.danmakuOn));
    }
    if(state.danmakuOn){
      if(!state.danmakuTimer && !liveIdentity()){
        shoot("ClassFlow 弹幕已开启");
        state.danmakuTimer = setInterval(function(){
          shoot(SEEDS[Math.floor(Math.random() * SEEDS.length)]);
        }, 2800);
      }
      openDanmakuPanel();
    } else {
      clearInterval(state.danmakuTimer);
      state.danmakuTimer = null;
      layer.innerHTML = "";
      closeDanmakuPanel();
      toast("弹幕已关闭");
    }
  }
  function toggleDanmaku(){
    if(state.danmakuOn){ openDanmakuPanel(); return; }
    setDanmaku(true);
  }

  /* ---------------- 练习入口 ---------------- */
  function openPractice(){
    var titles = [
      "信息系统与智能体概述", "规划与可行性", "需求分析", "总体设计与架构",
      "知识库与提示词", "记忆与多模态", "工作流与多智能体", "低代码与 AI 编程", "实施测试与项目管理"
    ];
    var cards = titles.map(function(t, i){
      var n = i + 1 < 10 ? "0" + (i + 1) : String(i + 1);
      return '<a class="cf-practice-card" href="' + baseHref() + 'ch' + n + '.html"><b>第 ' + n + " 章</b>" + esc(t) + "</a>";
    }).join("");
    var body =
      '<p class="cf-sub">九章练习与实验入口均来自教材现有页面，点击即可打开。</p>' +
      '<div class="cf-practice-grid">' + cards +
        '<a class="cf-practice-card" href="' + baseHref() + 'lab-redesign.html"><b>实验体系</b>抗 AI 代做四机制</a>' +
        '<a class="cf-practice-card" href="' + baseHref() + 'project-packs.html"><b>场景项目包</b>三套贯穿式项目</a>' +
        '<a class="cf-practice-card" href="' + baseHref() + '课程实验环境.html"><b>实验环境</b>平台与工具说明</a>' +
      "</div>";
    openModal("练习入口", body, '<button type="button" class="cf-btn ghost" data-cf-modal="close">关闭</button>');
  }

  /* ---------------- 启动 ---------------- */
  document.addEventListener("DOMContentLoaded", function(){ initDock(); });
  /* 延后到 load 之后启动同步：演示模式在 iframe load 时注入 mock，避免启动阶段误连真实云端 */
  function bootLive(){
    if(!hasCloud()) return;
    var lock = readStudentLock();
    if(lock){
      var bterm = lock.term || lock.grade || "";
      cloud().setIdentity("student", lock.room, lock.name, {sid:lock.sid, term:bterm, grade:bterm, course:lock.course, courseName:lock.courseName, teacher:lock.teacher, courseCreatedAt:lock.courseCreatedAt});
    } else {
      var id0 = cloud().getIdentity();
      if(id0 && id0.role === "teacher") bindRoster(id0.room, id0.courseName);
    }
    if(cloud().getIdentity() && !state.live.running){
      cloud().ready().then(startLiveSync).catch(function(){ startLiveSync(); });
    }
  }
  if(typeof window !== "undefined" && typeof window.addEventListener === "function"){
    window.addEventListener("load", function(){ setTimeout(bootLive, 0); });
  }

  /* 供自动化检查使用 */
  window.ClassFlow = {
    parseText: parseRosterText,
    guessMapping: guessMapping,
    validateRoster: validateRoster,
    parseQuestion: parseQuestion,
    parseRosterChunks: parseRosterChunks,
    sidFromDisplay: sidFromDisplay,
    computeNonResponders: computeNonResponders,
    computeAnswerStats: computeAnswerStats,
    csvCell: csvCell,
    seedCursor: seedCursor,
    buildArchive: buildArchive,
    uploadArchiveFile: uploadArchiveFile,
    buildSessionRecord: buildSessionRecord,
    computeTermSummary: computeTermSummary,
    parseSessionSummaryChunks: parseSessionSummaryChunks,
    termSummaryCsv: termSummaryCsv,
    loadTermRecords: loadTermRecords,
    saveTermRecord: saveTermRecord,
    settleAttendanceStatus: settleAttendanceStatus,
    validateSigninDuration: validateSigninDuration,
    canPublishSignin: canPublishSignin,
    signinRetryState: signinRetryState,
    maskId: maskId,
    startLiveSync: startLiveSync,
    getLiveState: function(){ return state.live; },
    rosterJson: rosterJson,
    getRoster: function(){ return state.roster; }
  };
})();
