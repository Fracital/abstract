import type {
  ButtonInteraction,
  ChatInputCommandInteraction,
  Client,
  GuildMember,
  Message,
  PartialGuildMember,
  SlashCommandBuilder,
  SlashCommandOptionsOnlyBuilder,
  SlashCommandSubcommandsOnlyBuilder,
} from 'discord.js'
import type { DatabaseSync } from 'node:sqlite'

export type AnySlashBuilder =
  | SlashCommandBuilder
  | SlashCommandOptionsOnlyBuilder
  | SlashCommandSubcommandsOnlyBuilder

export type BotCommand = {
  data: AnySlashBuilder
  execute: (interaction: ChatInputCommandInteraction, ctx: BotContext) => Promise<void>
}

export type BotContext = {
  client: Client
  db: DatabaseSync
  env: NodeJS.ProcessEnv
}

export type FeatureModule = {
  name: string
  commands: BotCommand[]
  onMessage?: (message: Message, ctx: BotContext) => Promise<void>
  onMessageDelete?: (message: Message, ctx: BotContext) => Promise<void>
  onButton?: (interaction: ButtonInteraction, ctx: BotContext) => Promise<boolean>
  onMemberAdd?: (member: GuildMember, ctx: BotContext) => Promise<void>
  onMemberRemove?: (member: GuildMember | PartialGuildMember, ctx: BotContext) => Promise<void>
  onReady?: (ctx: BotContext) => void
}
