import { selectNewsCopy } from "../../internal/ui/newsPosts.js";

export const createInitialState = () => ({});

export const selectViewData = ({ props = {}, i18n }) => ({
  title: selectNewsCopy(i18n).title,
  postId: props.postId,
});
