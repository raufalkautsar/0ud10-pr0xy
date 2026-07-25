const fs = require('node:fs/promises');
const path = require('node:path');
const logger = require('../utils/logger.js');

async function loadCommands(dir, client) {
        const files = await fs.readdir(dir, { withFileTypes: true });

        for (const file of files) {
                const filePath = path.join(dir, file.name);

                if (file.isDirectory()) {
                        await loadCommands(filePath, client);
                } else if (file.isFile() && file.name.endsWith('.js')) {
                        try {
                                delete require.cache[require.resolve(filePath)];
                                const command = require(filePath);

                                if (command.name && command.execute) {
                                        if (command.aliases) {
                                                command.aliases.forEach(alias => client.aliases.set(alias, command));
                                        }
                                        client.commands.set(command.name, command);
                                        logger.info(`${file.name} loaded successful`);
                                } else {
                                        logger.warn(`${file.name} is missing "name" or "execute" property`);
                                }
                        } catch (err) {
                                logger.error(`[COMMAND] error di ${file.name}`, err);
                        }
                }
        }
}

module.exports = async (client) => {
        const commandPath = path.join(__dirname, '..', 'commands');
        await loadCommands(commandPath, client);
};
