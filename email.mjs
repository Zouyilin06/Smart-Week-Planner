/**
 * Transactional email adapter (Resend / Postmark) for password reset,
 * email verification, and anti-enumeration duplicate-signup notices.
 * Pure ESM leaf module — zero Node.js built-in imports.
 */

function isConfiguredSecret(value) {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (/^your[_-]/i.test(trimmed)) return false;
  if (/^<[^>]+>$/.test(trimmed)) return false;
  if (/^(?:changeme|placeholder|replace[_-]?me|example|dummy|sample|none|null|undefined|xxx+|\.\.\.)$/i.test(trimmed)) {
    return false;
  }
  if (/your_.*_here/i.test(trimmed)) return false;
  return true;
}

function escapeHtml(val) {
  return String(val ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[c]));
}

export function isEmailConfigured(env = {}) {
  const hasProvider = isConfiguredSecret(env?.RESEND_API_KEY) || isConfiguredSecret(env?.POSTMARK_SERVER_TOKEN);
  const hasFrom = isConfiguredSecret(env?.EMAIL_FROM);
  return Boolean(hasProvider && hasFrom);
}

export async function sendTransactionalEmail(env = {}, { to, subject, text, html }, fetchImpl = globalThis.fetch) {
  if (!isEmailConfigured(env)) {
    return { sent: false, reason: 'email_unconfigured' };
  }
  const from = env.EMAIL_FROM.trim();

  if (isConfiguredSecret(env?.RESEND_API_KEY)) {
    const resp = await fetchImpl('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY.trim()}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ from, to: [to], subject, text, html })
    });
    return { sent: resp.ok, provider: 'resend', status: resp.status };
  }

  const resp = await fetchImpl('https://api.postmarkapp.com/email', {
    method: 'POST',
    headers: {
      'X-Postmark-Server-Token': env.POSTMARK_SERVER_TOKEN.trim(),
      'Content-Type': 'application/json',
      Accept: 'application/json'
    },
    body: JSON.stringify({
      From: from,
      To: to,
      Subject: subject,
      TextBody: text,
      HtmlBody: html
    })
  });
  return { sent: resp.ok, provider: 'postmark', status: resp.status };
}

export function buildPasswordResetEmail({ name = 'there', resetUrl }) {
  const safeName = escapeHtml(name || 'there');
  const safeUrl = escapeHtml(resetUrl);
  return {
    subject: 'Reset your Smart Week Planner password',
    text: `Hi ${name || 'there'},\n\nUse the link below to reset your Smart Week Planner password (expires in 30 minutes):\n${resetUrl}\n\nIf you did not request this, you can safely ignore this email.`,
    html: `<p>Hi ${safeName},</p><p>Use the link below to reset your Smart Week Planner password (expires in 30 minutes):</p><p><a href="${safeUrl}">Reset password</a></p><p>If you did not request this, you can safely ignore this email.</p>`
  };
}

export function buildVerificationEmail({ name = 'there', verifyUrl }) {
  const safeName = escapeHtml(name || 'there');
  const safeUrl = escapeHtml(verifyUrl);
  return {
    subject: 'Verify your Smart Week Planner email',
    text: `Hi ${name || 'there'},\n\nConfirm your email address for Smart Week Planner (expires in 24 hours):\n${verifyUrl}\n\nIf you did not create this account, you can ignore this email.`,
    html: `<p>Hi ${safeName},</p><p>Confirm your email address for Smart Week Planner (expires in 24 hours):</p><p><a href="${safeUrl}">Verify email address</a></p><p>If you did not create this account, you can ignore this email.</p>`
  };
}

export function buildExistingAccountNoticeEmail({ signInUrl, resetUrl }) {
  const safeSignIn = escapeHtml(signInUrl);
  const safeReset = escapeHtml(resetUrl);
  return {
    subject: 'Smart Week Planner sign-up attempt',
    text: `Someone tried to create a Smart Week Planner account using your email address.\n\nYou already have an account. Sign in at:\n${signInUrl}\n\nForgot your password? Reset it here:\n${resetUrl}\n\nIf this wasn't you, no action is needed.`,
    html: `<p>Someone tried to create a Smart Week Planner account using your email address.</p><p>You already have an account. <a href="${safeSignIn}">Sign in here</a> or <a href="${safeReset}">reset your password</a>.</p><p>If this wasn't you, no action is needed.</p>`
  };
}
