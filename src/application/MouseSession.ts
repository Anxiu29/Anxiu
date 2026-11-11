import type { MouseConfiguration, MouseIdentity } from '@/domain/mouse/types'
import type { MouseAssignment, SemanticMouseMacro, MouseSnapshot, MouseProfileCodec, MouseMacroCodec } from '@/domain/mouse/semantic'

/** 鼠标应用端口。UI 与 Store 不依赖 TLW 或具体型号协议。 */
export interface MouseDevice {
  /** 可选的在线状态端口；无线协议自行处理接收器通知和身份检查。 */
  readAvailability?(): Promise<boolean>
  readBattery?(): Promise<MouseConfiguration['battery']>
  subscribeAvailability?(listener: (available: boolean) => void): () => void
  readonly profileCodec: MouseProfileCodec
  readonly macroCodec: MouseMacroCodec
  readConfiguration(): Promise<MouseConfiguration>
  readDpiStage(): Promise<number>
  setKey(index: number, key?: MouseAssignment): Promise<MouseConfiguration>
  resetKeys(): Promise<MouseConfiguration>
  setDpi(index: number, dpi: number | { x: number; y: number; independentXY: boolean }): Promise<MouseConfiguration>
  selectDpi(index: number): Promise<MouseConfiguration>
  setDpiEnabled(index: number, enabled: boolean): Promise<MouseConfiguration>
  setDpiColor(index: number, color: string): Promise<MouseConfiguration>
  /** 公共接口接收 Hz；TLW 和 RDR 相反的枚举由适配器转换。 */
  setRate(hz: number): Promise<MouseConfiguration>
  setColor(color: string): Promise<MouseConfiguration>
  setBrightness(level: number): Promise<MouseConfiguration>
  setLightMode(mode: number): Promise<MouseConfiguration>
  setLightSpeed(speed: number): Promise<MouseConfiguration>
  bindMacro(index: number, macro: SemanticMouseMacro): Promise<MouseConfiguration>
  applyProfile(profile: MouseSnapshot): Promise<MouseConfiguration>
  setParameters?(patch: Partial<NonNullable<MouseConfiguration['parameters']>>): Promise<MouseConfiguration>
  restoreFactory(): Promise<MouseConfiguration>
}
export interface MouseFirmwareSupport {
  maxImageBytes: number
  validate(input: Uint8Array): Uint8Array
  requestDevice(): Promise<HIDDevice | undefined>
  update(device: HIDDevice, image: Uint8Array, progress: (percent: number) => void): Promise<void>
}

export class MouseSession {
  readonly kind = 'mouse' as const
  constructor(
    readonly device: MouseDevice,
    readonly identity: MouseIdentity,
    private readonly release: () => Promise<void>,
    readonly firmware?: MouseFirmwareSupport,
  ) {}
  load() {
    return this.device.readConfiguration()
  }
  close() {
    return this.release()
  }
}
