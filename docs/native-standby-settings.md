# Q 版大小与位置

在「桌面与角色 → Q 版大小与位置」调整：

- **Q 版大小**：100–1200 逻辑像素，可拖动滑条或直接输入数值。屏幕空间不足时自动缩小。
- **Q 版水平位置**：0% 为屏幕可用区域左侧，100% 为右侧。
- **Q 版垂直位置**：0% 为顶部，100% 将袖口贴合可用区域下缘，保留趴在任务栏上的效果。
- **恢复 Q 版默认**：280 像素、右下角。

关闭「锁定窗口位置」后，也可以直接拖动 Q 版；松开鼠标后会保存相对于所在屏幕可用区域的位置。拖动过程中暂停自动定位，避免角色被拉回。位置使用相对值，能够适应分辨率和 DPI 变化。

设置保存在本机 `settings.json` 的 `standbySize`、`standbyX`、`standbyY` 字段中。它们独立于正常形态的大小、构图和窗口位置。修改设置后，下次进入小憩使用新值；已经在小憩时，会在下一次布局同步时应用（通常一秒内）。唤醒时恢复正常形态原来的窗口位置。

验证：

- `node --test test/*.test.mjs`（在 `desktop-next` 中运行）
- `node scripts/smoke-standby-settings.mjs`
- `node scripts/smoke-standby-ui.mjs`
- `cargo test --offline --manifest-path desktop-next/src-tauri/Cargo.toml standby -- --test-threads=1`

浏览器检查覆盖设置输入、上限、页面切换、重置、正常形态设置隔离，以及既有待机/唤醒动画。Rust 测试覆盖默认贴边、自定义尺寸、DPI、负坐标屏幕、相对位置换算和保存值校验。真实 Windows 多屏拖动仍需在目标设备上验证。
