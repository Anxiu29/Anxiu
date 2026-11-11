<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { KeyboardConfiguration, KeyboardProfile } from '@/domain/keyboard'
import type { AppTheme } from '@/ui/theme'
import type { FirmwareDownload } from '@/ui/DevicePresentation'
import type { FirmwareProgress } from '@/application/FirmwareUpdate'
import SettingsWorkspace from './SettingsWorkspace.vue'

type WorkspaceView =
  | 'device'
  | 'keymap'
  | 'lighting'
  | 'advanced'
  | 'performance'
  | 'dpi'
  | 'macro'
  | 'key-test'
  | 'settings'
  | 'profiles'

const props = withDefaults(
  defineProps<{
    profile:
      | KeyboardProfile
      | {
          device: { productName: string; runMode?: string }
          capabilities: {
            lighting?: boolean
            advancedKey?: boolean
            performance?: boolean
            macro?: boolean
          }
        }
    deviceKind?: 'keyboard' | 'mouse'
    beforeNavigate?: () => boolean
    activeConfiguration?: KeyboardConfiguration
    navigationDisabled?: boolean
    error?: string
    message?: string
    messageWarning?: boolean
    sidebarImageUrl?: string
    theme?: AppTheme
    firmwareDownload?: FirmwareDownload
    canUpgradeFirmware?: boolean
    firmwareProgress?: FirmwareProgress
    firmwareLogAvailable?: boolean
  }>(),
  { activeConfiguration: 1, theme: 'dark', deviceKind: 'keyboard' },
)

const emit = defineEmits<{
  'select-configuration': [configuration: KeyboardConfiguration]
  'restore-factory': []
  'upgrade-firmware': [file?: File]
  'authorize-firmware': []
  'cancel-firmware-authorization': []
  'export-firmware-log': []
  reload: []
  'update:theme': [theme: AppTheme]
  navigate: [view: WorkspaceView]
}>()

const keyboardProfile = computed(() =>
  'positions' in props.profile ? (props.profile as KeyboardProfile) : undefined,
)
const activeView = ref<WorkspaceView>(
  props.profile.device.runMode === 'boot' ? 'settings' : 'device',
)
// 这些状态只影响应用壳外观，不进入全局 Store；切换工作区不会丢失设备会话和改键草稿。
const feedbackVisible = ref(true)
const FEEDBACK_AUTO_CLOSE_MS = 5000
// 明确使用浏览器计时器编号，避免项目中的 Node Timeout 类型参与推导。
let feedbackTimer: number | undefined
const sidebarCollapsed = ref(false)
let sidebarAutoCollapsed = false
let narrowScreen: MediaQueryList | undefined
const configurations: KeyboardConfiguration[] = [1, 2, 3, 4]
const navigate = (view: WorkspaceView) => {
  if (activeView.value !== view && props.beforeNavigate && !props.beforeNavigate()) return
  // 先通知父级准备目标工作区状态，再挂载插槽，避免高级键/性能页沿用改键页的 ESC 选中态。
  emit('navigate', view)
  activeView.value = view
}
const toggleSidebar = () => {
  // 用户手动操作后解除本轮自动状态，宽度恢复时不会擅自覆盖用户选择。
  sidebarAutoCollapsed = false
  sidebarCollapsed.value = !sidebarCollapsed.value
}
const syncSidebarWithScreen = () => {
  if (!narrowScreen) return
  if (narrowScreen.matches && !sidebarCollapsed.value) {
    sidebarCollapsed.value = true
    sidebarAutoCollapsed = true
  } else if (!narrowScreen.matches && sidebarAutoCollapsed) {
    sidebarCollapsed.value = false
    sidebarAutoCollapsed = false
  }
}
const closeFeedback = () => {
  feedbackVisible.value = false
  if (feedbackTimer !== undefined) window.clearTimeout(feedbackTimer)
  feedbackTimer = undefined
}
const scheduleFeedbackClose = () => {
  if (feedbackTimer !== undefined) window.clearTimeout(feedbackTimer)
  feedbackTimer = window.setTimeout(() => {
    feedbackVisible.value = false
    feedbackTimer = undefined
  }, FEEDBACK_AUTO_CLOSE_MS)
}
watch(
  () => [props.error, props.message],
  ([error, message], [previousError, previousMessage]) => {
    // 新消息到来后重新显示并独立计时，旧消息的计时器不能提前关闭新提示。
    if ((error || message) && (error !== previousError || message !== previousMessage)) {
      feedbackVisible.value = true
      scheduleFeedbackClose()
    }
  },
)
onMounted(() => {
  // AppShell 通常在“连接成功”消息产生后才挂载，初始提示也必须启动自动关闭计时。
  if (props.error || props.message) scheduleFeedbackClose()
  // matchMedia 只在阈值跨越时触发；根据工作区宽度决定侧栏是否自动折叠。
  if (typeof window.matchMedia !== 'function') return
  // 鼠标采用紧凑侧栏，常规桌面仍展开名称；键盘工作区沿用原阈值。
  narrowScreen = window.matchMedia(props.deviceKind === 'mouse' ? '(max-width: 800px)' : '(max-width: 1320px)')
  narrowScreen.addEventListener('change', syncSidebarWithScreen)
  syncSidebarWithScreen()
})
onBeforeUnmount(() => {
  if (feedbackTimer !== undefined) window.clearTimeout(feedbackTimer)
  narrowScreen?.removeEventListener('change', syncSidebarWithScreen)
})
</script>

<template>
  <section class="app-shell" :class="{ 'sidebar-collapsed': sidebarCollapsed }">
    <aside class="app-sidebar" aria-label="设备功能导航">
      <button
        class="sidebar-collapse-toggle"
        type="button"
        :aria-label="sidebarCollapsed ? '展开侧边栏' : '收起侧边栏'"
        :title="sidebarCollapsed ? '展开侧边栏' : '收起侧边栏'"
        :aria-expanded="!sidebarCollapsed"
        @click="toggleSidebar"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path :d="sidebarCollapsed ? 'm9 6 6 6-6 6' : 'm15 6-6 6 6 6'" />
        </svg>
      </button>
      <div class="sidebar-device">
        <img :src="sidebarImageUrl" alt="" />
        <div class="sidebar-device-label">
          <small>当前设备</small>
          <strong>{{ profile.device.productName }}</strong>
        </div>
        <slot name="device-status" :collapsed="sidebarCollapsed" />
      </div>

      <slot
        name="configurations"
        :collapsed="sidebarCollapsed"
        :open-settings="() => navigate('settings')"
        :open-profiles="() => navigate('profiles')"
      >
        <div v-if="deviceKind === 'keyboard'" class="sidebar-configurations">
          <small>当前配置</small>
          <div>
            <button
              v-for="configuration in configurations"
              :key="configuration"
              :class="{ active: activeConfiguration === configuration }"
              :disabled="navigationDisabled"
              :title="`切换到配置 ${configuration}`"
              @click="emit('select-configuration', configuration)"
            >
              {{ configuration }}
            </button>
          </div>
        </div>
      </slot>

      <nav class="sidebar-nav">
        <button
          :class="{ active: activeView === 'device' }"
          :disabled="navigationDisabled"
          title="设备首页"
          @click="navigate('device')"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M4 5h16v11H4zM8 20h8M12 16v4" />
          </svg>
          <span>设备首页</span>
        </button>
        <button
          :class="{ active: activeView === 'keymap' }"
          :disabled="navigationDisabled"
          title="改键设置"
          @click="navigate('keymap')"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <rect x="3" y="6" width="18" height="12" rx="2" />
            <path d="M6 10h2m2 0h2m2 0h2m2 0h1M6 14h3m2 0h7" />
          </svg>
          <span>改键设置</span>
        </button>
        <button
          v-if="profile.capabilities.lighting"
          :class="{ active: activeView === 'lighting' }"
          :disabled="navigationDisabled"
          title="灯光设置"
          @click="navigate('lighting')"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path
              d="M9 18h6m-5 3h4M8.5 15.5a6 6 0 1 1 7 0c-.8.6-1.2 1.3-1.3 2h-4.4c-.1-.7-.5-1.4-1.3-2Z"
            />
          </svg>
          <span>灯光设置</span>
        </button>
        <button
          v-if="profile.capabilities.advancedKey"
          :class="{ active: activeView === 'advanced' }"
          :disabled="navigationDisabled"
          title="高级键设置"
          @click="navigate('advanced')"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M13 2 4.5 13H11l-1 9 8.5-11H12z" />
          </svg>
          <span>高级键设置</span>
        </button>
        <!-- 鼠标按改键→宏→DPI→性能排布；键盘仍保留原来的功能顺序。 -->
        <button
          v-if="deviceKind === 'mouse' && profile.capabilities.macro"
          :class="{ active: activeView === 'macro' }"
          :disabled="navigationDisabled"
          title="宏设置"
          @click="navigate('macro')"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2.5" /><path d="m7 8 4 4-4 4m6 0h4" /></svg>
          <span>宏管理</span>
        </button>
        <button
          v-if="deviceKind === 'mouse' && profile.capabilities.performance && $slots.dpi"
          :class="{ active: activeView === 'dpi' }"
          :disabled="navigationDisabled"
          title="DPI 设置"
          @click="navigate('dpi')"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="3" /><path d="M9 8H7v8h2m6-8h2v8h-2M10 12h4" /></svg>
          <span>DPI 设置</span>
        </button>
        <button
          v-if="profile.capabilities.performance"
          :class="{ active: activeView === 'performance' }"
          :disabled="navigationDisabled"
          :title="deviceKind === 'mouse' ? '性能配置' : '性能设置'"
          @click="navigate('performance')"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M4 19a8 8 0 1 1 16 0M12 11l4-4M7 17h10" />
            <circle cx="12" cy="19" r="1" />
          </svg>
          <span>{{ deviceKind === 'mouse' ? '性能配置' : '性能设置' }}</span>
        </button>
        <button
          v-if="deviceKind === 'keyboard' && profile.capabilities.macro"
          :class="{ active: activeView === 'macro' }"
          :disabled="navigationDisabled"
          title="宏设置"
          @click="navigate('macro')"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <rect x="3" y="3" width="18" height="18" rx="2.5" />
            <path d="m7 8 4 4-4 4m6 0h4" />
          </svg>
          <span>宏设置</span>
        </button>
        <button
          v-if="deviceKind === 'keyboard'"
          :class="{ active: activeView === 'key-test' }"
          :disabled="navigationDisabled"
          title="按键测试"
          @click="navigate('key-test')"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <rect x="3" y="5" width="18" height="14" rx="2" />
            <path d="M7 9h2m2 0h2m2 0h2M7 13h3m2 0h5" />
          </svg>
          <span>按键测试</span>
        </button>
        <button
          v-if="$slots.profiles"
          :class="{ active: activeView === 'profiles' }"
          :disabled="navigationDisabled"
          title="配置管理"
          @click="navigate('profiles')"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z" />
          </svg>
          <span v-if="!sidebarCollapsed">配置管理</span>
        </button>
      </nav>

      <button
        class="sidebar-settings"
        :class="{ active: activeView === 'settings' }"
        type="button"
        :disabled="navigationDisabled"
        title="设置"
        @click="navigate('settings')"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="3" />
          <path
            d="M19.4 15a1.7 1.7 0 0 0 .34 1.88l.06.06-2.83 2.83-.06-.06a1.7 1.7 0 0 0-1.88-.34 1.7 1.7 0 0 0-1.03 1.55V21h-4v-.08A1.7 1.7 0 0 0 8.97 19.4a1.7 1.7 0 0 0-1.88.34l-.06.06-2.83-2.83.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-1.52-1.03H3v-4h.08A1.7 1.7 0 0 0 4.6 8.94a1.7 1.7 0 0 0-.34-1.88L4.2 7l2.83-2.83.06.06a1.7 1.7 0 0 0 1.88.34A1.7 1.7 0 0 0 10 3.05V3h4v.05a1.7 1.7 0 0 0 1.03 1.52 1.7 1.7 0 0 0 1.88-.34l.06-.06L19.8 7l-.06.06a1.7 1.7 0 0 0-.34 1.88A1.7 1.7 0 0 0 20.92 10H21v4h-.08A1.7 1.7 0 0 0 19.4 15Z"
          />
        </svg>
        <span>设置</span>
      </button>
    </aside>

    <div class="app-content">
      <!-- 设备工作区通过插槽函数请求导航，不需要知道 AppShell 如何保存 activeView。 -->
      <slot v-if="activeView === 'device'" name="device" :open-keymap="() => navigate('keymap')" />
      <slot v-else-if="activeView === 'keymap'" name="keymap" />
      <slot v-else-if="activeView === 'lighting'" name="lighting" />
      <slot v-else-if="activeView === 'advanced'" name="advanced" />
      <slot v-else-if="activeView === 'performance'" name="performance" />
      <slot v-else-if="activeView === 'dpi'" name="dpi" />
      <slot v-else-if="activeView === 'macro'" name="macro" />
      <slot v-else-if="activeView === 'key-test'" name="key-test" />
      <slot v-else-if="activeView === 'profiles'" name="profiles" />
      <slot v-else name="settings">
        <SettingsWorkspace
          v-if="keyboardProfile"
          :firmware-log-available="firmwareLogAvailable"
          @export-firmware-log="emit('export-firmware-log')"
          :can-upgrade-firmware="canUpgradeFirmware"
          :firmware-progress="firmwareProgress"
          @upgrade-firmware="emit('upgrade-firmware', $event)"
          @authorize-firmware="emit('authorize-firmware')"
          @cancel-firmware-authorization="emit('cancel-firmware-authorization')"
          :profile="keyboardProfile"
          :theme="theme"
          :busy="navigationDisabled"
          :firmware-download="firmwareDownload"
          @update:theme="emit('update:theme', $event)"
          @reload="emit('reload')"
          @restore-factory="emit('restore-factory')"
        />
      </slot>
    </div>

    <div
      v-if="feedbackVisible && (error || message)"
      class="feedback-toast"
      :class="{ error: !!error, warning: !error && messageWarning }"
      role="status"
    >
      <span>{{ error || message }}</span>
      <button aria-label="关闭提示" title="关闭提示" @click="closeFeedback">×</button>
    </div>
  </section>
</template>
