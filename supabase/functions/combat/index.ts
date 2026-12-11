// TF Cards — mode combat (duel de draft contre un bot). Tout est décidé ici, côté serveur.
// Licence AGPL-3.0 (voir LICENSE et CREDITS.md du dépôt). Moteur : draft-engine.js (DraftGap, MIT).
import { createClient } from "jsr:@supabase/supabase-js@2";
import "./draft-engine.js";

const T = (globalThis as any).TFDraft;
const VERSION = "5";
const BASE = "https://tconstant27.github.io/tf-cards/maj-test/";
const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const ROLES = ["Top", "Jungle", "Mid", "ADC", "Support"];
const ROLE_DE = ["au top", "en jungle", "au mid", "en ADC", "en support"];
const TURN_MS = 30000;
const ROSTERS = ["nt1", "nt2", "nt3", "nt4", "nt5", "nt6", "ntpo", "ga", "lyon", "moon", "ouat", "tfnx", "2r2t", "basr", "bb"];
const SKILL: Record<string, number> = { C: 0.35, R: 0.55, P: 0.7, E: 0.85 };
// Mode histoire (Mathieu, 11/12) : 4 chapitres, difficulté croissante, chaque combat se débloque en battant le précédent.
const STORY = [
  { name: "Noob City", diff: "Facile", skill: 0.3, sets: ["tfnx", "moon", "2r2t", "bb", "ouat"] },
  { name: "Raccoon City", diff: "Moyen", skill: 0.5, sets: ["nt1", "nt2", "nt3", "nt4", "nt5", "basr"] },
  { name: "LAN", diff: "Difficile", skill: 0.7, sets: ["ga", "lyon"] },
  { name: "Nexus Tour", diff: "GLHF", skill: 0.9, sets: ["nt6", "ntpo"] },
];
const STORY_ORDER = STORY.flatMap((c) => c.sets);
const storySkill = (set: string) => STORY.find((c) => c.sets.includes(set))?.skill ?? 0.5;
const PASSIVE: Record<string, string> = { "ceo-toto": "dice", "signed-toto": "dice", "ceo-vincc": "ban5", "signed-vincc": "ban5", "ceo-momo": "swap", "signed-momo": "swap" };
const REWARD = { solo: 25, daily: 30, challenge: [0, 0, 5, 10, 25, 50, 100] }; // challenge : par nombre de victoires sur 6

// ---------- données ----------
let READY: Promise<void> | null = null;
let DATA: any = null, PRO: any = null;
let CH: Record<string, [string, number, string]> = {}; // carte -> [champion, poste (-1 = remplaçant), nom du champion]
const CARD: Record<string, any> = {};
const SETS: Record<string, any> = {};
const MAINROLE: Record<string, number> = {};
async function init() {
  const [d, p, c] = await Promise.all(["draft-data.json", "pro-data.json", "combat-cards.json"].map((f) => fetch(BASE + f + "?v=" + VERSION).then((r) => r.json())));
  DATA = d; PRO = p; T.setData(d, p); CH = c;
  for (const k in d.champ) { let b = 0, g = -1; for (const r in d.champ[k]) if (d.champ[k][r].m[0] > g) { g = d.champ[k][r].m[0]; b = +r; } MAINROLE[k] = b; }
  const { data: s } = await sb.from("sets").select("id,short,name,game,rar");
  for (const x of s!) SETS[x.id] = x;
  const { data: cs } = await sb.from("cards").select("id,set_id,rar,player");
  for (const x of cs!) CARD[x.id] = { ...x, game: SETS[x.set_id]?.game };
}
const lolCards = () => Object.keys(CH).filter((id) => CARD[id]);

// ---------- utilitaires ----------
const parisDay = () => new Date().toLocaleDateString("en-CA", { timeZone: "Europe/Paris" });
function rngFrom(seed: string) { let h = 1779033703 ^ seed.length; for (let i = 0; i < seed.length; i++) { h = Math.imul(h ^ seed.charCodeAt(i), 3432918353); h = (h << 13) | (h >>> 19); } return () => { h = Math.imul(h ^ (h >>> 16), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); h ^= h >>> 16; return (h >>> 0) / 4294967296; }; }
function shuffle<X>(a: X[], rnd = Math.random) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
const champ = (id: string) => CH[id][0];
const cname = (id: string) => CH[id][2];
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...CORS, "Content-Type": "application/json" } });
class Oops extends Error {}
const fail = (m: string) => { throw new Oops(m); };

// ---------- decks des bots ----------
function rosterScript(set: string) { // Mathieu : contre un roster, sa compo est déjà faite (ses 5 titulaires), pas de bans
  const team = [0, 1, 2, 3, 4].map((r) => lolCards().find((id) => CARD[id].set_id === set && CH[id][1] === r)!);
  const rnd = rngFrom("roster-" + set);
  return { team, backups: [[], [], [], [], []], bans: [], orderBlue: shuffle([0, 1, 2, 3, 4], rnd), orderRed: shuffle([0, 1, 2, 3, 4], rnd), reserved: team.map(champ), noBans: true };
}
function dailyScenario(day: string) { // Mathieu : 5 champions cachés, ordre de pick fixé pour chaque side, un essai par jour
  const rnd = rngFrom("daily-" + day), team: string[] = [], backups: string[][] = [], used = new Set<string>();
  for (let r = 0; r < 5; r++) {
    const pool = shuffle(lolCards().filter((id) => CH[id][1] === r && !used.has(champ(id))), rnd);
    team.push(pool[0]); used.add(champ(pool[0]));
    backups.push(pool.slice(1).filter((id) => !used.has(champ(id))).slice(0, 3));
  }
  const bans = shuffle(lolCards().filter((id) => !used.has(champ(id))), rnd).filter((id, i, a) => a.findIndex((x) => champ(x) === champ(id)) === i).slice(0, 3);
  return { team, backups, bans, orderBlue: shuffle([0, 1, 2, 3, 4], rnd), orderRed: shuffle([0, 1, 2, 3, 4], rnd) };
}
function challengeOpps(seed: string) {
  const rnd = rngFrom("challenge-" + seed);
  const c = shuffle(["nt1", "nt2", "nt3", "nt4", "nt5", "nt6"], rnd).slice(0, 2);
  const m = shuffle(["ga", "lyon", "moon", "tfnx", "2r2t", "bb"], rnd).slice(0, 2);
  const e = shuffle(["ntpo", "ouat", "basr"], rnd).slice(0, 2);
  return [...c, ...m, ...e];
}

// ---------- draft ----------
// Déroulé (Mathieu, 10/12) : dés (le plus haut choisit son side), phase de bans à part (aucune contre un roster) (on bannit n'importe quel champion du jeu),
// picks dans l'ordre du vrai jeu depuis une main de 5 cartes, puis placement des 5 cartes sur les postes.
const whoOf = (st: any, s: string) => ((s === "B") === (st.blue === "p") ? "p" : "b");
const taken = (st: any, c: string) => st.banned.includes(c) || st.picked.includes(c);
const reservedFor = (st: any, who: string, id: string) => who === "p" && (st.daily?.reserved || []).includes(champ(id));
const canPick = (st: any, id: string, who = "p") => !taken(st, champ(id)) && !reservedFor(st, who, id);
const playable = (st: any, who: string) => st[who].hand.filter((id: string) => canPick(st, id, who));
function natRole(id: string) { const r = CH[id][1]; return r >= 0 ? r : (MAINROLE[champ(id)] ?? 0); }
// Stats lues au poste joué si le champion y est assez joué en soloQ, sinon à son poste habituel.
function statsRoleFor(id: string, r: number) {
  if (id === "lyon-obli" && (r === 3 || r === 0)) return MAINROLE["gragas"]; // easter egg d'Obli
  const d = DATA.champ[champ(id)] || {};
  return (d[r]?.m[0] || 0) >= 2000 ? r : natRole(id);
}
// Hors poste : -3 points si la carte est placée ailleurs que sur son poste (remplaçants libres ; Obli libre en ADC et au Top).
const OFF_PTS = 3;
function offRole(id: string, r: number) {
  const cr = CH[id][1];
  if (cr < 0 || cr === r) return false;
  if (id === "lyon-obli" && (r === 3 || r === 0)) return false;
  return true;
}
function teamArr(st: any, who: string, roles?: string[]) {
  const R = roles || st[who].roles;
  if (R) return R.map((id: string, r: number) => ({ champ: champ(id), role: r, statsRole: statsRoleFor(id, r), card: id }));
  // pendant la draft : chaque carte à son poste habituel (premier poste libre sinon)
  const used = new Set<number>(), out: any[] = [];
  for (const id of st[who].picks) { let r = natRole(id); if (used.has(r)) r = [0, 1, 2, 3, 4].find((x) => !used.has(x))!; used.add(r); out.push({ champ: champ(id), role: r, card: id }); }
  return out;
}
function autoRoles(cards: string[]) { // meilleure répartition : d'abord éviter le hors poste, puis le poste le plus joué
  let best: string[] = cards, bs = -Infinity;
  const perm = (a: string[], k = 0) => {
    if (k === a.length) {
      let sc = 0;
      a.forEach((id, r) => { sc -= offRole(id, r) ? 100 : 0; sc += Math.log1p((DATA.champ[champ(id)] || {})[r]?.m[0] || 0); });
      if (sc > bs) { bs = sc; best = a.slice(); }
      return;
    }
    for (let i = k; i < a.length; i++) { [a[k], a[i]] = [a[i], a[k]]; perm(a, k + 1); [a[k], a[i]] = [a[i], a[k]]; }
  };
  perm(cards.slice());
  return best;
}
function draw(S: any) { while (S.hand.length < 5 && S.deck.length) S.hand.push(S.deck.shift()); }
function doBan(st: any, who: string, id: string) { st.banned.push(champ(id)); st.bans[who].push(id); st.log.push({ who, t: "ban", card: id }); st.step++; }
function doPick(st: any, who: string, id: string, from: "hand" | "deck" | "spare" | "script" = "hand") {
  const S = st[who];
  if (from === "hand") S.hand.splice(S.hand.indexOf(id), 1);
  if (from === "deck") S.deck.splice(S.deck.indexOf(id), 1);
  S.picks.push(id); st.picked.push(champ(id)); st.log.push({ who, t: "pick", card: id, from });
  draw(S); st.step++;
}
function proPresence(c: string) { const p = PRO.champ[c] || {}; let g = 0; for (const r in p) g += p[r].g[0]; return g; }
function botBan(st: any) {
  if (st.daily) { const id = st.daily.bans.find((x: string) => !taken(st, champ(x))); if (id) return id; }
  const own = new Set([...st.b.deck, ...st.b.hand].map(champ));
  const pool = [...new Set(lolCards().filter((id) => !taken(st, champ(id)) && !own.has(champ(id))))];
  if (!pool.length) return lolCards().find((id) => !taken(st, champ(id)))!;
  if (Math.random() > st.opp.skill) return pool[Math.floor(Math.random() * pool.length)];
  pool.sort((a, b) => proPresence(champ(b)) - proPresence(champ(a)));
  return pool[Math.floor(Math.random() * Math.min(6, pool.length))]; // un des champions les plus joués en pro
}
function botPick(st: any): [string, "hand" | "deck" | "spare" | "script"] | null {
  if (st.daily) { // combat du jour : 5 champions dans un ordre fixé, avec des remplaçants prévus
    const k = st.b.picks.length, sc = st.daily, order = st.blue === "b" ? sc.orderBlue : sc.orderRed, slot = order[k];
    const id = [sc.team[slot], ...sc.backups[slot]].find((x: string) => canPick(st, x, "b"));
    if (id) return [id, "script"];
  } else {
    const opts = playable(st, "b");
    if (opts.length) {
      if (Math.random() > st.opp.skill) return [opts[Math.floor(Math.random() * opts.length)], "hand"];
      const val = (id: string) => T.analyze(teamArr({ ...st, b: { ...st.b, picks: [...st.b.picks, id] } }, "b"), teamArr(st, "p")).winrate;
      return [opts.map((id: string) => [id, val(id)] as [string, number]).sort((a, b) => b[1] - a[1])[0][0], "hand"];
    }
  }
  return null;
}
function rescue(st: any, who: string) { // aucune carte jouable en main
  const S = st[who];
  if (S.mull) { S.deck.push(...S.hand); S.hand = []; shuffle(S.deck); draw(S); S.mull = false; st.log.push({ who, t: "mulligan" }); return; }
  const fromDeck = S.deck.find((id: string) => canPick(st, id, who));
  if (fromDeck) return doPick(st, who, fromDeck, "deck");
  const need = [0, 1, 2, 3, 4].filter((r) => !S.picks.some((id: string) => natRole(id) === r));
  const pool = lolCards().filter((id) => canPick(st, id, who));
  const spare = shuffle(pool.filter((id) => need.includes(CH[id][1])))[0] || shuffle(pool)[0];
  doPick(st, who, spare, "spare");
}
function startDraft(st: any) {
  const seq: any[] = [];
  if (!st.daily?.noBans) for (let i = 0; i < 3; i++) seq.push({ t: "ban", s: "B" }, { t: "ban", s: "R" });
  if (st.passive === "ban5" && !st.daily?.noBans) { const s = st.blue === "p" ? "B" : "R"; seq.push({ t: "ban", s }, { t: "ban", s }); }
  for (const s of ["B", "R", "R", "B", "B", "R", "R", "B", "B", "R"]) seq.push({ t: "pick", s });
  st.seq = seq; st.step = 0; st.phase = "draft";
  advance(st);
}
function advance(st: any, extra = 0) {
  let guard = 0;
  while (st.phase === "draft" && guard++ < 200) {
    if (st.step >= st.seq.length) { st.phase = "roles"; st.b.roles = autoRoles(st.b.picks); st.deadline = Date.now() + 60000; break; }
    const s = st.seq[st.step], who = whoOf(st, s.s);
    if (s.t === "pick" && !playable(st, who).length && !(who === "b" && st.daily)) { rescue(st, who); continue; }
    if (who === "p") { st.deadline = Date.now() + TURN_MS + extra; break; }
    if (s.t === "ban") doBan(st, "b", botBan(st));
    else { const c = botPick(st); if (c) doPick(st, "b", c[0], c[1]); else rescue(st, "b"); }
  }
}
function setRoles(st: any, roles: string[]) {
  st.p.roles = roles; st.log.push({ who: "p", t: "roles" });
  finish(st);
}
function timeoutCheck(st: any) {
  if (Date.now() <= st.deadline) return;
  if (st.phase === "side") { st.blue = "p"; st.log.push({ who: "p", t: "side", blue: true, timeout: true }); return startDraft(st); }
  if (st.phase === "roles") return setRoles(st, autoRoles(st.p.picks));
  if (st.phase !== "draft") return;
  const s = st.seq[st.step]; if (whoOf(st, s.s) !== "p") return;
  if (s.t === "ban") { const pool = lolCards().filter((id) => !taken(st, champ(id))); doBan(st, "p", pool[Math.floor(Math.random() * pool.length)]); }
  else { const o = playable(st, "p"); doPick(st, "p", o[Math.floor(Math.random() * o.length)]); }
  st.log[st.log.length - 1].timeout = true;
  advance(st);
}


// ---------- match engine (Mathieu, 11/12) ----------
// Le vainqueur est déjà tiré. On fabrique une partie crédible (≈ 30 min de jeu) qui mène à ce résultat :
// les duels de voie décident où tombent les premiers kills, le favori prend plus souvent dragons et tours,
// et une draft serrée donne parfois un retour (comeback). Coordonnées 0-100, Blue en bas à gauche.
const LANE_PT: Record<number, number[]> = { 0: [13, 16], 2: [50, 50], 3: [84, 87], 4: [84, 87] };
function simulate(st: any, r: any, blueWin: boolean, pBlue: number) {
  const B = st.blue === "p" ? "p" : "b", R = B === "p" ? "b" : "p";
  const roles: any = { B: st[B].roles, R: st[R].roles };
  const W = blueWin ? "B" : "R", L = blueWin ? "R" : "B", other = (s: string) => (s === "B" ? "R" : "B");
  const adv = [0, 0, 0, 0, 0]; // avantage de voie pour Blue, en points de %
  for (const m of r.matchups.list) if (m.lane) adv[m.a.role] = T.ratingToPct(m.rating);
  const close = Math.abs(pBlue - 0.5) < 0.12, comeback = close && Math.random() < 0.3;
  const ev: any[] = [], k: any = { B: 0, R: 0 }, rnd = Math.random, ri = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1));
  const lead = (t: number) => (comeback ? (t < 17 ? -0.17 : 0.25) : 0.12 + Math.abs(pBlue - 0.5) * 0.6); // bonus du vainqueur final
  const side = (t: number, blueBonus = 0) => { const pW = Math.min(0.92, Math.max(0.08, 0.5 + lead(t) + (W === "B" ? blueBonus : -blueBonus))); return rnd() < pW ? W : L; };
  const nm = (s: string, ro: number) => cname(roles[s][ro]);
  const de = (n: string) => (/^[AEIOUYÉÈ]/i.test(n) ? "d'" : "de ") + n; // « l'équipe d'Aurora »
  const jit = (p: number[], d = 4) => [Math.round(p[0] + (rnd() - 0.5) * d), Math.round(p[1] + (rnd() - 0.5) * d)];
  const LANE_DE = ["au top", "dans la jungle", "au mid", "en bot", "en bot"];
  const killEv = (t: number, s: string, killers: number[], victims: number[], at: number[], label = "", hidden = false) => {
    const o = other(s); k[s] += victims.length;
    const v = victims.map((x) => nm(o, x)), a = killers.map((x) => nm(s, x));
    ev.push({ t, type: "kill", side: s, x: at[0], y: at[1], actors: killers.map((x) => roles[s][x]), victims: victims.map((x) => roles[o][x]),
      text: label || `${a[0]}${a.length > 1 ? ` et ${a[1]}` : ""} ${a.length > 1 ? "éliminent" : "élimine"} ${v.join(", ")}`, hidden });
  };
  // first blood : plus probable dans la voie la plus déséquilibrée
  const lanes = [0, 2, 3], wts = lanes.map((l) => 1 + Math.abs(adv[l]));
  let x = rnd() * wts.reduce((a, b) => a + b, 0), fl = lanes[0];
  for (let i = 0; i < lanes.length; i++) { x -= wts[i]; if (x < 0) { fl = lanes[i]; break; } }
  const tFB = ri(3, 6);
  { const t = tFB, s = side(t, adv[fl] * 0.04), o = other(s), gank = rnd() < 0.35;
    const kil = fl === 3 ? [3, 4] : gank ? [fl, 1] : [fl]; killEv(t, s, kil.slice(0, fl === 3 ? 1 + (rnd() < .5 ? 1 : 0) : kil.length), [fl === 3 ? 3 : fl], jit(LANE_PT[fl]));
    ev[ev.length - 1].text = `First blood ${LANE_DE[fl]} ! ` + ev[ev.length - 1].text; void o; }
  // escarmouches de début de partie
  // (on ne les montre pas : elles font juste monter le score de kills)
  for (let i = 0, n = ri(5, 9); i < n; i++) { const t = ri(tFB + 1, 28), l = [0, 2, 3, 1][ri(0, 3)], s = side(t, l === 1 ? 0 : adv[l] * 0.03);
    const at = l === 1 ? jit(rnd() < 0.5 ? [33, 64] : [64, 35], 8) : jit(LANE_PT[l]); killEv(t, s, l === 1 ? [1] : [l, 1], [l === 4 ? 4 : l], at, "", true); }
  // objectifs
  const drag = (t: number) => { const s = side(t); ev.push({ t, type: "dragon", side: s, x: 67, y: 70, actors: [1, 3, 4].map((ro) => roles[s][ro]), text: `Dragon pour ${nm(s, 1)} et son équipe` }); };
  drag(ri(6, 7)); drag(ri(12, 13));
  { const t = ri(8, 10), s = side(t); ev.push({ t, type: "herald", side: s, x: 33, y: 30, actors: [0, 1, 2].map((ro) => roles[s][ro]), text: `Héraut pris par ${nm(s, 1)}` });
    ev.push({ t: t + 2, type: "tower", side: s, x: s === "B" ? 60 : 40, y: s === "B" ? 40 : 60, actors: [1, 2].map((ro) => roles[s][ro]), text: `Le Héraut fait tomber la tour du mid` }); }
  for (let i = 0, n = 1; i < n; i++) { const t = ri(13, 16), s = side(t), l = [0, 3][ri(0, 1)], o = other(s);
    const at = l === 0 ? (o === "R" ? [30, 10] : [10, 70]) : l === 2 ? (o === "R" ? [62, 38] : [38, 62]) : (o === "R" ? [90, 30] : [70, 90]);
    ev.push({ t, type: "tower", side: s, x: at[0], y: at[1], actors: [l, l === 3 ? 4 : 1].map((ro) => roles[s][ro]), text: `Tour ${l === 0 ? "du top" : l === 2 ? "du mid" : "du bot"} détruite par ${nm(s, l)}` }); }
  drag(ri(18, 19));
  // teamfight de milieu de partie
  { const t = ri(20, 22), s = side(t), o = other(s), dead = [0, 1, 2, 3, 4].sort(() => rnd() - 0.5).slice(0, ri(2, 4));
    if (rnd() < 0.6) killEv(t, o, [ri(0, 4)], [ri(0, 4)], jit([60, 42], 6), "", true);
    killEv(t, s, [2, 3], dead, jit([58, 44], 6), `Teamfight à la rivière gagné par l'équipe ${de(nm(s, 2))} (${dead.length} kills)`); }
  // Nashor puis fin de partie
  const tb = ri(24, 27), sb = rnd() < 0.85 ? W : L;
  ev.push({ t: tb, type: "baron", side: sb, x: 33, y: 30, actors: [0, 1, 2, 3, 4].map((ro) => roles[sb][ro]), text: `Baron Nashor pour l'équipe ${de(nm(sb, 1))}` });
  if (sb === L) { const t = tb + 2; killEv(t, W, [2, 3], [0, 1, 2].slice(0, ri(2, 3)), jit([50, 50], 8), `Le Nashor ne suffit pas : l'équipe ${de(nm(W, 2))} gagne le combat suivant`); }
  const base = W === "B" ? [88, 12] : [12, 88], te = tb + ri(4, 7);
  ev.push({ t: te - 2, type: "tower", side: W, x: W === "B" ? 80 : 20, y: W === "B" ? 20 : 80, actors: [0, 1, 2, 3, 4].map((ro) => roles[W][ro]), text: `Inhibiteur détruit` });
  { const dead = [0, 1, 2, 3, 4]; if (rnd() < 0.5) killEv(te - 1, L, [ri(0, 4)], [ri(0, 4)], jit(base, 6), "", true);
    killEv(te - 1, W, [3, 2], dead, jit(base, 6), `Ace ! L'équipe ${de(nm(W, 3))} remporte le dernier teamfight`); }
  ev.push({ t: te, type: "nexus", side: W, x: base[0], y: base[1], actors: [0, 1, 2, 3, 4].map((ro) => roles[W][ro]), text: `Nexus détruit !` });
  ev.sort((a, b) => a.t - b.t);
  // score cumulé
  const sc = { B: 0, R: 0 }; for (const e of ev) { if (e.type === "kill") sc[e.side as "B" | "R"] += e.victims.length; e.k = { B: sc.B, R: sc.R }; }
  // seuls les temps forts sont joués : first blood, objectifs, teamfights, ace, Nexus
  const shown = ev.filter((e) => !e.hidden).map((e) => { delete e.hidden; return e; });
  return { len: te, events: shown, blue: roles.B, red: roles.R, blueWin };
}

// ---------- résultat ----------
function editionBonus(st: any, who: string) {
  const n: Record<string, number> = {};
  for (const id of st[who].picks as string[]) { const s = CARD[id]?.set_id; if (s && !st.log.some((l: any) => l.card === id && l.from === "spare")) n[s] = (n[s] || 0) + 1; }
  let pts = 0; const sets: any[] = [];
  for (const [s, k] of Object.entries(n)) if (k >= 2) { pts += (k - 1) * 0.5 + (k === 5 ? 3 : 0); sets.push({ set: s, n: k }); }
  const off = st[who].roles.map((id: string, r: number) => (offRole(id, r) ? id : null)).filter(Boolean);
  pts -= off.length * OFF_PTS;
  return { rating: T.winrateToRating(Math.min(0.99, Math.max(0.01, 0.5 + pts / 100))), sets, off };
}
function finish(st: any) {
  const bt = st.blue === "p" ? "p" : "b", rt = bt === "p" ? "b" : "p";
  const r = T.analyze(teamArr(st, bt), teamArr(st, rt));
  const eb = editionBonus(st, bt), er = editionBonus(st, rt);
  const pBlue = Math.min(0.85, Math.max(0.15, T.ratingToWinrate(r.total + eb.rating - er.rating)));
  const pP = st.blue === "p" ? pBlue : 1 - pBlue;
  const win = Math.random() < pP;
  st.phase = "done";
  const sim = simulate(st, r, st.blue === "p" ? win : !win, pBlue);
  st.result = { win, pP, sim, summary: summary(st, r, st.blue === "p" ? 1 : -1, pP, st.blue === "p" ? eb : er, st.blue === "p" ? er : eb) };
}
function summary(st: any, r: any, sg: number, pP: number, myEd: any, opEd: any) {
  const P = (x: number) => T.ratingToPct(x) * sg, items: [number, string][] = [];
  const mine = (p: any) => (sg === 1 ? r.duos.a : r.duos.b).includes(p);
  const nm = (p: any) => cname(p.card);
  for (const m of r.matchups.list) if (m.lane) {
    const v = P(m.rating), me = sg === 1 ? m.a : m.e, op = sg === 1 ? m.e : m.a;
    if (v > 1.2) items.push([v, `${nm(me)} prend le dessus sur ${nm(op)} ${ROLE_DE[me.role]}`]);
    if (v < -1.2) items.push([v, `${nm(me)} souffre face à ${nm(op)} ${ROLE_DE[me.role]}`]);
  }
  for (const d of [...r.duos.a, ...r.duos.b]) {
    const v = T.ratingToPct(d.rating), ours = mine(d), pair = `${nm(d.a)} et ${nm(d.b)}`;
    if (v > 1) items.push([ours ? v : -v, ours ? `${pair} s'entendent très bien` : `En face, ${pair} forment un duo redoutable`]);
    if (v < -1) items.push([ours ? v : -v, ours ? `${pair} ne vont pas bien ensemble` : `En face, ${pair} vont mal ensemble`]);
    if (d.pro?.lift > 2 && d.pro.games >= 50) items.push([ours ? 0.9 : -0.9, ours ? `${pair}, un duo très joué chez les pros` : `En face, ${pair} est un duo très joué chez les pros`]);
  }
  for (const [side, list] of [[1, r.combos.a], [-1, r.combos.b]] as [number, any[]][]) for (const c of list) {
    const ours = side === sg, v = T.ratingToPct(c.rating);
    if (v > 0) items.push([ours ? v : -v, ours ? `Combo ${nm(c.a)} + ${nm(c.b)} de ton côté` : `Combo ${nm(c.a)} + ${nm(c.b)} en face`]);
  }
  const CL: Record<string, [string, string]> = { ctrl: ["Ta compo a plus de contrôle", "L'adversaire a plus de contrôle"], dmg: ["Ta compo frappe plus fort", "La compo adverse frappe plus fort"], util: ["Ta compo apporte plus d'utilité", "La compo adverse apporte plus d'utilité"], mob: ["Ta compo est plus mobile", "La compo adverse est plus mobile"], mono_dmg: ["Les dégâts adverses sont trop d'un seul type", "Tes dégâts sont trop d'un seul type (tout AD ou tout AP)"] };
  for (const [k, v0] of Object.entries(r.comp.parts || {}) as [string, number][]) { const v = T.ratingToPct(v0) * sg; if (Math.abs(v) > 0.8) items.push([v, v > 0 ? CL[k][0] : CL[k][1]]); }
  for (const e of myEd.sets) items.push([0.8, `Bonus d'édition : ${e.n} cartes ${SETS[e.set]?.short || e.set}${e.n === 5 ? " (roster complet !)" : ""}`]);
  for (const e of opEd.sets) items.push([-0.8, `Bonus d'édition adverse : ${e.n} cartes ${SETS[e.set]?.short || e.set}`]);
  for (const id of myEd.off) items.push([-OFF_PTS, `${cname(id)} joue hors de son poste`]);
  for (const id of opEd.off) items.push([OFF_PTS, `En face, ${cname(id)} joue hors de son poste`]);
  const plus = items.filter((x) => x[0] > 0).sort((a, b) => b[0] - a[0]).slice(0, 3).map((x) => x[1]);
  const minus = items.filter((x) => x[0] < 0).sort((a, b) => a[0] - b[0]).slice(0, 3).map((x) => x[1]);
  const head = pP >= 0.6 ? "Ta draft partait largement favorite." : pP >= 0.53 ? "Ta draft avait un léger avantage." : pP > 0.47 ? "Draft très équilibrée : tout s'est joué sur la partie." : pP > 0.4 ? "Ta draft partait un peu derrière." : "Ta draft partait nettement derrière.";
  return { head, plus, minus };
}

// ---------- vue envoyée au joueur (sans la main ni le deck du bot) ----------
function view(m: any) {
  const st = m.state, s = st.seq?.[st.step], who = s ? whoOf(st, s.s) : null, done = st.phase === "done";
  return {
    id: m.id, mode: m.mode, opp: { name: st.opp.name, set: st.opp.set || null }, phase: st.phase, blue: st.blue === "p",
    passive: st.passive, special: st.special, dice: st.dice, diceSeen: !!st.diceSeen, reserved: st.daily?.reserved ? st.daily.team : null,
    turn: st.phase === "draft" && s ? { t: s.t, mine: who === "p", n: st.step, total: st.seq.length } : null,
    seq: st.seq || [], step: st.step, deadline: st.deadline, now: Date.now(),
    hand: st.p.hand, playable: st.phase === "draft" && s?.t === "pick" && who === "p" ? playable(st, "p") : [],
    taken: lolCards().filter((id) => taken(st, champ(id)) || reservedFor(st, "p", id)),
    deckLeft: st.p.deck.length, swap: st.passive === "swap" && !st.p.swap, mull: st.p.mull,
    bans: st.bans, picks: { p: st.p.picks, b: st.b.picks }, from: Object.fromEntries(st.log.filter((l: any) => l.t === "pick").map((l: any) => [l.card, l.from])),
    myRoles: st.p.roles || null, oppRoles: done ? st.b.roles : null,
    log: st.log, result: done ? { win: st.result.win, sim: st.result.sim || null, summary: st.result.summary, reward: m.reward || 0, run: st.run || null } : null,
  };
}

// ---------- base ----------
async function getMatch(uid: string, id: number) {
  const { data } = await sb.from("combat_matches").select("*").eq("id", id).eq("user_id", uid).single();
  if (!data) fail("Match introuvable.");
  return data;
}
async function giveReward(uid: string, key: string, amount: number) {
  const { error } = await sb.from("combat_rewards").insert({ user_id: uid, key, amount });
  if (error) return 0; // déjà touchée
  if (amount > 0) { const { data: p } = await sb.from("profiles").select("shards").eq("id", uid).single(); await sb.from("profiles").update({ shards: p!.shards + amount }).eq("id", uid); }
  return amount;
}
async function save(uid: string, m: any) {
  const st = m.state, upd: any = { state: st };
  if (st.phase === "done" && m.status !== "done") {
    upd.status = "done"; upd.win = st.result.win; upd.finished_at = new Date().toISOString();
    let reward = 0;
    if (m.mode === "solo" && st.result.win) reward = await giveReward(uid, "solo:" + m.opp, REWARD.solo);
    if (m.mode === "daily" && st.result.win) reward = await giveReward(uid, "daily:" + m.day, REWARD.daily);
    if (m.mode === "challenge" && m.run_id) {
      const { data: run } = await sb.from("combat_runs").select("*").eq("id", m.run_id).single();
      const r: any = { results: (run!.results || "") + (st.result.win ? "W" : "L"), stage: run!.stage + 1, wins: run!.wins + (st.result.win ? 1 : 0), losses: run!.losses + (st.result.win ? 0 : 1), status: run!.stage + 1 >= 6 ? "done" : "playing", reward: 0 };
      if (r.status === "done") { reward = await giveReward(uid, "challenge:" + parisDay(), REWARD.challenge[r.wins]); r.reward = reward; }
      await sb.from("combat_runs").update(r).eq("id", m.run_id);
      st.run = { stage: r.stage, wins: r.wins, losses: r.losses, done: r.status === "done", results: r.results };
    }
    upd.reward = reward; m.reward = reward; m.status = "done";
  }
  await sb.from("combat_matches").update(upd).eq("id", m.id);
  return view(m);
}
async function myDeck(uid: string) {
  const { data } = await sb.from("combat_decks").select("cards,special").eq("user_id", uid).maybeSingle();
  return data || { cards: [], special: null };
}
async function owned(uid: string) {
  const { data } = await sb.from("collection").select("card_id,qty").eq("user_id", uid).gt("qty", 0);
  return new Set((data || []).map((x: any) => x.card_id));
}
async function checkDeck(uid: string, cards: string[], special: string | null) {
  if (!Array.isArray(cards) || new Set(cards).size !== cards.length) fail("Une carte est en double dans le deck.");
  if (cards.length < 15 || cards.length > 20) fail("Le deck doit faire entre 15 et 20 cartes.");
  const own = await owned(uid);
  for (const id of cards) { if (!CH[id] || !CARD[id]) fail("Seules les cartes League of Legends vont dans le deck."); if (!own.has(id)) fail("Tu ne possèdes pas toutes ces cartes."); }
  for (let r = 0; r < 5; r++) if (cards.filter((id) => CH[id][1] === r).length < 2) fail(`Il faut au moins 2 cartes ${ROLES[r]}.`);
  if (special) { if (!PASSIVE[special]) fail("Cette carte n'a pas encore de passif."); if (!own.has(special)) fail("Tu ne possèdes pas la carte spéciale."); }
}
async function newMatch(uid: string, mode: string, opp: string, oppName: string, oppDeck: string[], skill: number, runId: number | null, daily: any = null) {
  const d = await myDeck(uid);
  await checkDeck(uid, d.cards, d.special);
  const passive = d.special ? PASSIVE[d.special] : null;
  const side = (deck: string[]) => { const x = shuffle(deck.slice()); return { deck: x.slice(5), hand: x.slice(0, 5), picks: [], roles: null, mull: true, swap: false }; };
  const st: any = { opp: { name: oppName, set: SETS[opp] ? opp : null, skill }, passive, special: d.special, banned: [], picked: [], bans: { p: [], b: [] }, log: [], p: side(d.cards), b: side(oppDeck), daily };
  // Les dés (Mathieu, 10/12) : chacun lance un dé, le plus haut choisit son side ; égalité = on relance.
  // Passif toto « Dé pipé » : 4, 5 et 6 sortent deux fois plus souvent.
  const roll = (loaded: boolean) => { const w = loaded ? [1, 1, 1, 2, 2, 2] : [1, 1, 1, 1, 1, 1]; let x = Math.random() * w.reduce((a, b) => a + b, 0); for (let i = 0; i < 6; i++) { x -= w[i]; if (x < 0) return i + 1; } return 6; };
  st.dice = []; let dp = 0, db = 0;
  do { dp = roll(passive === "dice"); db = roll(false); st.dice.push([dp, db]); } while (dp === db);
  if (dp > db) { st.phase = "side"; st.deadline = Date.now() + TURN_MS + 5000; }
  else { st.blue = Math.random() < 0.6 ? "b" : "p"; st.log.push({ who: "b", t: "side", blue: st.blue === "b" }); startDraft(st); }
  const { data, error } = await sb.from("combat_matches").insert({ user_id: uid, mode, opp, run_id: runId, day: parisDay(), state: st }).select("*").single();
  if (error) fail(error.message);
  return view(data);
}

// ---------- actions ----------
async function handle(uid: string, b: any) {
  const day = parisDay();
  switch (b.action) {
    case "home": {
      const [deck, rw, cur, run, daily] = await Promise.all([
        myDeck(uid),
        sb.from("combat_rewards").select("key").eq("user_id", uid),
        sb.from("combat_matches").select("id,mode,opp").eq("user_id", uid).eq("status", "playing").limit(1),
        sb.from("combat_runs").select("*").eq("user_id", uid).eq("status", "playing").limit(1),
        sb.from("combat_matches").select("id,win,status").eq("user_id", uid).eq("mode", "daily").eq("day", day).limit(1),
      ]);
      const keys = new Set((rw.data || []).map((x: any) => x.key));
      return {
        deck, passives: PASSIVE, rewards: REWARD,
        solo: ROSTERS.map((s) => ({ set: s, name: SETS[s]?.short, rar: SETS[s]?.rar, beaten: keys.has("solo:" + s) })),
        story: STORY.map((c) => ({ name: c.name, diff: c.diff, fights: c.sets.map((s) => {
          const i = STORY_ORDER.indexOf(s);
          return { set: s, name: SETS[s]?.short, beaten: keys.has("solo:" + s), open: i === 0 || keys.has("solo:" + STORY_ORDER[i - 1]) };
        }) })),
        daily: { played: !!daily.data?.length, win: daily.data?.[0]?.win ?? null },
        challenge: { run: run.data?.[0] || null, rewardedToday: keys.has("challenge:" + day), opps: run.data?.[0]?.opps || null },
        current: cur.data?.[0] || null,
      };
    }
    case "save_deck": {
      const cards = (b.cards || []).map(String), special = b.special || null;
      await checkDeck(uid, cards, special);
      await sb.from("combat_decks").upsert({ user_id: uid, cards, special, updated_at: new Date().toISOString() });
      return { ok: true };
    }
    case "start": {
      const { data: cur } = await sb.from("combat_matches").select("*").eq("user_id", uid).eq("status", "playing").limit(1);
      if (cur?.length) fail("Tu as déjà un combat en cours.");
      if (b.mode === "solo") {
        if (!STORY_ORDER.includes(b.set)) fail("Roster inconnu.");
        const i = STORY_ORDER.indexOf(b.set);
        if (i > 0) {
          const { data: prev } = await sb.from("combat_rewards").select("key").eq("user_id", uid).eq("key", "solo:" + STORY_ORDER[i - 1]).limit(1);
          if (!prev?.length) fail("Bats d'abord le combat précédent du mode histoire.");
        }
        return await newMatch(uid, "solo", b.set, SETS[b.set].short, rosterScript(b.set).team, storySkill(b.set), null, rosterScript(b.set));
      }
      if (b.mode === "daily") {
        const { data: done } = await sb.from("combat_matches").select("id").eq("user_id", uid).eq("mode", "daily").eq("day", day).limit(1);
        if (done?.length) fail("Tu as déjà joué le combat du jour. Reviens demain !");
        return await newMatch(uid, "daily", "daily", "Équipe du jour", dailyScenario(day).team, 0.7, null, dailyScenario(day));
      }
      if (b.mode === "challenge") {
        let { data: run } = await sb.from("combat_runs").select("*").eq("user_id", uid).eq("status", "playing").limit(1).maybeSingle();
        if (!run) {
          const ins = await sb.from("combat_runs").insert({ user_id: uid, day, opps: [] }).select("*").single();
          run = ins.data; const opps = challengeOpps(String(run!.id) + uid);
          await sb.from("combat_runs").update({ opps }).eq("id", run!.id); run!.opps = opps;
        }
        const set = run!.opps[run!.stage];
        return await newMatch(uid, "challenge", set, `${SETS[set].short} · match ${run!.stage + 1}/6`, rosterScript(set).team, Math.min(0.95, 0.4 + run!.stage * 0.1), run!.id, rosterScript(set));
      }
      fail("Mode inconnu.");
    }
    case "view": case "act": case "abandon": {
      const m = await getMatch(uid, +b.id), st = m.state;
      if (m.status === "done") return view(m);
      const coin = b.action === "act" && b.kind === "seen";
      if (!coin) timeoutCheck(st);
      if (b.action === "abandon") { st.phase = "done"; st.result = { win: false, pP: 0, summary: { head: "Abandon.", plus: [], minus: [] } }; }
      if (coin) { st.diceSeen = true; if (st.phase === "draft" && whoOf(st, st.seq[st.step].s) === "p") st.deadline = Date.now() + TURN_MS; }
      else if (b.action === "act" && st.phase === "side" && b.kind === "side") { st.diceSeen = true; st.blue = b.blue ? "p" : "b"; st.log.push({ who: "p", t: "side", blue: !!b.blue }); startDraft(st); }
      else if (b.action === "act" && st.phase === "roles" && b.kind === "roles") {
        const roles = (b.roles || []).map(String);
        if (roles.length !== 5 || [...roles].sort().join() !== [...st.p.picks].sort().join()) fail("Place tes 5 cartes, une par poste.");
        setRoles(st, roles);
      } else if (b.action === "act" && st.phase === "draft") {
        const s = st.seq[st.step];
        if (whoOf(st, s.s) !== "p") fail("Ce n'est pas ton tour.");
        if (b.kind === "swap") {
          if (st.passive !== "swap" || st.p.swap) fail("Passif déjà utilisé.");
          st.p.deck.push(...st.p.hand); st.p.hand = []; shuffle(st.p.deck); draw(st.p); st.p.swap = true; st.log.push({ who: "p", t: "swap" });
          advance(st);
        } else if (b.kind === "ban" && s.t === "ban") {
          if (!CH[b.card] || taken(st, champ(b.card))) fail("Ce champion n'est plus disponible.");
          doBan(st, "p", b.card); advance(st);
        } else if (b.kind === "play" && s.t === "pick") {
          if (!playable(st, "p").includes(b.card)) fail("Cette carte ne peut pas être jouée.");
          doPick(st, "p", b.card); advance(st);
        }
      }
      return await save(uid, m);
    }
  }
  fail("Action inconnue.");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    READY ??= init();
    await READY;
    const token = (req.headers.get("Authorization") || "").replace("Bearer ", "");
    const { data: u } = await sb.auth.getUser(token);
    if (!u?.user) return json({ error: "Connecte-toi pour jouer." }, 401);
    const uid = u.user.id;
    const [{ data: prof }, { data: open }] = await Promise.all([
      sb.from("profiles").select("pseudo").eq("id", uid).single(),
      sb.from("settings").select("value").eq("key", "combat_open").maybeSingle(),
    ]);
    if (open?.value !== true && (prof?.pseudo || "").toLowerCase() !== "toto") return json({ error: "Le mode combat arrive le 14 décembre à 20h !" }, 403);
    return json(await handle(uid, await req.json()));
  } catch (e) {
    if (e instanceof Oops) return json({ error: e.message }, 400);
    console.error(e);
    READY = null;
    return json({ error: "Erreur du serveur de combat." }, 500);
  }
});
