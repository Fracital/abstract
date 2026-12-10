import 'dotenv/config'
import {
  ActivityType,
  Client,
  Events,
  GatewayIntentBits,
  Partials,
  REST,
  Routes,
} from 'discord.js'
import { openDb } from './db.js'
import { economyFunFeature } from './features/economy-fun.js'
import { moderationFeature } from './features/moderation.js'
import { uniqueCommunityFeature } from './features/unique-community.js'
import { utilityCommunityFeature } from './features/utility-community.js'
import type { BotCommand, BotContext, FeatureModule } from './types.js'

const token = process.env.DISCORD_TOKEN?.trim()
const clientId = process.env.DISCORD_CLIENT_ID?.trim()
const guildId = process.env.DISCORD_GUILD_ID?.trim()

if (!token || !clientId) {
  console.error('Missing DISCORD_TOKEN or DISCORD_CLIENT_ID in discord-bot/.env')
  process.exit(1)
}

const features: FeatureModule[] = [
  moderationFeature,
  economyFunFeature,
  utilityCommunityFeature,
  uniqueCommunityFeature,
]

const commandMap = new Map<string, BotCommand>()
for (const feature of features) {
  for (const cmd of feature.commands) {
    commandMap.set(cmd.data.name, cmd)
  }
}

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildMessageReactions,
  ],
  partials: [Partials.Message, Partials.Channel, Partials.GuildMember],
})

const db = openDb()
const ctx: BotContext = { client, db, env: process.env }

async function registerCommands() {
  const rest = new REST({ version: '10' }).setToken(token!)
  const body = [...commandMap.values()].map((cmd) => cmd.data.toJSON())
  if (guildId) {
    await rest.put(Routes.applicationGuildCommands(clientId!, guildId), { body })
    console.log(`Synced ${body.length} guild slash commands to ${guildId}`)
  } else {
    await rest.put(Routes.applicationCommands(clientId!), { body })
    console.log(`Synced ${body.length} global slash commands`)
  }
}

client.once(Events.ClientReady, async (readyClient) => {
  console.log(`Logged in as ${readyClient.user.tag} (${commandMap.size} commands loaded)`)
  readyClient.user.setPresence({
    status: 'online',
    activities: [{ name: 'abstracteducation.loan', type: ActivityType.Watching }],
  })
  try {
    await registerCommands()
  } catch (err) {
    console.error('Failed to register slash commands:', err)
  }
  for (const feature of features) {
    feature.onReady?.(ctx)
  }
})

client.on(Events.InteractionCreate, async (interaction) => {
  try {
    if (interaction.isChatInputCommand()) {
      const cmd = commandMap.get(interaction.commandName)
      if (!cmd) return
      await cmd.execute(interaction, ctx)
      return
    }
    if (interaction.isButton()) {
      for (const feature of features) {
        if (feature.onButton && (await feature.onButton(interaction, ctx))) return
      }
    }
  } catch (err) {
    console.error('Interaction error:', err)
    const content = 'Something went wrong running that action.'
    if (interaction.isRepliable()) {
      if (interaction.replied || interaction.deferred) {
        await interaction.followUp({ content, ephemeral: true }).catch(() => {})
      } else {
        await interaction.reply({ content, ephemeral: true }).catch(() => {})
      }
    }
  }
})

client.on(Events.MessageCreate, async (message) => {
  if (message.author.bot) return
  for (const feature of features) {
    try {
      await feature.onMessage?.(message, ctx)
    } catch (err) {
      console.error(`[${feature.name}] onMessage error:`, err)
    }
  }
})

client.on(Events.MessageDelete, async (message) => {
  if (message.partial) return
  for (const feature of features) {
    try {
      await feature.onMessageDelete?.(message, ctx)
    } catch (err) {
      console.error(`[${feature.name}] onMessageDelete error:`, err)
    }
  }
})

client.on(Events.GuildMemberAdd, async (member) => {
  for (const feature of features) {
    try {
      await feature.onMemberAdd?.(member, ctx)
    } catch (err) {
      console.error(`[${feature.name}] onMemberAdd error:`, err)
    }
  }
})

client.on(Events.GuildMemberRemove, async (member) => {
  for (const feature of features) {
    try {
      await feature.onMemberRemove?.(member, ctx)
    } catch (err) {
      console.error(`[${feature.name}] onMemberRemove error:`, err)
    }
  }
})

void client.login(token)
