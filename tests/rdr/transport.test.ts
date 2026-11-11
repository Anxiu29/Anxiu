import { describe, expect, it } from 'vitest'
import { isRdrCommunicationDevice, RdrTransport } from '@/protocol/rdr/transport'
import { RdrCommand } from '@/protocol/rdr/commands'
import { RdrFixture } from './fixture'

describe('RDR transactions', () => {
  it('distinguishes a stalled USB send from an unanswered report without retrying it', async () => {
    const device = new RdrFixture(), transport = new RdrTransport(device.hid(), { timeoutMs: 15 })
    let outputs = 0
    device.sendReport = async () => { outputs++; await new Promise<void>(() => undefined) }
    await expect(transport.transaction(s => s.command(RdrCommand.Battery))).rejects.toThrow('USB 发送超时')
    await expect(transport.transaction(s => s.command(RdrCommand.Battery))).rejects.toThrow('USB 发送超时')
    expect(outputs).toBe(1)
    expect(device.listeners.size).toBe(0)
  })
  it('rejects bootloader interface and serializes complete start/work/stop transactions', async () => {
    const device = new RdrFixture()
    expect(isRdrCommunicationDevice({ ...device.hid(), collections: [{ usagePage: 0xff00, usage: 1 }] } as HIDDevice)).toBe(false)
    const transport = new RdrTransport(device.hid())
    await Promise.all([transport.transaction(s => s.readRange(RdrCommand.ReadFunctions, 0, 128)), transport.transaction(s => s.command(RdrCommand.Battery, 56))])
    expect(device.sent.map(frame => frame[1])).toEqual([0x10, 0x14, 0x14, 0x14, 0x11, 0x10, 0x28, 0x11])
    expect(device.sent.slice(1, 4).map(frame => [frame[2], frame[4]])).toEqual([[0, 56], [56, 56], [112, 16]])
    transport.close()
  })
  it('rejects a failed ACK and closes on timeout so queued requests cannot consume a late ACK', async () => {
    const device = new RdrFixture(), transport = new RdrTransport(device.hid(), { timeoutMs: 20 })
    device.rejectCommand = RdrCommand.ReadFunctions
    await expect(transport.transaction(s => s.readRange(RdrCommand.ReadFunctions, 0, 1))).rejects.toThrow('拒绝')
    device.rejectCommand = undefined; device.respond = false
    await expect(transport.transaction(s => s.command(RdrCommand.Battery))).rejects.toThrow('超时')
    const sent = device.sent.length
    await expect(transport.transaction(s => s.command(RdrCommand.Battery))).rejects.toThrow('超时')
    expect(device.sent).toHaveLength(sent)
    expect(device.listeners.size).toBe(0)
  })
  it('serializes parallel reads inside one transaction and ignores stale address echoes', async () => {
    const device = new RdrFixture(), transport = new RdrTransport(device.hid(), { timeoutMs: 40 })
    const send = device.sendReport.bind(device)
    device.sendReport = async (id, frame) => {
      if (frame[1] === RdrCommand.ReadFunctions) {
        const stale = frame.slice(); stale[7] = 85; stale[2] = 99
        device.emit(stale)
      }
      await send(id, frame)
    }
    const [first, second] = await transport.transaction(s => Promise.all([s.readRange(RdrCommand.ReadFunctions, 0, 2), s.readRange(RdrCommand.ReadFunctions, 12, 2)]))
    expect(Array.from(first)).toEqual([0, 1])
    expect(Array.from(second)).toEqual([0, 1])
    transport.close()
  })
})
