import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  EmbedBuilder,
  PermissionFlagsBits,
  SlashCommandBuilder,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type GuildMember,
  type Message,
  type TextBasedChannel,
} from 'discord.js'
import type { DatabaseSync } from 'node:sqlite'
import type { BotCommand, BotContext, FeatureModule } from '../types.js'

// ---------------------------------------------------------------------------
// Constants & Shared Helpers
// ---------------------------------------------------------------------------

const DEFAULT_SITE_URL = 'https://abstracteducation.loan'

const ABSTRACT_MIRRORS = [
  'abstracteducation.loan',
  'antizionistleague.org',
  'amoreeducation.cc',
  'suki-is.best',
  'mathewteachesalgebra.site',
  'excellencelibrary.org',
] as const

const TRIVIA_REWARD = 75

function getSiteUrl(env: NodeJS.ProcessEnv): string {
  return (env.SITE_URL?.trim() || DEFAULT_SITE_URL).replace(/\/+$/, '')
}

function makeId(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
}

function formatDuration(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000))
  const days = Math.floor(totalSec / 86400)
  const hours = Math.floor((totalSec % 86400) / 3600)
  const minutes = Math.floor((totalSec % 3600) / 60)
  const seconds = totalSec % 60
  const parts: string[] = []
  if (days > 0) parts.push(`${days}d`)
  if (hours > 0 || parts.length > 0) parts.push(`${hours}h`)
  if (minutes > 0 || parts.length > 0) parts.push(`${minutes}m`)
  parts.push(`${seconds}s`)
  return parts.join(' ')
}

function getBalance(db: DatabaseSync, guildId: string, userId: string): number {
  db.prepare('INSERT OR IGNORE INTO economy (guild_id, user_id) VALUES (?, ?)').run(guildId, userId)
  const row = db
    .prepare('SELECT balance FROM economy WHERE guild_id = ? AND user_id = ?')
    .get(guildId, userId) as { balance: number } | undefined
  return row?.balance ?? 100
}

function addCoins(db: DatabaseSync, guildId: string, userId: string, delta: number): number {
  db.prepare('INSERT OR IGNORE INTO economy (guild_id, user_id) VALUES (?, ?)').run(guildId, userId)
  db.prepare(
    'UPDATE economy SET balance = MAX(0, balance + ?) WHERE guild_id = ? AND user_id = ?',
  ).run(delta, guildId, userId)
  return getBalance(db, guildId, userId)
}

function isSendableChannel(
  channel: TextBasedChannel | null | undefined,
): channel is Extract<TextBasedChannel, { send: (...args: never[]) => unknown }> {
  return Boolean(channel && 'send' in channel && typeof channel.send === 'function')
}

// ---------------------------------------------------------------------------
// In-Memory State
// ---------------------------------------------------------------------------

interface PendingDuel {
  id: string
  guildId: string
  challengerId: string
  opponentId: string
  bet: number
  createdAt: number
}

interface TriviaQuestion {
  category: string
  question: string
  choices: [string, string, string, string]
  answerIndex: number
}

interface ActiveTrivia {
  id: string
  guildId: string | null
  question: TriviaQuestion
  solved: boolean
  wrongUsers: Set<string>
}

interface CountingState {
  guildId: string
  channelId: string
  current: number
  highScore: number
  lastUserId: string | null
}

interface SuggestionVotes {
  up: Set<string>
  down: Set<string>
}

const pendingDuels = new Map<string, PendingDuel>()
const activeTrivias = new Map<string, ActiveTrivia>()
const countingCache = new Map<string, CountingState | null>()
const confessionCounters = new Map<string, number>()
const suggestionVotes = new Map<string, SuggestionVotes>()

let countingTableReady = false

function ensureCountingTable(db: DatabaseSync): void {
  if (countingTableReady) return
  db.exec(`
    CREATE TABLE IF NOT EXISTS counting (
      guild_id TEXT PRIMARY KEY,
      channel_id TEXT NOT NULL,
      current INTEGER NOT NULL DEFAULT 0,
      high_score INTEGER NOT NULL DEFAULT 0,
      last_user_id TEXT
    );
  `)
  countingTableReady = true
}

function getCountingState(db: DatabaseSync, guildId: string): CountingState | null {
  ensureCountingTable(db)
  if (countingCache.has(guildId)) {
    return countingCache.get(guildId) ?? null
  }
  const row = db
    .prepare(
      'SELECT guild_id, channel_id, current, high_score, last_user_id FROM counting WHERE guild_id = ?',
    )
    .get(guildId) as
    | {
        guild_id: string
        channel_id: string
        current: number
        high_score: number
        last_user_id: string | null
      }
    | undefined

  if (!row) {
    countingCache.set(guildId, null)
    return null
  }
  const state: CountingState = {
    guildId: row.guild_id,
    channelId: row.channel_id,
    current: row.current,
    highScore: row.high_score,
    lastUserId: row.last_user_id,
  }
  countingCache.set(guildId, state)
  return state
}

function saveCountingState(db: DatabaseSync, state: CountingState): void {
  ensureCountingTable(db)
  db.prepare(
    `INSERT INTO counting (guild_id, channel_id, current, high_score, last_user_id)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(guild_id) DO UPDATE SET
       channel_id = excluded.channel_id,
       current = excluded.current,
       high_score = excluded.high_score,
       last_user_id = excluded.last_user_id`,
  ).run(state.guildId, state.channelId, state.current, state.highScore, state.lastUserId)
  countingCache.set(state.guildId, state)
}

// ---------------------------------------------------------------------------
// Trivia Bank (24 questions)
// ---------------------------------------------------------------------------

const TRIVIA_BANK: readonly TriviaQuestion[] = [
  {
    category: 'Gaming',
    question: 'Which video game holds the record as the best-selling game of all time?',
    choices: ['Grand Theft Auto V', 'Minecraft', 'Tetris', 'Wii Sports'],
    answerIndex: 1,
  },
  {
    category: 'Gaming',
    question: 'In "The Legend of Zelda", what is the name of the main protagonist you play as?',
    choices: ['Zelda', 'Ganon', 'Link', 'Epona'],
    answerIndex: 2,
  },
  {
    category: 'Gaming',
    question: 'Which company developed the game engine "Unreal Engine"?',
    choices: ['Unity Technologies', 'Valve', 'Epic Games', 'Crytek'],
    answerIndex: 2,
  },
  {
    category: 'Gaming',
    question: 'What is the name of the fictional city where "Grand Theft Auto V" takes place?',
    choices: ['Liberty City', 'Vice City', 'Los Santos', 'San Fierro'],
    answerIndex: 2,
  },
  {
    category: 'Gaming',
    question: 'In "Among Us", what is the name of the original spaceship map?',
    choices: ['Polus', 'The Skeld', 'MIRA HQ', 'The Airship'],
    answerIndex: 1,
  },
  {
    category: 'Gaming',
    question: 'Which Pokémon is #001 in the National Pokédex?',
    choices: ['Pikachu', 'Charmander', 'Bulbasaur', 'Squirtle'],
    answerIndex: 2,
  },
  {
    category: 'Tech',
    question: 'What does "HTTP" stand for?',
    choices: [
      'HyperText Transfer Protocol',
      'High Tech Transmission Process',
      'Hyperlink Text Transport Path',
      'Host Transfer Terminal Protocol',
    ],
    answerIndex: 0,
  },
  {
    category: 'Tech',
    question: 'Which programming language was created by Brendan Eich in just 10 days in 1995?',
    choices: ['Python', 'JavaScript', 'Ruby', 'PHP'],
    answerIndex: 1,
  },
  {
    category: 'Tech',
    question: 'How many bits are in a single byte?',
    choices: ['4', '8', '16', '32'],
    answerIndex: 1,
  },
  {
    category: 'Tech',
    question: 'What is the default port number for HTTPS traffic?',
    choices: ['22', '80', '443', '8080'],
    answerIndex: 2,
  },
  {
    category: 'Tech',
    question: 'Who is the original creator of the Linux kernel?',
    choices: ['Richard Stallman', 'Ken Thompson', 'Linus Torvalds', 'Guido van Rossum'],
    answerIndex: 2,
  },
  {
    category: 'Tech',
    question: 'What does "SQL" stand for?',
    choices: [
      'Structured Query Language',
      'Simple Queue Logic',
      'System Quality Layer',
      'Sequential Query List',
    ],
    answerIndex: 0,
  },
  {
    category: 'Science',
    question: 'What is the chemical symbol for Gold?',
    choices: ['Gd', 'Ag', 'Au', 'Go'],
    answerIndex: 2,
  },
  {
    category: 'Science',
    question: 'Which planet in our solar system has the most confirmed moons?',
    choices: ['Jupiter', 'Saturn', 'Uranus', 'Neptune'],
    answerIndex: 1,
  },
  {
    category: 'Science',
    question: 'What is the powerhouse of the cell?',
    choices: ['Nucleus', 'Ribosome', 'Mitochondria', 'Golgi apparatus'],
    answerIndex: 2,
  },
  {
    category: 'Science',
    question: 'At what temperature are Celsius and Fahrenheit equal?',
    choices: ['0°', '-32°', '-40°', '-273°'],
    answerIndex: 2,
  },
  {
    category: 'Science',
    question: 'What gas makes up approximately 78% of Earth’s atmosphere?',
    choices: ['Oxygen', 'Carbon Dioxide', 'Nitrogen', 'Argon'],
    answerIndex: 2,
  },
  {
    category: 'Science',
    question: 'What is the fastest land animal on Earth?',
    choices: ['Pronghorn', 'Cheetah', 'Peregrine Falcon', 'Greyhound'],
    answerIndex: 1,
  },
  {
    category: 'Pop Culture',
    question: 'In "Star Wars", what is the name of Han Solo’s ship?',
    choices: ['Star Destroyer', 'Millennium Falcon', 'Slave I', 'X-Wing'],
    answerIndex: 1,
  },
  {
    category: 'Pop Culture',
    question: 'Which animated Studio Ghibli film won the Academy Award for Best Animated Feature in 2003?',
    choices: ['My Neighbor Totoro', 'Princess Mononoke', 'Spirited Away', 'Howl’s Moving Castle'],
    answerIndex: 2,
  },
  {
    category: 'Pop Culture',
    question: 'What is the name of the coffee shop in the TV show "Friends"?',
    choices: ['Central Perk', 'Java Joe’s', 'The Daily Grind', 'Monk’s Café'],
    answerIndex: 0,
  },
  {
    category: 'Pop Culture',
    question: 'Which artist released the hit album "Thriller" in 1982?',
    choices: ['Prince', 'Michael Jackson', 'Madonna', 'David Bowie'],
    answerIndex: 1,
  },
  {
    category: 'Pop Culture',
    question: 'In the Marvel Cinematic Universe, what is Thor’s hammer called?',
    choices: ['Stormbreaker', 'Mjolnir', 'Gungnir', 'Excalibur'],
    answerIndex: 1,
  },
  {
    category: 'Pop Culture',
    question: 'Which streaming platform produced "Stranger Things"?',
    choices: ['Hulu', 'Disney+', 'Netflix', 'Prime Video'],
    answerIndex: 2,
  },
]

const CHOICE_LABELS = ['A', 'B', 'C', 'D'] as const

// ---------------------------------------------------------------------------
// 1. Abstract Live Tools: /status, /mirrors, /cloudgames
// ---------------------------------------------------------------------------

const statusCommand: BotCommand = {
  data: new SlashCommandBuilder()
    .setName('status')
    .setDescription('Ping the Abstract site and check live HTTP status and latency'),
  async execute(interaction: ChatInputCommandInteraction, ctx: BotContext) {
    await interaction.deferReply()
    const siteUrl = getSiteUrl(ctx.env)
    const start = performance.now()
    try {
      const res = await fetch(siteUrl, {
        method: 'GET',
        redirect: 'follow',
        signal: AbortSignal.timeout(5000),
      })
      const latency = Math.round(performance.now() - start)
      const ok = res.ok
      const embed = new EmbedBuilder()
        .setTitle('Abstract Live Status')
        .setColor(ok ? 0x22c55e : 0xf59e0b)
        .setDescription(`Target: ${siteUrl}`)
        .addFields(
          { name: 'Status', value: ok ? '🟢 Online' : '🟡 Degraded', inline: true },
          { name: 'HTTP Code', value: `\`${res.status} ${res.statusText || 'OK'}\``, inline: true },
          { name: 'Latency', value: `\`${latency}ms\``, inline: true },
        )
        .setTimestamp()
      await interaction.editReply({ embeds: [embed] })
    } catch (err) {
      const latency = Math.round(performance.now() - start)
      const reason = err instanceof Error ? err.message : 'Request failed'
      const embed = new EmbedBuilder()
        .setTitle('Abstract Live Status')
        .setColor(0xef4444)
        .setDescription(`Target: ${siteUrl}`)
        .addFields(
          { name: 'Status', value: '🔴 Offline / Unreachable', inline: true },
          { name: 'Latency', value: `\`${latency}ms\``, inline: true },
          { name: 'Error', value: `\`${reason.slice(0, 200)}\``, inline: false },
        )
        .setTimestamp()
      await interaction.editReply({ embeds: [embed] })
    }
  },
}

const mirrorsCommand: BotCommand = {
  data: new SlashCommandBuilder()
    .setName('mirrors')
    .setDescription('Check all Abstract mirror domains in parallel'),
  async execute(interaction: ChatInputCommandInteraction) {
    await interaction.deferReply()

    const results = await Promise.all(
      ABSTRACT_MIRRORS.map(async (domain) => {
        const start = performance.now()
        try {
          const res = await fetch(`https://${domain}`, {
            method: 'HEAD',
            redirect: 'follow',
            signal: AbortSignal.timeout(4000),
          })
          const latency = Math.round(performance.now() - start)
          const online = res.status < 500
          return { domain, online, status: res.status, latency }
        } catch {
          const latency = Math.round(performance.now() - start)
          return { domain, online: false, status: null as number | null, latency }
        }
      }),
    )

    const onlineCount = results.filter((r) => r.online).length
    const lines = results.map((r) => {
      if (r.online) {
        return `🟢 **${r.domain}** — HTTP \`${r.status}\` • \`${r.latency}ms\``
      }
      return `🔴 **${r.domain}** — Offline (${r.status ? `HTTP \`${r.status}\`` : 'timeout/error'})`
    })

    const embed = new EmbedBuilder()
      .setTitle('Abstract Mirror Status')
      .setColor(onlineCount === results.length ? 0x22c55e : onlineCount > 0 ? 0xf59e0b : 0xef4444)
      .setDescription(lines.join('\n'))
      .setFooter({ text: `${onlineCount}/${results.length} mirrors online` })
      .setTimestamp()

    await interaction.editReply({ embeds: [embed] })
  },
}

interface CloudGameItem {
  name?: string
  title?: string
  category?: string
  genre?: string
  description?: string
}

const cloudGamesCommand: BotCommand = {
  data: new SlashCommandBuilder()
    .setName('cloudgames')
    .setDescription('Search Abstract cloud games catalog')
    .addStringOption((opt) =>
      opt.setName('query').setDescription('Optional search query').setRequired(false),
    ),
  async execute(interaction: ChatInputCommandInteraction, ctx: BotContext) {
    await interaction.deferReply()
    const query = interaction.options.getString('query')?.trim()
    const siteUrl = getSiteUrl(ctx.env)
    const endpoint = query
      ? `${siteUrl}/api/luna/games?q=${encodeURIComponent(query)}`
      : `${siteUrl}/api/luna/games`

    try {
      const res = await fetch(endpoint, { signal: AbortSignal.timeout(5000) })
      if (!res.ok) {
        await interaction.editReply(`Cloud games API returned HTTP \`${res.status}\`.`)
        return
      }
      const raw: unknown = await res.json()
      let list: CloudGameItem[] = []
      if (Array.isArray(raw)) {
        list = raw as CloudGameItem[]
      } else if (raw && typeof raw === 'object') {
        const obj = raw as Record<string, unknown>
        const candidate = obj.games ?? obj.results ?? obj.data
        if (Array.isArray(candidate)) {
          list = candidate as CloudGameItem[]
        }
      }

      if (list.length === 0) {
        await interaction.editReply(
          query ? `No cloud games found matching **${query}**.` : 'No cloud games returned.',
        )
        return
      }

      const top = list.slice(0, 10)
      const lines = top.map((game, i) => {
        const title = game.title || game.name || 'Untitled Game'
        const tag = game.category || game.genre
        return `**${i + 1}.** ${title}${tag ? ` — *${tag}*` : ''}`
      })

      const embed = new EmbedBuilder()
        .setTitle(query ? `Cloud Games: "${query}"` : 'Abstract Cloud Games')
        .setColor(0x6366f1)
        .setDescription(lines.join('\n'))
        .setFooter({ text: `Showing ${top.length} of ${list.length} games` })
        .setTimestamp()

      await interaction.editReply({ embeds: [embed] })
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unknown error'
      await interaction.editReply(`Failed to fetch cloud games: \`${msg.slice(0, 200)}\``)
    }
  },
}

// ---------------------------------------------------------------------------
// 2. PvP Coin Duel: /duel
// ---------------------------------------------------------------------------

const duelCommand: BotCommand = {
  data: new SlashCommandBuilder()
    .setName('duel')
    .setDescription('Challenge another member to a PvP coin duel')
    .addUserOption((opt) =>
      opt.setName('opponent').setDescription('The user to challenge').setRequired(true),
    )
    .addIntegerOption((opt) =>
      opt
        .setName('bet')
        .setDescription('Coins to wager (10 - 50000)')
        .setMinValue(10)
        .setMaxValue(50000)
        .setRequired(true),
    ),
  async execute(interaction: ChatInputCommandInteraction, ctx: BotContext) {
    if (!interaction.guildId) {
      await interaction.reply({ content: 'Duels can only be played in a server.', ephemeral: true })
      return
    }
    const opponent = interaction.options.getUser('opponent', true)
    const bet = interaction.options.getInteger('bet', true)

    if (opponent.id === interaction.user.id) {
      await interaction.reply({ content: 'You cannot duel yourself!', ephemeral: true })
      return
    }
    if (opponent.bot) {
      await interaction.reply({ content: 'You cannot duel a bot!', ephemeral: true })
      return
    }

    const challengerBal = getBalance(ctx.db, interaction.guildId, interaction.user.id)
    if (challengerBal < bet) {
      await interaction.reply({
        content: `You only have **${challengerBal.toLocaleString()}** coins — not enough for a **${bet.toLocaleString()}** coin bet.`,
        ephemeral: true,
      })
      return
    }

    const opponentBal = getBalance(ctx.db, interaction.guildId, opponent.id)
    if (opponentBal < bet) {
      await interaction.reply({
        content: `${opponent} only has **${opponentBal.toLocaleString()}** coins and cannot cover a **${bet.toLocaleString()}** coin bet.`,
        ephemeral: true,
      })
      return
    }

    const id = makeId()
    pendingDuels.set(id, {
      id,
      guildId: interaction.guildId,
      challengerId: interaction.user.id,
      opponentId: opponent.id,
      bet,
      createdAt: Date.now(),
    })

    const embed = new EmbedBuilder()
      .setTitle('⚔️ PvP Coin Duel Challenge!')
      .setColor(0xf59e0b)
      .setDescription(
        `${interaction.user} has challenged ${opponent} to a **3-round duel** for **${bet.toLocaleString()} coins**!\n\n` +
          `${opponent}, do you accept the challenge?`,
      )
      .setTimestamp()

    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(`duel:accept:${id}`)
        .setLabel('Accept Duel')
        .setStyle(ButtonStyle.Success)
        .setEmoji('⚔️'),
      new ButtonBuilder()
        .setCustomId(`duel:decline:${id}`)
        .setLabel('Decline')
        .setStyle(ButtonStyle.Danger)
        .setEmoji('🏳️'),
    )

    await interaction.reply({ content: `${opponent}`, embeds: [embed], components: [row] })
  },
}

function simulateDuel(challengerMention: string, opponentMention: string): {
  winner: 'challenger' | 'opponent'
  log: string[]
} {
  let hpA = 100
  let hpB = 100
  const log: string[] = []

  const rollAttack = (attacker: string, defender: string): { dmg: number; text: string } => {
    const roll = Math.random()
    if (roll < 0.18) {
      return { dmg: 0, text: `💨 ${defender} **dodged** ${attacker}'s strike!` }
    }
    if (roll > 0.78) {
      const dmg = Math.floor(Math.random() * 16) + 28
      return { dmg, text: `💥 **CRITICAL HIT!** ${attacker} blasts ${defender} for **${dmg}** DMG!` }
    }
    const dmg = Math.floor(Math.random() * 15) + 12
    return { dmg, text: `⚔️ ${attacker} strikes ${defender} for **${dmg}** DMG.` }
  }

  for (let round = 1; round <= 3; round++) {
    const aFirst = Math.random() < 0.5
    const hit1 = aFirst
      ? rollAttack(challengerMention, opponentMention)
      : rollAttack(opponentMention, challengerMention)
    if (aFirst) hpB = Math.max(0, hpB - hit1.dmg)
    else hpA = Math.max(0, hpA - hit1.dmg)

    const hit2 = aFirst
      ? rollAttack(opponentMention, challengerMention)
      : rollAttack(challengerMention, opponentMention)
    if (aFirst) hpA = Math.max(0, hpA - hit2.dmg)
    else hpB = Math.max(0, hpB - hit2.dmg)

    log.push(
      `**Round ${round}**\n${hit1.text}\n${hit2.text}\n*HP: ${challengerMention} \`${hpA}\` | ${opponentMention} \`${hpB}\`*`,
    )
  }

  const winner: 'challenger' | 'opponent' =
    hpA > hpB ? 'challenger' : hpB > hpA ? 'opponent' : Math.random() < 0.5 ? 'challenger' : 'opponent'
  const winnerMention = winner === 'challenger' ? challengerMention : opponentMention
  const loserMention = winner === 'challenger' ? opponentMention : challengerMention
  log.push(`🏆 **FINISHING BLOW!** ${winnerMention} overwhelms ${loserMention} and claims victory!`)

  return { winner, log }
}

// ---------------------------------------------------------------------------
// 3. Interactive Trivia: /trivia
// ---------------------------------------------------------------------------

function buildTriviaRow(id: string, trivia: TriviaQuestion, reveal = false): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    trivia.choices.map((choice, idx) => {
      const style = reveal
        ? idx === trivia.answerIndex
          ? ButtonStyle.Success
          : ButtonStyle.Secondary
        : ButtonStyle.Primary
      const label = `${CHOICE_LABELS[idx]}: ${choice}`.slice(0, 80)
      return new ButtonBuilder()
        .setCustomId(`trivia:ans:${id}:${idx}`)
        .setLabel(label)
        .setStyle(style)
        .setDisabled(reveal)
    }),
  )
}

const triviaCommand: BotCommand = {
  data: new SlashCommandBuilder()
    .setName('trivia')
    .setDescription(`Start an interactive trivia question (first correct answer wins ${TRIVIA_REWARD} coins)`),
  async execute(interaction: ChatInputCommandInteraction) {
    const question = TRIVIA_BANK[Math.floor(Math.random() * TRIVIA_BANK.length)]!
    const id = makeId()

    activeTrivias.set(id, {
      id,
      guildId: interaction.guildId,
      question,
      solved: false,
      wrongUsers: new Set(),
    })

    const embed = new EmbedBuilder()
      .setTitle(`🧠 Trivia — ${question.category}`)
      .setColor(0x8b5cf6)
      .setDescription(`**${question.question}**\n\nFirst person to click the right answer wins **${TRIVIA_REWARD} coins**!`)
      .setFooter({ text: 'One attempt per player' })

    await interaction.reply({
      embeds: [embed],
      components: [buildTriviaRow(id, question, false)],
    })
  },
}

// ---------------------------------------------------------------------------
// 4. Counting Game: /counting
// ---------------------------------------------------------------------------

const countingCommand: BotCommand = {
  data: new SlashCommandBuilder()
    .setName('counting')
    .setDescription('Configure or view the server counting game')
    .addSubcommand((sub) =>
      sub
        .setName('setup')
        .setDescription('Set the channel for the counting game')
        .addChannelOption((opt) =>
          opt
            .setName('channel')
            .setDescription('Text channel for counting')
            .addChannelTypes(ChannelType.GuildText)
            .setRequired(true),
        ),
    )
    .addSubcommand((sub) =>
      sub.setName('stats').setDescription('Show current count and high score'),
    ),
  async execute(interaction: ChatInputCommandInteraction, ctx: BotContext) {
    if (!interaction.guildId) {
      await interaction.reply({ content: 'Counting is only available in servers.', ephemeral: true })
      return
    }
    const sub = interaction.options.getSubcommand()

    if (sub === 'setup') {
      if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageChannels)) {
        await interaction.reply({
          content: 'You need the **Manage Channels** permission to set up counting.',
          ephemeral: true,
        })
        return
      }
      const channel = interaction.options.getChannel('channel', true)
      const existing = getCountingState(ctx.db, interaction.guildId)
      const next: CountingState = {
        guildId: interaction.guildId,
        channelId: channel.id,
        current: 0,
        highScore: existing?.highScore ?? 0,
        lastUserId: null,
      }
      saveCountingState(ctx.db, next)

      const embed = new EmbedBuilder()
        .setTitle('🔢 Counting Channel Configured')
        .setColor(0x22c55e)
        .setDescription(
          `Counting is now active in <#${channel.id}>!\nStart by typing **1**. No double-posting allowed!`,
        )
      await interaction.reply({ embeds: [embed] })
      return
    }

    const state = getCountingState(ctx.db, interaction.guildId)
    if (!state) {
      await interaction.reply({
        content: 'Counting is not set up yet. Use `/counting setup` to pick a channel!',
        ephemeral: true,
      })
      return
    }

    const embed = new EmbedBuilder()
      .setTitle('🔢 Counting Stats')
      .setColor(0x3b82f6)
      .addFields(
        { name: 'Channel', value: `<#${state.channelId}>`, inline: true },
        { name: 'Current Count', value: `**${state.current}**`, inline: true },
        { name: 'High Score', value: `🏆 **${state.highScore}**`, inline: true },
        {
          name: 'Last Counter',
          value: state.lastUserId ? `<@${state.lastUserId}>` : 'None yet',
          inline: false,
        },
      )
    await interaction.reply({ embeds: [embed] })
  },
}

// ---------------------------------------------------------------------------
// 5. Anonymous Confessions: /confess
// ---------------------------------------------------------------------------

const confessCommand: BotCommand = {
  data: new SlashCommandBuilder()
    .setName('confess')
    .setDescription('Post an anonymous numbered confession in this channel')
    .addStringOption((opt) =>
      opt
        .setName('message')
        .setDescription('Your anonymous confession')
        .setMaxLength(1500)
        .setRequired(true),
    ),
  async execute(interaction: ChatInputCommandInteraction) {
    const text = interaction.options.getString('message', true).trim()
    if (!isSendableChannel(interaction.channel)) {
      await interaction.reply({
        content: 'Cannot post confessions in this channel.',
        ephemeral: true,
      })
      return
    }

    const key = interaction.guildId ?? interaction.channelId
    const num = (confessionCounters.get(key) ?? 0) + 1
    confessionCounters.set(key, num)

    await interaction.reply({ content: 'Confession posted!', ephemeral: true })

    const embed = new EmbedBuilder()
      .setTitle(`🤫 Confession #${num}`)
      .setColor(0x6366f1)
      .setDescription(text)
      .setFooter({ text: 'Use /confess to submit anonymously' })
      .setTimestamp()

    await interaction.channel.send({ embeds: [embed] })
  },
}

// ---------------------------------------------------------------------------
// 6. Self-Assignable Button Role Menu: /rolepanel
// ---------------------------------------------------------------------------

const rolePanelCommand: BotCommand = {
  data: new SlashCommandBuilder()
    .setName('rolepanel')
    .setDescription('Create a self-assignable button role menu')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles)
    .addStringOption((opt) =>
      opt.setName('title').setDescription('Title for the role panel').setRequired(true),
    )
    .addRoleOption((opt) => opt.setName('role1').setDescription('Role 1').setRequired(true))
    .addRoleOption((opt) => opt.setName('role2').setDescription('Role 2').setRequired(false))
    .addRoleOption((opt) => opt.setName('role3').setDescription('Role 3').setRequired(false))
    .addRoleOption((opt) => opt.setName('role4').setDescription('Role 4').setRequired(false)),
  async execute(interaction: ChatInputCommandInteraction) {
    if (!interaction.guildId) {
      await interaction.reply({ content: 'Role panels can only be created in servers.', ephemeral: true })
      return
    }

    const title = interaction.options.getString('title', true)
    const roles = [
      interaction.options.getRole('role1', true),
      interaction.options.getRole('role2'),
      interaction.options.getRole('role3'),
      interaction.options.getRole('role4'),
    ].filter((r): r is NonNullable<typeof r> => r !== null)

    const uniqueRoles = Array.from(new Map(roles.map((r) => [r.id, r])).values())

    const embed = new EmbedBuilder()
      .setTitle(title)
      .setColor(0x0ea5e9)
      .setDescription(
        'Click a button below to add or remove a role:\n\n' +
          uniqueRoles.map((r) => `• <@&${r.id}>`).join('\n'),
      )

    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
      uniqueRoles.map((r) =>
        new ButtonBuilder()
          .setCustomId(`role:toggle:${r.id}`)
          .setLabel(r.name.slice(0, 80))
          .setStyle(ButtonStyle.Secondary),
      ),
    )

    await interaction.reply({ embeds: [embed], components: [row] })
  },
}

// ---------------------------------------------------------------------------
// 7. Suggestion Box with Live Voting: /suggest
// ---------------------------------------------------------------------------

function buildSuggestionRow(upCount: number, downCount: number): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId('suggest:up')
      .setLabel(`👍 ${upCount}`)
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId('suggest:down')
      .setLabel(`👎 ${downCount}`)
      .setStyle(ButtonStyle.Danger),
  )
}

const suggestCommand: BotCommand = {
  data: new SlashCommandBuilder()
    .setName('suggest')
    .setDescription('Submit a suggestion with live community voting')
    .addStringOption((opt) =>
      opt
        .setName('idea')
        .setDescription('Your suggestion')
        .setMaxLength(1500)
        .setRequired(true),
    ),
  async execute(interaction: ChatInputCommandInteraction, ctx: BotContext) {
    const idea = interaction.options.getString('idea', true).trim()

    let targetChannel: TextBasedChannel | null = interaction.channel
    const configuredId = ctx.env.SUGGESTIONS_CHANNEL_ID?.trim()
    if (configuredId) {
      const fetched = await ctx.client.channels.fetch(configuredId).catch(() => null)
      if (fetched && fetched.isTextBased()) {
        targetChannel = fetched
      }
    }

    if (!isSendableChannel(targetChannel)) {
      await interaction.reply({
        content: 'Could not find a text channel to post the suggestion.',
        ephemeral: true,
      })
      return
    }

    const embed = new EmbedBuilder()
      .setTitle('💡 New Suggestion')
      .setColor(0xfbbf24)
      .setDescription(idea)
      .setAuthor({
        name: interaction.user.tag,
        iconURL: interaction.user.displayAvatarURL(),
      })
      .setFooter({ text: 'Click a button below to vote (1 vote per user)' })
      .setTimestamp()

    const sent = await targetChannel.send({
      embeds: [embed],
      components: [buildSuggestionRow(0, 0)],
    })

    suggestionVotes.set(sent.id, { up: new Set(), down: new Set() })

    await interaction.reply({
      content:
        targetChannel.id === interaction.channelId
          ? 'Suggestion posted!'
          : `Suggestion posted in <#${targetChannel.id}>!`,
      ephemeral: true,
    })
  },
}

// ---------------------------------------------------------------------------
// 8. Bot Stats: /botstats
// ---------------------------------------------------------------------------

const botStatsCommand: BotCommand = {
  data: new SlashCommandBuilder()
    .setName('botstats')
    .setDescription('Display bot uptime, ping, server count, memory usage, and Node version'),
  async execute(interaction: ChatInputCommandInteraction, ctx: BotContext) {
    const mem = process.memoryUsage()
    const rssMb = (mem.rss / 1024 / 1024).toFixed(1)
    const heapMb = (mem.heapUsed / 1024 / 1024).toFixed(1)
    const uptime = formatDuration(ctx.client.uptime ?? process.uptime() * 1000)
    const ping = Math.max(0, Math.round(ctx.client.ws.ping))
    const servers = ctx.client.guilds.cache.size

    const embed = new EmbedBuilder()
      .setTitle('📊 Bot Statistics')
      .setColor(0x10b981)
      .addFields(
        { name: 'Uptime', value: `\`${uptime}\``, inline: true },
        { name: 'WebSocket Ping', value: `\`${ping}ms\``, inline: true },
        { name: 'Servers', value: `\`${servers}\``, inline: true },
        { name: 'Memory (Heap / RSS)', value: `\`${heapMb} MB / ${rssMb} MB\``, inline: true },
        { name: 'Node.js', value: `\`${process.version}\``, inline: true },
      )
      .setTimestamp()

    await interaction.reply({ embeds: [embed] })
  },
}

// ---------------------------------------------------------------------------
// Message Handler (Counting Game)
// ---------------------------------------------------------------------------

const RUINED_QUIPS = [
  'Math is hard, huh?',
  'And just like that, the streak is gone...',
  'Someone forgot how to count!',
  'Back to zero we go!',
]

async function onMessage(message: Message, ctx: BotContext): Promise<void> {
  if (message.author.bot || !message.guildId) return

  const state = getCountingState(ctx.db, message.guildId)
  if (!state || message.channelId !== state.channelId) return

  const match = message.content.trim().match(/^-?\d+/)
  if (!match) return

  const num = Number.parseInt(match[0], 10)
  if (Number.isNaN(num)) return

  const expected = state.current + 1
  const isDoublePost = state.lastUserId === message.author.id

  if (num === expected && !isDoublePost) {
    state.current = num
    state.lastUserId = message.author.id
    const isNewHigh = state.current > state.highScore
    if (isNewHigh) {
      state.highScore = state.current
    }
    saveCountingState(ctx.db, state)

    await message.react('✅').catch(() => {})
    if (isNewHigh) {
      await message.react('🎉').catch(() => {})
    }
    return
  }

  const prevCount = state.current
  state.current = 0
  state.lastUserId = null
  saveCountingState(ctx.db, state)

  await message.react('❌').catch(() => {})

  const reason = isDoublePost
    ? `${message.author} tried to count twice in a row!`
    : `${message.author} typed **${num}** instead of **${expected}**!`
  const quip = RUINED_QUIPS[Math.floor(Math.random() * RUINED_QUIPS.length)]!

  const embed = new EmbedBuilder()
    .setTitle('💥 Streak Ruined!')
    .setColor(0xef4444)
    .setDescription(`${reason}\n*${quip}*\n\nReached **${prevCount}** (High Score: **${state.highScore}**). Next number is **1**!`)

  if (isSendableChannel(message.channel)) {
    await message.channel.send({ embeds: [embed] }).catch(() => {})
  }
}

// ---------------------------------------------------------------------------
// Button Handler (Duel, Trivia, Role Panel, Suggestions)
// ---------------------------------------------------------------------------

async function onButton(interaction: ButtonInteraction, ctx: BotContext): Promise<boolean> {
  const id = interaction.customId

  // --- Duel Buttons ---
  if (id.startsWith('duel:accept:') || id.startsWith('duel:decline:')) {
    const [, action, duelId] = id.split(':')
    const duel = duelId ? pendingDuels.get(duelId) : undefined

    if (!duel) {
      await interaction.reply({ content: 'This duel has expired or already finished.', ephemeral: true })
      return true
    }

    if (action === 'decline') {
      if (interaction.user.id !== duel.opponentId && interaction.user.id !== duel.challengerId) {
        await interaction.reply({ content: 'Only the duel participants can decline.', ephemeral: true })
        return true
      }
      pendingDuels.delete(duel.id)
      const embed = new EmbedBuilder()
        .setTitle('🏳️ Duel Declined')
        .setColor(0x6b7280)
        .setDescription(`${interaction.user} declined the **${duel.bet.toLocaleString()} coin** duel.`)
      await interaction.update({ embeds: [embed], components: [] })
      return true
    }

    if (interaction.user.id !== duel.opponentId) {
      await interaction.reply({ content: 'Only the challenged opponent can accept this duel!', ephemeral: true })
      return true
    }

    const challengerBal = getBalance(ctx.db, duel.guildId, duel.challengerId)
    const opponentBal = getBalance(ctx.db, duel.guildId, duel.opponentId)
    if (challengerBal < duel.bet || opponentBal < duel.bet) {
      pendingDuels.delete(duel.id)
      await interaction.update({
        embeds: [
          new EmbedBuilder()
            .setTitle('❌ Duel Cancelled')
            .setColor(0xef4444)
            .setDescription('One of the players no longer has enough coins to cover the bet.'),
        ],
        components: [],
      })
      return true
    }

    pendingDuels.delete(duel.id)
    const challengerMention = `<@${duel.challengerId}>`
    const opponentMention = `<@${duel.opponentId}>`
    const { winner, log } = simulateDuel(challengerMention, opponentMention)

    const winnerId = winner === 'challenger' ? duel.challengerId : duel.opponentId
    const loserId = winner === 'challenger' ? duel.opponentId : duel.challengerId

    const winnerBal = addCoins(ctx.db, duel.guildId, winnerId, duel.bet)
    const loserBal = addCoins(ctx.db, duel.guildId, loserId, -duel.bet)

    const embed = new EmbedBuilder()
      .setTitle(`⚔️ Duel Complete — ${duel.bet.toLocaleString()} Coins!`)
      .setColor(0x22c55e)
      .setDescription(log.join('\n\n'))
      .addFields(
        { name: 'Winner', value: `<@${winnerId}> (+${duel.bet.toLocaleString()} → **${winnerBal.toLocaleString()}**)`, inline: true },
        { name: 'Loser', value: `<@${loserId}> (-${duel.bet.toLocaleString()} → **${loserBal.toLocaleString()}**)`, inline: true },
      )
      .setTimestamp()

    await interaction.update({ embeds: [embed], components: [] })
    return true
  }

  // --- Trivia Buttons ---
  if (id.startsWith('trivia:ans:')) {
    const [, , triviaId, idxStr] = id.split(':')
    const trivia = triviaId ? activeTrivias.get(triviaId) : undefined
    const chosenIndex = Number.parseInt(idxStr ?? '', 10)

    if (!trivia || trivia.solved) {
      await interaction.reply({ content: 'This trivia question has already been answered!', ephemeral: true })
      return true
    }

    if (trivia.wrongUsers.has(interaction.user.id)) {
      await interaction.reply({ content: 'You already guessed on this question!', ephemeral: true })
      return true
    }

    if (chosenIndex === trivia.question.answerIndex) {
      trivia.solved = true
      activeTrivias.delete(trivia.id)

      let rewardNote = ''
      if (trivia.guildId) {
        const newBal = addCoins(ctx.db, trivia.guildId, interaction.user.id, TRIVIA_REWARD)
        rewardNote = ` (+**${TRIVIA_REWARD} coins**, new balance: **${newBal.toLocaleString()}**)`
      }

      const embed = new EmbedBuilder()
        .setTitle(`🧠 Trivia — ${trivia.question.category} (Solved!)`)
        .setColor(0x22c55e)
        .setDescription(
          `**${trivia.question.question}**\n\n` +
            `✅ ${interaction.user} answered correctly: **${trivia.question.choices[trivia.question.answerIndex]}**${rewardNote}`,
        )

      await interaction.update({
        embeds: [embed],
        components: [buildTriviaRow(trivia.id, trivia.question, true)],
      })
      return true
    }

    trivia.wrongUsers.add(interaction.user.id)
    await interaction.reply({ content: '❌ Incorrect! Better luck next question.', ephemeral: true })
    return true
  }

  // --- Role Panel Buttons ---
  if (id.startsWith('role:toggle:')) {
    const roleId = id.slice('role:toggle:'.length)
    if (!interaction.guild || !interaction.member) {
      await interaction.reply({ content: 'This button only works inside a server.', ephemeral: true })
      return true
    }

    const member = (
      'roles' in interaction.member && 'add' in interaction.member.roles
        ? interaction.member
        : await interaction.guild.members.fetch(interaction.user.id).catch(() => null)
    ) as GuildMember | null

    if (!member) {
      await interaction.reply({ content: 'Could not resolve your server membership.', ephemeral: true })
      return true
    }

    try {
      if (member.roles.cache.has(roleId)) {
        await member.roles.remove(roleId)
        await interaction.reply({ content: `Removed <@&${roleId}> from your roles.`, ephemeral: true })
      } else {
        await member.roles.add(roleId)
        await interaction.reply({ content: `Added <@&${roleId}> to your roles!`, ephemeral: true })
      }
    } catch {
      await interaction.reply({
        content: 'I could not update that role. Make sure my role is higher than the target role and I have **Manage Roles**.',
        ephemeral: true,
      })
    }
    return true
  }

  // --- Suggestion Voting Buttons ---
  if (id === 'suggest:up' || id === 'suggest:down') {
    const msgId = interaction.message.id
    let votes = suggestionVotes.get(msgId)
    if (!votes) {
      votes = { up: new Set(), down: new Set() }
      suggestionVotes.set(msgId, votes)
    }

    const userId = interaction.user.id
    if (id === 'suggest:up') {
      if (votes.up.has(userId)) {
        votes.up.delete(userId)
      } else {
        votes.up.add(userId)
        votes.down.delete(userId)
      }
    } else {
      if (votes.down.has(userId)) {
        votes.down.delete(userId)
      } else {
        votes.down.add(userId)
        votes.up.delete(userId)
      }
    }

    await interaction.update({
      components: [buildSuggestionRow(votes.up.size, votes.down.size)],
    })
    return true
  }

  return false
}

// ---------------------------------------------------------------------------
// Export FeatureModule
// ---------------------------------------------------------------------------

const commands: BotCommand[] = [
  statusCommand,
  mirrorsCommand,
  cloudGamesCommand,
  duelCommand,
  triviaCommand,
  countingCommand,
  confessCommand,
  rolePanelCommand,
  suggestCommand,
  botStatsCommand,
]

export const uniqueCommunityFeature: FeatureModule = {
  name: 'unique-community',
  commands,
  onMessage,
  onButton,
}
