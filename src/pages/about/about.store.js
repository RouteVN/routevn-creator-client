import {
  buildTabletLandscapeContentColumnStyle,
  setMobileResourcePageWindowMetricsState,
} from "../../internal/ui/resourcePages/mobileResourcePage.js";
import { formatI18nCopy } from "../../internal/ui/i18nCopy.js";
import {
  ROUTEVN_TELEGRAM_URL,
  ROUTEVN_WHATSAPP_URL,
} from "../../internal/routevnUrls.js";
import { selectAboutPageCopy } from "./support/aboutPageCopy.js";

const social = [
  {
    id: "website",
    label: "Website",
    svg: "website",
    href: "https://routevn.com/creator/about",
  },
  {
    id: "discord",
    label: "Discord",
    svg: "discord",
    // TODO: replace with actual url when we have
    href: "https://routevn.com/discord",
  },
  {
    id: "reddit",
    label: "Reddit",
    svg: "reddit",
    href: "https://www.reddit.com/r/routevn",
  },
  {
    id: "bluesky",
    label: "Bluesky",
    svg: "bluesky",
    href: "https://bsky.app/profile/routevn.bsky.social",
  },
  {
    id: "x",
    label: "X",
    svg: "x-social",
    href: "https://x.com/routevn",
  },
  {
    id: "instagram",
    label: "Instagram",
    svg: "instagram",
    href: "https://www.instagram.com/routevn",
  },
  {
    id: "tiktok",
    label: "TikTok",
    svg: "tiktok",
    href: "https://www.tiktok.com/@routevn",
  },
  {
    id: "all-social",
    label: "All social media",
    svg: "",
    href: "https://routevn.com/social",
  },
];

const chatSupport = [
  {
    id: "whatsapp",
    label: "WhatsApp",
    svg: "whatsapp",
    href: ROUTEVN_WHATSAPP_URL,
  },
  {
    id: "telegram",
    label: "Telegram",
    svg: "telegram",
    href: ROUTEVN_TELEGRAM_URL,
  },
];

// RouteVN's own visual novels. The icons are their app icons; they ship with
// the app, so they also show without a connection.
const visualNovels = [
  {
    id: "makkuro",
    title: "Makkuro's Guide to RouteVN",
    iconUrl: "/public/makkuros-guide-to-routevn-icon.webp",
    readerUrl: "https://reader.routevn.com/p/OArHavpbFXDV03PR",
    googlePlayUrl:
      "https://play.google.com/store/apps/details?id=com.routevn.makkurovn",
    appStoreUrl: "https://apps.apple.com/app/id6834464149",
  },
  {
    id: "masshiro",
    title: "Masshiro's Guide to RouteVN",
    iconUrl: "/public/masshiros-guide-to-routevn-icon.webp",
    readerUrl: "https://reader.routevn.com/p/60wjznCcld1Jt7yy",
    googlePlayUrl:
      "https://play.google.com/store/apps/details?id=com.routevn.masshirovn",
    appStoreUrl: "https://apps.apple.com/app/id6839591679",
  },
];

// The Android and iOS apps offer only their own store: the other store's app
// does not run on the device, and App Store review rejects apps that point to
// other mobile platforms.
const createVisualNovelDestinations = (visualNovel, platform) => {
  const destinations = [
    {
      id: "reader",
      label: "RouteVN Reader",
      icon: "book",
      href: visualNovel.readerUrl,
    },
  ];

  if (platform !== "ios") {
    destinations.push({
      id: "google-play",
      label: "Google Play",
      icon: "android",
      href: visualNovel.googlePlayUrl,
    });
  }

  if (platform !== "android") {
    destinations.push({
      id: "app-store",
      label: "App Store",
      icon: "apple",
      href: visualNovel.appStoreUrl,
    });
  }

  return destinations;
};

// Brand names stay as they are; only generic labels are translated.
const SOCIAL_LABEL_COPY_KEYS = {
  website: "websiteButton",
  "all-social": "allSocialMediaButton",
};

export const createInitialState = () => ({
  resourceCategory: "settings",
  selectedResourceId: "about",
  repositoryTarget: "about",
  flatItems: [],
  appVersion: "",
  platform: "tauri",
  updatesEnabled: false,
  isTouchMode: false,
  appWindowMetrics: { width: 0, height: 0 },
  visualNovelMenu: {
    isOpen: false,
    x: 0,
    y: 0,
    items: [],
  },
});

export const selectSocial = (_, payload) => {
  const { id } = payload;
  return social.find((s) => s.id === id);
};

export const selectChatSupport = (_, payload) => {
  const { id } = payload;
  return chatSupport.find((chat) => chat.id === id);
};

export const selectIsTouchMode = ({ state }) => state.isTouchMode;

export const selectVisualNovel = ({ state }, { id } = {}) => {
  const visualNovel = visualNovels.find((item) => item.id === id);
  return {
    title: visualNovel.title,
    destinations: createVisualNovelDestinations(visualNovel, state.platform),
  };
};

export const selectViewData = ({ state, i18n }) => {
  const copy = selectAboutPageCopy(i18n);

  return {
    ...state,
    social: social.map((item) => {
      const copyKey = SOCIAL_LABEL_COPY_KEYS[item.id];
      if (!copyKey) return item;
      return { ...item, label: copy[copyKey] ?? item.label };
    }),
    showExplorerPanel: !state.isTouchMode,
    contentPadding: state.isTouchMode ? "0" : "lg",
    contentBodyPadding: state.isTouchMode ? "md" : "0",
    contentBodyMarginTop: state.isTouchMode ? "0" : "lg",
    tabletLandscapeContentStyle: buildTabletLandscapeContentColumnStyle(state, {
      minGutter: "var(--spacing-md)",
    }),
    title: copy.title ?? "About",
    versionInformationTitle:
      copy.versionInformationTitle ?? "Version Information",
    appVersionText: formatI18nCopy(
      copy.appVersionText ?? "RouteVN Creator {appVersion}",
      {
        appVersion: state.appVersion,
      },
    ),
    checkForUpdatesButton: copy.checkForUpdatesButton ?? "Check for Updates",
    visualNovelsTitle: copy.visualNovelsTitle ?? "Visual Novels by RouteVN",
    visualNovels: visualNovels.map(({ id, title, iconUrl }) => ({
      id,
      title,
      iconUrl,
    })),
    communityTitle: copy.communityTitle ?? "Community",
    contactTitle: copy.contactTitle ?? "Contact Us",
    contactDescription:
      copy.contactDescription ??
      "Have feedback, a comment, a bug report, or a feature request? Get in touch with us.",
    contactButton: copy.contactButton ?? "Contact Form",
    chatSupportTitle: copy.chatSupportTitle ?? "Chat Support",
    chatSupport,
  };
};

export const selectState = ({ state }) => {
  return state;
};

export const setAppVersion = ({ state }, { version } = {}) => {
  state.appVersion = version;
};

export const setPlatform = ({ state }, { platform } = {}) => {
  state.platform = platform;
};

export const setUpdatesEnabled = ({ state }, { updatesEnabled } = {}) => {
  state.updatesEnabled = Boolean(updatesEnabled);
};

export const setUiConfig = ({ state }, { uiConfig } = {}) => {
  state.isTouchMode =
    uiConfig?.id === "touch" || uiConfig?.inputMode === "touch";
};

export const setAppWindowMetrics = ({ state }, { width, height } = {}) => {
  setMobileResourcePageWindowMetricsState(state, { width, height });
};

export const openVisualNovelMenu = ({ state }, { id, x, y } = {}) => {
  const { destinations } = selectVisualNovel({ state }, { id });
  state.visualNovelMenu.isOpen = true;
  state.visualNovelMenu.x = x;
  state.visualNovelMenu.y = y;
  state.visualNovelMenu.items = destinations.map(({ label, icon, href }) => ({
    type: "item",
    label,
    icon,
    value: href,
  }));
};

export const closeVisualNovelMenu = ({ state }) => {
  state.visualNovelMenu.isOpen = false;
  state.visualNovelMenu.x = 0;
  state.visualNovelMenu.y = 0;
  state.visualNovelMenu.items = [];
};
