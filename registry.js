'use strict';

import { VpwwHandler } from './modules/vpww/vpwwHandler.js';
import { VpwwFormatter } from './modules/vpww/vpwwFormatter.js';
import { VpwsHandler } from './modules/vpws/vpwsHandler.js';

const TYPE_MODULES = {
    VPWW: {
        codes: ['VPWW55', 'VPWW56', 'VPWW57', 'VPWW58', 'VPWW59', 'VPWW60', 'VPWW61'],
        handler: VpwwHandler,
        formatter: VpwwFormatter
    },
    VPWS: {
        codes: ['VPWS50'],
        handler: VpwsHandler,
        formatter: null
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