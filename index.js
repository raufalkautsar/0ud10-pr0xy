require('dotenv').config();
const { Client, GatewayIntentBits, Collection } = require('discord.js');
const logger = require('./src/utils/logger');

const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent,
        GatewayIntentBits.GuildVoiceStates
    ]
});

client.commands = new Collection();
client.aliases = new Collection();
client.events = new Collection();

async function main() {
    try {
	logger.info('App Initializing...');
        await require('./src/handlers/commands')(client);
        await require('./src/handlers/events')(client);
	logger.ok('App Initializing Complete');

        await client.login(process.env.TOKEN_BOT);

    } catch (err) {
	logger.error('something went wrong', err);
        process.exit(1);
    }
};

main();
