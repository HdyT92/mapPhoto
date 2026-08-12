# build/

`electron-builder`'s `buildResources` directory. Drop a Windows app icon
here as `icon.ico` (256x256, multi-resolution) and it will automatically be
picked up for the installer, portable exe, taskbar, and shortcuts — no
config changes needed. Until then, builds use Electron's default icon.

A matching `icon.png` (512x512+) here is also picked up for other platforms
if cross-platform packaging is added later.
