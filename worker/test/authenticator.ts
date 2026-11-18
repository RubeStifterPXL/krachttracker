/**
 * Software-passkey voor tests: doet wat een echte authenticator (gsm, laptop) doet bij
 * `navigator.credentials.create()` en `.get()`, met een echte ES256-sleutel. Zo testen we
 * de volledige WebAuthn-verificatie op de server, zonder browser.
 */
import { fromBase64Url, toBase64Url } from '../src/auth/crypto';

const encoder = new TextEncoder();

function concat(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

async function sha256(data: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', data));
}

// ── Minimale CBOR-encoder (alleen wat WebAuthn hier nodig heeft) ──────────────

function head(major: number, n: number): Uint8Array {
  const m = major << 5;
  if (n < 24) return Uint8Array.of(m | n);
  if (n < 256) return Uint8Array.of(m | 24, n);
  return Uint8Array.of(m | 25, n >> 8, n & 0xff);
}

type Cbor = number | string | Uint8Array | Map<number | string, Cbor>;

function cbor(value: Cbor): Uint8Array {
  if (typeof value === 'number') return value >= 0 ? head(0, value) : head(1, -1 - value);
  if (typeof value === 'string') {
    const bytes = encoder.encode(value);
    return concat(head(3, bytes.length), bytes);
  }
  if (value instanceof Uint8Array) return concat(head(2, value.length), value);
  const parts: Uint8Array[] = [head(5, value.size)];
  for (const [k, v] of value) parts.push(cbor(k), cbor(v));
  return concat(...parts);
}

/** ECDSA-handtekening van WebCrypto (r‖s) → DER, zoals authenticators ze leveren. */
function toDer(raw: Uint8Array): Uint8Array {
  const int = (bytes: Uint8Array) => {
    let i = 0;
    while (i < bytes.length - 1 && bytes[i] === 0) i++;
    let v = bytes.slice(i);
    if ((v[0] as number) & 0x80) v = concat(Uint8Array.of(0), v);
    return concat(Uint8Array.of(0x02, v.length), v);
  };
  const r = int(raw.slice(0, 32));
  const s = int(raw.slice(32));
  return concat(Uint8Array.of(0x30, r.length + s.length), r, s);
}

const FLAG_UP = 0x01; // gebruiker aanwezig
const FLAG_UV = 0x04; // gebruiker geverifieerd (vingerafdruk, pincode)
const FLAG_AT = 0x40; // bevat de nieuwe sleutel

export interface AuthenticatorOptions {
  /** false = authenticator zonder gebruikersverificatie (moet geweigerd worden). */
  userVerification?: boolean;
}

export class SoftAuthenticator {
  counter = 0;

  private constructor(
    private readonly keys: CryptoKeyPair,
    readonly credentialId: Uint8Array<ArrayBuffer>,
    private readonly opts: AuthenticatorOptions,
  ) {}

  static async create(opts: AuthenticatorOptions = {}): Promise<SoftAuthenticator> {
    const keys = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
      'sign',
      'verify',
    ])) as CryptoKeyPair;
    return new SoftAuthenticator(keys, crypto.getRandomValues(new Uint8Array(16)), opts);
  }

  get id(): string {
    return toBase64Url(this.credentialId);
  }

  private flags(extra = 0): number {
    return FLAG_UP | (this.opts.userVerification === false ? 0 : FLAG_UV) | extra;
  }

  private clientData(type: string, challenge: string, origin: string): Uint8Array<ArrayBuffer> {
    return new Uint8Array(
      encoder.encode(JSON.stringify({ type, challenge, origin, crossOrigin: false })),
    );
  }

  /** Antwoord op de registratie-opties, zoals `startRegistration()` in de browser. */
  async register(options: { challenge: string; rp: { id?: string } }, origin: string) {
    const jwk = (await crypto.subtle.exportKey('jwk', this.keys.publicKey)) as JsonWebKey;
    const coseKey = cbor(
      new Map<number, Cbor>([
        [1, 2], // kty: EC2
        [3, -7], // alg: ES256
        [-1, 1], // crv: P-256
        [-2, fromBase64Url(jwk.x as string)],
        [-3, fromBase64Url(jwk.y as string)],
      ]),
    );
    const rpIdHash = await sha256(new Uint8Array(encoder.encode(options.rp.id ?? '')));
    const authData = concat(
      rpIdHash,
      Uint8Array.of(this.flags(FLAG_AT)),
      Uint8Array.of(0, 0, 0, 0), // teller
      new Uint8Array(16), // aaguid
      Uint8Array.of(this.credentialId.length >> 8, this.credentialId.length & 0xff),
      this.credentialId,
      coseKey,
    );
    const attestationObject = cbor(
      new Map<string, Cbor>([
        ['fmt', 'none'],
        ['attStmt', new Map()],
        ['authData', authData],
      ]),
    );
    return {
      id: this.id,
      rawId: this.id,
      type: 'public-key',
      authenticatorAttachment: 'platform',
      clientExtensionResults: {},
      response: {
        clientDataJSON: toBase64Url(this.clientData('webauthn.create', options.challenge, origin)),
        attestationObject: toBase64Url(attestationObject),
        transports: ['internal'],
      },
    };
  }

  /** Antwoord op de login-opties, zoals `startAuthentication()` in de browser. */
  async authenticate(options: { challenge: string; rpId?: string }, origin: string) {
    this.counter += 1;
    const rpIdHash = await sha256(new Uint8Array(encoder.encode(options.rpId ?? '')));
    const c = this.counter;
    const authData = concat(
      rpIdHash,
      Uint8Array.of(this.flags()),
      Uint8Array.of((c >>> 24) & 0xff, (c >>> 16) & 0xff, (c >>> 8) & 0xff, c & 0xff),
    );
    const clientDataJSON = this.clientData('webauthn.get', options.challenge, origin);
    const signature = new Uint8Array(
      await crypto.subtle.sign(
        { name: 'ECDSA', hash: 'SHA-256' },
        this.keys.privateKey,
        concat(authData, await sha256(clientDataJSON)),
      ),
    );
    return {
      id: this.id,
      rawId: this.id,
      type: 'public-key',
      clientExtensionResults: {},
      response: {
        clientDataJSON: toBase64Url(clientDataJSON),
        authenticatorData: toBase64Url(authData),
        signature: toBase64Url(toDer(signature)),
      },
    };
  }
}
