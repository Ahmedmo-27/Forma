# WhatsApp (Baileys) risk reduction plan

Written 2026-12-21. Status: **proposed, nothing built yet.**
Based on reading the code, the published Baileys advisories, WhatsApp's terms, and summaries of
Egypt's data protection law (Law 151 of 2020). It is not legal advice. Items marked **[Lawyer]**
need an Egyptian lawyer's answer.

## Goal

1. Nobody outside the gym can take the server down through WhatsApp.
2. Forma holds only the chats it needs, for only as long as it needs them.
3. Nobody gets marketing they did not agree to, and "stop" always works.
4. If WhatsApp bans numbers or complains, gyms keep working and we can switch it off in minutes.
5. Bulk messages end up on the official WhatsApp Business Platform.

**What this plan cannot remove:** while Baileys is in use, it still breaks WhatsApp's terms.
Phases 0 to 4 reduce the harm. Only Phase 5 ends that risk, and only for what moves over.

## Order at a glance

| Phase | What | Who | Blocks |
|---|---|---|---|
| 0 | Immediate steps, no code | Owner | Nothing |
| 1 | Stop crashes and wrongly linked phones | Code | Nothing |
| 2 | Consent, opt-out and sending limits | Code | Decision D1 |
| 3 | Store less, delete on time | Code | Decisions D2, D3 |
| 4 | Legal pages, contracts and licences | Owner, lawyer, code | Lawyer |
| 5 | Move to the official platform | Owner, code | Decision D4 |

Phase 4's lawyer work should start now, alongside Phase 1. The law's grace period has already ended.

---

## Phase 0: Do now, no code

- [ ] Confirm the live server runs commit `2b4299ac` or later (Baileys 7.2.3).
- [ ] Do not deploy `feat/dashboard-idempotency` as it is. It still asks for Baileys `^7.0.1`. Keep 7.2.3 when merging.
- [ ] Pause bulk WhatsApp sends to people with no recorded agreement, until Phase 2 is live.
- [ ] Ask gyms to list staff who left and had linked a phone. Those people should open WhatsApp > Linked devices and remove Forma.
- [ ] Ask gyms to link a gym-owned number, not a personal phone.
- [ ] Back up `TENANT_SECRET_KEY` somewhere safe outside the server. Do not change it before 1.4 is live.
- [ ] Book the lawyer. Questions are in Phase 4.

## Phase 1: Stop the immediate damage

**Built 2026-12-21, not deployed.** Two choices to know about:
- Removing only WhatsApp access, suspending a gym or switching the feature off closes the connection within
  10 minutes but keeps the saved login, so it comes back without a new scan if access returns.
  Locked, suspended, deleted or transferred staff are unlinked at once and must scan again.
- The off switch is `WHATSAPP_DISABLED=true`. It takes effect when the server restarts.

### 1.1 Limit file downloads (highest priority)
**Gap:** any stranger can message a linked number with huge files. Forma downloads them automatically,
fully into memory, on the one server all gyms share.
**Where:** `Backend/src/services/whatsapp/sessionManager.js` (`queuePrefetchMedia`, `downloadRevivedMedia`),
`Backend/src/services/inbox/mediaProxy.js` (cache).
- [x] Automatic download: photos and voice notes only, up to 5 MB.
- [x] Opening a file by hand: up to 32 MB. Above that, show "Open this on your phone".
- [x] Count the real bytes while downloading and stop at the limit. The size stated in the message comes from the sender and can be false.
- [x] Cancel the download when it times out. Today only the waiting stops.
- [x] Limit the cache by total size (64 MB). Today it is limited to 40 files of any size.

**Done when:** a test with a false stated size stops at the limit, and memory stays flat.

### 1.2 Disconnect people who leave
**Gap:** locking, suspending or deleting staff never unlinks their WhatsApp.
**Where:** `lockStaffUser` and `suspendStaffUser` in `userController.js`, `deleteTenantStaff` in
`platformStaffAccessController.js`. Reuse `logoutSession`.
- [x] Unlink on lock, suspend and delete, and when WhatsApp access is taken away. Returning staff scan again.
- [x] A failed unlink must not block the removal. Log it and retry.
- [x] At startup, skip anyone deleted or blocked, and gyms that are not active or have WhatsApp switched off. `restoreConnected` checks none of these today.
- [ ] (script written: `npm run cleanup:whatsapp-logins`, not run anywhere yet) One-time script to list and then unlink sessions that should already be gone. Dry run first; run on production only with the owner's yes.

**Done when:** tests cover all of these paths plus a restart.

### 1.3 Delete WhatsApp data with the gym
**Gap:** `purgeTenant` in `platformSupportController.js` says all data is purged, but keeps WhatsApp logins and chats.
- [x] Unlink every session first, then delete `WhatsAppAuth`, `WhatsAppSession`, `InboxChannel`, `InboxConversation` and `InboxMessage`.
- [x] Fix the wider gap too: the purge covers 12 collections. It also leaves body measurements, payslips, sales, coaching plans and many others, some of them health or pay data.
- [x] Add a test that fails when a new gym-owned model is missing from the purge. 
- [ ] Decide with the lawyer which money records must be kept. Today the purge keeps only Forma's own records: audit log, billing events, invoices, manual payments and security events.

### 1.4 Never wipe logins because of a wrong key
**Gap:** if saved logins cannot be decrypted, `openSocket` treats them as an unfinished scan and deletes them.
- [x] In `authState.js`, tell "no saved login" apart from "cannot decrypt". On the second, stop, log an error and delete nothing.

### 1.5 Emergency off switch
**Gap:** switching the feature off blocks the pages, but open connections keep running.
- [x] One server setting that closes all WhatsApp connections, prevents reconnecting and refuses sends with a clear message. Saved logins are kept.
- [x] The same when a gym's WhatsApp feature is switched off or the gym is suspended.

## Phase 2: Consent, opt-out and ban prevention

### 2.1 One record per phone number, per gym
The same number can be a guest, lead and member, so the choice belongs to the number, not the member record.
- [ ] New `WhatsAppPreference`: gym, normalised phone, status (`unknown`, `agreed`, `stopped`), how and when it was given, who recorded it, last marketing message date.
- [ ] Keep the consent history. The law is reported to require it for 3 years after the last message. **[Lawyer]**
- [ ] Imported contacts start as `unknown`. An import must never overwrite `stopped`.

### 2.2 Ways to agree and to stop
- [ ] Agree: an unticked box when adding a member or guest, in the member app, and on the member profile with a source.
- [ ] Stop: replying "stop", "إيقاف" or "الغاء" on its own, a member app switch, or a staff button.
- [ ] Send one confirmation after a stop, then no more marketing.

### 2.3 Enforce it on the server
| Path | Kind | Rule |
|---|---|---|
| `POST /whatsapp/messages` (bulk and templates) | Marketing | Only `agreed`, see D1 |
| Inbox, starting a new chat | First contact | Never if `stopped`; warn if `unknown` |
| Inbox replies | Answering a person | Allowed |
| Check-in QR, member app login | Service | Allowed, no offers in the text |

- [ ] The bulk window shows how many people will be skipped and why.
- [ ] Every marketing message names the gym, gives a contact, and says how to stop.
- [ ] `wa.me` buttons (leads, tasks, reception) open the staff member's own WhatsApp, so the server cannot block them. Show an "Asked to stop" label beside the button.

### 2.4 Close the sending-limit gap
- [ ] Apply the daily limit when starting an inbox chat, and count that send (`startConversation` in `inboxController.js`). It checks only the monthly limit today.
- [ ] Pause a number's bulk sends after repeated failures or a forced logout, and tell the gym.

### 2.5 Warn before linking
- [ ] On Connect WhatsApp, before the QR code: this is an unofficial connection, WhatsApp can ban the number, use a gym number, and which chats Forma saves. Record who accepted and when.

## Phase 3: Keep less data

### 3.1 Save only gym conversations
**Gap:** every one-to-one chat on a linked phone is saved, including family and friends, plus recent history.
- [ ] Ask at linking: **gym number** or **personal number**.
- [ ] Personal number: save only chats with known members, guests and leads. Drop the rest before they reach the database.
- [ ] Existing links count as personal until someone confirms otherwise.
- [ ] Let staff delete one chat and mark it "never save". Today they can only clear everything.

### 3.2 Delete on time
- [ ] Delete messages older than the limit in D2, like `Backend/src/models/ttlRetention.js` but counted from the message `timestamp`. That helper uses `createdAt`, which for synced history is the sync date. Remove empty conversations too.
- [ ] Apply the same limit when history syncs, or old messages come straight back.
- [ ] When staff leave: delete chats not linked to a member or lead at once, and keep the rest until the limit (D3).
- [ ] Clean up chats already stored, using the same rules. Dry run and backup first.

### 3.3 Protect what stays
- [ ] Encrypt the stored media keys (`waMedia`) with the existing `encryptSecret`.
- [ ] Message text: leave unencrypted at first, because the inbox searches the last message. Short retention cuts more risk. Revisit after 3.2.
- [ ] Use a different database user and secret key for development and production.
- [ ] Tell staff not to request health details, ID or card numbers over WhatsApp.

### 3.4 Personal data requests and leaks
- [ ] Export and delete everything held for one phone number. The reported deadline to answer is 6 working days. **[Lawyer]**
- [ ] A one-page leak procedure: who decides, who informs the gyms, who notifies the authority. The reported deadline is 72 hours.

## Phase 4: Legal

### 4.1 Questions for the lawyer
1. Is Forma a processor, a controller, or both? Which licences and fees apply?
2. Do we need a data protection officer, and do small gyms need one too?
3. Our data appears to be in Singapore. Confirm the location, then ask: is a transfer licence needed, and is moving the data better?
4. Who needs the marketing permit, Forma, the gym, or both?
5. May gyms message existing members under the old relationship, or is fresh consent needed?
6. How should body measurements, health notes and children's data be handled?
7. What must staff sign before linking a phone, especially a personal one?
8. How exposed is Forma to a claim by WhatsApp, and do our terms protect us?

### 4.2 Documents
- [ ] **Data processing agreement** with each gym: instructions, security, suppliers, deletion at the end.
- [ ] **Terms:** WhatsApp connection is unofficial and may stop at any time, numbers can be banned, and the gym must have consent.
- [ ] **Privacy policy:** say that incoming messages and synced history are stored, for how long, who can see them, and how to ask for deletion. It mentions only messages gyms send today.
- [ ] **Staff notice** for linking a phone.
- [ ] **Consent wording** in Arabic and English.
- [ ] Update both languages in `Frontend/src/marketing/i18n`.

### 4.3 Public claims
WhatsApp says a company's own public claims can be used as evidence.
- [ ] Replace "WhatsApp automation" (`featureLabels.js`, `featureRegistry.js`) with "WhatsApp follow-ups". Correct descriptions of things we do not do.
- [ ] Do not advertise bulk sending, or say or imply that WhatsApp approved the connection.

Changing the wording is about being accurate. It does not make the connection permitted.

## Phase 5: Move to the official platform

- [ ] Choose direct access from Meta or a provider. Check current prices, Egypt support and approval rules before deciding.
- [ ] Pilot with one gym on a gym-owned number.
- [ ] Move in this order: bulk and marketing, then check-in QR and app logins, then the shared inbox.
- [ ] Keep the app's `sendText` and `sendImage` calls. Choose the connection per gym behind them.
- [ ] Reuse Phase 2's consent records. The official platform also requires opt-in.
- [ ] Once a gym has moved, switch off Baileys bulk sending for it.
- [ ] Set a date to retire Baileys. For gyms that will not move, use `wa.me` links, which need no connection.

Until then, keep Baileys current: check its security page monthly and update quickly on a security release.
Before each update, test on a spare number: reconnect, one send, one file.

---

## If something goes wrong

| Event | First steps |
|---|---|
| **A number is banned** | Stop its sends. Do not link a replacement and continue the same campaign. Appeal in WhatsApp. Use `wa.me`, phone or email. |
| **Many numbers banned at once** | Use the off switch (1.5). Tell gyms. Resume only after finding the cause. |
| **Letter from WhatsApp or Meta** | Pause bulk sends. Keep all records and delete nothing related. Call the lawyer before replying. |
| **Chats or logins leaked** | Off switch, unlink all numbers, change the secret key, have staff scan again. Start the 72-hour procedure. |
| **Server crash from messages** | Off switch, restart, find the number and message, then turn it back on. |

## Decisions needed from the owner

| # | Question | Recommendation |
|---|---|---|
| D1 | What happens to people whose consent is unknown? | Block marketing to them. It will cut bulk sends sharply at first, so start collecting consent before switching it on. |
| D2 | How long to keep chats? | 90 days. |
| D3 | What happens to chats when staff leave? | Delete personal ones at once, keep member and lead chats until D2. |
| D4 | Move to the official platform? | Yes, bulk messages first. |

## Not included on purpose

- Tricks to hide from WhatsApp's detection, such as rotating numbers. They raise both the ban and legal risk.
- Buying another unofficial WhatsApp service. It has the same terms problem and gives our chats to one more company.
- A full consent system for email and push. Same idea, but separate work.
