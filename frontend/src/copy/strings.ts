/**
 * Every user-facing string of the screens outside the Shop and the Arena page (Req 46.9).
 *
 * Voice: HEYTYPE is a cursed typewriter, the Machine, that types back. Talk about the page,
 * the ribbon, ink and struck keys. Keep lines short and plain. Power names and descriptions
 * come from the server and are never copied here.
 *
 * Strings may hold {name} tokens; fill them with `fmt`. Every string exported from this
 * module is checked against copy/blocklist.json by tests/unit/copy.blocklist.test.ts.
 */

/** Fill {token} placeholders. Unknown tokens are left as written. */
export function fmt(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
}

export const brand = {
  name: 'HEYTYPE',
  skipToContent: 'Skip to content',
} as const;

export const nav = {
  label: 'Primary',
  play: 'PLAY',
  armory: 'ARMORY',
  archive: 'ARCHIVE',
  profile: 'PROFILE',
  coinBalance: 'Coin balance',
  coins: 'Coins',
} as const;

/** Connection label in the header and on the start screen. */
export const signal = {
  offline: 'SIGNAL LOST',
  reconnecting: 'RECONNECTING',
  raceLive: 'RACE LIVE',
  online: 'SIGNAL LIVE',
  bannerOffline: 'SIGNAL LOST. Reconnecting…',
} as const;

export const app = {
  loading: 'Threading the ribbon…',
} as const;

export const landing = {
  kicker: 'HEYTYPE / The Machine',
  headlineTop: 'The Machine',
  headlineBottom: 'types back.',
  lede: 'Feed it a page. Race a rival to the last struck key.',
  guestCta: 'TAKE A SEAT',
  findMatchRegion: 'Find a match',
  findMatch: 'FIND MATCH',
  findMatchHint: 'Public 1 vs 1. You are paired with the next searching typist.',
  privateRegion: 'Private room',
  privateHeading: 'Private room',
  createRoom: 'CREATE PRIVATE ROOM',
  roomCode: 'Room code',
  roomCodePlaceholder: 'ABC234',
  joinRoom: 'JOIN ROOM',
  badCode: 'A room code has 6 characters: letters and digits, never 0, O, 1, I or L.',
  sideRail: 'Side rail',
  typist: 'Typist',
  coins: 'Coins',
  charges: 'Charges',
  forgetMe: 'Forget me',
  aiRegion: 'Play against the Machine',
  aiHeading: 'FACE THE MACHINE',
  aiHint: 'Solo practice. No waiting, no rival. Multiplayer pays far more: up to 200 coins a race.',
  aiPicker: 'Machine difficulty',
  aiPending: 'Seating the Machine...',
  googleCta: 'Continue with Google',
  guestPlay: 'Play as guest',
  googleStarting: 'Opening Google...',
  googleFailed: 'Google sign-in failed. Try again, or play as a guest.',
  modesRegion: 'Game modes',
  mp: {
    title: 'MULTIPLAYER',
    pitch: 'Race live typists. Win coins.',
    photoAlt: 'A long hallway',
    privateHeading: 'Private room \u00b7 2\u20134 typists',
    footer: 'Up to 200 coins a race',
  },
  vsAi: {
    title: 'VS AI',
    pitch: 'Face the Machine. No waiting.',
    photoAlt: 'A doll in the dark',
    footer: 'Practice. Pays far less than multiplayer.',
  },
} as const;

/** Signed-out start screen: why to sign in, how a race works, the powerups. */
export const welcome = {
  heroLede:
    'A two-minute typing duel with a cursed typewriter. Out-type a stranger, a friend or the Machine itself, then curse them mid-sentence.',
  perks: ['Free', 'No download', '90-second races', 'Live 1 v 1 or up to 4 friends'],
  googleUnavailable: 'Google sign-in is not switched on for this server yet. Play as a guest for now.',
  orGuest: 'or',
  previewLabel: 'A race in progress',
  previewTimer: 'Time left',
  previewYou: 'YOU',
  previewRival: 'RIVAL',
  previewPassage:
    'The keys were cold when she sat down, and the Machine was already typing her name across the top of the page.',
  previewCurse: 'MIRROR CURSE incoming',
  stepsHeading: 'How a race works',
  steps: [
    { title: 'Pick a table', body: 'Race live typists in multiplayer, open a private room for up to 4 friends, or face the Machine alone.' },
    { title: 'Type for 90 seconds', body: 'Everyone gets the same page. Net words per minute decides the winner, so mistakes cost you.' },
    { title: 'Curse your rival', body: 'Press 1 to 4 to fire the powerups you packed: flip their page, seal their Backspace, double their keys.' },
  ],
  modesHeading: 'Two ways to play',
  mpBlurb: 'Matched with the next typist in seconds, or share a 6-letter room code with up to 3 friends.',
  mpReward: 'Up to 200 coins a race',
  aiBlurb: 'Easy, Medium or Hard. The Machine types back, and on Hard it curses you too.',
  aiReward: 'Practice: up to 41 coins',
  powersHeading: 'Thirteen curses in the drawer',
  powersLede: 'Spend your winnings in the Armory. Pack four for every race.',
  powers: {
    PHANTOM_FINGERS: 'Their keys type ghosts.',
    SHADOW_FLICKER: 'Darkness, except around their caret.',
    SUDDEN_SHIFT: 'Random letters turn capital.',
    DOUBLE_TAP_CURSE: 'Every key must be pressed twice.',
    MIRROR_CURSE: 'Their page flips right to left.',
    BACKSPACE_BAN: 'No Backspace. Mistakes stay.',
    EXORCISM: 'Wipe every curse on you.',
    IRON_WILL: 'A ward that blocks the next curse.',
    BLOOD_TAX: 'Each typo eats two words.',
    ADRENALINE_RUSH: 'Small slips fix themselves.',
    INVERT_CURSE: 'Their page flips upside down.',
    THE_WATCHER: 'A pale eye locks onto their cursor.',
    THE_VISITOR: 'A silhouette lunges from behind the page.',
  },
  compareHeading: 'Keep your keys',
  savedStamp: 'SAVED',
  googleColumn: 'Sign in with Google',
  googlePoints: [
    'Coins and powerups are saved',
    'Every race kept in your Archive',
    'Same typist on any device',
  ],
  guestColumn: 'Play as guest',
  guestPoints: ['Start in five seconds', 'Nothing is saved', 'Gone when you close the tab'],
  finalHeading: 'The page is loaded.',
  finalLede: 'Sit down. The Machine is waiting for your first key.',
  finalGoogle: 'Start with Google',
  finalGuest: 'Start as guest',
} as const;

/** Guest play: temporary session info. */
export const guest = {
  notice: 'Temporary session — progress is not saved once you close this tab.',
  tag: 'GUEST',
  badge: 'GUEST',
  leave: 'Leave',
  leaveTitle: 'Leave as guest?',
  leaveWarning: 'Your guest name, coins and powerups are deleted. They cannot be recovered.',
  leaveConfirm: 'Leave and delete',
  archiveHeading: 'NOTHING INKED',
  archiveLine: 'Guests leave no record. Sign in with Google and the Machine keeps your pages.',
  profileCta: 'Sign in with Google',
  profileNote: 'This starts a new Google account. Guest coins and powerups are not transferred.',
} as const;

/** Play vs AI: difficulty labels, speeds and rewards. */
export const ai = {
  tag: 'AI',
  opponentName: 'THE MACHINE',
  vs: 'vs THE MACHINE \u00b7 {level}',
  modeLabel: 'vs AI \u00b7 {level}',
  levels: { EASY: 'Easy', MEDIUM: 'Medium', HARD: 'Hard' },
  speeds: { EASY: '~30 WPM', MEDIUM: '~50 WPM', HARD: '~75 WPM' },
  rewards: { EASY: 'Win up to 14 coins', MEDIUM: 'Win up to 25 coins', HARD: 'Win up to 41 coins' },
} as const;

export const username = {
  kicker: 'New typist',
  heading: 'Name your keys',
  lede: 'The Machine inks one name per typist.',
  label: 'Username',
  hint: '3 to 16 letters, digits or underscores.',
  submit: 'Ink my name',
  back: 'Back',
  taken: 'That name is already inked. Choose another.',
  rateLimited: 'Too many attempts. Wait a minute, then try again.',
  unreachable: 'The server is unreachable. Check your connection and try again.',
  generic: 'Something went wrong. Try again.',
  googleKicker: 'Signed in with Google',
  googleHeading: 'Choose your name',
  googleLede: 'The Machine inks one name per typist. It is how rivals will see you.',
  guestKicker: 'Guest',
  guestHeading: 'Name your keys',
  guestLede: 'A guest name lasts only while this tab is open.',
  invalidToken: 'Google sign-in expired. Try again.',
} as const;

export const createJoin = {
  kicker: 'Private page',
  heading: 'PRIVATE ROOM',
  lede: 'Open a room or join one by code',
  createRegion: 'Create a room',
  create: 'Create a room',
  roomCode: 'Room code',
  join: 'Join a room',
  back: 'Back',
  badCode: 'A room code has 6 characters: letters and digits, never 0, O, 1, I or L.',
  alreadyIn: 'You already hold a seat in room {code}. {action}',
  connection: 'The connection dropped. Try again.',
} as const;

export const lobby = {
  kicker: 'Lobby',
  heading: 'READY THE KEYS',
  sealed: 'KEYS LOCKED. Countdown starting.',
  hintMatchmade: 'Your rival is already seated. The countdown begins once both of you are ready.',
  hintPrivate: 'The countdown begins once 2 to 4 members are all ready.',
  passageRegion: 'Passage preview',
  passagePending: 'The page is revealed at countdown.',
  findNew: 'Find new match',
  leave: 'Leave room',
  refused: 'The server refused. Try again.',
  connection: 'The connection dropped. Try again.',
  roomCode: 'Room code',
  copyCode: 'Copy code',
  codeCopied: 'Code copied to the clipboard.',
  codeCopyFailed: 'Could not copy. Select the code and copy it by hand.',
  members: 'Room members',
  emptySeat: 'Empty seat',
  you: '(you)',
  host: 'HOST',
  statusReady: 'READY',
  statusNotReady: 'NOT READY',
  statusDisconnected: 'DISCONNECTED',
  readyLabel: 'Ready',
  readyOn: 'Ready. Click to wait',
  readyOff: 'Click when ready',
} as const;

export const loadout = {
  region: 'Loadout',
  heading: 'Loadout',
  openArmory: 'Open ARMORY',
  count: '{n} of {max} chosen. Keys 1 to {max} fire them in this order.',
  order: 'Loadout order',
  empty: 'Empty',
  slot: 'Slot {n}',
  notOwned: 'Not owned',
  full: 'Loadout full',
  available: 'Available',
  connection: 'The connection dropped. Your loadout was not changed. Try again.',
} as const;

export const searching = {
  kicker: 'Public match, 1 vs 1',
  heading: 'THE MACHINE IS LISTENING',
  cancel: 'CANCEL SEARCH',
  armoryNote: 'The Armory stays open while you wait.',
  timerLabel: 'Searching',
  timerAria: 'Searching for {time}',
} as const;

export const matchFound = {
  kicker: 'Rival found',
  heading: 'TWO SEATS, ONE PAGE',
  vs: 'VS',
  you: 'You',
  youCaption: 'YOU',
  opponentCaption: 'OPPONENT',
  startsIn: 'First key in',
  starting: 'Striking the first key',
  note: 'No ready check. The countdown starts on its own.',
} as const;

export const results = {
  heading: 'Page closed',
  loading: 'Counting the keystrokes…',
  kicker: 'Race over',
  duration: 'Duration',
  verdictFinished: 'You typed until the ribbon ran out.',
  verdictDnf: 'You left before the ribbon ran out.',
  standings: 'Standings',
  rewardRegion: 'Your reward',
  coinsReceived: 'Coins received',
  counting: 'Coins are still being counted.',
  refreshCoins: 'Refresh coins',
  autoReturn: 'The room returns to the lobby automatically after 30 seconds, or as soon as someone requests a rematch.',
  rematch: 'Rematch',
  rematchSent: 'Rematch requested',
  findNew: 'Find new match',
  backToStart: 'Back to start',
  ledgerError: 'The Coin ledger could not be read. Try again shortly.',
  rematchError: 'The rematch request went unanswered. Try again.',
  leaveError: 'The room did not let go. Try again.',
  searchError: 'The search could not start. Try again.',
  unknownTypist: 'Unknown typist',
  winnerStamp: 'WINNER',
  winnerLabel: 'Winner',
  winnerWon: ': {name} won the race',
  winnerAlt: 'Portrait of the winner, {name}',
  noWinnerLabel: 'NO WINNER',
  noWinnerLine: 'No one finished. The page stays blank.',
  noWinnerCaption: 'A blank page',
  tableLabel: 'Match results',
  capped: 'CAPPED',
  cappedTitle: 'hourly reward cap reached',
  winnerSr: ' (winner)',
  dnf: 'DNF',
  dnfTitle: 'Did not finish: left or lost connection',
  countingCoins: 'counting coins…',
  columns: { rank: 'Rank', player: 'Player', wpm: 'WPM', accuracy: 'Accuracy', chars: 'Chars', coins: 'Coins' },
} as const;

export const profile = {
  kicker: 'Your keys',
  heading: 'PROFILE',
  posterWord: 'TYPIST',
  typist: 'Typist',
  coins: 'Coins',
  loading: 'Loading your profile…',
  offline: 'The connection dropped. Check your connection and try again.',
  failed: 'Your profile could not be loaded. Try again in a moment.',
  retry: 'Try again',
  inventory: 'Inventory',
  signOut: 'Sign out',
  signOutTitle: 'Leave this name behind?',
  signOutWarning:
    'Signing out forgets your guest identity on this browser. Your username, coins and powers cannot be recovered afterward.',
  signOutConfirm: 'Sign out and forget me',
  stay: 'Stay',
  googleSignOutWarning:
    'This ends your session on this browser. Sign in with Google again to return to your coins and powers.',
  googleSignOutConfirm: 'Sign out',
} as const;

export const archive = {
  kicker: 'Past pages',
  heading: 'ARCHIVE',
  loading: 'LOADING PAST PAGES…',
  failed: 'The archive could not be loaded. Try again shortly.',
  emptyHeading: 'BLANK PAGE',
  emptyLine: 'No races yet. Finish one and it is inked here.',
  historyHeading: 'Recent pages',
  historyLabel: 'Match history',
  totalsHeading: 'Lifetime totals',
  totalsLabel: 'Lifetime statistics',
  netWpmNote: 'Net WPM: correct characters over 2-minute timed matches.',
  trendCaption: 'Net WPM trend',
  columns: ['Date', 'Placement', 'Net WPM', 'Accuracy', 'Players', 'Coins', 'Result'],
  finished: 'FINISHED',
  dnf: 'DNF',
  aiRaces: 'AI races',
  aiWins: 'AI wins',
  totals: {
    races: 'Total races',
    wins: 'Wins',
    winRate: 'Win rate',
    bestWpm: 'Best net WPM',
    averageWpm: 'Average net WPM',
    averageAccuracy: 'Average accuracy',
    coinsEarned: 'Coins earned',
  },
} as const;

export const connection = {
  kept: 'Your Coins and Inventory are kept. You hold',
  coinsSuffix: 'coins.',
  dismiss: 'Dismiss',
} as const;

/** The race HUD status line (the Arena page itself is owned elsewhere). */
export const hud = {
  countdown: 'Keys arming',
  finished: 'Page complete',
  dnf: 'Out of the race',
  racing: 'Keys live',
  ended: 'Race over',
  waiting: 'Waiting',
  countdownLabel: 'Keys unlock in',
  exitAi: 'Exit match',
} as const;

/** The Armory (key cabinet). Power names, descriptions and categories come from the server. */
export const shop = {
  kicker: 'Armory',
  heading: 'THE KEY CABINET',
  headingSr: ' — Armory',
  coins: 'Coins: {n}',
  loading: 'Opening the cabinet…',
  loadOffline: 'The Machine could not be reached. Check your connection and try again.',
  loadFailed: 'The cabinet is jammed. Try again in a moment.',
  retry: 'Try again',
  back: 'Back',
  otherGroup: 'Keys',
  duration: 'Duration',
  target: 'Target',
  owned: 'Owned',
  targetSelf: 'Self',
  targetOpponent: 'Opponent',
  instant: 'Instant',
  seconds: '{n} s',
  buying: 'Inking the slip…',
  buy: 'Buy for {total} Coins',
  balance: 'Balance',
  cannotAfford: 'Not enough Coins.',
  acquired: 'ACQUIRED',
  acquiredSr: '{name} added to your keys.',
  sealed: 'Armory shut during a race. Return after the match.',
  purchaseFailed: 'The purchase jammed. Please try again.',
  purchaseErrors: {
    insufficient_balance: 'Your purse is too light. Win races to earn Coins before buying here.',
    purchase_id_conflict: 'That slip was already used for something else. Choose again to start a new one.',
    in_match: 'The cabinet is locked while a race is under way. Return after the match.',
    rate_limited: 'Too many offers at once. Wait a moment, then try again.',
    inventory_cap_exceeded: 'You cannot carry that many charges. Buy fewer.',
    invalid_purchase_request: 'The Machine did not understand that request. Adjust it and try again.',
    network_error: 'The Machine could not be reached. Try again; you will not be charged twice.',
  } as Record<string, string>,
} as const;

/** Power bar messages. Power names come from the server roster. */
export const powerBar = {
  rejections: {
    NOT_MEMBER: 'You are not seated in this room.',
    WRONG_MATCH: 'That race is not the current one.',
    MATCH_CLOSED: 'That page is closed. The race is over.',
    DUPLICATE_REQUEST: 'That curse was already cast.',
    RATE_LIMITED: 'Too many curses at once. Wait a moment.',
    INVALID_POWER: 'That power does not exist.',
    NOT_RACING: 'Curses can only be cast during a race.',
    CASTER_FINISHED: 'You already finished. The curse cannot be cast.',
    CASTER_DNF: 'You are out of the race. The curse cannot be cast.',
    INVALID_TARGET: 'That is not a valid target.',
    TARGET_UNAVAILABLE: 'That opponent cannot be cursed right now.',
    COOLDOWN: 'The keys are still recovering.',
    NO_CHARGE: 'You have no charges of that curse. Visit the Armory.',
    ALREADY_ACTIVE: 'That curse already afflicts this opponent.',
    NOT_IN_LOADOUT: 'That power is not in your loadout.',
    NO_ACTIVE_CURSE: 'No curse clings to you. Keep the charge.',
  } as Record<string, string>,
  blocked: 'Blocked. Your victim was warded.',
  cleansedOne: 'Exorcism cleansed 1 curse.',
  cleansedMany: 'Exorcism cleansed {n} curses.',
  notRacing: 'Curses can only be cast during a race.',
  notActive: 'You are no longer racing.',
  noCharges: 'No charges left.',
  recovering: 'Recovering: {s}s',
  noOpponent: 'No living opponent to curse.',
  chooseTarget: 'Choose a target first.',
  failed: 'The curse failed.',
  lost: 'The curse never reached the Machine. Try again.',
  noLoadout: 'No loadout. Choose powers in the lobby before the race.',
  reconnecting: 'Re-threading…',
  region: 'Powers',
} as const;
