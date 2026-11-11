import { describe, expect, it } from 'vitest'
import { decodeRdrResponse, encodeRdrFrame } from '@/protocol/rdr/codec'
import { decodeRdrAssignment, encodeRdrAssignment, decodeRdrPerformance, decodeRdrBasicCapabilities } from '@/protocol/rdr/configCodec'
import { decodeRdrMacroBank, encodeRdrMacroBank } from '@/protocol/rdr/macroCodec'
import { RdrFixture } from './fixture'

describe('RDR wire and semantic codecs', () => {
  it('keeps AA in the 64-byte payload and uses little endian addresses and the macro sum', () => {
    const frame = encodeRdrFrame({ command: 0x25, address: 0x1234, data: new Uint8Array([255, 2]), macroChecksum: true })
    expect(frame.length).toBe(64)
    expect(Array.from(frame.subarray(0, 10))).toEqual([0xaa, 0x25, 0x34, 0x12, 2, 1, 0, 0, 255, 2])
    expect(() => encodeRdrFrame({ command: 1, data: new Uint8Array(57) })).toThrow()
    expect(() => decodeRdrResponse(new Uint8Array(7))).toThrow()
  })
  it('maps actual mouse/keyboard/macro types and preserves unknown bindings', () => {
    expect(decodeRdrAssignment(new Uint8Array([0x40, 0, 4]))).toEqual({ kind: 'mouse', button: 4 })
    expect(encodeRdrAssignment({ kind: 'macro', slot: 2, mode: 0, count: 5 })).toEqual(new Uint8Array([0x61, 2, 5]))
    const unknown = new Uint8Array([0x50, 18, 0])
    expect(encodeRdrAssignment(decodeRdrAssignment(unknown))).toEqual(unknown)
    expect(() => encodeRdrAssignment({ kind: 'dpi', direction: 'up' })).toThrow()
    expect(decodeRdrPerformance(new RdrFixture().functions).reportRateHz).toBe(1000)
  })
  it('encodes consecutive actions and preserves an unsupported movement macro verbatim', () => {
    const raw = new Uint8Array(512)
    raw.set([0xaa, 0x55, 18, 0, 1, 0, 77, 88, 10, 0, 1, 0, 9, 8, 10, 0, 20, 0x84])
    const bank = decodeRdrMacroBank(raw)
    expect(bank.slots[0].macro).toBeUndefined()
    const next = encodeRdrMacroBank(bank, new Map([[1, { name: 'click', actions: [{ kind: 'mouse', code: 1, pressed: true, delay: 10 }, { kind: 'mouse', code: 1, pressed: false, delay: 20 }] }]]))
    expect(next.slots[0].raw).toEqual(bank.slots[0].raw)
    expect(Array.from(next.raw.subarray(6, 8))).toEqual([77, 88])
    expect(next.slots[1].raw).toEqual(new Uint8Array([2, 0, 0, 0, 10, 0, 1, 0x83, 20, 0, 1, 3]))
    expect(() => encodeRdrMacroBank(bank, new Map([[1, { name: 'bad', actions: [{kind: 'keyboard', code: 4, pressed: true, delay: 0}] }]]))).toThrow()
  })
  it('detects document/official capability tuples and refuses conflicting layouts', () => {
    const fixture = new RdrFixture()
    expect(decodeRdrBasicCapabilities(fixture.basic).layout).toBe('official')
    fixture.basic.set([0x11, 4, 8], 25)
    expect(() => decodeRdrBasicCapabilities(fixture.basic)).toThrow('冲突')
    fixture.basic.fill(0, 19, 22)
    expect(decodeRdrBasicCapabilities(fixture.basic)).toMatchObject({ layout: 'document', sensor: 0x11, dpiCount: 8 })
    const empty = new Uint8Array(2048); empty.fill(255, 0, 16)
    expect(decodeRdrMacroBank(empty).slots).toEqual([])
  })
})
