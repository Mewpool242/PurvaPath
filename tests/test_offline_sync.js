const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

function loadOfflineModule({ online = true } = {}) {
  const storage = new Map();
  const sandbox = {
    window: {
      indexedDB: null, // Exercises deterministic fallback storage path in Node
    },
    navigator: { onLine: online },
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
    },
    Date,
    JSON,
  };
  sandbox.window.navigator = sandbox.navigator;
  const code = fs.readFileSync(path.join(__dirname, '..', 'static', 'offline_sync.js'), 'utf8');
  vm.runInNewContext(code, sandbox);
  return { mod: sandbox.window.NEROffline, sandbox };
}

test('offline queue holds reports while offline and flushes in order when back online', async () => {
  const { mod, sandbox } = loadOfflineModule({ online: true });
  assert.equal(mod.isEffectivelyOffline(), false);

  mod.setSimulatedOffline(true);
  assert.equal(mod.isEffectivelyOffline(), true);

  await mod.enqueueReport({
    incident_type: 'landslide',
    edge_id: 'e_gangtok_mangan',
    severity: 3,
    description: 'Offline report 1',
    photo_data_url: 'data:image/png;base64,AAAA',
  });
  await mod.enqueueReport({
    incident_type: 'bridge_damage',
    edge_id: 'e_pasighat_dibrugarh',
    severity: 2,
    description: 'Offline report 2',
  });

  const queued = await mod.listQueuedReports();
  assert.equal(queued.length, 2);

  // Sync while offline must do nothing
  const sent = [];
  const offRes = await mod.syncQueue(async (item) => sent.push(item));
  assert.equal(offRes.synced, 0);
  assert.equal(offRes.remaining, 2);

  // Return online and verify flush succeeds and preserves photo attachment without local_id leak
  mod.setSimulatedOffline(false);
  sandbox.navigator.onLine = true;
  const onRes = await mod.syncQueue(async (item) => sent.push(item));
  assert.equal(onRes.synced, 2);
  assert.equal(onRes.remaining, 0);
  assert.equal(sent.length, 2);
  assert.equal(sent[0].photo_data_url, 'data:image/png;base64,AAAA');
  assert.equal('local_id' in sent[0], false);
  assert.equal((await mod.listQueuedReports()).length, 0);
});

test('offline sync stops on server error and retains unsent items for retry', async () => {
  const { mod } = loadOfflineModule({ online: true });
  await mod.enqueueReport({ incident_type: 'landslide', edge_id: 'e_kohima_phek', description: 'Item 1' });
  await mod.enqueueReport({ incident_type: 'dense_fog', edge_id: 'e_siliguri_gangtok', description: 'Item 2' });

  let calls = 0;
  const res = await mod.syncQueue(async () => {
    calls += 1;
    if (calls === 2) throw new Error('Network dropped');
  });
  assert.equal(res.synced, 1);
  assert.equal(res.remaining, 1);
  const rem = await mod.listQueuedReports();
  assert.equal(rem[0].description, 'Item 2');
});
