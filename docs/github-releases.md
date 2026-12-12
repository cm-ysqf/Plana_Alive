# Windows 自动构建与 Release

工作流：`.github/workflows/windows-release.yml`，构建 `desktop-next` 的 Windows x64 客户端。

## 触发方式

- 推送到 `main`：安装锁定依赖、运行前端与 Rust 测试、编译 EXE；如果源码中的版本号尚未发布，自动创建指向该次构建提交的 `v<版本>` 标签并发布 GitHub Release，无需手动打标签。
- 推送到 `Pre-Release` 或向这两个分支提交 PR：运行同样的检查，仅保存 Actions artifact，保留 14 天。
- 推送 `v*` 标签：检查标签和源码版本一致后，构建并发布该版本。
- Actions → **Windows build and release** → **Run workflow**：选择 `main` 会构建并发布未发布的版本；选择开发分支只构建。也可通过 `gh workflow run windows-release.yml --ref v<版本>` 重跑指定标签。

不需要填写个人访问令牌。发布 job 使用 GitHub 自动提供的 `GITHUB_TOKEN`，只有该 job 申请 `contents: write`。仓库需要允许 GitHub Actions 运行；组织策略也需要允许这个工作流使用的官方 Actions 和发布权限。

## 发布新版本

先将下列原生客户端版本统一修改为新版本（例如 `0.4.0-alpha.48`）：

- 根目录 `package.json` 的 `nativeVersion`（保留旧客户端的 `version`）。
- `desktop-next/package.json` 的 `version`。
- `desktop-next/package-lock.json` 的 `version` 与 `packages[""].version`。
- `desktop-next/src-tauri/Cargo.toml` 的 `[package].version`。
- `desktop-next/src-tauri/Cargo.lock` 中 `plana-alive-next` 包的 `version`。
- `desktop-next/src-tauri/tauri.conf.json` 的 `version`。

可以先修改 package.json、Cargo.toml、tauri.conf.json，再用 `npm install --package-lock-only --prefix desktop-next` 和 `cargo update --workspace --manifest-path desktop-next/src-tauri/Cargo.toml` 更新锁文件。提交前检查 diff。

```powershell
node desktop-next/scripts/windows-release.mjs check
git add package.json desktop-next/package.json desktop-next/package-lock.json desktop-next/src-tauri/Cargo.toml desktop-next/src-tauri/Cargo.lock desktop-next/src-tauri/tauri.conf.json
git commit -m "release: prepare 0.4.0-alpha.48"
git push origin HEAD:main
```

示例版本号应替换为实际未发布的新版本。主分支每次发布仍需要更新版本号；版本号未变化时，只保留构建产物，并在运行摘要中说明该版本已发布。若选择手动打标签，标签必须与源码版本完全一致，并指向要构建的提交。

包含 `-alpha`、`-beta`、`-rc` 等预发布部分的版本会标记为 **Pre-release**；`1.0.0` 这样的版本发布为正式版。

## 发布附件

- `PlanaAlive-<版本>-Next.exe`：与现有发行命名一致的 Windows x64 可执行文件，包含前端与角色资源。
- `SHA256SUMS`：EXE 的 SHA-256 校验值。
- GitHub 自动提供标签对应的源码归档，并生成提交 / PR 更新记录。

目前仍沿用项目的单 EXE 分发方式，用户电脑需要 WebView2 Runtime。此工作流不额外生成 MSI、安装程序或代码签名。

Release 会先以草稿上传全部附件，再公开发布。上传失败时，可以从 Actions 重跑失败 job；同一提交的草稿附件会更新。相同版本的发布任务串行执行。已经公开发布的 Release 保持原样并给出提示；已有标签指向其他提交时则停止发布，避免把新二进制文件挂在旧源码上。

## 本地验证与故障定位

```powershell
npm ci --prefix desktop-next
npm test --prefix desktop-next
npm run package --prefix desktop-next -- --target x86_64-pc-windows-msvc -- --locked
node desktop-next/scripts/windows-release.mjs package
```

本地打包结果在 `desktop-next/release/`。打包脚本会验证 EXE 确实是 Windows x64 PE 文件，再计算校验值。

- 版本校验失败：同步上面的版本字段和标签。
- 构建或测试失败：在 Actions 对应步骤展开日志；不会发布不完整 Release。
- 发布权限失败：检查仓库 / 组织的 Actions 权限、标签或 Release 保护规则。

GitHub Release 与软件内更新服务是两个独立渠道。此工作流只发布 GitHub 附件，不修改软件现有更新服务的签名清单，也不向现有客户端推送升级。
