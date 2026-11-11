import { expect, it } from 'vitest'
import capture from './wirelessHardware.json'
import { RdrWirelessFixture } from './wirelessFixture'
import { RdrTransport } from '@/protocol/rdr/transport'
import { RdrCommand } from '@/protocol/rdr/commands'
import { decodeRdrBasicCapabilities } from '@/protocol/rdr/configCodec'

it('replays the actual V0105 receiver read session byte for byte, including ACK 00 for D0', async () => {
  const device = new RdrWirelessFixture()
  let index = 0
  device.sendReport = async (id, bytes) => {
    expect(id).toBe(0)
    const exchange = capture.exchanges[index++]!
    expect([...bytes]).toEqual(exchange.request)
    device.emit(new Uint8Array(exchange.response))
  }
  const transport = new RdrTransport(device.hid())
  try {
    const result = await transport.transaction(async session => ({
      basic: await session.readRange(RdrCommand.Basic, 0, 64),
      functions: await session.readRange(RdrCommand.ReadFunctions, 0, 128),
    }))
    expect([...result.basic.subarray(0, 8)]).toEqual([0xaa, 0xbb, 0xb0, 0x36, 3, 0x60, 5, 1])
    expect(decodeRdrBasicCapabilities(result.basic)).toMatchObject({ sensor: 16, rateCount: 4, dpiCount: 8 })
    expect(result.functions).toHaveLength(128)
    expect(index).toBe(11)
  } finally { transport.close() }
})
