import { describe, expect, it } from 'vitest'
import { RdrProtocol } from '@/protocol/rdr/protocol'
import { RdrTransport } from '@/protocol/rdr/transport'
import { RdrCommand } from '@/protocol/rdr/commands'
import { snapshotConfiguration } from '@/domain/mouse/semantic'
import { RdrFixture } from './fixture'
import { decodeRdrMacroBank, encodeRdrMacroBank } from '@/protocol/rdr/macroCodec'

describe('CB68 semantic protocol', () => {
  it('loads public-layout settings and preserves reserved bytes through verified parameter writes', async () => {
    const device = new RdrFixture(), protocol = new RdrProtocol(new RdrTransport(device.hid()))
    device.functions[120] = 0x9a
    const config = await protocol.init()
    expect(config.limits.dpiDirections).toEqual(['cycle'])
    expect(config.keys[1]).toEqual({ kind: 'mouse', button: 1 })
    await protocol.setDpi(0, { x: 10000, y: 11000, independentXY: true })
    const changed = await protocol.setParameters({ debounceMs: 15, lodMm: 2, sleepSec: 120 })
    expect(changed.performance.stages[0]).toMatchObject({ x: 10000, y: 11000, independentXY: true })
    expect(device.functions[120]).toBe(0x9a)
    expect(device.sent.some(frame => frame[1] === RdrCommand.WriteFunctions)).toBe(true)
    protocol.close()
  })
  it('prevalidates invalid profile/macro/key changes before writing and verifies readback', async () => {
    const device = new RdrFixture(), protocol = new RdrProtocol(new RdrTransport(device.hid()))
    const config = await protocol.init(), profile = snapshotConfiguration(config, 'CB68-Mouse', 'test')
    profile.performance.stages[0].x = 99
    await expect(protocol.applyProfile(profile)).rejects.toThrow()
    await expect(protocol.setKey(1, { kind: 'mouse', button: 2 })).rejects.toThrow('左键')
    expect(device.sent.some(frame => [0x15, 0x1b, 0x25].includes(frame[1]))).toBe(false)
    const macro = { name: 'Click', actions: [{ kind: 'mouse' as const, code: 1, pressed: true, delay: 10 }, { kind: 'mouse' as const, code: 1, pressed: false, delay: 30 }] }
    const result = await protocol.bindMacro(0, macro)
    expect(result.keys[0]).toMatchObject({ kind: 'macro', slot: 0 })
    expect(result.macros[0].macro.actions).toEqual(macro.actions)
    device.corruptRead = RdrCommand.ReadKeys
    await expect(protocol.setKey(3, { kind: 'keyboard', usage: 4, modifiers: 0 })).rejects.toThrow('回读不一致')
    protocol.close()
  })
  it('keeps unknown macro bodies when applying an unchanged same-device snapshot', async () => {
    const device = new RdrFixture()
    device.macros.set([0xaa, 0x55, 18, 0, 1, 0, 0, 0, 10, 0, 1, 0, 0, 0, 10, 0, 20, 0x84])
    device.keys.set([0x60, 0, 0], 0)
    const protocol = new RdrProtocol(new RdrTransport(device.hid()))
    const config = await protocol.init()
    expect(config.macros).toEqual([])
    const before = device.macros.slice()
    await protocol.applyProfile(snapshotConfiguration(config, 'CB68-Mouse', 'preserve'))
    expect(device.macros).toEqual(before)
    protocol.close()
  })
  it('preserves an unknown parameter when a patch changes another parameter', async () => {
    const device = new RdrFixture(), protocol = new RdrProtocol(new RdrTransport(device.hid()))
    device.functions[14] = 37; device.functions[13] = 9
    await protocol.init()
    const result = await protocol.setParameters({ sleepSec: 120 })
    expect(result.parameters).toMatchObject({ debounceMs: 37, lodMm: 9, sleepSec: 120 })
    await expect(protocol.setParameters({ debounceMs: 37 })).rejects.toThrow('不支持')
    protocol.close()
  })
  it('derives physical indices from the default matrix and excludes placeholder left buttons', async () => {
    const device = new RdrFixture()
    device.defaults.set([0x40, 0, 1], 5 * 3)
    device.keys.set([0x40, 0, 1], 5 * 3)
    // Back 被移动到另一矩阵位置，不能继续使用固定索引 0。
    device.defaults.fill(0, 0, 3); device.keys.fill(0, 0, 3)
    device.defaults.set([0x40, 0, 8], 10 * 3); device.keys.set([0x40, 0, 8], 10 * 3)
    const protocol = new RdrProtocol(new RdrTransport(device.hid()))
    const config = await protocol.init()
    expect(config.limits.editableKeyIndices).toEqual([1, 2, 3, 4, 6, 10])
    await expect(protocol.setKey(1, {kind:'mouse', button:2})).rejects.toThrow('左键')
    await expect(protocol.setKey(5, {kind:'mouse', button:2})).rejects.toThrow('不可编辑')
    const profile = snapshotConfiguration(config, 'CB68-Mouse', 'remove physical left')
    profile.keys[1] = {kind:'mouse', button:2}
    await expect(protocol.applyProfile(profile)).rejects.toThrow('左键')
    expect(device.sent.some(frame => [0x15,0x1b,0x25].includes(frame[1]))).toBe(false)
    protocol.close()
  })
  it('rejects profile and codec updates that overwrite an occupied unknown macro slot', async () => {
    const device = new RdrFixture()
    device.macros.set([0xaa,0x55,18,0,1,0,0,0,10,0,1,0,0,0,10,0,20,0x84])
    const protocol = new RdrProtocol(new RdrTransport(device.hid()))
    const config = await protocol.init(), profile = snapshotConfiguration(config,'CB68-Mouse','unknown slot')
    const macro = {name:'replacement',actions:[{kind:'keyboard' as const,code:4,pressed:true,delay:10}]}
    profile.macros.push({slot:0,macro})
    await expect(protocol.applyProfile(profile)).rejects.toThrow('未知动作')
    expect(() => encodeRdrMacroBank(decodeRdrMacroBank(device.macros),new Map([[0,macro]]))).toThrow('未知动作')
    expect(device.sent.some(frame => [0x15,0x1b,0x25].includes(frame[1]))).toBe(false)
    protocol.close()
  })
  it('copies a shared macro to a new slot when changing only one bound key', async () => {
    const device = new RdrFixture()
    const original = {name:'original',actions:[{kind:'keyboard' as const,code:4,pressed:true,delay:10}]}
    device.macros = encodeRdrMacroBank(decodeRdrMacroBank(device.macros),new Map([[0,original]])).raw
    device.keys.set([0x60,0,0],0); device.keys.set([0x60,0,0],3*3)
    const protocol = new RdrProtocol(new RdrTransport(device.hid()))
    await protocol.init()
    const oldBody = decodeRdrMacroBank(device.macros).slots[0].raw
    const replacement = {name:'new',actions:[{kind:'keyboard' as const,code:5,pressed:true,delay:20}]}
    const result = await protocol.bindMacro(0,replacement)
    expect(result.keys[0]).toMatchObject({kind:'macro',slot:1})
    expect(result.keys[3]).toMatchObject({kind:'macro',slot:0})
    expect(result.macros.find(entry => entry.slot===0)?.macro.actions).toEqual(original.actions)
    expect(result.macros.find(entry => entry.slot===1)?.macro.actions).toEqual(replacement.actions)
    expect(decodeRdrMacroBank(device.macros).slots[0].raw).toEqual(oldBody)
    protocol.close()
  })
})
