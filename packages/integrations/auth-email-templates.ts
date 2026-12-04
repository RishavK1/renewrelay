/** Provider templates contain only purpose-bound fragment credentials. Page GETs,
 * proxies and referrers never receive those tokens. Supabase owns expiry/replay. */
function identityEmail(title:string,body:string,path:string,label:string,footer:string){
 const link=`{{ .SiteURL }}${path}#token={{ .TokenHash }}`;
 return `<!doctype html><html lang="en" dir="ltr"><head><meta name="viewport" content="width=device-width,initial-scale=1"><meta charset="utf-8"><title>${title}</title></head><body style="margin:0;background:#fcfbf8;color:#071a31;font-family:Arial,sans-serif"><div lang="en" dir="ltr" style="max-width:520px;margin:0 auto;padding:40px 24px"><p style="font-size:22px;font-weight:bold;margin:0 0 32px">RenewRelay</p><h1 style="font-size:28px;line-height:1.3;margin:0 0 20px">${title}</h1><p style="font-size:16px;line-height:1.7;margin:0 0 24px">${body}</p><p style="margin:0 0 24px"><a href="${link}" style="display:inline-block;padding:16px 24px;border-radius:28px;background:#071a31;color:#ffffff;font-size:16px;font-weight:bold;text-decoration:none">${label}</a></p><p style="font-size:14px;line-height:1.7;color:#526171">This link expires in 1 hour and works once.</p><p style="font-size:14px;line-height:1.7;color:#526171">${footer}</p><p style="font-size:13px;line-height:1.7;color:#526171">If the button doesn’t work, copy this address into your browser:<br><a href="${link}" style="color:#071a31;word-break:break-all">${link}</a></p></div></body></html>`;
}
export const authEmailTemplates={
 mailer_subjects_confirmation:'Verify your RenewRelay email',
 mailer_templates_confirmation_content:identityEmail('Verify your email address','Confirm your email to finish creating your RenewRelay account. You can then sign in and set up your workspace.','/verify-email','Verify email','If you didn’t create an account or request this email, you can ignore it. This link does not sign you in.'),
 mailer_subjects_recovery:'Reset your RenewRelay password',
 mailer_templates_recovery_content:identityEmail('Choose a new password','Use this link to reset your RenewRelay password. Resetting your password signs out your existing sessions.','/reset-password','Reset password','If you didn’t request a password reset, you can ignore this email. Your password has not changed.'),
 mailer_otp_exp:3600,
};
