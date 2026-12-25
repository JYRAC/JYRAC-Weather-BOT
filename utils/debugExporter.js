'use strict';

import fs from 'fs';

export function exportBatchDebugLog(batchList) {
    if (process.env.DEBUG_EXPORT !== 'true' || !batchList?.length) return;

    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    let log = `# JMA Batch Export (${new Date().toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' })})\n\n`;

    for (const item of batchList) {
        const names = [...new Set(item.warningItems.map(w => w.warningName))];
        log += `## 【${item.prefName}】${names.join('・') || item.title}\n`;
        log += `- ランク: ${item.maxRank}\n- 日時: ${item.reportDateTime}\n- ヘッドライン: ${item.headline}\n`;
    }

    const filePath = `./jma_output_${timestamp}.txt`;
    fs.writeFileSync(filePath, log, 'utf-8');
    console.log(`[DEBUG EXPORT] Saved to ${filePath}`);
}