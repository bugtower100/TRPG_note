# 项目结构与维护

## 运行与构建

- `src/` 是 React 应用。页面通过 `src/services/` 访问服务端，查询键集中在 `src/query/queryKeys.ts`。模组数据按用户和模组区分，资源库由同一服务器上的账号共享。
- `server/` 是 Go 模块。入口装配 Gin 路由、SQLite、迁移和备份。`internal/auth` 管理账号与会话，`internal/resource` 管理资源文件与引用，`internal/store` 定义共享数据库模型。
- `android/` 保留独立构建入口。离线版使用本机服务和固定身份 `android-local`，通过系统文件选择器保存导出文件。
- 全新检出后，`server/resource/` 只跟踪版本文件，Go 测试和 API 开发可以直接运行。发布或运行内嵌界面前，先在仓库根目录执行 `npm ci` 和 `npm run build`。构建会重新生成该目录，切勿将存档放在其中。
- 根目录 `version.txt` 是版本来源。更新版本时同步 npm 清单及锁文件，执行前端构建后运行 `npm run check:version`。桌面、Android 和 Docker 仍使用原发布流程。

## 账号迁移与运行模式

升级前停服备份整个数据目录（含 SQLite 文件、图片和附件），保留旧浏览器数据。在源码目录运行时，应先把备份放到仓库外，再更新代码。

| 模式 | 监听地址 | 账号与管理 |
| --- | --- | --- |
| 桌面默认本机模式 | `127.0.0.1` | 输入名字创建档案，密码可选。设置密码后可在首页账号菜单开启共享，彻底退出并重启生效。 |
| 共享模式（Docker 默认） | `0.0.0.0` | 登录需要密码，任何能访问服务的人均可注册。请限制访问范围，远程使用 HTTPS。 |
| Android 单机版 | 回环地址 | 自动进入本机档案，无法切换为共享模式。 |

运行环境可设置 `BTR_AUTH_MODE=local` 或 `BTR_AUTH_MODE=shared`，也可在 `config.yaml` 写入 `auth_mode`。显式指定模式会锁定页面开关。切换模式后需重新登录。数据库仍由 `BTR_DB_PATH` 指定，默认使用 `data/storage.db`。

1. 本机直连时，用原浏览器打开原地址。不同浏览器、域名和端口各自保存旧档案。服务端按原 ID 事务导入账号，保留模组成员关系。全部导入确认后才清理对应的旧账号记录。旧密码首次验证成功后升级存储格式。
2. 如果提示冲突或格式错误，保留原站点数据，核对账号名和模组归属。已迁移的账号仍可登录。不要清除浏览器存储或用同名新档案尝试覆盖。旧免密档案应在本机先设置密码，再开放共享。
3. 仅在远端浏览器保存旧档案时，由管理员在可信设备的原浏览器中通过 HTTPS 登录，并在登录页提供管理密钥以导入旧档案。请勿把密钥交给玩家。若原浏览器资料已丢失，管理员核对身份后，可在共享模式用原用户名注册，恢复按旧用户名生成的、尚未绑定账号的成员身份。
4. 服务器本机通过 `localhost` 或回环地址直连时有管理权限。代理访问和容器端口映射应使用 `BTR_ADMIN_TOKEN`（至少 16 字节）进行远程管理。管理员可执行旧库迁移、管理自动备份和整理共享资源。所有登录账号都能查看和上传资源，请勿在共享库中存放需要对玩家保密的图片。

浏览器使用 HttpOnly 会话 Cookie。修改密码会撤销该账号的其他会话，重启会清理远程管理员会话。`X-TRPG-Expected-User` 用于发现多标签页切换用户，实际身份来自服务端会话。模组角色和进入口令仍由业务接口校验。

## 接口与验证

Gin 负责实际路由、通配路径和请求体处理。`server/openapi_huma.go` 与 `server/openapi_models.go` 使用 Huma 描述接口。修改接口时同步调整契约和测试，再运行 `npm run generate:api`。提交 `openapi/v2-phase1-openapi.json` 和 `src/generated/api/` 中的生成结果，避免手改生成文件。

普通 JSON 请求优先使用生成客户端。文件上传、分块续传、备份和备团包下载、资源多级路径保留专用处理。Android 的导出结果需要区分用户取消和保存成功。协作编辑须保留版本冲突中的远端内容和租约错误。

提交前运行以下检查。CI 还会校验实际路由和契约是否一致，重新生成客户端检查差异，并检查构建产物。

```bash
npm run check:version
go -C server vet ./...
go -C server test ./... -count=1
go -C server test -tags headless,androidoffline .
npm run generate:api
npm run lint
npm test
npm run build
```
