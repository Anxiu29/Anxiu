import { RdrCommand } from '@/protocol/rdr/commands'

/** 纯内存协议夹具；数据来自公开布局定义，不能冒充真实鼠标抓包。 */
export class RdrFixture {
  vendorId = 0x36b0
  productId = 0x6003
  opened = true
  collections = [{ usagePage: 0xff60, usage: 0x61, outputReports: [{ reportId: 0 }] }]
  sent: Uint8Array[] = []
  listeners = new Set<(event: HIDInputReportEvent) => void>()
  functions = new Uint8Array(128)
  basic = new Uint8Array(71)
  keys = new Uint8Array(512)
  defaults = new Uint8Array(512)
  macros = new Uint8Array(3072)
  battery = new Uint8Array([86, 0])
  respond = true
  rejectCommand?: number
  corruptRead?: number

  constructor() {
    this.basic.set([0xaa, 0xbb, 0xb0, 0x36, 3, 0x60, 1, 0, 1, 1, 0, 0, 128, 12, 1, 3, 255, 6, 1, 0x10, 4, 8])
    this.functions.set([0, 1, 1, 128, 3, 0, 0, 255, 255, 255, 0, 0, 0, 1, 8, 60, 0, 0, 44, 1, 0])
    for (let index = 0; index < 8; index++) this.functions.set([index < 5 ? 1 : 0, 0, 0x20, 3, 0x20, 3, 255, 0, 0], 30 + index * 9)
    for (const [index, bytes] of [[0, [0x40, 0, 8]], [1, [0x40, 0, 1]], [2, [0x40, 0, 4]], [3, [0x40, 0, 16]], [4, [0x40, 0, 2]], [6, [0x50, 20, 0]]] as const) this.keys.set(bytes, index * 3)
    this.defaults.set(this.keys)
  }
  hid(): HIDDevice { return this as unknown as HIDDevice }
  addEventListener(_name: string, listener: (event: HIDInputReportEvent) => void) { this.listeners.add(listener) }
  removeEventListener(_name: string, listener: (event: HIDInputReportEvent) => void) { this.listeners.delete(listener) }
  emit(bytes: Uint8Array) {
    const event = { data: new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), reportId: 0 } as HIDInputReportEvent
    for (const listener of this.listeners) listener(event)
  }
  async sendReport(_id: number, bytes: Uint8Array) {
    const frame = new Uint8Array(bytes)
    this.sent.push(frame)
    if (!this.respond) return
    const command = frame[1], address = frame[2] | frame[3] << 8, length = frame[4]
    const reads = new Map<number, Uint8Array>([[RdrCommand.Basic, this.basic], [RdrCommand.ReadFunctions, this.functions], [RdrCommand.DefaultKeys, this.defaults], [RdrCommand.ReadKeys, this.keys], [RdrCommand.ReadMacros, this.macros], [RdrCommand.LightModes, new Uint8Array([1, 2, 3])], [RdrCommand.Battery, this.battery]])
    const writes = new Map<number, Uint8Array>([[RdrCommand.WriteFunctions, this.functions], [RdrCommand.WriteKeys, this.keys], [RdrCommand.WriteMacros, this.macros]])
    if (command !== this.rejectCommand) writes.get(command)?.set(frame.subarray(8, 8 + length), address)
    const response = frame.slice()
    response[7] = command === this.rejectCommand ? 15 : 85
    response.fill(0, 8)
    response.set(reads.get(command)?.subarray(address, address + length) ?? [], 8)
    if (command === this.corruptRead) response[8] ^= 1
    this.emit(response)
  }
}
