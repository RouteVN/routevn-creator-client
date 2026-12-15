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
  const items = [
    pack("mixed", "Music and Footsteps", ["backgroundMusic", "soundEffects"]),
    pack("untagged", "Sound Collection"),
  ];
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
            params.category &&
            !item.data.categories?.includes(params.category)
          )
            return false;
          return [item.data.title, item.creator.name].some((name) =>
            name.toLowerCase().includes(query),
          );
        });
        return respond({ items: matches, files: [], nextCursor: null });
      }
      case "assetStore.getAssetPackById":
        return respond({
          assetPack: items.find((item) => item.id === params.assetPackId),
          creator,
          files: [],
          manifest,
          mediaFiles: [],
        });
      default:
        throw new Error(`Unexpected method ${method}`);
    }
  };
})();
