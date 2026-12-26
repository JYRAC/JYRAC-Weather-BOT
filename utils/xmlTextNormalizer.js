'use strict';

export function normalizeVpwwXmlText(xmlText = '') {
    return String(xmlText).replaceAll(
        /(?<!一部の)注意報を解除します。/g,
        '一部の注意報を解除します。'
    );
}
