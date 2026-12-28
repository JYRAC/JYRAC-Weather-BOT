'use strict';

import { BaseFormatter } from '../../formatters/baseFormatter.js';
import { VpwwFieldBuilder } from './vpwwFieldBuilder.js';

export class VpwwResolvedFieldBuilder {
    static build(resolvedItems, previousActiveWarnings) {
        const resolvedByArea = new Map();
        for (const warning of resolvedItems) {
            const areaKey = warning.areaCode || warning.areaName;
            const items = resolvedByArea.get(areaKey) || [];
            items.push(warning);
            resolvedByArea.set(areaKey, items);
        }

        const areasByKind = new Map();
        for (const [areaKey, items] of resolvedByArea) {
            const namedItems = items.filter(warning => warning.warningName);
            let warningNames = [...new Set(namedItems.map(warning => warning.warningName))];

            for (const unnamedItem of items.filter(warning => !warning.warningName)) {
                const areaNames = new Set(items.map(warning => warning.areaName).filter(Boolean));
                const candidates = previousActiveWarnings
                    .filter(warning => (warning.areaCode || warning.areaName) === areaKey || areaNames.has(warning.areaName))
                    .map(warning => warning.warningName)
                    .filter(Boolean);
                const sourceCode = unnamedItem.sourceCode || '';
                const matchesSource = candidates.filter(name => {
                    if (sourceCode.includes('VPWW58')) return /暴風|強風|風雪/.test(name);
                    if (sourceCode.includes('VPWW59')) return /波浪/.test(name);
                    if (sourceCode.includes('VPWW60')) return /大雪|着雪|風雪/.test(name);
                    if (sourceCode.includes('VPWW61')) return /雷|着雪|霧|乾燥|低温|なだれ|融雪/.test(name);
                    return true;
                });
                warningNames.push(...matchesSource);
            }

            warningNames = [...new Set(warningNames)];
            const areaName = items.find(warning => warning.areaName)?.areaName;
            for (const warningName of warningNames) {
                const areas = areasByKind.get(warningName) || new Map();
                if (areaName) areas.set(areaKey, areaName);
                areasByKind.set(warningName, areas);
            }
        }

        return [...areasByKind.entries()].map(([warningName, areaMap]) => ({
            name: BaseFormatter.truncateText(warningName ? `[解除] ${warningName}` : '[解除]', 256),
            value: VpwwFieldBuilder.formatAreaList([...areaMap.values()], 1000),
            inline: false
        }));
    }
}
