# Anxiu Keyboard Studio

基于 Vue 3、TypeScript 与 WebHID 的键盘与鼠标网页驱动。

鼠标现支持 CB75-Mouse 与睿鼎荣 CB68-Mouse。CB68 支持 `36B0:6003` 有线与 `36B0:6002` 2.4G 接收器设置，提供改键、DPI/独立 X/Y、回报率、宏、参数和本地配置管理；无线支持离线保护与唤醒后自动回读，暂不接入固件升级。实现含中文学习注释，架构、报文与真机验证结果见 [CB68 接入说明](doc/rdr-mouse.md)。

## 功能

- WebHID 设备授权、连接和断开监听
- 读取设备信息、默认矩阵与 FN0–FN3 键位
- 可视化键盘改键、未保存状态提醒
- 分批写入、设备保存和写后回读验证
- 重新加载与恢复出厂设置
- 无样机时可使用演示模式验证完整交互

## 启动

```bash
npm install
npm run dev
```

CB75 Keyboard 与其他设备共用首页的“连接设备”入口。识别到 CB75 后进入 `rk-cb75-source/` 中的 RK 原版页面，保留其页面、状态管理和 USB/2.4G 协议。首次运行会按该目录的锁文件安装依赖，并生成 `public/cb75/`；单独调试该页面可运行 `npm run dev:cb75`。

启动脚本先检查 5173 是否空闲，已占用则向后寻找空闲端口，成功启动后打开实际地址，以终端输出为准。请使用 `npm run dev` 启动，以执行端口检查。

WebHID 正式环境必须使用 HTTPS；本地开发可使用 `localhost`。支持桌面 Chrome/Edge。

## 包头校验

协议的 1 字节包头校验为 `uint8(0x35 + head + len + cmd + data[len - 1])`；当数据为空时不累加数据字节。HID 报告尾部的 `0x00` 填充不参与计算。实现位于 `src/protocol/codec.ts`，并使用真机抓包建立了测试向量。

## 可替换架构

项目采用端口与适配器架构：

- `domain/`：纯键盘模型、校验规则和键码表，不依赖 Vue、WebHID 或具体协议。
- `application/ports.ts`：定义设备传输和键盘协议端口。
- `application/DeviceDriverRegistry.ts`：定义设备插件端口与注册表，应用层不依赖具体键盘。
- `application/`：设备会话与应用门面，只依赖领域模型和端口。
- `protocol/`、`transport/`：星闪协议与 WebHID 的基础设施适配器。
- `devices/`：每种键盘的驱动插件，负责装配设备参数、协议和传输。
- `composition/root.ts`：唯一组合根，集中注册所有键盘驱动。
- `stores/`、`components/`：Vue UI 适配器，只通过 `KeyboardDriverService` 使用核心能力。

新增键盘时实现 `DeviceDriver` 并在组合根注册；新增协议时按需组合 `KeyboardDevice` 能力；新增传输方式时实现 `DeviceTransport`。替换 Vue UI 时可直接复用 `KeyboardDriverService` 和全部核心层。

协议能力采用可选组合，而不是要求所有键盘实现同一个巨型接口：`DeviceProfileCapability`、`KeymapCapability`、`ConfigurationCapability` 和 `FactoryResetCapability` 可独立提供。设备的静态身份、协议、传输和能力列表由 `DeviceManifest` 声明；只读设备可以只实现 profile 能力。

键码通过 `KeyCatalog` 注入会话。星闪悦动官方 288 项键值表完整镜像在 `protocol/xsyd/officialKeyMap.ts`，可按十进制键码或名称全文搜索；运行 `npm run sync:keymap` 可从官方 Markdown 重新同步。`protocol/xsyd/keyCatalog.ts` 把它组合进会话，UI 从当前会话获取目录。

跨层错误统一为带稳定 `DriverErrorCode` 的 `DriverError`。应用和 UI 可根据 `UNSUPPORTED_BROWSER`、`DEVICE_NOT_CONNECTED`、`PROTOCOL_TIMEOUT`、`PROTOCOL_CRC_ERROR`、`PROTOCOL_REJECTED`、`VERIFY_FAILED` 等错误码决定恢复动作，同时继续展示本地化消息。

`tests/dependency-boundaries.test.ts` 自动检查依赖方向：领域层不得导入应用或适配器，应用层不得导入 Vue、Pinia、具体协议、具体传输或具体键盘，协议和传输不得依赖 UI。

## 协议依据

- 星闪悦动键盘 SDK 文档：https://sparklinkplayjoy.github.io/keyboard-docs/keyboard/
- 项目内通信协议：`doc/星闪悦动通信协议-V1.0.7.xlsx`

协议层使用 0–3 表示四个布局层，UI 按官方 SDK 术语显示为 Fn1–Fn4。保存时只下发相对设备原始配置发生变化的键位，随后执行手动保存并完整回读验证。恢复出厂设置会导致设备断开并重新枚举，页面不会尝试复用旧 HID 会话。

设备筛选参数集中在 `src/devices/c98/device.ts`，驱动在 `src/devices/catalog.ts` 注册。当前参数来自 `doc/C98.txt`。

## 开发验证

提交前运行 `npm test` 和 `npm run build`（包含类型检查）。`tests/` 随仓库维护，GitHub Actions 在 push 和 pull request 时执行相同验证；本地演示测试不能替代真机通信验证。

测试默认运行于 Node；需要 DOM 的组件测试在文件头声明 `// @vitest-environment jsdom`。依赖边界测试解析 TypeScript 和 Vue 的模块引用，覆盖相对路径、多行导入、动态导入及再导出。

产品图保留 `src/assets/c98-keyboard-transparent.png` 作为原始素材。页面分别使用 2000px 的 `c98-keyboard-overview.webp` 和 400px 的 `c98-keyboard-sidebar.webp`，保留透明背景，避免侧栏下载原始大图。
