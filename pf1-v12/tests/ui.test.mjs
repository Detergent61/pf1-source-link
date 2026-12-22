import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const fv=process.env.FOUNDRY_APP ?? path.join(process.env.LOCALAPPDATA,"Programs/Foundry Virtual Tabletop/resources/app");
const sys=process.env.PF1_V12_SYSTEM ?? path.join(process.env.LOCALAPPDATA,"FoundryVTT/Data/systems/pf1");
const require=createRequire(path.join(fv,"package.json"));
const hb=require("handlebars").create(), {parseDocument}=require("htmlparser2");
const strings=JSON.parse(fs.readFileSync(new URL("../lang/en.json",import.meta.url))).PF1SourceLink;
const loc=k=>{const text=strings[k.split(".").pop()]; assert.ok(text,k);return text;};
hb.registerHelper("localize",loc);
hb.registerHelper("checked",v=>v?"checked":"");
hb.registerHelper("selectOptions",(choices,options)=>new hb.SafeString(Object.entries(choices).map(([k,v])=>
  '<option value="'+k+'" '+(k===options.hash.selected?"selected":"")+'>'+hb.escapeExpression(v)+'</option>').join("")));
const template=hb.compile(fs.readFileSync(new URL("../template/controls.hbs",import.meta.url),"utf8"));
const hooks={};
const actors=[];
let last, confirm=false, writes=0;
class App {
  async _prepareContext() {return {}}
  async render(){last=this;this.html=template(await this._prepareContext({}));return this;}
  _onClose(){}
}
globalThis._del=Symbol("delete");
globalThis.game={actors:{contents:actors},user:{isGM:true},modules:new Map(),i18n:{localize:loc,format:loc}};
globalThis.Hooks={on:(k,f)=>hooks[k]=f};
globalThis.foundry={utils:{fromUuidSync:id=>actors.find(a=>a.uuid===id)},applications:{
  api:{ApplicationV2:App,HandlebarsApplicationMixin:c=>c,DialogV2:{confirm:async()=>confirm}},
  handlebars:{renderTemplate:async(k,ctx)=>template(ctx)}
}};
const {registerUI}=await import("../ui.mjs");
registerUI();
function actor(name) {
  const a={id:name,uuid:"Actor."+name,name,type:"npc",documentName:"Actor",isOwner:true,flags:{},
    async update(update,options) {
      const v=update.flags["pf1-source-link"].sourceActor;
      if(v===_del) delete this.flags["pf1-source-link"];
      else this.flags["pf1-source-link"]={sourceActor:v};
      this.lastOptions=options;
      writes++;
    }};
  actors.push(a);
  return a;
}
const checkSettings=fs.readFileSync(path.join(sys,"templates/actors/character-settings.hbs"),"utf8");
const checkItem=fs.readFileSync(path.join(sys,"templates/items/tabs/common-advanced-tab.hbs"),"utf8");
assert.match(checkSettings,/fieldset class="misc-settings"/);
assert.match(checkItem,/section class="tab advanced .*data-tab="advanced"/);
function controls(doc) {
  const nodes=new Map();
  const panel={
    querySelector(sel){
      if(!nodes.has(sel))nodes.set(sel,{actions:{},addEventListener(ev,fn){this.actions[ev]=fn}});
      return nodes.get(sel);
    },
    remove(){container.count--}
  };
  const container={count:0,querySelector:()=>container.count?panel:null,
    insertAdjacentHTML(pos,html){this.html=html;this.count++;this.lastElementChild=panel}};
  const root={contains:()=>true,querySelector:s=>s===".misc-settings"?{parentElement:container}:container};
  const app={document:doc,isEditable:true,setPosition(){}};
  const show=()=>hooks[doc.documentName==="Actor"?"renderCharacterSettingsPF":"renderItemSheetPF"](app,root);
  return {container,root,show,panel,click:s=>nodes.get(s).actions.click(),change:(s,v)=>nodes.get(s).actions.change({
    currentTarget:{checked:v},stopPropagation(){}
  })};
}
const host=actor("host"),master=actor("Master"),ai=actor("AI");
ai.type="pf1-ai.ai";
const view=controls(host);
await view.show(); await view.show();
assert.equal(view.container.count,1);
assert.match(view.container.html,/@_source/);
assert.match(view.container.html,/sl-aggregate"\s*disabled/);
assert.equal(parseDocument(view.container.html).children.filter(c=>c.type==="tag").length,1);
await view.click(".sl-configure");
const picker=last;
await view.click(".sl-configure");
assert.equal(last,picker);
assert.ok(!picker.html.includes('value="Actor.host"'));
const listeners={};
const root={querySelector:s=>({addEventListener:(ev,fn)=>listeners[s+ev]=fn}),addEventListener:(ev,fn)=>listeners[ev]=fn};
App.prototype._onRender=async()=>{};
picker.element={querySelector:()=>root};
await picker._onRender({editable:true},{});
await listeners[".sl-actorschange"]({target:{value:master.uuid}});
assert.equal(host.flags["pf1-source-link"].sourceActor.uuid,master.uuid);
await view.show();
await view.change(".sl-familiar",true);
assert.equal(host.flags["pf1-source-link"].sourceActor.familiar,true);
assert.equal(host.flags["pf1-source-link"].sourceActor.aggregate,false);
host.flags["pf1-source-link"].sourceActor={uuid:ai.uuid,aggregate:true};
const before=writes;
await view.show();
assert.match(view.container.html,/Aggregate is paused/);
await view.change(".sl-aggregate",false);
assert.equal(writes,before);
assert.equal(host.flags["pf1-source-link"].sourceActor.aggregate,true);
confirm=true;
await view.change(".sl-aggregate",false);
assert.equal(host.lastOptions.pf1SourceLinkRemoveAggregate,true);
await listeners[".sl-clearclick"]();
assert.equal(host.flags["pf1-source-link"],undefined);
const item=controls({documentName:"Item",isOwner:true,name:"item",flags:{}});
await item.show();
assert.match(item.container.html,/@item\._source/);
assert.doesNotMatch(item.container.html,/sl-familiar|sl-aggregate/);
console.log("PASS settings, Advanced, picker, familiar toggle, paused AI, cancellation and explicit unlink with Foundry Handlebars");
