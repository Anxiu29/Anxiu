import { MOUSE_FILE_FORMAT } from '@/domain/mouse/types'
import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import { validateSemanticMacro, type SemanticMouseMacro } from '@/domain/mouse/semantic'
import { useDeviceStore } from './deviceStore'
import { downloadBlob } from '@/ui/downloadBlob'

export const useMacroStore = defineStore('mouse_macro', () => {
  const device = useDeviceStore()
  const storageKey = computed(() => device.identity?.storage.macros)
  const fileModel = computed(() => device.identity?.profileModel ?? MOUSE_FILE_FORMAT)
  const macros = ref<(SemanticMouseMacro & { id: string; isDefault?: boolean })[]>([])
  const error = ref('')
  const selectedId = ref('')
  // 去掉 Vue 的响应式代理后再交给协议 codec，保持旧 CB75 宏文件兼容。
  const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value))
  const validate = (value: unknown) => validateSemanticMacro(plain(value), device.config?.limits.macro)
  function persist(next: typeof macros.value) {
    const codec = device.session?.device.macroCodec
    if (!codec || !storageKey.value) throw new Error('Mouse session missing')
    localStorage.setItem(storageKey.value, JSON.stringify(next.map(m => ({
      ...(codec.encode(plain(m)) as object), id: m.id, isDefault: m.isDefault,
    }))))
    macros.value = next
  }
  watch(storageKey, (key) => {
    error.value = ''
    macros.value = []
    selectedId.value = ''
    if (!key || !device.session) return
    try {
      const data = JSON.parse(localStorage.getItem(key) ?? '[]')
      if (!Array.isArray(data) || data.length > 100) throw new Error('Invalid macros')
      macros.value = data.map(m => ({
        ...device.session!.device.macroCodec.decode(m),
        id: m.isDefault === true ? 'default' : crypto.randomUUID(),
        isDefault: m.isDefault === true,
      }))
    } catch { error.value = 'fileError' }
  }, { immediate: true })
  function save(macro: SemanticMouseMacro, id?: string) {
    try {
      const m = { ...validate(macro), id: id ?? crypto.randomUUID(), isDefault: id === 'default' }
      const next = id ? macros.value.map(item => item.id === id ? m : item) : [...macros.value, m]
      if (next.length > 100) throw new Error('Too many macros')
      persist(next)
      error.value = ''
      return m.id
    } catch { error.value = 'macroError' }
  }
  function create(baseName: string) {
    let number = 1
    while (macros.value.some(macro => macro.name === baseName + ' ' + number)) number++
    return save({ name: baseName + ' ' + number, actions: [], playbackMode: 0, playbackCount: 1 })
  }
  function remove(id: string) {
    try { persist(macros.value.filter(m => m.id !== id)) } catch { error.value = 'fileError' }
  }
  function ensureDefault(name: string) {
    if (macros.value.some(m => m.isDefault)) return
    try { persist([{ name, actions: [], id: 'default', isDefault: true }, ...macros.value]) }
    catch { error.value = 'fileError' }
  }
  function rename(id: string, name: string) {
    const macro = macros.value.find(m => m.id === id)
    if (macro) return save({ ...macro, name }, id)
  }
  function clearLocal() {
    localStorage.removeItem(storageKey.value!)
    macros.value = []
    selectedId.value = ''
    error.value = ''
  }
  async function importFile(file: File) {
    try {
      if (file.size > 100000) throw new Error('File too large')
      const data = JSON.parse(await file.text())
      if (data.model !== fileModel.value || data.version !== (device.identity?.fileVersion ?? 1) || data.kind !== 'macro' || !device.session)
        throw new Error('Invalid macro file')
      return save(device.session.device.macroCodec.decode(data.macro))
    } catch { error.value = 'fileError' }
  }
  function exportFile(id: string) {
    const macro = macros.value.find(m => m.id === id)
    if (!macro || !device.session) return
    downloadBlob(new Blob([JSON.stringify({
      version: device.identity?.fileVersion ?? 1, model: fileModel.value, kind: 'macro',
      macro: device.session.device.macroCodec.encode(plain(validate(macro))),
    }, null, 2)], { type: 'application/json' }), `${macro.name.replace(/[<>:"/\\|?*]/g, '_')}.macro.json`)
  }
  const bind = (id: string, key: number) => {
    if (!device.config?.limits.editableKeyIndices.includes(key)) return
    const macro = macros.value.find(m => m.id === id)
    if (macro) return device.run(p => p.bindMacro(key, plain(macro)), true, true, 'tlw.saveMacro')
  }
  return { macros, selectedId, error, ensureDefault, clearLocal, rename, importFile, exportFile, save, create, remove, bind }
})
