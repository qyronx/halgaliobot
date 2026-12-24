// One /create command = one RoomSession = one websocket to the HalGal server.
//
// The bot joins as a normal player, opens a private friend room (so it is the
// host), fetches the room's QR, then waits. As soon as a player whose
// nickname matches the command user's Discord username sits down AND who is
// logged in with Discord (the server's "verified" flag on the player, the
// check badge), the bot hands them the host role and leaves. A guest who
// merely typed the same nickname never gets host. Protocol: see the HalGal
// server's hub.go / messages.go (JSON text frames, {type, ...}).

import { EventEmitter } from "node:events";
import WebSocket from "ws";

const CONNECT_TIMEOUT_MS = 100_000; // Render's free plan can take ~1 min to wake up
const SILENCE_LIMIT_MS = 80_000; // server pings every 25s
const KEEPALIVE_MS = 4 * 60_000; // inbound traffic so a sleeping host never idles out
const HANDOFF_WAIT_MS = 3_000;

export const sameName = (a, b) =>
  String(a || "").trim().toLowerCase() === String(b || "").trim().toLowerCase();

// The server sets verified only when the player's name IS their Discord
// username from a signed Discord login, so name + verified = the real account.
export const isOwner = (p, ownerName) => !!p && p.verified === true && sameName(p.nickname, ownerName);

// Events:
//   "handoff" (owner)     - owner arrived, got host, bot left the room
//   "end"     (reason)    - session over without a handoff: "timeout" | "dropped" | "closed"
export class RoomSession extends EventEmitter {
  constructor({ wsUrl, title, maxPlayers, expansion, ownerName, botName, timeoutMs, log }) {
    super();
    this.wsUrl = wsUrl;
    this.title = title;
    this.maxPlayers = maxPlayers;
    this.expansion = expansion;
    this.ownerName = ownerName;
    this.botName = botName;
    this.timeoutMs = timeoutMs;
    this.log = log || (() => {});
    this.ws = null;
    this.myId = "";
    this.roomId = "";
    this.qrPng = null;
    this.finished = false;
    this.handingOff = false;
    this.lastHeard = Date.now();
    this.timers = [];
    this.warned = new Set(); // same-name players already told to log in with Discord
  }

  // Resolves with { roomId, qrPng } once the room exists and its QR arrived.
  start() {
    return new Promise((resolve, reject) => {
      this._resolveStart = resolve;
      this._rejectStart = reject;
      this._later(() => this._fail(new Error("connect timeout")), CONNECT_TIMEOUT_MS, "startTimer");

      const ws = new WebSocket(this.wsUrl, { handshakeTimeout: CONNECT_TIMEOUT_MS });
      this.ws = ws;
      ws.on("message", (data, isBinary) => {
        this.lastHeard = Date.now();
        if (isBinary) return;
        let msg;
        try {
          msg = JSON.parse(data.toString());
        } catch {
          return;
        }
        this._onMessage(msg);
      });
      ws.on("ping", () => (this.lastHeard = Date.now()));
      ws.on("pong", () => (this.lastHeard = Date.now()));
      ws.on("error", (err) => {
        if (!err.message) err = new Error(err.code || "connection failed");
        if (!this.roomId) this._fail(err);
        else this.log(`ws error: ${err.message}`);
      });
      ws.on("close", () => {
        if (!this.roomId) this._fail(new Error("connection closed"));
        else this._finish(this.handingOff ? null : "dropped");
      });
    });
  }

  // Ends the session (bot leaves; the room closes if nobody else is in it).
  stop(reason = "closed") {
    this._finish(reason);
  }

  _send(type, data) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify({ type, ...data }));
  }

  _later(fn, ms, name) {
    const t = setTimeout(fn, ms);
    this.timers.push(t);
    if (name) this[name] = t;
    return t;
  }

  _onMessage(msg) {
    switch (msg.type) {
      case "welcome":
        this.myId = msg.playerId;
        this._send("set_nickname", { nickname: this.botName });
        break;
      case "nickname_ack":
        if (!this.roomId) {
          this._send("create_room", {
            name: this.title,
            isPublic: false,
            maxPlayers: this.maxPlayers,
            expansion: this.expansion,
          });
        }
        break;
      case "sync":
        this._onSync(msg);
        break;
      case "room_qr":
        if (!this.qrPng && msg.roomId === this.roomId && typeof msg.png === "string") {
          this.qrPng = Buffer.from(msg.png, "base64");
          this._ready();
        }
        break;
      case "kicked":
      case "left_room":
        if (!this.handingOff) this._finish("dropped");
        break;
      case "error":
        this.log(`server error: ${msg.message}`);
        if (!this.roomId) this._fail(new Error(msg.message || "server error"));
        break;
    }
  }

  _ready() {
    clearTimeout(this.startTimer);
    this._later(() => this._finish("timeout"), this.timeoutMs);
    const watchdog = setInterval(() => {
      if (Date.now() - this.lastHeard > SILENCE_LIMIT_MS) {
        this.log("server went silent, dropping");
        this.ws.terminate();
      }
    }, 10_000);
    const keepalive = setInterval(() => this._send("list_rooms"), KEEPALIVE_MS);
    this.intervals = [watchdog, keepalive];
    this.readyAt = Date.now();
    const resolve = this._resolveStart;
    this._resolveStart = this._rejectStart = null;
    if (resolve) resolve({ roomId: this.roomId, qrPng: this.qrPng });
    // The owner may have been faster than the QR round trip.
    if (this.lastSync) this._onSync(this.lastSync);
  }

  _onSync(msg) {
    this.lastSync = msg;
    if (!this.roomId) {
      if (!msg.roomId) return;
      this.roomId = msg.roomId;
      this._send("get_room_qr");
      return;
    }
    if (!this.readyAt || this.handingOff || this.finished) return;

    const players = Array.isArray(msg.players) ? msg.players : [];
    const owner = players.find((p) => p.id !== this.myId && isOwner(p, this.ownerName));
    if (owner) {
      this._handOff(owner);
      return;
    }
    // Right name but not logged in with Discord: could be the owner who
    // forgot to log in, or someone borrowing their name. No host either way;
    // say why once per player.
    for (const p of players) {
      if (p.id === this.myId || p.verified === true || !sameName(p.nickname, this.ownerName)) continue;
      if (this.warned.has(p.id)) continue;
      this.warned.add(p.id);
      this.log(`unverified ${p.nickname} joined, not handing off`);
      if (msg.state === "waiting") {
        this._send("chat", { text: `${this.ownerName}님, 방장을 받으려면 디스코드로 로그인해서 들어와 주세요.` });
      }
    }
    // The bot holds a seat until the owner arrives; if the room fills up
    // without them, the newest guest is moved out so the owner can still
    // get in. (The kick is never permanent.)
    const max = msg.maxPlayers || this.maxPlayers;
    if (msg.state === "waiting" && players.length >= max) {
      const guest = [...players].reverse().find((p) => p.id !== this.myId);
      if (guest) {
        this._send("chat", { text: `${this.ownerName}님 자리를 비워 두려고 마지막 입장자를 내보냈어요.` });
        this._send("kick", { targetId: guest.id, permanent: false });
      }
    }
  }

  _handOff(owner) {
    this.handingOff = true;
    this.owner = owner;
    this.log(`owner ${owner.nickname} arrived, handing off`);
    this._send("transfer_host", { targetId: owner.id });
    // Leave once the server confirms the new host (or after a short wait).
    const leave = () => {
      if (this.finished) return;
      this._send("leave_room");
      this._later(() => this._finish(null), 400);
    };
    const t = this._later(leave, HANDOFF_WAIT_MS);
    const onConfirm = (data) => {
      let msg;
      try {
        msg = JSON.parse(data.toString());
      } catch {
        return;
      }
      if (msg.type === "sync" && msg.hostId === owner.id) {
        this.ws.off("message", onConfirm);
        clearTimeout(t);
        leave();
      }
    };
    this.ws.on("message", onConfirm);
  }

  _fail(err) {
    if (this._rejectStart) {
      const reject = this._rejectStart;
      this._resolveStart = this._rejectStart = null;
      this._cleanup();
      reject(err);
    }
  }

  // reason null = finished by a successful handoff.
  _finish(reason) {
    if (this.finished) return;
    if (!this.readyAt) {
      this._fail(new Error(reason || "closed"));
      return;
    }
    this.finished = true;
    this._cleanup();
    if (reason === null) this.emit("handoff", this.owner || null);
    else this.emit("end", reason);
  }

  _cleanup() {
    for (const t of this.timers) clearTimeout(t);
    for (const i of this.intervals || []) clearInterval(i);
    this.timers = [];
    this.intervals = [];
    if (this.ws) {
      try {
        if (this.ws.readyState === WebSocket.OPEN) {
          if (this.roomId && !this.handingOff) this._send("leave_room");
          this.ws.close(1000);
        }
        else this.ws.terminate();
      } catch {
        /* already closed */
      }
    }
  }
}
