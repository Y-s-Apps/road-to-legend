// ROAD TO LEGEND をオフラインで遊ぶための係（Service Worker）。{…} の3つは、tools/build.mjs が出荷版を作るときに埋める。
//
// すること
//   ・はじめて開いたとき（と、新しい版が出たとき）に、下の一覧のファイルを全部、端末に置く。1つずつ中身を確かめ、全部そろうまでは前の版に手を付けない
//   ・一覧のファイルは、端末から返す
//   ・ページを開くときは、まずネットへ聞く。つながらない、返事が遅い、配信の側が不調のときだけ、端末のものを開く
// しないこと
//   ・受け持つのは、この sw.js と同じフォルダの中だけ。ほかのサイト、一覧にないもの、GET 以外には、手を出さない
//   ・同じ「ユーザー名.github.io」に置いた、ほかのページの入れ物には触らない（入れ物の名前に、置いてあるフォルダを入れて見分ける）
'use strict';

const APP = '2.14.3-5beb1676'; // 版の名前。ページの側も同じ名前を知っている（index.html の data-app）
const HOME = new URL('./', self.location).href;
const MINE = `road-to-legend ${new URL(HOME).pathname} `; // この場所に置いた、このゲームの入れ物の名前の先頭
const CACHE = `${MINE}2.14.3-5beb167639c5`; // 出荷版の全ファイルの中身から決めた名前。1つでも変われば、別の入れ物になる
const FILES = new Map(Object.entries({
 "./": "302ab96796041d85652876ed1740805e93deb0e336117a2d3ac3ee0217a3e7e7",
 "./manifest.webmanifest?v=2.14.3": "ecd360663c81947f9341e4c93f176d3a3c31bd1d65f23a16894997f93cfbe5a3",
 "./apple-touch-icon.png?v=2.14.3": "9d30c448f15560692c57578a06eb9d8b7b50cf4607e7ecdd51f65f66f3765788",
 "./favicon.png?v=2.14.3": "9416ee983e284da8caab3cd42aa19c76b5fa57ede34144e929da399517abb849",
 "./title-251599de2e.jpg": "251599de2e7fc21565311d01b8592b7f1b141e293a500535a35aad0771e60dc6",
 "./style-aadd3cc185.css": "aadd3cc185645db0e2fb0bd3fea0d9c5b9fbf0a2854fba377d83a02efea67c42",
 "./zen-900-latin.woff2": "9b7779306c604c1c056261847ce5f7dda666f8ac6f7de0ff8105cf88bcce450f",
 "./zen-900-k01.woff2": "fc1111a03f96db4894684e2566a46350f33cf6c777a66e489bc9665b9b196296",
 "./barlow-800i-latin.woff2": "59b48100622b2dea5b10bbf9e98d02eecf20ea8ae000821877f2d470ec16ee55",
 "./game-7513033642.js": "7513033642de3618b07825182cb33fa11de7b69b47a85018dcafb0966273e2c1",
 "./boot.js": "a6fb398ac28626455c97fca61f26722015bc4da5beff62eac3ccd739cd60adf2",
 "./icon-192.png?v=2.14.3": "e4e66a738f4f7dd5c8abab55e211b7d743bea50757f2cc9f44b14a12ca0f476c",
 "./icon-512.png?v=2.14.3": "59337eaee7a0a1e22c95529d691a4a53b9d29e96dd168f92e6471cedc401e4be",
 "./three.module.min.js": "979c1ae4b0579c9901eacf797602c0b46df129d87102c6443d14be4a1f790b70",
 "./three.core.min.js": "295a28f4a9786dd24a2a357a4ce90921eb041127e53a508335b9a0556c1e0875",
 "./stage-ed83eb1c00.js": "ed83eb1c00c9d895ce411cd708bdd0504fa6a1ae013ea37c8b92570ce6f2a627",
 "./barlow-700i-vietnamese.woff2": "41897978bd2693a8137492963623e2db14398b6a4b9d5eb9b71ce6b299a9431b",
 "./barlow-700i-latin-ext.woff2": "3ce6b38d5662777ce6e36adbe7ed4b953e0659ed44c13e6e56559239c356321a",
 "./barlow-700i-latin.woff2": "3e91132781a58039c31d419b741d75de86107897428f95680323ff5ce279fee6",
 "./barlow-800i-vietnamese.woff2": "62bb43f8f7903947c2407f379f85660a03a6d45450b462f2d62328263e304436",
 "./barlow-800i-latin-ext.woff2": "6ed202b9308d589f1c1de0a7d6d2a84f9fee28c6decc4e31557317f05af41f0c",
 "./barlow-700-vietnamese.woff2": "6c554f2decc277ef760244c5ee6b5a85840862966e2ad4d02a1bdcdfefb9afa2",
 "./barlow-700-latin-ext.woff2": "9d351bd9222bfab90f943850f8039aa73cdb40e0a6cfe4127308a48bef59d5f5",
 "./barlow-700-latin.woff2": "3787a5a419171630e6890cfa47c4da067474d005cd0ff8dc11ec090fdc3ee2b8",
 "./barlow-800-vietnamese.woff2": "87b35049bcb491c02a45d740cb88abd709e73cda023fbe5e28eefbff6649cdfe",
 "./barlow-800-latin-ext.woff2": "22539b785b3cbcee08e0722ff37fa16a18e71e4482d9078f7da79da1258e7614",
 "./barlow-800-latin.woff2": "2515494e8cc2ca07c86ea78766cfa104b796aa6ed5d66821c01d51dbb0b52bce",
 "./barlow-900-vietnamese.woff2": "92a1a5a866f6a16935b798f5f676f55a45dc66df2b05c416fab1951e6fa7467e",
 "./barlow-900-latin-ext.woff2": "62fc8c02419c40cbccb8aff2de806999b1c4015936f4371d7055f7f223882f07",
 "./barlow-900-latin.woff2": "aa01966de3f608a765a172237a3ffc6161fe4c7e3870b1a904dc6437e54c4e24",
 "./zen-700-k01.woff2": "8c5266cdc8dcc6bfe7dd4028fe528549fc46a56031e5be3d3f37ea2a10e1e6de",
 "./zen-700-k02.woff2": "b95db4f542a49ed0eec1bc29abf6eddc9395f18d2bf860742f2c48e6f9da9236",
 "./zen-700-k03.woff2": "c06c534f68f0c0ebcc66900d9d6a3a49d18af2786e8a1a833f84fbd4ed5bace3",
 "./zen-700-k04.woff2": "3d4d6d7caa32fe3af75ef7f160aadb7f224e79ba6b4eb476aa009aafc4c9da9e",
 "./zen-700-k05.woff2": "b006c64dbd5bfa35549d3e83d8bf0791c89fdedb337434a15fa564d642a31c4e",
 "./zen-700-k06.woff2": "6d0e44ea72d13c4c584fba6f0ea237e377d88b5232d8bd724ee0d3e43850910e",
 "./zen-700-k07.woff2": "31fa75b0924c08cff9ec6149bc4fa17ccfe776f1726e2b5c3c904d3702f407ba",
 "./zen-700-k08.woff2": "4f002f6b50f4d04c95f792576b3ca4bc829ed7652e336e84293b6a5b5ff097a8",
 "./zen-700-k09.woff2": "afb51d49c2c502429899d5293dd75a5b57bb465584f77f5d9c8fc7cb9bffc0f2",
 "./zen-700-k10.woff2": "83373be9878dd013b5e4b5011b54b5476d341f9e6d3a070a93ee66d96410e2ec",
 "./zen-700-k11.woff2": "adc5a48c35dc8c8a95936e5763fa1de611b696e00da799facbec9efc008745d7",
 "./zen-700-k12.woff2": "dcad580ad3b58fdde14ffa00820b1a58a1dada5e6156621e558c7b24e7ee597a",
 "./zen-700-k13.woff2": "23ce10dfd4aba003947551642cab03bb2d24a6c2d6c8d6907e6174ac81032eed",
 "./zen-700-k14.woff2": "068bd985602b3123700cb8d2374fda5fd1d30301627c3b4998519775585e758e",
 "./zen-700-k15.woff2": "9cf7968aa233c6e3c36c8b8fcfff0b856978aaa5c049fe9d396f59ef43cf3cdc",
 "./zen-700-k16.woff2": "638092a41d36cad248a8faee30a2a7c5780a70fdb02ac0fdc6fcff0f2de89ec8",
 "./zen-700-k17.woff2": "a1a09c880a2e7c5418234c4c6df9ff35802e8bf3b51c26ecb3f4e28f695b8bf7",
 "./zen-700-k18.woff2": "99eebd0da8347b3164212bc448ba7d1212454e66ae872aa3d4985bb9224b600d",
 "./zen-700-k19.woff2": "e1c9aae31c3ee3253dbe320df0e3e554cc18707f071f2231cb9b5cc144d129ab",
 "./zen-700-k20.woff2": "540c49036fc53fb587c2e462dd291139dbbd5b1d53d428b80f4cd82d3b50acdb",
 "./zen-700-cyrillic.woff2": "73d0ced59b7ea8c86d0aa4121d9d971b29ff29409fdf4ea7f6b793b707e0a7c4",
 "./zen-700-latin-ext.woff2": "ea76ea6cf1a6d4ddd89bd0466f6ee610a9428506e118525f90264237c8745a15",
 "./zen-700-latin.woff2": "3be1f563567099c0b7350440246e5861621da99e68900890978d5824dead5f4c",
 "./zen-900-k02.woff2": "68a9386c3d78c75f12db450eb294f7a75384176ccc275424a5eb6d0f894e6546",
 "./zen-900-k03.woff2": "4f3bc80ea20be1f65b522ac28c943aa27e7f7efce60289d80b0a20cb4cd54726",
 "./zen-900-k04.woff2": "cb459b81e52c600e400b6dffe368cfafead03f960785b33f7c70d7e9834e8bac",
 "./zen-900-k05.woff2": "09512a2bbb6c395c71378f186a054244f7a8dc955d711016879e6ab1c83954e5",
 "./zen-900-k06.woff2": "c4d45ea54f185b5437e9e146df587dc232eae30e96f262658c4ff68d4adc211a",
 "./zen-900-k07.woff2": "b97b73cb635195dbde7ed0e59572c5ade77a0bc3bf2eefc81bb2f0fd7e06bdbc",
 "./zen-900-k08.woff2": "2b1b2259b6b91e5bfbdc1ffd79ba9c4c0b27fd96bc72d26e11639e1d8e9a8ae3",
 "./zen-900-k09.woff2": "210dbf058988a907abce39634ea0cdfd04274b436f8abe532c4ba673b7ca640e",
 "./zen-900-k10.woff2": "51fa6c63139be998f5d3f0a0af394a39e7ba15a26bcbc958b6182210c9ae40ed",
 "./zen-900-k11.woff2": "53b25eaaa5216dfe715695be6d7329e923c1cb643d3dc6d0ea56b3e388880748",
 "./zen-900-k12.woff2": "5f5942fe821ecdcb3dbe7e7b22341908833adce828e3c67701a8d99a44257120",
 "./zen-900-k13.woff2": "da39bced7dd379066f61f84af0e812649e9f131421d43af4c114adaa8b8fb2fb",
 "./zen-900-k14.woff2": "12f8036677901f1ac01447de84a46eedf1bb1245bb645e245d609921d082721c",
 "./zen-900-k15.woff2": "cd71a58ce657451df1157898419fa746275778f686dd2452896cd0cd6b107cde",
 "./zen-900-k16.woff2": "9fc53ae549dad13472eb1bd05397718c780036069c9a50854dacf3ed7878121a",
 "./zen-900-k17.woff2": "584089837cbf79ea690eb2f103d5624bba26f70069f148b7736021d6ae1a21ce",
 "./zen-900-k18.woff2": "0a1bb1aab50db31fa5a6c5dfa25034e33b5499571fda56ec75e19eab9a17a6b8",
 "./zen-900-k19.woff2": "e85ff13a58295fa9794eb785b6303588633be833b186bbdcdfccf1009e8264ff",
 "./zen-900-k20.woff2": "a0747b17f5d80fdca817cdef6ee7fc5f61651e1614ec4c943e6b8be84ec787db",
 "./zen-900-cyrillic.woff2": "fa42cf364cd204f88761ddcac24dd6eeec1d936abe808ba9510915b766e57557",
 "./zen-900-latin-ext.woff2": "130a48edb06c38b44ceca4b042f999621e66787a64d9fc53372338f8bbb792e8"
}).map(([path, sum]) => [new URL(path, HOME).href, sum])); // 置くもの → 中身の印（SHA-256）
const PARALLEL = 6; // 同時に取りに行く数
const WAIT = 5000; // ページを開くとき、ネットの返事を待つ長さ（ms）

const windows = async () => (await self.clients.matchAll({ type: 'window', includeUncontrolled: true })).filter((c) => c.url.startsWith(HOME)); // 同じ github.io の、ほかのページは数えない
const tell = async (message) => { for (const c of await windows()) c.postMessage(message); };

// ---- 端末に置く ---------------------------------------------------------------

const sumOf = async (res) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', await res.arrayBuffer()))].map((b) => b.toString(16).padStart(2, '0')).join('');
const whole = async (res, url) => res.ok && !res.redirected && res.type === 'basic' && await sumOf(res.clone()) === FILES.get(url);

/**
 * 1つ取ってきて、しまう。中身がこの版のものだと確かめられたときだけ。
 * GitHub Pages は、どのファイルも10分は古いまま返してよいと伝えてくるので、違う中身が来たら、手もとの控えを通さずに取り直す
 */
async function take(cache, url) {
  let res = await fetch(url, { cache: 'default', redirect: 'error' });
  if (!await whole(res, url)) res = await fetch(url, { cache: 'reload', redirect: 'error' });
  if (!await whole(res, url)) throw new Error(`${res.status} この版のものではない ${url}`);
  await cache.put(url, res);
}

/** 足りないものだけを取りに行く。途中で電波が切れても、次は続きから */
async function fill() {
  const cache = await caches.open(CACHE);
  const have = new Set((await cache.keys()).map((r) => r.url));
  const left = [...FILES.keys()].filter((url) => !have.has(url));
  let done = FILES.size - left.length;
  const work = async () => {
    for (let url = left.shift(); url; url = left.shift()) {
      await take(cache, url);
      done += 1;
      if (done % 8 === 0) await tell({ type: 'offline', app: APP, have: done, total: FILES.size });
    }
  };
  try {
    await Promise.all(Array.from({ length: PARALLEL }, work));
  } finally {
    left.length = 0; // 1つ転んだら、残りも取りに行かない
  }
}

self.addEventListener('install', (event) => { event.waitUntil(fill()); });

// 前の版を開いている画面がなくなってから、ここへ来る。自分の古い入れ物を片づけて、開いている画面を受け持つ
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key.startsWith(MINE) && key !== CACHE) await caches.delete(key);
    await self.clients.claim();
    await tell(await report());
  })());
});

// ---- ページの側とのやり取り（js/ui/offline.js） ----------------------------------

async function report() {
  const have = (await caches.has(CACHE)) ? (await (await caches.open(CACHE)).keys()).length : 0;
  return { type: 'offline', app: APP, have, total: FILES.size };
}

self.addEventListener('message', (event) => {
  const { type, app } = event.data ?? {};
  if (type === 'report') event.waitUntil((async () => { event.source?.postMessage(await report()); })());
  // 端末の空きが減って、一部が消えていたとき
  if (type === 'fill') event.waitUntil(fill().catch(() => {}).then(report).then(tell));
  // 新しい版へ替わる。遊ぶ人が「更新」を押したときか、もう新しい版の画面だけになっているとき
  if (type === 'take') event.waitUntil((async () => { if (app !== APP || (await windows()).length <= 1) await self.skipWaiting(); })());
});

// ---- 返事をする ---------------------------------------------------------------

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (request.mode === 'navigate') {
    const page = url.origin + url.pathname;
    if (page === HOME || page === `${HOME}index.html`) event.respondWith(open(request));
    return;
  }
  if (FILES.has(url.href)) event.respondWith(file(request, url.href));
});

/** ページを開く。手もとの控え（10分は古いまま使ってよいことになっている）には頼らず、変わっていないかを毎回ネットに確かめる */
async function open(request) {
  const kept = () => caches.match(HOME, { cacheName: CACHE });
  const net = fetch(request, { cache: 'no-cache' });
  let timer;
  const late = new Promise((resolve) => { timer = setTimeout(() => resolve(kept()), WAIT); });
  try {
    const res = (await Promise.race([net, late])) ?? await net;
    return res.status >= 400 ? (await kept()) ?? res : res;
  } catch (err) {
    const page = await kept();
    if (page) return page;
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/** 一覧のファイル。端末になければ取りに行き、中身を確かめてから、しまい直す */
async function file(request, url) {
  const cache = await caches.open(CACHE);
  const kept = await cache.match(url);
  if (kept) return kept;
  const res = await fetch(request);
  if (await whole(res, url).catch(() => false)) await cache.put(url, res.clone()).catch(() => {});
  return res;
}
