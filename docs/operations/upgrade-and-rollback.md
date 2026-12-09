# 升级、迁移与回滚

## 升级前必做

1. **一致性备份**（禁止直接复制正在写入的 `-wal`/`-shm` 文件）：

   ```sh
   docker compose -f docker-compose.production.yml exec oa-approval \
     node scripts/backup-sqlite.mjs --db /app/data/oa-approval.sqlite --keep 30
   ```

2. 记录当前镜像标签与版本（`/api/health/live` 的 `version` / `commit`）。
3. 确认磁盘空间充足，并安排停机窗口（单实例，升级期间不可用）。

## 升级流程

```sh
# 1. 修改 .env 中的 OA_IMAGE_TAG（或使用新标签）
# 2. 拉取并启动（服务启动时自动执行 drizzle 迁移）
docker compose -f docker-compose.production.yml pull
docker compose -f docker-compose.production.yml up -d

# 3. 冒烟验证
node scripts/smoke-check.mjs --base-url https://<生产域名> --expect-tier production
```

## 数据库迁移说明

- `src/db/schema.ts` 是唯一事实源，迁移 SQL 位于 `drizzle/`，由服务启动时自动执行。
- **迁移不可假设可逆**：升级前必须备份；不要依赖「回退镜像即可回退数据结构」。
- 迁移在启动阶段执行，失败时服务不会进入就绪状态（`/api/health/ready` 返回 503）。

## 异常回滚

回滚 = **恢复数据 + 回退镜像**：

```sh
# 1. 停止服务
docker compose -f docker-compose.production.yml down

# 2. 恢复升级前备份（覆盖前必须确认服务已停止）
docker compose -f docker-compose.production.yml run --rm --entrypoint node oa-approval \
  scripts/restore-sqlite.mjs \
  --from /app/data/oa-backups/<备份文件>.sqlite \
  --db /app/data/oa-approval.sqlite --force

# 3. 回退镜像标签并启动
#    修改 .env 中的 OA_IMAGE_TAG 为升级前标签
docker compose -f docker-compose.production.yml up -d

# 4. 冒烟验证
node scripts/smoke-check.mjs --base-url https://<生产域名> --expect-tier production
```

## 决策树

| 现象 | 处理 |
| --- | --- |
| 新容器无法就绪且日志指向迁移失败 | 恢复备份 + 回退镜像 |
| 服务就绪但业务接口异常 | 先看结构化日志与请求 ID，再决定是否回滚 |
| 升级后数据缺失或错乱 | 立即停止服务，恢复备份，不要继续写入 |
| 仅配置错误 | 修正 `.env` 后重启，无需回滚数据 |

## 注意事项

- 单实例部署：升级与回滚都会造成短暂不可用，需提前公告。
- 回滚后必须重新执行冒烟检查，并核对关键业务数据（用户、模板、审批单数量）。
- 附件与备份目录同处数据卷，回滚数据库不会回滚附件文件；附件误删需单独从备份卷恢复。
