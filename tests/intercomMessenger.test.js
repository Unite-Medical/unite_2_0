import test from 'node:test';
import assert from 'node:assert/strict';
import { messengerAllowed, createMessenger, messengerOpenCommand, registerMessengerActivityListeners, scheduleMessengerBootOnIdle } from '../src/lib/intercomMessenger.js';

const at = (path = '/', host = 'staging.unitemedical.net') => new URL(`https://${host}${path}`);

test('visitor chat stays on approved staging and production public pages', () => {
  for (const path of ['/', '/catalog', '/product/example', '/support', '/regenicool', '/register', '/cart', '/dashboard', '/account/orders/1', '/account/reorder', '/orders/1/track']) assert.equal(messengerAllowed(at(path)), true);
  for (const path of ['/admin', '/work', '/account/documents', '/account/team', '/orders/1/confirmed', '/checkout', '/login', '/activate?token=secret', '/support?email=private', '/#token']) assert.equal(messengerAllowed(at(path)), false);
  for (const host of ['unitemedical.net', 'www.unitemedical.net']) assert.equal(messengerAllowed(at('/', host)), true);
  for (const host of ['tjs.unitemedical.net', 'localhost']) assert.equal(messengerAllowed(at('/', host)), false);
});

test('queues anonymous boot once, updates routes, shuts down on private pages and reboots on return', () => {
  const win = {};
  const scripts = [];
  const doc = { getElementById: () => scripts[0], createElement: () => ({}), head: { appendChild: script => scripts.push(script) } };
  const messenger = createMessenger(win, doc, 'test-app');
  messenger.sync(at('/'));
  messenger.sync(at('/'));
  assert.equal(scripts.length, 1);
  assert.deepEqual(win.Intercom.q, [['boot', { app_id: 'test-app', api_base: 'https://api-iam.intercom.io', hide_default_launcher: true }]]);
  messenger.sync(at('/support'));
  messenger.sync(at('/account'));
  messenger.sync(at('/account/orders'));
  messenger.sync(at('/catalog'));
  assert.deepEqual(win.Intercom.q.map(call => call[0]), ['boot', 'update', 'shutdown', 'boot']);
});

test('account changes reset Messenger history before a fresh boot', () => {
  const calls=[]; const win={Intercom:(...args)=>calls.push(args)};
  const doc={getElementById:()=>true};
  const messenger=createMessenger(win,doc,'test-app');
  messenger.sync(at('/')); messenger.reset(); messenger.sync(at('/'));
  assert.deepEqual(calls.map(call=>call[0]),['boot','shutdown','boot']);
});

test('identity JWT is included only when provided and keeps the hidden default launcher', () => {
  const win = {};
  const doc = { getElementById: () => true };
  const messenger = createMessenger(win, doc, 'test-app');
  messenger.sync(at('/'), { userJwt: 'signed-user-token' });
  assert.deepEqual(win.Intercom.q[0], ['boot', {
    app_id: 'test-app',
    api_base: 'https://api-iam.intercom.io',
    hide_default_launcher: true,
    intercom_user_jwt: 'signed-user-token',
  }]);

  const anonymous = {};
  createMessenger(anonymous, doc, 'test-app').sync(at('/'), { userJwt: '   ' });
  assert.deepEqual(anonymous.Intercom.q[0], ['boot', {
    app_id: 'test-app',
    api_base: 'https://api-iam.intercom.io',
    hide_default_launcher: true,
  }]);
});

test('main launcher opens Messenger home while nudge chips open a prefilled message',()=>{
  assert.deepEqual(messengerOpenCommand(),['show']);
  assert.deepEqual(messengerOpenCommand('I would like a quote.'),['showNewMessage','I would like a quote.']);
});

test('idle boot uses requestIdleCallback with a four-second timeout and can be canceled', () => {
  let idleCallback;
  let canceled;
  const win = {
    requestIdleCallback: (callback, options) => {
      idleCallback = callback;
      assert.deepEqual(options, { timeout: 4000 });
      return 7;
    },
    cancelIdleCallback: (id) => { canceled = id; },
  };
  let boots = 0;
  const cancel = scheduleMessengerBootOnIdle(win, () => { boots += 1; });
  idleCallback();
  cancel();
  assert.equal(boots, 1);
  assert.equal(canceled, 7);
});

test('idle boot falls back to a four-second timer', () => {
  let timerCallback;
  let delay;
  let cleared;
  const win = {
    setTimeout: (callback, ms) => {
      timerCallback = callback;
      delay = ms;
      return 12;
    },
    clearTimeout: (id) => { cleared = id; },
  };
  let boots = 0;
  const cancel = scheduleMessengerBootOnIdle(win, () => { boots += 1; });
  timerCallback();
  cancel();
  assert.equal(boots, 1);
  assert.equal(delay, 4000);
  assert.equal(cleared, 12);
});

test('idle boot can be re-armed after a Messenger reset', () => {
  const callbacks = [];
  const win = {
    requestIdleCallback: (callback) => {
      callbacks.push(callback);
      return callbacks.length;
    },
    cancelIdleCallback: () => {},
  };
  let boots = 0;
  const cancelFirst = scheduleMessengerBootOnIdle(win, () => { boots += 1; });
  callbacks[0]();
  cancelFirst();
  const cancelAgain = scheduleMessengerBootOnIdle(win, () => { boots += 1; });
  callbacks[1]();
  cancelAgain();
  assert.equal(boots, 2);
});

test('Messenger show and positive unread count notify nudge suppression', () => {
  const listeners = {};
  const calls = [];
  const intercom = (event, callback) => {
    listeners[event] = callback;
    calls.push(event);
  };
  const activities = [];
  assert.equal(registerMessengerActivityListeners(intercom, (activity) => activities.push(activity)), true);
  listeners.onUnreadCountChange(0);
  assert.equal(activities.length, 0);
  listeners.onUnreadCountChange(2);
  listeners.onShow();
  assert.deepEqual(activities, [{ unreadCount: 2 }, { messengerShown: true }]);
  assert.deepEqual(calls, ['onShow', 'onUnreadCountChange']);
  assert.equal(registerMessengerActivityListeners(null, () => {}), false);
});
