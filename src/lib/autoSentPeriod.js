// Today, this week (from Monday) or this month, in the viewer's local time.
export function periodRange(period,now=new Date()){
 const start=new Date(now.getFullYear(),now.getMonth(),now.getDate());
 if(period==='week')start.setDate(start.getDate()-((start.getDay()+6)%7));
 if(period==='month')start.setDate(1);
 const end=new Date(start);
 if(period==='day')end.setDate(end.getDate()+1);else if(period==='week')end.setDate(end.getDate()+7);else end.setMonth(end.getMonth()+1);
 return {from:start.toISOString(),to:end.toISOString()};
}
