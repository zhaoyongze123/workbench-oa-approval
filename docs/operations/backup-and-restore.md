# 备份与恢复

## 备份机制

- 使用 SQLite **在线备份接口**（`better-sqlite3` 的 `backup()`），保证一致性。
- 备份完成后立即执行 `PRAGMA integrity_check`，校验失败即报错。
- **禁止**直接复制正在写入的 `.sqlite`、`-wal`、`-shm` 文件。

## 目录位置

| 内容 | 默认位置 |
| --- | --- |
| 数据库 | `OA_DB_PATH`（生产为 `/app/data/oa-approval.sqlite`） |
| 附件 | `OA_UPLOAD_DIR`（默认 `<数据库目录>/oa-uploads`） |
| 备份 | `OA_BACKUP_DIR`（默认 `<数据库目录>/oa-backups`） |

生产编排中三者同处命名卷 `oa_data:/app/data`，因此**备份数据卷即同时覆盖数据库、附件与历史备份**。

## 备份操作

命令行（推荐，升级前必做）：

```sh
docker compose -f docker-compose.production.yml exec oa-approval \
  node scripts/backup-sqlite.mjs --db /app/data/oa-approval.sqlite --keep 30
```

管理后台：管理员可在「系统设置 → 数据」触发备份并下载（`POST /api/admin/settings/backup`）。

保留期：脚本 `--keep <天数>`；管理后台按系统设置 `data.backupRetentionDays` 清理。

## 恢复操作

1. **停止服务**（恢复期间禁止写入）。
2. 执行恢复（默认拒绝覆盖现有数据库，需显式 `--force`）：

   ```sh
   docker compose -f docker-compose.production.yml run --rm --entrypoint node oa-approval \
     scripts/restore-sqlite.mjs \
     --from /app/data/oa-backups/<备份文件>.sqlite \
     --db /app/data/oa-approval.sqlite --force
   ```

3. 启动服务并执行冒烟检查。
4. 核对关键数据（用户数、模板数、审批单数）与附件可访问性。

恢复脚本会先校验备份完整性，再清理目标库残留的 `-wal`/`-shm` 后覆盖。

## 恢复演练

- 至少每季度在**非生产环境**用真实备份做一次恢复演练，记录耗时与结果。
- 演练必须包含：恢复 → 启动 → 冒烟 → 业务抽检（登录、发起审批、审批、附件下载）。

## 未验证范围

- 备份/恢复脚本仅在临时 SQLite 上完成往返验证，**未在生产数据量与真实卷上演练**。
- 附件目录的独立恢复流程未自动化，需人工从卷备份恢复。
