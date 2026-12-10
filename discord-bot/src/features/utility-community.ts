import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  EmbedBuilder,
  PermissionFlagsBits,
  SlashCommandBuilder,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type ColorResolvable,
  type GuildMember,
  type Message,
  type OverwriteResolvable,
  type PartialGuildMember,
  type SendableChannels,
  type TextChannel,
} from 'discord.js'
import type { BotCommand, BotContext, FeatureModule } from '../types.js'

interface SnipeEntry {
  content: string
  authorTag: string
  authorAvatar: string | null
  createdAt: number
  attachmentUrl: string | null
}

interface GiveawayRow {
  message_id: string
  guild_id: string
  channel_id: string
  prize: string
  winners: number
  ends_at: number
  ended: number
  entrants: string
}

interface ReminderRow {
  id: number
  user_id: string
  channel_id: string
  text: string
  due_at: number
}

interface AfkRow {
  guild_id: string
  user_id: string
  reason: string
  since: number
}

interface GuildConfigRow {
  guild_id: string
  modlog_channel_id: string | null
  welcome_channel_id: string | null
}

interface TicketRow {
  channel_id: string
  guild_id: string
  user_id: string
  created_at: number
}

const snipeCache = new Map<string, SnipeEntry>()
let intervalStarted = false

function parseEntrants(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw)
    if (Array.isArray(parsed)) {
      return parsed.filter((item): item is string => typeof item === 'string')
    }
    return []
  } catch {
    return []
  }
}

function pickRandomWinners(entrants: string[], count: number): string[] {
  const pool = [...entrants]
  const winners: string[] = []
  const target = Math.min(Math.max(1, count), pool.length)
  for (let i = 0; i < target; i++) {
    const idx = Math.floor(Math.random() * pool.length)
    const [chosen] = pool.splice(idx, 1)
    if (chosen) winners.push(chosen)
  }
  return winners
}

function parseColor(input: string | null): ColorResolvable {
  if (!input) return 0x5865f2
  const cleaned = input.trim().replace(/^#/, '')
  if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    return Number.parseInt(cleaned, 16)
  }
  return 0x5865f2
}

function isSendable(channel: unknown): channel is SendableChannels {
  return (
    typeof channel === 'object' &&
    channel !== null &&
    'send' in channel &&
    typeof (channel as { send: unknown }).send === 'function'
  )
}

function buildGiveawayEmbed(
  prize: string,
  endsAt: number,
  winnerCount: number,
  entrantCount: number,
  ended = false,
  winners: string[] = [],
): EmbedBuilder {
  const unix = Math.floor(endsAt / 1000)
  const embed = new EmbedBuilder()
    .setTitle(ended ? `Giveaway Ended: ${prize}` : `Giveaway: ${prize}`)
    .setColor(ended ? 0x99aab5 : 0xf1c40f)
    .setTimestamp(endsAt)

  if (ended) {
    const winnerText =
      winners.length > 0 ? winners.map((id) => `<@${id}>`).join(', ') : 'No valid entrants.'
    embed.setDescription(
      `**Winners (${winnerCount}):** ${winnerText}\n**Total Entries:** ${entrantCount}\n**Ended:** <t:${unix}:R>`,
    )
  } else {
    embed.setDescription(
      `Click the button below to enter!\n\n**Ends:** <t:${unix}:R> (<t:${unix}:F>)\n**Winners:** ${winnerCount}\n**Entries:** ${entrantCount}`,
    )
  }

  return embed
}

function buildGiveawayRow(disabled = false): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId('giveaway:join')
      .setLabel(disabled ? 'Giveaway Ended' : 'Join Giveaway')
      .setEmoji('🎉')
      .setStyle(disabled ? ButtonStyle.Secondary : ButtonStyle.Success)
      .setDisabled(disabled),
  )
}

async function finishGiveaway(ctx: BotContext, row: GiveawayRow): Promise<string[]> {
  ctx.db.prepare('UPDATE giveaways SET ended = 1 WHERE message_id = ?').run(row.message_id)
  const entrants = parseEntrants(row.entrants)
  const winners = pickRandomWinners(entrants, row.winners)

  try {
    const channel = await ctx.client.channels.fetch(row.channel_id)
    if (channel && isSendable(channel)) {
      try {
        const msg = await channel.messages.fetch(row.message_id)
        await msg.edit({
          embeds: [
            buildGiveawayEmbed(
              row.prize,
              row.ends_at,
              row.winners,
              entrants.length,
              true,
              winners,
            ),
          ],
          components: [buildGiveawayRow(true)],
        })
      } catch {
        // Original message may have been deleted
      }

      if (winners.length > 0) {
        const mentions = winners.map((id) => `<@${id}>`).join(', ')
        await channel.send({
          content: `🎉 Congratulations ${mentions}! You won **${row.prize}**!`,
        })
      } else {
        await channel.send({
          content: `Giveaway for **${row.prize}** ended with no entrants.`,
        })
      }
    }
  } catch {
    // Channel may no longer be accessible
  }

  return winners
}

async function closeTicketChannel(
  interaction: ChatInputCommandInteraction | ButtonInteraction,
  ctx: BotContext,
): Promise<void> {
  if (!interaction.guild || !interaction.channel) {
    await interaction.reply({ content: 'This can only be used in a server channel.', ephemeral: true })
    return
  }

  const ticket = ctx.db
    .prepare('SELECT channel_id, guild_id, user_id, created_at FROM tickets WHERE channel_id = ?')
    .get(interaction.channel.id) as TicketRow | undefined

  if (!ticket) {
    await interaction.reply({ content: 'This channel is not an active ticket.', ephemeral: true })
    return
  }

  await interaction.reply({
    content: 'Closing ticket and exporting transcript. This channel will be deleted in 3 seconds...',
  })

  const channel = interaction.channel
  try {
    if (channel.type === ChannelType.GuildText) {
      const messages = await channel.messages.fetch({ limit: 50 })
      const ordered = [...messages.values()].reverse()
      const lines = ordered.map((m) => {
        const ts = new Date(m.createdTimestamp).toISOString()
        const body = m.content || (m.attachments.size > 0 ? '[Attachment]' : '[Embed/Empty]')
        return `[${ts}] ${m.author.tag}: ${body}`
      })
      const transcriptText =
        lines.length > 0 ? lines.join('\n') : 'No messages were recorded in this ticket.'
      const attachment = new AttachmentBuilder(Buffer.from(transcriptText, 'utf-8'), {
        name: `transcript-${channel.name}.txt`,
      })

      const config = ctx.db
        .prepare('SELECT modlog_channel_id FROM guild_config WHERE guild_id = ?')
        .get(interaction.guild.id) as Pick<GuildConfigRow, 'modlog_channel_id'> | undefined

      const logChannelId = config?.modlog_channel_id ?? ctx.env.LOG_CHANNEL_ID
      if (logChannelId) {
        try {
          const logChannel = await interaction.guild.channels.fetch(logChannelId)
          if (logChannel && isSendable(logChannel)) {
            const embed = new EmbedBuilder()
              .setTitle('Ticket Closed')
              .setColor(0xed4245)
              .addFields(
                { name: 'Channel', value: `#${channel.name}`, inline: true },
                { name: 'Opened By', value: `<@${ticket.user_id}>`, inline: true },
                { name: 'Closed By', value: `<@${interaction.user.id}>`, inline: true },
              )
              .setTimestamp()
            await logChannel.send({ embeds: [embed], files: [attachment] })
          }
        } catch {
          // Ignore log delivery failures
        }
      }
    }
  } catch {
    // Ignore transcript generation failures
  }

  ctx.db.prepare('DELETE FROM tickets WHERE channel_id = ?').run(channel.id)

  setTimeout(() => {
    channel.delete('Ticket closed').catch(() => {
      // Channel may already be deleted
    })
  }, 3000)
}

const commands: BotCommand[] = [
  // 1. Tickets
  {
    data: new SlashCommandBuilder()
      .setName('ticket-panel')
      .setDescription('Post a Support Tickets panel with an open-ticket button')
      .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
    async execute(interaction) {
      if (!interaction.guild || !interaction.channel || !isSendable(interaction.channel)) {
        await interaction.reply({ content: 'This command must be used in a server text channel.', ephemeral: true })
        return
      }

      const embed = new EmbedBuilder()
        .setTitle('Support Tickets')
        .setDescription('Need help from the staff team? Click the button below to open a private support ticket.')
        .setColor(0x5865f2)
        .setFooter({ text: interaction.guild.name })

      const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId('ticket:open')
          .setLabel('Open Ticket')
          .setEmoji('🎫')
          .setStyle(ButtonStyle.Primary),
      )

      await interaction.channel.send({ embeds: [embed], components: [row] })
      await interaction.reply({ content: 'Ticket panel posted.', ephemeral: true })
    },
  },
  {
    data: new SlashCommandBuilder()
      .setName('ticket-close')
      .setDescription('Close the current ticket channel and export a transcript'),
    async execute(interaction, ctx) {
      await closeTicketChannel(interaction, ctx)
    },
  },
  {
    data: new SlashCommandBuilder()
      .setName('ticket-add')
      .setDescription('Add a user to the current ticket channel')
      .addUserOption((opt) =>
        opt.setName('user').setDescription('The user to add to this ticket').setRequired(true),
      ),
    async execute(interaction, ctx) {
      if (!interaction.guild || !interaction.channel || interaction.channel.type !== ChannelType.GuildText) {
        await interaction.reply({ content: 'This command can only be used in a ticket text channel.', ephemeral: true })
        return
      }

      const ticket = ctx.db
        .prepare('SELECT channel_id FROM tickets WHERE channel_id = ?')
        .get(interaction.channel.id) as Pick<TicketRow, 'channel_id'> | undefined

      if (!ticket) {
        await interaction.reply({ content: 'This channel is not an active ticket.', ephemeral: true })
        return
      }

      const target = interaction.options.getUser('user', true)
      await interaction.channel.permissionOverwrites.edit(target.id, {
        ViewChannel: true,
        SendMessages: true,
        ReadMessageHistory: true,
      })

      await interaction.reply({ content: `Added ${target} to this ticket.` })
    },
  },

  // 2. Giveaways
  {
    data: new SlashCommandBuilder()
      .setName('giveaway')
      .setDescription('Manage server giveaways')
      .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
      .addSubcommand((sub) =>
        sub
          .setName('start')
          .setDescription('Start a new giveaway')
          .addStringOption((opt) =>
            opt.setName('prize').setDescription('Prize to give away').setRequired(true),
          )
          .addIntegerOption((opt) =>
            opt
              .setName('minutes')
              .setDescription('Duration in minutes')
              .setMinValue(1)
              .setMaxValue(43200)
              .setRequired(true),
          )
          .addIntegerOption((opt) =>
            opt
              .setName('winners')
              .setDescription('Number of winners (default 1)')
              .setMinValue(1)
              .setMaxValue(20)
              .setRequired(false),
          ),
      )
      .addSubcommand((sub) =>
        sub
          .setName('end')
          .setDescription('End an active giveaway early')
          .addStringOption((opt) =>
            opt.setName('message_id').setDescription('Giveaway message ID').setRequired(true),
          ),
      )
      .addSubcommand((sub) =>
        sub
          .setName('reroll')
          .setDescription('Reroll winners for an ended giveaway')
          .addStringOption((opt) =>
            opt.setName('message_id').setDescription('Giveaway message ID').setRequired(true),
          ),
      ),
    async execute(interaction, ctx) {
      if (!interaction.guild || !interaction.channel || !isSendable(interaction.channel)) {
        await interaction.reply({ content: 'This command must be used in a server text channel.', ephemeral: true })
        return
      }

      const sub = interaction.options.getSubcommand()

      if (sub === 'start') {
        const prize = interaction.options.getString('prize', true)
        const minutes = interaction.options.getInteger('minutes', true)
        const winners = interaction.options.getInteger('winners') ?? 1
        const endsAt = Date.now() + minutes * 60_000

        const msg = await interaction.channel.send({
          embeds: [buildGiveawayEmbed(prize, endsAt, winners, 0, false)],
          components: [buildGiveawayRow(false)],
        })

        ctx.db
          .prepare(
            `INSERT INTO giveaways (message_id, guild_id, channel_id, prize, winners, ends_at, ended, entrants)
             VALUES (?, ?, ?, ?, ?, ?, 0, '[]')`,
          )
          .run(msg.id, interaction.guild.id, interaction.channel.id, prize, winners, endsAt)

        await interaction.reply({ content: `Giveaway started! Message ID: \`${msg.id}\``, ephemeral: true })
        return
      }

      if (sub === 'end') {
        const messageId = interaction.options.getString('message_id', true)
        const row = ctx.db
          .prepare('SELECT * FROM giveaways WHERE message_id = ? AND guild_id = ?')
          .get(messageId, interaction.guild.id) as GiveawayRow | undefined

        if (!row) {
          await interaction.reply({ content: 'Giveaway not found.', ephemeral: true })
          return
        }
        if (row.ended === 1) {
          await interaction.reply({ content: 'That giveaway has already ended.', ephemeral: true })
          return
        }

        await finishGiveaway(ctx, row)
        await interaction.reply({ content: `Ended giveaway \`${messageId}\`.`, ephemeral: true })
        return
      }

      if (sub === 'reroll') {
        const messageId = interaction.options.getString('message_id', true)
        const row = ctx.db
          .prepare('SELECT * FROM giveaways WHERE message_id = ? AND guild_id = ?')
          .get(messageId, interaction.guild.id) as GiveawayRow | undefined

        if (!row) {
          await interaction.reply({ content: 'Giveaway not found.', ephemeral: true })
          return
        }

        const entrants = parseEntrants(row.entrants)
        if (entrants.length === 0) {
          await interaction.reply({ content: 'No entrants to reroll from.', ephemeral: true })
          return
        }

        const winners = pickRandomWinners(entrants, row.winners)
        const mentions = winners.map((id) => `<@${id}>`).join(', ')
        await interaction.reply({
          content: `🎉 Reroll for **${row.prize}**! New winner(s): ${mentions}`,
        })
      }
    },
  },

  // 3. Reminders
  {
    data: new SlashCommandBuilder()
      .setName('remind')
      .setDescription('Set a reminder in this channel')
      .addIntegerOption((opt) =>
        opt
          .setName('minutes')
          .setDescription('Minutes from now')
          .setMinValue(1)
          .setMaxValue(43200)
          .setRequired(true),
      )
      .addStringOption((opt) =>
        opt.setName('text').setDescription('What to remind you about').setRequired(true),
      ),
    async execute(interaction, ctx) {
      const minutes = interaction.options.getInteger('minutes', true)
      const text = interaction.options.getString('text', true)
      const dueAt = Date.now() + minutes * 60_000
      const unix = Math.floor(dueAt / 1000)

      ctx.db
        .prepare('INSERT INTO reminders (user_id, channel_id, text, due_at) VALUES (?, ?, ?, ?)')
        .run(interaction.user.id, interaction.channelId, text, dueAt)

      await interaction.reply({
        content: `⏰ Got it! I'll remind you <t:${unix}:R>: **${text}**`,
        ephemeral: true,
      })
    },
  },

  // 4. AFK & Snipe
  {
    data: new SlashCommandBuilder()
      .setName('afk')
      .setDescription('Set your AFK status')
      .addStringOption((opt) =>
        opt.setName('reason').setDescription('Reason for going AFK').setRequired(false),
      ),
    async execute(interaction, ctx) {
      if (!interaction.guild) {
        await interaction.reply({ content: 'This command can only be used in a server.', ephemeral: true })
        return
      }

      const reason = interaction.options.getString('reason') ?? 'AFK'
      const now = Date.now()

      ctx.db
        .prepare(
          `INSERT INTO afk (guild_id, user_id, reason, since)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(guild_id, user_id) DO UPDATE SET reason = excluded.reason, since = excluded.since`,
        )
        .run(interaction.guild.id, interaction.user.id, reason, now)

      await interaction.reply({
        content: `💤 You are now marked as AFK: **${reason}**`,
      })
    },
  },
  {
    data: new SlashCommandBuilder()
      .setName('snipe')
      .setDescription('Show the last deleted message in this channel'),
    async execute(interaction) {
      const entry = snipeCache.get(interaction.channelId)
      if (!entry) {
        await interaction.reply({ content: 'Nothing to snipe in this channel.', ephemeral: true })
        return
      }

      const embed = new EmbedBuilder()
        .setAuthor({
          name: entry.authorTag,
          iconURL: entry.authorAvatar ?? undefined,
        })
        .setDescription(entry.content || '*[No text content]*')
        .setColor(0xe67e22)
        .setTimestamp(entry.createdAt)

      if (entry.attachmentUrl) {
        embed.setImage(entry.attachmentUrl)
      }

      await interaction.reply({ embeds: [embed] })
    },
  },

  // 5. Welcome / Leave & Utilities
  {
    data: new SlashCommandBuilder()
      .setName('welcome-setup')
      .setDescription('Configure the welcome and goodbye channel')
      .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
      .addChannelOption((opt) =>
        opt
          .setName('channel')
          .setDescription('Channel for welcome and goodbye messages')
          .addChannelTypes(ChannelType.GuildText)
          .setRequired(true),
      ),
    async execute(interaction, ctx) {
      if (!interaction.guild) {
        await interaction.reply({ content: 'This command can only be used in a server.', ephemeral: true })
        return
      }

      const channel = interaction.options.getChannel('channel', true)
      ctx.db
        .prepare(
          `INSERT INTO guild_config (guild_id, welcome_channel_id)
           VALUES (?, ?)
           ON CONFLICT(guild_id) DO UPDATE SET welcome_channel_id = excluded.welcome_channel_id`,
        )
        .run(interaction.guild.id, channel.id)

      await interaction.reply({
        content: `Welcome & goodbye messages will now be posted in <#${channel.id}>.`,
        ephemeral: true,
      })
    },
  },
  {
    data: new SlashCommandBuilder()
      .setName('serverinfo')
      .setDescription('Display information about this server'),
    async execute(interaction) {
      const { guild } = interaction
      if (!guild) {
        await interaction.reply({ content: 'This command can only be used in a server.', ephemeral: true })
        return
      }

      const createdUnix = Math.floor(guild.createdTimestamp / 1000)
      const embed = new EmbedBuilder()
        .setTitle(guild.name)
        .setThumbnail(guild.iconURL({ size: 256 }))
        .setColor(0x5865f2)
        .addFields(
          { name: 'Server ID', value: guild.id, inline: true },
          { name: 'Owner', value: `<@${guild.ownerId}>`, inline: true },
          { name: 'Members', value: String(guild.memberCount), inline: true },
          { name: 'Channels', value: String(guild.channels.cache.size), inline: true },
          { name: 'Roles', value: String(guild.roles.cache.size), inline: true },
          { name: 'Boosts', value: `Level ${guild.premiumTier} (${guild.premiumSubscriptionCount ?? 0})`, inline: true },
          { name: 'Created', value: `<t:${createdUnix}:F> (<t:${createdUnix}:R>)`, inline: false },
        )
        .setTimestamp()

      await interaction.reply({ embeds: [embed] })
    },
  },
  {
    data: new SlashCommandBuilder()
      .setName('userinfo')
      .setDescription('Display information about a user')
      .addUserOption((opt) =>
        opt.setName('user').setDescription('User to inspect').setRequired(false),
      ),
    async execute(interaction) {
      const targetUser = interaction.options.getUser('user') ?? interaction.user
      const member = interaction.guild
        ? await interaction.guild.members.fetch(targetUser.id).catch(() => null)
        : null

      const createdUnix = Math.floor(targetUser.createdTimestamp / 1000)
      const embed = new EmbedBuilder()
        .setTitle(targetUser.tag)
        .setThumbnail(targetUser.displayAvatarURL({ size: 256 }))
        .setColor(member?.displayColor || 0x5865f2)
        .addFields(
          { name: 'User ID', value: targetUser.id, inline: true },
          { name: 'Bot', value: targetUser.bot ? 'Yes' : 'No', inline: true },
          { name: 'Account Created', value: `<t:${createdUnix}:R>`, inline: true },
        )

      if (member) {
        if (member.joinedTimestamp) {
          const joinedUnix = Math.floor(member.joinedTimestamp / 1000)
          embed.addFields({ name: 'Joined Server', value: `<t:${joinedUnix}:R>`, inline: true })
        }
        const roles = member.roles.cache
          .filter((r) => r.id !== interaction.guild?.id)
          .map((r) => r.toString())
        embed.addFields({
          name: `Roles (${roles.length})`,
          value: roles.length > 0 ? roles.slice(0, 15).join(', ') : 'None',
          inline: false,
        })
      }

      await interaction.reply({ embeds: [embed] })
    },
  },
  {
    data: new SlashCommandBuilder()
      .setName('avatar')
      .setDescription('Display a user avatar')
      .addUserOption((opt) =>
        opt.setName('user').setDescription('User whose avatar to view').setRequired(false),
      ),
    async execute(interaction) {
      const target = interaction.options.getUser('user') ?? interaction.user
      const url = target.displayAvatarURL({ size: 1024 })
      const embed = new EmbedBuilder()
        .setTitle(`${target.username}'s Avatar`)
        .setImage(url)
        .setColor(0x5865f2)
        .setDescription(`[Open Full Size](${url})`)

      await interaction.reply({ embeds: [embed] })
    },
  },
  {
    data: new SlashCommandBuilder()
      .setName('ping')
      .setDescription('Check bot latency'),
    async execute(interaction, ctx) {
      const sent = await interaction.reply({ content: 'Pinging...', fetchReply: true })
      const roundTrip = sent.createdTimestamp - interaction.createdTimestamp
      const wsPing = Math.round(ctx.client.ws.ping)
      await interaction.editReply(`🏓 Pong! Round-trip: **${roundTrip}ms** | WebSocket: **${wsPing}ms**`)
    },
  },
  {
    data: new SlashCommandBuilder()
      .setName('embed')
      .setDescription('Send a custom embed message')
      .addStringOption((opt) =>
        opt.setName('title').setDescription('Embed title').setRequired(true),
      )
      .addStringOption((opt) =>
        opt.setName('description').setDescription('Embed description').setRequired(true),
      )
      .addStringOption((opt) =>
        opt.setName('color').setDescription('Hex color (e.g. #5865F2)').setRequired(false),
      ),
    async execute(interaction) {
      const title = interaction.options.getString('title', true)
      const description = interaction.options.getString('description', true)
      const color = parseColor(interaction.options.getString('color'))

      const embed = new EmbedBuilder()
        .setTitle(title)
        .setDescription(description)
        .setColor(color)
        .setFooter({ text: `Requested by ${interaction.user.username}` })
        .setTimestamp()

      await interaction.reply({ embeds: [embed] })
    },
  },
  {
    data: new SlashCommandBuilder()
      .setName('announce')
      .setDescription('Post an announcement to a channel')
      .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
      .addChannelOption((opt) =>
        opt
          .setName('channel')
          .setDescription('Target channel')
          .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
          .setRequired(true),
      )
      .addStringOption((opt) =>
        opt.setName('title').setDescription('Announcement title').setRequired(true),
      )
      .addStringOption((opt) =>
        opt.setName('message').setDescription('Announcement body').setRequired(true),
      )
      .addRoleOption((opt) =>
        opt.setName('role').setDescription('Optional role to ping').setRequired(false),
      ),
    async execute(interaction) {
      if (!interaction.guild) {
        await interaction.reply({ content: 'This command can only be used in a server.', ephemeral: true })
        return
      }

      const channelOption = interaction.options.getChannel('channel', true)
      const title = interaction.options.getString('title', true)
      const body = interaction.options.getString('message', true)
      const role = interaction.options.getRole('role')

      const fetched = await interaction.guild.channels.fetch(channelOption.id)
      if (!fetched || !isSendable(fetched)) {
        await interaction.reply({ content: 'Could not send to that channel.', ephemeral: true })
        return
      }

      const embed = new EmbedBuilder()
        .setTitle(`📢 ${title}`)
        .setDescription(body)
        .setColor(0x5865f2)
        .setFooter({ text: `Announced by ${interaction.user.username}` })
        .setTimestamp()

      await fetched.send({
        content: role ? `<@&${role.id}>` : undefined,
        embeds: [embed],
      })

      await interaction.reply({ content: `Announcement sent to <#${fetched.id}>.`, ephemeral: true })
    },
  },
]

async function onMessage(message: Message, ctx: BotContext): Promise<void> {
  if (!message.guild || message.author.bot) return

  // Clear AFK if the author was AFK
  const existing = ctx.db
    .prepare('SELECT guild_id, user_id, reason, since FROM afk WHERE guild_id = ? AND user_id = ?')
    .get(message.guild.id, message.author.id) as AfkRow | undefined

  if (existing) {
    ctx.db
      .prepare('DELETE FROM afk WHERE guild_id = ? AND user_id = ?')
      .run(message.guild.id, message.author.id)

    await message
      .reply({ content: `Welcome back, ${message.author}! Your AFK status has been removed.` })
      .catch(() => {})
  }

  // Notify if any mentioned user is AFK
  if (message.mentions.users.size > 0) {
    const notes: string[] = []
    for (const user of message.mentions.users.values()) {
      if (user.id === message.author.id || user.bot) continue
      const row = ctx.db
        .prepare('SELECT guild_id, user_id, reason, since FROM afk WHERE guild_id = ? AND user_id = ?')
        .get(message.guild.id, user.id) as AfkRow | undefined

      if (row) {
        const unix = Math.floor(row.since / 1000)
        notes.push(`💤 **${user.username}** is AFK: ${row.reason} (<t:${unix}:R>)`)
      }
    }

    if (notes.length > 0) {
      await message.reply({ content: notes.join('\n') }).catch(() => {})
    }
  }
}

async function onMessageDelete(message: Message, _ctx: BotContext): Promise<void> {
  if (!message.guild || message.author?.bot) return
  const firstAttachment = message.attachments.first()
  snipeCache.set(message.channelId, {
    content: message.content ?? '',
    authorTag: message.author?.tag ?? 'Unknown User',
    authorAvatar: message.author?.displayAvatarURL({ size: 128 }) ?? null,
    createdAt: message.createdTimestamp || Date.now(),
    attachmentUrl: firstAttachment?.url ?? null,
  })
}

async function onButton(interaction: ButtonInteraction, ctx: BotContext): Promise<boolean> {
  if (interaction.customId === 'ticket:open') {
    if (!interaction.guild) {
      await interaction.reply({ content: 'Tickets can only be opened in a server.', ephemeral: true })
      return true
    }

    const existing = ctx.db
      .prepare('SELECT channel_id FROM tickets WHERE guild_id = ? AND user_id = ?')
      .get(interaction.guild.id, interaction.user.id) as Pick<TicketRow, 'channel_id'> | undefined

    if (existing) {
      const existingCh = await interaction.guild.channels.fetch(existing.channel_id).catch(() => null)
      if (existingCh) {
        await interaction.reply({
          content: `You already have an open ticket: <#${existing.channel_id}>`,
          ephemeral: true,
        })
        return true
      }
      ctx.db.prepare('DELETE FROM tickets WHERE channel_id = ?').run(existing.channel_id)
    }

    const safeName = interaction.user.username
      .toLowerCase()
      .replace(/[^a-z0-9-]/g, '')
      .slice(0, 20) || interaction.user.id

    const overwrites: OverwriteResolvable[] = [
      {
        id: interaction.guild.id,
        deny: [PermissionFlagsBits.ViewChannel],
      },
      {
        id: interaction.user.id,
        allow: [
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.SendMessages,
          PermissionFlagsBits.ReadMessageHistory,
        ],
      },
    ]

    if (ctx.client.user) {
      overwrites.push({
        id: ctx.client.user.id,
        allow: [
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.SendMessages,
          PermissionFlagsBits.ManageChannels,
          PermissionFlagsBits.ReadMessageHistory,
        ],
      })
    }

    const staffRoleId = ctx.env.STAFF_ROLE_ID
    if (staffRoleId) {
      overwrites.push({
        id: staffRoleId,
        allow: [
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.SendMessages,
          PermissionFlagsBits.ReadMessageHistory,
        ],
      })
    }

    const created = (await interaction.guild.channels.create({
      name: `ticket-${safeName}`,
      type: ChannelType.GuildText,
      parent: ctx.env.TICKET_CATEGORY_ID || undefined,
      permissionOverwrites: overwrites,
    })) as TextChannel

    ctx.db
      .prepare('INSERT INTO tickets (channel_id, guild_id, user_id, created_at) VALUES (?, ?, ?, ?)')
      .run(created.id, interaction.guild.id, interaction.user.id, Date.now())

    const welcomeEmbed = new EmbedBuilder()
      .setTitle('Support Ticket')
      .setDescription(
        `Hello ${interaction.user}, thanks for reaching out! Please describe your issue and a staff member will assist you shortly.`,
      )
      .setColor(0x57f287)
      .setTimestamp()

    const closeRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId('ticket:close')
        .setLabel('Close Ticket')
        .setEmoji('🔒')
        .setStyle(ButtonStyle.Danger),
    )

    const mentionText = staffRoleId ? `${interaction.user} <@&${staffRoleId}>` : `${interaction.user}`
    await created.send({ content: mentionText, embeds: [welcomeEmbed], components: [closeRow] })
    await interaction.reply({ content: `Your ticket has been created: <#${created.id}>`, ephemeral: true })
    return true
  }

  if (interaction.customId === 'ticket:close') {
    await closeTicketChannel(interaction, ctx)
    return true
  }

  if (interaction.customId === 'giveaway:join') {
    const row = ctx.db
      .prepare('SELECT * FROM giveaways WHERE message_id = ?')
      .get(interaction.message.id) as GiveawayRow | undefined

    if (!row) {
      await interaction.reply({ content: 'This giveaway could not be found.', ephemeral: true })
      return true
    }

    if (row.ended === 1 || row.ends_at <= Date.now()) {
      await interaction.reply({ content: 'This giveaway has already ended.', ephemeral: true })
      return true
    }

    const entrants = parseEntrants(row.entrants)
    const idx = entrants.indexOf(interaction.user.id)
    let joined: boolean
    if (idx >= 0) {
      entrants.splice(idx, 1)
      joined = false
    } else {
      entrants.push(interaction.user.id)
      joined = true
    }

    ctx.db
      .prepare('UPDATE giveaways SET entrants = ? WHERE message_id = ?')
      .run(JSON.stringify(entrants), row.message_id)

    await interaction.message
      .edit({
        embeds: [buildGiveawayEmbed(row.prize, row.ends_at, row.winners, entrants.length, false)],
        components: [buildGiveawayRow(false)],
      })
      .catch(() => {})

    await interaction.reply({
      content: joined
        ? `🎉 You entered the giveaway for **${row.prize}**!`
        : `You left the giveaway for **${row.prize}**.`,
      ephemeral: true,
    })
    return true
  }

  return false
}

async function onMemberAdd(member: GuildMember, ctx: BotContext): Promise<void> {
  const config = ctx.db
    .prepare('SELECT welcome_channel_id FROM guild_config WHERE guild_id = ?')
    .get(member.guild.id) as Pick<GuildConfigRow, 'welcome_channel_id'> | undefined

  if (!config?.welcome_channel_id) return

  const channel = await member.guild.channels.fetch(config.welcome_channel_id).catch(() => null)
  if (!channel || !isSendable(channel)) return

  const embed = new EmbedBuilder()
    .setTitle(`Welcome to ${member.guild.name}!`)
    .setDescription(`Hey ${member}, glad to have you here! You are member **#${member.guild.memberCount}**.`)
    .setThumbnail(member.user.displayAvatarURL({ size: 256 }))
    .setColor(0x57f287)
    .setTimestamp()

  await channel.send({ embeds: [embed] }).catch(() => {})
}

async function onMemberRemove(member: GuildMember | PartialGuildMember, ctx: BotContext): Promise<void> {
  const config = ctx.db
    .prepare('SELECT welcome_channel_id FROM guild_config WHERE guild_id = ?')
    .get(member.guild.id) as Pick<GuildConfigRow, 'welcome_channel_id'> | undefined

  if (!config?.welcome_channel_id) return

  const channel = await member.guild.channels.fetch(config.welcome_channel_id).catch(() => null)
  if (!channel || !isSendable(channel)) return

  const displayName = member.user?.tag ?? `User ${member.id}`
  const embed = new EmbedBuilder()
    .setTitle('Member Left')
    .setDescription(`**${displayName}** has left **${member.guild.name}**. We now have **${member.guild.memberCount}** members.`)
    .setThumbnail(member.user?.displayAvatarURL({ size: 256 }) ?? null)
    .setColor(0xed4245)
    .setTimestamp()

  await channel.send({ embeds: [embed] }).catch(() => {})
}

function onReady(ctx: BotContext): void {
  if (intervalStarted) return
  intervalStarted = true

  setInterval(() => {
    const now = Date.now()

    // Check due giveaways
    const dueGiveaways = ctx.db
      .prepare('SELECT * FROM giveaways WHERE ended = 0 AND ends_at <= ?')
      .all(now) as unknown as GiveawayRow[]

    for (const giveaway of dueGiveaways) {
      void finishGiveaway(ctx, giveaway)
    }

    // Check due reminders
    const dueReminders = ctx.db
      .prepare('SELECT * FROM reminders WHERE due_at <= ?')
      .all(now) as unknown as ReminderRow[]

    for (const reminder of dueReminders) {
      ctx.db.prepare('DELETE FROM reminders WHERE id = ?').run(reminder.id)
      void (async () => {
        try {
          const channel = await ctx.client.channels.fetch(reminder.channel_id)
          if (channel && isSendable(channel)) {
            await channel.send({
              content: `⏰ <@${reminder.user_id}> Reminder: **${reminder.text}**`,
            })
          }
        } catch {
          // Channel may no longer exist
        }
      })()
    }
  }, 15_000)
}

export const utilityCommunityFeature: FeatureModule = {
  name: 'utility-community',
  commands,
  onMessage,
  onMessageDelete,
  onButton,
  onMemberAdd,
  onMemberRemove,
  onReady,
}
