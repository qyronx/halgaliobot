// HalGal Discord bot: /create <title> <players> [expansion]
//
// Opens a private HalGal friend room ahead of time (one websocket per
// command), replies publicly with the room's QR, a copy-code button and a
// game link, then hands the room to the command user when they join.
// The reply is deleted when the room times out (1h) or the bot's websocket
// drops.

import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  Client,
  EmbedBuilder,
  Events,
  GatewayIntentBits,
  MessageFlags,
  Routes,
} from "discord.js";
import { RoomSession } from "./roomSession.js";
import { Lifecycle } from "./lifecycle.js";
import { texts } from "./i18n.js";

const env = process.env;
const TOKEN = (env.DISCORD_TOKEN || "").trim();
const GAME_WS_URL = env.GAME_WS_URL || "wss://halgalio.onrender.com/ws";
const GAME_URL = env.GAME_URL || "https://qyronx.github.io/halgalio/";
const COMMAND_NAME = env.COMMAND_NAME || "create";
const BOT_NICKNAME = env.BOT_NICKNAME || "HalGalBot";
const ROOM_TIMEOUT_MS = Number(env.ROOM_TIMEOUT_MIN || 60) * 60_000;
const MAX_ROOMS = Number(env.MAX_ROOMS || 30);
// Interaction tokens (editReply/deleteReply) work for 15 minutes; after that
// the reply is edited/deleted as a normal channel message.
const TOKEN_LIFE_MS = 14 * 60_000;

const log = (...a) => console.log(new Date().toISOString(), ...a);

if (!TOKEN) {
  console.error("DISCORD_TOKEN is not set");
  process.exit(2); // fatal: the run script won't restart on this
}

const lifecycle = new Lifecycle({ roomTimeoutMs: ROOM_TIMEOUT_MS, log });
const client = new Client({ intents: [GatewayIntentBits.Guilds] });
const sessions = new Map(); // Discord user id -> { session, interaction, message, ... }
let shuttingDown = false;

// ------------------------------------------------------------- command

function commandDefinition() {
  const k = texts("ko");
  const e = texts("en");
  return {
    name: COMMAND_NAME,
    description: e.cmdDesc,
    description_localizations: { ko: k.cmdDesc },
    // Usable everywhere: servers that added the bot, DMs with it, and - when
    // a user adds the app to their account - any server or group DM.
    integration_types: [0, 1],
    contexts: [0, 1, 2],
    options: [
      {
        type: 3, // string
        name: "title",
        name_localizations: { ko: "방제목" },
        description: e.optTitle,
        description_localizations: { ko: k.optTitle },
        required: true,
        max_length: 24,
      },
      {
        type: 4, // integer
        name: "players",
        name_localizations: { ko: "인원수" },
        description: e.optPlayers,
        description_localizations: { ko: k.optPlayers },
        required: true,
        min_value: 2,
        max_value: 4,
      },
      {
        type: 5, // boolean
        name: "expansion",
        name_localizations: { ko: "확장모드" },
        description: e.optExpansion,
        description_localizations: { ko: k.optExpansion },
        required: false,
      },
    ],
  };
}

const isAlreadyHandled = (err) => err && (err.code === 40060 || err.code === 10062);

async function onCreate(interaction) {
  // Draining (the next run takes new commands) - let it answer.
  if (!lifecycle.acceptingNew()) {
    if (!lifecycle.draining) await safeReply(interaction, texts(interaction.locale).restarting);
    return;
  }
  const T = texts(interaction.locale);
  const userId = interaction.user.id;
  if (sessions.has(userId)) return safeReply(interaction, T.busyUser);
  if (sessions.size >= MAX_ROOMS) return safeReply(interaction, T.busyBot);

  // Acknowledge first: if another instance already took this command, stop
  // here before opening a room.
  try {
    await interaction.deferReply();
  } catch (err) {
    if (!isAlreadyHandled(err)) log("deferReply failed:", err.message);
    return;
  }
  if (sessions.has(userId)) {
    await interaction.editReply(T.busyUser).catch(() => {});
    return;
  }

  const owner = interaction.user.username;
  const title = interaction.options.getString("title", true).trim().slice(0, 24) || `${owner}'s room`;
  const players = interaction.options.getInteger("players", true);
  const expansion = interaction.options.getBoolean("expansion") ?? false;
  const deadline = lifecycle.roomDeadline(ROOM_TIMEOUT_MS);

  const session = new RoomSession({
    wsUrl: GAME_WS_URL,
    title,
    maxPlayers: players,
    expansion,
    ownerName: owner,
    botName: BOT_NICKNAME,
    timeoutMs: deadline - Date.now(),
    log: (m) => log(`[${owner}] ${m}`),
  });
  const entry = { session, interaction, message: null, createdAt: Date.now(), T };
  sessions.set(userId, entry);

  let room;
  try {
    room = await session.start();
  } catch (err) {
    log(`[${owner}] room creation failed: ${err.message}`);
    sessions.delete(userId);
    await interaction.editReply(T.failed).catch(() => {});
    setTimeout(() => interaction.deleteReply().catch(() => {}), 30_000);
    return;
  }
  log(`[${owner}] room ${room.roomId} open (${players}p, expansion ${expansion ? "on" : "off"})`);

  const link = `${GAME_URL}${GAME_URL.includes("?") ? "&" : "?"}join=${room.roomId}`;
  const embed = new EmbedBuilder()
    .setColor(0xf2c94c)
    .setTitle(T.title)
    .setURL(link)
    .setDescription(T.desc(owner))
    .addFields(
      { name: T.room, value: title, inline: true },
      { name: T.players, value: String(players), inline: true },
      { name: T.expansion, value: expansion ? T.on : T.off, inline: true },
      { name: T.code, value: "`" + room.roomId + "`" },
      { name: T.expires, value: `<t:${Math.floor(deadline / 1000)}:R>` },
    )
    .setImage("attachment://halgal-qr.png");
  const buttons = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`hgcode:${room.roomId}`).setLabel(T.copy).setEmoji("📋").setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setLabel(T.open).setEmoji("🎮").setStyle(ButtonStyle.Link).setURL(link),
  );

  try {
    entry.message = await interaction.editReply({
      embeds: [embed],
      components: [buttons],
      files: [new AttachmentBuilder(room.qrPng, { name: "halgal-qr.png" })],
    });
  } catch (err) {
    log(`[${owner}] couldn't post the reply: ${err.message}`);
    sessions.delete(userId);
    session.stop("closed");
    return;
  }

  session.once("handoff", async (p) => {
    sessions.delete(userId);
    log(`[${owner}] handed off to ${p ? p.nickname : owner}`);
    await markHandedOff(entry, p ? p.nickname : owner);
  });
  session.once("end", async (reason) => {
    sessions.delete(userId);
    log(`[${owner}] room ended (${reason}), deleting reply`);
    await deleteReply(entry);
  });
}

async function onCopyButton(interaction) {
  const code = interaction.customId.slice("hgcode:".length);
  const T = texts(interaction.locale);
  // The code alone as the message text, so "Copy Text" copies just the code.
  await interaction
    .reply({
      content: code,
      embeds: [new EmbedBuilder().setColor(0x2b2d31).setDescription(T.copyHint)],
      flags: MessageFlags.Ephemeral,
    })
    .catch((err) => {
      if (!isAlreadyHandled(err)) log("copy button reply failed:", err.message);
    });
}

async function safeReply(interaction, content) {
  await interaction.reply({ content, flags: MessageFlags.Ephemeral }).catch((err) => {
    if (!isAlreadyHandled(err)) log("reply failed:", err.message);
  });
}

// ------------------------------------------------- reply edit / delete

async function deleteReply(entry) {
  const { interaction, message, createdAt } = entry;
  if (Date.now() - createdAt < TOKEN_LIFE_MS) {
    try {
      await interaction.deleteReply();
      return;
    } catch (err) {
      if (err.code === 10008) return; // already gone
    }
  }
  if (!message) return;
  try {
    await client.rest.delete(Routes.channelMessage(message.channelId, message.id));
  } catch (err) {
    if (err.code !== 10008) log(`couldn't delete reply ${message.id}: ${err.message}`);
  }
}

async function markHandedOff(entry, ownerNick) {
  const { interaction, message, createdAt, T } = entry;
  if (!message || !message.embeds[0]) return;
  const old = message.embeds[0];
  const embed = EmbedBuilder.from(old)
    .setColor(0x3ba55d)
    .setDescription(T.handedOff(ownerNick))
    .setFields((old.fields || []).filter((f) => f.name !== T.expires));
  try {
    if (Date.now() - createdAt < TOKEN_LIFE_MS) await interaction.editReply({ embeds: [embed] });
    else await client.rest.patch(Routes.channelMessage(message.channelId, message.id), { body: { embeds: [embed.toJSON()] } });
  } catch (err) {
    log(`couldn't update reply ${message.id}: ${err.message}`);
  }
}

// --------------------------------------------------------------- wiring

client.on(Events.InteractionCreate, async (interaction) => {
  if (shuttingDown) return;
  try {
    if (interaction.isChatInputCommand() && interaction.commandName === COMMAND_NAME) await onCreate(interaction);
    else if (interaction.isButton() && interaction.customId.startsWith("hgcode:")) await onCopyButton(interaction);
  } catch (err) {
    log("interaction error:", err);
  }
});

client.once(Events.ClientReady, async (c) => {
  log(`logged in as ${c.user.tag}`);
  try {
    await c.application.commands.set([commandDefinition()]);
    log(`/${COMMAND_NAME} registered`);
  } catch (err) {
    log("command registration failed:", err.message);
  }
  if (Number.isFinite(lifecycle.hardStop)) log(`this run ends by ${new Date(lifecycle.hardStop).toISOString()}`);
  setInterval(async () => {
    if ((await lifecycle.tick(sessions.size)) === "exit") shutdown("planned handoff");
  }, 30_000);
});

async function shutdown(why) {
  if (shuttingDown) return;
  shuttingDown = true;
  log(`shutting down: ${why}`);
  const open = [...sessions.values()];
  sessions.clear();
  for (const e of open) {
    e.session.removeAllListeners();
    e.session.stop("closed");
  }
  await Promise.allSettled(open.map(deleteReply));
  await client.destroy();
  process.exit(0);
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("unhandledRejection", (err) => log("unhandled rejection:", err));

client.login(TOKEN).catch((err) => {
  console.error("login failed:", err.message);
  // Bad token: no point restarting.
  process.exit(err.code === "TokenInvalid" ? 2 : 1);
});
