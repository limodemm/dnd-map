import assert from 'node:assert/strict';
import {EQUIPMENT} from '../data/sheet-equipment.mjs';
import {EXTRA_EQUIPMENT} from '../data/sheet-equipment-extra.mjs';
const all=[...EQUIPMENT,...EXTRA_EQUIPMENT];
assert.equal(new Set(all.map(i=>i.id)).size,all.length);
assert.ok(all.length>=1321);
const official=new Set(["Книга игрока (PHB, 2014)","Руководство мастера (DMG, 2014)","Бестиарий (MM, 2014)","Руководство Занатара обо всём (XGE)","Том Морденкайнена о врагах (MTF)","Котёл Таши со всякой всячиной (TCE)","Сокровищница драконов Фицбана (FTD)","Книга многих вещей (BMT)","Сигил и Внешние Земли (SatO)","Триумф великанов (BGG)","Путеводитель приключенца по Побережью Мечей (SCAG)","Справочник Воло по монстрам (VGM)","Эберрон: Восстание из Последней войны (ERLW)","Руководство гильдмастера по Равнике (GGR)","Путеводитель исследователя по Уайлдмаунту (EGW)","Мифические одиссеи Тероса (MOT)","Руководство Ван Рихтена по Равенлофту (VRGR)","Стриксхейвен: Учебная программа хаоса (SCC)","Руководство астрального приключенца (AAG)","Астральный зверинец Бу (BAM)","Корпорация «Приобретения» (AI)"]);
for(const i of all){assert.ok(official.has(i.source.split(' · ')[0]),i.source);assert.match(i.source,/ · с\. \d+$/u);assert.match(i.name,/[А-Яа-яЁё]/u);assert.ok(i.priceSp===null||Number.isFinite(i.priceSp));assert.ok(i.weightLb===null||Number.isFinite(i.weightLb));assert.ok(!('suggestedPriceSp' in i));}
assert.ok(all.some(i=>i.name==='Кинжал +1'&&i.source.includes('DMG')));

import {replacementReference,parseItemNumber} from '../src/sheet-item-values.mjs';
const key=all.find(i=>i.id==='official-xge-mystery-key');
assert.equal(key.name,'Таинственный ключ');assert.match(key.details,/5%/);assert.equal(key.priceSp,null);
const smoke={id:'a',name:'Дымящийся плащ'},old={id:'b',name:'Развевающийся плащ',weightLb:2,priceSp:750};
assert.deepEqual(replacementReference(smoke,{inventory:[]},{inventory:[old]}),{weightLb:2,priceSp:750});
assert.deepEqual(replacementReference(smoke,{inventory:[{...old,priceSp:900}]},{inventory:[old]}),{weightLb:2,priceSp:900});
assert.equal(replacementReference(smoke,{inventory:[{...old,priceSp:null}]},{inventory:[]}),null);
assert.equal(replacementReference({name:'Другой плащ'},{inventory:[old]},null),null);
assert.equal(parseItemNumber('0',100),0);assert.equal(parseItemNumber('1,5',100),1.5);assert.equal(parseItemNumber('',100),null);assert.throws(()=>parseItemNumber('-1',100));assert.throws(()=>parseItemNumber('101',100));

import {campaignCatalog,magicValue} from '../src/sheet-magic-values.mjs';
assert.ok(campaignCatalog(all).some(i=>i.id==='official-xge-mystery-key'));
assert.ok(!campaignCatalog(all).some(i=>i.source.includes('(ERLW)')));
assert.equal(campaignCatalog(all,true).length,all.length);
assert.deepEqual([magicValue({name:'Плащ',details:'Редкость: Обычный'}).minGp,magicValue({name:'Плащ',details:'Редкость: Обычный'}).maxGp],[50,100]);
assert.equal(magicValue({name:'Дымящийся плащ'},all).minGp,50);
assert.equal(magicValue({name:'Таинственный ключ'},all).minGp,25);
assert.equal(magicValue({name:'Свиток заклинания',details:'Редкость: Редкий'}).maxGp,2500);
assert.equal(magicValue({name:'Артефакт',details:'Редкость: Артефакт'}).minGp,null);
assert.equal(magicValue({name:'Верёвка'}),null);
assert.ok(campaignCatalog(all).filter(i=>i.details.includes('Редкость:')).every(i=>magicValue(i)?.label));
