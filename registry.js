'use strict';

import { VpwwHandler } from './modules/vpww/vpwwHandler.js';
import { VpwwFormatter } from './modules/vpww/vpwwFormatter.js';
import { Vpbs50Handler } from './modules/vpbs50/vpbs50Handler.js';
import { Vpbs50Formatter } from './modules/vpbs50/vpbs50Formatter.js';
import { Vphw51Handler } from './modules/vphw51/vphw51Handler.js';
import { Vphw51Formatter } from './modules/vphw51/vphw51Formatter.js';
import { VxkoHandler } from './modules/vxko/vxkoHandler.js';
import { VxkoFormatter } from './modules/vxko/vxkoFormatter.js';
import { CommentaryHandler } from './modules/commentary/commentaryHandler.js';
import { CommentaryFormatter } from './modules/commentary/commentaryFormatter.js';
import { EarlyWarningHandler } from './modules/earlyWarning/earlyWarningHandler.js';
import { EarlyWarningFormatter } from './modules/earlyWarning/earlyWarningFormatter.js';
import { VptwHandler } from './modules/vptw/vptwHandler.js';
import { VptwFormatter } from './modules/vptw/vptwFormatter.js';

const TYPE_MODULES = {
    VPWW: {
        codes: ['VPWW55', 'VPWW56', 'VPWW57', 'VPWW58', 'VPWW59', 'VPWW60', 'VPWW61'],
        handler: VpwwHandler,
        formatter: VpwwFormatter
    },
    VPBS50: {
        codes: ['VPBS50'],
        handler: Vpbs50Handler,
        formatter: Vpbs50Formatter
    },
    VPHW51: {
        codes: ['VPHW51'],
        handler: Vphw51Handler,
        formatter: Vphw51Formatter
    },
    VXKO: {
        codes: Array.from({ length: 40 }, (_, index) => `VXKO${index + 50}`),
        handler: VxkoHandler,
        formatter: VxkoFormatter
    },
    COMMENTARY: {
        codes: [
            'VPZJ51',
            'VPCJ51',
            'VPFJ51',
            'VPZI50',
            'VPCI50',
            'VPFT50'
        ],
        handler: CommentaryHandler,
        formatter: CommentaryFormatter
    },
    EARLY_WARNING: {
        codes: ['VPFD60', 'VPFD61'],
        handler: EarlyWarningHandler,
        formatter: EarlyWarningFormatter
    },
    VPTW: {
        codes: Array.from({ length: 26 }, (_, index) => `VPTW${index + 60}`),
        handler: VptwHandler,
        formatter: VptwFormatter
    }
};

export function resolveModuleByUrl(xmlUrl) {
    for (const [type, mod] of Object.entries(TYPE_MODULES)) {
        if (mod.codes.some(code => xmlUrl.includes(code))) {
            return { type, ...mod };
        }
    }
    return null;
}

export function getModuleByType(type) {
    return TYPE_MODULES[type] || null;
}