import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import { useDeviceStore } from './deviceStore'
import { KEYBOARD_OPTIONS, MOUSE_OPTIONS, MEDIA_OPTIONS, DPI_OPTIONS, DEVICE_OPTIONS, assignmentId } from '@/domain/mouse/semantic'

export const useKeyStore = defineStore('mouse_key', () => {
  const device = useDeviceStore()
  const selectedIndex = ref(0)
  const category = ref<'basic' | 'mouse' | 'media'>('basic')
  const mouseOptions = computed(() => [
    ...MOUSE_OPTIONS,
    ...DPI_OPTIONS.filter(option => device.config?.limits.dpiDirections.includes(option.value.direction)),
    ...DEVICE_OPTIONS.filter(option => device.config?.limits.deviceActions?.includes(option.value.action)),
  ])
  const bindings = computed(() => [...mouseOptions.value, ...KEYBOARD_OPTIONS, ...MEDIA_OPTIONS])
  // 可编辑按键是型号能力，不能把某一款鼠标临时禁用的索引沿用到其他型号。
  const indices = computed(() => device.config?.limits.editableKeyIndices ?? [])
  watch([indices, selectedIndex], ([available, selected]) => {
    if (available.length && !available.includes(selected)) selectedIndex.value = available[0]
  }, { immediate: true, flush: 'sync' })
  const binding = computed(() => {
    const assignment = device.config?.keys[selectedIndex.value]
    return assignment ? assignmentId(assignment) : ''
  })
  function assign(value: string) {
    if (!indices.value.includes(selectedIndex.value)) return
    const key = bindings.value.find(item => assignmentId(item.value) === value)
    if (key) return device.run(p => p.setKey(selectedIndex.value, key.value), true, false, 'tlw.keys')
  }
  function assignShortcut(modifiers: number, usage: number, index = selectedIndex.value) {
    if (!indices.value.includes(index) || !Number.isInteger(modifiers) || modifiers < 0 || modifiers > 255 ||
      !KEYBOARD_OPTIONS.some(key => key.value.kind === 'keyboard' && key.value.usage === usage)) return
    return device.run(p => p.setKey(index, { kind: 'keyboard', modifiers, usage }), true, false, 'tlw.shortcutKey')
  }
  const restore = () => indices.value.includes(selectedIndex.value)
    ? device.run(p => p.setKey(selectedIndex.value), true, false, 'tlw.resetKey') : undefined
  const resetAll = () => device.run(p => p.resetKeys(), true, false, 'tlw.resetAllKeys')
  return { resetAll, selectedIndex, category, indices, binding, bindings, mouseOptions, assign, assignShortcut, restore }
})
