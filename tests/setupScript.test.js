import test from 'node:test';
import assert from 'node:assert/strict';
import {chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';

const scriptPath=fileURLToPath(new URL('../scripts/setup/unite-setup.sh',import.meta.url));
const script=readFileSync(scriptPath,'utf8');
const nvmrc=readFileSync(new URL('../.nvmrc',import.meta.url),'utf8').trim();

function runSourcedShell(commands,env={}) {
 return spawnSync('bash',['-c',`set --; . "$SETUP_SCRIPT_PATH"; ${commands}`],{
  encoding:'utf8',
  env:{...process.env,SETUP_SCRIPT_PATH:scriptPath,...env}
 });
}

function writeExecutable(path,contents) {
 writeFileSync(path,contents);
 chmodSync(path,0o755);
}

test('setup script --help exits successfully',()=>{
 const result=spawnSync('bash',[scriptPath,'--help'],{encoding:'utf8'});
 assert.equal(result.status,0,result.stderr);
 assert.match(result.stdout,/Unite developer setup/);
});

test('setup script default Node major matches .nvmrc',()=>{
 const match=script.match(/^NODE_MAJOR_DEFAULT=(\d+)$/m);
 assert.ok(match);
 assert.equal(match[1],nvmrc.replace(/^v/,'').split('.')[0]);
});

test('setup script passes bash syntax validation',()=>{
 const result=spawnSync('bash',['-n',scriptPath],{encoding:'utf8'});
 assert.equal(result.status,0,result.stderr);
});

test('GitHub App tokens without user profiles are reported as read-only access',()=>{
 const fakeBin=mkdtempSync(join(tmpdir(),'unite-setup-gh-'));
 const fakeGh=join(fakeBin,'gh');
 const ghLog=join(fakeBin,'gh-calls.log');
 writeExecutable(fakeGh,`#!/bin/sh
case "$1:$2" in
 auth:status)
  printf '%s %s %s\\n' "$3" "$4" "$5" >> "$TEST_GH_LOG"
  if [ "$3:$4:$5" = '--active:--hostname:github.com' ]; then exit 1; fi
  [ "$3:$4" = '--hostname:github.com' ] || exit 2
  exit 0
  ;;
 auth:setup-git) exit 0 ;;
 api:user) printf '%s\\n' '403 Resource not accessible by integration' >&2; exit 1 ;;
 api:repos/Unite-Medical/unite_2_0) printf '%s\\n' "\${TEST_PUSH:-false}"; exit 0 ;;
esac
exit 1
`);
 try {
  const result=runSourcedShell(
   'LOG_FILE=/dev/null; GUI_ENABLED=0; COLOR_ENABLED=0; github_sign_in_step; code=$?; printf "result=%s\\nlogin=%s\\naccess=%s\\n" "$code" "$GITHUB_LOGIN" "$GITHUB_ACCESS"',
   {GH_TOKEN:'test-app-token',TEST_GH_LOG:ghLog,PATH:`${fakeBin}:${process.env.PATH}`}
  );
  assert.equal(result.status,0,result.stderr);
  assert.match(result.stdout,/result=0/);
  assert.match(result.stdout,/login=GitHub token \(no user profile\)/);
  assert.match(result.stdout,/access=read-only/);
  assert.doesNotMatch(result.stdout,/test-app-token/);
  const ghCalls=readFileSync(ghLog,'utf8');
  assert.match(ghCalls,/--active --hostname github\.com/);
  assert.match(ghCalls,/--hostname github\.com/);
  assert.match(script,/if ui_spin 'Check GitHub authentication' gh_authenticated; then/);
  assert.match(script,/if gh_authenticated; then\s+GITHUB_LOGIN=/);
  const pushResult=runSourcedShell(
   'LOG_FILE=/dev/null; GITHUB_ACCESS=$(github_repository_access); printf "access=%s\\n" "$GITHUB_ACCESS"',
   {TEST_PUSH:'true',PATH:`${fakeBin}:${process.env.PATH}`}
  );
  assert.equal(pushResult.status,0,pushResult.stderr);
  assert.match(pushResult.stdout,/access=push/);
 } finally {
  rmSync(fakeBin,{recursive:true,force:true});
 }
});

test('plain-HTTP GitHub origins do not normalize as trusted repository origins',()=>{
 const result=runSourcedShell(
  "printf 'https=%s\\nhttp=%s\\n' " +
  '"$(normalize_origin "https://github.com/Unite-Medical/unite_2_0.git")" ' +
  '"$(normalize_origin "http://github.com/Unite-Medical/unite_2_0.git")"'
 );
 assert.equal(result.status,0,result.stderr);
 assert.match(result.stdout,/https=unite-medical\/unite_2_0/);
 assert.match(result.stdout,/http=http:\/\/github\.com\/unite-medical\/unite_2_0/);
});

test('--yes continues when the global Git identity is unset',()=>{
 const home=mkdtempSync(join(tmpdir(),'unite-setup-identity-'));
 try {
  const result=runSourcedShell(
   'LOG_FILE=/dev/null; GUI_ENABLED=0; COLOR_ENABLED=0; YES=1; STEP_WARNING=0; git_identity_step; code=$?; printf "result=%s warning=%s\\n" "$code" "$STEP_WARNING"',
   {HOME:home,GIT_CONFIG_GLOBAL:join(home,'.gitconfig')}
  );
  assert.equal(result.status,0,result.stderr);
  assert.match(result.stdout,/result=0 warning=1/);
  assert.match(result.stdout,/set later with git config --global user\.name\/user\.email/);
  assert.equal(existsSync(join(home,'.gitconfig')),false);
 } finally {
  rmSync(home,{recursive:true,force:true});
 }
});

test('custom NVM_DIR is used for nvm sourcing and shell startup',()=>{
 const home=mkdtempSync(join(tmpdir(),'unite-setup-custom-nvm-'));
 const defaultHome=mkdtempSync(join(tmpdir(),'unite-setup-default-nvm-'));
 const nvmDir=join(home,'custom $ nvm`"\\dir');
 mkdirSync(nvmDir);
 writeFileSync(join(nvmDir,'nvm.sh'),"nvm() { printf 'custom nvm\\n'; }\n");
 try {
  const result=runSourcedShell(
   'LOG_FILE=/dev/null; OS_KIND=linux; SHELL=/bin/bash; source_nvm; nvm; ensure_shell_block; printf "nvm_dir=%s\\n" "$UNITE_NVM_DIR"',
   {HOME:home,NVM_DIR:nvmDir}
  );
  assert.equal(result.status,0,result.stderr);
  assert.match(result.stdout,/custom nvm/);
  assert.ok(result.stdout.includes(`nvm_dir=${nvmDir}`));
  const shellRc=readFileSync(join(home,'.bashrc'),'utf8');
  const escapedNvmDir=nvmDir.replace(/\\/g,'\\\\').replace(/"/g,'\\"').replace(/\$/g,'\\$').replace(/`/g,'\\`');
  assert.ok(shellRc.includes(`export NVM_DIR="\${NVM_DIR:-${escapedNvmDir}}"`));
  assert.match(shellRc,/\[ -s "\$NVM_DIR\/nvm\.sh" \] && \. "\$NVM_DIR\/nvm\.sh"/);
  const defaultResult=runSourcedShell(
   'LOG_FILE=/dev/null; OS_KIND=linux; SHELL=/bin/bash; ensure_shell_block',
   {HOME:defaultHome,NVM_DIR:join(defaultHome,'.nvm')}
  );
  assert.equal(defaultResult.status,0,defaultResult.stderr);
  const defaultRc=readFileSync(join(defaultHome,'.bashrc'),'utf8');
  assert.match(defaultRc,/export NVM_DIR="\$\{NVM_DIR:-\$HOME\/\.nvm\}"/);
 } finally {
  rmSync(home,{recursive:true,force:true});
  rmSync(defaultHome,{recursive:true,force:true});
 }
});

test('an already-installed nvm Node version becomes the default',()=>{
 const home=mkdtempSync(join(tmpdir(),'unite-setup-nvm-default-'));
 const fakeBin=join(home,'bin');
 const nvmDir=join(home,'nvm');
 const nvmLog=join(home,'nvm.log');
 mkdirSync(fakeBin);
 mkdirSync(nvmDir);
 writeFileSync(join(nvmDir,'nvm.sh'),`nvm() {
  printf 'nvm=%s\\n' "$*" >> "$TEST_NVM_LOG"
  case "$1" in
   version) printf 'v24.23.0\\n' ;;
  esac
}
`);
 writeExecutable(join(fakeBin,'node'),`#!/bin/sh
case "$1" in
 -p) printf '24\\n' ;;
 --version) printf 'v24.23.0\\n' ;;
esac
`);
 try {
  const result=runSourcedShell(
   'LOG_FILE=/dev/null; GUI_ENABLED=0; COLOR_ENABLED=0; OS_KIND=linux; SHELL=/bin/bash; node_step; printf "result=%s\\n" "$?"',
   {HOME:home,NVM_DIR:nvmDir,TEST_NVM_LOG:nvmLog,PATH:`${fakeBin}:${process.env.PATH}`}
  );
  assert.equal(result.status,0,result.stderr);
  assert.match(result.stdout,/result=0/);
  const nvmLogContents=readFileSync(nvmLog,'utf8');
  assert.match(nvmLogContents,/nvm=use 24/);
  assert.match(nvmLogContents,/nvm=alias default 24/);
 } finally {
  rmSync(home,{recursive:true,force:true});
 }
});

test('an unrelated working-directory nvmrc does not override the project default',()=>{
 const home=mkdtempSync(join(tmpdir(),'unite-setup-unrelated-nvmrc-'));
 const fakeBin=join(home,'bin');
 const nvmDir=join(home,'nvm');
 const unrelated=join(home,'unrelated');
 const nvmLog=join(home,'nvm.log');
 mkdirSync(fakeBin);
 mkdirSync(nvmDir);
 mkdirSync(unrelated);
 writeFileSync(join(unrelated,'.nvmrc'),'18\n');
 writeFileSync(join(nvmDir,'nvm.sh'),`nvm() {
  printf 'nvm=%s\\n' "$*" >> "$TEST_NVM_LOG"
  case "$1" in
   version) printf 'v24.23.0\\n' ;;
  esac
}
`);
 writeExecutable(join(fakeBin,'node'),`#!/bin/sh
case "$1" in
 -p) printf '24\\n' ;;
 --version) printf 'v24.23.0\\n' ;;
esac
`);
 try {
  const result=runSourcedShell(
   'REPO_ROOT="$HOME/project"; cd "$HOME/unrelated"; LOG_FILE=/dev/null; GUI_ENABLED=0; COLOR_ENABLED=0; OS_KIND=linux; SHELL=/bin/bash; node_step',
   {HOME:home,NVM_DIR:nvmDir,TEST_NVM_LOG:nvmLog,PATH:`${fakeBin}:${process.env.PATH}`}
  );
  assert.equal(result.status,0,result.stderr);
  const nvmLogContents=readFileSync(nvmLog,'utf8');
  assert.match(nvmLogContents,/nvm=version 24/);
  assert.doesNotMatch(nvmLogContents,/nvm=version 18/);
 } finally {
  rmSync(home,{recursive:true,force:true});
 }
});

test('run_logged executes the command after its log label',()=>{
 const home=mkdtempSync(join(tmpdir(),'unite-setup-run-logged-'));
 const logPath=join(home,'setup.log');
 try {
  const result=runSourcedShell(
   'LOG_FILE="$HOME/setup.log"; run_logged "Git identity" git config --global user.name "Unite Setup Test"; code=$?; printf "result=%s name=%s\\n" "$code" "$(git config --global --get user.name)"',
   {HOME:home,GIT_CONFIG_GLOBAL:join(home,'.gitconfig')}
  );
  assert.equal(result.status,0,result.stderr);
  assert.match(result.stdout,/result=0 name=Unite Setup Test/);
  assert.match(readFileSync(logPath,'utf8'),/Running Git identity\./);
 } finally {
  rmSync(home,{recursive:true,force:true});
 }
});

test('Gum input and selection output remain visible while capturing answers',()=>{
 const result=runSourcedShell(`
  gum() {
   case "$1" in
    input) printf 'typed value'; printf 'input prompt visible\\n' >&2 ;;
    choose) printf 'selected repo'; printf 'menu visible\\n' >&2 ;;
    *) return 1 ;;
   esac
  }
  LOG_FILE=/dev/null
  GUI_ENABLED=1
  YES=0
  ui_input 'Input prompt' 'default'
  printf 'input=%s\\n' "$UI_SELECTION"
  ui_choose_multi 'Choose a repo' 'repo-a' 'repo-a' 'repo-b'
  printf 'choice=%s\\n' "$UI_SELECTION"
 `);
 assert.equal(result.status,0,result.stderr);
 assert.match(result.stdout,/input=typed value/);
 assert.match(result.stdout,/choice=selected repo/);
 assert.match(result.stderr,/input prompt visible/);
 assert.match(result.stderr,/menu visible/);
});

test('repository picker labels omit empty descriptions, truncate to 50 characters, and parse names',()=>{
 const result=runSourcedShell(
  "empty=$(repo_choice_label 'unite_2_0' '' public); " +
  "long=$(repo_choice_label 'tjs-project-2' 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' private); " +
  "printf 'empty=%s\\nlong=%s\\nempty-name=%s\\nlong-name=%s\\nunknown-name=%s\\n' " +
  '"$empty" "$long" "$(repo_name_from_label "$empty")" "$(repo_name_from_label "$long")" ' +
  '"$(repo_name_from_label "fallback-repo (unknown)")"'
 );
 assert.equal(result.status,0,result.stderr);
 assert.match(result.stdout,/empty=unite_2_0 \(public\)/);
 assert.match(result.stdout,/long=tjs-project-2 — a{49}… \(private\)/);
 assert.match(result.stdout,/empty-name=unite_2_0/);
 assert.match(result.stdout,/long-name=tjs-project-2/);
 assert.match(result.stdout,/unknown-name=fallback-repo/);
});

test('repository picker instructions and confirm fallback match Gum 0.17',()=>{
 assert.match(script,/ui_choose_multi 'Choose repositories \(x to toggle, Enter to confirm\)'/);
 const fallbackStyles=script.match(/--unselected\.background '237' --unselected\.foreground '252'/g)||[];
 assert.equal(fallbackStyles.length,2);
});

test('failed setup summaries show skipped steps and a step-specific next action',()=>{
 const home=mkdtempSync(join(tmpdir(),'unite-setup-summary-'));
 try {
  const result=runSourcedShell(
   "LOG_FILE=/dev/null; REPO_BASE_DIR=\"$HOME/Unite\"; GUI_ENABLED=0; COLOR_ENABLED=0; " +
   "STEP_STATUS=('✓' '✓' '✗'); FAILED_STEP_INDEX=2; " +
   "GITHUB_LOGIN='GitHub token (no user profile)'; GITHUB_ACCESS=read-only; " +
   "get_gh_version() { printf '2.103.3'; }; build_summary; printf '%s\\n' \"$SUMMARY_TEXT\"",
   {HOME:home}
  );
  assert.equal(result.status,0,result.stderr);
  assert.match(result.stdout,/– Git identity — skipped/);
  assert.match(result.stdout,/Next: Run gh auth login \(or set GH_TOKEN\), then rerun this script\./);
  assert.match(result.stdout,/Guide:\nhttps:\/\/github\.com\/Unite-Medical\/unite_2_0/);
 } finally {
  rmSync(home,{recursive:true,force:true});
 }
});

test('summaries use the local developer guide path for a cloned repository',()=>{
 const home=mkdtempSync(join(tmpdir(),'unite-setup-local-guide-'));
 const repoPath=join(home,'Unite','unite_2_0');
 try {
  mkdirSync(repoPath,{recursive:true});
  const result=runSourcedShell(
   'LOG_FILE=/dev/null; GUI_ENABLED=0; COLOR_ENABLED=0; REPO_BASE_DIR="$HOME/Unite"; ' +
   "REPO_NAMES=(unite_2_0); REPO_BRANCHES=(main); REPO_STATES=('cloned on main'); " +
   'REPO_PATHS=("$HOME/Unite/unite_2_0"); get_gh_version() { printf "2.103.3"; }; ' +
   'build_summary; printf "%s\\n" "$SUMMARY_TEXT"',
   {HOME:home}
  );
  assert.equal(result.status,0,result.stderr);
  assert.ok(result.stdout.includes(`Guide:\n${join(repoPath,'docs','DEVELOPER-SETUP.md')}`));
  assert.doesNotMatch(result.stdout,/https:\/\/github\.com\/Unite-Medical\/unite_2_0/);
 } finally {
  rmSync(home,{recursive:true,force:true});
 }
});

test('plain summary borders retain their accent after inline color resets',()=>{
 const result=runSourcedShell(
  "COLOR_ENABLED=1; GUI_ENABLED=0; ansi_green=$(printf '\\033[38;2;63;166;138m'); " +
  "ansi_reset=$(printf '\\033[0m'); text=$(printf '%sStatus%s' \"$ansi_green\" \"$ansi_reset\"); " +
  'ui_box "$text"'
 );
 const green='\u001b[38;2;63;166;138m';
 const reset='\u001b[0m';
 assert.equal(result.status,0,result.stderr);
 assert.ok(result.stdout.includes(`${green}  │${reset}`));
 const textLine=result.stdout.split('\n').find((line)=>line.includes('Status'));
 const ansiColor=new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`,'g');
 assert.equal(Array.from(textLine.replace(ansiColor,'')).length,76);
});

test('failure log tail uses the styled label',()=>{
 const home=mkdtempSync(join(tmpdir(),'unite-setup-log-'));
 const logPath=join(home,'setup.log');
 try {
  writeFileSync(logPath,'first line\nlast line\n');
  const result=runSourcedShell(
   'LOG_FILE="$HOME/setup.log"; GUI_ENABLED=0; COLOR_ENABLED=0; show_log_tail',
   {HOME:home}
  );
  assert.equal(result.status,0,result.stderr);
  assert.match(result.stderr,/Last lines of the log:/);
  assert.match(result.stderr,/last line/);
 } finally {
  rmSync(home,{recursive:true,force:true});
 }
});

test('a failed fast-forward is a warning and leaves dependencies disabled',()=>{
 const home=mkdtempSync(join(tmpdir(),'unite-setup-diverged-'));
 const fakeBin=join(home,'bin');
 const repoPath=join(home,'Unite','unite_2_0');
 mkdirSync(join(repoPath,'.git'),{recursive:true});
 mkdirSync(fakeBin);
 writeExecutable(join(fakeBin,'git'),`#!/bin/sh
if [ "$1" = "-C" ]; then shift 2; fi
case "$1:$2:$3:$4" in
 remote:get-url:origin:) printf '%s\\n' 'https://github.com/Unite-Medical/unite_2_0.git' ;;
 fetch:origin::) exit 0 ;;
 branch:--show-current::) printf 'main\\n' ;;
 status:--porcelain::) exit 0 ;;
 symbolic-ref:--quiet:--short:refs/remotes/origin/HEAD) printf 'origin/main\\n' ;;
 pull:--ff-only:origin:main) exit 1 ;;
 rev-list:--count:origin/main..HEAD:) printf '1\\n' ;;
 *) printf 'unexpected fake git call\\n' >&2; exit 99 ;;
esac
`);
 try {
  const result=runSourcedShell(
   'LOG_FILE=/dev/null; GUI_ENABLED=0; COLOR_ENABLED=0; REPO_BASE_DIR="$HOME/Unite"; REPOS_OVERRIDE=unite_2_0; repo_step; repo_code=$?; dependencies_step; dependency_code=$?; printf "repo=%s state=%s ready=%s warning=%s dependencies=%s\\n" "$repo_code" "${REPO_STATES[0]}" "${REPO_READY[0]}" "$STEP_WARNING" "$dependency_code"',
   {HOME:home,PATH:`${fakeBin}:${process.env.PATH}`}
  );
  assert.equal(result.status,0,result.stderr);
  assert.match(result.stdout,/unite_2_0: can't fast-forward \(local commits\); left untouched/);
  assert.match(result.stdout,/repo=0 state=can't fast-forward \(local commits\); left untouched ready=0 warning=1 dependencies=0/);
 } finally {
  rmSync(home,{recursive:true,force:true});
 }
});

test('npm setup reuses the matching Unite checkout path for repo work and summary',()=>{
 const home=mkdtempSync(join(tmpdir(),'unite-setup-reuse-'));
 const fakeBin=join(home,'bin');
 const repoPath=join(home,'workspace with spaces','unite-2-0');
 const pathLog=join(home,'paths.log');
 mkdirSync(join(repoPath,'.git'),{recursive:true});
 mkdirSync(join(repoPath,'node_modules'),{recursive:true});
 mkdirSync(fakeBin);
 writeFileSync(join(repoPath,'package-lock.json'),'{}\n');
 writeExecutable(join(fakeBin,'git'),`#!/bin/sh
if [ "$1" = "--version" ]; then printf 'git version 2.43.0\\n'; exit 0; fi
if [ "$1" = "-C" ]; then repo_path=$2; shift 2; else repo_path=$PWD; fi
case "$1:$2:$3:$4" in
 remote:get-url:origin:) printf '%s\\n' 'https://github.com/Unite-Medical/unite_2_0.git' ;;
 fetch:origin::) printf 'fetch=%s\\n' "$repo_path" >> "$TEST_PATH_LOG" ;;
 branch:--show-current::) printf 'main\\n' ;;
 status:--porcelain::) exit 0 ;;
 symbolic-ref:--quiet:--short:refs/remotes/origin/HEAD) printf 'origin/main\\n' ;;
 pull:--ff-only:origin:main) printf 'pull=%s\\n' "$repo_path" >> "$TEST_PATH_LOG" ;;
 *) printf 'unexpected fake git call\\n' >&2; exit 99 ;;
esac
`);
 writeExecutable(join(fakeBin,'npm'),`#!/bin/sh
printf 'npm=%s:%s\\n' "$PWD" "$*" >> "$TEST_PATH_LOG"
`);
 try {
  const result=runSourcedShell(
   'REPO_ROOT="$HOME/workspace with spaces/unite-2-0"; YES=1; REPOS_OVERRIDE=unite_2_0; LOG_FILE=/dev/null; GUI_ENABLED=0; COLOR_ENABLED=0; ' +
   'repo_step; dependencies_step; build_summary; ' +
   'printf "base=%s\\npath=%s\\nreuse=%s\\n%s\\n" "$REPO_BASE_DIR" "${REPO_PATHS[0]}" "$REPO_ROOT_REUSE" "$SUMMARY_TEXT"',
   {HOME:home,TEST_PATH_LOG:pathLog,PATH:`${fakeBin}:${process.env.PATH}`}
  );
  assert.equal(result.status,0,result.stderr);
  assert.match(result.stdout,/reuse=1/);
  assert.ok(result.stdout.includes(`base=${join(home,'workspace with spaces')}`));
  assert.ok(result.stdout.includes(`path=${repoPath}`));
  assert.ok(result.stdout.includes(`Path: ${repoPath}`));
  assert.ok(result.stdout.includes(`Next: cd ${repoPath.replace(/ /g,'\\ ')} && npm run dev`));
  assert.ok(result.stdout.includes(`Guide:\n${repoPath}/docs/DEVELOPER-SETUP.md`));
  const pathLogContents=readFileSync(pathLog,'utf8');
  assert.match(pathLogContents,new RegExp(`fetch=${repoPath}`));
  assert.match(pathLogContents,new RegExp(`pull=${repoPath}`));
  assert.match(pathLogContents,new RegExp(`npm=${repoPath}:install --no-audit --no-fund`));
 } finally {
  rmSync(home,{recursive:true,force:true});
 }
});

test('the banner embeds nine rows of 28 half-block cells',()=>{
 const rows=[...script.matchAll(/^ {4}'([ ▀▄█]+)'$/gm)].map((match)=>match[1]);
 assert.equal(rows.length,9);
 assert.ok(rows.every((row)=>Array.from(row).length===28));
 assert.ok(rows.every((row)=>/^[ ▀▄█]+$/.test(row)));
});

test('the logo stays intact when the terminal locale cannot split Unicode cells',()=>{
 const result=runSourcedShell('LOG_FILE=/dev/null; GUI_ENABLED=0; COLOR_ENABLED=0; ui_header',{LC_ALL:'C'});
 assert.equal(result.status,0,result.stderr);
 assert.match(result.stdout,/\n {11}▄███▄▄ {2}▄█████▄ {2}\n/);
});
