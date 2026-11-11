import { afterEach, describe, expect, it, vi } from 'vitest'
import { createPinia } from 'pinia'
import { useDeviceStore } from '@/stores/mouse/deviceStore'
import { CB68Driver } from '@/devices/cb68/CB68Driver'
import { RdrProtocol } from '@/protocol/rdr/protocol'
import { RdrTransport } from '@/protocol/rdr/transport'
import { MouseSession } from '@/application/MouseSession'
import { RdrWirelessFixture } from './rdr/wirelessFixture'

const cleanups: (() => void)[] = []
afterEach(() => { cleanups.splice(0).forEach(cleanup => cleanup()); vi.useRealTimers() })
async function setup() {
  const receiver = new RdrWirelessFixture()
  const protocol = new RdrProtocol(new RdrTransport(receiver.hid(), { timeoutMs: 30 }))
  const identity = { ...new CB68Driver().createDemoSession().identity, demo: false, connection: 'wireless' as const }
  const session = new MouseSession(protocol, identity, async () => protocol.close())
  const store = useDeviceStore(createPinia())
  cleanups.push(() => { store.reset(); protocol.close() })
  await store.attach(session)
  return { receiver, protocol, store }
}
// Flush the real protocol queue; no native HID or hardware writes occur.
async function settled() { await new Promise<void>(resolve => setImmediate(resolve)) }

describe('wireless availability in the existing mouse store', () => {
  it('refreshes only battery without showing a save or overwriting a completed edit', async () => {
    const { receiver, protocol, store } = await setup()
    receiver.sent = []; receiver.battery.set([52, 0])
    expect(await store.refreshBattery()).toBe(true)
    expect(store.config?.battery.percent).toBe(52)
    expect(store.saved).toBe(false)
    expect(receiver.sent.some(p => [0x12, 0x14, 0x24].includes(p[1]))).toBe(false)
    let finish!: (value: { percent: number; charging: number }) => void
    vi.spyOn(protocol, 'readBattery').mockImplementation(() => new Promise(resolve => { finish = resolve }))
    const pending = store.refreshBattery()
    await store.run(device => device.setRate(500))
    finish({ percent: 1, charging: 0 })
    expect(await pending).toBe(false)
    expect(store.config?.battery.percent).toBe(52)
    expect(store.config?.performance.reportRateHz).toBe(500)
    receiver.notify(false)
    expect(await store.refreshBattery()).toBe(false)
  })
  it('keeps the DPI page polling across a recoverable wireless link change', async () => {
    const { receiver, store } = await setup()
    let changed = false
    receiver.hook = request => {
      if (request[1] === 0x14 && !changed) { changed = true; receiver.notify(false); receiver.notify(true) }
    }
    expect(await store.syncDpiStage()).toBe(true)
    await settled()
    receiver.hook = undefined
    receiver.functions[12] = 3
    expect(await store.syncDpiStage()).toBe(true)
    expect(store.config?.performance.activeStage).toBe(3)
  })
  it('allows a manual notified reread while offline when the wake notification was missed', async () => {
    const { receiver, store } = await setup()
    receiver.notify(false)
    receiver.online = true
    receiver.functions[11] = 1
    await store.refresh(true)
    await settled()
    expect(store.available).toBe(true)
    expect(store.config?.performance.reportRateHz).toBe(500)
    expect(receiver.sent.some(p => [0x15, 0x1b, 0x25].includes(p[1]))).toBe(false)
  })
  it('locks settings on RF disconnect and reloads current configuration after wake without replaying edits', async () => {
    const { receiver, store } = await setup()
    expect(store.available).toBe(true)
    receiver.notify(false)
    expect(store.available).toBe(false)
    expect(store.locked).toBe(true)
    const before = receiver.sent.length
    expect(await store.run(device => device.setRate(500))).toBe(false)
    expect(receiver.sent.length).toBe(before)
    receiver.functions[11] = 3
    receiver.notify(true)
    await settled()
    expect(store.available).toBe(true)
    expect(store.busy).toBe(false)
    expect(store.config?.performance.reportRateHz).toBe(125)
    expect(store.saved).toBe(false)
    expect(receiver.sent.some(p => [0x15, 0x1b, 0x25].includes(p[1]))).toBe(false)
  })

  it('polls a receiver that missed notifications and stops polling when detached', async () => {
    vi.useFakeTimers()
    const { receiver, store } = await setup()
    receiver.online = false
    await vi.advanceTimersByTimeAsync(1500)
    expect(store.available).toBe(false)
    receiver.online = true; receiver.functions[11] = 1
    await vi.advanceTimersByTimeAsync(1500)
    expect(store.config?.performance.reportRateHz).toBe(500)
    expect(store.available).toBe(true)
    store.reset()
    const count = receiver.sent.length
    receiver.notify(false)
    await vi.advanceTimersByTimeAsync(4500)
    expect(receiver.sent).toHaveLength(count)
    expect(store.session).toBeUndefined()
  })

  it('does not accept a completed write after RF changed while saving and refreshes before unlocking', async () => {
    const { receiver, store } = await setup()
    let changed = false
    receiver.hook = request => {
      if (request[1] === 0x15 && !changed) { changed = true; receiver.notify(false); receiver.notify(true) }
    }
    expect(await store.run(device => device.setRate(500))).toBe(false)
    await settled()
    expect(store.saved).toBe(false)
    expect(store.available).toBe(true)
    expect(store.busy).toBe(false)
    expect(receiver.sent.filter(p => p[1] === 0x15)).toHaveLength(1)
    receiver.hook = undefined
    expect(await store.run(device => device.setRate(125))).toBe(true)
  })

  it('leaves USB and memory-demo operation unlocked without starting a wireless poll', async () => {
    vi.useFakeTimers()
    const store = useDeviceStore(createPinia())
    cleanups.push(() => store.reset())
    await store.attach(new CB68Driver().createDemoSession())
    expect(store.available).toBe(true)
    expect(store.busy).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
    expect(await store.run(device => device.setRate(500))).toBe(true)
  })
})
