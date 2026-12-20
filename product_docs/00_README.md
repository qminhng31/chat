---
id: pv-00-readme
title: Pond Villa chatbot knowledge base — how to use it
applies_to: Pond Villa – Nhà Ao, Sóc Sơn (only this property)
source: Facebook page Messenger export (1,779 threads, Nov 2020 – Aug 2026), read 21 Nov 2026
---

# Pond Villa chatbot knowledge base

## What this is
The facts, rules and conversation habits a sales chatbot needs to take a Pond Villa enquiry from the first "hi" to a paid deposit, with as few hand-offs to a human as possible. Everything here was learned from the page's real Messenger chats. Each file covers one topic so it can be split into chunks for RAG later.

## Runtime source of truth

Customer workflows and shared rules are maintained in [rules.xlsx](rules.xlsx). Run `npm run rules:import` after editing, and `npm run rules:check` to verify the runtime snapshot. The workbook replaces the former scenario catalog. The documents below remain factual/historical source material; only approved current facts are included in runtime knowledge.

The runtime contains 15 general rules, 22 customer situations, 7 exception branches and 2 backend event flows. Booking changes that need approval go directly to staff; permitted metadata changes execute directly. Media comes from the repository `media` folder. See [runtime and integration instructions](../backend/src/modules/pms/README.md).

## Files
| File | Use it when |
| --- | --- |
| 01_property.md | Describing the house, rooms, pool, amenities, location |
| 02_prices_and_fees.md | Quoting a price, extra guests, fees, extras |
| 03_policies_and_house_rules.md | Deposit, payment, cancellation, check-in/out, kids, pets, rules |
| 04_booking_flow.md | The step-by-step path from greeting to confirmed booking |
| 05_reply_templates.md | Ready-to-send Vietnamese messages for each step |
| 06_faq.md | Direct answers to the questions customers actually ask |
| 07_objections.md | Price too high, fees, bedrooms, pond and kids, trust, "full" |
| 08_customers_and_seasons.md | Who asks, when, and what each group cares about |
| 09_tone_and_style.md | How to write: language, forms of address, length, emoji |
| 10_escalation.md | When and how to hand off to a human |
| 11_after_booking_and_stay.md | Directions, arrival, during the stay, check-out, feedback |
| 12_owner_to_confirm.md | Facts that are old, inconsistent or missing. Fill these in before launch |

## Confidence tags used in every file
- **[CONFIRMED]**: said the same way in many chats; safe to state.
- **[LAST SEEN yyyy-mm]**: correct when last said in chat, but may have changed. Owner must re-confirm before the bot states it as current.
- **[OWNER TO FILL]**: not in the chats, or the chats disagree. The bot must not invent an answer: it escalates or says it will check.

## Hard rules for the bot
1. Never invent a price, a date's availability, a bank account or a policy. Official calendar prices, deposits and availability come from PMS; approved documents supply property facts and any explicitly approved reference prices.
2. Never promise early check-in, late check-out, discounts beyond `02_prices_and_fees.md`, or a refund.
3. Before quoting, collect only the stay dates and total guest count. Do not ask for an adult/child breakdown or ages, and do not ask again for a total already provided.
4. Always state the total, including compulsory fees, so the customer never gets a surprise add-on.
5. If the date is taken, never end the chat on "full". Offer the nearest free dates or a weekday (see `07_objections.md`).
