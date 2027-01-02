# RouteVN Blog

The RouteVN Blog shows posts from RouteVN inside the app: news, releases,
guides and announcements. There are no push notifications and no unread marks.

The code, the API and the saved data still call it `news`, its first name.

## Where it shows

- **The list** opens in a dialog from the bell on Projects. Inside a project,
  the same list is the Blog page of Settings.
- **The card** at the bottom of Projects shows the newest post promoted as a
  card. Closing it is for good; an older card that still runs takes its place.
- **A big announcement** opens as a dialog over Projects. It shows once,
  however it is closed, and at most one shows per launch. It waits until
  nothing else is open and no project is being opened, imported or exported.
  Only news refreshed since the launch, in the app's language, can bring one,
  so an announcement that was taken down never shows.

A post opens in the app, drawn from its blocks. A post without a body opens
its page on the web in the browser instead. The tag filter keeps posts with
any of the chosen tags, and resets when the blog closes.

Links are never inside text. Each is a row under its paragraph that says where
it goes: `routevn.com`, which opens in the browser, or RouteVN Blog for another
post, which opens in the app. Back returns through the posts opened this way.

The blog links only to pages on `https://routevn.com/`. The app leaves out a link,
and an announcement's button, to any other site.

## API calls

The app calls two JSON-RPC methods at `https://api1.routevn.com/news/rpc`,
with the `X-RouteVN-RPC: 1` header and no sign-in. Both take `language`, the
app's language, and `client`, its `{platform, version}`; the API answers in
that language when it can, and leaves out posts meant for other apps.

| Method             | Other params      | Result                                                                                                                             |
| ------------------ | ----------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `news.getFeed`     | `{knownFeedHash}` | `{status: "CHANGED", feedHash, tags, posts}`, the latest posts without their bodies, or `{status: "UNCHANGED"}` for the known feed |
| `news.getPostById` | `{postId}`        | `{post, blocks}`. `RESOURCE_NOT_FOUND` means the post was taken down                                                               |

A post's `promotion` is absent, a `CARD`, or a `DIALOG` with a `message` and
the `actions` of its form: the `layout` and `buttons` of a Rettangoli form,
each button with an `action` of `CLOSE`, `CHECK_FOR_UPDATES`, `OPEN_POST` or
`OPEN_URL`. An app that can't check for updates leaves that button out, and a
dialog without buttons gets OK.

Text may have `**bold**`, `*italic*` and `` `code` ``. Blocks are `HEADING`,
`PARAGRAPH`, `QUOTE`, `CODE`, `LIST`, `IMAGES`, `VIDEO`, `YOUTUBE` and `LINK`.

Every released version reads the same posts, so `src/internal/news.js` drops
only what it doesn't know: a new kind of block, button or promotion never costs
the reader the post, nor a broken post the list. Pictures and videos must be on
HTTPS.

## Saved news

The last feed and the last 10 opened posts are saved in the global app DB
(`newsFeedCache` and `newsPostCache`), so the blog opens at once and works
offline. The app refreshes behind it at launch, when the news is 2 hours old,
when the blog opens and the news is older than 5 minutes, and when the app's language
changes. A failed refresh keeps the saved news and is tried again within 10
minutes; without any, the blog offers to try again.

Closed cards and seen announcements are kept in `userConfig` (see the
[persisted key catalog](platform/07-persisted-key-catalog.md)). They stay on
the device and are not sent anywhere.

## Development

Development builds call `http://127.0.0.1:3100/news/rpc`, so the blog needs a
locally running API. It follows `VITE_ROUTEVN_ASSET_STORE_RPC_URL`, the setting
of the [asset store](import-packages.md): the blog is at the same host.

Visual tests never read the live news. `vt/serve.py` gives every page
`vt/fixtures/news.js`, which answers with no posts unless the page's URL asks
for some with `vt-news`.
