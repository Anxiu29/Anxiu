import { defineStore } from 'pinia'
import { computed, ref, shallowRef } from 'vue'
import type { MouseSession, MouseDevice } from '@/application/MouseSession'
import type { MouseConfiguration } from '@/domain/mouse/types'
import { mouseFailureMessage } from '@/ui/mouseLabels'

export const useDeviceStore = defineStore('mouse_device', () => {
  const session = shallowRef<MouseSession>()
  const config = shallowRef<MouseConfiguration>()
  const identity = computed(() => session.value?.identity)
  const busy = ref(false),
    error = ref(''),
    saved = ref(false),
    completedOperation = ref('')
  const available = ref(true), recovering = ref(false)
  const batteryRefreshing = ref(false), batteryUpdatedAt = ref(0)
  let batteryToken: object | undefined
  const locked = computed(() => busy.value || !available.value || recovering.value)
  let stopAvailability: (() => void) | undefined
  let availabilityTimer: ReturnType<typeof setTimeout> | undefined
  let availabilityRevision = 0, refreshOnIdle = false
  const revision = ref(0),
    dirty = ref(false),
    macroAcknowledged = ref(false)
  let generation = 0,
    polling = false
  const firmwareState = ref<'idle' | 'selecting' | 'updating' | 'sent' | 'failed'>('idle')
  const firmwareProgress = ref(0)
  const firmwareNeedsReconnect = ref(false)
  const firmwareUpdating = computed(() => ['selecting', 'updating'].includes(firmwareState.value))
  function reset() {
    stopAvailability?.()
    stopAvailability = undefined
    clearTimeout(availabilityTimer)
    availabilityTimer = undefined
    available.value = true
    recovering.value = false
    refreshOnIdle = false
    availabilityRevision++
    generation++
    batteryToken = undefined
    batteryRefreshing.value = false
    batteryUpdatedAt.value = 0
    session.value = undefined
    config.value = undefined
    busy.value = false
    error.value = ''
    saved.value = false
    dirty.value = false
    firmwareState.value = 'idle'
    firmwareProgress.value = 0
    firmwareNeedsReconnect.value = false
  }
  async function attach(next: MouseSession) {
    reset()
    session.value = next
    if (next.identity.connection === 'wireless' && !next.identity.demo) {
      stopAvailability = next.device.subscribeAvailability?.(setAvailability)
      if (next.device.readAvailability) scheduleAvailabilityPoll(next, generation)
    }
    return refresh()
  }
  function refreshAfterWake() {
    if (!refreshOnIdle || !available.value || busy.value) return
    refreshOnIdle = false
    recovering.value = true
    const ticket = generation
    void refresh().finally(() => { if (ticket === generation) recovering.value = false })
  }
  function setAvailability(value: boolean) {
    if (available.value === value) return
    availabilityRevision++
    available.value = value
    saved.value = false
    if (!value) {
      error.value = '无线鼠标离线，请唤醒鼠标；上线后将自动重新读取配置'
      refreshOnIdle = true
    } else {
      refreshOnIdle = true
      // 先锁定编辑，再在当前写入结束后读取；不重放离线前的写操作。
      recovering.value = true
      queueMicrotask(refreshAfterWake)
    }
  }
  function scheduleAvailabilityPoll(current: MouseSession, ticket: number) {
    availabilityTimer = setTimeout(async () => {
      if (ticket !== generation || session.value !== current) return
      if (!busy.value) {
        try {
          const value = await current.device.readAvailability!()
          if (ticket === generation && session.value === current) setAvailability(value)
        } catch (cause) {
          if (ticket === generation) { setAvailability(false); error.value = mouseFailureMessage(cause) }
        }
      }
      if (ticket === generation && session.value === current) scheduleAvailabilityPoll(current, ticket)
    }, 1500)
  }
  async function run(
    action: (device: MouseDevice) => Promise<MouseConfiguration>,
    writing = true,
    macro = false,
    operation = 'tlw.save',
    readOnly = false,
  ) {
    const current = session.value
    if (!current || busy.value || firmwareNeedsReconnect.value || writing && !readOnly && (!available.value || recovering.value)) return false
    const ticket = generation
    const linkVersion = availabilityRevision
    busy.value = true
    error.value = ''
    saved.value = false
    try {
      const result = await action(current.device)
      if (ticket !== generation || session.value !== current || linkVersion !== availabilityRevision) return false
      config.value = result
      saved.value = writing
      completedOperation.value = operation
      macroAcknowledged.value = macro
      return true
    } catch (cause) {
      if (ticket === generation)
        error.value = mouseFailureMessage(cause)
      return false
    } finally {
      if (ticket === generation) {
        busy.value = false
        revision.value++
        if (refreshOnIdle && available.value) queueMicrotask(refreshAfterWake)
      }
    }
  }
  const refresh = async (notify = false) => {
    const ticket = generation
    const result = await run((device) => device.readConfiguration(), notify, false, 'tlw.refresh', true)
    if (result && ticket === generation) batteryUpdatedAt.value = Date.now()
    return result
  }
  async function refreshBattery(notify = false) {
    const current = session.value
    if (!current?.device.readBattery || locked.value || firmwareNeedsReconnect.value || polling || batteryRefreshing.value || !config.value) return false
    const ticket = generation, version = revision.value, linkVersion = availabilityRevision
    const token = batteryToken = {}
    batteryRefreshing.value = true
    try {
      const battery = await current.device.readBattery()
      if (ticket !== generation || session.value !== current || version !== revision.value || linkVersion !== availabilityRevision || locked.value || !config.value) return false
      config.value = { ...config.value, battery }
      batteryUpdatedAt.value = Date.now()
      return true
    } catch (cause) {
      if (notify && ticket === generation) error.value = mouseFailureMessage(cause)
      return false
    } finally {
      if (batteryToken === token) { batteryRefreshing.value = false; batteryToken = undefined }
    }
  }
  async function syncDpiStage() {
    const current = session.value
    if (!current) return false
    if (locked.value || firmwareNeedsReconnect.value || polling || batteryRefreshing.value || !config.value) return true
    const ticket = generation,
      version = revision.value
    polling = true
    try {
      const stage = await current.device.readDpiStage()
      if (
        ticket !== generation ||
        session.value !== current ||
        busy.value ||
        version !== revision.value
      )
        return true
      if (!config.value || !Number.isInteger(stage) || stage < 0 || stage >= config.value.performance.stages.length)
        throw new Error('Invalid DPI stage')
      if (config.value.performance.activeStage !== stage) {
        // 档位轮询只更新语义状态，不接触任何型号的功能区偏移。
        config.value = { ...config.value, performance: { ...config.value.performance, activeStage: stage } }
      }
      return true
    } catch {
      // 无线在线监测会在唤醒后重新加载，DPI 页面应继续安排下一次轮询。
      return current.identity.connection === 'wireless' && !!current.device.readAvailability
    } finally {
      polling = false
    }
  }
  async function updateFirmware(input: Uint8Array) {
    const current = session.value
    const support = current?.firmware
    if (!current || !support || current.identity.demo || current.identity.connection !== 'wired' || busy.value || firmwareNeedsReconnect.value) return false
    const ticket = generation
    let target: HIDDevice | undefined
    let openedHere = false
    busy.value = true
    error.value = ''
    saved.value = false
    firmwareProgress.value = 0
    try {
      const image = support.validate(input)
      firmwareState.value = 'selecting'
      target = await support.requestDevice()
      if (ticket !== generation || session.value !== current) return false
      if (!target) { firmwareState.value = 'idle'; return false }
      if (!target.opened) { await target.open(); openedHere = true }
      if (ticket !== generation || session.value !== current) return false
      firmwareNeedsReconnect.value = true
      firmwareState.value = 'updating'
      await support.update(target, image, (percent) => {
        if (ticket === generation) firmwareProgress.value = percent
      })
      if (ticket !== generation) return false
      firmwareState.value = 'sent'
      return true
    } catch (cause) {
      if (ticket === generation) {
        firmwareState.value = 'failed'
        error.value = cause instanceof Error ? cause.message : '固件升级失败，请重新连接鼠标'
      }
      return false
    } finally {
      if (openedHere && target?.opened) await target.close().catch(() => undefined)
      if (ticket === generation) busy.value = false
    }
  }
  return {
    available,
    batteryRefreshing,
    batteryUpdatedAt,
    refreshBattery,
    locked,
    firmwareState,
    firmwareProgress,
    firmwareNeedsReconnect,
    firmwareUpdating,
    updateFirmware,
    session,
    identity,
    config,
    busy,
    error,
    saved,
    completedOperation,
    revision,
    dirty,
    macroAcknowledged,
    reset,
    attach,
    run,
    refresh,
    syncDpiStage,
  }
})
