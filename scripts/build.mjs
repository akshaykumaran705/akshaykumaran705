// Builds the live SVG cards for the profile README.
//
//   node scripts/build.mjs           fetch from GitHub, save data/stats.json, render cards
//   node scripts/build.mjs --offline render cards from data/stats.json (or empty states)
//
// Needs GH_TOKEN in the environment when fetching. With the workflow's own token, only
// public activity is counted. A personal token saved as the STATS_TOKEN secret also counts
// private contributions the way your GitHub profile does.

import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';

const cfg = JSON.parse(readFileSync('profile.config.json', 'utf8'));
const offline = process.argv.includes('--offline');
const OUT = 'assets';
mkdirSync(OUT, { recursive: true });
mkdirSync('data', { recursive: true });

/* ------------------------------------------------------------------ fetch */

async function gql(query, variables) {
  const r = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: { Authorization: `bearer ${process.env.GH_TOKEN}`, 'Content-Type': 'application/json', 'User-Agent': 'profile-cards' },
    body: JSON.stringify({ query, variables }),
  });
  const j = await r.json();
  if (!r.ok || j.errors) throw new Error(JSON.stringify(j.errors || j).slice(0, 500));
  return j.data;
}

async function rest(path) {
  const r = await fetch(`https://api.github.com/${path}`, {
    headers: { Authorization: `bearer ${process.env.GH_TOKEN}`, Accept: 'application/vnd.github+json', 'User-Agent': 'profile-cards' },
  });
  if (!r.ok) throw new Error(`${path}: ${r.status}`);
  return r.json();
}

const Q = `query($login:String!,$from:DateTime!,$to:DateTime!){
  user(login:$login){
    repositories(ownerAffiliations:OWNER,isFork:false,privacy:PUBLIC,first:100,orderBy:{field:PUSHED_AT,direction:DESC}){
      totalCount
      nodes{ name url stargazerCount forkCount pushedAt
        languages(first:10,orderBy:{field:SIZE,direction:DESC}){ edges{ size node{ name color } } } }
    }
    contributionsCollection(from:$from,to:$to){
      totalCommitContributions totalPullRequestContributions totalPullRequestReviewContributions
      totalIssueContributions restrictedContributionsCount
      contributionCalendar{ totalContributions weeks{ contributionDays{ contributionCount date } } }
    }
    pullRequests(first:100,orderBy:{field:CREATED_AT,direction:DESC}){
      nodes{ state merged repository{ nameWithOwner url stargazerCount isPrivate owner{ login }
        primaryLanguage{ name color } } }
    }
    repositoriesContributedTo(first:50,includeUserRepositories:false,
      contributionTypes:[COMMIT,PULL_REQUEST,PULL_REQUEST_REVIEW,ISSUE],orderBy:{field:STARGAZERS,direction:DESC}){
      totalCount
      nodes{ nameWithOwner url stargazerCount isPrivate primaryLanguage{ name color } }
    }
  }
}`;

async function fetchStats() {
  const to = new Date();
  const from = new Date(to.getTime() - 365 * 864e5);
  const { user } = await gql(Q, { login: cfg.login, from: from.toISOString(), to: to.toISOString() });
  if (!user) throw new Error('user not found');
  const me = cfg.login.toLowerCase();

  // Open source: repos owned by someone else, public only.
  const oss = new Map();
  const add = (repo) => {
    if (!repo || repo.isPrivate || repo.nameWithOwner.split('/')[0].toLowerCase() === me) return null;
    if (!oss.has(repo.nameWithOwner)) oss.set(repo.nameWithOwner, {
      repo: repo.nameWithOwner, url: repo.url, stars: repo.stargazerCount,
      lang: repo.primaryLanguage?.name || null, color: repo.primaryLanguage?.color || null, merged: 0, open: 0 });
    return oss.get(repo.nameWithOwner);
  };
  for (const r of user.repositoriesContributedTo.nodes) add(r);
  let mergedPRs = 0, openPRs = 0;
  for (const pr of user.pullRequests.nodes) {
    const o = add(pr.repository);
    if (!o) continue;
    if (pr.merged) { o.merged++; mergedPRs++; } else if (pr.state === 'OPEN') { o.open++; openPRs++; }
  }

  // Languages across my own public repos, by bytes.
  // Counted by repos rather than bytes, so one big vendored repo can't drown out the rest.
  const SKIP = new Set(['HTML', 'CSS', 'SCSS', 'Jupyter Notebook', 'Dockerfile', 'Makefile', 'Nix', 'Mako', 'Procfile', 'Batchfile']);
  const langs = new Map();
  for (const r of user.repositories.nodes) {
    const total = r.languages.edges.reduce((s, e) => s + e.size, 0) || 1;
    for (const e of r.languages.edges) {
      if (SKIP.has(e.node.name) || e.size / total < 0.05) continue;
      const l = langs.get(e.node.name) || { name: e.node.name, color: e.node.color || '#888888', repos: 0, bytes: 0 };
      l.repos++; l.bytes += e.size; langs.set(e.node.name, l);
    }
  }

  // Recent public activity.
  let events = [];
  try {
    const ev = await rest(`users/${cfg.login}/events/public?per_page=50`);
    for (const e of ev) {
      const repo = e.repo?.name || '';
      let what = null;
      if (e.type === 'PushEvent') what = `pushed ${e.payload?.size || e.payload?.commits?.length || 1} commit${(e.payload?.size || 1) === 1 ? '' : 's'}`;
      else if (e.type === 'PullRequestEvent') what = e.payload?.pull_request?.merged ? 'merged a pull request' : `${e.payload?.action} a pull request`;
      else if (e.type === 'CreateEvent' && e.payload?.ref_type === 'repository') what = 'created the repo';
      else if (e.type === 'ReleaseEvent') what = 'published a release';
      else if (e.type === 'PullRequestReviewEvent') what = 'reviewed a pull request';
      else if (e.type === 'IssuesEvent') what = `${e.payload?.action} an issue`;
      if (what) events.push({ what, repo, at: e.created_at });
      if (events.length >= 6) break;
    }
  } catch (err) { console.warn('events skipped:', err.message); }

  const cc = user.contributionsCollection;
  return {
    syncedAt: to.toISOString().slice(0, 10) + 'T12:00:00Z', // day only, so the bot commits at most daily when nothing else changed
    totals: {
      contributions: cc.contributionCalendar.totalContributions,
      commits: cc.totalCommitContributions,
      prs: cc.totalPullRequestContributions,
      reviews: cc.totalPullRequestReviewContributions,
      issues: cc.totalIssueContributions,
      publicRepos: user.repositories.totalCount,
      stars: user.repositories.nodes.reduce((s, r) => s + r.stargazerCount, 0),
      ossRepos: oss.size, mergedPRs, openPRs,
    },
    calendar: cc.contributionCalendar.weeks.map(w => w.contributionDays.map(d => d.contributionCount)),
    oss: [...oss.values()].sort((a, b) => b.merged - a.merged || b.open - a.open || b.stars - a.stars),
    languages: [...langs.values()].sort((a, b) => b.repos - a.repos || b.bytes - a.bytes),
    repos: Object.fromEntries(user.repositories.nodes.map(r => [r.name.toLowerCase(), { stars: r.stargazerCount, pushedAt: r.pushedAt, url: r.url }])),
    events,
  };
}

let stats = null;
if (!offline) {
  try {
    stats = await fetchStats();
    writeFileSync('data/stats.json', JSON.stringify(stats, null, 2) + '\n');
    console.log('fetched', stats.totals);
  } catch (err) {
    console.error('fetch failed, keeping last good data:', err.message);
  }
}
if (!stats && existsSync('data/stats.json')) stats = JSON.parse(readFileSync('data/stats.json', 'utf8'));

/* ----------------------------------------------------------------- render */

const THEMES = {
  dark:  { bg: '#0d1117', card: '#0a0a0a', ink: '#f1f1ef', soft: '#a3a3a0', line: '#262626', mint: '#b8f5d0', accent: '#b8f5d0', field: '#0f1a14', onField: '#b8f5d0', empty: '#1b1f1d', heat: ['#1b1f1d', '#2b5a40', '#4f9a72', '#86d3a8', '#b8f5d0'] },
  light: { bg: '#ffffff', card: '#ffffff', ink: '#0b0b0b', soft: '#545454', line: '#e4e4e0', mint: '#b8f5d0', accent: '#1f9d5b', field: '#b8f5d0', onField: '#0b0b0b', empty: '#efefeb', heat: ['#efefeb', '#c9f2da', '#8fdcb0', '#3fb878', '#1f7d4b'] },
};
const SANS = `-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif`;
const MONO = `ui-monospace,SFMono-Regular,Menlo,Consolas,monospace`;
const W = 840;

const x = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = n => n >= 1000 ? (n / 1000).toFixed(n >= 10000 ? 0 : 1).replace(/\.0$/, '') + 'k' : String(n);
const day = iso => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const ago = iso => {
  const d = Math.floor((Date.now() - new Date(iso)) / 864e5);
  return d <= 0 ? 'today' : d === 1 ? 'yesterday' : d < 30 ? `${d} days ago` : day(iso);
};
const wrap = (text, max, size, mono) => {
  const cw = size * (mono ? 0.61 : 0.54), out = []; let line = '';
  for (const w of String(text).split(' ')) {
    const t = line ? line + ' ' + w : w;
    if (t.length * cw > max && line) { out.push(line); line = w; } else line = t;
  }
  if (line) out.push(line);
  return out;
};
const tw = (s, size, mono) => String(s).length * size * (mono ? 0.61 : 0.55);

function svg(h, t, body, extraCss = '') {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${h}" viewBox="0 0 ${W} ${h}" role="img">
<style>
text{font-family:${SANS};fill:${t.ink}}
.m{font-family:${MONO}}
.s{fill:${t.soft}}
.a{fill:${t.accent}}
.h{font-weight:700;letter-spacing:-.02em}
${extraCss}
@media (prefers-reduced-motion:reduce){*{animation:none!important;opacity:1!important}}
</style>
<rect x="1" y="1" width="${W - 2}" height="${h - 2}" rx="18" fill="${t.card}" stroke="${t.line}" stroke-width="1.5"/>
${body}
</svg>
`;
}
const title = (t, label, sub) => `<text x="32" y="48" class="h" font-size="22">${x(label)}</text>` +
  (sub ? `<text x="${W - 32}" y="48" class="s" font-size="13" text-anchor="end">${x(sub)}</text>` : '');
const live = (t, X, Y, label) => `<g transform="translate(${X} ${Y})"><circle r="5" fill="${t.accent}"><animate attributeName="opacity" values="1;.25;1" dur="1.6s" repeatCount="indefinite"/></circle>
<circle r="5" fill="none" stroke="${t.accent}"><animate attributeName="r" values="5;11" dur="1.6s" repeatCount="indefinite"/><animate attributeName="opacity" values=".8;0" dur="1.6s" repeatCount="indefinite"/></circle>
<text x="14" y="4.5" class="s m" font-size="12">${x(label)}</text></g>`;

/* hero */
function hero(t) {
  const h = 262;
  const tl = wrap(cfg.tagline, 420, 19);
  const syncLabel = stats ? `live · synced ${day(stats.syncedAt)} · ${fmt(stats.totals.contributions)} contributions this year` : 'live · stats sync every 6 hours';
  const words = cfg.focus, n = words.length, dur = n * 2.5;
  const rot = words.map((w, i) => `<text x="0" y="0" class="a h rot${i ? '' : ' rot0'}" font-size="19" style="opacity:0;animation:rot ${dur}s ${i * 2.5}s infinite">${x(w)}</text>`).join('');
  const css = `@keyframes rot{0%{opacity:0;transform:translateY(8px)}4%,${(100 / n) - 4}%{opacity:1;transform:none}${100 / n}%,100%{opacity:0;transform:translateY(-8px)}}
@keyframes in{to{opacity:1}}
.tl{opacity:0;animation:in .3s forwards}
@keyframes blink{50%{opacity:0}}
@media (prefers-reduced-motion:reduce){.rot{opacity:0!important}.rot0{opacity:1!important}}`;
  const term = [
    ['$ ', 'verdict evaluate --subject "AK"', '#b8f5d0'],
    ['span ', 'agent evals in production', '#7d7d79'],
    ['span ', 'Tripwire · Gantry · Trawl', '#7d7d79'],
    ['span ', 'Go · Rust · TS · Python · Java', '#7d7d79'],
    ['judge ', '3 runs · 3 agree', '#7d7d79'],
  ];
  const tx = 470, ty = 36;
  const lines = term.map(([p, s, c], i) =>
    `<text class="m tl" x="${tx + 20}" y="${ty + 50 + i * 22}" font-size="12.5" style="animation-delay:${0.5 + i * 0.45}s"><tspan fill="${c}">${x(p)}</tspan><tspan fill="#e9e9e6">${x(s)}</tspan></text>`).join('');
  const vy = ty + 50 + term.length * 22 + 2;
  const body = `
<rect x="${tx}" y="${ty}" width="${W - tx - 32}" height="${h - ty - 22}" rx="14" fill="#0b0b0b" stroke="#1f1f1f"/>
<circle cx="${tx + 18}" cy="${ty + 17}" r="5" fill="#b8f5d0"/><circle cx="${tx + 34}" cy="${ty + 17}" r="5" fill="#2c2c2c"/><circle cx="${tx + 50}" cy="${ty + 17}" r="5" fill="#2c2c2c"/>
<text x="${tx + 66}" y="${ty + 21}" class="m" font-size="11" style="fill:#8a8a86">verdict-engine</text>
${lines}
<g class="tl" style="animation-delay:${0.5 + term.length * 0.45 + 0.3}s"><text class="m" x="${tx + 20}" y="${vy + 14}" font-size="12.5" style="fill:#b8f5d0">verdict</text>
<rect x="${tx + 82}" y="${vy}" width="62" height="20" rx="4" fill="#b8f5d0"/><text class="m h" x="${tx + 113}" y="${vy + 14}" font-size="12.5" text-anchor="middle" style="fill:#0b0b0b">ALLOW</text>
<rect x="${tx + 152}" y="${vy + 3}" width="8" height="14" fill="#b8f5d0" style="animation:blink 1s steps(1) infinite"/></g>
<text x="32" y="58" class="s" font-size="15">Hi, I'm ${x(cfg.handle)}</text>
<text x="32" y="102" class="h" font-size="40">${x(cfg.name)}</text>
${tl.map((l, i) => `<text x="32" y="${138 + i * 26}" font-size="19">${x(l)}</text>`).join('')}
<text x="32" y="${150 + tl.length * 26}" class="s" font-size="15">Now working on</text>
<g transform="translate(160 ${150 + tl.length * 26})">${rot}</g>
${live(t, 38, h - 26, syncLabel)}`;
  return svg(h, t, body, css);
}

/* live stats + heatmap */
function statsCard(t) {
  const h = 290;
  const T = stats?.totals;
  const cells = [
    ['contributions', T?.contributions], ['commits', T?.commits], ['pull requests', T?.prs],
    ['public repos', T?.publicRepos], ['repos contributed to', T?.ossRepos],
  ];
  const cw = (W - 64) / cells.length;
  const nums = cells.map(([k, v], i) => `<g transform="translate(${32 + i * cw} 78)">
<text y="34" class="h" font-size="34">${v == null ? '—' : x(fmt(v))}</text>
<text y="56" class="s" font-size="13">${x(k)}</text></g>`).join('');
  // heatmap
  const weeks = stats?.calendar?.length ? stats.calendar : Array.from({ length: 53 }, () => Array(7).fill(0));
  const max = Math.max(1, ...weeks.flat());
  const size = 11, gap = 3, hx = 32, hy = 168;
  const lvl = c => c === 0 ? 0 : Math.min(4, 1 + Math.floor((c / max) * 3.999));
  let k = 0;
  const sq = weeks.map((w, wi) => w.map((c, d0) => {
    const di = wi === 0 ? d0 + 7 - w.length : d0;
    const d = (k++ % 53) * 0.012;
    return `<rect x="${hx + wi * (size + gap)}" y="${hy + di * (size + gap)}" width="${size}" height="${size}" rx="2.5" fill="${t.heat[lvl(c)]}" style="opacity:0;animation:in .4s ${d.toFixed(2)}s forwards"/>`;
  }).join('')).join('');
  const sub = stats ? `last 12 months · synced ${day(stats.syncedAt)}` : 'fills in after the first sync';
  const body = `${title(t, 'Live activity', sub)}${nums}
<line x1="32" x2="${W - 32}" y1="150" y2="150" stroke="${t.line}"/>
${sq}
${!stats ? `<text x="${W / 2}" y="${hy + 54}" class="s" font-size="14" text-anchor="middle">The GitHub Action fills this in from the GitHub API every 6 hours</text>` : ''}`;
  return svg(h, t, body, '@keyframes in{to{opacity:1}}');
}

/* open source */
function ossCard(t) {
  const rows = (stats?.oss || []).slice(0, 6);
  const h = rows.length ? 108 + rows.length * 46 : 170;
  const T = stats?.totals;
  const sub = T ? [`${T.ossRepos} repo${T.ossRepos === 1 ? '' : 's'}`, T.mergedPRs && `${T.mergedPRs} merged PR${T.mergedPRs === 1 ? '' : 's'}`, T.openPRs && `${T.openPRs} open PR${T.openPRs === 1 ? '' : 's'} in review`].filter(Boolean).join(' · ') : 'waiting for first sync';
  const maxM = Math.max(1, ...rows.map(r => r.merged + r.open));
  const body = rows.length ? rows.map((r, i) => {
    const y = 92 + i * 46, bw = 160 * (r.merged / maxM), ow = 160 * (r.open / maxM);
    const label = [r.merged && `${r.merged} merged`, r.open && `${r.open} in review`].filter(Boolean).join(' · ') || 'contributed';
    return `<g style="opacity:0;animation:in .4s ${(i * 0.12).toFixed(2)}s forwards">
<circle cx="40" cy="${y - 5}" r="6" fill="${x(r.color || t.soft)}"/>
<text x="56" y="${y}" font-size="16" font-weight="600">${x(r.repo)}</text>
<text x="56" y="${y + 18}" class="s" font-size="12.5">${x(r.lang || '')}${r.lang ? ' · ' : ''}★ ${x(fmt(r.stars))}</text>
<rect x="${W - 372}" y="${y - 12}" width="160" height="10" rx="5" fill="${t.empty}"/>
${ow ? `<rect x="${W - 372}" y="${y - 12}" width="${Math.max(bw + ow, 10).toFixed(1)}" height="10" rx="5" fill="${t.accent}" fill-opacity=".35"/>` : ''}
${bw ? `<rect x="${W - 372}" y="${y - 12}" width="${Math.max(bw, 10).toFixed(1)}" height="10" rx="5" fill="${t.accent}"/>` : ''}
<text x="${W - 32}" y="${y - 3}" font-size="12.5" text-anchor="end" class="m">${x(label)}</text>
</g>`;
  }).join('') : `<text x="32" y="98" font-size="16">${stats ? 'No contributions to other people\u2019s public repos yet.' : 'Contributions to other people\u2019s repos show up here.'}</text>
<text x="32" y="124" class="s" font-size="14">This list fills in by itself, with merged PR counts, as contributions land.</text>`;
  return svg(h, t, title(t, 'Open source', sub) + body, '@keyframes in{to{opacity:1}}');
}

/* languages (half width) */
function half(t, h, body, css = '') {
  const w = 412;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img">
<style>text{font-family:${SANS};fill:${t.ink}}.m{font-family:${MONO}}.s{fill:${t.soft}}.h{font-weight:700;letter-spacing:-.02em}${css}
@media (prefers-reduced-motion:reduce){*{animation:none!important;opacity:1!important}}</style>
<rect x="1" y="1" width="${w - 2}" height="${h - 2}" rx="18" fill="${t.card}" stroke="${t.line}" stroke-width="1.5"/>
${body}</svg>
`;
}
function langCard(t) {
  const h = 270, langs = (stats?.languages || []).slice(0, 6);
  const val = l => l.repos ?? l.bytes, total = langs.reduce((s, l) => s + val(l), 0);
  let bx = 28;
  const bar = langs.map(l => {
    const w = (val(l) / total) * 356, r = `<rect x="${bx.toFixed(1)}" y="78" width="${Math.max(w - 2, 1).toFixed(1)}" height="14" fill="${x(l.color)}" style="transform-origin:${bx}px 0;transform:scaleX(0);animation:grow .8s ease-out forwards"/>`;
    bx += w; return r;
  }).join('');
  const legend = langs.map((l, i) => {
    const cx = 28 + (i % 2) * 180, cy = 128 + Math.floor(i / 2) * 32;
    return `<circle cx="${cx + 6}" cy="${cy - 5}" r="6" fill="${x(l.color)}"/><text x="${cx + 20}" y="${cy}" font-size="14">${x(l.name)}</text><text x="${cx + 168}" y="${cy}" class="s m" font-size="12" text-anchor="end">${l.repos != null ? `${l.repos} repo${l.repos === 1 ? '' : 's'}` : ((l.bytes / total) * 100).toFixed(1) + '%'}</text>`;
  }).join('');
  const body = `<text x="28" y="48" class="h" font-size="20">Languages</text><text x="384" y="48" class="s" font-size="12" text-anchor="end">across my public repos</text>
${langs.length ? `<clipPath id="c"><rect x="28" y="78" width="356" height="14" rx="7"/></clipPath><g clip-path="url(#c)">${bar}</g>${legend}`
    : `<rect x="28" y="78" width="356" height="14" rx="7" fill="${t.empty}"/><text x="28" y="132" font-size="14">Shows the mix across public repos,</text><text x="28" y="154" class="s" font-size="14">by bytes, once they sync.</text>`}`;
  return half(t, h, body, '@keyframes grow{to{transform:scaleX(1)}}');
}
function activityCard(t) {
  const h = 270, ev = (stats?.events || []).slice(0, 5);
  const body = `<text x="28" y="48" class="h" font-size="20">Recent activity</text>
${ev.length ? ev.map((e, i) => {
    const y = 86 + i * 38, repo = e.repo.length > 30 ? e.repo.slice(0, 29) + '…' : e.repo;
    return `<g style="opacity:0;animation:in .35s ${(i * 0.15).toFixed(2)}s forwards"><circle cx="34" cy="${y - 5}" r="4" fill="${t.accent}"/>
<text x="48" y="${y}" font-size="13.5">${x(e.what)} <tspan class="s">in</tspan> ${x(repo)}</text>
<text x="48" y="${y + 15}" class="s" font-size="11.5">${x(ago(e.at))}</text></g>`;
  }).join('') : `<text x="28" y="92" font-size="14">Public pushes, PRs and releases</text><text x="28" y="114" class="s" font-size="14">appear here as they happen.</text>`}`;
  return half(t, h, body, '@keyframes in{to{opacity:1}}');
}

/* areas */
function areasCard(t) {
  const h = 214, n = cfg.areas.length, gap = 14, cw = (W - 64 - gap * (n - 1)) / n;
  const body = title(t, 'Areas of work') + cfg.areas.map((a, i) => {
    const X = 32 + i * (cw + gap), lines = wrap(a.text, cw - 32, 13.5);
    return `<g style="opacity:0;animation:in .4s ${(i * 0.12).toFixed(2)}s forwards"><rect x="${X}" y="70" width="${cw}" height="118" rx="14" fill="${i === 0 ? t.field : 'none'}" stroke="${i === 0 ? t.field : t.line}"/>
<text x="${X + 16}" y="98" font-size="14.5" font-weight="700" style="fill:${i === 0 ? t.onField : t.ink}">${x(a.title)}</text>
${lines.slice(0, 4).map((l, j) => `<text x="${X + 16}" y="${121 + j * 18}" font-size="13" style="fill:${i === 0 ? t.onField : t.soft}">${x(l)}</text>`).join('')}</g>`;
  }).join('');
  return svg(h, t, body, '@keyframes in{to{opacity:1}}');
}

/* projects */
function projectsCard(t) {
  const ps = cfg.projects, rowsN = Math.ceil(ps.length / 2), ch = 112, gap = 14, cw = (W - 64 - gap) / 2;
  const h = 76 + rowsN * (ch + gap) + 6;
  const body = title(t, 'Things I build', 'live stars and pushes for public repos') + ps.map((p, i) => {
    const X = 32 + (i % 2) * (cw + gap), Y = 70 + Math.floor(i / 2) * (ch + gap);
    const r = p.repo && stats?.repos?.[p.repo.toLowerCase()];
    const done = /built|public/i.test(p.status), pw = tw(p.status, 11.5) + 18;
    const lines = wrap(p.line, cw - 36, 13.5);
    const liveBit = r ? `★ ${fmt(r.stars)} · pushed ${ago(r.pushedAt)}` : '';
    return `<g style="opacity:0;animation:in .4s ${(i * 0.08).toFixed(2)}s forwards">
<rect x="${X}" y="${Y}" width="${cw}" height="${ch}" rx="14" fill="none" stroke="${t.line}" stroke-width="1.5"/>
<text x="${X + 18}" y="${Y + 30}" font-size="17" class="h">${x(p.name)}</text>
<rect x="${X + cw - 18 - pw}" y="${Y + 16}" width="${pw}" height="20" rx="10" fill="${done ? t.field : 'none'}" stroke="${done ? t.field : t.soft}" ${done ? '' : 'stroke-dasharray="3 3"'}/>
<text x="${X + cw - 18 - pw / 2}" y="${Y + 30}" font-size="11.5" text-anchor="middle" font-weight="600" style="fill:${done ? t.onField : t.soft}">${x(p.status)}</text>
${lines.slice(0, 2).map((l, j) => `<text x="${X + 18}" y="${Y + 54 + j * 18}" font-size="13.5" class="s">${x(l)}</text>`).join('')}
<text x="${X + 18}" y="${Y + ch - 14}" font-size="11.5" class="m a">${x(p.stack)}</text>
${liveBit ? `<text x="${X + cw - 18}" y="${Y + ch - 14}" font-size="11.5" class="m s" text-anchor="end">${x(liveBit)}</text>` : ''}
</g>`;
  }).join('');
  return svg(h, t, body, '@keyframes in{to{opacity:1}}');
}

/* stack */
function stackCard(t) {
  const rowH = 40, h = 78 + cfg.stack.length * rowH + 10;
  const body = title(t, 'Tech stack') + cfg.stack.map((g, i) => {
    const y = 74 + i * rowH; let cx = 160;
    const chips = g.items.map((it, j) => {
      const w = tw(it, 12.5, true) + 22, c = `<g style="opacity:0;animation:in .3s ${(i * 0.1 + j * 0.04).toFixed(2)}s forwards"><rect x="${cx}" y="${y}" width="${w}" height="28" rx="8" fill="${j === 0 ? t.field : 'none'}" stroke="${j === 0 ? t.field : t.line}" stroke-width="1.2"/>
<text x="${cx + w / 2}" y="${y + 18.5}" font-size="12.5" class="m" text-anchor="middle" style="fill:${j === 0 ? t.onField : t.ink}">${x(it)}</text></g>`;
      cx += w + 8; return c;
    }).join('');
    return `<text x="32" y="${y + 19}" font-size="14" font-weight="600" class="s">${x(g.group)}</text>${chips}`;
  }).join('');
  return svg(h, t, body, '@keyframes in{to{opacity:1}}');
}

const cards = { hero, stats: statsCard, oss: ossCard, languages: langCard, activity: activityCard, areas: areasCard, projects: projectsCard, stack: stackCard };
for (const [name, fn] of Object.entries(cards)) for (const th of Object.keys(THEMES)) writeFileSync(`${OUT}/${name}-${th}.svg`, fn(THEMES[th]));
console.log('rendered', Object.keys(cards).length * 2, 'cards', stats ? `from data synced ${stats.syncedAt}` : '(empty states, no data yet)');
