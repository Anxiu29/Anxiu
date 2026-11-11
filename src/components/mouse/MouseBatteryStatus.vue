<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted } from 'vue'
import { useDeviceStore } from '@/stores/mouse/deviceStore'

defineProps<{ collapsed?: boolean }>()
const device = useDeviceStore()
const wiredMode = computed(() => device.available && device.identity?.connection === 'wired' && device.config?.battery.percent == null)
const label = computed(() => !device.available ? '鼠标离线' : device.config?.battery.charging === 1 ? '充电中' : '电量')
const percent = computed(() => device.available && device.config?.battery.percent != null ? `${device.config.battery.percent}%` : '—')
const REFRESH_INTERVAL_MS = 60000
let lastAttemptAt = 0
function activity() {
  if (document.hidden || device.identity?.demo || device.identity?.connection !== 'wireless' || device.locked || device.batteryRefreshing || !device.session?.device.readBattery) return
  const now = Date.now()
  if (now - Math.max(device.batteryUpdatedAt, lastAttemptAt) < REFRESH_INTERVAL_MS) return
  lastAttemptAt = now
  void device.refreshBattery()
}
onMounted(() => {
  for (const event of ['pointermove', 'pointerdown', 'keydown', 'visibilitychange']) document.addEventListener(event, activity, { passive: true })
  window.addEventListener('focus', activity)
})
onBeforeUnmount(() => {
  for (const event of ['pointermove', 'pointerdown', 'keydown', 'visibilitychange']) document.removeEventListener(event, activity)
  window.removeEventListener('focus', activity)
})
</script>

<template>
  <div class="mouse-battery-status" :class="{ compact: collapsed }" :title="wiredMode ? '有线模式' : `${label} ${percent}`">
    <div class="mouse-battery-reading" role="status" aria-live="polite">
      <svg v-if="wiredMode" class="mouse-charging-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m13 2-9 12h7l-1 8 10-12h-7l1-8Z" /></svg>
      <svg v-else viewBox="0 0 24 16" aria-hidden="true"><rect x="1" y="2" width="19" height="12" rx="3" /><path d="M23 6v4" /><rect v-if="device.available" x="4" y="5" :width="Math.max(1, (device.config?.battery.percent ?? 0) * .13)" height="6" rx="1" class="battery-fill" /></svg>
      <span v-if="wiredMode && !collapsed"><strong>有线模式</strong></span>
      <span v-else-if="!wiredMode"><small v-if="!collapsed">{{ label }}</small><strong>{{ percent }}</strong></span>
    </div>
    <button v-if="!wiredMode && device.session?.device.readBattery && !collapsed" type="button" class="mouse-battery-refresh" aria-label="刷新电量" title="刷新电量" :disabled="device.locked || device.batteryRefreshing || device.firmwareNeedsReconnect" @click="device.refreshBattery(true)">
      <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M16 7a6 6 0 1 0 0 6M16 3v4h-4" /></svg>
    </button>
  </div>
</template>

<style scoped>
.mouse-battery-status { display: flex; align-items: center; justify-content: space-between; gap: 8px; width: 100%; padding-top: 10px; border-top: 1px solid var(--border-subtle); }
.mouse-battery-reading { display: flex; align-items: center; gap: 10px; min-width: 0; }
.mouse-battery-reading > svg { width: 23px; height: 16px; fill: none; stroke: currentColor; stroke-width: 1.5; color: var(--text-secondary); flex-shrink: 0; }
.mouse-battery-reading .battery-fill { fill: currentColor; stroke: none; }
.mouse-battery-reading > .mouse-charging-icon { width: 18px; height: 20px; color: var(--cyan); stroke-linejoin: round; }
.mouse-battery-reading span { display: flex; align-items: baseline; gap: 8px; }
.mouse-battery-reading small { color: var(--text-secondary); font-size: 11px; }
.mouse-battery-reading strong { font-size: 13px; font-variant-numeric: tabular-nums; }
.mouse-battery-refresh { display: grid; place-items: center; width: 26px; height: 26px; padding: 4px; color: var(--text-secondary); background: transparent; border: 0; border-radius: 5px; cursor: pointer; }
.mouse-battery-refresh:hover { color: var(--text-primary); background: var(--panel); }
.mouse-battery-refresh:disabled { opacity: .4; cursor: default; }
.mouse-battery-refresh svg { width: 17px; fill: none; stroke: currentColor; stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; }
.mouse-battery-status.compact { justify-content: center; padding: 8px 2px 0; border: 0; }
.compact .mouse-battery-reading { flex-direction: column; gap: 3px; }
.compact strong { font-size: 11px; }
</style>
