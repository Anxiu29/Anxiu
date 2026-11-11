import { defineStore } from 'pinia'
import { computed } from 'vue'
import { useDeviceStore } from './deviceStore'
import type { MouseDevice } from '@/application/MouseSession'

export const useSpeedStore = defineStore('mouse_speed', () => {
  const device = useDeviceStore()
  // 页面只消费实际 DPI 和 Hz；两种协议的数值编码由适配器处理。
  const stages = computed(() => device.config?.performance.stages ?? [])
  const maxDpi = computed(() => device.config?.limits.dpi.max ?? 7500)
  const rates = computed(() => device.config?.limits.ratesHz ?? [])
  const save = (index: number, value: Parameters<MouseDevice['setDpi']>[1]) =>
    device.run((p) => p.setDpi(index, value), true, false, 'tlw.performance')
  const select = (index: number) =>
    device.run((p) => p.selectDpi(index), true, false, 'tlw.performance')
  const setRate = (value: number) => device.run((p) => p.setRate(value), true, false, 'tlw.rate')
  const setEnabled = (index: number, value: boolean) =>
    device.run((p) => p.setDpiEnabled(index, value), true, false, 'tlw.performance')
  const setColor = (index: number, value: string | null) =>
    value ? device.run((p) => p.setDpiColor(index, value), true, false, 'tlw.performance') : undefined
  return { stages, maxDpi, rates, save, select, setRate, setEnabled, setColor }
})
