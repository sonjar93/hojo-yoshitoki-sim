// 尼将軍・北条政子の政治的地位（仕様書 v1.1 6章）
// 「尼将軍」は後世の通称であり、正式な官職・幕府の役職として登録しない。
// 頼朝の正室・頼家と実朝の母としての権威、北条一門との血縁、御家人への人脈、危機の際の象徴的な力を数値化する。
// 政子は固定の味方でも敵でもない。北条家・将軍家・御家人の安定を優先し、義時の権力集中や将軍家の軽視を危ぶむ。

import { toIndex } from './calendar.js';
import { nextRandom } from './rng.js';
import { displayName } from './persons.js';
import { addMemory, getRelation, modifyRelation, stanceOf, willingness } from './relations.js';
import { appointer, isRestrained, kamakuraDono } from './politics.js';
import { adjustCourt } from './court.js';
import { workloadOf } from './appointments.js';

export const MASAKO = 'person_hojo_masako';
export const MASAKO_ACTIONS = {
  rally: { label: '御家人への呼びかけ', need: 35, desc: '御家人の鎌倉殿・幕府への忠誠と結束を高める。危機が深いほど効く。' },
  mediate: { label: '政争への介入（赦免・和解の仲介）', need: 40, desc: '幽閉された者の赦免や、対立する者との和解を仲介する。失敗すると中立の者が反発する。' },
  court: { label: '朝廷への交渉', need: 50, desc: '院・朝廷に将軍家と幕府の立場を伝え、関係を和らげる。' },
  successor: { label: '将軍候補の支持', need: 40, desc: '幼い鎌倉殿や後継の擁立を後見し、幕府の継続を保つ。鎌倉殿が幼少・不在のときのみ。' },
};

/** 政子の権威（0〜100）と、その源泉 */
export function masakoAuthority(w, date = w.calendar) {
  const p = w.persons[MASAKO];
  if (!p || p.status !== 'alive' || isRestrained(p)) return { value: 0, sources: ['政子は政に関われない'] };
  const sources = [];
  let v = 0;
  const yoritomo = w.persons.person_minamoto_yoritomo;
  if ((w.marriages ?? []).some((m) => (m.husbandId === yoritomo?.id && m.wifeId === MASAKO))) {
    v += 25;
    sources.push('頼朝の正室');
  }
  const kd = kamakuraDono(w);
  const sons = Object.values(w.persons).filter((x) => x.motherId === MASAKO && x.houseId === 'house_minamoto_kawachi');
  if (kd && w.persons[kd]?.motherId === MASAKO) {
    v += 20;
    sources.push('いまの鎌倉殿の母');
  } else if (sons.length) {
    v += 10;
    sources.push('将軍家の母');
  }
  // 御家人の人脈
  const gokenin = Object.values(w.persons).filter((x) => x.status === 'alive' && x.adult && !x.fictional && x.id !== MASAKO && stanceOf(w, x.id) === 'genji');
  if (gokenin.length) {
    const avg = gokenin.reduce((s, x) => s + willingness(w, x.id, MASAKO), 0) / gokenin.length;
    v += avg * 0.35;
    sources.push(`御家人の人望（平均 ${Math.round(avg)}）`);
  }
  // 危機：鎌倉殿が幼少・不在のとき、政子は御家人をまとめる象徴になる
  if (!kd || !w.persons[kd]?.adult) {
    v += 15;
    sources.push('鎌倉殿が幼少・不在（後見）');
  }
  if (w.eventState?.flags?.sanetomo_dead) {
    v += 8;
    sources.push('源氏将軍の断絶');
  }
  if (w.eventState?.flags?.jokyu_decree && !w.eventState?.flags?.jokyu_bakufu_win) {
    v += 10;
    sources.push('朝廷との危機');
  }
  return { value: Math.max(0, Math.min(100, Math.round(v))), sources };
}

/** 政子から見た義時（協力するかどうか）。権力集中と粛清は不信を招く */
export function masakoView(w) {
  const pid = w.player.personId;
  let v = willingness(w, MASAKO, pid);
  const notes = [];
  const load = workloadOf(w, pid);
  if (load.concentration) {
    v -= 12;
    notes.push('幕府の中枢を義時が一手に握っていることを危ぶんでいる');
  }
  const now = toIndex(w.calendar);
  const purges = (w.purges ?? []).filter((x) => x.by === pid && now - toIndex(x.date) < 36).length;
  if (purges) {
    v -= purges * 6;
    notes.push(`義時による直近の処分 ${purges}件`);
  }
  if (getRelation(w, MASAKO, pid).trust >= 60) notes.push('義時を信頼している');
  return { value: Math.round(v), notes };
}

/** 政子に働きかける（義時の行動）。戻り値：通知の配列 */
export function askMasako(w, kind, date, opts = {}) {
  const pid = w.player.personId;
  const a = masakoAuthority(w, date);
  const view = masakoView(w);
  const def = MASAKO_ACTIONS[kind];
  const out = (text, ids = [MASAKO]) => [{ text, ids }];
  if (view.value < 45) {
    addMemory(w, pid, MASAKO, 'refused', `${def.label}を断られた`, date, {});
    return out(`政子は義時の頼みを聞き入れなかった（${view.notes[0] ?? '義時への信頼が足りない'}）。`);
  }
  w.player.masakoAskedAt = toIndex(date);
  const k = a.value / 100;
  if (kind === 'rally') {
    const kd = kamakuraDono(w) ?? appointer(w);
    const crisis = !kamakuraDono(w) || !w.persons[kamakuraDono(w)]?.adult || w.eventState?.flags?.jokyu_decree ? 1.5 : 1;
    let n = 0;
    for (const x of Object.values(w.persons)) {
      if (x.status !== 'alive' || !x.adult || x.fictional || x.id === MASAKO || stanceOf(w, x.id) !== 'genji') continue;
      if (kd && x.id !== kd) modifyRelation(w, x.id, kd, { trust: Math.round(6 * k * crisis), obligation: Math.round(4 * k * crisis) }, date);
      modifyRelation(w, x.id, MASAKO, { trust: 2 }, date);
      n++;
    }
    addMemory(w, MASAKO, pid, 'favor', '御家人をまとめる働きを支えた', date, { trust: 3 });
    return out(`政子は御家人たちに呼びかけ、鎌倉殿のもとにまとまるよう説いた（${n}人に届いた・権威 ${a.value}）。`);
  }
  if (kind === 'mediate') {
    const t = w.persons[opts.targetId];
    if (!t || t.status !== 'alive') return out('仲介する相手が定まらなかった。');
    if (isRestrained(t)) {
      if (nextRandom(w.random) < 0.25 + k * 0.6) {
        delete t.confined;
        if (t.exiled) {
          delete t.exiled;
          t.location = t.residence ?? t.location;
        }
        addMemory(w, t.id, MASAKO, 'favor', '赦免を取りなしてくれた', date, { obligation: 25, affection: 10 });
        addMemory(w, t.id, pid, 'favor', '政子を通じて赦免を願ってくれた', date, { obligation: 15 });
        return out(`政子の取りなしで、${displayName(t)}は赦された。`, [MASAKO, t.id]);
      }
    } else if (nextRandom(w.random) < 0.35 + k * 0.5) {
      modifyRelation(w, t.id, pid, { grudge: -Math.round(15 + 20 * k), trust: 5 }, date);
      modifyRelation(w, pid, t.id, { grudge: -10 }, date);
      return out(`政子の仲介で、${displayName(t)}と義時の間のわだかまりが和らいだ。`, [MASAKO, t.id]);
    }
    // 失敗：中立の者が政子の肩入れに反発する
    for (const x of Object.values(w.persons)) if (x.status === 'alive' && x.adult && !x.fictional && nextRandom(w.random) < 0.05) addMemory(w, x.id, MASAKO, 'wariness', '政子が政争に肩入れした', date, { wariness: 4 });
    return out(`政子は${displayName(t)}との仲介を試みたが、実を結ばず、周囲には肩入れと受け取られた。`, [MASAKO, t.id]);
  }
  if (kind === 'court') {
    adjustCourt(w, { cloistered: Math.round(4 + 10 * k), antiBakufu: -Math.round(2 + 6 * k) });
    return out(`政子は院・朝廷に使いを送り、将軍家と幕府の立場を伝えた（院との関係が和らいだ）。`);
  }
  if (kind === 'successor') {
    w.eventState.flags.masako_guardian = { year: date.year, month: date.month };
    adjustCourt(w, { regent: 3 });
    for (const x of Object.values(w.persons)) if (x.status === 'alive' && x.adult && !x.fictional && stanceOf(w, x.id) === 'genji' && nextRandom(w.random) < 0.4) modifyRelation(w, x.id, MASAKO, { trust: 3 }, date);
    return out('政子は幼い鎌倉殿の後見を明らかにし、幕府は続いていくことを御家人に示した。');
  }
  return out('政子への働きかけは定まらなかった。');
}

export function masakoBlocker(w, kind, opts = {}) {
  const p = w.persons[MASAKO];
  if (!p || p.status !== 'alive') return '政子はもういません。';
  if (isRestrained(p)) return '政子は政に関われない状態です。';
  if (!MASAKO_ACTIONS[kind]) return '政子に頼むことを選んでください。';
  const a = masakoAuthority(w);
  if (a.value < MASAKO_ACTIONS[kind].need) return `政子の権威が足りません（${a.value}／必要 ${MASAKO_ACTIONS[kind].need}）。`;
  if (w.player.masakoAskedAt != null && toIndex(w.calendar) - w.player.masakoAskedAt < 6) return '政子に頼んでから半年は間を置く必要があります。';
  if (kind === 'mediate' && !w.persons[opts.targetId]) return '仲介してもらう相手を選んでください。';
  if (kind === 'successor' && kamakuraDono(w) && w.persons[kamakuraDono(w)]?.adult) return '鎌倉殿が幼少・不在のときのみです。';
  return null;
}

/**
 * 政子AI（月次）：危機に自ら動き（承久の乱の檄など）、義時の権力集中を独立に評価する
 */
export function stepMasako(w, date, notify) {
  const p = w.persons[MASAKO];
  if (!p || p.status !== 'alive' || isRestrained(p)) return;
  const f = (w.eventState ??= { fired: {} }).flags ??= {};
  const a = masakoAuthority(w, date);
  // 危機時の演説・檄：院宣が下れば、政子は自ら御家人に呼びかける（史実では1221年5月）
  if (f.jokyu_decree && !f.masako_speech && a.value >= 40) {
    f.masako_speech = { year: date.year, month: date.month, strength: a.value };
    for (const x of Object.values(w.persons)) if (x.status === 'alive' && x.adult && !x.fictional && stanceOf(w, x.id) === 'genji' && x.id !== MASAKO) modifyRelation(w, x.id, MASAKO, { trust: 4, obligation: 4 }, date);
    notify(`政子は御家人たちを集め、頼朝以来の恩を説いて結束を呼びかけました（政子の檄・権威 ${a.value}）。御家人の動揺は鎮まりつつあります。`, [MASAKO]);
  }
  // 義時の権力集中を危ぶむ（年に一度ほど）
  const view = masakoView(w);
  if (workloadOf(w, w.player.personId).concentration && view.value < 50 && nextRandom(w.random) < 0.08) {
    addMemory(w, MASAKO, w.player.personId, 'wariness', '幕府の権を一手に集めつつある', date, { wariness: 4 });
    notify('政子は、義時が幕府の権を一手に集めつつあることを危ぶんでいるようです。', [MASAKO]);
  }
}
