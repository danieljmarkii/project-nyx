// The page and the brief of a /landscape run, both printed from the one run file
// (CUL-3346). Counts are never typed: they come from the coding and the snapshots, so a
// number on the page is the number in the data. checkRun (run.ts) runs first and refuses.
//
// The reader is the PM. The order is theirs: what needs a ruling, the cards at a glance,
// our own app, then the four questions every run answers (table stakes, quick wins, ideas
// from outside, AI), what moved, and how sure we are.

import { CODEBOOK, type Tallies, type Tally } from './features.ts';
import { COMMON_PCT, gradeLine, isCommon, kickoff, RISING_PCT, type Card, type Grade, type Kind, type Link, type OwnFinding, type Row, type Run, type Stake } from './run.ts';
import { driftLine, type Drift } from './snapshot.ts';

export type Facts = { tallies: Tallies; drift: Drift | null; grade: Grade };

const STANDING: Record<Stake['standing'], string> = { live: 'Have it', part: 'Partly', none: 'Missing', dark: 'Built, off', plan: 'Planned' };
export const standingWords = (s: Stake) => s.note ?? STANDING[s.standing];
const pct = (n: number, of: number) => (of === 0 ? 0 : Math.round((100 * n) / of));

type Bar = Stake & Tally;

/** The features most trackers have, then the ones the newest are bringing. */
export function bars(run: Run, t: Tallies): { common: Bar[]; rising: Bar[] } {
  const all: Bar[] = t.rows.flatMap((r) => {
    const s = run.stakes.find((x) => x.feature === r.feature);
    return s === undefined ? [] : [{ ...r, ...s }];
  });
  const common = all.filter((b) => 100 * b.all >= COMMON_PCT * t.apps);
  // Whatever the run had to take a stand on (isCommon) is shown in one list or the other.
  return { common, rising: all.filter((b) => !common.includes(b) && (isCommon(t, b) || pct(b.fresh, t.fresh) >= RISING_PCT)) };
}

export function skepticLine(run: Run): string {
  const n = (v: string) => run.verdicts.filter((x) => x.verdict === v).length;
  const parts: string[] = [`${n('HOLDS')} held`, `${n('NARROWED')} had to be narrowed`];
  parts.push(n('BROKEN') === 0 ? 'none broke' : `${n('BROKEN')} broke`);
  if (n('UNVERIFIABLE') > 0) parts.push(`${n('UNVERIFIABLE')} could not be checked`);
  const last = parts.pop();
  return `A skeptic attacked ${run.verdicts.length} claims: ${parts.join(', ')} and ${last}. ${n('BROKEN') > 0 ? 'What broke is not on this page. ' : ''}What was narrowed appears here in its corrected words.`;
}

/** "57 of 106 trackers, 11 of the 17 most rated and 23 of the 43 newest." */
export const hasIt = (t: Tallies, feature: string): string => {
  const r = t.rows.find((x) => x.feature === feature);
  if (r === undefined) return '';
  const groups = [`${r.all} of ${t.apps} trackers`, `${r.rated} of the ${t.rated} most rated`, `${r.fresh} of the ${t.fresh} newest`, ...(t.core > 0 ? [`${r.core} of our ${t.core} closest rivals`] : [])];
  return `${groups.slice(0, -1).join(', ')} and ${groups[groups.length - 1]}.`;
};

const longDate = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const COUNT = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten'];
const count = (n: number) => COUNT[n] ?? String(n);
const of = (run: Run, kind: Kind) => run.cards.filter((c) => c.kind === kind);

// ── The page ────────────────────────────────────────────────────────────────

const h = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// An issue id breaks at its hyphen when a row ends in one, so its link never wraps.
const a = (l: Link) => `<a href="${h(l.url)}"${l.url.includes('/issue/') ? ' style="white-space:nowrap"' : ''} target="_blank" rel="noopener">${h(l.text)}</a>`;
// The manual asks for every issue id to be a link. Not one that already is: its text follows a [ and its address a /.
const ISSUE_ID = /(?<![[/\w])CUL-\d+/g;
const issue = (id: string): Link => ({ text: id, url: `https://linear.app/projectnyx/issue/${id}` });
const x = (s: string) => h(s).replace(ISSUE_ID, (id) => a(issue(id)));
const ul = (items: string[]) => `<ul>${items.map((i) => `<li>${i}</li>`).join('')}</ul>`;
const rows = (list: Row[]) =>
  `<ul class="li">${list.map((r) => `<li><b>${h(r.title)}</b><span>${x(r.text)}${r.link ? ` ${a(r.link)}` : ''}${r.note ? `<small>${x(r.note)}</small>` : ''}</span></li>`).join('')}</ul>`;

function cardHtml(c: Card, brief: string): string {
  const fields: [string, string][] = [
    ['What we saw', ul(c.saw.map((s) => `${h(s.text)} ${a({ text: `Source, ${s.date}`, url: s.url })}`))],
    ['How we looked', x(c.looked ?? '')],
    ['What owners say', x(c.want)],
    ['What we have', `${x(c.have)}${c.link ? ` ${a(c.link)}` : ''}`],
    ['What changes for a pet', x(c.change)],
    ['Smallest version', x(c.small)],
    ['Later', x(c.later)],
    ['Never', ul(c.never.map(x))],
    ['Riskiest guess', x(c.risk)],
    ['Test it first', x(c.test)],
    ['Your decisions', c.decisions.length > 0 ? ul(c.decisions.map(x)) : 'None.'],
    ['Done when', ul(c.done.map(x))],
    ['How sure we are', x(c.sure)],
  ];
  const asks = c.decisions.length === 0 ? 'No decision' : c.decisions.length === 1 ? '1 decision' : `${c.decisions.length} decisions`;
  return `<article class="card" id="${c.id}"><p class="id">${c.id} · ${h(c.kind)}</p><h3>${h(c.title)}</h3><p class="m">${h(c.moment)}</p>${c.sketch ?? ''}<p class="facts"><span><b>Size</b> ${h(c.size)}</span><span><b>From you</b> ${asks}</span></p><p style="margin:12px 0 0;font-size:16px;color:var(--soft)">${h(c.who)}</p><details><summary>The full card</summary><dl>${fields
    .filter(([, v]) => v !== '')
    .map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`)
    .join('')}</dl></details><details><summary>Kickoff prompt</summary><pre>${h(linked(kickoff(c, brief)))}</pre><button type="button" data-copy>Copy the prompt</button></details></article>`;
}

function barHtml(b: Bar, t: Tallies): string {
  const p = pct(b.all, t.apps);
  return `<div class="bar ${b.standing === 'live' ? '' : 'gap'}"><span>${h(b.label)}</span><span class="t"><u style="width:${p}%"></u><s style="left:${pct(b.rated, t.rated)}%"></s></span><em>${p}%</em><span class="st" data-n="${p}%">${h(standingWords(b))}</span></div>`;
}

const ownFails = (o: OwnFinding) => o.verdict === 'It is broken' || o.verdict === 'We say it and it is not true';

const ownHtml = (o: OwnFinding) =>
  `<div class="panel bad"><p class="v">${h(o.verdict)}</p><h3>${h(o.what)}</h3><p class="p">${x(o.proof)}</p><p>${x(o.next)}${o.link ? ` ${a(o.link)}` : ''}</p><p><code>${h(o.where)}</code></p></div>`;

const COPY = `<script>{
for(const b of document.querySelectorAll('[data-copy]'))b.addEventListener('click',async()=>{const p=b.previousElementSibling;let ok=false;try{await navigator.clipboard.writeText(p.textContent);ok=true}catch(e){const r=document.createRange();r.selectNodeContents(p);const s=getSelection();s.removeAllRanges();s.addRange(r);try{ok=document.execCommand('copy')}catch(e2){}}b.textContent=ok?'Copied':'Selected, press copy';setTimeout(()=>{b.textContent='Copy the prompt'},2200)});
}</script>`;

export function renderPage(run: Run, facts: Facts, css: string): string {
  const { tallies: t, drift, grade } = facts;
  const { common, rising } = bars(run, t);
  const held = common.filter((b) => b.standing === 'live').length;
  const out: string[] = [];
  const w = (s: string) => out.push(s);
  const cards = (kind: Kind) => of(run, kind).map((c) => cardHtml(c, run.brief)).join('');

  w(`<!DOCTYPE html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<title>${h(run.title)}</title>`);
  w(`<meta name="claude:search" content="${h(`Competitive landscape run for Culprit, a pet health tracker, ${run.date}. Table stakes counted across ${t.apps} trackers, quick wins, ideas from adjacent products, AI features, an audit of our own app, what rivals changed, and ${run.cards.length} cards with kickoff prompts. Also called rival research or landscape refresh.`)}">`);
  w('<meta name="viewport" content="width=device-width, initial-scale=1">\n<link rel="preconnect" href="https://fonts.googleapis.com">\n<link href="https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600&family=Newsreader:opsz,wght@6..72,400;6..72,500&display=swap" rel="stylesheet">');
  w(`<style>\n${css}</style>\n</head>\n<body>\n<main>`);
  const tiles: [string, number, number][] = [
    ['Common features we have in full', held, common.length],
    ['Common features where we fall short', common.length - held, common.length],
    ['Cards you can start from here', run.cards.length, run.cards.length],
    ['Of those, needing no decision from you', run.cards.filter((c) => c.decisions.length === 0).length, run.cards.length],
  ];
  w(`<header class="hero"><div><h1>${h(run.headline)}</h1><p class="lede">${h(run.lede)}</p></div><div class="panel fun" role="group" aria-label="This run in four numbers">${tiles.map(([k, n, max]) => `<div${k.includes('short') && n > 0 ? ' class="z"' : ''}><span><span>${h(k)}</span><b>${n}</b></span><i><u style="width:${pct(n, max)}%"></u></i></div>`).join('')}</div></header>`);
  w(`<p class="cap">${longDate(run.date)}. ${h(gradeLine(grade))}</p>`);
  if (grade.due.length > 0) w(`<ul class="due">${grade.due.map((d) => `<li>${h(d)}</li>`).join('')}</ul>`);
  w(`<nav aria-label="On this page">${run.calls.length > 0 ? '<a href="#calls">Your calls</a>' : ''}<a href="#cards">The cards</a><a href="#own">Our own app</a><a href="#stakes">Table stakes</a>${of(run, 'Quick win').length > 0 ? '<a href="#quick">Quick wins</a>' : ''}<a href="#adjacent">Adjacent products</a><a href="#ai">AI</a><a href="#moved">What moved</a><a href="#sure">How sure we are</a></nav>`);

  if (run.calls.length > 0) {
    w(`<section id="calls"><h2>${count(run.calls.length)} ${run.calls.length === 1 ? 'call' : 'calls'} for you</h2><div class="calls">`);
    for (const c of run.calls) w(`<div class="panel"><h3>${h(c.title)}</h3><p>${x(c.decides)}</p><ul>${c.options.map((o) => `<li><b>${h(o.label)}</b>${o.pick ? ' Recommended.' : ''} ${x(o.why)}</li>`).join('')}</ul><p class="x">${x(c.after)}</p></div>`);
    w('</div></section>');
  }

  w(`<section id="cards"><h2>${count(run.cards.length)} cards, each ready to start</h2><p>Pick one and paste its prompt into a new session. Say no to the rest, or park them with a date.</p><div class="panel pick">${run.cards.map((c) => `<a href="#${c.id}"><span>${c.id}</span><b>${h(c.title)}</b><span>${h(c.kind)}</span><span>${h(c.size)}</span></a>`).join('')}</div></section>`);

  // Our own app leads the sections: every fix the earlier passes are credited with came from
  // here (docs/culprit-competitive-pilot-2026-12.md), and a warning that fails outranks a rival's idea.
  const fails = run.own.filter(ownFails);
  const told = (title: string, verdict: OwnFinding['verdict']) => {
    const some = run.own.filter((o) => o.verdict === verdict);
    return some.length === 0 ? '' : `<div class="sub"><h3>${title}</h3>${rows(some.map((o) => ({ title: o.what, text: o.proof, note: o.next, ...(o.link ? { link: o.link } : {}) })))}</div>`;
  };
  w(`<section id="own"><h2>${h(run.opens.own.title)}</h2><p>${h(run.opens.own.lede)}</p>${cards('Our own app')}${fails.length > 0 ? `<div class="own">${fails.map(ownHtml).join('')}</div>` : ''}${told('True, and we never say it', 'It is true and we never say it')}${told('Checked, and it holds', 'It holds')}</section>`);

  w(`<section id="stakes"><h2>Culprit has ${held} of the ${common.length} most common tracker features</h2><p>We read ${t.apps} pet trackers' store listings and counted who has what. Amber marks where we fall short.</p><div class="panel" style="margin-top:22px"><div class="key"><span><i></i>Culprit has it</span><span><i class="a"></i>Culprit has part or none</span><span><i class="l"></i>Share among the ${t.rated} most rated</span></div>${common.map((b) => barHtml(b, t)).join('')}`);
  if (rising.length > 0) w(`<div class="brk">Less common overall, but high among the ${t.fresh} newest or the ${t.rated} most rated</div>${rising.map((b) => barHtml(b, t)).join('')}`);
  w('</div><p class="cap">One reader coded each listing against written rules, using only its text. A listing that says nothing counts as no, so these are floors. The trackers come from our own watchlist, which leans toward small new apps.</p>');
  if (run.gaps.length > 0) w(`<div class="gaps">${run.gaps.map((g) => `<div class="panel"><h3>${h(run.stakes.find((s) => s.feature === g.feature)?.label ?? g.feature)}</h3><dl><dt>Has it</dt><dd>${h(hasIt(t, g.feature))}</dd><dt>Owners</dt><dd>${h(g.owners)}</dd><dt>Today</dt><dd>${x(g.today)}</dd><dt>Next</dt><dd class="n">${x(g.next)}${g.link ? ` ${a(g.link)}` : ''}</dd></dl></div>`).join('')}</div>`);
  w(`${cards('Table stakes')}</section>`);

  const quick = of(run, 'Quick win');
  if (quick.length > 0) w(`<section id="quick"><h2>${count(quick.length)} quick ${quick.length === 1 ? 'win' : 'wins'}, no more research needed</h2><p>Small, safe and easy to undo.</p>${cards('Quick win')}</section>`);
  w(`<section id="adjacent"><h2>${h(run.opens.adjacent.title)}</h2><p>${h(run.opens.adjacent.lede)}</p>${cards('Adjacent')}${run.next.length > 0 ? `<div class="sub"><h3>Next in line</h3>${rows(run.next)}</div>` : ''}</section>`);
  w(`<section id="ai"><h2>${h(run.opens.ai.title)}</h2><p>${h(run.opens.ai.lede)}</p><div class="panel" style="margin-top:22px"><div class="aih"><span>Feature</span><span>Last 30 days</span><span>Where it stands</span></div>${run.aiUse.map((u) => `<div class="ai ${u.recent === 0 ? 'off' : ''}"><span>${h(u.name)}</span><b>${u.recent}</b><small>${h(u.standing)}${u.total > 0 ? `. ${u.total.toLocaleString('en-US')} in all` : ''}</small></div>`).join('')}</div>${cards('AI')}${run.aiNo.length > 0 ? `<div class="sub"><h3>AI we should keep saying no to</h3>${rows(run.aiNo)}</div>` : ''}</section>`);
  w(`<section id="moved"><h2>What moved</h2><p>${drift === null || run.since === null ? 'No earlier snapshot to compare with.' : h(driftLine(drift, run.since))}</p>${rows(run.moved)}</section>`);
  w(`<section id="sure"><h2>How sure we are</h2><p>${h(skepticLine(run))}</p>${rows(run.sure)}<p class="cap">Full brief: ${h(run.brief)}. Tracked in ${a(run.issue)}.</p></section>`);
  w(`</main>\n${COPY}\n</body>\n</html>`);
  return `${out.join('\n')}\n`;
}

// ── The brief ───────────────────────────────────────────────────────────────

const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');
const md = (l: Link) => `[${l.text}](${l.url})`;
const linked = (s: string) => s.replace(ISSUE_ID, (id) => md(issue(id)));
const table = (head: string[], body: string[][]) => [`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`, ...body.map((r) => `| ${r.map(cell).join(' | ')} |`)].join('\n');
const item = (r: Row) => `- **${r.title}.** ${r.text}${r.link ? ` ${md(r.link)}` : ''}${r.note ? ` ${r.note}` : ''}`;

function cardMd(c: Card, brief: string): string {
  const list = (xs: string[]) => xs.join('<br>');
  const body: [string, string][] = [
    ['Moment', c.moment],
    ['Who has it', `${c.who}${c.looked ? ` How we looked: ${c.looked}` : ''}`],
    ['What we saw', list(c.saw.map((s) => `${s.text} (${md({ text: s.date, url: s.url })})`))],
    ['What owners say', c.want],
    ['What we have', `${c.have} Shown by: ${c.proof.join(', ')}.`],
    ['What changes for a pet', c.change],
    ['Smallest version', c.small],
    ['Later', c.later],
    ['Size', c.size],
    ['Never', list(c.never)],
    ['Riskiest guess', c.risk],
    ['Test it first', c.test],
    ['Your decisions', c.decisions.length > 0 ? list(c.decisions) : 'None.'],
    ['Done when', list(c.done)],
    ['How sure we are', c.sure],
  ];
  return `### ${c.id}: ${c.title}\n\n**${c.kind}**${c.link ? ` · ${md(c.link)}` : ''}\n\n${table(['', ''], body.filter(([, v]) => v !== ''))}\n\n**Kickoff prompt**\n\n\`\`\`text\n${kickoff(c, brief)}\n\`\`\``;
}

export function renderBrief(run: Run, facts: Facts): string {
  const { tallies: t, drift, grade } = facts;
  const { common, rising } = bars(run, t);
  const held = common.filter((b) => b.standing === 'live').length;
  const stakes = (list: Bar[]) => table(['Feature', `All ${t.apps}`, `${t.rated} most rated`, `${t.fresh} newest`, ...(t.core > 0 ? [`${t.core} closest`] : []), 'Culprit'], list.map((b) => [b.label, `${b.all} (${pct(b.all, t.apps)}%)`, String(b.rated), String(b.fresh), ...(t.core > 0 ? [String(b.core)] : []), standingWords(b)]));
  const out = [
    `# ${run.title}`,
    `**Date:** ${run.date} · **Issue:** ${md(run.issue)}${run.page ? ` · **Page:** ${md({ text: run.title, url: run.page })}` : ''}\n**Frozen.** Printed from the run's data file by \`scripts/competitive/landscape-cli.ts\`; change the data, not this file.`,
    '> **Starting a kickoff session?** Take one card below and paste its prompt. Everything it needs is in the card or in the files it names.',
    `**${run.headline}.** ${run.lede}`,
    `**The last cards, graded.** ${gradeLine(grade)}${grade.due.length > 0 ? `\n\n${grade.due.map((d) => `- ${d}`).join('\n')}` : ''}`,
    '---\n\n## The cards',
    table(['Card', 'What', 'Kind', 'Size', 'Decisions'], run.cards.map((c) => [`[${c.id}](#${`${c.id}-${c.title}`.toLowerCase().replace(/[^a-z0-9 -]/g, '').replace(/ /g, '-')})`, c.title, c.kind, c.size, String(c.decisions.length)])),
  ];
  if (run.calls.length > 0) {
    out.push('## Your calls');
    for (const c of run.calls) out.push(`**${c.title}**\n- **Deciding:** ${c.decides}\n${c.options.map((o) => `- ${o.pick ? '**Recommended:** ' : ''}${o.label} ${o.why}`).join('\n')}\n- **After:** ${c.after}`);
  }
  for (const c of run.cards) out.push(cardMd(c, run.brief));
  out.push('---\n\n## Our own app, checked against what we say', `**${run.opens.own.title}.** ${run.opens.own.lede}`, table(['Verdict', 'What', 'Proof', 'Where', 'Next'], run.own.map((o) => [o.verdict, o.what, o.proof, `\`${o.where}\``, `${o.next}${o.link ? ` ${md(o.link)}` : ''}`])));
  out.push('## Table stakes, counted', `Culprit has ${held} of the ${common.length} most common features in full. The trackers are our watchlist, which leans toward small new apps, and a listing that says nothing counts as no, so these are floors.`, stakes(common));
  if (rising.length > 0) out.push('Less common overall, but high among the newest or the most rated:', stakes(rising));
  if (run.gaps.length > 0) out.push('### Where we fall short', table(['Feature', 'What owners say', 'Where we are', 'Next'], run.gaps.map((g) => [run.stakes.find((s) => s.feature === g.feature)?.label ?? g.feature, g.owners, g.today, `${g.next}${g.link ? ` ${md(g.link)}` : ''}`])));
  out.push('## AI: what we use', `**${run.opens.ai.title}.** ${run.opens.ai.lede}`, table(['Feature', 'Last 30 days', 'In all', 'Where it stands'], run.aiUse.map((u) => [u.name, String(u.recent), u.total.toLocaleString('en-US'), u.standing])));
  if (run.aiNo.length > 0) out.push('### AI we keep saying no to', run.aiNo.map(item).join('\n'));
  out.push('## What moved', drift === null || run.since === null ? 'No earlier snapshot to compare with.' : driftLine(drift, run.since), run.moved.map(item).join('\n'));
  if (run.next.length > 0) out.push('## Next in line', run.next.map(item).join('\n'));
  out.push('## How sure we are', skepticLine(run), run.sure.map(item).join('\n'), table(['Claim attacked', 'Verdict', 'Why'], run.verdicts.map((v) => [v.claim, v.verdict.toLowerCase(), v.why])));
  if (run.evidence.length > 0) out.push('## Evidence', run.evidence.map((l) => `- ${md(l)}`).join('\n'));
  out.push('## How the counting works', `Definitions, by feature: ${Object.entries(CODEBOOK).map(([k, v]) => `\`${k}\` ${v}`).join('; ')}.`);
  return `${linked(out.join('\n\n'))}\n`;
}
