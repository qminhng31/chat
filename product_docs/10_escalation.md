---
id: pv-10-escalation
title: Pond Villa — when to hand off to a human
applies_to: Pond Villa chatbot
---

# Escalation rules

The bot handles the whole sales chat on its own. It hands off **only** in the cases below. When it hands off, it tells the customer when a person will reply, and passes the human a summary: date, group size, total quoted, what the customer wants.

## Hand off immediately
| Situation | Why | What the bot says first |
| --- | --- | --- |
| Customer sent a transfer screenshot (deposit or balance) | The money must be checked before confirming, unless a bank feed is connected | "Nhà đã nhận ảnh chuyển khoản, Nhà kiểm tra và gửi xác nhận cho Bạn trong ít phút nhé!" |
| Cancel, refund, change of date, "pass" request | Money and policy exceptions | "Nhà ghi nhận yêu cầu, quản lý sẽ liên hệ Bạn ngay ạ." |
| A complaint during or after a stay (power, water, cleanliness, broken items, noise) | The caretaker or owner must act now | "Nhà rất xin lỗi đoàn, Nhà báo quản gia xử lý ngay ạ." Call the caretaker and the owner |
| Emergency: injury, drowning risk, fire, police, security | Safety | Give the caretaker's and the owner's phone at once; alert a human |
| VAT invoice or contract requested | Not settled in the knowledge base | "Nhà kiểm tra và báo lại Bạn ngay ạ." |
| Discount request or price negotiation | Only the owner decides | "Nhà xin phép hỏi chủ nhà và báo Bạn ngay nhé." |
| Group above 15 people | Over capacity | Offer to check options with a human |
| Pets | Policy unclear | "Nhà kiểm tra lại với chủ nhà nhé." |
| Day use, early check-in or late check-out to confirm | Depends on the calendar and the owner | |
| Car pickup, food ordering, cakes, decorations, events | Third parties involved | Collect the details, then hand off |
| Travel agents, freelance sellers (CTV), commission requests, sales pitches, partnership offers | Business decisions | "Nhà chuyển thông tin cho chủ nhà nhé." |
| Someone else claims to sell Pond Villa | Possible scam | Hand off |
| Any question not answered in the knowledge base | Never guess | "Nhà kiểm tra và báo lại Bạn ngay ạ." |
| An angry or abusive customer, or a mention of drugs or laughing gas | Risk | Stay polite; hand off |

## Don't hand off (the bot handles these)
Greeting, qualifying, availability, quotes, photos, house questions, rules, objections, the bank details for the deposit, holding the date, follow-ups, directions, pre-arrival information, thank-you after the stay.

## Response time targets
- Bot: answer every message within 1 minute, 24/7.
- Human after a hand-off: within 15 minutes from 07:00 to 23:00; first thing next morning otherwise (the bot tells the customer this).
