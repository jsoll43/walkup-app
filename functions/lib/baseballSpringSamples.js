const VERSION = 'bll-winter-spring-20261209-20270315-v1';
const START = '2026-12-09', END = '2027-03-15';
const day = date => new Date(`${date}T12:00:00Z`).getUTCDay();
const plus = (date, n) => { const d=new Date(`${date}T12:00:00Z`); d.setUTCDate(d.getUTCDate()+n); return d.toISOString().slice(0,10); };
const week = date => plus(date,-day(date));

export function buildSpringSamples(fields, bubble) {
  const template=[...fields.filter(x=>x.date>='2026-11-02' && x.date<='2026-11-08'),...bubble.filter(x=>x.date<='2026-11-07')];
  const events=[];
  for(let date=START;date<=END;date=plus(date,1)) {
    for(const item of template.filter(x=>day(x.date)===day(date))) {
      events.push({...item,date,id:`bll_spring_${date}_${item.field}_${item.team.replace(/\W/g,'').toLowerCase()}`});
    }
  }
  return events;
}

export async function ensureSpringSamples(env, fields, bubble) {
  if(env.BASEBALL_SPRING_SAMPLES==='off') return;
  if(await env.DB.prepare('SELECT id FROM baseball_sample_seed_versions WHERE id=?').bind(VERSION).first()) return;
  const now=new Date().toISOString(), events=buildSpringSamples(fields,bubble);
  // Stable IDs make this recoverable if a later request-seeding step fails.
  await env.DB.prepare(`INSERT OR IGNORE INTO baseball_field_reservations
    (id,field,team,title,reservation_type,date,start_time,end_time,status,notes,created_by_role,created_at,updated_at)
    SELECT json_extract(value,'$.id'),json_extract(value,'$.field'),json_extract(value,'$.team'),json_extract(value,'$.title'),
      json_extract(value,'$.reservationType'),json_extract(value,'$.date'),json_extract(value,'$.startTime'),json_extract(value,'$.endTime'),
      'approved','Fictional demonstration event; not an actual booking.','sample_data',?,? FROM json_each(?)
    WHERE NOT EXISTS (SELECT 1 FROM baseball_sample_seed_versions WHERE id=?)
      AND NOT EXISTS (SELECT 1 FROM baseball_field_reservations r WHERE r.field=json_extract(value,'$.field')
        AND r.date=json_extract(value,'$.date') AND r.start_time<json_extract(value,'$.endTime') AND r.end_time>json_extract(value,'$.startTime'))`)
    .bind(now,now,JSON.stringify(events),VERSION).run();
  const reservations=(await env.DB.prepare('SELECT id,field,team,date,start_time AS startTime,end_time AS endTime FROM baseball_field_reservations').all()).results||[];
  const occupied=[...reservations,...((await env.DB.prepare("SELECT id,field,date,start_time AS startTime,end_time AS endTime FROM baseball_field_requests WHERE status='pending' AND request_type='add'").all()).results||[])];
  const requests=[];
  for(let anchor=week(START);anchor<=END;anchor=plus(anchor,7)) {
    const target=reservations.filter(x=>x.id.startsWith('bll_spring_') && x.field!=='bubble' && week(x.date)===anchor).sort((a,b)=>a.date.localeCompare(b.date))[0];
    if(!target) continue;
    const other=target.team==='Barrington 6U'?'Barrington 8U':target.team==='Barrington 12U'?'Barrington 14U':'Barrington 12U';
    requests.push({...target,id:`bll_spring_request_${anchor}_conflict`,team:other,title:`[SAMPLE] ${other.replace('Barrington ','')} Practice Request`,targetId:target.id});
    findFree:
    for(let date=anchor;date<=plus(anchor,6) && date<=END;date=plus(date,1)) {
      if(date<START || date===target.date) continue;
      for(const hour of [8,10,12,14,16,18,20]) {
        const startTime=`${String(hour).padStart(2,'0')}:00`,endTime=`${String(hour+2).padStart(2,'0')}:00`;
        const id=`bll_spring_request_${anchor}_pending`;
        if([...occupied,...requests].some(x=>x.id!==id && x.field==='minor' && x.date===date && x.startTime<endTime && x.endTime>startTime)) continue;
        requests.push({id,field:'minor',team:'Barrington 10U',title:'[SAMPLE] 10U Practice Request',date,startTime,endTime}); break findFree;
      }
    }
  }
  await env.DB.batch([
    env.DB.prepare(`INSERT OR IGNORE INTO baseball_field_requests
      (id,request_type,field,team,title,reservation_type,date,start_time,end_time,notes,status,has_conflict,conflict_details,requested_by,requested_at)
      SELECT json_extract(value,'$.id'),'add',json_extract(value,'$.field'),json_extract(value,'$.team'),json_extract(value,'$.title'),
        'practice',json_extract(value,'$.date'),json_extract(value,'$.startTime'),json_extract(value,'$.endTime'),
        'Fictional demonstration request; not a confirmed booking.','pending',0,'[]','Sample requester',? FROM json_each(?)
      WHERE NOT EXISTS (SELECT 1 FROM baseball_sample_seed_versions WHERE id=?)`)
      .bind(now,JSON.stringify(requests),VERSION),
    env.DB.prepare('INSERT OR IGNORE INTO baseball_sample_seed_versions (id,completed_at) VALUES (?,?)').bind(VERSION,now),
  ]);
}
