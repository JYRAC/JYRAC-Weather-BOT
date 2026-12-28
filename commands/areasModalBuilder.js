'use strict';

import {
    ActionRowBuilder,
    ModalBuilder,
    TextInputBuilder,
    TextInputStyle
} from 'discord.js';

export function buildAreasModal(draftId, currentAreas = []) {
    const modal = new ModalBuilder()
        .setCustomId(`cfg:areas_submit:${draftId}`)
        .setTitle('市区町村の指定（追記）');

    const input = new TextInputBuilder()
        .setCustomId('areas_text')
        .setLabel('市・区・町・村（読点・カンマ・改行区切り）')
        .setStyle(TextInputStyle.Paragraph)
        .setRequired(false)
        .setPlaceholder('例: 札幌市、江別市、千歳市')
        .setValue(currentAreas.slice(0, 40).join('、'));

    modal.addComponents(new ActionRowBuilder().addComponents(input));
    return modal;
}

export function parseAreasInput(rawText = '') {
    return [...new Set(
        String(rawText)
            .split(/[\n、,，]+/)
            .map(text => text.trim())
            .filter(Boolean)
    )];
}
