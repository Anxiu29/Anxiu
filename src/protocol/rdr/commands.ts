/** CB68 鼠标 AP 命令表；无线接收器额外提供 D0 在线状态。 */
export enum RdrCommand {
    Start = 0x10,
    Stop = 0x11,
    Basic = 0x12,
    ReadFunctions = 0x14,
    WriteFunctions = 0x15,
    DefaultKeys = 0x16,
    ReadKeys = 0x1a,
    WriteKeys = 0x1b,
    ReadCustomLight = 0x22,
    WriteCustomLight = 0x23,
    ReadMacros = 0x24,
    WriteMacros = 0x25,
    Battery = 0x28,
    FactoryReset = 0x29,
    LightMatrix = 0x2a,
    LightModes = 0x2b,
    WirelessStatus = 0xd0
}
export const RDR_HID = { vendorId: 0x36b0, productId: 0x6003, receiverProductId: 0x6002, usagePage: 0xff60, usage: 0x61 } as const;
export const RDR_REPORT_BYTES = 64;
export const RDR_WIRELESS_REPORT_BYTES = 32;
export const RDR_DATA_BYTES = 56;
export const RDR_BASIC_BYTES = 71;
export const RDR_FUNCTION_BYTES = 128;
export const RDR_MATRIX_READ_BYTES = 512;
export const RDR_MATRIX_WRITE_BYTES = 384;
