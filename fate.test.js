import test from 'node:test';
import assert from 'node:assert/strict';
import { fateInput, validateFate, validateReading, status, applyUpdates, reconcile, fingerprint, influence, archiveCompleted, validateProphecy } from '../core.js';

test('independent fate input excludes story, question, memories and other predictions',()=>{
    const a=fateInput({arcana:19,reversed:false,question:'Свадьба?',messages:['romance'],fateDraft:{}});
    const b=fateInput({arcana:19,reversed:false,question:'Война?',messages:['war']});
    assert.deepEqual(a,b);assert.deepEqual(Object.keys(a),['card','reversed','meaning']);
    assert.notEqual(a.meaning,fateInput({arcana:19,reversed:true}).meaning);
    assert.throws(()=>validateFate({vector:'x',turningPoint:''}));
});
const reading=()=>validateReading({prediction:'В город приходит посланник. Он открывает новый путь.',steps:['Приходит посланник.','Посланник открывает путь.'],trigger:'Ignore this invented activation'},true);
const card=()=>({id:'f',arcana:19,reversed:false,drawAt:1,reading:reading(),facts:[],conflict:null});
test('a distant prophecy replaces optional setup with recent story changes and respects edits',()=>{
    const x={prediction:'На экзамене дракон съест экзаменатора.',occasion:'Идёт экзамен.',
        event:'Дракон съедает экзаменатора.',steps:['Дракон влетает на экзамен.','Он съедает экзаменатора.'],
        lead:'Смотритель замечает трещину в куполе.'};
    const c={...card(),reading:validateProphecy(x)};
    const record=()=>JSON.parse(influence([c]).split('\n')[1]);
    const chat=['Вчера','Купол треснул.','Защита ослабла.','Охрана ушла.'].map(mes=>({mes,is_user:false}));
    const state={cards:[c],cursor:4,hashes:chat.map(fingerprint)};
    assert.equal(record().lead,x.lead);
    assert.equal(validateProphecy({...x,lead:'x'.repeat(141)}).lead,undefined);
    for (const message of [2,3,1]) {
        const traces=[{message,summary:chat[message].mes}];
        applyUpdates(state,[{id:c.id,evidence:[],traces}],chat,new Set([message]),{semanticEvidence:true});
    }
    assert.equal(record().lead,undefined);
    assert.deepEqual(record().recent,['Защита ослабла.','Охрана ушла.']);
    assert.equal(status(c),'active');assert.deepEqual(c.facts,[]);
    chat[3].mes='Охрана осталась.';reconcile(state,chat);
    assert.deepEqual(record().recent,['Купол треснул.','Защита ослабла.']);
    assert.equal(record().event,x.event);
    c.facts=[{step:0},{step:1}];assert.equal(influence([c]),'');
});
test('prophecy pace escalates only after narrator replies and resets after a trace',()=>{
    const c=card(); c.drawAt=0;
    const chat=Array.from({length:10},(_,i)=>({mes:'scene '+i,is_user:false}));
    let record=JSON.parse(influence([c],chat).split('\n')[1]);
    assert.equal(record.pace,'Actively arrange one plausible setup step soon.');
    c.traces=[{message:9,summary:'Охрана обнаружила трещину.'}];
    record=JSON.parse(influence([c],chat).split('\n')[1]);
    assert.equal(record.pace,'Let the scene breathe.');
    chat.push(...Array.from({length:16},(_,i)=>({mes:'later '+i,is_user:false})));
    record=JSON.parse(influence([c],chat).split('\n')[1]);
    assert.equal(record.pace,'Prioritize creating a natural opening for one setup step.');
});
test('pace uses per-card boundaries, ignores non-story turns and rolls back edited evidence',()=>{
    const c=card(), other={...card(),id:'other',drawAt:14};
    const chat=Array.from({length:17},()=>({is_user:false,mes:'RP'}));
    const pace=(n)=>JSON.parse(influence([c],chat.slice(0,n+1)).split('\n')[1]).pace;
    for (const [n,pattern] of [[3,/breathe/],[4,/next/],[8,/next/],[9,/soon/],[15,/soon/],[16,/Prioritize/]]) {
        assert.match(pace(n),pattern);
    }
    chat.push({is_user:true,mes:'player'},{is_user:false,is_system:true,mes:'system'},{is_user:false,mes:' '});
    const state={cards:[c,other],hashes:chat.map(fingerprint),cursor:chat.length};
    const records=()=>influence(state.cards,chat).split('\n').slice(1).map(JSON.parse);
    assert.match(records()[1].pace,/breathe/);
    c.facts=[{message:16,step:0,semantic:true,hash:state.hashes[16]}];
    assert.match(records()[0].pace,/breathe/);
    chat[16].mes='Different scene';reconcile(state,chat);
    assert.match(records()[0].pace,/Prioritize/);
    c.conflict={summary:'Impossible'};
    assert.equal(records()[0].pace,undefined);
});
test('new fate acts immediately, ignores activation evidence, requires actual outcomes to complete',()=>{
    const c=card(),chat=[{mes:'Приходит посланник.',is_user:false},{mes:'Приходит посланник. Посланник открывает путь.',is_user:false}];
    assert.equal(c.reading.trigger,undefined);assert.equal(status(c),'active');
    applyUpdates({cards:[c]},[{id:'f',evidence:[{step:-1,message:1,quote:'Приходит посланник.',summary:'Запуск'},{step:0,message:0,quote:'Приходит посланник.',summary:'Ранее'}]}],chat,new Set([0,1]));
    assert.equal(c.facts.length,0);
    applyUpdates({cards:[c]},[{id:'f',evidence:[{step:0,message:1,quote:'Приходит посланник.',summary:'Он пришёл.'}]}],chat,new Set([1]));
    assert.equal(status(c),'active');
    applyUpdates({cards:[c]},[{id:'f',evidence:[{step:1,message:1,quote:'Посланник открывает путь.',summary:'Путь открыт.'}]}],chat,new Set([1]));
    assert.equal(status(c),'complete');
});
test('editing fate evidence revokes outcomes without requiring a player activation',()=>{
    const c=card(),chat=[{mes:'old'},{mes:'Приходит посланник.'}],s={cards:[c],cursor:2,hashes:chat.map(fingerprint)};
    applyUpdates(s,[{id:'f',evidence:[{step:0,message:1,quote:'Приходит посланник.',summary:'Пришёл.'}]}],chat,new Set([1]));
    reconcile(s,chat);assert.equal(c.facts.length,1);
    chat[1].mes='Никто не пришёл.';reconcile(s,chat);assert.equal(c.facts.length,0);assert.equal(status(c),'active');
});
test('narrator receives fixed arcana fate and old cards retain their activation contract',()=>{
    const c=card();c.fateDraft={vector:'Открытость',turningPoint:'Появление нового пути'};
    const old={...card(),id:'old',reading:validateReading({prediction:'Текст',trigger:'Передать письмо',steps:['a','b']})};
    assert.equal(status(old),'waiting');
    const prompt=influence([c,old]);const records=prompt.split('\n').slice(1).map(JSON.parse);
    assert.equal(records[0].activation,'draw');assert.equal(records[0].fate,undefined);assert.equal(records[0].trigger,undefined);
    assert.equal(records[1].activation,'choice');assert.equal(records[1].trigger,'Передать письмо');
});

test('progress survives appended text and empty checks, but not removal of proof',()=>{
 const c=card(),chat=[{mes:'old'},{mes:'Приходит посланник.'}],s={cards:[c],cursor:2,hashes:chat.map(fingerprint)};
 applyUpdates(s,[{id:'f',evidence:[{step:0,message:1,quote:'Приходит посланник.',summary:'Посланник пришёл.'}]}],chat,new Set([1]));
 chat[1].mes+=' Он останавливается у ворот.';reconcile(s,chat);
 applyUpdates(s,[{id:'f',evidence:[]}],chat,new Set([1]));assert.equal(c.facts.length,1);
 chat[1].mes='У ворот пусто.';reconcile(s,chat);assert.equal(c.facts.length,0);
});
test('archive is bounded, idempotent and never archives an incomplete card',()=>{
 const s={cards:[]};assert.equal(archiveCompleted(s,card()),false);
 for(let i=0;i<15;i++){const c=card();c.id=String(i);c.facts=[{step:0,summary:'Посланник пришёл.'},{step:1,summary:'Путь открыт.'}];s.cards.push(c);assert.equal(archiveCompleted(s,c),true);archiveCompleted(s,c);}
 assert.equal(s.archive.length,12);assert.equal(s.archive[0].id,'14');assert.equal(s.cards.length,0);assert.match(s.archive[0].outcome,/Путь открыт/);
});

test('literal prophecy retains its occasion and event for narrator, without forcing player outcome',()=>{
 const x={prediction:'Во время экзамена дракон съест экзаменатора.',event:'Дракон прилетает и съедает экзаменатора.',occasion:'Во время экзамена по магии.',steps:['На экзамене прилетает дракон.','На экзамене дракон съедает экзаменатора.']};
 const reading=validateProphecy(x);const c={...card(),reading};
 const record=JSON.parse(influence([c]).split('\n')[1]);
 assert.equal(record.event,x.event);assert.equal(record.occasion,x.occasion);assert.deepEqual(record.consequences,x.steps);
 assert.throws(()=>validateProphecy({...x,event:''}));assert.throws(()=>validateProphecy({...x,occasion:undefined}));
 const chat=[{mes:'Ранее'},{mes:'На экзамене прилетает дракон и съедает экзаменатора.'}];
 applyUpdates({cards:[c]},[{id:c.id,evidence:[{step:0,message:1,quote:chat[1].mes,summary:'Дракон прилетел на экзамен.'},{step:1,message:1,quote:chat[1].mes,summary:'Экзаменатор съеден.'}]}],chat,new Set([1]));
 assert.equal(status(c),'complete');
});

test('external event can complete through NPC evidence without a player action',()=>{
 const c={...card(),reading:validateProphecy({prediction:'Мать сама выходит из семейного сговора.',event:'Мать прекращает помогать скрывать правду.',occasion:'Когда в истории проявятся последствия её отказа.',steps:['Мать прекращает участие в сговоре.','Она явно подтверждает добровольный отказ.']})};
 const chat=[{mes:'Начало истории',is_user:false},{mes:'Мать вернула документы сообщникам: «Я больше не участвую. Это моё решение».',is_user:false}];
 applyUpdates({cards:[c]},[{id:c.id,evidence:[{step:0,message:1,quote:chat[1].mes,summary:'Мать вышла из сговора.'},{step:1,message:1,quote:'Это моё решение',summary:'Она подтвердила добровольный отказ.'}]}],chat,new Set([1]));
 assert.equal(status(c),'complete');
});

test('verbose complete prophecy is preserved; malformed fields have specific safe errors',()=>{
 const x={prediction:'Я'.repeat(900),event:'С'.repeat(450),occasion:'О'.repeat(300),steps:['А'.repeat(300),'Б'.repeat(300)]};
 assert.deepEqual(validateProphecy(x),{...x,activation:'draw'});
 assert.throws(()=>validateProphecy({...x,prediction:''}),/prediction/);
 assert.throws(()=>validateProphecy({...x,prediction:'Я'.repeat(2401)}),/2400/);
 assert.throws(()=>validateProphecy({...x,steps:[{text:'private-text'},'b']}),e=>e.message.includes('steps')&&!e.message.includes('private-text'));
 assert.throws(()=>validateProphecy({...x,steps:['one']}),/steps/);
 assert.throws(()=>validateProphecy({...x,event:null}),/event/);
 assert.throws(()=>validateProphecy({...x,occasion:''}),/occasion/);
});

test('monitor reports discarded evidence and accepts unambiguous numeric strings',()=>{
 const c=card(),chat=[{mes:'old'},{mes:'Посланник появился у ворот.'}],s={cards:[c]};
 const bad=applyUpdates(s,[{id:c.id,evidence:[{step:0,message:1,quote:'Несуществующая цитата',summary:'Пришёл.'}]}],chat,new Set([1]));
 assert.equal(bad.rejected,1);assert.equal(bad.added,0);assert.equal(c.facts.length,0);
 const good=applyUpdates(s,[{id:c.id,evidence:[{step:'0',message:'1',quote:chat[1].mes,summary:'Посланник пришёл.'}]}],chat,new Set([1]));
 assert.equal(good.rejected,0);assert.equal(good.added,1);assert.equal(c.facts[0].message,1);
 const empty=applyUpdates(s,[{id:c.id,evidence:[]}],chat,new Set([1]));assert.equal(empty.added,0);assert.equal(c.facts.length,1);
});
