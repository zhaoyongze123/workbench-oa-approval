import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawnSync } from 'node:child_process';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const sha = args[1];
if (args[0] !== '--sha' || !/^[a-f0-9]{40}$/.test(sha ?? '') ||
    args.length > 3 || (args[2] && args[2] !== '--headed')) throw new Error('Usage: npm run ace:acceptance -- --sha <full reviewed SHA> [--headed]');
if (!['linux','darwin'].includes(process.platform)) throw new Error('Use an isolated POSIX worktree');
const git = (...values) => execFileSync('git',values,{cwd:root,encoding:'utf8'}).trim();
if (git('rev-parse','HEAD') !== sha) throw new Error('Checkout differs from locked candidate SHA');
if (!fs.statSync(path.join(root,'.git')).isFile()) throw new Error('Use a separate git worktree, not the primary checkout');
if (git('status','--porcelain','--untracked-files=normal')) throw new Error('Acceptance requires a clean worktree');
const port = Number(process.env.OA_E2E_PORT ?? 3109);
if (!Number.isInteger(port) || port < 1 || port > 65535 || port === 3108) throw new Error('Invalid isolated E2E port');
const evidence = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),'oa-ace-acceptance-'));
const runtime = fs.mkdtempSync(path.join(evidence,'runtime-'));
const env = Object.fromEntries(Object.entries(process.env).filter(([key])=>!(/^(OA_|WORKBENCH_|WB_)/.test(key) || ['PORT','HOST','NODE_ENV','DATABASE_URL','TMPDIR','TEMP','TMP'].includes(key))));
Object.assign(env,{TMPDIR:runtime,TMP:runtime,TEMP:runtime,OA_E2E_PORT:String(port)});
const report = {sha,mode:'local-synthetic',startedAt:new Date().toISOString(),steps:[],platform:'not_run',independentReview:'not_run',localGates:'incomplete',runtimeRemoved:false};
const writeReport = () => fs.writeFileSync(path.join(evidence,'acceptance.json'),JSON.stringify(report,null,2)+'\n');
const run = (program,params) => {
  const label = [program,...params].join(' ');
  console.log('\n[ACE]', label);
  const result = spawnSync(program,params,{cwd:root,env,stdio:'inherit'});
  report.steps.push({label,exitCode:result.status ?? 1});
  writeReport();
  if (result.error || result.status !== 0) throw new Error('Gate failed: '+label);
};
try {
  run('npm',['ci']);
  run('npm',['--prefix','frontend','ci']);
  for(const task of ['lint','lint:arch','lint:deadcode','typecheck','build','test']) run('npm',['run',task]);
  run(process.execPath,['scripts/export-contract.mjs','--output',path.join(evidence,'oa-contract.json')]);
  run(process.execPath,['scripts/build-app-zip.mjs','--output',path.join(evidence,'OA_Approval_app_v1.0.0.zip')]);
  for(const task of ['lint:code','lint:design','typecheck','build','build-storybook']) run('npm',['--prefix','frontend','run',task]);
  run('npx',['--no-install','playwright','install','chromium']);
  run('npm',['run','ux:acceptance','--','--all',...(args[2]?['--headed']:[])]);
  for(const dataset of ['tasks.v1.json','tasks.extension.v1.json']) run(process.execPath,['scripts/agent-evaluation.mjs','test/fixtures/agent-evaluation/'+dataset]);
  if (git('rev-parse','HEAD') !== sha || git('status','--porcelain','--untracked-files=normal')) throw new Error('Checkout changed during acceptance');
  report.localGates='passed';
} catch(error) {
  report.localGates='failed';
  console.error(error.message);
  process.exitCode=1;
} finally {
  fs.rmSync(runtime,{recursive:true,force:true});
  report.runtimeRemoved=!fs.existsSync(runtime);
  report.finishedAt=new Date().toISOString();
  writeReport();
  console.log('Local evidence:',evidence);
  console.log('Real Workbench sessions, upstream file delivery, independent review and manual UX acceptance are NOT certified by this command.');
}
