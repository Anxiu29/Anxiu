import { describe, expect, it } from 'vitest'
import { RdrProtocol, RDR_PROFILE_CODEC } from '@/protocol/rdr/protocol'
import { snapshotConfiguration, validateSnapshotCompatibility } from '@/domain/mouse/semantic'
import { RdrTransport } from '@/protocol/rdr/transport'
import { decodeRdrAssignment, encodeRdrAssignment } from '@/protocol/rdr/configCodec'
import { encodeTlwAssignment } from '@/protocol/tlw/semanticDevice'
import { RdrFixture } from './fixture'
import { RdrWirelessFixture } from './wirelessFixture'

describe('CB68 battery support', () => {
  for (const Fixture of [RdrWirelessFixture]) {
    it(`reads battery alone without reading configuration or writing settings (${Fixture.name})`, async () => {
      const hid = new Fixture(), protocol = new RdrProtocol(new RdrTransport(hid.hid()))
      try {
        await protocol.init(); hid.sent = []; hid.battery.set([53, 1])
        expect(await protocol.readBattery()).toEqual({ percent: 53, charging: 1 })
        expect(hid.sent.filter(p => ![0xd0, 0x10, 0x11].includes(p[1])).map(p => [p[1], p[4]])).toEqual([[0x28, 2]])
        expect((await protocol.setRate(500)).battery).toEqual({ percent: 53, charging: 1 })
        hid.battery.set([101, 0])
        await expect(protocol.readBattery()).rejects.toThrow('电量')
        hid.battery.set([53, 3])
        await expect(protocol.readBattery()).rejects.toThrow('充电')
      } finally { protocol.close() }
    })
  }
  it('does not let unavailable wired battery reporting block configuration or settings', async () => {
    const hid = new RdrFixture(), protocol = new RdrProtocol(new RdrTransport(hid.hid()))
    hid.rejectCommand = 0x28
    try {
      expect((await protocol.init()).battery).toEqual({ percent: null, charging: null })
      expect(await protocol.readBattery()).toEqual({ percent: null, charging: null })
      expect((await protocol.setRate(500)).performance.reportRateHz).toBe(500)
      expect(hid.sent.some(p => p[1] === 0x28)).toBe(false)
    } finally { protocol.close() }
  })
  it('rejects battery replies crossing a wireless reconnect', async () => {
    const hid = new RdrWirelessFixture(), protocol = new RdrProtocol(new RdrTransport(hid.hid()))
    try {
      await protocol.init()
      hid.hook = request => { if (request[1] === 0x28) { hid.notify(false); hid.notify(true) } }
      await expect(protocol.readBattery()).rejects.toThrow('连接已变化')
    } finally { protocol.close() }
  })
  it('exposes the vendor battery-display action semantically and rejects it on TLW', () => {
    const action = { kind: 'device', action: 'battery' } as const
    expect(decodeRdrAssignment(new Uint8Array([0x50, 0x12, 0]))).toEqual(action)
    expect(encodeRdrAssignment(action)).toEqual(new Uint8Array([0x50, 0x12, 0]))
    expect(() => encodeTlwAssignment(action)).toThrow('不支持')
  })
  it('imports an older profile that preserved the battery action as unknown and checks device capability', async () => {
    const hid = new RdrWirelessFixture(), protocol = new RdrProtocol(new RdrTransport(hid.hid()))
    try {
      const current = await protocol.init()
      const profile = snapshotConfiguration(current, 'CB68-Mouse', '旧配置')
      profile.keys[3] = { kind: 'unknown', protocol: 'rdr', bytes: [0x50, 0x12, 0] }
      const decoded = RDR_PROFILE_CODEC.decode(profile)
      expect(decoded.keys[3]).toEqual({ kind: 'device', action: 'battery' })
      expect(() => validateSnapshotCompatibility(decoded, current)).not.toThrow()
      current.limits.deviceActions = undefined
      expect(() => validateSnapshotCompatibility(decoded, current)).toThrow('不支持该设备')
      hid.battery.set([255, 0])
      await expect(protocol.readConfiguration()).rejects.toThrow('电量')
    } finally { protocol.close() }
  })
})
