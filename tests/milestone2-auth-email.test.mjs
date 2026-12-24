import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { isEmailConfigured, sendTransactionalEmail } from '../email.mjs';
import { createLocalAccountStore } from '../local-db.mjs';
import { handleAuthAndAccountRequest, SESSION_COOKIE_NAME } from '../auth.mjs';
import { isBlockedStaticPath } from '../server.mjs';

test('email.mjs is pure ESM with zero Node.js built-in imports and degrades cleanly when unconfigured', async () => {
  const src = readFileSync(new URL('../email.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /from\s+['"]node:/);
  assert.doesNotMatch(src, /\brequire\s*\(/);
  assert.equal(isEmailConfigured({}), false);
  assert.equal(isEmailConfigured({ RESEND_API_KEY: 'your_resend_key_here', EMAIL_FROM: 'noreply@example.com' }), false);
  const res = await sendTransactionalEmail({}, { to: 'a@b.com', subject: 'Hi', text: 'Hi', html: '<p>Hi</p>' });
  assert.deepEqual(res, { sent: false, reason: 'email_unconfigured' });
});

test('full password reset, email verification, resend, and anti-enumeration lifecycle (Resend + Postmark)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'swp-email-'));
  try {
    const store = createLocalAccountStore(join(dir, 'accounts.json'));
    const origin = 'https://planner.example';
    const sentEmails = [];
    const mockFetch = async (url, init) => {
      sentEmails.push({ url: String(url), headers: init.headers, body: JSON.parse(init.body) });
      return new Response(JSON.stringify({ id: 'msg-1' }), { status: 200 });
    };
    const env = {
      RESEND_API_KEY: 're_live_mock_key',
      EMAIL_FROM: 'Smart Week Planner <noreply@planner.example>'
    };
    const ctx = { waitUntil(p) { Promise.resolve(p).catch(() => {}); } };

    // GET /api/auth/config exposes capabilities without touching /api/auth/me
    const cfg = await (await handleAuthAndAccountRequest(
      new Request(`${origin}/api/auth/config`),
      env,
      ctx,
      { store, fetchImpl: mockFetch }
    )).json();
    assert.equal(cfg.emailConfigured, true);

    // Register sends verification email
    const reg = await handleAuthAndAccountRequest(
      new Request(`${origin}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: origin },
        body: JSON.stringify({ email: 'recover@example.com', password: 'Password123!', name: 'Rec User' })
      }),
      env,
      ctx,
      { store, fetchImpl: mockFetch }
    );
    assert.equal(reg.status, 201);
    const cookie = (reg.headers.get('set-cookie') || '').split(';')[0];
    assert.ok(cookie.startsWith(`${SESSION_COOKIE_NAME}=`));
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(sentEmails.length, 1);
    assert.match(sentEmails[0].body.text, /verify_token=/);
    const verifyToken = decodeURIComponent(/verify_token=([^&\s]+)/.exec(sentEmails[0].body.text)[1]);

    // Duplicate register returns non-enumerating 400 + sends polite notice
    const dup = await handleAuthAndAccountRequest(
      new Request(`${origin}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: origin },
        body: JSON.stringify({ email: 'recover@example.com', password: 'AnotherPassword!' })
      }),
      env,
      ctx,
      { store, fetchImpl: mockFetch }
    );
    assert.equal(dup.status, 400);
    const dupJson = await dup.json();
    assert.equal(dupJson.code, 'registration_failed');
    assert.equal(/already exists/i.test(dupJson.error), false);
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(sentEmails.length, 2);

    // Verify email token marks email_verified = true and rejects reuse
    const vOk = await handleAuthAndAccountRequest(
      new Request(`${origin}/api/auth/verify-email`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: origin },
        body: JSON.stringify({ token: verifyToken })
      }),
      env,
      ctx,
      { store, fetchImpl: mockFetch }
    );
    assert.equal(vOk.status, 200);
    assert.equal((await store.findUserByEmail('recover@example.com')).email_verified, 1);

    const vReuse = await handleAuthAndAccountRequest(
      new Request(`${origin}/api/auth/verify-email`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: origin },
        body: JSON.stringify({ token: verifyToken })
      }),
      env,
      ctx,
      { store, fetchImpl: mockFetch }
    );
    assert.equal(vReuse.status, 400);

    // Unknown email on forgot-password returns same 200 without sending email
    const fUnknown = await handleAuthAndAccountRequest(
      new Request(`${origin}/api/auth/forgot-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: origin },
        body: JSON.stringify({ email: 'nobody@example.com' })
      }),
      env,
      ctx,
      { store, fetchImpl: mockFetch }
    );
    assert.equal(fUnknown.status, 200);
    assert.equal(sentEmails.length, 2);

    // Known email on forgot-password sends reset link (test Postmark branch too)
    const pmEnv = {
      POSTMARK_SERVER_TOKEN: 'pm_live_mock',
      EMAIL_FROM: 'noreply@planner.example'
    };
    const fKnown = await handleAuthAndAccountRequest(
      new Request(`${origin}/api/auth/forgot-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: origin },
        body: JSON.stringify({ email: 'recover@example.com' })
      }),
      pmEnv,
      ctx,
      { store, fetchImpl: mockFetch }
    );
    assert.equal(fKnown.status, 200);
    assert.equal(sentEmails.length, 3);
    assert.ok(sentEmails[2].url.includes('postmarkapp.com'));
    const resetToken = decodeURIComponent(/reset_token=([^&\s]+)/.exec(sentEmails[2].body.TextBody)[1]);

    // Reset password updates hash and revokes existing session
    const rOk = await handleAuthAndAccountRequest(
      new Request(`${origin}/api/auth/reset-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: origin },
        body: JSON.stringify({ token: resetToken, newPassword: 'BrandNewPassword9!' })
      }),
      pmEnv,
      ctx,
      { store, fetchImpl: mockFetch }
    );
    assert.equal(rOk.status, 200);

    // Old session revoked
    const afterReset = await handleAuthAndAccountRequest(
      new Request(`${origin}/api/account/data`, { headers: { Cookie: cookie } }),
      pmEnv,
      ctx,
      { store }
    );
    assert.equal(afterReset.status, 401);

    // Token cannot be reused
    const rReuse = await handleAuthAndAccountRequest(
      new Request(`${origin}/api/auth/reset-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: origin },
        body: JSON.stringify({ token: resetToken, newPassword: 'AnotherPassword9!' })
      }),
      pmEnv,
      ctx,
      { store }
    );
    assert.equal(rReuse.status, 400);

    // Login succeeds with new password
    const newLogin = await handleAuthAndAccountRequest(
      new Request(`${origin}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: origin },
        body: JSON.stringify({ email: 'recover@example.com', password: 'BrandNewPassword9!' })
      }),
      pmEnv,
      ctx,
      { store }
    );
    assert.equal(newLogin.status, 200);
    assert.equal(isBlockedStaticPath('/email.mjs'), true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
