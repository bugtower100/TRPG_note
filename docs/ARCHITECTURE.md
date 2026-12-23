# TRPG 模组笔记架构说明

## 运行模式

- **桌面便携版 / Android 单机版**：`BTR_AUTH_MODE=local`（默认）。服务只监听 `127.0.0.1`，本机档案免密选择；旧浏览器本地账号会在首次启动时通过 `/api/auth/import-legacy` 导入服务端并保留原用户 ID。Android 额外使用每进程一次性 cookie token 只允许 WebView 本机访问。
- **Docker / 局域网共享模式**：`BTR_AUTH_MODE=shared`（Docker 镜像已设置，监听 `0.0.0.0`）。使用服务端账号会话（HttpOnly Cookie），开放注册；所有 `/api/*` 业务接口都要求已登录会话。桌面版需要局域网共享时，设置 `BTR_AUTH_MODE=shared` 与 `BTR_HOST=0.0.0.0` 后重启。

## API 契约流水线

1. 所有 `/api/*` 业务接口都由根目录 `huma_bridge.go` 注册为 Huma operation；旧 Gin 业务路由已移除，Gin 仅作为 HTTP 引擎、静态 `/web` 资源和内置 Huma OpenAPI/文档路由使用。
2. 在 `ui/` 下执行 `npm run export:openapi` 通过 `--export-openapi` 导出运行时生成的 `openapi/openapi.json`。
3. 在 `ui/` 下执行 `npm run generate:api` 使用 heyapi 生成 `src/generated/api`（SDK + 类型）。
4. 页面/hook 通过 TanStack Query 调用 `src/services/*` facade；service 内部调用生成客户端（`getGeneratedApiClient()`），禁止新增裸 `fetch`（`releaseCheckService` 的外部 GitHub 请求除外，由 ESLint 规则约束）。

## 数据与身份

- SQLite 存储模组文档（`campaign_documents`，按文档类型保存 JSON）、协作对象、会话（`sessions`）与用户（`users`）。
- `users.PasswordHash` 使用 bcrypt；旧本地 FNV 哈希在首次成功登录时升级。模组加入密码新值使用 bcrypt（`bcrypt:` 前缀），旧的 SHA-256 值保持兼容校验。
- 用户 ID 沿用旧版本的确定性 `u_<hash>` 格式，确保迁移后模组所有权、成员关系、版本记录和分享不失效。
- 旧 `/api/storage/*` KV 接口与 `storageAdapter` 已下线；`kvs` 表仍由服务端迁移逻辑读取，用于 v1→v2 升级与协作配置兼容存储。

## 前端本地状态

`localStorage` 仅用于纯 UI 偏好与阅读状态：主题、上次打开的模组、列表筛选、阅读记忆、引导标记、规则库设置、自定义主题；账号和模组数据以服务端 API 为准。


## 仓库布局

```text
go.mod / main.go             # Go module 在仓库根目录
internal/store/              # 数据模型
internal/auth/               # 会话、鉴权中间件与登录路由
internal/resource/           # 资源库、上传与引用解析
internal/app/                # 领域 handler、迁移、备份、Huma 契约与路由装配
internal/dbdoctor/           # 数据库检查实现
cmd/database-doctor/         # 独立数据库检查工具
ui/                          # React + Vite 前端（自包含 package.json）
android/                     # Android WebView 壳与 APK 打包脚本
openapi/openapi.json         # 由 Go 运行时导出的 API 契约
release/                     # 构建产物（gitignored）
```

Go 通过 `//go:embed all:ui/dist` 直接嵌入前端构建产物；`ui/dist/.gitkeep` 作为干净检出时的占位文件。构建顺序为：`cd ui && npm run build` 后回到仓库根执行 `go build`。Android 构建脚本使用 `-overlay` 把 Android 专用前端产物映射到 `ui/dist` 后编译 Go 引擎。
