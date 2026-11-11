<script setup lang="ts">
import { computed, ref } from 'vue'
import type { MousePresentation } from '@/ui/MousePresentation'
import MouseDialog from './MouseDialog.vue'
import { KEYBOARD_OPTIONS, MOUSE_OPTIONS, MEDIA_OPTIONS, assignmentId, createSemanticFireMacro, type MouseAssignment } from '@/domain/mouse/semantic'
import { useKeyStore } from '@/stores/mouse/keyStore'
import { useDeviceStore } from '@/stores/mouse/deviceStore'
import { useMacroStore } from '@/stores/mouse/macroStore'
import { mouseLabel as globalT, useMouseLabels } from '@/ui/mouseLabels'
const props = defineProps<{ presentation: MousePresentation }>()
const mouseImage = computed(() => props.presentation.image)
const { t } = useMouseLabels(), keys = useKeyStore(), device = useDeviceStore(), macros = useMacroStore()
// 按默认矩阵确定物理位置，固件矩阵顺序改变后仍显示正确热区。
const buttonLayout = computed(() => device.config && props.presentation.resolveLayout
  ? props.presentation.resolveLayout(device.config) : props.presentation.buttonLayout)
const keyboardOptions = KEYBOARD_OPTIONS.flatMap(key => key.value.kind === 'keyboard' ? [{ label: key.label, usage: key.value.usage }] : [])
const tabs = [{ id: 'basic', label: 'basicKeys' }, { id: 'mouse', label: 'mouseKeys' }, { id: 'media', label: 'mediaOffice' }] as const
const specialDialog = ref(false), specialType = ref<'fire' | 'shortcut'>('shortcut'), specialTarget = ref(0)
const shortcutModifiers = ref<number[]>([]), shortcutCode = ref(4), fireCount = ref(3), fireInterval = ref(50)
const modifiers = [
  { label: 'Ctrl', value: 1 }, { label: 'Shift', value: 2 }, { label: 'Alt', value: 4 }, { label: 'Win', value: 8 },
  { label: '右 Ctrl', value: 16 }, { label: '右 Shift', value: 32 }, { label: '右 Alt', value: 64 }, { label: '右 Win', value: 128 },
]
const validSpecial = computed(() => keys.indices.includes(specialTarget.value) && (specialType.value === 'shortcut'
  ? keyboardOptions.some(key => key.usage === shortcutCode.value)
  : Number.isInteger(fireCount.value) && fireCount.value >= 1 && fireCount.value <= (device.config?.limits.macro.maxRepeat ?? 255) &&
    Number.isInteger(fireInterval.value) && fireInterval.value >= Math.max(1, device.config?.limits.macro.minDelay ?? 0) && fireInterval.value <= (device.config?.limits.macro.maxDelay ?? 65535)))
function openSpecial(type: 'fire' | 'shortcut') {
  specialType.value = type
  specialTarget.value = keys.selectedIndex
  const key = device.config?.keys[specialTarget.value]
  shortcutModifiers.value = key?.kind === 'keyboard' ? modifiers.filter(m => key.modifiers & m.value).map(m => m.value) : []
  shortcutCode.value = key?.kind === 'keyboard' ? key.usage : 4
  specialDialog.value = true
}
async function saveSpecial() {
  if (device.locked || !validSpecial.value) return
  const saved = specialType.value === 'shortcut'
    ? await keys.assignShortcut(shortcutModifiers.value.reduce((mask, modifier) => mask | modifier, 0), shortcutCode.value, specialTarget.value)
    : await device.run(p => p.bindMacro(specialTarget.value, createSemanticFireMacro(t('fireKey'), fireCount.value, fireInterval.value, device.config?.limits.macro.minDelay)), true, true, 'tlw.fireKey')
  if (saved) specialDialog.value = false
}
const mappedButtons = computed(() => buttonLayout.value.filter(b => keys.indices.includes(b.index)))
const extraIndices = computed(() => keys.indices.filter(i => !buttonLayout.value.some(b => b.index === i)))
const visibleBindings = computed<{ label: string; labelKey?: string; value: MouseAssignment }[]>(() => keys.category === 'basic'
  ? KEYBOARD_OPTIONS : keys.category === 'media' ? MEDIA_OPTIONS
    : keys.mouseOptions.map(b => ({ ...b, label: b.label.startsWith('mouse') ? t(b.label) : b.label })))
function bindMacro(id: string) { return macros.bind(id, keys.selectedIndex) }
const boundMacroId = computed(() => {
  const key = device.config?.keys[keys.selectedIndex]
  if (key?.kind !== 'macro') return ''
  const name = device.config?.macros.find(m => m.slot === key.slot)?.macro.name
  return macros.macros.find(m => m.name === name)?.id ?? ''
})
function physicalName(index: number) {
  const key = device.config?.defaultKeys[index]
  if (key?.kind === 'dpi') return 'DPI'
  const button = MOUSE_OPTIONS.find(b => b.value.kind === 'mouse' && key?.kind === 'mouse' && b.value.button === key.button)
  return button ? t(button.label) : `${t('key')} ${index + 1}`
}
function bindingName(index: number) {
  const key = device.config?.keys[index]
  if (!key) return t('existing')
  if (key.kind === 'macro') return device.config?.macros.find(m => m.slot === key.slot)?.macro.name ?? t('macros')
  if (key.kind === 'keyboard' && key.modifiers) {
    const base = keyboardOptions.find(b => b.usage === key.usage)
    if (base) return [...modifiers.filter(m => key.modifiers & m.value).map(m => m.label), base.label].join(' + ')
  }
  const binding = [...keys.mouseOptions, ...KEYBOARD_OPTIONS, ...MEDIA_OPTIONS].find(b => assignmentId(b.value) === assignmentId(key))
  return binding ? binding.label.startsWith('mouse') ? t(binding.label) : 'labelKey' in binding && typeof binding.labelKey === 'string' ? globalT(binding.labelKey) : binding.label : t('existing')
}
</script>
<template>
  <section class="mouse-workspace mouse-keymap">
    <header class="mouse-heading">
      <div>
        <span class="eyebrow">BUTTON ASSIGNMENT</span>
        <h2>按键设置</h2>
        <p>选择鼠标上的按键，为它分配新的功能。</p>
      </div>
    </header>
    <div class="mouse-two-columns mouse-keymap-columns">
      <section class="mouse-panel mouse-map-panel">
        <div class="mouse-drawing-slot">
          <div class="mouse-drawing">
            <svg
              viewBox="0 0 600 500"
              preserveAspectRatio="xMidYMid meet"
              class="mouse-map"
              aria-hidden="true"
            >
              <image :href="mouseImage" x="190" y="40" width="217" height="420" />
              <g
                v-for="button in mappedButtons"
                :key="button.index"
                :class="{ selected: keys.selectedIndex === button.index }"
              >
                <path :d="button.line" class="mouse-leader" />
                <path
                  :d="button.path"
                  transform="translate(190 40)"
                  class="mouse-hotspot"
                  @click="keys.selectedIndex = button.index"
                />
              </g>
            </svg>
            <button
              v-for="button in mappedButtons"
              :key="button.index"
              class="mouse-key-marker"
              :class="{ active: keys.selectedIndex === button.index }"
              :style="{ left: button.x / 6 + '%', top: button.y / 5 + '%' }"
              :aria-pressed="keys.selectedIndex === button.index"
              :disabled="device.locked"
              @click="keys.selectedIndex = button.index"
            >
              <span>{{ physicalName(button.index) }}</span>
              <strong>{{ bindingName(button.index) }}</strong>
            </button>
          </div>
        </div>
        <div v-if="extraIndices.length" class="mouse-extra-keys">
          <button
            v-for="index in extraIndices"
            :key="index"
            class="ghost"
            :class="{ active: keys.selectedIndex === index }"
            :aria-pressed="keys.selectedIndex === index"
            :disabled="device.locked"
            @click="keys.selectedIndex = index"
          >
            <span>{{ physicalName(index) }}</span>
            <strong>{{ bindingName(index) }}</strong>
          </button>
        </div>
        <div class="mouse-reset-all">
          <button class="ghost" :disabled="device.locked" @click="keys.resetAll">恢复全部按键</button>
        </div>
        <p class="mouse-selected-summary">
          <strong>{{ physicalName(keys.selectedIndex) }}</strong>
          <span>→</span>
          <span>{{ bindingName(keys.selectedIndex) }}</span>
        </p>
      </section>
      <section class="mouse-panel mouse-key-editor">
        <div class="mouse-heading">
          <h3>{{ physicalName(keys.selectedIndex) }}</h3>
          <div class="mouse-key-heading-actions">
            <button class="ghost" :disabled="device.locked" @click="openSpecial('fire')">
              火力键
            </button>
            <button class="ghost" :disabled="device.locked" @click="openSpecial('shortcut')">
              快捷组合键
            </button>
            <button class="ghost" :disabled="device.locked" @click="keys.restore">恢复默认</button>
          </div>
        </div>
        <div class="mouse-tabs">
          <button
            v-for="tab in tabs"
            :key="tab.id"
            class="ghost"
            :class="{ active: keys.category === tab.id }"
            :aria-pressed="keys.category === tab.id"
            @click="keys.category = tab.id"
          >
            {{ t(tab.label) }}
          </button>
        </div>
        <div class="mouse-bindings" :class="{ compact: keys.category === 'basic' }">
          <button
            v-for="binding in visibleBindings"
            :key="assignmentId(binding.value)"
            class="ghost"
            :class="{ active: keys.binding === assignmentId(binding.value) }"
            :aria-pressed="keys.binding === assignmentId(binding.value)"
            :title="binding.labelKey ? globalT(binding.labelKey) : binding.label"
            :disabled="device.locked"
            @click="keys.assign(assignmentId(binding.value))"
          >
            {{ binding.labelKey ? globalT(binding.labelKey) : binding.label }}
          </button>
        </div>
        <label v-if="keys.category === 'mouse'" class="mouse-field">
          绑定宏
          <select
            :disabled="device.locked"
            :value="boundMacroId"
            @change="bindMacro(($event.target as HTMLSelectElement).value)"
          >
            <option disabled value="">选择宏</option>
            <option
              v-for="macro in macros.macros"
              :key="macro.id"
              :value="macro.id"
              :disabled="!macro.actions.length"
            >
              {{ macro.name }}
            </option>
          </select>
        </label>
      </section>
    </div>
    <MouseDialog
      v-if="specialDialog"
      :title="specialType === 'shortcut' ? '快捷组合键' : '火力键'"
      @close="specialDialog = false"
    >
      <div class="mouse-workspace">
        <p>{{ physicalName(specialTarget) }}</p>
        <template v-if="specialType === 'shortcut'">
          <div class="mouse-toolbar">
            <label v-for="modifier in modifiers" :key="modifier.value">
              <input v-model="shortcutModifiers" type="checkbox" :value="modifier.value" />
              {{ modifier.label }}
            </label>
          </div>
          <select v-model="shortcutCode" aria-label="组合按键">
            <option v-for="key in keyboardOptions" :key="key.label" :value="key.usage">
              {{ key.label }}
            </option>
          </select>
        </template>
        <template v-else>
          <p v-if="!device.config?.limits.macro.multiple">火力键会替换设备共用宏存储区中的内容，其他宏绑定也可能受到影响。</p><p v-else>将为这个按键写入独立的连点宏。</p>
          <label class="mouse-field">
            次数
            <input v-model.number="fireCount" type="number" min="1" :max="device.config?.limits.macro.maxRepeat ?? 255" />
          </label>
          <label class="mouse-field">
            间隔（ms）
            <input v-model.number="fireInterval" type="number" :min="Math.max(1, device.config?.limits.macro.minDelay ?? 0)" :max="device.config?.limits.macro.maxDelay ?? 65535" />
          </label>
        </template>
        <div class="mouse-toolbar">
          <button class="ghost" @click="specialDialog = false">取消</button>
          <button class="primary" :disabled="!validSpecial || device.locked" @click="saveSpecial">
            保存到设备
          </button>
        </div>
      </div>
    </MouseDialog>
  </section>
</template>
