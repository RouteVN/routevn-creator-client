import {
  buildNewsPostItem,
  selectNewsCopy,
} from "../../internal/ui/newsPosts.js";

export const createInitialState = () => ({
  // The post on the card and the feed's tags, or undefined.
  post: undefined,
  tags: [],
  isCoverBroken: false,
});

// `hasConnection` tells that the news was just refreshed, so a picture that
// could not load may load now.
export const setPost = ({ state }, { post, tags, hasConnection } = {}) => {
  if (hasConnection || post?.coverUrl !== state.post?.coverUrl) {
    state.isCoverBroken = false;
  }
  state.post = post;
  state.tags = tags;
};

export const setCoverBroken = ({ state }) => {
  state.isCoverBroken = true;
};

export const selectPostId = ({ state }) => state.post?.id;

export const selectViewData = ({ state, i18n }) => {
  const copy = selectNewsCopy(i18n);
  return {
    label: copy.title,
    closeLabel: copy.closeButton,
    post:
      state.post &&
      buildNewsPostItem(state.post, {
        tags: state.tags,
        dateTime: i18n.dateTime,
        isCoverBroken: state.isCoverBroken,
      }),
  };
};
