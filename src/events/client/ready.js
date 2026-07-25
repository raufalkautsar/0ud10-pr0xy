const { ActivityType } = require('discord.js');
const logger = require('../../utils/logger');

module.exports = {
        name: 'clientReady',
        once: true,
        async execute(client) {
                logger.info(`${client.user.tag} is online`);
                client.user.setStatus('idle');
                client.user.setActivity({
                name: 'are we still here?',
                type: ActivityType.Listening
        });
  }
};
