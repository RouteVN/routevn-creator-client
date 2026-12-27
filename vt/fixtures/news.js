// Installed on every VT page before the app starts, so no page reads the live
// news: it is empty, unless the page's URL asks for posts with `vt-news`:
// - `1`: posts, the first of them on the card.
// - `announcement`: the same posts and a big announcement.
// - `offline`: requests fail until News is open and asked to try again.
(() => {
  const mode = new URL(location.href).searchParams.get("vt-news");
  const DAY_MS = 24 * 60 * 60 * 1000;
  const PICTURES = "https://pictures.example/";

  // The app only takes pictures from HTTPS addresses, so they are drawn here:
  // `https://pictures.example/<width>x<height>/<hue>`.
  const drawPicture = (url) => {
    const [size, hue] = url.slice(PICTURES.length).split("/");
    const [width, height] = size.split("x");
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="100%" height="100%" fill="hsl(${hue} 45% 35%)"/><circle cx="50%" cy="50%" r="22%" fill="hsl(${hue} 55% 65%)"/></svg>`;
    return `data:image/svg+xml,${encodeURIComponent(svg)}`;
  };
  const setAttribute = Element.prototype.setAttribute;
  Element.prototype.setAttribute = function (name, value) {
    const isPicture =
      (name === "src" || name === "poster") &&
      String(value).startsWith(PICTURES);
    setAttribute.call(this, name, isPicture ? drawPicture(value) : value);
  };

  const tagNames = {
    en: {
      announcement: "Announcement",
      changelog: "Changelog",
      event: "Event",
      guide: "Guide",
    },
    ar: {
      announcement: "إعلان",
      changelog: "سجل التغييرات",
      event: "فعالية",
      guide: "دليل",
    },
  };
  const titles = {
    en: [
      "Project templates are here",
      "Version two is out",
      "Winter event: write a short story in one week",
      "How to plan the branches of your first visual novel, from the first idea to the ending",
      "Share your scenes with the community",
      "Drawing backgrounds that match your characters",
      "Version one is out",
    ],
    ar: [
      "قوالب المشاريع متاحة الآن",
      "صدر الإصدار الثاني",
      "فعالية الشتاء: اكتب قصة قصيرة في أسبوع واحد",
      "كيف تخطط لتفرعات روايتك المرئية الأولى، من الفكرة الأولى إلى النهاية",
      "شارك مشاهدك مع المجتمع",
      "رسم خلفيات تناسب شخصياتك",
      "صدر الإصدار الأول",
    ],
  };
  const tagIds = [
    "announcement",
    "changelog",
    "event",
    "guide",
    "event",
    "guide",
    "changelog",
  ];

  const createPosts = (language) =>
    tagIds.map((tagId, index) => ({
      id: `post-${index + 1}`,
      hash: `hash-${index + 1}`,
      language,
      publishedAt: Date.UTC(2026, 5, 20 - index * 3, 12),
      tagId,
      title: titles[language][index],
      // The changelogs have no picture of their own.
      coverUrl:
        tagId === "changelog" ? null : `${PICTURES}1200x630/${index * 50}`,
      coverAlt: "",
      webUrl: `https://routevn.com/en/blog/post-${index + 1}`,
      hasBody: true,
      promotion:
        index === 0 ? { type: "CARD", endsAt: Date.now() + 30 * DAY_MS } : null,
    }));

  const announcement = {
    id: "important",
    hash: "important",
    language: "en",
    publishedAt: Date.UTC(2026, 5, 21, 12),
    tagId: "announcement",
    title: "Uploads pause on June 25",
    coverUrl: `${PICTURES}1200x630/20`,
    coverAlt: "",
    webUrl: null,
    hasBody: true,
    promotion: {
      type: "DIALOG",
      endsAt: Date.now() + 30 * DAY_MS,
      message:
        "You can't upload new versions on **June 25, from 9:00 to 12:00 UTC**.\nYour projects are not affected.",
      actions: {
        layout: "split",
        buttons: [
          {
            id: "read",
            label: "Read More",
            variant: "se",
            action: { type: "OPEN_POST", postId: "important" },
          },
          {
            id: "ok",
            label: "Got It",
            variant: "pr",
            action: { type: "CLOSE" },
          },
        ],
      },
    },
  };

  const picture = (width, height, hue) => ({
    url: `${PICTURES}${width}x${height}/${hue}`,
    width,
    height,
    alt: "",
  });
  const bodies = {
    en: [
      {
        type: "PARAGRAPH",
        text: "Start from a **finished project** and change *anything* in it.",
      },
      { type: "IMAGES", images: [picture(1280, 720, 200)] },
      { type: "HEADING", level: 2, text: "What a template has" },
      {
        type: "LIST",
        style: "BULLET",
        items: ["Scenes with lines and choices", "A title screen", "Music"],
      },
      {
        type: "IMAGES",
        images: [picture(540, 960, 90), picture(540, 960, 320)],
      },
      { type: "QUOTE", text: "I made my first scene in one evening." },
      {
        type: "LINK",
        text: "How to plan your first visual novel",
        target: { type: "POST", postId: "post-4" },
      },
      {
        type: "LINK",
        text: "Join the community",
        target: { type: "URL", url: "https://routevn.com/en/contact/" },
      },
    ],
    ar: [
      {
        type: "PARAGRAPH",
        text: "ابدأ من **مشروع مكتمل** وغيّر *أي شيء* فيه.",
      },
      { type: "IMAGES", images: [picture(1280, 720, 200)] },
      { type: "HEADING", level: 2, text: "ما الذي يحتويه القالب" },
      {
        type: "LIST",
        style: "BULLET",
        items: ["مشاهد فيها أسطر وخيارات", "شاشة بداية", "موسيقى"],
      },
      {
        type: "LINK",
        text: "كيف تخطط لروايتك المرئية الأولى",
        target: { type: "POST", postId: "post-4" },
      },
      {
        type: "LINK",
        text: "انضم إلى المجتمع",
        target: { type: "URL", url: "https://routevn.com/en/contact/" },
      },
    ],
  };

  // The app asks once at the start and again when News opens.
  let failuresLeft = mode === "offline" ? 2 : 0;
  const answer = (method, params) => {
    const language = params.language === "ar" ? "ar" : "en";
    let posts = mode ? createPosts(language) : [];
    if (mode === "announcement") {
      posts = [announcement, ...posts];
    }
    if (method === "news.getPostById") {
      return {
        post: posts.find(({ id }) => id === params.postId),
        blocks: bodies[language],
      };
    }
    const usedTagIds = new Set(posts.map(({ tagId }) => tagId));
    return {
      status: "CHANGED",
      feedHash: `${mode}-${language}`,
      tags: [...usedTagIds].map((id) => ({ id, name: tagNames[language][id] })),
      posts,
    };
  };

  const fetch = window.fetch.bind(window);
  window.fetch = async (url, request) => {
    if (typeof url !== "string" || !url.endsWith("/news/rpc")) {
      return fetch(url, request);
    }
    if (failuresLeft > 0) {
      failuresLeft -= 1;
      throw new TypeError("Failed to fetch");
    }
    const { method, params, id } = JSON.parse(request.body);
    return Response.json({
      jsonrpc: "2.0",
      id,
      result: answer(method, params),
    });
  };
})();
