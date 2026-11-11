import type { MouseConfiguration } from '@/domain/mouse/types';
import type { MouseButtonPresentation } from '@/ui/MousePresentation';
/**
 * 公版虚拟鼠标以 217 × 420 放入 600 × 500 画布。
 * 索引沿用睿鼎荣公版矩阵：后退 0、左 1、中 2、前进 3、右 4、DPI 6。
 * 这里只保存展示坐标，协议地址与具体功能仍以设备回读为准。
 */
export const buttonLayout = [
    {
        index: 1,
        path: 'M18 30 Q43 0 105 0 L105 39 Q89 44 89 77 L89 106 L105 109 L105 128 L99 136 L99 158 L105 168 L105 187 Q40 185 16 164 Z',
        line: 'M250 104 L172 84 L146 84',
        x: 18,
        y: 62,
    },
    {
        index: 4,
        path: 'M112 0 Q177 0 200 35 L200 166 Q181 186 112 187 L112 168 L119 158 L119 136 L112 128 L112 109 L126 106 L126 46 L112 39 Z',
        line: 'M347 103 L415 84 L438 84',
        x: 440,
        y: 62,
    },
    {
        index: 2,
        path: 'M94 43 Q108 37 120 43 V102 Q108 108 94 102 Z',
        line: 'M298 115 L362 36 L438 36',
        x: 440,
        y: 13,
    },
    {
        index: 0,
        path: 'M4 195 H14 V252 H4 Z',
        line: 'M200 262 L170 270 L146 270',
        x: 18,
        y: 248,
    },
    {
        index: 3,
        path: 'M4 130 H14 V188 H4 Z',
        line: 'M200 200 L170 183 L146 183',
        x: 18,
        y: 161,
    },
    {
        index: 6,
        path: 'M101 132 Q108 126 115 132 V164 Q108 171 101 164 Z',
        line: 'M298 190 L370 218 L438 218',
        x: 440,
        y: 196,
    },
] as const;
/**
 * 同一方案的矩阵顺序可能改变；读取默认功能后再把物理热区绑定到真实索引。
 * 无法识别的默认功能不画猜测热区，改键页仍会在额外按键列表显示它。
 */
export function resolveButtonLayout(configuration: MouseConfiguration): MouseButtonPresentation[] {
    const buttons: Record<number, number> = { 0: 8, 1: 1, 2: 4, 3: 16, 4: 2 };
    return buttonLayout.flatMap((template) => {
        const index = configuration.defaultKeys.findIndex((key) => template.index === 6
            ? key.kind === 'dpi' && key.direction === 'cycle'
            : key.kind === 'mouse' && key.button === buttons[template.index]);
        return index < 0 ? [] : [{ ...template, index }];
    });
}
