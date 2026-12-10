// TF Cards — mode combat (duel de draft contre un bot). Tout est décidé ici, côté serveur.
// Licence AGPL-3.0 (voir LICENSE et CREDITS.md du dépôt). Moteur : draft-engine.js (DraftGap, MIT).
import { createClient } from "jsr:@supabase/supabase-js@2";
import "./draft-engine.js";

const T = (globalThis as any).TFDraft;
const VERSION = "1";
const BASE = "https://tconstant27.github.io/tf-cards/maj-test/";
const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const ROLES = ["Top", "Jungle", "Mid", "ADC", "Support"];
const ROLE_DE = ["au top", "en jungle", "au mid", "en ADC", "en support"];
const TURN_MS = 30000;
const ROSTERS = ["nt1", "nt2", "nt3", "nt4", "nt5", "nt6", "ntpo", "ga", "lyon", "moon", "ouat", "tfnx", "2r2t", "basr", "bb"];
const SKILL: Record<string, number> = { C: 0.35, R: 0.55, P: 0.7, E: 0.85 };
const PASSIVE: Record<string, string> = { "ceo-toto": "side80", "signed-toto": "side80", "ceo-vincc": "ban5", "signed-vincc": "ban5", "ceo-momo": "swap", "signed-momo": "swap" };
const REWARD = { solo: 25, daily: 30, challenge: [0, 0, 5, 10, 25, 50, 100] }; // challenge : par nombre de victoires sur 6

// ---------- données ----------
let READY: Promise<void> | null = null;
let DATA: any = null;
let CH: Record<string, [string, number, string]> = {}; // carte -> [champion, poste (-1 = remplaçant), nom du champion]
const CARD: Record<string, any> = {};
const SETS: Record<string, any> = {};
const MAINROLE: Record<string, number> = {};
async function init() {
  const [d, p, c] = await Promise.all(["draft-data.json", "pro-data.json", "combat-cards.json"].map((f) => fetch(BASE + f + "?v=" + VERSION).then((r) => r.json())));
  DATA = d; T.setData(d, p); CH = c;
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
function rosterDeck(set: string) {
  const ids = lolCards().filter((id) => CARD[id].set_id === set);
  const players = new Set(ids.map((id) => CARD[id].player));
  for (const id of lolCards()) if (players.has(CARD[id].player) && !ids.includes(id)) ids.push(id);
  return ids;
}
function dailyDeck(day: string) { // même équipe pour tout le monde : 3 cartes par poste, tirées avec la date
  const rnd = rngFrom("daily-" + day), out: string[] = [];
  for (let r = 0; r < 5; r++) out.push(...shuffle(lolCards().filter((id) => CH[id][1] === r), rnd).slice(0, 3));
  return out;
}
function challengeOpps(seed: string) {
  const rnd = rngFrom("challenge-" + seed);
  const c = shuffle(["nt1", "nt2", "nt3", "nt4", "nt5", "nt6"], rnd).slice(0, 2);
  const m = shuffle(["ga", "lyon", "moon", "tfnx", "2r2t", "bb"], rnd).slice(0, 2);
  const e = shuffle(["ntpo", "ouat", "basr"], rnd).slice(0, 2);
  return [...c, ...m, ...e];
}

// ---------- draft ----------
const whoOf = (st: any, s: string) => ((s === "B") === (st.blue === "p") ? "p" : "b");
function roleFor(st: any, who: string, id: string): number | null {
  const team = st[who].team, r = CH[id][1];
  if (r >= 0) return team[r] ? null : r;
  const free = [0, 1, 2, 3, 4].filter((x) => !team[x]);
  if (!free.length) return null;
  const d = DATA.champ[champ(id)] || {};
  return free.sort((a, b) => ((d[b]?.m[0]) || 0) - ((d[a]?.m[0]) || 0))[0];
}
function canPlay(st: any, who: string, id: string, t: string) {
  const c = champ(id);
  if (st.banned.includes(c) || st.picked.includes(c)) return false;
  return t === "ban" || roleFor(st, who, id) !== null;
}
const playable = (st: any, who: string, t: string) => st[who].hand.filter((id: string) => canPlay(st, who, id, t));
function teamArr(st: any, who: string) {
  return Object.entries(st[who].team).map(([r, id]: [string, any]) => {
    const p: any = { champ: champ(id), role: +r };
    if (id === "lyon-obli" && (+r === 3 || +r === 0)) p.statsRole = MAINROLE["gragas"]; // easter egg d'Obli
    return p;
  });
}
function play(st: any, who: string, id: string, t: string, fromDeck = false) {
  const S = st[who];
  if (fromDeck) S.deck.splice(S.deck.indexOf(id), 1); else S.hand.splice(S.hand.indexOf(id), 1);
  const c = champ(id);
  if (t === "ban") { st.banned.push(c); st.log.push({ who, t, card: id }); }
  else { const r = roleFor(st, who, id)!; S.team[r] = id; st.picked.push(c); st.log.push({ who, t, card: id, role: r }); }
  if (!fromDeck && S.deck.length) S.hand.push(S.deck.shift());
  st.step++;
}
function botChoice(st: any, t: string, opts: string[]) {
  const val = (id: string) => {
    const r = roleFor(st, "b", id);
    if (r === null) return -1;
    return T.analyze([...teamArr(st, "b"), { champ: champ(id), role: r }], teamArr(st, "p")).winrate;
  };
  const scored = opts.map((id) => [id, val(id)] as [string, number]).sort((a, b) => b[1] - a[1]);
  if (Math.random() > st.opp.skill) return opts[Math.floor(Math.random() * opts.length)];
  return t === "ban" ? scored[scored.length - 1][0] : scored[0][0]; // au ban, le bot sacrifie sa carte la moins utile
}
function rescue(st: any, who: string, t: string) {
  const S = st[who];
  if (S.mull) { S.deck.push(...S.hand); S.hand = []; shuffle(S.deck); S.hand = S.deck.splice(0, 5); S.mull = false; st.log.push({ who, t: "mulligan" }); return; }
  const fromDeck = S.deck.find((id: string) => canPlay(st, who, id, t));
  if (fromDeck) { play(st, who, fromDeck, t, true); st.log[st.log.length - 1].auto = true; return; }
  if (t === "ban") { st.log.push({ who, t: "skip" }); st.step++; return; }
  const spare = shuffle(lolCards().filter((id) => canPlay(st, who, id, "pick") && CH[id][1] >= 0))[0];
  if (spare) { S.deck.push(spare); play(st, who, spare, t, true); st.log[st.log.length - 1].spare = true; }
  else { st.log.push({ who, t: "skip" }); st.step++; }
}
function startDraft(st: any) {
  const bans = (s: string) => (st.passive === "ban5" && whoOf(st, s) === "p" ? 5 : 3);
  const seq: any[] = [];
  for (let i = 0; i < 3; i++) seq.push({ t: "ban", s: "B" }, { t: "ban", s: "R" });
  for (const s of ["B", "R"]) for (let i = 3; i < bans(s); i++) seq.push({ t: "ban", s });
  for (const s of ["B", "R", "R", "B", "B", "R", "R", "B", "B", "R"]) seq.push({ t: "pick", s });
  st.seq = seq; st.step = 0; st.phase = "draft";
  advance(st);
}
function advance(st: any) {
  let guard = 0;
  while (st.phase === "draft" && guard++ < 200) {
    if (st.step >= st.seq.length) { finish(st); break; }
    const s = st.seq[st.step], who = whoOf(st, s.s), opts = playable(st, who, s.t);
    if (!opts.length) { rescue(st, who, s.t); continue; }
    if (who === "p") { st.deadline = Date.now() + TURN_MS; break; }
    play(st, "b", botChoice(st, s.t, opts), s.t);
  }
}
function timeoutCheck(st: any) {
  if (st.phase === "side" && Date.now() > st.deadline) { st.blue = "p"; startDraft(st); return; }
  if (st.phase !== "draft" || Date.now() <= st.deadline) return;
  const s = st.seq[st.step]; if (whoOf(st, s.s) !== "p") return;
  const opts = playable(st, "p", s.t);
  play(st, "p", opts[Math.floor(Math.random() * opts.length)], s.t); st.log[st.log.length - 1].timeout = true;
  advance(st);
}

// ---------- résultat ----------
function editionBonus(st: any, who: string) {
  const n: Record<string, number> = {};
  for (const id of Object.values(st[who].team) as string[]) { const s = CARD[id]?.set_id; if (s) n[s] = (n[s] || 0) + 1; }
  let pts = 0; const sets: any[] = [];
  for (const [s, k] of Object.entries(n)) if (k >= 2) { pts += (k - 1) * 0.5 + (k === 5 ? 3 : 0); sets.push({ set: s, n: k }); }
  return { rating: T.winrateToRating(0.5 + pts / 100), sets };
}
function finish(st: any) {
  const bt = st.blue === "p" ? "p" : "b", rt = bt === "p" ? "b" : "p";
  const r = T.analyze(teamArr(st, bt), teamArr(st, rt));
  const eb = editionBonus(st, bt), er = editionBonus(st, rt);
  const pBlue = Math.min(0.85, Math.max(0.15, T.ratingToWinrate(r.total + eb.rating - er.rating)));
  const pP = st.blue === "p" ? pBlue : 1 - pBlue;
  const win = Math.random() < pP;
  st.phase = "done";
  st.result = { win, pP, summary: summary(st, r, st.blue === "p" ? 1 : -1, pP, st.blue === "p" ? eb : er, st.blue === "p" ? er : eb) };
}
function summary(st: any, r: any, sg: number, pP: number, myEd: any, opEd: any) {
  const P = (x: number) => T.ratingToPct(x) * sg, items: [number, string][] = [];
  const mine = (p: any) => (sg === 1 ? r.duos.a : r.duos.b).includes(p);
  for (const m of r.matchups.list) if (m.lane) {
    const v = P(m.rating), me = sg === 1 ? m.a : m.e, op = sg === 1 ? m.e : m.a, n1 = nameOf(st, me), n2 = nameOf(st, op);
    if (v > 1.2) items.push([v, `${n1} prend le dessus sur ${n2} ${ROLE_DE[me.role]}`]);
    if (v < -1.2) items.push([v, `${n1} souffre face à ${n2} ${ROLE_DE[me.role]}`]);
  }
  for (const d of [...r.duos.a, ...r.duos.b]) {
    const v = T.ratingToPct(d.rating), ours = mine(d), pair = `${nameOf(st, d.a)} et ${nameOf(st, d.b)}`;
    if (v > 1) items.push([ours ? v : -v, ours ? `${pair} s'entendent très bien` : `En face, ${pair} forment un duo redoutable`]);
    if (v < -1) items.push([ours ? v : -v, ours ? `${pair} ne vont pas bien ensemble` : `En face, ${pair} vont mal ensemble`]);
    if (d.pro?.lift > 2 && d.pro.games >= 50) items.push([ours ? 0.9 : -0.9, ours ? `${pair}, un duo très joué chez les pros` : `En face, ${pair} est un duo très joué chez les pros`]);
  }
  for (const [side, list] of [[1, r.combos.a], [-1, r.combos.b]] as [number, any[]][]) for (const c of list) {
    const ours = side === sg, v = T.ratingToPct(c.rating);
    if (v > 0) items.push([ours ? v : -v, ours ? `Combo ${nameOf(st, c.a)} + ${nameOf(st, c.b)} de ton côté` : `Combo ${nameOf(st, c.a)} + ${nameOf(st, c.b)} en face`]);
  }
  const CL: Record<string, [string, string]> = { ctrl: ["Ta compo a plus de contrôle", "L'adversaire a plus de contrôle"], dmg: ["Ta compo frappe plus fort", "La compo adverse frappe plus fort"], util: ["Ta compo apporte plus d'utilité", "La compo adverse apporte plus d'utilité"], mob: ["Ta compo est plus mobile", "La compo adverse est plus mobile"], mono_dmg: ["Les dégâts adverses sont trop d'un seul type", "Tes dégâts sont trop d'un seul type (tout AD ou tout AP)"] };
  for (const [k, v0] of Object.entries(r.comp.parts || {}) as [string, number][]) { const v = T.ratingToPct(v0) * sg; if (Math.abs(v) > 0.8) items.push([v, v > 0 ? CL[k][0] : CL[k][1]]); }
  for (const e of myEd.sets) items.push([0.8, `Bonus d'édition : ${e.n} cartes ${SETS[e.set]?.short || e.set}${e.n === 5 ? " (roster complet !)" : ""}`]);
  for (const e of opEd.sets) items.push([-0.8, `Bonus d'édition adverse : ${e.n} cartes ${SETS[e.set]?.short || e.set}`]);
  const plus = items.filter((x) => x[0] > 0).sort((a, b) => b[0] - a[0]).slice(0, 3).map((x) => x[1]);
  const minus = items.filter((x) => x[0] < 0).sort((a, b) => a[0] - b[0]).slice(0, 3).map((x) => x[1]);
  const head = pP >= 0.6 ? "Ta draft partait largement favorite." : pP >= 0.53 ? "Ta draft avait un léger avantage." : pP > 0.47 ? "Draft très équilibrée : tout s'est joué sur la partie." : pP > 0.4 ? "Ta draft partait un peu derrière." : "Ta draft partait nettement derrière.";
  return { head, plus, minus };
}
function nameOf(st: any, p: any) { for (const w of ["p", "b"]) for (const [r, id] of Object.entries(st[w].team) as [string, string][]) if (+r === p.role && champ(id) === p.champ) return cname(id); return p.champ; }

// ---------- vue envoyée au joueur (sans la main ni le deck du bot) ----------
function view(m: any) {
  const st = m.state, s = st.seq?.[st.step], who = s ? whoOf(st, s.s) : null;
  return {
    id: m.id, mode: m.mode, opp: { name: st.opp.name, set: st.opp.set || null }, phase: st.phase, coin: st.coin, blue: st.blue === "p",
    passive: st.passive, special: st.special,
    turn: st.phase === "draft" && s ? { t: s.t, mine: who === "p", n: st.step, total: st.seq.length } : null,
    seq: st.seq || [], deadline: st.deadline, now: Date.now(),
    hand: st.p.hand, playable: st.phase === "draft" && s && who === "p" ? playable(st, "p", s.t) : [],
    deckLeft: st.p.deck.length, oppHand: st.b.hand.length, oppDeckLeft: st.b.deck.length,
    swap: st.passive === "swap" && !st.p.swap, mull: st.p.mull,
    myTeam: st.p.team, oppTeam: st.b.team, banned: st.log.filter((l: any) => l.t === "ban").map((l: any) => ({ who: l.who, card: l.card })),
    log: st.log, result: st.phase === "done" ? { win: st.result.win, summary: st.result.summary, reward: m.reward || 0, run: st.run || null } : null,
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
async function hasReward(uid: string, key: string) { const { data } = await sb.from("combat_rewards").select("key").eq("user_id", uid).eq("key", key); return !!data?.length; }
async function save(uid: string, m: any) {
  const st = m.state, upd: any = { state: st };
  if (st.phase === "done" && m.status !== "done") {
    upd.status = "done"; upd.win = st.result.win; upd.finished_at = new Date().toISOString();
    let reward = 0;
    if (m.mode === "solo" && st.result.win) reward = await giveReward(uid, "solo:" + m.opp, REWARD.solo);
    if (m.mode === "daily" && st.result.win) reward = await giveReward(uid, "daily:" + m.day, REWARD.daily);
    if (m.mode === "challenge" && m.run_id) {
      const { data: run } = await sb.from("combat_runs").select("*").eq("id", m.run_id).single();
      const r = { stage: run!.stage + 1, wins: run!.wins + (st.result.win ? 1 : 0), losses: run!.losses + (st.result.win ? 0 : 1), status: run!.stage + 1 >= 6 ? "done" : "playing", reward: 0 };
      if (r.status === "done") { reward = await giveReward(uid, "challenge:" + parisDay(), REWARD.challenge[r.wins]); r.reward = reward; }
      await sb.from("combat_runs").update(r).eq("id", m.run_id);
      st.run = { stage: r.stage, wins: r.wins, losses: r.losses, done: r.status === "done" };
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
async function newMatch(uid: string, mode: string, opp: string, oppName: string, oppDeck: string[], skill: number, runId: number | null) {
  const d = await myDeck(uid);
  await checkDeck(uid, d.cards, d.special);
  const passive = d.special ? PASSIVE[d.special] : null;
  const side = (deck: string[]) => { const x = shuffle(deck.slice()); return { deck: x.slice(5), hand: x.slice(0, 5), team: {}, mull: true, swap: false }; };
  const st: any = { opp: { name: oppName, set: SETS[opp] ? opp : null, skill }, passive, special: d.special, banned: [], picked: [], log: [], p: side(d.cards), b: side(oppDeck) };
  const pWins = Math.random() < (passive === "side80" ? 0.8 : 0.5);
  st.coin = pWins ? "p" : "b";
  if (pWins) { st.phase = "side"; st.deadline = Date.now() + TURN_MS; }
  else { st.blue = Math.random() < 0.6 ? "b" : "p"; startDraft(st); }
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
        daily: { played: !!daily.data?.length, win: daily.data?.[0]?.win ?? null, team: dailyDeck(day) },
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
        if (!ROSTERS.includes(b.set)) fail("Roster inconnu.");
        return await newMatch(uid, "solo", b.set, SETS[b.set].short, rosterDeck(b.set), SKILL[SETS[b.set].rar] || 0.5, null);
      }
      if (b.mode === "daily") {
        const { data: done } = await sb.from("combat_matches").select("id").eq("user_id", uid).eq("mode", "daily").eq("day", day).limit(1);
        if (done?.length) fail("Tu as déjà joué le combat du jour. Reviens demain !");
        return await newMatch(uid, "daily", "daily", "Équipe du jour", dailyDeck(day), 0.7, null);
      }
      if (b.mode === "challenge") {
        let { data: run } = await sb.from("combat_runs").select("*").eq("user_id", uid).eq("status", "playing").limit(1).maybeSingle();
        if (!run) {
          const ins = await sb.from("combat_runs").insert({ user_id: uid, day, opps: [] }).select("*").single();
          run = ins.data; const opps = challengeOpps(String(run!.id) + uid);
          await sb.from("combat_runs").update({ opps }).eq("id", run!.id); run!.opps = opps;
        }
        const set = run!.opps[run!.stage];
        return await newMatch(uid, "challenge", set, `${SETS[set].short} · match ${run!.stage + 1}/6`, rosterDeck(set), Math.min(0.95, 0.4 + run!.stage * 0.1), run!.id);
      }
      fail("Mode inconnu.");
    }
    case "view": case "act": case "abandon": {
      const m = await getMatch(uid, +b.id), st = m.state;
      if (m.status === "done") return view(m);
      timeoutCheck(st);
      if (b.action === "abandon") { st.phase = "done"; st.result = { win: false, pP: 0, summary: { head: "Abandon.", plus: [], minus: [] } }; }
      if (b.action === "act" && st.phase === "side" && b.kind === "side") { st.blue = b.blue ? "p" : "b"; startDraft(st); }
      else if (b.action === "act" && st.phase === "draft") {
        const s = st.seq[st.step];
        if (whoOf(st, s.s) !== "p") fail("Ce n'est pas ton tour.");
        if (b.kind === "swap") {
          if (st.passive !== "swap" || st.p.swap) fail("Passif déjà utilisé.");
          st.p.deck.push(...st.p.hand); shuffle(st.p.deck); st.p.hand = st.p.deck.splice(0, 5); st.p.swap = true; st.log.push({ who: "p", t: "swap" });
          advance(st);
        } else if (b.kind === "play") {
          if (!playable(st, "p", s.t).includes(b.card)) fail("Cette carte ne peut pas être jouée.");
          play(st, "p", b.card, s.t); advance(st);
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
