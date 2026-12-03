const http = require('http');
const { Client } = require('discord.js-selfbot-v13');

const TOKEN = process.env.DISCORD_TOKEN;
const GUILD_ID = '1491320665100390500';
const CHANNEL_ID = '1491320666354483338';
const PRIORITY_USER_ID = '1464394496518131814';
const PORT = process.env.PORT || 3000;

http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/plain' });
  res.end('OK');
}).listen(PORT);

const client = new Client({ checkUpdate: false });

let voiceConn = null;
let watchingUserId = null;
let watchTimer = null;
let isHostingStream = false;

function getGuildShard() {
  const guild = client.guilds.cache.get(GUILD_ID);
  return (guild && guild.shard) || client.ws.shards.first();
}

function sendGateway(op, d) {
  const shard = getGuildShard();
  const payload = { op, d };
  if (shard && typeof shard.send === 'function') {
    shard.send(payload);
  } else if (typeof client.ws.broadcast === 'function') {
    client.ws.broadcast(payload);
  }
}

function startGoLive() {
  if (isHostingStream) return;
  try {
    if (voiceConn && typeof voiceConn.setSelfStream === 'function') {
      voiceConn.setSelfStream(true);
    } else {
      sendGateway(18, {
        type: 'guild',
        guild_id: GUILD_ID,
        channel_id: CHANNEL_ID,
        preferred_region: null,
      });
    }
    isHostingStream = true;
  } catch (_) {}
}

function stopGoLive() {
  if (!isHostingStream) return;
  try {
    if (voiceConn && typeof voiceConn.setSelfStream === 'function') {
      voiceConn.setSelfStream(false);
    } else {
      sendGateway(19, {
        stream_key: `guild:${GUILD_ID}:${CHANNEL_ID}:${client.user.id}`,
      });
    }
  } catch (_) {}
  isHostingStream = false;
}

async function joinVoice(retry = true) {
  try {
    const guild = await client.guilds.fetch(GUILD_ID);
    const channel = await guild.channels.fetch(CHANNEL_ID);
    if (!channel || !channel.isVoice()) return;

    voiceConn = await client.voice.joinChannel(channel, {
      selfMute: true,
      selfDeaf: false,
      selfVideo: false,
    });

    startGoLive();
    setTimeout(() => checkStreams(channel), 1200);
  } catch (err) {
    console.error('Join voice error:', err.message);
    if (retry) {
      setTimeout(() => joinVoice(false), 3000);
    }
  }
}

function startWatching(userId) {
  clearTimeout(watchTimer);
  if (watchingUserId && watchingUserId !== userId) {
    sendGateway(19, {
      stream_key: `guild:${GUILD_ID}:${CHANNEL_ID}:${watchingUserId}`,
    });
  }
  watchingUserId = userId;
  sendGateway(20, {
    stream_key: `guild:${GUILD_ID}:${CHANNEL_ID}:${userId}`,
  });
  watchTimer = setTimeout(() => {
    if (watchingUserId === userId) {
      sendGateway(20, {
        stream_key: `guild:${GUILD_ID}:${CHANNEL_ID}:${userId}`,
      });
    }
  }, 1000);
}

function stopWatching() {
  clearTimeout(watchTimer);
  if (watchingUserId) {
    sendGateway(19, {
      stream_key: `guild:${GUILD_ID}:${CHANNEL_ID}:${watchingUserId}`,
    });
    watchingUserId = null;
  }
}

async function checkStreams(channel) {
  try {
    const guild = channel?.guild || (await client.guilds.fetch(GUILD_ID));
    const voiceChannel = channel || (await guild.channels.fetch(CHANNEL_ID));
    if (!voiceChannel || !voiceChannel.members) return;

    const streamers = voiceChannel.members.filter(
      (m) => m.id !== client.user.id && m.voice && m.voice.streaming
    );

    if (streamers.size === 0) {
      stopWatching();
      return;
    }

    const target = streamers.get(PRIORITY_USER_ID) || streamers.first();
    if (!target) return;

    if (watchingUserId !== target.id) {
      startWatching(target.id);
    }
  } catch (_) {}
}

client.on('ready', async () => {
  console.log(`Logged in as ${client.user.tag}`);
  await joinVoice();
});

client.on('voiceStateUpdate', async (oldState, newState) => {
  if (!newState?.guild || newState.guild.id !== GUILD_ID) return;

  if (newState.id === client.user.id) {
    if (newState.channelId !== CHANNEL_ID) {
      stopWatching();
      stopGoLive();
      voiceConn = null;
      setTimeout(joinVoice, 1500);
    } else {
      if (!newState.streaming) {
        isHostingStream = false;
        setTimeout(startGoLive, 800);
      }
      setTimeout(() => checkStreams(newState.channel), 1000);
    }
    return;
  }

  const affected =
    newState.channelId === CHANNEL_ID || oldState.channelId === CHANNEL_ID;
  if (!affected) return;

  if (newState.id === watchingUserId && !newState.streaming) {
    stopWatching();
  }

  setTimeout(() => checkStreams(newState.guild.channels.cache.get(CHANNEL_ID)), 400);
});

client.login(TOKEN);
