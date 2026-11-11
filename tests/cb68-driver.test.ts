import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DeviceDriverRegistry } from '@/application/DeviceDriverRegistry'
import { CB68Driver } from '@/devices/cb68/CB68Driver'
import { CB68_CONFIG } from '@/devices/cb68/config'
import { resolveButtonLayout } from '@/devices/cb68/buttonLayout'
import { INSTALLED_DEVICES } from '@/devices/catalog'
import { snapshotConfiguration } from '@/domain/mouse/semantic'

// 协议字节由 RDR 协议测试覆盖；这里单独验证设备装配和连接释放。
const protocol = vi.hoisted(() => ({ init: vi.fn(), close: vi.fn() }))
vi.mock('@/protocol/rdr/protocol', () => ({
  RdrProtocol: class {
    constructor(private transport: { close(): void }) {}
    init() { return protocol.init() }
    close() { this.transport.close(); protocol.close() }
  },
}))

function selectedDevice(usagePage = 0xff60, usage = 0x61, productId = 0x6003) {
  const listeners = new Set<unknown>()
  const device = {
    vendorId: 0x36b0,
    productId,
    opened: false,
    collections: [{ usagePage, usage, outputReports: [{ reportId: 0 }], inputReports: [], featureReports: [], children: [] }],
    open: vi.fn(async () => { device.opened = true }),
    close: vi.fn(async () => { device.opened = false }),
    addEventListener: vi.fn((_type: string, listener: unknown) => { listeners.add(listener) }),
    removeEventListener: vi.fn((_type: string, listener: unknown) => { listeners.delete(listener) }),
    sendReport: vi.fn(async () => undefined),
  }
  return { device, listeners, hid: device as unknown as HIDDevice }
}

let disconnects: Set<(event: HIDConnectionEvent) => void>
beforeEach(() => {
  protocol.init.mockReset().mockResolvedValue(undefined)
  protocol.close.mockClear()
  disconnects = new Set()
  vi.stubGlobal('navigator', { hid: {
    addEventListener: (_type: string, listener: (event: HIDConnectionEvent) => void) => disconnects.add(listener),
    removeEventListener: (_type: string, listener: (event: HIDConnectionEvent) => void) => disconnects.delete(listener),
    requestDevice: vi.fn(),
  } })
})
afterEach(() => vi.unstubAllGlobals())

describe('CB68 设备插件', () => {
  it('登记有线和接收器的日常通信接口，排除升级接口', () => {
    const registry = new DeviceDriverRegistry().register(new CB68Driver())
    expect(registry.filters).toEqual([
      { vendorId: 0x36b0, productId: 0x6003, usagePage: 0xff60, usage: 0x61 },
      { vendorId: 0x36b0, productId: 0x6002, usagePage: 0xff60, usage: 0x61 },
    ])
    expect(registry.match(selectedDevice().hid)?.manifest.id).toBe('cb68')
    expect(registry.match(selectedDevice(0xff00, 1).hid)).toBeUndefined()
    expect(registry.match(selectedDevice(0xff60, 0x61, 0x6002).hid)?.manifest.id).toBe('cb68')
    expect(registry.match(selectedDevice(0xff00, 1, 0x6002).hid)).toBeUndefined()
    const installed = INSTALLED_DEVICES.find(item => item.driver.manifest.id === 'cb68')!
    expect(installed.driver.manifest.protocolFamily).toBe('rdr')
    expect(installed.driver.manifest.capabilities).not.toContain('firmware-update')
    expect(installed.presentation).toMatchObject({ solutionName: '睿鼎荣' })
    expect('firmware' in installed.presentation).toBe(false)
  })

  it('无线会话沿用同一型号和本地资料库，并在关闭时释放接收器', async () => {
    const selected = selectedDevice(0xff60, 0x61, 0x6002)
    const session = await new CB68Driver().connect(vi.fn(), selected.hid)
    expect(session.identity).toMatchObject({ name: 'CB68-Mouse', connection: 'wireless', storage: CB68_CONFIG.storage })
    await session.close()
    expect(selected.listeners.size).toBe(0)
    expect(disconnects.size).toBe(0)
  })

  it('初始化选中的接口，关闭时释放 HID 与浏览器监听', async () => {
    const selected = selectedDevice()
    const session = await new CB68Driver().connect(vi.fn(), selected.hid)
    expect(selected.device.open).toHaveBeenCalledOnce()
    expect(protocol.init).toHaveBeenCalledOnce()
    expect(navigator.hid.requestDevice).not.toHaveBeenCalled()
    expect(session.identity).toMatchObject({ name: 'CB68-Mouse', fileVersion: 2, connection: 'wired', storage: CB68_CONFIG.storage })
    expect(session.firmware).toBeUndefined()
    expect(selected.listeners.size).toBe(1)
    await session.close()
    expect(selected.listeners.size).toBe(0)
    expect(disconnects.size).toBe(0)
    expect(selected.device.close).toHaveBeenCalledOnce()
  })

  it('初始化失败后清理，随后可以重新连接', async () => {
    const selected = selectedDevice()
    const driver = new CB68Driver()
    protocol.init.mockRejectedValueOnce(new Error('读取失败'))
    await expect(driver.connect(vi.fn(), selected.hid)).rejects.toThrow('读取失败')
    expect(selected.device.opened).toBe(false)
    expect(selected.listeners.size).toBe(0)
    expect(disconnects.size).toBe(0)
    const session = await driver.connect(vi.fn(), selected.hid)
    await session.close()
    expect(selected.device.close).toHaveBeenCalledTimes(2)
  })

  it('只响应当前设备拔出，及时移除协议监听且只通知一次', async () => {
    const selected = selectedDevice()
    const onDisconnect = vi.fn()
    const session = await new CB68Driver().connect(onDisconnect, selected.hid)
    for (const listener of [...disconnects]) listener({ device: selectedDevice().hid } as HIDConnectionEvent)
    expect(onDisconnect).not.toHaveBeenCalled()
    const listener = [...disconnects][0]!
    listener({ device: selected.hid } as HIDConnectionEvent)
    listener({ device: selected.hid } as HIDConnectionEvent)
    expect(onDisconnect).toHaveBeenCalledOnce()
    expect(selected.listeners.size).toBe(0)
    expect(disconnects.size).toBe(0)
    await session.close()
  })

  it('在打开设备前拒绝错误接口', async () => {
    const selected = selectedDevice(1, 2)
    await expect(new CB68Driver().connect(vi.fn(), selected.hid)).rejects.toThrow('通信接口')
    expect(selected.device.open).not.toHaveBeenCalled()
  })
})

describe('CB68 内存演示', () => {
  it('使用独立数据标识，不申请 HID，读取与操作返回副本', async () => {
    const session = new CB68Driver().createDemoSession()
    expect(session.identity).toMatchObject({ demo: true, fileVersion: 2, storage: { profiles: 'cb68-mouse.profiles.v1.demo', macros: 'cb68-mouse.macros.v1.demo' } })
    const first = await session.load()
    first.performance.stages[0]!.x = 999
    expect((await session.load()).performance.stages[0]!.x).toBe(800)
    const changed = await session.device.setDpi(0, { x: 1600, y: 2400, independentXY: true })
    expect(changed.performance.stages[0]).toMatchObject({ x: 1600, y: 2400, independentXY: true })
    changed.performance.stages[0]!.x = 999
    expect((await session.load()).performance.stages[0]!.x).toBe(1600)
    expect((await session.device.setRate(125)).performance.reportRateHz).toBe(125)
    expect(navigator.hid.requestDevice).not.toHaveBeenCalled()
    await session.close()
    await expect(session.load()).rejects.toThrow('已关闭')
  })

  it('演示宏按物理键分配不同槽位，配置导入与恢复默认可回读', async () => {
    const session = new CB68Driver().createDemoSession()
    const macro = { name: '演示宏', actions: [{ kind: 'keyboard' as const, code: 4, pressed: true, delay: 10 }, { kind: 'keyboard' as const, code: 4, pressed: false, delay: 10 }] }
    await session.device.bindMacro(0, macro)
    const two = await session.device.bindMacro(3, { ...macro, name: '第二个宏' })
    expect(two.macros.map(entry => entry.slot)).toEqual([0, 1])
    expect(two.keys[0]).toMatchObject({ kind: 'macro', slot: 0 })
    expect(two.keys[3]).toMatchObject({ kind: 'macro', slot: 1 })
    const snapshot = snapshotConfiguration(two, 'CB68-Mouse', '演示配置')
    await session.device.restoreFactory()
    expect((await session.load()).macros).toHaveLength(0)
    expect((await session.device.applyProfile(snapshot)).macros).toHaveLength(2)
    expect(() => session.device.profileCodec.decode({ ...snapshot, model: 'CB75-Mouse' })).toThrow('型号')
    await expect(session.device.setKey(1, { kind: 'mouse', button: 2 })).rejects.toThrow('左键')
    await session.close()
  })

  it('按默认功能解析热区，矩阵顺序变化后仍保持正确按钮位置', async () => {
    const session = new CB68Driver().createDemoSession()
    const config = await session.load()
    const before = resolveButtonLayout(config)
    expect(before.map(button => button.index)).toEqual([1, 4, 2, 0, 3, 6])
    const oldLeft = before.find(button => button.index === 1)!
    ;[config.defaultKeys[1], config.defaultKeys[4]] = [config.defaultKeys[4]!, config.defaultKeys[1]!]
    const after = resolveButtonLayout(config)
    expect(after.find(button => button.index === 4)?.path).toBe(oldLeft.path)
    await session.close()
  })
})
