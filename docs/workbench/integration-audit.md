# Workbench SDK 与 OA 接入审计

审计基线：OA `cc0c0193cce08c3d7a2b6ebb035f4e7b97b5a8be`；官方 SDK `main` 快照 `62cbf914011a47603ffffb77f87ea30605fb5ec3`，Node SDK `@basilos-ai/workbench-sdk` `0.1.0-beta.9`。本地 beta.9 tarball 由该快照的 `packages/workbench-sdk` 使用锁定的 npm 构建依赖执行 `npm pack` 生成；SHA-256 为 `668f30f229a92f6315795c9770ce9274ee32d73ed7d748033fb651b9c7087149`。

## 能力与责任边界

SDK 负责 Workbench 网关身份验证、Action scope 与身份模式检查、浏览器用户断言验证、OIDC/JWKS 发现和 `users.sync` 入站签名验证。NestJS 入口在 `@basilos-ai/workbench-sdk/nestjs`，包括 `WorkbenchModule.forRoot()`、`@ExposeApi()`、`@WorkbenchActor()`、`@WorkbenchPublic()`、`WorkbenchRegistry.openApi()`。`contractOnly: true` 只让 SDK 管理明确暴露的 Action；OA 的浏览器 session/用户与对象授权继续归应用业务层。

SDK actor 类型名为 `Actor`，提供 `getIdentityMode()`、`getScopes()`、`hasScope(scope)`、`userId()` 等 API；SDK 没有名为 `OAuthActor` 或 `OAuthScope` 的导出。Scope decorator/metadata 和已验证 actor 上的 granted scopes 是 SDK 能力；目标 Workbench 部署是否发布 API、配置 scope grant、接受身份模式仍需在真实平台检查。

## 四个专项边界

| 专项                          | SDK / OA 现状                                                                                                                                                                                                                                                           | 落地约束与未证实项                                                                                                                                                                                                                              |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| #90 SDK 版本与运行配置        | SDK beta.9 有 NestJS gateway adapter、客户端配置和 `getBrowserUser`。OA 原先 pin beta.7，`src/app.module.ts` 已采用 `WorkbenchModule.forRoot({... contractOnly: true})`，`src/main.ts` 负责 bootstrap。                                                                 | 统一由 `src/workbench/config.ts` 校验配置；生产需 URL、API audience、正整数 application ID，以及固定 `expectedIssuer` 或明确选定 `well-known` discovery。SDK 实际连接的 URL、安全解析和网关发现仍以运行环境为准。                               |
| #91 浏览器 SSO 与用户生命周期 | OA `BrowserIdentityGuard` 调用 `sdk.getBrowserUser(headers, applicationId)`，用 Workbench 用户 ID 映射本地用户。SDK `client.logout()` 只返回 `/_wb/logout`，文档要求浏览器 POST 且网关后端支持该协议。SDK `receiveUserSync()` 校验 `active`、`version` 与同步调用身份。 | OA 当前没有退出表单；beta.9 没有主题 API。基线同步接收代码没有把 `update.active` 写入本地状态，停用事件不会触发 OA 本地 Guard 拒绝。该生命周期闭环归 #91；需保持同步版本/状态原子提交并验收真实发送方。目标网关退出协议和宿主外观也未实机确认。 |
| #92 个人中心                  | beta.9 `getBrowserUser()` 提供稳定 Workbench ID、username 与 displayName；OA 有本地账号、角色和组织管理能力，但 SDK 不提供个人中心、组织编辑或偏好存储 API。                                                                                                            | 身份与组织来源字段在个人中心应只读展示；OA 业务权限由 OA 的本地角色/组织授权控制，不能从浏览器 claims 推导或修改平台身份。用户可编辑的审批/界面偏好属于 OA 业务数据，应独立保存且不得被用户同步覆盖。                                           |
| #93 Action 契约 / CLI         | beta.9 `WorkbenchRegistry.openApi(document)` 依赖 Nest route registry 与应用提供的 OpenAPI 文档；SDK client 提供 contract 发布 API。OA 已用 `@ExposeApi` 与 `@WorkbenchActor`，契约当前由 `src/workbench/contract.ts` 构造。                                            | 预览应使用本地内存配置且不得要求生产凭证；publish 才加载经校验的 Workbench URL/audience/issuer 和成对服务凭证。OpenAPI 构造与发布脚本不会代替网关鉴权或平台授权。发布后的 revision 和实际平台 API/scope 仍需验收。                              |

## 配置安全约束

- `WORKBENCH_URL`、`WORKBENCH_API_AUDIENCE`、`WORKBENCH_APPLICATION_ID` 由同一 loader 读取；生产禁止依赖开发默认值。
- 固定 issuer 使用 `WORKBENCH_EXPECTED_ISSUER`；若以 OIDC discovery 返回值作为信任依据，需明确设置 `WORKBENCH_ISSUER_MODE=well-known`。两者不能同时设置。
- 禁止 URL 中出现用户名、密码、query 或 fragment。HTTPS 为默认要求；明示 `WORKBENCH_ALLOW_INSECURE_LOCALHOST=true` 时才接受 `localhost`、`127.0.0.1` 或 `::1` 上的 HTTP。
- client ID 与 secret 必须同时出现。任一项可由对应 `_FILE` 加载；读取失败的错误不包含文件内容或凭证值。
- beta.9 配置选项兼容 NestJS 11 peer dependency；OA 保留 `AppModule.register({workbench, applicationId, dbContext})` 供集成测试显式注入。
- 非生产且未配置 URL 时使用不可路由的 `https://example.invalid`；真实 HTTP 地址仍必须是显式指定的 localhost 并启用开关。开发 auth 分支不调用 Workbench SDK 网络。
- `OA_SEED_DEMO=true` 仅在非生产环境使用。演示用户已存在时启动不应更新姓名、邮箱、角色、部门或汇报关系；模板只在没有模板且保留的演示管理员仍具管理员角色时补种。

## beta.9 构建复现

本仓库固定 SDK 源快照 SHA 和 beta.9 构建依赖 lock。给脚本传入 SDK 源仓库 checkout（不得在该 checkout 写入文件）：

```sh
node scripts/build-workbench-sdk-beta9.mjs /tmp/oa-workbench-sdk-integration
```

脚本校验 SDK HEAD 与版本，复制源码到临时目录，使用 `scripts/locks/workbench-sdk-beta9-package-lock.json` 执行 `npm ci`，再运行 `npm pack`。最终 tarball 由 OA `package.json` 和 `package-lock.json` 锁定，Docker build 复制同一文件。

## 证据来源

- SDK `packages/workbench-sdk/src/nestjs.ts`、`src/types.ts`、`src/client.ts`、`src/user-sync.ts`、`README.md`、`INTEGRATION.md`。
- SDK `examples/fieldnotes/src/identity.ts` 与 `examples/fieldnotes/src/note-actions.controller.ts` 展示 browser user / Action actor 接法；其中 localhost rehearsal 不证明生产网关已开通能力。
- OA `src/app.module.ts`、`src/main.ts`、`src/workbench/browser-identity.guard.ts`、`src/workbench/user-sync.controller.ts`、`src/workbench/user.service.ts`、`src/workbench/action-approval.controller.ts` 和 `src/workbench/contract.ts`。

上述为代码与文档审计。没有在目标 Workbench 实例核验平台注册项、授权、退出支持、issuer 配置或 hosted app 外观。

本地验证未执行 Docker image build；执行环境的 Docker daemon 不可用。Docker 构建状态应如实记录为未执行，不代表构建成功。

CI 的 frontend-and-e2e job 另行构建 Storybook；启动浏览器前安装 `fonts-noto-cjk` 并用 `fc-list` 明确要求 `Noto Sans CJK SC:lang=zh-cn`，始终上传合成 Playwright 证据（`test-results/`、`playwright-report/`，保留 7 天）。

## 2026-12-10 最新 SDK 与真实联调复核

- 只读 GitHub 查询确认官方 `workbench-sdk` `main` 为 `106aaecfd8789a0d504b06e990456be4c8d9af87`（2026-12-10），Node SDK 源码版本 `0.1.0-beta.10`。本地 SDK checkout 实际停在 `feat/9-python-sdk` / `dbc7302`，Node 包还是 beta.7；它不是 OA 依赖来源。OA checkout 为 `9a2f52b`，实际依赖仍是仓库内 beta.9 tarball。官方 compare 显示 beta.10 相对本次 beta.9 审计基线的 Node 改动是新增本地文件选择器、iframe 主题/语言读取和侧栏入口注册；fieldnotes 源码未改，只更新依赖锁。
- beta.10 没有提供 OA 当前所需的 Agent Session 创建、消息发送/流式响应或 Action 轨迹接口；`CONTRACT.md` 仍只明确用户确认的一次性授权码、`authorization_code` 兑换和 `asUserWithCode(code)`。beta.9 OA tarball 已有 `asUserWithCode`、`readUserContext`、`publishContract` 和 `publishSkill` 声明。beta.10 的 `file-picker` 只从浏览器读取用户选择的 File/目录，不上传文件、不定义服务端文件协议。fieldnotes 示例展示的 Studio 元数据/文件 URL、按用户权限复核和有界下载，再将文本作为 Workbench Chat JSON 附件发送；它不等于通用 OA Session 接口。
- **本次保留 beta.9，不因版本号单独升级。** OA 当前使用的 Node/NestJS 网关验签、Action/Scope、浏览器用户和契约发布入口在 beta.10 中没有发现破坏性变更；新增文件选择能力与 OA 现有附件链路不同，OA 已有自己的授权上传接口和原生文件输入。GitHub Packages 版本查询在当前可见 API 中返回 Package not found，未能确认 beta.10 可安装发布包；官方 README 也说明源码版本可用不代表发布成功。因此现在升级需要新增 beta.10 固定 SHA、依赖锁、可复现打包与 tarball，并复跑 package gate、集成和容器构建验证；若产品确需 SDK 文件选择或侧栏功能，再按此范围升级。Node 运行时要求 `>=22.12` 与 OA `>=22.13` 相容，Nest peer 范围也相容，但这不是集成已验证。
- **真实平台联调当前阻塞。** 此 checkout 没有 `.env`、`.env.local` 或实际 staging 配置；`deploy/staging.env.example` 的 Application ID 和 bootstrap admin ID 为空。当前执行环境的 `WORKBENCH_URL`、`WORKBENCH_API_AUDIENCE`、`WORKBENCH_APPLICATION_ID`、client ID/secret 及 `_FILE` 凭据和 `OA_EVAL_ENABLE_LIVE` 均未设置。示例主机不能证明是隔离测试租户；没有可核验的测试租户、Workbench 测试用户/Scope grant、Session API 合同或适配器。当前观察到的 Node/Playwright 进程属于本地测试运行，不能当作平台会话。Docker daemon 不可用，不能据此声称容器运行验收成功。
- 可执行接入顺序：由平台侧提供并确认隔离测试租户、应用 ID/audience/issuer、测试成员及最小 Action Scope 授权；提供官方 Session 创建、消息/流式与文件协议及测试身份授权流程后，编写受信任 `live-workbench` adapter，向 runner 注入测试配置并将 OA 合成场景指向独立临时数据库，检查独立 oracle、权限/撤权轨迹和隔离清理。若只需验证 OA Action，仍须先用该隔离租户完成一次性用户授权及真实 gateway 请求；这不能替代 Agent Session 任务评估。不得将样例域名、协议 fixture、3108 演示库或本地 Action 直调记作真实 Agent 验收。
