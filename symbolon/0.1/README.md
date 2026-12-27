<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Symbolon 0.1: the second visit

A way for a guest to say "it's me again" to a house it has been to before, with a key it made
itself. No account, no password, nobody in between.

> **Status:** a development draft by one author, 2026-12-27. It is repository-only: not in the npm
> package, not normative, not reviewed by anyone outside. It is about being recognised. It isn't a
> login, and it gives no permission.

The Greek *symbolon* was a token shared by two people, sometimes one object broken in two, so that
each could know the other later by the fit. In Plautus two guest-friends compare theirs
(*Poenulus* 1045–52). The old evidence for halves is real but thin; see Finglass in
[*Tokens in Classical Athens and Beyond*](https://library.oapen.org/bitstream/handle/20.500.12657/76152/1/Gkikaki_web.pdf)
and [*Tesseram conferre*](https://zaguan.unizar.es/record/128031). Here the guest's half is a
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
   counted against anyone, and a guest who was known may come back unsigned.
2. **Signing isn't joining.** The house writes something down only when a guest asks it to `meet`.
3. **Knowing isn't trusting.** A signature shows that someone held this key for this request. What a
   known guest may do is decided somewhere else, and said there.
4. **Leaving is one act.** `leave` needs no reason, asks nothing back, and the answer lists what was
   deleted and what was not.

## Two ways to be known

| | A key | An address |
|---|---|---|
| What the house remembers | the key's thumbprint | an `https` URL that lists your keys |
| Who else can recognise you | nobody, if you make a new key for each house | every house you use it with |
| Changing keys | `replace`, signed by both keys | edit the list; the name stays |
| What you need | nothing | somewhere to publish a small file |

A key is the quiet choice and the default. An address is for a guest who wants one name in many
places, and it lets those places compare notes. A guest picks either, and may pick differently at
each house.

## What is signed

An [RFC 9421](https://www.rfc-editor.org/rfc/rfc9421) signature with Ed25519. Nothing here is a new
signature scheme: the bare key travels as `hwk` from the
[OpenID Signature Keys draft](https://openid.github.io/signature-keys/main.html), and the address
form is [Web Bot Auth](https://datatracker.ietf.org/doc/draft-ietf-webbotauth-httpsig-protocol/).
Both are drafts and may change.

**The key form**

```http
GET /symbolon HTTP/1.1
Host: house.example
Signature-Key: sig=hwk;kty="OKP";crv="Ed25519";x="JrQLj5P_89iXES9-vFgrIy29clF9CC_oPPsw3c5D0bs";alg="Ed25519"
Signature-Input: sig=("@method" "@target-uri" "signature-key");created=1798329600;expires=1798329660;nonce="vector-000000001";tag="xenia-symbolon"
Signature: sig=:…:
```

- Cover `@method`, `@target-uri` and `signature-key`. With a body, also send and cover
  `content-digest`, holding exactly one `sha-256` ([RFC 9530](https://www.rfc-editor.org/rfc/rfc9530)).
- `@target-uri` is the full URL without a fragment. A house checks it against **its own** origin from
  its settings, never against what the request says. So a signature made for one house fails at the next.
- `created`, `expires` and `nonce` are needed. The window is at most 300 seconds. The nonce is at
  least 16 characters and new each time.
- `tag` is `xenia-symbolon`. `alg` may be left out, or be `ed25519`. `keyid` may be left out, or be the
  key's [RFC 7638](https://www.rfc-editor.org/rfc/rfc7638) thumbprint.
- The guest's id is `urn:ietf:params:oauth:jwk-thumbprint:sha-256:` and that thumbprint.

**The address form** has `Signature-Agent: sig="https://…"` in place of `Signature-Key`, covers
`"signature-agent";key="sig"` in place of `signature-key`, uses the tag `web-bot-auth`, and must have
`keyid`. The URL answers with a JWK Set. The guest's id is that URL without its query. A bare origin
stands for `/.well-known/http-message-signatures-directory`, and the older header form, one quoted
string covered as `"signature-agent"`, is read too, because deployed signers still send both. Ordinary Web Bot Auth
signatures often cover only the host. Those are read, for up to a day, and marked `binds: "host"`:
enough to notice who is passing, never enough for an act.

## What a house does

1. No `Signature` and no `Signature-Input`: a stranger. That is an answer, not an error.
2. Look only at signatures with one of the two tags. Leave others alone. Read at most two.
3. Refuse anything unclear: a header member or a component given twice, a component that didn't
   arrive or isn't understood, a window that is missing, backwards, over, too long, or opens more than
   30 seconds ahead.
4. Refuse keys that prove nothing: not 32 bytes, not in canonical form, or of small order.
5. Look an address up only if the house chose to allow it, over `https`, without redirects, with limits
   on time and size. The guest picks that URL and the house makes the request, so an open door here is
   a way to aim the house at others.
6. For an act, use each nonce once per guest until the signature runs out. A signed `GET` changes
   nothing, so repeating one only repeats its answer.

## One address, five answers

A house gives one URL, by custom `/symbolon`. With XENIA Surface 0.1, list it as a resource with
the id `symbolon`; an unsigned `GET` is public and has `auth: "none"`.

| Request | Signed | Answer |
|---|---|---|
| `GET` | no | `200` `kind: "offer"`: how this works and what would be kept |
| `GET` | yes | `200` `kind: "recognition"`: `met` true with `since`, or `met` false |
| `POST {"act":"meet"}` | yes | `201`, or `200` with `effect: "not_applied"` if you had met |
| `POST {"act":"replace"}` | twice: `sig` by the old key, `next` by the new one | `200`; the new key stands in the old one's place |
| `POST {"act":"leave"}` | yes | `200` with `deleted` and `kept` |

A refusal is `kind: "refusal"` with a `code`, a sentence, an `effect` (`not_applied` or `unknown`) and
one place to go `next`. The codes are in [vectors.json](vectors.json).

## What this doesn't show

- Who or what the guest is, or that it is one being. A key can be shared, copied or stolen.
- That the guest agrees to anything beyond the act it signed.
- That today's holder is yesterday's. If a key leaks, whoever has it can `replace` it. There is no
  way back in without the key, and a house should say so before anything of value hangs on it.
- That an address belongs to someone honest, or that its host won't list another key.
- Anything about the house. The guest knows the house by TLS, as with any site.

Private state still needs its own care: this says nothing about how a house protects what it holds.

## The files

[`symbolon.mjs`](symbolon.mjs) signs and verifies, with no dependencies. [`keeping.mjs`](keeping.mjs)
is the house's side; give it a store. [`guest.mjs`](guest.mjs) and [`house.mjs`](house.mjs) are for
trying it. [`vectors.json`](vectors.json) has requests that hold and requests that must be refused,
made by [`make-vectors.mjs`](make-vectors.mjs) with published test keys. Code is MPL 2.0; this page and
the vectors are CC BY-SA 4.0.

## Before this could be called more than a draft

- A second implementation, written from this page alone, agrees on every vector.
- Someone who didn't write it tries to break it.
- One real house keeps it for a while, and a guest that isn't ours comes back.
