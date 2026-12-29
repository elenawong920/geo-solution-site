#!/usr/bin/env node
/* ============================================================
   把站点推送到 GitHub Pages 仓库
   ------------------------------------------------------------
   用法：
     node tools/push-github.js
   环境变量（都有默认值，可覆盖）：
     GH_REPO    默认 elenawong920/geo-solution-site
     GH_BRANCH  默认 main
     GH_SSH_KEY 默认 ~/.ssh/id_ed25519_geo_site（不存在则回退 id_ed25519）

   前提：本机已有一把注册到 GitHub 账号的 SSH 密钥
        （可用 `ssh -T git@github.com` 验证）。

   脚本做的事：
     1. 克隆仓库到临时目录
     2. 用本地 geo-site/ 的文件覆盖（.DS_Store 等杂项自动排除）
     3. 提交并推送
     4. 提示 Pages 重建时间
   ============================================================ */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const REPO = process.env.GH_REPO || 'elenawong920/geo-solution-site';
const BRANCH = process.env.GH_BRANCH || 'main';
/* 优先用本仓库专用密钥，回退到默认密钥 */
const KEY = process.env.GH_SSH_KEY ||
  (fs.existsSync(path.join(os.homedir(), '.ssh', 'id_ed25519_geo_site'))
    ? path.join(os.homedir(), '.ssh', 'id_ed25519_geo_site')
    : path.join(os.homedir(), '.ssh', 'id_ed25519'));
const SRC = path.resolve(__dirname, '..');

/* 站点里要同步的文件（与仓库结构一一对应） */
const ITEMS = [
  'index.html', 'overseas.html', 'insight.html', 'pharma.html',
  'insurance.html', 'tourism.html', 'industrial.html', 'appliance.html',
  'beauty.html', 'platform.html', 'api.html', 'chatgpt-ads.html', 'education.html',
  'local.html', 'fmcg.html', 'xiaohongshu.html', 'automotive.html', '.nojekyll',
  'README.md', '微信打开方案.md',
  'assets', 'tools'
];

function run(cmd, args, opts) {
  return execFileSync(cmd, args, Object.assign({ encoding: 'utf8', stdio: 'pipe' }, opts || {}));
}

function step(msg) { console.log('· ' + msg); }
function ok(msg) { console.log('✓ ' + msg); }

/* ---- 0. 前置检查 ---- */
if (!fs.existsSync(KEY)) {
  console.error(`✗ 找不到 SSH 私钥：${KEY}`);
  console.error('  如果你的密钥在别处，用 GH_SSH_KEY=/path/to/key 指定');
  process.exit(1);
}

console.log('检查 GitHub SSH 连接…');
/* 注意：GitHub 不提供 shell，认证成功时 ssh 的退出码仍是 1，
   所以必须看输出文本，不能只看退出码 */
let authOut = '';
try {
  authOut = run('ssh', ['-o', 'StrictHostKeyChecking=no', '-o', 'BatchMode=yes',
    '-o', 'ConnectTimeout=10', '-i', KEY, '-T', 'git@github.com'],
    { stdio: ['pipe', 'pipe', 'pipe'] });
} catch (e) {
  authOut = ((e.stdout || '') + '\n' + (e.stderr || '')).toString();
}
authOut = authOut.trim();
if (/successfully authenticated/i.test(authOut)) {
  ok(authOut.split('\n')[0]);
} else {
  console.error('✗ SSH 认证失败');
  if (/Permission denied|not accessible|denied/i.test(authOut)) {
    console.error('  ' + authOut.split('\n')[0]);
    console.error('  这把公钥可能没注册到 GitHub 账号：https://github.com/settings/keys');
  } else {
    console.error('  ' + (authOut || '没有返回信息').slice(0, 200));
  }
  process.exit(1);
}

/* ---- 1. 克隆 ---- */
/* 用常驻缓存目录复用对象库：首次全量，之后只做增量 fetch。
   之前每次 mktemp 全量克隆，仓库资产变大后单次要 5 分钟以上。 */
const tmp = path.join(SRC, '.push-cache');
const gitEnv = {
  ...process.env,
  GIT_SSH_COMMAND: `ssh -i ${KEY} -o StrictHostKeyChecking=no -o BatchMode=yes`
};
const fresh = !fs.existsSync(path.join(tmp, '.git'));
if (fresh) {
  fs.mkdirSync(tmp, { recursive: true });
  run('git', ['init', '-q'], { cwd: tmp });
  run('git', ['remote', 'add', 'origin', `git@github.com:${REPO}.git`], { cwd: tmp });
} else if (!fs.readdirSync(tmp).includes('.git')) {
  run('git', ['init', '-q'], { cwd: tmp });
  run('git', ['remote', 'add', 'origin', `git@github.com:${REPO}.git`], { cwd: tmp });
}
step(`工作副本 ${tmp}${fresh ? '（首次，需全量拉取）' : '（增量）'}`);
run('git', ['fetch', '-q', '--prune', 'origin', BRANCH], { cwd: tmp, env: gitEnv });
run('git', ['checkout', '-q', '-B', BRANCH, `origin/${BRANCH}`], { cwd: tmp, env: gitEnv });
run('git', ['reset', '-q', '--hard', `origin/${BRANCH}`], { cwd: tmp });
run('git', ['clean', '-qfd'], { cwd: tmp });
ok(`已同步 ${REPO} (${BRANCH})`);

/* ---- 1.5 防覆盖闸门 ----
   本脚本是「整树覆盖」式推送。若仓库在上次推送之后又被别处改过（例如设计分支合并、
   他人直接提交），直接推会把那些改动抹掉。这里比对上次推送时的 HEAD，不一致就中止。 */
const STATE = path.join(SRC, '.push-state.json');
let lastSha = null;
try { lastSha = JSON.parse(fs.readFileSync(STATE, 'utf8')).sha; } catch (e) { lastSha = null; }
const headSha = run('git', ['rev-parse', 'HEAD'], { cwd: tmp }).trim();
if (lastSha && lastSha !== headSha && process.env.PUSH_FORCE !== '1') {
  console.error('✗ 仓库在上次推送后被其他来源改过，已中止以免覆盖：');
  console.error(`    上次推送 HEAD：${lastSha.slice(0, 8)}`);
  console.error(`    当前仓库 HEAD：${headSha.slice(0, 8)}`);
  console.error('  处理：先把远端改动取回本工作区并合并，再重新推送；');
  console.error('  确认要强制覆盖时，运行  PUSH_FORCE=1 node tools/push-github.js');
  /* 保留缓存，下次增量 */
  process.exit(1);
}

/* ---- 2. 同步文件 ---- */
for (const item of ITEMS) {
  const from = path.join(SRC, item);
  const to = path.join(tmp, item);
  if (!fs.existsSync(from)) { console.warn(`  跳过（本地没有）：${item}`); continue; }
  fs.rmSync(to, { recursive: true, force: true });
  fs.cpSync(from, to, { recursive: true });
}
step('已同步站点文件');

/* 已下线文件：本地删掉后，仓库里也要一并移除（后面 git add -A 会记录删除） */
const STALE = [
  'assets/img/case-colmo.jpg',          /* 客户未授权外宣，2026-11-09 撤下（文件名保留在此仅用于清理） */
  'assets/img/platform-dashboard.jpg',  /* 深色驾驶舱截图，已下线 */
  'assets/img/platform-insight.jpg',    /* 深色观点/信源截图，已下线 */
  'assets/img/platform-report.jpg',     /* 已被 platform-report-desens.jpg 取代 */
  'assets/img/ind-answer-before.jpg',   /* 已合并成 ind-answer-ba.jpg */
  'assets/img/ind-answer-after.jpg',
  'assets/img/ap-answer-laundry.jpg',   /* 未采用 */
  'assets/img/aidoctor-entry.jpg',      /* 大为医生区块未过市场，2026-12-09 撤下（本地归档 tools/archive/img/） */
  'assets/img/aidoctor-chat.jpg',
  'assets/img/aidoctor-buy.jpg',
  'dongdong.html',                       /* 东东改为邀请制，2026-12-19 下架（归档在项目 .archive/，不入仓库） */
  'assets/img/dongdong-ask.jpg',
  'assets/img/dongdong-answer.jpg',
  'assets/img/dongdong-skill.jpg',
  'assets/img/dongdong-compare.jpg'
];
let staleRemoved = 0;
for (const rel of STALE) {
  const p2 = path.join(tmp, rel);
  if (fs.existsSync(p2)) { fs.rmSync(p2, { force: true }); staleRemoved++; }
}
if (staleRemoved) step(`已从仓库移除 ${staleRemoved} 个下线文件`);

/* ---- 3. 清理杂项 & 提交 ---- */
/* 删除系统缓存与 Python 字节码，避免把本地缓存推上仓库 */
(function clean(dir) {
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    const st = fs.statSync(p);
    if (st.isDirectory()) {
      if (name === '.git') continue;
      if (name === '__pycache__') { fs.rmSync(p, { recursive: true, force: true }); continue; }
      clean(p);
    } else if (name === '.DS_Store' || name.endsWith('.pyc')) {
      fs.unlinkSync(p);
    }
  }
})(tmp);

/* 提交身份：只设在这个临时克隆里，不动用户的全局 git 配置 */
const authorName = process.env.GH_AUTHOR_NAME || 'elenawong920';
const authorEmail = process.env.GH_AUTHOR_EMAIL || 'elenawong920@users.noreply.github.com';
run('git', ['config', 'user.name', authorName], { cwd: tmp });
run('git', ['config', 'user.email', authorEmail], { cwd: tmp });

run('git', ['add', '-A'], { cwd: tmp });
const status = run('git', ['status', '--porcelain'], { cwd: tmp }).trim();

if (!status) {
  console.log('\n· 本地与 GitHub 完全一致，无需提交');
  try {
    fs.writeFileSync(path.join(SRC, '.push-state.json'),
      JSON.stringify({ sha: headSha, at: new Date().toISOString() }, null, 2));
  } catch (e) {}
  /* 保留缓存，下次增量 */
  process.exit(0);
}
console.log('\n变更清单：');
status.split('\n').forEach(l => console.log('  ' + l));

const msg = process.argv[2] || 'content: update GEO site content';
run('git', ['commit', '-q', '-m', msg], { cwd: tmp, env: gitEnv });
const sha = run('git', ['rev-parse', '--short', 'HEAD'], { cwd: tmp }).trim();
ok(`已提交 ${sha}`);

/* ---- 4. 推送 ---- */
run('git', ['push', 'origin', `${BRANCH}:${BRANCH}`], { cwd: tmp, env: gitEnv });
ok(`已推送到 ${BRANCH}`);

/* 推送成功后再取 HEAD，随后删临时目录 */
const pushedSha = run('git', ['rev-parse', 'HEAD'], { cwd: tmp }).trim();
/* 记录本次推送后的 HEAD，供下次推送做防覆盖比对 */
try {
  fs.writeFileSync(path.join(SRC, '.push-state.json'),
    JSON.stringify({ sha: pushedSha, at: new Date().toISOString() }, null, 2));
} catch (e) {}

const user = REPO.split('/')[0];
const name = REPO.split('/')[1];
console.log('\n完成。GitHub Pages 地址：');
console.log(`  https://${user}.github.io/${name}/`);
console.log('  Pages 重建通常 1–2 分钟，稍等刷新即可。');
console.log('\n后续更新：改完 geo-site/ 后跑一次 node tools/push-github.js 即可。');
