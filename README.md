# Plasma Win+Left/Right 水平分屏循环状态机

## 演示

![demo](./demo.gif)

## 1. 目标

- 用 `Win+Left/Right`（`Meta+Left/Right`）接管水平分屏。
- 使用单一环形状态机统一左右与中间状态。
- `Win+Up/Down` 继续使用系统默认行为。

## 2. 当前状态机

状态集合（12 态）：

- `最大化`
- `右 2/3` `右 3/5` `右 1/2` `右 2/5` `右 1/3`
- `中 1/3`
- `左 1/3` `左 2/5` `左 1/2` `左 3/5` `左 2/3`

按键方向：

- `Meta+Right`：在环上前进 `+1`
- `Meta+Left`：在环上后退 `-1`

序列：

```text
Meta+Right:
最大化 -> 右2/3 -> 右3/5 -> 右1/2 -> 右2/5 -> 右1/3 -> 中1/3 -> 左1/3 -> 左2/5 -> 左1/2 -> 左3/5 -> 左2/3 -> 最大化

Meta+Left:
最大化 -> 左2/3 -> 左3/5 -> 左1/2 -> 左2/5 -> 左1/3 -> 中1/3 -> 右1/3 -> 右2/5 -> 右1/2 -> 右3/5 -> 右2/3 -> 最大化
```

从任意未知窗口形态首次触发时：

- `Meta+Right` 进入 `右2/3`
- `Meta+Left` 进入 `左2/3`

## 3. 实现要点（与代码一致）

脚本文件：

```text
~/.local/share/kwin/scripts/horizontal_split_cycle/contents/code/main.js
```

关键实现：

- 统一状态数组 `STATE_SEQUENCE`，左右键只做 `step(+1/-1)`。
- 先做最大化识别（几何接近 `MaximizeArea`）。
- 再做左/右/中 + 宽度比例识别。
- 识别失败时回退到窗口内存状态 `memory[windowKey]`。
- 几何计算优先使用 `output + currentDesktop` 的 `MaximizeArea`，减少跨屏/面板漂移。
- 每次手动改几何前清理 `tile` / `quickTileMode`，避免 KWin 平铺状态干扰。
- 非最大化状态用短时缓动逐帧写入 `frameGeometry`，并做边界 clamp，避免“细线/跑飞/不可见”问题。
- 动画进行中继续按键时优先使用内存状态，避免半途几何被误识别。

快捷键动作名：

- `TileWindowLeftCycle`
- `TileWindowRightCycle`

## 4. 部署步骤

### 4.1 重载脚本

```bash
busctl --user call org.kde.KWin /Scripting org.kde.kwin.Scripting unloadScript s horizontal_split_cycle
busctl --user call org.kde.KWin /Scripting org.kde.kwin.Scripting loadScript ss ~/.local/share/kwin/scripts/horizontal_split_cycle/contents/code/main.js horizontal_split_cycle
busctl --user call org.kde.KWin /Scripting org.kde.kwin.Scripting start
busctl --user call org.kde.KWin /Scripting org.kde.kwin.Scripting isScriptLoaded s horizontal_split_cycle
```

期望：

```text
b true
```

### 4.2 绑定 Win+Left/Right 到脚本动作

说明：

- `285212690` = `Meta+Left`
- `285212692` = `Meta+Right`

```bash
# 禁用系统内置左右快速铺放
gdbus call --session --dest org.kde.kglobalaccel --object-path /kglobalaccel \
  --method org.kde.KGlobalAccel.setShortcut \
  "['kwin','Window Quick Tile Left','KWin','快速铺放窗口到左侧']" "[0,0,0,0]" 4

gdbus call --session --dest org.kde.kglobalaccel --object-path /kglobalaccel \
  --method org.kde.KGlobalAccel.setShortcut \
  "['kwin','Window Quick Tile Right','KWin','快速铺放窗口到右侧']" "[0,0,0,0]" 4

# 绑定脚本动作
gdbus call --session --dest org.kde.kglobalaccel --object-path /kglobalaccel \
  --method org.kde.KGlobalAccel.setShortcut \
  "['kwin','TileWindowLeftCycle','KWin','Tile Window Left Cycle']" "[285212690,0,0,0]" 4

gdbus call --session --dest org.kde.kglobalaccel --object-path /kglobalaccel \
  --method org.kde.KGlobalAccel.setShortcut \
  "['kwin','TileWindowRightCycle','KWin','Tile Window Right Cycle']" "[285212692,0,0,0]" 4
```

## 5. 验证步骤

### 5.1 快捷键绑定验证

```bash
gdbus call --session --dest org.kde.kglobalaccel --object-path /kglobalaccel \
  --method org.kde.KGlobalAccel.shortcutKeys \
  "['kwin','TileWindowLeftCycle','KWin','Tile Window Left Cycle']"

gdbus call --session --dest org.kde.kglobalaccel --object-path /kglobalaccel \
  --method org.kde.KGlobalAccel.shortcutKeys \
  "['kwin','TileWindowRightCycle','KWin','Tile Window Right Cycle']"
```

期望包含：

- Left: `285212690`
- Right: `285212692`

### 5.2 运行时动作列表验证

```bash
gdbus call --session --dest org.kde.kglobalaccel --object-path /component/kwin \
  --method org.kde.kglobalaccel.Component.shortcutNames
```

期望：

- 存在 `TileWindowLeftCycle`、`TileWindowRightCycle`
- 不存在 `TileWindowLeftCycleV2`、`TileWindowRightCycleV2`

### 5.3 行为验证

- 连续按 `Meta+Right`：应按右向序列完整循环。
- 连续按 `Meta+Left`：应按左向序列完整循环。
- 重点检查过渡：`右1/3 -> 中1/3 -> 左1/3 -> 左2/5` 应连续稳定。

## 6. 常见问题：界面仍显示 V2

现象：

- `~/.config/kglobalshortcutsrc` 已删 `V2`，系统设置里仍显示 `TileWindow*CycleV2`。

原因：

- `kglobalaccel`/KWin 仍持有运行时缓存动作定义。

处理：

```bash
busctl --user call org.kde.KWin /Scripting org.kde.kwin.Scripting unloadScript s horizontal_split_cycle
gdbus call --session --dest org.kde.kglobalaccel --object-path /component/kwin \
  --method org.kde.kglobalaccel.Component.cleanUp
busctl --user call org.kde.KWin /Scripting org.kde.kwin.Scripting loadScript ss \
  ~/.local/share/kwin/scripts/horizontal_split_cycle/contents/code/main.js horizontal_split_cycle
busctl --user call org.kde.KWin /Scripting org.kde.kwin.Scripting start
```

补充：

- 正确文件名是 `kglobalshortcutsrc`（不是 `kglobalshortcutssrc`）。
- 执行后重开“系统设置 -> 快捷键”页面再查看。

## 7. 回滚

恢复系统默认 `Win+Left/Right`：

```bash
# 取消脚本动作绑定
gdbus call --session --dest org.kde.kglobalaccel --object-path /kglobalaccel \
  --method org.kde.KGlobalAccel.setShortcut \
  "['kwin','TileWindowLeftCycle','KWin','Tile Window Left Cycle']" "[0,0,0,0]" 4

gdbus call --session --dest org.kde.kglobalaccel --object-path /kglobalaccel \
  --method org.kde.KGlobalAccel.setShortcut \
  "['kwin','TileWindowRightCycle','KWin','Tile Window Right Cycle']" "[0,0,0,0]" 4

# 恢复系统内置左右快速铺放
gdbus call --session --dest org.kde.kglobalaccel --object-path /kglobalaccel \
  --method org.kde.KGlobalAccel.setShortcut \
  "['kwin','Window Quick Tile Left','KWin','快速铺放窗口到左侧']" "[285212690,0,0,0]" 4

gdbus call --session --dest org.kde.kglobalaccel --object-path /kglobalaccel \
  --method org.kde.KGlobalAccel.setShortcut \
  "['kwin','Window Quick Tile Right','KWin','快速铺放窗口到右侧']" "[285212692,0,0,0]" 4
```
