  0. 项目依赖安装
  pip install -r requirements.txt 
  ```bash
  # 在浏览器图标-目标后 添加启动命令
  --remote-debugging-port=9222
  
  # 验证 localhost:9222/json 报错就是没生效
```
  
  1. 连接浏览器

    - 连接到本地 Edge 浏览器调试端口 (9222)
    - 查找或创建 WoD 游戏页面
  2. 登录检测

    - 自动检测是否已登录
    - 未登录时使用 .env 中的账号密码自动登录
  3. 循环处理所有英雄

    - 获取当前英雄名称
    - 跳过导师英雄 (URL 中包含 reason=mentor)
    - 筛选耗材物品 - 勾选"只显示耗材"
    - 全选物品 - 点击第一个复选框
    - 移动到团队仓库 - 选择"go_group_2"并应用改动
    - 切换到下一个英雄 - 点击"切换到下一个活跃的英雄"
    - 重复直到回到起点
  4. 运行模式

    - python wod_scheduler.py - 定时模式，每 4 小时执行一次
    - python wod_scheduler.py --once - 立即执行一次

  依赖

  - Playwright (浏览器自动化)
  - 需要手动启动 Edge 并开启调试端口: msedge.exe --remote-debugging-port=9222
  - eg. "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe" --remote-debugging-port=9222  --user-data-dir=D:\Program Files\edgeData

  油猴脚本定时收菜在 Edge 中的注意事项 (js/wod-harvest/wod-harvest.user.js)

  定时收菜靠页面内的 setInterval 每分钟检查一次 GM 存储里的到点时间戳。
  标签页失焦后，Edge 会挂起后台标签页（睡眠标签页/效率模式），系统睡眠时整个浏览器暂停，
  定时器不再执行，到点不会触发；切回/唤醒浏览器后才补跑。
  日志表现：23:46 完成时提示"下次收菜: 03:46"，实际 08:56（切回浏览器时刻）才开始执行。

  解决/缓解：

  1. 睡眠标签页白名单（治本）：Edge 设置 → 系统和性能 (edge://settings/system)
     → "使用睡眠标签页节省资源" → "从不让这些网站进入睡眠状态" → 添加 world-of-dungeons.org
  2. 效率模式（次要，会加剧后台节流）：同一页面里"效率模式"建议改为"从不"
  3. 验证：edge://discards 查看该标签页历史，有 freeze/sleep 记录即为证实
  4. Windows 11 睡眠依然适用：设置 → 系统 → 电源和电池。
     隔夜睡眠期间任何浏览器设置都无效，只能让机器不睡，或接受"唤醒后补跑"
     （脚本支持补跑：到点检查的是存储的时间戳，晚触发也会正常执行，只是时间推迟到唤醒时刻）

## APK 逻辑还原版（wod_native）

把 `apk/WoD助手-v1.0正式版-native.apk` 的 HTTP + 正则逻辑还原成了 Python，可脱离浏览器运行：

```bash
cp wod_native/config.example.json wod_native/config.json   # 填账号
python -m wod_native --dry-run once          # 先干跑验证解析
python -m wod_native read-all                # 建耗材配置表
python -m wod_native once                    # 执行一轮
python -m wod_native loop                    # 按“最早地城+6分钟”常驻
```

详见 `wod_native/README.md`（含“能力 ↔ 函数”对照表）。测试：`python -m unittest discover -s wod_native/tests -t .`

## APK 原生工程重建版（wod_android）

把同一个 APK 还原成**可编译的 Android 工程**（Java + Gradle，零第三方依赖），保持原包结构：
`com.wod.assist` / versionCode 63 / minSdk 26 / targetSdk 35。

```bash
cd wod_android
echo "sdk.dir=D://Android//Sdk" > local.properties   # 指向本机 SDK（compileSdk 35）
./gradlew assembleDebug                              # → app/build/outputs/apk/debug/app-debug.apk
```

| 原包类 | 工程文件 | 职责 |
|---|---|---|
| `Engine` | `Engine.java` | 补料、收包、加速、激活调度、分批读角色、下次时间 |
| `WodClient` | `WodClient.java` | 登录 / 读角色 / 口袋 / 个人仓库 / 团队仓库 / 战利品 / 加速 ajax |
| `Store` | `Store.java` | SharedPreferences("wod")，键名与原版一致 |
| `MainActivity` / `AdvancedActivity` | 同名文件 | 手写 UI（无 XML 布局），主界面与黑白名单页 |
| `AssistService` + 3 个 Receiver | 同名文件 | 到点执行一轮、AlarmClock 穿透 Doze、看门狗与亮屏补跑 |

与原包的差异只有两处：**补注册了 BootReceiver**（原包有类但没在 Manifest 声明，所以开机不自启），
以及按行为重写去掉了反编译噪声。已实测 `assembleDebug` 通过（701 KB，dex 127 KB）。
详见 `wod_android/README.md`。
