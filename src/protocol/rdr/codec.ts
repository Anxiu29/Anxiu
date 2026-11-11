import { RDR_REPORT_BYTES, RDR_WIRELESS_REPORT_BYTES } from './commands';
export interface RdrFrameOptions {
    command: number;
    address?: number;
    length?: number;
    data?: Uint8Array;
    macroChecksum?: boolean;
}
export interface RdrResponse {
    command: number;
    address: number;
    length: number;
    result: number;
    data: Uint8Array;
    raw: Uint8Array;
}
export function rdrUnsigned(value: number, max: number, label: string): number {
    if (!Number.isInteger(value) || value < 0 || value > max)
        throw new RangeError(`${label} 超出范围`);
    return value;
}
/** WebHID 的 reportId 单独传递；0xAA 始终是这 64 字节业务包的第一个字节。 */
export function encodeRdrFrame(options: RdrFrameOptions, reportBytes = RDR_REPORT_BYTES): Uint8Array {
    if (reportBytes !== RDR_REPORT_BYTES && reportBytes !== RDR_WIRELESS_REPORT_BYTES)
        throw new Error('睿鼎荣报文长度错误');
    const command = rdrUnsigned(options.command, 0xff, '命令');
    const address = rdrUnsigned(options.address ?? 0, 0xffff, '地址');
    const data = options.data ?? new Uint8Array();
    const length = rdrUnsigned(options.length ?? data.length, reportBytes - 8, '数据长度');
    if (data.length > length || address + length > 0x10000)
        throw new RangeError('数据超过请求范围');
    const frame = new Uint8Array(reportBytes);
    // 头部：AA、命令、地址低/高、长度、校验低/高、响应结果；剩余位置自动补零。
    frame.set([0xaa, command, address & 0xff, address >>> 8, length, 0, 0, 0]);
    frame.set(data, 8);
    // 公版只有宏写入使用逐包累加和，其他配置命令的两字节校验位均为零。
    if (options.macroChecksum)
        frame[5] = data.reduce((sum, byte) => sum + byte, 0) & 0xff;
    return frame;
}
/** 这里只解析字节；事务层依据真机回显检查命令、地址、长度、结果和有效数据。 */
export function decodeRdrResponse(bytes: Uint8Array, reportBytes = RDR_REPORT_BYTES): RdrResponse {
    if (bytes.length < 8 || bytes.length > reportBytes || bytes[0] !== 0xaa)
        throw new Error('睿鼎荣回包头或长度错误');
    if (bytes[4] > reportBytes - 8)
        throw new Error('睿鼎荣回包数据长度错误');
    return {
        command: bytes[1],
        address: bytes[2] | (bytes[3] << 8),
        length: bytes[4],
        result: bytes[7],
        data: bytes.slice(8),
        raw: bytes.slice(),
    };
}
export const rdrRead16 = (data: Uint8Array, offset: number): number => (data[offset] ?? 0) | ((data[offset + 1] ?? 0) << 8);
export function rdrWrite16(data: Uint8Array, offset: number, value: number): void {
    rdrUnsigned(value, 0xffff, '16 位值');
    data[offset] = value & 0xff;
    data[offset + 1] = value >>> 8;
}
