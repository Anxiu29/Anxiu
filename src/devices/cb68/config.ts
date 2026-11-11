import image from './assets/mouse.png';
import { buttonLayout } from './buttonLayout';
/** CB68 的固定身份；传感器、DPI 和灯效范围由设备读取结果决定。 */
export const CB68_CONFIG = {
    id: 'cb68',
    name: 'CB68-Mouse',
    vendorId: 0x36b0,
    productId: 0x6003,
    connections: [
        { mode: 'wired', productId: 0x6003 },
        { mode: 'wireless', productId: 0x6002 },
    ],
    hid: { usagePage: 0xff60, usage: 0x0061, reportId: 0 },
    image,
    buttonLayout,
    profileModel: 'CB68-Mouse',
    storage: { profiles: 'cb68-mouse.profiles.v1', macros: 'cb68-mouse.macros.v1' },
} as const;
