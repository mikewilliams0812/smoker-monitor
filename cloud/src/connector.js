const objectSchema=properties=>({type:'object',properties});
const stringArg={type:'string'}, integerArg={type:'integer'};
const EXTRA_TOOLS=[
  ['list_cooks','List saved cooks with their start and end times.',{}],
  ['get_cook','Return a cook and its log with one reading per probe per interval (default 5 minutes, minimum 1). Reports when the 3,000-row total limit is reached.',{id:integerArg,every_minutes:{type:'integer',minimum:1,default:5}},['id']],
  ['start_cook','Start a cook and return its record. Eating time is optional. started_at (ISO time, up to 3 days ago) backdates a cook that began before it was recorded.',{title:stringArg,eat_at:stringArg,started_at:stringArg},['title']],
  ['edit_cook','Change the active cook: title, planned eating time (ISO, or empty to clear) and cook notes. The eating time drives the pull-by plan for each piece.',{title:stringArg,eat_at:{type:['string','null']},notes:stringArg}],
  ['end_cook','End the current cook and return the saved record.',{rating:{type:'integer',minimum:1,maximum:5},outcome:stringArg}],
  ['set_pieces','Save the complete piece list for this cook. Return pieces with assigned probes. Include existing piece IDs when editing.',{
    pieces:{type:'array',items:{...objectSchema({id:integerArg,name:stringArg,cut:{enum:Object.keys(REST)},weight_lb:{type:'number'},thickness_in:{type:'number'},target:{type:'number'},probe_tender_start:{type:'number'},planned_rest:{type:['integer','null']},wrap_plan:{enum:['none','foil boat','foil','paper']},notes:stringArg,wrap_at_temp:{type:'number'},rub:stringArg,spritz:stringArg,injection:stringArg,pit_setting:stringArg,past_probes:{type:'array',description:'Probes this piece used before they moved to another piece (kept automatically when probes are removed).',items:{...objectSchema({device_id:stringArg,channel:integerArg,spot:stringArg}),required:['device_id','channel']}},on_at:{type:'string',description:'When it went on the smoker (ISO or HH:MM AM/PM). Default now for a new piece. Readings before this never count for it.'},probes:{type:'array',items:{...objectSchema({device_id:stringArg,channel:integerArg,spot:stringArg}),required:['device_id','channel']}}}),required:['name','probes']}},
    pit:objectSchema({device_id:stringArg,channel:integerArg})},['pieces']],
  ['get_settings','Return alarm limits, piece targets, rest times and phone setup status.',{}],
  ['get_estimates','Return each piece’s lowest reading, state, stall and finish window.',{}],
  ['list_questions','List "What happened here?" questions the monitor asked about unusual moments (lid opened, probe jumped, pit spiked or sagged, probe dropped out). status: open (default), answered, dismissed or all. Each has id, time, question and quick answers.',{status:{enum:['open','answered','dismissed','all']}}],
  ['answer_question','Answer a question by id. The answer becomes a note on the graph at that moment. Use when the cook tells you what happened.',{id:integerArg,answer:stringArg},['id','answer']],
  ['dismiss_question','Dismiss a question by id without adding a note (nothing happened worth logging).',{id:integerArg},['id']],
  ['get_cut_profiles','Return the default target, start-probing temp, typical stall hours, rest minutes and wrap for each cut.',{}],
  ['update_cut_profile','Change a cut profile. New pieces use it; existing pieces keep their values.',{cut:{enum:Object.keys(REST)},target:{type:'number'},probe_tender_start:{type:'number'},stall_min_h:{type:['number','null']},stall_max_h:{type:['number','null']},rest_min:{type:['integer','null']},wrap_default:{enum:['none','foil boat','foil','paper']},notes:stringArg},['cut']],
  ['mark_pulled','Record that a piece came off the smoker. Adds a note with the time and its lowest temperature. time (ISO or HH:MM AM/PM local) for a piece pulled earlier; call it before moving its probes to another piece.',{piece_id:integerArg,time:stringArg},['piece_id']],
  ['mark_served','Record that the food was just served (ends the rest). Adds a note.',{}],
  ['mark_wrapped','Record that a piece was just wrapped. Adds a note with the time and temperature.',{piece_id:integerArg,method:{enum:['foil boat','foil','paper']}},['piece_id']],
  ['rename_thermometer','Rename a thermometer tab on the dashboard (for example "Smoker", "Oven"). device_id from get_status devices. An empty label goes back to the default name.',{device_id:stringArg,label:stringArg},['device_id','label']],
  ['set_smoker_temp','Record what the smoker (Traeger) is set to. Use whenever the cook says they set or changed the smoker temperature. It draws on the pit graph as the setting line and adds a pin, and feeds the per-setting stats. time is when it was changed (ISO or HH:MM AM/PM local), default now. add_note false skips the pin when a note already says it.',{temp:{type:'number'},time:stringArg,add_note:{type:'boolean',default:true}},['temp']],
  ['delete_smoker_temp','Remove a wrong smoker setting change by id (from get_smoker_stats or get_status).',{id:integerArg},['id']],
  ['get_smoker_stats','How the pit actually runs at each smoker setting: average, typical (median), usual range (10th–90th percentile), peaks, swing (standard deviation), how far off the setting it runs, how often it stays within 15° of the setting, and how long it takes to get there. The first 20 minutes after each change are left out so the climb or drop does not count. Default: the active cook. cook_id for another cook, or all_cooks true to compare across the last 20 cooks.',{cook_id:integerArg,all_cooks:{type:'boolean'}}],
  ['get_smokers','List the smokers, which one the cook is on, and how each dial setting usually runs on it: degrees hot or cool, and whether that was learned from past cooks or typed in.',{}],
  ['update_smoker','Manage smokers and what is known about them. action: add (name), rename (id, name), select (id: the smoker this cook is on), delete (id), offset (temp: the dial setting, offset: degrees the pit runs hot there, negative for cool, null to clear; use when the cook tells you how their smoker runs), relearn (measure again, from that smoker’s own past cooks, how steady it holds each setting (plus or minus swing) and whether it runs hot or cool there; run it after a test burn or a cook once you have looked at the readings; the result is saved for that smoker and shown on its Probes tab; nothing about a grill is built in), thermometer (device_id: the thermometer that reads this smoker’s pit and runs the dashboard, PiFire on a PiFire grill; null for automatic; pit_channel optional), notes (text: hardware and build notes, replaces them), log (text, at: something done to the smoker, for its history), maintained (item: firepot, grease, rtd or deep; when the cook says they did it), maint_every (item, every_hours). id defaults to the smoker in use. get_smoker_page reads all of it.',{action:{enum:['add','rename','select','delete','offset','relearn','thermometer','notes','log','maintained','maint_every']},id:integerArg,name:stringArg,temp:{type:'number'},offset:{type:['number','null']},device_id:{type:['string','null']},pit_channel:integerArg,text:stringArg,at:stringArg,item:{enum:['firepot','grease','rtd','deep']},every_hours:{type:'number'}},['action']],
  ['get_smoker_page','Everything on the Smokers page for one smoker (id, default the one in use): its thermometer, how steady it holds each setting (plus or minus swing, hot or cool), probes and their calibration, the Signals cross-check, pellets (PiFire only), upkeep hours since each job, hardware notes and its history.',{id:integerArg},[]],
  ['save_cook_review','Save your review of a finished cook so it shows on that cook’s page under "AI review". Read the cook first with get_cook and get_smoker_stats. Plain words: what went well, what went wrong and why, and what to change next time. Up to 6,000 characters. Saving again replaces the last review.',{cook_id:integerArg,review:stringArg},['cook_id','review']],
  ['query_db','Read cook data with one SELECT or WITH query. Returns up to 2,000 rows.',{sql:stringArg},['sql']]
].map(([name,description,properties,required=[]])=>({name,description,inputSchema:{...objectSchema(properties),required}}));

function readQuery(sql) {
  if(typeof sql!=='string'||sql.length>12000)throw Error('Enter one read-only query.');
  const query=sql.trim().replace(/;$/,'');
  // Only ordinary unquoted identifiers, single-quoted values and a limited SQL
  // vocabulary. Reject comments, alternate quoting and unknown characters.
  const tokens=query.match(/'(?:''|[^'])*'|[A-Za-z_][A-Za-z0-9_]*|\d+(?:\.\d+)?|\s+|<>|!=|<=|>=|[-+*/%=(),.<>]/g)||[];
  if(tokens.join('')!==query||!/^\s*(SELECT|WITH)\b/i.test(query)||/--|\/\*/.test(query))throw Error('Enter one read-only SELECT or WITH query.');
  const words=tokens.filter(t=>!/^\s+$/.test(t));
  const deny=/^(?:insert|update|delete|replace|create|alter|drop|attach|detach|pragma|vacuum|begin|commit|rollback|savepoint|release|reindex|analyze|returning|recursive|kv|connections|pi_backups|main|temp|sqlite_.+|pragma_.+|d1_.+|_cf_.+)$/i;
  const allowedCalls=/^(?:as|in|over|from|where|on|and|or|not|select|join|having|exists|count|min|max|avg|sum|total|round|abs|coalesce|nullif|strftime|datetime|date|time|unixepoch|length|lower|upper|substr|cast|row_number|lag|lead)$/i;
  if(words.some((t,i)=>deny.test(t.replace(/^'|'$/g,''))||(/^[a-z_]/i.test(t)&&words[i+1]==='('&&!allowedCalls.test(t))))throw Error('Only read-only cook data and common reporting functions are available.');
  return 'SELECT * FROM ('+query+') LIMIT 2000';
}
async function phaseTool(env,name,a){
  const cook=await activeCook(env);
  switch(name){
    case 'list_cooks':return (await env.DB.prepare('SELECT * FROM cooks ORDER BY started_at DESC').all()).results;
    case 'get_cook':return await cookArchive(env,a.id,archiveMinutes(a.every_minutes,5))||{error:'Cook not found.'};
    case 'start_cook':return startCook(env,a.title,a.eat_at?Date.parse(a.eat_at):null,false,a.started_at?Date.parse(a.started_at):null);
    case 'edit_cook':{
      if(!cook)return {error:'No cook is active.'};
      const eat=a.eat_at===undefined?cook.eat_at:(a.eat_at?Date.parse(a.eat_at):null);
      if(eat!=null&&!Number.isFinite(eat))return {error:'Use an ISO time for eat_at, like 2026-11-26T17:00-06:00.'};
      const title=a.title===undefined?cook.title:String(a.title||'').trim().slice(0,120)||cook.title;
      const notes=a.notes===undefined?cook.notes:String(a.notes||'').slice(0,2000);
      await env.DB.prepare('UPDATE cooks SET title=?,eat_at=?,notes=? WHERE id=?').bind(title,eat,notes,cook.id).run();
      return activeCook(env);
    }
    case 'end_cook':{if(!cook)return {error:'No cook is active.'};const out=await endCook(env,cook.id,a.rating,a.outcome);await autoShareCook(env,cook.id).catch(()=>null);return out}
    case 'set_pieces':return savePieces(env,cook,a.pieces,a.pit);
    case 'get_settings':{
      const settings=await getSettings(env);
      return {channels:settings.ch,sustainMin:settings.sustainMin,staleMin:settings.staleMin,flameout:settings.flameout,
        health:healthLimits(settings),pieces:await getPieces(env,cook?.id),phone:{pushover:!!(env.PUSHOVER_USER&&env.PUSHOVER_TOKEN),ntfy:!!env.NTFY_TOPIC}};
    }
    case 'get_estimates':{
      const stateNow=await state(env,Date.now());
      return stateNow.pieces.map(p=>({id:p.id,name:p.name,lowest:p.low,stale:p.stale,...p.estimate,window:p.stale?null:p.estimate?.window,best:p.stale?null:p.estimate?.best}));
    }
    case 'list_questions':return listQuestions(env,cook?.id,a.status||'open');
    case 'answer_question':return answerQuestion(env,a.id,a.answer,'claude');
    case 'dismiss_question':return dismissQuestion(env,a.id);
    case 'get_cut_profiles':return Object.values(await cutProfiles(env));
    case 'update_cut_profile':{const {cut,...fields}=a;return updateCutProfile(env,cut,fields);}
    case 'mark_pulled':return markPulled(env,cook,a.piece_id,a.time?parseTime(a.time):null);
    case 'mark_served':return markServed(env,cook);
    case 'mark_wrapped':return markWrapped(env,cook,a.piece_id,a.method??null);
    case 'rename_thermometer':return setDeviceLabel(env,a.device_id,a.label);
    case 'set_smoker_temp':{let ts=Date.now();if(a.time){ts=parseTime(a.time);}return setSmokerTemp(env,a.temp,ts,'claude',a.add_note!==false);}
    case 'delete_smoker_temp':return deleteSetpoint(env,a.id);
    case 'get_smoker_stats':{
      if(a.all_cooks)return allCookSetpointStats(env);
      const c=a.cook_id?await env.DB.prepare('SELECT * FROM cooks WHERE id=?').bind(a.cook_id).first():cook;
      if(!c)return {error:a.cook_id?'Cook not found.':'No cook is active. Pass cook_id or all_cooks.'};
      const s=await cookSetpointStats(env,c);return {cook_id:c.id,title:c.title,current:s.segments.at(-1)?.temp??null,...s,lines:s.by_setting.map(setpointLine)};
    }
    case 'save_cook_review':return saveCookReview(env,a.cook_id,a.review);
    case 'get_smokers':return smokerView(await smokerBook(env));
    case 'update_smoker':return updateSmokers(env,{...a,source:'claude'});
    case 'get_smoker_page':return smokerPage(env,a.id);
    case 'query_db':return (await env.DB.prepare(readQuery(a.sql)).all()).results;
  }
}
