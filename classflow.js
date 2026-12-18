/* ===========================================================
   ClassFlow · 《信息系统分析与设计》课堂悬浮条
   功能：名单导入 / 考勤状态标记 / 选课名单.json 生成 · 弹幕 · 练习入口
   依赖：无（原生 JS）；样式见 style.css 末尾 ClassFlow 段
   =========================================================== */
(function(){
  "use strict";

  var STORE_KEY  = "isad_classflow_roster_v1";
  var ANSWER_KEY = "isad_classflow_answer_keys_v1";
  var SESSION_KEY = "isad_classflow_prompted_v1";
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
    live: {dmStop:null, qStop:null, lastDm:0, lastQ:0, currentQ:0, lastQuestion:null, dmList:[], ownDmIds:{}, fail:{dm:0, q:0}, degraded:false, seeding:true, startToken:0},
    archive: null,
    archiveSeq: 0,
    danmakuPrefs: null,
    danmakuLane: 0,
    danmakuOwnLane: 0
  };

  function cloud(){ return window.ClassFlowCloud || null; }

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
  function parseCsvLine(line){
    var out = [], cur = "", quoted = false;
    for(var i = 0; i < line.length; i++){
      var c = line.charAt(i);
      if(c === '"'){
        if(quoted && line.charAt(i + 1) === '"'){ cur += '"'; i++; }
        else quoted = !quoted;
      }else if(c === "," && !quoted){
        out.push(cur.trim()); cur = "";
      }else cur += c;
    }
    out.push(cur.trim());
    return out;
  }
  function splitLine(line, delim){
    if(delim === null) return line.trim().split(/\s{2,}/).map(trim);
    if(delim === ",") return parseCsvLine(line);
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
    var rawLines = t.split(/\r?\n/);
    var lines = [], lineNos = [];
    rawLines.forEach(function(l, li){
      if(l.trim()){ lines.push(l); lineNos.push(li + 1); }
    });
    var delim = detectDelimiter(lines[0]);
    var matrix = lines.map(function(l){ return splitLine(l, delim); });
    var width = 0;
    matrix.forEach(function(r){ if(r.length > width) width = r.length; });
    if(width > 12) width = 12;
    matrix.forEach(function(r){ while(r.length < width) r.push(""); if(r.length > width) r.length = width; });
    var hasHeader = matrix[0].some(function(c){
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
    if(stats.empty) parts.push("空行 " + stats.empty);
    return parts.length ? parts.join("、") : "无";
  }
  function validateRoster(parsed, mapping, existing){
    mapping = mapping || {};
    existing = existing || [];
    var issues = [], rows = [], seen = {};
    var stats = {total: parsed.rows.length, ok: 0, skipped: 0, duplicate: 0, invalidId: 0, missingMajor: 0, empty: 0, noId: 0};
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
      if(sid && !/^\d{8,12}$/.test(sid)){
        stats.skipped++; stats.invalidId++;
        issues.push({row:i, line:line, type:"invalidId", severity:"error", message:"第 " + line + " 行学号“" + sid + "”不是 8–12 位数字，已跳过"});
        return;
      }
      if(sid && seen[sid] !== undefined){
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
      var remark = mapping.备注 !== undefined ? trim(row[mapping.备注]) : "";
      var no = mapping.序号 !== undefined ? trim(row[mapping.序号]) : "";
      if(sid) seen[sid] = line;
      else {
        stats.noId++;
        issues.push({row:i, line:line, type:"noId", severity:"warn", message:"第 " + line + " 行没有学号，导入后使用占位学号"});
      }
      rows.push({
        序号: no || (existing.length + rows.length + 1),
        学号: sid || ("—" + (existing.length + rows.length + 1)),
        姓名: name || "（未填）",
        专业: major,
        状态: STATUS.indexOf(rawStatus) > -1 ? rawStatus : "正常",
        备注: remark
      });
      stats.ok++;
    });
    return {rows: rows, issues: issues, stats: stats};
  }

  /* ---------------- 答案键（仅教师本机） ---------------- */
  function loadAnswerKeys(){
    try {
      var obj = JSON.parse(localStorage.getItem(ANSWER_KEY) || "{}");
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
    try { localStorage.setItem(ANSWER_KEY, JSON.stringify(all)); } catch(e){}
  }
  function answerKeyOf(room, qid){
    var all = loadAnswerKeys();
    var roomMap = all[room || "ISAD"];
    if(!roomMap || roomMap[String(qid)] === undefined) return -1;
    var n = parseInt(roomMap[String(qid)], 10);
    return n >= 0 ? n : -1;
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
      课堂号: room, 日期: date,
      人数: roster.length, 弹幕数: dm.length, 题目数: qs.length, 作答数: ans.length,
      题目: qs.map(function(q){
        var rows = byQ[q.id] || [];
        var s = computeAnswerStats(rows, parseOptions(q.options).length || 4, keyOf(q.id));
        return { 题目ID: q.id, 总作答: s.total, 有效: s.valid, 无效: s.invalid, 正确率: s.correctRate };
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

  /* ---------------- 存取与 JSON ---------------- */
  function loadLocal(){
    try {
      var raw = localStorage.getItem(STORE_KEY);
      var data = raw ? JSON.parse(raw) : null;
      return data && Array.isArray(data.学生) ? data : null;
    } catch(e){ return null; }
  }
  function saveLocal(){
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(state.roster));
      return true;
    } catch(e){
      toast("本机存储不可用，状态可能无法保留", "warn");
      return false;
    }
  }
  function hasRoster(){ return state.roster.学生.length > 0; }
  function rosterJson(){
    return JSON.stringify({
      课程: state.roster.课程 || "信息系统分析与设计",
      更新时间: state.roster.更新时间 || "",
      学生: state.roster.学生.map(function(s){
        return {
          序号: Number(s.序号) || 0,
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
    return fetch(ROSTER_URL + "?t=" + Date.now(), {cache:"no-store"})
      .then(function(r){ if(!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
      .then(function(data){
        var arr = normalizeData(data);
        if(!arr.length) throw new Error("仓库名单为空");
        state.roster.学生 = arr.map(function(s, i){
          return {
            序号: s.序号 || (i + 1),
            学号: trim(s.学号),
            姓名: trim(s.姓名),
            专业: trim(s.专业),
            状态: STATUS.indexOf(s.状态) > -1 ? s.状态 : "正常",
            备注: trim(s.备注)
          };
        });
        state.roster.更新时间 = (data && data.更新时间) || new Date().toLocaleString("zh-CN");
        saveLocal();
        refreshRosterRows();
        if(!silent) toast("已从仓库载入 " + arr.length + " 人");
        return arr.length;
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
  function getOnlineSha(token, p){
    return fetch(GH_API + "/contents/" + ghPath(p) + "?ref=" + GH_BRANCH, {headers:ghHeaders(token)})
      .then(function(r){
        if(r.status === 200) return r.json().then(function(j){ return j.sha || null; });
        if(r.status === 404) return null;
        if(r.status === 401) throw new Error("令牌无效或已过期");
        if(r.status === 403) throw new Error("没有访问权限或请求过于频繁");
        throw new Error("HTTP " + r.status);
      });
  }
  function putOnline(token, text, sha, p, message){
    var payload = {message: message || "ClassFlow: 更新选课名单", content:toBase64(text), branch:GH_BRANCH};
    if(sha) payload.sha = sha;
    return fetch(GH_API + "/contents/" + ghPath(p), {
      method:"PUT", headers:ghHeaders(token), body:JSON.stringify(payload)
    }).then(function(r){
      return r.json().then(function(j){
        var failed = (typeof r.status === "number") ? (r.status >= 400) : !r.ok;
        if(failed) throw new Error(j.message || ("HTTP " + (r.status || "")));
        return j;
      });
    });
  }
  function getToken(){
    if(state.githubToken) return state.githubToken;
    try { return sessionStorage.getItem(GH_TOKEN_KEY) || ""; } catch(e){ return ""; }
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
      if(byId("cfRememberToken").checked) sessionStorage.setItem(GH_TOKEN_KEY, token);
      else sessionStorage.removeItem(GH_TOKEN_KEY);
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
      if(open && !hasRoster() && isHomepage()){
        var prompted = false;
        try { prompted = sessionStorage.getItem(SESSION_KEY) === "1"; } catch(e){}
        if(!prompted){
          try { sessionStorage.setItem(SESSION_KEY, "1"); } catch(e){}
          openImport();
        }
      }
    });

    dock.addEventListener("click", function(e){
      var btn = e.target.closest ? e.target.closest(".cf-tool") : null;
      if(!btn) return;
      var action = btn.getAttribute("data-cf");
      if(action === "roster"){ hasRoster() ? openRoster() : openImport(); }
      else if(action === "live") openLiveEntry();
      else if(action === "danmaku") toggleDanmaku(btn);
      else if(action === "practice") openPractice();
      else if(action === "export") openUploadModal();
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
  function wireFoot(){
    var foot = state.modal.querySelector(".cf-modal-foot");
    function handle(e){
      var b = e.target.closest ? e.target.closest("[data-cf-modal]") : null;
      if(!b) return;
      var a = b.getAttribute("data-cf-modal");
      if(a === "close") closeModal();
      else if(a === "liveEnter") enterLive();
      else if(a === "liveSwitch"){ cloud().clearIdentity(); stopLiveSync(); closeModal(); openLiveEntry(); }
      else if(a === "livePublish"){
        var stem = byId("cfQStem"), opts = byId("cfQOpts"), ans = byId("cfQAnswer");
        if(!stem || !stem.value.trim()){ toast("请输入题干", "warn"); return; }
        var list = opts.value.split(/\r?\n/).map(function(x){ return x.trim(); }).filter(Boolean);
        if(list.length < 2){ toast("至少填写两个选项", "warn"); return; }
        if(list.length > 4){ toast("最多填写 4 个选项（A/B/C/D）", "warn"); return; }
        var ai = parseInt(ans.value, 10);
        if(!(ai >= 0 && ai < list.length)){ toast("正确答案需在已填写的选项范围内", "warn"); return; }
        cloud().publishQuestion({stem:stem.value, options:list, answer_index:ai}).then(function(rows){
          var row = rows && rows[0];
          var id = liveIdentity();
          if(row && row.id != null) rememberAnswer(id ? id.room : cloud().config.defaultRoom, row.id, ai);
          toast("题目已发布给学生端"); stem.value = ""; opts.value = ""; refreshTeacherList();
        }).catch(function(err){ toast(err.message, "warn"); });
      }
      else if(a === "liveSend") sendLive();
      else if(a === "archiveCollect"){ openArchive(); }
      else if(a === "archiveCancel"){ closeModal(); }
      else if(a === "archiveUpload"){ performArchiveUpload(); }
      else if(a === "liveRetry"){ hideSyncBanner(); startLiveSync(); toast("正在重试同步…"); }
      else if(a === "liveBack") openTeacherPanel(liveIdentity());
      else if(a === "save") openUploadModal();
      else if(a === "doUpload") performUpload();
      else if(a === "localSave") saveToRepo();
      else if(a === "download"){ downloadJson(rosterJson()); toast("已下载 选课名单.json"); }
      else if(a === "roster") openRoster();
      else if(a === "import") openImport();
      else if(a === "reload") loadFromRepo(false).catch(function(){});
      else if(a === "rebind") saveToRepo(true);  /* 本地目录备用路径 */
      else if(a === "clear"){
        if(confirm("确定清空本机名单吗？仓库中的 JSON 文件不会被删除。")){
          state.roster.学生 = [];
          state.roster.更新时间 = "";
          saveLocal();
          closeModal();
          toast("名单已清空");
        }
      }
    }
    foot.onclick = handle;
    var mb = state.modal.querySelector(".cf-modal-body");
    if(mb) mb.addEventListener("click", handle);
  }
  function openModal(title, bodyHtml, footHtml){
    var m = ensureModal();
    state.lastFocus = document.activeElement;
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
    state.modal.hidden = true;
    document.body.classList.remove("cf-lock");
    if(state.lastFocus && typeof state.lastFocus.focus === "function") state.lastFocus.focus();
    state.lastFocus = null;
  }

  /* ---------------- 导入名单 ---------------- */
  function openImport(){
    var body =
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
  function currentMapping(box){
    var mapping = {};
    Array.prototype.forEach.call(box.querySelectorAll("select[data-col]"), function(s){
      if(s.value) mapping[s.value] = parseInt(s.getAttribute("data-col"), 10);
    });
    return mapping;
  }
  function renderValidation(parsed, box){
    var v = validateRoster(parsed, currentMapping(box), []);
    var head = byId("cfPreviewHead");
    if(head){
      head.innerHTML = "识别到 " + parsed.rows.length + " 行 · 可导入 <b>" + v.stats.ok + "</b> 行 / 跳过 <b>" +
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
    var mapping = box ? currentMapping(box) : guessMapping(parsed);
    if(mapping.学号 === undefined && mapping.姓名 === undefined){
      toast("请至少指定“学号”或“姓名”列", "warn"); return;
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
    var json = rosterJson();
    downloadJson(json);
    showImportSuccess(v, json);
  }
  function showImportSuccess(v, json){
    var m = state.modal;
    var warns = [];
    if(v.stats.missingMajor) warns.push(v.stats.missingMajor + " 行专业为空，已填「未填写」");
    if(v.stats.noId) warns.push(v.stats.noId + " 行无学号，已用占位学号");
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
    wireFoot();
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

  function rosterStudents(){
    var local = loadLocal();
    if(local && Array.isArray(local.学生) && local.学生.length){ state.roster = local; return local.学生; }
    return (state.roster && Array.isArray(state.roster.学生)) ? state.roster.学生 : [];
  }
  function findRosterStudent(sid){
    var hit = null;
    rosterStudents().forEach(function(s){ if(String(trim(s.学号)) === sid) hit = s; });
    return hit;
  }
  function openLiveEntry(){
    if(!hasCloud()){ toast("互动模块未加载", "warn"); return; }
    var id = liveIdentity();
    if(id){ openLivePanel(); return; }
    var count = rosterStudents().length;
    var hint = count ? ("名单共 " + count + " 人；输入学号后自动匹配姓名。") : "尚未导入选课名单：请先关闭本窗，点「名单」导入后再进入学生端。";
    var body =
      '<p class="cf-sub">输入课堂号与身份信息进入；同一课堂号内弹幕与答题实时汇聚（约 2 秒同步）。学生需使用已导入名单中的学号。</p>' +
      '<label class="cf-field"><span>身份</span><select id="cfLiveRole">' +
        '<option value="student">学生（发弹幕 / 答题）</option>' +
        '<option value="teacher">教师（发布题目 / 管理弹幕）</option>' +
      '</select></label>' +
      '<label class="cf-field"><span>课堂号</span><input id="cfLiveRoom" type="text" maxlength="24" value="' + esc(cloud().config.defaultRoom) + '" placeholder="ISAD"></label>' +
      '<div id="cfStudentGate">' +
        '<label class="cf-field"><span>学号（需在选课名单中）</span><input id="cfLiveSid" type="text" inputmode="numeric" maxlength="12" autocomplete="off" placeholder="例如：2503408001"></label>' +
        '<p class="cf-sub" id="cfStudentHint">' + esc(hint) + '</p>' +
      '</div>' +
      '<label class="cf-field"><span id="cfLiveNameLabel">姓名（按学号从名单匹配）</span><input id="cfLiveName" type="text" maxlength="40" readonly placeholder="输入学号后自动填入"></label>' +
      '<div id="cfTeacherGate" hidden><label class="cf-field"><span>教师口令</span><input id="cfTeacherCode" type="password" autocomplete="off" placeholder="教师演示口令"></label>' +
      '<p class="cf-sub">教师口令仅用于本机切换演示角色，不写入云端、不作安全鉴权。</p></div>';
    var foot =
      '<button type="button" class="cf-btn ghost" data-cf-modal="close">取消</button>' +
      '<button type="button" class="cf-btn" data-cf-modal="liveEnter">进入课堂</button>';
    openModal("进入课堂互动", body, foot);
    var role = byId("cfLiveRole"), sidInput = byId("cfLiveSid"), nameInput = byId("cfLiveName");
    function setHint(){
      var el = byId("cfStudentHint");
      if(!el) return;
      var n = rosterStudents().length;
      el.textContent = n ? ("名单共 " + n + " 人；输入学号后自动匹配姓名。") : "尚未导入选课名单：请先关闭本窗，点「名单」导入后再进入学生端。";
    }
    function lookupSid(){
      var hintEl = byId("cfStudentHint");
      var sid = trim(sidInput.value);
      if(!sid){ nameInput.value = ""; setHint(); return; }
      if(!/^\d{8,12}$/.test(sid)){ nameInput.value = ""; if(hintEl) hintEl.textContent = "学号应为 8–12 位数字"; return; }
      if(!rosterStudents().length){ nameInput.value = ""; if(hintEl) hintEl.textContent = "尚未导入选课名单：请先关闭本窗，点「名单」导入后再进入学生端。"; return; }
      var hit = findRosterStudent(sid);
      if(hit){ nameInput.value = trim(hit.姓名); if(hintEl) hintEl.textContent = "✓ 已匹配名单：" + sid + " " + trim(hit.姓名); }
      else { nameInput.value = ""; if(hintEl) hintEl.textContent = "名单中未找到学号 " + sid; }
    }
    function syncRoleGate(){
      var isTeacher = role.value === "teacher";
      byId("cfTeacherGate").hidden = !isTeacher;
      byId("cfStudentGate").hidden = isTeacher;
      byId("cfLiveNameLabel").textContent = isTeacher ? "昵称 / 姓名" : "姓名（按学号从名单匹配）";
      nameInput.readOnly = !isTeacher;
      nameInput.placeholder = isTeacher ? "例如：老师" : "输入学号后自动填入";
      if(!isTeacher) lookupSid();
      else { nameInput.value = ""; }
    }
    role.addEventListener("change", syncRoleGate);
    sidInput.addEventListener("input", lookupSid);
    syncRoleGate();
  }
  function finishEnterLive(role, room, name){
    cloud().setIdentity(role, room, name);
    startLiveSync();
    openLivePanel();
    toast("已进入课堂：" + (room || cloud().config.defaultRoom));
  }
  function enterLive(){
    var role = byId("cfLiveRole").value;
    var room = byId("cfLiveRoom").value.trim();
    var nameEl = byId("cfLiveName");
    if(role === "teacher"){
      var name = nameEl.value.trim();
      if(!name){ toast("请输入昵称", "warn"); return; }
      if(!cloud().checkTeacherCode(byId("cfTeacherCode").value)){
        toast("教师口令不正确", "warn"); return;
      }
      finishEnterLive(role, room, name);
      return;
    }
    var sid = trim(byId("cfLiveSid").value);
    if(!/^\d{8,12}$/.test(sid)){ toast("请输入 8–12 位学号", "warn"); return; }
    function checkAndEnter(){
      var list = rosterStudents();
      if(!list.length){ toast("请先导入选课名单后再进入学生端", "warn"); return; }
      var hit = findRosterStudent(sid);
      if(!hit){ toast("学号 " + sid + " 不在选课名单中", "warn"); return; }
      var rosterName = trim(hit.姓名);
      var typedName = trim(nameEl.value);
      if(typedName && rosterName && typedName !== rosterName){ toast("姓名与名单中该学号不一致", "warn"); return; }
      var nickname = rosterName || typedName;
      if(!nickname){ toast("名单中该学号缺少姓名", "warn"); return; }
      finishEnterLive("student", room, nickname);
    }
    if(rosterStudents().length){ checkAndEnter(); return; }
    loadFromRepo(true).then(checkAndEnter, function(){ toast("请先导入选课名单后再进入学生端", "warn"); });
  }
  function stopLiveSync(){
    state.live.startToken = (state.live.startToken || 0) + 1;
    state.live.seeding = false;
    state.live.lastDm = 0;
    state.live.lastQ = 0;
    state.live.lastQuestion = null;
    if(state.live.dmStop){ state.live.dmStop(); state.live.dmStop = null; }
    if(state.live.qStop){ state.live.qStop(); state.live.qStop = null; }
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
  function handleDanmakuRows(rows, id){
    if(!rows || !rows.length) return;
    rows.forEach(function(r){
      if(r.id <= state.live.lastDm) return;
      state.live.lastDm = Math.max(state.live.lastDm, r.id);
      if(r.visible !== false && !state.live.ownDmIds[r.id]) shoot(r.content);
    });
    if(id.role === "teacher") refreshTeacherList();
    else refreshStudentDanmaku();
  }
  function handleQuestionRows(rows, id){
    if(!rows || !rows.length) return;
    rows.forEach(function(r){ state.live.lastQ = Math.max(state.live.lastQ, r.id); });
    state.live.lastQuestion = rows[rows.length - 1];
    if(id.role === "student") showIncomingQuestion(state.live.lastQuestion);
    else refreshTeacherList();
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
      seedCursor(function(n){ return cloud().fetchDanmaku(n, 100); }, 100)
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
    });
  }
  function refreshOnVisible(){
    if(typeof document === "undefined" || document.visibilityState !== "visible") return;
    var id = liveIdentity();
    if(!id || !hasCloud()) return;
    if(state.live.degraded){ startLiveSync(); return; }
    if(state.live.seeding) return;
    cloud().fetchDanmaku(state.live.lastDm).then(function(rows){ handleDanmakuRows(rows, id); }).catch(function(){});
    cloud().fetchQuestions(state.live.lastQ).then(function(rows){ handleQuestionRows(rows, id); }).catch(function(){});
  }
  document.addEventListener("visibilitychange", refreshOnVisible);
  function refreshTeacherList(){
    var m = state.modal;
    if(!m || m.hidden) return;
    var box = byId("cfLiveDmList");
    if(box){
      collectDanmakuAll().then(function(all){
        var rows = all.slice(-100).reverse();
        box.innerHTML = rows.length ? rows.map(function(r){
          return '<div class="cf-dm-row"><span class="cf-dm-nick">' + esc(r.nickname) + "</span>" +
            '<span class="cf-dm-text">' + esc(r.content) + "</span>" +
            (r.visible !== false ? '<button type="button" class="cf-dm-hide" data-hide="' + r.id + '">隐藏</button>' : '<span class="cf-dm-hidden">已隐藏</span>') +
            "</div>";
        }).join("") : '<div class="cf-empty">暂无弹幕</div>';
      }).catch(function(){});
    }
    var qbox = byId("cfLiveQuestionList");
    if(qbox){
      collectQuestionsAll().then(function(all){
        var rows = all.slice(-100).reverse();
        qbox.innerHTML = rows.length ? rows.map(function(r){
          var opts = parseOptions(r.options);
          return '<div class="cf-q-row"><b>#' + r.id + " " + esc(r.stem) + "</b>" +
            '<span class="cf-sub">' + opts.map(function(o, i){ return "ABCD"[i] + ". " + esc(o); }).join(" · ") + "</span>" +
            '<button type="button" class="cf-btn ghost" data-stats="' + r.id + '">答题统计</button>' +
            '<button type="button" class="cf-btn ghost" data-withdraw="' + r.id + '">撤回</button></div>';
        }).join("") : '<div class="cf-empty">暂无已发布题目</div>';
      }).catch(function(){});
    }
  }
  function refreshStudentDanmaku(){
    var box = byId("cfLiveDmFeed");
    if(!box) return;
    collectDanmakuAll().then(function(all){
      var rows = all.filter(function(r){ return r.visible !== false; }).slice(-100).reverse();
      box.innerHTML = rows.length ? rows.map(function(r){
        var mine = state.live.ownDmIds[r.id];
        return '<div class="cf-dm-row' + (mine ? " cf-dm-mine" : "") + '"><span class="cf-dm-nick">' + esc(r.nickname) + "</span>" +
          '<span class="cf-dm-text">' + esc(r.content) + "</span></div>";
      }).join("") : '<div class="cf-empty">暂无弹幕，发一条试试</div>';
    }).catch(function(){});
  }
  function parseOptions(raw){
    if(Array.isArray(raw)) return raw;
    try { var a = JSON.parse(raw || "[]"); return Array.isArray(a) ? a : []; } catch(e){ return []; }
  }
  function openLivePanel(){
    var id = liveIdentity();
    if(!id) return openLiveEntry();
    if(id.role === "teacher") openTeacherPanel(id);
    else openStudentPanel(id);
  }
  function openTeacherPanel(id){
    var body =
      '<div class="cf-live-head"><span class="cf-badge teacher">教师端</span> 课堂 ' + esc(id.room || cloud().config.defaultRoom) + ' · ' + esc(id.nickname) +
      ' <button type="button" class="cf-btn ghost" data-cf-modal="liveSwitch">切换身份</button></div>' +
      '<h4 class="cf-h4">发布随堂题</h4>' +
      '<label class="cf-field"><span>题干</span><textarea id="cfQStem" rows="2" maxlength="500" placeholder="例如：需求分析阶段的核心产出是什么？"></textarea></label>' +
      '<label class="cf-field"><span>选项（每行一个，A/B/C/D）</span><textarea id="cfQOpts" rows="4" placeholder="需求规格说明书&#10;项目计划&#10;测试报告&#10;用户手册"></textarea></label>' +
      '<label class="cf-field"><span>正确答案</span><select id="cfQAnswer"><option value="0">A</option><option value="1">B</option><option value="2">C</option><option value="3">D</option></select></label>' +
      '<button type="button" class="cf-btn" data-cf-modal="livePublish">发布题目</button>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="archiveCollect">归档本堂课</button>' +
      '<h4 class="cf-h4">弹幕管理</h4><div id="cfLiveDmList" class="cf-live-list"><div class="cf-empty">加载中…</div></div>' +
      '<h4 class="cf-h4">已发布题目</h4><div id="cfLiveQuestionList" class="cf-live-list"><div class="cf-empty">加载中…</div></div>';
    var foot = '<button type="button" class="cf-btn ghost" data-cf-modal="close">关闭</button>';
    openModal("课堂互动 · 教师端", body, foot);
    if(state.live.degraded) showSyncBanner();
    refreshTeacherList();
    var mb = state.modal.querySelector(".cf-modal-body");
    mb.addEventListener("click", function(e){
      var t = e.target;
      if(t.matches && t.matches("[data-hide]")){
        cloud().hideDanmaku(t.getAttribute("data-hide")).then(function(){ toast("已隐藏该弹幕"); refreshTeacherList(); }).catch(function(err){ toast(err.message, "warn"); });
      }
      if(t.matches && t.matches("[data-withdraw]")){
        cloud().withdrawQuestion(t.getAttribute("data-withdraw")).then(function(){ toast("题目已撤回"); refreshTeacherList(); }).catch(function(err){ toast(err.message, "warn"); });
      }
      if(t.matches && t.matches("[data-stats]")) showStats(t.getAttribute("data-stats"));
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
      if(!s.total){
        openModal("答题统计",
          '<p class="cf-sub">题目 #' + esc(qid) + (q ? " · " + esc(q.stem) : "") + "</p>" +
          '<div class="cf-empty">暂无作答，学生答题后会出现在这里。</div>',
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
        rateLine + '<div class="cf-answer-list">' + optHtml + "</div>" + dupLine +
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
      '<div class="cf-live-head"><span class="cf-badge">学生端</span> 课堂 ' + esc(id.room || cloud().config.defaultRoom) + ' · ' + esc(id.nickname) +
      ' <button type="button" class="cf-btn ghost" data-cf-modal="liveSwitch">切换身份</button></div>' +
      '<label class="cf-field"><span>发送弹幕到教师端</span><input id="cfLiveDmText" type="text" maxlength="200" placeholder="输入弹幕，回车发送"></label>' +
      '<button type="button" class="cf-btn" data-cf-modal="liveSend">发送弹幕</button>' +
      '<h4 class="cf-h4">课堂弹幕（与教师端、其他同学互通）</h4><div id="cfLiveDmFeed" class="cf-live-list"><div class="cf-empty">加载中…</div></div>' +
      '<h4 class="cf-h4">当前题目</h4><div id="cfLiveQuestion" class="cf-q-card"><div class="cf-empty">等待教师发布题目…</div></div>' +
      '<p class="cf-sub">弹幕与题目每 2 秒自动同步；无需刷新页面。</p>';
    openModal("课堂互动 · 学生端", body, '<button type="button" class="cf-btn ghost" data-cf-modal="close">关闭</button>');
    if(state.live.degraded) showSyncBanner();
    refreshStudentDanmaku();
    state.live.currentQ = 0;
    if(state.live.lastQuestion) showIncomingQuestion(state.live.lastQuestion);
    var f = byId("cfLiveDmText");
    f.addEventListener("keydown", function(e){ if(e.key === "Enter"){ e.preventDefault(); sendLive(); } });
  }
  function sendLive(){
    var f = byId("cfLiveDmText");
    if(!f || !f.value.trim()){ toast("请输入弹幕内容", "warn"); return; }
    var text = f.value.trim();
    cloud().sendDanmaku(text).then(function(rows){
    var row = rows && rows[0];
    // shortcut: 假设云端返回行 id（SDK 返回 representation）；无 id 时轮询可能重复回显一次
    if(row && row.id != null) state.live.ownDmIds[row.id] = true;
    f.value = "";
    var layer = byId("cfDanmaku");
    shoot(text, "own");
    if(!layer || layer.hidden) toast("弹幕已发送");
    refreshStudentDanmaku();
    f.focus();
  }).catch(function(err){ toast(err.message, "warn"); });
  }
  function showIncomingQuestion(q){
    var box = byId("cfLiveQuestion");
    if(!box) return;
    if(state.live.currentQ === q.id) return;
    state.live.currentQ = q.id;
    var opts = parseOptions(q.options);
    box.innerHTML = '<div class="cf-q-stem">#' + q.id + " " + esc(q.stem) + "</div>" +
      opts.map(function(o, i){
        return '<button type="button" class="cf-q-opt" data-answer="' + q.id + ":" + i + '">' + "ABCD"[i] + ". " + esc(o) + "</button>";
      }).join("");
    var mb = state.modal && state.modal.querySelector(".cf-modal-body");
    if(!mb) return;
    mb.onclick = function(e){
      var b = e.target.closest ? e.target.closest("[data-answer]") : null;
      if(!b) return;
      var parts = b.getAttribute("data-answer").split(":");
      cloud().submitAnswer(parts[0], parts[1]).then(function(){
        toast("已提交答案 " + "ABCD"[parseInt(parts[1], 10)]);
        Array.prototype.forEach.call(box.querySelectorAll(".cf-q-opt"), function(x){ x.classList.remove("picked"); });
        b.classList.add("picked");
      }).catch(function(err){ toast(err.message, "warn"); });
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
    var token = (state.archiveSeq || 0) + 1;
    state.archiveSeq = token;
    openModal("课堂数据归档", '<p class="cf-sub">正在汇总本堂课数据…</p>', '<button type="button" class="cf-btn ghost" data-cf-modal="archiveCancel">取消</button>');
    var room = id.room;
    Promise.all([collectDanmakuAll(), collectQuestionsAll()]).then(function(res){
      var dm = res[0], qs = res[1];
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
            roster: state.roster.学生, danmaku: dm, questions: qs, answers: ans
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
        "、题目 " + qsCount + "、作答 " + ansCount + "）。学号已掩码、昵称已哈希。归档范围为该课堂号下全部已发布题目与弹幕（弹幕最多 1000 条）。</p>" +
      (failedIds && failedIds.length
        ? '<p class="cf-sub">⚠ 以下题目作答读取失败，归档不完整：id ' + esc(failedIds.join("、")) + "</p>"
        : "") +
      '<label class="cf-field"><span>GitHub Personal Access Token</span>' +
        '<input type="password" id="cfArchiveToken" autocomplete="off" spellcheck="false" value="' + esc(token) + '" placeholder="ghp_… 或 github_pat_…"></label>' +
      '<div class="cf-live-list">' + list + "</div>" +
      '<p class="cf-sub" id="cfArchiveStatus">同一课堂同一天再次归档会覆盖同名文件。</p>';
    openModal("归档预览", body,
      '<button type="button" class="cf-btn ghost" data-cf-modal="close">取消</button>' +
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
    var done = 0;
    var btn = document.querySelector('#cfModal [data-cf-modal="archiveUpload"]');
    if(btn){ btn.disabled = true; btn.textContent = "上传中…"; }
    function next(){
      if(!files.length){
        toast("归档完成：" + done + " 个文件");
        if(status) status.textContent = "✓ 已上传 " + done + " 个文件";
        return;
      }
      var f = files.shift();
      getOnlineSha(token, f.path).then(function(sha){
        return putOnline(token, f.text, sha, f.path, "ClassFlow 归档: " + archive.base);
      }).then(function(){
        done++;
        if(status) status.textContent = "已上传 " + done + "/" + total + "：" + f.path;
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
      var raw = JSON.parse(localStorage.getItem(DMPREFS_KEY) || "null");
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
    try { localStorage.setItem(DMPREFS_KEY, JSON.stringify(p)); } catch(e){}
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
          '<label class="cf-dmp-size">我的字号 <input type="number" id="cfDmpOwnSize" min="8" max="48" step="1" aria-label="我的弹幕字号（pt），可直接输入或从右侧下拉选择"> pt</label>' +
          '<select id="cfDmpOwnPreset" title="选择我的字号" aria-label="我的字号选择"></select>' +
        "</div>" +
        '<div class="cf-dmp-opts">' +
          '<label class="cf-dmp-size">其他字号 <input type="number" id="cfDmpOtherSize" min="8" max="48" step="1" aria-label="其他弹幕字号（pt），可直接输入或从右侧下拉选择"> pt</label>' +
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
        '<div class="cf-dmp-foot"><span>仅本机显示；我的弹幕带高亮边框</span>' +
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
      if(!state.danmakuTimer){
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
  document.addEventListener("DOMContentLoaded", function(){
    var local = loadLocal();
    if(local) state.roster = local;
    else loadFromRepo(true).catch(function(){});
    initDock();
    if(cloud() && cloud().getIdentity()){
      cloud().ready().then(startLiveSync).catch(function(){ startLiveSync(); });
    }
  });

  /* 供自动化检查使用 */
  window.ClassFlow = {
    parseText: parseRosterText,
    guessMapping: guessMapping,
    validateRoster: validateRoster,
    computeAnswerStats: computeAnswerStats,
    csvCell: csvCell,
    seedCursor: seedCursor,
    buildArchive: buildArchive,
    maskId: maskId,
    startLiveSync: startLiveSync,
    getLiveState: function(){ return state.live; },
    rosterJson: rosterJson,
    getRoster: function(){ return state.roster; }
  };
})();
