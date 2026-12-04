export function authCookies(response) { return response.headers.getSetCookie().map(value=>value.split(";")[0]).filter(value=>!value.endsWith("=")).join("; "); }
export async function confirmVerifiedAccount(api,expect,person) {const session=await expect(await api("/api/auth/get-session",{cookie:person.cookie,headers:person.headers}),200);if(session?.user?.id!==person.id||session.user.emailVerified!==true)throw Error("Verified fixture identity not confirmed");return person;}
export async function confirmPasswordLogin(_api,expect,response) {await expect(response.clone(),200);return response;}
