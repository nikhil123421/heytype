/**
 * Themed copy for every error code the backend or client can surface (Req 32.7).
 * Each entry states what went wrong and what the player can do next.
 * Codes are looked up case-insensitively (keystroke reasons are UPPER_CASE on
 * the wire, ack error codes are lower_case).
 */

export interface ErrorCopy {
  /** What went wrong. */
  title: string;
  /** What the player can do next. */
  action: string;
}

const copy = (title: string, action: string): ErrorCopy => ({ title, action });

export const ERROR_COPY: Record<string, ErrorCopy> = {
  // ---- HTTP
  unauthorized: copy('The spirits do not recognise you.', 'Sign in again with a username to continue.'),
  not_authenticated: copy('Your soul is not bound to this session.', 'Reload the page or sign in again.'),
  invalid_username: copy('That name cannot be carved into the tombstone.', 'Use 3 to 16 letters, digits or underscores.'),
  username_taken: copy('Another soul already wears that name.', 'Choose a different username.'),
  validation_error: copy('The ritual was performed incorrectly.', 'Check what you entered and try again.'),
  invalid_payload: copy('The request was garbled by dark forces.', 'Try again. If it keeps happening, reload the page.'),
  unknown_event: copy('The server does not understand that summons.', 'Reload the page to get the latest version.'),
  not_found: copy('There is nothing in this crypt.', 'Go back to the main menu.'),
  method_not_allowed: copy('That door does not open that way.', 'Go back and try a different action.'),
  internal_error: copy('Something stirred in the server and broke.', 'Wait a moment and try again.'),
  player_not_found: copy('Your character has vanished from the records.', 'Sign in again to create a new one.'),
  rate_limited: copy('Too many requests too quickly.', 'Wait a few seconds, then try again.'),
  event_budget_exceeded: copy('Too many actions at once. The server is overwhelmed.', 'Slow down for a moment.'),

  // ---- rooms
  room_not_found: copy('No such room haunts this realm.', 'Check the 6-character code and try again.'),
  room_full: copy('The room already holds four souls.', 'Ask the host to make space or start your own room.'),
  match_in_progress: copy('A race is already underway in that room.', 'Wait for it to finish, then try again.'),
  already_in_room: copy('You already haunt another room.', 'Leave your current room first.'),
  not_a_member: copy('You are not a member of that room.', 'Join a room from the main menu.'),
  invalid_room_state: copy('That cannot be done in the room\u2019s current state.', 'Wait for the room to change state, then try again.'),
  cannot_start_countdown: copy('The race cannot begin yet.', 'Make sure two to four players are present and ready.'),
  room_error: copy('The room rejected your request.', 'Try again, or return to the main menu.'),
  room_lost: copy('The room was swallowed by the dark.', 'Your Coins and Inventory are safe. Create or join a new room.'),
  removed_from_room: copy('You were dragged out of the room.', 'Your Coins and Inventory are safe. Join again from the main menu.'),

  // ---- matchmaking (Req 42). `rate_limited` is the one shared code for all limits.
  already_searching: copy(
    'The station is already scanning for your opponent.',
    'Cancel the search first if you want to create or join a room.',
  ),
  search_lost: copy(
    'SIGNAL LOST. The station dropped your search.',
    'Select Find match to start scanning again.',
  ),
  not_searching: copy(
    'SIGNAL LOST. The station dropped your search.',
    'Select Find match to start scanning again.',
  ),
  opponent_left: copy(
    'Your opponent dropped off the frequency.',
    'You keep your place in line. The station is scanning again.',
  ),

  // ---- keystroke rejection reasons
  not_member: copy('You are not part of this match.', 'Return to the lobby and rejoin.'),
  wrong_match: copy('That input belonged to a different match.', 'Wait for the next race to begin.'),
  match_closed: copy('That race has already ended.', 'Check the results or start a rematch.'),
  not_racing: copy('The race has not started yet.', 'Wait for the countdown to finish.'),
  player_finished: copy('You have already crossed the finish line.', 'Wait for the others to finish.'),
  player_dnf: copy('You were removed from this race.', 'Wait for the results, then rejoin.'),
  duplicate_event: copy('That keypress was already received.', 'Keep typing. No action is needed.'),
  stale_sequence: copy('That keypress arrived too late.', 'Keep typing. Your text will be corrected.'),
  sequence_gap: copy('Some keypresses were lost on the way.', 'Keep typing. Your text will be resynchronised.'),
  invalid_key: copy('That key is not allowed.', 'Type printable characters or Backspace only.'),

  // ---- power activation rejection reasons
  duplicate_request: copy('That curse was already cast.', 'No action is needed.'),
  invalid_power: copy('That curse does not exist.', 'Pick one of the powers in your loadout.'),
  caster_finished: copy('You finished the race, so you cannot cast curses.', 'Wait for the results.'),
  caster_dnf: copy('You are out of the race, so you cannot cast curses.', 'Wait for the results.'),
  invalid_target: copy('That is not a valid victim.', 'Choose another player in your room.'),
  target_unavailable: copy('Your victim has finished, left or lost connection.', 'Choose another racer, or keep your charge.'),
  cooldown: copy('Your dark powers are still recovering.', 'Wait a few seconds before casting again.'),
  no_charge: copy('You have no charges of that curse.', 'Buy more in the shop between races.'),
  already_active: copy('That curse already afflicts your victim.', 'Wait for it to expire or pick another curse.'),
  not_in_loadout: copy('That power is not in your loadout.', 'Powers must be chosen in the lobby before the race.'),
  no_active_curse: copy('No curse clings to you.', 'Keep the Exorcism for when something afflicts you.'),

  // ---- loadout (Req 45.6, 45.41)
  loadout_invalid: copy(
    'The loadout was refused. Choose up to 4 different powers you own.',
    'Remove duplicates or powers you have no charges of, then try again.',
  ),
  not_in_lobby: copy(
    'The loadout can only change in the lobby.',
    'Wait for the race to end and return to the lobby.',
  ),

  // ---- shop and purchases
  insufficient_balance: copy('Your purse is too light.', 'Win races to earn more Coins, or buy fewer charges.'),
  in_match: copy('The shop is shut while a race is on.', 'Come back after the match.'),
  invalid_purchase_id: copy('The purchase slip was malformed.', 'Try the purchase again.'),
  invalid_purchase_request: copy('That purchase cannot be made.', 'Choose a listed power and a quantity from 1 to 10.'),
  inventory_cap_exceeded: copy('You cannot carry that many charges.', 'Use some charges first (maximum 99 of each).'),
  purchase_id_conflict: copy('That purchase slip was already used for something else.', 'Start the purchase again.'),
  purchase_error: copy('The purchase failed.', 'Your Coins were not taken. Try again.'),

  // ---- client side
  network_error: copy('SIGNAL LOST. The connection to the station failed.', 'Check your internet connection and try again.'),
  timeout: copy('The server took too long to answer.', 'Try again in a moment.'),
  unavailable: copy('The server is not ready.', 'Wait a minute, then reload the page.'),
};

/** Every code with dedicated copy. */
export const ERROR_CODES: readonly string[] = Object.keys(ERROR_COPY);

export const GENERIC_ERROR_COPY: ErrorCopy = copy(
  'Something unholy happened.',
  'Try again. If it keeps happening, reload the page.',
);

export function getErrorCopy(code: string | null | undefined): ErrorCopy {
  if (!code) return GENERIC_ERROR_COPY;
  return ERROR_COPY[code.toLowerCase()] ?? GENERIC_ERROR_COPY;
}
