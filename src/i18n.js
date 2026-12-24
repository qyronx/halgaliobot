// Reply texts. Korean for Korean Discord clients, English otherwise.

const ko = {
  cmdDesc: "HalGal 비공개 친선방을 미리 만들어 둬요",
  optTitle: "방 제목",
  optPlayers: "인원수 (2~4)",
  optExpansion: "확장 모드 (포도·수박, 기본 끔)",
  title: "🔔 HalGal 친선방이 열렸어요",
  desc: (owner) =>
    `**${owner}** 님이 들어오면 방장을 넘기고 봇은 나가요.\n` +
    `꼭 **디스코드 로그인**으로 들어오세요. 닉네임만 \`${owner}\` 로 바꿔서는 방장을 받을 수 없어요.`,
  room: "방 제목",
  players: "인원",
  expansion: "확장 모드",
  on: "켬",
  off: "끔",
  code: "친선코드",
  expires: "만료",
  copy: "친선코드 복사",
  open: "게임 열기",
  handedOff: (owner) => `✅ **${owner}** 님에게 방장을 넘겼어요. 방은 계속 열려 있어요.`,
  busyUser: "이미 대기 중인 방이 있어요. 그 방에 먼저 들어가 주세요.",
  busyBot: "지금 열린 방이 너무 많아요. 잠시 후 다시 해 주세요.",
  restarting: "봇이 곧 재시작돼요. 1~2분 뒤에 다시 해 주세요.",
  failed: "게임 서버에 연결하지 못했어요. 잠시 후 다시 해 주세요.",
  copyHint: "꾹 눌러서(모바일) 또는 드래그해서 복사하세요 👇",
};

const en = {
  cmdDesc: "Open a private HalGal friend room in advance",
  optTitle: "Room name",
  optPlayers: "Players (2-4)",
  optExpansion: "Expansion mode (grape & watermelon, off by default)",
  title: "🔔 A HalGal friend room is open",
  desc: (owner) =>
    `When **${owner}** joins, the bot hands them the host role and leaves.\n` +
    `Join with **Discord login** - just typing the nickname \`${owner}\` won't get you host.`,
  room: "Room",
  players: "Players",
  expansion: "Expansion",
  on: "On",
  off: "Off",
  code: "Room code",
  expires: "Expires",
  copy: "Copy room code",
  open: "Open game",
  handedOff: (owner) => `✅ Host handed to **${owner}**. The room stays open.`,
  busyUser: "You already have a room waiting - join that one first.",
  busyBot: "Too many rooms are open right now. Try again in a bit.",
  restarting: "The bot is about to restart. Try again in a minute or two.",
  failed: "Couldn't reach the game server. Try again in a bit.",
  copyHint: "Long-press (mobile) or select to copy 👇",
};

export function texts(locale) {
  return String(locale || "").startsWith("ko") ? ko : en;
}
