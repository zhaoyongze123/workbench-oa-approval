# Workbench 生产发布（应用包 / 契约 / Skill）

## 应用包（App ZIP）

```sh
# base URL 必须是生产 HTTPS 域名；脚本会校验 schemaVersion、Action 数量、路径与 scope
node scripts/build-app-zip.mjs --output /tmp/OA_Approval_app_v1.0.0.zip --base-url https://<生产域名>
```

- `manifest.yaml` 中 `variables.base` 默认值为 `https://oa.workbench.aos.work`，**生产发布必须显式覆盖**。
- 发布流水线 `.github/workflows/release.yml` 使用仓库变量 `OA_APP_BASE_URL` 覆盖，并上传应用包与契约产物。
- 打包脚本会校验：Action 与 OpenAPI 契约逐项对应、Skill 文档覆盖全部 Action。

## OpenAPI 契约与 Skill 发布

```sh
# 预览（不联系 Workbench，使用内存容器）
node scripts/export-contract.mjs --output /tmp/oa-contract.json --version oa.approval.v2

# 正式发布（需要真实环境配置与授权）
node scripts/export-contract.mjs --publish --version oa.approval.v2 --state ./data/workbench-contract-release.json
node scripts/export-contract.mjs --publish --skill --version 1.1.0 --state ./data/workbench-skill-release.json
```

关键边界：

- 发布状态文件记录目标 URL、Application ID、Audience、Client ID 与 Revision；**同一发布记录必须由单实例/单发布者使用**。
- 写入前落盘 `pending`；网络失败或响应丢失时保留同一版本、原文档与原 Revision，**禁止换内容覆盖未知结果**。
- 回退内容必须以**新版本号**发布；历史版本不能隐式重放。
- 平台 409 冲突需人工核对当前版本与 Revision 后处理，工具不自动覆盖。
- 目标部署是否支持 contracts / skills 发布接口、以及是否授予 `skills.publish`，需在真实平台确认。

## 身份与同步

- 业务 Action 全部为 `user_delegated`，Web 与 Agent 共用同一 Workbench 用户 ID 与对象级权限。
- 应用身份仅用于 `users.sync` 等基础集成能力，**不能代替成员审批**。
- 用户同步按 `version` 单调更新，旧版本或重复投递会被忽略；`active=false` 会停用本地账号。

## 未验证范围

- 真实平台的应用注册、scope 授权、contracts/skills 发布、Revision 冲突与回滚语义**均未实机验证**。
- 平台退出协议与宿主外观未确认。
- 本轮**未执行任何真实发布**。
