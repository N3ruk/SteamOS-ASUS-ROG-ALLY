import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import fs from 'node:fs';
import ts from 'typescript';

const source=fs.readFileSync(new URL('../src/steam-tdp.ts',import.meta.url),'utf8');
function load(available=true){
  const settings={clientSettings:{steamos_tdp_limit_enabled:true}};
  const calls=[];
  function nativeSetter(key,value){
    // SteamClient.Settings.SetSetting
    calls.push([key,value]);settings.clientSettings[key]=value;
  }
  const context={exports:{},setTimeout,
    require:()=>({findModuleChild:fn=>fn({store:settings,change:nativeSetter})})};
  if(available) context.settingsStore=settings;
  const code=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText;
  vm.runInNewContext(code,context);
  return {api:context.exports,settings,calls};
}
test('Steam switch really disables and re-enables its native TDP setting',async()=>{
  const {api,calls}=load();
  assert.equal(api.nativeTdpAvailable(),true);
  assert.equal(api.nativeTdpEnabled(),true);
  await api.setNativeTdp(false);
  assert.equal(api.nativeTdpEnabled(),false);
  await api.setNativeTdp(true);
  assert.equal(api.nativeTdpEnabled(),true);
  assert.deepEqual(calls,[['steamos_tdp_limit_enabled',false],['steamos_tdp_limit_enabled',true]]);
});
test('reading capability and setting an unchanged native value do not write',async()=>{
  const {api,calls}=load();
  api.nativeTdpAvailable();api.nativeTdpEnabled();await api.setNativeTdp(true);
  assert.equal(calls.length,0);
});
test('missing Steam API refuses TDP changes explicitly',async()=>{
  const {api,calls}=load(false);
  assert.equal(api.nativeTdpAvailable(),false);assert.equal(api.nativeTdpEnabled(),null);
  await assert.rejects(()=>api.setNativeTdp(false),/CPU siguen disponibles/);
  assert.equal(calls.length,0);
});
test('session guard refuses native setter while preparing or resuming',async()=>{
  const {api,calls}=load();
  await assert.rejects(()=>api.setNativeTdp(false,()=>false),/Sesión en transición/);
  assert.equal(calls.length,0);
});
function loadPrivate({field=22001,bridge=true}={}){
  const settings={clientSettings:{steamos_tdp_limit_enabled:true,steamos_tdp_limit:12}};
  const calls=[];
  const data='steamos_tdp_limit_enabled:{n:'+field+',br:k.readBool,bw:R.writeBool};'+
    (bridge?'nk.serializeBinaryToWriter(nk.fromObject(r),n);let i=n.getResultBase64String();return SteamClient.Settings.SetSetting(i)':'');
  const context={exports:{},setTimeout,URL,location:{origin:'https://steamloopback.host'},
    performance:{getEntriesByType:()=>[{name:"https://steamloopback.host/chunk~5ad53110ba.js?contenthash=active"}]}, fetch:async()=>({ok:true,text:async()=>data}),
    btoa:s=>Buffer.from(s,'binary').toString('base64'),settingsStore:settings,
    SteamClient:{Settings:{SetSetting(payload){calls.push(payload);
      settings.clientSettings.steamos_tdp_limit_enabled=!!Buffer.from(payload,'base64').at(-1);}}},
    require:()=>({findModuleChild:()=>undefined})};
  const code=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText;
  vm.runInNewContext(code,context);
  return {api:context.exports,settings,calls};
}
test('verified private bridge toggles only the native Boolean both ways',async()=>{
  const {api,settings,calls}=loadPrivate();
  assert.equal(api.nativeTdpAvailable(),false);
  assert.deepEqual(calls,[]);
  await api.setNativeTdp(false);
  assert.equal(api.nativeTdpAvailable(),true);
  await api.setNativeTdp(true);
  assert.deepEqual(calls,['iN8KAA==','iN8KAQ==']);
  assert.equal(settings.clientSettings.steamos_tdp_limit,12);
});
test('unknown protobuf field or bridge leaves native control untouched',async()=>{
  for(const sample of [{field:22002},{bridge:false}]){
    const {api,calls}=loadPrivate(sample);
    await assert.rejects(()=>api.setNativeTdp(false),/CPU siguen disponibles/);
    assert.deepEqual(calls,[]);
  }
});
test('a session transition during bridge detection aborts before writing',async()=>{
  const {api,calls}=loadPrivate();
  let called=0;
  await assert.rejects(()=>api.setNativeTdp(false,()=>++called===1),/Sesión en transición/);
  assert.deepEqual(calls,[]);
});
