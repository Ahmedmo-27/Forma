# WhatsApp guide: gym types, connections and what to do when

Written 2026-12-21. The official connection is not built yet. Safety, consent and legal work is in
[WHATSAPP_RISK_PLAN.md](WHATSAPP_RISK_PLAN.md).

**How sure is each number?**
- Meta's limits and message rules come from Meta's own documentation.
- Egypt prices come from third-party sites. Check Meta's rate card before quoting a gym.
- The usage figures in section 3 are planning estimates, not measurements. Replace them with real numbers after the pilot.

## 1. The idea in five lines

1. Each gym owns its WhatsApp account. Forma only connects to it, like Paymob and Geidea.
2. One gym number, used by the staff the gym chooses. Staff no longer link their own phones.
3. Until Forma is a registered company, gyms get their key from a provider. 360dialog is first choice.
4. After Meta approves Forma as a Tech Provider, gyms connect directly inside Forma.
5. Gyms that do not want to pay use `wa.me` links.

## 2. Gym types: what to tell them, now and later

| Type | What the gym has today | Ask them to do now | Connection | Later, when Forma is a Tech Provider |
|---|---|---|---|---|
| **A** | Number in the WhatsApp **Business** phone app | Keep using the app, sign up with 360dialog, connect the same number, paste the key in Forma | 360dialog, number stays in the phone app if eligible | Reconnect through Forma, stop paying the provider |
| **B** | Only a **personal** WhatsApp number | Do not use the personal number. Get a gym SIM, set up WhatsApp Business on it, use it normally for about 30 days, then follow A | 360dialog | Same as A |
| **C** | **No** WhatsApp number | Get a gym SIM. If staff want the phone app, follow B. If not, connect the new number straight to 360dialog | 360dialog | Connect directly through Forma |
| **D** | Already on the official API with **another provider** | Tell us which provider, and who owns the account. Do not cancel anything yet | Move to 360dialog, or we add that provider if enough gyms need it | Move to Forma |
| **E** | **Several branches** | Start with one shared number. Verify the business with Meta before asking for more numbers | 360dialog, one key per number | Connect all numbers through Forma |
| **F** | Does **not want to pay** | Nothing | `wa.me` links: staff press send from their own WhatsApp | Offer again, without the provider's monthly fee |
| **G** | Gym is **not a registered business** | Use `wa.me` for now. Ask the provider if it accepts them | `wa.me` | Offer again once they are registered |

## 3. Daily usage and monthly cost

**Three kinds of messages**

| Kind | Examples | Price in Egypt |
|---|---|---|
| Marketing | Offers, "we miss you", new classes | About $0.0644 each |
| Utility | Booking confirmation, payment receipt | About $0.0036 each |
| Reply | Answering someone within 24 hours of their last message | First 1,000 per number per month free, then about $0.0036 |

Meta decides the kind when it reviews the template. A renewal reminder with an offer in it will probably count as marketing.

**Suggested usage by size**

| Gym size | Utility per day | Replies per day | Marketing | How to send a campaign | Messages per month | With 360dialog ($59) |
|---|---|---|---|---|---|---|
| **Small**, about 200 members | 10 | 20 | 1 campaign a month, 200 people | One day | About $14 | **About $73** |
| **Medium**, about 500 members | 40 | 60 | 2 a month, 500 people | Over 3 days, about 170 a day | About $72 | **About $131** |
| **Large**, about 1,500 members | 120 | 150 | 2 a month, 1,500 people | One day, only after verification | About $219 | **About $278** |

Assumes 30 days, one number, and that everyone in the campaign agreed to receive offers. VAT (14%) is extra.
Marketing is nearly the whole message bill, so fewer and better-targeted campaigns save the most.

**Meta's ceiling**

| Gym status | New people it can message in 24 hours |
|---|---|
| New account | 250 |
| Business verified with Meta | 2,000 |
| Good history after that | 10,000, then 100,000, then unlimited |

- The ceiling is shared by all of the gym's numbers. A second number does not raise it.
- Replies within the 24-hour window do not use it. Utility messages sent outside that window do.
- A new account can have 2 numbers, or 20 after verification.

**Advice for every gym**
- No more than 2 marketing messages per person per month.
- Only message people who agreed. Stop at once when someone says stop.
- Start with the most active members. They are the least likely to report the gym.
- Add a payment method with Meta or the provider, or replies can stop after the free 1,000.

## 4. Which connection to use

| Connection | Use it for | Good | Bad | Needs Tech Provider? |
|---|---|---|---|---|
| **360dialog** | Default, types A to E | Meta's own message format, one key per number, works with the phone app | About $59 a month per number; Egypt not confirmed | No sign of it in their docs. Get it in writing |
| **Twilio** | A gym that already has it | Well known; no monthly fee that we found | $0.005 extra per message; number cannot already be on WhatsApp; separate code | No if the gym signs up itself. Yes if Forma signs gyms up |
| **Nonito** | Backup if 360dialog refuses Egypt | Egyptian, local support | $129 a month for the gym's own number; docs do not cover the inbox; Meta partner status not found | Not stated |
| **Gym's own Meta app and token** | Avoid for now | No provider fee | Hard for gyms; unclear if Meta allows it for platforms | Unclear |
| **Forma as Tech Provider** | Everyone, later | No provider fee, simple connection | Needs registration and Meta's approval | Yes |
| **`wa.me` links** | Types F and G | Free, works today | One message at a time, by hand; Forma does not see replies | No |

Build 360dialog first. Its messages use Meta's format, so most of that work is reused when Forma connects directly.
Add Twilio or Nonito only when a paying gym needs it.

## 5. What changes inside Forma

| Today | After |
|---|---|
| Each staff member links their own phone | One gym number, connected by the owner |
| Each person sees their own chats | Chats are assigned to a staff member |
| "Send as" another sales rep | Removed. The message can include the rep's name |
| Any text can be sent to anyone | Templates approved by Meta for bulk and first messages; free text for replies |
| Owner cannot choose who uses a number | Owner chooses who can reply, who can send bulk, and who can only view |
| No record of agreement | Every person is marked agreed, stopped or unknown |

**Check before moving app logins:** Forma sends a password by WhatsApp today. Meta may reject a template that contains
a password. A link or one-time code is safer.

## 6. Your steps

### Now
- [ ] Ask 360dialog the questions in section 8 and get written answers.
- [ ] Start registering your business. Ask the lawyer whether a sole proprietorship is enough.
- [ ] Ask each current gym which type it is (section 2). Do not ask them to buy anything yet.
- [ ] Ask gyms to start recording who agrees to receive offers.
- [ ] Keep Baileys running for now. Phase 1 of the risk plan is built but not committed, so check it and deploy it.

### After 360dialog says yes
- [ ] Build the connection, templates, consent and opt-out.
- [ ] Sign a short agreement with the pilot gym: it owns the account, Forma uses the data only for that gym.
- [ ] Pilot one gym with bulk messages only, for about a month.
- [ ] Then move check-in QR codes, app logins, and the shared inbox last.
- [ ] Move the next gym. Give a date, then remove Baileys when nobody uses it.

### When you are registered
- [ ] Verify Forma's business with Meta.
- [ ] Create the Meta app, then pass App Review. It needs videos of a message being sent and a template being created.
- [ ] Add "Connect WhatsApp" with Meta's sign-up window.
- [ ] Test with a new gym before moving an existing one.
- [ ] Move gyms from their provider one at a time. Cancel the provider only after the number works in Forma.

Meta lets a new Tech Provider connect 10 gyms in any 7 days, rising to 200 after its checks.

**What you can charge then:** Meta bills each gym for messages. You bill for the service. A gym on 360dialog
already pays about $59 a month, so a lower Forma fee still saves it money.

## 7. Rules that protect you and the gyms

- The WhatsApp account is always in the **gym's** name, and the gym is an admin.
- Use a gym-owned SIM, never a staff member's number.
- Never take a gym's Meta password. Gyms paste keys into Forma themselves, never into a chat.
- Do not promise a gym its current number will work until eligibility is checked.
- Warn the gym first: connecting a number that is in the phone app unlinks its other devices, including Forma's current connection.
- For numbers in the phone app, open the app at least every 13 days or the connection can drop.

## 8. Questions for 360dialog

> We make gym management software. Each gym would open its own 360dialog account and give us its API key, so our
> software can send and receive messages for it. We are not a registered company yet, and we are not a Meta Tech Provider.
>
> 1. Is this allowed under your terms and Meta's?
> 2. Do you accept businesses in Egypt with +20 numbers, including numbers already in the WhatsApp Business app?
> 3. Who bills Meta's message fees, and how can an Egyptian business pay?
> 4. Can a gym leave later with its number? Do its templates move too?

## 9. Message to send your gyms

This first message only collects information, so it is safe to send now.

**English**

> Hi, we are planning to move Forma to the official WhatsApp connection, which is safer for your number.
> Nothing changes today and you do not need to buy anything yet. Please tell us:
> 1. Which number does the gym use, and is it owned by the gym or by a staff member?
> 2. Is it on WhatsApp Business, normal WhatsApp, or another service?
> 3. Is your business registered?
> 4. Who on your team should be able to use the gym's number?
>
> The official connection has a monthly cost and a small price per message. We will share the details before you decide.

**العربية**

> أهلاً، نخطط لنقل فورما إلى الربط الرسمي مع واتساب لأنه أكثر أماناً لرقمكم.
> لن يتغير شيء اليوم، ولا تحتاجون لشراء أي شيء الآن. نرجو إخبارنا:
> 1. ما الرقم الذي يستخدمه الجيم؟ وهل هو ملك الجيم أم أحد الموظفين؟
> 2. هل الرقم على واتساب للأعمال، أم واتساب العادي، أم خدمة أخرى؟
> 3. هل نشاطكم التجاري مسجل؟
> 4. من في فريقكم يجب أن يستخدم رقم الجيم؟
>
> الربط الرسمي له تكلفة شهرية وسعر بسيط لكل رسالة، وسنرسل لكم التفاصيل قبل أن تقرروا.

## Sources

- Meta: [numbers](https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/phone-numbers), [limits](https://developers.facebook.com/documentation/business-messaging/whatsapp/messaging-limits), [pricing rules](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing), [Tech Providers](https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/get-started-for-tech-providers), [phone app and API together](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users)
- 360dialog: [pricing](https://360dialog.com/pricing), [keys](https://docs.360dialog.com/docs/hub/api-key.md), [phone app and API together](https://docs.360dialog.com/docs/resources/phone-numbers/coexistence.md)
- Twilio: [sign-up](https://www.twilio.com/docs/whatsapp/self-sign-up), [pricing](https://www.twilio.com/en-us/whatsapp/pricing)
- Nonito: [pricing](https://www.nonito.io/pricing), [Egypt prices](https://www.nonito.io/whatsapp-business-api-pricing/egypt), [API docs](https://docs.nonito.io/)
