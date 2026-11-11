<script setup lang="ts">
import { computed } from 'vue'
import { useDeviceStore } from '@/stores/mouse/deviceStore'
import { useSpeedStore } from '@/stores/mouse/speedStore'
import type { MouseConfiguration } from '@/domain/mouse/types'

const device = useDeviceStore(), speed = useSpeedStore()
// 按从低到高排列，和下方“日常使用 → 高频响应”的说明一致；不改变设备编码。
const rates = computed(() => [...speed.rates].sort((a, b) => a - b))
const locked = computed(() => device.locked || device.firmwareNeedsReconnect)
const parameters = computed(() => device.config?.parameters)
const limits = computed(() => device.config?.limits.parameters)
const canSetParameters = computed(() => !!parameters.value && !!limits.value && !!device.session?.device.setParameters)
function parameterOptions(field: 'debounceMs' | 'lodMm') {
  const values = limits.value?.[field] ?? []
  const current = parameters.value?.[field]
  return current !== undefined && !values.includes(current) ? [current, ...values] : values
}
function parameterLabel(value: number, field: 'debounceMs' | 'lodMm') {
  if (value === 0) return '设备默认'
  return `${value} ${field === 'debounceMs' ? 'ms' : 'mm'}${limits.value?.[field].includes(value) ? '' : '（设备值）'}`
}
async function setParameter(field: keyof NonNullable<MouseConfiguration['parameters']>, value: number) {
  if (parameters.value?.[field] === value) return
  // 性能页只发送本次改动字段，未触及参数和协议保留字节交给适配器保留。
  await device.run(p => p.setParameters!({ [field]: value }), true, false, 'tlw.performance')
}
function setRate(hz: number) { if (device.config?.performance.reportRateHz !== hz) void speed.setRate(hz) }
async function setSleep(field: 'sleepSec' | 'deepSleepSec', event: Event) {
  const input = event.target as HTMLSelectElement
  await setParameter(field, Number(input.value))
  input.value = String(parameters.value?.[field] ?? '')
}
</script>
<template>
  <section v-if="device.config" class="mouse-workspace mouse-performance-workspace">
    <header class="mouse-heading"><div><span class="eyebrow">PERFORMANCE</span><h2>性能配置</h2><p>调整响应速度、抬升高度和省电参数。</p></div></header>
    <div class="mouse-performance-grid">
      <section class="mouse-panel mouse-setting-card">
        <header><span class="mouse-setting-icon" aria-hidden="true">↗</span><h3>回报率</h3></header>
        <p>设置鼠标向电脑报告数据的频率。</p>
        <div class="mouse-segmented" role="group" aria-label="回报率">
          <button v-for="hz in rates" :key="hz" :class="{ active: device.config.performance.reportRateHz === hz }" :aria-pressed="device.config.performance.reportRateHz === hz" :disabled="locked" @click="setRate(hz)">{{ hz }} Hz</button>
        </div>
        <div class="mouse-setting-scale"><span>日常使用</span><span>高频响应</span></div>
      </section>
      <section v-if="canSetParameters" class="mouse-panel mouse-setting-card">
        <header><span class="mouse-setting-icon" aria-hidden="true">↕</span><h3>抬升高度（LOD）</h3></header>
        <p>设置抬起鼠标后停止追踪的高度。</p>
        <div class="mouse-segmented" role="group" aria-label="抬升高度">
          <button v-for="mm in parameterOptions('lodMm')" :key="mm" :class="{ active: parameters!.lodMm === mm }" :aria-pressed="parameters!.lodMm === mm" :disabled="locked" @click="setParameter('lodMm', mm)">{{ parameterLabel(mm, 'lodMm') }}</button>
        </div>
      </section>
      <section v-if="canSetParameters" class="mouse-panel mouse-setting-card">
        <header><span class="mouse-setting-icon" aria-hidden="true">◉</span><h3>按键防抖延迟</h3></header>
        <p>调整过滤按键抖动的延迟时间。</p>
        <div class="mouse-segmented mouse-segmented-wrap" role="group" aria-label="按键防抖延迟">
          <button v-for="ms in parameterOptions('debounceMs')" :key="ms" :class="{ active: parameters!.debounceMs === ms }" :aria-pressed="parameters!.debounceMs === ms" :disabled="locked" @click="setParameter('debounceMs', ms)">{{ parameterLabel(ms, 'debounceMs') }}</button>
        </div>
      </section>
      <section v-if="canSetParameters" class="mouse-panel mouse-setting-card">
        <header><span class="mouse-setting-icon" aria-hidden="true">☾</span><h3>休眠时间</h3></header>
        <p>分别设置两级休眠等待时间，二级时间不得小于一级。</p>
        <div class="mouse-sleep-fields">
          <label v-for="field in (['sleepSec', 'deepSleepSec'] as const)" :key="field" class="mouse-field">{{ field === 'sleepSec' ? '一级休眠' : '二级休眠' }}
            <select :aria-label="field === 'sleepSec' ? '一级休眠' : '二级休眠'" :value="parameters![field]" :disabled="locked" @change="setSleep(field, $event)">
              <option v-if="!limits!.sleepSec.includes(parameters![field])" :value="parameters![field]">{{ parameters![field] }} 秒（设备值）</option>
              <option v-for="sec in limits!.sleepSec" :key="sec" :value="sec">{{ sec }} 秒</option>
            </select>
          </label>
        </div>
      </section>
    </div>
  </section>
</template>
