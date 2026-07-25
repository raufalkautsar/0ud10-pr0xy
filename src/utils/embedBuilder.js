const { EmbedBuilder } = require('discord.js');

const default_color = 0x5865F2;

/**
 * Builder cepat untuk Embed
 * @param {Object} options
 * @param {string} [options.title]
 * @param {number} [options.color=DEFAULT_COLOR]
 * @param {string} [options.desc]
 * @param {string} [options.url]
 * @param {Object} [options.author] { name, iconURL, url }
 * @param {string} [options.thumbnail]
 * @param {string} [options.image]
 * @param {Array<{name:string,value:string,inline?:boolean}>} [options.fields]
 * @param {Date|number} [options.timestamp=new Date()]
 * @param {Object} [options.footer]
 * @returns {EmbedBuilder}
 */

function createEmbed({
	title,
	color = default_color,
	desc,
	url,
	author,
	thumbnail,
	image,
	fields = [],
	timestamp = new Date(),
	footer
} = {}) {
	const embed = new EmbedBuilder()
		.setColor(color)
		.setTimestamp(timestamp);

	if (title) embed.setTitle(title);
	if (desc) embed.setDescription(desc);
	if (url) embed.setURL(url);
	if (author) embed.setAuthor(author);
	if (thumbnail) embed.setThumbnail(thumbnail);
	if (image) embed.setImage(image);
	if (fields.length) embed.addFields(fields);
	if (footer) embed.setFooter(footer);

	return embed;
}

module.exports = { createEmbed };
