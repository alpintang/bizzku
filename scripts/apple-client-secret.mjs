// Makes the Apple "Secret Key (for OAuth)" for the Supabase Apple provider.
//
// Apple only accepts a signed JWT as the client secret, and it expires after
// at most 6 months. Run this again before it expires.
//
// Usage (Git Bash):
//   TEAM_ID=ABCDE12345 KEY_ID=XYZ9876543 SERVICES_ID=com.dapurly.web \
//   P8_FILE=AuthKey_XYZ9876543.p8 node scripts/apple-client-secret.mjs
//
// Values come from the Apple Developer account:
//   TEAM_ID      Account > Membership > Team ID
//   KEY_ID       Keys > the Key ID of the "Sign in with Apple" key
//   SERVICES_ID  Identifiers > Services IDs (also goes in "Client IDs")
//   P8_FILE      the AuthKey_XXXXXXXXXX.p8 file, downloaded once from Keys

import { createPrivateKey, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';

const { TEAM_ID, KEY_ID, SERVICES_ID, P8_FILE } = process.env;

if (!TEAM_ID || !KEY_ID || !SERVICES_ID || !P8_FILE) {
  console.error('Set TEAM_ID, KEY_ID, SERVICES_ID and P8_FILE. See the comment at the top.');
  process.exit(1);
}

const privateKey = createPrivateKey({ key: readFileSync(P8_FILE), format: 'pem' });

const now = Math.floor(Date.now() / 1000);
const SIX_MONTHS = 15_770_000; // seconds, below Apple's 15 777 000 limit

const header = { alg: 'ES256', kid: KEY_ID };
const payload = {
  iss: TEAM_ID,
  iat: now,
  exp: now + SIX_MONTHS,
  aud: 'https://appleid.apple.com',
  sub: SERVICES_ID,
};

const b64url = (input) => Buffer.from(input).toString('base64url');
const unsigned = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(payload))}`;

// Node returns a DER signature. JWT needs the raw 64 byte r||s form.
const der = sign('sha256', Buffer.from(unsigned), { key: privateKey, dsaEncoding: 'der' });

function rawSignature(derSignature) {
  let offset = 0;
  if (derSignature[offset++] !== 0x30) throw new Error('Bad signature');
  if (derSignature[offset] & 0x80) offset += 1 + (derSignature[offset] & 0x7f);
  else offset += 1;
  const readInt = () => {
    if (derSignature[offset++] !== 0x02) throw new Error('Bad signature');
    const length = derSignature[offset++];
    let value = derSignature.subarray(offset, offset + length);
    offset += length;
    while (value.length > 32 && value[0] === 0) value = value.subarray(1);
    return Buffer.concat([Buffer.alloc(32 - value.length), value]);
  };
  return Buffer.concat([readInt(), readInt()]);
}

const token = `${unsigned}.${rawSignature(der).toString('base64url')}`;

console.log(token);
console.error(`\nGood until ${new Date(payload.exp * 1000).toISOString()}.`);
