import { db } from '../../config/db';
import { env } from '../../config/env';
import { AppError } from '../../lib/errors';
import { PmsClient } from '../pms/client';
import { projectPms } from '../pms/runtime';
import { chatChanges, requireOwner, validateStaff } from './conversations.service';
import { saveSystemNote } from './internal-notes';

/** TT-2: staff explicitly refresh a booking; never sends a bot reply or creates a checkout. */
export async function syncStaffBookings(conversationId:string,userId:number,sessionId:string,reservationId?:string){
  if(!env.pmsListingUrl||!env.pmsApiKey||!env.pmsScopes.includes('reservations:read'))
    throw new AppError(503,'Chưa có kết nối để đọc thông tin đặt phòng');
  const client=new PmsClient({listingUrl:env.pmsListingUrl,apiKey:env.pmsApiKey,timeoutMs:env.pmsTimeoutMs});
  const result=await db.transaction(async trx=>{
    await validateStaff(trx,userId,sessionId);
    const c=await trx('conversations').where({id:conversationId}).forUpdate().first();
    if(!c||c.trial_id)throw new AppError(404,'Không tìm thấy hội thoại');
    requireOwner(c,userId);
    const query=trx('pms_resources').where({conversation_id:conversationId,listing_url:client.listingUrl,kind:'RESERVATION'});
    if(reservationId)query.where({resource_id:reservationId});
    const resources=await query.orderBy('created_at','desc');
    if(!resources.length)throw new AppError(404,'Hội thoại chưa có booking để đồng bộ');
    const bookings=[];
    let changed=0;
    for(const linked of resources){
      const response=await client.request(linked.lookup_only
        ?{method:'POST',path:'/reservations/lookup',body:{reservationId:linked.resource_id,identity:linked.identity}}
        :{method:'GET',path:`/reservations/${linked.resource_id}`});
      const data=response.data;
      if(String(data.id)!==linked.resource_id||!Number.isSafeInteger(data.version)||data.version<1)
        throw new AppError(502,'Chưa xác minh được thông tin booking hiện tại');
      const booking=projectPms(data);bookings.push(booking);
      await trx('pms_resources').where({conversation_id:conversationId,kind:'RESERVATION',resource_id:linked.resource_id})
        .update({last_poll_result:{booking,syncedAt:new Date().toISOString()}});
      const note=await saveSystemNote(trx,conversationId,`booking-sync:${linked.resource_id}:${data.version}`,
        `TT-2: nhân viên đã đồng bộ thông tin booking hiện tại. ${JSON.stringify(booking)}`,'Hệ thống');
      if(note)changed++;
    }
    return{bookings,changed};
  });
  chatChanges.emit('changed');
  return result;
}
