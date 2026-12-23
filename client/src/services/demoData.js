const now = Date.now();
const ago = (min) => new Date(now - min * 60000).toISOString();
const rows = [
 ['DLV100248','Wakefit','CUSTOMER_NOT_REACHABLE','Hinglish','ACTIVE','K. Sharma',399,8],
 ['DLV100249','Mamaearth','ADDRESS_ISSUE','English','HUMAN_HANDOFF','S. Yadav',749,16],
 ['DLV100250','boAt','COD_NOT_READY','Hindi','AWAITING_CONFIRMATION','K. Pillai',649,24],
 ['DLV100251','Plum','CUSTOMER_REFUSED','Tamil','RTO','P. Rao',999,34],
 ['DLV100252','Sugar Cosmetics','FUTURE_DELIVERY_REQUESTED','Hinglish','RESOLVED','A. Gupta',299,42],
 ['DLV100253','Bewakoof','ADDRESS_ISSUE','Hinglish','COLLECTING_DETAILS','L. Nair',549,58],
 ['DLV100254','Lenskart Lite','CUSTOMER_NOT_REACHABLE','English','RESOLVED','M. Iyer',1149,70],
 ['DLV100255','Snitch','COD_NOT_READY','Hindi','RESOLVED','R. Singh',899,85],
 ['DLV100256','Wakefit','CUSTOMER_REFUSED','English','OPTED_OUT','N. Patel',1499,95],
 ['DLV100257','boAt','CUSTOMER_NOT_REACHABLE','Tamil','HUMAN_HANDOFF','R. Kumar',799,110],
 ['DLV100258','Plum','FUTURE_DELIVERY_REQUESTED','English','ACTIVE','A. Shah',399,124],
 ['DLV100259','Mamaearth','ADDRESS_ISSUE','Hindi','RESOLVED','M. Verma',449,142]
];
const opening = {
 CUSTOMER_NOT_REACHABLE: 'Hi! We couldn’t reach you during your delivery attempt. When would you be available to receive your parcel?',
 ADDRESS_ISSUE: 'Hi! Our delivery partner had trouble locating your address. Could you help us with the correct delivery details?',
 COD_NOT_READY: 'Hi! Your cash-on-delivery shipment could not be completed. Would you prefer to pay online or choose a new delivery slot?',
 CUSTOMER_REFUSED: 'Hi! Your delivery was refused. Could you confirm if you would still like to receive your order?',
 FUTURE_DELIVERY_REQUESTED: 'Hi! You requested a later delivery. Which day and time would work for you?'
};
export const reasonNames = {CUSTOMER_NOT_REACHABLE:'Customer unreachable',ADDRESS_ISSUE:'Address issue',COD_NOT_READY:'COD not ready',CUSTOMER_REFUSED:'Customer refused',FUTURE_DELIVERY_REQUESTED:'Future delivery'};
export const statusNames = {ACTIVE:'In progress',COLLECTING_DETAILS:'Collecting details',AWAITING_CONFIRMATION:'Awaiting confirmation',EXECUTING:'Writing to TMS',RESOLVED:'Rescued',HUMAN_HANDOFF:'Needs attention',RTO:'RTO confirmed',OPTED_OUT:'Opted out',CLOSED:'Closed'};
export const terminal = ['RESOLVED','RTO','OPTED_OUT','CLOSED'];
export const demoConversations = rows.map(([awb,brand,reason,language,status,customer,amount,minutes],i)=>{
 const createdAt=ago(minutes+12);
 const text=i===0?'Namaste! Dellivery support se baat kar rahe hain. Delivery ke samay aapse contact nahi ho paya. Aap parcel kab receive kar sakte hain?':opening[reason];
 const messages=[{id:awb+'-1',role:'agent',text,createdAt:ago(minutes+10)}];
 if(i===0) messages.push({id:awb+'-2',role:'customer',text:'Bhai kal shaam ko parcel bhej dena.',createdAt:ago(10)},{id:awb+'-3',role:'agent',text:'Bilkul! Kya main kal shaam ki delivery confirm kar doon?',createdAt:ago(8)});
 if(status==='HUMAN_HANDOFF') messages.push({id:awb+'-2',role:'system',text:'Escalated to the NDR desk for review.',createdAt:ago(minutes)});
 if(terminal.includes(status)) messages.push({id:awb+'-2',role:'system',text:statusNames[status]+' — demo shipment.',createdAt:ago(minutes)});
 return {id:awb,awb,brand,reasonCode:reason,language,status,customer,amount,paymentMode:'COD',attempt: i%3===0?2:1,createdAt,updatedAt:ago(minutes),contacted:true,resolvedAt:terminal.includes(status)?ago(minutes):null,owner:status==='HUMAN_HANDOFF'?'human':'ai',messages,timeline:[{id:awb+'-e1',type:'NDR received',text:reasonNames[reason],createdAt},{id:awb+'-e2',type:'Outreach sent',text:'Initial customer message',createdAt:ago(minutes+10)},...(terminal.includes(status)?[{id:awb+'-e3',type:'Outcome recorded',text:statusNames[status],createdAt:ago(minutes)}]:[])]};
});
