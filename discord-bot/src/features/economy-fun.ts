import {
  EmbedBuilder,
  MessageFlags,
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
  type Guild,
  type Message,
} from 'discord.js'
import type { DatabaseSync } from 'node:sqlite'
import type { BotCommand, BotContext, FeatureModule } from '../types.js'

type EconomyRow = {
  guild_id: string
  user_id: string
  balance: number
  last_daily: number
  last_work: number
  last_rob: number
  inventory: string
}

type XpRow = {
  guild_id: string
  user_id: string
  xp: number
  level: number
  last_msg: number
}

type ShopItem = {
  id: string
  name: string
  emoji: string
  price: number
  description: string
}

const SHOP_ITEMS: ShopItem[] = [
  {
    id: 'vip-badge',
    name: 'VIP Badge',
    emoji: '👑',
    price: 500,
    description: 'A shiny badge proving your VIP status in the server.',
  },
  {
    id: 'lucky-charm',
    name: 'Lucky Charm',
    emoji: '🍀',
    price: 300,
    description: 'A four-leaf clover for good fortune.',
  },
  {
    id: 'custom-color',
    name: 'Custom Color',
    emoji: '🎨',
    price: 400,
    description: 'A voucher for a custom profile color.',
  },
  {
    id: 'loot-crate',
    name: 'Loot Crate',
    emoji: '📦',
    price: 250,
    description: 'A mysterious crate filled with collectible goodies.',
  },
  {
    id: 'trophy',
    name: 'Trophy',
    emoji: '🏆',
    price: 1000,
    description: 'The ultimate symbol of wealth and prestige.',
  },
]

const WORK_JOBS: string[] = [
  'wrote clean TypeScript code and earned',
  'delivered gourmet pizzas across town and earned',
  'streamed a speedrun to a hype chat and earned',
  'debugged a production outage at 3 AM and earned',
  'walked a pack of energetic corgis and earned',
  'crafted artisanal espresso shots and earned',
  'composed a lo-fi study beat and earned',
  'organized the server memes archive and earned',
]

const EIGHT_BALL_ANSWERS: string[] = [
  'It is certain.',
  'Without a doubt.',
  'Yes — definitely.',
  'You may rely on it.',
  'Most likely.',
  'Outlook good.',
  'Signs point to yes.',
  'Reply hazy, try again.',
  'Ask again later.',
  'Better not tell you now.',
  'Cannot predict now.',
  'Concentrate and ask again.',
  "Don't count on it.",
  'My reply is no.',
  'My sources say no.',
  'Outlook not so good.',
  'Very doubtful.',
]

const SLOT_SYMBOLS = ['🍒', '🍋', '🍇', '🔔', '7️⃣', '💎'] as const
const POLL_EMOJIS = ['1️⃣', '2️⃣', '3️⃣', '4️⃣'] as const

const XP_COOLDOWN_MS = 60_000
const DAILY_COOLDOWN_MS = 24 * 60 * 60 * 1000
const WORK_COOLDOWN_MS = 30 * 60 * 1000
const ROB_COOLDOWN_MS = 60 * 60 * 1000

function randomInt(min: number, max: number): number {
  return Math.floor(Math.random() * (max - min + 1)) + min
}

function progressBar(current: number, max: number, length = 12): string {
  const ratio = max > 0 ? Math.min(1, Math.max(0, current / max)) : 0
  const filled = Math.round(ratio * length)
  return `${'█'.repeat(filled)}${'░'.repeat(length - filled)}`
}

function formatDuration(ms: number): string {
  const totalSeconds = Math.max(1, Math.ceil(ms / 1000))
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60
  const parts: string[] = []
  if (hours > 0) parts.push(`${hours}h`)
  if (minutes > 0) parts.push(`${minutes}m`)
  if (seconds > 0 || parts.length === 0) parts.push(`${seconds}s`)
  return parts.join(' ')
}

function parseInventory(raw: string): string[] {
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

function getEconomy(db: DatabaseSync, guildId: string, userId: string): EconomyRow {
  db.prepare(
    'INSERT OR IGNORE INTO economy (guild_id, user_id) VALUES (?, ?)',
  ).run(guildId, userId)
  return db
    .prepare('SELECT * FROM economy WHERE guild_id = ? AND user_id = ?')
    .get(guildId, userId) as unknown as EconomyRow
}

function getXp(db: DatabaseSync, guildId: string, userId: string): XpRow {
  db.prepare(
    'INSERT OR IGNORE INTO xp (guild_id, user_id) VALUES (?, ?)',
  ).run(guildId, userId)
  return db
    .prepare('SELECT * FROM xp WHERE guild_id = ? AND user_id = ?')
    .get(guildId, userId) as unknown as XpRow
}

async function requireGuild(interaction: ChatInputCommandInteraction): Promise<Guild | null> {
  if (!interaction.guild) {
    await interaction.reply({
      content: 'This command can only be used inside a server.',
      flags: MessageFlags.Ephemeral,
    })
    return null
  }
  return interaction.guild
}

async function onMessage(message: Message, ctx: BotContext): Promise<void> {
  if (message.author.bot || !message.guild) return

  const guildId = message.guild.id
  const userId = message.author.id
  const now = Date.now()
  const row = getXp(ctx.db, guildId, userId)

  if (now - row.last_msg < XP_COOLDOWN_MS) return

  const gained = randomInt(15, 25)
  let newXp = row.xp + gained
  let newLevel = row.level

  while (newXp >= newLevel * 120) {
    newXp -= newLevel * 120
    newLevel += 1
  }

  ctx.db
    .prepare('UPDATE xp SET xp = ?, level = ?, last_msg = ? WHERE guild_id = ? AND user_id = ?')
    .run(newXp, newLevel, now, guildId, userId)

  if (newLevel > row.level && 'send' in message.channel && typeof message.channel.send === 'function') {
    const embed = new EmbedBuilder()
      .setColor(0xf1c40f)
      .setTitle('🎉 Level Up!')
      .setDescription(
        `Congrats ${message.author}! You reached **Level ${newLevel}**!\nNext level at **${newLevel * 120} XP**.`,
      )
      .setThumbnail(message.author.displayAvatarURL())
      .setTimestamp()

    try {
      await message.channel.send({ embeds: [embed] })
    } catch {
      // Ignore missing send permissions in the channel
    }
  }
}

const commands: BotCommand[] = [
  // 1. /rank
  {
    data: new SlashCommandBuilder()
      .setName('rank')
      .setDescription('View your or another user\'s XP, level, and server rank')
      .addUserOption((opt) =>
        opt.setName('user').setDescription('User to inspect').setRequired(false),
      ),
    async execute(interaction, ctx) {
      const guild = await requireGuild(interaction)
      if (!guild) return

      const target = interaction.options.getUser('user') ?? interaction.user
      const row = getXp(ctx.db, guild.id, target.id)
      const needed = row.level * 120

      const rankResult = ctx.db
        .prepare(
          `SELECT COUNT(*) AS higher FROM xp
           WHERE guild_id = ? AND (level > ? OR (level = ? AND xp > ?))`,
        )
        .get(guild.id, row.level, row.level, row.xp) as unknown as { higher: number }

      const serverRank = (rankResult?.higher ?? 0) + 1
      const bar = progressBar(row.xp, needed, 14)

      const embed = new EmbedBuilder()
        .setColor(0x5865f2)
        .setTitle(`📊 Rank — ${target.username}`)
        .setThumbnail(target.displayAvatarURL())
        .addFields(
          { name: 'Server Rank', value: `#${serverRank}`, inline: true },
          { name: 'Level', value: `${row.level}`, inline: true },
          { name: 'XP', value: `${row.xp} / ${needed}`, inline: true },
          { name: 'Progress', value: `\`${bar}\` (${Math.floor((row.xp / needed) * 100)}%)` },
        )
        .setTimestamp()

      await interaction.reply({ embeds: [embed] })
    },
  },

  // 2. /leaderboard
  {
    data: new SlashCommandBuilder()
      .setName('leaderboard')
      .setDescription('Show the top 10 server leaderboard')
      .addStringOption((opt) =>
        opt
          .setName('type')
          .setDescription('Leaderboard category')
          .setRequired(true)
          .addChoices(
            { name: 'XP & Levels', value: 'xp' },
            { name: 'Coin Balance', value: 'balance' },
          ),
      ),
    async execute(interaction, ctx) {
      const guild = await requireGuild(interaction)
      if (!guild) return

      const type = interaction.options.getString('type', true)
      const medals = ['🥇', '🥈', '🥉']

      if (type === 'xp') {
        const rows = ctx.db
          .prepare(
            `SELECT user_id, level, xp FROM xp
             WHERE guild_id = ?
             ORDER BY level DESC, xp DESC
             LIMIT 10`,
          )
          .all(guild.id) as unknown as Array<{ user_id: string; level: number; xp: number }>

        const description =
          rows.length === 0
            ? 'No XP recorded yet. Start chatting!'
            : rows
                .map((r, i) => {
                  const prefix = medals[i] ?? `**#${i + 1}**`
                  return `${prefix} <@${r.user_id}> — Level **${r.level}** (${r.xp} XP)`
                })
                .join('\n')

        const embed = new EmbedBuilder()
          .setColor(0x5865f2)
          .setTitle(`🏆 ${guild.name} — XP Leaderboard`)
          .setDescription(description)
          .setTimestamp()

        await interaction.reply({ embeds: [embed] })
        return
      }

      const rows = ctx.db
        .prepare(
          `SELECT user_id, balance FROM economy
           WHERE guild_id = ?
           ORDER BY balance DESC
           LIMIT 10`,
        )
        .all(guild.id) as unknown as Array<{ user_id: string; balance: number }>

      const description =
        rows.length === 0
          ? 'No economy data yet. Try `/daily` or `/work`!'
          : rows
              .map((r, i) => {
                const prefix = medals[i] ?? `**#${i + 1}**`
                return `${prefix} <@${r.user_id}> — **${r.balance.toLocaleString()}** coins`
              })
              .join('\n')

      const embed = new EmbedBuilder()
        .setColor(0xf1c40f)
        .setTitle(`💰 ${guild.name} — Balance Leaderboard`)
        .setDescription(description)
        .setTimestamp()

      await interaction.reply({ embeds: [embed] })
    },
  },

  // 3. /balance
  {
    data: new SlashCommandBuilder()
      .setName('balance')
      .setDescription('Check your or another user\'s coin balance and inventory count')
      .addUserOption((opt) =>
        opt.setName('user').setDescription('User to check').setRequired(false),
      ),
    async execute(interaction, ctx) {
      const guild = await requireGuild(interaction)
      if (!guild) return

      const target = interaction.options.getUser('user') ?? interaction.user
      const row = getEconomy(ctx.db, guild.id, target.id)
      const inv = parseInventory(row.inventory)

      const embed = new EmbedBuilder()
        .setColor(0x2ecc71)
        .setTitle(`💰 ${target.username}'s Wallet`)
        .setThumbnail(target.displayAvatarURL())
        .addFields(
          { name: 'Balance', value: `**${row.balance.toLocaleString()}** coins`, inline: true },
          { name: 'Inventory Items', value: `**${inv.length}** item${inv.length === 1 ? '' : 's'}`, inline: true },
        )
        .setTimestamp()

      await interaction.reply({ embeds: [embed] })
    },
  },

  // 4. /daily
  {
    data: new SlashCommandBuilder()
      .setName('daily')
      .setDescription('Claim 250-500 daily coins once every 24 hours'),
    async execute(interaction, ctx) {
      const guild = await requireGuild(interaction)
      if (!guild) return

      const now = Date.now()
      const row = getEconomy(ctx.db, guild.id, interaction.user.id)
      const remaining = DAILY_COOLDOWN_MS - (now - row.last_daily)

      if (remaining > 0) {
        await interaction.reply({
          content: `⏳ You already claimed your daily reward! Try again in **${formatDuration(remaining)}**.`,
          flags: MessageFlags.Ephemeral,
        })
        return
      }

      const reward = randomInt(250, 500)
      const newBalance = row.balance + reward

      ctx.db
        .prepare(
          'UPDATE economy SET balance = ?, last_daily = ? WHERE guild_id = ? AND user_id = ?',
        )
        .run(newBalance, now, guild.id, interaction.user.id)

      const embed = new EmbedBuilder()
        .setColor(0x2ecc71)
        .setTitle('🎁 Daily Reward Claimed!')
        .setDescription(
          `You received **${reward.toLocaleString()}** coins!\nNew balance: **${newBalance.toLocaleString()}** coins.`,
        )
        .setTimestamp()

      await interaction.reply({ embeds: [embed] })
    },
  },

  // 5. /work
  {
    data: new SlashCommandBuilder()
      .setName('work')
      .setDescription('Work a shift to earn 60-150 coins (30m cooldown)'),
    async execute(interaction, ctx) {
      const guild = await requireGuild(interaction)
      if (!guild) return

      const now = Date.now()
      const row = getEconomy(ctx.db, guild.id, interaction.user.id)
      const remaining = WORK_COOLDOWN_MS - (now - row.last_work)

      if (remaining > 0) {
        await interaction.reply({
          content: `⏳ You need a break! You can work again in **${formatDuration(remaining)}**.`,
          flags: MessageFlags.Ephemeral,
        })
        return
      }

      const earned = randomInt(60, 150)
      const newBalance = row.balance + earned
      const job = WORK_JOBS[randomInt(0, WORK_JOBS.length - 1)]

      ctx.db
        .prepare(
          'UPDATE economy SET balance = ?, last_work = ? WHERE guild_id = ? AND user_id = ?',
        )
        .run(newBalance, now, guild.id, interaction.user.id)

      const embed = new EmbedBuilder()
        .setColor(0x3498db)
        .setTitle('💼 Shift Complete!')
        .setDescription(
          `You ${job} **${earned.toLocaleString()}** coins!\nNew balance: **${newBalance.toLocaleString()}** coins.`,
        )
        .setTimestamp()

      await interaction.reply({ embeds: [embed] })
    },
  },

  // 6. /pay
  {
    data: new SlashCommandBuilder()
      .setName('pay')
      .setDescription('Transfer coins to another user')
      .addUserOption((opt) =>
        opt.setName('user').setDescription('Recipient').setRequired(true),
      )
      .addIntegerOption((opt) =>
        opt
          .setName('amount')
          .setDescription('Amount of coins to send')
          .setRequired(true)
          .setMinValue(1),
      ),
    async execute(interaction, ctx) {
      const guild = await requireGuild(interaction)
      if (!guild) return

      const target = interaction.options.getUser('user', true)
      const amount = interaction.options.getInteger('amount', true)

      if (target.id === interaction.user.id) {
        await interaction.reply({
          content: 'You cannot pay yourself.',
          flags: MessageFlags.Ephemeral,
        })
        return
      }
      if (target.bot) {
        await interaction.reply({
          content: 'You cannot pay bots.',
          flags: MessageFlags.Ephemeral,
        })
        return
      }

      const sender = getEconomy(ctx.db, guild.id, interaction.user.id)
      if (sender.balance < amount) {
        await interaction.reply({
          content: `Insufficient funds! You only have **${sender.balance.toLocaleString()}** coins.`,
          flags: MessageFlags.Ephemeral,
        })
        return
      }

      const recipient = getEconomy(ctx.db, guild.id, target.id)
      const newSenderBal = sender.balance - amount
      const newRecipientBal = recipient.balance + amount

      ctx.db
        .prepare('UPDATE economy SET balance = ? WHERE guild_id = ? AND user_id = ?')
        .run(newSenderBal, guild.id, interaction.user.id)
      ctx.db
        .prepare('UPDATE economy SET balance = ? WHERE guild_id = ? AND user_id = ?')
        .run(newRecipientBal, guild.id, target.id)

      const embed = new EmbedBuilder()
        .setColor(0x2ecc71)
        .setTitle('💸 Payment Sent')
        .setDescription(
          `${interaction.user} paid ${target} **${amount.toLocaleString()}** coins!`,
        )
        .addFields(
          { name: 'Your New Balance', value: `${newSenderBal.toLocaleString()} coins`, inline: true },
          { name: `${target.username}'s Balance`, value: `${newRecipientBal.toLocaleString()} coins`, inline: true },
        )
        .setTimestamp()

      await interaction.reply({ embeds: [embed] })
    },
  },

  // 7. /rob
  {
    data: new SlashCommandBuilder()
      .setName('rob')
      .setDescription('Attempt to steal 10-30% of another user\'s balance (1h cooldown)')
      .addUserOption((opt) =>
        opt.setName('user').setDescription('Target user').setRequired(true),
      ),
    async execute(interaction, ctx) {
      const guild = await requireGuild(interaction)
      if (!guild) return

      const target = interaction.options.getUser('user', true)
      if (target.id === interaction.user.id) {
        await interaction.reply({
          content: 'You cannot rob yourself.',
          flags: MessageFlags.Ephemeral,
        })
        return
      }
      if (target.bot) {
        await interaction.reply({
          content: 'You cannot rob bots.',
          flags: MessageFlags.Ephemeral,
        })
        return
      }

      const now = Date.now()
      const robber = getEconomy(ctx.db, guild.id, interaction.user.id)
      const remaining = ROB_COOLDOWN_MS - (now - robber.last_rob)

      if (remaining > 0) {
        await interaction.reply({
          content: `⏳ Lay low! You can attempt another heist in **${formatDuration(remaining)}**.`,
          flags: MessageFlags.Ephemeral,
        })
        return
      }

      const victim = getEconomy(ctx.db, guild.id, target.id)
      if (victim.balance < 20) {
        await interaction.reply({
          content: `${target.username} doesn't have enough coins to be worth robbing.`,
          flags: MessageFlags.Ephemeral,
        })
        return
      }

      const success = Math.random() < 0.4

      if (success) {
        const pct = randomInt(10, 30) / 100
        const stolen = Math.max(1, Math.floor(victim.balance * pct))
        const newRobberBal = robber.balance + stolen
        const newVictimBal = victim.balance - stolen

        ctx.db
          .prepare('UPDATE economy SET balance = ?, last_rob = ? WHERE guild_id = ? AND user_id = ?')
          .run(newRobberBal, now, guild.id, interaction.user.id)
        ctx.db
          .prepare('UPDATE economy SET balance = ? WHERE guild_id = ? AND user_id = ?')
          .run(newVictimBal, guild.id, target.id)

        const embed = new EmbedBuilder()
          .setColor(0x2ecc71)
          .setTitle('🦹 Heist Successful!')
          .setDescription(
            `You snuck away with **${stolen.toLocaleString()}** coins from ${target}!\nYour new balance: **${newRobberBal.toLocaleString()}** coins.`,
          )
          .setTimestamp()

        await interaction.reply({ embeds: [embed] })
        return
      }

      const fine = Math.min(robber.balance, Math.max(25, Math.floor(robber.balance * 0.15)))
      const newRobberBal = robber.balance - fine

      ctx.db
        .prepare('UPDATE economy SET balance = ?, last_rob = ? WHERE guild_id = ? AND user_id = ?')
        .run(newRobberBal, now, guild.id, interaction.user.id)

      const embed = new EmbedBuilder()
        .setColor(0xe74c3c)
        .setTitle('🚨 Busted!')
        .setDescription(
          `You got caught trying to rob ${target} and paid a fine of **${fine.toLocaleString()}** coins!\nYour new balance: **${newRobberBal.toLocaleString()}** coins.`,
        )
        .setTimestamp()

      await interaction.reply({ embeds: [embed] })
    },
  },

  // 8. /coinflip
  {
    data: new SlashCommandBuilder()
      .setName('coinflip')
      .setDescription('Bet coins on a coin flip')
      .addStringOption((opt) =>
        opt
          .setName('choice')
          .setDescription('Heads or tails')
          .setRequired(true)
          .addChoices(
            { name: 'Heads', value: 'heads' },
            { name: 'Tails', value: 'tails' },
          ),
      )
      .addIntegerOption((opt) =>
        opt
          .setName('bet')
          .setDescription('Amount of coins to bet')
          .setRequired(true)
          .setMinValue(1),
      ),
    async execute(interaction, ctx) {
      const guild = await requireGuild(interaction)
      if (!guild) return

      const choice = interaction.options.getString('choice', true)
      const bet = interaction.options.getInteger('bet', true)
      const row = getEconomy(ctx.db, guild.id, interaction.user.id)

      if (row.balance < bet) {
        await interaction.reply({
          content: `Insufficient funds! You only have **${row.balance.toLocaleString()}** coins.`,
          flags: MessageFlags.Ephemeral,
        })
        return
      }

      const result = Math.random() < 0.5 ? 'heads' : 'tails'
      const won = result === choice
      const newBalance = won ? row.balance + bet : row.balance - bet

      ctx.db
        .prepare('UPDATE economy SET balance = ? WHERE guild_id = ? AND user_id = ?')
        .run(newBalance, guild.id, interaction.user.id)

      const embed = new EmbedBuilder()
        .setColor(won ? 0x2ecc71 : 0xe74c3c)
        .setTitle(`🪙 Coinflip — ${result.toUpperCase()}!`)
        .setDescription(
          won
            ? `You guessed **${choice}** and won **${bet.toLocaleString()}** coins!`
            : `You guessed **${choice}** and lost **${bet.toLocaleString()}** coins.`,
        )
        .addFields({ name: 'New Balance', value: `${newBalance.toLocaleString()} coins` })
        .setTimestamp()

      await interaction.reply({ embeds: [embed] })
    },
  },

  // 9. /slots
  {
    data: new SlashCommandBuilder()
      .setName('slots')
      .setDescription('Spin the 3-reel emoji slot machine')
      .addIntegerOption((opt) =>
        opt
          .setName('bet')
          .setDescription('Amount of coins to bet')
          .setRequired(true)
          .setMinValue(1),
      ),
    async execute(interaction, ctx) {
      const guild = await requireGuild(interaction)
      if (!guild) return

      const bet = interaction.options.getInteger('bet', true)
      const row = getEconomy(ctx.db, guild.id, interaction.user.id)

      if (row.balance < bet) {
        await interaction.reply({
          content: `Insufficient funds! You only have **${row.balance.toLocaleString()}** coins.`,
          flags: MessageFlags.Ephemeral,
        })
        return
      }

      const r1 = SLOT_SYMBOLS[randomInt(0, SLOT_SYMBOLS.length - 1)]
      const r2 = SLOT_SYMBOLS[randomInt(0, SLOT_SYMBOLS.length - 1)]
      const r3 = SLOT_SYMBOLS[randomInt(0, SLOT_SYMBOLS.length - 1)]

      let multiplier = 0
      if (r1 === r2 && r2 === r3) {
        if (r1 === '💎') multiplier = 10
        else if (r1 === '7️⃣') multiplier = 7
        else multiplier = 4
      } else if (r1 === r2 || r2 === r3 || r1 === r3) {
        multiplier = 1.5
      }

      const payout = Math.floor(bet * multiplier)
      const net = payout - bet
      const newBalance = row.balance + net

      ctx.db
        .prepare('UPDATE economy SET balance = ? WHERE guild_id = ? AND user_id = ?')
        .run(newBalance, guild.id, interaction.user.id)

      const embed = new EmbedBuilder()
        .setColor(net >= 0 ? 0xf1c40f : 0xe74c3c)
        .setTitle('🎰 Slot Machine')
        .setDescription(
          `╔═══════════╗\n║  ${r1} │ ${r2} │ ${r3}  ║\n╚═══════════╝\n\n` +
            (multiplier > 0
              ? `🎉 **${multiplier}x Win!** You won **${payout.toLocaleString()}** coins (net **+${net.toLocaleString()}**).`
              : `No match — you lost **${bet.toLocaleString()}** coins.`),
        )
        .addFields({ name: 'New Balance', value: `${newBalance.toLocaleString()} coins` })
        .setTimestamp()

      await interaction.reply({ embeds: [embed] })
    },
  },

  // 10a. /shop
  {
    data: new SlashCommandBuilder()
      .setName('shop')
      .setDescription('Browse items available in the server shop'),
    async execute(interaction) {
      const embed = new EmbedBuilder()
        .setColor(0x9b59b6)
        .setTitle('🛒 Server Shop')
        .setDescription('Use `/buy <item>` to purchase any item below.')
        .addFields(
          SHOP_ITEMS.map((item) => ({
            name: `${item.emoji} ${item.name} — ${item.price.toLocaleString()} coins`,
            value: item.description,
          })),
        )
        .setTimestamp()

      await interaction.reply({ embeds: [embed] })
    },
  },

  // 10b. /buy
  {
    data: new SlashCommandBuilder()
      .setName('buy')
      .setDescription('Buy an item from the server shop')
      .addStringOption((opt) =>
        opt
          .setName('item')
          .setDescription('Item to buy')
          .setRequired(true)
          .addChoices(
            ...SHOP_ITEMS.map((item) => ({
              name: `${item.name} (${item.price} coins)`,
              value: item.id,
            })),
          ),
      ),
    async execute(interaction, ctx) {
      const guild = await requireGuild(interaction)
      if (!guild) return

      const itemId = interaction.options.getString('item', true)
      const item = SHOP_ITEMS.find((i) => i.id === itemId)
      if (!item) {
        await interaction.reply({
          content: 'Item not found in shop.',
          flags: MessageFlags.Ephemeral,
        })
        return
      }

      const row = getEconomy(ctx.db, guild.id, interaction.user.id)
      if (row.balance < item.price) {
        await interaction.reply({
          content: `You need **${item.price.toLocaleString()}** coins to buy **${item.name}**, but you only have **${row.balance.toLocaleString()}** coins.`,
          flags: MessageFlags.Ephemeral,
        })
        return
      }

      const inv = parseInventory(row.inventory)
      inv.push(item.name)
      const newBalance = row.balance - item.price

      ctx.db
        .prepare('UPDATE economy SET balance = ?, inventory = ? WHERE guild_id = ? AND user_id = ?')
        .run(newBalance, JSON.stringify(inv), guild.id, interaction.user.id)

      const embed = new EmbedBuilder()
        .setColor(0x2ecc71)
        .setTitle('🛍️ Purchase Successful!')
        .setDescription(
          `You bought ${item.emoji} **${item.name}** for **${item.price.toLocaleString()}** coins!\nRemaining balance: **${newBalance.toLocaleString()}** coins.`,
        )
        .setTimestamp()

      await interaction.reply({ embeds: [embed] })
    },
  },

  // 10c. /inventory
  {
    data: new SlashCommandBuilder()
      .setName('inventory')
      .setDescription('View your or another user\'s inventory')
      .addUserOption((opt) =>
        opt.setName('user').setDescription('User to inspect').setRequired(false),
      ),
    async execute(interaction, ctx) {
      const guild = await requireGuild(interaction)
      if (!guild) return

      const target = interaction.options.getUser('user') ?? interaction.user
      const row = getEconomy(ctx.db, guild.id, target.id)
      const inv = parseInventory(row.inventory)

      const counts = new Map<string, number>()
      for (const name of inv) {
        counts.set(name, (counts.get(name) ?? 0) + 1)
      }

      const lines = Array.from(counts.entries()).map(([name, qty]) => {
        const shopItem = SHOP_ITEMS.find((i) => i.name === name)
        const emoji = shopItem?.emoji ?? '🎒'
        return `${emoji} **${name}** ×${qty}`
      })

      const embed = new EmbedBuilder()
        .setColor(0x9b59b6)
        .setTitle(`🎒 ${target.username}'s Inventory`)
        .setThumbnail(target.displayAvatarURL())
        .setDescription(lines.length > 0 ? lines.join('\n') : 'Inventory is empty. Visit `/shop`!')
        .setTimestamp()

      await interaction.reply({ embeds: [embed] })
    },
  },

  // 11. /8ball
  {
    data: new SlashCommandBuilder()
      .setName('8ball')
      .setDescription('Ask the magic 8-ball a question')
      .addStringOption((opt) =>
        opt.setName('question').setDescription('Your question').setRequired(true),
      ),
    async execute(interaction) {
      const question = interaction.options.getString('question', true)
      const answer = EIGHT_BALL_ANSWERS[randomInt(0, EIGHT_BALL_ANSWERS.length - 1)]

      const embed = new EmbedBuilder()
        .setColor(0x2c3e50)
        .setTitle('🎱 Magic 8-Ball')
        .addFields(
          { name: 'Question', value: question },
          { name: 'Answer', value: answer },
        )
        .setTimestamp()

      await interaction.reply({ embeds: [embed] })
    },
  },

  // 12. /poll
  {
    data: new SlashCommandBuilder()
      .setName('poll')
      .setDescription('Create a reaction poll')
      .addStringOption((opt) =>
        opt.setName('question').setDescription('Poll question').setRequired(true),
      )
      .addStringOption((opt) =>
        opt.setName('option1').setDescription('First option').setRequired(true),
      )
      .addStringOption((opt) =>
        opt.setName('option2').setDescription('Second option').setRequired(true),
      )
      .addStringOption((opt) =>
        opt.setName('option3').setDescription('Third option').setRequired(false),
      )
      .addStringOption((opt) =>
        opt.setName('option4').setDescription('Fourth option').setRequired(false),
      ),
    async execute(interaction) {
      const question = interaction.options.getString('question', true)
      const options = [
        interaction.options.getString('option1', true),
        interaction.options.getString('option2', true),
        interaction.options.getString('option3'),
        interaction.options.getString('option4'),
      ].filter((opt): opt is string => Boolean(opt))

      const embed = new EmbedBuilder()
        .setColor(0x5865f2)
        .setTitle(`📊 ${question}`)
        .setDescription(options.map((opt, idx) => `${POLL_EMOJIS[idx]} ${opt}`).join('\n\n'))
        .setFooter({ text: `Poll by ${interaction.user.username}` })
        .setTimestamp()

      const response = await interaction.reply({ embeds: [embed], withResponse: true })
      const msg = response.resource?.message
      if (msg) {
        for (let i = 0; i < options.length; i++) {
          try {
            await msg.react(POLL_EMOJIS[i])
          } catch {
            // Ignore missing reaction permissions
          }
        }
      }
    },
  },

  // 13. /rps
  {
    data: new SlashCommandBuilder()
      .setName('rps')
      .setDescription('Play Rock, Paper, Scissors against the bot')
      .addStringOption((opt) =>
        opt
          .setName('choice')
          .setDescription('Your move')
          .setRequired(true)
          .addChoices(
            { name: 'Rock 🪨', value: 'rock' },
            { name: 'Paper 📄', value: 'paper' },
            { name: 'Scissors ✂️', value: 'scissors' },
          ),
      ),
    async execute(interaction) {
      const userChoice = interaction.options.getString('choice', true) as
        | 'rock'
        | 'paper'
        | 'scissors'
      const moves = ['rock', 'paper', 'scissors'] as const
      const botChoice = moves[randomInt(0, 2)]
      const emojis: Record<'rock' | 'paper' | 'scissors', string> = {
        rock: '🪨',
        paper: '📄',
        scissors: '✂️',
      }

      let outcome: string
      let color: number
      if (userChoice === botChoice) {
        outcome = "It's a tie!"
        color = 0x95a5a6
      } else if (
        (userChoice === 'rock' && botChoice === 'scissors') ||
        (userChoice === 'paper' && botChoice === 'rock') ||
        (userChoice === 'scissors' && botChoice === 'paper')
      ) {
        outcome = 'You win! 🎉'
        color = 0x2ecc71
      } else {
        outcome = 'I win! 🤖'
        color = 0xe74c3c
      }

      const embed = new EmbedBuilder()
        .setColor(color)
        .setTitle('✊ Rock, Paper, Scissors')
        .addFields(
          { name: 'You', value: `${emojis[userChoice]} ${userChoice}`, inline: true },
          { name: 'Bot', value: `${emojis[botChoice]} ${botChoice}`, inline: true },
          { name: 'Result', value: outcome },
        )
        .setTimestamp()

      await interaction.reply({ embeds: [embed] })
    },
  },

  // 14. /roll
  {
    data: new SlashCommandBuilder()
      .setName('roll')
      .setDescription('Roll a dice (default 6 sides)')
      .addIntegerOption((opt) =>
        opt
          .setName('sides')
          .setDescription('Number of sides (2-1000)')
          .setRequired(false)
          .setMinValue(2)
          .setMaxValue(1000),
      ),
    async execute(interaction) {
      const sides = interaction.options.getInteger('sides') ?? 6
      const result = randomInt(1, sides)

      const embed = new EmbedBuilder()
        .setColor(0x3498db)
        .setTitle('🎲 Dice Roll')
        .setDescription(`You rolled a **${result}** (d${sides}).`)
        .setTimestamp()

      await interaction.reply({ embeds: [embed] })
    },
  },

  // 15. /choose
  {
    data: new SlashCommandBuilder()
      .setName('choose')
      .setDescription('Pick a random option from a comma-separated list')
      .addStringOption((opt) =>
        opt
          .setName('options')
          .setDescription('Comma-separated options (e.g. pizza, sushi, tacos)')
          .setRequired(true),
      ),
    async execute(interaction) {
      const raw = interaction.options.getString('options', true)
      const options = raw
        .split(',')
        .map((s) => s.trim())
        .filter((s) => s.length > 0)

      if (options.length < 2) {
        await interaction.reply({
          content: 'Please provide at least two comma-separated options.',
          flags: MessageFlags.Ephemeral,
        })
        return
      }

      const pick = options[randomInt(0, options.length - 1)]

      const embed = new EmbedBuilder()
        .setColor(0x1abc9c)
        .setTitle('🤔 Decision Maker')
        .setDescription(`I choose: **${pick}**`)
        .setFooter({ text: `From ${options.length} options` })
        .setTimestamp()

      await interaction.reply({ embeds: [embed] })
    },
  },

  // 16. /ship
  {
    data: new SlashCommandBuilder()
      .setName('ship')
      .setDescription('Calculate the compatibility meter between two users')
      .addUserOption((opt) =>
        opt.setName('user1').setDescription('First user').setRequired(true),
      )
      .addUserOption((opt) =>
        opt.setName('user2').setDescription('Second user').setRequired(true),
      ),
    async execute(interaction) {
      const user1 = interaction.options.getUser('user1', true)
      const user2 = interaction.options.getUser('user2', true)

      const pair = [user1.id, user2.id].sort().join(':')
      let hash = 0
      for (let i = 0; i < pair.length; i++) {
        hash = (hash * 31 + pair.charCodeAt(i)) % 101
      }
      const score = hash
      const bar = progressBar(score, 100, 12)

      let verdict: string
      if (score >= 85) verdict = '💘 Soulmates!'
      else if (score >= 65) verdict = '💖 Great match!'
      else if (score >= 40) verdict = '💛 There is potential.'
      else if (score >= 20) verdict = '😬 A bit rocky...'
      else verdict = '💔 Better as friends.'

      const embed = new EmbedBuilder()
        .setColor(0xe91e63)
        .setTitle('💘 Ship Compatibility')
        .setDescription(
          `${user1} × ${user2}\n\n\`${bar}\` **${score}%**\n${verdict}`,
        )
        .setTimestamp()

      await interaction.reply({ embeds: [embed] })
    },
  },
]

export const economyFunFeature: FeatureModule = {
  name: 'economy-fun',
  commands,
  onMessage,
}
