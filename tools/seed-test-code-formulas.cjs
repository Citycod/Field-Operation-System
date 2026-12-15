const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { pathToFileURL } = require('node:url');
const Module = require('node:module');
const builderRequire = Module.createRequire(path.join(__dirname, '../packages/form-builder/package.json'));
const vite = builderRequire.resolve('vite', { paths: [path.dirname(builderRequire.resolve('vitest/package.json'))] });
const { build } = require(require.resolve('esbuild', { paths: [path.dirname(vite)] }));
const { createClient } = require('../apps/web/node_modules/@supabase/supabase-js');
const root = path.resolve(__dirname, '..'), web = path.join(root, 'apps/web');
const env = Object.fromEntries(fs.readFileSync(path.join(root, '.env'), 'utf8').split(/\r?\n/).flatMap(line => { const m=line.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/); return m?[[m[1],m[2].trim().replace(/^['"]|['"]$/g,'')]]:[]; }));
const fixture = JSON.parse(fs.readFileSync(path.join(os.tmpdir(),'fieldops-test-payroll-credentials.json'),'utf8'));
async function main(){
 process.chdir(web);
 const login=createClient(env.NEXT_PUBLIC_SUPABASE_URL,env.NEXT_PUBLIC_SUPABASE_ANON_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
 const {data,error}=await login.auth.signInWithPassword(fixture.credentials.officer); if(error) throw error;
 const userId=data.user.id,org=fixture.organizationId,token=data.session.access_token;
 const result=await build({bundle:true,write:false,platform:'node',format:'cjs',tsconfig:path.join(web,'tsconfig.json'),nodePaths:[path.join(web,'node_modules')],define:{'import.meta.url':JSON.stringify(pathToFileURL(path.join(web,'src/lib/services/custom-code-service.ts')).href)},alias:{'@field/form-engine':path.join(root,'packages/form-engine/src'),'@field/types':path.join(root,'packages/types/src'),'@':path.join(web,'src')},stdin:{contents:"export { FormulaLibraryService } from '@/lib/services/formula-library-service'; export { SupabaseFormulaRepository } from '@/lib/repositories/supabase/supabase-formula-repository'; export { SupabaseMembershipRepository } from '@/lib/repositories/supabase/supabase-membership-repository';",resolveDir:web,loader:'ts'},plugins:[{name:'server-only-stub',setup(b){b.onResolve({filter:/^server-only$/},()=>({path:'stub',namespace:'qa'}));b.onLoad({filter:/.*/,namespace:'qa'},()=>({contents:'export {}',loader:'js'}));}}]});
 const f=path.join(os.tmpdir(),'fieldops-formula-seed.cjs'),m=new Module(f,module);m.filename=f;m.paths=Module._nodeModulePaths(web);m._compile(result.outputFiles[0].text,f);
 const admin=createClient(env.NEXT_PUBLIC_SUPABASE_URL,env.SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
 const repository=new m.exports.SupabaseFormulaRepository(admin);
 const service=new m.exports.FormulaLibraryService(repository,new m.exports.SupabaseMembershipRepository(admin));
 const policy={id:'TEST-formula-decimal-v1',scale:2,significantDigits:40,rounding:'half-even',roundingStage:'result'};
 const definitions=[
  {name:'TEST Gross Salary JS',language:'javascript',source:'function calculate(input) { return new Decimal(input.basic).plus(input.allowances).toFixed(2); }',parameters:[{key:'basic',type:'decimal',required:true},{key:'allowances',type:'decimal',required:true}],inputs:{basic:'60000',allowances:'30000'},expected:'90000.00'},
  {name:'TEST Tax Bands TS',language:'typescript',source:'function calculate(input: { income: string }): string { const x = new Decimal(input.income); const tax = Decimal.min(Decimal.max(x.minus(800000),0),2200000).times("0.15").plus(Decimal.max(x.minus(3000000),0).times("0.18")); return tax.toFixed(2); }',parameters:[{key:'income',type:'decimal',required:true}],inputs:{income:'4000000'},expected:'510000.00'}
 ];
 for(const d of definitions){const existing=(await repository.listDefinitions(org)).find(item=>item.name===d.name);if(existing){const versions=await repository.listVersions(org,existing.id);const published=versions.find(item=>item.status==='published');if(published){console.log(`PASS ${d.language} ${d.name}: already published as ${published.id}`);continue;}const draft=versions.find(item=>item.status==='draft');if(draft){const snapshot=draft.snapshot_jsonb;if(snapshot.code!==d.source||snapshot.codeLanguage!==d.language)throw new Error(`${d.name} already has a different draft; refusing to replace it.`);const tested=await service.testDraftCode(userId,org,draft.id,d.inputs);if(tested.value!==d.expected)throw new Error(`${d.name} expected ${d.expected}, got ${tested.value}`);await service.publish(userId,org,draft.id);console.log(`PASS ${d.language} ${d.name}: existing draft test ${tested.value}; published`);continue;}}const created=await service.create(userId,org,d.name,'TEST only; synthetic demonstration formula',{expression:'',codeLanguage:d.language,code:d.source,parameters:d.parameters,output:{type:'decimal',policy,roundingScope:'form-result'},dependencies:[]});const tested=await service.testDraftCode(userId,org,created.version.id,d.inputs);if(tested.value!==d.expected)throw new Error(`${d.name} expected ${d.expected}, got ${tested.value}`);await service.publish(userId,org,created.version.id);console.log(`PASS ${d.language} ${d.name}: test ${tested.value}; published`);}
}
main().catch(e=>{console.error(e.stack||e.message);process.exitCode=1;});
