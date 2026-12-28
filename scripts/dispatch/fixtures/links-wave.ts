// Links as it was built, December 16 to 18 (CUL-3386): the real page (links.2026-12-18.page.md), when
// each core row started and merged, and every find filed while the core was being built, with its
// own title, plain English lines, tags, labels, priority and `blocks` as Linear holds them.
//
// WHAT IS NOT FROM THE BOARD, and why. December's fixes ran during the core, so every find here is
// taken as still open, but for the five that held a core row: that row could not start without them,
// so each is taken as fixed when its row starts. Which finds pass "would an ordinary owner run into this" is the answer of
// § 11.2's two readers (docs/dispatch-retro-2026-12.md): the five it names. The code never decides
// that: a grooming run or the day's readers do, and the replay hands it in as they would.

export const CORE: { row: string; issue: string; started: string; merged: string; pr: number }[] = [
  { row: '12', issue: 'CUL-3220', started: '2026-12-16T14:56:36.193Z', merged: '2026-12-16T16:19:42.654Z', pr: 9001 },
  { row: '01', issue: 'CUL-3179', started: '2026-12-16T14:56:35.035Z', merged: '2026-12-16T19:56:11.154Z', pr: 9002 },
  { row: '07', issue: 'CUL-3188', started: '2026-12-16T17:07:02.676Z', merged: '2026-12-16T20:21:27.570Z', pr: 9003 },
  { row: '03a', issue: 'CUL-3181', started: '2026-12-16T14:43:40.903Z', merged: '2026-12-16T15:47:05.854Z', pr: 9004 },
  { row: '02', issue: 'CUL-3180', started: '2026-12-16T20:06:21.958Z', merged: '2026-12-16T22:35:05.707Z', pr: 9005 },
  { row: '03b', issue: 'CUL-3221', started: '2026-12-16T16:10:53.879Z', merged: '2026-12-16T17:26:08.080Z', pr: 9006 },
  { row: '04', issue: 'CUL-3182', started: '2026-12-16T22:39:04.213Z', merged: '2026-12-17T01:09:19.834Z', pr: 9007 },
  { row: '13', issue: 'CUL-3222', started: '2026-12-16T22:39:05.117Z', merged: '2026-12-17T02:07:36.901Z', pr: 9008 },
  { row: '14', issue: 'CUL-3223', started: '2026-12-17T02:08:36.193Z', merged: '2026-12-17T09:33:49.003Z', pr: 9009 },
  { row: '08', issue: 'CUL-3189', started: '2026-12-16T20:29:52.081Z', merged: '2026-12-17T00:02:40.691Z', pr: 9010 },
  { row: '09', issue: 'CUL-3190', started: '2026-12-16T22:39:06.015Z', merged: '2026-12-17T00:15:10.851Z', pr: 9011 },
  { row: '10', issue: 'CUL-3191', started: '2026-12-17T00:03:43.148Z', merged: '2026-12-17T01:28:36.166Z', pr: 9012 },
  { row: '15', issue: 'CUL-3224', started: '2026-12-17T01:10:04.660Z', merged: '2026-12-17T11:49:32.457Z', pr: 9013 },
  { row: '11', issue: 'CUL-3195', started: '2026-12-17T14:14:08.908Z', merged: '2026-12-18T03:47:44.462Z', pr: 9014 },
];

export const SHIP: Record<string, string> = { '06': 'CUL-3184', '06b': 'CUL-3225', '06c': 'CUL-3226', '05': 'CUL-3183' };

export type Find = { id: string; title: string; createdAt: string; labels: string[]; priority: number; blocks: string[]; description: string };
export const FINDS: Find[] = [
  {
    id: 'CUL-3215', createdAt: '2026-12-16T00:39:27.985Z', priority: 4, labels: [], blocks: [],
    title: "♿ Class · Undo toasts under VoiceOver and Switch Control: one 5 second dwell, no pause, no focus move",
    description: "TL;DR — plain English: Every Undo in the app lives in a toast that disappears after 5 seconds. An owner using VoiceOver or Switch Control often cannot reach Undo in that time, because the announcement itself takes a few seconds and focus never moves to the button. It is low today because the shipped Undos (an archived food, for one) can be put right another way. Done when the toast gives assistive-technology users a fair chance at Undo.",
  },
  {
    id: 'CUL-3216', createdAt: '2026-12-16T00:39:29.803Z', priority: 4, labels: [], blocks: [],
    title: "🧭 The sync guard for children of a log skips event_id by name, so a new child table can ship unregistered",
    description: "TL;DR — plain English: A test is meant to catch any new table that hangs off a log but was not registered with the sync queue, since such rows can get stuck on their first upload. The test skips the one column name that marks a child of a log, so it would not catch the next one. Nothing is broken today: the five existing children were registered by hand. Done when the test covers that column with a short list of named exceptions.",
  },
  {
    id: 'CUL-3231', createdAt: '2026-12-16T15:33:57.489Z', priority: 2, labels: ["Gate: privacy"], blocks: ["CUL-3225"],
    title: "📼 Class · A phone clip's only copy can go without the owner being told, or stay after they removed it",
    description: "TL;DR — plain English: A video chosen from Photos lives only on that phone. Several everyday moments would delete it without warning: an automatic sign-out, a sign-out confirm that says \"you can sign back in anytime\", or an iPhone backup that may or may not hold it. And when an owner removes one, copies can be left behind on the phone. None of this is built yet. It has to be settled before the clip plumbing (PR-13) is built. The PM rules two questions: what happens to clips on a sign-out the owner never chose (C2), and whether clips ride the iPhone backup (C3).\nDirection: QUIET",
  },
  {
    id: 'CUL-3232', createdAt: '2026-12-16T15:34:10.928Z', priority: 2, labels: [], blocks: ["CUL-3223"],
    title: "📱 \"On your other iPhone\" can't be proven: a phone clip's marker names no holder, so a wiped clip still claims one",
    description: "TL;DR — plain English: When a video lives on one phone, the owner's other phone shows a card saying \"On your other iPhone\". The stored data cannot tell \"another phone has it\" from \"nobody has it any more\". So a one-phone owner who signs out and back in would be told a second iPhone holds clips that are gone, and might say so in the exam room. Done means the card only says what the data can prove. The PM decides whether each install gets an anonymous id (C1, a schema change). It is cheapest now, before PR-01's migration is applied.\nDirection: neither",
  },
  {
    id: 'CUL-3233', createdAt: '2026-12-16T15:34:28.676Z', priority: 4, labels: [], blocks: [],
    title: "📤 Share a phone clip from its card, so a vet on the phone can see it",
    description: "TL;DR — plain English: When a record says *worth a call*, the owner is phoning the vet, but a clip kept on the phone cannot reach them during the call. A *Share video…* item in the clip's menu would hand it to the system share sheet (Messages, Mail), with nothing passing through Culprit's server. Done means the clip can be sent from its card in two taps.\nDirection: LOUD",
  },
  {
    id: 'CUL-3234', createdAt: '2026-12-16T15:34:30.050Z', priority: 4, labels: [], blocks: [],
    title: "🗂️ A Settings line that lists the videos kept on this iPhone and the space they use",
    description: "TL;DR — plain English: Nothing shows an owner which videos Culprit holds on their phone or how much space they take, so the low-space state has no place to send them. A line in Settings, *Videos on this iPhone: N · size*, opening a list grouped by pet, would answer both. Done means an owner can find and free that space without hunting log by log.\nDirection: neither",
  },
  {
    id: 'CUL-3235', createdAt: '2026-12-16T15:34:31.705Z', priority: 4, labels: [], blocks: [],
    title: "🎨 Mock theme: no tokens for icon sizes, a dim filter or the largest-text multiplier, so build-ready rounds type them",
    description: "TL;DR — plain English: The build-ready mock contract says every size inside a drawn phone comes from the app's tokens. But the tokens have nothing for icon sizes, the dimming behind a sheet, or the largest-text multiplier, so every build-ready round types those values by hand. Done means the theme file the mocks read carries them, or the contract names them as allowed exceptions.\nDirection: neither",
  },
  {
    id: 'CUL-3236', createdAt: '2026-12-16T16:27:31.658Z', priority: 2, labels: ["Gate: privacy"], blocks: ["CUL-3182","CUL-3225"],
    title: "🧹 A link read can leave the last account's link on the phone after sign-out",
    description: "TL;DR — plain English: When the phone reads a pasted link's preview, two things could keep a trace of that link on the phone after the owner signs out: the phone's own web cache, and a thumbnail that finishes downloading just after sign-out. A link can be the key to a private video, so neither may survive. The reader now asks the web cache to keep nothing; whether iPhone honours that is checked on a real phone, and the late thumbnail needs the screen that calls the reader (PR-04) to drop a read that outlived its session.\nDirection: QUIET\n\nGate: privacy",
  },
  {
    id: 'CUL-3237', createdAt: '2026-12-16T16:27:33.293Z', priority: 4, labels: [], blocks: [],
    title: "🏠 The link reader can be pointed at a home-network device through a public name",
    description: "TL;DR — plain English: The phone refuses to read links that name a home-network address directly, but a public name can be set up to point at one (services like nip.io do this), and a few private-network endings (`.localdomain`, `.corp`) are not on the refused list. The worst case is one cookieless request from the owner's own phone to a device on their network, with nothing sent back to whoever made the link. Done means: the extra endings are refused, and the spec states the name-lookup limit as accepted.\nDirection: neither",
  },
  {
    id: 'CUL-3238', createdAt: '2026-12-16T16:28:07.533Z', priority: 2, labels: ["Live harm"], blocks: ["CUL-3223","CUL-3222"],
    title: "🔐 One install id spans every account on a phone: two people's clips tie to one device",
    description: "TL;DR — plain English: A phone clip's record now says which install of the app holds the video, using a random id (your C1 ruling). The spec makes that id \"once per install\". So if two people sign in one after the other on the same phone, both accounts' clips carry the same id. No other user can see this, but anyone with database access, or a breach, could tell that the two accounts share one phone. That is a fact about people we do not otherwise hold. The fix costs nothing: make the id once per install per account. The PM rules: per install, or per install and account (recommended).\nDirection: neither\nGate: privacy",
  },
  {
    id: 'CUL-3239', createdAt: '2026-12-16T17:22:55.240Z', priority: 2, labels: ["Gate: privacy"], blocks: ["CUL-3225","CUL-3189"],
    title: "🔁 A stale food-link write can bring back a removed link, or put an old page's title on a new address",
    description: "TL;DR — plain English:\n\nA food's link lives on the food's own row (migration 133). Once phones start saving that link (the food screen row), a phone holding an old copy of the food can overwrite a newer one. It could bring back a link the owner removed, or show an old page's title beside a different link. Nothing saves these links yet, so no one can hit this today; it must be settled before the food screen ships.\n\nDirection: QUIET\nGate: privacy\nOrigin: diff",
  },
  {
    id: 'CUL-3240', createdAt: '2026-12-16T21:07:44.321Z', priority: 2, labels: ["Gate: privacy"], blocks: ["CUL-3225"],
    title: "🚪 A food link the owner removes, then leaves without Save, stays on the server",
    description: "TL;DR — plain English:\n\nOn the food screen, removing a food's link is an edit to the food's form, saved by its Save (the PM's pick P2 A). If the owner taps Remove and then backs out of the screen, the link, its address and its page title stay on Culprit's server, and nothing on the way out says so. PR-08 ships a louder line under the removed link (*Link removed. Save to remove it from this food.*) as the stopgap. The PM decides whether leaving an edited food should also ask before dropping the change.\n\nDirection: QUIET\nGate: privacy\nOrigin: diff",
  },
  {
    id: 'CUL-3241', createdAt: '2026-12-16T21:10:57.055Z', priority: 3, labels: ["Gate: privacy"], blocks: ["CUL-3225"],
    title: "🧾 Food screen error logs can carry a food's link address once one is saved",
    description: "TL;DR — plain English:\n\nA food can now hold a web link. Three error paths on the food screen (remove from library, restore, add photo) write the whole database error to the phone's log. If one of them ever trips a database rule, that error can quote the food's whole row, address included. The log stays on the phone, and the trigger is unlikely, but the spec says an address never reaches a log. Done means those three log the error code only, as the food's Save already does.\n\nDirection: neither\nGate: privacy\nOrigin: main",
  },
  {
    id: 'CUL-3242', createdAt: '2026-12-16T22:40:02.764Z', priority: 4, labels: [], blocks: [],
    title: "🖼️ Layout captures fail on every UI PR: the pet switcher and scope menu shots never settle",
    description: "TL;DR — plain English:\n\nThe layout captures check (reported, not gating) has gone red on every pull request that touches a screen since at least Dec 15, because 18 screenshots of the pet switcher and the scope menu never stop moving. It is not tied to what those PRs change. A red check that is always red teaches everyone to ignore it, and the merge gate reads every check on the head. Done means those shots settle again, or the capture waits on them correctly.\n\nDirection: neither",
  },
  {
    id: 'CUL-3243', createdAt: '2026-12-16T23:11:04.604Z', priority: 2, labels: ["Gate: clinical"], blocks: ["CUL-3225"],
    title: "🍞 The record's transient toasts can sit over the call line for a few seconds",
    description: "TL;DR — plain English: When an owner adds a video link to a log, a short message rises at the foot of the screen for five seconds saying where to find it at the vet. If the owner tapped the add button while it sat right at the bottom of the screen, that message can cover the \"I've called / Not yet\" line or the end of the read just above it until it fades. The spec says the message never covers a read, a band or the vet line. Done means the message can never land over them. Nothing ships to owners until this is settled: the feature is behind a flag that is off for everyone.\nDirection: QUIET\n\nGate: clinical",
  },
  {
    id: 'CUL-3244', createdAt: '2026-12-16T23:11:06.364Z', priority: 4, labels: [], blocks: [],
    title: "🗑️ Removing a log does not say its videos and links go with it",
    description: "TL;DR — plain English: The spec says that when an owner removes a log, the confirm names what goes with it: \"…and its 2 videos and links.\" No row on the run order builds that line, so today the confirm names the photo but not the links. The links do go (by design), the owner is just not told. Done means the record's Remove confirm counts them, like it names the photo.\nDirection: neither",
  },
  {
    id: 'CUL-3245', createdAt: '2026-12-16T23:16:05.678Z', priority: 4, labels: [], blocks: [],
    title: "🩺 Links: should the add toast's G9 rule look at the pet, not only at this one log?",
    description: "TL;DR — plain English:\n\nWhen an owner adds a video, the toast says either \"it'll be on Thursday's visit\" or \"find it in History\". The team default G9 keeps the visit sentence off a refused meal or a worth-a-call record, but only for the log the video is on. If a cat refused a meal yesterday and today the owner adds a video to a cough, the toast still names Thursday. This asks whether G9 should also read the pet's recent refusals or calls. Nothing changes until it is pulled in; it widens a clinical default, so it is the PM's ruling when pulled.\n\nDirection: LOUD",
  },
  {
    id: 'CUL-3247', createdAt: '2026-12-17T01:26:12.852Z', priority: 2, labels: ["Live harm"], blocks: ["CUL-3225"],
    title: "🎯 A clip of something not yet logged can be filed on the latest log, so the event is never counted",
    description: "TL;DR — plain English: An owner films the cat vomiting, copies the link and opens Culprit. Home offers the link, and the *Add to which log?* sheet picks the latest log, say this morning's meal. One tap files the vomit clip on the meal. The owner believes the vomit is recorded, but no vomit log exists, so nothing counts it and no warning can come from it. The clip usually comes first and the log second, so this is likely the common path. Ruled 2026-12-17: option (a), a *Log it now* row in the sheet.\nDirection: QUIET\nGate: clinical",
  },
  {
    id: 'CUL-3248', createdAt: '2026-12-17T02:47:57.902Z', priority: 1, labels: [], blocks: ["CUL-3224"],
    title: "🧱 Main is red: the links readers guard does not know PR-13's phone clip plumbing",
    description: "TL;DR — plain English: Since PR-13 (danieljmarkii/project-nyx#1787) landed, the app's main test run fails on one guard. The guard checks that nothing in Culprit reads what a video or link shows. PR-13's new phone clip code talks to the links table to keep and wipe clips, and the guard wasn't told about it. No owner sees anything wrong, but while main is red no other Links PR can merge, PR-15 included. Done is main green again, with the new file registered and the sign-out path explained.\nDirection: neither",
  },
  {
    id: 'CUL-3249', createdAt: '2026-12-17T02:54:06.729Z', priority: 4, labels: [], blocks: [],
    title: "▶️ The Home sheet plays a phone clip in place, as the visit block now does",
    description: "TL;DR — plain English: The spec says a phone clip plays right where the app shows it. The record and the visit page now do that. The Home sheet (*Add to which log?*, being built in another session) shows clips too, but its files belonged to that session, so this row left it alone. Done means a tap on a clip this phone holds in that sheet plays it in place, like everywhere else.\nDirection: neither",
  },
  {
    id: 'CUL-3250', createdAt: '2026-12-17T12:11:33.512Z', priority: 2, labels: ["Live harm"], blocks: ["CUL-3225"],
    title: "🎯 A symptom logged earlier today hands the latest pick back to the sheet, so a new episode's clip can still land on a meal",
    description: "TL;DR — plain English: The ruling for *Log it now* keeps the old \"latest log is picked\" default whenever a symptom was already logged today. Two reviews broke that: Sam logs a cough at 8, breakfast at 9, and films the cat vomiting at 10. The sheet picks breakfast, one tap files the vomit clip on the meal, and no vomit log exists to count it. Until you rule, the build ships the louder version: *Log it now* is pre-picked every time, and any existing log is one tap away. Rule on which default the sheet keeps.\nDirection: QUIET\nGate: clinical",
  },
  {
    id: 'CUL-3251', createdAt: '2026-12-17T12:11:49.687Z', priority: 4, labels: ["Area: Copy/Voice"], blocks: [],
    title: "💬 The log flow says nothing about the link it is carrying after Log it now",
    description: "TL;DR — plain English: After *Log it now*, the owner lands on the ordinary log screen. Nothing there says the copied link will go on this log, so an owner may wonder where the video went or try to attach it again as a photo. They only learn it landed from a toast a few seconds after leaving. One quiet line on the log screen while a link is held would fix it.\nDirection: neither",
  },
  {
    id: 'CUL-3252', createdAt: '2026-12-17T12:11:51.122Z', priority: 4, labels: [], blocks: [],
    title: "⏱️ Log it now's link write is awaited before the log flow leaves, so a stalled write would hold the completion card",
    description: "TL;DR — plain English: After *Log it now*, the app writes the link onto the new log before it closes the log screen. That keeps a photographed vomit's record showing the link when it opens. The catch: if the phone's local database ever stalled on that write, the completion card, and a call-today line on it, would show late.\nDirection: QUIET\nTrigger: rare (storage failure)\nOrigin: diff",
  },
  {
    id: 'CUL-3253', createdAt: '2026-12-17T14:43:14.728Z', priority: 4, labels: [], blocks: [],
    title: "🧹 A share landing just as sign-out wipes can leave its address in the App Group",
    description: "TL;DR — plain English:\n\nIf an owner shares a link to Culprit in the same instant the app is signing out, the share can land after the sign-out has cleaned up. The link then waits on the phone, unread, until the next sign-in clears it. No other account can ever see or use it, because the app refuses a share made under someone else's sign-in. Done means the app also clears such leftovers whenever it next opens.\n\nDirection: neither\nTrigger: rare (timing)\nOrigin: diff",
  },
  {
    id: 'CUL-3254', createdAt: '2026-12-17T14:43:16.595Z', priority: 4, labels: [], blocks: [],
    title: "🧹 A failed share-folder wipe lets the share extension accept a link while signed out",
    description: "TL;DR — plain English:\n\nIf the phone fails to delete Culprit's share folder at sign-out, the share extension still finds the old token. It then takes a link while nobody is signed in, instead of saying \"Open Culprit first\". The app refuses it when it opens (signed out, nothing saved), so no data reaches anyone, but the extension's promise to say so up front breaks. Done means the extension also refuses when the app's own record of the token is gone.\n\nDirection: neither\nTrigger: rare (storage)\nOrigin: diff",
  },
  {
    id: 'CUL-3255', createdAt: '2026-12-17T16:40:04.949Z', priority: 4, labels: [], blocks: [],
    title: "🏠 The link reader still reads a few home-router endings (.private, .gateway, .router)",
    description: "TL;DR — plain English: The phone's link reader now refuses the common private-network endings, but a few that home routers use (`.private`, `.gateway`, `.router`) are still read. The worst case is the owner's own phone opening a secure connection to a device on their own network, with nothing sent back to whoever made the link. Done means those three endings are refused too, with tests.\nDirection: neither",
  },
  {
    id: 'CUL-3256', createdAt: '2026-12-17T16:41:32.686Z', priority: 4, labels: [], blocks: [],
    title: "↩️ Class · The just-logged Undo does not name a link that landed on the log",
    description: "TL;DR — plain English: When an owner removes a saved log, the confirm now says its videos and links go with it (CUL-3244). The Undo offered right after logging does not count them. Today a link can land on a brand-new log during that moment (Log it now), so an Undo there removes the link without a word. The link is recreatable (it is still in the host and usually on the clipboard), so nothing is lost for good. Done means the just-logged Undo names a link the same way, or we confirm none can be there.\nDirection: neither",
  },
  {
    id: 'CUL-3257', createdAt: '2026-12-17T16:47:47.919Z', priority: 4, labels: [], blocks: [],
    title: "💬 A Log it now link line that settles late can say the wrong thing, or nothing",
    description: "TL;DR — plain English: *Log it now* now leaves the log screen even if saving the link is slow, and the link finishes saving in the background. When that background save is very late, the little line at the bottom that reports it can be wrong: it can say \"Added\" about a log the owner already undid, it can replace an unrelated message, or, if the save never finishes, say nothing at all. None of this touches a health warning. Done means the late line is either true or silent-and-replaced-by-the-not-added line.\nDirection: neither",
  },
  {
    id: 'CUL-3258', createdAt: '2026-12-17T16:47:54.367Z', priority: 4, labels: [], blocks: [],
    title: "🔒 Adding a link checks the log is live, then inserts separately, so an Undo between them could leave a link on a removed log",
    description: "TL;DR — plain English: When the app adds a link to a log, it first checks the log still exists, then saves the link in a second step. In theory an Undo landing exactly between the two steps could leave a link on a log that was removed. It is very likely impossible in practice, because the phone's database runs these steps in order and Undo tidies up links it finds. Done means the check and the save happen in one statement, so the question goes away.\nDirection: neither\nTrigger: rare (timing)\nOrigin: diff",
  },
  {
    id: 'CUL-3260', createdAt: '2026-12-17T19:34:56.241Z', priority: 3, labels: ["Gate: privacy"], blocks: ["CUL-3225"],
    title: "🔒 Class · Two more writers check the log is live, then insert separately, so a removed log can get an item back",
    description: "TL;DR — plain English: Two places that put an item on a log (bringing a removed link back with Undo, and saving a chosen video) first check the log still exists and only later save the item. If the log is removed in that gap, the item lands on a removed log, and a link's address can sit on the server until the phone tidies it up on its next sync. Adding a pasted link had the same gap and is now fixed by doing both in one step; done means these two do the same.\nDirection: neither\nGate: privacy",
  },
  {
    id: 'CUL-3261', createdAt: '2026-12-17T21:21:47.988Z', priority: 4, labels: [], blocks: [],
    title: "🃏 Class · A bottom message already up can sit over a completion card raised under it",
    description: "TL;DR — plain English: The short message that rises at the foot of the screen (an Undo, a \"Link copied\", a failure note) sits in the same spot as the card that confirms a new log, and draws on top of it. If an owner logs something while such a message is still up, the new card, which can carry a \"worth a call\" line, appears under the message until the message fades. The *Log it now* link line no longer does this (it steps aside and comes back after the card); every other bottom message still can. Done means no bottom message covers a completion card.\nDirection: QUIET\nTrigger: rare (timing)",
  },
];
