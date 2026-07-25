const queues = new Map();

function getQueue(guildId) {
	return queues.get(guildId);
};

function setQueue(guildId, queueData) {
	queues.set(guildId, queueData);
};

function delQueue(guildId) {
	const queue = queues.get(guildId)
	if (queue) {
		if (queue.timeout) clearTimeout(queue.timeout);
		if (queue.player) queue.player.stop(true);
		if (queue.connection) queue.connection.destroy();
	}
	queues.delete(guildId)
};

module.exports = { getQueue, setQueue, delQueue };
