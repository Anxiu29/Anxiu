import { describe, expect, it } from 'vitest'
import capture from './hardware.json'
import { decodeRdrResponse } from '@/protocol/rdr/codec'
import { decodeRdrBasicCapabilities } from '@/protocol/rdr/configCodec'
import { RdrProtocol } from '@/protocol/rdr/protocol'
import { RdrTransport } from '@/protocol/rdr/transport'
import { RdrFixture } from './fixture'
import { snapshotConfiguration } from '@/domain/mouse/semantic'

describe('CB68 REV0102 read-only hardware capture', () => {
  it('proves all captured reads echo command/address/length in 64-byte payloads', () => {
    expect(capture.kind).toBe('hardware')
    expect(capture.nativeReportLengths).toEqual([65, 65])
    for (const packet of capture.packets) {
      const response = decodeRdrResponse(new Uint8Array(packet.response))
      expect(packet.response).toHaveLength(64)
      expect(response).toMatchObject({ command: packet.command, address: packet.address, length: packet.requestedLength, result: 0x55 })
    }
    expect(decodeRdrBasicCapabilities(new Uint8Array(capture.basic))).toEqual({ layout: 'document', sensor: 16, rateCount: 4, dpiCount: 8 })
  })
  it('loads the real erased macro header, raw zero parameters, absent lights and 2KB macro capacity', async () => {
    const fixture = new RdrFixture()
    fixture.basic.set(capture.basic)
    fixture.functions.set(capture.functions)
    fixture.keys.set(capture.keys)
    fixture.defaults.set(capture.defaultKeys)
    fixture.macros = new Uint8Array(capture.macros)
    const protocol = new RdrProtocol(new RdrTransport(fixture.hid()))
    const config = await protocol.init()
    expect(config.basic).toMatchObject({ macroBytes: 2048, firmwareVersion: '102' })
    expect(config.parameters).toMatchObject({ debounceMs: 0, lodMm: 0 })
    expect(config.lighting).toBeUndefined()
    expect(config.macros).toEqual([])
    expect(config.performance.stages[4].x).toBe(12000)
    await expect(protocol.setColor('#ffffff')).rejects.toThrow('没有可配置灯效')
    const originalFunctions = fixture.functions.slice(), originalKeys = fixture.keys.slice()
    await protocol.applyProfile(snapshotConfiguration(config, 'CB68-Mouse', 'unchanged hardware'))
    expect(fixture.functions).toEqual(originalFunctions)
    expect(fixture.keys).toEqual(originalKeys)
    protocol.close()
  })
})
