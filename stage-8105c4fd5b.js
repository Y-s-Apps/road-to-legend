import * as outside0 from './three.module.min.js';
// 試合・特訓・見せ場などの3Dの部品。はじめて使うとき（か、タイトルでの先読み）に、起動の分が読みこむ。
export const outside = { 'vendor/three/three.module.min.js': outside0 };
export const parts = ($use) => ({
'js/view3d/kicker.js': ($out) => {
Object.assign($out, { kickMark, kickerAt, runnerAt, moved });
// 止まった球を蹴る人の、見た目の置き場所。助走を始める所から、踏み込み、振り抜いて止まる所までを、ピッチの座標に直す。
// 動きの形そのものは core/strike.js、関節の角度は player/motion.js が持つ。試合と特訓が、同じこの計算を使う。
const { clamp, hypot } = $use('js/core/util.js');
const { CONTACT, GATHER, RUNUPS, SETTLED, beatAt, bodyAt, landings, markOf } = $use('js/core/strike.js');
const { P } = $use('js/match/constants.js');

const CLEAR = 0.42; // コーナーの旗から、体の中心がこれだけ離れた所を通る（m）
const TURNS = Object.freeze(Array.from({ length: 11 }, (_, i) => i * 0.1)); // 入る角度の試し方。ふだんの角度から、軸足側へ少しずつ広げる（rad）。狭めると、ボールが体に隠れる

const SAMPLES = 16;

/** ボール (x, y) から dir へ蹴る人の見方 [f, l] を、ピッチの座標へ直す。side=右足で蹴るなら1、左足なら-1 */
const toPitch = (x, y, dir, side, f, l) => [x + Math.cos(dir) * f - Math.sin(dir) * side * l, y + Math.sin(dir) * f + Math.cos(dir) * side * l];
/** その逆 */
function toKick(x, y, dir, side, px, py) {
  const [dx, dy] = [px - x, py - y];
  return [Math.cos(dir) * dx + Math.sin(dir) * dy, (Math.cos(dir) * dy - Math.sin(dir) * dx) * side];
}

/**
 * 助走を始める所。ふつうは軸足側の斜め後ろ。コーナーの旗をまたぐことになるときは、旗をよける角度から入る
 * @returns {{x, y, face}} ピッチの座標と、体の向き
 */
function kickMark(x, y, dir, side, way) {
  const flag = toKick(x, y, dir, side, Math.sign(x) * P.HW, Math.sign(y) * P.HL);
  const ways = TURNS.map((a) => {
    const from = markOf(way, RUNUPS[way].turn + a);
    let gap = Infinity;
    for (let i = 0; i <= SAMPLES; i++) { const b = bodyAt((i / SAMPLES - 1) * RUNUPS[way].dur, { way, from }); gap = Math.min(gap, hypot(b.f - flag[0], b.l - flag[1])); } // 走る弧の上で、旗にいちばん近い所
    return { from, at: toPitch(x, y, dir, side, ...from), gap };
  });
  const { from, at } = ways.find((w) => w.gap >= CLEAR) ?? ways.reduce((m, w) => (w.gap > m.gap ? w : m));
  return { x: at[0], y: at[1], face: dir + side * bodyAt(-9, { way, from }).yaw };
}

/**
 * 蹴る人の、いまの置き場所と、姿勢のもと。
 * @param t ボールに当たる瞬間を 0 とした秒数  @param k {x, y ボール, dir 蹴る向き, side, way, mark 助走を始めた所}
 * @returns {{x, y, face, speed, stride, tread, strike}} speed と stride は、助走の速さと歩みの位相（当たったあとは 0）。tread は、ここまでに着いた足の数。立ち姿に戻ったあとは strike が null
 */
function kickerAt(t, { x, y, dir, side, way, mark }) {
  const from = toKick(x, y, dir, side, mark.x, mark.y);
  const body = bodyAt(t, { way, from });
  const [px, py] = toPitch(x, y, dir, side, body.f, body.l);
  const run = t < 0; // 走っている間は、腕と上体を、足の運びに合わせて振る
  return { x: px, y: py, face: dir + side * body.yaw, speed: run ? body.v : 0, stride: run ? (beatAt(t, way) + (side > 0 ? 0 : 0.5)) * Math.PI * 2 : 0, tread: landings(way).filter((at) => at <= t).length, strike: t < SETTLED ? { t, way, from, v: 0, lift: 0, body } : null };
}

const BRAKE = 0.16; // 走ってきて蹴った体が、止まるまでの流れ方（秒）

/**
 * 遠くから走ってきて、止まらずに蹴る人の置き場所と姿勢のもと。助走の長さや速さが決まっている、GKの特訓のキッカーに使う。
 * @param t ボールに当たる瞬間を 0 とした秒数（負は助走）  @param k {x, y ボール, dir 蹴る向き, side, v 走る速さ(m/s), far 走る距離(m), wide 走りだす所の、軸足の側へのずれ(m)}
 * @returns {{x, y, speed, strike}} speed は、いまの体の速さ
 */
function runnerAt(t, { x, y, dir, side, v, far, wide }) {
  const gone = BRAKE * (1 - Math.exp(-Math.max(0, t) / BRAKE)); // 当たったあとは、だんだん止まる
  const [f, l] = [CONTACT[0] + v * (t < 0 ? t : gone), CONTACT[1] + wide * clamp((-t * v) / far, 0, 1)];
  const [px, py] = toPitch(x, y, dir, side, f, l);
  return { x: px, y: py, speed: t < 0 ? v : v * Math.exp(-t / BRAKE), strike: t > GATHER && t < SETTLED ? { t, way: null, v: t > 0 ? (v * gone) / t : v, lift: 0, body: { f, l, yaw: 0 } } : null };
}

/** 置き場所がずれたとき（蹴ってすぐに走りだしたなど）の、体の場所を strike に書き直す */
function moved(strike, { x, y, dir, side }, px, py, face) {
  const [f, l] = toKick(x, y, dir, side, px, py);
  return { ...strike, body: { f, l, yaw: (face - dir) * side } };
}
},

'js/view3d/space.js': ($out) => {
Object.assign($out, { easeAngle });
// 試合の座標と3D空間の座標をつなぐ。
//   試合 : x=右、y=自分のチームが攻める向き、z=高さ（地面のボールは0）
//   3D   : X=右、Y=上、Z=手前（自分のチームは −Z へ攻める）

const BALL_R = 0.11;

/** 試合の向き（x右・y前）を、選手モデル（正面が+Z）の向きに直す */
const headingOf = (face) => Math.atan2(Math.cos(face), -Math.sin(face));

/** v を target へ滑らかに寄せる係数。フレームレートが変わっても同じ速さになる */
const easeK = (speed, dt) => 1 - Math.exp(-speed * dt);

/** 角度を滑らかに寄せる */
function easeAngle(a, b, k) {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * k;
}
Object.assign($out, { BALL_R, headingOf, easeK });
},

'js/view3d/actor.js': ($out) => {
Object.assign($out, { kickStance, readPlayer, readBall });
// 試合の選手1人の状態を、3Dモデルが読める形（位置・向き・姿勢）へ訳す。録画とリプレイもこの形で残す。
const { angDiff, clamp, hypot, lerp } = $use('js/core/util.js');
const { strideRate } = $use('js/core/gait.js');
const { CONTACT, RUNUPS } = $use('js/core/strike.js');
const { P } = $use('js/match/constants.js');
const { jumpHeight } = $use('js/match/kick.js');
const { footOf, wayOf } = $use('js/match/runup.js');
const { kickMark, kickerAt, moved } = $use('js/view3d/kicker.js');
const { headingOf } = $use('js/view3d/space.js');

/**
 * 流れの中でシュートを構えたときの立ち位置。軸足側の斜め後ろに立つので、ボールとゴールが体に隠れない。
 * @param gx,gy ゴールへの向き  @param side 右足で蹴るなら1、左足なら-1  @param wind 踏み込みの深さ（0=構え、1=軸足をボールの横に置いた）
 */
function kickStance(x, y, gx, gy, side, wind) {
  const l = hypot(gx, gy) || 1;
  const [fx, fy] = [gx / l, gy / l];
  const wide = lerp(0.45, 0.3, wind);
  const back = lerp(0.47, 0.3, wind);
  return { x: x - fy * side * wide - fx * back, y: y + fx * side * wide - fy * back, face: Math.atan2(fy, fx) };
}

/** 描画のためだけに覚えておくこと（選手ごと）。試合の状態は書き換えない */
const memory = () => ({ face: null, lean: 0, header: false, volley: false, thrown: false, kicked: 0, leap: 0, stance: 0, ox: 0, oy: 0, wind: 0, drawn: false, set: null, kick: null, x: 0, y: 0, px: 0, py: 0, pace: 0, block: 0, blockSide: 1, hop: 0, reach: 0, wide: 0, wideSide: 1, tense: 0, mood: null, gaze: 0, toss: 0 });

/** ヘディングの踏み切りにかける秒数 */
const LEAP = 0.24;

/** 誰も持っていない高いボールが、もうすぐこの選手の頭のあたりを通るか */
function overhead(b, p) {
  if (b.z < 1.1 || hypot(b.vx, b.vy) < 5 || hypot(b.x - p.x, b.y - p.y) > 9) return false;
  for (const t of [0.08, 0.16, LEAP]) {
    const z = b.z + b.vz * t - 4.9 * t * t;
    if (z > 1.45 && z < 2.45 && hypot(b.x + b.vx * t - p.x - p.vx * t, b.y + b.vy * t - p.y - p.vy * t) < 0.75) return true;
  }
  return false;
}

/** GKが飛び出しているとき、高い球がもうすぐ手の届くあたりへ来るか */
function reaching(e, p) {
  const b = e.ball;
  if (!e.rush || e.owner || b.z < 1.5 || hypot(b.x - p.x, b.y - p.y) > 8) return false;
  return [0.08, 0.18, 0.28].some((t) => { const z = b.z + b.vz * t - 4.9 * t * t; return z > 1.6 && z < 3.1 && hypot(b.x + b.vx * t - p.x - p.vx * t, b.y + b.vy * t - p.y - p.vy * t) < 1.5; });
}

/**
 * GKだけの動きを s に書きこむ：クロスをつかむ・はじく、足もとへ飛びこむ、面を広げて詰める、投げる、パント。
 * @returns {boolean} 書きこんだら true（ふつうの姿勢の決め方は使わない）
 */
function keeperState(e, p, m, s, dt) {
  const mine = e.owner === p;
  const c = p.claim;
  const up = p === e.user && reaching(e, p);
  if (dt > 0) m.reach = up ? Math.min(1, m.reach + dt / 0.26) : Math.max(0, m.reach - dt / 0.3);
  if (c && c.z < 1) { // 1対1で、足もとのボールへ体ごと飛びこんだ
    const side = c.side * Math.cos(headingOf(p.face)) >= 0 ? 1 : -1;
    s.dive = { k: clamp(c.t / 0.16, 0, 1), side, z: 0.16, big: true, reach: 0.55 };
    s.holds = mine ? 'hands' : null;
    return true;
  }
  if (p.down > 0) { if (mine && p.grip) { s.act = { kind: 'hold', t: 0, side: 1 }; s.holds = 'hands'; return true; } return false; } // つかんだまま倒れている
  if (c) { m.reach = 0; s.kicked = 0; s.act = { kind: mine ? 'claim' : 'punch', t: 0.5 + (0.5 * c.t) / c.dur, side: 1 }; s.holds = mine ? 'hands' : null; return true; }
  if (m.reach > 0 && !mine) { s.act = { kind: 'claim', t: m.reach * 0.5, side: 1 }; return true; }
  if (p.toss && mine) {
    const t = clamp(p.toss.t / p.toss.dur, 0, 1);
    s.act = { kind: { throw: 'overarm', roll: 'bowl', punt: 'punt' }[p.toss.kind], t: t * 0.5, side: 1 };
    s.speed = 0;
    if (p.toss.kind === 'punt') { s.holds = t < 0.5 ? 'hands' : 'drop'; s.fall = clamp((t - 0.5) * 2, 0, 1); } else s.holds = 'hand';
    return true;
  }
  if (p.sent && p.sent.kind !== 'punt' && !mine) { s.kicked = 0; s.act = { kind: p.sent.kind === 'roll' ? 'bowl' : 'overarm', t: 0.5 + (0.5 * p.sent.t) / p.sent.dur, side: 1 }; return true; }
  return false;
}

/** 目の前で強いシュートを打たれたか。打った選手の近くで、ゴールの側に立っているなら、ボールの通り道が左右どちらかを返す（打たれていなければ0） */
function facingShot(e, p) {
  const by = e.shot?.by;
  const b = e.ball;
  if (!by || by.team === p.team || e.owner || hypot(b.vx, b.vy) < 12) return 0;
  const [dx, dy] = [p.x - by.x, p.y - by.y];
  const d = hypot(dx, dy);
  const v = hypot(b.vx, b.vy);
  if (d > 4.6 || (dx * b.vx + dy * b.vy) / v < 0.2 || hypot(b.x - by.x, b.y - by.y) > 13) return 0;
  const aside = Math.cos(p.face) * (b.y - p.y + b.vy * 0.03) - Math.sin(p.face) * (b.x - p.x + b.vx * 0.03);
  return aside >= 0 ? 1 : -1;
}

/** 足もとへ滑りこまれているか（ボールを運んでいる選手だけ） */
const slidUnder = (e, p) => e.owner === p && p.kicked <= 0 && p.stun <= 0 && p.down <= 0 && e.players.some((q) => q.team !== p.team && q.slide > 0.05 && !q.off && hypot(q.x - p.x, q.y - p.y) < 2.4);

/** 止まった球を、これから蹴る人か。並び直して、蹴る人がボールの後ろへ来てからの、再開の中身を返す */
function setOf(e, p) {
  const set = e.restart ?? e.dead;
  return set && (e.restart ? set.taker : set.plan.taker) === p && set.type !== 'throw' && (e.restart || set.t >= set.dur * 0.35) ? set : null;
}

const STROLL = 1.9; // 助走を始める所まで歩く速さ（m/s）
const BACKING = 1.35; // ボールを置いて、助走を始める所まで後ろ歩きで下がる速さ（m/s）
const SETTING = 0.45; // 並び直したとき、助走の長さのうち、これから下がる割合
const NEAR = 1.6; // 再開のときに、助走を始める所からこれより離れていたら、歩かずに並び直す（m）
const TOSS = 0.5; // スローインで、ボールが手を離れてから、振りおろした腕を戻すまで（秒）
const LUNGE = 0.6; // 流れの中で蹴った瞬間に、ボールへ踏み込める距離（m）

/** 並び直したあとの、ボールを置いて下がってくる途中の場所。歩数のある助走だけ */
function setting(k) {
  const back = RUNUPS[k.way].steps > 2 ? SETTING : 0;
  return [k.mark.x + (k.x - k.mark.x) * back, k.mark.y + (k.y - k.mark.y) * back];
}

/**
 * 止まった球を蹴る人の置き場所。ボールを置いて助走を始める所まで下がり、息を整え、踏み出したら core/strike.js の通り道を進む。
 * 試合の計算では、蹴る人はずっとボールのすぐ後ろにいる。絵だけを動かし、蹴ったあとは、走りながら計算の場所へ戻す
 */
function setPiece(e, p, m, s, set, lead, dt) {
  const { swing = null } = set;
  if (m.set?.x !== set.x || m.set.y !== set.y || m.set.type !== set.type) {
    m.set = { x: set.x, y: set.y, type: set.type, dir: set.plan.face, way: null, side: 0, mark: null, walk: Boolean(e.dead) && !set.cut, back: null, rest: 0, face: p.face }; // 遠くのフリーキックは、並び直さず歩いてくる
    m.kick = null;
  }
  const k = m.set;
  if (!swing) {
    const side = footOf(e, p) === 'L' ? -1 : 1;
    const way = wayOf(e, p, set);
    if (side !== k.side || way !== k.way) Object.assign(k, { side, way, mark: kickMark(k.x, k.y, k.dir, side, way) });
    if (k.back === null) { k.back = !k.walk; if (k.back) [m.x, m.y] = setting(k); }
    const [dx, dy] = [k.mark.x - m.x, k.mark.y - m.y];
    const d = hypot(dx, dy);
    if (e.restart && d > NEAR && !k.back) k.walk = false; // 間に合わなければ、計算の並び直しに合わせる
    const pace = k.walk ? STROLL : BACKING;
    const step = k.walk || k.back ? Math.min(d, (pace + s.speed) * dt) : d;
    const going = (k.walk || k.back) && d > step + 0.01;
    s.x = m.x + (d ? (dx / d) * step : 0); s.y = m.y + (d ? (dy / d) * step : 0);
    const want = going && !k.back ? Math.atan2(dy, dx) : k.mark.face;
    k.face = k.walk ? k.face + clamp(angDiff(want, k.face), -10 * dt, 10 * dt) : want;
    s.face = k.face;
    if (going) { m.pace += strideRate(pace) * dt * (k.back ? -1 : 1); s.speed = pace; s.stride = m.pace; k.rest = 0; } else k.rest += dt; // 下がるときは、歩みを逆に回す
    k.going = going;
    return false;
  }
  if (!m.kick) m.kick = { x: k.x, y: k.y, dir: k.dir + clamp(angDiff(swing.dir, k.dir), -1.2, 1.2), side: swing.foot === 'L' ? -1 : 1, way: swing.way, mark: { x: m.x, y: m.y }, style: swing.style, t: 0, free: 0 };
  m.kick.t = swing.t - RUNUPS[swing.way].dur + lead;
  const at = kickerAt(m.kick.t, m.kick);
  s.x = at.x; s.y = at.y; s.face = at.face; s.strike = at.strike; s.speed = at.speed; s.stride = at.stride; s.tread = at.tread;
  s.kick = { foot: swing.foot, type: swing.style, pow: 0.85 };
  return true;
}

/** 並び直したあと、スローインを投げる人か。再開の前から、両手でボールを頭の上に構えておく */
const lifts = (e, p) => Boolean(e.dead?.cut) && e.dead.snapped && e.dead.type === 'throw' && e.dead.plan.taker === p;

const SHOUT = 0.55; // 再開してから、GKが壁をそろえおわるまで（秒）
const CROUCH = 0.26; // 壁が跳ぶ前に沈み、PKのGKが低く構えるのにかける時間（秒）
const HOP = Object.freeze({ from: 0.24, to: 0.02, high: 0.07 }); // 蹴られる直前に、GKがその場で小さく跳んで両足で着く（秒・秒・m）
const CROWD = 30; // ゴールからこの距離までの選手が、止まった球に備えて身構える（m）
const GAZE = 1.8; // 止まった球を蹴ったあと、立ったまま行方を見送る長さ（秒）

/**
 * 止まった球を、みんなが待っているときの、この選手の役割。並び直してから、足がボールに当たるまで。見た目だけで、試合の計算には影響しない
 * @returns {{kind:'wall'|'goalie'|'box'|'edge', pk, left:蹴られるまでの秒数（まだ踏み出していなければ Infinity）, since:再開してからの秒数（その前は負）, plan}|null}
 */
function awaiting(e, p) {
  const d = e.restart ?? (e.dead?.cut && e.dead.snapped ? e.dead : null);
  if (!d || (d.type !== 'fk' && d.type !== 'corner' && d.type !== 'pk')) return null;
  const { plan } = d;
  const taker = e.restart ? d.taker : plan.taker;
  if (p === taker) return null;
  const pk = d.type === 'pk';
  const base = { pk, left: d.swing ? RUNUPS[d.swing.way].dur - d.swing.t : Infinity, since: e.restart ? d.t : d.t - d.dur, plan };
  const goal = taker.dir * P.HL; // 攻めるゴール
  if (p.pos === 'GK') return p.team !== taker.team && (pk || d.type === 'corner' || plan.wall) ? { kind: 'goalie', ...base } : null;
  if (plan.wall?.includes(p)) return { kind: 'wall', ...base };
  if (hypot(p.x, goal - p.y) > CROWD || (d.type === 'fk' && !plan.wall)) return null;
  return { kind: pk || hypot(p.x, goal - p.y) > 17 ? 'edge' : 'box', ...base };
}

/** 蹴ったあと。その場なら振り抜いて止まり、走りだしたら、軸足を離してそのまま走りへ移る */
function follow(p, m, s, lead, dt) {
  const k = m.kick;
  const before = k.t;
  k.t = p.kicked > 0 ? Math.max(k.t, 0.3 - p.kicked + lead) : k.t + dt;
  k.free = Math.max(k.free, clamp(s.speed / 2.5, 0, 1) * clamp((k.t - 0.08) / 0.17, 0, 1));
  const [a, b] = [kickerAt(before, k), kickerAt(k.t, k)];
  s.x = m.x + (b.x - a.x) * (1 - k.free) + p.vx * dt * k.free;
  s.y = m.y + (b.y - a.y) * (1 - k.free) + p.vy * dt * k.free;
  s.face = b.face + angDiff(p.face, b.face) * clamp((k.t - 0.15) / 0.3, 0, 1);
  s.strike = b.strike && moved(b.strike, k, s.x, s.y, s.face);
  if (!b.strike) m.kick = null;
}

/** 流れの中で蹴った。ボールの横へ踏み込んだ形から振り抜く */
function volleyed(e, p, m, lead) {
  const b = e.ball;
  const t = 0.3 - p.kicked;
  const lift = clamp(b.z - b.vz * t, 0, 1.05);
  const [bx, by] = [b.x - b.vx * t, b.y - b.vy * t]; // 当たった所
  const side = p.shoe?.foot === 'L' ? -1 : 1;
  const f = CONTACT[0] - 0.4 * lift;
  const [dx, dy] = [bx + Math.cos(p.face) * f - Math.sin(p.face) * side * CONTACT[1] - p.x + p.vx * t, by + Math.sin(p.face) * f + Math.cos(p.face) * side * CONTACT[1] - p.y + p.vy * t];
  const d = hypot(dx, dy);
  const near = Math.min(1, LUNGE / (d || 1));
  m.ox = dx * near; m.oy = dy * near; m.stance = 1;
  m.kick = { way: null, t: t + lead, v: hypot(p.vx, p.vy), lift: lift < 0.1 ? 0 : lift };
}

/**
 * @param m memory()  @param lead 次の1コマまでの端数（秒）  @param dt 試合の時間  @param joy 喜んでいるチーム（なければ-1）  @param real 実時間
 */
function readPlayer(e, p, m, lead, dt, joy, real) {
  const b = e.ball;
  const speed = hypot(p.vx, p.vy);
  if (m.face === null) m.face = p.face;
  const turn = angDiff(p.face, m.face);
  m.face = p.face;
  if (dt > 0) m.lean += (clamp((turn / dt) * speed * 0.16, -5, 5) - m.lean) * Math.min(1, dt * 9);
  const struck = p.kicked > m.kicked + 0.05;
  m.kicked = p.kicked;
  m.toss = Math.max(0, m.toss - dt);
  if (struck) { // 何で打ったか。スローインは手、高い球は頭、少し浮いた球はボレー
    m.thrown = e.pass?.set === 'throw' && e.pass.from === p; m.header = !m.thrown && b.z > 1.05; m.volley = !m.thrown && !m.header && b.z > 0.38;
    if (m.thrown) m.toss = TOSS;
    m.gaze = m.kick?.way || m.set ? GAZE : 0;
  }

  const s = {
    x: p.x + p.vx * lead, y: p.y + p.vy * lead, z: jumpHeight(p), face: p.face,
    speed, stride: p.stride + strideRate(speed) * lead, kicked: p.kicked, kick: m.volley && p.shoe ? { ...p.shoe, type: 'volley' } : p.shoe, slide: p.slide, down: p.down, stun: p.stun,
    lean: m.lean, look: 0,
    dive: null, act: null, tread: 0, ready: 0, tense: null, joy: joy === p.team, sad: joy >= 0 && joy !== p.team, holds: null, ball: false,
  };
  // 蹴る人の置き場所。止まった球は助走の始めから、流れの中のシュートは、構えたら軸足側の斜め後ろへ立つ（ボールとゴールが体に隠れない）
  const set = setOf(e, p);
  const busy = p.slide > 0 || p.down > 0 || p.stun > 0 || Boolean(p.dive) || m.header || m.thrown || Boolean(p.sent && p.sent.kind !== 'punt');
  const [px, py] = [s.x, s.y];
  if (hypot(px - m.px, py - m.py) > 2) { m.stance = 0; m.kick = null; } // 並び直した
  m.px = px; m.py = py;
  let swinging = false;
  if (set) swinging = setPiece(e, p, m, s, set, lead, dt); else {
    if (m.kick?.way && p.kicked <= 0 && m.kick.t < 0) m.kick = null; // 助走の途中で、笛が鳴った
    if (struck && !m.kick && !busy) volleyed(e, p, m, lead);
    if (m.kick && busy) m.kick = null;
    if (m.kick?.way) follow(p, m, s, lead, dt);
    else {
      const aiming = e.owner === p && p === e.user && Boolean(e.aim);
      if (aiming) {
        m.wind += ((m.drawn ? 1 : 0.35) - m.wind) * Math.min(1, real * 14); // 指を引いたら踏み込む
        const at = kickStance(b.x, b.y, -b.x, p.dir * P.HL - b.y, (e.aim.foot ?? p.foot) === 'L' ? -1 : 1, m.wind);
        m.ox = at.x - p.x;
        m.oy = at.y - p.y;
        m.stance += (1 - m.stance) * Math.min(1, real * 9);
      } else {
        m.wind = 0;
        if (m.kick) { m.kick.t = p.kicked > 0 ? 0.3 - p.kicked + lead : m.kick.t + dt; if (m.kick.t > 0.68) m.kick = null; else s.strike = { ...m.kick }; }
        m.stance = Math.max(0, m.stance - (dt * 0.45 * speed) / Math.max(0.25, hypot(m.ox, m.oy))); // ずれは、動きながら埋める。立ったまますべらない
      }
      if (m.stance > 0.01) { s.x += m.ox * m.stance; s.y += m.oy * m.stance; }
    }
    m.set = null;
  }
  if (set || m.kick?.way) { m.ox = s.x - px; m.oy = s.y - py; m.stance = 1; }
  m.x = s.x; m.y = s.y;
  s.look = clamp(angDiff(Math.atan2(b.y - s.y, b.x - s.x), s.face), -1, 1);

  const heading = headingOf(p.face);
  const local = (side) => (side * Math.cos(heading) >= 0 ? 1 : -1); // 左右を、選手から見た左(+)右(−)へ直す
  const d = p.dive;
  if (d) {
    const k = d.kami ? d.k : clamp((d.t - d.react) / Math.max(0.12, Math.min(d.time - d.react, 0.4)), 0, 1);
    const side = d.kami ? d.side : Math.sign(d.x - p.x) || Math.sign(p.vx) || 1;
    m.diveSide = k > 0.02 ? m.diveSide ?? side : null;
    if (d.form === 'block') { s.act = { kind: 'spread', t: k, side: local(side) }; m.wide = 0.42; m.wideSide = s.act.side; }
    else if (k > 0) s.dive = { k, side: local(m.diveSide ?? side), z: d.z ?? 1, big: Boolean(d.big), lean: d.lean ?? 1, reach: d.form === 'dive' && d.big ? 1 : d.kami ? d.reach ?? 0.45 : clamp(Math.abs(d.x - p.x), 0, 0.6) };
  } else {
    m.diveSide = null;
    if (m.wide > 0) { m.wide -= dt; if (e.owner !== p && p.down <= 0) s.act = { kind: 'spread', t: clamp(m.wide / 0.12, 0, 1), side: m.wideSide }; } // 面を広げて止めたあと、少しだけその形が残る
  }

  const mine = e.owner === p;
  const still = mine ? e.restart?.type : null;
  s.ball = mine && !still;
  if (p.pos === 'GK' && !still && (s.act || keeperState(e, p, m, s, dt))) { s.strike = null; return s; }
  if (p.pos === 'GK' && mine && !still && p.grip) { s.act = { kind: 'hold', t: 0, side: 1 }; s.holds = 'hands'; }
  else if (still === 'throw' || lifts(e, p)) { s.act = { kind: 'throw', t: 0, side: 1 }; s.holds = 'over'; }
  else if (swinging) m.leap = 0;
  else if (set) { if (!m.set.going) s.act = { kind: 'poise', t: clamp(m.set.rest / 0.5, 0, 1), side: 1, foot: m.set.side < 0 ? 'L' : 'R', goal: angDiff(Math.atan2(p.dir * P.HL - s.y, -s.x), s.face) }; } // 助走を始める所で、息を整える
  else if (mine && e.aim && p === e.user) s.act = { kind: 'aim', t: m.wind, side: 1, foot: e.aim.foot ?? p.foot };
  else if (p.feint) s.act = { kind: p.feint.kind, t: p.feint.t / p.feint.dur, side: p.feint.side };
  else if (p.fooled) s.act = { kind: 'fooled', t: p.fooled.t / p.fooled.dur, side: p.fooled.side };
  else if (p.jump > 0) s.act = { kind: 'wall', t: 1 - p.jump / 0.55, side: 1 };
  else if (m.toss > 0 && speed < 2.5) s.act = { kind: 'throw', t: 1 - m.toss / TOSS, side: 1 };
  else if (p.trap && p.kicked <= 0 && speed < 4.6) s.act = { kind: 'trap', t: p.trap.t / p.trap.dur, side: 1, foot: p.trap.foot }; // 走り抜けながらのトラップは、走りの形のまま触る
  else if (p.kicked > 0 && m.header) { s.act = { kind: 'head', t: 1 - p.kicked / 0.3, side: 1 }; s.kicked = 0; }
  else if (dt > 0 && p.pos !== 'GK' && !mine && p.kicked <= 0 && p.down <= 0 && p.slide <= 0 && p.stun <= 0 && overhead(b, p)) m.leap = Math.min(1, m.leap + dt / LEAP);
  else m.leap = Math.max(0, m.leap - dt / 0.3);
  // 打たれた瞬間に足を伸ばして止めにいく。滑りこまれたら、足をたたんで跳びこす。どちらも見た目だけで、試合の計算には影響しない
  const steady = p.pos !== 'GK' && p.slide <= 0 && p.stun <= 0 && p.down <= 0;
  const threat = steady && dt > 0 ? facingShot(e, p) : 0;
  if (threat && m.block <= 0) m.blockSide = threat;
  if (dt > 0) {
    m.block = threat ? Math.min(1, m.block + dt / 0.13) : Math.max(0, m.block - dt / 0.4);
    m.hop = steady && slidUnder(e, p) ? Math.min(1, m.hop + dt / 0.17) : Math.max(0, m.hop - dt / 0.3);
  }
  if (!s.act && p.kicked <= 0 && steady && m.hop > 0) s.act = { kind: 'hurdle', t: m.hop, side: 1 };
  else if (!s.act && p.kicked <= 0 && steady && m.block > 0) s.act = { kind: 'block', t: m.block, side: m.blockSide };
  if (s.act || p.kicked > 0) m.leap = 0;
  else if (m.leap > 0) s.act = { kind: 'leap', t: m.leap, side: 1 }; // 頭で合わせる少し前から、沈んで跳ぶ
  if (still === 'throw' && p.kicked <= 0) s.speed = 0;
  if (m.thrown) s.kicked = 0; // 投げた手を下ろす。蹴りも、頭でも打たない
  if (s.act && s.strike?.t > 0.3) { s.strike = null; m.kick = null; } // 次の動きに入ったら、蹴り終わりの形は残さない

  // 止まった球を待つ姿。壁は手で守って寄りそい、GKは壁をそろえてから低く構え、ほかの選手は動きだせる形で身構える
  const wait = !s.act && !s.dive && p.down <= 0 && p.stun <= 0 && joy < 0 ? awaiting(e, p) : null;
  const sink = wait ? clamp(1 - (wait.left - 0.03) / CROUCH, 0, 1) : 0;
  if (wait?.kind === 'wall' && speed < 1) s.act = { kind: 'guard', t: sink, side: 1 };
  if (wait?.kind === 'goalie' && speed < 1) {
    if (wait.pk) s.act = { kind: 'loom', t: sink, side: 1 };
    else if (wait.plan.wall && wait.since < SHOUT && wait.left > 0.5) { const q = wait.plan.wall[0]; s.act = { kind: 'marshal', t: 1, side: angDiff(Math.atan2(q.y - p.y, q.x - p.x), p.face) >= 0 ? 1 : -1 }; }
    if (wait.left < HOP.from && wait.left > HOP.to) s.z += HOP.high * Math.sin(((HOP.from - wait.left) / (HOP.from - HOP.to)) * Math.PI);
  }
  const mood = wait?.kind === 'box' || wait?.kind === 'edge' ? wait.kind : m.gaze > 0 && !s.strike && !e.owner && joy < 0 ? 'watch' : null;
  m.gaze = Math.max(0, m.gaze - dt);
  if (mood) m.mood = mood;
  m.tense = clamp(m.tense + (mood ? dt / 0.3 : -dt / 0.25), 0, 1);
  if (m.tense > 0 && p.pos !== 'GK') s.tense = { kind: m.mood, k: m.tense };
  if (p.pos === 'GK' && !s.dive && !s.act && e.poss !== p.team && joy < 0) {
    const near = hypot(b.x, b.y + p.dir * P.HL);
    s.ready = e.shot?.save?.read?.gk === p ? 1 : clamp((38 - near) / 16, 0, 1) * clamp(1 - speed / 5, 0, 1);
  }
  return s;
}

/** 手で持っているときのボールの場所 [体の前(m), 高さ(m)]。motion.js の hold と throw の、両手の間 */
const HELD = Object.freeze({ chest: [0.25, 1.21], over: [-0.23, 1.98], hands: [0.3, 1.2], hand: [0, 1.7], drop: [0.52, 1.02] });

/** ボールの見た目の位置。GKが抱えている間は胸に、スローインの前は頭の上に置く */
function readBall(e, lead, holder) {
  const b = e.ball;
  if (holder) { const [front, high] = HELD[holder.holds]; const z = high - (holder.fall ?? 0) ** 2 * 0.62; return { x: holder.x + Math.cos(holder.face) * front, y: holder.y + Math.sin(holder.face) * front, z, vx: 0, vy: 0, vz: 0, spin: 0 }; }
  return { x: b.x + b.vx * lead, y: b.y + b.vy * lead, z: Math.max(0, b.z + b.vz * lead), vx: b.vx, vy: b.vy, vz: b.vz, spin: b.flight ? b.flight.spin : clamp(-b.curl * 1.4, -1.2, 1.2) };
}
Object.assign($out, { memory });
},

'js/view3d/ball3d.js': ($out) => {
// ボール。五角形と六角形のパネルを球に描き、継ぎ目のくぼみ・パネルのふくらみ・革のしぼを凹凸の絵で付ける。神足の spinQuat（クォータニオン）で転がりと横回転を見せる。
const { Group, Mesh, SphereGeometry, MeshStandardMaterial, MeshBasicMaterial, CircleGeometry, CanvasTexture, SRGBColorSpace, NoColorSpace, Quaternion, BufferGeometry, Float32BufferAttribute, DynamicDrawUsage, DoubleSide, GreaterDepth } = $use('vendor/three/three.module.min.js');
const { Kick } = $use('js/match/kamiashi.js');
const { P } = $use('js/match/constants.js');
const { clamp } = $use('js/core/util.js');
const { BALL_R } = $use('js/view3d/space.js');

/** 切頂二十面体（白黒のボール）の模様と凹凸を、緯度経度の画像に描く。@returns {map, bump, rough} */
function skin() {
  const w = 512;
  const h = 256;
  const layer = () => { const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); return { c, g, img: g.createImageData(w, h) }; };
  const [color, bump, rough] = [layer(), layer(), layer()];
  const f = (1 + Math.sqrt(5)) / 2;
  const unit = (v) => { const l = Math.hypot(...v); return v.map((x) => x / l); };
  const pent = [];
  for (const a of [-1, 1]) for (const b of [-f, f]) pent.push(unit([0, a, b]), unit([a, b, 0]), unit([b, 0, a]));
  const hexa = [];
  for (let i = 0; i < 12; i++) for (let j = i + 1; j < 12; j++) for (let k = j + 1; k < 12; k++) {
    const d = (p, q) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
    if (d(pent[i], pent[j]) > 0.4 && d(pent[j], pent[k]) > 0.4 && d(pent[i], pent[k]) > 0.4) hexa.push(unit([0, 1, 2].map((n) => pent[i][n] + pent[j][n] + pent[k][n])));
  }
  const put = (l, o, r, g, b) => { l.img.data[o] = r; l.img.data[o + 1] = g; l.img.data[o + 2] = b; l.img.data[o + 3] = 255; };
  for (let y = 0; y < h; y++) {
    const t = ((y + 0.5) / h) * Math.PI;
    for (let x = 0; x < w; x++) {
      const a = ((x + 0.5) / w) * Math.PI * 2;
      const v = [Math.sin(t) * Math.cos(a), Math.cos(t), Math.sin(t) * Math.sin(a)];
      let p = -1; let h1 = -1; let h2 = -1;
      for (const q of pent) p = Math.max(p, v[0] * q[0] + v[1] * q[1] + v[2] * q[2]);
      for (const q of hexa) { const d = v[0] * q[0] + v[1] * q[1] + v[2] * q[2]; if (d > h1) { h2 = h1; h1 = d; } else if (d > h2) h2 = d; }
      // どの面の上にあるかは、中心からその面までの距離（1辺=1で 2.3274 と 2.2673）で決まる
      const edge = h1 / 2.2673 - p / 2.3274;
      const black = edge < 0;
      const seam = Math.min(Math.abs(edge) * 2.6, black ? 1 : h1 - h2); // 継ぎ目からの近さ
      const line = clamp(1 - seam / 0.022, 0, 1); // 継ぎ目の溝
      const puff = clamp(seam / 0.15, 0, 1) ** 0.5; // 溝の脇から、ふっくら盛り上がる
      const o = (y * w + x) * 4;
      const grain = ((Math.sin(x * 12.9898 + y * 78.233) * 43758.5453) % 1 + 1) % 1;
      const k = (black ? 24 : 240) * (1 - line * 0.55) * (0.93 + 0.07 * puff);
      put(color, o, k, k, Math.min(255, k + 3));
      const up = 60 + puff * 150 - line * 55 + grain * 7;
      put(bump, o, up, up, up);
      put(rough, o, 0, clamp((black ? 0.42 : 0.38) + line * 0.4 + grain * 0.06, 0, 1) * 255, 0);
    }
  }
  const make = (l, space) => {
    l.g.putImageData(l.img, 0, 0);
    const tex = new CanvasTexture(l.c);
    tex.colorSpace = space;
    tex.anisotropy = 4;
    return tex;
  };
  return { map: make(color, SRGBColorSpace), bump: make(bump, NoColorSpace), rough: make(rough, NoColorSpace) };
}

function blob() {
  const c = document.createElement('canvas');
  c.width = 64; c.height = 64;
  const g = c.getContext('2d');
  const k = g.createRadialGradient(32, 32, 4, 32, 32, 31);
  k.addColorStop(0, 'rgba(0,0,0,.85)'); k.addColorStop(0.55, 'rgba(0,0,0,.5)'); k.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = k; g.fillRect(0, 0, 64, 64);
  return new CanvasTexture(c);
}

const TRAIL = 26; // 軌跡の点の数
const TICK = 1 / 60; // 点を打つ間隔（実時間の秒）。描くたびに打つと、1秒に120回描く端末で半分、30回の端末で倍の長さになる
const apart = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
/** 体の裏に入った所を、どれだけの濃さで透かして見せるか */
const BEHIND = Object.freeze({ ball: 0.92, streak: 0.6 });

class Ball3D {
  constructor(scene) {
    const { map, bump, rough } = skin();
    const leather = { map, bumpMap: bump, bumpScale: 1.6, roughnessMap: rough, roughness: 1, metalness: 0, envMapIntensity: 1.15, emissive: '#0b0c0d' };
    this.mesh = new Mesh(new SphereGeometry(BALL_R, 36, 24), new MeshStandardMaterial(leather));
    this.mesh.castShadow = true;
    // 真下の丸い影：高く上がるほど小さく薄くなり、落下点の目印になる
    this.shadow = new Mesh(new CircleGeometry(1, 24), new MeshBasicMaterial({ map: blob(), transparent: true, depthWrite: false }));
    this.shadow.rotation.x = -Math.PI / 2;
    this.shadow.renderOrder = 1;
    this.q = [1, 0, 0, 0];
    this.quat = new Quaternion();
    // 速いボールの軌跡
    const g = new BufferGeometry();
    this.tp = new Float32Array(TRAIL * 2 * 3);
    this.tc = new Float32Array(TRAIL * 2 * 4);
    g.setAttribute('position', new Float32BufferAttribute(this.tp, 3).setUsage(DynamicDrawUsage));
    g.setAttribute('color', new Float32BufferAttribute(this.tc, 4).setUsage(DynamicDrawUsage));
    this.tp = g.attributes.position.array; this.tc = g.attributes.color.array;
    const idx = [];
    for (let i = 0; i + 1 < TRAIL; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    g.setIndex(idx);
    this.trail = new Mesh(g, new MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: DoubleSide }));
    this.trail.frustumCulled = false;
    this.trail.renderOrder = 3;
    // GKへ向かってくる球の透かし。ボールは、同じ形・同じ光のものを、体・ネット・案内の輪の上からもう一度描く（隠れていない所では、ふだんと同じ絵になる）。
    // 軌跡は、何かの裏に隠れた画素だけを描く
    this.ghost = new Mesh(this.mesh.geometry, new MeshStandardMaterial({ ...leather, transparent: true, depthTest: false, depthWrite: false }));
    this.ghost.renderOrder = 8; // 道の点（6）と、セーブの輪（7）より手前。guides3d.js と同じ番号の束に入れないと、並べ比べてもらえない
    this.front = new Group();
    this.front.renderOrder = 4;
    this.front.add(this.ghost);
    this.streak = new Mesh(g, new MeshBasicMaterial({ vertexColors: true, side: DoubleSide, transparent: true, depthWrite: false, depthFunc: GreaterDepth }));
    this.streak.frustumCulled = false;
    this.streak.renderOrder = 5;
    this.ghost.visible = false; // 出すかどうかは update が決める。update を呼ばずに置き場所だけを決める場面（見せ場）で、原点に残らないように
    this.streak.visible = false;
    this.through = 0;
    this.path = [];
    this.from = null; // 前のコマのボールの場所
    this.wait = 0; // 前の点を打ってからの時間
    this.hot = 0;
    scene.add(this.mesh, this.shadow, this.trail, this.front, this.streak);
  }

  /**
   * @param b {x,y,z,vx,vy,spin} 試合の座標。@param dt 試合の中で進んだ秒数  @param camera 見かけの大きさをそろえるため
   * @param pxPerRad 画面の1ラジアンが何pxか  @param min 画面上でこの直径（px）を下回らないように大きくする  @param bold GKへ向かってくる球か。軌跡を太く濃く描き、体の裏に入った所も、ボールと軌跡を透かして見せる
   * @param real 実際に過ぎた秒数（スロー中は dt より長い）
   */
  update(b, dt, camera, pxPerRad, min = 7, bold = false, real = dt) {
    const m = this.mesh;
    const X = b.x;
    const Y = b.z + BALL_R;
    const Z = -b.y;
    if (dt > 0) {
      // 神足の座標（z前+ の左手系）で回し、3D空間（−Z前）へ移す
      this.q = Kick.spinQuat(this.q, { vx: b.vx, vz: b.vy, spin: b.spin ?? 0, y: Y, held: false }, dt);
      const [w, x, y, z] = this.q;
      this.quat.set(-x, -y, z, w);
    }
    m.quaternion.copy(this.quat);
    // 遠くで見失わないよう、小さくなりすぎるときだけ大きくする
    const d = Math.hypot(camera.position.x - X, camera.position.y - Y, camera.position.z - Z);
    const px = (BALL_R * 2 * pxPerRad) / Math.max(1, d);
    const k = clamp(min / px, 1, 2.4);
    m.scale.setScalar(k);
    m.position.set(X, Y + BALL_R * (k - 1), Z);
    const r = BALL_R * k * (1.55 + clamp(b.z, 0, 8) * 0.16);
    this.shadow.position.set(X, 0.018, Z);
    this.shadow.scale.set(r, r, 1);
    this.shadow.material.opacity = clamp(0.78 - b.z * 0.07, 0.28, 0.78);
    this.shadow.visible = Math.abs(b.y) < P.HL + 6;
    this.#drawTrail(b, dt > 0 ? real : 0, camera, k, bold);
    this.through = bold ? 1 : dt > 0 ? Math.max(0, this.through - dt * 4) : this.through; // 打たれた最初の1コマから出し、終わったらすっと消す
    this.ghost.visible = this.through > 0;
    this.streak.visible = this.through > 0 && this.trail.visible;
    this.ghost.material.opacity = BEHIND.ball * this.through;
    this.streak.material.opacity = BEHIND.streak * this.through;
    this.ghost.position.copy(m.position); this.ghost.quaternion.copy(m.quaternion); this.ghost.scale.copy(m.scale);
  }

  cut() { this.path.length = 0; this.from = null; this.through = 0; }

  /** 軌跡の点を打つ。1コマのあいだに打つ時刻が何度も来たら、そのあいだの場所を順にうめる。遅い球では、古いほうから消していく */
  #mark(p, real, fast) {
    const { path } = this;
    const from = this.from ?? p;
    this.from = p;
    this.wait += real;
    const n = Math.floor(this.wait / TICK + 1e-6);
    this.wait = Math.max(0, this.wait - n * TICK);
    for (let i = Math.max(1, n - TRAIL + 1); i <= n; i++) {
      if (!fast) { path.splice(0, 2); continue; }
      const k = clamp(1 - (this.wait + (n - i) * TICK) / real, 0, 1);
      const at = p.map((x, j) => from[j] + (x - from[j]) * k);
      const last = path[path.length - 1];
      if (!last || apart(at, last) > 0.12) path.push(at);
      if (path.length > TRAIL) path.shift();
    }
  }

  #drawTrail(b, real, camera, k, bold) {
    const fast = Math.hypot(b.vx, b.vy, b.vz ?? 0) > 13;
    const p = [b.x, b.z + BALL_R, -b.y];
    if (this.from && apart(p, this.from) > 4) { this.path.length = 0; this.from = null; } // 再開などで移ったときは切る
    if (real > 0) this.#mark(p, real, fast);
    if (fast && this.path.length) { // 軌跡の先は、点を打つ時刻でなくても、いつもボールに付ける
      const last = this.path[this.path.length - 1];
      if (apart(p, last) > 0.01) { this.path.push(p); this.#ribbon(b, camera, k, bold); this.path.pop(); return; }
    }
    this.#ribbon(b, camera, k, bold);
  }

  /** 点をつないで、カメラに正対する帯にする */
  #ribbon(b, camera, k, bold) {
    const first = Math.max(0, this.path.length - TRAIL);
    const path = first ? this.path.slice(first) : this.path;
    const n = path.length;
    this.trail.visible = n > 2;
    if (n < 3) return;
    const c = camera.position;
    const spin = Math.abs(b.spin ?? 0);
    for (let i = 0; i < TRAIL; i++) {
      const j = Math.min(i, n - 1);
      const a = path[j];
      const q = path[Math.min(j + 1, n - 1)];
      const o = path[Math.max(j - 1, 0)];
      const dx = q[0] - o[0]; const dy = q[1] - o[1]; const dz = q[2] - o[2];
      const ex = c.x - a[0]; const ey = c.y - a[1]; const ez = c.z - a[2];
      let nx = dy * ez - dz * ey; let ny = dz * ex - dx * ez; let nz = dx * ey - dy * ex;
      const l = Math.hypot(nx, ny, nz) || 1;
      const t = i < n ? i / (n - 1) : 1;
      const w = (BALL_R * k * (bold ? 0.4 + t * 0.6 : 0.25 + t * 0.6)) / l;
      nx *= w; ny *= w; nz *= w;
      const at = i * 6;
      this.tp[at] = a[0] + nx; this.tp[at + 1] = a[1] + ny; this.tp[at + 2] = a[2] + nz;
      this.tp[at + 3] = a[0] - nx; this.tp[at + 4] = a[1] - ny; this.tp[at + 5] = a[2] - nz;
      const al = i < n ? (bold ? t * 0.95 : t * t * 0.5) : 0;
      for (const s of [0, 4]) { const u = i * 8 + s; this.tc[u] = 1; this.tc[u + 1] = 1 - spin * 0.12; this.tc[u + 2] = 1 - spin * 0.7; this.tc[u + 3] = al; }
    }
    this.trail.geometry.attributes.position.needsUpdate = true;
    this.trail.geometry.attributes.color.needsUpdate = true;
  }

  dispose() { for (const m of [this.mesh, this.shadow, this.trail, this.ghost, this.streak]) { m.geometry.dispose(); for (const k of ['map', 'bumpMap', 'roughnessMap']) m.material[k]?.dispose(); m.material.dispose(); m.removeFromParent(); } this.front.removeFromParent(); }
}
Object.assign($out, { Ball3D });
},

'js/view3d/camera3d.js': ($out) => {
// カメラワーク。どの構図も {x, y, z, yaw, pitch, fov, shift} という同じ形で表し、切り替えは間をなめらかにつなぐ。
//   fix  : 縦固定。高い位置から見下ろし、向きを変えずにいつも画面の上へ攻める（基本の視点）
//   pro  : 操作選手の背後から、ボールとゴールの方向を見渡す。足もとが、画面の下のレーダーより必ず上に来る角度を計算で決める
//   tv   : メインスタンドから望遠で追う、テレビ中継の視点。敵陣へ攻めこむと、自分と敵ゴールの両方が入る向き・距離・画角を先に計算して回りこむ
//   keep : 自分がGKのとき。自分のゴールの後ろから、守る枠とGKごしにピッチを見渡す。攻められるほど低く寄り、打たれた瞬間は枠と弾道だけを見る高さになる
//   kick : 神足キックの構図。ボールの3.6m後ろ、高さ2.55mからゴールを見る（kamiashi-kick.js の値をそのまま使う）。止まった球では、助走を始める所まで入るように引き、助走と一緒に寄る
//   cross: コーナーと、ゴール前の味方へ上げるフリーキック（はじいて蹴るとき）。蹴る人の後ろから、敵ゴールの前をすべて見渡す
//   spot : 他人が蹴るPK　goal : 得点後　tour : 試合前の場内　replay : 得点の再生
// 座標は3D空間（X右・Y上・−Z前）。yaw=0 が −Z 向きで、右へ回すと＋。pitch は見下ろすと＋。
const { PerspectiveCamera, Vector3 } = $use('vendor/three/three.module.min.js');
const { angDiff, clamp, hypot, lerp } = $use('js/core/util.js');
const { P } = $use('js/match/constants.js');
const { Kick, toKick } = $use('js/match/kamiashi.js');
const { easeAngle, easeK } = $use('js/view3d/space.js');

const DEG = Math.PI / 180;
const BLEND = Object.freeze({ keep: 0.55, kick: 0.34, cross: 0.34, goal: 0, replay: 0, tour: 0, spot: 0, tv: 0, pro: 0.5, fix: 0.5 });
const FAR_BACK = 24; // 背後視点が下がれる限度（m）
// 背後：画角、選手までの距離（ボールを持ったとき・それ以外）、カメラの高さと、1m下がるごとに上がる高さ、足もとを置く高さ（画面の上から）、足もとの輪の半径（m）
const PRO = Object.freeze({ fov: 60, back: 7.7, wide: 8.8, high: 3.8, rise: 0.36, feet: 0.7, ring: 0.9 });
// 中継：画角、見下ろす角度（と、奥のタッチ際で足す角度）、画面の高さに占める選手の背丈（ボールを持ったとき・それ以外・ベンチから）、攻める側へ振り向く角度（自陣・敵陣の奥）、
// 足もとを置く高さ（画面の上から。いつも・ベンチから・ボールの行方を追う間）
const TV = Object.freeze({ fov: 30, pitch: 0.222, lift: 0.075, on: 0.128, off: 0.112, bench: 0.062, turn: [0.16, 0.34], feet: 0.725, seat: 0.68, chase: 0.75 });
// 中継の攻めの構図：自分と、敵ゴールの両ポストを、画面の横幅のどこからどこまでに入れるか（端からの割合）、選手の背丈の目標、
// 自分とゴールを結ぶ線から横へずらす角度の目安（ゴールが自分の体に隠れないように）、向きの探し方、入りきらないときに広げる画角、打った瞬間に狭める画角
// low=手前にあるゴールの足もとを置いてよい高さ（画面の上から）、tall=自分とゴールの足もとの、縦の開きの上限（画面の高さに占める割合）
const SCENE = Object.freeze({ side: 0.1, body: 0.118, aside: 0.36, from: 0.16, to: 3.085, steps: 50, wide: 7, least: 15, snap: 1.6, low: 0.86, tall: 0.36 });
// ゴールの後ろから（GK）：画角。場面ごとの、カメラの高さ・GKからの距離・足もとを置く高さ（画面の上から）・ボールのほうへ向ける限度。横に入れる余白の割合
// stay=攻められているとき、GKが画面の真ん中から離れてよい限度（真ん中から端までに占める割合）
// 打たれてからは、GKの頭ごしに芝の上のコースまで見える高さから見下ろす（低いと、正面の球が体の裏に入って消える）。aside=正面へ来た球を肩ごしに見せるため、横へ回りこむ角度（rad）
//   calm=自分のチームが攻めている間　alert=攻められている　shot=打たれてから　feed=自分がボールを持っている　drill=特訓で、打たれる前から同じ低さで構える
const KEEP = Object.freeze({
  fov: 72, side: 0.07, aside: 0.14, stay: 0.55,
  calm: Object.freeze({ h: 11.5, back: 15, feet: 0.75, turn: 0.35 }), alert: Object.freeze({ h: 7.2, back: 10.5, feet: 0.735, turn: 0.95 }),
  shot: Object.freeze({ h: 6.8, back: 9, feet: 0.745, turn: 0.95 }), feed: Object.freeze({ h: 7.4, back: 9.5, feet: 0.74, turn: 0.4 }), drill: Object.freeze({ h: 6.8, back: 9, feet: 0.745, turn: 0.95 }),
});
// コーナーなど：ボールからの距離（近いとき・遠いとき）と、距離に対する高さ、足もとのボールを置く高さ（画面の上から）と、上の欄に選手が隠れるときに下げてよい限度、蹴る人の足もとを置く高さの下限と、そのためにボールを上げてよい限度、
// 蹴る人の横に空ける幅（m）と、そのためにボールを画面の中央からずらしてよい割合、横に入れる余白の割合、入れる場所の幅（ゴールの中央から左右に。ふつう競り合う範囲）と奥行き、画角の上限と下限
const CROSS = Object.freeze({ back: 9, far: 13, slope: 0.667, ball: 0.765, low: 0.87, feet: 0.835, rise: 0.7, room: 0.5, lean: 0.34, side: 0.05, wide: 9.5, deep: 14, most: 78, least: 52 });
// 止まった球の kick：助走を始める所に立つ選手の、横に空ける幅（m）と、足もとを置く高さの下限（画面の上から）、引く長さの上限（m）、1m引くごとに上げる高さ、足が当たる時まで残しておく引きの割合、
// 蹴ったあと、振り抜いた選手の後ろに残る距離（神足の 3.6m に足す長さ。ボールを追って前へ出るかわりに、そのぶん画角を絞って寄る）
const RUNWAY = Object.freeze({ room: 0.44, feet: 0.88, most: 4.4, rise: 0.15, left: 0.3, stay: 0.5, zoom: 0.16 });
const KICK_SHIFT = 0.23; // kick の構図で、水平線を画面の中央より上げる割合
const GUARD = 24; // サイドカメラでGKを操作しているとき、自分から何m先のボールまでを必ず画面に入れるか
const BODY = 1.8;
const MODES = Object.freeze(['fix', 'pro', 'tv']);
const FIX = Object.freeze({ fov: 40, pitch: 0.62, near: 44, far: 92, corner: 125, span: 16.5, spanMax: 30, spanMe: 20 }); // 縦固定：画角、見下ろす角度、注視点までの距離の下限・上限・コーナーでの上限、横に入れる長さ（m）
const v = new Vector3();
const smooth = (x) => { const t = clamp(x, 0, 1); return t * t * (3 - 2 * t); };

class CameraRig {
  /** @param o {camera, follow, zoom} 設定のカメラの項目 */
  constructor(o) {
    this.set(o);
    this.cam = new PerspectiveCamera(66, 0.5, 0.15, 640);
    this.cam.rotation.order = 'YXZ';
    this.kick = Kick.makeCamera();
    this.w = 390; this.h = 780;
    this.kind = null;
    this.cur = { x: 0, y: 12, z: 60, yaw: 0, pitch: 0.2, fov: 66, shift: 0 };
    this.from = { ...this.cur };
    this.blend = 1;
    this.blendT = 0.4;
    this.shake = 0;
    this.clock = 0;
    this.pro = { x: 0, y: 0, yaw: 0, back: 10, fov: PRO.fov, on: false };
    this.tv = { x: 0, y: 0, depth: 34, turn: 0, pitch: TV.pitch, fov: TV.fov, shift: 0, attack: 0, strike: 0, lock: null, edge: 60, on: false };
    this.floor = 0; // 画面の下から、レーダーの上端までの高さ（px）
    this.roof = 0; // 画面の上から、課題の欄などの下端までの高さ（px）
    this.fix = { x: 0, y: 0, depth: 56, on: false, corner: false };
    this.keep = { x: 0, y: 0, h: 10, back: 14, feet: 0.7, yaw: 0, hold: null, on: false };
    this.cross = null; // コーナーなどの、蹴ったときの構図
    this.away = 0; // 止まった球の kick で、神足の構図から後ろへ引いている長さ（m）
    this.lifted = 0; // 引いたぶん、上げている高さ（m）
    this.still = false; // いまの kick が、止まった球か
    this.orbit = 0;
  }

  /** 視点、追い方（me：選手を中心　ball：ボールを追う）、倍率（%） */
  set({ camera, follow, zoom }) {
    this.mode = MODES.includes(camera) ? camera : MODES[0];
    this.onMe = follow !== 'ball';
    this.zoom = clamp((zoom || 100) / 100, 0.5, 2);
  }

  /** いま画面の中央に置いている場所（ピッチの座標） */
  get center() { return this.kind === 'keep' ? this.keep : this.kind === 'tv' ? this.tv : this.kind === 'fix' ? this.fix : this.pro; }

  /** 高い位置から見下ろす視点なら、注視点までの距離（m）。選手の近くから見る視点は 0 */
  get high() { return this.kind === 'tv' ? this.tv.depth : this.kind === 'fix' ? this.fix.depth : 0; }

  /** 攻める側のゴールの面までの奥行き（m）。ゴールより先だけをぼかすために使う */
  get goalDepth() { const { yaw, x, z } = this.cur; return -x * Math.sin(yaw) + (P.HL + z) * Math.cos(yaw); }

  resize(w, h) {
    this.w = w; this.h = h;
    this.cam.aspect = w / h;
    Kick.sizeCamera(this.kick, w, h);
  }

  /** 画面の下に重ねる表示（レーダー）の上端の高さ。背後の視点は、足もとがこれより上に来るように見下ろす角度を決める */
  clear(px, roof = 0) { this.floor = Math.max(0, px || 0); this.roof = Math.max(0, roof || 0); }

  /**
   * 高さ h から見下ろして、水平距離 d の地面が画面の上から f の割合に映る pitch を返す。
   * 画面の中心からのずれは tan(見下ろす角 − pitch) / tan(画角の半分) に比例するので、それを逆に解く
   */
  #tilt(h, d, f, fov) { return Math.atan2(h, d) - Math.atan((2 * f - 1) * Math.tan((fov * DEG) / 2)); }

  /** 画面の1ラジアンが何pxか */
  get px() { return this.h / 2 / Math.tan((this.cam.fov * DEG) / 2); }

  /**
   * @param kind どの構図か  @param c その構図に必要な値  @param dt 実時間
   */
  update(kind, c, dt) {
    this.clock += dt;
    const first = this.kind === null;
    if (kind !== this.kind) {
      const time = first || (this.kind === 'tv') !== (kind === 'tv') || this.kind === 'replay' || this.kind === 'goal' ? 0 : BLEND[kind];
      this.from = { ...this.cur };
      this.blend = time > 0 ? 0 : 1;
      this.blendT = Math.max(0.01, time);
      const back = this.kind === 'kick' || this.kind === 'cross'; // 蹴り終えて、ふだんの視点へ戻るところか
      if (kind === 'pro' && !back) this.pro.on = false;
      if (kind === 'fix' && !back) this.fix.on = false;
      if (kind === 'tv') this.tv.on = false;
      if (kind === 'keep') this.keep.on = false;
      this.orbit = 0;
      this.kind = kind;
    }
    const to = this[`_${kind}`](c, dt);
    if (c?.cut && this.blend === 0) this.blend = 1; // 選手が並び直した。ピッチの上を飛んでいかずに、切り替える
    if (this.blend < 1) {
      this.blend = Math.min(1, this.blend + dt / this.blendT);
      const k = this.blend * this.blend * (3 - 2 * this.blend);
      for (const n of ['x', 'y', 'z', 'pitch', 'fov', 'shift']) this.cur[n] = lerp(this.from[n], to[n], k);
      this.cur.yaw = easeAngle(this.from.yaw, to.yaw, k);
    } else Object.assign(this.cur, to);
    this.shake = Math.max(0, this.shake - dt * 1.7);
    this.#apply();
  }

  /** 今すぐ、ある構図にする（写真用） */
  pose(state) { Object.assign(this.cur, state); this.#apply(); }

  #apply() {
    const { cur, cam } = this;
    const s = this.shake * this.shake * 0.05;
    cam.position.set(cur.x, cur.y, cur.z);
    cam.rotation.set(-cur.pitch + Math.sin(this.clock * 61) * s, -cur.yaw + Math.sin(this.clock * 47 + 1) * s, Math.sin(this.clock * 39 + 2) * s * 0.5);
    cam.fov = cur.fov;
    if (Math.abs(cur.shift) > 1e-4) cam.setViewOffset(this.w, this.h, 0, cur.shift * this.h, this.w, this.h);
    else if (cam.view?.enabled) cam.clearViewOffset();
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
  }

  // ---- 構図 ----------------------------------------------------------------

  /** c: {u:{x,y,vx,vy}, b:{x,y,z}, has:ボールを持っているか, set:再開の種類, shot:自分のシュートが飛んでいるか} */
  _pro(c, dt) {
    const p = this.pro;
    const { u, b } = c;
    const half = Math.tan((PRO.fov * DEG) / 2) * (this.w / this.h);
    if (p.on && hypot(u.x - p.x, u.y - p.y) > 9) p.on = false; // 再開などで選手が移ったときは、切り替えて見せる
    // 向き：ゴールの方向を基本に、ボールが画面に入る角度を探す
    const toGoal = Math.atan2(-u.x, Math.max(9, P.HL + 9 - u.y));
    const rest = toGoal * (c.has || c.shot ? 0.72 : 0.4);
    let yaw = clamp(rest, -0.95, 0.95);
    const base = (c.has && !c.set ? PRO.back : PRO.wide) / this.zoom;
    let back = base;
    const fx = b.x - u.x;
    const fy = b.y - u.y;
    if (!c.has && this.onMe) { // 引かずに、前にあるボールのほうへ少しだけ向く
      const a = Math.atan2(fx, fy) - rest;
      yaw = clamp(rest + clamp(a, -0.6, 0.6) * (c.shot ? 0.8 : 0.6) * clamp(2.4 - Math.abs(a), 0, 1), -0.95, 0.95);
    } else if (!c.has) { // ボールが画面に入るまで、向きを変えて引く
      let best = Infinity;
      for (let i = -10; i <= 10; i++) {
        const a = i * 0.095;
        const lat = Math.abs(fx * Math.cos(a) - fy * Math.sin(a));
        const fwd = fx * Math.sin(a) + fy * Math.cos(a);
        const need = Math.max(base, lat / (half * 0.8) - fwd, 4.5 - fwd);
        const cost = (need - base) * 0.055 + Math.max(0, need - FAR_BACK) * 0.04 + Math.abs(a - rest) * 0.5 + Math.abs(a - p.yaw) * 0.3;
        if (cost < best) { best = cost; yaw = a; back = Math.min(Math.max(FAR_BACK, base), need); }
      }
    }
    // 速く走るほど画角を広げて景色を流し、シュートの瞬間はゴールへ寄る
    const fov = c.shot ? PRO.fov - 9 : PRO.fov + clamp(hypot(u.vx, u.vy) - 4.5, 0, 4) * 1.5;
    if (!p.on) { p.on = true; p.x = u.x; p.y = u.y; p.yaw = yaw; p.back = back; p.fov = fov; }
    const near = easeK(11, dt);
    p.x += (u.x + u.vx * 0.08 - p.x) * near;
    p.y += (u.y + u.vy * 0.08 - p.y) * near;
    p.yaw += (yaw - p.yaw) * easeK(c.has ? 2.6 : c.shot ? 5 : 2.0, dt);
    p.back += (back - p.back) * easeK(back > p.back ? 3.2 : 1.7, dt);
    p.fov += (fov - p.fov) * easeK(c.shot ? 6 : 2.2, dt);
    const D = p.back;
    const h = PRO.high + (D - PRO.back) * PRO.rise;
    // 足もとを画面の決まった高さに置く。低い画面でも、足もとの輪の手前のふちがレーダーの上端より上に残るほうの角度を選ぶ
    const feet = PRO.feet - clamp((D - PRO.back) / (FAR_BACK - PRO.back), 0, 1) * 0.1;
    const limit = 1 - (this.floor + 8) / this.h;
    const pitch = Math.max(this.#tilt(h, D, feet, p.fov), this.#tilt(h, Math.max(1, D - PRO.ring), limit, p.fov));
    return { x: p.x - Math.sin(p.yaw) * D, y: h, z: -(p.y - Math.cos(p.yaw) * D), yaw: p.yaw, pitch, fov: p.fov, shift: 0 };
  }

  /**
   * 攻めの構図を解く。自分・ボール・敵ゴールの両ポストがすべて画面の横幅に収まる、いちばん近いカメラの位置を、向きごとに計算して選ぶ。
   * 向きを決めれば、カメラの前後と左右は一度に解ける（どの点も |横のずれ| ≦ k × 奥行き を満たす、いちばん手前の位置）。
   * 横を向きすぎると選手が小さくなり、ゴールへ向きすぎると中継らしさがなくなるので、その釣り合いがいちばん良い向きにする（いまの向きに近いほうを少し優先して、行き来させない）。
   * @param u 自分  @param pts 必ず入れる点 [{x, y, w:横幅の半分}…]  @param goal 攻めるゴールのy（＋か−）  @param rest ふだんの向き（turn）
   * @param span 画面の横の半分、tall 画面の縦（どちらも奥行き1mあたり）  @param fixed 向きを変えずに、位置だけを解くときの向き
   * @returns {{x, y, depth, turn, body}} 画面の中心に置く場所、そこまでの距離、向き、選手の背丈（画面の高さに占める割合）
   */
  #scene(u, pts, goal, rest, span, tall, fixed = null) {
    const k = span * (1 - SCENE.side * 2);
    const dir = Math.sign(goal) || 1;
    const line = Math.atan2(-u.x * dir, Math.max(1, (goal - u.y) * dir)); // 自分からゴールの中央への向き（攻める向きが0、右が＋）
    let best = null;
    for (let i = 0; i <= (fixed === null ? SCENE.steps : 0); i++) {
      const turn = fixed ?? lerp(SCENE.from, SCENE.to, i / SCENE.steps) * dir;
      const yaw = -Math.PI / 2 + turn;
      const [sy, cy] = [Math.sin(yaw), Math.cos(yaw)];
      let lo = Infinity;
      let hi = -Infinity;
      for (const p of pts) {
        const r = p.x * cy - p.y * sy;
        const f = p.x * sy + p.y * cy;
        lo = Math.min(lo, r - (p.w ?? 0) + k * f); hi = Math.max(hi, r + (p.w ?? 0) - k * f);
      }
      const back = (lo - hi) / (2 * k); // これより手前（後ろ）に下がれば、すべて入る
      const at = (lo + hi) / 2; // そのときの左右の位置
      const mine = u.x * sy + u.y * cy;
      let depth = Math.max(SCENE.least, mine - back);
      // ゴールが自分より手前に来る向きでは、ゴールの足もとが画面の下へ外れない所まで下がる
      const front = Math.max(0, ...pts.map((p) => mine - (p.x * sy + p.y * cy)));
      const spread = (d) => { const h = d * Math.sin(TV.pitch) + 0.9; const g = Math.cos(TV.pitch); return d * g - front < 4 ? 9 : (Math.tan(Math.atan2(h, d * g - front) - TV.pitch) - Math.tan(Math.atan2(h, d * g) - TV.pitch)) / tall; };
      while (front > 3 && depth < 90 && spread(depth) > SCENE.tall) depth *= 1.06;
      const body = BODY / (tall * depth);
      const small = Math.max(0, 1 - body / SCENE.body);
      const cover = Math.max(0, SCENE.aside - (line * dir - yaw * dir)); // 自分の背中とゴールが重なりはじめる角度
      const cost = 1.5 * small * small + 0.05 * (turn - rest) ** 2 + (this.tv.on ? 0.02 * (turn - this.tv.turn) ** 2 : 0) + 1.1 * cover * cover;
      if (!best || cost < best.cost) best = { cost, turn, depth, body, x: at * cy + mine * sy, y: -at * sy + mine * cy };
    }
    return best;
  }

  /**
   * c: {u|null, b, wide, has, attack: 攻めの構図へ移る度合い0〜1（敵陣のゴール前ほど1）, duel: 奪い合いの近さ0〜1, ready: シュートを構えているか0〜1,
   *     shot: 自分のシュートが飛んでいるか, strike: 打った瞬間1→0, goal: 攻めるゴールのy, guard: 自分がGKか（守るゴールの前から、攻めてくる側を斜めに見渡す）}
   */
  _tv(c, dt) {
    const t = this.tv;
    const { u, b } = c;
    const tall = 2 * Math.tan((TV.fov * DEG) / 2);
    const half = (tall / 2) * (this.w / this.h);
    const me = u && this.onMe;
    const duel = c.shot ? 0 : c.duel ?? 0;
    const attack = u ? (c.shot || c.guard ? 1 : Math.max(c.attack ?? 0, c.ready ?? 0)) : 0;
    const near = BODY / tall / (c.wide ? TV.bench : lerp(TV.off, TV.on, c.has || c.shot ? 1 : duel)) * lerp(1, 0.88, duel);
    const gap = u ? hypot(u.x - b.x, u.y - b.y) : 0;
    let x; let y; let want;
    if (me) { // 自分の選手を追い、行く先とボールのほうへ少しだけ空ける
      want = near;
      const room = want * half; // 選手の横に見える長さ（m）
      const d = Math.max(1, gap);
      const go = Math.min(gap * 0.3, room * 0.36);
      x = u.x + ((b.x - u.x) / d) * go + clamp(u.vx * 0.12, -1, 1);
      y = u.y + ((b.y - u.y) / d) * go + clamp(u.vy * 0.15, -room * 0.24, room * 0.24) + (c.has ? room * 0.1 : 0);
    } else {
      want = c.wide ? near : clamp((Math.abs((u?.y ?? b.y) - b.y) * 0.5 + 3.4) / half, near, 84);
      const w = u ? clamp(0.5 - Math.max(0, gap - 14) * 0.012, 0.24, 0.5) : 0;
      const side = want * half * 0.78; // 両方が入りきらないときは、ボールを残す
      x = clamp((b.x * (1 - w) + (u ? u.x * w : 0)) * 0.8, -20, 20);
      y = clamp(clamp(b.y * (1 - w) + (u ? u.y * w : 0), b.y - side, b.y + side), -52, 52);
    }
    want /= this.zoom;
    const far = clamp((u?.y ?? b.y) / P.HL, -1, 1);
    const beyond = clamp((-x - 8) / 22, 0, 1); // 奥のタッチ際では、少し高くからゴール寄りに見て、背景をスタンドだけにしない
    let turn = TV.turn[0] + Math.max(0, far) * (TV.turn[1] - TV.turn[0]) - Math.max(0, -far) * TV.turn[0] + 0.24 * beyond;
    let fov = TV.fov;
    // シュートの行方：0=まだ打った選手のところ　1=ゴールの前
    const goal = c.goal ?? 0;
    const flown = c.shot ? clamp((gap - 3) / Math.max(8, Math.abs(goal - u.y) * 0.9), 0, 1) : 0;
    t.attack += (attack - t.attack) * (t.on ? easeK(attack > t.attack ? (c.ready || c.shot ? 14 : 5) : 1.8, dt) : 1);
    if (!c.shot) t.lock = null;
    if (u && t.attack > 0.002 && goal) {
      const lead = c.shot ? 1 : Math.min(1, (c.guard ? GUARD : 7) / Math.max(1, gap)); // 味方が持っているときのボールは、自分から7m先までを入れる
      const ball = c.guard && c.has ? { x: u.x * 0.4, y: u.y - Math.sign(goal) * 18, w: 6 } : { x: u.x + (b.x - u.x) * lead, y: u.y + (b.y - u.y) * lead, w: c.guard ? 1.2 : 0.4 };
      if (c.shot) { ball.x = clamp(ball.x, -11, 11); ball.y = clamp(ball.y, -P.HL - 1, P.HL + 1); } // 枠を大きく外れたボールは、追いかけすぎない
      const body = { x: u.x + u.vx * 0.12, y: u.y + u.vy * 0.12, w: c.guard ? 1.5 : lerp(0.5, -0.4, flown) };
      const posts = [{ x: P.GOAL_HW, y: goal, w: 0.3 }, { x: -P.GOAL_HW, y: goal, w: 0.3 }];
      // 飛んでいる間は、打った瞬間に決めた向きのまま、位置だけを動かす（向きまで変えると、曲がりが読みにくくなる）
      const s = this.#scene(body, c.guard ? [body, ball] : [body, ball, ...posts], c.guard ? -goal : goal, turn, half, tall, c.shot ? t.lock : null);
      if (c.shot) t.lock ??= s.turn;
      // 横に広くて選手が小さくなるときは、画角を広げて近くから見る（入る範囲は同じまま、奥行きが強調される）
      const wide = TV.fov + SCENE.wide * clamp(1 - s.body / SCENE.body, 0, 1);
      const depth = Math.max(s.depth * (tall / (2 * Math.tan((wide * DEG) / 2))), want);
      const k = t.attack;
      x = lerp(x, s.x, k); y = lerp(y, s.y, k); want = lerp(want, depth, k); turn = lerp(turn, s.turn, k); fov = lerp(fov, wide, k);
    }
    const pitch = TV.pitch + TV.lift * beyond;
    if (t.on && hypot(x - t.x, y - t.y) > 26) t.on = false;
    const fresh = !t.on;
    if (fresh) { t.on = true; t.x = x; t.y = y; t.depth = want; t.turn = turn; t.pitch = pitch; t.fov = fov; }
    const hold = t.attack > 0.02 && u; // 攻めの構図では、向き・距離・中心を同じ速さで動かす（途中で誰かが画面から外れないように）
    const s = easeK(hold ? 8 : me ? 6 : c.wide ? 3.6 : 3, dt);
    t.strike += ((c.strike ?? 0) - t.strike) * easeK((c.strike ?? 0) > t.strike ? 24 : 7, dt);
    t.x += (x - t.x) * s; t.y += (y - t.y) * s;
    t.depth += (want - t.depth) * (hold ? s : easeK(duel > 0.5 ? 2.6 : 1.5, dt));
    t.turn += (turn - t.turn) * (hold ? s : easeK(1.5, dt));
    t.fov += (fov - t.fov) * (hold ? s : easeK(3, dt));
    t.pitch += (pitch - t.pitch) * easeK(1.5, dt);
    const flat = t.depth * Math.cos(t.pitch);
    const yaw = -Math.PI / 2 + t.turn;
    const zoomed = t.fov - SCENE.snap * t.strike;
    const eye = { x: t.x - Math.sin(yaw) * flat, y: t.y - Math.cos(yaw) * flat, h: t.depth * Math.sin(t.pitch) + 0.9 };
    t.edge = (eye.x + P.HW) / Math.max(0.3, -Math.sin(yaw)); // 画面の中央で、奥のタッチラインまでの距離
    // 手前の芝が余らないように、画面をずらして、いちばん手前にいる主役（自分かボール）の足もとを決まった高さに置く。
    // どこで何を追っていても、足もとから上を攻防・ゴール・スタンドが埋め、下にはレーダーと案内の分だけが残る
    const foot = (q) => 0.5 + Math.tan(Math.atan2(eye.h, Math.max(3, (q.x - eye.x) * Math.sin(yaw) + (q.y - eye.y) * Math.cos(yaw))) - t.pitch) / Math.tan((zoomed * DEG) / 2) / 2;
    const middle = lerp(foot(t), foot({ x: 0, y: goal || t.y }), flown); // 行方を追う間は、ゴールラインを基準にする
    const both = c.guard ? 1 : me || t.attack > 0.5 ? clamp((c.shot ? 14 - gap : 16 - gap) / 7, 0, 1) : 0; // 離れたら、追っている場所だけで決める
    const low = me || t.attack > 0.5 ? lerp(middle, Math.max(foot(u), b.z < 1 ? foot(b) : 0), both) : middle;
    // ゴールが自分より手前にあるときは、その足もとも画面に残るところまで、さらに上げる
    const posts = t.attack > 0.5 && goal && !c.guard ? Math.max(foot({ x: P.GOAL_HW, y: goal }), foot({ x: -P.GOAL_HW, y: goal })) - SCENE.low : -1;
    const line = Math.min(c.wide ? TV.seat : lerp(TV.chase, TV.feet, me ? both : 1), 1 - (this.floor + 118) / this.h);
    const shift = clamp(Math.max(clamp(low - line, -0.34, 0.12), posts), -0.34, 0.45);
    t.shift += (shift - t.shift) * (fresh ? 1 : easeK(c.shot ? 6 : 8, dt));
    return { x: eye.x, y: eye.h, z: -eye.y, yaw, pitch: t.pitch, fov: zoomed, shift: t.shift };
  }

  /** 縦固定。c: {u|null（ベンチから見ている間）, b, has:ボールを持っているか, set:再開の種類} */
  _fix(c, dt) {
    const f = this.fix;
    const { u, b, has, set } = c;
    const half = Math.tan((FIX.fov * DEG) / 2) * (this.w / this.h); // 奥行き1mあたり、横に見える長さの半分
    const far = (span, near = FIX.near) => clamp(span / 2 / half, near, FIX.far) / this.zoom;
    const corner = set === 'corner';
    const me = Boolean(u) && this.onMe && !corner && set !== 'pk' && set !== 'fk';
    let depth;
    let x;
    let y;
    if (corner) { // 蹴る選手とゴール前の両方を入れる
      depth = Math.min(FIX.corner, 20.6 / half - 6);
      x = Math.sign(b.x) * Math.max(0, 36 - (depth + 6) * half);
      y = 44;
    } else if (me) { // 自分の選手をいつも真ん中に置く
      depth = far(FIX.spanMe);
      x = u.x + u.vx * 0.1; // なめらかに追うぶんの遅れを、先回りで打ち消す
      y = u.y + u.vy * 0.1 + 0.8;
    } else if (has) { // 敵陣の深くでは、サイドにいてもゴールが見えるように、中央へ寄せて少し引く
      const deep = clamp((b.y - 14) / 18, 0, 1);
      depth = set === 'pk' ? far(15, 38) : far(clamp(FIX.span + deep * (Math.abs(b.x) - 5) * 0.6, FIX.span, 26));
      const side = depth * half * 0.76;
      x = clamp(b.x * (1 - deep * 0.5), b.x - side, b.x + side);
      y = b.y + 8;
    } else if (u) { // ボールと自分の選手の間を見る。両方が入りきらないときは、ボールを残す
      depth = far(clamp(Math.abs(u.x - b.x) * 1.15 + 4, FIX.span, FIX.spanMax));
      const side = depth * half * 0.8;
      const k = depth / 58; // 縦に見える長さは距離に比例する
      x = clamp((u.x + b.x) / 2, b.x - side, b.x + side);
      y = clamp(u.y * 0.45 + b.y * 0.55 + 5, b.y - 27 * k, b.y + 13 * k);
    } else { depth = far(FIX.spanMax); x = b.x; y = b.y + 5; }
    if (!corner && !me) {
      const edge = Math.max(0, P.HW + 4.5 - depth * half); // 横の外側を映しすぎない
      x = clamp(x, -edge, edge);
      y = clamp(y, -33, 45);
    }
    if ((corner && !f.corner) || hypot(x - f.x, y - f.y) > 26) f.on = false;
    f.corner = corner;
    if (!f.on) { f.on = true; f.x = x; f.y = y; f.depth = depth; }
    const s = easeK(me ? 10 : has ? 4.2 : 3, dt);
    f.x += (x - f.x) * s; f.y += (y - f.y) * s; f.depth += (depth - f.depth) * easeK(me ? 5 : 1.6, dt);
    return { x: f.x, y: f.depth * Math.sin(FIX.pitch), z: -(f.y - f.depth * Math.cos(FIX.pitch)), yaw: 0, pitch: FIX.pitch, fov: FIX.fov, shift: 0 };
  }

  /**
   * ゴールの後ろから（自分がGK）。ボールとGKを結ぶ線の延長に立つので、シュートは画面の奥からまっすぐ向かってくるように見え、左右のずれがそのまま跳ぶ向きになる。
   * 打たれてからは、守る枠の両ポストが必ず画面に入る距離まで下がる。
   * 正面へ来た球は、体の裏に隠れないように、球が通る側へわずかに回りこんで、肩ごしに見せる。
   * c: {u:GK, b, state:'calm'|'alert'|'shot'|'feed', goal:守るゴールのy, dir:攻める向き, pass:球がGKの横を通る所（体の中心から右へ何m。分からなければ null）}
   */
  _keep(c, dt) {
    const k = this.keep;
    const { u, b, dir } = c;
    const s = KEEP[c.state];
    const flat = this.mode === 'fix'; // 縦固定を選んでいるときは、向きをあまり変えず、少し高くから見る
    const from = { x: u.x * 0.75, y: lerp(u.y, c.goal, 0.35) }; // GKとゴールの間を軸にする
    const ahead = Math.max(5, (b.y - from.y) * dir);
    const low = c.state === 'shot' || c.state === 'drill';
    const limit = flat && !low ? s.turn * 0.6 : s.turn;
    let yaw = c.state === 'feed' ? clamp(-u.x * 0.012, -s.turn, s.turn) : clamp(Math.atan2((b.x - from.x) * dir, ahead), -limit, limit);
    if (c.state === 'shot') { // 飛んでいる間は、打たれた瞬間の向きのまま。正面へ来た球のときだけ、少し回りこむ
      k.hold ??= k.on ? k.yaw : yaw;
      yaw = k.hold - (c.pass == null ? 0 : (c.pass * dir < 0 ? -1 : 1) * KEEP.aside * clamp((1.5 - Math.abs(c.pass)) / 0.6, 0, 1));
    } else k.hold = null;
    const half = Math.tan((KEEP.fov * DEG) / 2) * (this.w / this.h) * (1 - KEEP.side * 2);
    const face = yaw + (dir > 0 ? 0 : Math.PI);
    const [sy, cy] = [Math.sin(face), Math.cos(face)];
    // 画面の横に入れる点が、すべて収まるいちばん近い距離と、左右の中心
    const pts = [{ x: u.x, y: u.y, w: 0.7 }];
    if (low || c.state === 'alert') pts.push({ x: P.GOAL_HW, y: c.goal, w: 0.25 }, { x: -P.GOAL_HW, y: c.goal, w: 0.25 });
    if (c.state !== 'feed') { const l = Math.min(1, (low ? 40 : 26) / Math.max(1, hypot(b.x - u.x, b.y - u.y))); pts.push({ x: u.x + (b.x - u.x) * l, y: u.y + (b.y - u.y) * l, w: 0.6 }); }
    let lo = Infinity;
    let hi = -Infinity;
    for (const p of pts) {
      const r = (p.x - u.x) * cy - (p.y - u.y) * sy;
      const f = (p.x - u.x) * sy + (p.y - u.y) * cy;
      lo = Math.min(lo, r - p.w + half * f); hi = Math.max(hi, r + p.w - half * f);
    }
    const back = clamp(Math.max(s.back / this.zoom, (hi - lo) / (2 * half)), 6, 22);
    // 余裕のあるときは、主役のGKを真ん中寄りに残す
    const room = Math.max(0, half * back - (hi - lo) / 2);
    const mid = (lo + hi) / 2;
    // 真横のボール（コーナーなど）は、いちばん下がっても入らない。そのとき、自分まで画面の外へ追いやらない（ボールの向きは、画面の端の矢印で分かる）
    const most = c.state === 'alert' ? (KEEP.stay * half * back) / (1 - KEEP.side * 2) : Infinity;
    const at = clamp(clamp(0, mid - room, mid + room), -most, most);
    const x = u.x + at * cy;
    const y = u.y - at * sy;
    const h = s.h * (flat && !low ? 1.12 : 1);
    if (!k.on || hypot(x - k.x, y - k.y) > 16) Object.assign(k, { on: true, x, y, h, back, feet: s.feet, yaw });
    const fast = c.state === 'shot';
    const e = easeK(fast ? 7 : 3.6, dt);
    k.x += (x - k.x) * easeK(fast ? 7 : 6, dt); k.y += (y - k.y) * easeK(fast ? 7 : 6, dt);
    k.h += (h - k.h) * (fast ? e : easeK(2.6, dt)); k.back += (back - k.back) * (fast ? e : easeK(3, dt));
    k.feet += (s.feet - k.feet) * e;
    k.yaw += (yaw - k.yaw) * easeK(fast ? 5 : 2.8, dt);
    const feet = Math.min(k.feet, 1 - (this.floor + 96) / this.h); // 足もとが、レーダーと案内の上に残るように
    const pitch = this.#tilt(k.h, k.back, feet, KEEP.fov);
    const see = k.yaw + (dir > 0 ? 0 : Math.PI);
    return { x: k.x - Math.sin(see) * k.back, y: k.h, z: -(k.y - Math.cos(see) * k.back), yaw: see, pitch, fov: KEEP.fov, shift: 0 };
  }

  /** c: {b, dir, aiming, t, mark, run} 神足の構図。構えている間は手持ちのようにわずかに揺れ、飛んでいる間はボールを追う。mark（助走を始める所）と run（助走の進み具合 0〜1）は、止まった球のときだけ */
  _kick(c, dt) {
    const k = this.kick;
    const q = toKick(c.b, c.dir);
    if (c.aiming) { k.adv = 0; Kick.aimCamera(k, { x: q.x, z: Math.min(-1.5, q.z) }, { x: 0, z: 0 }, c.t); } else if (k.from) Kick.followBall(k, q, dt);
    if (c.aiming) {
      this.still = Boolean(c.mark);
      // 助走を始める所に立つ選手が、頭から足まで画面に収まるまで引いておき、走りこむのに合わせて寄る。縦長の画面では横の幅、横に広い画面では足もとの高さで決まる
      this.away = 0;
      if (this.still) {
        const low = ((RUNWAY.feet - 0.5 + KICK_SHIFT) * this.h) / k.f; // 足もとを置く高さの、水平線からの傾き
        const beside = ((Math.abs(c.mark[1]) + RUNWAY.room) * k.f) / (this.w / 2);
        const below = (k.y - RUNWAY.rise * (3.6 + c.mark[0])) / (low - RUNWAY.rise);
        this.away = clamp(Math.max(beside, below) - c.mark[0] - 3.6, 0, RUNWAY.most) * lerp(1, RUNWAY.left, smooth(c.run ?? 0));
      }
      this.lifted = this.away * RUNWAY.rise;
    } else if (this.still) this.away += (k.adv + RUNWAY.stay - this.away) * easeK(6, dt);
    const zoom = this.still && !c.aiming ? 1 - RUNWAY.zoom * clamp(k.adv / 5.5, 0, 1) : 1;
    return { x: (k.x - k.ux * this.away) * c.dir, y: k.y + this.lifted, z: -(k.z - k.uz * this.away + P.HL) * c.dir, yaw: Math.atan2(k.ux * c.dir, k.uz * c.dir), pitch: 0, fov: (2 * Math.atan((this.h / 2 / k.f) * zoom)) / DEG, shift: KICK_SHIFT };
  }

  /**
   * コーナーなど。ボールと、ゴール前の競り合う範囲の真ん中を結ぶ線の後ろに立つ。範囲の角がすべて横に収まるまで、画角を広げる。
   * 蹴ったあとは、ボールの行方が見えるように、その場から動かない。c: {b, dir:攻める向き, aiming:まだ蹴っていないか, spot?:{x, y} 蹴る人が助走を始める所}
   */
  _cross(c) {
    if (!c.aiming && this.cross) return this.cross;
    const box = [[-CROSS.wide, P.HL], [CROSS.wide, P.HL], [-CROSS.wide, P.HL - CROSS.deep], [CROSS.wide, P.HL - CROSS.deep]].map(([x, y]) => [x * c.dir, y * c.dir]);
    // 助走を始める所に立つ選手が、頭から足まで入る、いちばん近い所から見る
    for (let k = 0; k <= 1.001; k += 0.1) {
      const view = this.#crossFrom(c, box, k);
      this.cross = view.cam;
      if (view.fits) break;
    }
    return this.cross;
  }

  /** cross の構図を、k（0=いちばん近い、1=いちばん遠い）の距離で解く。fits は、蹴る人の足もとと、ゴール前の選手の頭が、どちらも入っているか */
  #crossFrom({ b, dir, spot = null }, box, k) {
    const back = lerp(CROSS.back, CROSS.far, k);
    const high = back * CROSS.slope;
    const from = (yaw, off) => [b.x - Math.sin(yaw) * back + Math.cos(yaw) * off, b.y - Math.cos(yaw) * back - Math.sin(yaw) * off]; // off は、右へずらす長さ
    let yaw = Math.atan2(-b.x, (P.HL - CROSS.deep / 2) * dir - b.y);
    let [off, fov, deep, wide] = [0, CROSS.most, back, 0]; // deep と wide は、蹴る人までの奥行きと、画面の横からはみ出す長さ
    for (let i = 0; i < 4; i++) {
      const [x, y] = from(yaw, off);
      const see = box.map(([qx, qy]) => angDiff(Math.atan2(qx - x, qy - y), yaw)); // 正面から右へ何rad
      const turn = (Math.min(...see) + Math.max(...see)) / 2;
      yaw += turn;
      fov = clamp((2 * Math.atan(Math.tan(Math.max(...see) - turn) / (1 - CROSS.side * 2) / (this.w / this.h))) / DEG, CROSS.least, CROSS.most);
      if (!spot) continue;
      const half = Math.tan((fov * DEG) / 2) * (this.w / this.h); // 奥行き1mあたりの、画面の横幅の半分
      const [dx, dy] = [spot.x - b.x, spot.y - b.y];
      deep = back + dx * Math.sin(yaw) + dy * Math.cos(yaw);
      const beside = dx * Math.cos(yaw) - dy * Math.sin(yaw);
      // 横からはみ出すぶんだけ、蹴る人の側へずれる。ボールが画面の端へ寄りすぎない所まで
      const over = Math.abs(beside) + CROSS.room - deep * half;
      off = Math.sign(beside) * clamp(over, 0, CROSS.lean * back * half);
      wide = over - Math.abs(off);
    }
    const [x, y] = from(yaw, off);
    const low = (ground, pitch) => 0.5 + Math.tan(Math.atan2(high, ground) - pitch) / Math.tan((fov * DEG) / 2) / 2; // 奥行き ground の芝が映る高さ
    const head = Math.atan2(high - BODY, Math.max(...box.map(([qx, qy]) => hypot(qx - x, qy - y))));
    const top = (pitch) => (0.5 + Math.tan(head - pitch) / Math.tan((fov * DEG) / 2) / 2) * this.h;
    let ball = CROSS.ball;
    let pitch = this.#tilt(high, back, ball, fov);
    const tilt = (step) => { ball += step; pitch = this.#tilt(high, back, ball, fov); };
    while (spot && low(deep, pitch) > CROSS.feet && ball > CROSS.rise) tilt(-0.01); // 足もとが、案内とボタンより上に来るまで見下ろす
    while (top(pitch) < this.roof && ball < CROSS.low) tilt(0.01); // ゴール前の選手の頭が、画面の上の欄に隠れるなら、出てくるまで見上げる
    return { cam: { x, y: high, z: -y, yaw, pitch, fov, shift: 0 }, fits: !spot || (wide < 0.01 && low(deep, pitch) <= CROSS.feet + 0.006) };
  }

  /** 他の選手が蹴るPK。蹴る選手の後ろから見る。c: {x, y, dir} */
  _spot(c) {
    const s = c.dir > 0 ? 0 : Math.PI;
    const side = c.side ?? 1;
    return { x: c.x + 1 * side * c.dir, y: 3.5, z: -(c.y - 10.2 * c.dir), yaw: s - 0.1 * side, pitch: 0.08, fov: 61, shift: 0 };
  }

  /** 得点した選手を正面から回り込んで写す。c: {x, y, face} */
  _goal(c, dt) {
    this.orbit += dt * 0.26;
    const a = c.side * (0.55 + this.orbit);
    const d = 5.4 - Math.min(1.1, this.orbit * 1.6);
    // 選手はスタンドへ向かって喜ぶので、ピッチの内側から背景に客席を入れる
    const yaw = (c.y > 0 ? 0 : Math.PI) + a * 0.7;
    return { x: c.x - Math.sin(yaw) * d, y: 1.35, z: -(c.y - Math.cos(yaw) * d), yaw, pitch: -0.05, fov: 46, shift: 0.02 };
  }

  /** 試合前とハーフタイム：場内をゆっくり見渡す */
  _tour() {
    const a = this.clock * 0.05;
    return { x: 30 * Math.cos(a * 1.3) + 4, y: 11 + 2 * Math.sin(a), z: 44 + 6 * Math.sin(a * 0.8), yaw: -0.42 * Math.cos(a * 1.3), pitch: 0.1, fov: 62, shift: 0 };
  }

  /** c: {b, me, side:±1（決まったゴール）, type:0〜2, k:0〜1} */
  _replay(c, dt) {
    const { b, me, side } = c;
    const q = this.rp ??= { x: b.x, y: b.y, z: 1 };
    const s = easeK(7, dt);
    q.x += (b.x - q.x) * s; q.y += (b.y - q.y) * s; q.z += (b.z + 0.7 - q.z) * s;
    let x; let y; let z; let fov;
    if (c.type === 0) { x = (me?.x ?? 0) * 0.3 + (b.x > 0 ? -1.4 : 1.4); y = side * (P.HL + 4.3); z = 3.1; fov = 58; } // ゴールの後ろ
    else if (c.type === 1) { x = (me && me.x < 0 ? -1 : 1) * 21; y = side * (P.HL - 9 + c.k * 4); z = 1.5; fov = 44; } // 低い位置から横
    else { x = q.x * 0.6 + 7; y = q.y - side * 15; z = 6.2; fov = 50; } // 蹴った側の後ろ上
    const dx = q.x - x;
    const dy = q.y - y;
    const d = Math.max(3, hypot(dx, dy));
    const wide = clamp(15 / d, 0.75, 1.5);
    return { x, y: z, z: -y, yaw: Math.atan2(dx, dy), pitch: Math.atan2(z - q.z, d), fov: clamp(fov * wide, 30, 72), shift: 0 };
  }

  // ---- 画面と場所の行き来 --------------------------------------------------------

  /** 試合の座標 → 画面px。カメラの後ろなら null */
  project(x, y, z = 0) {
    v.set(x, z, -y).applyMatrix4(this.cam.matrixWorldInverse);
    const depth = -v.z;
    if (depth < 0.2) return null;
    v.applyMatrix4(this.cam.projectionMatrix);
    return { x: (v.x * 0.5 + 0.5) * this.w, y: (0.5 - v.y * 0.5) * this.h, s: this.px / depth, depth };
  }

  /** 画面の点から伸ばした光線の向き（3D空間） */
  ray(sx, sy) {
    v.set((sx / this.w) * 2 - 1, 1 - (sy / this.h) * 2, 0.5).unproject(this.cam).sub(this.cam.position).normalize();
    return { x: v.x, y: v.y, z: v.z };
  }

  /** 画面の点が指す地面（高さh）。空を指していれば null */
  ground(sx, sy, h = 0) {
    const r = this.ray(sx, sy);
    const c = this.cam.position;
    const k = (h - c.y) / r.y;
    if (!(k > 0) || !Number.isFinite(k)) return null;
    return { x: c.x + r.x * k, y: -(c.z + r.z * k) };
  }

  /** スティックの向き（画面の右・上）を、ピッチの向きへ直す */
  mapMove(m) {
    const { yaw } = this.cur;
    const f = { x: Math.sin(yaw), y: Math.cos(yaw) };
    const r = { x: Math.cos(yaw), y: -Math.sin(yaw) };
    return { x: r.x * m.x + f.x * m.y, y: r.y * m.x + f.y * m.y };
  }

  /**
   * mapMove の逆。ピッチの d の向きへ走るには、スティックを画面のどちらへ倒すか（画面の右・上）。
   * 斜めから見下ろすと奥行きが縮んで見えるので、画面に見えている向き（project の差）とは違う
   */
  stickFor(d) {
    const { yaw } = this.cur;
    return { x: d.x * Math.cos(yaw) - d.y * Math.sin(yaw), y: d.x * Math.sin(yaw) + d.y * Math.cos(yaw) };
  }

  /** ボールから画面の (dx, dy) へはじいたとき、ピッチの上ではどの向きか。画面に見えている相手へそのまま向かう */
  mapFlick(b, dx, dy) {
    const l = Math.hypot(dx, dy) || 1;
    const q = this.project(b.x, b.y, 0);
    const flat = this.mapMove({ x: dx / l, y: -dy / l });
    if (!q) return flat;
    const at = (n) => this.ground(q.x + (dx / l) * n, q.y + (dy / l) * n);
    const g = at(3) ?? at(1);
    if (!g) return flat;
    const gx = g.x - b.x;
    const gy = g.y - b.y;
    const d = hypot(gx, gy);
    return d > 1e-5 ? { x: gx / d, y: gy / d } : flat;
  }

  /** フリックの向きが指すゴールライン上の x（神足の座標）。構えている間は神足の計算をそのまま使う */
  aimAt(b, dir, dx, dy) {
    const q = toKick(b, dir);
    if (this.kind === 'kick') return Kick.aimFromScreen(this.kick, { x: q.x, y: q.y, z: q.z }, dx, dy);
    const s = this.project(b.x, b.y, b.z + 0.11);
    const g = this.project(0, P.HL * dir, 1);
    if (!s || !g || dy >= 0) return 0;
    const t = (g.y - s.y) / dy;
    const r = this.ray(s.x + t * dx * 0.72, g.y);
    const c = this.cam.position;
    const k = (-P.HL * dir - c.z) / r.z;
    return k > 0 ? clamp((c.x + r.x * k) * dir, -16, 16) : 0;
  }
}
Object.assign($out, { CameraRig });
},

'js/player/mesh-kit.js': ($out) => {
Object.assign($out, { spline, seeded });
// 形を作る共通の道具。頂点の計算だけを受け持ち、THREE は引数でもらう。

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const mix = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const bell = (x, at, width) => Math.exp(-(((x - at) / width) ** 2));

/**
 * [[x, y], ...] の点を順に通る、なめらかな曲線を作る（x は小さい順）。点と点の間で行きすぎないので、並べた点のとおりの形になる。
 * 点ごとに傾きを0にしないので、鼻すじや生え際のような長い斜面が、段に見えない
 */
function spline(points) {
  const n = points.length;
  const slope = points.slice(1).map(([x, y], i) => (y - points[i][1]) / (x - points[i][0]));
  const lean = points.map((_, i) => {
    if (i === 0) return slope[0];
    if (i === n - 1) return slope[n - 2];
    const [a, b] = [slope[i - 1], slope[i]];
    if (a * b <= 0) return 0; // 山と谷では、ちょうど水平にする
    const [l, r] = [points[i][0] - points[i - 1][0], points[i + 1][0] - points[i][0]];
    return (3 * (l + r)) / ((2 * r + l) / a + (r + 2 * l) / b);
  });
  return (x) => {
    if (x <= points[0][0]) return points[0][1];
    if (x >= points[n - 1][0]) return points[n - 1][1];
    let i = 0;
    while (x > points[i + 1][0]) i++;
    const w = points[i + 1][0] - points[i][0];
    const t = (x - points[i][0]) / w;
    const [t2, t3] = [t * t, t * t * t];
    return (2 * t3 - 3 * t2 + 1) * points[i][1] + (t3 - 2 * t2 + t) * w * lean[i] + (3 * t2 - 2 * t3) * points[i + 1][1] + (t3 - t2) * w * lean[i + 1];
  };
}

/** いつも同じ並びになる乱数（髪の毛先のばらつき用。試合の乱数とは別物） */
function seeded(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), s | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 頂点と面をためて、最後に1つの BufferGeometry にする */
class MeshBuilder {
  /** @param shaded 頂点ごとの明るさ（1=そのまま、小さいほど暗い）を持たせるか  @param veiled 頂点ごとの濃さ（毛先を透かすのに使う）も持たせるか  @param combed 頂点ごとの毛の向き（絵の縦が伸びる向き）も持たせるか */
  constructor({ shaded = false, veiled = false, combed = false } = {}) { this.combed = combed; this.pos = []; this.uv = []; this.idx = []; this.seams = []; this.col = shaded || veiled ? [] : null; this.veiled = veiled; }

  get count() { return this.pos.length / 3; }

  /** @param light 明るさ。色の3つの成分を別々に決めたいときは [赤, 緑, 青] */
  vertex(x, y, z, u, v, light = 1, solid = 1) {
    this.pos.push(x, y, z);
    this.uv.push(u, v);
    if (Array.isArray(light)) this.col?.push(...light);
    else this.col?.push(light ** 0.86, light, light ** 1.14); // 暗い所ほど赤みを残す（金髪の影が緑に濁らない）
    if (this.veiled) this.col.push(solid);
    return this.count - 1;
  }

  /** cols×rows の格子を張る。point(u, v) は [x, y, z, 絵の横, 絵の縦, 明るさ, 濃さ] を返す（後ろの4つは省ける）。u の両端は同じ場所なので、つなぎ目の法線をそろえる */
  grid(cols, rows, point, keep = null) {
    const base = this.count;
    for (let r = 0; r <= rows; r++) {
      for (let c = 0; c <= cols; c++) {
        const u = c / cols;
        const v = r / rows;
        const p = point(u, v);
        this.vertex(p[0], p[1], p[2], p[3] ?? u, p[4] ?? v, p[5] ?? 1, p[6] ?? 1);
      }
      this.seams.push([base + r * (cols + 1), base + r * (cols + 1) + cols]);
    }
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (keep && !keep((c + 0.5) / cols, (r + 0.5) / rows)) continue;
        const a = base + r * (cols + 1) + c;
        const b = a + cols + 1;
        this.idx.push(a, a + 1, b, a + 1, b + 1, b);
      }
    }
    return this;
  }

  /**
   * 1つの面の中で、絵の場所が大きく飛ぶ所を直す。直した場所を持つ点を足して、その面だけを張り替える（そのままだと、離れた絵が1枚の面に縮んで入り、すじやぎざぎざになる）
   * @param first idx の、ここから後ろの面を調べる
   * @param pick (直す点, 面の3点) => その面で使う [絵の横, 縦]。直さなくてよければ null
   */
  repin(first, pick) {
    const { idx, pos, uv, col } = this;
    const n = this.veiled ? 4 : 3;
    const twin = new Map();
    for (let i = first; i < idx.length; i += 3) {
      const face = [idx[i], idx[i + 1], idx[i + 2]];
      for (let k = 0; k < 3; k++) {
        const a = face[k];
        const at = pick(a, face);
        if (!at) continue;
        const key = `${a}|${at[0].toFixed(4)}|${at[1].toFixed(4)}`;
        if (!twin.has(key)) {
          twin.set(key, this.count);
          this.seams.push([a, this.count]);
          pos.push(pos[a * 3], pos[a * 3 + 1], pos[a * 3 + 2]);
          uv.push(...at);
          col?.push(...col.slice(a * n, a * n + n));
        }
        idx[i + k] = twin.get(key);
      }
    }
  }

  /** 頂点ごとの、絵の縦が伸びる向き（毛の流れ） */
  flows() {
    const { pos, uv, idx } = this;
    const out = new Float32Array(pos.length);
    for (let i = 0; i < idx.length; i += 3) {
      const [a, b, c] = [idx[i], idx[i + 1], idx[i + 2]];
      const [u1, u2] = [uv[b * 2] - uv[a * 2], uv[c * 2] - uv[a * 2]];
      const sign = Math.sign(u1 * (uv[c * 2 + 1] - uv[a * 2 + 1]) - u2 * (uv[b * 2 + 1] - uv[a * 2 + 1]));
      for (let k = 0; k < 3; k++) {
        const v = sign * ((pos[c * 3 + k] - pos[a * 3 + k]) * u1 - (pos[b * 3 + k] - pos[a * 3 + k]) * u2);
        out[a * 3 + k] += v; out[b * 3 + k] += v; out[c * 3 + k] += v;
      }
    }
    for (const [a, b] of this.seams) for (let k = 0; k < 3; k++) out[a * 3 + k] = out[b * 3 + k] = out[a * 3 + k] + out[b * 3 + k];
    for (let i = 0; i < out.length; i += 3) {
      const l = Math.hypot(out[i], out[i + 1], out[i + 2]);
      if (l > 0) for (let k = 0; k < 3; k++) out[i + k] /= l;
      else out[i + 1] = -1;
    }
    return out;
  }

  build(THREE) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    if (this.col) g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, this.veiled ? 4 : 3));
    if (this.combed) g.setAttribute('flow', new THREE.BufferAttribute(this.flows(), 3));
    g.setIndex(this.idx);
    g.computeVertexNormals();
    const n = g.attributes.normal;
    for (const [a, b] of this.seams) {
      const x = n.getX(a) + n.getX(b);
      const y = n.getY(a) + n.getY(b);
      const z = n.getZ(a) + n.getZ(b);
      const l = Math.hypot(x, y, z) || 1;
      n.setXYZ(a, x / l, y / l, z / l);
      n.setXYZ(b, x / l, y / l, z / l);
    }
    return g;
  }
}
Object.assign($out, { clamp, mix, smooth, bell, MeshBuilder });
},

'js/player/atlas-3d.js': ($out) => {
Object.assign($out, { tileUV, paintAtlas });
// 体に貼る絵を1枚にまとめる。シャツ・袖・パンツ・ソックスはユニフォームの絵（createKitTextures の結果など）から写し、
// 肌・スパイク・手袋の色を足す。1枚にすると、選手1人の体を1回の描画で済ませられる。
const { clamp } = $use('js/player/mesh-kit.js');

const SIZE = 512;
const PAD = 5; // となりの絵の色がにじまないように、まわりに同じ絵の続きを描いておく幅
/** [左, 上, 幅, 高さ]（512四方のとき）。袖は1枚で、右袖は左右を裏返して貼る（どのクラブでも左右対称になる） */
const TILES = Object.freeze({
  shirt: [0, 0, 512, 256],
  sleeve: [0, 256, 256, 128], shorts: [256, 256, 128, 128], shortsLeg: [384, 256, 128, 128],
  socks: [0, 384, 128, 128], boots: [128, 384, 128, 128], skin: [256, 384, 128, 128], glove: [384, 384, 128, 128],
});

/** 部品のUV（u は横に1周、v は下が0）を、1枚の絵の中の位置に直す */
function tileUV(name, u, v) {
  const [x, y, w, h] = TILES[name];
  return [(x + PAD + clamp(u, 0, 1) * (w - PAD * 2)) / SIZE, 1 - (y + PAD + (1 - clamp(v, 0, 1)) * (h - PAD * 2)) / SIZE];
}

const image = (t) => t?.image ?? null;

/** 1まいの絵を枠に描く。左右は1周してつながるので、はみ出しには反対側の続きを描く */
function put(c, name, k, source, color) {
  const [x, y, w, h] = TILES[name].map((n) => n * k);
  const p = PAD * k;
  c.save();
  c.beginPath(); c.rect(x, y, w, h); c.clip();
  c.fillStyle = color ?? '#ffffff';
  c.fillRect(x, y, w, h);
  if (source) {
    const iw = w - p * 2;
    const ih = h - p * 2;
    // 上下のはみ出しは、端の1行を引きのばす
    for (const dx of [-iw, iw, 0]) {
      c.drawImage(source, 0, 0, source.width, 1, x + p + dx, y, iw, p + 1);
      c.drawImage(source, 0, source.height - 1, source.width, 1, x + p + dx, y + h - p - 1, iw, p + 1);
      c.drawImage(source, x + p + dx, y + p, iw, ih);
    }
  }
  c.restore();
}

function paintSkin(c, k, color) {
  const [x, y, w, h] = TILES.skin.map((n) => n * k);
  c.fillStyle = color;
  c.fillRect(x, y, w, h);
}

function paintBoots(c, k, color) {
  const [x, y, w, h] = TILES.boots.map((n) => n * k);
  const n = parseInt(color.slice(1), 16);
  const light = ((n >> 16) & 255) * 0.3 + ((n >> 8) & 255) * 0.59 + (n & 255) * 0.11;
  const mark = light > 120 ? '#15171c' : '#f2f3ee';
  c.save();
  c.beginPath(); c.rect(x, y, w, h); c.clip();
  c.fillStyle = color; c.fillRect(x, y, w, h);
  c.fillStyle = mark; // 側面の線と、はき口
  for (const u of [0.36, 0.46]) { c.beginPath(); c.moveTo(x + w * u, y + h * 0.72); c.lineTo(x + w * (u + 0.05), y + h * 0.72); c.lineTo(x + w * (u + 0.13), y + h * 0.3); c.lineTo(x + w * (u + 0.08), y + h * 0.3); c.fill(); }
  c.fillRect(x, y, w * 0.42, h * 0.1);
  c.fillStyle = '#1a1c21'; c.fillRect(x, y + h * 0.78, w, h * 0.22); // 底
  c.restore();
}

/**
 * @param o {kit: ユニフォームの絵（無い部分は colors の色）, skin: 肌の色, boots: 靴の色, scale: 1 | 2 | 4}
 * @param canvas 使い回す Canvas（省くと新しく作る）
 */
function paintAtlas({ kit, skin, boots, glove = '#eef0ea', scale = 1 }, canvas = document.createElement('canvas')) {
  const size = SIZE * scale;
  if (canvas.width !== size) { canvas.width = size; canvas.height = size; }
  const c = canvas.getContext('2d');
  const col = kit?.colors ?? {};
  c.imageSmoothingQuality = 'high';
  put(c, 'shirt', scale, image(kit?.shirt), col.shirt ?? '#f4f4f0');
  put(c, 'sleeve', scale, image(kit?.sleeve), col.sleeve ?? col.shirt ?? '#f4f4f0');
  put(c, 'shorts', scale, image(kit?.shorts), col.shorts ?? '#15171a');
  put(c, 'shortsLeg', scale, image(kit?.shortsLeg ?? kit?.shorts), col.shorts ?? '#15171a');
  put(c, 'socks', scale, image(kit?.socks), col.socks ?? '#f4f4f0');
  paintBoots(c, scale, boots);
  paintSkin(c, scale, skin);
  const [x, y, w, h] = TILES.glove.map((n) => n * scale);
  c.fillStyle = glove; c.fillRect(x, y, w, h);
  return canvas;
}
Object.assign($out, { PAD, TILES });
},

'js/player/rig-3d.js': ($out) => {
Object.assign($out, { armGap });
// 選手の骨組み。関節はすべて「付け根」を原点にした THREE.Group で、子は下（−Y）へ向けて置く。
//
//   root ─ hips ─┬─ torso ─┬─ head
//                │          ├─ armL（肩）─ foreL（ひじ）
//                │          └─ armR（肩）─ foreR（ひじ）
//                ├─ legL（股）─ shinL（ひざ）─ footL（足首）
//                └─ legR（股）─ shinR（ひざ）─ footR（足首）
//
// 肩・ひじ・股・ひざには「半分だけ回る関節の球」（shL・elL・hpL・knL など）を重ねてある。体の表面
// （body-3d.js）は、付け根→球→先へなめらかに受け渡されるので、大きく曲げても外れたり、やせたりしない。
// 約束：足の裏が y=0、正面は +Z、選手の左手側が +X。単位は身長178cmのときのメートル（ほかの身長は全体を拡大縮小する）。
// 前へ振る向きは rotation.x のマイナス、横へ開く向きは rotation.z の外側（左は＋、右は−）。

const BASE_HEIGHT = 178;
const RIG = Object.freeze({
  hips: 0.93, // 腰の関節の高さ
  spine: 0.09, // 腰から背骨の付け根まで
  shoulder: Object.freeze([0.154, 0.376, -0.012]), // 背骨の付け根から見た左肩
  neck: Object.freeze([0, 0.44, -0.001]), // 背骨の付け根から見た頭の付け根
  hip: Object.freeze([0.08, -0.03, 0]), // 腰から見た左の股関節
  upperArm: 0.272, foreArm: 0.248, hand: 0.318, // 肩→ひじ、ひじ→手首、ひじ→手のひら
  thigh: 0.43, shin: 0.39, ankle: 0.08, // 股→ひざ、ひざ→足首、足首→地面
  bindArm: 0.6, // 体の表面を作るときの、腕の開き（rad）
});

/** 骨の番号。body-3d.js の頂点の重みが使う */
const BONE = Object.freeze({ hips: 0, torso: 1, head: 2, shL: 3, armL: 4, elL: 5, foreL: 6, shR: 7, armR: 8, elR: 9, foreR: 10, hpL: 11, legL: 12, knL: 13, shinL: 14, footL: 15, hpR: 16, legR: 17, knR: 18, shinR: 19, footR: 20 });
const BONES = 21;

/** 関節の角度の並び（motion.js が作り、Rig.set が読む） */
const J = Object.freeze({
  rootX: 0, rootZ: 1, twist: 2, hipsX: 3, hipsZ: 4, torsoX: 5, torsoY: 6, torsoZ: 7, headX: 8, headY: 9,
  hipL: 10, hipLz: 11, hipLy: 12, kneeL: 13, ankL: 14, hipR: 15, hipRz: 16, hipRy: 17, kneeR: 18, ankR: 19,
  armL: 20, armLz: 21, elL: 22, armR: 23, armRz: 24, elR: 25,
  foreL: 26, foreR: 27, shrug: 28, // 前腕の内向き（左右とも内が＋）、肩の上がり下がり（m）
});
const JOINTS = 29;

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const ramp = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

/** 可動域（rad）。人の関節が曲がる範囲の外へは、どんな姿勢を頼まれても動かさない */
const LIMIT = Object.freeze({ armFront: -3.05, armBack: 1.05, armIn: -0.42, armOut: 1.5, elbow: -2.35, foreTurn: 1.1, hipFront: -2.1, hipBack: 0.75, hipIn: -0.4, hipOut: 0.85, hipTurn: 1.3, knee: 2.45, toeDown: 0.95, toeUp: -0.55, bend: 0.8, turn: 0.7, side: 0.5, nod: 0.75, look: 1.2 });

/** 胴の太さ [背骨の付け根からの高さ, 横の半径, 前後の半径]。腕がめり込まないかを調べるときに使う */
const TRUNK = Object.freeze([[-0.41, 0.184, 0.112], [-0.2, 0.172, 0.128], [-0.13, 0.166, 0.13], [-0.03, 0.15, 0.118], [0.05, 0.141, 0.104], [0.19, 0.152, 0.111], [0.29, 0.163, 0.118], [0.35, 0.147, 0.108], [0.44, 0.095, 0.082]]);
function trunk(y) {
  if (y <= TRUNK[0][0]) return null;
  for (let i = 1; i < TRUNK.length; i++) {
    const b = TRUNK[i];
    if (y > b[0]) continue;
    const a = TRUNK[i - 1];
    const t = (y - a[0]) / (b[0] - a[0]);
    return [a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  }
  return null;
}

/**
 * 腕の線（ひじ・前腕・手）が、胴からどれだけ離れているか。0未満ならめり込んでいる。
 * @param x 前後の振り  @param z 外への開き（左右とも外が＋）  @param el ひじの曲げ  @param wide 肩幅の倍率  @param girth 胴の太さの倍率
 * @param turn 前腕の内向き
 */
function armGap(x, z, el, wide = 1, girth = 1, turn = 0) {
  const [cx, sx, cz, sz] = [Math.cos(x), Math.sin(x), Math.cos(z), Math.sin(z)];
  const [ce, se] = [Math.cos(el), Math.sin(el)];
  const [ct, st] = [Math.cos(turn), Math.sin(turn)];
  let worst = Infinity;
  for (const [u, f, r] of [[0.2, 0, 0.03], [RIG.upperArm, 0, 0.036], [RIG.upperArm, 0.12, 0.036], [RIG.upperArm, 0.23, 0.03], [RIG.upperArm, 0.32, 0.03]]) {
    // 腕の座標（下が−Y）で点を出してから、肩の回転 Rx(x)・Rz(z) をかける
    const ly = -u - f * ce;
    const lz = -f * se * ct;
    const lx = f * se * st;
    const px = lx * cz - ly * sz;
    const ay = lx * sz + ly * cz;
    const py = ay * cx - lz * sx + RIG.shoulder[1];
    const pz = ay * sx + lz * cx + RIG.shoulder[2];
    const t = trunk(py);
    if (!t) continue;
    const qx = px + RIG.shoulder[0] * wide;
    const [rx, rz] = [t[0] * girth + r, t[1] * girth + r];
    const k = Math.hypot(qx / rx, pz / rz);
    worst = Math.min(worst, (k - 1) * Math.min(rx, rz));
  }
  return worst;
}

/** 腕が胴に入らない、いちばん小さい開き */
function clearArm(x, z, el, wide, girth, turn) {
  if (armGap(x, z, el, wide, girth, turn) >= 0) return z;
  let lo = z;
  let hi = Math.max(z, 0) + 0.7;
  if (armGap(x, hi, el, wide, girth, turn) < 0) return hi;
  for (let i = 0; i < 7; i++) { const m = (lo + hi) / 2; if (armGap(x, m, el, wide, girth, turn) >= 0) hi = m; else lo = m; }
  return hi;
}

class Rig {
  /** @param o {wide: 肩幅の倍率, girth: 胴の太さの倍率} */
  constructor(THREE, { wide = 1, girth = 1 } = {}) {
    const joint = (name, parent, at = [0, 0, 0]) => { const g = new THREE.Group(); g.name = name; g.position.set(...at); parent?.add(g); return g; };
    const at = (v, side) => [v[0] * side, v[1], v[2]];
    this.root = joint('root', null);
    this.hips = joint('hips', this.root, [0, RIG.hips, 0]);
    this.torso = joint('torso', this.hips, [0, RIG.spine, 0]);
    this.head = joint('head', this.torso, RIG.neck);
    for (const [k, side] of [['L', 1], ['R', -1]]) {
      const shoulder = at(RIG.shoulder, side);
      const hip = at(RIG.hip, side);
      this[`sh${k}`] = joint(`shoulderBall${k}`, this.torso, shoulder);
      const arm = this[`arm${k}`] = joint(`arm${k}`, this.torso, shoulder);
      this[`el${k}`] = joint(`elbowBall${k}`, arm, [0, -RIG.upperArm, 0]);
      this[`fore${k}`] = joint(`foreArm${k}`, arm, [0, -RIG.upperArm, 0]);
      this[`fore${k}`].rotation.order = 'YXZ'; // 上腕の軸まわりに向きを変えてから、ひじを曲げる
      this[`hp${k}`] = joint(`hipBall${k}`, this.hips, hip);
      const leg = this[`leg${k}`] = joint(`leg${k}`, this.hips, hip);
      this[`kn${k}`] = joint(`kneeBall${k}`, leg, [0, -RIG.thigh, 0]);
      const shin = this[`shin${k}`] = joint(`shin${k}`, leg, [0, -RIG.thigh, 0]);
      this[`foot${k}`] = joint(`foot${k}`, shin, [0, -RIG.shin, 0]);
    }
    this.bones = Object.keys(BONE).map((name) => this[name]);
    this.size(wide, girth);
    // 体の表面を作ったときの姿勢（腕を少し開いた立ち姿）で、骨と表面を結びつける
    this.armL.rotation.z = RIG.bindArm; this.armR.rotation.z = -RIG.bindArm;
    this.#balls();
    this.root.updateMatrixWorld(true);
    this.skeleton = new THREE.Skeleton(this.bones);
    this.armL.rotation.z = 0; this.armR.rotation.z = 0;
    this.#balls();
  }

  /** 体格を変える */
  size(wide, girth) { this.wide = wide; this.girth = girth; }

  /** 体の表面を作ったときの骨の位置へ合わせ直す（肩幅が変わったとき） */
  rebind() {
    const keep = this.bones.map((b) => [b.position.clone(), b.quaternion.clone()]);
    const up = this.root.parent;
    const [rp, rq] = [this.root.position.clone(), this.root.quaternion.clone()];
    up?.remove(this.root);
    this.root.position.set(0, 0, 0); this.root.quaternion.identity();
    for (const b of this.bones) b.quaternion.identity();
    this.hips.position.set(0, RIG.hips, 0);
    this.#shoulder('L', 1, 0); this.#shoulder('R', -1, 0);
    this.armL.rotation.z = RIG.bindArm; this.armR.rotation.z = -RIG.bindArm;
    this.#balls();
    this.root.updateMatrixWorld(true);
    this.skeleton.calculateInverses();
    this.bones.forEach((b, i) => { b.position.copy(keep[i][0]); b.quaternion.copy(keep[i][1]); });
    this.root.position.copy(rp); this.root.quaternion.copy(rq);
    up?.add(this.root);
  }

  #shoulder(k, side, up, shrug = 0) {
    const x = side * (RIG.shoulder[0] * this.wide - up * 0.014);
    const y = RIG.shoulder[1] + up * 0.04 + shrug; // 腕を上げると、肩ごと持ち上がる
    this[`sh${k}`].position.set(x, y, RIG.shoulder[2]);
    this[`arm${k}`].position.set(x, y, RIG.shoulder[2]);
  }

  /** 関節の球を、先の骨の半分だけ回す */
  #balls() {
    for (const [ball, bone] of [['shL', 'armL'], ['shR', 'armR'], ['elL', 'foreL'], ['elR', 'foreR'], ['hpL', 'legL'], ['hpR', 'legR'], ['knL', 'shinL'], ['knR', 'shinR']]) {
      const q = this[ball].quaternion;
      const p = this[bone].quaternion;
      // 回さない向き(0,0,0,1)との中間。半分の角度になる
      const w = p.w < 0 ? -1 : 1;
      q.set(p.x * w, p.y * w, p.z * w, p.w * w + 1).normalize();
    }
  }

  /**
   * 関節の角度を反映する。可動域に収め、腕が胴に入るときは外へ開く。
   * @param m 動き（motion.js の Motion）：j=J の並びの角度、y=腰の関節の高さ、up=全身の持ち上げ、x・z=全身の横と前後のずれ、spin=縦の軸まわりの回転
   */
  set({ j, y, up = 0, x = 0, z = 0, spin = 0 }) {
    const L = LIMIT;
    this.root.position.set(x, up, z);
    this.root.rotation.set(j[J.rootX], spin, j[J.rootZ]);
    this.hips.position.y = y;
    this.hips.rotation.set(clamp(j[J.hipsX], -L.bend, L.bend), j[J.twist], clamp(j[J.hipsZ], -L.side, L.side));
    this.torso.rotation.set(clamp(j[J.torsoX], -L.bend, L.bend), clamp(j[J.torsoY], -L.turn, L.turn), clamp(j[J.torsoZ], -L.side, L.side));
    this.head.rotation.set(clamp(j[J.headX], -L.nod, L.nod), clamp(j[J.headY], -L.look, L.look), 0);
    this.#leg('L', 1, j[J.hipL], j[J.hipLz], j[J.hipLy], j[J.kneeL], j[J.ankL]);
    this.#leg('R', -1, j[J.hipR], j[J.hipRz], j[J.hipRy], j[J.kneeR], j[J.ankR]);
    this.#arm('L', 1, j[J.armL], j[J.armLz], j[J.elL], j[J.foreL], j[J.shrug]);
    this.#arm('R', -1, j[J.armR], j[J.armRz], j[J.elR], j[J.foreR], j[J.shrug]);
    this.#balls();
  }

  #leg(k, side, x, z, turn, knee, ankle) {
    const L = LIMIT;
    this[`leg${k}`].rotation.set(clamp(x, L.hipFront, L.hipBack), clamp(turn, -L.hipTurn, L.hipTurn), side * clamp(z * side, L.hipIn, L.hipOut));
    this[`shin${k}`].rotation.x = clamp(knee, 0, L.knee);
    this[`foot${k}`].rotation.x = clamp(ankle, L.toeUp, L.toeDown);
  }

  #arm(k, side, x, z, el, turn, shrug) {
    const L = LIMIT;
    const ax = clamp(x, L.armFront, L.armBack);
    const ae = clamp(el, L.elbow, 0);
    const at = clamp(turn, -L.foreTurn, L.foreTurn);
    const az = clearArm(ax, clamp(z * side, L.armIn, L.armOut), ae, this.wide, this.girth, at);
    const up = ramp(1, 2.7, Math.acos(clamp(Math.cos(ax) * Math.cos(az), -1, 1)));
    this.#shoulder(k, side, up, clamp(shrug, -0.02, 0.03));
    this[`arm${k}`].rotation.set(ax, 0, side * az);
    this[`fore${k}`].rotation.set(ae, -side * at, 0);
  }

  /** 両手のひらの中間点（3D空間の座標）を out に入れる */
  hands(out) {
    this.root.updateWorldMatrix(true, true);
    const a = this.foreL.localToWorld(out.clone().set(0, -RIG.hand, 0.02));
    const b = this.foreR.localToWorld(out.clone().set(0, -RIG.hand, 0.02));
    return out.copy(a).add(b).multiplyScalar(0.5);
  }

  /** 胸に抱えたボールの中心 */
  chest(out) {
    this.root.updateWorldMatrix(true, true);
    return this.torso.localToWorld(out.set(0, 0.27, 0.25));
  }

  /** 片手のひらの少し先。side: 1=左手、-1=右手 */
  hand(out, side) {
    this.root.updateWorldMatrix(true, true);
    return (side > 0 ? this.foreL : this.foreR).localToWorld(out.set(0, -RIG.hand - 0.06, 0.07));
  }

  /** 腰から見た位置 (x, y, z) が、3D空間のどこにあるか */
  fromHips(out, x, y, z) {
    this.root.updateWorldMatrix(true, true);
    return this.hips.localToWorld(out.set(x, y, z));
  }

  dispose() { this.skeleton.dispose(); }
}
Object.assign($out, { BASE_HEIGHT, RIG, BONE, BONES, J, JOINTS, Rig });
},

'js/player/body-3d.js': ($out) => {
Object.assign($out, { neckGirth, bodyGeometry });
// 選手の体の表面。首・シャツ・袖・腕・手・パンツ・脚・ソックス・靴を1枚の面にまとめて、骨組み（rig-3d.js）に沿わせる。
//
// ・断面の輪を並べて筒を作り、輪ごとに「どの骨にどれだけ付いていくか」を持たせる。肩・ひじ・股・ひざは、
//   付け根 → 半分だけ回る球 → 先 の順に受け渡すので、曲げても継ぎ目が開かない。球そのものも関節に入れてある。
// ・横のUVは断面に沿った長さで割る（u=0 正面の中央、0.25 選手の左、0.5 背中の中央、0.75 右）。平らな背中で
//   番号や名前がゆがまず、u=0.5 はいつも背骨の真上に来る。
// ・絵は1枚の画像（atlas-3d.js）にまとめる。選手1人の体が1回の描画で済む。
const { clamp, mix, smooth } = $use('js/player/mesh-kit.js');
const { BONE, BONES, RIG } = $use('js/player/rig-3d.js');
const { tileUV } = $use('js/player/atlas-3d.js');

/** 細かさ。edit=選手作成と写真、match=操作選手、crowd=ほかの選手。shorts は12の倍数（脚の筒が、そのうち3分の2の数で付く） */
const FINE = Object.freeze({
  edit: { steps: 4, torso: [26, 14, 5], neck: 36, shirt: 56, sleeve: 30, arm: 22, shorts: 48, leg: 28, ball: [18, 12], boot: [26, 18], finger: true },
  match: { steps: 3, torso: [18, 9, 5], neck: 16, shirt: 40, sleeve: 24, arm: 16, shorts: 36, leg: 22, ball: [12, 8], boot: [20, 13], finger: true },
  crowd: { steps: 1, torso: [6, 4, 2], neck: 6, shirt: 18, sleeve: 11, arm: 7, shorts: 12, leg: 10, ball: [7, 4], boot: [10, 7], finger: false },
});

const bell = (x, at, width) => Math.exp(-(((x - at) / width) ** 2));

/** 断面（角の丸い楕円。前と後ろで厚みが違う）の、長さで等分した位置を返す関数を作る */
function outline(rx, front, back, sq) {
  const n = 20;
  const quarter = (rz) => {
    const pts = [];
    let len = 0;
    for (let i = 0; i <= n; i++) {
      const a = (i / n) * Math.PI / 2;
      const s = Math.sin(a);
      const c = Math.cos(a);
      const k = sq === 1 ? 1 : (s ** (2 * sq) + c ** (2 * sq)) ** (-1 / (2 * sq));
      const p = [s * k * rx, c * k * rz, 0];
      if (i) len += Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]);
      p[2] = len;
      pts.push(p);
    }
    return (t) => { // t=0 で前後の中央、1 で真横
      const want = t * len;
      let i = 1;
      while (i < n && pts[i][2] < want) i++;
      const [a, b] = [pts[i - 1], pts[i]];
      const k = clamp((want - a[2]) / Math.max(1e-9, b[2] - a[2]), 0, 1);
      return [mix(a[0], b[0], k), mix(a[1], b[1], k)];
    };
  };
  const f = quarter(front);
  const b = quarter(back);
  return (u) => {
    const q = Math.floor(clamp(u, 0, 0.99999) * 4);
    const t = u * 4 - q;
    if (q === 0) { const [x, z] = f(t); return [x, z]; }
    if (q === 1) { const [x, z] = b(1 - t); return [x, -z]; }
    if (q === 2) { const [x, z] = b(t); return [-x, -z]; }
    const [x, z] = f(1 - t);
    return [-x, z];
  };
}

/** なめらかな補間（両どなりの傾きを使う） */
function spline(a, b, c, d, t) {
  const m1 = (c - a) / 2;
  const m2 = (d - b) / 2;
  const t2 = t * t;
  const t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * b + (t3 - 2 * t2 + t) * m1 + (-2 * t3 + 3 * t2) * c + (t3 - t2) * m2;
}

const weights = (o) => { const w = new Float32Array(BONES); for (const [k, v] of Object.entries(o)) w[BONE[k]] = v; return w; };

class Skin {
  constructor() { this.pos = []; this.uv = []; this.col = []; this.si = []; this.sw = []; this.idx = []; this.seams = []; this.welds = []; }

  get count() { return this.pos.length / 3; }

  vertex(p, uv, shade, w) {
    this.pos.push(p[0], p[1], p[2]);
    this.uv.push(uv[0], uv[1]);
    this.col.push(shade, shade, shade);
    // 影響の大きい4本までにしぼる
    const top = [];
    for (let i = 0; i < BONES; i++) if (w[i] > 0.004) top.push(i);
    top.sort((a, b) => w[b] - w[a]);
    top.length = Math.min(4, top.length);
    const sum = top.reduce((s, i) => s + w[i], 0) || 1;
    for (let k = 0; k < 4; k++) { this.si.push(top[k] ?? 0); this.sw.push(k < top.length ? w[top[k]] / sum : 0); }
    return this.count - 1;
  }

  /**
   * 輪を並べて筒を張る。
   * @param rings [{at:[x,y,z], tilt:断面の傾き(rad), r:[横, 前, 後ろ], sq?, v, w:重み, ao?:暗さ, fold?:裏側か}] 先（下）から付け根（上）へ
   * @param o {cols, steps, tile, bend?:(p, w, u, v) => void（点ごとの手直し）, shade?:(p, u) => 明るさ, mirror?:絵を左右で裏返すか（右袖は左袖の絵を裏返して貼る）, high?:(p, v) => 絵の縦の位置（番号や名前がゆがまないよう、実際の高さから決めるときに使う）}
   */
  sweep(rings, { cols, steps, tile, bend = null, shade = null, mirror = false, high = null }) {
    const n = rings.length;
    const base = this.count;
    let rows = 0;
    const w = new Float32Array(BONES);
    const at = (i, f) => f(rings[clamp(i, 0, n - 1)]);
    const row = (i, t) => {
      const read = (f) => (t === 0 ? f(rings[i]) : spline(at(i - 1, f), at(i, f), at(i + 1, f), at(i + 2, f), t));
      const line = (f) => (t === 0 ? f(rings[i]) : mix(f(rings[i]), f(rings[i + 1]), t));
      const c = [read((r) => r.at[0]), read((r) => r.at[1]), read((r) => r.at[2])];
      const tilt = read((r) => r.tilt ?? 0);
      const form = outline(Math.max(1e-4, read((r) => r.r[0])), Math.max(1e-4, read((r) => r.r[1])), Math.max(1e-4, read((r) => r.r[2])), line((r) => r.sq ?? 1));
      const v = line((r) => r.v);
      const ao = line((r) => r.ao ?? 1);
      const [ct, st] = [Math.cos(tilt), Math.sin(tilt)];
      const start = this.count;
      for (let k = 0; k <= cols; k++) {
        const u = k / cols;
        const [x, z] = form(u);
        const p = [c[0] + x * ct, c[1] + x * st, c[2] + z];
        for (let b = 0; b < BONES; b++) w[b] = line((r) => r.w[b]);
        bend?.(p, w, u, v);
        this.vertex(p, tileUV(tile, mirror ? 1 - u : u, high ? high(p, v) : v), ao * (shade?.(p, u) ?? 1), w);
      }
      this.seams.push([start, start + cols]);
      rows++;
    };
    for (let i = 0; i < n - 1; i++) for (let s = 0; s < steps; s++) row(i, s / steps);
    row(n - 1, 0);
    for (let r = 0; r + 1 < rows; r++) {
      for (let k = 0; k < cols; k++) {
        const a = base + r * (cols + 1) + k;
        const b = a + cols + 1;
        this.idx.push(a, a + 1, b, a + 1, b + 1, b);
      }
    }
    return this;
  }

  /** 点の並びを1つずつ決めて面を張る。at(行, 列) => {p, uv, shade, w}。列は最初と最後が同じ場所（1周） */
  sheet(rows, cols, at) {
    const base = this.count;
    for (let r = 0; r <= rows; r++) {
      for (let k = 0; k <= cols; k++) { const o = at(r, k); this.vertex(o.p, o.uv, o.shade, o.w); }
      this.seams.push([base + r * (cols + 1), base + r * (cols + 1) + cols]);
    }
    for (let r = 0; r < rows; r++) for (let k = 0; k < cols; k++) { const a = base + r * (cols + 1) + k; const b = a + cols + 1; this.idx.push(a, a + 1, b, a + 1, b + 1, b); }
    return base;
  }

  /** from から count 個の点を、同じ場所にあるほかの点と面の向きをそろえる対象にする（別々に張った布の継ぎ目を消す） */
  weld(from, count) { for (let i = 0; i < count; i++) this.welds.push(from + i); }

  /** 楕円の玉。frame は [中心, 横の向き, 上の向き] */
  blob(center, radius, w, tile, { cols, rows, x = [1, 0, 0], y = [0, 1, 0], tilt = 0, uv = null, ao = 1 }) {
    const base = this.count;
    for (let r = 0; r <= rows; r++) {
      const f = (r / rows - 0.5) * Math.PI;
      for (let k = 0; k <= cols; k++) {
        const a = (k / cols) * Math.PI * 2;
        const ly = Math.sin(f) * radius[1];
        const lx = Math.sin(a) * Math.cos(f) * radius[0] + ly * tilt;
        const lz = Math.cos(a) * Math.cos(f) * radius[2];
        this.vertex([center[0] + x[0] * lx + y[0] * ly, center[1] + x[1] * lx + y[1] * ly, center[2] + lz], tileUV(tile, uv ? uv[0] : k / cols, uv ? uv[1] : r / rows), ao, w);
      }
      this.seams.push([base + r * (cols + 1), base + r * (cols + 1) + cols]);
    }
    for (let r = 0; r < rows; r++) for (let k = 0; k < cols; k++) { const a = base + r * (cols + 1) + k; const b = a + cols + 1; this.idx.push(a, a + 1, b, a + 1, b + 1, b); }
  }

  build(THREE) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('skinIndex', new THREE.Uint8BufferAttribute(this.si, 4));
    g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(this.sw, 4));
    g.setIndex(this.idx);
    g.computeVertexNormals();
    const n = g.attributes.normal;
    for (const [a, b] of this.seams) {
      const x = n.getX(a) + n.getX(b);
      const y = n.getY(a) + n.getY(b);
      const z = n.getZ(a) + n.getZ(b);
      const l = Math.hypot(x, y, z) || 1;
      n.setXYZ(a, x / l, y / l, z / l);
      n.setXYZ(b, x / l, y / l, z / l);
    }
    const spots = new Map();
    for (const i of this.welds) {
      const key = [0, 1, 2].map((a) => Math.round(this.pos[i * 3 + a] * 1e4)).join('|');
      if (!spots.has(key)) spots.set(key, []);
      spots.get(key).push(i);
    }
    for (const list of spots.values()) {
      const sum = [0, 0, 0];
      for (const i of list) { sum[0] += n.getX(i); sum[1] += n.getY(i); sum[2] += n.getZ(i); }
      const l = Math.hypot(...sum) || 1;
      for (const i of list) n.setXYZ(i, sum[0] / l, sum[1] / l, sum[2] / l);
    }
    return g;
  }
}

// ---- 部品 -----------------------------------------------------------------

const HEM = 0.885;
const NECK = 1.474; // 襟ぐりの、首の後ろの高さ
/** シャツの絵のうち、襟（リブ）に使う上の端の割合。ユニフォームの絵（clubpack/kit/textures.js・view3d/kits.js・preview-kit.js）も同じ幅で襟の色を塗る */
const COLLAR_BAND = 0.04;
/** 服の絵の高さ（上からの割合。KIT_LAYOUT と同じ数え方）が、体のどの高さに来るか（m。身長 BASE_HEIGHT のとき） */
const shirtHeight = (top) => mix(HEM, NECK, (1 - top) / (1 - COLLAR_BAND));

/** 胴の形 [高さ, 横, 前, 後ろ, 前後のずれ, 腹(0)〜胸(1)〜首(2)]。肩の線は、首のつけ根から肩先へなだらかに下がる */
const TORSO = Object.freeze([
  [HEM, 0.159, 0.122, 0.132, 0, 0], [0.93, 0.157, 0.12, 0.131, 0, 0], [0.99, 0.149, 0.112, 0.119, 0, 0], [1.06, 0.139, 0.104, 0.102, 0, 0], [1.13, 0.143, 0.107, 0.102, 0, 0.3],
  [1.21, 0.156, 0.116, 0.109, 0, 0.8], [1.28, 0.1675, 0.124, 0.117, -0.001, 1], [1.33, 0.1705, 0.121, 0.12, -0.003, 1], [1.37, 0.166, 0.111, 0.117, -0.006, 1], [1.405, 0.151, 0.098, 0.109, -0.009, 1],
  [1.434, 0.123, 0.085, 0.097, -0.011, 1.3], [1.456, 0.098, 0.0755, 0.087, -0.012, 1.6], [1.476, 0.078, 0.068, 0.0775, -0.012, 2], [1.51, 0.066, 0.061, 0.067, -0.012, 2],
]);
/** 首の太さ（m）。x=横の半径 front・back=前と後ろの半径 shift=前後のずれ。頭（head-3d.js）は、この太さに合わせて首へつながる */
const NECK_SIZE = Object.freeze({ x: 0.0635, front: 0.0505, back: 0.0625, shift: -0.008 });
/**
 * あごの影で暗くなる度合い（1=そのまま）。影が落ちるのは、あごの張り出す前だけ。首の肌と、首へ続くあごの裏（head-3d.js）が同じ式を使うので、境目に色の差が出ない
 * @param x,z 首の真ん中から見た位置  @param y 足もとからの高さ
 */
const throatShade = (x, y, z) => 1 - 0.52 * smooth(-0.15, 0.8, z / (Math.hypot(x, z) || 1)) * smooth(1.465, 1.555, y);
/** 襟ぐりの中に見える首と鎖骨まわりの肌。シャツのすぐ内側にある */
const CHEST = Object.freeze([
  [1.35, 0.15, 0.105, 0.106, -0.006, 1], [1.385, 0.139, 0.0955, 0.103, -0.008, 1], [1.415, 0.12, 0.0845, 0.094, -0.01, 1.2], [1.44, 0.0955, 0.0735, 0.0835, -0.011, 1.5],
  [1.46, 0.0765, 0.0645, 0.0735, -0.011, 1.8], [1.48, 0.0675, 0.059, 0.067, -0.011, 2],
  [1.505, 0.0645, 0.0545, 0.0635, -0.01, 2], [1.54, NECK_SIZE.x, NECK_SIZE.front, NECK_SIZE.back, NECK_SIZE.shift, 2], [1.58, 0.0625, 0.0425, 0.0615, -0.007, 2], [1.615, 0.058, 0.034, 0.058, -0.006, 2],
]);

/** 高さ y での、首の太さ [横の半径, 前の半径, 後ろの半径, 前後のずれ]（m）。頭の皮（head-3d.js）を、首の面にぴったり沿わせるために使う */
function neckGirth(y) {
  const n = CHEST.length;
  let i = 0;
  while (i < n - 2 && y > CHEST[i + 1][0]) i++;
  const t = clamp((y - CHEST[i][0]) / (CHEST[i + 1][0] - CHEST[i][0]), 0, 1);
  const at = (q, c) => CHEST[clamp(q, 0, n - 1)][c];
  return [1, 2, 3, 4].map((c) => spline(at(i - 1, c), at(i, c), at(i + 1, c), at(i + 2, c), t));
}

/** 断面の表から、高さを選んで表面の点 [x, z] を返す関数を作る。u は1周（0=正面、0.25=左、0.5=背中） */
function skinOf(rows, k, sq) {
  const size = (part) => (part <= 1 ? mix(k.waist, k.chest, part) : mix(k.chest, k.neck, part - 1));
  const n = rows.length;
  let lastY = NaN;
  let form = null;
  let shift = 0;
  return (u, y) => {
    if (y !== lastY) {
      lastY = y;
      let i = 0;
      while (i < n - 2 && y > rows[i + 1][0]) i++;
      const t = clamp((y - rows[i][0]) / (rows[i + 1][0] - rows[i][0]), 0, 1);
      const at = (q) => rows[clamp(q, 0, n - 1)];
      const read = (c, scaled) => { const g = (r) => (scaled ? r[c] * size(r[5]) : r[c]); return spline(g(at(i - 1)), g(at(i)), g(at(i + 1)), g(at(i + 2)), t); };
      form = outline(read(1, true), read(2, true), read(3, true), sq(y));
      shift = read(4, false);
    }
    const [x, z] = form(u);
    return [x, z + shift];
  };
}

/** 襟ぐりの高さ。前は浅いV、横から後ろは首に沿う */
function neckline(u) {
  const q = Math.min(u, 1 - u) * 4; // 0=正面の中央 1=真横 2=背中の中央
  const dip = 0.066 * Math.max(0, 1 - q / 0.78) ** 1.12;
  return 1.467 + 0.009 * smooth(0.9, 1.8, q) - dip;
}

/**
 * シャツの胴。胸が張って腰が締まり、すそはゆったり。すそは腿の動きに少しついていく。
 * 上は襟ぐりの線（neckline）で切り取り、その縁に襟のリブを重ねる。首と鎖骨の肌は neck() が内側に作る。
 */
function shirt(s, f, k) {
  const body = skinOf(TORSO, k, (y) => mix(1.2, 1.02, smooth(1.38, 1.47, y)));
  const v = (y) => (1 - COLLAR_BAND) * clamp((y - HEM) / (NECK - HEM), 0, 1);
  const low = 1.3; // ここから上の段は、襟ぐりへ向かって集まる
  const [fixed, upper, rib] = f.torso;
  const band = rib > 2 ? [[0.0005, 0.0032, 0.02, 1], [0.0065, 0.0042, 0.5, 1], [0.0125, 0.0032, 0.92, 1], [0.0135, -0.0005, 1, 0.8], [0.006, -0.0052, 1, 0.42]] : [[0.0005, 0.003, 0.05, 1], [0.0125, 0.003, 0.95, 1], [0.008, -0.004, 1, 0.45]];
  const rows = 2 + fixed + 1 + upper + band.length;
  s.sheet(rows - 1, f.shirt, (r, c) => {
    const u = c / f.shirt;
    let y;
    let out = 0; // 表面からの浮き
    let ao = 1;
    let vv;
    if (r < 2) { // すそを内へ折り返した裏側
      y = HEM + (r === 0 ? 0.045 : 0.002);
      out = r === 0 ? -0.016 : -0.007;
      ao = r === 0 ? 0.34 : 0.6;
      vv = 0.004;
    } else if (r <= 2 + fixed) { y = mix(HEM, low, (r - 2) / fixed); vv = v(y); } else {
      const edge = neckline(u);
      const n = r - 2 - fixed;
      if (n <= upper) { y = mix(low, edge, 1 - (1 - n / upper) ** 1.25); vv = v(y); } else {
        const b = band[n - upper - 1];
        y = edge + b[0]; out = b[1]; vv = 1 - COLLAR_BAND * (0.8 - 0.8 * b[2]); ao = b[3];
      }
    }
    const [x, z] = body(u, y);
    const l = Math.hypot(x, z) || 1;
    const p = [x + (x / l) * out, y, z + (z / l) * out];
    const side = Math.abs(p[0]);
    if (r > 2 && y < 1.44) {
      // 肩甲骨と背骨のくぼみ、胸の張り、腰まわりの布のたるみ
      const back = z < 0 ? 1 : 0;
      p[2] += back * (0.0075 * bell(y, 1.22, 0.16) * bell(p[0], 0, 0.026) - 0.0055 * bell(y, 1.325, 0.06) * bell(side, 0.07, 0.036));
      p[2] += (1 - back) * 0.006 * bell(y, 1.315, 0.05) * bell(side, 0.068, 0.04);
      const slack = bell(y, 0.985, 0.08) * 0.0026;
      const wave = Math.sin(y * 58 + Math.sin(p[0] * 17) * 1.8 + back * 1.7);
      p[2] += (back ? -1 : 1) * wave * slack * (0.35 + side * 4);
    }
    const w = new Float32Array(BONES);
    const down = smooth(1.13, 0.93, y);
    w[BONE.torso] = 1 - down; w[BONE.hips] = down;
    // すそは、上がった腿に押されてめくれる
    const hem = smooth(1, HEM, y) * 0.46;
    if (hem > 0) for (const [b, m] of [[BONE.hpL, 1], [BONE.hpR, -1]]) { const share = hem * smooth(-0.045, 0.1, p[0] * m); w[b] += share; w[BONE.hips] -= share * down; w[BONE.torso] -= share * (1 - down); }
    // 脇は、腕につられて少し伸びる
    const pit = smooth(0.1, 0.152, side / k.chest) * smooth(1.23, 1.35, y) * smooth(1.46, 1.42, y) * 0.34;
    if (pit > 0) { w[p[0] > 0 ? BONE.shL : BONE.shR] += pit; w[BONE.torso] -= pit; }
    for (let i = 0; i < BONES; i++) if (w[i] < 0) w[i] = 0;
    const shadow = 1 - 0.1 * smooth(0.11, 0.155, side) * bell(y, 1.26, 0.11) - 0.1 * smooth(0.97, HEM, y);
    return { p, uv: tileUV('shirt', u, vv), shade: ao * shadow, w };
  });
}

/**
 * 首と、襟ぐりの中に見える鎖骨まわりの肌。首の前の両わきには、斜めに走る筋がうっすら浮く。
 * 頭といっしょに動く所（bend）は、大きさも頭の倍率（k.head）にそろえる。頭の付け根から同じ割合で縮め伸ばしするので、背の高い選手でも低い選手でも、首の面と頭の皮のすそ（head-3d.js の under）が同じ所に来る
 */
function neck(s, f, k) {
  const skin = skinOf(CHEST, k, () => 1);
  const joint = RIG.hips + RIG.spine + RIG.neck[1];
  const [lo, hi] = [CHEST[0][0], CHEST[CHEST.length - 1][0]];
  const rows = f.neck;
  s.sheet(rows, f.shirt, (r, c) => {
    const u = c / f.shirt;
    const y = mix(lo, hi, r / rows);
    const thin = 1 - 0.03 * smooth(1.5, 1.52, y); // 頭の皮に覆われる所は、少し細くして、皮の外へ突き出さない
    const [x, z] = skin(u, y).map((v) => v * thin);
    const l = Math.hypot(x, z) || 1;
    const front = z > 0 ? 1 : 0;
    const side = Math.abs(x);
    const cord = mix(0.012, 0.05, smooth(1.445, 1.58, y)); // 胸鎖乳突筋の通り道
    const push = front * (
      0.0042 * bell(y, 1.437 + side * 0.12, 0.009) * smooth(0.012, 0.03, side) * smooth(0.12, 0.085, side) // 鎖骨
      - 0.0045 * bell(y, 1.452, 0.012) * bell(x, 0, 0.013) // 鎖骨の間のくぼみ
      + 0.0028 * bell(side, cord, 0.011) * smooth(1.445, 1.465, y) * smooth(1.492, 1.468, y) // 筋は、頭の皮がかぶる高さの手前で消す
      + 0.0022 * bell(y, 1.473, 0.01) * bell(x, 0, 0.012)); // のどぼとけ
    const bend = smooth(1.43, 1.487, y); // 頭の皮が首に重なる高さ（およそ1.49）から上は、頭といっしょに動く。首を振っても、つなぎ目がずれない
    const w = new Float32Array(BONES);
    w[BONE.torso] = 1 - bend; w[BONE.head] = bend;
    // 襟の内側とあごの下は、少し暗い
    const ao = mix(0.62, 1, smooth(-0.012, 0.02, y - neckline(u))) * throatShade(x, y, z - NECK_SIZE.shift);
    const grow = bend * ((k.head ?? 1) - 1); // 太さは k.neck に入っているので、ここでは高さと前後のずれだけを合わせる
    return { p: [x + (x / l) * push, y + (y - joint) * grow, z + (z / l) * push + (neckGirth(y)[3] - RIG.neck[2]) * grow], uv: tileUV('skin', u, clamp((y - lo) / (hi - lo), 0.02, 0.98)), shade: ao, w };
  });
}

function arm(s, f, k, side) {
  const K = side > 0 ? 'L' : 'R';
  const [sh, up, el, fo] = [`sh${K}`, `arm${K}`, `el${K}`, `fore${K}`];
  const a = RIG.bindArm;
  const S = [side * RIG.shoulder[0] * k.shoulder, RIG.hips + RIG.spine + RIG.shoulder[1], RIG.shoulder[2]];
  const down = [side * Math.sin(a), -Math.cos(a), 0];
  const along = (d, z = 0) => [S[0] + down[0] * d, S[1] + down[1] * d, S[2] + z];
  const g = k.arm;
  // 袖：胴の中から始まり、肩の丸みを包んで、ひじの手前まで。肩先は首からの線の続きになる高さに収め、上へ盛り上げない
  const cap = (dx, dy, tilt, r, v, w) => ({ at: [S[0] + side * dx, S[1] + dy, S[2]], tilt: side * tilt, r: [r[0] * g, r[1] * g, r[2] * g], v, w: weights(w), sq: 1.04 });
  const tube = (d, r, v, w, ao = 1) => ({ at: along(d), tilt: side * a, r: [r[0] * g, r[1] * g, r[2] * g], v, w: weights(w), ao, sq: 1.04 });
  s.sweep([
    tube(0.165, [0.049, 0.052, 0.052], 0.04, { [up]: 1 }, 0.34),
    tube(0.21, [0.0575, 0.0605, 0.0605], 0.01, { [up]: 1 }, 0.6),
    tube(0.216, [0.0615, 0.0645, 0.0645], 0, { [up]: 1 }, 0.95),
    tube(0.185, [0.0595, 0.063, 0.0635], 0.13, { [up]: 1 }),
    tube(0.135, [0.0585, 0.0635, 0.065], 0.34, { [up]: 1 }),
    tube(0.088, [0.0585, 0.065, 0.067], 0.55, { [up]: 0.9, [sh]: 0.1 }),
    tube(0.045, [0.0575, 0.065, 0.068], 0.73, { [up]: 0.5, [sh]: 0.5 }),
    cap(0.001, -0.014, 0.88, [0.0505, 0.0615, 0.0655], 0.88, { [sh]: 0.8, torso: 0.2 }),
    cap(-0.03, -0.0065, 1.12, [0.0435, 0.055, 0.06], 0.96, { [sh]: 0.4, torso: 0.6 }),
    cap(-0.062, 0.002, 1.25, [0.035, 0.046, 0.051], 1, { torso: 1 }),
  ], { cols: f.sleeve, steps: f.steps, tile: 'sleeve', mirror: side < 0 });
  s.blob([S[0], S[1] - 0.012, S[2]], [0.044 * g, 0.038 * g, 0.05 * g], weights({ [sh]: 1 }), 'sleeve', { cols: f.ball[0], rows: f.ball[1], uv: [0.02, 0.6] });

  // 腕
  const E = RIG.upperArm;
  const skin = (d, r, v, w, ao = 1, z = 0) => ({ at: along(d, z), tilt: side * a, r: [r[0] * g, r[1] * g, r[2] * g], v, w: weights(w), ao });
  const wear = k.keeper ? 'sleeve' : 'skin'; // ゴールキーパーは長袖
  const palm = hand(s, f, k, side, S, E, fo);
  const wrist = k.keeper ? [skin(E + 0.25, [0.0165, 0.0265, 0.0265], 0.02, { [fo]: 1 }), skin(E + 0.225, [0.0225, 0.0295, 0.029], 0.06, { [fo]: 1 })] : [...palm, skin(E + 0.212, [0.0218, 0.0292, 0.0288], 0.08, { [fo]: 1 })];
  s.sweep([
    ...wrist,
    skin(E + 0.18, [0.0272, 0.0325, 0.032], 0.16, { [fo]: 1 }),
    skin(E + 0.11, [0.0398, 0.043, 0.043], 0.3, { [fo]: 1 }),
    skin(E + 0.055, [0.0448, 0.0458, 0.0455], 0.4, { [fo]: 0.95, [el]: 0.05 }),
    skin(E + 0.026, [0.0428, 0.0432, 0.044], 0.46, { [fo]: 0.5, [el]: 0.5 }),
    skin(E, [0.0402, 0.0405, 0.0435], 0.5, { [el]: 1 }),
    skin(E - 0.026, [0.0408, 0.0415, 0.0435], 0.55, { [up]: 0.5, [el]: 0.5 }),
    skin(E - 0.06, [0.0442, 0.0482, 0.0462], 0.62, { [up]: 1 }, 0.95),
    skin(E - 0.09, [0.0462, 0.0512, 0.0488], 0.7, { [up]: 1 }, 0.72),
    skin(E - 0.13, [0.046, 0.05, 0.049], 0.8, { [up]: 1 }, 0.5),
  ], { cols: f.arm, steps: f.steps, tile: wear });
  s.blob(along(E), [0.0385 * g, 0.0395 * g, 0.041 * g], weights({ [el]: 1 }), wear, { cols: f.ball[0], rows: f.ball[1], uv: [0.5, 0.5] });

}

// 指 [前後の位置, 付け根のずれ, 太さ, 長さの倍率, 曲げの増し]（人さし指・中指・薬指・小指）
const FINGERS = Object.freeze([[0.0282, -0.002, 0.0094, 0.95, 0], [0.0096, 0.0015, 0.0098, 1, 0.1], [-0.0092, -0.002, 0.0093, 0.95, 0.2], [-0.0268, -0.009, 0.0082, 0.78, 0.3]]);

/**
 * 軽く握った手。手のひらは指の付け根へ向けて広がり、4本の指は3つの節で内へ折れ、親指は前へ開いて人さし指に寄りそう。
 * 腕の座標（d=肩からの長さ、out=外向き、z=前向き）で点を決め、輪を節の向きに傾けて張る。
 * @returns 手のひらの輪。素手なら、腕の筒とひと続きに張る（手首に継ぎ目を作らない）
 */
function hand(s, f, k, side, S, E, fo) {
  const w = weights({ [fo]: 1 });
  const big = (k.keeper ? 1.26 : 1.06) * mix(1, k.arm, 0.4);
  const fat = k.keeper ? 1.16 : 1;
  const tile = k.keeper ? 'glove' : 'skin';
  const O = E + 0.228; // 手首。ここから先を big 倍にする
  const spot = (d, out, z) => {
    const [l, o] = [O + d * big, side * out * big];
    return [S[0] + side * Math.sin(RIG.bindArm) * l + Math.cos(RIG.bindArm) * o, S[1] - Math.cos(RIG.bindArm) * l + side * Math.sin(RIG.bindArm) * o, S[2] + z * big];
  };
  /** bow は手のひら側への曲げ（rad） */
  const ring = (d, out, z, r, bow = 0, ao = 1) => ({ at: spot(d, out, z), tilt: side * (RIG.bindArm - bow), r: r.map((q) => q * big), v: 0.5, w, ao });
  const inner = (u) => { const q = Math.cos(u * 6.2832); return q * q; }; // 前後の面＝となりの指と向き合う面
  const fine = f.finger;

  /** 手のひらの輪。手袋のときは、手首までを自分で張って閉じる */
  const palm = (rings, cols, steps) => {
    if (k.keeper) s.sweep([...rings, ring(-0.014, 0, 0, [0.0232, 0.0305, 0.0305]), ring(-0.016, 0, 0, [0.02, 0.027, 0.027], 0, 0.5)], { cols, steps, tile, high: () => 0.5 });
    return rings;
  };

  if (!fine) { // 遠くの選手は、手のひらと指をひと続きにし、指の折れだけを残す
    s.sweep([ring(0.09, -0.015, 0.0505, [0.004, 0.005, 0.005]), ring(0.07, -0.013, 0.048, [0.0098, 0.0105, 0.0105]), ring(0.024, -0.007, 0.025, [0.0125, 0.0135, 0.0135])], { cols: 5, steps: 1, tile, high: () => 0.5 });
    return palm([
      ring(0.112, -0.027, 0, [0.004, 0.018, 0.02], 0.95), ring(0.107, -0.019, 0, [0.0102, 0.032, 0.033], 0.8), ring(0.086, -0.006, 0, [0.0125, 0.0365, 0.036], 0.4),
      ring(0.05, 0, 0, [0.0165, 0.04, 0.0365], 0.05), ring(0.008, 0, 0, [0.0188, 0.029, 0.0285]),
    ], 7, 1);
  }

  const edit = f.steps > 3;
  for (const [z, drop, r0, long, more] of FINGERS) {
    const r = r0 * fat;
    const bows = [0.16 + more * 0.5, 0.62 + more, 0.94 + more * 1.2]; // 付け根・第2関節・第1関節までの、曲がりの合計
    const lens = [0.0395, 0.0245, 0.0165].map((q) => q * long);
    const joints = [[0.0805 + drop, 0.0005]];
    for (let i = 0; i < 3; i++) { const [d, out] = joints[i]; joints.push([d + Math.cos(bows[i]) * lens[i], out - Math.sin(bows[i]) * lens[i]]); }
    const round = (q) => [r * q * 0.96, r * q, r * q];
    const mid = (i) => [(joints[i][0] + joints[i + 1][0]) / 2, (joints[i][1] + joints[i + 1][1]) / 2];
    const tip = joints[3];
    const beyond = (q) => [tip[0] + Math.cos(bows[2]) * r * q, tip[1] - Math.sin(bows[2]) * r * q];
    const lean = z * 0.93; // 指先は、少し中指へ寄る
    s.sweep([
      ring(...beyond(0.86), lean, round(0.2), bows[2]), ring(...beyond(0.6), lean, round(0.62), bows[2]), ring(...tip, lean, round(0.86), bows[2]), ring(...mid(2), lean, round(0.95), bows[2]),
      ring(...joints[2], mix(lean, z, 0.3), round(0.96), (bows[1] + bows[2]) / 2), ring(...mid(1), mix(lean, z, 0.5), round(0.95), bows[1]),
      ring(...joints[1], mix(lean, z, 0.7), round(1.05), (bows[0] + bows[1]) / 2), ring(...mid(0), z, round(0.97), bows[0]),
      ring(...joints[0], z, [r * 1.12, r * 1.04, r * 1.04], bows[0] * 0.5), ring(joints[0][0] - 0.014, 0.0012, z, [r * 1.08, r, r]), ring(joints[0][0] - 0.034, 0, z, round(0.8)),
    ], { cols: edit ? 12 : 7, steps: edit ? 2 : 1, tile, high: () => 0.5, shade: (p, u) => 1 - 0.42 * inner(u) - 0.12 * Math.max(0, -side * Math.sin(u * 6.2832)) });
  }

  // 親指。付け根のふくらみから前へ開き、先は人さし指に寄りそう
  const t = (d, out, z, r, bow = 0, ao = 1) => ring(d, out, z, [r * fat, r * fat * 1.05, r * fat * 1.05], bow, ao);
  s.sweep([
    t(0.1035, -0.0205, 0.0502, 0.0022, 0.3), t(0.1005, -0.0195, 0.0502, 0.0066, 0.3), t(0.094, -0.0178, 0.0502, 0.0088, 0.25), t(0.082, -0.0152, 0.0498, 0.0098, 0.2), t(0.072, -0.0135, 0.0482, 0.0098, 0.12),
    t(0.058, -0.0115, 0.0448, 0.0104, 0.1), t(0.044, -0.0095, 0.0392, 0.0122, 0.1), t(0.028, -0.0075, 0.0302, 0.0142), t(0.01, -0.004, 0.0165, 0.0125),
  ], { cols: edit ? 12 : 7, steps: edit ? 2 : 1, tile, high: () => 0.5, shade: (p, u) => 1 - 0.2 * Math.max(0, -Math.cos(u * 6.2832)) });

  // 手のひら。親指の付け根のふくらみは前寄り、小指の側は薄い。先は指の付け根（こぶし）の下へもぐりこむ
  return palm([
    ring(0.0865, 0.0005, 0, [0.002, 0.022, 0.021], 0.1, 0.8), ring(0.083, 0.0005, 0, [0.0072, 0.0342, 0.0318], 0.1, 0.9), ring(0.069, 0.0002, 0, [0.0128, 0.0385, 0.0355], 0.05),
    ring(0.046, -0.0008, 0, [0.0166, 0.0395, 0.0352]), ring(0.024, -0.0008, 0, [0.0182, 0.0352, 0.0325]), ring(0.006, 0, 0, [0.0198, 0.0296, 0.0292]),
  ], edit ? 20 : 12, edit ? 3 : 1);
}

const CROTCH = 0.822; // パンツが左右に分かれはじめる高さ
const PANTS_HEM = 0.608;

/** パンツの点が、腰・股の関節・腿のどれに付いていくか。左右の境目では両脚の中間になる。side は脚の筒の左右（1=左、-1=右、0=腰） */
function pantsWeights(x, y, side = 0) {
  const w = new Float32Array(BONES);
  const a = smooth(0.955, 0.725, y);
  const left = mix(smooth(-0.05, 0.05, x), side > 0 ? 1 : 0, side === 0 ? 0 : smooth(CROTCH, 0.71, y)); // 脚が分かれた下は、自分の脚だけに付く
  const ball = 1 - Math.abs(2 * a - 1);
  const thigh = Math.max(0, 2 * a - 1);
  w[BONE.hips] = Math.max(0, 1 - 2 * a);
  w[BONE.hpL] = ball * left; w[BONE.hpR] = ball * (1 - left);
  w[BONE.legL] = thigh * left; w[BONE.legR] = thigh * (1 - left);
  return w;
}

/**
 * パンツ。腰の筒が股の高さで左右の脚の筒に分かれる、1枚につながった布。
 * 脚の筒のいちばん上の輪は、4分の3が腰の輪の片側と、残りが股下の線とぴったり重なる（継ぎ目が見えない）。
 */
function shorts(s, f, k) {
  const w = k.waist;
  const g = mix(1, k.leg, 0.9);
  const seat = [0.156 * w, 0.11 * w, 0.127 * w, 1.14]; // 股の高さの断面（横・前・後ろ・角）
  const from = s.count;
  s.sweep([
    { at: [0, CROTCH, 0], r: seat.slice(0, 3), sq: seat[3], v: 0.2, w: weights({ hips: 1 }) },
    { at: [0, 0.86, 0], r: [0.157 * w, 0.11 * w, 0.129 * w], sq: 1.13, v: 0.3, w: weights({ hips: 1 }) },
    { at: [0, 0.895, 0], r: [0.152 * w, 0.108 * w, 0.123 * w], sq: 1.12, v: 0.44, w: weights({ hips: 1 }), ao: 0.84 },
    { at: [0, 0.94, 0], r: [0.142 * w, 0.101 * w, 0.111 * w], sq: 1.12, v: 0.65, w: weights({ hips: 1 }), ao: 0.6 },
    { at: [0, 1, 0], r: [0.13 * w, 0.092 * w, 0.096 * w], sq: 1.12, v: 0.9, w: weights({ hips: 1 }), ao: 0.5 },
    { at: [0, 1.04, 0], r: [0.122 * w, 0.085 * w, 0.085 * w], sq: 1.12, v: 1, w: weights({ hips: 0.6, torso: 0.4 }), ao: 0.5 },
  ], {
    cols: f.shorts, steps: Math.min(2, f.steps), tile: 'shorts',
    bend(p, ww) { if (p[1] < 0.955) ww.set(pantsWeights(p[0], p[1])); },
  });
  s.weld(from, f.shorts + 1);

  const cols = (f.shorts * 2) / 3;
  const X = RIG.hip[0] * mix(1, w, 0.6);
  const seatLine = outline(...seat);
  // 高さ, 外へのずれ, 横, 前, 後ろ, 暗さ。最後の2段は、すそを内へ折り返した裏側
  const rows = [
    [CROTCH, 0, 0.082, 0.106, 0.122, 1], [0.79, 0.002, 0.0855, 0.1065, 0.1185, 1], [0.755, 0.003, 0.088, 0.105, 0.1135, 1], [0.718, 0.004, 0.09, 0.1045, 0.1095, 1],
    [0.68, 0.005, 0.0918, 0.1045, 0.108, 1], [0.642, 0.006, 0.0938, 0.1055, 0.1085, 1], [PANTS_HEM, 0.007, 0.0955, 0.107, 0.11, 0.97],
    [PANTS_HEM - 0.004, 0.007, 0.0902, 0.1015, 0.1045, 0.5], [0.655, 0.005, 0.0815, 0.09, 0.094, 0.28],
  ];
  const fine = Math.max(1, Math.round(f.steps * 0.75));
  const total = (rows.length - 1) * fine;
  const read = (r, i) => {
    const n = Math.min(rows.length - 2, Math.floor(r / fine));
    const t = r / fine - n;
    const at = (q) => rows[clamp(q, 0, rows.length - 1)][i];
    // 折り返しの角は、丸めずに折る
    return n >= 6 || t === 0 ? mix(at(n), at(n + 1), t) : spline(at(n - 1), at(n), at(n + 1), n === 5 ? at(n + 1) : at(n + 2), t);
  };
  for (const side of [1, -1]) {
    // 上の段から順に張るので、面の向きがそろうように行を下から数える
    const base = s.sheet(total, cols, (row, col) => {
      const r = total - row;
      const q = side > 0 ? col : cols - col; // 右脚は、左脚の形を鏡に映す
      const u = q / cols;
      const y = read(r, 0);
      const form = outline(read(r, 2) * g, read(r, 3) * g, read(r, 4) * g, 1.05);
      const [ex, ez] = form(u);
      let p = [X + read(r, 1) + ex, y, ez];
      const inside = r > 6 * fine;
      const open = inside ? 1 : smooth(CROTCH, 0.73, y); // 0=腰の輪のまま 1=脚を包む筒
      if (open < 1) {
        const at = u > 0.875 ? u - 1 : u;
        let top;
        if (at <= 0.6251) { const [x, z] = seatLine(clamp((at + 0.125) / 1.5, 0, 0.5)); top = [x, y, z]; } else {
          const t = (at - 0.625) / 0.25;
          top = [0, y - 0.034 * Math.sin(t * Math.PI), mix(-seat[2], seat[1], t)];
        }
        p = [mix(top[0], p[0], open), mix(top[1], p[1], open), mix(top[2], p[2], open)];
      }
      const hem = smooth(0.74, PANTS_HEM, y);
      // すそは、布の重みでゆるく波打つ
      const wave = hem * (0.0035 * Math.sin(u * 18.85 + 0.8) + 0.002 * Math.sin(u * 31.4 + 2));
      p[0] += Math.sin(u * 6.2832) * wave; p[2] += Math.cos(u * 6.2832) * wave;
      p[0] = Math.max(p[0], inside ? 0.012 : 0.004 * open);
      const middle = smooth(0.045, 0.004, p[0]);
      const shadow = 1 - middle * (0.12 + 0.24 * smooth(0.85, 0.79, y));
      return { p: [p[0] * side, p[1], p[2]], uv: tileUV('shortsLeg', col / cols, inside ? 0.01 : clamp((y - PANTS_HEM) / (CROTCH - PANTS_HEM), 0, 1)), shade: read(r, 5) * shadow, w: pantsWeights(p[0] * side, p[1], side) };
    });
    s.weld(base + total * (cols + 1), cols + 1);
    const K = side > 0 ? 'L' : 'R';
    s.blob([side * X, 0.893, -0.004], [0.066 * g, 0.074 * g, 0.09 * g], weights({ [`hp${K}`]: 1 }), 'shortsLeg', { cols: f.ball[0], rows: f.ball[1], uv: [0.5, 0.8], ao: 0.9 });
  }
}

/** 脚の筋肉。外側広筋・内側広筋（ひざ上の張り）・ひざの皿・ふくらはぎの内と外・すねの平らな面 */
function muscle(p, x0, side, g) {
  const y = p[1];
  const x = (p[0] - x0) * side; // 外が＋
  const z = p[2];
  const r = Math.hypot(x, z) || 1;
  const a = Math.atan2(x, z); // 0=前、＋=外
  const near = (at, width) => { let d = Math.abs(a - at); if (d > Math.PI) d = Math.PI * 2 - d; return Math.exp(-((d / width) ** 2)); };
  const push = g * (
    0.0085 * near(0.75, 0.6) * bell(y, 0.62, 0.065) // 外側広筋
    + 0.0105 * near(-0.85, 0.5) * bell(y, 0.553, 0.033) // 内側広筋（ひざのすぐ上の、しずくの形）
    + 0.004 * near(0, 0.42) * bell(y, 0.64, 0.07) // 大腿直筋
    - 0.005 * near(0, 0.55) * bell(y, 0.518, 0.015) // 皿の上のくぼみ
    + 0.0068 * near(0, 0.46) * bell(y, 0.478, 0.021) // 皿
    - 0.003 * (near(0.95, 0.3) + near(-0.95, 0.3)) * bell(y, 0.476, 0.024) // 皿の両わきのくぼみ
    + 0.003 * near(0, 0.3) * bell(y, 0.427, 0.016) // 脛骨の出っぱり
    - 0.004 * near(Math.PI, 0.5) * bell(y, 0.475, 0.03) // ひざ裏
    + 0.0105 * near(-2.35, 0.55) * bell(y, 0.325, 0.056) // ふくらはぎの内側（低い位置まで張る）
    + 0.0088 * near(2.3, 0.55) * bell(y, 0.348, 0.05) // ふくらはぎの外側
    - 0.0035 * near(Math.PI, 0.22) * bell(y, 0.31, 0.05) // 内と外の間の筋
    - 0.004 * near(-0.45, 0.35) * bell(y, 0.27, 0.11) // すねの内側の平らな面
  );
  p[0] += (x / r) * push * side;
  p[2] += (z / r) * push;
}

/** 腿とひざの、くぼみに落ちる影。皿のふち・腿の筋肉の境目・ひざ裏 */
function relief(p, x0, side) {
  const y = p[1];
  const a = Math.atan2((p[0] - x0) * side, p[2]); // 0=前、＋=外
  const near = (at, width) => { let d = Math.abs(a - at); if (d > Math.PI) d = Math.PI * 2 - d; return Math.exp(-((d / width) ** 2)); };
  const rim = Math.hypot(a * 0.05, y - 0.478);
  return 1 - 0.2 * bell(rim, 0.031, 0.0085) * smooth(1.5, 0.9, Math.abs(a)) // 皿のふち
    - 0.12 * near(-0.28, 0.16) * bell(y, 0.56, 0.028) - 0.1 * near(0.34, 0.16) * bell(y, 0.575, 0.036) // 大腿直筋と、その両わきの境目
    - 0.12 * near(1.45, 0.22) * bell(y, 0.555, 0.05) // 腿の外側の筋
    - 0.16 * near(Math.PI, 0.6) * bell(y, 0.474, 0.014); // ひざ裏のしわ
}

function legs(s, f, k) {
  const g = k.leg;
  for (const side of [1, -1]) {
    const K = side > 0 ? 'L' : 'R';
    const [th, kn, sn, ft] = [`leg${K}`, `kn${K}`, `shin${K}`, `foot${K}`];
    const x0 = side * RIG.hip[0] * mix(1, k.waist, 0.6);
    const ring = (y, dx, r, size, v, ww, ao = 1, sq = 1, z = 0) => ({ at: [x0 + side * dx, y, z], r: [r[0] * size, r[1] * size, r[2] * size], v, w: weights(ww), ao, sq });
    const bend = (p) => muscle(p, x0, side, g);

    // 腿とひざ。すその中へ、太い腿が続いている
    s.sweep([
      ring(0.375, 0, [0.0495, 0.05, 0.052], g, 0.05, { [sn]: 1 }, 0.7),
      ring(0.41, 0, [0.0502, 0.0525, 0.0545], g, 0.12, { [sn]: 1 }, 0.86),
      ring(0.437, 0, [0.0498, 0.0548, 0.0535], g, 0.2, { [sn]: 0.72, [kn]: 0.28 }),
      ring(0.47, 0, [0.0528, 0.0588, 0.0538], g, 0.32, { [kn]: 1 }),
      ring(0.505, 0, [0.0558, 0.0612, 0.0582], g, 0.44, { [th]: 0.6, [kn]: 0.4 }),
      ring(0.55, 0.002, [0.0665, 0.0705, 0.0695], g, 0.56, { [th]: 1 }),
      ring(0.595, 0.005, [0.0762, 0.0805, 0.0798], g, 0.68, { [th]: 1 }, 0.9),
      ring(0.64, 0.009, [0.0785, 0.085, 0.0855], g, 0.8, { [th]: 1 }, 0.55),
      ring(0.7, 0.013, [0.069, 0.08, 0.083], g, 0.95, { [th]: 1 }, 0.4),
    ], { cols: f.leg, steps: f.steps, tile: 'skin', bend, shade: (p) => relief(p, x0, side) });
    s.blob([x0, 0.47, 0.001], [0.0498 * g, 0.0525 * g, 0.0525 * g], weights({ [kn]: 1 }), 'skin', { cols: f.ball[0], rows: f.ball[1], uv: [0.5, 0.4] });

    // ソックス。すねは平ら、ふくらはぎは後ろへ張り、足首で細くなる
    const thin = mix(1, g, 0.5);
    s.sweep([
      ring(0.055, 0, [0.0345, 0.046, 0.041], thin, 0, { [ft]: 1 }, 0.8, 1, -0.002),
      ring(0.088, 0, [0.0345, 0.0448, 0.0425], thin, 0.07, { [ft]: 0.6, [sn]: 0.4 }, 0.92, 1, -0.003),
      ring(0.12, 0, [0.0332, 0.0388, 0.0415], thin, 0.15, { [sn]: 0.92, [ft]: 0.08 }, 1, 1, -0.004),
      ring(0.17, 0, [0.0362, 0.0402, 0.0448], mix(thin, g, 0.5), 0.28, { [sn]: 1 }, 1, 1, -0.003),
      ring(0.23, 0.001, [0.0462, 0.0472, 0.0582], g, 0.44, { [sn]: 1 }),
      ring(0.29, 0.0015, [0.0572, 0.0535, 0.0725], g, 0.6, { [sn]: 1 }),
      ring(0.338, 0.0015, [0.0615, 0.0565, 0.0765], g, 0.74, { [sn]: 1 }),
      ring(0.383, 0.001, [0.0582, 0.0575, 0.0695], g, 0.87, { [sn]: 1 }),
      ring(0.418, 0, [0.0545, 0.0585, 0.0605], g, 0.97, { [sn]: 0.96, [kn]: 0.04 }),
      ring(0.426, 0, [0.0533, 0.0572, 0.0588], g, 1, { [sn]: 0.95, [kn]: 0.05 }),
      ring(0.418, 0, [0.0495, 0.0525, 0.0545], g, 0.98, { [sn]: 1 }, 0.5),
    ], { cols: f.leg, steps: f.steps, tile: 'socks', bend });

    boot(s, f, x0, side, weights({ [ft]: 1 }));
  }
}

/** スパイク。かかとの立ち上がり、土踏まず、つま先の反りがある形。底は濃い色 */
function boot(s, f, x0, side, w) {
  const [cols, rows] = f.boot;
  const base = s.count;
  for (let r = 0; r <= rows; r++) {
    const e = (r / rows - 0.5) * Math.PI;
    for (let c = 0; c <= cols; c++) {
      const a = (c / cols) * Math.PI * 2;
      const sx = Math.sin(a) * Math.cos(e);
      const cz = Math.cos(a) * Math.cos(e);
      const t = clamp((cz + 1) / 2, 0, 1); // 0=かかと 1=つま先
      const z = mix(-0.078, 0.196, t);
      const half = 0.0375 + 0.0125 * smooth(0.3, 0.72, t) - 0.012 * smooth(0.84, 1, t);
      const curveIn = -side * 0.007 * smooth(0.35, 1, t); // 足は少し内側へ反る
      const top = mix(0.105, 0.041, smooth(0.3, 0.9, t)) - 0.008 * smooth(0.9, 1, t);
      const up = Math.sin(e);
      const sole = 0.012 + 0.006 * smooth(0.86, 1, t) + 0.004 * bell(t, 0.42, 0.14);
      const y = up > 0 ? 0.026 + up * (top - 0.026) * 1.03 : mix(0.026, sole, clamp(-up * 2.4, 0, 1));
      const px = Math.sign(sx) * Math.abs(sx) ** 0.72 * half * (up > 0 ? 1 - 0.1 * up : 1 - 0.1 * clamp(-up * 2, 0, 1));
      s.vertex([x0 + px + curveIn, y, z], tileUV('boots', clamp(t, 0.02, 0.98), y < 0.0265 && up < 0.05 ? 0.08 : clamp(0.3 + ((y - 0.026) / 0.08) * 0.66, 0.3, 0.97)), up < -0.1 ? 0.8 : 1, w);
    }
    s.seams.push([base + r * (cols + 1), base + r * (cols + 1) + cols]);
  }
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) { const a = base + r * (cols + 1) + c; const b = a + cols + 1; s.idx.push(a, a + 1, b, a + 1, b + 1, b); }
  for (const [x, z] of f.finger ? [[-0.024, 0.135], [0.024, 0.135], [-0.03, 0.085], [0.03, 0.085], [-0.021, -0.045], [0.021, -0.045]] : []) s.blob([x0 + x, 0.009, z], [0.006, 0.0095, 0.006], w, 'boots', { cols: 6, rows: 3, uv: [0.5, 0.17] });
}

/**
 * 体の表面を作る。
 * @param k {chest, waist, arm, leg, neck, shoulder: 太さの倍率, head: 頭の大きさの倍率（省くと1）, keeper: 手袋と長袖にするか}
 */
function bodyGeometry(THREE, k, quality) {
  const f = FINE[quality] ?? FINE.match;
  const s = new Skin();
  shirt(s, f, k);
  neck(s, f, k);
  arm(s, f, k, 1);
  arm(s, f, k, -1);
  shorts(s, f, k);
  legs(s, f, k);
  return s.build(THREE);
}
Object.assign($out, { COLLAR_BAND, shirtHeight, throatShade });
},

'js/player/head-3d.js': ($out) => {
Object.assign($out, { uOf, headPoint, headGeometry });
// 頭の形。輪郭と鼻の選択を、頭の表面の位置の式に変える。髪とひげも同じ式の上に乗る。
const { neckGirth, throatShade } = $use('js/player/body-3d.js');
const { RIG } = $use('js/player/rig-3d.js');
const { MeshBuilder, bell, clamp, mix, smooth, spline } = $use('js/player/mesh-kit.js');

/** 頭の付け根（首の上）から頭の中心までの高さと、頭の半径（m） */
const HEAD = Object.freeze({ cy: 0.146, rx: 0.0765, ry: 0.119, rz: 0.095 });
/** 体に載せるときの頭の大きさ [横, 縦, 前後]。身長178cmの選手が、髪を除いて約7頭身になる。顔・髪・耳は、上の寸法で作ってから、頭ごとこの倍率にする */
const HEAD_SCALE = Object.freeze([1.15, 1.075, 1.12]);

// 輪郭。
// jaw: エラの幅（目の高さの幅を1とした割合） / full: ほおの下のふくらみ / lift: エラの角の高さ（大きいほど上がり、あごの線が急になる）
// chin: あご先の出 / point: あご先の細さ（大きいほどとがる） / wide: 横幅 / tall: 縦の長さ / cheek: ほお骨の張り / hollow: ほおのそげ
const FACE = Object.freeze({
  oval: { jaw: 0.75, full: 0.002, lift: 0.373, chin: 1, point: 1.1, wide: 0.985, tall: 1, cheek: 0.9, hollow: 1 },
  round: { jaw: 0.805, full: 0.008, lift: 0.4, chin: 0.72, point: 0.9, wide: 1.035, tall: 0.965, cheek: 1.35, hollow: 0.1 },
  square: { jaw: 0.832, full: 0.016, lift: 0.29, chin: 1.1, point: 0.88, wide: 1.01, tall: 0.985, cheek: 0.9, hollow: 0.9 },
  sharp: { jaw: 0.68, full: -0.012, lift: 0.388, chin: 1.2, point: 1.18, wide: 0.975, tall: 1.005, cheek: 0.95, hollow: 1.15 },
  long: { jaw: 0.764, full: -0.007, lift: 0.325, chin: 1.1, point: 0.98, wide: 0.945, tall: 1.05, cheek: 0.7, hollow: 1.1 },
});
// 鼻。root: 目の間の高さ / tip: 鼻先の高さ / wide: 横幅 / up: 鼻先の上がり（m）
const NOSE = Object.freeze({
  normal: { root: 1, tip: 1, wide: 1, up: 0 }, high: { root: 1.42, tip: 1.13, wide: 0.93, up: 0 },
  wide: { root: 0.82, tip: 0.94, wide: 1.3, up: 0 }, small: { root: 0.78, tip: 0.8, wide: 0.88, up: 0.0014 },
});
// 目のまわり。deep: 目のくぼみの深さ / puff: まぶたの厚ぼったさ
const LIDS = Object.freeze({
  normal: { deep: 1, puff: 1 }, sharp: { deep: 1.08, puff: 0.8 }, round: { deep: 1.05, puff: 1.12 },
  narrow: { deep: 0.72, puff: 1.2 }, droopy: { deep: 1, puff: 1.05 }, single: { deep: 0.62, puff: 1.45 },
});
// 口。wide: 横幅の半分（顔の座標） / lip: くちびるの厚み
const LIPS = Object.freeze({
  normal: { wide: 0.248, lip: 1 }, wide: { wide: 0.282, lip: 1 }, thin: { wide: 0.222, lip: 0.6 }, full: { wide: 0.23, lip: 1.32 }, smile: { wide: 0.25, lip: 0.92 },
});
/** 口の高さ（顔の座標）。絵（face-texture.js）と、くちびるの立体がそろうように、ここで決める */
const MOUTH_Y = -0.485;
/** あごのふちの高さ（顔の座標）。ここより下は、首へ向かって引きこむ、あごの裏の面 */
const JAW_Y = -0.86;

/** @param neck 首の太さの倍率（頭の大きさを1として）。頭の後ろの下のふちを、この太さの首へつなぐ */
const headShape = (appearance, neck = 1) => ({ ...FACE[appearance.face], neck, nose: NOSE[appearance.nose], lids: LIDS[appearance.eyes], lips: LIPS[appearance.mouth] });

// ---- 正面の真ん中の線（横顔） ----------------------------------------------
// どれも [顔の座標の高さ, m]。横顔は、この線がそのまま輪郭になる。数を変えたら、横からの写真で確かめる。

/** 鼻とくちびるを除いた、顔の前の面の出 */
const PLANE = spline([[-0.86, 0.0806], [-0.8, 0.0846], [-0.72, 0.0868], [-0.62, 0.088], [-0.53, 0.0902], [-0.44, 0.0914], [-0.34, 0.0908], [-0.22, 0.0881], [-0.1, 0.0857], [0, 0.085], [0.09, 0.086], [0.19, 0.0884], [0.3, 0.0862], [0.42, 0.0816]]);
/** 目の高さから下への長さ。口からあご先までを、実際の顔の割合にそろえる */
const DOWN = spline([[-0.86, -0.1022], [-0.74, -0.0908], [-0.6, -0.0755], [-0.485, -0.061], [-0.345, -0.0412], [-0.2, -0.0238], [-0.1, -0.0119], [0, 0]]);
/** 鼻の高さ。目の間から鼻先まで、まっすぐ伸びて丸く終わる */
const RIDGE = spline([[-0.385, 0], [-0.352, 0.0012], [-0.33, 0.0048], [-0.306, 0.0112], [-0.282, 0.0162], [-0.256, 0.0189], [-0.228, 0.0193], [-0.18, 0.0171], [-0.09, 0.0119], [0, 0.0064], [0.09, 0.0017], [0.17, 0]]);
/** 鼻先の下がり。鼻の下の面を、くちびるのほうへ、わずかに上向きに折り返す */
const TIP_DOWN = spline([[-0.36, 0], [-0.33, 0.0003], [-0.3, 0.0014], [-0.27, 0.0021], [-0.235, 0.0015], [-0.19, 0.0004], [-0.14, 0]]);
/** 鼻の横幅（顔の座標） */
const NOSE_W = spline([[-0.36, 0.1], [-0.3, 0.118], [-0.24, 0.126], [-0.17, 0.108], [-0.08, 0.09], [0.02, 0.08], [0.12, 0.092]]);
/** 目の高さの幅からエラの幅への減り方。0=目の高さの幅、1=エラの幅 */
const NARROW = spline([[-0.86, 1], [-0.7, 0.8], [-0.5, 0.48], [-0.32, 0.22], [-0.16, 0.06], [0, 0]]);

/** 正面ほど細かくなるように、テクスチャの横位置(0〜1)と向き(角度)を対応させる */
const WARP = 0.5;
const angleOf = (u) => { const t = u * 2 - 1; return Math.PI * t - WARP * Math.sin(Math.PI * t); };
function uOf(angle) {
  let t = angle / Math.PI;
  for (let i = 0; i < 8; i++) t -= (Math.PI * t - WARP * Math.sin(Math.PI * t) - angle) / (Math.PI * (1 - WARP * Math.cos(Math.PI * t)));
  return (t + 1) / 2;
}
/** 絵の横位置 u で、頭の同じ長さが絵の何割の幅になるか（正面が1。横顔ほど小さい） */
const squeeze = (u) => (1 - WARP) / (1 - WARP * Math.cos(Math.PI * (u * 2 - 1)));

/** 目から上の丸み。目の高さが1、頭頂が0。ただの卵より上を張らせて、頭のてっぺんをとがらせない */
const dome = (fy) => Math.sqrt(Math.max(0, 1 - Math.max(0, fy) ** 2.55));
/** 頭頂の高さの割合。上を張らせたぶん、少しだけ低くする */
const TOP = 0.97;
/** 目から上の、頭の横幅の半分 */
const upperWidth = (fy) => dome(fy) ** 0.92 * HEAD.rx * (1 + 0.03 * bell(fy, 0.4, 0.32));
const TEMPLE = upperWidth(0);

/** あごのふちより上の、頭の表面。引数は headPoint と同じ */
function skull(shape, th, fy) {
  const flat = Math.sqrt(Math.max(0, 1 - fy * fy));
  const [sin, cos] = [Math.sin(th), Math.cos(th)];
  const sx = sin * flat;
  const side = Math.abs(sx);
  const low = smooth(0.05, -1, fy);
  const jaw = smooth(-0.05, JAW_Y, fy); // 0=目の高さ、1=あごのふち

  // 横幅。目から上は卵、目から下はエラへ向かってすぼまる
  const width = shape.wide * (fy >= 0 ? upperWidth(fy) : TEMPLE * mix(1, shape.jaw, NARROW(fy)) * (1 + shape.full * bell(fy, -0.52, 0.17)));
  // 上から見た断面。上のほうは少し角ばらせて、こめかみから頬を平らに見せ、あごのふちでは馬蹄の形にする
  let x = Math.sign(sin) * Math.abs(sin) ** mix(0.9, shape.point, smooth(-0.5, JAW_Y, fy)) * width;
  const plane = mix(PLANE(fy), dome(fy) ** 0.9 * HEAD.rz * 0.905, smooth(0.22, 0.5, fy));
  let z = cos >= 0 ? cos ** mix(0.82, 1, jaw) * plane : cos * (fy > 0 ? dome(fy) : flat) * HEAD.rz * 1.04 * (1 - 0.62 * low);
  // あごの線。あご先からエラの角までは、横から見てまっすぐ上がり、角からは耳たぶの下へ折れる。後ろは、えり足へなだらかにつなぐ
  const rise = shape.lift * (cos > 0.3 ? 1 - cos : 1 - Math.max(0, cos + 0.3) ** 2 / 1.2) + 0.11 * smooth(0.46, -0.34, cos) - (shape.lift - 0.17) * smooth(-0.2, -1, cos);
  let y = (fy >= 0 ? fy * HEAD.ry * TOP : DOWN(fy)) * (1 - rise * smooth(-0.14, JAW_Y, fy));

  // 骨格：ほお骨を外へ張り、その下を浅くへこませて、エラの角でもう一度出す
  const turn = Math.abs(th) / Math.PI * 180;
  const bone = 0.0034 * shape.cheek * bell(turn, 52, 19) * bell(fy, -0.11, 0.12)
    - 0.003 * shape.hollow * bell(turn, 52, 18) * bell(fy, -0.44, 0.2) // ほお骨の下のそげ
    - 0.002 * bell(turn, 66, 16) * bell(fy, 0.24, 0.16) // こめかみ
    + 0.012 * Math.max(0, shape.jaw - 0.74) * bell(turn, 72, 16) * bell(fy, -0.7, 0.16); // エラの角
  x += sin * bone;
  z += cos * bone;

  const front = smooth(-0.15, 0.35, cos * flat);
  if (front > 0) {
    const { root, tip, wide, up } = shape.nose;
    const { deep, puff } = shape.lids;
    const { wide: mouth, lip } = shape.lips;
    const tall = mix(root, tip, smooth(0.04, -0.2, fy));
    const across = Math.exp(-((side / (NOSE_W(fy) * wide)) ** 2.3)); // 鼻すじは、上を平らに、わきをなだらかに落とす
    const wing = bell(side, 0.132 * wide, 0.05 * wide) * bell(fy, -0.268, 0.042);
    let out = RIDGE(fy) * tall * across;
    out += 0.0068 * wing * mix(1, tip, 0.5); // 小鼻
    y -= (TIP_DOWN(fy) * across + 0.0012 * wing - up * across * smooth(-0.12, -0.24, fy) * smooth(-0.36, -0.3, fy)) * front;
    out -= 0.0074 * deep * bell(side, 0.36, 0.17) * bell(fy, 0.045, 0.11); // 眼のくぼみ
    out -= 0.0026 * deep * bell(side, 0.19, 0.065) * bell(fy, 0.06, 0.08); // 目頭
    out += 0.004 * bell(side, 0.33, 0.25) * bell(fy, 0.2, 0.07); // 眉の骨
    out += 0.0036 * puff * bell(side, 0.378, 0.17) * bell(fy, 0.022, 0.066); // まぶたの下の、眼球の丸み
    out += 0.0022 * shape.cheek * bell(side, 0.5, 0.18) * bell(fy, -0.17, 0.16);
    const lips = Math.max(0, 1 - (sx / (mouth * 1.12)) ** 2) ** 2; // 口角へ向かって、なだらかに消える
    out += 0.0031 * lip * lips * bell(fy, MOUTH_Y + 0.024, 0.032); // 上くちびる
    out += 0.0033 * lip * lips * bell(fy, MOUTH_Y - 0.034, 0.034); // 下くちびる
    out -= 0.0014 * lips * bell(fy, MOUTH_Y, 0.01); // 合わせ目
    out -= 0.0016 * bell(side, mouth * 1.08, 0.06) * bell(fy, MOUTH_Y, 0.06); // 口角のくぼみ
    out -= 0.0014 * bell(sx, 0, 0.2) * bell(fy, -0.605, 0.04); // くちびるの下のくぼみ
    out -= 0.0009 * bell(sx, 0, 0.034) * bell(fy, -0.395, 0.035); // 鼻の下の溝
    out += 0.0034 * shape.chin * bell(sx, 0, 0.23) * bell(fy, -0.75, 0.09); // あご先
    z += out * front;
  }
  return [x, HEAD.cy + y * shape.tall, z];
}

// ---- あごの裏と、首への流れ ------------------------------------------------
// あごの線（エラの角から先は、耳たぶの下へ上がる線）から下は、頭の面の傾きのまま丸く折れて、首のまわりの「輪」へ下りる1本の曲線にする。
// 輪の高さは、のどからうなじまでほぼ同じ。エラの角は輪より高いので、エラの下は、首の面へなだらかに下りる斜面になる。
// 輪をあごの線に沿って上げると、首がエラの裏へ突き刺さって見える。

/** 足もとから頭の付け根までの高さ(m) */
const NECK_BASE = RIG.hips + RIG.spine + RIG.neck[1];
/** 頭の寸法の高さ y での、首の断面 [横の半径, 前の半径, 後ろの半径, 前後のずれ] */
const neckOf = ({ neck }, y) => {
  const [x, front, back, shift] = neckGirth(NECK_BASE + y * HEAD_SCALE[1]);
  return [(x * neck) / HEAD_SCALE[0], (front * neck) / HEAD_SCALE[2], (back * neck) / HEAD_SCALE[2], (shift - RIG.neck[2]) / HEAD_SCALE[2]];
};
/** 首の真ん中から見た、点の遠さ。1で、首の表面 */
const awayFrom = ([ax, front, rear, shift], x, z) => Math.hypot(x / ax, (z - shift) / (z > shift ? front : rear)) || 1e-6;

/** あごの線の高さ（顔の座標）。cos は向きの余弦。正面から頬まではあごのふち。エラの角から後ろは、耳たぶの下まで上がって、うなじへ続く */
const edgeAt = (cos) => mix(JAW_Y, -0.16, smooth(0.42, -0.12, cos));
/** 首の面にとけこむ輪の高さ（頭の寸法）。あごの短い輪郭ほど高い */
const ringAt = (shape, cos) => HEAD.cy - mix(0.109 * shape.tall, 0.101, smooth(0.7, 0, cos));
/** あごの線から面の端までのうち、輪に着くまでの割合。残りは、首の面に重ねたまま、すかして消す端 */
const RING = 0.84;
const HIDE = 0.014; // すかして消す幅(m)
/** あごの線での折れの丸みと、輪へ着く前のくぼみの長さ（m）。[正面, 耳の下, 後ろ]。後ろは、折れ目が耳の高さの横線に見えないように、大きく丸める */
const BEND = [0.0125, 0.014, 0.03];
const LAND = [0.036, 0.044, 0.036];
const around = ([a, b, c], cos) => mix(mix(a, b, smooth(0.42, -0.1, cos)), c, smooth(0, -0.42, cos));

/** あごの線から下の点。t は、0=あごの線、RING=首の表面にぴったり付く輪、1=すけて消える端 */
function under(shape, th, start, t) {
  const cos = Math.cos(th);
  const from = skull(shape, th, start);
  const above = skull(shape, th, start + 0.03);
  const ring = ringAt(shape, cos);
  // 首の真ん中から見た [遠さ, 高さ] で曲線を引き、向きは変えずに下ろす。遠さが1を下回らないので、首の面がエラの下から突き出ない
  const size = neckOf(shape, ring);
  const flat = ([x, y, z]) => [awayFrom(size, x, z), y];
  const [p0, p1] = [flat(from), flat(above)];
  const back = smooth(0.42, -0.1, cos);
  const slope = [p0[0] - p1[0], p0[1] - p1[1]];
  const bend = around(BEND, cos) / (Math.hypot(slope[0] * size[0], slope[1]) || 1); // 折れ目の丸み
  const e = Math.max(0, (t - RING) / (1 - RING));
  const q = Math.min(1, t / RING) ** mix(1.25, 1.1, back);
  const s = 1 - q;
  const inner = 1.006; // 首の面の、ごくわずかに外
  const b = [Math.max(mix(inner, p0[0], 0.3), p0[0] + slope[0] * bend), p0[1] + slope[1] * bend];
  const c = [inner, ring + around(LAND, cos)]; // 首の面に沿って着く
  const at = (i, d) => s ** 3 * p0[i] + 3 * s * s * q * b[i] + 3 * s * q * q * c[i] + q ** 3 * d;
  const far = e > 0 ? mix(inner, 1, e) : at(0, inner);
  const y = e > 0 ? ring - HIDE * e : at(1, ring);
  // 遠さを、その高さの首の太さに合わせて位置へ戻す
  const own = neckOf(shape, y);
  const k = far / p0[0];
  const fit = smooth(0, 1, q);
  const ax = mix(size[0], own[0], fit) / size[0];
  const dz = from[2] > size[3] ? mix(size[1], own[1], fit) / size[1] : mix(size[2], own[2], fit) / size[2];
  return [from[0] * k * ax, y, mix(size[3], own[3], fit) + (from[2] - size[3]) * k * dz];
}

/**
 * 頭の表面の位置。
 * @param th 正面が0、+X側が正の角度
 * @param fy 高さ。目が0、頭頂が1、あご先のふちが JAW_Y。あごの線から下 -1 までは、あごの裏と首へ続く面
 * @returns {{p:[number,number,number], n:[number,number,number]}} 位置と、おおよその外向き
 */
function headPoint(shape, th, fy) {
  const cos = Math.cos(th);
  const start = edgeAt(cos);
  const t = Math.max(0, (start - fy) / (1 + start));
  const p = t > 0 ? under(shape, th, start, t) : skull(shape, th, fy);
  const flat = Math.sqrt(Math.max(0, 1 - fy * fy));
  const n = [Math.sin(th) * flat / HEAD.rx, fy / HEAD.ry, Math.cos(th) * flat / HEAD.rz];
  const l = Math.hypot(...n);
  return { p, n: [n[0] / l, n[1] / l, n[2] / l] };
}

/** 面の細かさの配り方。鼻・口・目のある正面を細かく、髪に隠れる後ろを粗くする */
const FINE = 0.68;
const meshAngle = (u) => { const t = u * 2 - 1; return Math.PI * t - FINE * Math.sin(Math.PI * t); };
const rowWeight = (fy) => 0.62 + 2.1 * bell(fy, -0.27, 0.11) + 1.1 * bell(fy, MOUTH_Y, 0.075) + 0.8 * bell(fy, 0.02, 0.12) + 0.5 * bell(fy, -0.8, 0.07) + 2.4 * bell(fy, -0.88, 0.026) + 1.6 * bell(fy, -0.95, 0.03);
/** 段の番号から高さ（顔の座標）への表 */
function rowHeights(rows) {
  const steps = 720;
  const sum = [0];
  for (let i = 0; i < steps; i++) sum.push(sum[i] + rowWeight(Math.sin(((i + 0.5) / steps - 0.5) * Math.PI)));
  const out = [];
  let i = 0;
  for (let r = 0; r <= rows; r++) {
    const want = (r / rows) * sum[steps];
    while (i < steps - 1 && sum[i + 1] < want) i++;
    out.push(Math.sin(((i + (want - sum[i]) / (sum[i + 1] - sum[i])) / steps - 0.5) * Math.PI));
  }
  return out;
}

/**
 * 頭の形。正面の中央がテクスチャの真ん中(u=0.5)に来る。耳も同じ形に入れ、絵はほおの肌のところを使う。
 * @param ear 耳の細かさ [横, 縦]
 */
function headGeometry(THREE, shape, cols, rows, ear) {
  const heights = rowHeights(rows);
  const shades = [];
  const spots = []; // 頂点ごとの [向き, 高さ]
  const b = new MeshBuilder({ veiled: true }).grid(cols, rows, (u, v) => {
    const th = meshAngle(u);
    // あごの線がいつも同じ段に来るように、段の高さを向きごとにずらす（線が面の途中を斜めに横切ると、細かいしわになる）
    const h = clamp(heights[Math.round(v * rows)], -1, 1);
    const edge = edgeAt(Math.cos(th));
    const fy = h >= 0 ? h : h >= JAW_Y ? (h / JAW_Y) * edge : edge + ((JAW_Y - h) / (1 + JAW_Y)) * (-1 - edge);
    const { p } = headPoint(shape, th, fy);
    // あごの線から下は、首に近づくほど、首の肌と同じ影へそろえる
    const size = neckOf(shape, p[1]);
    const near = smooth(1.45, 1.04, awayFrom(size, p[0], p[2])) * smooth(0, 0.12, (edge - fy) / (1 + edge));
    spots.push([th, fy]);
    shades.push(mix(1, throatShade(p[0] * HEAD_SCALE[0], NECK_BASE + p[1] * HEAD_SCALE[1], (p[2] - size[3]) * HEAD_SCALE[2]), near));
    const end = ((edge - fy) / (1 + edge) - RING) / (1 - RING); // 首の肌との境目が線に見えないように、少しずつすかす（skin-light.js の VEIL）
    return [...p, uOf(th), Math.asin(fy) / Math.PI + 0.5, 1, smooth(0.95, 0.05, end)];
  });
  const skin = b.count;
  addEar(b, shape, 1, ...ear);
  addEar(b, shape, -1, ...ear);
  const g = b.build(THREE);
  const { position: at, normal } = g.attributes;
  shades.forEach((v, i) => g.attributes.color.setXYZ(i, v, v, v)); // 4つ目の値（濃さ）は、そのまま残す
  // 頂点の間が広い試合中の選手は、耳の後ろから首への面の向きを、式から直に求める。面の割り方が、しわに見えない
  if (cols < 100) spots.forEach(([th, fy], i) => {
    const k = smooth(0.2, -0.15, Math.cos(th)) * smooth(0.08, -0.08, fy);
    if (k === 0) return;
    const [p, side, up] = [[th, fy], [th + 0.01, fy], [th, Math.min(1, fy + 0.01)]].map((q) => headPoint(shape, ...q).p);
    const [a, c] = [side.map((v, j) => v - p[j]), up.map((v, j) => v - p[j])];
    const n = [a[1] * c[2] - a[2] * c[1], a[2] * c[0] - a[0] * c[2], a[0] * c[1] - a[1] * c[0]];
    const l = Math.hypot(...n) || 1;
    const m = [normal.getX(i), normal.getY(i), normal.getZ(i)].map((v, j) => mix(v, n[j] / l, k));
    const long = Math.hypot(...m) || 1;
    normal.setXYZ(i, m[0] / long, m[1] / long, m[2] / long);
  });
  // 輪から下は、面の向きも首とそろえる（光の当たり方が変わって、つなぎ目が線に見えないように）
  for (let i = 0; i < skin; i++) {
    const [x, y, z] = [at.getX(i), at.getY(i), at.getZ(i)];
    const ring = ringAt(shape, Math.cos(spots[i][0]));
    const k = smooth(ring + 0.014, ring + 0.004, y);
    if (k === 0) continue;
    const far = (yy) => awayFrom(neckOf(shape, yy), x, z);
    if (far(y) > 1.03) continue; // あごの裏
    const [ax, front, rear, shift] = neckOf(shape, y);
    const [nx, ny, nz] = [x / ax ** 2, (far(y + 0.004) - far(y - 0.004)) / 0.008, (z - shift) / (z > shift ? front : rear) ** 2]; // 首は下へ行くほど太いので、少し上を向く
    const l = Math.hypot(nx, ny, nz) || 1;
    const n = [mix(normal.getX(i), nx / l, k), mix(normal.getY(i), ny / l, k), mix(normal.getZ(i), nz / l, k)];
    const long = Math.hypot(...n) || 1;
    normal.setXYZ(i, n[0] / long, n[1] / long, n[2] / long);
  }
  return g;
}

/**
 * 耳。外のふち（耳輪）が巻き、その内側の溝、Yの字の盛り上がり（対耳輪）、深くくぼんだ穴のまわり、手前の小さな出っぱり、
 * やわらかい耳たぶでできた形。前の付け根を軸に、後ろへ向かって頭から開く。side は +1 が +X 側
 */
function addEar(b, shape, side, cols, rows) {
  const at = headPoint(shape, side * Math.PI * 0.512, -0.05).p;
  const [tu, tv] = [uOf(side * 0.62), Math.asin(-0.27) / Math.PI + 0.5]; // ひげも髪も描かれない、ほおの前のほう
  const FRONT = 0.72; // 格子の縦のうち、表の面に使う割合。残りは裏へ回りこむ面
  b.grid(cols, rows, (u, v) => {
    const a = side * u * Math.PI * 2; // 左右で面の表裏がそろう向きに回る
    const [ca, sa] = [Math.cos(a), Math.sin(a)]; // ca=前が＋、sa=上が＋
    const face = Math.min(1, v / FRONT);
    const behind = Math.max(0, (v - FRONT) / (1 - FRONT));
    const r = face * (1 - 0.42 * behind ** 1.35);
    // 輪郭。上と後ろは張り、下は耳たぶへ細る
    const low = smooth(-0.1, -1, sa);
    const wide = (ca > 0 ? 0.0132 : 0.0182 + 0.002 * smooth(0, 0.8, sa)) * (1 - 0.22 * low);
    const fwd = ca * r * wide;
    const up = sa * r * (sa > 0 ? 0.031 : 0.0305) + 0.002;
    const rim = smooth(-0.92, -0.35, sa) * smooth(1.02, 0.62, ca); // 耳輪は、前の付け根から上・後ろを回って耳たぶの手前まで
    const spine = smooth(-0.75, -0.2, sa) * smooth(0.35, -0.25, ca); // 対耳輪は後ろ寄り
    const bowl = Math.hypot(fwd - 0.0012, (up + 0.0035) * 0.72); // 穴のまわりのくぼみまでの距離
    const out = 0.0055
      + 0.0042 * rim * bell(face, 0.93, 0.13)
      - 0.0032 * rim * bell(face, 0.74, 0.1)
      + 0.0032 * spine * bell(face, 0.56, 0.12)
      - 0.0062 * smooth(0.0088, 0.0022, bowl)
      + 0.0042 * bell(fwd, 0.0098, 0.0032) * bell(up, -0.004, 0.0062) // 手前の出っぱり（耳珠）
      + 0.0016 * low * bell(face, 0.55, 0.5); // 耳たぶのふくらみ
    const open = 0.3 * Math.max(0, 0.0115 - fwd); // 後ろへ行くほど頭から離れる
    const away = mix(out + open + 0.05 * up, -0.006, smooth(-0.1, 1, behind) ** 1.15); // 裏の面は、頭の中まで届かせる。途中で切ると、後ろから見たときに耳が浮き、すきまから向こうが見える
    // くぼみと溝、裏の付け根に落ちる影
    const light = (1 - 0.5 * smooth(0.0098, 0.003, bowl)) * (1 - 0.26 * rim * bell(face, 0.75, 0.1)) * (1 - 0.45 * smooth(0.1, 1, behind));
    return [at[0] + side * away, at[1] + up, at[2] - 0.0035 + fwd - up * 0.2, tu, tv, light];
  });
}
Object.assign($out, { HEAD, HEAD_SCALE, MOUTH_Y, JAW_Y, headShape, angleOf, squeeze, edgeAt });
},

'js/player/hair-3d.js': ($out) => {
Object.assign($out, { hairUnder, hairGeometry, cropGeometry, bandGeometry, paintStrands, paintStubble });
// 髪型の立体。頭の表面の式(head-3d.js)の上に、2種類の形を重ねて作る。
//   ・かたまり(mass) … 頭に沿う1枚のなめらかな面。厚みで髪型の輪郭を作り、毛の流れに沿った大きな束の丸みと、
//                       先が重なる段（レイヤー）を面そのものに彫り込む。球や円すいを並べないので、粒やとげに見えない
//   ・毛束(tuft)     … 前髪・えり足・結んだ先など、面から離れて垂れる所だけに足す、幅の広いなめらかな束
//   ・刈った毛(crop) … 坊主と、ツーブロック・後ろ結びの刈り上げに使う。薄い面を何枚も重ね、上の面ほど粒をまばらに抜いて、
//                       1本ずつ立った短い毛と、すきまの地肌に見せる。材料が違うので、ほかの髪とは別の形にする（cropGeometry）
// 毛の流れは「分け目（つむじ）の線」から外へ向かう。線を1点に縮めればつむじ、額の前に置けばオールバック、後ろの結び目に置けば結び髪になる。
// 髪型を増やすときは STYLES に1つ足す。
const { angleOf, headPoint, HEAD, uOf } = $use('js/player/head-3d.js');
const { bell, clamp, MeshBuilder, mix, smooth, seeded, spline } = $use('js/player/mesh-kit.js');

const RAD = Math.PI / 180;
const TAU = Math.PI * 2;

/** 生え際の高さ（顔の座標）。向き th は正面が0。84度あたりがもみあげ、180度がえり足 */
const LINE = [[0, 0.592], [15, 0.612], [30, 0.602], [42, 0.548], [52, 0.474], [64, 0.35], [74, 0.12], [82, -0.12], [88, -0.1], [95, 0.17], [106, 0.15], [120, -0.06], [138, -0.34], [158, -0.47], [180, -0.49]];
const EDGE = spline(LINE);
/** 刈った毛の生え際。そろえて刈ってあるので、ゆらぎのないなめらかな線 */
const trimmed = (th) => EDGE(Math.abs(th) / RAD);
/** 伸ばした髪の生え際。毛のばらつきのぶん、わずかにゆらぐ（loose はその割合）。耳の真上は、ふちが耳の後ろに隠れるまで下げる */
const hairline = (th, loose = 1) => trimmed(th) - 0.05 * bell(Math.abs(th) / RAD, 98, 9) + loose * (0.008 * Math.sin(th * 23 + 1) + 0.006 * Math.sin(th * 41));
/** 刈った毛が、生え際から上へ向かって濃くなりきるまでの幅（顔の座標）。額は狭く、耳の後ろからえり足は広い */
const taper = (th) => mix(0.1, 0.27, smooth(92, 135, Math.abs(th) / RAD));

/**
 * 面の縦の列を置く向き。at(u) は [向き, 絵の横位置] を返す。
 * cols が 0 のとき（列をあまり使えない、遠くの選手）は、生え際を決める点の真上にだけ列を置き、もみあげや耳の後ろの線が階段にならないようにする
 */
const SPOTS = LINE.map(([a]) => a * RAD);
const FEW = [...SPOTS.slice(1).map((a) => -a).reverse(), ...SPOTS].map((th) => [th, uOf(th)]);
const lanes = (cols) => (cols ? { cols, at: (u) => [angleOf(u), u] } : { cols: FEW.length - 1, at: (u) => FEW[Math.round(u * (FEW.length - 1))], few: true });

/** 向きを -π〜π に直す */
const wrapped = (th) => (th > Math.PI ? th - TAU : th < -Math.PI ? th + TAU : th);
const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const hash = (n, s = 0) => { let h = (Math.imul(n | 0, 374761393) + Math.imul(s + 11, 668265263)) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };

// ---- 毛の流れ -------------------------------------------------------------

/**
 * 頭を真上から開いた平面（中心=頭頂、下が額側、長さの単位は rad）に、分け目の線を引く。
 * 返す関数は、頭の表面の点（headPoint の p）について [線のまわりのどの方角か（-π〜π）, 線からの距離] を答える。毛は線から外へまっすぐ伸びる。
 * 向きと高さの番号ではなく、実際の位置から求める。頭の式は真横を境に伸び方が変わるので、番号で引くと、そこで毛の流れが折れて縦の線に見える。
 * @param front 線の額側の端 [左(+)右(−), 前(+)後ろ(−)]  @param back 線の後ろ側の端
 */
function comb(front, back = front) {
  const [ax, az] = front;
  const [dx, dz] = [back[0] - ax, back[1] - az];
  const len = Math.hypot(dx, dz);
  const [ux, uz] = len > 1e-6 ? [dx / len, dz / len] : [0, -1];
  const turn = 0.95; // 線の端をぐるりと回る所の、1rad あたりの長さ
  const half = Math.PI * turn + len;
  return (p) => {
    const [x, y, z] = [p[0] / HEAD.rx, (p[1] - HEAD.cy) / HEAD.ry, p[2] / HEAD.rz];
    const wide = Math.hypot(x, z);
    const k = Math.atan2(wide, y) / (wide || 1); // 真上からの角度を、平面の長さにする
    const [px, pz] = [k * x - ax, k * z - az];
    const t = clamp(px * ux + pz * uz, 0, len);
    const [qx, qz] = [px - ux * t, pz - uz * t];
    const d = Math.hypot(qx, qz);
    const ahead = -(qx * ux + qz * uz); // 線の延長より前にあるぶん
    const out = -(qx * uz - qz * ux); // 線から左へ離れたぶん
    const a = Math.atan2(Math.abs(out), ahead); // 0=前、π/2=真横、π=後ろ
    return [Math.sign(out || 1) * Math.PI * ((a * turn + t) / half), d];
  };
}

/** 耳の付け根のまわり（1=耳の真下）。ここの髪が厚いと、耳のふちより外へ出て、耳が欠けて見える */
const byEar = (th, fy, from) => { const a = Math.abs(th) / RAD; return smooth(58, 82, a) * smooth(126, 106, a) * smooth(-0.4, -0.28, fy) * smooth(from, 0.22, fy); };
const EAR_ROOM = 0.0042; // 耳の下をくぐる髪の、いちばん厚い所(m)
/** 毛先の長短を、耳の前後でそろえる割合。耳のまわりは切りそろえてあるので、束の先を出し入れしない */
const trimNear = (th) => { const a = Math.abs(th) / RAD; return 1 - 0.75 * smooth(66, 80, a) * smooth(122, 108, a); };

/** 頭皮に沿った、束の丸みと段のある1枚の面 */
function mass(b, shape, detail, {
  thick, // (th, fy) => 厚み(m)
  flow, // comb() の返り値
  line = hairline, soft = 0.1, floor = -0.62, // かぶる範囲の下のふち、ふちの丸み、面を張る下の端
  clumps = 24, depth = 0.0032, // 1周の束の数と、束の間の谷の深さ
  layers = 0, step = 0.0026, // 毛先の段の数（1rad あたり）と、段の高さ
  jag = 0, // ふちで、束の先が下へ伸びる長さ（顔の座標）
  skew = 0, // 線から離れるほど、流れを横へ曲げる強さ
  wave = null, // [幅, 細かさ] 束をうねらせる
  thin = 0.74, // 耳へ向かって薄くしはじめる高さ。急に薄くすると、段が横の影に見える。段を隠すもの（ヘアバンドや、上にかぶさる束）があるときだけ低くする
  parting = 0, // 分け目の、影になった溝の深さ(m)。溝がないと、左右で毛の向きが変わる境目が、ぎざぎざの線に見える
  press = () => 0, // (th, fy) => 束の段と谷をおさえて平らにする割合。ヘアバンドの下など
  fray = () => 1, // (th) => ふちでの、毛先の長さと束のでこぼこのばらつき。毛がふちに沿って横へ流れる所には毛先が並ばないので、小さくする（大きいと、ふちが波打ち、ちぎれた線や、明るい髪色でのまだらな影になる）
  grain = 0, // 縮れた毛の、細かいでこぼこ(m)
  bare = false, // 縮れ毛など、束を彫らない面か
}) {
  const [count, rows] = detail.mass;
  const { cols, at, few } = lanes(count);
  const carve = bare ? 0 : detail.carve;
  const turns = Math.max(12, Math.round(clumps * 0.55)); // 分け目のまわりの1周に、毛筋の絵を何枚並べるか
  const first = b.idx.length;
  const foot = (th) => Math.asin(Math.max(floor, line(th) - (few ? 0.15 : 0.7) * jag - 0.034));
  const known = new Map();
  const base = b.count;
  const spots = []; // 点ごとの、毛の流れの中の場所 [方角, 線からの距離]
  /** 束の番号。幅と向きをばらつかせる。ばらつきが大きすぎると、番号が行ったり来たりして、毛が渦を巻く */
  const number = (a, d) => (a / TAU) * clumps + skew * d + (clumps / 40) * (0.32 * Math.sin(d * 2.9 + a * 2) + 0.26 * Math.sin(a * 5 + 1.3) + 0.13 * Math.sin(a * 9 + 0.4)) + (wave ? wave[0] * Math.sin(d * wave[1] + Math.sin(a * 3) * 0.4) : 0);
  const strand = (a, d) => [(number(a, Math.abs(d)) / clumps) * turns, d * 1.2]; // 毛筋の絵の場所。束と同じ向きに流す
  /** その向きの、面の下の端 [生え際に沿った高さ, まわりとならした高さ]（rad） */
  const feet = (th) => {
    if (!known.has(th)) known.set(th, [foot(th), [-36, -24, -12, 0, 12, 24, 36].reduce((sum, d) => sum + foot(wrapped(th + d * RAD)), 0) / 7]);
    return known.get(th);
  };
  b.grid(cols, rows, (s, v) => {
    const [th, u] = at(s);
    // 横の段も生え際に沿わせる。段が生え際を斜めに横切ると、階段のようにぎざぎざになる。上へ行くほど、耳の前後の急な上がり下がりをならす（段がよじれると、束の谷がしわに見える）
    const [from, calmer] = feet(th);
    const fy = Math.sin(few ? mix(from, Math.PI / 2, v ** 1.5) : mix(mix(calmer, from, (1 - v) ** 2), Math.PI / 2, v));
    const { p, n } = headPoint(shape, th, fy);
    let hill = 1; // 束の中央=1、束と束の谷=0
    let tip = 1; // 毛先での、束の丸み
    let lay = 0.5;
    let calm = 0;
    let lot = 0.5;
    let id2 = 0;
    let hair = [u * 9, v * 2.2];
    let groove = 0; // 分け目の溝
    if (carve && flow) {
      const [a, d] = flow(p);
      calm = smooth(0.1, 0.75, d) * carve * (1 - press(th, fy)); // つむじと分け目のきわでは、束が細すぎるので平らにする
      const q = number(a, d);
      hair = strand(a, d);
      spots.push([a, d]);
      if (parting) groove = bell(d, 0, 0.045);
      const cell = Math.floor(q);
      const id = ((cell % clumps) + clumps) % clumps;
      const edge = Math.abs(2 * (q - cell) - 1);
      hill = 1 - smooth(0.2, 1, edge); // 谷の底は丸くする。とがった谷が面の段を斜めに横切ると、つやが細かい波の模様になる
      tip = 1 - edge ** 2.2;
      lot = hash(id);
      id2 = id >> 1; // となり合う2束ずつ、長さをそろえてずらす
      if (layers) {
        const s = d * layers + hash(id, 5) * 0.9 - 0.34 * edge;
        const f = s - Math.floor(s);
        lay = f < 0.8 ? f / 0.8 : 1 - smooth(0.8, 1, f); // 毛先へ向かって浮き、次の段で下がる
      }
    }
    const loose = fray(th);
    const bottom = line(th) + (few ? -0.15 * jag : jag * trimNear(th) * calm * loose * (0.5 - tip * (mix(0.55, 1.15, lot) - 0.3 * (0.5 - hash(id2, 9)))));
    const m = smooth(bottom - 0.006, bottom + soft, fy);
    const relief = calm * mix(loose, 1, smooth(0, 0.8, m)); // 束の段と谷を彫る強さ
    let t = thick(th, fy);
    if (bare) {
      hill = 1;
      const curl = (i, j) => Math.sin(p[i] * 300 + 1.8 * Math.sin(p[j] * 260));
      hair = [0.42 * (curl(0, 1) + curl(1, 2) + curl(2, 0)), v * 2.2]; // 毛筋を、小さく巻かせる
    }
    else t = mix(t, Math.min(t, EAR_ROOM), byEar(th, fy, thin));
    t += relief * hill * ((lot - 0.5) * 0.26 * t + (layers ? step * (lay - 0.45) : 0)) - relief * depth * (1 - hill);
    t -= parting * groove;
    if (grain) t += grain * (Math.sin(p[0] * 520 + Math.sin(p[1] * 410) * 2) * Math.sin(p[1] * 470 + Math.sin(p[2] * 390) * 2) * Math.sin(p[2] * 500));
    const light = mix(1, mix(0.5, 1, hill ** 0.7) * (layers ? mix(0.72, 1.05, lay) : 1), calm) * mix(0.86, 1, m) * (1 - 0.6 * groove);
    // 毛先のふちは、毛筋ごとに長さを変えて肌へ溶けこませる（描くときに、濃さと毛筋の濃淡を比べて抜く）
    return [...add(p, n, mix(-0.004, Math.max(0.0012, t), m)), ...hair, light, smooth(bottom - 0.03 * loose, bottom + (soft * 0.8 + 0.03) * loose, fy)];
  });
  if (!carve || !flow) return;
  // 分け目と、その延長（方角が1周して戻る所）をまたぐ面では、線からいちばん遠い点の側に、残りの点をそろえる
  b.repin(first, (i, face) => {
    const spot = (at) => spots[at - base];
    const lead = face.reduce((x, y) => (spot(y)[1] > spot(x)[1] ? y : x));
    const [[a, d], [to]] = [spot(i), spot(lead)];
    if (i === lead || a * to > 0) return null;
    const gap = Math.abs(a) + Math.abs(to);
    if (gap < 0.6) return null; // 線の額側の端。方角は続いている
    return gap > TAU - 0.6 ? strand(a + Math.sign(to) * TAU, d) : strand(-a, -d);
  });
}

const LID = 0.6; // 刈った毛の粒の絵を、頭のまわりに巻く当て方から、頭頂から平らに広げる当て方へ切り替える高さ（つむじで粒が細く集まらないように）
const TILE = 0.07; // 粒の絵1枚ぶんの長さ(m)

/**
 * 短く刈った毛。頂点には色の代わりに [明るさ, 地肌の透け, 生え際への近さ] と、その場所に残す毛の割合を入れる（skin-light.js の STUBBLE が粒の絵と比べて抜き、色を決める）。
 * 生え際では、頭皮に描いたぼかし（face-texture.js の drawScalp）を先に始めて、その上に、地肌に近い色のまばらな毛から重ねる。濃い毛がいきなり並ぶと、散った粒の汚れに見える
 */
function crop(b, shape, detail, { high, glow = 1, whole = true }) { // whole: 頭のてっぺんまで刈ってあるか（false なら、横と後ろだけ）
  const { sheets, rows, lift } = detail.crop;
  const { cols, at } = lanes(detail.crop.cols);
  for (let i = 0; i < sheets; i++) {
    const k = 0.1 + (0.85 * i) / (sheets - 1); // 毛の根もとから先までの、どの高さの面か
    const sheet = (from, to, count, uv) => {
      const base = b.count;
      b.grid(cols, count, (u, v) => {
        const [th] = at(u);
        const lat = mix(Math.asin(from(th)), Math.asin(to), v);
        const fy = Math.sin(lat);
        const { p, n } = headPoint(shape, th, fy);
        const edge = trimmed(th);
        const fade = smooth(edge - 0.02, edge + taper(th), fy); // 生え際へ向かって、まばらで短くなる。えり足は、特になだらかに
        const side = mix(0.72, 1, smooth(0.05, 0.62, fy)); // 横と後ろは、上より短い
        return [...add(p, n, lift + high * k * side * mix(0.08, 1, fade)), ...uv(th, lat), [mix(0.62, 1.12, k) * glow, Math.min(0.88, 0.14 * (1 - k) + 0.6 * (1 - side) + 0.55 * (1 - fade)), 1 - fade], fade * mix(1, 0.37, k) * mix(0.9, 1, side)];
      });
      return base;
    };
    const ring = sheet((th) => trimmed(th) - 0.02, LID, rows, (th, lat) => [(th * 0.085) / TILE, (lat * 0.11) / TILE]); // 横の段を生え際に沿わせて、ぼかしを段々にしない
    if (!whole) continue;
    const lid = sheet(() => LID, 1, Math.max(3, Math.round(rows * 0.45)), (th, lat) => { const r = ((Math.PI / 2 - lat) * 0.095) / TILE; return [r * Math.sin(th), r * Math.cos(th)]; });
    for (let c = 0; c <= cols; c++) b.seams.push([ring + rows * (cols + 1) + c, lid + c]); // 上下のつなぎ目で、面の向きをそろえる
  }
}

// ---- 毛束 -----------------------------------------------------------------

/** なめらかな曲線（点を順に通る） */
function through(points, t) {
  const n = points.length - 1;
  const at = clamp(t, 0, 1) * n;
  const i = Math.min(n - 1, Math.floor(at));
  const f = at - i;
  const [p0, p1, p2, p3] = [points[Math.max(0, i - 1)], points[i], points[i + 1], points[Math.min(n, i + 2)]];
  return p1.map((_, k) => {
    const m1 = (p2[k] - p0[k]) / 2;
    const m2 = (p3[k] - p1[k]) / 2;
    return (2 * f ** 3 - 3 * f * f + 1) * p1[k] + (f ** 3 - 2 * f * f + f) * m1 + (-2 * f ** 3 + 3 * f * f) * p2[k] + (f ** 3 - f * f) * m2;
  });
}

/**
 * 幅の広いなめらかな毛束。断面は、外側がふくらみ、頭の側が平らな半月。根元はかたまりの中に埋まり、先へ細くなる。
 * @param path 通り道 [[向き(度), 高さ(顔の座標), 頭からの浮き(m)], ...]。頭の丸みに沿うので、額やほおへめり込まない。
 *             4つ目に true を入れた点は [x, y, z, true]（頭の中心から見た m）として読む（あごより下へ垂れる髪に使う）
 * @param o {width: 幅の半分, thick: 厚み, tip: 細くなりはじめる所(0〜1), light: 明るさ}
 */
function tuft(b, detail, shape, path, { width = 0.011, thick = 0.006, tip = 0.42, light = 1 } = {}) {
  const pts = path.map((q) => {
    if (q[3] === true) { const p = [q[0], q[1] + HEAD.cy, q[2]]; return [...p, ...unit([q[0], 0.0001, q[2]])]; }
    const { p, n } = headPoint(shape, q[0] * RAD, clamp(q[1], -0.98, 0.985));
    return [...add(p, n, q[2]), ...n];
  });
  const { rings, sides } = detail;
  const base = b.count;
  for (let r = 0; r <= rings; r++) {
    const t = r / rings;
    const at = through(pts, t);
    const p = at.slice(0, 3);
    const back = through(pts, Math.max(0, t - 0.04));
    const next = through(pts, Math.min(1, t + 0.04));
    const along = unit(add(next.slice(0, 3), back.slice(0, 3), -1));
    const side = unit(cross(along, unit(at.slice(3, 6))));
    const up = cross(side, along);
    const size = r === rings ? 0.03 : mix(0.72, 1, smooth(0, 0.3, t)) * (1 - smooth(tip, 1.04, t) ** 1.35);
    for (let s = 0; s < sides; s++) {
      const a = (s / sides) * TAU;
      const h = Math.sin(a);
      const q = add(add(p, side, Math.cos(a) * width * size), up, (h > 0 ? h * thick : h * thick * 0.4) * Math.sqrt(size) * mix(0.12, 1, smooth(0, 0.4, t))); // 根もとは薄くして、切り口が見えないように、かたまりの中から出す
      b.vertex(q[0], q[1], q[2], s / sides, t * 2, Math.min(1, light * mix(0.62, 1, smooth(0, 0.35, t)) * (h > -0.2 ? 0.86 + 0.14 * h : 0.6)));
    }
  }
  for (let r = 0; r < rings; r++) {
    for (let s = 0; s < sides; s++) {
      const a = base + r * sides + s;
      const c = base + r * sides + ((s + 1) % sides);
      b.idx.push(a, a + sides, c, c, a + sides, c + sides); // 表が外を向く並び（逆だと、影の計算で束がまるごと真っ黒になる）
    }
  }
}

/** なめらかな玉（結び目）。twist は、巻きつけた毛のすじの深さ(m) */
function knot(b, detail, center, radius, twist = 0.0022) {
  const cols = detail.knot;
  b.grid(cols, Math.max(4, Math.round(cols * 0.6)), (u, v) => {
    const a = u * TAU;
    const f = (v - 0.5) * Math.PI;
    const groove = Math.abs(Math.sin(a * 2.5 + f * 1.9)) ** 0.6;
    const r = 1 + (twist * (groove - 1)) / radius[0];
    return [center[0] + Math.sin(a) * Math.cos(f) * radius[0] * r, center[1] + Math.cos(a) * Math.cos(f) * radius[1] * r, center[2] - Math.sin(f) * radius[2] * r, u * 3, v, mix(0.55, 1, groove)];
  });
}

/** n 本を、等間隔から少しずらして並べる。fn(k: 0〜1 の位置, r: 0〜1 の乱数を返す関数, i: 番号) */
const spread = (n, next, fn) => { const m = Math.max(1, Math.round(n)); for (let i = 0; i < m; i++) fn(m === 1 ? 0.5 : clamp((i + (next() - 0.5) * 0.5) / (m - 1), 0, 1), next, i); };
/** 束の太さと細くなる所を、1本ずつ変える */
const vary = (r, width, thick, tip) => ({ width: width * mix(0.78, 1.28, r()), thick: thick * mix(0.85, 1.15, r()), tip: tip * mix(0.8, 1.2, r()), light: mix(0.86, 1, r()) });

// ---- 髪型 -----------------------------------------------------------------
// under は頭皮に描く下地の濃さ。crop は刈った毛 {from: 刈ってある範囲が始まる向き（度。0=頭全体）, high: 毛の長さ(m), glow: 明るさ（地肌が透けるぶん明るくする）}。

const CROWN = [0.1, -0.5]; // つむじ
const top = (fy, from = 0.35, to = 0.85) => smooth(from, to, fy);
const deg = (th) => Math.abs(th) / RAD;
const sway = (r, x) => (r() - 0.5) * 2 * x;

/** 真ん中で分けた髪の、額の生え際のばらつき。分け目の近くでは、毛が生え際に沿って横へ流れる */
const SMOOTH_FRONT = (th) => mix(0.2, 1, smooth(14, 40, deg(th)));
/** ロングの髪の厚み(m)。ヘアバンドも、この厚みの上に乗る */
const LONG_HAIR = (th, fy) => 0.0092 + 0.0066 * top(fy, 0, 0.8);

const STYLES = Object.freeze({
  bald: { under: 0, build() {} },

  buzz: { // 坊主。数ミリに刈りそろえ、地肌が透ける
    under: 0.82,
    crop: { from: 0, high: 0.0036, glow: 1.6 },
    build() {},
  },

  short: { // 額を出した短髪。上は前へ流して、毛先を軽く遊ばせる
    under: 0.7,
    build({ b, shape, detail, next }) {
      const thick = (th, fy) => mix(0.0052, 0.0165, top(fy, 0.3, 0.86)) + 0.003 * bell(deg(th), 0, 42) * bell(fy, 0.74, 0.16);
      mass(b, shape, detail, { thick, flow: comb(CROWN), clumps: 25, depth: 0.0034, layers: 2.6, step: 0.0042, jag: 0.07, soft: 0.09, skew: 0.35 });
      spread(detail.fringe * 0.85, next, (k, r) => {
        const a = mix(-40, 42, k) + sway(r, 4);
        const h = r();
        tuft(b, detail, shape, [[a * 0.8 - 5, 0.9, 0.0115], [a * 0.95 - 1, 0.755, 0.0165 + h * 0.003], [a * 1.05 + 4 + sway(r, 4), 0.62 + sway(r, 0.045), 0.0175 + h * 0.006]], vary(r, 0.0112, 0.0058, 0.4));
      });
    },
  },

  softmohawk: { // 横は短く、中央へ寄せて立てる
    under: 0.78,
    build({ b, shape, detail, next }) {
      const ridge = (th, fy) => bell(headPoint(shape, th, fy).p[0], 0, 0.034);
      const thick = (th, fy) => 0.0038 + (0.005 + 0.0235 * ridge(th, fy)) * smooth(0.3, 0.78, fy) * mix(0.62, 1, smooth(-0.7, 0.5, Math.cos(th)));
      mass(b, shape, detail, { thick, flow: comb(CROWN), clumps: 24, depth: 0.0032, layers: 2.2, step: 0.0044, jag: 0.05, soft: 0.07 });
      spread(detail.fringe * 0.8, next, (k, r) => { // 生え際から立ち上がり、中央の尾根へ集まる束
        const a = mix(-34, 34, k);
        const mid = 1 - Math.abs(k - 0.5) * 2;
        tuft(b, detail, shape, [[a, 0.64, 0.001], [a * 0.82, 0.745, 0.0145 + mid * 0.006], [a * 0.6 + sway(r, 3), 0.86, 0.025 + mid * 0.0105], [a * 0.42 + sway(r, 6), 0.95, 0.0285 + mid * 0.0145 + r() * 0.004]], vary(r, 0.0125, 0.0068, 0.5));
      });
    },
  },

  twoblock: { // 横と後ろを刈り上げ、長めの上を左から右へ流してかぶせる
    under: 0.72,
    crop: { from: 60, high: 0.003, glow: 1.5 },
    build({ b, shape, detail, next }) {
      const step = (th) => mix(0.4, 0.17, smooth(78, 150, deg(th)));
      const line = (th) => Math.max(Math.min(hairline(th), 0.55), step(th));
      const thick = (th, fy) => 0.0058 + 0.0162 * top(fy, 0.24, 0.88) + 0.003 * bell(deg(th), 20, 46) * bell(fy, 0.74, 0.18);
      mass(b, shape, detail, { thick, line, flow: comb([0.42, 0.72], [0.2, -0.42]), clumps: 30, depth: 0.0032, layers: 1.3, step: 0.0024, jag: 0.14, soft: 0.11, floor: 0, skew: 0.5, thin: 0.3, parting: 0.003 });
      spread(detail.fringe * 0.95, next, (k, r) => { // 前髪。分け目から反対側のこめかみへ、額を斜めに横切る
        const a = mix(25, -58, k);
        const h = r();
        tuft(b, detail, shape, [[a * 0.7 + 14, 0.88, 0.0135], [a + 1, 0.71, 0.0185 + h * 0.003], [a - 8 + sway(r, 3), mix(0.56, 0.45, k), 0.0165], [a - 15 + sway(r, 5), mix(0.44, 0.29, k) + sway(r, 0.045), 0.0085 + h * 0.004]], vary(r, 0.0118, 0.0058, 0.45));
      });
    },
  },

  center: { // 真ん中で分け、前髪を左右のこめかみへ流す
    under: 0.72,
    build({ b, shape, detail, next }) {
      const part = (th, fy) => { const { p } = headPoint(shape, th, fy); return 1 - 0.6 * bell(p[0], 0, 0.007) * smooth(-0.06, -0.015, p[2]); };
      const thick = (th, fy) => (0.0085 + 0.0118 * top(fy, 0.05, 0.75)) * part(th, fy);
      const line = (th) => hairline(th, SMOOTH_FRONT(th)) - 0.12 * bell(deg(th), 74, 20) - 0.05 * bell(deg(th), 104, 16);
      mass(b, shape, detail, { thick, line, flow: comb([0, 1.25], [0, -0.42]), clumps: 24, depth: 0.0036, layers: 1.6, step: 0.0036, jag: 0.1, soft: 0.085, fray: SMOOTH_FRONT });
      for (const d of [-1, 1]) {
        spread(detail.fringe * 0.6, next, (k, r) => {
          const h = r();
          tuft(b, detail, shape, [
            [d * mix(5, 22, k), mix(0.82, 0.92, k), 0.0105], [d * mix(19, 42, k), mix(0.72, 0.79, k), 0.0195], [d * (mix(39, 61, k) + sway(r, 3)), mix(0.43, 0.54, k), 0.0178], [d * (mix(54, 74, k) + sway(r, 4)), mix(0.04, 0.14, k) - h * 0.1, 0.0095 + 0.003 * h],
          ], vary(r, 0.0118, 0.006, 0.5));
        });
      }
    },
  },

  medium: { // 耳に少しかかる長さ。前髪は眉の上で横へ流し、えり足を残す
    under: 0.75,
    build({ b, shape, detail, next }) {
      const thick = (th, fy) => 0.0098 + 0.0105 * top(fy, 0, 0.8);
      const line = (th) => hairline(th) - 0.02 * bell(deg(th), 72, 22) - 0.13 * bell(deg(th), 104, 16) - 0.08 * smooth(130, 180, deg(th));
      mass(b, shape, detail, { thick, line, flow: comb(CROWN), clumps: 21, depth: 0.0038, layers: 1.9, step: 0.0048, jag: 0.17, soft: 0.095, floor: -0.72, skew: 0.3, thin: 0.32 });
      spread(detail.fringe, next, (k, r) => { // 前髪
        const a = mix(-56, 52, k);
        const h = r();
        const lean = -8 + sway(r, 6);
        tuft(b, detail, shape, [[a * 0.66 + 6, 0.91, 0.0135], [a * 0.9 + 3, 0.72, 0.0195], [a * 1.02 + lean * 0.4, 0.5, 0.0165], [a * 1.06 + lean, 0.31 + sway(r, 0.075) + 0.05 * Math.abs(k - 0.5), 0.0085 + h * 0.003]], vary(r, 0.0112, 0.0056, 0.46));
      });
      for (const d of [-1, 1]) {
        spread(detail.fringe * 0.7, next, (k, r) => { // 耳の上半分にかかる束
          const a = mix(60, 128, k);
          tuft(b, detail, shape, [[d * (a - 9), 0.68, 0.0095], [d * (a - 4), 0.46, 0.0138], [d * a, 0.22, 0.0168], [d * (a + 4 + sway(r, 3)), 0.04, 0.0182], [d * (a + 7 + sway(r, 4)), -0.1 - 0.1 * k + sway(r, 0.045), 0.0125]], vary(r, 0.0126, 0.0052, 0.68));
        });
      }
      spread(detail.fringe * 0.8, next, (k, r) => { const a = mix(128, 232, k); tuft(b, detail, shape, [[a, 0.3, 0.001], [a, 0, 0.0052], [a, -0.32, 0.0092], [a + (k - 0.5) * 14, -0.62 + sway(r, 0.06), 0.0112 + r() * 0.003]], vary(r, 0.0126, 0.0036, 0.55)); }); // えり足
    },
  },

  perm: { // ゆるいウェーブ。うねる大きな束で、上と前に量感を出す
    under: 0.78,
    build({ b, shape, detail, next }) {
      const thick = (th, fy) => mix(0.0085, 0.0265, top(fy, 0.12, 0.78)) + 0.004 * bell(deg(th), 66, 24) * bell(fy, 0.45, 0.2);
      const line = (th) => hairline(th) - 0.05 * bell(deg(th), 70, 16) - 0.09 * bell(deg(th), 0, 46); // 額は少し低くして、前髪の束のすきまから肌が点々と見えないようにする
      mass(b, shape, detail, { thick, line, flow: comb([0.12, -0.3]), clumps: 17, depth: 0.0062, layers: 2.1, step: 0.0062, jag: 0.08, soft: 0.11, wave: [0.62, 6.4], skew: 0.25 });
      spread(detail.fringe, next, (k, r) => { // 額にかかる、S字にうねった前髪
        const a = mix(-54, 52, k);
        const s = r() < 0.5 ? -1 : 1;
        const w = mix(4, 8, r());
        const end = 0.41 + sway(r, 0.07) + 0.05 * Math.abs(k - 0.5);
        tuft(b, detail, shape, [[a * 0.75, 0.92, 0.0165], [a * 0.86 + s * w, 0.78, 0.0275], [a * 0.95 - s * w, 0.65, 0.0265], [a + s * w * 0.9, 0.53, 0.0185], [a - s * w * 0.7, end, 0.0105]], vary(r, 0.0112, 0.0072, 0.58));
      });
    },
  },

  slick: { // 額を出して、前から後ろへなでつける。前は少し高く起こす
    under: 0.74,
    build({ b, shape, detail }) {
      const thick = (th, fy) => 0.0062 + 0.0115 * top(fy, 0.3, 0.85) + 0.0105 * bell(deg(th), 0, 40) * bell(fy, 0.8, 0.14);
      mass(b, shape, detail, { thick, flow: comb([0, 1.75]), clumps: 42, depth: 0.003, jag: 0.03, soft: 0.13 });
    },
  },

  bun: { // 上の髪を後ろへまとめて結ぶ。横は刈り上げ
    under: 0.72,
    crop: { from: 60, high: 0.003, glow: 1.5 },
    build({ b, shape, detail, next }) {
      const step = (th) => mix(0.34, 0.02, smooth(80, 165, deg(th)));
      const line = (th) => Math.max(hairline(th), step(th));
      mass(b, shape, detail, { thick: (th, fy) => 0.0085 + 0.003 * top(fy) + 0.012 * Math.exp(-(((Math.acos(clamp(fy, -1, 1)) * Math.cos(th) + 1.05) ** 2 + (Math.acos(clamp(fy, -1, 1)) * Math.sin(th)) ** 2) / 0.07)), line, flow: comb([0, -1.05]), clumps: 34, depth: 0.0028, soft: 0.09, floor: -0.2, thin: 0.3 });
      knot(b, detail, [0, HEAD.cy + 0.064, -0.122], [0.0335, 0.0315, 0.0275], 0.0034);
      spread(detail.fringe * 0.4, next, (k, r) => { // 結び目からこぼれる短い毛先
        const a = mix(-0.7, 0.7, k);
        tuft(b, detail, shape, [[Math.sin(a) * 0.016, 0.05, -0.128, true], [Math.sin(a) * 0.026, 0.033, -0.134 + r() * 0.004, true], [Math.sin(a) * 0.033, 0.014 - r() * 0.01, -0.123, true]], vary(r, 0.0085, 0.0052, 0.42));
      });
    },
  },

  long: { // 肩に届く長さ。前髪は耳の後ろへ流し、細いヘアバンドでとめる
    under: 0.76,
    band: true,
    build({ b, shape, detail, next }) {
      const thick = LONG_HAIR;
      const line = (th) => hairline(th, SMOOTH_FRONT(th)) - 0.05 * bell(deg(th), 102, 16);
      mass(b, shape, detail, { thick, line, flow: comb([0, 1.35], [0, -0.3]), clumps: 26, depth: 0.0036, layers: 0.8, step: 0.0028, jag: 0.03, soft: 0.11, thin: 0.36, fray: SMOOTH_FRONT, press: (th, fy) => bell(fy, bandAt(th), 0.055) });
      veil(b, shape, detail);
    },
  },

  afro: { // まるく大きなふくらみ。面は1枚で、縮れは細かなでこぼこで見せる
    under: 0.85,
    build({ b, shape, detail }) {
      const thick = (th, fy) => mix(0.012, 0.04, smooth(-0.42, 0.46, fy)) * mix(1, mix(0.5, 1, smooth(0.58, 0.95, fy)), bell(deg(th), 0, 70));
      mass(b, shape, detail, { thick, soft: 0.17, bare: true, grain: detail.carve ? 0.0024 : 0 });
    },
  },
});

const VEIL_LIFT = 0.0115; // 後ろ髪の幕が、頭の面から浮く高さ(m)
/** 耳の後ろから肩へ落ちる後ろ髪の幕。頭の丸みから首まわりへ、なめらかにすぼまる。表と裏の2枚を、すそと両わきでつなぐ */
function veil(b, shape, detail) {
  const [cols, rows] = detail.veil;
  const wide = 104; // 幕の始まる向き（度）。耳のすぐ後ろ
  const at = (k, t) => {
    const a = mix(wide, 360 - wide, k) * RAD;
    const q = k * 13 + 0.3 * Math.sin(t * 4 + k * 9);
    const cell = Math.floor(q);
    const hill = 1 - Math.abs(2 * (q - cell) - 1) ** 2.2;
    const { p, n } = headPoint(shape, a, bandAt(a) + 0.036); // 上の端は、頭の髪の中に埋めて、ヘアバンドの下で外へ出す
    const from = add(p, n, VEIL_LIFT);
    const deep = 0.0105 * smooth(0.07, 0, t);
    const to = [Math.sin(a) * 0.083, HEAD.cy - 0.124 - (0.012 + 0.03 * hash(cell, 3)) * hill, Math.cos(a) * 0.082 - 0.012];
    const s = smooth(0, 1, t ** 0.9);
    const out = [Math.sin(a), 0, Math.cos(a)];
    return { p: add([mix(from[0], to[0], s), mix(from[1], to[1], t), mix(from[2], to[2], s)], out, Math.sin(t * Math.PI) * 0.008 - 0.0032 * (1 - hill) - deep), out, hill };
  };
  const base = b.count;
  for (const inner of [0, 1]) {
    for (let r = 0; r <= rows; r++) {
      for (let c = 0; c <= cols; c++) {
        const o = at(c / cols, (r / rows) ** 1.5); // 上の端ほど、段を細かくする
        const q = add(o.p, o.out, inner ? -0.0105 * (1 - 0.7 * (r / rows)) : 0);
        b.vertex(q[0], q[1], q[2], (c / cols) * 5, (r / rows) * 2, inner ? 0.45 : mix(0.52, 1, o.hill ** 0.7) * mix(1, 0.88, r / rows));
      }
    }
  }
  const id = (inner, r, c) => base + inner * (cols + 1) * (rows + 1) + r * (cols + 1) + c;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      b.idx.push(id(0, r, c), id(0, r + 1, c), id(0, r, c + 1), id(0, r, c + 1), id(0, r + 1, c), id(0, r + 1, c + 1));
      b.idx.push(id(1, r, c), id(1, r, c + 1), id(1, r + 1, c), id(1, r, c + 1), id(1, r + 1, c + 1), id(1, r + 1, c));
    }
  }
  for (let c = 0; c < cols; c++) b.idx.push(id(0, rows, c), id(1, rows, c), id(0, rows, c + 1), id(0, rows, c + 1), id(1, rows, c), id(1, rows, c + 1));
  for (let r = 0; r < rows; r++) for (const c of [0, cols]) b.idx.push(id(0, r, c), id(1, r, c), id(0, r + 1, c), id(1, r, c), id(1, r + 1, c), id(0, r + 1, c));
}

/** 頭皮に描く下地 {under: 濃さ, cut(th): その向きの生え際が刈ってある度合い 0〜1} */
function hairUnder(id) {
  const { under, crop: cut } = STYLES[id] ?? STYLES.short;
  return { under, cut: !cut ? () => 0 : cut.from ? (th) => smooth(cut.from - 6, cut.from + 6, deg(th)) : () => 1 };
}
/** つや消しの度合い。縮れた髪は、ほとんど光らない */
const hairRough = (id) => (id === 'afro' ? 0.95 : 0.74);

/** 伸ばした髪の立体を作る。スキンヘッドと坊主なら null */
function hairGeometry(THREE, shape, id, detail) {
  const b = new MeshBuilder({ veiled: true, combed: true });
  (STYLES[id] ?? STYLES.short).build({ b, shape, detail, next: seeded(977) });
  return b.count ? b.build(THREE) : null;
}

/** 刈った毛の立体を作る。刈った所のない髪型なら null */
function cropGeometry(THREE, shape, id, detail) {
  const cut = STYLES[id]?.crop;
  if (!cut) return null;
  const b = new MeshBuilder({ veiled: true });
  crop(b, shape, detail, { high: cut.high, glow: cut.glow, whole: !cut.from });
  return b.build(THREE);
}

/** ヘアバンドの高さ（顔の座標）。額の生え際から後頭部へ、1枚の斜めの面で切った輪。だから、どこから見ても波打たない */
const bandAt = (th) => 0.375 + 0.345 * Math.cos(th);
/** 長髪用の細いヘアバンド。生え際のすぐ上を通り、耳の後ろへ下がる */
function bandGeometry(THREE, shape, id, detail) {
  if (!STYLES[id]?.band) return null;
  return new MeshBuilder().grid(detail.band, 5, (u, v) => {
    const th = angleOf(u);
    const fy = bandAt(th);
    const at = (y) => { const { p, n } = headPoint(shape, th, y); return add(p, n, mix(LONG_HAIR(th, y), VEIL_LIFT, smooth(82, 112, deg(th)))); }; // 髪の表面に沿わせる。耳の後ろからは、垂れる後ろ髪の上を通る
    const p = at(fy);
    const up = unit(add(at(fy + 0.02), p, -1));
    const out = unit(cross([Math.cos(th), 0, -Math.sin(th)], up));
    const a = (v - 0.5) * Math.PI;
    return add(add(p, out, 0.0052 * Math.sqrt(Math.max(0, Math.cos(a))) - 0.003), up, Math.sin(a) * 0.0044); // 平たいゴム。上下のふちは髪に沈め、輪が浮いて見えないようにする
  }).build(THREE);
}

/** 毛筋の濃淡。髪色に掛け合わせて使うので白が基準 */
function paintStrands(canvas) {
  const c = canvas.getContext('2d');
  const { width: w, height: h } = canvas;
  const next = seeded(41);
  c.fillStyle = '#ebe8e4';
  c.fillRect(0, 0, w, h);
  for (let i = 0; i < w * 1.6; i++) {
    const x = next() * w;
    const g = Math.round(165 + next() * 90);
    // 暗い筋ほど赤みを残す。灰色のまま暗くすると、金髪が緑っぽく濁って見える
    const cool = 0.92 + ((g - 165) / 90) * 0.08;
    c.strokeStyle = `rgba(${g},${Math.round(g * (0.5 + cool / 2))},${Math.round(g * cool)},.5)`;
    c.lineWidth = 0.6 + next() * 1.6;
    c.beginPath();
    c.moveTo(x, 0);
    c.lineTo(x, h);
    c.stroke();
    if (x < 3) { c.beginPath(); c.moveTo(x + w, 0); c.lineTo(x + w, h); c.stroke(); }
  }
}

/** 刈った毛の粒。値が大きい所ほど長い毛で、上の面まで残る。どの明るさも同じ割合で含むので、残したい割合をそのまま境目に使える */
function paintStubble(canvas) {
  const c = canvas.getContext('2d');
  const { width: w, height: h } = canvas;
  const next = seeded(63);
  let field = Float32Array.from({ length: w * h }, () => next());
  const blur = (dx, dy) => { // 隣とならして、1本の毛を2画素ほどの太さにする。端は反対側とつなぎ、並べても切れ目が出ない
    const out = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[y * w + x] = field[y * w + x] * 2 + field[((y + dy + h) % h) * w + ((x + dx + w) % w)] + field[((y - dy + h) % h) * w + ((x - dx + w) % w)];
    field = out;
  };
  blur(1, 0); blur(0, 1);
  const order = Uint32Array.from({ length: w * h }, (_, i) => i).sort((a, b) => field[a] - field[b]);
  const image = c.createImageData(w, h);
  order.forEach((at, rank) => { image.data.fill(Math.round((rank / (w * h - 1)) * 255), at * 4, at * 4 + 3); image.data[at * 4 + 3] = 255; });
  c.putImageData(image, 0, 0);
}
Object.assign($out, { trimmed, hairline, taper, hairRough });
},

'js/player/face-texture.js': ($out) => {
Object.assign($out, { blend, toCanvas, paintFace });
// 顔のテクスチャ。肌・目・眉・鼻・口・ひげ・髪の生え際を1枚のキャンバスに描く。
//
// 位置はすべて「顔の座標」で書く：横 x は顔の中心が0で左右の端が±1、縦 y は目の高さが0であご先が-1。
// 頭の形(head-3d.js)と同じ座標なので、輪郭や鼻を変えても絵と立体がずれない。
const { EYE_COLORS, HAIR_COLORS, SKINS } = $use('js/player/appearance-data.js');
const { MOUTH_Y, angleOf, edgeAt, squeeze, uOf } = $use('js/player/head-3d.js');
const { hairline, taper, trimmed } = $use('js/player/hair-3d.js');
const { clamp, mix, seeded, smooth, spline } = $use('js/player/mesh-kit.js');

const rgb = (hex) => { const n = parseInt(hex.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
/** 色を混ぜる。t=0 で a、1 で b */
function blend(a, b, t) {
  const p = rgb(a);
  const q = rgb(b);
  return `#${p.map((v, i) => Math.round(mix(v, q[i], t)).toString(16).padStart(2, '0')).join('')}`;
}
const alpha = (hex, a) => `rgba(${rgb(hex).join(',')},${a})`;
const lightness = (hex) => { const [r, g, b] = rgb(hex); return (r * 0.3 + g * 0.59 + b * 0.11) / 255; };

// 目。まぶたの線そのものを、目の形ごとに別々に決める（同じ線を伸び縮みさせると、どれも似て見える）。
// 点は [横, 縦] で、横は目頭が-1・目尻が1、縦は目の横幅の半分を1とした長さ。横と縦の縮尺はそろえてあるので、黒目は丸くなる。
//   up / low: 上と下のまぶたの線  w: 横幅の半分（顔の座標）  at: 顔の中心からの距離  iris: 黒目の半径と、中心の高さ
//   fold: 二重の幅 [目頭, 真ん中, 目尻]（null なら一重）  lash: まつげの線の太さ  wing: 目尻から先へ引く長さ  bag: 下まぶたのふくらみ  shade: まぶたのくぼみの影
const lid = (...points) => spline(points);
const EYE = Object.freeze({
  normal: { // 二重のアーモンド形
    w: 0.194, at: 0.378, iris: [0.43, 0.05], fold: [0.02, 0.15, 0.17], lash: 1, wing: 0.05, bag: 0.35, shade: 0.8,
    up: lid([-1, -0.12], [-0.74, 0.2], [-0.32, 0.42], [0.08, 0.47], [0.5, 0.38], [0.82, 0.18], [1, 0]),
    low: lid([-1, -0.12], [-0.62, -0.25], [-0.12, -0.34], [0.34, -0.34], [0.72, -0.22], [1, 0]),
  },
  sharp: { // 横に長く、目尻が上がる。上の線はゆるい坂で、いちばん高い所が外寄り
    w: 0.226, at: 0.388, iris: [0.36, 0.05], fold: [0, 0.07, 0.07], lash: 1.12, wing: 0.17, bag: 0, shade: 1,
    up: lid([-1, -0.2], [-0.8, -0.05], [-0.4, 0.14], [0.05, 0.28], [0.48, 0.35], [0.78, 0.31], [1, 0.18]),
    low: lid([-1, -0.2], [-0.66, -0.25], [-0.2, -0.25], [0.3, -0.18], [0.7, -0.03], [1, 0.18]),
  },
  round: { // 縦に大きく開き、黒目の全体が見える
    w: 0.178, at: 0.374, iris: [0.51, 0.05], fold: [0.12, 0.2, 0.16], lash: 1.2, wing: 0, bag: 0.6, shade: 0.6,
    up: lid([-1, -0.08], [-0.84, 0.22], [-0.45, 0.48], [0, 0.56], [0.45, 0.48], [0.84, 0.22], [1, -0.06]),
    low: lid([-1, -0.08], [-0.78, -0.32], [-0.35, -0.47], [0.1, -0.5], [0.55, -0.42], [0.86, -0.24], [1, -0.06]),
  },
  narrow: { // 糸のように細い弓なり。黒目は真ん中だけがのぞく
    w: 0.204, at: 0.382, iris: [0.36, 0.01], fold: null, lash: 0.95, wing: 0.06, bag: 0.9, shade: 0.35,
    up: lid([-1, -0.14], [-0.62, 0.06], [-0.15, 0.17], [0.3, 0.16], [0.72, 0.03], [1, -0.13]),
    low: lid([-1, -0.14], [-0.5, -0.165], [0, -0.165], [0.5, -0.165], [1, -0.13]),
  },
  droopy: { // 目頭が高く、目尻へ向かって下がる
    w: 0.2, at: 0.378, iris: [0.43, -0.01], fold: [0.1, 0.18, 0.2], lash: 1, wing: 0.05, bag: 0.8, shade: 0.7,
    up: lid([-1, 0.08], [-0.8, 0.35], [-0.42, 0.47], [0.04, 0.39], [0.48, 0.21], [0.82, -0.04], [1, -0.22]),
    low: lid([-1, 0.08], [-0.62, -0.18], [-0.12, -0.37], [0.36, -0.45], [0.76, -0.4], [1, -0.22]),
  },
  single: { // 一重。横に長く、いちばん高い所は内寄り。そこから目尻へ、力を抜いてまっすぐ下り、先は目頭と同じ高さで横へ流れる
    w: 0.21, at: 0.39, iris: [0.37, 0.04], fold: null, lash: 1, wing: 0.14, bag: 0.5, shade: 0.2,
    up: lid([-1, -0.1], [-0.82, 0.07], [-0.52, 0.24], [-0.18, 0.31], [0.22, 0.25], [0.64, 0.085], [1, -0.1]),
    low: lid([-1, -0.1], [-0.68, -0.21], [-0.22, -0.29], [0.24, -0.3], [0.66, -0.215], [1, -0.1]),
  },
});
/** 顔の座標の横1と縦1は、実際の長さが違う（縦のほうが長い）。目を描くときに、縦へ掛けてそろえる */
const EVEN = 0.63;
// 眉：y=目からの高さ, t=太さ, tilt=外側の上がり, arch=山の高さ, inner/outer=内端と外端
const BROW = Object.freeze({
  natural: { y: 0.176, t: 0.044, tilt: 0.024, arch: 0.022, inner: 0.15, outer: 0.6 },
  thick: { y: 0.174, t: 0.064, tilt: 0.022, arch: 0.02, inner: 0.13, outer: 0.615 },
  thin: { y: 0.182, t: 0.026, tilt: 0.024, arch: 0.03, inner: 0.165, outer: 0.59 },
  arched: { y: 0.182, t: 0.041, tilt: 0.008, arch: 0.058, inner: 0.155, outer: 0.6 },
  straight: { y: 0.174, t: 0.046, tilt: 0.004, arch: 0.004, inner: 0.145, outer: 0.6 },
  angry: { y: 0.16, t: 0.05, tilt: 0.078, arch: 0.018, inner: 0.125, outer: 0.6 },
});
// 口：w=横幅の半分, up/low=上下の唇の厚み, curl=口角の上がり
const MOUTH = Object.freeze({
  normal: { w: 0.248, up: 0.031, low: 0.045, curl: 0.014 },
  wide: { w: 0.282, up: 0.031, low: 0.044, curl: 0.014 },
  thin: { w: 0.222, up: 0.017, low: 0.024, curl: -0.002 },
  full: { w: 0.226, up: 0.042, low: 0.06, curl: 0.01 },
  smile: { w: 0.248, up: 0.027, low: 0.041, curl: 0.034 },
});

/** 顔の座標からキャンバスの位置へ */
function toCanvas(size, x, y) {
  const fy = clamp(y, -0.999, 0.999);
  const th = Math.asin(clamp(x / Math.sqrt(1 - fy * fy), -1, 1));
  return [uOf(th) * size, (1 - (Math.asin(fy) / Math.PI + 0.5)) * size];
}

class Face {
  constructor(ctx, size) {
    this.c = ctx;
    this.s = size;
    this.unit = size / Math.PI; // 顔の座標1あたりのおおよその画素数
  }

  at(x, y) { return toCanvas(this.s, x, y); }

  path(points, close = true) {
    const c = this.c;
    c.beginPath();
    points.forEach(([x, y], i) => { const p = this.at(x, y); if (i) c.lineTo(...p); else c.moveTo(...p); });
    if (close) c.closePath();
  }

  fill(points, color) { this.path(points); this.c.fillStyle = color; this.c.fill(); }

  line(points, width, color) {
    this.path(points, false);
    this.c.lineWidth = Math.max(0.6, width * this.unit);
    this.c.strokeStyle = color;
    this.c.lineCap = 'round';
    this.c.lineJoin = 'round';
    this.c.stroke();
  }

  /** ぼかした丸い色 */
  glow(x, y, rx, ry, color, a) {
    const c = this.c;
    const [px, py] = this.at(x, y);
    c.save();
    c.translate(px, py);
    c.scale(rx * this.unit, ry * this.unit);
    const g = c.createRadialGradient(0, 0, 0, 0, 0, 1);
    g.addColorStop(0, alpha(color, a));
    g.addColorStop(0.55, alpha(color, a * 0.55));
    g.addColorStop(1, alpha(color, 0));
    c.fillStyle = g;
    c.fillRect(-1, -1, 2, 2);
    c.restore();
  }
}

const steps = (n, f) => Array.from({ length: n + 1 }, (_, i) => f(i / n));
const both = (f) => { f(-1); f(1); };

/**
 * 肌。なめらかな下地に、血の色の偏りだけを大きくぼかして置く（毛穴やしわは描かない。光と形にまかせる）。
 * 人の顔は、ひたいは黄みが、ほお・鼻・耳は赤みが、あごまわりは青みが強い
 */
function drawSkin(f, skin, tone) {
  const { c, s } = f;
  c.fillStyle = skin;
  c.fillRect(0, 0, s, s);
  f.glow(0, 0.42, 0.62, 0.3, tone.light, 0.22);
  both((d) => {
    f.glow(d * 0.5, -0.2, 0.32, 0.22, tone.warm, 0.34);
    f.glow(d * 0.62, -0.1, 0.18, 0.1, tone.light, 0.2); // ほお骨の上
    f.glow(d * 0.76, -0.45, 0.24, 0.3, tone.dark, 0.2); // ほお骨の下
    f.glow(d * 0.9, 0.24, 0.2, 0.3, tone.dark, 0.13);
  });
  f.glow(0, -0.76, 0.44, 0.22, tone.cool, 0.2);
}

/** 鼻。すじの両わきの柔らかな影と、先の小さな光。輪郭線は引かない */
function drawNose(f, tone, nose) {
  const w = nose === 'wide' ? 1.3 : nose === 'high' ? 0.93 : nose === 'small' ? 0.88 : 1;
  const y = -0.24;
  f.glow(0, y + 0.02, 0.17 * w, 0.11, tone.warm, 0.2);
  both((d) => {
    f.glow(d * 0.13 * w, 0.045, 0.055, 0.12, tone.dark, 0.3); // 目頭から鼻すじへ
    f.glow(d * 0.105 * w, -0.1, 0.045, 0.12, tone.dark, 0.13);
    f.glow(d * 0.19 * w, y - 0.012, 0.03, 0.05, tone.dark, 0.26); // 小鼻のわき
    f.fill(steps(18, (t) => [d * 0.066 * w + Math.cos(t * 6.283) * 0.034 * w, y - 0.064 + Math.sin(t * 6.283) * 0.0125]), alpha(tone.line, 0.54));
    f.glow(d * 0.066 * w, y - 0.062, 0.05, 0.026, tone.line, 0.22);
  });
  f.glow(0, y - 0.09, 0.1 * w, 0.03, tone.dark, 0.12);
  f.glow(0, 0.02, 0.026, 0.17, tone.light, 0.42);
  f.glow(-0.012, y + 0.05, 0.042, 0.036, tone.shine, 0.5);
}

/** 目。白目の上側にまぶたの影を落とし、虹彩に放射状の濃淡と縁取り、同じ光源からの大きな光彩を入れる */
function drawEyes(f, shape, iris, skin, tone, next) {
  const e = EYE[shape];
  const lash = tone.lash;
  both((d) => {
    /** 目の中の位置（横 -1〜1、縦は横幅の半分が1）から、顔の座標へ */
    const at = (x, y) => [d * (e.at + x * e.w), y * e.w * EVEN];
    const along = (line, from, to, n, lift = () => 0) => steps(n, (t) => { const x = mix(from, to, t); return at(x, line(x) + lift(x)); });
    // まぶたのくぼみの、やわらかな影
    f.glow(...at(0.04, 0.68), 0.25, 0.09, tone.dark, 0.3 * e.shade);
    f.glow(d * 0.205, 0.05, 0.075, 0.09, tone.dark, 0.32 * mix(0.55, 1, e.shade));
    f.glow(...at(0.1, e.low(0) - 0.4), 0.19, 0.04, tone.dark, 0.16);
    if (e.bag) { // 下まぶたのふくらみ：上に光、その下に浅い影
      f.glow(...at(0, e.low(0) - 0.17), 0.17, 0.022, tone.light, 0.42 * e.bag);
      f.glow(...at(0, e.low(0) - 0.36), 0.18, 0.02, tone.dark, 0.26 * e.bag);
    }
    const up = along(e.up, -1, 1, 36);
    const low = along(e.low, -1, 1, 36);
    const { c } = f;
    c.save();
    f.path([...up, ...low.slice().reverse()]);
    c.clip();
    f.fill([at(-1.5, 1.5), at(1.5, 1.5), at(1.5, -1.5), at(-1.5, -1.5)], '#f1ece6');
    both((q) => f.glow(...at(q, 0), e.w * 0.62, 0.11, '#a98d86', 0.5)); // 丸い眼球の、両わきの陰
    f.glow(...at(-0.97, e.up(-1)), 0.04, 0.032, '#c4766c', 0.8);
    const [size, high] = e.iris;
    const ring = (r, dx = 0, dy = 0) => steps(40, (t) => at(-0.03 + dx + Math.cos(t * 6.2832) * r, high + dy + Math.sin(t * 6.2832) * r));
    const [ix, iy] = at(-0.03, high);
    const [rx, ry] = [size * e.w, size * e.w * EVEN];
    f.glow(ix, iy, rx * 1.7, ry * 1.25, '#4a3a36', 0.42);
    f.fill(ring(size), blend(iris, '#050303', 0.84));
    f.fill(ring(size * 0.86), blend(iris, '#0a0504', 0.3)); // 選んだ色より少し深めに塗る
    c.save();
    f.path(ring(size * 0.86));
    c.clip();
    for (let i = 0; i < 46; i++) { // 虹彩のすじ
      const a = (i / 46) * 6.2832 + next() * 0.1;
      const spoke = (r) => at(-0.03 + Math.cos(a) * size * r, high + Math.sin(a) * size * r);
      f.line([spoke(0.42 + next() * 0.1), spoke(0.66 + next() * 0.2)], 0.0036, alpha(blend(iris, i % 2 ? '#ffffff' : '#000000', i % 2 ? 0.16 : 0.45), 0.5));
    }
    f.glow(ix, iy - ry * 0.52, rx * 1.5, ry * 0.5, blend(iris, '#c9793a', 0.26), 0.62); // 下側に透ける光
    f.glow(ix, iy + ry * 0.62, rx * 1.9, ry * 0.62, '#050303', 0.58);
    c.restore();
    f.fill(ring(size * 0.46), '#030202');
    // まぶたが落とす影
    f.line(along(e.up, -1, 1, 36, () => -0.05), 0.02, 'rgba(38,20,16,.4)');
    f.line(along(e.up, -1, 1, 36, () => -0.1), 0.034, 'rgba(38,20,16,.16)');
    // 光彩。照明の四角い光を映した大きな光と、反対側の小さな照り返し。細い目では、見えている高さに合わせて小さくし、下げる
    const seen = clamp((e.up(-0.15) - e.low(-0.15)) / (size * 1.5), 0.5, 1);
    const top = Math.min(size * 0.36, e.up(-0.15) - high - size * 0.28 * seen);
    f.fill(steps(24, (t) => { const a = t * 6.2832; const k = 1 / Math.max(Math.abs(Math.cos(a)), Math.abs(Math.sin(a))) ** 0.55; return [ix - rx * 0.32 + Math.cos(a) * rx * 0.17 * seen * k, iy + top * e.w * EVEN + Math.sin(a) * ry * 0.2 * seen * k]; }), 'rgba(255,255,255,.97)');
    f.fill(ring(size * 0.08, size * 0.36, -size * 0.36), 'rgba(255,255,255,.4)');
    c.restore();
    // 下まぶた：ぬれたふちの光と、細いまつげの影
    f.line(along(e.low, -0.8, 0.88, 30, () => 0.025), 0.005, alpha(blend(skin, '#ffffff', 0.4), 0.45));
    f.line(along(e.low, -0.7, 0.98, 30, () => -0.025), 0.0058, alpha(tone.line, 0.5));
    // 上まぶた：目頭は細く、目尻へ向かって太くなる一筆。目尻の先は、上まぶたの流れのまま細く抜く
    const thick = (x) => e.lash * (0.034 + 0.072 * smooth(-1, 0.3, x) * (1 - 0.45 * smooth(0.75, 1, x)));
    const end = (e.up(1) - e.up(0.9)) / 0.1;
    const tail = e.wing ? [at(1 + e.wing, e.up(1) + mix(end, 0.35, 0.75) * e.wing)] : [];
    f.fill([...along(e.up, -1, 1, 36, thick), ...tail, ...up.slice().reverse()], lash);
    f.line(up, 0.006, lash);
    if (e.fold) {
      const [inner, middle, outer] = e.fold;
      const fold = along(e.up, -0.94, 1.02, 30, (x) => thick(x) + (x < 0 ? mix(inner, middle, smooth(-1, 0, x)) : mix(middle, outer, smooth(0, 1, x))));
      f.line(fold, 0.018, alpha(tone.dark, 0.2));
      f.line(fold, 0.0066, alpha(tone.line, 0.6));
    } else { // 一重：線を引かず、まぶたの厚みを淡い光で見せる
      f.glow(...at(0.05, e.up(0) + 0.36), 0.22, 0.04, tone.light, 0.42);
      f.glow(...at(-1.02, e.up(-1) + 0.12), 0.04, 0.03, tone.dark, 0.3); // 目頭にかぶさる皮膚
    }
  });
}

function drawBrows(f, shape, hair, next) {
  const b = BROW[shape];
  both((d) => {
    const mid = (t) => [mix(b.inner, b.outer, t), b.y + b.tilt * (t - 0.35) * 1.3 + b.arch * Math.sin(Math.min(1, t * 0.82 + 0.06) * Math.PI) ** 1.4 - 0.04 * smooth(0.64, 1, t)];
    const half = (t) => b.t * 0.5 * (0.56 + 0.56 * Math.sin(Math.min(1, t * 1.6) * 1.57)) * (1 - 0.88 * smooth(0.46, 1, t));
    const up = steps(24, (t) => { const [x, y] = mid(t); return [d * x, y + half(t) * 0.72]; }); // 上の縁は、下地を低くして毛先だけを出す
    const low = steps(24, (t) => { const [x, y] = mid(t); return [d * x, y - half(t)]; });
    // 下地は淡く、毛の1本1本で濃さを作る。眉頭は肌へ溶けこませ、山から眉尻を少し濃くする
    const { c } = f;
    const from = f.at(d * b.inner, b.y)[0];
    const to = f.at(d * b.outer, b.y)[0];
    const fade = c.createLinearGradient(from, 0, to, 0);
    fade.addColorStop(0, alpha(hair, 0)); fade.addColorStop(0.18, alpha(hair, 0.26)); fade.addColorStop(0.55, alpha(hair, 0.46)); fade.addColorStop(1, alpha(hair, 0.4));
    f.fill([...up, ...low.reverse()], fade);
    const n = Math.round(clamp(f.s / 1024, 0.2, 1) * 120);
    for (let i = 0; i < n; i++) {
      const t = i / n;
      const [x, y] = mid(t);
      const h = half(t);
      const y0 = y - h * (0.75 + next() * 0.45);
      const lean = mix(0.01, 0.05, smooth(0, 0.5, t));
      f.line([[d * x, y0], [d * (x + lean * 0.55), y0 + h * 0.95], [d * (x + lean), y0 + h * (1.9 - t * 0.95)]], 0.0036, alpha(hair, mix(0.2, 0.5, smooth(0, 0.35, t))));
    }
  });
}

function drawMouth(f, shape, skin, tone) {
  const m = MOUTH[shape];
  const lip = blend(blend(skin, '#b8433f', 0.36), tone.dark, 0.1);
  const line = (t) => { const k = t * 2 - 1; return [k * m.w, MOUTH_Y + m.curl * k * k - 0.0032 * Math.cos(k * 8) * (1 - Math.abs(k))]; };
  const mid = steps(30, line);
  const top = steps(30, (t) => { const k = Math.abs(t * 2 - 1); const p = line(t); return [p[0], p[1] + m.up * (1 - k ** 1.7) * (1 - 0.22 * Math.exp(-((k / 0.13) ** 2)))]; });
  const low = steps(30, (t) => { const k = Math.abs(t * 2 - 1); const p = line(t); return [p[0] * 0.95, p[1] - m.low * (1 - k ** 2.3)]; });
  f.glow(0, MOUTH_Y - m.low - 0.04, 0.17, 0.04, tone.dark, 0.26);
  f.glow(0, MOUTH_Y, m.w * 1.25, 0.09, tone.warm, 0.26);
  f.fill([...top, ...mid.slice().reverse()], alpha(blend(lip, tone.dark, 0.3), 0.92));
  f.fill([...low, ...mid.slice().reverse()], alpha(lip, 0.88));
  f.glow(-0.02, MOUTH_Y - m.low * 0.52, m.w * 0.42, m.low * 0.34, '#ffffff', 0.3);
  f.line(mid.slice(1, 30), 0.0092, alpha(tone.line, 0.86));
  f.line(mid.slice(8, 23), 0.0125, alpha(tone.line, 0.4));
  both((d) => {
    f.glow(d * (m.w + 0.01), MOUTH_Y + m.curl, 0.03, 0.026, tone.dark, 0.42);
    f.glow(d * 0.25, -0.34, 0.05, 0.12, tone.dark, shape === 'smile' ? 0.26 : 0.12); // ほおと口もとの境。線は引かない
    f.glow(d * 0.032, -0.395, 0.018, 0.04, tone.dark, 0.09);
  });
}

/** 濃さの分布 density(x, y, th) を、小さく描いてから引き伸ばしてなめらかに塗る */
function wash(f, color, density) {
  const n = Math.max(48, Math.round(f.s / 5));
  const small = document.createElement('canvas');
  small.width = small.height = n;
  const sc = small.getContext('2d');
  const img = sc.createImageData(n, n);
  const [r, g, b] = rgb(color);
  for (let j = 0; j < n; j++) {
    const y = Math.sin((0.5 - (j + 0.5) / n) * Math.PI);
    const flat = Math.sqrt(1 - y * y);
    for (let i = 0; i < n; i++) {
      const th = angleOf((i + 0.5) / n);
      const k = (j * n + i) * 4;
      img.data[k] = r; img.data[k + 1] = g; img.data[k + 2] = b;
      img.data[k + 3] = Math.round(255 * clamp(density(Math.sin(th) * flat, y, th), 0, 1));
    }
  }
  sc.putImageData(img, 0, 0);
  f.c.imageSmoothingEnabled = true;
  f.c.imageSmoothingQuality = 'high';
  f.c.drawImage(small, 0, 0, f.s, f.s);
}

/** ひげの濃さ 0〜1。顔の座標で決める */
function beardDensity(kind, x, y) {
  const s = Math.abs(x);
  // 口ひげ：鼻の下の溝でわずかに分かれ、外へ行くほど細く下がる
  const roof = -0.312 - 0.2 * Math.max(0, s - 0.06);
  const lipTop = smooth(-0.455, -0.425, y + 0.06 * s) * (1 - smooth(roof - 0.03, roof + 0.012, y));
  const mustache = lipTop * (1 - smooth(0.19, 0.31, s)) * (0.62 + 0.38 * smooth(0, 0.045, s));
  const sideDrop = smooth(0.185, 0.255, s) * (1 - smooth(0.285, 0.365, s)) * (1 - smooth(-0.41, -0.35, y)) * smooth(-0.88, -0.7, y);
  const underLip = (1 - smooth(0.04, 0.075, s)) * smooth(-0.72, -0.66, y) * (1 - smooth(-0.585, -0.56, y));
  const chin = (1 - smooth(0.17, 0.33, s)) * (1 - smooth(-0.72, -0.6, y + 0.12 * s));
  const jawLine = -0.46 + 0.5 * smooth(0.45, 0.98, s);
  const jaw = 1 - smooth(jawLine - 0.1, jawLine, y);
  const cheek = Math.max(jaw * (1 - (1 - smooth(0.24, 0.3, s)) * smooth(-0.62, -0.56, y)), mustache, sideDrop, underLip);
  if (kind === 'stubble') return Math.min(1, cheek) * 0.5;
  if (kind === 'mustache') return mustache;
  if (kind === 'chin') return Math.max(chin, underLip);
  if (kind === 'goatee') return Math.max(mustache, chin, underLip);
  if (kind === 'circle') return Math.max(mustache, chin, underLip, sideDrop);
  if (kind === 'full') return Math.min(1, cheek);
  return 0;
}

function drawBeard(f, kind, hair, skin, next) {
  if (kind === 'none') return;
  const { c, s } = f;
  const q = s / 1024;
  const full = kind !== 'stubble';
  const grow = (x, y, th) => { // エラの角から後ろは、あごの線より下（首の側）へ回りこませない。あごの裏も、のどに着く手前で薄くなって終わる
    const edge = edgeAt(Math.cos(th));
    return beardDensity(kind, x, y) * mix(smooth(0.6, 0.22, (edge - y) / (1 + edge)), smooth(edge - 0.16, edge - 0.02, y), smooth(0.95, 1.3, Math.abs(th)));
  };
  wash(f, blend(hair, skin, full ? 0.12 : 0.3), (x, y, th) => grow(x, y, th) * (1 - smooth(1.36, 1.62, Math.abs(th))) * (full ? 0.8 : 0.42));
  const n = Math.round((full ? 5200 : 3400) * Math.min(1, q * q * 1.2));
  c.lineCap = 'round';
  for (let i = 0; i < n; i++) {
    const x = (next() * 2 - 1) * 0.99;
    const y = mix(-0.96, 0.1, next());
    if (Math.abs(x) > Math.sqrt(1 - y * y) * 0.96) continue;
    const [px, py] = f.at(x, y);
    if (next() > grow(x, y, angleOf(px / s)) * (full ? 1.2 : 1)) continue;
    const len = (full ? 9 : 2.8) * q * (0.6 + next() * 0.8);
    const across = squeeze(px / s); // 絵の横は、横顔ほど引き伸ばされて頭に貼られる。そのぶん細く、立てて描く
    c.strokeStyle = alpha(next() < 0.25 ? blend(hair, skin, 0.3) : hair, full ? 0.75 : 0.6);
    c.lineWidth = Math.max(0.6, (full ? 1.5 : 1.7) * q * across);
    c.beginPath();
    c.moveTo(px, py);
    c.lineTo(px + (x * 0.4 + (next() - 0.5) * 0.6) * len * across, py + len);
    c.stroke();
  }
}

/**
 * 髪の下地。伸ばした髪の生え際は、産毛のまばらな帯から本数を増やして、かたまりの髪へつなぐ。
 * ふちの1本1本は、額では上へ、こめかみでは後ろへ流れる
 */
function drawScalp(f, look, hair, skin, next) {
  if (look.under <= 0) return;
  const { c, s } = f;
  const q = s / 1024;
  const cut = look.cut;
  if (cut(0) < 1) wash(f, blend(hair, skin, 0.12), (x, y, th) => { const line = hairline(th); return (0.16 * smooth(line - 0.085, line, y) + 0.84 * smooth(line - 0.012, line + 0.1, y)) * look.under * (1 - cut(th)); });
  // 刈ってある所は、毛を1本ずつ描かず、なめらかなぼかしだけにする。ここに描いた毛は、立体の毛（hair-3d.js の crop）の外へはみ出して、散った汚れに見える
  if (cut(Math.PI) > 0) wash(f, blend(hair, skin, 0.3), (x, y, th) => { const line = trimmed(th); return smooth(line - 0.06, line + 0.75 * taper(th), y) * look.under * cut(th); });
  const n = Math.round(9000 * Math.min(1, q * q * 1.2));
  for (let i = 0; i < n; i++) {
    const px = next() * s;
    const y = mix(-0.6, 1, next());
    const th = angleOf(px / s);
    const line = hairline(th);
    const near = smooth(line + 0.02, line + 0.11, y) * (1 - cut(th)) * smooth(1.35, 1.15, Math.abs(th)); // 生え際の外へ、点が散らばらないようにする。もみあげから後ろは、絵が横へ引き伸ばされて点が粒に見えるので、ぼかしだけにする
    if (near < 0.12 || next() > near) continue;
    const py = (0.5 - Math.asin(y) / Math.PI) * s;
    c.fillStyle = alpha(hair, 0.5);
    c.fillRect(px, py, 1.7 * q + 0.5, 3.2 * q + 0.5);
  }
  if (s < 512) return;
  const m = Math.round(2600 * q);
  c.lineCap = 'round';
  for (let i = 0; i < m; i++) { // ふちの細い毛
    const th = (next() * 2 - 1) * 2.1;
    const deep = next() ** 1.6;
    const y = hairline(th) - 0.055 + deep * 0.13;
    if (Math.abs(y) > 0.97 || cut(th) > 0.5 || next() > smooth(1.4, 1.15, Math.abs(th))) continue;
    const px = uOf(th) * s;
    const py = (0.5 - Math.asin(y) / Math.PI) * s;
    const back = clamp((Math.abs(th) - 0.55) / 0.5, 0, 1); // こめかみは後ろ下へ
    const down = smooth(1.12, 1.3, Math.abs(th)) * (1 - 0.35 * smooth(1.7, 2.1, Math.abs(th))); // もみあげとえり足は下へ流す
    const len = (9 + next() * 13) * q * (1 - 0.35 * down);
    const across = squeeze(px / s); // 横顔と後ろでは、絵が横へ引き伸ばされて頭に貼られる。そのぶん細く描かないと、毛が黒い粒に見える
    const dx = Math.sign(th) * mix(mix(0.35, 0.95, back), 0.12, down) * len * (0.7 + next() * 0.6) * across;
    const dy = mix(mix(-1, 0.28, back), 0.95, down) * len;
    c.strokeStyle = alpha(hair, (0.16 + 0.5 * smooth(0, 0.6, deep)) * Math.min(1, look.under * 1.35));
    c.lineWidth = Math.max(0.35, (0.8 + next() * 0.7) * q * across);
    c.beginPath();
    c.moveTo(px, py);
    c.quadraticCurveTo(px + dx * 0.4, py + dy * 0.6, px + dx, py + dy);
    c.stroke();
  }
}

/**
 * 顔を描く。
 * @param canvas 正方形のキャンバス
 * @param look 髪型ごとの下地 {under: 濃さ(0〜1), cut(th): その向きの生え際が刈ってある度合い(0〜1)}（hair-3d.js の hairUnder）
 */
function paintFace(canvas, appearance, look) {
  const ctx = canvas.getContext('2d');
  const f = new Face(ctx, canvas.width);
  const next = seeded(20260801);
  const skin = SKINS[appearance.skin];
  const deep = lightness(skin) < 0.42;
  const dark = blend(skin, deep ? '#120604' : '#7a2c1c', deep ? 0.6 : 0.52);
  const tone = {
    dark, // 影
    line: blend(dark, '#240a08', 0.62), // 鼻の穴・口の合わせ目・二重の線
    light: blend(skin, '#fff2e2', deep ? 0.22 : 0.5),
    shine: blend(skin, '#ffffff', deep ? 0.4 : 0.78),
    warm: blend(skin, deep ? '#8a2a1e' : '#e0584a', deep ? 0.5 : 0.5), // 血の色
    cool: blend(skin, '#6d7f8c', 0.4), // あごの青み
    lash: blend(dark, '#0a0505', 0.9),
  };
  const hair = HAIR_COLORS[appearance.hairColor].id;
  const faceHair = lightness(hair) > 0.45 ? blend(hair, '#6b4a28', 0.45) : blend(hair, '#0d0908', 0.15);
  drawSkin(f, skin, tone);
  drawScalp(f, look, hair, skin, next);
  drawMouth(f, appearance.mouth, skin, tone);
  drawBeard(f, appearance.beard, faceHair, skin, next);
  drawNose(f, tone, appearance.nose);
  drawBrows(f, appearance.brows, faceHair, next);
  drawEyes(f, appearance.eyes, EYE_COLORS[appearance.eyeColor].id, skin, tone, next);
}
Object.assign($out, { EYE });
},

'js/player/shared-3d.js': ($out) => {
Object.assign($out, { borrow, borrowSteps });
// 同じ形・同じ絵を、何人もの選手で使い回すための置き場。
// 使う人がいなくなったら GPU の分は手放し、作った形そのものは少しのあいだ残して、次の試合で作り直さずに済ませる。

const KEEP = 90; // 使われていない部品を残しておく数の上限
const KEEP_PIXELS = 6 * 1024 * 1024; // 使われていない絵を残しておく大きさの合計の上限（画素。1024×1024 で6枚ぶん）。選手作成で顔を何十回も変えると、数の上限だけでは何百MBにもなる
const pixels = (v) => (v?.image?.width ?? 0) * (v?.image?.height ?? 0);
const store = new Map();

/** 残しすぎたぶんを、空いたのが古いものから捨てる */
function trim() {
  let spare = 0;
  for (const x of store.values()) if (x.users === 0) spare += pixels(x.value);
  for (const [k, x] of store) {
    if (store.size <= KEEP && spare <= KEEP_PIXELS) return;
    if (x.users > 0 || (store.size <= KEEP && !pixels(x.value))) continue;
    store.delete(k);
    spare -= pixels(x.value);
  }
}

/** key の部品を借りる。無ければ make() で作る。返す値は {value, free()}。free は一度だけ呼ぶ */
function borrow(key, make) {
  let e = store.get(key);
  if (!e) { e = { value: make(), users: 0 }; store.set(key, e); }
  e.users++;
  let held = true;
  return {
    value: e.value,
    free() {
      if (!held) return;
      held = false;
      e.users--;
      if (e.users > 0) return;
      e.value?.dispose?.(); // GPU の分だけ。もう一度使うときは、自動で送り直される
      store.delete(key);
      store.set(key, e); // 新しく空いた順に並べ直す
      trim();
    },
  };
}

/** borrow と同じ。無ければ、区切りながら作る（steps は function*）。作っているあいだに、ほかの人が同じ部品を作り終えていたら、そちらを借りる */
function* borrowSteps(key, steps) {
  const made = store.has(key) ? null : yield* steps();
  return borrow(key, () => made);
}
},

'js/player/cloth-maps.js': ($out) => {
Object.assign($out, { clothSteps });
// 体の表面の「細かい凹凸」と「つや」。全員が同じ1組を使い回す（絵の並びは atlas-3d.js と同じ）。
//   normal … 布のたるみ・縫い目・すその二重ステッチ・ソックスの編み目・スパイクの切り替え
//   rough  … 緑=つや消しの度合い（生地はつや消し、肌はしっとり、スパイクはわずかに光る）、赤=たるみの谷や縫い目の暗がり
// たるみは、伸びる薄い生地らしく、幅の広いなだらかな起伏だけにする。細い折り目を増やすと、紙をもんだように見える。
// 生地の目（細かなメッシュ）は、寄っても粗くならないよう、描くときに式で足す（skin-light.js）。
// 形は高さの絵を式で作り、となりとの差から面の傾きに直す。読み込む画像は無い。
const { PAD, TILES } = $use('js/player/atlas-3d.js');
const { clamp, smooth } = $use('js/player/mesh-kit.js');

const TAU = Math.PI * 2;
const hash = (x, y, s) => { let h = (x * 374761393 + y * 668265263 + s * 1274126177) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967295; };

/** 横が wrap 個でつながる、なめらかな雑音（0〜1） */
function noise(x, y, wrap, seed) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const fx = x - xi;
  const fy = y - yi;
  const u = fx * fx * (3 - 2 * fx);
  const v = fy * fy * (3 - 2 * fy);
  const a = ((xi % wrap) + wrap) % wrap;
  const b = (a + 1) % wrap;
  const top = hash(a, yi, seed) * (1 - u) + hash(b, yi, seed) * u;
  const low = hash(a, yi + 1, seed) * (1 - u) + hash(b, yi + 1, seed) * u;
  return top * (1 - v) + low * v;
}

/** なだらかな起伏。0〜1で、山も谷も丸い */
const roll = (x, y, wrap, seed) => { const n = 1 - Math.abs(noise(x, y, wrap, seed) * 2 - 1); return n * n * (3 - 2 * n); };
/** 手袋や靴下の口のような、はっきりした折れ目。1が山 */
const ridge = (x, y, wrap, seed) => { const n = 1 - Math.abs(noise(x, y, wrap, seed) * 2 - 1); return n * n; };
const line = (x, at, width) => Math.exp(-(((x - at) / width) ** 2));
const around = (u, at) => { const d = Math.abs(u - at) % 1; return Math.min(d, 1 - d); };

/** 部品ごとの高さ（単位は mm くらい）。u は横に1周、v は下が0 */
const HEIGHT = {
  shirt(u, v) {
    const bend = noise(u * 4, v * 2, 4, 11) - 0.5;
    const drape = roll(u * 7 + bend * 1.3, v * 1.1 + bend * 0.6, 7, 3) * smooth(0.8, 0.12, v); // すそへ落ちる縦のたるみ
    const waist = roll(u * 5 + bend, v * 7.5 + bend * 1.6 + Math.sin(u * TAU * 2) * 0.7, 5, 7) * line(v, 0.16, 0.12); // 腰にたまる布
    let pit = 0; // わきから胸と背中へ引かれる、ななめの張り
    for (const at of [0.25, 0.75]) {
      const d = around(u, at);
      pit += roll(d * 15 + v * 6 + bend, v * 2.4 - d * 6, 64, 5) * line(d, 0.06, 0.055) * line(v, 0.6, 0.17);
    }
    const seam = -Math.max(line(around(u, 0.25), 0, 0.0028), line(around(u, 0.75), 0, 0.0028)) * smooth(0.72, 0.68, v);
    const yoke = -line(v, 0.872, 0.0035) * 0.8;
    const hem = -line(v, 0.03, 0.0035) + 0.35 * smooth(0.034, 0.028, v);
    return drape * 8.6 + waist * 7.4 + pit * 7 + bend * 2 + seam * 1.2 + yoke + hem * 1.1;
  },
  sleeve(u, v) {
    const bend = noise(u * 4, v * 2, 4, 21) - 0.5;
    const fold = roll(u * 4 + bend * 1.2 + v * 1.2, v * 2.6 + bend * 1.4, 4, 13) * smooth(0.95, 0.55, v) * smooth(0.05, 0.24, v);
    return fold * 5.4 + bend * 1.6 - line(v, 0.12, 0.007) * 1.1 - line(v, 0.88, 0.008) * 0.8 - line(around(u, 0.75), 0, 0.005) * 0.9;
  },
  shorts(u, v) {
    const bend = noise(u * 5, v * 2, 5, 31) - 0.5;
    return roll(u * 8 + bend * 1.4, v * 1.5 + bend, 8, 17) * 3.4 * smooth(1, 0.45, v) + bend * 1.5 - Math.max(line(around(u, 0.25), 0, 0.0035), line(around(u, 0.75), 0, 0.0035)) * 1.1;
  },
  shortsLeg(u, v) {
    const bend = noise(u * 4, v * 2, 4, 41) - 0.5;
    const fall = roll(u * 6 + bend * 1.2, v * 1 + bend * 0.7, 6, 19) * smooth(1.05, 0.3, v); // すそへ広がる縦の波
    const groin = roll(u * 3 + v * 3 + bend, v * 3.6 - u * 2, 3, 23) * smooth(0.5, 0.95, v); // 股から外へ引かれる張り
    return fall * 6 + groin * 4.2 + bend * 1.4 - line(v, 0.08, 0.008) * 1.2 - Math.max(line(around(u, 0.25), 0, 0.006), line(around(u, 0.75), 0, 0.006));
  },
  socks(u, v) {
    const rib = Math.sin(u * TAU * 34) * 0.34;
    const fold = ridge(u * 3, v * 22 + noise(u * 4, v * 4, 4, 51) * 2, 3, 29) * (line(v, 0.14, 0.09) + 0.35 * line(v, 0.86, 0.05));
    return rib + fold * 2.6 - line(v, 0.86, 0.01) * 0.8;
  },
  boots(u, v) {
    const knit = Math.sin((u * 60 + v * 22) * TAU * 0.5) * Math.sin((u * 60 - v * 22) * TAU * 0.5) * 0.18;
    const lace = line(around(u, 0.52), 0, 0.09) * Math.max(0, Math.sin(v * TAU * 9)) * smooth(0.6, 0.75, v) * 0.9;
    return knit + lace - line(v, 0.24, 0.02) * 1.3;
  },
  skin(u, v) { return (noise(u * 26, v * 26, 26, 61) - 0.5) * 0.28; },
  glove(u, v) { return ridge(u * 9, v * 9, 9, 71) * 1.2; },
};
/** 部品の実寸 [1周, 丈]（m）。高さの差を、面の傾きに直すときに使う */
const REAL = Object.freeze({ shirt: [0.95, 0.59], sleeve: [0.43, 0.3], shorts: [1, 0.26], shortsLeg: [0.68, 0.22], socks: [0.36, 0.37], boots: [0.3, 0.11], skin: [0.4, 0.4], glove: [0.2, 0.2] });
/** つや消しの度合い（1=まったく光らない） */
const ROUGH = Object.freeze({ shirt: 0.96, sleeve: 0.96, shorts: 0.94, shortsLeg: 0.94, socks: 1, boots: 0.42, skin: 0.62, glove: 0.7 });

function canvas(size) { const c = document.createElement('canvas'); c.width = size; c.height = size; return c; }

const BATCH = 16; // 何行ぶん計算するごとに、ひと息ついてよいか

/** 区切りながら作る（yield は、ひと息ついてよい所）。@param size 一辺（1024 か 512）  @returns {normal, rough, dispose()} */
function* clothSteps(THREE, size = 1024) {
  const k = size / 512;
  const c = canvas(size);
  const g = c.getContext('2d');
  g.fillStyle = 'rgb(128,128,255)'; g.fillRect(0, 0, size, size);
  const half = size / 2;
  const r = canvas(half);
  const q = r.getContext('2d');
  q.fillStyle = 'rgb(255,220,0)'; q.fillRect(0, 0, half, half);
  for (const [name, [x, y, w, h]] of Object.entries(TILES)) {
    const [pw, ph] = [w * k, h * k];
    const high = HEIGHT[name];
    const [rw, rh] = REAL[name];
    const row = new Float32Array((pw + 1) * (ph + 1));
    const edge = PAD * k; // 絵と同じ余白を空ける。そろえないと、1周のつなぎ目（のどの真ん中など）で起伏がずれて、縦の線に見える
    for (let j = 0; j <= ph; j++) {
      if (j % BATCH === 0) yield;
      for (let i = 0; i <= pw; i++) row[j * (pw + 1) + i] = high((i - edge) / (pw - edge * 2), 1 - (j - edge) / (ph - edge * 2));
    }
    const img = g.createImageData(pw, ph);
    const [sx, sy] = [(pw / rw) * 0.001, (ph / rh) * 0.001];
    for (let j = 0; j < ph; j++) {
      if (j % BATCH === 0) yield;
      for (let i = 0; i < pw; i++) {
        const o = j * (pw + 1) + i;
        const dx = clamp(-(row[o + 1] - row[o]) * sx, -1.4, 1.4);
        const dy = clamp((row[o + pw + 1] - row[o]) * sy, -1.4, 1.4);
        const l = 127 / Math.hypot(dx, dy, 1);
        const a = (j * pw + i) * 4;
        const loose = hash(i, j, 83) - 0.5; // 段々の縞が出ないように、端数を散らす
        img.data[a] = 128 + dx * l + loose; img.data[a + 1] = 128 + dy * l - loose; img.data[a + 2] = 128 + l; img.data[a + 3] = 255;
      }
    }
    g.putImageData(img, x * k, y * k);
    // まわりより低い所（しわの谷・縫い目）を暗くする。少し離れた点の平均とくらべる
    const [hw, hh] = [pw / 2, ph / 2];
    const dim = q.createImageData(hw, hh);
    const far = Math.round(size / 85);
    const at = (i, j) => row[clamp(j, 0, ph) * (pw + 1) + (((i % pw) + pw) % pw)];
    for (let j = 0; j < hh; j++) {
      if (j % BATCH === 0) yield;
      for (let i = 0; i < hw; i++) {
        const [cx, cy] = [i * 2, j * 2];
        const around4 = (at(cx - far, cy) + at(cx + far, cy) + at(cx, cy - far) + at(cx, cy + far)) / 4;
        const a = (j * hw + i) * 4;
        dim.data[a] = clamp(0.86 - (around4 - at(cx, cy)) * 0.2, 0.3, 1) * 255;
        dim.data[a + 1] = (name === 'boots' && j > hh * 0.78 ? 0.8 : ROUGH[name]) * 255;
        dim.data[a + 3] = 255;
      }
    }
    q.putImageData(dim, (x * k) / 2, (y * k) / 2);
  }
  const make = (source, sharp) => {
    const t = new THREE.CanvasTexture(source);
    t.colorSpace = THREE.NoColorSpace;
    t.anisotropy = sharp;
    return t;
  };
  const out = { normal: make(c, 4), rough: make(r, 2) };
  out.dispose = () => { out.normal.dispose(); out.rough.dispose(); };
  return out;
}
},

'js/player/skin-light.js': ($out) => {
Object.assign($out, { litEdge });
// 選手の材料に足す、光の仕上げ。
//   縁の光 … スタンドの4隅の投光器が背中側から当たっているように、上を向いた輪郭だけを明るくする。
//             本物の光源を増やすより軽く、カメラがどちらを向いても輪郭が背景から浮く。操作している選手だけ強くする
//   布の谷 … たるみの谷と縫い目を、どの向きの光でも少し暗くする（cloth-maps.js の赤の成分）
//   生地   … 汗を逃がす細かなメッシュの目。寄ったときだけ見え、離れるほど消える（遠くでちらつかせない）。ふちは、けば立った布らしく淡く光る
//   肌     … 光を影の側へ少し回り込ませ、影の境目を赤くにじませる（皮膚の下で光が散る見え方）。蝋やプラスチックのような硬い陰影を避ける。
//             前髪が額に落とす影は、うすくする
//   髪     … 毛の流れに直交する、細い光の帯。毛筋の濃淡でずらし、つるりとした塊に見せない
//   輪郭   … 面の端の点では、絵の場所や面の向きが面の外まで行きすぎて黒や白の点々になる。面の内側の値だけを使わせる
const { TILES } = $use('js/player/atlas-3d.js');

/** 縁の光の色と強さ。試合・特訓の照明（view3d/render-kit.js）が書き換え、全員の材料が同じ値を見る */
const rimColor = { value: null };

const [SX, SY, SW, SH] = TILES.skin.map((n) => n / 512);
/** その点が肌かどうか。body は絵の中の場所で見分ける */
const SKIN = Object.freeze({
  none: '0.0',
  all: '1.0',
  body: `step(${SX.toFixed(4)}, vMapUv.x) * step(vMapUv.x, ${(SX + SW).toFixed(4)}) * step(${(1 - SY - SH).toFixed(4)}, vMapUv.y) * step(vMapUv.y, ${(1 - SY).toFixed(4)})`,
});

/**
 * 絵の読み取りの幅に上限をつける。輪郭のふちでは面がほぼ真横を向くため、そのままだと絵全体の平均の色（髪の黒が混じる）が選ばれ、
 * 鼻すじやほおに黒い点々が出る
 */
const STEADY = (limit) => `
        vec2 dx_ = dFdx(vMapUv); vec2 dy_ = dFdy(vMapUv);
        dx_ *= min(1.0, ${limit.toFixed(4)} / max(length(dx_), 1e-6)); dy_ *= min(1.0, ${limit.toFixed(4)} / max(length(dy_), 1e-6));
        diffuseColor *= textureGrad(map, vMapUv, dx_, dy_);`;

/** 面のふちでも、面の内側で求めた値を使う（centroid）。頂点と画素の両方で同じ書き方にそろえる */
const INSIDE = Object.freeze({
  vertexShader: ['uv_pars_vertex', 'normal_pars_vertex'],
  fragmentShader: ['uv_pars_fragment', 'normal_pars_fragment'],
});
function keepInside(THREE, shader) {
  for (const [stage, chunks] of Object.entries(INSIDE)) {
    for (const name of chunks) shader[stage] = shader[stage].replace(`#include <${name}>`, THREE.ShaderChunk[name].replace(/^(\s*)varying /gm, '$1centroid varying '));
  }
}

/**
 * 髪の影：額とこめかみに落ちる前髪の影を、うすくする。影の絵は画素が粗く、毛束の形がくずれた汚れのように見えるため。
 * 顔の絵の高さで見分け、眉から上だけに効かせる（あごが首へ落とす影や、鼻の影はそのまま）
 */
const hairShade = (THREE) => `
        float veil_ = 1.0;
        #ifdef USE_MAP
          veil_ = mix(1.0, 0.2, smoothstep(0.44, 0.56, vMapUv.y));
        #endif
        ${THREE.ShaderChunk.lights_fragment_begin.replace(/directionalLightShadow\.shadowIntensity/g, 'directionalLightShadow.shadowIntensity * veil_')}`;

/** 頭の皮のすそ：首の肌に重なる所を、細かい網目で少しずつ抜く。2つの面の境目が、首をぐるりと回る線に見えないようにする。輪郭のふちでは、点々が出ないように抜かず、首の面にぴったり着く端まで残す（途中で切ると、浮いている分だけ輪郭に段が出る） */
const VEIL = `
        #ifdef USE_COLOR_ALPHA
          if (vColor.a < 0.995) {
            float rim_ = smoothstep(0.12, 0.34, abs(dot(normalize(vNormal), normalize(vViewPosition))));
            if (rim_ * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) > vColor.a) discard;
          }
        #endif`;

/** 目：肌と同じつやを乗せると、黒目が灰色に浮く。目のまわり（顔の絵の決まった位置）だけ照り返しを抑え、光は絵に描いた光彩にまかせる */
const EYES = `
          #ifdef USE_MAP
            float onEye = 1.0 - smoothstep(0.72, 1.0, length(vec2(abs(vMapUv.x - 0.5) - 0.112, vMapUv.y - 0.506) / vec2(0.062, 0.04)));
            reflectedLight.directSpecular *= 1.0 - 0.88 * onEye;
            reflectedLight.indirectSpecular *= 1.0 - 0.75 * onEye;
          #endif`;

/** 頭皮：毛の色をぼかして塗った所（絵が地肌より暗い所）は、上に毛がある。肌のつやを抑える。残すと、生え際の毛のすきまから、照りが白い点々に見える */
const COVERED = `
          #ifdef USE_MAP
            float bare_ = dot(diffuseColor.rgb, vec3(0.3333)) / max(0.002, dot(scalp, vec3(0.3333)));
            float under_ = smoothstep(1.75, 1.1, bare_) * smoothstep(0.44, 0.5, vMapUv.y) * max(smoothstep(0.6, 0.66, vMapUv.y), smoothstep(0.15, 0.2, abs(vMapUv.x - 0.5)));
            reflectedLight.directSpecular *= 1.0 - 0.9 * under_;
            reflectedLight.indirectSpecular *= 1.0 - 0.9 * under_;
          #endif`;

/** 肌：主な光を、影の側へ回り込ませる。回り込んだぶんほど赤い。輪郭ぎわにも血の色を透かす */
const SCATTER = `
          #if NUM_DIR_LIGHTS > 0
            float toLight = dot(geometryNormal, directionalLights[0].direction);
            vec3 soft = vec3(saturate((toLight + 0.42) / 1.42), saturate((toLight + 0.2) / 1.2), saturate((toLight + 0.13) / 1.13)) - saturate(toLight);
            reflectedLight.directDiffuse += max(soft, 0.0) * directionalLights[0].color * diffuseColor.rgb * 0.3183 * isSkin * vec3(0.86, 0.68, 0.63);
          #endif
          // 芝や床の照り返しの色が、そのまま肌の色に化けないようにする
          float glow_ = dot(reflectedLight.indirectDiffuse, vec3(0.3333));
          reflectedLight.indirectDiffuse = mix(reflectedLight.indirectDiffuse, glow_ * diffuseColor.rgb / max(0.02, dot(diffuseColor.rgb, vec3(0.3333))), 0.62 * isSkin);
          reflectedLight.indirectDiffuse += diffuseColor.rgb * vec3(0.19, 0.1, 0.085) * isSkin * (0.22 + pow(1.0 - facing, 1.6));`;

/** 布：谷の暗がりと、2.4mm おきに互い違いに並ぶメッシュの目 */
const WEAVE = `
        {
          float dip = 0.32 + 0.77 * texture2D(aoMap, vAoMapUv).r;
          dip *= 1.0 - 0.15 * smoothstep(0.55, 0.95, dot(diffuseColor.rgb, vec3(0.3333))); // 白い布は、光が当たっても起伏が飛ばない明るさに抑える
          vec2 knit = vMapUv * vec2(396.0, 490.0);
          float grainy = max(fwidth(knit.x), fwidth(knit.y));
          knit.x += 0.5 * mod(floor(knit.y), 2.0);
          float hole = smoothstep(0.42, 0.2, length(fract(knit) - 0.5));
          float seen = smoothstep(0.62, 0.22, grainy);
          diffuseColor.rgb *= mix(dip * (1.0 - 0.2 * hole * seen + 0.05 * seen), 1.0, isSkin);
        }`;

/**
 * 布：体の丸みと、たるみの起伏を、光の当たり方の差としてはっきり出す。
 * 主な光に正面を向けた面は明るく、横を向いた面はなだらかに沈み、下を向いた面には空の光が届かない。化繊らしい、広くて淡い照りも足す
 */
const DRAPE = `
          {
            float cloth_ = 1.0 - isSkin;
            float up_ = dot(geometryNormal, skyward);
            reflectedLight.indirectDiffuse *= mix(1.0, 0.56 + 0.52 * smoothstep(-0.55, 0.75, up_), cloth_);
            #if NUM_DIR_LIGHTS > 0
              float face_ = dot(geometryNormal, directionalLights[0].direction);
              reflectedLight.directDiffuse *= mix(1.0, 0.6 + 0.52 * smoothstep(0.12, 0.94, face_), cloth_);
              float sheen_ = pow(saturate(dot(geometryNormal, normalize(directionalLights[0].direction + geometryViewDir))), 9.0);
              reflectedLight.directSpecular += directionalLights[0].color * (0.012 + 0.05 * diffuseColor.rgb) * sheen_ * cloth_;
            #endif
          }`;

/** 髪のふち：頂点の濃さが薄い所ほど、明るい毛筋から先に抜いて、毛先の長さをばらつかせる */
const TIPS = `
        #ifdef USE_COLOR_ALPHA
          if (vColor.a < 0.97) { float strand = saturate((texture2D(map, vMapUv).g - 0.62) * 2.9); if (vColor.a < 0.1 + strand * 0.78) discard; }
        #endif`;

/**
 * 刈った毛：絵は毛の長さの粒。その面の高さまで届かない毛を抜く。
 * 頂点の色は [明るさ, 地肌の透け, 生え際への近さ]。毛の間の地肌は遠くでは点に見えないので、色として混ぜる。生え際では、毛の陰が減るぶん、地肌を明るく、赤みのある色に戻す
 */
const STUBBLE = `
        #ifdef USE_COLOR_ALPHA
          float tall_ = texture2D(map, vMapUv).g;
          if (tall_ <= 1.0 - vColor.a) discard;
          diffuseColor.rgb = mix(diffuse * vColor.r * (0.7 + 0.6 * tall_), scalp * mix(vec3(1.0), vec3(1.9, 1.5, 1.24), vColor.b), vColor.g);
        #endif`;

/** 布の谷の暗がり（aoMap）は、肌にはかけない。かけると、あごの影の中で首だけが頭の皮より暗くなり、2つを混ぜる網目（VEIL）が、細かい点々の模様に見える */
const DRY = `
        {
          vec3 before_ = reflectedLight.indirectDiffuse;
          #include <aomap_fragment>
          reflectedLight.indirectDiffuse = mix(reflectedLight.indirectDiffuse, before_, isSkin);
        }`;

/** 髪：芝の照り返しの緑が、金髪や銀髪の裏側に色としてうつらないよう、明るさだけを受け取る */
const CLEAN = `
          reflectedLight.indirectDiffuse = mix(reflectedLight.indirectDiffuse, dot(reflectedLight.indirectDiffuse, vec3(0.3333)) * diffuseColor.rgb / max(0.004, dot(diffuseColor.rgb, vec3(0.3333))), 0.92);
          reflectedLight.indirectSpecular = mix(reflectedLight.indirectSpecular, vec3(dot(reflectedLight.indirectSpecular, vec3(0.3333))), 0.8);
          reflectedLight.indirectDiffuse = max(reflectedLight.indirectDiffuse, 0.2 * diffuseColor.rgb); // 下を向いた面も、髪の色が分かる暗さで止める`;

/** 刈った毛：地肌が透ける所ほど、肌と同じように影の中でも明るさを残す。残さないと、耳の後ろに落ちる影の中で、生え際の毛だけが黒い点に見える */
const THROUGH = `
          reflectedLight.indirectDiffuse = max(reflectedLight.indirectDiffuse, mix(0.2, 0.55, vColor.g) * diffuseColor.rgb);`;

/** 髪：毛の流れ（頂点ごとの flow。mesh-kit.js の flows）に直交する、細い光の帯（Kajiya-Kay）。根もとと毛先の2本 */
const STRANDS = `
          #if NUM_DIR_LIGHTS > 0
            vec3 flow_ = normalize(vFlow - geometryNormal * dot(vFlow, geometryNormal) + vec3(1e-4));
            float lift = (texture2D(map, vMapUv).g - 0.78) * 1.5;
            vec3 halfway = normalize(directionalLights[0].direction + geometryViewDir);
            float th1 = dot(normalize(flow_ + geometryNormal * (0.1 + lift)), halfway);
            float th2 = dot(normalize(flow_ + geometryNormal * (-0.14 + lift)), halfway);
            float lit = smoothstep(-0.1, 0.5, dot(geometryNormal, directionalLights[0].direction));
            vec3 band = vec3(0.042) * pow(sqrt(max(0.0, 1.0 - th1 * th1)), 48.0) + diffuseColor.rgb * 0.9 * pow(sqrt(max(0.0, 1.0 - th2 * th2)), 26.0);
            reflectedLight.directSpecular += band * directionalLights[0].color * lit * 0.55;
          #endif`;

/** @param o {fade: 透け具合の入れ物 {value: 0〜1}（1で全部見える。1人の材料全部で共有する）, power: 縁の光の、その材料での強さ, skin:'none'|'all'|'body', folds: 布の谷を暗くするか（aoMap が要る）, steady: 絵の読み取りの幅の上限（0なら付けない）, hair: 'none'|'strand'（毛先を抜き、光の帯を付ける）|'crop'（刈った毛）, scalp: 毛の間に透ける地肌の色の入れ物（hair が 'crop' か、skin が 'all' のとき要る） */
function litEdge(THREE, material, { fade = { value: 1 }, power = 1, skin = 'none', folds = false, steady = 0, hair = 'none', scalp = { value: new THREE.Color(1, 1, 1) } } = {}) {
  rimColor.value ??= new THREE.Color(0, 0, 0);
  const shorn = hair === 'crop' || skin === 'all';
  const uniforms = { rimColor, rimPower: { value: power }, bodyFade: fade, ...(shorn ? { scalp } : {}) };
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    keepInside(THREE, shader);
    if (hair === 'strand') {
      shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nattribute vec3 flow;\nvarying vec3 vFlow;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvFlow = (modelViewMatrix * vec4(flow, 0.0)).xyz;');
      shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vFlow;');
    }
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 rimColor;\nuniform float rimPower;\nuniform float bodyFade;' + (shorn ? '\nuniform vec3 scalp;' : ''))
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
        if (bodyFade < 0.995 && fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) > bodyFade) discard; // 細かい網目で、少しずつ透かす`)
      .replace('#include <map_fragment>', `${steady ? STEADY(steady) : '#include <map_fragment>'}
        float isSkin = ${SKIN[skin]};
        diffuseColor.rgb *= mix(vec3(1.0), vec3(0.96, 0.85, 0.79), isSkin);
        ${{ strand: TIPS, crop: STUBBLE }[hair] ?? ''}
        ${skin === 'all' ? VEIL : ''}
        ${folds ? WEAVE : ''}`)
      .replace('#include <color_fragment>', hair === 'crop' ? '' : '#include <color_fragment>') // 刈った毛の頂点の色は、色ではない
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        ${folds ? 'normal = normalize(mix(nonPerturbedNormal, normal, smoothstep(0.1, 0.5, dot(nonPerturbedNormal, normalize(vViewPosition))))); // 輪郭のふちでは起伏を寝かせ、きらきらした点々を出さない' : ''}`)
      .replace('#include <lights_fragment_begin>', skin === 'all' ? hairShade(THREE) : '#include <lights_fragment_begin>')
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        {
          float facing = saturate(dot(geometryNormal, geometryViewDir));
          vec3 skyward = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
          float upper = smoothstep(-0.3, 0.8, dot(geometryNormal, skyward));
          float edge = pow(1.0 - facing, 3.8) * upper * 2.6;
          reflectedLight.directSpecular += rimColor * rimPower * edge * (0.2 + 0.8 * diffuseColor.rgb);
          ${folds ? 'reflectedLight.indirectDiffuse += diffuseColor.rgb * irradiance * RECIPROCAL_PI * 0.55 * pow(1.0 - facing, 2.4) * (1.0 - isSkin);' : ''}
          ${folds ? DRAPE : ''}
          ${skin === 'none' ? '' : SCATTER}
          ${skin === 'all' ? EYES + COVERED : ''}
          ${{ strand: CLEAN + STRANDS, crop: CLEAN + THROUGH }[hair] ?? ''}
        }`)
      .replace('#include <aomap_fragment>', folds ? DRY : '#include <aomap_fragment>');
  };
  material.customProgramCacheKey = () => `edge|${skin}|${folds}|${steady}|${hair}`;
  return uniforms.rimPower;
}
Object.assign($out, { rimColor });
},

'js/player/appearance-3d.js': ($out) => {
Object.assign($out, { bodyScale, createPlayerModel, modelSteps });
// 選手の3Dモデル。試合・特訓・見せ場・写真・選手作成のプレビューの全部が、この1つの部品を使う。
//
// 使い方：
//   const model = createPlayerModel(THREE, { appearance, body, kit });
//   scene.add(model.group);
//   model.setAppearance(appearance); model.setBody(body); model.setKit(kit);
//   model.move(motion.step(状態, 秒));   // motion は motion.js の Motion
//   model.dispose();
//
// 組み立て：骨組み（rig-3d.js：関節の付け根を原点にした Group の階層）に、体の表面（body-3d.js）を沿わせ、
// 頭の Group に顔・耳（head-3d.js）と髪（hair-3d.js）を載せる。体の絵は1枚（atlas-3d.js）。
// 約束：1単位=1m、足の裏が y=0、正面は +Z、選手の左手側が +X。
const { HAIR_COLORS, SKINS, sanitizeAppearance, sanitizeBody } = $use('js/player/appearance-data.js');
const { paintAtlas } = $use('js/player/atlas-3d.js');
const { bodyGeometry } = $use('js/player/body-3d.js');
const { HEAD_SCALE, JAW_Y, headGeometry, headPoint, headShape } = $use('js/player/head-3d.js');
const { bandGeometry, cropGeometry, hairGeometry, hairRough, hairUnder, paintStrands, paintStubble } = $use('js/player/hair-3d.js');
const { paintFace } = $use('js/player/face-texture.js');
const { mix } = $use('js/player/mesh-kit.js');
const { BASE_HEIGHT, Rig } = $use('js/player/rig-3d.js');
const { borrow, borrowSteps } = $use('js/player/shared-3d.js');
const { clothSteps } = $use('js/player/cloth-maps.js');
const { litEdge } = $use('js/player/skin-light.js');

const BASE_WEIGHT = 72;
const NONE = Object.freeze({ dispose() {} }); // その髪型には無い部品

/**
 * 頭の細かさ。edit=選手作成、match=操作選手、crowd=ほかの選手。
 * 髪は mass=かたまりの面 [横, 縦]（横が0なら、生え際の点に合わせて列を置く）、crop=刈った毛の面（sheets=重ねる枚数、lift=頭の面とぶつからないための浮き）と、その粒の絵の大きさ grain、carve=束と段を彫る強さ、fringe=前髪の束の数、rings・sides=束の細かさ、knot=結び目、veil=垂れる後ろ髪、band=ヘアバンド
 */
const DETAIL = Object.freeze({
  edit: { face: 1024, head: [128, 112], ear: [36, 30], strand: 128, mass: [176, 76], crop: { sheets: 6, cols: 88, rows: 22, lift: 0.0004 }, grain: 256, carve: 1, fringe: 13, rings: 14, sides: 10, knot: 28, veil: [56, 18], band: 72 },
  match: { face: 512, head: [60, 62], ear: [18, 14], strand: 64, mass: [100, 44], crop: { sheets: 4, cols: 56, rows: 14, lift: 0.0007 }, grain: 256, carve: 1, fringe: 10, rings: 7, sides: 6, knot: 18, veil: [32, 9], band: 44 },
  crowd: { face: 256, head: [26, 18], ear: [12, 7], strand: 64, mass: [0, 15], crop: { sheets: 2, cols: 0, rows: 10, lift: 0.0022 }, grain: 128, carve: 0.55, fringe: 5, rings: 3, sides: 4, knot: 9, veil: [12, 4], band: 20 },
});

/** 頭とくらべた首の太さ。ふつうの体格ではそのまま、太くなるほど伸びをおさえる（体重に比例させると、がっしりした重い選手で、首が顔と同じ幅になる） */
const NECK_ROOM = 0.08;
const stout = (k) => (k > 1 ? 1 + NECK_ROOM * Math.tanh((k - 1) / NECK_ROOM) : k);

/** 体格から決まる倍率。len=長さ、ほかは太さ（身長178cmのときを1とした実寸の倍率） */
function bodyScale(body) {
  const b = sanitizeBody(body);
  const len = b.height / BASE_HEIGHT;
  const girth = Math.sqrt((b.weight / BASE_WEIGHT) / len);
  const frame = { slim: 0.965, standard: 1, solid: 1.055 }[b.build];
  const head = mix(1, len, 0.35); // 背が高くても頭はあまり大きくならない
  return {
    len,
    chest: girth * mix(1, frame, 0.9),
    waist: girth ** 1.25 / frame ** 0.7, // がっしり型は肩が張り、腰は締まる
    arm: girth * frame ** 1.5,
    leg: girth * frame ** 0.7,
    neck: head * stout((girth * frame ** 1.6) / head),
    shoulder: len ** 0.6 * mix(1, girth, 0.35) * frame,
    head,
  };
}

/** 全体を len 倍するので、太さの倍率はそのぶん割り戻す。少し丸めて、同じ体つきの選手が形を使い回せるようにする */
function shapeKey(body, keeper, step, neck) {
  const k = bodyScale(body);
  const r = (v) => Math.round(v / k.len / step) * step;
  return { chest: r(k.chest), waist: r(k.waist), arm: r(k.arm), leg: r(k.leg), neck: neck * k.head / k.len, head: r(k.head), shoulder: r(k.shoulder), keeper };
}

/**
 * @param o {appearance, body, kit, quality:'edit'|'match'|'crowd', shadows, boots:靴の色, keeper, edge:縁の光の強さ（1=ふつう）}
 */
function createPlayerModel(THREE, o) { return finish(modelSteps(THREE, o)); }

/** 区切りのある仕事（function*）を、休まずに終わりまで進める */
function finish(steps) {
  let r;
  do r = steps.next(); while (!r.done);
  return r.value;
}

/** createPlayerModel と同じものを、区切りながら作る。yield は、ひと息ついてよい所。裏で用意するとき（view3d/ceremony-stage.js）に使う */
function* modelSteps(THREE, { appearance, body, kit = null, quality = 'edit', shadows = true, boots = '#111214', keeper = false, edge = 1 } = {}) {
  const d = DETAIL[quality] ?? DETAIL.edit;
  const edit = quality === 'edit';
  const fade = { value: 1 }; // 体・顔・髪の全部で共有する、透け具合
  const scalp = { value: new THREE.Color() }; // 刈った毛の間に透ける地肌
  const surface = (o, roughness, { power = 1, ...rest } = {}) => {
    const m = new THREE.MeshStandardMaterial({ ...o, roughness, metalness: 0 });
    litEdge(THREE, m, { fade, power: edge * power, ...rest });
    return m;
  };
  const texture = (canvas) => { const t = new THREE.CanvasTexture(canvas); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = quality === 'crowd' ? 4 : 8; return t; };
  const makeCanvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };

  let look = sanitizeAppearance(appearance);
  let form = sanitizeBody(body);
  let gloves = Boolean(keeper);
  let clothes = kit;

  const group = new THREE.Group();
  group.name = 'player';
  const figure = new THREE.Group(); // 身長ぶんの拡大縮小
  group.add(figure);
  const rig = new Rig(THREE);
  figure.add(rig.root);

  const atlas = texture(paintAtlas({ kit, skin: SKINS[look.skin], boots, scale: scaleOf(kit) }));
  const cloth = yield* borrowSteps('cloth', () => clothSteps(THREE));
  const mat = {
    body: surface({ map: atlas, vertexColors: true, normalMap: cloth.value.normal, normalScale: new THREE.Vector2(2.1, 2.1), roughnessMap: cloth.value.rough, aoMap: cloth.value.rough, envMapIntensity: 0.8 }, 1, { skin: 'body', folds: true }),
    face: surface({ vertexColors: true, envMapIntensity: 0.7 }, 0.56, { skin: 'all', scalp, power: 0.8, steady: { edit: 0.006, match: 0.03 }[quality] ?? 0 }),
    hair: surface({ color: '#15110f', side: THREE.DoubleSide, vertexColors: true, envMapIntensity: 0.6, bumpScale: 1.6 }, 0.74, { power: 0.4, hair: 'strand' }),
    crop: surface({ color: '#15110f', shadowSide: THREE.DoubleSide, vertexColors: true, envMapIntensity: 0.6, bumpScale: 0.5 }, 0.95, { power: 0.4, hair: 'crop', scalp }), // 刈った毛（坊主と刈り上げ）。裏の面は描かない（頭の輪郭のふちから、向こう側の面の裏が黒い点々に見えるため）
    band: surface({ color: '#17181b' }, 0.85),
  };

  if (edit) mat.face.shadowSide = THREE.DoubleSide; // あごの影を首まで途切れず落とす（裏の面だけで影を作ると、あごのすぐ下に光の帯が残る）

  /** 形や絵を借りて、前に借りたものを返す */
  const held = {};
  const hold = (slot, key, make) => {
    const next = borrow(`${quality}|${key}`, make);
    held[slot]?.free();
    held[slot] = next;
    return next.value;
  };
  const meshes = {};
  const place = (slot, parent, material, geometry) => {
    let m = meshes[slot];
    if (!geometry) { if (m) m.visible = false; return; }
    if (!m) {
      m = meshes[slot] = slot === 'body' ? new THREE.SkinnedMesh(geometry, material) : new THREE.Mesh(geometry, material);
      m.name = slot;
      m.castShadow = shadows;
      m.receiveShadow = shadows && quality !== 'crowd';
      parent.add(m);
    }
    m.geometry = geometry;
    m.visible = true;
  };

  /** 頭から見た首の太さ。頭の下のふちを、この太さに合わせる。少し丸めて、似た体つきの選手が形を使い回せるようにする */
  let neck = 1;
  let bodyId = '';
  function buildBody() {
    const k = bodyScale(form);
    figure.scale.setScalar(k.len);
    rig.head.scale.fromArray(HEAD_SCALE).multiplyScalar(k.head / k.len);
    const step = quality === 'crowd' ? 0.1 : 0.05;
    neck = Math.round(k.neck / k.head / step) * step;
    const s = shapeKey(form, gloves, quality === 'crowd' ? 0.04 : 0.005, neck); // 体の首も、頭と同じ太さにそろえる（少しでも違うと、つなぎ目に段が出る）
    const id = JSON.stringify(s);
    if (id === bodyId) return;
    bodyId = id;
    place('body', figure, mat.body, hold('body', `body|${id}`, () => bodyGeometry(THREE, s, quality)));
    meshes.body.frustumCulled = false; // 骨で動く形は、元の形の範囲では画面の内外を判定できない
    rig.size(s.shoulder, Math.max(s.chest, s.waist));
    rig.rebind();
    if (meshes.body.skeleton) return;
    meshes.body.bind(rig.skeleton, new THREE.Matrix4());
    // three.js は、影を落とすのをやめた直後の1コマだけ骨の位置を送り忘れ、体だけが前の場所に残る。描く直前に必ず送る
    meshes.body.onBeforeRender = () => rig.skeleton.update();
  }

  const tiled = (t) => { t.wrapS = t.wrapT = THREE.RepeatWrapping; return t; };
  const strands = () => hold('strand', 'strand', () => { const c = makeCanvas(d.strand, 8); paintStrands(c); return tiled(texture(c)); });
  const grains = () => hold('grain', 'grain', () => { const c = makeCanvas(d.grain, d.grain); paintStubble(c); const t = tiled(texture(c)); t.colorSpace = THREE.NoColorSpace; return t; }); // 色ではなく、毛の長さの値
  const SHADED = new THREE.Color(0.42, 0.47, 0.54); // 毛の陰になった地肌の暗さ。赤みを抑えて、青みがかった刈り跡に見せる
  let headId = '';
  let hairId = '';
  let faceId = '';
  let skinId = look.skin;
  let headBox = null; // 髪まで入れた頭の範囲。聞かれたときに測り、頭か髪を作り直すまで使い回す
  const buildHead = () => finish(headSteps());
  function* headSteps() {
    headBox = null;
    const shape = headShape(look, neck);
    const base = `${look.face}|${neck.toFixed(2)}`;
    const id = `${base}|${look.nose}|${look.eyes}|${look.mouth}`;
    if (id !== headId) { headId = id; place('head', rig.head, mat.face, hold('head', `head|${id}`, () => headGeometry(THREE, shape, ...d.head, d.ear))); yield; }
    const hid = `${base}|${look.hair}`; // 髪は、鼻・目・口の形には左右されない
    if (hid !== hairId) {
      hairId = hid;
      const pick = (g) => (g === NONE ? null : g);
      place('hair', rig.head, mat.hair, pick(hold('hair', `hair|${hid}`, () => hairGeometry(THREE, shape, look.hair, d) ?? NONE)));
      place('crop', rig.head, mat.crop, pick(hold('crop', `crop|${hid}`, () => cropGeometry(THREE, shape, look.hair, d) ?? NONE)));
      place('band', rig.head, mat.band, pick(hold('band', `band|${hid}`, () => bandGeometry(THREE, shape, look.hair, d) ?? NONE)));
      yield;
    }
    for (const [slot, wear] of [['hair', strands], ['crop', grains]]) {
      if (!meshes[slot]?.visible) continue; // その髪型に無いほうの絵は、作らない
      const m = mat[slot];
      m.color.set(HAIR_COLORS[look.hairColor].id);
      m.map = wear();
      if (quality !== 'crowd') m.bumpMap = m.map; // 毛筋の凹凸
    }
    yield;
    mat.hair.roughness = hairRough(look.hair);
    scalp.value.set(SKINS[look.skin]).multiply(SHADED);
    const fid = JSON.stringify(look);
    if (fid !== faceId) {
      faceId = fid;
      const wanted = { ...look };
      const next = hold('face', `face|${fid}`, () => { const c = makeCanvas(d.face, d.face); paintFace(c, wanted, hairUnder(wanted.hair)); return texture(c); });
      const had = Boolean(mat.face.map);
      mat.face.map = next;
      if (!had) mat.face.needsUpdate = true;
    }
    if (skinId !== look.skin) { skinId = look.skin; paint(); }
  }

  function paint() {
    const { width } = atlas.image;
    paintAtlas({ kit: clothes, skin: SKINS[look.skin], boots, scale: scaleOf(clothes) }, atlas.image);
    if (atlas.image.width !== width) atlas.dispose(); // 大きさが変わったら、GPU側の入れ物から作り直す
    atlas.needsUpdate = true;
  }

  function dispose() {
    for (const h of Object.values(held)) h.free();
    cloth.free();
    for (const m of Object.values(mat)) m.dispose();
    atlas.dispose();
    rig.dispose();
    group.removeFromParent();
  }

  let whole = false;
  try {
    yield;
    buildBody();
    yield;
    yield* headSteps();
    whole = true;
  } finally { if (!whole) dispose(); } // 途中でやめたとき。借りた形と絵を返さないと、メモリに残る

  return {
    group, rig, meshes, materials: mat,
    get appearance() { return { ...look }; },
    get body() { return { ...form }; },
    get height() { return form.height / 100; },
    setAppearance(next) { look = sanitizeAppearance(next); buildHead(); },
    setBody(next) { form = sanitizeBody(next); buildBody(); buildHead(); },
    /** 長袖と手袋（ゴールキーパー）に着替える */
    setKeeper(on) { if (gloves !== Boolean(on)) { gloves = Boolean(on); buildBody(); } },
    /** next は createKitTextures() の結果。この場で写し取るので、呼んだあとは捨ててよい */
    setKit(next) { clothes = next ?? null; paint(); },
    /** 顔の座標（正面からの角度 th、高さ fy。head-3d.js の headPoint）が、いま3D空間のどこにあるかを out に入れる */
    facePoint(out, th, fy) {
      group.updateWorldMatrix(true, true);
      return rig.head.localToWorld(out.fromArray(headPoint(headShape(look, neck), th, fy).p));
    },
    /** 髪まで入れた頭の範囲（Box3。頭の骨から見た座標）。下のはしは、あご先か、それより下へ垂れた髪の先 */
    get headBox() {
      if (headBox) return headBox;
      const shape = headShape(look, neck);
      headBox = new THREE.Box3().setFromArray([[0, 1], [0, 0.2], [0, JAW_Y], [Math.PI, 0.2], [Math.PI / 2, 0], [-Math.PI / 2, 0]].flatMap(([th, fy]) => headPoint(shape, th, fy).p));
      for (const slot of ['hair', 'crop', 'band']) {
        if (!meshes[slot]?.visible) continue;
        const { geometry } = meshes[slot];
        if (!geometry.boundingBox) geometry.computeBoundingBox();
        headBox.union(geometry.boundingBox);
      }
      return headBox;
    },
    /** 動き（motion.js の Motion）を反映する */
    move(m) { rig.set(m); },
    /** 体を透かす。1=ふつう、0=見えない */
    setFade(k) { fade.value = k; },
    setShadow(on) { for (const m of Object.values(meshes)) m.castShadow = on; },
    dispose,
  };
}

/** ユニフォームの絵の解像度に合わせる */
function scaleOf(kit) {
  const w = kit?.shirt?.image?.width ?? 512;
  return w >= 2048 ? 4 : w >= 1024 ? 2 : 1;
}
Object.assign($out, { DETAIL });
},

'js/player/motion.js': ($out) => {
// 選手の動き。いまの状態（走る速さ・キック・フェイント・スライディング・転倒など）から、関節の角度を決めてなめらかに動かす。
// 試合・特訓・見せ場・写真・選手作成のプレビューが、同じこの動きを使う。
// 角度の並びは rig-3d.js の J。前へ振る向きが −、ひざは曲げるほど ＋、足首はつま先を下げるほど ＋。
//
// 作り方：
//   1. 走りは、歩き・ジョグ・全力疾走の3つの型（1周ぶんの、腿・ひざ・足の裏の角度）を速さで混ぜる
//   2. 滑りこみやフェイントは、型に上書きする姿勢を時間の割合で決める
//   3. キックだけは、足が芝に着く場所とボールに当たる場所（core/strike.js）を先に決め、そこへ足が届くように脚の角度を求める（#legTo）
//   4. 角度をなめらかに寄せたあと、体の各部の高さを実際に計算し（#reach）、いちばん低い所がちょうど芝に触れる高さへ腰を置く。
//      立っていても倒れていても同じ計算なので、浮いたり沈んだりしない
const { jumpUp, leapPose, overhead } = $use('js/core/leap.js');
const { GATHER, RUNUPS, SETTLED, bodyAt, feetAt, hipsAt, insideOf, sizeOf } = $use('js/core/strike.js');
const { J, JOINTS, RIG } = $use('js/player/rig-3d.js');

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a, b, t) => a + (b - a) * t;
const ease = (t) => { const x = clamp(t, 0, 1); return x * x * (3 - 2 * x); };
const span = (a, b, x) => ease((x - a) / (b - a));
const TAU = Math.PI * 2;
const RAD = Math.PI / 180;

const LEFT = Object.freeze({ side: 1, hip: J.hipL, hipZ: J.hipLz, hipY: J.hipLy, knee: J.kneeL, ank: J.ankL, arm: J.armL, armZ: J.armLz, el: J.elL, fore: J.foreL });
const RIGHT = Object.freeze({ side: -1, hip: J.hipR, hipZ: J.hipRz, hipY: J.hipRy, knee: J.kneeR, ank: J.ankR, arm: J.armR, armZ: J.armRz, el: J.elR, fore: J.foreR });
const BOTH = Object.freeze([LEFT, RIGHT]);

/** 立っているときに何も指定がない状態 */
const REST = Object.freeze({ speed: 0, stride: 0, kicked: 0, kick: null, strike: null, slide: 0, down: 0, stun: 0, lean: 0, look: 0, dive: null, act: null, ready: 0, joy: false, sad: false, tilt: 0, ball: false });

// ---- 走りの型 ---------------------------------------------------------------
// [1周の中の時（0=その足が着く）, 腿の前への振り, ひざの曲げ, 足の裏の傾き（つま先が下がると＋）] 角度は度。
// 着いている間は足の裏がほぼ平らで、つま先で押し出し、たたんだ脚を前へ運んで、着く前にすねを伸ばす。

const GAITS = Object.freeze([
  { at: 1.5, keys: [[0, 24, 5, -16], [0.08, 21, 14, -2], [0.2, 10, 15, 0], [0.35, -3, 7, 0], [0.48, -14, 8, 10], [0.58, -17, 24, 30], [0.64, -11, 42, 44], [0.74, 8, 60, 34], [0.84, 22, 42, 6], [0.93, 26, 12, -12]] },
  { at: 3.4, keys: [[0, 24, 16, -6], [0.09, 17, 34, 0], [0.2, 3, 36, 2], [0.3, -11, 23, 18], [0.36, -17, 22, 38], [0.46, -10, 52, 64], [0.58, 8, 80, 62], [0.7, 28, 74, 30], [0.82, 37, 46, 4], [0.92, 32, 22, -10]] },
  { at: 7, keys: [[0, 27, 20, -4], [0.07, 18, 35, 0], [0.15, 1, 34, 4], [0.23, -16, 20, 32], [0.32, -20, 40, 62], [0.42, -8, 86, 88], [0.52, 18, 112, 84], [0.62, 45, 108, 50], [0.72, 62, 88, 18], [0.82, 60, 60, 0], [0.92, 43, 32, -8]] },
]);
const FINE = 96;

/** 型を細かい表にしておく。3つの角度が、時の順に並ぶ */
const TABLES = GAITS.map(({ keys }) => {
  const n = keys.length;
  const key = (i, k) => { const q = Math.floor(i / n); const r = keys[i - q * n]; return k === 0 ? r[0] + q : r[k] * RAD; };
  const out = new Float32Array(FINE * 3);
  for (let s = 0; s < FINE; s++) {
    const c = s / FINE;
    let i = n - 1;
    while (i > 0 && key(i, 0) > c) i--;
    const [x0, x1] = [key(i, 0), key(i + 1, 0)];
    const t = (c - x0) / (x1 - x0);
    for (let k = 1; k <= 3; k++) {
      const m0 = ((key(i + 1, k) - key(i - 1, k)) / (x1 - key(i - 1, 0))) * (x1 - x0);
      const m1 = ((key(i + 2, k) - key(i, k)) / (key(i + 2, 0) - x0)) * (x1 - x0);
      out[s * 3 + k - 1] = (2 * t ** 3 - 3 * t * t + 1) * key(i, k) + (t ** 3 - 2 * t * t + t) * m0 + (-2 * t ** 3 + 3 * t * t) * key(i + 1, k) + (t ** 3 - t * t) * m1;
    }
  }
  return out;
});
const wrap = (c) => c - Math.floor(c);
function sample(table, c, k) {
  const x = wrap(c) * FINE;
  const i = Math.floor(x) % FINE;
  const a = table[i * 3 + k];
  return a + (table[((i + 1) % FINE) * 3 + k] - a) * (x - Math.floor(x));
}

/** 速さに合わせて混ぜた、腿・ひざ・足の裏の角度を out に入れる */
function gait(out, c, speed) {
  const fast = speed > GAITS[1].at ? 1 : 0;
  const [a, b] = [GAITS[fast].at, GAITS[fast + 1].at];
  const t = clamp((speed - a) / (b - a), 0, 1);
  for (let k = 0; k < 3; k++) out[k] = lerp(sample(TABLES[fast], c, k), sample(TABLES[fast + 1], c, k), t);
  return out;
}

// ---- 構え -------------------------------------------------------------------

/**
 * 止まっているときの構え。ひざをゆるめて重心を少し落とし、わずかに前へかがむ。腕は力を抜いて体の横へ下ろし、
 * 手は腰に触れない。呼吸で肩と胸がわずかに上下し、体重はゆっくり左右へ移る。
 * @param k 0〜1（歩きはじめると0へ）  @param o {low:腰の落とし方の倍率, breath, sway, front:前に出している足（1=左、-1=右、0=そろえる）}
 */
function stance(w, k, { low = 1, breath = 0, sway = 0, front = 0.35 }) {
  const put = (i, v) => { w[i] = lerp(w[i], v, k); };
  for (const m of BOTH) {
    const d = m.side;
    const load = 1 + d * sway * 0.22; // 体重の乗っている脚は、少しだけ深く曲がる
    const knee = 0.3 * low * load + breath * 0.008;
    const hip = -(0.2 * low * load) - d * front * 0.12;
    put(m.hip, hip); put(m.knee, knee); put(m.ank, -(hip + knee) - 0.05 * low);
    put(m.hipZ, d * (0.045 + 0.03 * (low - 1)) - sway * 0.03); put(m.hipY, d * 0.18);
    put(m.arm, 0.04 - d * front * 0.07 - breath * 0.012); put(m.armZ, d * (0.185 + breath * 0.012));
    put(m.el, -0.34 - 0.2 * (low - 1) - breath * 0.018 + d * sway * 0.03); put(m.fore, 0.45);
  }
  put(J.hipsX, 0.045 * low); put(J.torsoX, 0.085 * low + 0.012 - breath * 0.016); put(J.headX, -0.085 * low + breath * 0.008);
  put(J.torsoY, 0); put(J.torsoZ, sway * 0.028); put(J.hipsZ, -sway * 0.02); put(J.twist, front * 0.04);
  put(J.shrug, breath * 0.0055 - 0.004);
}

// ---- 体の各部の高さ -----------------------------------------------------------
// [どの骨に付くか, その骨から見た位置(x, y, z), 丸みの半径]。芝に触れるかもしれない所を並べる。

const SOLE = -RIG.ankle; // 足首から足の裏まで
const FOOT = Object.freeze([[0, SOLE, -0.066], [0, SOLE, 0.12], [0, SOLE + 0.012, 0.182]]); // かかと・母趾球・つま先
const EDGE = Object.freeze([...FOOT, [0.038, SOLE + 0.022, 0.1], [-0.038, SOLE + 0.022, 0.1], [0.032, SOLE + 0.03, -0.05], [-0.032, SOLE + 0.03, -0.05]]); // 倒れているときは、足の横のふちも

/** 点 p（[x, y, z]）を、X→Y→Z の順の回転（three.js の既定と同じ Rx·Ry·Rz）で回す */
function turn(p, x, y, z) {
  if (z) { const c = Math.cos(z); const s = Math.sin(z); const a = p[0] * c - p[1] * s; p[1] = p[0] * s + p[1] * c; p[0] = a; }
  if (y) { const c = Math.cos(y); const s = Math.sin(y); const a = p[0] * c + p[2] * s; p[2] = -p[0] * s + p[2] * c; p[0] = a; }
  if (x) { const c = Math.cos(x); const s = Math.sin(x); const a = p[1] * c - p[2] * s; p[2] = p[1] * s + p[2] * c; p[1] = a; }
  return p;
}
/** 蹴る動きが決める、脚のほかの関節。腕は、別に寄せている */
const UPPER = Object.freeze([J.rootX, J.rootZ, J.twist, J.hipsX, J.hipsZ, J.torsoX, J.torsoY, J.torsoZ, J.headX, J.headY]);
const TRAIL = 0.26; // 蹴ったあと、軸足の足首が腰より後ろへ残れる長さ（m）
/** turn の逆向き */
const unturn = (p, x, y, z) => turn(turn(turn(p, -x, 0, 0), 0, -y, 0), 0, 0, -z);
const at = (p, x, y, z) => { p[0] = x; p[1] = y; p[2] = z; return p; };

class Motion {
  /** @param o {foot:利き足 'R'|'L', seed:数（ひとりずつ呼吸や揺れ、喜び方をずらす）} */
  constructor({ foot = 'R', seed = 0 } = {}) {
    this.foot = foot === 'L' ? 'L' : 'R';
    this.seed = Math.abs(Math.trunc(seed)) || 0;
    this.j = new Float32Array(JOINTS);
    this.w = new Float32Array(JOINTS);
    this.calm = new Float32Array(JOINTS); // 蹴る動きに入る前と、蹴り終わったあとの姿勢
    this.leg = new Float32Array(3);
    this.p = [0, 0, 0];
    this.y = RIG.hips; // 腰の関節の、足もとからの長さ
    this.up = 0; // 全身の持ち上げ
    this.x = 0; // 全身の横のずれ（選手の左が＋）
    this.z = 0; // 全身の前後のずれ
    this.spin = 0; // ルーレットで回っている角度
    this.lift = 0; // 跳んでいる高さ
    this.hub = 0; // 傾くときの軸。0=足もと（立っているとき）、1=腰（滑る・倒れる・飛びつくとき）
    this.aside = 0; // 飛びつくときの、手をボールへ合わせる横のずれ
    this.phase = (this.seed * 1.7) % 6.28;
    this.front = (foot === 'L' ? -1 : 1) * (0.25 + ((this.seed * 37) % 10) / 25); // 立つときに少し前へ出す足。軸足が前
    this.speed = 0;
    this.push = 0; // 足もとから見た加速（m/s²）。踏み出しの前傾と、止まるときののけぞりに使う
    this.hug = 0; // ボールを胸に抱えこんでいる度合い（ボールの置き場所。footballer.js の grab）
    this.hand = 1; // 片手で投げる手。1=左、-1=右
    this.wrap = 0;
    this.struck = false; // 助走なしのキックが、いま出ているか
    this.fell = ''; // 倒れ方：'slide' | 'dive' | 'trip'
    this.air = 0; // 飛びついてから、体が伸びきったあとの秒数
    this.hover = 0; // 飛びついているときの、腰の高さ（0なら、体のいちばん低い所が芝に触れる高さ）
    this.fresh = true;
  }

  /**
   * 1コマ進める。
   * @param s {speed, stride:歩みの位相（core/gait.js）, kicked:0.3→0, kick:{foot:'R'|'L', type:'shot'|'curve'|'pass'|'lob'|'touch'|'volley', pow:0〜1}|null,
   *   strike:蹴る動きの続き {t:ボールに当たる瞬間を0とした秒, way, from, v, lift, body:{f,l,yaw} 体の置き場所}|null（core/strike.js。なければ kicked から作る）,
   *   slide:0.42→0, down:起き上がるまでの秒数, stun, dive:{k,side,z,big,reach?:体の原点から手までの横の距離(m)}, act, ready, tense:{k:0〜1, kind}（#tense）|null, joy, sad, lean, look, tilt, foot?, ball:足もとにボールがあるか}
   *   act: {kind, t:0〜1, side:±1, foot?:'R'|'L'}（kind は #act を見る）
   *   tilt: 体を横へ傾ける角度（rad。＋で選手の左手側へ倒れる）
   * @param dt 試合の中で進んだ秒数（スロー中は小さくなり、動きもゆっくりになる）
   */
  step(s, dt) {
    const w = this.w;
    w.fill(0);
    this.phase += dt;
    if (dt > 0) {
      const push = this.fresh ? 0 : clamp((s.speed - this.speed) / dt, -26, 26);
      this.push += (push - this.push) * (1 - Math.exp(-9 * dt));
      this.speed = s.speed;
    }
    let fast = 16;
    let lift = 0;
    let hub = 0;
    let hover = 0;
    this.aside *= Math.exp(-5 * dt); // 飛びついたあとの横のずれは、起き上がるまでに少しずつ戻す

    this.#run(w, s);
    const move = clamp(s.speed / 1.3, 0, 1);
    if (move < 1) stance(w, 1 - move, { breath: Math.sin(this.phase * 1.9), sway: Math.sin(this.phase * 0.62), front: this.front });
    w[J.headY] = clamp(s.look ?? 0, -0.95, 0.95) * (1 - clamp(s.speed / 7, 0, 1) * 0.35) - (w[J.torsoY] + w[J.twist]);

    // 蹴る足（この1本だけの指定 → 状態の指定 → 利き足）
    const blow = s.strike ?? (s.kicked > 0 ? { t: 0.3 - s.kicked, way: null, v: s.speed } : null);
    const foot = blow && s.kick?.foot ? s.kick.foot : s.act?.foot ?? s.foot ?? this.foot;
    const leg = foot === 'L' ? LEFT : RIGHT;
    const plant = foot === 'L' ? RIGHT : LEFT;
    this.hand = leg.side;
    this.wrap = 0;

    if (s.ready) this.#keeperReady(w, clamp(s.ready, 0, 1));
    if (s.tense && move < 1) this.#tense(w, s.tense.kind, clamp(s.tense.k, 0, 1) * (1 - move));
    if (s.joy) { const r = this.#joy(w, s); lift = r.lift; fast = r.fast; } else if (s.sad) this.#sad(w, s);
    const hit = Boolean(blow) && !blow.way && blow.t >= 0;
    const snap = hit && !this.struck; // 流れの中で蹴った、その瞬間。足がボールに当たった形へすぐに移る（当たったときの一瞬の止めも、この形で見える）
    this.struck = hit;
    if (blow) { const r = this.#strike(w, blow, s.kick, leg, plant, s.speed); fast = r.fast; hover = r.hover; }
    const a = s.act;
    this.spin = a?.kind === 'roulette' ? a.side * TAU * ease(a.t ?? 0) : 0;
    if (a) { const r = this.#act(a, w, leg, plant); if (r) { lift = r.lift ?? lift; fast = r.fast ?? fast; } }

    const diving = Boolean(s.dive && s.dive.k > 0);
    if (!diving) this.air = 0;
    if (diving) { const r = this.#dive(w, s.dive, dt); lift = r.lift; hub = r.hub; hover = r.hover; fast = 24; this.fell = s.dive.big ? 'dive' : 'trip'; } else if (s.slide > 0) { this.#slide(w, clamp(1 - s.slide / 0.42, 0, 1), leg, plant); hub = 1; fast = 24; this.fell = 'slide'; } else if (s.down > 0) { hub = this.#down(w, s.down, leg, plant); if (a?.kind === 'hold') this.#hug(w, 1); fast = 14; } else {
      if (s.stun > 0 && !a) { this.#stagger(w, s.stun); fast = 18; }
      if (!this.fell || this.hub < 0.05) this.fell = '';
    }

    // なめらかに寄せる
    const j = this.j;
    const k = this.fresh || snap ? 1 : 1 - Math.exp(-fast * dt);
    for (let i = 0; i < JOINTS; i++) j[i] += (w[i] - j[i]) * k;
    const soft = this.fresh ? 1 : 1 - Math.exp(-(fast + 6) * dt);
    this.hug += (this.wrap - this.hug) * k;
    this.lift += (lift - this.lift) * soft;
    this.hover += (hover - this.hover) * soft;
    this.hub += (hub - this.hub) * (this.fresh ? 1 : 1 - Math.exp(-fast * 1.1 * dt));
    this.#ground(s.speed * (diving || s.slide > 0 || s.down > 0 || a || blow ? 0 : 1));
    this.fresh = false;
    return this;
  }

  /** 走り。脚は型どおりに運び、腕は反対の脚と組で振る。踏み出しは前へ倒れ、止まるときは腰を落として後ろへ残る */
  #run(w, s) {
    const v = s.speed;
    const run = clamp((v - 1.5) / 5.5, 0, 1);
    const move = clamp(v / 1.3, 0, 1);
    const jog = clamp((v - 1.4) / 1.6, 0, 1); // 歩きから、ひじを曲げた走りへ
    const c = wrap(s.stride / TAU);
    const brake = clamp((-this.push - 5) / 12, 0, 1) * clamp((v - 1) / 2, 0, 1);
    const go = clamp((this.push - 4) / 14, 0, 1);
    const ball = s.ball ? clamp(v / 2, 0, 1) : 0;
    const low = 0.09 * ball + 0.16 * brake;

    w[J.hipsX] = 0.03 + 0.07 * run + 0.05 * ball + 0.06 * go; w[J.torsoX] = 0.04 + 0.08 * run + 0.08 * ball + 0.06 * go + 0.1 * brake;
    w[J.rootX] = 0.05 * run + 0.12 * go - 0.2 * brake;
    const swing = Math.cos(TAU * (c - 0.92)); // 左脚が前へ出きるころ、右腕も前へ出きる
    w[J.twist] = -swing * lerp(0.07, 0.13, run) * move; w[J.torsoY] = swing * lerp(0.14, 0.3, run) * move;
    w[J.hipsZ] = Math.sin(TAU * (c + 0.08)) * lerp(0.02, 0.045, run) * move; w[J.torsoZ] = -w[J.hipsZ] * 0.8;
    w[J.headX] = -(w[J.hipsX] + w[J.torsoX] + w[J.rootX]) * 0.8 + 0.2 * ball;

    for (const m of BOTH) {
      const d = m.side;
      gait(this.leg, c + (d > 0 ? 0 : 0.5), v);
      const thigh = this.leg[0] * move + 0.12 * low;
      const knee = Math.max(0.04, this.leg[1] * move) + low * 1.5;
      w[m.hip] = -thigh - w[J.hipsX]; // 骨盤が前へ傾いても、腿の振りは変わらない
      w[m.knee] = knee;
      w[m.ank] = this.leg[2] * move - (w[m.hip] + w[J.hipsX] + knee) - w[J.rootX];
      w[m.hipZ] = d * (0.012 + 0.06 * brake + 0.03 * ball); w[m.hipY] = d * 0.05;
      const f = -d * swing; // この腕が前にあるほど＋
      w[m.arm] = -f * lerp(lerp(0.3, 0.5, jog), 0.82, run) + 0.03 + 0.1 * jog;
      w[m.armZ] = d * (0.13 + 0.06 * jog + 0.03 * run + 0.16 * ball + 0.42 * brake);
      w[m.el] = -(lerp(0.3, 1.38, jog) + 0.18 * run) - f * lerp(0.1, 0.24, jog);
      w[m.fore] = lerp(0.35, 0.22 + 0.2 * f, jog);
    }
    // 曲がるときは内側へ倒れ、肩も先に曲がる向きへ入れる
    const lean = clamp(-(s.lean ?? 0) * 0.055, -0.34, 0.34);
    w[J.rootZ] = lean - (s.tilt ?? 0);
    w[J.torsoY] -= lean * 0.35;
    if (Math.abs(lean) > 0.05) { const m = lean > 0 ? LEFT : RIGHT; w[m.armZ] += m.side * Math.abs(lean) * 0.9; } // 外側の腕を広げて、つり合いを取る
  }

  /** 体の各部のうち、いちばん低い所の高さ（腰の関節を0としたとき）を返す */
  #reach() {
    const j = this.j;
    const p = this.p;
    const [rx, ry, rz] = [j[J.rootX], this.spin, j[J.rootZ]];
    const [hx, hy, hz] = [clamp(j[J.hipsX], -0.8, 0.8), j[J.twist], clamp(j[J.hipsZ], -0.5, 0.5)];
    const world = (r) => { turn(p, hx, hy, hz); turn(p, rx, ry, rz); return p[1] - r; };
    let low = Infinity;
    for (const m of BOTH) {
      const d = m.side;
      const [x, y, z] = [j[m.hip], j[m.hipY], j[m.hipZ]];
      const knee = Math.max(0, j[m.knee]);
      const ankle = clamp(j[m.ank], -0.55, 0.95);
      const joint = () => { p[0] += RIG.hip[0] * d; p[1] += RIG.hip[1]; p[2] += RIG.hip[2]; };
      for (const f of this.hub > 0.02 ? EDGE : FOOT) {
        at(p, f[0], f[1], f[2]); turn(p, ankle, 0, 0); p[1] -= RIG.shin; turn(p, knee, 0, 0); p[1] -= RIG.thigh; turn(p, x, y, z); joint();
        low = Math.min(low, world(0));
      }
      if (this.hub > 0.02) {
        at(p, 0, -RIG.thigh, 0); turn(p, x, y, z); joint(); low = Math.min(low, world(0.052)); // ひざ
        at(p, 0, -RIG.shin * 0.45, 0); turn(p, knee, 0, 0); p[1] -= RIG.thigh; turn(p, x, y, z); joint(); low = Math.min(low, world(0.058)); // すね
        at(p, 0, -RIG.thigh * 0.4, 0); turn(p, x, y, z); joint(); low = Math.min(low, world(0.088)); // 腿
        at(p, 0.085 * d, -0.02, -0.03); low = Math.min(low, world(0.098)); // お尻
        const [tx, ty, tz] = [clamp(j[J.torsoX], -0.8, 0.8), clamp(j[J.torsoY], -0.7, 0.7), clamp(j[J.torsoZ], -0.5, 0.5)];
        const chest = (r) => { turn(p, tx, ty, tz); p[1] += RIG.spine; return world(r); };
        const [ax, az] = [j[m.arm], d * clamp(j[m.armZ] * d, -0.42, 1.5)];
        const shoulder = () => { turn(p, ax, 0, az); p[0] += RIG.shoulder[0] * d; p[1] += RIG.shoulder[1]; p[2] += RIG.shoulder[2]; };
        at(p, 0.12 * d, 0.3, 0); low = Math.min(low, chest(0.112)); // 胸と背中
        at(p, RIG.shoulder[0] * d, RIG.shoulder[1], RIG.shoulder[2]); low = Math.min(low, chest(0.062)); // 肩
        at(p, 0, -RIG.upperArm, 0); shoulder(); low = Math.min(low, chest(0.042)); // ひじ
        at(p, 0, -RIG.hand, 0); turn(p, clamp(j[m.el], -2.35, 0), 0, 0); turn(p, 0, -d * j[m.fore], 0); p[1] -= RIG.upperArm; shoulder(); low = Math.min(low, chest(0.058)); // 手
      }
    }
    if (this.hub > 0.02) { at(p, 0, 0.16, 0.01); turn(p, j[J.headX], j[J.headY], 0); p[1] += RIG.neck[1]; turn(p, clamp(j[J.torsoX], -0.8, 0.8), clamp(j[J.torsoY], -0.7, 0.7), clamp(j[J.torsoZ], -0.5, 0.5)); p[1] += RIG.spine; low = Math.min(low, world(0.125)); }
    return low;
  }

  /** いちばん低い所が芝に触れる高さへ腰を置く。立っているときは足もとを、倒れているときは腰を軸にして傾ける */
  #ground(speed) {
    const j = this.j;
    // 走っている間は、両足が浮く瞬間がある。腰は、着いている足だけに合わせて落ちこまない
    const air = speed > 2.2 ? lerp(0.86, 0.9, clamp((speed - 2.2) / 3, 0, 1)) * clamp((speed - 2.2) / 0.6, 0, 1) : 0;
    const high = Math.max(-this.#reach(), air, this.hover);
    const p = turn(at(this.p, 0, 1, 0), j[J.rootX], this.spin, j[J.rootZ]);
    this.y = clamp(high / Math.max(0.5, p[1]), 0.05, 1.02);
    this.up = high - this.y * p[1] + this.lift;
    this.x = this.aside - p[0] * this.y * this.hub;
    this.z = -p[2] * this.y * this.hub;
  }

  /** GKの構え：腰を落として両手を前へ */
  #keeperReady(w, r) {
    const mix = (i, v) => { w[i] = lerp(w[i], v, r); };
    const b = Math.sin(this.phase * 5) * 0.03;
    for (const m of BOTH) {
      const [hip, knee] = [-0.74 - b, 1 + b * 2];
      mix(m.hip, hip); mix(m.knee, knee); mix(m.ank, -(hip + 0.12 + knee) + 0.06); mix(m.hipZ, m.side * 0.2); mix(m.hipY, m.side * 0.28);
      mix(m.arm, -0.42); mix(m.armZ, m.side * 0.42); mix(m.el, -1.02); mix(m.fore, -0.05);
    }
    mix(J.hipsX, 0.12); mix(J.torsoX, 0.34); mix(J.headX, -0.4); mix(J.twist, 0); mix(J.torsoY, 0);
  }

  /**
   * フリーキックの壁。となりと肩を寄せ、ひじを張って手で体を守り、ボールを見る。手の置き場所と背の丸め方は、選手ごとに違う
   * @param t 蹴られる直前に、跳ぶためにひざを沈める度合い
   */
  #guard(w, t) {
    const own = this.seed % 4;
    const nerve = Math.sin(this.phase * (2.4 + own * 0.3)); // じっとしていられず、小さく揺れる
    stance(w, 1, { low: 0.8 + 0.1 * own + 1.5 * t, breath: Math.sin(this.phase * 2.1) * 1.5, sway: nerve * 0.5, front: 0.2 });
    for (const m of BOTH) {
      w[m.hipZ] = -m.side * 0.012; w[m.hipY] = m.side * 0.06; // 足をそろえて、すき間を作らない
      const top = m.side === (own % 2 ? 1 : -1); // 上に重ねる手
      if (own === 3 && top) { w[m.arm] = -0.72; w[m.armZ] = m.side * 0.3; w[m.el] = -1.9; w[m.fore] = 1.05; } // 片手は胸を守る
      else { w[m.arm] = -0.2 - (top ? 0.07 : 0) - 0.05 * own; w[m.armZ] = m.side * (0.3 + 0.03 * own); w[m.el] = -0.94 - 0.05 * own; w[m.fore] = 1.16; }
    }
    w[J.shrug] = 0.012 + 0.006 * own; // 肩をすくめる
    w[J.torsoX] = 0.13 + 0.03 * own + 0.1 * t; w[J.hipsX] = 0.02 + 0.06 * t; w[J.torsoY] = (own - 1.5) * 0.05; w[J.twist] = 0; w[J.torsoZ] = 0;
    w[J.headX] = 0.02 - 0.12 * t; w[J.headY] = clamp(w[J.headY], -0.5, 0.5);
  }

  /**
   * 止まった球が蹴られるのを、立って待つ姿勢。棒立ちにせず、次に動きだせる形を作る。選手ごとに、揺れ方と体の開きが違う
   * @param kind 'box'=ゴール前で競り合う前（腰を落とし、両腕を広げて場所を取る）、'edge'=こぼれ球へ飛び出す前（前足に乗り、前へかがむ）、'watch'=蹴った球の行方を見送る
   */
  #tense(w, kind, k) {
    const own = this.seed % 5;
    const f = this.front > 0 ? 1 : -1; // 前に出す足
    const beat = this.phase * (4.6 + own * 0.35); // 細かく足を踏みかえる
    const step = Math.sin(beat);
    const sway = Math.sin(this.phase * (1.1 + own * 0.12) + own);
    const mix = (i, v) => { w[i] = lerp(w[i], v, k); };
    const box = kind === 'box';
    const watch = kind === 'watch';
    stance(w, k, { low: box ? 1.75 : watch ? 1.15 : 1.5, breath: Math.sin(this.phase * 1.9) * 1.4, sway: sway * (watch ? 0.6 : 1.5), front: f * (box ? 0.9 : watch ? 1.5 : 2.3) });
    if (!watch) for (const m of BOTH) { // かかとを交互に浮かせて、体重を左右へ移しつづける
      const up = Math.max(0, m.side * step) * k;
      w[m.hip] -= 0.1 * up; w[m.knee] += 0.2 * up; w[m.ank] += 0.16 * up;
      w[m.hipZ] += m.side * (box ? 0.09 : 0.03) * k;
    }
    for (const m of BOTH) {
      const fore = m.side === f ? 1 : -1;
      if (box) { mix(m.arm, -0.3 + fore * 0.12 * (own % 2 ? 1 : -1)); mix(m.armZ, m.side * (0.52 + 0.06 * (own % 3) + 0.03 * step)); mix(m.el, -1.02 - 0.06 * own); mix(m.fore, 0.2); }
      else if (watch) { mix(m.arm, 0.1 - fore * 0.2); mix(m.armZ, m.side * 0.36); mix(m.el, -0.72); mix(m.fore, 0.3); }
      else { mix(m.arm, 0.12 + fore * 0.34); mix(m.armZ, m.side * 0.3); mix(m.el, -0.98); mix(m.fore, 0.3); }
    }
    mix(J.torsoX, box ? 0.24 : watch ? 0.1 : 0.34); mix(J.hipsX, box ? 0.1 : watch ? 0.05 : 0.14); mix(J.headX, box ? -0.22 : watch ? -0.12 : -0.34);
    mix(J.torsoY, box ? (own - 2) * 0.09 : 0); w[J.headY] -= (box ? (own - 2) * 0.09 : 0) * k;
  }

  /**
   * 脚の角度を、足首が決めた場所へ届くように求める。腰と体の傾きを決めたあとに呼ぶ。
   * @param m 脚  @param x,y,z 足首の場所（体の置き場所から。x=左、y=高さ、z=前）  @param pitch つま先の下がり  @param out ひざとつま先を外へ向ける角度  @param hips 腰の関節の高さ
   */
  #legTo(w, m, x, y, z, pitch, out, hips) {
    const up = turn([0, 1, 0], w[J.rootX], 0, w[J.rootZ]);
    const o = turn(turn([RIG.hip[0] * m.side, RIG.hip[1], RIG.hip[2]], w[J.hipsX], w[J.twist], w[J.hipsZ]), w[J.rootX], 0, w[J.rootZ]);
    const r = hips / up[1];
    const d = unturn(unturn([x - o[0] - up[0] * r, y - o[1] - hips, z - o[2] - up[2] * r], w[J.rootX], 0, w[J.rootZ]), w[J.hipsX], w[J.twist], w[J.hipsZ]);
    const far = clamp(Math.hypot(...d), 0.24, RIG.thigh + RIG.shin - 0.004);
    const knee = Math.PI - Math.acos(clamp((RIG.thigh ** 2 + RIG.shin ** 2 - far * far) / (2 * RIG.thigh * RIG.shin), -1, 1));
    const [ky, kz] = [RIG.thigh + RIG.shin * Math.cos(knee), -RIG.shin * Math.sin(knee)];
    const turned = m.side * out;
    const aside = Math.asin(clamp((d[0] - kz * Math.sin(turned)) / Math.cos(turned) / ky, -0.8, 0.8));
    const fore = -ky * Math.sin(aside) * Math.sin(turned) + kz * Math.cos(turned);
    const swing = Math.atan2(d[2], d[1]) - Math.atan2(fore, -ky * Math.cos(aside));
    w[m.hip] = Math.atan2(Math.sin(swing), Math.cos(swing));
    w[m.hipY] = turned; w[m.hipZ] = aside; w[m.knee] = knee;
    w[m.ank] = pitch - (w[m.hip] + w[J.hipsX] + knee) - w[J.rootX];
  }

  /**
   * 蹴る。t=0 がボールに当たる瞬間。助走から踏み込み、腰が先に回り、ひざが伸びて当たり、脚は低めの弧で前へ抜けてから、ひざをたたんで降りる。
   * 両足の場所は core/strike.js が決める。kick の type と pow で、振りの大きさと形が変わる。
   * @returns {{fast:number, hover:number}} 関節を寄せる速さと、腰をこれより下げない高さ（0なら決めない）
   */
  #strike(w, s, kick, leg, plant, speed) {
    const { t } = s;
    const type = kick?.type ?? 'shot';
    const k = { way: s.way ?? null, from: s.from, v: s.v ?? 0, lift: s.lift ?? 0, type, pow: clamp(kick?.pow ?? 0.8, 0, 1) };
    const start = k.way ? -RUNUPS[k.way].dur : 0;
    // 動きだすときと、蹴り終えたあとは、ふつうの姿勢とつなぐ。走っていれば、早めに次の1歩へ移る
    const move = clamp(speed / 2.5, 0, 1);
    const on = lerp(0.42, 0.13, move);
    const over = span(on, lerp(SETTLED, 0.32, move), t);
    const calm = this.calm;
    calm.set(w);
    const d = leg.side;
    const p = plant.side;
    const inside = insideOf(type);
    const big = sizeOf(type, k.pow);
    const volley = type === 'volley' ? 1 : 0;
    const wind = k.way ? span(Math.max(start, -0.34), -0.08, t) : 1; // 助走の終わりで、後ろへためる
    const go = span(-0.05, 0.13, t); // 振り抜き
    const back = span(0.16, 0.42, t); // 足を降ろす
    const open = wind * (1 - back * 0.7);
    // 軸足の側へ倒れて、蹴り足の通り道をあける。蹴る側の腰が前へ、反対の肩が前へ出て、体がねじれる
    const lean = span(-0.16, -0.01, t) * (1 - span(0.1, 0.34, t));
    w[J.hipsX] = 0.02 + 0.05 * (1 - wind); w[J.hipsZ] = 0;
    w[J.rootX] = k.way ? lerp(0.1 * Math.sin(wind * Math.PI), type === 'lob' ? -0.1 : -0.05, span(-0.14, -0.04, t)) * (1 - back) : -0.05 * (1 - go);
    w[J.rootZ] = d * ((type === 'curve' ? 0.26 : 0.2) * lerp(0.6, 1, big) + 0.3 * volley) * lean;
    w[J.twist] = -d * lerp(-0.24, 0.34, go) * big * open; w[J.torsoY] = d * lerp(-0.3, 0.62, go) * big * open; w[J.torsoZ] = -d * 0.05 * big * open;
    w[J.torsoX] = lerp(0.12, type === 'lob' ? lerp(-0.12, 0.08, go) : lerp(0.02, 0.36, go) * big, wind) * (1 - back * 0.5);
    // 反対の腕は横へ大きく振って前へ、蹴る側の腕は後ろへ流す。両腕が体から離れるほど、振り抜いた形に見える
    const arm = (i, v) => { w[i] = lerp(calm[i], v, wind); };
    arm(plant.arm, lerp(0.16, -0.92, go) * big); arm(plant.armZ, p * lerp(1.22, 0.86, go)); arm(plant.el, lerp(-0.26, -0.62, go)); arm(plant.fore, 0.3);
    arm(leg.arm, lerp(-0.1, 0.92, go) * big); arm(leg.armZ, d * lerp(0.6, 0.72, go)); arm(leg.el, lerp(-0.72, -0.44, go)); arm(leg.fore, 0.1);
    w[J.headX] = lerp(0.3 * wind, 0.02, back); w[J.headY] = -(w[J.twist] + w[J.torsoY]) * 0.8;
    // 歩数のある助走では、終わりの2歩までは、走る形のまま腕を振る
    const into = start < -0.5 ? span(-0.42, -0.2, t) : 1;
    if (into < 1) for (const i of UPPER) w[i] = lerp(calm[i], w[i], into);

    // 両足。軸足は芝に止めたまま、体のほうを動かす
    const b = bodyAt(t, k);
    const real = s.body ?? b;
    const feet = feetAt(t, k);
    const hips = hipsAt(t, k.way);
    const put = (m, f, from, out) => {
      const [df, dl] = [f.f - from.f, f.l - from.l];
      const fwd = df * Math.cos(from.yaw) + dl * Math.sin(from.yaw);
      const side = dl * Math.cos(from.yaw) - df * Math.sin(from.yaw);
      const left = Math.max(0, -TRAIL - fwd); // 体が先へ行って、もう芝に着けていられない長さ。つま先で芝を離れ、後ろへ流れる
      this.#legTo(w, m, p * side, f.h + left * 0.5, fwd + left * 0.85, f.pitch + Math.min(0.6, left * 1.5), out, hips);
    };
    put(plant, feet.plant, real, 0.1);
    put(leg, feet.kick, b, 0.1 + 0.85 * inside * span(-0.1, -0.01, t) * (1 - span(0.02, 0.2, t)));
    if (over > 0) {
      for (let i = 0; i < JOINTS; i++) w[i] = lerp(w[i], calm[i], over);
      const step = Math.sin(over * Math.PI) * (1 - move); // 軸足を引きよせる1歩
      w[plant.hip] -= 0.34 * step; w[plant.knee] += 0.72 * step; w[plant.ank] += 0.1 * step;
    }
    return {
      fast: lerp(lerp(16, 160, k.way ? span(start, start + (start < -0.5 ? 0.2 : 0.08), t) : span(GATHER, GATHER + 0.14, t)), 16, over),
      hover: move * span(0.03, 0.12, t) * hips, // 走りながら蹴ったあとは、軸足が芝を離れても、腰が落ちこまない
    };
  }

  /**
   * スライディング。腰を芝すれすれまで落とし、体を後ろと横へ倒して、蹴り足を前へ鋭く伸ばす。
   * 軸足はひざを外へたたんで体の下へ敷き、軸足側の手を後ろの芝について支える。反対の腕は胸の高さで広げる。
   * @param t 0=滑りだし 1=止まる
   */
  #slide(w, t, leg, plant) {
    const d = leg.side; // 伸ばす足の側
    const p = plant.side; // 下になる側
    const out = span(0, 0.3, t);
    const end = span(0.72, 1, t);
    w[J.rootX] = -1.2 + 0.18 * end; w[J.rootZ] = -p * 0.4; w[J.hipsX] = 0; w[J.hipsZ] = 0; w[J.twist] = 0;
    w[J.torsoX] = 0.4 + 0.12 * end; w[J.torsoY] = -d * 0.12; w[J.torsoZ] = p * 0.1; w[J.headX] = 0.36; w[J.headY] = 0;
    w[leg.hip] = lerp(-0.7, -0.4, out) - 0.16 * end; w[leg.knee] = lerp(0.95, 0.07, out) + 0.12 * end; w[leg.ank] = lerp(0.1, 0.42, out); w[leg.hipZ] = d * 0.02; w[leg.hipY] = d * 0.12;
    w[plant.hip] = -0.62; w[plant.knee] = 2.02; w[plant.ank] = 0.72; w[plant.hipZ] = p * 0.34; w[plant.hipY] = p * 1.22;
    w[plant.arm] = 0.75; w[plant.armZ] = p * 0.94; w[plant.el] = -0.33; w[plant.fore] = -0.2; // 支える手
    w[leg.arm] = -0.72; w[leg.armZ] = d * 1.12; w[leg.el] = -0.46; w[leg.fore] = 0.1;
  }

  /** 倒れてから起き上がるまで。滑ったあとは敷いた脚で、飛びついたあとと転んだあとは手をついて、片ひざ立ちから立つ。返り値は傾きの軸 */
  #down(w, left, leg, plant) {
    const p = plant.side;
    const d = leg.side;
    const rise = 1 - clamp(left / 0.34, 0, 1);
    const up = ease(rise);
    const lie = this.fell || 'trip';
    if (lie === 'slide') this.#slide(w, 1, leg, plant);
    else if (lie === 'dive') { // 横向きに落ちて、体を丸める
      const s = Math.sign(this.j[J.rootZ]) || 1;
      w[J.rootZ] = s * 1.42; w[J.rootX] = 0; w[J.torsoX] = 0.3; w[J.hipsX] = 0.06; w[J.headX] = 0.2; w[J.torsoZ] = 0; w[J.torsoY] = 0; w[J.twist] = 0; w[J.headY] = 0;
      for (const m of BOTH) { const over = m.side === s; w[m.hip] = over ? -0.95 : -0.35; w[m.knee] = over ? 1.3 : 0.7; w[m.ank] = 0.4; w[m.hipZ] = 0; w[m.hipY] = 0; w[m.arm] = -1.35; w[m.armZ] = m.side * 0.05; w[m.el] = -0.9; w[m.fore] = 0.2; }
    } else { // つんのめって前へ倒れ、両手をつく
      w[J.rootX] = 1.34; w[J.rootZ] = 0.1 * p; w[J.hipsX] = 0; w[J.torsoX] = -0.22; w[J.headX] = -0.42; w[J.torsoY] = 0; w[J.torsoZ] = 0; w[J.twist] = 0; w[J.headY] = 0.2;
      for (const m of BOTH) { w[m.hip] = m === leg ? -0.42 : -0.05; w[m.knee] = m === leg ? 0.95 : 0.35; w[m.ank] = 0.75; w[m.hipZ] = m.side * 0.12; w[m.hipY] = m.side * 0.2; w[m.arm] = -1.25; w[m.armZ] = m.side * 0.55; w[m.el] = -1.25; w[m.fore] = 0; }
    }
    if (up <= 0) return 1;
    // 片ひざ立ち：軸足のひざを芝につき、蹴り足の裏を着いて、上体を起こす
    const to = (i, v) => { w[i] = lerp(w[i], v, up); };
    to(J.rootX, 0.16); to(J.rootZ, 0); to(J.hipsX, 0.14); to(J.torsoX, 0.42); to(J.torsoY, 0); to(J.torsoZ, 0); to(J.headX, -0.42);
    to(leg.hip, -1.42); to(leg.knee, 1.62); to(leg.ank, -0.34); to(leg.hipZ, d * 0.1); to(leg.hipY, d * 0.16);
    to(plant.hip, 0.02); to(plant.knee, 1.52); to(plant.ank, 0.1); to(plant.hipZ, p * 0.06); to(plant.hipY, p * 0.05);
    to(leg.arm, -0.72); to(leg.armZ, d * 0.2); to(leg.el, -0.9); to(leg.fore, 0.3); // 立てたひざに手を置く
    to(plant.arm, 0.1); to(plant.armZ, p * 0.36); to(plant.el, -0.5); to(plant.fore, 0.1);
    return 1 - up;
  }

  /** ぶつかられてよろける。片足を大きく踏み直し、両腕を広げてこらえる */
  #stagger(w, left) {
    const k = clamp(left / 0.16, 0, 1);
    const s = this.seed % 2 ? 1 : -1;
    const to = (i, v) => { w[i] = lerp(w[i], v, k); };
    const [a, b] = s > 0 ? [LEFT, RIGHT] : [RIGHT, LEFT];
    to(J.rootX, 0.1); to(J.rootZ, -s * 0.16); to(J.hipsX, 0.1); to(J.torsoX, 0.34); to(J.torsoZ, s * 0.16); to(J.torsoY, s * 0.22); to(J.headX, -0.2);
    to(a.hip, -0.86); to(a.knee, 0.92); to(a.ank, -0.32); to(a.hipZ, s * 0.2); to(a.hipY, s * 0.12);
    to(b.hip, 0.22); to(b.knee, 0.56); to(b.ank, 0.3); to(b.hipZ, -s * 0.12); to(b.hipY, -s * 0.1);
    for (const m of BOTH) { to(m.arm, m === a ? 0.42 : -0.5); to(m.armZ, m.side * 0.92); to(m.el, -0.72); to(m.fore, 0.1); }
  }

  /** 得点を喜ぶ。走っている間と立ち止まったときで変わり、選手ごとに違う。返り値は跳ぶ高さ */
  #joy(w, s) {
    const type = this.seed % 4;
    const beat = this.phase * 6.4;
    if (s.speed > 1.8) { // 走りながら
      if (type === 0) { // 両腕を翼のように広げ、左右へ傾きながら走る
        const bank = Math.sin(this.phase * 2.3) * 0.16;
        for (const m of BOTH) { w[m.arm] = 0.12; w[m.armZ] = m.side * (1.38 + m.side * bank); w[m.el] = -0.12; w[m.fore] = 0; }
        w[J.rootZ] += bank * 0.8; w[J.torsoX] = 0.14; w[J.headX] = -0.24;
      } else if (type === 1) { // 人さし指を立てるように、右腕を高く上げる
        w[J.armR] = -2.75; w[J.armRz] = -0.2 + Math.sin(beat) * 0.08; w[J.elR] = -0.22; w[J.foreR] = 0; w[J.headX] = -0.3;
      } else { // 両こぶしを上げて走る
        for (const m of BOTH) { w[m.arm] = -2.35 + m.side * Math.sin(beat) * 0.14; w[m.armZ] = m.side * 0.42; w[m.el] = -0.62; w[m.fore] = 0; }
        w[J.headX] = -0.28; w[J.torsoX] = 0.02;
      }
      return { lift: 0, fast: 16 };
    }
    // その場で。ひざを使って踏み切り、着地でも沈む
    const c = wrap(beat / TAU + 0.1);
    const jump = c < 0.46 ? Math.sin((c / 0.46) * Math.PI) : 0;
    const dip = c >= 0.46 ? Math.sin(((c - 0.46) / 0.54) * Math.PI) : 0;
    for (const m of BOTH) {
      const knee = 0.14 + 0.62 * dip + 0.42 * jump * (m.side > 0 ? 1 : 0.55);
      const hip = -knee * 0.5 - 0.02;
      w[m.hip] = hip; w[m.knee] = knee; w[m.ank] = -(hip + knee) + 0.62 * jump; w[m.hipZ] = m.side * 0.07; w[m.hipY] = m.side * 0.14;
      if (type === 2) { w[m.arm] = m.side < 0 ? lerp(-0.5, -2.7, jump) : 0.3; w[m.armZ] = m.side * (m.side < 0 ? 0.16 : 0.34); w[m.el] = m.side < 0 ? lerp(-1.95, -0.5, jump) : -1.25; w[m.fore] = 0.1; } else { w[m.arm] = lerp(-2.28, -2.78, jump) + m.side * 0.05; w[m.armZ] = m.side * lerp(0.42, 0.24, jump); w[m.el] = lerp(-0.8, -0.24, jump); w[m.fore] = 0; }
    }
    w[J.hipsX] = 0.03; w[J.torsoX] = lerp(-0.08, 0.16, dip); w[J.headX] = -0.22; w[J.twist] = 0; w[J.torsoY] = 0; w[J.torsoZ] = 0;
    return { lift: jump * 0.24, fast: 20 };
  }

  /** 失点や敗戦。歩いている間は肩を落とし、立ち止まると、両手を腰に当てるか、ひざに手をつく */
  #sad(w, s) {
    w[J.headX] = 0.42; w[J.torsoX] = 0.2; w[J.hipsX] = 0.04; w[J.shrug] = -0.014;
    if (s.speed > 0.6) { for (const m of BOTH) { w[m.arm] *= 0.5; w[m.armZ] = m.side * 0.14; w[m.el] = -0.24; } return; }
    if (this.seed % 3 === 0) { // ひざに手をつく
      w[J.hipsX] = 0.5; w[J.torsoX] = 0.46; w[J.headX] = 0.14;
      for (const m of BOTH) { w[m.hip] = -0.92; w[m.knee] = 0.52; w[m.ank] = -0.1; w[m.hipZ] = m.side * 0.12; w[m.hipY] = m.side * 0.12; w[m.arm] = -0.98; w[m.armZ] = m.side * 0.12; w[m.el] = -0.34; w[m.fore] = 0.1; }
    } else for (const m of BOTH) { w[m.arm] = 0.42; w[m.armZ] = m.side * 0.72; w[m.el] = -1.5; w[m.fore] = 1.02; } // 腰に手
  }

  /** GKの飛びつき。脚で蹴って伸び上がり、手がボールの高さへ届く。伸びきったあとは、肩から落ちて横たわる */
  #dive(w, d, dt) {
    const k = clamp(d.k, 0, 1);
    const s = d.side;
    w[J.twist] = 0; w[J.torsoY] = 0; w[J.torsoZ] = 0; w[J.hipsZ] = 0; w[J.hipsX] = 0; w[J.rootX] = 0; w[J.headY] = 0;
    const z = clamp(d.z ?? 1, 0.1, 2.5);
    const [near, far] = s > 0 ? [LEFT, RIGHT] : [RIGHT, LEFT]; // near=飛ぶ側
    if (d.big) {
      if (k >= 1) this.air += dt;
      const p = leapPose({ k, z, reach: d.reach ?? 0.25 }, this.air); // 腰の位置と体の傾きは、止めたかどうかの判定と同じ式
      const { e, fall } = p;
      w[J.rootZ] = -s * p.turn;
      for (const m of BOTH) { w[m.arm] = lerp(-1.5, -2.88, e); w[m.armZ] = m.side * lerp(0.2, 0.06, e); w[m.el] = lerp(-0.9, -0.1, e) - 0.3 * fall; w[m.fore] = 0.1; }
      // 蹴った脚は伸びて残り、上の脚はひざを引きつける
      w[near.hip] = lerp(-0.7, 0.16, e); w[near.knee] = lerp(1.05, 0.2, e) + 0.3 * fall; w[near.ank] = lerp(-0.2, 0.7, e);
      w[far.hip] = lerp(-0.5, -0.92, e); w[far.knee] = lerp(0.9, 1.28, e); w[far.ank] = 0.45; w[far.hipZ] = far.side * 0.06; w[near.hipZ] = near.side * 0.04;
      w[J.torsoX] = lerp(0.25, -0.04, e) + 0.2 * fall; w[J.headX] = -0.2 * e; w[J.torsoZ] = s * 0.12 * e;
      this.aside = s * p.x;
      return { lift: 0, hover: p.y, hub: ease(k * 1.4) };
    }
    const up = clamp(z / 2.2, 0, 1);
    const tip = k * (d.lean ?? 1); // 正面の球なら、傾かずに受ける
    w[J.rootZ] = -s * 0.2 * tip; w[near.hipZ] = near.side * 0.3 * tip;
    if (up < 0.3) { // 足もとの球は、片ひざを落として両手ですくう
      w[near.hip] = -1.5; w[near.knee] = 1.75; w[near.ank] = -0.25; w[far.hip] = -0.35; w[far.knee] = 1.75; w[far.ank] = 0.35; w[far.hipY] = far.side * 0.3;
      w[J.hipsX] = 0.3; w[J.torsoX] = 0.66; w[J.headX] = -0.1;
      for (const m of BOTH) { w[m.arm] = -0.78; w[m.armZ] = m.side * 0.02; w[m.el] = -0.3; w[m.fore] = 0.1; }
      return { lift: 0, hub: 0, hover: 0 };
    }
    const high = overhead(z);
    for (const m of BOTH) { w[m.arm] = lerp(-1.02, -2.82, high); w[m.armZ] = m.side * 0.06; w[m.el] = lerp(-0.85, -0.3, high); w[m.fore] = 0.15; w[m.hip] = -0.36 * (1 - high); w[m.knee] = 0.6 * (1 - high) + 0.1; w[m.ank] = -0.26 * (1 - high) + 0.4 * high; }
    w[J.torsoX] = 0.16 * (1 - high); w[J.headX] = -0.25 * high;
    return { lift: jumpUp(k, z), hub: 0, hover: 0 };
  }

  /** 両腕でボールを胸に抱える */
  #hug(w, k) {
    this.wrap = k;
    for (const m of BOTH) { w[m.arm] = lerp(w[m.arm], -0.42, k); w[m.armZ] = lerp(w[m.armZ], -m.side * 0.04, k); w[m.el] = lerp(w[m.el], -1.48, k); w[m.fore] = lerp(w[m.fore], 0.24, k); }
  }

  #act(a, w, leg, plant) {
    const t = clamp(a.t ?? 0, 0, 1);
    const side = a.side || 1;
    const d = leg.side;
    const arms = (f) => { for (const m of BOTH) f(m, m.side); };
    const hop = Math.sin(t * Math.PI); // 真ん中で1になる山
    w[J.foreL] = 0; w[J.foreR] = 0; // 前腕の向きは、力を抜いた構えのときだけ付ける
    switch (a.kind) {
      case 'aim': { // 蹴る前。t=0 は構え、t=1 は蹴り足を引ききったところ
        const k = ease(t);
        const to = (i, v) => { w[i] = lerp(w[i], v, k); };
        stance(w, 1, { low: 1.55, breath: Math.sin(this.phase * 1.9), sway: Math.sin(this.phase * 0.62) * 0.7, front: plant.side * 1.5 });
        // 助走の前：軸足に体重を乗せ、蹴り足のかかとを浮かせて、肩とひじの力を抜く
        w[plant.hip] -= 0.1; w[plant.knee] += 0.12; w[plant.ank] -= 0.03; w[leg.hip] += 0.1; w[leg.knee] += 0.2; w[leg.ank] += 0.16;
        w[J.torsoX] += 0.11; w[J.torsoY] = -d * 0.2; w[J.torsoZ] += d * 0.05; w[J.hipsZ] += d * 0.05;
        w[leg.arm] = 0.42 + Math.sin(this.phase * 1.9) * 0.03; w[leg.armZ] = d * 0.52; w[leg.el] = -0.86; w[leg.fore] = 0.22;
        w[plant.arm] = -0.3 - Math.sin(this.phase * 1.9) * 0.025; w[plant.armZ] = plant.side * 0.46; w[plant.el] = -0.84; w[plant.fore] = 0.26;
        w[J.headX] = 0.02; w[J.headY] = d * 0.06; // 目線は、足もとのボールとゴールの間
        to(plant.hip, -0.24); to(plant.knee, 0.46); to(plant.ank, -0.32); to(plant.hipZ, plant.side * 0.06); to(plant.hipY, plant.side * 0.1);
        to(leg.hip, 0.46); to(leg.knee, 1.42); to(leg.ank, 0.55); to(leg.hipZ, d * 0.05); to(leg.hipY, d * 0.16);
        to(J.hipsX, 0.05); to(J.torsoX, 0.12); to(J.torsoY, -d * 0.3); to(J.twist, d * 0.24); to(J.rootZ, d * 0.08);
        to(plant.arm, -0.5); to(plant.armZ, plant.side * 0.92); to(plant.el, -0.42); to(plant.fore, 0.1);
        to(leg.arm, 0.3); to(leg.armZ, d * 0.46); to(leg.el, -0.7); to(leg.fore, 0.1);
        to(J.headX, 0.16); to(J.headY, d * 0.05);
        return { fast: 13 };
      }
      case 'poise': { // 止まった球を蹴る前。軸足を前に立ち、大きく息をしながら、ボールとゴールを代わる代わる見る。t で、歩いてきた形から移る。goal は、体の正面からゴールへの向き（rad）
        const breath = Math.sin(this.phase * 2);
        stance(w, t, { low: 0.9, breath: breath * 1.9, sway: Math.sin(this.phase * 0.8) * 0.9, front: plant.side * 1.35 });
        const c = (this.phase * 0.34 + this.seed * 0.37) % 1;
        const up = span(0.5, 0.6, c) * (1 - span(0.9, 1, c)); // 1=ゴールを見ている
        const rock = Math.sin(this.phase * 1.25) * 0.5 + 0.5; // 蹴り足のかかとを、軽く浮かせては下ろす
        w[leg.hip] += 0.1 * t * rock; w[leg.knee] += 0.2 * t * rock; w[leg.ank] += 0.14 * t * rock;
        w[J.torsoX] += 0.03 * t; w[J.torsoY] += lerp(0, (a.goal ?? 0) * 0.25, up) * t;
        w[J.headX] = lerp(w[J.headX], lerp(0.24, -0.04, up), t); w[J.headY] = lerp(w[J.headY], clamp(a.goal ?? 0, -0.95, 0.95), up * t);
        arms((m, s) => { const f = m === leg ? 1 : -1; w[m.arm] += 0.05 * f * t; w[m.armZ] += s * 0.09 * t; w[m.el] -= 0.16 * t; });
        return { fast: 11 };
      }
      case 'trap': // ファーストタッチ。触る足を差し出して、当たる瞬間に引く
        w[leg.hip] = -0.3 - 0.34 * hop; w[leg.knee] = 0.42 + 0.22 * hop; w[leg.hipY] = d * (0.2 + 0.7 * hop); w[leg.hipZ] = d * (0.08 + 0.26 * hop); w[leg.ank] = -0.12;
        w[plant.hip] = -0.3; w[plant.knee] = 0.56; w[plant.ank] = -0.3; w[plant.hipZ] = plant.side * 0.05; w[plant.hipY] = plant.side * 0.15;
        w[J.hipsX] = 0.08; w[J.torsoX] = 0.16; w[J.headX] = 0.22; w[J.rootZ] = d * 0.07 * hop; w[J.twist] = 0; w[J.torsoY] = 0;
        arms((m, s) => { w[m.arm] = -0.1; w[m.armZ] = s * 0.5; w[m.el] = -0.66; w[m.fore] = 0.2; });
        return { fast: 24 };
      case 'throw': { // スローイン：両手で頭の上。前後に足を開く。t=0 は構え（わずかに前後へ揺れて間を計る）、0 より大きいと、投げたあと腕を前へ振りおろし、後ろのかかとを浮かせて前の足へ乗る
        const go = span(0, 0.34, t);
        const end = span(0.5, 1, t);
        const rock = Math.sin(this.phase * 2.2) * 0.035 * (1 - go);
        arms((m, s) => { w[m.arm] = lerp(lerp(-2.72, -1.5, go), -0.5, end); w[m.armZ] = -s * lerp(0.1, 0.02, go); w[m.el] = lerp(lerp(-0.85, -0.16, go), -0.5, end); w[m.fore] = lerp(0, 0.3, go); });
        w[J.rootX] = rock + 0.09 * go * (1 - end); w[J.hipsX] = lerp(-0.04, 0.12, go) * (1 - end * 0.6); w[J.torsoX] = lerp(-0.18, 0.4, go) * (1 - end * 0.7); w[J.headX] = lerp(0.1, -0.28, go) * (1 - end * 0.6);
        w[J.hipL] = lerp(-0.32, -0.46, go); w[J.kneeL] = lerp(0.26, 0.5, go); w[J.ankL] = lerp(0.06, -0.02, go); w[J.hipR] = lerp(0.24, 0.34, go); w[J.kneeR] = lerp(0.3, 0.42, go); w[J.ankR] = lerp(0.12, 0.5, go);
        return { fast: t > 0 ? 44 : 12 };
      }
      case 'hold': // GKがボールを胸に抱える
        this.#hug(w, 1);
        w[J.torsoX] = 0.14;
        return { fast: 14 };
      case 'claim': case 'punch': { // 高い球へ。t=0 で踏み切り、0.5 が手に当たる瞬間、1 で着地。片ひざを上げて体を守る。つかんだら胸へ引きこみ、はじくときは両こぶしを突き出す
        const rise = ease(t * 2);
        const land = ease((t - 0.5) * 2);
        const fist = a.kind === 'punch';
        w[J.hipsX] = 0; w[J.rootX] = 0; w[J.twist] = 0; w[J.torsoY] = 0; w[J.torsoZ] = 0;
        w[J.torsoX] = lerp(lerp(0.3, -0.1, rise), 0.16, land); w[J.headX] = lerp(lerp(-0.3, -0.5, rise), -0.05, land);
        arms((m, s) => { w[m.arm] = lerp(-1.2, fist ? -2.35 : -2.86, rise); w[m.armZ] = s * lerp(0.2, fist ? -0.02 : 0.05, rise); w[m.el] = lerp(-1.1, fist ? -0.12 : -0.28, rise); w[m.fore] = 0.12; });
        if (fist) { arms((m) => { w[m.arm] = lerp(w[m.arm], -1.25, land); w[m.el] = lerp(w[m.el], -0.5, land); }); } else this.#hug(w, land);
        w[plant.hip] = lerp(lerp(-0.66, 0.1, rise), -0.4, land); w[plant.knee] = lerp(lerp(1.1, 0.12, rise), 0.74, land); w[plant.ank] = lerp(lerp(-0.42, 0.7, rise), -0.32, land); w[plant.hipZ] = plant.side * 0.06;
        w[leg.hip] = lerp(lerp(-0.66, -1.42, rise), -0.5, land); w[leg.knee] = lerp(lerp(1.1, 1.5, rise), 0.82, land); w[leg.ank] = lerp(0.1, -0.3, land); w[leg.hipZ] = d * 0.08; w[leg.hipY] = d * 0.16;
        return { lift: 0.5 * Math.sin(clamp((t - 0.14) / 0.72, 0, 1) * Math.PI), fast: 24 };
      }
      case 'spread': { // 1対1の面づくり。片ひざを落とし、もう片方の足を横へ張り、両腕を下から広げて大きく見せる。side は足を張る側（左＋）
        const k = ease(t);
        const [m, o] = side > 0 ? [LEFT, RIGHT] : [RIGHT, LEFT];
        const to = (i, v) => { w[i] = lerp(w[i], v, k); };
        to(m.hip, -1.42); to(m.hipZ, m.side * 0.46); to(m.hipY, m.side * 0.42); to(m.knee, 1.06); to(m.ank, 0.32);
        to(o.hip, -0.2); to(o.hipZ, o.side * 0.26); to(o.hipY, o.side * 0.16); to(o.knee, 1.72); to(o.ank, 0.62);
        to(J.hipsX, 0.04); to(J.torsoX, 0.26); to(J.torsoY, 0); to(J.torsoZ, 0); to(J.twist, 0); to(J.rootX, 0); to(J.rootZ, 0); to(J.headX, -0.16); to(J.headY, 0);
        for (const q of BOTH) { to(q.arm, -0.36); to(q.armZ, q.side * 1.02); to(q.el, -0.34); to(q.fore, -0.1); }
        return { fast: 26 };
      }
      case 'overarm': { // 片手で遠くへ投げる。t=0.5 が手を離れる瞬間。後ろの足から前の足へ乗りながら、肩を入れかえて振りおろす
        const back = ease(t * 2.4);
        const go = span(0.36, 0.56, t);
        const end = span(0.56, 1, t);
        w[J.rootX] = lerp(-0.08, 0.12, go); w[J.hipsX] = 0.02; w[J.torsoX] = lerp(-0.12, 0.36, go) * back; w[J.headX] = lerp(0, -0.2, go);
        w[J.twist] = d * lerp(0.26, -0.18, go) * back; w[J.torsoY] = d * lerp(0.52, -0.46, go) * back; w[J.torsoZ] = 0; w[J.headY] = -(w[J.twist] + w[J.torsoY]) * 0.9;
        w[leg.arm] = lerp(lerp(-1.5, -2.15, back), lerp(-2.6, -0.7, end), go); w[leg.armZ] = d * lerp(lerp(0.5, 1.2, back), lerp(0.42, -0.12, end), go); w[leg.el] = lerp(-1.25, lerp(-0.22, -0.4, end), go); w[leg.fore] = 0;
        w[plant.arm] = lerp(-1.42 * back, 0.32, go); w[plant.armZ] = plant.side * lerp(0.2, 0.42, go); w[plant.el] = lerp(-0.18, -1.35, go); w[plant.fore] = 0.1;
        w[plant.hip] = lerp(-0.62, -0.5, go); w[plant.knee] = lerp(0.42, 0.5, go); w[plant.ank] = 0.02; w[plant.hipZ] = plant.side * 0.08; w[plant.hipY] = plant.side * 0.12;
        w[leg.hip] = lerp(0.24, 0.34, go) - 0.3 * end; w[leg.knee] = lerp(0.36, 0.62, go) + 0.2 * end; w[leg.ank] = lerp(-0.1, 0.42, go); w[leg.hipZ] = d * 0.1; w[leg.hipY] = d * 0.5;
        return { fast: 30 };
      }
      case 'bowl': { // 下手で転がす。深く踏みこみ、芝すれすれで手を離す
        const back = ease(t * 2.4);
        const go = span(0.32, 0.54, t);
        const end = span(0.6, 1, t);
        w[J.rootX] = 0; w[J.hipsX] = 0.3 * back; w[J.torsoX] = lerp(0.42, 0.66, go) * back; w[J.torsoY] = d * lerp(0.34, -0.3, go) * back; w[J.torsoZ] = 0; w[J.twist] = 0; w[J.headX] = -0.5 * back; w[J.headY] = -w[J.torsoY] * 0.8;
        w[leg.arm] = lerp(0.95 * back, lerp(-0.62, -1.3, end), go); w[leg.armZ] = d * 0.16; w[leg.el] = -0.14; w[leg.fore] = 0;
        w[plant.arm] = lerp(-0.5, 0.2, go); w[plant.armZ] = plant.side * 0.62; w[plant.el] = -0.5; w[plant.fore] = 0.1;
        w[plant.hip] = -1.18 * back; w[plant.knee] = 1.14 * back + 0.1; w[plant.ank] = -0.32 * back; w[plant.hipZ] = plant.side * 0.08; w[plant.hipY] = plant.side * 0.1;
        w[leg.hip] = 0.12 * back; w[leg.knee] = lerp(0.9, 1.24, go) * back; w[leg.ank] = 0.5 * back; w[leg.hipZ] = d * 0.1; w[leg.hipY] = d * 0.2;
        return { fast: 28 };
      }
      case 'punt': { // 両手でボールを前へ差しだし、落としながら蹴り足を引く。蹴る瞬間からは #strike の形へつながる
        const k = ease(t * 2);
        const drop = span(0.24, 0.5, t);
        arms((m, s) => { w[m.arm] = lerp(-0.62, -1.02, k) + 0.5 * drop * (m === leg ? 1 : 0); w[m.armZ] = s * (0.02 + 0.6 * drop); w[m.el] = lerp(-1.5, -0.42, k); w[m.fore] = lerp(0.45, 0.12, k); });
        w[J.hipsX] = 0.04; w[J.torsoX] = 0.2 * k; w[J.headX] = 0.3; w[J.twist] = d * 0.18 * drop; w[J.torsoY] = d * 0.16 * drop; w[J.rootX] = 0.04;
        w[plant.hip] = -0.4 * k; w[plant.knee] = 0.5 * k + 0.06; w[plant.ank] = -0.14 * k; w[plant.hipZ] = plant.side * 0.05;
        w[leg.hip] = lerp(-0.1, 0.5, drop); w[leg.knee] = lerp(0.3, 1.36, drop); w[leg.ank] = lerp(0, 0.5, drop); w[leg.hipZ] = d * 0.08;
        return { fast: 28 };
      }
      case 'leap': // ヘディングの踏み切り。沈んでから伸び上がり、上体を弓なりに反らす
        w[J.hipsX] = 0; w[J.torsoX] = lerp(0.2, -0.3, t); w[J.headX] = lerp(-0.3, -0.36, t); w[J.rootX] = 0; w[J.twist] = 0; w[J.torsoY] = 0;
        arms((m, s) => { w[m.arm] = lerp(0.35, -0.9, t); w[m.armZ] = s * lerp(0.4, 0.8, t); w[m.el] = -0.95; });
        for (const m of BOTH) { const k = m === leg ? 1 : 0.55; w[m.hip] = lerp(-0.62, 0.24 * k, t); w[m.knee] = lerp(1.05, 0.85 * k, t); w[m.ank] = lerp(-0.4, 0.6, t); w[m.hipZ] = m.side * 0.05; }
        return { lift: 0.36 * ease((t - 0.25) / 0.75), fast: 22 };
      case 'head': { // ヘディング。t=0 が額に当たる瞬間。腹を折って、額で前へたたく
        const hit = span(0, 0.35, t);
        const land = span(0.45, 1, t);
        w[J.rootX] = 0; w[J.hipsX] = 0.08 * hit; w[J.torsoX] = lerp(lerp(0.02, 0.5, hit), 0.24, land); w[J.headX] = lerp(lerp(0.02, 0.4, hit), 0, land); w[J.twist] = 0; w[J.torsoY] = 0;
        arms((m, s) => { w[m.arm] = lerp(-0.6, 0.32, hit); w[m.armZ] = s * lerp(0.9, 0.62, hit); w[m.el] = -1.05; w[m.fore] = 0.1; });
        for (const m of BOTH) { const k = m === leg ? 1 : 0.6; w[m.hip] = lerp(lerp(0.16 * k, -0.34 * k, hit), -0.4, land); w[m.knee] = lerp(0.72 * k, 0.72, land); w[m.ank] = lerp(0.55, -0.3, land); w[m.hipZ] = m.side * 0.05; }
        return { lift: 0.36 * Math.cos(Math.min(1, t * 1.15) * Math.PI * 0.5), fast: 26 };
      }
      case 'guard': this.#guard(w, t); return { fast: 15 };
      case 'jump': case 'wall': { // 壁：手で守ったまま、そろって真上へ跳ぶ。ひざの曲げ方と、足先の伸び方は、選手ごとに少し違う
        const own = this.seed % 4;
        const land = span(0.72, 1, t); // 着地で、ひざを使う
        this.#guard(w, 0);
        for (const m of BOTH) {
          const tuck = (0.34 + own * 0.09 + (m.side > 0 ? 0.1 : 0) * (own % 2)) * hop;
          const knee = 0.1 + tuck + 0.5 * land;
          w[m.knee] = knee; w[m.hip] = -0.08 - 0.12 * hop - 0.3 * land; w[m.ank] = lerp(0.1 + 0.66 * hop, -knee - w[m.hip], land); w[m.hipZ] = m.side * 0.02; w[m.hipY] = m.side * 0.06;
        }
        w[J.hipsX] = 0.02; w[J.torsoX] = 0.06 + 0.14 * land - 0.06 * hop; w[J.headX] = lerp(-0.06, 0.1, hop);
        return { lift: a.kind === 'jump' ? hop * 0.4 : 0, fast: 24 };
      }
      case 'marshal': { // GKが、フリーキックの壁をそろえる。side のほうへ腕を伸ばし、手首を返しながら、もっと寄れと指す
        const [m, o] = side > 0 ? [LEFT, RIGHT] : [RIGHT, LEFT];
        const wave = Math.sin(this.phase * 7.4) * 0.5 + 0.5;
        stance(w, 1, { low: 1.2, breath: Math.sin(this.phase * 2.6) * 1.6, sway: m.side * 0.7, front: m.side * 0.8 });
        w[m.arm] = -0.86 - 0.16 * wave; w[m.armZ] = m.side * (0.66 + 0.16 * wave); w[m.el] = -0.18 - 0.3 * wave; w[m.fore] = 0;
        w[o.arm] = -0.98; w[o.armZ] = o.side * 0.24; w[o.el] = -2.2; w[o.fore] = 0.62; // もう片方の手は、口もとで声を通す
        w[J.torsoY] = m.side * 0.2; w[J.torsoX] = 0.14; w[J.headY] = m.side * 0.22 - w[J.torsoY]; w[J.headX] = -0.06;
        return { fast: 13 };
      }
      case 'loom': { // PKを待つGK。両腕を大きく広げて体を大きく見せ、つま先で左右へ揺れながら間を計る。t で、蹴られる直前の低い構えへ移る
        const swing = Math.sin(this.phase * 3.1);
        const beat = Math.abs(Math.sin(this.phase * 6.2));
        for (const m of BOTH) {
          const on = m.side * swing;
          const knee = lerp(0.62 + 0.18 * on, 1.02, t);
          const hip = lerp(-0.42 - 0.1 * on, -0.76, t);
          w[m.hip] = hip; w[m.knee] = knee; w[m.ank] = -(hip + 0.1 + knee) + 0.1 * (1 - t) * beat; w[m.hipZ] = m.side * 0.23; w[m.hipY] = m.side * 0.3;
          w[m.arm] = lerp(-0.18 - 0.1 * beat, -0.46, t); w[m.armZ] = m.side * lerp(1.32 + 0.12 * on, 0.66, t); w[m.el] = lerp(-0.5, -0.86, t); w[m.fore] = -0.1;
        }
        w[J.rootZ] = -swing * 0.05 * (1 - t); w[J.hipsX] = 0.1; w[J.torsoX] = lerp(0.16, 0.36, t); w[J.torsoY] = 0; w[J.twist] = 0; w[J.headX] = lerp(-0.2, -0.42, t); w[J.headY] = 0;
        return { fast: 17 };
      }
      case 'block': { // シュートを止めにいく。片足を大きく伸ばし、腕は体の後ろへ引いて、顔をそむけながら体を張る。side は伸ばす足（左＋）
        const k = ease(t);
        const [m, o] = side > 0 ? [LEFT, RIGHT] : [RIGHT, LEFT];
        const to = (i, v) => { w[i] = lerp(w[i], v, k); };
        to(m.hip, -0.62); to(m.hipZ, m.side * 0.74); to(m.hipY, m.side * 0.42); to(m.knee, 0.16); to(m.ank, -0.1);
        to(o.hip, -0.86); to(o.hipZ, o.side * 0.2); to(o.hipY, o.side * 0.3); to(o.knee, 1.42); to(o.ank, -0.5);
        to(J.hipsX, 0.08); to(J.torsoX, 0.3); to(J.torsoY, -m.side * 0.3); to(J.torsoZ, -m.side * 0.2); to(J.twist, 0); to(J.rootZ, -m.side * 0.1); to(J.headX, 0.12); to(J.headY, -m.side * 0.42);
        for (const a_ of BOTH) { to(a_.arm, 0.62); to(a_.armZ, a_.side * 0.34); to(a_.el, -0.95); to(a_.fore, 0.7); }
        return { fast: 24 };
      }
      case 'hurdle': { // 滑りこみを跳びこす。前のひざを引き上げ、後ろの足をたたみ、両腕を広げてつり合いを取る
        const k = ease(t);
        const to = (i, v) => { w[i] = lerp(w[i], v, k); };
        to(leg.hip, -1.12); to(leg.knee, 1.46); to(leg.ank, 0.3); to(leg.hipZ, d * 0.16);
        to(plant.hip, 0.26); to(plant.knee, 1.36); to(plant.ank, 0.62); to(plant.hipZ, plant.side * 0.14);
        to(J.hipsX, 0.1); to(J.torsoX, 0.26); to(J.torsoZ, -d * 0.1); to(J.headX, 0.2); to(J.twist, 0);
        to(leg.arm, 0.5); to(leg.armZ, d * 0.98); to(leg.el, -0.7); to(plant.arm, -0.72); to(plant.armZ, plant.side * 0.82); to(plant.el, -0.86);
        return { lift: 0.3 * k, fast: 24 };
      }
      case 'scissors': { // ボールの上を内から外へまたぎ、体重をその足へ落とす
        const [m, o] = side > 0 ? [LEFT, RIGHT] : [RIGHT, LEFT];
        const over = Math.sin(clamp(t / 0.6, 0, 1) * Math.PI); // またぐ足が浮いている間
        const wide = ease(t / 0.6);
        w[m.hip] = -0.5 - 0.42 * over; w[m.hipZ] = m.side * lerp(-0.16, 0.42, wide); w[m.knee] = 0.62 + 0.4 * over; w[m.hipY] = m.side * lerp(-0.2, 0.3, wide); w[m.ank] = -(w[m.hip] + w[m.knee] + 0.08) + 0.25 * over;
        w[o.hip] = -0.42; w[o.knee] = 0.78; w[o.ank] = -0.42; w[o.hipZ] = o.side * 0.12; w[o.hipY] = o.side * 0.15;
        w[J.hipsX] = 0.08; w[J.torsoX] = 0.24; w[J.rootZ] = -m.side * lerp(-0.06, 0.2, wide); w[J.torsoZ] = m.side * 0.1 * wide; w[J.torsoY] = m.side * lerp(-0.24, 0.2, wide); w[J.twist] = 0; w[J.headX] = 0;
        arms((n, s) => { w[n.arm] = n === m ? 0.3 : -0.3; w[n.armZ] = s * 0.78; w[n.el] = -0.7; });
        return { fast: 28 };
      }
      case 'doubletouch': { // 片足で横へ出し、もう片足で前へ運ぶ。体ごと横へずれる
        const [m, o] = side > 0 ? [LEFT, RIGHT] : [RIGHT, LEFT]; // m=抜ける側の足
        w[J.rootZ] = -side * 0.3 * hop; w[J.hipsX] = 0.1; w[J.torsoX] = 0.24; w[J.torsoZ] = side * 0.16 * hop; w[J.torsoY] = side * 0.2 * hop; w[J.twist] = 0; w[J.headX] = 0.04;
        w[o.hip] = lerp(-0.62, -0.3, t); w[o.knee] = lerp(0.6, 0.9, t); w[o.hipZ] = o.side * lerp(0.3, -0.18, ease(t * 1.4)); w[o.hipY] = o.side * 0.6 * (1 - t); w[o.ank] = -0.1;
        w[m.hip] = lerp(-0.34, -0.72, t); w[m.knee] = lerp(0.92, 0.62, t); w[m.hipZ] = m.side * lerp(0.1, 0.36, hop); w[m.hipY] = m.side * 0.5 * t; w[m.ank] = -(w[m.hip] + w[m.knee] + 0.1);
        arms((n, s) => { w[n.arm] = n === m ? 0.3 : -0.3; w[n.armZ] = s * 0.76; w[n.el] = -0.7; });
        return { fast: 28 };
      }
      case 'elastico': { // 外へ見せて、足首を返して内へ。体は先に外、すぐ逆へ傾く
        const out = Math.sin(clamp(t / 0.45, 0, 1) * Math.PI);
        const cut = ease((t - 0.4) / 0.6);
        const [m, o] = side > 0 ? [RIGHT, LEFT] : [LEFT, RIGHT]; // m=抜ける側と反対の、ボールを触る足
        w[m.hip] = -0.6; w[m.knee] = 0.66; w[m.hipZ] = m.side * (0.06 + 0.4 * out - 0.3 * cut); w[m.hipY] = m.side * (0.75 * cut - 0.4 * out); w[m.ank] = 0.02;
        w[o.hip] = -0.4; w[o.knee] = 0.8; w[o.ank] = -0.46; w[o.hipZ] = o.side * 0.1; w[o.hipY] = o.side * 0.12;
        w[J.rootZ] = side * out * 0.16 - side * Math.sin(cut * Math.PI) * 0.26; w[J.torsoZ] = -side * out * 0.14 + side * cut * 0.14;
        w[J.torsoY] = -side * out * 0.28 + side * cut * 0.32; w[J.twist] = 0; w[J.hipsX] = 0.08; w[J.torsoX] = 0.24; w[J.headX] = 0.06;
        arms((n, s) => { w[n.arm] = n === m ? 0.25 : -0.25; w[n.armZ] = s * 0.82; w[n.el] = -0.66; });
        return { fast: 30 };
      }
      case 'roulette': { // ボールを足裏で引きながら、相手に背を向けてひと回り（向きは spin が回す）
        const r = Math.sin(t * TAU);
        for (const m of BOTH) { const up = Math.max(0, m.side * r); w[m.hip] = -0.42 - 0.34 * up; w[m.knee] = 0.62 + 0.42 * up; w[m.ank] = -(w[m.hip] + w[m.knee] + 0.08) + 0.1 * up; w[m.hipZ] = m.side * 0.1; w[m.hipY] = m.side * 0.12; }
        w[J.hipsX] = 0.08; w[J.torsoX] = 0.22; w[J.rootZ] = -side * 0.1 * hop; w[J.headY] = side * 0.55 * hop; w[J.headX] = 0.1; w[J.twist] = 0; w[J.torsoY] = side * 0.18 * hop;
        arms((m, s) => { w[m.arm] = -0.1; w[m.armZ] = s * 0.86; w[m.el] = -0.7; });
        return { fast: 28 };
      }
      case 'cut': // 軸足を強く踏んで、逆へ切り返す
        w[J.rootZ] = -side * 0.36 * hop; w[J.hipsX] = 0.12; w[J.torsoX] = 0.28; w[J.torsoZ] = side * 0.14 * hop; w[J.torsoY] = side * 0.36 * hop; w[J.twist] = side * 0.14 * hop; w[J.headX] = 0;
        w[plant.hip] = -0.6; w[plant.knee] = 0.96; w[plant.ank] = -0.46; w[plant.hipZ] = plant.side * (0.08 + 0.2 * hop); w[plant.hipY] = plant.side * 0.1;
        w[leg.hip] = -0.4 - 0.2 * hop; w[leg.hipZ] = -d * 0.16 * hop; w[leg.hipY] = d * 0.62 * hop; w[leg.knee] = 0.72; w[leg.ank] = 0;
        arms((m, s) => { w[m.arm] = m.side === side ? 0.3 : -0.35; w[m.armZ] = s * 0.82; w[m.el] = -0.72; });
        return { fast: 26 };
      case 'fooled': { // 逆を取られてよろける。踏ん張った足が突っ張り、上体だけが抜かれた側へ残る
        const [m, o] = side > 0 ? [LEFT, RIGHT] : [RIGHT, LEFT]; // m=つられて踏んだ足
        w[J.rootZ] = -side * 0.24 * hop; w[J.hipsX] = 0.14; w[J.torsoX] = 0.3; w[J.torsoZ] = side * 0.3 * hop; w[J.torsoY] = -side * 0.3 * hop; w[J.twist] = 0; w[J.headX] = -0.1; w[J.headY] = -side * 0.4 * hop;
        w[m.hip] = -0.5; w[m.knee] = 0.62; w[m.ank] = -0.24; w[m.hipZ] = m.side * (0.1 + 0.42 * hop); w[m.hipY] = m.side * 0.2;
        w[o.hip] = -0.42; w[o.knee] = 0.98; w[o.ank] = -0.4; w[o.hipZ] = o.side * (0.08 + 0.1 * hop); w[o.hipY] = o.side * 0.15;
        arms((n, s) => { w[n.arm] = n === m ? -0.55 : 0.35; w[n.armZ] = s * 1.02; w[n.el] = -0.55; });
        return { fast: 20 };
      }
      // ---- 見せ場（ceremony-stage.js）だけで使う姿勢 ----
      case 'lift': { // 両手で頭の上にかかげ、上下にゆする
        const b = Math.sin(this.phase * 5.2);
        const dip = Math.max(0, -b);
        arms((m, s) => { const knee = 0.14 + dip * 0.24; w[m.arm] = -2.82 + b * 0.05; w[m.armZ] = s * 0.04; w[m.el] = -0.24 - dip * 0.3; w[m.fore] = 0; w[m.hipZ] = s * 0.06; w[m.hipY] = s * 0.16; w[m.knee] = knee; w[m.hip] = -knee * 0.5; w[m.ank] = -knee * 0.5 + 0.5 * Math.max(0, b); });
        w[J.hipsX] = 0; w[J.torsoX] = -0.12; w[J.headX] = -0.38; w[J.twist] = 0;
        return { lift: Math.max(0, b) * 0.05, fast: 14 };
      }
      case 'hug': { // となりの選手と肩を組んで跳ねる
        const b = Math.sin(this.phase * 6.4 + 0.4);
        const dip = Math.max(0, -b);
        arms((m, s) => { const knee = 0.14 + dip * 0.42; w[m.arm] = 0.1; w[m.armZ] = s * 1.36; w[m.el] = -0.2; w[m.knee] = knee; w[m.hip] = -knee * 0.52; w[m.ank] = -knee * 0.48 + 0.5 * Math.max(0, b); w[m.hipZ] = s * 0.05; });
        w[J.torsoX] = 0.02 + dip * 0.12; w[J.headX] = -0.2;
        return { lift: Math.max(0, b) * 0.15, fast: 16 };
      }
      case 'clap': { // 胸の前で拍手
        const b = Math.sin(this.phase * 13) * 0.5 + 0.5;
        arms((m, s) => { w[m.arm] = -0.74; w[m.armZ] = -s * (0.02 - b * 0.12); w[m.el] = -1.28; w[m.fore] = 0.42 - b * 0.22; });
        w[J.headX] = -0.04;
        return { fast: 26 };
      }
      case 'carry': // 両手でおなかの前に持つ
        arms((m, s) => { w[m.arm] = -0.3; w[m.armZ] = -s * 0.1; w[m.el] = -1.2; });
        w[J.headX] = -0.05;
        return { fast: 12 };
      case 'pose': { // お披露目の写真。片わきにボールを抱え、胸を張って立つ。もう片方の手は腰に。t で、腰の手を左胸のエンブレムへ運ぶ
        const breath = Math.sin(this.phase * 1.7);
        const s = leg.side; // ボールを抱えるのは利き足の側
        for (const m of BOTH) { const fore = m === plant; w[m.hip] = fore ? -0.16 : 0.03; w[m.knee] = fore ? 0.2 : 0.05; w[m.ank] = fore ? -0.05 : -0.08; w[m.hipZ] = m.side * 0.075; w[m.hipY] = m.side * (fore ? 0.3 : 0.2); }
        w[J.hipsX] = 0; w[J.torsoX] = -0.035 - breath * 0.012; w[J.torsoY] = s * 0.04; w[J.torsoZ] = 0; w[J.hipsZ] = s * 0.025; w[J.twist] = -s * 0.05; w[J.headX] = 0.02; w[J.shrug] = breath * 0.004;
        const [x, z, el, fore] = TUCK;
        w[leg.arm] = x; w[leg.armZ] = s * z; w[leg.el] = el; w[leg.fore] = fore;
        const k = ease(t);
        const [hx, hz, hel, hfore] = plant.side > 0 ? HEART_L : HEART_R;
        const out = Math.sin(k * Math.PI); // 手が体の前を通るように、途中で前へふくらませる
        w[plant.arm] = lerp(0.42, hx, k) - out * 0.34; w[plant.armZ] = plant.side * (lerp(0.74, hz, k) + out * 0.1); w[plant.el] = lerp(-1.52, hel, k); w[plant.fore] = lerp(1.02, hfore, k);
        w[J.headX] = lerp(0.02, 0.05, k);
        return { fast: 9 };
      }
      case 'show': { // 選手作成の立ち姿。片脚に体重を乗せ、もう片方を軽く前へ開く。胸を張り、ひじを少し曲げて腕を体から離す
        const breath = Math.sin(this.phase * 1.7);
        const s = leg.side; // 体重を乗せる側
        w[leg.hip] = 0.03; w[leg.knee] = 0.05; w[leg.ank] = -0.08; w[leg.hipZ] = s * 0.05; w[leg.hipY] = s * 0.2;
        w[plant.hip] = -0.24; w[plant.knee] = 0.3; w[plant.ank] = -0.06; w[plant.hipZ] = plant.side * 0.15; w[plant.hipY] = plant.side * 0.42;
        w[J.hipsX] = 0; w[J.hipsZ] = -s * 0.055; w[J.rootZ] = 0; w[J.torsoZ] = s * 0.07; w[J.torsoX] = -0.03 - breath * 0.012; w[J.twist] = s * 0.07; w[J.torsoY] = -s * 0.05;
        w[J.headX] = 0.02 + breath * 0.004; w[J.shrug] = breath * 0.004 - 0.002;
        arms((m, side_) => { const loaded = m === leg ? 1 : 0; w[m.arm] = loaded ? 0.42 : 0.04; w[m.armZ] = side_ * ((loaded ? 0.74 : 0.2) + breath * 0.01); w[m.el] = loaded ? -1.52 : -0.34; w[m.fore] = loaded ? 1.02 : 0.5; });
        return { fast: 9 };
      }
      case 'wave': { // 片手を高く上げて振る
        const b = Math.sin(this.phase * 5);
        w[leg.arm] = -2.7; w[leg.armZ] = d * (0.24 + b * 0.26); w[leg.el] = -0.3; w[plant.arm] = 0.05; w[plant.armZ] = plant.side * 0.18; w[J.headX] = -0.24; w[J.torsoX] = -0.03;
        return { fast: 14 };
      }
      case 'squat': // しゃがみこんで顔を伏せる
        arms((m, s) => { w[m.hip] = -1.98; w[m.knee] = 2.36; w[m.ank] = -0.42; w[m.hipZ] = s * 0.14; w[m.hipY] = s * 0.2; w[m.arm] = -1.42; w[m.armZ] = -s * 0.2; w[m.el] = -1.12; });
        w[J.hipsX] = 0; w[J.torsoX] = 0.72; w[J.headX] = 0.62;
        return { fast: 8 };
      default: return null;
    }
  }
}

/** ボールを片わきに抱える腕 [前後, 外への開き, ひじ, 前腕の内向き]。ボールの中心は TUCK_BALL（腰から見た位置。左手側が＋、利き足側で使う） */
const TUCK = Object.freeze([0.5, 0.3, -1.05, -0.29]);
/** 左胸のエンブレムに手を当てる腕の角度 [前後, 外への開き, ひじ, 前腕の内向き]。左手・右手で、それぞれ手のひらが胸に付く角度を求めたもの */
const HEART_L = Object.freeze([-0.19, 0.61, -2.35, 0.87]);
const HEART_R = Object.freeze([-0.4, -0.245, -2.14, 1.1]);
const TUCK_BALL = Object.freeze([0.244, 0.018, 0.111]);
Object.assign($out, { REST, Motion, TUCK_BALL });
},

'js/view3d/footballer.js': ($out) => {
// 試合・特訓・見せ場・写真に出る選手1人。体と顔は js/player/appearance-3d.js の同じ部品、動きは js/player/motion.js。
// 選手作成で作った外見（figure）があればその姿で、なければ肌・髪・背番号の種から、ひとりずつ違う顔と髪型で組む。
// 正面は +Z、足元が原点、単位はメートル。試合の状態を pose() に渡すと、走り・キック・転倒などの姿勢になる。
const THREE = $use('vendor/three/three.module.min.js');
const { clamp } = $use('js/core/util.js');
const { createPlayerModel, modelSteps } = $use('js/player/appearance-3d.js');
const { crowdAppearance, crowdBody } = $use('js/player/appearance-data.js');
const { Motion, TUCK_BALL } = $use('js/player/motion.js');

const BOOTS = Object.freeze(['#f4f4f0', '#111216', '#e8ff3a', '#ff4d3a', '#2b7bff']);
const box = new THREE.Box3();
const bootColor = (seed) => BOOTS[(seed * 3 + 1) % BOOTS.length];

/** 体と顔の作り方（appearance-3d.js の createPlayerModel に渡す） */
function planOf(o) {
  const seed = o.seed ?? 0;
  const mine = Boolean(o.figure);
  return {
    appearance: mine ? o.figure.appearance : crowdAppearance(o.look, seed), body: mine ? o.figure.body : crowdBody(clamp(o.height ?? 176 + ((seed * 13) % 9), 160, 205), seed),
    kit: o.textures, quality: mine ? (o.close ? 'edit' : 'match') : 'crowd', edge: mine ? 1.6 : 0.8, boots: bootColor(seed), keeper: Boolean(o.keeper),
  };
}

class Footballer {
  /** 区切りながら作る（yield は、ひと息ついてよい所）。@param o constructor と同じ */
  static* build(o) { return new Footballer(o, yield* modelSteps(THREE, planOf(o))); }

  /**
   * @param o {look:{skin,hair}, textures:kitTextures()の返り値, foot:'R'|'L', keeper:boolean, seed:数, height:身長cm,
   *   figure:{appearance, body}, close: 顔が大きく映る場面か（エディットと同じ細かさで組む）} figure があれば、エディットで作った外見で組む（look と height は使わない）
   */
  constructor(o, model = createPlayerModel(THREE, planOf(o))) {
    this.motion = new Motion({ foot: o.foot, seed: o.seed ?? 0 });
    this.model = model;
    // 布の絵は1枚の絵に写し終えているので、もう要らない
    o.textures?.dispose?.();
    this.group = new THREE.Group();
    this.group.add(this.model.group);
    this.at = new THREE.Vector3();
    this.shadow = true;
  }

  /** 呼吸や跳ねる動きの位相。並んだ選手の動きをそろえるときに書き換える */
  get phase() { return this.motion.phase; }

  set phase(v) { this.motion.phase = v; }

  /** 影を落とすかどうか。遠い選手は切って軽くする */
  setShadow(on) {
    if (this.shadow === on) return;
    this.shadow = on;
    this.model.setShadow(on);
  }

  /** 画面の手前をふさぐ選手を透かす。1=ふつう、0=見えない */
  fade(k) { this.model.setFade(k); }

  /** 姿勢を決める。@param s motion.js の step と同じ  @param dt 試合の中で進んだ秒数 */
  pose(s, dt) { this.model.move(this.motion.step(s, dt)); }

  /** いまの姿勢での、髪のてっぺんの高さ（m）。髪型と身長で変わる */
  crown() {
    this.group.updateWorldMatrix(true, true);
    let top = 0;
    for (const slot of ['head', 'hair', 'crop', 'band']) {
      const m = this.model.meshes[slot];
      if (!m?.visible) continue;
      if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
      top = Math.max(top, box.copy(m.geometry.boundingBox).applyMatrix4(m.matrixWorld).max.y);
    }
    return top;
  }

  /** 両手の先の中間点（3D空間の座標）。かかげる物を置くために使う */
  hands(out) { return this.model.rig.hands(out); }

  /**
   * 手で持っているボールの中心（3D空間の座標）。
   * @param how 'hands'=両手の間 / 'hand'=投げる側の片手
   */
  grab(out, how) {
    const { rig } = this.model;
    if (how === 'hand') rig.hand(out, this.motion.hand); else rig.hands(out);
    return this.motion.hug > 0.01 ? out.lerp(rig.chest(this.at), this.motion.hug) : out;
  }

  /** 片わきにボールを抱える姿勢（act: pose）のときの、ボールの中心。利き足の側に抱える */
  tuck(out) { return this.model.rig.fromHips(out, (this.motion.foot === 'L' ? 1 : -1) * TUCK_BALL[0], TUCK_BALL[1], TUCK_BALL[2]); }

  dispose() {
    this.model.dispose();
    this.group.removeFromParent();
  }
}
Object.assign($out, { Footballer });
},

'js/view3d/goal3d.js': ($out) => {
// ゴールの枠とネット。ひもは丸みのある網目で描き、シュートが当たると、そこから波が広がって布のように揺れる。
const { Group, Mesh, CylinderGeometry, MeshStandardMaterial, BufferGeometry, Float32BufferAttribute, CanvasTexture, RepeatWrapping, DoubleSide, SRGBColorSpace, NoColorSpace, LinearMipmapLinearFilter } = $use('vendor/three/three.module.min.js');
const { P } = $use('js/match/constants.js');
const { clamp } = $use('js/core/util.js');
const { borrow } = $use('js/player/shared-3d.js');

const POST_R = 0.06;
const TOP_D = 0.95; // 上のネットの奥行き
const LOW_D = 2.05; // 下のネットの奥行き
const CELL = 0.125;

/** 網目1ますの絵。ひもの丸み（法線）と、結び目のふくらみを付ける */
function netArt() {
  const n = 64;
  const make = (space, fill) => {
    const c = document.createElement('canvas');
    c.width = n; c.height = n;
    const g = c.getContext('2d');
    const img = g.createImageData(n, n);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const dx = Math.min(x + 0.5, n - x - 0.5); const dy = Math.min(y + 0.5, n - y - 0.5);
      const sx = x < n / 2 ? 1 : -1; const sy = y < n / 2 ? 1 : -1;
      const knot = Math.hypot(dx, dy);
      const half = 3.1;
      const [tx, ty] = [dx / half, dy / half];
      const on = Math.min(tx, ty);
      const inKnot = knot < 5.6;
      const a = inKnot ? clamp(5.6 - knot, 0, 1) : clamp((1 - on) * half, 0, 1);
      let nx = 0; let ny = 0;
      if (inKnot) { nx = (sx * dx) / 6.5; ny = (-sy * dy) / 6.5; } else if (tx < ty) { nx = sx * clamp(tx, 0, 0.95); ny = 0.25 * Math.sin(y * 1.6); } else { ny = -sy * clamp(ty, 0, 0.95); nx = 0.25 * Math.sin(x * 1.6); }
      const o = (y * n + x) * 4;
      const [r, gr, b, al] = fill(nx, ny, a);
      img.data[o] = r; img.data[o + 1] = gr; img.data[o + 2] = b; img.data[o + 3] = al;
    }
    g.putImageData(img, 0, 0);
    const t = new CanvasTexture(c);
    t.colorSpace = space; t.wrapS = RepeatWrapping; t.wrapT = RepeatWrapping; t.anisotropy = 8; t.minFilter = LinearMipmapLinearFilter;
    return t;
  };
  const map = make(SRGBColorSpace, (nx, ny, a) => { const k = 255 - 70 * Math.hypot(nx, ny); return [k, k, k, a * 255]; });
  const normal = make(NoColorSpace, (nx, ny) => { const z = Math.sqrt(Math.max(0.04, 1 - nx * nx - ny * ny)); return [128 + nx * 127, 128 + ny * 127, 128 + z * 127, 255]; });
  return { map, normal, dispose() { map.dispose(); normal.dispose(); } };
}

/** 点の並び（縦nv×横nu）から面を作る */
function sheet(nu, nv, at) {
  const pos = [];
  const uv = [];
  const idx = [];
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) { const [x, y, z, u, v] = at(i / nu, j / nv); pos.push(x, y, z); uv.push(u / CELL, v / CELL); }
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) { const a = j * (nu + 1) + i; idx.push(a, a + 1, a + nu + 1, a + 1, a + nu + 2, a + nu + 1); }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

class Goal3D {
  /** side: +1 = 攻める側（y=+52.5）, −1 = 守る側 */
  constructor(side) {
    this.side = side;
    this.group = new Group();
    this.group.position.z = -side * P.HL;
    if (side < 0) this.group.rotation.y = Math.PI; // ローカルでは奥が −Z
    const white = new MeshStandardMaterial({ color: '#f4f6f7', roughness: 0.34, metalness: 0, emissive: '#121415' });
    const bar = (r, len, x, y, z, rx = 0, rz = 0, mat = white) => {
      const m = new Mesh(new CylinderGeometry(r, r, len, 16), mat);
      m.position.set(x, y, z); m.rotation.set(rx, 0, rz); m.castShadow = true;
      this.group.add(m);
    };
    const X = P.GOAL_HW + POST_R;
    const H = P.GOAL_H + POST_R;
    bar(POST_R, H + POST_R, -X, (H + POST_R) / 2, 0); bar(POST_R, H + POST_R, X, (H + POST_R) / 2, 0);
    bar(POST_R, X * 2, 0, H, 0, 0, Math.PI / 2);
    const grey = new MeshStandardMaterial({ color: '#b4bac0', roughness: 0.4, metalness: 0.55 });
    for (const s of [-1, 1]) { bar(0.028, TOP_D, s * X, H, -TOP_D / 2, Math.PI / 2, 0, grey); bar(0.028, LOW_D, s * X, 0.03, -LOW_D / 2, Math.PI / 2, 0, grey); }
    bar(0.028, X * 2, 0, 0.03, -LOW_D, 0, Math.PI / 2, grey);

    this.art = borrow('goal-net', netArt); // 2つのゴールと、次の試合で使い回す
    const { map, normal } = this.art.value;
    const mat = new MeshStandardMaterial({ map, normalMap: normal, transparent: true, opacity: 0.86, side: DoubleSide, depthWrite: false, color: '#eef2f5', roughness: 0.75, metalness: 0, emissive: '#30363a' });
    // 上から後ろへ続く1枚（自分の重みでたわみ、上の棒から吊った所だけ張っている）
    const slope = Math.hypot(LOW_D - TOP_D, H);
    const whole = TOP_D + slope;
    const [nu, nv] = [40, 26];
    this.back = new Mesh(sheet(nu, nv, (u, v) => {
      const l = v * whole;
      const x = (u * 2 - 1) * X;
      const scallop = 0.6 + 0.4 * Math.abs(Math.sin(u * Math.PI * 6)); // 留め具と留め具の間がたるむ
      if (l <= TOP_D) return [x, H - Math.sin((l / TOP_D) * Math.PI) * 0.075 * scallop, -l, x, l];
      const k = (l - TOP_D) / slope;
      const sag = Math.sin(k * Math.PI) * (0.07 + 0.06 * scallop);
      return [x, H * (1 - k), -(TOP_D + (LOW_D - TOP_D) * k + sag), x, l];
    }), mat);
    this.base = this.back.geometry.attributes.position.array.slice();
    // 端は棒に結んであるので動かない。まん中ほど大きく動ける
    this.free = Float32Array.from({ length: (nu + 1) * (nv + 1) }, (_, i) => { const u = (i % (nu + 1)) / nu; const v = Math.floor(i / (nu + 1)) / nv; return clamp(Math.min(u, 1 - u) * 9, 0, 1) * clamp(v * 6, 0, 1) * clamp((1 - v) * 7, 0, 1); });
    this.group.add(this.back);
    for (const s of [-1, 1]) this.group.add(new Mesh(sheet(8, 10, (u, v) => { const y = H * v; const d = LOW_D + (TOP_D - LOW_D) * v; return [s * (X + Math.sin(u * Math.PI) * Math.sin(v * Math.PI) * 0.05), y, -d * u, d * u, y]; }), mat));
    this.net = mat;
    this.group.traverse((m) => { m.renderOrder = m.material === mat ? 2 : 0; });
    this.hit = null;
  }

  /** ゴールの後ろから見るときは、網を薄くして、向こうの選手とボールを見やすくする。k=0〜1 */
  thin(k) { this.net.opacity = 0.86 - 0.62 * k; }

  /** ネットが揺れ始める。x は選手から見た位置（m）、z は高さ */
  shake(x, z, power = 1) { this.hit = { x: (this.side > 0 ? 1 : -1) * clamp(x, -3.4, 3.4), y: clamp(z, 0.2, 2.2), t: 0, power }; }

  /** 当たった所が深く膨らみ、戻りながら波が外へ伝わって、だんだん静まる */
  update(dt) {
    if (!this.hit) return;
    const h = this.hit;
    h.t += dt;
    const { t } = h;
    const push = t < 0.085 ? Math.sin((t / 0.085) * Math.PI * 0.5) : Math.exp(-(t - 0.085) * 2.7) * (0.52 + 0.48 * Math.cos((t - 0.085) * 7.5));
    const attr = this.back.geometry.attributes.position;
    const a = attr.array;
    const b = this.base;
    for (let i = 0, k = 0; i < a.length; i += 3, k++) {
      const d = Math.hypot(b[i] - h.x, (b[i + 1] - h.y) * 1.15);
      const poke = h.power * 0.95 * push * Math.exp(-(d * d) / 1.15);
      const late = t - d / 6.5; // 波は毎秒6.5mで広がる
      const wave = late > 0 ? h.power * 0.17 * Math.sin(late * 17) * Math.exp(-late * 2.3 - d * 0.3) : 0;
      const free = this.free[k];
      a[i] = b[i] + (h.x - b[i]) * poke * 0.1 * free;
      a[i + 1] = b[i + 1] + (poke * 0.16 + wave * 0.45) * free;
      a[i + 2] = b[i + 2] - (poke + wave) * free;
    }
    attr.needsUpdate = true;
    if (t > 3.2) { a.set(b); this.hit = null; }
  }

  dispose() { this.group.traverse((m) => { if (m.isMesh) { m.geometry.dispose(); m.material.dispose(); } }); this.art.free(); }
}
Object.assign($out, { Goal3D });
},

'js/view3d/guides3d.js': ($out) => {
// 操作を助ける表示：足元の輪、パスの相手、はじく向き、ゴールの枠と狙い、持ち場、ボールの落ちる所。
const { Group, Mesh, MeshBasicMaterial, RingGeometry, PlaneGeometry, BufferGeometry, Float32BufferAttribute, CanvasTexture, SRGBColorSpace, Sprite, SpriteMaterial, DoubleSide, Color } = $use('vendor/three/three.module.min.js');
const { P } = $use('js/match/constants.js');
const { clamp, hypot } = $use('js/core/util.js');

const MARK = '#ffe600'; // 自分を示す蛍光色。画面全体で共通
const UP = 0.03;
const BEADS = 9; // ボールの通り道に置く点の数

const mat = (color, opacity = 1, extra = {}) => new MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, side: DoubleSide, fog: false, ...extra });

/** 切れ目のある輪 */
function dashed(inner, outer, n, fill) {
  const pos = []; const idx = [];
  const step = (Math.PI * 2) / n;
  for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) {
    const a = i * step + (k / 3) * step * fill;
    const b = i * step + ((k + 1) / 3) * step * fill;
    const o = pos.length / 3;
    pos.push(Math.cos(a) * inner, 0, Math.sin(a) * inner, Math.cos(a) * outer, 0, Math.sin(a) * outer, Math.cos(b) * inner, 0, Math.sin(b) * inner, Math.cos(b) * outer, 0, Math.sin(b) * outer);
    idx.push(o, o + 1, o + 2, o + 1, o + 3, o + 2);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3)); g.setIndex(idx);
  return g;
}

const ringGeo = (inner, outer) => { const g = new RingGeometry(inner, outer, 48); g.rotateX(-Math.PI / 2); return g; };

function canvasTexture(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  return t;
}

class Guides {
  constructor(scene) {
    this.g = new Group();
    this.g.renderOrder = 4;
    scene.add(this.g);
    this.t = 0;
    const add = (geo, m, order = 4) => { const x = new Mesh(geo, m); x.renderOrder = order; x.visible = false; x.frustumCulled = false; this.g.add(x); return x; };
    // 自分の足元：外側の太い輪・向きを示すくさび
    this.me = add(ringGeo(0.52, 0.595), mat(MARK, 0.92));
    this.meOuter = add(dashed(0.68, 0.735, 3, 0.62), mat(MARK, 0.8));
    const wedge = new BufferGeometry();
    wedge.setAttribute('position', new Float32BufferAttribute([0, 0, 1.12, -0.17, 0, 0.8, 0.17, 0, 0.8], 3));
    this.wedge = add(wedge, mat(MARK, 0.95));
    this.home = add(dashed(2.1, 2.3, 14, 0.55), mat(MARK, 0.4));
    this.land = add(ringGeo(0.86, 1), mat('#ffffff', 0.85));
    // パスの相手。最大7人ぶんを使い回す
    this.targets = Array.from({ length: 7 }, () => ({ ring: add(ringGeo(0.72, 0.84), mat('#ffffff', 0.7)), line: add(new PlaneGeometry(1, 1).rotateX(-Math.PI / 2), mat('#ffffff', 0.4)) }));
    this.pick = add(dashed(0.95, 1.12, 4, 0.7), mat('#ffffff', 1));
    this.arrow = add(new PlaneGeometry(1, 1).rotateX(-Math.PI / 2), mat(MARK, 0.92));
    const tip = new BufferGeometry();
    tip.setAttribute('position', new Float32BufferAttribute([0, 0, -1, -0.62, 0, 0.35, 0.62, 0, 0.35], 3));
    this.tip = add(tip, mat(MARK, 0.92));
    // ゴールの枠
    this.goal = new Group();
    this.goalFill = new Mesh(new PlaneGeometry(P.GOAL_HW * 2, P.GOAL_H), mat(MARK, 0.14));
    this.goalFill.position.y = P.GOAL_H / 2;
    this.goal.add(this.goalFill);
    const edge = mat(MARK, 0.95);
    for (const [w, h, x, y] of [[0.09, P.GOAL_H, -P.GOAL_HW, P.GOAL_H / 2], [0.09, P.GOAL_H, P.GOAL_HW, P.GOAL_H / 2], [P.GOAL_HW * 2 + 0.09, 0.09, 0, P.GOAL_H]]) { const m = new Mesh(new PlaneGeometry(w, h), edge); m.position.set(x, y, 0.01); this.goal.add(m); }
    this.goal.position.set(0, 0, -P.HL + 0.12);
    this.goal.traverse((m) => { m.renderOrder = 5; });
    this.goal.visible = false;
    this.g.add(this.goal);
    this.spot = new Sprite(new SpriteMaterial({ map: canvasTexture(96, 96, (c) => { c.strokeStyle = '#111'; c.lineWidth = 12; const d = () => { c.beginPath(); c.arc(48, 48, 24, 0, 7); c.moveTo(6, 48); c.lineTo(34, 48); c.moveTo(62, 48); c.lineTo(90, 48); c.moveTo(48, 6); c.lineTo(48, 34); c.moveTo(48, 62); c.lineTo(48, 90); c.stroke(); }; d(); c.strokeStyle = '#fff'; c.lineWidth = 6; d(); }), depthTest: false, depthWrite: false, transparent: true, fog: false }));
    this.spot.renderOrder = 7; this.spot.visible = false;
    this.g.add(this.spot);
    // セーブの輪：ボールが通る場所に浮かぶ。大きい輪が縮んで、小さい輪に重なるころが届くころ
    const face = (geo, m, order) => { const x = new Mesh(geo, m); x.renderOrder = order; x.visible = false; x.frustumCulled = false; this.g.add(x); return x; };
    this.shrink = face(new RingGeometry(0.93, 1, 56), mat('#ffffff', 0.9, { depthTest: false }), 7);
    this.catch = face(new RingGeometry(0.24, 0.3, 44), mat(MARK, 0.95, { depthTest: false }), 7);
    this.glow = face(new RingGeometry(0, 0.24, 32), mat(MARK, 0.3, { depthTest: false }), 7);
    // 輪の下に敷く暗いふち（ユニフォームやボールと同じ色の上でも、輪の形が分かるように）
    this.rim = face(new RingGeometry(0.2, 0.355, 44), mat('#0a0f12', 0.72, { depthTest: false }), 6);
    this.shade = face(new RingGeometry(0.9, 1.035, 56), mat('#0a0f12', 0.5, { depthTest: false }), 6);
    // 飛んでくるボールの目印（体の裏に入っても見える輪）と、これから通る道の点
    const mark = (r, w, fill) => canvasTexture(64, 64, (c) => { c.beginPath(); c.arc(32, 32, r, 0, 7); if (fill) { c.fillStyle = '#0a0f12'; c.fill(); c.beginPath(); c.arc(32, 32, r - w, 0, 7); c.fillStyle = '#fff'; c.fill(); return; } c.strokeStyle = '#0a0f12'; c.lineWidth = w * 2.4; c.stroke(); c.strokeStyle = '#fff'; c.lineWidth = w; c.stroke(); });
    const sprite = (map, order) => { const s = new Sprite(new SpriteMaterial({ map, depthTest: false, depthWrite: false, transparent: true, fog: false })); s.renderOrder = order; s.visible = false; this.g.add(s); return s; };
    this.halo = sprite(mark(23, 5, false), 9);
    const bead = mark(24, 9, true);
    this.beads = Array.from({ length: BEADS }, () => sprite(bead, 6));
    // 頭上の印
    this.head = new Sprite(new SpriteMaterial({ map: canvasTexture(64, 64, (c) => { c.beginPath(); c.moveTo(8, 12); c.lineTo(56, 12); c.lineTo(32, 54); c.closePath(); c.lineJoin = 'round'; c.lineWidth = 9; c.strokeStyle = '#111312'; c.stroke(); c.fillStyle = MARK; c.fill(); }), depthTest: false, depthWrite: false, transparent: true, fog: false }));
    this.head.renderOrder = 8; this.head.visible = false;
    this.g.add(this.head);
    this.red = new Color('#ff7a6b'); this.white = new Color('#ffffff');
  }

  begin(dt) {
    this.t += dt;
    for (const m of [this.me, this.meOuter, this.wedge, this.home, this.land, this.pick, this.arrow, this.tip, this.goal, this.spot, this.head, this.shrink, this.catch, this.glow, this.rim, this.shade, this.halo, ...this.beads]) m.visible = false;
    for (const t of this.targets) { t.ring.visible = false; t.line.visible = false; }
    this.used = 0;
  }

  #put(m, x, y, s, h = UP) { m.visible = true; m.position.set(x, h, -y); m.scale.set(s, 1, s); }

  /** 足元の輪と頭上の印。k: カメラが遠いときの拡大、low: 滑りこみ・転倒・蹴り足の振り抜きのように、向きのくさびが体に重なる姿勢か（重なる間は出さない） */
  self(x, y, face, camera, px, k, low = false) {
    this.#put(this.me, x, y, k); this.#put(this.meOuter, x, y, k, UP + 0.004); this.#put(this.wedge, x, y, k, UP + 0.006);
    this.meOuter.rotation.y = this.t * 1.1;
    this.meOuter.visible = this.wedge.visible = !low;
    this.me.material.opacity = low ? 0.4 : 0.92; // 滑りこみや振り抜きの間は、体の形が主役になるように薄くする
    this.wedge.rotation.y = Math.atan2(Math.cos(face), -Math.sin(face));
    const d = Math.hypot(camera.position.x - x, camera.position.y - 2.1, camera.position.z + y);
    const size = (17 * d) / px;
    this.head.visible = true;
    this.head.scale.set(size, size, 1);
    this.head.position.set(x, 2.02 + size * 0.9 + Math.sin(this.t * 4) * size * 0.12, -y);
  }

  /** シュートが飛んでくる間：頭上の印と、足もとの飾りをしまう（正面の球の通り道にちょうど重なるため） */
  quiet() { this.head.visible = this.meOuter.visible = this.wedge.visible = false; }

  homeSpot(x, y, k = 1) { this.#put(this.home, x, y, k); this.home.rotation.y = this.t * 0.3; this.home.material.opacity = 0.34 + 0.16 * Math.sin(this.t * 5); }

  /** 自分へ来るボールの落ちる所 */
  landing(x, y) { this.#put(this.land, x, y, 1.05 + 0.28 * Math.sin(this.t * 9)); }

  #strip(m, ax, ay, bx, by, w, h = UP) {
    const dx = bx - ax;
    const dy = by - ay;
    const l = hypot(dx, dy);
    m.visible = l > 0.05;
    m.position.set((ax + bx) / 2, h, -(ay + by) / 2);
    m.rotation.y = Math.atan2(dy, dx);
    m.scale.set(l, 1, w);
  }

  /** パスの相手1人。safe: 通りやすいか  hit: いま狙っている相手  low: 低い所から見ているか（足もとの線が、太い帯に見えないように細くする） */
  target(ax, ay, bx, by, safe, hit, low = false) {
    if (hit) { this.#put(this.pick, bx, by, 1.05); this.pick.rotation.y = this.t * 2.2; }
    const t = this.targets[this.used++];
    if (!t) return;
    const l = hypot(bx - ax, by - ay) || 1;
    const c = safe || hit ? this.white : this.red;
    t.ring.material.color.copy(c); t.line.material.color.copy(c);
    this.#put(t.ring, bx, by, 1);
    t.ring.material.opacity = hit ? 1 : safe ? 0.72 : 0.42;
    if (!safe && !hit) return; // 通りにくいコースには線を引かない（芝の上では、赤い線が土の色に見えてしまう）
    t.line.material.opacity = hit ? 0.85 : 0.26;
    this.#strip(t.line, ax + ((bx - ax) / l) * 0.9, ay + ((by - ay) / l) * 0.9, bx - ((bx - ax) / l) * 0.95, by - ((by - ay) / l) * 0.95, low ? 0.07 : hit ? 0.2 : 0.09);
  }

  /** 味方のボールから自分への線。ok: 呼べば来る  asking: 呼んでいる（線が濃くなり、足もとの輪が脈を打つ） */
  call(ax, ay, bx, by, ok, asking) {
    const t = this.targets[this.used++];
    if (!t) return;
    const l = hypot(bx - ax, by - ay) || 1;
    t.line.material.color.copy(this.white);
    t.line.material.opacity = !ok ? 0.12 : asking ? 0.6 + 0.2 * Math.sin(this.t * 9) : 0.24;
    this.#strip(t.line, ax + ((bx - ax) / l) * 0.9, ay + ((by - ay) / l) * 0.9, bx - ((bx - ax) / l) * 0.8, by - ((by - ay) / l) * 0.8, asking && ok ? 0.17 : 0.09);
    if (asking) this.landing(bx, by);
  }

  /** はじく向きと強さ */
  flick(x, y, ux, uy, r) {
    const bx = x + ux * r;
    const by = y + uy * r;
    this.#strip(this.arrow, x + ux * 0.8, y + uy * 0.8, bx, by, 0.3, UP + 0.01);
    this.tip.visible = true;
    this.tip.position.set(bx, UP + 0.012, -by);
    this.tip.rotation.y = Math.atan2(-ux, uy);
    this.tip.scale.setScalar(0.72);
  }

  /** ゴールの枠を光らせる。q: 決まりやすさ0〜1 */
  frame(q) {
    this.goal.visible = true;
    this.goalFill.material.opacity = 0.07 + q * 0.2 + 0.05 * Math.sin(this.t * 6);
  }

  /**
   * 打たれたボールが通る場所（GKの横の面）。
   * @param k 0＝打たれた瞬間、1＝届く瞬間  @param ripe いま跳べばちょうど届くか0〜1  @param show 濃さ0〜1
   */
  saveRing(x, y, z, k, ripe, show, cam) {
    for (const m of [this.shrink, this.catch, this.glow, this.rim, this.shade]) { m.visible = show > 0.02; m.position.set(x, z, -y); m.quaternion.copy(cam.quaternion); }
    this.shrink.scale.setScalar(0.3 + 0.95 * (1 - k)); this.shade.scale.copy(this.shrink.scale);
    this.rim.material.opacity = 0.72 * show; this.shade.material.opacity = 0.42 * show;
    this.shrink.material.opacity = 0.85 * show;
    this.shrink.material.color.set(ripe > 0.55 ? MARK : '#ffffff');
    this.catch.material.opacity = 0.95 * show;
    this.glow.material.opacity = (0.16 + 0.5 * ripe) * show;
  }

  /**
   * 飛んでくるボールを見失わないための目印。ボールを囲む輪は、体の裏に入っても見える。点は、いまの球筋のままGKの横まで来る道。
   * @param b ボール {x, y, z}  @param to 通る所 {x, y, z}  @param left 届くまでの秒数  @param g 重力（点の道のたわみ）  @param show 点の濃さ0〜1（0なら輪だけ）
   */
  incoming(b, to, left, g, show, cam, px) {
    const far = (x, y, z) => hypot(hypot(cam.position.x - x, cam.position.z + y), cam.position.y - z);
    const z0 = b.z + 0.11;
    const d = far(b.x, b.y, z0);
    this.halo.visible = true;
    this.halo.position.set(b.x, z0, -b.y);
    this.halo.scale.setScalar(Math.max((27 * d) / px, 0.5));
    if (show < 0.02 || left < 0.03) return;
    const rise = to.z - z0 + 0.5 * g * left * left;
    this.beads.forEach((s, i) => {
      const t = (i + 1) / (BEADS + 1);
      const [x, y, z] = [b.x + (to.x - b.x) * t, b.y + (to.y - b.y) * t, Math.max(0.1, z0 + rise * t - 0.5 * g * (left * t) ** 2)];
      s.visible = true;
      s.position.set(x, z, -y);
      s.scale.setScalar(((6.5 + 3 * t) * far(x, y, z)) / px);
      s.material.opacity = show * (0.45 + 0.5 * t);
    });
  }

  /** テクニカル操作で、指を離したら手が届く場所 */
  hand(x, y, z, cam, px) {
    this.spot.visible = true;
    this.spot.position.set(x, z, -y);
    this.spot.scale.setScalar((46 * cam.position.distanceTo(this.spot.position)) / px);
  }

  /** ゴールの中の狙い */
  reticle(x, z, camera, px) {
    this.spot.visible = true;
    this.spot.position.set(clamp(x, -9, 9), z, -P.HL + 0.2);
    this.spot.scale.setScalar((40 * camera.position.distanceTo(this.spot.position)) / px);
  }

  dispose() { this.g.traverse((m) => { m.geometry?.dispose?.(); m.material?.map?.dispose?.(); m.material?.dispose?.(); }); this.g.removeFromParent(); }
}
Object.assign($out, { MARK, Guides });
},

'js/view3d/lens.js': ($out) => {
// 撮影用のレンズ。場面をいったん裏の絵に描き、奥のぼけ（被写界深度）・照明のにじみ・速さの流れ・周辺の落ち込み・色の仕上げをかけて画面に出す。
//   ・ぼかすのは、ピントより奥だけ。手前の選手や芝には触れないので、奥行きの読み取りがうまくいかない端末でも、ただのくっきりした絵になる
//   ・選手の輪郭のまわりに色が漏れないよう、ピントの合った画素は、奥のぼけの材料に入れない
//   ・裏の絵には、画面に出る値（階調を直したあとの sRGB）を書く。看板や観客のように色をそのまま決めてある材料も、これまでと同じ色になる
// 使えない端末では、自動でふつうの描き方に戻る。
const { DepthTexture, Mesh, OrthographicCamera, PlaneGeometry, SRGBColorSpace, Scene, ShaderMaterial, UnsignedIntType, Vector2, Vector3, WebGLRenderTarget } = $use('vendor/three/three.module.min.js');

const VERT = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
const DEPTH = `
  uniform sampler2D tDepth; uniform vec2 uClip; uniform vec3 uFocus; // uFocus：ぼけ始める距離、ぼけ切る距離、強さ
  float coc(vec2 p) {
    float z = texture2D(tDepth, p).x * 2.0 - 1.0;
    float d = 2.0 * uClip.x * uClip.y / (uClip.y + uClip.x - z * (uClip.y - uClip.x));
    return smoothstep(uFocus.x, uFocus.y, d) * uFocus.z;
  }`;

/** 主役の、画面の上での場所（左下が0,0）。景色の流れと四隅の落ち込みの中心に使う。p は CameraRig.project の返り値 */
const heroAt = (p, w, h) => (p ? [Math.min(0.8, Math.max(0.2, p.x / w)), Math.min(0.85, Math.max(0.15, 1 - p.y / h))] : [0.5, 0.45]);

/** 1. 縮めながら、どれだけぼかすかを alpha に入れる */
const PREP = `
  varying vec2 vUv; uniform sampler2D tMap; uniform vec2 uPx; ${DEPTH}
  void main() {
    vec3 c = vec3(0.0); float a = 0.0; float w = 0.0; float clean = 1.0;
    for (int i = 0; i < 4; i++) {
      vec2 way = vec2(float(i & 1) - 0.5, float(i >> 1) - 0.5) * uPx;
      float k = coc(vUv + way); c += texture2D(tMap, vUv + way).rgb * (0.02 + k); a += k; w += 0.02 + k;
      clean = min(clean, coc(vUv + way * 5.0)); // 輪郭のすぐ外の画素には、手前の選手の色が混じっている。ぼけの材料にしない
    }
    gl_FragColor = vec4(c / w, min(a * 0.25, clean));
  }`;

/** 2. 円い絞りのぼけ。明るい点は、光の玉として残す */
const BOKEH = `
  varying vec2 vUv; uniform sampler2D tMap; uniform vec2 uPx; uniform float uRadius;
  void main() {
    vec4 me = texture2D(tMap, vUv);
    if (me.a < 0.01) { gl_FragColor = me; return; }
    vec3 sum = me.rgb * me.a; float w = me.a;
    float r = uRadius * me.a;
    float spin = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) * 6.2832; // 画素ごとに回して、点の並びを模様にしない
    for (int i = 0; i < TAPS; i++) {
      float a = float(i) * 2.39996 + spin; float q = sqrt((float(i) + 0.7) / float(TAPS));
      vec4 s = texture2D(tMap, vUv + vec2(cos(a), sin(a)) * q * r * uPx);
      float l = max(s.r, max(s.g, s.b));
      float k = s.a * (1.0 + 5.0 * l * l * l * l);
      sum += s.rgb * k; w += k;
    }
    gl_FragColor = vec4(sum / max(w, 1e-4), me.a);
  }`;

/** 3. 明るいところだけを取り出し、縦と横に分けて広げる */
const GLOW = `
  varying vec2 vUv; uniform sampler2D tMap; uniform vec2 uPx; uniform vec2 uDir; uniform float uCut;
  vec3 pick(vec2 p) { vec3 c = texture2D(tMap, p).rgb; float l = max(c.r, max(c.g, c.b)); return uCut > 0.0 ? c * smoothstep(uCut, 1.0, l) : c; }
  void main() {
    vec3 c = pick(vUv) * 0.1633;
    c += (pick(vUv + uDir * uPx * 1.41) + pick(vUv - uDir * uPx * 1.41)) * 0.2449;
    c += (pick(vUv + uDir * uPx * 3.29) + pick(vUv - uDir * uPx * 3.29)) * 0.1307;
    c += (pick(vUv + uDir * uPx * 5.18) + pick(vUv - uDir * uPx * 5.18)) * 0.0427;
    gl_FragColor = vec4(c, 1.0);
  }`;

/** 4. 重ねて、画面へ */
const FINISH = `
  varying vec2 vUv; uniform sampler2D tMap, tSoft, tGlow; uniform float uGlow, uEdge, uPunch, uTick, uRush; uniform vec2 uCenter, uHero, uPx; ${DEPTH}
  /** ぼけた絵を、まわりとならしながら読む（回した点のざらつきを消す）。ピントの合った画素は混ぜない。alpha は、材料が見つかったか */
  vec4 melt(vec2 p) {
    vec2 e = uPx * 2.0; vec4 sum = vec4(0.0);
    vec2 at[9] = vec2[9](vec2(0.0), vec2(1.3, 0.5), vec2(-0.5, 1.3), vec2(-1.3, -0.5), vec2(0.5, -1.3), vec2(2.4, -1.6), vec2(1.6, 2.4), vec2(-2.4, 1.6), vec2(-1.6, -2.4));
    for (int i = 0; i < 9; i++) { vec4 s = texture2D(tSoft, p + at[i] * e); float k = s.a * (i == 0 ? 2.0 : 1.0); sum += vec4(s.rgb * k, k); }
    return vec4(sum.rgb / max(sum.a, 1e-4), smoothstep(0.0, 0.12, sum.a));
  }
  float grain(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
  void main() {
    vec3 c = texture2D(tMap, vUv).rgb;
    // まわりの4点で平均すると、選手とぼけた景色の境目がぎざぎざにならない
    float k = uFocus.z > 0.0 ? (coc(vUv) * 2.0 + coc(vUv + vec2(0.8, 0.0) * uPx) + coc(vUv - vec2(0.8, 0.0) * uPx) + coc(vUv + vec2(0.0, 0.8) * uPx) + coc(vUv - vec2(0.0, 0.8) * uPx)) / 6.0 : 0.0;
    vec4 soft = uFocus.z > 0.0 && k > 0.02 ? melt(vUv) : vec4(0.0);
    c = mix(c, soft.rgb, smoothstep(0.02, 0.5, k) * soft.a);
    if (uRush > 0.004) { // 主役へ向かって景色が流れる。主役のまわりは止めておく
      vec2 to = uHero - vUv;
      float far = smoothstep(0.15, 0.62, length(to * vec2(0.62, 1.0)));
      float jump = grain(gl_FragCoord.xy + uTick);
      vec3 sum = vec3(0.0);
      for (int i = 0; i < 9; i++) sum += texture2D(tSoft, vUv + to * ((float(i) + jump) / 9.0) * 0.17 * uRush * far).rgb;
      c = mix(c, sum / 9.0, min(1.0, far * uRush * 2.4));
    }
    vec3 g = texture2D(tGlow, vUv).rgb * uGlow;
    c = 1.0 - (1.0 - c) * (1.0 - clamp(g, 0.0, 1.0));
    // 色の仕上げ：中間の明暗差を少し強め、影はわずかに青く、光はわずかに暖かく
    float l = dot(c, vec3(0.299, 0.587, 0.114));
    vec3 s = c * c * (3.0 - 2.0 * c);
    c = mix(c, s, uPunch);
    c = mix(vec3(l), c, 1.0 + uPunch * 0.35);
    c += uPunch * (vec3(-0.018, -0.004, 0.026) * (1.0 - smoothstep(0.0, 0.45, l)) + vec3(0.022, 0.012, -0.012) * smoothstep(0.55, 1.0, l));
    vec2 q = (vUv - uCenter) * vec2(0.86, 1.0);
    c *= 1.0 - uEdge * smoothstep(0.3, 0.86, length(q));
    // 暗い空の帯の縞を消す、ごく細かいざらつき
    c += (grain(gl_FragCoord.xy + uTick) - 0.5) / 160.0;
    gl_FragColor = vec4(c, 1.0);
  }`;

const AS_IS = Object.freeze({ from: 1e5, to: 2e5, blur: 0, radius: 6, glow: 0, edge: 0, punch: 0, center: [0.5, 0.5], rush: 0, hero: [0.5, 0.5] });

class Lens {
  /** @param gl WebGLRenderer  @param o {fine: 一人を大きく映す場面か（ぼけを細かく計算する）} */
  constructor(gl, { fine = false } = {}) {
    this.gl = gl;
    this.on = gl.capabilities.isWebGL2 !== false;
    this.checked = false;
    this.size = new Vector2();
    this.tick = 0;
    this.eye = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.quad = new Mesh(new PlaneGeometry(2, 2));
    this.quad.frustumCulled = false;
    this.flat = new Scene();
    this.flat.add(this.quad);
    const u = (more) => ({ tMap: { value: null }, uPx: { value: new Vector2() }, ...more });
    const depth = { tDepth: { value: null }, uClip: { value: new Vector2() }, uFocus: { value: new Vector3(0, 1, 0) } };
    const mat = (fragmentShader, uniforms, defines = {}) => new ShaderMaterial({ vertexShader: VERT, fragmentShader, uniforms, defines, depthTest: false, depthWrite: false, toneMapped: false });
    this.prep = mat(PREP, u(depth));
    this.bokeh = mat(BOKEH, u({ uRadius: { value: 6 } }), { TAPS: fine ? 36 : 18 });
    this.spread = mat(GLOW, u({ uDir: { value: new Vector2(1, 0) }, uCut: { value: 0 } }));
    this.finish = mat(FINISH, u({ ...depth, tSoft: { value: null }, tGlow: { value: null }, uGlow: { value: 0 }, uEdge: { value: 0 }, uPunch: { value: 0 }, uTick: { value: 0 }, uRush: { value: 0 }, uCenter: { value: new Vector2(0.5, 0.5) }, uHero: { value: new Vector2(0.5, 0.5) } }));
  }

  /** 描く先を、いまの画面の細かさに合わせる */
  #fit() {
    const { gl, size } = this;
    gl.getDrawingBufferSize(size);
    if (this.full && this.full.width === size.x && this.full.height === size.y) return;
    this.#drop();
    const [w, h] = [size.x, size.y];
    this.full = new WebGLRenderTarget(w, h, { samples: 4, depthTexture: new DepthTexture(w, h, UnsignedIntType) });
    this.full.texture.colorSpace = SRGBColorSpace;
    this.full.texture.internalFormat = 'RGBA8'; // 値はもう sRGB なので、GPU に二重に直させない
    this.full.isXRRenderTarget = true; // three.js に、画面へ描くときと同じ階調と色で書かせる
    const small = (k) => new WebGLRenderTarget(Math.max(1, Math.round(w / k)), Math.max(1, Math.round(h / k)), { depthBuffer: false });
    this.half = [small(2), small(2)];
    this.eighth = [small(8), small(8)];
  }

  /**
   * はじめに描く前に、要るシェーダーを用意するための一覧（render-kit.js の warmUp に渡す）。
   * @param objects 場面の中の、描くもの
   */
  jobs(objects, scene, cam) {
    if (this.on) {
      this.#fit();
      this.gl.setRenderTarget(this.full);
      this.#check();
      this.gl.setRenderTarget(null);
    }
    if (!this.on) return [{ objects, scene, cam, target: null }];
    const pass = (material, target) => ({ objects: [new Mesh(this.quad.geometry, material)], scene: this.flat, cam: this.eye, target });
    return [{ objects, scene, cam, target: this.full }, pass(this.prep, this.half[0]), pass(this.bokeh, this.half[1]), pass(this.spread, this.eighth[0]), pass(this.finish, null)];
  }

  #pass(material, source, target) {
    this.quad.material = material;
    if (source) { material.uniforms.tMap.value = source.texture; material.uniforms.uPx.value.set(1 / source.width, 1 / source.height); }
    this.gl.setRenderTarget(target);
    this.gl.render(this.flat, this.eye);
  }

  /**
   * @param o {from, to: ぼけ始める距離と、ぼけ切る距離（m）, blur: 0〜1, radius: ぼけの半径（画面の高さ844pxあたりのpx）,
   *   glow: にじみの強さ, edge: 四隅の落ち込み, punch: 明暗と色の強さ, center: 落ち込みの中心（左下が0,0）,
   *   rush: 主役へ向かって景色が流れる強さ, hero: 主役の画面上の場所（左下が0,0）}
   */
  render(scene, cam, o = AS_IS) {
    const { gl } = this;
    if (!this.on) { gl.render(scene, cam); return; }
    const p = { ...AS_IS, ...o };
    this.#fit();
    gl.setRenderTarget(this.full);
    gl.render(scene, cam);
    if (!this.#check()) { gl.setRenderTarget(null); gl.render(scene, cam); return; }
    const shadows = gl.shadowMap.autoUpdate;
    gl.shadowMap.autoUpdate = false;
    for (const m of [this.prep, this.finish]) { m.uniforms.tDepth.value = this.full.depthTexture; m.uniforms.uClip.value.set(cam.near, cam.far); m.uniforms.uFocus.value.set(p.from, p.to, p.blur); }
    const [a, b] = this.half;
    this.#pass(this.prep, this.full, a);
    this.bokeh.uniforms.uRadius.value = (p.radius * a.height) / 844;
    if (p.blur > 0) this.#pass(this.bokeh, a, b);
    const [g0, g1] = this.eighth;
    if (p.glow > 0) {
      const s = this.spread.uniforms;
      s.uCut.value = 0.74; s.uDir.value.set(2, 0); this.#pass(this.spread, a, g0);
      s.uCut.value = 0; s.uDir.value.set(0, 1); this.#pass(this.spread, g0, g1);
      s.uDir.value.set(1.8, 0); this.#pass(this.spread, g1, g0);
      s.uDir.value.set(0, 1.8); this.#pass(this.spread, g0, g1);
    }
    const f = this.finish.uniforms;
    f.tSoft.value = (p.blur > 0 ? b : a).texture; f.tGlow.value = g1.texture;
    f.uGlow.value = p.glow; f.uEdge.value = p.edge; f.uPunch.value = p.punch; f.uTick.value = (this.tick = (this.tick + 1) % 64); f.uCenter.value.set(...p.center); f.uRush.value = p.rush; f.uHero.value.set(...p.hero);
    this.#pass(this.finish, this.full, null);
    gl.shadowMap.autoUpdate = shadows;
  }

  /** はじめの1回だけ、いま選んである描く先が、この端末で使えるかを確かめる。使えなければ、レンズなしで描く */
  #check() {
    const c = this.gl.getContext();
    if (this.checked || c.isContextLost()) return this.on; // 端末が描画を止めているあいだは、使えるかどうかが分からない
    this.checked = true;
    if (c.checkFramebufferStatus(c.FRAMEBUFFER) !== c.FRAMEBUFFER_COMPLETE) { this.on = false; this.#drop(); }
    return this.on;
  }

  #drop() {
    for (const t of [this.full, ...(this.half ?? []), ...(this.eighth ?? [])]) { t?.depthTexture?.dispose(); t?.dispose(); }
    this.full = this.half = this.eighth = null;
  }

  dispose() {
    this.#drop();
    for (const m of [this.prep, this.bokeh, this.spread, this.finish]) m.dispose();
    this.quad.geometry.dispose();
  }
}
Object.assign($out, { heroAt, Lens });
},

'js/view3d/kits.js': ($out) => {
Object.assign($out, { kitTextures });
// ユニフォームの布地。選手1人ぶんのテクスチャ一式を作る。
//
// 返す形は { shirt, sleeve, shorts, socks, colors, dispose } で固定。右袖は sleeve を左右に裏返して貼る。
// すそのあるパンツの脚（shortsLeg）は、あれば使う。貼り方（UV）は CylinderGeometry と同じで、
//   u=0 が正面、u=0.25 が選手の左、u=0.5 が背中、v=1 が上。
// Jリーグの60クラブは clubpack の実在のデザイン、欧州のクラブはクラブカラーから作る柄を着る。
const THREE = $use('vendor/three/three.module.min.js');
const { luminance } = $use('js/core/util.js');
const { isReal } = $use('js/data/index.js');
const { createKitTextures, useThree } = $use('js/clubpack/kit/textures.js');
const { canDraw } = $use('js/clubpack/kit/glyphs.js');
const { KIT_LAYOUT, letter } = $use('js/clubpack/kit/lettering.js');

const { CanvasTexture, SRGBColorSpace, RepeatWrapping, LinearMipmapLinearFilter } = THREE;
useThree(THREE);

/**
 * @param o {clubId, kit:{shirt,trim,shorts,socks,kit,ink,side}, number, back:背ネーム（アルファベット大文字）, scale?:1|2|4}
 *   kit.side は 'home' | 'away' | 'gk0'…（ゴールキーパー）
 */
function kitTextures(o) {
  if (o.clubId && isReal(o.clubId)) {
    try { return createKitTextures(o.clubId, o.kit?.side ?? 'home', { number: o.number, name: o.back, scale: o.scale ?? 1 }); }
    catch (err) { console.warn('[kits] 既定の柄を使います:', err.message); }
  }
  return drawKit(o.kit, o.number, o.back, o.scale ?? 1);
}

function paint(w, h, fn) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  fn(g, w, h);
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.wrapS = RepeatWrapping;
  t.anisotropy = 8;
  t.minFilter = LinearMipmapLinearFilter;
  return t;
}

/** 布のたるみと、脇の影。平らな色のままだと人形に見えるので薄く重ねる */
function folds(g, w, h, side = 0.2) {
  const v = g.createLinearGradient(0, 0, 0, h);
  v.addColorStop(0, 'rgba(255,255,255,.10)'); v.addColorStop(0.35, 'rgba(255,255,255,0)');
  v.addColorStop(0.75, 'rgba(0,0,0,.05)'); v.addColorStop(1, 'rgba(0,0,0,.2)');
  g.fillStyle = v; g.fillRect(0, 0, w, h);
  for (const u of [0.25, 0.75]) {
    const s = g.createLinearGradient((u - 0.13) * w, 0, (u + 0.13) * w, 0);
    s.addColorStop(0, 'rgba(0,0,0,0)'); s.addColorStop(0.5, `rgba(0,0,0,${side})`); s.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = s; g.fillRect((u - 0.13) * w, 0, w * 0.26, h);
  }
  g.lineCap = 'round';
  for (let i = 0; i < 9; i++) {
    const x = ((i * 0.618) % 1) * w;
    const y = h * (0.45 + ((i * 0.37) % 0.5));
    g.strokeStyle = i % 2 ? 'rgba(0,0,0,.09)' : 'rgba(255,255,255,.07)';
    g.lineWidth = h * 0.03;
    g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + w * 0.03, y + h * 0.05, x + w * 0.07, y + h * 0.02); g.stroke();
  }
}

function pattern(g, w, h, kit, n) {
  g.fillStyle = kit.shirt; g.fillRect(0, 0, w, h);
  g.fillStyle = kit.trim;
  if (kit.kit === 'stripes') for (let i = 0; i < n; i++) g.fillRect(((i + 0.25) / n) * w, 0, (w / n) * 0.5, h);
  else if (kit.kit === 'hoops') for (let i = 0; i < 4; i++) g.fillRect(0, ((i + 0.3) / 4) * h, w, (h / 4) * 0.45);
  else if (kit.kit === 'halves') g.fillRect(0, 0, w / 2, h);
}

function drawKit(kit, number, back, scale) {
  const ink = kit.ink ?? (luminance(kit.shirt) > 0.35 ? '#111111' : '#ffffff');
  const shirt = paint(512 * scale, 256 * scale, (g, w0, h0) => {
    const w = w0 / scale;
    const h = h0 / scale;
    g.scale(scale, scale);
    pattern(g, w, h, kit, 14);
    if (kit.kit === 'solid') {
      // 無地のクラブは、脇の切り替えと肩の差し色で見分けをつける
      g.fillStyle = kit.trim;
      for (const u of [0.25, 0.75]) { g.beginPath(); g.moveTo((u - 0.012) * w, h * 0.3); g.lineTo((u + 0.012) * w, h * 0.3); g.lineTo((u + 0.04) * w, h); g.lineTo((u - 0.04) * w, h); g.fill(); }
    }
    folds(g, w, h);
    g.fillStyle = kit.trim; g.fillRect(0, 0, w, h * KIT_LAYOUT.collar);
    if (number != null) {
      const text = String(number);
      const edge = kit.kit === 'solid' ? null : kit.shirt;
      const named = Boolean(back) && canDraw(back);
      letter(g, text, w / 2, h * (named ? KIT_LAYOUT.number : KIT_LAYOUT.alone), h * KIT_LAYOUT.numberHeight, { fill: ink, edge, edgeWidth: 0.26, stretch: KIT_LAYOUT.stretch, spacing: -0.01, maxWidth: w * 0.3 });
      if (named) letter(g, back, w / 2, h * KIT_LAYOUT.name, h * KIT_LAYOUT.nameHeight, { fill: ink, edge, edgeWidth: 0.4, stretch: KIT_LAYOUT.stretch, spacing: 0.1, maxWidth: w * 0.31 });
      letter(g, text, w * 0.035, h * 0.4, h * 0.095, { fill: ink, edge, edgeWidth: 0.26, stretch: KIT_LAYOUT.stretch }); // 胸の小さな番号
    }
  });
  const sleeve = paint(128 * scale, 128 * scale, (g, w, h) => {
    g.fillStyle = kit.kit === 'halves' ? kit.trim : kit.shirt; g.fillRect(0, 0, w, h);
    if (kit.kit === 'hoops') { g.fillStyle = kit.trim; g.fillRect(0, h * 0.4, w, h * 0.3); }
    folds(g, w, h, 0.12);
    g.fillStyle = kit.kit === 'halves' ? kit.shirt : kit.trim; g.fillRect(0, h * 0.88, w, h * 0.12);
  });
  const pants = (leg) => paint(128 * scale, 128 * scale, (g, w, h) => {
    g.fillStyle = kit.shorts; g.fillRect(0, 0, w, h);
    folds(g, w, h, 0.16);
    g.fillStyle = kit.shorts === kit.trim ? kit.shirt : kit.trim;
    const half = leg ? 0.026 : 0.0172; // 腰は両脚ぶんを1周するので、細く描くと脚の線と同じ太さになる
    for (const u of [0.25, 0.75]) g.fillRect((u - half) * w, 0, w * half * 2, h);
  });
  const [shorts, shortsLeg] = [pants(false), pants(true)];
  const socks = paint(128 * scale, 128 * scale, (g, w, h) => {
    g.fillStyle = kit.socks ?? kit.shirt; g.fillRect(0, 0, w, h);
    folds(g, w, h, 0.1);
    g.fillStyle = kit.trim; g.fillRect(0, h * 0.06, w, h * 0.07); g.fillRect(0, h * 0.17, w, h * 0.04);
  });
  return {
    shirt, sleeve, shorts, shortsLeg, socks, colors: { shirt: kit.shirt, trim: kit.trim, shorts: kit.shorts, collar: kit.trim, ink },
    dispose() { for (const t of [shirt, sleeve, shorts, shortsLeg, socks]) t.dispose(); },
  };
}
},

'js/view3d/pitch.js': ($out) => {
Object.assign($out, { makePitch });
// 芝と白線。刈り目・擦れ・線は CanvasTexture に描き、葉の繊維・面の傾き・つやは、近くで効く細かい絵を重ねて出す。
// 刈り目は、芝の寝ている向きと見る向きで明るさが変わる（反対側から見ると、明るい帯と暗い帯が入れかわる）。
// ピッチは上下左右が対称なので、4分の1だけを高い解像度で描き、鏡のように折り返して貼る（容量を4分の1に抑えて線をくっきり出すため）。
const { Mesh, PlaneGeometry, MeshStandardMaterial, CanvasTexture, DataTexture, SRGBColorSpace, NoColorSpace, MirroredRepeatWrapping, RepeatWrapping, LinearFilter, LinearMipmapLinearFilter, RedFormat } = $use('vendor/three/three.module.min.js');
const { P } = $use('js/match/constants.js');
const { Rng } = $use('js/core/rng.js');

const QW = 41; // 4分の1の幅（m）。ピッチ34m＋外側7m
const QL = 60; // 4分の1の長さ（m）。ピッチ52.5m＋外側7.5m
const BAND = 7; // 刈り目の幅（m）。105mを15本に割るので、中央をまたいでも交互になる
const LINE = 0.12;

const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };

/**
 * 芝の擦れ。よく踏まれるゴール前・ペナルティスポット・センター付近・タッチライン際を、細かい土の粒と寝た芝で荒らす。
 * 丸いしみに見えないように、薄い下地の上へ、向きのそろわない短い筋と粒を散らす。
 */
function scuff(g, X, s, worn, rng) {
  const soil = ['118,98,62', '142,120,78', '96,82,50', '128,134,72'];
  const patch = (cx, cy, rx, ry, k) => {
    for (let i = 0; i < 9; i++) {
      const x = X(cx + rng.gauss(0, rx * 0.4));
      const y = (cy + rng.gauss(0, ry * 0.4)) * s;
      const r = rng.range(0.35, 0.8) * Math.max(rx, ry) * s;
      const f = g.createRadialGradient(x, y, 0, x, y, r);
      f.addColorStop(0, `rgba(${soil[i % 4]},${0.1 * k})`); f.addColorStop(1, `rgba(${soil[i % 4]},0)`);
      g.fillStyle = f; g.fillRect(x - r, y - r, r * 2, r * 2);
    }
    for (let i = 0; i < 620 * k * rx * ry; i++) {
      const x = X(cx + rng.gauss(0, rx * 0.55));
      const y = (cy + rng.gauss(0, ry * 0.55)) * s;
      g.strokeStyle = `rgba(${rng.pick(soil)},${rng.range(0.12, 0.42) * k})`;
      g.lineWidth = rng.range(0.8, 2.4);
      const a = rng.range(0, 6.3);
      const l = rng.range(1, 5);
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke();
    }
  };
  const k = 0.35 + worn;
  patch(0, P.HL - 1.1, 2.6, 1, k); // GKの立つところ
  patch(0, P.HL - P.SIX_D, 3.2, 0.8, k * 0.7);
  patch(0, P.HL - P.SPOT, 0.7, 0.5, k * 1.1);
  patch(0, 0, 0.8, 0.7, k * 0.6);
  for (let i = 0; i < 4 + worn * 16; i++) patch(P.HW - Math.abs(rng.gauss(0, 1)), rng.range(2, P.HL - 4), 0.7, 1.3, worn * 0.6);
  for (let i = 0; i < worn * 26; i++) patch(rng.range(0, 30), rng.range(0, P.HL - 2), rng.range(0.2, 0.7), rng.range(0.2, 0.7), worn * 0.55);
}

function turf(look, worn, rng) {
  const s = 25;
  const c = canvas(QW * s, QL * s);
  const g = c.getContext('2d');
  // 右端が縦の中心線、上端がハーフウェーライン
  const X = (x) => (QW - x) * s;
  g.fillStyle = look.apron; g.fillRect(0, 0, c.width, c.height);
  for (let i = 0; i * BAND < QL; i++) {
    const y0 = i === 0 ? 0 : (i - 0.5) * BAND;
    const y1 = Math.min((i + 0.5) * BAND, P.HL);
    if (y0 >= P.HL) break;
    g.fillStyle = look.grass[i % 2];
    g.fillRect(X(P.HW), y0 * s, P.HW * s, (y1 - y0) * s);
  }
  // 色むら
  for (let i = 0; i < 260; i++) {
    const r = rng.range(20, 90);
    const x = rng.next() * c.width;
    const y = rng.next() * c.height;
    const k = g.createRadialGradient(x, y, 0, x, y, r);
    const dark = rng.chance(0.5);
    k.addColorStop(0, dark ? 'rgba(10,40,10,.075)' : 'rgba(190,220,110,.05)'); k.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = k; g.fillRect(x - r, y - r, r * 2, r * 2);
  }
  scuff(g, X, s, worn, rng);
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  return t;
}

/** 競技規則どおりの寸法の白線（白=線、黒=芝）。線は区画の内側に含めて引く */
function lines() {
  const s = 34;
  const c = canvas(QW * s, QL * s);
  const g = c.getContext('2d');
  g.fillStyle = '#000'; g.fillRect(0, 0, c.width, c.height);
  g.strokeStyle = '#fff'; g.fillStyle = '#fff'; g.lineWidth = LINE * s;
  const X = (x) => (QW - x) * s;
  const Y = (y) => y * s;
  const h = LINE / 2;
  const path = (pts) => { g.beginPath(); pts.forEach(([x, y], i) => (i ? g.lineTo(X(x), Y(y)) : g.moveTo(X(x), Y(y)))); g.stroke(); };
  path([[-1, P.HL - h], [P.HW - h, P.HL - h], [P.HW - h, -1]]); // ゴールラインとタッチライン
  g.fillRect(X(P.HW), 0, P.HW * s, (LINE / 2) * s); // ハーフウェーライン（半分の太さを折り返して12cm）
  path([[P.BOX_HW - h, P.HL], [P.BOX_HW - h, P.HL - P.BOX_D + h], [-1, P.HL - P.BOX_D + h]]);
  path([[P.SIX_HW - h, P.HL], [P.SIX_HW - h, P.HL - P.SIX_D + h], [-1, P.HL - P.SIX_D + h]]);
  g.beginPath(); g.arc(X(0), Y(0), (P.CIRCLE - h) * s, 0, Math.PI * 2); g.stroke(); // センターサークル
  g.beginPath(); g.arc(X(0), Y(0), 0.15 * s, 0, 7); g.fill();
  g.beginPath(); g.arc(X(0), Y(P.HL - P.SPOT), 0.13 * s, 0, 7); g.fill();
  // 弧は、描く範囲を角度で決める。円を描いて切り抜き（clip）で消すと、切り抜きが効かない iPhone で、エリアの中まで円が残る
  const end = Math.asin((P.BOX_D - h - P.SPOT) / (P.CIRCLE - h)); // エリアの線の太さの真ん中で止め、弧の端を線の中に隠す
  g.beginPath(); g.arc(X(0), Y(P.HL - P.SPOT), (P.CIRCLE - h) * s, end - Math.PI, -end); g.stroke(); // ペナルティアーク：エリアの外側だけ
  g.beginPath(); g.arc(X(P.HW), Y(P.HL), (1 - h) * s, -Math.PI / 2, 0); g.stroke(); // コーナーアーク：ピッチの内側の4分の1だけ
  const t = new CanvasTexture(c);
  t.colorSpace = NoColorSpace; t.format = RedFormat;
  return t;
}

const LEAF = 1.35; // 葉の絵1枚ぶんの広さ（m）

/** 近くで見たときの芝の葉。継ぎ目なく並ぶ。赤・緑=面の傾き、青=高さ、透明度の欄=つやのむら */
function blades(rng, rich) {
  const n = rich ? 512 : 256;
  const c = canvas(n, n);
  const g = c.getContext('2d', { willReadFrequently: true });
  g.fillStyle = '#3c3c3c'; g.fillRect(0, 0, n, n);
  g.lineCap = 'round';
  const count = rich ? 9000 : 3000;
  for (let i = 0; i < count; i++) {
    const x = rng.next() * n;
    const y = rng.next() * n;
    const l = rng.range(9, 24);
    const dx = rng.gauss(0, 6);
    const v = Math.round(50 + 180 * (i / count) + rng.range(-24, 24)); // あとから描く葉ほど上にある
    g.strokeStyle = `rgba(${v},${v},${v},.8)`; g.lineWidth = rng.range(1.2, 2.7);
    for (const ox of [-n, 0, n]) for (const oy of [-n, 0, n]) { if (x + ox < -30 || x + ox > n + 30 || y + oy < -30 || y + oy > n + 30) continue; g.beginPath(); g.moveTo(x + ox, y + oy); g.quadraticCurveTo(x + ox + dx * 0.3, y + oy - l * 0.6, x + ox + dx, y + oy - l); g.stroke(); }
  }
  const src = g.getImageData(0, 0, n, n).data;
  const at = (x, y) => src[(((y + n) % n) * n + ((x + n) % n)) * 4];
  const out = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const dx = (at(x - 1, y) - at(x + 1, y)) / 90;
    const dy = (at(x, y + 1) - at(x, y - 1)) / 90;
    const l = 127 / Math.hypot(dx, dy, 1);
    const o = ((n - 1 - y) * n + x) * 4;
    out[o] = 128 + dx * l; out[o + 1] = 128 - dy * l; out[o + 2] = at(x, y); out[o + 3] = 128 + 90 * Math.sin(x * 0.0123 * 2 + y * 0.0245) * Math.sin(y * 0.0123 * 4);
  }
  const t = new DataTexture(out, n, n);
  t.colorSpace = NoColorSpace; t.wrapS = RepeatWrapping; t.wrapT = RepeatWrapping; t.magFilter = LinearFilter; t.minFilter = LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true;
  return t;
}

/** カテゴリごとの芝の荒れ方 */
const wornOf = (div) => [0.12, 0.3, 0.6, 0.05][div] ?? 0.3;

/**
 * @param o {worn: 荒れ方 0〜1, wet: 雨か, seed, anisotropy, cross: 縦にも刈り目を入れるか（J1の格子模様）, rich: 細かい葉の絵を使うか}
 */
function makePitch(look, { worn = 0, wet = false, seed = 1, anisotropy = 8, cross = false, rich = true } = {}) {
  const rng = new Rng(seed);
  const map = turf(look, worn, rng);
  const mask = lines();
  const detail = blades(rng, rich);
  for (const t of [map, mask]) { t.wrapS = MirroredRepeatWrapping; t.wrapT = MirroredRepeatWrapping; t.repeat.set(2, 2); t.anisotropy = anisotropy; }
  const mat = new MeshStandardMaterial({ map, roughness: wet ? 0.5 : 0.86, metalness: 0, envMapIntensity: wet ? 0.95 : 0.55 });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uMask = { value: mask };
    sh.uniforms.uDetail = { value: detail };
    sh.uniforms.uWet = { value: wet ? 1 : 0 };
    sh.uniforms.uCross = { value: cross ? 1 : 0 };
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vG;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvG = position.xy;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform sampler2D uMask; uniform sampler2D uDetail; uniform float uWet; uniform float uCross; varying vec2 vG;
        float mown(float m) { float k = mod(m / ${BAND.toFixed(1)} + 0.5, 2.0); float w = 0.02 + fwidth(m) * 0.3; return smoothstep(1.0 - w, 1.0 + w, k) * (1.0 - smoothstep(2.0 - w, 2.0, k)) * 2.0 - 1.0; }`)
      .replace('#include <map_fragment>', `#include <map_fragment>
        // 近くでは葉の模様を見せ、遠くではちらつかないように消す
        float px = max(length(dFdx(vG)), length(dFdy(vG)));
        float near = 1.0 - smoothstep(0.008, 0.075, px);
        vec4 leaf = texture2D(uDetail, vG * ${(1 / LEAF).toFixed(4)});
        vec4 wide = texture2D(uDetail, vG * 0.041 + 0.37);
        float high = leaf.b - 0.52;
        float paint;
        {
          vec3 turfRay = normalize((vec4(normalize(vViewPosition), 0.0) * viewMatrix).xyz);
          // 刈り目。向こうへ寝た芝は明るく、手前へ寝た芝は暗く見える
          float inside = step(abs(vG.x), ${P.HW.toFixed(1)}) * step(abs(vG.y), ${P.HL.toFixed(1)});
          float sheen = -mown(abs(vG.y)) * turfRay.z * 0.105;
          sheen += uCross * mown(abs(vG.x)) * (0.035 + 0.05 * turfRay.x);
          diffuseColor.rgb *= 1.0 + sheen * inside;
          // 葉先は明るい黄緑、根もとは暗い緑
          diffuseColor.rgb *= mix(vec3(1.0), mix(vec3(0.42, 0.5, 0.42), vec3(1.42, 1.34, 1.12), leaf.b), near * 0.86);
          diffuseColor.rgb *= 1.0 + (wide.b - 0.52) * 0.2 + (wide.a - 0.5) * 0.12;
          diffuseColor.rgb *= 1.0 - uWet * 0.24;
          // 線：拡大されるときだけ縁を立て、縮むときはなめらかなまま使う。近くでは葉の高さで縁がわずかに欠ける
          float m = texture2D(uMask, vMapUv).r;
          float w = max(fwidth(m) * 0.9, 0.02);
          float cut = 0.5 - high * 0.5 * near;
          float sharp = smoothstep(cut - w, cut + w, m);
          paint = mix(sharp, min(1.0, m * 1.15), smoothstep(0.5, 1.1, px * 34.0)) * 0.93;
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.8, 0.84, 0.8) * (1.0 + high * 0.75 * near), paint);
        }`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = clamp(roughnessFactor + (0.5 - leaf.b) * 0.3 * near + (wide.a - 0.5) * mix(0.1, 0.5, uWet) + paint * 0.06, 0.16, 1.0);`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        {
          vec2 tilt = (leaf.xy * 2.0 - 1.0) * near * mix(0.85, 0.5, uWet) + (wide.xy * 2.0 - 1.0) * 0.1;
          normal = normalize((viewMatrix * vec4(tilt.x, 1.0, -tilt.y, 0.0)).xyz);
        }`);
  };
  const mesh = new Mesh(new PlaneGeometry(QW * 2, QL * 2), mat);
  mesh.rotation.x = -Math.PI / 2;
  mesh.receiveShadow = true;
  mesh.matrixAutoUpdate = false;
  mesh.updateMatrix();
  return { mesh, dispose() { map.dispose(); mask.dispose(); detail.dispose(); mat.dispose(); mesh.geometry.dispose(); } };
}
Object.assign($out, { wornOf });
},

'js/view3d/press-shots.js': ($out) => {
Object.assign($out, { castPress, takePress });
// 新聞の一面に使う「試合の写真」の撮り方。場面ごとの立ち位置・姿勢・カメラの表と、1枚写すまでの手順だけを持つ。
// 舞台（スタジアム・芝・選手・レンズ）は、試合が終わった直後なら試合の画面（view.js）のものを、試合を操作しなかった日は press-stage.js が組んだものを使う。
//
// 座標は写真の中のもの：x=右、y=奥、z=高さ。主役の足もとが (0, 0)、カメラは手前（−y）にいる。向き（face）は度で、0=カメラのほう、＋で写真の右を向く。
// 主役は写真の左寄りに置き、右は縦の見出しのために空ける。
const { markOf } = $use('js/core/strike.js');
const { REST, Motion } = $use('js/player/motion.js');
const { heroAt } = $use('js/view3d/lens.js');
const { headingOf } = $use('js/view3d/space.js');

const DEG = Math.PI / 180;
const joy = (speed = 0, stride = 0) => ({ joy: true, speed, stride });
const sad = (speed = 0, stride = 0) => ({ sad: true, speed, stride });
const run = (speed, stride, more) => ({ speed, stride, ...more });
const kick = (type, pow, t) => ({ strike: { t, way: 'step', from: markOf('step') }, kick: { type, pow } }); // t=ボールに当たってからの秒数（core/strike.js）
const act = (kind, t = 0, side = 1, more) => ({ act: { kind, t, side }, ...more });

/**
 * 場面の表。
 *   spot  立つ所 [x, y] と、カメラが向くほう（度。0=敵のゴール裏、90=右のスタンド、180=自陣のゴール裏、-90=左のスタンド）
 *   cam   d=主役までの距離 z=カメラの高さ fov=画角（縦） top=髪のてっぺんが写る高さ（写真の上から、高さに対する割合） left=主役が写る横の場所
 *   me / mates / foes  {x, y, z, face, seed: 喜び方や落ちこみ方の型, ...motion.js の状態}　ball [x, y, z]、または 'hands'（手の中）。z を 'brow' にすると、背の高さに合わせて、主役の額の前に置く
 */
const BROW = 0.28; // 髪のてっぺんから、額で当てるボールの下のはしまで（m）
const SHOTS = Object.freeze({
  // ---- 得点と勝利
  roar: { spot: [16, 22, 68], cam: { d: 6.4, z: 0.8, fov: 17, top: 0.21, left: 0.37 }, me: { face: 14, seed: 2, ...joy(5.4, 0.9) }, mates: [{ x: 1.05, y: 2.7, face: -8, seed: 1, ...joy(5, 2.4) }, { x: -1.15, y: 3.6, face: 20, seed: 2, ...joy(5.6, 4) }], foes: [{ x: 2.1, y: 8.5, face: 60, seed: 1, ...sad() }] },
  wings: { spot: [-16, 24, -70], cam: { d: 7.2, z: 0.7, fov: 17.5, top: 0.2, left: 0.38 }, me: { face: 8, seed: 0, ...joy(6, 2.2) }, mates: [{ x: 1.35, y: 3.2, face: -12, seed: 2, ...joy(5.4, 0.6) }], foes: [{ x: -1.3, y: 8, face: -50, seed: 2, ...sad() }] },
  finger: { spot: [17, 18, 80], cam: { d: 6, z: 0.95, fov: 16.5, top: 0.23, left: 0.36 }, me: { face: 18, seed: 1, ...joy(4.2, 0.4) }, mates: [{ x: 1.05, y: 2.4, face: -14, seed: 2, ...joy(5, 3) }], foes: [] },
  ballhold: { spot: [0, 14, 22], cam: { d: 5.6, z: 1, fov: 19, top: 0.29, left: 0.36 }, me: { face: 10, seed: 0, ...act('lift', 0) }, mates: [{ x: 1.15, y: 2.6, face: -16, seed: 2, ...act('clap') }, { x: -1.15, y: 3.2, face: 18, seed: 2, ...joy() }], foes: [], ball: 'hands' },
  // ---- 攻める
  strike: { spot: [6, 24, 74], cam: { d: 7.4, z: 0.42, fov: 17.2, top: 0.17, left: 0.33 }, me: { face: 26, ...kick('shot', 1, 0.14) }, foes: [{ x: 1.25, y: 2.4, face: -60, ...act('block', 1, 1) }], ball: [0.5, -2.7, 0.42] },
  dribble: { spot: [15, 10, 62], cam: { d: 7, z: 0.5, fov: 17, top: 0.17, left: 0.37 }, me: { face: 20, ...run(6.6, 2.1, { ball: true, lean: 2 }) }, foes: [{ x: 1.0, y: 1.7, face: 12, ...run(6.6, 4.6) }], ball: [0.45, -0.95, 0] },
  pass: { spot: [-8, 4, -58], cam: { d: 7, z: 0.55, fov: 17, top: 0.17, left: 0.34 }, me: { face: 24, ...kick('curve', 0.85, 0.12) }, foes: [{ x: 1.15, y: 2.6, face: -20, ...run(4.6, 1.2) }], ball: [0.5, -2.2, 0.12] },
  // ---- 守る
  tackle: { spot: [-12, -18, -66], cam: { d: 7, z: 0.46, fov: 15.8, top: 0.44, left: 0.33 }, me: { face: 52, slide: 0.2 }, foes: [{ x: 0.5, y: 1.1, face: 34, ...run(6, 0.9, { stun: 0.1 }) }], ball: [0.5, -0.8, 0.05] },
  header: { spot: [6, -26, 160], cam: { d: 6.4, z: 0.7, fov: 19, top: 0.24, left: 0.36 }, me: { face: 26, z: 0.3, ...act('head', 0.06) }, foes: [{ x: 0.7, y: 0.75, z: 0.05, face: 20, ...act('leap', 0.8) }], ball: [0.3, -0.45, 'brow'] },
  // ---- GK
  dive: { spot: [0.4, -49.6, 180], cam: { d: 7.2, z: 0.5, fov: 20, top: 0.33, left: 0.47 }, me: { face: 0, dive: { k: 0.94, side: 1, z: 1.3, big: true } }, foes: [], ball: 'hands' },
  claim: { spot: [1.2, -48.8, 172], cam: { d: 6.6, z: 0.6, fov: 21, top: 0.3, left: 0.37 }, me: { face: 8, ...act('claim', 0.5) }, foes: [{ x: 0.85, y: 0.9, face: -14, ...act('leap', 0.7) }], mates: [{ x: -1, y: 1.5, face: 16, ...run(3, 1) }], ball: 'hands' },
  clutch: { spot: [-0.6, -49, 172], cam: { d: 5.6, z: 0.9, fov: 17.5, top: 0.19, left: 0.36 }, me: { face: 14, ...act('hold') }, mates: [{ x: 1.05, y: 2.4, face: -10, seed: 2, ...joy() }], foes: [], ball: 'hands' },
  // ---- 敗戦、不調
  hands: { spot: [14, 6, 78], cam: { d: 5.8, z: 1, fov: 15.8, top: 0.19, left: 0.36 }, me: { face: 20, seed: 1, ...sad() }, foes: [{ x: 1.15, y: 6, face: 6, seed: 2, ...joy() }, { x: -1.5, y: 7.4, face: 14, seed: 0, ...joy() }], mates: [] },
  knees: { spot: [-13, -4, -76], cam: { d: 6, z: 0.8, fov: 15.4, top: 0.22, left: 0.36 }, me: { face: 30, seed: 0, ...sad() }, foes: [{ x: 1.2, y: 5.6, face: -10, seed: 0, ...joy() }], mates: [] },
  alone: { spot: [8, -10, 40], cam: { d: 6.4, z: 1.15, fov: 16.4, top: 0.18, left: 0.36 }, me: { face: 200, seed: 1, ...sad(1.2, 0.7) }, foes: [], mates: [] },
});
for (const s of Object.values(SHOTS)) Object.freeze(s);

/** 大きく写す絵の形（幅, 高さ）。紙面の写真の枠より少し縦に長く、小さい画面では上下が切れる */
const PHOTO = Object.freeze({ w: 1000, h: 1120 });

const front = (face) => -Math.PI / 2 + face * DEG;

/**
 * 写真に写る人を選ぶ。攻める場面には攻めの選手と相手の守り、守る場面にはその逆が写るように、並びの前後を使い分ける
 * @param name SHOTS の名前  @param o {me: 自分（出場しなかった日は null）, mine, foes: 両チームの選手（pos を持ち、守る側から順に並ぶ。試合の途中なら、出場枠の番号 i も持つ）}
 * @returns {me, mates, foes} それぞれ、渡した選手そのもの。人が足りなければ、少ないまま返す
 */
function castPress(name, { me, mine, foes }) {
  const { spot, mates = [], foes: rivals = [] } = SHOTS[name];
  // 試合の画面では、体は出場枠ごとに1つしかない。自分と入れ替わりで出た選手は同じ枠なので、自分と一緒には写せない
  const mySlot = me?.i;
  const field = (list) => list.filter((p) => p !== me && p.pos !== 'GK' && (mySlot === undefined || p.i !== mySlot));
  const ahead = spot[1] > 0;
  const ours = ahead ? field(mine).reverse() : field(mine);
  const hero = me ?? field(mine).at(-1);
  return { me: hero, mates: ours.filter((p) => p !== hero).slice(0, mates.length), foes: (ahead ? field(foes) : field(foes).reverse()).slice(0, rivals.length) };
}

/**
 * 1枚写して、絵（canvas）を返す。端末が3Dを止めていて写らなかったら null。人もカメラも光も動かしたまま戻さないので、舞台をたたむ直前に呼ぶ。
 * @param set {gl, scene, rig, lens（なければ null）, stadium, sun, feet, ball, me: Footballer, mates, foes: Footballer の並び, all: 場面にいる全員}
 * @param name SHOTS の名前  @param o {down: 沈んだ場面か（光を抑え、観客も静かにする）}
 */
function takePress(set, name, { down = false } = {}) {
  const shot = SHOTS[name];
  const { gl, rig, lens } = set;
  const [sx, sy, look] = shot.spot;
  const turn = look * DEG; // カメラの向き（0=奥、＋で右回り）
  const [c, s] = [Math.cos(turn), Math.sin(turn)];
  const place = (x, y) => ({ x: sx + x * c + y * s, y: sy - x * s + y * c });

  for (const b of set.all) b.group.visible = false;
  set.feet.begin();
  const pose = (body, o) => {
    if (!body) return null;
    const { x = 0, y = 0, z = 0, face = 0, seed, ...state } = o;
    const at = place(x, y);
    const was = body.motion;
    body.motion = new Motion({ foot: was.foot, seed: seed ?? was.seed });
    body.group.visible = true;
    body.fade(1);
    body.setShadow(true);
    body.group.position.set(at.x, z, -at.y);
    body.group.rotation.y = headingOf(front(face) - turn);
    const full = { ...REST, ...state };
    for (let i = 0; i < 46; i++) body.pose(full, 0.02);
    body.group.updateMatrixWorld(true);
    set.feet.put(at.x, at.y, z, body);
    return body;
  };
  const me = pose(set.me, shot.me);
  (shot.mates ?? []).forEach((o, i) => pose(set.mates[i], o));
  (shot.foes ?? []).forEach((o, i) => pose(set.foes[i], o));
  set.feet.end();

  // カメラ：主役の髪のてっぺんが決めた高さに、体が決めた横の場所に写るように、向きを逆算する
  const { d, z, fov, top, left } = shot.cam;
  const half = Math.tan((fov * DEG) / 2);
  const crown = me.crown();
  const pitch = Math.atan2(z - crown, d) + Math.atan((1 - 2 * top) * half); // 見下ろすほど＋
  const aside = Math.atan((1 - 2 * left) * half * (PHOTO.w / PHOTO.h));
  const eye = place(0, -d);
  rig.resize(PHOTO.w, PHOTO.h);
  rig.shake = 0;
  gl.setPixelRatio(1);
  gl.setSize(PHOTO.w, PHOTO.h, false);
  rig.pose({ x: eye.x, y: z, z: -eye.y, yaw: turn + aside, pitch, fov, shift: 0 });

  const { ball } = set;
  if (shot.ball) {
    const m = ball.mesh;
    if (shot.ball === 'hands') me.grab(m.position, 'hands');
    else { const [bx, by, bz] = shot.ball; const at = place(bx, by); m.position.set(at.x, (bz === 'brow' ? crown - BROW : bz) + 0.11, -at.y); ball.shadow.position.set(at.x, 0.018, -at.y); }
    m.scale.setScalar(1);
    m.rotation.set(0.5, 0.9, 0.2);
    ball.shadow.visible = shot.ball !== 'hands';
  }
  ball.mesh.visible = Boolean(shot.ball);
  ball.trail.visible = false; ball.ghost.visible = false; ball.streak.visible = false;
  if (!shot.ball) ball.shadow.visible = false;

  // 主な光は、カメラの左後ろの上から当てて、顔と胸をはっきり見せる（写真を撮る人が、光を背にして立つのと同じ）
  const key = place(-26, -40);
  const { sun } = set;
  sun.look = { ...sun.look, sunAt: [key.x - sx, 40, -(key.y - sy)] };
  sun.reach(5);
  const mid = place(0.4, 1.4);
  sun.follow(mid.x, -mid.y);
  gl.toneMappingExposure = set.stadium.look.exposure * (down ? 1.02 : 1.16);
  set.stadium.update(0, down ? 0.1 : 1, down ? 0 : 0.5, rig.cam);
  const { lamps } = set.stadium.look;
  const hero = heroAt(rig.project(sx, sy, 1.2), PHOTO.w, PHOTO.h);
  if (lens) lens.render(set.scene, rig.cam, { from: d + 0.9, to: d + 13, blur: 1, radius: 15, glow: 0.2 + 0.3 * lamps, edge: down ? 0.6 : 0.42, punch: down ? 0.36 : 0.5, center: hero, hero });
  else gl.render(set.scene, rig.cam);
  const out = document.createElement('canvas');
  out.width = PHOTO.w; out.height = PHOTO.h;
  out.getContext('2d').drawImage(gl.domElement, 0, 0, PHOTO.w, PHOTO.h);
  return gl.getContext().isContextLost() ? null : out;
}
Object.assign($out, { SHOTS, PHOTO });
},

'js/view3d/render-kit.js': ($out) => {
Object.assign($out, { openRenderer, cutTies, closeRenderer, letGo, breather, warmUp, drawn, keepColors, environment, lightScene, watchLoss });
// 描画の土台。試合・特訓・見せ場・写真が、同じ調子（ACESの階調・sRGB・影・周りの映り込み）で描けるようにまとめる。
const { ACESFilmicToneMapping, BackSide, Color, Mesh, PCFSoftShadowMap, PMREMGenerator, SRGBColorSpace, Scene, ShaderMaterial, SphereGeometry, Vector3, WebGLRenderer } = $use('vendor/three/three.module.min.js');
const { rimColor } = $use('js/player/skin-light.js');

/** 画質：影の細かさ、影を落とす人数、画素の細かさの上限、周りの映り込みの絵の大きさ */
const QUALITY = Object.freeze({
  high: Object.freeze({ shadow: 1024, casters: 14, ratio: 2, env: 128, rich: true }),
  light: Object.freeze({ shadow: 512, casters: 5, ratio: 1.25, env: 64, rich: false }),
});

/** @param o {canvas?, alpha?, keep?: 描いた絵をあとで読み出すか, exposure} */
function openRenderer({ canvas, alpha = false, keep = false, exposure = 1 } = {}) {
  const gl = new WebGLRenderer({ canvas, alpha, antialias: true, powerPreference: 'high-performance', stencil: false, preserveDrawingBuffer: keep });
  gl.outputColorSpace = SRGBColorSpace;
  gl.toneMapping = ACESFilmicToneMapping;
  gl.toneMappingExposure = exposure;
  gl.shadowMap.enabled = true;
  gl.shadowMap.type = PCFSoftShadowMap;
  // シェーダーの誤りの問い合わせは、組み立てが終わるまで画面を待たせるので、ふだんは行わない
  gl.debug.checkShaderErrors = false;
  return gl;
}

/**
 * 画面を閉じるとき、形や材質を捨てる前に呼ぶ。
 * three.js は、反射の計算に使う表（dfgLUT）を1枚だけ作って全部の画面で使い回し、その表が、使った描画の道具を覚えつづける。
 * 表の側から縁を切らないと、閉じた画面の canvas と部品が、ページを閉じるまでメモリに残る
 */
function cutTies(gl, scene) {
  let table = null;
  scene.traverse((o) => { for (const m of [o.material].flat()) if (m) table ??= gl.properties.get(m).uniforms?.dfgLUT?.value ?? null; });
  table?.dispose(); // GPU の分と縁だけ。ほかの画面が使うときは、自動で送り直される
}

/** 描画の道具を手放す。画面を行き来しても、描画の枠が端末の上限までたまらないように、すぐ返す。端末が描画を止めているあいだは、枠はもう取り上げられているので、返すものが無い */
function closeRenderer(gl) {
  gl.dispose();
  if (!gl.getContext().isContextLost()) gl.forceContextLoss();
}

/**
 * 端末が描画を止めた瞬間に、three.js の側に残っている控えを捨てる。
 * GPU に置いたものは、このとき全部消えている。控えを残したまま描画が戻ると、あとで画面の大きさを変えたときや閉じたときに、もう無いものを消そうとして警告が出る。
 * 形・材質・絵そのものは残るので、戻ったら自動で送り直される
 * @param scenes 描いていた場面  @param more そのほかに dispose できるもの（映り込みの絵、レンズ）。無いもの（null）は飛ばす
 */
function letGo(gl, scenes, more = []) {
  const gone = new Set(more.filter(Boolean));
  for (const scene of scenes) scene.traverse((o) => {
    if (o.isLight || o.isInstancedMesh) gone.add(o); // 影の絵と、1つずつの置き場所
    if (o.geometry) gone.add(o.geometry);
    if (o.skeleton?.boneTexture) gone.add(o.skeleton.boneTexture);
    for (const m of [o.material].flat()) {
      if (!m) continue;
      gone.add(m);
      for (const t of Object.values(m)) if (t?.isTexture) gone.add(t); // まだ画面に入っていない選手の絵も、影を描くときに送られている
      for (const u of Object.values(gl.properties.get(m).uniforms ?? {})) if (u?.value?.isTexture) gone.add(u.value); // 自作の描き方で使う絵と、three.js が材質へ足した表
    }
  });
  for (const x of gone) x.dispose();
}

const SLICE = 14; // ひと息つくまでに続ける時間（ms）。画面の1コマぶん
const LONGEST = 8000; // GPUの返事を待つ、いちばん長い時間（ms）。返事をしない端末でも、先へ進めるように
const pause = (ms = 0) => new Promise((r) => { setTimeout(r, ms); });

/**
 * 長い仕事の合間に呼ぶ「ひと息」を作る。前のひと息から SLICE ミリ秒たっていなければ、休まずに続ける（休むたびに数ミリ秒かかるので、細かい仕事ごとには休まない）。
 * 休んでいるあいだに、画面の描き直しと、たまっている指の操作が通る
 */
function breather() {
  let last = performance.now();
  return async () => {
    if (performance.now() - last < SLICE) return;
    await pause();
    last = performance.now();
  };
}

/**
 * はじめて描くときにかかる時間を、先に少しずつ済ませる。シェーダーを1つずつ組み立て、絵を1枚ずつGPUへ送り、そのたびにひと息ついて、画面と指の操作を通す。
 * シェーダーをまとめて頼むと、できあがりを1つ聞いただけで全部の完成まで待たされる端末がある（Safari に報告がある。WebKit の不具合 251514）ので、1つ頼んでは待つ
 * @param jobs [{objects: 描くもの, scene: 光の当たり方を決める場面, cam, target: 描く先（null は画面）}]。描く先で、要るシェーダーが変わる
 * @param rest breather() の返り値  @param wanted まだ続ける意味があるかを返す関数。画面を閉じたときや、端末が描画を止めたときに false を返す
 */
async function warmUp(gl, jobs, rest, wanted) {
  const until = performance.now() + LONGEST;
  const going = () => wanted() && performance.now() < until;
  const known = new Set(gl.info.programs);
  const sent = new Set();
  for (const { objects, scene, cam, target } of jobs) {
    for (const o of objects) {
      if (!going()) return;
      gl.setRenderTarget(target);
      gl.compile(o, cam, scene);
      gl.setRenderTarget(null);
      for (const p of gl.info.programs.filter((x) => !known.has(x))) {
        known.add(p);
        while (going() && !p.isReady()) await pause(8);
        if (!going()) return;
        p.getUniforms(); // できあがりを知らせない端末では、ここで1つ分だけ待つ
        await rest();
      }
      for (const t of [o.material].flat().flatMap((m) => Object.values(m))) {
        if (!t?.isTexture || !t.image || t.isRenderTargetTexture || sent.has(t)) continue;
        if (!going()) return;
        sent.add(t);
        gl.initTexture(t);
        await rest();
      }
    }
  }
}

/**
 * いま頼んだ絵を、GPUが描き終えるまで待つ。はじめの1コマは、描き方の用意が GPU の側でも要るので、命令を出し終えても、すぐには映らない
 * @param wanted warmUp と同じ
 */
async function drawn(gl, wanted) {
  const g = gl.getContext();
  const mark = g.fenceSync(g.SYNC_GPU_COMMANDS_COMPLETE, 0);
  if (!mark) { await pause(); return; }
  g.flush();
  const until = performance.now() + LONGEST;
  do await pause(4); while (wanted() && performance.now() < until && g.clientWaitSync(mark, 0, 0) === g.TIMEOUT_EXPIRED);
  g.deleteSync(mark);
}

/** 看板・矢印・照明のにじみなど、画面に出る色をそのまま決めてある材料は、階調を変えない */
function keepColors(root) {
  root.traverse((o) => { for (const m of [o.material].flat()) if (m && (m.isMeshBasicMaterial || m.isSpriteMaterial || m.isLineBasicMaterial) && m.toneMapped) { m.toneMapped = false; m.needsUpdate = true; } });
}

/**
 * 周りの映り込み（IBL）。夜空・スタンド・照明・芝の照り返しを式で描いた小さな場面から作る。画像は読み込まない。
 * @param look lookOf の返り値  @param club クラブの色（スタンドの下側に、看板の光として少しだけ混ぜる）
 * @returns {texture, dispose()}
 */
function environment(gl, look, { club = '#888888', size = 128 } = {}) {
  const scene = new Scene();
  const c = (x, k = 1) => new Color(x).multiplyScalar(k);
  const lit = look.lamps;
  const material = new ShaderMaterial({
    side: BackSide, depthWrite: false,
    uniforms: {
      top: { value: c(look.top, lit ? 1.4 : 1.25) }, mid: { value: c(look.mid, lit ? 1.4 : 1.3) }, low: { value: c(look.low, lit ? 1.2 : 1.4) }, grass: { value: c(look.grass[0], lit ? 0.85 : 1.2) },
      lamp: { value: c(look.lamp, 26 * lit) }, sun: { value: c(look.sun[0], lit > 0.9 ? 0 : 34) }, sunAt: { value: new Vector3(...look.sunAt).normalize() }, board: { value: c(club, 0.55 * (0.4 + lit)) },
    },
    vertexShader: 'varying vec3 vP; void main() { vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `
      varying vec3 vP; uniform vec3 top, mid, low, grass, lamp, sun, sunAt, board;
      void main() {
        vec3 d = normalize(vP);
        vec3 col = mix(low, mid, smoothstep(0.02, 0.26, d.y)); col = mix(col, top, smoothstep(0.2, 0.75, d.y));
        // 芝の照り返し。足もとに近いほど明るい
        col = mix(col, grass * (0.55 + 0.45 * smoothstep(0.0, -0.7, d.y)), smoothstep(0.03, -0.05, d.y));
        // スタンドの暗い帯と、ピッチを囲む看板の光
        float stand = smoothstep(-0.02, 0.03, d.y) * smoothstep(0.2, 0.14, d.y);
        col = mix(col, vec3(0.05, 0.055, 0.07), stand * 0.75);
        col += board * smoothstep(0.035, 0.0, abs(d.y - 0.005));
        // 四隅の投光器。横に長い光の面
        for (int i = 0; i < 4; i++) {
          float a = 0.86 + float(i) * 1.5708;
          vec3 l = normalize(vec3(cos(a), 0.44, sin(a)));
          vec3 side = normalize(cross(vec3(0.0, 1.0, 0.0), l));
          vec2 q = vec2(dot(d, side) / 0.17, (d.y - l.y) / 0.075);
          col += lamp * smoothstep(1.15, 0.7, max(abs(q.x), abs(q.y))) * step(0.0, dot(d, l));
        }
        col += sun * smoothstep(0.984, 0.996, dot(d, sunAt));
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  const dome = new Mesh(new SphereGeometry(10, 32, 20), material);
  scene.add(dome);
  const maker = new PMREMGenerator(gl);
  const keep = gl.toneMapping;
  const target = maker.fromScene(scene, 0.02, 0.1, 40, { size });
  gl.toneMapping = keep;
  maker.dispose(); material.dispose(); dome.geometry.dispose();
  return { texture: target.texture, dispose() { target.dispose(); } };
}

/**
 * 場面に、周りの映り込みと縁の光を入れる。
 * @returns {texture, renew(), dispose()} dispose は片づけで呼ぶ。renew は、端末が描画を止めて戻ったとき（watchLoss）に呼ぶ
 */
function lightScene(gl, scene, look, o) {
  let made = environment(gl, look, o);
  const env = {
    get texture() { return made.texture; },
    /** 映り込みの絵は GPU の中にしか無く、描画が止まると消えて場面が暗くなるので、作り直す（前の絵は、止まったときに letGo で捨ててある） */
    renew() { made = environment(gl, look, o); scene.environment = made.texture; },
    dispose() { made.dispose(); },
  };
  scene.environment = env.texture;
  scene.environmentIntensity = look.env;
  (rimColor.value ??= new Color()).set(look.rimTint).multiplyScalar(look.rim);
  return env;
}

/**
 * 端末が3Dの描画を止めたこと（ほかのアプリの負荷や、長い画面ロックのあとなど）と、戻ったことを見張る。
 * 止まっているあいだの canvas は白く抜けるので隠す。
 * @param o {gone: 止まったときに呼ぶ（letGo で控えを捨てる）, back: 戻ったときに呼ぶ}
 * @returns {lost: 止まっているか, stop()}
 */
function watchLoss(canvas, { gone, back }) {
  const show = (on) => { canvas.style.visibility = on ? '' : 'hidden'; };
  const onLost = (e) => { e.preventDefault(); watch.lost = true; show(false); gone(); };
  const onBack = () => { watch.lost = false; show(true); back(); };
  const watch = {
    lost: false,
    stop() { canvas.removeEventListener('webglcontextlost', onLost); canvas.removeEventListener('webglcontextrestored', onBack); },
  };
  canvas.addEventListener('webglcontextlost', onLost);
  canvas.addEventListener('webglcontextrestored', onBack);
  return watch;
}

/**
 * 端末が追いつかないときに、画素の細かさを落とす。90コマごとに真ん中の値を見て、少しずつ下げる。
 * どこまで下げたかは覚えておき、次の試合や特訓は、はじめからその細かさで描く。
 * 画素を6割まで減らしても速くならないなら、原因は画素の数ではない（省電力モードで毎秒30コマに抑えられている など）。
 * 粗くするだけ損なので、元の細かさへ戻して、以後は触らない。
 */
let settled = 1;
let limited = false; // 画素を減らしても速くならない端末・設定か
class Pace {
  constructor(auto) { this.auto = auto; this.ratio = auto ? settled : 1; this.from = this.ratio; this.first = 0; this.costs = []; }

  /** @returns true なら、画素の細かさ（ratio）が変わった */
  tick(dt) {
    if (!this.auto || limited || dt <= 0 || dt > 0.09) return false;
    this.costs.push(dt);
    if (this.costs.length < 90) return false;
    const mid = this.costs.sort((a, b) => a - b)[45];
    this.costs = [];
    if (mid <= 0.0205) return false;
    if (this.first && this.ratio <= this.from * 0.62 && mid > this.first * 0.93) { limited = true; this.ratio = settled = this.from; return true; }
    if (this.ratio <= 0.5) return false;
    this.first ||= mid;
    this.ratio = settled = Math.max(0.5, this.ratio - (mid > 0.03 ? 0.2 : 0.12));
    return true;
  }

  get heavy() { return this.ratio < 0.7; }
}
Object.assign($out, { QUALITY, pause, Pace });
},

'js/view3d/see-through.js': ($out) => {
Object.assign($out, { hiddenBehind });
// 体の裏に入ったボールを見せるための、透け具合の計算。試合（view.js）と特訓（drill-save.js）で同じものを使う。
const { clamp, hypot } = $use('js/core/util.js');
const { easeK } = $use('js/view3d/space.js');

const WIDE = 0.52; // 体の横幅の半分（m）
const TALL = 1.95; // 構えた手の先まで入れた背丈（m）
const EARLY = 26; // 体のふちからこの距離（px）に近づいたら、透かしはじめる
/** GKの体の濃さ。flying=シュートが来ているあいだ、重なっていなくても／over=ボールが体の裏に入ったとき／dive=跳んでいる体に重なったとき */
const CLEAR = Object.freeze({ flying: 0.74, over: 0.34, dive: 0.58 });

/** ボールが、カメラから見て体の裏にどれだけ入っているか。0=離れている、1=重なっている */
function hiddenBehind(rig, p, b) {
  const foot = rig.project(p.x, p.y, p.z ?? 0);
  const head = rig.project(p.x, p.y, (p.z ?? 0) + TALL);
  const q = rig.project(b.x, b.y, b.z + 0.11);
  if (!foot || !head || !q) return 0;
  const { x, y, z } = rig.cam.position;
  if (hypot(hypot(x - b.x, z + b.y), y - b.z) < hypot(hypot(x - p.x, z + p.y), y - 1)) return 0; // 体より手前に来た
  const side = Math.max(0, Math.abs(q.x - (foot.x + head.x) / 2) - foot.s * WIDE);
  const above = Math.max(0, head.y - q.y, q.y - foot.y);
  return 1 - clamp(hypot(side, above) / EARLY, 0, 1);
}

/** 透け具合を、なめらかに変える入れ物。1=ふつうに見える */
class SeeThrough {
  constructor() { this.k = 1; }

  /** @param coming 自分へシュートが来ているか  @param hidden hiddenBehind の値  @param dive 跳んでいるか  @param dt 実時間（秒） */
  update(coming, hidden, dive, dt) {
    const base = coming ? CLEAR.flying : 1;
    const want = base - (base - (dive ? CLEAR.dive : CLEAR.over)) * (coming ? hidden : 0);
    this.k += (want - this.k) * easeK(want < this.k ? 18 : 7, dt);
    if (this.k > 0.995) this.k = 1;
    return this.k;
  }
}
Object.assign($out, { SeeThrough });
},

'js/view3d/stage-kit.js': ($out) => {
// 試合・特訓・見せ場が共通で使う舞台装置：照明と影、足もとの接地影。
const { HemisphereLight, DirectionalLight, InstancedMesh, InstancedBufferAttribute, PlaneGeometry, ShaderMaterial, Matrix4, Vector3 } = $use('vendor/three/three.module.min.js');

/** 時間帯に合わせた光。影は、見せたい場所のまわりだけに細かく落とす */
class SunRig {
  /** @param look lookOf の返り値  @param detail 影の細かさ（px） */
  constructor(scene, look, detail) {
    this.look = look;
    this.detail = detail;
    scene.add(new HemisphereLight(look.hemi[0], look.hemi[1], look.hemi[2]));
    const sun = new DirectionalLight(look.sun[0], look.sun[1]);
    sun.castShadow = true;
    sun.shadow.mapSize.set(detail, detail);
    sun.shadow.bias = -0.0006;
    sun.shadow.normalBias = 0.03;
    sun.shadow.radius = look.lamps > 0.9 ? 2.8 : 2;
    sun.shadow.intensity = look.lamps > 0.9 ? 0.72 : 0.88; // ナイターは四方から照らされるので、1つの影は薄い
    this.sun = sun;
    scene.add(sun, sun.target);
    this.reach(17);
  }

  /** 影を落とす範囲（中心からの距離 m） */
  reach(r) {
    if (this.r === r) return;
    this.r = r;
    const c = this.sun.shadow.camera;
    c.left = -r; c.right = r; c.top = r; c.bottom = -r; c.near = 20; c.far = 160;
    c.updateProjectionMatrix();
  }

  /** 影の範囲の中心を、3D空間の (x, z) へ動かす。画素の幅ごとに動かして、影のちらつきを防ぐ */
  follow(x, z) {
    const cell = (2 * this.r) / this.detail;
    const fx = Math.round(x / cell) * cell;
    const fz = Math.round(z / cell) * cell;
    const { sunAt } = this.look;
    this.sun.target.position.set(fx, 0, fz);
    this.sun.position.set(fx + sunAt[0], sunAt[1], fz + sunAt[2]);
  }

  dispose() { this.sun.shadow.map?.dispose(); }
}

/** ナイターで、主な光のほかの3つの投光器が作る影の向き（3D空間の x, z）と長さ */
const LAMPS = Object.freeze([[0.62, 0.78], [-0.66, 0.75], [-0.7, -0.71]]);

/**
 * 足もとの接地影。1回の描画で全員ぶんを描く。
 *   ・体の下のやわらかい暗がり　・足の裏のすぐ下の濃い影（近くの選手だけ）　・ナイターの、四方へ伸びる淡い影
 */
class FootShadows {
  /** @param max 人数の上限  @param lamps 照明の強さ 0〜1（0なら四方の影を描かない） */
  constructor(scene, max = 22, lamps = 0) {
    this.lamps = lamps;
    this.max = max * (lamps > 0 ? 4 : 1) + 12;
    const geo = new PlaneGeometry(2, 2);
    geo.rotateX(-Math.PI / 2);
    this.alpha = new InstancedBufferAttribute(new Float32Array(this.max), 1);
    geo.setAttribute('alpha', this.alpha);
    this.mesh = new InstancedMesh(geo, new ShaderMaterial({
      transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
      vertexShader: 'attribute float alpha; varying vec2 vQ; varying float vA; void main() { vQ = position.xz; vA = alpha; gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0); }',
      fragmentShader: 'varying vec2 vQ; varying float vA; void main() { float k = max(0.0, 1.0 - dot(vQ, vQ)); gl_FragColor = vec4(0.004, 0.012, 0.004, vA * k * k); }',
    }), this.max);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
    this.m = new Matrix4();
    this.v = new Vector3();
    this.n = 0;
    scene.add(this.mesh);
  }

  begin() { this.n = 0; }

  /** 楕円の影を1つ置く。(x, z) は3D空間、a は向き、w・l は半径 */
  #blot(x, z, a, w, l, alpha, y = 0.012) {
    if (this.n >= this.max) return;
    const c = Math.cos(a);
    const s = Math.sin(a);
    this.m.set(c * w, 0, s * l, x, 0, 1, 0, y, -s * w, 0, c * l, z, 0, 0, 0, 1);
    this.mesh.setMatrixAt(this.n, this.m);
    this.alpha.array[this.n++] = alpha;
  }

  /** 選手1人ぶん。試合の座標 (x, y)、足の高さ z。body を渡すと、両足の裏の影も描く */
  put(x, y, z = 0, body = null) {
    const k = 1 / (1 + z * 0.9);
    this.#blot(x, -y, 0, 0.5 * (2 - k), 0.5 * (2 - k), 0.5 * k);
    if (this.lamps > 0) for (const [lx, lz] of LAMPS) this.#blot(x + lx * 0.62, -y + lz * 0.62, Math.atan2(lx, lz), 0.2, 0.82, 0.2 * this.lamps * k, 0.01);
    if (!body) return;
    const { rig } = body.model;
    for (const foot of [rig.footL, rig.footR]) {
      const p = foot.localToWorld(this.v.set(0, -0.07, 0.05)); // 前のコマの骨の位置で足りる
      const up = Math.max(0, p.y);
      const near = Math.max(0, 1 - up * 3.2);
      if (near > 0) this.#blot(p.x, p.z, Math.atan2(foot.matrixWorld.elements[8], foot.matrixWorld.elements[10]), 0.1 + up * 0.2, 0.2 + up * 0.2, 0.85 * near * near, 0.014);
    }
  }

  end() { this.mesh.count = this.n; this.mesh.instanceMatrix.needsUpdate = true; this.alpha.needsUpdate = true; }

  dispose() { this.mesh.material.dispose(); this.mesh.geometry.dispose(); this.mesh.dispose(); }
}
Object.assign($out, { SunRig, FootShadows });
},

'js/view3d/boards.js': ($out) => {
Object.assign($out, { boardArt });
// LED看板の絵。縦横の画素の細かさをそろえて描き、貼るときの長さは必ず絵の縦横比から決める（文字がつぶれない）。
//   絵1枚ぶんの長さ(m) ＝ 看板の高さ(m) × 絵の幅(px) ÷ 絵の高さ(px)
const { CanvasTexture, LinearMipmapLinearFilter, RepeatWrapping, SRGBColorSpace } = $use('vendor/three/three.module.min.js');
const { inkOn, luminance, shade } = $use('js/core/util.js');
const { GAME } = $use('js/config.js');

const FACE = '"Barlow Condensed", "Zen Kaku Gothic New", "Hiragino Sans", sans-serif';
const font = (px) => `italic 800 ${px}px ${FACE}`;
const KANJI = /[^\x00-\x7f]/;

/** 看板に並べる広告。地の色・文字の色・差し色 */
function panels({ c1, c2, league, name }) {
  const deep = luminance(c1) > 0.45 ? '#0b0d14' : shade(c1, -0.62);
  const second = luminance(c2) > 0.82 || c2 === c1 ? shade(c1, -0.35) : c2;
  return [
    { text: GAME.title, back: ['#07090f', '#131a2c'], ink: '#ffe600', mark: '#ffe600' },
    { text: name, back: [c1, shade(c1, -0.28)], ink: inkOn(c1), mark: inkOn(c1) },
    { text: `${league} LEAGUE`, back: ['#f3f5f8', '#d9dee6'], ink: '#0c1020', mark: c1 },
    { text: name, back: [deep, '#07090f'], ink: '#ffffff', mark: luminance(c1) > 0.12 ? c1 : '#ffffff' },
    { text: GAME.sub, back: [second, shade(second, -0.3)], ink: inkOn(second), mark: inkOn(second) },
  ];
}

/** 広告1枚。左端に斜めの差し色、文字は高さだけで大きさを決める（横へは縮めない） */
function panel(g, p, x, y, w, h, size) {
  const back = g.createLinearGradient(x, y, x + w, y);
  back.addColorStop(0, p.back[0]); back.addColorStop(1, p.back[1]);
  g.save();
  g.beginPath(); g.rect(x, y, w, h); g.clip();
  g.fillStyle = back; g.fillRect(x, y, w, h);
  g.fillStyle = p.mark; g.globalAlpha = 0.9;
  for (const [at, wide] of [[0.16, 0.2], [0.48, 0.09]]) { g.beginPath(); g.moveTo(x + h * (at + 0.3), y); g.lineTo(x + h * (at + 0.3 + wide), y); g.lineTo(x + h * (at + wide), y + h); g.lineTo(x + h * at, y + h); g.fill(); }
  g.globalAlpha = 1;
  g.fillStyle = p.ink; g.font = font(size); g.textAlign = 'center'; g.textBaseline = 'alphabetic';
  const high = KANJI.test(p.text) ? 0.8 : 0.7; // 漢字・かなは、英字より少し背が高い
  g.fillText(p.text, x + w / 2 + h * 0.2, y + h / 2 + size * high * 0.47);
  g.restore();
}

/**
 * 看板の絵。
 * @param o {c1, c2, league, name}  @param size {w, h: 絵の大きさ(px), band: [上, 下] LEDの部分（0〜1。外は暗い壁）, led: 電光か（布の看板ならfalse）}
 * @returns {map, metres(高さm): 絵1枚ぶんの長さ, dispose()}
 */
function boardArt(o, { w = 4096, h = 128, band = [0, 1], led = true } = {}) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const list = panels(o);
  const [y0, y1] = [Math.round(band[0] * h), Math.round(band[1] * h)];
  const draw = () => {
    const g = c.getContext('2d');
    const bh = y1 - y0;
    g.fillStyle = '#0b0e15'; g.fillRect(0, 0, w, h);
    const size = bh * 0.86;
    g.font = font(size);
    // 自然な幅で並べ、余った長さは余白として均等に配る。並びは絵の端でちょうど1周する
    const need = list.map((p) => g.measureText(p.text).width + bh * 1.5);
    const once = need.reduce((a, b) => a + b, 0);
    const laps = Math.max(1, Math.floor(w / once));
    const extra = (w / laps - once) / list.length;
    let x = 0;
    for (let n = 0; n < laps; n++) list.forEach((p, i) => { panel(g, p, x, y0, need[i] + extra + 1, bh, size); x += need[i] + extra; });
    if (band[0] > 0) { g.fillStyle = 'rgba(255,255,255,.16)'; g.fillRect(0, y0 - 2, w, 2); g.fillRect(0, y1, w, 2); }
    if (led) { g.fillStyle = 'rgba(0,0,0,.1)'; for (let y = y0; y < y1; y += 3) g.fillRect(0, y, w, 1); } else { const k = g.createLinearGradient(0, 0, 0, h); k.addColorStop(0, 'rgba(255,255,255,.08)'); k.addColorStop(1, 'rgba(0,0,0,.22)'); g.fillStyle = k; g.fillRect(0, 0, w, h); }
  };
  draw();
  const map = new CanvasTexture(c);
  map.colorSpace = SRGBColorSpace; map.wrapS = RepeatWrapping; map.minFilter = LinearMipmapLinearFilter; map.anisotropy = 8;
  let alive = true;
  // 書体がまだ届いていなければ、届いたところで描き直す
  const text = list.map((p) => p.text).join('');
  if (document.fonts && !document.fonts.check(font(40), text)) document.fonts.load(font(40), text).then(() => { if (!alive) return; draw(); map.needsUpdate = true; }, () => {});
  return { map, metres: (high) => (high * w) / h, dispose() { alive = false; map.dispose(); } };
}
},

'js/view3d/floodlight.js': ($out) => {
// 投光器のにじみ（グレア）と、ピッチへ斜めに降りる光の帯。それぞれ1回の描画で全部を描く。
// 画面全体にかけるぼかし（ブルーム）は使わず、光るところにだけ、加算の薄い板を重ねる。
const { AdditiveBlending, BufferGeometry, Color, Float32BufferAttribute, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, ShaderMaterial, DoubleSide } = $use('vendor/three/three.module.min.js');

class Floodlights {
  /**
   * @param lamps [{x, y, z: 3D空間の位置, size: にじみの大きさ(m), beam?: 光の帯を出すか}]  @param look lookOf の返り値
   */
  constructor(group, lamps, look) {
    this.items = [];
    const color = new Color(look.lamp);
    if (look.glow > 0) this.#glare(group, lamps, color, look.glow);
    if (look.beam > 0) this.#beams(group, lamps.filter((l) => l.beam !== false), color, look.beam);
  }

  #add(group, geometry, material, order) {
    const m = new Mesh(geometry, material);
    m.frustumCulled = false;
    m.renderOrder = order;
    group.add(m);
    this.items.push(m);
  }

  #glare(group, lamps, color, k) {
    const g = new InstancedBufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    g.setAttribute('at', new InstancedBufferAttribute(new Float32Array(lamps.flatMap((l) => [l.x, l.y, l.z, l.size])), 4));
    g.instanceCount = lamps.length;
    this.#add(group, g, new ShaderMaterial({
      transparent: true, depthWrite: false, blending: AdditiveBlending, uniforms: { tint: { value: color }, power: { value: k } },
      vertexShader: `
        attribute vec4 at; varying vec2 vQ; varying float vK;
        void main() {
          vQ = position.xy;
          vec4 p = modelViewMatrix * vec4(at.xyz, 1.0);
          vK = smoothstep(14.0, 34.0, -p.z); // カメラのすぐそばの照明は、画面を白く飛ばすので描かない
          p.xy += position.xy * at.w * vec2(1.5, 1.0);
          gl_Position = projectionMatrix * p;
        }`,
      fragmentShader: `
        varying vec2 vQ; varying float vK; uniform vec3 tint; uniform float power;
        void main() {
          vec2 q = vQ * vec2(1.5, 1.0);
          float d = length(q);
          float halo = pow(max(0.0, 1.0 - d), 3.0) * 0.4;
          float core = exp(-d * d * 90.0) * 0.95;
          float streak = exp(-abs(q.y) * 34.0) * pow(max(0.0, 1.0 - abs(vQ.x)), 2.5) * 0.34;
          gl_FragColor = vec4(mix(tint, vec3(1.0), core) * (halo + core + streak) * power * vK, 1.0);
          #include <colorspace_fragment>
        }`,
    }), 5);
  }

  #beams(group, lamps, color, k) {
    const from = []; const to = []; const corner = []; const idx = [];
    for (const [i, l] of lamps.entries()) {
      // 1つの投光器から、狙いの違う細い帯を3本。合わさると、むらのある光の束に見える
      for (const [j, [aim, side, wide]] of [[0.3, -8, 8], [0.02, 3, 12], [-0.3, 11, 7]].entries()) {
        const n = from.length / 3;
        const len = Math.hypot(l.x, l.z) || 1;
        const [sx, sz] = [-l.z / len, l.x / len];
        const tx = l.x * aim + sx * side;
        const tz = l.z * aim + sz * side;
        for (const [e, s] of [[0, -1], [0, 1], [1, -1], [1, 1]]) { from.push(l.x, l.y, l.z); to.push(tx, 0, tz); corner.push(e, s, wide, (i * 1.7 + j * 2.3) % 6.28); }
        idx.push(n, n + 1, n + 2, n + 2, n + 1, n + 3);
      }
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(from, 3));
    g.setAttribute('goal', new Float32BufferAttribute(to, 3));
    g.setAttribute('corner', new Float32BufferAttribute(corner, 4));
    g.setIndex(idx);
    this.beam = new ShaderMaterial({
      transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide, uniforms: { tint: { value: color }, power: { value: k * 0.46 }, time: { value: 0 } },
      vertexShader: `
        attribute vec3 goal; attribute vec4 corner; varying vec2 vQ; varying float vK; uniform float time;
        void main() {
          vec3 axis = goal - position;
          vec3 p = mix(position, goal, corner.x);
          vec3 eye = cameraPosition - p;
          vec3 side = cross(normalize(axis), normalize(eye));
          float flat_ = length(side); // 帯を真正面から見るときは、板がつぶれるので消す
          p += side / max(flat_, 1e-3) * corner.y * mix(0.9, corner.z, corner.x);
          vQ = vec2(corner.y, corner.x);
          // カメラの近くの投光器や、上から見下ろす視点では、帯が画面いっぱいに広がって客席を白く飛ばすので弱める
          float near = smoothstep(34.0, 84.0, distance(cameraPosition, position)); float low = 1.0 - 0.72 * smoothstep(7.0, 22.0, cameraPosition.y);
          vK = smoothstep(0.12, 0.45, flat_) * near * low * (0.82 + 0.18 * sin(time * 0.23 + corner.w));
          gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
        }`,
      fragmentShader: `
        varying vec2 vQ; varying float vK; uniform vec3 tint; uniform float power;
        void main() {
          float edge = 1.0 - vQ.x * vQ.x;
          float fall = pow(1.0 - vQ.y, 1.35) * smoothstep(0.0, 0.05, vQ.y);
          gl_FragColor = vec4(tint * edge * edge * fall * power * vK, 1.0);
        }`,
    });
    this.#add(group, g, this.beam, 4);
  }

  update(clock) { if (this.beam) this.beam.uniforms.time.value = clock; }

  dispose() { for (const m of this.items) { m.geometry.dispose(); m.material.dispose(); } }
}
Object.assign($out, { Floodlights });
},

'js/view3d/look.js': ($out) => {
Object.assign($out, { lookOf });
// 時間帯・カテゴリ・天気から、場内の「光の見た目」を決める表。
// 空・霧・観客・看板は画面に出る色のまま、選手・芝・ボール・ゴールは光を計算してから写真のような調子（ACES）に直す。
//   J3 : 古い照明塔の、少し黄色く暗めの光。霞みやすく、空が広い
//   J2 : 白い照明塔。標準の明るさ
//   J1 : 屋根に並ぶLEDの、青白く強い光。影がくっきりして、光の帯も濃い
const { Color } = $use('vendor/three/three.module.min.js');
const { shade } = $use('js/core/util.js');

/** 時間帯。hemi=[空からの光, 地面の照り返し, 強さ]、sun=[主な光, 強さ]、env=周りの映り込みの強さ、rim=縁の光の強さ */
const TIMES = Object.freeze({
  day: { grass: ['#4f8f33', '#3b7628'], apron: '#376a26', top: '#2f74b8', mid: '#7fb4dd', low: '#cfe4f0', fog: '#bfd8e6', near: 90, far: 330, hemi: ['#d4e8ff', '#50743a', 1.15], sun: ['#fff0d2', 3.7], sunAt: [-48, 74, 26], lamps: 0, crowd: 1, ground: '#8b8a80', env: 0.62, rim: 0.55, rimTint: '#fff3dc', exposure: 0.52 },
  dusk: { grass: ['#4a8431', '#376c26'], apron: '#336024', top: '#1c2a5c', mid: '#96566c', low: '#f0a062', fog: '#866471', near: 80, far: 300, hemi: ['#b9b2dc', '#46602f', 0.95], sun: ['#ffcf9a', 3.3], sunAt: [-52, 50, 20], lamps: 0.75, crowd: 0.8, ground: '#4c4848', env: 0.6, rim: 1.05, rimTint: '#ffc48a', exposure: 0.54 },
  // 日が落ちた直後の、青い空が残る時間。居残りの特訓はこの時間に始まる
  blue: { grass: ['#478532', '#346c27'], apron: '#2f5f24', top: '#071034', mid: '#17306e', low: '#5c6fae', fog: '#22335f', near: 78, far: 300, hemi: ['#a9c2f6', '#33532c', 0.62], sun: ['#f7f8ff', 3.7], sunAt: [-34, 66, 40], lamps: 1, crowd: 0.74, ground: '#262a36', env: 0.62, rim: 1.25, rimTint: '#dce9ff', exposure: 0.54 },
  night: { grass: ['#458532', '#326b27'], apron: '#2d5c22', top: '#03050d', mid: '#081024', low: '#1a2747', fog: '#0e1729', near: 70, far: 270, hemi: ['#a8c0ee', '#2c4d27', 0.58], sun: ['#f4f7ff', 3.8], sunAt: [-36, 74, 30], lamps: 1, crowd: 0.72, ground: '#23252c', env: 0.62, rim: 1.3, rimTint: '#e2edff', exposure: 0.54 },
});

/** カテゴリごとの設備の差。lamp=照明の色、power=強さ、beam=光の帯の濃さ、glow=照明のにじみ、haze=霧の近さ（小さいほど霞む） */
const GRADE = Object.freeze([
  { lamp: '#eaf2ff', power: 1.1, beam: 1, glow: 1.2, haze: 1.1, crowd: 1.08, exposure: 1.05, rim: 1.2 },
  { lamp: '#fbf8ee', power: 1, beam: 0.72, glow: 1, haze: 1, crowd: 1, exposure: 1, rim: 1 },
  { lamp: '#ffe6bd', power: 0.88, beam: 0.62, glow: 0.9, haze: 0.82, crowd: 0.92, exposure: 0.95, rim: 0.85 },
  { lamp: '#f0f3ff', power: 1.1, beam: 1, glow: 1.15, haze: 1.1, crowd: 1.08, exposure: 1.05, rim: 1.2 },
]);

const tint = (a, b, k) => `#${new Color(a).lerp(new Color(b), k).getHexString()}`;

/**
 * @param o {time:'day'|'dusk'|'blue'|'night', div:0〜3, rain}
 * @returns 光の見た目。lamps（0〜1）は照明がどれだけ効いているか。昼は照明の色を混ぜない
 */
function lookOf({ time, div, rain }) {
  const t = TIMES[time] ?? TIMES.day;
  const g = GRADE[div] ?? GRADE[1];
  const lit = t.lamps;
  const wet = rain ? 0.86 : 1;
  return {
    ...t, time, rain: Boolean(rain),
    top: rain ? shade(t.top, -0.2) : t.top,
    lamp: g.lamp,
    sun: [tint(t.sun[0], g.lamp, lit * 0.75), t.sun[1] * (1 + (g.power - 1) * lit) * (rain && !lit ? 0.62 : wet)],
    hemi: [t.hemi[0], t.hemi[1], t.hemi[2] * (rain ? 1.12 : 1)],
    near: t.near * g.haze * (rain ? 0.72 : 1), far: t.far * g.haze * (rain ? 0.86 : 1),
    crowd: t.crowd * (1 + (g.crowd - 1) * lit),
    glow: lit * g.glow, beam: lit * g.beam * (rain ? 1.5 : 1),
    rim: t.rim * (1 + (g.rim - 1) * lit), rimTint: tint(t.rimTint, g.lamp, lit * 0.6),
    exposure: t.exposure * (1 + (g.exposure - 1) * lit),
  };
}
},

'js/view3d/stadium3d.js': ($out) => {
// スタジアム。カテゴリと収容人数で、スタンドの形・段数・屋根・客入り・照明・看板が変わる。
//   J3 : 低いメインスタンドと芝生席、四隅の照明塔、布の看板、遠くの山並み
//   J2 : 四方のスタンド、照明塔、動く看板
//   J1 : ぐるりと囲む2層のスタンドと屋根、電光看板、大型ビジョン
const { Group, Mesh, BufferGeometry, Float32BufferAttribute, ShaderMaterial, MeshLambertMaterial, MeshBasicMaterial, PlaneGeometry, CylinderGeometry, CanvasTexture, SRGBColorSpace, RepeatWrapping, Color, Vector3, UniformsUtils, UniformsLib, SphereGeometry, BackSide, DoubleSide, LineSegments, LineBasicMaterial, BoxGeometry, InstancedMesh, Object3D } = $use('vendor/three/three.module.min.js');
const { Rng } = $use('js/core/rng.js');
const { clamp, inkOn, lerp, luminance, shade } = $use('js/core/util.js');
const { P } = $use('js/match/constants.js');
const { boardArt } = $use('js/view3d/boards.js');
const { Floodlights } = $use('js/view3d/floodlight.js');
const { lookOf } = $use('js/view3d/look.js');

class Stadium3D {
  /** @param o {div, cap, track:陸上のトラックがあるか, c1, c2, away, seed, big, league, name, training:特訓の舞台か（日の落ちた、ほとんど人のいない場内）} */
  constructor(o) {
    const rng = Rng.from('stadium', o.seed);
    this.o = o;
    const night = [0.62, 0.42, 0.18, 0.75][o.div] ?? 0.4;
    const r = rng.next();
    this.time = o.time ?? (o.training ? 'blue' : o.big ? 'night' : r < night ? 'night' : r < night + 0.2 ? 'dusk' : 'day');
    this.rain = o.rain ?? (!o.big && rng.chance(0.14) && !o.training);
    this.look = lookOf({ time: this.time, div: o.div, rain: this.rain });
    this.dark = this.look.lamps > 0.9; // 照明の下で行う時間か
    this.lamps = [];
    this.size = clamp(o.cap / 45000, 0.12, 1.25);
    this.track = Boolean(o.track); // 陸上競技場は客席が遠い
    this.fill = o.fill ?? (o.training ? 0.05 : clamp({ 0: 0.88, 1: 0.6, 2: 0.36, 3: 0.95 }[o.div] + (o.big ? 0.2 : 0), 0, 1));
    this.group = new Group();
    this.sides = { east: new Group(), west: new Group(), north: new Group(), south: new Group(), all: new Group() };
    for (const g of Object.values(this.sides)) this.group.add(g);
    this.junk = [];
    this.clock = 0;
    this.crowdMat = this.#crowdMaterial();
    this.#sky(rng);
    this.#ground();
    if (o.div === 0 || o.div === 3 || this.size > 0.62) this.#bowl(rng);
    else this.#stands(rng);
    this.#boards();
    this.#flags(rng);
    if (this.rain) this.#rainfall(rng);
    this.#cornerFlags();
    this.flood = this.#keep(new Floodlights(this.group, this.lamps, this.look));
  }

  #keep(x) { this.junk.push(x); return x; }

  #add(geo, mat, side = 'all') { const m = new Mesh(this.#keep(geo), mat); this.sides[side].add(m); return m; }

  // ---- 観客 ---------------------------------------------------------------

  /** 座席1つずつを式で描く観客。盛り上がると跳ね、大きな場面では写真のフラッシュが光る */
  #crowdMaterial() {
    const c = (x) => new Color(x);
    const { c1, c2, away } = this.o;
    const u = UniformsUtils.merge([UniformsLib.fog, {
      uTime: { value: 0 }, uExcite: { value: 0 }, uFill: { value: this.fill }, uLight: { value: this.look.crowd }, uFlash: { value: 0 },
      uHome: { value: c(c1) }, uHome2: { value: c(c2) }, uAway: { value: c(away ?? '#d9d9d9') }, uSeat: { value: c(luminance(c1) > 0.5 ? shade(c1, -0.35) : shade(c1, 0.12)) },
    }]);
    return this.#keep(new ShaderMaterial({
      uniforms: u, fog: true,
      vertexShader: `
        attribute float team; varying vec2 vUv; varying float vTeam; varying float vShade;
        #include <fog_pars_vertex>
        void main() {
          vUv = uv; vTeam = team; vShade = 0.82 + 0.18 * normalize(normal).y;
          vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: `
        precision highp float;
        uniform float uTime, uExcite, uFill, uLight, uFlash; uniform vec3 uHome, uHome2, uAway, uSeat;
        varying vec2 vUv; varying float vTeam; varying float vShade;
        #include <fog_pars_fragment>
        float hash(vec2 p) { p = fract(p * vec2(0.1031, 0.1030)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x); }
        void main() {
          vec2 g = vUv / vec2(0.55, 0.84);
          vec2 id = floor(g); vec2 f = fract(g);
          float r = hash(id); float r2 = hash(id + 17.3); float r3 = hash(id + 41.7);
          float full = step(r, vTeam > 0.5 ? min(1.0, uFill * 1.25 + 0.12) : uFill);
          float aa = max(fwidth(g.x), fwidth(g.y));
          // 服の色：応援席はほぼクラブの色、ほかは普段着が混じる
          vec3 plain = r2 < 0.26 ? vec3(0.62, 0.63, 0.64) : r2 < 0.52 ? vec3(0.045, 0.05, 0.075) : r2 < 0.68 ? vec3(0.17, 0.24, 0.36) : r2 < 0.8 ? vec3(0.36, 0.17, 0.13) : vec3(0.3, 0.28, 0.22);
          float fan = vTeam > 1.5 ? 0.82 : vTeam > 0.5 ? 0.86 : 0.46;
          vec3 club = vTeam > 1.5 ? uAway : (r3 < 0.82 ? uHome : uHome2);
          float r4 = hash(id + 71.9);
          vec3 wear = mix(plain, club, step(r3 * 0.97 + 0.015, fan)) * (r4 < 0.3 ? 0.42 : r4 < 0.62 ? 0.78 : r4 < 0.86 ? 1.12 : 1.5) * (0.9 + 0.2 * r2);
          wear = mix(wear, vec3(0.75), step(0.93, r4) * 0.35); // タオルマフラーや白い上着
          vec3 skin = mix(vec3(0.78, 0.5, 0.35), vec3(0.56, 0.33, 0.21), r2);
          vec3 hair = r < 0.12 ? uHome * 0.7 : r2 < 0.12 ? vec3(0.2, 0.1, 0.05) : vec3(0.012, 0.01, 0.01);
          float hop = abs(sin(uTime * (6.5 + r * 2.5) + r2 * 6.28 + id.x * 0.12)) * uExcite * (vTeam > 0.5 ? 0.2 : 0.13);
          vec2 q = f - vec2(0.5 + (r2 - 0.5) * 0.22, hop + (r3 - 0.5) * 0.12);
          float body = smoothstep(0.4 + aa, 0.4 - aa, abs(q.x) + max(0.0, q.y - 0.4) * 1.1) * smoothstep(0.5 + aa, 0.5 - aa, q.y) * step(0.0, q.y);
          vec2 h0 = (q - vec2(0.0, 0.63)) * vec2(0.96, 0.78); // 斜面を斜めに見て縦がつぶれるぶん、頭は縦長に描く
          float head = smoothstep(0.25 + aa * 0.5, 0.25 - aa * 0.5, length(h0));
          float top = smoothstep(0.03 - aa * 0.5, 0.08 + aa * 0.5, h0.y + abs(h0.x) * 0.3); // 顔が見えるように、髪は頭の上側だけにする
          float arms = uExcite * step(0.5, r3) * smoothstep(0.075 + aa, 0.075 - aa, abs(abs(q.x) - 0.33)) * step(0.4, q.y) * step(q.y, 0.96);
          vec3 seat = uSeat * (0.1 + 0.3 * f.y) * (0.85 + 0.3 * r2);
          vec3 one = mix(seat, wear * (0.62 + 0.6 * clamp(q.y * 1.8, 0.0, 1.0)), full * body);
          one = mix(one, skin, full * arms); one = mix(one, mix(skin, hair, top), full * head);
          // 遠くでは1席ずつの模様が潰れるので、平均の色と粗いむらに置き換える
          vec2 big = floor(g / vec2(3.0, 2.0)); float rb = hash(big + 3.1);
          vec3 crowd = mix(vec3(0.2, 0.19, 0.2), club, fan * 0.78) * 0.78;
          vec3 avg = mix(uSeat * 0.45, crowd, clamp(uFill * 0.86 + (vTeam > 0.5 ? 0.12 : 0.0), 0.0, 1.0)) * (0.55 + 0.8 * rb);
          vec3 col = mix(one, avg, smoothstep(0.42, 1.25, aa));
          // 通路の階段。まとまりごとに区切ると、スタンドらしい大きさに見える
          float w = abs(mod(vUv.x, 15.0) - 7.5); float ax = fwidth(vUv.x);
          float aisle = smoothstep(0.5 + ax, 0.5 - ax, w);
          col = mix(col, vec3(0.19, 0.2, 0.22) * (0.6 + 0.4 * step(0.5, f.y)), aisle * 0.88);
          col *= uLight * vShade;
          float pop = step(0.9992 - uFlash * 0.004, hash(id + floor(uTime * 9.0) * 1.7)) * uFlash * full;
          col += pop * 2.2;
          gl_FragColor = vec4(col, 1.0);
          #include <colorspace_fragment>
          #include <fog_fragment>
        }`,
    }));
  }

  // ---- 形を作る道具 ----------------------------------------------------------

  /** ピッチを囲む角の丸い道。{x, y, nx, ny, s} を並べる（n=外向き、s=道のり） */
  #path(off, radius, from = 0, to = 1) {
    const hw = P.HW + off;
    const hl = P.HL + off;
    const pts = [];
    const corner = (cx, cy, a0) => { for (let i = 0; i <= 8; i++) { const a = a0 + (i / 8) * (Math.PI / 2); pts.push([cx + Math.cos(a) * radius, cy + Math.sin(a) * radius, Math.cos(a), Math.sin(a)]); } };
    corner(hw - radius, hl - radius, 0); corner(-hw + radius, hl - radius, Math.PI / 2); corner(-hw + radius, -hl + radius, Math.PI); corner(hw - radius, -hl + radius, Math.PI * 1.5);
    pts.push(pts[0].slice());
    let s = 0;
    const out = pts.map((p, i) => { if (i) s += Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]); return { x: p[0], y: p[1], nx: p[2], ny: p[3], s }; });
    return from === 0 && to === 1 ? out : out.filter((p) => p.s >= s * from && p.s <= s * to);
  }

  #line(ax, ay, bx, by, nx, ny) { const n = 10; const l = Math.hypot(bx - ax, by - ay); return Array.from({ length: n + 1 }, (_, i) => ({ x: lerp(ax, bx, i / n), y: lerp(ay, by, i / n), nx, ny, s: (i / n) * l })); }

  /** 道に沿って断面（奥行きd・高さzの2点）を引き延ばした面。ピッチ側だけが見える片面 */
  #sweep(path, [d0, z0], [d1, z1], teamOf = null) {
    const pos = []; const uv = []; const idx = []; const team = [];
    const len = Math.hypot(d1 - d0, z1 - z0);
    for (const p of path) {
      for (const [d, z, v] of [[d0, z0, 0], [d1, z1, len]]) {
        const x = p.x + p.nx * d;
        const y = p.y + p.ny * d;
        pos.push(x, z, -y); uv.push(p.s * (1 + d / 90), v); team.push(teamOf ? teamOf(x, y) : 0);
      }
    }
    for (let i = 0; i + 1 < path.length; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 2, a + 1, a + 3); }
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new Float32BufferAttribute(uv, 2));
    g.setAttribute('team', new Float32BufferAttribute(team, 1));
    g.setIndex(idx);
    g.computeVertexNormals();
    // 面の向きをピッチ側（内向きか上向き）にそろえる
    const n = g.attributes.normal;
    const p0 = path[Math.floor(path.length / 2)];
    const i0 = Math.floor(path.length / 2) * 2;
    if (n.getX(i0) * -p0.nx + n.getZ(i0) * p0.ny + n.getY(i0) * 0.6 < 0) {
      const a = g.index.array;
      for (let i = 0; i < a.length; i += 3) { const t = a[i]; a[i] = a[i + 1]; a[i + 1] = t; }
      g.computeVertexNormals();
    }
    return g;
  }

  #teamOf() {
    // ホームの応援席は自陣側のゴール裏、ビジターは反対の角
    const home = this.o.isHome === false ? 1 : -1;
    return (x, y) => (y * home > P.HL + 2 && Math.abs(x) < 34 ? 1 : y * -home > P.HL - 4 && x * -home > 6 ? 2 : 0);
  }

  // ---- 大きなスタジアム -------------------------------------------------------

  #bowl(rng) {
    const { size, look } = this;
    const team = this.#teamOf();
    const off = this.track ? 12 : 7.5;
    const path = this.#path(off, 16);
    const wall = new MeshLambertMaterial({ color: shade('#5b6270', this.time === 'day' ? 0.15 : -0.25) });
    this.#keep(wall);
    const low = [11 + size * 5, 5.2 + size * 2.4];
    const up = [low[0] + 11 + size * 8, low[1] + 9 + size * 7];
    this.#add(this.#sweep(path, [0, 0], [0, 1.3]), wall);
    this.#add(this.#sweep(path, [0, 1.3], low, team), this.crowdMat);
    const two = size > 0.42;
    let edge = low;
    if (two) {
      const lip = low[1] + 3.1;
      this.#add(this.#sweep(path, low, [low[0], lip]), this.#ribbon());
      this.#add(this.#sweep(path, [low[0], lip], up, team), this.crowdMat);
      edge = up;
    }
    const roofZ = edge[1] + 7;
    this.#add(this.#sweep(path, edge, [edge[0], roofZ + 1.5]), wall);
    // 屋根：内側へせり出し、縁に照明が並ぶ
    const [roofTex, rimTex] = this.#roofTextures();
    const roof = this.#keep(new MeshBasicMaterial({ map: roofTex, side: DoubleSide }));
    const rimMat = this.#keep(new MeshBasicMaterial({ map: rimTex, side: DoubleSide, fog: false }));
    const lip = edge[0] - 12 - size * 5;
    const span = Math.hypot(edge[0] + 1 - lip, 0.9);
    for (const [name, part] of Object.entries(this.#split(path))) {
      const g = this.#sweep(part, [lip, roofZ + 0.6], [edge[0] + 1, roofZ + 1.5]);
      const uv = g.attributes.uv;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) / 9, uv.getY(i) / span);
      this.#add(g, roof, name);
      const rim = this.#sweep(part, [lip, roofZ - 0.35], [lip, roofZ + 0.6]);
      const ru = rim.attributes.uv;
      for (let i = 0; i < ru.count; i++) ru.setXY(i, ru.getX(i) / 9, i % 2);
      this.#add(rim, rimMat, name);
    }
    if (look.lamps > 0) {
      const lamps = path.filter((_, i) => i % 3 === 1);
      for (const [i, p] of lamps.entries()) this.#lamp(p.x + p.nx * lip, roofZ, p.y + p.ny * lip, 6.5, i % 2 === 0);
      for (const s of [-1, 1]) for (const y of [-30, 0, 30]) this.#lamp(s * (P.HW + off + lip), roofZ, y, 7, y !== 0);
    }
    if (!this.o.training) this.#screen(0, roofZ - 5.4, P.HL + off + lip + 7, 15 + size * 4);
    void rng;
  }

  /** 屋根の裏の骨組みと、縁に並ぶ照明 */
  #roofTextures() {
    const day = this.time === 'day';
    const make = (w, h, draw) => {
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      draw(c.getContext('2d'));
      const t = this.#keep(new CanvasTexture(c)); t.colorSpace = SRGBColorSpace; t.wrapS = RepeatWrapping; t.anisotropy = 4;
      return t;
    };
    const roof = make(128, 128, (g) => {
      // v=1（画像の上）が外側、下がピッチ側の縁。縁に近いほど照り返しで明るい
      const k = g.createLinearGradient(0, 0, 0, 128);
      k.addColorStop(0, day ? '#8d969d' : '#11141b'); k.addColorStop(1, day ? '#d9e0e5' : '#39414f');
      g.fillStyle = k; g.fillRect(0, 0, 128, 128);
      g.fillStyle = day ? 'rgba(60,70,80,.5)' : 'rgba(0,0,0,.45)';
      for (const y of [18, 50, 82, 110]) g.fillRect(0, y, 128, 4);
      g.fillStyle = day ? '#f2f5f7' : '#59637a'; g.fillRect(56, 0, 14, 128);
      g.fillStyle = day ? 'rgba(60,70,80,.55)' : 'rgba(0,0,0,.6)'; g.fillRect(70, 0, 5, 128);
    });
    const rim = make(256, 32, (g) => {
      g.fillStyle = day ? '#c4cdd4' : '#1b2029'; g.fillRect(0, 0, 256, 32);
      for (let i = 0; i < 6; i++) {
        const x = 12 + i * 42;
        g.fillStyle = day ? '#eef2f4' : '#ffffff'; g.fillRect(x, 8, 26, 16);
        if (!day) { g.fillStyle = 'rgba(200,220,255,.35)'; g.fillRect(x - 5, 3, 36, 26); }
      }
    });
    return [roof, rim];
  }

  #split(path) {
    const out = { east: [], west: [], north: [], south: [] };
    const side = (p) => (p.nx > 0.71 ? 'east' : p.nx < -0.71 ? 'west' : p.ny > 0 ? 'north' : 'south');
    for (let i = 0; i + 1 < path.length; i++) { const k = side({ nx: path[i].nx + path[i + 1].nx, ny: path[i].ny + path[i + 1].ny, ...norm(path[i], path[i + 1]) }); const a = out[k]; if (a[a.length - 1] !== path[i]) { if (a.length && a[a.length - 1].s > path[i].s) a.length = 0; a.push(path[i]); } a.push(path[i + 1]); }
    return Object.fromEntries(Object.entries(out).filter(([, v]) => v.length > 1));
  }

  // ---- 地方のスタジアム ---------------------------------------------------------

  #stands(rng) {
    const { size, o } = this;
    const team = this.#teamOf();
    const off = this.track ? 13 : 7;
    const X = P.HW + off;
    const Y = P.HL + off;
    const wall = this.#keep(new MeshLambertMaterial({ color: this.dark ? '#4a4f5a' : '#a3a69f' }));
    const main = [9 + size * 14, 4.6 + size * 10];
    // メインスタンド（左手）。屋根つき
    const west = this.#line(-X, -34 - size * 12, -X, 34 + size * 12, -1, 0);
    this.#add(this.#sweep(west, [0, 0], [0, 1.4]), wall, 'west');
    this.#add(this.#sweep(west, [0, 1.4], main, team), this.crowdMat, 'west');
    this.#add(this.#sweep(west, main, [main[0], main[1] + 5]), wall, 'west');
    const roof = this.#keep(new MeshLambertMaterial({ color: this.time === 'day' ? '#cdd5d8' : '#363c46', side: DoubleSide }));
    this.#add(this.#sweep(west, [main[0] - 8 - size * 4, main[1] + 5.8], [main[0] + 0.6, main[1] + 5]), roof, 'west');
    // バックスタンド
    const back = o.div === 2 ? [6 + size * 8, 2.6 + size * 5] : [9 + size * 11, 4 + size * 8];
    const east = this.#line(X, 40, X, -40, 1, 0);
    this.#add(this.#sweep(east, [0, 0], [0, 1.2]), wall, 'east');
    this.#add(this.#sweep(east, [0, 1.2], back, team), this.crowdMat, 'east');
    // ゴール裏：J3は芝生席の斜面、J2はスタンド
    const lawn = this.#keep(new MeshLambertMaterial({ color: shade(this.look.apron, 0.2) }));
    for (const s of [1, -1]) {
      const end = s > 0 ? this.#line(-32, Y, 32, Y, 0, 1) : this.#line(32, -Y, -32, -Y, 0, -1);
      const name = s > 0 ? 'north' : 'south';
      if (o.div === 2 && size < 0.4) {
        const wide = s > 0 ? this.#line(-46, Y, 46, Y, 0, 1) : this.#line(46, -Y, -46, -Y, 0, -1);
        this.#add(this.#sweep(wide, [0, 0], [15, 4.6]), lawn, name);
        this.#add(this.#sweep(s > 0 ? this.#line(-15, Y, 15, Y, 0, 1) : this.#line(15, -Y, -15, -Y, 0, -1), [1.2, 0.5], [7, 2.3], team), this.crowdMat, name);
      } else {
        const d = [8 + size * 10, 3.8 + size * 7];
        this.#add(this.#sweep(end, [0, 0], [0, 1.2]), wall, name);
        this.#add(this.#sweep(end, [0, 1.2], d, team), this.crowdMat, name);
        this.#add(this.#sweep(end, d, [d[0], d[1] + 1.2]), wall, name);
      }
    }
    const behind = Y + (o.div === 2 && size < 0.4 ? 18 : 14 + size * 10);
    this.#towers([[-25, behind], [25, behind], [-25, -behind], [25, -behind]], o.div === 2 ? 20 + size * 10 : 25 + size * 10);
    if (!o.training && (o.div !== 2 || size > 0.3)) this.#screen(0, 9 + size * 8, Y + 11 + size * 9, 11 + size * 6);
    this.#hills(rng);
  }

  /**
   * 4隅の照明塔。ゴール裏のスタンドの両わきに立て、縦画面で攻める方向を見たときにも、左右の空に光が入るようにする。
   * 柱・灯具の箱・光る面を、それぞれ1回の描画で4本分描く
   */
  #towers(at, h) {
    const steel = this.#keep(new MeshLambertMaterial({ color: '#8d949b' }));
    const lit = this.look.lamps > 0;
    const c = document.createElement('canvas');
    c.width = 192; c.height = 112;
    const g = c.getContext('2d');
    g.fillStyle = '#20242a'; g.fillRect(0, 0, 192, 112);
    for (let i = 0; i < 6; i++) for (let j = 0; j < 3; j++) {
      g.fillStyle = lit ? this.look.lamp : '#aab4bb'; g.beginPath(); g.arc(16 + i * 32, 20 + j * 36, 14, 0, 7); g.fill();
      g.fillStyle = lit ? '#ffffff' : '#c9d2d8'; g.beginPath(); g.arc(16 + i * 32, 20 + j * 36, lit ? 10 : 7, 0, 7); g.fill();
    }
    const t = this.#keep(new CanvasTexture(c)); t.colorSpace = SRGBColorSpace;
    const parts = [
      new InstancedMesh(this.#keep(new CylinderGeometry(0.35, 0.65, h, 8)), steel, at.length),
      new InstancedMesh(this.#keep(new BoxGeometry(6.4, 3.8, 0.4)), steel, at.length),
      new InstancedMesh(this.#keep(new PlaneGeometry(6, 3.4)), this.#keep(new MeshBasicMaterial({ map: t, fog: false })), at.length),
    ];
    const o = new Object3D();
    for (const [i, [x, y]] of at.entries()) {
      o.position.set(x, h / 2, -y); o.rotation.set(0, 0, 0); o.updateMatrix(); parts[0].setMatrixAt(i, o.matrix);
      o.position.set(x, h + 1, -y); o.lookAt(0, 0, -y * 0.3); o.updateMatrix(); parts[1].setMatrixAt(i, o.matrix);
      o.translateZ(0.25); o.updateMatrix(); parts[2].setMatrixAt(i, o.matrix);
      if (lit) this.#lamp(x, h + 1, y, 10);
    }
    for (const p of parts) { p.frustumCulled = false; this.#keep(p); this.sides.all.add(p); }
  }

  /** 光る照明を1つ足す。にじみと光の帯は、あとでまとめて作る */
  #lamp(x, z, y, size, beam = true) { this.lamps.push({ x, y: z, z: -y, size, beam }); }

  // ---- 看板と映像 --------------------------------------------------------------

  /** ピッチを囲む看板。J3は布、ほかは電光 */
  #boards() {
    const led = this.o.div !== 2;
    const [low, high] = [0.04, 0.96];
    const art = this.#keep(boardArt(this.o, { w: 4096, h: 128, led }));
    const span = art.metres(high - low);
    this.boardArt = led ? art : null;
    const mat = this.#keep(led ? new MeshBasicMaterial({ map: art.map }) : new MeshLambertMaterial({ map: art.map }));
    if (led) mat.color.setScalar(this.time === 'day' ? 0.92 : 1);
    const wrap = (g) => { const { uv } = g.attributes; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) / span, i % 2); return g; };
    const back = this.#keep(new MeshLambertMaterial({ color: '#14171d', side: DoubleSide }));
    const x = P.HW + 4.2;
    const y = P.HL + 4.6;
    // どの辺でも、ピッチから見て文字が左から右へ読める向きに並べる
    for (const [name, line] of [['west', this.#line(-x, -y + 3, -x, y - 3, -1, 0)], ['east', this.#line(x, y - 3, x, -y + 3, 1, 0)], ['north', this.#line(-x + 3, y, x - 3, y, 0, 1)], ['south', this.#line(x - 3, -y, -x + 3, -y, 0, -1)]]) {
      this.#add(wrap(this.#sweep(line, [0, low], [0, high])), mat, name);
      this.#add(this.#sweep(line, [0, high], [0.22, high]), back, name); // 上のふちの厚み
    }
  }

  /** 2層のスタンドの間の帯。暗い壁の中央に、電光の帯が1本通る */
  #ribbon() {
    if (this.ribbonMat) return this.ribbonMat;
    const art = this.#keep(boardArt(this.o, { w: 4096, h: 256, band: [0.2, 0.8] }));
    this.ribbonArt = art;
    art.map.repeat.set(-1 / art.metres(3.1), 1 / 3.1); // 道は左回りなので、内側から読める向きに反転する
    this.ribbonMat = this.#keep(new MeshBasicMaterial({ map: art.map, color: this.time === 'day' ? '#b8bcc4' : '#e2e6ee' }));
    return this.ribbonMat;
  }

  #screen(x, z, y, w) {
    const c = document.createElement('canvas');
    c.width = 768; c.height = 384;
    this.screenCtx = c.getContext('2d');
    this.screenTex = this.#keep(new CanvasTexture(c));
    this.screenTex.colorSpace = SRGBColorSpace;
    const frame = new Mesh(this.#keep(new BoxGeometry(w + 0.8, w / 2 + 0.8, 0.6)), this.#keep(new MeshLambertMaterial({ color: '#14161b' })));
    frame.position.set(x, z, -y);
    const face = new Mesh(this.#keep(new PlaneGeometry(w, w / 2)), this.#keep(new MeshBasicMaterial({ map: this.screenTex, fog: false })));
    face.position.set(x, z, -y + 0.32);
    this.sides.north.add(frame, face);
    this.screen = { face, frame, half: w / 4, power: 1, cut: false };
    this.setScore('0 - 0', '');
  }

  /** 大型ビジョンが画面の上端や得点の表示に重なって切れるときは、消灯して画面ごと下げ、文字の切れ端を見せない */
  #watchScreen(dt, camera) {
    const s = this.screen;
    if (!s) return;
    const p = this.eye ??= new Vector3();
    p.copy(s.face.position); p.y += s.half; p.project(camera);
    s.cut = p.z < 1 && p.y > (s.cut ? 0.6 : 0.68);
    s.power += ((s.cut ? 0 : 1) - s.power) * Math.min(1, dt * 5 + (dt === 0 ? 1 : 0));
    s.face.material.color.setScalar(s.power);
    s.face.visible = s.frame.visible = s.power > 0.04;
  }

  /** 大型ビジョンの表示 */
  setScore(score, message = '') {
    const g = this.screenCtx;
    if (!g) return;
    g.setTransform(2, 0, 0, 2, 0, 0);
    g.fillStyle = message ? this.o.c1 : '#05070c'; g.fillRect(0, 0, 384, 192);
    g.fillStyle = message ? inkOn(this.o.c1) : '#ffffff'; g.textAlign = 'center'; g.textBaseline = 'middle';
    let size = message ? 130 : 118;
    do { g.font = `italic 800 ${size}px "Barlow Condensed", "Zen Kaku Gothic New", "Hiragino Sans", "Arial Narrow", sans-serif`; size -= 8; } while (g.measureText(message || score).width > 344 && size > 40);
    g.fillText(message || score, 192, message ? 100 : 112);
    if (!message) { g.fillStyle = '#ffe600'; g.font = 'italic 700 34px "Barlow Condensed", "Arial Narrow", sans-serif'; g.fillText(`${this.o.league} LEAGUE`, 192, 32); }
    this.screenTex.needsUpdate = true;
  }

  // ---- 空・地面・遠景 ------------------------------------------------------------

  #sky(rng) {
    const l = this.look;
    const m = this.#keep(new ShaderMaterial({
      side: BackSide, depthWrite: false, fog: false,
      uniforms: { a: { value: new Color(l.top) }, b: { value: new Color(l.mid) }, c: { value: new Color(l.low) }, night: { value: this.dark && !this.rain ? 1 : 0 }, cloud: { value: this.dark ? 0.05 : this.rain ? 0.75 : 0.42 }, seed: { value: rng.range(0, 40) } },
      vertexShader: 'varying vec3 vP; void main() { vP = normalize(position); gl_Position = projectionMatrix * vec4(mat3(modelViewMatrix) * position, 1.0); gl_Position.z = gl_Position.w * 0.99999; }',
      fragmentShader: `
        precision highp float; varying vec3 vP; uniform vec3 a, b, c; uniform float night, cloud, seed;
        float h2(vec2 p) { p = fract(p * vec2(0.1031, 0.1030)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x); }
        float ns(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h2(i), h2(i + vec2(1, 0)), f.x), mix(h2(i + vec2(0, 1)), h2(i + vec2(1, 1)), f.x), f.y); }
        void main() {
          float t = clamp(vP.y, 0.0, 1.0);
          vec3 col = mix(c, b, smoothstep(0.0, 0.16, t)); col = mix(col, a, smoothstep(0.1, 0.62, t));
          vec2 q = vP.xz / (vP.y + 0.12) * 1.6 + seed;
          float n = ns(q) * 0.55 + ns(q * 2.1) * 0.28 + ns(q * 4.3) * 0.17;
          col = mix(col, mix(c, vec3(1.0), 0.45), smoothstep(0.52, 0.82, n) * cloud * smoothstep(0.02, 0.2, t));
          vec2 s = floor(vec2(atan(vP.x, vP.z) * 160.0, vP.y * 190.0));
          vec2 f = fract(vec2(atan(vP.x, vP.z) * 160.0, vP.y * 190.0)) - 0.5;
          float star = h2(s);
          col += night * step(0.9965, star) * smoothstep(0.24, 0.04, length(f)) * (0.25 + 0.6 * fract(star * 997.0)) * smoothstep(0.12, 0.4, t);
          gl_FragColor = vec4(col, 1.0);
          #include <colorspace_fragment>
        }`,
    }));
    const s = new Mesh(this.#keep(new SphereGeometry(300, 32, 16)), m);
    s.frustumCulled = false; s.renderOrder = -10;
    this.group.add(s);
  }

  #ground() {
    const mat = this.#keep(new MeshLambertMaterial({ color: this.look.ground }));
    const g = new Mesh(this.#keep(new PlaneGeometry(620, 620)), mat);
    g.rotation.x = -Math.PI / 2; g.position.y = -0.06;
    this.group.add(g);
    if (this.track) {
      const t = this.#keep(new MeshLambertMaterial({ map: this.#lanes() }));
      const m = new Mesh(this.#keep(new PlaneGeometry((P.HW + 13) * 2, (P.HL + 13) * 2)), t);
      m.rotation.x = -Math.PI / 2; m.position.y = -0.03;
      this.group.add(m);
    }
  }

  /** 陸上のトラック。れんが色の8レーンと白い線、外側は舗装 */
  #lanes() {
    const [W, H] = [(P.HW + 13) * 2, (P.HL + 13) * 2];
    const k = 1024 / W; // 1mあたりの画素
    const c = document.createElement('canvas');
    c.width = 1024; c.height = Math.round(H * k);
    const g = c.getContext('2d');
    const day = this.time === 'day';
    g.fillStyle = day ? '#77806f' : '#39413c';
    g.fillRect(0, 0, c.width, c.height);
    const lane = 0.95;
    const inner = 4.4; // タッチラインからいちばん内側の線まで（m）
    const ring = (off) => { g.beginPath(); g.roundRect((13 - off) * k, (13 - off) * k, (P.HW + off) * 2 * k, (P.HL + off) * 2 * k, (off + 9) * k); };
    ring(inner + lane * 8); g.fillStyle = day ? '#9c5644' : '#643a31'; g.fill();
    ring(inner); g.fillStyle = day ? '#5c7a4a' : '#24402a'; g.fill();
    g.strokeStyle = day ? 'rgba(255,255,255,.85)' : 'rgba(236,240,246,.6)';
    g.lineWidth = 0.12 * k;
    for (let i = 0; i <= 8; i++) { ring(inner + lane * i); g.stroke(); }
    const t = this.#keep(new CanvasTexture(c));
    t.colorSpace = SRGBColorSpace;
    t.anisotropy = 8;
    return t;
  }

  /** 低いスタンドの向こうに見える山並みと街の灯り */
  #hills(rng) {
    const w = 2048;
    const h = 128;
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const g = c.getContext('2d');
    const base = new Color(this.look.fog);
    for (const [lvl, amp, k] of [[54, 34, 0.25], [80, 20, -0.12], [100, 9, -0.38]]) {
      g.fillStyle = shade(`#${base.getHexString()}`, this.dark ? k * 0.6 - 0.2 : k - 0.18);
      g.beginPath(); g.moveTo(0, h);
      const f = [rng.int(3, 5), rng.int(8, 12), rng.int(19, 27)];
      const ph = [rng.range(0, 6), rng.range(0, 6), rng.range(0, 6)];
      for (let x = 0; x <= w; x += 4) { const a = (x / w) * Math.PI * 2; g.lineTo(x, lvl - amp * (0.5 * Math.sin(a * f[0] + ph[0]) + 0.32 * Math.sin(a * f[1] + ph[1]) + 0.18 * Math.sin(a * f[2] + ph[2]))); }
      g.lineTo(w, h); g.fill();
    }
    if (this.time !== 'day') for (let i = 0; i < 420; i++) { g.fillStyle = `rgba(255,${rng.int(190, 240)},${rng.int(110, 190)},${rng.range(0.25, 0.9)})`; g.fillRect(rng.next() * w, rng.range(98, 124), 2, 2); }
    const t = this.#keep(new CanvasTexture(c)); t.colorSpace = SRGBColorSpace; t.wrapS = RepeatWrapping;
    const m = new Mesh(this.#keep(new CylinderGeometry(240, 240, 34, 40, 1, true)), this.#keep(new MeshBasicMaterial({ map: t, transparent: true, side: BackSide, fog: false })));
    m.position.y = 14; m.renderOrder = -9;
    this.group.add(m);
  }

  /** 応援席の大旗。客席に立つ人が竿を握り、手もとを軸に左右へ振る。布は竿から遠いほど大きくはためき、振った向きから遅れてついてくる */
  #flags(rng) {
    const n = { 0: 16, 1: 9, 2: 4, 3: 14 }[this.o.div] ?? 6;
    const home = this.o.isHome === false ? 1 : -1;
    const at = { position: [], pivot: [], uv: [], ph: [], kind: [] };
    const idx = [];
    const W = 12;
    const H = 4;
    const c1 = new Color(this.o.c1);
    const c2 = new Color(this.o.c2);
    const put = (x, y, pivot, u, v, ph, kind) => { at.position.push(x, y, 0); at.pivot.push(...pivot); at.uv.push(u, v); at.ph.push(ph); at.kind.push(kind); };
    for (let i = 0; i < n; i++) {
      const w = rng.range(2.5, 3.7);
      const h = w * 0.66;
      const d = rng.range(1.5, 5 + this.size * 5);
      const pivot = [((i + rng.range(0.2, 0.8)) / n - 0.5) * 54, 2.1 + d * 0.48, -home * (P.HL + (this.track ? 13 : 8) + d)];
      const ph = rng.range(0, 6);
      const top = h + rng.range(1.9, 2.6);
      const dir = i % 2 ? 1 : -1;
      // 竿（細い板。布と同じ1回の描画で済ませる）
      const pole = at.ph.length;
      for (const y of [-0.5, top + 0.12]) for (const x of [-0.035, 0.035]) put(x, y, pivot, 0, 0, ph, -1);
      idx.push(pole, pole + 1, pole + 2, pole + 2, pole + 1, pole + 3);
      const start = at.ph.length;
      for (let a = 0; a <= W; a++) for (let b = 0; b <= H; b++) put(dir * (a / W) * w, top - h + (b / H) * h, pivot, a / W, b / H, ph, i % 4);
      for (let a = 0; a < W; a++) for (let b = 0; b < H; b++) { const k = start + a * (H + 1) + b; idx.push(k, k + 1, k + H + 1, k + H + 1, k + 1, k + H + 2); }
    }
    const g = this.#keep(new BufferGeometry());
    for (const [name, size] of [['position', 3], ['pivot', 3], ['uv', 2], ['ph', 1], ['kind', 1]]) g.setAttribute(name, new Float32BufferAttribute(at[name], size));
    g.setIndex(idx);
    this.flagMat = this.#keep(new ShaderMaterial({
      side: DoubleSide, fog: true, uniforms: UniformsUtils.merge([UniformsLib.fog, { uTime: { value: 0 }, uExcite: { value: 0 }, uA: { value: c1 }, uB: { value: c2 }, uLight: { value: this.look.crowd } }]),
      vertexShader: `attribute vec3 pivot; attribute float ph, kind; varying vec2 vUv; varying float vKind, vShade; uniform float uTime, uExcite;
        #include <fog_pars_vertex>
        void main() {
          float t = uTime * (1.5 + uExcite * 1.5) + ph; float k = kind < 0.0 ? 0.0 : uv.x; vec3 p = position;
          float swing = sin(t) * (0.3 + 0.2 * uExcite); float late = cos(t) * 0.5 * k * k; // 振る向きに遅れて、布の先がたなびく
          float w = uTime * 5.2 + ph * 3.0;
          float wave = sin(k * 6.5 - w + uv.y * 0.9);
          p.z += wave * 0.34 * k; p.y += sin(k * 4.4 - w * 0.8) * 0.13 * k - k * k * 0.32 + late * 0.35; p.x *= 1.0 - 0.09 * k;
          float a = swing + late * 0.22; float c = cos(a), s = sin(a);
          p.xy = vec2(c * p.x - s * p.y, s * p.x + c * p.y);
          vUv = uv; vKind = kind; vShade = 0.86 + 0.24 * cos(k * 6.5 - w + uv.y * 0.9) * min(1.0, k * 3.0);
          vec4 mvPosition = modelViewMatrix * vec4(p + pivot, 1.0); gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: `varying vec2 vUv; varying float vKind, vShade; uniform vec3 uA, uB; uniform float uLight;
        #include <fog_pars_fragment>
        void main() {
          float band = vKind < 0.5 ? step(0.34, vUv.y) * step(vUv.y, 0.66) : vKind < 1.5 ? step(abs(vUv.y - vUv.x), 0.17) : vKind < 2.5 ? step(vUv.y, 0.5) : step(length((vUv - 0.5) * vec2(1.5, 1.0)), 0.27);
          vec3 c = vKind < -0.5 ? vec3(0.32, 0.33, 0.36) : mix(uA, uB, band) * vShade;
          gl_FragColor = vec4(c * uLight, 1.0);
          #include <colorspace_fragment>
          #include <fog_fragment>
        }`,
    }));
    const m = new Mesh(g, this.flagMat);
    m.frustumCulled = false;
    this.sides[home > 0 ? 'north' : 'south'].add(m);
  }

  #cornerFlags() {
    const pole = this.#keep(new CylinderGeometry(0.02, 0.02, 1.5, 6));
    const cloth = this.#keep(new PlaneGeometry(0.42, 0.3));
    const pm = this.#keep(new MeshLambertMaterial({ color: '#f5f5f0' }));
    const cm = this.#keep(new MeshLambertMaterial({ color: this.o.c1, side: DoubleSide }));
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
      const p = new Mesh(pole, pm); p.position.set(sx * P.HW, 0.75, -sy * P.HL); p.castShadow = true;
      const f = new Mesh(cloth, cm); f.position.set(sx * P.HW + 0.21, 1.34, -sy * P.HL);
      this.group.add(p, f);
    }
  }

  #rainfall(rng) {
    const n = 420;
    const pos = new Float32Array(n * 6);
    for (let i = 0; i < n; i++) { const x = rng.range(-16, 16); const y = rng.range(0, 16); const z = rng.range(-22, 8); pos.set([x, y, z, x + 0.05, y + 0.65, z], i * 6); }
    const g = this.#keep(new BufferGeometry());
    g.setAttribute('position', new Float32BufferAttribute(pos, 3));
    this.drops = new LineSegments(g, this.#keep(new LineBasicMaterial({ color: '#cfdcec', transparent: true, opacity: 0.26, fog: false })));
    this.drops.frustumCulled = false;
    this.group.add(this.drops);
  }

  /** dt: 実時間、excite 0〜1、camera: 雨を置く場所と、手前の屋根を隠すため */
  update(dt, excite, flash, camera) {
    this.clock += dt;
    const u = this.crowdMat.uniforms;
    u.uTime.value = this.clock; u.uExcite.value += (clamp(0.12 + excite, 0, 1) - u.uExcite.value) * Math.min(1, dt * 4); u.uFlash.value = this.time === 'day' ? 0 : flash;
    this.flagMat.uniforms.uTime.value = this.clock; this.flagMat.uniforms.uExcite.value = excite;
    if (this.boardArt) this.boardArt.map.offset.x = (this.clock * 0.018) % 1;
    if (this.ribbonArt) this.ribbonArt.map.offset.x = -(this.clock * 0.01) % 1;
    this.flood.update(this.clock);
    this.#watchScreen(dt, camera);
    if (this.drops) { this.drops.position.set(camera.position.x, camera.position.y - 6 - ((this.clock * 13) % 8), camera.position.z); this.drops.rotation.y = camera.rotation.y; }
    // カメラより手前にある屋根や看板は、視界をふさぐので隠す
    this.sides.east.visible = camera.position.x < P.HW + 3.6;
    this.sides.west.visible = camera.position.x > -P.HW - 3.6;
    this.sides.south.visible = camera.position.z < P.HL + 4;
    this.sides.north.visible = camera.position.z > -P.HL - 4;
  }

  dispose() { for (const x of this.junk) x.dispose?.(); this.group.removeFromParent(); }
}

function norm(a, b) { const x = a.nx + b.nx; const y = a.ny + b.ny; const l = Math.hypot(x, y) || 1; return { nx: x / l, ny: y / l }; }
Object.assign($out, { Stadium3D });
},

'js/view3d/spray.js': ($out) => {
// フリーキックで審判が芝に引く、消えるスプレーの線。ボールを置いた所の前の弧と、壁が前へ出ないための 9.15m の線。
// 壁のあるフリーキックで並び直したときに現れ、蹴ってからしばらくすると、泡が消えるように薄れていく。
const { BufferGeometry, Float32BufferAttribute, Mesh, MeshLambertMaterial } = $use('vendor/three/three.module.min.js');
const { clamp } = $use('js/core/util.js');
const { hash32 } = $use('js/core/rng.js');

const LINE = Object.freeze({ far: 9.15, over: 0.42, half: 0.055, step: 0.085 }); // 壁の前の線：ボールからの距離、壁の両端からはみ出す長さ、太さの半分、点の間隔（m）
const ARC = Object.freeze({ r: 0.3, turn: 1.25, half: 0.03, n: 18 }); // ボールの前の弧：半径（m）、左右へ回りこむ角度（rad）、太さの半分（m）、点の数
const STAY = 7; // 蹴ってから、薄れはじめるまでの秒数
const FADE = 6; // 薄れはじめてから、消えるまでの秒数
const HIGH = 0.014; // 芝からの高さ（m）

/** 0〜1の、毎回同じばらつき */
const grain = (...k) => (hash32(k.join(':')) % 1000) / 1000;

/** 点の列 pts（[x, y, 法線x, 法線y]）を、ふちのかすれた帯にして、位置・色・面の番号へ足す */
function ribbon(out, pts, half, tag) {
  const base = out.at.length / 3;
  pts.forEach(([x, y, nx, ny], i) => {
    const wide = half * (0.72 + 0.56 * grain(tag, i, 'w'));
    const thick = (i === 0 || i === pts.length - 1 ? 0.15 : 0.68) + 0.32 * grain(tag, i, 'a');
    for (const [side, a] of [[-1, 0], [-0.45, thick], [0.45, thick], [1, 0]]) { out.at.push(x + nx * wide * side, HIGH, -(y + ny * wide * side)); out.color.push(1, 1, 1, a); }
    if (i) for (let k = 0; k < 3; k++) { const a = base + (i - 1) * 4 + k; out.index.push(a, a + 1, a + 4, a + 1, a + 5, a + 4); }
  });
}

class Spray {
  constructor(scene) {
    this.mesh = new Mesh(new BufferGeometry(), new MeshLambertMaterial({ color: '#f3f6f2', vertexColors: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, side: 2 }));
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.renderOrder = 1;
    scene.add(this.mesh);
    this.seen = null; // 最後に見た、止まった球の並び方（match/setpiece.js の placeFor の返り値）
    this.laid = null; // いまの線を引いたときの並び方
    this.age = 0;
  }

  /** @param e 試合の計算  @param dt 試合の時間で進んだ秒数 */
  update(e, dt) {
    const set = e.restart ?? (e.dead?.snapped ? e.dead : null);
    if (set && set.plan !== this.seen) {
      this.seen = set.plan;
      const wall = set.type === 'fk' ? set.plan.wall : null;
      if (wall?.length) this.#lay(set, wall.map((p) => set.plan.spots.find((s) => s[0] === p)?.[1] ?? [p.x, p.y]));
      else if (set.cut) this.mesh.visible = false; // 場面が切り替わった。スローインのように続いていくときは、消えるのにまかせる
    }
    if (!this.mesh.visible) return;
    if (!set || set.plan !== this.laid) this.age += dt;
    const k = 1 - clamp((this.age - STAY) / FADE, 0, 1);
    this.mesh.material.opacity = 0.88 * k;
    if (k <= 0) this.mesh.visible = false;
  }

  /** 止まった球 {x, y, plan} と、壁に立つ選手の場所から、2本の線を引く */
  #lay({ x, y, plan }, spots) {
    this.laid = plan;
    this.age = 0;
    const mid = spots.reduce(([a, b], [px, py]) => [a + px / spots.length, b + py / spots.length], [0, 0]);
    const face = Math.atan2(mid[1] - y, mid[0] - x);
    const [fx, fy] = [Math.cos(face), Math.sin(face)];
    const out = { at: [], color: [], index: [] };
    const sides = spots.map(([px, py]) => -(px - x) * fy + (py - y) * fx); // 壁の並びの、左右の位置
    const [lo, hi] = [Math.min(...sides) - LINE.over, Math.max(...sides) + LINE.over];
    const n = Math.max(2, Math.round((hi - lo) / LINE.step));
    const tag = `${x.toFixed(1)},${y.toFixed(1)}`;
    ribbon(out, Array.from({ length: n + 1 }, (_, i) => { const s = lo + ((hi - lo) * i) / n; const d = LINE.far + (grain(tag, i, 'd') - 0.5) * 0.025; return [x + fx * d - fy * s, y + fy * d + fx * s, fx, fy]; }), LINE.half, `${tag}wall`);
    ribbon(out, Array.from({ length: ARC.n + 1 }, (_, i) => { const a = face + ((i / ARC.n) * 2 - 1) * ARC.turn; const [cx, cy] = [Math.cos(a), Math.sin(a)]; return [x + cx * ARC.r, y + cy * ARC.r, cx, cy]; }), ARC.half, `${tag}ball`);
    const g = this.mesh.geometry;
    g.dispose();
    this.mesh.geometry = new BufferGeometry();
    this.mesh.geometry.setAttribute('position', new Float32BufferAttribute(out.at, 3));
    this.mesh.geometry.setAttribute('normal', new Float32BufferAttribute(out.at.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
    this.mesh.geometry.setAttribute('color', new Float32BufferAttribute(out.color, 4));
    this.mesh.geometry.setIndex(out.index);
    this.mesh.visible = true;
  }

  dispose() { this.mesh.geometry.dispose(); this.mesh.material.dispose(); this.mesh.removeFromParent(); }
}
Object.assign($out, { Spray });
},

'js/view3d/turf-bits.js': ($out) => {
// 蹴った・着地した・滑ったときに舞う芝片と土のかけら、雨の日の水しぶき、滑りこんだあとの土けむりと芝の削れた跡、強く当たった瞬間の光。
// 動きは頂点シェーダーが時刻から計算するので、1コマごとの計算も転送も無い。全部まとめて1回の描画。
const { Color, InstancedBufferAttribute, InstancedBufferGeometry, Float32BufferAttribute, Mesh, ShaderMaterial, DynamicDrawUsage } = $use('vendor/three/three.module.min.js');

const GRASS = 0;
const WATER = 1;
const DUST = 2; // ふくらみながら流れて消える土けむり
const SCAR = 3; // 地面に残る、芝の削れた跡
const FLASH = 4; // 強く当たった瞬間の、細い光の筋と輪
const CLOD = 5; // 飛ぶ向きに伸びて見える、細かな土と芝のかけら
const SPARK = 6; // 的に当たって砕け散る、黄色い光のかけら

/** 滑っている間、何秒ごとに跡と土けむりを足すか */
const SKID = 0.05;

class TurfBits {
  /** @param look lookOf の返り値  @param max 同時に舞う数の上限 */
  constructor(scene, look, max = 420) {
    this.wet = look.rain;
    this.max = max;
    this.n = 0;
    this.clock = 0;
    this.until = -9; // 最後の1枚が消える時刻
    this.prev = null;
    this.steps = new Map();
    const g = new InstancedBufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    const attr = (name, size) => { const a = new InstancedBufferAttribute(new Float32Array(max * size), size); a.setUsage(DynamicDrawUsage); g.setAttribute(name, a); return a; };
    this.from = attr('from', 4); // 出た場所と時刻
    this.speed = attr('speed', 4); // 速さと、消えるまでの秒数
    this.kind = attr('kind', 4); // 種類・大きさ・回り方・色むら
    this.from.array.fill(-99);
    g.instanceCount = max;
    const green = new Color(look.grass[0]).multiplyScalar(look.lamps ? 1.15 : 1.35);
    // 砕けた的のかけらだけは、奥行きも書く別の材料で描く。書かないと、背景のぼけ（lens.js）に溶けて見えなくなる
    const uniforms = { time: { value: 0 }, green: { value: green }, soil: { value: new Color('#6b5a38') }, water: { value: new Color(look.lamp).lerp(new Color('#ffffff'), 0.5) }, dust: { value: new Color('#c9b68c').multiplyScalar(look.lamps ? 0.8 : 1) } };
    const code = {
      vertexShader: `
        attribute vec4 from; attribute vec4 speed; attribute vec4 kind; uniform float time;
        varying vec2 vQ; varying float vA; varying float vKind; varying float vMix; varying vec2 vAt; varying float vAge;
        void main() {
          float t = time - from.w;
          float life = speed.w;
          vQ = position.xy; vKind = kind.x; vMix = kind.w; vAt = from.xz;
          vAge = t / life;
          vA = t < 0.0 || t > life ? 0.0 : 1.0 - smoothstep(life * 0.55, life, t);
          #ifdef SOLID
            if (kind.x < 5.5) vA = 0.0;
          #else
            if (kind.x > 5.5) vA = 0.0;
          #endif
          if (vA <= 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
          if (kind.x > 3.5 && kind.x < 4.5) { // 当たった瞬間の光。いつもカメラを向く
            vec4 at = viewMatrix * vec4(from.xyz, 1.0);
            at.z += 0.3; // 体や芝に埋もれないよう、少し手前へ
            at.xy += position.xy * kind.y * (0.55 + 0.75 * sqrt(vAge));
            gl_Position = projectionMatrix * at;
            return;
          }
          if (kind.x > 2.5 && kind.x < 3.5) { // 削れた跡は地面に寝かせる。speed は滑った向き×長さの半分
            vec2 go = speed.xz;
            vec2 across = normalize(vec2(-go.y, go.x)) * kind.y;
            vec2 q = from.xz + go * position.y + across * position.x;
            vAt = q;
            gl_Position = projectionMatrix * viewMatrix * vec4(q.x, 0.012, q.y, 1.0);
            return;
          }
          // 空気に押されて横の勢いは早く落ち、芝片はひらひら落ちる
          bool clod = kind.x > 4.5;
          bool puffy = kind.x > 1.5 && !clod;
          float drag = clod ? 1.5 : puffy ? 4.2 : kind.x > 0.5 ? 1.6 : 3.2;
          float slip = (1.0 - exp(-drag * t)) / drag;
          float fall = clod ? 9.8 : puffy ? 0.35 : kind.x > 0.5 ? 9.8 : 5.4;
          vec3 p = from.xyz + vec3(speed.x * slip, speed.y * t - 0.5 * fall * t * t, speed.z * slip);
          p.y = max(p.y, 0.014);
          vec4 mv = viewMatrix * vec4(p, 1.0);
          float a = kind.z * (t * (puffy ? 0.8 : 7.0) + 1.0);
          if (clod) { // 画面の上で、飛んでいる向きへ細長くのばす
            vec3 v = (viewMatrix * vec4(speed.x * exp(-drag * t), speed.y - fall * t, speed.z * exp(-drag * t), 0.0)).xyz;
            float l = length(v.xy);
            vec2 go = l > 0.01 ? v.xy / l : vec2(0.0, 1.0);
            float still = step(p.y, 0.015);
            float thin = kind.x > 5.5 ? 0.3 + 0.7 * vA : 1.0;
            mv.xy += (go * position.y * kind.y * (0.5 + (kind.x > 5.5 ? 0.2 : 0.34) * l * (1.0 - still)) + vec2(go.y, -go.x) * position.x * kind.y * 0.42) * thin;
            gl_Position = projectionMatrix * mv;
            return;
          }
          vec2 size = puffy ? vec2(kind.y * (0.55 + 1.9 * (1.0 - exp(-3.4 * t)))) : kind.x > 0.5 ? vec2(kind.y * 0.42, kind.y * (0.42 + 0.05 * length(speed.xyz))) : vec2(kind.y * 0.3 * (0.45 + 0.55 * abs(cos(a * 1.7))), kind.y);
          if (puffy) size.y *= 0.62; // 土けむりは地面にそって横へ広がる
          vec2 q = position.xy * size;
          mv.xy += vec2(q.x * cos(a) - q.y * sin(a), q.x * sin(a) + q.y * cos(a));
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `
        uniform vec3 green, soil, water, dust; varying vec2 vQ; varying float vA; varying float vKind; varying float vMix; varying vec2 vAt; varying float vAge;
        float h(vec2 p) { p = fract(p * vec2(0.1031, 0.1030)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x); }
        float n(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), f.x), f.y); }
        void main() {
          if (vKind > 5.5) {
            if (abs(vQ.x) + abs(vQ.y) > 1.0) discard; // ひし形のかけら
            gl_FragColor = vec4(vMix > 0.82 ? vec3(0.88, 0.13, 0.11) : vMix > 0.6 ? vec3(1.0) : vec3(1.0, 0.9, 0.0), 1.0);
            return;
          } else if (vKind > 4.5) {
            float k = 1.0 - smoothstep(0.55, 1.0, length(vQ));
            gl_FragColor = vec4(mix(soil * 1.1, green * 1.25, step(0.45, vMix)) * (0.7 + 0.6 * fract(vMix * 7.0)), k * vA);
          } else if (vKind > 3.5) {
            float d = length(vQ);
            float a = atan(vQ.y, vQ.x) + vMix * 6.28;
            float ray = pow(abs(cos(a * 4.0)), 26.0) * 0.9 + pow(abs(cos(a * 6.5 + 1.0)), 40.0) * 0.6;
            float reach = (1.0 - smoothstep(0.15, 1.0, d)) * smoothstep(vAge * 0.75 - 0.1, vAge * 0.75 + 0.12, d);
            float ring = exp(-pow((d - 0.2 - 0.62 * vAge) / 0.045, 2.0)) * 0.55;
            float core = exp(-pow(d / 0.2, 2.0)) * (1.0 - smoothstep(0.0, 0.5, vAge));
            gl_FragColor = vec4(mix(vec3(1.0), vec3(1.0, 0.93, 0.62), d), clamp((ray * reach + ring) * (1.0 - vAge) + core, 0.0, 1.0) * 0.86);
          } else if (vKind > 2.5) {
            // むらは地面の場所で決める。続けて置いた跡どうしの模様がつながり、同じ形の繰り返しに見えない
            float rough_ = n(vAt * 17.0) * 0.6 + n(vAt * 41.0) * 0.4;
            float k = (1.0 - smoothstep(0.3, 1.0, abs(vQ.x) + (rough_ - 0.5) * 0.9)) * (1.0 - smoothstep(0.6, 1.0, abs(vQ.y)));
            gl_FragColor = vec4(mix(green * 0.42, soil * 0.6, smoothstep(0.45, 0.75, rough_) * 0.7), k * vA * 0.46);
          } else if (vKind > 1.5) {
            // もくもくした濃淡。ひとつずつ違う模様にして、丸い玉に見せない
            float curl = n(vQ * 2.1 + vMix * 37.0) * 0.62 + n(vQ * 5.3 + vMix * 91.0) * 0.38;
            float puff = (1.0 - smoothstep(0.25, 1.0, length(vQ) + (0.5 - curl) * 0.85)) * (0.35 + 0.65 * curl);
            gl_FragColor = vec4(dust * (0.82 + 0.12 * vQ.y + 0.16 * curl), puff * vA * 0.3);
          } else if (vKind > 0.5) {
            float d = length(vQ);
            float k = smoothstep(1.0, 0.2, d);
            gl_FragColor = vec4(water, k * vA * 0.5);
          } else {
            float k = step(abs(vQ.x), 1.0 - 0.75 * max(0.0, vQ.y)); // 先の細い葉
            if (k < 0.5) discard;
            vec3 c = vMix > 0.86 ? soil : green * (0.65 + vMix * 0.8);
            gl_FragColor = vec4(c * (0.8 + 0.2 * vQ.y), vA);
          }
          #include <colorspace_fragment>
        }`,
    };
    this.mesh = new Mesh(g, new ShaderMaterial({ transparent: true, depthWrite: false, uniforms, ...code }));
    this.shards = new Mesh(g, new ShaderMaterial({ uniforms, defines: { SOLID: 1 }, ...code }));
    this.shining = -9; // 最後のかけらが消える時刻
    for (const m of [this.mesh, this.shards]) { m.frustumCulled = false; m.renderOrder = 3; m.visible = false; scene.add(m); }
  }

  #one(x, y, z, vx, vy, vz, kind, size, life) {
    const i = this.n++ % this.max;
    this.from.array.set([x, y, z, this.clock], i * 4);
    this.speed.array.set([vx, vy, vz, life], i * 4);
    this.kind.array.set([kind, size, Math.random() * 2 - 1, Math.random()], i * 4);
  }

  /**
   * はじける。試合の座標 (x, y)、飛ぶ向き (dx, dy)、強さ 0〜1
   * @param o {up: 上への勢い, spread: 広がり, count: 芝片の数の倍率}
   */
  burst(x, y, dx, dy, power, { up = 1, spread = 1, count = 1 } = {}) {
    const l = Math.hypot(dx, dy) || 1;
    const [ux, uy] = [dx / l, dy / l];
    const many = (kind, n, fast, lift, size, life) => {
      for (let i = 0; i < n; i++) {
        const side = (Math.random() - 0.5) * 1.9 * spread;
        const go = (0.25 + Math.random() * 0.9) * fast * power;
        this.#one(x + (Math.random() - 0.5) * 0.14, 0.02 + Math.random() * 0.03, -(y + (Math.random() - 0.5) * 0.14), (ux + -uy * side) * go, (0.45 + Math.random()) * lift * up * (0.5 + power * 0.5), -(uy + ux * side) * go, kind, size * (0.6 + Math.random() * 0.8), life * (0.7 + Math.random() * 0.6));
      }
    };
    many(GRASS, Math.round((this.wet ? 6 : 13) * power * count), 3.4, 1.75, 0.03, 0.85);
    if (!this.wet) many(CLOD, Math.round(20 * power * count), 4.4, 2.3, 0.013, 0.6);
    if (this.wet) many(WATER, Math.round(24 * power * count), 4.6, 2.1, 0.026, 0.55);
    this.#sent(1.4);
  }

  /** 舞っているものを、すべて消す */
  hide() { this.mesh.visible = this.shards.visible = false; }

  /** 強く当たった瞬間の光。試合の座標 (x, y)、高さ z、強さ 0〜1 */
  flash(x, y, z, power) {
    this.#one(x, z + 0.11, -y, 0, 0, 0, FLASH, 0.5 + 0.55 * power, 0.15);
    this.#sent(0.2);
  }

  /** 的が砕ける。場所 (x, y, z)、的の半径 r。輪のふちから外へ、光のかけらがはじけ飛ぶ */
  shatter(x, y, z, r) {
    for (let i = 0; i < 64; i++) {
      const a = (i / 64 + Math.random() * 0.03) * Math.PI * 2;
      const at = r * (i % 3 ? 1 : Math.random());
      const go = 1.2 + Math.random() * 4.6;
      this.#one(x + Math.cos(a) * at, z + Math.sin(a) * at, -y + 0.05, Math.cos(a) * go, Math.sin(a) * go + 1.4, 0.6 + Math.random() * 2.6, SPARK, 0.1 + Math.random() * 0.13, 0.7 + Math.random() * 0.7);
    }
    this.shining = this.clock + 1.5;
    this.#sent(1.5);
  }

  /** 増えた分を、描画の側へ送る。life は、いちばん長く残る1枚の秒数 */
  #sent(life) {
    this.until = Math.max(this.until, this.clock + life);
    for (const a of [this.from, this.speed, this.kind]) a.needsUpdate = true;
  }

  /**
   * 滑りこみ。体の下から芝の削れた跡が伸び、かかとの先から土けむり（雨なら水しぶき）と芝片が上がる
   * @param v その間に進んだ速さ(m/s)
   */
  #skid(x, y, dx, dy, v) {
    const reach = Math.max(0.2, v * SKID * 0.62);
    this.#one(x - dx * 0.05, 0, -(y - dy * 0.05), dx * reach, 0, -dy * reach, SCAR, 0.13 + Math.random() * 0.04, 8);
    this.#one(x + dx * 0.72 - dy * 0.05, 0, -(y + dy * 0.72 + dx * 0.05), dx * reach, 0, -dy * reach, SCAR, 0.045 + Math.random() * 0.02, 7);
    if (!this.wet) for (let i = 0; i < 4; i++) {
      const side = (Math.random() - 0.5) * 1.5;
      const at = i ? 0.35 + i * 0.2 : 0.1;
      this.#one(x + dx * at, 0.05, -(y + dy * at), (dx * 0.35 - dy * side) * 1.9, 0.2 + Math.random() * 0.42, -(dy * 0.35 + dx * side) * 1.7, DUST, 0.1 + Math.random() * 0.13, 0.7 + Math.random() * 0.4);
    }
    this.burst(x + dx * 0.85, y + dy * 0.85, dx, dy, 0.7, { up: 0.95, spread: 1.5, count: 0.95 });
    this.#sent(8);
  }

  /** ボールの動きから、蹴った瞬間と、強く弾んだ瞬間を見つける。b は試合の座標のボール */
  ball(b) {
    const p = this.prev;
    this.prev = { vx: b.vx, vy: b.vy, vz: b.vz ?? 0, x: b.x, y: b.y, z: b.z };
    if (!p || Math.hypot(b.x - p.x, b.y - p.y) > 3) return;
    const v = Math.hypot(b.vx, b.vy);
    const jump = Math.hypot(b.vx - p.vx, b.vy - p.vy);
    if (b.z < 1.6 && jump > 15 && v > 17) this.flash(p.x, p.y, p.z, Math.min(1, (v - 14) / 18));
    if (b.z < 0.45 && jump > 7 && v > Math.hypot(p.vx, p.vy) + 5) this.burst(b.x, b.y, b.vx, b.vy, Math.min(1, 0.35 + v / 34));
    else if (b.z < 0.35 && p.vz < -3.2 && (b.vz ?? 0) > -0.5) this.burst(b.x, b.y, b.vx, b.vy, Math.min(1, -p.vz / 13), { up: 1.1, spread: 1.5, count: 0.7 });
  }

  /** 選手の動きから、滑りこみ・着地・（操作選手の）踏みこみ・止まった球への助走の一歩を見つける。id は選手を見分ける値、s は姿勢の状態。返り値は、いま助走の足が着いたか */
  foot(id, x, y, face, s, mine = false) {
    const m = this.steps.get(id) ?? this.steps.set(id, { z: 0, beat: 0, slide: 0, tread: 0 }).get(id);
    const z = s.z ?? 0;
    const [dx, dy] = [Math.cos(face), Math.sin(face)];
    if (s.slide > 0 && this.clock - m.slide > SKID) { m.slide = this.clock; this.#skid(x, y, dx, dy, s.speed ?? 9); }
    if (m.z > 0.28 && z < 0.06) this.burst(x, y, dx, dy, 0.42, { spread: 3, count: 0.8 });
    m.z = z < 0.06 ? 0 : Math.max(m.z, z);
    const beat = Math.floor((s.stride ?? 0) / Math.PI);
    if (mine && beat !== m.beat && (s.speed ?? 0) > (this.wet ? 3.2 : 6.4)) this.burst(x - dx * 0.2, y - dy * 0.2, -dx, -dy, this.wet ? 0.3 : 0.2, { up: 0.8, spread: 1.4 });
    m.beat = beat;
    const landed = (s.tread ?? 0) > m.tread;
    m.tread = s.tread ?? 0;
    if (landed) this.burst(x + dx * 0.12, y + dy * 0.12, -dx, -dy, this.wet ? 0.3 : 0.2, { up: 0.75, spread: 1.5 });
    return landed;
  }

  update(dt) {
    this.clock += dt;
    this.mesh.material.uniforms.time.value = this.clock;
    this.mesh.visible = this.clock < this.until;
    this.shards.visible = this.clock < this.shining;
  }

  dispose() { this.mesh.geometry.dispose(); for (const m of [this.mesh, this.shards]) { m.material.dispose(); m.removeFromParent(); } }
}
Object.assign($out, { TurfBits });
},

'js/view3d/view.js': ($out) => {
// 試合の3D表示。エンジンの状態を読むだけで、書き換えない。
// 舞台（スタジアム・芝・ゴール）、選手22人とボール、照明、カメラ、補助表示、リプレイ、写真をまとめる。
const { Scene, Fog, Color, Matrix4, Frustum, Sphere, Vector3 } = $use('vendor/three/three.module.min.js');
const { clamp, dist, hypot, lerp } = $use('js/core/util.js');
const { hash32 } = $use('js/core/rng.js');
const { lifting } = $use('js/match/assist.js');
const { footOf, striding, wayOf } = $use('js/match/runup.js');
const { RUNUPS, markOf } = $use('js/core/strike.js');
const { P, PHY } = $use('js/match/constants.js');
const { keeperSpot, laneSafety } = $use('js/match/ai.js');
const { feedPlan, ripeness } = $use('js/match/goalie.js');
const { shotQuality } = $use('js/match/kick.js');
const { readFlick } = $use('js/match/user.js');
const { passTarget } = $use('js/match/technical.js');
const { memory, readBall, readPlayer } = $use('js/view3d/actor.js');
const { Ball3D } = $use('js/view3d/ball3d.js');
const { CameraRig } = $use('js/view3d/camera3d.js');
const { Footballer } = $use('js/view3d/footballer.js');
const { Goal3D } = $use('js/view3d/goal3d.js');
const { Guides } = $use('js/view3d/guides3d.js');
const { Lens, heroAt } = $use('js/view3d/lens.js');
const { kitTextures } = $use('js/view3d/kits.js');
const { keeperKits } = $use('js/clubpack/kit/keeper.js');
const { makePitch, wornOf } = $use('js/view3d/pitch.js');
const { castPress, takePress } = $use('js/view3d/press-shots.js');
const { Pace, QUALITY, closeRenderer, cutTies, keepColors, letGo, lightScene, openRenderer, watchLoss } = $use('js/view3d/render-kit.js');
const { SeeThrough, hiddenBehind } = $use('js/view3d/see-through.js');
const { easeAngle, easeK, headingOf } = $use('js/view3d/space.js');
const { FootShadows, SunRig } = $use('js/view3d/stage-kit.js');
const { Stadium3D } = $use('js/view3d/stadium3d.js');
const { Spray } = $use('js/view3d/spray.js');
const { TurfBits } = $use('js/view3d/turf-bits.js');

const REC_HZ = 30;
const REC_SEC = 6.6;
const EARSHOT = 22; // 助走の足音が聞こえる、カメラからの距離（m）
const SETTLE = 0.4; // 再開してから、構え（e.aim）に入るまでに待つ長さ（秒）

class MatchView {
  /** @param o {stadium:{div,cap,c1,c2,away,seed,big,league,name,isHome}, teams, camera:{camera:'fix'|'pro'|'tv', follow:'me'|'ball', zoom:%}, quality:'auto'|'high'|'light'} */
  constructor(canvas, o) {
    this.canvas = canvas;
    this.pace = new Pace(o.quality !== 'high' && o.quality !== 'light');
    this.base = QUALITY[o.quality === 'light' ? 'light' : 'high'];
    this.q = this.pace.heavy ? QUALITY.light : this.base; // 前の試合で重いとわかっている端末は、はじめから軽い画質にする
    this.gl = openRenderer({ canvas });
    this.lens = new Lens(this.gl);
    this.veil = new SeeThrough();
    this.coming = false; // 自分（GK）へシュートが飛んできているか
    this.gpu = watchLoss(canvas, { gone: () => letGo(this.gl, [this.scene], [this.env, this.lens]), back: () => this.env.renew() });

    this.scene = new Scene();
    this.stadium = new Stadium3D(o.stadium);
    const look = this.stadium.look;
    this.look = look;
    this.gl.toneMappingExposure = look.exposure;
    this.env = lightScene(this.gl, this.scene, look, { club: o.stadium.c1, size: this.q.env });
    this.scene.fog = new Fog(new Color(look.fog), look.near, look.far);
    this.scene.add(this.stadium.group);
    const s = o.stadium;
    this.pitch = makePitch(look, { worn: wornOf(s.div), wet: this.stadium.rain, seed: hash32(`turf${s.seed}`), anisotropy: Math.min(8, this.gl.capabilities.getMaxAnisotropy()), cross: s.div === 0 || s.div === 3, rich: this.q.rich });
    this.scene.add(this.pitch.mesh);
    this.goals = [new Goal3D(-1), new Goal3D(1)];
    for (const g of this.goals) this.scene.add(g.group);
    this.sun = new SunRig(this.scene, look, this.q.shadow);
    this.feet = new FootShadows(this.scene, 22, look.lamps);
    this.bits = new TurfBits(this.scene, look);
    this.spray = new Spray(this.scene);

    this.teams = o.teams;
    this.gk = keeperKits(o.teams.map((t) => t.kit));
    this.actors = new Map();
    this.ball = new Ball3D(this.scene);
    this.guides = new Guides(this.scene);
    this.rig = new CameraRig(o.camera);

    this.time = 0;
    this.excite = 0;
    this.flash = 0;
    this.frames = [];
    this.recT = 0;
    this.replay = null;
    this.replayNo = 0;
    this.kickT = 0; // 神足の構図を、蹴ったあとも続ける残り時間
    this.pointer = null; // 画面の外のボールの方向 {x, y, a}
    this.side = 30; // レーダーの横幅の半分（px）
    this.rush = 0; // 景色の流れの強さ
    this.hero = [0.5, 0.45]; // 主役の画面上の場所
    this.at = null; // ボールの見た目の位置
    this.footfalls = 0; // 助走の足が着いた強さ（0〜1）。画面が読んで音を鳴らし、0 に戻す
    this.done = false; // 新聞の写真を撮り終えて、もう描かないか
    this.out = { x: 0, side: 1, owner: null }; // ドリブル中のボールを横へずらして見せる量
    this.hold = new Vector3();
    this.frustum = new Frustum(); this.m4 = new Matrix4(); this.ball0 = new Sphere(new Vector3(), 1.6);
    keepColors(this.scene);
    this.resize();
  }

  // ---- 準備 ----------------------------------------------------------------

  resize() {
    const r = this.canvas.getBoundingClientRect();
    const w = Math.max(1, Math.round(r.width));
    const h = Math.max(1, Math.round(r.height));
    this.w = w; this.h = h;
    this.top = Math.min(globalThis.devicePixelRatio || 1, this.base.ratio); // 重い端末の画素の粗さは pace.ratio が受け持つ。ここでも下げると、二重に粗くなる
    this.#size();
    this.rig.resize(w, h);
  }

  #size() { this.gl.setPixelRatio(Math.max(0.75, this.top * this.pace.ratio)); this.gl.setSize(this.w, this.h, false); }

  setCamera(o) { this.rig.set(o); }

  /** 端末が追いつかないときは、画素を減らし、それでも重ければ影を減らす */
  #pace(dt) {
    if (!this.pace.tick(dt)) return;
    this.#size();
    this.q = this.pace.heavy ? QUALITY.light : this.base;
  }

  /** 端末が3Dの描画を止めているか */
  get lost() { return this.gpu.lost; }

  // ---- 1コマ ---------------------------------------------------------------

  /**
   * @param s MatchSession  @param dt 実時間  @param ui {preview, pass, aim, hold, pull} 指の状態（なければ null）
   * @param opt {guide:補助表示を出すか, tour:試合前の場内を見せるか, still:止まっているか, bare:輪や矢印を出さないか}
   */
  draw(s, dt, ui, opt) {
    if (this.lost || this.done) return;
    this.#pace(dt);
    this.time += dt;
    this.excite = Math.max(0, this.excite - dt * 0.3);
    this.flash = Math.max(0, this.flash - dt * 0.35);
    this.guides.begin(dt);
    this.pointer = null;
    this.coming = false; // 自分がGKで、打たれてから届くまで。操作ガイドの設定にかかわらず、ボールを体ごしに見せる
    if (this.replay) { this.#drawReplay(dt); return; }
    const e = s.e;
    const running = !opt.still;
    const gdt = running ? dt * Math.min(s.scale, 1) : 0; // 選手の動きは試合の時間に合わせる（スロー中はゆっくり）
    const joy = e.phase === 'goal' ? e.goalInfo.team : -1;
    const lead = s.acc;
    const states = [];
    let holder = null;
    for (const p of e.players) {
      if (p.off) { const a = this.actors.get(p.i); if (a) a.body.group.visible = false; continue; }
      const a = this.#actor(p);
      if (p === e.user) a.memory.drawn = ui?.aim != null; // 狙いを付けている指に合わせて、足を引く
      const st = readPlayer(e, p, a.memory, lead, gdt, joy, running ? dt : 0);
      states.push(st); st.i = p.i;
      if (st.holds) holder = st;
    }
    this.spray.update(e, gdt);
    const real = readBall(e, lead, holder);
    if (running) this.#record(e, states, real, dt);
    this.#camera(s, real, dt, opt, ui);
    const read = e.shot?.save?.read;
    this.coming = Boolean(read) && !read.done && read.gk === e.user && this.rig.kind === 'keep';
    const b = this.#beside(e, real, states, dt);
    const u = s.mode === 'play' ? e.user : null;
    const me = u ? states.find((x) => x.i === u.i) : null;
    if (me && !opt.tour && !opt.bare) this.#guide(s, u, me, b, ui, opt);
    this.#stage(states, b, gdt, dt, me ?? b);
  }

  /**
   * 上へ攻める視点では、足元のボールが持ち主の体に隠れてしまう。隠れるときだけ、見た目の位置を足の外側へずらす。
   * 試合の計算、カメラ、録画には、ずらす前の位置を使う。
   */
  #beside(e, b, states, dt) {
    const o = this.out;
    const width = this.rig.kind === 'fix' ? 0.6 : this.rig.kind === 'pro' ? 0.45 : 0;
    const p = e.owner;
    let want = 0;
    const { yaw } = this.rig.cur;
    if (width && p && !e.restart && !e.aim && b.z < 0.4) {
      const q = states.find((x) => x.i === p.i);
      const dx = b.x - q.x;
      const dy = b.y - q.y;
      const lat = dx * Math.cos(yaw) - dy * Math.sin(yaw);
      const away = dx * Math.sin(yaw) + dy * Math.cos(yaw); // 体より奥にあるほど＋
      // 試合の計算が決めた「持っている足」の側へ出す。境目で行き来しないよう、はっきり移ったときだけ変える
      const held = p.side * (Math.sin(p.face) * Math.cos(yaw) + Math.cos(p.face) * Math.sin(yaw));
      if (o.owner !== p.i || Math.abs(held) > 0.15) { o.owner = p.i; o.side = held < 0 ? -1 : 1; }
      const need = width * clamp(away / 0.4, 0, 1);
      if (lat * o.side < need) want = o.side * need - lat;
    } else if (!p) o.owner = null;
    o.x += (want - o.x) * easeK(9, dt);
    if (Math.abs(o.x) < 0.004) return b;
    return { ...b, x: b.x + Math.cos(yaw) * o.x, y: b.y - Math.sin(yaw) * o.x };
  }

  #stage(states, b, gdt, dt, focus) {
    const cam = this.rig.cam;
    this.m4.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.m4);
    const near = states.map((s) => ({ s, d: Math.hypot(cam.position.x - s.x, cam.position.z + s.y), f: Math.min(hypot(s.x - focus.x, s.y - focus.y), hypot(s.x - b.x, s.y - b.y)) })).sort((x, y) => x.f - y.f);
    this.feet.begin();
    const close = this.rig.kind === 'kick' || this.rig.kind === 'cross' ? 3.3 : 2.2; // カメラのすぐ前に立って視界をふさぐ選手は描かない
    near.forEach(({ s, d }, i) => {
      const a = this.actors.get(s.i);
      const g = a.body.group;
      this.ball0.center.set(s.x, 1, -s.y);
      const clear = s === focus ? this.veil.update(this.coming, this.coming ? hiddenBehind(this.rig, s, b) : 0, Boolean(s.dive), dt) : this.rig.kind !== 'pro' ? 1 : this.#clearOf(s); // 自分がGKのとき、体の裏に入る球は体を透かして見せる
      const blocks = (d < close && s !== focus) || clear <= 0.02;
      const seen = !blocks && this.frustum.intersectsSphere(this.ball0);
      g.visible = !blocks && (seen || i < 4); // 画面の外でも、近くの選手は影が見えることがある
      g.position.set(s.x, s.z, -s.y);
      g.rotation.y = headingOf(s.face);
      a.body.setShadow(i < this.q.casters);
      a.body.fade(clear);
      // 見えない選手も、画面に入ったとき姿勢が飛ばないように進めておく（遠ければ間引く）
      // 狙っている間の足の引きは、スローの中でも指の速さで動かす
      if (seen || this.tick % 3 === s.i % 3) a.body.pose(s, s.act?.kind === 'aim' ? dt : seen ? gdt : gdt * 3);
      if (seen) this.feet.put(s.x, s.y, s.z, i < 3 ? a.body : null);
      if (seen && gdt > 0 && this.bits.foot(s.i, s.x, s.y, s.face, s, s === focus) && d < EARSHOT) this.footfalls = Math.max(this.footfalls, 1 - d / EARSHOT);
    });
    this.tick = (this.tick ?? 0) + 1;
    this.feet.end();
    // 手で持っているボールは、いま決まった姿勢の手の中へ置く
    const held = states.find((s) => s.holds === 'hands' || s.holds === 'hand');
    const grip = held && this.actors.get(held.i)?.body;
    if (grip?.group.visible) { grip.grab(this.hold, held.holds); b = { ...b, x: this.hold.x, y: -this.hold.z, z: Math.max(0, this.hold.y - 0.11) }; }
    this.at = b;
    this.ball.update(b, gdt, cam, this.rig.px, this.rig.kind === 'fix' ? 9.5 : this.coming ? 12 : 7, this.coming, dt);
    if (gdt > 0) this.bits.ball(b);
    this.bits.update(gdt);
    for (const g of this.goals) { g.update(dt); g.thin(this.rig.kind === 'keep' && g.side < 0 ? 1 : 0); }
    this.stadium.update(dt, clamp(this.excite, 0, 1), clamp(this.flash, 0, 1), cam);
    // 影は、見せたい場所のまわりだけに細かく落とす
    const { high } = this.rig;
    this.sun.reach(this.rig.kind === 'fix' ? 25 : this.rig.kind === 'keep' ? 21 : this.rig.kind === 'tv' ? 18 : 17);
    const fwd = this.rig.kind === 'tv' ? 2 : 6;
    const yaw = this.rig.cur.yaw;
    this.sun.follow(focus.x + Math.sin(yaw) * fwd, -focus.y - Math.cos(yaw) * fwd);
    this.#rushFor(focus === b || this.replay ? null : focus, gdt);
    // 流れの中心。打ったあとはボールへ移して、行方をくっきり見せる
    const off = focus !== b && hypot(focus.x - b.x, focus.y - b.y) > 4 && focus.kicked > 0 ? b : focus;
    const to = heroAt(this.rig.project(off.x, off.y, off === b ? b.z : 0.9), this.w, this.h);
    this.hero = off === focus ? to : [this.hero[0] + (to[0] - this.hero[0]) * 0.4, this.hero[1] + (to[1] - this.hero[1]) * 0.4];
    // 高い視点は遠いので、そのぶん霧も遠ざける
    const push = high * 0.75;
    this.scene.fog.near = this.look.near + push; this.scene.fog.far = this.look.far + push;
    this.#expose();
  }

  /**
   * 背後の視点で、レーダーに足が重なる手前の選手をどこまで見せるか（1=ふつう、0=消す）。
   * 操作選手の足もとは CameraRig がレーダーより上に置いているので、重なりうるのは、カメラと操作選手の間に入った選手だけ
   */
  #clearOf(s) {
    const { rig } = this;
    const q = rig.project(s.x, s.y, 0);
    if (!q) return 1; // カメラより後ろ。どのみち映らない
    const aside = Math.abs(q.x - this.w / 2) - this.side - q.s * 0.45; // レーダーの横のふちから、体のふちまで
    if (aside > 0) return 1;
    return 1 - clamp((q.y - (this.h - rig.floor - 46)) / 40, 0, 1);
  }

  /** 画面の下のレーダーの大きさ。@param floor 画面の下から上端まで  @param side 横幅の半分（px） */
  setRadar(floor, side, roof = 0) { this.rig.clear(floor, roof); this.side = side; }

  /** その選手の3Dモデル。交代で人が替わったら作り直す */
  #actor(p) {
    const a = this.actors.get(p.i);
    if (a?.sid === p.sid && a.num === p.num) return a;
    a?.body.dispose();
    const t = this.teams[p.team];
    const keeper = p.pos === 'GK';
    const textures = kitTextures({ clubId: t.clubId, kit: keeper ? this.gk[p.team] : t.kit, number: p.num, back: p.back, scale: p.figure ? (this.q.rich ? 4 : 2) : 1 });
    const body = new Footballer({ look: p.look, textures, foot: p.foot, keeper, seed: hash32(String(p.sid ?? p.i)) % 997, height: p.height, figure: p.figure });
    this.scene.add(body.group);
    const made = { sid: p.sid, num: p.num, body, memory: memory() };
    this.actors.set(p.i, made);
    return made;
  }

  // ---- カメラ ---------------------------------------------------------------

  /**
   * 自分が、ゴールをねらうか、ゴール前へ上げる、止まった球の前にいるか。そうなら {way, mark: 助走を始める所, run: 助走の進み具合 0〜1, cut: 並び直したところか}
   * 構えに入る（e.aim）のは再開の少しあとなので、それまでの間も、同じ構図で待つ。テクニカル操作で構えを解いたら、ふだんの視点へ戻す
   */
  #address(e, me) {
    const set = e.restart ?? (e.dead?.cut && e.dead.snapped ? e.dead : null);
    if (!set || e.auto || (e.restart ? e.restart.taker : set.plan.taker) !== me || (set.type !== 'pk' && set.type !== 'fk' && set.type !== 'corner')) return null;
    const way = set.swing?.way ?? wayOf(e, me, set);
    if (way === 'run' || (e.restart && !e.aim && !set.swing && e.restart.t > SETTLE)) return null;
    return { way, mark: markOf(way), run: set.swing ? set.swing.t / RUNUPS[way].dur : 0, cut: !e.restart };
  }

  /** 止まった球を蹴る p が、助走を始める所 {x, y}（actor.js が決めて覚えている） */
  #stand(p) { return this.actors.get(p.i)?.memory.set?.mark ?? null; }

  #camera(s, b, dt, opt, ui) {
    const e = s.e;
    const rig = this.rig;
    const me = s.mode === 'play' ? e.user : null;
    const u = me ? { x: me.x + me.vx * s.acc, y: me.y + me.vy * s.acc, vx: me.vx, vy: me.vy } : null; // 描いている位置に合わせる
    const has = Boolean(me) && e.owner === me;
    const set = has ? e.restart?.type : null;
    if (opt.tour) { rig.update('tour', null, dt); return; }
    if (e.phase === 'goal' && e.goalT < 2.25) {
      const by = e.goalInfo.by;
      const p = by && !by.off ? by : null;
      if (p) { rig.update('goal', { x: p.x, y: p.y, side: p.x > 0 ? -1 : 1 }, dt); return; }
    }
    const wait = me ? this.#address(e, me) : null; // 自分が蹴る、止まった球。並び直したら、すぐに蹴るときの構図へ移る
    if (wait?.way === 'wide') { rig.update('cross', { b, dir: me.dir, aiming: true, cut: wait.cut, spot: this.#stand(me) }, dt); return; }
    const aiming = Boolean(has && e.aim) || Boolean(wait);
    const flying = Boolean(me && e.ball.flight && e.shot?.by === me);
    if (aiming) this.kickT = 0.45;
    if (flying) this.kickT = 0.45;
    else if (!aiming) this.kickT -= dt;
    if (u && rig.kick.from && (aiming || (rig.kind === 'kick' && (flying || this.kickT > 0 || e.phase === 'goal')))) { rig.update('kick', { b, dir: me.dir, aiming, t: e.aim?.t ?? 0, ...wait }, dt); return; }
    if (aiming) { rig.update('kick', { b, dir: me.dir, aiming, t: e.aim?.t ?? 0, ...wait }, dt); return; }
    // はじいて上げるコーナーなど。蹴ったあとも、誰かが触るまでは同じ所から見る
    const lifts = has && lifting(e);
    if (lifts || (rig.kind === 'cross' && me && !e.owner && e.last === me && (e.shot?.by === me || (e.pass?.from === me && !e.pass.done)))) { rig.update('cross', { b, dir: me.dir, aiming: lifts, spot: this.#stand(me) }, dt); return; }
    if (me?.pos === 'GK' && this.#keeper(s, me, u, b, dt)) return;
    const pk = e.restart?.type === 'pk' ? { ...e.restart, by: e.restart.taker } : e.dead?.type === 'pk' && e.dead.t > e.dead.dur * 0.35 ? { x: e.dead.x, y: e.dead.y, by: e.dead.plan.taker } : e.shot?.pk ? { x: 0, y: e.shot.by.dir * (P.HL - P.SPOT), by: e.shot.by } : null;
    if (pk && me && pk.by !== me) { rig.update('spot', { x: 0, y: pk.y, dir: pk.by.dir, side: footOf(e, pk.by) === 'L' ? -1 : 1 }, dt); return; }
    if (rig.mode === 'fix') { rig.update('fix', { u, b, has, set }, dt); return; }
    // 自分のシュートの行方は、枠に届くか外れるまで追う
    const shot = Boolean(me && e.shot?.by === me && !e.owner);
    // 打った瞬間から0.25秒ほど、画角をわずかに狭めて勢いを出す
    this.struck = shot ? Math.max(0, (this.struck ?? 1) - dt / 0.5) : null;
    // 攻めの度合い：自分のチームが攻めていて、ゴールが近いほど1に近い。1なら、自分と敵ゴールの両方がいつも画面に入る構図になる
    const mine = e.owner ? e.owner.team === me?.team : e.pass?.from?.team === me?.team || e.shot?.by.team === me?.team;
    const near = me ? clamp((52 - hypot(u.x, me.dir * P.HL - u.y)) / 12, 0, 1) : 0; // 40mから内側は1（シュートになるのは38mまで。打つ前に、もうゴールが映っている）
    const attack = me && mine && set !== 'throw' ? near * (has ? 1 : clamp((34 - hypot(b.x, me.dir * P.HL - b.y)) / 9, 0, 1) * clamp((27 - hypot(u.x - b.x, u.y - b.y)) / 9, 0, 1)) : 0;
    const aims = has && (ui?.aim != null || ui?.preview != null || ui?.hold === 'shot') && near > 0.6; // 指をはじきはじめた、シュートのボタンを押した
    // 奪い合いの近さ：相手がボールを運んでいて、自分がその足もとへ迫るほど1に近い
    const duel = me && e.owner && !mine && !e.restart ? clamp((6 - hypot(u.x - b.x, u.y - b.y)) / 3, 0, 1) : 0;
    if (rig.mode === 'tv' || !u) { rig.update('tv', { u, b, has, attack, duel, shot, ready: aims ? 1 : 0, strike: this.#still() ? 0 : Math.min(1, (this.struck ?? 0) * 2), goal: me ? me.dir * P.HL : 0, wide: !u }, dt); return; }
    rig.update('pro', { u, b, has, set, shot }, dt);
  }

  /**
   * 自分がGKのときの構図。ふだんは自陣ゴールの後ろから。サイドカメラを選んでいれば、組み立ては横から見せ、打たれる場面だけゴールの後ろへ切り替える
   * @returns {boolean} カメラを決めたら true
   */
  #keeper(s, me, u, b, dt) {
    const e = s.e;
    const foePk = (e.restart?.type === 'pk' && e.restart.team !== me.team) || (e.dead?.type === 'pk' && e.dead.team !== me.team && e.dead.t > e.dead.dur * 0.35);
    const read = e.shot?.save?.read;
    if (read) this.watchT = 0.55; else this.watchT = Math.max(0, (this.watchT ?? 0) - dt); // 止めた瞬間も、少しのあいだ同じ構図で見せる
    const has = e.owner === me;
    const shot = Boolean(read) || foePk || (this.watchT > 0 && !(has && me.down <= 0));
    if (this.rig.mode === 'tv' && !shot && s.alert !== 'solo') {
      // 横から：自分と、攻めてくるボールを、斜めに見渡す
      this.rig.update('tv', { u, b, has, attack: 0, duel: 0, shot: false, ready: 0, strike: 0, goal: -me.dir * P.HL, guard: true, wide: false }, dt);
      return true;
    }
    const state = shot ? 'shot' : has ? 'feed' : s.alert ? 'alert' : 'calm';
    this.rig.update('keep', { u, b, state, goal: -me.dir * P.HL, dir: me.dir, pass: read && !read.done ? read.cross.x - me.x : null }, dt);
    return true;
  }

  /** 端末の「動きを減らす」が入っているか */
  #still() { return this.calm ??= Boolean(globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches); }

  /**
   * 景色の流れの強さ。自分が強く蹴った瞬間と滑りこみで大きく、全力で走っている間はわずかに流れる。
   * @param me 操作選手の描画用の状態（いなければ null）
   */
  #rushFor(me, gdt) {
    if (this.#still() || !me) { this.rush = 0; return; }
    const { kind } = this.rig;
    const most = kind === 'pro' ? 0.62 : kind === 'tv' ? 0.5 : kind === 'kick' ? 0.6 : 0.35;
    const strong = me.kicked > 0 && me.kick?.type !== 'touch' && me.kick?.type !== 'pass' ? 0.5 + 0.5 * (me.kick?.pow ?? 0.8) : 0;
    const want = Math.max(strong, me.slide > 0 ? 0.62 : 0, clamp(((me.speed ?? 0) - 5.6) / 3, 0, 1) * 0.2) * most;
    this.rush += (want - this.rush) * easeK(want > this.rush ? 26 : 5, gdt);
  }

  /** いまの構図に合わせた、奥のぼけと光の仕上げ（lens.js）。遊びに要るもの（選手・ボール・ゴール）には、いつもピントを合わせる */
  #film() {
    const { rig } = this;
    const { lamps } = this.look;
    const base = { glow: 0.24 + 0.34 * lamps, edge: 0.26, punch: 0.34, rush: this.rush, hero: this.hero };
    const behind = (near) => Math.max(near, rig.goalDepth + 2.6);
    switch (rig.kind) {
      case 'tv': { // ゴールへ振り向いたときは、ゴールのすぐ先からぼかす
        const turned = clamp((rig.tv.turn - 0.45) / 0.35, 0, 1);
        const stands = Math.max(rig.tv.depth + 7, Math.min(rig.tv.depth + 24, rig.tv.edge + 3)); // 奥のタッチ際にいるときは、そのすぐ先のスタンドからぼかす
        const from = lerp(stands, Math.max(rig.tv.depth + 7, rig.goalDepth + 7), turned);
        return { ...base, from, to: from + lerp(lerp(10, 28, clamp((stands - rig.tv.depth - 7) / 17, 0, 1)), 20, turned), blur: 0.9, radius: 6 };
      }
      case 'pro': { const from = behind(rig.pro.back + 22); return { ...base, from, to: from + 15, blur: 0.92, radius: 6 }; }
      case 'kick': { const from = behind(14); return { ...base, from, to: from + 13, blur: 1, radius: 7, edge: 0.32 }; }
      case 'cross': return { ...base, from: 62, to: 84, blur: 0.8, radius: 6 };
      case 'goal': return { ...base, from: 7, to: 30, blur: 1, radius: 11, edge: 0.4 };
      case 'replay': return { ...base, from: 30, to: 70, blur: 0.8, radius: 6, edge: 0.36, rush: 0 };
      case 'keep': { const from = rig.keep.back + (rig.keep.h > 5 ? 60 : 38); return { ...base, from, to: from + 24, blur: 0.8, radius: 5 }; }
      case 'spot': return { ...base, from: 24, to: 40, blur: 0.9, radius: 6, edge: 0.3 };
      default: return base;
    }
  }

  /** 写す。軽い画質や、端末が追いつかないときは、仕上げを省いてそのまま描く */
  #expose() {
    if (this.q.rich) this.lens.render(this.scene, this.rig.cam, this.#film());
    else this.gl.render(this.scene, this.rig.cam);
  }

  // ---- 補助表示 --------------------------------------------------------------

  #guide(s, u, me, b, ui, opt) {
    const e = s.e;
    const g = this.guides;
    const rig = this.rig;
    const { cam } = rig;
    const far = rig.kind === 'fix' ? 1.75 : rig.kind === 'tv' ? 1.2 : 1.1;
    if (rig.kind === 'kick' || rig.kind === 'cross' || rig.kind === 'spot' || rig.kind === 'goal') { if (rig.kind === 'spot') g.self(me.x, me.y, me.face, cam, rig.px, far); } else {
      g.self(me.x, me.y, me.face, cam, rig.px, far, me.slide > 0 || me.down > 0 || me.kicked > 0);
      const { plan } = e;
      this.#pointTo(b, me, opt.guide && plan?.pass?.q && (ui?.hold ?? plan.main) === 'pass' ? plan.pass.q : null);
    }
    if (!opt.guide || striding(e)) return; // もう踏み出している
    if (u.pos === 'GK') { this.#guideKeeper(s, u, b, ui); return; }
    const mine = e.owner === u;
    if (!mine && e.phase === 'play' && !e.restart && e.owner) { const z = s.homeSpot(); if (hypot(z.x - u.x, z.y - u.y) > 7) g.homeSpot(z.x, z.y); }
    if (e.pass?.to === u && !e.owner) { // 自分へ来るボール。簡単操作では、宛て先ではなく、そこへ行けばいちばん早く触れる所を見せる（宛て先で待つと、相手が先に触りやすい）
      const at = !s.tech && !e.pass.done && u.meet ? u.meet : e.pass;
      g.landing(clamp(at.x, -33, 33), clamp(at.y, -51, 51));
    }
    if (!s.tech) { this.#guideEasy(e, u, b, ui); return; }
    // ここから下は、テクニカル操作でボールを持っているとき
    if (!mine) return;
    const set = e.restart?.type;
    if (e.aim) { g.frame(clamp(shotQuality(e, u) * 1.4, 0.15, 1)); if (ui?.aim != null) g.reticle(ui.aim, ui.aimZ ?? 1, cam, rig.px); return; }
    if (lifting(e)) { this.#guideLift(e, u, b, ui, null); return; }
    if (!set) {
      // パスのボタンに触れている間だけ、通る相手を見せる
      if (ui?.pass) { const t = passTarget(e, u, ui.pass, ui.pass.through); if (t) g.target(u.x, u.y, ui.pass.through ? t.lp.x : t.q.x, ui.pass.through ? t.lp.y : t.q.y, true, true); }
      return;
    }
    // 再開のキック
    const p = ui?.preview ? readFlick(e, u, ui.preview) : null;
    if (e.goalDist(u) < 34 && set !== 'throw' && set !== 'corner' && set !== 'goalkick') {
      g.frame(clamp(shotQuality(e, u) * 1.5, 0.15, 1));
      if (p?.type === 'shot') g.reticle(p.x, 0.9, cam, rig.px);
    }
    if (set !== 'pk') this.#mates(e, u, p?.type === 'pass' ? p.to : null);
    if (ui?.preview) { const l = hypot(ui.preview.x, ui.preview.y) || 1; g.flick(b.x, b.y, ui.preview.x / l, ui.preview.y / l, 2.4 + ui.preview.power * 6); }
  }

  /** パスを選べる味方。hit: いま狙っている相手  far: ここまでの距離（m）の人を見せる */
  #mates(e, u, hit, far = 34) {
    const list = e.mates(u).filter((q) => q.pos !== 'GK').map((q) => ({ q, d: dist(u, q) })).filter((x) => x.d < far).sort((x, y) => x.d - y.d).slice(0, 7);
    for (const { q } of list) this.guides.target(this.#low ? e.ball.x : u.x, this.#low ? e.ball.y : u.y, q.x, q.y, laneSafety(e, u, q.x, q.y) > 0.45, q === hit, this.#low);
  }

  /** 蹴る人のすぐ後ろの、低い所から見ているか */
  get #low() { return this.rig.kind === 'kick' || this.rig.kind === 'cross'; }

  /** 簡単操作：いまボタンを押すと何が起きるか（assist.js の refreshPlan）を、そのままピッチの上に見せる */
  #guideEasy(e, u, b, ui) {
    const { plan } = e;
    if (plan?.swipe) { this.#guideSwipe(e, u, b, ui); return; }
    if (!plan?.main) return;
    const g = this.guides;
    const { cam, px } = this.rig;
    const hold = ui?.hold ?? null;
    const pull = ui?.pull ?? null;
    const arrow = (x, y, r) => { const l = hypot(pull.x, pull.y) || 1; g.flick(x, y, pull.x / l, pull.y / l, r); };
    if (plan.main === 'ask') {
      const { from, ok } = plan.ask;
      if (pull) arrow(u.x, u.y, 4);
      else if (from && (ok || e.wants?.ask)) g.call(from.x, from.y, u.x, u.y, ok, Boolean(e.wants?.ask)); // 呼べば来る所にいる間だけ、線がつながる
      return;
    }
    if (plan.main === 'take') { if (pull) arrow(u.x, u.y, 3); return; }
    const pick = hold && plan[hold] ? hold : plan.main;
    const { shot, pass } = plan;
    if (shot) { g.frame(pick === 'shot' && shot.type === 'shot' ? clamp(0.35 + shotQuality(e, u) * 1.5, 0.35, 1) : 0.1); if (pick === 'shot' && shot.type === 'shot') g.reticle(shot.x, 0.9, cam, px); }
    if (!pass || hold === 'shot') return;
    if (pull && pick === 'pass') { this.#mates(e, u, pass.q ?? null); arrow(b.x, b.y, 2.6); if (pass.q) return; }
    if (pass.q) g.target(u.x, u.y, pass.x, pass.y, true, pick === 'pass');
    else if (!pull && pick === 'pass') { const l = hypot(pass.x - b.x, pass.y - b.y) || 1; g.flick(b.x, b.y, (pass.x - b.x) / l, (pass.y - b.y) / l, 4); }
  }

  /** 簡単操作で、はじいて蹴る場面：はじいている間は、いま離したらどこへ飛ぶか。触れる前は、選べる味方と、小さなボタンで渡す相手 */
  #guideSwipe(e, u, b, ui) {
    const { swipe, pass } = e.plan;
    const g = this.guides;
    const { cam, px } = this.rig;
    if (swipe === 'shot') {
      if (ui?.hold === 'pass') { this.#passTo(u, b, pass, ui.pull); return; }
      g.frame(clamp(shotQuality(e, u) * 1.4, 0.15, 1));
      if (ui?.aim != null) g.reticle(ui.aim, ui.aimZ ?? 1, cam, px);
      else if (pass?.q) g.target(b.x, b.y, pass.x, pass.y, true, false, true);
      return;
    }
    if (ui?.hold === 'pass') { this.#passTo(u, b, pass, ui.pull); return; }
    this.#guideLift(e, u, b, ui, pass?.q ?? null);
  }

  /** 味方へはじいて蹴る場面の、選べる味方と、いま離したら飛ぶ先。ready: 触れる前から光らせておく味方 */
  #guideLift(e, u, b, ui, ready) {
    const g = this.guides;
    const { cam, px } = this.rig;
    const to = ui?.preview ? readFlick(e, u, ui.preview) : null;
    if (to?.type === 'shot') { g.frame(0.8); g.reticle(to.x * u.dir, 1, cam, px); }
    this.#mates(e, u, to ? to.to ?? null : ready, 46);
    if (!ui?.preview) return;
    const l = hypot(ui.preview.x, ui.preview.y) || 1;
    if (to.type === 'space') g.flick(b.x, b.y, ui.preview.x / l, ui.preview.y / l, 3 + ui.preview.power * 5);
  }

  /** パスのボタンを押している間の、渡す相手と、指を引いている向き */
  #passTo(u, b, pass, pull) {
    if (!pass) return;
    if (pass.q) this.guides.target(b.x, b.y, pass.x, pass.y, true, true, this.#low);
    if (pull) { const l = hypot(pull.x, pull.y) || 1; this.guides.flick(b.x, b.y, pull.x / l, pull.y / l, 2.6); }
  }

  /** 自分がGKのとき：打たれた球の通り道、手の届く先、配球の相手 */
  #guideKeeper(s, u, b, ui) {
    const e = s.e;
    const g = this.guides;
    const { cam, px } = this.rig;
    const read = e.shot?.save?.read;
    if (read) {
      g.quiet();
      if (read.done || !read.cross.reach) return;
      // 簡単操作はすぐに見せる。テクニカル操作は、球筋を自分の目で読んでもらい、近づいてから薄く見せる
      const show = s.tech ? clamp((read.k - 0.36) / 0.22, 0, 0.75) : clamp(read.k / 0.06, 0, 1);
      if (Math.abs(read.goal.x) < 5.2 && read.goal.z < 3.6) {
        const at = { x: read.cross.x, y: u.y, z: Math.max(0.2, read.cross.z) };
        if (this.coming) g.incoming(b, at, read.left, PHY.G, show * (read.cmd ? 0.4 : 0.9), cam, px);
        g.saveRing(read.cross.x, u.y, Math.max(0.2, read.cross.z), read.k, read.cmd ? 0 : ripeness(read), show * (read.cmd ? 0.6 : 1), cam);
      }
      if (ui?.reach) g.hand(u.x + clamp(ui.reach.x, -3.2, 3.2) * u.dir, u.y, clamp(1.05 + ui.reach.z, 0.15, 2.5), cam, px);
      return;
    }
    // テクニカル操作：立ち位置の手本。ボールから見て、左右のコースが同じ広さになる場所（近くにいる間は出さない）
    if (s.tech && e.phase === 'play' && !e.restart && !e.rush && e.poss !== u.team && Math.abs(b.y - u.y) < 46) { const z = keeperSpot(e, u); if (hypot(z.x - u.x, z.y - u.y) > 1.3) g.homeSpot(z.x, z.y, 0.5); }
    if (e.owner !== u) { if (e.pass?.to === u && !e.owner) g.landing(clamp(e.pass.x, -33, 33), clamp(e.pass.y, -51, 51)); return; }
    if (u.toss) return;
    const plan = ui?.feed ? feedPlan(e, u, ui.feed) : null;
    const list = e.mates(u).map((q) => ({ q, d: dist(u, q) })).filter((x) => x.d > 6 && x.d < 40).sort((x, y) => x.d - y.d).slice(0, 7);
    for (const { q } of list) g.target(u.x, u.y, q.x, q.y, laneSafety(e, u, q.x, q.y) > 0.45, plan?.q === q && ui.feed.kind === 'throw');
    if (!plan) return;
    if (ui.feed.kind === 'punt' || !plan.q) g.landing(plan.x, plan.y);
    const l = hypot(plan.x - u.x, plan.y - u.y) || 1;
    g.flick(b.x, b.y, (plan.x - u.x) / l, (plan.y - u.y) / l, ui.feed.kind === 'punt' ? 5 + ui.feed.hold * 6 : 3.4);
  }

  /** ボールが画面の外なら、縁に矢印を出すための位置と角度。ボールは見えていて自分の選手が外なら、自分を指す */
  #pointTo(b, me, mate) {
    const inside = (x, y, z) => { const q = this.rig.project(x, y, z); return Boolean(q) && q.x > 6 && q.x < this.w - 6 && q.y > 40 && q.y < this.h - 10; };
    const lost = !inside(b.x, b.y, b.z) ? b : !inside(me.x, me.y, 0.9) ? me : mate && !inside(mate.x, mate.y, 0.9) ? mate : null;
    if (!lost) return;
    const m = 26;
    const top = 92;
    const low = this.h * 0.74;
    const { yaw } = this.rig.cur;
    const from = lost === me ? this.rig.center : me;
    const dx = lost.x - from.x;
    const dy = lost.y - from.y;
    const sx = dx * Math.cos(yaw) - dy * Math.sin(yaw);
    const sy = dx * Math.sin(yaw) + dy * Math.cos(yaw);
    const l = hypot(sx, sy) || 1;
    const ox = this.w / 2;
    const oy = this.h * 0.56;
    const k = Math.min((ox - m) / Math.max(1e-3, Math.abs(sx / l)), (sy > 0 ? oy - top : low - oy) / Math.max(1e-3, Math.abs(sy / l)));
    this.pointer = { x: ox + (sx / l) * k, y: oy - (sy / l) * k, a: Math.atan2(sx, sy), d: hypot(dx, dy), me: lost === me, mate: lost === mate && mate ? mate.num : 0 };
  }

  // ---- 演出 ----------------------------------------------------------------

  shake(k) { this.rig.shake = Math.max(this.rig.shake, k); }

  /** 足と足、体と体が強く当たった。ボールのところに光の筋を散らして、画面を揺らす */
  clash(k) {
    const b = this.at;
    if (b) this.bits.flash(b.x, b.y, b.z, k);
    this.shake(k);
  }

  /** 得点の瞬間。b: ボール  team: 得点したチーム  big: 自分のチームか */
  goalEffect(team, big, b) {
    this.excite = big ? 2 : 1;
    this.flash = big ? 1.6 : 0.8;
    this.shake(big ? 1.5 : 0.9);
    const side = b && b.y < 0 ? 0 : 1;
    this.goals[side].shake(b ? b.x : 0, b ? b.z : 1, clamp(hypot(b?.vx ?? 8, b?.vy ?? 8) / 6, 0.6, 1.5));
    this.goalSide = side ? 1 : -1;
    void team;
  }

  // ---- 録画とリプレイ -----------------------------------------------------------

  #record(e, states, b, dt) {
    this.recT += dt;
    if (e.phase !== 'play' && e.phase !== 'goal') return;
    if (this.recT < 1 / REC_HZ) return;
    this.recT = 0;
    this.frames.push({ t: e.time, b, s: states });
    while (this.frames.length > 2 && e.time - this.frames[0].t > REC_SEC) this.frames.shift();
  }

  clearRecord() { this.frames.length = 0; }

  /** 得点の場面を、毎回違う3つのカメラのどれかで見せる。at: ゴールが決まった試合内時刻 */
  startReplay(scorer, at) {
    const first = this.frames[0]?.t ?? Infinity;
    const last = this.frames[this.frames.length - 1]?.t ?? 0;
    if (first > at - 0.8 || last < at) return false;
    this.replay = { frames: this.frames.slice(), t: Math.max(first, at - 2.7), from: Math.max(first, at - 2.7), end: Math.min(last - 0.05, at + 0.75), at, scorer, side: this.goalSide ?? 1, type: this.replayNo++ % 3 };
    this.rig.rp = null;
    this.ball.cut();
    return true;
  }

  stopReplay() { this.replay = null; this.ball.cut(); }

  #drawReplay(dt) {
    const r = this.replay;
    const step = dt * (Math.abs(r.at - r.t) < 0.35 ? 0.34 : 0.72);
    const before = r.t;
    r.t += step;
    if (before < r.at && r.t >= r.at) { const b = r.frames.find((f) => f.t >= r.at)?.b; if (b) this.goals[r.side > 0 ? 1 : 0].shake(b.x, b.z, 1.2); this.flash = 1.2; }
    if (r.t >= r.end) { this.stopReplay(); return; }
    const i = Math.max(1, r.frames.findIndex((f) => f.t > r.t));
    const a = r.frames[i - 1];
    const c = r.frames[i];
    const k = clamp((r.t - a.t) / Math.max(1e-3, c.t - a.t), 0, 1);
    const mix = (x, y) => x + (y - x) * k;
    const states = c.s.map((q) => {
      const p = a.s.find((x) => x.i === q.i);
      if (!p || Math.abs(p.x - q.x) + Math.abs(p.y - q.y) > 4) return q;
      return { ...q, x: mix(p.x, q.x), y: mix(p.y, q.y), z: mix(p.z, q.z), face: easeAngle(p.face, q.face, k), stride: mix(p.stride, q.stride), strike: p.strike && q.strike && p.strike.way === q.strike.way ? { ...q.strike, t: mix(p.strike.t, q.strike.t), body: p.strike.body && q.strike.body ? { f: mix(p.strike.body.f, q.strike.body.f), l: mix(p.strike.body.l, q.strike.body.l), yaw: mix(p.strike.body.yaw, q.strike.body.yaw) } : null } : q.strike };
    });
    const b = { ...c.b, x: mix(a.b.x, c.b.x), y: mix(a.b.y, c.b.y), z: mix(a.b.z, c.b.z) };
    const me = states.find((p) => p.i === r.scorer);
    this.rig.update('replay', { b, me, side: r.side, type: r.type, k: (r.t - r.from) / (r.end - r.from) }, dt);
    this.#stage(states, b, step, dt, me ?? b);
  }

  /**
   * 翌日の新聞の一面に使う写真を撮る。選手もカメラも動かしたまま戻さず、このあとは何も描かない。試合が終わって、この画面を閉じる直前に呼ぶ
   * @param e エンジン  @param o career/events.js の pressShot の返り値
   * @returns {HTMLCanvasElement|null} 端末が3Dを止めているときは null
   */
  press(e, { shot, down, off }) {
    if (this.lost) return null;
    this.done = true;
    const on = (team) => e.players.filter((p) => p.team === team && !p.off);
    const cast = castPress(shot, { me: off ? null : e.userPlayer, mine: on(0), foes: on(1) });
    const body = (p) => this.#actor(p).body;
    const [me, mates, foes] = [body(cast.me), cast.mates.map(body), cast.foes.map(body)];
    this.guides.begin(0);
    this.bits.hide();
    for (const g of this.goals) g.thin(0);
    this.scene.fog.near = this.look.near; this.scene.fog.far = this.look.far;
    return takePress({ gl: this.gl, scene: this.scene, rig: this.rig, lens: this.q.rich ? this.lens : null, stadium: this.stadium, sun: this.sun, feet: this.feet, ball: this.ball, me, mates, foes, all: [...this.actors.values()].map((a) => a.body) }, shot, { down });
  }

  dispose() {
    this.gpu.stop();
    cutTies(this.gl, this.scene);
    for (const a of this.actors.values()) a.body.dispose();
    this.actors.clear();
    this.ball.dispose(); this.guides.dispose(); this.pitch.dispose(); this.stadium.dispose();
    for (const g of this.goals) g.dispose();
    this.feet.dispose(); this.sun.dispose(); this.bits.dispose(); this.spray.dispose(); this.env.dispose(); this.lens.dispose();
    closeRenderer(this.gl);
  }
}
Object.assign($out, { MatchView });
},

'js/view3d/drill-stage.js': ($out) => {
// 実技特訓の舞台。試合と同じスタジアム・芝・ゴール・ボール・選手・カメラを、居残り練習に要るぶんだけ並べる。
// 座標は試合のもの（x=右、y=攻める向き、z=高さ）。攻める側のゴールラインが y=52.5。
const { Scene, Fog, Color, Vector3 } = $use('vendor/three/three.module.min.js');
const { hash32 } = $use('js/core/rng.js');
const { strideRate } = $use('js/core/gait.js');
const { REST } = $use('js/player/motion.js');
const { DIVISIONS } = $use('js/data/leagues.js');
const { homeOf } = $use('js/data/venues.js');
const { Ball3D } = $use('js/view3d/ball3d.js');
const { CameraRig } = $use('js/view3d/camera3d.js');
const { Footballer } = $use('js/view3d/footballer.js');
const { Goal3D } = $use('js/view3d/goal3d.js');
const { Guides } = $use('js/view3d/guides3d.js');
const { Lens, heroAt } = $use('js/view3d/lens.js');
const { kitTextures } = $use('js/view3d/kits.js');
const { makePitch } = $use('js/view3d/pitch.js');
const { headingOf } = $use('js/view3d/space.js');
const { Stadium3D } = $use('js/view3d/stadium3d.js');
const { FootShadows, SunRig } = $use('js/view3d/stage-kit.js');
const { Pace, QUALITY, closeRenderer, cutTies, keepColors, letGo, lightScene, openRenderer, watchLoss } = $use('js/view3d/render-kit.js');
const { TurfBits } = $use('js/view3d/turf-bits.js');

const TURF = Object.freeze([0.1, 0.35, 0.7, 0.05]); // 練習で荒れた芝（J1・J2・J3・欧州）

class DrillStage {
  /** @param o {host: 描く先の要素, club: getClub() の返り値, div: いまのカテゴリ, quality: 設定の画質, side: ゴールを置く側（1=攻める側、-1=守る側）} */
  constructor({ host, club, div, quality, side = 1 }) {
    this.host = host;
    this.q = QUALITY[quality === 'light' ? 'light' : 'high'];
    this.pace = new Pace(quality !== 'light' && quality !== 'high');
    this.canvas = document.createElement('canvas');
    host.prepend(this.canvas);
    this.gl = openRenderer({ canvas: this.canvas });
    this.lens = this.q.rich ? new Lens(this.gl) : null;
    this.film = null; // 構図に合わせたレンズの設定（特訓ごとに決める）
    this.rush = 0;
    this.gpu = watchLoss(this.canvas, { gone: () => letGo(this.gl, [this.scene], [this.env, this.lens]), back: () => this.env.renew() });

    this.scene = new Scene();
    const seed = hash32(`training${club.id}`);
    this.stadium = new Stadium3D({ div, cap: club.cap, track: homeOf(club).track, c1: club.c1, c2: club.c2, away: null, seed, big: false, league: DIVISIONS[div].short, name: club.short, isHome: true, training: true });
    const { look } = this.stadium;
    this.gl.toneMappingExposure = look.exposure;
    this.env = lightScene(this.gl, this.scene, look, { club: club.c1, size: this.q.env });
    this.scene.fog = new Fog(new Color(look.fog), look.near, look.far);
    this.pitch = makePitch(look, { worn: TURF[div], wet: look.rain, seed, anisotropy: Math.min(8, this.gl.capabilities.getMaxAnisotropy()), cross: div === 0, rich: this.q.rich });
    this.goal = new Goal3D(side);
    this.hand = new Vector3();
    this.scene.add(this.stadium.group, this.pitch.mesh, this.goal.group);
    this.sun = new SunRig(this.scene, look, this.q.shadow);
    this.sun.reach(13);
    this.feet = new FootShadows(this.scene, 12, look.lamps);
    this.bits = new TurfBits(this.scene, look, 180);
    this.ball = new Ball3D(this.scene);
    this.guides = new Guides(this.scene);
    this.rig = new CameraRig({ camera: 'fix', follow: 'me', zoom: 100 });
    this.people = [];
    this.extra = []; // 特訓ごとの置き物の、形と材質
    keepColors(this.scene);
    this.resize();
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(host);
  }

  /** 端末が3Dの描画を止めているか */
  get lost() { return this.gpu.lost; }

  own(x) { this.extra.push(x); return x; }

  /**
   * 選手を1人立たせる。@param o {clubId, kit, number, name, look, foot, height, figure, keeper}
   * @returns {body, x, y, face, z, state} の入れ物。x・y・face・state を書き換えて動かす（state は Footballer.pose の引数）。holds=手でボールを持っているか
   */
  person(o) {
    const textures = kitTextures({ clubId: o.clubId, kit: o.kit, number: o.number, back: o.back, scale: o.figure ? (this.q.rich ? 4 : 2) : 1 });
    const body = new Footballer({ look: o.look, textures, foot: o.foot, keeper: Boolean(o.keeper), seed: hash32(`${o.name}${o.number}`) % 997, height: o.height, figure: o.figure });
    this.scene.add(body.group);
    const p = { body, x: 0, y: 0, z: 0, face: Math.PI / 2, visible: true, stride: 0, state: { speed: 0 }, holds: false, mine: Boolean(o.figure) };
    this.people.push(p);
    return p;
  }

  resize() {
    const w = this.w = Math.max(1, this.host.clientWidth);
    const h = this.h = Math.max(1, this.host.clientHeight);
    this.gl.setPixelRatio(Math.max(0.75, Math.min(globalThis.devicePixelRatio || 1, this.q.ratio) * this.pace.ratio));
    this.gl.setSize(w, h, false);
    this.rig.resize(w, h);
  }

  /** @param b ボール {x,y,z,vx,vy,vz,spin}  @param focus 影の中心 {x,y}  @param dt 進んだ秒数（止まっている間は0）  @param coming こちらへ飛んでくるシュートか（大きめに、軌跡を濃く描く） */
  render(b, focus, dt, coming = false) {
    if (this.pace.tick(dt)) this.resize();
    this.feet.begin();
    this.footfalls = 0; // このコマで、助走の足が着いたか。画面が読んで音を鳴らす
    for (const p of this.people) {
      const g = p.body.group;
      g.visible = p.visible;
      if (!p.visible) continue;
      p.stride += strideRate(p.state.speed ?? 0) * dt;
      g.position.set(p.x, p.z, -p.y);
      g.rotation.y = headingOf(p.face);
      p.body.pose({ ...REST, stride: p.stride, ...p.state }, dt);
      this.feet.put(p.x, p.y, p.z, p.mine ? p.body : null);
      if (dt > 0 && p.state.tread !== undefined && this.bits.foot(p, p.x, p.y, p.face, { stride: p.stride, ...p.state, z: p.z }, false)) this.footfalls = 1;
    }
    this.feet.end();
    // 手で持っているボールは、いま決まった姿勢の手の中へ置く
    const held = this.people.find((p) => p.holds && p.visible);
    if (held) { held.body.grab(this.hand, 'hands'); b = { ...b, x: this.hand.x, y: -this.hand.z, z: Math.max(0, this.hand.y - 0.11), vx: 0, vy: 0, vz: 0 }; }
    const { cam } = this.rig;
    this.ball.update(b, dt, cam, this.rig.px, coming ? 12 : 7, coming);
    if (dt > 0) this.bits.ball(b);
    this.bits.update(dt);
    this.goal.update(dt);
    this.stadium.update(dt, 0, 0, cam);
    this.sun.follow(focus.x, -focus.y);
    if (!this.lost) this.#expose(cam);
  }

  /** 写す。軽い画質や、端末が追いつかないときは、仕上げを省いてそのまま描く */
  #expose(cam) {
    if (!this.lens || this.pace.heavy) { this.gl.render(this.scene, cam); return; }
    const hero = this.people[0];
    this.lens.render(this.scene, cam, { glow: 0.24 + 0.34 * this.stadium.look.lamps, edge: 0.32, punch: 0.36, rush: this.rush, hero: heroAt(hero && this.rig.project(hero.x, hero.y, 0.9), this.w, this.h), ...this.film });
  }

  dispose() {
    this.ro.disconnect();
    this.gpu.stop();
    cutTies(this.gl, this.scene);
    for (const p of this.people) p.body.dispose();
    for (const x of this.extra) x.dispose();
    this.ball.dispose(); this.guides.dispose(); this.pitch.dispose(); this.stadium.dispose(); this.goal.dispose(); this.feet.dispose(); this.sun.dispose(); this.bits.dispose(); this.env.dispose(); this.lens?.dispose();
    closeRenderer(this.gl);
    this.canvas.remove();
  }
}
Object.assign($out, { DrillStage });
},

'js/view3d/wall-dummy.js': ($out) => {
// フリーキック練習用のダミー。クラブの練習場で使われている、人の形に抜いた平らな樹脂の板。
// 蛍光イエローのつや消し板に、風抜けのすき間と黒い線が入り、裏の金属の枠から伸びた2本の脚を芝に刺して立てる。
// 高さは 1.84m、肩から肩まで 0.52m。ボールが当たる範囲（drill/rules.js の WALL）と合わせてある。正面は +Z、足元が原点。
const THREE = $use('vendor/three/three.module.min.js');

const { CanvasTexture, CylinderGeometry, ExtrudeGeometry, Group, Matrix4, Mesh, MeshStandardMaterial, Path, SRGBColorSpace, Shape, SplineCurve, Vector2, BufferGeometry, Float32BufferAttribute } = THREE;

const HIGH = 1.842;
const FLUO = '#dcf200'; // 蛍光イエロー
const INK = '#0c0e12';
const THICK = 0.03;

/** 右半分の輪郭 [横, 高さ]。下から頭のてっぺんへ */
const LEG = [[0.026, 0.2], [0.05, 0.172], [0.13, 0.172], [0.158, 0.2]];
const SIDE = [[0.158, 0.2], [0.16, 0.36], [0.172, 0.52], [0.176, 0.7], [0.187, 0.84], [0.212, 0.92], [0.236, 1.02], [0.252, 1.16], [0.259, 1.29], [0.258, 1.39], [0.24, 1.455], [0.19, 1.497], [0.11, 1.522], [0.066, 1.548], [0.058, 1.585], [0.076, 1.622], [0.094, 1.68], [0.096, 1.74], [0.08, 1.795], [0.045, 1.83], [0, HIGH]];

const curve = (pts, n) => new SplineCurve(pts.map(([x, y]) => new Vector2(x, y))).getPoints(n);

/** 角の丸い、ななめにもできる細長い穴 */
function slot(x, y0, y1, w, lean = 0) {
  const p = new Path();
  const r = w / 2;
  const n = 5;
  const at = (cx, cy, a) => [cx + Math.cos(a) * r, cy + Math.sin(a) * r];
  const pts = [];
  for (let i = 0; i <= n; i++) pts.push(at(x + lean, y1 - r, (i / n) * Math.PI));
  for (let i = 0; i <= n; i++) pts.push(at(x, y0 + r, Math.PI + (i / n) * Math.PI));
  pts.forEach(([px, py], i) => (i ? p.lineTo(px, py) : p.moveTo(px, py)));
  p.closePath();
  return p;
}

function board() {
  const right = [...LEG.map(([x, y]) => new Vector2(x, y)), ...curve(SIDE, 46).slice(1)];
  const s = new Shape();
  // 股のすき間の上端から、右脚の内側→外側→頭→左側へ1周する
  s.moveTo(0.014, 0.78);
  s.lineTo(0.02, 0.5);
  for (const p of right) s.lineTo(p.x, p.y);
  for (const p of right.slice(0, -1).reverse()) s.lineTo(-p.x, p.y);
  s.lineTo(-0.02, 0.5);
  s.lineTo(-0.014, 0.78);
  s.quadraticCurveTo(0, 0.81, 0.014, 0.78);
  // 風抜けの穴：腕と胴のあいだ、胸と腹、もも、すね
  for (const m of [-1, 1]) {
    s.holes.push(slot(m * 0.186, 0.99, 1.3, 0.034, m * 0.012), slot(m * 0.07, 1.0, 1.19, 0.036, m * 0.012), slot(m * 0.098, 0.56, 0.79, 0.04, m * 0.008), slot(m * 0.094, 0.27, 0.45, 0.036, m * 0.003));
  }
  s.holes.push(slot(0, 1.0, 1.19, 0.036));
  const g = new ExtrudeGeometry(s, { depth: THICK - 0.012, bevelEnabled: true, bevelThickness: 0.006, bevelSize: 0.005, bevelSegments: 1, curveSegments: 6 });
  g.translate(0, 0, -(THICK - 0.012) / 2);
  // 絵は正面から投影して貼る
  const { position, uv } = g.attributes;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, position.getX(i) / 0.6 + 0.5, position.getY(i) / 1.9);
  return g;
}

/** 板の絵：蛍光色の地に、黒い線とロゴ、すり傷。bump は成形の段差 */
function art() {
  const [w, h] = [384, 1216];
  const make = () => { const c = document.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d')]; };
  const X = (x) => (x / 0.6 + 0.5) * w;
  const Y = (y) => h - (y / 1.9) * h;
  const [face, g] = make();
  const [relief, b] = make();
  g.fillStyle = FLUO; g.fillRect(0, 0, w, h);
  b.fillStyle = '#808080'; b.fillRect(0, 0, w, h);
  const shade = g.createLinearGradient(0, 0, 0, h);
  shade.addColorStop(0, 'rgba(255,255,255,.1)'); shade.addColorStop(0.5, 'rgba(255,255,255,0)'); shade.addColorStop(1, 'rgba(40,60,0,.2)');
  g.fillStyle = shade; g.fillRect(0, 0, w, h);
  const line = (pts, wide, ctx = g, color = INK) => { ctx.strokeStyle = color; ctx.lineWidth = (wide / 0.6) * w; ctx.lineJoin = 'round'; ctx.lineCap = 'butt'; ctx.beginPath(); pts.forEach(([x, y], i) => (i ? ctx.lineTo(X(x), Y(y)) : ctx.moveTo(X(x), Y(y)))); ctx.stroke(); };
  // 胸のロゴ帯：斜めの3本線と、その下の細い線
  for (const [y, wide] of [[1.385, 0.034], [1.338, 0.018]]) line([[-0.27, y - 0.02], [0, y + 0.012], [0.27, y - 0.02]], wide);
  g.save();
  g.translate(X(0), Y(1.265)); g.fillStyle = INK;
  for (const [x, k] of [[-22, 1], [-4, 1], [14, 1]]) { g.beginPath(); g.moveTo(x, 13 * k); g.lineTo(x + 9, -13 * k); g.lineTo(x + 19, -13 * k); g.lineTo(x + 10, 13 * k); g.fill(); }
  g.restore();
  // 腰・ひざ・すその線と、頭の輪
  line([[-0.25, 0.9], [0.25, 0.9]], 0.02); line([[-0.2, 0.868], [0.2, 0.868]], 0.007);
  for (const m of [-1, 1]) { line([[m * 0.03, 0.505], [m * 0.17, 0.505]], 0.012); line([[m * 0.03, 0.215], [m * 0.17, 0.215]], 0.03); }
  line([[-0.12, 1.7], [0.12, 1.7]], 0.014);
  // 成形のリブ（縁の内側の段）
  for (const m of [-1, 1]) for (const [x, y0, y1] of [[0.215, 1.0, 1.36], [0.125, 0.98, 1.24], [0.135, 0.3, 0.8]]) line([[m * x, y0], [m * x, y1]], 0.012, b, '#c8c8c8');
  // 使いこんだすり傷とボールの跡
  let s = 7;
  const r = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  for (let i = 0; i < 70; i++) { g.strokeStyle = `rgba(${r() < 0.5 ? '70,84,10' : '255,255,220'},${0.05 + r() * 0.12})`; g.lineWidth = 0.6 + r() * 1.6; const x = r() * w; const y = r() * h; const a = r() * 6.3; const l = 5 + r() * 34; g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke(); }
  for (let i = 0; i < 5; i++) { const x = w * (0.25 + r() * 0.5); const y = h * (0.2 + r() * 0.6); const k = g.createRadialGradient(x, y, 8, x, y, 36); k.addColorStop(0, 'rgba(60,70,20,.0)'); k.addColorStop(0.75, 'rgba(60,70,20,.13)'); k.addColorStop(1, 'rgba(60,70,20,0)'); g.fillStyle = k; g.fillRect(x - 40, y - 40, 80, 80); }
  const map = new CanvasTexture(face);
  map.colorSpace = SRGBColorSpace; map.anisotropy = 8;
  return [map, new CanvasTexture(relief)];
}

/** 形をいくつか合わせて1つにする（描く回数を減らす） */
function join(list) {
  const pos = []; const nor = []; const idx = [];
  for (const [g, m] of list) {
    g.applyMatrix4(m);
    const base = pos.length / 3;
    pos.push(...g.attributes.position.array); nor.push(...g.attributes.normal.array);
    for (const i of g.index.array) idx.push(base + i);
    g.dispose();
  }
  const out = new BufferGeometry();
  out.setAttribute('position', new Float32BufferAttribute(pos, 3)); out.setAttribute('normal', new Float32BufferAttribute(nor, 3)); out.setIndex(idx);
  return out;
}

/** 裏の金属の枠。2本の脚が芝に刺さり、横棒とふんばりの棒で支える */
function frame() {
  const back = -0.034;
  const tube = (r, a, b) => {
    const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const len = Math.hypot(...d);
    const m = new Matrix4();
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(...d).divideScalar(len));
    m.compose(new THREE.Vector3((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2), q, new THREE.Vector3(1, 1, 1));
    return [new CylinderGeometry(r, r, len, 10), m];
  };
  const parts = [tube(0.011, [-0.125, 1.22, back], [0.125, 1.22, back]), tube(0.011, [-0.11, 0.66, back], [0.11, 0.66, back])];
  for (const s of [-1, 1]) {
    parts.push(tube(0.013, [s * 0.11, -0.06, back], [s * 0.11, 1.26, back])); // 芝に刺す脚
    parts.push(tube(0.024, [s * 0.11, 0.008, back], [s * 0.11, 0.02, back])); // 刺さりすぎを止める座金
    parts.push(tube(0.01, [s * 0.11, 0.4, back], [s * 0.13, 0, back - 0.3])); // 後ろへのふんばり
  }
  return join(parts);
}

/** 形はどのダミーも同じなので、1組だけ作って使い回す */
class WallDummies {
  constructor() {
    const [map, bump] = art();
    this.textures = [map, bump];
    this.parts = [
      [board(), new MeshStandardMaterial({ map, bumpMap: bump, bumpScale: 1.1, roughness: 0.62, metalness: 0, emissive: '#ffffff', emissiveMap: map, emissiveIntensity: 0.22, envMapIntensity: 0.6 })],
      [frame(), new MeshStandardMaterial({ color: '#c3c9cf', roughness: 0.34, metalness: 0.85 })],
    ];
  }

  make() {
    const g = new Group();
    for (const [geometry, material] of this.parts) { const m = new Mesh(geometry, material); m.castShadow = true; m.receiveShadow = true; g.add(m); }
    return g;
  }

  dispose() { for (const [g, m] of this.parts) { g.dispose(); m.dispose(); } for (const t of this.textures) t.dispose(); }
}
Object.assign($out, { WallDummies });
},

'js/view3d/drill-curve.js': ($out) => {
// カーブ／FK特訓の3D表示と、フリックの受け付け。ルールは drill/rules.js の CurveDrill が持つ。
// 構図と狙いの計算は、試合で構えたときと同じ CameraRig の kick（神足のカメラ）を使う。
const { Mesh, Group, TorusGeometry, CircleGeometry, RingGeometry, MeshBasicMaterial, LineSegments, LineBasicMaterial, BufferGeometry, Float32BufferAttribute, DoubleSide } = $use('vendor/three/three.module.min.js');
const { clamp } = $use('js/core/util.js');
const { P } = $use('js/match/constants.js');
const { Kick, fromKick } = $use('js/match/kamiashi.js');
const { RUNUPS, markOf } = $use('js/core/strike.js');
const { DrillStage } = $use('js/view3d/drill-stage.js');
const { kickMark, kickerAt } = $use('js/view3d/kicker.js');
const { WallDummies } = $use('js/view3d/wall-dummy.js');
const { keepColors } = $use('js/view3d/render-kit.js');

const WALL_MAX = 5;
const MARK = '#ffe600';
const WAY = 'free'; // 助走の型（core/strike.js の RUNUPS）

class CurveView {
  /** @param o {host, drill, club, div, quality, me, keeper}  me・keeper は DrillStage.person の引数 */
  constructor({ host, drill, club, div, quality, me, keeper }) {
    this.drill = drill;
    const stage = this.stage = new DrillStage({ host, club, div, quality });
    this.rig = stage.rig;
    this.side = me.foot === 'L' ? -1 : 1;
    this.me = stage.person(me);
    this.me.foot = me.foot === 'L' ? 'L' : 'R';
    this.gk = stage.person({ ...keeper, keeper: true });
    this.gk.face = -Math.PI / 2;
    const dummies = stage.own(new WallDummies());
    this.wall = Array.from({ length: WALL_MAX }, () => { const g = dummies.make(); stage.scene.add(g); return { g, hit: 0 }; });
    this.#ring();
    this.clock = 0;
    this.flash = 0;
    this.punch = 0; // 的に当てたとき、的へ寄る度合い
    this.points = null;
    this.aim = null; // 指を動かしている間の、ゴールライン上の狙い
    this.HF = 700;
    this.calm = Boolean(globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
    this.#place();
  }

  /** 的：ゴールに吊った輪 */
  #ring() {
    const own = (x) => this.stage.own(x);
    const t = this.target = new Group();
    this.hoop = new Mesh(own(new TorusGeometry(1, 0.07, 12, 44)), own(new MeshBasicMaterial({ color: MARK, fog: false })));
    this.core = new Mesh(own(new CircleGeometry(0.45, 32)), own(new MeshBasicMaterial({ color: '#e0201b', transparent: true, opacity: 0.88, side: DoubleSide, fog: false })));
    this.pulse = new Mesh(own(new RingGeometry(0.98, 1.06, 44)), own(new MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0, side: DoubleSide, fog: false })));
    const ropes = own(new BufferGeometry());
    ropes.setAttribute('position', new Float32BufferAttribute([-0.6, 0.8, 0, -0.6, 3.2, 0, 0.6, 0.8, 0, 0.6, 3.2, 0], 3));
    t.add(this.hoop, this.core, this.pulse, new LineSegments(ropes, own(new LineBasicMaterial({ color: '#ffffff', fog: false }))));
    this.stage.scene.add(t);
    keepColors(t);
  }

  #place() {
    const { drill } = this;
    this.wall.forEach((w, i) => {
      const m = drill.wall[i];
      w.g.visible = Boolean(m);
      w.hit = 0;
      if (m) { w.g.position.set(m.x, 0, -(m.z + P.HL)); w.g.rotation.set(0, Math.atan2(drill.task.spot.x - m.x, -(drill.task.spot.z - m.z)), 0); }
    });
    this.gk.visible = Boolean(drill.gk);
    if (drill.task) { // 助走を始める所。軸足側の斜め後ろに立つので、ボールとゴールが体に隠れない
      const [x, y] = [drill.task.spot.x, drill.task.spot.z + P.HL];
      const dir = Math.atan2(P.HL - y, -x);
      this.run = { x, y, dir, side: this.side, way: WAY, mark: kickMark(x, y, dir, this.side, WAY) };
    }
    this.flash = 0;
    this.aim = null;
    this.stage.ball.cut();
  }

  // ---- 指 ------------------------------------------------------------------

  /** 指が触れた。受け付けたら true */
  down(x, y, t) {
    if (this.drill.phase !== 'aim') return false;
    const b = this.#ball();
    const q = this.rig.project(b.x, b.y, b.z);
    this.HF = Kick.flickHeight(this.stage.h, this.safeTop ?? 0, globalThis.innerHeight);
    if (q && !Kick.acceptsTouch(y, q.y, this.HF)) return false;
    this.points = [{ x, y, t }];
    return true;
  }

  move(x, y, t) {
    if (!this.points) return null;
    this.points.push({ x, y, t });
    const a = this.points[0];
    if (y - a.y < -14) this.aim = this.rig.aimAt(this.#ball(), 1, x - a.x, y - a.y);
    return Kick.shouldAutoKick(this.points, this.HF) ? this.up() : null;
  }

  /** 指を離した（または長いフリックで先に蹴った）。蹴れたら 'kick'、蹴れなければ理由 'down' | 'short' */
  up() {
    const pts = this.points;
    this.points = null;
    this.aim = null;
    if (!pts || this.drill.phase !== 'aim') return null;
    const f = Kick.readFlick(pts, this.HF);
    if (!f.ok) return f.reason === 'down' ? 'down' : 'short';
    const x = this.rig.aimAt(this.#ball(), 1, f.dx, f.dy);
    this.run.dir = Math.atan2(P.HL - this.run.y, x - this.run.x); // ねらった所へ体を向けて踏み込む
    this.drill.shoot(f, x, RUNUPS[WAY].dur);
    return 'kick';
  }

  cancel() { this.points = null; this.aim = null; }

  // ---- 1コマ ---------------------------------------------------------------

  /** 起きたことを見た目に反映する */
  react(e) {
    if (e.type === 'next') this.#place();
    if (e.type === 'wall') { const i = this.drill.wall.findIndex((m) => m.x === e.x && m.z === e.z); if (this.wall[i]) this.wall[i].hit = 1; }
    if (e.type === 'result' && e.kind === 'goal') { this.stage.goal.shake(e.x, e.y, 1); if (e.ring) { this.flash = 1; const t = this.drill.targetNow(); this.stage.bits.shatter(t.x, P.HL - 0.1, t.y, t.r); } }
  }

  #ball() { const k = this.drill.ball; return { ...fromKick(k, 1, {}), spin: k.spin }; }

  update(dt) {
    const d = this.drill;
    const { stage, rig } = this;
    const b = this.#ball();
    this.clock += dt;
    if (d.phase !== 'done') rig.update('kick', { b, dir: 1, aiming: d.phase === 'aim' || d.phase === 'run', t: this.clock, mark: markOf(WAY), run: d.phase === 'run' ? 1 + d.t / RUNUPS[WAY].dur : 0 }, dt);

    // 的に当てたら、ゴールへぐっと寄る
    const won = d.phase === 'settle' && Boolean(d.result?.ring) && !this.calm;
    this.punch += ((won ? 1 : 0) - this.punch) * Math.min(1, dt * (won ? 7 : 12));
    if (won && this.punch > 0.01) {
      const { cur } = rig;
      const t = d.targetNow();
      const far = P.HL + cur.z;
      const k = this.punch;
      rig.pose({ fov: cur.fov * (1 - 0.3 * k), yaw: cur.yaw + (Math.atan2(t.x - cur.x, far) - cur.yaw) * 0.6 * k, pitch: cur.pitch + (Math.atan2(cur.y - t.y, far) - cur.pitch) * 0.6 * k });
    }

    // はじくまでは、軸足側の斜め後ろで息を整える。はじいたら踏み込み、足がボールに当たった時に球が飛ぶ（d.t は、当たった時を 0 とした秒数）
    const me = this.me;
    const waiting = d.phase === 'aim' || d.phase === 'done';
    const at = waiting ? this.run.mark : kickerAt(d.t, this.run);
    me.x = at.x; me.y = at.y; me.face = at.face;
    me.state = waiting ? { speed: 0, tread: 0, act: { kind: 'poise', t: 1, side: 1, goal: -this.side * 0.3 } }
      : { speed: at.speed, stride: at.stride, tread: at.tread, strike: at.strike, kick: { foot: me.foot, type: 'curve', pow: 0.9 }, joy: d.phase === 'settle' && Boolean(d.result?.ring), sad: false };
    me.visible = d.phase !== 'done';

    for (const w of this.wall) {
      w.g.position.y = d.phase === 'fly' ? d.lift ?? 0 : 0;
      if (w.hit > 0) { w.hit = Math.max(0, w.hit - dt * 1.6); w.g.rotation.x = -Math.sin(w.hit * 14) * 0.16 * w.hit; }
    }

    if (d.task) {
      const t = d.targetNow();
      this.target.position.set(t.x, t.y, -P.HL + 0.02);
      this.target.scale.setScalar(t.r);
      this.hoop.scale.setScalar(d.phase === 'aim' ? 1 + Math.sin(this.clock * 4) * 0.015 : 1);
      // 当たった的は砕けて消える（かけらは turf-bits.js の shatter）
      const whole = !(d.phase === 'settle' && d.result?.ring);
      this.hoop.visible = whole; this.core.visible = whole;
      this.pulse.visible = this.flash > 0.3;
      this.flash = Math.max(0, this.flash - dt * 1.4);
      this.pulse.scale.setScalar(1 + (1 - this.flash) * 1.8);
      this.pulse.material.opacity = clamp((this.flash - 0.3) / 0.4, 0, 1);
    }
    if (d.gk) {
      const g = d.gk;
      this.gk.x = g.x; // 置き場所も跳び方も、判定に使った値をそのまま使う。ここで足し引きすると、届いていない球が止まって見える
      this.gk.y = P.HL - 0.45;
      this.gk.state = g.k > 0 ? { speed: 0, dive: g } : { speed: Math.abs(g.v), ready: 1 };
    }
    // ゴールまではピントを合わせ、その先の客席をぼかす。蹴った瞬間は、景色がゴールへ向かって流れる
    const from = Math.max(12, rig.goalDepth + 2.4);
    stage.film = { from, to: from + 12, blur: 1, radius: 8, edge: 0.4 };
    stage.rush = this.calm || d.phase !== 'fly' ? 0 : clamp(1 - d.t / 0.3, 0, 1) * 0.6;
    stage.guides.begin(dt);
    if (this.aim !== null) stage.guides.reticle(this.aim, 1.1, rig.cam, rig.px);
    stage.render(b, { x: clamp(b.x, -6, 6), y: clamp(b.y + 3, P.HL - 24, P.HL + 1) }, dt);
  }

  /** ボールと的の、画面上の位置（お手本の線を引くため） */
  ballOnScreen() { const b = this.#ball(); return this.rig.project(b.x, b.y, b.z); }
  targetOnScreen() { const t = this.drill.targetNow(); return this.rig.project(t.x, P.HL, t.y); }

  dispose() { this.stage.dispose(); }
}
Object.assign($out, { CurveView });
},

'js/view3d/drill-field.js': ($out) => {
// 試合と同じ操作で行う特訓の3D表示。試合の表示（view.js）に、課題の目印だけを足す。
//   gate  くぐる門：2本のポールと、あいだの光（次にくぐる門だけが光る）
//   line  運びこむ線（赤は、越えさせてはいけない線）
//   beam  光の柱：パスを出す相手
//   panel ゴールの光る側
//   spot  立つ場所
// どの目印を出すかは drill/tasks/ の marks が決める。ここは、受け取った並びをそのまま描く。
const { AdditiveBlending, BoxGeometry, CanvasTexture, Color, CylinderGeometry, DoubleSide, Group, Mesh, MeshBasicMaterial, MeshStandardMaterial, NormalBlending, PlaneGeometry, RingGeometry, SRGBColorSpace } = $use('vendor/three/three.module.min.js');
const { P } = $use('js/match/constants.js');
const { easeK } = $use('js/view3d/space.js');
const { memory } = $use('js/view3d/actor.js');
const { keepColors } = $use('js/view3d/render-kit.js');
const { MatchView } = $use('js/view3d/view.js');

const GLOW = '#6fd3ff'; // 目印の光。自分の印（黄色）や、パスの相手の輪（白）と見分ける色
const BAD = '#ff5a4a';
const POLE = '#ff6a13';
const UP = 0.028;
const HIGH = Object.freeze({ gate: 1.5, line: 0.75, beam: 7 }); // 光が立ちのぼる高さ（m）

/** 端へ向かって消えていく光の絵。dir: 'up' 下から上へ、'side' 左から右へ濃くなる */
function fadeArt(dir) {
  const c = document.createElement('canvas');
  const [w, h] = dir === 'up' ? [4, 128] : [128, 4];
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  const f = dir === 'up' ? g.createLinearGradient(0, h, 0, 0) : g.createLinearGradient(0, 0, w, 0);
  for (const [at, a] of dir === 'up' ? [[0, 1], [0.25, 0.55], [0.6, 0.16], [1, 0]] : [[0, 0], [0.35, 0.2], [1, 1]]) f.addColorStop(at, `rgba(255,255,255,${a})`);
  g.fillStyle = f;
  g.fillRect(0, 0, w, h);
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  return t;
}

/** 門・線・柱・ゴールの光・立つ場所。足りなくなったら作り足し、使わないものは隠しておく */
class Marks {
  constructor(scene) {
    this.g = new Group();
    this.g.renderOrder = 4;
    scene.add(this.g);
    this.t = 0;
    this.up = fadeArt('up');
    this.side = fadeArt('side');
    this.pool = { gate: [], line: [], beam: [], panel: [], spot: [] };
    this.make = { gate: () => this.#gate(), line: () => this.#line(), beam: () => this.#beam(), panel: () => this.#panel(), spot: () => this.#spot() };
  }

  #light(geo, extra = {}) {
    const m = new Mesh(geo, new MeshBasicMaterial({ color: GLOW, transparent: true, depthWrite: false, side: DoubleSide, fog: false, blending: AdditiveBlending, ...extra }));
    m.renderOrder = 4;
    m.frustumCulled = false;
    return m;
  }

  /** 地面に引く帯。長さ1を、使うときに伸ばす */
  #strip(depth) { const m = this.#light(new PlaneGeometry(1, depth).rotateX(-Math.PI / 2), { blending: NormalBlending }); m.position.y = UP; return m; }
  /** 帯から立ちのぼる光 */
  #curtain(high) { const m = this.#light(new PlaneGeometry(1, high), { map: this.up }); m.position.y = high / 2; return m; }

  #gate() {
    const g = new Group();
    const pole = new MeshStandardMaterial({ color: POLE, roughness: 0.55 });
    const white = new MeshStandardMaterial({ color: '#f4f4f0', roughness: 0.55 });
    const base = new MeshStandardMaterial({ color: '#23262b', roughness: 0.9 });
    const poles = [-1, 1].map((k) => {
      const q = new Group();
      const part = (geo, mat, y) => { const m = new Mesh(geo, mat); m.position.y = y; m.castShadow = true; q.add(m); };
      part(new CylinderGeometry(0.16, 0.19, 0.06, 20), base, 0.03);
      for (let i = 0; i < 5; i++) part(new CylinderGeometry(0.034, 0.034, 0.32, 12), i % 2 ? white : pole, 0.2 + i * 0.32);
      q.userData.k = k;
      g.add(q);
      return q;
    });
    const strip = this.#strip(0.26);
    const curtain = this.#curtain(HIGH.gate);
    g.add(strip, curtain);
    return { g, poles, strip, curtain, glow: 0, set: (o, dt) => {
      g.position.set(o.x, 0, -o.y);
      g.rotation.y = o.a;
      for (const q of poles) q.position.x = (q.userData.k * o.w) / 2;
      const now = o.state === 'now';
      const it = this.#lit(curtain, strip, o.w, now, dt);
      strip.material.opacity = now ? 0.75 : o.state === 'done' ? 0.12 : 0.3;
      curtain.material.opacity = it * (0.8 + 0.16 * Math.sin(this.t * 5));
    } };
  }

  /** 光の幅と濃さをそろえる。次の門へ移るときは、なめらかに切り替える */
  #lit(curtain, strip, w, on, dt) {
    curtain.scale.x = w; strip.scale.x = w;
    curtain.userData.k = (curtain.userData.k ?? 0) + ((on ? 1 : 0) - (curtain.userData.k ?? 0)) * easeK(9, dt);
    curtain.visible = curtain.userData.k > 0.01;
    return curtain.userData.k;
  }

  #line() {
    const g = new Group();
    const strip = this.#strip(0.3);
    const curtain = this.#curtain(HIGH.line);
    g.add(strip, curtain);
    const [calm, bad] = [new Color(GLOW), new Color(BAD)];
    return { g, set: (o, dt) => {
      g.position.set(o.x, 0, -o.y);
      const c = o.state === 'bad' ? bad : calm;
      strip.material.color.copy(c); curtain.material.color.copy(c);
      const it = this.#lit(curtain, strip, o.w, o.state !== 'done', dt);
      strip.material.opacity = o.state === 'done' ? 0.25 : 0.8;
      curtain.material.opacity = it * (0.5 + 0.1 * Math.sin(this.t * 4));
    } };
  }

  #beam() {
    const g = new Group();
    const shaft = this.#light(new CylinderGeometry(0.72, 0.72, HIGH.beam, 28, 1, true), { map: this.up });
    shaft.position.y = HIGH.beam / 2;
    const disc = this.#light(new RingGeometry(0.6, 1.02, 40).rotateX(-Math.PI / 2), { blending: NormalBlending });
    const wave = this.#light(new RingGeometry(0.92, 1, 40).rotateX(-Math.PI / 2), { blending: NormalBlending });
    disc.position.y = UP; wave.position.y = UP;
    g.add(shaft, disc, wave);
    return { g, set: (o) => {
      g.position.set(o.x, 0, -o.y);
      const k = (this.t * 0.9) % 1;
      shaft.material.opacity = 0.62 + 0.12 * Math.sin(this.t * 5);
      disc.material.opacity = 0.8;
      wave.scale.set(1 + k * 1.3, 1, 1 + k * 1.3);
      wave.material.opacity = 0.7 * (1 - k);
    } };
  }

  #panel() {
    const g = new Group();
    const half = P.GOAL_HW;
    const face = this.#light(new PlaneGeometry(half, P.GOAL_H), { map: this.side, blending: NormalBlending });
    face.renderOrder = 6; // シュートのねらいで光るゴールの枠（黄色）より手前に重ねる
    face.position.set(half / 2, P.GOAL_H / 2, 0);
    const edge = new MeshBasicMaterial({ color: GLOW, transparent: true, depthWrite: false, fog: false });
    const bar = (w, h, x, y) => { const m = new Mesh(new BoxGeometry(w, h, 0.05), edge); m.position.set(x, y, 0); m.renderOrder = 7; g.add(m); };
    bar(0.17, P.GOAL_H, half, P.GOAL_H / 2);
    bar(half * 0.62, 0.17, half * 0.69, P.GOAL_H);
    g.add(face);
    return { g, set: (o) => {
      g.position.set(0, 0, -P.HL + 0.16);
      g.scale.x = o.side;
      face.material.opacity = 0.84 + 0.14 * Math.sin(this.t * 5);
    } };
  }

  #spot() {
    const g = new Group();
    const disc = this.#light(new RingGeometry(0, 0.94, 44).rotateX(-Math.PI / 2), { blending: NormalBlending });
    const ring = this.#light(new RingGeometry(0.94, 1.06, 44).rotateX(-Math.PI / 2), { blending: NormalBlending });
    disc.position.y = UP; ring.position.y = UP + 0.004;
    g.add(disc, ring);
    return { g, set: (o) => {
      g.position.set(o.x, 0, -o.y);
      g.scale.set(o.r, 1, o.r);
      disc.material.opacity = 0.2 + 0.07 * Math.sin(this.t * 5);
      ring.material.opacity = 0.9;
    } };
  }

  /** @param list 目印の並び（drill/tasks/common.js） */
  show(list, dt) {
    this.t += dt;
    const used = { gate: 0, line: 0, beam: 0, panel: 0, spot: 0 };
    for (const o of list) {
      const pool = this.pool[o.type];
      const i = used[o.type]++;
      if (!pool[i]) { pool[i] = this.make[o.type](); this.g.add(pool[i].g); keepColors(pool[i].g); }
      pool[i].g.visible = true;
      pool[i].set(o, dt);
    }
    for (const [type, pool] of Object.entries(this.pool)) for (let i = used[type]; i < pool.length; i++) pool[i].g.visible = false;
  }

  dispose() {
    this.g.traverse((m) => { m.geometry?.dispose(); m.material?.dispose(); });
    this.up.dispose(); this.side.dispose();
    this.g.removeFromParent();
  }
}

class FieldView extends MatchView {
  constructor(canvas, o) {
    super(canvas, o);
    this.marks = new Marks(this.scene);
  }

  /** @param opt 試合の表示と同じもの＋{marks: 目印の並び} */
  draw(s, dt, ui, opt) {
    if (!this.lost) this.marks.show(opt.marks, dt);
    super.draw(s, dt, ui, opt);
  }

  /** 次の課題の並びへ移った。前の場所からの動きやカメラを引きずらない */
  cut() {
    for (const a of this.actors.values()) a.memory = memory();
    this.ball.cut();
    this.clearRecord();
    this.rig.kind = null;
  }

  dispose() {
    this.marks.dispose();
    super.dispose();
  }
}
Object.assign($out, { FieldView });
},

'js/view3d/drill-save.js': ($out) => {
// シュートストップ／PKセーブ特訓の3D表示。ルールは drill/save.js の SaveDrill が持つ。
// 試合で自分がGKのときと同じ、ゴールの後ろからの構図（CameraRig の keep）で見る。
const { clamp } = $use('js/core/util.js');
const { P } = $use('js/match/constants.js');
const { fromKick } = $use('js/match/kamiashi.js');
const { BODY } = $use('js/match/saving.js');
const { DrillStage } = $use('js/view3d/drill-stage.js');
const { SeeThrough, hiddenBehind } = $use('js/view3d/see-through.js');
const { runnerAt } = $use('js/view3d/kicker.js');
const { headingOf } = $use('js/view3d/space.js');

const GOAL = -P.HL;
const FACE = Math.PI / 2; // GKの向き（ピッチの中央へ）
const RUN = Object.freeze({ shot: 3.4, spot: 4.4 }); // 助走の距離（m）
const FALL = 9.81; // 神足の弾道の重力（m/s²）。点の道のたわみに使う
const HOLD = 0.55; // PKで、走りだす前に間を取る時間（秒）

class SaveView {
  /** @param o {host, drill, club, div, quality, me, kicker, camera}  me・kicker は DrillStage.person の引数  camera は設定の {zoom} */
  constructor({ host, drill, club, div, quality, me, kicker, camera }) {
    this.drill = drill;
    const stage = this.stage = new DrillStage({ host, club, div, quality, side: -1 });
    this.rig = stage.rig;
    this.rig.set({ camera: 'fix', follow: 'me', zoom: camera?.zoom ?? 100 });
    stage.goal.thin(1);
    this.me = stage.person(me);
    this.me.face = FACE;
    this.kicker = stage.person(kicker);
    this.side = kicker.foot === 'L' ? -1 : 1;
    this.foot = kicker.foot === 'L' ? 'L' : 'R';
    this.flash = 0;
    this.veil = new SeeThrough();
    this.reach = null; // テクニカル操作で、指を離したら手が届く所 {x, z}
    this.turn = Math.cos(headingOf(FACE)) >= 0 ? 1 : -1; // 右への動きを、選手から見た左(+)右(−)へ直す
  }

  /** 起きたことを見た目に反映する */
  react(e) {
    if (e.type === 'next') this.stage.ball.cut();
    if (e.type === 'result') {
      if (e.kind === 'goal') this.stage.goal.shake(e.x, e.y, 1);
      if (e.saved) this.rig.shake = Math.max(this.rig.shake, e.kind === 'catch' ? 0.24 : 0.4);
    }
  }

  #ball() { const k = this.drill.ball; return { ...fromKick(k, -1, {}), spin: k.spin }; }

  update(dt) {
    const d = this.drill;
    const { stage, rig, me } = this;
    const b = this.#ball();
    const line = GOAL - d.line; // GKの立つ y（line は負）
    me.x = d.x; me.y = line;
    if (d.phase !== 'done') rig.update('keep', { u: { x: d.x0 ?? 0, y: line }, b: d.phase === 'wait' ? b : { x: b.x * 0.4, y: Math.max(b.y, line + 4) }, state: d.phase === 'wait' ? 'drill' : 'shot', goal: GOAL, dir: 1, pass: d.live && d.cross ? d.cross.x - d.x0 : null }, dt);
    me.state = this.#keeper(d);
    me.holds = d.held;
    this.#runUp(d);
    stage.film = { from: rig.keep.back + 38, to: rig.keep.back + 62, blur: 0.8, radius: 5, edge: 0.3 };
    const g = stage.guides;
    g.begin(dt);
    const s = d.seen();
    if (s && s.z < 3.4 && Math.abs(s.x) < 5) {
      // 輪は「このまま曲がらずに来たら通る所」。簡単操作はすぐに、テクニカル操作は近づいてから薄く見せる
      const show = d.tech ? clamp((d.k - 0.36) / 0.22, 0, 0.75) : clamp(d.k / 0.06, 0, 1);
      g.incoming(b, { x: s.x, y: line, z: Math.max(0.2, s.z) }, d.remain, FALL, show * (d.cmd ? 0.4 : 0.9), rig.cam, rig.px);
      g.saveRing(s.x, line, Math.max(0.2, s.z), d.k, d.cmd ? 0 : d.ripe, show * (d.cmd ? 0.5 : 1), rig.cam);
    }
    if (this.reach && d.live && !d.cmd) g.hand(d.x + clamp(this.reach.x, -3.2, 3.2), line, clamp(BODY.mid + this.reach.z, 0.15, 2.5), rig.cam, rig.px);
    me.body.fade(this.veil.update(d.live, d.live ? hiddenBehind(rig, me, b) : 0, Boolean(d.cmd), dt));
    stage.render(b, { x: clamp(b.x, -6, 6), y: clamp(b.y - 4, GOAL + 2, GOAL + 22) }, dt, d.live);
  }

  /** GKの姿勢 */
  #keeper(d) {
    const p = d.pose;
    const over = d.phase === 'settle' ? d.clock - d.endAt : 0;
    if (d.held) return p?.big ? { speed: 0, down: Math.max(0.12, 1.1 - over), act: { kind: 'hold', t: 0, side: 1 } } : { speed: 0, act: { kind: 'hold', t: 0, side: 1 } };
    if (p && d.phase === 'settle' && over > 0.16) return p.big ? { speed: 0, down: Math.max(0, 1.05 - over) } : { speed: 0, sad: !d.result.saved, joy: false };
    if (p) return { speed: 0, dive: { k: p.k, side: p.side * this.turn, z: p.z, big: p.big, reach: p.big ? 1 : 0.45 } };
    if (d.phase === 'settle') return { speed: 0, sad: d.result.kind === 'goal' };
    return { speed: Math.abs(d.walk ?? 0), ready: 1 };
  }

  /** キッカー：助走して蹴る。PKでは、体の向きが狙いの手がかりになる */
  #runUp(d) {
    const k = this.kicker;
    k.visible = d.phase !== 'done' && Boolean(d.task);
    if (!k.visible) return;
    const from = fromKick({ x: d.task.from.x, y: 0.11, z: d.task.from.z, vx: 0, vy: 0, vz: 0 }, -1, {});
    const look = d.spot ? d.task.look * 3.2 : 0;
    const far = RUN[d.spot ? 'spot' : 'shot'];
    const v = far / (d.runUp - (d.spot ? HOLD : 0));
    const wide = d.spot ? -d.task.look * 0.9 * this.side : 0.7; // 斜めから入る
    const t = d.phase === 'wait' ? Math.max(d.t - d.runUp, -far / v) : d.t; // 足がボールに当たる時を 0 とした秒数
    k.face = Math.atan2(GOAL - from.y, look - from.x);
    const at = runnerAt(t, { x: from.x, y: from.y, dir: k.face, side: this.side, v, far, wide });
    k.x = at.x; k.y = at.y;
    const over = d.phase === 'settle' && !at.strike;
    k.state = { speed: t > -far / v ? at.speed : 0, strike: at.strike, kick: { foot: this.foot, type: Math.abs(d.task.spin) > 0.4 ? 'curve' : 'shot', pow: 0.9 }, foot: this.foot, joy: over && d.result.kind === 'goal', sad: over && d.result.saved };
  }

  /** GKの体の中心の、画面上の位置と、そこでの1mのpx数（指でさした場所を、跳ぶ向きに直すため） */
  bodyOnScreen() { return this.rig.project(this.drill.x, GOAL - this.drill.line, BODY.mid); }

  /** 画面の指の動きを、ピッチの向きに直す（input/goalie.js の map） */
  get map() { return { move: (m) => this.rig.mapMove(m), flick: (dx, dy) => this.rig.mapFlick(this.#ball(), dx, dy), body: () => this.bodyOnScreen() }; }

  dispose() { this.stage.dispose(); }
}
Object.assign($out, { SaveView });
},

'js/view3d/show-lights.js': ($out) => {
Object.assign($out, { lightColor });
// お披露目の照明。クラブカラーの光の筋、選手の輪郭を照らすスポット、足もとの光の輪、報道陣のフラッシュ。
// 見せ場（ceremony-stage.js）だけが使う。座標は3D空間のもの（x=右、y=高さ、-z=奥）。
const { AdditiveBlending, Color, ConeGeometry, DoubleSide, Mesh, PlaneGeometry, ShaderMaterial, SpotLight, Vector3 } = $use('vendor/three/three.module.min.js');
const { clamp } = $use('js/core/util.js');

/** 暗いクラブカラーでも光として見えるように、明るさを持ち上げる */
function lightColor(hex, least = 0.52) {
  const c = new Color(hex);
  const hsl = c.getHSL({});
  return c.setHSL(hsl.h, hsl.s < 0.08 ? hsl.s : Math.max(0.62, hsl.s), Math.max(least, Math.min(0.82, hsl.l)));
}

const BEAM = {
  vertexShader: `varying float vAlong; varying vec3 vN, vV;
    void main() { vAlong = 1.0 - uv.y; vec4 p = modelViewMatrix * vec4(position, 1.0); vN = normalize(normalMatrix * normal); vV = normalize(-p.xyz); gl_Position = projectionMatrix * p; }`,
  fragmentShader: `varying float vAlong; varying vec3 vN, vV; uniform vec3 uColor; uniform float uPower;
    void main() { float soft = pow(abs(dot(normalize(vN), normalize(vV))), 2.2); float a = soft * uPower * (0.3 + 0.7 * pow(1.0 - vAlong, 1.5)) * (1.0 - smoothstep(0.72, 1.0, vAlong));
      gl_FragColor = vec4(uColor, a);
      #include <colorspace_fragment>
    }`,
};
const POOL = {
  vertexShader: 'varying vec2 vUv; void main() { vUv = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `varying vec2 vUv; uniform vec3 uColor; uniform float uPower;
    void main() { float r = length(vUv); float a = ((1.0 - smoothstep(0.25, 1.0, r)) * 0.55 + (1.0 - smoothstep(0.0, 0.12, abs(r - 0.8))) * 0.4) * uPower;
      gl_FragColor = vec4(uColor, a);
      #include <colorspace_fragment>
    }`,
};

class ShowLights {
  /** @param o {c1, c2: クラブカラー, beams: 光の筋の数, seed乱数 rng, still: 動きを減らす設定か} */
  constructor(scene, { c1, c2, beams, rng, still = false }) {
    this.scene = scene;
    this.still = still;
    this.colors = [lightColor(c1), lightColor(c2)];
    this.junk = [];
    const cone = this.#keep(new ConeGeometry(1, 1, 28, 1, true));
    cone.translate(0, -0.5, 0); // 先端（灯体の側）を原点に
    this.beams = Array.from({ length: beams }, (_, i) => {
      const mat = this.#keep(new ShaderMaterial({ ...BEAM, uniforms: { uColor: { value: this.colors[i % 3 === 2 ? 1 : 0] }, uPower: { value: 0 } }, transparent: true, blending: AdditiveBlending, depthWrite: false, side: DoubleSide, fog: false }));
      const mesh = new Mesh(cone, mat);
      mesh.frustumCulled = false;
      mesh.renderOrder = 4;
      const k = beams > 1 ? (i / (beams - 1)) * 2 - 1 : 0;
      mesh.position.set(k * 13, 16.5 + (1 - Math.abs(k)) * 3, -46 + Math.abs(k) * 6);
      scene.add(mesh);
      return { mesh, mat, aim: new Vector3(-k * 6 + (i % 2 ? 1.5 : -1.5), 0, -9 - rng.range(0, 9)), phase: rng.range(0, 6), rate: rng.range(0.32, 0.55), sway: rng.range(1.5, 3.2) };
    });
    // 奥の左右から、輪郭をクラブカラーで縁どる
    this.rims = [[-3.4, this.colors[0]], [3.4, this.colors[c1.toLowerCase() === c2.toLowerCase() ? 0 : 1]]].map(([x, color]) => {
      const l = new SpotLight(color, 0, 12, 0.3, 0.75, 0);
      l.position.set(x, 2.7, -2.1);
      l.target.position.set(0, 1.25, 0);
      scene.add(l, l.target);
      return l;
    });
    // 報道陣のフラッシュ。カメラの左右から、一瞬だけ照らす
    this.strobe = new SpotLight('#f3f7ff', 0, 14, 0.42, 0.8, 0);
    this.strobe.target.position.set(0, 1.2, 0);
    scene.add(this.strobe, this.strobe.target);
    // 主な光（ceremony-stage.js の斜め前からの照明）の反対側から、影をやわらげる
    this.key = new SpotLight('#fff6e8', 0, 16, 0.3, 0.9, 0);
    this.key.position.set(2.6, 2.1, 5.6);
    this.key.target.position.set(0, 1.15, 0);
    scene.add(this.key, this.key.target);
    // 低い前方から、あごの下と目もとへ返す弱い光（撮影のレフ板）。低いカメラで見上げても、顔の下半分が沈まない
    this.fill = new SpotLight('#ffe9d8', 0, 12, 0.42, 1, 0);
    this.fill.position.set(0.9, 0.35, 4.2);
    this.fill.target.position.set(0, 1.5, 0);
    scene.add(this.fill, this.fill.target);
    this.pops = [0.75, 1.5, 1.95, 3.1, 4.4];
    this.level = 0;
    this.rng = rng;
    this.pool = new Mesh(this.#keep(new PlaneGeometry(5.6, 5.6)), this.#keep(new ShaderMaterial({ ...POOL, uniforms: { uColor: { value: this.colors[0] }, uPower: { value: 0 } }, transparent: true, blending: AdditiveBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, fog: false })));
    this.pool.rotation.x = -Math.PI / 2;
    this.pool.position.y = 0.012;
    this.pool.renderOrder = 1;
    scene.add(this.pool);
    this.v = new Vector3();
  }

  #keep(x) { this.junk.push(x); return x; }

  /** @param t 場面が始まってからの秒数。返り値はフラッシュの強さ 0〜1（観客席の光も合わせる） */
  update(t, dt) {
    const open = clamp((t - 0.15) / 1.1, 0, 1);
    for (const b of this.beams) {
      const w = this.still ? 0 : t * b.rate;
      this.v.set(b.aim.x + Math.sin(w + b.phase) * b.sway, 0, b.aim.z + Math.cos(w * 0.8 + b.phase) * 2.5);
      const { mesh } = b;
      const long = this.v.distanceTo(mesh.position);
      mesh.scale.set(long * 0.042, long, long * 0.042);
      mesh.quaternion.setFromUnitVectors(DOWN, this.v.sub(mesh.position).normalize());
      b.mat.uniforms.uPower.value = open * (0.62 + 0.14 * Math.sin(t * 0.9 + b.phase));
    }
    for (const l of this.rims) l.intensity = open * 6;
    this.key.intensity = open * 0.95;
    this.fill.intensity = open * 1.25;
    this.pool.material.uniforms.uPower.value = open * 0.55;
    // 光ってから0.2秒ほどで消える。点滅が続けて目に入らないよう、間は必ず0.4秒以上あける
    if (t >= this.pops[0]) { this.pops.shift(); this.level = 1; this.strobe.position.set(this.rng.next() < 0.5 ? -1.7 : 1.7, 1.7, 5.2); if (!this.pops.length) this.pops.push(t + this.rng.range(1.6, 3.4)); }
    this.level = Math.max(0, this.level - dt * 5.5);
    this.strobe.intensity = this.still ? 0 : this.level * 2.6;
    return this.still ? 0 : this.level;
  }

  dispose() { for (const x of this.junk) x.dispose(); for (const l of [...this.rims, this.key, this.fill, this.strobe]) l.dispose(); }
}
const DOWN = new Vector3(0, -1, 0);
Object.assign($out, { ShowLights });
},

'js/view3d/trophy.js': ($out) => {
Object.assign($out, { makeTrophy });
// 優勝や表彰でかかげる物。どれもこのゲームのための独自の形で、実在のトロフィーの写しではない。
//   plate … J1の優勝。大きな銀の皿　cup … J2・J3の優勝　grand … 欧州の優勝。耳の大きな杯　ball … 個人タイトル。金のボール
const { Group, Mesh, LatheGeometry, TorusGeometry, CylinderGeometry, IcosahedronGeometry, MeshMatcapMaterial, CanvasTexture, SRGBColorSpace, Vector2 } = $use('vendor/three/three.module.min.js');

/** 金属の照り返し。光源によらず、暗い夜でも金や銀に見える */
function metal(dark, mid, light) {
  const c = document.createElement('canvas');
  c.width = 128; c.height = 128;
  const g = c.getContext('2d');
  const k = g.createLinearGradient(0, 0, 0, 128);
  k.addColorStop(0, light); k.addColorStop(0.3, mid); k.addColorStop(0.46, dark); k.addColorStop(0.54, light); k.addColorStop(0.7, mid); k.addColorStop(1, dark);
  g.fillStyle = k; g.fillRect(0, 0, 128, 128);
  const s = g.createRadialGradient(44, 34, 2, 44, 34, 40);
  s.addColorStop(0, 'rgba(255,255,255,.95)'); s.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = s; g.fillRect(0, 0, 128, 128);
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  return new MeshMatcapMaterial({ matcap: t });
}

const GOLD = ['#6b4304', '#d99a1c', '#fff0ac'];
const SILVER = ['#4b5564', '#aab4c0', '#ffffff'];
const lathe = (pts, seg = 40) => new LatheGeometry(pts.map(([x, y]) => new Vector2(x, y)), seg);

const SHAPES = Object.freeze({
  /** 皿は正面（+Z）を向けて立てる。原点は下の縁 */
  plate(add, silver, gold) {
    const disc = add(lathe([[0, 0.012], [0.12, 0.014], [0.2, 0.024], [0.225, 0.042], [0.262, 0.05], [0.285, 0.044], [0.29, 0.026], [0.27, 0.01], [0, 0]], 56), silver);
    const ring = add(new TorusGeometry(0.212, 0.0085, 10, 56), gold);
    const star = add(new IcosahedronGeometry(0.058, 0), gold);
    disc.rotation.x = Math.PI / 2; disc.position.y = 0.29;
    ring.position.set(0, 0.29, 0.038); star.position.set(0, 0.29, 0.02); star.scale.z = 0.35;
  },
  cup(add, silver, gold) {
    add(lathe([[0, 0], [0.085, 0], [0.09, 0.02], [0.075, 0.045], [0.03, 0.06], [0.02, 0.11], [0.034, 0.135], [0.022, 0.155], [0.05, 0.19], [0.105, 0.25], [0.128, 0.33], [0.132, 0.42], [0.14, 0.43], [0.126, 0.43], [0.12, 0.33], [0.09, 0.25], [0, 0.21]]), silver);
    add(new CylinderGeometry(0.1, 0.105, 0.05, 32), gold).position.y = -0.02;
    for (const s of [-1, 1]) { const ear = add(new TorusGeometry(0.072, 0.011, 10, 26, Math.PI * 1.25), gold); ear.position.set(s * 0.13, 0.33, 0); ear.rotation.z = s > 0 ? -Math.PI * 0.62 : Math.PI * 0.37; }
    const band = add(new TorusGeometry(0.131, 0.008, 8, 44), gold); band.rotation.x = Math.PI / 2; band.position.y = 0.355;
  },
  grand(add, silver, gold) {
    add(lathe([[0, 0], [0.09, 0], [0.095, 0.03], [0.05, 0.07], [0.04, 0.12], [0.08, 0.17], [0.135, 0.27], [0.15, 0.39], [0.13, 0.5], [0.105, 0.56], [0.13, 0.61], [0.116, 0.61], [0.095, 0.56], [0, 0.5]]), silver);
    for (const s of [-1, 1]) { const ear = add(new TorusGeometry(0.135, 0.014, 10, 32, Math.PI * 1.15), silver); ear.position.set(s * 0.125, 0.44, 0); ear.rotation.z = s > 0 ? -Math.PI * 0.55 : Math.PI * 0.4; }
    const band = add(new TorusGeometry(0.15, 0.007, 8, 44), gold); band.rotation.x = Math.PI / 2; band.position.y = 0.36;
  },
  ball(add, silver, gold) {
    add(lathe([[0, 0], [0.075, 0], [0.078, 0.02], [0.05, 0.05], [0.026, 0.11], [0.03, 0.15], [0.055, 0.175], [0, 0.18]]), silver);
    add(new IcosahedronGeometry(0.115, 1), gold).position.y = 0.275;
  },
});

/** @returns {{group: Group, dispose: Function}} 持つところが原点、正面が +Z */
function makeTrophy(kind) {
  const group = new Group();
  const silver = metal(...SILVER);
  const gold = metal(...GOLD);
  const parts = [];
  SHAPES[kind]((geo, mat) => { const m = new Mesh(geo, mat); m.castShadow = true; group.add(m); parts.push(geo); return m; }, silver, gold);
  return { group, dispose() { for (const g of parts) g.dispose(); for (const m of [silver, gold]) { m.matcap.dispose(); m.dispose(); } group.removeFromParent(); } };
}
},

'js/view3d/ceremony-stage.js': ($out) => {
Object.assign($out, { joinShot, underWords });
// 節目の見せ場の3D舞台。試合と同じスタジアムと選手を使い、短い場面を見せる。
//   trophy  … 優勝。仲間に囲まれて、紙吹雪の中でトロフィーをかかげる
//   promote … 昇格。肩を組んで跳ねる　stay … 残留。安堵の輪（紙吹雪なし）
//   fall    … 降格。雨の中、うなだれる
//   award   … 個人タイトル。夜のピッチにひとり、金のボールを手にする
//   join    … 入団・移籍のお披露目。クラブカラーの照明と紙吹雪の中、新しいユニフォームでボールを抱えて立つ
//   farewell… 引退。仲間の花道を通って、満員のゴール裏へ手を振る
// 座標は試合のもの（x=右、y=奥、z=高さ）。ホームのゴール裏と大型ビジョンが奥（＋y）にある。
const { Scene, Fog, Color, InstancedMesh, PlaneGeometry, MeshBasicMaterial, DoubleSide, Object3D, Vector3, Box3 } = $use('vendor/three/three.module.min.js');
const { Rng, hash32 } = $use('js/core/rng.js');
const { strideRate } = $use('js/core/gait.js');
const { clamp, lerp } = $use('js/core/util.js');
const { REST } = $use('js/player/motion.js');
const { DIVISIONS } = $use('js/data/leagues.js');
const { homeOf } = $use('js/data/venues.js');
const { Ball3D } = $use('js/view3d/ball3d.js');
const { CameraRig } = $use('js/view3d/camera3d.js');
const { Footballer } = $use('js/view3d/footballer.js');
const { Lens, heroAt } = $use('js/view3d/lens.js');
const { kitTextures } = $use('js/view3d/kits.js');
const { makePitch } = $use('js/view3d/pitch.js');
const { headingOf } = $use('js/view3d/space.js');
const { Stadium3D } = $use('js/view3d/stadium3d.js');
const { FootShadows, SunRig } = $use('js/view3d/stage-kit.js');
const { QUALITY, breather, closeRenderer, cutTies, drawn, keepColors, letGo, lightScene, openRenderer, pause, warmUp, watchLoss } = $use('js/view3d/render-kit.js');
const { ShowLights } = $use('js/view3d/show-lights.js');
const { makeTrophy } = $use('js/view3d/trophy.js');

const FRONT = -Math.PI / 2; // カメラのほう（手前）を向く
const BACK = Math.PI / 2;
const ease = (t) => { const x = clamp(t, 0, 1); return x * x * (3 - 2 * x); };

/** お披露目のカメラ。time=寄り終えるまでの秒数 far / near=選手までの距離（m。言葉の間がせまい画面では、もっと離れる）
 *  gap=上の言葉と髪のすき間（画面の高さに対する割合） knee=寄り終えたとき、下の言葉に隠さずに見せる所（髪までの高さに対する割合） */
const JOIN = Object.freeze({ time: 9, fov: 37, far: 7.4, near: 4.7, gap: 0.02, knee: 0.3 });
const JOIN_VIEW = 2 * Math.tan((JOIN.fov * Math.PI) / 360); // 距離1mで、画面の上から下までに映る高さ（m）

/**
 * お披露目の構図。引きで全身を見せてから、顔の高さへ上がりながらゆっくり寄っていく。寄り終えたあとも、わずかに回り続ける。
 * 言葉の場所は、機種（ノッチや画面の高さ）とクラブ名で変わる。そこで髪が画面のどの高さに映るかを先に決め、そうなるだけレンズをずらす（shift）。
 * 傾きは言葉の場所に左右されないので、どの画面でも選手の形は同じに見える。
 * @param t 場面が始まってからの秒数  @param crown 髪のてっぺんの高さ（m）
 * @param room {top, bottom} 上の言葉の下のはしと、下の言葉の上のはし（画面の上から、高さに対する割合）
 */
function joinShot(t, crown, room) {
  const k = 1 - (1 - clamp(t / JOIN.time, 0, 1)) ** 2.4;
  const a = lerp(0.42, 0.05, k) + (t > JOIN.time ? Math.sin((t - JOIN.time) * 0.18) * 0.12 : 0);
  const top = room.top + JOIN.gap;
  const space = Math.max(0.12, room.bottom - top);
  const far = Math.max(JOIN.far, crown / JOIN_VIEW / space);
  const near = Math.max(JOIN.near, (crown * (1 - JOIN.knee)) / JOIN_VIEW / space);
  const d = lerp(far, near, k);
  const z = lerp(0.62, 1.38, k);
  const at = lerp(1.42, 1.19, k);
  const first = top + (space - crown / JOIN_VIEW / far) / 2; // はじめは、全身が言葉と言葉のまんなかに入る
  const natural = 0.5 - Math.tan(Math.atan2(crown - z, d) + Math.atan2(z - at, d)) / JOIN_VIEW; // レンズをずらさないときの、髪の高さ
  return { x: Math.sin(a) * d, y: -Math.cos(a) * d, z, at: [0, 0, at], fov: JOIN.fov, shift: natural - lerp(first, top, k) };
}

const LIFT = 0.04; // ふだん、絵を上へずらす量（画面の高さに対する割合）

/**
 * かかげた物（トロフィーや金のボール）が、上の言葉の裏に隠れない構図に直す。言葉の間がせまいときは離れ（かかげた物から、もものあたりまでを収める）、
 * それでも重なるぶんだけ絵を下げる。背の高さも、言葉の行数も、画面の形も、ここで吸収する
 * @param s #shot が決めた構図  @param cup かかげた物の場所 {x, y（奥行き）, top（てっぺんの高さ。m）}  @param room joinShot と同じ
 */
function underWords(s, cup, room) {
  const view = 2 * Math.tan((s.fov * Math.PI) / 360);
  const top = room.top + JOIN.gap;
  const need = (cup.top * (1 - JOIN.knee)) / view / Math.max(0.12, room.bottom - top);
  const k = Math.max(1, need / Math.hypot(s.x - cup.x, s.y - cup.y));
  const [x, y] = [s.x * k, s.y * k];
  const natural = 0.5 - Math.tan(Math.atan2(cup.top - s.z, Math.hypot(x - cup.x, y - cup.y)) + Math.atan2(s.z - s.at[2], Math.hypot(s.at[0] - x, s.at[1] - y))) / view;
  return { ...s, x, y, shift: Math.min(LIFT, natural - top) };
}

/** 場面ごとの舞台。time=時間帯 fill=客入り excite=盛り上がり flash=写真のフラッシュ */
const SCENES = Object.freeze({
  trophy: { time: 'night', fill: 1, excite: 1, flash: 0.9, mates: 10, paper: 'gold', screen: '優勝' },
  promote: { time: 'dusk', fill: 0.94, excite: 1, flash: 0.5, mates: 8, paper: 'club', screen: '昇格' },
  stay: { time: 'dusk', fill: 0.86, excite: 0.7, flash: 0.2, mates: 6, paper: null, screen: '残留' },
  fall: { time: 'dusk', fill: 0.55, excite: 0, flash: 0, mates: 6, paper: null, rain: true, screen: '' },
  award: { time: 'night', fill: 0.92, excite: 0.5, flash: 1, mates: 0, paper: 'gold', screen: '受賞' },
  join: { time: 'night', fill: 0.9, excite: 0.45, flash: 0.35, mates: 0, paper: 'club', screen: 'ようこそ' },
  farewell: { time: 'night', fill: 1, excite: 0.55, flash: 1, mates: 10, paper: null, screen: 'ありがとう' },
});

class CeremonyStage {
  /**
   * 描く道具だけを用意する。場面は prepare が組み立てる
   * @param o {host: 描く先の要素, kind: SCENES の名前, club: getClub() の返り値, div, trophy: トロフィーの形（trophy.js）,
   *   cast: {me, mates} の選手の並び（ui/life/cast.js の teamCast）, quality, above / below: 舞台に重なる、上と下の言葉の要素}
   */
  constructor({ host, kind, club, div, trophy = 'cup', cast, quality, above, below }) {
    this.o = { club, div, trophy, cast, light: quality === 'light' };
    this.host = host;
    this.above = above;
    this.below = below;
    this.kind = kind;
    this.plan = SCENES[kind];
    this.closed = false;
    this.people = [];
    this.t = 0;
    this.q = QUALITY[this.o.light ? 'light' : 'high'];
    this.canvas = document.createElement('canvas');
    this.gl = openRenderer({ canvas: this.canvas });
    this.lens = this.q.rich ? new Lens(this.gl, { fine: true }) : null; // 奥を大きくぼかして、主役を浮かび上がらせる
    host.prepend(this.canvas);
    this.gpu = watchLoss(this.canvas, { gone: () => letGo(this.gl, [this.scene], [this.env, this.lens]), back: () => this.env?.renew() });
    this.scene = new Scene();
  }

  /**
   * 場面を組み立て、はじめの1コマをGPUが描き終えるところまで進める。そのあとなら、見せた瞬間から動く。
   * 組み立てとシェーダーの用意は、はじめての端末では何秒もかかることがあるので、区切りながら進めて、画面と指の操作を止めない
   * @returns 見せられるようになったか。途中で閉じられたら false
   */
  async prepare() {
    const { gl, scene } = this;
    const wanted = () => !this.closed && !this.#halted();
    const rest = breather();
    await this.#awake();
    for (const _ of this.#build()) {
      await rest();
      await this.#awake();
      if (this.closed) return false;
    }
    const { cam } = this.rig;
    const objects = [];
    scene.traverse((o) => { if (o.material) objects.push(o); });
    for (;;) {
      await this.#awake();
      if (this.closed) return false;
      await warmUp(gl, this.lens?.jobs(objects, scene, cam) ?? [{ objects, scene, cam, target: null }], rest, wanted);
      if (wanted()) await drawn(gl, wanted); // 送った分をGPUが片づけてから描く。残っていると、描く命令の途中で待たされる
      if (wanted()) { this.render(0.001); await drawn(gl, wanted); }
      if (this.closed) return false;
      if (!this.#halted()) return true; // 途中で描画が止まったら、GPUに送った分は消えているので、戻ってから送り直す
    }
  }

  /** 端末が3Dの描画を止めているか。知らせ（watchLoss）は少し遅れて届くので、描く道具にも聞く */
  #halted() { return this.gpu.lost || this.gl.getContext().isContextLost(); }

  /** 描画が止まっているあいだは、戻るまで待つ。止まったまま組み立てると、使えない部品ができて、あとの片づけで警告が出る */
  async #awake() { while (!this.closed && this.#halted()) await pause(60); }

  /** 場面を組み立てる。yield は、ひと息ついてよい所 */
  * #build() {
    const { kind, plan } = this;
    const { club, div, trophy, cast, light } = this.o;
    const seed = hash32(`stage${club.id}${kind}`);
    const ground = homeOf(club);
    this.stadium = new Stadium3D({ div, cap: ground.cap, track: ground.track, c1: club.c1, c2: club.c2, away: club.c1, seed, big: false, league: DIVISIONS[div].short, name: club.short, isHome: false, time: plan.time, rain: Boolean(plan.rain), fill: plan.fill });
    if (plan.screen) this.stadium.setScore('', plan.screen);
    const { look } = this.stadium;
    yield;
    this.scene.fog = new Fog(new Color(look.fog), look.near, look.far);
    this.gl.toneMappingExposure = look.exposure;
    this.env = lightScene(this.gl, this.scene, look, { club: club.c1, size: this.q.env });
    yield;
    this.pitch = makePitch(look, { worn: [0.1, 0.25, 0.45, 0.05][div] ?? 0.2, wet: Boolean(plan.rain), seed, anisotropy: Math.min(8, this.gl.capabilities.getMaxAnisotropy()), cross: div === 0 || div === 3, rich: this.q.rich });
    this.scene.add(this.stadium.group, this.pitch.mesh);
    yield;
    // 1人を大きく映す場面は、主な光を斜め前の低めから当てる。真上の投光器だけだと、目もとと口の下が沈んで見える
    const portrait = kind === 'join' || kind === 'award';
    this.sun = new SunRig(this.scene, portrait ? { ...look, sunAt: [-36, 42, 56], sun: ['#fff1de', look.sun[1] * 0.86] } : look, this.q.shadow);
    this.sun.reach({ farewell: 12, join: 1.7 }[kind] ?? 7); // 1人を大きく映すお披露目は、顔の影がにじまないように範囲をしぼる
    this.feet = new FootShadows(this.scene, 14, look.lamps);
    this.rig = new CameraRig({ camera: 'pro', follow: 'me', zoom: 100 });
    this.rng = new Rng(seed);
    this.me = yield* this.#person(cast.me);
    yield;
    this.mates = [];
    for (const m of cast.mates.slice(0, light ? Math.min(6, plan.mates) : plan.mates)) { this.mates.push(yield* this.#person(m)); yield; }
    this.#place();
    if (kind === 'trophy' || kind === 'award') {
      this.cup = makeTrophy(kind === 'award' ? 'ball' : trophy);
      this.cup.group.scale.setScalar(kind === 'award' ? 1 : 1.2);
      this.scene.add(this.cup.group);
    }
    if (kind === 'join') {
      this.ball = new Ball3D(this.scene);
      yield;
      this.lights = new ShowLights(this.scene, { c1: club.c1, c2: club.c2, beams: light ? 3 : [8, 6, 4, 8][div] ?? 6, rng: this.rng, still: Boolean(globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches) });
    }
    if (plan.paper) this.#paper(plan.paper === 'gold' ? ['#ffe600', '#f3c53a', '#ffffff', club.c1, club.c2] : [club.c1, club.c2, '#ffffff'], light ? 150 : 340);
    this.v = new Vector3();
    keepColors(this.scene);
    this.resize();
    this.ro = new ResizeObserver(() => this.resize());
    for (const e of [this.host, this.above, this.below]) this.ro.observe(e, { box: 'border-box' }); // 言葉の大きさは、書体が届いたあとや、ノッチの余白が変わったときにも変わる
  }

  * #person(o) {
    const textures = kitTextures({ clubId: o.clubId, kit: o.kit, number: o.number, back: o.back, scale: o.figure ? (this.q.rich ? 4 : 2) : 1 });
    yield;
    const body = yield* Footballer.build({ look: o.look, textures, foot: o.foot, keeper: Boolean(o.keeper), seed: hash32(`${o.name}${o.number}`) % 997, height: o.height, figure: o.figure, close: this.kind === 'join' && this.q.rich });
    this.scene.add(body.group);
    const p = { body, x: 0, y: 0, face: FRONT, stride: 0, speed: 0, act: null, joy: false, sad: false };
    this.people.push(p);
    return p;
  }

  /** 立ち位置と姿勢 */
  #place() {
    const { me, mates, kind, rng } = this;
    if (kind === 'trophy') {
      me.act = 'lift';
      mates.forEach((m, i) => {
        const s = i % 2 ? 1 : -1;
        const row = Math.floor(i / 4);
        const col = Math.floor((i % 4) / 2);
        Object.assign(m, { x: s * (0.72 + col * 0.82 + (row % 2) * 0.34) + rng.range(-0.08, 0.08), y: 0.55 + row * 0.95 + rng.range(-0.12, 0.12), joy: true });
        m.face = FRONT - s * 0.12;
      });
    } else if (kind === 'promote' || kind === 'stay') {
      me.act = 'hug';
      mates.forEach((m, i) => {
        const s = i % 2 ? 1 : -1;
        const n = Math.floor(i / 2) + 1;
        if (n <= 2) Object.assign(m, { x: s * n * 0.7, y: 0.06 * n * n, act: 'hug', face: FRONT - s * 0.1 * n });
        else Object.assign(m, { x: s * (n - 2.4) * 0.95, y: 1.15 + rng.range(0, 0.3), joy: true });
        m.body.phase = me.body.phase; // 肩を組んだ列は、そろって跳ねる
      });
    } else if (kind === 'fall') {
      me.sad = true;
      const at = [[-1.5, 2.2, 'squat', 0.7], [1.35, 1.6, null, -0.5], [-0.75, 4.6, null, 0.3], [2.1, 4.4, 'squat', -0.2], [0.65, 6.6, null, 2.4], [-2.3, 6.2, null, 0.9]];
      mates.forEach((m, i) => { const [x, y, act, turn] = at[i]; Object.assign(m, { x, y, act, sad: !act, face: FRONT + turn }); });
    } else if (kind === 'farewell') {
      Object.assign(me, { x: 0, y: -8.5, face: BACK });
      mates.forEach((m, i) => { const s = i % 2 ? 1 : -1; Object.assign(m, { x: s * 1.35, y: -5.2 + Math.floor(i / 2) * 1.55, act: 'clap', face: s > 0 ? Math.PI : 0 }); m.body.phase = i * 1.3; });
    } else if (kind === 'award') me.act = 'lift';
    else if (kind === 'join') { me.act = 'pose'; me.face = FRONT + 0.1; }
  }

  /** 紙吹雪。はじめに両脇から打ち上がり、あとは舞い降り続ける */
  #paper(colors, n) {
    const { rng } = this;
    this.bits = new InstancedMesh(new PlaneGeometry(0.075, 0.05), new MeshBasicMaterial({ side: DoubleSide }), n);
    this.bits.frustumCulled = false;
    this.flakes = Array.from({ length: n }, (_, i) => {
      const s = i % 2 ? 1 : -1;
      this.bits.setColorAt(i, new Color(rng.pick(colors)).multiplyScalar(rng.range(0.75, 1)));
      return { x: s * rng.range(2.4, 3), y: rng.range(-0.6, 2.2), z: rng.range(0, 0.6), vx: -s * rng.range(0.4, 3.6), vy: rng.range(-1, 1), vz: rng.range(5.5, 12), a: rng.range(0, 6), b: rng.range(0, 6), wa: rng.range(2, 8), wb: rng.range(1, 5), wait: rng.range(0, 0.9), fall: rng.range(0.75, 1.35) };
    });
    this.scene.add(this.bits);
    this.dummy = new Object3D();
  }

  #flutter(dt) {
    const { rng, dummy } = this;
    this.flakes.forEach((f, i) => {
      if (f.wait > 0) f.wait -= dt;
      else {
        const k = Math.exp(-1.7 * dt);
        f.vx *= k; f.vy *= k;
        f.vz = Math.max(-f.fall, f.vz - 9.8 * dt * 0.8);
        f.x += (f.vx + Math.sin(f.a) * 0.35) * dt; f.y += (f.vy + Math.cos(f.b) * 0.25) * dt; f.z += f.vz * dt;
        f.a += f.wa * dt; f.b += f.wb * dt;
        if (f.z < 0.02) Object.assign(f, { x: rng.range(-2.7, 2.7), y: rng.range(-4.5, 3.5), z: rng.range(4, 6.5), vx: 0, vy: 0, vz: -f.fall });
        if (this.kind === 'join' && f.y < 0.4 && Math.abs(f.x) < 0.8 + f.y * 0.12) f.y = 0.4 + Math.abs(f.y) * 0.6; // お披露目では、選手の体の前を横切らせない
      }
      dummy.position.set(f.x, f.wait > 0 ? -1 : f.z, -f.y);
      dummy.rotation.set(f.a, f.b, f.a * 0.6);
      dummy.updateMatrix();
      this.bits.setMatrixAt(i, dummy.matrix);
    });
    this.bits.instanceMatrix.needsUpdate = true;
  }

  resize() {
    const w = Math.max(1, this.host.clientWidth);
    const h = Math.max(1, this.host.clientHeight);
    if (w !== this.w || h !== this.h) { // 大きさを入れ直すと絵が消えるので、言葉だけが変わったときは触らない
      this.w = w; this.h = h;
      this.gl.setPixelRatio(Math.min(globalThis.devicePixelRatio || 1, this.q.ratio));
      this.gl.setSize(w, h, false);
      this.rig.resize(w, h);
    }
    // 言葉と言葉の間の、選手を見せられる所。出てくる動き（transform）の途中でも、落ち着く場所で測る
    this.room = { top: (this.above.offsetTop + this.above.offsetHeight) / h, bottom: this.below.offsetTop / h };
    this.host.style.setProperty('--clear', `${(this.room.top * 100).toFixed(2)}%`); // 上の暗がりを晴らす高さと、下の暗がりが始まる高さ（css/ceremony.css）
    this.host.style.setProperty('--dim', `${(this.room.bottom * 100).toFixed(2)}%`);
  }

  /** 場面ごとのカメラ {x, y（奥行き）, z（高さ）, at:[x, y, z] 見る点, fov, shift: 絵を上へずらす量（画面の高さに対する割合。なければ、場面ごとの決まった量）} */
  #shot() {
    const { t, kind } = this;
    const sway = Math.sin(t * 0.32);
    if (kind === 'trophy') { const k = ease(t / 5.5); return { x: lerp(0.5, sway * 1.3, k), y: lerp(-3.5, -7.6, k), z: lerp(1.05, 1.75, k), at: [0, 0.4, lerp(2.12, 1.8, k)], fov: 44 }; }
    if (kind === 'promote' || kind === 'stay') { const k = ease(t / 6); return { x: lerp(-1.7, sway * 1.5, k), y: lerp(-4.2, -6.8, k), z: lerp(0.75, 1.5, k), at: [0, 0.3, lerp(1.35, 1.6, k)], fov: 44 }; }
    if (kind === 'fall') { const k = ease(t / 11); return { x: lerp(0.9, 0.35, k), y: lerp(-5.8, -4, k), z: lerp(2.3, 1.35, k), at: [0, 0.8, lerp(1.1, 1.25, k)], fov: 44 }; }
    if (kind === 'award') { const a = -0.55 + t * 0.07; return { x: Math.sin(a) * 4.7, y: -Math.cos(a) * 4.7, z: 1.1, at: [0, 0, 1.62], fov: 44 }; }
    if (kind === 'join') return joinShot(t, this.crown ??= this.me.body.crown(), this.room);
    const k = ease((t - 7) / 6); // farewell：花道の後ろをついて行き、抜けたら上がって満員のゴール裏を見せる
    return { x: lerp(0, 0.9, k), y: this.me.y - lerp(3.6, 6.4, k), z: lerp(1.75, 2.5, k), at: [0, this.me.y + 4, lerp(1.6, 2.9, k)], fov: 48 };
  }

  /** かかげた物の場所と、てっぺんの高さ。腕を上げきるまでは、いちばん高かったところで考える（腕の揺れに合わせて、絵が上下しないように） */
  #raised() {
    const { group } = this.cup;
    this.cupTall ??= new Box3().setFromObject(group).max.y - group.position.y;
    this.peak = Math.max(this.peak ?? 0, group.position.y + this.cupTall);
    return { x: group.position.x, y: -group.position.z, top: this.peak };
  }

  /** お披露目の姿勢：腰に手を当てて立ち、ひと呼吸おいて、胸のエンブレムに手を当てる。しばらくしたら腰に戻す */
  #heart() {
    const t = (this.t % 12) - 2.4;
    return t < 0 ? 0 : t < 4.6 ? ease(t / 0.8) : 1 - ease((t - 4.6) / 0.9);
  }

  render(dt) {
    if (this.closed || this.gpu.lost) return;
    this.t += dt;
    const { me, plan, kind, t } = this;
    if (kind === 'farewell') {
      const walking = t < 7.4;
      me.speed = walking ? 1.35 * ease((t + 0.6) / 1.2) * (1 - ease((t - 6.4) / 1)) : 0;
      me.y += me.speed * dt;
      me.act = t > 7.6 ? 'wave' : null;
    }
    this.feet.begin();
    for (const p of this.people) {
      p.stride += strideRate(p.speed) * dt;
      p.body.group.position.set(p.x, 0, -p.y);
      p.body.group.rotation.y = headingOf(p.face);
      p.body.pose({ ...REST, speed: p.speed, stride: p.stride, act: p.act ? { kind: p.act, t: p.act === 'pose' ? this.#heart() : 0, side: 1 } : null, joy: p.joy, sad: p.sad }, dt);
      this.feet.put(p.x, p.y, 0, p === me ? p.body : null);
    }
    this.feet.end();
    if (this.cup) {
      this.cup.group.position.copy(me.body.hands(this.v)); this.cup.group.position.y -= 0.03; this.cup.group.rotation.y = headingOf(me.face) + Math.sin(t * 1.3) * 0.08;
    }
    if (this.ball) { me.body.group.updateMatrixWorld(true); this.ball.mesh.position.copy(me.body.tuck(this.v)); this.ball.shadow.visible = false; this.ball.trail.visible = false; }
    const pop = this.lights?.update(t, dt) ?? 0;
    if (this.bits) this.#flutter(dt);
    const s = this.cup ? underWords(this.#shot(), this.#raised(), this.room) : this.#shot();
    const flatD = Math.hypot(s.at[0] - s.x, s.at[1] - s.y);
    this.rig.pose({ x: s.x, y: s.z, z: -s.y, yaw: Math.atan2(s.at[0] - s.x, s.at[1] - s.y), pitch: Math.atan2(s.z - s.at[2], flatD), fov: s.fov, shift: s.shift ?? (kind === 'farewell' ? 0 : LIFT) });
    const { cam } = this.rig;
    this.stadium.update(dt, plan.excite, clamp(plan.flash * (0.55 + 0.45 * Math.sin(t * 1.7)) + pop * 0.6, 0, 1), cam);
    this.sun.follow(0, -(kind === 'farewell' ? me.y + 2 : 0.8));
    if (this.lens) this.lens.render(this.scene, cam, this.#film(flatD));
    else this.gl.render(this.scene, cam);
  }

  /** 主役までの距離に合わせた、奥のぼけと光の仕上げ */
  #film(d) {
    const { kind, me } = this;
    const hero = heroAt(this.rig.project(me.x, me.y, 1.3), this.w, this.h);
    const base = { glow: 0.34, punch: 0.46, center: [0.5, Math.max(0.42, hero[1])], hero };
    if (kind === 'join') return { ...base, from: d + 1.5, to: d + 15, blur: 1, radius: 13, edge: 0.5 };
    if (kind === 'award') return { ...base, from: d + 1.5, to: d + 18, blur: 1, radius: 12, edge: 0.48 };
    if (kind === 'fall') return { ...base, from: d + 6, to: d + 34, blur: 1, radius: 9, edge: 0.55, glow: 0.4 };
    if (kind === 'farewell') return { ...base, from: d + 22, to: d + 60, blur: 0.7, radius: 6, edge: 0.4 };
    return { ...base, from: d + 5, to: d + 30, blur: 1, radius: 9, edge: 0.44 };
  }

  /** 片づける。組み立ての途中でも呼べる */
  dispose() {
    if (this.closed) return;
    this.closed = true;
    this.ro?.disconnect();
    this.gpu.stop();
    cutTies(this.gl, this.scene);
    for (const p of this.people) p.body.dispose();
    this.cup?.dispose(); this.ball?.dispose(); this.lights?.dispose();
    if (this.bits) { this.bits.geometry.dispose(); this.bits.material.dispose(); this.bits.dispose(); }
    for (const part of [this.pitch, this.stadium, this.feet, this.sun, this.env, this.lens]) part?.dispose();
    closeRenderer(this.gl);
    this.canvas.remove();
  }
}
Object.assign($out, { CeremonyStage });
},

'js/view3d/portrait.js': ($out) => {
Object.assign($out, { shootPortrait });
// 紙面・取材・出来事で使う「写真」。試合と同じ選手モデルを1枚だけ撮って、背景の透けた画像にする。
const { Color, Scene, HemisphereLight, DirectionalLight, PerspectiveCamera } = $use('vendor/three/three.module.min.js');
const { REST } = $use('js/player/motion.js');
const { Footballer } = $use('js/view3d/footballer.js');
const { kitTextures } = $use('js/view3d/kits.js');
const { lookOf } = $use('js/view3d/look.js');
const { closeRenderer, cutTies, lightScene, openRenderer } = $use('js/view3d/render-kit.js');
const { rimColor } = $use('js/player/skin-light.js');

const W = 600;
const H = 760;
const cache = new Map();

/** y=見る高さ、dist=カメラまでの距離、turn=体の向き（0で正面）、run=走る姿勢の何歩目か */
const POSES = Object.freeze({
  joy: { state: { joy: true }, turn: -0.42, y: 1.12, dist: 4.1 },
  down: { state: { sad: true }, turn: 0.4, y: 1.06, dist: 3.4 },
  calm: { state: { speed: 4.6, stride: 0.7 }, turn: 0.55, y: 1.02, dist: 3.6 },
  talk: { state: {}, turn: 0.16, y: 1.5, dist: 1.75 },
  back: { state: {}, turn: Math.PI - 0.35, y: 1.16, dist: 3 },
  stand: { state: { act: { kind: 'show', t: 0, side: 1 } }, turn: -0.42, y: 1.21, dist: 2.62 },
  tired: { state: { sad: true }, turn: -0.5, y: 1.15, dist: 2.62 },
});

/**
 * @param o {pose, key:同じ見た目を見分ける文字列, me: DrillStage.person と同じ選手の引数}
 * @returns {string} 画像のURL（data:）。3Dが使えない端末では空文字
 */
function shootPortrait({ pose, key, me }) {
  const id = `${pose}|${key}`;
  if (cache.has(id)) return cache.get(id);
  let url = '';
  let gl = null;
  let env = null;
  const edge = rimColor.value ? rimColor.value.clone() : new Color(0, 0, 0); // 描きかけの試合があれば、縁の光を元に戻す
  try {
    const p = POSES[pose] ?? POSES.calm;
    gl = openRenderer({ alpha: true, keep: true, exposure: 0.95 });
    gl.setSize(W, H, false);
    gl.setClearColor(0, 0);
    const scene = new Scene();
    env = lightScene(gl, scene, lookOf({ time: 'day', div: 1, rain: false }), { size: 64 });
    scene.add(new HemisphereLight(0xffffff, 0x7c8590, 1.1));
    const key1 = new DirectionalLight(0xfff0d8, 3); key1.position.set(-2.5, 4, 4);
    const rim = new DirectionalLight(0xbfd8ff, 2.4); rim.position.set(3, 3, -3);
    const fill = new DirectionalLight(0xe6eeff, 1.1); fill.position.set(3.2, 0.6, 4); // 影の側の目もとと、あごの下を起こす
    scene.add(key1, rim, fill);
    const body = new Footballer({ look: me.look, textures: kitTextures({ clubId: me.clubId, kit: me.kit, number: me.number, back: me.back, scale: 2 }), foot: me.foot, keeper: Boolean(me.keeper), seed: 7, height: me.height, figure: me.figure });
    const state = { ...REST, ...p.state };
    for (let i = 0; i < 40; i++) body.pose(state, 0.02);
    body.group.rotation.y = p.turn;
    scene.add(body.group);
    // 背の高さが違っても、顔が同じ高さに写るように寄せる
    const lift = ((me.figure?.body.height ?? me.height ?? 178) - 178) / 178;
    const cam = new PerspectiveCamera(33, W / H, 0.1, 20);
    const y = p.y * (1 + lift);
    cam.position.set(0, y + 0.02, p.dist);
    cam.lookAt(0, y, 0);
    gl.render(scene, cam);
    url = gl.domElement.toDataURL('image/png');
    cutTies(gl, scene);
    body.dispose();
  } catch (e) { console.warn('[portrait]', e); }
  finally { env?.dispose(); rimColor.value?.copy(edge); if (gl) closeRenderer(gl); }
  if (cache.size > 12) cache.clear();
  cache.set(id, url);
  return url;
}
},

'js/view3d/press-stage.js': ($out) => {
Object.assign($out, { shootPress });
// 試合の画面を開かなかった日（おまかせ・出番なし・3Dが止まったとき）に、一面の写真を撮るための舞台。その日の会場・時間帯・両チームの服で、写る人だけを組む。
const { Color, Fog, Scene } = $use('vendor/three/three.module.min.js');
const { hash32 } = $use('js/core/rng.js');
const { keeperKits } = $use('js/clubpack/kit/keeper.js');
const { Ball3D } = $use('js/view3d/ball3d.js');
const { CameraRig } = $use('js/view3d/camera3d.js');
const { Footballer } = $use('js/view3d/footballer.js');
const { Goal3D } = $use('js/view3d/goal3d.js');
const { kitTextures } = $use('js/view3d/kits.js');
const { Lens } = $use('js/view3d/lens.js');
const { makePitch, wornOf } = $use('js/view3d/pitch.js');
const { castPress, takePress } = $use('js/view3d/press-shots.js');
const { QUALITY, breather, closeRenderer, cutTies, keepColors, lightScene, openRenderer } = $use('js/view3d/render-kit.js');
const { FootShadows, SunRig } = $use('js/view3d/stage-kit.js');
const { Stadium3D } = $use('js/view3d/stadium3d.js');

/**
 * @param o {ground: 場内（ui/matchday.js の groundOf）, teams: [自分のチーム, 相手]（career/lineup.js）, me: 自分の選手のデータ（出場しなかった日は null）,
 *   shot, down: career/events.js の pressShot, light: 軽い画質か, wanted: まだ要るか（画面を離れたら false。途中でやめる）}
 * @returns {Promise<HTMLCanvasElement|null>} 途中で要らなくなったとき、端末が3Dを止めているときは null
 */
async function shootPress({ ground, teams, me, shot, down, light, wanted = () => true }) {
  const q = QUALITY[light ? 'light' : 'high'];
  const rest = breather();
  const gl = openRenderer({ keep: true });
  const scene = new Scene();
  const made = [];
  const keep = (x) => { made.push(x); return x; };
  const all = [];
  try {
    const stadium = keep(new Stadium3D(ground));
    const { look } = stadium;
    scene.fog = new Fog(new Color(look.fog), look.near, look.far);
    keep(lightScene(gl, scene, look, { club: ground.c1, size: q.env }));
    await rest();
    if (!wanted()) return null;
    const pitch = keep(makePitch(look, { worn: wornOf(ground.div), wet: stadium.rain, seed: hash32(`turf${ground.seed}`), anisotropy: Math.min(8, gl.capabilities.getMaxAnisotropy()), cross: ground.div === 0 || ground.div === 3, rich: q.rich }));
    scene.add(stadium.group, pitch.mesh);
    for (const side of [-1, 1]) scene.add(keep(new Goal3D(side)).group);
    await rest();
    if (!wanted()) return null;
    const sun = keep(new SunRig(scene, look, q.shadow));
    const feet = keep(new FootShadows(scene, 6, look.lamps));
    const ball = keep(new Ball3D(scene));
    const gk = keeperKits(teams.map((t) => t.kit));
    const person = async (p, team) => {
      const keeper = p.pos === 'GK';
      const textures = kitTextures({ clubId: teams[team].clubId, kit: keeper ? gk[team] : teams[team].kit, number: p.num, back: p.back, scale: p.figure && q.rich ? 4 : 2 });
      await rest();
      const body = new Footballer({ look: p.look, textures, foot: p.foot, keeper, seed: hash32(String(p.sid)) % 997, height: p.height, figure: p.figure });
      all.push(body); scene.add(body.group);
      await rest();
      return body;
    };
    const cast = castPress(shot, { me, mine: teams[0].players, foes: teams[1].players });
    const bodies = [];
    for (const [p, team] of [[cast.me, 0], ...cast.mates.map((x) => [x, 0]), ...cast.foes.map((x) => [x, 1])]) {
      bodies.push(await person(p, team));
      if (!wanted()) return null;
    }
    const [hero, mates, foes] = [bodies[0], bodies.slice(1, 1 + cast.mates.length), bodies.slice(1 + cast.mates.length)];
    const lens = q.rich ? keep(new Lens(gl)) : null;
    keepColors(scene);
    return takePress({ gl, scene, rig: new CameraRig({ camera: 'pro', follow: 'me', zoom: 100 }), lens, stadium, sun, feet, ball, me: hero, mates, foes, all }, shot, { down });
  } finally {
    cutTies(gl, scene);
    for (const b of all) b.dispose();
    for (const x of made) x.dispose();
    closeRenderer(gl);
  }
}
},

'js/player/profile.js': ($out) => {
Object.assign($out, { sanitizeDraft, randomName, randomLook, finishDraft });
// エディットの入力をまとめて、本体に渡す形にする。画面には触らない。
const { DEFAULT_APPEARANCE, DEFAULT_BODY, randomAppearance, sanitizeAppearance, sanitizeBody, toSimpleLook, BUILDS, HEIGHT, weightRange } = $use('js/player/appearance-data.js');
const { cleanName } = $use('js/core/util.js');
const { cleanBack, toBackName } = $use('js/data/romaji.js');
const { cleanWeak } = $use('js/data/feet.js');
const { BACKSTORIES, clampAge, rookieProfile, storyById } = $use('js/player/backstory.js');



const NAMES = Object.freeze({
  family: ['佐藤', '鈴木', '高橋', '田中', '伊藤', '渡辺', '山本', '中村', '小林', '加藤', '吉田', '山田', '松本', '井上', '木村', '清水', '森', '池田', '橋本', '石川', '前田', '藤田', '岡田', '長谷川', '村上', '近藤', '坂本', '遠藤', '青木', '西村'],
  given: ['蓮', '陽翔', '湊', '大和', '悠真', '颯太', '陸', '翔', '健太', '拓海', '隼人', '亮', '航', '海斗', '樹', '直樹', '涼', '駿', '一真', '大輝', '勇気', '光', '新', '匠', '晴人'],
});

const cleanNumber = (v) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(99, Math.max(1, n)) : 27; };

/** 途中まで入力された内容を、必ず使える形に直す */
function sanitizeDraft(v) {
  const src = v !== null && typeof v === 'object' ? v : {};
  const origin = BACKSTORIES.some((s) => s.id === src.origin) ? src.origin : 'highschool';
  return {
    name: String(src.name ?? '').slice(0, 40),
    number: cleanNumber(src.number ?? 27),
    keeper: src.keeper === true, // ゴールキーパーとして作るか。服と手袋、能力の見せ方が変わる
    foot: src.foot === 'L' ? 'L' : 'R',
    weak: cleanWeak(src.weak),
    back: cleanBack(src.back), // 自分で決めた背ネーム。空なら名前から自動で決める
    appearance: sanitizeAppearance(src.appearance ?? DEFAULT_APPEARANCE),
    body: sanitizeBody(src.body ?? DEFAULT_BODY),
    origin,
    age: clampAge(origin, src.age),
  };
}

/** ユニフォームに入る背ネーム。自分で決めていなければ名前から。読めない漢字なら空文字 */
const backOf = (draft) => cleanBack(draft.back) || toBackName(cleanName(draft.name));

function randomName(next = Math.random) {
  const pick = (l) => l[Math.floor(next() * l.length)];
  return `${pick(NAMES.family)} ${pick(NAMES.given)}`;
}

/** 名前・背番号・経歴はそのままに、外見と体格だけをおまかせにする */
function randomLook(draft, next = Math.random) {
  const build = BUILDS[Math.floor(next() * BUILDS.length)].id;
  const height = Math.round(HEIGHT.min + 6 + ((next() + next() + next()) / 3) * (HEIGHT.max - HEIGHT.min - 10));
  const r = weightRange(height, build);
  return { ...draft, appearance: randomAppearance(next), body: sanitizeBody({ height, build, weight: Math.round(r.min + next() * (r.max - r.min)) }) };
}

/**
 * 「この選手で決定」で本体に渡す内容。
 * player に足す項目(appearance, body, origin, age, skin, hair)と、初期能力の補正(profile)に分かれている。
 */
function finishDraft(draft) {
  const d = sanitizeDraft(draft);
  const simple = toSimpleLook(d.appearance);
  return {
    name: cleanName(d.name) || '名無しの新人', back: backOf(d), number: d.number, keeper: d.keeper, foot: d.foot, weak: d.weak,
    origin: storyById(d.origin).id, age: d.age, skin: simple.skin, hair: simple.hair,
    appearance: d.appearance, body: d.body,
    profile: rookieProfile({ origin: d.origin, age: d.age, body: d.body, pos: d.keeper ? 'GK' : 'CF' }),
  };
}
Object.assign($out, { cleanName, cleanNumber, backOf });
},

'js/player/preview-kit.js': ($out) => {
Object.assign($out, { createPreviewKit });
// クラブが決まる前に着る、無地に近い見本のユニフォーム。
// 本番のユニフォームは createKitTextures(clubId, 'home') の結果をそのまま model.setKit() に渡す。

const { canDraw } = $use('js/clubpack/kit/glyphs.js');
const { KIT_LAYOUT, letter } = $use('js/clubpack/kit/lettering.js');

/** 筒のUV（u=0が正面、0.5が背中）に合わせて、横幅いっぱいに描く。端をまたぐ絵は両側に描く */
function wrap(c, w, u, draw) {
  for (const shift of [-1, 0, 1]) {
    c.save();
    c.translate((u + shift) * w, 0);
    draw();
    c.restore();
  }
}

/** @param keeper ゴールキーパーの服（フィールドの白に対して、ひと目で違うと分かる色） */
function createPreviewKit(THREE, { number = 27, back = '', keeper = false } = {}) {
  const make = (w, h, paint) => {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    paint(canvas.getContext('2d'), w, h);
    const t = new THREE.CanvasTexture(canvas);
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = THREE.RepeatWrapping;
    t.anisotropy = 4;
    return t;
  };
  const INK = '#15171a';
  const MARK = '#ffe600';
  const BASE = keeper ? '#12b3a0' : '#f5f5f1';

  const shirt = make(1024, 512, (c, w, h) => {
    c.fillStyle = BASE;
    c.fillRect(0, 0, w, h);
    c.fillStyle = INK;
    c.fillRect(0, 0, w, h * KIT_LAYOUT.collar);
    for (const u of [0.25, 0.75]) {
      wrap(c, w, u, () => {
        c.fillStyle = INK;
        c.beginPath(); c.moveTo(-54, h); c.lineTo(-24, h * 0.3); c.lineTo(24, h * 0.3); c.lineTo(54, h); c.fill();
        c.fillStyle = MARK;
        c.beginPath(); c.moveTo(-66, h); c.lineTo(-33, h * 0.3); c.lineTo(-24, h * 0.3); c.lineTo(-54, h); c.fill();
        c.beginPath(); c.moveTo(66, h); c.lineTo(33, h * 0.3); c.lineTo(24, h * 0.3); c.lineTo(54, h); c.fill();
      });
    }
    wrap(c, w, 0, () => letter(c, String(number), 0, h * 0.42, h * 0.13, { fill: INK, stretch: KIT_LAYOUT.stretch }));
    wrap(c, w, 0.5, () => {
      const named = Boolean(back) && canDraw(back);
      letter(c, String(number), 0, h * (named ? KIT_LAYOUT.number : KIT_LAYOUT.alone), h * KIT_LAYOUT.numberHeight, { fill: INK, stretch: KIT_LAYOUT.stretch, spacing: -0.01, maxWidth: w * 0.3 });
      if (named) letter(c, back, 0, h * KIT_LAYOUT.name, h * KIT_LAYOUT.nameHeight, { fill: INK, stretch: KIT_LAYOUT.stretch, spacing: 0.1, maxWidth: w * 0.31 });
    });
  });
  const sleeve = make(128, 128, (c, w, h) => {
    c.fillStyle = BASE;
    c.fillRect(0, 0, w, h);
    c.fillStyle = INK;
    c.fillRect(0, h * 0.9, w, h * 0.1);
    c.fillStyle = MARK;
    c.fillRect(0, h * 0.84, w, h * 0.06);
  });
  const shorts = make(256, 128, (c, w, h) => {
    c.fillStyle = keeper ? BASE : INK;
    c.fillRect(0, 0, w, h);
    if (keeper) { c.fillStyle = INK; for (const u of [0.25, 0.75]) c.fillRect((u - 0.035) * w, 0, w * 0.07, h); }
  });
  const socks = make(64, 256, (c, w, h) => {
    c.fillStyle = BASE;
    c.fillRect(0, 0, w, h);
    c.fillStyle = INK;
    c.fillRect(0, 0, w, h * 0.09);
    c.fillStyle = MARK;
    c.fillRect(0, h * 0.09, w, h * 0.04);
  });
  const all = { shirt, sleeve, shorts, socks };
  return { ...all, colors: { collar: INK }, dispose() { for (const t of Object.values(all)) t.dispose(); } };
}
},

'js/player/framing.js': ($out) => {
Object.assign($out, { fitClear, aimHead, aimBack, placeCamera });
// 顔と髪と背中の文字を、どこからどの大きさで写すか。上半分は選択肢の見本、下半分は、選んでいる項目に合わせて動く舞台のカメラ。
// 位置は「顔の座標」（head-3d.js：横は正面からの角度、縦は目の高さが0・あごのふちが JAW_Y・頭頂が1）で書き、
// 注視点は、組み上がった頭の骨から実際の3D座標を求める（appearance-3d.js の facePoint）。頭の大きさ・身長・輪郭が変わってもずれない。

const { KIT_LAYOUT } = $use('js/clubpack/kit/lettering.js');
const { shirtHeight } = $use('js/player/body-3d.js');
const { JAW_Y, MOUTH_Y } = $use('js/player/head-3d.js');
const { clamp, mix, smooth } = $use('js/player/mesh-kit.js');
const { RIG } = $use('js/player/rig-3d.js');

/** エディットのカメラの縦の画角（度） */
const FOV = 24;

/** 見本画像の縦横比（横÷縦） */
const THUMB_RATIO = 1.32;

/**
 * parts: 写したい所の中心 [[正面からの角度, 高さ], …] の平均を画面の真ん中に置く
 * width: 画面の横いっぱいに写す長さ(m)  yaw: 顔の向き（0=正面、＋で顔の左側を見せる、πで真後ろ）  pitch: 見下ろす角度
 */
const FRAMES = Object.freeze({
  face: { parts: [[0, 0.9], [0, JAW_Y]], width: 0.39, yaw: 0, pitch: 0.02 },
  eyes: { parts: [[-0.38, 0.02], [0.38, 0.02]], width: 0.14, yaw: 0, pitch: 0 },
  brows: { parts: [[-0.38, 0.13], [0.38, 0.13]], width: 0.15, yaw: 0, pitch: 0 },
  nose: { parts: [[0, -0.16], [0.2, -0.16]], width: 0.148, yaw: -0.78, pitch: 0.02 },
  mouth: { parts: [[0, -0.485]], width: 0.128, yaw: 0, pitch: 0 },
  beard: { parts: [[0, -0.52]], width: 0.214, yaw: -0.3, pitch: -0.04 },
  hair: { parts: [[0, 0.98], [Math.PI, 0.1], [0, -0.55]], width: 0.44, yaw: -0.62, pitch: 0.12 },
});
/** 正面からでは違いが分からない髪型は、見せたい所が写る向きから */
const HAIR_FRAMES = Object.freeze({
  bun: { parts: [[Math.PI, 0.5], [0, 0.3], [0, -0.35]], width: 0.47, yaw: -2.02, pitch: 0.1 },
  long: { parts: [[0, 0.95], [Math.PI, -0.4], [0, -0.7]], width: 0.52, yaw: -0.95, pitch: 0.08 },
  slick: { parts: [[0, 0.98], [Math.PI, 0.1], [0, -0.55]], width: 0.44, yaw: -0.95, pitch: 0.16 },
  medium: { parts: [[0, 0.98], [Math.PI, -0.1], [0, -0.55]], width: 0.46, yaw: -0.72, pitch: 0.1 },
  afro: { parts: [[0, 1.12], [Math.PI, 0.2], [0, -0.55]], width: 0.54, yaw: -0.5, pitch: 0.06 },
});

/** @param key 部位（appearance の項目名）  @param id その部位で選ぶ値 */
const frameOf = (key, id) => (key === 'hair' ? HAIR_FRAMES[id] : null) ?? FRAMES[key] ?? FRAMES.face;

// ---- 舞台のカメラ -----------------------------------------------------------

/**
 * 「顔」と「髪」の項目ごとの構図。
 * yaw・pitch: その項目がいちばんよく分かる向き（見本と同じ数え方）
 * close: 寄って写す所。parts の平均を真ん中に置き、size（横, 縦。m）がかならず入る。無い項目は、髪まで入れた頭の全体を写す
 */
const SHOTS = Object.freeze({
  face: { yaw: 0, pitch: 0.02 },
  skin: { yaw: 0.36, pitch: 0.02 },
  eyes: { yaw: 0, pitch: 0, close: { parts: [[-0.38, 0.03], [0.38, 0.03]], size: [0.146, 0.09] } },
  eyeColor: { yaw: 0, pitch: 0, close: { parts: [[-0.38, 0], [0.38, 0]], size: [0.12, 0.06] } },
  brows: { yaw: 0, pitch: 0, close: { parts: [[-0.38, 0.13], [0.38, 0.13]], size: [0.15, 0.09] } },
  nose: { yaw: -0.86, pitch: 0.02, close: { parts: [[0, -0.12], [0.2, -0.12]], size: [0.138, 0.12] } },
  mouth: { yaw: 0, pitch: 0, close: { parts: [[0, MOUTH_Y]], size: [0.118, 0.08] } },
  beard: { yaw: -0.36, pitch: -0.05, close: { parts: [[0, -0.5]], size: [0.21, 0.16] } },
  hair: { yaw: -1.3, pitch: 0.06 },
  hairColor: { yaw: -1.3, pitch: 0.06 },
});

/** 頭の全体を写すときの余白（頭の大きさに対する倍率）。大きさは頭の真ん中で測るので、カメラに近い顔の面が大きめに映るぶんも、ここに入れる */
const AIR = 1.18;

/** 寄っている所が、回されて見えなくなったら、全体へ引く。0=寄ったまま、1=引ききる。真横（1.57）までは、鼻やあごの線が見えるので寄ったまま。yaw は、寄っている所の正面を0とした向き */
const pullBack = (yaw) => smooth(1.7, 2.3, Math.abs(Math.atan2(Math.sin(yaw), Math.cos(yaw))));

/**
 * 写したい大きさ（m）を、ボタンと名札に隠れない所の真ん中へ、ちょうど収める。
 * @param size [横, 縦]（m）  @param view 舞台の [幅, 高さ]（px）  @param cover 右のボタンの列と、下の名札が隠す長さ（px）
 * @returns span=舞台の縦いっぱいに写る長さ（m）、x・y=舞台の真ん中からずらす量（幅・高さに対する割合。右と下が＋）
 */
function fitClear(size, view, { right = 0, bottom = 0 } = {}) {
  const wide = clamp(1 - right / view[0], 0.5, 1);
  const tall = clamp(1 - bottom / view[1], 0.5, 1);
  return { span: Math.max((size[0] / (wide * view[0])) * view[1], size[1] / tall), x: (wide - 1) / 2, y: (tall - 1) / 2 };
}

/**
 * 顔と髪を写すときに、カメラが向かう先。場所も大きさも、いまの姿勢の頭の骨から求めるので、身長・輪郭・髪型が変わってもずれない。
 * @param model appearance-3d.js の選手。向き（group.rotation.y = yaw）と姿勢は、先に決めておく
 * @param o {yaw, moving:走る姿か、GKの構えを見せているか, view:舞台の [幅, 高さ]（px）, cover:隠れる長さ（fitClear と同じ）}
 * @param work 計算に使い回す Vector3 を3つ。答えの at は、その1つめ
 * @returns {{at, span, x, y}} at=注視点（選手の向きを0に戻したときの座標）。ほかは fitClear と同じ
 */
function aimHead(model, { close }, { yaw, moving, view, cover }, [at, part, middle]) {
  const { headBox: { min, max }, group, rig: { head } } = model;
  group.updateWorldMatrix(true, true);
  const scale = part.setFromMatrixScale(head.matrixWorld);
  let size = [Math.max((max.x - min.x) * scale.x, (max.z - min.z) * scale.z) * AIR, (max.y - min.y) * scale.y * AIR]; // 横は、どちらへ回しても入る幅
  head.localToWorld(at.addVectors(min, max).multiplyScalar(0.5));
  const back = close && !moving ? pullBack(yaw) : 1;
  if (back < 1) {
    middle.set(0, 0, 0);
    for (const [th, fy] of close.parts) middle.add(model.facePoint(part, th, fy));
    at.lerp(middle.multiplyScalar(1 / close.parts.length), 1 - back);
    size = size.map((v, i) => mix(close.size[i], v, back));
  }
  return { at: group.worldToLocal(at), ...fitClear(size, view, cover) };
}

/** 背中の、襟から背番号の下のはしまで。at=胴の骨から見た [真ん中の高さ, 前後の位置]、size=写す [横, 縦]（m） */
const PRINT = (() => {
  const { collar, number, numberHeight } = KIT_LAYOUT;
  const [top, bottom] = [shirtHeight(collar), shirtHeight(number + numberHeight / 2)];
  return Object.freeze({ at: [(top + bottom) / 2 - RIG.hips - RIG.spine, -0.12], size: [0.42, (top - bottom) * 1.1] });
})();

/**
 * 背ネームと背番号に寄るときに、カメラが向かう先。背中が見えない向きでは、体の全体を写す。
 * @param whole 体の全体を写すときに向かう先（答えと同じ形）
 * @param o {yaw, view, cover}（aimHead と同じ）  @param at 計算に使う Vector3。答えの at になる
 */
function aimBack(model, whole, { yaw, view, cover }, at) {
  const { group, rig: { torso } } = model;
  group.updateWorldMatrix(true, true);
  const scale = at.setFromMatrixScale(torso.matrixWorld).y;
  const near = fitClear(PRINT.size.map((v) => v * scale), view, cover);
  const back = pullBack(yaw - Math.PI);
  group.worldToLocal(torso.localToWorld(at.set(0, ...PRINT.at))).lerp(whole.at, back);
  return { at, span: mix(near.span, whole.span, back), x: mix(near.x, whole.x, back), y: mix(near.y, whole.y, back) };
}

/** これより近づかない距離（m）。もっと大きく写すときは、画角を狭めて望遠にする。近づいて大きくすると、鼻や口だけがふくらんで見える */
const NEAREST = 0.95;

/**
 * カメラを置く。
 * @param at 注視点 {x, y, z}  @param span 縦に写す長さ（m）  @param pitch 見下ろす角度  @param x,y 注視点を、画面の真ん中からずらす量（fitClear と同じ数え方）  @param view 舞台の [幅, 高さ]（px）
 */
function placeCamera(camera, { at, span, pitch, x = 0, y = 0 }, [w, h]) {
  const dist = Math.max(span / 2 / Math.tan((FOV * Math.PI) / 360), NEAREST);
  camera.fov = (Math.atan(span / 2 / dist) * 360) / Math.PI;
  camera.aspect = w / h;
  camera.position.set(at.x, at.y + Math.sin(pitch) * dist, at.z + Math.cos(pitch) * dist);
  camera.lookAt(at.x, at.y, at.z);
  camera.setViewOffset(w, h, -x * w, -y * h, w, h); // ここで、画角と縦横比も反映される
}
Object.assign($out, { FOV, THUMB_RATIO, frameOf, SHOTS });
},

'js/player/preview-stage.js': ($out) => {
Object.assign($out, { createStage });
// エディット画面の3D舞台。光、カメラ、指での回転、選択肢の見本画像を受け持つ。
const { createPlayerModel } = $use('js/player/appearance-3d.js');
const { strideRate } = $use('js/core/gait.js');
const { clamp, mix } = $use('js/player/mesh-kit.js');
const { FOV, SHOTS, aimBack, aimHead, frameOf, placeCamera } = $use('js/player/framing.js');
const { Motion, REST } = $use('js/player/motion.js');
const { lookOf } = $use('js/view3d/look.js');
const { closeRenderer, cutTies, letGo, lightScene, openRenderer, watchLoss } = $use('js/view3d/render-kit.js');

/** 体を写す構図。y=注視点の高さ(m)、span=縦に写す長さ(m)、x=選手を右へずらす量（画面幅に対する割合）。wide=舞台が横長になったときに足すずらし量。顔と髪の構図は framing.js の SHOTS */
const VIEWS = Object.freeze({
  full: { y: (h) => h * 0.49, span: (h) => h * 1.14, x: 0.07, wide: 0.18 },
  // 体格を選ぶときは、カメラを身長に合わせず固定する。高さの線と比べて、背の違いがそのまま見える
  body: { y: () => 1.01, span: () => 2.26, x: 0.07, wide: 0.18 },
  bust: { y: (h) => h * 0.8, span: (h) => h * 0.56, x: 0.05, wide: 0.16 },
});
const STAND = Object.freeze({ yaw: 0.42, pitch: 0.02 }); // 体を写すときの、はじめの向き
const FRONT = 0.25; // 体を写しているときの「正面」。少し斜めのほうが、立ち姿が映える
const TURN = 0.0095;
const SHOW = Object.freeze({ kind: 'show', t: 0, side: 1 }); // 立ち姿（motion.js）

/** 身長の目盛り。選手の軸の位置に立てた線なので、頭のてっぺんの高さと正しく比べられる */
function createRuler(THREE) {
  const [low, high] = [155, 205];
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 512;
  const c = canvas.getContext('2d');
  const y = (cm) => ((high - cm) / (high - low)) * canvas.height;
  const draw = () => {
    c.clearRect(0, 0, canvas.width, canvas.height);
    c.fillStyle = '#ffffff';
    c.font = 'italic 800 100px "Barlow Condensed", "Zen Kaku Gothic New", sans-serif';
    c.textBaseline = 'middle';
    for (let cm = 160; cm <= 200; cm += 10) {
      const named = cm % 20 === 0;
      c.globalAlpha = 0.9;
      if (named) c.fillText(String(cm), 8, y(cm) + 6);
      c.globalAlpha = named ? 0.5 : 0.22;
      c.fillRect(170, y(cm) - 3, canvas.width - 170, 6);
    }
  };
  draw();
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, (high - low) / 100), new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false, toneMapped: false }));
  mesh.position.set(-0.08, (high + low) / 200, 0);
  mesh.visible = false;
  document.fonts?.load('italic 800 100px "Barlow Condensed"', '0').then(() => { draw(); map.needsUpdate = true; }, () => {});
  return { mesh, dispose() { mesh.geometry.dispose(); mesh.material.dispose(); map.dispose(); } };
}

/** 足もとの光だまり。舞台の床があるように見せる */
function lightPool(THREE) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const c = canvas.getContext('2d');
  const g = c.createRadialGradient(128, 128, 6, 128, 128, 126);
  g.addColorStop(0, 'rgba(186,212,255,.62)'); g.addColorStop(0.42, 'rgba(140,178,240,.34)'); g.addColorStop(0.78, 'rgba(110,150,220,.1)'); g.addColorStop(1, 'rgba(110,150,220,0)');
  c.fillStyle = g; c.fillRect(0, 0, 256, 256);
  c.strokeStyle = 'rgba(214,230,255,.5)'; c.lineWidth = 1.6;
  c.beginPath(); c.arc(128, 128, 84, 0, 7); c.stroke();
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2.7, 2.7), new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false, toneMapped: false }));
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = -0.004;
  mesh.renderOrder = -1;
  return { mesh, dispose() { mesh.geometry.dispose(); mesh.material.dispose(); map.dispose(); } };
}

function light(THREE, scene) {
  scene.add(new THREE.HemisphereLight('#ffffff', '#80838c', 0.82));
  const key = new THREE.DirectionalLight('#fff6e8', 2.9);
  key.position.set(1.5, 3.3, 3);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  Object.assign(key.shadow.camera, { near: 0.5, far: 8 });
  key.shadow.bias = -0.0005;
  // 後ろの左右から、輪郭を縁どる。片側は冷たく強く、反対側は暖かく弱く
  const rim = new THREE.DirectionalLight('#dfeaff', 2.6);
  rim.position.set(-2.4, 2.3, -2.2);
  const warm = new THREE.DirectionalLight('#ffe2c4', 1.1);
  warm.position.set(2.6, 1.6, -2.4);
  scene.add(key, key.target, rim, warm);

  let seen = '';
  /**
   * 影を落とす範囲を、画面に写っている所に合わせる。全身のままの範囲で顔に寄ると、影の絵の画素が大きく見えて、首に落ちるあごの影が階段状になる
   * @param y 画面の真ん中の高さ  @param span 画面の縦に写る長さ（m）
   */
  const focus = (y, span) => {
    const r = Math.round(clamp(span * 0.62, 0.3, 1.2) * 50) / 50; // 刻んで動かし、呼吸でゆれるたびに影がちらつかないようにする
    const at = r === 1.2 ? 1 : Math.round(y * 25) / 25;
    if (seen === `${r}|${at}`) return;
    seen = `${r}|${at}`;
    Object.assign(key.shadow.camera, { left: -r, right: r, top: r, bottom: -r });
    key.shadow.camera.updateProjectionMatrix();
    key.shadow.normalBias = 0.004 + 0.0135 * r;
    key.target.position.set(0, at, 0);
    key.position.set(1.5, at + 2.3, 3);
  };
  focus(1, 2);
  return focus;
}

/**
 * @param host 舞台を入れる要素。大きさの変化に自動で合わせる
 * @param shift 左下の名札をよけて選手を右へ寄せる強さ。0なら中央
 * @param cover 舞台の上に重なるボタンと名札が隠す長さ {right, bottom}（px）を返す関数。顔と髪は、隠れない所の真ん中に写す
 * @returns 舞台。使い終わったら dispose() を呼ぶ
 */
function createStage(THREE, { host, appearance, body, kit, keeper = false, onSpin, shift = 1, cover = () => ({}) }) {
  const renderer = openRenderer({ alpha: true, exposure: 1 });
  renderer.setClearColor(0x000000, 0);
  const el = renderer.domElement;
  el.classList.add('stage-canvas');
  el.setAttribute('role', 'img');
  el.setAttribute('aria-label', '選手の3Dプレビュー。左右になぞると回転します');
  host.append(el);

  const scene = new THREE.Scene();
  const focusShadow = light(THREE, scene);
  const daylight = lookOf({ time: 'day', div: 1, rain: false });
  const env = lightScene(renderer, scene, daylight, { size: 128 });
  const floor = new THREE.Mesh(new THREE.CircleGeometry(1.6, 48), new THREE.ShadowMaterial({ opacity: 0.3 }));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);
  const pool = lightPool(THREE);
  scene.add(pool.mesh);
  const ruler = createRuler(THREE);
  scene.add(ruler.mesh);
  const model = createPlayerModel(THREE, { appearance, body, kit, keeper });
  scene.add(model.group);
  const motion = new Motion({ seed: 3 }); // 試合と同じ動き
  let stride = 0;
  const camera = new THREE.PerspectiveCamera(FOV, 1, 0.05, 30);
  const work = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const point = new THREE.Vector3();

  let view = 'full';
  let lettering = false; // 背ネームを打っている間、背中の文字に寄るか
  let now = null; // いまのカメラ。at=注視点（選手の向きを0に戻したときの座標）、span=縦に写す長さ、x・y=画面の真ん中からのずれ
  let yaw = STAND.yaw;
  let spin = 0;
  let home = null; // 自動で向けている先 {yaw, pitch}。指でなぞるか、着いたら消える
  let tilt = STAND.pitch;
  let moving = false; // 走る姿（GKは構える姿）を見せているか
  let gk = keeper;
  let size = [0, 0];
  let frame = 0;
  let last = 0;
  let clock = 0;
  let alive = true;
  let hidden = {};
  const calm = Boolean(globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches); // 「動きを減らす」なら、カメラを滑らせず、すぐに切り替える

  // ---- 指での回転 ---------------------------------------------------------

  let finger = null;
  const down = (e) => {
    if (finger || (e.pointerType === 'mouse' && e.button !== 0)) return;
    finger = { id: e.pointerId, x: e.clientX, y: e.clientY, t: e.timeStamp };
    spin = 0;
    home = null;
    try { el.setPointerCapture(e.pointerId); } catch { /* つかめなくても動きは読める */ }
  };
  const move = (e) => {
    if (!finger || e.pointerId !== finger.id) return;
    const dx = e.clientX - finger.x;
    const dy = e.clientY - finger.y;
    const dt = Math.max(1, e.timeStamp - finger.t);
    yaw += dx * TURN;
    tilt = clamp(tilt + dy * 0.0028, -0.22, 0.5);
    spin = mix(spin, (dx * TURN) / dt, 0.5);
    finger = { id: finger.id, x: e.clientX, y: e.clientY, t: e.timeStamp };
    if (dx) onSpin?.();
  };
  const up = (e) => {
    if (!finger || e.pointerId !== finger.id) return;
    if (e.timeStamp - finger.t > 90) spin = 0;
    finger = null;
  };
  el.addEventListener('pointerdown', down);
  el.addEventListener('pointermove', move);
  for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) el.addEventListener(t, up);

  // ---- 描画 ---------------------------------------------------------------

  function resize() {
    const w = Math.max(1, Math.round(host.clientWidth));
    const h = Math.max(1, Math.round(host.clientHeight));
    if (w === size[0] && h === size[1]) return;
    size = [w, h];
    renderer.setPixelRatio(Math.min(2, globalThis.devicePixelRatio || 1));
    renderer.setSize(w, h, false);
    hidden = cover();
  }

  /** 体を写すときに、カメラが向かう先 */
  function bodyGoal({ y, span, x, wide }) {
    const [w, h] = size;
    const tall = span(model.height);
    return { at: work[0].set(0, y(model.height), 0), span: Math.max(tall, (tall * 0.72 * h) / w), x: (x + wide * clamp(0.94 - h / w, 0, 0.45)) * shift, y: 0 }; // 横が狭い画面では、肩幅が切れない距離まで下がる
  }

  function draw(dt) {
    clock += dt;
    const k = calm ? 1 : 1 - Math.exp(-dt * 7);
    if (home) {
      yaw = mix(yaw, home.yaw, k);
      tilt = mix(tilt, home.pitch, k);
      if (Math.abs(yaw - home.yaw) < 0.002 && Math.abs(tilt - home.pitch) < 0.002) home = null;
    } else if (!finger) {
      yaw += spin * dt * 1000;
      spin *= Math.exp(-dt * 3.2);
    }
    const running = moving && !gk;
    const speed = running ? 5.8 : 0;
    stride += strideRate(speed) * dt;
    model.move(motion.step({ ...REST, speed, stride, look: running ? 0 : Math.sin(clock * 0.4) * 0.12, act: moving ? null : SHOW, ready: moving && gk ? 1 : 0 }, dt));
    model.group.rotation.y = yaw;
    let goal = SHOTS[view] ? aimHead(model, SHOTS[view], { yaw, moving, view: size, cover: hidden }, work) : bodyGoal(VIEWS[view]);
    if (lettering) goal = aimBack(model, goal, { yaw, view: size, cover: hidden }, work[1]);
    if (!now) now = { ...goal, at: goal.at.clone() };
    now.at.lerp(goal.at, k); // 場所と広さを同じ割合で近づけると、全身から目もとまで寄る途中でも、顔が画面から出ない
    now.span = mix(now.span, goal.span, k);
    now.x = mix(now.x, goal.x, k);
    now.y = mix(now.y, goal.y, k);
    placeCamera(camera, { ...now, at: model.group.localToWorld(point.copy(now.at)), pitch: tilt }, size);
    focusShadow(now.at.y, now.span);
    renderer.render(scene, camera);
  }

  function loop(t) {
    if (!alive) return;
    frame = requestAnimationFrame(loop);
    const dt = clamp((t - (last || t)) / 1000, 0, 0.05);
    last = t;
    if (document.hidden || !host.isConnected) return;
    resize();
    nextThumb();
    draw(dt);
  }

  // ---- 選択肢の見本 --------------------------------------------------------
  // 同じ描画先のすみに小さく描いて写し取り、直後に本番を描き直す。別のWebGLを開かないので軽い。

  let thumbs = [];
  let mini = null;

  /** 見本用の選手と、その光。体は初期の体格のまま、頭だけを差し替える */
  function openMini(appearance) {
    const s = new THREE.Scene();
    light(THREE, s);
    s.environment = env.texture; s.environmentIntensity = daylight.env;
    const m = createPlayerModel(THREE, { appearance, body, shadows: false });
    m.move(new Motion().step(REST, 0));
    s.add(m.group);
    return { scene: s, model: m, camera: new THREE.PerspectiveCamera(FOV, 1, 0.05, 30), target: new THREE.Vector3() };
  }

  /** 部位の中心へカメラを向ける。選手を回してから、その部位が実際にある場所を求め、まっすぐ正対して写す */
  function frameMini(frame, aspect) {
    const { model: m, camera: cam, target } = mini;
    m.group.rotation.y = frame.yaw;
    target.set(0, 0, 0);
    for (const [th, fy] of frame.parts) target.add(m.facePoint(point, th, fy));
    target.multiplyScalar(1 / frame.parts.length);
    const dist = frame.width / aspect / 2 / Math.tan((FOV * Math.PI) / 360);
    cam.aspect = aspect;
    cam.updateProjectionMatrix();
    cam.position.set(target.x, target.y + Math.sin(frame.pitch) * dist, target.z + Math.cos(frame.pitch) * dist);
    cam.lookAt(target);
  }

  function nextThumb() {
    if (gpu.lost) return;
    const job = thumbs.shift();
    if (!job) return;
    mini ??= openMini(job.appearance);
    const { canvas } = job;
    // 描画先が見本より小さい画面では、縦横比を保ったまま小さく描いて引きのばす
    const fit = Math.min(1, el.width / canvas.width, el.height / canvas.height);
    const [w, h] = [Math.floor(canvas.width * fit), Math.floor(canvas.height * fit)];
    const ratio = renderer.getPixelRatio();
    mini.model.setAppearance(job.appearance);
    frameMini(frameOf(job.key, job.appearance[job.key]), canvas.width / canvas.height);
    renderer.setViewport(0, 0, w / ratio, h / ratio);
    renderer.setScissor(0, 0, w / ratio, h / ratio);
    renderer.setScissorTest(true);
    renderer.clear();
    renderer.render(mini.scene, mini.camera);
    const c = canvas.getContext('2d');
    c.clearRect(0, 0, canvas.width, canvas.height);
    c.drawImage(el, 0, el.height - h, w, h, 0, 0, canvas.width, canvas.height);
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, size[0], size[1]);
    canvas.classList.add('ready');
  }

  const gpu = watchLoss(el, {
    gone: () => letGo(renderer, mini ? [scene, mini.scene] : [scene], [env]),
    back: () => { env.renew(); if (mini) mini.scene.environment = env.texture; },
  });
  frame = requestAnimationFrame(loop);

  /** 向きを変える。いちばん近い回り方を選ぶ */
  const turn = (to, pitch) => { spin = 0; home = { yaw: to + Math.round((yaw - to) / (Math.PI * 2)) * Math.PI * 2, pitch }; };

  return {
    model,
    /** 選んでいる項目に、カメラを合わせる。同じ項目のままなら、指で回した向きを変えない。next: full / body / bust か、顔と髪の部位（SHOTS） */
    show(next) {
      lettering = false;
      if (next === view || !(VIEWS[next] || SHOTS[next])) return;
      view = next;
      ruler.mesh.visible = next === 'body';
      hidden = cover();
      const { yaw: to, pitch } = SHOTS[next] ?? STAND;
      turn(to, pitch);
    },
    setMoving(on) { moving = Boolean(on); },
    setKeeper(on) { gk = Boolean(on); model.setKeeper(gk); },
    /** 正面か、決めた向きを見せる */
    face(angle = SHOTS[view] ? 0 : FRONT) { turn(angle, STAND.pitch); },
    /** 背ネームを打っている間だけ、背中を向けて文字に寄る。終えると、向きはそのままで元の構図へ戻る */
    setLettering(on) {
      lettering = Boolean(on);
      if (!lettering) return;
      hidden = cover();
      turn(Math.PI, STAND.pitch);
    },
    get yaw() { return yaw; },
    /** 見本の予約。前の予約は取り消す。jobs: [{canvas, appearance, key:部位}] */
    setThumbs(jobs) { thumbs = [...jobs]; },
    dispose() {
      alive = false;
      cancelAnimationFrame(frame);
      thumbs = [];
      gpu.stop();
      cutTies(renderer, scene);
      model.dispose();
      mini?.model.dispose();
      ruler.dispose();
      env.dispose();
      pool.dispose();
      floor.geometry.dispose();
      floor.material.dispose();
      closeRenderer(renderer);
      el.remove();
    },
  };
}
},

'js/player/creator.js': ($out) => {
Object.assign($out, { mountCreator });
// 選手エディット画面。名前・顔・髪・体格・経歴を選び、3Dの選手へその場で反映する。
//
//   const creator = mountCreator(rootElement, { THREE, initial, makeKit, onDone, onBack });
//   creator.dispose();   // 画面を離れるとき
//
//   makeKit({ number, back })  服を返す関数（back は背ネーム。A〜Z の大文字）。createKitTextures() の結果をそのまま返せばよい。省略すると見本の服
//   onDone(result)             profile.js の finishDraft() の結果が渡る
const { BEARDS, BROWS, BUILDS, EYES, EYE_COLORS, FACES, HAIRS, HAIR_COLORS, HEIGHT, MOUTHS, NOSES, SKINS, bodyEffect, changeBody, keeperBodyEffect, weightRange } = $use('js/player/appearance-data.js');
const { BACKSTORIES, ageLabel, growthAt, nameOf, rookieProfile, storyById } = $use('js/player/backstory.js');
const { backOf, cleanName, finishDraft, randomLook, randomName, sanitizeDraft } = $use('js/player/profile.js');
const { ACC_COST, ACC_NAMES, footName, otherFoot } = $use('js/data/feet.js');
const { statsOf } = $use('js/data/positions.js');
const { BACK_MAX, cleanBack, kanaToRomaji, toBackName, withInitial } = $use('js/data/romaji.js');
const { createPreviewKit } = $use('js/player/preview-kit.js');
const { createStage } = $use('js/player/preview-stage.js');
const { THUMB_RATIO } = $use('js/player/framing.js');
const { h, once, phrases, segment, slider, svg } = $use('js/ui/broadcast.js');

// view: 3Dの写し方。顔と髪は、選んでいる部位ごとに変わる（framing.js の SHOTS）
const TABS = Object.freeze([
  { id: 'base', name: '基本', view: 'full' },
  { id: 'face', name: '顔', view: null },
  { id: 'hair', name: '髪', view: null },
  { id: 'body', name: '体格', view: 'body' },
  { id: 'story', name: '経歴', view: 'bust' },
]);

// kind: shape=3Dの見本つき / color=色の札。見本をどこから写すかは framing.js
const FACE_PARTS = Object.freeze([
  { key: 'face', name: '輪郭', items: FACES, kind: 'shape' },
  { key: 'skin', name: '肌', items: SKINS.map((c, i) => ({ id: c, name: `肌の色 ${i + 1}` })), kind: 'color' },
  { key: 'eyes', name: '目', items: EYES, kind: 'shape' },
  { key: 'eyeColor', name: '瞳', items: EYE_COLORS, kind: 'color' },
  { key: 'brows', name: '眉', items: BROWS, kind: 'shape' },
  { key: 'nose', name: '鼻', items: NOSES, kind: 'shape' },
  { key: 'mouth', name: '口', items: MOUTHS, kind: 'shape' },
  { key: 'beard', name: 'ヒゲ', items: BEARDS, kind: 'shape' },
]);
const HAIR_PARTS = Object.freeze([
  { key: 'hair', name: '髪型', items: HAIRS, kind: 'shape' },
  { key: 'hairColor', name: '髪色', items: HAIR_COLORS, kind: 'color' },
]);

/** 見本画像の画素数。3列に並べて、画素の細かい端末でもにじまない大きさ */
const THUMB = Object.freeze({ width: 264, height: Math.round(264 / THUMB_RATIO) });

const BODY_BARS = Object.freeze([['spd', 'スピード'], ['dri', 'ドリブル'], ['sta', 'スタミナ'], ['phy', 'フィジカル'], ['def', '守備'], ['head', 'ヘディング']]);
const KEEPER_BARS = Object.freeze(['sav', 'ref', 'air', 'one', 'kic', 'spd'].map((k) => [k, nameOf(k)]));
const NUMBERS = Object.freeze({ field: 27, keeper: 1 }); // はじめに入れておく背番号
const signed = (v) => (v > 0 ? `+${v}` : v < 0 ? `−${Math.abs(v)}` : '±0');

function mountCreator(root, { THREE, initial = null, makeKit = null, onDone = () => {}, onBack = null, onChange = null } = {}) {
  let draft = sanitizeDraft(initial ?? { name: '', number: 27 });
  let tab = 'base';
  let kit = null;
  let kitTimer = 0;
  let alive = true;
  const part = { face: 'face', hair: 'hair' };

  // ---- 枠組み -------------------------------------------------------------

  const stageHost = h('div.cr-stage-view');
  const plateNumber = h('b.cr-plate-number');
  const plateName = h('span.cr-plate-name');
  const plateBody = h('span.cr-plate-body');
  const ghost = h('div.cr-ghost', { 'aria-hidden': 'true' });
  const hint = h('p.cr-hint', { 'aria-hidden': 'true' }, 'なぞって回転');
  const panel = h('section.cr-panel', { id: 'cr-panel', role: 'tabpanel' });
  const tabs = h('nav.cr-tabs', { role: 'tablist', 'aria-label': 'エディットの項目' });
  const doneBtn = h('button.bc-cta', { type: 'button', onclick: once(() => { onDone(finishDraft(draft)); }) }, h('span', 'この選手で決定'));
  const poseBtn = h('button.cr-tool', { type: 'button', 'aria-pressed': 'false', onclick: () => {
    const on = poseBtn.getAttribute('aria-pressed') !== 'true';
    poseBtn.setAttribute('aria-pressed', String(on));
    stage?.setMoving(on);
  } }, h('span', '走る'));
  const frontBtn = h('button.cr-tool', { type: 'button', onclick: () => stage?.face() }, h('span', '正面'));
  const diceBtn = h('button.cr-tool', { type: 'button', 'aria-label': '見た目をおまかせ', onclick: () => { draft = randomLook(draft); refreshAll(); } }, h('span', 'おまかせ'));

  const tools = h('div.cr-tools', frontBtn, poseBtn, diceBtn);
  const plate = h('div.cr-plate', plateNumber, h('span.cr-plate-text', plateName, plateBody));
  const el = h('main.bc.cr',
    h('header.bc-head',
      onBack ? h('button.bc-back', { type: 'button', 'aria-label': '戻る', onclick: once(() => onBack()) }) : null,
      h('h1', h('span', '選手エディット'))),
    h('div.cr-stage', ghost, stageHost,
      tools, hint, plate),
    tabs, panel, h('footer.bc-foot', doneBtn));
  root.replaceChildren(el);

  let stage = null;
  try {
    stage = createStage(THREE, { host: stageHost, appearance: draft.appearance, body: draft.body, keeper: draft.keeper, onSpin: () => hint.classList.add('off'), cover: () => ({ right: stageHost.clientWidth - tools.offsetLeft, bottom: stageHost.clientHeight - plate.offsetTop }) });
  } catch (err) {
    console.warn('[creator] 3D unavailable:', err?.message);
    stageHost.append(h('p.cr-no3d', phrases('この端末では|3D表示が使えません。|選んだ内容は|そのまま反映されます。')));
  }

  // ---- 反映 ---------------------------------------------------------------

  function drawPlate() {
    const name = cleanName(draft.name);
    plateNumber.textContent = draft.number;
    ghost.textContent = draft.number;
    const back = backOf(draft);
    plateName.textContent = name || '名前未入力';
    plateName.classList.toggle('empty', !name);
    plateBody.textContent = `${draft.age}歳　${draft.body.height}cm　${draft.body.weight}kg`;
    doneBtn.disabled = !name || !back;
    doneBtn.firstChild.textContent = !name ? '名前を入れてください' : !back ? '背ネームを入れてください' : 'この選手で決定';
  }

  function drawKit() {
    if (!alive || !stage) return;
    const opts = { number: draft.number, back: backOf(draft) };
    const next = makeKit ? makeKit(opts) : createPreviewKit(THREE, { ...opts, keeper: draft.keeper });
    stage.model.setKit(next);
    kit?.dispose?.();
    kit = next;
  }

  /** フィールドの選手か、ゴールキーパーか。服・手袋・構えを切り替える */
  function drawRole() {
    stage?.setKeeper(draft.keeper);
    poseBtn.firstChild.textContent = draft.keeper ? '構える' : '走る';
    drawKit();
  }

  /** 名前や番号は続けて変わるので、少し待ってから服を描き直す */
  function kitSoon() { clearTimeout(kitTimer); kitTimer = setTimeout(drawKit, 160); }

  function changed({ look = false, body = false, shirt = false } = {}) {
    if (look) stage?.model.setAppearance(draft.appearance);
    if (body) stage?.model.setBody(draft.body);
    if (shirt) kitSoon();
    drawPlate();
    onChange?.(finishDraft(draft));
  }

  function refreshAll() {
    changed({ look: true, body: true });
    drawPanel();
  }

  // ---- タブ ---------------------------------------------------------------

  function drawTabs() {
    tabs.replaceChildren(...TABS.map((t) => h('button.cr-tab', {
      type: 'button', role: 'tab', id: `cr-tab-${t.id}`, 'aria-selected': t.id === tab ? 'true' : 'false', 'aria-controls': 'cr-panel', class: t.id === tab ? 'on' : '',
      onclick: () => { if (t.id !== tab) { tab = t.id; drawTabs(); drawPanel(); } },
    }, h('span', t.name))));
  }

  function drawPanel() {
    el.dataset.tab = tab;
    stage?.setThumbs([]);
    stage?.show(TABS.find((t) => t.id === tab).view ?? part[tab]);
    panel.setAttribute('aria-labelledby', `cr-tab-${tab}`);
    panel.replaceChildren(...{ base: basePanel, face: () => partsPanel('face', FACE_PARTS), hair: () => partsPanel('hair', HAIR_PARTS), body: bodyPanel, story: storyPanel }[tab]());
    panel.scrollTop = 0;
  }

  /** 背ネームの欄。名前から自動で決まり、書き換えたときだけ、その綴りを優先する */
  function backField() {
    const auto = () => toBackName(cleanName(draft.name));
    const input = h('input.cr-back', {
      id: 'cr-back', type: 'text', maxlength: BACK_MAX, placeholder: 'ローマ字', autocomplete: 'off', autocapitalize: 'characters', autocorrect: 'off', spellcheck: 'false', inputmode: 'latin', enterkeyhint: 'done',
      onfocus: () => stage?.setLettering(true), // 背中の文字に寄って、仕上がりを確かめながら打てるようにする
      oninput: () => { draft.back = cleanBack(input.value) || cleanBack(kanaToRomaji(input.value)); changed({ shirt: true }); }, // かなで打っても、ローマ字に直す
      onkeydown: (e) => { if (e.key === 'Enter' && !e.isComposing) input.blur(); },
      onblur: () => { stage?.setLettering(false); if (draft.back === auto()) draft.back = ''; show(); },
    });
    const chip = h('button.bc-chip', { type: 'button', onclick: () => {
      const plain = auto();
      const long = withInitial(cleanName(draft.name), plain);
      draft.back = backOf(draft) === long ? '' : long;
      stage?.face(Math.PI);
      show();
      changed({ shirt: true });
    } }, h('span'));
    const show = () => {
      const now = backOf(draft);
      const long = withInitial(cleanName(draft.name), auto());
      input.value = now;
      chip.disabled = !long;
      chip.firstChild.textContent = `頭文字 ${long ? long.slice(0, 2) : 'A.'}`;
      chip.setAttribute('aria-label', '名の頭文字をつける');
      chip.setAttribute('aria-pressed', String(Boolean(long) && now === long));
      chip.classList.toggle('on', Boolean(long) && now === long);
    };
    show();
    return { show, el: h('div.cr-row', h('label', { for: 'cr-back' }, '背ネーム'), h('div.cr-name-row', input, chip)) };
  }

  function basePanel() {
    const back = backField();
    const named = () => { back.show(); changed({ shirt: true }); };
    const input = h('input', {
      id: 'cr-name', type: 'text', maxlength: 20, placeholder: '例：山田 太郎', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', enterkeyhint: 'done', value: draft.name,
      oninput: () => { draft.name = input.value; draft.back = ''; named(); },
      onkeydown: (e) => { if (e.key === 'Enter' && !e.isComposing) input.blur(); },
      onblur: () => { draft.name = cleanName(input.value); input.value = draft.name; named(); },
    });
    const number = h('output.cr-number', { for: 'cr-number-row' }, draft.number);
    const turn = (d, text, name) => h('button.bc-step', { type: 'button', 'aria-label': name, onclick: () => { draft.number = ((draft.number - 1 + d + 99) % 99) + 1; number.textContent = draft.number; changed({ shirt: true }); } }, h('span', text));
    const role = (keeper) => {
      draft.keeper = keeper;
      const [was, now] = keeper ? [NUMBERS.field, NUMBERS.keeper] : [NUMBERS.keeper, NUMBERS.field];
      if (draft.number === was) { draft.number = now; number.textContent = now; } // 自分で選んだ番号は変えない
      drawRole();
      tell();
      changed();
    };
    const note = h('p.cr-note');
    const level = () => Math.min(3, Math.floor(draft.weak.acc));
    const tell = () => {
      const cost = ACC_COST[level()];
      const foot = footName(otherFoot(draft.foot));
      const what = draft.keeper ? 'キック' : 'シュートとパス';
      note.replaceChildren(...phrases(`${foot}で蹴る精度。|${cost < 0 ? `そのぶん、${what}は|${-cost}低く始まる。` : cost > 0 ? `そのぶん、${what}は|${cost}高く始まる。` : '練習と試合で|伸びていく。'}`));
    };
    tell();
    return [h('div.cr-scroll.cr-base',
      h('div.cr-row', h('span.cr-label', '役割'), segment([[false, 'フィールド'], [true, 'ゴールキーパー']], draft.keeper, role, '役割')),
      h('div.cr-row', h('label', { for: 'cr-name' }, '登録名'),
        h('div.cr-name-row', input, h('button.bc-chip', { type: 'button', onclick: () => { draft.name = randomName(); draft.back = ''; input.value = draft.name; named(); } }, h('span', 'おまかせ')))),
      back.el,
      h('div.cr-row', h('span.cr-label', '背番号'),
        h('div.cr-number-row', { id: 'cr-number-row' }, turn(-10, '−10', '10減らす'), turn(-1, '−1', '1減らす'), number, turn(1, '＋1', '1増やす'), turn(10, '＋10', '10増やす'))),
      h('div.cr-row', h('span.cr-label', '利き足'), segment([['L', '左足'], ['R', '右足']], draft.foot, (v) => { draft.foot = v; tell(); changed(); }, '利き足')),
      h('div.cr-row', h('span.cr-label', '逆足'), segment([1, 2, 3].map((n) => [n, ACC_NAMES[n]]), level(), (v) => { draft.weak = { ...draft.weak, acc: v }; tell(); changed(); }, '逆足の精度')),
      note)];
  }

  function partsPanel(group, list) {
    const now = list.find((p) => p.key === part[group]);
    const isColor = now.kind === 'color';
    const picker = h('div.cr-parts', { role: 'tablist', 'aria-label': '部位' }, list.map((p) => h('button.cr-part', {
      type: 'button', role: 'tab', 'aria-selected': p === now ? 'true' : 'false', class: p === now ? 'on' : '',
      onclick: () => { if (p !== now) { part[group] = p.key; const x = picker.scrollLeft; drawPanel(); panel.querySelector('.cr-parts').scrollLeft = x; } },
    }, h('span', p.name))));
    const jobs = [];
    const cells = now.items.map((item, i) => {
      const value = isColor ? i : item.id;
      const on = draft.appearance[now.key] === value;
      let face;
      if (isColor) face = h('i.cr-swatch', { style: { '--swatch': item.id } });
      else {
        face = h('canvas.cr-thumb', { ...THUMB, 'aria-hidden': 'true' });
        const a = { ...draft.appearance, [now.key]: value };
        // 前髪や横髪で隠れないように、目元と輪郭の見本は短い髪で描く
        if (['eyes', 'brows', 'face'].includes(now.key)) a.hair = 'buzz';
        jobs.push({ canvas: face, appearance: a, key: now.key });
      }
      return h('button.cr-option', {
        type: 'button', role: 'radio', 'aria-checked': on ? 'true' : 'false', 'aria-label': item.name, class: on ? 'on' : '',
        onclick: (e) => {
          draft.appearance = { ...draft.appearance, [now.key]: value };
          for (const b of grid.children) { const me = b === e.currentTarget; b.classList.toggle('on', me); b.setAttribute('aria-checked', String(me)); }
          changed({ look: true });
        },
      }, face, isColor && now.key === 'skin' ? null : h('span.cr-option-name', item.name));
    });
    const grid = h('div.cr-grid', { role: 'radiogroup', 'aria-label': now.name, class: isColor ? 'colors' : '' }, cells);
    stage?.setThumbs(jobs);
    return [picker, h('div.cr-scroll', grid)];
  }

  function bodyPanel() {
    const bars = h('dl.cr-bars');
    const drawBars = () => {
      const e = bodyEffect(draft.body);
      const own = draft.keeper ? keeperBodyEffect(draft.body) : null;
      bars.replaceChildren(...(own ? KEEPER_BARS : BODY_BARS).map(([k, name]) => {
        const v = own ? own[k] : k === 'head' ? Math.round(e.head * 32) : e.bonus[k];
        const w = Math.min(50, (Math.abs(v) / 6) * 50);
        return h('div', { class: v > 0 ? 'up' : v < 0 ? 'down' : '' }, h('dt', name), h('dd', signed(v)), h('i.cr-bar', { 'aria-hidden': 'true' }, h('b', { style: { left: `${v >= 0 ? 50 : 50 - w}%`, width: `${w}%` } })));
      }));
    };
    const range = () => weightRange(draft.body.height, draft.body.build);
    const apply = (change) => {
      draft.body = changeBody(draft.body, change);
      const r = range();
      weight.set(draft.body.weight, r.min, r.max);
      changed({ body: true });
      drawBars();
    };
    const height = slider({ id: 'cr-height', label: '身長', unit: 'cm', min: HEIGHT.min, max: HEIGHT.max, value: draft.body.height, onInput: (v) => apply({ height: v }) });
    const weight = slider({ id: 'cr-weight', label: '体重', unit: 'kg', min: range().min, max: range().max, value: draft.body.weight, onInput: (v) => apply({ weight: v }) });
    drawBars();
    return [
      h('div.cr-scroll.cr-body-scroll',
        h('div.cr-field.inline', h('span.cr-label', '体型'), segment(BUILDS.map((b) => [b.id, b.name]), draft.body.build, (v) => apply({ build: v }), '体型')),
        height, weight,
        h('h2.cr-sub', '体格で変わる能力'), bars),
    ];
  }

  function storyPanel() {
    const list = h('div.cr-stories', { role: 'radiogroup', 'aria-label': 'ここまでの道' });
    const draw = (focus) => {
      list.replaceChildren(...BACKSTORIES.map((s) => {
        const on = s.id === draft.origin;
        return h('div.cr-story', { class: on ? 'on' : '' },
          h('button.cr-story-head', {
            type: 'button', role: 'radio', 'aria-checked': on ? 'true' : 'false',
            onclick: () => { if (!on) { draft = sanitizeDraft({ ...draft, origin: s.id, age: s.ages[0] }); changed(); draw(s.id); } },
          }, h('span.cr-story-age', { 'aria-label': ageLabel(s) }, h('b', s.ages[0] === s.ages[1] ? s.ages[0] : `${s.ages[0]}–${s.ages[1]}`), h('small', '歳')), h('span.cr-story-name', h('span', phrases(s.title))), h('span.cr-story-type', h('span', s.type))),
          on ? storyBody(s) : null);
      }));
      if (focus) list.querySelector('.cr-story.on')?.scrollIntoView({ block: 'nearest' });
    };
    const storyBody = (s) => {
      const pos = draft.keeper ? 'GK' : 'CF';
      const p = rookieProfile({ origin: s.id, age: draft.age, body: null, pos });
      const sorted = statsOf(pos).map((k) => [nameOf(k), p.bonus[k]]).sort((a, b) => b[1] - a[1]);
      const mean = sorted.reduce((t, x) => t + x[1], 0) / sorted.length;
      const words = (l) => l.map(([name]) => h('span', name));
      return h('div.cr-story-body',
        h('p.cr-story-line', phrases(s.line)),
        s.ages[0] === s.ages[1] ? null : h('div.cr-field', { class: s.ages[1] - s.ages[0] < 2 ? 'inline' : '' }, h('span.cr-label', '入団する年齢'),
          segment(Array.from({ length: s.ages[1] - s.ages[0] + 1 }, (_, i) => [s.ages[0] + i, `${s.ages[0] + i}歳`]), draft.age, (v) => { draft = sanitizeDraft({ ...draft, age: v }); changed(); draw(); }, '入団する年齢')),
        h('dl.cr-story-facts',
          h('div', h('dt', '得意'), h('dd', words(sorted.filter((x) => x[1] > mean + 0.9).slice(0, 3)))),
          h('div', h('dt', '苦手'), h('dd', words(sorted.filter((x) => x[1] < mean - 0.9).slice(-2).reverse()))),
          h('div', h('dt', '今の力'), h('dd', gauge((mean + 6) / 10))),
          h('div', h('dt', '伸びしろ'), h('dd', gauge((p.pot + 3) / 9)))),
        growthChart(s, draft.age));
    };
    draw();
    const box = h('div.cr-scroll', h('h2.cr-sub', 'ここまでの道', h('small', '年齢の若い順')), list);
    requestAnimationFrame(() => list.querySelector('.cr-story.on')?.scrollIntoView({ block: 'nearest' }));
    return [box];
  }

  drawTabs();
  drawPanel();
  drawPlate();
  drawRole();
  // 文字の読み込みが終わったら、背番号を正しい書体で描き直す
  if (document.fonts?.load) Promise.all([document.fonts.load('italic 800 100px "Barlow Condensed"', '0'), document.fonts.load('700 40px "Zen Kaku Gothic New"', '選手')]).then(drawKit, () => {});

  return {
    el,
    get value() { return finishDraft(draft); },
    get stage() { return stage; },
    dispose() {
      alive = false;
      clearTimeout(kitTimer);
      stage?.dispose();
      kit?.dispose?.();
      el.remove();
    },
  };
}

/** 5段階の目盛り */
function gauge(ratio) {
  const n = Math.min(5, Math.max(1, Math.round(ratio * 5)));
  return h('span.cr-gauge', { role: 'img', 'aria-label': `5段階の${n}` }, [1, 2, 3, 4, 5].map((i) => h('i', { class: i <= n ? 'on' : '' })));
}

/** 年齢ごとの伸びやすさ。本体の「若いほど伸びる」計算と、経歴の倍率を掛けた形 */
function growthChart(s, age) {
  const base = (a) => (a <= 20 ? 1.25 : a <= 23 ? 1.08 : a <= 26 ? 0.8 : a <= 28 ? 0.5 : a <= 30 ? 0.24 : 0.08);
  const smoothBase = (a) => (base(a - 1) + base(a) * 2 + base(a + 1)) / 4;
  const [w, top, floor] = [300, 8, 52];
  const x = (a) => ((a - 15) / 20) * w;
  const y = (v) => floor - (v / 1.6) * (floor - top);
  const pts = [];
  for (let a = age; a <= 35; a += 0.5) pts.push(`${x(a).toFixed(1)},${y(smoothBase(a) * growthAt(s.id, a)).toFixed(1)}`);
  return h('figure.cr-growth', h('figcaption', '伸びやすさ'),
    svg('svg', { viewBox: `0 0 ${w} 70`, role: 'img', 'aria-label': `${storyById(s.id).name}の年齢ごとの伸びやすさ。${s.type}型` },
      [15, 20, 25, 30, 35].map((a) => [svg('line', { x1: x(a), x2: x(a), y1: top, y2: floor }), svg('text', { x: Math.min(w - 9, Math.max(9, x(a))), y: 66, 'text-anchor': 'middle' }, a)]),
      svg('polygon', { points: `${x(age)},${floor} ${pts.join(' ')} ${w},${floor}` }),
      svg('polyline', { points: pts.join(' ') })));
}
},
});
