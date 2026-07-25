const {
    joinVoiceChannel,
    createAudioPlayer,
    createAudioResource,
    AudioPlayerStatus,
    VoiceConnectionStatus,
    entersState,
    StreamType,
    NoSubscriberBehavior
} = require('@discordjs/voice');
const axios = require('axios');

const { getQueue, setQueue, delQueue } = require('./queue');
const { createEmbed } = require('../utils/embedBuilder');
const logger = require('../utils/logger');

const API_URL = process.env.API_URL;

function formatTime(sec) {
    if (!sec || isNaN(sec)) return 'LIVE';
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = Math.floor(sec % 60);
    return h > 0? `${h}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}` : `${m}:${s.toString().padStart(2, '0')}`;
}

async function createQueue(message, voiceChannel) {
    const guildId = message.guild.id;

    if (getQueue(guildId)) {
        logger.info(`[Queue ${guildId}] Existing queue found. Destroying old connection.`);
        delQueue(guildId);
    }

    const connection = joinVoiceChannel({
        channelId: voiceChannel.id,
        guildId,
        adapterCreator: message.guild.voiceAdapterCreator,
        selfDeaf: true
    });

    try {
        await entersState(connection, VoiceConnectionStatus.Ready, 20_000);
        logger.info(`[Queue ${guildId}] Connected to voice channel: ${voiceChannel.name}`);
    } catch (error) {
        connection.destroy();
        logger.error(`[Queue ${guildId}] Failed to connect: ${error.message}`);
        throw new Error('Failed to connect to voice channel within 20 seconds');
    }

    const player = createAudioPlayer({
        behaviors: { noSubscriber: NoSubscriberBehavior.Pause }
    });
    connection.subscribe(player);

    const queue = {
        connection,
        player,
        songs: [],
        originalQueue: [],
        textChannel: message.channel,
        timeout: null,
        loopMode: 'off',
        volume: 1.0,
        playing: false
    };

    setQueue(guildId, queue);

    const resetTimeout = () => {
        if (queue.timeout) clearTimeout(queue.timeout);
        queue.timeout = setTimeout(() => {
            queue.textChannel.send({
                embeds: [createEmbed({ description: 'Leaving voice channel due to inactivity' })]
            }).catch(() => {});
            logger.info(`[Queue ${guildId}] Auto left due to inactivity`);
            delQueue(guildId);
        }, 5 * 60 * 1000);
    };
    resetTimeout();

    player.on(AudioPlayerStatus.Idle, () => {
        const q = getQueue(guildId);
        if (!q) return;
        q.playing = false;

        logger.info(`[Queue ${guildId}] Track finished. LoopMode: ${q.loopMode}`);

        if (q.loopMode === 'track') {
            playNext(guildId, false);
        } else {
            const finished = q.songs.shift();
            if (q.loopMode === 'queue' && finished) q.songs.push(finished);
            playNext(guildId, true);
        }

        if (q.songs.length === 0) resetTimeout();
    });

    player.on('error', error => {
        logger.error(`[Queue ${guildId}] Player Error: ${error.message}`);
        const q = getQueue(guildId);
        if (!q) return;

        q.textChannel.send({
            embeds: [createEmbed({
                title: 'Playback Error',
                description: `Failed to play track. Skipping.\n\`\`${error.message}\`\``,
                color: 0xED4245
            })]
        }).catch(() => {});

        if (q.loopMode!== 'track') q.songs.shift();
        playNext(guildId, true);
    });

    player.on(AudioPlayerStatus.Playing, () => {
        const q = getQueue(guildId);
        if (q && q.timeout) { clearTimeout(q.timeout); q.timeout = null; }
        if (q) q.playing = true;
    });

    connection.on(VoiceConnectionStatus.Disconnected, async () => {
        logger.info(`[Queue ${guildId}] Disconnected from voice channel`);
        try {
            await Promise.race([
                entersState(connection, VoiceConnectionStatus.Signalling, 5_000),
                entersState(connection, VoiceConnectionStatus.Connecting, 5_000),
            ]);
        } catch {
            logger.error(`[Queue ${guildId}] Failed to reconnect. Deleting queue.`);
            delQueue(guildId);
        }
    });

    return queue;
}

async function playNext(guildId, isNewTrack = true) {
    const queue = getQueue(guildId);
    if (!queue) return;

    if (queue.songs.length === 0) {
        if (queue.loopMode === 'queue' && queue.originalQueue.length > 0) {
            queue.songs = [...queue.originalQueue];
            logger.info(`[Queue ${guildId}] Queue looped`);
        } else {
            const resetTimeout = () => {
                if (queue.timeout) clearTimeout(queue.timeout);
                queue.timeout = setTimeout(() => delQueue(guildId), 5 * 60 * 1000);
            };
            resetTimeout();
            return;
        }
    }

    clearTimeout(queue.timeout);
    const song = queue.songs[0];
    if (!song) return;

    const streamUrl = `${API_URL}/stream?q=${encodeURIComponent(song.query)}`;
    const resource = createAudioResource(streamUrl, { inputType: StreamType.Arbitrary, inlineVolume: true });
    if (resource.volume) resource.volume.setVolume(queue.volume);

    queue.player.play(resource);
    logger.info(`[Queue ${guildId}] Now playing: ${song.title}`);

    if (isNewTrack) {
        const loopTag = queue.loopMode === 'track'? ' [Track Loop]' : queue.loopMode === 'queue'? ' [Queue Loop]' : '';
        const embed = createEmbed({
            title: `Now Playing${loopTag}`,
            description: `**[${song.title}](${song.webpage})**`,
            fields: [
                { name: "Duration", value: `\`${formatTime(song.duration)}\``, inline: true },
                { name: "Requested by", value: `<@${song.requestedBy}>`, inline: true }
            ],
            thumbnail: song.thumbnail
        });
        queue.textChannel.send({ embeds: [embed] }).catch(err => logger.error(err));
    }
}

async function play(message, query) {
    const voiceChannel = message.member?.voice?.channel;
    if (!voiceChannel) {
        return message.reply({ embeds: [createEmbed({ title: 'Voice Channel Required', description: 'You need to join a voice channel first.', color: 0xED4245 })] });
    }

    if (!query) {
        return message.reply({ embeds: [createEmbed({ title: 'Missing Query', description: 'Usage: `b!play <song name or url>`', color: 0xED4245 })] });
    }

    const msg = await message.reply({ embeds: [createEmbed({ title: 'Searching', description: `Searching for \`${query}\`...`, color: 0x5865F2 })] });
    logger.info(`[Search] ${message.author.tag}: ${query}`);

    try {
        const { data } = await axios.get(`${API_URL}/search?q=${encodeURIComponent(query)}&source=youtube`, { timeout: 15_000 });

        if (data.error) {
            return msg.edit({ embeds: [createEmbed({ title: 'Search Failed', description: data.error, color: 0xED4245 })] });
        }
        if (!data.web_url) {
            return msg.edit({ embeds: [createEmbed({ title: 'Not Found', description: 'Track not found.', color: 0xED4245 })] });
        }

        const song = {
            query,
            title: data.title,
            duration: data.duration,
            thumbnail: data.thumbnail,
            webpage: data.web_url,
            requestedBy: message.author.id
        };

        let queue = getQueue(message.guild.id);
        if (!queue) {
            queue = await createQueue(message, voiceChannel);
        }

        queue.songs.push(song);
        queue.originalQueue.push(song);

        if (queue.player.state.status!== AudioPlayerStatus.Playing) {
            await msg.edit({ embeds: [createEmbed({ title: 'Playback Starting', description: `Found **[${song.title}](${song.webpage})**. Starting playback...`, color: 0x57F287 })] });
            playNext(message.guild.id, true);
        } else {
            await msg.edit({ embeds: [createEmbed({
                title: 'Added to Queue',
                description: `**[${song.title}](${song.webpage})**`,
                color: 0x57F287,
                fields: [
                    { name: "Position", value: `\`#${queue.songs.length}\``, inline: true },
                    { name: "Duration", value: `\`${formatTime(song.duration)}\``, inline: true }
                ],
                thumbnail: song.thumbnail
            })] });
        }
    } catch (err) {
        logger.error(`[Play Error] ${err.message}`);
        await msg.edit({ embeds: [createEmbed({ title: 'Error', description: `Could not play track: \`${err.message}\``, color: 0xED4245 })] });
    }
}

async function join(message) {
    const voiceChannel = message.member?.voice?.channel;
    if (!voiceChannel) {
        return message.reply({ embeds: [createEmbed({ title: 'Voice Channel Required', description: 'You need to join a voice channel first.', color: 0xED4245 })] });
    }

    if (getQueue(message.guild.id)) {
        return message.reply({ embeds: [createEmbed({ title: 'Already Connected', description: 'I am already in a voice channel.', color: 0xED4245 })] });
    }

    try {
        await createQueue(message, voiceChannel);
        logger.info(`[Queue ${message.guild.id}] Joined voice channel: ${voiceChannel.name}`);
        return message.reply({ embeds: [createEmbed({ title: 'Voice Channel Joined', description: `Joined **${voiceChannel.name}**`, color: 0x57F287 })] });
    } catch (err) {
        logger.error(`[Join Error] ${err.message}`);
        return message.reply({ embeds: [createEmbed({ title: 'Connection Error', description: `Failed to join voice channel: ${err.message}`, color: 0xED4245 })] });
    }
}

async function leave(message) {
    const queue = getQueue(message.guild.id);
    if (!queue) {
        return message.reply({ embeds: [createEmbed({ title: 'Not Connected', description: 'I am not in a voice channel.', color: 0xED4245 })] });
    }

    delQueue(message.guild.id);
    logger.info(`[Queue ${message.guild.id}] Left voice channel by request of ${message.author.tag}`);
    return message.reply({ embeds: [createEmbed({ title: 'Disconnected', description: 'Left the voice channel and cleared the queue.', color: 0x57F287 })] });
}

async function skip(message) {
    const queue = getQueue(message.guild.id);
    if (!queue || queue.songs.length === 0) {
        return message.reply({ embeds: [createEmbed({ title: 'Empty Queue', description: 'There is no track playing to skip.', color: 0xED4245 })] });
    }

    if (queue.loopMode === 'track') {
        queue.loopMode = 'off';
    }

    queue.player.stop();
    logger.info(`[Queue ${message.guild.id}] Track skipped by ${message.author.tag}`);
    return message.reply({ embeds: [createEmbed({ title: 'Track Skipped', description: 'Skipped the current track.', color: 0x57F287 })] });
}

async function stop(message) {
    const queue = getQueue(message.guild.id);
    if (!queue) {
        return message.reply({ embeds: [createEmbed({ title: 'Playback Idle', description: 'There is no active music playback to stop.', color: 0xED4245 })] });
    }

    queue.songs = [];
    queue.player.stop();
    logger.info(`[Queue ${message.guild.id}] Playback stopped by ${message.author.tag}`);
    return message.reply({ embeds: [createEmbed({ title: 'Playback Stopped', description: 'Stopped playback and cleared the queue.', color: 0x57F287 })] });
}

async function pause(message) {
    const queue = getQueue(message.guild.id);
    if (!queue) {
        return message.reply({ embeds: [createEmbed({ title: 'Playback Idle', description: 'There is no music playing right now.', color: 0xED4245 })] });
    }

    if (queue.player.state.status === AudioPlayerStatus.Paused) {
        return message.reply({ embeds: [createEmbed({ title: 'Already Paused', description: 'Playback is already paused.', color: 0xED4245 })] });
    }

    queue.player.pause();
    logger.info(`[Queue ${message.guild.id}] Playback paused by ${message.author.tag}`);
    return message.reply({ embeds: [createEmbed({ title: 'Playback Paused', description: 'Paused playback.', color: 0x57F287 })] });
}

async function resume(message) {
    const queue = getQueue(message.guild.id);
    if (!queue) {
        return message.reply({ embeds: [createEmbed({ title: 'No Active Session', description: 'There is no active music session.', color: 0xED4245 })] });
    }

    if (queue.player.state.status!== AudioPlayerStatus.Paused) {
        return message.reply({ embeds: [createEmbed({ title: 'Not Paused', description: 'Playback is not paused.', color: 0xED4245 })] });
    }

    queue.player.unpause();
    logger.info(`[Queue ${message.guild.id}] Playback resumed by ${message.author.tag}`);
    return message.reply({ embeds: [createEmbed({ title: 'Playback Resumed', description: 'Resumed playback.', color: 0x57F287 })] });
}

async function showQueue(message) {
    const queue = getQueue(message.guild.id);
    if (!queue || queue.songs.length === 0) {
        return message.reply({ embeds: [createEmbed({ title: 'Current Queue', description: 'The queue is currently empty.', color: 0x5865F2 })] });
    }

    const currentTrack = queue.songs[0];
    const upcoming = queue.songs.slice(1, 11);

    let description = `**Now Playing:** [${currentTrack.title}](${currentTrack.webpage}) | \`${formatTime(currentTrack.duration)}\`\n\n**Up Next:**\n`;

    if (upcoming.length === 0) {
        description += "No tracks upcoming in queue.";
    } else {
        description += upcoming
           .map((song, i) => `\`${i + 1}.\` [${song.title}](${song.webpage}) | \`${formatTime(song.duration)}\``)
           .join('\n');
    }

    if (queue.songs.length > 11) {
        description += `\n\n...and ${queue.songs.length - 11} more track(s).`;
    }

    return message.reply({ embeds: [createEmbed({ title: 'Current Queue', description, color: 0x5865F2 })] });
}

async function remove(message, indexArg) {
    const queue = getQueue(message.guild.id);
    if (!queue || queue.songs.length <= 1) {
        return message.reply({ embeds: [createEmbed({ title: 'Queue Error', description: 'There are no upcoming tracks in the queue to remove.', color: 0xED4245 })] });
    }

    const index = parseInt(indexArg, 10);
    if (isNaN(index) || index < 1 || index >= queue.songs.length) {
        return message.reply({ embeds: [createEmbed({ title: 'Invalid Index', description: `Please specify a valid track number between 1 and ${queue.songs.length - 1}.`, color: 0xED4245 })] });
    }

    const removed = queue.songs.splice(index, 1)[0];
    logger.info(`[Queue ${message.guild.id}] Track removed: ${removed.title}`);
    return message.reply({ embeds: [createEmbed({ title: 'Track Removed', description: `Removed **[${removed.title}](${removed.webpage})** from the queue.`, color: 0x57F287 })] });
}

async function insert(message, query) {
    const voiceChannel = message.member?.voice?.channel;
    if (!voiceChannel) {
        return message.reply({ embeds: [createEmbed({ title: 'Voice Channel Required', description: 'You need to join a voice channel first.', color: 0xED4245 })] });
    }

    if (!query) {
        return message.reply({ embeds: [createEmbed({ title: 'Missing Query', description: 'Usage: `b!insert <song name or url>`', color: 0xED4245 })] });
    }

    const msg = await message.reply({ embeds: [createEmbed({ title: 'Searching', description: `Searching for \`${query}\`...`, color: 0x5865F2 })] });
    logger.info(`[Insert] ${message.author.tag}: ${query}`);

    try {
        const { data } = await axios.get(`${API_URL}/search?q=${encodeURIComponent(query)}&source=youtube`, { timeout: 15_000 });

        if (data.error) {
            return msg.edit({ embeds: [createEmbed({ title: 'Search Failed', description: data.error, color: 0xED4245 })] });
        }
        if (!data.web_url) {
            return msg.edit({ embeds: [createEmbed({ title: 'Not Found', description: 'Track not found.', color: 0xED4245 })] });
        }

        const song = {
            query,
            title: data.title,
            duration: data.duration,
            thumbnail: data.thumbnail,
            webpage: data.web_url,
            requestedBy: message.author.id
        };

        let queue = getQueue(message.guild.id);
        if (!queue) {
            queue = await createQueue(message, voiceChannel);
            queue.songs.push(song);
            queue.originalQueue.push(song);
            await msg.edit({ embeds: [createEmbed({ title: 'Playback Starting', description: 'Track found. Starting playback.', color: 0x57F287 })] });
            playNext(message.guild.id, true);
        } else {
            queue.songs.splice(1, 0, song);
            queue.originalQueue.push(song);

            await msg.edit({ embeds: [createEmbed({
                title: 'Inserted as Next Track',
                description: `**[${song.title}](${song.webpage})**`,
                color: 0x57F287,
                fields: [
                    { name: "Position", value: "`#1 Next`", inline: true },
                    { name: "Duration", value: `\`${formatTime(song.duration)}\``, inline: true }
                ],
                thumbnail: song.thumbnail
            })] });
        }
    } catch (err) {
        logger.error(`[Insert Error] ${err.message}`);
        await msg.edit({ embeds: [createEmbed({ title: 'Error', description: `Could not insert track: \`${err.message}\``, color: 0xED4245 })] });
    }
}

async function playnow(message, query) {
    const voiceChannel = message.member?.voice?.channel;
    if (!voiceChannel) {
        return message.reply({ embeds: [createEmbed({ title: 'Voice Channel Required', description: 'You need to join a voice channel first.', color: 0xED4245 })] });
    }

    if (!query) {
        return message.reply({ embeds: [createEmbed({ title: 'Missing Query', description: 'Usage: `b!playnow <song name or url>`', color: 0xED4245 })] });
    }

    const msg = await message.reply({ embeds: [createEmbed({ title: 'Searching', description: `Searching for \`${query}\`...`, color: 0x5865F2 })] });
    logger.info(`[PlayNow] ${message.author.tag}: ${query}`);

    try {
        const { data } = await axios.get(`${API_URL}/search?q=${encodeURIComponent(query)}&source=youtube`, { timeout: 15_000 });

        if (data.error) {
            return msg.edit({ embeds: [createEmbed({ title: 'Search Failed', description: data.error, color: 0xED4245 })] });
        }
        if (!data.web_url) {
            return msg.edit({ embeds: [createEmbed({ title: 'Not Found', description: 'Track not found.', color: 0xED4245 })] });
        }

        const song = {
            query,
            title: data.title,
            duration: data.duration,
            thumbnail: data.thumbnail,
            webpage: data.web_url,
            requestedBy: message.author.id
        };

        let queue = getQueue(message.guild.id);
        if (!queue) {
            queue = await createQueue(message, voiceChannel);
            queue.songs.push(song);
            queue.originalQueue.push(song);
            await msg.edit({ embeds: [createEmbed({ title: 'Playback Starting', description: 'Track found. Starting playback.', color: 0x57F287 })] });
            playNext(message.guild.id, true);
        } else {
            queue.songs.unshift(song);
            queue.originalQueue.push(song);

            if (queue.loopMode === 'track') {
                queue.loopMode = 'off';
            }

            await msg.edit({ embeds: [createEmbed({ title: 'Force Playing', description: `Interrupting current track to play **[${song.title}](${song.webpage})**...`, color: 0x57F287 })] });
            logger.info(`[Queue ${message.guild.id}] Force playing: ${song.title}`);
            queue.player.stop();
        }
    } catch (err) {
        logger.error(`[PlayNow Error] ${err.message}`);
        await msg.edit({ embeds: [createEmbed({ title: 'Error', description: `Could not play track: \`${err.message}\``, color: 0xED4245 })] });
    }
}

module.exports = { play, playNext, join, leave, skip, stop, pause, resume, showQueue, remove, insert, playnow };
