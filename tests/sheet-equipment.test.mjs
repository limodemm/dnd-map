import assert from 'node:assert/strict';
import {EQUIPMENT} from '../data/sheet-equipment.mjs';
import {EXTRA_EQUIPMENT} from '../data/sheet-equipment-extra.mjs';
const all=[...EQUIPMENT,...EXTRA_EQUIPMENT];
assert.equal(new Set(all.map(i=>i.id)).size,all.length);
assert.ok(all.length>=1000);
const official=new Set(["Player’s Handbook 2014","Dungeon Master’s Guide 2014","Monster Manual 2014","Xanathar’s Guide to Everything","Mordenkainen’s Tome of Foes","Tasha’s Cauldron of Everything","Fizban’s Treasury of Dragons","The Book of Many Things","Sigil and the Outlands","Bigby Presents: Glory of the Giants","Sword Coast Adventurer’s Guide","Volo’s Guide to Monsters","Eberron: Rising from the Last War","Guildmasters’ Guide to Ravnica","Explorer’s Guide to Wildemount","Mythic Odysseys of Theros","Van Richten’s Guide to Ravenloft","Strixhaven: A Curriculum of Chaos","Astral Adventurer’s Guide","Boo’s Astral Menagerie","Acquisitions Incorporated"]);
for(const i of all){assert.ok(official.has(i.source.split(' · ')[0]),i.source);assert.match(i.source,/ · p\. \d+$/);assert.ok(i.priceSp===null||Number.isFinite(i.priceSp));assert.ok(i.weightLb===null||Number.isFinite(i.weightLb));assert.ok(!('suggestedPriceSp' in i));}
