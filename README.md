# DSH-Go · iOS / Android 自用构建版

[简体中文](README.md) · [English](README.en.md)

这是 [dt020932-byte/dsh-Go](https://github.com/dt020932-byte/dsh-Go) 的独立维护 Fork，提供内置 **dsh `0.4.0-rc.1`** 的 iOS 未签名安装包、Android ARM64 APK，以及可复用的 GitHub Actions 编译流程。本次 Alpha 测试版新增 iOS 本地插件导入。

本项目基于 [ccch1mneyyy/dsh-Go](https://github.com/ccch1mneyyy/dsh-Go)，引擎来自 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)。客户端和引擎的原有功能由上游及其贡献者开发；本 Fork 目前的工作集中在 iOS 构建、产物核验和中文发布说明。保留原作者署名、许可证和第三方声明。

## 下载与安装

**iOS 已知问题：** `0.0.1-alpha.1` 可能在首次就绪前被恢复逻辑反复重启，未连接时本地插件按钮也会隐藏。源码中的 `0.0.1-alpha.2` 正在构建验证，修复上述问题；修复包发布前不要把旧 IPA 当成已修复版本。

- [0.0.1-alpha.1 双端测试版与下载附件](https://github.com/dt020932-byte/dsh-Go/releases/tag/v0.0.1-alpha.1)
- [本 Fork 全部 Releases](https://github.com/dt020932-byte/dsh-Go/releases)
- [iOS 构建](https://github.com/dt020932-byte/dsh-Go/actions/workflows/build-ipa.yml) · [Android 构建](https://github.com/dt020932-byte/dsh-Go/actions/workflows/build-apk.yml)

安装包：`DSH-Go-0.0.1-alpha.1-ios-unsigned.ipa`、`DSH-Go-0.0.1-alpha.1-android-arm64.apk`，附带统一的 `SHA256SUMS` 校验文件。

- App 版本：`0.0.1-alpha.1`（Alpha 测试版）；内置引擎：dsh `0.4.0-rc.1`。
- 设备要求：ARM64 iPhone，iOS `15.0` 或以上。
- IPA 未签名，安装前需要自行签名。
- Android：ARM64 设备，Android `8.0` 或以上；APK 使用本 Fork 的固定独立签名，可能无法覆盖上游 APK，操作前请自行备份数据。
- 自动化回归与产物核验范围见 Release 说明；尚未进行真机安装与功能测试。

下载两个安装包和校验文件后，在附件所在目录执行：

```sh
shasum -a 256 -c SHA256SUMS
```

各安装包的构建记录与来源提交见对应 Release；后续修改 README 不会改变已经发布的安装包。

## 本 Fork 已完成的调整

- 增加 [Build iOS IPA](.github/workflows/build-ipa.yml) 工作流，支持推送到 `ipa` 分支自动构建和 Actions 手动触发。
- 使用 Intel Mac 构建机交叉编译 ARM64 真机包，复用项目已有的 iOS 引擎准备和归档流程。
- 提供经过结构与版本核验的 RC1 未签名 IPA，以及 SHA-256 校验文件。
- 使用本 Fork 的中文首页、中文 Release 标题和说明，下载链接指向本仓库。

## 0.0.1-alpha.1：iOS 本地插件导入与 Android RC1

`0.0.1-alpha.1` 测试版加入 iOS 本地 `.tgz` 插件导入，并提供 Android ARM64 安装包；两端内置 dsh `0.4.0-rc.1`。旧版 `2.3.3` IPA 不包含新功能，请下载对应版本的 Release 附件。

- 在 iOS 插件管理页面提供“导入本地插件”，从系统“文件”中选择插件包。
- 优先支持 `npm pack` 生成的 `.tgz` 插件包，显示包名、版本和安装目标，确认后安装到本机引擎。
- 明确提示包格式不正确、插件不兼容和安装失败；成功后刷新插件列表，支持已有的启停与卸载操作。
- iOS 仅支持无需原生扩展和安装脚本的纯 JS 插件；依赖未随插件附带时，需要联网从 npm 注册表获取。归档限制为 32 MiB。
- 安装文件保存在应用数据目录，使用引擎现有的事务安装、启停、卸载与重启恢复链路；已加入自动化回归测试，尚未进行真机测试。

不支持导入 `.zip`、任意目录或含额外原生二进制的插件。Android 继续使用已有的插件安装能力；APK 使用本 Fork 独立签名，与上游安装包签名不同。

## 自行编译

打开本 Fork 的 [Build iOS IPA 工作流](https://github.com/dt020932-byte/dsh-Go/actions/workflows/build-ipa.yml)，选择 `ipa` 分支后手动运行。成功后在该次运行的 Artifacts 下载 `ios-unsigned-ipa`；自动编译不会自动发布 Release。

本地编译需要 macOS 和 Xcode，详见 [iOS 构建说明](app/ios/README.md)。工作流与工具链配置以 [.github/workflows/ios-compile.yml](.github/workflows/ios-compile.yml) 为准。

## 使用与开发文档

- [使用指南](docs/guide/README.md)
- [架构与代码地图](docs/architecture.md)
- [插件开发与安装说明](docs/plugins/README.md)
- [贡献与开发环境](CONTRIBUTING.md)
- [第三方声明](THIRD_PARTY_NOTICES.md)

## 许可证与致谢

遵循 [AGPL-3.0](LICENSE)，保留上游版权、署名和第三方许可要求。感谢 DSH-Go、DeepSeek Harness 及所有上游贡献者。
