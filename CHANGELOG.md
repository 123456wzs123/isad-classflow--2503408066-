# CHANGELOG

记录格式：日期 · 改动文件 · 改动原因 · 验证命令与结果。

## 2026-12-11

- **骨架搭建**
  - 新增：`01`–`08` 文档骨架、`时间日志.md`、本文件、`tests/`（断言脚本 + 云端 mock）
  - 基线：`git init` 后首个提交（v1.0 原版快照）
  - 原因：期末上机考试（标准版范围：A1 + A4 + A2 + 课堂数据入仓 + 自动化测试）
  - 验证：`node --check classflow.js`、`node --check classflow-cloud.js` 通过；`node tests/run-tests.js` 通过
  - 备注：原版完整备份在 `桌面/教材/ISAD-原版备份-v1.0-20261211/`（与工作副本 `diff -rq` 无差异）
- **剔除同学作业目录**
  - 文件：删除 `2026作业空间/`；`.gitignore` 增加忽略规则
  - 原因：含同学姓名、学号与作业，公开推送仓库会泄露第三方个人信息
  - 验证：`git ls-files | grep 2026作业空间` 无结果；备份目录仍保留原版

## 格式示例（后续照此追加）

```
## YYYY-MM-DD
- feat(classflow): 重复学号检测与行号提示
  - 文件：classflow.js（confirmImport/renderPreview）
  - 原因：BUG-01，FR-01
  - 验证：node tests/run-tests.js（TC-01-1 通过）；Playwright 实测截图 xxx
```