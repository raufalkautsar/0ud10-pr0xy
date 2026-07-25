const logger = require('../../utils/logger');
const { createEmbed } = require('../../utils/embedBuilder');

const prefix = process.env.PREFIX;

module.exports = {
	name: 'messageCreate',
	once: false,
	async execute(message, client) {
		if (message.author.bot) return;
		if (!message.guild) return;
		if (!message.content.startsWith(prefix)) return;

		const args = message.content.slice(prefix.length).trim().split(/ +/);
		const commandName = args.shift().toLowerCase();
		const command = client.commands.get(commandName) || client.aliases.get(commandName);

		if (!command) return;

		try {
			await command.execute(message, args, client);

		} catch (err) {
			logger.error(err);
			const embed = createEmbed({
				title: 'ERROR',
				desc: 'something went wrong while executing this command.',
				color: 0xFF0000
			});

			return message.reply({ embeds: [embed] });
		}
	}
}
