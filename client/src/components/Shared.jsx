import { Check, CheckCheck, CircleAlert, Clock3, Bot, UserRound } from 'lucide-react';
import { statusNames, reasonNames } from '../services/demoData';
export function formatTime(d){return d?new Date(d).toLocaleTimeString('en-IN',{hour:'2-digit',minute:'2-digit',timeZone:'Asia/Kolkata'}):'—';}
export function relative(d){const m=Math.max(0,Math.floor((Date.now()-new Date(d))/60000));return m<1?'Just now':m<60?m+'m ago':Math.floor(m/60)+'h '+(m%60?m%60+'m':'')+' ago';}
export function Status({value}){return <span className={'status status-'+value.toLowerCase()}><i/>{statusNames[value]||value}</span>;}
export function Reason({value}){return reasonNames[value]||value;}
export function Avatar({name='Customer',size='normal'}){return <span className={'avatar '+(size==='small'?'avatar-small':'')}>{name.split(/\s+/).slice(0,2).map(w=>w[0]).join('').toUpperCase()}</span>;}
export function Messages({messages=[],customerView=false}){
 return <div className={'message-list '+(customerView?'customer-messages':'')}>{messages.map(m=>{
 if(m.role==='system')return <div key={m.id} className="system-message"><CircleAlert size={13}/>{m.text}</div>;
 const right=customerView?m.role==='customer':m.role!=='customer';
 return <div key={m.id} className={'message-row '+(right?'message-right':'')}><div className="message-column"><div className="message-sender">{m.role==='customer'?'Customer':m.role==='operator'?'NDR desk':'Dellivery assistant'}</div><div className="bubble">{m.text}<div className="message-time">{formatTime(m.createdAt)}{right&&<CheckCheck size={14}/>}</div></div></div></div>;
 })}</div>;
}
export function Timeline({items=[]}){return <div className="timeline">{[...items].reverse().map((e,i)=><div className="timeline-item" key={e.id||i}><span className="timeline-dot">{i===0?<Check size={14}/>:<Clock3 size={13}/>}</span><div><strong>{e.type}</strong><p>{e.text}</p><small>{new Date(e.createdAt).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'})}</small></div></div>)}{!items.length&&<p className="muted">No events yet.</p>}</div>;}
