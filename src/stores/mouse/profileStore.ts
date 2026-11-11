import { MOUSE_FILE_FORMAT } from '@/domain/mouse/types'
import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import { downloadBlob } from '@/ui/downloadBlob'
import { snapshotConfiguration, type MouseSnapshot } from '@/domain/mouse/semantic'
import { useDeviceStore } from './deviceStore'

export const useProfileStore = defineStore('mouse_profile', () => {
  const device = useDeviceStore()
  const profileModel = computed(() => device.identity?.profileModel ?? MOUSE_FILE_FORMAT)
  const storageKey = computed(() => device.identity?.storage.profiles)
  type ProfileRecord = MouseSnapshot & { id: string; isDefault?: boolean; baseline?: MouseSnapshot }
  const profiles = ref<ProfileRecord[]>([])
  const selected = ref('')
  const error = ref('')
  const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value))
  const decode = (value: unknown) => {
    if (!device.session) throw new Error('Mouse session missing')
    return device.session.device.profileCodec.decode(plain(value))
  }
  const encode = (value: MouseSnapshot) => {
    if (!device.session) throw new Error('Mouse session missing')
    // id、baseline 等本地管理信息不属于配置文件，避免在快照中递归保存。
    const { version, model, name, performance, keys, macros, lighting, parameters, opaque } = value
    return device.session.device.profileCodec.encode(plain({ version, model, name, performance, keys, macros,
      ...(lighting ? { lighting } : {}), ...(parameters ? { parameters } : {}), ...(opaque !== undefined ? { opaque } : {}) }))
  }
  // 切换配置期间不把读回状态覆盖到切换前的配置；重连时先保留设备状态。
  let holdSync = false
  let alignedFor = ''
  watch(() => device.config, () => {
    if (!device.config) alignedFor = ''
    else if (!holdSync && alignedFor === storageKey.value) syncSelectedProfile()
  }, { flush: 'sync' })
  function readBaseline(value: unknown) {
    if (!value || typeof value !== 'object') return
    try {
      // 旧 CB75 baseline 只有字节内容，由型号 codec 补足文件头后解码。
      return decode({ version: device.identity?.fileVersion ?? 1, model: profileModel.value, name: 'baseline', ...(value as object) })
    } catch { return }
  }
  watch(storageKey, (key) => {
    alignedFor = ''
    error.value = ''
    profiles.value = []
    selected.value = ''
    if (!key) return
    try {
      const raw = JSON.parse(localStorage.getItem(key) ?? '[]')
      const stored = Array.isArray(raw) ? raw : raw.profiles
      if (!Array.isArray(stored) || stored.length > 100) throw new Error('Invalid profiles')
      const seen = new Set<string>()
      profiles.value = stored.map(p => {
        const id = p.isDefault === true ? 'default' :
          typeof p.id === 'string' && p.id.trim() && p.id !== 'default' && !seen.has(p.id) ? p.id : crypto.randomUUID()
        seen.add(id)
        const profile = { ...decode(p), id, isDefault: p.isDefault === true }
        const baseline = readBaseline(p.baseline) ?? (profile.isDefault ? plain(profile) : undefined)
        return baseline ? { ...profile, baseline } : profile
      })
      const saved = Array.isArray(raw) ? '' : String(raw.selected ?? '')
      selected.value = profiles.value.some(p => p.id === saved) ? saved : ''
    } catch { error.value = 'fileError' }
  }, { immediate: true })
  function writeStorage(next: ProfileRecord[], selection = selected.value) {
    if (!storageKey.value || next.length > 100) throw new Error('Invalid profiles')
    // 内存使用语义快照，持久化仍经过型号 codec，CB75 文件和存储保留原 v1 外形。
    localStorage.setItem(storageKey.value, JSON.stringify({
      profiles: next.map(p => ({ ...(encode(p) as object), id: p.id, isDefault: p.isDefault,
        ...(p.baseline ? { baseline: encode(p.baseline) } : {}) })), selected: selection,
    }))
    profiles.value = next
    selected.value = selection
    error.value = ''
  }
  function persist(next: ProfileRecord[], selection = selected.value) {
    try { writeStorage(next, selection); return true } catch { error.value = 'fileError'; return false }
  }
  function remember(id: string) { return persist(profiles.value, id) }
  function save(name: string) {
    if (device.busy || !name.trim()) return
    const base = profiles.value.find(p => p.isDefault)
    const source = base?.baseline ?? base
    if (!source) return
    try {
      const { performance, keys, macros, lighting, parameters, opaque } = source
      const p = { ...decode(plain({ version: 2, model: profileModel.value, name: name.trim(), performance, keys, macros,
        ...(lighting ? { lighting } : {}), ...(parameters ? { parameters } : {}), ...(opaque !== undefined ? { opaque } : {}) })), id: crypto.randomUUID(), isDefault: false }
      persist([...profiles.value, p])
    } catch { error.value = 'profileMissingMacro' }
  }
  function rename(id: string, name: string) {
    if (id === 'default' || !name.trim() || name.length > 80) return
    persist(profiles.value.map(p => p.id === id ? { ...p, name: name.trim() } : p))
  }
  async function remove(id: string) {
    if (id === 'default') return
    const wasSelected = selected.value === id
    if (!persist(profiles.value.filter(p => p.id !== id))) return
    if (wasSelected) await switchTo('default')
  }
  function profileFromDevice(name: string, id: string, isDefault: boolean) {
    if (!device.config) return
    // 原始扩展由型号 codec 捕获为不透明信息；页面只复制它，避免后续导出混入新的设备状态。
    try { return { ...decode(encode(snapshotConfiguration(plain(device.config), profileModel.value, name))), id, isDefault } }
    catch { return }
  }
  function sameContent(profile: MouseSnapshot, next: MouseSnapshot) {
    const content = (p: MouseSnapshot) => [p.performance, p.keys, p.macros, p.lighting ?? null, p.parameters ?? null]
    return JSON.stringify(content(profile)) === JSON.stringify(content(next))
  }
  function matchesDevice(profile: ProfileRecord) {
    const live = profileFromDevice(profile.name, profile.id, !!profile.isDefault)
    return !!live && sameContent(profile, live)
  }
  function syncSelectedProfile() {
    if (!device.config || !storageKey.value) return
    const target = profiles.value.find(p => p.id === selected.value)
    if (!target) return
    const next = profileFromDevice(target.name, target.id, !!target.isDefault)
    if (!next || sameContent(target, next)) return
    persist(profiles.value.map(p => p.id === target.id ? { ...next, ...(p.baseline ? { baseline: p.baseline } : {}) } : p))
  }
  function ensureDefault(name: string) {
    if (!device.config || !storageKey.value) return
    if (!profiles.value.some(p => p.isDefault)) {
      const created = profileFromDevice(name, 'default', true)
      if (!created || !persist([{ ...created, baseline: plain(created) }, ...profiles.value], 'default')) return
    } else if (selected.value && !profiles.value.some(p => p.id === selected.value)) remember('')
    if (alignedFor === storageKey.value) return
    alignedFor = storageKey.value
    const current = profiles.value.find(p => p.id === selected.value)
    if (current && !matchesDevice(current)) remember('')
  }
  async function switchTo(id: string) {
    const p = profiles.value.find(p => p.id === id)
    if (!p || device.busy || selected.value === id && matchesDevice(p)) return
    holdSync = true
    try { if (await device.run(protocol => protocol.applyProfile(plain(p)), true, !!p.macros.length, 'tlw.currentConfig')) remember(id) }
    finally { holdSync = false }
    syncSelectedProfile()
  }
  async function importFile(file: File) {
    try {
      if (file.size > 100000) throw new Error('File too large')
      persist([...profiles.value, { ...decode(JSON.parse(await file.text())), id: crypto.randomUUID() }])
    } catch { error.value = 'fileError' }
  }
  function exportFile(id: string) {
    const p = profiles.value.find(p => p.id === id)
    if (p) downloadBlob(new Blob([JSON.stringify(encode(p), null, 2)], { type: 'application/json' }), `${p.name.replace(/[<>:"/\\|?*]/g, '_')}.rk`)
  }
  function clearLocal() {
    localStorage.removeItem(storageKey.value!)
    profiles.value = []
    selected.value = ''
    error.value = ''
  }
  return { profiles, selected, error, ensureDefault, clearLocal, save, rename, remove, switchTo, importFile, exportFile }
})
