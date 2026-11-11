import type { MouseAssignment } from '@/domain/mouse/semantic';
import { validateAssignment } from '@/domain/mouse/semantic';
import type { MouseConfiguration } from '@/domain/mouse/types';
import { rdrRead16, rdrUnsigned } from './codec';
export const RDR_DPI_LIMITS = { min: 50, max: 12000, step: 50, threshold: 10000, stepAbove: 100 } as const;
export const RDR_RATES = [1000, 500, 250, 125] as const;
export const RDR_EDITABLE_KEYS = [0, 1, 2, 3, 4, 6] as const;
/** 物理键按出厂矩阵中的五个鼠标掩码和 DPI 循环功能定位。
 * 同一个动作只取首次匹配，避免把后面的占位左键误当成可用物理左键。
 */
export function rdrPhysicalKeyIndices(defaultKeys: MouseAssignment[]): number[] {
    const indices = [1, 2, 4, 8, 16].map(button => defaultKeys.findIndex(key => key.kind === 'mouse' && key.button === button));
    indices.push(defaultKeys.findIndex(key => key.kind === 'dpi' && key.direction === 'cycle'));
    return indices.filter(index => index >= 0).sort((left, right) => left - right);
}
export const RDR_PARAMETER_LIMITS = { debounceMs: [0, 1, 2, 4, 8, 15, 20], lodMm: [0, 1, 2], sleepSec: [30, 60, 120, 180, 300, 1200, 1500, 1800] };
/** 两种已知能力布局：公版 JS 为 19/20/21，REV0102 真机按文档为 25/26/27。
 * 用档位数量判断元组有效性；同时有效且不一致时拒绝猜测，避免开放错误设置。
 */
export function decodeRdrBasicCapabilities(raw: Uint8Array): {
    layout: 'official' | 'document';
    sensor: number;
    rateCount: number;
    dpiCount: number;
} {
    const tuple = (offset: number) => ({ sensor: raw[offset], rateCount: raw[offset + 1], dpiCount: raw[offset + 2] });
    const official = tuple(19), document = tuple(25);
    const valid = (value: typeof official) => value.rateCount >= 1 && value.rateCount <= 4 && value.dpiCount >= 1 && value.dpiCount <= 8;
    if (valid(official) && valid(document) && JSON.stringify(official) !== JSON.stringify(document))
        throw new Error('CB68 两套能力布局冲突，不能猜测字段');
    if (valid(official))
        return { layout: 'official', ...official };
    if (valid(document))
        return { layout: 'document', ...document };
    throw new Error('CB68 未识别的基本信息能力布局');
}
export function decodeRdrAssignment(bytes: Uint8Array): MouseAssignment {
    const [type, low, high] = bytes;
    if (type === 0x50 && low === 0x12 && high === 0)
        return { kind: 'device', action: 'battery' };
    if (type === 0x40 && low === 0 && [1, 2, 4, 8, 16].includes(high))
        return { kind: 'mouse', button: high };
    if ([0x10, 0x11, 0x12].includes(type))
        return { kind: 'keyboard', modifiers: low, usage: high };
    if (type === 0x30)
        return { kind: 'consumer', usage: low | high << 8 };
    if (type === 0x50 && low === 0x14 && high === 0)
        return { kind: 'dpi', direction: 'cycle' };
    if (type === 0x60 && high <= 3)
        return { kind: 'macro', slot: low, mode: high as 0 | 1 | 2 | 3, count: 1 };
    if (type === 0x61 && high >= 1)
        return { kind: 'macro', slot: low, mode: 0, count: high };
    return { kind: 'unknown', protocol: 'rdr', bytes: Array.from(bytes) };
}
/** UI 只传动作含义；这里添加 RDR 类型字节，未知的原始三字节只能原样保存。 */
export function encodeRdrAssignment(value: MouseAssignment): Uint8Array {
    validateAssignment(value);
    if (value.kind === 'device')
        return new Uint8Array([0x50, 0x12, 0]);
    if (value.kind === 'mouse')
        return new Uint8Array([0x40, 0, value.button]);
    if (value.kind === 'keyboard')
        return new Uint8Array([0x10, value.modifiers, value.usage]);
    if (value.kind === 'consumer')
        return new Uint8Array([0x30, value.usage & 255, value.usage >>> 8]);
    if (value.kind === 'dpi') {
        if (value.direction !== 'cycle')
            throw new Error('CB68 仅确认支持 DPI 循环切换按键');
        return new Uint8Array([0x50, 0x14, 0]);
    }
    if (value.kind === 'macro')
        return new Uint8Array(value.mode === 0 && value.count > 1 ? [0x61, value.slot, value.count] : [0x60, value.slot, value.mode]);
    if (value.protocol !== 'rdr')
        throw new Error('不能导入其他协议的未知按键');
    return new Uint8Array(value.bytes);
}
export function decodeRdrBattery(data: Uint8Array): MouseConfiguration['battery'] {
    if (data.length < 2) throw new Error('CB68 电池回包过短');
    rdrUnsigned(data[0], 100, '电量');
    rdrUnsigned(data[1], 2, '充电状态');
    return { percent: data[0], charging: data[1] };
}
export function rdrColorBytes(color: string): number[] {
    if (!/^#[0-9a-f]{6}$/i.test(color))
        throw new Error('RGB 颜色格式无效');
    return [1, 3, 5].map(offset => parseInt(color.slice(offset, offset + 2), 16));
}
export function rdrColor(data: Uint8Array, offset: number): string {
    return `#${Array.from(data.subarray(offset, offset + 3)).map(byte => byte.toString(16).padStart(2, '0')).join('')}`;
}
export const rdrRead24 = (data: Uint8Array, offset: number): number => (data[offset] ?? 0) | (data[offset + 1] ?? 0) << 8 | (data[offset + 2] ?? 0) << 16;
export function rdrWrite24(data: Uint8Array, offset: number, value: number): void {
    rdrUnsigned(value, 0xffffff, '休眠秒数');
    data.set([value & 255, value >>> 8 & 255, value >>> 16 & 255], offset);
}
/** CB68 公版布局：DPI 从 30 起，每组 EN/XY/X低高/Y低高/RGB 共 9 字节。 */
export function decodeRdrPerformance(raw: Uint8Array): MouseConfiguration['performance'] {
    if (raw.length < 128 || raw[11] > 3 || raw[12] > 7)
        throw new Error('鼠标功能区域无效');
    return {
        activeStage: raw[12], reportRateHz: RDR_RATES[raw[11]],
        stages: Array.from({ length: 8 }, (_, index) => {
            const offset = 30 + index * 9;
            return { index, enabled: raw[offset] !== 0, independentXY: raw[offset + 1] !== 0, x: rdrRead16(raw, offset + 2), y: rdrRead16(raw, offset + 4), color: rdrColor(raw, offset + 6) };
        }),
    };
}
