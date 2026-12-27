<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Symbolon 0.1: the second visit

A way for a guest to say "it's me again" to a house it has been to before, with a key it made
itself. No account, no password, nobody in between.

> **Status:** a development draft by one author, 2026-12-27. It is repository-only: not in the npm
> package, not normative, not reviewed by anyone outside. It is about being recognised. It isn't a
> login, and it gives no permission.

The Greek *symbolon* was a token cut or broken in two, so that whoever held one half could be known by
the fit. The Romans called the guest-friend's token *tessera hospitalis*: in Plautus a traveller lays his
beside the one kept by his dead guest-friend's adopted son, and the two fit (*Poenulus* 1045–52).
The old evidence is real but thin; see Finglass in
[*Tokens in Classical Athens and Beyond*](https://library.oapen.org/bitstream/handle/20.500.12657/76152/1/Gkikaki_web.pdf)
and [*Tesseram conferre*](https://zaguan.unizar.es/record/128031). China had the 符: 「符：信也。漢制以竹，
長六寸，分而相合。」 "A pledge; bamboo, six inches long by Han rule, divided, and fitting together"
([*Shuowen Jiezi*](https://ctext.org/dictionary.pl?if=gb&char=%E7%AC%A6)). Here the guest's half is a
private key. The house's half is a line that says "this key, since this day".

## Try it

```sh
node symbolon/0.1/house.mjs 4470        # a small house, on this computer only
node symbolon/0.1/guest.mjs look   http://127.0.0.1:4470/symbolon
node symbolon/0.1/guest.mjs meet   http://127.0.0.1:4470/symbolon
node symbolon/0.1/guest.mjs return http://127.0.0.1:4470/symbolon
node symbolon/0.1/guest.mjs leave  http://127.0.0.1:4470/symbolon
```

## Four promises a house makes

1. **A stranger stays welcome.** Nothing readable is put behind this. An unsigned visit is never
   counted against anyone, a guest who was known may come back unsigned, and a signature that can't be
   used is named and does not shut the page.
2. **Signing isn't joining.** The house keeps a guest only when the guest asks it to `meet`.
3. **Knowing isn't trusting.** A signature shows that someone held this key for this request. What a
   known guest may do is decided somewhere else, and said there.
4. **Leaving is one act.** `leave` needs no reason, asks nothing back, and the answer lists what was
   deleted and what was not.

## Two ways to be known

| | A key | An address |
|---|---|---|
| What the house remembers | the key's thumbprint | an `https` URL that lists your keys |
| Who else can link you by it | nobody, if you make a new key for each house | every house you use it with, and the host of the list, which sees each house that looks |
| Changing keys | `replace`, signed by both keys | edit the list; houses notice within about five minutes |
| What you need | nothing | somewhere to publish a small file |

A key is the quiet choice and the default. An address is for a guest who wants one name in many
places, and it lets those places compare notes. A guest picks either, and may pick differently at
each house. A house may read keys only.

## What is signed

An [RFC 9421](https://www.rfc-editor.org/rfc/rfc9421) signature with Ed25519. Nothing here is a new
signature scheme. The bare key is written as `hwk` from the
[OpenID Signature Keys draft](https://openid.github.io/signature-keys/main.html) (only that way of
writing a key is borrowed, not the draft's error headers), and the address form is
[Web Bot Auth](https://datatracker.ietf.org/doc/draft-ietf-webbotauth-httpsig-protocol/). Both are
drafts and may change. Headers are read as [RFC 9651](https://www.rfc-editor.org/rfc/rfc9651) structured
fields; "a URL parser" below means the [WHATWG](https://url.spec.whatwg.org/) one.

### The key form

```http
GET /symbolon HTTP/1.1
Host: house.example
Signature-Key: sig=hwk;kty="OKP";crv="Ed25519";x="JrQLj5P_89iXES9-vFgrIy29clF9CC_oPPsw3c5D0bs";alg="Ed25519"
Signature-Input: sig=("@method" "@target-uri" "signature-key");created=1798329600;expires=1798329660;nonce="vector-000000001";tag="xenia-symbolon"
Signature: sig=:…:
```

- **Cover** `@method`, `@target-uri` and `signature-key`, always. If the body isn't empty, also send and
  cover `content-digest`, holding one `sha-256` and nothing else
  ([RFC 9530](https://www.rfc-editor.org/rfc/rfc9530)). You may cover more. A house reads `@authority`,
  `@scheme`, `@path`, `@query`, any header by its plain name, and one member of a header with `;key=`; it
  refuses what it can't read. At most 16 components.
- **The URL** in `@target-uri` is the full one, without a fragment, in the form a URL parser gives back.
  The house builds it from **its own** origin, from its settings, and the target exactly as it arrived.
  So a signature made for one house fails at the next, and a signed request to `//x`, `/a/../x` or a second
  host is refused rather than tidied.
- **`created`, `expires`, `nonce`** are all needed. `expires` is after `created` and at most 300 seconds
  after it. From the second it names, the signature is over. The nonce is 16 to 128 characters and new
  each time.
- **`tag`** is `xenia-symbolon`. In `Signature-Key`, `alg="Ed25519"` is needed and `kid` isn't allowed.
  In `Signature-Input`, leave `alg` out; a house ignores it, as the Signature Keys draft asks. `keyid` may be left out, or be the key's
  [RFC 7638](https://www.rfc-editor.org/rfc/rfc7638) thumbprint.
- **The guest's id** is `urn:ietf:params:oauth:jwk-thumbprint:sha-256:` and that thumbprint.

### The address form

The same, with these differences. `Signature-Agent: sig="https://…"` stands in place of
`Signature-Key`; cover `"signature-agent";key="sig"`, whose key is the signature's own label. The tag is `web-bot-auth`. `keyid` is needed. `alg`
may be `ed25519` or left out.

The URL answers with a JWK Set. The key is the one whose thumbprint is `keyid`; a listed `kid` or `alg` is
ignored, `use` must be `sig` if it is there, and `nbf` and `exp` are kept to. The guest's id is that URL in one
spelling: lower-case host, no `:443`, no dot segments, `%XX` for whatever a URL can't hold raw and for nothing
else. An address with a query is refused, because Web Bot Auth drops the query from the name and two guests
could then share one. A bare origin is read as `/.well-known/http-message-signatures-directory` there; here
Symbolon differs from the draft, which fetches the URL as sent. The older header form, one quoted string covered
as `"signature-agent"`, is read too. Deployed signers still send both.

Ordinary Web Bot Auth signatures often cover only the host, need no nonce and last longer. A house
reads those too when they were made for at most a day (`expires` minus `created`). They must cover
`@authority` or `@target-uri`.

### `binds`

A verified signature binds either the **request** (it covers `@method`, `@target-uri` and any body) or only
the **host**. A host signature is enough to notice who is passing. To ask "have we met?" or to act, a
signature binds the request, lasts at most 300 seconds and has a nonce, in either form.

## What a house does

1. No signature with one of the two tags: a stranger. That is an answer, not an error, and it comes first,
   whatever else is odd about the request. Other people's signatures are left alone as long as the headers they
   share can be read and stay under 16,384 characters. So are signatures in the address form at a house that
   looks no address up, and beside a signature in the key form.
2. Read at most two signatures. If there are more, or if one of those it reads fails, the request has no guest.
3. Refuse anything unclear in what it reads: a label, a parameter or a component given twice, a component that
   didn't arrive, a window that is missing, backwards, over, too long, or opens more than 30 seconds ahead.
   (A stock structured-field parser hides a double; it keeps the last.)
4. Refuse keys that prove nothing: not 32 bytes, not in canonical form, or of small order. Some libraries
   accept a forgery for those.
5. Look an address up only if the house chose to allow it, best from a list of hosts; refuse the others. The guest
   picks that URL and the house makes the request before anything is proved, so an open door here is a way to aim
   the house at others, or at itself: a public name can point at a private machine. Use `https`, no redirects,
   limits on time, size and number, one question at a time for each address. Keep a good answer while the host
   is down. What remains: strangers can use up a house's lookups for a minute, and then guests with
   an address wait. Guests with a key don't.
6. Use the nonce of every sound act once per guest, also when the act changed nothing, and remember it a little past
   the signature's end. A signed `GET` changes nothing. Sent again inside its 300 seconds, it gets the answer
   that is true then.

## One address, five answers

A house gives one URL, by custom `/symbolon`. With XENIA Surface 0.1 it can be listed as a resource with
the id `symbolon`: an unsigned `GET` is public.

| Request | Signed | Answer |
|---|---|---|
| `GET` | no | `200` `kind: "offer"`: how this works and what would be kept |
| `GET` | yes | `200` `kind: "recognition"`: `met` true with `since`, or `met` false. If the signature can't be used: the offer, with `signature.code` |
| `POST {"act":"meet"}` | yes | `201`; or `200` with `effect: "not_applied"` if you had met |
| `POST {"act":"replace"}` | twice: `sig` by the old key, `next` by the new one | `200`; the new key stands in the old one's place. Key form only |
| `POST {"act":"leave"}` | yes | `200` with `deleted` and `kept` |

A refusal is `kind: "refusal"` with a `code`, a sentence, an `effect` (`not_applied` or `unknown`) and one
place to go `next`. The codes help people; when several rules would refuse, any of their codes is right.

## What this doesn't show

- Who or what the guest is, or that it is one being. A key can be shared, copied or stolen.
- That the guest agrees to anything beyond the act it signed.
- That today's holder is yesterday's. Whoever has a key can `replace` it or `leave` with it, and there is no
  way back in without it. A house says so in its offer.
- That an address belongs to someone honest, or that its host won't list another key.
- That two visits from one network, at one minute, in one manner, are strangers. A new key for each house
  only means the keys don't link them.
- Anything about the house. The guest knows the house by TLS, as with any site.

A store that can't do two things as one step (Workers KV, for one) can let an act run twice or let two
crossing acts both succeed. A house on such a store says so in its offer's `notes`, and hangs nothing of value on it.

## The files

[`symbolon.mjs`](symbolon.mjs) signs and verifies, with no dependencies. [`keeping.mjs`](keeping.mjs)
is the house's side; give it a store. [`guest.mjs`](guest.mjs) and [`house.mjs`](house.mjs) are for
trying it. [`vectors.json`](vectors.json) has requests that hold and requests that must be refused,
made by [`make-vectors.mjs`](make-vectors.mjs) with published test keys. Code is MPL 2.0; this page and
the vectors are CC BY-SA 4.0.

## What has been checked

All of it on 2026-12-27, and all by AI agents in the author's own house.

- Two agents, one after the other, each wrote a verifier in Python from this page alone, without seeing the code
  or the answers. Each agreed with every vector of its day: 37 of 37, then 52 of 52 on the reworked draft.
  The second verifier, unchanged, also agrees with the 62 vectors here.
- Another tried to break it twice. The first time it found 26 faults, four of them serious. The second time it
  could not be taken for another guest, carry a signature to another house, page or body, or get a bad one
  accepted, and it found 21 more around that, one serious: an act that had changed nothing could be sent again
  and then take effect. What it found is fixed with a test or stated above. The last fixes have been checked only by those tests.

Before this could be more than a draft, someone outside would have to do both again, and one real house
would have to keep it for a while and see a guest that isn't ours come back.
