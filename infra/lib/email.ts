// The one email JobWatch's sign-in sends: a six-digit code (a password reset, or checking an address). Cognito
// uses this single template for both, so the words fit both. It is drawn like the site: the warm page colour,
// near-black ink, hairline borders, square corners, the wordmark, monospace for the code. Email programs want
// tables and inline styles and ignore web fonts, so it is written that way, with the site's fonts named first
// and system fonts behind them. {####} is where Cognito puts the code: once to be read, once inside the button's
// address (Cognito fills every one; checked with a throwaway mailbox on 2026-12-28).
//
// The button: an email cannot run a script, so nothing inside it can copy. "Copy code" opens the site's reset
// page with the code after the "#" (that part of an address is never sent to a server or kept in its logs); the
// page copies it and fills it in (src/views/ForgotPassword.tsx).
//
// Gmail shows its own "Code requested / Copy code" box above such emails and picks the code by guessing. With
// the first, plain-text version it picked the word "email" (2026-12-28). The code now stands alone in its own
// block straight under the words "verification code", which is what that guess looks for.
const PAGE = "#fafaf9", INK = "#080503", MUTED = "#5e534a", LINE = "#e2dfd9";
const SANS = "'Instrument Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif";
const MONO = "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, 'Courier New', monospace";

export const CODE_EMAIL_SUBJECT = "Your JobWatch verification code";

export const CODE_EMAIL_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light only">
<meta name="supported-color-schemes" content="light only">
<title>${CODE_EMAIL_SUBJECT}</title>
</head>
<body style="margin:0;padding:0;background:${PAGE};color:${INK};-webkit-text-size-adjust:100%;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:${PAGE};">Enter this code on the JobWatch page that asked for it. It works for one hour.</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${PAGE};">
<tr><td align="center" style="padding:40px 16px;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:520px;">
    <tr><td style="padding:0 0 28px 0;font-family:${SANS};font-size:24px;line-height:32px;letter-spacing:-0.6px;color:${INK};">
      JobWatch <span style="font-family:${MONO};font-size:11px;line-height:16px;letter-spacing:0;color:${MUTED};vertical-align:top;">TM</span>
    </td></tr>
    <tr><td style="border:1px solid ${LINE};background:${PAGE};padding:32px 32px 28px 32px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
        <tr><td style="font-family:${MONO};font-size:12px;line-height:16px;letter-spacing:1.2px;text-transform:uppercase;color:${MUTED};">Sign-in</td></tr>
        <tr><td style="padding:10px 0 0 0;font-family:${SANS};font-size:28px;line-height:34px;font-weight:400;letter-spacing:-0.7px;color:${INK};">Your verification code</td></tr>
        <tr><td style="padding:24px 0 0 0;">
          <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
            <td style="border:1px solid ${INK};padding:14px 22px 14px 30px;font-family:${MONO};font-size:32px;line-height:40px;font-weight:500;letter-spacing:8px;color:${INK};">{####}</td>
          </tr></table>
        </td></tr>
        <tr><td style="padding:16px 0 0 0;">
          <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
            <td style="background:${INK};border-radius:999px;"><a href="https://jobwatch.akashramasani.com/forgot-password#code={####}" target="_blank" style="display:inline-block;padding:10px 22px;font-family:${SANS};font-size:14px;line-height:20px;font-weight:500;color:${PAGE};text-decoration:none;border-radius:999px;">Copy code</a></td>
          </tr></table>
        </td></tr>
        <tr><td style="padding:24px 0 0 0;font-family:${SANS};font-size:16px;line-height:24px;color:${INK};">Enter it on the JobWatch page that asked for it, or press Copy code: the page opens with the code copied and filled in. It works for one hour and can be used once.</td></tr>
        <tr><td style="padding:24px 0 0 0;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td style="border-top:1px solid ${LINE};font-size:0;line-height:0;">&nbsp;</td></tr></table></td></tr>
        <tr><td style="padding:16px 0 0 0;font-family:${SANS};font-size:14px;line-height:20px;color:${MUTED};">If you did not ask for a code, ignore this message: nothing changes on your account, and nobody can sign in with the code alone.</td></tr>
      </table>
    </td></tr>
    <tr><td style="padding:20px 0 0 0;font-family:${MONO};font-size:11px;line-height:16px;letter-spacing:1px;text-transform:uppercase;color:${MUTED};">
      <a href="https://jobwatch.akashramasani.com" style="color:${MUTED};text-decoration:none;">jobwatch.akashramasani.com</a>
    </td></tr>
  </table>
</td></tr>
</table>
</body>
</html>`;
