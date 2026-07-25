const fs = require('node:fs/promises');
const path = require('node:path');
const logger = require('../utils/logger');

async function loadEvents(dir, client) {
        const files = await fs.readdir(dir, { withFileTypes: true });

        for (const file of files) {
                const filePath = path.join(dir, file.name);

                if (file.isDirectory()) {
                        await loadEvents(filePath, client); // masuk subfolder
                } else if (file.isFile() && file.name.endsWith('.js')) {
                        try {
                                delete require.cache[require.resolve(filePath)];
                                const event = require(filePath);

                                if (event.name && event.execute) {
                                        const handler = (...args) => event.execute(...args, client);
                                        if (event.once) {
                                                client.once(event.name, handler);
                                        } else {
                                                client.on(event.name, handler);
                                        }
                                        logger.ok(`[EVENT] ${file.name} loaded`);
                                } else {
                                        logger.warn(`[EVENT] ${file.name} is missing "name" or "execute" property.`);
                                }
                        } catch (err) {
                                logger.error(`[EVENT] something went wrong with ${file.name}`, err);
                        }
                }
        }
}

module.exports = async (client) => {
        const eventPath = path.join(__dirname, '..', 'events');
        await loadEvents(eventPath, client);
};
