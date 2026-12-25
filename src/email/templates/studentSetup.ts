import { logoTag } from "../shared.js";

type Args = {
  fullName: string;
  setupUrl: string;
  expiresAt: Date;
  // "verify": first-time setup after registering. "reset": forgotten password.
  purpose: "verify" | "reset";
};

// One email for both student links: confirming the address and choosing a
// password happen on the same page, as does a password reset.
export function studentSetupEmail({ fullName, setupUrl, expiresAt, purpose }: Args) {
  const expiry = expiresAt.toLocaleString("en-GB", {
    day: "2-digit",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Africa/Accra",
  });
  const verify = purpose === "verify";
  const heading = verify ? "Confirm your email" : "Reset your password";
  const intro = verify
    ? "Thank you for registering as a WPN student supporter. Confirm this email address and choose a password to finish setting up your account. As a student you can give voluntary contributions of any amount — there is no registration fee and no dues."
    : "We received a request to reset the password for your WPN student account. Use the button below to choose a new password.";
  const button = verify ? "Confirm &amp; Create Password" : "Reset Password";
  const ignore = verify
    ? "If you didn't register with WPN, you can safely ignore this email."
    : "If you didn't request this, you can safely ignore this email — your password won't change.";

  const html = `
<!doctype html>
<html>
  <body style="margin:0;padding:0;background:#f6f4ee;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;color:#1a3329;">
    <table role="presentation" cellspacing="0" cellpadding="0" border="0" width="100%" style="padding:40px 16px;">
      <tr>
        <td align="center">
          <table role="presentation" cellspacing="0" cellpadding="0" border="0" width="560" style="max-width:560px;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #e8e3d7;">
            <tr>
              <td style="background:#0d2818;padding:32px 40px;color:#f6f4ee;">
                ${logoTag}
                <div style="font-size:12px;letter-spacing:2px;text-transform:uppercase;color:#c8a04c;">WPN Students</div>
                <h1 style="margin:8px 0 0;font-size:24px;font-weight:600;">${heading}</h1>
              </td>
            </tr>
            <tr>
              <td style="padding:32px 40px;">
                <p style="margin:0 0 16px;font-size:16px;line-height:1.6;">Dear ${escape(fullName)},</p>
                <p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#3a4a40;">${intro}</p>
                <table role="presentation" cellspacing="0" cellpadding="0" border="0" width="100%" style="margin:0 0 24px;">
                  <tr>
                    <td align="center">
                      <a href="${setupUrl}" style="display:inline-block;background:#c8a04c;color:#0d2818;font-weight:600;font-size:15px;padding:14px 32px;border-radius:999px;text-decoration:none;">${button}</a>
                    </td>
                  </tr>
                </table>
                <p style="margin:0 0 8px;font-size:13px;color:#6a7a70;">Or copy this link into your browser:</p>
                <p style="margin:0 0 24px;font-size:12px;color:#3a4a40;word-break:break-all;">${setupUrl}</p>
                <p style="margin:0;font-size:13px;color:#6a7a70;">
                  This link is valid until <strong>${expiry}</strong>. ${ignore}
                </p>
              </td>
            </tr>
            <tr>
              <td style="background:#f6f4ee;padding:24px 40px;font-size:12px;color:#6a7a70;border-top:1px solid #e8e3d7;">
                <em>Help a Wassa to Help Wassa.</em>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;

  const text = `WASSA PROFESSIONALS NETWORK — STUDENTS
${heading}

Dear ${fullName},

${intro.replace(/&amp;/g, "&")}

${setupUrl}

This link is valid until ${expiry}. ${ignore}

— The Wassa Professionals Network`;

  return {
    subject: verify
      ? "Confirm your email — WPN student registration"
      : "Reset your WPN student password",
    html,
    text,
  };
}

function escape(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
