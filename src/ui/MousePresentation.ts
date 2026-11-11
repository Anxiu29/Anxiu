import type { MouseConfiguration } from '@/domain/mouse/types'

export interface MouseButtonPresentation {
  index: number
  path: string
  line: string
  x: number
  y: number
}
export interface MousePresentation {
  firmware?: {
    online?: { url: string; version: string; fileName: string; sha256: string; versionCode?: string }
    executable?: { url: string; version: string; fileName: string; versionCode?: string }
  }
  image: string
  buttonLayout: readonly MouseButtonPresentation[]
  /** 默认矩阵包含实际物理按键功能时，用它确定热区对应的协议索引。 */
  resolveLayout?(configuration: MouseConfiguration): readonly MouseButtonPresentation[]
  solutionName: string
}
