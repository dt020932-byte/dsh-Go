# DSH-Go · Personal iOS / Android Builds

[简体中文](README.md) · [English](README.en.md)

[dt020932-byte/dsh-Go](https://github.com/dt020932-byte/dsh-Go) is an independently maintained fork providing unsigned iOS builds, Android ARM64 APKs with **dsh `0.4.0-rc.1`**, and reusable GitHub Actions workflows. This Alpha test release adds local plugin import on iOS.

It is based on [ccch1mneyyy/dsh-Go](https://github.com/ccch1mneyyy/dsh-Go), with the engine from [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness). The existing client and engine features were developed by their upstream authors and contributors. This fork currently maintains iOS builds, artifact verification, and Chinese release documentation. Original attribution, licenses, and third-party notices are retained.

## Download and install

**Known iOS issue:** `0.0.1-alpha.1` can be repeatedly restarted by recovery before initial readiness, and hides the local import action while disconnected. The source version `0.0.1-alpha.2` addresses both issues and is undergoing build validation; the existing IPA does not contain these fixes.

- [0.0.1-alpha.1 test release and assets for both platforms](https://github.com/dt020932-byte/dsh-Go/releases/tag/v0.0.1-alpha.1)
- [All releases in this fork](https://github.com/dt020932-byte/dsh-Go/releases)
- [iOS builds](https://github.com/dt020932-byte/dsh-Go/actions/workflows/build-ipa.yml) · [Android builds](https://github.com/dt020932-byte/dsh-Go/actions/workflows/build-apk.yml)

Packages: `DSH-Go-0.0.1-alpha.1-ios-unsigned.ipa` and `DSH-Go-0.0.1-alpha.1-android-arm64.apk`, accompanied by a shared `SHA256SUMS` file.

- App version: `0.0.1-alpha.1` (Alpha test release); bundled engine: dsh `0.4.0-rc.1`.
- Device requirement: ARM64 iPhone running iOS `15.0` or later.
- The IPA is unsigned and requires your own signing method before installation.
- Android: ARM64 devices running Android `8.0` or later; APKs use this fork's persistent independent signing key and may not install over upstream APKs. Back up your data first.
- See release notes for automated tests and artifact verification. Installation and functionality have not been tested on physical devices.

Download both packages and the checksum file, then run in their directory:

```sh
shasum -a 256 -c SHA256SUMS
```

Each release lists build records and source commits for its packages. Later README updates do not change published packages.

## Changes maintained by this fork

- A [Build iOS IPA](.github/workflows/build-ipa.yml) workflow, triggered by pushes to `ipa` or manually from Actions.
- An Intel Mac runner that cross-compiles the ARM64 device package using the existing engine preparation and archive process.
- An unsigned RC1 IPA verified for package structure and version, with a SHA-256 checksum file.
- A Chinese-first fork homepage and Chinese release titles and notes, with downloads pointing to this repository.

## 0.0.1-alpha.1: local plugin import on iOS and Android RC1

`0.0.1-alpha.1` is an Alpha test release adding local `.tgz` plugin import on iOS and an Android ARM64 APK. Both bundle dsh `0.4.0-rc.1`. The older `2.3.3` IPA does not include this feature; download the matching release assets.

- An “Import local plugin” action in iOS plugin management, using the system Files picker.
- Initial support for `.tgz` packages produced by `npm pack`, showing the package name, version, and destination before confirmation and installation into the local engine.
- Clear errors for invalid packages, incompatible plugins, and installation failures; a refreshed plugin list after success, with existing enable, disable, and uninstall operations.
- iOS supports pure JS packages without native extensions or installation scripts. Dependencies not included with the plugin require network access to an npm registry. The archive limit is 32 MiB.
- Files persist in application data; installation, activation, removal, rollback, and restart recovery use the existing engine transaction backend. Automated regression tests are included; physical-device testing has not been performed.

Importing `.zip` files, arbitrary directories, or packages with additional native binaries is unsupported. Android retains its existing plugin installer. APKs use this fork's own signing key, which differs from upstream.

## Build it yourself

Open this fork's [Build iOS IPA workflow](https://github.com/dt020932-byte/dsh-Go/actions/workflows/build-ipa.yml), select `ipa`, and run it manually. After a successful run, download `ios-unsigned-ipa` from its Artifacts. Building does not automatically publish a Release.

Local builds require macOS and Xcode; see the [iOS build guide](app/ios/README.md). The workflow and toolchain configuration are defined in [.github/workflows/ios-compile.yml](.github/workflows/ios-compile.yml).

## Documentation

- [User guide](docs/guide/en/README.md)
- [Architecture and code map](docs/architecture.md)
- [Plugin development and installation](docs/plugins/en/README.md)
- [Contributing and development environment](CONTRIBUTING.en.md)
- [Third-party notices](THIRD_PARTY_NOTICES.md)

## License and acknowledgements

Licensed under [AGPL-3.0](LICENSE), retaining upstream copyright, attribution, and third-party license requirements. Thanks to DSH-Go, DeepSeek Harness, and all upstream contributors.
