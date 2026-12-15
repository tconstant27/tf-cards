/* TF Cards — mode combat (interface). Toute la logique (draft, bot, résultat, récompenses) est sur le serveur :
 * fonction Supabase « combat » (supabase/functions/combat/index.ts). Licence AGPL-3.0, voir CREDITS.md. */
(function () {
  const ROLES = ["Top", "Jungle", "Mid", "ADC", "Support"];
  const PASSIVE_TXT = { dice: "Dé pipé : plus de chances de faire 4, 5 ou 6", side80: "80 % de chances de gagner le pile ou face", ban5: "5 bans au lieu de 3", swap: "Une fois par partie, change toute ta main" };
  const RAR_TXT = { C: "Facile", R: "Moyen", P: "Difficile", E: "Très difficile" };
  let HOME = null, M = null, timer = null, busy = false, deckSel = null, deckSpecial = null, deckPlan = null, G = null;
  // Plan de jeu (façon Football Manager) : enregistré avec le deck
  const PLAN = [
    ["tempo", "Tempo", [["early", "Early agressif"], ["mid", "Équilibré"], ["late", "Scaling"]], "Early : plus fort avant 15 min, moins après. Scaling : l'inverse."],
    ["lane", "Voie prioritaire", [[0, "Top"], [2, "Mid"], [3, "Bot"]], "Là où joue ton jungler. Choisis une voie qui gagne son face-à-face."],
    ["obj", "Objectifs", [["drakes", "Dragons"], ["mix", "Équilibré"], ["baron", "Héraut et Baron"]], "Donne un bonus sur les objectifs choisis."],
    ["comp", "Type de compo", [["engage", "Engage"], ["pick", "Catch"], ["teamfight", "Teamfight"], ["protect", "Hypercarry"], ["split", "Split push"], ["mix", "Équilibré"]], ""],
  ];
  const PLAN_DEF = { tempo: "mid", lane: 2, obj: "mix", comp: "mix" };
  // affinité des champions avec les plans (plan-data.json : [tempo, objectifs, style, approche], de -1 à +1)
  let AFF = null, CK = null;
  Promise.all(["combat-cards.json", "plan-data.json"].map(f => fetch(f + "?v=9").then(r => r.json()))).then(([c, a]) => { CK = c; AFF = a; }).catch(() => {});
  // types de compo de ban-teemo (AGPL-3.0) : [tempo, objectifs, engage, split, teamfight, protect, pick]
  const ARCH = ["engage", "split", "teamfight", "protect", "pick"];
  function deckRec(ids) { // option conseillée pour ces cartes
    if (!AFF || !CK) return {};
    const s = [0, 0, 0, 0, 0, 0, 0]; let n = 0;
    for (const id of ids) { const a = CK[id] && AFF[CK[id][0]]; if (!a) continue; n++; for (let i = 0; i < 7; i++) s[i] += a[i]; }
    if (!n) return {};
    const base = [0, 0, 0, 0, 0]; for (const k in AFF) for (let i = 0; i < 5; i++) base[i] += AFF[k][2 + i];
    const bt = base.reduce((x, y) => x + y, 0), st = s.slice(2).reduce((x, y) => x + y, 0) || 1;
    const t = s[0] / n, o = s[1] / n;
    return { tempo: t < -0.05 ? "early" : t > 0.05 ? "late" : "mid", obj: o < -0.05 ? "baron" : o > 0.05 ? "drakes" : "mix" }; // Mathieu (14/12) : aucun type de compo conseillé, le joueur décide
  }
  const planTxt = p => PLAN.map(([k, , opts]) => (opts.find(o => o[0] === p[k]) || opts.find(o => o[0] === "mix" || o[0] === "mid") || opts[1])[1]).filter((x, i) => i === 1 || x !== "Équilibré").join(" · ");

  const css = `
  .dec{position:absolute;inset:0;display:none;align-items:center;justify-content:center;background:#0d0c0bb8;backdrop-filter:blur(2px);z-index:5;padding:10px}.dec.on{display:flex}
  .dbox{width:100%;max-width:440px;background:linear-gradient(180deg,#2c2926,#1d1b19);background:linear-gradient(180deg in oklch,#2c2926,#1d1b19);border:1px solid #fbb03b66;border-radius:16px;padding:14px;box-shadow:0 14px 40px #000a}
  .dbox>small{font:700 12px "Saira Condensed","Saira Condensed",Rajdhani,Inter;letter-spacing:2px;text-transform:uppercase;color:#fbb03b}.dbox p{margin:4px 0 10px;font-size:14.5px;line-height:1.35;color:#f7f6f5}
  .dopts{display:flex;flex-direction:column;gap:7px}.dopt{display:flex;justify-content:space-between;align-items:center;gap:8px;text-align:left;background:#3a3733;border:1px solid #ffffff14;border-radius:12px;padding:10px 12px;color:#f7f6f5;cursor:pointer}
  .dopt b{font:700 16px "Saira Condensed","Saira Condensed",Rajdhani,Inter}.dopt small{color:#b5b0a8;font-size:11.5px;white-space:nowrap}.dopt:hover{border-color:#fbb03b}.dopt.sel{background:#fbb03b;color:#3a2200}.dopt.sel small{color:#3a2200}
  .dtime{height:4px;border-radius:2px;background:#ffffff14;margin-top:10px;overflow:hidden}.dtime i{display:block;height:100%;width:100%;background:#fbb03b;transition:width .25s linear}
  .oplan{text-align:center;font-size:12px;color:var(--mut);margin:-2px 0 8px}.oplan b{color:var(--txt);font-weight:700}
  .seg button{position:relative}.seg button.rec{box-shadow:inset 0 0 0 1.5px #fbb03b}.seg button i{display:block;font:700 9px "Saira Condensed",Inter;letter-spacing:1px;text-transform:uppercase;color:#de8e14;font-style:normal;margin-top:1px}.seg button.on i{color:#3a2200}
  .plan{background:var(--panel);border-radius:14px;padding:10px 12px}.prow{display:flex;flex-direction:column;gap:6px;padding:8px 0;border-bottom:1px solid #ffffff10}.prow:last-of-type{border-bottom:0}
  .prow .pl b{font:700 15px "Saira Condensed","Saira Condensed",Rajdhani,Inter;display:block}.prow .pl small{color:var(--mut);font-size:11.5px}
  .seg{display:grid;grid-template-columns:repeat(3,1fr);row-gap:2px;border-radius:18px!important;gap:4px;background:#121110;border-radius:999px;padding:3px}.seg button{border:0;border-radius:999px;padding:7px 4px;background:none;color:#b5b0a8;font:600 12.5px Inter;cursor:pointer}
  .seg button.on{background:linear-gradient(180deg,#fcce85,#fbb03b);background:linear-gradient(180deg in oklch,#fcce85,#fbb03b);color:#3a2200}
  .decl{text-align:left;max-width:460px;margin:6px auto;padding:0;list-style:none}.decl li{padding:5px 0;border-bottom:1px solid #ffffff10;font-size:14px}.cres .decl li::before{content:none}.decl li{border-left:3px solid #6b665f;padding-left:9px!important;margin-bottom:4px}.decl li.pl{border-left-color:#4cd07d}.decl li.mn{border-left-color:#ff6b6b}.decl li small{display:block;color:var(--mut);font-size:11px;letter-spacing:1px;text-transform:uppercase}
  #v-combat .ebar{display:flex;align-items:center;gap:12px;background:#fff;border:1px solid #0000000f;border-radius:16px;padding:10px 12px;margin:4px 0 12px;box-shadow:0 4px 14px #784a0714}
  #v-combat .epips{display:flex;gap:3px}#v-combat .epips i{width:22px;height:22px;display:grid;place-items:center;border-radius:7px;background:#efe9e0}
  #v-combat .epips i svg{width:14px;height:14px;fill:#cfc6b8;stroke:none}#v-combat .epips i.on{background:#fbb03b}#v-combat .epips i.on svg{fill:#fff}
  #v-combat .etxt{flex:1;display:flex;flex-direction:column;line-height:1.1}#v-combat .etxt b{font:800 18px "Saira Condensed",Inter}#v-combat .etxt small{color:#8a8178;font-size:12px}
  #v-combat .ebar .btn{white-space:nowrap;display:flex;align-items:center;gap:4px}#v-combat .ebar .bag{width:16px;height:16px}
  #v-combat #cChal svg{width:14px;height:14px;fill:currentColor;stroke:none;vertical-align:-2px}
  .dz{display:grid;grid-template-columns:74px 1fr 74px;gap:8px;align-items:start}
  .dside{display:flex;flex-direction:column;gap:5px}.dbn{display:flex;gap:3px;justify-content:flex-start;min-height:22px}.dside.red .dbn{justify-content:flex-end}
  .dbn .bsq{width:22px;height:22px;border-radius:5px}
  .ps{position:relative;height:74px;border-radius:10px;overflow:hidden;background:#e9e5df;box-shadow:inset 0 2px 6px #26262618;border-left:3px solid #3fa7ff}
  .ps.red{border-left:0;border-right:3px solid #ff5a5a}.ps img{width:100%;height:100%;object-fit:cover;object-position:center 16%}
  .ps span{position:absolute;left:0;right:0;bottom:0;background:linear-gradient(transparent,#000c);background:linear-gradient(in oklch,transparent,#000c);color:#fff;font:700 11px "Saira Condensed",Inter;text-align:center;padding:8px 2px 3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .ps.act{box-shadow:0 0 0 2px #fbb03b,0 0 14px #fbb03b88;animation:pulse 1.2s infinite alternate}
  .dmid{min-width:0}.dmid .cgrid{grid-template-columns:repeat(4,minmax(0,1fr));max-height:54vh;gap:8px 6px}
  .rtabs{display:grid;grid-template-columns:repeat(5,1fr);gap:4px;margin-bottom:8px}.rtab{border:0;border-radius:12px;padding:7px 0;background:#fff;box-shadow:0 2px 6px #26262614;color:#8f8a82;cursor:pointer;display:grid;place-items:center}
  .rtabs.big .rtab{padding:16px 0}.rtabs.big .rti{width:28px;height:28px}
  .rtab.on{background:linear-gradient(180deg,#fcce85,#fbb03b);background:linear-gradient(180deg in oklch,#fcce85,#fbb03b);color:#3a2200}.rtab .rti{width:20px;height:20px}
  .dmid .hand{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;overflow:visible}.dmid .hcard{width:auto}
  .dwait{display:flex;justify-content:center;gap:8px;padding:60px 0}.dwait i{width:10px;height:10px;border-radius:50%;background:#fbb03b;animation:dw 1s infinite ease-in-out}.dwait i:nth-child(2){animation-delay:.15s}.dwait i:nth-child(3){animation-delay:.3s}
  @keyframes dw{0%,100%{transform:scale(.5);opacity:.4}50%{transform:scale(1);opacity:1}}
  .rvl{text-align:center;padding-top:6px;animation:rvIn .35s cubic-bezier(.2,1.4,.4,1)}.rvl small{display:block;font:700 13px "Saira Condensed",Inter;letter-spacing:2px;text-transform:uppercase;color:#e04a3a;margin-bottom:8px}
  .rvcard{width:72%;margin:0 auto;container-type:inline-size;filter:drop-shadow(0 12px 22px #26262655)}
  .rvl.ban .rvb{width:46%;aspect-ratio:1;object-fit:cover;border-radius:6px;filter:grayscale(1);box-shadow:0 0 0 3px #e04a3a}.rvl.ban b{display:block;font:800 22px "Saira Condensed",Inter;margin-top:6px}
  @keyframes rvIn{from{transform:scale(.6);opacity:0}}
  .rzi{width:20px;height:20px;color:#262626}.rempty{display:grid;place-items:center;padding-top:30px!important}.rzbig{width:36px;height:36px;color:#d9d4cc}
  .die3{width:96px;height:96px;border-radius:22px;background:linear-gradient(150deg,#fff 0%,#f1eee9 55%,#dcd6cd 100%);background:linear-gradient(150deg in oklch,#fff 0%,#f1eee9 55%,#dcd6cd 100%);box-shadow:inset 0 -6px 0 #cfc8bd,inset 0 2px 0 #fff,0 14px 24px #2626263d,0 0 0 4px #3fa7ff;padding:15px}
  .die3.red{box-shadow:inset 0 -6px 0 #cfc8bd,inset 0 2px 0 #fff,0 14px 24px #2626263d,0 0 0 4px #ff5a5a}
  .die3 .dface{width:100%;height:100%;display:grid;grid-template-columns:repeat(3,1fr);gap:3px}.die3 i{border-radius:50%;margin:2px}.die3 i.on{background:radial-gradient(circle at 35% 30%,#4a4743,#171615 70%);box-shadow:inset 0 2px 2px #000a}
  .die3.roll{animation:tumble .36s infinite linear}@keyframes tumble{0%{transform:rotate(0) translateY(0)}25%{transform:rotate(90deg) translateY(-14px)}50%{transform:rotate(180deg) translateY(0)}75%{transform:rotate(270deg) translateY(-8px)}100%{transform:rotate(360deg)}}
  #cbt .btn.sideb{background:linear-gradient(180deg,#4aa3ff,#1c6fd1)!important;background:linear-gradient(180deg in oklch,#4aa3ff,#1c6fd1)!important;color:#fff!important;box-shadow:0 4px 0 #134f97,0 10px 20px #1c6fd155!important}#cbt .btn.sider{background:linear-gradient(180deg,#ff6b6b,#c92a2a)!important;background:linear-gradient(180deg in oklch,#ff6b6b,#c92a2a)!important;color:#fff!important;box-shadow:0 4px 0 #8f1d1d,0 10px 20px #c92a2a55!important}
  .btn.sideb,.btn.sider{min-width:130px;font:800 18px "Saira Condensed",Inter!important;text-transform:uppercase;letter-spacing:1px}
  .sidetag{display:inline-block;font:800 24px "Saira Condensed",Inter;text-transform:uppercase;letter-spacing:1px;padding:8px 22px;border-radius:999px;color:#fff}.sidetag.b{background:#1c6fd1}.sidetag.r{background:#c92a2a}
  .tn{font-weight:700}.tn.b{color:#1c6fd1}.tn.r{color:#d33a3a}
  #cbt .dhead{display:flex;flex-direction:column;gap:10px;padding:12px 12px 12px!important;margin:-14px -12px 8px;background:#f7f6f5!important;box-shadow:0 8px 18px #26262614;border-radius:0 0 22px 22px!important;position:sticky;top:-14px;z-index:5}
  .dh1{display:flex;align-items:center;gap:10px}.dh1 h2{flex:1;margin:0;font-size:26px!important;text-transform:uppercase}
  .dh1 .vback{width:40px;height:40px;border-radius:50%;border:0;background:#fff;box-shadow:0 2px 8px #26262618;display:grid;place-items:center;cursor:pointer}.dh1 .vback svg{width:20px;height:20px;fill:none;stroke:#262626;stroke-width:2.4}
  .dcount{font:800 20px "Saira Condensed",Inter;padding:4px 14px;border-radius:999px;background:#efe9e0;color:#8f8a82}.dcount.ok{background:#fbb03b;color:#3a2200}
  .dh2{display:flex;align-items:center;gap:10px}.drc{flex:1;display:grid;grid-template-columns:repeat(5,1fr);gap:4px}
  .drc span{display:flex;flex-direction:column;align-items:center;gap:2px;padding:6px 0;border-radius:12px;background:#fff;box-shadow:0 2px 6px #26262612}
  .drc b{font:800 15px "Saira Condensed",Inter}.drc .ok b{color:#1fa35a}.drc .ko b{color:#e04a3a}.dri{width:18px;height:18px;color:#262626}
  .dh2 .btn{white-space:nowrap}.dh2 .btn:disabled{opacity:.45}
  #v-combat .cmode{background:var(--panel);border:1px solid var(--line);border-radius:14px;padding:14px;margin-top:12px}
  #v-combat .cmode h3{margin:0 0 4px;font-size:20px}#v-combat .cmode p{margin:0 0 10px;color:var(--mut);font-size:13px}
  .rgrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(98px,1fr));gap:8px}
  .rbtn{background:linear-gradient(180deg,#34312d,#262422);background:linear-gradient(180deg in oklch,#34312d,#262422);border:1px solid #ffffff10;box-shadow:0 3px 0 #0e0d0c,0 6px 14px #0007,inset 0 1px 0 #ffffff14;border-radius:10px;padding:9px 6px;text-align:center;font-weight:700;font-size:13px}
  .rbtn small{display:block;font-weight:500;color:var(--mut);font-size:11px;margin-top:2px}.rbtn.ok{border-color:#4cd07d;box-shadow:inset 0 0 0 1px #4cd07d55}
  .cbar{display:flex;gap:6px;flex-wrap:wrap;font-size:12px;color:var(--mut)}.cbar b{color:var(--txt)}
  #cbt{position:fixed;inset:0;z-index:60;background:radial-gradient(800px 420px at 50% -120px,#fbb03b22,transparent 70%),linear-gradient(180deg,#1c1a18,#121110);background:radial-gradient(800px 420px at 50% -120px,#fbb03b22,transparent 70%),linear-gradient(180deg in oklch,#1c1a18,#121110);overflow:auto;display:none;padding:14px 12px 40px}#cbt.on{display:block}
  #cbt .in{max-width:720px;margin:0 auto}#cbt h2{font-size:22px}
  .ctop{display:flex;justify-content:space-between;align-items:center;gap:8px}.ctop .x{background:var(--panel2);border-radius:10px;padding:6px 10px;font-size:12px}
  .cturn{margin:10px 0;padding:10px 12px;border-radius:12px;background:var(--panel);border:1px solid var(--line);font-weight:700}
  .cturn.mine{border-color:var(--gold);box-shadow:0 0 0 1px #f7a82355}.ctime{height:4px;border-radius:2px;background:var(--gold);margin-top:8px;transition:width .25s linear}
  .board{display:grid;grid-template-columns:1fr 1fr;gap:8px}.tcol{background:var(--panel);border-radius:12px;padding:8px;border-top:3px solid #3fa7ff}.tcol.red{border-top-color:#ff5a5a}
  .tcol h4{margin:0 0 6px;font:700 13px "Saira Condensed",Rajdhani,Inter}.tslot{display:flex;align-items:center;gap:6px;padding:4px 0;border-bottom:1px solid #ffffff10;font-size:13px}
  .tslot i{font-style:normal;color:var(--mut);width:56px;font-size:11px}.tslot b{flex:1}
  .bans{margin:8px 0;font-size:12px;color:var(--mut)}.bans s{color:#ff8a8a;margin-right:6px}
  .hand{display:flex;gap:6px;overflow-x:auto;padding:6px 0 10px}.hcard{flex:none;width:96px;container-type:inline-size;opacity:.38;transition:transform .15s}
  .hcard.ok{opacity:1;cursor:pointer}.hcard.sel{transform:translateY(-8px);filter:drop-shadow(0 0 8px var(--gold))}
  .cact{display:flex;gap:8px;flex-wrap:wrap;margin-top:6px}
  .dz.withhand{padding-bottom:min(64vw,320px)}
  body:has(#cbt.on) nav.tabs{display:none!important}
  .fhand{position:fixed;left:0;right:0;bottom:0;z-index:40;display:flex;flex-direction:column;align-items:center;padding:0 8px calc(30px + env(safe-area-inset-bottom));pointer-events:none;background:linear-gradient(transparent,#0006 60%);background:linear-gradient(in oklch,transparent,#0006 60%)}
  #cbt .frow{display:flex;justify-content:center;align-items:flex-end;width:100%;background:none!important;box-shadow:none!important;border:0!important;padding:0!important}.fbtn{pointer-events:auto;margin-bottom:58px;position:relative;z-index:30}.fbtn .cact{justify-content:center;margin:0}
  .fslot{width:min(23vw,150px);margin:0 max(-2.5vw,-14px);transform:translateY(var(--y)) rotate(var(--r));transform-origin:50% 120%;transition:transform .2s,margin .2s;pointer-events:auto}
  .fslot .hcard{width:100%!important;opacity:.45;transition:transform .2s,filter .2s}.fslot .hcard.ok{opacity:1}
  .fslot:has(.hcard.sel){transform:translateY(calc(var(--y) - 30px)) rotate(0deg) scale(1.06);z-index:20!important}
  .fslot .hcard.sel{transform:none;filter:drop-shadow(0 0 12px var(--gold,#fcce85)) drop-shadow(0 8px 16px #000a)}
  .cres{text-align:center;padding:18px 8px}.cres .big{font:700 42px "Saira Condensed",Rajdhani,Inter;letter-spacing:2px}.cres .big.w{color:#4cd07d}.cres .big.l{color:#ff6b6b}
  .cres ul{text-align:left;max-width:460px;margin:10px auto;padding-left:0;list-style:none}.cres li{padding:5px 0;border-bottom:1px solid #ffffff10;font-size:14px}
  .dgrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(84px,1fr));gap:6px}.dcard{container-type:inline-size;opacity:.45;cursor:pointer;position:relative}
  .dcard.on{opacity:1}.dcard.on::after{content:"✓";position:absolute;top:2px;right:4px;background:var(--gold);color:#1a1200;border-radius:50%;width:20px;height:20px;display:grid;place-items:center;font-weight:800;font-size:12px}
  .dhead{position:sticky;top:-14px;background:#171615f2;padding:8px 0;z-index:2}
  .clog{font-size:12px;color:var(--mut);margin-top:10px;max-height:120px;overflow:auto}
  .coinwrap{text-align:center;padding-top:60px;perspective:900px}.coin{width:150px;height:150px;margin:40px auto 24px;position:relative;transform-style:preserve-3d;animation:cflip 2.2s cubic-bezier(.2,.7,.2,1) forwards}
  .cf{position:absolute;inset:0;border-radius:50%;display:grid;place-content:center;font:700 30px "Saira Condensed",Rajdhani,Inter;letter-spacing:2px;backface-visibility:hidden;box-shadow:inset 0 0 0 6px #ffffff40,0 8px 30px #0008}
  .cf small{font-size:13px;letter-spacing:4px}.cf.b{background:radial-gradient(circle at 35% 30%,#7cc4ff,#1c6fd1)}.cf.r{background:radial-gradient(circle at 35% 30%,#ff9a9a,#c92a2a);transform:rotateY(180deg)}
  @keyframes cflip{from{transform:rotateY(0) translateY(0)}50%{transform:rotateY(calc(var(--end)/2)) translateY(-60px)}to{transform:rotateY(var(--end)) translateY(0)}}
  .coinTxt{min-height:90px;font-size:15px;line-height:1.5}
  .dice{display:flex;justify-content:center;gap:46px;margin:44px 0 26px}.dice small{display:block;margin-bottom:10px;color:var(--mut);font-weight:700}
  .die{width:92px;height:92px;border-radius:18px;background:linear-gradient(145deg,#fff,#d9dde8);background:linear-gradient(145deg in oklch,#fff,#d9dde8);display:grid;grid-template-columns:repeat(3,1fr);padding:14px;gap:4px;box-shadow:0 0 0 4px #3fa7ff,0 10px 26px #000a}
  .die.red{box-shadow:0 0 0 4px #ff5a5a,0 10px 26px #000a}.die i{border-radius:50%;margin:3px}.die i.on{background:#171615}
  .die.roll{animation:shake .18s infinite alternate}@keyframes shake{from{transform:rotate(-10deg) translateY(-4px)}to{transform:rotate(10deg) translateY(2px)}}
  .btn.sideb{background:#1c6fd1;color:#fff}.btn.sider{background:#c92a2a;color:#fff}.btn.sideb small,.btn.sider small{font-weight:500;font-size:11px}
  .dtop{display:grid;grid-template-columns:1fr auto 1fr;align-items:center;gap:8px;margin-bottom:6px}.dtop small{display:block;font-size:10px;letter-spacing:2px;color:var(--mut)}
  .dtop .tb{border-left:4px solid #3fa7ff;padding-left:8px}.dtop .tr{border-right:4px solid #ff5a5a;padding-right:8px;text-align:right}.dtop b{font:700 16px "Saira Condensed",Rajdhani,Inter}
  .dtop .tc{text-align:center}.dtop .tc b{font:700 30px "Saira Condensed",Rajdhani,Inter;color:var(--gold)}.dtop .tc b.low{color:#ff5a5a}
  .dbans{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:6px}.dbans>div{display:flex;gap:4px}
  .bsq{width:30px;height:30px;border-radius:6px;background:#302d2a;border:1px solid #3fa7ff66;overflow:hidden;position:relative}.bsq.red{border-color:#ff5a5a66}
  .bsq img{width:100%;height:100%;object-fit:cover;transform:scale(1.1);filter:grayscale(1) brightness(.75)}.bsq:has(img)::after{content:"";position:absolute;left:-4px;right:-4px;top:50%;height:2px;background:#ff5a5a;transform:rotate(-45deg)}
  .dboard{display:grid;grid-template-columns:1fr 1fr;gap:8px}.dcol{display:flex;flex-direction:column;gap:5px}
  .pslot{height:58px;border-radius:10px;background:#262626 center 22%/cover;box-shadow:0 6px 14px #0009,inset 0 1px 0 #ffffff12;border-left:3px solid #3fa7ff;display:flex;align-items:center;gap:8px;padding:0 8px;position:relative;overflow:hidden}
  .pslot.red{border-left:0;border-right:3px solid #ff5a5a;flex-direction:row-reverse;text-align:right}
  .pslot.act{box-shadow:0 0 0 2px var(--gold),0 0 14px #f7a82388;animation:pulse 1.2s infinite alternate}@keyframes pulse{to{box-shadow:0 0 0 2px var(--gold),0 0 4px #f7a82322}}
  .pslot .pl{font:700 12px "Saira Condensed",Rajdhani,Inter;color:var(--mut);min-width:22px}.pslot .pn b{display:block;font:700 15px "Saira Condensed",Rajdhani,Inter;text-shadow:0 1px 3px #000}.pslot .pn small{font-size:10.5px;color:#cfd5e6;text-shadow:0 1px 3px #000}
  .dturn{margin:10px 0 6px;padding:9px 12px;border-radius:10px;background:var(--panel);border:1px solid var(--line);font-weight:700;font-size:14px}.dturn.mine{border-color:var(--gold)}
  .banq{width:100%;background:var(--panel);border:1px solid var(--line);color:var(--txt);border-radius:10px;padding:9px 12px;font-size:14px;margin-bottom:8px}
  .cgrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(64px,1fr));gap:6px;max-height:42vh;overflow:auto;padding:2px}
  .cchamp{border-radius:0;overflow:visible;background:none!important;box-shadow:none!important;cursor:pointer;text-align:center}
  .cchamp img{width:100%;aspect-ratio:1;height:auto!important;object-fit:cover;display:block;border:2px solid #c8aa6e;outline:1px solid #0006;transform:none;background:#111}
  .cchamp.sel img{border-color:#de8e14;box-shadow:0 0 0 3px #fcce85,0 0 14px #de8e14aa}
  .cchamp span{display:block;font-size:10px;padding:3px 0 0;color:#262626!important;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.cchamp.off{opacity:.25;filter:grayscale(1);pointer-events:none}.cchamp.sel{border-color:var(--gold)}
  .rfree{display:flex;gap:6px;flex-wrap:wrap;min-height:120px;padding:6px 0}.rchip{width:78px;container-type:inline-size;touch-action:none;cursor:grab}.rchip.sel{filter:drop-shadow(0 0 8px var(--gold))}
  .rzones{display:grid;grid-template-columns:repeat(5,1fr);gap:5px}.rzone{background:var(--panel);border:1px dashed var(--line);border-radius:10px;padding:5px;min-height:150px;text-align:center}.rzone.hov{border-color:var(--gold);background:#f7a8231a}
  .rz{font:700 12px "Saira Condensed",Rajdhani,Inter;letter-spacing:1px;margin-bottom:4px}.rzone .rchip{width:100%}.rempty{font-size:10px;color:var(--mut);padding-top:40px}.rwarn{font-size:10px;color:#ff8a8a;margin-top:3px}
  .rghost{position:fixed;width:80px;z-index:90;pointer-events:none;opacity:.9;container-type:inline-size}
  .simtop{display:grid;grid-template-columns:1fr auto 1fr;align-items:center;gap:8px;margin:4px 0 8px}.simtop small{display:block;font-size:10px;letter-spacing:2px;color:var(--mut)}
  .simtop .tb{border-left:4px solid #3fa7ff;padding-left:8px}.simtop .tr{border-right:4px solid #ff5a5a;padding-right:8px;text-align:right}.simtop b{font:700 16px "Saira Condensed",Rajdhani,Inter}
  .simtop .tc{text-align:center}.simtop .tc b{font:700 30px "Saira Condensed",Rajdhani,Inter;color:var(--gold);letter-spacing:2px}
  .series{display:grid;grid-template-columns:repeat(6,1fr);gap:5px;margin:0 0 8px;max-width:460px}.series .sb{border-radius:9px;background:#ffffff0a;border:1px solid #ffffff14;text-align:center;padding:4px 0}
  .series .sb small{display:block;font:700 10px "Saira Condensed",Rajdhani;letter-spacing:1px;color:var(--mut)}.series .sb b{font-size:13px}.series .sb.w{background:#4cd07d22;border-color:#4cd07d88;color:#8ff0b0}.series .sb.l{background:#ff5a5a1f;border-color:#ff5a5a77;color:#ff9a9a}.series .sb.cur{box-shadow:0 0 0 2px var(--gold)}
  .map{position:relative;width:min(100%,460px);aspect-ratio:1;margin:0 auto;border-radius:4px;border:3px solid #785a28;outline:1px solid #c8aa6e;box-shadow:0 14px 40px #0008;overflow:hidden;background:#000}
  .map::after{content:"";position:absolute;inset:0;pointer-events:none;box-shadow:inset 0 0 40px #000a;border-radius:18px}
  .mapsvg{position:absolute;inset:0;width:100%;height:100%}.mapimg{position:absolute;inset:0;width:100%;height:100%;display:block}
  .tok{position:absolute;width:9.5%;aspect-ratio:1;transform:translate(-50%,-50%);transition:left .9s cubic-bezier(.4,.1,.3,1),top .9s cubic-bezier(.4,.1,.3,1),filter .3s,opacity .3s;z-index:2}
  .tok img{width:100%;height:100%;border-radius:50%;object-fit:cover;transform:scale(1);border:2.5px solid #2b9fe8;box-shadow:0 0 0 1.5px #06243a,0 3px 8px #000a;background:#111}
  .tok.r img{border-color:#e8483f;box-shadow:0 0 0 1.5px #3a0806,0 3px 8px #000a}
  .tok span{position:absolute;left:50%;top:100%;transform:translateX(-50%);font:700 9px "Saira Condensed",Rajdhani,Inter;white-space:nowrap;color:#fff!important;background:#000b;padding:0 4px;border-radius:4px;margin-top:1px}
  .tok.dead{filter:grayscale(1) brightness(.5);opacity:.75}.tok.dead::after{content:"✕";position:absolute;inset:0;display:grid;place-items:center;color:#ff5a5a;font:800 18px Inter;text-shadow:0 0 6px #000}
  .fx{position:absolute;inset:0;pointer-events:none;z-index:3}
  .boom{position:absolute;width:16%;aspect-ratio:1;transform:translate(-50%,-50%);border-radius:50%;animation:boom 1.3s ease-out forwards;background:radial-gradient(circle,#fff 0,#fbb03b 25%,transparent 65%)}
  .boom.b{background:radial-gradient(circle,#fff 0,#3fa7ff 28%,transparent 65%)}.boom.r{background:radial-gradient(circle,#fff 0,#ff5a5a 28%,transparent 65%)}
  .boom.dragon,.boom.baron,.boom.nexus{width:28%}.boom.nexus{width:50%}
  @keyframes boom{0%{transform:translate(-50%,-50%) scale(.2);opacity:1}100%{transform:translate(-50%,-50%) scale(1.4);opacity:0}}
.orow{display:flex;align-items:center;gap:10px;padding:12px 14px;margin-bottom:8px;border-radius:14px;background:var(--panel);box-shadow:var(--e1,0 2px 8px #0001)}
  .orow b{font:800 17px "Saira Condensed",Rajdhani;flex:1}.orow small{color:var(--mut);font-size:12px}.orow span{flex:1;font-size:14px}.orow.in{border:2px solid #fcce85}
  .orow.wait .dwait{margin:0!important;padding:0!important;min-height:0!important;height:auto!important;flex:none;transform:scale(.7)}.mtile{position:relative}.obadge{position:absolute;top:10px;right:12px;background:#de8e14;color:#fff;border-radius:999px;min-width:22px;height:22px;display:grid;place-items:center;font:800 13px Inter}
.ohud{display:flex;justify-content:space-between;gap:8px;margin:-2px 0 8px}.oh{display:flex;gap:8px;align-items:center;font:700 14px "Saira Condensed",Rajdhani,Inter}.oh.r{flex-direction:row-reverse}
  .oh span{display:flex;align-items:center;gap:2px}.oh svg,.sh svg{width:14px;height:14px;fill:currentColor}.oi{width:18px;height:18px;object-fit:contain}.oh.b{color:#1c6fd1}.oh.r{color:#d33a3a}.oh .g,.sh .g{color:#b8860b}
  #sboard{position:fixed;inset:0;z-index:60;display:none;align-items:center;justify-content:center;background:#000a;padding:10px}#sboard.on{display:flex}
  .sbx{width:min(560px,100%);max-height:92vh;overflow:auto;background:#0d1117f2;border:1px solid #c8aa6e88;border-radius:10px;padding:10px;color:#e8e2d2;box-shadow:0 20px 60px #000}
  .stime{text-align:center;font:700 18px "Saira Condensed",Rajdhani;color:#c8aa6e;letter-spacing:2px;margin-bottom:6px}
  .st{margin-bottom:10px}.sh{display:flex;align-items:center;gap:10px;padding:6px 8px;font:700 14px "Saira Condensed",Rajdhani;border-radius:6px 6px 0 0}.sh b{flex:1;font-size:17px}
  .st.b .sh{background:linear-gradient(90deg,#1c6fd1aa,#1c6fd122);background:linear-gradient(90deg in oklch,#1c6fd1aa,#1c6fd122)}.st.r .sh{background:linear-gradient(90deg,#d33a3aaa,#d33a3a22);background:linear-gradient(90deg in oklch,#d33a3aaa,#d33a3a22)}
  .shd,.sr{display:grid;grid-template-columns:1fr 78px 40px 48px;gap:6px;align-items:center;padding:4px 8px}.shd{font-size:10px;letter-spacing:1px;color:#8b8577;text-transform:uppercase}.shd span{text-align:center}
  .sr{grid-template-columns:34px 1fr 78px 40px 48px;border-top:1px solid #ffffff10}.shd{grid-template-columns:34px 1fr 78px 40px 48px}
  .sr img{width:34px;height:34px;border:1px solid #c8aa6e;object-fit:cover}.sn{min-width:0}.sn b{display:block;font:700 15px "Saira Condensed",Rajdhani;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.sn small{font-size:10px;color:#8b8577}
  .kda,.cs,.gd{text-align:center;font:600 14px "Saira Condensed",Rajdhani,Inter;font-variant-numeric:tabular-nums}.gd{color:#e0b43a}
  .qbub{position:absolute;left:50%;top:44%;z-index:5;transform:translate(-50%,-50%);padding:10px 18px;border-radius:999px;font:800 20px "Saira Condensed",Rajdhani,Inter;text-transform:uppercase;letter-spacing:1px;color:#fff;box-shadow:0 10px 30px #0008;animation:qIn 2.2s ease forwards;pointer-events:none;white-space:nowrap}
  .qt{font-style:normal;font-size:11px;font-weight:700;padding:1px 7px;border-radius:999px;color:#fff;margin-left:4px}.qt.good{background:#22a35a}.qt.ok{background:#8a837c}.qt.bad{background:#d33a3a}
  .qbub.good{background:#22a35a}.qbub.ok{background:#6b6560}.qbub.bad{background:#d33a3a}
  @keyframes qIn{0%{opacity:0;transform:translate(-50%,-30%) scale(.7)}12%{opacity:1;transform:translate(-50%,-50%) scale(1.06)}20%{transform:translate(-50%,-50%) scale(1)}80%{opacity:1}100%{opacity:0;transform:translate(-50%,-80%)}}
  .quitrun{display:block;margin:-4px auto 12px}#cAband.warn,.quitrun.warn{background:#d33a3a!important;color:#fff!important}
  .feed{max-width:460px;margin:10px auto;min-height:118px}.fe{font-size:13px;padding:6px 10px;margin-bottom:4px;border-radius:10px;background:#ffffff0a;border-left:3px solid #3fa7ff;animation:feIn .35s ease-out}
  .fe.r{border-left-color:#ff5a5a}.fe span{color:var(--mut);font:700 12px "Saira Condensed",Rajdhani;margin-right:6px}@keyframes feIn{from{opacity:0;transform:translateY(-6px)}}`;
  document.head.insertAdjacentHTML("beforeend", `<style>${css}</style>`);

  async function call(body, quiet) {
    const { data: { session } } = await sb.auth.getSession();
    const r = await fetch(SB_URL + "/functions/v1/combat", { method: "POST", headers: { Authorization: "Bearer " + session.access_token, apikey: SB_KEY, "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({ error: "Réponse invalide du serveur." }));
    if (!r.ok || j.error) { if (!quiet) toast(j.error || "Erreur"); throw new Error(j.error); }
    return j;
  }
  const C = id => BY_ID[id];
  // Mathieu (14/12) : les noms du récit arrivent marqués {B|Stayn (Garen)} ou {R|…} et prennent la couleur de leur side
  const rich = t => esc(t).replace(/\{([BR])\|([^}]*)\}/g, (_, sd, n) => `<b class="tn ${sd === "B" ? "b" : "r"}">${n}</b>`);
  const champOf = id => (C(id) && C(id).champ) || "?";
  const mini = (id, cls = "") => `<div class="${cls}" data-id="${id}">${C(id) ? cardHTML(C(id), { holo: !!S.holo[id], champFace: true }) : id}</div>`;
  const lolOwned = () => Object.keys(S.col).filter(id => C(id) && SET_BY[C(id).set].game === "LOL");
  const roleIdx = id => ROLES.indexOf(C(id).role);

  // ---------- accueil ----------
  async function loadHome() {
    const el = $("#v-combat");
    el.innerHTML = `<div class="panel" style="margin-top:0">Chargement…</div>`;
    try { HOME = await call({ action: "home" }); } catch (e) { el.innerHTML = `<div class="panel" style="margin-top:0">${esc(e.message)}</div>`; return; }
    const d = HOME.deck, n = d.cards.length;
    const okDeck = n >= 15 && n <= 20;
    const ch = HOME.challenge, run = ch.run;
    drawHome();
  }
  // trois écrans : accueil (deck, solo, en ligne) → solo (combat du jour, challenge, histoire) → histoire (chapitres)
  let page = "home";
  const IC = {
    deck: '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="11" height="15" rx="2"/><path d="M8 3h10a2 2 0 0 1 2 2v12"/></svg>',
    solo: '<svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="4"/><path d="M4 21c1-4.2 4.2-6.5 8-6.5s7 2.3 8 6.5"/></svg>',
    online: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.6 3 2.6 15 0 18M12 3c-2.6 3-2.6 15 0 18"/></svg>',
    day: '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>',
    chal: '<svg viewBox="0 0 24 24"><path d="M8 4h8v5a4 4 0 0 1-8 0z"/><path d="M8 6H4v1a4 4 0 0 0 4 4M16 6h4v1a4 4 0 0 1-4 4M12 13v4M8 21h8M9 17h6"/></svg>',
    story: '<svg viewBox="0 0 24 24"><path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2z"/><path d="M4 19V5M8 7h7"/></svg>',
    lock: '<svg viewBox="0 0 24 24"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>',
    back: '<svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg>',
    bolt: '<svg viewBox="0 0 24 24"><path d="M13 2 4 14h7l-1 8 9-12h-7z"/></svg>',
  };
  // Énergie (Mathieu, 14/12) : 5 max, +1 par heure ; 1 par combat du mode histoire et 1 par série de Challenge ; 50 déchets l'unité.
  let ETIMER = null;
  function energyBar() {
    const e = HOME.energy; if (!e) return "";
    const pips = Array.from({ length: e.max }, (_, i) => `<i class="${i < e.energy ? "on" : ""}">${IC.bolt}</i>`).join("");
    return `<div class="ebar"><div class="epips">${pips}</div><div class="etxt"><b>${e.energy}/${e.max}</b><small id="eNext">${e.next_ms == null ? "Énergie pleine" : ""}</small></div>
      ${e.energy < e.max ? `<button class="btn alt sm" id="eBuy">+1 · ${e.price} <img class="bag" src="../img/bag.png?v=3" alt=""></button>` : ""}</div>`;
  }
  function energyWire() {
    clearInterval(ETIMER); const e = HOME.energy; if (!e) return;
    const b = $("#eBuy"); if (b) b.onclick = async () => { b.disabled = true; try { HOME.energy = await rpc("energy_buy"); if (window.refresh) refresh(); drawHome(); toast("+1 énergie"); } catch (x) { b.disabled = false; } };
    if (e.next_ms == null) return;
    const end = Date.now() + e.next_ms;
    const tick = () => { const el = $("#eNext"); if (!el) return clearInterval(ETIMER); const ms = end - Date.now();
      if (ms <= 0) { clearInterval(ETIMER); loadHome(); return; } const m = Math.ceil(ms / 60000); el.textContent = `+1 dans ${m >= 60 ? "1 h" : m + " min"}`; };
    tick(); ETIMER = setInterval(tick, 20000);
  }
  function drawHome() {
    const el = $("#v-combat");
    const d = HOME.deck, n = d.cards.length, okDeck = n >= 15 && n <= 20;
    const ch = HOME.challenge, run = ch.run;
    const need = f => () => { if (!okDeck) { toast("Crée d'abord ton deck."); return openDeck(); } f(); };
    const go = p => { page = p; drawHome(); scrollTo(0, 0); };
    const head = (t, back) => `<div class="vtitle">${back ? `<button class="vback" data-back="${back}" aria-label="Retour">${IC.back}</button>` : ""}<h2>${t}</h2></div>`;
    const cur = HOME.current ? `<div class="cmode cur"><h3 class="disp">Combat en cours</h3><div class="cact" style="justify-content:flex-start;gap:10px;margin-top:10px"><button class="btn" id="cResume">Reprendre</button><button class="btn alt" id="cAband">${HOME.current.mode === "challenge" ? "Abandonner la série" : "Abandonner"}</button></div></div>` : "";
    if (page === "home") {
      el.innerHTML = head("Combat") + cur + `
        <button class="mtile" id="cDeck"><span class="mi">${IC.deck}</span><span class="mt"><b>Mon deck</b><small>${okDeck ? `${n} cartes${d.special ? ` · ${esc(C(d.special).name)}` : ""}<br>Plan : ${planTxt({ ...PLAN_DEF, ...(d.plan || {}) })}` : "À créer : 15 à 20 cartes LoL et ton plan de jeu"}</small></span></button>
        <button class="mtile big" id="cSolo"><span class="mi">${IC.solo}</span><span class="mt"><b>Solo</b><small>Combat du jour · Challenge · Mode histoire</small></span></button>
        <button class="mtile" id="cOnline"><span class="mi">${IC.online}</span><span class="mt"><b>En ligne</b><small>Défie tes amis en direct</small></span>${(HOME.online && HOME.online.incoming.length) ? `<span class="obadge">${HOME.online.incoming.length}</span>` : ""}</button>`;
      $("#cDeck").onclick = openDeck;
      $("#cSolo").onclick = () => go("solo");
      $("#cOnline").onclick = () => go("online");
    } else if (page === "solo") { // Mathieu (14/12) : juste les trois modes
      const dSt = HOME.daily.played ? (HOME.daily.win === true ? "Gagné" : HOME.daily.win === false ? "Perdu" : "En cours") : "";
      el.innerHTML = head("Solo", "home") + cur + energyBar() + `
        <button class="mtile" id="cDaily"><span class="mi">${IC.day}</span><span class="mt"><b>Combat du jour</b>${dSt ? `<small>${dSt}</small>` : ""}</span></button>
        <button class="mtile" id="cChal"><span class="mi">${IC.chal}</span><span class="mt"><b>Challenge</b>${run ? `<small>Match ${run.stage + 1}/6 · ${run.wins} victoire${run.wins > 1 ? "s" : ""}</small>` : ""}</span></button>
        ${run ? `<button class="btn alt sm quitrun" id="cQuit">Abandonner la série</button>` : ""}
        <button class="mtile" id="cStory"><span class="mi">${IC.story}</span><span class="mt"><b>Mode histoire</b></span></button>`;
      $("#cDaily").onclick = need(() => HOME.daily.played ? toast("Combat du jour déjà joué. Reviens demain !") : start({ mode: "daily" }));
      $("#cChal").onclick = need(() => !run && HOME.energy && HOME.energy.energy < 1 ? toast("Plus d'énergie : attends la recharge ou achètes-en.") : start({ mode: "challenge" }));
      $("#cStory").onclick = () => go("story");
      if ($("#cQuit")) $("#cQuit").onclick = async () => { // deux appuis : le premier demande confirmation
        const b = $("#cQuit"); if (!b.dataset.ok) { b.dataset.ok = 1; b.textContent = "Confirmer l'abandon"; b.classList.add("warn"); return; }
        b.disabled = true;
        try { const r = await call({ action: "chal_quit" }); toast(r.reward ? `Série abandonnée : +${r.reward} déchets` : "Série abandonnée"); if (r.reward) { S.shards += r.reward; try { $("#shardCount").textContent = S.shards; } catch (e) { } } loadHome(); }
        catch (e) { b.disabled = false; }
      };
    } else if (page === "online") { // Mathieu (14/12) : combats en direct entre amis
      const on = HOME.online || { friends: [], incoming: [], outgoing: [] }, out = new Set(on.outgoing.map(x => x.to));
      el.innerHTML = head("En ligne", "home") + cur +
        (on.incoming.length ? `<div class="sect">Défis reçus</div>` + on.incoming.map(x => `<div class="orow in"><b>${esc(x.pseudo)}</b><span>te défie</span><button class="btn sm" data-acc="${x.id}">Accepter</button><button class="btn alt sm" data-dec="${x.id}">Refuser</button></div>`).join("") : "") +
        (on.outgoing.length ? on.outgoing.map(x => `<div class="orow wait"><div class="dwait"><i></i><i></i><i></i></div><span>En attente de <b>${esc(x.pseudo)}</b></span><button class="btn alt sm" data-can="${x.id}">Annuler</button></div>`).join("") : "") +
        `<div class="sect">Mes amis</div>` +
        (on.friends.length ? on.friends.map(f => `<div class="orow"><b>${esc(f.pseudo)}</b>${f.deck ? "" : `<small>pas de deck</small>`}<button class="btn sm" data-inv="${f.id}" ${!f.deck || out.has(f.id) ? "disabled" : ""}>${out.has(f.id) ? "Défié" : "Défier"}</button></div>`).join("") : `<div class="panel" style="margin-top:0">Aucun ami</div>`);
      const upd = r => { HOME.online = r.online; drawHome(); };
      el.querySelectorAll("[data-inv]").forEach(b => b.onclick = need(async () => { b.disabled = true; try { upd(await call({ action: "pvp_invite", to: b.dataset.inv })); } catch (e) { b.disabled = false; } }));
      el.querySelectorAll("[data-can]").forEach(b => b.onclick = async () => { try { upd(await call({ action: "pvp_cancel", id: +b.dataset.can })); } catch (e) { } });
      el.querySelectorAll("[data-dec]").forEach(b => b.onclick = async () => { try { upd(await call({ action: "pvp_decline", id: +b.dataset.dec })); } catch (e) { } });
      el.querySelectorAll("[data-acc]").forEach(b => b.onclick = need(async () => { if (busy) return; busy = true; try { M = await call({ action: "pvp_accept", id: +b.dataset.acc }); SHOWN = { id: M.id, n: 0 }; OPENED.add(M.id); showMatch(); } catch (e) { } busy = false; }));
    } else {
      const story = HOME.story || [];
      const noE = HOME.energy && HOME.energy.energy < 1;
      el.innerHTML = head("Mode histoire", "solo") + cur + energyBar() + `` +
        story.map((c, i) => { const done = c.fights.filter(f => f.beaten).length;
          return `<div class="cmode chap"><div class="chead"><span class="cn">Chapitre ${i + 1}</span><span class="cd d${i}">${esc(c.diff)}</span></div><h3 class="disp">${esc(c.name)}</h3>
            <div class="cbar">${done}/${c.fights.length}</div>
            <div class="rgrid">${c.fights.map(f => `<button class="rbtn${f.beaten ? " ok" : ""}${f.open ? "" : " lk"}" data-set="${f.set}" ${f.open ? "" : "disabled"}>${f.open ? "" : IC.lock}${esc(f.name || f.set)}</button>`).join("")}</div></div>`; }).join("");
      el.querySelectorAll(".rbtn:not(.lk)").forEach(b => b.onclick = need(() => noE ? toast("Plus d'énergie : attends la recharge ou achètes-en.") : start({ mode: "solo", set: b.dataset.set })));
    }
    el.querySelectorAll("[data-back]").forEach(b => b.onclick = () => go(b.dataset.back));
    if ($("#cResume")) $("#cResume").onclick = () => openMatch(HOME.current.id);
    if ($("#cAband")) $("#cAband").onclick = async () => { // deux appuis : le premier demande confirmation
      const b = $("#cAband"); if (!b.dataset.ok) { b.dataset.ok = 1; b.textContent = "Confirmer l'abandon"; b.classList.add("warn"); return; }
      b.disabled = true;
      try {
        if (HOME.current.mode === "challenge") { const r = await call({ action: "chal_quit" }); toast(r.reward ? `Série abandonnée : +${r.reward} déchets` : "Série abandonnée"); if (r.reward) { S.shards += r.reward; try { $("#shardCount").textContent = S.shards; } catch (e) { } } }
        else { await call({ action: "abandon", id: HOME.current.id }); toast("Combat abandonné"); }
        loadHome();
      } catch (e) { b.disabled = false; }
    };
    energyWire();
  }

  // ---------- deck ----------
  function openDeck() {
    deckSel = new Set((HOME && HOME.deck.cards || []).filter(id => S.col[id]));
    deckSpecial = HOME && HOME.deck.special && S.col[HOME.deck.special] ? HOME.deck.special : null;
    deckPlan = { ...PLAN_DEF, ...(HOME && HOME.deck.plan || {}) };
    drawDeck();
    $("#cbt").classList.add("on");
  }
  function drawDeck() {
    const own = lolOwned(), cnt = r => [...deckSel].filter(id => roleIdx(id) === r).length;
    const specials = Object.keys(HOME.passives).filter(id => S.col[id]);
    const ok = deckSel.size >= 15 && deckSel.size <= 20 && ROLES.every((_, r) => cnt(r) >= 2);
    const rec = {}; // Mathieu (14/12) : plus aucune option conseillée, le joueur décide
    $("#cbt .in").innerHTML = `
      <div class="dhead"><div class="dh1"><button class="vback" id="dClose" aria-label="Fermer">${IC.back}</button><h2 class="disp">Mon deck</h2><span class="dcount${deckSel.size >= 15 ? " ok" : ""}">${deckSel.size}/20</span></div>
      <div class="dh2"><div class="drc">${ROLES.map((r, i) => `<span class="${cnt(i) >= 2 ? "ok" : "ko"}">${roleSvg(r, "dri")}<b>${cnt(i)}</b></span>`).join("")}</div>
      <button class="btn" id="dSave" ${ok ? "" : "disabled"}>Enregistrer</button></div></div>
      <div class="sect">Plan de jeu</div>
      <div class="plan">${PLAN.map(([k, lab, opts, help]) => `<div class="prow"><div class="pl"><b>${lab}</b>${help ? `<small>${help}</small>` : ""}</div><div class="seg">${opts.map(([v, t]) => `<button type="button" class="${deckPlan[k] === v ? "on" : ""}${rec[k] === v ? " rec" : ""}" data-pk="${k}" data-pv="${v}">${t}${rec[k] === v ? "<i>conseillé</i>" : ""}</button>`).join("")}</div></div>`).join("")}</div>
      ${specials.length ? `<div class="sect">Carte spéciale</div><div class="dgrid">${specials.map(id => `<div class="dcard sp${deckSpecial === id ? " on" : ""}" data-id="${id}">${cardHTML(C(id), { holo: !!S.holo[id] })}<div class="cbar" style="justify-content:center;text-align:center">${esc(HOME.passives[id] || "")}</div></div>`).join("")}</div>` : ""}
      ${ROLES.concat(["Sub"]).map((r, i) => { const ids = own.filter(id => (i < 5 ? roleIdx(id) === i : roleIdx(id) < 0)); return ids.length ? `<div class="sect">${i < 5 ? r : "Remplaçants"}</div><div class="dgrid">${ids.map(id => `<div class="dcard dc${deckSel.has(id) ? " on" : ""}" data-id="${id}">${cardHTML(C(id), { holo: !!S.holo[id], champFace: true })}</div>`).join("")}</div>` : ""; }).join("")}`;
    $("#dClose").onclick = () => { $("#cbt").classList.remove("on"); };
    $("#cbt").querySelectorAll(".dc").forEach(x => x.onclick = () => { const id = x.dataset.id; if (deckSel.has(id)) deckSel.delete(id); else if (deckSel.size < 20) deckSel.add(id); else toast("20 cartes maximum."); drawDeck(); });
    $("#cbt").querySelectorAll("[data-pk]").forEach(x => x.onclick = () => { const k = x.dataset.pk; deckPlan[k] = k === "lane" ? +x.dataset.pv : x.dataset.pv; drawDeck(); });
    $("#cbt").querySelectorAll(".sp").forEach(x => x.onclick = () => { deckSpecial = deckSpecial === x.dataset.id ? null : x.dataset.id; drawDeck(); });
    $("#dSave").onclick = async () => { if (!ok) return; try { await call({ action: "save_deck", cards: [...deckSel], special: deckSpecial, plan: deckPlan }); toast("Deck enregistré !"); $("#cbt").classList.remove("on"); loadHome(); } catch (e) { } };
  }

  // ---------- match (affichage inspiré de Drafter) ----------
  const CHAMPS = (() => { const m = {}; for (const c of CARDS) if (c.champ && SET_BY[c.set].game === "LOL" && !m[c.champ]) m[c.champ] = c.id; return m; })();
  const splash = n => champUrl(n).replace("/loading/", "/splash/");
  async function start(body) { if (busy) return; busy = true; try { M = await call({ action: "start", ...body }); SHOWN = { id: M.id, n: 0 }; showMatch(); } catch (e) { } busy = false; }
  async function openMatch(id) { try { M = await call({ action: "view", id }); showMatch(); } catch (e) { } }
  async function act(body) { if (busy) return; busy = true; try { M = await call({ action: "act", id: M.id, ...body }); } catch (e) { } busy = false; drawMatch(); }
  function showMatch() { $("#cbt").classList.add("on"); if (M.phase !== "done" && (!M.diceSeen || M.phase === "side")) diceRoll(); else drawMatch(); }
  let sel = null, clockOff = 0, banQ = "", roleSel = null, roleMap = {};

  // Les dés : chacun lance un dé, le plus haut choisit son side (égalité = on relance).
  const PIPS = { 1: [5], 2: [1, 9], 3: [1, 5, 9], 4: [1, 3, 7, 9], 5: [1, 3, 5, 7, 9], 6: [1, 3, 4, 6, 7, 9] };
  const dieHTML = (n, cls) => `<div class="die3 ${cls}"><div class="dface">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(i => `<i class="${PIPS[n].includes(i) ? "on" : ""}"></i>`).join("")}</div></div>`;
  let DICE_WAIT = false;
  function sideReady() { // en ligne : l'adversaire vient de choisir son side
    DICE_WAIT = false; const t = $("#coinTxt"); if (!t) return drawMatch();
    t.innerHTML = `<div class="sidetag ${M.blue ? "b" : "r"}">${M.blue ? "Blue" : "Red"} Side</div><button class="btn" id="coinGo" style="margin-top:14px">C'est parti</button>`;
    $("#coinGo").onclick = () => act({ kind: "seen" });
  }
  function diceRoll() {
    const rolls = M.dice || [[1, 1]], last = rolls[rolls.length - 1], won = last[0] > last[1];
    const box = $("#cbt .in");
    const frame = (a, b, rolling) => `<div class="coinwrap"><div class="disp" style="font-size:26px;text-transform:uppercase">Lancer de dés</div>
      <div class="dice"><div><small>Toi</small>${dieHTML(a, rolling ? "roll" : "")}</div><div><small>${esc(M.opp.name)}</small>${dieHTML(b, rolling ? "roll red" : "red")}</div></div>
      <div id="coinTxt" class="coinTxt"></div></div>`;
    const rollOne = i => { let k = 0; const sp = setInterval(() => { k++; box.innerHTML = frame(1 + Math.floor(Math.random() * 6), 1 + Math.floor(Math.random() * 6), true);
      if (k >= 14) { clearInterval(sp); const r = rolls[i]; box.innerHTML = frame(r[0], r[1], false);
        if (i < rolls.length - 1) { $("#coinTxt").innerHTML = "Égalité ! On relance…"; setTimeout(() => rollOne(i + 1), 1200); } else endDice(); } }, 90); };
    function endDice() {
      if (M.pvp && M.phase === "side" && !M.sideMine) { DICE_WAIT = true; $("#coinTxt").innerHTML = `<div class="dwait" style="margin-top:10px"><i></i><i></i><i></i></div><small>${esc(M.opp.name)} choisit son side</small>`; }
      else if ((M.pvp ? M.sideMine : won) && M.phase === "side") {
        $("#coinTxt").innerHTML = `<div class="cact" style="justify-content:center;margin-top:4px"><button class="btn sideb" id="sBlue">Blue Side</button><button class="btn sider" id="sRed">Red Side</button></div>`;
        $("#sBlue").onclick = () => act({ kind: "side", blue: true }); $("#sRed").onclick = () => act({ kind: "side", blue: false });
      } else {
        $("#coinTxt").innerHTML = `<div class="sidetag ${M.blue ? "b" : "r"}">${M.blue ? "Blue" : "Red"} Side</div><button class="btn" id="coinGo" style="margin-top:14px">C'est parti</button>`;
        $("#coinGo").onclick = () => act({ kind: "seen" });
      }
    }
    rollOne(0);
  }
  // Draft (Mathieu, 14/12) : picks à gauche (Blue) et à droite (Red), bans au-dessus de chaque côté, la sélection au milieu.
  // Les choix de l'adversaire apparaissent un par un, en grand.
  const ROLE_CH = (() => { const m = {}; for (const c of CARDS) if (c.champ && SET_BY[c.set].game === "LOL") { const r = ROLES.indexOf(c.role); if (r >= 0) (m[c.champ] = m[c.champ] || new Set()).add(r); } return m; })();
  let PMODE = null, DISC = new Set(); // passifs Momo (défausse) et Vincc (pioche d'un poste)
  let banRole = 0, HIDE = { ban: 0, pick: 0 }, SHOWN = { id: null, n: 0 }, REV = null;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  function slotHTML(id, active, red) {
    const c = id && C(id);
    return `<div class="ps${active ? " act" : ""}${red ? " red" : ""}">${c ? `<img src="${champUrl(c.champ)}" alt=""><span>${esc(c.name)}</span>` : ""}</div>`;
  }
  function banRow(ids, n, red) {
    const out = []; for (let i = 0; i < n; i++) { const c = ids[i] && C(ids[i]); out.push(`<span class="bsq${red ? " red" : ""}">${c ? `<img src="${champIcon(c.champ)}" alt="" title="${esc(c.champ)}">` : ""}</span>`); }
    return out.join("");
  }
  function sideCol(blueSide) {
    const mine = blueSide === M.blue, who = mine ? "p" : "b";
    const picks = mine ? M.picks.p : M.picks.b.slice(0, M.picks.b.length - HIDE.pick);
    const bans = mine ? M.bans.p : M.bans.b.slice(0, M.bans.b.length - HIDE.ban);
    const s = blueSide ? "B" : "R", nb = M.seq.filter(x => x.t === "ban" && x.s === s).length;
    const cur = !REV && M.turn && M.turn.t === "pick" && M.seq[M.step].s === s;
    return `<div class="dside${blueSide ? "" : " red"}"><div class="dbn">${banRow(bans, nb, !blueSide)}</div>${[0, 1, 2, 3, 4].map(i => slotHTML(picks[i], cur && picks.length === i, !blueSide)).join("")}</div>`;
    void who;
  }
  function topBar() {
    const t = M.turn, ph = M.phase === "roles" ? "PLACEMENT" : t ? (t.t === "ban" ? "BANS" : "PICKS") : "";
    return `<div class="dtop"><div class="tb"><b>${M.blue ? "Toi" : esc(M.opp.name)}</b></div>
      <div class="tc"><small>${ph}</small><b id="ctime">${M.phase === "done" ? "" : "30"}</b></div>
      <div class="tr"><b>${M.blue ? esc(M.opp.name) : "Toi"}</b></div></div>${M.oppPlan ? `<div class="oplan">Plan de ${esc(M.opp.name)} : <b>${planTxt(M.oppPlan)}</b></div>` : ""}`;
  }
  function drawMatch() {
    clearInterval(timer); sel = null;
    const box = $("#cbt .in");
    if (!M) return;
    clockOff = M.now - Date.now();
    if (M.phase === "done") return drawResult(box);
    if (M.phase === "game") return playSim(box);
    const close = `<div style="display:flex;justify-content:flex-end;margin-bottom:6px"><button class="x" id="mClose" style="background:var(--panel2);border-radius:10px;padding:6px 10px;font-size:12px">Quitter</button></div>`;
    if (M.phase === "roles" && !REV && M.rolesDone) { box.innerHTML = `${close}${topBar()}<div class="dwait" style="margin:40px auto"><i></i><i></i><i></i></div><p style="text-align:center">${esc(M.opp.name)} place ses cartes</p>`; $("#mClose").onclick = () => { $("#cbt").classList.remove("on"); loadHome(); }; return; }
    if (M.phase === "roles" && !REV) return drawRoles(box, close);
    // choix de l'adversaire pas encore montrés : on les révèle un par un
    if (SHOWN.id !== M.id) SHOWN = { id: M.id, n: M.log.length };
    if (!REV && SHOWN.n < M.log.length) { const q = M.log.slice(SHOWN.n).filter(l => l.who === "b" && (l.t === "ban" || l.t === "pick")); SHOWN.n = M.log.length; if (q.length) return revealOpp(q); }
    const t = M.turn, mine = !REV && t && t.mine;
    let panel = "";
    let fh = "";
    if (REV) {
      const c = C(REV.card);
      panel = `<div class="rvl ${REV.t}"><small>${REV.t === "ban" ? "Ban" : "Pick"} de ${esc(M.opp.name)}</small><div class="rvc">${REV.t === "ban" ? `<img class="rvb" src="${champIcon(c.champ)}" alt=""><b>${esc(c.champ)}</b>` : mini(REV.card, "rvcard")}</div></div>`;
    } else if (mine && t.t === "ban") {
      const takenCh = new Set(M.taken.map(id => C(id) && C(id).champ));
      const list = Object.keys(CHAMPS).filter(n => (ROLE_CH[n] || new Set([0, 1, 2, 3, 4])).has(banRole)).sort((a, b) => a.localeCompare(b, "fr"));
      panel = `<div class="rtabs">${ROLES.map((r, i) => `<button class="rtab${banRole === i ? " on" : ""}" data-r="${i}" title="${r}">${roleSvg(r, "rti")}</button>`).join("")}</div>
        <div class="cgrid">${list.map(n => `<div class="cchamp${takenCh.has(n) ? " off" : ""}" data-id="${CHAMPS[n]}"><img src="${champIcon(n)}" alt="" loading="lazy"><span>${esc(n)}</span></div>`).join("")}</div>
        <div class="cact"><button class="btn" id="hGo" disabled style="opacity:.5">Bannir</button></div>`;
    } else if (mine && PMODE === "discard") { // passif Momo : choisir les cartes à défausser
      fh = fan(M.hand.map(id => mini(id, "hcard ok dsel" + (DISC.has(id) ? " sel" : ""))));
      panel = `<div class="cact"><button class="btn" id="pOk" ${DISC.size ? "" : "disabled"}>Défausser${DISC.size ? ` (${DISC.size})` : ""}</button><button class="btn alt" id="pNo">Annuler</button></div>`;
    } else if (mine && PMODE === "fetch") { // passif Vincc : choisir le poste
      panel = `<div class="rtabs big">${ROLES.map((r, i) => `<button class="rtab" data-f="${i}" title="${r}">${roleSvg(r, "rti")}</button>`).join("")}</div>
        <div class="cact"><button class="btn alt" id="pNo">Annuler</button></div>`;
    } else if (mine) {
      const pw = M.pw, pb = pw && pw.left > 0 && (pw.k === "discard" || pw.k === "fetch") ? `<button class="btn alt pwb" id="pUse">${pw.k === "discard" ? "Défausser" : "Piocher un poste"}${pw.left > 1 ? ` ×${pw.left}` : ""}</button>` : "";
      fh = fan(M.hand.map(id => mini(id, "hcard" + (M.playable.includes(id) ? " ok" : ""))));
      panel = `<div class="cact"><button class="btn" id="hGo" disabled style="opacity:.5">Choisir</button>${pb}${M.swap ? `<button class="btn alt" id="hSwap">Changer ma main</button>` : ""}</div>`;
    } else panel = `<div class="dwait"><i></i><i></i><i></i></div>`;
    if (fh) { fh = fh.replace('<div class="fhand">', `<div class="fhand"><div class="fbtn">${panel}</div><div class="frow">`) + "</div>"; panel = ""; }
    box.innerHTML = `${close}${topBar()}<div class="dz${fh ? " withhand" : ""}">${sideCol(true)}<div class="dmid">${panel}</div>${sideCol(false)}</div>${fh}`;
    if (mine && PMODE) {
      box.querySelectorAll(".dsel").forEach(x => x.onclick = () => { const id = x.dataset.id; DISC.has(id) ? DISC.delete(id) : DISC.add(id); drawMatch(); });
      box.querySelectorAll("[data-f]").forEach(b => b.onclick = () => { PMODE = null; act({ kind: "fetch", role: +b.dataset.f }); });
      if ($("#pOk")) $("#pOk").onclick = () => { const cards = [...DISC]; PMODE = null; DISC = new Set(); act({ kind: "discard", cards }); };
      $("#pNo").onclick = () => { PMODE = null; DISC = new Set(); drawMatch(); };
    } else if (mine) {
      if ($("#pUse")) $("#pUse").onclick = () => { PMODE = M.pw.k; DISC = new Set(); drawMatch(); };
      box.querySelectorAll(t.t === "ban" ? ".cchamp:not(.off)" : ".hcard.ok").forEach(x => x.onclick = () => {
        sel = x.dataset.id; box.querySelectorAll(".cchamp,.hcard").forEach(y => y.classList.toggle("sel", y === x));
        const b = $("#hGo"); b.disabled = false; b.style.opacity = 1;
      });
      $("#hGo").onclick = () => { if (sel) act({ kind: t.t === "ban" ? "ban" : "play", card: sel }); };
      box.querySelectorAll(".rtab").forEach(b => b.onclick = () => { banRole = +b.dataset.r; drawMatch(); });
      if ($("#hSwap")) $("#hSwap").onclick = () => act({ kind: "swap" });
    }
    $("#mClose").onclick = () => { $("#cbt").classList.remove("on"); clearInterval(timer); REV = null; loadHome(); };
    if (!REV) runTimer(mine);
  }
  // Mathieu (15/12) : la main s'affiche en grand, en éventail, en bas de l'écran
  function fan(cards) {
    const n = cards.length;
    return `<div class="fhand">${cards.map((h, i) => { const k = i - (n - 1) / 2; return `<div class="fslot" style="--r:${(k * 4).toFixed(1)}deg;--y:${(Math.abs(k) * 6).toFixed(0)}px;z-index:${i + 1}">${h}</div>`; }).join("")}</div>`;
  }
  async function revealOpp(q) {
    HIDE = { ban: q.filter(l => l.t === "ban").length, pick: q.filter(l => l.t === "pick").length };
    for (const l of q) {
      REV = l; drawMatch(); await sleep(l.t === "ban" ? 1100 : 1500);
      HIDE[l.t]--; REV = null;
    }
    HIDE = { ban: 0, pick: 0 }; drawMatch();
  }
  function runTimer(mine) {
    if (!M.deadline || !mine) return;
    const tick = () => { const left = M.deadline - (Date.now() + clockOff), el = $("#ctime"); if (el) { const s = Math.max(0, Math.ceil(left / 1000)); el.textContent = s > 30 && M.phase !== "roles" ? 30 : s; el.classList.toggle("low", s <= 5); } if (left < -800) { clearInterval(timer); openMatch(M.id); } };
    tick(); timer = setInterval(tick, 250);
  }
  // Placement : on fait glisser chaque carte prise sur son rôle (ou toucher la carte puis le rôle).
  function drawRoles(box, close) {
    if (!roleMap.__id || roleMap.__id !== M.id) roleMap = { __id: M.id };
    const placed = r => Object.keys(roleMap).find(id => id !== "__id" && roleMap[id] === r);
    const free = M.picks.p.filter(id => roleMap[id] === undefined);
    box.innerHTML = `${close}${topBar()}
      <div class="rfree">${free.map(id => mini(id, "rchip" + (roleSel === id ? " sel" : ""))).join("")}</div>
      <div class="rzones">${ROLES.map((r, i) => { const id = placed(i); return `<div class="rzone" data-r="${i}"><div class="rz">${roleSvg(r, "rzi")}</div>${id ? mini(id, "rchip in") : `<div class="rempty">${roleSvg(r, "rzbig")}</div>`}${id && C(id).role !== r && C(id).role !== "Sub" && !(id === "lyon-obli" && (i === 0 || i === 3)) ? `<div class="rwarn">hors poste</div>` : ""}</div>`; }).join("")}</div>
      <div class="cact"><button class="btn" id="rOk" ${free.length ? "disabled style='opacity:.5'" : ""}>Valider</button><button class="btn alt" id="rAuto">Placement conseillé</button></div>`;
    const assign = (id, r) => { const prev = placed(r); if (prev) delete roleMap[prev]; roleMap[id] = r; roleSel = null; drawRoles(box, close); };
    box.querySelectorAll(".rchip").forEach(ch => {
      ch.onpointerdown = e => {
        e.preventDefault(); const id = ch.dataset.id, sx = e.clientX, sy = e.clientY; let ghost = null, moved = false;
        const mv = ev => { if (!moved && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 8) return; moved = true;
          if (!ghost) { ghost = ch.cloneNode(true); ghost.className = "rghost"; document.body.appendChild(ghost); }
          ghost.style.left = ev.clientX - 40 + "px"; ghost.style.top = ev.clientY - 56 + "px";
          box.querySelectorAll(".rzone").forEach(z => z.classList.remove("hov")); const z = document.elementFromPoint(ev.clientX, ev.clientY); const zz = z && z.closest(".rzone"); if (zz) zz.classList.add("hov"); };
        const up = ev => { document.removeEventListener("pointermove", mv); document.removeEventListener("pointerup", up); if (ghost) ghost.remove();
          if (!moved) { if (ch.classList.contains("in")) { delete roleMap[id]; drawRoles(box, close); } else { roleSel = roleSel === id ? null : id; drawRoles(box, close); } return; }
          ghost && (ghost.style.display = "none"); const z = document.elementFromPoint(ev.clientX, ev.clientY); const zz = z && z.closest(".rzone");
          if (zz) assign(id, +zz.dataset.r); else { if (roleMap[id] !== undefined) delete roleMap[id]; drawRoles(box, close); } };
        document.addEventListener("pointermove", mv); document.addEventListener("pointerup", up);
      };
    });
    box.querySelectorAll(".rzone").forEach(z => z.onclick = e => { if (roleSel && !e.target.closest(".rchip")) assign(roleSel, +z.dataset.r); });
    $("#rAuto").onclick = () => { // poste de la carte d'abord, puis les postes libres
      roleMap = { __id: M.id }; const used = new Set(); const rest = [];
      for (const id of M.picks.p) { const r = ROLES.indexOf(C(id).role); if (r >= 0 && !used.has(r)) { roleMap[id] = r; used.add(r); } else rest.push(id); }
      for (const id of rest) { const r = [0, 1, 2, 3, 4].find(x => !used.has(x)); roleMap[id] = r; used.add(r); }
      drawRoles(box, close);
    };
    $("#rOk").onclick = () => { if (free.length) return; act({ kind: "roles", roles: [0, 1, 2, 3, 4].map(r => placed(r)) }); };
    $("#mClose").onclick = () => { $("#cbt").classList.remove("on"); clearInterval(timer); loadHome(); };
    clearInterval(timer); runTimer(true);
  }
  function logTxt() {
    return M.log.slice().reverse().map(l => {
      const w = l.who === "p" ? "Tu" : "L'adversaire", n = l.card && C(l.card) ? esc(C(l.card).champ) : "";
      if (l.t === "ban") return `${w} ${l.who === "p" ? "bannis" : "bannit"} ${n}${l.timeout ? " (temps écoulé)" : ""}`;
      if (l.t === "pick") return `${w} ${l.who === "p" ? "choisis" : "choisit"} ${n}${l.timeout ? " (temps écoulé)" : ""}${l.from === "deck" ? " (pioché dans le deck)" : ""}${l.from === "spare" ? " (carte de secours)" : ""}`;
      if (l.t === "mulligan") return `${w} ${l.who === "p" ? "n'avais" : "n'avait"} aucune carte jouable : nouvelle main`;
      if (l.t === "swap") return "Tu changes ta main (passif Momo)";
      if (l.t === "side") return `${l.who === "p" ? "Tu choisis" : "L'adversaire choisit"} ${l.blue === (l.who === "p") ? "Blue" : "Red"} side${l.timeout ? " (temps écoulé)" : ""}`;
      return "";
    }).filter(Boolean).join("<br>");
  }
  function finalCol(roles, red, name) {
    return `<div class="dcol">${ROLES.map((r, i) => { const id = roles && roles[i], c = id && C(id); return `<div class="pslot${red ? " red" : ""}" ${c ? `style="background-image:linear-gradient(${red ? "270deg" : "90deg"},#171615 8%,#17161500 70%),url('${splash(c.champ)}')"` : ""}><span class="pl">${r}</span><span class="pn"><b>${c ? esc(c.champ) : "—"}</b><small>${c ? esc(c.name) : ""}</small></span></div>`; }).join("")}</div>`;
  }
  // ---------- match engine : la partie rejouée sur la carte vue de dessus ----------
  // Carte façon minimap de LoL (Mathieu, 14/12) : fond officiel de la Faille de l'invocateur (Data Dragon), tours de chaque équipe par-dessus
  const MAP_SVG = `<img class="mapimg" src="../img/obj/map11.png" alt=""><svg viewBox="0 0 100 100" class="mapsvg" aria-hidden="true">
    <g><g transform="translate(7.5 27)"><path d="M-1.7 1.6V-.6L-2.2-1.8H2.2L1.7-.6V1.6Z" fill="#2b9fe8" stroke="#06243a" stroke-width=".45"/><circle cy="-2.4" r=".9" fill="#2b9fe8" stroke="#06243a" stroke-width=".4"/></g><g transform="translate(9.5 46)"><path d="M-1.7 1.6V-.6L-2.2-1.8H2.2L1.7-.6V1.6Z" fill="#2b9fe8" stroke="#06243a" stroke-width=".45"/><circle cy="-2.4" r=".9" fill="#2b9fe8" stroke="#06243a" stroke-width=".4"/></g><g transform="translate(8.5 64)"><path d="M-1.7 1.6V-.6L-2.2-1.8H2.2L1.7-.6V1.6Z" fill="#2b9fe8" stroke="#06243a" stroke-width=".45"/><circle cy="-2.4" r=".9" fill="#2b9fe8" stroke="#06243a" stroke-width=".4"/></g><g transform="translate(40.5 58.5)"><path d="M-1.7 1.6V-.6L-2.2-1.8H2.2L1.7-.6V1.6Z" fill="#2b9fe8" stroke="#06243a" stroke-width=".45"/><circle cy="-2.4" r=".9" fill="#2b9fe8" stroke="#06243a" stroke-width=".4"/></g><g transform="translate(34.5 65.5)"><path d="M-1.7 1.6V-.6L-2.2-1.8H2.2L1.7-.6V1.6Z" fill="#2b9fe8" stroke="#06243a" stroke-width=".45"/><circle cy="-2.4" r=".9" fill="#2b9fe8" stroke="#06243a" stroke-width=".4"/></g><g transform="translate(26 73.5)"><path d="M-1.7 1.6V-.6L-2.2-1.8H2.2L1.7-.6V1.6Z" fill="#2b9fe8" stroke="#06243a" stroke-width=".45"/><circle cy="-2.4" r=".9" fill="#2b9fe8" stroke="#06243a" stroke-width=".4"/></g><g transform="translate(72.5 92)"><path d="M-1.7 1.6V-.6L-2.2-1.8H2.2L1.7-.6V1.6Z" fill="#2b9fe8" stroke="#06243a" stroke-width=".45"/><circle cy="-2.4" r=".9" fill="#2b9fe8" stroke="#06243a" stroke-width=".4"/></g><g transform="translate(52 90.5)"><path d="M-1.7 1.6V-.6L-2.2-1.8H2.2L1.7-.6V1.6Z" fill="#2b9fe8" stroke="#06243a" stroke-width=".45"/><circle cy="-2.4" r=".9" fill="#2b9fe8" stroke="#06243a" stroke-width=".4"/></g><g transform="translate(34.5 91.2)"><path d="M-1.7 1.6V-.6L-2.2-1.8H2.2L1.7-.6V1.6Z" fill="#2b9fe8" stroke="#06243a" stroke-width=".45"/><circle cy="-2.4" r=".9" fill="#2b9fe8" stroke="#06243a" stroke-width=".4"/></g><g transform="translate(15.5 81)"><path d="M-1.7 1.6V-.6L-2.2-1.8H2.2L1.7-.6V1.6Z" fill="#2b9fe8" stroke="#06243a" stroke-width=".45"/><circle cy="-2.4" r=".9" fill="#2b9fe8" stroke="#06243a" stroke-width=".4"/></g><g transform="translate(18.5 84.5)"><path d="M-1.7 1.6V-.6L-2.2-1.8H2.2L1.7-.6V1.6Z" fill="#2b9fe8" stroke="#06243a" stroke-width=".45"/><circle cy="-2.4" r=".9" fill="#2b9fe8" stroke="#06243a" stroke-width=".4"/></g></g>
    <g><g transform="translate(92.5 73)"><path d="M-1.7 1.6V-.6L-2.2-1.8H2.2L1.7-.6V1.6Z" fill="#e8483f" stroke="#3a0806" stroke-width=".45"/><circle cy="-2.4" r=".9" fill="#e8483f" stroke="#3a0806" stroke-width=".4"/></g><g transform="translate(90.5 54)"><path d="M-1.7 1.6V-.6L-2.2-1.8H2.2L1.7-.6V1.6Z" fill="#e8483f" stroke="#3a0806" stroke-width=".45"/><circle cy="-2.4" r=".9" fill="#e8483f" stroke="#3a0806" stroke-width=".4"/></g><g transform="translate(91.5 36)"><path d="M-1.7 1.6V-.6L-2.2-1.8H2.2L1.7-.6V1.6Z" fill="#e8483f" stroke="#3a0806" stroke-width=".45"/><circle cy="-2.4" r=".9" fill="#e8483f" stroke="#3a0806" stroke-width=".4"/></g><g transform="translate(59.5 41.5)"><path d="M-1.7 1.6V-.6L-2.2-1.8H2.2L1.7-.6V1.6Z" fill="#e8483f" stroke="#3a0806" stroke-width=".45"/><circle cy="-2.4" r=".9" fill="#e8483f" stroke="#3a0806" stroke-width=".4"/></g><g transform="translate(65.5 34.5)"><path d="M-1.7 1.6V-.6L-2.2-1.8H2.2L1.7-.6V1.6Z" fill="#e8483f" stroke="#3a0806" stroke-width=".45"/><circle cy="-2.4" r=".9" fill="#e8483f" stroke="#3a0806" stroke-width=".4"/></g><g transform="translate(74 26.5)"><path d="M-1.7 1.6V-.6L-2.2-1.8H2.2L1.7-.6V1.6Z" fill="#e8483f" stroke="#3a0806" stroke-width=".45"/><circle cy="-2.4" r=".9" fill="#e8483f" stroke="#3a0806" stroke-width=".4"/></g><g transform="translate(27.5 8)"><path d="M-1.7 1.6V-.6L-2.2-1.8H2.2L1.7-.6V1.6Z" fill="#e8483f" stroke="#3a0806" stroke-width=".45"/><circle cy="-2.4" r=".9" fill="#e8483f" stroke="#3a0806" stroke-width=".4"/></g><g transform="translate(48 9.5)"><path d="M-1.7 1.6V-.6L-2.2-1.8H2.2L1.7-.6V1.6Z" fill="#e8483f" stroke="#3a0806" stroke-width=".45"/><circle cy="-2.4" r=".9" fill="#e8483f" stroke="#3a0806" stroke-width=".4"/></g><g transform="translate(65.5 8.799999999999997)"><path d="M-1.7 1.6V-.6L-2.2-1.8H2.2L1.7-.6V1.6Z" fill="#e8483f" stroke="#3a0806" stroke-width=".45"/><circle cy="-2.4" r=".9" fill="#e8483f" stroke="#3a0806" stroke-width=".4"/></g><g transform="translate(84.5 19)"><path d="M-1.7 1.6V-.6L-2.2-1.8H2.2L1.7-.6V1.6Z" fill="#e8483f" stroke="#3a0806" stroke-width=".45"/><circle cy="-2.4" r=".9" fill="#e8483f" stroke="#3a0806" stroke-width=".4"/></g><g transform="translate(81.5 15.5)"><path d="M-1.7 1.6V-.6L-2.2-1.8H2.2L1.7-.6V1.6Z" fill="#e8483f" stroke="#3a0806" stroke-width=".45"/><circle cy="-2.4" r=".9" fill="#e8483f" stroke="#3a0806" stroke-width=".4"/></g></g>
    <circle cx="9.5" cy="90.5" r="3.4" fill="#2b9fe8" stroke="#cfe8ff" stroke-width=".7"/><circle cx="90.5" cy="9.5" r="3.4" fill="#e8483f" stroke="#ffd6d6" stroke-width=".7"/></svg>`;
  const SPOT = { B: [[10, 24], [28, 66], [44, 56], [78, 90], [72, 88]], R: [[24, 10], [72, 34], [56, 44], [90, 78], [88, 72]] };
  const MID = { B: [[30, 40], [38, 58], [44, 54], [56, 70], [52, 66]], R: [[44, 20], [62, 42], [56, 46], [70, 56], [66, 52]] };
  // Le match se joue étape par étape : le serveur envoie les événements jusqu'à la prochaine décision.
  function gameData() { return M.phase === "game" ? { ...M.game, len: null } : { events: M.result.sim.events, blue: M.result.sim.blue, red: M.result.sim.red, pending: null, len: M.result.sim.len }; }

  // ---------- tableau des scores (Mathieu, 14/12 : comme l'overlay de LoL, touche Tab) ----------
  // K/D/A tirés des événements de la partie ; les petits kills non montrés sont répartis au hasard (même tirage pour tout le monde).
  const ICO = {
    tower: '<svg viewBox="0 0 24 24"><path d="M7 21h10l-1.5-11h-7zM6 10h12V5h-2.5v2h-2V5h-3v2h-2V5H6z"/></svg>',
    dragon: '<svg viewBox="0 0 24 24"><path d="M4 18c3-1 5-4 6-8l-3-3 4 1 2-5 1 5 4-1-3 3c1 4 3 7 6 8-4 1-7-1-8.5-3C11 17 8 19 4 18z"/></svg>',
    baron: '<svg viewBox="0 0 24 24"><path d="M12 3c4 0 7 3 7 7 0 3-2 5-3 6l1 5h-3l-1-3h-2l-1 3H7l1-5c-1-1-3-3-3-6 0-4 3-7 7-7zm-3 6a1.3 1.3 0 1 0 0 2.6A1.3 1.3 0 0 0 9 9zm6 0a1.3 1.3 0 1 0 0 2.6A1.3 1.3 0 0 0 15 9z"/></svg>',
    herald: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="3" fill="#0006"/></svg>',
    gold: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8"/></svg>',
  };
  const OI = (k, x) => `<img class="oi" src="../img/obj/${k}-${x === "B" ? 100 : 200}.png" alt="">`;
  function newBoard(id, side) {
    let h = 2166136261; for (const ch of String(id)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
    const rnd = () => { h = Math.imul(h ^ (h >>> 15), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); h ^= h >>> 16; return (h >>> 0) / 4294967296; };
    const pl = () => [0, 1, 2, 3, 4].map(() => ({ k: 0, d: 0, a: 0, cs: 0.85 + rnd() * 0.3 }));
    return { side, rnd, t: 0, p: { B: pl(), R: pl() }, k: { B: 0, R: 0 }, o: { B: { tw: 0, dr: 0, hr: 0, br: 0 }, R: { tw: 0, dr: 0, hr: 0, br: 0 } } };
  }
  function tally(SB, e) {
    const s = e.side, o = s === "B" ? "R" : "B", ro = (x, id) => SB.side[x].indexOf(id);
    if (e.type === "kill") {
      const act = (e.actors || []).map(id => ro(s, id)).filter(r => r >= 0);
      for (const id of e.victims || []) { const v = ro(o, id); if (v >= 0) SB.p[o][v].d++; }
      const n = (e.victims || []).length;
      for (let i = 0; i < n; i++) { const kr = act.length ? act[i % act.length] : Math.floor(SB.rnd() * 5); SB.p[s][kr].k++; }
      for (const r of act.slice(1)) SB.p[s][r].a++;
      SB.k[s] += n;
    }
    if (e.type === "dragon") SB.o[s].dr++;
    if (e.type === "baron" && /^Baron/.test(e.text)) SB.o[s].br++;
    if (e.type === "herald" && /^Héraut/.test(e.text)) SB.o[s].hr++;
    if (e.type === "tower" && /\btour\b/i.test(e.text) && !/défend|rien|reculer/i.test(e.text)) SB.o[s].tw++;
    if (e.type === "nexus") SB.o[s].tw++;
    for (const x of ["B", "R"]) while (e.k && SB.k[x] < e.k[x]) { // kills non montrés
      const y = x === "B" ? "R" : "B", a = Math.floor(SB.rnd() * 5), b = Math.floor(SB.rnd() * 5);
      SB.p[x][a].k++; SB.p[y][b].d++; SB.k[x]++; if (SB.rnd() < 0.6) SB.p[x][(a + 1 + Math.floor(SB.rnd() * 4)) % 5].a++;
    }
  }
  const CSM = [7.2, 5.6, 8.1, 8.6, 1.1]; // farm par minute selon le poste
  function pStat(SB, x, r, t) {
    const q = SB.p[x][r], cs = Math.max(0, Math.round(CSM[r] * Math.max(0, t - 1.5) * q.cs * (1 + 0.04 * (q.k - q.d))));
    return { ...q, cs, gold: Math.round(500 + 115 * t + 21 * cs + 300 * q.k + 150 * q.a) };
  }
  const kfmt = g => (g / 1000).toFixed(1).replace(".", ",") + "k";
  function drawHud(SB) {
    const el = $("#ohud"); if (!el) return;
    const team = x => { const o = SB.o[x], g = [0, 1, 2, 3, 4].reduce((a, r) => a + pStat(SB, x, r, SB.t).gold, 0);
      return `<div class="oh ${x === "B" ? "b" : "r"}"><span>${OI("tower", x)}${o.tw}</span><span>${OI("dragon", x)}${o.dr}</span><span>${OI("herald", x)}${o.hr}</span><span>${OI("baron", x)}${o.br}</span><span class="g">${ICO.gold}${kfmt(g)}</span></div>`; };
    el.innerHTML = team("B") + team("R");
  }
  function drawBoard(SB, t) {
    const el = $("#sboard"); if (!el) return;
    const meB = M.blue, nm = { B: meB ? "Toi" : esc(M.opp.name), R: meB ? esc(M.opp.name) : "Toi" };
    const col = x => { const rows = [0, 1, 2, 3, 4].map(r => { const id = SB.side[x][r], c = C(id), st = pStat(SB, x, r, t);
        return `<div class="sr"><img src="${champIcon(c.champ)}" alt=""><div class="sn"><b>${esc(c.name)}</b><small>${esc(c.champ)}</small></div><div class="kda">${st.k} / ${st.d} / ${st.a}</div><div class="cs">${st.cs}</div><div class="gd">${kfmt(st.gold)}</div></div>`; }).join("");
      const g = [0, 1, 2, 3, 4].reduce((a, r) => a + pStat(SB, x, r, t).gold, 0), o = SB.o[x];
      return `<div class="st ${x === "B" ? "b" : "r"}"><div class="sh"><b>${nm[x]}</b><span>${SB.k[x]} kills</span><span>${OI("tower", x)}${o.tw}</span><span>${OI("dragon", x)}${o.dr}</span><span>${OI("herald", x)}${o.hr}</span><span>${OI("baron", x)}${o.br}</span><span class="g">${ICO.gold}${kfmt(g)}</span></div><div class="shd"><span></span><span></span><span>K / D / A</span><span>CS</span><span>Or</span></div>${rows}</div>`; };
    el.innerHTML = `<div class="sbx"><div class="stime">${String(Math.floor(t)).padStart(2, "0")}:${String(Math.floor((t % 1) * 60)).padStart(2, "0")}</div>${col("B")}${col("R")}</div>`;
  }
  let TAB_T = null;
  function toggleBoard(SB, getT, force) {
    let el = $("#sboard"); if (!el) { el = document.createElement("div"); el.id = "sboard"; $("#cbt").appendChild(el); el.onclick = () => toggleBoard(SB, getT, false); }
    const on = force === undefined ? !el.classList.contains("on") : force;
    el.classList.toggle("on", on); TAB_T = on ? getT : null; if (on) drawBoard(SB, getT());
  }
  // touche Tab (ordinateur) : maintenue = tableau affiché, comme dans LoL
  document.addEventListener("keydown", e => { if (e.key !== "Tab" || !M || !M._sb || !$("#cbt") || !$("#cbt").classList.contains("on")) return; e.preventDefault(); if (!e.repeat) toggleBoard(M._sb, () => M._sb.t, true); });
  document.addEventListener("keyup", e => { if (e.key === "Tab" && $("#sboard")) $("#sboard").classList.remove("on"); });
  // Mathieu (14/12) : une bulle après chaque décision (bonne, neutre ou mauvaise, selon le meilleur choix possible à ce moment)
  function qBubble(h) {
    const map = $("#map"); if (!map || !h || !h.q) return;
    const L = { good: "Bonne décision", ok: "Décision neutre", bad: "Mauvaise décision" };
    const b = document.createElement("div"); b.className = "qbub " + h.q; b.textContent = L[h.q]; map.appendChild(b);
    setTimeout(() => b.remove(), 2200);
  }
  function playSim(box) {
    const data = gameData();
    const hist = M.phase === "game" ? (M.game.hist || []) : ((M.result && M.result.decisions) || []);
    if (G && G.id === M.id && document.getElementById("map")) { if (hist.length > (G.hn || 0)) { G.hn = hist.length; qBubble(hist[hist.length - 1]); } G.data = data; G.paused = false; G.waiting = false; $("#dec").innerHTML = ""; $("#dec").classList.remove("on"); if (G.auto) G.toEnd(); return; }
    if (G) G.stop = true;
    const side = { B: data.blue, R: data.red };
    const meB = M.blue, nameB = meB ? "Toi" : esc(M.opp.name), nameR = meB ? esc(M.opp.name) : "Toi";
    const runR = M.result && M.result.run;
    const series = runR ? `<div class="series">${[0, 1, 2, 3, 4, 5].map(i => { const c = (runR.results || "")[i]; return `<div class="sb${c ? (c === "W" ? " w" : " l") : ""}${i === (runR.results || "").length - 1 ? " cur" : ""}"><small>M${i + 1}</small><b>${c ? (c === "W" ? "V" : "D") : "·"}</b></div>`; }).join("")}</div>` : "";
    box.innerHTML = `<div class="simtop"><div class="tb"><b>${nameB}</b><small>BLUE</small></div><div class="tc"><b id="simK">0 - 0</b><small id="simT">00:00</small></div><div class="tr"><b>${nameR}</b><small>RED</small></div></div>
      <div class="ohud" id="ohud"></div>
      ${M.oppPlan ? `<div class="oplan">Ton plan : <b>${planTxt(M.plan || PLAN_DEF)}</b> · ${esc(M.opp.name)} : <b>${planTxt(M.oppPlan)}</b></div>` : ""}${series}<div class="map" id="map">${MAP_SVG}${["B", "R"].map(s => side[s].map((id, ro) => `<div class="tok ${s === "B" ? "b" : "r"}" id="tk${s}${ro}"><img src="${champIcon(C(id).champ)}" alt=""><span>${esc(C(id).name)}</span></div>`).join("")).join("")}<div class="fx" id="fx"></div><div class="dec" id="dec"></div></div>
      <div class="feed" id="feed"></div><div class="cact" style="justify-content:center"><button class="btn alt" id="simTab">Tableau</button><button class="btn alt" id="simSkip">Passer</button><button class="btn alt" id="simEnd">Fin du combat</button></div>`;
    const P = G = { id: M.id, data, t: 0, idx: 0, paused: false, waiting: false, stop: false, hn: hist.length };
    const place = (s, ro, p, dead) => { const el = $("#tk" + s + ro); if (!el) return; el.style.left = p[0] + "%"; el.style.top = p[1] + "%"; el.classList.toggle("dead", !!dead); };
    const deadUntil = { B: [0, 0, 0, 0, 0], R: [0, 0, 0, 0, 0] }, busyUntil = { B: [0, 0, 0, 0, 0], R: [0, 0, 0, 0, 0] };
    const home = (s, ro, t) => { const a = (t < 14 ? SPOT : MID)[s][ro]; return [a[0] + Math.sin(t * 1.7 + ro) * 2.5, a[1] + Math.cos(t * 1.3 + ro * 2) * 2.5]; };
    for (const s of ["B", "R"]) for (let ro = 0; ro < 5; ro++) place(s, ro, s === "B" ? [10, 90] : [90, 10]);
    const SPEED = 1000; // 1 minute de jeu = 1 s
    let last = null, lastTick = -1;
    const feed = $("#feed");
    const roleOf = (s, id) => side[s].indexOf(id);
    const SB = M._sb = newBoard(M.id, side); drawHud(SB);
    function fire(e, quiet) {
      const sKey = e.side, o = sKey === "B" ? "R" : "B";
      tally(SB, e); drawHud(SB); if ($("#sboard.on")) drawBoard(SB, P.t);
      for (const id of e.actors || []) { const ro = roleOf(sKey, id); if (ro < 0 || deadUntil[sKey][ro] > e.t) continue; busyUntil[sKey][ro] = e.t + 1.6; place(sKey, ro, [e.x + (Math.random() - .5) * 6, e.y + (Math.random() - .5) * 6]); }
      for (const id of e.victims || []) { const ro = roleOf(o, id); if (ro < 0) continue; place(o, ro, [e.x + (Math.random() - .5) * 5, e.y + (Math.random() - .5) * 5], true); deadUntil[o][ro] = e.t + 2.4; }
      if (!quiet) { const fx = document.createElement("i"); fx.className = "boom " + e.type + (sKey === "B" ? " b" : " r"); fx.style.left = e.x + "%"; fx.style.top = e.y + "%"; $("#fx").appendChild(fx); setTimeout(() => fx.remove(), 1400); }
      $("#simK").textContent = `${e.k.B} - ${e.k.R}`;
      feed.insertAdjacentHTML("afterbegin", `<div class="fe ${sKey === "B" ? "b" : "r"} ${e.type}"><span>${String(Math.floor(e.t)).padStart(2, "0")}'</span><i class="dot"></i>${rich(e.text)}</div>`);
      while (feed.children.length > 4) feed.lastChild.remove();
    }
    function decision(d) {
      P.paused = true;
      const el = $("#dec"); let left = 20, done = false;
      el.innerHTML = `<div class="dbox"><small>${esc(d.title)} · ${String(Math.floor(d.t)).padStart(2, "0")}'</small><p>${rich(d.text)}</p>
        <div class="dopts">${d.options.map(o => `<button type="button" class="dopt" data-o="${o.id}"><b>${esc(o.label)}</b></button>`).join("")}</div><div class="dtime"><i id="decBar"></i></div></div>`;
      el.classList.add("on");
      const pick = id => { if (done) return; done = true; clearInterval(tm); P.waiting = true; el.querySelectorAll(".dopt").forEach(b => { b.disabled = true; b.classList.toggle("sel", b.dataset.o === id); }); act({ kind: "decide", option: id }); };
      el.querySelectorAll(".dopt").forEach(b => b.onclick = () => pick(b.dataset.o));
      const tm = setInterval(() => { left -= 0.25; const bar = $("#decBar"); if (bar) bar.style.width = (left / 20 * 100) + "%"; if (left <= 0) pick(d.options[d.def].id); if (P.stop) clearInterval(tm); }, 250);
    }
    function frame(ts) {
      if (P.stop) return;
      if (last === null) last = ts;
      const dt = (ts - last) / SPEED; last = ts;
      const D = P.data, pend = D.pending;
      if (!P.paused) {
        P.t += dt;
        if (pend && P.t >= pend.t) P.t = pend.t;
        while (P.idx < D.events.length && D.events[P.idx].t <= P.t) fire(D.events[P.idx++]);
        if (pend && P.t >= pend.t && P.idx >= D.events.length) decision(pend);
      }
      const t = P.t;
      $("#simT").textContent = `${String(Math.floor(t)).padStart(2, "0")}:${String(Math.floor((t % 1) * 60)).padStart(2, "0")}`; SB.t = t;
      if (lastTick % 4 === 0 && $("#sboard.on")) drawBoard(SB, t);
      if (Math.floor(t * 2) !== lastTick) { lastTick = Math.floor(t * 2);
        for (const s of ["B", "R"]) for (let ro = 0; ro < 5; ro++) {
          if (deadUntil[s][ro] > t) { if (deadUntil[s][ro] - t < 1.6) place(s, ro, s === "B" ? [10, 90] : [90, 10], true); continue; }
          if (busyUntil[s][ro] > t) continue;
          place(s, ro, home(s, ro, t));
        } }
      if (D.len != null && !pend && P.idx >= D.events.length && t > D.len + 1.8) return end();
      requestAnimationFrame(frame);
    }
    function end() { P.stop = true; M._simDone = true; G = null; SB.t = Math.max(P.t, SB.t); drawResult(box); }
    $("#simTab").onclick = () => toggleBoard(SB, () => P.t);
    // Fin du combat : on saute toute l'animation ; aux décisions restantes, l'option par défaut (la plus sûre) est prise
    P.toEnd = () => { if (P.stop || P.waiting) return; P.auto = true; const D = P.data;
      if (D.pending && $("#dec.on")) { const b = $(`#dec .dopt[data-o="${D.pending.options[D.pending.def].id}"]`); if (b && !b.disabled) return b.click(); }
      while (P.idx < D.events.length) fire(D.events[P.idx++], true);
      if (D.pending) { P.t = D.pending.t; P.paused = true; P.waiting = true; act({ kind: "decide", option: D.pending.options[D.pending.def].id }); }
      else if (D.len != null) { P.t = D.len; end(); } };
    $("#simEnd").onclick = () => { const b = $("#simEnd"); if (b) b.disabled = true; P.toEnd(); };
    $("#simSkip").onclick = () => { // avance jusqu'à la prochaine décision, ou jusqu'à la fin
      const D = P.data; if (P.paused) return;
      const until = D.pending ? D.pending.t : Infinity;
      while (P.idx < D.events.length && D.events[P.idx].t <= until) fire(D.events[P.idx++], true);
      if (D.pending) P.t = D.pending.t; else if (D.len != null) end();
    };
    setTimeout(() => requestAnimationFrame(frame), 400);
  }
  function drawResult(box) {
    if (M.result.sim && !M._simDone) return playSim(box);
    const r = M.result, s = r.summary, run = r.run;
    const bl = M.blue ? M.myRoles : M.oppRoles, rd = M.blue ? M.oppRoles : M.myRoles;
    box.innerHTML = `<div class="cres"><div class="big ${r.win ? "w" : "l"}">${r.win ? "VICTOIRE" : "DÉFAITE"}</div>
      ${(r.decisions || []).length ? `<div class="sect" style="max-width:460px;margin:14px auto 0">Tes décisions</div><ul class="decl">${r.decisions.map(x => `<li class="${x.ok === true ? "pl" : x.ok === false ? "mn" : "nt"}"><small>${esc(x.title)}</small> ${esc(x.choice)}${x.ok === true ? " : réussi" : x.ok === false ? " : raté" : ""}${x.q ? ` <em class="qt ${x.q}">${{ good: "bonne", ok: "neutre", bad: "mauvaise" }[x.q]}</em>` : ""}</li>`).join("")}</ul>` : ""}
      ${r.reward ? `<p style="font-size:18px;font-weight:800;color:#fbb03b">+${r.reward} déchets</p>` : ""}
      ${run ? `<div class="series" style="margin:10px auto">${[0, 1, 2, 3, 4, 5].map(i => { const c = (run.results || "")[i]; return `<div class="sb${c ? (c === "W" ? " w" : " l") : ""}"><small>M${i + 1}</small><b>${c ? (c === "W" ? "V" : "D") : "·"}</b></div>`; }).join("")}</div>` : ""}
      ${run ? `<p class="cbar" style="justify-content:center">Challenge : ${run.wins} victoire${run.wins > 1 ? "s" : ""} · ${run.losses} défaite${run.losses > 1 ? "s" : ""}${run.done ? " · run terminé !" : ` · match ${run.stage + 1}/6 ensuite`}</p>` : ""}
      <div class="dtop" style="margin-top:10px"><div class="tb"><b>${M.blue ? "Toi" : esc(M.opp.name)}</b><small>BLUE SIDE</small></div><div class="tc"></div><div class="tr"><b>${M.blue ? esc(M.opp.name) : "Toi"}</b><small>RED SIDE</small></div></div>
      <div class="dboard" style="text-align:left">${finalCol(bl, false)}${finalCol(rd, true)}</div>
      <div class="cact" style="justify-content:center;margin-top:14px">${M._sb ? `<button class="btn alt" id="rTab">Tableau des scores</button>` : ""}${run && !run.done ? `<button class="btn" id="rNext">Match suivant</button>` : ""}<button class="btn alt" id="rBack">Retour</button></div></div>`;
    if (r.reward && !M._paid) { M._paid = true; S.shards += r.reward; try { $("#shardCount").textContent = S.shards; } catch (e) { } }
    $("#rBack").onclick = () => { $("#cbt").classList.remove("on"); if ($("#sboard")) $("#sboard").classList.remove("on"); loadHome(); };
    if ($("#rTab")) $("#rTab").onclick = () => toggleBoard(M._sb, () => M._sb.t);
    if ($("#rNext")) $("#rNext").onclick = () => start({ mode: "challenge" });
  }


  // ---------- en ligne : rafraîchissement automatique ----------
  const OPENED = new Set(), SEEN_INV = new Set();
  const myMove = () => !M || (M.phase === "side" && M.sideMine) || (M.phase === "draft" && M.turn && M.turn.mine) || (M.phase === "roles" && !M.rolesDone) || M.phase === "game" || M.phase === "done";
  setInterval(async () => { // pendant un combat en ligne, on suit les coups de l'adversaire
    const open = $("#cbt") && $("#cbt").classList.contains("on");
    if (!open || !M || !M.pvp || M.phase === "done" || busy || REV || myMove() && !DICE_WAIT) return;
    try {
      const n = await call({ action: "view", id: M.id }, true);
      const changed = n.phase !== M.phase || n.step !== M.step || n.log.length !== M.log.length || n.rolesDone !== M.rolesDone;
      if (!changed || busy) return;
      const wasDice = DICE_WAIT; M = n;
      if (wasDice) { if (M.phase !== "side") sideReady(); return; }
      if (!(M.phase !== "done" && (!M.diceSeen || M.phase === "side"))) drawMatch();
    } catch (e) { }
  }, 2000);
  let pollN = 0;
  setInterval(async () => { // défis reçus, et ouverture du combat quand un ami accepte
    if (document.hidden || typeof ME === "undefined" || !ME || !document.getElementById("v-combat")) return;
    const onPage = document.getElementById("v-combat").classList.contains("on") && page === "online";
    if (!onPage && (pollN++ % 4)) return; // toutes les 3 s sur la page En ligne, toutes les 12 s ailleurs
    const open = $("#cbt") && $("#cbt").classList.contains("on");
    try {
      const r = await call({ action: "pvp_poll" }, true);
      for (const x of r.online.incoming) if (!SEEN_INV.has(x.id)) { SEEN_INV.add(x.id); if (!onPage) toast(`${x.pseudo} te défie en ligne`); }
      if (HOME) { HOME.online = r.online; HOME.current = r.current; if (onPage && !open) drawHome(); }
      if (r.current && r.current.mode === "pvp" && !open && !OPENED.has(r.current.id)) { OPENED.add(r.current.id); SHOWN = { id: r.current.id, n: 0 }; if (window.switchTab) switchTab("combat"); openMatch(r.current.id); }
    } catch (e) { }
  }, 3000);

  // ---------- onglet ----------
  window.combatInit = function () {
    const allowed = true; // ouvert à tous depuis le lancement (14/12)
    let b = document.querySelector('nav.tabs button[data-v="combat"]');
    if (!allowed) { if (b) b.style.display = "none"; return; }
    if (!document.getElementById("v-combat")) {
      document.querySelector("main.wrap").insertAdjacentHTML("beforeend", `<section class="view" id="v-combat"></section>`);
      document.body.insertAdjacentHTML("beforeend", `<div id="cbt"><div class="in"></div></div>`);
    }
    if (!b) {
      document.querySelector("nav.tabs").insertAdjacentHTML("beforeend", `<button data-v="combat"><span class="ic"><svg viewBox="0 0 24 24"><path d="M14.5 17.5 3 6V3h3l11.5 11.5"/><path d="M13 19l6-6M16 16l4 4M19 21l2-2"/><path d="M9.5 17.5 21 6V3h-3L6.5 14.5"/><path d="M11 19l-6-6M8 16l-4 4M5 21l-2-2"/></svg></span></button>`);
      b = document.querySelector('nav.tabs button[data-v="combat"]');
      b.onclick = () => { switchTab("combat"); loadHome(); };
    }
    b.style.display = "";
  };
})();
