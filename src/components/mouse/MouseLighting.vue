<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import MouseColorWheel from './MouseColorWheel.vue'
import { useDeviceStore } from '@/stores/mouse/deviceStore'
import { usePropertyStore } from '@/stores/mouse/propertyStore'
const device = useDeviceStore(),
  lighting = usePropertyStore()
const effectNames = ['常亮', '呼吸', '流光', '霓虹', '追逐', '彩色呼吸', '关闭']
const effects = computed(() => (device.config?.limits.lighting?.modes ?? []).map(value => ({ value, label: effectNames[value] ?? `灯效 ${value}` })))
const mode = computed(() => device.config?.lighting?.mode ?? 6)
const speedMax = computed(() => device.config?.limits.lighting?.speedMax ?? 3)
const brightness = ref(4)
const speed = ref(1)
watch(
  () => device.config,
  (config) => {
    if (!config?.lighting) return
    brightness.value = config.lighting.brightness
    speed.value = speedMax.value - config.lighting.speed
  },
  { immediate: true },
)
async function saveBrightness() {
  await lighting.setBrightness(brightness.value)
  brightness.value = device.config?.lighting?.brightness ?? 4
}
async function saveSpeed() {
  await lighting.setSpeed(speedMax.value - speed.value)
  speed.value = speedMax.value - (device.config?.lighting?.speed ?? 2)
}
</script>
<template>
  <section v-if="device.config?.lighting && device.config.limits.lighting" class="mouse-workspace mouse-lighting">
    <header class="mouse-heading">
      <div>
        <span class="eyebrow">LIGHTING</span>
        <h2>灯光设置</h2>
        <p>灯效与参数写入后会自动回读确认。</p>
      </div>
    </header>
    <div class="mouse-lighting-layout">
      <section class="mouse-panel">
        <h3>灯光效果</h3>
        <p class="mouse-lighting-status">当前效果：{{ effectNames[mode] ?? '未知灯效' }}</p>
        <div class="mouse-effect-list">
          <button
            v-for="effect in effects"
            :key="effect.value"
            class="ghost"
            :class="{ active: mode === effect.value }"
            :aria-pressed="mode === effect.value"
            :disabled="device.locked"
            @click="lighting.setMode(effect.value)"
          >
            <span class="mouse-effect-symbol" :class="'effect-' + effect.value">
              {{ ['☀', '◉', '≋', '◎', '»', '◌', '○'][effect.value] ?? '◉' }}
            </span>
            <span>{{ effect.label }}</span>
            <span v-if="mode === effect.value" class="mouse-effect-selected">✓</span>
          </button>
        </div>
      </section>
      <section class="mouse-panel mouse-lighting-controls">
        <h3>
          {{ effectNames[mode] ?? '灯光' }}
          <small>效果参数</small>
        </h3>
        <div class="mouse-lighting-editor">
          <div class="mouse-lighting-sliders">
            <p v-if="mode === 6">灯光已关闭，选择一种灯效后可调整参数。</p>
            <label class="mouse-field">
              亮度 · {{ brightness }}
              <input
                type="range"
                min="0"
                :max="device.config.limits.lighting.brightnessMax"
                v-model.number="brightness"
                :disabled="device.locked || mode === 6"
                @change="saveBrightness"
              />
            </label>
            <label v-if="mode > 0 && mode < 6" class="mouse-field">
              速度 · {{ speed }}
              <input
                type="range"
                min="0"
                :max="speedMax"
                v-model.number="speed"
                :disabled="device.locked"
                @change="saveSpeed"
              />
            </label>
          </div>
        </div>
      </section>
      <section v-if="mode === 0" class="mouse-panel mouse-lighting-color-panel">
        <h3>颜色</h3>
        <MouseColorWheel
          :color="lighting.color"
          :disabled="device.locked"
          @change="lighting.setColor"
        />
      </section>
    </div>
  </section>
</template>
