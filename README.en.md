# DSH-Go · Personal iOS Builds

[简体中文](README.md) · [English](README.en.md)

[dt020932-byte/dsh-Go](https://github.com/dt020932-byte/dsh-Go) is an independently maintained fork currently focused on unsigned iOS builds with **dsh `0.4.0-rc.1`** and a reusable GitHub Actions build workflow.

It is based on [ccch1mneyyy/dsh-Go](https://github.com/ccch1mneyyy/dsh-Go), with the engine from [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness). The existing client and engine features were developed by their upstream authors and contributors. This fork currently maintains iOS builds, artifact verification, and Chinese release documentation. Original attribution, licenses, and third-party notices are retained.

## Download and install

- [iOS RC1 prerelease and assets](https://github.com/dt020932-byte/dsh-Go/releases/tag/v0.4.0-rc.1-ios)
- [All releases in this fork](https://github.com/dt020932-byte/dsh-Go/releases)
- [Successful IPA build](https://github.com/dt020932-byte/dsh-Go/actions/runs/52913160690)

Current package: `DSH-Go-0.4.0-rc.1-04268b8-unsigned.ipa`, accompanied by a `.sha256` checksum file.

- App version: `2.3.3`, build `1`; bundled engine: dsh `0.4.0-rc.1`.
- Device requirement: ARM64 iPhone running iOS `15.0` or later.
- The IPA is unsigned and requires your own signing method before installation.
- The IPA structure, ARM64 executable, engine version, and runtime file hashes have been checked. Installation and functionality have not been tested on a physical device.

Download both assets, then run in their directory:

```sh
shasum -a 256 -c DSH-Go-0.4.0-rc.1-04268b8-unsigned.ipa.sha256
```

This release was built from commit `04268b81b71e5a7b35b2187543850ccffa8c478b`. Later README updates do not change the published IPA.

## Changes maintained by this fork

- A [Build iOS IPA](.github/workflows/build-ipa.yml) workflow, triggered by pushes to `ipa` or manually from Actions.
- An Intel Mac runner that cross-compiles the ARM64 device package using the existing engine preparation and archive process.
- An unsigned RC1 IPA verified for package structure and version, with a SHA-256 checksum file.
- A Chinese-first fork homepage and Chinese release titles and notes, with downloads pointing to this repository.

## 2.3.4: local plugin import on iOS and Android RC1

The source now includes local `.tgz` plugin import on iOS and an Android ARM64 build workflow. Both bundle dsh `0.4.0-rc.1`. The older `2.3.3` IPA above does not include this feature; use the attachments of the corresponding new release.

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
