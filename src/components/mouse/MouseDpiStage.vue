<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { dpiStep, validateDpi } from '@/domain/mouse/semantic'
import type { MouseConfiguration } from '@/domain/mouse/types'
import { useDeviceStore } from '@/stores/mouse/deviceStore'
import { useSpeedStore } from '@/stores/mouse/speedStore'

const props = defineProps<{
  stage: MouseConfiguration['performance']['stages'][number]
  selected: boolean
  current: boolean
  values: number[]
}>()
const emit = defineEmits<{ select: [] }>()
const device = useDeviceStore(), speed = useSpeedStore()
const x = ref(props.stage.x), y = ref(props.stage.y), independent = ref(props.stage.independentXY)
const locked = computed(() => device.locked || device.firmwareNeedsReconnect)
const limits = computed(() => device.config!.limits.dpi)
const prefix = computed(() => `DPI ${props.stage.index + 1}`)
const xLabel = computed(() => props.selected ? independent.value ? 'DPI X 数值' : 'DPI 数值' : `${prefix.value} X 数值`)
const yLabel = computed(() => props.selected ? 'DPI Y 数值' : `${prefix.value} Y 数值`)
function syncDraft() { x.value = props.stage.x; y.value = props.stage.y; independent.value = props.stage.independentXY }
watch(() => props.stage, syncDraft)
function position(value: number) { const i = props.values.findIndex(v => v >= value); return i < 0 ? props.values.length - 1 : i }
function slide(axis: 'x' | 'y', event: Event) {
  const value = props.values[Number((event.target as HTMLInputElement).value)]
  if (value === undefined) return
  if (axis === 'x') x.value = value
  else y.value = value
  void save()
}
async function save() {
  try {
    validateDpi(x.value, limits.value)
    if (independent.value) validateDpi(y.value, limits.value)
    const nextY = independent.value ? y.value : x.value
    if (x.value !== props.stage.x || nextY !== props.stage.y || independent.value !== props.stage.independentXY) {
      // 每档直接编辑，仍通过共享 Store 写入并回读；界面不接触任何协议偏移。
      await speed.save(props.stage.index, device.config!.limits.independentXY
        ? { x: x.value, y: nextY, independentXY: independent.value } : x.value)
    }
  } catch {
    device.error = `DPI 必须在 ${limits.value.min}～${limits.value.max} 之间，步进为 ${limits.value.step}${limits.value.threshold ? `（${limits.value.threshold} 及以上为 ${limits.value.stepAbove}）` : ''}`
  }
  // 无效输入或通信失败时回到确认值，不能留下看似已保存的草稿。
  syncDraft()
}
</script>
<template>
  <article class="mouse-dpi-stage mouse-dpi-row" :class="{ active: selected, 'in-use': current, inactive: !stage.enabled }" :style="{ '--dpi-color': stage.color }">
    <header class="dpi-row-heading">
      <input class="dpi-color" type="color" :value="stage.color" :aria-label="`${prefix} 颜色`" :disabled="locked" @change="speed.setColor(stage.index, ($event.target as HTMLInputElement).value)" />
      <button class="stage-button" :aria-pressed="selected" :disabled="locked" @click="emit('select')">{{ prefix }}</button>
      <span v-if="current" class="dpi-current-label">使用中</span>
      <span v-else-if="!stage.enabled" class="dpi-muted-label">已停用</span>
      <label class="dpi-enable"><input type="checkbox" :aria-label="`${prefix} 启用`" :checked="stage.enabled" :disabled="locked" @change="speed.setEnabled(stage.index, ($event.target as HTMLInputElement).checked)" />启用</label>
    </header>
    <div class="dpi-axis-row">
      <span>{{ independent ? 'X' : 'X/Y' }}</span>
      <input :value="position(x)" :style="{ '--dpi-progress': `${position(x) / Math.max(1, values.length - 1) * 100}%` }" type="range" min="0" :max="values.length - 1" step="1" :aria-label="selected ? 'DPI 灵敏度滑块' : `${prefix} X 灵敏度滑块`" :aria-valuemin="limits.min" :aria-valuemax="limits.max" :aria-valuenow="x" :disabled="locked" @change="slide('x', $event)" />
      <input v-model.number="x" type="number" :aria-label="xLabel" :min="limits.min" :max="limits.max" :step="dpiStep(x, limits)" :disabled="locked" @change="save" />
    </div>
    <div v-if="independent && device.config?.limits.independentXY" class="dpi-axis-row">
      <span>Y</span>
      <input :value="position(y)" :style="{ '--dpi-progress': `${position(y) / Math.max(1, values.length - 1) * 100}%` }" type="range" min="0" :max="values.length - 1" step="1" :aria-label="selected ? 'DPI Y 灵敏度滑块' : `${prefix} Y 灵敏度滑块`" :aria-valuemin="limits.min" :aria-valuemax="limits.max" :aria-valuenow="y" :disabled="locked" @change="slide('y', $event)" />
      <input v-model.number="y" type="number" :aria-label="yLabel" :min="limits.min" :max="limits.max" :step="dpiStep(y, limits)" :disabled="locked" @change="save" />
    </div>
    <label v-if="device.config?.limits.independentXY" class="dpi-independent"><input v-model="independent" type="checkbox" :aria-label="selected ? '独立 X/Y DPI' : `${prefix} 独立 X/Y DPI`" :disabled="locked" @change="save" />独立 X/Y</label>
  </article>
</template>
