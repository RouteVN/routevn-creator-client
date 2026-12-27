import { parseNewsText } from "../../internal/news.js";
import { buildNewsPostItem } from "../../internal/ui/newsPosts.js";

export const createInitialState = () => ({ isCoverBroken: false });

export const setCoverBroken = ({ state }) => {
  state.isCoverBroken = true;
};

export const selectViewData = ({ state, props = {}, i18n }) => {
  const { post } = props;
  if (!post) return { item: undefined };
  return {
    item: buildNewsPostItem(post, {
      dateTime: i18n.dateTime,
      isCoverBroken: state.isCoverBroken,
    }),
    runs: parseNewsText(post.promotion.message).map((run) => ({
      text: run.text,
      className: ["bold", "italic", "code"]
        .filter((style) => run[style])
        .join(" "),
    })),
  };
};
