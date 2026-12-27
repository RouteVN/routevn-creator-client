// Install before the app starts so the real store client reads a local catalog.
(() => {
  const creator = { id: "creator-one", name: "Creator One" };
  const pack = (id, title, categories) => ({
    id,
    creator,
    data: {
      title,
      categories,
      listedAt: 1786492800000,
      versionName: "1.0.0",
      pricing: { type: "FREE" },
      assetCounts: { SOUNDS: 2 },
    },
  });
  const card = ({ id, data }) => ({
    id,
    data: {
      title: data.title,
      listedAt: data.listedAt,
      pricing: data.pricing,
      assetCounts: data.assetCounts,
    },
  });
  const items = [
    pack("mixed", "Music and Footsteps", ["backgroundMusic", "soundEffects"]),
    pack("untagged", "Sound Collection"),
    pack("characters", "Character Sprites", ["characters"]),
    pack("props", "Everyday Objects", ["itemsProps"]),
    pack("backgrounds", "Forest Backgrounds", ["backgrounds"]),
    pack("animation", "Scene Transitions", ["transitions"]),
    pack("music", "Piano Themes", ["backgroundMusic"]),
  ];
  if (new URL(location.href).searchParams.has("vt-store-single")) {
    items.splice(
      0,
      items.length,
      pack("untagged", "Sound Collection"),
      pack("music", "Piano Themes", ["backgroundMusic"]),
    );
  }
  const paged = new URL(location.href).searchParams.has("vt-store-pages");
  if (paged) {
    const other = { id: "creator-two", name: "Creator Two" };
    const steps = Array.from({ length: 40 }, (_, index) => ({
      ...pack(`steps-${index + 1}`, `Steps ${index + 1}`, ["soundEffects"]),
      creator: other,
    }));
    const mixed = pack("mixed", "Forest Steps", [
      "backgrounds",
      "itemsProps",
      "backgroundMusic",
      "soundEffects",
    ]);
    // The last match on the second page, with one more to load after it.
    steps.splice(39, 0, mixed);
    items.splice(
      0,
      items.length,
      ...steps,
      pack("score", "Piano Themes", ["backgroundMusic"]),
    );
  }
  const sound = (id, name) => ({
    id,
    name,
    type: "sound",
    fileId: "audio",
    duration: 1,
  });
  const manifest = {
    schema: "routevn.import-pack.v3",
    package: { kind: "routevn.creator.asset-package" },
    repository: {
      files: {
        items: {
          audio: {
            id: "audio",
            mimeType: "audio/wav",
            source: { url: "./files/audio" },
          },
        },
      },
      sounds: {
        items: {
          theme: sound("theme", "Theme"),
          steps: sound("steps", "Footsteps"),
        },
        tree: [{ id: "theme" }, { id: "steps" }],
      },
    },
  };

  const profile = new URL(location.href).searchParams.has("vt-store-profile");
  // A creator with two links under one label. What a click opens and counts is
  // kept on the window, since neither changes the page.
  const linked = new URL(location.href).searchParams.has("vt-store-links");
  const creatorData = { name: creator.name };
  if (linked) {
    creatorData.description = "Backgrounds and sounds for visual novels.";
    creatorData.links = [
      { label: "Website", url: "https://studio.example" },
      { label: "Website", url: "https://shop.studio.example/?ref=app#new" },
      { label: "X", url: "https://x.example/creatorone" },
    ];
    window.vtOpenedLinks = [];
    window.vtCountedClicks = [];
    window.open = (url) => {
      window.vtOpenedLinks.push(url);
    };
  }
  let failContinuation = true;
  const fetch = window.fetch.bind(window);
  window.fetch = async (url, request) => {
    if (typeof url !== "string" || !url.endsWith("/asset-store/rpc")) {
      return fetch(url, request);
    }
    const { method, params, id } = JSON.parse(request.body);
    const respond = (result) => Response.json({ jsonrpc: "2.0", id, result });
    switch (method) {
      case "assetStore.listAssetPacks": {
        const query = (params.query ?? "").toLowerCase();
        const matches = items.filter((item) => {
          if (
            params.categories &&
            !params.categories.some((id) => item.data.categories?.includes(id))
          )
            return false;
          return [item.data.title, item.creator.name].some((name) =>
            name.toLowerCase().includes(query),
          );
        });
        const start = Number(params.page.cursor);
        const end = start + params.page.limit;
        return respond({
          items: matches
            .slice(start, end)
            .map((item) => ({ ...card(item), creator: item.creator })),
          availableCategories:
            start === 0
              ? [
                  ...new Set(
                    items.flatMap((item) => item.data.categories ?? []),
                  ),
                ]
              : undefined,
          files: [],
          nextCursor: end < matches.length ? String(end) : null,
        });
      }
      case "assetStore.getCreatorById":
        if (profile) {
          const header = {
            creator: { id: creator.id, data: { name: creator.name } },
            files: [],
          };
          const mixed = items.find((item) => item.id === "mixed");
          if (!params.page)
            return respond({
              ...header,
              assetPacks: [card(mixed)],
              nextCursor: "older",
            });
          if (failContinuation) {
            failContinuation = false;
            return new Response(null, { status: 503 });
          }
          return respond({
            ...header,
            assetPacks: [
              mixed,
              items.find((item) => item.id === "untagged"),
            ].map(card),
          });
        }
        return respond({
          creator: { id: creator.id, data: creatorData },
          assetPacks: items
            .filter((item) => item.creator.id === params.creatorId)
            .map(card),
          files: [],
        });
      case "assetStore.getAssetPackById":
        return respond({
          assetPack: items.find((item) => item.id === params.assetPackId),
          creator,
          files: [],
          manifest,
          mediaFiles: paged
            ? [
                {
                  id: "audio",
                  url: new URL("/vt/sine.wav", location.href).href,
                },
              ]
            : [],
        });
      case "assetStore.recordCreatorLinkClick":
        window.vtCountedClicks.push(params);
        return respond({ ok: true });
      default:
        throw new Error(`Unexpected method ${method}`);
    }
  };
})();
