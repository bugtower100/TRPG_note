# Android 单机版

同一个 APK 适用于 Android 8.0 及以上的 ARM64 手机和平板。需要支持现代 JavaScript 的系统 WebView。应用数据在私有目录，换机或卸载前请从首页导出完整备份，按需勾选要带走的 PDF 或 Word 文件。

## 本地构建

使用 Node.js 22、Go 1.25 或以上版本、JDK 21、Android SDK Platform 36 和 Build Tools 36.0.0。设置 `ANDROID_HOME` 和 `JAVA_HOME` 后，在 `ui` 目录运行

```sh
cd ui
npm ci
npm run build:android
```

产物位于仓库根目录 `release/TRPG模组笔记-<版本>-android-arm64.apk`。版本取自根目录的 `version.txt`。构建时使用独立前端产物和 Go overlay，保留桌面版的内嵌资源。Java 外壳负责窗口、返回键和系统文件选择器，随 APK 安装的 Go 程序处理本地 SQLite、图片、附件和备份。Android 的网络权限用于本机回环通信，应用不监听局域网。导入和导出使用系统文件选择器。

## 签名与发布

首次本地构建在 `android/signing/` 生成签名文件和口令。两者已排除在 Git 和 Docker 上下文之外。请另做安全备份，不要随 APK 打包或公开。要让旧版用户直接覆盖安装，后续版本必须沿用原签名。

在 GitHub 仓库的 Settings → Secrets and variables → Actions 中配置以下两个仓库密钥，沿用本地测试版的签名。

- `TRPG_ANDROID_KEYSTORE` 保存 `trpgnote.p12` 文件的 Base64 编码，别名为 `trpgnote`。
- `TRPG_ANDROID_PASSWORD` 保存该文件的口令。

单独打包时，在 Actions → Build Android APK 中选择 Run workflow。完成后从该次运行的 Artifacts 下载 `release-android-arm64`，解压后安装 APK。此操作不会创建 Release，也不会触发桌面版或 Docker 构建。缺少签名配置时，单独打包会报错并提示需要配置的密钥。

推送 `v*` 标签或手动运行 Build and Release Desktop and Android Packages 时，发布流程会调用同一套 Android 构建步骤，将 APK 和桌面包放到同一个 Release。未配置签名时会警告并仅发布桌面包。已配置签名但构建或校验失败时，发布会停止。

## 验收

1. 开启飞行模式，首次启动后新建模组，编辑人物和笔记，强制关闭再打开，确认内容保留。
2. 在手机竖屏、平板横屏和分屏下切换流程、记录与资料。确认软键盘不会遮挡当前输入框。
3. 使用系统选择器导入图片和原文，导出完整备份，再在另一台设备添加导入。核对图片、页码、角色卡和地图点位。
4. 分别取消导入和导出，确认可以重新选择文件，取消时不会提示保存成功。
