import {
  defer,
  EMPTY,
  exhaustMap,
  filter,
  startWith,
  switchMap,
  takeWhile,
  timer,
} from "rxjs";
import { resolveUpdatesEnabled } from "../../../internal/updates.js";
import { selectNewsCopy } from "../../../internal/ui/newsPosts.js";

const ANNOUNCEMENT_ELEMENT = "rvn-news-announcement";
const ANNOUNCEMENT_SLOT = "announcement";
// How often to look whether the page is free again.
const RETRY_INTERVAL_MS = 500;

// The buttons the announcement asks for, without one that can't do anything
// here, such as an update check in the web app. With none left, OK closes it.
const selectButtons = (deps, post) => {
  const buttons = post.promotion.actions.buttons.filter(
    ({ action }) =>
      action.type !== "CHECK_FOR_UPDATES" || resolveUpdatesEnabled(deps),
  );
  return buttons.length > 0
    ? buttons
    : [
        {
          id: "ok",
          label: selectNewsCopy(deps.i18n).okButton,
          variant: "pr",
          action: { type: "CLOSE" },
        },
      ];
};

const runAction = async (deps, action, { openPost }) => {
  const { appService, updaterService, i18n } = deps;
  switch (action?.type) {
    case "OPEN_POST":
      openPost({ postId: action.postId });
      break;
    case "OPEN_URL":
      await appService.openUrl(action.url);
      break;
    case "CHECK_FOR_UPDATES":
      await updaterService.checkForUpdates(false, { copy: i18n.appPage });
      break;
  }
};

// Shows the announcement in the app's form dialog, whose buttons it uses, and
// remembers it as seen however it is closed, before its button does anything.
const showAnnouncement = async (deps, post, { openPost }) => {
  const { appService } = deps;
  const buttons = selectButtons(deps, post);
  const result = await appService.showFormDialog({
    size: "sm",
    form: {
      fields: [{ type: "slot", slot: ANNOUNCEMENT_SLOT }],
      actions: {
        layout: post.promotion.actions.layout,
        buttons: buttons.map(({ action: _action, ...button }) => button),
      },
    },
    mount: (form) => {
      const content = form.ownerDocument.createElement(ANNOUNCEMENT_ELEMENT);
      content.slot = ANNOUNCEMENT_SLOT;
      content.post = post;
      // The dialog centers again when the form grows, which it can only see on
      // an element with a box. Without one, the dialog stays too low.
      form.style.display = "block";
      form.append(content);
    },
  });
  await appService.closeNewsAnnouncement({ postId: post.id });
  const pressed = buttons.find(({ id }) => id === result?.actionId);
  await runAction(deps, pressed?.action, { openPost });
};

/**
 * Shows a big announcement once one is due and nothing else is open: no dialog
 * or menu of the page (`isBusy`), and no global dialog. Returns a cleanup.
 */
export const mountNewsAnnouncement = (deps, { isBusy, openPost }) => {
  const { appService, subject } = deps;
  const showWhenFree = () =>
    appService.runWhenIdle(() => {
      if (subscription.closed || isBusy()) return undefined;
      const post = appService.takeNewsAnnouncement();
      return post && showAnnouncement(deps, post, { openPost });
    });

  const subscription = subject
    .pipe(
      filter(({ action }) => action === "app.news.changed"),
      startWith(undefined),
      // An open announcement has been taken, so a refresh behind it changes
      // nothing here.
      switchMap(() =>
        appService.hasNewsAnnouncement()
          ? timer(0, RETRY_INTERVAL_MS).pipe(
              takeWhile(() => appService.hasNewsAnnouncement()),
              exhaustMap(() => defer(showWhenFree)),
            )
          : EMPTY,
      ),
    )
    .subscribe({
      error: (error) =>
        console.error("Could not show the news announcement", error),
    });
  return () => subscription.unsubscribe();
};
