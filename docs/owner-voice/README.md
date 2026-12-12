# Owner voice: per review codes

Data behind [`docs/owner-voice.md`](../owner-voice.md). One file per read. **No review text and no reviewer name is in these files**; a review is identified by its app, date, stars and the first ten characters of the SHA-1 of its title, a newline and its body, so a later session that fetches the same public feed can match it.

## `read-1-codes.csv`

Read 1, 2026-12-12, 2,034 rows: every review read, coded or not.

| Column | Meaning |
|---|---|
| `group` | A owner trackers, B human diaries, C clinic, shop, device and brand (voice file §1.2) |
| `app_id`, `app` | The App Store id and the watchlist name |
| `date`, `stars` | As the feed gives them |
| `text_sha1_10` | The match key described above |
| `codes` | The first coder's codes, `kind:theme` separated by semicolons. Kinds: `C` complaint, `P` praise, `W` want. Empty means no content or off-topic |
| `situations` | Stated owner situations: the protocol's segment ids, plus `FOS` foster or rescue carer, `SIT` paid sitter, `ILL` acute illness or surgery recovery, `VD` a vet told them to track, `INC` mid-incident with the vet shut, `PK` picky dog |
| `species` | `d` dog, `c` cat, `o` another animal, when stated |
| `used_before` | What they used before, when stated |
| `in_check_sample` | 1 if the review was in the seeded 10% sample of group A (voice file §2.3) |
| `second_coder_codes` | The second coder's codes for a sampled review. Its theme `other` and its use of `slow` for praise are explained in §2.3 |

## Code key

A code maps to the row of the same kind in the voice file §3. Codes heard from one reviewer are in §3.4.

| Code | Kind | Row |
|---|---|---|
| `C:a11y` | complaint | Hard to read |
| `C:account` | complaint | Getting in |
| `C:ads` | complaint | Adverts and selling |
| `C:ai` | complaint | AI they did not ask for, or that is wrong |
| `C:appt` | complaint | Booking |
| `C:askvet` | complaint | The online vet's answer |
| `C:bugs` | complaint | Things that do not work |
| `C:bugs/update` | complaint | Broken by an update |
| `C:carers` | complaint | One login per household |
| `C:charts` | complaint | Charts |
| `C:continuity` | complaint | The clinic forgets |
| `C:custom` | complaint | Fixed lists |
| `C:deceased` | complaint | A pet that died |
| `C:detect` | complaint | The device gets the event wrong |
| `C:dietfix` | complaint | A food that made the dog ill (heard once) |
| `C:edit` | complaint | Cannot fix a wrong entry |
| `C:effort` | complaint | Effort to use |
| `C:export` | complaint | Getting the record out |
| `C:feedamount` | complaint | How much to feed (heard once) |
| `C:followup` | complaint | After the online visit |
| `C:food` | complaint | Food tracking by a device |
| `C:foodrec` | complaint | Food recommendations that ignore an allergy |
| `C:held` | complaint | Their own data put behind a new paywall |
| `C:lost` | complaint | Lost data |
| `C:meds` | complaint | Medication through a device |
| `C:meds/time` | complaint | When the dose was really given |
| `C:multipet` | complaint | More than one pet |
| `C:nag` | complaint | Nagging |
| `C:offline` | complaint | Needs the maker's servers |
| `C:price` | complaint | Price and paywall |
| `C:price/multipet` | complaint | Paying for each pet |
| `C:price/peruser` | complaint | Paying for each user (heard once) |
| `C:privacy` | complaint | Privacy |
| `C:records` | complaint | The clinic's record in the app |
| `C:refill` | complaint | Refills |
| `C:remind` | complaint | Reminders that misfire |
| `C:screen` | complaint | A photo screening (heard once) |
| `C:sitter` | complaint | Sitters (heard once) |
| `C:slow` | complaint | Slow answers |
| `C:species` | complaint | Built for a different animal |
| `C:support` | complaint | The maker's support |
| `C:sync` | complaint | Sync (heard once) |
| `C:vet` | complaint | Taking the record to the vet (heard once) |
| `C:vetcost` | complaint | The cost of the vet |
| `C:vetmsg` | complaint | Messaging the clinic |
| `C:weight` | complaint | Weight (heard once) |
| `C:weight/units` | complaint | Weight units (heard once) |
| `P:a11y` | praise | Usable by a blind owner (heard once) |
| `P:activity` | praise | Activity from a collar |
| `P:ads` | praise | No adverts |
| `P:ai` | praise | An AI that answers |
| `P:appt` | praise | Booking |
| `P:askvet` | praise | An answer from a vet |
| `P:carers` | praise | More than one carer |
| `P:charts` | praise | Charts |
| `P:chronic` | praise | A long illness, day by day |
| `P:custom` | praise | Their own categories |
| `P:deceased` | praise | A pet that died (heard once) |
| `P:detect` | praise | The device noticed first |
| `P:dietfix` | praise | A food change that helped |
| `P:effort` | praise | Quick to log |
| `P:export` | praise | Getting the record out |
| `P:feedamount` | praise | How much to feed |
| `P:followup` | praise | Someone checked back |
| `P:food` | praise | Food and intake |
| `P:food/prefs` | praise | What the pet likes |
| `P:foodrec` | praise | Food recommendation |
| `P:foodscan` | praise | Scanning a food label |
| `P:meds` | praise | Medication |
| `P:memory` | praise | Stands in for memory |
| `P:multipet` | praise | More than one pet |
| `P:notes` | praise | Room for notes |
| `P:oneplace` | praise | Everything in one place |
| `P:photo` | praise | Photos |
| `P:price` | praise | Free, or fair |
| `P:privacy` | praise | Privacy |
| `P:records` | praise | Records in one hand |
| `P:refill` | praise | Refills |
| `P:remind` | praise | Reminders |
| `P:screen` | praise | A photo screening |
| `P:sitter` | praise | Sitters, walkers, boarders |
| `P:species` | praise | Other animals |
| `P:support` | praise | A maker who answers |
| `P:sympt` | praise | Symptoms |
| `P:sync` | praise | Sync |
| `P:trends` | praise | Seeing change over time |
| `P:triage` | praise | Does this need a vet now |
| `P:triggers` | praise | Finding what sets it off |
| `P:unknowns` | praise | Unknown breed, sex or birthday (heard once) |
| `P:vet` | praise | Taking the record to the vet |
| `P:vetcost` | praise | A visit saved |
| `P:vetmsg` | praise | Messaging the clinic |
| `P:vetspeak` | praise | What the vet meant |
| `P:walks` | praise | Walks |
| `P:water` | praise | Water |
| `P:weight` | praise | Weight |
| `W:appt` | want | Appointment detail |
| `W:carers` | want | A second carer |
| `W:charts` | want | Charts |
| `W:custom` | want | Their own categories and fields |
| `W:deceased` | want | A pet that died |
| `W:detect` | want | Catching what happens when nobody is home |
| `W:edit` | want | Fix what the device got wrong |
| `W:effort` | want | Fewer taps |
| `W:export` | want | Export |
| `W:feedamount` | want | How much to feed |
| `W:followup` | want | After the online visit (heard once) |
| `W:food` | want | Food detail |
| `W:food/prefs` | want | What the pet likes (heard once) |
| `W:foodscan` | want | Scanning a food (heard once) |
| `W:meds` | want | Medication (heard once) |
| `W:multipet` | want | More than one pet |
| `W:notes` | want | A note on each event |
| `W:offline` | want | Works offline |
| `W:oneplace` | want | Everything in one place (heard once) |
| `W:photo` | want | Photos on entries |
| `W:predict` | want | Predict the next one |
| `W:price/onetime` | want | A one time price |
| `W:records` | want | A fuller record |
| `W:refill` | want | Refills (heard once) |
| `W:remind` | want | Better reminders |
| `W:sitter` | want | Sitter access |
| `W:species` | want | Other animals |
| `W:sympt` | want | More on health |
| `W:sync` | want | Widget, watch, calendar |
| `W:training` | want | Training (heard once) |
| `W:trends` | want | Trend and history |
| `W:triggers` | want | Finding what sets it off (heard once) |
| `W:unknowns` | want | Unknown breed, sex or birthday (heard once) |
| `W:vet` | want | The vet's details (heard once) |
| `W:water` | want | Water |
| `W:weight` | want | Weight |
| `W:weight/units` | want | Grams and ounces |
