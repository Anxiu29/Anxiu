import { describe, expect, it } from 'vitest'
import { RdrTransport } from '@/protocol/rdr/transport'
import { RdrProtocol } from '@/protocol/rdr/protocol'
import { RdrCommand } from '@/protocol/rdr/commands'
import { snapshotConfiguration } from '@/domain/mouse/semantic'
import { RdrWirelessFixture } from './wirelessFixture'

const writeCommands = [0x15, 0x1b, 0x25, 0x29]
const writes = (device: RdrWirelessFixture) => device.sent.filter(p => writeCommands.includes(p[1]))

describe('CB68 wireless receiver', () => {
  it('reads 32-byte reports in 24-byte chunks while retaining mouse identity 6003', async () => {
    const device = new RdrWirelessFixture(), protocol = new RdrProtocol(new RdrTransport(device.hid()))
    try {
      const config = await protocol.init()
      expect(config.basic).toMatchObject({ vendorId: 0x36b0, productId: 0x6003 })
      expect(device.sent.filter(p => p[1] === 0x12).map(p => [p[2], p[4]])).toEqual([[0, 24], [24, 24], [48, 16]])
      expect(device.sent.filter(p => p[1] === 0x14).map(p => [p[2], p[4]])).toEqual([[0, 24], [24, 24], [48, 24], [72, 24], [96, 24], [120, 8]])
      expect(device.sent.every(p => p.length === 32)).toBe(true)
      expect(device.sent.some(p => p[1] === 0x11)).toBe(false)
      expect(writes(device)).toEqual([])
    } finally { protocol.close() }
  })

  it('confirms cold identity once after Begin and rejects a different linked mouse before configuration access', async () => {
    const device = new RdrWirelessFixture(), protocol = new RdrProtocol(new RdrTransport(device.hid()))
    device.coldIdentity = true
    try {
      await protocol.init()
      expect(device.sent.slice(0, 3).map(p => p[1])).toEqual([0xd0, 0x10, 0xd0])
      device.sent = []; device.linkedProduct = 0x9999
      await expect(protocol.readConfiguration()).rejects.toThrow('身份')
      expect(device.sent.map(p => p[1])).toEqual([0xd0])
    } finally { protocol.close() }
  })

  it('bounds an identity that stays zero to one Begin and one recheck', async () => {
    const device = new RdrWirelessFixture(), protocol = new RdrProtocol(new RdrTransport(device.hid()))
    device.linkedProduct = 0
    try {
      await expect(protocol.init()).rejects.toThrow('身份')
      expect(device.sent.map(p => p[1])).toEqual([0xd0, 0x10, 0xd0])
    } finally { protocol.close() }
  })

  it('writes and verifies DPI, independent XY, rate, parameters, keys, macros and profile over wireless', async () => {
    const device = new RdrWirelessFixture(), protocol = new RdrProtocol(new RdrTransport(device.hid()))
    try {
      await protocol.init()
      const original = device.functions.slice(); device.functions[127] = 0x91
      await protocol.setDpi(1, { x: 10000, y: 10100, independentXY: true })
      await protocol.setRate(500)
      await protocol.setParameters({ debounceMs: 4, lodMm: 1, sleepSec: 120, deepSleepSec: 600 })
      await protocol.setKey(3, { kind: 'keyboard', usage: 4, modifiers: 1 })
      const macro = { name: 'wireless', actions: [{ kind: 'keyboard' as const, code: 5, pressed: true, delay: 10 }, { kind: 'keyboard' as const, code: 5, pressed: false, delay: 20 }] }
      const config = await protocol.bindMacro(0, macro)
      expect(config.performance.stages[1]).toMatchObject({ x: 10000, y: 10100, independentXY: true })
      expect(config.performance.reportRateHz).toBe(500)
      expect(config.parameters).toMatchObject({ debounceMs: 4, lodMm: 1, sleepSec: 120, deepSleepSec: 600 })
      expect(config.keys[3]).toEqual({ kind: 'keyboard', usage: 4, modifiers: 1 })
      expect(config.macros[0].macro.actions).toEqual(macro.actions)
      expect(device.functions[127]).toBe(0x91)
      const profile = snapshotConfiguration(config, 'CB68-Mouse', 'wireless')
      await protocol.setRate(125)
      expect((await protocol.applyProfile(profile)).performance.reportRateHz).toBe(500)
      expect(device.functions[21]).toBe(original[21])
      expect(writes(device).every(p => p.length === 32 && p[4] <= 24 && p[5] === 0 && p[6] === 0)).toBe(true)
    } finally { protocol.close() }
  })

  it('recovers only an explicit 0F session rejection once and never retries factory reset', async () => {
    const device = new RdrWirelessFixture(), protocol = new RdrProtocol(new RdrTransport(device.hid()))
    try {
      await protocol.init(); device.sent = []; device.dropSessionBeforeCommand = 0x14
      await protocol.setRate(500)
      expect(device.sent.slice(0, 5).map(p => p[1])).toEqual([0xd0, 0x10, 0x14, 0x10, 0x14])
      device.sent = []; device.rejectCommand = 0x15
      await expect(protocol.setRate(125)).rejects.toThrow('拒绝')
      expect(device.sent.filter(p => p[1] === 0x15)).toHaveLength(2)
      device.rejectCommand = undefined; await protocol.readConfiguration()
      device.sent = []; device.rejectCommand = 0x29
      await expect(protocol.restoreFactory()).rejects.toThrow('拒绝')
      expect(device.sent.filter(p => p[1] === 0x29).map(p => p[4])).toEqual([24])
    } finally { protocol.close() }
  })

  it('blocks offline writes and reloads after wake without replaying them', async () => {
    const device = new RdrWirelessFixture(), protocol = new RdrProtocol(new RdrTransport(device.hid()))
    try {
      await protocol.init(); device.sent = []; device.notify(false)
      await expect(protocol.setRate(500)).rejects.toThrow('离线')
      expect(writes(device)).toEqual([])
      device.functions[11] = 3; device.notify(true)
      expect((await protocol.readConfiguration()).performance.reportRateHz).toBe(125)
      expect(writes(device)).toEqual([])
    } finally { protocol.close() }
  })

  it('does not let a newer notification acknowledge D0 or get overwritten by its old reply', async () => {
    const device = new RdrWirelessFixture(), protocol = new RdrProtocol(new RdrTransport(device.hid(), { timeoutMs: 30 }))
    device.hook = request => { if (request[1] === 0xd0) device.notify(false) }
    try {
      await expect(protocol.init()).rejects.toThrow('离线')
      expect(device.sent.map(p => p[1])).toEqual([0xd0])
      device.hook = request => { if (request[1] === 0xd0) { device.notify(true); return false } }
      await expect(protocol.readConfiguration()).rejects.toThrow('超时')
    } finally { protocol.close() }
  })

  it('halts a multi-packet write across an offline/online transition and requires a full reread', async () => {
    const device = new RdrWirelessFixture(), protocol = new RdrProtocol(new RdrTransport(device.hid()))
    try {
      await protocol.init(); device.sent = []
      let changed = false
      device.hook = request => {
        if (request[1] === 0x15 && !changed) { changed = true; device.notify(false); device.notify(true) }
      }
      await expect(protocol.setRate(500)).rejects.toThrow()
      expect(device.sent.filter(p => p[1] === 0x15)).toHaveLength(1)
      device.hook = undefined
      await expect(protocol.setRate(125)).rejects.toThrow('重新读取')
      const count = writes(device).length
      await protocol.readDpiStage().catch(() => undefined)
      await protocol.readBattery().catch(() => undefined)
      await expect(protocol.setRate(125)).rejects.toThrow('重新读取')
      expect(writes(device)).toHaveLength(count)
      await protocol.readConfiguration()
      expect((await protocol.setRate(125)).performance.reportRateHz).toBe(125)
    } finally { protocol.close() }
  })

  it('fences timed-out writes and recovers only through an explicit configuration reread', async () => {
    const device = new RdrWirelessFixture(), protocol = new RdrProtocol(new RdrTransport(device.hid(), { timeoutMs: 25 }))
    try {
      await protocol.init(); device.sent = []
      device.hook = request => request[1] === 0x15 ? false : undefined
      await expect(protocol.setRate(500)).rejects.toThrow('超时')
      expect(device.sent.filter(p => p[1] === 0x15)).toHaveLength(1)
      await expect(protocol.setRate(125)).rejects.toThrow('重新读取')
      device.hook = undefined
      expect((await protocol.readConfiguration()).performance.reportRateHz).toBe(500)
      expect(device.sent.filter(p => p[1] === 0x15)).toHaveLength(1)
      expect(device.listeners.size).toBe(1)
    } finally { protocol.close() }
    expect(device.listeners.size).toBe(0)
  })
})
