<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useDeviceStore } from '@/stores/mouse/deviceStore'
import { useSpeedStore } from '@/stores/mouse/speedStore'
import { dpiStep } from '@/domain/mouse/semantic'
import MouseDpiStage from './MouseDpiStage.vue'

const device = useDeviceStore(), speed = useSpeedStore()
const activeStage = computed(() => device.config?.performance.activeStage ?? 0)
const selected = ref(activeStage.value)
const showDisabled = ref(false)
const disabledStages = computed(() => speed.stages.filter(stage => !stage.enabled))
const visibleStages = computed(() => showDisabled.value ? speed.stages : speed.stages.filter(stage => stage.enabled))
const locked = computed(() => device.locked || device.firmwareNeedsReconnect)
watch(activeStage, stage => { selected.value = stage })
// range 使用合法 DPI 值的序号，避免 10000 起的 100 步进被 min=50 错位吸附。
const dpiValues = computed(() => {
  const limits = device.config?.limits.dpi
  if (!limits) return []
  const values: number[] = []
  for (let dpi = limits.min; dpi <= limits.max; dpi += dpiStep(dpi, limits)) values.push(dpi)
  return values
})
async function selectStage(index: number) {
  selected.value = index
  if (speed.stages[index].enabled && index !== activeStage.value && !await speed.select(index)) selected.value = activeStage.value
}
async function addStage() {
  const next = disabledStages.value[0]
  // 固件保留固定数量的槽位；“新增”是启用下一档，不能自行扩展设备结构。
  if (next) await speed.setEnabled(next.index, true)
}
let timer: ReturnType<typeof setTimeout> | undefined
let disposed = false
let nextSync = 0
async function syncDpi() {
  if (disposed) return
  const healthy = document.hidden || await device.syncDpiStage()
  // 只有 DPI 页挂载时轮询；离开页面取消计时器，避免在性能页继续读取档位。
  if (!disposed && healthy) timer = setTimeout(syncDpi, 1000)
}
function syncWhileActive() {
  if (disposed || document.hidden || Date.now() < nextSync) return
  nextSync = Date.now() + 1000
  void device.syncDpiStage()
}
function resume() { nextSync = 0; syncWhileActive() }
onMounted(() => {
  if (device.identity?.connection !== 'wireless') { void syncDpi(); return }
  // 无线空闲时不反复 Begin，避免设置页持续打断设备休眠；D0 在线监测独立运行。
  syncWhileActive()
  for (const event of ['pointermove', 'pointerdown', 'keydown']) document.addEventListener(event, syncWhileActive, { passive: true })
  document.addEventListener('visibilitychange', resume)
  window.addEventListener('focus', resume)
})
onBeforeUnmount(() => {
  disposed = true; clearTimeout(timer)
  for (const event of ['pointermove', 'pointerdown', 'keydown']) document.removeEventListener(event, syncWhileActive)
  document.removeEventListener('visibilitychange', resume)
  window.removeEventListener('focus', resume)
})
</script>
<template>
  <section v-if="device.config" class="mouse-workspace mouse-dpi-workspace">
    <header class="mouse-heading">
      <div><span class="eyebrow">SENSITIVITY</span><h2>DPI 设置</h2><p>直接调整各档灵敏度与指示颜色，点击档位名称切换使用。</p></div>
      <div class="mouse-dpi-actions"><span class="mouse-page-meta">{{ speed.stages.filter(stage => stage.enabled).length }}/{{ speed.stages.length }} 档 · {{ device.config.limits.dpi.min }}—{{ speed.maxDpi }} DPI</span>
        <button class="ghost" :disabled="locked || !disabledStages.length" @click="addStage">＋ 新增档位</button>
      </div>
    </header>
    <div class="mouse-dpi-list">
      <MouseDpiStage v-for="stage in visibleStages" :key="stage.index" :stage="stage" :selected="selected === stage.index" :current="activeStage === stage.index" :values="dpiValues" @select="selectStage(stage.index)" />
    </div>
    <button v-if="disabledStages.length" class="mouse-disabled-toggle" :aria-expanded="showDisabled" @click="showDisabled = !showDisabled">{{ showDisabled ? '收起停用档位' : `显示停用档位（${disabledStages.length}）` }}</button>
    <p class="mouse-page-hint">通过鼠标按键切换 DPI 后，当前档位会自动同步。至少保留一个启用档位。</p>
  </section>
</template>
