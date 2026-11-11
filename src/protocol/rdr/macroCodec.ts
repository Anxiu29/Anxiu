import type { SemanticMouseMacro } from '@/domain/mouse/semantic';
import { validateSemanticMacro } from '@/domain/mouse/semantic';
import { rdrRead16, rdrUnsigned, rdrWrite16 } from './codec';
export const RDR_MACRO_LIMITS = { maxActions: 255, minDelay: 10, maxDelay: 50000, maxRepeat: 255, multiple: true, readback: true,
    // RK 与公版将“再次按下停止”映射到 3；旧模式 2 仅原样保留，不解释为新选项。
    playbackModes: [{ value: 0, behavior: 'repeat' }, { value: 1, behavior: 'hold' }, { value: 3, behavior: 'toggle' }],
} as const;
export interface RdrMacroSlot {
    slot: number;
    raw: Uint8Array;
    macro?: SemanticMouseMacro;
}
export interface RdrMacroBank {
    raw: Uint8Array;
    usedBytes: number;
    slots: RdrMacroSlot[];
}
/** 地址表从第 8 字节开始，每槽 2 字节；每组头部 4 字节，随后是连续 4 字节动作。
 * 未知动作（例如鼠标位移）不丢弃、不转成空宏，完整 raw 会随其他槽的修改保留。
 */
export function decodeRdrMacroBank(raw: Uint8Array): RdrMacroBank {
    if (raw.length < 8)
        throw new Error('宏空间长度不足');
    if (raw[0] !== 0xaa || raw[1] !== 0x55) {
        const erasedHeader = raw.length >= 16 && raw.subarray(0, 16).every(byte => byte === 0xff) && raw.subarray(16).every(byte => byte === 0);
        if (raw.every(byte => byte === 0) || raw.every(byte => byte === 0xff) || erasedHeader)
            return { raw: raw.slice(), usedBytes: 8, slots: [] };
        throw new Error('宏区域有效标记错误，不能覆盖未知数据');
    }
    const usedBytes = rdrRead16(raw, 2);
    const count = rdrRead16(raw, 4);
    const tableEnd = 8 + count * 2;
    if (usedBytes < tableEnd || usedBytes > raw.length)
        throw new Error('宏区域长度或地址表越界');
    const slots: RdrMacroSlot[] = [];
    for (let slot = 0; slot < count; slot++) {
        const address = rdrRead16(raw, 8 + slot * 2);
        if (address === 0) {
            slots.push({ slot, raw: new Uint8Array() });
            continue;
        }
        if (address < tableEnd || address + 4 > usedBytes)
            throw new Error('宏地址越界');
        const count = rdrRead16(raw, address);
        const end = address + 4 + count * 4;
        if (end > usedBytes)
            throw new Error('宏动作长度越界');
        const body = raw.slice(address, end);
        const actions: SemanticMouseMacro['actions'] = [];
        let supported = true;
        for (let offset = 4; offset < body.length; offset += 4) {
            const type = body[offset + 3];
            const kind = type & 15;
            const code = body[offset + 2];
            const delay = rdrRead16(body, offset);
            if ((type & 0x70) !== 0 || ![1, 3].includes(kind) || (kind === 3 ? ![1, 2, 4, 8, 16].includes(code) : code < 4 || code > 0xe7) || delay < 10 || delay > 50000)
                supported = false;
            actions.push({ kind: kind === 3 ? 'mouse' : 'keyboard', code, pressed: !!(type & 0x80), delay });
        }
        slots.push({ slot, raw: body, ...(supported ? { macro: { name: `M${slot}`, actions } } : {}) });
    }
    return { raw: raw.slice(), usedBytes, slots };
}
/** 改写指定槽时，其他槽直接复制其原始头与动作，避免编辑器不支持的类型被删掉。 */
export function encodeRdrMacroBank(bank: RdrMacroBank, updates: ReadonlyMap<number, SemanticMouseMacro>): RdrMacroBank {
    for (const slot of updates.keys()) {
        rdrUnsigned(slot, 15, '宏槽位');
        // 未识别动作的非空槽只能原样保留；导入已知宏也不能覆盖它。
        if (bank.slots[slot]?.raw.length && !bank.slots[slot]?.macro)
            throw new Error('不能覆盖包含未知动作的宏槽');
    }
    const count = Math.max(bank.slots.length, ...[...updates.keys()].map(slot => slot + 1), 0);
    const raw = bank.raw.slice();
    raw.set([0xaa, 0x55]);
    if (bank.raw[0] !== 0xaa || bank.raw[1] !== 0x55)
        raw.fill(0, 6, 8);
    rdrWrite16(raw, 4, count);
    let offset = 8 + count * 2;
    for (let slot = 0; slot < count; slot++) {
        const update = updates.get(slot);
        let body = bank.slots[slot]?.raw ?? new Uint8Array();
        if (update) {
            const macro = validateSemanticMacro(update, RDR_MACRO_LIMITS);
            if (!macro.actions.length)
                throw new Error('不能写入空宏');
            body = new Uint8Array(4 + macro.actions.length * 4);
            if (body.length > 1024)
                throw new Error('单组宏超过 1KB');
            // 组头的后两字节预留；修改现有宏时也保留这两字节。
            body.set(bank.slots[slot]?.raw.subarray(2, 4) ?? [], 2);
            rdrWrite16(body, 0, macro.actions.length);
            macro.actions.forEach((action, index) => {
                const start = 4 + index * 4;
                rdrWrite16(body, start, action.delay);
                body[start + 2] = action.code;
                body[start + 3] = (action.pressed ? 0x80 : 0) | (action.kind === 'keyboard' ? 1 : 3);
            });
        }
        if (!body.length) {
            rdrWrite16(raw, 8 + slot * 2, 0);
            continue;
        }
        if (offset + body.length > raw.length)
            throw new Error('宏总容量不足');
        rdrWrite16(raw, 8 + slot * 2, offset);
        raw.set(body, offset);
        offset += body.length;
    }
    rdrWrite16(raw, 2, offset);
    return decodeRdrMacroBank(raw);
}
