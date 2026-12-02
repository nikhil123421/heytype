# Requirements Document

## Introduction

HEYTYPE (workspace name: hextype-mvp) is a competitive multiplayer typing game with a horror/Halloween theme, inspired by Monkeytype. Two to four players join a private room, receive the same passage, and race to type it first. During the race, players spend purchased power charges to sabotage opponents with supernatural curses. Players earn coins from matches and spend them in a shop to buy more power charges.

The fixed technology stack is React, TypeScript and Tailwind CSS on the frontend; Python and FastAPI on the backend; Supabase PostgreSQL for persistence; and python-socketio on the backend with socket.io-client on the frontend for real-time communication. There is no Node.js backend, no Redis and no microservices. These constraints are recorded here for context. Design decisions are deferred to the design phase.

The Game_Server is the single authority for race state, typing progress, power activation, room membership, match results and coin rewards. The Game_Client only renders state and submits player intents.

Requirements are grouped into functional areas. Requirement 41 and the section "Optional Future Enhancements" separate non-MVP items from the MVP. The section "Known MVP Limitations" records accepted gaps. The section "Ambiguities and Recommended Defaults" and the section "Additional Decisions" list every gameplay and engineering decision with its status (Decided or Proposed) and default, and the requirements below use those defaults.

Decisions recorded in earlier revisions: guest identity uses backend-generated cryptographically secure tokens (hash-only storage, Username is never a credential); clients submit only raw typing input events and never progress, WPM or completion claims; race completion, tie-breaking and match closure are server-authoritative; Power activation is validated and expired entirely on the Game_Server; the Keystroke pipeline, acknowledgements and rejection reasons (Requirement 36); the token-bucket Keystroke rate limit (Requirement 37); the deterministic interaction matrix (Requirement 22); and unauthenticated, information-free health and readiness endpoints (Requirement 38).

Decisions recorded in this revision:

- Phantom Fingers appends a flagged Phantom_Placeholder Mistake for every accepted printable key. A placeholder earns no Progress, is not a Counted_Keystroke and must be removed with Backspace (Requirements 21 and 22).
- Participation requires Peak_Progress of at least 25 percent, and Match rewards are capped at 100 Coins per Player per rolling 60 minutes (Requirements 25 and 26).
- A Match closes no later than 300 seconds after Start_Time (Requirement 9).
- A Match in which nobody Finishes grants no rewards of any kind. A lone Finisher gets no Winner status, participation only (Requirements 9 and 25).
- The starting balance is recorded in the Transaction_Ledger. Every purchase carries an idempotency key (Requirements 1, 2 and 28).
- Server restart behavior and unpaid Match reprocessing are defined (Requirement 39).
- Per-connection event budgets and operation limits are defined (Requirement 40).
- The acknowledgement protocol carries the full Typed_Buffer and defines sequence reuse (Requirements 14 and 36).
- Matches have their own lifecycle state (Requirements 7, 9 and 36).
- A disconnect during Countdown cancels the Countdown (Requirement 7).

Decisions recorded in the matchmaking and art-direction amendment:

- Public 1-vs-1 matchmaking ("Find match") is promoted from the Optional Future Enhancements into the MVP as Requirement 42, under Requirement 41 criterion 2. Private Rooms with Room_Codes are unchanged.
- The frontend art direction is "THE MIDNIGHT FREQUENCY" (a haunted shortwave broadcast station). Requirements 31 and 32 are amended minimally. The measurable criteria (background relative luminance of at most 0.10, text contrast of at least 4.5:1, one icon per Power, themed copy for every error code) are kept.

Decisions recorded in the power-roster and original-visuals amendment (Requirements 45 and 46):

- The four original Powers are replaced by a roster of exactly ten Powers in seven categories: PHANTOM_FINGERS, SHADOW_FLICKER, SUDDEN_SHIFT, DOUBLE_TAP_CURSE, MIRROR_CURSE, BACKSPACE_BAN, EXORCISM, IRON_WILL, BLOOD_TAX and ADRENALINE_RUSH. FLIP_CURSE and FOG_OF_FEAR are removed. Prices and durations are an explicit user-requested change (Requirement 45).
- Each Player picks a Loadout of up to 4 owned Powers in the Lobby. The Loadout is bound to Alt+1 to Alt+4 in order. Self_Powers (EXORCISM, IRON_WILL, ADRENALINE_RUSH) need no target (Requirement 45).
- Owned charges are converted by migration 0007: FLIP_CURSE becomes MIRROR_CURSE and FOG_OF_FEAR becomes SHADOW_FLICKER, one charge for one charge, capped at 99 (Requirement 45).
- The stock photographs of Requirement 44 are replaced by original SVG illustrations, a HEYTYPE emblem and wordmark, a typewriter-ribbon passage motif, an ink-bleed text reveal and original copy. The RED ROOM palette, fonts, 2D-only rule and accessibility rules stay (Requirement 46).
- Statements elsewhere in this document that name FLIP_CURSE, FOG_OF_FEAR, four Powers, a price of 50 Coins for every Power, or photographs are marked "superseded by Requirement 45" or "superseded by Requirement 46" where they occur. Where a marker and an older statement disagree, the marker wins.

Items marked **[Config]** are configurable values and are not hard-coded.

| Functional Area | Requirements |
|---|---|
| A. Identity and Persistence | 1, 2 |
| B. Rooms and Lobby | 3, 4, 5, 6 |
| C. Match Lifecycle and Synchronization | 7, 8, 9 |
| D. Typing Engine and Input Processing | 10, 11, 12, 13, 14, 36, 37 |
| E. Powers | 15, 16, 17, 18, 19, 20, 21, 22, 45 |
| F. Connectivity | 23, 24 |
| G. Coin Economy | 25, 26, 27, 28, 29 |
| H. Statistics and History | 30 |
| I. User Interface | 31, 32 |
| J. Integrity, Performance and Recovery | 33, 39 |
| K. Security and Operations (Database Access, Connection Authentication, Operational Endpoints, Event Budgets) | 34, 35, 38, 40 |
| L. Future Enhancements (non-MVP) | 41 |
| M. Public Matchmaking | 42 |
| N. Timed Matches | 43 |
| O. RED ROOM Presentation | 44 |
| P. Power Roster and Loadout | 45 |
| Q. Original Visual Language | 46 |

## Glossary

- **HEYTYPE**: The product name of the game.
- **MVP**: The first release of HEYTYPE defined by Requirements 1 to 40 and Requirement 42.
- **Product_Team**: The people who own and approve this document.
- **Game_Server**: The Python/FastAPI backend (with python-socketio) that holds authoritative state and validates every client action.
- **Game_Client**: The React/TypeScript browser application (with socket.io-client) used by a player.
- **Realtime_Channel**: The Socket.IO connection between one Game_Client and the Game_Server.
- **Database**: The Supabase PostgreSQL store for persistent player, inventory, coin, purchase and match data.
- **Game_Server_Clock**: The clock of the Game_Server. Ordering and duration measurements (finish order, Effect expiry, Max_Race_Duration, cooldowns, rate limits) read a monotonic source of this clock. Wall-clock values are derived from it for display and persistence only.
- **Network_Address**: The client IP address as seen by the Game_Server. Behind a proxy, the Game_Server reads the address only from the configured trusted forwarded header. **[Config]**
- **Player**: A person identified by a username who uses the Game_Client.
- **Player_Token**: A secret identifier of at least 256 bits, generated by the Game_Server from a cryptographically secure random source and issued to a Game_Client on first username registration. The Game_Client stores it and uses it to prove Player identity on later visits and reconnections. The Player_Token is the only credential of a Player.
- **Service_Credential**: The backend-only privileged database credential, being either the Supabase service-role key or a direct Postgres connection string, held only in the Game_Server environment configuration.
- **Match_Id**: The unique identifier of one Match, included in every Keystroke and Power activation request.
- **Match**: One race in one Room, from Countdown through closure. A Match has its own Match_State and its own Match_Id.
- **Match_State**: The lifecycle state of one Match: COUNTDOWN, RACING, FINISHED or CANCELLED. The only legal Match transitions are COUNTDOWN to CANCELLED, COUNTDOWN to RACING and RACING to FINISHED.
- **Room_State**: The state of a Room: LOBBY, COUNTDOWN, RACING or FINISHED. COUNTDOWN, RACING and FINISHED mirror the Match_State of the Current_Match. The only legal Room transitions are LOBBY to COUNTDOWN, COUNTDOWN to LOBBY (cancelled), COUNTDOWN to RACING, RACING to FINISHED, and FINISHED to LOBBY.
- **Current_Match**: The pointer held by a Room to the Match started by the latest Countdown. The pointer is set when a Countdown begins and cleared when the Room returns to LOBBY. The Room keeps a record of the Match_Ids of its Closed_Matches for the lifetime of the Room.
- **Closed_Match**: A Match in FINISHED or CANCELLED state. A Closed_Match is permanently immutable with respect to results, ranks and finish order. A Keystroke or activation naming the Match_Id of a Closed_Match of the Room is reported as MATCH_CLOSED, including after the Room has returned to LOBBY. A Match_Id that is neither the Current_Match nor a Closed_Match of that Room is reported as WRONG_MATCH.
- **Username**: A Player's display name. A Username is 3 to 16 characters long, contains only letters, digits and underscores, and is unique ignoring letter case.
- **Room**: A private gathering place for 2 to 4 Players, identified by a Room_Code.
- **Room_Code**: A 6-character uppercase code that identifies a Room. The alphabet excludes the easily confused characters 0, O, 1, I and L.
- **Host**: The Player who created a Room, or the successor chosen when the Host leaves.
- **Lobby**: The Room state before a Match, in which Players join and mark themselves Ready.
- **Ready**: A Player flag indicating the Player is prepared to begin a Match.
- **Countdown**: The 3-second synchronized interval between all Players being Ready and the Match start.
- **Start_Time**: The Game_Server_Clock timestamp at which a Match enters RACING.
- **Max_Race_Duration**: The maximum interval from Start_Time to Match closure. The default is 300 seconds. **[Config]**
- **Post_Finish_Window**: The interval after the Winner is declared during which unfinished Active_Players may continue. The default is 30 seconds. **[Config]**
- **Active_Player**: A Player of a Match who has not Finished, has not left and is not marked DNF. A disconnected Player within the Disconnect_Grace_Period is an Active_Player.
- **Passage**: The text that all Players in a Match must type. Every Player in a Match receives an identical Passage.
- **Passage_Library**: The curated collection of Passages from which the Game_Server selects.
- **Keystroke**: One input event submitted by a Game_Client to the Game_Server for one physical key press, either a printable character or a Backspace. A Keystroke carries only a Match_Id, an Event_Id, a Sequence_Number and the key value.
- **Event_Id**: A unique identifier generated by the Game_Client for each physical key press. A retransmission reuses the original Event_Id.
- **Sequence_Number**: A per-Player, per-Match integer that starts at 1 and increases by 1 for each consumed Keystroke.
- **Consumed_Sequence_Number**: A Sequence_Number that the Game_Server has recorded as processed, whether the Keystroke was applied, was a NO_OP or was rejected at step S4 or S5. The last consumed value is tracked per Player.
- **Duplicate_Event**: A Keystroke whose Event_Id was already processed for the Player in the current Match. A Duplicate_Event is never a second physical key press.
- **Stale_Sequence**: A Keystroke with a new Event_Id whose Sequence_Number is lower than or equal to the last Consumed_Sequence_Number. A Stale_Sequence is rejected as STALE_SEQUENCE and is distinct from a Duplicate_Event.
- **Keystroke_Outcome**: The result reported for an accepted Keystroke. APPLIED means the Typed_Buffer changed (an entry was appended or removed). ARMED means an Armed_Character was set or replaced. NO_OP means the Typed_Buffer is unchanged and no Armed_Character was set, although a pending Armed_Character may have been cleared. Whether a NO_OP Keystroke is a Counted_Keystroke is stated by the criterion that produces it.
- **Rejection_Reason**: The code reported for a rejected Keystroke: NOT_MEMBER, WRONG_MATCH, MATCH_CLOSED, NOT_RACING, PLAYER_FINISHED, PLAYER_DNF, DUPLICATE_EVENT, STALE_SEQUENCE, SEQUENCE_GAP, INVALID_KEY or RATE_LIMITED.
- **Activation_Request_Id**: A unique identifier, 8 to 64 characters from letters, digits, underscore and hyphen, generated by the Game_Client for each Power activation request and unique per Caster per Match. A retransmission reuses the original value.
- **Activation_Rejection_Reason**: The code reported for a rejected Power activation: NOT_MEMBER, WRONG_MATCH, MATCH_CLOSED, DUPLICATE_REQUEST, RATE_LIMITED, INVALID_POWER, NOT_RACING, CASTER_FINISHED, CASTER_DNF, INVALID_TARGET, TARGET_UNAVAILABLE, COOLDOWN, NO_CHARGE or ALREADY_ACTIVE. *[Extended by Requirement 45 with NOT_IN_LOADOUT and NO_ACTIVE_CURSE]*
- **Operational_Endpoint**: One of the unauthenticated deployment endpoints GET /health and GET /ready defined in Requirement 38.
- **Typed_Buffer**: The ordered sequence of entries a Player currently has entered, as maintained by the Game_Server. Each entry is either a printable character or a Phantom_Placeholder. The Typed_Buffer length is the number of entries and never exceeds the Passage length (at most 300).
- **Phantom_Placeholder**: A flagged Typed_Buffer entry appended while PHANTOM_FINGERS is active. A Phantom_Placeholder occupies one position, stores no character, is a Mistake by definition, never matches any Passage character, is shown to its owner as a themed placeholder glyph, and is removed only by a Backspace.
- **Correct_Prefix**: The longest leading portion of the Typed_Buffer in which every entry is a character equal to the Passage character at the same position. A Phantom_Placeholder ends the Correct_Prefix.
- **Progress**: The length of the Correct_Prefix divided by the Passage length, expressed as a percentage from 0 to 100 and rounded to one decimal place for display and results. Threshold comparisons use the unrounded ratio.
- **Peak_Progress**: The highest Progress a Player reached at any time during the Match, determined by the Game_Server after each accepted Keystroke. Peak_Progress is used for the participation reward so that Backspace, Phantom_Placeholders and disconnection cannot erase earned credit.
- **Mistake**: An entry in the Typed_Buffer that differs from the Passage character at the same position. Every Phantom_Placeholder is a Mistake.
- **WPM**: Words per minute, computed as (Correct_Prefix length divided by 5) divided by elapsed minutes since Start_Time, or since Start_Time until the Player's finish time for a finished Player, rounded to one decimal place. Phantom_Placeholders never contribute to WPM.
- **Accuracy**: The number of Counted_Keystrokes that were correct, divided by the total number of Counted_Keystrokes, expressed as a percentage rounded to one decimal place for display. Accuracy is 100 when no Counted_Keystrokes exist. The accuracy threshold is compared on the unrounded ratio.
- **Counted_Keystroke**: A Keystroke that is one of the following, marked correct or incorrect: a printable character appended to the Typed_Buffer under the normal typing rules, a DOUBLE_TAP_CURSE registering press that appends a character, or a DOUBLE_TAP_CURSE wrong press. Backspace Keystrokes, Arming_Presses, replaced Arming_Presses, Keystrokes that append a Phantom_Placeholder, NO_OP Keystrokes on a full Typed_Buffer and every rejected Keystroke (including RATE_LIMITED) are not Counted_Keystrokes.
- **Finish**: The event in which a Player's Typed_Buffer becomes exactly equal to the Passage. A Typed_Buffer containing a Phantom_Placeholder or any other Mistake is never equal to the Passage.
- **Room_Queue_Sequence**: The strictly increasing number assigned by the Room's single ordered event queue to each event when it is dequeued.
- **Finish_Order_Key**: The pair of the elapsed Game_Server_Clock time from Start_Time to the instant the completing Keystroke is dequeued and the Room_Queue_Sequence of that Keystroke. Finished Players are ordered by ascending Finish_Order_Key, comparing the elapsed time first and the Room_Queue_Sequence second.
- **Winner**: The Player whose Finish has the lowest Finish_Order_Key in a Match, provided that at the moment of that Finish at least one other Active_Player existed. A Match has at most one Winner. A Match whose first Finisher had no other Active_Player has no Winner.
- **Power**: One of the ten Powers of the Power Roster of Requirement 45: PHANTOM_FINGERS, SHADOW_FLICKER, SUDDEN_SHIFT, DOUBLE_TAP_CURSE, MIRROR_CURSE, BACKSPACE_BAN, EXORCISM, IRON_WILL, BLOOD_TAX, ADRENALINE_RUSH. *[Superseded by Requirement 45: the earlier four Powers FLIP_CURSE, DOUBLE_TAP_CURSE, FOG_OF_FEAR and PHANTOM_FINGERS are replaced]*
- **Power_Charge**: One consumable unit of a Power held in a Player's Inventory.
- **Inventory**: The persistent count of Power_Charges per Power owned by a Player.
- **Caster**: The Player who activates a Power.
- **Target**: The opponent Player affected by a Power.
- **Effect**: An active instance of a Power on a Target, with a Game_Server_Clock start timestamp and a Game_Server_Clock expiry timestamp.
- **Armed_Character**: The single character that the Game_Server holds as pending under DOUBLE_TAP_CURSE after the first valid press, waiting for a second distinct press of the same character.
- **Arming_Press**: The Keystroke that sets the Armed_Character. It leaves the Typed_Buffer unchanged and is not a Counted_Keystroke.
- **Power_Cooldown**: The minimum interval a Caster must wait between two successful Power activations. **[Config]**
- **Coins**: The persistent in-game currency of a Player.
- **Shop**: The interface and service through which Players exchange Coins for Power_Charges.
- **Purchase_Id**: The client-generated idempotency key of one purchase request, 16 to 64 characters from letters, digits, underscore and hyphen, unique per Player.
- **Price_Table**: The configurable mapping from each Power to its Coin price. **[Config]**
- **Reward_Table**: The configurable values for starting balance, participation reward, win reward, accuracy bonus, accuracy threshold, participation progress threshold, Reward_Cap amount and reward cap window. **[Config]**
- **Match_Reward**: A Coin credit of type participation, win or accuracy bonus granted for a Match. Starting balance and purchases are not Match_Rewards.
- **Reward_Cap**: The maximum total of granted Match_Rewards per Player in any rolling 60-minute window. The default is 100 Coins. **[Config]**
- **Transaction_Ledger**: The persistent record of every Coin credit and debit, each with a unique reference key. Each Match_Reward entry also records the requested amount, the granted amount and a capped flag.
- **Payment_Status**: The persisted status of a Closed_Match result: UNPAID (result stored, rewards not yet processed) or PAID (rewards processed, including rewards truncated to zero by the Reward_Cap). A Closed_Match with Payment_Status UNPAID is an Unpaid_Match.
- **Event_Budget**: The maximum number of Realtime_Channel events of all kinds that one Realtime_Channel connection may submit per second. **[Config]**
- **Disconnect_Grace_Period**: The interval after a Realtime_Channel drops during which the Player may reconnect without losing Room membership. **[Config]**
- **DNF**: Did Not Finish. The final result of a Player who has not Finished when the Match closes or who left or was removed during the race.
- **Statistics_Screen**: The Game_Client screen showing a Player's lifetime statistics and Match history. Its navigation label is ARCHIVE.
- **Matchmaking_Queue**: The in-memory, first-in-first-out list of Queue_Entries held by the Game_Server. It holds at most one Queue_Entry per Player and is lost when the Game_Server process stops.
- **Queue_Entry**: The record of one searching Player in the Matchmaking_Queue, holding the Player, the Game_Server_Clock enqueue time and the wall-clock enqueue timestamp for display.
- **Search_Status**: The matchmaking state reported to a Player: SEARCHING (the Player has a Queue_Entry) or IDLE (the Player has none).
- **Matchmade_Room**: A Room created by the Game_Server for two paired Players under Requirement 42. A Matchmade_Room has a Room_Code, holds at most 2 members and cannot be joined by Room_Code.
- **Match_Found_Delay**: The interval between the creation of a Matchmade_Room and the automatic start of its first Countdown, during which both Game_Clients show the match-found state ("FREQUENCY LOCKED"). The default is 2 seconds. **[Config]**
- **Display_Typeface**: Space Grotesk, used for headings and interface text. **Data_Typeface**: IBM Plex Mono, used for passages, Room_Codes, numbers and technical labels. *[Display_Typeface superseded by Requirement 44; Data_Typeface unchanged]*
- **Match_Duration**: The length of a timed Match in seconds, 120 by default. **[Config: match_duration_seconds]**
- **Match_Deadline**: The Game_Server_Clock monotonic instant Start_Time plus Match_Duration at which a timed Match closes.
- **Text_Stream**: The single text of a timed Match, built from unique random Passages joined by single spaces, between min_stream_length and min_stream_length plus 300 characters long. It is the Passage of the Match for Requirements 10 and 11.
- **Correct_Chars**: The Correct_Prefix length of a Player's Typed_Buffer against the Text_Stream at the moment of reading, or at the DNF instant for a DNF Player.
- **Net_WPM (score)**: Correct_Chars divided by 5, divided by the Match_Duration in minutes, rounded to one decimal place for display.
- **Full_Time_Player**: A Player who is not DNF at the Match_Deadline. The result of a Full_Time_Player is FINISHED.
- **Buffer_Digest**: The CRC-32 (IEEE) of a Typed_Buffer computed over one byte per entry (the ASCII code of a character, 0x00 for a Phantom_Placeholder) and written as 8 lowercase hexadecimal characters.
- **Passage_Area**: The region of the typing arena that renders the Text_Stream window and the caret.
- **Atmosphere_Element**: Any grain, vignette, splatter, fog, photograph, filter or blend effect used for mood.
- **Power_Category**: The class of a Power: Disruption, Heavy Offense, Tactical Control, Reactive Defense, Proactive Defense, Punisher or Self-Buff.
- **Offensive_Power**: A Power cast on an opponent: PHANTOM_FINGERS, SHADOW_FLICKER, SUDDEN_SHIFT, DOUBLE_TAP_CURSE, MIRROR_CURSE, BACKSPACE_BAN or BLOOD_TAX.
- **Self_Power**: A Power cast on the Caster: EXORCISM, IRON_WILL or ADRENALINE_RUSH. For a Self_Power the Caster is also the Target.
- **Curse**: An active Effect of an Offensive_Power on a Target.
- **Ward**: The Effect of IRON_WILL on its Caster. A Ward is not a Curse.
- **Loadout**: The ordered list of 0 to 4 distinct Powers that a Player selected in the Lobby.
- **Loadout_Snapshot**: The ordered list of Powers fixed for a Player when a Countdown begins, which binds Alt+1 to Alt+4 for that Match.
- **Match_Seed**: A 64-bit random value generated by the Game_Server at the start of each Countdown, held only on the Game_Server and never sent to a Game_Client. Every random choice of a Power in the Match derives from it.
- **Shifted_Position**: A zero-based position in the Text_Stream at which the expected lowercase letter is replaced by its uppercase letter under SUDDEN_SHIFT.
- **Expected_Character**: The character the Game_Server compares a typed entry against at a position: the Text_Stream character, or its uppercase form at a Shifted_Position.
- **QWERTY_Adjacent**: A relation between two different letters on the standard staggered QWERTY layout with rows qwertyuiop, asdfghjkl and zxcvbnm whose horizontal offsets are 0, 0.25 and 0.75 key widths. Two letters are adjacent when they lie in the same row and are neighbours, or lie in neighbouring rows with key centres less than one key width apart horizontally. The relation ignores letter case.
- **Typo**: A Counted_Keystroke that the Game_Server records as incorrect after ADRENALINE_RUSH correction has been applied.
- **Original_Art**: An SVG illustration, emblem, wordmark or motif authored for HEYTYPE in this repository, as opposed to a photograph or a third-party image.
- **Ribbon_Strip**: The typewriter-ribbon motif (two spools joined by a stitched ribbon) drawn around the Passage_Area, outside its text box.
- **Ink_Bleed_Reveal**: The one-time reveal of a heading or stamp in which the lettering spreads from a point as ink does on paper.

## Requirements

### Requirement 1: Username Entry and Player Identity

**User Story:** As a new player, I want to enter a username and start playing without an account, so that I can join a game quickly.

#### Acceptance Criteria

1. WHEN a Player submits a valid Username that is not in use, THE Game_Server SHALL, in one Database transaction, create a Player record with the starting Coin balance from the Reward_Table and record a Transaction_Ledger credit with the reference key starting_balance:<player_id>, and SHALL then return a Player_Token.
2. IF a submitted Username is shorter than 3 characters, longer than 16 characters or contains a character other than letters, digits and underscores, THEN THE Game_Server SHALL reject the submission with an error message that states the violated rule.
3. IF a submitted Username matches an existing Username ignoring letter case and the request does not carry the Player_Token of that Username, THEN THE Game_Server SHALL reject the submission with a "username taken" error.
4. WHEN a Game_Client presents a valid Player_Token, THE Game_Server SHALL restore the associated Player record, Coin balance and Inventory without requiring Username re-entry.
5. IF a Game_Client presents a Player_Token that matches no Player record, THEN THE Game_Server SHALL reject the token and the Game_Client SHALL display the Username entry screen.
6. THE Game_Server SHALL store only the hash of each Player_Token in the Database.
7. WHEN the Game_Server issues a Player_Token, THE Game_Server SHALL generate it from a cryptographically secure random source with at least 256 bits of entropy.
8. THE Game_Server SHALL treat a Username as a display name only and SHALL NOT accept a Username as proof of identity for any request or event.
9. THE Game_Server SHALL compare presented Player_Token hashes with stored hashes using a constant-time comparison.
10. THE Game_Server SHALL return a Player_Token only in the response to the registration request that created the Player.

### Requirement 2: Persistent Player Data

**User Story:** As a player, I want my coins, powers and match history saved, so that my progress remains when I return.

#### Acceptance Criteria

1. THE Database SHALL persist for each Player the Username, Coin balance, Inventory, lifetime statistics and Match results.
2. WHEN a Coin balance, Inventory or Match result changes, THE Game_Server SHALL commit the change to the Database before sending a confirmation to the Game_Client.
3. IF a Database write fails, THEN THE Game_Server SHALL leave the previously stored values unchanged and send an error message to the affected Game_Client.
4. THE Database SHALL enforce that no Coin balance is below zero and no Inventory count is below zero.
5. THE Game_Server SHALL commit every Coin balance change in the same Database transaction as its Transaction_Ledger entry, so that for every Player the Coin balance equals the sum of the Player's granted credit amounts minus the sum of the Player's debit amounts in the Transaction_Ledger, including the starting balance entry.

### Requirement 3: Room Creation

**User Story:** As a player, I want to create a private room, so that I can play with friends.

#### Acceptance Criteria

1. WHEN a Player with a registered Username requests a new Room, THE Game_Server SHALL create a Room in LOBBY state, assign the Player as Host, and return a Room_Code that is unique among all active Rooms.
2. THE Game_Server SHALL allow each Player to be a member of at most one Room at a time.
3. IF a Player who is already a member of a Room requests a new Room, THEN THE Game_Server SHALL reject the request with an error that identifies the current Room_Code.
4. WHEN a Room has had no connected members for 10 minutes, THE Game_Server SHALL delete the Room and release its Room_Code. **[Config]**

### Requirement 4: Joining a Room

**User Story:** As a player, I want to join a room with a code, so that I can play with the people who invited me.

#### Acceptance Criteria

1. WHEN a Player submits a Room_Code of an existing Room in LOBBY state that has fewer than 4 members, THE Game_Server SHALL add the Player to the Room and broadcast the updated member list to all Room members.
2. IF a submitted Room_Code is not 6 characters or matches no active Room, THEN THE Game_Server SHALL reject the request with a "room not found" error.
3. IF the Room already has 4 members, THEN THE Game_Server SHALL reject the join request with a "room full" error.
4. IF the Room is in COUNTDOWN, RACING or FINISHED state, THEN THE Game_Server SHALL reject the join request with a "match in progress" error.
5. WHEN a Player submits a Room_Code, THE Game_Server SHALL treat the Room_Code case-insensitively.
6. IF a Player who is already a member of another Room submits a join request, THEN THE Game_Server SHALL reject the request with an error that identifies the current Room_Code.
7. THE Game_Server SHALL apply the join-attempt limits of Requirement 40 to every join request.

### Requirement 5: Lobby and Ready State

**User Story:** As a player in a lobby, I want to see who is present and mark myself ready, so that the race starts when everyone is prepared.

#### Acceptance Criteria

1. WHILE a Room is in LOBBY state, THE Game_Client SHALL display each member's Username, Ready status, Host indicator and the Room_Code.
2. WHEN a Player toggles Ready, THE Game_Server SHALL update that Player's Ready flag and broadcast the change to all Room members within 500 ms.
3. WHEN a Player joins or leaves a Room in LOBBY state, THE Game_Server SHALL reset that Player's Ready flag to not Ready and keep all other Ready flags unchanged.
4. WHEN a Player marks Ready while the Room has fewer than 2 members, THE Game_Server SHALL keep the flag set and SHALL NOT start a Countdown.
5. WHILE a Room is in LOBBY state, THE Game_Server SHALL accept power purchases and Inventory views from members but SHALL reject Power activation.

### Requirement 6: Leaving a Room and Host Succession

**User Story:** As a player, I want to leave a room and have the room continue without me, so that others are not stuck.

#### Acceptance Criteria

1. WHEN a Player requests to leave a Room in LOBBY state, THE Game_Server SHALL remove the Player and broadcast the updated member list.
2. WHEN the Host leaves or is removed from a Room, THE Game_Server SHALL assign the Host role to the remaining member with the earliest join time.
3. WHEN the last member leaves a Room, THE Game_Server SHALL delete the Room immediately.
4. WHEN a Player requests to leave a Room during RACING, THE Game_Server SHALL mark the Player as DNF and keep the Match running for the remaining Players.
5. WHEN a Match reaches FINISHED, THE Game_Server SHALL return the Room to LOBBY state with every member set to not Ready once any member requests a rematch or after 30 seconds on the results screen, whichever occurs first. **[Config]**

### Requirement 7: Countdown and Race Start Synchronization

**User Story:** As a player, I want all racers to start at exactly the same time, so that the race is fair.

#### Acceptance Criteria

1. WHEN a Room in LOBBY state has between 2 and 4 members and every member is Ready, THE Game_Server SHALL select one Passage, create a Match with a new Match_Id in COUNTDOWN state, set the Room_State to COUNTDOWN, set the Current_Match pointer and broadcast the Match_Id, the Passage, the Countdown end timestamp and the current Game_Server_Clock time to all members.
2. WHILE a Room is in COUNTDOWN state, THE Game_Client SHALL display a countdown of 3, 2, 1 derived from the Game_Server timestamps adjusted for the measured clock offset.
3. WHEN the Countdown reaches zero, THE Game_Server SHALL set the Match_State and Room_State to RACING, record the Start_Time, set every Player's last Consumed_Sequence_Number to 0 and fill every Player's Keystroke token bucket (Requirement 37).
4. WHILE a Room is in COUNTDOWN state, THE Game_Server SHALL reject all typing Keystrokes with the reason NOT_RACING without consuming a Sequence_Number, and the Game_Client SHALL disable the typing input.
5. IF a member becomes not Ready, leaves or loses the Realtime_Channel during COUNTDOWN, THEN THE Game_Server SHALL cancel the Countdown immediately, set the Match_State to CANCELLED, return the Room to LOBBY state, set the Ready flag of that member to not Ready, keep the Ready flags of all other members unchanged and notify all members of the cancellation reason.
6. THE Game_Server SHALL compute Start_Time from the single Game_Server_Clock so that all members in the Room share one Start_Time.
7. WHEN a Match_State or Room_State changes, THE Game_Server SHALL validate that the change is a legal transition as defined in the Glossary and SHALL reject any other transition.
8. WHEN a Game_Client opens a Realtime_Channel and every 30 seconds afterward, THE Game_Client SHALL measure the clock offset from at least 5 ping samples and SHALL use the offset of the sample with the median round-trip time, while the Game_Server timestamps remain authoritative for all outcomes.

### Requirement 8: Passage Selection

**User Story:** As a player, I want a fair and readable passage, so that the race tests typing skill.

#### Acceptance Criteria

1. THE Passage_Library SHALL contain at least 20 Passages, each between 150 and 300 characters long, composed of printable ASCII characters and single spaces.
2. WHEN a Countdown begins, THE Game_Server SHALL select one Passage at random from the Passage_Library, excluding the Passage used in the Room's previous Match.
3. THE Game_Server SHALL send the identical Passage text to every Player in the Match.
4. THE Game_Server SHALL store the Passage identifier with each Match result.

### Requirement 9: Match Completion, Winner and Closure

**User Story:** As a player, I want the first finisher declared the winner and every race to end in bounded time, so that the race result is clear and no race hangs.

#### Acceptance Criteria

1. WHEN a Player Finishes during RACING, THE Game_Server SHALL record the Finish_Order_Key, the wall-clock finish timestamp, the final WPM and the final Accuracy for that Player and broadcast the Finish to all Room members. *[Superseded by Requirement 43]*
2. WHEN the first Player Finishes in a Match and at least one other Active_Player exists at that moment, THE Game_Server SHALL declare the Finisher the Winner. *[Superseded by Requirement 43]*
3. IF the first Player to Finish in a Match has no other Active_Player at that moment because all other Players left or were marked DNF, THEN THE Game_Server SHALL record the Finish without declaring a Winner. *[Superseded by Requirement 43]*
4. THE Game_Server SHALL order Finished Players by ascending Finish_Order_Key, where the elapsed monotonic time is compared first and the Room_Queue_Sequence is the final tie-break key, so that no two Finished Players share a rank. *[Superseded by Requirement 43]*
5. WHEN the Winner is declared, THE Game_Server SHALL allow the remaining unfinished Active_Players to continue typing for the Post_Finish_Window of 30 seconds. **[Config]** *[Superseded by Requirement 43]*
6. THE Game_Server SHALL close each Match no later than Max_Race_Duration after Start_Time, measured on the Game_Server_Clock, and the Game_Client timer SHALL only display the remaining time derived from Game_Server timestamps. *[Superseded by Requirement 43]*
7. WHEN the first of the following occurs, THE Game_Server SHALL set the Match_State to FINISHED, mark every unfinished Player as DNF (including each disconnected Player within the Disconnect_Grace_Period, whose grace timer is then cancelled) and broadcast the final results: every Player has Finished, left or been marked DNF; the Post_Finish_Window has elapsed since the Winner was declared; Max_Race_Duration has elapsed since Start_Time. *[Superseded by Requirement 43]*
8. IF nobody Finished when the Match closes, THEN THE Game_Server SHALL record no Winner and no Match_Reward of any type, including participation, for that Match. *[Superseded by Requirement 43]*
9. IF only one Active_Player remains in a RACING Match because all others left or were marked DNF, THEN THE Game_Server SHALL allow that Player to continue until the Match closes, and WHEN that Player Finishes THE Game_Server SHALL declare no Winner and grant no win reward under Requirement 25. *[Superseded by Requirement 43]*
10. THE Game_Server SHALL rank Finished Players first under criterion 4, followed by DNF Players by Progress at closure or DNF descending, and SHALL rank DNF Players with equal Progress by earlier Room join time first. *[Superseded by Requirement 43]*
11. THE Game_Server SHALL assign each finish time from the Game_Server_Clock when the completing Keystroke is dequeued and SHALL NOT use any time value supplied by a Game_Client.
12. WHEN the Match_State becomes FINISHED, THE Game_Server SHALL close the Match so that its results, ranks, finish order and the reward entitlements of Requirement 25 cannot change afterward, while the first payment of the Match_Rewards may complete after closure under Requirement 26 and, once paid, SHALL never change.
13. WHILE a Match is a Closed_Match, THE Game_Server SHALL reject every Keystroke naming that Match_Id with the reason MATCH_CLOSED and every Power activation naming that Match_Id with the reason MATCH_CLOSED, taking precedence over all other rejection reasons except NOT_MEMBER, subject to the precedence of Requirement 36 criterion 2.
14. WHILE a Player has Finished, THE Game_Server SHALL reject that Player's Keystrokes with the reason PLAYER_FINISHED and that Player's Power activations with the reason CASTER_FINISHED, subject to the precedence of Requirement 36 criterion 2 and Requirement 15 criterion 2.


### Requirement 10: Character-by-Character Typing

**User Story:** As a player, I want to see each character I type judged immediately, so that I know how I am doing.

#### Acceptance Criteria

1. WHEN a printable-character Keystroke reaches step S10 of Requirement 36 during RACING, the Typed_Buffer is shorter than the Passage and neither DOUBLE_TAP_CURSE nor PHANTOM_FINGERS governs the Keystroke under Requirement 22, THE Game_Server SHALL append the character to the Typed_Buffer, count the Keystroke as a Counted_Keystroke and acknowledge it with the outcome APPLIED.
2. WHEN a character is appended at a position where it matches the Passage character, THE Game_Client SHALL display that character as correct.
3. WHEN a character is appended at a position where it differs from the Passage character, THE Game_Client SHALL display that character as a Mistake and the Game_Server SHALL count the Counted_Keystroke as incorrect.
4. WHILE the Typed_Buffer contains a Mistake, THE Game_Server SHALL accept further characters into the Typed_Buffer up to the Passage length, and SHALL NOT increase Progress beyond the Correct_Prefix.
5. WHEN a printable-character Keystroke passes steps S1 to S5 while the Typed_Buffer length equals the Passage length (the Typed_Buffer then contains a Mistake), THE Game_Server SHALL acknowledge the Keystroke with the outcome NO_OP, leave the Typed_Buffer unchanged, SHALL NOT count the Keystroke as a Counted_Keystroke, SHALL NOT set an Armed_Character, SHALL NOT append a Phantom_Placeholder, and SHALL consume its Sequence_Number.
6. THE Game_Client SHALL display the next expected character with a distinct cursor marker.
7. THE Game_Server SHALL treat letter case, spaces and punctuation as significant when comparing characters to the Passage.
8. IF a Keystroke is submitted by a Player who has Finished or been marked DNF, THEN THE Game_Server SHALL reject the Keystroke with the reason PLAYER_FINISHED or PLAYER_DNF and leave all state unchanged, subject to the precedence of Requirement 36 criterion 2.
9. IF a Keystroke names the Current_Match while the Match is in COUNTDOWN, THEN THE Game_Server SHALL reject the Keystroke with the reason NOT_RACING, and IF a Keystroke names the Match_Id of a Closed_Match of the Room, THEN THE Game_Server SHALL reject the Keystroke with the reason MATCH_CLOSED, in both cases leaving all state unchanged and subject to the precedence of Requirement 36 criterion 2.

### Requirement 11: Backspace Rules

**User Story:** As a player, I want to correct my mistakes with backspace, so that I can recover from errors.

#### Acceptance Criteria

1. WHEN the Game_Server receives a Backspace Keystroke and the Typed_Buffer is not empty, THE Game_Server SHALL remove the last entry of the Typed_Buffer (a character, a Mistake or a Phantom_Placeholder) and acknowledge the Keystroke with the outcome APPLIED.
2. WHEN the Game_Server receives a Backspace Keystroke and the Typed_Buffer is empty, THE Game_Server SHALL leave the Typed_Buffer unchanged, clear any Armed_Character and acknowledge the Keystroke with the outcome NO_OP and the Armed_Character reported as none.
3. THE Game_Server SHALL exclude Backspace Keystrokes from Counted_Keystrokes.
4. WHEN a Backspace removes an entry that is inside the Correct_Prefix, THE Game_Server SHALL decrease the Correct_Prefix length by one and the Progress SHALL decrease accordingly.
5. WHEN a Backspace removes a Mistake or a Phantom_Placeholder, THE Game_Server SHALL leave the Counted_Keystroke tally unchanged, so that an earlier incorrect Counted_Keystroke continues to reduce Accuracy.
6. THE Game_Client SHALL treat the Backspace key only as a single-entry delete, SHALL discard Backspace events that carry a modifier key, and SHALL NOT support deleting whole words.
7. THE Game_Client SHALL discard auto-repeat events of a held Backspace key under Requirement 14 criterion 2, so that each physical press removes at most one entry, and this behavior is accepted MVP behavior.
8. WHEN a Backspace Keystroke is processed, THE Game_Server SHALL clear any pending Armed_Character whether or not the Typed_Buffer was empty.

### Requirement 12: Progress, WPM and Accuracy

**User Story:** As a player, I want live speed and accuracy numbers, so that I can gauge my performance.

#### Acceptance Criteria

1. THE Game_Server SHALL compute Progress, WPM and Accuracy for each Player from the Typed_Buffer and Counted_Keystrokes it maintains.
2. WHILE a Match is in RACING, THE Game_Client SHALL display the local Player's WPM and Accuracy, updated at least once per second.
3. WHILE a Match is in RACING, THE Game_Server SHALL broadcast each Player's Progress to all Room members at most every 100 ms and within 500 ms of a change at the 95th percentile.
4. WHEN a Player Finishes, THE Game_Server SHALL freeze that Player's WPM and Accuracy at the Finish time. *[Superseded by Requirement 43]*
5. WHEN fewer than 1 second has elapsed since Start_Time, THE Game_Server SHALL report a WPM of 0.
6. THE Game_Server SHALL compute WPM only from the Correct_Prefix length, so that Mistakes and Phantom_Placeholders never increase WPM or Progress.
7. THE Game_Client SHALL submit only Keystroke events as typing input and SHALL NOT submit Progress, WPM, Accuracy, Finish or elapsed-time values as inputs to the Game_Server.
8. IF a Game_Client event carries a Progress, WPM, Accuracy, Finish or timestamp field, THEN THE Game_Server SHALL ignore that field, process the remaining event under Requirement 36 and compute the value itself.
9. THE Game_Server SHALL round WPM and Progress to one decimal place for display and results, and SHALL compare the accuracy threshold and the participation progress threshold of Requirement 25 on the unrounded ratios.
10. THE Game_Server SHALL exclude Keystrokes that append a Phantom_Placeholder from Accuracy, so that a Phantom_Placeholder earns neither accuracy credit nor accuracy penalty.

### Requirement 13: Race Completion Rule

**User Story:** As a player, I want a clear definition of finishing, so that the winner is unambiguous.

#### Acceptance Criteria

1. WHEN the Typed_Buffer becomes exactly equal to the Passage, THE Game_Server SHALL record the Player as Finished. *[Superseded by Requirement 43]*
2. WHEN a Player Finishes, THE Game_Server SHALL reject every further Keystroke from that Player with the reason PLAYER_FINISHED, subject to the precedence of Requirement 36 criterion 2. *[Superseded by Requirement 43]*
3. IF the Typed_Buffer equals the Passage length but contains a Mistake or a Phantom_Placeholder, THEN THE Game_Server SHALL NOT record a Finish. *[Superseded by Requirement 43]*

### Requirement 14: Anti-Paste and Client Input Rules

**User Story:** As a player, I want pasting and scripted input blocked, so that races are decided by typing.

#### Acceptance Criteria

1. WHEN the Game_Client detects a paste, drop, cut or input-method composition event in the typing input, THE Game_Client SHALL discard the event and SHALL NOT send any Keystroke for it.
2. WHEN the Game_Client detects a key event flagged as an operating-system auto-repeat of a held key, THE Game_Client SHALL discard the event and SHALL NOT send any Keystroke for it, so that a held key produces one Keystroke per physical press, and this applies to Backspace as accepted MVP behavior.
3. WHEN the Player performs one physical key press, THE Game_Client SHALL send exactly one Keystroke carrying the Match_Id, a new Event_Id and the Sequence_Number defined by Requirement 36 criterion 15, where the Sequence_Number starts at 1 for each Player in each Match.
4. WHEN the Game_Client receives neither an acknowledgement nor a rejection for a Keystroke within 1 second of sending it, THE Game_Client SHALL retransmit the Keystroke once with the original Event_Id and Sequence_Number on the same Realtime_Channel connection, and SHALL NOT retransmit any Keystroke after a reconnection, a SEQUENCE_GAP rejection or a resynchronization.
5. IF the Game_Server receives a Keystroke that carries more than one character, THEN THE Game_Server SHALL reject the Keystroke with the reason INVALID_KEY and leave the Typed_Buffer unchanged.
6. IF the Game_Server receives a Keystroke whose key value is neither one printable ASCII character (codes 32 to 126) nor the Backspace key, THEN THE Game_Server SHALL reject the Keystroke with the reason INVALID_KEY.
7. IF the Game_Server receives a Keystroke from a Realtime_Channel that is not bound to a member of the Room, THEN THE Game_Server SHALL reject the Keystroke with the reason NOT_MEMBER.
8. IF a Keystroke names a Match_Id that is neither the Current_Match nor a Closed_Match of the Room, THEN THE Game_Server SHALL reject the Keystroke with the reason WRONG_MATCH.
9. THE Game_Server SHALL apply the ordered processing pipeline, sequence handling, acknowledgement and rejection reporting of Requirement 36, the rate limit of Requirement 37 and the Event_Budget of Requirement 40 to every Keystroke.
10. THE Game_Server SHALL enforce a distinct physical press only as a distinct Event_Id with a distinct Sequence_Number, as recorded in the section "Known MVP Limitations".

### Requirement 15: Power Inventory and Activation

**User Story:** As a player, I want to spend a power charge on an opponent during a race, so that I can slow them down.

#### Acceptance Criteria

1. WHEN a Caster requests activation of a Power against a Target, THE Game_Client SHALL send a request carrying the Match_Id, a new Activation_Request_Id, the Power and the Target, and THE Game_Server SHALL take the Caster from the authenticated Realtime_Channel.
2. WHEN the Game_Server receives an activation request, THE Game_Server SHALL validate in one atomic operation, stopping at the first failing check in this order, and SHALL on full success deduct exactly one Power_Charge and create the Effect: (a) the Realtime_Channel is bound to a member of the Room (NOT_MEMBER); (b) the Match_Id is the Current_Match or a Closed_Match (WRONG_MATCH), and a Closed_Match gives MATCH_CLOSED; (c) the Activation_Request_Id was not processed before (DUPLICATE_REQUEST); (d) the limits of Requirement 40 (RATE_LIMITED); (e) the Power is one of the four Powers (INVALID_POWER) *[superseded by Requirement 45 criteria 1 and 14: ten Powers, plus a Loadout check and a Self_Power rule]*; (f) the Match_State is RACING (NOT_RACING); (g) the Caster has not Finished and is not DNF (CASTER_FINISHED, CASTER_DNF); (h) the Target satisfies Requirement 16 (INVALID_TARGET, TARGET_UNAVAILABLE); (i) the Power_Cooldown has elapsed (COOLDOWN); (j) the Caster owns at least one Power_Charge of that Power (NO_CHARGE); (k) no Effect of the same Power is active on the Target (ALREADY_ACTIVE).
3. IF any validation in criterion 2 fails, THEN THE Game_Server SHALL leave the Inventory unchanged, create no Effect and return the corresponding Activation_Rejection_Reason together with an error message that states the failed rule.
4. WHEN an Effect is created, THE Game_Server SHALL record the Effect start timestamp and expiry timestamp from the Game_Server_Clock and broadcast the Power, Caster, Target, start timestamp and expiry timestamp to all Room members.
5. WHEN two activations are submitted concurrently by the same Caster for the last remaining Power_Charge of a Power, THE Game_Server SHALL accept exactly one and reject the other with the reason NO_CHARGE.
6. THE Game_Server SHALL enforce a Power_Cooldown of 5 seconds per Caster applying across all Powers, measured from the Game_Server_Clock time of the Caster's last successful activation, and a rejected activation SHALL NOT start the Power_Cooldown. **[Config]**
7. THE Game_Server SHALL define the duration of each Power as FLIP_CURSE 5 seconds, DOUBLE_TAP_CURSE 7 seconds, FOG_OF_FEAR 5 seconds and PHANTOM_FINGERS 5 seconds. **[Config]** *[Superseded by Requirement 45 criteria 1 and 3: the durations of the ten Powers are listed in the Power Roster]*
8. WHEN a Power_Charge is deducted, THE Database SHALL persist the new Inventory count before the Effect is broadcast.
9. THE Game_Client SHALL display each owned Power with its remaining charge count and disable activation for a Power with zero charges or while the Power_Cooldown is running. *[Superseded in part by Requirement 45 criterion 12: during a Match the Game_Client displays the Powers of the Loadout_Snapshot]*
10. WHEN the Game_Server receives a request whose Activation_Request_Id was already processed for that Caster in that Match, THE Game_Server SHALL reject it with the reason DUPLICATE_REQUEST, return the original outcome, and SHALL NOT deduct a second Power_Charge or create a second Effect.
11. WHEN an activation request passes the check of criterion 2(c), THE Game_Server SHALL record its Activation_Request_Id and outcome for the remainder of the Match.

### Requirement 16: Targeting Rules

**User Story:** As a player, I want clear rules about whom I can target, so that powers are predictable.

#### Acceptance Criteria

1. THE Game_Server SHALL accept as Target only a Player who is a member of the Caster's Room and is a different Player from the Caster.
2. IF the Target has Finished, is marked DNF or has left the Match, THEN THE Game_Server SHALL reject the activation with the reason TARGET_UNAVAILABLE and SHALL NOT deduct a Power_Charge.
3. IF the Target is disconnected, THEN THE Game_Server SHALL reject the activation with the reason TARGET_UNAVAILABLE and SHALL NOT deduct a Power_Charge.
4. WHILE a Room has exactly two Players racing, THE Game_Client SHALL preselect the single opponent as the Target. *[Criteria 4 to 6 apply to Offensive_Powers only; Self_Powers take the Caster as Target, Requirement 45 criterion 13]*
5. WHILE a Room has three or four Players racing, THE Game_Client SHALL require the Caster to select one Target per activation.
6. THE Game_Server SHALL apply each activation to exactly one Target.
7. IF the Caster has Finished or is marked DNF, THEN THE Game_Server SHALL reject the activation with the reason CASTER_FINISHED or CASTER_DNF and SHALL NOT deduct a Power_Charge.
8. IF an activation names the Current_Match while the Match is in COUNTDOWN or the Room is in LOBBY state, THEN THE Game_Server SHALL reject the activation with the reason NOT_RACING, and IF an activation names a Closed_Match of the Room, THEN THE Game_Server SHALL reject it with the reason MATCH_CLOSED, in both cases without deducting a Power_Charge.
9. IF an activation names a Target that is the Caster or is not a member of the Caster's Room, THEN THE Game_Server SHALL reject the activation with the reason INVALID_TARGET and SHALL NOT deduct a Power_Charge.
10. THE Game_Server SHALL take the Caster identity from the authenticated Realtime_Channel and SHALL ignore any Caster identifier in the activation payload.
11. IF an activation names a Match_Id that is neither the Current_Match nor a Closed_Match of the Room, THEN THE Game_Server SHALL reject the activation with the reason WRONG_MATCH and SHALL NOT deduct a Power_Charge.

### Requirement 17: Effect Duration, Expiration and Overlap

**User Story:** As a player, I want powers to end on time and combine fairly, so that sabotage is exciting but not unfair.

#### Acceptance Criteria

1. THE Game_Server SHALL end every Effect when the Game_Server_Clock reaches the Effect expiry timestamp and broadcast the expiration to all Room members.
2. THE Game_Client SHALL derive the displayed remaining duration from Game_Server timestamps adjusted for the measured clock offset and SHALL NOT end an Effect on its own timer without the Game_Server expiration.
3. IF a Target already has an active Effect of the same Power, THEN THE Game_Server SHALL reject a new activation of that Power on that Target with the reason ALREADY_ACTIVE and SHALL NOT deduct a Power_Charge.
4. WHILE a Target has an active Effect, THE Game_Server SHALL allow Effects of different Powers on that Target to be active at the same time, each with its own timestamps.
5. WHEN a Target Finishes, is marked DNF or the Match reaches FINISHED, THE Game_Server SHALL end all Effects on that Target immediately.
6. WHEN a Target's Realtime_Channel drops, THE Game_Server SHALL keep each active Effect running to its original expiry timestamp.
7. WHEN a Target reconnects while an Effect is still active, THE Game_Server SHALL send the Effect with its remaining duration to the Target's Game_Client.
8. WHEN a Caster disconnects, THE Game_Server SHALL keep that Caster's active Effects running to their expiry timestamps.
9. WHEN the Room returns to LOBBY, THE Game_Server SHALL hold no active Effects.
10. IF an Effect's expiry timestamp has passed, THEN THE Game_Server SHALL process Keystrokes without that Effect's rules, including Keystrokes received after expiry that were sent before expiry.
11. WHEN a Caster Finishes, is marked DNF or leaves the Room while the Match continues, THE Game_Server SHALL keep that Caster's active Effects on their Targets running to their expiry timestamps.

### Requirement 18: Flip Curse

**User Story:** As a caster, I want to flip an opponent's screen upside down, so that I disorient them.

*[Requirement 18 is superseded by Requirement 45: FLIP_CURSE is removed from the game and replaced by MIRROR_CURSE (Requirement 45 criterion 18). Migration 0007 converts owned FLIP_CURSE charges to MIRROR_CURSE. The criteria below are kept for history only and are not implemented.]*

#### Acceptance Criteria

1. WHEN a FLIP_CURSE Effect starts on a Target, THE Game_Client of the Target SHALL apply a rotation of exactly 180 degrees to the typing arena container.
2. WHILE a FLIP_CURSE Effect is active, THE Game_Server SHALL process the Target's Keystrokes under the normal typing rules.
3. WHILE a FLIP_CURSE Effect is active, THE Game_Client of the Target SHALL deliver keyboard input to the typing input without remapping keys.
4. WHEN a FLIP_CURSE Effect expires, THE Game_Client of the Target SHALL restore the typing arena rotation to 0 degrees.
5. WHILE a FLIP_CURSE Effect is active, THE Game_Client of the Target SHALL render the opponent progress display and Power indicators with a contrast ratio of at least 4.5:1 against their background, in the rotated arena.

### Requirement 19: Double Tap Curse

**User Story:** As a caster, I want to make an opponent press each key twice, so that their typing slows down.

*[Requirement 45 criterion 24 amends this requirement: the DOUBLE_TAP_CURSE duration is 6 seconds, the character compared is the Expected_Character, and a banned Backspace leaves the Armed_Character unchanged (criterion 19 of Requirement 45). All other criteria apply unchanged.]*

#### Acceptance Criteria

1. WHILE a DOUBLE_TAP_CURSE Effect is active and no PHANTOM_FINGERS Effect is active, THE Game_Server SHALL register a printable character only after two distinct Keystrokes of that character, where distinct means different Event_Ids and different Sequence_Numbers that both passed the sequence checks of Requirement 36.
2. WHILE a DOUBLE_TAP_CURSE Effect is active and no PHANTOM_FINGERS Effect is active, WHEN a printable-character Keystroke is processed, no Armed_Character is pending, the Typed_Buffer is shorter than the Passage and the character equals the Passage character at the position equal to the Typed_Buffer length, THE Game_Server SHALL set that character as the Armed_Character, leave the Typed_Buffer unchanged, exclude the Keystroke from Counted_Keystrokes and acknowledge it with the outcome ARMED.
3. WHILE a DOUBLE_TAP_CURSE Effect is active and no PHANTOM_FINGERS Effect is active, WHEN a printable-character Keystroke equals the pending Armed_Character, THE Game_Server SHALL append the character to the Typed_Buffer under the normal append rules, count the Keystroke as a correct Counted_Keystroke, clear the Armed_Character and acknowledge it with the outcome APPLIED.
4. WHILE a DOUBLE_TAP_CURSE Effect is active and no PHANTOM_FINGERS Effect is active, WHEN a printable-character Keystroke differs from the pending Armed_Character, THE Game_Server SHALL clear the Armed_Character, count the Keystroke as one incorrect Counted_Keystroke (the wrong press), leave the Typed_Buffer unchanged and acknowledge it with the outcome NO_OP, because DOUBLE_TAP_CURSE never appends a wrong character and, without PHANTOM_FINGERS, the Armed_Character always equals the expected Passage character, so that a differing character is always a wrong press and never starts a new attempt.
5. WHILE a DOUBLE_TAP_CURSE Effect is active and no PHANTOM_FINGERS Effect is active, WHEN a printable-character Keystroke is processed, no Armed_Character is pending, the Typed_Buffer is shorter than the Passage and the character differs from the Passage character at the position equal to the Typed_Buffer length, THE Game_Server SHALL leave the Typed_Buffer unchanged, arm no character, count the Keystroke as one incorrect Counted_Keystroke and acknowledge it with the outcome NO_OP.
6. WHILE a DOUBLE_TAP_CURSE Effect is active and the Typed_Buffer length equals the Passage length, WHEN a printable-character Keystroke is processed, THE Game_Server SHALL apply Requirement 10 criterion 5 and SHALL NOT arm a character.
7. WHEN a Backspace Keystroke is processed, THE Game_Server SHALL apply it as a single normal Backspace under Requirement 11 without requiring a second press, and SHALL clear any pending Armed_Character whether or not the Typed_Buffer is empty, because the expected character changes with the Typed_Buffer length.
8. THE Game_Server SHALL exclude Backspace Keystrokes and Arming_Presses from Counted_Keystrokes, and SHALL count only the registering press (criterion 3) as correct and the wrong press (criteria 4 and 5) as incorrect.
9. IF a Keystroke is rejected as DUPLICATE_EVENT, STALE_SEQUENCE, SEQUENCE_GAP or RATE_LIMITED under Requirements 36 and 37, THEN THE Game_Server SHALL leave the Armed_Character unchanged and SHALL NOT treat that Keystroke as the arming press or the second press of a pair.
10. WHEN a DOUBLE_TAP_CURSE Effect expires, THE Game_Server SHALL clear any Armed_Character without appending it to the Typed_Buffer.
11. THE Game_Server SHALL apply no time limit between the arming press and the registering press other than the Effect expiry timestamp.
12. WHILE a DOUBLE_TAP_CURSE Effect is active, THE Game_Client of the Target SHALL show a visual marker on the Armed_Character when the Game_Server acknowledges the outcome ARMED and SHALL remove the marker when a later acknowledgement reports no Armed_Character.
13. WHILE a DOUBLE_TAP_CURSE Effect and a PHANTOM_FINGERS Effect are both active, THE Game_Server SHALL apply the pairing rules of Requirement 22 criteria 6 to 9 instead of criteria 2 to 5 of this requirement.

### Requirement 20: Fog of Fear

**User Story:** As a caster, I want to blur an opponent's passage, so that reading becomes harder.

*[Requirement 20 is superseded by Requirement 45: FOG_OF_FEAR is removed from the game and replaced by SHADOW_FLICKER (Requirement 45 criterion 16). Migration 0007 converts owned FOG_OF_FEAR charges to SHADOW_FLICKER. The criteria below are kept for history only and are not implemented.]*

#### Acceptance Criteria

1. WHEN a FOG_OF_FEAR Effect starts on a Target, THE Game_Client of the Target SHALL apply a blur with a radius of at least 4 px to the displayed Passage text. **[Config]**
2. WHILE a FOG_OF_FEAR Effect is active, THE Game_Server SHALL process the Target's Keystrokes under the normal typing rules.
3. WHILE a FOG_OF_FEAR Effect is active, THE Game_Client of the Target SHALL keep the typing input focused and functional.
4. WHILE a FOG_OF_FEAR Effect is active, THE Game_Client of the Target SHALL render the Target's own cursor marker without blur and with a contrast ratio of at least 4.5:1 against the blurred Passage background.
5. WHEN a FOG_OF_FEAR Effect expires, THE Game_Client of the Target SHALL remove the blur.

### Requirement 21: Phantom Fingers

**User Story:** As a caster, I want an opponent's keypresses to advance their cursor over phantom placeholders instead of real progress, so that they must backspace and lose time.

#### Acceptance Criteria

1. WHILE a PHANTOM_FINGERS Effect is active and no DOUBLE_TAP_CURSE Effect is active, WHEN a printable-character Keystroke passes steps S1 to S8 of Requirement 36 and the Typed_Buffer is shorter than the Passage, THE Game_Server SHALL append one Phantom_Placeholder to the Typed_Buffer in place of the comparison with the expected Passage character, and acknowledge the Keystroke with the outcome APPLIED.
2. THE Game_Server SHALL append at most one Phantom_Placeholder per Keystroke and SHALL NOT store, compare or reveal the character that was pressed.
3. THE Game_Server SHALL treat each Phantom_Placeholder as a Mistake by definition, so that it does not increase the Correct_Prefix, Progress or WPM, and SHALL NOT count a Keystroke that appends a Phantom_Placeholder as a Counted_Keystroke, neither correct nor incorrect.
4. WHILE the Typed_Buffer contains a Phantom_Placeholder, THE Game_Server SHALL end the Correct_Prefix at that Phantom_Placeholder and SHALL NOT record a Finish until every Phantom_Placeholder has been removed by Backspace.
5. WHILE a PHANTOM_FINGERS Effect is active and the Typed_Buffer length equals the Passage length, WHEN a printable-character Keystroke passes steps S1 to S5, THE Game_Server SHALL acknowledge it with the outcome NO_OP and SHALL NOT append a Phantom_Placeholder, in accordance with Requirement 10 criterion 5.
6. WHILE a PHANTOM_FINGERS Effect is active and the Typed_Buffer contains a Mistake made before the Effect started, THE Game_Server SHALL append the Phantom_Placeholder after that Mistake, leaving the earlier Mistake in the Typed_Buffer.
7. WHILE a PHANTOM_FINGERS Effect is active, THE Game_Server SHALL apply Backspace Keystrokes under Requirement 11, so that one Backspace removes one Phantom_Placeholder.
8. IF a paste, drop, cut or composition event occurs while a PHANTOM_FINGERS Effect is active, THEN THE Game_Client SHALL discard the event, and IF the Game_Server receives a multi-character Keystroke, THEN THE Game_Server SHALL reject it with the reason INVALID_KEY, so that one input event appends at most one Phantom_Placeholder.
9. WHEN a PHANTOM_FINGERS Effect expires, THE Game_Server SHALL keep every Phantom_Placeholder in the Typed_Buffer until it is removed by Backspace and SHALL process subsequent Keystrokes under the normal typing rules.
10. WHEN a PHANTOM_FINGERS Effect starts while a DOUBLE_TAP_CURSE Effect is active and an Armed_Character is pending, THE Game_Server SHALL keep the Armed_Character, which is the expected Passage character at that moment.
11. WHILE a PHANTOM_FINGERS Effect is active, THE Game_Client of the Target SHALL display each Phantom_Placeholder as a themed placeholder glyph marked as a Mistake and SHALL NOT display the pressed character.

### Requirement 22: Power Interactions

**User Story:** As a player, I want overlapping powers to behave predictably, so that I can plan around them.

#### Acceptance Criteria

1. THE Game_Server SHALL process each Keystroke of a Target in the order of steps S1 to S11 defined in Requirement 36 criterion 1, where the Effect-dependent steps are S6 (removal of expired Effects), S7 (Backspace), S8 (DOUBLE_TAP_CURSE pairing), S9 (PHANTOM_FINGERS placeholder) and S10 (normal typing rules).
2. THE Game_Server SHALL treat an Effect as active for a Keystroke only when the Effect start timestamp is at or before, and the Effect expiry timestamp is after, the Game_Server_Clock value taken when the Keystroke is dequeued, and SHALL evaluate each Effect against its own timestamps independently of every other Effect.
3. WHEN an Effect expires while other Effects remain active on the same Target, THE Game_Server SHALL keep the other Effects active to their own expiry timestamps.
4. THE Game_Server SHALL classify FLIP_CURSE and FOG_OF_FEAR as presentation-only Powers and DOUBLE_TAP_CURSE and PHANTOM_FINGERS as input-affecting Powers.
5. FOR ALL Keystroke sequences, THE Game_Server SHALL produce an identical Typed_Buffer, identical Counted_Keystroke tally and identical acknowledgements whether or not FLIP_CURSE or FOG_OF_FEAR is active (invariant property).
6. WHILE a DOUBLE_TAP_CURSE Effect and a PHANTOM_FINGERS Effect are both active, WHEN a printable-character Keystroke is processed, no Armed_Character is pending and the Typed_Buffer is shorter than the Passage, THE Game_Server SHALL set the pressed character as the Armed_Character (any printable ASCII character is accepted as an Arming_Press), leave the Typed_Buffer unchanged, count nothing and acknowledge the outcome ARMED.
7. WHILE a DOUBLE_TAP_CURSE Effect and a PHANTOM_FINGERS Effect are both active, WHEN a printable-character Keystroke equals the pending Armed_Character, THE Game_Server SHALL append one Phantom_Placeholder (never the pressed character), clear the Armed_Character, count nothing and acknowledge the outcome APPLIED, so that a Phantom_Placeholder is appended only when a second distinct press of the same character registers.
8. WHILE a DOUBLE_TAP_CURSE Effect and a PHANTOM_FINGERS Effect are both active, WHEN a printable-character Keystroke differs from the pending Armed_Character, THE Game_Server SHALL replace the Armed_Character with the new character, count nothing and acknowledge the outcome ARMED.
9. WHILE a DOUBLE_TAP_CURSE Effect and a PHANTOM_FINGERS Effect are both active and the Typed_Buffer length equals the Passage length, WHEN a printable-character Keystroke passes steps S1 to S5, THE Game_Server SHALL acknowledge the outcome NO_OP, arm no character and append no Phantom_Placeholder, in accordance with Requirement 10 criterion 5.
10. WHILE a PHANTOM_FINGERS Effect is active, THE Game_Server SHALL skip the comparison of the submitted character with the expected Passage character, and SHALL NOT skip the identity, sequence, deduplication, rate-limit and key-validity checks.
11. WHEN a Backspace Keystroke is processed while any combination of Effects is active, THE Game_Server SHALL apply a normal single-entry Backspace under Requirement 11 and clear any Armed_Character.
12. WHEN a PHANTOM_FINGERS Effect expires while a DOUBLE_TAP_CURSE Effect remains active, THE Game_Server SHALL clear any Armed_Character without appending it, because the character may not equal the expected Passage character under the normal rules, and SHALL keep every Phantom_Placeholder in the Typed_Buffer.
13. WHEN a DOUBLE_TAP_CURSE Effect starts while a PHANTOM_FINGERS Effect is active, THE Game_Server SHALL start with no Armed_Character.
14. WHEN a PHANTOM_FINGERS Effect starts while a DOUBLE_TAP_CURSE Effect is active and an Armed_Character is pending, THE Game_Server SHALL keep the Armed_Character, and the next Keystroke SHALL be processed under criteria 7 and 8.
15. WHEN a Keystroke is dequeued after an Effect's expiry timestamp, THE Game_Server SHALL process the Keystroke without that Effect even when the Game_Client sent it before the expiry.
16. WHEN multiple Players target the same Player with different Powers, THE Game_Server SHALL apply all those Effects concurrently, subject to Requirement 17 criterion 3.
17. WHEN a Player is the Target of an Effect and also activates a Power, THE Game_Server SHALL process the activation normally.
18. THE Game_Server SHALL process every one of the 11 combinations of two or more Powers listed in the following Interaction Matrix as specified in that matrix. *[Superseded in part by Requirement 45: criterion 4 (presentation-only classification of FLIP_CURSE and FOG_OF_FEAR), criterion 5 and the rows of the Interaction Matrix that name FLIP or FOG no longer apply. Only row 5 (DT + PF) remains valid. Requirement 45 criteria 24 to 32 define the interactions of the ten Powers.]*

#### Interaction Matrix

Legend: DT = DOUBLE_TAP_CURSE, PF = PHANTOM_FINGERS, PP = Phantom_Placeholder. "Normal rules" means Requirements 10 and 11. "Pairing" means Requirement 19 criteria 2 to 5 (DT without PF). "PF placeholder" means Requirement 21 criterion 1. "DT+PF pairing" means Requirement 22 criteria 6 to 9.

| # | Active Powers | Game_Server Keystroke processing | Accuracy (Counted_Keystrokes) | Game_Client presentation |
|---|---|---|---|---|
| 1 | FLIP + DT | Pairing; the registered character follows normal append rules. FLIP has no effect. | Registering press and wrong press counted. Arming press not counted. | Arena rotated 180 degrees, Armed_Character marker readable. |
| 2 | FLIP + FOG | Normal rules. Neither Power has an effect. | Every appended character counted. | Arena rotated and Passage blurred, cursor distinguishable. |
| 3 | FLIP + PF | PF placeholder (one PP per accepted printable key). FLIP has no effect. | Nothing counted. | Arena rotated, PP glyphs shown as Mistakes. |
| 4 | DT + FOG | Pairing; the registered character follows normal append rules. FOG has no effect. | As row 1. | Passage blurred, Armed_Character marker visible. |
| 5 | DT + PF | DT+PF pairing: any printable character arms, a different character replaces the Armed_Character, the second distinct press of the same character appends one PP. | Nothing counted. | Armed_Character marker visible, PP glyphs shown as Mistakes. |
| 6 | FOG + PF | PF placeholder. FOG has no effect. | As row 3. | Passage blurred, cursor distinguishable, PP glyphs shown. |
| 7 | FLIP + DT + FOG | Pairing; the registered character follows normal append rules. FLIP and FOG have no effect. | As row 1. | Arena rotated, Passage blurred, marker readable. |
| 8 | FLIP + DT + PF | As row 5. FLIP has no effect. | As row 5. | Arena rotated, marker readable, PP glyphs shown. |
| 9 | FLIP + FOG + PF | PF placeholder. FLIP and FOG have no effect. | As row 3. | Arena rotated, Passage blurred, PP glyphs shown. |
| 10 | DT + FOG + PF | As row 5. FOG has no effect. | As row 5. | Passage blurred, marker visible, PP glyphs shown. |
| 11 | FLIP + DT + FOG + PF | As row 5. FLIP and FOG have no effect. | As row 5. | Arena rotated, Passage blurred, marker readable, PP glyphs shown. |

### Requirement 23: Disconnection Handling

**User Story:** As a player, I want a short grace period after a connection drop, so that a brief network issue does not eliminate me.

#### Acceptance Criteria

1. WHEN a Player's Realtime_Channel drops, THE Game_Server SHALL mark the Player as disconnected, start the Disconnect_Grace_Period of 30 seconds and notify the other Room members. **[Config]** *[Superseded in part by Requirement 43 criterion 13 (RACING grace is 20 seconds)]*
2. WHILE a Player is disconnected during RACING, THE Game_Server SHALL keep the Player's Typed_Buffer, Progress and active Effects unchanged except for Effect expiration.
3. WHILE a Player is disconnected during RACING, THE Game_Client of the other Players SHALL display the disconnected Player as disconnected with the last known Progress.
4. WHEN a Player is disconnected in LOBBY state and the Disconnect_Grace_Period elapses, THE Game_Server SHALL remove the Player from the Room under Requirement 6.
5. WHEN a Player is disconnected in RACING state and the Disconnect_Grace_Period elapses, THE Game_Server SHALL mark the Player as DNF and keep the recorded Progress for the result.
6. WHEN the Game_Server detects that a Realtime_Channel has stopped responding for 10 seconds, THE Game_Server SHALL treat the Realtime_Channel as dropped. **[Config]**
7. IF a Player opens a second Realtime_Channel with the same Player_Token while the first is connected, THEN THE Game_Server SHALL bind the new Realtime_Channel to the Player and close the older Realtime_Channel.
8. WHEN a Player's Realtime_Channel drops during COUNTDOWN, THE Game_Server SHALL cancel the Countdown under Requirement 7 criterion 5 and start the Disconnect_Grace_Period under criterion 1 with the Room in LOBBY state.
9. WHEN a Match closes while a Player is disconnected within the Disconnect_Grace_Period, THE Game_Server SHALL mark that Player as DNF under Requirement 9 criterion 7 and cancel the grace timer. *[Superseded in part by Requirement 43]*

### Requirement 24: Reconnection

**User Story:** As a player, I want to resume my race after reconnecting, so that I do not lose my place.

#### Acceptance Criteria

1. WHEN a Player presents a valid Player_Token within the Disconnect_Grace_Period, THE Game_Server SHALL rebind the Player to the Room and restore membership.
2. WHEN a Player reconnects, THE Game_Server SHALL send the current Room_State, the Match_Id, the Passage, the Player's own authoritative Typed_Buffer (with Phantom_Placeholders marked), the Start_Time, all Players' Progress and all active Effects with remaining durations.
3. WHEN a Player reconnects after a Countdown was cancelled by that Player's disconnection, THE Game_Server SHALL send the LOBBY state with the Player's Ready flag set to not Ready.
4. WHEN a Player reconnects after the Match is FINISHED and the Match results were recorded, THE Game_Server SHALL send the Match results.
5. IF a Player presents a valid Player_Token after the Disconnect_Grace_Period has elapsed, THEN THE Game_Server SHALL return the Player to the landing screen with a message that the Player was removed from the Room, and the Player SHALL retain Coins, Inventory and any Match rewards.
6. WHEN a Player reconnects during RACING, THE Game_Server SHALL include in the reconnection state the last Consumed_Sequence_Number and the Armed_Character, SHALL keep the Player's Keystroke token bucket state unchanged by the reconnection (Requirement 37 criterion 1), and SHALL reject any later Keystroke with a Sequence_Number at or below the last consumed value under Requirement 36.
7. WHEN a Game_Client reconnects, THE Game_Client SHALL discard every Keystroke that was queued or awaiting acknowledgement, SHALL NOT retransmit it, SHALL display the authoritative Typed_Buffer and SHALL continue with the Sequence_Number following the last Consumed_Sequence_Number.
8. IF the Game_Server holds no Room for the Room_Code that a reconnecting Game_Client reports, THEN THE Game_Server SHALL answer according to Requirement 39 criterion 2.

### Requirement 25: Coin Rewards

**User Story:** As a player, I want to earn coins for taking part, winning and typing accurately, so that I can buy powers.

#### Acceptance Criteria

1. WHEN a Match reaches FINISHED with at least one Finished Player and a Winner declared, THE Game_Server SHALL define a participation reward entitlement from the Reward_Table for each Player who was present at Start_Time and whose Peak_Progress is at or above the participation progress threshold. **[Config]** *[Superseded by Requirement 43]*
2. WHEN a Match reaches FINISHED with at least one Finished Player and no Winner declared, THE Game_Server SHALL define a participation reward entitlement only for each Finished Player, because a Finished Player has a Peak_Progress of 100 percent and meets the participation progress threshold. *[Superseded by Requirement 43]*
3. WHEN a Match reaches FINISHED with a Winner declared, THE Game_Server SHALL define a win reward entitlement from the Reward_Table for the Winner. *[Superseded by Requirement 43]*
4. WHEN a Match reaches FINISHED with a Winner declared, THE Game_Server SHALL define an accuracy bonus entitlement from the Reward_Table for each Finished Player whose final unrounded Accuracy is at or above the accuracy threshold of 95 percent. **[Config]** *[Superseded by Requirement 43]*
5. IF nobody Finished when a Match closes, THEN THE Game_Server SHALL define no reward entitlement of any type, including participation, for any Player of that Match. *[Superseded by Requirement 43]*
6. THE Game_Server SHALL NOT define a win reward entitlement or an accuracy bonus entitlement in a Match that has no Winner, and SHALL NOT define an accuracy bonus entitlement for a DNF Player. *[Superseded by Requirement 43]*
7. THE Game_Server SHALL use Peak_Progress, being the highest Correct_Prefix length reached during the Match divided by the Passage length, for the participation progress threshold comparison, and SHALL compare it unrounded. *[Superseded by Requirement 43]*
8. THE Reward_Table SHALL define default values of participation 10 Coins, win 25 Coins, accuracy bonus 15 Coins, accuracy threshold 95 percent, participation progress threshold 25 percent, starting balance 100 Coins and Reward_Cap 100 Coins per rolling 60 minutes. **[Config]**
9. THE Game_Server SHALL record each Match_Reward credit in the Transaction_Ledger with the reference key reward:<match_id>:<player_id>:<reward_type> and SHALL record the requested amount, the granted amount and the capped flag with it.
10. THE Game_Server SHALL grant each reward type at most once per Player per Match.

### Requirement 26: Idempotent and Capped Reward Processing

**User Story:** As a player, I want rewards paid exactly once and within the hourly limit, so that retries, reconnects and concurrent matches never duplicate or lose coins.

#### Acceptance Criteria

1. WHEN a Match closes, THE Game_Server SHALL persist the Match result (Passage identifier, per-Player results, ranks, Winner or none, reward entitlements) with the Payment_Status UNPAID before processing rewards.
2. THE Game_Server SHALL process the Match_Rewards, the Coin balance updates, the lifetime statistics updates and the Payment_Status change to PAID of one Match in a single Database transaction or Database function invoked by the Game_Server.
3. WHEN reward processing is requested for a Match whose Payment_Status is PAID, THE Game_Server SHALL leave all Coin balances unchanged and return the previously recorded rewards.
4. THE Database SHALL enforce uniqueness of the Transaction_Ledger reference key so that a duplicate credit is rejected.
5. WHEN two reward-processing requests for the same Match run concurrently, THE Game_Server SHALL lock the Match payment row and the Player rows in ascending Player identifier order and SHALL record the rewards exactly once.
6. WHEN the Game_Server credits a Match_Reward, THE Game_Server SHALL, in the same Database transaction and after locking the Player row, compute the total of the granted Match_Rewards of that Player with credit timestamps in the 60 minutes before the transaction timestamp and SHALL grant the lesser of the requested amount and the remaining Reward_Cap, processing the reward types of one Player in the order participation, win, accuracy bonus.
7. IF a requested Match_Reward exceeds the remaining Reward_Cap, THEN THE Game_Server SHALL grant only the remaining amount (possibly zero), set the capped flag of the Transaction_Ledger entry and still write the entry, so that the Match_Reward counts as processed.
8. THE Game_Server SHALL never top up a capped Match_Reward later, including during reprocessing.
9. THE Game_Server SHALL enforce, across concurrent Matches of the same Player, that the sum of the granted Match_Rewards of that Player within any rolling 60-minute window does not exceed the Reward_Cap, and SHALL exclude the starting balance and purchases from that sum.
10. IF the Database transaction for a Match fails, THEN THE Game_Server SHALL retry it up to 3 times and, if all retries fail, SHALL leave Coin balances unchanged and keep the Payment_Status UNPAID for reprocessing under Requirement 39. **[Config]**
11. WHEN a Match with no reward entitlement (including a Match in which nobody Finished) is processed, THE Game_Server SHALL still update the lifetime statistics and set the Payment_Status to PAID without crediting Coins.

### Requirement 27: Configurable Economy and Operating Values

**User Story:** As a game designer, I want prices, rewards and limits changeable without code edits, so that I can balance the game.

#### Acceptance Criteria

1. THE Game_Server SHALL read the following values from configuration at startup: Price_Table, Reward_Table (including the participation progress threshold, Reward_Cap and cap window), Power durations, Power_Cooldown, Disconnect_Grace_Period, Max_Race_Duration, Post_Finish_Window, Keystroke token bucket rate and capacity, Event_Budget and its sustained-abuse interval count, join, resync, purchase and activation limits, Inventory cap, purchase quantity cap, unpaid reprocessing interval, trusted forwarded header, Fog blur radius, Match_Found_Delay and the matchmaking event limit.
2. THE Price_Table SHALL define default prices of 50 Coins for each Power. **[Config]** *[Superseded by Requirement 45 criteria 1 and 3: the defaults are 50, 75 and 100 Coins per the Power Roster]*
3. IF a configured price, duration, limit or capacity is not a positive integer, a configured reward is not a non-negative integer, or a configured percentage is not an integer from 1 to 100, THEN THE Game_Server SHALL refuse to start and log the invalid key.
4. WHEN a Game_Client requests the Shop contents, THE Game_Server SHALL return the current Price_Table.
5. THE Game_Server SHALL evaluate a purchase at the Price_Table value in effect when the Game_Server processes the purchase.

### Requirement 28: Power Shop and Purchases

**User Story:** As a player, I want to buy power charges with coins, so that I can use them in future races.

#### Acceptance Criteria

1. THE Game_Client SHALL display in the Shop each Power with its description, duration, price, the Player's Coin balance and the Player's owned Power_Charges.
2. WHEN a Player requests to buy a quantity of Power_Charges of one Power with a Purchase_Id, THE Game_Server SHALL, in a single atomic Database transaction, verify the balance is at least price multiplied by quantity, deduct that amount, add the quantity to the Inventory, record the purchase and record a Transaction_Ledger debit entry with the reference key purchase:<player_id>:<purchase_id>.
3. IF a purchase request carries no Purchase_Id or a Purchase_Id that is not 16 to 64 characters from letters, digits, underscore and hyphen, THEN THE Game_Server SHALL reject the purchase with an "invalid purchase id" error and leave Coins and Inventory unchanged.
4. IF the Player's Coin balance is lower than the total cost, THEN THE Game_Server SHALL reject the purchase and leave Coins and Inventory unchanged.
5. IF the requested Power is not in the Price_Table or the quantity is not an integer from 1 to 10, THEN THE Game_Server SHALL reject the purchase and leave Coins and Inventory unchanged.
6. IF a purchase would raise the Inventory count of a Power above 99, THEN THE Game_Server SHALL reject the purchase and leave Coins and Inventory unchanged. **[Config]**
7. WHEN a purchase request carries a Purchase_Id already recorded for that Player with the same Power and the same quantity, THE Game_Server SHALL return the earlier outcome and SHALL NOT charge the Player again.
8. IF a purchase request carries a Purchase_Id already recorded for that Player with a different Power or a different quantity, THEN THE Game_Server SHALL reject the request with a "purchase id conflict" error and SHALL NOT charge the Player or change the Inventory.
9. THE Game_Server SHALL consume a Purchase_Id only through a successful purchase, so that a rejected purchase leaves the Purchase_Id reusable.
10. WHEN two or more purchase requests from the same Player are processed concurrently and the balance covers only some of them, THE Game_Server SHALL accept purchases in the order in which their Database transactions acquire the Player row lock until the balance is exhausted and reject the remaining requests, so that the balance never falls below zero.
11. WHEN a purchase succeeds, THE Game_Server SHALL send the new Coin balance and Inventory to the Game_Client within 1 second.
12. WHILE a Player is in a Match in RACING or COUNTDOWN state, THE Game_Server SHALL reject purchases by that Player.
13. THE Game_Server SHALL apply the purchase limit of Requirement 40 to every purchase request.

### Requirement 29: Inventory Usage Across Matches

**User Story:** As a player, I want my unused charges to carry over, so that my purchases are not wasted.

#### Acceptance Criteria

1. THE Game_Server SHALL retain each Player's Power_Charges across Matches and sessions until the Player activates them.
2. WHEN a Power_Charge is consumed by a successful activation, THE Game_Server SHALL NOT refund the Power_Charge, including when the Target later Finishes, disconnects, the Effect expires without observable impact or the Game_Server restarts.
3. WHEN a Player requests the Inventory, THE Game_Server SHALL return the count of each Power read from the Database.
4. IF a Game_Client displays an Inventory count that differs from the Game_Server value, THEN THE Game_Client SHALL replace the displayed value with the Game_Server value on the next state message.

### Requirement 30: Player Statistics and Match History

**User Story:** As a player, I want to see my stats and past matches, so that I can track my improvement.

#### Acceptance Criteria

1. WHEN a Player opens the Statistics_Screen, THE Game_Client SHALL display matches played, wins, win rate (rounded to one decimal place), best WPM, average WPM, average Accuracy and total Coins earned from Match_Rewards.
2. WHEN a Player opens the Statistics_Screen, THE Game_Client SHALL display the Player's 20 most recent Matches, each with date, placement, WPM, Accuracy, number of Players and Coins granted.
3. WHEN a Match is processed under Requirement 26 criterion 2, THE Game_Server SHALL update the lifetime statistics of each participating Player in the same Database transaction as the reward credits.
4. WHEN a Player has no recorded Matches, THE Game_Client SHALL display an empty-state message in the horror theme on the Statistics_Screen.
5. THE Game_Server SHALL count a DNF Player's Match in matches played and SHALL exclude it from best WPM and average WPM unless the Player's elapsed typing time before DNF was at least 1 second, where the elapsed typing time is the time from Start_Time to the Player's last accepted Keystroke. *[Superseded by Requirement 43]*
6. WHEN statistics are requested, THE Game_Server SHALL return them within 1 second under normal load.
7. THE Game_Server SHALL count a Match in which nobody Finished as played for every participant and SHALL record zero Coins for it. *[Superseded by Requirement 43]*

### Requirement 31: Screens and Navigation

**User Story:** As a player, I want a complete set of screens that take me from landing to results, so that the game flows without confusion.

#### Acceptance Criteria

1. THE Game_Client SHALL provide the following screens: landing page (the "Station"), username entry, create/join room, matchmaking search, match found, multiplayer lobby (the "Frequency Room"), typing arena, power activation interface, coin shop (ARMORY), match results ("Transmission Archived"), Statistics_Screen with Match history (ARCHIVE) and player profile (PROFILE).
2. WHEN a Player has no valid Player_Token, THE Game_Client SHALL show the landing page followed by the username entry.
3. WHEN a Player has a valid Player_Token, THE Game_Client SHALL show the landing page with options to find a match, create a Room, join a Room, open the Shop and open the Statistics_Screen.
4. WHEN the Game_Server broadcasts a Room_State change, THE Game_Client SHALL navigate the Player to the screen for the new state within 500 ms.
5. WHEN the match results screen is shown, THE Game_Client SHALL display for each Player the rank, Username, WPM, Accuracy, finish time or DNF and Coins granted, SHALL highlight the Winner when a Winner was declared, and SHALL display a "no winner" message without any highlighted Player when no Winner was declared. *[Superseded in part by Requirement 43 criterion 23]*
6. WHILE the typing arena is shown, THE Game_Client SHALL display the Passage, the Typed_Buffer with correct, Mistake and Phantom_Placeholder marking, the local WPM and Accuracy, the remaining race time, a progress lane for every Player, each Player's active Effects with remaining time, and the power activation interface. *[Superseded in part by Requirement 43 criteria 26 to 28 and 44 criterion 20]*
7. THE Game_Client SHALL provide keyboard shortcuts for power activation using Alt+1 to Alt+4 only (bound to the Loadout_Snapshot in order, Requirement 45 criterion 11), because plain digits would interrupt typing and Ctrl+digit switches browser tabs, and SHALL provide on-screen activation buttons as the primary control.
8. WHEN a Player enters a Room_Code, THE Game_Client SHALL convert the code to uppercase and display validation errors from the Game_Server beside the field.
9. WHEN a Game_Client loses its Realtime_Channel, THE Game_Client SHALL display a reconnecting indicator within 2 seconds and attempt to reconnect automatically.
10. WHEN the Game_Client receives the room lost message of Requirement 39, THE Game_Client SHALL navigate to the landing page and display the message in themed styling.
11. THE Game_Client SHALL provide a primary navigation with the labels PLAY (landing, matchmaking, create/join, lobby and arena), ARMORY (the Shop), ARCHIVE (the Statistics_Screen and Match history) and PROFILE, and SHALL display the Player's Coin balance in the header of every screen that shows the navigation. *[Superseded in part by Requirement 44 criterion 24 (labels may be re-themed)]*
12. WHEN a Player opens PROFILE, THE Game_Client SHALL display the Username, the Coin balance and the Inventory, using only data that the Game_Server already returns through the authenticated routes of Requirements 1 and 29, and SHALL provide a sign-out action that removes the stored Player_Token and returns the Player to the username entry.
13. WHEN the match results screen is shown, THE Game_Client SHALL additionally display the race duration of each Finished Player (the finish time reported by the Game_Server), the Coins actually granted to the local Player (the granted amount after any Reward_Cap truncation), a rematch action and a return-to-landing action, and WHEN the Room is a Matchmade_Room THE Game_Client SHALL also display a "Find new match" action. *[Superseded in part by Requirement 44 criterion 22]*
14. THE Game_Client SHALL display only data received from the Game_Server and SHALL keep development fixtures in files that the production build excludes.
15. THE Game_Client SHALL provide no chat or messaging feature.

### Requirement 32: Horror Theme and Visual Feedback

**User Story:** As a player, I want the game to look like a polished horror game, so that the experience is atmospheric.

#### Acceptance Criteria

1. THE Game_Client SHALL present all screens in a consistent horror/Halloween visual style, where the style is satisfied when every screen background has a relative luminance of at most 0.10, every heading uses the same display typeface (Space Grotesk), each of the four Powers has one distinct themed icon (superseded by Requirement 45 criterion 38: each of the ten Powers has one distinct Original_Art illustration), and every error code returned by the Game_Server maps to themed copy. *[Superseded in part by Requirement 44 (the Space Grotesk heading typeface and the visual style)]*
2. WHEN an Effect starts or expires, THE Game_Client SHALL show a distinct visual cue for that Power on the Target's arena and in the Caster's interface.
3. WHEN a Player Finishes, THE Game_Client SHALL show a distinct finish animation, and when a Winner is declared THE Game_Client SHALL show a Winner announcement to all Players.
4. WHEN the operating system reports a reduced-motion preference, THE Game_Client SHALL replace flashing and shaking animations with static or fading alternatives.
5. THE Game_Client SHALL keep body text and typing text at a contrast ratio of at least 4.5:1 against its background, excluding the temporary FOG_OF_FEAR blur. *[Superseded in part by Requirement 45 criterion 16: the exclusion is the SHADOW_FLICKER darkening outside the caret radius]*
6. THE Game_Client SHALL remain usable at viewport widths from 1024 px upward on desktop browsers.
7. IF an error message is returned by the Game_Server, THEN THE Game_Client SHALL display the message in themed styling that states what went wrong and what the Player can do next.
8. THE Game_Client SHALL define the following palette tokens ("THE MIDNIGHT FREQUENCY"): background #0B0F0D, surface #121815, raised #1A211C, border #2A352D, text #E4E0D3, secondary text #8D968B, primary accent (phosphor green) #C4D59C, warning and countdown (amber) #D19A59, and danger (oxide red) #C26A5C, and SHALL take every screen background from the background, surface or raised token. *[Superseded by Requirement 44]*
9. THE Game_Client SHALL set headings and interface text in Space Grotesk, SHALL set passages, Room_Codes, numbers and technical labels in IBM Plex Mono, and SHALL render WPM, timers, Accuracy and statistics with tabular numerals. *[Superseded by Requirement 44]*
10. WHERE the Game_Client applies a grain or scanline texture, THE Game_Client SHALL keep the contrast ratio of body text and typing text at or above 4.5:1 with the texture applied. *[Superseded by Requirement 44]*
11. THE Game_Client SHALL NOT use continuous flicker, screen shake or random glitch animation, and WHILE the reduced-motion preference of criterion 4 is reported THE Game_Client SHALL show no animation other than static or fading transitions. *[Superseded by Requirement 44]*
12. THE Game_Client SHALL render the Passage in the typing arena as the focal point of the screen and SHALL set all gameplay text (the Passage, the Typed_Buffer, WPM, Accuracy and timers) in Space Grotesk or IBM Plex Mono per criterion 9 without decorative typography. *[Superseded by Requirement 44]*

### Requirement 33: Authority, Integrity and Performance

**User Story:** As a player, I want the server to decide all outcomes, so that cheating and desynchronization cannot decide a race.

#### Acceptance Criteria

1. THE Game_Server SHALL validate Match_State and Room_State transitions, typing progress, Power activation, Room membership, Match results and Coin rewards, and SHALL NOT accept any of these values from a Game_Client as authoritative.
2. THE Game_Server SHALL use the Game_Server_Clock for Start_Time, Effect timestamps, finish order and Max_Race_Duration.
3. IF a Game_Client submits an event that the Game_Server cannot validate, THEN THE Game_Server SHALL reject the event, leave state unchanged and return an error.
4. WHEN the Game_Server broadcasts state, THE Game_Server SHALL send to each Game_Client only the data the Player is entitled to see, excluding Player_Tokens and the Typed_Buffer contents of other Players, while a Player's own Typed_Buffer MAY be sent to that Player.
5. WHILE a Room holds 4 Players in RACING, THE Game_Server SHALL deliver Keystroke acknowledgements and progress updates with a 95th percentile latency of 250 ms or less measured at the Game_Server under a load of 20 concurrent Rooms.
6. THE Game_Server SHALL process all events for one Room in a consistent order so that two Players observe the same sequence of Match events.
7. THE Game_Server SHALL log each Match_State and Room_State transition, Power activation, purchase and reward with a timestamp, Room_Code and Player identifier.
8. THE Game_Server SHALL run as a single process with the Database as the only external store, and SHALL hold Rooms and Matches in memory subject to the restart behavior of Requirement 39.

### Requirement 34: Database Access Security

**User Story:** As a player, I want my coins, inventory and identity protected from tampering, so that nobody can edit them outside the game rules.

#### Acceptance Criteria

1. THE Game_Server SHALL access the Database only with a backend-only privileged database credential, being the Supabase service-role key or a direct Postgres connection string, read from its environment configuration.
2. THE Game_Client SHALL contain no Service_Credential, and THE production Game_Client build output SHALL contain no occurrence of the service-role key value or the Postgres connection string.
3. THE Database SHALL enable Row Level Security on every table that stores players, token hashes, Coin balances, Inventory, Transaction_Ledger entries, purchases, Matches and Match results.
4. THE Database SHALL define no Row Level Security policy that grants the anonymous or authenticated Supabase roles any read or write access to those tables.
5. THE Game_Server SHALL serve all Game_Client data reads, including statistics and Inventory, through its own authenticated endpoints and events.
6. THE Game_Server SHALL execute each purchase and each Match reward processing as one Database transaction or one Database function invoked by the Game_Server, so that multi-statement changes are serialized per Player by the Player row lock.
7. THE Database SHALL enforce a unique constraint on the Transaction_Ledger reference key and a unique constraint on the pair of Player and Purchase_Id.
8. IF the Service_Credential or the Database URL is missing at startup, THEN THE Game_Server SHALL refuse to start and log the missing key name without logging any secret value.
9. THE Game_Server SHALL exclude Player_Tokens, token hashes, the service-role key and the Postgres connection string from all log output and error responses.

### Requirement 35: Connection Authentication

**User Story:** As a player, I want every request and live connection tied to a verified identity, so that nobody can act as me.

#### Acceptance Criteria

1. WHEN the Game_Server receives an HTTP request other than registration and other than an operational endpoint defined in Requirement 38, THE Game_Server SHALL verify the Player_Token and reject a missing or invalid token with HTTP status 401.
2. WHEN a Game_Client opens a Realtime_Channel, THE Game_Server SHALL verify the Player_Token supplied in the connection handshake before processing any event, and SHALL refuse the connection if verification fails.
3. THE Game_Server SHALL bind each accepted Realtime_Channel to exactly one Player and SHALL derive the acting Player of every event from that binding.
4. THE Game_Client SHALL send the Player_Token in a request header or handshake authentication field and SHALL NOT place it in a URL.
5. THE Game_Server SHALL accept cross-origin requests and Realtime_Channel connections only from the configured list of allowed origins. **[Config]**
6. IF more than 10 registration requests from one Network_Address arrive within 60 seconds, THEN THE Game_Server SHALL answer further registration requests from that address with HTTP status 429 for the remainder of the window, and IF more than 20 invalid-token attempts from one Network_Address arrive within 60 seconds, THEN THE Game_Server SHALL answer further requests and handshakes with an invalid token from that address with HTTP status 429 or a refused connection for the remainder of the window, the two counters being kept separately. **[Config]**
7. THE Game_Server SHALL treat every HTTP route and every Realtime_Channel event as protected unless the route is the registration route or is listed in Requirement 38.

### Requirement 36: Keystroke Processing Pipeline and Acknowledgement

**User Story:** As a player, I want every keystroke handled in a fixed order and answered by the server, so that my screen always matches the authoritative state.

#### Acceptance Criteria

1. THE Game_Server SHALL apply the Event_Budget of Requirement 40 to each event before step S1, and SHALL process each Keystroke through these steps in order, stopping at the first step that rejects it: S1 Realtime_Channel binding and Room membership (Requirement 35 criterion 3), S2 Match_Id, Match_State and Player status, S3 sequence and duplicate check, S4 key validity (Requirement 14), S5 rate limit (Requirement 37), S6 removal of expired Effects, S7 Backspace, S8 DOUBLE_TAP_CURSE pairing, S9 PHANTOM_FINGERS placeholder, S10 normal typing rules, S11 Finish detection and acknowledgement.
2. IF a Keystroke fails step S2, THEN THE Game_Server SHALL reject it with exactly one reason chosen in this precedence: WRONG_MATCH (the Match_Id is neither the Current_Match nor a Closed_Match of the Room), MATCH_CLOSED (the Match_Id names a Closed_Match of the Room, including after the Room has returned to LOBBY), NOT_RACING (the Current_Match is in COUNTDOWN), PLAYER_FINISHED, PLAYER_DNF.
3. IF a Keystroke carries an Event_Id already processed for that Player in the current Match, THEN THE Game_Server SHALL reject it with the reason DUPLICATE_EVENT, including in the rejection the original outcome of that Event_Id, the current authoritative Typed_Buffer and the last Consumed_Sequence_Number.
4. IF a Keystroke carries a new Event_Id and a Sequence_Number lower than or equal to the last Consumed_Sequence_Number, THEN THE Game_Server SHALL reject it with the reason STALE_SEQUENCE, including in the rejection the current authoritative Typed_Buffer and the last Consumed_Sequence_Number.
5. IF a Keystroke carries a Sequence_Number greater than the last Consumed_Sequence_Number plus 1, THEN THE Game_Server SHALL reject it with the reason SEQUENCE_GAP, SHALL NOT consume its Sequence_Number, and SHALL include the expected Sequence_Number, the last Consumed_Sequence_Number and the authoritative Typed_Buffer in the rejection.
6. WHEN a Keystroke passes step S3, THE Game_Server SHALL record its Event_Id and consume its Sequence_Number whatever the later outcome (applied, NO_OP, INVALID_KEY or RATE_LIMITED), so that the next valid Keystroke carries the Sequence_Number plus 1.
7. THE Game_Server SHALL NOT consume a Sequence_Number for a Keystroke rejected at step S1, S2 or S3.
8. WHEN the Match_State becomes RACING, THE Game_Server SHALL set the last Consumed_Sequence_Number of every Player to 0 and clear the recorded Event_Ids.
9. THE Game_Server SHALL apply no change to the Typed_Buffer, Counted_Keystrokes, Armed_Character or Effects for a Keystroke rejected at any step from S1 to S5.
10. WHEN a Keystroke completes step S11, THE Game_Server SHALL send the sending Game_Client a keystroke acknowledgement within 250 ms at the 95th percentile, containing the Event_Id, the Sequence_Number, the outcome (APPLIED, ARMED or NO_OP), the full authoritative Typed_Buffer of at most 300 entries, the Correct_Prefix length, the current Armed_Character or none, and the last Consumed_Sequence_Number. *[Superseded in part by Requirement 43]*
11. WHEN a Keystroke is rejected, THE Game_Server SHALL send the sending Game_Client a rejection within 250 ms at the 95th percentile, containing the Event_Id, the Sequence_Number as submitted, the last Consumed_Sequence_Number and one reason from the set NOT_MEMBER, WRONG_MATCH, MATCH_CLOSED, NOT_RACING, PLAYER_FINISHED, PLAYER_DNF, DUPLICATE_EVENT, STALE_SEQUENCE, SEQUENCE_GAP, INVALID_KEY, RATE_LIMITED.
12. WHEN a rejection carries the reason DUPLICATE_EVENT, STALE_SEQUENCE, SEQUENCE_GAP, INVALID_KEY or RATE_LIMITED, THE Game_Server SHALL include the authoritative Typed_Buffer of the sending Player. *[Superseded in part by Requirement 43]*
13. THE Game_Server SHALL count a Keystroke toward Accuracy only when it is a Counted_Keystroke as defined in the Glossary, and SHALL exclude Backspace, Arming_Presses, Keystrokes that append a Phantom_Placeholder, NO_OP Keystrokes on a full Typed_Buffer and every rejected Keystroke.
14. WHEN a Game_Client receives an acknowledgement, THE Game_Client SHALL compute its predicted Typed_Buffer as of the acknowledged Sequence_Number and compare it entry by entry in content, not only in length, with the authoritative Typed_Buffer, and WHEN a Game_Client receives a rejection that carries a Typed_Buffer, THE Game_Client SHALL compare the authoritative Typed_Buffer with its predicted Typed_Buffer as of the last Consumed_Sequence_Number in the same way, and on any difference, including a same-length difference of content, THE Game_Client SHALL replace the displayed typed text with the authoritative Typed_Buffer and show Keystrokes still awaiting acknowledgement as pending until each is acknowledged or rejected, and IF a rejection carries no Typed_Buffer and the Game_Client cannot compare, THEN THE Game_Client SHALL request a resynchronization. *[Superseded in part by Requirement 43]*
15. WHEN a Game_Client receives a rejection with the reason NOT_MEMBER, WRONG_MATCH, MATCH_CLOSED, NOT_RACING, PLAYER_FINISHED, PLAYER_DNF or SEQUENCE_GAP, THE Game_Client SHALL NOT retransmit that Keystroke, SHALL discard every Keystroke awaiting acknowledgement with a Sequence_Number at or above the expected Sequence_Number, and SHALL use for the next physical key press the same Sequence_Number that the rejected Keystroke did not consume (the last Consumed_Sequence_Number plus 1) together with a new Event_Id, and WHEN a Game_Client receives a rejection with the reason INVALID_KEY, RATE_LIMITED, DUPLICATE_EVENT or STALE_SEQUENCE, THE Game_Client SHALL continue from the last Consumed_Sequence_Number plus 1 and SHALL treat a DUPLICATE_EVENT as the acknowledgement of the original outcome.
16. IF a Game_Client receives neither an acknowledgement nor a rejection for a Keystroke within 2 seconds of sending it, including after the single retransmission of Requirement 14 criterion 4, THEN THE Game_Client SHALL request a resynchronization, THE Game_Server SHALL answer with the authoritative Typed_Buffer, the last Consumed_Sequence_Number and the Armed_Character, and THE Game_Client SHALL discard every unacknowledged Keystroke without retransmitting it and continue with the last Consumed_Sequence_Number plus 1.
17. WHEN a Player Finishes, THE Game_Server SHALL reject every later Keystroke of that Player with the reason PLAYER_FINISHED, and WHEN the Match becomes a Closed_Match THE Game_Server SHALL reject every later Keystroke of every Player naming that Match_Id with the reason MATCH_CLOSED, in both cases subject to the precedence of criterion 2. *[Superseded in part by Requirement 43]*
18. THE Game_Server SHALL retain the outcome and acknowledgement content of every processed Event_Id of a Player until the Match closes, so that a retransmission after a lost acknowledgement resolves to the original outcome under criterion 3.
19. WHEN a Keystroke sent just before the Match enters RACING reaches the Game_Server while the Match is in COUNTDOWN, THE Game_Server SHALL reject it with the reason NOT_RACING without consuming a Sequence_Number, and the Game_Client SHALL reuse the same Sequence_Number with a new Event_Id for its next physical key press under criterion 15.

### Requirement 37: Input Rate Limiting

**User Story:** As a fast typist, I want legitimate bursts of input accepted, so that high-speed typing and network jitter do not cost me the race.

#### Acceptance Criteria

1. THE Game_Server SHALL limit the Keystrokes of each Player in a Match with a token bucket that refills at 30 tokens per second and holds at most 45 tokens, that starts full at Start_Time, and whose token count and last refill time persist across reconnections of that Player, so that a reconnection does not refill the bucket. **[Config]**
2. WHEN a Keystroke reaches step S5, THE Game_Server SHALL remove one token and accept the Keystroke when a token is available.
3. WHEN a full bucket receives 45 Keystrokes within 10 ms, THE Game_Server SHALL accept all 45 and reject the 46th with the reason RATE_LIMITED.
4. WHEN a Game_Client delivers 20 delayed Keystrokes in one burst after a network stall of 1 second at a typing rate of 20 Keystrokes per second, THE Game_Server SHALL accept all 20, and a burst capacity of 45 Keystrokes tolerates a stall of about 2.25 seconds at 20 Keystrokes per second, ignoring refill during the burst.
5. IF no token is available at step S5, THEN THE Game_Server SHALL reject the Keystroke with the reason RATE_LIMITED, consume its Sequence_Number under Requirement 36 criterion 6, drop it without queuing it, and leave the Typed_Buffer, Counted_Keystrokes, Armed_Character and Effects unchanged.
6. THE Game_Server SHALL NOT count a RATE_LIMITED Keystroke toward Accuracy.
7. THE Game_Server SHALL NOT remove tokens for Keystrokes rejected at steps S1 to S4.
8. THE Game_Server SHALL keep the Realtime_Channel open when a Keystroke is rate limited, including when only a single Keystroke in a Match is rate limited, and the Realtime_Channel is disconnected only under the sustained-abuse rule of Requirement 40 criterion 3.
9. WHEN a Player has at least one RATE_LIMITED Keystroke in each of 5 consecutive 1-second intervals, THE Game_Server SHALL write a log entry with the Player identifier, Room_Code and rejected count and SHALL continue to accept Keystrokes within the limit. **[Config]**

### Requirement 38: Operational Endpoints

**User Story:** As an operator, I want health and readiness endpoints that need no player login, so that the hosting platform can monitor the Game_Server.

#### Acceptance Criteria

1. THE Game_Server SHALL provide a liveness endpoint at GET /health and a readiness endpoint at GET /ready, each answering without a Player_Token.
2. WHEN the Game_Server process is running, THE Game_Server SHALL answer GET /health with HTTP status 200 and the body {"status":"ok"} within 500 ms at the 95th percentile.
3. WHEN configuration validation succeeded and the Database answers a connectivity check within 2 seconds, THE Game_Server SHALL answer GET /ready with HTTP status 200 and the body {"status":"ready"}.
4. IF the Database connectivity check fails or exceeds 2 seconds, THEN THE Game_Server SHALL answer GET /ready with HTTP status 503 and the body {"status":"not_ready"}, and SHALL log the failure cause without secret values.
5. THE Game_Server SHALL exclude from every operational endpoint response all credentials, Player_Tokens, token hashes, Player data, Room data, counts, software versions, host names, configuration values and error details.
6. IF an operational endpoint receives a method other than GET or HEAD, THEN THE Game_Server SHALL answer with HTTP status 405.
7. IF more than 60 requests to operational endpoints arrive from one Network_Address within 60 seconds, THEN THE Game_Server SHALL answer further requests from that address with HTTP status 429 for the remainder of the window. **[Config]**
8. THE Game_Server SHALL require a valid Player_Token for every other HTTP route and Realtime_Channel event, as defined in Requirement 35.

### Requirement 39: Server Restart and Unpaid Match Recovery

**User Story:** As a player, I want my coins and purchases to survive a server restart and my finished matches to be paid exactly once, so that infrastructure problems do not cost me progress.

#### Acceptance Criteria

1. WHEN the Game_Server process starts, THE Game_Server SHALL hold no Rooms and no Matches, because Rooms and Matches are held in memory and are lost when the process stops.
2. WHEN a Game_Client reconnects after a Game_Server restart with a valid Player_Token and reports a Room_Code and Match_Id that the Game_Server does not hold, THE Game_Server SHALL send a "room lost" message that includes the Player's current Coin balance and Inventory, and THE Game_Client SHALL return the Player to the landing page.
3. IF a Match was in COUNTDOWN or RACING when the Game_Server stopped, THEN THE Game_Server SHALL grant no Match_Reward and update no lifetime statistics for that Match, SHALL NOT refund any Power_Charge consumed during that Match, and SHALL keep every persisted Coin balance, Inventory count, purchase and Transaction_Ledger entry intact.
4. WHEN the Game_Server process starts, THE Game_Server SHALL reprocess every Closed_Match whose Payment_Status is UNPAID under Requirement 26.
5. WHILE the Game_Server runs, THE Game_Server SHALL reprocess every Closed_Match whose Payment_Status is UNPAID at each unpaid reprocessing interval of 60 seconds. **[Config]**
6. THE Game_Server SHALL run reprocessing under the idempotency rules of Requirement 26 and SHALL evaluate the Reward_Cap at the Database transaction time of the reprocessing, so that a reprocessed Match never pays an entitlement twice and never exceeds the Reward_Cap.
7. THE Game_Server SHALL run at most one reprocessing pass at a time.
8. IF the Match result of a closed Match cannot be persisted after 3 retries, THEN THE Game_Server SHALL keep the result in memory and retry at each unpaid reprocessing interval, and the result SHALL be lost if the Game_Server restarts before it is persisted, as recorded in the section "Known MVP Limitations".
9. WHEN the Game_Server reprocesses a Match, THE Game_Server SHALL log the Match_Id, the number of Players processed and the outcome without secret values.

### Requirement 40: Connection Event Budgets and Operation Limits

**User Story:** As an operator, I want every kind of client event bounded, so that no single connection or address can overload the Game_Server while fast typists are not disconnected.

#### Acceptance Criteria

1. THE Game_Server SHALL accept at most 100 Realtime_Channel events per second, counted in fixed 1-second intervals, from each Realtime_Channel connection, counting events of all kinds including rejected Keystrokes, pings, resynchronization requests, purchases and activation requests. **[Config]**
2. IF a Realtime_Channel connection exceeds the Event_Budget in a 1-second interval, THEN THE Game_Server SHALL drop the excess events without processing them, SHALL NOT consume a Sequence_Number for a dropped Keystroke, and SHALL send at most one event-budget error per interval to the connection.
3. IF a Realtime_Channel connection exceeds the Event_Budget in each of 5 consecutive 1-second intervals, THEN THE Game_Server SHALL log the Player identifier and Room_Code and disconnect the Realtime_Channel, and an isolated Event_Budget violation or an isolated RATE_LIMITED Keystroke SHALL NOT cause a disconnection. **[Config]**
4. THE Game_Server SHALL accept at most 10 join attempts per 60 seconds per Player and at most 10 join attempts per 60 seconds per Network_Address, and SHALL reject further attempts with a "rate limited" error. **[Config]**
5. THE Game_Server SHALL accept at most 1 resynchronization request per second per Player and SHALL drop further requests with a "rate limited" error. **[Config]**
6. THE Game_Server SHALL accept at most 10 purchase requests per 10 seconds per Player and SHALL reject further requests with a "rate limited" error. **[Config]**
7. THE Game_Server SHALL accept at most 10 activation requests per 5 seconds per Player, rejecting further requests with the reason RATE_LIMITED, in addition to the Power_Cooldown that bounds successful activations.
8. WHEN the Game_Client receives an event-budget error for a Keystroke, THE Game_Client SHALL treat the Keystroke as not applied and continue under Requirement 36 criterion 15 using the Sequence_Number last consumed plus 1.

### Requirement 41: Future Enhancements (Not in MVP)

**User Story:** As a product owner, I want the possible post-MVP features recorded and separated from the MVP, so that the hackathon scope stays achievable.

#### Acceptance Criteria

1. THE MVP SHALL NOT include the optional enhancements listed in the section "Optional Future Enhancements".
2. WHERE a future enhancement is later approved, THE Product_Team SHALL add it to this document as its own requirement before design begins.

### Requirement 42: Public 1-vs-1 Matchmaking

**User Story:** As a player without a friend's Room_Code, I want to press "Find match" and be paired with another searching player, so that I can race an opponent within moments.

#### Acceptance Criteria

1. WHEN an authenticated Realtime_Channel emits find_match and the bound Player is neither a member of a Room nor holds a Queue_Entry, THE Game_Server SHALL append a Queue_Entry for that Player to the Matchmaking_Queue with the Game_Server_Clock enqueue time and SHALL answer with the Search_Status SEARCHING.
2. IF a Player who is a member of a Room emits find_match, THEN THE Game_Server SHALL reject the event with the error already_in_room that identifies the current Room_Code and SHALL create no Queue_Entry.
3. WHEN find_match is received from a Player who already holds a Queue_Entry, THE Game_Server SHALL leave the Queue_Entry and its enqueue time unchanged and SHALL answer with the current Search_Status without an error.
4. THE Game_Server SHALL hold at most one Queue_Entry per Player and SHALL take the Player identity from the authenticated Realtime_Channel and ignore any identity in the payload.
5. IF a Player who holds a Queue_Entry emits create_room or join_room, THEN THE Game_Server SHALL reject the event with the error already_searching and SHALL leave the Queue_Entry unchanged.
6. WHEN a find_match event is accepted or the Search_Status of a Player changes, THE Game_Server SHALL send that Player match_search_status carrying the status (SEARCHING or IDLE), the enqueue timestamp, the current Game_Server timestamp and, for IDLE, the reason (cancelled, not_searching or opponent_left), and THE Game_Client SHALL derive the displayed elapsed search time from these Game_Server timestamps adjusted for the measured clock offset.
7. WHEN cancel_match_search is received from a Player who holds a Queue_Entry, THE Game_Server SHALL remove the Queue_Entry and send match_search_status with the status IDLE and the reason cancelled.
8. WHEN cancel_match_search is received from a Player who holds no Queue_Entry, THE Game_Server SHALL answer with the Search_Status IDLE without an error.
9. WHEN the Realtime_Channel of a Player who holds a Queue_Entry closes, THE Game_Server SHALL remove the Queue_Entry immediately, without applying the Disconnect_Grace_Period.
10. WHEN the Matchmaking_Queue holds at least 2 Queue_Entries, THE Game_Server SHALL remove the 2 Queue_Entries with the earliest enqueue times (first in, first out, arrival order breaking equal times), and SHALL create a Matchmade_Room in LOBBY state with a unique Room_Code that contains exactly those 2 Players, with the Player of the earlier Queue_Entry as Host.
11. THE Game_Server SHALL pair 2 searching Players at the moment the second Queue_Entry is accepted, with no minimum wait time and with no rating, region or skill criterion.
12. WHEN a Matchmade_Room is created, THE Game_Server SHALL send each of the 2 Players match_found carrying the Room_Code, the opponent's Username, the Match_Found_Delay in seconds, the Game_Server timestamp of the planned Countdown start and the current Game_Server timestamp, followed by the Room's room_state, and THE Game_Client SHALL display the match-found state naming the opponent until the Countdown begins.
13. WHEN the Match_Found_Delay of a Matchmade_Room elapses while both Players are connected members of the Room, THE Game_Server SHALL set the Ready flag of both members and start the Countdown under Requirement 7 criterion 1 without any Ready action by either Player.
14. IF a member of a Matchmade_Room leaves or loses the Realtime_Channel during the Match_Found_Delay, THEN THE Game_Server SHALL delete the Matchmade_Room, SHALL insert a Queue_Entry for the remaining Player that keeps the Player's original enqueue time (so that the Player is ahead of every later Queue_Entry), SHALL send that Player match_search_status with the status SEARCHING and the reason opponent_left, and SHALL create no Queue_Entry for the departed Player.
15. IF a join_room request names the Room_Code of a Matchmade_Room, THEN THE Game_Server SHALL reject the request with the error room_not_found regardless of the Room_State and the member count, and the Game_Server SHALL keep each Matchmade_Room at 2 members at most.
16. WHEN the first Match of a Matchmade_Room closes, THE Game_Server SHALL apply Requirement 6 criterion 5 and the Ready rules of Requirement 7 criterion 1 to later Matches of that Room, and SHALL apply Requirement 7 criterion 5 and Requirement 23 to every Countdown and Match of that Room.
17. WHEN a Player who left a Matchmade_Room emits find_match, THE Game_Server SHALL treat the event under criterion 1, so that the "Find new match" action consists of leave_room followed by find_match.
18. THE Game_Server SHALL grant Match_Rewards, update statistics, record the Match and apply Power rules for a Match in a Matchmade_Room exactly as for a Match in a private Room.
19. WHILE a Player holds a Queue_Entry or the Player's Matchmade_Room is in the Match_Found_Delay, THE Game_Server SHALL accept purchases and Inventory views from that Player under Requirement 28, because the Room_State is not COUNTDOWN or RACING.
20. THE Game_Server SHALL accept at most 10 find_match and cancel_match_search events together per 60 seconds per Player, SHALL reject further events with a "rate limited" error, and SHALL count every such event also toward the Event_Budget of Requirement 40. **[Config]**
21. WHEN a Realtime_Channel is established, THE Game_Server SHALL send match_search_status with the status IDLE and the reason not_searching, so that a Game_Client that displays a search (for example after a Game_Server restart or a reconnection) returns to the landing page with a themed notice that the search was lost.
22. WHEN the Game_Server process starts, THE Game_Server SHALL hold an empty Matchmaking_Queue, because the Matchmaking_Queue is held in memory and is lost when the process stops.
23. THE Game_Server SHALL apply no time limit to a search, so that a Queue_Entry remains until the Player cancels, pairs or disconnects.
24. THE Game_Server SHALL log each queue join, cancellation, removal on disconnect, pairing and re-queue with a timestamp, the Player identifiers and, for a pairing, the Room_Code.
25. WHERE an idle Matchmade_Room has no connected member for 10 minutes, THE Game_Server SHALL delete it under Requirement 3 criterion 4.

### Requirement 43: Timed Matches (120-Second Net-WPM Race)

**User Story:** As a player, I want every match to last a fixed 120 seconds and be won by the best net typing speed, so that matches have a predictable length and a fair, measurable result.

Requirement 43 restores the timed-match rules approved in an earlier amendment. It supersedes the first-to-finish rules of Requirements 9 (criteria 1 to 10), 12 (criterion 4), 13, 25 (criteria 1 to 7), 30 (criteria 5 and 7) and 36 (criteria 10, 12 and 14) where stated there. A Player can no longer Finish by completing the text, because the Text_Stream is longer than any Player can type within the Match_Duration under the Requirement 37 rate limit.

#### Acceptance Criteria

1. WHEN a Match enters RACING, THE Game_Server SHALL set the Match_Deadline to the Start_Time plus the Match_Duration of 120 seconds on the monotonic Game_Server_Clock. **[Config: match_duration_seconds]**
2. WHEN a Countdown begins, THE Game_Server SHALL build one Text_Stream for the Match from unique Passages chosen at random from the Passage_Library, joined by single spaces, adding Passages until the length reaches at least min_stream_length characters, so that the Text_Stream length is between min_stream_length and min_stream_length plus 300 characters and no Passage appears twice in it. **[Config: min_stream_length, default 3700]**
3. IF the Passage_Library total length is below min_stream_length, or min_stream_length does not exceed the Keystroke token bucket refill rate multiplied by the Match_Duration plus the bucket capacity (3645 with the defaults), THEN THE Game_Server SHALL refuse to start and log the offending key name.
4. WHEN a Countdown begins, THE Game_Server SHALL send the Text_Stream once to every member in match_countdown.passage_text together with match_duration_seconds, and SHALL NOT resend the Text_Stream in any later event except the full state of a reconnection.
5. WHEN a Keystroke or a Power activation is dequeued at or after the Match_Deadline, THE Game_Server SHALL close the Match first if it is still RACING and SHALL then reject the Keystroke or activation with the reason MATCH_CLOSED, and WHEN it is dequeued before the Match_Deadline THE Game_Server SHALL process it under Requirements 15 and 36.
6. THE Game_Server SHALL close each Match within 50 ms at the 95th percentile after the Match_Deadline, and SHALL run a closure sweep every 250 ms as a backstop. **[Config: closure_sweep_interval_ms]**
7. WHEN a Match enters RACING, THE Game_Server SHALL start a deadline timer for that Match that submits a MATCH_DEADLINE event to the Room queue at the Match_Deadline.
8. THE Game_Server SHALL compute each Player's score as net WPM, equal to the Correct_Chars divided by 5, divided by the Match_Duration in minutes, rounded to one decimal place for display, so that every Full_Time_Player is scored over the same Match_Duration.
9. THE Game_Server SHALL NOT increase Correct_Chars or the score for a Mistake, a Phantom_Placeholder, an Arming_Press or a rejected Keystroke.
10. WHEN a Match closes, THE Game_Server SHALL rank Full_Time_Players by Correct_Chars descending, then by exact unrounded Accuracy descending (compared by integer cross-multiplication), then by the earlier time of the Player's last increase of Correct_Chars, then by the lower Room_Queue_Sequence of that Keystroke, then by the earlier Room join time, so that no two Players share a rank.
11. THE Game_Server SHALL rank every DNF Player below all Full_Time_Players, ordered by the Correct_Chars the Player had at the DNF instant descending, then by the earlier Room join time, and SHALL freeze that Correct_Chars value at the DNF instant.
12. WHEN a Match closes with at least 2 Players present at Start_Time and the top-ranked Full_Time_Player has a score above 0, THE Game_Server SHALL declare that Player the Winner, and otherwise THE Game_Server SHALL declare no Winner.
13. WHILE a Match is in RACING, THE Game_Server SHALL apply a Disconnect_Grace_Period of 20 seconds to a disconnected Player, and WHILE a Room is in LOBBY THE Game_Server SHALL keep the grace period of 30 seconds. **[Config: racing_disconnect_grace_seconds]**
14. THE Game_Server SHALL close a Match at the Match_Deadline or when no Active_Player remains, and WHEN both conditions hold at the same instant THE Game_Server SHALL record the Match_Deadline as the closure reason, and WHEN the Match_Deadline is reached THE Game_Server SHALL mark each Player who is disconnected within the Disconnect_Grace_Period as DNF and each other Active_Player as a Full_Time_Player with the result FINISHED.
15. WHEN a Match closes with at least one Player whose score is at least 10 net WPM, THE Game_Server SHALL define a participation entitlement of 10 Coins for each non-DNF Player present at Start_Time whose score is at least 10 net WPM (compared exactly as Correct_Chars multiplied by 60 being at least 10 multiplied by 5 multiplied by the Match_Duration in seconds), a win entitlement of 25 Coins for the Winner, and an accuracy bonus entitlement of 15 Coins for each non-DNF Player whose exact Accuracy is at least 95 percent and whose score is at least 10 net WPM. **[Config]**
16. IF no Player reaches 10 net WPM when a Match closes, THEN THE Game_Server SHALL define no reward entitlement of any type for any Player of that Match.
17. THE Game_Server SHALL apply the Reward_Cap, the idempotency rules and the payment transaction of Requirement 26 to timed Matches without change.
18. WHEN the Game_Server computes best WPM and average WPM, THE Game_Server SHALL use only match_players rows with the result FINISHED and SHALL count DNF rows as played Matches only.
19. WHEN a Keystroke is acknowledged, THE Game_Server SHALL send buffer_length, the tail of the last 64 Typed_Buffer entries, buffer_digest, the outcome, the Correct_Prefix length, the Armed_Character and the last Consumed_Sequence_Number, where buffer_digest is the CRC-32 (IEEE) over one byte per Typed_Buffer entry (the ASCII code of a character, 0x00 for a Phantom_Placeholder), written as 8 lowercase hexadecimal characters.
20. THE Game_Server SHALL include the full Typed_Buffer only in the answer to resync and in the reconnected state.
21. THE Game_Server SHALL include deadline_time (epoch milliseconds) and match_duration_seconds in match_started.
22. WHILE a Match is in RACING, THE Game_Server SHALL send in each progress_update player entry the fields player_id, correct_chars, progress, wpm, accuracy and status.
23. WHEN a Match closes, THE Game_Server SHALL send winner_declared (when a Winner exists) before match_results, SHALL send match_results with match_duration_seconds and, for each Player, the fields rank, result (FINISHED or DNF), wpm, score, correct_chars, accuracy, coins_granted and coins_capped, and SHALL NOT send a player_finished event.
24. THE Database SHALL hold the columns matches.duration_seconds, matches.passage_ids and match_players.correct_chars and 26 Passages through the migrations 0005_timed_matches.sql and 0006_more_passages.sql, THE Game_Server SHALL keep those two migration filenames unchanged so that the migration runner treats them as applied, and any further schema change SHALL use a migration numbered 0007 or higher.
25. WHERE the environment variable HEXTYPE_INTEGRATION_DB is set to 1, THE Game_Server SHALL apply the JSON overrides in HEXTYPE_TEST_CONFIG_OVERRIDES to its configuration, and IF HEXTYPE_INTEGRATION_DB is not set to 1, THEN THE Game_Server SHALL ignore HEXTYPE_TEST_CONFIG_OVERRIDES.
26. WHILE a Match is in RACING, THE Game_Client SHALL display a timer counting from the Match_Duration to 0 derived from deadline_time and the measured clock offset, and SHALL show the timer in the warning colour during the last 10 seconds.
27. WHILE a Match is in RACING, THE Game_Client SHALL draw each progress lane from the player's correct_chars scaled to the highest correct_chars of the Match.
28. WHILE a Match is in RACING, THE Game_Client SHALL render a window of about 3 lines of the Text_Stream around the cursor, with DOM work per Keystroke that does not grow with the Typed_Buffer length.
29. WHEN a Game_Client receives an acknowledgement, THE Game_Client SHALL compare its predicted buffer_length, tail and incrementally computed buffer_digest with the received values and, on any difference, SHALL replace its buffer with the authoritative one obtained by resync.
30. WHEN a Match closes, THE Game_Server SHALL end all Effects under Requirement 17 criterion 5, and a Power activation dequeued after closure SHALL be rejected under criterion 5 of this requirement.

### Requirement 44: RED ROOM Presentation

**User Story:** As a player, I want a cinematic red-and-black horror look around the race, so that the game feels like a horror film while the typing stays calm and readable.

Requirement 44 replaces the visual direction "THE MIDNIGHT FREQUENCY" of Requirement 32 criteria 8 to 12. The Game_Client is 2D only. The measurable accessibility criteria of Requirement 32 remain in force.

#### Acceptance Criteria

1. THE Game_Client SHALL define these color tokens: ink #0B0909, surface-1 #141112, surface-2 #1C1718, surface-3 #241D1E, bone #E8E1D9, ash #A79F98, blood #B3121F, blood-text #F2545B, maroon #3A0A10, amber #E0A040, and SHALL take every screen background from ink, surface-1, surface-2, surface-3 or a gradient of ink and maroon.
2. THE Game_Client SHALL keep every text token at a contrast ratio of at least 4.5:1 against every surface token it is rendered on: bone, ash and amber on ink and on surface-1, surface-2 and surface-3, and blood-text on ink, surface-1, surface-2 and surface-3.
3. THE Game_Client SHALL use blood only for filled shapes at least 24 px high and for backgrounds behind bone text (contrast at least 4.5:1), and SHALL NOT use blood as text color or as the only carrier of information.
4. THE Game_Client SHALL use amber only for the timer during the last 10 seconds of a Match and for warnings.
5. THE Game_Client SHALL set the logo (superseded by Requirement 46 criterion 4: the logo is the custom wordmark) and section titles in the display typeface Butcherman, large cinematic headlines in Playfair Display, interface text in Inter, and the Text_Stream, the Typed_Buffer, numbers and technical labels in IBM Plex Mono with tabular numerals, loaded from self-hosted @fontsource packages, and SHALL make no runtime request to a third-party host.
6. THE Game_Client SHALL set all gameplay text (the Text_Stream window, the Typed_Buffer, WPM, Accuracy and timers) in IBM Plex Mono without decorative styling.
7. THE Game_Client SHALL render no grain, vignette, splatter, fog, photograph, filter or blend effect over the Passage_Area, and SHALL keep the contrast of every Passage_Area text at 4.5:1 or higher.
8. THE Game_Client SHALL generate torn edges, grain, brush strokes and ink effects procedurally with SVG filters or original SVG, and SHALL contain no stock grunge raster asset.
9. *[Superseded by Requirement 46 criteria 2, 8 and 11]* THE Game_Client SHALL load photography from local files in AVIF or WebP format, SHALL record every photograph in frontend/ASSET_CREDITS.md with its source URL and license (Pexels or Unsplash, free use without login), and SHALL make no runtime request to a host other than the Game_Server.
10. THE Game_Client SHALL contain no three.js package, no src/scene directory, no glTF model and no Poly Haven asset, and ASSET_CREDITS.md SHALL list no removed asset.
11. THE Game_Client SHALL use the `motion` library (Motion for React) with Tailwind CSS for page transitions, reveals, stamps, ink spreads, parallax and fog drift, and IF `motion` is incompatible with the installed React version at install time, THEN THE Game_Client SHALL use CSS or Tailwind keyframes for these effects.
12. WHERE the operating system reports a reduced-motion preference, THE Game_Client SHALL render no parallax, fog drift or ink spread and SHALL limit transitions to fades of at most 200 ms.
13. THE Game_Client SHALL contain no element that flashes more than 3 times per second and no continuous glitch or flicker animation.
14. WHILE a Match is in RACING, THE Game_Client SHALL hide the navigation, the side rail and the footer, and SHALL show only the timer, the progress lanes, the power cards and the Passage_Area.
15. WHILE a Match is in RACING, THE Game_Client SHALL show the timer, the local WPM and the local correct_chars within the same viewport area as the Passage_Area, readable without moving the gaze beyond the Passage_Area width.
16. WHEN fewer than 10 seconds remain, WHEN a Power Effect is active on the local Player, or WHEN the local Player leads the Match, THE Game_Client SHALL show one restrained cue for that state (amber timer, a power-specific passage treatment, or a bone leader marker respectively) without changing the layout.
17. *[Photograph superseded by Requirement 46 criterion 11: an Original_Art illustration replaces it]* THE Game_Client SHALL present the landing page as "the house": a full-bleed cinematic photograph with slow parallax and fog drift, a large serif headline, one red brush-stroke primary action FIND MATCH, secondary actions Create room and Join with code, and a side rail with the Player's Coin balance and owned Power_Charges taken only from Game_Server data.
18. *[Photo cards superseded by Requirement 46 criterion 11: illustration cards]* THE Game_Client SHALL present the username entry as a guest book to sign, the matchmaking search as "summoning an opponent" with a spreading ink ring, the elapsed time from Game_Server timestamps and a cancel action, and the match-found screen as two torn-edge photo cards (YOU and the opponent's Username) with a red slash VS that hands off to the Countdown automatically.
19. *[Photo slots superseded by Requirement 46 criterion 11; loadout superseded by Requirement 45 criteria 6 to 12]* THE Game_Client SHALL present the Lobby with the Room_Code on a torn tag, 4 photo slots (empty slots labelled "awaiting a soul"), Ready as a red stamp, the loadout, and a Find new match action in a Matchmade_Room.
20. THE Game_Client SHALL present the Arena on a calm dark panel with a large IBM Plex Mono Text_Stream window, red only for Mistakes (tint and underline), a bone caret, opponents as thin red trail lanes, a large timer from 120 to 0, and the four Powers as cursed-item cards operated with Alt+1 to Alt+4. *[Superseded by Requirement 45 criteria 11 and 12: the cards are the Powers of the Loadout_Snapshot]*
21. *[Superseded by Requirement 45 criteria 16 to 23 and 38: the Effect visuals of the ten Powers]* WHILE an Effect is active on the local Player, THE Game_Client SHALL show FLIP_CURSE by rotating only the Passage_Area, DOUBLE_TAP_CURSE by an armed marker with the text "press again", FOG_OF_FEAR by blurring the Text_Stream text without blurring the caret, and PHANTOM_FINGERS by the placeholder glyph shown as a Mistake.
22. *[Photo card superseded by Requirement 46 criterion 11]* THE Game_Client SHALL present the results as "case closed": a Winner photo card with a red SURVIVOR stamp, and an evidence-report table with rank, name, net WPM, accuracy, Correct_Chars, DNF marking, Coins with a CAPPED marker, the Match_Duration, and the actions rematch, Find new match (Matchmade_Room) and return.
23. THE Game_Client SHALL present the Armory as "cursed relics" with an original SVG illustration per Power, a torn price tag and visible purchase feedback, the Archive as "case files" with pinned statistics, the match history as file entries and the WPM trend as a red thread line, and the Profile as a "missing person" poster with the Username, the Inventory and a sign-out action that asks for confirmation.
24. THE Game_Client SHALL keep the navigation meanings PLAY, ARMORY, ARCHIVE and PROFILE (labels MAY be re-themed), SHALL show the Coin balance in the header, and SHALL display only data received from the Game_Server.
25. THE Game_Client SHALL show the reconnecting banner and the error copy for every error code in the RED ROOM style under Requirement 32 criterion 7.
26. THE Game_Client SHALL remain usable at viewport widths from 1024 px upward.
27. *[Superseded in part by Requirement 46 criterion 10: no hero photograph exists]* THE Game_Client SHALL load images below the first viewport lazily, SHALL ship each hero image at 300 KB or less, and SHALL keep the initial transfer of the landing page, excluding fonts, at 1.5 MB or less.
28. WHEN the release is verified, THE Product_Team SHALL run Playwright in a real browser to capture a screenshot of every screen at 1280 by 800 and at 1024 by 768, to check the contrast of the tokens and the flash rate, and to play a complete two-player Match through the real user interface.

### Requirement 45: Power Roster, Loadout and Power Mechanics

**User Story:** As a player, I want a roster of ten distinct Powers in clear categories and a four-slot loadout I choose before the race, so that I can plan an offensive and defensive strategy and cast it with one shortcut.

Requirement 45 replaces the four original Powers (FLIP_CURSE, DOUBLE_TAP_CURSE, FOG_OF_FEAR, PHANTOM_FINGERS) with the ten Powers below. It supersedes Requirements 18 and 20 entirely, Requirement 15 criteria 2(e), 7 and 9 in part, Requirement 22 criteria 4 and 5 and its Interaction Matrix in part, Requirement 27 criterion 2, and Requirement 11 criterion 8, Requirement 19 criterion 7 and Requirement 22 criterion 11 while a BACKSPACE_BAN Effect is active. All Powers are server-authoritative and deterministic: every random choice derives from the Match_Seed. Existing rules on targeting, Power_Cooldown, same-Power stacking, charge consumption and idempotent activation (Requirements 15 to 17) stay in force unless a criterion below states otherwise.

#### Power Roster

| Power | Constant | Power_Category | Default price (Coins) | Default duration | Target | Description |
|---|---|---|---|---|---|---|
| Phantom Fingers | PHANTOM_FINGERS | Disruption | 50 | 5 s | Opponent | Typed keypresses appear as phantom placeholders. |
| Shadow Flicker | SHADOW_FLICKER | Disruption | 50 | 6 s | Opponent | Plunges the screen into darkness except around your cursor. |
| Sudden Shift | SUDDEN_SHIFT | Disruption | 50 | 7 s | Opponent | Randomly capitalizes letters in the target's passage. |
| Double Tap Curse | DOUBLE_TAP_CURSE | Heavy Offense | 75 | 6 s | Opponent | Forces the target to press each key twice. |
| Mirror Curse | MIRROR_CURSE | Heavy Offense | 75 | 5 s | Opponent | Flips the target's typing arena horizontally (right-to-left). |
| Backspace Ban | BACKSPACE_BAN | Tactical Control | 75 | 5 s | Opponent | Disables the target's Backspace key, locking in every mistake. |
| Exorcism | EXORCISM | Reactive Defense | 75 | Instant | Self | Immediately cleanses any active curse affecting you. |
| Iron Will | IRON_WILL | Proactive Defense | 75 | 8 s | Self | Grants a protective ward that blocks the next incoming curse. |
| Blood Tax | BLOOD_TAX | Punisher | 100 | 6 s | Opponent | Every typo deletes the target's previous two words. |
| Adrenaline Rush | ADRENALINE_RUSH | Self-Buff | 100 | 5 s | Self | Auto-corrects minor typos instantly so your momentum never breaks. |

#### Acceptance Criteria

1. THE Game_Server SHALL define exactly ten Powers with the constant, Power_Category, default price, default duration and target kind of the Power Roster, and SHALL define no other Power. **[Config]**
2. THE Game_Server SHALL classify PHANTOM_FINGERS, SHADOW_FLICKER, SUDDEN_SHIFT, DOUBLE_TAP_CURSE, MIRROR_CURSE, BACKSPACE_BAN and BLOOD_TAX as Offensive_Powers, and EXORCISM, IRON_WILL and ADRENALINE_RUSH as Self_Powers.
3. THE Game_Server SHALL read the price of each Power from the app_config key price.<constant> and the duration of each Power other than EXORCISM from the key duration.<constant>, SHALL use the Power Roster default for an absent key, SHALL define EXORCISM as instant with a duration of 0 seconds and no duration key, and SHALL ignore the keys price.FLIP_CURSE, price.FOG_OF_FEAR, duration.FLIP_CURSE and duration.FOG_OF_FEAR where they are present. **[Config]**
4. WHEN a Game_Client requests the Shop contents, THE Game_Server SHALL return for each of the ten Powers the constant, display name, Power_Category, description, target kind (opponent or self), duration in seconds (0 for EXORCISM) and current price, and SHALL return the Inventory with an entry for each of the ten Powers.
5. THE Game_Client SHALL display the Power_Category, description, duration and price of each Power in the Shop from the Game_Server data and SHALL contain no price or duration value of a Power in its source code.
6. WHILE a Room is in LOBBY, WHEN a Player submits a Loadout of 0 to 4 distinct Powers and the Player owns at least 1 Power_Charge of each, THE Game_Server SHALL store the Loadout in the submitted order for that Player and answer with the stored Loadout.
7. IF a submitted Loadout contains more than 4 entries, a duplicate, an unknown Power or a Power of which the Player owns no Power_Charge, THEN THE Game_Server SHALL reject it with the reason LOADOUT_INVALID and SHALL leave the stored Loadout unchanged.
8. IF a Player submits a Loadout while the Room is not in LOBBY state, THEN THE Game_Server SHALL reject it with the reason NOT_IN_LOBBY and SHALL leave the stored Loadout unchanged.
9. WHEN a Countdown begins, THE Game_Server SHALL fix for each Player a Loadout_Snapshot that holds the stored Loadout without any Power of which the Player owns no Power_Charge or, IF that list is empty, up to 4 owned Powers in the order of the Power Roster, SHALL send each Player only the Player's own Loadout_Snapshot, and SHALL keep the Loadout_Snapshot unchanged until the Room returns to LOBBY.
10. IF an activation names a Power that is not in the Loadout_Snapshot of the Caster, THEN THE Game_Server SHALL reject the activation with the reason NOT_IN_LOADOUT and SHALL NOT deduct a Power_Charge.
11. WHILE a Match is in RACING, THE Game_Client SHALL bind Alt+1 to Alt+4 to the first to fourth entries of the Loadout_Snapshot in order and SHALL ignore an Alt+digit combination for which the Loadout_Snapshot has no entry.
12. WHILE a Match is in RACING, THE Game_Client SHALL display one power card for each entry of the Loadout_Snapshot with the Power name, illustration, remaining charge count, the shortcut Alt+1 to Alt+4 and the cooldown state, and SHALL disable a card whose Power has 0 charges or whose Power_Cooldown is running.
13. WHEN a Caster activates a Self_Power, THE Game_Server SHALL take the Caster as the Target, SHALL ignore any Target in the payload and SHALL skip the Target checks of Requirement 15 criterion 2(h), and THE Game_Client SHALL request no Target selection for that activation.
14. THE Game_Server SHALL validate an activation in the order of Requirement 15 criterion 2 with these changes: the check (e) accepts the ten Powers of the Power Roster (INVALID_POWER), a new check (e2) follows (e) and rejects a Power outside the Loadout_Snapshot (NOT_IN_LOADOUT), the check (h) applies to Offensive_Powers only, and a new last check (l) rejects EXORCISM while the Caster has no active Curse (NO_ACTIVE_CURSE), and a rejection leaves the Inventory unchanged.
15. THE Game_Server SHALL apply the 5-second Power_Cooldown to all ten Powers including Self_Powers, and SHALL reject with the reason ALREADY_ACTIVE an activation of IRON_WILL or ADRENALINE_RUSH while an Effect of the same Power is active on the Caster.
16. WHILE a SHADOW_FLICKER Effect is active, THE Game_Client of the Target SHALL darken the arena except for a circle of at least 160 px radius around the caret, SHALL reach the darkened state through one fade-in of 300 ms and leave it through one fade-out of 300 ms without any flicker, and SHALL keep the text inside the circle, the timer, the WPM and the power cards at a contrast ratio of at least 4.5:1.
17. WHEN a SUDDEN_SHIFT Effect starts on a Target, THE Game_Server SHALL select the Shifted_Positions from the positions p of the Text_Stream with c <= p < c + 60, where c is the Typed_Buffer length of the Target at that moment and the Text_Stream character at p is a lowercase letter, choosing each such position with a probability of 1 in 3 from a generator seeded by the Match_Seed.
18. WHILE a MIRROR_CURSE Effect is active, THE Game_Client of the Target SHALL mirror the Passage_Area horizontally with a scaleX(-1) transform and SHALL leave the timer, the progress lanes, the power cards and the keyboard input mapping untransformed.
19. WHILE a BACKSPACE_BAN Effect is active, WHEN a Backspace Keystroke passes steps S1 to S5, THE Game_Server SHALL accept the Keystroke, consume its Sequence_Number, acknowledge it with the outcome NO_OP and leave the Typed_Buffer, the Armed_Character and every counter unchanged.
20. WHILE a BLOOD_TAX Effect is active, WHEN the Game_Server records a Keystroke of the Target as a Typo, THE Game_Server SHALL remove from the Typed_Buffer every entry from the start of the word two words before the cursor to the end of the Typed_Buffer, as defined in criterion 35.
21. WHILE an ADRENALINE_RUSH Effect is active, WHEN the Caster presses a printable character that differs from the Expected_Character and is a case mismatch of the Expected_Character or QWERTY_Adjacent to it, THE Game_Server SHALL record the Expected_Character in place of the pressed character and count the Keystroke as a correct Counted_Keystroke.
22. WHEN EXORCISM is activated, THE Game_Server SHALL end every Curse on the Caster at once, SHALL create no Effect for EXORCISM, and SHALL grant no immunity against later Curses.
23. WHEN IRON_WILL is activated, THE Game_Server SHALL create a Ward on the Caster that lasts for the configured duration of 8 seconds, and WHEN an Offensive_Power activation passes every check of criterion 14 and the Target has an active Ward, THE Game_Server SHALL block the activation as defined in criterion 34.
24. THE Game_Server SHALL apply Requirements 19 and 21 to DOUBLE_TAP_CURSE (duration 6 seconds) and PHANTOM_FINGERS (duration 5 seconds) with the Expected_Character in place of the Text_Stream character at the position.
25. FOR ALL Keystroke sequences, THE Game_Server SHALL produce an identical Typed_Buffer, identical Counted_Keystroke tally and identical acknowledgements whether or not SHADOW_FLICKER or MIRROR_CURSE is active (invariant property).
26. WHEN EXORCISM ends the Curses of a Caster who has a Ward or an ADRENALINE_RUSH Effect, THE Game_Server SHALL keep the Ward and the ADRENALINE_RUSH Effect running to their expiry timestamps.
27. WHILE a BACKSPACE_BAN Effect is active together with any other Effect, THE Game_Server SHALL apply criterion 19 and SHALL leave the Armed_Character of DOUBLE_TAP_CURSE and every Phantom_Placeholder in place.
28. WHEN ADRENALINE_RUSH correction records the Expected_Character, THE Game_Server SHALL NOT treat the Keystroke as a Typo, so that BLOOD_TAX removes no entry for that Keystroke.
29. WHILE a SUDDEN_SHIFT Effect is active, THE Game_Server SHALL compare each typed character with the Expected_Character, and SHALL compute correctness, Correct_Prefix, Correct_Chars, WPM and Accuracy from the Expected_Character.
30. WHEN a SUDDEN_SHIFT Effect expires or is ended by EXORCISM, THE Game_Server SHALL drop each Shifted_Position at or after the Typed_Buffer length at once, SHALL keep each Shifted_Position before the Typed_Buffer length as it is, and SHALL drop a kept Shifted_Position when a Backspace removes the entry at that position, so that positions typed after expiry revert to the Text_Stream character.
31. THE Game_Server SHALL derive every random choice of a Power from the Match_Seed, the Power, the Caster, the Target and the activation order only, so that the same Match_Seed with the same Keystroke and activation sequence produces identical Effects, Typed_Buffers and acknowledgements.
32. WHEN a Game_Client resynchronizes or reconnects, THE Game_Server SHALL include the active Effects of the Player with their remaining durations, the Shifted_Positions retained for the Player, the Ward state and the Loadout_Snapshot of the Player in the answer.
33. WHEN an Effect expires, is ended by EXORCISM or is consumed by a Ward, THE Game_Server SHALL broadcast the end of the Effect to all Room members with the reason expired, cleansed or blocked.
34. WHEN a Ward blocks an activation, THE Game_Server SHALL deduct the Caster's Power_Charge, start the Caster's Power_Cooldown, create no Effect for the blocked Power, end the Ward, notify the Caster and the warded Target, and SHALL block only the first Offensive_Power dequeued after the start of the Ward, SHALL leave every Curse that was active before the Ward started unchanged, and SHALL never block a Self_Power.
35. WHEN BLOOD_TAX removes entries, THE Game_Server SHALL compute the new Typed_Buffer length as s2, where s0 is the position after the last space character among the entries of the Typed_Buffer (0 when none exists), s1 is the position after the last space character among the first s0 - 1 entries (0 when s0 is 0 or none exists), and s2 is the position after the last space character among the first s1 - 1 entries (0 when s1 is 0 or none exists), so that the length never falls below 0.
36. WHILE an ADRENALINE_RUSH Effect is active and no PHANTOM_FINGERS Effect is active, THE Game_Server SHALL apply the correction of criterion 21 before the pairing of DOUBLE_TAP_CURSE and the normal typing rules, SHALL apply it only where an Expected_Character exists, and SHALL leave every other mistake, including a pressed character that is neither a case mismatch nor QWERTY_Adjacent, unchanged.
37. WHEN a SUDDEN_SHIFT Effect starts, THE Game_Server SHALL send the Shifted_Positions only to the Target, and THE Game_Client of the Target SHALL render the Text_Stream character at each Shifted_Position in uppercase and SHALL apply the same expectation and correction rules in its prediction of the Typed_Buffer so that the compact acknowledgement of Requirement 43 criterion 29 matches.
38. THE Game_Client SHALL show each of the ten Powers with one distinct Original_Art illustration in the Shop, the Loadout picker, the power cards and the effect cues, and SHALL contain no illustration for FLIP_CURSE or FOG_OF_FEAR.
39. WHILE an Effect is active on the local Player, THE Game_Client SHALL show a text cue that names the state, namely "Backspace sealed" for BACKSPACE_BAN, "press again" for DOUBLE_TAP_CURSE, "Ward up" for IRON_WILL, "Adrenaline" for ADRENALINE_RUSH and "Shadow" for SHADOW_FLICKER, and WHEN a Ward blocks a Curse, EXORCISM cleanses or BLOOD_TAX removes entries, THE Game_Client SHALL show the text "Curse blocked", "Cleansed" or "Blood tax: N removed" with the removed count N, so that colour is never the only carrier of information.
40. THE Game_Client SHALL alter the Passage_Area only through SHADOW_FLICKER, MIRROR_CURSE and SUDDEN_SHIFT, SHALL replace every fade of these Effects by an instant change WHERE the operating system reports a reduced-motion preference, and SHALL contain no element that flashes more than 3 times per second.
41. THE Game_Client SHALL show themed copy for the reasons NOT_IN_LOADOUT, NO_ACTIVE_CURSE, LOADOUT_INVALID and NOT_IN_LOBBY that states what went wrong and what the Player can do next.
42. THE Database SHALL receive a migration numbered 0007 that, for every Player, adds the charges of FLIP_CURSE to MIRROR_CURSE and the charges of FOG_OF_FEAR to SHADOW_FLICKER merging with an existing row and limiting the sum to the Inventory cap of 99, deletes the FLIP_CURSE and FOG_OF_FEAR Inventory rows, replaces the CHECK constraint of the inventory table so that it admits only the ten Powers, replaces the CHECK constraint of the purchases table as stated in criterion 43, upserts price.<constant> and duration.<constant> for the ten Powers (EXORCISM without a duration key) with the Power Roster values (for example price.DOUBLE_TAP_CURSE becomes 75 and duration.DOUBLE_TAP_CURSE becomes 6), and deletes the keys price.FLIP_CURSE, price.FOG_OF_FEAR, duration.FLIP_CURSE and duration.FOG_OF_FEAR. This price change is an explicit user decision.
43. THE Database SHALL keep every existing purchases row unchanged and SHALL admit in the purchases CHECK constraint the ten Powers and the two legacy values FLIP_CURSE and FOG_OF_FEAR, so that the purchase history remains a true record, and THE Game_Server SHALL accept new purchases only for the ten Powers.
44. THE migration 0007 SHALL be idempotent, so that a second run changes no row, and SHALL run inside the single transaction that the migration runner opens for each file together with the schema_migrations record, so that a failure leaves the schema and data unchanged.
45. WHEN migration 0007 is to be applied to the Database of the user, THE Product_Team SHALL tell the user first, back up the affected inventory rows, purchases counts and app_config rows to a local file that is excluded from version control, apply the migration with the existing migration runner, verify the row counts against the backup, and never print the DATABASE_URL.
46. WHEN BLOOD_TAX removes entries, THE Game_Server SHALL clear the Armed_Character, recalculate Correct_Chars and the Buffer_Digest from the shortened Typed_Buffer, keep the Counted_Keystroke tally and the Peak_Progress, and include the number of removed entries in the acknowledgement.

#### Interaction Rules

| Combination | Rule | Criteria |
|---|---|---|
| EXORCISM + Curses | Every Curse on the Caster ends at once; no Curse means NO_ACTIVE_CURSE and no charge is deducted | 14, 22 |
| EXORCISM + Ward or ADRENALINE_RUSH | Ward and ADRENALINE_RUSH stay | 26 |
| IRON_WILL + incoming Offensive_Power | The first Offensive_Power after the Ward start is blocked, its charge is consumed, the Ward ends | 23, 34 |
| IRON_WILL + existing Curses | Existing Curses stay | 34 |
| BACKSPACE_BAN + DOUBLE_TAP_CURSE | Backspace is a full no-op and the Armed_Character stays | 19, 27 |
| BACKSPACE_BAN + PHANTOM_FINGERS | Phantom_Placeholders cannot be removed until a Curse ends | 19, 27 |
| BLOOD_TAX + ADRENALINE_RUSH | A corrected Keystroke is not a Typo; an uncorrectable mistake is | 28, 36 |
| BLOOD_TAX + DOUBLE_TAP_CURSE | A wrong press is a Typo and removes entries; Arming_Presses are not Typos | 35 |
| BLOOD_TAX + PHANTOM_FINGERS | Phantom_Placeholders are not Typos; placeholders may be removed by Blood Tax truncation | 35 |
| BLOOD_TAX + BACKSPACE_BAN | The truncation still applies because it is not a Backspace | 19, 20 |
| SUDDEN_SHIFT + ADRENALINE_RUSH | A lowercase press at a Shifted_Position is a case mismatch and is corrected to the uppercase Expected_Character | 21, 29 |
| SUDDEN_SHIFT + DOUBLE_TAP_CURSE | The Armed_Character is the uppercase Expected_Character | 24, 29 |
| SUDDEN_SHIFT + PHANTOM_FINGERS | The comparison is skipped; Shifted_Positions are retained until they revert | 24, 30 |
| SHADOW_FLICKER or MIRROR_CURSE + any other Power | Input processing is identical to the case without them | 25 |

### Requirement 46: Original Visual Language

**User Story:** As a player, I want HEYTYPE to look and read like its own game, so that the RED ROOM mood is recognizable as HEYTYPE and not borrowed from other sites.

Requirement 46 keeps the RED ROOM palette tokens, typefaces and the 2D-only rule of Requirement 44 and keeps every accessibility rule of Requirements 32 and 44. It replaces the stock photographs of Requirement 44 with Original_Art and sets original copy for all screens.

#### Acceptance Criteria

1. THE Game_Client SHALL keep the colour tokens of Requirement 44 criteria 1 to 4, the typefaces of Requirement 44 criterion 5 other than the logo, and the 2D-only rule, and SHALL contain no three.js package, no src/scene directory and no glTF model.
2. THE Game_Client SHALL contain no photograph: no file below frontend/public/images, no frontend/scripts/images directory, no photo manifest module and no AVIF, WebP, JPEG or PNG image used as page content.
3. THE Game_Client SHALL draw every illustration, emblem and motif as Original_Art in SVG, authored in the repository or generated procedurally from code, and SHALL contain no third-party image.
4. THE Game_Client SHALL present a signature HEYTYPE emblem and a custom HEYTYPE wordmark, both as Original_Art, in the navigation, on the landing page, on the username entry and as the browser favicon, and the wordmark replaces the Butcherman logo of Requirement 44 criterion 5.
5. THE Game_Client SHALL present an illustrated scene, door or figure from the Original_Art set on the landing page, the username entry, the searching screen, the match-found screen, the Lobby member slots, the results Winner card, the profile poster and every empty state, each in the RED ROOM palette.
6. WHILE a Match is in RACING, THE Game_Client SHALL draw the Ribbon_Strip around the Passage_Area with a gap of at least 8 px between the Ribbon_Strip and the text box of the Passage_Area, SHALL render the Ribbon_Strip static, and SHALL place nothing of the Ribbon_Strip over the Passage_Area text.
7. WHEN a heading or a stamp first appears on a screen other than the Arena, THE Game_Client SHALL reveal the lettering once through the Ink_Bleed_Reveal in at most 600 ms, and WHERE the operating system reports a reduced-motion preference THE Game_Client SHALL show the lettering at once or through a fade of at most 200 ms.
8. THE Game_Client SHALL apply the Ink_Bleed_Reveal to no text of the Passage_Area, the Typed_Buffer, the timer or the WPM and SHALL NOT repeat the reveal continuously.
9. THE Game_Client SHALL keep all user-facing strings in one copy module below frontend/src/copy, SHALL write the copy of every screen as original HEYTYPE copy, and SHALL contain no phrase listed in frontend/src/copy/blocklist.json, which lists the headings and phrases of Requirement 44 and every other phrase that the Product_Team has identified as echoing a reference site.
10. THE Game_Client SHALL keep every Original_Art file at 40 KB or less, SHALL keep the initial transfer of the landing page, excluding fonts, at 1.5 MB or less, and SHALL make no request to a host other than the Game_Server and the self-hosted font files.
11. THE Game_Client SHALL present the screens of Requirement 44 criteria 17 to 19, 22 and 23 with Original_Art illustrations in place of every photograph, card and hero image, and SHALL keep all other layout, function and navigation meaning of those criteria.
12. THE Game_Client SHALL ship frontend/ASSET_CREDITS.md listing only the self-hosted font packages with their licenses and stating that all illustrations are Original_Art, and the file SHALL list no photograph, no Poly Haven asset and no removed asset.
13. THE Game_Client SHALL keep the text of every screen at a contrast ratio of at least 4.5:1 against the illustration or surface behind the text, SHALL render every decorative illustration with an empty text alternative or aria-hidden, and SHALL contain no element that flashes more than 3 times per second.
14. WHERE the operating system reports a reduced-motion preference, THE Game_Client SHALL render every illustration without animation.
15. THE Game_Client SHALL obscure no part of the Passage_Area with any illustration, motif or texture, except through the Effects defined in Requirement 45 criteria 16, 18 and 37.
16. WHEN the release is verified, THE Product_Team SHALL run Playwright in a real browser to capture a screenshot of every screen at 1280 by 800 and at 1024 by 768, SHALL check that no image request other than SVG and the favicon is made, and SHALL check the contrast and the flash rate again.

## Known MVP Limitations

- The Game_Client controls of Requirement 14 criteria 1 and 2 (paste, drop, composition and auto-repeat discarding) cannot be verified by the Game_Server. The Game_Server enforces a distinct physical press only as a distinct Event_Id with a distinct Sequence_Number.
- A scripted client that sends distinct, in-order Keystrokes within the rate limits of Requirements 37 and 40 is not detected. Automated cheat detection is a future enhancement.
- Held-key auto-repeat is discarded by design, including a held Backspace. Deleting many entries requires repeated physical presses.
- Rooms, Matches and Match results that were not yet persisted are lost when the Game_Server restarts (Requirement 39). Persisted Coins, Inventory, purchases and Unpaid_Matches survive.
- A Match with Payment_Status UNPAID can pay its rewards after closure, and the Reward_Cap is evaluated at payment time.
- The Game_Server runs as one process. Horizontal scaling is not supported.
- Matchmaking pairs the first 2 searching Players regardless of skill, so a novice may race an expert. The Matchmaking_Queue is in memory, so it is lost on restart and works for a single process only (Requirement 42).
- A Match always lasts the full Match_Duration unless every Player becomes DNF; a Player who finishes typing early cannot end the Match (Requirement 43).
- The Game_Client depends on photographs stored locally; their licenses are recorded in frontend/ASSET_CREDITS.md (Requirement 44). *[Superseded by Requirement 46: the Game_Client contains no photographs; ASSET_CREDITS.md lists fonts only]*

## Optional Future Enhancements

These items are explicitly outside the MVP and are not covered by any acceptance criteria.

- Skill-based, region-based or party matchmaking, matchmaking for 3 or 4 Players and a timed search fallback (basic public 1-vs-1 matchmaking is Requirement 42).
- Spectator mode for full or in-progress Rooms.
- Spectating or joining a Room mid-Match.
- Room chat and emotes.
- Additional Powers beyond the ten of Requirement 45, power tiers, reflect Powers and Power-specific immunity windows. *[Defensive Powers (EXORCISM, IRON_WILL) are in the MVP under Requirement 45]*
- Passage categories, difficulty levels, custom Passages and per-Room passage settings.
- Account registration with email or social login and cross-device identity.
- Global leaderboards, seasons and rank ratings.
- Cosmetic Shop items such as themes, cursors and avatars.
- Mobile layouts and touch keyboards.
- Sound effects, music and haptics settings.
- Replay of completed Matches.
- Automated cheat detection beyond the rate and validation rules in Requirements 14, 36, 37 and 40.
- Horizontal scaling of the Game_Server across multiple processes.
- Administrative tools for editing the Price_Table and Reward_Table at runtime.
- Daily rewards, streaks and achievements.
- Players trading or gifting Power_Charges.
- Durable persistence of in-flight Rooms and Matches across Game_Server restarts.

## Ambiguities and Recommended Defaults

Each row identifies an ambiguous or unspecified rule from the brief, the default used in this document and the reason. The Status column shows whether the default is **Decided** (confirmed by a user or engineering decision) or **Proposed** (recommended, awaiting approval).

| # | Topic | Ambiguity | Default | Rationale | Status |
|---|---|---|---|---|---|
| 1 | Identity | Are accounts or passwords needed? Are Usernames unique? | No passwords. Usernames unique ignoring case. A Player_Token stored in the browser proves identity (Req 1). | Keeps the MVP simple while stopping Username impersonation. | **Decided** |
| 2 | Mistake handling | Does a wrong character block progress, get skipped or advance the cursor? | Wrong characters and Phantom_Placeholders enter the Typed_Buffer as Mistakes, do not add Progress, and must be removed with Backspace. Finish requires an exact match (Req 10, 13, 21). | Familiar Monkeytype feel and a clear Finish rule. | **Decided** |
| 3 | Buffer length limit | May a Player type past the end of the Passage? | No. The Typed_Buffer is capped at the Passage length. A printable key on a full buffer is acknowledged as NO_OP, not counted, consumes its sequence number, arms nothing and appends no placeholder (Req 10.5). | Prevents unbounded input and defines one outcome for all Powers. | **Decided** |
| 4 | Backspace | Single entry or whole word? Does it undo accuracy penalties? | Single entry only (a character, Mistake or Phantom_Placeholder). Accuracy is not restored. Held-key auto-repeat is discarded, so one deletion per press (Req 11). | Avoids exploits and keeps one rule for all Powers. | **Decided** |
| 5 | Accuracy formula | Per keystroke or per final text? Do placeholders count? | Correct Counted_Keystrokes divided by total Counted_Keystrokes. Backspaces, Arming_Presses, placeholder-appending Keystrokes, full-buffer NO_OPs and all rejected Keystrokes are excluded (Req 12, 36.13). | Rewards clean typing and is simple to compute server-side. | **Decided** |
| 6 | WPM formula and rounding | Count raw or correct characters? How is it rounded? | Correct_Prefix length divided by 5, divided by elapsed minutes. WPM and Progress are rounded to one decimal. Thresholds use unrounded ratios (Req 12.9). | Standard definition. Mistakes and placeholders never inflate speed. | **Decided** |
| 7 | Progress definition | Does progress drop on Backspace? | Yes. Progress equals the Correct_Prefix over Passage length. | Progress bars show real race position. | Proposed |
| 8 | Ready and start | Who starts the Match? Can the Host force a start? | Automatic when 2 to 4 members are all Ready. No Host force-start (Req 7). | Avoids a start-control rule and is fair. | Proposed |
| 9 | Rooms during Match | Can Players join after the race begins? | No. Joining only in LOBBY (Req 4). | Simplifies synchronization. | Proposed |
| 10 | Winner vs. rest of race | Does the Match end when the first Player finishes? | The Winner is fixed at the first Finish if another Active_Player exists. Others may continue for the 30-second Post_Finish_Window. The Match also closes at Max_Race_Duration. The first of these conditions closes the Match (Req 9). | Lets slower Players receive results and bounds every race. | **Decided** |
| 11 | Ties | Identical finish times? | Finish order uses the monotonic Game_Server_Clock elapsed time, then the Room_Queue_Sequence as final tie-break key. DNF ties (equal Progress) are broken by earlier Room join time (Req 9.4, 9.10). | Deterministic result immune to wall-clock changes. | **Decided** |
| 12 | Passage | Length, source, repeat? | 150 to 300 characters, ASCII only, curated library, no immediate repeat per Room (Req 8). | Roughly 30 to 60 seconds of racing. | Proposed |
| 13 | Power cooldown | Can a Caster activate Powers rapidly? | 5 seconds between successful activations per Caster, across all Powers. Rejected activations do not start the cooldown (Req 15.6). | Prevents instant spam and is configurable. | Proposed |
| 14 | Targeting | Can a Player target self, finished or disconnected opponents? | No. Single opponent only, who must be racing and connected. A rejection does not consume a charge and reports a reason code (Req 15, 16). | Prevents wasted charges and unfair outcomes. | **Decided** |
| 15 | Same Power stacking | Does a repeat activation extend or refresh the Effect? | Rejected with ALREADY_ACTIVE while the same Power is active on the Target. Different Powers may overlap (Req 17). | Stops permanent lock-out while allowing combinations. | **Decided** |
| 16 | Charge consumption | When is a charge spent? Is it refunded? | Spent only when activation passes all validation. Never refunded, including after a server restart (Req 15, 29, 39). | Clear, auditable rule. | **Decided** |
| 17 | Powers in lobby/countdown | Can Powers be used before the race? | No. Only in RACING (Req 16.8). | Keeps races synchronized. | Proposed |
| 18 | Double Tap definition | Must the two presses be the same key? Is there a time limit? | Two distinct presses (different Event_Id and Sequence_Number) of the character expected at the cursor. Arming happens only for the expected character. A different character clears the pending press and is counted as one wrong press. Double Tap never appends a wrong character. No time limit (Req 19). | Easy to explain and implement. | **Decided** |
| 19 | Double Tap and Backspace | Does Backspace need a double press? | No. Backspace works normally and clears any pending press (Req 11.8, 19.7). | Prevents unrecoverable Mistakes. | **Decided** |
| 20 | Phantom Fingers and Mistakes | What if a Mistake exists when the Effect starts? | The Phantom_Placeholder is appended after the earlier Mistake. The Player removes all with Backspace (Req 21.6). | Keeps buffer rules simple. | **Decided** |
| 21 | Phantom Fingers scoring | Do Phantom keystrokes earn Progress or accuracy? | No. A placeholder is a Mistake by definition, earns no Progress and no WPM, is not a Counted_Keystroke (neither correct nor incorrect), blocks the Correct_Prefix and Finish until backspaced, and never reveals the pressed key (Req 21). Placeholders remain after the Effect expires. | User decision D1 (Option B): sabotage without helping the Target. | **Decided** |
| 22 | Flip and Fog | Do they change input? | No. Presentation only. Flip rotates the arena container by 180 degrees. Fog blurs the Passage with a radius of at least 4 px and keeps the cursor at contrast 4.5:1 or more (Req 18, 20). *[Superseded by Requirement 45: Flip and Fog are removed; Mirror and Shadow Flicker are the presentation-only Powers]* | Matches the brief and is testable. | **Decided** |
| 23 | Effect timing on disconnect | Does the Effect pause while the Target is disconnected? | No. Expiry timestamps are fixed on the Game_Server_Clock (Req 17.6). | Prevents using disconnects to avoid Effects. | Proposed |
| 24 | Disconnect grace | How long may a Player be offline? | 30 seconds (configurable). Progress is frozen. Then DNF in RACING, removed in LOBBY. A disconnect during COUNTDOWN cancels the Countdown immediately (Req 7.5, 23). | Covers brief network drops. | **Decided** |
| 25 | Host leaves | Who is Host next? | Earliest-joined remaining member (Req 6). | Deterministic. | Proposed |
| 26 | After the Match | Does the Room stay open? | Return to LOBBY on rematch request or after 30 seconds on results (Req 6.5). | Supports repeat play. | Proposed |
| 27 | Rewards | Who gets which reward? | Participation 10 for each Player with Peak_Progress of at least 25 percent. Win 25 for the Winner. Accuracy bonus 15 for finished Players at 95 percent or more. No rewards of any kind when nobody Finishes. Match rewards are capped at 100 Coins per rolling 60 minutes (Req 25, 26). | Rewards effort, skill and winning with an anti-farming limit. | **Decided** |
| 28 | Solo remaining Player | Rewards if opponents leave? | A lone remaining Player who Finishes is not a Winner and gets participation only (no win reward, no accuracy bonus). A lone Player who does not Finish gets nothing (Req 9.3, 9.9, 25.2, 25.6). | Prevents farming Coins by creating Rooms and abandoning them. | **Decided** |
| 29 | Starting Coins | Do new Players start with Coins? | 100 Coins one time, recorded in the Transaction_Ledger with the key starting_balance:<player_id> in the same transaction as Player creation (Req 1.1, 2.5). | Lets a new Player buy two Power_Charges and keeps the ledger reconcilable. | **Decided** |
| 30 | Prices | Prices for each Power? | 50 Coins each, configurable (Req 27). *[Superseded by Requirement 45: 50, 75 or 100 Coins per the Power Roster, a user-requested price change]* | A simple balance starting point. | **Decided** |
| 31 | Purchase limits | Quantity per purchase and Inventory cap? | 1 to 10 per purchase, 99 Inventory cap, both configurable (Req 28). | Prevents overflow and accidents. | Proposed |
| 32 | Purchases during races | Can Players buy mid-race? | No. Only outside COUNTDOWN and RACING (Req 28.12). | Prevents racing-time conflicts. | Proposed |
| 33 | Inventory scope | Are charges brought into a Match or global? | Global Inventory. Charges are consumed only on activation. | Simple persistence. | Proposed |
| 34 | Clock sync | How is "simultaneous" start defined? | One Game_Server_Clock Start_Time. Clients measure the offset from at least 5 ping samples at connect and every 30 seconds, using the median round-trip sample (Req 7.8). | Fair start without trusting client clocks. | **Decided** |
| 35 | Anti-cheat | What is blocked? | Paste, drop, multi-character input, non-ASCII characters, duplicate and stale sequence numbers, wrong or closed Match_Id, and Keystrokes above a per-Player per-Match token bucket (30 tokens per second refill, burst capacity 45). Excess Keystrokes are dropped and the channel is kept open (Req 14, 36, 37). | 30 per second equals 360 WPM, above any human typist, and the burst absorbs network stalls. | **Decided** |
| 36 | Statistics | What counts as a DNF for WPM averages? | DNF Matches count as played but are excluded from WPM averages unless the Player's elapsed typing time (Start_Time to last accepted Keystroke) was at least 1 second (Req 30.5). | Avoids skewing averages. | **Decided** |
| 37 | Match history size | How many Matches are listed? | 20 most recent (Req 30). | Enough for an MVP. | Proposed |
| 38 | Stale rooms | When are idle Rooms removed? | After 10 minutes without a connected member (Req 3.4). | Frees Room_Codes. | Proposed |

## Additional Decisions

All rows below are **Decided**. They record engineering and gameplay decisions of the current and earlier revisions that refine or extend the rows above.

| # | Topic | Ambiguity | Decided Default | Rationale | Status |
|---|---|---|---|---|---|
| 39 | Token strength and handling | How are guest tokens made and stored? | At least 256 bits from a cryptographically secure source, hash-only storage, constant-time comparison, returned once at registration (Req 1). | Prevents guessing and database-leak impersonation. | **Decided** |
| 40 | Username as credential | Can a Username prove identity? | No. Username is a display name only (Req 1.8). | Usernames are public. | **Decided** |
| 41 | Client-reported results | May clients send progress, WPM or finish times? | No. Clients send only Keystroke events and the server derives everything (Req 12, 14). | Removes the main cheating vector. | **Decided** |
| 42 | Duplicate and stale input | How are replayed or late Keystrokes handled? | A repeated Event_Id is rejected as DUPLICATE_EVENT and echoes the original outcome. A new Event_Id with a Sequence_Number at or below the last consumed value is rejected as STALE_SEQUENCE. Neither consumes a sequence number, and neither counts as a Double Tap press (Req 19.9, 36.3, 36.4). | Deterministic state under retries and reconnects. | **Decided** |
| 43 | Effect processing order | In what order do Backspace, Double Tap and Phantom Fingers apply? | The ordered steps S1 to S11 of Req 36.1, referenced by Req 22.1. | Makes overlapping Effects predictable. | **Decided** |
| 44 | Match closure | When is a Match immutable? | At FINISHED. Results, ranks and entitlements are frozen. Keystrokes and activations are rejected with MATCH_CLOSED. Payment may complete after closure and never changes once paid (Req 9.12, 9.13). | Prevents late changes to ranks and rewards. | **Decided** |
| 45 | Rate-limit behavior | Disconnect or drop on excess input? | Drop only the excess Keystrokes, keep the connection, log after RATE_LIMITED Keystrokes in 5 consecutive 1-second intervals (Req 37.8, 37.9). | Avoids penalizing legitimate bursts. | **Decided** |
| 46 | Database exposure | Can browsers query Supabase directly? | No. Row Level Security is enabled on all game tables with no policy for anon or authenticated roles. Only the Game_Server uses the backend-only credential (service-role key or direct Postgres connection string) (Req 34). | Economy and identity data cannot be edited from the browser. | **Decided** |
| 47 | Connection authentication | How are HTTP and Socket.IO callers verified? | Token required on every non-registration HTTP request and in the Socket.IO handshake, never in a URL. Origin allow-list. Per-address limits (Req 35). | Closes unauthenticated and cross-site access. | **Decided** |
| 48 | Registration abuse | How many registrations per address? | 10 registrations and, counted separately, 20 invalid-token attempts per Network_Address per 60 seconds, answered with HTTP 429, configurable (Req 35.6). | Limits mass account creation and token guessing. | **Decided** |
| 49 | Double Tap redefinition | What is a second press? | A distinct physical press (different Event_Id and Sequence_Number). A differing character clears the Armed_Character and counts one wrong press. A new attempt after a different character is reachable only under Double Tap plus Phantom Fingers (Req 19, 22). | Removes the unreachable "new attempt" clause and ambiguity. | **Decided** |
| 50 | Phantom Fingers Option B | What does a Phantom keypress do? | Each accepted printable key appends one Phantom_Placeholder (a Mistake) if the buffer is not full, otherwise NO_OP. At most one per Keystroke. No Progress, no WPM, not counted in Accuracy. Multi-character input is still rejected (Req 21). | User decision D1. | **Decided** |
| 51 | Phantom Fingers with Double Tap | How do the two combine? | With both active, any printable character arms, a different character replaces the Armed_Character, and the second distinct press of the same character appends one Phantom_Placeholder. Nothing is counted. Backspace clears the Armed_Character (Req 22.6 to 22.11). | User decision D1. | **Decided** |
| 52 | Effect start and expiry transitions | What happens to the Armed_Character and placeholders when Effects start or expire? | Phantom Fingers expiry leaves placeholders until backspaced. Phantom Fingers starting while Double Tap is armed keeps the Armed_Character. Double Tap starting while Phantom Fingers is active starts with no Armed_Character. Phantom Fingers expiry while Double Tap remains clears the Armed_Character (Req 21.9, 21.10, 22.12 to 22.14). | Deterministic Effect boundaries. | **Decided** |
| 53 | Acknowledgement protocol | What does the server send back for each Keystroke? | Every acknowledgement carries the full Typed_Buffer (at most 300 entries), outcome, Correct_Prefix length, Armed_Character and last consumed sequence. DUPLICATE_EVENT and STALE_SEQUENCE rejections also carry the buffer. The client compares content against its prediction as of the named sequence, not only length (Req 36.10 to 36.14). | Detects same-length divergences and resolves lost acknowledgements. | **Decided** |
| 54 | Sequence consumption and reuse | When is a sequence number consumed and reused? | Consumed after S3 (including INVALID_KEY and RATE_LIMITED). Not consumed for S1, S2, S3 rejections. After a non-consuming rejection the client reuses the same sequence number with a new Event_Id. A single retransmission after 1 second is allowed only on the same connection. Unacknowledged Keystrokes are discarded after SEQUENCE_GAP, resync or reconnect (Req 14.4, 24.7, 36.6, 36.15, 36.16, 36.19). | Resolves the retransmission, reconnect and resync rules. | **Decided** |
| 55 | Token bucket persistence | Does reconnecting refill the bucket? | No. The bucket state persists per Player per Match. A burst of 45 tolerates a stall of about 2.25 seconds at 20 keys per second. Rate-limited keys are dropped, not queued (Req 37.1, 37.4, 37.5). | Prevents reconnect abuse and makes the tolerance explicit. | **Decided** |
| 56 | Event budget and operation limits | How is general event flooding bounded? | 100 events per second per connection, disconnect only after 5 consecutive over-budget seconds. Joins 10 per 60 s per Player and per address, resync 1 per second, purchases 10 per 10 s, activation requests 10 per 5 s. All configurable (Req 40). | Bounds abuse without hurting fast typists. | **Decided** |
| 57 | Operational endpoints | Are health checks authenticated? | GET /health and GET /ready are unauthenticated, return fixed bodies and no information, are rate limited to 60 requests per 60 s per address and answer 405 for other methods (Req 38). | Supports deployment monitoring safely. | **Decided** |
| 58 | Maximum race duration | How long can a race last? | 300 seconds from Start_Time (configurable), server-authoritative. All unfinished Players become DNF and the Match closes. The first of Max_Race_Duration, the 30-second Post_Finish_Window and all Players done closes the Match. Disconnected Players become DNF at closure (Req 9.6, 9.7, 23.9). | Bounds every race and defines closure order. | **Decided** |
| 59 | Participation threshold and reward cap | When is participation earned and how much can be earned per hour? | Participation requires Peak_Progress of at least 25 percent (configurable, unrounded comparison). Peak Correct_Prefix is used so Backspace cannot erase credit. Match rewards are capped at 100 Coins per rolling 60 minutes per Player, enforced under the Player row lock in the payment transaction. Excess is truncated, the ledger records requested amount, granted amount and capped flag, and a capped reward counts as processed and is never topped up (Req 25, 26). | User decision D2. | **Decided** |
| 60 | No finisher and lone finisher | What if nobody finishes, or only one Player remains? | If nobody Finishes there is no Winner and no reward of any type. A lone remaining Finisher is not a Winner and receives participation only (no win reward, no accuracy bonus). The results screen highlights no Winner (Req 9.3, 9.8, 9.9, 25, 31.5). | User decision D4. | **Decided** |
| 61 | Server restart | What happens to in-memory state? | Rooms and in-flight Matches are lost. Clients get a "room lost" message after reconnect. No rewards, no charge refunds. Persisted Coins, Inventory and purchases stay intact. Unpaid Matches are reprocessed at startup and every 60 seconds, respecting idempotency and the Reward_Cap (Req 39). | Defines recovery without Redis or extra services. | **Decided** |
| 62 | Purchase idempotency | How are repeated or conflicting purchases handled? | Every purchase carries a client-generated Purchase_Id (16 to 64 characters, unique per Player). Identical reuse returns the earlier outcome. Reuse with a different Power or quantity is rejected with a conflict error and charges nothing. Only successful purchases consume a key. Ledger key purchase:<player_id>:<purchase_id> (Req 28). | Prevents double charging and key misuse. | **Decided** |
| 63 | Ledger reconciliation | Can the Coin balance be audited? | Every balance change is written with its ledger entry in one transaction. Balance equals the ledger sum, including starting_balance:<player_id> and reward:<match_id>:<player_id>:<type> entries (Req 2.5, 25.9, 28.2). | Auditable economy. | **Decided** |
| 64 | Match lifecycle and closed Matches | How are Match and Room state related? | A Match has its own state (COUNTDOWN, RACING, FINISHED, CANCELLED). A Room has a Current_Match pointer and keeps its closed Match_Ids. A closed Match_Id yields MATCH_CLOSED even after the Room is back in LOBBY. WRONG_MATCH only for an unknown Match_Id (Glossary, Req 36.2). | Removes the ambiguity between rejection reasons. | **Decided** |
| 65 | Disconnect during Countdown | Does the Countdown wait for the grace period? | No. Any member becoming not Ready, leaving or disconnecting cancels the Countdown immediately and returns the Room to LOBBY (Req 7.5, 23.8, 24.3). | Simple and fair. | **Decided** |
| 66 | Activation protocol | How are activations validated and retried? | A request carries Match_Id and an Activation_Request_Id. Retransmits are idempotent. A fixed validation order returns one reason code from the Activation_Rejection_Reason set (Req 15, 16). | Deterministic activation outcomes. | **Decided** |
| 67 | Caster state after activation | Do Effects stop when the Caster finishes? | No. A Caster's active Effects continue to their expiry timestamps when the Caster Finishes, goes DNF or disconnects (Req 17.8, 17.11). | Charges are never wasted by finishing. | **Decided** |
| 68 | UI measurability and shortcuts | How are visual requirements tested? | Flip is a 180-degree rotation. Fog blur radius is at least 4 px with the cursor at contrast 4.5:1 or more. The horror style is a checklist (background relative luminance at most 0.10, one display typeface (Space Grotesk), one icon per Power, themed copy for every error). Power shortcuts are Alt+1 to Alt+4 because Ctrl+digit switches browser tabs (Req 18, 20, 31.7, 32.1). *[Flip, Fog and the four-icon rule are superseded by Requirement 45]* | Testable acceptance. | **Decided** |
| 69 | Known limitations | What is accepted as out of scope? | Client-only controls cannot be verified by the server, a scripted client within the rate limits is not detected, held-key auto-repeat is discarded, and unpersisted in-flight state is lost on restart (section "Known MVP Limitations"). | Transparent MVP scope. | **Decided** |
| 70 | Network address | What is a network address? | The client IP as seen by the Game_Server, or the configured trusted forwarded header when behind a proxy (Glossary, Req 35.6, 38.7, 40.4). | Prevents spoofed forwarding headers. | **Decided** |
| 71 | Matchmaking scope | Group size and pairing rule? | Always 1-vs-1. The first 2 eligible searching Players are paired at once, first in first out, with no skill, region or wait-time rule and no search timeout (Req 42.10, 42.11, 42.23). | Simplest fair rule that works with 2 players online. | **Decided** |
| 72 | Matchmade Room identity | Is a matchmade Room a normal Room? | Yes. It is a normal Room with a Room_Code, marked as matchmade. join_room by code is rejected with room_not_found and the Room holds at most 2 members. Single-room-per-player still applies (Req 42.10, 42.15). | Keeps one Room code path, and strangers cannot join a pair. | **Decided** |
| 73 | First race start | Is a Ready step needed after pairing? | No. After a Match_Found_Delay of 2 seconds (configurable) the server sets both Ready flags and starts the 3-second Countdown. Later races follow the private-Room Ready rules (Req 42.12, 42.13, 42.16). | Zero friction for the first race, with a visible "FREQUENCY LOCKED" moment. | **Decided** |
| 74 | Opponent leaves during the match-found delay | Return to searching or to landing? | The Matchmade_Room is deleted and the remaining Player is re-queued with the original enqueue time (ahead of later entries) with the reason opponent_left. A disconnect in this window counts as leaving, with no grace period (Req 42.14). | The remaining Player lost nothing and keeps the earned place in line. | **Decided** |
| 75 | Searching and disconnects | Does a searching Player get a grace period? | No. The Queue_Entry is removed as soon as the channel closes. After a reconnection or a restart the client is told IDLE/not_searching and shows the landing page (Req 42.9, 42.21, 42.22). | A ghost entry would pair a live Player with an absent one. | **Decided** |
| 76 | Search events and errors | What happens on repeated or conflicting requests? | A second find_match and a cancel without an entry are idempotent. create_room or join_room while searching returns already_searching. find_match inside a Room returns already_in_room. 10 find_match and cancel events per 60 seconds per Player (Req 42.2 to 42.8, 42.5, 42.20). | Predictable, race-free client behaviour. | **Decided** |
| 77 | Economy parity and purchases | Do matchmade Matches differ economically? Can Players buy while searching? | No difference in rewards, cap, statistics or Powers. Purchases and Inventory views are allowed while searching and during the match-found delay, and stay blocked in COUNTDOWN and RACING (Req 42.18, 42.19, 28.12). | Same ledger and cap rules as private Rooms. | **Decided** |
| 78 | After a matchmade race | What can the pair do next? | Rematch returns the Room to LOBBY with Ready rules. "Find new match" is leave_room followed by find_match (no new event) (Req 42.16, 42.17). | Reuses existing room events. | **Decided** |
| 79 | Matchmaking limitations | What is accepted? | No skill-based matching, one process, in-memory queue lost on restart (section "Known MVP Limitations"). | Transparent MVP scope. | **Decided** |
| 80 | Art direction | What is the visual direction? | "THE MIDNIGHT FREQUENCY": haunted shortwave station. Palette tokens, Space Grotesk for headings and interface, IBM Plex Mono for passages, Room_Codes and numbers, tabular numerals, subtle grain and scanlines that never reduce contrast, no flicker, shake or random glitch. The central principle is haunted everywhere except the typing experience itself (Req 32.8 to 32.12). | User decision. | **Decided** |
| 81 | Navigation and profile | How is the app navigated? | PLAY, ARMORY, ARCHIVE and PROFILE, with the Coin balance in the header. PROFILE shows only Username, balance and Inventory from existing routes and provides sign-out. No chat or social features. Development fixtures are isolated from production (Req 31.11 to 31.15). | No new backend endpoint and no fabricated data. | **Decided** |
| 82 | Timed match restored | First to finish or fixed time? | Every match lasts 120 s (configurable) from Start_Time on the monotonic server clock. Net WPM is the score. Rows 10, 11, 27, 28, 36, 58 and 60 are superseded where they describe first-to-finish, the Post_Finish_Window, the 300 s limit and finisher-based rewards (Req 43). | User decision. | **Decided** |
| 83 | Deadline rule | What happens to input at the deadline? | An event dequeued at or after the deadline closes the Match if needed and is rejected MATCH_CLOSED. A per-match timer submits MATCH_DEADLINE (closure within 50 ms p95); the 250 ms sweep is the backstop (Req 43.5 to 43.7). | One uniform, queue-ordered rule. | **Decided** |
| 84 | Text_Stream | How is endless text supplied? | One stream per match of unique random Passages joined by single spaces, 3700 to 4000 characters, sent once in match_countdown. The length must exceed bucket rate times duration plus capacity (3645). Startup refuses a library shorter than min_stream_length (Req 43.2 to 43.4). | Nobody can run out of text. | **Decided** |
| 85 | Score and ranking | How are players ranked? | Net WPM from Correct_Chars. Order: Correct_Chars, exact accuracy, earlier last progress, lower Room_Queue_Sequence, earlier join. DNF players rank below full-time players by Correct_Chars at the DNF instant, then join time (Req 43.8 to 43.11). | Total order, no ties. | **Decided** |
| 86 | Winner | Who wins? | The top full-time player when at least 2 players were present at Start_Time and the score is above 0 (Req 43.12). | Prevents a solo or zero-score win. | **Decided** |
| 87 | Racing grace and deadline DNF | How long may a racing player be offline? | 20 s in RACING, 30 s in LOBBY. A player disconnected within grace at the deadline is DNF (Req 43.13, 43.14). | Short grace in a 120 s race. | **Decided** |
| 88 | Timed rewards | What is paid? | Participation 10 for non-DNF present players with at least 10 net WPM (exact integer test), win 25, accuracy bonus 15 at exact accuracy of 95 percent or more with the WPM threshold. Nobody at 10 WPM means nothing for anyone. Reward_Cap unchanged (Req 43.15 to 43.17). | Rewards effort and speed. | **Decided** |
| 89 | Compact acknowledgements | Is the full buffer sent per key? | No. Acks carry buffer_length, the last 64 entries and a CRC-32 digest. The full buffer goes only in resync and reconnected_state. The client keeps prefix CRC states for O(1) append and Backspace and resyncs on mismatch (Req 43.19, 43.20, 43.29). | Constant payload at 4000 characters. | **Decided** |
| 90 | Message set | Which events change? | match_started carries deadline_time. progress_update carries correct_chars. winner_declared precedes match_results. match_results carries duration and score fields. No player_finished (Req 43.21 to 43.23). | Matches the timed protocol. | **Decided** |
| 91 | Database state | What about migrations 0005 and 0006? | Already applied in the user's database. The files keep their names and intent. New schema changes use 0007 or higher. Nothing destructive is re-run (Req 43.24). | The runner must see them as applied. | **Decided** |
| 92 | Test configuration | How do integration tests run short matches? | HEXTYPE_TEST_CONFIG_OVERRIDES is honoured only when HEXTYPE_INTEGRATION_DB is 1 (Req 43.25). | Production cannot be altered by environment. | **Decided** |
| 93 | RED ROOM direction | What replaces Midnight Frequency? | A 2D cinematic red-and-black look (HOWL, Screamfest, Horr references), no 3D. Tokens, Butcherman, Playfair Display, Inter, IBM Plex Mono, `motion` with Tailwind. Rows 80 and 81 visual specifics are superseded (Req 44). | User decision. | **Decided** |
| 94 | Palette | Which colors? | ink #0B0909, surfaces #141112, #1C1718, #241D1E, bone #E8E1D9, ash #A79F98, blood #B3121F (large fills only), blood-text #F2545B (the suggested #E5383B reaches 4.69:1 on ink but only 3.9:1 on surface-3), maroon #3A0A10, amber #E0A040 for the last 10 s only (Req 44.1 to 44.4). | Delegated to us. | **Decided** |
| 95 | Atmosphere rule | Where may effects appear? | Never over the Passage_Area. Non-essential chrome is hidden in RACING. Procedural SVG edges and grain only. Local photos with recorded licenses. No third-party runtime requests (Req 44.7 to 44.9, 44.14). | Calm typing, cinematic everywhere else. | **Decided** |
| 96 | Verification | How is the UI verified? | Real-browser Playwright screenshots of every screen, contrast and flash checks, and a two-player match through the UI. Not optional (Req 44.28). | Hermetic tests missed visual defects before. | **Decided** |
| 97 | Power roster | Which Powers exist? | Exactly ten: Phantom Fingers, Shadow Flicker, Sudden Shift, Double Tap Curse, Mirror Curse, Backspace Ban, Exorcism, Iron Will, Blood Tax, Adrenaline Rush, in seven categories. Flip Curse and Fog of Fear are removed. Prices 50, 75 or 100 Coins and durations per the Power Roster, a user-requested price change (Req 45.1 to 45.5). | User decision. | **Decided** |
| 98 | Loadout | How are Powers chosen for a race? | Up to 4 owned Powers picked in the Lobby, frozen as a Loadout_Snapshot at Countdown, bound to Alt+1 to Alt+4 in order. An empty Loadout is auto-filled with up to 4 owned Powers in roster order. An activation outside the snapshot is rejected with NOT_IN_LOADOUT (Req 45.6 to 45.12). | User decision C. Auto-fill and the NOT_IN_LOADOUT check are engineering decisions so that the UI cannot be bypassed and a new Player is not powerless. | **Decided** |
| 99 | Self Powers | Who is the Target, and what if Exorcism has nothing to cleanse? | The Caster. No target selection. Exorcism with no active Curse is rejected with NO_ACTIVE_CURSE and no charge is deducted (Req 45.13, 45.14, 45.22). | Avoids a wasted charge. NO_ACTIVE_CURSE is an engineering decision. | **Decided** |
| 100 | Iron Will | What does the Ward block, and what does the Caster lose? | The first Offensive_Power dequeued after the Ward starts. The Caster's charge is consumed, the cooldown starts, both clients are notified, the Ward ends. Existing Curses and Self_Powers are unaffected. Exorcism never removes a Ward (Req 45.23, 45.26, 45.34). | User decision with engineering detail. | **Decided** |
| 101 | Sudden Shift | How do uppercase positions behave over time? | Selected once at activation from the 60 positions after the caret, 1 in 3 lowercase letters, from the Match_Seed. Positions already typed stay as they were judged, positions not yet typed revert at expiry, and a Backspace drops a kept position. Shifted_Positions go only to the Target (Req 45.17, 45.29, 45.30, 45.37). | Typed progress is never rewritten by expiry. | **Decided** |
| 102 | Blood Tax | What exactly is removed? | On a Typo, everything back to the start of the word two words before the cursor, space-delimited, never below 0, earlier text included. Counted_Keystrokes and Peak_Progress are kept. The ack carries the removed count (Req 45.20, 45.35, 45.46). | User decision: the punisher may remove earlier text. | **Decided** |
| 103 | Adrenaline Rush | What is corrected? | A wrong printable press that is a case mismatch of the Expected_Character or QWERTY_Adjacent to it. It is recorded as the Expected_Character and counts as correct, so it is not a Typo for Blood Tax. Other mistakes are unchanged (Req 45.21, 45.28, 45.36). | User decision with a defined adjacency geometry. | **Decided** |
| 104 | Backspace Ban | What does a banned Backspace do? | It is accepted as a full NO_OP: sequence consumed, buffer, Armed_Character and counters unchanged. This overrides Req 11.8, 19.7 and 22.11 while the ban is active (Req 45.19, 45.27). | User decision with engineering detail. | **Decided** |
| 105 | Migration 0007 and purchase history | What happens to old purchase rows and owned charges? | Charges convert one for one (FLIP to MIRROR, FOG to SHADOW), merged and capped at 99. Purchase history rows are kept unchanged and the purchases CHECK keeps the two legacy names. The migration runs in the runner transaction, is idempotent, and is applied only after the user is told and the affected rows are backed up (Req 45.42 to 45.45). | History stays a true record. | **Decided** |
| 106 | Original visual language | What replaces the photographs? | Original_Art SVG: emblem, wordmark, illustrated rooms, doors and figures, a typewriter-ribbon strip around the Passage_Area, an ink-bleed text reveal and original copy. Palette, fonts, 2D-only and accessibility rules stay (Req 46). | User decision D. | **Decided** |
| 107 | Copy blocklist | How is "no echoed phrases" tested? | A blocklist file lists the Req 44 headings and any phrase the Product_Team names; a test fails when the copy module contains one. The Product_Team confirms which phrases echo reference sites (Req 46.9). | The reference sites are not in the repository. | **Decided** |
