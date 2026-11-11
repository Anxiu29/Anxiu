import { RdrFixture } from './fixture'

/** Synthetic receiver, based on RK's verified AP behavior. Not a hardware capture. */
export class RdrWirelessFixture extends RdrFixture {
  override productId = 0x6002
  online = true
  linkedVendor = 0x36b0
  linkedProduct = 0x6003
  inSession = false
  dropSessionBeforeCommand?: number
  coldIdentity = false
  hook?: (request: Uint8Array, response: Uint8Array) => boolean | void

  notify(online: boolean) {
    this.online = online
    const frame = new Uint8Array(32)
    frame.set([0xaa, 0xd0, 0, 0, 24, 0, 0, 0x55, online ? 1 : 0,
      this.linkedVendor & 255, this.linkedVendor >>> 8,
      this.linkedProduct & 255, this.linkedProduct >>> 8, online ? 4 : 2])
    this.emit(frame)
  }

  override async sendReport(id: number, bytes: Uint8Array) {
    if (id !== 0 || bytes.length !== 32 || bytes[4] > 24) throw new Error('Invalid wireless HID frame')
    const frame = bytes.slice()
    this.sent.push(frame)
    const command = frame[1], address = frame[2] | frame[3] << 8, length = frame[4]
    const response = frame.slice()
    response.fill(0, 8)
    response[7] = 0x55
    if (command === 0xd0) {
      response[7] = 0
      response.set([this.online ? 1 : 0, this.linkedVendor & 255, this.linkedVendor >>> 8,
        this.coldIdentity && !this.inSession ? 0 : this.linkedProduct & 255,
        this.coldIdentity && !this.inSession ? 0 : this.linkedProduct >>> 8, this.online ? 4 : 2], 8)
    } else if (!this.online || command === this.rejectCommand) response[7] = 0x0f
    else if (command === this.dropSessionBeforeCommand) {
      this.dropSessionBeforeCommand = undefined; this.inSession = false; response[7] = 0x0f
    } else if (command === 0x10) this.inSession = true
    else if (!this.inSession) response[7] = 0x0f
    else if (command === 0x11) throw new Error('Wireless End must not be sent')
    else {
      const reads: Record<number, Uint8Array> = { 0x12: this.basic, 0x14: this.functions,
        0x16: this.defaults, 0x1a: this.keys, 0x24: this.macros, 0x28: this.battery, 0x2b: new Uint8Array([1, 2, 3]) }
      const writes: Record<number, Uint8Array> = { 0x15: this.functions, 0x1b: this.keys, 0x25: this.macros }
      if (reads[command]) response.set(reads[command].subarray(address, address + length), 8)
      else writes[command]?.set(frame.subarray(8, 8 + length), address)
      if (command === this.corruptRead) response[8] ^= 1
    }
    const send = this.hook?.(frame, response)
    if (this.respond && send !== false) this.emit(response)
  }
}
