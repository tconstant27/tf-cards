// TF Cards — mode combat (duel de draft contre un bot). Tout est décidé ici, côté serveur.
// Licence AGPL-3.0 (voir LICENSE et CREDITS.md du dépôt). Moteur : draft-engine.js (DraftGap, MIT).
import { createClient } from "jsr:@supabase/supabase-js@2";
import "./draft-engine.js";

const T = (globalThis as any).TFDraft;
const VERSION = "21";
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
// Mathieu (14/12) : en mode histoire, il faut une bonne compo et le bon plan pour gagner. Chaque roster grossit l'écart
// entre une bonne et une mauvaise draft (k) puis le décale (a, en points de %). Réglé sur des parties simulées :
// joueur au hasard / bon joueur (meilleure de 40 compos, meilleur plan) = Facile 40/75 %, Moyen 20/55 %, Difficile 10/40 %, GLHF 5/25 %.
const STORY_AMP: Record<string, { k: number; a: number }> = { tfnx: { k: 1.8, a: 9 }, moon: { k: 2.0, a: -16 }, "2r2t": { k: 2.0, a: 7 }, bb: { k: 2.2, a: -32 }, ouat: { k: 2.0, a: -7 }, nt1: { k: 2.2, a: -80 }, nt2: { k: 1.6, a: -13 }, nt3: { k: 2.0, a: -35 }, nt4: { k: 1.8, a: -9 }, nt5: { k: 1.6, a: -11 }, basr: { k: 1.8, a: -6 }, ga: { k: 1.6, a: -42 }, lyon: { k: 1.8, a: -23 }, nt6: { k: 1.4, a: -47 }, ntpo: { k: 1.2, a: -43 } };
const storySkill = (set: string) => STORY.find((c) => c.sets.includes(set))?.skill ?? 0.5;
// Passifs (Mathieu, 14/12). Une carte spéciale par deck. Son niveau = ses étoiles (0 à 3), +1 pour une Signée (max 3).
//   dice (toto) : 4, 5 et 6 sortent plus souvent · discard (Momo) : défausse les cartes choisies et repioche autant
//   fetch (Vincc) : pioche une carte du poste choisi · boost : chaque carte visée jouée dans les 5 donne des points de %.
const PASSIVE: Record<string, any> = {
  "ceo-toto": { k: "dice" }, "signed-toto": { k: "dice" },
  "ceo-momo": { k: "discard" }, "signed-momo": { k: "discard" },
  "ceo-vincc": { k: "fetch" }, "signed-vincc": { k: "fetch" },
  "ceo-vtm": { k: "boost", names: ["toto", "vincc", "momo"], what: "les cartes Toto, Vincc et Momo" },
  "speciales-les": { k: "boost", sets: ["lyon"], what: "les cartes LES" },
  "speciales-ga": { k: "boost", sets: ["ga"], what: "les cartes GA" },
  "legends-aon": { k: "boost", one: true, names: ["nono"], what: "les cartes Nono" }, "signed-aon": { k: "boost", one: true, names: ["nono"], what: "les cartes Nono" },
  "legends-kgb": { k: "boost", one: true, names: ["nika"], what: "les cartes Nika" }, "signed-kgb": { k: "boost", one: true, names: ["nika"], what: "les cartes Nika" },
  "legends-morro": { k: "boost", one: true, names: ["morro"], what: "les cartes Morro" }, "signed-morro": { k: "boost", one: true, names: ["morro"], what: "les cartes Morro" },
};
// Équilibrage (Mathieu, 14/12, après simulation) : chaque passif vaut environ +3 pts à 0★ et +7 pts à 3★.
// Boost d'un seul joueur (une seule carte jouable) : fort par carte ; boost d'équipe : moins par carte, 3 cartes comptées au maximum.
const P_USES = [1, 1, 2, 3], P_DICE = [2, 2.5, 3, 4], P_TOTO = [2, 3, 4, 5], P_BOOST1 = [3, 4.5, 6, 7.5], P_BOOSTN = [1.2, 1.8, 2.4, 3], BOOST_MAX = 3; // par niveau 0 à 3
const boostPer = (id: string, lv: number) => (PASSIVE[id]?.one ? P_BOOST1 : P_BOOSTN)[lv];
const pLevel = (id: string, stars: number) => Math.min(3, (stars || 0) + (id.startsWith("signed-") ? 1 : 0));
function passiveTxt(id: string, lv: number) {
  const p = PASSIVE[id], n = P_USES[lv], fois = n > 1 ? `${n} fois` : "une fois";
  if (p.k === "dice") return `Dé pipé : 4, 5 et 6 sortent ${String(P_DICE[lv]).replace(".", ",")} fois plus souvent, et +${P_TOTO[lv]} % de victoire si tu gagnes les dés`;
  if (p.k === "discard") return `${fois[0].toUpperCase() + fois.slice(1)} par draft : défausse les cartes de ton choix et repioche-en autant`;
  if (p.k === "fetch") return `${fois[0].toUpperCase() + fois.slice(1)} par draft : pioche une carte du poste de ton choix`;
  if (p.one) return `+${String(boostPer(id, lv)).replace(".", ",")} % de victoire si tu joues une carte ${p.what.replace("les cartes ", "")}`;
  return `+${String(boostPer(id, lv)).replace(".", ",")} % de victoire par carte jouée parmi ${p.what} (${BOOST_MAX} cartes max)`;
}
const boosted = (id: string, card: string) => { const p = PASSIVE[id], c = CARD[card]; if (!p || p.k !== "boost" || !c) return false; return (p.sets || []).includes(c.set_id) || (p.names || []).includes(String(c.name).toLowerCase()); };
async function specialStars(uid: string, ids: string[]) { const { data } = await sb.from("collection").select("card_id,stars").eq("user_id", uid).in("card_id", ids); return Object.fromEntries((data || []).map((x: any) => [x.card_id, x.stars || 0])); }
// Énergie (Mathieu, 14/12) : 5 max, +1 par heure, 1 par combat du mode histoire et 1 par série de Challenge (fonctions SQL energy_*).
async function spendEnergy(uid: string) { const d = await myDeck(uid); await checkDeck(uid, d.cards, d.special); // deck valide avant de payer
  const { error } = await sb.rpc("energy_spend_for", { p_user: uid }); if (error) fail(error.message); }
const REWARD = { solo: 25, daily: 30, challenge: [0, 0, 5, 10, 25, 50, 100] }; // challenge : par nombre de victoires sur 6

// ---------- données ----------
let READY: Promise<void> | null = null;
let DATA: any = null, PRO: any = null, AFF: Record<string, number[]> = {};
let CH: Record<string, [string, number, string]> = {}; // carte -> [champion, poste (-1 = remplaçant), nom du champion]
const CARD: Record<string, any> = {};
const SETS: Record<string, any> = {};
const MAINROLE: Record<string, number> = {};
async function init() {
  const [d, p, c, a] = await Promise.all(["draft-data.json", "pro-data.json", "combat-cards.json", "plan-data.json"].map((f) => fetch(BASE + f + "?v=" + VERSION).then((r) => r.json())));
  DATA = d; PRO = p; T.setData(d, p); CH = c; AFF = a;
  for (const k in d.champ) { let b = 0, g = -1; for (const r in d.champ[k]) if (d.champ[k][r].m[0] > g) { g = d.champ[k][r].m[0]; b = +r; } MAINROLE[k] = b; }
  const { data: s } = await sb.from("sets").select("id,short,name,game,rar");
  for (const x of s!) SETS[x.id] = x;
  const { data: cs } = await sb.from("cards").select("id,set_id,rar,player,name");
  for (const x of cs!) CARD[x.id] = { ...x, game: SETS[x.set_id]?.game };
  archBase();
  for (const r of ROSTERS) { const t = rosterScript(r).team; ROSTER_PLAN[r] = { ...autoPlan(t), lane: ROSTER_LANE[r] ?? 2 }; STORY_PLAN[r] = storyPlan(r, t); }
}
const lolCards = () => Object.keys(CH).filter((id) => CARD[id]);

// ---------- utilitaires ----------
const parisDay = () => new Date().toLocaleDateString("en-CA", { timeZone: "Europe/Paris" });
function rngFrom(seed: string) { let h = 1779033703 ^ seed.length; for (let i = 0; i < seed.length; i++) { h = Math.imul(h ^ seed.charCodeAt(i), 3432918353); h = (h << 13) | (h >>> 19); } return () => { h = Math.imul(h ^ (h >>> 16), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); h ^= h >>> 16; return (h >>> 0) / 4294967296; }; }
function shuffle<X>(a: X[], rnd = Math.random) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
const champ = (id: string) => CH[id][0];
const cname = (id: string) => CARD[id]?.name || CH[id][2]; // Mathieu (11/12) : on nomme la carte (Nika), pas le champion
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
// Mathieu (14/12) : une carte dont le champion est banni ou déjà pris ne peut plus aller en main :
// elle sort de la main, et les nouvelles cartes piochées sautent ces champions.
function fixHands(st: any) {
  for (const w of ["p", "b"]) {
    const S = st[w]; if (!S?.hand) continue;
    const bad = S.hand.filter((id: string) => taken(st, champ(id)));
    if (!bad.length && S.hand.length >= 5) continue;
    S.hand = S.hand.filter((id: string) => !bad.includes(id)); S.out = (S.out || []).concat(bad);
    while (S.hand.length < 5 && S.deck.length) { const id = S.deck.shift(); if (taken(st, champ(id))) S.out.push(id); else S.hand.push(id); }
  }
}
function doBan(st: any, who: string, id: string) { st.banned.push(champ(id)); st.bans[who].push(id); st.log.push({ who, t: "ban", card: id }); st.step++; fixHands(st); }
function doPick(st: any, who: string, id: string, from: "hand" | "deck" | "spare" | "script" = "hand") {
  const S = st[who];
  if (from === "hand") S.hand.splice(S.hand.indexOf(id), 1);
  if (from === "deck") S.deck.splice(S.deck.indexOf(id), 1);
  S.picks.push(id); st.picked.push(champ(id)); st.log.push({ who, t: "pick", card: id, from });
  draw(S); st.step++; fixHands(st);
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
  if (S.mull) { S.deck.push(...S.hand); S.hand = []; shuffle(S.deck); draw(S); fixHands(st); S.mull = false; st.log.push({ who, t: "mulligan" }); return; }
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
    if (st.step >= st.seq.length) { st.phase = "roles"; if (!st.pvp) st.b.roles = autoRoles(st.b.picks); st.deadline = Date.now() + 60000; break; }
    const s = st.seq[st.step], who = whoOf(st, s.s);
    if (s.t === "pick" && !playable(st, who).length && !(who === "b" && st.daily)) { rescue(st, who); continue; }
    if (who === "p" || (st.pvp && who === "b")) { st.deadline = Date.now() + TURN_MS + extra; break; }
    if (s.t === "ban") doBan(st, "b", botBan(st));
    else { const c = botPick(st); if (c) doPick(st, "b", c[0], c[1]); else rescue(st, "b"); }
  }
}
function setRoles(st: any, roles: string[]) {
  st.p.roles = roles; st.log.push({ who: "p", t: "roles" });
  if (st.pvp && !st.b.roles) return; // en ligne : on attend le placement de l'adversaire
  finish(st);
}
function timeoutCheck(st: any) {
  if (Date.now() <= st.deadline) return;
  if (st.phase === "side") { const w = st.sideWho || "p"; st.blue = w; st.log.push({ who: w, t: "side", blue: true, timeout: true }); return startDraft(st); }
  if (st.phase === "roles") {
    if (st.pvp) { if (!st.p.roles) st.p.roles = autoRoles(st.p.picks); if (!st.b.roles) st.b.roles = autoRoles(st.b.picks); return finish(st); }
    return setRoles(st, autoRoles(st.p.picks));
  }
  if (st.phase === "game") { if (st.game?.pending) decide(st, st.game.pending.options[st.game.pending.def].id); return; }
  if (st.phase !== "draft") return;
  const s = st.seq[st.step], w = whoOf(st, s.s); if (w !== "p" && !st.pvp) return; // en ligne : le temps de chacun des deux joueurs
  if (s.t === "ban") { const pool = lolCards().filter((id) => !taken(st, champ(id))); doBan(st, w, pool[Math.floor(Math.random() * pool.length)]); }
  else { const o = playable(st, w); doPick(st, w, o[Math.floor(Math.random() * o.length)]); }
  st.log[st.log.length - 1].timeout = true;
  advance(st);
}
// En ligne (Mathieu, 14/12) : la partie est enregistrée du point de vue du joueur qui a invité (p).
// Pour l'invité, on retourne l'état (p <-> b) : tout le reste du code joue alors pour lui comme « p ».
function swapSt(st: any) {
  const o: any = { ...st, p: st.b, b: st.p, plan: st.oplan, oplan: st.plan, opp: st.oppB, oppB: st.opp };
  if (st.blue) o.blue = st.blue === "p" ? "b" : "p";
  if (st.sideWho) o.sideWho = st.sideWho === "p" ? "b" : "p";
  o.bans = { p: st.bans.b, b: st.bans.p };
  o.log = st.log.map((l: any) => ({ ...l, who: l.who === "p" ? "b" : l.who === "b" ? "p" : l.who }));
  const mine = { passive: st.passive, special: st.special, plv: st.plv, pleft: st.pleft, diceWin: st.diceWin, boostN: st.boostN };
  Object.assign(o, st.bp || { passive: null, special: null, plv: 0, pleft: 0, diceWin: false, boostN: 0 }); o.bp = mine;
  o.diceSeen = st.diceSeenB; o.diceSeenB = st.diceSeen;
  o.dice = (st.dice || []).map((d: number[]) => [d[1], d[0]]);
  if (st.game) { const g = st.game; o.game = { ...g, p: 1 - g.p, p0: 1 - g.p0, ctx: { ...g.ctx, me: g.ctx.me === "B" ? "R" : "B" }, sum: g.sumB || g.sum, sumB: g.sum }; }
  if (st.result) { const r = st.result; o.result = { ...r, win: !r.win, pP: 1 - (r.pP || 0), summary: r.summaryB || r.summary, summaryB: r.summary }; }
  return o;
}


// ---------- plan de jeu (Mathieu, 11/12, façon Football Manager) ----------
// Enregistré avec le deck. Il pèse un peu dès le départ (s'il colle à la compo) et oriente les décisions en jeu.
// Mathieu (14/12) : « Style » et « Approche » remplacés par le type de compo de ban-teemo (engage, split, teamfight, protect, pick = catch).
const PLAN_DEF: any = { tempo: "mid", lane: 2, obj: "mix", comp: "mix" };
const PLAN_OK: any = { tempo: ["early", "mid", "late"], lane: [0, 2, 3], obj: ["drakes", "mix", "baron"], comp: ["engage", "pick", "teamfight", "protect", "split", "mix"] };
function cleanPlan(p: any) {
  const o: any = {}; for (const k in PLAN_DEF) o[k] = PLAN_OK[k].includes(p?.[k]) ? p[k] : PLAN_DEF[k];
  if (!PLAN_OK.comp.includes(p?.comp) && p) o.comp = p.fight === "split" ? "split" : p.engage === "engage" ? "engage" : p.fight === "team" || p.engage === "poke" ? "teamfight" : "mix"; // anciens plans
  return o;
}
const LANE_NAME: Record<number, string> = { 0: "le top", 1: "la jungle", 2: "le mid", 3: "la botlane", 4: "la botlane" };
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));

// ---------- match engine avec décisions (Mathieu, 11/12) ----------
// Après la draft, la partie se joue étape par étape sur le serveur. À certains moments (2 à 5 par partie),
// elle s'arrête et le joueur choisit quoi faire. Chaque choix a une chance de réussir qui dépend de la draft
// (duels de voie, compo), du plan de jeu et de l'avance du moment ; il fait monter ou baisser la chance de victoire.
// La draft reste la base : les choix pèsent environ 10 à 15 points de % au total. Coordonnées 0-100, Blue en bas à gauche.
const LANE_PT: Record<number, number[]> = { 0: [13, 16], 1: [33, 64], 2: [50, 50], 3: [84, 87], 4: [84, 87] };
function gameCtx(st: any, r: any) {
  const me = st.blue === "p" ? "B" : "R", sg = me === "B" ? 1 : -1;
  const adv = [0, 0, 0, 0, 0]; // avantage de voie du joueur, en points de %
  for (const m of r.matchups.list) if (m.lane) adv[m.a.role] = T.ratingToPct(m.rating) * sg;
  const ta = r.comp.a || {}, tb = r.comp.b || {}, mine = me === "B" ? ta : tb, opp = me === "B" ? tb : ta;
  const d = (k: string) => (mine[k] || 0) - (opp[k] || 0);
  return { me, adv, ctrl: d("ctrl"), dmg: d("dmg"), util: d("util"), mob: d("mob") };
}
// ---------- types de compo (ban-teemo, AGPL-3.0 : knowledge/archetype_counters.json et knowledge_base.json) ----------
// Note de chaque champion sur 5 types (plan-data.json : [tempo, objectifs, engage, split, teamfight, protect, pick]).
// Compo d'une équipe = somme des notes de ses 5 champions, ramenée à 100 % (comme ArchetypeService.calculate_team_archetype).
// Plan contre plan = matrice pierre-feuille-ciseaux de ban-teemo (1,2 = avantage, 0,8 = désavantage).
const ARCH = ["engage", "split", "teamfight", "protect", "pick"];
const ARCH_VS: Record<string, Record<string, number>> = {
  engage: { engage: 1.0, split: 1.2, teamfight: 1.2, protect: 0.8, pick: 0.8 },
  split: { engage: 0.8, split: 1.0, teamfight: 1.2, protect: 1.2, pick: 0.8 },
  teamfight: { engage: 0.8, split: 0.8, teamfight: 1.0, protect: 1.2, pick: 1.2 },
  protect: { engage: 1.2, split: 0.8, teamfight: 0.8, protect: 1.0, pick: 1.2 },
  pick: { engage: 1.2, split: 1.2, teamfight: 0.8, protect: 0.8, pick: 1.0 },
};
// force de chaque type en début (avant 15 min), milieu et fin de partie (ban-teemo, power_curve)
const ARCH_CURVE: Record<string, number[]> = { engage: [0.7, 0.9, 0.6], split: [0.5, 0.7, 0.9], teamfight: [0.5, 0.8, 0.9], protect: [0.3, 0.6, 1.0], pick: [0.6, 0.9, 0.5] };
const ARCH_BASE: Record<string, number> = {}; // part moyenne de chaque type sur tous les champions du jeu (le teamfight est le plus courant)
function archBase() { let tot = 0; for (const a of ARCH) ARCH_BASE[a] = 0; for (const k in AFF) ARCH.forEach((a, i) => { ARCH_BASE[a] += AFF[k][2 + i]; tot += AFF[k][2 + i]; }); for (const a of ARCH) ARCH_BASE[a] /= tot || 1; }
const archVs = (a: string, b: string) => (ARCH_VS[a] && ARCH_VS[a][b]) || 1;
const curveB = (comp: string, t: number) => (ARCH_CURVE[comp] ? (ARCH_CURVE[comp][t < 15 ? 0 : t < 25 ? 1 : 2] - 0.7) * 0.1 : 0);
function teamArch(roles: string[]) { // part de chaque type dans la compo
  const s: Record<string, number> = {}; let tot = 0;
  for (const a of ARCH) s[a] = 0;
  for (const id of roles) { const v = AFF[champ(id)]; if (!v) continue; ARCH.forEach((a, i) => { s[a] += v[2 + i]; tot += v[2 + i]; }); }
  if (tot > 0) for (const a of ARCH) s[a] /= tot;
  return s;
}
function teamTempo(roles: string[]) { const s = [0, 0]; for (const id of roles) { const v = AFF[champ(id)] || [0, 0]; s[0] += v[0] / roles.length; s[1] += v[1] / roles.length; } return s; }
// Plan de jeu de chaque roster (Mathieu, 14/12) : calculé à partir des 5 titulaires (type de compo principal façon ban-teemo).
const ROSTER_PLAN: Record<string, any> = {};
const ROSTER_LANE: Record<string, number> = { tfnx: 0, moon: 0, "2r2t": 0, bb: 0, ouat: 3, nt1: 0, nt2: 3, nt3: 2, nt4: 2, nt5: 3, basr: 3, ga: 2, lyon: 3, nt6: 0, ntpo: 0 }; // voie prioritaire : la voie la plus early du roster
function autoPlan(roles: string[], laneAdv?: number[]) { // plan conseillé pour une compo
  const T2 = teamTempo(roles), A = teamArch(roles);
  return { tempo: T2[0] < -0.04 ? "early" : T2[0] > 0.04 ? "late" : "mid", obj: T2[1] < -0.04 ? "baron" : T2[1] > 0.04 ? "drakes" : "mix",
    comp: ARCH.slice().sort((x, y) => A[y] / ARCH_BASE[y] - A[x] / ARCH_BASE[x])[0], /* le type le plus marqué par rapport à la moyenne */ lane: laneAdv ? [0, 2, 3].sort((x, y) => laneAdv[y] - laneAdv[x])[0] : 2 };
}
// Mode histoire (Mathieu, 14/12) : le plan du roster dépend de la difficulté du chapitre.
// Facile = le plan qui colle le moins à ses champions ; Moyen = plan équilibré ; Difficile = plan du roster (type le plus marqué) ;
// GLHF = le plan qui colle le mieux à ses champions (meilleur score parmi tous les plans possibles).
const STORY_PLAN: Record<string, any> = {};
function storyPlan(set: string, roles: string[]) {
  const diff = STORY.find((c) => c.sets.includes(set))?.diff, lane = ROSTER_LANE[set] ?? 2, zero = [0, 0, 0, 0, 0];
  if (diff === "Moyen") return { ...PLAN_DEF, lane };
  if (diff === "Difficile") return { ...autoPlan(roles), lane };
  const all: any[] = [];
  for (const tempo of PLAN_OK.tempo) for (const obj of PLAN_OK.obj) for (const comp of PLAN_OK.comp) all.push({ tempo, obj, comp, lane });
  all.sort((a, b) => planFit(b, roles, zero) - planFit(a, roles, zero));
  return diff === "Facile" ? all[all.length - 1] : all[0];
}
// Points de % gagnés par un plan selon la compo qui le joue
function planFit(plan: any, roles: string[], laneAdv: number[]) {
  const T2 = teamTempo(roles), A = teamArch(roles); let pts = 0;
  if (plan.tempo === "early") pts -= T2[0] * 2; if (plan.tempo === "late") pts += T2[0] * 2;
  if (plan.obj === "baron") pts -= T2[1] * 1.5; if (plan.obj === "drakes") pts += T2[1] * 1.5;
  if (plan.comp !== "mix") pts += clamp((A[plan.comp] - ARCH_BASE[plan.comp]) * 15, -3, 4); // par rapport à la part moyenne de ce type
  pts += clamp((laneAdv[plan.lane] + (plan.lane === 3 ? laneAdv[4] : 0)) * 0.4, -1.5, 2);
  return pts;
}
// Plan contre plan (pour moi) : matrice ban-teemo, pondérée par la façon dont chaque équipe joue vraiment son type
function planVs(me: any, op: any, myRoles: string[], opRoles: string[], adv: number[]) {
  let pts = 0;
  if (me.comp !== "mix" && op.comp !== "mix") {
    const fm = clamp(teamArch(myRoles)[me.comp] / ARCH_BASE[me.comp], 0.3, 1.5), fo = clamp(teamArch(opRoles)[op.comp] / ARCH_BASE[op.comp], 0.3, 1.5);
    pts += (archVs(me.comp, op.comp) - 1) * 10 * (fm + fo) / 2; // ±2 points
  }
  if (me.lane === op.lane) pts += clamp((adv[me.lane] + (me.lane === 3 ? adv[4] : 0)) * 0.4, -1.5, 1.5); // même voie : le gagnant de la voie prend tout
  return pts;
}
// un pas de jeu : un événement automatique ou une décision
function buildScript(st: any) {
  const pl = st.plan, steps: string[] = [];
  if (pl.tempo === "early" || st.oplan?.tempo === "early" || Math.random() < 0.4) steps.push("D:invade");
  steps.push("fb", "D:dragon", "herald", "dragon", "tower");
  if (pl.comp !== "teamfight" || Math.random() < 0.5) steps.push("D:pick");
  steps.push("dragon", "fight", "D:baron", "end");
  return steps;
}
// Mathieu (14/12) : dans le récit, « Stayn (Garen) » à la couleur de son side ({B|…} ou {R|…}, colorié par le jeu),
// et « ton équipe » / « l'équipe adverse » au lieu de « l'équipe de Dex ».
const tagName = (s: string, id: string) => `{${s}|${cname(id)} (${CH[id]?.[2] || champ(id)})}`;
function gNames(st: any) { const B = st.blue === "p" ? "p" : "b", R = B === "p" ? "b" : "p"; return { B: st[B].roles, R: st[R].roles }; }
function gPush(st: any, e: any) { const g = st.game; if (e.type === "kill") g.k[e.side] += e.victims.length; e.k = { ...g.k }; g.ev.push(e); g.t = Math.max(g.t, e.t); }
function gHidden(st: any, upTo: number) { // petits kills non montrés : ils font juste monter le score
  const g = st.game, me = g.ctx.me, op = me === "B" ? "R" : "B";
  for (let i = 0, n = Math.floor(Math.random() * 3); i < n; i++) g.k[Math.random() < g.p ? me : op] += 1;
  void upTo;
}
function runGame(st: any) {
  st.oplan ??= cleanPlan(null); // matchs commencés avant le plan adverse
  const g = st.game, roles = gNames(st), me = g.ctx.me, op = me === "B" ? "R" : "B", rnd = Math.random;
  const ri = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1));
  const nm = (s: string, ro: number) => tagName(s, roles[s][ro]);
  const eq = (s: string) => (st.pvp ? `{e:${s}}` : s === me ? "ton équipe" : "l'équipe adverse"), Eq = (s: string) => (st.pvp ? `{E:${s}}` : s === me ? "Ton équipe" : "L'équipe adverse");
  const de = (n: string) => (/^[AEIOUYÉÈ]/i.test(n) ? "d'" : "de ") + n;
  const jit = (p: number[], d = 4) => [Math.round(p[0] + (rnd() - 0.5) * d), Math.round(p[1] + (rnd() - 0.5) * d)];
  const ids = (s: string, ros: number[]) => ros.map((x) => roles[s][x]);
  const tp = (pl: any, t: number) => (pl.tempo === "early" ? (t < 15 ? 0.06 : -0.04) : pl.tempo === "late" ? (t < 15 ? -0.04 : 0.06) : 0);
  const tempoB = (t: number) => tp(st.plan, t) - tp(st.oplan, t) + curveB(st.plan.comp, t) - curveB(st.oplan.comp, t);
  const who = (t: number, bonus = 0) => (rnd() < clamp(0.5 + (g.p - 0.5) * 0.9 + tempoB(t) + bonus, 0.1, 0.9) ? me : op);
  const shift = (s: string, v: number) => { g.p = clamp(g.p + (s === me ? v : -v) / 100, 0.05, 0.95); };
  const dragon = (t: number, s: string, text = "") => { gPush(st, { t, type: "dragon", side: s, x: 67, y: 70, actors: ids(s, [1, 3, 4]), text: text || `Dragon pour ${eq(s)}` }); };
  while (g.todo.length) {
    const step = g.todo[0];
    if (step.startsWith("D:")) { g.todo.shift(); g.pending = makeDecision(st, step.slice(2)); st.deadline = Date.now() + 180000; return; }
    g.todo.shift();
    if (step === "fb") {
      const lanes = [0, 2, 3], w = lanes.map((l) => 1 + Math.abs(g.ctx.adv[l]));
      let x = rnd() * w.reduce((a, b) => a + b, 0), fl = 0; for (let i = 0; i < 3; i++) { x -= w[i]; if (x < 0) { fl = lanes[i]; break; } }
      if (g.firstBlood) continue;
      const t = Math.max(g.t + 1, ri(3, 6)), s = who(t, g.ctx.adv[fl] * 0.03), o = s === "B" ? "R" : "B";
      const kil = fl === 3 ? [3, 4] : rnd() < 0.35 ? [fl, 1] : [fl];
      gPush(st, { t, type: "kill", side: s, x: LANE_PT[fl][0], y: LANE_PT[fl][1], actors: ids(s, kil), victims: ids(o, [fl]), text: `First blood ${["au top", "", "au mid", "en bot"][fl]} ! ${nm(s, kil[0])} élimine ${nm(o, fl)}` });
      shift(s, 1); g.firstBlood = true;
    } else if (step === "herald") {
      const t = Math.max(g.t + 1, ri(8, 10)), s = who(t, (st.plan.obj === "baron" ? 0.08 : 0) - (st.oplan.obj === "baron" ? 0.08 : 0));
      gPush(st, { t, type: "herald", side: s, x: 33, y: 30, actors: ids(s, [0, 1, 2]), text: `Héraut pris par ${nm(s, 1)}` });
      gPush(st, { t: t + 2, type: "tower", side: s, x: s === "B" ? 60 : 40, y: s === "B" ? 40 : 60, actors: ids(s, [1, 2]), text: `Le Héraut fait tomber la tour du mid` }); shift(s, 1);
    } else if (step === "dragon") {
      gHidden(st, 0);
      const t = Math.max(g.t + 2, g.ev.filter((e: any) => e.type === "dragon").length < 2 ? 12 : 18), s = who(t, (st.plan.obj === "drakes" ? 0.08 : 0) - (st.oplan.obj === "drakes" ? 0.08 : 0));
      dragon(t, s); shift(s, 1);
    } else if (step === "tower") {
      const t = Math.max(g.t + 1, ri(13, 16)), s = who(t), o = s === "B" ? "R" : "B", l = rnd() < 0.5 ? 0 : 3;
      const at = l === 0 ? (o === "R" ? [30, 10] : [10, 70]) : (o === "R" ? [90, 30] : [70, 90]);
      gPush(st, { t, type: "tower", side: s, x: at[0], y: at[1], actors: ids(s, [l, l === 3 ? 4 : 1]), text: `Tour ${l === 0 ? "du top" : "du bot"} détruite par ${nm(s, l)}` }); shift(s, 0.5);
    } else if (step === "fight") {
      gHidden(st, 0);
      const t = Math.max(g.t + 1, ri(20, 22)), s = who(t, (st.plan.comp === "teamfight" ? 0.04 : 0) - (st.oplan.comp === "teamfight" ? 0.04 : 0)), o = s === "B" ? "R" : "B", n = ri(2, 4);
      const dead = [0, 1, 2, 3, 4].sort(() => rnd() - 0.5).slice(0, n);
      gPush(st, { t, type: "kill", side: s, x: 58, y: 44, actors: ids(s, [2, 3]), victims: ids(o, dead), text: `Teamfight à la rivière gagné par ${eq(s)} (${n} kills)` }); shift(s, 1.5);
    } else if (step === "end") return endGame(st);
  }
}
// Les décisions. s = chance de réussite (cachée), a = points de % gagnés si ça réussit (perdus sinon).
const DEC_SPREAD = (globalThis as any).DEC_SPREAD ?? 1.4, DEC_WEIGHT = (globalThis as any).DEC_WEIGHT ?? 1.5, DEC_BONUS = (globalThis as any).DEC_BONUS ?? 3; // simulé : toujours bien décider ≈ 42 % de victoires, au hasard ≈ 22 %, toujours mal ≈ 8 % (même draft)
function makeDecision(st: any, kind: string) {
  const g = st.game, c = g.ctx, pl = st.plan, ol = st.oplan, lead = g.p - 0.5, roles = gNames(st), me = c.me, op = me === "B" ? "R" : "B";
  const nm = (s: string, ro: number) => tagName(s, roles[s][ro]);
  const eq = (s: string) => (st.pvp ? `{e:${s}}` : s === me ? "ton équipe" : "l'équipe adverse"), Eq = (s: string) => (st.pvp ? `{E:${s}}` : s === me ? "Ton équipe" : "L'équipe adverse");
  const S = (x: number) => clamp(x, 0.12, 0.88);
  const say = (v: number, good: string, bad: string, mid = "") => (v > 1 ? good : v < -1 ? bad : mid);
  let d: any;
  if (kind === "invade") d = { t: 2, title: "Début de partie", text: `${nm(me, 1)} peut tenter quelque chose avant les premiers camps. ${say(c.adv[1], "Ton jungler domine le sien.", "Le jungler adverse est plus fort que le tien.")}`, options: [
    { id: "invade", label: "Envahir la jungle adverse", hint: "Risqué", s: S(0.45 + c.adv[1] * 0.03 + (pl.tempo === "early" ? 0.1 : 0) - (ol.tempo === "early" ? 0.08 : 0) + c.ctrl * 0.01), a: 4 },
    { id: "gank", label: `Ganker ${LANE_NAME[pl.lane]}`, hint: "Selon ta voie prioritaire", s: S(0.5 + c.adv[pl.lane] * 0.04 + (pl.tempo === "early" ? 0.05 : 0)), a: 3 },
    { id: "farm", label: "Farmer tranquillement", hint: "Sûr", s: pl.tempo === "late" ? 0.85 : 0.5, a: pl.tempo === "late" ? 1 : 0 }] };
  if (kind === "dragon") d = { t: Math.max(6, g.t + 1), title: "Premier dragon", text: `Le dragon apparaît. ${say(c.adv[3] + c.adv[4], "Ta botlane a pris le dessus.", "Ta botlane est en difficulté.", "Les botlanes sont à égalité.")}`, options: [
    { id: "contest", label: "Contester le dragon", hint: "Risqué", s: S(0.5 + (c.adv[3] + c.adv[4]) * 0.03 + lead * 0.8 + (pl.obj === "drakes" ? 0.1 : pl.obj === "baron" ? -0.05 : 0) - (ol.obj === "drakes" ? 0.08 : 0) + (pl.comp === "teamfight" || pl.comp === "engage" ? 0.03 : 0)), a: 4 },
    { id: "trade", label: "Échanger : pression en haut de la carte", hint: "Moyen", s: S(0.55 + c.adv[0] * 0.04 + lead * 0.6 + (pl.obj === "baron" ? 0.1 : 0) - (ol.obj === "baron" ? 0.06 : 0)), a: 2 },
    { id: "give", label: "Laisser le dragon", hint: "Sûr", s: 1, a: -0.5 }] };
  if (kind === "pick") d = { t: Math.max(15, g.t + 1), title: "Opportunité", text: `${nm(op, 0)} est seul en side lane, loin de son équipe.`, options: [
    { id: "collapse", label: "Engager à plusieurs", hint: "Risqué", s: S(0.55 + c.ctrl * 0.02 + (pl.comp === "pick" ? 0.1 : pl.comp === "engage" ? 0.05 : 0) + (ol.comp === "split" ? 0.05 : 0) - (ol.comp === "protect" ? 0.05 : 0) + lead * 0.6), a: 3 },
    { id: "split", label: "Pousser une autre voie", hint: "Moyen", s: S(0.5 + c.mob * 0.02 + (pl.comp === "split" ? 0.1 : 0) - (ol.comp === "split" ? 0.06 : 0) - (ol.comp === "pick" ? 0.04 : 0) + c.adv[0] * 0.02), a: 2 },
    { id: "group", label: "Rester groupés", hint: "Sûr", s: 1, a: 0 }] };
  if (kind === "baron") d = { t: Math.max(24, g.t + 2), title: "Baron Nashor", text: `Le Baron est disponible. ${lead > 0.08 ? "Ton équipe a l'avantage." : lead < -0.08 ? "L'adversaire a l'avantage." : "La partie est serrée."}`, options: [
    { id: "baron", label: "Faire le Baron", hint: "Risqué", s: S(0.5 + lead * 1.0 + (pl.obj === "baron" ? 0.1 : 0) - (ol.obj === "baron" ? 0.08 : 0) + c.adv[1] * 0.02), a: 5 },
    { id: "zone", label: pl.comp === "teamfight" || pl.comp === "protect" ? "Poker et contrôler la zone" : "Attendre l'adversaire et engager", hint: "Moyen", s: S(0.5 + lead * 0.6 + (pl.comp === "teamfight" || pl.comp === "protect" ? c.dmg * 0.02 + 0.06 : c.ctrl * 0.02 + (pl.comp === "engage" || pl.comp === "pick" ? 0.06 : 0))), a: 3 },
    { id: "split", label: "Split push pendant que l'adversaire fait le Baron", hint: "Risqué", s: S(0.45 + c.mob * 0.02 + (pl.comp === "split" ? 0.1 : 0) + c.adv[0] * 0.02), a: 3 }] };
  if (kind === "final") d = { t: g.t + 2, title: "Dernier combat", text: "La partie est très serrée : tout se joue sur ce combat devant la base.", options: [
    { id: "engage", label: "Engager le combat", hint: "Selon ton contrôle", s: S(0.5 + c.ctrl * 0.02 + (pl.comp === "engage" ? 0.08 : 0) + (archVs("engage", ol.comp) - 1) * 0.3), a: 5 },
    { id: "defend", label: "Défendre la base et poker", hint: "Selon tes dégâts", s: S(0.5 + c.dmg * 0.02 + (pl.comp === "protect" || pl.comp === "teamfight" ? 0.08 : 0) + (archVs("protect", ol.comp) - 1) * 0.3 + (pl.tempo === "late" ? 0.05 : 0)), a: 4 },
    { id: "backdoor", label: "Tenter un backdoor", hint: "Très risqué", s: S(0.3 + c.mob * 0.03 + (pl.comp === "split" ? 0.1 : 0) + (archVs("split", ol.comp) - 1) * 0.3), a: 7 }] };
  d.kind = kind; d.def = d.options.length - 1;
  return d;
}
function decide(st: any, optId: string) {
  const g = st.game, d = g.pending, o = d.options.find((x: any) => x.id === optId) || d.options[d.def];
  const roles = gNames(st), me = g.ctx.me, op = me === "B" ? "R" : "B", rnd = Math.random;
  const nm = (s: string, ro: number) => tagName(s, roles[s][ro]);
  const eq = (s: string) => (st.pvp ? `{e:${s}}` : s === me ? "ton équipe" : "l'équipe adverse"), Eq = (s: string) => (st.pvp ? `{E:${s}}` : s === me ? "Ton équipe" : "L'équipe adverse");
  const ids = (s: string, ros: number[]) => ros.map((x) => roles[s][x]);
  const de = (n: string) => (/^[AEIOUYÉÈ]/i.test(n) ? "d'" : "de ") + n;
  // Mathieu (14/12) : les bonnes décisions doivent davantage payer. Les chances de réussite sont écartées de 50 %
  // (un bon pari réussit plus souvent, un mauvais rate plus souvent) et chaque décision pèse plus lourd sur la partie.
  const sp = (x: any) => (x.s >= 1 ? 1 : clamp(0.5 + DEC_SPREAD * (x.s - 0.5), 0.06, 0.94));
  const ok = rnd() < sp(o), t = d.t;
  // Mathieu (14/12) : chaque décision est notée (bonne / neutre / mauvaise) selon son gain espéré face à la meilleure option du moment
  const gain = (x: any) => (d.kind === "final" ? 4 * x.a * (sp(x) - 0.5) : x.s >= 1 ? x.a : x.a * (2 * sp(x) - 1));
  const gap = Math.max(...d.options.map(gain)) - gain(o), q = gap < 0.5 ? "good" : gap < 2 ? "ok" : "bad";
  g.p = clamp(g.p + (q === "good" ? DEC_BONUS : q === "bad" ? -DEC_BONUS : 0) / 100, 0.05, 0.95); // bien jouer paie toujours un peu, même si le pari rate
  const kill = (s: string, k: number[], v: number[], at: number[], text: string, dt = 0) => gPush(st, { t: t + dt, type: "kill", side: s, x: at[0], y: at[1], actors: ids(s, k), victims: ids(s === "B" ? "R" : "B", v), text });
  const ev = (type: string, s: string, at: number[], ros: number[], text: string, dt = 1) => gPush(st, { t: t + dt, type, side: s, x: at[0], y: at[1], actors: ids(s, ros), text });
  const base = (s: string) => (s === "B" ? [88, 12] : [12, 88]);
  g.pending = null; delete st.deadline;
  if (d.kind === "final") { // le dernier combat décide de la partie
    g.p = clamp(g.p + (sp(o) - 0.5) * o.a * DEC_WEIGHT / 25, 0.05, 0.95);
    g.hist.push({ title: d.title, choice: o.label, q });
    g.finalChoice = o.id;
    return endGame(st);
  }
  const a = ok ? o.a : -(o.a || 0);
  if (o.a > 0 || o.a < 0) g.p = clamp(g.p + a * DEC_WEIGHT / 100, 0.05, 0.95);
  g.hist.push({ title: d.title, choice: o.label, ok: o.s >= 1 ? null : ok, q });
  const K = d.kind, id = o.id;
  if (K === "invade") {
    if (id === "invade") ok ? kill(me, [1, 2], [1], [me === "B" ? 64 : 36, me === "B" ? 35 : 64], `Invade réussie : ${nm(me, 1)} vole un buff et élimine ${nm(op, 1)}`) : kill(op, [1, 4], [1], [me === "B" ? 64 : 36, me === "B" ? 35 : 64], `Invade ratée : ${eq(op)} attendait ${nm(me, 1)}`);
    if (id === "gank") { const l = st.plan.lane; ok ? kill(me, [1, l], [l], LANE_PT[l], `Gank réussi ${["au top", "", "au mid", "en bot"][l]} : ${nm(me, 1)} élimine ${nm(op, l)}`, 1) : ev("tower", op, LANE_PT[l], [l], `Gank raté ${["au top", "", "au mid", "en bot"][l]} : ${nm(op, l)} s'en sort`, 1); g.firstBlood = g.firstBlood || ok; }
    if (id === "farm") ev("herald", me, LANE_PT[1], [1], `${nm(me, 1)} farme sa jungle en toute sécurité`, 1);
    if (ok && id !== "farm") g.firstBlood = true;
  } else if (K === "dragon") {
    if (id === "contest") ok ? (kill(me, [3, 4], [3, 4], [67, 70], `Combat au dragon gagné par ${eq(me)}`), ev("dragon", me, [67, 70], [1, 3, 4], `Premier dragon pour ${eq(me)}`))
      : (kill(op, [1, 3], [3, 1], [67, 70], `Combat au dragon perdu : ${eq(op)} gagne le combat`), ev("dragon", op, [67, 70], [1, 3, 4], `Premier dragon pour ${eq(op)}`));
    if (id === "trade") { ev("dragon", op, [67, 70], [1, 3, 4], `Premier dragon pour ${eq(op)}`); if (ok) ev("tower", me, me === "B" ? [30, 10] : [10, 70], [0, 1, 2], `En échange, ${nm(me, 0)} prend la tour du top`, 2); else ev("herald", op, [33, 30], [0], `L'échange ne donne rien : ${nm(op, 0)} défend le top`, 2); }
    if (id === "give") ev("dragon", op, [67, 70], [1, 3, 4], `Premier dragon offert à ${eq(op)}`);
  } else if (K === "pick") {
    if (id === "collapse") ok ? kill(me, [1, 2, 4], [0], me === "B" ? [20, 12] : [12, 80], `${nm(op, 0)} est attrapé : ${eq(me)} le met à terre`) : kill(op, [1, 2, 3], [2, 4], me === "B" ? [24, 14] : [14, 76], `C'était un piège : ${eq(op)} se retourne`);
    if (id === "split") ok ? ev("tower", me, me === "B" ? [90, 38] : [24, 90], [0], `${nm(me, 0)} pousse le bot et prend une tour`) : ev("tower", op, me === "B" ? [90, 38] : [24, 90], [0], `${nm(me, 0)} doit reculer, la voie ne rapporte rien`);
    if (id === "group") ev("herald", me, [50, 50], [0, 1, 2, 3, 4], `${Eq(me)} reste groupée au mid`);
  } else if (K === "baron") {
    if (id === "baron") ok ? ev("baron", me, [33, 30], [0, 1, 2, 3, 4], `Baron Nashor pour ${eq(me)}`) : (kill(op, [1, 2], [1, 3], [33, 30], `${nm(op, 1)} vole le Baron et son équipe nettoie`), ev("baron", op, [33, 30], [1], `Baron volé par ${nm(op, 1)}`, 1));
    if (id === "zone") ok ? (kill(me, [2, 3], [0, 2, 3], [38, 36], `L'adversaire tente le Baron : ${eq(me)} gagne le combat`), ev("baron", me, [33, 30], [0, 1, 2, 3, 4], `Baron Nashor pour ${eq(me)}`, 2)) : ev("baron", op, [33, 30], [0, 1, 2, 3, 4], `Baron Nashor pour ${eq(op)}`);
    if (id === "split") { ev("baron", op, [33, 30], [0, 1, 2, 3, 4], `Baron Nashor pour ${eq(op)}`); ok ? ev("tower", me, me === "B" ? [80, 20] : [20, 80], [0], `Pendant ce temps, ${nm(me, 0)} détruit un inhibiteur`, 2) : kill(op, [0, 1], [0], me === "B" ? [86, 40] : [14, 60], `${nm(me, 0)} est rattrapé en side lane`, 2); }
    g.baron = g.ev.filter((e: any) => e.type === "baron").slice(-1)[0]?.side || op;
    if (Math.abs(g.p - 0.5) < 0.12) g.todo.unshift("D:final");
  }
  runGame(st);
}
function endGame(st: any) {
  const g = st.game, roles = gNames(st), me = g.ctx.me, op = me === "B" ? "R" : "B", rnd = Math.random;
  const ri = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1));
  const nm = (s: string, ro: number) => tagName(s, roles[s][ro]);
  const eq = (s: string) => (st.pvp ? `{e:${s}}` : s === me ? "ton équipe" : "l'équipe adverse"), Eq = (s: string) => (st.pvp ? `{E:${s}}` : s === me ? "Ton équipe" : "L'équipe adverse");
  const ids = (s: string, ros: number[]) => ros.map((x) => roles[s][x]);
  const de = (n: string) => (/^[AEIOUYÉÈ]/i.test(n) ? "d'" : "de ") + n;
  const win = rnd() < g.p, W = win ? me : op, L = win ? op : me;
  const base = W === "B" ? [88, 12] : [12, 88];
  let t = g.t + 2;
  if (g.finalChoice) {
    const okT: any = { engage: `${Eq(W)} gagne le dernier combat`, defend: `${Eq(W)} défend et contre-attaque`, backdoor: `${Eq(W)} gagne la course à la base` };
    gPush(st, { t, type: "kill", side: W, x: 50, y: 50, actors: ids(W, [2, 3]), victims: ids(L, [0, 1, 2]), text: W === me ? (g.finalChoice === "backdoor" ? "Backdoor réussi !" : okT[g.finalChoice]) : (g.finalChoice === "backdoor" ? "Le backdoor échoue et l'adversaire en profite" : okT[g.finalChoice]) });
    g.hist[g.hist.length - 1].ok = W === me; t += 1;
  } else if (g.baron && g.baron !== W) { gPush(st, { t, type: "kill", side: W, x: 50, y: 50, actors: ids(W, [2, 3]), victims: ids(L, [0, 1, 2].slice(0, ri(2, 3))), text: `Le Nashor ne suffit pas : ${eq(W)} gagne le combat suivant` }); t += 1; }
  gPush(st, { t: t + 1, type: "tower", side: W, x: W === "B" ? 80 : 20, y: W === "B" ? 20 : 80, actors: ids(W, [0, 1, 2, 3, 4]), text: `Inhibiteur détruit` });
  gPush(st, { t: t + 2, type: "kill", side: W, x: base[0], y: base[1], actors: ids(W, [3, 2]), victims: ids(L, [0, 1, 2, 3, 4]), text: `Ace ! ${Eq(W)} remporte le dernier teamfight` });
  gPush(st, { t: t + 3, type: "nexus", side: W, x: base[0], y: base[1], actors: ids(W, [0, 1, 2, 3, 4]), text: `Nexus détruit !` });
  st.phase = "done";
  const sm = g.sum;
  const plus = [...sm.plusRaw], minus = [...sm.minusRaw];
  for (const [v, txt] of g.fit.notes) (v > 0 ? plus : minus).push([v, txt]);
  st.result = { win, pP: g.p, sim: { len: t + 3, events: g.ev, blue: roles.B, red: roles.R, blueWin: W === "B" }, decisions: g.hist,
    summary: { head: sm.head, plus: plus.sort((a: any, b: any) => b[0] - a[0]).slice(0, 3).map((x: any) => x[1]), minus: minus.sort((a: any, b: any) => a[0] - b[0]).slice(0, 3).map((x: any) => x[1]) } };
  if (g.sumB) { const sb = g.sumB; st.result.summaryB = { head: sb.head, plus: [...sb.plusRaw].sort((a: any, b: any) => b[0] - a[0]).slice(0, 3).map((x: any) => x[1]), minus: [...sb.minusRaw].sort((a: any, b: any) => a[0] - b[0]).slice(0, 3).map((x: any) => x[1]) }; }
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
function finish(st: any) { // fin de la draft : on lance la partie
  const bt = st.blue === "p" ? "p" : "b", rt = bt === "p" ? "b" : "p";
  const r = T.analyze(teamArr(st, bt), teamArr(st, rt));
  const eb = editionBonus(st, bt), er = editionBonus(st, rt);
  const pBlue = Math.min(0.85, Math.max(0.15, T.ratingToWinrate(r.total + eb.rating - er.rating)));
  const pP = st.blue === "p" ? pBlue : 1 - pBlue;
  st.plan = cleanPlan(st.plan);
  const ctx = gameCtx(st, r), oppAdv = ctx.adv.map((x: number) => -x);
  if (!st.oplan) st.oplan = cleanPlan(autoPlan(st.b.roles, oppAdv)); else st.oplan = cleanPlan(st.oplan);
  const myPts = planFit(st.plan, st.p.roles, ctx.adv), opPts = planFit(st.oplan, st.b.roles, oppAdv);
  const vs = planVs(st.plan, st.oplan, st.p.roles, st.b.roles, ctx.adv);
  const fit = { pts: clamp(myPts - opPts + vs, -8, 8), notes: [] as [number, string][], my: myPts, op: opPts, vs };
  const sm = summary(st, r, st.blue === "p" ? 1 : -1, pP, st.blue === "p" ? eb : er, st.blue === "p" ? er : eb);
  st.phase = "game";
  const pasFor = (side: string) => {
    const P = side === "p" ? st : (st.bp || {}), roles = st[side].roles;
    const nb = P.passive === "boost" ? Math.min(PASSIVE[P.special]?.one ? 1 : BOOST_MAX, roles.filter((id: string) => boosted(P.special, id)).length) : 0;
    P.boostN = nb; const lv = P.plv || 0;
    return nb * (P.passive === "boost" ? boostPer(P.special, lv) : 0) + (P.passive === "dice" && P.diceWin ? P_TOTO[lv] : 0);
  };
  const pas = pasFor("p") - (st.pvp ? pasFor("b") : 0);
  const x = pP + fit.pts / 100 + pas / 100; // chance de départ (draft + plan + passif)
  // Mode histoire (Mathieu, 14/12) : le roster grossit l'écart (k) puis décale (a) la chance de départ.
  const p0 = st.amp ? clamp(0.5 + st.amp.k * (x - 0.5) + st.amp.a / 100, 0.03, 0.97) : clamp(x, 0.1, 0.9);
  st.game = { p: p0, p0: pP, ctx, fit, sum: sm, t: 0, ev: [], k: { B: 0, R: 0 }, todo: buildScript(st).filter((x: string) => !(st.pvp && x.startsWith("D:"))), pending: null, hist: [] };
  if (st.pvp) st.game.sumB = summary(st, r, st.blue === "p" ? -1 : 1, 1 - pP, st.blue === "p" ? er : eb, st.blue === "p" ? eb : er);
  runGame(st);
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
  const plusRaw = items.filter((x) => x[0] > 0), minusRaw = items.filter((x) => x[0] < 0);
  const plus = [...plusRaw].sort((a, b) => b[0] - a[0]).slice(0, 3).map((x) => x[1]);
  const minus = [...minusRaw].sort((a, b) => a[0] - b[0]).slice(0, 3).map((x) => x[1]);
  const head = pP >= 0.6 ? "Ta draft partait largement favorite." : pP >= 0.53 ? "Ta draft avait un léger avantage." : pP > 0.47 ? "Draft très équilibrée : tout s'est joué sur la partie." : pP > 0.4 ? "Ta draft partait un peu derrière." : "Ta draft partait nettement derrière.";
  return { head, plus, minus, plusRaw, minusRaw };
}

// ---------- vue envoyée au joueur (sans la main ni le deck du bot) ----------
// En ligne : « ton équipe » / « l'équipe adverse » dépendent de qui regarde
function teamTxt(evs: any[], st: any) {
  if (!st.pvp || !evs) return evs;
  const mine = st.blue === "p" ? "B" : "R";
  return evs.map((e: any) => ({ ...e, text: String(e.text).replace(/\{([eE]):([BR])\}/g, (_: string, c: string, sd: string) => sd === mine ? (c === "e" ? "ton équipe" : "Ton équipe") : (c === "e" ? "l'équipe adverse" : "L'équipe adverse")) }));
}
function view(m: any) {
  const st = m.state, s = st.seq?.[st.step], who = s ? whoOf(st, s.s) : null, done = st.phase === "done";
  return {
    id: m.id, mode: m.mode, opp: { name: st.opp.name, set: st.opp.set || null }, phase: st.phase, blue: st.blue === "p",
    pvp: !!st.pvp, sideMine: st.phase === "side" && (st.sideWho || "p") === "p", rolesDone: st.phase === "roles" && !!st.p.roles,
    passive: st.passive, special: st.special, dice: st.dice, diceSeen: !!st.diceSeen, reserved: st.daily?.reserved ? st.daily.team : null,
    turn: st.phase === "draft" && s ? { t: s.t, mine: who === "p", n: st.step, total: st.seq.length } : null,
    seq: st.seq || [], step: st.step, deadline: st.deadline, now: Date.now(),
    hand: st.p.hand, playable: st.phase === "draft" && s?.t === "pick" && who === "p" ? playable(st, "p") : [],
    taken: lolCards().filter((id) => taken(st, champ(id)) || reservedFor(st, "p", id)),
    deckLeft: st.p.deck.length, swap: st.passive === "swap" && !st.p.swap, mull: st.p.mull, pw: st.special && PASSIVE[st.special] ? { k: st.passive, lv: st.plv || 0, left: st.pleft ?? 0, txt: passiveTxt(st.special, st.plv || 0), boostN: st.boostN ?? null } : null,
    bans: st.bans, picks: { p: st.p.picks, b: st.b.picks }, from: Object.fromEntries(st.log.filter((l: any) => l.t === "pick").map((l: any) => [l.card, l.from])),
    myRoles: st.p.roles || null, oppRoles: done ? st.b.roles : null,
    log: st.log, result: done ? { win: st.result.win, sim: st.result.sim ? { ...st.result.sim, events: teamTxt(st.result.sim.events, st) } : null, decisions: st.result.decisions || [], summary: { head: st.result.summary.head, plus: st.result.summary.plus, minus: st.result.summary.minus }, reward: m.reward || 0, run: st.run || null } : null,
    game: st.phase === "game" ? { hist: st.game.hist || [], events: teamTxt(st.game.ev, st), blue: gNames(st).B, red: gNames(st).R, pending: st.game.pending ? { t: st.game.pending.t, title: st.game.pending.title, text: st.game.pending.text, def: st.game.pending.def, options: st.game.pending.options.map((o: any) => ({ id: o.id, label: o.label })) /* Mathieu (14/12) : sans « Risqué », « Selon ta voie prioritaire »… */ } : null } : null,
    plan: st.plan || null, oppPlan: st.phase === "game" || done ? st.oplan || null : (ROSTER_PLAN[m.opp] ? st.oplan : null),
  };
}

// ---------- base ----------
async function getMatch(uid: string, id: number) {
  const { data } = await sb.from("combat_matches").select("*").eq("id", id).or(`user_id.eq.${uid},opp_user.eq.${uid}`).maybeSingle();
  if (!data) fail("Match introuvable.");
  return data;
}
async function giveReward(uid: string, key: string, amount: number) {
  const { error } = await sb.from("combat_rewards").insert({ user_id: uid, key, amount });
  if (error) return 0; // déjà touchée
  if (amount > 0) { const { data: p } = await sb.from("profiles").select("shards").eq("id", uid).single(); await sb.from("profiles").update({ shards: p!.shards + amount }).eq("id", uid); }
  return amount;
}
const isGuest = (m: any, uid: string) => m.mode === "pvp" && m.opp_user === uid;
const viewFor = (m: any, uid: string) => view(isGuest(m, uid) ? { ...m, state: swapSt(m.state) } : m);
async function save(uid: string, m: any) {
  const st = m.state, upd: any = { state: st, rev: (m.rev || 0) + 1 };
  if (st.phase === "done" && m.status !== "done") {
    upd.status = "done"; upd.win = st.result.win; upd.finished_at = new Date().toISOString();
    let reward = 0;
    if (m.mode === "pvp") { /* combat entre amis : pas de récompense */ }
    else if (m.mode === "solo" && st.result.win) reward = await giveReward(uid, "solo:" + m.opp, REWARD.solo);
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
  const { data: okRow } = await sb.from("combat_matches").update(upd).eq("id", m.id).eq("rev", m.rev || 0).select("id").maybeSingle();
  if (!okRow) return viewFor(await getMatch(uid, m.id), uid); // l'autre joueur a joué en même temps : on renvoie l'état à jour
  return viewFor(m, uid);
}
async function myDeck(uid: string) {
  const { data } = await sb.from("combat_decks").select("cards,special,plan").eq("user_id", uid).maybeSingle();
  return data ? { ...data, plan: cleanPlan(data.plan) } : { cards: [], special: null, plan: cleanPlan(null) };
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
  const pp = d.special ? PASSIVE[d.special] : null, passive = pp ? pp.k : null;
  const plv = d.special ? pLevel(d.special, (await specialStars(uid, [d.special]))[d.special]) : 0;
  const side = (deck: string[]) => { const x = shuffle(deck.slice()); return { deck: x.slice(5), hand: x.slice(0, 5), picks: [], roles: null, mull: true, swap: false }; };
  const st: any = { plan: cleanPlan(d.plan), oplan: mode === "solo" && STORY_PLAN[opp] ? { ...STORY_PLAN[opp] } : ROSTER_PLAN[opp] ? { ...ROSTER_PLAN[opp] } : null, amp: mode === "solo" ? STORY_AMP[opp] || null : null, opp: { name: oppName, set: SETS[opp] ? opp : null, skill }, passive, plv, pleft: P_USES[plv], special: d.special, banned: [], picked: [], bans: { p: [], b: [] }, log: [], p: side(d.cards), b: side(oppDeck), daily };
  // Les dés (Mathieu, 10/12) : chacun lance un dé, le plus haut choisit son side ; égalité = on relance.
  // Passif toto « Dé pipé » : 4, 5 et 6 sortent deux fois plus souvent.
  const roll = (loaded: boolean) => { const k = P_DICE[plv], w = loaded ? [1, 1, 1, k, k, k] : [1, 1, 1, 1, 1, 1]; let x = Math.random() * w.reduce((a, b) => a + b, 0); for (let i = 0; i < 6; i++) { x -= w[i]; if (x < 0) return i + 1; } return 6; };
  st.dice = []; let dp = 0, db = 0;
  do { dp = roll(passive === "dice"); db = roll(false); st.dice.push([dp, db]); } while (dp === db);
  st.diceWin = dp > db;
  if (dp > db) { st.phase = "side"; st.deadline = Date.now() + TURN_MS + 5000; }
  else { st.blue = Math.random() < 0.6 ? "b" : "p"; st.log.push({ who: "b", t: "side", blue: st.blue === "b" }); startDraft(st); }
  const { data, error } = await sb.from("combat_matches").insert({ user_id: uid, mode, opp, run_id: runId, day: parisDay(), state: st }).select("*").single();
  if (error) fail(error.message);
  return view(data);
}


// ---------- en ligne (Mathieu, 14/12) : défis en direct entre amis ----------
const INVITE_MS = 5 * 60000; // un défi expire au bout de 5 minutes
async function playing(uid: string) {
  const { data } = await sb.from("combat_matches").select("id").or(`user_id.eq.${uid},opp_user.eq.${uid}`).eq("status", "playing").limit(1);
  return !!data?.length;
}
async function onlineInfo(uid: string) {
  const since = new Date(Date.now() - INVITE_MS).toISOString();
  const [fr, inv] = await Promise.all([
    sb.from("friendships").select("requester,addressee").eq("status", "accepted").or(`requester.eq.${uid},addressee.eq.${uid}`),
    sb.from("combat_invites").select("id,from_user,to_user,created_at").eq("status", "pending").gt("created_at", since).or(`from_user.eq.${uid},to_user.eq.${uid}`),
  ]);
  const ids = [...new Set((fr.data || []).map((x: any) => (x.requester === uid ? x.addressee : x.requester)))];
  const all = [...new Set([...ids, ...(inv.data || []).map((x: any) => (x.from_user === uid ? x.to_user : x.from_user))])];
  const [pr, dk] = all.length ? await Promise.all([sb.from("profiles").select("id,pseudo,avatar_v").in("id", all), sb.from("combat_decks").select("user_id,cards").in("user_id", all)]) : [{ data: [] }, { data: [] }];
  const P = Object.fromEntries((pr.data || []).map((x: any) => [x.id, x])), D = new Set((dk.data || []).filter((x: any) => (x.cards || []).length >= 15).map((x: any) => x.user_id));
  return {
    friends: ids.map((id) => ({ id, pseudo: P[id]?.pseudo || "?", avatar_v: P[id]?.avatar_v || 0, deck: D.has(id) })).sort((a, b) => a.pseudo.localeCompare(b.pseudo)),
    incoming: (inv.data || []).filter((x: any) => x.to_user === uid).map((x: any) => ({ id: x.id, from: x.from_user, pseudo: P[x.from_user]?.pseudo || "?", at: x.created_at })),
    outgoing: (inv.data || []).filter((x: any) => x.from_user === uid).map((x: any) => ({ id: x.id, to: x.to_user, pseudo: P[x.to_user]?.pseudo || "?", at: x.created_at })),
  };
}
async function newPvp(ua: string, ubb: string) {
  const [da, db, pa, pb] = await Promise.all([myDeck(ua), myDeck(ubb), sb.from("profiles").select("pseudo").eq("id", ua).single(), sb.from("profiles").select("pseudo").eq("id", ubb).single()]);
  try { await checkDeck(ua, da.cards, da.special); } catch (e) { fail(`Le deck de ${pa.data?.pseudo} n'est plus valide.`); }
  try { await checkDeck(ubb, db.cards, db.special); } catch (e) { if (e instanceof Oops) fail("Ton deck n'est pas prêt : " + e.message); throw e; }
  const lvOf = async (u: string, sp: string | null) => (sp ? pLevel(sp, (await specialStars(u, [sp]))[sp]) : 0);
  const [la, lb] = await Promise.all([lvOf(ua, da.special), lvOf(ubb, db.special)]);
  const side = (deck: string[]) => { const x = shuffle(deck.slice()); return { deck: x.slice(5), hand: x.slice(0, 5), picks: [], roles: null, mull: true, swap: false }; };
  const kA = da.special ? PASSIVE[da.special].k : null, kB = db.special ? PASSIVE[db.special].k : null;
  const st: any = { pvp: true, plan: cleanPlan(da.plan), oplan: cleanPlan(db.plan), amp: null,
    opp: { name: pb.data?.pseudo || "Adversaire", set: null, skill: 0 }, oppB: { name: pa.data?.pseudo || "Adversaire", set: null, skill: 0 },
    passive: kA, special: da.special, plv: la, pleft: P_USES[la], bp: { passive: kB, special: db.special, plv: lb, pleft: P_USES[lb] },
    banned: [], picked: [], bans: { p: [], b: [] }, log: [], p: side(da.cards), b: side(db.cards), daily: null };
  const roll = (loaded: boolean, lv: number) => { const k = P_DICE[lv], w = loaded ? [1, 1, 1, k, k, k] : [1, 1, 1, 1, 1, 1]; let x = Math.random() * w.reduce((a, c) => a + c, 0); for (let i = 0; i < 6; i++) { x -= w[i]; if (x < 0) return i + 1; } return 6; };
  st.dice = []; let dp = 0, dq = 0;
  do { dp = roll(kA === "dice", la); dq = roll(kB === "dice", lb); st.dice.push([dp, dq]); } while (dp === dq);
  st.diceWin = dp > dq; st.bp.diceWin = dq > dp;
  st.phase = "side"; st.sideWho = dp > dq ? "p" : "b"; st.deadline = Date.now() + TURN_MS + 15000;
  const { data, error } = await sb.from("combat_matches").insert({ user_id: ua, opp_user: ubb, mode: "pvp", opp: "pvp", run_id: null, day: parisDay(), state: st }).select("*").single();
  if (error) fail(error.message);
  return data;
}

// ---------- actions ----------
async function handle(uid: string, b: any) {
  const day = parisDay();
  switch (b.action) {
    case "home": {
      const [deck, rw, cur, run, daily, energy] = await Promise.all([
        myDeck(uid),
        sb.from("combat_rewards").select("key").eq("user_id", uid),
        sb.from("combat_matches").select("id,mode,opp").or(`user_id.eq.${uid},opp_user.eq.${uid}`).eq("status", "playing").limit(1),
        sb.from("combat_runs").select("*").eq("user_id", uid).eq("status", "playing").limit(1),
        sb.from("combat_matches").select("id,win,status").eq("user_id", uid).eq("mode", "daily").eq("day", day).limit(1),
        sb.rpc("energy_for", { p_user: uid }),
      ]);
      const keys = new Set((rw.data || []).map((x: any) => x.key));
      const pstars = await specialStars(uid, Object.keys(PASSIVE));
      return {
        deck, passives: Object.fromEntries(Object.keys(PASSIVE).map((id) => [id, passiveTxt(id, pLevel(id, pstars[id]))])), rewards: REWARD,
        solo: ROSTERS.map((s) => ({ set: s, name: SETS[s]?.short, rar: SETS[s]?.rar, beaten: keys.has("solo:" + s) })),
        story: STORY.map((c) => ({ name: c.name, diff: c.diff, fights: c.sets.map((s) => {
          const i = STORY_ORDER.indexOf(s);
          return { set: s, name: SETS[s]?.short, beaten: keys.has("solo:" + s), open: i === 0 || keys.has("solo:" + STORY_ORDER[i - 1]) };
        }) })),
        daily: { played: !!daily.data?.length, win: daily.data?.[0]?.win ?? null },
        challenge: { run: run.data?.[0] || null, rewardedToday: keys.has("challenge:" + day), opps: run.data?.[0]?.opps || null },
        current: cur.data?.[0] || null,
        energy: energy.data || null,
        online: await onlineInfo(uid),
      };
    }
    case "pvp_poll": return { online: await onlineInfo(uid), current: (await sb.from("combat_matches").select("id,mode,opp").or(`user_id.eq.${uid},opp_user.eq.${uid}`).eq("status", "playing").limit(1)).data?.[0] || null };
    case "pvp_invite": {
      const to = String(b.to || "");
      const { data: fr } = await sb.from("friendships").select("requester").eq("status", "accepted").or(`and(requester.eq.${uid},addressee.eq.${to}),and(requester.eq.${to},addressee.eq.${uid})`).limit(1);
      if (!fr?.length) fail("Tu ne peux défier que tes amis.");
      const d = await myDeck(uid); await checkDeck(uid, d.cards, d.special);
      await sb.from("combat_invites").update({ status: "cancelled" }).eq("from_user", uid).eq("status", "pending");
      const { error } = await sb.from("combat_invites").insert({ from_user: uid, to_user: to });
      if (error) fail(error.message);
      return { online: await onlineInfo(uid) };
    }
    case "pvp_cancel": case "pvp_decline": {
      const col = b.action === "pvp_cancel" ? "from_user" : "to_user";
      await sb.from("combat_invites").update({ status: b.action === "pvp_cancel" ? "cancelled" : "declined" }).eq("id", +b.id).eq(col, uid).eq("status", "pending");
      return { online: await onlineInfo(uid) };
    }
    case "pvp_accept": {
      const { data: inv } = await sb.from("combat_invites").select("*").eq("id", +b.id).eq("to_user", uid).eq("status", "pending").maybeSingle();
      if (!inv || Date.now() - Date.parse(inv.created_at) > INVITE_MS) fail("Ce défi a expiré.");
      if (await playing(uid)) fail("Tu as déjà un combat en cours.");
      if (await playing(inv.from_user)) fail("Ton ami est déjà en plein combat.");
      const m = await newPvp(inv.from_user, uid);
      await sb.from("combat_invites").update({ status: "accepted", match_id: m.id }).eq("id", inv.id);
      return viewFor(m, uid);
    }
    case "chal_quit": { // Mathieu (14/12) : abandonner la série de Challenge en cours (récompense selon les victoires déjà obtenues)
      const { data: run } = await sb.from("combat_runs").select("*").eq("user_id", uid).eq("status", "playing").limit(1).maybeSingle();
      if (!run) fail("Aucune série de Challenge en cours.");
      const { data: cur } = await sb.from("combat_matches").select("id,state").eq("user_id", uid).eq("run_id", run.id).eq("status", "playing");
      for (const m of cur || []) {
        const st = m.state; st.phase = "done"; st.result = { win: false, pP: 0, summary: { head: "Abandon.", plus: [], minus: [] } };
        await sb.from("combat_matches").update({ state: st, status: "done", win: false, finished_at: new Date().toISOString() }).eq("id", m.id);
      }
      const reward = await giveReward(uid, "challenge:" + day, REWARD.challenge[run.wins] || 0);
      await sb.from("combat_runs").update({ status: "done", reward }).eq("id", run.id);
      return { ok: true, wins: run.wins, reward };
    }
    case "save_deck": {
      const cards = (b.cards || []).map(String), special = b.special || null;
      await checkDeck(uid, cards, special);
      await sb.from("combat_decks").upsert({ user_id: uid, cards, special, plan: cleanPlan(b.plan), updated_at: new Date().toISOString() });
      return { ok: true };
    }
    case "start": {
      if (await playing(uid)) fail("Tu as déjà un combat en cours.");
      if (b.mode === "solo") {
        if (!STORY_ORDER.includes(b.set)) fail("Roster inconnu.");
        const i = STORY_ORDER.indexOf(b.set);
        if (i > 0) {
          const { data: prev } = await sb.from("combat_rewards").select("key").eq("user_id", uid).eq("key", "solo:" + STORY_ORDER[i - 1]).limit(1);
          if (!prev?.length) fail("Bats d'abord le combat précédent du mode histoire.");
        }
        await spendEnergy(uid);
        try { return await newMatch(uid, "solo", b.set, SETS[b.set].short, rosterScript(b.set).team, storySkill(b.set), null, rosterScript(b.set)); }
        catch (e) { await sb.rpc("energy_refund_for", { p_user: uid }); throw e; }
      }
      if (b.mode === "daily") {
        const { data: done } = await sb.from("combat_matches").select("id").eq("user_id", uid).eq("mode", "daily").eq("day", day).limit(1);
        if (done?.length) fail("Tu as déjà joué le combat du jour. Reviens demain !");
        return await newMatch(uid, "daily", "daily", "Équipe du jour", dailyScenario(day).team, 0.7, null, dailyScenario(day));
      }
      if (b.mode === "challenge") {
        let { data: run } = await sb.from("combat_runs").select("*").eq("user_id", uid).eq("status", "playing").limit(1).maybeSingle();
        if (!run) {
          await spendEnergy(uid); // une énergie par série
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
      const m = await getMatch(uid, +b.id), guest = isGuest(m, uid), st = guest ? swapSt(m.state) : m.state;
      if (m.status === "done") return viewFor(m, uid);
      const coin = b.action === "act" && b.kind === "seen";
      if (!coin) timeoutCheck(st);
      if (b.action === "abandon") { st.phase = "done"; st.result = { win: false, pP: 0, summary: { head: "Abandon.", plus: [], minus: [] }, summaryB: { head: "Ton adversaire a abandonné.", plus: [], minus: [] } }; }
      if (coin) { st.diceSeen = true; if (st.phase === "draft" && whoOf(st, st.seq[st.step].s) === "p") st.deadline = Date.now() + TURN_MS; }
      else if (b.action === "act" && st.phase === "side" && b.kind === "side") { if ((st.sideWho || "p") !== "p") fail("C'est ton adversaire qui choisit son side."); st.diceSeen = true; st.blue = b.blue ? "p" : "b"; st.log.push({ who: "p", t: "side", blue: !!b.blue }); startDraft(st); }
      else if (b.action === "act" && st.phase === "game" && b.kind === "decide") { if (!st.game.pending) fail("Aucune décision en attente."); decide(st, String(b.option || "")); }
      else if (b.action === "act" && st.phase === "roles" && b.kind === "roles") {
        const roles = (b.roles || []).map(String);
        if (st.p.roles) fail("Tu as déjà placé tes cartes.");
        if (roles.length !== 5 || [...roles].sort().join() !== [...st.p.picks].sort().join()) fail("Place tes 5 cartes, une par poste.");
        setRoles(st, roles);
      } else if (b.action === "act" && st.phase === "draft") {
        const s = st.seq[st.step];
        if (whoOf(st, s.s) !== "p") fail("Ce n'est pas ton tour.");
        if (b.kind === "discard" || b.kind === "fetch") {
          if (st.passive !== b.kind || !(st.pleft > 0)) fail("Passif déjà utilisé.");
          if (s.t !== "pick") fail("Utilisable pendant tes picks.");
          if (b.kind === "discard") { // Momo : défausse les cartes choisies, repioche autant
            const out = (b.cards || []).map(String).filter((id: string) => st.p.hand.includes(id));
            if (!out.length) fail("Choisis au moins une carte.");
            st.p.hand = st.p.hand.filter((id: string) => !out.includes(id)); shuffle(st.p.deck);
            for (let i = 0; i < out.length && st.p.deck.length; i++) st.p.hand.push(st.p.deck.shift());
            st.p.deck.push(...out); fixHands(st);
            st.log.push({ who: "p", t: "discard", n: out.length });
          } else { // Vincc : pioche une carte du poste choisi (jouable de préférence)
            const r = +b.role; if (!(r >= 0 && r < 5)) fail("Poste inconnu.");
            const pool = st.p.deck.filter((id: string) => CH[id][1] === r), id = pool.find((x: string) => canPick(st, x, "p"));
            if (!id) fail("Plus aucune carte disponible à ce poste dans ton deck.");
            st.p.deck.splice(st.p.deck.indexOf(id), 1); st.p.hand.push(id);
            st.log.push({ who: "p", t: "fetch", role: r });
          }
          st.pleft--;
        } else if (b.kind === "swap") {
          if (st.passive !== "swap" || st.p.swap) fail("Passif déjà utilisé.");
          st.p.deck.push(...st.p.hand); st.p.hand = []; shuffle(st.p.deck); draw(st.p); fixHands(st); st.p.swap = true; st.log.push({ who: "p", t: "swap" });
          advance(st);
        } else if (b.kind === "ban" && s.t === "ban") {
          if (!CH[b.card] || taken(st, champ(b.card))) fail("Ce champion n'est plus disponible.");
          doBan(st, "p", b.card); advance(st);
        } else if (b.kind === "play" && s.t === "pick") {
          if (!playable(st, "p").includes(b.card)) fail("Cette carte ne peut pas être jouée.");
          doPick(st, "p", b.card); advance(st);
        }
      }
      m.state = guest ? swapSt(st) : st;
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
