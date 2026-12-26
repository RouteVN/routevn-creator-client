import { filter } from "rxjs";
import { openNewsPost } from "../../internal/ui/newsPosts.js";

const readCard = ({ appService, store }) => {
  const { feed, isLoading, hasFailed } = appService.getNews();
  store.setPost({
    post: appService.getNewsCard(),
    tags: feed?.tags ?? [],
    hasConnection: !isLoading && !hasFailed,
  });
};

export const handleBeforeMount = (deps) => {
  const { subject, render } = deps;
  readCard(deps);
  const subscription = subject
    .pipe(filter(({ action }) => action === "app.news.changed"))
    .subscribe(() => {
      readCard(deps);
      render();
    });
  return () => subscription.unsubscribe();
};

export const handlePostClick = ({ appService, store, dispatchEvent }) => {
  openNewsPost(
    {
      appService,
      openReader: ({ postId }) =>
        dispatchEvent(new CustomEvent("open-post", { detail: { postId } })),
    },
    { postId: store.selectPostId() },
  );
};

export const handleCoverError = ({ store, render }) => {
  store.setCoverBroken();
  render();
};

// Closing is for good. An older card that is still running takes its place.
export const handleCloseClick = async (deps) => {
  const { appService, store, render } = deps;
  const saved = appService.closeNewsCard({ postId: store.selectPostId() });
  readCard(deps);
  render();
  await saved;
};
