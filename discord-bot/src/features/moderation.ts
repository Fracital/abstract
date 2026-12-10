import {
  ChannelType,
  EmbedBuilder,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
  type Guild,
  type Message,
  type TextChannel,
} from 'discord.js'
import type { BotCommand, BotContext, FeatureModule } from '../types.js'

type GuildConfigRow = {
  guild_id: string
  modlog_channel_id: string | null
  welcome_channel_id: string | null
  automod_enabled: number
  anti_invite: number
  anti_spam: number
}

type WarningRow = {
  id: number
  guild_id: string
  user_id: string
  mod_id: string
  reason: string
  created_at: number
}

const INVITE_REGEX = /(?:https?:\/\/)?(?:www\.)?(?:discord\.gg|discord\.com\/invite)\/[a-zA-Z0-9-]+/i
const SPAM_WINDOW_MS = 5_000
const SPAM_THRESHOLD = 6
const MASS_MENTION_THRESHOLD = 6

const recentMessages = new Map<string, number[]>()

function getGuildConfig(ctx: BotContext, guildId: string): GuildConfigRow {
  const row = ctx.db
    .prepare('SELECT * FROM guild_config WHERE guild_id = ?')
    .get(guildId) as GuildConfigRow | undefined

  if (row) return row

  return {
    guild_id: guildId,
    modlog_channel_id: null,
    welcome_channel_id: null,
    automod_enabled: 1,
    anti_invite: 1,
    anti_spam: 1,
  }
}

function ensureGuildConfig(ctx: BotContext, guildId: string): void {
  ctx.db
    .prepare('INSERT OR IGNORE INTO guild_config (guild_id) VALUES (?)')
    .run(guildId)
}

async function sendModLog(
  ctx: BotContext,
  guild: Guild,
  embed: EmbedBuilder,
): Promise<void> {
  const cfg = getGuildConfig(ctx, guild.id)
  const channelId = cfg.modlog_channel_id ?? ctx.env.LOG_CHANNEL_ID
  if (!channelId) return

  const channel = guild.channels.cache.get(channelId) ?? (await guild.channels.fetch(channelId).catch(() => null))
  if (!channel || !channel.isTextBased()) return

  await channel.send({ embeds: [embed] }).catch(() => undefined)
}

async function replyError(interaction: ChatInputCommandInteraction, message: string): Promise<void> {
  if (interaction.replied || interaction.deferred) {
    await interaction.followUp({ content: message, flags: MessageFlags.Ephemeral })
  } else {
    await interaction.reply({ content: message, flags: MessageFlags.Ephemeral })
  }
}

const banCommand: BotCommand = {
  data: new SlashCommandBuilder()
    .setName('ban')
    .setDescription('Ban a member from the server')
    .setDefaultMemberPermissions(PermissionFlagsBits.BanMembers)
    .addUserOption((opt) => opt.setName('user').setDescription('User to ban').setRequired(true))
    .addStringOption((opt) => opt.setName('reason').setDescription('Reason for the ban'))
    .addIntegerOption((opt) =>
      opt
        .setName('delete_days')
        .setDescription('Days of messages to delete (0-7)')
        .setMinValue(0)
        .setMaxValue(7),
    ),
  async execute(interaction, ctx) {
    if (!interaction.guild) {
      await replyError(interaction, 'This command can only be used in a server.')
      return
    }
    const targetUser = interaction.options.getUser('user', true)
    const reason = interaction.options.getString('reason') ?? 'No reason provided'
    const deleteDays = interaction.options.getInteger('delete_days') ?? 0

    if (targetUser.id === interaction.user.id) {
      await replyError(interaction, 'You cannot ban yourself.')
      return
    }

    const member = await interaction.guild.members.fetch(targetUser.id).catch(() => null)
    if (member && !member.bannable) {
      await replyError(interaction, 'I cannot ban this user (missing permissions or higher role).')
      return
    }

    await interaction.guild.members.ban(targetUser.id, {
      reason: `${reason} (by ${interaction.user.tag})`,
      deleteMessageSeconds: deleteDays * 86_400,
    })

    const embed = new EmbedBuilder()
      .setColor(0xed4245)
      .setTitle('Member Banned')
      .addFields(
        { name: 'User', value: `${targetUser.tag} (\`${targetUser.id}\`)`, inline: true },
        { name: 'Moderator', value: `<@${interaction.user.id}>`, inline: true },
        { name: 'Reason', value: reason },
      )
      .setTimestamp()

    await interaction.reply({ embeds: [embed] })
    await sendModLog(ctx, interaction.guild, embed)
  },
}

const kickCommand: BotCommand = {
  data: new SlashCommandBuilder()
    .setName('kick')
    .setDescription('Kick a member from the server')
    .setDefaultMemberPermissions(PermissionFlagsBits.KickMembers)
    .addUserOption((opt) => opt.setName('user').setDescription('User to kick').setRequired(true))
    .addStringOption((opt) => opt.setName('reason').setDescription('Reason for the kick')),
  async execute(interaction, ctx) {
    if (!interaction.guild) {
      await replyError(interaction, 'This command can only be used in a server.')
      return
    }
    const targetUser = interaction.options.getUser('user', true)
    const reason = interaction.options.getString('reason') ?? 'No reason provided'

    if (targetUser.id === interaction.user.id) {
      await replyError(interaction, 'You cannot kick yourself.')
      return
    }

    const member = await interaction.guild.members.fetch(targetUser.id).catch(() => null)
    if (!member) {
      await replyError(interaction, 'User is not in this server.')
      return
    }
    if (!member.kickable) {
      await replyError(interaction, 'I cannot kick this user (missing permissions or higher role).')
      return
    }

    await member.kick(`${reason} (by ${interaction.user.tag})`)

    const embed = new EmbedBuilder()
      .setColor(0xfee75c)
      .setTitle('Member Kicked')
      .addFields(
        { name: 'User', value: `${targetUser.tag} (\`${targetUser.id}\`)`, inline: true },
        { name: 'Moderator', value: `<@${interaction.user.id}>`, inline: true },
        { name: 'Reason', value: reason },
      )
      .setTimestamp()

    await interaction.reply({ embeds: [embed] })
    await sendModLog(ctx, interaction.guild, embed)
  },
}

const timeoutCommand: BotCommand = {
  data: new SlashCommandBuilder()
    .setName('timeout')
    .setDescription('Timeout a member for a number of minutes')
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .addUserOption((opt) => opt.setName('user').setDescription('User to timeout').setRequired(true))
    .addIntegerOption((opt) =>
      opt
        .setName('minutes')
        .setDescription('Duration in minutes (1-40320)')
        .setMinValue(1)
        .setMaxValue(40_320)
        .setRequired(true),
    )
    .addStringOption((opt) => opt.setName('reason').setDescription('Reason for the timeout')),
  async execute(interaction, ctx) {
    if (!interaction.guild) {
      await replyError(interaction, 'This command can only be used in a server.')
      return
    }
    const targetUser = interaction.options.getUser('user', true)
    const minutes = interaction.options.getInteger('minutes', true)
    const reason = interaction.options.getString('reason') ?? 'No reason provided'

    const member = await interaction.guild.members.fetch(targetUser.id).catch(() => null)
    if (!member) {
      await replyError(interaction, 'User is not in this server.')
      return
    }
    if (!member.moderatable) {
      await replyError(interaction, 'I cannot timeout this user (missing permissions or higher role).')
      return
    }

    await member.timeout(minutes * 60_000, `${reason} (by ${interaction.user.tag})`)

    const embed = new EmbedBuilder()
      .setColor(0xe67e22)
      .setTitle('Member Timed Out')
      .addFields(
        { name: 'User', value: `${targetUser.tag} (\`${targetUser.id}\`)`, inline: true },
        { name: 'Duration', value: `${minutes} minute(s)`, inline: true },
        { name: 'Moderator', value: `<@${interaction.user.id}>`, inline: true },
        { name: 'Reason', value: reason },
      )
      .setTimestamp()

    await interaction.reply({ embeds: [embed] })
    await sendModLog(ctx, interaction.guild, embed)
  },
}

const warnCommand: BotCommand = {
  data: new SlashCommandBuilder()
    .setName('warn')
    .setDescription('Warn a member and record it')
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .addUserOption((opt) => opt.setName('user').setDescription('User to warn').setRequired(true))
    .addStringOption((opt) => opt.setName('reason').setDescription('Reason for the warning').setRequired(true)),
  async execute(interaction, ctx) {
    if (!interaction.guild) {
      await replyError(interaction, 'This command can only be used in a server.')
      return
    }
    const targetUser = interaction.options.getUser('user', true)
    const reason = interaction.options.getString('reason', true)

    ctx.db
      .prepare('INSERT INTO warnings (guild_id, user_id, mod_id, reason, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(interaction.guild.id, targetUser.id, interaction.user.id, reason, Date.now())

    const countRow = ctx.db
      .prepare('SELECT COUNT(*) as cnt FROM warnings WHERE guild_id = ? AND user_id = ?')
      .get(interaction.guild.id, targetUser.id) as { cnt: number }

    await targetUser
      .send(`You have been warned in **${interaction.guild.name}** for: ${reason}`)
      .catch(() => undefined)

    const embed = new EmbedBuilder()
      .setColor(0xfee75c)
      .setTitle('Member Warned')
      .addFields(
        { name: 'User', value: `${targetUser.tag} (\`${targetUser.id}\`)`, inline: true },
        { name: 'Moderator', value: `<@${interaction.user.id}>`, inline: true },
        { name: 'Total Warnings', value: `${countRow.cnt}`, inline: true },
        { name: 'Reason', value: reason },
      )
      .setTimestamp()

    await interaction.reply({ embeds: [embed] })
    await sendModLog(ctx, interaction.guild, embed)
  },
}

const warningsCommand: BotCommand = {
  data: new SlashCommandBuilder()
    .setName('warnings')
    .setDescription('List warnings for a member')
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .addUserOption((opt) => opt.setName('user').setDescription('User to check').setRequired(true)),
  async execute(interaction, ctx) {
    if (!interaction.guild) {
      await replyError(interaction, 'This command can only be used in a server.')
      return
    }
    const targetUser = interaction.options.getUser('user', true)

    const rows = ctx.db
      .prepare('SELECT * FROM warnings WHERE guild_id = ? AND user_id = ? ORDER BY created_at DESC LIMIT 20')
      .all(interaction.guild.id, targetUser.id) as WarningRow[]

    const embed = new EmbedBuilder()
      .setColor(0x5865f2)
      .setTitle(`Warnings for ${targetUser.tag}`)
      .setTimestamp()

    if (rows.length === 0) {
      embed.setDescription('This user has no warnings.')
    } else {
      const lines = rows.map(
        (w, idx) =>
          `**${idx + 1}.** ${w.reason} — by <@${w.mod_id}> (<t:${Math.floor(w.created_at / 1000)}:R>)`,
      )
      embed.setDescription(lines.join('\n'))
    }

    await interaction.reply({ embeds: [embed] })
  },
}

const clearWarningsCommand: BotCommand = {
  data: new SlashCommandBuilder()
    .setName('clearwarnings')
    .setDescription('Clear all warnings for a member')
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .addUserOption((opt) => opt.setName('user').setDescription('User to clear warnings for').setRequired(true)),
  async execute(interaction, ctx) {
    if (!interaction.guild) {
      await replyError(interaction, 'This command can only be used in a server.')
      return
    }
    const targetUser = interaction.options.getUser('user', true)

    const result = ctx.db
      .prepare('DELETE FROM warnings WHERE guild_id = ? AND user_id = ?')
      .run(interaction.guild.id, targetUser.id)

    const embed = new EmbedBuilder()
      .setColor(0x57f287)
      .setTitle('Warnings Cleared')
      .setDescription(`Cleared **${result.changes}** warning(s) for ${targetUser.tag}.`)
      .setTimestamp()

    await interaction.reply({ embeds: [embed] })
    await sendModLog(ctx, interaction.guild, embed)
  },
}

const purgeCommand: BotCommand = {
  data: new SlashCommandBuilder()
    .setName('purge')
    .setDescription('Bulk delete recent messages in this channel')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
    .addIntegerOption((opt) =>
      opt
        .setName('amount')
        .setDescription('Number of messages to delete (1-100)')
        .setMinValue(1)
        .setMaxValue(100)
        .setRequired(true),
    )
    .addUserOption((opt) => opt.setName('user').setDescription('Only delete messages from this user')),
  async execute(interaction, ctx) {
    if (!interaction.guild || !interaction.channel || interaction.channel.type !== ChannelType.GuildText) {
      await replyError(interaction, 'This command can only be used in a server text channel.')
      return
    }

    const amount = interaction.options.getInteger('amount', true)
    const filterUser = interaction.options.getUser('user')
    const textChannel = interaction.channel as TextChannel

    await interaction.deferReply({ flags: MessageFlags.Ephemeral })

    const fetched = await textChannel.messages.fetch({ limit: amount })
    const targets = filterUser ? fetched.filter((m) => m.author.id === filterUser.id) : fetched
    const deleted = await textChannel.bulkDelete(targets, true)

    await interaction.editReply(`Deleted **${deleted.size}** message(s).`)

    const logEmbed = new EmbedBuilder()
      .setColor(0x5865f2)
      .setTitle('Messages Purged')
      .addFields(
        { name: 'Channel', value: `<#${textChannel.id}>`, inline: true },
        { name: 'Moderator', value: `<@${interaction.user.id}>`, inline: true },
        { name: 'Deleted', value: `${deleted.size}`, inline: true },
      )
      .setTimestamp()
    await sendModLog(ctx, interaction.guild, logEmbed)
  },
}

const slowmodeCommand: BotCommand = {
  data: new SlashCommandBuilder()
    .setName('slowmode')
    .setDescription('Set slowmode delay for this channel')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
    .addIntegerOption((opt) =>
      opt
        .setName('seconds')
        .setDescription('Slowmode interval in seconds (0 to disable, max 21600)')
        .setMinValue(0)
        .setMaxValue(21_600)
        .setRequired(true),
    ),
  async execute(interaction) {
    if (!interaction.guild || !interaction.channel || interaction.channel.type !== ChannelType.GuildText) {
      await replyError(interaction, 'This command can only be used in a server text channel.')
      return
    }

    const seconds = interaction.options.getInteger('seconds', true)
    await (interaction.channel as TextChannel).setRateLimitPerUser(seconds)

    const embed = new EmbedBuilder()
      .setColor(0x5865f2)
      .setTitle('Slowmode Updated')
      .setDescription(
        seconds === 0
          ? 'Slowmode has been **disabled** for this channel.'
          : `Slowmode set to **${seconds} second(s)**.`,
      )
      .setTimestamp()

    await interaction.reply({ embeds: [embed] })
  },
}

const lockCommand: BotCommand = {
  data: new SlashCommandBuilder()
    .setName('lock')
    .setDescription('Lock the current text channel for @everyone')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
    .addStringOption((opt) => opt.setName('reason').setDescription('Reason for locking the channel')),
  async execute(interaction, ctx) {
    if (!interaction.guild || !interaction.channel || interaction.channel.type !== ChannelType.GuildText) {
      await replyError(interaction, 'This command can only be used in a server text channel.')
      return
    }

    const reason = interaction.options.getString('reason') ?? 'No reason provided'
    const textChannel = interaction.channel as TextChannel

    await textChannel.permissionOverwrites.edit(interaction.guild.roles.everyone, {
      SendMessages: false,
    })

    const embed = new EmbedBuilder()
      .setColor(0xed4245)
      .setTitle('Channel Locked')
      .addFields(
        { name: 'Channel', value: `<#${textChannel.id}>`, inline: true },
        { name: 'Moderator', value: `<@${interaction.user.id}>`, inline: true },
        { name: 'Reason', value: reason },
      )
      .setTimestamp()

    await interaction.reply({ embeds: [embed] })
    await sendModLog(ctx, interaction.guild, embed)
  },
}

const unlockCommand: BotCommand = {
  data: new SlashCommandBuilder()
    .setName('unlock')
    .setDescription('Unlock the current text channel for @everyone')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels),
  async execute(interaction, ctx) {
    if (!interaction.guild || !interaction.channel || interaction.channel.type !== ChannelType.GuildText) {
      await replyError(interaction, 'This command can only be used in a server text channel.')
      return
    }

    const textChannel = interaction.channel as TextChannel
    await textChannel.permissionOverwrites.edit(interaction.guild.roles.everyone, {
      SendMessages: null,
    })

    const embed = new EmbedBuilder()
      .setColor(0x57f287)
      .setTitle('Channel Unlocked')
      .addFields(
        { name: 'Channel', value: `<#${textChannel.id}>`, inline: true },
        { name: 'Moderator', value: `<@${interaction.user.id}>`, inline: true },
      )
      .setTimestamp()

    await interaction.reply({ embeds: [embed] })
    await sendModLog(ctx, interaction.guild, embed)
  },
}

const nickCommand: BotCommand = {
  data: new SlashCommandBuilder()
    .setName('nick')
    .setDescription('Change or reset a member nickname')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageNicknames)
    .addUserOption((opt) => opt.setName('user').setDescription('Member to rename').setRequired(true))
    .addStringOption((opt) => opt.setName('nickname').setDescription('New nickname (omit to reset)')),
  async execute(interaction) {
    if (!interaction.guild) {
      await replyError(interaction, 'This command can only be used in a server.')
      return
    }

    const targetUser = interaction.options.getUser('user', true)
    const nickname = interaction.options.getString('nickname')

    const member = await interaction.guild.members.fetch(targetUser.id).catch(() => null)
    if (!member) {
      await replyError(interaction, 'User is not in this server.')
      return
    }
    if (!member.manageable) {
      await replyError(interaction, 'I cannot change this user’s nickname (missing permissions or higher role).')
      return
    }

    await member.setNickname(nickname ?? null, `Changed by ${interaction.user.tag}`)

    const embed = new EmbedBuilder()
      .setColor(0x5865f2)
      .setTitle('Nickname Updated')
      .setDescription(
        nickname
          ? `Set **${targetUser.tag}**’s nickname to **${nickname}**.`
          : `Reset **${targetUser.tag}**’s nickname.`,
      )
      .setTimestamp()

    await interaction.reply({ embeds: [embed] })
  },
}

const automodCommand: BotCommand = {
  data: new SlashCommandBuilder()
    .setName('automod')
    .setDescription('Configure server AutoMod settings')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand((sub) => sub.setName('status').setDescription('Show current AutoMod status'))
    .addSubcommand((sub) =>
      sub
        .setName('toggle')
        .setDescription('Enable or disable AutoMod')
        .addBooleanOption((opt) => opt.setName('enabled').setDescription('Enable AutoMod').setRequired(true)),
    )
    .addSubcommand((sub) =>
      sub
        .setName('modlog')
        .setDescription('Set the moderation log channel')
        .addChannelOption((opt) =>
          opt
            .setName('channel')
            .setDescription('Text channel for mod logs')
            .addChannelTypes(ChannelType.GuildText)
            .setRequired(true),
        ),
    ),
  async execute(interaction, ctx) {
    if (!interaction.guild) {
      await replyError(interaction, 'This command can only be used in a server.')
      return
    }

    const sub = interaction.options.getSubcommand()
    ensureGuildConfig(ctx, interaction.guild.id)

    if (sub === 'status') {
      const cfg = getGuildConfig(ctx, interaction.guild.id)
      const embed = new EmbedBuilder()
        .setColor(0x5865f2)
        .setTitle('AutoMod Status')
        .addFields(
          { name: 'AutoMod', value: cfg.automod_enabled ? 'Enabled' : 'Disabled', inline: true },
          { name: 'Anti-Invite', value: cfg.anti_invite ? 'Enabled' : 'Disabled', inline: true },
          { name: 'Anti-Spam', value: cfg.anti_spam ? 'Enabled' : 'Disabled', inline: true },
          {
            name: 'Mod Log Channel',
            value: cfg.modlog_channel_id ? `<#${cfg.modlog_channel_id}>` : 'Not set',
            inline: false,
          },
        )
        .setTimestamp()
      await interaction.reply({ embeds: [embed] })
      return
    }

    if (sub === 'toggle') {
      const enabled = interaction.options.getBoolean('enabled', true)
      ctx.db
        .prepare('UPDATE guild_config SET automod_enabled = ? WHERE guild_id = ?')
        .run(enabled ? 1 : 0, interaction.guild.id)

      const embed = new EmbedBuilder()
        .setColor(enabled ? 0x57f287 : 0xed4245)
        .setTitle('AutoMod Updated')
        .setDescription(`AutoMod is now **${enabled ? 'enabled' : 'disabled'}**.`)
        .setTimestamp()
      await interaction.reply({ embeds: [embed] })
      return
    }

    if (sub === 'modlog') {
      const channel = interaction.options.getChannel('channel', true)
      ctx.db
        .prepare('UPDATE guild_config SET modlog_channel_id = ? WHERE guild_id = ?')
        .run(channel.id, interaction.guild.id)

      const embed = new EmbedBuilder()
        .setColor(0x57f287)
        .setTitle('Mod Log Channel Updated')
        .setDescription(`Moderation logs will be sent to <#${channel.id}>.`)
        .setTimestamp()
      await interaction.reply({ embeds: [embed] })
    }
  },
}

const commands: BotCommand[] = [
  banCommand,
  kickCommand,
  timeoutCommand,
  warnCommand,
  warningsCommand,
  clearWarningsCommand,
  purgeCommand,
  slowmodeCommand,
  lockCommand,
  unlockCommand,
  nickCommand,
  automodCommand,
]

async function handleAutoModViolation(
  message: Message,
  ctx: BotContext,
  reason: string,
): Promise<void> {
  if (!message.guild) return

  await message.delete().catch(() => undefined)

  if (message.channel.isSendable()) {
    const notice = await message.channel
      .send(`<@${message.author.id}>, your message was removed: **${reason}**.`)
      .catch(() => null)
    if (notice) {
      setTimeout(() => {
        void notice.delete().catch(() => undefined)
      }, 5_000)
    }
  }

  const logEmbed = new EmbedBuilder()
    .setColor(0xed4245)
    .setTitle('AutoMod Action')
    .addFields(
      { name: 'User', value: `${message.author.tag} (\`${message.author.id}\`)`, inline: true },
      { name: 'Channel', value: `<#${message.channel.id}>`, inline: true },
      { name: 'Reason', value: reason },
      {
        name: 'Content',
        value: message.content ? message.content.slice(0, 1000) : '*[empty]*',
      },
    )
    .setTimestamp()

  await sendModLog(ctx, message.guild, logEmbed)
}

async function onMessage(message: Message, ctx: BotContext): Promise<void> {
  if (message.author.bot || !message.guild || !message.member) return

  if (
    message.member.permissions.has(PermissionFlagsBits.Administrator) ||
    message.member.permissions.has(PermissionFlagsBits.ModerateMembers) ||
    message.member.permissions.has(PermissionFlagsBits.ManageMessages)
  ) {
    return
  }

  const cfg = getGuildConfig(ctx, message.guild.id)
  if (!cfg.automod_enabled) return

  // 1. Anti-invite links
  if (cfg.anti_invite && INVITE_REGEX.test(message.content)) {
    await handleAutoModViolation(message, ctx, 'Discord invite links are not allowed')
    return
  }

  // 2. Mass-mention guard
  const mentionCount = message.mentions.users.size + message.mentions.roles.size
  if (mentionCount >= MASS_MENTION_THRESHOLD) {
    await handleAutoModViolation(message, ctx, `Mass mentions (${mentionCount} mentions)`)
    return
  }

  // 3. Anti-spam flood (6+ messages in 5 seconds)
  if (cfg.anti_spam) {
    const key = `${message.guild.id}:${message.author.id}`
    const now = Date.now()
    const timestamps = (recentMessages.get(key) ?? []).filter((t) => now - t < SPAM_WINDOW_MS)
    timestamps.push(now)
    recentMessages.set(key, timestamps)

    if (timestamps.length >= SPAM_THRESHOLD) {
      recentMessages.set(key, [])
      await handleAutoModViolation(message, ctx, 'Message spam / flooding')
    }
  }
}

export const moderationFeature: FeatureModule = {
  name: 'moderation',
  commands,
  onMessage,
}
