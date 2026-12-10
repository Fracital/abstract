# Abstract Discord Bot

All-in-one TypeScript (`discord.js` v14 + SQLite via `node:sqlite`) Discord bot with 50+ slash commands, interactive buttons, AutoMod, Economy, Leveling, Tickets, Giveaways, Mini-Games, and live Abstract site tools (no AI).

## Quick Start

```bash
cd discord-bot
cp .env.example .env
# Fill in DISCORD_TOKEN, DISCORD_CLIENT_ID, and optional DISCORD_GUILD_ID
npm install
npm start
```

> Enable **Server Members Intent** and **Message Content Intent** in the Discord Developer Portal → Bot → Privileged Gateway Intents.

## Features

- **Moderation & AutoMod:** `/ban`, `/kick`, `/timeout`, `/warn`, `/warnings`, `/clearwarnings`, `/purge`, `/slowmode`, `/lock`, `/unlock`, `/nick`, `/automod` (`status` / `toggle` / `modlog`), plus automatic anti-invite, anti-spam flood, and mass-mention protection.
- **Economy & Leveling:** Passive XP per message with level-up embeds, `/rank`, `/leaderboard`, `/balance`, `/daily`, `/work`, `/pay`, `/rob`, `/coinflip`, `/slots`, `/shop`, `/buy`, `/inventory`.
- **Unique Community & Mini-Games:**
  - `/duel` — PvP coin duels with Accept/Decline buttons and 3-round battle play-by-play
  - `/trivia` — Interactive 4-button trivia with coin rewards
  - `/counting` — Server counting game with high-score tracking and streak-break callouts
  - `/confess` — Anonymous numbered confessions
  - `/rolepanel` — Self-assignable button role menus
  - `/suggest` — Suggestion box with live upvote/downvote buttons
  - `/status`, `/mirrors`, `/cloudgames`, `/botstats` — Live Abstract mirror health & Luna Cloud Games search
- **Tickets, Giveaways & Utilities:** `/ticket-panel`, `/ticket-close` (with `.txt` transcript export), `/ticket-add`, `/giveaway` (`start` / `end` / `reroll`), `/remind`, `/afk`, `/snipe`, `/welcome-setup`, `/serverinfo`, `/userinfo`, `/avatar`, `/ping`, `/embed`, `/announce`, `/8ball`, `/poll`, `/rps`, `/roll`, `/choose`, `/ship`.
