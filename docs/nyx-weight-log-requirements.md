# Log a weight from the plus, see it on Record. Requirements

**Version:** 1.0 | **Last Updated:** 2026-12-23
**Project:** Linear, *Weight: log it from the plus, see it on Record* (alias *Weight*), rows 01 and 02. §3 and §4 are built in *Record: Patterns and History on one page*, rows 04c and 12b. Discovery: [CUL-3348](https://linear.app/projectnyx/issue/CUL-3348).
**Design authority:** `docs/culprit-weight-mockups.html`, round 1, viewed at https://claude.ai/artifact/KHz6t2yMLo5DtwF2mcRm8s. Every frame marked *our pick* is the ruling. The repo file wins on divergence.
**Read with:** `docs/nyx-record-requirements.md` v1.1 (Record's own Weight rules live there), `docs/nyx-weight-lane-requirements.md` (sources, and when a drop warns).

---

## 0. Decision record

### 0.1 PM rulings, 2026-12-23

| # | Ruling | The PM's words |
|---|---|---|
| **LW-1** | **Weight is its own row in the plus menu,** between *More events* and *Stool*. | "Love it. Let's leave it where you initially put it" |
| **LW-2** | **A short sheet opens,** with an empty field and the last weight as a hint. | "Love the short sheet approach. Let's go w/ your recommendation." |
| **LW-3** | **Weight is always in Record's icon row,** even before the first weigh in. | "I think we always show it" |
| **LW-4** | **The profile's weight card goes and nothing replaces it,** on the day Record opens for that account. | "let's go w/ your recommendation" |

### 0.2 What these unseat

| Earlier | What changes |
|---|---|
| Profile round P2 (2026-10-23, CUL-1989): weight is said once, in the profile's card | LW-4. It is said once, on Record. P9 stands: the note in *Edit profile* that its number isn't a weigh in. |
| Record spec v1.0 §2.1: an icon appears only once it has an entry | LW-3, for Weight only. |
| Weight lane spec §4.3: PR-37 (CUL-1414) replaces the filled in number with a hint | It ships here, in PR-01. The rest of PR-37 is unchanged. |
| CUL-288 (closed 2026-10-23 as won't do): Weight in the plus menu | LW-1. |

### 0.3 Team calls (the PM can reverse any)

| # | Call | Lens, and the option not taken |
|---|---|---|
| **LT-1** | Weight stays inside *More events* too, as Vomit and Stool do. | Designer. Not taken: moving it out. |
| **LT-2** | After a save the owner stays where they were. | Designer. Not taken: jumping to Record. |
| **LT-3** | Record's own entries are the list of past weights. `/weight-history` goes with the card. | Designer. Not taken: keeping the screen. |
| **LT-4** | Each weigh in says how far it is from the one before, in pounds. No percent, arrow, colour or verdict. | Data Scientist. Not taken: a change since the first. |
| **LT-5** | A number far from the last one gets a line asking for a check. It never blocks the save. | QA. Not taken: a confirm step. |
| **LT-6** | *At the vet* sets the time and nothing else, and shows only for a visit booked in the app that day. | Data Scientist. A visit logged afterwards has a date and no time. Whose scale it was stays with CUL-2786 and the weight lane's §4.2. |
| **LT-7** | A weight typed at setup shows until the first weigh in, and is never a dot. | Dr. Chen. Not taken: plotting it. |
| **LT-8** | The weight warning is untouched: when it shows, and what it says. | Dr. Chen. |
| **LT-9** | The unit reads *lb* everywhere this work touches. The old card keeps *lbs* until it goes. | Designer. |
| **LT-10** | No new switch. The menu row and the sheet ship to everyone; Record's half sits behind `record`. | Engineering. A revert undoes either. Not taken: a flag for a menu row. |
| **LT-11** | The full screen weight step stays for one caller, the widget's log chip, which needs a route. It shares the sheet's field, hint and save. | Engineering. Not taken: deleting it and breaking that chip. |

---

## 1. The menu (PR-01)

- **Order, top to bottom:** *Logging for* (two or more pets), *More events*, **Weight**, *Stool*, *Vomit*, *Log food*, then up to three recent foods. Nothing below Weight moves.
- **The row** is one pill: the scale glyph (the event's own, `EventIcon` `weight_check`) and *Weight*. It takes part in the slide: letting go on it opens the log and never writes.
- **When it doesn't fit,** the oldest food goes first, as today (`lib/fanBudget.ts`). The planner's own answers with the extra row:

| Phone and text | One pet | Two pets |
|---|---|---|
| 393 by 852, default | 3 foods | 3 foods |
| 375 by 667, default | 3 | 2 (was 3) |
| 320 by 568, default | 2 (was 3) | 1 (was 2) |
| 393 by 852, largest text | scrolls, no foods (as today) | scrolls, no foods (as today) |

- `MAX_SLOTS` in `components/log/FAB.tsx` counts animation values. It rises to 9.
- **Until PR-02 ships** the row opens today's full screen, already changed: **the field is empty** and the hint sits under it (§2.2).

## 2. The sheet (PR-02)

### 2.1 What it holds

1. **Header:** the scale, *Nyx's weight*, close.
2. **The number,** empty, large, with *lb*. The number pad is up on open.
3. **The hint** (§2.2).
4. **When:** *Now, 9:41 PM* and *Change*. Change swaps the pad for the wheel, in the sheet and never as a second modal (C-14). It can't be later than now.
5. **Now / At the vet, 10:30 AM,** two chips, only when a visit was booked in the app for today (`vet_appointments.scheduled_at`). It sets the time and records nothing else (LT-6).
6. **Save bar,** above the pad: *8.0 lb · today, 9:41 PM* and **Log it**. With no number it reads *Type the number* and is off, and says so to VoiceOver (C-7).

No note box. A note is added on the entry afterwards.

### 2.2 The hint

| The pet has | The line |
|---|---|
| A weigh in | *Last: 8.1 lb on Nov 14* |
| Only a weight typed at setup | *From Nyx's profile: 8.1 lb* |
| Neither | *Nyx's first weigh-in* |
| A number typed that is over one and a half times the last weigh in, or under two thirds of it | *That's a long way from 8.1 lb on Nov 14. Check the number, or log it if it's right.* |

The last line waits for a low number's decimal, or for a second's pause, so typing the *8* of *80.5* never sets it off. It is announced once (C-44), wears no red, and never stops the save.

While the last weight is being read, or if it can't be, the line is blank. It never says *first weigh-in* on a read that hasn't answered.

### 2.3 Saving

- **One save** for the sheet and the full screen, moved out of `app/log.tsx`: `insertWeightCheck`, the store row, and the profile weight pointed at the newest reading by date. A weight dated back never replaces a newer one.
- **The source is written as it is today** (`home_scale`, basis `entry`). The sheet asks nothing about the scale.
- **Changing pet** mid log keeps the shipped rule: the pet on screen at the tap is the one written.
- **Saved:** the bar's button becomes the check, and the line under it says *Saved to Nyx's record*, with **Undo** and a door to the entry. The sheet closes by itself. Undo is the app's one reversal (C-20) and restores the profile weight the save replaced.
- **The door** is a registered row in `lib/historyDoors.ts`. With `record` off it reads *See it in History* and opens History on weights; with it on, *See it on Record* and opens the Weight view.
- **A failed save** keeps the sheet, the number and the time, and says *Couldn't save that*.
- **Offline** it saves to the phone, like every log.
- **Closing with a number typed** asks before it is lost, through the sheet's shipped discard guard.

### 2.4 Every door

The plus, *More events*, the profile card and the Patterns card all open the sheet. The widget's chip is the one caller of the full screen (LT-11).

## 3. Record's Weight view (Record's PR-04c)

The rules are in Record's spec, v1.1: §2.1 (always an icon), §2.2 (the drawing), §2.4 (one weigh in), §3 (the rows) and §7 (none, or a setup weight). PR-04c builds the parts Record's other rows don't: the states, *Log a weight*, and the difference on each row.

*Log a weight* on the empty view is the one way to start a log outside the plus. Once there is a weigh in, it isn't there.

## 4. The profile (Record's PR-12b)

- With `record` on for the account: no weight card, no line in its place. *Conditions* moves up. With it off: exactly as today.
- *Edit profile* keeps its weight field and the P9 note, word for word.
- **Doors that pointed at the card:** the weight tile on the vet visit page opens Record's Weight view. `app/rundown.tsx` is the only code that still aims at the card, through `profileFocusHref({ focus: 'weight' })`.
- The card, `/weight-history` and the `weight` focus are deleted when Record opens for everyone, in Record's PR-13, with the old History and Patterns.

## 5. What never appears

No screen here says *stable*, *healthy*, *on track*, *good* or *better*. No colour or haptic depends on the number. A drop is said as two numbers and their dates, and the warning about it belongs to the Signal.

---

## 6. Run order

Two projects, one direction: Weight waits on nothing, and Record's Weight view waits on the sheet.

| Project | PR | What | Waits for |
|---|---|---|---|
| Weight | **01** | The menu row, and the empty field with its hint on today's screen | nothing |
| Weight | **02** | The sheet, one save, every door | PR-01 |
| Record | **04c** | The Weight view: none, setup, one, the differences | Record's PR-04 (the page), and Weight's PR-02 |
| Record | **12b** | The card leaves the profile where Record is on | Record's PR-04c and PR-12 (the doors) |

PR-12b merges before Record opens for everyone (Record's PR-13).

## 7. Acceptance criteria

**The menu**
1. The rows read in the order in §1, for one pet and for two, and nothing below Weight has moved (component).
2. `planFan` gives the table in §1, and no plan ever drops a door or the pet's name (pure).
3. A slide that lets go on Weight opens the log and writes nothing (component).
4. The field opens empty for a pet with weigh ins, with a setup weight, and with neither, each with its own hint, and a last weight that can't be read never says *first weigh-in*. A save with nothing typed can't happen (component).

**The sheet**
5. It opens over the page the owner was on, from all four doors, and closes back to it (component).
6. *At the vet* shows only for a visit booked for today with a time, and the saved time equals the booking's (component, in two time zones).
7. A weight dated back lands on its day and leaves the profile weight at the newest reading (unit).
8. The far off line shows at 81 and at 0.8 against 8.1, not at the *8* on the way to 80.5, and Log it stays on (unit).
9. Undo removes the reading and restores the profile weight it replaced, from the sheet and from the full screen (unit).
10. A double tap on Log it writes one reading (component).
11. At 320pt and at the largest text the number, the date and Log it are all reachable, and every target is at least 44pt (component, then device).

**Record**
12. With no weigh ins the view shows its words and *Log a weight*; with a setup weight it shows that number, says it isn't a weigh in, and draws no dot; with one weigh in, one dot and no line (component).
13. Each row's difference equals this reading minus the one before it by date, to 0.1 lb, and is absent on the first (pure).
14. A setup weight is never a dot, a row or part of a difference (pure).

**The profile**
15. With `record` off the profile equals today's (differential, with a floor that proves it can fail). With it on, no weight is shown and the vet visit tile opens the Weight view (component).

**Everywhere**
16. No string in §5 appears, and no style reads the size or direction of a change (copy guard, component).

## 8. Out of scope

The Care tab and vet visits; Noticed (CUL-3347); the rest of the profile; whether clinic and home weights count differently (CUL-2786); the weight lane's card, sources and thresholds (CUL-1414); kilograms for owners.

## 9. Version history

- **1.0** (2026-12-23): first cut, from round 1 and the PM's four picks.
