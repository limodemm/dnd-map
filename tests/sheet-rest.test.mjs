import assert from 'node:assert/strict';
import * as M from '../src/sheet-model.mjs';
const p=M.cleanProfile({name:'Test',abilities:{str:18},features:'Полуторник +6, 1к10/12 рубящий (запись листа не уточнена); булава +6, 1к6 дробящий.\nДлинный меч +7, 1к8/1к10+5 рубящий. Кости хитов: 0.',pools:[{id:'pact',level:2,max:2,reset:'short'},{id:'i',level:1,max:4}],resources:[{id:'r',name:'R',max:2,reset:'manual'}]});
assert.equal(p.attacks.length,3);
assert.equal(p.attacks[0].bonus,6);
assert.equal(p.attacks[2].damage,'1к8/1к10+5 рубящий');
assert.equal(M.cleanProfile(p).attacks.length,3);
assert.deepEqual(M.jumpCosts(M.jumps(p)),{standing:9,running:28,highStanding:3.5,highRunning:17});
const s=M.cleanState(null,p);s.used.pact=2;s.used.i=3;s.resourceUsed.r=2;
const short=M.latestRests({a:{kind:'short',completedAt:100},b:{kind:'short',completedAt:90}});
assert.equal(M.applyRests(s,p,short),true);
assert.equal(s.used.pact,0);assert.equal(s.used.i,3);assert.equal(s.resourceUsed.r,2);
M.slotChange(s,p,'pact',1);
assert.equal(M.applyRests(s,p,short),false);assert.equal(s.used.pact,1);
assert.equal(M.applyRests(s,p,{long:200,short:100}),true);assert.equal(s.used.i,0);assert.equal(s.used.pact,0);
M.slotChange(s,p,'i',1);
assert.equal(M.applyRests(M.cleanState(s,p),p,{long:200,short:100}),false);
const newer=M.cleanProfile({...p,restSince:300});
assert.equal(M.applyRests(M.cleanState(null,newer),newer,{long:200,short:100}),false);
assert.deepEqual(M.latestRests({a:{kind:'short',completedAt:50},b:{kind:'long',completedAt:60},c:{kind:'bad',completedAt:999}}),{long:60,short:50});

const rain=M.cleanProfile({name:'Rain (раньше Araelion)',className:'Колдун · Ведьмовской клинок',level:4,pools:[{id:'pact',level:2,max:4,reset:'short'}],skills:'Спасброски: Сил −1, Лов +2.\nАкробатика +2; Анализ +2.\nПассивное восприятие 13.\nЯзыки: общий.',features:'Мировоззрение: Законно-нейтральный'});
assert.equal(rain.pools[0].max,4);
assert.equal(M.cleanProfile(rain).pools[0].max,4);
assert.equal(rain.pools[0].shortRecovery,2);
assert.deepEqual(M.splitOverview(rain),{saves:['Сил −1','Лов +2'],skills:['Акробатика +2','Анализ +2'],extra:[],proficiencies:['Языки: общий'],initiative:null,passivePerception:13,alignment:'Законно-нейтральный'});
const rs=M.cleanState(null,rain);rs.used.pact=4;
assert.equal(M.applyRests(rs,rain,{long:0,short:100}),true);assert.equal(rs.used.pact,2);
assert.equal(M.applyRests(rs,rain,{long:0,short:100}),false);assert.equal(rs.used.pact,2);
assert.equal(M.applyRests(rs,rain,{long:0,short:200}),true);assert.equal(rs.used.pact,0);
rs.used.pact=1;M.rest(rs,rain,'short');assert.equal(rs.used.pact,0);
rs.used.pact=4;M.rest(rs,rain,'long');assert.equal(rs.used.pact,0);
const missed=M.cleanState(null,rain);missed.used.pact=4;
const events={a:{kind:'short',completedAt:100},b:{kind:'short',completedAt:200}};
assert.equal(M.applyRests(missed,rain,M.latestRests(events),M.restHistory(events)),true);assert.equal(missed.used.pact,0);
assert.equal(M.applyRests(missed,rain,M.latestRests(events),M.restHistory(events)),false);

for(const [level,base] of [[1,1],[2,2],[4,2],[10,2],[11,3],[16,3],[17,4],[20,4]]){
  const p=M.cleanProfile({name:'Рэйн',className:'Колдун',level,pools:[{id:'pact',level:2,max:4,reset:'short'}]});
  assert.equal(p.pools[0].max,base*2);
  assert.equal(p.pools[0].shortRecovery,base);
  const s=M.cleanState(null,p);s.used.pact=base*2;
  M.rest(s,p,'short');assert.equal(s.used.pact,base);
  M.rest(s,p,'long');assert.equal(s.used.pact,0);
}
const detailed=M.cleanProfile({name:'Rain',className:'Колдун',abilities:{dex:14},skills:'Спасброски: Сил −1, Лов +2.\nНавыки: Магия +0; Акробатика +2; Восприятие +3.\nПассивное восприятие 13. Инициатива +2. Вдохновение отмечено.\nЯзыки: общий.'});
const d=M.splitOverview(detailed);assert.deepEqual(d.skills,['Магия +0','Акробатика +2','Восприятие +3']);assert.equal(d.initiative,2);assert.equal(d.passivePerception,13);assert.deepEqual(d.proficiencies,['Языки: общий']);assert.deepEqual(d.extra,['Вдохновение отмечено']);
assert.equal(M.cleanFeatures({name:'Вениамин',features:'Мрачная жатва.\n\nУточнения по исходному листу:\nЯчейки I: 4, II: 3.'}),'Мрачная жатва.');
assert.equal(M.cleanFeatures({name:'Rain',className:'Колдун',features:'Проклятие ведьмовского клинка.\nИстощение 1: помеха на проверки характеристик. Кости хитов к8, в листе записано, что осталось 0, максимум нужно увеличить до 4.\nПлащ защиты отдан Анмору; свиток проклятья отдан Вениамину.\nВ листе 4 отметки магии договора II; по стандартной таблице колдуна 4-го уровня их 2.'}),'Проклятие ведьмовского клинка.');

assert.deepEqual(M.splitOverview(M.cleanProfile({skills:'Пассивное восприятие 13. Инициатива +2.'})).skills,[]);
assert.deepEqual(M.splitOverview(M.cleanProfile({skills:'Пассивное восприятие 13. Инициатива +2.'})).proficiencies,[]);
