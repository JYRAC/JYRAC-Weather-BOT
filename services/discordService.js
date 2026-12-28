'use strict';

export class DiscordService {
    constructor(client, chunkSize = 5) {
        this.client = client;
        this.chunkSize = Math.min(Math.max(1, Number(chunkSize) || 5), 10);
    }

    async sendMessage(channelId, content) {
        if (!channelId || !content) return;
        try {
            const channel = await this.client.channels.fetch(channelId);
            if (!channel) return;
            await channel.send({ content });
        } catch (err) {
            console.error(`[Discord Send Error] Channel ID (${channelId}):`, err.message);
        }
    }

    async sendEmbeds(channelId, embeds, contentText = undefined) {
        if (!channelId || !embeds || embeds.length === 0) {
            return { status: 'FAILED', messagesSent: 0, messageCount: 0, error: '送信先またはEmbedがありません。' };
        }
        let messagesSent = 0;
        const messageCount = Math.ceil(embeds.length / this.chunkSize);
        try {
            const channel = await this.client.channels.fetch(channelId);
            if (!channel) {
                return { status: 'FAILED', messagesSent, messageCount, error: '送信先チャンネルが見つかりません。' };
            }

            for (let i = 0; i < embeds.length; i += this.chunkSize) {
                const payload = { embeds: embeds.slice(i, i + this.chunkSize) };
                if (i === 0 && contentText) payload.content = contentText;
                await channel.send(payload);
                messagesSent += 1;
            }
            return { status: 'SENT', messagesSent, messageCount, error: '' };
        } catch (err) {
            console.error(`[Discord Send Error] Channel ID (${channelId}):`, err.message);
            return {
                status: 'FAILED',
                messagesSent,
                messageCount,
                error: String(err.message || 'Discordへの送信に失敗しました。').slice(0, 500)
            };
        }
    }

}