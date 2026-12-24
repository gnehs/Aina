English · [繁體中文](zh-TW/accounts.md) · [日本語](ja/accounts.md) · [简体中文](zh-CN/accounts.md)

<a id="帳號和登入"></a>

# Accounts and sign-in

<a id="管理員能做什麼"></a>

## What admins can do

The interface doesn’t show admins what’s in other people’s projects, but that isn’t a security boundary. An admin can create a reset link for any account, use it to set a new password or passkey, sign in to that account, and see everything that person can see. Whoever installs and runs the server can read the databases in `/data` anyway. Aina can’t prevent that, and doesn’t pretend to.

What Aina does is keep a record:

- Every account has an account security log under “Settings → Devices”. It says who did what and when: created or revoked a reset link, reset the account with one, added or removed a password or passkey, linked or unlinked SSO, disabled or enabled the account, made the person an admin or took that away, and deleted a project. Only the person can see it, and admins can’t change or delete it.
- After an account is reset, the person sees a notice at their next sign-in that names the admin who created the link.
- A reset clears the old password, all passkeys, the SSO link and all sessions, so the person will certainly notice that none of their sessions work anymore.
- “Settings → Accounts and invites” lists all reset links and invites that haven’t been used yet, and any admin can revoke them. Once someone is no longer an admin or has been disabled, the links and invites they created stop working.

<a id="別人看得到你的什麼"></a>

## What others can see about you

When adding members, anyone signed in to the same server can find the display name, username and avatar of every active account. They can’t see your email, whether you’re an admin, or when you’re online. Disabled accounts aren’t listed.

<a id="只用-passkey-登入"></a>

## Signing in with passkeys only

You can turn off “Allow password sign-in” under “Settings → Sign-in and SSO”. After that, people can sign in only with a passkey, or with a one-time link printed by the server command. To turn it off, Aina’s address has to be HTTPS (or `localhost`), and every active account needs a passkey or a linked SSO identity first. Otherwise “Settings → Sign-in and SSO” refuses and lists who is still missing one. Once it’s off, invites and reset links can only be used to set a passkey.

Passwords go through Unicode normalization (NFKC) before they’re compared. Full-width letters and digits typed with an input method count as the same password as regular ones.

<a id="用-pocket-id-登入sso-和-scim"></a>

## Signing in with Pocket ID (SSO and SCIM)

These steps use Pocket ID v3. Other identity providers that support OIDC are set up the same way, only their screens look different.

<a id="登入"></a>

### Setting up sign-in

1. In Pocket ID, add a client under OIDC Clients. For the Callback URL, enter `<Aina’s address>/auth/sso/callback`, such as `https://aina.example.com/auth/sso/callback`. “Settings → Sign-in and SSO” shows the one for your current address, ready to copy. If Aina has several addresses, enter one for each address people sign in at.
2. Note the client ID and the client secret. The secret is shown only once.
3. On the client’s Access tab, decide who can sign in (choose groups or all users). By default, nobody can sign in to a new client.
4. In Aina, enter the identity provider’s URL, the client ID, the client secret and the name for the button under “Settings → Sign-in and SSO”. No restart is needed. Under “Groups” there are two settings: the group that can join on its own (such as `family`) and the admin group (such as `aina-admins`). Enter the Name of the Pocket ID group, not its Friendly Name.
   - **Test connection** tells you whether Aina can reach the provider and whether the client is accepted.
   - **Try signing in** runs a real sign-in with the settings you haven’t saved yet. It then tells you who you are, whether that’s linked to an account, and whether you’re in the admin group. It doesn’t create an account or change your current session.
   - If everything looks right, save. When you switch to another identity provider, you have to enter the client secret again, so that the old one is never sent to a different site.
5. If you already have an Aina account, sign in the way you always do first, then press “Link Pocket ID” under “Settings → Sign-in methods”.

Things to know:

- **Aina recognizes people by the identity provider’s URL plus `sub`, not by email or username.** Someone who signs in with SSO for the first time with a username that already exists gets a new account (such as `ann-2`), not the existing `ann`. So existing people have to link their accounts themselves, and can’t just come in from the sign-in page.
- **People whose account was created automatically through a group have to be in that group at every SSO sign-in.** Those who have left see “This identity can’t sign in to this Aina”. Their account isn’t disabled by that: devices already signed in, passwords, passkeys and agents keep working until SCIM or an admin disables the account. The same goes for accounts created from the SCIM list: people who leave the list can no longer sign in with SSO.
- Groups don’t matter for people who came in with an invite or a reset link, or who linked SSO themselves under “Settings → Sign-in methods”, because someone allowed them explicitly. To keep someone who has left the group, give them a reset link and ask them to choose SSO.
- Once you’ve set an admin group, every SSO sign-in makes admin rights match the group, and that includes taking them away. The last active admin always stays one. **Put yourself in that group before you sign in with SSO for the first time.**
- While there are no accounts at all, only people in the admin group can create the first one through SSO.
- Both the Aina server and your browser have to be able to reach the identity provider at the same URL.
- Use HTTPS for the identity provider. With HTTP, someone on the same network could impersonate it and sign in to any account. The startup log warns about this, except for `localhost`.

<a id="scim移除的人自動停用"></a>

### SCIM: disabling people you remove

With SSO alone, people you remove from Pocket ID can no longer sign in with SSO, and that’s all. The browsers they’re signed in with, their password, passkeys and agents all keep working until you disable the account by hand under “Settings → Accounts and invites”. With SCIM, that happens automatically.

1. In Aina, press “Create token” at the bottom of “Settings → Sign-in and SSO”, and copy the SCIM URL and the token. The token is shown only once.
2. In Pocket ID, turn on SCIM under Administration → Configuration → Features.
3. On the client’s SCIM tab, paste the URL and the token, enable it, and press Sync now.
4. Back in Aina, “Settings → Sign-in and SSO” shows the time of the last sync and how many people are on the list.

Pocket ID syncs every hour, and about 5 minutes after someone changes. After a sync:

- People who were removed, disabled or left the allowed groups have their Aina account disabled right away. All their sessions and agents stop working. Their projects stay.
- People who are added back get the same account back, but not their admin rights. They become an admin again only if they’re in the admin group the next time they sign in with SSO, or if another admin makes them one.
- SCIM doesn’t enable accounts that an admin disabled in Aina. The same goes for an account the identity provider already disabled, once an admin presses “Keep disabled” under “Settings → Accounts and invites”.
- When an account is disabled, its unused reset links and one-time sign-in links are revoked too. They don’t work again after the account is enabled.
- If someone unlinks SSO or links a different identity, their account is still disabled when the original identity is removed.
- An account that was reset with a reset link is cut off completely from the identity it was linked to, and SCIM no longer manages it. To keep it managed by SCIM, choose SSO during the reset, or link it again later under “Settings → Sign-in methods”.
- The last active admin is never disabled. Aina answers that request with 409, and “Settings → Sign-in and SSO” shows it. Make someone else an admin first, and the next sync disables the account.
- People on the list don’t need an invite for their first SSO sign-in. The list doesn’t create accounts by itself.
- SCIM groups are stored only so that Pocket ID can compare them. They don’t give anyone any rights.

**When an admin leaves, create a new token.** Whoever created the token has seen it and may still have it. After they’re disabled or no longer an admin, that token can only disable accounts. It can’t enable accounts or put new people on the list, and Aina answers those requests with 403. “Settings → Sign-in and SSO” reminds you to create a new token, which you then paste into Pocket ID.

A token works only with the identity provider that was set when it was created. After you switch providers, create a new one.

The address Pocket ID uses to reach Aina also has to be listed under “Settings → Address and proxy”. Otherwise Aina answers with 403. For example, if Pocket ID runs in a container and Aina runs directly on the host, the SCIM URL is `http://host.docker.internal:3000/scim/v2`, and the list needs both `http://localhost:3000` and `http://host.docker.internal:3000`. Put the address you use in your browser first.

<a id="只允許-sso-登入"></a>

### Allowing only SSO

You can turn on “Allow only SSO sign-in” under “Settings → Sign-in and SSO”. Passwords and passkeys can then no longer be used to sign in. Before you turn it on, you have to have signed in with SSO yourself, in the same browser, within the last 15 minutes.

After you turn it on, devices that are already signed in stay signed in, including those that used a password or passkey. Those sessions keep working until they’ve been unused for 30 days, or until 180 days after sign-in. To end them sooner:

- Everyone can press “Sign out other devices” under “Settings → Devices”.
- An admin can disable an account in the list of accounts and enable it again. This signs out all of that person’s devices, and also revokes their unused links.

Aina has no way to sign everyone out at once.

If the identity provider breaks down, sign in with a one-time link created with the server command `login-link`, then turn the setting off under “Settings → Sign-in and SSO”. Resetting all SSO settings (`settings reset sso`) brings back passwords and passkeys as well. If SSO is set with environment variables, remove `AINA_OIDC_ISSUER` and restart. Changing how Aina connects to SSO turns “Allow only SSO sign-in” off first. Sign in once with the new settings, then turn it on again.

<a id="在本機試-pocket-id"></a>

### Trying Pocket ID on your own machine

- Pocket ID’s `APP_URL` has to be exactly the address you open it at in your browser, or passkeys won’t work. It can only be HTTPS or `http://localhost:1411`.
- If Aina runs directly on the host, `http://localhost:1411` works as the identity provider’s URL. If Aina runs in a container too, it doesn’t, because `localhost` inside a container is the container itself. In that case, give Pocket ID an HTTPS address that both sides can reach.
