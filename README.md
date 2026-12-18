# 《信息系统分析与设计》数字教材

苏州大学《信息系统分析与设计》（ISAD）课程配套资源，面向信息资源管理专业本科生。教材以信息系统分析与设计方法为主线，结合智能体与低代码开发实践，提供章节内容、互动练习、附录与案例资源。

> 在线站点：<https://dsdh-ar.github.io/ISAD/>

## 内容

| 路径 | 内容 |
| --- | --- |
| [`html教材/`](html教材/) | 教材门户、章节正文及各章互动练习 |
| [`html教材/project-packs.html`](html教材/project-packs.html) | 信息资源管理大类三套场景项目包（档案/政务、图书馆、竞争情报与流程自动化） |
| [`pages/appendix.html`](pages/appendix.html) | 课程附录正文 |
| [`pages/legacy/`](pages/legacy/) | 已归档的章节与附录旧网址跳转页 |
| [`style.css`](style.css)、[`app.js`](app.js) | 全站样式与交互 |
| [`classflow.js`](classflow.js)、[`classflow-cloud.js`](classflow-cloud.js)、[`vendor/xlsx.full.min.js`](vendor/xlsx.full.min.js) | ClassFlow 悬浮条逻辑、云端师生互动数据层与本地 Excel 解析库 |
| [`images/`](images/)、[`media/`](media/) | 教材配图、操作截图与案例素材 |
| [`media/前沿文献_候选清单.md`](media/前沿文献_候选清单.md)、[`media/AI蓝皮书.md`](media/AI蓝皮书.md) | 补充阅读资料 |
| [`media/智能体创新实践汇编_案例提取.md`](media/智能体创新实践汇编_案例提取.md)、[`pages/智能体创新实践汇编_思维导图.html`](pages/智能体创新实践汇编_思维导图.html) | 案例库提取文本与可视化思维导图 |
| [`media/职业与资格速查表.docx`](media/职业与资格速查表.docx) | 职业与资格参考 |
| [`项目复现的环境依赖问题.md`](项目复现的环境依赖问题.md) | 环境复现与依赖问题记录 |
| [`10-跨电脑联调说明.md`](10-跨电脑联调说明.md) | 多台电脑/真实云端联动方式与实测记录（含 `tools/cloud-proxy.py` 局域网同源代理用法） |

## 使用

- 从 [`html教材/index.html`](html教材/index.html) 浏览教材。
- 在 [`html教材/`](html教材/) 中打开 `game_chNN.html` 体验对应章节练习。
- 根目录 [`index.html`](index.html) 是 GitHub Pages 首页入口，会跳转到教材门户。
- 章节及附录正文分别位于 [`html教材/`](html教材/) 和 [`pages/`](pages/)。旧网址跳转页收纳在 [`pages/legacy/`](pages/legacy/)；根目录保留 GitHub Pages 首页入口。
- 环境复现与依赖问题记录见 [`项目复现的环境依赖问题.md`](项目复现的环境依赖问题.md)。

## ClassFlow 课堂悬浮条

课程各页右下角提供 **ClassFlow** 悬浮条，含「名单 / 互动 / 弹幕 / 练习 / 上传」五个按钮。

- **名单**：首次点击（课程首页会自动弹出）可导入选课名单；支持 Excel 复制粘贴、`.xls` / `.xlsx` 工作簿、CSV / TSV / TXT / JSON 文件，导入前可确认列对应关系。名单含序号、学号、姓名、专业，可在表中逐人标记正常 / 请假 / 缺勤 / 迟到 / 早退 / 其他并填写备注。Excel 解析库已内置于 `vendor/`，无需联网。
- **上传到线上仓库**：点「上传到线上仓库」，填入具有本仓库 Contents 写权限的 GitHub Personal Access Token，即可把 [`选课名单.json`](选课名单.json)（含上述四个字段及状态、备注）直接提交到 `main` 分支；已存在文件时会自动带上 SHA 更新提交。令牌可选择仅在本次浏览器会话记住，不写入本地文件。经典 token 勾选 `repo`，fine-grained token 授予本仓库 `Contents: write`。
- **本地备用方式**：名单面板的「写入本地目录」可借助 File System Access API 直接写入仓库根目录（需授权），「换本地目录」可重新绑定；不支持时会自动下载 JSON。状态与备注保存在本机 `localStorage`。
- **互动（云端师生互通）**：真实云端跨电脑联调两种方式——① 推荐：在教师电脑运行 `python tools/cloud-proxy.py 8080`，各设备（同一局域网）浏览器打开 `http://<教师电脑IP>:8080/html教材/index.html`（脚本托管静态页并把 `/.cloud/*` 反向代理到 WorkBuddy 云端，绕开 CORS 白名单）；② 每台电脑本地 `python -m http.server 8000` 打开 `http://localhost:8000/html教材/index.html`（该 origin 在云端白名单内）。GitHub Pages 静态页用于浏览与演示模式 mock。教师先凭口令（`isad-teacher-2026`）创建/进入课程（年级号 + 课程号 + 课程名称 + 教师姓名），之后才能导入该课程的选课名单（名单按课程分存；学号与姓名为必填，学号 8–12 位数字且不重复，导入时状态只能预设正常/请假）；学生先选年级与课程（选项显示课程名称 · 教师姓名 · 课程号），输入该课程名单中的学号进入，进入后身份锁定（不可切换）。课堂内支持：学生发弹幕与查看课堂弹幕列表、学生签到（教师发布签到后，教师端显示已签到/未签到名单并提示）、教师发布限时题目（学生端倒计时与截止后禁答，教师端可看未作答名单）、在线人数（学生进入课堂后心跳计数）、教师结束课程并生成考勤名单（已签到=正常、请假、未签到且未请假=缺勤）。数据存于 WorkBuddy 云端（`cf_danmaku` / `cf_questions` / `cf_answers` 三表；签到/在线/名单同步等控制消息复用 `cf_danmaku` 的控制前缀过滤，课程目录与名单同步使用控制消息分片）。**教师口令仅用于本机切换演示角色，不是安全鉴权**；学生端通过列级权限无法读取答案列。教师点「结束课程并生成考勤名单」后立即退出教师端、学生端被强制退出且该课程从选课列表移除；一位教师同一时刻只能有一门进行中的课程，需先结束当前课程才能新建；归档请在结束课程前操作。
- **弹幕**：本机展示的本地弹幕层，不上传、不共享（与「互动」中的云端弹幕相互独立）。点击「弹幕」开启并在右下角打开输入浮层；已开启时再次点击只重新打开输入浮层，关闭弹幕需点浮层内的「关闭弹幕」。浮层可设置「我的字号 / 其他字号」（pt 数值输入 8–48，或从常见字号下拉框选择，我的 ≥ 其他）、字体（对自己和其他弹幕同时生效）与其他弹幕颜色；自己发送的弹幕带高亮黄色边框并固定在前两条轨道（不使用文字标签）。
- **练习**：汇总九章练习与实验体系、场景项目包入口。

教材章节位于 `html教材/`，通过相对路径引用根目录中的样式、脚本、图片、媒体和练习。请勿删除仍被页面引用的资源。

## 许可

- 课程材料的版权与使用限制见根目录 [`LICENSE`](LICENSE)。
- 教材中派生自 yeasy《智能体 AI 权威指南》v1.0.0 的内容按 CC BY-NC-SA 4.0 使用。再利用时须遵守署名、非商业使用和相同方式共享要求：<https://creativeco[...]

## 维护

修改后检查网页资源路径和章节导航，并运行：

```bash
git status
git diff --check
```

推送到 `main` 后，GitHub Actions 会自动发布站点。

## 贡献者
建议所有同学选取或者设计一个比较个性化的头像。
以下人员为本教材仓库的贡献者（按原始名单顺序）：

| 姓名 | 账号 |
| --- | --- |
| 丁家友 | [sghpedc5279](https://github.com/sghpedc5279) |
| 李美琪 | — |
| 胡敏 | — |
| 徐吉涛 | [XJT200510](https://github.com/XJT200510) |
| 张辰宇 | [GreenWich480](https://github.com/GreenWich480) |
| 赫然·斗漫呢 | — |
| 顾家僖 | — |https://github.com/Gugu0422
| 窦玮琦 | [doradora0222](https://github.com/doradora0222) |
| 吴思逸 | — |
| 龚思浓 | [cascade-0307](https://github.com/cascade-0307) |
| 王思怡 | — |
| 陆雯宇 | — |
| 王小予 | [kayaksss](https://github.com/kayaksss) |
| 徐鸿影 | [usagi487](https://github.com/usagi487) |
| 李明媛 | [mingming0808—](https://github.com/mingming0808?tab=repositories) |
| 张奕涵 | — |
| 姜均亿 | — |
| 王耀主 | [wyz061204](https://github.com/wyz061204)— |
| 郭晓晗 | [12345asd177](https://github.com/12345asd177) |
| 丁燕楠 | [yanwang-yan](https://github.com/yanwang-yan) |
| 江翊宁 | [fall12138](https://github.com/fall12138) |
| 唐嘉卓 | — |
| 周振豪 | — |
| 蔡可欣 | [0824-maker](https://github.com/0824-maker) |
| 夏薇 | [tangshi1999](https://github.com/tangshi1999) |
| 闫玉菲 | [beautifu1-girl2006] (https://github.com/beautifu1-girl2006)|
| 罗琳 | — |
| 肖昳霖 | [ShellFish3568](https://github.com/ShellFish3568) |
| 江文欣 | [jjjj061118](https://github.com/jjjjj061118) |
| 刘雨霏 | [MIAgitup](https://github.com/MIAgitup) |
| 王檬缘 | — |
| 甘宇涵 | — |
| 李子妍 | — |
| 王宇 | [xinghuo-wy](https://github.com/xinghuo-wy) |
| 王思彤 | [wincent928](https://github.com/wincent928) |
| 俞思文 | [yusiwen1021](https://github.com/yusiwen1021) |
| 成塘 |  [plug2778](https://github.com/plug2778) |
| 何梓萱 | [18356381572-cmd](https://github.com/18356381572-cmd) |
| 胡佳宁 | — |
| 董润叶 | — |
| 王晨雨 | Y_eaaa0611 |
| 曹蕊 |[ruiruirui0719](https://github.com/ruiruirui0719) |
| 高梓涵 | — |
| 顾问 | [huitoukanmenkou](https://github.com/huitoukanmenkou) |
| 周倩颖 | [Sylvia777777](https://github.com/Sylvia777777)|
| 艾克代·艾麦提 | [aabb0101aa](https://github.com/aabb0101aa) |
| 周煜莹 | [ttaango](https://github.com/ttaango) |
| 顾金昊 | [wudengfen-gjh](https://github.com/wudengfen-gjh) |
| 李沁婷 | — |
| 谢礼翰 | — |
| 瞿李睿 | [qulirui](https://github.com/qulirui) |
| 王妍佳 | [ouhuangjianglinme](https://github.com/ouhuangjianglinme) |
| 胡圆圆 | [soydcjus](https://github.com/soydcjus) |
| 沈慧 | [shiloh2006](https://github.com/shiloh2006) |
| 瞿欣媛 | — |
| 武晨雨 |2503408053|
| 华本源 | — |
| 魏佳琪 | [Weijiaqi2503408055](https://github.com/Weijiaqi2503408055) |
| 陆伊琳 | evelyn610520 |
| 于溪语 | [Ruirui-Sketch](https://github.com/Ruirui-Sketch) | 
| 赵奕佳 | [qtdmt0427-ship-it](https://github.com/qtdmt0427-ship-it) |
| 王天岑 | [wangtiancen0927](https://github.com/wangtiancen0927) |
| 王语嫣 | [wyy21](https://github.com/wyy21) |
| 杨纯淳 | [ychunch](https://github.com/ychunch) |
| 邢杜鑫 | [DDDDDD0108](https://github.com/DDDDDD0108) |
| 周爱凡 | [TangerineSeas](https://github.com/TangerineSeas)|
| 林玮辰 | [lwc-64](https://github.com/lwc-64) |
| 李可玥 | [HecateLEE](https://github.com/HecateLEE) |
| 王争帅 | — |
| 熊梓淇 |Xiong-zi-qi https://github.com/Xiong-zi-qi/-|
| 嘎松卓玛 | — |
| 贵桑德吉 | [gsdj18](https://github.com/gsdj18)|
| 张力文 | [alexwen111](https://github.com/alexwen111) |
| 王涛 | [wt192349](https://github.com/wt192349) |
| 俞楷锋 | — |
| 戴欣阳 | — |
