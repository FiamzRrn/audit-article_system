'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('events');
const { createServerlessHandler } = require('../api/index');

function makeRes() {
  const res = new EventEmitter();
  res.statusCode = 200;
  res.headersSent = false;
  res.writableEnded = false;
  res.headers = {};
  res.setHeader = (k, v) => { res.headers[k.toLowerCase()] = v; };
  res.end = (body = '') => {
    res.body = String(body);
    res.headersSent = true;
    res.writableEnded = true;
    res.emit('finish');
    res.emit('close');
    return res;
  };
  return res;
}

function makeReq() {
  return { method: 'GET', url: '/api/batches', headers: {} };
}

test('serverless handler membuka koneksi DB baru per request dan menutupnya setelah respons selesai', async () => {
  let seq = 0;
  const closed = [];
  const opened = [];
  const handler = createServerlessHandler({
    openDb: () => {
      const id = ++seq;
      opened.push(id);
      return { id, close: async () => { closed.push(id); } };
    },
    createApp: (db) => async (req, res) => {
      assert.equal(closed.includes(db.id), false, 'koneksi belum ditutup saat app merespons');
      await new Promise((r) => setTimeout(r, 5));
      res.end(JSON.stringify({ dbId: db.id }));
    },
  });

  const res1 = makeRes();
  await handler(makeReq(), res1);
  assert.equal(res1.statusCode, 200);
  assert.deepEqual(JSON.parse(res1.body), { dbId: 1 });
  assert.deepEqual(closed, [1], 'koneksi pertama ditutup');

  const res2 = makeRes();
  await handler(makeReq(), res2);
  assert.deepEqual(JSON.parse(res2.body), { dbId: 2 });
  assert.deepEqual(opened, [1, 2], 'tidak memakai ulang koneksi lama');
  assert.deepEqual(closed, [1, 2], 'koneksi kedua ditutup');
});

test('serverless handler aman untuk request bersamaan: tiap request punya koneksi sendiri', async () => {
  let seq = 0;
  const closed = [];
  const handler = createServerlessHandler({
    openDb: () => {
      const id = ++seq;
      return { id, close: async () => { closed.push(id); } };
    },
    createApp: (db) => async (req, res) => {
      await new Promise((r) => setTimeout(r, db.id === 1 ? 15 : 5));
      res.end(JSON.stringify({ dbId: db.id }));
    },
  });
  const r1 = makeRes();
  const r2 = makeRes();
  await Promise.all([handler(makeReq(), r1), handler(makeReq(), r2)]);
  assert.deepEqual([JSON.parse(r1.body).dbId, JSON.parse(r2.body).dbId].sort(), [1, 2]);
  assert.deepEqual(closed.slice().sort(), [1, 2]);
});

test('serverless handler mengembalikan JSON 500 dan menutup DB bila app melempar error', async () => {
  let closed = false;
  const handler = createServerlessHandler({
    openDb: () => ({ close: async () => { closed = true; } }),
    createApp: () => () => { throw new Error('boom'); },
  });
  const res = makeRes();
  await handler(makeReq(), res);
  assert.equal(res.statusCode, 500);
  assert.match(res.headers['content-type'], /application\/json/);
  assert.deepEqual(JSON.parse(res.body), { error: 'boom' });
  assert.equal(closed, true);
});

test('serverless handler mengembalikan JSON 500 bila koneksi DB gagal dibuka', async () => {
  const handler = createServerlessHandler({
    openDb: () => { throw new Error('koneksi gagal'); },
    createApp: () => () => { throw new Error('tidak dipanggil'); },
  });
  const res = makeRes();
  await handler(makeReq(), res);
  assert.equal(res.statusCode, 500);
  assert.deepEqual(JSON.parse(res.body), { error: 'koneksi gagal' });
});
