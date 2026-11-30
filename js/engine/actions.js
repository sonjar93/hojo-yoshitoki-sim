// プレイヤー行動。予約は { actionId, targetId?, intermediaryId?, gift? } の形で保存し、月次処理の手順6で実行する。
// Phase 1：自己研鑽 / Phase 2：面会・贈答・被官の召し抱え・縁談

import { nextRandom, randomInt } from './rng.js';
import { ageAt, displayName, fullDisplayName } from './persons.js';
import { ABILITY_LABELS } from './constants.js';
import {
  addMemory,
  getRelation,
  isHostileStance,
  recentMemoryCount,
  stanceOf,
  vassalsOf,
  willingness,
  setRelation,
} from './relations.js';
import {
  activeFactions,
  factionLedBy,
  factionName,
  factionsOf,
  createFaction,
  leaderAccepts,
  potentialFollowers,
} from './factions.js';
import { compareMonth, toIndex } from './calendar.js';
import {
  COMMANDS,
  appointer,
  executeCommand,
  influence,
  isRestrained,
  judgeCommand,
  meritCount,
  kamakuraDono,
} from './politics.js';
import { formAlliance, allianceBetween } from './factions.js';
import { bakufuPool, contestableEstates, grantJitou, inspectableEstates, resolveLawsuit } from './economy.js';
import { mobilize, personalTroops, houseTroops, playerStance } from './military.js';
import { askMasako, masakoBlocker, MASAKO_ACTIONS } from './masako.js';
import { contractUkesho, donateKishin, manorBlocker, partitionChubun, settleWayo, withholdTribute } from './manors.js';
import { candidatesForPlayer, opposeAppointment, pendingAppointments, recommendersFor, requestRecommendation, requestTargets } from './recommend.js';
import { COURT_TARGETS, courtEnvoy, courtGift, courtPressure, requestTitle, requestableTitles, titleDef } from './court.js';
import { learnFromMeeting, runSpyMission, gatherRumors, detectMeetings, spreadFalseRumor, pickRetainer, retainersWithRole, ROLE_LABELS } from './intel.js';

/** 個人の被官の上限：基本3人、影響力の段階と屋敷で増える */
export function retainerCap(w) {
  return MAX_PERSONAL_RETAINERS + Math.max(0, influence(w).level - 2) + (w.player.residence ? 2 : 0);
}
import {
  applyMarriageEffects,
  familyHeadFor,
  evaluateProposal,
  findCandidates,
  formMarriage,
  proposalBlocker,
  guardianOf,
} from './marriage.js';

export const BANDO = new Set(['伊豆国', '相模国', '武蔵国', '下総国', '上総国', '安房国', '常陸国', '下野国', '上野国']);
export const MAX_PERSONAL_RETAINERS = 3;
export const GIFT_COST = 10;
export const RECRUIT_COST = 15;
export const RETAINER_UPKEEP = 2;

const EXP_PER_POINT = 100;

export const MANOR_KINDS = { ukesho: '地頭請を結ぶ', oryo: '年貢を押さえる（押領）', wayo: '本所と和与する', chubun: '下地中分を申し出る', kishin: '本所に寄進する' };

export const ACTIONS = {
  train_martial: {
    id: 'train_martial', category: 'self', name: '武芸鍛錬',
    description: '弓馬の稽古に励む。軍事・統率が伸びやすい。',
    gains: { military: 40, leadership: 20 },
  },
  study: {
    id: 'study', category: 'self', name: '学問',
    description: '書を読み、故実を学ぶ。教養・知略・行政が伸びやすい。',
    gains: { culture: 35, intellect: 25, administration: 15 },
  },
  household_duty: {
    id: 'household_duty', category: 'self', name: '家中の務め',
    description: '北条家の家政や使いを手伝う。政治・交渉・行政が伸び、家長の信頼を得やすい。',
    gains: { politics: 25, negotiation: 25, administration: 20 },
  },
  rest: {
    id: 'rest', category: 'self', name: '休養',
    description: '身体を休める。健康が回復する。',
    gains: {}, healthRecover: 4,
  },
  visit: {
    id: 'visit', category: 'social', name: '面会', target: 'person',
    description: '坂東にいる人物を訪ねて語らう。好意・信頼が少し上がる。断られることもある。',
  },
  gift: {
    id: 'gift', category: 'social', name: '贈答', target: 'person', cost: GIFT_COST,
    description: `品を贈る（${GIFT_COST}貫）。恩義と好意が上がる。続けて贈ると効果が薄れる。`,
  },
  recruit: {
    id: 'recruit', category: 'house', name: '被官を召し抱える', cost: RECRUIT_COST,
    description: `義時個人に仕える郎党を一人召し抱える（${RECRUIT_COST}貫・毎月${RETAINER_UPKEEP}貫の扶持）。`,
  },
  seek_marriage: {
    id: 'seek_marriage', category: 'marriage', name: '縁談を探す',
    description: '婚姻の候補を調べる。',
  },
  propose: {
    id: 'propose', category: 'marriage', name: '縁談を打診', target: 'candidate',
    description: '仲介者を立て、贈答を添えて縁談を申し入れる。',
  },
  join_faction: {
    id: 'join_faction', category: 'politics', name: '派閥に加わる', target: 'faction',
    description: '有力者を中心とする派閥に加わる。中心人物が義時を好ましく思っていなければ断られる。',
  },
  leave_faction: {
    id: 'leave_faction', category: 'politics', name: '派閥を離れる', target: 'faction',
    description: '属している派閥から離れる。中心人物の信頼を損なう。',
  },
  found_faction: {
    id: 'found_faction', category: 'politics', name: '派閥を結成する',
    description: '義時を慕う他家の者が2人以上いれば、義時を中心とする派閥を立てる。',
  },
  serve: {
    id: 'serve', category: 'politics', name: '鎌倉殿に出仕',
    description: '鎌倉殿（または政務を裁く者）のもとに出仕して奉公する。功績と信任が積み上がる。',
  },
  request_support: {
    id: 'request_support', category: 'politics', name: '支持を求める', target: 'person',
    description: '義時への支持を約束してもらう。好意的な相手ほど応じる。',
  },
  recommend: {
    id: 'recommend', category: 'politics', name: '推挙する', target: 'office',
    description: '役職に人を推挙する（自分自身も可）。空席が出たときの人事に影響する。推挙された者は恩義を感じる。',
  },
  request_recommendation: {
    id: 'request_recommendation', category: 'politics', name: '推挙を依頼する', target: 'appointRequest', cost: 10,
    description: '自分・親族・家臣・同盟者を官職や幕府の職に就けるよう、有力者に推挙を頼む（10貫＋任官運動の献金）。成功・延期・反対運動・失敗がある。推挙者には恩義を負う。',
  },
  ask_masako: {
    id: 'ask_masako', category: 'politics', name: '政子に働きかける', target: 'masako',
    description: '政子（尼将軍）に、御家人への呼びかけ・政争の仲介・朝廷との交渉・幼い鎌倉殿の後見を頼む。政子が義時を信頼していなければ断られる。',
  },
  manor: {
    id: 'manor', category: 'land', name: '荘園の運営', target: 'manor',
    description: '地頭として本所・領家と交渉する：地頭請・押領（年貢を押さえる）・和与・下地中分、または本所への寄進（20貫）。',
  },
  oppose_appointment: {
    id: 'oppose_appointment', category: 'politics', name: '任命に反対する', target: 'pendingAppt',
    description: '任命待ちの他人の任官に反対運動を起こす。相手の弱み（害意の噂など）や同調する有力者が要る。失敗すれば恨みだけが残る。',
  },
  request_reward: {
    id: 'request_reward', category: 'politics', name: '恩賞を願い出る',
    description: 'これまでの奉公・功績に対する恩賞を願い出る。功績が足りなければ不興を買う。',
  },
  oath: {
    id: 'oath', category: 'politics', name: '起請文を交わす', target: 'person',
    description: '神仏に誓って互いの支援を約束する。破れば強い怨恨を買う。',
  },
  reconcile: {
    id: 'reconcile', category: 'politics', name: '和睦を図る', target: 'person', cost: 10,
    description: '恨みを抱く相手に詫びと品を送り、関係の修復を図る（10貫）。',
  },
  lawsuit: {
    id: 'lawsuit', category: 'land', name: '所領の訴訟', target: 'estate',
    description: '権利を持つのに他者に押さえられている所領について、問注所（なければ鎌倉殿）に訴える。権利の確度と裁く者の意向で決まる。',
  },
  inspect: {
    id: 'inspect', category: 'land', name: '所領を見回る', target: 'estate',
    description: '所領を見回って治安を高め、半年のあいだ年貢の取り立てをよくする。',
  },
  build_residence: {
    id: 'build_residence', category: 'land', name: '鎌倉に屋敷を構える', cost: 50,
    description: '鎌倉に屋敷を構える（50貫）。被官を2人多く置け、警護が厚くなり、密談がしやすくなる。',
  },
  mobilize: {
    id: 'mobilize', category: 'war', name: '兵を集める', target: 'mobilize',
    description: '義時直属の兵、北条家の兵（当主の許しが要る）、協力する御家人の兵を集める。御家人は意向しだいで断ったり遅れたりする。',
  },
  spy: {
    id: 'spy', category: 'intel', name: '密偵を放つ', target: 'person', cost: 10,
    description: '被官を密偵として送り、相手の本心・目標・派閥・密約・害意を探る（10貫）。見つかれば警戒される。',
  },
  gather_rumors: {
    id: 'gather_rumors', category: 'intel', name: '噂を集める', cost: 5,
    description: '商人・僧侶・旅人から諸国の噂を集める（5貫）。遠方のことも分かるが、誤りや偽りが混じる。',
  },
  detect_meetings: {
    id: 'detect_meetings', category: 'intel', name: '密談を探る',
    description: '被官にひそかな同盟（密約）や、二つの派閥に通じる者を探らせる。誤報もある。',
  },
  spread_rumor: {
    id: 'spread_rumor', category: 'intel', name: '偽情報を流す', target: 'person', cost: 5,
    description: '相手について不穏な噂を流し、周囲と裁可者の警戒を強める（5貫）。露見すれば義時の信用が傷つく。',
  },
  guard: {
    id: 'guard', category: 'politics', name: '身辺を固める', cost: 10,
    description: '半年のあいだ警護を厚くし、暗殺の危険を減らす（10貫）。',
  },
  court_title: {
    id: 'court_title', category: 'court', name: '官位を望む', target: 'courtTitle', cost: 20,
    description: '鎌倉殿の推挙を得て、朝廷に官位・官職を願い出る（献金20貫）。国司に任じられても、その国の所領を支配するわけではない。',
  },
  court_gift: {
    id: 'court_gift', category: 'court', name: '朝廷へ献上する', target: 'courtActor', cost: 30,
    description: '院・天皇・摂関家・院近臣のいずれかに献上する（30貫）。朝廷との関係が深まる。続けて贈ると効果が薄れる。',
  },
  court_envoy: {
    id: 'court_envoy', category: 'court', name: '京へ使者を送る', cost: 10,
    description: '京へ使者を送り、院や公卿の動き・朝廷の空気を探らせる（10貫）。朝廷との関係の見立てが新しくなる。',
  },
  court_pressure: {
    id: 'court_pressure', category: 'court', name: '朝廷に圧力をかける',
    description: '朝廷の人事に強く口を挟む。人事への介入が強まり朝廷の自立性は下がるが、院と反幕府派の反発を招く。',
  },
  exile: { id: 'exile', category: 'command', name: '追放', target: 'command', description: '相手を鎌倉から追放する。' },
  confine: { id: 'confine', category: 'command', name: '幽閉', target: 'command', description: '相手を1年間幽閉する。' },
  tsuitou: { id: 'tsuitou', category: 'command', name: '追討', target: 'command', description: '兵を差し向けて討つ。軍勢は地図上を動き、合戦で決着する。' },
  assassinate: { id: 'assassinate', category: 'command', name: '暗殺', target: 'command', description: '被官に命じてひそかに討たせる。発覚すれば激しい反発を招く。' },
  accept_terms: {
    id: 'accept_terms', category: 'marriage', name: '縁談の条件をのむ', target: 'negotiation',
    description: '相手方が求めた贈答を差し出して婚姻をまとめる。',
  },
};

// ---------- 判定 ----------

export function canAct(world) {
  const p = world.persons[world.player.personId];
  if (!p || p.status !== 'alive') return { ok: false, reason: '操作人物が活動できません。' };
  if (!p.adult) return { ok: false, reason: '幼少のため行動できません。' };
  if (p.confined || p.exiled) return { ok: false, reason: '幽閉・謹慎・配流の身のため行動できません。' };
  if (world.gameOver) return { ok: false, reason: 'ゲームは終了しています。' };
  return { ok: true };
}

export function inBando(w, personId) {
  const p = w.persons[personId];
  const r = w.regions?.[p?.location];
  return !!r && BANDO.has(r.province);
}

function normalize(entry) {
  return typeof entry === 'string' ? { actionId: entry } : entry;
}

export function reservedCost(w) {
  return w.player.reservedActions.map(normalize).reduce((s, r) => s + actionCost(w, r), 0);
}

export function actionCost(w, r) {
  const def = ACTIONS[r.actionId];
  if (r.actionId === 'propose') return r.gift ?? 0;
  if (COMMANDS[r.actionId]) return COMMANDS[r.actionId].cost;
  if (r.actionId === 'accept_terms') {
    const n = (w.player.negotiations ?? []).find((x) => x.id === r.targetId);
    return n?.requiredGift ?? 0;
  }
  return def?.cost ?? 0;
}

/** 予約可能かを判定し、不可なら理由を返す */
export function actionBlocker(w, r, { forExecution = false } = {}) {
  const def = ACTIONS[r.actionId];
  if (!def) return `未知の行動: ${r.actionId}`;
  const pid = w.player.personId;
  const date = w.calendar;
  if (!forExecution) {
    const c = canAct(w);
    if (!c.ok) return c.reason;
    if (w.player.actionPoints <= 0) return '今月の行動可能数を使い切りました。';
    if ((w.player.wealth ?? 0) - reservedCost(w) < actionCost(w, r)) return '資金が足りません。';
    const dup = r.actionId !== 'mobilize' && w.player.reservedActions.map(normalize).some(
      (x) => x.actionId === r.actionId && (x.targetId ?? null) === (r.targetId ?? null) && def.category !== 'self'
    );
    if (dup) return '同じ行動は今月すでに予定しています。';
  }
  if (def.target === 'person') {
    const t = w.persons[r.targetId];
    if (!t || t.status !== 'alive') return '相手は存命ではありません。';
    if (t.id === pid) return '自分自身は選べません。';
    if (!t.adult) return '幼少の人物とは交渉できません。';
    if (r.actionId === 'visit') {
      if ((!inBando(w, t.id) || !inBando(w, pid)) && !retainersWithRole(w, 'envoy').length) return '遠方のため面会できません（坂東にいる人物のみ。役目「使者」の被官がいれば使者を送れます）。';
      if (isHostileStance(stanceOf(w, pid), stanceOf(w, t.id))) return '敵対する陣営の人物とは面会できません。';
    }
  }
  if (r.actionId === 'recruit' && vassalsOf(w, pid, 'personal').length >= retainerCap(w)) {
    return `被官は${retainerCap(w)}人までです（影響力の段階と屋敷で増えます）。`;
  }
  if (r.actionId === 'lawsuit') {
    if (!w.offices?.office_monchujo_shitsuji?.active && !appointer(w)) return '訴えを裁く者がいません。';
    if (!contestableEstates(w).some((x) => x.estate.id === r.targetId)) return '義時側が権利を持ち、他者が押さえている所領を選んでください。';
  }
  if (r.actionId === 'inspect' && !inspectableEstates(w).some((e) => e.id === r.targetId)) return '義時または北条家の所領ではありません。';
  if (r.actionId === 'build_residence') {
    if (w.player.residence) return '既に鎌倉に屋敷を構えています。';
    if (w.persons[pid].location !== 'region_sagami_kamakura') return '鎌倉にいなければ屋敷を構えられません。';
  }
  if (r.actionId === 'propose') {
    const b = proposalBlocker(w, pid, r.targetId, date);
    if (b) return b;
    if (r.intermediaryId) {
      const i = w.persons[r.intermediaryId];
      if (!i || i.status !== 'alive' || !i.adult || i.id === pid || i.id === r.targetId) return '仲介者を選び直してください。';
    }
  }
  if (def.target === 'command') {
    const j = judgeCommand(w, r.actionId, r.targetId);
    if (j.mode === 'impossible') return j.reason;
  }
  if (r.actionId === 'serve') {
    const ap = appointer(w);
    if (!ap || ap === pid) return '出仕する相手がいません。';
    if (!inBando(w, ap) || !inBando(w, pid)) return '鎌倉殿と同じ坂東にいなければ出仕できません。';
  }
  if (r.actionId === 'request_reward') {
    const ap = appointer(w);
    if (!ap || ap === pid) return '恩賞を願い出る相手がいません。';
  }
  if (r.actionId === 'recommend') {
    const o = w.offices?.[r.officeId];
    if (!o || !o.active) return '推挙できる役職ではありません。';
    const t = w.persons[r.targetId];
    if (!t || t.status !== 'alive' || !t.adult || isRestrained(t)) return '推挙できない人物です。';
    if (influence(w, pid).level < 2) return '推挙するには影響力の第2段階（北条家有力者）以上が必要です。';
  }
  if (r.actionId === 'request_recommendation') {
    if (!candidatesForPlayer(w).some((p) => p.id === r.candidateId)) return '候補者は、義時本人・親族・家臣・同盟者から選んでください。';
    if (!['court', 'bakufu', 'jito'].includes(r.kind)) return '求める職の種類を選んでください。';
    if (!kamakuraDono(w)) return '鎌倉殿のもとでなければ推挙を頼めません。';
    if (!recommendersFor(w, r.kind).some((p) => p.id === r.recommenderId)) return '推挙を頼む相手を選んでください。';
    if (!requestTargets(w, r.kind).some((t) => t.id === r.targetId)) return '求める職を選んでください。';
    if (r.kind === 'jito' && compareMonth(date, { year: 1180, month: 10 }) < 0) return '地頭職の補任は、鎌倉方の成立（1180年10月）以降です。';
    if ((r.donation ?? 0) > (w.player.wealth ?? 0) - (def.cost ?? 0)) return '献金に回す資金が足りません。';
    if (pendingAppointments(w).some((x) => x.personId === r.candidateId)) return 'その候補者はすでに任命待ちです。';
  }
  if (r.actionId === 'ask_masako') {
    const err = masakoBlocker(w, r.kind, { targetId: r.targetId });
    if (err) return err;
  }
  if (r.actionId === 'manor') {
    if (!MANOR_KINDS[r.manorKind]) return '荘園での行いを選んでください。';
    const err = manorBlocker(w, r.manorKind, r.targetId);
    if (err) return err;
    if (r.manorKind === 'kishin' && (w.player.wealth ?? 0) < 20) return '寄進に要る20貫が足りません。';
  }
  if (r.actionId === 'oppose_appointment') {
    const ap = pendingAppointments(w).find((x) => x.id === r.apptId);
    if (!ap) return '反対できる任命待ちを選んでください。';
    if (ap.request?.byPlayer) return '自分が願い出た任命には反対できません。';
    if (ap.request?.opposedBy?.includes(pid)) return 'すでに反対運動を起こしています。';
  }
  if (def.category === 'court') {
    const kd = kamakuraDono(w);
    if (!kd || stanceOf(w, pid) !== 'genji') return '鎌倉殿のもとに仕えていなければ朝廷と関われません。';
    const lv = influence(w, pid).level;
    if (r.actionId === 'court_title') {
      if (lv < 2) return '官位を望むには影響力の第2段階（北条家有力者）以上が必要です。';
      if (!requestableTitles(w).some((t) => t.id === r.titleId)) return '望める官職を選んでください。';
      const last = w.player.lastTitleRequest;
      if (last != null && toIndex(date) - last < 6) return '官位を願い出てから半年は間を置く必要があります。';
    }
    if (r.actionId === 'court_gift') {
      if (lv < 3) return '朝廷への献上には影響力の第3段階（幕府有力御家人）以上が必要です。';
      if (!COURT_TARGETS[r.target]) return '献上する相手を選んでください。';
    }
    if (r.actionId === 'court_envoy' && lv < 2 && !retainersWithRole(w, 'envoy').length) return '影響力の第2段階以上か、役目「使者」の被官が必要です。';
    if (r.actionId === 'court_pressure' && lv < 5) return '朝廷に圧力をかけるには影響力の第5段階（執権等の中枢役職）以上が必要です。';
  }
  if (r.actionId === 'oath' && allianceBetween(w, pid, r.targetId)) return '既に誓約・同盟を結んでいます。';
  if (r.actionId === 'reconcile' && getRelation(w, r.targetId, pid).grudge <= 0 && getRelation(w, r.targetId, pid).wariness <= 30) return '相手は義時を恨んでいません。';
  if (r.actionId === 'mobilize') {
    if (!['personal', 'house', 'ally'].includes(r.source)) return '兵の出どころを選んでください。';
    if (r.source === 'personal' && personalTroops(w) < 5) return '義時直属の兵が足りません（被官や所領が必要）。';
    if (r.source === 'house' && houseTroops(w, w.persons[pid].houseId) < 5) return '北条家に動かせる兵が残っていません。';
    if (r.source === 'ally') {
      const h = w.houses[r.houseId];
      if (!h || h.id === w.persons[pid].houseId) return '頼む家を選んでください。';
      if (!h.headId || w.persons[h.headId]?.status !== 'alive') return 'その家には当主がいません。';
      if (isHostileStance(h.stance, playerStance(w))) return '敵方の家です。';
    }
    const dup = w.player.reservedActions.some((x) => x.actionId === 'mobilize' && x.source === r.source && (x.houseId ?? null) === (r.houseId ?? null));
    if (dup && !forExecution) return '同じ動員は今月すでに予定しています。';
  }
  if (['spy', 'detect_meetings'].includes(r.actionId) && !pickRetainer(w, 'spy')) return '被官がいなければ行えません（被官を召し抱えてください）。';
  if (r.actionId === 'join_faction') {
    const f = activeFactions(w).find((x) => x.id === r.targetId);
    if (!f) return '派閥がありません。';
    if (f.leaderId === pid || f.memberIds.includes(pid)) return '既にこの派閥に属しています。';
    if (isHostileStance(stanceOf(w, pid), f.stance)) return '敵対する陣営の派閥です。';
    if (factionLedBy(w, pid)) return '自らの派閥を率いているため加われません。';
  }
  if (r.actionId === 'leave_faction') {
    const f = activeFactions(w).find((x) => x.id === r.targetId);
    if (!f || !f.memberIds.includes(pid)) return 'この派閥に属していません。';
  }
  if (r.actionId === 'found_faction') {
    if (factionLedBy(w, pid)) return '既に派閥を率いています。';
    if (potentialFollowers(w, pid).length < 2) return '義時に付き従う他家の者が2人以上必要です（加わってよいと考える者が足りません）。';
  }
  if (r.actionId === 'accept_terms') {
    const n = (w.player.negotiations ?? []).find((x) => x.id === r.targetId && x.status === 'conditional');
    if (!n) return '交渉中の縁談がありません。';
    const b = proposalBlocker(w, pid, n.brideId, date);
    if (b) return b;
  }
  return null;
}

export function reserveAction(world, actionId, params = {}) {
  const r = { actionId, ...params };
  const err = actionBlocker(world, r);
  if (err) throw new Error(err);
  world.player.reservedActions.push(r);
  world.player.actionPoints -= 1;
}

export function cancelAction(world, index) {
  const removed = world.player.reservedActions.splice(index, 1);
  if (removed.length) world.player.actionPoints += 1;
}

export function describeReserved(w, entry) {
  const r = normalize(entry);
  const def = ACTIONS[r.actionId];
  const t = r.targetId && w.persons[r.targetId];
  if (r.actionId === 'propose') {
    const inter = r.intermediaryId ? `・仲介 ${displayName(w.persons[r.intermediaryId])}` : '';
    return `${def.name}：${fullDisplayName(t)}${inter}${r.gift ? `・贈答${r.gift}貫` : ''}`;
  }
  if (r.actionId === 'request_recommendation') return `${def.name}：${displayName(w.persons[r.candidateId])}→${requestTargets(w, r.kind).find((t) => t.id === r.targetId)?.label ?? ''}（推挙：${displayName(w.persons[r.recommenderId])}）`;
  if (r.actionId === 'ask_masako') return `${def.name}：${MASAKO_ACTIONS[r.kind]?.label ?? ''}${r.targetId ? `（${displayName(w.persons[r.targetId])}）` : ''}`;
  if (r.actionId === 'manor') return `${MANOR_KINDS[r.manorKind] ?? def.name}：${w.estates[r.targetId]?.name ?? ''}`;
  if (r.actionId === 'oppose_appointment') return `${def.name}：${pendingAppointments(w).find((x) => x.id === r.apptId)?.label ?? ''}`;
  if (r.actionId === 'court_title') return `${def.name}：${titleDef(r.titleId)?.name ?? ''}`;
  if (r.actionId === 'court_gift') return `${def.name}：${COURT_TARGETS[r.target]?.label ?? ''}`;
  if (r.actionId === 'mobilize') return `${def.name}：${r.source === 'personal' ? '義時直属' : r.source === 'house' ? '北条家' : w.houses[r.houseId]?.name ?? ''}`;
  if (def.target === 'estate') return `${def.name}：${w.estates?.[r.targetId]?.name ?? ''}`;
  if (r.actionId === 'recommend') return `${def.name}：${fullDisplayName(t)}を${w.offices?.[r.officeId]?.name ?? ''}に`;
  if (def.target === 'faction') {
    const f = (w.factions ?? []).find((x) => x.id === r.targetId);
    return `${def.name}：${f ? factionName(w, f) : ''}`;
  }
  if (r.actionId === 'accept_terms') {
    const n = (w.player.negotiations ?? []).find((x) => x.id === r.targetId);
    return `${def.name}：${n ? fullDisplayName(w.persons[n.brideId]) : ''}（${n?.requiredGift ?? 0}貫）`;
  }
  return t ? `${def.name}：${fullDisplayName(t)}` : def.name;
}

// ---------- 実行（月次処理の手順6） ----------

function ageFactor(age) {
  if (age == null) return 1.0;
  if (age <= 25) return 1.3;
  if (age <= 40) return 1.0;
  if (age <= 55) return 0.7;
  return 0.4;
}

function grow(w, p, gains, factor) {
  const ups = [];
  for (const [stat, base] of Object.entries(gains)) {
    const roll = 0.6 + nextRandom(w.random) * 0.8;
    const gain = Math.round(base * factor * roll);
    p.exp[stat] = (p.exp[stat] ?? 0) + gain;
    while (p.exp[stat] >= EXP_PER_POINT && (p.stats[stat] ?? 0) < 100) {
      p.exp[stat] -= EXP_PER_POINT;
      p.stats[stat] = (p.stats[stat] ?? 0) + 1;
      ups.push(stat);
    }
  }
  return ups;
}

function upsText(ups) {
  const counts = {};
  for (const s of ups) counts[s] = (counts[s] ?? 0) + 1;
  return Object.entries(counts).map(([s, n]) => `${ABILITY_LABELS[s]}+${n}`).join('、');
}

/** 戻り値：通知文の配列（{ text, ids }） */
export function executeAction(w, entry, date) {
  const r = normalize(entry);
  const p = w.persons[w.player.personId];
  const def = ACTIONS[r.actionId];
  const me = displayName(p);
  const err = actionBlocker(w, r, { forExecution: true });
  if (err) return [{ text: `${def?.name ?? r.actionId}は取りやめになった（${err}）`, ids: [] }];
  const cost = actionCost(w, r);
  if ((w.player.wealth ?? 0) < cost) return [{ text: `資金が足りず${def.name}を取りやめた。`, ids: [] }];

  const age = ageAt(p, date)?.value ?? null;
  const factor = ageFactor(age);

  switch (def.category === 'self' ? 'self' : r.actionId) {
    case 'self': {
      const ups = grow(w, p, def.gains, factor);
      if (def.healthRecover) p.stats.health = Math.min(100, (p.stats.health ?? 50) + def.healthRecover);
      let text = `${me}は${def.name}に励んだ。`;
      if (ups.length) text += upsText(ups);
      else if (def.healthRecover) text += `健康が回復した（${p.stats.health}）。`;
      if (r.actionId === 'household_duty') {
        const head = w.houses[p.houseId]?.headId;
        if (head && head !== p.id && w.persons[head]?.status === 'alive') {
          addMemory(w, head, p.id, 'service', `${me}が家中の務めを果たした`, date, { trust: 1 });
        }
      }
      return [{ text, ids: [p.id] }];
    }
    case 'visit': {
      const t = w.persons[r.targetId];
      const will = willingness(w, t.id, p.id);
      if (will < 15) {
        addMemory(w, p.id, t.id, 'refused', `${displayName(t)}に面会を断られた`, date, { affection: -2 });
        return [{ text: `${displayName(t)}は${me}との面会を断った。`, ids: [t.id] }];
      }
      const recent = recentMemoryCount(w, t.id, p.id, 'met', date, 3);
      const coop = (t.personality?.cooperation ?? 50) / 50;
      const base = (2 + (p.stats.negotiation ?? 35) / 25 + nextRandom(w.random) * 3) * coop;
      const aff = Math.max(1, Math.round(base / (1 + recent)));
      const tr = Math.max(0, Math.round((1 + nextRandom(w.random) * 2) / (1 + recent)));
      const remote = !inBando(w, t.id) || !inBando(w, p.id);
      addMemory(w, t.id, p.id, 'met', `${me}が${remote ? '使者を送ってきた' : '訪ねてきた'}`, date, { affection: remote ? Math.ceil(aff / 2) : aff, trust: tr });
      addMemory(w, p.id, t.id, 'met', `${displayName(t)}を訪ねた`, date, { affection: 1 });
      learnFromMeeting(w, t.id, date);
      const ups = grow(w, p, { negotiation: 15 }, factor);
      return [{ text: `${me}は${displayName(t)}を訪ね、語らった（好意+${aff}・信頼+${tr}）。${ups.length ? upsText(ups) : ''}`, ids: [t.id] }];
    }
    case 'gift': {
      const t = w.persons[r.targetId];
      w.player.wealth -= cost;
      const recent = recentMemoryCount(w, t.id, p.id, 'gift', date, 6);
      const greed = (t.personality?.ambition ?? 50) / 50;
      const obl = Math.round(((5 + greed * 3) / (1 + recent)));
      const aff = Math.max(1, Math.round(3 / (1 + recent)));
      addMemory(w, t.id, p.id, 'gift', `${me}から贈り物を受けた`, date, { obligation: obl, affection: aff });
      return [{ text: `${me}は${displayName(t)}に品を贈った（${cost}貫・恩義+${obl}・好意+${aff}）。`, ids: [t.id] }];
    }
    case 'recruit': {
      w.player.wealth -= cost;
      const v = createRetainer(w, p, date);
      return [{ text: `${me}は${v.name}を被官として召し抱えた（架空人物）。`, ids: [v.id] }];
    }
    case 'seek_marriage': {
      const found = findCandidates(w, p.id, date);
      if (!found.length) return [{ text: `${me}は縁談の相手を探したが、適当な候補は見つからなかった。`, ids: [] }];
      return [{ text: `${me}は縁談の候補を調べた：${found.map((id) => fullDisplayName(w.persons[id])).join('、')}。`, ids: found }];
    }
    case 'propose':
      return executeProposal(w, r, date, cost);
    case 'exile':
    case 'confine':
    case 'tsuitou':
    case 'assassinate':
      return executeCommand(w, r.actionId, r.targetId, date);
    case 'serve': {
      const ap = appointer(w);
      addMemory(w, ap, p.id, 'merit', `${me}が出仕して奉公した`, date, { trust: 2, affection: 1 });
      const ups = grow(w, p, { politics: 20, administration: 10 }, factor);
      return [{ text: `${me}は${displayName(w.persons[ap])}のもとに出仕した。${ups.length ? upsText(ups) : ''}`, ids: [ap] }];
    }
    case 'request_support': {
      const t = w.persons[r.targetId];
      const will = willingness(w, t.id, p.id);
      if (will < 50) {
        addMemory(w, p.id, t.id, 'refused', `${displayName(t)}に支持を断られた`, date, { affection: -2 });
        return [{ text: `${displayName(t)}は支持の約束を渋った（意向 ${will}）。`, ids: [t.id] }];
      }
      w.pledges ??= [];
      w.pledges = w.pledges.filter((x) => !(x.from === t.id && x.to === p.id));
      w.pledges.push({ from: t.id, to: p.id, date: { year: date.year, month: date.month }, broken: false });
      addMemory(w, t.id, p.id, 'promise', `${me}への支持を約束した`, date, { trust: 3 });
      return [{ text: `${displayName(t)}は${me}を支持すると約束した。`, ids: [t.id] }];
    }
    case 'recommend': {
      const t = w.persons[r.targetId];
      const o = w.offices[r.officeId];
      w.recommendations ??= [];
      w.recommendations.push({ by: p.id, personId: t.id, officeId: o.id, date: { year: date.year, month: date.month }, done: false });
      if (t.id !== p.id) addMemory(w, t.id, p.id, 'favor', `${me}が${o.name}に推挙してくれた`, date, { obligation: 6, affection: 3 });
      return [{ text: `${me}は${displayName(t)}を${o.name}に推挙した（空席が出たときの人事で考慮されます）。`, ids: [t.id] }];
    }
    case 'request_reward': {
      const ap = appointer(w);
      const since = w.player.lastRewardIdx ?? -Infinity;
      const merits = meritCount(w, ap, p.id, since);
      if (merits < 3) {
        addMemory(w, ap, p.id, 'refused', `${me}が功もなく恩賞を求めた`, date, { trust: -3, affection: -2 });
        return [{ text: `${displayName(w.persons[ap])}は、功績に乏しいとして恩賞を与えなかった（直近の奉公 ${merits}回）。`, ids: [ap] }];
      }
      w.player.lastRewardIdx = toIndex(date);
      const h = w.houses[p.houseId];
      if (h?.headId === p.id) h.prestige = Math.min(100, (h.prestige ?? 30) + 2);
      addMemory(w, p.id, ap, 'favor', `${displayName(w.persons[ap])}から恩賞を賜った`, date, { obligation: 10, loyalty: 3 });
      const pool = bakufuPool(w);
      if (pool.length && merits >= 4) {
        const e = pool.sort((a, b) => b.annualYield - a.annualYield)[0];
        grantJitou(w, e.id, 'person', p.id, date, `${displayName(w.persons[ap])}の恩賞`);
        return [{ text: `${displayName(w.persons[ap])}は${me}の奉公を賞し、${e.name}の地頭職を与えた（年貢高 ${e.annualYield}貫・仮置き）。`, ids: [ap] }];
      }
      const amount = Math.min(20 + merits * 5, Math.max(0, w.bakufu?.treasury ?? 0));
      if (amount <= 0) return [{ text: `${displayName(w.persons[ap])}は${me}の奉公を賞したが、幕府の蔵に与えるものがなかった。`, ids: [ap] }];
      w.bakufu.treasury -= amount;
      w.player.wealth += amount;
      return [{ text: `${displayName(w.persons[ap])}は${me}の奉公を賞し、${amount}貫を与えた（幕府の蔵から）。`, ids: [ap] }];
    }
    case 'oath': {
      const t = w.persons[r.targetId];
      const will = willingness(w, t.id, p.id);
      if (will < 55) return [{ text: `${displayName(t)}は起請文を交わすことに応じなかった（意向 ${will}）。`, ids: [t.id] }];
      formAlliance(w, p.id, t.id, date, '起請文');
      return [{ text: `${me}と${displayName(t)}は起請文を交わし、互いの支援を誓った。`, ids: [t.id] }];
    }
    case 'reconcile': {
      const t = w.persons[r.targetId];
      w.player.wealth -= cost;
      const r0 = getRelation(w, t.id, p.id);
      if (r0.grudge >= 70 && (t.personality?.mercy ?? 50) < 50) {
        return [{ text: `${displayName(t)}は詫びを受け入れなかった。`, ids: [t.id] }];
      }
      addMemory(w, t.id, p.id, 'favor', `${me}が詫びを入れてきた`, date, { grudge: -15, wariness: -10, affection: 4 });
      return [{ text: `${me}は${displayName(t)}に詫びと品を送り、わだかまりを和らげた。`, ids: [t.id] }];
    }
    case 'lawsuit': {
      const judge = w.offices?.office_monchujo_shitsuji?.holderId ?? appointer(w);
      return resolveLawsuit(w, r.targetId, judge, date);
    }
    case 'inspect': {
      const e = w.estates[r.targetId];
      e.security = Math.min(100, e.security + 10);
      e.inspectedUntil = toIndex(date) + 6;
      const ups = grow(w, p, { administration: 25 }, factor);
      return [{ text: `${me}は${e.name}を見回り、治安を整えた（治安 ${e.security}）。${ups.length ? upsText(ups) : ''}`, ids: [] }];
    }
    case 'build_residence': {
      w.player.wealth -= cost;
      w.player.residence = { regionId: 'region_sagami_kamakura', since: { year: date.year, month: date.month } };
      return [{ text: `${me}は鎌倉に屋敷を構えた。`, ids: [] }];
    }
    case 'mobilize':
      return mobilize(w, r.source, r.houseId, date);
    case 'spy':
      w.player.wealth -= cost;
      return runSpyMission(w, r.targetId, date);
    case 'gather_rumors':
      w.player.wealth -= cost;
      return gatherRumors(w, date);
    case 'detect_meetings':
      return detectMeetings(w, date);
    case 'spread_rumor':
      w.player.wealth -= cost;
      return spreadFalseRumor(w, r.targetId, date, appointer(w));
    case 'request_recommendation': {
      w.player.wealth -= cost + (r.donation ?? 0);
      return requestRecommendation(w, { candidateId: r.candidateId, kind: r.kind, targetId: r.targetId, recommenderId: r.recommenderId, donation: r.donation ?? 0, byPlayer: true }, date).map((x) => ({ ...x, type: 'office' }));
    }
    case 'ask_masako':
      return askMasako(w, r.kind, date, { targetId: r.targetId }).map((x) => ({ ...x, type: 'politics' }));
    case 'manor': {
      const fn = { ukesho: contractUkesho, oryo: withholdTribute, wayo: settleWayo, chubun: partitionChubun, kishin: donateKishin }[r.manorKind];
      return fn(w, r.targetId, date).map((x) => ({ ...x, type: 'land' }));
    }
    case 'oppose_appointment':
      return opposeAppointment(w, r.apptId, date).map((x) => ({ ...x, type: 'office' }));
    case 'court_title': {
      w.player.wealth -= cost;
      w.player.lastTitleRequest = toIndex(date);
      return requestTitle(w, r.titleId, date).map((x) => ({ ...x, type: 'court' }));
    }
    case 'court_gift': {
      w.player.wealth -= cost;
      return courtGift(w, r.target, date, cost).map((x) => ({ ...x, type: 'court' }));
    }
    case 'court_envoy': {
      w.player.wealth -= cost;
      return courtEnvoy(w, date).map((x) => ({ ...x, type: 'court' }));
    }
    case 'court_pressure':
      return courtPressure(w, date).map((x) => ({ ...x, type: 'court' }));
    case 'guard': {
      w.player.wealth -= cost;
      w.player.guardUntil = toIndex(date) + 6;
      return [{ text: `${me}は身辺の警護を固めた（半年）。`, ids: [] }];
    }
    case 'join_faction': {
      const f = activeFactions(w).find((x) => x.id === r.targetId);
      const ok = leaderAccepts(w, f.id, p.id);
      const leader = w.persons[f.leaderId];
      if (!ok.ok) {
        addMemory(w, p.id, leader.id, 'refused', `${factionName(w, f)}への参加を断られた`, date, { affection: -3 });
        return [{ text: `${displayName(leader)}は${me}の参加を受け入れなかった（${ok.reason}）`, ids: [leader.id] }];
      }
      f.memberIds.push(p.id);
      addMemory(w, leader.id, p.id, 'promise', `${me}が派閥に加わった`, date, { trust: 5, affection: 3 });
      return [{ text: `${me}は「${factionName(w, f)}」に加わった。`, ids: [leader.id] }];
    }
    case 'leave_faction': {
      const f = activeFactions(w).find((x) => x.id === r.targetId);
      f.memberIds = f.memberIds.filter((x) => x !== p.id);
      addMemory(w, f.leaderId, p.id, 'betrayal', `${me}が派閥を離れた`, date, { trust: -8, affection: -5 });
      return [{ text: `${me}は「${factionName(w, f)}」を離れた。`, ids: [f.leaderId] }];
    }
    case 'found_faction': {
      for (const f of factionsOf(w, p.id)) f.memberIds = f.memberIds.filter((x) => x !== p.id);
      const followers = potentialFollowers(w, p.id).slice(0, 5).map((x) => x.id);
      for (const f of activeFactions(w)) f.memberIds = f.memberIds.filter((x) => !followers.includes(x));
      const f = createFaction(w, p.id, followers, date, null, '義時を中心とする結束');
      return [{ text: `${me}を中心に「${factionName(w, f)}」が結成された（${followers.map((id) => displayName(w.persons[id])).join('・')}）。`, ids: followers }];
    }
    case 'accept_terms': {
      const n = w.player.negotiations.find((x) => x.id === r.targetId);
      w.player.wealth -= cost;
      return concludeMarriage(w, n.brideId, n.guardianId, date, n);
    }
    default:
      return [];
  }
}

function executeProposal(w, r, date, cost) {
  const p = w.persons[w.player.personId];
  const bride = w.persons[r.targetId];
  const ev = evaluateProposal(w, { suitorId: p.id, brideId: bride.id, intermediaryId: r.intermediaryId, gift: r.gift ?? 0 }, date);
  const guardianId = ev.guardianId ?? guardianOf(w, bride.id);
  const g = guardianId ? w.persons[guardianId] : null;
  w.player.negotiationSeq = (w.player.negotiationSeq ?? 0) + 1;
  const neg = {
    id: `neg_${w.player.negotiationSeq}`,
    brideId: bride.id,
    guardianId,
    intermediaryId: r.intermediaryId ?? null,
    date: { year: date.year, month: date.month },
    status: ev.result,
    score: ev.score,
    reasons: ev.reasons,
    requiredGift: ev.requiredGift,
  };
  w.player.negotiations ??= [];
  w.player.negotiations.push(neg);

  if (ev.result === 'vetoed') {
    return [{ text: `${displayName(bride)}との縁談は、${ev.reasons[0]}`, ids: [bride.id] }];
  }
  w.player.wealth -= cost; // 贈答は申し入れの時点で渡す
  if (ev.result === 'accepted') return concludeMarriage(w, bride.id, guardianId, date, neg);
  if (ev.result === 'conditional') {
    return [{
      text: `${g ? displayName(g) : displayName(bride)}は${displayName(bride)}との縁談に含みを持たせ、さらに${ev.requiredGift}貫の贈答を求めてきた。`,
      ids: [bride.id, guardianId].filter(Boolean),
    }];
  }
  if (g) addMemory(w, g.id, p.id, 'refused', `${displayName(p)}からの縁談を断った`, date, {});
  addMemory(w, p.id, (g ?? bride).id, 'refused', `${displayName(bride)}との縁談を断られた`, date, { affection: -3 });
  return [{ text: `${g ? displayName(g) : displayName(bride)}は${displayName(bride)}との縁談を断った。`, ids: [bride.id] }];
}

function concludeMarriage(w, brideId, guardianId, date, neg) {
  const p = w.persons[w.player.personId];
  const bride = w.persons[brideId];
  formMarriage(w, p.id, brideId, date, { inGame: true, certainty: 'D', note: 'ゲーム内で成立' });
  applyMarriageEffects(w, p.id, brideId, guardianId, date);
  if (neg) neg.status = 'married';
  // 妻が別の家から来ても、所属家は変えない（家同士の姻戚関係として扱う）
  return [{ text: `${displayName(bride)}が${displayName(p)}の妻となりました。婚姻が成立しました。`, ids: [brideId, guardianId].filter(Boolean), type: 'marriage' }];
}

// ---------- 被官 ----------

const RETAINER_NAMES = ['弥太郎', '藤次', '平五', '孫八', '源七', '小次郎', '又四郎', '彦六', '五郎丸', '甚三'];

export function createRetainer(w, lord, date) {
  w.fictionalSeq = (w.fictionalSeq ?? 0) + 1;
  const id = `person_fic_retainer_${w.fictionalSeq}`;
  const given = RETAINER_NAMES[randomInt(w.random, 0, RETAINER_NAMES.length - 1)];
  const age = randomInt(w.random, 18, 40);
  const v = {
    id,
    name: `郎党 ${given}`,
    reading: '',
    commonName: '',
    aliases: [],
    sex: 'male',
    rank: '郎党',
    houseId: lord.houseId,
    origin: '',
    residence: lord.location,
    location: lord.location,
    birth: { kind: 'fictional', year: date.year - age + 1, month: randomInt(w.random, 1, 12), certainty: 'D' },
    historicalDeath: null,
    fatherId: null,
    motherId: null,
    fictional: true,
    fictionalRetainer: true,
    stats: {
      politics: randomInt(w.random, 10, 40), military: randomInt(w.random, 35, 65), administration: randomInt(w.random, 15, 45),
      negotiation: randomInt(w.random, 15, 45), intellect: randomInt(w.random, 20, 55), intelligence: randomInt(w.random, 25, 60),
      leadership: randomInt(w.random, 20, 50), culture: randomInt(w.random, 5, 35), health: randomInt(w.random, 60, 90),
    },
    statsSource: 'ゲーム仮説（架空人物）',
    personality: Object.fromEntries(
      ['ambition', 'loyalty', 'caution', 'suspicion', 'honor', 'cooperation', 'temper', 'mercy', 'riskTolerance'].map((k) => [k, randomInt(w.random, 25, 75)])
    ),
    goals: { long: ['主人への奉公'], short: [] },
    behaviorNote: '義時個人に仕える郎党。役目（密偵・使者・護衛など）は Phase 6 以降で配置できる。',
    sources: [],
    status: 'alive',
    death: null,
    adult: true,
    historyDiverged: false,
    exp: {},
    memory: [],
  };
  w.persons[id] = v;
  w.allegianceSeq = (w.allegianceSeq ?? 0) + 1;
  w.allegiances ??= [];
  w.allegiances.push({
    id: `alleg_${w.allegianceSeq}`, vassalId: id, lordId: lord.id, kind: 'personal',
    since: { year: date.year, month: date.month }, role: 'report', end: null,
  });
  // 義時個人への忠誠と、北条家当主への忠誠を別々に持つ（仕様書 4-4）
  setRelation(w, id, lord.id, { affection: 55, trust: 50, loyalty: randomInt(w.random, 55, 70) }, date);
  const head = w.houses[lord.houseId]?.headId;
  if (head && head !== lord.id) setRelation(w, id, head, { loyalty: randomInt(w.random, 30, 45) }, date);
  return v;
}

/** 毎月の扶持（被官への支払い）。収入は economy.js の runEconomy で扱う */
export function payUpkeep(w, date, notify, ledgerItem) {
  const pid = w.player.personId;
  const p = w.persons[pid];
  if (p?.status !== 'alive') return;
  const vassals = vassalsOf(w, pid, 'personal').filter((a) => w.persons[a.vassalId]?.status === 'alive');
  const upkeep = vassals.length * RETAINER_UPKEEP;
  w.player.wealth = (w.player.wealth ?? 0) - upkeep;
  if (upkeep) ledgerItem?.('被官の扶持', -upkeep);
  if (w.player.wealth >= 0) return;
  // 扶持が払えない
  for (const a of vassals) {
    const v = w.persons[a.vassalId];
    addMemory(w, v.id, pid, 'unpaid', '扶持が滞った', date, { loyalty: -8, affection: -4 });
    if (getRelation(w, v.id, pid).loyalty < 20) {
      a.end = { year: date.year, month: date.month, reason: 'left' };
      notify(`${v.name}は扶持の滞りに耐えかね、${displayName(p)}のもとを去りました。`, [v.id]);
    }
  }
  w.player.wealth = 0;
  notify('資金が尽き、被官への扶持が滞っています。', []);
}

// ---------- NPC からの申し入れへの返答 ----------

export function setOfferChoice(w, offerId, choice) {
  const o = (w.player.offers ?? []).find((x) => x.id === offerId && x.status === 'pending');
  if (!o) throw new Error('申し入れがありません。');
  if (!['accept', 'decline', null].includes(choice)) throw new Error('返答が不正です。');
  o.choice = choice;
}

/** 月次処理の手順6（予約行動の前）で返答を処理する。返答しないまま期限を過ぎると断ったことになる */
export function processOffers(w, date) {
  const out = [];
  const pid = w.player.personId;
  const me = displayName(w.persons[pid]);
  for (const o of w.player.offers ?? []) {
    if (o.status !== 'pending') continue;
    const from = w.persons[o.fromId];
    const bride = w.persons[o.brideId];
    const expired = toIndex(date) > o.expires;
    if (from?.status !== 'alive' || bride?.status !== 'alive') {
      o.status = 'void';
      continue;
    }
    if (o.choice === 'accept') {
      const blocker = proposalBlocker(w, pid, bride.id, date);
      const head = familyHeadFor(w, pid);
      const headOk = !head || getRelation(w, head, from.id).grudge < 40;
      if (blocker || !headOk) {
        o.status = 'failed';
        out.push({ text: `${displayName(from)}からの縁談はまとまらなかった（${blocker ?? '家長が同意しなかった'}）。`, ids: [from.id] });
        continue;
      }
      formMarriage(w, pid, bride.id, date, { inGame: true, certainty: 'D', note: `${displayName(from)}からの申し入れ` });
      applyMarriageEffects(w, pid, bride.id, from.id, date);
      addMemory(w, from.id, pid, 'favor', `${me}が縁談を受けてくれた`, date, { affection: 6, trust: 5 });
      o.status = 'accepted';
      out.push({ text: `${displayName(bride)}が${me}の妻となりました（${displayName(from)}からの申し入れ）。`, ids: [from.id, bride.id], type: 'marriage' });
    } else if (o.choice === 'decline' || expired) {
      addMemory(w, from.id, pid, 'refused', `${me}に縁談を断られた`, date, { affection: expired ? -3 : -6 });
      o.status = 'declined';
      out.push({ text: `${displayName(from)}からの縁談を${expired ? '返事をしないまま見送った' : '断った'}。`, ids: [from.id] });
    }
  }
  return out;
}

/** 被官に役目を与える（行動可能数を使わない） */
export function setRetainerRole(w, vassalId, role) {
  if (!ROLE_LABELS[role]) throw new Error('役目が不正です。');
  const a = vassalsOf(w, w.player.personId, 'personal').find((x) => x.vassalId === vassalId);
  if (!a) throw new Error('義時の被官ではありません。');
  a.role = role;
}
