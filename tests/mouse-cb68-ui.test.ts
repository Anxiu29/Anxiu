// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { CB68Driver } from '@/devices/cb68/CB68Driver'
import { CB68_CONFIG } from '@/devices/cb68/config'
import { resolveButtonLayout } from '@/devices/cb68/buttonLayout'
import { useDeviceStore } from '@/stores/mouse/deviceStore'
import { useMacroStore } from '@/stores/mouse/macroStore'
import { useProfileStore } from '@/stores/mouse/profileStore'
import MousePerformance from '@/components/mouse/MousePerformance.vue'
import MouseDpi from '@/components/mouse/MouseDpi.vue'
import MouseKeymap from '@/components/mouse/MouseKeymap.vue'
import MouseLighting from '@/components/mouse/MouseLighting.vue'
import MouseMacros from '@/components/mouse/MouseMacros.vue'
import MouseSettings from '@/components/mouse/MouseSettings.vue'
import MouseWorkspace from '@/components/mouse/MouseWorkspace.vue'
import MouseBatteryStatus from '@/components/mouse/MouseBatteryStatus.vue'
import type { MousePresentation } from '@/ui/MousePresentation'

let pinia: ReturnType<typeof createPinia>
let device: ReturnType<typeof useDeviceStore>
let wrapper: VueWrapper | undefined
const presentation: MousePresentation = { image: CB68_CONFIG.image, buttonLayout: CB68_CONFIG.buttonLayout, resolveLayout: resolveButtonLayout, solutionName: '睿鼎荣' }
beforeEach(async () => {
  const storage = new Map<string, string>()
  vi.stubGlobal('localStorage', { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value), removeItem: (key: string) => storage.delete(key) })
  Object.defineProperty(document, 'hidden', { configurable: true, value: true })
  pinia = createPinia()
  device = useDeviceStore(pinia)
  await device.attach(new CB68Driver().createDemoSession())
})
afterEach(async () => { wrapper?.unmount(); wrapper = undefined; await device.session?.close(); vi.unstubAllGlobals() })
function dpiPage() { return mount(MouseDpi, { global: { plugins: [pinia] } }) }

it('keeps battery visible after navigation and refreshes it without a save message', async () => {
  device.session!.identity.connection = 'wireless'
  const read = vi.fn(async () => ({ percent: 52, charging: 1 }))
  device.session!.device.readBattery = read
  wrapper = mount(MouseWorkspace, { props: { presentation, theme: 'dark', connecting: false }, global: { plugins: [pinia] } })
  await wrapper.get('button[aria-label="刷新电量"]').trigger('click')
  await flushPromises()
  expect(read).toHaveBeenCalledTimes(1)
  expect(wrapper.get('.mouse-battery-status').text()).toContain('52%')
  expect(wrapper.find('.sidebar-device .mouse-battery-status').exists()).toBe(true)
  expect(wrapper.get('.mouse-battery-status').text()).toContain('充电中')
  await wrapper.findAll('.sidebar-nav button').find(b => b.text().includes('性能'))!.trigger('click')
  expect(wrapper.get('.mouse-battery-status').text()).toContain('52%')
  expect(device.saved).toBe(false)
  device.available = false
  await flushPromises()
  expect(wrapper.get('button[aria-label="刷新电量"]').attributes('disabled')).toBeDefined()
})

it('shows a charging icon and wired mode when wired battery data is unavailable', async () => {
  device.config!.battery = { percent: null, charging: null }
  wrapper = mount(MouseWorkspace, { props: { presentation, theme: 'dark', connecting: false }, global: { plugins: [pinia] } })
  const status = wrapper.get('.sidebar-device .mouse-battery-status')
  expect(status.text()).toContain('有线模式')
  expect(status.find('.mouse-charging-icon').exists()).toBe(true)
  expect(status.text()).not.toContain('%')
  expect(status.find('button[aria-label="刷新电量"]').exists()).toBe(false)
  expect(wrapper.text()).not.toContain('—%')
  expect(wrapper.text()).not.toContain('null%')
})

it('refreshes wireless battery only on visible activity after 60 seconds and removes listeners on unmount', async () => {
  vi.useFakeTimers()
  try {
    Object.defineProperty(document, 'hidden', { configurable: true, value: false })
    device.session!.identity.demo = false
    device.session!.identity.connection = 'wireless'
    device.batteryUpdatedAt = Date.now()
    const read = vi.fn(async () => ({ percent: 51, charging: 0 }))
    device.session!.device.readBattery = read
    wrapper = mount(MouseBatteryStatus, { global: { plugins: [pinia] } })
    await vi.advanceTimersByTimeAsync(60000)
    expect(read).not.toHaveBeenCalled()
    document.dispatchEvent(new Event('pointermove'))
    await flushPromises()
    expect(read).toHaveBeenCalledTimes(1)
    document.dispatchEvent(new Event('pointerdown'))
    expect(read).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(60000)
    Object.defineProperty(document, 'hidden', { configurable: true, value: true })
    document.dispatchEvent(new Event('keydown'))
    expect(read).toHaveBeenCalledTimes(1)
    Object.defineProperty(document, 'hidden', { configurable: true, value: false })
    document.dispatchEvent(new Event('visibilitychange'))
    await flushPromises()
    expect(read).toHaveBeenCalledTimes(2)
    wrapper.unmount(); wrapper = undefined
    await vi.advanceTimersByTimeAsync(60000)
    window.dispatchEvent(new Event('focus'))
    expect(read).toHaveBeenCalledTimes(2)
  } finally { vi.useRealTimers() }
})

it('offers battery-display remapping on CB68', async () => {
  wrapper = mount(MouseKeymap, { props: { presentation }, global: { plugins: [pinia] } })
  await wrapper.findAll('.mouse-tabs button').find(b => b.text() === '鼠标按键')!.trigger('click')
  expect(wrapper.text()).toContain('电量显示')
})

it('uses RDR mode 3 for press-to-toggle and preserves unexposed legacy mode 2', async () => {
  const library = useMacroStore(pinia)
  library.selectedId = library.save({ name: '旧模式', actions: [], playbackMode: 2 })!
  wrapper = mount(MouseMacros, { global: { plugins: [pinia] } })
  const select = wrapper.findAll('select').find(s => s.findAll('option').some(o => o.text() === '触发停止'))!
  expect(select.findAll('option').find(o => o.text() === '触发停止')!.attributes('value')).toBe('3')
  expect((select.element as HTMLSelectElement).value).toBe('2')
  expect(select.text()).not.toContain('释放立即停止')
  await select.setValue('3')
  expect(wrapper.text()).toContain('再次按下该按键停止播放')
})

it('does not keep opening wireless DPI sessions while idle', async () => {
  vi.useFakeTimers()
  try {
    Object.defineProperty(document, 'hidden', { configurable: true, value: false })
    device.session!.identity.demo = false
    device.session!.identity.connection = 'wireless'
    const read = vi.spyOn(device.session!.device, 'readDpiStage')
    wrapper = dpiPage()
    await flushPromises()
    expect(read).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(5000)
    expect(read).toHaveBeenCalledTimes(1)
    document.dispatchEvent(new Event('pointermove'))
    await flushPromises()
    expect(read).toHaveBeenCalledTimes(2)
    document.dispatchEvent(new Event('pointerdown'))
    expect(read).toHaveBeenCalledTimes(2)
    wrapper.unmount(); wrapper = undefined
    await vi.advanceTimersByTimeAsync(1000)
    window.dispatchEvent(new Event('focus'))
    expect(read).toHaveBeenCalledTimes(2)
  } finally { vi.useRealTimers() }
})

it('edits each DPI row directly and adds a reserved stage without changing the active stage', async () => {
  wrapper = dpiPage()
  const active = device.config!.performance.activeStage
  expect(wrapper.findAll('.mouse-dpi-stage')).toHaveLength(5)
  await wrapper.get('input[aria-label="DPI 1 X 数值"]').setValue(900)
  await flushPromises()
  expect(device.config!.performance.stages[0].x).toBe(900)
  expect(device.config!.performance.activeStage).toBe(active)
  await wrapper.findAll('button').find(button => button.text().includes('新增档位'))!.trigger('click')
  await flushPromises()
  expect(wrapper.findAll('.mouse-dpi-stage')).toHaveLength(6)
  expect(device.config!.performance.stages[5].enabled).toBe(true)
  expect(device.config!.performance.activeStage).toBe(active)
})

it('keeps DPI controls and polling outside performance configuration', async () => {
  wrapper = mount(MousePerformance, { global: { plugins: [pinia] } })
  const poll = vi.spyOn(device.session!.device, 'readDpiStage')
  expect(wrapper.find('.mouse-dpi-stage').exists()).toBe(false)
  expect(wrapper.find('input[type="range"]').exists()).toBe(false)
  expect(wrapper.text()).toContain('性能配置')
  await flushPromises()
  expect(poll).not.toHaveBeenCalled()
})

it('uses the CB68 DPI boundary and changes to 100 DPI steps above 10000', async () => {
  wrapper = dpiPage()
  const write = vi.spyOn(device.session!.device, 'setDpi')
  const input = wrapper.get('input[aria-label="DPI 数值"]')
  expect(input.attributes('min')).toBe('50')
  expect(input.attributes('max')).toBe('12000')
  await input.setValue(9950)
  await flushPromises()
  expect(write).toHaveBeenLastCalledWith(device.config!.performance.activeStage, { x: 9950, y: 9950, independentXY: false })
  await input.setValue(10000)
  await flushPromises()
  expect(input.attributes('step')).toBe('100')
  const slider = wrapper.get('input[aria-label="DPI 灵敏度滑块"]')
  expect(slider.attributes('aria-valuenow')).toBe('10000')
  const position = Number((slider.element as HTMLInputElement).value)
  await slider.setValue(position + 1)
  await flushPromises()
  expect(device.config!.performance.stages[device.config!.performance.activeStage]!.x).toBe(10100)
  await input.setValue(10000)
  await flushPromises()
  write.mockClear()
  await input.setValue(10050)
  await flushPromises()
  expect(write).not.toHaveBeenCalled()
  expect((input.element as HTMLInputElement).value).toBe('10000')
  await input.setValue(10100)
  await flushPromises()
  expect(device.config!.performance.stages[device.config!.performance.activeStage]!.x).toBe(10100)
})

it('edits independent X/Y and rejoins the axes using the X value', async () => {
  wrapper = dpiPage()
  await wrapper.get('input[aria-label="独立 X/Y DPI"]').setValue(true)
  await flushPromises()
  expect(wrapper.find('input[aria-label="DPI Y 数值"]').exists()).toBe(true)
  await wrapper.get('input[aria-label="DPI X 数值"]').setValue(3200)
  await flushPromises()
  await wrapper.get('input[aria-label="DPI Y 数值"]').setValue(1600)
  await flushPromises()
  const index = device.config!.performance.activeStage
  expect(device.config!.performance.stages[index]).toMatchObject({ x: 3200, y: 1600, independentXY: true })
  await wrapper.get('input[aria-label="独立 X/Y DPI"]').setValue(false)
  await flushPromises()
  expect(device.config!.performance.stages[index]).toMatchObject({ x: 3200, y: 3200, independentXY: false })
})

it('sends actual Hz and keeps debounce, LOD and both sleep levels independent', async () => {
  wrapper = mount(MousePerformance, { global: { plugins: [pinia] } })
  expect(wrapper.findAll('[role="group"][aria-label="回报率"] button').map(button => button.text())).toEqual(['125 Hz', '250 Hz', '500 Hz', '1000 Hz'])
  expect(wrapper.get('[role="group"][aria-label="按键防抖延迟"]').text()).toContain('设备默认')
  expect(wrapper.get('[role="group"][aria-label="抬升高度"]').text()).toContain('设备默认')
  expect(wrapper.findAll('[role="group"][aria-label="按键防抖延迟"] button').map(option => option.text())).not.toContain('0 ms')
  expect(wrapper.findAll('[role="group"][aria-label="抬升高度"] button').map(option => option.text())).not.toContain('0 mm')
  const rate = vi.spyOn(device.session!.device, 'setRate')
  await wrapper.findAll('button').find(button => button.text() === '500 Hz')!.trigger('click')
  await flushPromises()
  expect(rate).toHaveBeenCalledWith(500)
  await wrapper.get('[role="group"][aria-label="按键防抖延迟"]').findAll('button').find(button => button.text() === '20 ms')!.trigger('click')
  await flushPromises()
  await wrapper.get('[role="group"][aria-label="抬升高度"]').findAll('button').find(button => button.text() === '2 mm')!.trigger('click')
  await flushPromises()
  await wrapper.get('select[aria-label="一级休眠"]').setValue(120)
  await flushPromises()
  expect(device.config!.parameters).toMatchObject({ debounceMs: 20, lodMm: 2, sleepSec: 120, deepSleepSec: 300 })
  await wrapper.get('select[aria-label="二级休眠"]').setValue(1800)
  await flushPromises()
  expect(device.config!.parameters).toMatchObject({ sleepSec: 120, deepSleepSec: 1800 })
})

it('offers only the supported DPI cycle function and allows editing the forward button', async () => {
  wrapper = mount(MouseKeymap, { props: { presentation }, global: { plugins: [pinia] } })
  const forward = wrapper.findAll('.mouse-key-marker').find(button => button.text().includes('前进'))!
  await forward.trigger('click')
  expect(wrapper.get('.mouse-selected-summary').text()).toContain('前进')
  await wrapper.findAll('.mouse-tabs button').find(button => button.text() === '鼠标按键')!.trigger('click')
  const options = wrapper.findAll('.mouse-bindings button').map(button => button.text())
  expect(options).toContain('DPI 切换')
  expect(options).not.toContain('DPI +')
  expect(options).not.toContain('DPI -')
})

it('does not expose unsupported lighting or firmware controls', () => {
  wrapper = mount(MouseLighting, { global: { plugins: [pinia] } })
  expect(wrapper.find('.mouse-lighting').exists()).toBe(false)
  wrapper.unmount()
  wrapper = mount(MouseSettings, { global: { plugins: [pinia] } })
  expect(wrapper.find('.mouse-firmware').exists()).toBe(false)
})

it('enforces the device macro capacity while preserving release events', async () => {
  const library = useMacroStore(pinia)
  const limits = device.config!.limits.macro
  library.selectedId = library.save({ name: '容量边界', actions: Array.from({ length: limits.maxActions - 1 }, () => ({ kind: 'keyboard' as const, code: 4, pressed: false, delay: limits.minDelay })) })!
  wrapper = mount(MouseMacros, { global: { plugins: [pinia] } })
  expect(wrapper.text()).toContain('独立宏')
  const insert = wrapper.findAll('button').find(button => button.text() === '插入')!
  expect(insert.attributes('disabled')).toBeDefined()
  await wrapper.findAll('button').find(button => button.text() === '清空草稿')!.trigger('click')
  await insert.trigger('click')
  expect(wrapper.findAll('.action-row')).toHaveLength(2)
  expect(wrapper.findAll('.action-row input').map(input => Number((input.element as HTMLInputElement).value))).toEqual([30, 30])
})

it('stores CB68 v2 profiles separately and preserves independent macros', async () => {
  const profiles = useProfileStore(pinia)
  profiles.ensureDefault('默认配置')
  profiles.save('办公配置')
  const stored = JSON.parse(localStorage.getItem(device.identity!.storage.profiles)!)
  expect(stored.profiles.every((p: { version: number; model: string }) => p.version === 2 && p.model === 'CB68-Mouse')).toBe(true)
  expect(stored.profiles[0]).not.toHaveProperty('functions')
  expect(localStorage.getItem('cb75-mouse.profiles.v1.demo')).toBeNull()
  const library = useMacroStore(pinia)
  const macro = { name: '独立宏', actions: [{ kind: 'keyboard' as const, code: 4, pressed: true, delay: 30 }, { kind: 'keyboard' as const, code: 4, pressed: false, delay: 30 }] }
  const id = library.save(macro)!
  await library.bind(id, 2)
  const second = library.save({ ...macro, name: '第二个宏' })!
  await library.bind(second, 3)
  expect(device.config!.macros).toHaveLength(2)
  expect(device.config!.keys[2]).toMatchObject({ kind: 'macro', slot: 0 })
  expect(device.config!.keys[3]).toMatchObject({ kind: 'macro', slot: 1 })
})
