'use strict';

import { EmbedBuilder } from 'discord.js';

export class BaseFormatter {
    static formatDateSuffix(reportDateTime) {
        if (!reportDateTime) return '';
        const date = new Date(reportDateTime);
        if (Number.isNaN(date.getTime())) return '';
        const jst = new Date(date.toLocaleString('en-US', { timeZone: 'Asia/Tokyo' }));
        const month = jst.getMonth() + 1;
        const day = jst.getDate();
        const hours = String(jst.getHours()).padStart(2, '0');
        const minutes = String(jst.getMinutes()).padStart(2, '0');
        return ` (${month}/${day} ${hours}:${minutes}発表)`;
    }

    static truncateText(text, maxLength = 1000) {
        if (!text || text.length <= maxLength) return text;
        return `${text.slice(0, maxLength - 10)}…他`;
    }

    static buildBaseEmbed({ title, description, color, url, reportDateTime, fields = [] }) {
        const embed = new EmbedBuilder()
            .setTitle(title)
            .setDescription(description || '最新の情報に留意してください。')
            .setColor(color);

        if (fields.length > 0) embed.addFields(fields);
        if (url) embed.setURL(url);

        const parsedDate = reportDateTime ? new Date(reportDateTime) : null;
        if (parsedDate && !Number.isNaN(parsedDate.getTime())) {
            embed.setTimestamp(parsedDate);
        }
        return embed;
    }
}