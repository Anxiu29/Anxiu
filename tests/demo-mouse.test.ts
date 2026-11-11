import { expect, it } from 'vitest'
import { CB75Driver } from '@/devices/cb75/CB75Driver'
import { snapshotConfiguration, type SemanticMouseMacro } from '@/domain/mouse/semantic'

it('isolates demo snapshots, restores defaults and closes the session', async () => {
  const session = new CB75Driver().createDemoSession()
  const initial = await session.load()
  const edited = await session.device.setDpi(0, 800)
  expect(edited.performance.stages[0]!.x).toBe(800)
  edited.lighting!.brightness = 0
  expect((await session.load()).lighting!.brightness).toBe(initial.lighting!.brightness)
  await expect(session.device.setBrightness(5)).rejects.toThrow()
  expect((await session.device.restoreFactory()).performance).toEqual(initial.performance)
  await session.close()
  await expect(session.load()).rejects.toThrow('演示会话已结束')
})

it('binds a macro and reapplies a saved profile in demo memory', async () => {
  const session = new CB75Driver().createDemoSession()
  const macro: SemanticMouseMacro = {
    name: '测试宏',
    actions: [
      { kind: 'keyboard', pressed: true, code: 4, delay: 20 },
      { kind: 'keyboard', pressed: false, code: 4, delay: 20 },
    ],
  }
  const bound = await session.device.bindMacro(2, macro)
  expect(bound.macros[0]!.macro.actions).toHaveLength(2)
  const profile = snapshotConfiguration(bound, 'CB75-Mouse', '演示配置')
  await session.device.setRate(125)
  const restored = await session.device.applyProfile(profile)
  expect(restored.performance.reportRateHz).toBe(bound.performance.reportRateHz)
  expect(restored.keys).toEqual(bound.keys)
})
