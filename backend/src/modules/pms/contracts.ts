import { z } from 'zod';
import type { FunctionTool } from '../conversations/ai-tools';

const id = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const date = z.iso.date();
const money = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const count = z.number().int().positive().max(10000);
const time = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);
const note = z.string().trim().max(500);
const identity = z.object({ name: z.string().trim().min(1).max(120), phone: z.string().trim().regex(/^\+?[\d ().-]{8,24}$/) }).strict();
const version = z.number().int().positive();
export type PmsScope = 'availability:read' | 'rates:read' | 'reservations:read' | 'reservations:write' | 'guests:read';
export const pmsScopes: PmsScope[] = ['availability:read','rates:read','reservations:read','reservations:write','guests:read'];

const range = z.object({ from: date, to: date }).strict().refine(v => v.to >= v.from, 'to must be on or after from');
const stay = z.object({ checkIn: date, checkOut: date, guestCount: count.optional() }).strict()
  .refine(v => v.checkOut > v.checkIn, 'checkOut must be after checkIn');
const search = z.object({ from: date, to: date, nights: z.number().int().min(1).max(30),
  guestCount: count.optional(), limit: z.number().int().min(1).max(5).optional(),
  weekdays: z.array(z.number().int().min(1).max(7)).min(1).max(7).optional() }).strict().superRefine((v, ctx) => {
    const days = (Date.parse(v.to) - Date.parse(v.from)) / 86400000;
    if (days < v.nights || days > 41) ctx.addIssue({ code: 'custom', message: 'Search requires nights <= to-from <= 41 days' });
  });
const hold = z.object({ checkIn: date, checkOut: date, guestCount: count, guest: identity,
  expectedTotal: money, durationMinutes: z.union([z.literal(15), z.literal(30)]).optional(), note: note.optional() }).strict()
  .refine(v => v.checkOut > v.checkIn, 'checkOut must be after checkIn');
const patchHold = z.object({ holdId: id, checkIn: date.optional(), checkOut: date.optional(), guestCount: count.optional(),
  guest: identity.optional(), note: note.optional(), expectedTotal: money.optional(), durationMinutes: z.literal(15).optional() }).strict()
  .superRefine((v, ctx) => {
    if (Object.keys(v).length === 1) ctx.addIssue({ code: 'custom', message: 'No update fields' });
    if ((v.checkIn || v.checkOut) && v.expectedTotal === undefined) ctx.addIssue({ code: 'custom', message: 'Changing dates requires expectedTotal' });
    if (v.checkIn && v.checkOut && v.checkOut <= v.checkIn) ctx.addIssue({ code: 'custom', message: 'Invalid stay dates' });
  });
interface Definition { schema: z.ZodType; scopes: PmsScope[]; write?: boolean; description: string; }
export const definitions: Record<string, Definition> = {
  pms_get_payment: { schema: z.object({paymentId:z.uuid()}).strict(), scopes:['reservations:read'], description:'Read a conversation-linked payment. Only SUCCEEDED proves money received; booking still requires CONFIRMED. Poll no faster than 5 seconds.' },
  pms_create_payment: { schema:z.object({holdId:id.optional(),reservationId:id.optional(),purpose:z.enum(['DEPOSIT','BALANCE'])}).strict().refine(v=>Number(!!v.holdId)+Number(!!v.reservationId)===1&&(!v.holdId||v.purpose==='DEPOSIT'),'Choose one target; holds only collect DEPOSIT'), scopes:['reservations:read','reservations:write'],write:true,description:'Retrieve/create a MOCK payment QR for an owned hold or UNPAID/CONFIRMED booking without another confirmation. The server attaches the QR image; no money moves until staff mark payment successful in Hostami. Hostami calculates amountDue; never supply an amount or image. Reuse the existing pending payment.' },
  pms_availability: { schema: range, scopes:['availability:read'], description:'Read live calendar for an inclusive date range. HOLD/BLOCKED are not confirmed bookings. No guest identities.' },
  pms_rates: { schema: range, scopes:['rates:read'], description:'Read calendar prices for an inclusive date range. Null is missing, never zero. No off-PMS fees.' },
  pms_quote: { schema: stay, scopes:['availability:read','rates:read'], description:'Quote [checkIn,checkOut), CALENDAR_ONLY. Use depositAmount directly. guestCount includes children and does not increase price. This does not hold dates.' },
  pms_search_availability: { schema: search, scopes:['availability:read','rates:read'], description:'Find up to 5 available priced stays within <=42 calendar dates. weekdays filters check-in weekday (Mon=1). Empty results with unresolved dates do not mean sold out.' },
  pms_create_hold: { schema: hold, scopes:['reservations:read','reservations:write','availability:read','rates:read'], write:true, description:'Call BEFORE asking the customer for confirmation, as soon as stay, calendar quote and booker facts are known. This tool saves and renders the only customer proposal; never write that proposal yourself or wait for an earlier OK. It does not create the hold until the customer assents to the saved proposal. expectedTotal is the calendar total. Approval also authorizes automatic booking after sufficient verified deposit while the hold remains valid. Hostami returns a pending MOCK payment QR with the hold. Only CONFIRMED proves booked.' },
  pms_get_hold: { schema: z.object({holdId:id}).strict(), scopes:['reservations:read'], description:'Read a hold already linked to this conversation. PAYMENT_REVIEW is pending, possibly without expiry; do not auto-release it.' },
  pms_update_hold: { schema: patchHold, scopes:['reservations:read','reservations:write'], write:true, description:'Propose updating a linked HOLD only. Changed dates require expectedTotal. durationMinutes=15 only shortens; extensions need HOLD_EXTENSION.' },
  pms_cancel_hold: { schema:z.object({holdId:id}).strict(),scopes:['reservations:read','reservations:write'],write:true,description:'Propose cancelling a linked HOLD. PAYMENT_REVIEW must instead use a CANCELLATION booking request.' },
  pms_confirm_reservation: {schema:z.object({holdId:id}).strict(),scopes:['reservations:read','reservations:write'],write:true,description:'Confirm a linked hold using the original approved hold proposal, without asking again; the server verifies that approval and unchanged terms. If no approved hold exists, the server requires a proposal. PMS must verify sufficient deposit, or explicitly require zero deposit. Never supply a paid/verified flag.'},
  pms_lookup_reservation: {schema:z.object({identity,reservationId:id.optional(),externalId:id.optional(),checkIn:date.optional()}).strict().refine(v=>!(v.reservationId&&v.externalId),'Provide at most one reservation identifier'),scopes:['reservations:read','guests:read'],description:'Lookup exactly one booking matching the booker name AND phone. Add checkIn/ID when ambiguous. Never guess another guest identity.'},
  pms_get_reservation: {schema:z.object({reservationId:id}).strict(),scopes:['reservations:read'],description:'Read a booking already linked to this conversation. balanceDue covers lodging only; null is unknown. IN_HOUSE is inferred from dates, not physical check-in.'},
  pms_update_reservation: {schema:z.object({reservationId:id,note:note.optional(),guestCount:count.optional(),arrivalTime:time.optional()}).strict().refine(v=>Object.keys(v).length>1,'No update fields'),scopes:['reservations:read','reservations:write'],write:true,description:'TH-7: directly update a linked UNPAID or CONFIRMED booking from the clear customer request, without an extra confirmation. Only guestCount within capacity, note or arrivalTime are allowed. Keep price and dates unchanged. arrivalTime is an estimate, not early-check-in approval. ALL approval-required or mixed changes go to request_human_support immediately; do not omit the approval part to update the rest.'},
};

export function toolDefinitions(scopes: PmsScope[], writes: boolean, privateAccess: boolean): FunctionTool[] {
  return Object.entries(definitions).filter(([, d]) => d.scopes.every(s=>scopes.includes(s)) && (!d.write || writes) &&
    (privateAccess || !d.scopes.includes('reservations:read') && !d.write))
    .map(([name,d]) => ({type:'function',name,description:d.description,
      parameters:z.toJSONSchema(d.schema, {unrepresentable:'throw'}) as Record<string,unknown>,strict:false}));
}
export function parseTool(name: string, args: unknown): Record<string, any> {
  const definition = definitions[name];
  if (!definition) throw new Error('UNKNOWN_TOOL');
  return definition.schema.parse(args) as Record<string, any>;
}
export const confirmTool: FunctionTool = {type:'function',name:'pms_confirm_action',strict:false,
  description:'Execute only the exact server-stored proposal already shown to the customer, after their next clear assent such as “Xác nhận”, “Đồng ý”, “OK” or “Chốt nhé”. The server checks the preceding proposal and rejects messages with added changes/conditions. Takes no IDs or modified arguments. Do not ask again after valid assent.',
  parameters:{type:'object',properties:{},additionalProperties:false}};
export const resourceVersion = version;
